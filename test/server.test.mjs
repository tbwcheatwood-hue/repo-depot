import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const repo = {
  id: 1,
  name: 'demo',
  full_name: 'octo/demo',
  html_url: 'https://github.com/octo/demo',
  description: null,
  visibility: 'public',
  archived: false,
  default_branch: 'main',
  language: 'JavaScript',
  permissions: { push: true },
  allow_merge_commit: true,
  allow_squash_merge: true,
  allow_rebase_merge: true
};

const pull = {
  html_url: 'https://github.com/octo/demo/pull/7',
  title: 'Fix the thing',
  number: 7,
  state: 'open',
  draft: false,
  user: { login: 'octo' },
  updated_at: '2026-12-10T00:00:00Z'
};

const issue = {
  html_url: 'https://github.com/octo/demo/issues/3',
  title: 'A bug',
  number: 3,
  state: 'open',
  user: { login: 'octo' },
  updated_at: '2026-12-10T00:00:00Z',
  comments: 2,
  state_reason: null,
  assignees: [{ login: 'octo' }],
  labels: [{ name: 'bug' }],
  milestone: null
};

const sha = 'a'.repeat(40);
let failActions = false;
let server;
let base;
let port;
let realFetch;
const requests = [];

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-ratelimit-remaining': '57',
      'x-ratelimit-reset': '1900000000',
      ...headers
    }
  });
}

