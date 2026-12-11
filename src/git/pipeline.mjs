import { GitError } from './errors.mjs';
import { git, stepOutput } from './exec.mjs';
import { relativePath, safeRepoPath } from './paths.mjs';
import { requireBranch, requireRepo } from './settings.mjs';
import { statusFor } from './status.mjs';
import { resolveRepo } from './workspace.mjs';

/** @typedef {'preflight'|'stage'|'commit'|'checkout'|'merge'|'push'} StepName */

/** @param {any[]} steps @param {StepName} step @param {boolean} ok @param {string} message @param {string} [output] @param {number} [code] */
function addStep(steps, step, ok, message, output = '', code = ok ? 0 : 1) {
  steps.push({ step, ok, code, message, ...(output ? { output: stepOutput(output) } : {}) });
}

/** @param {any[]} steps @param {StepName} step @param {string} message @param {string} [output] */
function failed(steps, step, message, output = '', code = 1) {
  addStep(steps, step, false, message, output, code);
  return { ok: false, error: message, steps };
}

/**
 * @param {string} cwd
 * @param {string} target
 */
async function targetExists(cwd, target) {
  const local = await git(cwd, ['show-ref', '--verify', '--quiet', 'refs/heads/' + target], { maxBytes: 4 * 1024 });
  if (local.code === 0) return true;
  const remote = await git(cwd, ['show-ref', '--verify', '--quiet', 'refs/remotes/origin/' + target], { maxBytes: 4 * 1024 });
  return remote.code === 0;
}

/** @param {string} cwd */
async function conflictFiles(cwd) {
  const result = await git(cwd, ['diff', '--name-only', '--diff-filter=U'], { maxBytes: 64 * 1024 });
  return result.code === 0
    ? [...new Set(result.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean))]
    : [];
}

/**
 * Run the controlled shipping pipeline. Validation failures throw GitError;
 * the browser receives a structured step log for command failures.
 * @param {any} body
 */
