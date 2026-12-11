import { getClient } from './client.mjs';
import { normalizeRepo } from './normalizers.mjs';

/**
 * List every repository visible to the viewer.
 * @param {import('./client.mjs').GitHubClient} [client]
 * @returns {Promise<import('../../types.mjs').NormalizedRepo[]>}
 */
export async function listRepos(client = getClient()) {
  const pages = await client.paginate('user/repos?affiliation=owner,collaborator,organization_member&per_page=100&sort=updated', { fresh: true });
  return pages.flat().map(normalizeRepo);
}
