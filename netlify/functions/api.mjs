// Scope CRM API: one function serving every /api/* route.
import { getStore, Conflict } from '../lib/store.mjs';
import { readSheet, sourceErrors } from '../lib/sheet.mjs';
import { snapshotFromSheet, sameSnap, writeConfigured, writeRows, remarkText } from '../lib/sheetsync.mjs';
import { hashPassword, checkPassword, signSession, readSession, randomToken, sha256, safeEqual, passwordProblem } from '../lib/auth.mjs';

// ------------------------------------------------------------------ vocabulary
export const STATUSES = ['Warm', 'Cold', 'Junk'];
export const SUBS = ['Attempted', 'Call Back', 'Interested', 'Meeting Scheduled', 'Meeting Done', 'Enrolled', 'Not Interested'];
export const TYPES = { call: 'Call', whatsapp: 'WhatsApp', meeting: 'Meeting', note: 'Note' };
export const OUTCOMES = ['No answer', 'Busy', 'Call declined', 'Spoke to lead', 'Meeting scheduled', 'Meeting done', 'Visited office', 'WhatsApp sent', 'Not interested', 'Wrong number', 'Enrolled'];
const ROLES = ['admin', 'bde'];
const COOKIE = 'crm_session';
const SESSION_DAYS = 7;

