import { api } from '../api.js';
import { getData, go, render, route } from '../state.js';
import { $, dataDate, empty, esc, header, link, sourceBanner, tag } from '../utils.js';
import { openApproval } from '../dialogs.js';

/** @type {{ scope: string, overview?: any, approvals?: any } | undefined} */
let view;
/** @type {{ target: any, items: any[], loading?: boolean, error?: string | null, cursor?: string | null, total?: number } | undefined} */
let history;
let filter = '';

/** @param {any} state */
const stateLabel = state => state?.replaceAll('_', ' ') ?? 'Unknown';
/** @param {any} state */
const stateTag = state => tag(stateLabel(state), ['success', 'active'].includes(state) ? 'good' :
  ['failure', 'error', 'queued', 'pending', 'waiting', 'in_progress'].includes(state) ? 'warn' : '');
const isOpen = () => route().page === 'deployments';
/** @param {any} a @param {any} b */
const same = (a, b) => Boolean(a && b && a.repo === b.repo && a.environment === b.environment);

/**
 * @param {string} path
 * @param {Record<string, string>} params
 */
async function request(path, params) {
  return await api(path + '?' + new URLSearchParams(params)).catch(() => ({ error: 'Could not reach GitHub for deployment data.' }));
}

/** @param {string} scope */
function load(scope) {
  const next = { scope };
  view = next;
  const params = scope ? { repo: scope } : {};
  for (const [field, path] of [['overview', '/api/deployments'], ['approvals', '/api/deployment-approvals']]) {
    void request(path, params).then(result => {
      next[field] = result;
      if (next === view && isOpen()) {
        if (field === 'overview') renderEnvironments();
        else renderApprovals();
      }
    });
  }
}

/**
 * @param {{ repo: string, environment: string }} target
 * @param {string | null} [cursor]
 */
async function loadHistory(target, cursor = null) {
  if (!cursor) history = { target, items: [] };
  const current = history;
  if (!current) return;
  current.loading = true;
  current.error = null;
  /** @type {Record<string, string>} */
  const params = { ...target };
  if (cursor) params.cursor = cursor;
  const result = await request('/api/deployment-history', params);
  if (current !== history) return;
  current.loading = false;
  if (result.error) current.error = result.error;
  else {
    current.items = [...new Map([...current.items, ...result.deployments].map(item => [item.id, item])).values()];
    current.total = result.total;
    current.cursor = result.cursor;
  }
  if (isOpen()) renderHistory();
}

/** @param {any} value */
function environmentLink(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) {
      return `<a href="${esc(url.href)}" class="text-link" target="_blank" rel="noopener noreferrer">Open environment ↗</a>`;
    }
  } catch { /* invalid URLs are omitted */ }
  return '';
}

function renderEnvironments() {
  const panel = $('#deployment-environments');
  if (!panel || !view) return;
  const overview = view.overview;
  if (!overview || overview.error) {
    panel.innerHTML = empty(overview?.error ?? 'Loading environment status across repositories…');
    return;
  }
  const q = filter.trim().toLowerCase();
  const unavailable = (overview.repos ?? []).filter(/** @param {any} repo */ repo => repo.unavailable);
  const environments = (overview.repos ?? []).flatMap(/** @param {any} repo */ repo =>
    (repo.environments ?? []).map(/** @param {any} environment */ environment => ({ ...environment, repo: repo.repo })));
  const matches = environments.filter(row => (row.repo + ' ' + row.name).toLowerCase().includes(q));

  panel.innerHTML = `<div class="deployment-stats"><div><strong>${environments.length}</strong><span>Environments found</span></div>
      <div><strong>${(overview.repos ?? []).length - unavailable.length} / ${(overview.repos ?? []).length}</strong><span>Repositories checked</span></div></div>
      ${unavailable.length ? empty('Status unavailable for ' + unavailable.map(repo => repo.repo).join(', ') + '.') : ''}
      ${(overview.repos ?? []).some(repo => repo.limited) ? '<p class="empty">The snapshot includes up to 50 configured environments and 30 recent deployments per repository. Open an environment for more history.</p>' : ''}
      ${matches.map(row => `<button type="button" class="deployment-env" data-action="deployment-history" data-repo="${esc(row.repo)}" data-value="${esc(row.name)}"
        aria-pressed="${same(history?.target, { repo: row.repo, environment: row.name })}">
        <span class="symbol" aria-hidden="true">⬡</span><span><strong>${esc(row.name)}</strong><small>${esc(row.repo)}</small></span>
        <span class="deployment-env-state">${row.latest ? stateTag(row.latest.state) : tag('No deployment observed')}
          <small>${row.latest?.sha ? esc(row.latest.sha.slice(0, 8)) + ' · ' : ''}${row.latest ? esc(dataDate(row.latest.updatedAt)) : ''}</small>
          ${row.successful && row.successful.id !== row.latest?.id ? `<small>Last success ${esc(row.successful.sha?.slice(0, 8))}</small>` : ''}</span></button>`).join('') ||
        empty(q ? 'No environments match that filter.' : 'No deployment environments found in the checked repositories.')}`;
}

