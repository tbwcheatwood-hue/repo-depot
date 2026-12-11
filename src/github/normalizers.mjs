import { createHash } from 'node:crypto';
import { rerunnable } from './validation.mjs';

/** @typedef {import('../../types.mjs').RawRepo} RawRepo */
/** @typedef {import('../../types.mjs').RawPullRequest} RawPullRequest */
/** @typedef {import('../../types.mjs').RawIssue} RawIssue */
/** @typedef {import('../../types.mjs').RawRun} RawRun */
/** @typedef {import('../../types.mjs').RawJob} RawJob */
/** @typedef {import('../../types.mjs').RawCheckRun} RawCheckRun */
/** @typedef {import('../../types.mjs').RawStatus} RawStatus */
/** @typedef {import('../../types.mjs').RawRelease} RawRelease */
/** @typedef {import('../../types.mjs').RawDeploymentNode} RawDeploymentNode */
/** @typedef {import('../../types.mjs').RawReviewThread} RawReviewThread */
/** @typedef {import('../../types.mjs').RawReviewSubmission} RawReviewSubmission */
/** @typedef {import('../../types.mjs').RawComparisonCommit} RawComparisonCommit */
/** @typedef {import('../../types.mjs').RawComparisonFile} RawComparisonFile */

/**
 * Derive an `owner/name` slug from a GitHub HTML URL.
 * @param {any} value
 * @returns {string}
 */
export function repoFromUrl(value) {
  const match = String(value ?? '').match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\/|$)/i);
  return match ? match[1] : '';
}

/**
 * @param {RawRepo} [raw]
 * @returns {{ id: number | null, name: string, fullName: string, url: string | null, description: string | null, visibility: string | null, archived: boolean, branch: string | null, language: string | null, pushedAt: string | null, openIssues: number | null }}
 */
export function normalizeRepo(raw = {}) {
  const fullName = String(raw.full_name ?? raw.fullName ?? '');
  const [ownerPart, namePart] = fullName.split('/');
  return {
    id: raw.id ?? null,
    name: String(raw.name ?? namePart ?? ''),
    fullName,
    url: raw.html_url ?? raw.url ?? null,
    description: raw.description ?? null,
    visibility: raw.visibility ?? (raw.private === true ? 'private' : raw.private === false ? 'public' : null),
    archived: raw.archived === true,
    branch: raw.default_branch ?? raw.branch ?? null,
    language: raw.language ?? null,
    pushedAt: raw.pushed_at ?? null,
    openIssues: Number.isFinite(raw.open_issues_count) ? Number(raw.open_issues_count) : null
  };
}

/**
 * @param {RawPullRequest} [raw]
 * @returns {{ url: string | null, title: string, number: number | null, repo: string, state: string, draft: boolean, author: string | null, updatedAt: string | null, labels: string[] }}
 */
export function normalizePullRequest(raw = {}) {
  return {
    url: raw.html_url ?? raw.url ?? null,
    title: String(raw.title ?? ''),
    number: raw.number ?? null,
    repo: repoFromUrl(raw.html_url ?? raw.url) || String(raw.repo ?? ''),
    state: raw.state ?? 'unknown',
    draft: raw.draft === true,
    author: raw.user?.login ?? raw.author ?? null,
    updatedAt: raw.updated_at ?? raw.updatedAt ?? null,
    labels: Array.isArray(raw.labels)
      ? raw.labels.map(/** @param {any} label */ label => typeof label === 'string' ? label : label?.name).filter(Boolean)
      : []
  };
}

/**
 * @param {RawIssue} [raw]
 * @returns {{ url: string | null, title: string, number: number | null, repo: string, state: string, author: string | null, updatedAt: string | null, comments: number, reason: string | null, assignees: string[], labels: string[], milestone: string | null }}
 */
