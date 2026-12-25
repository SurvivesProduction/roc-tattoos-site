/**
 * Roc Tattoos — booking form backend (Google Apps Script web app).
 *
 * The website POSTs JSON (Content-Type text/plain, so no CORS preflight) to this script's /exec URL.
 * Each request: one row in the "Requests" sheet, photos saved to a Drive folder, one email to the NOTIFY_TO script property.
 * Bound to the "Roc Tattoos — Booking Requests" Google Sheet. Setup: see SETUP.md.
 */

// The one address this script emails is NOT in the code (the repo is public). It is read at runtime from the
// Script Property NOTIFY_TO (Apps Script: Project Settings > Script properties). If unset, no email is sent and the
// row gets an "Email not sent" note (fail closed).
function notifyTo() {
  var to = PropertiesService.getScriptProperties().getProperty('NOTIFY_TO');
  if (!to || !String(to).trim()) throw new Error('NOTIFY_TO script property is not set');
  return String(to).trim();
}
var SHEET_NAME = 'Requests';
var PHOTO_FOLDER_NAME = 'Roc Tattoos — Reference photos';
var MAX_ATTACH_BYTES = 20 * 1024 * 1024;   // above this the email links the folder instead of attaching
var MAX_PHOTOS = 20;                        // per request
var MAX_PHOTO_BYTES = 6 * 1024 * 1024;      // per photo, decoded
var MAX_REQUEST_PHOTO_BYTES = 25 * 1024 * 1024;
var MIN_FILL_MS = 3000;                     // faster than this after page load = bot
var MAX_EMAILS_PER_HOUR = 30;               // beyond this, rows are still logged but no email is sent
// Daily caps (SEC-174), counted per New York calendar day, kept in script properties under the script lock.
var MAX_REQUESTS_PER_DAY = 60;              // accepted requests; beyond this the request is refused ({ok:false, error:'busy'}), nothing stored
var MAX_PHOTO_BYTES_PER_DAY = 150 * 1024 * 1024; // decoded photo bytes saved to Drive per day; beyond this the request is still logged, photos are skipped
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
    if (!p || typeof p !== 'object') return json({ ok: false, error: 'invalid request' });

    // Spam traps: pretend success so bots learn nothing. (No elapsed_ms = older page, allowed.)
    if (line(p._honey, 200)) return json({ ok: true });
    if (p.elapsed_ms != null && !(Number(p.elapsed_ms) >= MIN_FILL_MS)) return json({ ok: true });

    var id = line(p.submission_id, 80);
    var name = line(p.name, 200);
    var phone = line(p.phone, 200);
    if (!id || !name || phone.replace(/\D/g, '').length < 7) return json({ ok: false, error: 'invalid request' });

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

      var day = readDaySafe();
      if (day.requests >= MAX_REQUESTS_PER_DAY) {
        console.error('daily request cap reached (' + MAX_REQUESTS_PER_DAY + '): refused ' + id);
        return json({ ok: false, error: 'busy' });
      }
      var saved;
      try {
        saved = savePhotos(p.photos, name, MAX_PHOTO_BYTES_PER_DAY - day.photoBytes);
      } catch (photoErr) {
        // Drive quota / permission / service error: keep the lead, tell the owner the photos did not save.
        console.error('savePhotos failed for ' + id + ': ' + (photoErr && photoErr.stack || photoErr));
        saved = { folderUrl: '', files: [], blobs: [], bytes: 0, skipped: 0, failed: true };
      }
      if (saved.failed && saved.error) console.error('savePhotos failed for ' + id + ': ' + (saved.error && saved.error.message || saved.error));
      try { writeDay(day.key, day.requests + 1, day.photoBytes + saved.bytes); } catch (capErr) { console.error('cap counter write failed, request kept: ' + capErr); }
      // Clean values: used as-is in the email; the formula guard is added only for the sheet cells.
      var values = [
        new Date(),
        name,
        phone,
        line(p.artist, 200),
        line(p.session, 200),
        line(p.estimate, 200),
        line(p.discount, 200),
        line(p.preferred_days, 200),
        line(p.placement, 200),
        line(p.size, 200),
        line(p.budget, 200),
        multi(p.idea, 4000),
        (saved.folderUrl && !(saved.failed && !saved.files.length)) ? (saved.failed ? saved.folderUrl + ' (' + saved.files.length + ' of ' + saved.attempted + ' photos saved)' : saved.folderUrl) : (saved.failed ? 'Photo save FAILED' : 'No photos'),
        line(p.page_url, 200),
        id
      ];
      sheet.appendRow(values.map(safeCell));
      var rowNum = sheet.getLastRow();
      cache.put('sub:' + id, '1', 21600);

      var problem = '';
      if (!takeEmailSlot(cache)) {
        problem = 'hourly email limit (' + MAX_EMAILS_PER_HOUR + ') reached';
      } else {
        try {
          notify(values, saved, sheet);
        } catch (mailErr) {
          console.error('notify failed for ' + id + ': ' + (mailErr && mailErr.stack || mailErr));
          problem = String(mailErr && mailErr.message || mailErr).slice(0, 200);
        }
      }
      if (problem) sheet.getRange(rowNum, 1).setNote('Email not sent: ' + problem);
      return json({ ok: true, id: id });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    console.error('doPost failed: ' + (err && err.stack || err));
    return json({ ok: false, error: 'server error' });
  }
}

