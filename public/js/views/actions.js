import { api } from '../api.js';
import { getData, go, route, state } from '../state.js';
import {
  $, absoluteTime, duration, emptyState, esc, relativeTime, runStatus, skeletonRows, statusPill, tag
} from '../utils.js';
import { openRunData } from '../drawer.js';

const main = $('#main');

/** @param {string} repo */
export function showActions(repo) {
  state.workflowFilter = 'all';
  state.runFilter = 'all';
  go('actions', { repo });
}

/**
 * @param {string} repo
 * @param {string | undefined} run
 */
export async function requestActions(repo, run) {
  const version = ++state.actionVersion;
  const query = new URLSearchParams({ repo });
  if (run) query.set('id', run);
  const sameRepo = state.actionTarget?.repo === repo;
  const wasTarget = sameRepo && String(state.actionTarget?.run ?? '') === String(run ?? '');
  if (!sameRepo) state.actionsState = {};
  state.actionTarget = { repo, run };
  const [catalog, detail] = await Promise.all([
    state.actionsState?.catalog ? Promise.resolve(state.actionsState.catalog) : api('/api/actions?' + new URLSearchParams({ repo })),
    run ? api('/api/actions?' + query) : undefined
  ]).catch(() => [{ error: 'Could not load GitHub Actions.' }]);
  if (version !== state.actionVersion) return;
  state.actionsState = { catalog, detail };
  if (route().page === 'actions') renderActions(route().params);
  if (run && detail && !detail.error && !wasTarget) openRunData(repo, detail);
}

function failing(run) {
  return run.canRerun || ['failure', 'timed_out', 'action_required', 'cancelled'].includes(String(run.conclusion));
}

function matchesStatus(run) {
  if (state.runFilter === 'failing') return failing(run);
  if (state.runFilter === 'running') return ['in_progress', 'queued', 'waiting', 'requested', 'pending'].includes(String(run.status));
  if (state.runFilter === 'passing') return run.conclusion === 'success';
  return true;
}

function filteredRuns() {
  const search = (state.actionFilter ?? '').trim().toLowerCase();
  return (state.actionsState?.catalog?.runs ?? []).filter(/** @param {any} run */ run => {
    const haystack = [run.title, run.name, run.branch, run.event, String(run.id)].filter(Boolean).join(' ').toLowerCase();
    return (state.workflowFilter === 'all' || String(run.workflow) === state.workflowFilter) && matchesStatus(run) && (!search || haystack.includes(search));
  }).sort((a, b) => {
    if (state.actionSort === 'name') return String(a.name).localeCompare(String(b.name));
    if (state.actionSort === 'status') return String(runStatus(a)).localeCompare(String(runStatus(b)));
    return new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime();
  });
}

/** @param {any} run @param {string} repo */
function runRow(run, repo) {
  const status = runStatus(run);
  const title = run.title || run.name;
  return `<button type="button" class="data-row" data-row data-drawer="run" data-repo="${esc(repo)}" data-id="${esc(run.id)}">
    <span class="row-icon ${failing(run) ? 'hot' : ''}" aria-hidden="true">${failing(run) ? '×' : '▷'}</span>
    <span class="row-main">
      <span class="row-title"><strong>${esc(title)}</strong>${run.name && run.name !== title ? `<span class="number">${esc(run.name)}</span>` : ''}</span>
      <span class="row-meta">${esc(run.branch ?? 'unknown branch')}${run.event ? ' · ' + esc(run.event) : ''}${run.attempt > 1 ? ' · attempt ' + esc(run.attempt) : ''}${run.sha ? ' · ' + esc(run.sha.slice(0, 8)) : ''}</span>
    </span>
    <span class="row-side">${statusPill(status)}${run.startedAt ? tag(duration(run.startedAt, run.updatedAt), 'info') : ''}<span class="age" title="${esc(absoluteTime(run.updatedAt))}">${esc(relativeTime(run.updatedAt))}</span></span>
  </button>`;
}

