export const routes = {
  today: 'Today',
  repositories: 'Repositories',
  'pull-requests': 'Pull requests',
  issues: 'Issues',
  actions: 'Actions',
  releases: 'Releases',
  deployments: 'Deployments',
  fix: 'Fix'
};

export const routeOrder = ['today', 'repositories', 'pull-requests', 'issues', 'actions', 'releases', 'deployments', 'fix'];

export const state = {
  /** @type {any} */
  data: undefined,
  /** @type {string | undefined} */
  bootError: undefined,
  /** @type {{ theme: string, density: string }} */
  ui: { theme: 'copper', density: 'comfortable' },
  /** @type {number | undefined} */
  lastUpdated: undefined,
  /** @type {any} */
  rateLimit: undefined,
  repoFilter: '',
  repoScope: 'all',
  repoMode: 'grid',
  repoSort: 'recent',
  queue: 'all',
  prScope: 'open',
  prSort: 'recent',
  prFilter: '',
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
  actionFilter: '',
  actionSort: 'recent',
  /** @type {{ action: string, input: any } | undefined} */
  pendingWrite: undefined,
  writeBusy: false,
  generation: 0,
  /** @type {string | undefined} */
  drawerKind: undefined,
  /** @type {string | undefined} */
  drawerValue: undefined,
  /** @type {any} */
  fixContext: undefined,
  /** @type {{ status?: any, loading?: boolean }} */
  ai: { status: undefined, loading: false }
};

/** @type {() => void} */
let renderer = () => {};

/** @param {() => void} fn */
export function setRenderer(fn) {
  renderer = typeof fn === 'function' ? fn : () => {};
}

export function render() {
  renderer();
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
