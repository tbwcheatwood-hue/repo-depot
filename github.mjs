import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';

const exec = promisify(execFile);
export const owner = process.env.REPO_DEPOT_OWNER || 'tbwcheatwood-hue';
const snapshot = await readFile(process.env.REPO_DEPOT_SNAPSHOT ?? new URL('./data/snapshot.json', import.meta.url), 'utf8')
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

export async function issuesInfo({ repo, state, page, catalog }) {
  if (!viewer) return { error: 'Connect GitHub CLI and refresh to load issues.' };
  const route = repo ? 'repos/' + repo + '/issues?' : 'issues?filter=all&';
  const batch = await api(route + 'state=' + state + '&sort=updated&direction=desc&per_page=100&page=' + page);
  const known = new Set(catalog.map(name => name.toLowerCase()));
  const issues = batch.filter(item => !item.pull_request).map(item => ({
    ...row(item), comments: item.comments, reason: item.state_reason,
    assignees: item.assignees.map(user => user.login),
    labels: item.labels.map(label => typeof label === 'string' ? label : label.name),
    milestone: item.milestone?.title
  })).filter(item => known.has(item.repo.toLowerCase()));
  return { issues, more: batch.length === 100, page };
}

const deploymentFields = `id commitOid createdAt updatedAt state latestEnvironment originalEnvironment
  description task ref { name } creator { login }
  latestStatus { state description environmentUrl logUrl createdAt }`;
const deploymentOrder = 'orderBy:{field:CREATED_AT,direction:DESC}';

function summarizeDeployment(deployment) {
  return {
    id: deployment.id, sha: deployment.commitOid, ref: deployment.ref?.name, actor: deployment.creator?.login,
    environment: deployment.latestEnvironment ?? deployment.originalEnvironment,
    state: (deployment.latestStatus?.state ?? deployment.state ?? 'unknown').toLowerCase(),
    description: deployment.latestStatus?.description ?? deployment.description, task: deployment.task,
    url: deployment.latestStatus?.environmentUrl, logs: deployment.latestStatus?.logUrl,
    createdAt: deployment.createdAt, updatedAt: deployment.latestStatus?.createdAt ?? deployment.updatedAt
  };
}

async function mapBatches(items, width, work) {
  const result = [];
  for (let offset = 0; offset < items.length; offset += width) {
    result.push(...await Promise.all(items.slice(offset, offset + width).map(work)));
  }
  return result;
}

export async function deploymentOverview(repos) {
  if (!viewer) return { error: 'Connect GitHub CLI and refresh to load deployments.' };
  const chunks = [];
  for (let offset = 0; offset < repos.length; offset += 10) chunks.push(repos.slice(offset, offset + 10));
  const results = await mapBatches(chunks, 3, async names => {
    const fields = names.map((repo, index) => {
      const [namespace, name] = repo.split('/');
      return `r${index}:repository(owner:${JSON.stringify(namespace)},name:${JSON.stringify(name)}) {
        environments(first:50) { totalCount nodes { name latestCompletedDeployment { ${deploymentFields} } } }
        deployments(first:30,${deploymentOrder}) { totalCount nodes { ${deploymentFields} } }
      }`;
    });
    const response = await api('graphql', '-f', 'query=query {' + fields.join('\n') + '}').catch(() => null);
    return names.map((repo, index) => {
      const repository = response?.data?.['r' + index];
      if (!repository) return { repo, unavailable: true, environments: [] };
      const groups = new Map();
      for (const environment of repository.environments.nodes) groups.set(environment.name, []);
      const recent = repository.deployments.nodes.map(summarizeDeployment);
      for (const deployment of recent) {
        if (!deployment.environment) continue;
        if (!groups.has(deployment.environment)) groups.set(deployment.environment, []);
        groups.get(deployment.environment).push(deployment);
      }
      for (const { name, latestCompletedDeployment } of repository.environments.nodes) {
        if (!latestCompletedDeployment) continue;
        const deployments = groups.get(name);
        if (!deployments.some(deployment => deployment.id === latestCompletedDeployment.id)) deployments.push(summarizeDeployment(latestCompletedDeployment));
      }
      return { repo, limited: repository.environments.totalCount > 50 || repository.deployments.totalCount > 30,
        environments: [...groups].map(([name, deployments]) => {
          deployments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          return { name, latest: deployments[0], successful: deployments.find(item => ['success', 'active'].includes(item.state)) };
        }) };
    });
  });
  return { repos: results.flat() };
}

const deploymentHistoryQuery = `query($owner:String!,$repo:String!,$environment:String!,$cursor:String) {
  repository(owner:$owner,name:$repo) {
    deployments(first:25,after:$cursor,environments:[$environment],${deploymentOrder}) {
      totalCount pageInfo { hasNextPage endCursor } nodes { ${deploymentFields} }
    }
  }
}`;

