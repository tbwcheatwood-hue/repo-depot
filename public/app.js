import { portfolioScreens } from './portfolio-ui.js';
import { deploymentScreen } from './deployments-ui.js';

const $ = selector => document.querySelector(selector);
const main = $('#main');
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const fmt = value => typeof value === 'number' ? value.toLocaleString() : '—';
const safeLink = value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'github.com' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
};
const link = (url, text) => safeLink(url) ? `<a class="text-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)} ↗</a>` : '';
const tag = (text, kind = '') => `<span class="tag ${kind}">${esc(text)}</span>`;
const empty = message => `<p class="empty">${esc(message)}</p>`;
const label = { today: 'Today', repositories: 'Repositories', 'pull-requests': 'Pull requests', actions: 'Actions', issues: 'Issues', releases: 'Releases', deployments: 'Deployments' };
const prName = pr => pr.repo?.split('/').at(-1) ?? '';
const dataDate = value => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Unavailable';
let data;
let repoFilter = '', repoScope = 'all', repoMode = 'grid', queue = 'open', prScope = 'open', prTab = 'Overview';
let selection, selectionURL;
let actionsState, actionTarget, actionVersion = 0;
let workflowFilter = 'all', runFilter = 'all', pendingWrite, writeBusy = false;
let generation = 0;
let bootError;

async function api(path, opts) {
  const response = await fetch(path, opts);
  const result = await response.json();
  if (!response.ok) return { error: result.error ?? 'Request failed.' };
  return result;
}

function route() {
  const [page, args] = location.hash.slice(1).split('?');
  return { page: Object.hasOwn(label, page) ? page : 'today', params: new URLSearchParams(args) };
}
function go(page, params = {}) {
  const query = new URLSearchParams(params).toString();
  const hash = '#' + page + (query ? '?' + query : '');
  if (location.hash === hash) render();
  else location.hash = hash;
}
function openPR(url) {
  const parsed = safeLink(url);
  if (!parsed || !/^\/[^/]+\/[^/]+\/pull\/[1-9]\d*(?:\/(?:files|checks|commits))?\/?$/.test(new URL(parsed).pathname)) {
    $('#announce').textContent = 'Enter a valid GitHub pull request URL.';
    return false;
  }
  prTab = 'Overview';
  go('pull-requests', { url: parsed });
  return true;
}
const openPRs = () => data.github.prs.filter(pr => pr.state === 'open');

function item({ title, meta, icon = '⑂', badge, warn, action, value, selected }) {
  return `<button type="button" class="item${selected ? ' selected' : ''}" data-action="${action}" data-value="${esc(value)}">
    <span class="symbol${warn ? ' warn' : ''}" aria-hidden="true">${icon}</span>
    <span><strong>${esc(title)}</strong><small class="muted">${esc(meta)}</small></span>
    <span>${badge ? tag(badge, warn ? 'warn' : '') : '›'}</span></button>`;
}
function prItem(pr, preferred) {
  const bad = data.github.failures.includes(pr.url);
  return item({ title: pr.title, meta: prName(pr) + ' #' + pr.number + (pr.author ? ' · ' + pr.author : ''),
    badge: bad ? 'CI failure' : pr.draft ? 'Draft' : pr.state === 'closed' ? 'Closed' : '',
    warn: bad, action: 'pr', value: pr.url, selected: preferred === pr.url });
}
function tile(title, value, detail, icon, action, key) {
  return `<button type="button" class="tile" data-action="${action}" data-value="${key}"><span class="tile-head"><span>${title}</span><span aria-hidden="true">${icon}</span></span><strong>${fmt(value)}</strong><small>${detail}</small></button>`;
}
function header(title, description, actions = '') {
  return `<div class="page-head"><div><h1>${title}</h1><p class="muted">${esc(description)}</p></div>${actions}</div>`;
}
function sourceBanner() {
  const hub = data.github;
  if (hub.source === 'snapshot') return `<p class="banner">GitHub snapshot from ${esc(dataDate(hub.capturedAt))}. Writes and Actions browsing require a live GitHub connection.</p>`;
  if (hub.source === 'offline') return '<p class="banner">GitHub data unavailable. Connect GitHub CLI and refresh the workspace.</p>';
  return '';
}