async function fakeGitHub(input, init = {}) {
  const url = new URL(String(input));
  const path = url.pathname;
  const method = String(init.method || 'GET').toUpperCase();
  let requestBody = null;
  try { requestBody = init.body ? JSON.parse(String(init.body)) : null; } catch { requestBody = null; }
  requests.push({ path, method, body: requestBody, headers: init.headers ?? {} });

  if (failActions && path.includes('/actions/')) throw new Error('network down');

  if (path === '/user') return json({ login: 'octo' });
  if (path === '/user/repos') return json([repo]);
  if (path === '/search/issues') {
    const query = url.searchParams.get('q') ?? '';
    return json({ items: query.includes('is:issue') ? [issue] : query.includes('is:pr') ? [pull] : [] });
  }
  if (path === '/graphql' && method === 'POST') {
    const payload = JSON.parse(String(init.body || '{}'));
    const query = String(payload.query ?? '');
    if (query.includes('statusCheckRollup')) {
      return json({ data: { p0: { pullRequest: { commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] } } } } });
    }
    if (query.includes('addPullRequestReviewThreadReply')) {
      return json({ data: { addPullRequestReviewThreadReply: { comment: { url: 'https://github.com/octo/demo/pull/7#discussion_r1' } } } });
    }
    if (query.includes('node(id:$id)')) {
      return json({ data: { node: { viewerCanReply: true, pullRequest: { url: pull.html_url } } } });
    }
    if (query.includes('reviewThreads')) {
      return json({
        data: {
          repository: {
            pullRequest: {
              reviewDecision: 'APPROVED',
              mergeStateStatus: 'CLEAN',
              reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] }
            }
          }
        }
      });
    }
    if (query.includes('environments(first:50)')) {
      return json({
        data: {
          r0: {
            environments: { totalCount: 1, nodes: [{ name: 'production', latestCompletedDeployment: null }] },
            deployments: { totalCount: 0, nodes: [] }
          }
        }
      });
    }
    if (query.includes('deployments(first:25')) {
      return json({
        data: {
          repository: {
            deployments: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] }
          }
        }
      });
    }
    return json({ data: {} });
  }

  if (path === '/repos/octo/demo') return json(repo);
  if (path === '/repos/octo/demo/issues') return json([issue]);
  if (path === '/repos/octo/demo/issues/3') return json({ ...issue, body: 'Steps to reproduce' });
  if (path === '/repos/octo/demo/issues/3/comments') {
    return json([{
      user: { login: 'octo' },
      body: 'I can reproduce this.',
      html_url: 'https://github.com/octo/demo/issues/3#issuecomment-1',
      created_at: '2026-12-10T00:00:00Z'
    }]);
  }
  if (path === '/repos/octo/demo/pulls/7') {
    return json({
      ...pull,
      head: { sha, ref: 'feature', repo: { id: 1 } },
      base: { ref: 'main', repo: { id: 1 } },
      merged: false,
      mergeable: true,
      body: 'Body',
      additions: 1,
      deletions: 1,
      changed_files: 1
    });
  }
  if (path === '/repos/octo/demo/pulls/7/files') {
    return json([{ filename: 'a.js', additions: 1, deletions: 0, patch: '@@ -1 +1 @@\n-a\n+b' }]);
  }
  if (path === '/repos/octo/demo/pulls/7/reviews') {
    return method === 'POST' ? json({ html_url: 'https://github.com/octo/demo/pull/7#pullrequestreview-1' }, 201) : json([]);
  }
  if (path === '/repos/octo/demo/pulls/7/merge' && method === 'PUT') {
    return json({ merged: true, message: 'Pull Request successfully merged' });
  }
  if (path === '/repos/octo/demo/pulls/7/merge-async' && method === 'PUT') {
    return json({ uuid: 'u1', status: 'enqueued' });
  }
  if (path === '/repos/octo/demo/actions/runs/99') {
    return json({
      id: 99,
      name: 'CI',
      display_title: 'Fix the thing',
      status: 'completed',
      conclusion: 'failure',
      html_url: 'https://github.com/octo/demo/actions/runs/99',
      head_branch: 'feature',
      head_sha: sha,
      run_attempt: 1
    });
  }
  if (path === '/repos/octo/demo/actions/runs/99/rerun-failed-jobs' && method === 'POST') {
    return json({}, 201);
  }
  if (path === '/repos/octo/demo/actions/runs/99/pending_deployments') {
    return method === 'POST' ? json({}, 201) : json([{
      environment: { id: 5, name: 'production' },
      current_user_can_approve: true
    }]);
  }
  if (path === '/repos/octo/demo/commits/' + sha) return json({ sha });
  if (path.endsWith('/check-runs')) {
    return json({ total_count: 1, check_runs: [{ name: 'ci', conclusion: 'success', status: 'completed', html_url: 'https://github.com/octo/demo/runs/1' }] });
  }
  if (path.endsWith('/statuses')) return json([]);
  if (path.endsWith('/reviews')) return json([]);
  if (path === '/repos/octo/demo/actions/runs') return json({ total_count: 0, workflow_runs: [] });
  if (path === '/repos/octo/demo/actions/workflows') return json({ total_count: 0, workflows: [] });
  if (path === '/repos/octo/demo/releases') {
    if (method === 'POST') {
      const payload = JSON.parse(String(init.body || '{}'));
      return json({
        id: 9,
        tag_name: payload.tag_name,
        target_commitish: payload.target_commitish,
        name: payload.name,
        body: payload.body,
        draft: payload.draft,
        prerelease: payload.prerelease,
        html_url: 'https://github.com/octo/demo/releases/tag/' + payload.tag_name,
        published_at: null,
        created_at: '2026-12-10T00:00:00Z'
      }, 201);
    }
    return json([]);
  }
  if (path === '/repos/octo/demo/tags') return json([]);
  if (path === '/repos/octo/demo/branches') return json([]);

  return json({ message: 'Not Found' }, 404);
}

function rawRequest(path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path,
      method,
      headers: { host: '127.0.0.1:' + port, ...headers }
    }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: text, headers: res.headers }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const get = (path, headers = {}) => realFetch(base + path, { headers });
const write = (action, input) => rawRequest('/api/write/' + action, {
  method: 'POST',
  headers: { origin: base, 'content-type': 'application/json' },
  body: JSON.stringify(input)
});

