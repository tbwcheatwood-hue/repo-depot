import { api } from '../api.js';
import { getData, go, route, state } from '../state.js';
import {
  $, empty, esc, header, link, outcomeTag, patch, prItem, rerunButton, runStatus, safeLink, tag
} from '../utils.js';

const main = $('#main');

/** @param {any} url */
export function openPR(url) {
  const parsed = safeLink(url);
  if (!parsed || !/^\/[^/]+\/[^/]+\/pull\/[1-9]\d*(?:\/(?:files|checks|commits))?\/?$/.test(new URL(parsed).pathname)) {
    $('#announce').textContent = 'Enter a valid GitHub pull request URL.';
    return false;
  }
  state.prTab = 'Overview';
  go('pull-requests', { url: parsed });
  return true;
}

/** @param {string | null} url */
export async function readSelection(url) {
  const version = ++state.generation;
  state.selection = null;
  state.selectionURL = url ?? undefined;
  if (!url) return;
  const value = await api('/api/pr?url=' + encodeURIComponent(url)).catch(() => ({ error: 'The local server could not load this pull request.' }));
  if (version !== state.generation || route().page !== 'pull-requests') return;
  state.selection = value;
  renderInspector();
}

export function renderInspector() {
  const target = $('#inspector');
  if (target) target.innerHTML = inspector();
}

export function renderPullRequests(params) {
  const data = getData();
  const url = params.get('url');
  if (url !== state.selectionURL) void readSelection(url);
  const rows = data.github.prs.filter(/** @param {any} pr */ pr => state.prScope === 'all' || pr.state === state.prScope);

  main.innerHTML = header('Pull requests', 'Inspect changes, CI results, and review activity.') +
    `<form id="pr-form" class="toolbar"><input id="pr-url" aria-label="GitHub pull request URL" placeholder="Paste a GitHub pull request URL" type="url" required><button class="primary">Inspect</button></form>
    <div class="inspector-grid"><section class="panel"><div class="panel-head"><h2>Queue</h2><select id="pr-scope" aria-label="Pull request status">${['open', 'closed', 'all'].map(scope => `<option${scope === state.prScope ? ' selected' : ''}>${scope}</option>`).join('')}</select></div>
    <div class="pr-list">${rows.map(pr => prItem(pr, data.github.failures ?? [], state.selectionURL)).join('') || empty('No pull requests match this filter.')}</div></section><article class="panel" id="inspector">${inspector()}</article></div>`;
}

/** @param {any} pr */
function checkRows(pr) {
  const checks = [
    ...(pr.checks ?? []).map(/** @param {any} x */ x => [x.name, x.conclusion || x.status, x.html_url ?? x.details_url]),
    ...(pr.runs ?? []).map(/** @param {any} x */ x => [x.name, x.conclusion || x.status, x.html_url]),
    ...(pr.statuses ?? []).map(/** @param {any} x */ x => [x.context ?? x.name, x.state, x.target_url])
  ];
  const provenance = pr.source === 'snapshot' ? 'Saved workflow runs and commit statuses' : 'Check runs and statuses for the PR head';
  const workflowRuns = pr.source === 'live' && pr.runs?.length
    ? '<h3>Workflow runs</h3>' + pr.runs.map(/** @param {any} run */ run =>
      `<div class="check-line"><span>${link(run.html_url, run.name)} ${outcomeTag(runStatus(run))}</span>${rerunButton(pr.repo, run, pr.canWrite)}</div>`).join('')
    : '';
  return workflowRuns + `<p class="muted">${provenance}${pr.sha ? ' · ' + esc(pr.sha.slice(0, 12)) : ''}. Base branch and merge queue requirements can differ.</p>` +
    (checks.length
      ? checks.map(/** @param {any[]} check */ ([name, status, url]) =>
        `<div class="check-line"><span>${link(url, name) || esc(name)}</span>${tag(status ?? 'unknown', /fail|error|timed_out|action_required/.test(String(status)) ? 'warn' : status === 'success' ? 'good' : '')}</div>`).join('')
      : empty('No check results available for this pull request.'));
}

