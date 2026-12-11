import { createServer } from 'node:http';
import {
  actionsInfo,
  compareTags,
  deploymentApprovals,
  deploymentHistory,
  deploymentOverview,
  githubError,
  getRateLimit,
  inspect,
  issueInfo,
  issuesInfo,
  mutate,
  parseIssue,
  parsePR,
  portfolio,
  releasesInfo,
  validRepo,
  validRun
} from '../github/index.mjs';
import { TtlCache } from '../github/cache.mjs';
import { handleAiRequest } from '../ai/index.mjs';
import { handleGitRequest } from '../git/index.mjs';
import { sendStatic } from './static.mjs';

/**
 * @param {any} res
 * @param {any} value
 * @param {number} [status]
 */
function json(res, value, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(value));
}

/**
 * Validate the `Host` header against the loopback bind. A configured port must
 * match; an ephemeral port (0, used by tests) accepts any explicit port.
 * @param {string | undefined} hostHeader
 * @param {number} port
 * @param {string} bindHost
 */
function hostAllowed(hostHeader, port, bindHost) {
  if (!hostHeader) return false;
  let parsed;
  try {
    parsed = new URL('http://' + hostHeader);
  } catch {
    return false;
  }
  const allowed = new Set(['127.0.0.1', 'localhost', '[::1]']);
  if (bindHost && bindHost !== '0.0.0.0' && bindHost !== '::') allowed.add(bindHost);
  if (!allowed.has(parsed.hostname)) return false;
  if (!parsed.port) return false;
  return port === 0 || Number(parsed.port) === port;
}

/**
 * Writes must come from the same loopback origin that served the page.
 * @param {any} req
 * @param {number} port
 * @param {string} bindHost
 */