function today() {
  const hub = data.github;
  const prs = openPRs();
  const review = prs.filter(pr => hub.reviewRequests.includes(pr.url));
  const failing = prs.filter(pr => hub.failures.includes(pr.url));
  const views = {
    open: { title: 'Open pull requests', count: prs.length, html: prs.map(pr => prItem(pr)).join(''), empty: 'No open pull requests in the loaded set.' },
    checks: { title: 'Observed check failures', count: failing.length, html: failing.map(pr => prItem(pr)).join(''), empty: hub.checksSampled ? 'No failures in the sampled pull requests.' : 'Check coverage is unavailable.' },
    review: { title: 'Review requests', count: review.length, html: review.map(pr => prItem(pr)).join(''), empty: 'No direct review requests in the loaded set.' },
    issues: { title: hub.source === 'live' ? 'Assigned issues' : 'Recent issues', count: hub.issues.length, html: hub.issues.map(issue => safeLink(issue.url) ? `<a class="item" href="${esc(issue.url)}" target="_blank" rel="noopener noreferrer"><span class="symbol">◉</span><span><strong>${esc(issue.title)}</strong><small class="muted">${esc(issue.repo)} #${esc(issue.number)}</small></span><span>↗</span></a>` : '').join(''), empty: 'No issues in the loaded set.' }
  };
  const view = views[queue];
  main.innerHTML = `<section class="hero"><div><div class="eyebrow">${esc(new Intl.DateTimeFormat(undefined,{ weekday:'long', month:'long', day:'numeric' }).format(new Date()))}</div><h1>Today</h1><p class="muted">Pull requests, workflow failures, and assigned issues across your GitHub workspace.</p><button class="primary" data-action="jump">Inspect a pull request ↗</button></div>
  <figure class="figure"><figcaption>PRs by last update · 7 days ending ${esc(hub.capturedAt ? new Date(hub.capturedAt).toLocaleDateString(undefined,{month:'short',day:'numeric'}) : 'today')}</figcaption><canvas id="activity" role="img"></canvas></figure></section>
  ${sourceBanner()}
  <section class="metrics" aria-label="Portfolio metrics">
  ${tile('Repositories', hub.repos.length, 'Connected GitHub catalog', '▤', 'page', 'repositories')}
  ${tile('Open pull requests', prs.length, review.length + ' direct review requests', '⑂', 'queue', 'open')}
  ${tile('Observed check failures', hub.checksSampled ? failing.length : null, hub.checksSampled ? hub.checksSampled + ' open PRs sampled' : 'Coverage unavailable', '◔', 'queue', 'checks')}
  ${tile(hub.source === 'live' ? 'Assigned issues' : 'Recent issues', hub.issues.length, 'Open the Issues dashboard', '◉', 'page', 'issues')}</section>
  <div class="columns"><section class="panel"><div class="panel-head"><h2>${view.title} <span class="muted">${view.count}</span></h2><select id="queue" aria-label="Attention queue">
  ${[['open','Open PRs'],['checks','Check failures'],['review','Review requests'],['issues',hub.source === 'live' ? 'Assigned issues' : 'Recent issues']].map(([key, text]) => `<option value="${key}"${key === queue ? ' selected' : ''}>${text}</option>`).join('')}</select></div>
  ${view.html || empty(view.empty)}</section>
  <section class="panel"><div class="panel-head"><h2>GitHub Actions</h2><button data-action="page" data-value="actions">Open Actions</button></div>
  <div class="panel-inner"><h3>Repos with observed PR failures</h3><p class="muted">Jump to recent runs for a repository.</p></div>
  ${[...new Set(failing.map(pr => pr.repo))].map(repo => item({ title: repo.split('/')[1], meta: failing.filter(pr => pr.repo === repo).length + ' PRs with observed failures', icon: '▷', action: 'actions-repo', value: repo })).join('') || empty('No repositories with observed failures in the loaded set.')}
</section></div>`;
  drawActivity();
}
function drawActivity() {
  const canvas = $('#activity');
  if (!canvas) return;
  const dates = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(data.github.capturedAt ?? Date.now());
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - 6 + i);
    return date;
  });
  const totals = dates.map(date => data.github.prs.filter(pr => pr.updatedAt && new Date(pr.updatedAt).toDateString() === date.toDateString()).length);
  const dayLabels = dates.map(date => date.toLocaleDateString(undefined, { weekday: 'short' }));
  canvas.setAttribute('aria-label', 'PRs by last update: ' + dayLabels.map((day, i) => day + ' ' + totals[i]).join(', '));
  const w = canvas.clientWidth, h = canvas.clientHeight, scale = devicePixelRatio || 1;
  canvas.width = w * scale; canvas.height = h * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  const gap = 10, step = w / totals.length, max = Math.max(1, ...totals);
  ctx.font = '11px system-ui'; ctx.textAlign = 'center';
  totals.forEach((value, i) => {
    const x = i * step + gap / 2, bar = Math.max(3, value / max * (h - 39));
    const col = Math.max(1, step - gap);
    ctx.fillStyle = '#303c28'; ctx.fillRect(x, 12, col, h - 33);
    ctx.fillStyle = i === 6 ? '#d2ed8a' : '#91ad63'; ctx.fillRect(x, h - 21 - bar, col, bar);
    ctx.fillStyle = '#e2ecce';
    ctx.fillText(value, x + col / 2, Math.max(10, h - 26 - bar));
    ctx.fillText(dayLabels[i], x + col / 2, h - 4);
  });
}
function repoListing(params) {
  const target = params.get('repo');
  const repo = data.github.repos.find(row => row.fullName === target);
  main.innerHTML = header('Repositories', `${data.github.repos.length} repositories in your GitHub catalog`) + sourceBanner() +
    (repo ? `<section class="panel repo-summary spacer"><div class="panel-head"><h2>${esc(repo.fullName)}</h2><div class="header-actions"><button data-action="actions-repo" data-value="${esc(repo.fullName)}">Actions</button><button data-action="issues-repo" data-value="${esc(repo.fullName)}">Issues</button><button data-action="release-repo" data-value="${esc(repo.fullName)}">Releases</button><button data-action="deployment-repo" data-value="${esc(repo.fullName)}">Deployments</button>${link(repo.url, 'Open on GitHub')}</div></div><div class="panel-inner"><div class="tags">${tag(repo.visibility ?? 'Visibility unknown')}${tag(repo.branch ?? 'Default branch unknown')}${repo.archived ? tag('Archived') : ''}</div>
    ${repo.description ? `<p>${esc(repo.description)}</p>` : ''}</div>${data.github.prs.filter(pr => pr.repo.toLowerCase() === repo.fullName.toLowerCase()).slice(0,8).map(pr => prItem(pr)).join('')}</section>` : '') +
    `<div class="toolbar spacer"><input id="repo-filter" placeholder="Search repositories" aria-label="Search repositories" value="${esc(repoFilter)}"><select id="repo-scope" aria-label="Repository scope">${[['all','All repositories'],['private','Private'],['public','Public'],['archived','Archived']].map(([key, text]) => `<option value="${key}"${repoScope === key ? ' selected' : ''}>${text}</option>`).join('')}</select>
    <button data-action="mode" data-value="grid" aria-pressed="${repoMode === 'grid'}">▦ Grid</button><button data-action="mode" data-value="table" aria-pressed="${repoMode === 'table'}">☰ List</button></div><div id="repo-results"></div>`;
  repoResults();
}
function repoResults() {
  const results = data.github.repos.filter(repo => {
    const search = repoFilter.trim().toLowerCase();
    return [repo.fullName, repo.description, repo.language].some(value => value?.toLowerCase().includes(search)) &&
      (repoScope === 'all' || (repoScope === 'archived' ? repo.archived : repo.visibility === repoScope));
  });
  $('#repo-results').innerHTML = !results.length ? empty('No repositories match those filters.') :
    repoMode === 'grid' ? `<div class="repo-grid">${results.map(repo => {
      return `<button class="repo-card" data-action="repo" data-value="${esc(repo.fullName)}"><span class="tile-head"><span class="symbol" aria-hidden="true">▤</span><span>${esc(repo.visibility)}</span></span><h3>${esc(repo.name)}</h3><div class="tags">${tag(repo.branch ?? 'Unknown branch')}${repo.archived ? tag('Archived') : ''}</div>
      ${repo.description ? `<p class="muted">${esc(repo.description)}</p>` : ''}</button>`;
    }).join('')}</div>` : `<div class="panel table-scroll"><table><thead><tr><th>Repository</th><th>Visibility</th><th>Default branch</th></tr></thead><tbody>${results.map(repo => `<tr><td><button class="text-button" data-action="repo" data-value="${esc(repo.fullName)}">${esc(repo.fullName)}</button></td><td>${esc(repo.visibility)}</td><td class="code">${esc(repo.branch)}</td></tr>`).join('')}</tbody></table></div>`;
}
function patch(text) {
  return `<pre class="diff">${text.split('\n').map(line => `<b class="${line.startsWith('+') ? 'plus' : line.startsWith('-') ? 'minus' : line.startsWith('@@') ? 'hunk' : ''}">${esc(line) || ' '}</b>`).join('')}</pre>`;
}
function showActions(repo) {
  workflowFilter = 'all';
  runFilter = 'all';
  go('actions', { repo });
}
function runStatus(run) {
  return run.conclusion || run.status || 'unknown';
}
function outcomeTag(status) {
  return tag(status.replaceAll('_', ' '), /fail|error|timed_out|action_required|cancelled/.test(status) ? 'warn' : status === 'success' ? 'good' : '');
}
function rerunButton(repo, run, canWrite) {
  return canWrite && run.canRerun
    ? `<button type="button" data-action="rerun" data-repo="${esc(repo)}" data-value="${run.id}">Rerun failed jobs</button>` : '';
}
async function requestActions(repo, run) {
  const version = ++actionVersion;
  const query = new URLSearchParams({ repo });
  if (run) query.set('id', run);
  if (actionTarget?.repo !== repo) actionsState = {};
  actionTarget = { repo, run };
  const [catalog, detail] = await Promise.all([
    actionsState?.catalog ? Promise.resolve(actionsState.catalog) : api('/api/actions?' + new URLSearchParams({ repo })),
    run ? api('/api/actions?' + query) : undefined
  ]).catch(() => [{ error: 'Could not load GitHub Actions.' }]);
  if (version !== actionVersion) return;
  actionsState = { catalog, detail };
  if (route().page === 'actions') render();
}
function renderRuns() {
  const list = $('#workflow-runs');
  if (!list) return;
  const runs = (actionsState?.catalog?.runs ?? []).filter(run =>
    (workflowFilter === 'all' || String(run.workflow) === workflowFilter) &&
    (runFilter === 'all' || (runFilter === 'failed' ? run.canRerun : runStatus(run) === runFilter)));
  list.innerHTML = runs.map(run => item({
    title: run.title || run.name, meta: run.name + ' · ' + (run.branch || 'unknown branch'),
    icon: run.canRerun ? '×' : '▷', badge: runStatus(run).replaceAll('_', ' '), warn: run.canRerun,
    action: 'actions-run', value: run.id, selected: String(run.id) === actionTarget?.run
  })).join('') || empty('No recent runs match these filters.');
}
function actionDetail(detail) {
  if (!detail) return empty(actionTarget?.run ? 'Loading workflow run…' : 'Select a run to see its jobs and steps.');
  if (detail.error) return empty(detail.error);
  const { run, jobs, repo, canWrite } = detail;
  return `<div class="inspector-title"><div class="header-actions"><span class="eyebrow">${esc(run.name)} · attempt ${run.attempt}</span>${link(run.html_url,'GitHub')}</div>
  <h2 class="pr-title">${esc(run.title || run.name)}</h2><div class="tags">${outcomeTag(runStatus(run))}${tag(run.branch ?? 'Unknown branch')}${tag(run.sha?.slice(0,12) ?? 'Unknown SHA')}</div>
  <div class="toolbar spacer">${rerunButton(repo, run, canWrite)}</div></div>
  <div class="panel-inner"><h3>Jobs</h3><div class="job-list">${jobs.map(job => `<details class="file job"><summary><span>${esc(job.name)}</span>${outcomeTag(runStatus(job))}</summary>
    <p>${link(job.url,'Open job logs')}</p><ol class="steps">${(job.steps ?? []).map(step => `<li><span>${esc(step.name)}</span>${outcomeTag(runStatus(step))}</li>`).join('')}</ol></details>`).join('') || empty('No jobs have reported yet.')}</div></div>`;
}
function renderActions(params) {
  const repo = params.get('repo') || data.github.prs.find(pr => pr.state === 'open')?.repo || data.github.repos[0]?.fullName;
  const run = params.get('run');
  if (repo && (repo !== actionTarget?.repo || run !== actionTarget?.run)) {
    if (actionTarget?.repo !== repo) actionsState = {};
    else if (actionsState) actionsState.detail = undefined;
    void requestActions(repo, run);
  }
  const catalog = actionsState?.catalog;
  const choices = [...new Set([...(repo ? [repo] : []), ...data.github.repos.map(item => item.fullName)])];
  const options = choices.map(name => `<option${name === repo ? ' selected' : ''}>${esc(name)}</option>`).join('');
  const filtered = (id, text, selected) => `<option value="${esc(id)}"${id === selected ? ' selected' : ''}>${esc(text)}</option>`;
  main.innerHTML = header('GitHub Actions', 'Browse workflows, inspect job steps, and rerun failed jobs.') + sourceBanner() +
    `<div class="toolbar spacer"><label for="action-repo">Repository</label><select id="action-repo">${options}</select></div>` +
    (!repo ? empty('Connect GitHub to browse workflows.') : !catalog ? empty('Loading workflows…') : catalog.error ? empty(catalog.error) :
    `<div class="inspector-grid actions-grid"><section class="panel"><div class="panel-head"><h2>Recent runs</h2>${tag(catalog.runs.length + ' loaded')}</div>
      <div class="toolbar run-filters"><select id="workflow-filter" aria-label="Workflow">${filtered('all','All workflows',workflowFilter)}${catalog.workflows.map(flow => filtered(String(flow.id), flow.name,workflowFilter)).join('')}</select>
      <select id="run-filter" aria-label="Run status">${[['all','All results'],['failed','Unsuccessful'],['success','Success'],['in_progress','In progress'],['queued','Queued']].map(([id,text]) => filtered(id,text,runFilter)).join('')}</select></div>
      <div class="pr-list" id="workflow-runs"></div></section><article class="panel">${actionDetail(actionsState.detail)}</article></div>`);
  renderRuns();
}
function openReleaseWrite(action, input) {
  if (writeBusy) return;
  pendingWrite = { action, input };
  const dialog = $('#write-dialog');
  const publish = action === 'release-publish';
  const title = publish ? 'Publish release' : 'Save release draft';
  dialog.innerHTML = `<form id="write-form"><h2 id="write-title">${title}</h2>
    <p class="muted">${esc(input.repo)} · acting as ${esc(input.actor)}</p>
    <p>${esc(input.title)} · ${input.tagMode === 'new' ? 'New tag' : 'Existing tag'} <code>${esc(input.tag)}</code></p>
    <p>Target commit <code>${esc(input.sha)}</code></p>${input.prerelease ? '<p>Marked as a prerelease.</p>' : ''}
    <p>${publish ? 'This release will become visible to anyone with access to the repository.' : 'This draft will be saved on GitHub.'}</p>
    <p id="write-error" role="alert" hidden></p><div class="toolbar spacer"><button type="button" data-action="cancel-write">Cancel</button>
    <button class="primary" id="write-submit">${title}</button></div></form>`;
  dialog.showModal();
}
function openApproval(input) {
  if (writeBusy) return;
  const { repo, run, id, attempt, sha, actor, environment } = input;
  pendingWrite = { action: 'deployment-approve', input: { repo, run, id, attempt, sha, actor, environment } };
  const dialog = $('#write-dialog');
  dialog.innerHTML = `<form id="write-form"><h2 id="write-title">Approve deployment</h2>
    <p class="muted">${esc(repo)} · acting as ${esc(actor)}</p>
    <p><strong>${esc(environment)}</strong> · ${link(input.url,input.title)} · attempt ${attempt}</p>
    <p>Target commit <code>${esc(sha)}</code></p>
    <p>Approving allows this workflow to proceed once its environment protection rules are satisfied.</p>
    <label for="approval-comment">Approval comment</label><textarea id="approval-comment" name="comment" required maxlength="1000" rows="4"></textarea>
    <p id="write-error" role="alert" hidden></p><div class="toolbar spacer">
    <button type="button" data-action="cancel-write">Cancel</button><button class="primary" id="write-submit">Approve deployment</button></div></form>`;
  dialog.showModal();
}
function openWrite(action, value, repo) {
  if (writeBusy) return;
  const dialog = $('#write-dialog');
  const pr = selection;
  const runSource = repo ? route().page === 'actions' ? actionsState?.detail : pr : null;
  const run = runSource?.run ?? runSource?.runs?.find(item => String(item.id) === value);
  const actor = runSource?.viewer ?? pr?.viewer;
  if (!actor || (action === 'rerun' ? !run?.canRerun : pr?.source !== 'live')) return;
  const input = action === 'rerun'
    ? { actor, repo, id: run.id, attempt: run.attempt }
    : { actor, url: pr.url, sha: pr.sha, thread: value };
  pendingWrite = { action, input };
  const title = { review: 'Submit review', reply: 'Reply to thread', rerun: 'Rerun failed jobs', merge: 'Merge pull request' }[action];
  const target = action === 'rerun' ? repo + ' · ' + run.name + ' · attempt ' + run.attempt
    : pr.repo + ' #' + pr.number + (action === 'merge' ? ' → ' + pr.base : '');
  const labelByMethod = { merge: 'Create a merge commit', squash: 'Squash and merge', rebase: 'Rebase and merge', queue: 'Add to GitHub merge queue' };
  const own = pr?.author?.toLowerCase() === actor.toLowerCase();
  const reviewFields = `<label for="review-event">Review outcome</label><select name="event" id="review-event"><option value="COMMENT">Comment</option>${own ? '' : '<option value="APPROVE">Approve</option><option value="REQUEST_CHANGES">Request changes</option>'}</select>`;
  const fields = {
    review: reviewFields + '<label for="write-body">Review message</label><textarea required maxlength="20000" name="body" id="write-body" rows="6"></textarea>',
    reply: '<label for="write-body">Reply</label><textarea required maxlength="20000" name="body" id="write-body" rows="6"></textarea>',
    rerun: '<p>GitHub will rerun failed jobs and their dependent jobs for this workflow.</p>',
    merge: `<label for="write-method">Merge method</label><select name="method" id="write-method">${[...(pr?.mergeMethods ?? []),'queue'].map(method => `<option value="${method}">${labelByMethod[method]}</option>`).join('')}</select><p class="muted">Reviewed head <code>${esc(pr?.sha)}</code></p>`
  }[action];
  dialog.innerHTML = `<form id="write-form"><h2 id="write-title">${title}</h2><p class="muted">${esc(target)} · acting as ${esc(actor)}</p>${fields}
    <p id="write-error" role="alert" class="muted" hidden></p><div class="toolbar spacer"><button type="button" data-action="cancel-write">Cancel</button><button class="primary" id="write-submit">${title}</button></div></form>`;
  dialog.showModal();
}
async function submitWrite(fields) {
  if (!pendingWrite || writeBusy) return;
  const { action, input } = pendingWrite;
  const dialog = $('#write-dialog'), submit = $('#write-submit');
  const errorBox = $('#write-error');
  writeBusy = true;
  submit.disabled = true;
  errorBox.hidden = true;
  const result = await api('/api/write/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, ...Object.fromEntries(fields) })
  }).catch(() => ({ error: 'The result could not be confirmed. Check GitHub before retrying.' }));
  writeBusy = false;
  submit.disabled = false;
  if (result.error) {
    errorBox.textContent = result.error;
    errorBox.hidden = false;
    if (result.error.includes('could not be confirmed')) submit.disabled = true;
    return;
  }
  pendingWrite = null;
  dialog.close();
  const status = $('#notice');
  status.innerHTML = `${esc(result.message)} ${link(result.url,'Open on GitHub')} <button type="button" data-action="dismiss-notice" aria-label="Dismiss">×</button>`;
  status.hidden = false;
  if (action.startsWith('release-')) screens.saved(result);
  else if (action === 'deployment-approve') { deployments.refresh(); render(); }
  else await load(true);
}

