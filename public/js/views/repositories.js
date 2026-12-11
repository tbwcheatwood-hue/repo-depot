import { getData, state } from '../state.js';
import {
  $, emptyState, esc, header, link, relativeTime, sourceBanner, statusPill, tag
} from '../utils.js';

const main = $('#main');

function repoStats(repo) {
  const hub = getData()?.github;
  const prs = (hub?.prs ?? []).filter(/** @param {any} pr */ pr => pr.repo.toLowerCase() === repo.fullName.toLowerCase());
  const issues = (hub?.issues ?? []).filter(/** @param {any} issue */ issue => issue.repo.toLowerCase() === repo.fullName.toLowerCase());
  const open = prs.filter(/** @param {any} pr */ pr => pr.state === 'open');
  const failures = open.filter(/** @param {any} pr */ pr => (hub?.failures ?? []).includes(pr.url));
  return { prs, open, issues, failures };
}

function filtered() {
  const data = getData();
  const query = state.repoFilter.trim().toLowerCase();
  const rows = (data?.github?.repos ?? []).filter(/** @param {any} repo */ repo => {
    const haystack = [repo.fullName, repo.description, repo.language].filter(Boolean).join(' ').toLowerCase();
    return (!query || haystack.includes(query)) &&
      (state.repoScope === 'all' || (state.repoScope === 'archived' ? repo.archived : repo.visibility === state.repoScope));
  });
  return rows.sort((a, b) => {
    if (state.repoSort === 'name') return a.fullName.localeCompare(b.fullName);
    if (state.repoSort === 'prs') return repoStats(b).open.length - repoStats(a).open.length || a.fullName.localeCompare(b.fullName);
    if (state.repoSort === 'failures') return repoStats(b).failures.length - repoStats(a).failures.length || a.fullName.localeCompare(b.fullName);
    return (new Date(b.pushedAt ?? 0).getTime()) - (new Date(a.pushedAt ?? 0).getTime()) || a.fullName.localeCompare(b.fullName);
  });
}

/** @param {any} repo */
function repoCard(repo) {
  const stats = repoStats(repo);
  return `<article class="repo-card-wrap">
    <button type="button" class="repo-card" data-row data-drawer="repo" data-id="${esc(repo.fullName)}">
      <span class="card-top"><span class="tags"><span class="language-dot" data-language="${esc(repo.language)}"></span>${tag(repo.visibility ?? 'visibility unknown')}</span>${repo.archived ? tag('archived', 'warn') : ''}</span>
      <span><span class="repo-name">${esc(repo.name)}</span><small class="muted">${esc(repo.fullName)}</small></span>
      ${repo.description ? `<span class="repo-desc">${esc(repo.description)}</span>` : ''}
      <span class="tags">${tag(repo.branch ?? 'branch unknown')}${stats.failures.length ? statusPill('failure', stats.failures.length + ' failing') : ''}</span>
      <span class="card-foot"><span title="${esc(repo.pushedAt ?? '')}">${esc(repo.pushedAt ? 'Pushed ' + relativeTime(repo.pushedAt) : 'Push time unavailable')}</span><span>${stats.open.length} PR · ${repo.openIssues ?? stats.issues.length} issues</span></span>
    </button>
    <div class="ai-card-action"><button type="button" class="ai-inline-action" data-ai-action="ai-triage-repo" data-repo="${esc(repo.fullName)}">Triage</button></div>
  </article>`;
}

/** @param {any} repo */
function repoRow(repo) {
  const stats = repoStats(repo);
  return `<tr data-row data-drawer="repo" data-id="${esc(repo.fullName)}" tabindex="0">
    <td><span class="row-title"><span class="language-dot" data-language="${esc(repo.language)}"></span><strong>${esc(repo.fullName)}</strong></span>${repo.archived ? ' ' + tag('archived', 'warn') : ''}</td>
    <td>${tag(repo.visibility ?? 'unknown')}</td>
    <td class="num">${esc(repo.branch ?? '—')}</td>
    <td class="num" title="${esc(repo.pushedAt ?? '')}">${esc(repo.pushedAt ? relativeTime(repo.pushedAt) : '—')}</td>
    <td class="num">${stats.open.length}</td>
    <td class="num">${repo.openIssues ?? stats.issues.length}</td>
    <td>${stats.failures.length ? statusPill('failure', String(stats.failures.length)) : statusPill('success', 'clear')}</td>
    <td><button type="button" class="ai-table-action" data-ai-action="ai-triage-repo" data-repo="${esc(repo.fullName)}">Triage</button></td>
  </tr>`;
}

