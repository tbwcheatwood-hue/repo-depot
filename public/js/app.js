import { api } from './api.js';
import { getData, go, route, routeOrder, routes, setRenderer, state } from './state.js';
import { $, emptyState, relativeTime, skeletonRows, skeletonToday } from './utils.js';
import { openWrite, setAfterWrite, submitWrite } from './dialogs.js';
import { bindPalette, configurePalette, openPalette } from './palette.js';
import { bindDrawer, openEntity } from './drawer.js';
import { initAiUi } from './ai-ui.js';
import { fixContextFromParams } from './fix-bridge.js';
import { initFixView, renderFixView } from './views/fix.js';
import {
  banner, closeDialog, closeDrawer, copyText, hideBanner, isDrawerOpen, loadPreferences,
  openDialog, runBannerRetry, setDensity, setLoading, setTheme, toast, toggleDensity
} from './ui.js';
import { refreshToday, renderToday, todayClick, todayInput } from './views/today.js';
import { renderRepoResults, renderRepositories, repositoriesClick, repositoriesInput } from './views/repositories.js';
import {
  openPR, pullRequestsClick, pullRequestsInput, refreshPullRequests, renderInspector,
  renderPullRequests
} from './views/pull-requests.js';
import {
  issuesChange, issuesClick, issuesInput, refreshIssues, renderIssues
} from './views/issues.js';
import {
  actionsChange, actionsClick, actionsInput, refreshActions, renderActions, showActions
} from './views/actions.js';
import {
  refreshReleases, releasesChange, releasesClick, releasesInput, releasesSaved, releasesSubmit, renderReleases
} from './views/releases.js';
import {
  deploymentsChange, deploymentsClick, deploymentsInput, refreshDeployments, renderDeployments
} from './views/deployments.js';

const main = $('#main');

function render() {
  const { page, params } = route();
  const pageLabel = $('#page-label');
  if (pageLabel) pageLabel.textContent = routes[page];
  const kicker = $('#page-kicker');
  if (kicker) kicker.textContent = page === 'today' ? 'Workspace' : 'Workspace / ' + routes[page];
  document.title = routes[page] + ' · Repo Depot';
  document.querySelectorAll('[data-page]').forEach(node => {
    const element = /** @type {HTMLElement} */ (node);
    if (element.dataset.page === page) element.setAttribute('aria-current', 'page');
    else element.removeAttribute('aria-current');
  });
  if (!state.data) {
    main.innerHTML = state.bootError
      ? `<div class="view"><div class="empty-state"><strong>Could not load the workspace</strong><span>${state.bootError.replace(/[<>&"]/g, '')}</span><button type="button" data-action="retry-load">Retry</button></div></div>`
      : skeletonToday();
    return;
  }
  if (page === 'today') renderToday();
  if (page === 'repositories') renderRepositories(params);
  if (page === 'actions') renderActions(params);
  if (page === 'issues') renderIssues(params);
  if (page === 'releases') renderReleases(params);
  if (page === 'deployments') renderDeployments(params);
  if (page === 'pull-requests') renderPullRequests(params);
  if (page === 'fix') renderFixView(main, fixContextFromParams(params));
  updateShell();
}

function setBadge(name, count, hot = false) {
  const node = document.querySelector('[data-badge="' + name + '"]');
  if (!(node instanceof HTMLElement)) return;
  node.hidden = !count;
  node.textContent = count > 99 ? '99+' : String(count);
  node.classList.toggle('hot', hot);
}