function checkRows(pr) {
  const checks = [...(pr.checks ?? []).map(x => [x.name, x.conclusion || x.status, x.html_url ?? x.details_url]),
    ...(pr.runs ?? []).map(x => [x.name, x.conclusion || x.status, x.html_url]),
    ...(pr.statuses ?? []).map(x => [x.context ?? x.name, x.state, x.target_url])];
  const provenance = pr.source === 'snapshot' ? 'Saved workflow runs and commit statuses' : 'Check runs and statuses for the PR head';
  const workflowRuns = pr.source === 'live' && pr.runs?.length ? '<h3>Workflow runs</h3>' + pr.runs.map(run =>
    `<div class="check-line"><span>${link(run.html_url,run.name)} ${outcomeTag(runStatus(run))}</span>${rerunButton(pr.repo,run,pr.canWrite)}</div>`).join('') : '';
  return workflowRuns + `<p class="muted">${provenance}${pr.sha ? ' · ' + esc(pr.sha.slice(0,12)) : ''}. Base branch and merge queue requirements can differ.</p>` +
    (checks.length ? checks.map(([name, status, url]) => `<div class="check-line"><span>${link(url, name) || esc(name)}</span>${tag(status ?? 'unknown', /fail|error|timed_out|action_required/.test(status) ? 'warn' : status === 'success' ? 'good' : '')}</div>`).join('') : empty('No check results available for this pull request.'));
}
function reviewRows(pr) {
  const threads = pr.threads;
  return (pr.source === 'live' && pr.state === 'open' ? '<button class="primary" data-action="review">Submit review</button>' : '') +
    `<p class="muted">Review decision · ${esc(pr.reviewDecision ?? 'Unavailable')}</p>` +
    (threads ? `<p>${threads.filter(t => !t.isResolved).length} unresolved · ${threads.filter(t => t.isOutdated).length} outdated</p>` +
      threads.map(t => `<article class="thread"><h3>${esc(t.path)}${t.line ? ':' + t.line : ''}</h3><div class="tags">${tag(t.isResolved ? 'Resolved' : 'Unresolved')}${t.isOutdated ? tag('Outdated') : ''}</div>
        ${(t.comments?.nodes ?? []).map(c => `<p class="body-text">${esc(c.body)}</p>${link(c.url, c.author?.login ?? 'View comment')}`).join('')}
        ${t.comments?.totalCount > t.comments?.nodes?.length ? `<p>${link(pr.url + '/files', 'View remaining comments on GitHub')}</p>` : ''}
        ${pr.source === 'live' && t.viewerCanReply ? `<p><button data-action="reply" data-value="${esc(t.id)}">Reply to thread</button></p>` : ''}</article>`).join('')
      : '<p class="muted">Thread resolution and outdated status are unavailable in this data source.</p>') +
    (pr.submissions?.length ? '<h3 class="spacer">Submitted reviews</h3>' + pr.submissions.map(review => `<article class="thread"><div class="tags">${link(review.url, review.author || 'Review')}${tag(review.state)}</div>${review.body ? `<p class="body-text">${esc(review.body)}</p>` : ''}</article>`).join('') : '') +
    (pr.comments?.length ? '<h3 class="spacer">Saved discussion</h3>' + pr.comments.map(c => `<article class="thread"><div class="tags">${c.author ? tag(c.author) : ''}${c.state ? tag(c.state) : ''}</div>
      <p class="body-text">${esc(c.body)}</p>${link(c.url, 'View comment')}</article>`).join('') : '');
}
function inspector() {
  const pr = selection;
  if (!selectionURL) return empty('Choose a pull request or paste a GitHub PR URL.');
  if (!pr) return empty('Loading pull request…');
  if (pr.error) return `<div class="panel-inner"><p>${esc(pr.error)}</p>${link(selectionURL, 'Open on GitHub')}</div>`;
  const bad = data.github.failures.includes(pr.url);
  const tabs = ['Overview', 'Files', 'Checks', 'Review'];
  const body = {
    Overview: `<div class="stats-inline">${tag(pr.changedFiles == null ? 'File count unknown' : pr.changedFiles + ' changed files')}${pr.additions == null ? '' : tag('+' + pr.additions, 'good')}${pr.deletions == null ? '' : tag('−' + pr.deletions, 'warn')}</div>
    ${pr.partial ? '<p class="muted">Only summary metadata was captured for this pull request.</p>' : ''}<h3>Description</h3><p class="body-text">${esc(pr.body || 'No description available.')}</p>
    ${pr.source === 'live' ? `<div class="toolbar spacer"><button data-action="actions-repo" data-value="${esc(pr.repo)}">Open repository Actions</button></div>` : ''}`,
    Files: pr.files?.length ? pr.files.map(file => `<details class="file"><summary class="code">${esc(file.path)} ${file.additions == null ? '' : tag('+' + file.additions + ' −' + file.deletions)}</summary>${file.patch ? patch(file.patch) : empty('Patch unavailable in the loaded data.')}</details>`).join('') : empty('No changed files available.'),
    Checks: checkRows(pr), Review: reviewRows(pr)
  }[prTab];
  return `<div class="inspector-title"><div class="header-actions"><span class="eyebrow">${esc(pr.repo)} #${pr.number}</span>${link(pr.url, 'GitHub')}</div><h2 class="pr-title">${esc(pr.title)}</h2>
  ${pr.source === 'live' && pr.state === 'open' && pr.canWrite && !pr.draft && pr.mergeable !== false ? '<div class="toolbar"><button data-action="merge">Merge pull request</button></div>' : ''}
  <div class="tags">${tag(pr.merged ? 'Merged' : pr.draft ? 'Draft' : pr.state, pr.state === 'open' ? 'good' : '')}${tag(pr.source === 'snapshot' ? 'Snapshot' : 'Live')}${bad ? tag('Observed CI failure','warn') : ''}${pr.mergeState ? tag(pr.mergeState) : ''}${pr.head && pr.base ? tag(pr.head + ' → ' + pr.base) : ''}</div></div>
  <div class="tabs" aria-label="Pull request detail">${tabs.map(tab => `<button class="${prTab === tab ? 'active' : ''}" aria-pressed="${prTab === tab}" data-action="tab" data-value="${tab}">${tab}</button>`).join('')}</div><div class="panel-inner">${body}</div>`;
}
function pullRequests() {
  const rows = data.github.prs.filter(pr => prScope === 'all' || pr.state === prScope);
  main.innerHTML = header('Pull requests', 'Inspect changes, CI results, and review activity.') +
    `<form id="pr-form" class="toolbar"><input id="pr-url" aria-label="GitHub pull request URL" placeholder="Paste a GitHub pull request URL" type="url" required><button class="primary">Inspect</button></form>
    <div class="inspector-grid"><section class="panel"><div class="panel-head"><h2>Queue</h2><select id="pr-scope" aria-label="Pull request status">${['open','closed','all'].map(scope => `<option${scope === prScope ? ' selected' : ''}>${scope}</option>`).join('')}</select></div>
    <div class="pr-list">${rows.map(pr => prItem(pr, selectionURL)).join('') || empty('No pull requests match this filter.')}</div></section><article class="panel" id="inspector">${inspector()}</article></div>`;
}
async function readSelection(url) {
  const version = ++generation;
  selection = null;
  selectionURL = url;
  if (!url) return;
  const value = await api('/api/pr?url=' + encodeURIComponent(url)).catch(() => ({ error: 'The local server could not load this pull request.' }));
  if (generation !== version || route().page !== 'pull-requests') return;
  selection = value;
  $('#inspector').innerHTML = inspector();
}
function render() {
  const { page, params } = route();
  $('#page-label').textContent = label[page];
  document.querySelectorAll('[data-page]').forEach(node => node.dataset.page === page ? node.setAttribute('aria-current','page') : node.removeAttribute('aria-current'));
  if (!data) { main.innerHTML = empty(bootError ?? 'Connecting to your workspace…'); return; }
  if (page === 'today') today();
  if (page === 'repositories') repoListing(params);
  if (page === 'actions') renderActions(params);
  if (page === 'issues') screens.renderIssues(params);
  if (page === 'releases') screens.renderReleases(params);
  if (page === 'deployments') deployments.render(params);
  if (page === 'pull-requests') {
    const url = params.get('url');
    if (url !== selectionURL) void readSelection(url);
    pullRequests();
  }
}
async function load(refresh = false) {
  const button = $('#refresh');
  button.disabled = true;
  main.setAttribute('aria-busy','true');
  try {
    const result = await api('/api/dashboard', { method: refresh ? 'POST' : 'GET' });
    if (result.error) throw new Error(result.error);
    data = result;
    $('#account-name').textContent = data.github.owner;
    $('#nav-count').textContent = data.github.repos.length;
    const github = $('#github-connection');
    github.textContent = 'GitHub · ' + data.github.source;
    github.classList.toggle('live', data.github.source === 'live');
    if (refresh) { selectionURL = undefined; actionTarget = undefined; actionsState = undefined; screens.refresh(); deployments.refresh(); }
    render();
    $('#announce').textContent = refresh ? 'Workspace refreshed.' : 'Workspace loaded.';
  } catch (error) {
    bootError = error.message;
    if (!data) render();
    else $('#announce').textContent = error.message;
  } finally {
    button.disabled = false;
    main.setAttribute('aria-busy','false');
  }
}
function jump() {
  const dialog = $('#palette');
  if (dialog.open) return;
  $('#jump-input').value = '';
  matches();
  dialog.showModal();
  $('#jump-input').focus();
}
function matches() {
  const value = $('#jump-input').value.trim().toLowerCase();
  if (value.startsWith('https://')) {
    $('#matches').innerHTML = '<button class="primary">Inspect pull request</button>';
    return;
  }
  $('#matches').innerHTML = (data?.github.repos ?? []).filter(repo => repo.fullName.toLowerCase().includes(value)).slice(0, 7)
    .map(repo => item({ title: repo.name, meta: repo.fullName, icon: '▤', action: 'repo', value: repo.fullName })).join('');
}
const screens = portfolioScreens({ $, api, data: () => data, route, go, render, header, sourceBanner, empty, esc, tag, link, dataDate, openReleaseWrite });
const deployments = deploymentScreen({ $, api, data: () => data, route, go, render, header, sourceBanner, empty, esc, tag, link, dataDate, openApproval });