// ------------------------------------------------------------------ http helpers
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
// x-crm-set-cookie repeats set-cookie: browsers hide Set-Cookie from page code, and the GitHub Pages build runs this API in the page.
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers, ...(headers['set-cookie'] ? { 'x-crm-set-cookie': headers['set-cookie'] } : {}) } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function body(req) { try { const b = await req.json(); return b && typeof b === 'object' ? b : {}; } catch { throw new HttpError(400, 'Invalid request.'); } }
const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const cookies = (req) => Object.fromEntries((req.headers.get('cookie') || '').split(/;\s*/).filter(Boolean).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))]; }));
const isHttps = (req) => new URL(req.url).protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';
const sessionCookie = (req, value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;
const leadPath = (id) => `leads/${String(id).replace(/[^A-Za-z0-9_-]/g, '_')}.json`;

// ------------------------------------------------------------------ cached reads
const TTL = 10000;
const memo = { users: null, files: null };
async function loadUsers(fresh = false) {
  if (!fresh && memo.users && Date.now() - memo.users.at < TTL) return memo.users;
  const r = await getStore().get('users.json');
  memo.users = { at: Date.now(), users: r?.data?.users || [], sha: r?.sha || null };
  lastUsers = memo.users.users;
  return memo.users;
}
async function saveUsers(users, sha, message) {
  const newSha = await getStore().put('users.json', { users }, sha, message);
  memo.users = { at: Date.now(), users, sha: newSha };
  lastUsers = users;
}
async function loadFiles(fresh = false) {
  if (!fresh && memo.files && Date.now() - memo.files.at < TTL) return memo.files.map;
  const list = await getStore().list('leads');
  memo.files = { at: Date.now(), map: new Map(list.map((f) => [f.data.id, f])) };
  return memo.files.map;
}
const forgetFiles = () => { memo.files = null; };

let secretCache;
async function sessionSecret() {
  if (secretCache) return secretCache;
  const store = getStore();
  let r = await store.get('config.json');
  if (!r?.data?.sessionSecret) {
    try { await store.put('config.json', { ...(r?.data || {}), sessionSecret: randomToken(32) }, r?.sha || null, 'Create session key'); } catch (e) { if (!(e instanceof Conflict)) throw e; }
    r = await store.get('config.json');
  }
  secretCache = r.data.sessionSecret;
  return secretCache;
}

// ------------------------------------------------------------------ auth
async function currentUser(req) {
  const s = readSession(cookies(req)[COOKIE], await sessionSecret());
  if (!s) return null;
  const { users } = await loadUsers();
  const u = users.find((x) => x.id === s.uid);
  return u && u.active && (u.sv || 0) === s.sv ? u : null;
}
async function startSession(req, user, extra = {}) {
  const token = signSession({ uid: user.id, sv: user.sv || 0, exp: Date.now() + SESSION_DAYS * 864e5 }, await sessionSecret());
  return json({ user: publicMe(user), ...extra }, 200, { 'set-cookie': sessionCookie(req, token, SESSION_DAYS * 86400) });
}
const superId = (users) => (users.find((u) => u.super) || users.find((u) => u.role === 'admin'))?.id || null;
let lastUsers = [];
const isSuper = (u) => !!u && u.role === 'admin' && u.id === superId(lastUsers);
const publicMe = (u) => ({ id: u.id, name: u.name, email: u.email || '', role: u.role, super: isSuper(u) });
const publicUser = (u) => ({ ...publicMe(u), active: !!u.active, has_password: !!u.pass, invite_pending: !!u.invite && u.invite.exp > Date.now(), invite_expires: u.invite?.exp || null });
const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'user';
const inviteUrl = (req, token) => `${process.env.APP_URL || new URL(req.url).origin + '/'}#/invite/${token}`;
function newInvite() { const token = randomToken(24); return { token, invite: { hash: sha256(token), exp: Date.now() + 7 * 864e5 } }; }
const validEmail = (e) => !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

// ------------------------------------------------------------------ leads
const crmStart = (users) => users.map((u) => u.created).filter(Boolean).sort()[0] || null;
function view(base, file, no, names, start = null) {
  const d = file?.data || {};
  const acts = d.activities || [];
  const work = acts.filter((a) => TYPES[a.type]);
  const last = work[work.length - 1];
  return {
    id: base.id, no, name: base.name || '', phone: base.phone || '', city: base.city || '', qualification: base.qualification || '', offline: base.offline || '', platform: base.platform || '', email: base.email || '', page_url: base.page_url || '', source: base.source || 'Meta lead form',
    campaign: base.campaign || '', adset: base.adset || '', ad: base.ad || '', form: base.form || '', created: base.created || null, date: base.date || '', time: base.time || '', hour: base.hour ?? null,
    owner: d.owner || null, owner_name: d.owner ? names.get(d.owner) || d.owner : null,
    status: d.status || '', sub_status: d.sub_status || '', next_followup: d.next_followup || null,
    touches: work.filter((a) => a.type !== 'note').length, last_activity_at: last?.at || null, last_type: last?.type || null, last_outcome: last?.outcome || null,
    notes_from_sheet: acts.filter((a) => a.type === 'import').length, updated_at: d.updated_at || null, sha: file?.sha || null,
    // speed to lead: when the current owner got the lead, and the first call / WhatsApp / meeting logged in the CRM
    assigned_at: d.owner ? ([...acts].reverse().find((a) => (a.type === 'assign' || a.type === 'sheet') && a.changes?.owner?.[1] === d.owner)?.at || null) : null,
    sheet_pending: !!d.sheet_pending,
    first_touch_at: work.find((a) => a.type !== 'note')?.at || null,
    pre_crm: !!(start && base.created && base.created < start) || acts.some((a) => a.type === 'import'),
  };
}
async function allLeads({ fresh = false } = {}) {
  const [rows, files, { users }] = await Promise.all([readSheet({ fresh }), loadFiles(fresh), loadUsers()]);
  const names = new Map(users.map((u) => [u.id, u.name]));
  const left = new Map(files);
  const start = crmStart(users);
  const out = rows.map((b, i) => { const f = left.get(b.id); left.delete(b.id); return { lead: view(b, f, i + 1, names, start), base: b, file: f }; });
  for (const f of left.values()) out.push({ lead: view(f.data.base || { id: f.data.id }, f, null, names, start), base: f.data.base || { id: f.data.id }, file: f });
  return out;
}
const baseSnapshot = (b) => { const { sheet, ...rest } = b; return rest; };
const canSee = (user, lead) => user.role === 'admin' || lead.owner === user.id;

// ------------------------------------------------------------------ Google Sheet sync
const firstNameOf = (n) => (n || '').trim().toLowerCase().split(/\s+/)[0] || '';
const SYNC_MS = Number(process.env.SYNC_EVERY_MS ?? 45000);
const syncState = { at: 0, ok_at: null, error: null, running: null };
function rowUpdate(d, users, remark = '') {
  const owner = d.owner ? users.find((u) => u.id === d.owner)?.name || '' : '';
  return { id: d.id, owner, status: d.status || '', sub_status: d.sub_status || '', remark };
}
/** Write a lead's row to the sheet now; on failure keep it queued for the next sync. Mutates data. */
async function pushToSheet(data, users, remark = '') {
  if (!writeConfigured() || !data.base) return;
  const queue = [...(data.sheet_queue || []), remark].filter(Boolean);
  try {
    const got = await writeRows([rowUpdate(data, users, queue.join('\n'))]);
    const snap = got.get(String(data.id));
    if (!snap) throw new Error('row not found in the sheet');
    data.sheet_seen = snap; data.sheet_pending = false; data.sheet_queue = [];
  } catch (e) {
    console.error('sheet write failed:', e.message);
    data.sheet_pending = true; data.sheet_queue = queue; syncState.error = e.message;
  }
}
/** Bring sheet edits into the CRM and retry queued sheet writes. Runs at most every SYNC_MS per server. */
async function syncSheet({ force = false } = {}) {
  if (syncState.running) return syncState.running;
  if (!force && Date.now() - syncState.at < SYNC_MS) return;
  syncState.at = Date.now();
  syncState.running = (async () => {
    const [rows, files, { users }] = await Promise.all([readSheet({ fresh: true }), loadFiles(true), loadUsers()]);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const findBde = (n) => { const f = firstNameOf(n); return f ? users.find((u) => u.active && u.role === 'bde' && firstNameOf(u.name) === f) : null; };
    const now = new Date().toISOString(), out = [], retry = [];
    for (const f of files.values()) {
      const d = f.data, row = byId.get(d.id);
      if (!row || !row.sheet) continue;
      const snap = snapshotFromSheet(row.sheet);
      if (d.sheet_pending) { retry.push(f); continue; }
      if (!d.sheet_seen) { out.push({ f, data: { ...d, sheet_seen: snap } }); continue; } // first sync: remember the row
      if (sameSnap(snap, d.sheet_seen)) continue;
      const seen = d.sheet_seen, next = { ...d }, ch = {}, notes = [];
      if (snap.owner !== seen.owner) {
        const o = snap.owner ? findBde(snap.owner) : null;
        if (!snap.owner && d.owner) { ch.owner = [d.owner, null]; next.owner = null; }
        else if (o && o.id !== d.owner) { ch.owner = [d.owner || null, o.id]; next.owner = o.id; }
        else if (snap.owner && !o) notes.push(`"Handled by" changed to ${snap.owner} in the sheet; no active BDE has that name, so the owner was not changed.`);
      }
      if (snap.status !== seen.status && (snap.status === '' || STATUSES.includes(snap.status)) && snap.status !== (d.status || '')) { ch.status = [d.status || null, snap.status || null]; next.status = snap.status; }
      if (snap.sub_status !== seen.sub_status && (snap.sub_status === '' || SUBS.includes(snap.sub_status)) && snap.sub_status !== (d.sub_status || '')) { ch.sub_status = [d.sub_status || null, snap.sub_status || null]; next.sub_status = snap.sub_status; }
      const newRemarks = snap.remarks.filter((r) => !seen.remarks.includes(r));
      const note = [...newRemarks, ...notes].join('\n');
      if (Object.keys(ch).length || note) next.activities = [...(d.activities || []), { id: randomToken(6), at: now, by: 'sheet', type: 'sheet', note, changes: ch }];
      next.sheet_seen = snap; next.updated_at = now; next.updated_by = 'sheet';
      out.push({ f, data: next });
    }
    if (retry.length && writeConfigured()) {
      try {
        const got = await writeRows(retry.map((f) => rowUpdate(f.data, users, (f.data.sheet_queue || []).join('\n'))));
        for (const f of retry) { const s = got.get(String(f.data.id)); if (s) out.push({ f, data: { ...f.data, sheet_seen: s, sheet_pending: false, sheet_queue: [] } }); }
      } catch (e) { syncState.error = e.message; console.error('sheet retry failed:', e.message); }
    }
    if (out.length) {
      try {
        await getStore().putMany(out.map((x) => ({ path: leadPath(x.data.id), data: x.data })), `Sync with the Google Sheet: ${out.length} lead(s)`, Object.fromEntries(out.map((x) => [leadPath(x.data.id), x.f.sha])));
      } catch (e) { if (!(e instanceof Conflict)) throw e; } // someone saved meanwhile: try again next round
      forgetFiles();
    }
    syncState.ok_at = new Date().toISOString();
    if (!retry.length) syncState.error = null;
  })().catch((e) => { syncState.error = e.message; console.error('sheet sync failed:', e); }).finally(() => { syncState.running = null; });
  return syncState.running;
}

function validFollowup(v) {
  if (v === null || v === '') return null;
  const t = Date.parse(v);
  if (Number.isNaN(t) || t < Date.now() - 365 * 864e5 || t > Date.now() + 2 * 365 * 864e5) throw new HttpError(400, 'Pick a valid follow-up date.');
  return new Date(t).toISOString();
}

// ------------------------------------------------------------------ routes
async function route(req, path, method) {
  const seg = path.replace(/^\/api\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [a, b, c] = seg;

  if (method !== 'GET' && req.headers.get('x-requested-with') !== 'scope-crm') throw new HttpError(403, 'Blocked request.');

  // --- super admin password reset with the setup code (for when the super admin is locked out)
  if (a === 'setup' && b === 'reset' && method === 'POST') {
    const p = await body(req);
    if (!process.env.SETUP_CODE || !safeEqual(str(p.code), process.env.SETUP_CODE)) { await sleep(1200); throw new HttpError(401, 'Wrong setup code.'); }
    const problem = passwordProblem(p.password);
    if (problem) throw new HttpError(400, problem);
    const { users, sha } = await loadUsers(true);
    const sup = users.find((u) => u.id === superId(users));
    if (!sup) throw new HttpError(404, 'There is no admin account yet. Use the setup screen instead.');
    const updated = { ...sup, active: true, role: 'admin', super: true, pass: hashPassword(p.password), invite: null, sv: (sup.sv || 0) + 1 };
    await saveUsers(users.map((x) => (x.id === sup.id ? updated : x)), sha, `Super admin ${sup.id} reset their password with the setup code`);
    return startSession(req, updated);
  }

  // --- first admin setup
  if (a === 'setup') {
    const { users, sha } = await loadUsers(true);
    if (method === 'GET') return json({ needed: users.length === 0, configured: !!process.env.SETUP_CODE });
    if (users.length) throw new HttpError(409, 'Setup is already done. Sign in instead.');
    const p = await body(req);
    if (!process.env.SETUP_CODE || !safeEqual(str(p.code), process.env.SETUP_CODE)) { await sleep(700); throw new HttpError(401, 'Wrong setup code.'); }
    const name = str(p.name, 60), email = str(p.email, 120).toLowerCase(), problem = passwordProblem(p.password);
    if (!name) throw new HttpError(400, 'Enter your name.');
    if (!validEmail(email)) throw new HttpError(400, 'That email does not look right.');
    if (problem) throw new HttpError(400, problem);
    const user = { id: slug(name), name, email, role: 'admin', super: true, active: true, sv: 0, pass: hashPassword(p.password), created: new Date().toISOString() };
    await saveUsers([user], sha, `Setup: first admin ${user.id}`);
    return startSession(req, user);
  }

  // --- sign in / out
  if (a === 'login' && method === 'POST') {
    const p = await body(req), login = str(p.login, 120).toLowerCase();
    const { users } = await loadUsers(true);
    const u = users.find((x) => x.active && (x.id === login || (x.email && x.email.toLowerCase() === login)));
    if (!u || !checkPassword(String(p.password || ''), u.pass)) { await sleep(700); throw new HttpError(401, 'Wrong username or password.'); }
    return startSession(req, u);
  }
  if (a === 'logout') return json({ ok: true }, 200, { 'set-cookie': sessionCookie(req, '', 0) });

  // --- invites (set your password)
  if (a === 'invite' && b) {
    const { users, sha } = await loadUsers(true);
    const u = users.find((x) => x.active && x.invite && x.invite.hash === sha256(b) && x.invite.exp > Date.now());
    if (!u) { await sleep(500); throw new HttpError(404, 'This invite link is invalid or has expired. Ask an admin for a new one.'); }
    if (method === 'GET') return json({ name: u.name, username: u.id, email: u.email || '' });
    const p = await body(req), problem = passwordProblem(p.password);
    if (problem) throw new HttpError(400, problem);
    const updated = { ...u, pass: hashPassword(p.password), invite: null, sv: (u.sv || 0) + 1 };
    await saveUsers(users.map((x) => (x.id === u.id ? updated : x)), sha, `${u.id} set their password`);
    return startSession(req, updated);
  }

  // ---------- everything below needs a signed-in user
  const me = await currentUser(req);
  if (!me) throw new HttpError(401, 'Please sign in.');
  const admin = me.role === 'admin';
  const needAdmin = () => { if (!admin) throw new HttpError(403, 'Only admins can do this.'); };

  if (a === 'me' && method === 'GET') return json({ user: publicMe(me), options: { statuses: STATUSES, subs: SUBS, types: TYPES, outcomes: OUTCOMES } });
  if (a === 'me' && b === 'password' && method === 'POST') {
    const p = await body(req), problem = passwordProblem(p.password);
    if (!checkPassword(String(p.current || ''), me.pass)) { await sleep(700); throw new HttpError(401, 'Your current password is wrong.'); }
    if (problem) throw new HttpError(400, problem);
    const { users, sha } = await loadUsers(true);
    const updated = { ...me, pass: hashPassword(p.password), sv: (me.sv || 0) + 1 };
    await saveUsers(users.map((x) => (x.id === me.id ? updated : x)), sha, `${me.id} changed their password`);
    return startSession(req, updated);
  }

  // --- users (admin)
  if (a === 'users') {
    needAdmin();
    const { users, sha } = await loadUsers(true);
    if (method === 'GET' && !b) return json({ users: users.map(publicUser) });
    if (method === 'POST' && !b) {
      const p = await body(req), name = str(p.name, 60), email = str(p.email, 120).toLowerCase(), role = ROLES.includes(p.role) ? p.role : 'bde';
      if (!name) throw new HttpError(400, 'Enter a name.');
      if (!validEmail(email)) throw new HttpError(400, 'That email does not look right.');
      if (email && users.some((u) => u.email === email)) throw new HttpError(409, 'Someone already uses that email.');
      let id = slug(name), n = 2; while (users.some((u) => u.id === id)) id = `${slug(name)}-${n++}`;
      const { token, invite } = newInvite();
      const user = { id, name, email, role, active: true, sv: 0, pass: null, invite, created: new Date().toISOString(), created_by: me.id };
      await saveUsers([...users, user], sha, `${me.id} added ${role} ${id}`);
      return json({ user: publicUser(user), invite_url: inviteUrl(req, token) }, 201);
    }
    const u = users.find((x) => x.id === b);
    if (!u) throw new HttpError(404, 'User not found.');
    const guardAdminTarget = () => {
      if (isSuper(u) && u.id !== me.id) throw new HttpError(403, 'The super admin account can only be changed by the super admin.');
      if (u.role === 'admin' && u.id !== me.id && !isSuper(me)) throw new HttpError(403, 'Only the super admin can change other admins.');
    };
    if (method === 'POST' && c === 'invite') {
      guardAdminTarget();
      const { token, invite } = newInvite();
      await saveUsers(users.map((x) => (x.id === u.id ? { ...x, invite } : x)), sha, `${me.id} sent a new invite to ${u.id}`);
      return json({ invite_url: inviteUrl(req, token) });
    }
    if (method === 'PATCH') {
      guardAdminTarget();
      const p = await body(req), next = { ...u };
      if ('name' in p) { next.name = str(p.name, 60); if (!next.name) throw new HttpError(400, 'Enter a name.'); }
      if ('email' in p) { next.email = str(p.email, 120).toLowerCase(); if (!validEmail(next.email)) throw new HttpError(400, 'That email does not look right.'); }
      if ('role' in p && ROLES.includes(p.role)) next.role = p.role;
      if ('active' in p) next.active = !!p.active;
      if (u.id === me.id && (!next.active || next.role !== 'admin')) throw new HttpError(400, 'You cannot remove your own admin access.');
      if (isSuper(u) && (!next.active || next.role !== 'admin')) throw new HttpError(400, 'The super admin cannot be deactivated or made a BDE.');
      if (next.role !== u.role || next.active !== u.active) next.sv = (u.sv || 0) + 1;
      await saveUsers(users.map((x) => (x.id === u.id ? next : x)), sha, `${me.id} updated ${u.id}`);
      return json({ user: publicUser(next) });
    }
  }

  // --- leads
  if (a === 'leads' && method === 'GET' && !b) {
    const fresh = new URL(req.url).searchParams.has('fresh');
    await syncSheet({ force: fresh && admin });
    const list = (await allLeads({ fresh })).map((x) => x.lead).filter((l) => canSee(me, l));
    return json({ leads: list, synced: new Date().toISOString() });
  }
  if (a === 'leads' && b) {
    const entry = (await allLeads()).find((x) => x.lead.id === b);
    if (!entry || !canSee(me, entry.lead)) throw new HttpError(404, 'Lead not found.');
    if (method === 'GET' && !c) {
      const fresh = await getStore().get(leadPath(b));
      const { users } = await loadUsers();
      const names = new Map(users.map((u) => [u.id, u.name]));
      const lead = view(entry.base, fresh ? { data: fresh.data, sha: fresh.sha } : null, entry.lead.no, names, crmStart(users));
      const activities = (fresh?.data?.activities || []).map((x) => ({ ...x, by_name: x.by === 'sheet' ? 'Google Sheet' : names.get(x.by) || x.by })).reverse();
      return json({ lead, activities });
    }
    if (method === 'POST' && c === 'activity') {
      const p = await body(req);
      const type = TYPES[p.type] ? p.type : null;
      if (!type) throw new HttpError(400, 'Choose what you did (call, WhatsApp, meeting or note).');
      const outcome = OUTCOMES.includes(p.outcome) ? p.outcome : '';
      const note = str(p.note, 2000);
      if (!outcome && !note) throw new HttpError(400, 'Add an outcome or a note.');
      const cur = await getStore().get(leadPath(b));
      if ((cur?.sha || null) !== (p.sha || null)) throw new Conflict();
      const d = cur?.data || { id: b, base: baseSnapshot(entry.base), owner: null, status: '', sub_status: '', next_followup: null, activities: [] };
      if (!admin && d.owner !== me.id) throw new HttpError(403, 'This lead is not assigned to you.');
      const next = { status: d.status || '', sub_status: d.sub_status || '', next_followup: d.next_followup || null };
      if ('status' in p) next.status = p.status === '' || STATUSES.includes(p.status) ? p.status : next.status;
      if ('sub_status' in p) next.sub_status = p.sub_status === '' || SUBS.includes(p.sub_status) ? p.sub_status : next.sub_status;
      if ('next_followup' in p) next.next_followup = validFollowup(p.next_followup);
      const changes = {};
      for (const k of Object.keys(next)) if ((d[k] || null) !== (next[k] || null)) changes[k] = [d[k] || null, next[k] || null];
      const now = new Date().toISOString();
      const activity = { id: randomToken(6), at: now, by: me.id, type, outcome, note, changes };
      const data = { ...d, ...next, base: d.base || baseSnapshot(entry.base), updated_at: now, updated_by: me.id, activities: [...(d.activities || []), activity] };
      if (entry.base.sheet) { const { users } = await loadUsers(); await pushToSheet(data, users, remarkText({ outcome, note, at: now, byName: me.name })); }
      await getStore().put(leadPath(b), data, cur?.sha || null, `${me.id}: ${TYPES[type]}${outcome ? ` (${outcome})` : ''} on lead ${entry.lead.no ?? b}`);
      forgetFiles();
      return json({ ok: true, sheet: data.sheet_pending ? 'queued' : writeConfigured() && entry.base.sheet ? 'written' : 'off' });
    }
  }

  // --- assign leads (admin)
  if (a === 'assign' && method === 'POST') {
    needAdmin();
    const p = await body(req);
    const ids = Array.isArray(p.ids) ? [...new Set(p.ids.map(String))].slice(0, 500) : [];
    if (!ids.length) throw new HttpError(400, 'Select at least one lead.');
    const { users } = await loadUsers(true);
    const owner = p.owner ? users.find((u) => u.id === p.owner && u.active && u.role === 'bde') : null;
    if (p.owner && !owner) throw new HttpError(400, 'Leads can only be assigned to an active BDE.');
    forgetFiles();
    const all = new Map((await allLeads()).map((x) => [x.lead.id, x]));
    const now = new Date().toISOString(), files = [], expected = {};
    for (const id of ids) {
      const e = all.get(id); if (!e) continue;
      const d = e.file?.data || { id, base: baseSnapshot(e.base), status: '', sub_status: '', next_followup: null, activities: [] };
      if ((d.owner || null) === (owner?.id || null)) continue;
      expected[leadPath(id)] = e.file?.sha || null;
      files.push({ path: leadPath(id), data: { ...d, owner: owner?.id || null, updated_at: now, updated_by: me.id, activities: [...(d.activities || []), { id: randomToken(6), at: now, by: me.id, type: 'assign', changes: { owner: [d.owner || null, owner?.id || null] } }] } });
    }
    if (files.length && writeConfigured()) {
      const inSheet = files.filter((f) => all.get(f.data.id)?.base?.sheet);
      try {
        const got = await writeRows(inSheet.map((f) => rowUpdate(f.data, users, (f.data.sheet_queue || []).join('\n'))));
        for (const f of inSheet) { const s = got.get(String(f.data.id)); if (s) Object.assign(f.data, { sheet_seen: s, sheet_pending: false, sheet_queue: [] }); else f.data.sheet_pending = true; }
      } catch (e) { syncState.error = e.message; for (const f of inSheet) f.data.sheet_pending = true; }
    }
    if (files.length) await getStore().putMany(files, `${me.id} assigned ${files.length} lead(s) to ${owner?.id || 'nobody'}`, expected);
    forgetFiles();
    return json({ ok: true, changed: files.length });
  }

  // --- one-time import of what the team typed in the sheet (admin)
  if (a === 'import' && method === 'POST') {
    needAdmin();
    let { users, sha } = await loadUsers(true);
    const firstName = (n) => (n || '').trim().toLowerCase().split(/\s+/)[0] || '';
    forgetFiles();
    const all = await allLeads({ fresh: true });
    const todo = all.filter(({ file, base }) => !file && base.sheet);

    // Anyone named in "Handled by" who has no account yet is added as a BDE (they get an invite link from Team).
    const created = [];
    for (const raw of new Set(todo.map(({ base }) => base.sheet.owner.trim()).filter(Boolean))) {
      const f = firstName(raw);
      if (users.some((u) => firstName(u.name) === f)) continue;
      const name = raw.toLowerCase().replace(/(^|\s)\S/g, (m) => m.toUpperCase());
      let id = slug(name), n = 2; while (users.some((u) => u.id === id)) id = `${slug(name)}-${n++}`;
      users = [...users, { id, name, email: '', role: 'bde', active: true, sv: 0, pass: null, invite: null, created: new Date().toISOString(), created_by: me.id, from_sheet: true }];
      created.push(name);
    }
    if (created.length) await saveUsers(users, sha, `${me.id} added BDE(s) from the sheet: ${created.join(', ')}`);

    const findOwner = (n) => { const f = firstName(n); return f ? users.find((u) => u.active && u.role === 'bde' && firstName(u.name) === f) : null; };
    const now = new Date().toISOString(), files = [], unmatched = new Set();
    for (const { base } of todo) {
      const s = base.sheet, owner = findOwner(s.owner);
      if (s.owner && !owner) unmatched.add(s.owner);
      files.push({ path: leadPath(base.id), data: {
        id: base.id, base: baseSnapshot(base), owner: owner?.id || null,
        status: STATUSES.includes(s.status) ? s.status : '', sub_status: SUBS.includes(s.sub_status) ? s.sub_status : '', next_followup: null,
        updated_at: now, updated_by: me.id, sheet_seen: snapshotFromSheet(s),
        activities: s.remarks.map((r) => ({ id: randomToken(6), at: now, by: 'sheet', type: 'import', note: r })),
      } });
    }
    for (let i = 0; i < files.length; i += 100) await getStore().putMany(files.slice(i, i + 100), `${me.id} imported ${Math.min(100, files.length - i)} lead(s) from the sheet`);
    forgetFiles();
    const owners = {}; for (const f of files) { const k = f.data.owner || 'unassigned'; owners[k] = (owners[k] || 0) + 1; }
    return json({ ok: true, imported: files.length, created_bdes: created, by_owner: owners, unmatched_owners: [...unmatched] });
  }

  // --- my alerts: leads assigned to me by someone else (last 14 days, or since ?since=)
  if (a === 'notifications' && method === 'GET') {
    const sinceQ = Date.parse(new URL(req.url).searchParams.get('since') || '');
    const since = Number.isNaN(sinceQ) ? Date.now() - 14 * 864e5 : Math.max(sinceQ, Date.now() - 30 * 864e5);
    const { users } = await loadUsers();
    const names = new Map(users.map((u) => [u.id, u.name]));
    const items = [];
    for (const { lead, file } of await allLeads()) for (const x of file?.data?.activities || []) {
      if ((x.type === 'assign' || x.type === 'sheet') && x.changes?.owner?.[1] === me.id && x.by !== me.id && Date.parse(x.at) >= since) items.push({ kind: 'assigned', id: x.id, at: x.at, by_name: x.by === 'sheet' ? 'Google Sheet' : names.get(x.by) || x.by, lead_id: lead.id, lead_name: lead.name, lead_no: lead.no });
    }
    items.sort((x, y) => y.at.localeCompare(x.at));
    return json({ items: items.slice(0, 50) });
  }

  // --- Google Sheet sync status (admin)
  if (a === 'sync' && method === 'GET') {
    needAdmin();
    const files = await loadFiles();
    return json({ write_configured: writeConfigured(), last_sync_at: syncState.ok_at, error: syncState.error, source_errors: [...sourceErrors.values()], queued: [...files.values()].filter((f) => f.data.sheet_pending).length });
  }
  if (a === 'sync' && method === 'POST') {
    needAdmin();
    await syncSheet({ force: true });
    const files = await loadFiles();
    return json({ write_configured: writeConfigured(), last_sync_at: syncState.ok_at, error: syncState.error, source_errors: [...sourceErrors.values()], queued: [...files.values()].filter((f) => f.data.sheet_pending).length });
  }

  // --- team activity feed (admin)
  if (a === 'activity' && method === 'GET') {
    needAdmin();
    const limit = Math.min(500, Number(new URL(req.url).searchParams.get('limit')) || 200);
    const { users } = await loadUsers();
    const names = new Map(users.map((u) => [u.id, u.name]));
    const items = [];
    for (const { lead, file } of await allLeads()) for (const x of file?.data?.activities || []) if (x.type !== 'import') items.push({ ...x, by_name: x.by === 'sheet' ? 'Google Sheet' : names.get(x.by) || x.by, lead_id: lead.id, lead_name: lead.name, lead_no: lead.no });
    items.sort((x, y) => y.at.localeCompare(x.at));
    return json({ items: items.slice(0, limit) });
  }

  throw new HttpError(404, 'Not found.');
}

export default async (req) => {
  try {
    const url = new URL(req.url);
    return await route(req, url.pathname, req.method);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    return json({ error: status >= 500 && !err.status ? 'Something went wrong. Try again.' : err.message }, status);
  }
};

export const config = { path: '/api/*' };
