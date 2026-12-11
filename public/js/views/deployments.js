import { api } from '../api.js';
import { getData, go, route } from '../state.js';
import {
  $, absoluteTime, emptyState, esc, relativeTime, skeletonRows, statusPill, tag
} from '../utils.js';
import { openApproval } from '../dialogs.js';

const main = $('#main');

/** @type {{ scope: string, overview?: any, approvals?: any } | undefined} */
let view;
let filter = '';
let deploymentSort = 'recent';
let deploymentStatus = 'all';

/** @param {any} state */
const stateLabel = state => String(state ?? 'unknown').replaceAll('_', ' ');
const isOpen = () => route().page === 'deployments';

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

function statusGroup(state) {
  const value = String(state ?? '').toLowerCase();
  if (['success', 'active'].includes(value)) return 'healthy';
  if (['failure', 'error', 'cancelled', 'timed_out'].includes(value)) return 'failed';
  if (['queued', 'pending', 'waiting', 'in_progress'].includes(value)) return 'pending';
  return 'other';
}

function environmentRows() {
  const overview = view?.overview;
  return (overview?.repos ?? []).flatMap(/** @param {any} repo */ repo =>
    (repo.environments ?? []).map(/** @param {any} environment */ environment => ({
      ...environment, repo: repo.repo, unavailable: repo.unavailable, limited: repo.limited
    }))
  );
}

function filteredEnvironments() {
  const query = filter.trim().toLowerCase();
  return environmentRows().filter(row => {
    const matches = !query || (row.repo + ' ' + row.name).toLowerCase().includes(query);
    const status = statusGroup(row.latest?.state);
    const statusMatch = deploymentStatus === 'all' || deploymentStatus === status;
    return matches && statusMatch;
  }).sort((a, b) => {
    if (deploymentSort === 'name') return String(a.name).localeCompare(String(b.name));
    if (deploymentSort === 'repo') return String(a.repo).localeCompare(String(b.repo)) || String(a.name).localeCompare(String(b.name));
    return new Date(b.latest?.updatedAt ?? 0).getTime() - new Date(a.latest?.updatedAt ?? 0).getTime();
  });
}

function category(name) {
  const value = String(name).toLowerCase();
  if (value.includes('prod')) return 'Production';
  if (value.includes('stag')) return 'Staging';
  if (value.includes('preview')) return 'Preview';
  return 'Other environments';
}

function renderEnvironments() {
  const panel = $('#deployment-environments');
  if (!panel || !view) return;
  const overview = view.overview;
  if (!overview || overview.error) {
    panel.innerHTML = overview?.error
      ? `<div class="empty-state"><strong>${esc(overview.error)}</strong><button type="button" data-action="deployment-retry">Retry</button></div>`
      : skeletonRows(6);
    return;
  }
  const rows = filteredEnvironments();
  const all = environmentRows();
  const unavailable = (overview.repos ?? []).filter(/** @param {any} repo */ repo => repo.unavailable);
  const groups = new Map();
  for (const row of rows) {
    const key = category(row.name);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)?.push(row);
  }

  panel.innerHTML = `<div class="deployment-stats"><div><strong>${all.length}</strong><span>Environments</span></div>
      <div><strong>${(overview.repos ?? []).length - unavailable.length} / ${(overview.repos ?? []).length}</strong><span>Repositories checked</span></div></div>
    ${unavailable.length ? `<p class="banner deployment-warning">Status unavailable for ${esc(unavailable.map(repo => repo.repo).join(', '))}.</p>` : ''}
    ${(overview.repos ?? []).some(repo => repo.limited) ? '<p class="empty">The snapshot includes up to 50 configured environments and 30 recent deployments per repository.</p>' : ''}
    ${[...groups.entries()].map(([name, items]) => `<section class="env-group"><div class="env-group-head"><span>${esc(name)}</span><span>${items.length}</span></div>
      ${items.map(row => `<button type="button" class="deployment-env" data-row data-drawer="deployment" data-id="${esc(row.name)}" data-repo="${esc(row.repo)}">
        <span class="symbol" aria-hidden="true">⬡</span><span><strong>${esc(row.name)}</strong><small>${esc(row.repo)}</small></span>
        <span class="deployment-env-state">${row.latest ? statusPill(row.latest.state) : tag('No deployment observed')}
          <small>${row.latest?.sha ? esc(row.latest.sha.slice(0, 8)) + ' · ' : ''}${row.latest ? esc(relativeTime(row.latest.updatedAt)) : ''}</small>
          ${row.successful && row.successful.id !== row.latest?.id ? `<small>Last success ${esc(row.successful.sha?.slice(0, 8))}</small>` : ''}</span>
      </button>`).join('')}</section>`).join('') || emptyState('No environments match the current filters.', { action: 'deployment-clear', label: 'Clear filters' })}`;
}