/** @param {URLSearchParams} params */
export function renderActions(params) {
  const data = getData();
  const repo = params.get('repo') || data.github.prs.find(/** @param {any} pr */ pr => pr.state === 'open')?.repo || data.github.repos[0]?.fullName;
  const run = params.get('run') ?? undefined;
  if (params.get('filter') === 'failing') state.runFilter = 'failing';
  if (repo && (repo !== state.actionTarget?.repo || run !== state.actionTarget?.run)) {
    if (state.actionTarget?.repo !== repo) state.actionsState = {};
    else if (state.actionsState) state.actionsState.detail = undefined;
    void requestActions(repo, run);
  }
  const catalog = state.actionsState?.catalog;
  const choices = [...new Set([...(repo ? [repo] : []), ...data.github.repos.map(/** @param {any} item */ item => item.fullName)])];
  const options = choices.map(name => `<option value="${esc(name)}"${name === repo ? ' selected' : ''}>${esc(name)}</option>`).join('');
  const runs = filteredRuns();
  const allRuns = catalog?.runs ?? [];
  const failingCount = allRuns.filter(failing).length;
  const runningCount = allRuns.filter(/** @param {any} item */ item => ['in_progress', 'queued', 'waiting', 'requested'].includes(String(item.status))).length;

  main.innerHTML = `<div class="view">
    <div class="filter-bar">
      <label class="sr-only" for="action-repo">Repository</label>
      <select id="action-repo" aria-label="Repository">${options}</select>
      <label class="sr-only" for="action-search">Search runs</label>
      <input id="action-search" class="grow" data-filter-input placeholder="Search runs, branches, triggers" value="${esc(state.actionFilter ?? '')}" autocomplete="off">
      <div class="chip-row" role="group" aria-label="Run status">
        ${[['all', 'All'], ['failing', 'Failing'], ['running', 'In progress'], ['passing', 'Passing']].map(([id, text]) => `<button type="button" class="chip" data-action="action-status" data-value="${id}" aria-pressed="${state.runFilter === id}">${esc(text)}</button>`).join('')}
      </div>
      <select id="workflow-filter" aria-label="Workflow"><option value="all"${state.workflowFilter === 'all' ? ' selected' : ''}>All workflows</option>${(catalog?.workflows ?? []).map(/** @param {any} flow */ flow => `<option value="${esc(String(flow.id))}"${String(flow.id) === state.workflowFilter ? ' selected' : ''}>${esc(flow.name)}</option>`).join('')}</select>
      <select id="action-sort" aria-label="Sort runs">${[['recent', 'Recently updated'], ['name', 'Workflow name'], ['status', 'Status']].map(([id, text]) => `<option value="${id}"${state.actionSort === id ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select>
      <button type="button" class="ghost" data-action="actions-clear">Clear</button>
    </div>
    ${!repo ? emptyState('Connect GitHub to browse workflows.') : !catalog ? skeletonRows(6) : catalog.error
      ? `<div class="empty-state"><strong>${esc(catalog.error)}</strong><button type="button" data-action="actions-retry">Retry</button></div>`
      : `<div class="kpi-grid three">
          <div class="kpi"><span>Recent runs</span><strong>${allRuns.length}</strong><small>${esc(repo)}</small></div>
          <div class="kpi ${failingCount ? 'hot' : ''}"><span>Failing</span><strong>${failingCount}</strong><small>Eligible for a failed-job rerun</small></div>
          <div class="kpi ${runningCount ? 'warn' : ''}"><span>In progress</span><strong>${runningCount}</strong><small>Running or queued</small></div>
        </div>
        <section class="panel"><div class="panel-head"><h2>Recent runs</h2><span class="muted">${runs.length} shown of ${allRuns.length}</span></div>
          <div class="data-list">${runs.map(run => runRow(run, repo)).join('') || emptyState('No workflow runs match the current filters.', { action: 'actions-clear', label: 'Clear filters' })}</div></section>`}
  </div>`;
}

/** @param {Event} event */
export function actionsChange(event) {
  const target = /** @type {HTMLInputElement} */ (event.target);
  if (!target?.id) return;
  if (target.id === 'action-repo') go('actions', { repo: target.value });
  if (target.id === 'workflow-filter') { state.workflowFilter = target.value; renderActions(route().params); }
  if (target.id === 'action-sort') { state.actionSort = target.value; renderActions(route().params); }
}

/** @param {Event} event */
export function actionsInput(event) {
  const target = /** @type {HTMLInputElement} */ (event.target);
  if (target?.id === 'action-search') {
    state.actionFilter = target.value;
    renderActions(route().params);
    $('#action-search')?.focus();
  }
}

/** @param {string} action @param {string} value */
export function actionsClick(action, value) {
  if (action === 'action-status') {
    state.runFilter = value || 'all';
    renderActions(route().params);
  }
  if (action === 'actions-clear') {
    state.workflowFilter = 'all';
    state.runFilter = 'all';
    state.actionFilter = '';
    state.actionSort = 'recent';
    renderActions(route().params);
  }
  if (action === 'actions-retry') {
    state.actionsState = undefined;
    state.actionTarget = undefined;
    renderActions(route().params);
  }
}

export function paletteRuns() {
  const catalog = state.actionsState?.catalog;
  return catalog?.runs?.map(/** @param {any} run */ run => ({ ...run, repo: catalog.repo })) ?? [];
}

export function refreshActions() {
  state.actionsState = undefined;
  state.actionTarget = undefined;
  state.actionVersion += 1;
}
