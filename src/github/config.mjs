/** Expected GitHub account. The GitHub CLI login must match it. */
export const owner = process.env.REPO_DEPOT_OWNER || 'tbwcheatwood-hue';

/** Per-process session state shared by the domain fetchers. */
export const session = {
  /** @type {string | null} */
  viewer: null
};
