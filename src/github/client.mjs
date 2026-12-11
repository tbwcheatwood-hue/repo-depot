import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { TtlCache } from './cache.mjs';

const exec = promisify(execFile);

/**
 * Error type that carries the HTTP status and rate-limit hints without ever
 * exposing a stack trace to the browser.
 */
export class GitHubApiError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, retryAfter?: number, body?: any }} [options]
   */
  constructor(message, { status = 0, retryAfter = 0, body = null } = {}) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
    this.retryAfter = retryAfter;
    this.body = body;
  }
}

/** @param {string} name @param {number} fallback @returns {number} */
function envNumber(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * Read a token from the environment first, then fall back to the GitHub CLI
 * session that existing Repo Depot installs already use.
 * @returns {Promise<string | null>}
 */
export async function resolveGitHubToken() {
  const fromEnv = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const { stdout } = await exec('gh', ['auth', 'token', '--hostname', process.env.GITHUB_HOSTNAME || 'github.com'], {
      timeout: 5_000
    });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/** @param {Headers} headers */
function readRateLimit(headers) {
  const remaining = headers.get('x-ratelimit-remaining');
  const reset = headers.get('x-ratelimit-reset');
  const retryAfter = headers.get('retry-after');
  return {
    remaining: remaining === null ? null : Number(remaining),
    reset: reset === null ? null : Number(reset),
    retryAfter: retryAfter === null ? null : parseRetryAfter(retryAfter)
  };
}

/** @param {string} value */
function parseRetryAfter(value) {
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, Math.ceil((date - Date.now()) / 1000)) : 0;
}

/** @param {string | null} link */
function nextLink(link) {
  if (!link) return null;
  const match = link.match(/<([^>]+)>\s*;\s*rel="next"/);
  return match ? match[1] : null;
}

export class GitHubClient {
  /**
   * @param {{
   *   token?: string | null,
   *   tokenProvider?: (() => Promise<string | null>) | null,
   *   fetchImpl?: typeof fetch | null,
   *   baseUrl?: string,
   *   timeoutMs?: number,
   *   retries?: number,
   *   cache?: TtlCache | null,
   *   sleep?: (ms: number) => Promise<any>
   * }} [options]
   */
  constructor({
    token = null,
    tokenProvider = null,
    fetchImpl = null,
    baseUrl = process.env.GITHUB_API_URL || 'https://api.github.com',
    timeoutMs = envNumber('REPO_DEPOT_REQUEST_TIMEOUT_MS', 15_000) || 15_000,
    retries = envNumber('REPO_DEPOT_HTTP_RETRIES', 2),
    cache = null,
    sleep = delay
  } = {}) {
    this.token = token;
    this.tokenProvider = tokenProvider;
    this.fetchImpl = fetchImpl || ((...args) => globalThis.fetch(...args));
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.timeoutMs = Math.max(1, Number(timeoutMs) || 15_000);
    this.retries = Math.max(0, Math.min(5, Number(retries) || 0));
    this.cache = cache || new TtlCache({
      ttlMs: envNumber('REPO_DEPOT_CACHE_TTL_MS', 10_000),
      maxEntries: envNumber('REPO_DEPOT_CACHE_MAX_ENTRIES', 500) || 500
    });
    this.sleep = sleep;
    /** @type {{ remaining: number | null, reset: number | null, retryAfter: number | null, updatedAt: number }} */
    this._rateLimit = { remaining: null, reset: null, retryAfter: null, updatedAt: 0 };
  }

  /** @returns {Promise<string | null>} */
  async ensureToken() {
    if (this.token) return this.token;
    if (this.tokenProvider) this.token = await this.tokenProvider();
    return this.token;
  }

  /** @returns {Promise<boolean>} */
  async hasToken() {
    return Boolean(await this.ensureToken());
  }

  /** @returns {{ remaining: number | null, reset: number | null, retryAfter: number | null, updatedAt: number, limited: boolean, unknown: boolean }} */
  rateLimit() {
    const { remaining, reset, retryAfter, updatedAt } = this._rateLimit;
    return {
      remaining,
      reset,
      retryAfter,
      updatedAt,
      limited: remaining === 0,
      unknown: updatedAt === 0
    };
  }

  clearCache() {
    this.cache.clear();
  }

  /**
   * Perform a REST request and return the parsed JSON body.
   * @param {string} path
   * @param {{ method?: string, body?: any, headers?: Record<string, string>, fresh?: boolean, cache?: boolean }} [options]
   */
  async rest(path, options = {}) {
    const { data } = await this.#request(path, options);
    return data;
  }

  /**
   * Follow GitHub's `Link: rel="next"` pages. Returns one body per page, like
   * the old `gh api --paginate --jq @json` adapter.
   * @param {string} path
   * @param {{ maxPages?: number, fresh?: boolean, cache?: boolean, headers?: Record<string, string> }} [options]
   */
  async paginate(path, { maxPages = 20, ...options } = {}) {
    /** @type {any[]} */
    const pages = [];
    let next = path;
    let guard = 0;
    while (next && guard < maxPages) {
      guard += 1;
      const { data, headers } = await this.#request(next, options);
      pages.push(data);
      next = nextLink(headers.get('link'));
    }
    return pages;
  }

  /**
   * @param {string} query
   * @param {Record<string, any>} [variables]
   * @param {{ headers?: Record<string, string> }} [options]
   */
  async graphql(query, variables = {}, options = {}) {
    const { data } = await this.#request('graphql', {
      method: 'POST',
      body: { query, variables },
      cache: false,
      headers: options.headers
    });
    if (data?.errors?.length && !data?.data) {
      const message = data.errors.map(/** @param {{ message?: string }} item */ item => item.message || 'GraphQL error').join('; ');
      throw new GitHubApiError(message.slice(0, 450), { status: 200, body: data });
    }
    return data?.data ?? {};
  }

  /**
   * @param {string} path
   * @param {{ method?: string, body?: any, headers?: Record<string, string>, fresh?: boolean, cache?: boolean }} [options]
   */
  async #request(path, { method = 'GET', body, headers = {}, fresh = false, cache = true } = {}) {
    const token = await this.ensureToken();
    if (!token) throw new GitHubApiError('GitHub authentication is not configured. Set GITHUB_TOKEN or sign in with the GitHub CLI.', { status: 0 });

    const url = /^https?:\/\//i.test(path) ? path : this.baseUrl + '/' + String(path).replace(/^\/+/, '');
    const verb = String(method).toUpperCase();
    const key = verb + ' ' + url;
    const cacheable = verb === 'GET' && cache !== false;
    const cached = cacheable ? this.cache.peek(key) : undefined;

    if (cacheable && !fresh && cached && cached.expiresAt > this.cache.now()) {
      return { data: cached.value, headers: new Headers(), cached: true };
    }

    /** @type {Record<string, string>} */
    const requestHeaders = {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'repo-depot',
      ...headers
    };
    if (cacheable && cached?.etag) requestHeaders['If-None-Match'] = cached.etag;
    const payload = body === undefined ? undefined : JSON.stringify(body);

    for (let attempt = 0; ; attempt += 1) {
      let response;
      try {
        response = await this.fetchImpl(url, {
          method: verb,
          headers: requestHeaders,
          body: payload,
          signal: AbortSignal.timeout(this.timeoutMs)
        });
      } catch {
        if (attempt < this.retries) {
          await this.sleep(this.#backoff(attempt));
          continue;
        }
        throw new GitHubApiError('GitHub could not be reached.', { status: 0 });
      }

      const limits = readRateLimit(response.headers);
      this.#recordRateLimit(limits);

      if (response.status === 304) {
        if (!cached) throw new GitHubApiError('GitHub returned an empty cached response.', { status: 304 });
        this.cache.markRevalidated(key, this.cache.ttlMs);
        return { data: cached.value, headers: response.headers, cached: true };
      }

      if (response.ok) {
        const data = response.status === 204 ? null : await this.#parse(response);
        if (cacheable) {
          const etag = response.headers.get('etag');
          if (etag) this.cache.set(key, data, { etag, ttlMs: this.cache.ttlMs });
        }
        return { data, headers: response.headers };
      }

      const error = await this.#error(response, limits);
      if (response.status >= 500 && attempt < this.retries) {
        await this.sleep(this.#backoff(attempt));
        continue;
      }
      if (response.status === 403 && attempt < this.retries && this.#rateLimitWait(limits) > 0) {
        const wait = this.#rateLimitWait(limits);
        if (wait <= 2_000) {
          await this.sleep(wait);
          continue;
        }
      }
      throw error;
    }
  }

  /** @param {Response} response */
  async #parse(response) {
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new GitHubApiError('GitHub returned an invalid response.', { status: response.status });
    }
  }

  /**
   * @param {Response} response
   * @param {{ retryAfter: number | null }} limits
   */
  async #error(response, limits) {
    const text = await response.text().catch(() => '');
    let body = null;
    if (text) {
      try { body = JSON.parse(text); } catch { body = null; }
    }
    const message = typeof body?.message === 'string' && body.message
      ? body.message
      : 'GitHub API request failed (HTTP ' + response.status + ').';
    return new GitHubApiError(message.slice(0, 450), {
      status: response.status,
      retryAfter: limits.retryAfter || 0,
      body
    });
  }

  /** @param {{ remaining: number | null, reset: number | null, retryAfter: number | null }} limits */
  #recordRateLimit(limits) {
    if (limits.remaining !== null) this._rateLimit.remaining = limits.remaining;
    if (limits.reset !== null) this._rateLimit.reset = limits.reset;
    if (limits.retryAfter !== null) this._rateLimit.retryAfter = limits.retryAfter;
    if (limits.remaining !== null || limits.reset !== null || limits.retryAfter !== null) {
      this._rateLimit.updatedAt = Date.now();
    }
  }

  /** @param {{ reset: number | null, retryAfter: number | null }} limits */
  #rateLimitWait(limits) {
    if (limits.retryAfter) return limits.retryAfter * 1_000;
    if (limits.reset) return Math.max(0, limits.reset * 1_000 - Date.now());
    return 0;
  }

  /** @param {number} attempt */
  #backoff(attempt) {
    return Math.min(2_000, 250 * 2 ** attempt);
  }
}

/** @type {GitHubClient | null} */
let defaultClient = null;

/** @returns {GitHubClient} */
export function getClient() {
  defaultClient ??= new GitHubClient({ tokenProvider: resolveGitHubToken });
  return defaultClient;
}

/** Replace the singleton in tests. @param {GitHubClient | null} client */
export function setClient(client) {
  defaultClient = client;
}

/** @returns {{ remaining: number | null, reset: number | null, retryAfter: number | null, updatedAt: number, limited: boolean, unknown: boolean }} */
export function getRateLimit() {
  return getClient().rateLimit();
}

export function clearGitHubCache() {
  getClient().clearCache();
}
