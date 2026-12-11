import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
export const configPath = path.resolve(process.env.REPO_DEPOT_LOCAL_CONFIG || path.join(projectRoot, '.repo-depot.local.json'));

const PROVIDERS = new Set(['lmstudio', 'ollama']);

/** @returns {{ ai: any, workspace: any }} */
export function defaultLocalSettings() {
  const provider = PROVIDERS.has(process.env.AI_PROVIDER ?? '') ? process.env.AI_PROVIDER : 'lmstudio';
  return {
    ai: {
      provider,
      lmStudioUrl: process.env.LM_STUDIO_URL || 'http://127.0.0.1:1234/v1',
      ollamaUrl: process.env.OLLAMA_URL || 'http://127.0.0.1:11434',
      model: process.env.AI_MODEL || '',
      temperature: 0.2,
      maxTokens: 1400,
      maxContext: 8192
    },
    workspace: {
      root: process.env.REPO_DEPOT_WORKSPACE || '',
      mappings: {}
    }
  };
}

/** @param {any} value @returns {Record<string, string>} */
function cleanMappings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  /** @type {Record<string, string>} */
  const result = {};
  for (const [repo, folder] of Object.entries(value)) {
    if (typeof repo === 'string' && repo.length < 240 && typeof folder === 'string' && folder) result[repo] = folder;
  }
  return result;
}

/** @param {any} value */
function mergeSettings(value) {
  const defaults = defaultLocalSettings();
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const ai = source.ai && typeof source.ai === 'object' && !Array.isArray(source.ai) ? source.ai : {};
  const workspace = source.workspace && typeof source.workspace === 'object' && !Array.isArray(source.workspace) ? source.workspace : {};
  return {
    ai: { ...defaults.ai, ...ai, provider: PROVIDERS.has(ai.provider) ? ai.provider : defaults.ai.provider },
    workspace: { ...defaults.workspace, ...workspace, mappings: cleanMappings(workspace.mappings) }
  };
}

/** @returns {Promise<{ ai: any, workspace: any }>} */
export async function readLocalSettings() {
  try {
    const raw = await readFile(configPath, 'utf8');
    return mergeSettings(JSON.parse(raw));
  } catch {
    return defaultLocalSettings();
  }
}

/** @param {{ ai: any, workspace: any }} settings */
export async function writeLocalSettings(settings) {
  const clean = mergeSettings(settings);
  await mkdir(path.dirname(configPath), { recursive: true });
  const temp = configPath + '.tmp-' + process.pid + '-' + Math.random().toString(16).slice(2);
  await writeFile(temp, JSON.stringify(clean, null, 2) + '\n', { mode: 0o600 });
  await rename(temp, configPath);
  return clean;
}

/** @type {Promise<any>} */
let writeQueue = Promise.resolve();

/**
 * Serialize read-modify-write updates so the AI and workspace settings cannot
 * overwrite each other.
 * @param {(settings: { ai: any, workspace: any }) => any} updater
 */
export function updateLocalSettings(updater) {
  // A failed write must not poison every later settings update.
  writeQueue = writeQueue.catch(() => {}).then(async () => {
    const current = await readLocalSettings();
    const next = await updater(structuredClone(current));
    return writeLocalSettings(next && typeof next === 'object' ? next : current);
  });
  return writeQueue;
}
