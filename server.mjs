import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { actionsInfo, compareTags, deploymentApprovals, deploymentHistory, deploymentOverview, githubError, inspect, issuesInfo, mutate, parsePR, portfolio, releasesInfo, validRepo, validRun } from './github.mjs';

const port = Number(process.env.PORT || 4174);
const host = '127.0.0.1';
const revision = (await readFile(new URL('./VERSION', import.meta.url), 'utf8').catch(() => 'workspace')).trim();
const staticFiles = new Map([
  ['/', ['index.html', 'text/html']], ['/app.js', ['app.js', 'text/javascript']],
  ['/portfolio-ui.js', ['portfolio-ui.js', 'text/javascript']], ['/deployments-ui.js', ['deployments-ui.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
]);
let current;
let refreshInProgress;
function refresh() {
  refreshInProgress ??= portfolio().then(github => {
    const { details, checkSummary, ...publicData } = github;
    const openDetails = github.prs.filter(pr => pr.state === 'open')
      .map(pr => details[pr.url.toLowerCase()]).filter(detail => detail?.statuses || detail?.runs);
    const failures = checkSummary
      ? checkSummary.filter(check => ['ERROR', 'FAILURE'].includes(check.state)).map(check => check.url)
      : openDetails.filter(detail => {
      return detail?.statuses?.some(status => ['error', 'failure'].includes(status.state))
        || detail?.runs?.some(run => ['failure', 'timed_out', 'action_required'].includes(run.conclusion));
    }).map(detail => detail.url);
    return { github: { ...publicData, failures, checksSampled: checkSummary?.length ?? openDetails.length } };
  }).then(data => (current = data)).finally(() => { refreshInProgress = null; });
  return refreshInProgress;
}

const writes = new Set();
const deploymentCache = new Map();
function cachedDeployment(key, fetch) {
  const previous = deploymentCache.get(key);
  if (previous && Date.now() < previous.expires) return previous.result;
  const entry = { expires: Infinity };
  entry.result = fetch().then(value => {
    entry.expires = Date.now() + (value.error ? 3000 : 30000);
    return value;
  }, error => {
    if (deploymentCache.get(key) === entry) deploymentCache.delete(key);
    throw error;
  });
  deploymentCache.set(key, entry);
  return entry.result;
}
async function readInput(req) {
  const buffers = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 131072) return null;
    buffers.push(chunk);
  }
  try {
    const input = JSON.parse(Buffer.concat(buffers).toString());
    return input && typeof input === 'object' && !Array.isArray(input) ? input : null;
  } catch { return null; }
}

