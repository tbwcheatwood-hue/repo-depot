import { chmod, lstat, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { GitError } from './errors.mjs';
import { git } from './exec.mjs';
import { relativePath, safeRepoPath, safeWriteTarget } from './paths.mjs';
import { statusFor } from './status.mjs';
import { resolveRepo } from './workspace.mjs';

const undo = new Map();
const active = new Set();

async function capture(root, paths) {
  const result = new Map();
  let size = 0;
  for (const rel of paths) {
    const target = await safeWriteTarget(root, rel);
    const info = await lstat(target).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (info && (!info.isFile() || (size += info.size) > 8 * 1024 * 1024)) {
      throw new GitError('Cannot back up the proposed file changes.', 400);
    }
    result.set(rel, info ? { content: await readFile(target), mode: info.mode & 0o777 } : null);
  }
  return result;
}

function sameFile(a, b) {
  return a === b || Boolean(a && b && a.mode === b.mode && a.content.equals(b.content));
}

async function replaceFile(target, content, mode) {
  const temp = path.join(path.dirname(target), '.repo-depot-write-' + process.pid + '-' + Math.random().toString(16).slice(2));
  try {
    await writeFile(temp, content, { mode, flag: 'wx' });
    await chmod(temp, mode);
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}

async function restore(root, files) {
  for (const [rel, file] of files) {
    const target = await safeWriteTarget(root, rel);
    if (file) await replaceFile(target, file.content, file.mode);
    else await rm(target, { force: true });
  }
}

/**
 * Apply a proposal or undo the most recent proposal in this process. Every target is contained by the resolved repository root.
 * @param {any} body
 */
export async function applyChanges(body) {
  if (!body || typeof body !== 'object') throw new GitError('Invalid apply request.', 400);
  const found = await resolveRepo(body.repo);
  if (!found) throw new GitError('This repository is not linked to a local folder.', 404, 'not-mapped');

  const root = found.path;
  if (active.has(root)) throw new GitError('Another proposal operation is in progress.', 409);
  active.add(root);
  try {
    const revision = async () => {
      const head = await git(root, ['rev-parse', 'HEAD']);
      const branch = await git(root, ['symbolic-ref', '-q', 'HEAD']);
      return head.stdout.trim() + ':' + branch.stdout.trim();
    };
    const head = await revision();
    if (body.revert === true) {
      const saved = undo.get(root);
      if (!saved || saved.head !== head) throw new GitError('There is no proposal to revert on this checkout.', 409);
      const current = await capture(root, saved.after.keys());
      if ([...current].some(([rel, file]) => !sameFile(file, saved.after.get(rel)))) {
        throw new GitError('A proposed file was edited after apply. Review the working tree before reverting.', 409);
      }
      await restore(root, saved.before);
      undo.delete(root);
    } else {
      const files = Array.isArray(body.files) ? body.files : [];
      const patches = Array.isArray(body.patches) ? body.patches : [];
      if ((!files.length && !patches.length) || (files.length && patches.length)) {
        throw new GitError('Supply either proposed files or patches.', 400, 'no-changes');
      }
      const paths = new Set(files.length ? files.map(file => relativePath(file?.path)) :
        patches.flatMap(item => patchPaths(typeof item === 'string' ? item : item?.patch ?? '')));
      if (!paths.size || paths.size > 100) throw new GitError('Supply between 1 and 100 proposed file paths.', 400);
      const before = await capture(root, paths);
      try {
        if (files.length) await writeFiles(root, files);
        else await applyPatches(root, patches);
        const after = await capture(root, paths);
        if (!undo.has(root) && undo.size >= 16) undo.delete(undo.keys().next().value);
        undo.set(root, { head, before, after });
      } catch (error) {
        // Git applies a checked patch as a unit. Re-read before rolling back writes.
        const current = await capture(root, paths);
        await restore(root, [...before].filter(([rel, file]) => !sameFile(file, current.get(rel))));
        throw error;
      }
    }
    const status = await statusFor(body.repo);
    return { ok: true, reverted: body.revert === true, files: status.files, diff: status.diff, path: status.path };
  } finally {
    active.delete(root);
  }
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
    await replaceFile(file.target, file.content, file.mode);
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
  if (typeof patch !== 'string') return [];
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
