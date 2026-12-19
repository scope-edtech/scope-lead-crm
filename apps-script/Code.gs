/**
 * Scope CRM -> Google Sheet bridge.
 *
 * Paste this into the lead sheet: Extensions > Apps Script, replace everything in Code.gs, save.
 * Project Settings > Script properties > add CRM_SECRET = the same value as SHEET_WRITE_SECRET in Netlify.
 * Deploy > New deployment > Web app: Execute as "Me", Who has access "Anyone". Copy the Web app URL
 * into Netlify as SHEET_WRITE_URL.
 *
 * The CRM sends: { secret, gid, tab, updates: [{ id, owner, status, sub_status, remark }] }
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
    if (!sheet && body.tab) sheet = ss.getSheetByName(String(body.tab));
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

/**
 * ONE-TIME TIDY-UP of the lead tab. In the Apps Script editor choose "setupSheet" in the function
 * list at the top and click Run. Safe to run again.
 *  1. Renames the second "Call Remark 2" column to "Call Remark 3".
 *  2. Fixes existing values so every row fits the dropdowns
 *     ("Not Intrested" -> "Not Interested", "snehal" -> "Snehal", stray spaces).
 *  3. Adds dropdowns to "Status", "Sub status" and "Handled by" from row 2 to the bottom.
 *     Status and Sub status accept only the list. Handled by shows the list but only warns on other
 *     names, so a new BDE can be typed before you add them to BDE_LIST.
 * Edit the lists below when you add a BDE or a stage, then run setupSheet again.
 */
var STATUS_LIST = ['Warm', 'Cold', 'Junk'];
var SUB_STATUS_LIST = ['Attempted', 'Call Back', 'Interested', 'Meeting Scheduled', 'Meeting Done', 'Enrolled', 'Not Interested'];
var BDE_LIST = ['Janhavi', 'Snehal'];
var LEAD_TAB_GID = 120858670;

function setupSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = null;
  ss.getSheets().forEach(function (s) { if (s.getSheetId() === LEAD_TAB_GID) sheet = s; });
  if (!sheet) sheet = ss.getSheetByName('Sheet2');
  if (!sheet) throw new Error('Lead tab not found');

  var lastCol = sheet.getLastColumn();
  var header = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  var report = [];

  // 1. second "Call Remark 2" -> "Call Remark 3"
  var seen = 0;
  for (var i = 0; i < header.length; i++) {
    if (header[i] === 'Call Remark 2' && ++seen === 2) {
      sheet.getRange(1, i + 1).setValue('Call Remark 3');
      header[i] = 'Call Remark 3';
      report.push('Renamed column ' + columnLetter_(i + 1) + ' to "Call Remark 3".');
    }
  }
  if (seen < 2) report.push('No second "Call Remark 2" column found (already renamed?).');

  var col = function (name) { var c = header.indexOf(name); if (c < 0) throw new Error('Column "' + name + '" not found in row 1'); return c + 1; };
  var rows = sheet.getLastRow() - 1;

  // 2. tidy existing values; report anything that still does not fit
  var tidy = function (c, list, label, extra) {
    if (rows < 1) return;
    var range = sheet.getRange(2, c, rows, 1), vals = range.getValues(), fixed = 0, odd = {};
    var canon = {};
    list.forEach(function (v) { canon[v.toLowerCase()] = v; });
    Object.keys(extra || {}).forEach(function (k) { canon[k] = extra[k]; });
    for (var r = 0; r < vals.length; r++) {
      var v = String(vals[r][0]), t = v.trim();
      if (!t) { if (v !== '') { vals[r][0] = ''; fixed++; } continue; }
      var good = canon[t.toLowerCase()];
      if (good) { if (good !== v) { vals[r][0] = good; fixed++; } }
      else odd[t] = (odd[t] || 0) + 1;
    }
    if (fixed) range.setValues(vals);
    report.push(label + ': fixed ' + fixed + ' cell(s).' + (Object.keys(odd).length ? ' Not in the list (left as is): ' + Object.keys(odd).map(function (k) { return '"' + k + '" x' + odd[k]; }).join(', ') : ''));
  };
  tidy(col('Status'), STATUS_LIST, 'Status');
  tidy(col('Sub status'), SUB_STATUS_LIST, 'Sub status', { 'not intrested': 'Not Interested', 'call back ': 'Call Back', 'callback': 'Call Back' });
  tidy(col('Handled by'), BDE_LIST, 'Handled by');

  // 3. dropdowns
  var dropdown = function (c, list, strict, label) {
    var rule = SpreadsheetApp.newDataValidation()
      .requireValueInList(list, true)
      .setAllowInvalid(!strict)
      .setHelpText(strict ? 'Pick a value from the list.' : 'Pick a BDE from the list (add new BDEs to BDE_LIST in the Apps Script).')
      .build();
    sheet.getRange(2, c, Math.max(sheet.getMaxRows() - 1, 1), 1).setDataValidation(rule);
    report.push('Dropdown added to "' + label + '" (' + list.join(', ') + ').');
  };
  dropdown(col('Status'), STATUS_LIST, true, 'Status');
  dropdown(col('Sub status'), SUB_STATUS_LIST, true, 'Sub status');
  dropdown(col('Handled by'), BDE_LIST, false, 'Handled by');

  SpreadsheetApp.flush();
  report.forEach(function (line) { console.log(line); });
  ss.toast('Sheet tidy-up done. See the Execution log for details.', 'Scope CRM', 8);
  return report;
}

function columnLetter_(n) {
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
