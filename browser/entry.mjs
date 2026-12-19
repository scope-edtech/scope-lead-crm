// GitHub Pages build: the Netlify API (netlify/functions/api.mjs) runs inside the page.
// Data lives in the private GitHub data repo, read and written with the token the user connects.
// Any /api/* request the app makes is answered here instead of going to a server.
import api from '../netlify/functions/api.mjs';

// The lead tabs read when the connect screen leaves "Lead sheets" empty.
export const DEFAULT_SOURCES = [
  { id: '19sfwXWZh2TPzLY3ocqdYyJ4igyZJIBjsXlURFvCeD6k', tab: 'Sheet2', label: 'Meta: Nashik internship (Nov)' },
  { id: '19sfwXWZh2TPzLY3ocqdYyJ4igyZJIBjsXlURFvCeD6k', tab: 'NASHIK INTERNSHIP FORM V2 (v3)', label: 'Meta: Nashik internship (Dec)' },
  { id: '1HCR29u5u_nQXlHdgI4VXCtwhjHHAB1S9FuubSWwmN_0', tab: 'Sheet1', label: 'Website landing page' },
];
/** "Lead sheets" box: one tab per line, "sheet link or id | tab name | label" (label optional). */
export function parseSources(text) {
  return String(text || '').split('\n').map((line) => line.split('|').map((x) => x.trim())).filter(([a]) => a).map(([a, tab, label]) => {
    const id = (a.match(/\/d\/([\w-]+)/) || [, a])[1], gid = (a.match(/[#&?]gid=(\d+)/) || [])[1];
    return { id, ...(tab ? { tab } : gid ? { gid } : { tab: 'Sheet1' }), ...(label ? { label } : {}) };
  });
}

const packConf = (c) => { const { setupCode, ...safe } = c; return btoa(unescape(encodeURIComponent(JSON.stringify(safe)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
// Invite links carry the connection (".c=..." after the invite token), so a new BDE's browser connects itself.
{
  const m = location.hash.match(/\.c=([\w-]+)$/) || location.hash.match(/^#connect=([\w-]+)/); // invite link, or the team sign-in link
  if (m) {
    try { const c = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))))); if (c?.token && c?.repo) { localStorage.setItem('crm_conf', JSON.stringify(c)); localStorage.removeItem('crm_cookie'); } } catch { /* bad link */ }
    history.replaceState(null, '', location.pathname + location.search + location.hash.slice(0, m.index));
  }
}
let conf = null;
try { conf = JSON.parse(localStorage.getItem('crm_conf') || 'null'); } catch { /* not connected */ }
if (conf?.token && conf?.repo) {
  Object.assign(process.env, {
    GITHUB_TOKEN: conf.token, DATA_REPO: conf.repo, DATA_BRANCH: conf.branch || 'main',
    SHEET_SOURCES: JSON.stringify(parseSources(conf.sources).length ? parseSources(conf.sources) : DEFAULT_SOURCES), SHEET_GID: '', SHEET_WRITE_TAB: 'Sheet2', SHEET_GVIZ: '1',
    SETUP_CODE: conf.setupCode || '', SHEET_WRITE_URL: conf.writeUrl || '', SHEET_WRITE_SECRET: conf.writeSecret || '',
    APP_URL: location.origin + location.pathname.replace(/[^/]*$/, ''),
  });
} else conf = null;

const COOKIE_KEY = 'crm_cookie';
const reply = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const realFetch = window.fetch.bind(window);

// When the site is built with a server address (browser/api-url.txt), every /api/* call goes to that server,
// which holds the GitHub token. Then no browser needs the connect screen: the plain link and a password are enough.
const REMOTE = typeof __CRM_API__ === 'string' ? __CRM_API__.replace(/\/+$/, '') : '';
window.CRM_REMOTE = !!REMOTE;
async function remote(url, init) {
  const headers = { ...(init.headers || {}) };
  const cookie = localStorage.getItem(COOKIE_KEY);
  if (cookie) headers['x-crm-cookie'] = cookie;
  let res;
  try { res = await realFetch(REMOTE + '/api/' + url.pathname.split('/api/').pop() + url.search, { ...init, headers, credentials: 'omit' }); }
  catch { return reply({ error: 'Could not reach the CRM server. Check your internet connection.' }, 503); }
  const set = res.headers.get('x-crm-set-cookie');
  if (set) {
    const [pair] = set.split(';'), [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
    if (!value || /Max-Age=0/i.test(set)) localStorage.removeItem(COOKIE_KEY); else localStorage.setItem(COOKIE_KEY, `${name}=${value}`);
  }
  return res;
}

window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href);
  if (url.origin !== location.origin || !/^\/(?:.*\/)?api\//.test(url.pathname)) return realFetch(input, init);
  if (REMOTE) return remote(url, init);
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
  let res = await api(req);
  if (res.ok && /^\/api\/users/.test(url.pathname.slice(url.pathname.indexOf('/api/'))) && (init.method || '').toUpperCase() === 'POST') {
    const j = await res.clone().json().catch(() => null);
    if (j?.invite_url) res = new Response(JSON.stringify({ ...j, invite_url: `${j.invite_url}.c=${packConf(conf)}` }), { status: res.status, headers: res.headers });
  }
  const set = res.headers.get('x-crm-set-cookie');
  if (set) {
    const [pair] = set.split(';'), [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
    if (!value || /Max-Age=0/i.test(set)) localStorage.removeItem(COOKIE_KEY); else localStorage.setItem(COOKIE_KEY, `${name}=${value}`);
  }
  return res;
};
