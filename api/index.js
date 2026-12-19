// Vercel: runs the CRM API (netlify/functions/api.mjs) as a server, for the GitHub Pages site.
// The GitHub token lives here, in Vercel's environment variables, never in the browser.
//   SUPABASE_URL, SUPABASE_SERVICE_KEY  where the data lives (run supabase/setup.sql in Supabase once)
//   GITHUB_TOKEN  optional: on first use an empty Supabase copies users, settings and leads from DATA_REPO
//   DATA_REPO     default scope-edtech/scope-crm-data
//   SETUP_CODE    code for resetting the super admin's password
//   SHEET_SOURCES optional, see netlify/lib/sheet.mjs; default: the three lead tabs below
//   SHEET_WRITE_URL / SHEET_WRITE_SECRET  optional write-back to the sheet (apps-script/Code.gs)
//   ALLOWED_ORIGINS default https://scope-edtech.github.io
// The session cookie travels in an x-crm-cookie header (the site and this API are on different domains).
import handler from '../netlify/functions/api.mjs';

const DEFAULTS = {
  DATA_REPO: 'scope-edtech/scope-crm-data',
  APP_URL: 'https://scope-edtech.github.io/scope-lead-crm/',
  SHEET_SOURCES: JSON.stringify([
    { id: '19sfwXWZh2TPzLY3ocqdYyJ4igyZJIBjsXlURFvCeD6k', tab: 'Sheet2', label: 'Meta: Nashik internship (Nov)' },
    { id: '19sfwXWZh2TPzLY3ocqdYyJ4igyZJIBjsXlURFvCeD6k', tab: 'NASHIK INTERNSHIP FORM V2 (v3)', label: 'Meta: Nashik internship (Dec)' },
    { id: '1HCR29u5u_nQXlHdgI4VXCtwhjHHAB1S9FuubSWwmN_0', tab: 'Sheet1', label: 'Website landing page' },
  ]),
  SHEET_WRITE_TAB: 'Sheet2',
};
for (const [k, v] of Object.entries(DEFAULTS)) if (!process.env[k]) process.env[k] = v;
const ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://scope-edtech.github.io').split(',').map((s) => s.trim());

function cors(req) {
  const o = req.headers.get('origin');
  if (!o || !ORIGINS.includes(o)) return {};
  return {
    'access-control-allow-origin': o, vary: 'origin', 'access-control-max-age': '600',
    'access-control-allow-headers': 'content-type, x-requested-with, x-crm-cookie',
    'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
    'access-control-expose-headers': 'x-crm-set-cookie',
  };
}

export default {
  async fetch(req) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
    const url = new URL(req.url);
    const path = url.searchParams.get('__path') ?? url.pathname.replace(/^\/api\/?/, ''); // set by the rewrite in vercel.json
    url.searchParams.delete('__path');
    url.pathname = '/api/' + path;
    const headers = new Headers(req.headers);
    const c = req.headers.get('x-crm-cookie');
    headers.set('cookie', c || '');
    headers.set('x-forwarded-proto', 'https');
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.text();
    const res = await handler(new Request(url, { method: req.method, headers, body }));
    const out = new Headers(res.headers);
    out.delete('set-cookie');
    for (const [k, v] of Object.entries(cors(req))) out.set(k, v);
    return new Response(res.body, { status: res.status, headers: out });
  },
};
