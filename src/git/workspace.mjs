import { mkdir, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { GitError } from './errors.mjs';
import { git, run } from './exec.mjs';
import { isWorktree } from './paths.mjs';
import {
  getConfiguredRoot, getMappings, getWorkspaceRoot, parseGitHubRemote, persistMapping,
  persistRoot, removeMapping, requireBranch, requireRepo, validRepo
} from './settings.mjs';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'target', '.venv', 'venv', 'dist', 'build', '.cache']);

/**
 * Resolve a folder to its real worktree path.
 * @param {string} folder
 */
async function worktreePath(folder) {
  const resolved = path.resolve(folder);
  const info = await stat(resolved).catch(() => null);
  if (!info?.isDirectory() || !(await isWorktree(resolved))) {
    throw new GitError('That folder is not a Git worktree.', 400, 'not-worktree');
  }
  return realpath(resolved);
}

/** @param {string} folder */
async function remoteFor(folder) {
  const result = await git(folder, ['remote', 'get-url', 'origin'], { timeoutMs: 5_000, maxBytes: 8 * 1024 });
  return result.code === 0 ? result.stdout.trim() : '';
}

/**
 * Scan up to two folder levels below the workspace root for Git worktrees.
 * Symlinks are skipped, and the scan is bounded.
 * @param {string} root
 */
export async function scanRepositories(root) {
  /** @type {{ repo: string, path: string, source: 'scan' }[]} */
  const found = [];
  let visited = 0;
  const base = path.resolve(root);
  const baseInfo = await stat(base).catch(() => null);
  if (!baseInfo?.isDirectory()) return found;

  /** @param {string} folder @param {number} depth */
  async function visit(folder, depth) {
    if (visited++ > 300) return;
    if (await isWorktree(folder)) {
      const remote = await remoteFor(folder);
      const repo = parseGitHubRemote(remote);
      if (repo) found.push({ repo, path: await realpath(folder), source: 'scan' });
    }
    if (depth >= 2) return;
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      await visit(path.join(folder, entry.name), depth + 1);
    }
  }

  await visit(base, 0);
  return found;
}

/**
 * Read the complete workspace view. Manual mappings win over scanned repos.
 */
export async function workspacePayload() {
  const root = await getWorkspaceRoot();
  const configuredRoot = await getConfiguredRoot();
  const mappings = await getMappings();
  /** @type {Map<string, { repo: string, path: string, source: 'manual' | 'scan' }>} */
  const repos = new Map();

  for (const [repo, folder] of Object.entries(mappings)) {
    if (!validRepo(repo)) continue;
    try {
      const safe = await worktreePath(folder);
      repos.set(repo.toLowerCase(), { repo, path: safe, source: 'manual' });
    } catch {
      // Keep the raw mapping in the response, but do not expose a broken path.
    }
  }
  for (const row of await scanRepositories(root)) {
    if (!repos.has(row.repo.toLowerCase())) repos.set(row.repo.toLowerCase(), row);
  }

  return {
    root,
    configuredRoot,
    mappings,
    repos: [...repos.values()].sort((a, b) => a.repo.localeCompare(b.repo))
  };
}

/**
 * Find a mapped or scanned repository.
 * @param {string} repo
 * @returns {Promise<{ repo: string, path: string, source: 'manual' | 'scan' } | null>}
 */
export async function resolveRepo(repo) {
  requireRepo(repo);
  const mappings = await getMappings();
  const entry = Object.entries(mappings).find(([key]) => key.toLowerCase() === repo.toLowerCase());
  if (entry) {
    try {
      const folder = await worktreePath(entry[1]);
      return { repo: entry[0], path: folder, source: 'manual' };
    } catch {
      // Fall through to the scan; a stale mapping should not hide a real checkout.
    }
  }
  const scanned = await scanRepositories(await getWorkspaceRoot());
  return scanned.find(row => row.repo.toLowerCase() === repo.toLowerCase()) ?? null;
}

/**
 * Update the workspace root.
 * @param {any} value
 */
export async function setWorkspaceRoot(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    throw new GitError('Use an absolute workspace folder.', 400, 'invalid-root');
  }
  const info = await stat(value).catch(() => null);
  if (!info?.isDirectory()) throw new GitError('The workspace folder does not exist.', 400, 'invalid-root');
  const root = await realpath(value);
  await persistRoot(root);
  return workspacePayload();
}

/**
 * Link a folder to a repository.
 * @param {string} repo
 * @param {string} value
 */
export async function linkRepo(repo, value) {
  requireRepo(repo);
  if (typeof value !== 'string' || !value) throw new GitError('Choose a local folder.', 400, 'invalid-path');
  const root = await getWorkspaceRoot();
  const requested = path.isAbsolute(value) ? value : path.resolve(root, value);
  if (!path.isAbsolute(value) && requested !== root && !requested.startsWith(root + path.sep)) {
    throw new GitError('Relative paths must stay inside the workspace.', 400, 'outside-root');
  }
  const folder = await worktreePath(requested);
  await persistMapping(repo, folder);
  return workspacePayload();
}

/** @param {string} repo */
export async function unlinkRepo(repo) {
  requireRepo(repo);
  await removeMapping(repo);
  return workspacePayload();
}

/**
 * Clone a GitHub repository into the configured workspace root.
 * @param {string} repo
 * @param {string | undefined} branch
 */
export async function cloneRepo(repo, branch) {
  requireRepo(repo);
  const root = await getWorkspaceRoot();
  await mkdir(root, { recursive: true });
  const name = repo.split('/')[1];
  if (!name || name === '.' || name === '..') throw new GitError('Invalid repository name.', 400, 'invalid-repo');
  const target = path.resolve(root, name);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new GitError('The clone target is outside the workspace.', 400, 'outside-root');
  }
  const exists = await stat(target).catch(() => null);
  if (exists) throw new GitError('A folder with that repository name already exists.', 409, 'target-exists');
  if (branch !== undefined && branch !== null && branch !== '') requireBranch(branch);
  const args = ['clone'];
  if (branch) args.push('--branch', branch);
  args.push('--', 'https://github.com/' + repo + '.git', target);
  const result = await run('git', args, { cwd: root, timeoutMs: 180_000, maxBytes: 256 * 1024 });
  if (result.code !== 0) {
    throw new GitError(result.output || 'Git clone failed.', 502, 'clone-failed');
  }
  await persistMapping(repo, await realpath(target));
  return { workspace: await workspacePayload(), repo: { repo, path: await realpath(target) } };
}
