/**
 * Call one Repo Depot API route. Network failures throw; HTTP errors return a
 * `{ error }` object, matching the original call sites.
 * @param {string} path
 * @param {RequestInit} [options]
 * @returns {Promise<any>}
 */
export async function api(path, options = {}) {
  const { headers, ...rest } = options;
  let response;
  try {
    response = await fetch(path, {
      ...rest,
      headers: { Accept: 'application/json', ...(headers || {}) }
    });
  } catch {
    throw new Error('Could not reach the Repo Depot server.');
  }

  const text = await response.text();
  /** @type {any} */
  let result = null;
  if (text) {
    try {
      result = JSON.parse(text);
    } catch {
      throw new Error('The server returned an invalid response.');
    }
  }
  if (!response.ok) return { error: result?.error ?? 'Request failed.' };
  return result ?? {};
}

/**
 * @param {string} path
 * @param {any} body
 * @param {RequestInit} [options]
 */
export function postJSON(path, body, options = {}) {
  return api(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    body: JSON.stringify(body),
    ...options
  });
}
