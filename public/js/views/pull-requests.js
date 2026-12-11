import { api } from '../api.js';
import { getData, go, state } from '../state.js';
import {
  $, absoluteTime, ageClass, copyButton, emptyState, esc, labelChips, link, patch, plainText,
  relativeTime, rerunButton, runStatus, safeLink, skeletonRows, statusPill, tag
} from '../utils.js';
import { openDrawer, isDrawerOpen } from '../ui.js';

const main = $('#main');

/** @param {any} url */
export function openPR(url) {
  const parsed = safeLink(url);
  if (!parsed || !/^\/[^/]+\/[^/]+\/pull\/[1-9]\d*(?:\/(?:files|checks|commits))?\/?$/.test(new URL(parsed).pathname)) {
    return false;
  }
  state.prTab = 'Overview';
  state.selectionURL = parsed;
  state.drawerKind = 'pr';
  state.drawerValue = parsed;
  openDrawer({
    kicker: 'Pull request', title: 'Loading pull request…',
    body: '<div class="skeleton skeleton-160"></div>'
  });
  go('pull-requests', { url: parsed });
  void readSelection(parsed);
  return true;
}

/** @param {string | null} url */
export async function readSelection(url) {
  const version = ++state.generation;
  state.selection = null;
  state.selectionURL = url ?? undefined;
  if (!url) return;
  const value = await api('/api/pr?url=' + encodeURIComponent(url)).catch(() => ({ error: 'The local server could not load this pull request.' }));
  if (version !== state.generation) return;
  state.selection = value;
  if (state.drawerKind === 'pr' && isDrawerOpen()) renderInspector();
}

function filteredPRs() {
  const data = getData();
  const search = (state.prFilter ?? '').trim().toLowerCase();
  return (data.github.prs ?? []).filter(/** @param {any} pr */ pr => {
    const matchesState = state.prScope === 'all' || pr.state === state.prScope;
    const haystack = [pr.title, pr.repo, pr.author, '#' + pr.number, ...(pr.labels ?? [])].filter(Boolean).join(' ').toLowerCase();
    return matchesState && (!search || haystack.includes(search));
  }).sort((a, b) => {
    if (state.prSort === 'oldest') return new Date(a.updatedAt ?? 0).getTime() - new Date(b.updatedAt ?? 0).getTime();
    if (state.prSort === 'number') return (b.number ?? 0) - (a.number ?? 0);
    return new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime();
  });
}

/** @param {any} pr */
function prRow(pr) {
  const hub = getData()?.github;
  const failing = (hub?.failures ?? []).includes(pr.url);
  const review = (hub?.reviewRequests ?? []).includes(pr.url);
  return `<button type="button" class="data-row" data-row data-drawer="pr" data-id="${esc(pr.url)}">
    <span class="row-icon ${failing ? 'hot' : ''}" aria-hidden="true">${failing ? '×' : '⑂'}</span>
    <span class="row-main">
      <span class="row-title"><strong>${esc(pr.title)}</strong><span class="number">#${esc(pr.number)}</span></span>
      <span class="row-meta">${esc(pr.repo)}${pr.author ? ' · ' + esc(pr.author) : ''}${pr.labels?.length ? ' · ' + labelChips(pr.labels) : ''}</span>
    </span>
    <span class="row-side">${failing ? statusPill('failure', 'CI failure') : ''}${review ? statusPill('in_progress', 'review') : ''}${statusPill(pr.merged ? 'merged' : pr.draft ? 'draft' : pr.state)}<span class="age ${ageClass(pr.updatedAt)}" title="${esc(absoluteTime(pr.updatedAt))}">${esc(relativeTime(pr.updatedAt))}</span></span>
  </button>`;
}