/** @param {any} pr */
function reviewRows(pr) {
  const threads = pr.threads;
  return (pr.source === 'live' && pr.state === 'open' ? '<button class="primary" data-action="review">Submit review</button>' : '') +
    `<p class="muted">Review decision · ${esc(pr.reviewDecision ?? 'Unavailable')}</p>` +
    (threads
      ? `<p>${threads.filter(/** @param {any} t */ t => !t.isResolved).length} unresolved · ${threads.filter(/** @param {any} t */ t => t.isOutdated).length} outdated</p>` +
        threads.map(/** @param {any} t */ t => `<article class="thread"><h3>${esc(t.path)}${t.line ? ':' + t.line : ''}</h3><div class="tags">${tag(t.isResolved ? 'Resolved' : 'Unresolved')}${t.isOutdated ? tag('Outdated') : ''}</div>
        ${(t.comments?.nodes ?? []).map(/** @param {any} c */ c => `<p class="body-text">${esc(c.body)}</p>${link(c.url, c.author?.login ?? 'View comment')}`).join('')}
        ${t.comments?.totalCount > t.comments?.nodes?.length ? `<p>${link(pr.url + '/files', 'View remaining comments on GitHub')}</p>` : ''}
        ${pr.source === 'live' && t.viewerCanReply ? `<p><button data-action="reply" data-value="${esc(t.id)}">Reply to thread</button></p>` : ''}</article>`).join('')
      : '<p class="muted">Thread resolution and outdated status are unavailable in this data source.</p>') +
    (pr.submissions?.length
      ? '<h3 class="spacer">Submitted reviews</h3>' + pr.submissions.map(/** @param {any} review */ review =>
        `<article class="thread"><div class="tags">${link(review.url, review.author || 'Review')}${tag(review.state)}</div>${review.body ? `<p class="body-text">${esc(review.body)}</p>` : ''}</article>`).join('')
      : '') +
    (pr.comments?.length
      ? '<h3 class="spacer">Saved discussion</h3>' + pr.comments.map(/** @param {any} c */ c =>
        `<article class="thread"><div class="tags">${c.author ? tag(c.author) : ''}${c.state ? tag(c.state) : ''}</div>
      <p class="body-text">${esc(c.body)}</p>${link(c.url, 'View comment')}</article>`).join('')
      : '');
}

export function inspector() {
  const data = getData();
  const pr = state.selection;
  if (!state.selectionURL) return empty('Choose a pull request or paste a GitHub PR URL.');
  if (!pr) return empty('Loading pull request…');
  if (pr.error) return `<div class="panel-inner"><p>${esc(pr.error)}</p>${link(state.selectionURL, 'Open on GitHub')}</div>`;
  const bad = (data.github.failures ?? []).includes(pr.url);
  const tabs = ['Overview', 'Files', 'Checks', 'Review'];
  const body = /** @type {Record<string, string>} */ ({
    Overview: `<div class="stats-inline">${tag(pr.changedFiles == null ? 'File count unknown' : pr.changedFiles + ' changed files')}${pr.additions == null ? '' : tag('+' + pr.additions, 'good')}${pr.deletions == null ? '' : tag('−' + pr.deletions, 'warn')}</div>
    ${pr.partial ? '<p class="muted">Only summary metadata was captured for this pull request.</p>' : ''}<h3>Description</h3><p class="body-text">${esc(pr.body || 'No description available.')}</p>
    ${pr.source === 'live' ? `<div class="toolbar spacer"><button data-action="actions-repo" data-value="${esc(pr.repo)}">Open repository Actions</button></div>` : ''}`,
    Files: pr.files?.length
      ? pr.files.map(/** @param {any} file */ file => `<details class="file"><summary class="code">${esc(file.path)} ${file.additions == null ? '' : tag('+' + file.additions + ' −' + file.deletions)}</summary>${file.patch ? patch(file.patch) : empty('Patch unavailable in the loaded data.')}</details>`).join('')
      : empty('No changed files available.'),
    Checks: checkRows(pr),
    Review: reviewRows(pr)
  })[state.prTab] ?? '';
  return `<div class="inspector-title"><div class="header-actions"><span class="eyebrow">${esc(pr.repo)} #${esc(pr.number)}</span>${link(pr.url, 'GitHub')}</div><h2 class="pr-title">${esc(pr.title)}</h2>
  ${pr.source === 'live' && pr.state === 'open' && pr.canWrite && !pr.draft && pr.mergeable !== false ? '<div class="toolbar"><button data-action="merge">Merge pull request</button></div>' : ''}
  <div class="tags">${tag(pr.merged ? 'Merged' : pr.draft ? 'Draft' : pr.state, pr.state === 'open' ? 'good' : '')}${tag(pr.source === 'snapshot' ? 'Snapshot' : 'Live')}${bad ? tag('Observed CI failure', 'warn') : ''}${pr.mergeState ? tag(pr.mergeState) : ''}${pr.head && pr.base ? tag(pr.head + ' → ' + pr.base) : ''}</div></div>
  <div class="tabs" aria-label="Pull request detail">${tabs.map(tab => `<button class="${state.prTab === tab ? 'active' : ''}" aria-pressed="${state.prTab === tab}" data-action="tab" data-value="${tab}">${tab}</button>`).join('')}</div><div class="panel-inner">${body}</div>`;
}
