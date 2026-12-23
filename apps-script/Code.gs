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
var MAX_ATTACH_BYTES = 20 * 1024 * 1024;   // above this the email links the folder instead of attaching
var MAX_PHOTOS = 20;                        // per request
var MAX_PHOTO_BYTES = 6 * 1024 * 1024;      // per photo, decoded
var MAX_REQUEST_PHOTO_BYTES = 25 * 1024 * 1024;
var MIN_FILL_MS = 3000;                     // faster than this after page load = bot
var MAX_EMAILS_PER_HOUR = 30;               // beyond this, rows are still logged but no email is sent

// ---- Spam protection (see docs/spam-protection.md) ----
var REQUIRE_ELAPSED = false;        // true = a post with no elapsed_ms is dropped (turn on once old cached pages are gone)
var DROP_SHEET_NAME = 'Dropped';    // one row per silently dropped or rejected post
var MAX_DROP_ROWS_PER_HOUR = 100;   // a flood cannot fill the sheet through the drop log
var MAX_DROP_SHEET_ROWS = 5000;
var RATE_WINDOW_MS = 6 * 60 * 60 * 1000; // CacheService entries live at most 6 h, so windows are 6 h
var PHONE_LIMIT = 3;                // accepted requests per phone number per window
var VISITOR_LIMIT = 5;              // per browser id (client-chosen, forgeable)
var IDEA_LIMIT = 2;                 // identical idea text per window
var MAX_ACCEPTED_PER_HOUR = 60;     // all visitors together; beyond this posts are dropped and logged
var SPAM_SCORE_DROP = 2;            // keyword and link score at which a post is dropped
var TURNSTILE_ENABLED = false;      // OFF. Noah adds the key: see docs/spam-protection.md before turning on
var TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
var DROP_HEADERS = ['Received', 'Reason', 'Name', 'Phone', 'Idea (start)', 'Elapsed ms', 'Visitor', 'Page'];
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
    if (!p || typeof p !== 'object' || Array.isArray(p)) return json({ ok: false, error: 'invalid request' });

    // Silent drops: answer ok:true so bots learn nothing; one row in the Dropped sheet says why.
    var trap = screenTraps(p);
    if (trap) return dropSilently(trap, p);
    var bad = validateShape(p);
    if (bad) { recordDrop('invalid: ' + bad, p); return json({ ok: false, error: 'invalid request' }); }
    var content = screenContent(p);
    if (content) return dropSilently(content, p);
    if (!checkTurnstile(p.turnstile_token)) return dropSilently('turnstile failed', p);

    var id = line(p.submission_id, 80);
    var name = line(p.name, 200);
    var phone = line(p.phone, 200);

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

      var limited = rateLimited(cache, p, phone);
      if (limited) { logDropRow(limited, p); return json({ ok: true }); }

      var saved = savePhotos(p.photos, name);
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
        saved.folderUrl || 'No photos',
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

/* ---------- spam protection ---------- */

// Honeypot and time-to-submit. Returns a reason or ''.
function screenTraps(p) {
  if (line(p._honey, 200)) return 'honeypot filled';
  if (p.elapsed_ms == null) return REQUIRE_ELAPSED ? 'no elapsed_ms' : '';
  if (!(Number(p.elapsed_ms) >= MIN_FILL_MS)) return 'submitted too fast';
  return '';
}

// Server-side validation (the browser's own checks mean nothing to a bot). Returns a reason or ''.
function validateShape(p) {
  var scalar = ['submission_id', 'name', 'phone', 'artist', 'session', 'estimate', 'discount', 'preferred_days',
    'placement', 'size', 'budget', 'idea', 'page_url', 'visitor_id'];
  for (var i = 0; i < scalar.length; i++) {
    var v = p[scalar[i]];
    if (v != null && typeof v !== 'string' && typeof v !== 'number') return scalar[i] + ' not text';
  }
  if (p.photos != null && !Array.isArray(p.photos)) return 'photos not a list';
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(line(p.submission_id, 200))) return 'bad submission_id';
  var name = line(p.name, 400);
  if (name.length < 2 || name.length > 100 || !/\p{L}/u.test(name)) return 'bad name';
  var phone = line(p.phone, 400);
  var digits = phone.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15 || !/^[0-9\s+().\-xX#]+$/.test(phone)) return 'bad phone';
  if (multi(p.idea, 20000).length < 3) return 'idea missing';
  return '';
}

