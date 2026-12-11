import test from 'node:test';
import assert from 'node:assert/strict';
import { TtlCache } from '../src/github/cache.mjs';
import { GitHubClient } from '../src/github/client.mjs';

test('TtlCache expires values but keeps the ETag for revalidation', () => {
  let now = 1_000;
  const cache = new TtlCache({ ttlMs: 100, maxEntries: 10, now: () => now });
  cache.set('key', { id: 1 }, { etag: 'W/"one"' });

  assert.deepEqual(cache.get('key'), { id: 1 });
  assert.equal(cache.peek('key')?.etag, 'W/"one"');

  now = 1_100;
  assert.equal(cache.get('key'), undefined);
  assert.equal(cache.peek('key')?.etag, 'W/"one"');

  cache.markRevalidated('key', 100);
  assert.deepEqual(cache.get('key'), { id: 1 });

  now = 1_200;
  assert.equal(cache.get('key'), undefined);
});

test('TtlCache evicts the oldest entry when the limit is reached', () => {
  const cache = new TtlCache({ ttlMs: 1_000, maxEntries: 2 });
  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('c', 3);

  assert.equal(cache.size, 2);
  assert.equal(cache.peek('a'), undefined);
  assert.equal(cache.get('b'), 2);
  assert.equal(cache.get('c'), 3);

  // Re-setting an existing key makes it the newest entry.
  cache.set('b', 20);
  cache.set('d', 4);
  assert.equal(cache.peek('c'), undefined);
  assert.equal(cache.get('b'), 20);
  assert.equal(cache.get('d'), 4);
});

test('GitHubClient revalidates with If-None-Match and accepts 304', async () => {
  let now = 0;
  const cache = new TtlCache({ ttlMs: 0, maxEntries: 10, now: () => now });
  let calls = 0;
  /** @type {string[]} */
  const etags = [];

  const fetchImpl = async (url, init) => {
    calls += 1;
    const headers = /** @type {Record<string, string>} */ (init.headers);
    if (calls === 1) {
      return new Response(JSON.stringify({ login: 'octo' }), {
        status: 200,
        headers: { etag: 'W/"user"', 'x-ratelimit-remaining': '57', 'x-ratelimit-reset': '1900000000' }
      });
    }
    etags.push(headers['If-None-Match'] ?? '');
    return new Response(null, {
      status: 304,
      headers: { 'x-ratelimit-remaining': '56', 'x-ratelimit-reset': '1900000000' }
    });
  };

  const client = new GitHubClient({
    token: 'test-token',
    fetchImpl,
    cache,
    timeoutMs: 1_000,
    retries: 0,
    sleep: async () => {}
  });

  assert.deepEqual(await client.rest('user'), { login: 'octo' });
  now = 1;
  assert.deepEqual(await client.rest('user'), { login: 'octo' });

  assert.equal(calls, 2);
  assert.deepEqual(etags, ['W/"user"']);
  assert.equal(client.rateLimit().remaining, 56);
  assert.equal(client.rateLimit().limited, false);
  assert.equal(client.rateLimit().reset, 1_900_000_000);
});
