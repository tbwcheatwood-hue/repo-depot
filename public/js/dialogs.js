import { postJSON } from './api.js';
import { route, state } from './state.js';
import { $, esc, link } from './utils.js';

/** @type {((action: string, result: any) => Promise<void> | void) | undefined} */
let afterWrite;

/** @param {(action: string, result: any) => Promise<void> | void} handler */
export function setAfterWrite(handler) {
  afterWrite = handler;
}

/**
 * @param {string} action
 * @param {any} input
 */
export function openReleaseWrite(action, input) {
  if (state.writeBusy) return;
  state.pendingWrite = { action, input };
  const dialog = /** @type {HTMLDialogElement | null} */ ($('#write-dialog'));
  if (!dialog) return;
  const publish = action === 'release-publish';
  const title = publish ? 'Publish release' : 'Save release draft';
  dialog.innerHTML = `<form id="write-form"><h2 id="write-title">${esc(title)}</h2>
    <p class="muted">${esc(input.repo)} · acting as ${esc(input.actor)}</p>
    <p>${esc(input.title)} · ${input.tagMode === 'new' ? 'New tag' : 'Existing tag'} <code>${esc(input.tag)}</code></p>
    <p>Target commit <code>${esc(input.sha)}</code></p>${input.prerelease ? '<p>Marked as a prerelease.</p>' : ''}
    <p>${publish ? 'This release will become visible to anyone with access to the repository.' : 'This draft will be saved on GitHub.'}</p>
    <p id="write-error" role="alert" hidden></p><div class="toolbar spacer"><button type="button" data-action="cancel-write">Cancel</button>
    <button class="primary" id="write-submit">${esc(title)}</button></div></form>`;
  dialog.showModal();
}

/** @param {any} input */
export function openApproval(input) {
  if (state.writeBusy) return;
  const { repo, run, id, attempt, sha, actor, environment } = input;
  state.pendingWrite = { action: 'deployment-approve', input: { repo, run, id, attempt, sha, actor, environment } };
  const dialog = /** @type {HTMLDialogElement | null} */ ($('#write-dialog'));
  if (!dialog) return;
  dialog.innerHTML = `<form id="write-form"><h2 id="write-title">Approve deployment</h2>
    <p class="muted">${esc(repo)} · acting as ${esc(actor)}</p>
    <p><strong>${esc(environment)}</strong> · ${link(input.url, input.title)} · attempt ${esc(attempt)}</p>
    <p>Target commit <code>${esc(sha)}</code></p>
    <p>Approving allows this workflow to proceed once its environment protection rules are satisfied.</p>
    <label for="approval-comment">Approval comment</label><textarea id="approval-comment" name="comment" required maxlength="1000" rows="4"></textarea>
    <p id="write-error" role="alert" hidden></p><div class="toolbar spacer">
    <button type="button" data-action="cancel-write">Cancel</button><button class="primary" id="write-submit">Approve deployment</button></div></form>`;
  dialog.showModal();
}

/**
 * @param {string} action
 * @param {string} value
 * @param {string | undefined} repo
 */
export function openWrite(action, value, repo) {
  if (state.writeBusy) return;
  const dialog = /** @type {HTMLDialogElement | null} */ ($('#write-dialog'));
  const pr = state.selection;
  const detail = state.actionsState?.detail;
  const prRun = pr?.runs?.find(/** @param {any} item */ item => String(item.id) === value);
  const detailRun = String(detail?.run?.id) === value ? detail?.run : undefined;
  const run = action === 'rerun' ? prRun ?? detailRun : undefined;
  const actor = pr?.viewer ?? detail?.viewer ?? state.actionsState?.catalog?.viewer;
  if (!dialog || !actor || (action === 'rerun' ? !run?.canRerun : pr?.source !== 'live')) return;

  const input = action === 'rerun'
    ? { actor, repo, id: run.id, attempt: run.attempt }
    : { actor, url: pr.url, sha: pr.sha, thread: value };
  state.pendingWrite = { action, input };
  const title = /** @type {Record<string, string>} */ ({ review: 'Submit review', reply: 'Reply to thread', rerun: 'Rerun failed jobs', merge: 'Merge pull request' })[action];
  const target = action === 'rerun' ? repo + ' · ' + run.name + ' · attempt ' + run.attempt
    : pr.repo + ' #' + pr.number + (action === 'merge' ? ' → ' + pr.base : '');
  const labelByMethod = /** @type {Record<string, string>} */ ({
    merge: 'Create a merge commit', squash: 'Squash and merge', rebase: 'Rebase and merge', queue: 'Add to GitHub merge queue'
  });
  const own = pr?.author?.toLowerCase() === actor.toLowerCase();
  const reviewFields = `<label for="review-event">Review outcome</label><select name="event" id="review-event"><option value="COMMENT">Comment</option>${own ? '' : '<option value="APPROVE">Approve</option><option value="REQUEST_CHANGES">Request changes</option>'}</select>`;
  const fields = /** @type {Record<string, string>} */ ({
    review: reviewFields + '<label for="write-body">Review message</label><textarea required maxlength="20000" name="body" id="write-body" rows="6"></textarea>',
    reply: '<label for="write-body">Reply</label><textarea required maxlength="20000" name="body" id="write-body" rows="6"></textarea>',
    rerun: '<p>GitHub will rerun failed jobs and their dependent jobs for this workflow.</p>',
    merge: `<label for="write-method">Merge method</label><select name="method" id="write-method">${[...(pr?.mergeMethods ?? []), 'queue'].map(method => `<option value="${esc(method)}">${esc(labelByMethod[method] ?? method)}</option>`).join('')}</select><p class="muted">Reviewed head <code>${esc(pr?.sha)}</code></p>`
  })[action];
  dialog.innerHTML = `<form id="write-form"><h2 id="write-title">${esc(title)}</h2><p class="muted">${esc(target)} · acting as ${esc(actor)}</p>${fields ?? ''}
    <p id="write-error" role="alert" class="muted" hidden></p><div class="toolbar spacer"><button type="button" data-action="cancel-write">Cancel</button><button class="primary" id="write-submit">${esc(title)}</button></div></form>`;
  dialog.showModal();
}

/** @param {FormData} fields */
export async function submitWrite(fields) {
  if (!state.pendingWrite || state.writeBusy) return;
  const { action, input } = state.pendingWrite;
  const dialog = /** @type {HTMLDialogElement | null} */ ($('#write-dialog'));
  const submit = /** @type {HTMLButtonElement | null} */ ($('#write-submit'));
  const errorBox = $('#write-error');
  if (!dialog || !submit || !errorBox) return;
  state.writeBusy = true;
  submit.disabled = true;
  errorBox.hidden = true;
  const result = await postJSON('/api/write/' + action, { ...input, ...Object.fromEntries(fields) })
    .catch(() => ({ error: 'The result could not be confirmed. Check GitHub before retrying.' }));
  state.writeBusy = false;
  submit.disabled = false;
  if (result.error) {
    errorBox.textContent = result.error;
    errorBox.hidden = false;
    if (result.error.includes('could not be confirmed')) submit.disabled = true;
    return;
  }
  state.pendingWrite = undefined;
  dialog.close();
  showNotice(result);
  await afterWrite?.(action, result);
}

/** @param {any} result */
function showNotice(result) {
  const status = $('#notice');
  if (!status) return;
  status.innerHTML = `${esc(result.message)} ${link(result.url, 'Open on GitHub')} <button type="button" data-action="dismiss-notice" aria-label="Dismiss">×</button>`;
  status.hidden = false;
}