// Email addresses are not links (a stray address in a name is not what this filter is for).
var NOT_LINK_RE = /\S+@\S+/g;
// Link markup (an HTML anchor or [url=...]) is never in a real tattoo request: it scores on its own.
var MARKUP_RE = /<a\s|\[url[=\]]/gi;
var URL_RE = /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|ru|cn|xyz|top|info|biz|site|online|shop|club|link|click|app|dev|ly|to|me)\b/gi;
// Strong words are rare in a tattoo request; weak ones are plausible tattoo subjects, so they only count together.
var STRONG_WORDS = /\b(seo|backlinks?|guest post|web ?site design|web design|digital marketing|lead generation|payday loan|loan offer|viagra|cialis|escort|porn|rank (?:your|on) (?:website|google)|cheap (?:followers|likes)|dear (?:sir|madam))\b/gi;
var WEAK_WORDS = /\b(crypto(?:currency)?|bitcoin|casino|poker|forex|telegram|whatsapp|investment|make money|work from home|click here|free trial)\b/gi;

function countMatches(re, text) {
  var m = text.match(re);
  if (!m) return 0;
  var seen = {};
  for (var i = 0; i < m.length; i++) seen[m[i].toLowerCase()] = 1;
  return Object.keys(seen).length;
}

// Link and keyword filter. A link in name / placement / days is never legitimate. In the idea one reference
// link is fine; links and spam words add up to a score. Returns a reason or ''.
function screenContent(p) {
  var short = [line(p.name, 400), line(p.placement, 400), line(p.preferred_days, 400)].join(' \n ').replace(NOT_LINK_RE, ' ');
  if (countMatches(URL_RE, short)) return 'link in name/placement/days';
  var idea = multi(p.idea, 20000).replace(/[\u200B-\u200D\uFEFF]/g, '').replace(NOT_LINK_RE, ' ');
  var all = short + ' \n ' + idea;
  var links = (idea.match(URL_RE) || []).length;
  var score = links + 2 * (idea.match(MARKUP_RE) ? 1 : 0) + 2 * countMatches(STRONG_WORDS, all) + countMatches(WEAK_WORDS, all);
  return score >= SPAM_SCORE_DROP ? 'link/keyword score ' + score + ' (' + links + ' link)' : '';
}

