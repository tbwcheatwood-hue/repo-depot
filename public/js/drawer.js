import { api } from './api.js';
import { getData, state } from './state.js';
import { openPR } from './views/pull-requests.js';
import { findIssue } from './views/issues.js';
import { findRelease } from './views/releases.js';
import {
  $, absoluteTime, copyButton, duration, esc, labelChips, link, plainText, relativeTime, runStatus,
  statusPill, tag
} from './utils.js';
import { openDrawer, setDrawerBody, toast } from './ui.js';

/**
 * @param {string} kind
 * @param {string} value
 * @param {{ repo?: string }} [extra]
 */
export function openEntity(kind, value, extra = {}) {
  if (kind === 'pr') {
    if (!openPR(value)) toast('Enter a valid GitHub pull request URL.', 'error');
    return;
  }
  state.drawerKind = kind;
  state.drawerValue = value;
  if (kind === 'repo') {
    const repo = getData()?.github?.repos?.find(/** @param {any} row */ row => row.fullName === value);
    if (repo) openRepo(repo);
    return;
  }
  if (kind === 'issue') {
    const issue = findIssue(value);
    if (issue) openIssue(issue);
    return;
  }
  if (kind === 'release') {
    void openRelease(extra.repo ?? '', value);
    return;
  }
  if (kind === 'run') {
    void openRun(extra.repo ?? '', value);
    return;
  }
  if (kind === 'deployment') {
    void openDeployment(extra.repo ?? '', value);
  }
}

/** @param {any} repo */
function openRepo(repo) {
  const hub = getData()?.github;
  const prs = (hub?.prs ?? []).filter(/** @param {any} pr */ pr => pr.repo.toLowerCase() === repo.fullName.toLowerCase() && pr.state === 'open');
  const issues = (hub?.issues ?? []).filter(/** @param {any} issue */ issue => issue.repo.toLowerCase() === repo.fullName.toLowerCase() && issue.state === 'open');
  const failures = (hub?.failures ?? []).filter(/** @param {string} url */ url => prs.some(/** @param {any} pr */ pr => pr.url === url));
  const clone = 'https://github.com/' + repo.fullName + '.git';
  openDrawer({
    kicker: repo.fullName,
    title: repo.name,
    tags: [
      tag(repo.visibility ?? 'visibility unknown'),
      tag(repo.branch ?? 'branch unknown'),
      repo.archived ? tag('archived', 'warn') : '',
      repo.language ? `<span class="tag"><span class="language-dot" data-language="${esc(repo.language)}"></span>${esc(repo.language)}</span>` : ''
    ].join(''),
    link: link(repo.url, 'Open on GitHub'),
    body: `<div class="copy-row"><code>${esc(clone)}</code>${copyButton(clone, 'Copy clone URL')}</div>
      <dl class="meta-grid">
        <div><dt>Default branch</dt><dd class="mono">${esc(repo.branch ?? 'Unknown')}</dd></div>
        <div><dt>Last push</dt><dd title="${esc(absoluteTime(repo.pushedAt))}">${esc(relativeTime(repo.pushedAt))}</dd></div>
        <div><dt>Open pull requests</dt><dd class="mono">${prs.length}</dd></div>
        <div><dt>Open issues</dt><dd class="mono">${repo.openIssues ?? issues.length}</dd></div>
        <div><dt>PRs with check failures</dt><dd class="mono">${failures.length}</dd></div>
        <div><dt>Visibility</dt><dd>${esc(repo.visibility ?? 'Unknown')}</dd></div>
      </dl>
      <section class="drawer-section"><h3>Description</h3><p class="prose">${esc(repo.description || 'No description available.')}</p></section>
      <div class="drawer-actions">
        <button type="button" data-action="drawer-view" data-value="actions" data-repo="${esc(repo.fullName)}">Actions</button>
        <button type="button" data-action="drawer-view" data-value="issues" data-repo="${esc(repo.fullName)}">Issues</button>
        <button type="button" data-action="drawer-view" data-value="releases" data-repo="${esc(repo.fullName)}">Releases</button>
        <button type="button" data-action="drawer-view" data-value="deployments" data-repo="${esc(repo.fullName)}">Deployments</button>
        <button type="button" data-ai-action="ai-triage-repo" data-repo="${esc(repo.fullName)}">AI Triage</button>
      </div>`
  });
}

