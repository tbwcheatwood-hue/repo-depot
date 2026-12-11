import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { session } from './config.mjs';

/** @type {Promise<any> | null} */
let snapshotPromise = null;

/**
 * @returns {string}
 */
function snapshotPath() {
  return process.env.REPO_DEPOT_SNAPSHOT || fileURLToPath(new URL('../../data/snapshot.json', import.meta.url));
}

/**
 * Load the optional offline snapshot once per process.
 * @param {string | null} expectedOwner
 * @returns {Promise<any | null>}
 */
export async function loadSnapshot(expectedOwner = session.snapshotOwner) {
  snapshotPromise ??= readFile(snapshotPath(), 'utf8').then(JSON.parse).catch(() => null);
  const snapshot = await snapshotPromise;
  return expectedOwner && typeof snapshot?.owner === 'string' && snapshot.owner.toLowerCase() === expectedOwner.toLowerCase() ? snapshot : null;
}
