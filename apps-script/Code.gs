/**
 * Roc Tattoos — booking form backend (Google Apps Script web app).
 *
 * The website POSTs JSON (Content-Type text/plain, so no CORS preflight) to this script's /exec URL.
 * Each request: one row in the "Requests" sheet, photos saved to a Drive folder, one email to NOTIFY_TO.
 * Bound to the "Roc Tattoos — Booking Requests" Google Sheet. Setup: see SETUP.md.
 */

var NOTIFY_TO = 'roc_tattoos@hotmail.com'; // the only address this script ever emails
var SHEET_NAME = 'Requests';
var PHOTO_FOLDER_NAME = 'Roc Tattoos — Reference photos';
var MAX_ATTACH_BYTES = 20 * 1024 * 1024;
var HEADERS = ['Received', 'Name', 'Phone', 'Artist', 'Session', 'Estimate', 'Discount', 'Preferred days',
  'Placement', 'Size', 'Budget', 'Idea', 'Photos', 'Page', 'Submission ID'];
var ID_COL = HEADERS.indexOf('Submission ID') + 1;

function doGet() {
  return ContentService.createTextOutput('Roc Tattoos form endpoint OK');
}

function doPost(e) {
  try {
    var raw = e && e.postData ? e.postData.contents : '';
    var p = JSON.parse(raw || '{}');
    var id = clean(p.submission_id, 80);
    if (!id) return json({ ok: false, error: 'missing submission_id' });
    if (!clean(p.name, 200) || !clean(p.phone, 200)) return json({ ok: false, error: 'name and phone are required' });

    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var cache = CacheService.getScriptCache();
      if (cache.get('sub:' + id)) return json({ ok: true, id: id, duplicate: true });
      var sheet = getSheet();
      if (alreadyLogged(sheet, id)) {
        cache.put('sub:' + id, '1', 21600);
        return json({ ok: true, id: id, duplicate: true });
      }

      var name = clean(p.name, 200);
      var saved = savePhotos(p.photos, name);
      var row = [
        new Date(),
        name,
        clean(p.phone, 200),
        clean(p.artist, 200),
        clean(p.session, 200),
        clean(p.estimate, 200),
        clean(p.discount, 200),
        clean(p.preferred_days, 200),
        clean(p.placement, 200),
        clean(p.size, 200),
        clean(p.budget, 200),
        clean(p.idea, 4000),
        saved.folderUrl || (saved.files.length ? '' : 'No photos'),
        clean(p.page_url, 200),
        id
      ].map(safeCell);
      sheet.appendRow(row);
      cache.put('sub:' + id, '1', 21600);
      notify(row, saved, sheet);
      return json({ ok: true, id: id });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json({ ok: false, error: String(err && err.message || err) });
  }
}

/* ---------- helpers ---------- */

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function clean(v, max) {
  var s = v == null ? '' : String(v).trim();
  return s.length > max ? s.slice(0, max) : s;
}

// Stop spreadsheet formula injection: text starting with = + - @ is stored as plain text.
function safeCell(v) {
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}

function getSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function alreadyLogged(sheet, id) {
  var last = sheet.getLastRow();
  if (last < 2) return false;
  var ids = sheet.getRange(2, ID_COL, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) return true;
  return false;
}

function photoRoot() {
  var props = PropertiesService.getScriptProperties();
  var fid = props.getProperty('PHOTO_FOLDER_ID');
  if (fid) {
    try { return DriveApp.getFolderById(fid); } catch (e) { /* folder deleted: make a new one */ }
  }
  var folder = DriveApp.createFolder(PHOTO_FOLDER_NAME);
  props.setProperty('PHOTO_FOLDER_ID', folder.getId());
  return folder;
}

function savePhotos(photos, name) {
  var out = { folderUrl: '', files: [], blobs: [], bytes: 0 };
  if (!photos || !photos.length) return out;
  var stamp = Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd HHmm');
  var folder = photoRoot().createFolder(stamp + ' ' + (name || 'request'));
  out.folderUrl = folder.getUrl();
  photos.slice(0, 20).forEach(function (ph, i) {
    if (!ph || !ph.data) return;
    var bytes = Utilities.base64Decode(String(ph.data));
    var fname = clean(ph.name, 120) || ('photo-' + (i + 1) + '.jpg');
    var blob = Utilities.newBlob(bytes, clean(ph.type, 80) || 'application/octet-stream', fname);
    var file = folder.createFile(blob);
    out.files.push({ name: fname, url: file.getUrl() });
    out.blobs.push(blob);
    out.bytes += bytes.length;
  });
  return out;
}

function notify(row, saved, sheet) {
  var labels = HEADERS;
  var name = String(row[1]).replace(/^'/, '');
  var subject = 'New session request: ' + name + ' — ' + String(row[3]) + ', ' + String(row[4]);
  var sheetUrl = sheet.getParent().getUrl();
  var lines = [];
  var html = ['<h2 style="font-family:Arial,sans-serif">New session request</h2><table cellpadding="6" style="border-collapse:collapse;font-family:Arial,sans-serif">'];
  for (var i = 1; i < labels.length; i++) {
    if (labels[i] === 'Photos' || labels[i] === 'Page') continue;
    var v = String(row[i]);
    lines.push(labels[i] + ': ' + v);
    html.push('<tr><td style="border:1px solid #ddd"><b>' + esc(labels[i]) + '</b></td><td style="border:1px solid #ddd">' + esc(v).replace(/\n/g, '<br>') + '</td></tr>');
  }
  html.push('</table>');
  var attach = saved.blobs.length && saved.bytes <= MAX_ATTACH_BYTES;
  if (saved.files.length) {
    var note = attach ? saved.files.length + ' reference photo(s) attached.' : saved.files.length + ' reference photo(s) — too large to attach, open the folder:';
    lines.push('', note, 'Photos folder: ' + saved.folderUrl);
    html.push('<p>' + esc(note) + ' <a href="' + saved.folderUrl + '">Open photos folder</a></p>');
  } else {
    lines.push('', 'No reference photos.');
  }
  lines.push('All requests: ' + sheetUrl);
  html.push('<p><a href="' + sheetUrl + '">All requests (Google Sheet)</a></p>');
  var opts = { htmlBody: html.join(''), name: 'Roc Tattoos website' };
  if (attach) opts.attachments = saved.blobs;
  MailApp.sendEmail(NOTIFY_TO, subject, lines.join('\n'), opts);
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
