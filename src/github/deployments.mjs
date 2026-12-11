import { getClient } from './client.mjs';
import { session } from './config.mjs';
import { normalizeDeployment } from './normalizers.mjs';
import { reject } from './validation.mjs';

const deploymentFields = `id commitOid createdAt updatedAt state latestEnvironment originalEnvironment
  description task ref { name } creator { login }
  latestStatus { state description environmentUrl logUrl createdAt }`;
const deploymentOrder = 'orderBy:{field:CREATED_AT,direction:DESC}';

/** @param {string} repo @param {string | number} id */
export const pendingRoute = (repo, id) => 'repos/' + repo + '/actions/runs/' + id + '/pending_deployments';

/**
 * @template T, U
 * @param {T[]} items
 * @param {number} width
 * @param {(item: T) => Promise<U>} work
 * @returns {Promise<U[]>}
 */
async function mapBatches(items, width, work) {
  const result = [];
  for (let offset = 0; offset < items.length; offset += width) {
    result.push(...await Promise.all(items.slice(offset, offset + width).map(work)));
  }
  return result;
}

/**
 * @param {string[]} repos
 */
export async function deploymentOverview(repos) {
  if (!session.viewer) return { error: 'Connect GitHub CLI and refresh to load deployments.' };
  const client = getClient();
  /** @type {string[][]} */
  const chunks = [];
  for (let offset = 0; offset < repos.length; offset += 10) chunks.push(repos.slice(offset, offset + 10));
  const results = await mapBatches(chunks, 3, async names => {
    const fields = names.map((repo, index) => {
      const [namespace, name] = repo.split('/');
      return `r${index}:repository(owner:${JSON.stringify(namespace)},name:${JSON.stringify(name)}) {
        environments(first:50) { totalCount nodes { name latestCompletedDeployment { ${deploymentFields} } } }
        deployments(first:30,${deploymentOrder}) { totalCount nodes { ${deploymentFields} } }
      }`;
    });
    const response = await client.graphql('query {' + fields.join('\n') + '}').catch(() => null);
    return names.map((repo, index) => {
      const repository = response?.['r' + index];
      if (!repository) return { repo, unavailable: true, environments: [] };
      const environmentNodes = repository.environments?.nodes ?? [];
      const deploymentNodes = repository.deployments?.nodes ?? [];
      /** @type {Map<string, any[]>} */
      const groups = new Map();
      for (const environment of environmentNodes) groups.set(environment.name, []);
      const recent = deploymentNodes.map(normalizeDeployment);
      for (const deployment of recent) {
        if (!deployment.environment) continue;
        if (!groups.has(deployment.environment)) groups.set(deployment.environment, []);
        groups.get(deployment.environment)?.push(deployment);
      }
      for (const environment of environmentNodes) {
        if (!environment.latestCompletedDeployment) continue;
        const deployments = groups.get(environment.name);
        const latest = normalizeDeployment(environment.latestCompletedDeployment);
        if (!deployments || deployments.some(deployment => deployment.id === latest.id)) continue;
        deployments.push(latest);
      }
      return {
        repo,
        limited: (repository.environments?.totalCount ?? 0) > 50 || (repository.deployments?.totalCount ?? 0) > 30,
        environments: [...groups].map(([name, deployments]) => {
          deployments.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
          return {
            name,
            latest: deployments[0],
            successful: deployments.find(item => ['success', 'active'].includes(item.state))
          };
        })
      };
    });
  });
  return { repos: results.flat() };
}

const deploymentHistoryQuery = `query($owner:String!,$repo:String!,$environment:String!,$cursor:String) {
  repository(owner:$owner,name:$repo) {
    deployments(first:25,after:$cursor,environments:[$environment],${deploymentOrder}) {
      totalCount pageInfo { hasNextPage endCursor } nodes { ${deploymentFields} }
    }
  }
}`;

/**
 * @param {string} repo
 * @param {string} environment
 * @param {string | null} cursor
 */
export async function deploymentHistory(repo, environment, cursor) {
  if (!session.viewer) return { error: 'Connect GitHub CLI and refresh to load deployment history.' };
  const client = getClient();
  const [namespace, name] = repo.split('/');
  const data = await client.graphql(deploymentHistoryQuery, {
    owner: namespace,
    repo: name,
    environment,
    cursor: cursor || null
  });
  const history = data?.repository?.deployments;
  if (!history) reject('GitHub did not return history for that environment.', 404);
  return {
    deployments: (history.nodes ?? []).map(normalizeDeployment),
    total: history.totalCount,
    cursor: history.pageInfo?.hasNextPage ? history.pageInfo.endCursor : null
  };
}

/**
 * @param {string[]} repos
 */
export async function deploymentApprovals(repos) {
  if (!session.viewer) return { error: 'Connect GitHub CLI and refresh to load approval requests.' };
  const client = getClient();
  const results = await mapBatches(repos, 6, async repo => {
    try {
      const result = await client.rest('repos/' + repo + '/actions/runs?status=waiting&per_page=30');
      /** @type {(any | null)[]} */
      const pending = await mapBatches(result?.workflow_runs ?? [], 3, async run => {
        try {
          const environments = await client.rest(pendingRoute(repo, run.id));
          return (Array.isArray(environments) ? environments : []).map(entry => ({
            repo,
            run: run.id,
            title: run.display_title ?? run.name,
            attempt: run.run_attempt,
            sha: run.head_sha,
            branch: run.head_branch,
            url: run.html_url,
            id: entry.environment.id,
            environment: entry.environment.name,
            canApprove: entry.current_user_can_approve === true,
            waitMinutes: entry.wait_timer,
            waitStartedAt: entry.wait_timer_started_at
          }));
        } catch {
          return null;
        }
      });
      return {
        repo,
        limited: (result?.total_count ?? 0) > 30 || pending.includes(null),
        requests: pending.flat().filter(Boolean)
      };
    } catch {
      return { repo, limited: true, requests: [] };
    }
  });
  return {
    viewer: session.viewer,
    requests: results.flatMap(result => result.requests),
    incomplete: results.filter(result => result.limited).map(result => result.repo)
  };
}
