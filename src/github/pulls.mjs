import { getClient } from './client.mjs';
import { session } from './config.mjs';
import { loadSnapshot } from './snapshot.mjs';
import {
  normalizeCheckRun,
  normalizePullRequest,
  normalizeReviewSubmission,
  normalizeReviewThread,
  normalizeRun,
  normalizeStatus
} from './normalizers.mjs';
import { allowsMerge, canPush } from './validation.mjs';

const reviewQuery = `query($owner:String!, $repo:String!, $number:Int!, $endCursor:String) {
 repository(owner:$owner,name:$repo) { pullRequest(number:$number) {
  reviewDecision mergeStateStatus
  reviewThreads(first:50,after:$endCursor) {
   pageInfo { hasNextPage endCursor }
   nodes { id path line isResolved isOutdated viewerCanReply comments(first:10) { totalCount nodes { body url author { login } } } }
  }
 } }
}`;

/** @template T @param {Promise<T>} promise @returns {Promise<T | undefined>} */
const optional = promise => promise.catch(() => undefined);

/**
 * @param {import('./client.mjs').GitHubClient} client
 * @param {{ repo: string, number: number | null }} pr
 */
async function fetchReviews(client, pr) {
  const [namespace, name] = pr.repo.split('/');
  /** @type {any[]} */
  const threads = [];
  /** @type {any} */
  let pull;
  let cursor = '';
  for (let page = 0; page < 10; page += 1) {
    const result = await client.graphql(reviewQuery, {
      owner: namespace,
      repo: name,
      number: pr.number,
      endCursor: cursor || null
    });
    const current = result?.repository?.pullRequest;
    pull ??= current;
    const connection = current?.reviewThreads;
    threads.push(...(connection?.nodes ?? []));
    if (!connection?.pageInfo?.hasNextPage || !connection?.pageInfo?.endCursor) break;
    cursor = connection.pageInfo.endCursor;
  }
  return { pull, threads };
}

/**
 * Inspect one pull request, falling back to the saved snapshot when GitHub is
 * unavailable. This preserves the original partial-detail behaviour.
 * @param {{ repo: string, number: number, url: string }} pr
 */
export async function inspect(pr) {
  const client = getClient();
  const cached = await loadSnapshot();
  const snapshotDetail = cached?.details?.[pr.url.toLowerCase()];
  const snapshotRow = (cached?.prs ?? []).find(/** @param {{ url?: string }} item */ item => item.url?.toLowerCase() === pr.url.toLowerCase());

  if (session.viewer) {
    try {
      const route = 'repos/' + pr.repo + '/pulls/' + pr.number;
      const data = await client.rest(route);
      const sha = data?.head?.sha;
      const repository = await optional(client.rest('repos/' + pr.repo));
      const [filesPages, checksPages, statusPages, reviews, submissionsPages, actions] = await Promise.all([
        optional(client.paginate(route + '/files?per_page=100')),
        sha ? optional(client.paginate('repos/' + pr.repo + '/commits/' + sha + '/check-runs?per_page=100')) : undefined,
        sha ? optional(client.paginate('repos/' + pr.repo + '/commits/' + sha + '/statuses?per_page=100')) : undefined,
        optional(fetchReviews(client, pr)),
        optional(client.paginate(route + '/reviews?per_page=100')),
        sha ? optional(client.rest('repos/' + pr.repo + '/actions/runs?per_page=50&head_sha=' + sha)) : undefined
      ]);

      const repositoryId = data?.base?.repo?.id;
      const runs = (actions?.workflow_runs ?? []).filter(run =>
        run.pull_requests?.some(item => item.number === pr.number && item.base?.repo?.id === repositoryId) ||
        (run.event === 'pull_request' && run.head_branch === data?.head?.ref && data?.head?.repo && run.head_repository?.id === data.head.repo.id)
      );

      return {
        ...normalizePullRequest(data),
        source: 'live',
        sha,
        base: data?.base?.ref ?? null,
        head: data?.head?.ref ?? null,
        merged: data?.merged === true,
        mergeable: data?.mergeable,
        reviewDecision: reviews?.pull?.reviewDecision,
        viewer: session.viewer,
        canWrite: canPush(repository),
        mergeMethods: ['merge', 'squash', 'rebase'].filter(method => allowsMerge(repository, method)),
        submissions: submissionsPages?.flat()
          .map(normalizeReviewSubmission)
          .filter(review => review.state !== 'PENDING'),
        runs: runs.map(normalizeRun),
        mergeState: reviews?.pull?.mergeStateStatus,
        body: data?.body ?? null,
        additions: data?.additions,
        deletions: data?.deletions,
        changedFiles: data?.changed_files,
        files: filesPages?.flat().map(file => ({
          path: file.filename,
          additions: file.additions,
          deletions: file.deletions,
          patch: file.patch?.slice(0, 24_000)
        })),
        checks: checksPages?.flatMap(page => page.check_runs ?? []).map(normalizeCheckRun),
        statuses: statusPages?.flat().map(normalizeStatus),
        threads: reviews ? reviews.threads.map(normalizeReviewThread) : undefined
      };
    } catch {
      return { ...pr, error: 'GitHub could not load this pull request with the active account.' };
    }
  }

  return snapshotDetail
    ? { ...snapshotDetail, source: 'snapshot' }
    : snapshotRow
      ? { ...snapshotRow, source: 'snapshot', partial: true }
      : { ...pr, error: 'This pull request is outside the saved snapshot. Connect GitHub CLI and refresh to inspect it.' };
}
