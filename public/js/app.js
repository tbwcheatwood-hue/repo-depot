import { api } from './api.js';
import {
  getData, go, route, routes, setRenderer, state
} from './state.js';
import { $, empty, item } from './utils.js';
import {
  openWrite, setAfterWrite, submitWrite
} from './dialogs.js';
import { drawActivity, renderToday } from './views/today.js';
import { renderRepoResults, renderRepositories } from './views/repositories.js';
import { openPR, renderInspector, renderPullRequests } from './views/pull-requests.js';
import { renderActions, renderRuns, showActions } from './views/actions.js';
import {
  issuesChange, issuesClick, issuesInput, refreshIssues, renderIssues
} from './views/issues.js';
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
  document.querySelectorAll('[data-page]').forEach(node => {
    if (/** @type {HTMLElement} */ (node).dataset.page === page) node.setAttribute('aria-current', 'page');
    else node.removeAttribute('aria-current');
  });
  if (!state.data) {
    main.innerHTML = empty(state.bootError ?? 'Connecting to your workspace…');
    return;
  }
  if (page === 'today') renderToday();
  if (page === 'repositories') renderRepositories(params);
  if (page === 'actions') renderActions(params);
  if (page === 'issues') renderIssues(params);
  if (page === 'releases') renderReleases(params);
  if (page === 'deployments') renderDeployments(params);
  if (page === 'pull-requests') renderPullRequests(params);
}

/** @param {boolean} [refresh] */
async function load(refresh = false) {
  const button = /** @type {HTMLButtonElement | null} */ ($('#refresh'));
  if (button) button.disabled = true;
  main.setAttribute('aria-busy', 'true');
  try {
    const result = await api('/api/dashboard', { method: refresh ? 'POST' : 'GET' });
    if (result.error) throw new Error(result.error);
    state.data = result;
    const account = $('#account-name');
    const count = $('#nav-count');
    if (account) account.textContent = result.github.owner;
    if (count) count.textContent = String(result.github.repos.length);
    const github = $('#github-connection');
    if (github) {
      github.textContent = 'GitHub · ' + result.github.source;
      github.classList.toggle('live', result.github.source === 'live');
    }
    if (refresh) {
      state.selectionURL = undefined;
      state.actionTarget = undefined;
      state.actionsState = undefined;
      refreshIssues();
      refreshReleases();
      refreshDeployments();
    }
    render();
    const announce = $('#announce');
    if (announce) announce.textContent = refresh ? 'Workspace refreshed.' : 'Workspace loaded.';
  } catch (error) {
    state.bootError = /** @type {Error} */ (error).message;
    if (!state.data) render();
    else {
      const announce = $('#announce');
      if (announce) announce.textContent = state.bootError;
    }
  } finally {
    if (button) button.disabled = false;
    main.setAttribute('aria-busy', 'false');
  }
}

function jump() {
  const dialog = /** @type {HTMLDialogElement | null} */ ($('#palette'));
  if (!dialog || dialog.open) return;
  const input = /** @type {HTMLInputElement | null} */ ($('#jump-input'));
  if (input) input.value = '';
  matches();
  dialog.showModal();
  input?.focus();
}

function matches() {
  const input = /** @type {HTMLInputElement | null} */ ($('#jump-input'));
  const container = $('#matches');
  if (!input || !container) return;
  const value = input.value.trim().toLowerCase();
  if (value.startsWith('https://')) {
    container.innerHTML = '<button class="primary">Inspect pull request</button>';
    return;
  }
  container.innerHTML = (getData()?.github?.repos ?? []).filter(/** @param {any} repo */ repo => repo.fullName.toLowerCase().includes(value)).slice(0, 7)
    .map(repo => item({ title: repo.name, meta: repo.fullName, icon: '▤', action: 'repo', value: repo.fullName })).join('');
}

setRenderer(render);
setAfterWrite(async (action, result) => {
  if (action.startsWith('release-')) await releasesSaved(result);
  else if (action === 'deployment-approve') {
    refreshDeployments();
    render();
  } else await load(true);
});

