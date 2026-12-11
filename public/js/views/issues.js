import { api } from '../api.js';
import { getData, go, route } from '../state.js';
import {
  $, absoluteTime, ageClass, emptyState, esc, labelChips, option, relativeTime,
  repoOptions, skeletonRows, statusPill, tag
} from '../utils.js';

const main = $('#main');

/** @type {{ filters: { repo: string, state: string }, page: number, items: any[], more: boolean, loading?: boolean, error?: string } | undefined} */
let issues;
let issueSearch = '';
let issueAssignment = 'all';
let issueSort = 'recent';

/** @param {URLSearchParams} params */
function issueFilters(params) {
  return {
    repo: params.get('repo') ?? '',
    state: /** @type {string} */ (['open', 'closed', 'all'].includes(params.get('state')) ? params.get('state') : 'open')
  };
}

/** @param {string} url @returns {any} */
export function findIssue(url) {
  return issues?.items?.find(issue => issue.url === url)
    ?? getData()?.github?.issues?.find(/** @param {any} issue */ issue => issue.url === url);
}

/**
 * @param {any} view
 * @param {number} page
 */
async function fetchIssues(view, page) {
  view.loading = true;
  view.error = '';
  if (view === issues) renderIssueResults();
  const query = new URLSearchParams({ ...view.filters, page: String(page) });
  if (!view.filters.repo) query.delete('repo');
  const result = await api('/api/issues?' + query).catch(() => ({ error: 'Could not load issues.' }));
  if (view !== issues) return;
  view.loading = false;
  if (result.error) view.error = result.error;
  else {
    view.items = [...new Map([...view.items, ...result.issues].map(issue => [issue.url, issue])).values()];
    view.more = result.more;
    view.page = result.page;
  }
  if (route().page === 'issues') renderIssueResults();
}

/** @param {URLSearchParams} params */
export function renderIssues(params) {
  const filters = issueFilters(params);
  if (!issues || issues.filters.repo !== filters.repo || issues.filters.state !== filters.state) {
    issues = { filters, page: 0, items: [], more: false, loading: true };
    void fetchIssues(issues, 1);
  }
  main.innerHTML = `<div class="view">
    <div class="filter-bar">
      <label class="sr-only" for="issue-search">Filter issues</label>
      <input id="issue-search" class="grow" data-filter-input placeholder="Filter loaded issues by title, label, or repo" value="${esc(issueSearch)}" autocomplete="off">
      <select id="issue-repo" aria-label="Issue repository">${repoOptions(getData().github.repos, filters.repo, true)}</select>
      <select id="issue-state" aria-label="Issue state">${['open', 'closed', 'all'].map(value => option(value, value === 'all' ? 'All states' : value[0].toUpperCase() + value.slice(1), filters.state)).join('')}</select>
      <select id="issue-assignment" aria-label="Issue assignment">${[['all', 'All assignees'], ['mine', 'Assigned to me'], ['none', 'Unassigned']].map(([value, title]) => option(value, title, issueAssignment)).join('')}</select>
      <select id="issue-sort" aria-label="Sort issues">${[['recent', 'Recently updated'], ['oldest', 'Oldest update'], ['comments', 'Most comments']].map(([value, title]) => option(value, title, issueSort)).join('')}</select>
      <button type="button" class="ghost" data-action="issue-clear">Clear</button>
    </div>
    <div id="issue-results"></div></div>`;
  renderIssueResults();
}

function matchingIssues() {
  const data = getData();
  const search = issueSearch.trim().toLowerCase();
  return (issues?.items ?? []).filter(issue => {
    const assignment = issueAssignment === 'all' || (issueAssignment === 'mine'
      ? issue.assignees.some(/** @param {string} user */ user => user.toLowerCase() === data.github.owner.toLowerCase())
      : !issue.assignees.length);
    const haystack = [issue.title, issue.repo, String(issue.number), ...(issue.labels ?? []), ...(issue.assignees ?? [])].join(' ').toLowerCase();
    return assignment && (!search || haystack.includes(search));
  }).sort((a, b) => {
    if (issueSort === 'oldest') return new Date(a.updatedAt ?? 0).getTime() - new Date(b.updatedAt ?? 0).getTime();
    if (issueSort === 'comments') return (b.comments ?? 0) - (a.comments ?? 0);
    return new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime();
  });
}

