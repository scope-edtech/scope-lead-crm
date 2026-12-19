// Two-way sync with the Google Sheet.
//
// CRM -> Sheet: each save calls a small Google Apps Script web app attached to the sheet
//   (apps-script/Code.gs). It writes "Handled by", "Status", "Sub status" and adds the note to the
//   next empty "Call Remark" column, then returns the row as it now stands.
//   Env: SHEET_WRITE_URL (the web app /exec URL) and SHEET_WRITE_SECRET (same value as the
//   script property CRM_SECRET). Without them, nothing is written to the sheet.
//
// Sheet -> CRM: every lead file remembers the row as last seen ("sheet_seen"). When the sheet's
//   values differ from that, someone edited the sheet, and the CRM applies the change. Rows the CRM
//   wrote itself are stored as seen, so they never come back as edits.

const norm = (s) => String(s ?? '').trim();
export const subNorm = (s) => norm(s).replace('Intrested', 'Interested');

export function snapshotFromSheet(sheet = {}) {
  return { owner: norm(sheet.owner), status: norm(sheet.status), sub_status: subNorm(sheet.sub_status), remarks: (sheet.remarks || []).map(norm).filter(Boolean) };
}
export const sameSnap = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const writeConfigured = () => !!(process.env.SHEET_WRITE_URL && process.env.SHEET_WRITE_SECRET);

/**
 * Write rows to the sheet. updates: [{ id, owner, status, sub_status, remark? }]
 * Returns Map(id -> snapshot of the row after writing). Throws if the sheet could not be written.
 */
export async function writeRows(updates) {
  if (!writeConfigured() || !updates.length) return new Map();
  const res = await fetch(process.env.SHEET_WRITE_URL, {
    method: 'POST',
    headers: { 'content-type': 'text/plain;charset=utf-8' }, // plain text: avoids a CORS preflight that Apps Script cannot answer
    body: JSON.stringify({ secret: process.env.SHEET_WRITE_SECRET, gid: process.env.SHEET_GID || '', tab: process.env.SHEET_WRITE_TAB || 'Sheet2', updates }),
    redirect: 'follow',
    signal: AbortSignal.timeout(7000),
  });
  const text = await res.text();
  let j;
  try { j = JSON.parse(text); } catch { throw new Error(`The sheet bridge gave an unexpected answer (HTTP ${res.status}). Check the Apps Script deployment.`); }
  if (!res.ok || j.error) throw new Error(`Sheet bridge: ${j.error || 'HTTP ' + res.status}`);
  const out = new Map();
  for (const r of j.results || []) if (!r.error) out.set(String(r.id), snapshotFromSheet({ owner: r.owner, status: r.status, sub_status: r.sub_status, remarks: r.remarks }));
  return out;
}

/** The note as it appears in a Call Remark cell, in the team's usual style: "Outcome - note - 12 Dec (Janhavi)". */
export function remarkText({ outcome, note, at, byName }) {
  const date = new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  const body = [outcome, note].map(norm).filter(Boolean).join(' - ');
  return body ? `${body} - ${date}${byName ? ` (${byName})` : ''}` : '';
}