export async function deploymentHistory(repo, environment, cursor) {
  if (!viewer) return { error: 'Connect GitHub CLI and refresh to load deployment history.' };
  const [namespace, name] = repo.split('/');
  const args = ['graphql', '-f', 'query=' + deploymentHistoryQuery, '-f', 'owner=' + namespace,
    '-f', 'repo=' + name, '-f', 'environment=' + environment];
  if (cursor) args.push('-f', 'cursor=' + cursor);
  const history = (await api(...args))?.data?.repository?.deployments;
  if (!history) reject('GitHub did not return history for that environment.', 404);
  return { deployments: history.nodes.map(summarizeDeployment), total: history.totalCount,
    cursor: history.pageInfo.hasNextPage ? history.pageInfo.endCursor : null };
}

const pendingRoute = (repo, id) => 'repos/' + repo + '/actions/runs/' + id + '/pending_deployments';

export async function deploymentApprovals(repos) {
  if (!viewer) return { error: 'Connect GitHub CLI and refresh to load approval requests.' };
  const results = await mapBatches(repos, 6, async repo => {
    try {
      const result = await api('repos/' + repo + '/actions/runs?status=waiting&per_page=30');
      const pending = await mapBatches(result.workflow_runs, 3, async run => {
        try {
          const environments = await api(pendingRoute(repo, run.id));
          return environments.map(entry => ({
            repo, run: run.id, title: run.display_title ?? run.name, attempt: run.run_attempt,
            sha: run.head_sha, branch: run.head_branch, url: run.html_url,
            id: entry.environment.id, environment: entry.environment.name,
            canApprove: entry.current_user_can_approve === true,
            waitMinutes: entry.wait_timer, waitStartedAt: entry.wait_timer_started_at
          }));
        } catch { return null; }
      });
      return { repo, limited: result.total_count > 30 || pending.includes(null), requests: pending.flat().filter(Boolean) };
    } catch { return { repo, limited: true, requests: [] }; }
  });
  return { viewer, requests: results.flatMap(result => result.requests),
    incomplete: results.filter(result => result.limited).map(result => result.repo) };
}

function releaseVersion(release) {
  return createHash('sha256').update(JSON.stringify([
    release.draft, release.prerelease, release.tag_name, release.target_commitish,
    release.name, release.body
  ])).digest('hex');
}
function releaseSummary(release) {
  return {
    id: release.id, tag: release.tag_name, target: release.target_commitish,
    name: release.name, body: release.body, draft: release.draft, prerelease: release.prerelease,
    url: release.html_url, publishedAt: release.published_at, createdAt: release.created_at,
    version: releaseVersion(release)
  };
}
export async function releasesInfo(repo) {
  if (!viewer) return { error: 'Connect GitHub CLI and refresh to load releases.' };
  const root = 'repos/' + repo;
  const [repository, tags, branches, releases] = await Promise.all([
    api(root), pages(root + '/tags?per_page=100'), pages(root + '/branches?per_page=100'),
    api(root + '/releases?per_page=50')
  ]);
  return { repo, viewer, canWrite: canPush(repository), defaultBranch: repository.default_branch,
    tags: tags.map(tag => ({ name: tag.name, sha: tag.commit.sha })),
    branches: branches.map(branch => ({ name: branch.name, sha: branch.commit.sha })),
    releases: releases.map(releaseSummary) };
}

