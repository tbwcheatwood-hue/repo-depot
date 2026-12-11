import { api } from '../api.js';
import { getData, go, render, route } from '../state.js';
import { $, dataDate, empty, esc, header, link, sourceBanner, tag } from '../utils.js';
import { openReleaseWrite } from '../dialogs.js';

const main = $('#main');

/** @type {{ repo: string, catalog?: any, form?: any, head?: string, base?: string, comparison?: any, comparing?: boolean, compareRequest?: symbol, loading?: boolean } | undefined} */
let release;
/** @type {Map<string, any>} */
const releaseViews = new Map();

/** @param {string} value @param {string} heading @param {string} selected */
const option = (value, heading, selected) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(heading)}</option>`;

/** @param {string} selected */
function repos(selected) {
  return (getData()?.github?.repos ?? []).map(/** @param {any} repo */ repo => option(repo.fullName, repo.fullName, selected)).join('');
}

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

/** @param {any} view */
async function fetchReleases(view) {
  view.loading = true;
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

/** @param {URLSearchParams} params */
export function renderReleases(params) {
  const data = getData();
  const repo = params.get('repo') || data.github.repos.find(/** @param {any} item */ item => item.name === 'Temu_Borg')?.fullName || data.github.repos[0]?.fullName;
  if (repo && release?.repo !== repo) {
    release = releaseViews.get(repo) ?? { repo };
    releaseViews.set(repo, release);
    if (!release.catalog && !release.loading) void fetchReleases(release);
  }
  const view = release;
  const catalog = view?.catalog;

  main.innerHTML = header('Releases', 'Compare Git tags and prepare a GitHub release.') + sourceBanner(data.github) +
    `<div class="toolbar spacer"><label for="release-repo">Repository</label><select id="release-repo">${repos(repo ?? '')}</select></div>` +
    (!repo ? empty('Connect GitHub to browse releases.') : !catalog ? empty('Loading tags and releases…') :
      catalog.error ? empty(catalog.error) : `<div class="release-grid"><div>
          ${renderComparison(view)}${renderDraft(view)}</div><aside class="panel"><div class="panel-head"><h2>Recent releases</h2>${tag(catalog.releases.length + ' loaded')}</div>
          ${catalog.releases.map(/** @param {any} existing */ existing => `<article class="release-row"><h3>${link(existing.url, existing.name || existing.tag) || esc(existing.name || existing.tag)}</h3>
            <div class="tags">${tag(existing.tag)}${tag(existing.draft ? 'Draft' : existing.prerelease ? 'Prerelease' : 'Published', existing.draft ? '' : 'good')}</div>
            <small class="muted">${esc(dataDate(existing.publishedAt ?? existing.createdAt))}</small>
            ${existing.draft && catalog.canWrite ? `<div><button data-action="release-edit" data-value="${esc(existing.id)}">Edit draft</button></div>` : ''}
          </article>`).join('') || empty('No GitHub releases for this repository.')}</aside></div>`);
}

/** @param {any} view */
function renderComparison(view) {
  const result = view.comparison;
  const tags = view.catalog.tags;
  return `<section class="panel"><div class="panel-head"><h2>Compare tags</h2></div><div class="panel-inner">
      ${tags.length < 2 ? empty('At least two Git tags are required for comparison.') :
        `<form id="compare-form" class="toolbar"><label for="compare-base">Base</label><select id="compare-base">${option('', 'Select base tag', view.base)}${tags.map(/** @param {any} tag */ tag => option(tag.name, tag.name, view.base)).join('')}</select>
        <label for="compare-head">Head</label><select id="compare-head">${option('', 'Select head tag', view.head)}${tags.map(/** @param {any} tag */ tag => option(tag.name, tag.name, view.head)).join('')}</select>
        <button class="primary"${view.comparing ? ' disabled' : ''}>${view.comparing ? 'Comparing…' : 'Compare'}</button></form>`}
      ${result?.error ? empty(result.error) : result ? `<div class="tags">${tag(result.status)}${tag(result.ahead + ' ahead')}${tag(result.behind + ' behind')}${tag(result.files.length + (result.files.length === 300 ? '+ files' : ' files'))}</div>
        <p>${link(result.url, 'Full comparison on GitHub')}</p>
        <details class="file"><summary>Commits · ${result.commits.length} of ${result.total} shown</summary><ul class="comparison-list">${result.commits.map(/** @param {any} commit */ commit => `<li>${link(commit.url, commit.sha.slice(0, 8))} ${esc(commit.title)}</li>`).join('')}</ul></details>
        <details class="file"><summary>Changed files · ${result.files.length} shown</summary><ul class="comparison-list">${result.files.map(/** @param {any} file */ file => `<li><code>${esc(file.path)}</code> ${tag(file.status)} ${tag('+' + file.additions + ' −' + file.deletions)}</li>`).join('')}</ul></details>
        ${view.catalog.canWrite ? '<button data-action="release-add-notes">Add comparison to notes</button>' : ''}` : ''}
      </div></section>`;
}

/** @param {any} view */
function renderDraft(view) {
  const { catalog, form } = view;
  if (!catalog.canWrite) return '';
  const savedSha = /^[a-f0-9]{40}$/i.test(form.savedTarget ?? '') ? form.savedTarget : null;
  const savedMissing = form.savedTarget && !catalog.branches.some(/** @param {any} branch */ branch => branch.name === form.savedTarget || branch.sha === form.savedTarget);
  return `<section class="panel spacer"><div class="panel-head"><h2>${form.id ? 'Edit GitHub draft' : 'Draft a release'}</h2>
      ${form.id ? '<button data-action="release-new">New draft</button>' : ''}</div><form class="panel-inner editor" id="release-form">
      <label for="release-title">Title</label><input id="release-title" data-draft="title" maxlength="256" required value="${esc(form.title)}" placeholder="Release title">
      <div class="release-fields"><div><label for="tag-mode">Tag source</label><select id="tag-mode">
        ${catalog.tags.length ? option('existing', 'Existing tag', form.mode) : ''}${option('new', 'Create a tag', form.mode)}</select></div>
      ${form.mode === 'existing' ? `<div><label for="release-tag">Tag</label><select id="release-tag" data-draft="tag" required>${catalog.tags.map(/** @param {any} tag */ tag => option(tag.name, tag.name, form.tag)).join('')}</select></div>` :
        `<div><label for="release-tag">New tag name</label><input id="release-tag" data-draft="tag" required maxlength="240" value="${esc(form.tag)}" placeholder="v1.2.0"></div>
        <div><label for="release-target">Target commit</label><select id="release-target" data-draft="branch" required>${option('', 'Select a branch or commit', form.branch)}${catalog.branches.map(/** @param {any} branch */ branch => option(branch.name, branch.name + ' · ' + branch.sha.slice(0, 8), form.branch)).join('')}
        ${savedMissing && savedSha ? option('saved', 'Saved commit · ' + savedSha.slice(0, 8), form.branch) : ''}</select></div>`}</div>
      <label for="release-notes">Release notes · Markdown</label><textarea id="release-notes" data-draft="body" rows="11" maxlength="50000" placeholder="What changed?">${esc(form.body)}</textarea>
      <label class="check-label"><input type="checkbox" data-draft="prerelease"${form.prerelease ? ' checked' : ''}> Mark as prerelease</label>
      <div class="toolbar spacer"><button name="intent" value="release-draft">Save draft to GitHub</button><button class="primary" name="intent" value="release-publish">Publish release</button></div></form></section>`;
}

/** @param {Event} event */
export function releasesChange(event) {
  const input = /** @type {HTMLInputElement} */ (event.target);
  if (!input?.id || !release) return;
  if (input.id === 'release-repo') go('releases', { repo: input.value });
  if (input.id === 'compare-base' || input.id === 'compare-head') {
    release.base = /** @type {any} */ ($('#compare-base')).value;
    release.head = /** @type {any} */ ($('#compare-head')).value;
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
}

/**
 * @param {string} action
 * @param {string} value
 */
export function releasesClick(action, value) {
  if (action === 'release-repo') go('releases', { repo: value });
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
    const sha = form.mode === 'existing' ? catalog.tags.find(/** @param {any} tag */ tag => tag.name === form.tag)?.sha :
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
      view.form.mode === 'new' && view.catalog.tags.some(/** @param {any} tag */ tag => tag.name === view.form.tag)) {
    view.form.mode = 'existing';
  }
  render();
}

export function refreshReleases() {
  if (release) void fetchReleases(release);
}