document.addEventListener('click', async event => {
  const button = /** @type {HTMLElement | null} */ (/** @type {Element} */ (event.target)).closest('[data-action]');
  if (!button) return;
  const { action, value } = (/** @type {HTMLElement} */ (button)).dataset;
  if (!action) return;
  issuesClick(action, value ?? '');
  releasesClick(action, value ?? '');
  deploymentsClick(action, value ?? '', (/** @type {HTMLElement} */ (button)).dataset.repo);
  if (action === 'jump') jump();
  if (action === 'page') go(value ?? 'today');
  if (action === 'pr') openPR(value);
  if (action === 'repo') {
    /** @type {HTMLDialogElement | null} */ ($('#palette'))?.close();
    go('repositories', { repo: value ?? '' });
    window.scrollTo(0, 0);
  }
  if (action === 'queue') {
    state.queue = value ?? 'open';
    render();
    /** @type {HTMLSelectElement | null} */ ($('#queue'))?.focus();
  }
  if (action === 'mode') {
    state.repoMode = value ?? 'grid';
    document.querySelectorAll('[data-action="mode"]').forEach(node => node.setAttribute('aria-pressed', String(node === button)));
    renderRepoResults();
  }
  if (action === 'tab') {
    state.prTab = value ?? 'Overview';
    renderInspector();
    /** @type {HTMLElement | null} */ ($('#inspector .active'))?.focus();
  }
  if (action === 'dismiss-notice') {
    const notice = $('#notice');
    if (notice) notice.hidden = true;
  }
  if (action === 'cancel-write' && !state.writeBusy) {
    /** @type {HTMLDialogElement | null} */ ($('#write-dialog'))?.close();
  }
  if (action === 'actions-repo') showActions(value ?? '');
  if (action === 'actions-run' && state.actionTarget) go('actions', { repo: state.actionTarget.repo, run: value ?? '' });
  if (['review', 'reply', 'merge', 'rerun'].includes(action)) openWrite(action, value ?? '', (/** @type {HTMLElement} */ (button)).dataset.repo);
});

document.addEventListener('change', event => {
  const target = /** @type {HTMLInputElement} */ (event.target);
  issuesChange(event);
  releasesChange(event);
  deploymentsChange(event);
  if (target?.id === 'queue') {
    state.queue = target.value;
    render();
    /** @type {HTMLSelectElement | null} */ ($('#queue'))?.focus();
  }
  if (target?.id === 'action-repo') showActions(target.value);
  if (target?.id === 'workflow-filter') {
    state.workflowFilter = target.value;
    renderRuns();
  }
  if (target?.id === 'run-filter') {
    state.runFilter = target.value;
    renderRuns();
  }
  if (target?.id === 'review-event') {
    const body = /** @type {HTMLTextAreaElement | null} */ ($('#write-body'));
    if (body) body.required = target.value !== 'APPROVE';
  }
  if (target?.id === 'repo-scope') {
    state.repoScope = target.value;
    renderRepoResults();
  }
  if (target?.id === 'pr-scope') {
    state.prScope = target.value;
    renderPullRequests(route().params);
    /** @type {HTMLSelectElement | null} */ ($('#pr-scope'))?.focus();
  }
});

document.addEventListener('input', event => {
  const target = /** @type {HTMLInputElement} */ (event.target);
  issuesInput(event);
  releasesInput(event);
  deploymentsInput(event);
  if (target?.id === 'repo-filter') {
    state.repoFilter = target.value;
    renderRepoResults();
  }
  if (target?.id === 'jump-input') matches();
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
  if (target?.id === 'jump-form') {
    event.preventDefault();
    const input = /** @type {HTMLInputElement | null} */ ($('#jump-input'));
    if (input && openPR(input.value)) /** @type {HTMLDialogElement | null} */ ($('#palette'))?.close();
    else /** @type {HTMLElement | null} */ ($('#matches [data-action="repo"]'))?.click();
  }
});

document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    jump();
  }
});

$('#write-dialog')?.addEventListener('cancel', event => { if (state.writeBusy) event.preventDefault(); });
$('#jump')?.addEventListener('click', jump);
$('#refresh')?.addEventListener('click', () => load(true));
window.addEventListener('hashchange', () => {
  render();
  window.scrollTo(0, 0);
});
window.addEventListener('resize', drawActivity);
void load();
