import { createServer } from 'node:http';
import { stat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const build = path.join(root, 'www');
const index = path.join(build, 'index.html');
const stamp = (await stat(index)).mtimeMs;
async function checkFresh(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await checkFresh(file);
    else if (!entry.name.endsWith('.spec.ts') && (await stat(file)).mtimeMs > stamp) throw new Error('Production build is older than source; rebuild before isolated E2E.');
  }
}
await checkFresh(path.join(root, 'src'));
for (const name of ['angular.json', 'package.json', 'tsconfig.app.json', 'tsconfig.json']) {
  if ((await stat(path.join(root, name))).mtimeMs > stamp && name !== 'package.json') throw new Error('Production build is older than build configuration.');
}
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
let idleTimer;
function keepAlive() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { server.closeAllConnections(); server.close(); }, 15_000);
}
const server = createServer(async (req, res) => {
  keepAlive();
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  const url = new URL(req.url, 'http://127.0.0.1:43173');
  if (url.pathname === '/__bidmob_isolated_ready') { res.writeHead(200, { 'Content-Type': 'text/plain' }).end('isolated'); return; }
  try {
    const decoded = decodeURIComponent(url.pathname);
    const candidate = path.resolve(build, `.${decoded}`);
    if (candidate !== build && !candidate.startsWith(build + path.sep)) { res.writeHead(403).end(); return; }
    let file = candidate;
    try { if (!(await stat(file)).isFile()) file = index; } catch { file = index; }
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch { res.writeHead(400).end(); }
});
server.on('error', () => { console.error('Isolated frontend port unavailable.'); process.exitCode = 1; });
server.listen(43173, '127.0.0.1', keepAlive);
