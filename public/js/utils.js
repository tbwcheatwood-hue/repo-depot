/** @param {string} selector @returns {any} */
export const $ = selector => document.querySelector(selector);

/** @param {string} selector @returns {any[]} */
export const $$ = selector => [...document.querySelectorAll(selector)];

/** Escape a value for HTML text and attribute contexts. */
export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[/** @type {'&' | '<' | '>' | '"' | "'"} */ (char)]);

/** @param {any} value */
export const fmt = value => typeof value === 'number' ? value.toLocaleString() : '—';

/**
 * Strip markup from untrusted text. The result is still escaped by callers.
 * @param {any} value
 */
export function plainText(value) {
  const raw = String(value ?? '');
  if (!/[<&]/.test(raw)) return raw;
  return new DOMParser().parseFromString(raw, 'text/html').body.textContent ?? '';
}

/**
 * Allow only credential-free HTTPS GitHub links in generated anchors.
 * @param {any} value
 * @returns {string | null}
 */
export function safeLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'github.com' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * @param {any} url
 * @param {any} text
 * @param {string} [className]
 */
export function link(url, text, className = 'text-link') {
  return safeLink(url)
    ? `<a class="${className}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)} ↗</a>`
    : '';
}

/**
 * @param {any} text
 * @param {string} [kind]
 */
export const tag = (text, kind = '') => `<span class="tag ${esc(kind)}">${esc(text)}</span>`;

/** @param {any} message */
export const empty = message => `<p class="empty">${esc(message)}</p>`;

/**
 * @param {string} message
 * @param {{ action?: string, value?: string, label?: string }} [options]
 */
export function emptyState(message, options = {}) {
  const button = options.action
    ? `<button type="button" data-action="${esc(options.action)}" data-value="${esc(options.value ?? '')}">${esc(options.label ?? 'Clear filters')}</button>`
    : '';
  return `<div class="empty-state"><strong>Nothing here</strong><span>${esc(message)}</span>${button}</div>`;
}

/**
 * @param {string} value
 * @param {string} heading
 * @param {string} selected
 */
