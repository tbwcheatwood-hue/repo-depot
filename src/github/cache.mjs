/**
 * In-memory TTL cache with optional ETag storage and a hard entry limit.
 *
 * Entries stay readable with `peek()` after their TTL expires so the HTTP
 * client can use them for a conditional `If-None-Match` request.
 */
export class TtlCache {
  /**
   * @param {{ ttlMs?: number, maxEntries?: number, now?: () => number }} [options]
   */
  constructor({ ttlMs = 10_000, maxEntries = 500, now = Date.now } = {}) {
    this.ttlMs = Math.max(0, Number(ttlMs) || 0);
    this.maxEntries = Math.max(1, Number(maxEntries) || 1);
    this.now = now;
    /** @type {Map<string, { value: any, etag: string | null, storedAt: number, expiresAt: number }>} */
    this.entries = new Map();
  }

  /** @returns {number} */
  get size() {
    return this.entries.size;
  }

  /**
   * Return a fresh value, or `undefined` when the entry is missing or expired.
   * @param {string} key
   */
  get(key) {
    const entry = this.entries.get(key);
    return entry && entry.expiresAt > this.now() ? entry.value : undefined;
  }

  /**
   * Return the stored entry even after its TTL expires.
   * @param {string} key
   */
  peek(key) {
    return this.entries.get(key);
  }

  /**
   * @param {string} key
   * @param {any} value
   * @param {{ ttlMs?: number, etag?: string | null }} [options]
   */
  set(key, value, { ttlMs = this.ttlMs, etag = null } = {}) {
    const now = this.now();
    const lifetime = ttlMs === Infinity ? Infinity : Math.max(0, Number(ttlMs) || 0);
    // Delete first so a refreshed key moves to the newest position.
    this.entries.delete(key);
    const entry = {
      value,
      etag: typeof etag === 'string' && etag ? etag : null,
      storedAt: now,
      expiresAt: lifetime === Infinity ? Infinity : now + lifetime
    };
    this.entries.set(key, entry);
    this.#trim();
    return entry;
  }

  /**
   * Extend an existing entry after GitHub answers `304 Not Modified`.
   * @param {string} key
   * @param {number} [ttlMs]
   */
  markRevalidated(key, ttlMs = this.ttlMs) {
    const entry = this.entries.get(key);
    if (!entry) return false;
    entry.expiresAt = ttlMs === Infinity ? Infinity : this.now() + Math.max(0, Number(ttlMs) || 0);
    return true;
  }

  /** @param {string} key */
  delete(key) {
    return this.entries.delete(key);
  }

  clear() {
    this.entries.clear();
  }

  #trim() {
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
