import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('Fix streams a proposal, preserves local edits, and leaves a conflicting merge recoverable', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'repo-depot-fix-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const checkout = join(workspace, 'example');
  await mkdir(checkout);
  const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (file, value) => writeFile(join(checkout, file), value);
  const read = file => readFile(join(checkout, file), 'utf8');
  git('init', '-b', 'main');
  git('config', 'user.name', 'Repo Depot test');
  git('config', 'user.email', 'repo-depot@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  await write('fix.txt', 'base\n');
  await write('unrelated.txt', 'untouched\n');
  git('add', '.');
  git('commit', '-m', 'Initial files');

  const proposal = JSON.stringify({ summary: 'Update fixture', files: [
    { path: 'fix.txt', content: 'from model\n' },
    { path: 'created.txt', content: 'new file\n' }
  ] });
  const model = createServer((request, response) => {
    if (request.url === '/v1/models') return response.end(JSON.stringify({ data: [{ id: 'fixture' }] }));
    if (request.url === '/v1/chat/completions' && request.method === 'POST') {
      request.resume();
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      return response.end('data: ' + JSON.stringify({ choices: [{ delta: { content: proposal } }] }) + '\n\ndata: [DONE]\n\n');
    }
    response.writeHead(404).end();
  });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  t.after(() => { model.closeAllConnections(); model.close(); });
  process.env.REPO_DEPOT_LOCAL_CONFIG = join(workspace, 'settings.json');
  process.env.REPO_DEPOT_WORKSPACE = workspace;
  process.env.AI_PROVIDER = 'lmstudio';
  process.env.LM_STUDIO_URL = 'http://127.0.0.1:' + model.address().port + '/v1';
  const { createRepoDepotServer } = await import('../src/server/app.mjs');
  const server = createRepoDepotServer({ port: 0 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });

  const base = 'http://127.0.0.1:' + server.address().port;
  const repo = 'octo/example';
  const post = (route, body) => fetch(base + route, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ repo, ...body })
  });
  assert.equal((await post('/api/git/workspace', { action: 'map', path: checkout })).status, 200);
  await write('fix.txt', 'my preexisting edit\n');
  await write('unrelated.txt', 'my other edit\n');
  const stream = await post('/api/ai/stream', { messages: [{ role: 'user', content: 'Propose a change in the test worktree.' }] });
  assert.match(stream.headers.get('content-type'), /text\/event-stream/);
  const last = (await stream.text()).split('\n\n').find(event => event.startsWith('event: done'));
  const modelOutput = JSON.parse(last.split('\ndata: ')[1]).text;
  assert.equal(await read('fix.txt'), 'my preexisting edit\n');
  assert.equal((await post('/api/git/apply', JSON.parse(modelOutput))).status, 200);
  assert.equal(await read('fix.txt'), 'from model\n');
  assert.equal(await read('unrelated.txt'), 'my other edit\n');
  assert.equal((await post('/api/git/apply', { revert: true })).status, 200);
  assert.equal(await read('fix.txt'), 'my preexisting edit\n');
  assert.equal(await read('unrelated.txt'), 'my other edit\n');
  await assert.rejects(read('created.txt'), { code: 'ENOENT' });

  assert.equal((await post('/api/git/apply', JSON.parse(modelOutput))).status, 200);
  await write('fix.txt', 'edited after apply\n');
  assert.equal((await post('/api/git/apply', { revert: true })).status, 409);
  assert.equal(await read('fix.txt'), 'edited after apply\n');

  git('add', 'unrelated.txt');
  const selected = await post('/api/git/commit-merge-push', { files: ['fix.txt'], message: 'Commit only selection', merge: false, push: false });
  assert.equal((await selected.json()).ok, true);
  assert.equal(git('show', '--format=', '--name-only', 'HEAD'), 'fix.txt');
  assert.equal(git('diff', '--cached', '--name-only'), 'unrelated.txt');

  git('restore', '--staged', '--worktree', 'unrelated.txt');
  await rm(join(checkout, 'created.txt'));
  const main = git('rev-parse', 'HEAD');
  git('switch', '-c', 'topic', 'HEAD^');
  await write('fix.txt', 'conflict from topic\n');
  git('add', 'fix.txt');
  git('commit', '-m', 'Topic change');
  const topic = git('rev-parse', 'HEAD');
  const merge = await post('/api/git/commit-merge-push', { commit: false, push: false, targetBranch: 'main' });
  assert.equal((await merge.json()).conflict, true);
  assert.equal((await (await post('/api/git/abort-merge', {})).json()).ok, true);
  assert.equal(git('rev-parse', 'main'), main);
  assert.equal(git('rev-parse', 'topic'), topic);
  assert.equal(git('status', '--porcelain'), '');

  const original = await read('fix.txt');
  await write('fix.txt', 'from patch\n');
  const patch = git('diff', '--', 'fix.txt');
  git('restore', '--worktree', 'fix.txt');
  assert.equal((await post('/api/git/apply', { patches: [patch] })).status, 200);
  assert.equal(await read('fix.txt'), 'from patch\n');
  assert.equal((await post('/api/git/apply', { revert: true })).status, 200);
  assert.equal(await read('fix.txt'), original);

  await write('check.cjs', 'module.exports = true;\n');
  const check = await post('/api/git/run-check', { command: 'node --check check.cjs' });
  assert.equal((await check.json()).ok, true);
  const remote = join(workspace, 'remote.git');
  git('init', '--bare', remote);
  git('remote', 'add', 'origin', remote);
  const push = await post('/api/git/commit-merge-push', { commit: false, merge: false, push: true });
  assert.equal((await push.json()).ok, true);
  assert.equal(git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0], main);
});
