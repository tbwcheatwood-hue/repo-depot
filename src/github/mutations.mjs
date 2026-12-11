import { setTimeout as delay } from 'node:timers/promises';
import { getClient } from './client.mjs';
import { owner, session } from './config.mjs';
import { normalizeRelease, normalizeRun, releaseVersion } from './normalizers.mjs';
import { pendingRoute } from './deployments.mjs';
import { tagCommit } from './releases.mjs';
import { allowsMerge, canPush, parsePR, reject, shaPattern, validRepo, validRun, validTag } from './validation.mjs';

const replyQuery = `mutation($thread:ID!, $body:String!) {
  addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$thread,body:$body}) { comment { url } }
}`;

/**
 * Submit one validated GitHub write action.
 * @param {string} action
 * @param {Record<string, any>} input
 */
export async function mutate(action, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) reject('Invalid action payload.', 400);
  const client = getClient();
  try {
    const actor = (await client.rest('user')).login;
    if (!session.viewer || actor.toLowerCase() !== owner.toLowerCase() || actor !== input.actor) {
      reject('The active GitHub account changed. Refresh before submitting.', 403);
    }

    if (action === 'deployment-approve') return await approveDeployment(client, input);
    if (action === 'release-draft' || action === 'release-publish') return await writeRelease(client, action, input);

    if (action === 'rerun') {
      if (!validRepo(input.repo) || !validRun(input.id) || !Number.isSafeInteger(input.attempt)) reject('Invalid workflow run.', 400);
      const root = 'repos/' + input.repo;
      const [repository, run] = await Promise.all([client.rest(root), client.rest(root + '/actions/runs/' + input.id)]);
      if (!canPush(repository)) reject('GitHub write access is required to rerun jobs.', 403);
      if (run.run_attempt !== input.attempt || !normalizeRun(run).canRerun) reject('The run changed or is no longer eligible for a rerun.');
      await client.rest(root + '/actions/runs/' + input.id + '/rerun-failed-jobs', { method: 'POST' });
      return { message: 'GitHub accepted the failed-job rerun.', url: run.html_url };
    }

    const pr = parsePR(typeof input.url === 'string' ? input.url : '');
    if (!pr || !validRepo(pr.repo)) reject('Invalid pull request URL.', 400);
    const root = 'repos/' + pr.repo;
    const path = root + '/pulls/' + pr.number;
    const body = typeof input.body === 'string' ? input.body.trim() : '';
    if (body.length > 20_000) reject('Use 20,000 characters or fewer.', 400);

    if (action === 'reply') {
      if (!body || typeof input.thread !== 'string' || !/^[\w+=/-]{1,180}$/.test(input.thread)) reject('A thread and reply text are required.', 400);
      const query = 'query($id:ID!){node(id:$id){... on PullRequestReviewThread{viewerCanReply pullRequest{url}}}}';
      const thread = (await client.graphql(query, { id: input.thread })).node;
      if (!thread?.viewerCanReply || thread.pullRequest?.url?.toLowerCase() !== pr.url.toLowerCase()) {
        reject('GitHub does not allow replies to this thread.', 403);
      }
      const result = await client.graphql(replyQuery, { thread: input.thread, body });
      const url = result.addPullRequestReviewThreadReply?.comment?.url;
      if (!url) reject('GitHub did not return the reply. Check the thread before retrying.');
      return { message: 'Reply posted.', url };
    }

    if (!shaPattern.test(input.sha ?? '')) reject('A valid reviewed head commit is required.', 400);
    const live = await client.rest(path);
    if (live.state !== 'open' || live.head?.sha !== input.sha) {
      reject('The pull request changed. Reload and review its current head before submitting.');
    }

    if (action === 'review') {
      if (!['APPROVE', 'COMMENT', 'REQUEST_CHANGES'].includes(input.event) || (input.event !== 'APPROVE' && !body)) {
        reject('Choose a review outcome and provide any required message.', 400);
      }
      if (live.user?.login === actor && input.event !== 'COMMENT') reject('GitHub only allows you to comment on your own pull request.', 403);
      const payload = { event: input.event, commit_id: input.sha };
      if (body) payload.body = body;
      const result = await client.rest(path + '/reviews', { method: 'POST', body: payload });
      return { message: 'Review submitted.', url: result.html_url };
    }

    if (action === 'merge') {
      if (!['merge', 'squash', 'rebase', 'queue'].includes(input.method)) reject('Choose a supported merge method.', 400);
      const repository = await client.rest(root);
      if (!canPush(repository)) reject('GitHub write access is required to merge.', 403);
      if (live.draft || live.mergeable === false) reject('This pull request is a draft or has merge conflicts.');
      if (input.method !== 'queue') {
        if (!allowsMerge(repository, input.method)) reject('This repository does not allow that merge method.');
        const result = await client.rest(path + '/merge', {
          method: 'PUT',
          body: { sha: input.sha, merge_method: input.method }
        });
        if (!result?.merged) reject(result?.message ?? 'GitHub did not merge this pull request.');
        return { message: 'Merged on GitHub.', url: pr.url };
      }
      const route = path + '/merge-async';
      const versionHeaders = { 'X-GitHub-Api-Version': '2026-03-10' };
      let result = await client.rest(route, {
        method: 'PUT',
        headers: versionHeaders,
        body: { sha: input.sha, merge_action: 'merge_queue' }
      });
      for (let attempt = 0; result?.uuid && attempt < 3 && !['merged', 'enqueued', 'failed'].includes(result.status); attempt += 1) {
        await delay(600);
        result = await client.rest(route + '/' + result.uuid, { headers: versionHeaders, fresh: true });
      }
      if (result?.status === 'failed') reject(result.details?.message ?? 'GitHub rejected the merge queue request.');
      return {
        message: { merged: 'Merged on GitHub.', enqueued: 'Added to the GitHub merge queue.' }[result?.status] ??
          'GitHub accepted the queue request. Check the pull request for its result.',
        url: pr.url
      };
    }

    reject('Unknown action.', 404);
  } finally {
    client.clearCache();
  }
}