before(async () => {
  process.env.REPO_DEPOT_OWNER = 'octo';
  process.env.GITHUB_TOKEN = 'test-token';
  process.env.GITHUB_API_URL = 'https://api.github.test';
  process.env.REPO_DEPOT_CACHE_TTL_MS = '0';
  process.env.REPO_DEPOT_HTTP_RETRIES = '0';
  realFetch = globalThis.fetch;
  globalThis.fetch = fakeGitHub;

  const { createRepoDepotServer } = await import('../src/server/app.mjs');
  server = createRepoDepotServer({ port: 0, host: '127.0.0.1', revision: 'test-rev', startedAt: Date.now() - 5_000 });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  port = server.address().port;
  base = 'http://127.0.0.1:' + port;
});

after(async () => {
  globalThis.fetch = realFetch;
  server.closeAllConnections?.();
  await new Promise(resolve => server.close(resolve));
});

test('health reports uptime and an unknown rate limit before the first call', async () => {
  const response = await get('/api/health');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.app, 'repo-depot');
  assert.equal(body.revision, 'test-rev');
  assert.ok(body.uptime >= 4);
  assert.equal(body.rateLimit.unknown, true);
});

test('dashboard loads the mocked portfolio and records rate-limit headers', async () => {
  const response = await get('/api/dashboard');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.github.source, 'live');
  assert.equal(body.github.repos.length, 1);
  assert.equal(body.github.repos[0].fullName, 'octo/demo');
  assert.equal(body.github.prs.length, 1);
  assert.equal(body.github.issues.length, 1);
  assert.equal(body.github.checksSampled, 1);
  assert.deepEqual(body.github.failures, []);

  const health = await (await get('/api/health')).json();
  assert.equal(health.rateLimit.remaining, 57);
  assert.equal(health.rateLimit.unknown, false);
});

test('POST dashboard refreshes when the local origin matches', async () => {
  const response = await rawRequest('/api/dashboard', {
    method: 'POST',
    headers: { origin: base, 'content-length': '0' }
  });
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(response.body).github.source, 'live');
});

test('POST without a local origin is rejected', async () => {
  const response = await rawRequest('/api/dashboard', { method: 'POST', headers: { 'content-length': '0' } });
  assert.equal(response.status, 403);
  assert.deepEqual(JSON.parse(response.body), { error: 'Local origin required' });
});

test('cross-site requests and foreign Host headers are rejected', async () => {
  const crossSite = await get('/api/health', { 'sec-fetch-site': 'cross-site' });
  assert.equal(crossSite.status, 403);
  assert.deepEqual(await crossSite.json(), { error: 'Local requests only' });

  const foreign = await rawRequest('/api/health', { headers: { host: 'evil.example' } });
  assert.equal(foreign.status, 403);
  assert.deepEqual(JSON.parse(foreign.body), { error: 'Local requests only' });
});

