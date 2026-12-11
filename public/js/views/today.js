import { api } from '../api.js';
import { getData, state } from '../state.js';
import { mountDailyBrief } from '../ai-ui.js';
import {
  $, absoluteTime, ageClass, emptyState, esc, labelChips, relativeTime, skeletonRows,
  sourceBanner, statusPill, tag
} from '../utils.js';

const main = $('#main');

/** @type {{ key?: string, loading: boolean, releases: any[], deployments: any[], error: string }} */
let shipped = { loading: false, releases: [], deployments: [], error: '' };

const STALE_MS = 7 * 86_400_000;
const openPRs = () => (getData()?.github?.prs ?? []).filter(/** @param {any} pr */ pr => pr.state === 'open');

function attentionReasons(pr) {
  const hub = getData()?.github;
  /** @type {string[]} */
  const reasons = [];
  if ((hub?.failures ?? []).includes(pr.url)) reasons.push('CI failure');
  if ((hub?.reviewRequests ?? []).includes(pr.url)) reasons.push('Review requested');
  if (pr.updatedAt && Date.now() - new Date(pr.updatedAt).getTime() > STALE_MS) reasons.push('Stale');
  return reasons;
}

function matches(pr) {
  const search = (state.prFilter ?? '').trim().toLowerCase();
  if (!search) return true;
  return [pr.title, pr.repo, pr.author, '#' + pr.number].filter(Boolean).join(' ').toLowerCase().includes(search);
}

function attentionRows() {
  return openPRs().filter(matches).filter(pr => {
    const reasons = attentionReasons(pr);
    if (state.queue === 'failing') return reasons.includes('CI failure');
    if (state.queue === 'review') return reasons.includes('Review requested');
    if (state.queue === 'stale') return reasons.includes('Stale');
    return reasons.length > 0;
  });
}

/** @param {any} pr @param {string[]} [reasons] */
function prRow(pr, reasons = attentionReasons(pr)) {
  const hub = getData()?.github;
  const failing = (hub?.failures ?? []).includes(pr.url);
  return `<button type="button" class="data-row" data-row data-drawer="pr" data-id="${esc(pr.url)}">
    <span class="row-icon ${failing ? 'hot' : ''}" aria-hidden="true">${failing ? '×' : '⑂'}</span>
    <span class="row-main">
      <span class="row-title"><strong>${esc(pr.title)}</strong><span class="number">#${esc(pr.number)}</span></span>
      <span class="row-meta">${esc(pr.repo)}${pr.author ? ' · ' + esc(pr.author) : ''}${pr.draft ? ' · ' + tag('draft', 'draft') : ''}${pr.labels?.length ? ' · ' + labelChips(pr.labels) : ''}</span>
    </span>
    <span class="row-side">${reasons.map(reason => statusPill(reason === 'CI failure' ? 'failure' : reason === 'Stale' ? 'warning' : 'in_progress', reason)).join('')}<span class="age ${ageClass(pr.updatedAt)}" title="${esc(absoluteTime(pr.updatedAt))}">${esc(relativeTime(pr.updatedAt))}</span></span>
  </button>`;
}

export function renderToday() {
  const data = getData();
  const hub = data.github;
  const prs = openPRs();
  const failures = hub.failures ?? [];
  const review = hub.reviewRequests ?? [];
  const stale = prs.filter(/** @param {any} pr */ pr => pr.updatedAt && Date.now() - new Date(pr.updatedAt).getTime() > STALE_MS);
  const issues = hub.issues ?? [];
  const attention = attentionRows();
  const active = prs.filter(matches).sort((a, b) => new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime());
  const date = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date());

  main.innerHTML = `<div class="view">
    <div class="section-head"><div><span class="eyebrow">${esc(date)}</span><h2 class="today-heading">Needs your attention first</h2></div><button type="button" class="ghost" data-action="refresh-current">Refresh</button></div>
    ${sourceBanner(hub)}
    <div id="ai-daily-brief" class="spacer"></div>
    <div class="kpi-grid">
      <button type="button" class="kpi" data-action="page" data-value="pull-requests"><span>Open pull requests</span><strong>${prs.length}</strong><small>${review.length} review requests</small></button>
      <button type="button" class="kpi ${failures.length ? 'hot' : ''}" data-action="today-filter" data-value="failing"><span>Check failures</span><strong>${failures.length}</strong><small>${hub.checksSampled ?? 0} PRs sampled</small></button>
      <button type="button" class="kpi ${stale.length ? 'warn' : ''}" data-action="today-filter" data-value="stale"><span>Stale pull requests</span><strong>${stale.length}</strong><small>No update for 7 days</small></button>
      <button type="button" class="kpi" data-action="page" data-value="issues"><span>${hub.source === 'live' ? 'Assigned issues' : 'Recent issues'}</span><strong>${issues.length}</strong><small>Open the Issues view</small></button>
      <button type="button" class="kpi" data-action="page" data-value="repositories"><span>Repositories</span><strong>${hub.repos.length}</strong><small>Connected catalog</small></button>
    </div>
    <div class="filter-bar">
      <label class="sr-only" for="today-search">Search attention queue</label>
      <input id="today-search" class="grow" data-filter-input placeholder="Filter pull requests" value="${esc(state.prFilter ?? '')}" autocomplete="off">
      <div class="chip-row" role="group" aria-label="Attention filter">
        ${[['all', 'All attention'], ['failing', 'Failures'], ['review', 'Review'], ['stale', 'Stale']].map(([key, text]) => `<button type="button" class="chip" data-action="today-filter" data-value="${key}" aria-pressed="${state.queue === key}">${esc(text)}</button>`).join('')}
      </div>
      <button type="button" class="ghost" data-action="today-clear">Clear</button>
    </div>
    <div class="columns">
      <section class="panel"><div class="panel-head"><h2>Needs attention</h2><span class="muted">${attention.length}</span></div>
        <div class="pr-list">${attention.map(pr => prRow(pr)).join('') || emptyState('No pull requests match this attention filter.', { action: 'today-clear', label: 'Clear filter' })}</div>
      </section>
      <section class="panel"><div class="panel-head"><h2>Active work</h2><span class="muted">${active.length > 12 ? '12 of ' + active.length + ' open' : active.length + ' open'}</span></div>
        <div class="pr-list">${active.slice(0, 12).map(pr => prRow(pr)).join('') || emptyState('No open pull requests in the loaded set.')}</div>
      </section>
    </div>
    <section class="panel spacer"><div class="panel-head"><h2>Recent shipped</h2><span class="muted">Releases and deployments</span></div><div id="today-shipped">${shipped.loading || !shipped.key ? skeletonRows(3) : ''}</div></section>
  </div>`;
  mountDailyBrief($('#ai-daily-brief'));
  void loadShipped();
  renderShipped();
}

