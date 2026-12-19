// New leads come from Google Sheets. The CRM only reads them (write-back is in sheetsync.mjs).
//   SHEET_SOURCES  JSON list of tabs to read: [{ "id": "<sheet id>", "tab": "<tab name>" } or { "id", "gid" }, ...]
//                  A tab can be a Meta lead-form export (id, created_time, full_name, phone_number, ...)
//                  or the website landing-page form (Timestamp (IST), Course, Name, Mobile, Email, ...).
//   SHEET_ID / SHEET_GID  the older single-tab setting, used when SHEET_SOURCES is not set.
// Every sheet must be shared as "Anyone with the link can view".

const QUAL = {
  'be_/_btech_–_cs_/_it': 'BE/BTech – CS/IT',
  'bca_/_mca_/_bsc_it': 'BCA/MCA/BSc IT',
  'be_/_btech_–_other_branch': 'BE/BTech – Other branch',
  'final-year_engineering_student': 'Final-year engineering',
  'other_': 'Other',
};
const OFFLINE = { yes: 'Yes', need_more_details: 'Needs more details' };
const PLATFORM = { ig: 'Instagram', fb: 'Facebook' };

export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function city(raw) {
  const c = (raw || '').trim(), low = c.toLowerCase();
  if (low.startsWith('nashik') || low === 'nasik') return 'Nashik';
  if (low === 'aurangabad' || low === 'chhatrapati sambhajinagar') return 'Chh. Sambhajinagar';
  if (low === 'shindkheda' || low === 'sindkheda') return 'Shindkheda';
  if (low.includes('haveri')) return 'Haveri';
  return c ? c.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase()) : 'Unknown';
}
const ist = (ms) => {
  const d = new Date(ms + 330 * 60000), p = (n) => String(n).padStart(2, '0');
  return { date: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`, time: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`, hour: d.getUTCHours() };
};

/** Rows of one tab as lead "base" records, oldest first. Works out the tab's format from its header row. */
export function sheetLeads(csv, src = {}) {
  const table = parseCsv(csv);
  const header = (table.shift() || []).map((h) => h.trim());
  if (!header.includes('created_time') && header.some((h) => /^timestamp/i.test(h))) return webLeads(header, table, src);
  const col = (n) => header.indexOf(n);
  const get = (cells, n) => { const i = col(n); return i >= 0 ? (cells[i] || '').trim() : ''; };
  const remarkIdx = header.map((h, i) => (h.startsWith('Call Remark') ? i : -1)).filter((i) => i >= 0);
  const out = [];
  for (const cells of table) {
    const ts = Date.parse(get(cells, 'created_time'));
    if (Number.isNaN(ts)) continue;
    const phone = get(cells, 'phone_number').replace(/^p:/, '');
    const id = get(cells, 'id') || `x:${ts}:${phone}`;
    out.push({
      id, created: new Date(ts).toISOString(), ...ist(ts),
      name: get(cells, 'full_name'), phone, city: city(get(cells, 'city')),
      qualification: QUAL[get(cells, 'what_is_your_educational_qualification?')] || get(cells, 'what_is_your_educational_qualification?') || 'Unknown',
      offline: OFFLINE[get(cells, 'can_you_attend_offline_training_in_nashik?')] || get(cells, 'can_you_attend_offline_training_in_nashik?') || 'Unknown',
      platform: PLATFORM[get(cells, 'platform')] || get(cells, 'platform') || 'Unknown', email: get(cells, 'email'), source: src.label || 'Meta lead form',
      campaign: get(cells, 'campaign_name'), adset: get(cells, 'adset_name'), ad: get(cells, 'ad_name').replace(/\s+/g, ' '), form: get(cells, 'form_name'),
      // what the team had typed in the sheet before the CRM (used once, by Import)
      ...(header.includes('Handled by') ? { sheet: { owner: get(cells, 'Handled by'), status: get(cells, 'Status'), sub_status: get(cells, 'Sub status').replace('Intrested', 'Interested'), remarks: remarkIdx.map((i) => (cells[i] || '').trim()).filter(Boolean) } } : {}),
    });
  }
  return out.sort((a, b) => a.created.localeCompare(b.created));
}

