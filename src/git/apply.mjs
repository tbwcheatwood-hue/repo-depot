import { lstat, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { GitError } from './errors.mjs';
import { git } from './exec.mjs';
import { relativePath, safeRepoPath, safeWriteTarget } from './paths.mjs';
import { statusFor } from './status.mjs';
import { resolveRepo } from './workspace.mjs';

/**
 * Apply full-file writes, one or more patches, or restore tracked worktree
 * changes. Every target is contained by the resolved repository root.
 * @param {any} body
 */
export async function applyChanges(body) {
  if (!body || typeof body !== 'object') throw new GitError('Invalid apply request.', 400);
  const found = await resolveRepo(body.repo);
  if (!found) throw new GitError('This repository is not linked to a local folder.', 404, 'not-mapped');

  if (body.revert === true) return revertChanges(found.path, body);

  const hasFiles = Array.isArray(body.files) && body.files.length > 0;
  const hasPatches = Array.isArray(body.patches) && body.patches.length > 0;
  if (!hasFiles && !hasPatches) throw new GitError('No proposed changes were supplied.', 400, 'no-changes');
  if (hasFiles) await writeFiles(found.path, body.files);
  if (hasPatches) await applyPatches(found.path, body.patches);
  const status = await statusFor(body.repo);
  return { ok: true, files: status.files, diff: status.diff, path: status.path };
}

/**
 * @param {string} root
 * @param {any} body
 */
async function revertChanges(root, body) {
  const paths = Array.isArray(body.paths) ? body.paths.map(relativePath) : [];
  for (const rel of paths) safeRepoPath(root, rel);
  const restoreArgs = ['restore', '--worktree', '--', ...(paths.length ? paths : ['.'])];
  let result = await git(root, restoreArgs, { timeoutMs: 30_000, maxBytes: 128 * 1024 });
  if (result.code !== 0) {
    // Older Git versions do not have `restore`; `checkout --` is equivalent for
    // tracked worktree changes and never deletes untracked files.
    result = await git(root, ['checkout', '--', ...(paths.length ? paths : ['.'])], { timeoutMs: 30_000, maxBytes: 128 * 1024 });
  }
  if (result.code !== 0) throw new GitError(result.output || 'Could not revert the changes.', 500, 'revert-failed');
  const status = await statusFor(body.repo);
  return { ok: true, reverted: true, files: status.files, diff: status.diff, path: status.path };
}

/**
 * @param {string} root
 * @param {any[]} files
 */
async function writeFiles(root, files) {
  if (files.length > 100) throw new GitError('Too many files in one change.', 400, 'too-many-files');
  let total = 0;
  /** @type {{ target: string, content: string, mode: number }[]} */
  const prepared = [];
  for (const file of files) {
    if (!file || typeof file !== 'object') throw new GitError('Invalid file change.', 400);
    if (typeof file.content !== 'string') throw new GitError('Each file change needs content.', 400);
    const size = Buffer.byteLength(file.content);
    total += size;
    if (size > 1024 * 1024 || total > 5 * 1024 * 1024) throw new GitError('The proposed change is too large.', 413);
    const target = await safeWriteTarget(root, file.path);
    let mode = 0o644;
    try {
      mode = (await lstat(target)).mode & 0o777;
    } catch {
      // New file.
    }
    prepared.push({ target, content: file.content, mode });
  }
  for (const file of prepared) {
    const temp = path.join(path.dirname(file.target), '.repo-depot-write-' + process.pid + '-' + Math.random().toString(16).slice(2));
    try {
      await writeFile(temp, file.content, { mode: file.mode });
      await rename(temp, file.target);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {});
      throw new GitError(/** @type {any} */ (error)?.message || 'Could not write the file.', 500, 'write-failed');
    }
  }
}

/**
 * @param {string} root
 * @param {any[]} patches
 */
async function applyPatches(root, patches) {
  if (patches.length > 50) throw new GitError('Too many patches in one change.', 400, 'too-many-patches');
  const chunks = [];
  let total = 0;
  for (const item of patches) {
    const patch = typeof item === 'string' ? item : item?.patch;
    if (typeof patch !== 'string' || !patch.trim()) throw new GitError('Each patch must contain a diff.', 400, 'invalid-patch');
    total += Buffer.byteLength(patch);
    if (total > 4 * 1024 * 1024) throw new GitError('The patch is too large.', 413);
    const paths = patchPaths(patch);
    if (!paths.length) throw new GitError('The patch does not name any files.', 400, 'invalid-patch');
    for (const rel of paths) safeRepoPath(root, rel);
    if (typeof item?.path === 'string' && !paths.includes(relativePath(item.path))) {
      throw new GitError('The patch path does not match the diff.', 400, 'invalid-patch');
    }
    chunks.push(patch.endsWith('\n') ? patch : patch + '\n');
  }
  const folder = await mkdtemp(path.join(os.tmpdir(), 'repo-depot-patch-'));
  const file = path.join(folder, 'changes.patch');
  try {
    await writeFile(file, chunks.join(''), { mode: 0o600 });
    const check = await git(root, ['apply', '--check', '--whitespace=nowarn', file], { timeoutMs: 30_000, maxBytes: 256 * 1024 });
    if (check.code !== 0) throw new GitError(check.output || 'The patch does not apply cleanly.', 400, 'patch-rejected');
    const applied = await git(root, ['apply', '--whitespace=nowarn', file], { timeoutMs: 30_000, maxBytes: 256 * 1024 });
    if (applied.code !== 0) throw new GitError(applied.output || 'Could not apply the patch.', 500, 'patch-failed');
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Extract and validate the paths named by a unified diff.
 * @param {string} patch
 */
function patchPaths(patch) {
  /** @type {Set<string>} */
  const paths = new Set();
  const gitHeaders = patch.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm);
  for (const match of gitHeaders) {
    for (const value of [match[1], match[2]]) {
      if (value && value !== '/dev/null') paths.add(value);
    }
  }
  if (!paths.size) {
    const normal = patch.matchAll(/^\+\+\+ b\/(.+)$/gm);
    for (const match of normal) if (match[1] && match[1] !== '/dev/null') paths.add(match[1]);
  }
  return [...paths];
}