export const option = (value, heading, selected) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(heading)}</option>`;

/**
 * @param {{ fullName: string }[]} repos
 * @param {string} selected
 * @param {boolean} [all]
 */
export function repoOptions(repos, selected, all = false) {
  return (all ? option('', 'All repositories', selected) : '') +
    repos.map(repo => option(repo.fullName, repo.fullName, selected)).join('');
}

/** @param {any} value */
export const dataDate = value => value
  ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  : 'Unavailable';

/** @param {any} value */
export function absoluteTime(value) {
  if (!value) return 'Unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleString(undefined, {
    dateStyle: 'medium', timeStyle: 'medium'
  });
}

/** @param {any} value */
export function relativeTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  const abs = Math.abs(seconds);
  /** @type {[Intl.RelativeTimeFormatUnit, number]} */
  const unit = abs < 60 ? ['second', 1] : abs < 3600 ? ['minute', 60] : abs < 86_400 ? ['hour', 3600] : abs < 2_592_000 ? ['day', 86_400] : ['month', 2_592_000];
  const valueInUnits = Math.round(seconds / unit[1]);
  try {
    return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(valueInUnits, /** @type {Intl.RelativeTimeFormatUnit} */ (unit[0]));
  } catch {
    return dataDate(value);
  }
}

/** @param {any} start @param {any} end */
export function duration(start, end) {
  if (!start || !end) return '—';
  const seconds = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return seconds + 's';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + 'm ' + (seconds % 60) + 's';
  return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
}

/** @param {any} value @param {number} [staleDays] @param {number} [oldDays] */
export function ageClass(value, staleDays = 7, oldDays = 30) {
  if (!value) return '';
  const days = (Date.now() - new Date(value).getTime()) / 86_400_000;
  if (!Number.isFinite(days)) return '';
  return days >= oldDays ? 'old' : days >= staleDays ? 'stale' : '';
}

/** @param {any} pr */
export const prName = pr => pr.repo?.split('/').at(-1) ?? '';

/** @param {any} value */
export function statusClass(value) {
  const status = String(value ?? 'unknown').toLowerCase().replaceAll(' ', '_');
  if (['success', 'active', 'open', 'passing', 'completed'].includes(status)) return 'success';
  if (['failure', 'failed', 'error', 'timed_out', 'cancelled', 'action_required', 'closed'].includes(status)) return 'failure';
  if (['in_progress', 'queued', 'waiting', 'pending', 'requested', 'stale'].includes(status)) return 'in_progress';
  return '';
}

/**
 * @param {any} value
 * @param {string} [label]
 */
export function statusPill(value, label = undefined) {
  const text = label ?? String(value ?? 'unknown').replaceAll('_', ' ');
  return `<span class="status-pill ${statusClass(value)}">${esc(text)}</span>`;
}

/** @param {string[]} labels */
export function labelChips(labels = []) {
  return labels.slice(0, 5).map(label => `<span class="label-chip">${esc(label)}</span>`).join('');
}

/** @param {number} [count] */
export function skeletonRows(count = 6) {
  return `<div class="panel"><div class="data-list">${Array.from({ length: count }, () =>
    '<div class="skeleton-row"><span class="skeleton skeleton-icon"></span><span><span class="skeleton line"></span><span class="skeleton line short"></span></span><span class="skeleton line tiny"></span></div>'
  ).join('')}</div></div>`;
}

export function skeletonToday() {
  return `<div class="view"><div class="skeleton-kpis">${Array.from({ length: 5 }, () => '<div class="skeleton"></div>').join('')}</div><div class="columns"><div class="skeleton skeleton-panel"></div><div class="skeleton skeleton-panel"></div></div></div>`;
}

/**
 * @param {any} title
 * @param {any} value
 * @param {any} detail
 * @param {any} icon
 * @param {string} action
 * @param {any} key
 */
export function tile(title, value, detail, icon, action, key) {
  return `<button type="button" class="tile" data-action="${esc(action)}" data-value="${esc(key)}"><span class="tile-head"><span>${esc(title)}</span><span aria-hidden="true">${esc(icon)}</span></span><strong>${esc(fmt(value))}</strong><small>${esc(detail)}</small></button>`;
}

/**
 * @param {any} title
 * @param {any} description
 * @param {string} [actions]
 */
export function header(title, description, actions = '') {
  return `<div class="page-head"><div><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${actions}</div>`;
}

/** @param {any} hub */
export function sourceBanner(hub) {
  if (hub.source === 'snapshot') {
    return `<p class="banner">GitHub snapshot from ${esc(dataDate(hub.capturedAt))}. Writes and Actions browsing require a live GitHub connection.</p>`;
  }
  if (hub.source === 'offline') return `<p class="banner">${esc(hub.setup ?? 'GitHub data unavailable. Connect GitHub CLI and refresh the workspace.')}</p>`;
  return '';
}

/** @param {any} text */
export function patch(text) {
  return `<pre class="diff">${String(text ?? '').split('\n').map(line => `<b class="${line.startsWith('+') ? 'plus' : line.startsWith('-') ? 'minus' : line.startsWith('@@') ? 'hunk' : ''}">${esc(line) || ' '}</b>`).join('')}</pre>`;
}

/** @param {any} run */
export const runStatus = run => run?.conclusion || run?.status || 'unknown';

/** @param {any} status */
export function outcomeTag(status) {
  return statusPill(status);
}

/**
 * @param {any} repo
 * @param {any} run
 * @param {boolean} canWrite
 */
export function rerunButton(repo, run, canWrite) {
  return canWrite && run?.canRerun
    ? `<button type="button" data-action="rerun" data-repo="${esc(repo)}" data-value="${esc(run.id)}">Rerun failed jobs</button>`
    : '';
}

/**
 * @param {string} value
 * @param {string} [label]
 */
export const copyButton = (value, label = 'Copy') =>
  `<button type="button" class="copy-button" data-copy="${esc(value)}" title="Copy ${esc(label)}">${esc(label)}</button>`;

/** @param {any} value */
export function hostRepo(value) {
  return String(value ?? '').split('/').filter(Boolean).at(-1) ?? String(value ?? '');
}

/** @param {any} value */
export function repoInitial(value) {
  return hostRepo(value).slice(0, 1).toUpperCase() || '•';
}
