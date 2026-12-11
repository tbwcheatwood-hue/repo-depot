import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const publicRoot = fileURLToPath(new URL('../../public/', import.meta.url));

const contentTypes = new Map([
  ['.html', 'text/html'],
  ['.css', 'text/css'],
  ['.js', 'text/javascript'],
  ['.mjs', 'text/javascript'],
  ['.json', 'application/json'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.woff2', 'font/woff2'],
  ['.map', 'application/json'],
  ['.txt', 'text/plain']
]);

const textTypes = new Set(['text/html', 'text/css', 'text/javascript', 'application/json', 'image/svg+xml', 'text/plain']);

/**
 * Convert a URL pathname into a safe relative path, or `null`.
 * Rejects encoded traversal, null bytes, backslashes and dotfiles.
 * @param {string} pathname
 * @returns {string | null}
 */
export function safeRelativePath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (!decoded.startsWith('/')) return null;
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const relative = decoded.replace(/^\/+/, '');
  if (!relative) return 'index.html';
  const parts = relative.split('/');
  if (parts.some(part => !part || part === '..' || part.startsWith('.'))) return null;
  return relative;
}

/**
 * Resolve a request path to a file inside the public directory.
 * @param {string} pathname
 * @param {string} [root]
 * @returns {Promise<{ path: string, size: number, type: string } | null>}
 */
export async function resolveStatic(pathname, root = publicRoot) {
  const relative = safeRelativePath(pathname);
  if (!relative) return null;
  const base = path.resolve(root);
  const target = path.resolve(base, relative);
  if (target !== base && !target.startsWith(base + path.sep)) return null;

  let info;
  try {
    info = await stat(target);
  } catch {
    return null;
  }
  if (!info.isFile()) return null;

  // Refuse symlinks that point outside the public directory.
  let real;
  let realRoot;
  try {
    [real, realRoot] = await Promise.all([realpath(target), realpath(base)]);
  } catch {
    return null;
  }
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) return null;

  const type = contentTypes.get(path.extname(real).toLowerCase()) ?? 'application/octet-stream';
  return { path: real, size: info.size, type: textTypes.has(type) ? type + '; charset=utf-8' : type };
}

/**
 * Serve a static asset. Returns `false` when the path is not a public file.
 * @param {any} req
 * @param {any} res
 * @param {URL} url
 * @returns {Promise<boolean>}
 */
export async function sendStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const file = await resolveStatic(url.pathname);
  if (!file) return false;
  let content;
  try {
    content = await readFile(file.path);
  } catch {
    return false;
  }
  res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': content.length });
  res.end(req.method === 'HEAD' ? undefined : content);
  return true;
}
