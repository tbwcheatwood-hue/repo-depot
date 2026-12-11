import { readFile } from 'node:fs/promises';
import { createRepoDepotServer } from './src/server/app.mjs';

const requestedPort = Number(process.env.PORT ?? 4174);
const port = Number.isInteger(requestedPort) && requestedPort >= 0 && requestedPort <= 65_535 ? requestedPort : 4174;
const host = process.env.REPO_DEPOT_HOST || '127.0.0.1';
const revision = (await readFile(new URL('./VERSION', import.meta.url), 'utf8').catch(() => 'workspace')).trim();

const server = createRepoDepotServer({ port, host, revision });
let closing = false;

/**
 * Close open connections and stop the process cleanly.
 * @param {string} signal
 */
function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log('Repo Depot stopping on ' + signal + '.');
  server.close(() => process.exit(0));
  server.closeIdleConnections?.();
  /** @type {any} */ (setTimeout(() => {
    server.closeAllConnections?.();
    process.exit(1);
  }, 5_000)).unref?.();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.on('error', error => {
  console.error('Repo Depot could not start:', error.message);
  process.exitCode = 1;
});

server.listen(port, host, () => {
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  console.log('Repo Depot running at http://' + host + ':' + actualPort);
});