function textKey(s) {
  var t = String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 200), h = 5381;
  for (var i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

// Sliding window kept in CacheService (best effort: Google may evict an entry early). Runs inside the script lock.
function overLimit(cache, key, limit, now) {
  var list = [];
  try { list = JSON.parse(cache.get(key) || '[]'); } catch (e) { list = []; }
  list = list.filter(function (t) { return now - t < RATE_WINDOW_MS; });
  if (list.length >= limit) return true;
  list.push(now);
  cache.put(key, JSON.stringify(list), 21600);
  return false;
}

// What Apps Script can identify: the phone number, the text, and a browser id the page makes up itself.
// It cannot see the visitor's IP address or request headers, and there is no email field on the form.
function rateLimited(cache, p, phone) {
  var now = Date.now();
  var digits = phone.replace(/\D/g, '').slice(-10);
  var vid = line(p.visitor_id, 80);
  var keys = [
    ['rl:all:' + Utilities.formatDate(new Date(now), 'America/New_York', 'yyyyMMddHH'), MAX_ACCEPTED_PER_HOUR, 'all visitors: hourly cap'],
    ['rl:p:' + digits, PHONE_LIMIT, 'same phone: ' + PHONE_LIMIT + ' per 6 h'],
    ['rl:t:' + textKey(multi(p.idea, 4000)), IDEA_LIMIT, 'same idea text: ' + IDEA_LIMIT + ' per 6 h']
  ];
  if (vid) keys.push(['rl:v:' + vid, VISITOR_LIMIT, 'same browser id: ' + VISITOR_LIMIT + ' per 6 h']);
  // Check every window first, then record, so a post refused by one window does not use up the others.
  for (var i = 0; i < keys.length; i++) {
    var list = [];
    try { list = JSON.parse(cache.get(keys[i][0]) || '[]'); } catch (e) { list = []; }
    list = list.filter(function (t) { return now - t < RATE_WINDOW_MS; });
    if (list.length >= keys[i][1]) return 'rate limit - ' + keys[i][2];
  }
  for (var j = 0; j < keys.length; j++) overLimit(cache, keys[j][0], keys[j][1], now);
  return '';
}

// Optional Cloudflare Turnstile check. OFF unless TURNSTILE_ENABLED. Noah adds the key
// (script property TURNSTILE_SECRET). Fails open if misconfigured or Cloudflare is unreachable.
function checkTurnstile(token) {
  if (!TURNSTILE_ENABLED) return true;
  var secret = PropertiesService.getScriptProperties().getProperty('TURNSTILE_SECRET');
  if (!secret) { console.error('Turnstile is enabled but TURNSTILE_SECRET is not set; check skipped'); return true; }
  var t = line(token, 4096);
  if (!t) return false;
  try {
    var res = UrlFetchApp.fetch(TURNSTILE_VERIFY_URL, { method: 'post', payload: { secret: secret, response: t }, muteHttpExceptions: true });
    var out = JSON.parse(res.getContentText());
    return out && out.success === true;
  } catch (err) {
    console.error('Turnstile verify failed, letting the post through: ' + (err && err.message || err));
    return true;
  }
}

function dropSilently(reason, p) {
  recordDrop(reason, p);
  return json({ ok: true });
}

// Takes the script lock itself; only call it when the lock is not already held.
function recordDrop(reason, p) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(5000);
  } catch (e) {
    console.error('drop not logged (lock busy): ' + reason);
    return;
  }
  try { logDropRow(reason, p); } catch (err) { console.error('drop log failed: ' + (err && err.stack || err)); } finally { lock.releaseLock(); }
}

// Caller holds the script lock. Capped per hour and in total so floods cannot fill the spreadsheet.
function logDropRow(reason, p) {
  var cache = CacheService.getScriptCache();
  var key = 'drops:' + Utilities.formatDate(new Date(), 'America/New_York', 'yyyyMMddHH');
  var n = Number(cache.get(key) || 0);
  if (n >= MAX_DROP_ROWS_PER_HOUR) return;
  cache.put(key, String(n + 1), 3700);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(DROP_SHEET_NAME) || ss.insertSheet(DROP_SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(DROP_HEADERS);
    sheet.getRange(1, 1, 1, DROP_HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  if (sheet.getLastRow() >= MAX_DROP_SHEET_ROWS) return;
  sheet.appendRow([new Date(), reason, line(p.name, 60), line(p.phone, 40), line(p.idea, 120),
    p.elapsed_ms == null ? '' : line(p.elapsed_ms, 20), line(p.visitor_id, 40), line(p.page_url, 100)].map(safeCell));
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
function savePhotos(photos, name) {
  var out = { folderUrl: '', files: [], blobs: [], bytes: 0, skipped: 0 };
  if (!photos || !Array.isArray(photos) || !photos.length) return out;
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
    if (!kind || bytes.length > MAX_PHOTO_BYTES || out.bytes + bytes.length > MAX_REQUEST_PHOTO_BYTES) { out.skipped++; continue; }
    if (!folder) {
      folder = photoRoot().createFolder(stamp + ' ' + (name || 'request'));
      out.folderUrl = folder.getUrl();
    }
    var fname = 'photo-' + (out.files.length + 1) + '.' + kind.ext;
    var blob = Utilities.newBlob(bytes, kind.type, fname);
    var file = folder.createFile(blob);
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
  MailApp.sendEmail(NOTIFY_TO, subject, lines.join('\n'), opts);
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
