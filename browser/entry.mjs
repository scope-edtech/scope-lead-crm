// GitHub Pages build: the Netlify API (netlify/functions/api.mjs) runs inside the page.
// Data lives in the private GitHub data repo, read and written with the token the user connects.
// Any /api/* request the app makes is answered here instead of going to a server.
import api from '../netlify/functions/api.mjs';

let conf = null;
try { conf = JSON.parse(localStorage.getItem('crm_conf') || 'null'); } catch { /* not connected */ }
if (conf?.token && conf?.repo) {
  Object.assign(process.env, {
    GITHUB_TOKEN: conf.token, DATA_REPO: conf.repo, DATA_BRANCH: conf.branch || 'main',
    SHEET_ID: conf.sheetId || '', SHEET_GID: conf.sheetGid || '0', SHEET_GVIZ: '1',
    SETUP_CODE: conf.setupCode || '', SHEET_WRITE_URL: conf.writeUrl || '', SHEET_WRITE_SECRET: conf.writeSecret || '',
    APP_URL: location.origin + location.pathname.replace(/[^/]*$/, ''),
  });
} else conf = null;

const COOKIE_KEY = 'crm_cookie';
const reply = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const realFetch = window.fetch.bind(window);

window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href);
  if (url.origin !== location.origin || !/^\/(?:.*\/)?api\//.test(url.pathname)) return realFetch(input, init);
  if (!conf) return reply({ error: 'Not connected to the data repo yet.' }, 503);

  const headers = new Map(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  const cookie = localStorage.getItem(COOKIE_KEY);
  if (cookie) headers.set('cookie', cookie);
  const text = typeof init.body === 'string' ? init.body : '';
  const req = {
    url: `${url.origin}/api/${url.pathname.split('/api/').pop()}${url.search}`,
    method: (init.method || 'GET').toUpperCase(),
    headers: { get: (k) => headers.get(String(k).toLowerCase()) ?? null },
    json: async () => JSON.parse(text),
  };
  const res = await api(req);
  const set = res.headers.get('x-crm-set-cookie');
  if (set) {
    const [pair] = set.split(';'), [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
    if (!value || /Max-Age=0/i.test(set)) localStorage.removeItem(COOKIE_KEY); else localStorage.setItem(COOKIE_KEY, `${name}=${value}`);
  }
  return res;
};
