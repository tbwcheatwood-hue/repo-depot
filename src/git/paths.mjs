import { lstat, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { GitError } from './errors.mjs';

/** @param {string} root @param {string} target */
export function inside(root, target) {
  const base = path.resolve(root);
  const value = path.resolve(target);
  return value === base || value.startsWith(base + path.sep);
}

/**
 * Normalize a relative path from the browser. Absolute paths, dot-dot
 * segments, backslashes, null bytes and `.git` internals are rejected.
 * @param {string} value
 */
export function relativePath(value) {
  if (typeof value !== 'string' || !value || value.length > 4096) {
    throw new GitError('A relative file path is required.', 400, 'invalid-path');
  }
  if (value.includes('\0') || value.includes('\\') || path.isAbsolute(value)) {
    throw new GitError('Paths must stay inside the repository.', 400, 'outside-root');
  }
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || part === '.git')) {
    throw new GitError('Paths must stay inside the repository.', 400, 'outside-root');
  }
  const normalized = parts.join('/');
  if (!normalized || normalized.startsWith('.git/')) {
    throw new GitError('Paths must stay inside the repository.', 400, 'outside-root');
  }
  return normalized;
}

/**
 * Resolve a safe target and create missing parent directories one level at a
 * time. Existing symlinks are rejected, so a write cannot escape the repo.
 * @param {string} root
 * @param {string} relative
 */
export async function safeWriteTarget(root, relative) {
  const rel = relativePath(relative);
  const repoRoot = await realpath(path.resolve(root));
  const target = path.resolve(repoRoot, rel);
  if (!inside(repoRoot, target) || target === repoRoot) {
    throw new GitError('Paths must stay inside the repository.', 400, 'outside-root');
  }
  const parts = rel.split('/');
  let current = repoRoot;
  for (let index = 0; index < parts.length - 1; index += 1) {
    current = path.join(current, parts[index]);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) throw new GitError('Symlinked paths are not writable.', 400, 'symlink');
      if (!info.isDirectory()) throw new GitError('A parent path is not a directory.', 400, 'not-directory');
    } catch (error) {
      if (error instanceof GitError) throw error;
      if (/** @type {any} */ (error)?.code !== 'ENOENT') throw new GitError('Could not inspect the target path.', 400);
      await mkdir(current).catch(/** @param {any} next */ next => {
        if (next?.code !== 'EEXIST') throw new GitError('Could not create the target directory.', 400);
      });
    }
  }
  const parent = await realpath(path.dirname(target));
  if (!inside(repoRoot, parent)) {
    throw new GitError('Paths must stay inside the repository.', 400, 'outside-root');
  }
  try {
    const info = await lstat(target);
    if (info.isSymbolicLink()) throw new GitError('Symlinked files are not writable.', 400, 'symlink');
    if (info.isDirectory()) throw new GitError('The target is a directory.', 400, 'not-file');
  } catch (error) {
    if (error instanceof GitError) throw error;
    if (/** @type {any} */ (error)?.code !== 'ENOENT') throw new GitError('Could not inspect the target file.', 400);
  }
  return target;
}

/**
 * Validate a patch path without requiring the file to exist.
 * @param {string} root
 * @param {string} relative
 */
export function safeRepoPath(root, relative) {
  const rel = relativePath(relative);
  const resolved = path.resolve(root, rel);
  if (!inside(root, resolved) || resolved === path.resolve(root)) {
    throw new GitError('Paths must stay inside the repository.', 400, 'outside-root');
  }
  return resolved;
}

/**
 * True when the folder looks like a git worktree (`.git` file or directory).
 * @param {string} folder
 */
export async function isWorktree(folder) {
  try {
    const info = await lstat(path.join(folder, '.git'));
    return info.isDirectory() || info.isFile();
  } catch {
    return false;
  }
}
