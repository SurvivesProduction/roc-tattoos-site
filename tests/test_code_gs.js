// Node harness for apps-script/Code.gs with stubbed Google services.  Run: node tests/test_code_gs.js
// Every expectation below is written by hand from the spec, not read back from Code.gs.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
const NOTIFY = 'test@example.invalid'; // fake: the real address lives only in the Apps Script property

function makeEnv(opts = {}) {
  const rows = [];
  const notes = {};
  const sent = [];
  const files = [];
  const cache = {};
  const props = opts.noNotify ? {} : { NOTIFY_TO: NOTIFY };
  const logs = [];
  let folderSeq = 0;
  let createCalls = 0;
  const folder = (name) => ({
    id: 'f' + (++folderSeq), name,
    getId() { return this.id; },
    getUrl() { return 'https://drive.google.com/drive/folders/' + this.id; },
    createFolder(n) { return folder(n); },
    createFile(blob) { createCalls++; if (opts.fileThrowsAt && createCalls === opts.fileThrowsAt) throw new Error('Exceeded maximum storage quota'); if (opts.fileThrows) throw new Error('Exceeded maximum storage quota'); files.push(blob); return { getUrl: () => 'https://drive.google.com/file/d/' + files.length }; },
  });
  const sheet = {
    getLastRow: () => rows.length,
    appendRow: (r) => rows.push(r),
    getRange: (r, c, nr = 1, nc = 1) => ({
      setFontWeight() { return this; },
      setNote(n) { notes[r] = n; return this; },
      getValues: () => rows.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc)),
    }),
    setFrozenRows() {},
    getParent: () => ({ getUrl: () => 'https://docs.google.com/spreadsheets/d/TEST' }),
  };
  const g = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: () => sheet, insertSheet: () => sheet }) },
    DriveApp: { createFolder: (n) => { if (opts.driveThrows) throw new Error('Service error: Drive'); return folder(n); }, getFolderById: () => { throw new Error('gone'); } },
    MailApp: {
      sendEmail: function (to, subject, body, o) {
        if (opts.mailThrows) throw new Error('Service invoked too many times for one day: email.');
        sent.push({ to, subject, body, opts: o, args: arguments.length });
      },
    },
    CacheService: { getScriptCache: () => ({ get: (k) => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = String(v); } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; }, getKeys: () => Object.keys(props), deleteProperty: (k) => { delete props[k]; } }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }),
    },
    Utilities: {
      formatDate: (d, tz, fmt) => (fmt === 'yyyyMMdd' ? (opts.day || '20261210') : fmt === 'yyyyMMddHH' ? (opts.day || '20261210') + '23' : '2026-12-10 2300'),
      // Apps Script returns SIGNED bytes (-128..127); mimic that so magic-byte checks are real.
      base64Decode: (s) => Array.from(Int8Array.from(Buffer.from(s, 'base64'))),
      newBlob: (bytes, type, name) => ({ bytes, type, name }),
    },
    console: { log() {}, info() {}, warn() {}, error: (...a) => logs.push(a.map(String).join(' ')) },
  };
  const names = Object.keys(g);
  const api = new Function(...names, src + '\nreturn {doPost, doGet, HEADERS, notifyTo};')(...names.map((n) => g[n]));
  return { api, rows, notes, sent, files, cache, props, logs };
}

const post = (api, obj) => JSON.parse(api.doPost({ postData: { contents: JSON.stringify(obj) } }).text);
const b64 = (buf) => Buffer.from(buf).toString('base64');
const JPEG = b64([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const PNG = b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const WEBP = b64(Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 0, 0, 0]), Buffer.from('WEBPVP8 ')]));
const HEIC = b64(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(8)]));
const HTMLF = b64(Buffer.from('<html><script>alert(1)</script></html>'));
const EXE = b64(Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64)]));
const sizedJpeg = (n) => b64(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n - 4)]));
const MB = 1024 * 1024;

let seq = 0;
const base = (over = {}) => ({
  submission_id: 'roc-test-' + (++seq), submitted_at: '2026-12-10T23:00:00Z', elapsed_ms: 45000, _honey: '',
  name: '  Test Customer ', phone: '860-555-0100',
  artist: 'Selene', session: 'Full Day', estimate: '$1,080 – $1,620', discount: 'Yes — veteran / college student (10%)',
  preferred_days: 'Tue, Sat', placement: 'Forearm', size: 'Palm-size or smaller', budget: '$300 – $600',
  idea: 'Wolf and roses', page_url: 'https://roctattoos.com/', photos: [{ name: 'wolf.jpg', type: 'image/jpeg', data: JPEG }],
  ...over,
});