export function renderIssueResults() {
  const container = $('#issue-results');
  if (!container || !issues) return;
  const matches = matchingIssues();
  const open = issues.items.filter(issue => issue.state === 'open').length;
  const repos = new Set(issues.items.map(issue => issue.repo)).size;

  if (issues.loading && !issues.items.length) {
    container.innerHTML = skeletonRows(6);
    return;
  }

  container.innerHTML = `<div class="kpi-grid three">
      <div class="kpi"><span>Loaded issues</span><strong>${matches.length}</strong><small>${issues.items.length} loaded from GitHub</small></div>
      <div class="kpi"><span>Open in loaded set</span><strong>${open}</strong><small>Across ${repos} repositories</small></div>
      <div class="kpi"><span>Current filter</span><strong>${matches.length}</strong><small>${esc(issueAssignment === 'all' ? 'All assignees' : issueAssignment)}</small></div>
    </div>
    <section class="panel"><div class="panel-head"><h2>Issue activity</h2><span class="muted">${issues.items.length} issues loaded</span></div>
      <div class="data-list">${matches.map(issue => `<button type="button" class="data-row" data-row data-drawer="issue" data-id="${esc(issue.url)}">
        <span class="row-icon" aria-hidden="true">◉</span>
        <span class="row-main"><span class="row-title"><strong>${esc(issue.title)}</strong><span class="number">#${esc(issue.number)}</span></span>
          <span class="row-meta">${esc(issue.repo)}${issue.author ? ' · ' + esc(issue.author) : ''} · ${esc(issue.comments)} comments${issue.assignees.length ? ' · ' + esc(issue.assignees.join(', ')) : ''}${issue.labels?.length ? ' · ' + labelChips(issue.labels) : ''}</span></span>
        <span class="row-side">${statusPill(issue.state)}${issue.milestone ? tag(issue.milestone, 'accent') : ''}<span class="age ${ageClass(issue.updatedAt, 30, 90)}" title="${esc(absoluteTime(issue.updatedAt))}">${esc(relativeTime(issue.updatedAt))}</span></span>
      </button>`).join('') || emptyState('No issues match the current filters.', { action: 'issue-clear', label: 'Clear filters' })}</div>
      ${issues.error ? `<div class="empty-state"><strong>${esc(issues.error)}</strong><button type="button" data-action="issues-retry">Retry</button></div>` : ''}
      ${!issues.loading && issues.more ? '<div class="panel-inner"><button type="button" data-action="issues-more">Load more issues</button></div>' : ''}
      ${issues.loading && issues.items.length ? '<div class="panel-inner"><span class="muted small">Loading more issues…</span></div>' : ''}</section>`;
}

/** @param {Event} event */
export function issuesChange(event) {
  const input = /** @type {HTMLInputElement} */ (event.target);
  if (!input?.id) return;
  if (input.id === 'issue-repo' || input.id === 'issue-state') {
    go('issues', {
      repo: /** @type {HTMLSelectElement} */ ($('#issue-repo')).value,
      state: /** @type {HTMLSelectElement} */ ($('#issue-state')).value
    });
  }
  if (input.id === 'issue-assignment') { issueAssignment = input.value; renderIssueResults(); }
  if (input.id === 'issue-sort') { issueSort = input.value; renderIssueResults(); }
}

/** @param {Event} event */
export function issuesInput(event) {
  const node = /** @type {HTMLInputElement} */ (event.target);
  if (node?.id === 'issue-search') {
    issueSearch = node.value;
    renderIssueResults();
  }
}

/** @param {string} action @param {string} value */
export function issuesClick(action, value) {
  if (action === 'issues-more' && issues && !issues.loading) void fetchIssues(issues, issues.page + 1);
  if (action === 'issues-retry' && issues && !issues.loading) {
    issues.items = [];
    void fetchIssues(issues, 1);
  }
  if (action === 'issue-clear') {
    issueSearch = '';
    issueAssignment = 'all';
    issueSort = 'recent';
    issues = undefined;
    go('issues');
  }
  if (action === 'issues-repo') go('issues', { repo: value, state: issues?.filters.state ?? 'open' });
}

export function refreshIssues() {
  issues = undefined;
}
