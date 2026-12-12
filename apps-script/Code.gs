/**
 * Scope CRM -> Google Sheet bridge.
 *
 * Paste this into the lead sheet: Extensions > Apps Script, replace everything in Code.gs, save.
 * Project Settings > Script properties > add CRM_SECRET = the same value as SHEET_WRITE_SECRET in Netlify.
 * Deploy > New deployment > Web app: Execute as "Me", Who has access "Anyone". Copy the Web app URL
 * into Netlify as SHEET_WRITE_URL.
 *
 * The CRM sends: { secret, gid, updates: [{ id, owner, status, sub_status, remark }] }
 * For each lead (matched on the "id" column) it sets "Handled by", "Status" and "Sub status",
 * and puts the remark in the first empty "Call Remark" column (or adds it to the last one).
 * It only ever changes those columns, and only on rows whose id it was given.
 */
function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var secret = PropertiesService.getScriptProperties().getProperty('CRM_SECRET');
    if (!secret || body.secret !== secret) return reply_({ error: 'unauthorized' });

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = null;
    if (body.gid) ss.getSheets().forEach(function (s) { if (String(s.getSheetId()) === String(body.gid)) sheet = s; });
    if (!sheet) sheet = ss.getSheetByName('Sheet2');
    if (!sheet) return reply_({ error: 'lead tab not found' });

    var values = sheet.getDataRange().getValues();
    var header = values[0].map(function (h) { return String(h).trim(); });
    var col = function (name) { return header.indexOf(name); };
    var idCol = col('id'), ownerCol = col('Handled by'), statusCol = col('Status'), subCol = col('Sub status');
    var remarkCols = [];
    header.forEach(function (h, i) { if (h.indexOf('Call Remark') === 0) remarkCols.push(i); });
    if (idCol < 0) return reply_({ error: 'no "id" column' });

    var rowOf = {};
    for (var r = 1; r < values.length; r++) rowOf[String(values[r][idCol]).trim()] = r;

    var results = [];
    (body.updates || []).forEach(function (u) {
      var r = rowOf[String(u.id)];
      if (r === undefined) { results.push({ id: u.id, error: 'not found' }); return; }
      var row = values[r];
      var set = function (c, v) { if (c < 0) return; sheet.getRange(r + 1, c + 1).setValue(v); row[c] = v; };
      if ('owner' in u) set(ownerCol, u.owner || '');
      if ('status' in u) set(statusCol, u.status || '');
      if ('sub_status' in u) set(subCol, u.sub_status || '');
      if (u.remark && remarkCols.length) {
        var empty = remarkCols.filter(function (c) { return String(row[c]).trim() === ''; })[0];
        if (empty !== undefined) set(empty, u.remark);
        else { var last = remarkCols[remarkCols.length - 1]; set(last, String(row[last]).trim() + '\n' + u.remark); }
      }
      results.push({
        id: u.id,
        owner: ownerCol >= 0 ? String(row[ownerCol]) : '',
        status: statusCol >= 0 ? String(row[statusCol]) : '',
        sub_status: subCol >= 0 ? String(row[subCol]) : '',
        remarks: remarkCols.map(function (c) { return String(row[c]).trim(); }).filter(function (x) { return x !== ''; }),
      });
    });
    SpreadsheetApp.flush();
    return reply_({ ok: true, results: results });
  } catch (err) {
    return reply_({ error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
