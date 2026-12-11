import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCheckRun,
  normalizeComparisonFile,
  normalizeDeployment,
  normalizeIssue,
  normalizeJob,
  normalizePullRequest,
  normalizeRelease,
  normalizeRepo,
  normalizeReviewThread,
  normalizeRun,
  releaseVersion,
  repoFromUrl
} from '../src/github/normalizers.mjs';

test('normalizeRepo keeps nullable fields and derives the full name', () => {
  const repo = normalizeRepo({
    id: 42,
    name: 'demo',
    full_name: 'octo/demo',
    html_url: 'https://github.com/octo/demo',
    description: null,
    visibility: undefined,
    archived: undefined,
    default_branch: undefined,
    language: null
  });
  assert.deepEqual(repo, {
    id: 42,
    name: 'demo',
    fullName: 'octo/demo',
    url: 'https://github.com/octo/demo',
    description: null,
    visibility: null,
    archived: false,
    branch: null,
    language: null,
    pushedAt: null,
    openIssues: null
  });
});

test('normalizeRepo survives an empty payload', () => {
  const repo = normalizeRepo();
  assert.equal(repo.id, null);
  assert.equal(repo.name, '');
  assert.equal(repo.fullName, '');
  assert.equal(repo.url, null);
  assert.equal(repo.archived, false);
  assert.equal(repo.visibility, null);
});

test('normalizePullRequest derives the repository and defaults missing fields', () => {
  const pr = normalizePullRequest({
    html_url: 'https://github.com/octo/demo/pull/7',
    title: 'Fix the thing',
    number: 7,
    state: 'open',
    draft: undefined,
    user: null,
    updated_at: null
  });
  assert.equal(pr.repo, 'octo/demo');
  assert.equal(pr.url, 'https://github.com/octo/demo/pull/7');
  assert.equal(pr.draft, false);
  assert.equal(pr.author, null);
  assert.equal(pr.updatedAt, null);
  assert.equal(pr.state, 'open');
});

test('normalizePullRequest survives a missing payload', () => {
  const pr = normalizePullRequest({});
  assert.equal(pr.url, null);
  assert.equal(pr.title, '');
  assert.equal(pr.number, null);
  assert.equal(pr.repo, '');
  assert.equal(pr.state, 'unknown');
  assert.equal(pr.draft, false);
});

test('normalizeIssue accepts string and object labels and missing arrays', () => {
  const issue = normalizeIssue({
    html_url: 'https://github.com/octo/demo/issues/3',
    title: 'Bug',
    number: 3,
    state: 'closed',
    state_reason: 'not_planned',
    comments: undefined,
    assignees: null,
    labels: [{ name: 'bug' }, 'help wanted'],
    milestone: null
  });
  assert.equal(issue.repo, 'octo/demo');
  assert.equal(issue.comments, 0);
  assert.deepEqual(issue.assignees, []);
  assert.deepEqual(issue.labels, ['bug', 'help wanted']);
  assert.equal(issue.reason, 'not_planned');
  assert.equal(issue.milestone, null);
});

test('normalizeIssue filters empty assignee and label values', () => {
  const issue = normalizeIssue({
    assignees: [{ login: 'octo' }, null, {}],
    labels: [null, {}]
  });
  assert.deepEqual(issue.assignees, ['octo']);
  assert.deepEqual(issue.labels, []);
});

test('normalizeRun handles completed, failed and missing conclusions', () => {
  const run = normalizeRun({
    id: 9,
    workflow_id: 4,
    name: 'CI',
    display_title: 'Fix',
    status: 'completed',
    conclusion: 'timed_out',
    html_url: 'https://github.com/octo/demo/actions/runs/9',
    head_branch: 'main',
    head_sha: 'a'.repeat(40),
    run_attempt: 2,
    updated_at: '2026-12-10T00:00:00Z',
    event: 'pull_request'
  });
  assert.equal(run.canRerun, true);
  assert.equal(run.attempt, 2);
  assert.equal(run.workflow, 4);

  const running = normalizeRun({ status: 'in_progress', conclusion: null });
  assert.equal(running.canRerun, false);
  assert.equal(running.name, '');
  assert.equal(running.conclusion, null);
});

test('normalizeJob gives every job an array of steps', () => {
  const job = normalizeJob({ id: 1, name: 'test', status: 'completed', conclusion: 'success' });
  assert.deepEqual(job.steps, []);
  const withSteps = normalizeJob({ steps: [{ name: 'install', status: 'completed', conclusion: 'success' }, null] });
  assert.equal(withSteps.steps.length, 1);
  assert.equal(withSteps.steps[0].name, 'install');
});

test('normalizeCheckRun falls back to details_url', () => {
  const check = normalizeCheckRun({ name: 'lint', status: 'completed', conclusion: 'success', details_url: 'https://github.com/octo/demo/runs/1' });
  assert.equal(check.html_url, 'https://github.com/octo/demo/runs/1');
});

test('normalizeRelease version is stable and changes with editable fields', () => {
  const raw = {
    id: 5,
    tag_name: 'v1.0.0',
    target_commitish: 'main',
    name: 'First',
    body: 'Notes',
    draft: false,
    prerelease: false,
    html_url: 'https://github.com/octo/demo/releases/v1.0.0',
    published_at: '2026-12-01T00:00:00Z',
    created_at: '2026-12-01T00:00:00Z'
  };
  const first = normalizeRelease(raw);
  const second = normalizeRelease({ ...raw });
  assert.equal(first.version, second.version);
  assert.equal(first.version, releaseVersion(raw));
  assert.notEqual(first.version, normalizeRelease({ ...raw, body: 'Changed' }).version);
  assert.equal(normalizeRelease({}).draft, false);
  assert.equal(normalizeRelease({}).name, null);
});

test('normalizeDeployment hides missing status details and lowercases state', () => {
  const deployment = normalizeDeployment({
    id: 'dep-1',
    commitOid: 'b'.repeat(40),
    ref: null,
    creator: null,
    originalEnvironment: 'production',
    latestStatus: null,
    state: 'ACTIVE',
    description: 'release',
    createdAt: '2026-12-10T00:00:00Z',
    updatedAt: '2026-12-10T01:00:00Z'
  });
  assert.equal(deployment.environment, 'production');
  assert.equal(deployment.state, 'active');
  assert.equal(deployment.url, null);
  assert.equal(deployment.logs, null);
  assert.equal(deployment.updatedAt, '2026-12-10T01:00:00Z');
  assert.equal(normalizeDeployment({}).createdAt, '');
  assert.equal(normalizeDeployment({}).state, 'unknown');
});

test('normalizeReviewThread defaults comments and booleans', () => {
  const thread = normalizeReviewThread({ path: 'src/a.js', line: null });
  assert.equal(thread.isResolved, false);
  assert.equal(thread.viewerCanReply, false);
  assert.equal(thread.comments.totalCount, 0);
  assert.deepEqual(thread.comments.nodes, []);
});

test('normalizeComparisonFile accepts the REST filename shape', () => {
  const file = normalizeComparisonFile({ filename: 'src/a.js', status: 'modified', additions: 2, deletions: 1 });
  assert.deepEqual(file, { path: 'src/a.js', status: 'modified', additions: 2, deletions: 1 });
});

test('repoFromUrl ignores non-GitHub and malformed URLs', () => {
  assert.equal(repoFromUrl('https://github.com/octo/demo'), 'octo/demo');
  assert.equal(repoFromUrl('https://github.com/octo/demo/pull/1'), 'octo/demo');
  assert.equal(repoFromUrl('https://example.com/octo/demo'), '');
  assert.equal(repoFromUrl(null), '');
});