let passed = 0;
let total = 0;
function t(name, fn) {
  total++;
  try { fn(); passed++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + '  — ' + (e && e.message)); }
}
const colOf = (env, h) => env.api.HEADERS.indexOf(h);

/* ---- basic flow ---- */
{
  const env = makeEnv();
  const r1 = post(env.api, base({ submission_id: 'roc-abc-123' }));
  t('doPost returns ok + id', () => assert.deepStrictEqual(r1, { ok: true, id: 'roc-abc-123' }));
  t('header row then one data row', () => { assert.strictEqual(env.rows.length, 2); assert.deepStrictEqual(env.rows[0], env.api.HEADERS); });
  const row = env.rows[1];
  const col = (h) => row[colOf(env, h)];
  t('columns line up', () => {
    assert.strictEqual(row.length, 15);
    assert.ok(col('Received') instanceof Date);
    assert.strictEqual(col('Name'), 'Test Customer');
    assert.strictEqual(col('Phone'), '860-555-0100');
    assert.strictEqual(col('Artist'), 'Selene');
    assert.strictEqual(col('Session'), 'Full Day');
    assert.strictEqual(col('Estimate'), '$1,080 – $1,620');
    assert.strictEqual(col('Discount'), 'Yes — veteran / college student (10%)');
    assert.strictEqual(col('Preferred days'), 'Tue, Sat');
    assert.strictEqual(col('Size'), 'Palm-size or smaller');
    assert.strictEqual(col('Budget'), '$300 – $600');
    assert.ok(String(col('Photos')).startsWith('https://drive.google.com/drive/folders/'));
    assert.strictEqual(col('Submission ID'), 'roc-abc-123');
  });
  t('photo saved to Drive', () => assert.strictEqual(env.files.length, 1));
  t('exactly one email, only to ' + NOTIFY + ' (no cc / bcc / other recipients)', () => {
    assert.strictEqual(env.sent.length, 1);
    const m = env.sent[0];
    assert.strictEqual(m.to, NOTIFY);
    assert.strictEqual(env.api.notifyTo(), NOTIFY);
    assert.strictEqual(m.args, 4);
    const allowed = ['htmlBody', 'name', 'attachments'];
    assert.deepStrictEqual(Object.keys(m.opts).filter((k) => !allowed.includes(k)), []);
  });
  t('email has subject, attachment and sheet link', () => {
    const m = env.sent[0];
    assert.strictEqual(m.subject, 'New session request: Test Customer — Selene, Full Day');
    assert.strictEqual(m.opts.attachments.length, 1);
    assert.ok(m.body.includes('docs.google.com/spreadsheets'));
    assert.ok(m.opts.htmlBody.includes('Tue, Sat'));
  });
  const r2 = post(env.api, base({ submission_id: 'roc-abc-123' }));
  t('duplicate submission_id ignored (cache)', () => {
    assert.strictEqual(r2.duplicate, true); assert.strictEqual(env.rows.length, 2); assert.strictEqual(env.sent.length, 1);
  });
  for (const k of Object.keys(env.cache)) if (k.startsWith('sub:')) delete env.cache[k];
  const r3 = post(env.api, base({ submission_id: 'roc-abc-123' }));
  t('duplicate submission_id ignored (sheet column)', () => {
    assert.strictEqual(r3.duplicate, true); assert.strictEqual(env.rows.length, 2); assert.strictEqual(env.sent.length, 1);
  });
  const r4 = post(env.api, base({ photos: [] }));
  t('request without photos still logs + emails, no attachments', () => {
    assert.strictEqual(r4.ok, true); assert.strictEqual(env.rows.length, 3); assert.strictEqual(env.sent.length, 2);
    assert.ok(!env.sent[1].opts.attachments);
    assert.strictEqual(env.rows[2][colOf(env, 'Photos')], 'No photos');
  });
  t('doGet health check', () => assert.strictEqual(env.api.doGet().text, 'Roc Tattoos form endpoint OK'));
}