export function normalizeIssue(raw = {}) {
  const row = normalizePullRequest(raw);
  return {
    url: row.url,
    title: row.title,
    number: row.number,
    repo: row.repo,
    state: row.state,
    author: row.author,
    updatedAt: row.updatedAt,
    comments: Number(raw.comments ?? 0),
    reason: raw.state_reason ?? null,
    assignees: Array.isArray(raw.assignees)
      ? raw.assignees.map(/** @param {any} user */ user => typeof user === 'string' ? user : user?.login).filter(Boolean)
      : [],
    labels: Array.isArray(raw.labels)
      ? raw.labels.map(/** @param {any} label */ label => typeof label === 'string' ? label : label?.name).filter(Boolean)
      : [],
    milestone: raw.milestone?.title ?? null
  };
}

/**
 * @param {RawRun} [raw]
 * @returns {{ id: number | null, name: string, workflow: number | null, title: string, status: string | null, conclusion: string | null, html_url: string | null, branch: string | null, sha: string | null, attempt: number | null, updatedAt: string | null, startedAt: string | null, event: string | null, canRerun: boolean }}
 */
export function normalizeRun(raw = {}) {
  const status = raw.status ?? null;
  const conclusion = raw.conclusion ?? null;
  return {
    id: raw.id ?? null,
    name: raw.name ?? String(raw.display_title ?? ''),
    workflow: raw.workflow_id ?? null,
    title: raw.display_title ?? raw.title ?? '',
    status,
    conclusion,
    html_url: raw.html_url ?? null,
    branch: raw.head_branch ?? raw.branch ?? null,
    sha: raw.head_sha ?? raw.sha ?? null,
    attempt: raw.run_attempt ?? raw.attempt ?? null,
    updatedAt: raw.updated_at ?? raw.updatedAt ?? null,
    startedAt: raw.run_started_at ?? null,
    event: raw.event ?? null,
    canRerun: status === 'completed' && rerunnable.has(String(conclusion))
  };
}

/**
 * @param {any} raw
 * @returns {{ id: number | null, name: string, state: string, url: string | null }}
 */
export function normalizeWorkflow(raw = {}) {
  return { id: raw.id ?? null, name: raw.name ?? '', state: raw.state ?? 'unknown', url: raw.html_url ?? null };
}

/**
 * @param {RawJob} [raw]
 * @returns {{ id: number | null, name: string, status: string | null, conclusion: string | null, url: string | null, steps: { name: string, status: string | null, conclusion: string | null }[] }}
 */
export function normalizeJob(raw = {}) {
  return {
    id: raw.id ?? null,
    name: raw.name ?? '',
    status: raw.status ?? null,
    conclusion: raw.conclusion ?? null,
    url: raw.html_url ?? null,
    steps: Array.isArray(raw.steps)
      ? raw.steps.filter(/** @param {any} step */ step => step && typeof step === 'object').map(/** @param {any} step */ step => ({
        name: step.name ?? '',
        status: step.status ?? null,
        conclusion: step.conclusion ?? null
      }))
      : []
  };
}

/**
 * @param {RawCheckRun} [raw]
 * @returns {{ name: string, conclusion: string | null, status: string | null, html_url: string | null }}
 */
export function normalizeCheckRun(raw = {}) {
  return {
    name: raw.name ?? '',
    conclusion: raw.conclusion ?? null,
    status: raw.status ?? null,
    html_url: raw.html_url ?? raw.details_url ?? null
  };
}

/**
 * @param {RawStatus} [raw]
 * @returns {{ name: string, state: string, target_url: string | null }}
 */
export function normalizeStatus(raw = {}) {
  return {
    name: raw.context ?? raw.name ?? '',
    state: raw.state ?? 'unknown',
    target_url: raw.target_url ?? null
  };
}

/**
 * @param {RawRelease} [raw]
 * @returns {{ id: number | null, tag: string, target: string | null, name: string | null, body: string | null, draft: boolean, prerelease: boolean, url: string | null, publishedAt: string | null, createdAt: string | null, version: string }}
 */
