import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const exec = promisify(execFile);
export const owner = process.env.REPO_DEPOT_OWNER || 'tbwcheatwood-hue';
const snapshot = await readFile(new URL('./data/snapshot.json', import.meta.url), 'utf8')
  .then(JSON.parse).catch(() => null);
const cached = snapshot?.owner === owner ? snapshot : null;

export function parsePR(input) {
  const match = input.trim().match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)(?:\/(?:files|checks|commits)\/?)?(?:[?#].*)?\/?$/i);
  if (!match || !Number.isSafeInteger(Number(match[2]))) return null;
  return { repo: match[1], number: Number(match[2]), url: 'https://github.com/' + match[1] + '/pull/' + Number(match[2]) };
}

async function gh(...args) {
  const { stdout } = await exec('gh', ['api', '--hostname', 'github.com', ...args], {
    timeout: 15000, maxBuffer: 20 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1' }
  });
  return stdout;
}
async function api(...args) {
  const output = await gh(...args);
  return output.trim() ? JSON.parse(output) : null;
}
async function paginated(...args) {
  const output = await gh('--paginate', ...args, '--jq', '@json');
  return output.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}
async function pages(route) {
  return (await paginated(route)).flat();
}
function row(item) {
  const url = item.html_url;
  return { url, title: item.title, number: item.number, repo: url.split('/').slice(3, 5).join('/'),
    state: item.state, draft: item.draft, author: item.user?.login, updatedAt: item.updated_at };
}

let viewer = null;
async function headChecks(prs) {
  const observed = [];
  for (let offset = 0; offset < Math.min(prs.length, 100); offset += 20) {
    const batch = prs.slice(offset, offset + 20);
    const fields = batch.map((pr, index) => {
      const [namespace, name] = pr.repo.split('/');
      return `p${index}:repository(owner:${JSON.stringify(namespace)},name:${JSON.stringify(name)}) {
        pullRequest(number:${pr.number}) { commits(last:1) { nodes { commit { statusCheckRollup { state } } } } }
      }`;
    });
    const response = await api('graphql', '-f', 'query=query {' + fields.join('\n') + '}').catch(() => null);
    batch.forEach((pr, index) => {
      const rollup = response?.data?.['p' + index]?.pullRequest?.commits?.nodes[0]?.commit?.statusCheckRollup;
      if (rollup?.state) observed.push({ url: pr.url, state: rollup.state });
    });
  }
  return observed;
}
export async function portfolio() {
  try {
    viewer = (await api('user')).login;
    if (viewer.toLowerCase() !== owner.toLowerCase()) throw new Error('GitHub account mismatch');
    const query = value => 'search/issues?per_page=100&q=' + encodeURIComponent(value);
    const search = async value => (await api(query(value))).items.map(row);
    const [repos, open, closed, requested, issues] = await Promise.all([
      pages('user/repos?affiliation=owner,collaborator,organization_member&per_page=100&sort=updated'),
      search('is:pr is:open user:' + owner + ' sort:updated-desc'),
      search('is:pr is:closed user:' + owner + ' sort:updated-desc'),
      search('is:pr is:open review-requested:' + viewer + ' sort:updated-desc'),
      search('is:issue is:open assignee:' + viewer + ' sort:updated-desc')
    ]);
    const prs = [...new Map([...requested, ...open, ...closed.slice(0, 25)].map(pr => [pr.url, pr])).values()];
    const checkSummary = await headChecks(prs.filter(pr => pr.state === 'open'));
    return { owner, viewer, source: 'live', capturedAt: new Date().toISOString(),
      repos: repos.map(x => ({ id: x.id, name: x.name, fullName: x.full_name, url: x.html_url,
        description: x.description, visibility: x.visibility, archived: x.archived, branch: x.default_branch, language: x.language })),
      prs, reviewRequests: requested.map(pr => pr.url), issues, checkSummary, details: {} };
  } catch (error) {
    if (process.env.REPO_DEPOT_DEBUG) console.error('GitHub portfolio read failed:', error.stderr || error.message);
    viewer = null;
    return { owner, source: cached ? 'snapshot' : 'offline', capturedAt: cached?.capturedAt,
      repos: cached?.repos ?? [], prs: cached?.prs ?? [], issues: cached?.issues ?? [],
      reviewRequests: cached?.reviewRequests ?? [], details: cached?.details ?? {} };
  }
}

const reviewQuery = `query($owner:String!, $repo:String!, $number:Int!, $endCursor:String) {
 repository(owner:$owner,name:$repo) { pullRequest(number:$number) {
  reviewDecision mergeStateStatus
  reviewThreads(first:50,after:$endCursor) {
   pageInfo { hasNextPage endCursor }
   nodes { id path line isResolved isOutdated viewerCanReply comments(first:10) { totalCount nodes { body url author { login } } } }
  }
 } }
}`;

export async function inspect(pr) {
  const snapshotDetail = cached?.details[pr.url.toLowerCase()];
  const snapshotRow = cached?.prs.find(item => item.url.toLowerCase() === pr.url.toLowerCase());
  if (viewer) {
    try {
      const route = 'repos/' + pr.repo + '/pulls/' + pr.number;
      const data = await api(route);
      const [namespace, name] = pr.repo.split('/');
      const sha = data.head.sha;
      const optional = promise => promise.catch(() => undefined);
      const repository = await optional(api('repos/' + pr.repo));
      const [files, checks, statuses, reviews, submissions, actions] = await Promise.all([
        optional(pages(route + '/files?per_page=100')),
        optional(paginated('repos/' + pr.repo + '/commits/' + sha + '/check-runs?per_page=100')),
        optional(pages('repos/' + pr.repo + '/commits/' + sha + '/statuses?per_page=100')),
        optional(paginated('graphql', '-f', 'query=' + reviewQuery, '-f', 'owner=' + namespace, '-f', 'repo=' + name, '-F', 'number=' + pr.number)),
        optional(pages(route + '/reviews?per_page=100')),
        optional(api('repos/' + pr.repo + '/actions/runs?per_page=50&head_sha=' + sha))
      ]);
      const reviewPages = reviews?.map(page => page.data.repository.pullRequest) ?? [];
      return { ...row(data), source: 'live', sha, base: data.base.ref, head: data.head.ref,
        state: data.state, merged: data.merged, mergeable: data.mergeable, reviewDecision: reviewPages[0]?.reviewDecision, viewer,
        canWrite: canPush(repository), mergeMethods: ['merge', 'squash', 'rebase'].filter(method => repository?.['allow_' + method + '_merge']),
        submissions: submissions?.map(review => ({ author: review.user?.login, state: review.state, body: review.body, url: review.html_url })).filter(review => review.state !== 'PENDING'),
        runs: actions?.workflow_runs.filter(run => run.pull_requests?.some(item => item.number === pr.number && item.base?.repo?.id === data.base.repo.id) ||
          (run.event === 'pull_request' && run.head_branch === data.head.ref && data.head.repo && run.head_repository?.id === data.head.repo.id)).map(runSummary),
        mergeState: reviewPages[0]?.mergeStateStatus, body: data.body, additions: data.additions, deletions: data.deletions,
        changedFiles: data.changed_files, files: files?.map(file => ({ path: file.filename, additions: file.additions, deletions: file.deletions, patch: file.patch?.slice(0, 24000) })),
        checks: checks?.flatMap(page => page.check_runs), statuses, threads: reviews && reviewPages.flatMap(page => page.reviewThreads.nodes) };
    } catch {
      return { ...pr, error: 'GitHub could not load this pull request with the active account.' };
    }
  }
  return snapshotDetail ? { ...snapshotDetail, source: 'snapshot' }
    : snapshotRow ? { ...snapshotRow, source: 'snapshot', partial: true }
      : { ...pr, error: 'This pull request is outside the saved snapshot. Connect GitHub CLI and refresh to inspect it.' };
}

const repoPattern = /^[A-Za-z0-9][\w.-]*\/[\w.-]+$/;
const shaPattern = /^[a-f0-9]{40}$/i;
const rerunnable = new Set(['failure', 'timed_out', 'action_required', 'startup_failure', 'cancelled']);
export const validRepo = repo => typeof repo === 'string' && repoPattern.test(repo) && !['.', '..'].includes(repo.split('/')[1]);
export const validRun = id => /^[1-9]\d{0,15}$/.test(String(id)) && Number.isSafeInteger(Number(id));
const canPush = repository => Boolean(repository?.permissions?.push && !repository.archived && !repository.disabled);
function runSummary(run) {
  return {
    id: run.id, workflow: run.workflow_id, name: run.name, title: run.display_title, status: run.status,
    conclusion: run.conclusion, html_url: run.html_url, branch: run.head_branch, sha: run.head_sha,
    attempt: run.run_attempt, updatedAt: run.updated_at, event: run.event,
    canRerun: run.status === 'completed' && rerunnable.has(run.conclusion)
  };
}

export async function actionsInfo(repo, id) {
  if (!viewer) return { error: 'Connect GitHub CLI and refresh to load Actions.' };
  const root = 'repos/' + repo;
  const repoData = await api(root);
  if (id) {
    const [run, jobs] = await Promise.all([
      api(root + '/actions/runs/' + id),
      paginated(root + '/actions/runs/' + id + '/jobs?per_page=100')
    ]);
    return { repo, viewer, canWrite: canPush(repoData), run: runSummary(run),
      jobs: jobs.flatMap(page => page.jobs).map(job => ({
        id: job.id, name: job.name, status: job.status, conclusion: job.conclusion,
        url: job.html_url, steps: job.steps?.map(step => ({ name: step.name, status: step.status, conclusion: step.conclusion }))
      })) };
  }
  const [workflows, runs] = await Promise.all([
    api(root + '/actions/workflows?per_page=100'), api(root + '/actions/runs?per_page=50')
  ]);
  return { repo, viewer, canWrite: canPush(repoData),
    workflows: workflows.workflows.map(workflow => ({ id: workflow.id, name: workflow.name, state: workflow.state, url: workflow.html_url })),
    runs: runs.workflow_runs.map(runSummary) };
}

function reject(message, status = 409) {
  throw Object.assign(new Error(message), { publicStatus: status });
}
const replyQuery = `mutation($thread:ID!, $body:String!) {
  addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$thread,body:$body}) { comment { url } }
}`;

export async function mutate(action, input) {
  const actor = (await api('user')).login;
  if (!viewer || actor.toLowerCase() !== owner.toLowerCase() || actor !== input.actor) {
    reject('The active GitHub account changed. Refresh before submitting.', 403);
  }
  if (action === 'rerun') {
    if (!validRepo(input.repo) || !validRun(input.id) || !Number.isSafeInteger(input.attempt)) reject('Invalid workflow run.', 400);
    const root = 'repos/' + input.repo;
    const [repository, run] = await Promise.all([api(root), api(root + '/actions/runs/' + input.id)]);
    if (!canPush(repository)) reject('GitHub write access is required to rerun jobs.', 403);
    if (run.run_attempt !== input.attempt || !runSummary(run).canRerun) reject('The run changed or is no longer eligible for a rerun.');
    await api('-X', 'POST', root + '/actions/runs/' + input.id + '/rerun-failed-jobs');
    return { message: 'GitHub accepted the failed-job rerun.', url: run.html_url };
  }
  const pr = parsePR(typeof input.url === 'string' ? input.url : '');
  if (!pr || !validRepo(pr.repo)) reject('Invalid pull request URL.', 400);
  const root = 'repos/' + pr.repo;
  const path = root + '/pulls/' + pr.number;
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  if (body.length > 20000) reject('Use 20,000 characters or fewer.', 400);
  if (action === 'reply') {
    if (!body || typeof input.thread !== 'string' || !/^[\w+=/-]{1,180}$/.test(input.thread)) reject('A thread and reply text are required.', 400);
    const query = 'query($id:ID!){node(id:$id){... on PullRequestReviewThread{viewerCanReply pullRequest{url}}}}';
    const thread = (await api('graphql', '-f', 'query=' + query, '-f', 'id=' + input.thread)).data?.node;
    if (!thread?.viewerCanReply || thread.pullRequest?.url.toLowerCase() !== pr.url.toLowerCase()) reject('GitHub does not allow replies to this thread.', 403);
    const result = await api('graphql', '-f', 'query=' + replyQuery, '-f', 'thread=' + input.thread, '-f', 'body=' + body);
    const url = result.data?.addPullRequestReviewThreadReply?.comment?.url;
    if (!url) reject('GitHub did not return the reply. Check the thread before retrying.');
    return { message: 'Reply posted.', url };
  }
  if (!shaPattern.test(input.sha ?? '')) reject('A valid reviewed head commit is required.', 400);
  const live = await api(path);
  if (live.state !== 'open' || live.head.sha !== input.sha) reject('The pull request changed. Reload and review its current head before submitting.');
  if (action === 'review') {
    if (!['APPROVE', 'COMMENT', 'REQUEST_CHANGES'].includes(input.event) || (input.event !== 'APPROVE' && !body)) reject('Choose a review outcome and provide any required message.', 400);
    if (live.user?.login === actor && input.event !== 'COMMENT') reject('GitHub only allows you to comment on your own pull request.', 403);
    const args = ['-X', 'POST', path + '/reviews', '-f', 'event=' + input.event, '-f', 'commit_id=' + input.sha];
    if (body) args.push('-f', 'body=' + body);
    const result = await api(...args);
    return { message: 'Review submitted.', url: result.html_url };
  }
  if (action === 'merge') {
    if (!['merge', 'squash', 'rebase', 'queue'].includes(input.method)) reject('Choose a supported merge method.', 400);
    const repository = await api(root);
    if (!canPush(repository)) reject('GitHub write access is required to merge.', 403);
    if (live.draft || live.mergeable === false) reject('This pull request is a draft or has merge conflicts.');
    if (input.method !== 'queue') {
      if (!repository['allow_' + input.method + '_merge']) reject('This repository does not allow that merge method.');
      const result = await api('-X', 'PUT', path + '/merge', '-f', 'sha=' + input.sha, '-f', 'merge_method=' + input.method);
      if (!result?.merged) reject(result?.message ?? 'GitHub did not merge this pull request.');
      return { message: 'Merged on GitHub.', url: pr.url };
    }
    const route = path + '/merge-async';
    let result = await api('-X', 'PUT', '-H', 'X-GitHub-Api-Version: 2026-03-10', route,
      '-f', 'sha=' + input.sha, '-f', 'merge_action=merge_queue');
    for (let attempt = 0; result?.uuid && attempt < 3 && !['merged', 'enqueued', 'failed'].includes(result.status); attempt++) {
      await delay(600);
      result = await api('-H', 'X-GitHub-Api-Version: 2026-03-10', route + '/' + result.uuid);
    }
    if (result?.status === 'failed') reject(result.details?.message ?? 'GitHub rejected the merge queue request.');
    return { message: { merged: 'Merged on GitHub.', enqueued: 'Added to the GitHub merge queue.' }[result?.status] ??
      'GitHub accepted the queue request. Check the pull request for its result.', url: pr.url };
  }
  reject('Unknown action.', 404);
}

export function githubError(error, write = false) {
  if (error.publicStatus) return { error: error.message, status: error.publicStatus };
  const detail = String(error.stderr ?? '').split('\n').find(line => line.startsWith('gh: '));
  if (detail && /\(HTTP (401|403|404|405|409|422)\)/.test(detail)) {
    return { error: detail.slice(4, 450), status: Number(detail.match(/\(HTTP (\d+)\)/)[1]) };
  }
  return { error: write ? 'The result could not be confirmed. Check GitHub before retrying.' : 'GitHub could not load this data.', status: 502 };
}
