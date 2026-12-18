// New leads come from the Meta lead-form Google Sheet (Sheet 2). The CRM only reads it.
//   SHEET_ID   id in the sheet URL          SHEET_GID  tab id of Sheet 2
// The sheet must be shared as "Anyone with the link can view".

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

/** Rows of the sheet as lead "base" records, oldest first. */
export function sheetLeads(csv) {
  const table = parseCsv(csv);
  const header = (table.shift() || []).map((h) => h.trim());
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
      platform: PLATFORM[get(cells, 'platform')] || get(cells, 'platform') || 'Unknown',
      campaign: get(cells, 'campaign_name'), adset: get(cells, 'adset_name'), ad: get(cells, 'ad_name').replace(/\s+/g, ' '), form: get(cells, 'form_name'),
      // what the team had typed in the sheet before the CRM (used once, by Import)
      sheet: { owner: get(cells, 'Handled by'), status: get(cells, 'Status'), sub_status: get(cells, 'Sub status').replace('Intrested', 'Interested'), remarks: remarkIdx.map((i) => (cells[i] || '').trim()).filter(Boolean) },
    });
  }
  return out.sort((a, b) => a.created.localeCompare(b.created));
}

let cache = { at: 0, rows: null };
/** Sheet rows, re-read at most every 30 seconds per server instance. */
export async function readSheet({ fresh = false } = {}) {
  if (!fresh && cache.rows && Date.now() - cache.at < 30000) return cache.rows;
  const id = process.env.SHEET_ID, gid = process.env.SHEET_GID || '0';
  if (!id && !process.env.SHEET_CSV_URL) throw Object.assign(new Error('SHEET_ID is not set in Netlify.'), { status: 503 });
  const src = process.env.SHEET_CSV_URL || `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/${process.env.SHEET_GVIZ ? 'gviz/tq?tqx=out:csv&' : 'export?format=csv&'}gid=${encodeURIComponent(gid)}`; // SHEET_GVIZ: browser build (this endpoint allows cross-origin reads) // SHEET_CSV_URL: tests only
  const res = await fetch(src, { redirect: 'follow', signal: AbortSignal.timeout(9000) });
  if (!res.ok || !(res.headers.get('content-type') || '').includes('text/csv')) {
    if (cache.rows) return cache.rows; // keep working on the last good copy
    throw Object.assign(new Error(`The lead sheet could not be read (HTTP ${res.status}). Is it shared as "Anyone with the link"?`), { status: 502 });
  }
  cache = { at: Date.now(), rows: sheetLeads(await res.text()) };
  return cache.rows;
}
