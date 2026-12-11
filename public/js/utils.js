/** @param {string} selector @returns {any} */
export const $ = selector => document.querySelector(selector);

/** Escape a value for HTML text and attribute contexts. */
export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[/** @type {'&' | '<' | '>' | '"' | "'"} */ (char)]);

/** @param {any} value */
export const fmt = value => typeof value === 'number' ? value.toLocaleString() : '—';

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
 */
export function link(url, text) {
  return safeLink(url)
    ? `<a class="text-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)} ↗</a>`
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

/** @param {any} pr */
export const prName = pr => pr.repo?.split('/').at(-1) ?? '';

/**
 * @param {{ title: any, meta: any, icon?: string, badge?: any, warn?: boolean, action: string, value: any, selected?: boolean }} options
 */
export function item({ title, meta, icon = '⑂', badge, warn, action, value, selected }) {
  return `<button type="button" class="item${selected ? ' selected' : ''}" data-action="${esc(action)}" data-value="${esc(value)}">
    <span class="symbol${warn ? ' warn' : ''}" aria-hidden="true">${esc(icon)}</span>
    <span><strong>${esc(title)}</strong><small class="muted">${esc(meta)}</small></span>
    <span>${badge ? tag(badge, warn ? 'warn' : '') : '›'}</span></button>`;
}

/**
 * @param {any} pr
 * @param {string[]} [failures]
 * @param {any} [preferred]
 */
export function prItem(pr, failures = [], preferred = undefined) {
  const bad = failures.includes(pr.url);
  return item({
    title: pr.title,
    meta: prName(pr) + ' #' + pr.number + (pr.author ? ' · ' + pr.author : ''),
    badge: bad ? 'CI failure' : pr.draft ? 'Draft' : pr.state === 'closed' ? 'Closed' : '',
    warn: bad,
    action: 'pr',
    value: pr.url,
    selected: preferred === pr.url
  });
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
  return `<div class="page-head"><div><h1>${esc(title)}</h1><p class="muted">${esc(description)}</p></div>${actions}</div>`;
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
  const value = String(status ?? 'unknown').replaceAll('_', ' ');
  return tag(value, /fail|error|timed_out|action_required|cancelled/.test(value) ? 'warn' : value === 'success' ? 'good' : '');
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