/** @param {URLSearchParams} params */
export function renderRepositories(params) {
  const data = getData();
  const target = params.get('repo');
  const repo = data.github.repos.find(/** @param {any} row */ row => row.fullName === target);

  main.innerHTML = `<div class="view">${header('Repositories', `${data.github.repos.length} repositories in the GitHub catalog`)}
    ${sourceBanner(data.github)}
    ${repo ? `<section class="panel spacer repo-summary"><div class="panel-head"><div><h2>${esc(repo.fullName)}</h2><small class="muted">${esc(repo.description || 'Repository summary')}</small></div><div class="header-actions">
      <button type="button" data-action="drawer-view" data-value="actions" data-repo="${esc(repo.fullName)}">Actions</button>
      <button type="button" data-action="drawer-view" data-value="issues" data-repo="${esc(repo.fullName)}">Issues</button>
      <button type="button" data-action="drawer-view" data-value="releases" data-repo="${esc(repo.fullName)}">Releases</button>
      ${link(repo.url, 'GitHub')}</div></div>
      <div class="panel-inner"><div class="tags">${tag(repo.visibility ?? 'unknown')}${tag(repo.branch ?? 'branch unknown')}${repo.archived ? tag('archived', 'warn') : ''}</div>
      ${repo.description ? `<p class="prose spacer">${esc(repo.description)}</p>` : ''}</div></section>` : ''}
    <div class="filter-bar spacer">
      <label class="sr-only" for="repo-filter">Search repositories</label>
      <input id="repo-filter" data-filter-input placeholder="Search repositories" value="${esc(state.repoFilter)}" autocomplete="off">
      <select id="repo-scope" aria-label="Repository scope">${[['all', 'All repositories'], ['private', 'Private'], ['public', 'Public'], ['archived', 'Archived']].map(([key, text]) => `<option value="${key}"${state.repoScope === key ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select>
      <select id="repo-sort" aria-label="Sort repositories">${[['recent', 'Recently pushed'], ['name', 'Name'], ['prs', 'Most open PRs'], ['failures', 'Most CI failures']].map(([key, text]) => `<option value="${key}"${state.repoSort === key ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select>
      <div class="segmented" role="group" aria-label="Repository layout"><button type="button" data-action="mode" data-value="grid" aria-pressed="${state.repoMode === 'grid'}">Grid</button><button type="button" data-action="mode" data-value="table" aria-pressed="${state.repoMode === 'table'}">Table</button></div>
      <button type="button" class="ghost" data-action="repo-clear">Clear</button>
    </div>
    <div id="repo-results"></div></div>`;
  renderRepoResults();
}

export function renderRepoResults() {
  const container = $('#repo-results');
  if (!container) return;
  const results = filtered();
  if (!results.length) {
    container.innerHTML = emptyState('No repositories match the current search and scope.', { action: 'repo-clear', label: 'Clear filters' });
    return;
  }
  container.innerHTML = state.repoMode === 'grid'
    ? `<div class="repo-grid">${results.map(repoCard).join('')}</div>`
    : `<div class="panel table-scroll"><table><thead><tr><th>Repository</th><th>Visibility</th><th>Branch</th><th>Last push</th><th>Open PRs</th><th>Issues</th><th>CI</th><th>AI</th></tr></thead><tbody>${results.map(repoRow).join('')}</tbody></table></div>`;
}

/** @param {string} action @param {string} value */
export function repositoriesClick(action, value) {
  if (action === 'mode') {
    state.repoMode = value === 'table' ? 'table' : 'grid';
    document.querySelectorAll('[data-action="mode"]').forEach(node => {
      node.setAttribute('aria-pressed', String(/** @type {HTMLElement} */ (node).dataset.value === state.repoMode));
    });
    renderRepoResults();
  }
  if (action === 'repo-clear') {
    state.repoFilter = '';
    state.repoScope = 'all';
    state.repoSort = 'recent';
    renderRepositories(routeParams());
  }
}

/** @param {Event} event */
export function repositoriesInput(event) {
  const target = /** @type {HTMLInputElement} */ (event.target);
  if (target?.id === 'repo-filter') {
    state.repoFilter = target.value;
    renderRepoResults();
  }
  if (target?.id === 'repo-scope') {
    state.repoScope = target.value;
    renderRepoResults();
  }
  if (target?.id === 'repo-sort') {
    state.repoSort = target.value;
    renderRepoResults();
  }
}

function routeParams() {
  return new URLSearchParams(location.hash.split('?')[1] ?? '');
}
