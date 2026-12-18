// Storage for the CRM: JSON files in a private GitHub repo (production) or a local folder (development).
//
// Production env:  GITHUB_TOKEN (fine-grained, Contents read/write on the data repo)
//                  DATA_REPO    e.g. "7rohank/scope-crm-data"
//                  DATA_BRANCH  optional, default "main"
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
