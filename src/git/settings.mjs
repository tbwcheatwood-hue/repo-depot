import { stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  projectRoot, readLocalSettings, updateLocalSettings
} from '../local-settings.mjs';
import { GitError } from './errors.mjs';

export const repoPattern = /^[A-Za-z0-9][\w.-]*\/[\w.-]+$/;
const branchPattern = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/** @param {any} value */
export function validRepo(value) {
  if (typeof value !== 'string' || value.length > 240 || !repoPattern.test(value)) return false;
  const parts = value.split('/');
  return parts.length === 2 && !parts.some(part => part === '.' || part === '..' || part === '.git');
}

/** @param {any} value */
export function validBranch(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 200) return false;
  if (!branchPattern.test(value)) return false;
  if (value.includes('..') || value.includes('@{') || value.includes('//')) return false;
  if (value.startsWith('-') || value.endsWith('/') || value.endsWith('.') || value.endsWith('.lock')) return false;
  if (value === 'HEAD' || value === '@' || value === 'refs') return false;
  return true;
}

/** @param {any} value @param {string} [name] */
export function requireRepo(value, name = 'repo') {
  if (!validRepo(value)) throw new GitError('Enter a repository as owner/repo.', 400, 'invalid-repo');
  return value;
}

/** @param {any} value @param {string} [name] */
export function requireBranch(value, name = 'branch') {
  if (!validBranch(value)) throw new GitError('Enter a valid branch name.', 400, 'invalid-branch');
  return value;
}

/**
 * Parse HTTPS and SSH GitHub remotes into owner/repo.
 * @param {string} remote
 * @returns {string | null}
 */
export function parseGitHubRemote(remote) {
  const raw = String(remote ?? '').trim();
  if (!raw) return null;
  let ownerRepo = '';
  if (/^git@github\.com:/i.test(raw)) {
    ownerRepo = raw.replace(/^git@github\.com:/i, '');
  } else if (/^ssh:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      if (url.hostname.toLowerCase() !== 'github.com') return null;
      ownerRepo = url.pathname.replace(/^\/+/, '');
    } catch {
      return null;
    }
  } else if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      if (url.hostname.toLowerCase() !== 'github.com') return null;
      ownerRepo = url.pathname.replace(/^\/+/, '');
    } catch {
      return null;
    }
  } else if (/^github\.com[:/]/i.test(raw)) {
    ownerRepo = raw.replace(/^github\.com[:/]/i, '');
  } else {
    return null;
  }
  ownerRepo = ownerRepo.replace(/\/+$/, '').replace(/\.git$/i, '');
  const parts = ownerRepo.split('/').filter(Boolean);
  if (parts.length !== 2) return null;
  const repo = parts.join('/');
  return validRepo(repo) ? repo : null;
}

/** @returns {Promise<string>} */
export async function getWorkspaceRoot() {
  const settings = await readLocalSettings();
  const configured = settings.workspace?.root || process.env.REPO_DEPOT_WORKSPACE || '';
  if (configured) return path.resolve(configured);
  const parent = path.dirname(projectRoot);
  try {
    if ((await stat(parent)).isDirectory()) return parent;
  } catch {
    // Fall through to the user Projects folder.
  }
  return path.join(os.homedir(), 'Projects');
}

/** @returns {Promise<string>} */
export async function getConfiguredRoot() {
  const settings = await readLocalSettings();
  return settings.workspace?.root || process.env.REPO_DEPOT_WORKSPACE || '';
}

/** @returns {Promise<Record<string, string>>} */
export async function getMappings() {
  const settings = await readLocalSettings();
  const mappings = settings.workspace?.mappings;
  return mappings && typeof mappings === 'object' && !Array.isArray(mappings) ? mappings : {};
}

/** @param {string} root */
export async function persistRoot(root) {
  await updateLocalSettings(settings => {
    settings.workspace = { ...(settings.workspace ?? {}), root };
    return settings;
  });
}

/** @param {string} repo @param {string} folder */
export async function persistMapping(repo, folder) {
  await updateLocalSettings(settings => {
    const mappings = settings.workspace?.mappings && typeof settings.workspace.mappings === 'object'
      ? settings.workspace.mappings : {};
    settings.workspace = { ...(settings.workspace ?? {}), mappings: { ...mappings, [repo]: folder } };
    return settings;
  });
}

/** @param {string} repo */
export async function removeMapping(repo) {
  await updateLocalSettings(settings => {
    const mappings = settings.workspace?.mappings && typeof settings.workspace.mappings === 'object'
      ? { ...settings.workspace.mappings } : {};
    for (const key of Object.keys(mappings)) {
      if (key.toLowerCase() === repo.toLowerCase()) delete mappings[key];
    }
    settings.workspace = { ...(settings.workspace ?? {}), mappings };
    return settings;
  });
}