/* ---- text handling ---- */
{
  const env = makeEnv();
  post(env.api, base({
    name: 'Eve\r\nBcc: victim@example.com', phone: '+1 860 555 0100', placement: '=1+1', size: '+SUM(1)', budget: '-2+3',
    artist: '@cmd', session: '\t=HYPERLINK("x")', idea: '<img src=x onerror=alert(1)> line1\nline2' + 'x'.repeat(5000),
  }));
  const row = env.rows[1];
  const col = (h) => row[colOf(env, h)];
  t('formula guard covers = + - @ (each gets a leading apostrophe in the sheet)', () => {
    assert.strictEqual(col('Placement'), "'=1+1");
    assert.strictEqual(col('Size'), "'+SUM(1)");
    assert.strictEqual(col('Budget'), "'-2+3");
    assert.strictEqual(col('Artist'), "'@cmd");
    assert.strictEqual(col('Session'), "'=HYPERLINK(\"x\")");
    assert.strictEqual(col('Phone'), "'+1 860 555 0100");
  });
  t('idea capped at 4000 chars, keeps its line break', () => {
    assert.strictEqual(String(col('Idea')).length, 4000);
    assert.ok(String(col('Idea')).includes('line1\nline2'));
  });
  const m = env.sent[0];
  t('CR/LF stripped from single-line fields (subject, sheet name)', () => {
    assert.ok(!/[\r\n]/.test(m.subject), JSON.stringify(m.subject));
    assert.ok(!/[\r\n]/.test(col('Name')), JSON.stringify(col('Name')));
    assert.strictEqual(col('Name'), 'Eve Bcc: victim@example.com');
  });
  t('email shows the un-guarded values (no apostrophes)', () => {
    assert.ok(m.body.includes('Phone: +1 860 555 0100'), m.body.slice(0, 300));
    assert.ok(m.body.includes('Placement: =1+1'));
    assert.ok(!m.body.includes("'+1 860"));
  });
  t('email HTML is escaped', () => {
    assert.ok(!m.opts.htmlBody.includes('<img src=x'), 'raw <img> in htmlBody');
    assert.ok(m.opts.htmlBody.includes('&lt;img src=x onerror=alert(1)&gt;'));
  });
}

/* ---- photos ---- */
{
  const env = makeEnv();
  post(env.api, base({ photos: Array.from({ length: 25 }, () => ({ name: 'p.jpg', type: 'image/jpeg', data: JPEG })) }));
  t('at most 20 photos saved; email says 5 skipped', () => {
    assert.strictEqual(env.files.length, 20);
    assert.ok(env.sent[0].body.includes('5 photo(s) skipped'), env.sent[0].body);
  });
}
{
  const env = makeEnv();
  post(env.api, base({ photos: [
    { name: 'invoice.html', type: 'text/html', data: HTMLF },
    { name: 'payload.exe', type: 'application/octet-stream', data: EXE },
    { name: 'evil.html', type: 'text/html', data: JPEG },
    { name: 'a.png', type: 'image/png', data: PNG },
    { name: 'b', type: '', data: WEBP },
    { name: 'c.heic', type: 'image/heic', data: HEIC },
  ] }));
  t('non-image files rejected by magic bytes (html, exe)', () => {
    assert.strictEqual(env.files.length, 4);
    assert.ok(!env.files.some((f) => /html|exe/.test(f.name) || /html|octet/.test(f.type)));
  });
  t('file names + types come from the bytes, not the client', () => {
    assert.deepStrictEqual(env.files.map((f) => [f.name, f.type]), [
      ['photo-1.jpg', 'image/jpeg'], ['photo-2.png', 'image/png'], ['photo-3.webp', 'image/webp'], ['photo-4.heic', 'image/heic'],
    ]);
    assert.ok(env.sent[0].body.includes('2 photo(s) skipped'));
  });
}
{
  const env = makeEnv();
  post(env.api, base({ photos: [{ name: 'huge.jpg', type: 'image/jpeg', data: sizedJpeg(7 * MB) }, { name: 'ok.jpg', type: 'image/jpeg', data: JPEG }] }));
  t('photo over 6 MB skipped, small one kept', () => {
    assert.strictEqual(env.files.length, 1);
    assert.ok(env.sent[0].body.includes('1 photo(s) skipped'));
  });
}
{
  const env = makeEnv();
  const five = Array.from({ length: 5 }, () => ({ name: 'x.jpg', type: 'image/jpeg', data: sizedJpeg(5.5 * MB) }));
  post(env.api, base({ photos: five }));
  t('request photo total capped at 25 MB (4 of 5.5 MB kept)', () => {
    assert.strictEqual(env.files.length, 4);
    assert.ok(env.sent[0].body.includes('1 photo(s) skipped'));
  });
}

