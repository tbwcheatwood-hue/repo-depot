import { getClient } from './client.mjs';
import { owner, session } from './config.mjs';
import { loadSnapshot } from './snapshot.mjs';
import { normalizeIssue, normalizePullRequest } from './normalizers.mjs';
import { listRepos } from './repos.mjs';

/**
 * Read the check rollup for up to 100 open pull requests in batches of 20.
 * @param {{ repo: string, number: number | null, url: string | null }[]} prs
 * @param {import('./client.mjs').GitHubClient} client
 * @returns {Promise<{ url: string | null, state: string }[]>}
 */
async function headChecks(prs, client) {
  /** @type {{ url: string | null, state: string }[]} */
  const observed = [];
  for (let offset = 0; offset < Math.min(prs.length, 100); offset += 20) {
    const batch = prs.slice(offset, offset + 20);
    const fields = batch.map((pr, index) => {
      if (!pr.repo || !pr.number) return '';
      const [namespace, name] = pr.repo.split('/');
      return `p${index}:repository(owner:${JSON.stringify(namespace)},name:${JSON.stringify(name)}) {
        pullRequest(number:${pr.number}) { commits(last:1) { nodes { commit { statusCheckRollup { state } } } } }
      }`;
    });
    const query = fields.filter(Boolean).join('\n');
    if (!query) continue;
    const response = await client.graphql('query {' + query + '}').catch(() => null);
    batch.forEach((pr, index) => {
      const rollup = response?.['p' + index]?.pullRequest?.commits?.nodes?.[0]?.commit?.statusCheckRollup;
      if (rollup?.state) observed.push({ url: pr.url, state: rollup.state });
    });
  }
  return observed;
}

/**
 * Build the Today dashboard payload. Live data is used when credentials work;
 * a dated snapshot or an offline payload is returned otherwise.
 */
export async function portfolio() {
  const client = getClient();
  const previousViewer = session.viewer;
  let login = null;
  let setup;
  try {
    if (!(await client.hasToken())) {
      setup = 'Sign in with gh auth login --hostname github.com, then click Refresh.';
      throw new Error('GitHub credentials are unavailable');
    }
    login = (await client.rest('user', { fresh: true }))?.login;
    if (!login || (owner && login.toLowerCase() !== owner.toLowerCase())) {
      setup = 'The active GitHub login must match REPO_DEPOT_OWNER. Switch accounts or remove the override, then refresh.';
      throw new Error('GitHub account mismatch');
    }

    const search = async (/** @type {string} */ value) => {
      const result = await client.rest('search/issues?per_page=100&q=' + encodeURIComponent(value), { fresh: true });
      return (result?.items ?? []).map(normalizePullRequest);
    };

    const [repos, open, closed, requested, issuesRaw] = await Promise.all([
      listRepos(client),
      search('is:pr is:open user:' + login + ' sort:updated-desc'),
      search('is:pr is:closed user:' + login + ' sort:updated-desc'),
      search('is:pr is:open review-requested:' + login + ' sort:updated-desc'),
      search('is:issue is:open assignee:' + login + ' sort:updated-desc')
    ]);

    const prs = [...new Map([...requested, ...open, ...closed.slice(0, 25)].map(pr => [pr.url, pr])).values()];
    const checkSummary = await headChecks(prs.filter(pr => pr.state === 'open'), client);

    session.viewer = login;
    session.snapshotOwner = null;
    return {
      owner: login,
      viewer: login,
      source: 'live',
      capturedAt: new Date().toISOString(),
      repos,
      prs,
      reviewRequests: requested.map(pr => pr.url),
      issues: issuesRaw.map(normalizeIssue),
      checkSummary,
      details: {}
    };
  } catch (error) {
    if (process.env.REPO_DEPOT_DEBUG) console.error('GitHub portfolio read failed:', /** @type {any} */ (error).message);
    session.viewer = null;
    const expected = owner ?? login ?? previousViewer;
    const cached = await loadSnapshot(expected);
    session.snapshotOwner = cached ? expected : null;
    return {
      owner: expected,
      setup: setup ?? 'Check gh auth status --hostname github.com and your network connection, then click Refresh.',
      source: cached ? 'snapshot' : 'offline',
      capturedAt: cached?.capturedAt,
      repos: cached?.repos ?? [],
      prs: cached?.prs ?? [],
      issues: cached?.issues ?? [],
      reviewRequests: cached?.reviewRequests ?? [],
      details: cached?.details ?? {}
    };
  }
}
