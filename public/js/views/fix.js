import { api, postJSON } from '../api.js';
import { getData } from '../state.js';
import { streamAi, getAiStatus } from '../ai-ui.js';
import { esc, plainText } from '../utils.js';

/**
 * Local view state. The app owns routing; this module only owns the Fix view.
 * @type {{
 *   container: HTMLElement | null,
 *   context: any,
 *   repo: string,
 *   mode: 'issues' | 'triage' | 'ship',
 *   nonce: number,
 *   workspace: any,
 *   workspaceError: string,
 *   workspaceLoading: boolean,
 *   git: any,
 *   gitError: string,
 *   gitLoading: boolean,
 *   ai: any,
 *   aiError: string,
 *   aiLoading: boolean,
 *   issues: any[],
 *   issuesError: string,
 *   issueUrl: string,
 *   issueDetail: any,
 *   issueError: string,
 *   log: string,
 *   filePaths: string[],
 *   analysis: string,
 *   analysisError: string,
 *   analysisRunning: boolean,
 *   analysisAbort: AbortController | null,
 *   proposal: any,
 *   applied: string,
 *   checkCommand: string,
 *   checkOutput: string,
 *   checkRunning: boolean,
 *   checkError: string,
 *   triage: string,
 *   triageData: any,
 *   triageError: string,
 *   triageRunning: boolean,
 *   triageAbort: AbortController | null,
 *   linkOpen: boolean,
 *   linkPath: string,
 *   busy: string,
 *   ship: {
 *     selected: Set<string>,
 *     target: string,
 *     message: string,
 *     commit: boolean,
 *     merge: boolean,
 *     push: boolean,
 *     messageRunning: boolean,
 *     messageAbort: AbortController | null,
 *     running: boolean,
 *     steps: any[],
 *     result: any,
 *     error: string
 *   }
 * }}'
 */
const view = {
  container: null,
  context: {},
  repo: '',
  mode: 'issues',
  nonce: 0,
  workspace: undefined,
  workspaceError: '',
  workspaceLoading: false,
  git: undefined,
  gitError: '',
  gitLoading: false,
  ai: undefined,
  aiError: '',
  aiLoading: false,
  issues: [],
  issuesError: '',
  issueUrl: '',
  issueDetail: null,
  issueError: '',
  log: '',
  filePaths: [],
  analysis: '',
  analysisError: '',
  analysisRunning: false,
  analysisAbort: null,
  proposal: null,
  applied: '',
  checkCommand: 'npm test',
  checkOutput: '',
  checkRunning: false,
  checkError: '',
  triage: '',
  triageData: null,
  triageError: '',
  triageRunning: false,
  triageAbort: null,
  linkOpen: false,
  linkPath: '',
  busy: '',
  ship: {
    selected: new Set(),
    target: '',
    message: '',
    commit: true,
    merge: true,
    push: true,
    messageRunning: false,
    messageAbort: null,
    running: false,
    steps: [],
    result: null,
    error: ''
  }
};

let initialized = false;
let repoRequest = 0;
let autoTriageNonce = 0;
/** @type {Promise<void> | null} */
let aiStatusTask = null;

const MODES = [
  ['issues', 'Fix Issues', 'Diagnose and propose a code change'],
  ['triage', 'Triage This Repo', 'Find the next work that matters'],
  ['ship', 'Commit, Merge & Push', 'Review and land the change']
];

/** @param {any} value */
function text(value) {
  return plainText(value ?? '');
}

/** @param {string} value */
function truncate(value, max = 80_000) {
  const raw = String(value ?? '');
  return raw.length > max ? raw.slice(0, max) + '\n… truncated …' : raw;
}

/** @param {string} textValue */
function formatAiText(textValue) {
  if (!textValue) return '<p class="empty">No response yet.</p>';
  const escaped = esc(textValue).replace(/\r\n/g, '\n');
  return escaped.split('\n').map(line => {
    if (/^#{1,4}\s+/.test(line)) return `<strong class="fix-md-heading">${line.replace(/^#{1,4}\s+/, '')}</strong>`;
    if (/^\s*[-*]\s+/.test(line)) return `<span class="fix-md-item">• ${line.replace(/^\s*[-*]\s+/, '')}</span>`;
    if (/^\s*\d+[.)]\s+/.test(line)) return `<span class="fix-md-item">${line}</span>`;
    return line ? `<span>${line}</span>` : '<span class="fix-md-gap"></span>';
  }).join('\n');
}

/** @param {string} patch */
function formatDiff(patch) {
  const lines = String(patch ?? '').replace(/\r\n/g, '\n').split('\n');
  return lines.map(line => {
    const kind = line.startsWith('+++') || line.startsWith('---')
      ? 'file'
      : line.startsWith('+') ? 'plus'
        : line.startsWith('-') ? 'minus'
          : line.startsWith('@@') ? 'hunk' : '';
    return `<span class="fix-diff-line ${kind}">${esc(line) || ' '}</span>`;
  }).join('\n');
}

/** @param {any} value */
function repoRows() {
  const rows = new Map();
  for (const repo of getData()?.github?.repos ?? []) rows.set(repo.fullName, repo.fullName);
  for (const repo of view.workspace?.repos ?? []) {
    if (repo?.repo) rows.set(repo.repo, repo.repo);
  }
  if (view.repo) rows.set(view.repo, view.repo);
  return [...rows.keys()].sort((a, b) => a.localeCompare(b));
}

function mappedRepo() {
  return (view.workspace?.repos ?? []).find(/** @param {any} row */ row => String(row.repo).toLowerCase() === view.repo.toLowerCase());
}

/** @param {any} status */
function gitFiles(status) {
  const files = status?.files ?? [];
  if (!Array.isArray(files)) return [];
  return files.map((file, index) => {
    if (typeof file === 'string') return { path: file, status: 'M', staged: false, unstaged: true, untracked: false, index };
    return {
      path: String(file.path ?? ''),
      status: String(file.status ?? 'M'),
      staged: Boolean(file.staged),
      unstaged: Boolean(file.unstaged),
      untracked: Boolean(file.untracked),
      index
    };
  }).filter(file => file.path);
}

/** @param {any} status */
function changedPaths(status) {
  return gitFiles(status).map(file => file.path);
}

function dirtyCount() {
  return gitFiles(view.git).length;
}

function aiStatus() {
  return view.ai;
}

function aiReachable() {
  const status = aiStatus();
  if (!status || status.error) return false;
  if (status.active && typeof status.active.reachable === 'boolean') return status.active.reachable;
  return Boolean(status.reachable || status.lmStudio?.reachable || status.ollama?.reachable);
}

function aiLabel() {
  const status = aiStatus();
  if (view.aiLoading && !status) return 'AI · checking';
  if (view.aiError || !status || status.error || !aiReachable()) return 'AI · offline';
  const provider = status.settings?.provider || status.provider || 'local';
  const model = status.active?.model || status.settings?.model || 'no model';
  return (String(provider).toLowerCase().includes('ollama') ? 'Ollama' : 'LM Studio') + ' · ' + model;
}