function renderHistory() {
  const panel = $('#deployment-history');
  if (!panel) return;
  if (!history) {
    panel.innerHTML = '<div class="panel-head"><h2>Deployment history</h2></div>' + empty('Select an environment to see its deployment history.');
    return;
  }
  const { target, items, error, loading, cursor, total } = history;
  panel.innerHTML = `<div class="panel-head"><div><h2>${esc(target.environment)}</h2><small class="muted">${esc(target.repo)} · Deployment history</small></div>
      ${link('https://github.com/' + target.repo + '/deployments/activity_log?environments_filter=' + encodeURIComponent(target.environment), 'GitHub history')}</div>
      ${items.map(item => `<article class="deployment-event"><span class="deployment-dot" aria-hidden="true"></span><div>
      <div class="tags">${stateTag(item.state)}${item.ref ? tag(item.ref) : ''}</div>
      <h3>${item.sha ? link('https://github.com/' + target.repo + '/commit/' + item.sha, item.sha.slice(0, 12)) : 'Commit unavailable'}</h3>
      <small class="muted">${esc(dataDate(item.updatedAt))}${item.actor ? ' · ' + esc(item.actor) : ''}</small>
      ${item.description ? `<p>${esc(item.description)}</p>` : ''}
      <div class="tags">${environmentLink(item.url)}${link(item.logs, 'Deployment logs')}</div>
      </div></article>`).join('')}
      ${error ? empty(error) : loading ? empty('Loading deployment history…') : !items.length ? empty('GitHub returned no deployments for this environment.') : ''}
      ${!loading && (cursor || error) ? `<div class="panel-inner"><button data-action="deployment-more">${error ? 'Retry history' : 'Load more deployments'}</button>
        ${items.length ? `<span class="muted"> ${items.length} of ${total} loaded</span>` : ''}</div>` : ''}`;
}

function renderApprovals() {
  const node = $('#deployment-approvals');
  if (!node || !view) return;
  const result = view.approvals;
  if (!result || result.error) {
    node.innerHTML = empty(result?.error ?? 'Checking waiting workflow runs for environment reviews…');
    return;
  }
  node.innerHTML = `${(result.requests ?? []).map(entry => `<article class="deployment-approval"><div>
        <h3>${esc(entry.environment)} <span class="muted">· ${esc(entry.repo)}</span></h3>
        <p>${link(entry.url, entry.title)} · attempt ${esc(entry.attempt)} · <code>${esc(entry.sha?.slice(0, 12))}</code></p>
        ${entry.waitMinutes && entry.waitStartedAt ? `<small class="muted">GitHub wait timer · ${esc(entry.waitMinutes)} minutes from ${esc(dataDate(entry.waitStartedAt))}</small>` : ''}
        </div>${entry.canApprove ? `<button class="primary" data-action="deployment-approve" data-repo="${esc(entry.repo)}" data-value="${esc(entry.run)}:${esc(entry.id)}">Review approval</button>` : tag('Waiting on protection rules', 'warn')}</article>`).join('') ||
      empty((result.incomplete ?? []).length ? 'No pending deployments found in the results GitHub returned.' : 'No pending environment reviews reported by GitHub.')}
      ${(result.incomplete ?? []).length ? empty('Approval scan incomplete for ' + result.incomplete.join(', ') + '.') : ''}`;
}

/** @param {URLSearchParams} params */
export function renderDeployments(params) {
  const scope = params.get('repo') ?? '';
  const historyRepo = params.get('historyRepo') ?? scope;
  const environment = params.get('environment');
  if (!view || view.scope !== scope) load(scope);
  if (!historyRepo || !environment) history = undefined;
  else if (!same(history?.target, { repo: historyRepo, environment })) void loadHistory({ repo: historyRepo, environment });

  const choices = (getData()?.github?.repos ?? []).map(/** @param {any} repo */ repo =>
    `<option value="${esc(repo.fullName)}"${scope === repo.fullName ? ' selected' : ''}>${esc(repo.fullName)}</option>`).join('');
  $('#main').innerHTML = header('Deployments', 'Track the latest deployment attempt and the last reported success for each environment.') + sourceBanner(getData().github) +
    `<div class="toolbar spacer"><label for="deployment-repo">Repository</label><select id="deployment-repo"><option value="">All repositories</option>${choices}</select>
        <input id="deployment-filter" aria-label="Filter environments" placeholder="Filter by environment or repository" value="${esc(filter)}"></div>
      <section class="panel deployment-review-panel"><div class="panel-head"><h2>Pending approvals</h2></div><div id="deployment-approvals"></div></section>
      <div class="columns deployment-columns"><section class="panel"><div class="panel-head"><h2>Environments</h2></div><div id="deployment-environments"></div></section>
        <section class="panel" id="deployment-history"></section></div>`;
  renderEnvironments();
  renderHistory();
  renderApprovals();
}

/**
 * @param {string} action
 * @param {string} value
 * @param {string | undefined} repo
 */
export function deploymentsClick(action, value, repo) {
  if (action === 'deployment-repo') go('deployments', { repo: value });
  if (action === 'deployment-history' && repo) {
    go('deployments', { ...(view?.scope ? { repo: view.scope } : {}), historyRepo: repo, environment: value });
  }
  if (action === 'deployment-more' && history && !history.loading) {
    void loadHistory(history.target, history.cursor);
    renderHistory();
  }
  if (action === 'deployment-approve') {
    const result = view?.approvals;
    const entry = (result?.requests ?? []).find(
      /** @param {any} request */ request => request.repo === repo && request.run + ':' + request.id === value
    );
    if (entry?.canApprove) openApproval({ ...entry, actor: result.viewer });
  }
}

/** @param {Event} event */
export function deploymentsChange(event) {
  const target = /** @type {HTMLInputElement} */ (event.target);
  if (target?.id === 'deployment-repo') go('deployments', target.value ? { repo: target.value } : {});
}

/** @param {Event} event */
export function deploymentsInput(event) {
  const target = /** @type {HTMLInputElement} */ (event.target);
  if (target?.id === 'deployment-filter') {
    filter = target.value;
    renderEnvironments();
  }
}

export function refreshDeployments() {
  view = undefined;
  history = undefined;
}