document.addEventListener('click', async event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const { action, value } = button.dataset;
  screens.click(action, value);
  deployments.click(action, value, button.dataset.repo);
  if (action === 'jump') jump();
  if (action === 'page') go(value);
  if (action === 'pr') openPR(value);
  if (action === 'repo') {
    $('#palette').close();
    go('repositories', { repo: value });
    window.scrollTo(0, 0);
  }
  if (action === 'queue') {
    queue = value; render(); $('#queue').focus();
  }
  if (action === 'mode') {
    repoMode = value;
    document.querySelectorAll('[data-action="mode"]').forEach(node => node.setAttribute('aria-pressed', node === button));
    repoResults();
  }
  if (action === 'tab') {
    prTab = value;
    $('#inspector').innerHTML = inspector();
    $('#inspector .active')?.focus();
  }
  if (action === 'dismiss-notice') $('#notice').hidden = true;
  if (action === 'cancel-write' && !writeBusy) $('#write-dialog').close();
  if (action === 'actions-repo') showActions(value);
  if (action === 'actions-run') go('actions', { repo: actionTarget.repo, run: value });
  if (['review', 'reply', 'merge', 'rerun'].includes(action)) openWrite(action, value, button.dataset.repo);

});
document.addEventListener('change', event => {
  screens.change(event);
  deployments.change(event);
  if (event.target.id === 'queue') { queue = event.target.value; render(); $('#queue').focus(); }
  if (event.target.id === 'action-repo') showActions(event.target.value);
  if (event.target.id === 'workflow-filter') { workflowFilter = event.target.value; renderRuns(); }
  if (event.target.id === 'run-filter') { runFilter = event.target.value; renderRuns(); }
  if (event.target.id === 'review-event') $('#write-body').required = event.target.value !== 'APPROVE';
  if (event.target.id === 'repo-scope') { repoScope = event.target.value; repoResults(); }
  if (event.target.id === 'pr-scope') { prScope = event.target.value; pullRequests(); $('#pr-scope').focus(); }
});
document.addEventListener('input', event => {
  screens.input(event);
  deployments.input(event);
  if (event.target.id === 'repo-filter') { repoFilter = event.target.value; repoResults(); }
  if (event.target.id === 'jump-input') matches();
  if (event.target.id === 'pr-url') event.target.setCustomValidity('');
});
document.addEventListener('submit', event => {
  screens.submit(event);
  if (event.target.id === 'write-form') {
    event.preventDefault();
    void submitWrite(new FormData(event.target));
  }
  if (event.target.id === 'pr-form') {
    event.preventDefault();
    const input = $('#pr-url');
    if (!openPR(input.value)) { input.setCustomValidity('Enter a GitHub pull request URL.'); input.reportValidity(); }
  }
  if (event.target.id === 'jump-form') {
    event.preventDefault();
    if (openPR($('#jump-input').value)) $('#palette').close();
    else $('#matches [data-action="repo"]')?.click();
  }
});
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); jump(); }
});
$('#write-dialog').addEventListener('cancel', event => { if (writeBusy) event.preventDefault(); });
$('#jump').addEventListener('click', jump);
$('#refresh').addEventListener('click', () => load(true));
window.addEventListener('hashchange', () => {
  render();
  window.scrollTo(0, 0);
});
window.addEventListener('resize', drawActivity);
void load();
