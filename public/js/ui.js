import { state } from './state.js';
import { $, esc } from './utils.js';

export const THEMES = [
  { id: 'copper', name: 'Copper & Amber' },
  { id: 'lavender', name: 'Lavender & Olive' },
  { id: 'slate', name: 'Neutral Slate' }
];

const THEME_IDS = new Set(THEMES.map(theme => theme.id));
const DENSITIES = new Set(['comfortable', 'compact']);

function storageGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function storageSet(key, value) {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
}

export function loadPreferences() {
  const theme = storageGet('repo-depot-theme') ?? 'copper';
  const density = storageGet('repo-depot-density') ?? 'comfortable';
  state.ui.theme = THEME_IDS.has(theme) ? theme : 'copper';
  state.ui.density = DENSITIES.has(density) ? density : 'comfortable';
  applyPreferences();
}

export function applyPreferences() {
  document.documentElement.dataset.theme = state.ui.theme;
  document.documentElement.dataset.density = state.ui.density;
  const select = /** @type {HTMLSelectElement | null} */ ($('#theme-select'));
  if (select) select.value = state.ui.theme;
  document.querySelectorAll('.density-control [data-density]').forEach(node => {
    node.setAttribute('aria-pressed', String(/** @type {HTMLElement} */ (node).dataset.density === state.ui.density));
  });
}

/** @param {string} theme */
export function setTheme(theme) {
  if (!THEME_IDS.has(theme)) return;
  state.ui.theme = theme;
  storageSet('repo-depot-theme', theme);
  applyPreferences();
}

export function cycleTheme() {
  const index = THEMES.findIndex(theme => theme.id === state.ui.theme);
  setTheme(THEMES[(index + 1) % THEMES.length].id);
  toast('Theme: ' + THEMES[(index + 1) % THEMES.length].name);
}

/** @param {string} density */
export function setDensity(density) {
  if (!DENSITIES.has(density)) return;
  state.ui.density = density;
  storageSet('repo-depot-density', density);
  applyPreferences();
}

export function toggleDensity() {
  setDensity(state.ui.density === 'compact' ? 'comfortable' : 'compact');
  toast('Density: ' + state.ui.density);
}

/** @param {boolean} active */
export function setLoading(active) {
  const progress = $('#progress');
  if (progress) progress.hidden = !active;
  const refresh = $('#refresh');
  refresh?.classList.toggle('is-spinning', active);
  if (refresh instanceof HTMLButtonElement) refresh.disabled = active;
}

let toastTimer = 0;
/**
 * @param {string} message
 * @param {'info' | 'success' | 'error'} [kind]
 */
export function toast(message, kind = 'info') {
  const node = $('#toast');
  if (!node) return;
  clearTimeout(toastTimer);
  node.textContent = message;
  node.className = 'toast ' + kind;
  node.hidden = false;
  toastTimer = window.setTimeout(() => { node.hidden = true; }, 3200);
}

/** @type {(() => void) | undefined} */
let retryAction;
/**
 * @param {string} message
 * @param {{ kind?: 'error' | 'success' | 'info', retry?: () => void, link?: { href: string, text: string } }} [options]
 */
export function banner(message, options = {}) {
  const node = $('#notice');
  if (!node) return;
  retryAction = options.retry;
  const link = options.link?.href
    ? `<a href="${esc(options.link.href)}" target="_blank" rel="noopener noreferrer">${esc(options.link.text)} ↗</a>`
    : '';
  node.className = 'notice ' + (options.kind ?? 'error');
  node.innerHTML = `<span>${esc(message)}</span>${link}${retryAction ? '<button type="button" data-action="retry-banner">Retry</button>' : ''}<button type="button" data-action="dismiss-notice" aria-label="Dismiss">×</button>`;
  node.hidden = false;
}

export function hideBanner() {
  const node = $('#notice');
  if (node) node.hidden = true;
  retryAction = undefined;
}

export function runBannerRetry() {
  const action = retryAction;
  hideBanner();
  action?.();
}

export function drawerEl() {
  return /** @type {HTMLDialogElement | null} */ ($('#drawer'));
}

/**
 * @param {{ kicker?: string, title: string, tags?: string, link?: string, body: string, actions?: string }} options
 */
export function openDrawer({ kicker = 'Details', title, tags = '', link = '', body, actions = '' }) {
  const dialog = drawerEl();
  const content = $('#drawer-content');
  if (!dialog || !content) return;
  const wasOpen = dialog.open;
  content.innerHTML = `<header class="drawer-header">
    <div class="header-actions"><span class="eyebrow">${esc(kicker)}</span>${link}</div>
    <h2 class="drawer-title" id="drawer-title">${esc(title)}</h2>
    ${tags ? `<div class="tags">${tags}</div>` : ''}
  </header>
  <div class="drawer-body" id="drawer-body">${body}</div>${actions ? `<div class="drawer-actions">${actions}</div>` : ''}`;
  if (!wasOpen) {
    dialog.show();
    $('#drawer-close')?.focus();
  }
}

/** @param {string} html */
export function setDrawerBody(html) {
  const body = $('#drawer-body');
  if (!body) return;
  body.innerHTML = html;
}

export function closeDrawer() {
  const dialog = drawerEl();
  if (dialog?.open) dialog.close();
}

export function isDrawerOpen() {
  return Boolean(drawerEl()?.open);
}

/**
 * @param {string} selector
 */
export function openDialog(selector) {
  const dialog = /** @type {HTMLDialogElement | null} */ ($(selector));
  if (!dialog || dialog.open) return;
  dialog.showModal();
}

export function closeDialog(selector) {
  const dialog = /** @type {HTMLDialogElement | null} */ ($(selector));
  if (dialog?.open) dialog.close();
}

/** @param {string} text */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.className = 'clipboard-helper';
    area.setAttribute('readonly', '');
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  toast('Copied to clipboard.', 'success');
}