function updateLastUpdated() {
  const node = $('#last-updated');
  if (!node || !state.lastUpdated) return;
  const seconds = Math.max(0, Math.round((Date.now() - state.lastUpdated) / 1000));
  node.textContent = seconds < 45 ? 'Updated just now' : seconds < 3600
    ? 'Updated ' + Math.round(seconds / 60) + 'm ago'
    : 'Updated ' + new Date(state.lastUpdated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  node.title = new Date(state.lastUpdated).toLocaleString();
}

function renderRateLimit() {
  const node = $('#rate-pill');
  if (!(node instanceof HTMLElement)) return;
  const rate = state.rateLimit;
  if (!rate || rate.unknown || rate.remaining == null) {
    node.textContent = 'API —';
    node.dataset.state = 'unknown';
    node.title = 'GitHub API rate limit is not known yet.';
    return;
  }
  const remaining = Number(rate.remaining);
  node.textContent = 'API ' + remaining.toLocaleString();
  node.dataset.state = rate.limited || remaining <= 200 ? 'bad' : remaining <= 1000 ? 'warn' : 'good';
  const reset = rate.reset ? new Date(Number(rate.reset) * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'unknown';
  node.title = 'GitHub API rate limit: ' + remaining.toLocaleString() + ' remaining. Resets at ' + reset + '.';
}

function updateShell() {
  const hub = getData()?.github;
  if (!hub) return;
  const account = $('#account-name');
  if (account) account.textContent = hub.owner ?? 'GitHub workspace';
  const meta = $('#account-meta');
  if (meta) meta.textContent = hub.viewer ? 'Signed in as ' + hub.viewer : 'Repository portfolio';
  const connection = $('#github-connection');
  if (connection) {
    connection.className = 'connection ' + (hub.source === 'live' ? 'live' : hub.source === 'offline' ? 'offline' : '');
    const text = connection.querySelector('span:last-child');
    if (text) text.textContent = 'GitHub · ' + hub.source;
  }
  const prs = (hub.prs ?? []).filter(/** @param {any} pr */ pr => pr.state === 'open');
  const failures = hub.failures ?? [];
  const review = hub.reviewRequests ?? [];
  const stale = prs.filter(/** @param {any} pr */ pr => pr.updatedAt && Date.now() - new Date(pr.updatedAt).getTime() > 7 * 86_400_000);
  const attention = new Set([...failures, ...review, ...stale.map(/** @param {any} pr */ pr => pr.url)]).size;
  setBadge('today', attention, failures.length > 0);
  setBadge('repositories', (hub.repos ?? []).length);
  setBadge('pull-requests', prs.length);
  setBadge('issues', (hub.issues ?? []).filter(/** @param {any} issue */ issue => issue.state === 'open').length);
  setBadge('actions', failures.length, failures.length > 0);
  setBadge('releases', 0);
  setBadge('deployments', 0);
  updateLastUpdated();
  renderRateLimit();
}

async function loadHealth() {
  const result = await api('/api/health').catch(() => null);
  if (result?.rateLimit) {
    state.rateLimit = result.rateLimit;
    renderRateLimit();
  }
}

/** @param {boolean} [refresh] */
async function load(refresh = false) {
  hideBanner();
  setLoading(true);
  main.setAttribute('aria-busy', 'true');
  if (!state.data) main.innerHTML = skeletonToday();
  try {
    const result = await api('/api/dashboard', { method: refresh ? 'POST' : 'GET' });
    if (result.error) throw new Error(result.error);
    state.data = result;
    state.bootError = undefined;
    state.lastUpdated = Date.now();
    if (refresh) {
      state.selectionURL = undefined;
      state.selection = undefined;
      state.actionTarget = undefined;
      state.actionsState = undefined;
      refreshPullRequests();
      refreshIssues();
      refreshReleases();
      refreshDeployments();
      refreshToday();
      if (route().page !== 'pull-requests') closeDrawer();
    }
    render();
    void loadHealth();
    const announce = $('#announce');
    if (announce) announce.textContent = refresh ? 'Workspace refreshed.' : 'Workspace loaded.';
  } catch (error) {
    state.bootError = /** @type {Error} */ (error).message;
    if (!state.data) render();
    else banner(state.bootError, { retry: () => void load(true) });
  } finally {
    setLoading(false);
    main.setAttribute('aria-busy', 'false');
  }
}

function refreshCurrent() {
  const page = route().page;
  if (page === 'issues') { refreshIssues(); render(); }
  else if (page === 'releases') { refreshReleases(); render(); }
  else if (page === 'deployments') { refreshDeployments(); render(); }
  else if (page === 'actions') { refreshActions(); render(); }
  else { if (page === 'today') refreshToday(); void load(true); }
}

function openShortcuts() {
  openDialog('#shortcuts');
  $('#shortcuts-open')?.setAttribute('aria-expanded', 'true');
}

function closeRail() {
  document.body.classList.remove('rail-open');
  $('#rail-scrim')?.setAttribute('hidden', '');
  $('#rail-toggle')?.setAttribute('aria-expanded', 'false');
}
function toggleRail() {
  const open = !document.body.classList.contains('rail-open');
  document.body.classList.toggle('rail-open', open);
  $('#rail-scrim')?.toggleAttribute('hidden', !open);
  $('#rail-toggle')?.setAttribute('aria-expanded', String(open));
  if (open) $('#rail-close')?.focus();
}

function focusFilter() {
  const input = /** @type {HTMLInputElement | null} */ (document.querySelector('[data-filter-input]'));
  if (input) {
    input.focus();
    input.select();
  }
}

function clearFilter() {
  const input = /** @type {HTMLInputElement | null} */ (document.activeElement instanceof HTMLInputElement ? document.activeElement : null);
  if (input?.hasAttribute('data-filter-input')) {
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function moveSelection(delta) {
  const rows = [...document.querySelectorAll('#main [data-row], #main [data-selectable]')]
    .filter(node => node instanceof HTMLElement && node.offsetParent !== null);
  if (!rows.length) return;
  const current = rows.findIndex(node => node.classList.contains('selected'));
  const next = Math.max(0, Math.min(rows.length - 1, current < 0 ? (delta > 0 ? 0 : rows.length - 1) : current + delta));
  rows.forEach((node, index) => {
    node.classList.toggle('selected', index === next);
    if (index === next) node.setAttribute('aria-current', 'true');
    else node.removeAttribute('aria-current');
  });
  rows[next].scrollIntoView({ block: 'nearest' });
}

function openSelected() {
  const selected = /** @type {HTMLElement | null} */ (document.querySelector('#main [data-row].selected, #main [data-selectable].selected'));
  selected?.click();
}

function handleAction(action, value, element) {
  if (action === 'page') { closeRail(); go(value || 'today'); return; }
  if (action === 'jump' || action === 'palette') { openPalette(); return; }
  if (action === 'retry-load') { void load(); return; }
  if (action === 'retry-banner') { runBannerRetry(); return; }
  if (action === 'dismiss-notice') { hideBanner(); return; }
  if (action === 'shortcuts') { openShortcuts(); return; }
  if (action === 'drawer-view') {
    closeDrawer();
    closeRail();
    if (value === 'actions' && element.dataset.repo) showActions(element.dataset.repo);
    else go(value || 'today', element.dataset.repo ? { repo: element.dataset.repo } : {});
    return;
  }
  if (action === 'repo') { openEntity('repo', value); return; }
  if (action === 'pr') { openEntity('pr', value); return; }
  if (action === 'tab') { pullRequestsClick('tab', value); return; }
  if (action === 'mode') { repositoriesClick('mode', value); return; }
  if (['review', 'reply', 'merge', 'rerun'].includes(action)) {
    openWrite(action, value, element.dataset.repo);
    return;
  }
  if (action === 'refresh-current') { refreshCurrent(); return; }
  if (action === 'clear-search') { focusFilter(); return; }

  todayClick(action, value);
  repositoriesClick(action, value);
  pullRequestsClick(action, value);
  issuesClick(action, value);
  actionsClick(action, value);
  releasesClick(action, value);
  deploymentsClick(action, value, element.dataset.repo);
}

document.addEventListener('click', event => {
  const target = /** @type {HTMLElement} */ (event.target);
  const copy = target.closest('[data-copy]');
  if (copy instanceof HTMLElement) {
    void copyText(copy.dataset.copy ?? '');
    return;
  }
  const density = target.closest('.density-control [data-density]');
  if (density instanceof HTMLElement) {
    setDensity(density.dataset.density ?? 'comfortable');
    return;
  }
  const close = target.closest('[data-close-dialog]');
  if (close instanceof HTMLElement) {
    closeDialog('#' + close.dataset.closeDialog);
    return;
  }
  const drawer = target.closest('[data-drawer]');
  if (drawer instanceof HTMLElement) {
    openEntity(drawer.dataset.drawer ?? '', drawer.dataset.id ?? '', { repo: drawer.dataset.repo });
    return;
  }
  const button = target.closest('[data-action]');
  if (!(button instanceof HTMLElement)) return;
  handleAction(button.dataset.action ?? '', button.dataset.value ?? '', button);
});

document.addEventListener('change', event => {
  const target = /** @type {HTMLInputElement} */ (event.target);
  if (target?.id === 'theme-select') { setTheme(target.value); return; }
  repositoriesInput(event);
  pullRequestsInput(event);
  issuesChange(event);
  actionsChange(event);
  releasesChange(event);
  deploymentsChange(event);
  if (target?.id === 'review-event') {
    const body = /** @type {HTMLTextAreaElement | null} */ ($('#write-body'));
    if (body) body.required = target.value !== 'APPROVE';
  }
});

document.addEventListener('input', event => {
  const target = /** @type {HTMLInputElement} */ (event.target);
  todayInput(event);
  repositoriesInput(event);
  pullRequestsInput(event);
  issuesInput(event);
  actionsInput(event);
  releasesInput(event);
  deploymentsInput(event);
  if (target?.id === 'pr-url') target.setCustomValidity('');
});

document.addEventListener('submit', event => {
  const target = /** @type {HTMLFormElement} */ (event.target);
  releasesSubmit(/** @type {SubmitEvent} */ (event));
  if (target?.id === 'write-form') {
    event.preventDefault();
    void submitWrite(new FormData(target));
  }
  if (target?.id === 'pr-form') {
    event.preventDefault();
    const input = /** @type {HTMLInputElement | null} */ ($('#pr-url'));
    if (input && !openPR(input.value)) {
      input.setCustomValidity('Enter a GitHub pull request URL.');
      input.reportValidity();
    }
  }
});

document.addEventListener('keydown', event => {
  const target = /** @type {HTMLElement} */ (event.target);
  const typing = target.closest?.('input, textarea, select, [contenteditable="true"]');
  const modalOpen = Boolean(document.querySelector('#palette[open], #shortcuts[open], #write-dialog[open]'));
  if (event.key === '?' && /** @type {HTMLDialogElement | null} */ ($('#shortcuts'))?.open) {
    event.preventDefault();
    closeDialog('#shortcuts');
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    openPalette();
    return;
  }
  if (event.key === 'Escape') {
    if (modalOpen) return;
    if (isDrawerOpen()) { closeDrawer(); return; }
    if (typing) { clearFilter(); return; }
    return;
  }
  if (typing || modalOpen) return;
  const focusedRow = target.closest?.('#main [data-row][tabindex="0"]');
  if (focusedRow && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    focusedRow.click();
    return;
  }
  if (event.key >= '1' && event.key <= '8') {
    event.preventDefault();
    go(routeOrder[Number(event.key) - 1]);
    return;
  }
  if (event.key === '/') { event.preventDefault(); focusFilter(); return; }
  if (event.key === 'j') { event.preventDefault(); moveSelection(1); return; }
  if (event.key === 'k') { event.preventDefault(); moveSelection(-1); return; }
  if (event.key === 'Enter') { if (document.querySelector('#main .selected')) { event.preventDefault(); openSelected(); } return; }
  if (event.key.toLowerCase() === 'r') { event.preventDefault(); refreshCurrent(); return; }
  if (event.key === '?') { event.preventDefault(); openShortcuts(); }
});

$('#write-dialog')?.addEventListener('cancel', event => { if (state.writeBusy) event.preventDefault(); });
$('#refresh')?.addEventListener('click', () => void load(true));
$('#palette-open')?.addEventListener('click', openPalette);
$('#shortcuts-open')?.addEventListener('click', openShortcuts);
$('#shortcuts')?.addEventListener('close', () => $('#shortcuts-open')?.setAttribute('aria-expanded', 'false'));
$('#rail-toggle')?.addEventListener('click', toggleRail);
$('#rail-close')?.addEventListener('click', closeRail);
$('#rail-scrim')?.addEventListener('click', closeRail);
$('#drawer-close')?.addEventListener('click', closeDrawer);
$('#drawer')?.addEventListener('click', event => { if (event.target === $('#drawer')) closeDrawer(); });
$('#drawer')?.addEventListener('close', () => {
  state.drawerKind = undefined;
  state.drawerValue = undefined;
});
setRenderer(render);
setAfterWrite(async (action, result) => {
  if (action.startsWith('release-')) await releasesSaved(result);
  else if (action === 'deployment-approve') {
    refreshDeployments();
    render();
    void loadHealth();
  } else await load(true);
});
configurePalette({
  refreshAll: () => void load(true),
  failing: () => {
    const repo = getData()?.github?.prs?.find(/** @param {any} pr */ pr => pr.state === 'open')?.repo ?? getData()?.github?.repos?.[0]?.fullName;
    if (repo) showActions(repo);
    state.runFilter = 'failing';
    go('actions', { repo: repo ?? '', filter: 'failing' });
  }
});
bindPalette();
bindDrawer();
initFixView();
loadPreferences();
void initAiUi();
window.addEventListener('hashchange', () => {
  const url = route().params.get('url');
  if (!(state.drawerKind === 'pr' && url && url === state.drawerValue)) closeDrawer();
  render();
  closeRail();
  window.scrollTo(0, 0);
});
window.addEventListener('resize', updateLastUpdated);
window.setInterval(updateLastUpdated, 30_000);
void load();