test('serves the module entry, styles and static assets', async () => {
  const index = await get('/');
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-type') ?? '', /text\/html/);
  const html = await index.text();
  assert.match(html, /Repo Depot/);
  assert.match(html, /\/js\/app\.js/);
  assert.match(html, /\/css\/fix\.css/);
  assert.match(html, /data-page="fix"/);
  assert.match(html, /id="ai-pill-slot"/);

  const module = await get('/js/app.js');
  assert.equal(module.status, 200);
  assert.match(module.headers.get('content-type') ?? '', /text\/javascript/);
  assert.match(await module.text(), /from '\.\/state\.js'/);

  const view = await get('/js/views/today.js');
  assert.equal(view.status, 200);

  const head = await realFetch(base + '/style.css', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.match(head.headers.get('content-type') ?? '', /text\/css/);
});

test('rejects path traversal attempts without leaking server files', async () => {
  for (const path of ['/%2e%2e/server.mjs', '/js/%2e%2e/%2e%2e/server.mjs', '/%2e%2e%2fserver.mjs', '/%5c..%5cserver.mjs']) {
    const response = await rawRequest(path);
    assert.equal(response.status, 404, path);
    assert.equal(response.body.includes('createRepoDepotServer'), false, path);
    assert.equal(response.body.includes('node:http'), false, path);
  }
});

test('validates pull request, issue and release routes', async () => {
  const badPr = await get('/api/pr?url=' + encodeURIComponent('https://example.com/x'));
  assert.equal(badPr.status, 400);
  assert.deepEqual(await badPr.json(), { error: 'Enter a GitHub pull request URL.' });

  const badIssue = await get('/api/issues?state=bogus');
  assert.equal(badIssue.status, 400);
  assert.deepEqual(await badIssue.json(), { error: 'Invalid issue filters.' });

  const badRelease = await get('/api/releases?repo=bad');
  assert.equal(badRelease.status, 400);
  assert.deepEqual(await badRelease.json(), { error: 'Select a repository.' });

  const badIssueUrl = await get('/api/issue?url=' + encodeURIComponent('https://example.com/x/issues/1'));
  assert.equal(badIssueUrl.status, 400);
  assert.deepEqual(await badIssueUrl.json(), { error: 'Enter a GitHub issue URL.' });
});

test('issue detail returns the body and comments for the Fix tab', async () => {
  const response = await get('/api/issue?url=' + encodeURIComponent('https://github.com/octo/demo/issues/3'));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.issue.number, 3);
  assert.equal(body.issue.body, 'Steps to reproduce');
  assert.equal(body.comments[0].author, 'octo');
  assert.equal(body.comments[0].body, 'I can reproduce this.');
});

test('pull request inspector returns live detail with checks and files', async () => {
  const response = await get('/api/pr?url=' + encodeURIComponent('https://github.com/octo/demo/pull/7'));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.source, 'live');
  assert.equal(body.repo, 'octo/demo');
  assert.equal(body.head, 'feature');
  assert.equal(body.reviewDecision, 'APPROVED');
  assert.equal(body.canWrite, true);
  assert.deepEqual(body.mergeMethods, ['merge', 'squash', 'rebase']);
  assert.equal(body.files[0].path, 'a.js');
  assert.equal(body.checks[0].name, 'ci');
  assert.deepEqual(body.threads, []);
});

test('issues, actions, releases and deployments return normalized payloads', async () => {
  const issues = await get('/api/issues?repo=octo/demo&state=open');
  assert.equal(issues.status, 200);
  assert.equal((await issues.json()).issues[0].repo, 'octo/demo');

  const actions = await get('/api/actions?repo=octo/demo');
  assert.equal(actions.status, 200);
  assert.deepEqual(await actions.json(), { repo: 'octo/demo', viewer: 'octo', canWrite: true, workflows: [], runs: [] });

  const releases = await get('/api/releases?repo=octo/demo');
  assert.equal(releases.status, 200);
  const releaseBody = await releases.json();
  assert.equal(releaseBody.defaultBranch, 'main');
  assert.deepEqual(releaseBody.releases, []);

  const deployments = await get('/api/deployments');
  assert.equal(deployments.status, 200);
  const overview = await deployments.json();
  assert.equal(overview.repos[0].repo, 'octo/demo');
  assert.equal(overview.repos[0].environments[0].name, 'production');

  const history = await get('/api/deployment-history?repo=octo/demo&environment=production');
  assert.equal(history.status, 200);
  const historyBody = await history.json();
  assert.deepEqual(historyBody.deployments, []);
  assert.equal(historyBody.cursor, null);

  const approvals = await get('/api/deployment-approvals');
  assert.equal(approvals.status, 200);
  assert.deepEqual(await approvals.json(), { viewer: 'octo', requests: [], incomplete: [] });
});

test('write route requires JSON and unknown routes return JSON 404', async () => {
  const write = await rawRequest('/api/write/merge', {
    method: 'POST',
    headers: { origin: base, 'content-type': 'text/plain' },
    body: '{}'
  });
  assert.equal(write.status, 415);
  assert.deepEqual(JSON.parse(write.body), { error: 'JSON required.' });

  const missing = await get('/api/does-not-exist');
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: 'Page not found.' });

  const missingFile = await get('/missing.js');
  assert.equal(missingFile.status, 404);
});

