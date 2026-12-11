import { api } from '../api.js';
import { getData, go, render, route } from '../state.js';
import {
  $, absoluteTime, dataDate, emptyState, esc, link, option, relativeTime, repoOptions,
  skeletonRows, tag
} from '../utils.js';
import { openReleaseWrite } from '../dialogs.js';

const main = $('#main');

/** @type {{ repo: string, catalog?: any, form?: any, head?: string, base?: string, comparison?: any, comparing?: boolean, compareRequest?: symbol, loading?: boolean } | undefined} */
let release;
/** @type {Map<string, any>} */
const releaseViews = new Map();
let releaseSearch = '';
let releaseSort = 'recent';

/** @param {any} catalog */
function freshDraft(catalog) {
  const branch = catalog.branches.find(/** @param {any} item */ item => item.name === catalog.defaultBranch) ?? catalog.branches[0];
  return {
    mode: catalog.tags.length ? 'existing' : 'new',
    tag: catalog.tags[0]?.name ?? '',
    branch: branch?.name ?? '',
    title: '',
    body: '',
    prerelease: false
  };
}

/**
 * @param {any} catalog
 * @param {any} existing
 */
function editDraft(catalog, existing) {
  const branch = catalog.branches.find(/** @param {any} item */ item => item.name === existing.target || item.sha === existing.target);
  const knownTag = catalog.tags.some(/** @param {any} item */ item => item.name === existing.tag);
  return {
    id: existing.id,
    version: existing.version,
    mode: knownTag ? 'existing' : 'new',
    tag: existing.tag,
    branch: branch?.name ?? (existing.target ? 'saved' : ''),
    savedTarget: existing.target,
    title: existing.name ?? existing.tag,
    body: existing.body ?? '',
    prerelease: existing.prerelease
  };
}

/** @param {string} repo @param {string} id */
export function findRelease(repo, id) {
  const views = [release, ...releaseViews.values()].filter(Boolean);
  for (const view of views) {
    const found = view?.catalog?.releases?.find(/** @param {any} row */ row => String(row.id) === String(id));
    if (found && (!repo || view.repo === repo)) return found;
  }
  return undefined;
}