function renderShipped() {
  const node = $('#today-shipped');
  if (!node) return;
  if (shipped.loading) {
    node.innerHTML = skeletonRows(3);
    return;
  }
  if (!shipped.releases.length && !shipped.deployments.length) {
    node.innerHTML = emptyState(shipped.error || 'No recent releases or deployments in the loaded data.');
    return;
  }
  node.innerHTML = `<div class="data-list">
    ${shipped.releases.map(release => `<button type="button" class="data-row" data-row data-drawer="release" data-id="${esc(release.id)}" data-repo="${esc(release.repo)}">
      <span class="row-icon" aria-hidden="true">◇</span><span class="row-main"><span class="row-title"><strong>${esc(release.name || release.tag)}</strong>${release.draft ? tag('draft', 'warn') : ''}</span><span class="row-meta">${esc(release.repo)} · ${esc(release.tag)}</span></span>
      <span class="row-side"><span class="age" title="${esc(absoluteTime(release.publishedAt ?? release.createdAt))}">${esc(relativeTime(release.publishedAt ?? release.createdAt))}</span></span></button>`).join('')}
    ${shipped.deployments.map(row => `<button type="button" class="data-row" data-row data-drawer="deployment" data-id="${esc(row.environment)}" data-repo="${esc(row.repo)}">
      <span class="row-icon" aria-hidden="true">⬡</span><span class="row-main"><span class="row-title"><strong>${esc(row.environment)}</strong></span><span class="row-meta">${esc(row.repo)}${row.latest?.sha ? ' · ' + esc(row.latest.sha.slice(0, 8)) : ''}</span></span>
      <span class="row-side">${row.latest ? statusPill(row.latest.state) : tag('no deployment')}<span class="age" title="${esc(absoluteTime(row.latest?.updatedAt))}">${esc(relativeTime(row.latest?.updatedAt))}</span></span></button>`).join('')}
  </div>`;
}

async function loadShipped() {
  const data = getData();
  const key = data?.github?.capturedAt ?? 'live';
  if (shipped.loading || shipped.key === key) return;
  shipped = { key, loading: true, releases: [], deployments: [], error: '' };
  const topRepo = openPRs().slice().sort((a, b) => new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime())[0]?.repo
    ?? data?.github?.repos?.[0]?.fullName;
  const [deployments, releases] = await Promise.all([
    api('/api/deployments').catch(() => ({ error: 'Deployments unavailable.' })),
    topRepo ? api('/api/releases?' + new URLSearchParams({ repo: topRepo })).catch(() => ({ error: 'Releases unavailable.' })) : Promise.resolve({ releases: [] })
  ]);
  if (shipped.key !== key) return;
  shipped.loading = false;
  if (deployments.error && releases.error) shipped.error = 'Recent releases and deployments could not be loaded.';
  const envs = (deployments.repos ?? []).flatMap(/** @param {any} repo */ repo => (repo.environments ?? []).map(/** @param {any} environment */ environment => ({
    repo: repo.repo, environment: environment.name, latest: environment.latest
  }))).filter(/** @param {any} row */ row => row.latest);
  shipped.deployments = envs.sort((a, b) => new Date(b.latest?.updatedAt ?? 0).getTime() - new Date(a.latest?.updatedAt ?? 0).getTime()).slice(0, 4);
  shipped.releases = (releases.releases ?? []).filter(/** @param {any} release */ release => !release.draft)
    .sort((a, b) => new Date(b.publishedAt ?? b.createdAt ?? 0).getTime() - new Date(a.publishedAt ?? a.createdAt ?? 0).getTime())
    .slice(0, 3).map(/** @param {any} release */ release => ({ ...release, repo: topRepo }));
  renderShipped();
}

/** @param {string} action @param {string} value */
export function todayClick(action, value) {
  if (action === 'today-filter') {
    state.queue = value || 'all';
    renderToday();
  }
  if (action === 'today-clear') {
    state.queue = 'all';
    state.prFilter = '';
    renderToday();
  }
}

/** @param {Event} event */
export function todayInput(event) {
  const target = /** @type {HTMLInputElement} */ (event.target);
  if (target?.id === 'today-search') {
    state.prFilter = target.value;
    renderToday();
    $('#today-search')?.focus();
  }
}

export function refreshToday() {
  shipped = { loading: false, releases: [], deployments: [], error: '' };
}