function httpStatus(error) {
  return Number(String(error.stderr ?? '').match(/\(HTTP (\d+)\)/)?.[1]);
}
export function validTag(tag) {
  return typeof tag === 'string' && tag.length > 0 && tag.length <= 240 &&
    !/[\x00-\x20\x7f~^:?*\[\\]/.test(tag) && !tag.includes('..') && !tag.includes('@{') &&
    tag !== '@' && !tag.endsWith('.') &&
    tag.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.lock'));
}
async function tagCommit(root, name) {
  let object;
  try {
    const path = name.split('/').map(encodeURIComponent).join('/');
    object = (await api(root + '/git/ref/tags/' + path)).object;
  } catch (error) {
    if (httpStatus(error) === 404) return null;
    throw error;
  }
  for (let depth = 0; object.type === 'tag' && depth < 8; depth++) {
    object = (await api(root + '/git/tags/' + object.sha)).object;
  }
  if (object.type !== 'commit') reject('The tag does not resolve to a commit.');
  return object.sha;
}
export async function compareTags(repo, base, head) {
  if (!viewer) return { error: 'Connect GitHub CLI and refresh to compare tags.' };
  if (!validTag(base) || !validTag(head) || base === head) reject('Choose two different Git tags.', 400);
  const root = 'repos/' + repo;
  const [oldSha, newSha] = await Promise.all([tagCommit(root, base), tagCommit(root, head)]);
  if (!oldSha || !newSha) reject('One of the selected tags is no longer available.', 404);
  const comparison = await api(root + '/compare/' + oldSha + '...' + newSha + '?per_page=100');
  return { base, head, oldSha, newSha, status: comparison.status,
    ahead: comparison.ahead_by, behind: comparison.behind_by, total: comparison.total_commits,
    url: comparison.html_url,
    commits: comparison.commits.map(item => ({
      sha: item.sha, url: item.html_url, title: item.commit.message.split('\n')[0]
    })),
    files: comparison.files?.map(file => ({
      path: file.filename, status: file.status, additions: file.additions, deletions: file.deletions
    })) ?? [] };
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
  if (action === 'deployment-approve') return await approveDeployment(input);
  if (action === 'release-draft' || action === 'release-publish') return await writeRelease(action, input);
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

async function approveDeployment(input) {
  if (!validRepo(input.repo) || !validRun(input.run) || !validRun(input.id) ||
      !Number.isSafeInteger(input.attempt) || !shaPattern.test(input.sha ?? '') ||
      typeof input.environment !== 'string' || typeof input.comment !== 'string' ||
      !input.comment.trim() || input.comment.length > 1000) reject('Provide an approval comment and a valid deployment target.', 400);
  const path = pendingRoute(input.repo, input.run);
  const [run, pending] = await Promise.all([
    api('repos/' + input.repo + '/actions/runs/' + input.run), api(path)
  ]);
  if (run.run_attempt !== input.attempt || run.head_sha !== input.sha) reject('The workflow run changed. Refresh and review the current attempt.');
  const target = pending.find(entry => String(entry.environment.id) === String(input.id));
  if (!target || target.environment.name !== input.environment) reject('This environment is no longer waiting on this run.');
  if (!target.current_user_can_approve) reject('GitHub does not allow your account to approve this environment.', 403);
  await api('-X', 'POST', path, '-F', 'environment_ids[]=' + input.id, '-f', 'state=approved', '-f', 'comment=' + input.comment.trim());
  return { message: 'GitHub accepted the deployment approval. Check the workflow run for execution status.', url: run.html_url };
}

async function writeRelease(action, input) {
  if (!validRepo(input.repo) || !validTag(input.tag) || !shaPattern.test(input.sha ?? '') ||
      !['existing', 'new'].includes(input.tagMode) || typeof input.prerelease !== 'boolean' ||
      typeof input.title !== 'string' || !input.title.trim() || input.title.length > 256 ||
      typeof input.body !== 'string' || input.body.length > 50000 || (input.id != null && !validRun(input.id))) {
    reject('Provide a valid release title, tag, target commit, and release notes.', 400);
  }
  const root = 'repos/' + input.repo;
  const repository = await api(root);
  if (!canPush(repository)) reject('GitHub write access is required to save or publish a release.', 403);
  const draft = action === 'release-draft';
  const [sha, releases] = await Promise.all([tagCommit(root, input.tag), pages(root + '/releases?per_page=100')]);
  if (input.tagMode === 'existing' && sha !== input.sha) reject('The selected tag changed. Reload the release workspace before continuing.');
  if (input.tagMode === 'new' && sha) reject('That tag already exists. Select it as an existing tag and confirm the target.');
  if (!sha) await api(root + '/commits/' + input.sha);
  if (releases.some(release => release.tag_name === input.tag && release.id !== input.id)) {
    reject('A release or draft already uses that tag. Open it from the release list.');
  }
  const path = root + '/releases' + (input.id == null ? '' : '/' + input.id);
  if (input.id != null) {
    const existing = await api(path);
    if (!existing.draft || releaseVersion(existing) !== input.version) reject('This draft changed on GitHub. Reload it before continuing.');
  }
  const result = await api('-X', input.id == null ? 'POST' : 'PATCH', path,
    '-f', 'tag_name=' + input.tag, '-f', 'target_commitish=' + input.sha,
    '-f', 'name=' + input.title.trim(), '-f', 'body=' + input.body,
    '-F', 'draft=' + draft, '-F', 'prerelease=' + input.prerelease);
  if (result?.draft !== draft) reject('GitHub returned an unexpected release state. Check the release list before retrying.');
  return { message: draft ? 'Draft saved on GitHub.' : 'Release published on GitHub.', url: result.html_url,
    release: releaseSummary(result) };
}

export function githubError(error, write = false) {
  if (error.publicStatus) return { error: error.message, status: error.publicStatus };
  const detail = String(error.stderr ?? '').split('\n').find(line => line.startsWith('gh: '));
  if (detail && /\(HTTP (401|403|404|405|409|422)\)/.test(detail)) {
    return { error: detail.slice(4, 450), status: Number(detail.match(/\(HTTP (\d+)\)/)[1]) };
  }
  return { error: write ? 'The result could not be confirmed. Check GitHub before retrying.' : 'GitHub could not load this data.', status: 502 };
}
