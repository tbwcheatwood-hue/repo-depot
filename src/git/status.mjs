import { GitError } from './errors.mjs';
import { cap, git } from './exec.mjs';
import { resolveRepo } from './workspace.mjs';

/**
 * Parse `git status --porcelain=v1 -z`.
 * @param {string} raw
 */
export function parsePorcelain(raw) {
  /** @type {{ path: string, status: string, staged: boolean, unstaged: boolean, untracked: boolean, originalPath?: string }[]} */
  const files = [];
  const records = String(raw ?? '').split('\0');
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!record || record.length < 4) continue;
    const x = record[0];
    const y = record[1];
    if (x === '!' || y === '!') continue;
    const file = record.slice(3);
    /** @type {{ path: string, status: string, staged: boolean, unstaged: boolean, untracked: boolean, originalPath?: string }} */
    const row = {
      path: file,
      status: (x + y).trim() || 'modified',
      staged: x !== ' ' && x !== '?',
      unstaged: y !== ' ' && y !== '?',
      untracked: x === '?' && y === '?'
    };
    if (x === 'R' || x === 'C') {
      const original = records[index + 1];
      if (original) {
        row.originalPath = original;
        index += 1;
      }
    }
    files.push(row);
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/** @param {string} value */
function lines(value) {
  return String(value ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

/**
 * Resolve and read the local status for a mapped repository.
 * @param {string} repo
 */
export async function statusFor(repo) {
  const found = await resolveRepo(repo);
  if (!found) throw new GitError('This repository is not linked to a local folder.', 404, 'not-mapped');
  const cwd = found.path;

  const [
    porcelain, symbolic, shortHead, upstreamResult, remoteResult,
    conflictResult, mergeHeadResult, defaultResult, branchResult
  ] = await Promise.all([
    git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], { maxBytes: 4 * 1024 * 1024 }),
    git(cwd, ['symbolic-ref', '--short', 'HEAD'], { maxBytes: 4 * 1024 }),
    git(cwd, ['rev-parse', '--short', 'HEAD'], { maxBytes: 4 * 1024 }),
    git(cwd, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { maxBytes: 4 * 1024 }),
    git(cwd, ['remote', 'get-url', 'origin'], { maxBytes: 8 * 1024 }),
    git(cwd, ['diff', '--name-only', '--diff-filter=U'], { maxBytes: 64 * 1024 }),
    git(cwd, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { maxBytes: 4 * 1024 }),
    git(cwd, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { maxBytes: 4 * 1024 }),
    git(cwd, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes/origin'], { maxBytes: 256 * 1024 })
  ]);

  if (porcelain.code !== 0) {
    throw new GitError(porcelain.output || 'Could not read the Git status.', 500, 'status-failed');
  }
  const detached = symbolic.code !== 0;
  const branch = detached ? (shortHead.stdout.trim() || 'HEAD') : symbolic.stdout.trim();
  const upstream = upstreamResult.code === 0 ? upstreamResult.stdout.trim() || null : null;
  const remoteUrl = remoteResult.code === 0 ? remoteResult.stdout.trim() || null : null;
  const conflicts = [...new Set(lines(conflictResult.output))];
  const mergeInProgress = mergeHeadResult.code === 0;

  let ahead = 0;
  let behind = 0;
  if (upstream) {
    const counts = await git(cwd, ['rev-list', '--left-right', '--count', '@{u}...HEAD'], { maxBytes: 4 * 1024 });
    if (counts.code === 0) {
      const [left, right] = counts.stdout.trim().split(/\s+/).map(Number);
      behind = Number.isFinite(left) ? left : 0;
      ahead = Number.isFinite(right) ? right : 0;
    }
  }

  let defaultBranch = defaultResult.code === 0 ? defaultResult.stdout.trim().replace(/^origin\//, '') : '';
  if (!defaultBranch) {
    for (const candidate of ['main', 'master']) {
      const local = await git(cwd, ['show-ref', '--verify', '--quiet', 'refs/heads/' + candidate], { maxBytes: 4 * 1024 });
      if (local.code === 0) {
        defaultBranch = candidate;
        break;
      }
      const remote = await git(cwd, ['show-ref', '--verify', '--quiet', 'refs/remotes/origin/' + candidate], { maxBytes: 4 * 1024 });
      if (remote.code === 0) {
        defaultBranch = candidate;
        break;
      }
    }
  }
  if (!defaultBranch) defaultBranch = detached ? 'main' : branch;
  const branches = [...new Set(lines(branchResult.stdout).map(name => name.replace(/^origin\//, '')))]
    .filter(name => name && name !== 'HEAD' && name !== 'origin/HEAD')
    .sort((a, b) => a.localeCompare(b));
  if (defaultBranch && !branches.includes(defaultBranch)) branches.unshift(defaultBranch);
  if (branch && !branches.includes(branch)) branches.unshift(branch);

  const [combined, staged, unstaged] = await Promise.all([
    git(cwd, ['diff', 'HEAD'], { maxBytes: 1024 * 1024 }),
    git(cwd, ['diff', '--cached'], { maxBytes: 1024 * 1024 }),
    git(cwd, ['diff'], { maxBytes: 1024 * 1024 })
  ]);
  let diff = combined.code === 0 ? combined.stdout : '';
  if (!diff) {
    const fallback = [staged.stdout, unstaged.stdout].filter(Boolean).join('\n');
    diff = fallback;
  }

  const files = parsePorcelain(porcelain.stdout);
  return {
    repo: found.repo,
    path: cwd,
    branch,
    defaultBranch,
    branches,
    targetBranch: defaultBranch,
    upstream,
    ahead,
    behind,
    clean: files.length === 0 && conflicts.length === 0 && !mergeInProgress,
    detached,
    hasRemote: Boolean(remoteUrl),
    remoteUrl,
    conflicts,
    files,
    diff: cap(diff),
    stagedDiff: cap(staged.stdout),
    unstagedDiff: cap(unstaged.stdout),
    mergeInProgress,
    source: found.source
  };
}
