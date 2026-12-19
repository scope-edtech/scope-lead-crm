// Builds the GitHub Pages site into ../docs: the same app, with the API running in the browser.
import { build } from 'esbuild';
import { cpSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..'), docs = join(root, 'docs');
rmSync(docs, { recursive: true, force: true });
cpSync(join(root, 'public'), docs, { recursive: true });
writeFileSync(join(docs, '.nojekyll'), '');

await build({
  entryPoints: [join(here, 'entry.mjs')],
  bundle: true, format: 'iife', minify: true, target: 'es2020', platform: 'browser',
  outfile: join(docs, 'assets', 'api.js'),
  inject: [join(here, 'shims/globals.mjs')],
  alias: { 'node:crypto': join(here, 'shims/node-crypto.mjs'), 'node:fs': join(here, 'shims/empty.mjs'), 'node:path': join(here, 'shims/empty.mjs') },
  nodePaths: [join(here, 'node_modules')],
  logLevel: 'warning',
  define: { __CRM_API__: JSON.stringify(existsSync(join(here, 'api-url.txt')) ? readFileSync(join(here, 'api-url.txt'), 'utf8').trim() : '') },
});
// wire the in-browser API and the connect screen into the page
cpSync(join(here, 'connect.js'), join(docs, 'assets', 'connect.js'));
const idx = join(docs, 'index.html');
writeFileSync(idx, readFileSync(idx, 'utf8').replace('<script src="assets/crm.js?v=13"></script>', '<script src="assets/api.js?v=13"></script>\n<script src="assets/connect.js?v=13"></script>\n<script src="assets/crm.js?v=13"></script>'));
const sw = join(docs, 'sw.js');
writeFileSync(sw, readFileSync(sw, 'utf8').replace("'manifest.webmanifest'", "'assets/connect.js?v=13', 'assets/api.js?v=13', 'manifest.webmanifest'"));
console.log('built', docs);
