const repoPattern = /^[A-Za-z0-9][\w.-]*\/[\w.-]+$/;

export const shaPattern = /^[a-f0-9]{40}$/i;
export const rerunnable = new Set(['failure', 'timed_out', 'action_required', 'startup_failure', 'cancelled']);

/** @param {string} input */
export function parseIssue(input) {
  const match = String(input ?? '').trim().match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)\/?(?:[?#].*)?$/i);
  if (!match || !Number.isSafeInteger(Number(match[2]))) return null;
  return { repo: match[1], number: Number(match[2]), url: 'https://github.com/' + match[1] + '/issues/' + Number(match[2]) };
}

/** @param {string} input */
export function parsePR(input) {
  const match = String(input ?? '').trim().match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)(?:\/(?:files|checks|commits)\/?)?(?:[?#].*)?\/?$/i);
  if (!match || !Number.isSafeInteger(Number(match[2]))) return null;
  return { repo: match[1], number: Number(match[2]), url: 'https://github.com/' + match[1] + '/pull/' + Number(match[2]) };
}

/** @param {any} repo */
export const validRepo = repo => typeof repo === 'string' && repoPattern.test(repo) && !['.', '..'].includes(repo.split('/')[1]);

/** @param {any} id */
export const validRun = id => /^[1-9]\d{0,15}$/.test(String(id)) && Number.isSafeInteger(Number(id));

/**
 * @param {any} repository
 * @returns {boolean}
 */
export const canPush = repository => Boolean(repository?.permissions?.push && !repository.archived && !repository.disabled);

/**
 * GitHub names the merge-commit flag `allow_merge_commit`; squash and rebase
 * use `allow_<method>_merge`.
 * @param {any} repository
 * @param {string} method
 */
export const allowsMerge = (repository, method) => Boolean(
  method === 'merge' ? repository?.allow_merge_commit : repository?.['allow_' + method + '_merge']
);

/** @param {any} tag */
export function validTag(tag) {
  return typeof tag === 'string' && tag.length > 0 && tag.length <= 240 &&
    !/[\x00-\x20\x7f~^:?*[\\]/.test(tag) && !tag.includes('..') && !tag.includes('@{') &&
    tag !== '@' && !tag.endsWith('.') &&
    tag.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.lock'));
}

/**
 * Throw a public error that `githubError` can map to an HTTP status.
 * @param {string} message
 * @param {number} [status]
 * @returns {never}
 */
export function reject(message, status = 409) {
  throw Object.assign(new Error(message), { publicStatus: status });
}
