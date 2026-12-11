import { execFile } from 'node:child_process';

/**
 * Run one executable with an argument array. Never uses a shell.
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string, timeoutMs?: number, maxBytes?: number, env?: Record<string, string> }} [options]
 */
export function run(command, args, options = {}) {
  const maxBytes = Math.max(1024, options.maxBytes ?? 512 * 1024);
  const timeoutMs = options.timeoutMs ?? 30_000;
  return new Promise(resolve => {
    const child = execFile(command, args, {
      cwd: options.cwd,
      timeout: timeoutMs,
      maxBuffer: Math.max(maxBytes * 2, 1024 * 1024),
      windowsHide: true,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_PAGER: 'cat',
        LC_ALL: 'C',
        ...(options.env ?? {})
      }
    }, (error, stdout = '', stderr = '') => {
      const output = [stdout, stderr].filter(Boolean).join('');
      const truncated = output.length > maxBytes;
      const timedOut = Boolean(error && (error.killed || error.signal === 'SIGTERM'));
      const code = error
        ? timedOut ? 124 : typeof error.code === 'number' ? error.code : error.code === 'ENOENT' ? 127 : 1
        : 0;
      resolve({
        code,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
        output: truncated ? output.slice(0, maxBytes) + '\n… output truncated …' : output,
        truncated,
        timedOut,
        error: error ? error.message : ''
      });
    });
    // Keep a reference so a future timeout can be observed if needed.
    void child;
  });
}

/**
 * Run Git in a repository directory.
 * @param {string} cwd
 * @param {string[]} args
 * @param {{ timeoutMs?: number, maxBytes?: number }} [options]
 */
export function git(cwd, args, options = {}) {
  return run('git', args, { cwd, ...options });
}

/**
 * Capture at most `limit` characters from a diff or command output.
 * @param {string} value
 * @param {number} [limit]
 */
export function cap(value, limit = 400 * 1024) {
  const text = String(value ?? '');
  if (text.length <= limit) return text;
  return text.slice(0, limit) + '\n… diff truncated at ' + Math.round(limit / 1024) + ' KB …';
}

/**
 * Shorten a command output for a step log.
 * @param {string} value
 */
export function stepOutput(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  return cap(text, 8 * 1024);
}