function originAllowed(req, port, bindHost) {
  if (req.method !== 'POST') return true;
  if (!hostAllowed(req.headers.host, port, bindHost)) return false;
  const origin = req.headers.origin;
  if (typeof origin !== 'string') return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'http:' && parsed.host.toLowerCase() === String(req.headers.host).toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Create the Repo Depot HTTP server without starting it.
 * @param {{ port?: number, host?: string, revision?: string, startedAt?: number }} [options]
 */
export function createRepoDepotServer({ port = Number(process.env.PORT || 4174), host = process.env.REPO_DEPOT_HOST || '127.0.0.1', revision = 'workspace', startedAt = Date.now() } = {}) {
  /** @type {any} */
  let current;
  /** @type {Promise<any> | null} */
  let refreshInProgress = null;

  async function refresh() {
    refreshInProgress ??= portfolio().then(github => {
      const { details, checkSummary, ...publicData } = github;
      const openDetails = (github.prs ?? []).filter(/** @param {any} pr */ pr => pr.state === 'open')
        .map(/** @param {any} pr */ pr => details?.[pr.url?.toLowerCase()]).filter(/** @param {any} detail */ detail => detail?.statuses || detail?.runs);
      const failures = checkSummary
        ? checkSummary.filter(/** @param {any} check */ check => ['ERROR', 'FAILURE'].includes(check.state)).map(/** @param {any} check */ check => check.url)
        : openDetails.filter(/** @param {any} detail */ detail =>
          detail?.statuses?.some(/** @param {any} status */ status => ['error', 'failure'].includes(status.state)) ||
          detail?.runs?.some(/** @param {any} run */ run => ['failure', 'timed_out', 'action_required'].includes(run.conclusion))
        ).map(/** @param {any} detail */ detail => detail.url);
      return { github: { ...publicData, failures, checksSampled: checkSummary?.length ?? openDetails.length } };
    }).then(data => (current = data)).finally(() => { refreshInProgress = null; });
    return refreshInProgress;
  }

  /** @type {Set<string>} */
  const writes = new Set();
  const deploymentCache = new TtlCache({ ttlMs: 30_000, maxEntries: 64 });

  /**
   * Deduplicate in-flight deployment reads and cache results for 30 seconds.
   * @param {string} key
   * @param {() => Promise<any>} fetcher
   */
  function cachedDeployment(key, fetcher) {
    const previous = deploymentCache.get(key);
    if (previous) return previous;
    const entryPromise = fetcher().then(value => {
      deploymentCache.set(key, entryPromise, { ttlMs: value?.error ? 3_000 : 30_000 });
      return value;
    }, error => {
      if (deploymentCache.peek(key)?.value === entryPromise) deploymentCache.delete(key);
      throw error;
    });
    // Hold in-flight callers until the promise settles.
    deploymentCache.set(key, entryPromise, { ttlMs: Infinity });
    return entryPromise;
  }

  /** @param {any} req */
  async function readInput(req) {
    /** @type {Buffer[]} */
    const buffers = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 131_072) return null;
      buffers.push(chunk);
    }
    try {
      const input = JSON.parse(Buffer.concat(buffers).toString());
      return input && typeof input === 'object' && !Array.isArray(input) ? input : null;
    } catch {
      return null;
    }
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      return json(res, { error: 'Bad request.' }, 400);
    }

    if (!hostAllowed(req.headers.host, port, host)) return json(res, { error: 'Local requests only' }, 403);
    if (req.headers['sec-fetch-site'] === 'cross-site') return json(res, { error: 'Local requests only' }, 403);
    if (!originAllowed(req, port, host)) return json(res, { error: 'Local origin required' }, 403);

    try {
      if (req.method === 'GET' && url.pathname === '/api/health') {
        return json(res, {
          app: 'repo-depot',
          revision,
          uptime: Math.max(0, Math.round((Date.now() - startedAt) / 1_000)),
          rateLimit: getRateLimit()
        });
      }

      if (!url.pathname.startsWith('/api/') && await sendStatic(req, res, url)) return;

      if (url.pathname === '/api/dashboard' && (req.method === 'GET' || req.method === 'POST')) {
        if (req.method === 'POST') deploymentCache.clear();
        return json(res, req.method === 'POST' || !current ? await refresh() : current);
      }
      if (req.method === 'GET' && url.pathname === '/api/pr') {
        const pr = parsePR(url.searchParams.get('url') ?? '');
        if (!pr || !validRepo(pr.repo)) return json(res, { error: 'Enter a GitHub pull request URL.' }, 400);
        if (!current) await refresh();
        return json(res, await inspect(pr));
      }
      if (req.method === 'GET' && url.pathname === '/api/issue') {
        const issue = parseIssue(url.searchParams.get('url') ?? '');
        if (!issue || !validRepo(issue.repo)) return json(res, { error: 'Enter a GitHub issue URL.' }, 400);
        if (!current) await refresh();
        return json(res, await issueInfo(issue));
      }
      if (req.method === 'GET' && url.pathname === '/api/actions') {
        const repo = url.searchParams.get('repo');
        const id = url.searchParams.get('id');
        if (!validRepo(repo) || (id && !validRun(id))) return json(res, { error: 'Select a repository and valid run.' }, 400);
        if (!current) await refresh();
        return json(res, await actionsInfo(repo, id));
      }
      if (req.method === 'GET' && url.pathname === '/api/issues') {
        const repo = url.searchParams.get('repo');
        const state = url.searchParams.get('state') ?? 'open';
        const page = Number(url.searchParams.get('page') ?? 1);
        if ((repo && !validRepo(repo)) || !['open', 'closed', 'all'].includes(state) || !Number.isSafeInteger(page) || page < 1) {
          return json(res, { error: 'Invalid issue filters.' }, 400);
        }
        if (!current) await refresh();
        const catalog = current.github.repos.map(/** @param {any} item */ item => item.fullName);
        return json(res, await issuesInfo({ repo, state: /** @type {any} */ (state), page, catalog }));
      }
      if (req.method === 'GET' && ['/api/releases', '/api/compare-tags'].includes(url.pathname)) {
        const repo = url.searchParams.get('repo');
        if (!validRepo(repo)) return json(res, { error: 'Select a repository.' }, 400);
        if (!current) await refresh();
        return json(res, url.pathname === '/api/releases' ? await releasesInfo(repo) :
          await compareTags(repo, url.searchParams.get('base'), url.searchParams.get('head')));
      }
      if (req.method === 'GET' && ['/api/deployments', '/api/deployment-history', '/api/deployment-approvals'].includes(url.pathname)) {
        if (!current) await refresh();
        const repo = url.searchParams.get('repo');
        const catalog = current.github.repos.map(/** @param {any} item */ item => item.fullName);
        if (repo && (!validRepo(repo) || !catalog.includes(repo))) return json(res, { error: 'Choose a repository from the catalog.' }, 400);
        if (url.pathname === '/api/deployment-history') {
          const environment = url.searchParams.get('environment');
          const cursor = url.searchParams.get('cursor');
          if (!repo || !environment || environment.length > 255 || (cursor && cursor.length > 512)) {
            return json(res, { error: 'Choose a deployment environment.' }, 400);
          }
          return json(res, await deploymentHistory(repo, environment, cursor));
        }
        const lookup = url.pathname === '/api/deployments' ? deploymentOverview : deploymentApprovals;
        const names = repo ? [repo] : catalog;
        return json(res, await cachedDeployment(url.pathname + ':' + (repo || '*'), () => lookup(names)));
      }

      if (await handleAiRequest(req, res, url)) return;
      if (await handleGitRequest(req, res, url)) return;

      const action = url.pathname.match(/^\/api\/write\/(review|reply|rerun|merge|release-draft|release-publish|deployment-approve)$/)?.[1];
      if (req.method === 'POST' && action) {
        if (req.headers['content-type'] !== 'application/json') return json(res, { error: 'JSON required.' }, 415);
        const input = await readInput(req);
        if (!input) return json(res, { error: 'Invalid action payload.' }, 400);
        const key = action.startsWith('release-') ? 'release:' + String(input.repo).toLowerCase()
          : action === 'deployment-approve' ? 'deployment:' + String(input.repo).toLowerCase() + '/' + String(input.run)
            : action === 'rerun' ? String(input.repo) + '/' + String(input.id)
              : parsePR(typeof input.url === 'string' ? input.url : '')?.url.toLowerCase();
        if (!key) return json(res, { error: 'Invalid target.' }, 400);
        if (writes.has(key)) return json(res, { error: 'An action is already in progress for this target.' }, 409);
        writes.add(key);
        try {
          const result = await mutate(action, input);
          if (action === 'deployment-approve') deploymentCache.clear();
          return json(res, result);
        } finally {
          writes.delete(key);
        }
      }

      return json(res, { error: 'Page not found.' }, 404);
    } catch (error) {
      const result = githubError(error, url.pathname.startsWith('/api/write/'));
      return json(res, { error: result.error }, result.status);
    }
  });

  return server;
}