/** @param {any} issue */
function openIssue(issue) {
  openDrawer({
    kicker: `${issue.repo} #${issue.number}`,
    title: issue.title,
    tags: `${statusPill(issue.state)}${labelChips(issue.labels)}${issue.milestone ? tag(issue.milestone, 'accent') : ''}`,
    link: link(issue.url, 'Open on GitHub'),
    body: `<dl class="meta-grid">
      <div><dt>Author</dt><dd>${esc(issue.author ?? 'Unknown')}</dd></div>
      <div><dt>Updated</dt><dd title="${esc(absoluteTime(issue.updatedAt))}">${esc(relativeTime(issue.updatedAt))}</dd></div>
      <div><dt>Assignees</dt><dd>${esc(issue.assignees?.join(', ') || 'Unassigned')}</dd></div>
      <div><dt>Comments</dt><dd class="mono">${issue.comments ?? 0}</dd></div>
      <div><dt>Milestone</dt><dd>${esc(issue.milestone ?? 'None')}</dd></div>
      <div><dt>State</dt><dd>${esc(issue.reason ?? issue.state)}</dd></div>
    </dl>
    <div class="copy-row"><code>${esc(issue.url)}</code>${copyButton(issue.url, 'Copy issue link')}</div>
    <p class="prose">Open the issue to read the full report and discussion.</p>
    <div class="drawer-actions"><button type="button" data-ai-action="ai-issue-triage" data-issue="${esc(issue.url)}" data-repo="${esc(issue.repo)}">AI Triage</button><button type="button" data-ai-action="ai-issue-fix" data-issue="${esc(issue.url)}" data-repo="${esc(issue.repo)}">Open in Fix Tab</button></div>`
  });
}

/**
 * @param {string} repo
 * @param {string} id
 */
async function openRelease(repo, id) {
  openDrawer({
    kicker: repo || 'Release', title: 'Loading release…',
    body: '<div class="skeleton skeleton-120"></div>'
  });
  let release = findRelease(repo, id);
  if (!release) {
    const result = await api('/api/releases?' + new URLSearchParams({ repo })).catch(() => ({ error: 'Could not load the release.' }));
    if (result.error) {
      setDrawerBody(`<p class="empty">${esc(result.error)}</p>`);
      return;
    }
    release = result.releases?.find(/** @param {any} row */ row => String(row.id) === String(id));
  }
  if (!release) {
    setDrawerBody('<p class="empty">This release is no longer in the loaded set.</p>');
    return;
  }
  openDrawer({
    kicker: repo,
    title: release.name || release.tag,
    tags: `${tag(release.draft ? 'draft' : release.prerelease ? 'prerelease' : 'published', release.draft ? 'warn' : 'good')}${tag(release.tag, 'accent')}`,
    link: link(release.url, 'Open on GitHub'),
    body: `<div class="copy-row"><code>${esc(release.tag)}</code>${copyButton(release.tag, 'Copy tag')}</div>
      <dl class="meta-grid">
        <div><dt>Tag</dt><dd class="mono">${esc(release.tag)}</dd></div>
        <div><dt>Target</dt><dd class="mono">${esc(release.target ?? 'Unknown')}</dd></div>
        <div><dt>Published</dt><dd title="${esc(absoluteTime(release.publishedAt))}">${esc(relativeTime(release.publishedAt))}</dd></div>
        <div><dt>Created</dt><dd title="${esc(absoluteTime(release.createdAt))}">${esc(relativeTime(release.createdAt))}</dd></div>
      </dl>
      <section class="drawer-section"><h3>Release notes</h3><p class="prose">${esc(plainText(release.body) || 'No release notes.')}</p></section>
      <div class="drawer-actions"><button type="button" data-ai-action="ai-release-notes" data-repo="${esc(repo)}" data-tag="${esc(release.tag)}">Draft release notes</button></div>`
  });
}

/**
 * @param {string} repo
 * @param {string} id
 */
