// Local preview with the same routes as Netlify.
// Put settings in .env at the repo root (git-ignored), e.g.
//   DATA_DIR=.data            store files in a local folder instead of GitHub
//   SHEET_ID=...  SHEET_GID=...  SETUP_CODE=...
// Then: node scripts/dev-server.mjs   ->  http://localhost:8890
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT || process.argv[2] || 8890);
const envFile = join(root, '.env');
if (existsSync(envFile)) for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
if (process.env.DATA_DIR) process.env.DATA_DIR = resolve(root, process.env.DATA_DIR);

const api = (await import(pathToFileURL(join(root, 'netlify/functions/api.mjs')).href)).default;
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const chunks = []; for await (const ch of req) chunks.push(ch);
      const r = await api(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }));
      const headers = Object.fromEntries(r.headers);
      res.writeHead(r.status, headers);
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    const path = url.pathname === '/' ? '/index.html' : url.pathname;
    if (path.includes('..')) { res.writeHead(404); return res.end(); }
    const file = normalize(join(root, 'public', path));
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch (err) {
    res.writeHead(err.code === 'ENOENT' ? 404 : 500, { 'content-type': 'text/plain' });
    res.end(err.code === 'ENOENT' ? 'Not found' : String(err));
  }
}).listen(port, '127.0.0.1', () => console.log(`Scope CRM on http://localhost:${port}  (store: ${process.env.DATA_DIR || process.env.DATA_REPO})`));
