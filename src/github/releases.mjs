import { getClient } from './client.mjs';
import { session } from './config.mjs';
import {
  normalizeComparisonCommit,
  normalizeComparisonFile,
  normalizeRelease
} from './normalizers.mjs';
import { canPush, reject, validTag } from './validation.mjs';

/**
 * Resolve an annotated tag to its commit SHA.
 * @param {string} root
 * @param {string} name
 * @returns {Promise<{ sha: string, type: string } | null>}
 */
export async function tagCommit(root, name) {
  const client = getClient();
  /** @type {any} */
  let object;
  try {
    const path = name.split('/').map(encodeURIComponent).join('/');
    object = (await client.rest(root + '/git/ref/tags/' + path)).object;
  } catch (error) {
    if (/** @type {any} */ (error).status === 404) return null;
    throw error;
  }
  for (let depth = 0; object?.type === 'tag' && depth < 8; depth += 1) {
    object = (await client.rest(root + '/git/tags/' + object.sha)).object;
  }
  if (object?.type !== 'commit') reject('The tag does not resolve to a commit.');
  return object;
}

/**
 * @param {string} repo
 */
export async function releasesInfo(repo) {
  if (!session.viewer) return { error: 'Connect GitHub CLI and refresh to load releases.' };
  const client = getClient();
  const root = 'repos/' + repo;
  const [repository, tagsPages, branchesPages, releases] = await Promise.all([
    client.rest(root),
    client.paginate(root + '/tags?per_page=100'),
    client.paginate(root + '/branches?per_page=100'),
    client.rest(root + '/releases?per_page=50')
  ]);
  return {
    repo,
    viewer: session.viewer,
    canWrite: canPush(repository),
    defaultBranch: repository.default_branch,
    tags: tagsPages.flat().map(tag => ({ name: tag.name, sha: tag.commit?.sha ?? null })),
    branches: branchesPages.flat().map(branch => ({ name: branch.name, sha: branch.commit?.sha ?? null })),
    releases: (releases ?? []).map(normalizeRelease)
  };
}

/**
 * @param {string} repo
 * @param {string | null} base
 * @param {string | null} head
 */
export async function compareTags(repo, base, head) {
  if (!session.viewer) return { error: 'Connect GitHub CLI and refresh to compare tags.' };
  if (!validTag(base) || !validTag(head) || base === head) reject('Choose two different Git tags.', 400);
  const client = getClient();
  const root = 'repos/' + repo;
  const [oldTag, newTag] = await Promise.all([tagCommit(root, base), tagCommit(root, head)]);
  if (!oldTag || !newTag) reject('One of the selected tags is no longer available.', 404);
  const comparison = await client.rest(root + '/compare/' + oldTag.sha + '...' + newTag.sha + '?per_page=100');
  return {
    base,
    head,
    oldSha: oldTag.sha,
    newSha: newTag.sha,
    status: comparison.status,
    ahead: comparison.ahead_by,
    behind: comparison.behind_by,
    total: comparison.total_commits,
    url: comparison.html_url,
    commits: (comparison.commits ?? []).map(normalizeComparisonCommit),
    files: (comparison.files ?? []).map(normalizeComparisonFile)
  };
}