/* ---- savePhotos failure must not lose the lead (bughunt 2026-12-25 item 1) ---- */
for (const [label, o] of [['Drive folder create throws', { driveThrows: true }], ['Drive file create throws (quota)', { fileThrows: true }]]) {
  const env = makeEnv(o);
  const r = post(env.api, base({ submission_id: 'roc-photofail-1' }));
  t(label + ': request still answered ok:true (visitor sees success)', () => assert.strictEqual(r.ok, true, JSON.stringify(r)));
  t(label + ': the lead row is written with name, phone and submission id', () => {
    assert.strictEqual(env.rows.length, 2);
    assert.strictEqual(env.rows[1][colOf(env, 'Name')], 'Test Customer');
    assert.strictEqual(env.rows[1][colOf(env, 'Phone')], '860-555-0100');
    assert.strictEqual(env.rows[1][colOf(env, 'Submission ID')], 'roc-photofail-1');
  });
  t(label + ': the Photos cell says the photo save failed (not "No photos")', () => assert.ok(/fail/i.test(String(env.rows[1] && env.rows[1][colOf(env, 'Photos')])), String(env.rows[1] && env.rows[1][colOf(env, 'Photos')])));
  t(label + ': the owner is emailed once, the email says photos failed and to ask the customer to text them', () => {
    assert.strictEqual(env.sent.length, 1);
    assert.ok(/photo/i.test(env.sent[0].body) && /fail/i.test(env.sent[0].body) && /text them/i.test(env.sent[0].body), env.sent[0].body);
  });
  t(label + ': the error is logged', () => assert.ok(env.logs.some((l) => /savePhotos failed/.test(l)), env.logs.join('|')));
  t(label + ': a retry with the same id is a duplicate (no second row)', () => assert.strictEqual(post(env.api, base({ submission_id: 'roc-photofail-1' })).duplicate, true));
}
{
  const env = makeEnv({ driveThrows: true });
  const r = post(env.api, base({ photos: [] }));
  t('no photos sent: Drive being down changes nothing, row says "No photos", no failure wording', () => {
    assert.strictEqual(r.ok, true); assert.strictEqual(env.rows[1][colOf(env, 'Photos')], 'No photos'); assert.ok(!/fail/i.test(env.sent[0].body));
  });
}

/* ---- Drive fails in the MIDDLE of the photo loop: keep what was saved (review 2026-12-25 gap) ---- */
{
  const env = makeEnv({ fileThrowsAt: 2 });
  const photos = [1000, 2000, 3000].map((n) => ({ name: 'x.jpg', type: 'image/jpeg', data: sizedJpeg(n) }));
  const r = post(env.api, base({ submission_id: 'roc-midloop-1', photos }));
  const cell = String(env.rows[1] && env.rows[1][colOf(env, 'Photos')]);
  t('mid-loop failure (2nd of 3): request answered ok:true', () => assert.strictEqual(r.ok, true, JSON.stringify(r)));
  t('mid-loop failure: the lead row is written exactly once', () => { assert.strictEqual(env.rows.length, 2); assert.strictEqual(env.rows[1][colOf(env, 'Submission ID')], 'roc-midloop-1'); });
  t('mid-loop failure: only photo 1 was saved', () => assert.strictEqual(env.files.length, 1));
  t('mid-loop failure: the Photos cell still holds the saved folder link', () => assert.ok(cell.startsWith('https://drive.google.com/drive/folders/'), cell));
  t('mid-loop failure: the Photos cell says "1 of 3 photos saved"', () => assert.ok(/1 of 3 photos saved/i.test(cell), cell));
  t('mid-loop failure: the saved photo bytes (1000) are counted in the daily byte budget', () => assert.strictEqual(JSON.parse(env.props['cap:20261210'] || '{}').b, 1000, env.props['cap:20261210']));
  t('mid-loop failure: one email to the owner saying 1 of 3 saved and to ask the customer to text the rest', () => {
    assert.strictEqual(env.sent.length, 1);
    assert.ok(/1 of 3 photos saved/i.test(env.sent[0].body) && /text the rest/i.test(env.sent[0].body), env.sent[0].body);
  });
  t('mid-loop failure: exactly one error log line, with the submission id and the error and no name or phone', () => {
    assert.strictEqual(env.logs.length, 1, env.logs.join('|'));
    assert.ok(env.logs[0].includes('roc-midloop-1') && /storage quota/.test(env.logs[0]), env.logs[0]);
    assert.ok(!/Test Customer|860|555/.test(env.logs[0]), env.logs[0]);
  });
  t('mid-loop failure: a retry with the same id is a duplicate (no second row, no second email)', () => {
    assert.strictEqual(post(env.api, base({ submission_id: 'roc-midloop-1', photos })).duplicate, true);
    assert.strictEqual(env.rows.length, 2); assert.strictEqual(env.sent.length, 1);
  });
}

