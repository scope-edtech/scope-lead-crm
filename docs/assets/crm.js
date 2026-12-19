/* Scope CRM: single-page app (no build step). Talks to /api/* (netlify/functions/api.mjs). */
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const POLL_MS = 60000;

  const S = { me: null, opt: null, leads: [], users: [], synced: 0, filter: { status: 'all', stage: '', owner: '', due: '', source: '', q: '' }, period: { year: '', month: '', day: '' }, selected: new Set(), drawer: null, dirty: false };

  const ICON = {
    today: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    leads: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
    pipeline: '<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/>',
    inbox: '<path d="M3 13l3-8h12l3 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M3 13h5l1 3h6l1-3h5"/>',
    team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
    activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
    chat: '<path d="M4 20l1.5-4A8 8 0 1 1 9 19.5z"/>',
    close: '<path d="M18 6L6 18M6 6l12 12"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M8 14h2M14 14h2M8 17h2"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  };
  const svg = (k) => `<svg viewBox="0 0 24 24">${ICON[k] || ''}</svg>`;
  const COLORS = ['#818cf8', '#22d3ee', '#fbbf24', '#f472b6', '#a78bfa', '#34d399', '#fb923c'];
  const colorFor = (id) => { let h = 0; for (const ch of String(id || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; };
  const initials = (n) => String(n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const avatar = (id, name, cls = '') => `<span class="avatar ${cls}" style="--c:${colorFor(id)}">${esc(initials(name))}</span>`;
  const STAGE_C = { '': '#94a3b8', Attempted: '#a78bfa', 'Call Back': '#fbbf24', Interested: '#22d3ee', 'Meeting Scheduled': '#818cf8', 'Meeting Done': '#34d399', Enrolled: '#10b981', 'Not Interested': '#fb7185' };
  const TYPE_C = { call: '#60a5fa', whatsapp: '#34d399', meeting: '#a78bfa', note: '#94a3b8', assign: '#fbbf24', import: '#64748b', sheet: '#0f9d58' };
  const CLOSED = new Set(['Enrolled', 'Not Interested']);

  // ---------- time ----------
  const now = () => Date.now();
  const dayKey = (t) => new Date(t).toLocaleDateString('en-CA');
  const fmtDT = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const fmtD = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  function rel(iso) {
    const d = Date.parse(iso) - now(), a = Math.abs(d), m = Math.round(a / 60000), h = Math.round(a / 3.6e6), dd = Math.round(a / 864e5);
    const txt = m < 1 ? 'now' : m < 60 ? `${m} min` : h < 24 ? `${h}h` : `${dd}d`;
    return m < 1 ? 'just now' : d < 0 ? `${txt} ago` : `in ${txt}`;
  }
  function dueState(l) {
    if (!l.next_followup) return 'none';
    const t = Date.parse(l.next_followup);
    if (t < now()) return 'over';
    if (dayKey(t) === dayKey(now())) return 'today';
    if (t - now() < 7 * 864e5) return 'soon';
    return 'later';
  }
  function dueBadge(l) {
    const st = dueState(l);
    if (st === 'none') return `<span class="due none">${CLOSED.has(l.sub_status) || l.status === 'Junk' ? 'Closed' : 'Not set'}</span>`;
    const label = st === 'over' ? `Overdue ${rel(l.next_followup).replace(' ago', '')}` : st === 'today' ? `Today ${new Date(l.next_followup).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : fmtDT(l.next_followup);
    return `<span class="due ${st === 'later' ? 'soon' : st}" title="${esc(fmtDT(l.next_followup))}">${esc(label)}</span>`;
  }
  const pill = (s) => `<span class="pill ${s || 'none'}">${esc(s || 'Not updated')}</span>`;
  const isNew = (l) => !l.touches && !CLOSED.has(l.sub_status) && l.status !== 'Junk';
  const needsAction = (l) => ['over', 'today'].includes(dueState(l));

  // ---------- api ----------
  async function api(method, path, body) {
    const res = await fetch(path, { method, credentials: 'same-origin', headers: { 'x-requested-with': 'scope-crm', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !/^\/api\/(login|setup|invite|me\/password)/.test(path)) { S.me = null; showAuth('login', 'Your session ended. Please sign in again.'); throw Object.assign(new Error('signed out'), { silent: true }); }
    if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
    return data;
  }
  let toastT;
  function toast(msg, bad = false) { const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : ''); clearTimeout(toastT); toastT = setTimeout(() => { t.className = 'toast'; }, 2800); }
  const fail = (e) => { if (!e.silent) toast(e.message, true); };

  // ---------- auth screens ----------
  function showAuth(kind, msg = '', extra = {}) {
    $('#app').hidden = true; $('#auth').hidden = false; closeDrawer(true);
    const b = $('#auth-body');
    if (kind === 'login') {
      b.innerHTML = `<h2>Sign in to Scope CRM</h2><p>Use the username or email your admin set up for you.</p>
        <form id="f"><label class="field">Username or email<input type="text" name="login" autocomplete="username" required></label>
        <label class="field">Password<input type="password" name="password" autocomplete="current-password" required></label>
        <p class="err" id="e">${esc(msg)}</p><button class="btn wide">Sign in</button></form>
        <p class="small muted">New here? Open the invite link your admin sent you.</p>
        <p class="small"><a href="#" id="forgot">Forgot the super admin password?</a></p>`;
      $('#f').onsubmit = (ev) => submitAuth(ev, '/api/login');
      $('#forgot').onclick = (ev) => { ev.preventDefault(); showAuth('reset'); };
    } else if (kind === 'setup') {
      b.innerHTML = `<h2>Set up Scope CRM</h2><p>Create the first admin account. You need the setup code from Netlify (SETUP_CODE).</p>
        <form id="f"><label class="field">Setup code<input type="password" name="code" required autocomplete="off"></label>
        <label class="field">Your name<input type="text" name="name" required maxlength="60"></label>
        <label class="field">Email (optional)<input type="email" name="email" maxlength="120"></label>
        <label class="field">Choose a password (8+ characters)<input type="password" name="password" autocomplete="new-password" minlength="8" required></label>
        <p class="err" id="e">${esc(msg)}</p><button class="btn wide">Create admin account</button></form>`;
      $('#f').onsubmit = (ev) => submitAuth(ev, '/api/setup');
    } else if (kind === 'reset') {
      b.innerHTML = `<h2>Reset super admin password</h2><p>Enter the setup code from Netlify (Project configuration → Environment variables → <b>SETUP_CODE</b>) and choose a new password. Other team members: ask an admin for a reset link instead.</p>
        <form id="f"><label class="field">Setup code<input type="password" name="code" required autocomplete="off"></label>
        <label class="field">New password (8+ characters)<input type="password" name="password" autocomplete="new-password" minlength="8" required></label>
        <label class="field">Repeat new password<input type="password" name="again" autocomplete="new-password" required></label>
        <p class="err" id="e">${esc(msg)}</p><button class="btn wide">Reset password and sign in</button></form>
        <p class="small"><a href="#" id="back">← Back to sign in</a></p>`;
      $('#f').onsubmit = (ev) => { if (ev.target.password.value !== ev.target.again.value) { ev.preventDefault(); $('#e').textContent = 'The two passwords do not match.'; return; } submitAuth(ev, '/api/setup/reset'); };
      $('#back').onclick = (ev) => { ev.preventDefault(); showAuth('login'); };
    } else if (kind === 'invite') {
      b.innerHTML = `<h2>Welcome${extra.name ? ', ' + esc(extra.name.split(' ')[0]) : ''}</h2><p>Choose a password for your Scope CRM account. Your username is <b>${esc(extra.username || '')}</b>.</p>
        <form id="f"><label class="field">New password (8+ characters)<input type="password" name="password" autocomplete="new-password" minlength="8" required></label>
        <label class="field">Repeat password<input type="password" name="again" autocomplete="new-password" required></label>
        <p class="err" id="e">${esc(msg)}</p><button class="btn wide">Set password and sign in</button></form>`;
      $('#f').onsubmit = (ev) => { if (ev.target.password.value !== ev.target.again.value) { ev.preventDefault(); $('#e').textContent = 'The two passwords do not match.'; return; } submitAuth(ev, `/api/invite/${encodeURIComponent(extra.token)}`); };
    } else {
      b.innerHTML = `<h2>Link not valid</h2><p>${esc(msg)}</p><a class="btn wide" href="#/">Go to sign in</a>`;
    }
    setTimeout(() => $('#auth input')?.focus(), 30);
  }
  async function submitAuth(ev, path) {
    ev.preventDefault();
    const f = ev.target, btn = $('button', f), data = Object.fromEntries(new FormData(f)); delete data.again;
    btn.disabled = true; $('#e').textContent = '';
    try { await api('POST', path, data); f.reset(); location.hash = '#/today'; await boot(); }
    catch (e) { $('#e').textContent = e.message; btn.disabled = false; }
  }

  // ---------- data ----------
  let loading = false;
  async function loadLeads({ fresh = false, quiet = true } = {}) {
    if (loading) return; loading = true; $('#refresh').classList.add('spin');
    try {
      const r = await api('GET', '/api/leads' + (fresh ? '?fresh=1' : ''));
      const before = S.leads.length;
      S.leads = r.leads; S.synced = now(); $('#synced').className = '';
      if (!quiet && before && S.leads.length > before) toast(`${S.leads.length - before} new lead(s) arrived`);
      if (!quiet) toast('Up to date');
    } catch (e) { $('#synced').textContent = 'Retrying…'; $('#synced').className = 'err'; if (!quiet) fail(e); return; }
    finally { loading = false; $('#refresh').classList.remove('spin'); }
    tickSynced(); renderNav(); if (!S.dirty) render();
    loadAlerts();
  }
  async function loadUsers() { if (S.me?.role === 'admin') { try { S.users = (await api('GET', '/api/users')).users; } catch (e) { fail(e); } } }
  function tickSynced() { if (S.synced && $('#synced').className !== 'err') $('#synced').textContent = rel(new Date(S.synced).toISOString()); }

  // ---------- navigation ----------
  const isAdmin = () => S.me?.role === 'admin';
  const PAGES = {
    today: { title: 'Today', icon: 'today' },
    calendar: { title: 'Calendar', icon: 'calendar' },
    leads: { title: 'Leads', icon: 'leads' },
    pipeline: { title: 'Pipeline', icon: 'pipeline' },
    unassigned: { title: 'Unassigned', short: 'Assign', icon: 'inbox', admin: true },
    team: { title: 'Team', icon: 'team', admin: true },
    activity: { title: 'Activity', icon: 'activity', admin: true },
  };
  const page = () => { const p = (location.hash.match(/^#\/([a-z]+)/) || [])[1]; return PAGES[p] && (!PAGES[p].admin || isAdmin()) ? p : 'today'; };
  function renderNav() {
    const due = S.leads.filter(needsAction).length, un = S.leads.filter((l) => !l.owner).length, fresh = S.leads.filter(isNew).length;
    const badge = { today: due ? `<span class="count red">${due}</span>` : '', leads: `<span class="count">${S.leads.length}</span>`, unassigned: un ? `<span class="count amber">${un}</span>` : '' };
    const link = (k) => `<a href="#/${k}" class="${page() === k ? 'active' : ''}">${svg(PAGES[k].icon)}<span>${PAGES[k].title}</span>${PAGES[k].short ? `<span class="short">${PAGES[k].short}</span>` : ''}${badge[k] || ''}</a>`;
    $('#nav').innerHTML = ['today', 'leads', 'calendar', 'pipeline'].map(link).join('') + (isAdmin() ? `<div class="nav-sep">Admin</div>` + ['unassigned', 'team', 'activity'].map(link).join('') : '');
    void fresh;
  }

  // ---------- views ----------
  function setHead(eyebrow, title) { $('#eyebrow').textContent = eyebrow; $('#title').textContent = title; document.title = `${title} · Scope CRM`; }
  function labelTables(root = document) {
    $$('.table', root).forEach((t) => {
      const heads = $$('thead th', t).map((th) => th.textContent.trim());
      $$('tbody tr', t).forEach((tr) => [...tr.children].forEach((td, i) => { if (!td.hasAttribute('data-label')) td.setAttribute('data-label', heads[i] || ''); }));
    });
  }
  function render() {
    const p = page();
    renderNav(); renderPeriod();
    const r = ({ today: vToday, leads: vLeads, calendar: vCalendar, pipeline: vPipeline, unassigned: vUnassigned, team: vTeam, activity: vActivity })[p]();
    labelTables();
    if (r && r.then) r.then(() => labelTables());
  }
  const scope = () => (isAdmin() ? 'whole team' : 'your leads');

  function leadTable(list, { select = false, showOwner = isAdmin(), empty = 'No leads here.', waiting = false } = {}) {
    if (!list.length) return `<div class="empty"><b>${esc(empty)}</b></div>`;
    const head = `<tr>${select ? '<th><input type="checkbox" id="sel-all" aria-label="Select all"></th>' : ''}<th>Lead</th><th>Phone</th><th>City</th><th>Qualification</th>${showOwner ? '<th>Owner</th>' : ''}<th>Status</th><th>Stage</th><th>${waiting ? 'Waiting for first call' : 'Next follow-up'}</th><th>Last activity</th><th class="num">Touches</th></tr>`;
    const rows = list.map((l) => `<tr data-id="${esc(l.id)}" class="${S.selected.has(l.id) ? 'sel' : ''}">${select ? `<td class="cb"><input type="checkbox" data-sel="${esc(l.id)}" ${S.selected.has(l.id) ? 'checked' : ''} aria-label="Select lead"></td>` : ''}
      <td class="name-cell"><b>${esc(l.name || '(no name)')}</b><small>${l.no ? '#' + l.no + ' · ' : ''}${l.created ? fmtD(l.created) : ''}</small></td>
      <td>${esc(l.phone)}</td><td>${esc(l.city)}</td><td>${esc(l.qualification)}</td>
      ${showOwner ? `<td>${l.owner ? `<span class="who">${avatar(l.owner, l.owner_name, 'sm')}${esc(l.owner_name)}</span>` : '<span class="muted">Unassigned</span>'}</td>` : ''}
      <td>${pill(l.status)}</td><td>${esc(l.sub_status || '—')}</td><td>${waiting ? waitBadge(l) : dueBadge(l)}</td>
      <td class="clip">${l.last_activity_at ? `${esc(l.last_outcome || ({ call: 'Call', whatsapp: 'WhatsApp', meeting: 'Meeting', note: 'Note' })[l.last_type] || '')} · <span class="muted">${esc(rel(l.last_activity_at))}</span>` : '<span class="muted">No activity yet</span>'}</td>
      <td class="num">${l.touches}</td></tr>`).join('');
    return `<div class="table-wrap"><table class="table"><thead>${head}</thead><tbody>${rows}</tbody></table></div>`;
  }
  function wireTable(root) {
    $$('tbody tr[data-id]', root).forEach((tr) => tr.addEventListener('click', (e) => { if (e.target.closest('input')) return; openLead(tr.dataset.id); }));
    $$('input[data-sel]', root).forEach((cb) => cb.addEventListener('change', () => { cb.checked ? S.selected.add(cb.dataset.sel) : S.selected.delete(cb.dataset.sel); cb.closest('tr').classList.toggle('sel', cb.checked); renderBulk(); }));
    const all = $('#sel-all', root);
    if (all) all.addEventListener('change', () => { $$('input[data-sel]', root).forEach((cb) => { cb.checked = all.checked; all.checked ? S.selected.add(cb.dataset.sel) : S.selected.delete(cb.dataset.sel); cb.closest('tr').classList.toggle('sel', all.checked); }); renderBulk(); });
  }
  // Lead-date filter (Year > Month > specific date). Dates are the lead's IST date (YYYY-MM-DD).
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const inPeriod = (date) => { const p = S.period; if (!date) return !p.year && !p.day; if (p.day) return date === p.day; if (p.year && !date.startsWith(p.year)) return false; if (p.month && date.slice(5, 7) !== p.month) return false; return true; };
  const periodOn = () => !!(S.period.year || S.period.day);
  const periodLabel = () => { const p = S.period; if (p.day) return new Date(p.day + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }); if (p.month) return `${MONTHS[+p.month - 1]} ${p.year}`; if (p.year) return p.year; return 'All dates'; };
  const inScope = (l) => inPeriod(l.date);
  function renderPeriod() {
    const box = $('#period'); if (!box) return;
    box.hidden = page() === 'today' || page() === 'calendar';
    const dates = S.leads.map((l) => l.date).filter(Boolean);
    const years = [...new Set(dates.map((d) => d.slice(0, 4)))].sort().reverse();
    const p = S.period;
    if (p.year && !years.includes(p.year)) years.unshift(p.year);
    $('#p-year').innerHTML = `<option value="">All years</option>${years.map((y) => `<option ${p.year === y ? 'selected' : ''}>${y}</option>`).join('')}`;
    const months = [...new Set(dates.filter((d) => d.startsWith(p.year)).map((d) => d.slice(5, 7)))].sort();
    $('#p-month').innerHTML = `<option value="">${p.year ? 'All months' : 'Month'}</option>${MONTHS.map((m, i) => { const v = String(i + 1).padStart(2, '0'); return `<option value="${v}" ${p.month === v ? 'selected' : ''} ${months.includes(v) ? '' : 'class="dim"'}>${m}</option>`; }).join('')}`;
    $('#p-month').disabled = !p.year;
    $('#p-day').value = p.day || '';
    if (dates.length) { $('#p-day').min = dates.reduce((a, b) => (a < b ? a : b)); $('#p-day').max = dates.reduce((a, b) => (a > b ? a : b)); }
    $('#p-clear').hidden = !periodOn();
    box.classList.toggle('on', periodOn());
    renderDaybar();
  }
  // Day buttons (same as the dashboard): "All days" + the most recent days that have leads, with counts.
  const DAYBAR_DAYS = 10;
  function renderDaybar() {
    const bar = $('#daybar'); if (!bar) return;
    bar.hidden = page() === 'today' || page() === 'calendar' || !S.leads.length;
    if (bar.hidden) return;
    const counts = new Map();
    for (const l of S.leads) if (l.date) counts.set(l.date, (counts.get(l.date) || 0) + 1);
    let days = [...counts.keys()].sort().reverse().slice(0, DAYBAR_DAYS);
    if (S.period.day && !days.includes(S.period.day)) days = [S.period.day, ...days];
    days.sort();
    const fmtDay = (k) => { const d = new Date(k + 'T00:00:00'); return `${d.toLocaleDateString('en-IN', { weekday: 'short' })} ${d.getDate()} ${d.toLocaleDateString('en-IN', { month: 'short' })}`; };
    const btn = (v, label, n) => `<button type="button" data-day="${v}" aria-pressed="${(S.period.day || '') === v && (!!v || !S.period.year)}">${esc(label)}<small>${n} lead${n === 1 ? '' : 's'}</small></button>`;
    bar.innerHTML = `<div class="seg days">${btn('', 'All days', S.leads.length)}${days.map((k) => btn(k, fmtDay(k), counts.get(k) || 0)).join('')}</div>${periodOn() ? '<button type="button" class="ghost sm" data-day-clear>Clear</button>' : ''}`;
    $$('[data-day]', bar).forEach((b) => { b.onclick = () => { const d = b.dataset.day; S.period = d ? { day: d, year: d.slice(0, 4), month: d.slice(5, 7) } : { year: '', month: '', day: '' }; S.selected.clear(); render(); }; });
    const clr = $('[data-day-clear]', bar); if (clr) clr.onclick = () => { S.period = { year: '', month: '', day: '' }; S.selected.clear(); render(); };
    const on = $('button[aria-pressed="true"]', bar); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  const searchMatch = (l, q) => !q || [l.name, l.phone, l.city, l.email, l.source, l.form, l.qualification, l.owner_name, l.sub_status, l.status, l.no && '#' + l.no].join(' ').toLowerCase().includes(q);

  // ---------- speed to lead ----------
  // Clock starts when the lead arrives, or when it was given to its current BDE if that was later.
  // Leads that arrived before the CRM started were worked in the sheet and are not counted.
  const BDE_WAIT_MIN = 30, ADMIN_WAIT_MIN = 60, WATCH_DAYS = 3;
  const clockStart = (l) => Math.max(l.created ? Date.parse(l.created) : 0, l.assigned_at ? Date.parse(l.assigned_at) : 0) || null;
  const responseMs = (l) => (l.pre_crm || !l.first_touch_at || !clockStart(l) ? null : Math.max(0, Date.parse(l.first_touch_at) - clockStart(l)));
  const isWaiting = (l) => !l.pre_crm && !l.first_touch_at && l.status !== 'Junk' && !CLOSED.has(l.sub_status) && !!clockStart(l) && now() - clockStart(l) < WATCH_DAYS * 864e5;
  const waitMs = (l) => now() - clockStart(l);
  function fmtDur(ms) {
    const m = Math.round(ms / 60000);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60), mm = m % 60;
    if (h < 24) return mm ? `${h}h ${mm}m` : `${h}h`;
    return `${Math.floor(h / 24)}d ${h % 24}h`;
  }
  function speedStats(leads) {
    const xs = leads.map(responseMs).filter((x) => x != null).sort((a, b) => a - b);
    if (!xs.length) return null;
    return { n: xs.length, med: xs[Math.floor((xs.length - 1) / 2)], in15: Math.round((100 * xs.filter((x) => x <= 15 * 60000).length) / xs.length), in60: Math.round((100 * xs.filter((x) => x <= 60 * 60000).length) / xs.length) };
  }
  const waitBadge = (l) => { const m = waitMs(l) / 60000; return `<span class="due ${m >= ADMIN_WAIT_MIN ? 'over' : m >= BDE_WAIT_MIN ? 'today' : 'soon'}">Waiting ${esc(fmtDur(waitMs(l)))}</span>`; };

  function vToday() {
    const first = (S.me.name || '').split(' ')[0], h = new Date().getHours();
    setHead(new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }), `${h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'}, ${first}`);
    const q = S.filter.q;
    const L = S.leads.filter((l) => searchMatch(l, q));
    const over = L.filter((l) => dueState(l) === 'over').sort((a, b) => a.next_followup.localeCompare(b.next_followup));
    const today = L.filter((l) => dueState(l) === 'today').sort((a, b) => a.next_followup.localeCompare(b.next_followup));
    const fresh = L.filter(isNew).sort((a, b) => (b.created || '').localeCompare(a.created || ''));
    const soon = L.filter((l) => dueState(l) === 'soon');
    const doneToday = L.filter((l) => l.last_activity_at && dayKey(l.last_activity_at) === dayKey(now())).length;
    const waiting = L.filter(isWaiting).sort((a, b) => clockStart(a) - clockStart(b));
    const late = waiting.filter((l) => waitMs(l) >= BDE_WAIT_MIN * 60000).length;
    const sp = speedStats(L.filter((l) => l.first_touch_at && Date.parse(l.first_touch_at) > now() - 30 * 864e5));
    const kpi = (c, l, v, s, go) => `<button class="kpi" style="--c:${c}" data-go="${go}"><span class="dot"></span><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></button>`;
    $('#view').innerHTML = `${installBanner()}${importCard()}
      <div class="kpis k5">
        ${kpi('#fb7185', 'Overdue follow-ups', over.length, 'call these first', 'over')}
        ${kpi('#fbbf24', 'Due today', today.length, 'scheduled for today', 'today')}
        ${kpi('#818cf8', 'Waiting for first call', waiting.length, late ? `${late} waiting over ${BDE_WAIT_MIN} min` : 'none waiting long', 'new')}
        ${kpi('#22d3ee', 'Speed to lead', sp ? fmtDur(sp.med) : '—', sp ? `median first call · ${sp.in15}% within 15 min` : 'no new leads called yet (30 days)', isAdmin() ? 'team' : 'leads')}
        ${kpi('#34d399', 'Worked today', doneToday, `leads updated · ${scope()}`, 'leads')}
      </div>
      ${waiting.length ? `<section class="card wait-card"><div class="card-head"><div><h3>Waiting for a first call</h3><p>New leads with no call, WhatsApp or meeting yet, longest wait first. Aim to call within 15 minutes.</p></div></div>${leadTable(waiting, { waiting: true })}</section>` : ''}
      <section class="card"><div class="card-head"><div><h3>Follow-ups to do</h3><p>Overdue first, then today's, oldest first</p></div></div>${leadTable([...over, ...today], { empty: 'Nothing due. Nice work!' })}</section>
      <section class="card"><div class="card-head"><div><h3>New leads to call</h3><p>Not contacted yet, newest first${isAdmin() ? '. Unassigned leads are in Admin → Unassigned' : ''}</p></div></div>${leadTable(fresh.slice(0, 50), { empty: 'No new leads waiting.' })}</section>
      <section class="card"><div class="card-head"><div><h3>Coming up this week</h3><p>${soon.length} follow-up(s) in the next 7 days</p></div></div>${leadTable(soon.sort((a, b) => a.next_followup.localeCompare(b.next_followup)), { empty: 'Nothing scheduled this week.' })}</section>`;
    wireInstallBanner(); wireImport();
    $$('#view .kpi').forEach((k) => k.addEventListener('click', () => { const g = k.dataset.go; if (g === 'leads' || g === 'team') { location.hash = '#/' + g; return; } S.filter.due = g === 'new' ? 'new' : g; location.hash = '#/leads'; }));
    wireTable($('#view'));
  }

  function filtered() {
    const f = S.filter, q = f.q;
    return S.leads.filter((l) => (f.status === 'all' || (f.status === 'none' ? !l.status : l.status === f.status))
      && (!f.stage || (f.stage === 'none' ? !l.sub_status : l.sub_status === f.stage))
      && (!f.owner || (f.owner === 'none' ? !l.owner : l.owner === f.owner))
      && (!f.source || l.source === f.source)
      && (!f.due || (f.due === 'new' ? isNew(l) : f.due === 'unset' ? dueState(l) === 'none' && !CLOSED.has(l.sub_status) && l.status !== 'Junk' : dueState(l) === f.due))
      && inScope(l) && searchMatch(l, q));
  }
  function vLeads() {
    setHead(`${scope()} · ${periodLabel()}`, 'Leads');
    const f = S.filter, cnt = (fn) => S.leads.filter(fn).length;
    const owners = isAdmin() ? [...new Map(S.leads.filter((l) => l.owner).map((l) => [l.owner, l.owner_name])).entries()].sort((a, b) => a[1].localeCompare(b[1])) : [];
    const segs = [['all', 'All', S.leads.length], ['Warm', 'Warm', cnt((l) => l.status === 'Warm')], ['Cold', 'Cold', cnt((l) => l.status === 'Cold')], ['Junk', 'Junk', cnt((l) => l.status === 'Junk')], ['none', 'Not updated', cnt((l) => !l.status)]];
    const list = filtered().sort((a, b) => (b.created || '').localeCompare(a.created || ''));
    const sources = [...new Set(S.leads.map((l) => l.source).filter(Boolean))].sort();
    $('#view').innerHTML = `
      <div class="bar">
        <div class="seg" id="seg-status">${segs.map(([v, t, n]) => `<button data-v="${v}" aria-pressed="${f.status === v}">${t}<span class="n">${n}</span></button>`).join('')}</div>
        <select id="f-stage" aria-label="Stage"><option value="">All stages</option>${S.opt.subs.map((s) => `<option ${f.stage === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}<option value="none" ${f.stage === 'none' ? 'selected' : ''}>No stage</option></select>
        <select id="f-due" aria-label="Follow-up"><option value="">Any follow-up</option>${[['over', 'Overdue'], ['today', 'Due today'], ['soon', 'Next 7 days'], ['unset', 'No follow-up set'], ['new', 'New, not contacted']].map(([v, t]) => `<option value="${v}" ${f.due === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
        ${isAdmin() ? `<select id="f-owner" aria-label="Owner"><option value="">All owners</option>${owners.map(([id, n]) => `<option value="${esc(id)}" ${f.owner === id ? 'selected' : ''}>${esc(n)}</option>`).join('')}<option value="none" ${f.owner === 'none' ? 'selected' : ''}>Unassigned</option></select>` : ''}
        ${sources.length > 1 ? `<select id="f-source" aria-label="Source"><option value="">All sources</option>${sources.map((s) => `<option ${f.source === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>` : ''}
        ${f.stage || f.due || f.owner || f.source || f.status !== 'all' ? '<button class="ghost sm" id="f-clear">Clear filters</button>' : ''}
        <span class="muted small" style="margin-left:auto">${list.length} lead(s)</span>
      </div>
      <div id="bulk"></div>
      ${leadTable(list, { select: isAdmin() })}`;
    $$('#seg-status button').forEach((b) => b.addEventListener('click', () => { f.status = b.dataset.v; vLeads(); }));
    $('#f-stage').onchange = (e) => { f.stage = e.target.value; vLeads(); };
    $('#f-due').onchange = (e) => { f.due = e.target.value; vLeads(); };
    if ($('#f-owner')) $('#f-owner').onchange = (e) => { f.owner = e.target.value; vLeads(); };
    if ($('#f-source')) $('#f-source').onchange = (e) => { f.source = e.target.value; vLeads(); };
    if ($('#f-clear')) $('#f-clear').onclick = () => { Object.assign(f, { status: 'all', stage: '', owner: '', due: '', source: '' }); vLeads(); };
    wireTable($('#view')); renderBulk();
  }
  function renderBulk() {
    const el = $('#bulk'); if (!el) return;
    const n = [...S.selected].filter((id) => S.leads.some((l) => l.id === id)).length;
    if (!isAdmin() || !n) { el.innerHTML = ''; return; }
    const people = S.users.filter((u) => u.active && u.role === 'bde');
    el.innerHTML = `<div class="bulk"><b>${n} selected</b><span class="muted small">Assign to</span>
      <select id="bulk-owner">${people.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('')}<option value="">Nobody (unassign)</option></select>
      <button class="btn" id="bulk-go">Assign</button><button class="ghost sm" id="bulk-clear">Clear selection</button></div>`;
    $('#bulk-clear').onclick = () => { S.selected.clear(); render(); };
    $('#bulk-go').onclick = async () => {
      const btn = $('#bulk-go'); btn.disabled = true;
      try { const r = await api('POST', '/api/assign', { ids: [...S.selected], owner: $('#bulk-owner').value || null }); toast(`${r.changed} lead(s) assigned`); S.selected.clear(); await loadLeads({ fresh: true }); }
      catch (e) { fail(e); btn.disabled = false; }
    };
  }

  // ---------- follow-up calendar ----------
  S.cal = { mode: 'week', anchor: dayKey(Date.now()), owner: '' };
  const atMidnight = (key) => new Date(key + 'T00:00:00');
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const weekStart = (d) => addDays(d, -((d.getDay() + 6) % 7));
  const tm = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  function evClass(l) {
    if (Date.parse(l.next_followup) < now()) return 'ev over';
    if (l.sub_status === 'Meeting Scheduled') return 'ev meet';
    if (l.sub_status === 'Call Back') return 'ev back';
    return 'ev';
  }
  const chip = (l, short = false) => `<button class="${evClass(l)}" data-id="${esc(l.id)}" title="${esc(`${tm(l.next_followup)} · ${l.name}${l.sub_status ? ' · ' + l.sub_status : ''}${l.owner_name ? ' · ' + l.owner_name : ''}`)}"><span class="t">${esc(tm(l.next_followup))}</span><span class="n">${esc(l.name || 'Lead')}</span>${!short && isAdmin() && l.owner ? avatar(l.owner, l.owner_name, 'xs') : ''}${!short && l.sub_status ? `<span class="s">${esc(l.sub_status)}</span>` : ''}</button>`;
  function vCalendar() {
    setHead(scope(), 'Follow-up calendar');
    const c = S.cal, anchor = atMidnight(c.anchor);
    let days;
    if (c.mode === 'week') { const s = weekStart(anchor); days = Array.from({ length: 7 }, (_, i) => addDays(s, i)); }
    else {
      const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1), s = weekStart(first);
      days = Array.from({ length: 42 }, (_, i) => addDays(s, i));
      if (days[35].getMonth() !== anchor.getMonth()) days = days.slice(0, 35);
    }
    const owners = isAdmin() ? [...new Map(S.leads.filter((l) => l.owner).map((l) => [l.owner, l.owner_name])).entries()].sort((a, b) => a[1].localeCompare(b[1])) : [];
    const L = S.leads.filter((l) => l.next_followup && (!c.owner || (c.owner === 'none' ? !l.owner : l.owner === c.owner)) && searchMatch(l, S.filter.q));
    const by = new Map();
    for (const l of L) { const k = dayKey(l.next_followup); if (!by.has(k)) by.set(k, []); by.get(k).push(l); }
    for (const xs of by.values()) xs.sort((a, b) => a.next_followup.localeCompare(b.next_followup));
    const firstKey = dayKey(days[0]), lastKey = dayKey(days[days.length - 1]), todayKey = dayKey(now());
    const inRange = L.filter((l) => { const k = dayKey(l.next_followup); return k >= firstKey && k <= lastKey; });
    const olderOverdue = L.filter((l) => Date.parse(l.next_followup) < now() && dayKey(l.next_followup) < firstKey);
    const label = c.mode === 'week'
      ? `${days[0].toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – ${days[6].toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`
      : anchor.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
    const head = `<div class="cal-bar">
        <div class="cal-nav"><button class="ghost sm" id="cal-prev" aria-label="Previous">‹</button><button class="ghost sm" id="cal-today">Today</button><button class="ghost sm" id="cal-next" aria-label="Next">›</button><b class="cal-label">${esc(label)}</b></div>
        <div class="seg" id="cal-mode"><button data-v="week" aria-pressed="${c.mode === 'week'}">Week</button><button data-v="month" aria-pressed="${c.mode === 'month'}">Month</button></div>
        ${isAdmin() ? `<select id="cal-owner" aria-label="BDE"><option value="">All BDEs</option>${owners.map(([id, n]) => `<option value="${esc(id)}" ${c.owner === id ? 'selected' : ''}>${esc(n)}</option>`).join('')}<option value="none" ${c.owner === 'none' ? 'selected' : ''}>Unassigned</option></select>` : ''}
        <span class="muted small cal-count">${inRange.length} follow-up(s)</span>
        <span class="cal-key"><i class="k-over"></i>Overdue <i class="k-meet"></i>Meeting <i class="k-back"></i>Call back <i class="k-call"></i>Other</span>
      </div>`;
    const overdueNote = olderOverdue.length ? `<div class="cal-overdue">${olderOverdue.length} older overdue follow-up(s) before this ${c.mode}: ${olderOverdue.slice(0, 6).map((l) => chip(l, true)).join('')}${olderOverdue.length > 6 ? `<span class="muted small">+${olderOverdue.length - 6} more on Today</span>` : ''}</div>` : '';
    let body;
    if (c.mode === 'week') {
      body = `<div class="week">${days.map((d) => { const k = dayKey(d), xs = by.get(k) || []; return `<div class="wday ${k === todayKey ? 'is-today' : ''} ${k < todayKey ? 'is-past' : ''}"><div class="wday-h"><span>${esc(d.toLocaleDateString('en-IN', { weekday: 'short' }))}</span><b>${d.getDate()}</b>${xs.length ? `<span class="count">${xs.length}</span>` : ''}</div><div class="wday-b">${xs.map((l) => chip(l)).join('') || '<span class="muted small">No follow-ups</span>'}</div></div>`; }).join('')}</div>`;
    } else {
      body = `<div class="month"><div class="mhead">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => `<span>${x}</span>`).join('')}</div><div class="mgrid">${days.map((d) => { const k = dayKey(d), xs = by.get(k) || []; return `<div class="mday ${d.getMonth() !== anchor.getMonth() ? 'other' : ''} ${k === todayKey ? 'is-today' : ''}" data-day="${k}"><div class="mday-h"><b>${d.getDate()}</b>${xs.length ? `<span class="count">${xs.length}</span>` : ''}</div>${xs.slice(0, 3).map((l) => chip(l, true)).join('')}${xs.length > 3 ? `<span class="more">+${xs.length - 3} more</span>` : ''}</div>`; }).join('')}</div></div>`;
    }
    $('#view').innerHTML = `<section class="card cal">${head}${overdueNote}${body}</section>`;
    const move = (n) => { const a = atMidnight(c.anchor); if (c.mode === 'week') a.setDate(a.getDate() + 7 * n); else { a.setDate(1); a.setMonth(a.getMonth() + n); } c.anchor = dayKey(a); vCalendar(); };
    $('#cal-prev').onclick = () => move(-1);
    $('#cal-next').onclick = () => move(1);
    $('#cal-today').onclick = () => { c.anchor = dayKey(now()); vCalendar(); };
    $$('#cal-mode button').forEach((b) => { b.onclick = () => { c.mode = b.dataset.v; vCalendar(); }; });
    if ($('#cal-owner')) $('#cal-owner').onchange = (e) => { c.owner = e.target.value; vCalendar(); };
    $$('#view .ev').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); openLead(b.dataset.id); }));
    $$('#view .mday').forEach((d) => d.addEventListener('click', () => { c.anchor = d.dataset.day; c.mode = 'week'; vCalendar(); }));
  }

  function vPipeline() {
    setHead(`${scope()} · ${periodLabel()}`, 'Pipeline');
    const L = S.leads.filter((l) => inScope(l) && searchMatch(l, S.filter.q) && l.status !== 'Junk');
    const cols = [['', 'No stage yet'], ...S.opt.subs.map((s) => [s, s])];
    $('#view').innerHTML = `<p class="muted small" style="margin:0">Every open lead by stage (Junk hidden). Click a card to log activity or move it to another stage.</p>
      <div class="board">${cols.map(([k, t]) => { const items = L.filter((l) => (l.sub_status || '') === k).sort((a, b) => (a.next_followup || 'z').localeCompare(b.next_followup || 'z'));
        return `<div class="col" style="--c:${STAGE_C[k] || '#94a3b8'}"><div class="col-head"><span><i></i>${esc(t)}</span><span class="count">${items.length}</span></div><div class="col-body">${items.map((l) => `<div class="lcard" data-id="${esc(l.id)}"><b>${esc(l.name || '(no name)')}</b><div class="meta"><span>${esc(l.city)}${isAdmin() && l.owner_name ? ' · ' + esc(l.owner_name) : ''}</span>${pill(l.status)}</div><div class="meta">${dueBadge(l)}<span>${l.touches} touch${l.touches === 1 ? '' : 'es'}</span></div></div>`).join('') || '<div class="muted small" style="padding:8px 4px">Empty</div>'}</div></div>`; }).join('')}</div>`;
    $$('.lcard').forEach((c) => c.addEventListener('click', () => openLead(c.dataset.id)));
  }

  // One-time import of the team's old work from the Google Sheet (admin)
  const untrackedCount = () => S.leads.filter((l) => !l.sha).length;
  function importCard() {
    const n = untrackedCount();
    if (!isAdmin() || !n) return '';
    return `<section class="card import-card"><div><h3>Bring in the old work from the Google Sheet</h3><p>${n} lead(s) are not in the CRM yet. This copies each lead's BDE (Handled by), Status, Sub status and call remarks, and adds any BDE named in the sheet who has no account yet. Do this once; after that, update leads here.</p></div><button class="btn green" data-import>Import from sheet</button></section>`;
  }
  function wireImport() { $$('[data-import]').forEach((b) => { b.onclick = runImport; }); }
  function runImport() {
    confirmBox(`Import ${untrackedCount()} lead(s) from the Google Sheet with their BDE, status, stage and call remarks?`, async () => {
      const r = await api('POST', '/api/import');
      await loadUsers(); await loadLeads({ fresh: true });
      const owners = Object.entries(r.by_owner || {}).map(([k, v]) => `<li><b>${esc(k === 'unassigned' ? 'No BDE in the sheet' : (S.users.find((u) => u.id === k)?.name || k))}</b>: ${v} lead(s)</li>`).join('');
      setTimeout(() => {
        $('#modal-card').innerHTML = `<h3>Imported ${r.imported} lead(s)</h3><ul class="steps">${owners}</ul>${r.created_bdes?.length ? `<p>New BDE account(s) created: <b>${esc(r.created_bdes.join(', '))}</b>. Open <b>Team</b> and send each their <b>Invite link</b> so they can sign in.</p>` : ''}${r.unmatched_owners?.length ? `<p class="err">Not matched to a BDE (left unassigned): ${esc(r.unmatched_owners.join(', '))}</p>` : ''}<div class="actions"><button class="ghost" id="m-no">Close</button><a class="btn" href="#/team" id="m-team">Go to Team</a></div>`;
        $('#modal').hidden = false;
        $('#m-no').onclick = () => { $('#modal').hidden = true; };
        $('#m-team').onclick = () => { $('#modal').hidden = true; };
      }, 50);
    });
  }
  function vUnassigned() {
    setHead('Admin', 'Unassigned leads');
    const list = S.leads.filter((l) => !l.owner && inScope(l) && searchMatch(l, S.filter.q)).sort((a, b) => (b.created || '').localeCompare(a.created || ''));
    const bdes = S.users.filter((u) => u.active && u.role === 'bde');
    $('#view').innerHTML = `${importCard()}<section class="card"><div class="card-head"><div><h3>New leads waiting for an owner</h3><p>Tick leads and assign them. BDEs only see leads assigned to them.</p></div>
      ${list.length && bdes.length ? `<button class="ghost" id="rr">Share equally between BDEs</button>` : ''}</div><div id="bulk"></div>${leadTable(list, { select: true, empty: 'Every lead has an owner.' })}</section>`;
    wireTable($('#view')); renderBulk(); wireImport();
    const rr = $('#rr');
    if (rr) rr.onclick = () => confirmBox(`Share ${list.length} lead(s) equally between ${bdes.map((b) => b.name).join(', ')}?`, async () => {
      const groups = new Map(bdes.map((b) => [b.id, []])); list.forEach((l, i) => groups.get(bdes[i % bdes.length].id).push(l.id));
      for (const [owner, ids] of groups) if (ids.length) await api('POST', '/api/assign', { ids, owner });
      toast('Leads shared out'); await loadLeads({ fresh: true });
    });
  }

  const speedLine = (s) => `<div class="speed"><span class="speed-ic">${svg('today')}</span>${s.sp ? `<span>First call: <b>${esc(fmtDur(s.sp.med))}</b> median</span><span class="${s.sp.in15 >= 70 ? 'good' : s.sp.in15 >= 40 ? 'mid' : 'bad'}"><b>${s.sp.in15}%</b> within 15 min</span><span class="muted">${s.sp.n} lead(s)</span>` : '<span class="muted">Speed to lead appears once new leads are called</span>'}${s.waiting ? `<span class="bad"><b>${s.waiting}</b> waiting</span>` : ''}</div>`;
  async function vTeam() {
    setHead('Admin', 'Team');
    await loadUsers();
    const stats = (uid) => { const L = S.leads.filter((l) => l.owner === uid && inScope(l)); return { sp: speedStats(L), waiting: L.filter(isWaiting).length, total: L.length, over: L.filter((l) => dueState(l) === 'over').length, today: L.filter((l) => l.last_activity_at && dayKey(l.last_activity_at) === dayKey(now())).length, fresh: L.filter(isNew).length, meet: L.filter((l) => ['Meeting Scheduled', 'Meeting Done'].includes(l.sub_status)).length, won: L.filter((l) => l.sub_status === 'Enrolled').length, warm: L.filter((l) => l.status === 'Warm').length }; };
    const untracked = S.leads.filter((l) => !l.sha).length;
    const people = S.users.filter((u) => u.active && u.role === 'bde');
    const statusOf = (u) => (!u.active ? '<span class="status-tag off">Deactivated</span>' : u.has_password ? '<span class="status-tag on">Active</span>' : u.invite_pending ? '<span class="status-tag wait">Invite sent</span>' : '<span class="status-tag wait">Needs invite</span>');
    $('#view').innerHTML = `
      <div class="stat-row">${people.map((u) => { const s = stats(u.id); return `<section class="card bde"><div class="bde-top">${avatar(u.id, u.name)}<div><b>${esc(u.name)}</b><small>${s.total} leads${periodOn() ? ' · ' + esc(periodLabel()) : ''}</small></div></div>
        <div class="minis"><div><b>${s.today}</b><span>Worked today</span></div><div class="${s.over ? 'red' : ''}"><b>${s.over}</b><span>Overdue</span></div><div><b>${s.fresh}</b><span>Not contacted</span></div><div class="green"><b>${s.warm}</b><span>Warm</span></div><div><b>${s.meet}</b><span>Meetings</span></div><div class="green"><b>${s.won}</b><span>Enrolled</span></div></div>${speedLine(s)}</section>`; }).join('') || '<section class="card"><div class="empty"><b>No BDEs yet</b>Add your team below.</div></section>'}</div>
      <section class="card"><div class="card-head"><div><h3>Team members</h3><p>Any admin can add BDEs and admins. Only the super admin can change or deactivate other admins.</p></div></div>
        <form class="form-row" id="add-user"><label class="field">Name<input type="text" name="name" required maxlength="60" placeholder="e.g. Janhavi"></label>
          <label class="field">Email (optional)<input type="email" name="email" maxlength="120" placeholder="name@company.com"></label>
          <label class="field">Role<select name="role"><option value="bde">BDE</option><option value="admin">Admin</option></select></label>
          <button class="btn">${svg('plus')}Add</button></form>
        <div id="invite-box"></div>
        <div class="table-wrap" style="margin-top:14px;max-height:none"><table class="table"><thead><tr><th>Name</th><th>Username</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>
        ${S.users.map((u) => { const can = canManage(u); return `<tr style="cursor:default"><td><span class="who">${avatar(u.id, u.name, 'sm')}<b>${esc(u.name)}</b>${u.super ? '<span class="tag super">Super admin</span>' : ''}</span></td><td class="muted">${esc(u.id)}</td><td>${esc(u.email || '—')}</td>
          <td><select data-role="${esc(u.id)}" style="width:auto;height:32px" ${u.id === S.me.id || u.super || !can ? 'disabled' : ''}><option value="bde" ${u.role === 'bde' ? 'selected' : ''}>BDE</option><option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option></select></td>
          <td>${statusOf(u)}</td><td style="text-align:right">${can ? `<button class="ghost sm" data-invite="${esc(u.id)}">${u.has_password ? 'Reset password link' : 'Invite link'}</button>` : '<span class="muted small">Only the super admin can change this</span>'}
          ${u.id !== S.me.id && can && !u.super ? `<button class="ghost sm ${u.active ? 'danger' : ''}" data-active="${esc(u.id)}" data-on="${u.active ? 0 : 1}">${u.active ? 'Deactivate' : 'Reactivate'}</button>` : ''}</td></tr>`; }).join('')}
        </tbody></table></div></section>
      <section class="card" id="sync-card"><div class="card-head"><div><h3>Google Sheet sync</h3><p>Checking…</p></div></div></section>
      <section class="card"><div class="card-head"><div><h3>Bring in work from the Google Sheet</h3><p>${untracked ? `${untracked} lead(s) are not in the CRM yet. Import copies each lead's BDE (Handled by), Status, Sub status and call remarks. BDEs named in the sheet who have no account yet are added automatically; send them their invite link afterwards. After importing, update leads here, not in the sheet.` : 'Every lead from the sheet is already in the CRM. New leads appear automatically.'}</p></div>
        ${untracked ? '<button class="btn green" id="import">Import from sheet</button>' : ''}</div></section>`;
    $('#add-user').onsubmit = async (e) => {
      e.preventDefault(); const data = Object.fromEntries(new FormData(e.target)), btn = $('button', e.target); btn.disabled = true;
      try { const r = await api('POST', '/api/users', data); e.target.reset(); await vTeam(); showInvite(r.user.name, r.invite_url); } catch (err) { fail(err); btn.disabled = false; }
    };
    $$('[data-invite]').forEach((b) => b.onclick = async () => { try { const r = await api('POST', `/api/users/${encodeURIComponent(b.dataset.invite)}/invite`); const u = S.users.find((x) => x.id === b.dataset.invite); await vTeam(); showInvite(u?.name, r.invite_url); } catch (e) { fail(e); } });
    $$('[data-active]').forEach((b) => b.onclick = () => confirmBox(b.dataset.on === '1' ? 'Give this person access again?' : 'Deactivate this person? They are signed out at once and can no longer open the CRM. Their leads stay assigned to them until you reassign them.', async () => { await api('PATCH', `/api/users/${encodeURIComponent(b.dataset.active)}`, { active: b.dataset.on === '1' }); toast('Saved'); await vTeam(); }));
    $$('[data-role]').forEach((s) => s.onchange = async () => { try { await api('PATCH', `/api/users/${encodeURIComponent(s.dataset.role)}`, { role: s.value }); toast('Role updated'); await vTeam(); } catch (e) { fail(e); } });
    renderSyncCard();
    const imp = $('#import');
    if (imp) imp.onclick = runImport;
  }
  async function renderSyncCard(run = false) {
    const card = $('#sync-card'); if (!card) return;
    let s;
    try { s = await api(run ? 'POST' : 'GET', '/api/sync'); } catch (e) { card.innerHTML = `<div class="card-head"><div><h3>Google Sheet sync</h3><p class="err">${esc(e.message)}</p></div></div>`; return; }
    const line = (good, text) => `<li class="${good ? 'ok' : 'warn'}"><span>${good ? '✓' : '!'}</span>${text}</li>`;
    card.innerHTML = `<div class="card-head"><div><h3>Google Sheet sync</h3><p>Edits made in the sheet (Handled by, Status, Sub status, Call Remarks) come into the CRM within about a minute. CRM updates are written back to the sheet when the sheet connection is set up.</p></div><button class="ghost" id="sync-now">Sync now</button></div>
      <ul class="sync-list">
        ${line(!!s.last_sync_at, s.last_sync_at ? `Sheet → CRM: last checked ${esc(rel(s.last_sync_at))}` : 'Sheet → CRM: not checked yet on this server')}
        ${(s.source_errors || []).map((m) => line(false, esc(m))).join('')}
        ${line(s.write_configured, s.write_configured ? 'CRM → Sheet: connected' : 'CRM → Sheet: not set up yet (add SHEET_WRITE_URL and SHEET_WRITE_SECRET in Netlify; steps in the README)')}
        ${s.queued ? line(false, `${s.queued} lead update(s) waiting to be copied to the sheet; retried automatically`) : ''}
        ${s.error ? line(false, `Last problem: ${esc(s.error)}`) : ''}
      </ul>`;
    $('#sync-now').onclick = async () => { $('#sync-now').disabled = true; await renderSyncCard(true); await loadLeads({ fresh: true }); toast('Synced with the Google Sheet'); };
  }
  // Who may manage whom: the super admin can manage everyone; other admins can manage BDEs and themselves.
  const canManage = (u) => u.id === S.me.id || (!u.super && (u.role !== 'admin' || !!S.me.super));
  function showInvite(name, url) {
    const box = $('#invite-box'); if (!box) return;
    box.innerHTML = `<div class="invite"><b>Send this link to ${esc(name || 'them')}</b><code>${esc(url)}</code><button class="ghost sm" id="copy-inv">${svg('copy')}Copy</button><span class="muted small" style="width:100%">It works once and expires in 7 days. They choose their own password with it.</span></div>`;
    $('#copy-inv').onclick = async () => { try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch { toast('Select the link and copy it'); } };
  }

  async function vActivity() {
    setHead('Admin', 'Team activity');
    $('#view').innerHTML = '<section class="card"><div class="empty">Loading…</div></section>';
    let items = [];
    try { items = (await api('GET', '/api/activity?limit=300')).items; } catch (e) { fail(e); }
    if (page() !== 'activity') return;
    const people = [...new Map(items.map((i) => [i.by, i.by_name])).entries()];
    const sel = S.filter.actBy || '';
    const list = items.filter((i) => (!sel || i.by === sel) && inPeriod(dayKey(i.at)) && searchMatch({ name: i.lead_name, owner_name: i.by_name }, S.filter.q));
    const days = new Map(); list.forEach((i) => { const k = dayKey(i.at); if (!days.has(k)) days.set(k, []); days.get(k).push(i); });
    $('#view').innerHTML = `<div class="bar"><select id="act-by" aria-label="Person"><option value="">Everyone</option>${people.map(([id, n]) => `<option value="${esc(id)}" ${sel === id ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select><span class="muted small">${list.length} update(s), newest first</span></div>
      ${[...days].map(([d, xs]) => `<section class="card"><div class="card-head"><h3>${esc(new Date(xs[0].at).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }))}</h3><span class="count">${xs.length}</span></div><ul class="feed">${xs.map((i) => `<li data-id="${esc(i.lead_id)}">${avatar(i.by, i.by_name)}<div><div class="what">${actSentence(i)}</div>${i.note ? `<div class="note">${esc(i.note)}</div>` : ''}</div><time>${esc(new Date(i.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }))}</time></li>`).join('')}</ul></section>`).join('') || '<section class="card"><div class="empty"><b>No activity yet</b>Updates appear here as the team works leads.</div></section>'}`;
    $('#act-by').onchange = (e) => { S.filter.actBy = e.target.value; vActivity(); };
    $$('.feed li').forEach((li) => li.addEventListener('click', () => openLead(li.dataset.id)));
  }
  function actSentence(i) {
    const lead = `<b>${esc(i.lead_name || 'a lead')}</b>`;
    const T = { call: 'called', whatsapp: 'messaged', meeting: 'met', note: 'added a note on' };
    let s = i.type === 'sheet' ? `<b>Google Sheet</b> updated ${lead}` : i.type === 'assign' ? `<b>${esc(i.by_name)}</b> assigned ${lead}` : `<b>${esc(i.by_name)}</b> ${T[i.type] || 'updated'} ${lead}`;
    if (i.outcome) s += `<span class="tag">${esc(i.outcome)}</span>`;
    return s + changesText(i.changes, true);
  }
  function changesText(ch, inline = false) {
    if (!ch) return '';
    const parts = [];
    const name = (id) => (S.users.find((u) => u.id === id)?.name) || id || 'nobody';
    if (ch.owner) parts.push(`owner → <span>${esc(name(ch.owner[1]))}</span>`);
    if (ch.status) parts.push(`status → <span>${esc(ch.status[1] || 'Not updated')}</span>`);
    if (ch.sub_status) parts.push(`stage → <span>${esc(ch.sub_status[1] || 'none')}</span>`);
    if (ch.next_followup) parts.push(ch.next_followup[1] ? `follow-up → <span>${esc(fmtDT(ch.next_followup[1]))}</span>` : 'follow-up cleared');
    if (!parts.length) return '';
    return inline ? ` <span class="muted small">· ${parts.join(' · ')}</span>` : `<div class="t-chg">${parts.join(' · ')}</div>`;
  }

  // ---------- lead drawer ----------
  async function openLead(id) {
    S.drawer = id; S.dirty = false;
    const d = $('#drawer');
    d.innerHTML = '<div class="d-body"><div class="empty">Loading…</div></div>';
    $('#scrim').hidden = false; void d.offsetWidth; d.classList.add('open'); d.setAttribute('aria-hidden', 'false');
    try { const data = await api('GET', `/api/leads/${encodeURIComponent(id)}`); if (S.drawer === id) renderLead(data); }
    catch (e) { fail(e); if (S.drawer === id) closeDrawer(true); }
  }
  function closeDrawer(force = false) {
    if (!force && S.dirty && !confirm('Discard what you typed?')) return;
    S.drawer = null; S.dirty = false;
    $('#drawer').classList.remove('open'); $('#drawer').setAttribute('aria-hidden', 'true'); $('#scrim').hidden = true;
  }
  const toLocalInput = (iso) => { if (!iso) return ''; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  function renderLead({ lead: l, activities }) {
    const o = S.opt, tel = (l.phone || '').replace(/[^\d+]/g, ''), wa = tel.replace(/^\+/, '');
    const fact = (k, v) => `<div><dt>${k}</dt><dd title="${esc(v)}">${esc(v || '—')}</dd></div>`;
    $('#drawer').innerHTML = `
      <div class="d-head">${avatar(l.id, l.name)}<div style="flex:1;min-width:0"><h2 id="d-name">${esc(l.name || '(no name)')}</h2>
        <div class="sub">${pill(l.status)}<span>${esc(l.sub_status || 'No stage')}</span>${l.no ? `<span>· Lead #${l.no}</span>` : ''}<span>· ${l.created ? 'Came in ' + esc(fmtDT(l.created)) : ''}</span></div></div>
        <button class="icon-btn" id="d-close" aria-label="Close">${svg('close')}</button></div>
      <div class="d-body">
        ${l.sheet_pending ? '<p class="sync-note">Waiting to copy this lead\'s latest update to the Google Sheet. It is retried automatically.</p>' : ''}
        <div class="contact">${tel ? `<a class="btn" href="tel:${esc(tel)}">${svg('phone')}Call ${esc(l.phone)}</a><a class="ghost" href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener">${svg('chat')}WhatsApp</a>` : '<span class="muted">No phone number</span>'}
          <span style="margin-left:auto">${dueBadge(l)}</span></div>
        <dl class="facts">${fact('Source', l.source)}${l.email ? fact('Email', l.email) : ''}${fact('City', l.city)}${fact('Qualification', l.qualification)}${fact(l.platform === 'Website' ? 'Study mode' : 'Offline in Nashik?', l.offline)}${fact(l.platform === 'Website' ? 'Course' : 'Platform', l.platform === 'Website' ? l.campaign : l.platform)}${fact(l.platform === 'Website' ? 'Form' : 'Ad', l.ad)}${/^https?:\/\//.test(l.page_url || '') ? `<div><dt>Landing page</dt><dd title="${esc(l.page_url)}"><a href="${esc(l.page_url)}" target="_blank" rel="noopener">${esc(l.form || l.page_url)}</a></dd></div>` : ''}${fact('Owner', l.owner_name || 'Unassigned')}</dl>
        ${isAdmin() ? `<div class="row2"><label class="field">Assigned BDE<select id="d-owner"><option value="">Unassigned</option>${S.users.filter((u) => u.active && (u.role === 'bde' || u.id === l.owner)).map((u) => `<option value="${esc(u.id)}" ${l.owner === u.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label><div style="display:flex;align-items:flex-end"><button class="ghost" id="d-assign" disabled>Change owner</button></div></div>` : ''}
        <form class="log" id="log">
          <h3>Log activity</h3>
          <div class="seg" id="l-type">${Object.entries(o.types).map(([k, t], i) => `<button type="button" data-v="${k}" aria-pressed="${i === 0}">${t}</button>`).join('')}</div>
          <div class="row2"><label class="field">Outcome<select name="outcome"><option value="">—</option>${o.outcomes.map((x) => `<option>${esc(x)}</option>`).join('')}</select></label>
            <label class="field">Status<select name="status"><option value="">Not updated</option>${o.statuses.map((x) => `<option ${l.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label></div>
          <label class="field">Note<textarea name="note" maxlength="2000" placeholder="What happened? What did they say?"></textarea></label>
          <div class="row2"><label class="field">Stage<select name="sub_status"><option value="">No stage</option>${o.subs.map((x) => `<option ${l.sub_status === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
            <label class="field">Next follow-up<input type="datetime-local" name="next_followup" value="${esc(toLocalInput(l.next_followup))}"></label></div>
          <div class="chips" id="quick">${[['2h', 'In 2 hours'], ['tm10', 'Tomorrow 10 AM'], ['3d', 'In 3 days'], ['1w', 'Next week'], ['clear', 'No follow-up']].map(([k, t]) => `<button type="button" data-q="${k}">${t}</button>`).join('')}</div>
          <p class="err" id="l-err"></p>
          <button class="btn" id="l-save">Save activity</button>
        </form>
        <div><p class="section-title">History (${activities.length})</p>
          ${activities.length ? `<ol class="timeline">${activities.map((a) => `<li style="--c:${TYPE_C[a.type] || '#94a3b8'}"><span class="dot"></span><div class="t-head"><b>${esc(a.type === 'import' ? 'From the Google Sheet' : a.type === 'sheet' ? 'Updated in the Google Sheet' : a.type === 'assign' ? `${a.by_name} assigned the lead` : `${({ call: 'Call', whatsapp: 'WhatsApp', meeting: 'Meeting', note: 'Note' })[a.type] || a.type} · ${a.by_name}`)}${a.outcome ? ` <span class="tag">${esc(a.outcome)}</span>` : ''}</b><time title="${esc(new Date(a.at).toLocaleString('en-IN'))}">${esc(fmtDT(a.at))}</time></div>${a.note ? `<div class="t-note">${esc(a.note)}</div>` : ''}${changesText(a.changes)}</li>`).join('')}</ol>` : '<p class="muted small">Nothing logged yet. Log the first call above.</p>'}</div>
      </div>`;
    const form = $('#log'); let type = 'call', touchedStage = false;
    $('#d-close').onclick = () => closeDrawer();
    $$('#l-type button').forEach((b) => b.onclick = () => { type = b.dataset.v; $$('#l-type button').forEach((x) => x.setAttribute('aria-pressed', x === b)); });
    form.addEventListener('input', (e) => { S.dirty = true; if (e.target.name === 'sub_status') touchedStage = true; });
    form.outcome.onchange = () => {
      const map = { 'Meeting scheduled': 'Meeting Scheduled', 'Meeting done': 'Meeting Done', 'Visited office': 'Meeting Done', Enrolled: 'Enrolled', 'Not interested': 'Not Interested', 'Wrong number': 'Not Interested' };
      const v = form.outcome.value;
      if (!touchedStage && map[v]) form.sub_status.value = map[v];
      if (!touchedStage && ['No answer', 'Busy', 'Call declined'].includes(v) && !form.sub_status.value) form.sub_status.value = 'Attempted';
      if (v === 'Enrolled' && !form.status.value) form.status.value = 'Warm';
      if (v === 'Wrong number') form.status.value = 'Junk';
      if (['No answer', 'Busy', 'Call declined'].includes(v) && !form.next_followup.value) setQuick('2h');
    };
    function setQuick(k) {
      const d = new Date();
      if (k === '2h') d.setHours(d.getHours() + 2, d.getMinutes(), 0, 0);
      else if (k === 'tm10') { d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); }
      else if (k === '3d') { d.setDate(d.getDate() + 3); d.setHours(11, 0, 0, 0); }
      else if (k === '1w') { d.setDate(d.getDate() + 7); d.setHours(11, 0, 0, 0); }
      form.next_followup.value = k === 'clear' ? '' : toLocalInput(d.toISOString()); S.dirty = true;
    }
    $$('#quick button').forEach((b) => b.onclick = () => setQuick(b.dataset.q));
    form.onsubmit = async (e) => {
      e.preventDefault();
      const closing = CLOSED.has(form.sub_status.value) || form.status.value === 'Junk';
      if (!form.next_followup.value && !closing && !form.dataset.ok) { $('#l-err').textContent = 'No follow-up set. Pick one, or press Save again to leave it empty.'; form.dataset.ok = '1'; return; }
      const btn = $('#l-save'); btn.disabled = true; $('#l-err').textContent = '';
      try {
        await api('POST', `/api/leads/${encodeURIComponent(l.id)}/activity`, { type, outcome: form.outcome.value, note: form.note.value, status: form.status.value, sub_status: form.sub_status.value, next_followup: form.next_followup.value ? new Date(form.next_followup.value).toISOString() : '', sha: l.sha });
        S.dirty = false; toast('Saved'); await openLead(l.id); loadLeads({ fresh: true });
      } catch (err) {
        btn.disabled = false;
        if (err.status === 409) { $('#l-err').textContent = 'Someone else just updated this lead. Copy your note, then reopen the lead to see their change.'; }
        else $('#l-err').textContent = err.message;
      }
    };
    const own = $('#d-owner');
    if (own) { own.onchange = () => { $('#d-assign').disabled = own.value === (l.owner || ''); }; $('#d-assign').onclick = async () => { try { await api('POST', '/api/assign', { ids: [l.id], owner: own.value || null }); toast('Owner changed'); await openLead(l.id); loadLeads({ fresh: true }); } catch (e) { fail(e); } }; }
  }

  // ---------- reminders & alerts (in the app only) ----------
  // Follow-up reminders come from the leads themselves; "assigned to you" comes from /api/notifications.
  // Admins also hear about brand-new leads waiting for an owner.
  const N = { assigned: [], seen: 0 };
  const nKey = (k) => `crm-${k}-${S.me?.id}`;
  const seenAt = () => Number(localStorage.getItem(nKey('seen')) || 0);
  async function loadAlerts() {
    if (!S.me) return;
    try { N.assigned = (await api('GET', '/api/notifications')).items; } catch { /* keep the last list */ }
    renderBell(); popAlerts(); dailySummary();
  }
  function alertGroups() {
    const t = now();
    const mine = S.leads;
    const soon = mine.filter((l) => l.next_followup && Date.parse(l.next_followup) >= t && Date.parse(l.next_followup) - t <= 60 * 60000).sort((a, b) => a.next_followup.localeCompare(b.next_followup));
    const over = mine.filter((l) => dueState(l) === 'over').sort((a, b) => a.next_followup.localeCompare(b.next_followup));
    const today = mine.filter((l) => dueState(l) === 'today' && !soon.includes(l));
    const fresh = isAdmin() ? mine.filter((l) => !l.owner && l.created && Date.parse(l.created) > now() - 3 * 864e5).sort((a, b) => b.created.localeCompare(a.created)) : [];
    const waiting = mine.filter((l) => isWaiting(l) && waitMs(l) >= (isAdmin() ? ADMIN_WAIT_MIN : BDE_WAIT_MIN) * 60000).sort((a, b) => clockStart(a) - clockStart(b));
    return { soon, over, today, assigned: N.assigned, fresh, waiting };
  }
  function unseenCount(g) {
    const s = seenAt();
    return g.waiting.length + g.soon.length + g.over.length + g.assigned.filter((x) => Date.parse(x.at) > s).length + g.fresh.filter((l) => Date.parse(l.created) > s).length;
  }
  function renderBell() {
    const g = alertGroups(), n = unseenCount(g), b = $('#bell-n');
    if (!b) return;
    b.hidden = !n; b.textContent = n > 99 ? '99+' : n;
    $('#bell').classList.toggle('ring', !!(g.waiting.length || g.soon.length || g.over.length));
    if (!$('#npanel').hidden) renderPanel();
  }
  function renderPanel() {
    const g = alertGroups(), s = seenAt();
    const item = (cls, title, sub, id, isNew) => `<button class="nitem ${cls}" data-id="${esc(id)}"><span class="ndot"></span><span class="ntext"><b>${title}</b><small>${sub}</small></span>${isNew ? '<span class="nnew">New</span>' : ''}</button>`;
    const sec = (title, items) => (items.length ? `<div class="nsec">${title}</div>${items.join('')}` : '');
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';
    $('#npanel').innerHTML = `<div class="nhead"><b>Reminders</b><a href="#/today" id="n-today">Open Today</a></div><div class="nbody">
      ${sec('Due within the hour', g.soon.map((l) => item('soon', esc(l.name || 'Lead'), `Follow-up ${esc(rel(l.next_followup))} · ${esc(fmtDT(l.next_followup))}`, l.id)))}
      ${sec(`Overdue (${g.over.length})`, g.over.slice(0, 15).map((l) => item('over', esc(l.name || 'Lead'), `Was due ${esc(rel(l.next_followup))}${isAdmin() && l.owner_name ? ' · ' + esc(l.owner_name) : ''}`, l.id)))}
      ${sec(`Later today (${g.today.length})`, g.today.slice(0, 15).map((l) => item('today', esc(l.name || 'Lead'), `At ${esc(new Date(l.next_followup).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }))}`, l.id)))}
      ${sec(isAdmin() ? `No first call after ${ADMIN_WAIT_MIN} min (${g.waiting.length})` : `New leads waiting over ${BDE_WAIT_MIN} min (${g.waiting.length})`, g.waiting.slice(0, 15).map((l) => item('over', esc(l.name || 'Lead'), `Waiting ${esc(fmtDur(waitMs(l)))}${isAdmin() ? ' · ' + esc(l.owner_name || 'Unassigned') : ''}`, l.id)))}
      ${sec('Assigned to you', g.assigned.slice(0, 15).map((x) => item('assigned', esc(x.lead_name || 'Lead'), `${esc(x.by_name)} assigned it to you · ${esc(rel(x.at))}`, x.lead_id, Date.parse(x.at) > s)))}
      ${sec('New leads waiting for an owner', g.fresh.slice(0, 15).map((l) => item('fresh', esc(l.name || 'Lead'), `${esc(l.city)} · came in ${esc(rel(l.created))}`, l.id, Date.parse(l.created) > s)))}
      ${!g.waiting.length && !g.soon.length && !g.over.length && !g.today.length && !g.assigned.length && !g.fresh.length ? '<div class="empty"><b>All clear</b>No reminders right now.</div>' : ''}
    </div>
    <div class="nfoot">${perm === 'default' ? '<button class="btn wide" id="n-perm">Turn on pop-up alerts</button><small>Get a pop-up 10 minutes before each follow-up and when a lead is assigned to you, while the CRM is open.</small>'
      : perm === 'granted' ? '<small>Pop-up alerts are on while the CRM is open.</small>' : perm === 'denied' ? '<small>Pop-up alerts are blocked in this browser\'s site settings.</small>' : ''}</div>`;
    $$('#npanel .nitem').forEach((b) => b.onclick = () => { closePanel(); openLead(b.dataset.id); });
    $('#n-today').onclick = () => closePanel();
    const pb = $('#n-perm');
    if (pb) pb.onclick = async () => { try { await Notification.requestPermission(); } catch { /* ignore */ } renderPanel(); if (Notification.permission === 'granted') toast('Pop-up alerts are on'); };
  }
  function openPanel() { $('#npanel').hidden = false; renderPanel(); localStorage.setItem(nKey('seen'), String(now())); setTimeout(renderBell, 50); }
  function closePanel() { $('#npanel').hidden = true; renderBell(); }

  // pop-up alerts (only while the app is open, in any tab or as the installed app)
  async function notify(title, body, url, tag) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const opts = { body, tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url } };
    try { const reg = await navigator.serviceWorker?.getRegistration(); if (reg) { await reg.showNotification(title, opts); return; } } catch { /* fall back */ }
    try { const n = new Notification(title, opts); n.onclick = () => { window.focus(); location.hash = url.replace(/^\/?/, '').replace(/^#?/, '#'); }; } catch { /* ignore */ }
  }
  function popAlerts() {
    const done = new Set(JSON.parse(localStorage.getItem(nKey('popped')) || '[]'));
    const mark = (k) => { done.add(k); };
    const t = now();
    for (const l of S.leads) {
      if (!l.next_followup) continue;
      const due = Date.parse(l.next_followup), k = `f:${l.id}:${l.next_followup}`;
      if (due - t <= 10 * 60000 && due - t > -5 * 60000 && !done.has(k)) { mark(k); notify(`Follow-up ${due > t ? 'in ' + Math.max(1, Math.round((due - t) / 60000)) + ' min' : 'now'}: ${l.name || 'lead'}`, `${l.phone || ''} · ${l.city || ''}${l.sub_status ? ' · ' + l.sub_status : ''}`, `/#/today`, k); }
    }
    const limit = (isAdmin() ? ADMIN_WAIT_MIN : BDE_WAIT_MIN) * 60000;
    for (const l of S.leads) {
      if (!isWaiting(l) || waitMs(l) < limit) continue;
      const k = `w:${l.id}:${l.assigned_at || l.created}`;
      if (!done.has(k)) { mark(k); notify(`No first call yet: ${l.name || 'lead'}`, `Waiting ${fmtDur(waitMs(l))}${isAdmin() ? ' · ' + (l.owner_name || 'Unassigned') : ''} · ${l.phone || ''}`, '/#/today', k); }
    }
    for (const x of N.assigned) {
      const k = `a:${x.id}`;
      if (!done.has(k) && Date.parse(x.at) > t - 15 * 60000) { mark(k); notify(`New lead assigned to you: ${x.lead_name || 'lead'}`, `Assigned by ${x.by_name}`, '/#/today', k); }
      else done.add(k);
    }
    localStorage.setItem(nKey('popped'), JSON.stringify([...done].slice(-400)));
  }
  // "Your day" summary: once per day, on the first open
  function dailySummary() {
    const k = nKey('daily'), today = dayKey(now());
    if (localStorage.getItem(k) === today || !S.leads.length || !$('#modal').hidden) return;
    localStorage.setItem(k, today);
    const g = alertGroups(), fresh = S.leads.filter(isNew).length, newAssigned = N.assigned.filter((x) => dayKey(x.at) === today || Date.parse(x.at) > seenAt()).length;
    const first = (S.me.name || '').split(' ')[0];
    const row = (n, label, cls) => `<div class="sum ${cls}"><b>${n}</b><span>${label}</span></div>`;
    $('#modal-card').innerHTML = `<h3>Your day, ${esc(first)}</h3><p class="muted small" style="margin:0">${esc(new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
      <div class="sums">${row(g.over.length, 'Overdue follow-ups', 'red')}${row(g.today.length + g.soon.length, 'Follow-ups today', 'amber')}${row(fresh, 'New leads to call', 'blue')}${isAdmin() ? row(S.leads.filter((l) => !l.owner).length, 'Waiting for an owner', 'grey') : row(newAssigned, 'Newly assigned to you', 'green')}</div>
      <div class="actions"><button class="ghost" id="m-no">Later</button><button class="btn" id="m-yes">Start with follow-ups</button></div>`;
    $('#modal').hidden = false;
    $('#m-no').onclick = () => { $('#modal').hidden = true; };
    $('#m-yes').onclick = () => { $('#modal').hidden = true; location.hash = '#/today'; };
  }

  // ---------- install as an app ----------
  let installPrompt = null;
  const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const canInstall = () => !isStandalone() && (!!installPrompt || isIOS());
  function updateInstall() {
    const item = $('#install-item'); if (item) item.hidden = !canInstall();
    const ban = $('#install-banner'); if (ban && !canInstall()) ban.remove();
  }
  function installBanner() {
    if (!canInstall() || localStorage.getItem('crm-install-dismissed')) return '';
    return `<section class="card install-banner" id="install-banner"><img src="icons/icon-192.png" alt="" width="44" height="44"><div><b>Install Scope CRM on this ${isIOS() ? 'iPhone' : 'device'}</b><span>Opens full screen from your home screen, like an app.</span></div><button class="btn" id="ib-go">Install</button><button class="icon-btn" id="ib-x" aria-label="Dismiss">${svg('close')}</button></section>`;
  }
  function wireInstallBanner() {
    const go = $('#ib-go'), x = $('#ib-x');
    if (go) go.onclick = install;
    if (x) x.onclick = () => { localStorage.setItem('crm-install-dismissed', '1'); $('#install-banner')?.remove(); };
  }
  async function install() {
    if (installPrompt) { installPrompt.prompt(); try { await installPrompt.userChoice; } catch { /* ignore */ } installPrompt = null; updateInstall(); return; }
    if (isIOS()) {
      const m = $('#modal');
      $('#modal-card').innerHTML = `<h3>Add Scope CRM to your Home Screen</h3>
        <ol class="steps"><li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button <span class="share-ic" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8"/></svg></span> at the bottom.</li><li>Scroll down and tap <b>Add to Home Screen</b>.</li><li>Tap <b>Add</b>. Open Scope CRM from its new icon.</li></ol>
        <div class="actions"><button class="btn" id="m-no">Got it</button></div>`;
      m.hidden = false; $('#m-no').onclick = () => { m.hidden = true; };
    }
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; updateInstall(); if (S.me && page() === 'today' && !$('#install-banner')) render(); });
  window.addEventListener('appinstalled', () => { installPrompt = null; updateInstall(); toast('Scope CRM is installed. Open it from your home screen.'); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));

  // ---------- small dialogs ----------
  function confirmBox(text, action) {
    const m = $('#modal');
    $('#modal-card').innerHTML = `<h3>Are you sure?</h3><p>${esc(text)}</p><p class="err" id="m-err"></p><div class="actions"><button class="ghost" id="m-no">Cancel</button><button class="btn" id="m-yes">Yes, continue</button></div>`;
    m.hidden = false;
    $('#m-no').onclick = () => { m.hidden = true; };
    $('#m-yes').onclick = async () => { const b = $('#m-yes'); b.disabled = true; try { await action(); m.hidden = true; } catch (e) { $('#m-err').textContent = e.message; b.disabled = false; } };
  }
  function passwordBox() {
    const m = $('#modal');
    $('#modal-card').innerHTML = `<h3>Change password</h3><form id="pw" style="display:flex;flex-direction:column;gap:10px"><label class="field">Current password<input type="password" name="current" autocomplete="current-password" required></label><label class="field">New password (8+ characters)<input type="password" name="password" autocomplete="new-password" minlength="8" required></label><p class="err" id="m-err"></p><div class="actions"><button type="button" class="ghost" id="m-no">Cancel</button><button class="btn">Change password</button></div></form>`;
    m.hidden = false; $('#m-no').onclick = () => { m.hidden = true; };
    $('#pw').onsubmit = async (e) => { e.preventDefault(); try { await api('POST', '/api/me/password', Object.fromEntries(new FormData(e.target))); m.hidden = true; toast('Password changed'); } catch (err) { $('#m-err').textContent = err.message; } };
  }

  // ---------- boot ----------
  async function boot() {
    const inv = location.hash.match(/^#\/invite\/([\w-]+)/);
    if (inv) {
      try { const r = await api('GET', `/api/invite/${inv[1]}`); showAuth('invite', '', { ...r, token: inv[1] }); } catch (e) { showAuth('bad', e.message); }
      return;
    }
    try { const r = await api('GET', '/api/me'); S.me = r.user; S.opt = r.options; }
    catch (e) {
      if (!e.silent) { showAuth('login', e.message); return; }
      try { const s = await api('GET', '/api/setup'); if (s.needed) showAuth('setup', s.configured ? '' : 'Add SETUP_CODE in Netlify first.'); } catch { /* stay on login */ }
      return;
    }
    $('#auth').hidden = true; $('#app').hidden = false;
    updateInstall();
    $('#act-item').hidden = !isAdmin();
    $('#me-name').textContent = S.me.name; $('#me-role').textContent = S.me.super ? 'Super admin' : S.me.role === 'admin' ? 'Admin' : 'BDE';
    $('#me-avatar').textContent = initials(S.me.name); $('#me-avatar').style.setProperty('--c', colorFor(S.me.id));
    if (!/^#\/[a-z]+/.test(location.hash) || location.hash.startsWith('#/invite')) location.hash = '#/today';
    await Promise.all([loadUsers(), loadLeads()]);
  }

  function init() {
    const t = localStorage.getItem('scope-crm-theme'); if (t) document.documentElement.dataset.theme = t;
    window.addEventListener('hashchange', () => { if (location.hash.startsWith('#/invite')) { boot(); return; } if (S.me) { S.selected.clear(); render(); } });
    $('#refresh').onclick = () => loadLeads({ fresh: true, quiet: false });
    $('#scrim').onclick = () => closeDrawer();
    const setPeriod = (p) => { S.period = { ...S.period, ...p }; S.selected.clear(); render(); };
    $('#p-year').onchange = (e) => setPeriod({ year: e.target.value, month: '', day: '' });
    $('#p-month').onchange = (e) => setPeriod({ month: e.target.value, day: '' });
    $('#p-day').onchange = (e) => { const d = e.target.value; setPeriod(d ? { day: d, year: d.slice(0, 4), month: d.slice(5, 7) } : { day: '' }); };
    $('#p-clear').onclick = () => setPeriod({ year: '', month: '', day: '' });
    $('#q').addEventListener('input', (e) => { S.filter.q = e.target.value.trim().toLowerCase(); render(); });
    $('#bell').onclick = (e) => { e.stopPropagation(); $('#menu').hidden = true; $('#npanel').hidden ? openPanel() : closePanel(); };
    $('#npanel').onclick = (e) => e.stopPropagation();
    document.addEventListener('click', () => { if (!$('#npanel').hidden) closePanel(); });
    setInterval(() => { if (S.me) { renderBell(); popAlerts(); } }, 30000);
    $('#menu-btn').onclick = (e) => { e.stopPropagation(); $('#menu').hidden = !$('#menu').hidden; };
    document.addEventListener('click', () => { $('#menu').hidden = true; });
    $('#menu').onclick = async (e) => {
      const act = e.target.closest('button')?.dataset.act; if (!act) return;
      if (act === 'install') install();
      if (act === 'activity') location.hash = '#/activity';
      if (act === 'theme') { const n = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = n; localStorage.setItem('scope-crm-theme', n); }
      if (act === 'password') passwordBox();
      if (act === 'logout') { await api('POST', '/api/logout').catch(() => {}); S.me = null; S.leads = []; location.hash = '#/'; showAuth('login'); }
    };
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { if (!$('#npanel').hidden) closePanel(); else if (!$('#modal').hidden) $('#modal').hidden = true; else if (S.drawer) closeDrawer(); }
      if (e.key === '/' && !e.target.closest('input, textarea, select') && S.me) { e.preventDefault(); $('#q').focus(); }
    });
    window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
    setInterval(() => { if (S.me && document.visibilityState === 'visible' && !S.dirty) loadLeads(); }, POLL_MS);
    setInterval(tickSynced, 10000);
    document.addEventListener('visibilitychange', () => { if (S.me && document.visibilityState === 'visible' && now() - S.synced > 30000 && !S.dirty) loadLeads(); });
    boot();
  }
  init();
})();
