import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { owner } from './config.mjs';

/** @type {Promise<any> | null} */
let snapshotPromise = null;

/**
 * @returns {string}
 */
export function snapshotPath() {
  return process.env.REPO_DEPOT_SNAPSHOT || fileURLToPath(new URL('../../data/snapshot.json', import.meta.url));
}

/**
 * Load the optional offline snapshot once per process.
 * @param {string} expectedOwner
 * @returns {Promise<any | null>}
 */
export async function loadSnapshot(expectedOwner = owner) {
  snapshotPromise ??= readFile(snapshotPath(), 'utf8').then(JSON.parse).catch(() => null);
  const snapshot = await snapshotPromise;
  return snapshot?.owner === expectedOwner ? snapshot : null;
}

export function resetSnapshot() {
  snapshotPromise = null;
}
