// Storage for the CRM: JSON files in a private GitHub repo (production) or a local folder (development).
//
// Production env:  GITHUB_TOKEN (fine-grained, Contents read/write on the data repo)
//                  DATA_REPO    e.g. "7rohank/scope-crm-data"
//                  DATA_BRANCH  optional, default "main"
// Supabase env:    SUPABASE_URL, SUPABASE_SERVICE_KEY (service_role key; run supabase/setup.sql first).
//                  On first use, an empty Supabase copies everything from DATA_REPO if GITHUB_TOKEN is set.
// Development env: DATA_DIR     folder to keep the files in
//
// Every save is a commit, so the repo history is a full audit trail. Writes carry the file's
// current sha: if someone else saved the same file first, the write is refused (Conflict).
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join, dirname } from 'node:path';

export class Conflict extends Error {
  constructor(msg = 'Someone else just updated this. Reload and try again.') { super(msg); this.status = 409; }
}

const serialize = (data) => JSON.stringify(data, null, 2) + '\n';
const gitBlobSha = (text) => { const buf = Buffer.from(text, 'utf8'); return createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex'); };

let cached;
export function getStore() {
  if (cached) return cached;
  if (process.env.DATA_DIR) cached = localStore(process.env.DATA_DIR);
  else if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) cached = supabaseStore(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
  else if (process.env.GITHUB_TOKEN && process.env.DATA_REPO) cached = githubStore(process.env.DATA_REPO, process.env.GITHUB_TOKEN, process.env.DATA_BRANCH || 'main');
  else throw Object.assign(new Error('Storage is not set up: add GITHUB_TOKEN and DATA_REPO in Netlify.'), { status: 503 });
  return cached;
}

// ---------------------------------------------------------------- local folder
function localStore(root) {
  const file = (p) => join(root, ...p.split('/'));
  async function read(p) {
    try { const text = await fs.readFile(file(p), 'utf8'); return { data: JSON.parse(text), sha: gitBlobSha(text) }; }
    catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  }
  async function write(p, data) { await fs.mkdir(dirname(file(p)), { recursive: true }); const text = serialize(data); await fs.writeFile(file(p), text); return gitBlobSha(text); }
  return {
    kind: 'local',
    get: read,
    async put(p, data, sha) {
      const cur = await read(p);
      if ((cur?.sha || null) !== (sha || null)) throw new Conflict();
      return write(p, data);
    },
    async list(dir) {
      let names = [];
      try { names = (await fs.readdir(file(dir))).filter((n) => n.endsWith('.json')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      return Promise.all(names.map(async (name) => ({ name, ...(await read(`${dir}/${name}`)) })));
    },
    async putMany(files, _message, expected = {}) {
      for (const [p, sha] of Object.entries(expected)) { const cur = await read(p); if ((cur?.sha || null) !== (sha || null)) throw new Conflict(); }
      for (const f of files) await write(f.path, f.data);
    },
  };
}

// ---------------------------------------------------------------- GitHub repo
function githubStore(repo, token, branch) {
  const [owner, name] = repo.split('/');
  const base = `/repos/${owner}/${name}`;
  const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');

  async function api(method, path, body) {
    const res = await fetch((process.env.GITHUB_API || 'https://api.github.com') + path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'scope-crm',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data };
  }
  const fail = (r, what) => { throw Object.assign(new Error(`GitHub ${what} failed (HTTP ${r.status}): ${r.data?.message || ''}`), { status: 502 }); };

  async function ensureInit() {
    const r = await api('GET', `${base}/git/ref/heads/${branch}`);
    if (r.status === 200) return r.data.object.sha;
    // Empty repo: create the first commit so the branch exists.
    const w = await api('PUT', `${base}/contents/README.md`, { message: 'Initialise CRM data', content: Buffer.from('# Scope CRM data\n\nWritten by the Scope CRM. Do not edit by hand.\n').toString('base64') });
    if (w.status >= 300) fail(w, 'initialise');
    const again = await api('GET', `${base}/git/ref/heads/${branch}`);
    if (again.status !== 200) fail(again, 'read branch');
    return again.data.object.sha;
  }

  return {
    kind: 'github',
    async get(p) {
      const r = await api('GET', `${base}/contents/${encPath(p)}?ref=${encodeURIComponent(branch)}`);
      if (r.status === 404) return null;
      if (r.status !== 200) fail(r, `read ${p}`);
      return { data: JSON.parse(Buffer.from(r.data.content, 'base64').toString('utf8')), sha: r.data.sha };
    },
    async put(p, data, sha, message) {
      const body = { message: message || `Update ${p}`, content: Buffer.from(serialize(data)).toString('base64'), branch };
      if (sha) body.sha = sha;
      let r = await api('PUT', `${base}/contents/${encPath(p)}`, body);
      if (r.status === 404 && /empty|branch/i.test(r.data?.message || '')) { await ensureInit(); r = await api('PUT', `${base}/contents/${encPath(p)}`, body); }
      if (r.status === 409 || (r.status === 422 && /sha/i.test(r.data?.message || ''))) throw new Conflict();
      if (r.status >= 300) fail(r, `save ${p}`);
      return r.data.content.sha;
    },
    async list(dir) {
      const q = `query($o:String!,$n:String!,$e:String!){repository(owner:$o,name:$n){object(expression:$e){... on Tree{entries{name oid object{... on Blob{text}}}}}}}`;
      const r = await api('POST', '/graphql', { query: q, variables: { o: owner, n: name, e: `${branch}:${dir}` } });
      if (r.status !== 200 || r.data?.errors) fail(r, `list ${dir}`);
      const entries = r.data?.data?.repository?.object?.entries || [];
      return entries.filter((e) => e.name.endsWith('.json') && e.object?.text != null).map((e) => ({ name: e.name, sha: e.oid, data: JSON.parse(e.object.text) }));
    },
    // One commit for many files. `expected` maps path -> sha (null = must not exist yet).
    async putMany(files, message, expected = {}) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const head = await ensureInit();
        const commit = await api('GET', `${base}/git/commits/${head}`);
        if (commit.status !== 200) fail(commit, 'read commit');
        if (Object.keys(expected).length) {
          const tree = await api('GET', `${base}/git/trees/${commit.data.tree.sha}?recursive=1`);
          if (tree.status !== 200) fail(tree, 'read tree');
          const shas = new Map(tree.data.tree.map((t) => [t.path, t.sha]));
          for (const [p, sha] of Object.entries(expected)) if ((shas.get(p) || null) !== (sha || null)) throw new Conflict();
        }
        const tree = await api('POST', `${base}/git/trees`, { base_tree: commit.data.tree.sha, tree: files.map((f) => ({ path: f.path, mode: '100644', type: 'blob', content: serialize(f.data) })) });
        if (tree.status !== 201) fail(tree, 'write tree');
        const c = await api('POST', `${base}/git/commits`, { message, tree: tree.data.sha, parents: [head] });
        if (c.status !== 201) fail(c, 'commit');
        const upd = await api('PATCH', `${base}/git/refs/heads/${branch}`, { sha: c.data.sha, force: false });
        if (upd.status === 200) return;
        if (upd.status !== 422) fail(upd, 'update branch');
      }
      throw new Conflict();
    },
  };
}

// ---------------------------------------------------------------- Supabase (Postgres)
function supabaseStore(url, key) {
  // Accept the Project URL however it was pasted: with /rest/v1 on the end, or even a dashboard link.
  let origin = String(url).trim();
  const ref = origin.match(/supabase\.com\/dashboard\/project\/([a-z0-9]+)/i);
  try { origin = ref ? `https://${ref[1]}.supabase.co` : new URL(/^https?:/.test(origin) ? origin : `https://${origin}`).origin; } catch { /* leave as typed */ }
  const base = origin + '/rest/v1';
  async function api(method, path, body, prefer) {
    const res = await fetch(base + path, {
      method,
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', ...(prefer ? { prefer } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data };
  }
  const fail = (r, what) => { throw Object.assign(new Error(`Supabase ${what} failed (HTTP ${r.status}): ${r.data?.message || ''}`), { status: 502 }); };
  const enc = encodeURIComponent;

  async function putMany(files, message, expected = {}) {
    if (!files.length) return {};
    const r = await api('POST', '/rpc/crm_put_many', { files: files.map((f) => ({ path: f.path, data: f.data })), expected, message: message || 'Update' });
    if (r.status >= 300 && /crm_conflict/.test(r.data?.message || '')) throw new Conflict();
    if (r.status >= 300) fail(r, 'save');
    return r.data;
  }

  // First use: bring over what the old GitHub data repo holds, once.
  let ready = null;
  function init() {
    if (!ready) ready = (async () => {
      const r = await api('GET', '/crm_files?select=path&limit=1');
      if (r.status !== 200) fail(r, 'read (did you run supabase/setup.sql?)');
      if (r.data.length || !process.env.GITHUB_TOKEN || !process.env.DATA_REPO) return;
      const gh = githubStore(process.env.DATA_REPO, process.env.GITHUB_TOKEN, process.env.DATA_BRANCH || 'main');
      const files = [];
      for (const p of ['users.json', 'config.json']) { const f = await gh.get(p); if (f) files.push({ path: p, data: f.data }); }
      try { for (const f of await gh.list('leads')) files.push({ path: `leads/${f.name}`, data: f.data }); } catch { /* no leads yet */ }
      for (let i = 0; i < files.length; i += 200) await putMany(files.slice(i, i + 200), `Copied from GitHub ${process.env.DATA_REPO}`);
    })().catch((e) => { ready = null; throw e; });
    return ready;
  }

  return {
    kind: 'supabase',
    async get(p) {
      await init();
      const r = await api('GET', `/crm_files?path=eq.${enc(p)}&select=data,sha`);
      if (r.status !== 200) fail(r, `read ${p}`);
      return r.data[0] ? { data: r.data[0].data, sha: r.data[0].sha } : null;
    },
    async put(p, data, sha, message) {
      await init();
      return (await putMany([{ path: p, data }], message, { [p]: sha || null }))[p];
    },
    async list(dir) {
      await init();
      const out = [];
      for (let from = 0; ; from += 1000) {
        // PostgREST pages with the Range header
        const page = await fetch(`${base}/crm_files?path=like.${enc(dir + '/%')}&select=path,data,sha&order=path`, { headers: { apikey: key, authorization: `Bearer ${key}`, range: `${from}-${from + 999}` }, signal: AbortSignal.timeout(20000) });
        if (!page.ok) fail({ status: page.status, data: await page.json().catch(() => null) }, `list ${dir}`);
        const rows = await page.json();
        for (const x of rows) out.push({ name: x.path.slice(dir.length + 1), sha: x.sha, data: x.data });
        if (rows.length < 1000) break;
      }
      return out;
    },
    async putMany(files, message, expected = {}) { await init(); await putMany(files, message, expected); },
  };
}
