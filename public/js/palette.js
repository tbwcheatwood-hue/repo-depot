import { getData, go, routeOrder, routes, state } from './state.js';
import { $, esc } from './utils.js';
import { cycleTheme, toggleDensity } from './ui.js';
import { openEntity } from './drawer.js';
import { paletteRuns } from './views/actions.js';
import { paletteReleases } from './views/releases.js';

/**
 * @typedef {{ group: string, label: string, meta?: string, icon?: string, kind?: string, run: () => void }} PaletteItem
 */

/** @type {PaletteItem[]} */
let entries = [];
/** @type {PaletteItem[]} */
let visible = [];
let selected = 0;
/** @type {{ refreshAll?: () => void, failing?: () => void }} */
let actions = {};

/** @param {{ refreshAll?: () => void, failing?: () => void }} next */
export function configurePalette(next) {
  actions = next;
}

function fuzzyScore(text, query) {
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase().trim();
  if (!needle) return 0;
  let index = 0;
  let score = 0;
  let streak = 0;
  for (const char of needle) {
    const found = haystack.indexOf(char, index);
    if (found < 0) return -1;
    score += found === index ? 5 : 1;
    streak = found === index ? streak + 1 : 0;
    score += streak * 2;
    index = found + 1;
  }
  return score + (haystack.startsWith(needle) ? 12 : 0);
}

function buildEntries() {
  const data = getData();
  const hub = data?.github;
  /** @type {PaletteItem[]} */
  const next = routeOrder.map(page => ({
    group: 'Views', label: routes[page], meta: 'Open view', icon: '▦', kind: 'view',
    run: () => go(page)
  }));

  next.push(
    { group: 'Actions', label: 'Refresh all data', meta: 'Reload the GitHub dashboard', icon: '⟳', kind: 'action', run: () => actions.refreshAll?.() },
    { group: 'Actions', label: 'Toggle density', meta: state.ui.density === 'compact' ? 'Switch to comfortable' : 'Switch to compact', icon: '↕', kind: 'action', run: toggleDensity },
    { group: 'Actions', label: 'Switch theme', meta: 'Cycle Copper, Lavender and Slate', icon: '◐', kind: 'action', run: cycleTheme },
    { group: 'Actions', label: 'Filter failing Actions', meta: 'Open Actions with the failing filter', icon: '×', kind: 'action', run: () => actions.failing?.() }
  );

  if (!hub) {
    entries = next;
    return;
  }

  for (const repo of hub.repos ?? []) {
    next.push({
      group: 'Repositories', label: repo.fullName, meta: repo.description || 'Repository',
      icon: '▤', kind: 'repo', run: () => openEntity('repo', repo.fullName)
    });
  }
  for (const pr of hub.prs ?? []) {
    next.push({
      group: 'Pull requests', label: pr.title, meta: `${pr.repo} #${pr.number} · ${pr.state}${pr.draft ? ' · draft' : ''}`,
      icon: '⑂', kind: 'pr', run: () => openEntity('pr', pr.url)
    });
  }
  for (const issue of hub.issues ?? []) {
    next.push({
      group: 'Issues', label: issue.title, meta: `${issue.repo} #${issue.number} · ${issue.state}`,
      icon: '◉', kind: 'issue', run: () => openEntity('issue', issue.url)
    });
  }
  for (const release of paletteReleases()) {
    next.push({
      group: 'Releases', label: release.name || release.tag, meta: `${release.repo} · ${release.draft ? 'draft' : 'published'}`,
      icon: '◇', kind: 'release', run: () => openEntity('release', String(release.id), { repo: release.repo })
    });
  }
  for (const run of paletteRuns()) {
    next.push({
      group: 'Workflow runs', label: run.title || run.name, meta: `${run.repo} · ${run.name} · ${run.conclusion || run.status || 'unknown'}`,
      icon: '▷', kind: 'run', run: () => openEntity('run', String(run.id), { repo: run.repo })
    });
  }
  entries = next;
}