function renderApprovals() {
  const node = $('#deployment-approvals');
  if (!node || !view) return;
  const result = view.approvals;
  if (!result) {
    node.innerHTML = skeletonRows(2);
    return;
  }
  if (result.error) {
    node.closest('.deployment-review-panel')?.removeAttribute('hidden');
    node.innerHTML = `<div class="empty-state"><strong>${esc(result.error)}</strong><button type="button" data-action="deployment-retry">Retry</button></div>`;
    return;
  }
  const requests = result.requests ?? [];
  const incomplete = result.incomplete ?? [];
  const panel = node.closest('.deployment-review-panel');
  if (!requests.length && !incomplete.length) {
    panel?.setAttribute('hidden', '');
    node.innerHTML = '';
    return;
  }
  panel?.removeAttribute('hidden');
  node.innerHTML = `${requests.map(entry => `<article class="deployment-approval"><div>
      <h3>${esc(entry.environment)} <span class="muted">· ${esc(entry.repo)}</span></h3>
      <p>${esc(entry.title)} · attempt ${esc(entry.attempt)} · <code>${esc(entry.sha?.slice(0, 12))}</code></p>
      ${entry.waitMinutes && entry.waitStartedAt ? `<small class="muted">GitHub wait timer · ${esc(entry.waitMinutes)} minutes from ${esc(absoluteTime(entry.waitStartedAt))}</small>` : ''}
      </div>${entry.canApprove ? `<button class="primary" type="button" data-action="deployment-approve" data-repo="${esc(entry.repo)}" data-value="${esc(entry.run)}:${esc(entry.id)}">Review approval</button>` : statusPill('waiting', 'Waiting on protection rules')}</article>`).join('')}
    ${incomplete.length ? emptyState('Approval scan incomplete for ' + incomplete.join(', ') + '.') : ''}`;
}

/** @param {URLSearchParams} params */
export function renderDeployments(params) {
  const scope = params.get('repo') ?? '';
  if (!view || view.scope !== scope) load(scope);

  const choices = (getData()?.github?.repos ?? []).map(/** @param {any} repo */ repo =>
    `<option value="${esc(repo.fullName)}"${scope === repo.fullName ? ' selected' : ''}>${esc(repo.fullName)}</option>`).join('');
  main.innerHTML = `<div class="view">
    <div class="filter-bar">
      <label for="deployment-repo" class="filter-label">Repository</label>
      <select id="deployment-repo"><option value="">All repositories</option>${choices}</select>
      <label class="sr-only" for="deployment-filter">Filter environments</label>
      <input id="deployment-filter" class="grow" data-filter-input aria-label="Filter environments" placeholder="Filter by environment or repository" value="${esc(filter)}" autocomplete="off">
      <select id="deployment-status" aria-label="Deployment status">${[['all', 'All states'], ['failed', 'Failed'], ['pending', 'Pending'], ['healthy', 'Healthy']].map(([key, text]) => `<option value="${key}"${deploymentStatus === key ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select>
      <select id="deployment-sort" aria-label="Sort environments">${[['recent', 'Recently deployed'], ['name', 'Environment'], ['repo', 'Repository']].map(([key, text]) => `<option value="${key}"${deploymentSort === key ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select>
      <button type="button" class="ghost" data-action="deployment-clear">Clear</button>
    </div>
    <section class="panel deployment-review-panel" hidden><div class="panel-head"><h2>Pending approvals</h2></div><div id="deployment-approvals"></div></section>
    <section class="panel"><div class="panel-head"><h2>Environment matrix</h2><span class="muted">Grouped by environment type · select a row for history</span></div><div id="deployment-environments"></div></section>
  </div>`;
  renderEnvironments();
  renderApprovals();
}

/**
 * @param {string} action
 * @param {string} value
 * @param {string | undefined} repo
 */
export function deploymentsClick(action, value, repo) {
  if (action === 'deployment-repo') go('deployments', { repo: value });
  if (action === 'deployment-clear') {
    filter = '';
    deploymentSort = 'recent';
    deploymentStatus = 'all';
    renderDeployments(route().params);
  }
  if (action === 'deployment-retry' && view) {
    view.overview = undefined;
    view.approvals = undefined;
    load(view.scope);
    renderDeployments(route().params);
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
  if (target?.id === 'deployment-status') {
    deploymentStatus = target.value;
    renderEnvironments();
  }
  if (target?.id === 'deployment-sort') {
    deploymentSort = target.value;
    renderEnvironments();
  }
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
}
