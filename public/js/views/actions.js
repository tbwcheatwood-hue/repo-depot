import { api } from '../api.js';
import { getData, go, render, route, state } from '../state.js';
import {
  $, empty, esc, header, item, link, outcomeTag, rerunButton, runStatus, sourceBanner, tag
} from '../utils.js';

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
  if (state.actionTarget?.repo !== repo) state.actionsState = {};
  state.actionTarget = { repo, run };
  const [catalog, detail] = await Promise.all([
    state.actionsState?.catalog ? Promise.resolve(state.actionsState.catalog) : api('/api/actions?' + new URLSearchParams({ repo })),
    run ? api('/api/actions?' + query) : undefined
  ]).catch(() => [{ error: 'Could not load GitHub Actions.' }]);
  if (version !== state.actionVersion) return;
  state.actionsState = { catalog, detail };
  if (route().page === 'actions') render();
}

export function renderRuns() {
  const list = $('#workflow-runs');
  if (!list) return;
  const runs = (state.actionsState?.catalog?.runs ?? []).filter(/** @param {any} run */ run =>
    (state.workflowFilter === 'all' || String(run.workflow) === state.workflowFilter) &&
    (state.runFilter === 'all' || (state.runFilter === 'failed' ? run.canRerun : runStatus(run) === state.runFilter)));
  list.innerHTML = runs.map(run => item({
    title: run.title || run.name,
    meta: run.name + ' · ' + (run.branch || 'unknown branch'),
    icon: run.canRerun ? '×' : '▷',
    badge: runStatus(run).replaceAll('_', ' '),
    warn: run.canRerun,
    action: 'actions-run',
    value: run.id,
    selected: String(run.id) === state.actionTarget?.run
  })).join('') || empty('No recent runs match these filters.');
}

/** @param {any} detail */
function actionDetail(detail) {
  if (!detail) return empty(state.actionTarget?.run ? 'Loading workflow run…' : 'Select a run to see its jobs and steps.');
  if (detail.error) return empty(detail.error);
  const { run, jobs, repo, canWrite } = detail;
  return `<div class="inspector-title"><div class="header-actions"><span class="eyebrow">${esc(run.name)} · attempt ${esc(run.attempt)}</span>${link(run.html_url, 'GitHub')}</div>
  <h2 class="pr-title">${esc(run.title || run.name)}</h2><div class="tags">${outcomeTag(runStatus(run))}${tag(run.branch ?? 'Unknown branch')}${tag(run.sha?.slice(0, 12) ?? 'Unknown SHA')}</div>
  <div class="toolbar spacer">${rerunButton(repo, run, canWrite)}</div></div>
  <div class="panel-inner"><h3>Jobs</h3><div class="job-list">${(jobs ?? []).map(/** @param {any} job */ job => `<details class="file job"><summary><span>${esc(job.name)}</span>${outcomeTag(runStatus(job))}</summary>
    <p>${link(job.url, 'Open job logs')}</p><ol class="steps">${(job.steps ?? []).map(/** @param {any} step */ step => `<li><span>${esc(step.name)}</span>${outcomeTag(runStatus(step))}</li>`).join('')}</ol></details>`).join('') || empty('No jobs have reported yet.')}</div></div>`;
}

/** @param {URLSearchParams} params */
export function renderActions(params) {
  const data = getData();
  const repo = params.get('repo') || data.github.prs.find(/** @param {any} pr */ pr => pr.state === 'open')?.repo || data.github.repos[0]?.fullName;
  const run = params.get('run') ?? undefined;
  if (repo && (repo !== state.actionTarget?.repo || run !== state.actionTarget?.run)) {
    if (state.actionTarget?.repo !== repo) state.actionsState = {};
    else if (state.actionsState) state.actionsState.detail = undefined;
    void requestActions(repo, run);
  }
  const catalog = state.actionsState?.catalog;
  const choices = [...new Set([...(repo ? [repo] : []), ...data.github.repos.map(/** @param {any} item */ item => item.fullName)])];
  const options = choices.map(name => `<option${name === repo ? ' selected' : ''}>${esc(name)}</option>`).join('');
  const filtered = (/** @type {string} */ id, /** @type {string} */ text, /** @type {string} */ selected) =>
    `<option value="${esc(id)}"${id === selected ? ' selected' : ''}>${esc(text)}</option>`;

  main.innerHTML = header('GitHub Actions', 'Browse workflows, inspect job steps, and rerun failed jobs.') + sourceBanner(data.github) +
    `<div class="toolbar spacer"><label for="action-repo">Repository</label><select id="action-repo">${options}</select></div>` +
    (!repo ? empty('Connect GitHub to browse workflows.') : !catalog ? empty('Loading workflows…') : catalog.error ? empty(catalog.error) :
      `<div class="inspector-grid actions-grid"><section class="panel"><div class="panel-head"><h2>Recent runs</h2>${tag((catalog.runs?.length ?? 0) + ' loaded')}</div>
      <div class="toolbar run-filters"><select id="workflow-filter" aria-label="Workflow">${filtered('all', 'All workflows', state.workflowFilter)}${(catalog.workflows ?? []).map(/** @param {any} flow */ flow => filtered(String(flow.id), flow.name, state.workflowFilter)).join('')}</select>
      <select id="run-filter" aria-label="Run status">${[['all', 'All results'], ['failed', 'Unsuccessful'], ['success', 'Success'], ['in_progress', 'In progress'], ['queued', 'Queued']].map(([id, text]) => filtered(id, text, state.runFilter)).join('')}</select></div>
      <div class="pr-list" id="workflow-runs"></div></section><article class="panel">${actionDetail(state.actionsState?.detail)}</article></div>`);
  renderRuns();
}