function issueTitle() {
  return view.issueDetail?.issue?.title || view.issues.find(/** @param {any} issue */ issue => issue.url === view.issueUrl)?.title || view.issueUrl || 'Custom issue report';
}

function issueBody() {
  const issue = view.issueDetail?.issue;
  if (!issue) return '';
  const comments = (view.issueDetail?.comments ?? []).map(/** @param {any} comment */ comment =>
    `\n--- comment by ${comment.author || 'unknown'} ---\n${text(comment.body)}`
  ).join('');
  return text(issue.body) + comments;
}

function suggestedPaths() {
  const source = [issueBody(), view.log, view.issueDetail?.issue?.title, ...view.issues.map(/** @param {any} issue */ issue => issue.title)].join('\n');
  const matches = source.match(/[A-Za-z0-9_@./-]+\.(?:js|mjs|cjs|ts|tsx|jsx|py|rs|go|java|rb|php|css|html|json|md|sh|toml|yaml|yml)/g) ?? [];
  return [...new Set(matches.map(match => match.replace(/^[./]+/, '')).filter(path => !path.includes('..')))].slice(0, 8);
}

function mergeSuggestedPaths() {
  const next = new Set(view.filePaths);
  for (const path of suggestedPaths()) next.add(path);
  view.filePaths = [...next].slice(0, 20);
}

/** @param {string} [message] @param {'info' | 'error' | 'success'} [kind] */
function localNotice(message, kind = 'info') {
  const node = view.container?.querySelector('#fix-notice');
  if (!node) return;
  node.className = 'fix-notice ' + kind;
  node.textContent = message;
  node.hidden = !message;
}

function renderShell() {
  if (!view.container) return;
  const repo = view.repo;
  const mapped = mappedRepo();
  const path = view.git?.path || mapped?.path || '';
  const branch = view.git?.branch || '—';
  const dirty = dirtyCount();
  const selected = view.ship.selected.size;
  const issueCount = view.issues.length;
  view.container.innerHTML = `<div class="view fix-view">
    <div class="fix-top">
      <div class="fix-top-main">
        <div>
          <span class="eyebrow">Local workspace</span>
          <h2 class="fix-heading">Fix</h2>
          <p class="muted">Diagnose an issue, triage the repo, or ship a branch with a local model.</p>
        </div>
        <div class="fix-top-actions">
          <span class="fix-ai-pill ${aiReachable() ? 'online' : 'offline'}" title="${esc(aiLabel())}"><span class="status-dot" aria-hidden="true"></span>${esc(aiLabel())}</span>
          <button type="button" data-fix-action="refresh-ai" ${view.aiLoading ? 'disabled' : ''}>Check AI</button>
          <button type="button" data-fix-action="refresh" ${view.busy ? 'disabled' : ''}>Refresh</button>
        </div>
      </div>
      <div class="fix-context">
        <label class="fix-field fix-repo-field"><span>Repository</span><select id="fix-repo" data-fix-field="repo">${repoRows().map(name => `<option value="${esc(name)}"${name === repo ? ' selected' : ''}>${esc(name)}${mappedName(name, mapped?.repo)}</option>`).join('')}</select></label>
        <div class="fix-context-meta">
          <span class="fix-context-item"><span class="fix-label">Local path</span>${path ? `<code title="${esc(path)}">${esc(path)}</code>` : '<span class="muted">Not mapped</span>'}</span>
          <span class="fix-context-item"><span class="fix-label">Branch</span><code>${esc(branch)}</code></span>
          <span class="fix-context-item"><span class="fix-label">Working tree</span>${dirty ? `<span class="tag warn">${dirty} changed</span>` : '<span class="tag good">clean</span>'}</span>
        </div>
        ${!path ? `<div class="fix-link-row">
          ${view.linkOpen ? `<label class="fix-field grow"><span>Local folder path</span><input id="fix-link-path" data-fix-field="link-path" value="${esc(view.linkPath)}" placeholder="/home/you/Projects/repo"></label><button type="button" class="primary" data-fix-action="link-save" ${view.busy ? 'disabled' : ''}>Link</button><button type="button" data-fix-action="link-cancel">Cancel</button>` : `<button type="button" data-fix-action="link-open">Link Local Path</button><button type="button" data-fix-action="clone" ${view.busy ? 'disabled' : ''}>Clone into Workspace</button>`}
        </div>` : ''}
        ${view.workspaceError ? `<p class="fix-inline-error">${esc(view.workspaceError)}</p>` : ''}
      </div>
      <div id="fix-notice" class="fix-notice" role="status" hidden></div>
    </div>

    <div class="fix-mode-tabs" role="tablist" aria-label="Fix modes">
      ${MODES.map(([id, label, description]) => `<button type="button" role="tab" aria-selected="${view.mode === id}" class="${view.mode === id ? 'active' : ''}" data-fix-action="mode" data-mode="${id}" title="${esc(description)}">${esc(label)}${id === 'issues' && issueCount ? ` <span class="fix-count">${issueCount}</span>` : ''}${id === 'ship' && dirty ? ` <span class="fix-count">${dirty}</span>` : ''}</button>`).join('')}
    </div>

    ${!aiReachable() ? `<div class="fix-offline"><div><strong>Local AI is offline</strong><p>Start LM Studio at 127.0.0.1:1234 or Ollama at 127.0.0.1:11434. Then check the connection.</p></div><div class="header-actions"><button type="button" class="primary" data-fix-action="configure-ai">Configure Local AI</button><button type="button" data-fix-action="refresh-ai">Retry</button></div></div>` : ''}
    ${view.mode === 'issues' ? renderIssues() : view.mode === 'triage' ? renderTriage() : renderShip()}
  </div>`;
}

/** @param {string} name @param {string | undefined} mapped */
function mappedName(name, mapped) {
  return mapped && mapped.toLowerCase() === name.toLowerCase() ? ' · local' : '';
}