export function paletteReleases() {
  const seen = new Set();
  return [...releaseViews.values(), release].filter(Boolean).flatMap(/** @param {any} view */ view =>
    (view.catalog?.releases ?? []).map(/** @param {any} row */ row => ({ ...row, repo: view.repo }))
  ).filter(row => {
    const key = row.repo + ':' + row.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** @param {any} view */
async function fetchReleases(view) {
  view.loading = true;
  view.catalog = undefined;
  if (view === release && route().page === 'releases') render();
  const result = await api('/api/releases?' + new URLSearchParams({ repo: view.repo })).catch(() => ({ error: 'Could not load releases.' }));
  view.loading = false;
  view.catalog = result;
  if (!result.error) {
    view.form ??= freshDraft(result);
    view.head ??= result.tags[0]?.name ?? '';
    view.base ??= result.tags[1]?.name ?? '';
  }
  if (view === release && route().page === 'releases') render();
}

function filteredReleases() {
  const catalog = release?.catalog;
  const search = releaseSearch.trim().toLowerCase();
  return (catalog?.releases ?? []).filter(/** @param {any} row */ row =>
    !search || [row.name, row.tag, row.body].filter(Boolean).join(' ').toLowerCase().includes(search)
  ).sort((a, b) => {
    if (releaseSort === 'name') return String(a.name ?? a.tag).localeCompare(String(b.name ?? b.tag));
    if (releaseSort === 'oldest') return new Date(a.publishedAt ?? a.createdAt ?? 0).getTime() - new Date(b.publishedAt ?? b.createdAt ?? 0).getTime();
    return new Date(b.publishedAt ?? b.createdAt ?? 0).getTime() - new Date(a.publishedAt ?? a.createdAt ?? 0).getTime();
  });
}

/** @param {URLSearchParams} params */
export function renderReleases(params) {
  const data = getData();
  const repo = params.get('repo') || data.github.repos[0]?.fullName;
  if (repo && release?.repo !== repo) {
    release = releaseViews.get(repo) ?? { repo };
    releaseViews.set(repo, release);
    if (!release.catalog && !release.loading) void fetchReleases(release);
  }
  const view = release;
  const catalog = view?.catalog;
  const releases = filteredReleases();

  main.innerHTML = `<div class="view">
    <div class="filter-bar">
      <label for="release-repo" class="filter-label">Repository</label>
      <select id="release-repo">${repoOptions(data.github.repos, repo ?? '')}</select>
      <label class="sr-only" for="release-search">Search releases</label>
      <input id="release-search" class="grow" data-filter-input placeholder="Search loaded releases" value="${esc(releaseSearch)}" autocomplete="off">
      <select id="release-sort" aria-label="Sort releases">${[['recent', 'Newest first'], ['oldest', 'Oldest first'], ['name', 'Name']].map(([key, text]) => `<option value="${key}"${releaseSort === key ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select>
      <button type="button" class="ghost" data-action="release-clear">Clear</button>
    </div>
    ${!repo ? emptyState('Connect GitHub to browse releases.') : !catalog ? skeletonRows(6) : catalog.error
      ? `<div class="empty-state"><strong>${esc(catalog.error)}</strong><button type="button" data-action="release-retry">Retry</button></div>`
      : `<div class="release-grid"><div>
          ${renderComparison(view)}${renderDraft(view)}</div>
          <aside class="panel"><div class="panel-head"><h2>Recent releases</h2><span class="muted">${releases.length} of ${catalog.releases.length}</span></div>
          ${releases.map(/** @param {any} existing */ existing => `<article class="release-row">
            <button type="button" class="data-row" data-row data-drawer="release" data-id="${esc(existing.id)}" data-repo="${esc(repo)}">
              <span class="row-icon" aria-hidden="true">◇</span>
              <span class="row-main"><span class="row-title"><strong>${esc(existing.name || existing.tag)}</strong></span>
                <span class="row-meta">${esc(existing.tag)} · ${esc(relativeTime(existing.publishedAt ?? existing.createdAt))}</span></span>
              <span class="row-side">${tag(existing.draft ? 'Draft' : existing.prerelease ? 'Prerelease' : 'Published', existing.draft ? 'warn' : 'good')}</span>
            </button>
            ${existing.draft && catalog.canWrite ? `<div class="release-row-actions"><button type="button" data-action="release-edit" data-value="${esc(existing.id)}">Edit draft</button><button type="button" data-ai-action="ai-release-notes" data-repo="${esc(repo)}" data-tag="${esc(existing.tag)}">AI notes</button></div>` : `<div class="release-row-actions"><button type="button" data-ai-action="ai-release-notes" data-repo="${esc(repo)}" data-tag="${esc(existing.tag)}">AI notes</button></div>`}
          </article>`).join('') || emptyState(releaseSearch ? 'No releases match the search.' : 'No GitHub releases for this repository.', { action: 'release-clear', label: 'Clear filters' })}</aside></div>`}
  </div>`;
}

/** @param {any} view */
function renderComparison(view) {
  const result = view.comparison;
  const tags = view.catalog.tags;
  return `<section class="panel"><div class="panel-head"><h2>Compare tags</h2><div class="header-actions"><button type="button" class="ai-inline-action" data-ai-action="ai-release-notes" data-repo="${esc(view.repo)}" data-base="${esc(view.base ?? '')}" data-head="${esc(view.head ?? '')}">Draft release notes</button></div></div><div class="panel-inner">
      ${tags.length < 2 ? emptyState('At least two Git tags are required for comparison.') :
        `<form id="compare-form" class="toolbar"><label for="compare-base">Base</label><select id="compare-base">${option('', 'Select base tag', view.base)}${tags.map(/** @param {any} tagRow */ tagRow => option(tagRow.name, tagRow.name, view.base)).join('')}</select>
        <label for="compare-head">Head</label><select id="compare-head">${option('', 'Select head tag', view.head)}${tags.map(/** @param {any} tagRow */ tagRow => option(tagRow.name, tagRow.name, view.head)).join('')}</select>
        <button class="primary" type="submit"${view.comparing ? ' disabled' : ''}>${view.comparing ? 'Comparing…' : 'Compare'}</button></form>`}
      ${result?.error ? `<p class="empty">${esc(result.error)}</p>` : result ? `<div class="tags">${tag(result.status)}${tag(result.ahead + ' ahead')}${tag(result.behind + ' behind')}${tag(result.files.length + (result.files.length === 300 ? '+ files' : ' files'))}</div>
        <p>${link(result.url, 'Full comparison on GitHub')}</p>
        <details class="file"><summary>Commits · ${result.commits.length} of ${result.total} shown</summary><ul class="comparison-list">${result.commits.map(/** @param {any} commit */ commit => `<li>${link(commit.url, commit.sha.slice(0, 8))} ${esc(commit.title)}</li>`).join('')}</ul></details>
        <details class="file"><summary>Changed files · ${result.files.length} shown</summary><ul class="comparison-list">${result.files.map(/** @param {any} file */ file => `<li><code>${esc(file.path)}</code> ${tag(file.status)} ${tag('+' + file.additions + ' −' + file.deletions)}</li>`).join('')}</ul></details>
        ${view.catalog.canWrite ? '<button type="button" data-action="release-add-notes">Add comparison to notes</button>' : ''}` : ''}
      </div></section>`;
}

/** @param {any} view */
function renderDraft(view) {
  const { catalog, form } = view;
  if (!catalog.canWrite) return '';
  const savedSha = /^[a-f0-9]{40}$/i.test(form.savedTarget ?? '') ? form.savedTarget : null;
  const savedMissing = form.savedTarget && !catalog.branches.some(/** @param {any} branch */ branch => branch.name === form.savedTarget || branch.sha === form.savedTarget);
  return `<section class="panel spacer"><div class="panel-head"><h2>${form.id ? 'Edit GitHub draft' : 'Draft a release'}</h2>
      ${form.id ? '<button type="button" data-action="release-new">New draft</button>' : ''}</div><form class="panel-inner editor" id="release-form">
      <label for="release-title">Title</label><input id="release-title" data-draft="title" maxlength="256" required value="${esc(form.title)}" placeholder="Release title">
      <div class="release-fields"><div><label for="tag-mode">Tag source</label><select id="tag-mode">
        ${catalog.tags.length ? option('existing', 'Existing tag', form.mode) : ''}${option('new', 'Create a tag', form.mode)}</select></div>
      ${form.mode === 'existing' ? `<div><label for="release-tag">Tag</label><select id="release-tag" data-draft="tag" required>${catalog.tags.map(/** @param {any} tagRow */ tagRow => option(tagRow.name, tagRow.name, form.tag)).join('')}</select></div>` :
        `<div><label for="release-tag">New tag name</label><input id="release-tag" data-draft="tag" required maxlength="240" value="${esc(form.tag)}" placeholder="v1.2.0"></div>
        <div><label for="release-target">Target commit</label><select id="release-target" data-draft="branch" required>${option('', 'Select a branch or commit', form.branch)}${catalog.branches.map(/** @param {any} branch */ branch => option(branch.name, branch.name + ' · ' + branch.sha.slice(0, 8), form.branch)).join('')}
        ${savedMissing && savedSha ? option('saved', 'Saved commit · ' + savedSha.slice(0, 8), form.branch) : ''}</select></div>`}</div>
      <label for="release-notes">Release notes · Markdown</label><textarea id="release-notes" data-draft="body" rows="10" maxlength="50000" placeholder="What changed?">${esc(form.body)}</textarea>
      <label class="check-label"><input type="checkbox" data-draft="prerelease"${form.prerelease ? ' checked' : ''}> Mark as prerelease</label>
      <div class="toolbar spacer"><button name="intent" value="release-draft" type="submit">Save draft to GitHub</button><button class="primary" name="intent" value="release-publish" type="submit">Publish release</button></div></form></section>`;
}

/** @param {Event} event */
export function releasesChange(event) {
  const input = /** @type {HTMLInputElement} */ (event.target);
  if (!input?.id || !release) return;
  if (input.id === 'release-repo') go('releases', { repo: input.value });
  if (input.id === 'compare-base' || input.id === 'compare-head') {
    release.base = /** @type {HTMLSelectElement} */ ($('#compare-base')).value;
    release.head = /** @type {HTMLSelectElement} */ ($('#compare-head')).value;
    release.comparison = null;
    release.comparing = false;
    release.compareRequest = undefined;
    render();
    $('#' + input.id)?.focus();
  }
  if (input.id === 'tag-mode') {
    if (!release.form) return;
    release.form.mode = input.value;
    release.form.tag = input.value === 'existing' ? release.catalog.tags[0]?.name ?? '' : '';
    if (!release.catalog.branches.some(/** @param {any} branch */ branch => branch.name === release?.form.branch)) {
      release.form.branch = freshDraft(release.catalog).branch;
    }
    render();
    $('#tag-mode')?.focus();
  }
}

/** @param {Event} event */
export function releasesInput(event) {
  const node = /** @type {HTMLInputElement} */ (event.target);
  if (!node) return;
  if (node.dataset.draft && release?.form) release.form[node.dataset.draft] = node.type === 'checkbox' ? node.checked : node.value;
  if (node.id === 'release-tag') node.setCustomValidity('');
  if (node.id === 'release-search') {
    releaseSearch = node.value;
    renderReleases(route().params);
    $('#release-search')?.focus();
  }
  if (node.id === 'release-sort') {
    releaseSort = node.value;
    renderReleases(route().params);
  }
}

/**
 * @param {string} action
 * @param {string} value
 */
export function releasesClick(action, value) {
  if (action === 'release-repo') go('releases', { repo: value });
  if (action === 'release-clear') {
    releaseSearch = '';
    releaseSort = 'recent';
    renderReleases(route().params);
  }
  if (action === 'release-retry' && release) void fetchReleases(release);
  if (action === 'release-edit') {
    const existing = release?.catalog?.releases?.find(/** @param {any} item */ item => String(item.id) === value && item.draft);
    if (existing && release) {
      if (release.form.body && !window.confirm('Replace the notes currently in the editor with this saved draft?')) return;
      release.form = editDraft(release.catalog, existing);
      render();
      $('#release-title')?.focus();
    }
  }
  if (action === 'release-new') {
    if (!release) return;
    if (release.form.body && !window.confirm('Start a new release draft in the editor?')) return;
    release.form = freshDraft(release.catalog);
    render();
  }
  if (action === 'release-add-notes' && release?.comparison?.commits) {
    const { comparison, form } = release;
    const bullets = comparison.commits.map(/** @param {any} commit */ commit => '- ' + commit.title + ' (' + commit.sha.slice(0, 8) + ')');
    if (comparison.total > comparison.commits.length) bullets.push('- Additional commits are in the full comparison.');
    const notes = ['## Changes from ' + comparison.base + ' to ' + comparison.head, '', ...bullets,
      '', '[Full comparison](' + comparison.url + ')'].join('\n');
    const combined = [form.body.trimEnd(), notes].filter(Boolean).join('\n\n');
    if (combined.length > 50_000) {
      window.alert('Trim your release notes before adding the comparison.');
      return;
    }
    form.body = combined;
    if (form.mode === 'existing' && !form.id) form.tag = comparison.head;
    if (!form.title) form.title = comparison.head;
    render();
    $('#release-notes')?.focus();
  }
}

/** @param {any} view */
async function compare(view) {
  if (view.comparing) return;
  view.comparison = null;
  view.comparing = true;
  const request = Symbol();
  view.compareRequest = request;
  render();
  const { repo, base, head } = view;
  const result = await api('/api/compare-tags?' + new URLSearchParams({ repo, base, head })).catch(() => ({ error: 'Could not compare tags.' }));
  if (request !== view.compareRequest) return;
  view.comparing = false;
  view.comparison = result;
  if (view === release && route().page === 'releases') render();
}

/** @param {SubmitEvent} event */
export function releasesSubmit(event) {
  const target = /** @type {HTMLFormElement} */ (event.target);
  if (target?.id === 'compare-form') {
    event.preventDefault();
    if (release) void compare(release);
  }
  if (target?.id === 'release-form') {
    event.preventDefault();
    if (!release) return;
    const { catalog, form, repo } = release;
    const action = /** @type {HTMLButtonElement | undefined} */ (/** @type {SubmitEvent} */ (event).submitter)?.value ?? 'release-draft';
    const sha = form.mode === 'existing' ? catalog.tags.find(/** @param {any} tagRow */ tagRow => tagRow.name === form.tag)?.sha :
      form.branch === 'saved' ? form.savedTarget : catalog.branches.find(/** @param {any} branch */ branch => branch.name === form.branch)?.sha;
    if (!sha) {
      const tagInput = /** @type {HTMLInputElement | null} */ ($('#release-tag'));
      tagInput?.setCustomValidity('Choose a Git tag or a target commit.');
      tagInput?.reportValidity();
      return;
    }
    openReleaseWrite(action, {
      actor: catalog.viewer,
      repo,
      title: form.title,
      body: form.body,
      tag: form.tag.trim(),
      tagMode: form.mode,
      sha,
      prerelease: form.prerelease,
      id: form.id,
      version: form.version
    });
  }
}

/** @param {any} result */
export async function releasesSaved(result) {
  if (!release || route().page !== 'releases' || !result?.release) return;
  const view = release;
  view.form = result.release.draft ? editDraft(view.catalog, result.release) : freshDraft(view.catalog);
  await fetchReleases(view);
  if (view.catalog.error) return;
  if (result.release.draft && view.form.id === result.release.id &&
      view.form.mode === 'new' && view.catalog.tags.some(/** @param {any} tagRow */ tagRow => tagRow.name === view.form.tag)) {
    view.form.mode = 'existing';
  }
  render();
}

export function refreshReleases() {
  if (release) {
    release.catalog = undefined;
    void fetchReleases(release);
  }
}