export function normalizeRelease(raw = {}) {
  return {
    id: raw.id ?? null,
    tag: raw.tag_name ?? '',
    target: raw.target_commitish ?? null,
    name: raw.name ?? null,
    body: raw.body ?? null,
    draft: raw.draft === true,
    prerelease: raw.prerelease === true,
    url: raw.html_url ?? null,
    publishedAt: raw.published_at ?? null,
    createdAt: raw.created_at ?? null,
    version: releaseVersion(raw)
  };
}

/**
 * The version hash is used to detect a release draft that changed on GitHub.
 * @param {RawRelease} [raw]
 */
export function releaseVersion(raw = {}) {
  return createHash('sha256').update(JSON.stringify([
    raw.draft, raw.prerelease, raw.tag_name, raw.target_commitish,
    raw.name, raw.body
  ])).digest('hex');
}

/**
 * @param {RawDeploymentNode} [raw]
 * @returns {{ id: string | null, sha: string | null, ref: string | null, actor: string | null, environment: string | null, state: string, description: string | null, task: string | null, url: string | null, logs: string | null, createdAt: string, updatedAt: string | null }}
 */
export function normalizeDeployment(raw = {}) {
  return {
    id: raw.id == null ? null : String(raw.id),
    sha: raw.commitOid ?? null,
    ref: raw.ref?.name ?? null,
    actor: raw.creator?.login ?? null,
    environment: raw.latestEnvironment ?? raw.originalEnvironment ?? null,
    state: String(raw.latestStatus?.state ?? raw.state ?? 'unknown').toLowerCase(),
    description: raw.latestStatus?.description ?? raw.description ?? null,
    task: raw.task ?? null,
    url: raw.latestStatus?.environmentUrl ?? null,
    logs: raw.latestStatus?.logUrl ?? null,
    createdAt: raw.createdAt ?? '',
    updatedAt: raw.latestStatus?.createdAt ?? raw.updatedAt ?? null
  };
}

/**
 * @param {RawReviewThread} [raw]
 * @returns {{ id: string | null, path: string, line: number | null, isResolved: boolean, isOutdated: boolean, viewerCanReply: boolean, comments: { totalCount: number, nodes: { body: string, url: string | null, author: string | null }[] } }}
 */
export function normalizeReviewThread(raw = {}) {
  const nodes = Array.isArray(raw.comments?.nodes) ? raw.comments.nodes : [];
  return {
    id: raw.id ?? null,
    path: raw.path ?? '',
    line: raw.line ?? null,
    isResolved: raw.isResolved === true,
    isOutdated: raw.isOutdated === true,
    viewerCanReply: raw.viewerCanReply === true,
    comments: {
      totalCount: Number(raw.comments?.totalCount ?? nodes.length),
      nodes: nodes.map(/** @param {any} comment */ comment => ({
        body: comment.body ?? '',
        url: comment.url ?? null,
        author: comment.author?.login ?? null
      }))
    }
  };
}

/**
 * @param {RawReviewSubmission} [raw]
 * @returns {{ author: string | null, state: string, body: string | null, url: string | null }}
 */
export function normalizeReviewSubmission(raw = {}) {
  return {
    author: raw.user?.login ?? null,
    state: raw.state ?? 'unknown',
    body: raw.body ?? null,
    url: raw.html_url ?? null
  };
}

/**
 * @param {RawComparisonCommit} [raw]
 * @returns {{ sha: string, url: string | null, title: string }}
 */
export function normalizeComparisonCommit(raw = {}) {
  return {
    sha: raw.sha ?? '',
    url: raw.html_url ?? null,
    title: String(raw.commit?.message ?? raw.title ?? '').split('\n')[0]
  };
}

/**
 * @param {RawComparisonFile} [raw]
 * @returns {{ path: string, status: string, additions: number, deletions: number }}
 */
export function normalizeComparisonFile(raw = {}) {
  return {
    path: raw.filename ?? raw.path ?? '',
    status: raw.status ?? 'unknown',
    additions: Number(raw.additions ?? 0),
    deletions: Number(raw.deletions ?? 0)
  };
}