/** @param {URLSearchParams} params */
export function renderPullRequests(params) {
  const data = getData();
  const url = params.get('url');
  if (url && url !== state.selectionURL) {
    state.selectionURL = url;
    state.drawerKind = 'pr';
    state.drawerValue = url;
    openDrawer({ kicker: 'Pull request', title: 'Loading pull request…', body: '<div class="skeleton skeleton-160"></div>' });
    void readSelection(url);
  }
  const rows = filteredPRs();

  main.innerHTML = `<div class="view">
    <div class="filter-bar">
      <form id="pr-form" class="toolbar pr-form">
        <label class="sr-only" for="pr-url">GitHub pull request URL</label>
        <input id="pr-url" type="url" placeholder="Paste a GitHub pull request URL" required class="pr-url-input">
        <button type="submit">Inspect</button>
      </form>
      <label class="sr-only" for="pr-search">Search pull requests</label>
      <input id="pr-search" class="grow" data-filter-input placeholder="Search pull requests" value="${esc(state.prFilter ?? '')}" autocomplete="off">
      <select id="pr-scope" aria-label="Pull request state">${[['open', 'Open'], ['closed', 'Closed'], ['all', 'All states']].map(([key, text]) => `<option value="${key}"${state.prScope === key ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select>
      <select id="pr-sort" aria-label="Sort pull requests">${[['recent', 'Recently updated'], ['oldest', 'Oldest update'], ['number', 'Number']].map(([key, text]) => `<option value="${key}"${state.prSort === key ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select>
      <button type="button" class="ghost" data-action="pr-clear">Clear</button>
    </div>
    <section class="panel"><div class="panel-head"><h2>Pull request queue</h2><span class="muted">${rows.length} shown · ${data.github.prs.length} loaded</span></div>
      <div class="data-list">${rows.map(prRow).join('') || emptyState('No pull requests match the current filters.', { action: 'pr-clear', label: 'Clear filters' })}</div>
    </section></div>`;
}

function checkRows(pr) {
  const checks = [
    ...(pr.checks ?? []).map(/** @param {any} x */ x => [x.name, x.conclusion || x.status, x.html_url ?? x.details_url]),
    ...(pr.runs ?? []).map(/** @param {any} x */ x => [x.name, x.conclusion || x.status, x.html_url]),
    ...(pr.statuses ?? []).map(/** @param {any} x */ x => [x.context ?? x.name, x.state, x.target_url])
  ];
  const workflowRuns = pr.source === 'live' && pr.runs?.length
    ? '<h3>Workflow runs</h3>' + pr.runs.map(/** @param {any} run */ run =>
      `<div class="check-line"><span>${link(run.html_url, run.name)} ${statusPill(runStatus(run))}</span>${rerunButton(pr.repo, run, pr.canWrite)}</div>`).join('')
    : '';
  return workflowRuns + `<p class="muted small">Check runs and statuses for the PR head. Base branch and merge queue requirements can differ.</p>` +
    (checks.length
      ? checks.map(/** @param {any[]} check */ ([name, status, url]) =>
        `<div class="check-line"><span>${link(url, name) || esc(name)}</span>${statusPill(status ?? 'unknown')}</div>`).join('')
      : emptyState('No check results available for this pull request.'));
}

function reviewRows(pr) {
  const threads = pr.threads;
  return `<p class="muted small">Review decision · ${esc(pr.reviewDecision ?? 'Unavailable')}</p>` +
    (threads
      ? `<p>${threads.filter(/** @param {any} t */ t => !t.isResolved).length} unresolved · ${threads.filter(/** @param {any} t */ t => t.isOutdated).length} outdated</p>` +
        threads.map(/** @param {any} t */ t => `<article class="thread"><h3 class="mono">${esc(t.path)}${t.line ? ':' + t.line : ''}</h3><div class="tags">${tag(t.isResolved ? 'Resolved' : 'Unresolved', t.isResolved ? 'good' : 'warn')}${t.isOutdated ? tag('Outdated') : ''}</div>
        ${(t.comments?.nodes ?? []).map(/** @param {any} c */ c => `<p class="body-text">${esc(plainText(c.body))}</p>${link(c.url, c.author?.login ?? 'View comment')}`).join('')}
        ${t.comments?.totalCount > t.comments?.nodes?.length ? `<p>${link(pr.url + '/files', 'View remaining comments on GitHub')}</p>` : ''}
        ${pr.source === 'live' && t.viewerCanReply ? `<p><button type="button" data-action="reply" data-value="${esc(t.id)}">Reply to thread</button></p>` : ''}</article>`).join('')
      : '<p class="muted">Thread resolution and outdated status are unavailable in this data source.</p>') +
    (pr.submissions?.length
      ? '<h3 class="spacer">Submitted reviews</h3>' + pr.submissions.map(/** @param {any} review */ review =>
        `<article class="thread"><div class="tags">${link(review.url, review.author || 'Review')}${tag(review.state)}</div>${review.body ? `<p class="body-text">${esc(plainText(review.body))}</p>` : ''}</article>`).join('')
      : '') +
    (pr.comments?.length
      ? '<h3 class="spacer">Saved discussion</h3>' + pr.comments.map(/** @param {any} c */ c =>
        `<article class="thread"><div class="tags">${c.author ? tag(c.author) : ''}${c.state ? tag(c.state) : ''}</div>
        <p class="body-text">${esc(plainText(c.body))}</p>${link(c.url, 'View comment')}</article>`).join('')
      : '');
}

function inspectorBody() {
  const pr = state.selection;
  if (!state.selectionURL) return emptyState('Choose a pull request to inspect it here.');
  if (!pr) return skeletonRows(4);
  if (pr.error) {
    return `<div class="empty-state"><strong>${esc(pr.error)}</strong><div class="header-actions"><button type="button" data-action="pr-retry">Retry</button>${link(state.selectionURL, 'Open on GitHub')}</div></div>`;
  }
  const tabs = ['Overview', 'Files', 'Checks', 'Review'];
  const live = pr.source === 'live';
  const open = pr.state === 'open';
  const canMerge = live && open && pr.canWrite && !pr.draft && pr.mergeable !== false;
  const actions = `<button type="button" data-ai-action="ai-pr-review">AI Code Review</button>${open ? '<button type="button" data-action="review">Submit review</button>' : ''}${canMerge ? '<button type="button" class="primary" data-action="merge">Merge</button>' : ''}`;
  const body = /** @type {Record<string, string>} */ ({
    Overview: `<div class="stats-inline">${tag(pr.changedFiles == null ? 'File count unknown' : pr.changedFiles + ' changed files')}${pr.additions == null ? '' : tag('+' + pr.additions, 'good')}${pr.deletions == null ? '' : tag('−' + pr.deletions, 'warn')}</div>
      ${pr.partial ? '<p class="muted">Only summary metadata was captured for this pull request.</p>' : ''}
      <dl class="meta-grid">
        <div><dt>Author</dt><dd>${esc(pr.author ?? 'Unknown')}</dd></div>
        <div><dt>Review decision</dt><dd>${esc(pr.reviewDecision ?? 'Unavailable')}</dd></div>
        <div><dt>Head branch</dt><dd class="mono">${esc(pr.head ?? 'Unknown')}</dd></div>
        <div><dt>Base branch</dt><dd class="mono">${esc(pr.base ?? 'Unknown')}</dd></div>
        <div><dt>Head commit</dt><dd class="mono">${esc(pr.sha?.slice(0, 12) ?? 'Unknown')}</dd></div>
        <div><dt>Merge state</dt><dd>${esc(pr.mergeState ?? 'Unknown')}</dd></div>
      </dl>
      ${pr.head ? `<div class="copy-row"><code>${esc(pr.head)}</code>${copyButton(pr.head, 'Copy branch')}</div>` : ''}
      ${pr.sha ? `<div class="copy-row"><code>${esc(pr.sha)}</code>${copyButton(pr.sha, 'Copy SHA')}</div>` : ''}
      <section class="drawer-section"><h3>Description</h3><p class="body-text">${esc(plainText(pr.body) || 'No description available.')}</p></section>`,
    Files: pr.files?.length
      ? pr.files.map(/** @param {any} file */ file => `<details class="file"><summary class="mono">${esc(file.path)} ${file.additions == null ? '' : tag('+' + file.additions + ' −' + file.deletions)}</summary>${file.patch ? patch(file.patch) : emptyState('Patch unavailable in the loaded data.')}</details>`).join('')
      : emptyState('No changed files available.'),
    Checks: checkRows(pr),
    Review: reviewRows(pr)
  })[state.prTab] ?? '';
  return `${actions ? `<div class="header-actions pr-drawer-bar"><div class="header-actions">${actions}</div></div>` : ''}
    <div class="tabs pr-tabs" role="tablist" aria-label="Pull request detail">${tabs.map(tab => `<button type="button" role="tab" id="pr-tab-${tab}" aria-controls="pr-tab-panel" aria-selected="${state.prTab === tab}" class="${state.prTab === tab ? 'active' : ''}" data-action="tab" data-value="${tab}">${tab}</button>`).join('')}</div>
    <div class="tab-panel" id="pr-tab-panel" role="tabpanel" aria-labelledby="pr-tab-${state.prTab}" tabindex="0">${body}</div>`;
}

export function renderInspector() {
  const pr = state.selection;
  if (!isDrawerOpen() || state.drawerKind !== 'pr') return;
  if (!pr || pr.error) {
    openDrawer({
      kicker: 'Pull request', title: pr?.error ? 'Could not load pull request' : 'Pull request',
      link: link(state.selectionURL, 'Open on GitHub'),
      body: inspectorBody()
    });
    return;
  }
  const bad = (getData()?.github?.failures ?? []).includes(pr.url);
  openDrawer({
    kicker: `${pr.repo} #${pr.number}`,
    title: pr.title,
    tags: `${statusPill(pr.merged ? 'merged' : pr.draft ? 'draft' : pr.state)}${tag(pr.source === 'live' ? 'live' : 'snapshot')}${bad ? tag('CI failure', 'warn') : ''}${pr.mergeState ? tag(pr.mergeState) : ''}${pr.head && pr.base ? tag(pr.head + ' → ' + pr.base) : ''}`,
    link: link(pr.url, 'Open on GitHub'),
    body: inspectorBody()
  });
}

/** @param {string} action @param {string} value */
export function pullRequestsClick(action, value) {
  if (action === 'tab') {
    state.prTab = value || 'Overview';
    renderInspector();
    return;
  }
  if (action === 'pr-clear') {
    state.prFilter = '';
    state.prScope = 'open';
    state.prSort = 'recent';
    renderPullRequests(new URLSearchParams(location.hash.split('?')[1] ?? ''));
    return;
  }
  if (action === 'pr-retry' && state.selectionURL) void readSelection(state.selectionURL);
}

/** @param {Event} event */
export function pullRequestsInput(event) {
  const target = /** @type {HTMLInputElement} */ (event.target);
  if (target?.id === 'pr-search') {
    state.prFilter = target.value;
    renderPullRequests(new URLSearchParams(location.hash.split('?')[1] ?? ''));
    $('#pr-search')?.focus();
  }
  if (target?.id === 'pr-scope') {
    state.prScope = target.value;
    renderPullRequests(new URLSearchParams(location.hash.split('?')[1] ?? ''));
  }
  if (target?.id === 'pr-sort') {
    state.prSort = target.value;
    renderPullRequests(new URLSearchParams(location.hash.split('?')[1] ?? ''));
  }
}

export function refreshPullRequests() {
  state.generation += 1;
  state.selection = undefined;
  state.selectionURL = undefined;
}