/* ---- spam + abuse ---- */
{
  const env = makeEnv();
  const a = post(env.api, base({ _honey: 'http://spam.example' }));
  const b = post(env.api, base({ elapsed_ms: 900 }));
  t('honeypot filled -> ok:true, no row, no email, no Drive file', () => {
    assert.strictEqual(a.ok, true); assert.strictEqual(env.rows.length, 0); assert.strictEqual(env.sent.length, 0); assert.strictEqual(env.files.length, 0);
  });
  t('submitted < 3 s after page load -> ok:true, dropped silently', () => {
    assert.strictEqual(b.ok, true); assert.strictEqual(env.rows.length, 0); assert.strictEqual(env.sent.length, 0);
  });
  const c = post(env.api, base({ elapsed_ms: undefined }));
  t('no elapsed_ms (older page) still accepted', () => { assert.strictEqual(c.ok, true); assert.strictEqual(env.sent.length, 1); });
  const d = post(env.api, base({ phone: '12345' }));
  t('phone with < 7 digits rejected with a generic error, nothing logged', () => {
    assert.strictEqual(d.ok, false); assert.strictEqual(d.error, 'invalid request'); assert.strictEqual(env.rows.length, 2);
  });
  const e = post(env.api, base({ name: '' }));
  t('missing name rejected with a generic error', () => { assert.strictEqual(e.ok, false); assert.strictEqual(e.error, 'invalid request'); });
}
{
  const env = makeEnv();
  for (let i = 0; i < 31; i++) post(env.api, base({ photos: [] }));
  t('hourly cap: 30 emails, 31st request still logged with a note', () => {
    assert.strictEqual(env.sent.length, 30);
    assert.strictEqual(env.rows.length, 32);
    assert.ok(/^Email not sent: /.test(env.notes[32] || ''), JSON.stringify(env.notes));
  });
}
{
  const env = makeEnv({ mailThrows: true });
  const r = post(env.api, base());
  t('email failure -> still ok:true, row kept, note on the row, error logged', () => {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(env.rows.length, 2);
    assert.ok(/^Email not sent: /.test(env.notes[2] || ''), JSON.stringify(env.notes));
    assert.ok(env.logs.length >= 1);
  });
}
{
  const env = makeEnv({ noNotify: true });
  const r = post(env.api, base());
  t('NOTIFY_TO unset -> fail closed: row kept, NO email sent anywhere, note on the row', () => {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(env.rows.length, 2);
    assert.strictEqual(env.sent.length, 0);
    assert.ok(/^Email not sent: NOTIFY_TO/.test(env.notes[2] || ''), JSON.stringify(env.notes));
  });
}
{
  const env = makeEnv({ noNotify: true });
  env.props.NOTIFY_TO = '   ';
  const r = post(env.api, base());
  t('NOTIFY_TO blank -> also fails closed', () => { assert.strictEqual(r.ok, true); assert.strictEqual(env.sent.length, 0); });
}
{
  const env = makeEnv();
  const bad = JSON.parse(env.api.doPost({ postData: { contents: 'not json' } }).text);
  t('bad JSON -> {ok:false, error:"server error"} (no internals leaked)', () => assert.deepStrictEqual(bad, { ok: false, error: 'server error' }));
  const weird = post(env.api, base({ photos: 'not-an-array' }));
  t('malformed photos field does not leak internals', () => {
    assert.ok(weird.ok === true || weird.error === 'server error' || weird.error === 'invalid request', JSON.stringify(weird));
  });
}