function render() {
  const input = /** @type {HTMLInputElement | null} */ ($('#palette-input'));
  const results = $('#palette-results');
  if (!input || !results) return;
  const query = input.value.trim();
  const scored = entries
    .map(entry => ({ entry, score: fuzzyScore([entry.label, entry.meta, entry.group].filter(Boolean).join(' '), query) }))
    .filter(row => row.score >= 0)
    .sort((a, b) => b.score - a.score || a.entry.group.localeCompare(b.entry.group) || a.entry.label.localeCompare(b.entry.label));
  const limited = query ? scored.slice(0, 50) : scored.filter(row => row.entry.group === 'Views' || row.entry.group === 'Actions').concat(
    scored.filter(row => !['Views', 'Actions'].includes(row.entry.group)).slice(0, 24)
  );
  visible = limited.map(row => row.entry);
  selected = Math.min(selected, Math.max(0, visible.length - 1));
  if (!visible.length) {
    results.innerHTML = '<p class="empty">No matches. Try a repository, pull request, issue or view name.</p>';
    input.removeAttribute('aria-activedescendant');
    return;
  }

  let lastGroup = '';
  let index = 0;
  results.innerHTML = visible.map(entry => {
    const heading = entry.group !== lastGroup ? `<div class="palette-group">${esc(entry.group)}</div>` : '';
    lastGroup = entry.group;
    const id = 'palette-item-' + index;
    const html = `${heading}<button type="button" class="palette-item" role="option" id="${id}" data-palette-index="${index}" aria-selected="${index === selected}">
      <span class="p-icon" aria-hidden="true">${esc(entry.icon ?? '›')}</span>
      <span class="p-copy"><strong>${esc(entry.label)}</strong>${entry.meta ? `<small>${esc(entry.meta)}</small>` : ''}</span>
      <span class="p-kind">${esc(entry.kind ?? '')}</span></button>`;
    index += 1;
    return html;
  }).join('');
  input.setAttribute('aria-activedescendant', 'palette-item-' + selected);
  // Keep the selected row visible without scrolling the page.
  results.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}

function choose(index) {
  const entry = visible[index];
  if (!entry) return;
  const dialog = /** @type {HTMLDialogElement | null} */ ($('#palette'));
  dialog?.close();
  entry.run();
}

export function openPalette() {
  const dialog = /** @type {HTMLDialogElement | null} */ ($('#palette'));
  const input = /** @type {HTMLInputElement | null} */ ($('#palette-input'));
  if (!dialog || !input) return;
  buildEntries();
  input.value = '';
  selected = 0;
  render();
  if (!dialog.open) dialog.showModal();
  $('#palette-open')?.setAttribute('aria-expanded', 'true');
  input.focus();
}

/** @param {KeyboardEvent} event */
export function paletteKeydown(event) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!visible.length) return;
    selected = (selected + (event.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length;
    document.querySelectorAll('[data-palette-index]').forEach(node => {
      node.setAttribute('aria-selected', String(Number(/** @type {HTMLElement} */ (node).dataset.paletteIndex) === selected));
    });
    $('#palette-input')?.setAttribute('aria-activedescendant', 'palette-item-' + selected);
    document.querySelector('[data-palette-index="' + selected + '"]')?.scrollIntoView({ block: 'nearest' });
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    choose(selected);
  }
}

export function bindPalette() {
  const input = /** @type {HTMLInputElement | null} */ ($('#palette-input'));
  $('#palette')?.addEventListener('close', () => $('#palette-open')?.setAttribute('aria-expanded', 'false'));
  input?.addEventListener('input', () => { selected = 0; render(); });
  input?.addEventListener('keydown', paletteKeydown);
  $('#palette-results')?.addEventListener('click', event => {
    const item = /** @type {HTMLElement | null} */ (/** @type {Element} */ (event.target).closest('[data-palette-index]'));
    if (!item) return;
    choose(Number(item.dataset.paletteIndex));
  });
  $('#palette-form')?.addEventListener('submit', event => {
    event.preventDefault();
    choose(selected);
  });
}
