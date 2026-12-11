export const routes = {
  today: 'Today',
  repositories: 'Repositories',
  'pull-requests': 'Pull requests',
  actions: 'Actions',
  issues: 'Issues',
  releases: 'Releases',
  deployments: 'Deployments'
};

export const state = {
  /** @type {any} */
  data: undefined,
  /** @type {string | undefined} */
  bootError: undefined,
  repoFilter: '',
  repoScope: 'all',
  repoMode: 'grid',
  queue: 'open',
  prScope: 'open',
  prTab: 'Overview',
  /** @type {any} */
  selection: undefined,
  /** @type {string | undefined} */
  selectionURL: undefined,
  /** @type {any} */
  actionsState: undefined,
  /** @type {{ repo: string, run?: any } | undefined} */
  actionTarget: undefined,
  actionVersion: 0,
  workflowFilter: 'all',
  runFilter: 'all',
  /** @type {{ action: string, input: any } | undefined} */
  pendingWrite: undefined,
  writeBusy: false,
  generation: 0
};

/** @type {() => void} */
let renderer = () => {};
/** @type {Set<(event: string) => void>} */
const listeners = new Set();

/** @param {() => void} fn */
export function setRenderer(fn) {
  renderer = typeof fn === 'function' ? fn : () => {};
}

export function render() {
  renderer();
}

/** @param {(event: string) => void} listener */
export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** @param {string} event */
export function notify(event) {
  for (const listener of listeners) {
    try { listener(event); } catch { /* a listener must not break the UI */ }
  }
}

/** @returns {{ page: string, params: URLSearchParams }} */
export function route() {
  const [page, args] = location.hash.slice(1).split('?');
  return { page: Object.hasOwn(routes, page) ? page : 'today', params: new URLSearchParams(args) };
}

/**
 * @param {string} page
 * @param {Record<string, string>} [params]
 */
export function go(page, params = {}) {
  const query = new URLSearchParams(params).toString();
  const hash = '#' + page + (query ? '?' + query : '');
  if (location.hash === hash) render();
  else location.hash = hash;
}

/** @returns {any} */
export function getData() {
  return state.data;
}