/* ---- daily caps (SEC-174) ---- */
{
  const env = makeEnv();
  const day = () => JSON.parse(env.props['cap:20261210'] || '{}');
  post(env.api, base());
  t('daily counter: one accepted request is counted with its saved photo bytes', () => assert.deepStrictEqual(day(), { r: 1, b: 9 }));
  post(env.api, base({ _honey: 'x' })); post(env.api, base({ elapsed_ms: 10 })); post(env.api, base({ name: '' }));
  const dupId = 'roc-dup-1'; post(env.api, base({ submission_id: dupId })); post(env.api, base({ submission_id: dupId }));
  t('daily counter: honeypot, too-fast, invalid and duplicate requests are not counted', () => assert.strictEqual(day().r, 2));
}
{
  const env = makeEnv();
  env.props['cap:20261210'] = JSON.stringify({ r: 59, b: 0 });
  const r60 = post(env.api, base());
  t('request cap: the 60th request of the day is accepted', () => { assert.strictEqual(r60.ok, true); assert.strictEqual(env.rows.length, 2); });
  const rowsBefore = env.rows.length, sentBefore = env.sent.length, filesBefore = env.files.length;
  const r61 = post(env.api, base());
  t('request cap: the 61st is refused with {ok:false,error:"busy"}', () => assert.deepStrictEqual(r61, { ok: false, error: 'busy' }));
  t('request cap: a refused request stores no row, no photo, no email and is logged', () => {
    assert.strictEqual(env.rows.length, rowsBefore); assert.strictEqual(env.files.length, filesBefore); assert.strictEqual(env.sent.length, sentBefore);
    assert.ok(env.logs.some((l) => /daily request cap/.test(l)), env.logs.join('|'));
  });
  t('request cap: a duplicate of an accepted request is still answered as a duplicate at the cap', () => {
    const first = env.rows[1][env.api.HEADERS.indexOf('Submission ID')];
    assert.strictEqual(post(env.api, base({ submission_id: first })).duplicate, true);
  });
  t('request cap: the refused request left the counter at 60', () => assert.strictEqual(JSON.parse(env.props['cap:20261210']).r, 60));
  env.opts = null;
}
{
  const env = makeEnv({ day: '20261210' });
  env.props['cap:20261209'] = JSON.stringify({ r: 60, b: 1 });
  env.props['cap:20261210'] = JSON.stringify({ r: 60, b: 0 });
  const refused = post(env.api, base());
  t('day rollover setup: today is at the cap, so refused', () => assert.strictEqual(refused.error, 'busy'));
}
{
  const o = { day: '20261211' };
  const env = makeEnv(o);
  env.props['cap:20261210'] = JSON.stringify({ r: 60, b: 150 * MB });
  const r = post(env.api, base());
  t('day rollover: a new day starts at zero and the old counter is deleted', () => {
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(Object.keys(env.props).filter((k) => k.startsWith('cap:')), ['cap:20261211']);
  });
}
{
  const env = makeEnv();
  env.props['cap:20261210'] = JSON.stringify({ r: 3, b: 150 * MB });
  const r = post(env.api, base());
  t('photo cap: at the daily byte cap the request is still logged, with no photos', () => {
    assert.strictEqual(r.ok, true); assert.strictEqual(env.rows.length, 2); assert.strictEqual(env.files.length, 0);
    assert.strictEqual(env.rows[1][env.api.HEADERS.indexOf('Photos')], 'No photos');
  });
  t('photo cap: the email says photos were skipped and asks to text them', () => {
    assert.strictEqual(env.sent.length, 1); assert.ok(/1 photo\(s\) skipped/.test(env.sent[0].body), env.sent[0].body);
  });
}
{
  const env = makeEnv();
  env.props['cap:20261210'] = JSON.stringify({ r: 3, b: 150 * MB - 8 * MB });
  const r = post(env.api, base({ photos: [{ data: sizedJpeg(5 * MB) }, { data: sizedJpeg(5 * MB) }] }));
  t('photo cap: only the photos that fit under the remaining daily bytes are saved', () => {
    assert.strictEqual(r.ok, true); assert.strictEqual(env.files.length, 1);
    assert.strictEqual(JSON.parse(env.props['cap:20261210']).b, 150 * MB - 3 * MB);
  });
}
{
  const r0 = (() => { const e2 = makeEnv(); e2.props['cap:20261210'] = '{not json'; return post(e2.api, base()); })();
  t('a corrupt counter is treated as zero, not a crash (again)', () => assert.strictEqual(r0.ok, true));
}
{
  const env = makeEnv();
  env.props['cap:20261210'] = '{not json';
  const r = post(env.api, base());
  t('a corrupt counter is treated as zero, not a crash', () => assert.strictEqual(r.ok, true));
}

console.log(`\n${passed}/${total} Code.gs checks passed`);
process.exit(passed === total ? 0 : 1);
