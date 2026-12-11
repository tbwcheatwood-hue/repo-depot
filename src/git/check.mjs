import { GitError } from './errors.mjs';
import { run } from './exec.mjs';
import { resolveRepo } from './workspace.mjs';

const ALLOWED = [
  ['npm', 'test'],
  ['npm', 'run', 'test'],
  ['npm', 'run', 'build'],
  ['npm', 'run', 'lint'],
  ['node', '--test'],
  ['node', '--check'],
  ['cargo', 'test'],
  ['cargo', 'build'],
  ['cargo', 'check'],
  ['cargo', 'clippy'],
  ['pytest'],
  ['python', '-m', 'pytest'],
  ['python3', '-m', 'pytest'],
  ['python', '-m', 'unittest'],
  ['python3', '-m', 'unittest'],
  ['go', 'test', './...'],
  ['make', 'test'],
  ['ruff', 'check']
];

/**
 * Split a command into arguments without a shell. Quotes group words, but no
 * shell expansion, globbing or redirection is performed.
 * @param {string} command
 */
export function parseCommand(command) {
  if (typeof command !== 'string' || !command.trim() || command.length > 512) {
    throw new GitError('Enter a check command.', 400, 'invalid-command');
  }
  if (/[;&|$<>`\\\n\r]/.test(command)) {
    throw new GitError('Shell operators are not allowed in a check command.', 400, 'unsafe-command');
  }
  const args = [];
  const pattern = /"([^"]*)"|'([^']*)'|([^\s]+)/g;
  let match;
  while ((match = pattern.exec(command))) {
    const value = match[1] ?? match[2] ?? match[3];
    if (value) args.push(value);
    if (args.length > 64) throw new GitError('The check command has too many arguments.', 400, 'invalid-command');
  }
  if (!args.length) throw new GitError('Enter a check command.', 400, 'invalid-command');
  return args;
}

/** @param {string[]} args */
function allowlisted(args) {
  return ALLOWED.some(prefix => prefix.every((token, index) => args[index] === token));
}

/**
 * Run a repository check command.
 * @param {any} body
 */
export async function runCheck(body) {
  const found = await resolveRepo(body?.repo);
  if (!found) throw new GitError('This repository is not linked to a local folder.', 404, 'not-mapped');
  const args = parseCommand(body?.command);
  if (!allowlisted(args) && body?.confirm !== true) {
    throw new GitError('Confirm this custom check command before it runs.', 400, 'confirmation-required');
  }
  const result = await run(args[0], args.slice(1), {
    cwd: found.path,
    timeoutMs: 120_000,
    maxBytes: 200 * 1024
  });
  return {
    ok: result.code === 0,
    code: result.code,
    output: result.output,
    truncated: result.truncated,
    timedOut: result.timedOut,
    command: args.join(' ')
  };
}