/**
 * @param {import('./client.mjs').GitHubClient} client
 * @param {Record<string, any>} input
 */
async function approveDeployment(client, input) {
  if (!validRepo(input.repo) || !validRun(input.run) || !validRun(input.id) ||
      !Number.isSafeInteger(input.attempt) || !shaPattern.test(input.sha ?? '') ||
      typeof input.environment !== 'string' || typeof input.comment !== 'string' ||
      !input.comment.trim() || input.comment.length > 1_000) {
    reject('Provide an approval comment and a valid deployment target.', 400);
  }
  const path = pendingRoute(input.repo, input.run);
  const [run, pending] = await Promise.all([
    client.rest('repos/' + input.repo + '/actions/runs/' + input.run),
    client.rest(path)
  ]);
  if (run.run_attempt !== input.attempt || run.head_sha !== input.sha) {
    reject('The workflow run changed. Refresh and review the current attempt.');
  }
  const target = (Array.isArray(pending) ? pending : []).find(
    /** @param {any} entry */ entry => String(entry.environment.id) === String(input.id)
  );
  if (!target || target.environment.name !== input.environment) reject('This environment is no longer waiting on this run.');
  if (!target.current_user_can_approve) reject('GitHub does not allow your account to approve this environment.', 403);
  await client.rest(path, {
    method: 'POST',
    body: {
      environment_ids: [Number(input.id)],
      state: 'approved',
      comment: input.comment.trim()
    }
  });
  return { message: 'GitHub accepted the deployment approval. Check the workflow run for execution status.', url: run.html_url };
}

/**
 * @param {import('./client.mjs').GitHubClient} client
 * @param {string} action
 * @param {Record<string, any>} input
 */
async function writeRelease(client, action, input) {
  if (!validRepo(input.repo) || !validTag(input.tag) || !shaPattern.test(input.sha ?? '') ||
      !['existing', 'new'].includes(input.tagMode) || typeof input.prerelease !== 'boolean' ||
      typeof input.title !== 'string' || !input.title.trim() || input.title.length > 256 ||
      typeof input.body !== 'string' || input.body.length > 50_000 || (input.id != null && !validRun(input.id))) {
    reject('Provide a valid release title, tag, target commit, and release notes.', 400);
  }
  const root = 'repos/' + input.repo;
  const repository = await client.rest(root);
  if (!canPush(repository)) reject('GitHub write access is required to save or publish a release.', 403);
  const draft = action === 'release-draft';
  const [sha, releasesPages] = await Promise.all([
    tagCommit(root, input.tag),
    client.paginate(root + '/releases?per_page=100')
  ]);
  const releases = releasesPages.flat();
  if (input.tagMode === 'existing' && sha?.sha !== input.sha) {
    reject('The selected tag changed. Reload the release workspace before continuing.');
  }
  if (input.tagMode === 'new' && sha) reject('That tag already exists. Select it as an existing tag and confirm the target.');
  if (!sha) await client.rest(root + '/commits/' + input.sha);
  if (releases.some(release => release.tag_name === input.tag && release.id !== input.id)) {
    reject('A release or draft already uses that tag. Open it from the release list.');
  }
  const path = root + '/releases' + (input.id == null ? '' : '/' + input.id);
  if (input.id != null) {
    const existing = await client.rest(path);
    if (!existing.draft || releaseVersion(existing) !== input.version) {
      reject('This draft changed on GitHub. Reload it before continuing.');
    }
  }
  const result = await client.rest(path, {
    method: input.id == null ? 'POST' : 'PATCH',
    body: {
      tag_name: input.tag,
      target_commitish: input.sha,
      name: input.title.trim(),
      body: input.body,
      draft,
      prerelease: input.prerelease
    }
  });
  if (result?.draft !== draft) reject('GitHub returned an unexpected release state. Check the release list before retrying.');
  return {
    message: draft ? 'Draft saved on GitHub.' : 'Release published on GitHub.',
    url: result.html_url,
    release: normalizeRelease(result)
  };
}