function renderIssues() {
  const detail = view.issueDetail?.issue;
  const fileList = view.filePaths.length
    ? `<div class="fix-files">${view.filePaths.map(path => `<span class="fix-file-chip">${esc(path)}<button type="button" aria-label="Remove ${esc(path)}" data-fix-action="remove-file" data-path="${esc(path)}">×</button></span>`).join('')}</div>`
    : '<p class="muted small">Add paths from a stack trace or type them manually. The model sees the working-tree diff, the selected file contents, and these paths.</p>';
  return `<div class="fix-grid">
    <section class="panel fix-panel">
      <div class="panel-head"><h2>Issue and context</h2><span class="muted">${view.issueDetail?.issue?.url ? 'GitHub issue loaded' : 'Pick an issue or paste a report'}</span></div>
      <div class="panel-inner fix-form">
        <label class="fix-field"><span>Open issue · ${esc(view.repo)}</span><select id="fix-issue-select" data-fix-field="issue-select"><option value="">Choose an open issue…</option>${view.issues.map(/** @param {any} issue */ issue => `<option value="${esc(issue.url)}"${issue.url === view.issueUrl ? ' selected' : ''}>#${esc(issue.number)} · ${esc(issue.title)}</option>`).join('')}</select></label>
        <div class="fix-inline"><label class="fix-field grow"><span>Or load an issue URL</span><input id="fix-issue-url" data-fix-field="issue-url" value="${esc(view.issueUrl)}" placeholder="https://github.com/owner/repo/issues/12"></label><button type="button" data-fix-action="load-issue" ${view.busy ? 'disabled' : ''}>Load</button></div>
        ${view.issuesError ? `<p class="fix-inline-error">${esc(view.issuesError)}</p>` : ''}
        ${view.issueError ? `<p class="fix-inline-error">${esc(view.issueError)}</p>` : ''}
        ${detail ? `<article class="fix-issue"><strong>${esc(detail.title)}</strong><p>${esc(truncate(text(detail.body), 2600) || 'No issue body.')}</p><div class="tags">${(detail.labels ?? []).map(/** @param {string} label */ label => `<span class="label-chip">${esc(label)}</span>`).join('')}</div>${(view.issueDetail.comments ?? []).length ? `<details><summary>${view.issueDetail.comments.length} comments</summary>${(view.issueDetail.comments ?? []).map(/** @param {any} comment */ comment => `<p class="fix-comment"><b>${esc(comment.author || 'Unknown')}</b> ${esc(truncate(text(comment.body), 1200))}</p>`).join('')}</details>` : ''}</article>` : ''}
        <label class="fix-field"><span>Bug report or error log</span><textarea id="fix-log" data-fix-field="log" rows="7" placeholder="Paste a stack trace, failing test output, or a clear bug report…">${esc(view.log)}</textarea></label>
        <div class="fix-inline"><label class="fix-field grow"><span>Relevant files</span><input id="fix-file-input" data-fix-field="file-input" placeholder="src/foo.js, lib/bar.py"></label><button type="button" data-fix-action="add-file">Add file</button></div>
        ${fileList}
        <div class="header-actions fix-actions">
          <button type="button" class="primary" data-fix-action="analyze" ${(view.analysisRunning || !view.repo) ? 'disabled' : ''}>Analyze & Propose Fix</button>
          ${view.analysisRunning ? '<button type="button" data-fix-action="stop-analysis">Stop</button>' : ''}
          <button type="button" data-fix-action="clear-analysis" ${!view.analysis && !view.proposal ? 'disabled' : ''}>Clear</button>
        </div>
        <p class="muted small">AI runs locally. Review every proposed file before applying it.</p>
      </div>
    </section>
    <section class="panel fix-panel">
      <div class="panel-head"><h2>Diagnosis</h2><span class="muted">${view.analysisRunning ? 'Streaming…' : view.proposal ? 'Proposal ready' : 'Nothing analyzed'}</span></div>
      <div class="panel-inner">
        <div id="fix-analysis-text" class="fix-stream" aria-live="polite">${formatAiText(view.analysis)}</div>
        ${view.analysisError ? `<p class="fix-inline-error">${esc(view.analysisError)}</p>` : ''}
        ${view.proposal ? renderProposal() : ''}
        ${view.applied ? `<p class="fix-success">${esc(view.applied)}</p>` : ''}
        <div class="fix-check-panel">
          <div class="fix-inline"><label class="fix-field grow"><span>Check command</span><input id="fix-check-command" data-fix-field="check-command" value="${esc(view.checkCommand)}" placeholder="npm test"></label><button type="button" data-fix-action="run-check" ${view.checkRunning || !view.repo ? 'disabled' : ''}>${view.checkRunning ? 'Running…' : 'Run Check'}</button></div>
          ${view.checkOutput ? `<pre class="fix-check-output">${esc(view.checkOutput)}</pre>` : ''}
          ${view.checkError ? `<p class="fix-inline-error">${esc(view.checkError)}</p>` : ''}
        </div>
      </div>
    </section>
  </div>`;
}

function renderProposal() {
  const proposal = view.proposal;
  const files = Array.isArray(proposal.files) ? proposal.files : [];
  const patch = typeof proposal.patch === 'string' ? proposal.patch.trim() : '';
  return `<section class="fix-proposal">
    <div class="fix-proposal-head"><div><span class="eyebrow">Proposed change</span><h3>${esc(proposal.summary || 'Review before applying')}</h3></div><div class="header-actions"><button type="button" class="primary" data-fix-action="apply" ${((!files.length && !patch) || view.busy) ? 'disabled' : ''}>Apply Changes</button><button type="button" data-fix-action="revert" ${view.busy ? 'disabled' : ''}>Revert</button></div></div>
    ${proposal.verification ? `<p class="muted small">Verification: ${esc(proposal.verification)}</p>` : ''}
    ${proposal.neededFiles?.length ? `<p class="fix-warning">The model asked for more files: ${esc(proposal.neededFiles.join(', '))}. Add them above if they are needed.</p>` : ''}
    ${patch ? `<details class="fix-diff-details" open><summary>Unified diff</summary><pre class="fix-diff">${formatDiff(patch)}</pre></details>` : files.map(/** @param {any} file */ file => `<details class="fix-diff-details"><summary><code>${esc(file.path)}</code><span class="muted">${esc(file.reason || '')}</span></summary><pre class="fix-diff">${formatDiff(String(file.content ?? '').split('\n').map(line => '+' + line).join('\n'))}</pre></details>`).join('')}
    ${files.length ? `<p class="muted small">${files.length} file${files.length === 1 ? '' : 's'} will be written after you confirm.</p>` : patch ? '<p class="muted small">The diff will be applied as a patch after you confirm.</p>' : '<p class="fix-warning">The response did not contain applicable files or a diff.</p>'}
  </section>`;
}

function renderTriage() {
  const data = view.triageData;
  return `<section class="panel fix-panel">
    <div class="panel-head"><div><h2>Triage This Repo</h2><span class="muted">Open issues, PRs, failing runs, releases and local branch state</span></div><div class="header-actions"><button type="button" class="primary" data-fix-action="triage" ${view.triageRunning || !view.repo ? 'disabled' : ''}>${view.triageRunning ? 'Triaging…' : 'Triage This Repo'}</button>${view.triageRunning ? '<button type="button" data-fix-action="stop-triage">Stop</button>' : ''}</div></div>
    <div class="panel-inner">
      ${data ? renderTriageData(data) : `<div id="fix-triage-text" class="fix-stream fix-triage-stream">${formatAiText(view.triage)}</div>`}
      ${view.triageError ? `<p class="fix-inline-error">${esc(view.triageError)}</p>` : ''}
      ${!data && !view.triageRunning && !view.triage ? '<p class="empty">Run a triage to get a prioritized plan with one-click handoffs.</p>' : ''}
    </div>
  </section>`;
}

/** @param {any} data */
function renderTriageData(data) {
  const sections = [
    ['critical', 'Critical / Broken', 'bad'],
    ['ready', 'Ready to Ship / Merge', 'good'],
    ['stale', 'Stale / Needs Cleanup', 'warn']
  ];
  return `<div class="fix-triage-sections">${sections.map(([key, label, kind]) => {
    const items = Array.isArray(data[key]) ? data[key] : [];
    return `<section class="fix-triage-section"><h3><span class="tag ${kind}">${esc(label)}</span></h3>${items.length ? items.map(/** @param {any} item */ item => `<article class="fix-triage-item"><div><strong>${esc(item.title || item.summary || 'Item')}</strong><p>${esc(item.detail || item.reason || '')}</p></div>${triageButtons(item)}</article>`).join('') : '<p class="empty">Nothing here.</p>'}</section>`;
  }).join('')}
  <section class="fix-triage-section"><h3><span class="tag accent">Recommended Next 3 Actions</span></h3>${(Array.isArray(data.next) ? data.next : []).map(/** @param {any} item */ item => `<article class="fix-triage-item"><div><strong>${esc(item.title || item.summary || 'Next action')}</strong><p>${esc(item.detail || item.reason || '')}</p></div>${triageButtons(item)}</article>`).join('') || '<p class="empty">No actions proposed.</p>'}</section></div>`;
}

/** @param {any} item */
function triageButtons(item) {
  const issue = item.issueUrl || item.issue || '';
  const branch = item.branch || item.targetBranch || '';
  return `<div class="header-actions">${issue || item.title ? `<button type="button" data-fix-action="triage-fix" data-issue="${esc(issue)}" data-title="${esc(item.title || '')}">Fix This</button>` : ''}${branch || item.ship ? `<button type="button" data-fix-action="ship-branch" data-branch="${esc(branch)}">Ship Branch</button>` : ''}</div>`;
}

function renderShip() {
  const status = view.git;
  const files = gitFiles(status);
  const selected = view.ship.selected;
  const steps = view.ship.steps ?? [];
  return `<div class="fix-grid fix-ship-grid">
    <section class="panel fix-panel">
      <div class="panel-head"><div><h2>Ship this branch</h2><span class="muted">${esc(status?.branch || 'Branch unavailable')} → ${esc(view.ship.target || status?.defaultBranch || 'target')}</span></div><span class="muted">${files.length} changed</span></div>
      <div class="panel-inner fix-form">
        ${!status ? `<p class="empty">${view.gitLoading ? 'Loading local status…' : 'This repository has no local mapping.'}</p>${view.gitError ? `<p class="fix-inline-error">${esc(view.gitError)}</p>` : ''}` : `
          <div class="fix-ship-meta"><span class="fix-context-item"><span class="fix-label">Current branch</span><code>${esc(status.branch || '—')}</code></span><span class="fix-context-item"><span class="fix-label">Upstream</span><code>${esc(status.upstream || '—')}</code>${status.ahead || status.behind ? ` <span class="muted">${status.ahead ? '↑' + status.ahead : ''}${status.behind ? '↓' + status.behind : ''}</span>` : ''}</span><span class="fix-context-item"><span class="fix-label">Default</span><code>${esc(status.defaultBranch || '—')}</code></span></div>
          ${status.conflicts?.length ? `<div class="fix-conflict"><strong>Merge conflict</strong><p>${esc(status.conflicts.join(', '))}</p><button type="button" data-fix-action="abort-merge">Abort Merge</button></div>` : ''}
          <div class="fix-files-head"><span>Changed files</span><button type="button" class="text-button" data-fix-action="select-all-files">${selected.size === files.length ? 'Clear all' : 'Select all'}</button></div>
          <div class="fix-file-list">${files.length ? files.map(/** @param {any} file */ file => `<label class="fix-file-row"><input type="checkbox" data-fix-field="ship-file" data-path="${esc(file.path)}" ${selected.has(file.path) ? 'checked' : ''}><code>${esc(file.path)}</code><span class="tag ${file.untracked ? 'accent' : file.status === 'M' ? 'warn' : ''}">${esc(file.untracked ? 'untracked' : file.status)}</span></label>`).join('') : '<p class="empty">No changed files.</p>'}</div>
          <details class="fix-diff-details"${status.diff ? '' : ' hidden'}><summary>Working-tree diff</summary><pre class="fix-diff">${formatDiff(status.diff || '')}</pre></details>
          <label class="fix-field"><span>Target branch</span><select id="fix-target" data-fix-field="target">${[...new Set([status.defaultBranch, view.ship.target, ...(status.branches ?? [])].filter(Boolean))].map(name => `<option value="${esc(name)}"${name === (view.ship.target || status.defaultBranch) ? ' selected' : ''}>${esc(name)}${name === status.defaultBranch ? ' (default)' : ''}</option>`).join('')}</select></label>
          <div class="fix-toggle-row"><label class="fix-check"><input type="checkbox" data-fix-field="ship-commit" ${view.ship.commit ? 'checked' : ''}> Commit</label><label class="fix-check"><input type="checkbox" data-fix-field="ship-merge" ${view.ship.merge ? 'checked' : ''}> Merge into target</label><label class="fix-check"><input type="checkbox" data-fix-field="ship-push" ${view.ship.push ? 'checked' : ''}> Push to origin</label></div>
          <div class="fix-message-head"><span>Commit message</span><button type="button" data-fix-action="generate-message" ${view.ship.messageRunning || !status.diff ? 'disabled' : ''}>${view.ship.messageRunning ? 'Generating…' : 'Generate with AI'}</button>${view.ship.messageRunning ? '<button type="button" data-fix-action="stop-message">Stop</button>' : ''}</div>
          <textarea id="fix-commit-message" data-fix-field="message" rows="4" placeholder="fix: explain why this change is needed">${esc(view.ship.message)}</textarea>
          <div class="header-actions fix-actions"><button type="button" class="primary" data-fix-action="ship" ${view.ship.running || (view.ship.commit && (!view.ship.message.trim() || !files.length)) ? 'disabled' : ''}>Commit, Merge & Push</button></div>
          ${view.ship.error ? `<p class="fix-inline-error">${esc(view.ship.error)}</p>` : ''}
        `}
      </div>
    </section>
    <section class="panel fix-panel">
      <div class="panel-head"><h2>Pipeline</h2><span class="muted">${view.ship.running ? 'Running…' : view.ship.result?.ok ? 'Complete' : 'Ready to start'}</span></div>
      <div class="panel-inner">
        ${steps.length ? `<ol class="fix-steps">${steps.map(/** @param {any} step */ step => `<li class="${step.ok ? 'ok' : 'bad'}"><span class="fix-step-mark">${step.ok ? '✓' : '×'}</span><div><strong>${esc(step.step || 'step')}</strong><p>${esc(step.message || '')}</p>${step.output ? `<pre>${esc(truncate(step.output, 6000))}</pre>` : ''}</div></li>`).join('')}</ol>` : '<p class="empty">The pipeline reports each stage here.</p>'}
        ${view.ship.result?.conflicts?.length ? `<div class="fix-conflict"><strong>Conflicts</strong><p>${esc(view.ship.result.conflicts.join(', '))}</p><button type="button" data-fix-action="abort-merge">Abort Merge</button></div>` : ''}
        ${view.ship.result?.commit?.sha ? `<div class="copy-row"><code>${esc(view.ship.result.commit.sha)}</code><button type="button" data-copy="${esc(view.ship.result.commit.sha)}">Copy SHA</button></div>` : ''}
      </div>
    </section>
  </div>`;
}

function syncHash() {
  if (!view.repo) return;
  const params = new URLSearchParams({ repo: view.repo, mode: view.mode });
  if (view.issueUrl) params.set('issue', view.issueUrl);
  const next = '#fix?' + params.toString();
  if (location.hash !== next) history.replaceState(null, '', next);
}

function startMode(mode) {
  if (!['issues', 'triage', 'ship'].includes(mode)) return;
  view.mode = mode;
  syncHash();
  renderShell();
  if (mode === 'ship') void loadRepoData(view.repo);
}

async function ensureAiReady() {
  if (!view.ai) await loadAiStatus();
  if (!aiReachable()) {
    localNotice('Configure local AI before using this action.', 'error');
    return false;
  }
  return true;
}

function loadAiStatus(force = false) {
  if (aiStatusTask) return aiStatusTask;
  view.aiLoading = true;
  if (force) view.ai = undefined;
  renderShell();
  aiStatusTask = (async () => {
    try {
      const status = await getAiStatus(force);
      if (status?.error) {
        view.ai = undefined;
        view.aiError = status.error;
      } else {
        view.ai = status;
        view.aiError = '';
      }
    } catch {
      view.ai = undefined;
      view.aiError = 'Local AI status could not be loaded.';
    } finally {
      view.aiLoading = false;
      aiStatusTask = null;
      renderShell();
    }
  })();
  return aiStatusTask;
}

async function loadWorkspace() {
  if (view.workspaceLoading) return;
  view.workspaceLoading = true;
  try {
    const result = await api('/api/git/workspace');
    if (result?.error) view.workspaceError = result.error;
    else view.workspace = result;
  } catch {
    view.workspaceError = 'Could not read the local workspace.';
  } finally {
    view.workspaceLoading = false;
    if (!view.repo) {
      view.repo = view.context.repo || view.workspace?.repos?.[0]?.repo || getData()?.github?.repos?.[0]?.fullName || '';
    }
    renderShell();
  }
}

/** @param {string} repo */
async function loadRepoData(repo) {
  if (!repo) return;
  const version = ++repoRequest;
  view.gitLoading = true;
  view.gitError = '';
  view.issuesError = '';
  view.issueError = '';
  try {
    const [git, issueResult] = await Promise.all([
      api('/api/git/status?' + new URLSearchParams({ repo })).catch(() => ({ error: 'Local repository is not mapped.' })),
      api('/api/issues?' + new URLSearchParams({ repo, state: 'open' })).catch(() => ({ issues: [], error: 'Open issues could not be loaded.' }))
    ]);
    if (version !== repoRequest || repo !== view.repo) return;
    if (git?.error) {
      view.git = undefined;
      view.gitError = git.error;
    } else {
      view.git = git;
      view.gitError = '';
      view.ship.target = view.ship.target || git.defaultBranch || 'main';
      const paths = new Set(changedPaths(git));
      if (!view.ship.selected.size) view.ship.selected = paths;
      else view.ship.selected = new Set([...view.ship.selected].filter(path => paths.has(path)));
    }
    if (issueResult?.error) {
      view.issues = [];
      view.issuesError = issueResult.error;
    } else {
      view.issues = issueResult.issues ?? [];
    }
    if (!view.ai && !view.aiLoading) void loadAiStatus();
    if (view.issueUrl) void loadIssueDetail(view.issueUrl);
    mergeSuggestedPaths();
  } finally {
    view.gitLoading = false;
    if (version === repoRequest) renderShell();
  }
}

/** @param {string} url */
async function loadIssueDetail(url) {
  if (!url) {
    view.issueDetail = null;
    return;
  }
  view.issueError = '';
  try {
    const result = await api('/api/issue?' + new URLSearchParams({ url }));
    if (result?.error) {
      view.issueDetail = null;
      view.issueError = result.error;
    } else {
      view.issueDetail = result;
      mergeSuggestedPaths();
    }
  } catch {
    view.issueDetail = null;
    view.issueError = 'Could not load the issue body.';
  }
  renderShell();
}

function selectIssue(url) {
  view.issueUrl = url;
  view.issueDetail = null;
  view.analysis = '';
  view.proposal = null;
  view.applied = '';
  syncHash();
  renderShell();
  if (url) void loadIssueDetail(url);
}

function setRepo(repo) {
  if (!repo || repo === view.repo) return;
  view.repo = repo;
  view.git = undefined;
  view.gitError = '';
  view.issues = [];
  view.issueUrl = '';
  view.issueDetail = null;
  view.analysis = '';
  view.proposal = null;
  view.triage = '';
  view.triageData = null;
  view.ship = { ...view.ship, selected: new Set(), message: '', steps: [], result: null, error: '', target: '' };
  syncHash();
  renderShell();
  void loadRepoData(repo);
}

/** Load the selected source files for model context. */
async function selectedSourceFiles() {
  const paths = view.filePaths.slice(0, 8);
  const results = await Promise.all(paths.map(async path => {
    try {
      const result = await api('/api/git/file?' + new URLSearchParams({ repo: view.repo, path }));
      return result && !result.error && typeof result.content === 'string' ? { path, content: truncate(result.content, 24_000) } : null;
    } catch {
      return null;
    }
  }));
  return results.filter(Boolean);
}

function buildIssuePrompt(sourceFiles = []) {
  const detail = view.issueDetail?.issue;
  const comments = (view.issueDetail?.comments ?? []).map(/** @param {any} comment */ comment => ({
    author: comment.author, body: truncate(text(comment.body), 1600)
  }));
  return `Repository: ${view.repo}
Issue: ${detail?.title || issueTitle()}
Issue body: ${truncate(detail ? text(detail.body) : '', 6000)}
Comments: ${JSON.stringify(comments)}
Custom log: ${truncate(view.log, 6000)}
Relevant files: ${view.filePaths.join(', ') || 'none'}
Selected source files:
${sourceFiles.map(file => `--- ${file.path} ---\n${file.content}`).join('\n\n') || 'No source contents were loaded.'}
Working-tree diff:
${truncate(view.git?.diff || '', 20_000)}

Return strict JSON only with this shape:
{"summary":"short root-cause diagnosis","files":[{"path":"relative/path","content":"complete new file content","reason":"why"}],"patch":"optional unified diff","verification":"command to run","neededFiles":["optional paths whose contents are required"]}
Do not invent file paths. Only include files you can change with confidence. Do not wrap JSON in markdown.`;
}

async function analyze() {
  if (view.analysisRunning) return;
  if (!view.repo) { localNotice('Choose a local repository first.', 'error'); return; }
  if (!view.issueUrl && !view.log.trim()) { localNotice('Pick an issue or paste a bug report first.', 'error'); return; }
  if (!(await ensureAiReady())) return;
  view.analysisRunning = true;
  view.analysis = '';
  view.analysisError = '';
  view.proposal = null;
  view.applied = '';
  const controller = new AbortController();
  view.analysisAbort = controller;
  renderShell();
  try {
    mergeSuggestedPaths();
    const sourceFiles = await selectedSourceFiles();
    const result = await streamAi({
      messages: [
        { role: 'system', content: 'You are a senior software engineer working in a local Git repository. Diagnose the root cause and propose a small, complete fix. Return strict JSON only. Never include raw HTML.' },
        { role: 'user', content: buildIssuePrompt(sourceFiles) }
      ],
      temperature: 0.2,
      maxTokens: 3000,
      json: true
    }, {
      signal: controller.signal,
      onDelta: chunk => {
        if (controller.signal.aborted) return;
        view.analysis += chunk;
        const node = view.container?.querySelector('#fix-analysis-text');
        if (node) node.innerHTML = formatAiText(view.analysis);
      }
    });
    if (result.aborted || controller.signal.aborted) {
      view.analysisError = 'Analysis stopped.';
      return;
    }
    if (result.error) {
      view.analysisError = result.error;
      return;
    }
    view.analysis = result.text || view.analysis;
    const parsed = parseJson(view.analysis);
    if (parsed && (Array.isArray(parsed.files) || parsed.summary)) {
      view.proposal = parsed;
    } else {
      view.analysisError = 'The model did not return the requested JSON proposal. The diagnosis is still shown above.';
    }
  } catch {
    view.analysisError = 'The local model stopped before returning a proposal.';
  } finally {
    view.analysisRunning = false;
    view.analysisAbort = null;
    renderShell();
  }
}

/** @param {string} raw */
function parseJson(raw) {
  const candidate = String(raw ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try { return JSON.parse(candidate.slice(start, end + 1)); } catch { return null; }
    }
    return null;
  }
}

async function applyProposal() {
  const files = (view.proposal?.files ?? []).filter(/** @param {any} file */ file =>
    file && typeof file.path === 'string' && file.path && typeof file.content === 'string'
  );
  const patch = typeof view.proposal?.patch === 'string' ? view.proposal.patch.trim() : '';
  if (!files.length && !patch) { localNotice('There are no complete proposed files or diff to apply.', 'error'); return; }
  view.busy = 'apply';
  renderShell();
  try {
    const payload = { repo: view.repo };
    if (files.length) payload.files = files.map(/** @param {any} file */ file => ({ path: file.path, content: file.content }));
    else payload.patches = [patch];
    const result = await postJSON('/api/git/apply', payload);
    if (result?.error) {
      localNotice(result.error, 'error');
      return;
    }
    view.applied = 'Changes applied. Review the new diff before shipping.';
    localNotice('Changes applied.', 'success');
    await loadRepoData(view.repo);
  } catch {
    localNotice('The local server did not confirm the file write.', 'error');
  } finally {
    view.busy = '';
    renderShell();
  }
}

async function revertChanges() {
  view.busy = 'revert';
  renderShell();
  try {
    const result = await postJSON('/api/git/apply', { repo: view.repo, revert: true });
    if (result?.error) localNotice(result.error, 'error');
    else {
      view.applied = 'Last applied proposal reverted.';
      localNotice('Last applied proposal reverted.', 'success');
      await loadRepoData(view.repo);
    }
  } catch {
    localNotice('The local server did not confirm the revert.', 'error');
  } finally {
    view.busy = '';
    renderShell();
  }
}

async function runCheck() {
  if (view.checkRunning) return;
  view.checkRunning = true;
  view.checkOutput = '';
  view.checkError = '';
  renderShell();
  try {
    const result = await postJSON('/api/git/run-check', { repo: view.repo, command: view.checkCommand.trim() || 'npm test', confirm: true });
    if (result?.error) view.checkError = result.error;
    else {
      view.checkOutput = result.output || '(no output)';
      if (result.timedOut) view.checkError = 'The check timed out.';
      else if (result.code !== 0) view.checkError = 'The check exited with code ' + result.code + '.';
    }
  } catch {
    view.checkError = 'The check could not be started.';
  } finally {
    view.checkRunning = false;
    renderShell();
  }
}

async function startTriage() {
  if (view.triageRunning) return;
  if (!view.repo) return;
  if (!(await ensureAiReady())) return;
  view.triageRunning = true;
  view.triage = '';
  view.triageData = null;
  view.triageError = '';
  const controller = new AbortController();
  view.triageAbort = controller;
  renderShell();
  try {
    const [git, issues, actions, releases] = await Promise.all([
      api('/api/git/status?' + new URLSearchParams({ repo: view.repo })).catch(() => view.git ?? { error: 'Local repository is not mapped.' }),
      api('/api/issues?' + new URLSearchParams({ repo: view.repo, state: 'open' })).catch(() => ({ issues: [] })),
      api('/api/actions?' + new URLSearchParams({ repo: view.repo })).catch(() => ({ runs: [] })),
      api('/api/releases?' + new URLSearchParams({ repo: view.repo })).catch(() => ({ releases: [] }))
    ]);
    const hub = getData()?.github;
    const prs = (hub?.prs ?? []).filter(/** @param {any} pr */ pr => pr.repo?.toLowerCase() === view.repo.toLowerCase() && pr.state === 'open');
    const runs = (actions.runs ?? actions.catalog?.runs ?? []).filter(/** @param {any} run */ run =>
      ['failure', 'timed_out', 'action_required', 'startup_failure', 'cancelled'].includes(run.conclusion)
    ).slice(0, 12).map(/** @param {any} run */ run => ({ id: run.id, name: run.name, branch: run.branch, url: run.html_url, conclusion: run.conclusion }));
    const latestRelease = (releases.releases ?? []).find(/** @param {any} release */ release => !release.draft);
    const payload = {
      repo: view.repo,
      local: git?.error ? { mapped: false, error: git.error } : {
        mapped: true, path: git.path, branch: git.branch, defaultBranch: git.defaultBranch,
        ahead: git.ahead, behind: git.behind, dirty: gitFiles(git).map(file => file.path), conflicts: git.conflicts ?? []
      },
      issues: (issues.issues ?? []).slice(0, 20).map(/** @param {any} issue */ issue => ({ number: issue.number, title: issue.title, url: issue.url, labels: issue.labels, comments: issue.comments, updatedAt: issue.updatedAt })),
      pullRequests: prs.slice(0, 20).map(/** @param {any} pr */ pr => ({ number: pr.number, title: pr.title, url: pr.url, draft: pr.draft, updatedAt: pr.updatedAt })),
      failingRuns: runs,
      latestRelease: latestRelease ? { tag: latestRelease.tag, name: latestRelease.name, publishedAt: latestRelease.publishedAt } : null,
      dashboardFailures: (hub?.failures ?? []).filter(/** @param {string} url */ url => prs.some(/** @param {any} pr */ pr => pr.url === url)).length
    };
    const result = await streamAi({
      messages: [
        { role: 'system', content: 'You are a pragmatic maintainer. Triage the repository using only the supplied facts. Return strict JSON only with keys critical, ready, stale, next. Each value is an array of objects {title,detail,issueUrl?,branch?}. critical=broken or high priority; ready=ship or merge; stale=cleanup; next=exactly three recommended actions. Never include raw HTML.' },
        { role: 'user', content: JSON.stringify(payload) }
      ],
      temperature: 0.2,
      maxTokens: 2200,
      json: true
    }, {
      signal: controller.signal,
      onDelta: chunk => {
        if (controller.signal.aborted) return;
        view.triage += chunk;
        const node = view.container?.querySelector('#fix-triage-text');
        if (node) node.innerHTML = formatAiText(view.triage);
      }
    });
    if (result.aborted || controller.signal.aborted) {
      view.triageError = 'Triage stopped.';
      return;
    }
    if (result.error) {
      view.triageError = result.error;
      return;
    }
    view.triage = result.text || view.triage;
    const parsed = parseJson(view.triage);
    if (parsed && (Array.isArray(parsed.critical) || Array.isArray(parsed.next))) view.triageData = parsed;
    else view.triageError = 'The model did not return structured triage data. The report is shown below.';
  } catch {
    view.triageError = 'Triage failed before a report was returned.';
  } finally {
    view.triageRunning = false;
    view.triageAbort = null;
    renderShell();
  }
}

function parseTriageText() {
  if (view.triageData || !view.triage) return;
  const parsed = parseJson(view.triage);
  if (parsed) view.triageData = parsed;
}

function triageFix(issue, title) {
  startMode('issues');
  if (issue) {
    view.issueUrl = issue;
    void loadIssueDetail(issue);
  } else if (title) {
    view.log = title;
    mergeSuggestedPaths();
  }
  renderShell();
}

function shipBranch(branch) {
  startMode('ship');
  if (branch) view.ship.target = branch;
  renderShell();
}

async function generateMessage() {
  if (view.ship.messageRunning) return;
  if (!view.git?.diff) { view.ship.error = 'There is no working-tree diff to summarize.'; renderShell(); return; }
  if (!(await ensureAiReady())) { view.ship.error = 'Configure local AI before generating a message.'; renderShell(); return; }
  view.ship.messageRunning = true;
  view.ship.error = '';
  const controller = new AbortController();
  view.ship.messageAbort = controller;
  renderShell();
  try {
    const result = await streamAi({
      messages: [
        { role: 'system', content: 'Write one Conventional Commit message for this diff. Use imperative mood. Return only the message, with a short subject and an optional body.' },
        { role: 'user', content: truncate(view.git.diff, 50_000) }
      ],
      temperature: 0.2,
      maxTokens: 220
    }, {
      signal: controller.signal,
      onDelta: chunk => {
        if (controller.signal.aborted) return;
        view.ship.message += chunk;
        const node = view.container?.querySelector('#fix-commit-message');
        if (node instanceof HTMLTextAreaElement) node.value = view.ship.message;
      }
    });
    if (result.aborted || controller.signal.aborted) view.ship.error = 'Message generation stopped.';
    else if (result.error) view.ship.error = result.error;
    else {
      view.ship.message = (result.text || view.ship.message).trim().replace(/^```(?:\w+)?\s*/i, '').replace(/```$/i, '').trim();
    }
  } catch {
    view.ship.error = 'The local model did not return a commit message.';
  } finally {
    view.ship.messageRunning = false;
    view.ship.messageAbort = null;
    renderShell();
  }
}

function syncShipButton() {
  const button = view.container?.querySelector('[data-fix-action="ship"]');
  if (!(button instanceof HTMLButtonElement)) return;
  button.disabled = view.ship.running || (view.ship.commit && (!view.ship.message.trim() || !gitFiles(view.git).length));
}

async function runShip() {
  if (view.ship.running) return;
  if (view.ship.commit && !view.ship.message.trim()) { view.ship.error = 'Write or generate a commit message first.'; renderShell(); return; }
  if (view.ship.commit && !view.ship.selected.size) { view.ship.error = 'Select at least one changed file.'; renderShell(); return; }
  view.ship.running = true;
  view.ship.error = '';
  view.ship.result = null;
  view.ship.steps = [{ step: 'preflight', ok: true, message: 'Starting the shipping pipeline…' }];
  renderShell();
  try {
    const result = await postJSON('/api/git/commit-merge-push', {
      repo: view.repo,
      message: view.ship.message.trim(),
      files: [...view.ship.selected],
      all: view.ship.selected.size === gitFiles(view.git).length,
      targetBranch: view.ship.target.trim(),
      commit: view.ship.commit,
      merge: view.ship.merge,
      push: view.ship.push
    });
    if (result?.error) view.ship.error = result.error;
    else {
      view.ship.result = result;
      view.ship.steps = result.steps ?? view.ship.steps;
      if (result.conflicts?.length) view.ship.error = 'Merge stopped with conflicts. Resolve them or abort the merge.';
    }
    await loadRepoData(view.repo);
  } catch {
    view.ship.error = 'The shipping pipeline did not return a result. Check the server log before retrying.';
  } finally {
    view.ship.running = false;
    renderShell();
  }
}

async function abortMerge() {
  view.busy = 'abort-merge';
  renderShell();
  try {
    const result = await postJSON('/api/git/abort-merge', { repo: view.repo });
    if (result?.error) view.ship.error = result.error;
    else {
      view.ship.error = '';
      view.ship.steps = result.steps ?? [];
      view.ship.result = result;
      await loadRepoData(view.repo);
    }
  } catch {
    view.ship.error = 'The merge could not be aborted.';
  } finally {
    view.busy = '';
    renderShell();
  }
}

async function linkPath() {
  if (!view.linkPath.trim()) return;
  view.busy = 'link';
  renderShell();
  try {
    const result = await postJSON('/api/git/workspace', { action: 'map', repo: view.repo, path: view.linkPath.trim() });
    if (result?.error) view.workspaceError = result.error;
    else {
      view.linkOpen = false;
      view.workspaceError = '';
      await loadWorkspace();
      await loadRepoData(view.repo);
    }
  } catch {
    view.workspaceError = 'The local folder could not be linked.';
  } finally {
    view.busy = '';
    renderShell();
  }
}

async function cloneRepo() {
  view.busy = 'clone';
  renderShell();
  try {
    const result = await postJSON('/api/git/workspace', { action: 'clone', repo: view.repo });
    if (result?.error) view.workspaceError = result.error;
    else {
      await loadWorkspace();
      await loadRepoData(view.repo);
    }
  } catch {
    view.workspaceError = 'The repository could not be cloned.';
  } finally {
    view.busy = '';
    renderShell();
  }
}

async function openSettings() {
  try {
    const mod = await import('../ai-ui.js');
    if (typeof mod.openAiSettings === 'function') {
      mod.openAiSettings();
      return;
    }
  } catch { /* fall through to a visible control */ }
  const trigger = document.querySelector('[data-ai-action="settings"], #ai-settings-open, #ai-pill-settings');
  if (trigger instanceof HTMLElement) trigger.click();
  else localNotice('Open AI settings from the top bar to configure a provider.', 'error');
}

/** @param {Event} event */
function onClick(event) {
  const button = /** @type {HTMLElement | null} */ (/** @type {Element} */ (event.target)).closest('[data-fix-action]');
  if (!(button instanceof HTMLElement)) return;
  const action = button.dataset.fixAction ?? '';
  if (action === 'mode') { startMode(button.dataset.mode ?? 'issues'); return; }
  if (action === 'refresh') { void loadWorkspace().then(() => loadRepoData(view.repo)); return; }
  if (action === 'refresh-ai') { void loadAiStatus(true); return; }
  if (action === 'configure-ai') { void openSettings(); return; }
  if (action === 'link-open') { view.linkOpen = true; renderShell(); return; }
  if (action === 'link-cancel') { view.linkOpen = false; view.workspaceError = ''; renderShell(); return; }
  if (action === 'link-save') { void linkPath(); return; }
  if (action === 'clone') { void cloneRepo(); return; }
  if (action === 'load-issue') {
    const input = /** @type {HTMLInputElement | null} */ (view.container?.querySelector('#fix-issue-url'));
    const url = input?.value.trim() ?? view.issueUrl;
    selectIssue(url);
    return;
  }
  if (action === 'add-file') {
    const input = /** @type {HTMLInputElement | null} */ (view.container?.querySelector('#fix-file-input'));
    const paths = (input?.value ?? '').split(',').map(path => path.trim()).filter(Boolean);
    view.filePaths = [...new Set([...view.filePaths, ...paths])].slice(0, 20);
    if (input) input.value = '';
    renderShell();
    return;
  }
  if (action === 'remove-file') {
    view.filePaths = view.filePaths.filter(path => path !== button.dataset.path);
    renderShell();
    return;
  }
  if (action === 'analyze') { void analyze(); return; }
  if (action === 'stop-analysis') { view.analysisAbort?.abort(); return; }
  if (action === 'clear-analysis') { view.analysis = ''; view.proposal = null; view.analysisError = ''; view.applied = ''; renderShell(); return; }
  if (action === 'apply') { void applyProposal(); return; }
  if (action === 'revert') { void revertChanges(); return; }
  if (action === 'run-check') { void runCheck(); return; }
  if (action === 'triage') { void startTriage(); return; }
  if (action === 'stop-triage') { view.triageAbort?.abort(); return; }
  if (action === 'triage-fix') { triageFix(button.dataset.issue ?? '', button.dataset.title ?? ''); return; }
  if (action === 'ship-branch') { shipBranch(button.dataset.branch ?? ''); parseTriageText(); return; }
  if (action === 'select-all-files') {
    const files = gitFiles(view.git);
    view.ship.selected = view.ship.selected.size === files.length ? new Set() : new Set(files.map(file => file.path));
    renderShell();
    return;
  }
  if (action === 'generate-message') { void generateMessage(); return; }
  if (action === 'stop-message') { view.ship.messageAbort?.abort(); return; }
  if (action === 'ship') { void runShip(); return; }
  if (action === 'abort-merge') { void abortMerge(); return; }
}

/** @param {Event} event */
function onChange(event) {
  const target = /** @type {HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement} */ (event.target);
  if (target.id === 'fix-repo') { setRepo(target.value); return; }
  if (target.id === 'fix-issue-select') { selectIssue(target.value); return; }
  if (target.dataset.fixField === 'ship-file') {
    if (target instanceof HTMLInputElement) {
      if (target.checked) view.ship.selected.add(target.dataset.path ?? '');
      else view.ship.selected.delete(target.dataset.path ?? '');
      syncShipButton();
    }
    return;
  }
  if (target.dataset.fixField === 'ship-commit') { view.ship.commit = /** @type {HTMLInputElement} */ (target).checked; syncShipButton(); return; }
  if (target.dataset.fixField === 'ship-merge') { view.ship.merge = /** @type {HTMLInputElement} */ (target).checked; return; }
  if (target.dataset.fixField === 'ship-push') { view.ship.push = /** @type {HTMLInputElement} */ (target).checked; return; }
  if (target.dataset.fixField === 'target') { view.ship.target = target.value; return; }
  if (target.dataset.fixField === 'message') { view.ship.message = target.value; return; }
  if (target.dataset.fixField === 'link-path') { view.linkPath = target.value; return; }
  if (target.dataset.fixField === 'check-command') { view.checkCommand = target.value; return; }
}

/** @param {Event} event */
function onInput(event) {
  const target = /** @type {HTMLInputElement | HTMLTextAreaElement} */ (event.target);
  if (target.dataset.fixField === 'log') { view.log = target.value; return; }
  if (target.dataset.fixField === 'issue-url') { view.issueUrl = target.value.trim(); return; }
  if (target.dataset.fixField === 'link-path') { view.linkPath = target.value; return; }
  if (target.dataset.fixField === 'check-command') { view.checkCommand = target.value; return; }
  if (target.dataset.fixField === 'target') { view.ship.target = target.value; return; }
  if (target.dataset.fixField === 'message') { view.ship.message = target.value; syncShipButton(); return; }
}

export function initFixView() {
  if (initialized) return;
  initialized = true;
  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener('input', onInput);
}

/**
 * @param {HTMLElement} container
 * @param {{ repo?: string, mode?: string, issue?: string, failureContext?: any, autoRun?: boolean, nonce?: number }} [context]
 */
export function renderFixView(container, context = {}) {
  initFixView();
  const previousRepo = view.repo;
  const previousNonce = view.nonce;
  view.container = container;
  view.context = context;
  view.nonce = Number(context.nonce ?? 0);
  view.mode = ['issues', 'triage', 'ship'].includes(context.mode ?? '') ? /** @type {any} */ (context.mode) : view.mode;
  if (context.repo) view.repo = context.repo;
  if (!view.repo) view.repo = getData()?.github?.repos?.[0]?.fullName || '';
  if (context.issue) view.issueUrl = context.issue;
  if (context.failureContext) {
    const failure = context.failureContext;
    view.log = typeof failure === 'string' ? failure : [failure.repo, failure.runName || failure.name, failure.url, failure.message].filter(Boolean).join('\n');
  }
  if (context.mode) syncHash();
  renderShell();
  if (!view.workspace && !view.workspaceLoading) {
    void loadWorkspace().then(() => {
      if (view.repo && (view.repo !== previousRepo || !view.git)) void loadRepoData(view.repo);
    });
  } else if (view.repo && (view.repo !== previousRepo || (!view.git && !view.gitLoading))) {
    void loadRepoData(view.repo);
  }
  if (!view.ai && !view.aiLoading) void loadAiStatus();
  if (view.issueUrl && !view.issueDetail) void loadIssueDetail(view.issueUrl);
  if (context.autoRun && view.mode === 'triage' && previousNonce !== view.nonce && autoTriageNonce !== view.nonce) {
    autoTriageNonce = view.nonce;
    void startTriage();
  }
}
