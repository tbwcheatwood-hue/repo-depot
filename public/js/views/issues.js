import { api } from '../api.js';
import { getData, go, route } from '../state.js';
import { $, dataDate, empty, esc, header, link, sourceBanner, tag } from '../utils.js';

const main = $('#main');

/** @type {{ filters: { repo: string, state: string }, page: number, items: any[], more: boolean, loading?: boolean, error?: string } | undefined} */
let issues;
let issueSearch = '';
let issueAssignment = 'all';

/** @param {string} value @param {string} heading @param {string} selected */
const option = (value, heading, selected) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(heading)}</option>`;

/**
 * @param {string} selected
 * @param {boolean} [all]
 */
function repos(selected, all = false) {
  return (all ? option('', 'All repositories', selected) : '') +
    (getData()?.github?.repos ?? []).map(/** @param {any} repo */ repo => option(repo.fullName, repo.fullName, selected)).join('');
}

/** @param {URLSearchParams} params */
function issueFilters(params) {
  return {
    repo: params.get('repo') ?? '',
    state: /** @type {string} */ (['open', 'closed', 'all'].includes(params.get('state')) ? params.get('state') : 'open')
  };
}

/**
 * @param {any} view
 * @param {number} page
 */
async function fetchIssues(view, page) {
  view.loading = true;
  view.error = '';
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
    issues = { filters, page: 0, items: [], more: false };
    void fetchIssues(issues, 1);
  }
  main.innerHTML = header('Issues', 'Track open and closed issues across your GitHub portfolio.') + sourceBanner(getData().github) +
    `<div class="toolbar spacer"><select id="issue-repo" aria-label="Issue repository">${repos(filters.repo, true)}</select>
      <select id="issue-state" aria-label="Issue state">${['open', 'closed', 'all'].map(state => option(state, state === 'all' ? 'All states' : state[0].toUpperCase() + state.slice(1), filters.state)).join('')}</select>
      <select id="issue-assignment" aria-label="Issue assignment">${[['all', 'All assignees'], ['mine', 'Assigned to me'], ['none', 'Unassigned']].map(([value, title]) => option(value, title, issueAssignment)).join('')}</select>
      <input id="issue-search" placeholder="Filter loaded issues by title, label, or repo" aria-label="Filter loaded issues" value="${esc(issueSearch)}"></div><div id="issue-results"></div>`;
  renderIssueResults();
}

export function renderIssueResults() {
  const container = $('#issue-results');
  if (!container || !issues) return;
  const data = getData();
  const matches = issues.items.filter(issue => {
    const search = issueSearch.trim().toLowerCase();
    return (issueAssignment === 'all' || (issueAssignment === 'mine'
      ? issue.assignees.some(/** @param {string} user */ user => user.toLowerCase() === data.github.owner.toLowerCase())
      : !issue.assignees.length)) &&
      [issue.title, issue.repo, ...issue.labels, ...issue.assignees, String(issue.number)].some(text => text.toLowerCase().includes(search));
  });
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const issue of matches) counts.set(issue.repo, (counts.get(issue.repo) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8);

  container.innerHTML = `<div class="issue-metrics"><div class="panel metric-block"><span>Matching loaded issues</span><strong>${matches.length}</strong></div>
      <div class="panel metric-block"><span>Repositories represented</span><strong>${counts.size}</strong></div>
      <div class="panel metric-block"><span>Open in the current view</span><strong>${matches.filter(issue => issue.state === 'open').length}</strong></div></div>
      <div class="columns"><section class="panel"><div class="panel-head"><h2>Issue activity</h2><span class="muted">${issues.items.length} issues loaded</span></div>
      ${matches.map(issue => `<article class="issue-row"><span class="symbol" aria-hidden="true">◉</span><div>
        <h3>${link(issue.url, issue.title) || esc(issue.title)}</h3><small class="muted">${esc(issue.repo)} #${esc(issue.number)} · ${esc(dataDate(issue.updatedAt))} · ${esc(issue.comments)} comments</small>
        <div class="tags">${tag(issue.state, issue.state === 'open' ? 'good' : '')}${issue.labels.map(/** @param {string} label */ label => tag(label)).join('')}${issue.milestone ? tag(issue.milestone) : ''}</div>
        <small class="muted">${issue.assignees.length ? esc(issue.assignees.join(', ')) : 'Unassigned'}</small>
      </div></article>`).join('') || (!issues.loading ? empty('No matching issues in the loaded results.') : '')}
      ${issues.error ? empty(issues.error) : ''}${issues.loading ? empty('Loading issues…') : ''}
      ${!issues.loading && (issues.more || issues.error) ? '<div class="panel-inner"><button data-action="issues-more">Load more issues</button></div>' : ''}
      </section><section class="panel"><div class="panel-head"><h2>Issues by repository</h2></div>
      ${top.map(([name, count]) => `<button class="issue-count" data-action="issues-repo" data-value="${esc(name)}"><span>${esc(name)}</span><meter aria-label="${esc(name)} issue count" min="0" max="${top[0][1]}" value="${count}"></meter><span>${count}</span></button>`).join('') || empty('Repository counts appear as issues load.')}
      </section></div>`;
}

/** @param {Event} event */
export function issuesChange(event) {
  const input = /** @type {HTMLInputElement} */ (event.target);
  if (!input?.id) return;
  if (input.id === 'issue-repo' || input.id === 'issue-state') {
    go('issues', { repo: /** @type {any} */ ($('#issue-repo')).value, state: /** @type {any} */ ($('#issue-state')).value });
  }
  if (input.id === 'issue-assignment') {
    issueAssignment = input.value;
    renderIssueResults();
  }
}

/** @param {Event} event */
export function issuesInput(event) {
  const node = /** @type {HTMLInputElement} */ (event.target);
  if (node?.id === 'issue-search') {
    issueSearch = node.value;
    renderIssueResults();
  }
}

/**
 * @param {string} action
 * @param {string} value
 */
export function issuesClick(action, value) {
  if (action === 'issues-more' && issues && !issues.loading) void fetchIssues(issues, issues.page + 1);
  if (action === 'issues-repo') go('issues', { repo: value, state: issues?.filters.state ?? 'open' });
}

export function refreshIssues() {
  issues = undefined;
}