export async function commitMergePush(body) {
  requireRepo(body?.repo);
  const status = await statusFor(body.repo);
  if (status.detached) throw new GitError('Cannot ship from a detached HEAD.', 400, 'detached');
  if (status.conflicts.length || status.mergeInProgress) {
    throw new GitError('Resolve or abort the current merge before shipping.', 409, 'merge-in-progress');
  }

  const doCommit = body?.commit !== false;
  const doMerge = body?.merge !== false;
  const doPush = body?.push !== false;
  const all = body?.all === true;
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (doCommit && !message) throw new GitError('Enter a commit message.', 400, 'missing-message');
  const targetBranch = doMerge
    ? body?.targetBranch ? requireBranch(body.targetBranch) : status.defaultBranch
    : status.defaultBranch;
  if (doCommit && !all && !Array.isArray(body?.files)) {
    throw new GitError('Choose files to stage or select all changes.', 400, 'no-files');
  }
  const files = doCommit && Array.isArray(body.files) ? body.files.map(relativePath) : [];
  if (doCommit && !all && files.length === 0) throw new GitError('Choose at least one file or select all changes.', 400, 'no-files');
  if (!doCommit && doMerge && !status.clean) {
    throw new GitError('Commit or discard local changes before merging.', 409, 'dirty-tree');
  }

  if (doMerge && !(await targetExists(status.path, targetBranch))) {
    throw new GitError('The target branch does not exist locally or on origin.', 400, 'missing-target');
  }
  if (doPush && !status.hasRemote) throw new GitError('This repository has no origin remote.', 400, 'no-remote');

  /** @type {any[]} */
  const steps = [];
  /** @type {{ sha: string, message: string } | undefined} */
  let commit;
  const currentBranch = status.branch;

  if (doCommit) {
    if (all) {
      const staged = await git(status.path, ['add', '-A'], { timeoutMs: 30_000, maxBytes: 128 * 1024 });
      if (staged.code !== 0) return failed(steps, 'stage', 'Could not stage all changes.', staged.output, staged.code);
    } else {
      for (const file of files) safeRepoPath(status.path, file);
      const staged = await git(status.path, ['--literal-pathspecs', 'add', '--', ...files], { timeoutMs: 30_000, maxBytes: 128 * 1024 });
      if (staged.code !== 0) return failed(steps, 'stage', 'Could not stage the selected files.', staged.output, staged.code);
    }
    const hasStaged = await git(status.path, ['diff', '--cached', '--quiet'], { maxBytes: 4 * 1024 });
    if (hasStaged.code === 0) return failed(steps, 'stage', 'There are no staged changes to commit.');
    addStep(steps, 'stage', true, all ? 'Staged all changes.' : `Staged ${files.length} file${files.length === 1 ? '' : 's'}.`);

    const committed = await git(status.path, ['--literal-pathspecs', 'commit', '-m', message, ...(all ? [] : ['--only', '--', ...files])], { timeoutMs: 120_000, maxBytes: 512 * 1024 });
    if (committed.code !== 0) return failed(steps, 'commit', 'The commit did not complete.', committed.output, committed.code);
    const sha = await git(status.path, ['rev-parse', 'HEAD'], { maxBytes: 4 * 1024 });
    commit = { sha: sha.stdout.trim(), message };
    addStep(steps, 'commit', true, `Committed ${commit.sha.slice(0, 12)}.`, committed.output);
  }

  if (doMerge) {
    const afterCommit = await statusFor(body.repo);
    if (!afterCommit.clean) {
      return failed(steps, 'checkout', 'The working tree still has changes. Commit or discard them before merging.');
    }
    if (afterCommit.branch && afterCommit.branch !== currentBranch) {
      // A hook or checkout can move HEAD; never merge an unexpected branch.
      return failed(steps, 'preflight', 'The checked-out branch changed during the commit.');
    }

    if (currentBranch === targetBranch) {
      addStep(steps, 'merge', true, `Already on ${targetBranch}; merge skipped.`);
    } else {
      if (status.hasRemote) {
        const fetch = await git(status.path, ['fetch', 'origin', '--prune'], { timeoutMs: 60_000, maxBytes: 256 * 1024 });
        if (fetch.code !== 0) {
          addStep(steps, 'checkout', false, 'Could not fetch origin.', fetch.output, fetch.code);
          return { ok: false, error: 'Could not fetch origin.', steps };
        }
      }
      const localTarget = await git(status.path, ['show-ref', '--verify', '--quiet', 'refs/heads/' + targetBranch], { maxBytes: 4 * 1024 });
      const checkout = localTarget.code === 0
        ? await git(status.path, ['checkout', targetBranch], { timeoutMs: 60_000, maxBytes: 256 * 1024 })
        : await git(status.path, ['checkout', '-b', targetBranch, '--track', 'origin/' + targetBranch], { timeoutMs: 60_000, maxBytes: 256 * 1024 });
      if (checkout.code !== 0) {
        addStep(steps, 'checkout', false, `Could not check out ${targetBranch}.`, checkout.output, checkout.code);
        return { ok: false, error: `Could not check out ${targetBranch}.`, steps };
      }
      addStep(steps, 'checkout', true, `Checked out ${targetBranch}.`, checkout.output);

      const upstream = await git(status.path, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { maxBytes: 4 * 1024 });
      if (upstream.code === 0) {
        const pull = await git(status.path, ['pull', '--ff-only'], { timeoutMs: 60_000, maxBytes: 256 * 1024 });
        if (pull.code !== 0) {
          addStep(steps, 'checkout', false, `Could not fast-forward ${targetBranch}.`, pull.output, pull.code);
          return { ok: false, error: `Could not fast-forward ${targetBranch}.`, steps };
        }
      }

      const merged = await git(status.path, ['merge', '--no-edit', currentBranch], { timeoutMs: 120_000, maxBytes: 512 * 1024 });
      if (merged.code !== 0) {
        const conflicts = await conflictFiles(status.path);
        const mergeHead = await git(status.path, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { maxBytes: 4 * 1024 });
        if (mergeHead.code === 0 || conflicts.length) {
          addStep(steps, 'merge', false, 'The merge has conflicts.', merged.output, merged.code);
          return {
            ok: false,
            conflict: true,
            canAbort: true,
            conflicts,
            steps,
            branch: targetBranch,
            targetBranch,
            error: 'The merge has conflicts.'
          };
        }
        addStep(steps, 'merge', false, 'The merge did not complete.', merged.output, merged.code);
        return { ok: false, error: 'The merge did not complete.', steps, branch: targetBranch, targetBranch };
      }
      addStep(steps, 'merge', true, `Merged ${currentBranch} into ${targetBranch}.`, merged.output);
    }
  }

  const finalBranch = doMerge ? targetBranch : currentBranch;
  if (doPush) {
    const protectedBranch = ['main', 'master'].includes(finalBranch) || finalBranch === status.defaultBranch;
    const force = body?.allowForce === true && !protectedBranch;
    const pushArgs = ['push'];
    if (force) pushArgs.push('--force-with-lease');
    pushArgs.push('origin', finalBranch);
    const pushed = await git(status.path, pushArgs, { timeoutMs: 120_000, maxBytes: 512 * 1024 });
    if (pushed.code !== 0) {
      addStep(steps, 'push', false, `Could not push ${finalBranch}.`, pushed.output, pushed.code);
      return { ok: false, error: `Could not push ${finalBranch}.`, steps, commit, branch: finalBranch, targetBranch };
    }
    addStep(steps, 'push', true, `Pushed ${finalBranch} to origin.`, pushed.output);
  }

  return {
    ok: true,
    steps,
    branch: finalBranch,
    targetBranch,
    ...(commit ? { commit } : {})
  };
}

/**
 * Abort a conflicted merge.
 * @param {any} body
 */
export async function abortMerge(body) {
  const found = await resolveRepo(body?.repo);
  if (!found) throw new GitError('This repository is not linked to a local folder.', 404, 'not-mapped');
  const mergeHead = await git(found.path, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { maxBytes: 4 * 1024 });
  if (mergeHead.code !== 0) throw new GitError('There is no merge in progress.', 400, 'no-merge');
  const aborted = await git(found.path, ['merge', '--abort'], { timeoutMs: 60_000, maxBytes: 256 * 1024 });
  if (aborted.code !== 0) throw new GitError(aborted.output || 'Could not abort the merge.', 500, 'abort-failed');
  return {
    ok: true,
    steps: [{ step: 'merge', ok: true, code: 0, message: 'Merge aborted.' }]
  };
}