async function openRun(repo, id) {
  openDrawer({
    kicker: repo || 'Workflow run', title: 'Loading workflow run…',
    body: '<div class="skeleton skeleton-140"></div>'
  });
  if (!repo || !id) {
    setDrawerBody('<p class="empty">This workflow run has no repository context. Open Actions and try again.</p>');
    return;
  }
  const result = await api('/api/actions?' + new URLSearchParams({ repo, id })).catch(() => ({ error: 'Could not load this workflow run.' }));
  if (result.error) {
    setDrawerBody(`<p class="empty">${esc(result.error)}</p>`);
    return;
  }
  openRunData(repo, result);
}

/**
 * @param {string} repo
 * @param {any} result
 */
export function openRunData(repo, result) {
  state.actionsState = { ...(state.actionsState ?? {}), detail: result };
  state.actionTarget = { repo, run: String(result.run.id) };
  const { run, jobs, canWrite } = result;
  openDrawer({
    kicker: `${repo} · attempt ${run.attempt ?? '—'}`,
    title: run.title || run.name,
    tags: `${statusPill(runStatus(run))}${tag(run.branch ?? 'unknown branch')}${run.event ? tag(run.event) : ''}`,
    link: link(run.html_url, 'Open on GitHub'),
    body: `<dl class="meta-grid">
      <div><dt>Workflow</dt><dd>${esc(run.name)}</dd></div>
      <div><dt>Trigger</dt><dd>${esc(run.event ?? 'Unknown')}</dd></div>
      <div><dt>Branch</dt><dd class="mono">${esc(run.branch ?? 'Unknown')}</dd></div>
      <div><dt>Attempt</dt><dd class="mono">${esc(run.attempt ?? '—')}</dd></div>
      <div><dt>Duration</dt><dd class="mono">${esc(duration(run.startedAt, run.updatedAt))}</dd></div>
      <div><dt>Updated</dt><dd title="${esc(absoluteTime(run.updatedAt))}">${esc(relativeTime(run.updatedAt))}</dd></div>
    </dl>
    ${run.sha ? `<div class="copy-row"><code>${esc(run.sha)}</code>${copyButton(run.sha, 'Copy SHA')}</div>` : ''}
    <section class="drawer-section"><h3>Jobs</h3><div class="job-list">${(jobs ?? []).map(/** @param {any} job */ job => `<details class="file job"><summary><span>${esc(job.name)}</span>${statusPill(runStatus(job))}</summary>
      <p>${link(job.url, 'Open job logs')}</p><ol class="steps">${(job.steps ?? []).map(/** @param {any} step */ step => `<li><span>${esc(step.name)}</span>${statusPill(runStatus(step))}</li>`).join('')}</ol></details>`).join('') || '<p class="empty">No jobs have reported yet.</p>'}</div></section>
    <div class="drawer-actions">${canWrite && run.canRerun ? `<button type="button" data-action="rerun" data-repo="${esc(repo)}" data-value="${esc(run.id)}">Rerun failed jobs</button>` : ''}${['failure', 'timed_out', 'action_required', 'cancelled', 'startup_failure'].includes(String(run.conclusion)) ? `<button type="button" data-ai-action="ai-run-diagnose" data-repo="${esc(repo)}" data-run="${esc(run.id)}">Diagnose Failure</button><button type="button" data-ai-action="ai-run-fix" data-repo="${esc(repo)}" data-run="${esc(run.id)}" data-name="${esc(run.name)}">Send to Fix Tab</button>` : ''}</div>`
  });
}

/** @type {{ repo: string, environment: string, deployments: any[], total: number, cursor: string | null, loading: boolean } | undefined} */
let deploymentState;

/**
 * @param {string} repo
 * @param {string} environment
 * @param {string | null} [cursor]
 */