/* ---------- helpers ---------- */

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Single-line text: control characters (CR, LF, tab...) become spaces, trimmed, capped.
function line(v, max) {
  var s = v == null ? '' : String(v).replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  return s.length > max ? s.slice(0, max) : s;
}

// Multi-line text (the idea): keep line breaks, drop other control characters, trimmed, capped.
function multi(v, max) {
  var s = v == null ? '' : String(v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').trim();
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

// At most MAX_EMAILS_PER_HOUR emails per clock hour (runs inside the script lock).
function takeEmailSlot(cache) {
  var key = 'mail:' + Utilities.formatDate(new Date(), 'America/New_York', 'yyyyMMddHH');
  var n = Number(cache.get(key) || 0);
  if (n >= MAX_EMAILS_PER_HOUR) return false;
  cache.put(key, String(n + 1), 3700);
  return true;
}

// Per-day counters (SEC-174). Called only inside the script lock, so read-modify-write is safe.
function dayKey() { return 'cap:' + Utilities.formatDate(new Date(), 'America/New_York', 'yyyyMMdd'); }

function readDay() {
  var props = PropertiesService.getScriptProperties();
  var key = dayKey();
  var v = null;
  try { v = JSON.parse(props.getProperty(key) || 'null'); } catch (e) { v = null; }
  return { key: key, requests: Number(v && v.r) || 0, photoBytes: Number(v && v.b) || 0 };
}

// A broken counter must never lose a lead: on any error count nothing and let the request through (fail open).
function readDaySafe() {
  try { return readDay(); } catch (e) { console.error('cap counter read failed, letting the request through: ' + e); return { key: '', requests: 0, photoBytes: 0 }; }
}

function writeDay(key, requests, photoBytes) {
  var props = PropertiesService.getScriptProperties();
  props.setProperty(key, JSON.stringify({ r: requests, b: photoBytes }));
  // Drop counters from earlier days so the property store does not grow.
  var all = props.getKeys ? props.getKeys() : [];
  for (var i = 0; i < all.length; i++) if (all[i].indexOf('cap:') === 0 && all[i] !== key) props.deleteProperty(all[i]);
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

// Identify a photo by its first bytes. Apps Script bytes are signed, hence & 255.
function sniff(bytes) {
  var b = function (i) { return i < bytes.length ? bytes[i] & 255 : -1; };
  var s = function (i, n) { var t = ''; for (var k = 0; k < n; k++) t += String.fromCharCode(b(i + k) & 255); return t; };
  if (b(0) === 0xFF && b(1) === 0xD8 && b(2) === 0xFF) return { type: 'image/jpeg', ext: 'jpg' };
  if (b(0) === 0x89 && s(1, 3) === 'PNG') return { type: 'image/png', ext: 'png' };
  if (s(0, 4) === 'RIFF' && s(8, 4) === 'WEBP') return { type: 'image/webp', ext: 'webp' };
  if (s(4, 4) === 'ftyp') {
    var brand = s(8, 4);
    if (brand === 'heic' || brand === 'heix') return { type: 'image/heic', ext: 'heic' };
    if (brand === 'mif1' || brand === 'msf1') return { type: 'image/heif', ext: 'heif' };
  }
  return null;
}

// Saves only real photos (JPEG / PNG / WEBP / HEIC / HEIF by magic bytes) within the size caps.
// The client's file name and type are ignored.
function savePhotos(photos, name, dayBudget) {
  var out = { folderUrl: '', files: [], blobs: [], bytes: 0, skipped: 0 };
  if (!photos || !Array.isArray(photos) || !photos.length) return out;
  var budget = Math.max(0, Math.min(MAX_REQUEST_PHOTO_BYTES, dayBudget == null ? MAX_REQUEST_PHOTO_BYTES : dayBudget));
  var list = photos.slice(0, MAX_PHOTOS);
  out.skipped = photos.length - list.length;
  var folder = null;
  var stamp = Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd HHmm');
  for (var i = 0; i < list.length; i++) {
    var ph = list[i];
    var data = ph && typeof ph.data === 'string' ? ph.data : '';
    // Rough decoded size from the base64 length, so oversized photos are never decoded.
    if (!data || data.length * 3 / 4 > MAX_PHOTO_BYTES + 4) { out.skipped++; continue; }
    var bytes;
    try { bytes = Utilities.base64Decode(data); } catch (e) { out.skipped++; continue; }
    var kind = sniff(bytes);
    if (!kind || bytes.length > MAX_PHOTO_BYTES || out.bytes + bytes.length > budget) { out.skipped++; continue; }
    if (!folder) {
      folder = photoRoot().createFolder(stamp + ' ' + (name || 'request'));
      out.folderUrl = folder.getUrl();
    }
    var fname = 'photo-' + (out.files.length + 1) + '.' + kind.ext;
    var blob = Utilities.newBlob(bytes, kind.type, fname);
    var file;
    try { file = folder.createFile(blob); } catch (fileErr) {
      // Keep the photos already saved (and count their bytes); stop here and flag it for the row, email and log.
      out.failed = true; out.error = fileErr; out.attempted = photos.length;
      break;
    }
    out.files.push({ name: fname, url: file.getUrl() });
    out.blobs.push(blob);
    out.bytes += bytes.length;
  }
  return out;
}

function notify(values, saved, sheet) {
  var labels = HEADERS;
  var subject = 'New session request: ' + values[1] + ' — ' + values[3] + ', ' + values[4];
  var sheetUrl = sheet.getParent().getUrl();
  var lines = [];
  var html = ['<h2 style="font-family:Arial,sans-serif">New session request</h2><table cellpadding="6" style="border-collapse:collapse;font-family:Arial,sans-serif">'];
  for (var i = 1; i < labels.length; i++) {
    if (labels[i] === 'Photos' || labels[i] === 'Page') continue;
    var v = String(values[i]);
    lines.push(labels[i] + ': ' + v);
    html.push('<tr><td style="border:1px solid #ddd"><b>' + esc(labels[i]) + '</b></td><td style="border:1px solid #ddd">' + esc(v).replace(/\n/g, '<br>') + '</td></tr>');
  }
  html.push('</table>');
  var attach = saved.blobs.length && saved.bytes <= MAX_ATTACH_BYTES;
  if (saved.files.length) {
    var note = attach ? saved.files.length + ' reference photo(s) attached.' : saved.files.length + ' reference photo(s) — too large to attach, open the folder:';
    lines.push('', note, 'Photos folder: ' + saved.folderUrl);
    html.push('<p>' + esc(note) + ' <a href="' + esc(saved.folderUrl) + '">Open photos folder</a></p>');
    if (saved.failed) {
      var part = 'Only ' + saved.files.length + ' of ' + saved.attempted + ' photos saved (Drive error). Ask the customer to text the rest.';
      lines.push(part);
      html.push('<p><b>' + esc(part) + '</b></p>');
    }
  } else if (saved.failed) {
    var fail = 'Reference photos FAILED to save (Drive error). Ask the customer to text them.';
    lines.push('', fail);
    html.push('<p><b>' + esc(fail) + '</b></p>');
  } else {
    lines.push('', 'No reference photos.');
  }
  if (saved.skipped) {
    var skip = saved.skipped + ' photo(s) skipped (not a JPG / PNG / WEBP / HEIC photo, too large, or over the limit). Ask the customer to text them.';
    lines.push(skip);
    html.push('<p>' + esc(skip) + '</p>');
  }
  lines.push('All requests: ' + sheetUrl);
  html.push('<p><a href="' + esc(sheetUrl) + '">All requests (Google Sheet)</a></p>');
  var opts = { htmlBody: html.join(''), name: 'Roc Tattoos website' };
  if (attach) opts.attachments = saved.blobs;
  MailApp.sendEmail(notifyTo(), subject, lines.join('\n'), opts);
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
