/**
 * Map an internal error to a public JSON error and HTTP status.
 * Never returns a stack trace or command output.
 * @param {any} error
 * @param {boolean} [write]
 * @returns {{ error: string, status: number }}
 */
export function githubError(error, write = false) {
  if (error?.publicStatus) {
    return { error: String(error.message || 'Request rejected.'), status: Number(error.publicStatus) };
  }
  const status = Number(error?.status);
  if ([401, 403, 404, 405, 409, 422].includes(status)) {
    const message = String(error?.message || 'GitHub rejected the request.').split('\n')[0].slice(0, 450);
    return { error: message, status };
  }
  return {
    error: write
      ? 'The result could not be confirmed. Check GitHub before retrying.'
      : 'GitHub could not load this data.',
    status: 502
  };
}