async function openDeployment(repo, environment, cursor = null) {
  if (!cursor) {
    deploymentState = { repo, environment, deployments: [], total: 0, cursor: null, loading: true };
    openDrawer({
      kicker: repo, title: environment,
      body: '<div class="skeleton skeleton-140"></div>'
    });
  }
  const current = deploymentState;
  if (!current) return;
  current.loading = true;
  const params = new URLSearchParams({ repo, environment });
  if (cursor) params.set('cursor', cursor);
  const result = await api('/api/deployment-history?' + params).catch(() => ({ error: 'Could not load deployment history.' }));
  if (current !== deploymentState) return;
  current.loading = false;
  if (result.error) {
    setDrawerBody(`<p class="empty">${esc(result.error)}</p><div class="drawer-actions"><button type="button" data-action="retry-deployment">Retry</button></div>`);
    return;
  }
  current.deployments = [...new Map([...current.deployments, ...(result.deployments ?? [])].map(/** @param {any} item */ item => [item.id, item])).values()];
  current.total = result.total;
  current.cursor = result.cursor;
  renderDeployment();
}

function renderDeployment() {
  const current = deploymentState;
  if (!current) return;
  const latest = current.deployments[0];
  setDrawerBody(`<dl class="meta-grid">
    <div><dt>Latest state</dt><dd>${latest ? statusPill(latest.state) : 'No deployment observed'}</dd></div>
    <div><dt>Commit</dt><dd class="mono">${esc(latest?.sha?.slice(0, 12) ?? '—')}</dd></div>
    <div><dt>Ref</dt><dd class="mono">${esc(latest?.ref ?? '—')}</dd></div>
    <div><dt>Updated</dt><dd title="${esc(absoluteTime(latest?.updatedAt))}">${esc(relativeTime(latest?.updatedAt))}</dd></div>
    <div><dt>Actor</dt><dd>${esc(latest?.actor ?? '—')}</dd></div>
    <div><dt>Task</dt><dd>${esc(latest?.task ?? '—')}</dd></div>
  </dl>
  ${latest?.sha ? `<div class="copy-row"><code>${esc(latest.sha)}</code>${copyButton(latest.sha, 'Copy SHA')}</div>` : ''}
  <div class="drawer-actions">${link(latest?.url, 'Open environment')}${link(latest?.logs, 'Deployment logs')}<button type="button" data-ai-action="ai-deployment-explain" data-repo="${esc(current.repo)}" data-environment="${esc(current.environment)}">Explain deployment</button></div>
  <section class="drawer-section"><h3>History · ${current.deployments.length} of ${current.total || current.deployments.length}</h3>
    <div class="panel">${current.deployments.map(/** @param {any} item */ item => `<article class="deployment-event"><span class="deployment-dot" aria-hidden="true"></span><div>
      <div class="tags">${statusPill(item.state)}${item.ref ? tag(item.ref) : ''}</div>
      <h3 class="mono">${esc(item.sha?.slice(0, 12) ?? 'Commit unavailable')}</h3>
      <small class="muted" title="${esc(absoluteTime(item.updatedAt))}">${esc(relativeTime(item.updatedAt))}${item.actor ? ' · ' + esc(item.actor) : ''}</small>
      ${item.description ? `<p>${esc(item.description)}</p>` : ''}
    </div></article>`).join('') || '<p class="empty">GitHub returned no deployments for this environment.</p>'}</div>
    ${current.cursor ? `<div class="drawer-actions"><button type="button" data-drawer-more ${current.loading ? 'disabled' : ''}>${current.loading ? 'Loading…' : 'Load more deployments'}</button></div>` : ''}
  </section>`);
}

export function bindDrawer() {
  document.addEventListener('keydown', event => {
    const drawer = /** @type {HTMLDialogElement | null} */ ($('#drawer'));
    if (!drawer?.open || event.key !== 'Tab') return;
    if (document.querySelector('#palette[open], #shortcuts[open], #write-dialog[open]')) return;
    const focusable = [...drawer.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter(node => node instanceof HTMLElement && node.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!drawer.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  $('#drawer-content')?.addEventListener('click', event => {
    const more = /** @type {HTMLElement | null} */ (/** @type {Element} */ (event.target)).closest('[data-drawer-more]');
    if (more && deploymentState) {
      void openDeployment(deploymentState.repo, deploymentState.environment, deploymentState.cursor);
      return;
    }
    const retry = /** @type {HTMLElement | null} */ (/** @type {Element} */ (event.target)).closest('[data-action="retry-deployment"]');
    if (retry && deploymentState) void openDeployment(deploymentState.repo, deploymentState.environment);
  });
}