test('write actions send the expected GitHub requests', async () => {
  await get('/api/dashboard');
  requests.length = 0;
  const common = { actor: 'octo', sha, url: 'https://github.com/octo/demo/pull/7' };

  const review = await write('review', { ...common, event: 'COMMENT', body: 'Looks good' });
  assert.equal(review.status, 200);
  assert.equal(JSON.parse(review.body).message, 'Review submitted.');

  const reply = await write('reply', { ...common, thread: 'PRRT_test', body: 'A reply' });
  assert.equal(reply.status, 200);
  assert.equal(JSON.parse(reply.body).message, 'Reply posted.');

  const rerun = await write('rerun', { actor: 'octo', repo: 'octo/demo', id: 99, attempt: 1 });
  assert.equal(rerun.status, 200);

  const merge = await write('merge', { ...common, method: 'merge' });
  assert.equal(merge.status, 200);

  const queue = await write('merge', { ...common, method: 'queue' });
  assert.equal(queue.status, 200);
  assert.equal(JSON.parse(queue.body).message, 'Added to the GitHub merge queue.');

  const release = {
    actor: 'octo', repo: 'octo/demo', tag: 'v9.9.9', tagMode: 'new', sha,
    title: 'Release 9.9.9', body: 'Notes', prerelease: false
  };
  const draft = await write('release-draft', release);
  assert.equal(draft.status, 200);
  assert.equal(JSON.parse(draft.body).release.draft, true);

  const publish = await write('release-publish', release);
  assert.equal(publish.status, 200);
  assert.equal(JSON.parse(publish.body).release.draft, false);

  const approval = await write('deployment-approve', {
    actor: 'octo', repo: 'octo/demo', run: 99, id: 5, attempt: 1, sha,
    environment: 'production', comment: 'Ship it'
  });
  assert.equal(approval.status, 200);

  const reviewCall = requests.find(item => item.path === '/repos/octo/demo/pulls/7/reviews' && item.method === 'POST');
  assert.equal(reviewCall?.body.commit_id, sha);
  assert.equal(reviewCall?.body.event, 'COMMENT');

  const replyCall = requests.find(item => item.path === '/graphql' && item.body?.query?.includes('addPullRequestReviewThreadReply'));
  assert.equal(replyCall?.body.variables.thread, 'PRRT_test');
  assert.equal(replyCall?.body.variables.body, 'A reply');

  assert.ok(requests.some(item => item.path === '/repos/octo/demo/actions/runs/99/rerun-failed-jobs' && item.method === 'POST'));
  assert.deepEqual(requests.find(item => item.path === '/repos/octo/demo/pulls/7/merge')?.body, { sha, merge_method: 'merge' });
  assert.deepEqual(requests.find(item => item.path === '/repos/octo/demo/pulls/7/merge-async')?.body, { sha, merge_action: 'merge_queue' });

  const releases = requests.filter(item => item.path === '/repos/octo/demo/releases' && item.method === 'POST');
  assert.deepEqual(releases.map(item => item.body.draft), [true, false]);

  const approvalCall = requests.find(item => item.path === '/repos/octo/demo/actions/runs/99/pending_deployments' && item.method === 'POST');
  assert.deepEqual(approvalCall?.body, { environment_ids: [5], state: 'approved', comment: 'Ship it' });

  const forbidden = await write('merge', { ...common, method: 'merge', actor: 'someone-else' });
  assert.equal(forbidden.status, 403);
});

test('GitHub failures return a stable public error with no stack trace', async () => {
  failActions = true;
  try {
    const response = await get('/api/actions?repo=octo/demo');
    assert.equal(response.status, 502);
    const text = await response.text();
    assert.deepEqual(JSON.parse(text), { error: 'GitHub could not load this data.' });
    assert.equal(text.includes('network down'), false);
    assert.equal(text.includes('stack'), false);
  } finally {
    failActions = false;
  }
});
