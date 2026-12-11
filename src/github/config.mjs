/** Optional override for the active GitHub account. */
export const owner = process.env.REPO_DEPOT_OWNER?.trim() || null;

/** Per-process session state shared by the domain fetchers. */
export const session = {
  /** @type {string | null} */
  viewer: null,
  /** @type {string | null} */
  snapshotOwner: null
};
