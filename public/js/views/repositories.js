import { getData, state } from '../state.js';
import { $, empty, esc, header, link, prItem, sourceBanner, tag } from '../utils.js';

const main = $('#main');

/** @param {URLSearchParams} params */
export function renderRepositories(params) {
  const data = getData();
  const target = params.get('repo');
  const repo = data.github.repos.find(/** @param {any} row */ row => row.fullName === target);
  const failures = data.github.failures ?? [];

  main.innerHTML = header('Repositories', `${data.github.repos.length} repositories in your GitHub catalog`) + sourceBanner(data.github) +
    (repo ? `<section class="panel repo-summary spacer"><div class="panel-head"><h2>${esc(repo.fullName)}</h2><div class="header-actions"><button data-action="actions-repo" data-value="${esc(repo.fullName)}">Actions</button><button data-action="issues-repo" data-value="${esc(repo.fullName)}">Issues</button><button data-action="release-repo" data-value="${esc(repo.fullName)}">Releases</button><button data-action="deployment-repo" data-value="${esc(repo.fullName)}">Deployments</button>${link(repo.url, 'Open on GitHub')}</div></div><div class="panel-inner"><div class="tags">${tag(repo.visibility ?? 'Visibility unknown')}${tag(repo.branch ?? 'Default branch unknown')}${repo.archived ? tag('Archived') : ''}</div>
    ${repo.description ? `<p>${esc(repo.description)}</p>` : ''}</div>${data.github.prs.filter(/** @param {any} pr */ pr => pr.repo.toLowerCase() === repo.fullName.toLowerCase()).slice(0, 8).map(pr => prItem(pr, failures)).join('')}</section>` : '') +
    `<div class="toolbar spacer"><input id="repo-filter" placeholder="Search repositories" aria-label="Search repositories" value="${esc(state.repoFilter)}"><select id="repo-scope" aria-label="Repository scope">${[['all', 'All repositories'], ['private', 'Private'], ['public', 'Public'], ['archived', 'Archived']].map(([key, text]) => `<option value="${key}"${state.repoScope === key ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select>
    <button data-action="mode" data-value="grid" aria-pressed="${state.repoMode === 'grid'}">▦ Grid</button><button data-action="mode" data-value="table" aria-pressed="${state.repoMode === 'table'}">☰ List</button></div><div id="repo-results"></div>`;
  renderRepoResults();
}

export function renderRepoResults() {
  const container = $('#repo-results');
  if (!container) return;
  const data = getData();
  const results = (data?.github?.repos ?? []).filter(/** @param {any} repo */ repo => {
    const search = state.repoFilter.trim().toLowerCase();
    return [repo.fullName, repo.description, repo.language].some(value => value?.toLowerCase().includes(search)) &&
      (state.repoScope === 'all' || (state.repoScope === 'archived' ? repo.archived : repo.visibility === state.repoScope));
  });

  container.innerHTML = !results.length ? empty('No repositories match those filters.') :
    state.repoMode === 'grid' ? `<div class="repo-grid">${results.map(repo => {
      return `<button class="repo-card" data-action="repo" data-value="${esc(repo.fullName)}"><span class="tile-head"><span class="symbol" aria-hidden="true">▤</span><span>${esc(repo.visibility)}</span></span><h3>${esc(repo.name)}</h3><div class="tags">${tag(repo.branch ?? 'Unknown branch')}${repo.archived ? tag('Archived') : ''}</div>
      ${repo.description ? `<p class="muted">${esc(repo.description)}</p>` : ''}</button>`;
    }).join('')}</div>` : `<div class="panel table-scroll"><table><thead><tr><th>Repository</th><th>Visibility</th><th>Default branch</th></tr></thead><tbody>${results.map(repo => `<tr><td><button class="text-button" data-action="repo" data-value="${esc(repo.fullName)}">${esc(repo.fullName)}</button></td><td>${esc(repo.visibility)}</td><td class="code">${esc(repo.branch)}</td></tr>`).join('')}</tbody></table></div>`;
}
