import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { applyChanges } from './apply.mjs';
import { runCheck } from './check.mjs';
import { GitError } from './errors.mjs';
import { abortMerge, commitMergePush } from './pipeline.mjs';
import { inside, relativePath } from './paths.mjs';
import { statusFor } from './status.mjs';
import {
  cloneRepo, linkRepo, resolveRepo, setWorkspaceRoot, unlinkRepo, workspacePayload
} from './workspace.mjs';

/** @param {any} res @param {any} value @param {number} [status] */
function json(res, value, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  }).end(JSON.stringify(value));
}

/** @param {any} req */
async function readJson(req) {
  const type = String(req.headers['content-type'] ?? '');
  if (!type.toLowerCase().startsWith('application/json')) {
    throw new GitError('JSON required.', 415, 'json-required');
  }
  /** @type {Buffer[]} */
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 8 * 1024 * 1024) throw new GitError('The request is too large.', 413, 'too-large');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object required');
    return value;
  } catch {
    throw new GitError('Invalid JSON payload.', 400, 'invalid-json');
  }
}

/**
 * Handle every `/api/git/*` route. Returns false for any other path.
 * @param {any} req
 * @param {any} res
 * @param {URL} url
 */
export async function handleGitRequest(req, res, url) {
  if (url.pathname !== '/api/git' && !url.pathname.startsWith('/api/git/')) return false;
  try {
    if (url.pathname === '/api/git/workspace') {
      if (req.method === 'GET') return json(res, await workspacePayload()) || true;
      if (req.method !== 'POST') return json(res, { error: 'Method not allowed.' }, 405) || true;
      const body = await readJson(req);
      if (body.action === 'set-root') return json(res, await setWorkspaceRoot(body.root)) || true;
      if (body.action === 'map') return json(res, await linkRepo(body.repo, body.path)) || true;
      if (body.action === 'unmap') return json(res, await unlinkRepo(body.repo)) || true;
      if (body.action === 'clone') {
        const result = await cloneRepo(body.repo, body.branch);
        return json(res, { ok: true, workspace: result.workspace, repo: result.repo }) || true;
      }
      throw new GitError('Unknown workspace action.', 400, 'invalid-action');
    }

    if (url.pathname === '/api/git/status') {
      if (req.method !== 'GET') return json(res, { error: 'Method not allowed.' }, 405) || true;
      return json(res, await statusFor(url.searchParams.get('repo') ?? '')) || true;
    }

    if (req.method === 'GET' && url.pathname === '/api/git/file') {
      const repo = url.searchParams.get('repo') ?? '';
      const rel = relativePath(url.searchParams.get('path') ?? '');
      const found = await resolveRepo(repo);
      if (!found) throw new GitError('This repository is not linked to a local folder.', 404, 'not-mapped');
      const root = await realpath(found.path);
      const target = await realpath(path.resolve(root, rel)).catch(() => {
        throw new GitError('The file does not exist in this repository.', 404, 'not-found');
      });
      if (!inside(root, target)) throw new GitError('Paths must stay inside the repository.', 400, 'outside-root');
      const info = await stat(target);
      if (!info.isFile()) throw new GitError('The target is not a file.', 400, 'not-file');
      if (info.size > 512 * 1024) throw new GitError('The file is too large to load.', 413, 'file-too-large');
      return json(res, { ok: true, repo, path: rel, content: await readFile(target, 'utf8'), size: info.size }) || true;
    }
    if (req.method === 'POST' && url.pathname === '/api/git/apply') {
      return json(res, await applyChanges(await readJson(req))) || true;
    }
    if (req.method === 'POST' && url.pathname === '/api/git/run-check') {
      return json(res, await runCheck(await readJson(req))) || true;
    }
    if (req.method === 'POST' && url.pathname === '/api/git/commit-merge-push') {
      return json(res, await commitMergePush(await readJson(req))) || true;
    }
    if (req.method === 'POST' && url.pathname === '/api/git/abort-merge') {
      return json(res, await abortMerge(await readJson(req))) || true;
    }

    return json(res, { error: 'Page not found.' }, 404) || true;
  } catch (error) {
    const known = error instanceof GitError;
    if (!known && process.env.REPO_DEPOT_DEBUG === '1') console.error(error);
    const status = known ? error.status : 500;
    return json(res, {
      error: known ? error.message : 'The local Git operation failed.',
      ...(known && error.code ? { code: error.code } : {})
    }, status) || true;
  }
}
