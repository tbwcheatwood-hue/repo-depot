import { getClient } from './client.mjs';
import { session } from './config.mjs';
import { normalizeIssue } from './normalizers.mjs';

/**
 * @param {{ repo?: string | null, state: 'open' | 'closed' | 'all', page: number, catalog: string[] }} input
 */
export async function issuesInfo({ repo, state, page, catalog }) {
  if (!session.viewer) return { error: 'Connect GitHub CLI and refresh to load issues.' };
  const client = getClient();
  const route = repo ? 'repos/' + repo + '/issues?' : 'issues?filter=all&';
  const batch = await client.rest(route + 'state=' + state + '&sort=updated&direction=desc&per_page=100&page=' + page);
  const known = new Set((catalog ?? []).map(name => name.toLowerCase()));
  const issues = (batch ?? [])
    .filter(item => !item.pull_request)
    .map(normalizeIssue)
    .filter(item => known.has(item.repo.toLowerCase()));
  return { issues, more: (batch ?? []).length === 100, page };
}
