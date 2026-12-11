import { getClient } from './client.mjs';
import { session } from './config.mjs';
import { normalizeJob, normalizeRun, normalizeWorkflow } from './normalizers.mjs';
import { canPush } from './validation.mjs';

/**
 * @param {string} repo
 * @param {string | null} id
 */
export async function actionsInfo(repo, id) {
  if (!session.viewer) return { error: 'Connect GitHub CLI and refresh to load Actions.' };
  const client = getClient();
  const root = 'repos/' + repo;
  const repoData = await client.rest(root);
  if (id) {
    const [run, jobsPages] = await Promise.all([
      client.rest(root + '/actions/runs/' + id),
      client.paginate(root + '/actions/runs/' + id + '/jobs?per_page=100')
    ]);
    return {
      repo,
      viewer: session.viewer,
      canWrite: canPush(repoData),
      run: normalizeRun(run),
      jobs: jobsPages.flatMap(page => page.jobs ?? []).map(normalizeJob)
    };
  }
  const [workflows, runs] = await Promise.all([
    client.rest(root + '/actions/workflows?per_page=100'),
    client.rest(root + '/actions/runs?per_page=50')
  ]);
  return {
    repo,
    viewer: session.viewer,
    canWrite: canPush(repoData),
    workflows: (workflows?.workflows ?? []).map(normalizeWorkflow),
    runs: (runs?.workflow_runs ?? []).map(normalizeRun)
  };
}