// Website landing-page form: Timestamp (IST), Course, Name, Mobile, Email, Qualification, Study mode, Form placement, Page URL
function istTime(raw) {
  const v = (raw || '').trim();
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  let y, mo, d, h, mi, se;
  if (m) [, y, mo, d, h, mi, se] = m;
  else if ((m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?/))) [, mo, d, y, h, mi, se] = m; // gviz writes dates as M/D/YYYY
  else return NaN;
  return Date.UTC(+y, +mo - 1, +d, +h, +mi, +(se || 0)) - 330 * 60000;
}
function webLeads(header, table, src) {
  const col = (re) => header.findIndex((h) => re.test(h));
  const c = { ts: col(/^timestamp/i), course: col(/^course/i), name: col(/^name/i), phone: col(/^(mobile|phone)/i), email: col(/^email/i), qual: col(/^qualification/i), mode: col(/^study mode/i), place: col(/^form placement/i), url: col(/^page url/i) };
  const get = (cells, k) => (c[k] >= 0 ? (cells[c[k]] || '').trim() : '');
  const out = [];
  for (const cells of table) {
    const ts = istTime(get(cells, 'ts'));
    if (Number.isNaN(ts)) continue;
    let digits = get(cells, 'phone').replace(/\D/g, '');
    if (digits.length < 7) continue; // test rows such as "Mobile: 0"
    if (digits.length === 10) digits = '91' + digits;
    const phone = '+' + digits;
    let page = get(cells, 'url'); try { const u = new URL(page); page = u.host + u.pathname; } catch { /* keep as typed */ }
    out.push({
      id: `web:${ts}:${digits}`, created: new Date(ts).toISOString(), ...ist(ts),
      name: get(cells, 'name'), phone, email: get(cells, 'email'), city: 'Unknown',
      qualification: get(cells, 'qual') || 'Unknown', offline: get(cells, 'mode') || 'Unknown', platform: 'Website', source: src.label || 'Website form',
      campaign: get(cells, 'course'), adset: '', ad: get(cells, 'place'), form: page, page_url: get(cells, 'url'),
    });
  }
  return out.sort((a, b) => a.created.localeCompare(b.created));
}

/** The tabs to read, from SHEET_SOURCES (or the older SHEET_ID / SHEET_GID). */
export function sheetSources() {
  let list = [];
  try { list = JSON.parse(process.env.SHEET_SOURCES || '[]'); } catch { throw Object.assign(new Error('SHEET_SOURCES is not valid JSON.'), { status: 503 }); }
  list = (Array.isArray(list) ? list : []).filter((s) => s && s.id);
  if (!list.length && process.env.SHEET_ID) list = [{ id: process.env.SHEET_ID, gid: process.env.SHEET_GID || '0' }];
  return list;
}
const srcUrl = (s) => {
  const id = encodeURIComponent(s.id), which = s.tab ? `sheet=${encodeURIComponent(s.tab)}` : `gid=${encodeURIComponent(s.gid || '0')}`;
  // gviz: the browser build (this endpoint allows cross-origin reads). headers=1: only the first row is the header.
  return s.tab || process.env.SHEET_GVIZ ? `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv&headers=1&${which}` : `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&${which}`;
};
const srcKey = (s) => `${s.id}|${s.tab || s.gid || '0'}`;

let cache = { at: 0, rows: null };
const lastGood = new Map(); // per tab, so one unreachable tab does not hide the others' leads
export const sourceErrors = new Map();
async function readSource(s) {
  const key = srcKey(s);
  try {
    const res = await fetch(process.env.SHEET_CSV_URL && !s.tab && !s.gid ? process.env.SHEET_CSV_URL : srcUrl(s), { redirect: 'follow', signal: AbortSignal.timeout(9000) }); // SHEET_CSV_URL: tests only
    if (!res.ok || !(res.headers.get('content-type') || '').includes('text/csv')) throw new Error(`HTTP ${res.status}`);
    const rows = sheetLeads(await res.text(), s);
    lastGood.set(key, rows); sourceErrors.delete(key);
    return rows;
  } catch (e) {
    const msg = `${s.label || s.tab || 'Lead sheet'} could not be read (${e.message}). Is it shared as "Anyone with the link"?`;
    sourceErrors.set(key, msg);
    if (lastGood.has(key)) return lastGood.get(key); // keep working on the last good copy
    return { error: msg };
  }
}

/** Rows of every lead tab, re-read at most every 30 seconds per server instance. A lead id seen twice keeps its first row. */
export async function readSheet({ fresh = false } = {}) {
  if (!fresh && cache.rows && Date.now() - cache.at < 30000) return cache.rows;
  const sources = sheetSources();
  if (!sources.length && !process.env.SHEET_CSV_URL) throw Object.assign(new Error('No lead sheet is set up (SHEET_SOURCES).'), { status: 503 });
  const got = await Promise.all((sources.length ? sources : [{}]).map(readSource));
  if (got.every((g) => g.error)) throw Object.assign(new Error(got[0].error), { status: 502 });
  const seen = new Set(), rows = [];
  for (const g of got) if (!g.error) for (const r of g) if (!seen.has(r.id)) { seen.add(r.id); rows.push(r); }
  rows.sort((a, b) => a.created.localeCompare(b.created));
  cache = { at: Date.now(), rows };
  return rows;
}