const server = createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  function json(value, status = 200) {
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
  }
  if (req.headers.host !== host + ':' + port || req.headers['sec-fetch-site'] === 'cross-site') return json({ error: 'Local requests only' }, 403);
  const url = new URL(req.url, 'http://' + host);
  if (req.method === 'POST' && req.headers.origin !== 'http://' + host + ':' + port) return json({ error: 'Local origin required' }, 403);
  try {
    if (req.method === 'GET' && url.pathname === '/api/health') return json({ app: 'repo-depot', revision });
    if (req.method === 'GET' && staticFiles.has(url.pathname)) {
      const [file, type] = staticFiles.get(url.pathname);
      const content = await readFile(new URL('./public/' + file, import.meta.url));
      return res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' }).end(content);
    }
    if (url.pathname === '/api/dashboard' && (req.method === 'GET' || req.method === 'POST')) {
      if (req.method === 'POST') deploymentCache.clear();
      return json(req.method === 'POST' || !current ? await refresh() : current);
    }
    if (req.method === 'GET' && url.pathname === '/api/pr') {
      const pr = parsePR(url.searchParams.get('url') ?? '');
      if (!pr || !validRepo(pr.repo)) return json({ error: 'Enter a GitHub pull request URL.' }, 400);
      if (!current) await refresh();
      return json(await inspect(pr));
    }
    if (req.method === 'GET' && url.pathname === '/api/actions') {
      const repo = url.searchParams.get('repo'), id = url.searchParams.get('id');
      if (!validRepo(repo) || (id && !validRun(id))) return json({ error: 'Select a repository and valid run.' }, 400);
      if (!current) await refresh();
      return json(await actionsInfo(repo, id));
    }
    if (req.method === 'GET' && url.pathname === '/api/issues') {
      const repo = url.searchParams.get('repo');
      const state = url.searchParams.get('state') ?? 'open';
      const page = Number(url.searchParams.get('page') ?? 1);
      if ((repo && !validRepo(repo)) || !['open', 'closed', 'all'].includes(state) || !Number.isSafeInteger(page) || page < 1) {
        return json({ error: 'Invalid issue filters.' }, 400);
      }
      if (!current) await refresh();
      const catalog = current.github.repos.map(item => item.fullName);
      return json(await issuesInfo({ repo, state, page, catalog }));
    }
    if (req.method === 'GET' && ['/api/releases', '/api/compare-tags'].includes(url.pathname)) {
      const repo = url.searchParams.get('repo');
      if (!validRepo(repo)) return json({ error: 'Select a repository.' }, 400);
      if (!current) await refresh();
      return json(url.pathname === '/api/releases' ? await releasesInfo(repo) :
        await compareTags(repo, url.searchParams.get('base'), url.searchParams.get('head')));
    }
    if (req.method === 'GET' && ['/api/deployments', '/api/deployment-history', '/api/deployment-approvals'].includes(url.pathname)) {
      if (!current) await refresh();
      const repo = url.searchParams.get('repo');
      const catalog = current.github.repos.map(item => item.fullName);
      if (repo && (!validRepo(repo) || !catalog.includes(repo))) return json({ error: 'Choose a repository from the catalog.' }, 400);
      if (url.pathname === '/api/deployment-history') {
        const environment = url.searchParams.get('environment');
        const cursor = url.searchParams.get('cursor');
        if (!repo || !environment || environment.length > 255 || (cursor && cursor.length > 512)) return json({ error: 'Choose a deployment environment.' }, 400);
        return json(await deploymentHistory(repo, environment, cursor));
      }
      const lookup = url.pathname === '/api/deployments' ? deploymentOverview : deploymentApprovals;
      const names = repo ? [repo] : catalog;
      return json(await cachedDeployment(url.pathname + ':' + (repo || '*'), () => lookup(names)));
    }
    const action = url.pathname.match(/^\/api\/write\/(review|reply|rerun|merge|release-draft|release-publish|deployment-approve)$/)?.[1];
    if (req.method === 'POST' && action) {
      if (req.headers['content-type'] !== 'application/json') return json({ error: 'JSON required.' }, 415);
      const input = await readInput(req);
      if (!input) return json({ error: 'Invalid action payload.' }, 400);
      const key = action.startsWith('release-') ? 'release:' + String(input.repo).toLowerCase()
        : action === 'deployment-approve' ? 'deployment:' + String(input.repo).toLowerCase() + '/' + String(input.run)
        : action === 'rerun' ? String(input.repo) + '/' + String(input.id) : parsePR(typeof input.url === 'string' ? input.url : '')?.url.toLowerCase();
      if (!key) return json({ error: 'Invalid target.' }, 400);
      if (writes.has(key)) return json({ error: 'An action is already in progress for this target.' }, 409);
      writes.add(key);
      try {
        const result = await mutate(action, input);
        if (action === 'deployment-approve') deploymentCache.clear();
        return json(result);
      } finally { writes.delete(key); }
    }
    return json({ error: 'Page not found.' }, 404);
  } catch (error) {
    const result = githubError(error, url.pathname.startsWith('/api/write/'));
    return json({ error: result.error }, result.status);
  }
});
server.listen(port, host, () => console.log('Repo Depot running at http://' + host + ':' + port));
