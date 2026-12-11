// Node harness for apps-script/Code.gs with stubbed Google services.  Run: node tests/test_code_gs.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');

function makeEnv() {
  const rows = [];
  const sent = [];
  const files = [];
  const cache = {};
  const props = {};
  let folderSeq = 0;
  const folder = (name) => ({
    id: 'f' + (++folderSeq), name,
    getId() { return this.id; },
    getUrl() { return 'https://drive.google.com/drive/folders/' + this.id; },
    createFolder(n) { return folder(n); },
    createFile(blob) { files.push(blob); return { getUrl: () => 'https://drive.google.com/file/d/' + files.length }; },
  });
  const sheet = {
    getLastRow: () => rows.length,
    appendRow: (r) => rows.push(r),
    getRange: (r, c, nr, nc) => ({
      setFontWeight() {},
      getValues: () => rows.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc)),
    }),
    setFrozenRows() {},
    getParent: () => ({ getUrl: () => 'https://docs.google.com/spreadsheets/d/TEST' }),
  };
  const g = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: () => sheet, insertSheet: () => sheet }) },
    DriveApp: { createFolder: (n) => folder(n), getFolderById: () => { throw new Error('gone'); } },
    MailApp: { sendEmail: (to, subject, body, opts) => sent.push({ to, subject, body, opts }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache[k] || null, put: (k, v) => { cache[k] = v; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }),
    },
    Utilities: {
      formatDate: () => '2026-12-10 2300',
      base64Decode: (s) => Array.from(Buffer.from(s, 'base64')),
      newBlob: (bytes, type, name) => ({ bytes, type, name }),
    },
  };
  const names = Object.keys(g);
  const api = new Function(...names, src + '\nreturn {doPost, doGet, HEADERS, NOTIFY_TO};')(...names.map((n) => g[n]));
  return { api, rows, sent, files, cache, props };
}

const post = (api, obj) => JSON.parse(api.doPost({ postData: { contents: JSON.stringify(obj) } }).text);
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).toString('base64');
const base = {
  submission_id: 'roc-abc-123', submitted_at: '2026-12-10T23:00:00Z', name: '  Test Customer ', phone: '860-555-0100',
  artist: 'Selene', session: 'Full Day', estimate: '$1,080 – $1,620', discount: 'Yes — veteran / college student (10%)',
  preferred_days: 'Tue, Sat', placement: '=HYPERLINK("http://evil")', size: 'Palm-size or smaller', budget: '$300 – $600',
  idea: 'x'.repeat(5000), page_url: 'https://roctattoos.com/', photos: [{ name: 'wolf.jpg', type: 'image/jpeg', data: jpeg }],
};

let passed = 0;
function t(name, fn) { fn(); passed++; console.log('PASS ' + name); }

const env = makeEnv();
const r1 = post(env.api, base);
t('doPost returns ok + id', () => assert.deepStrictEqual(r1, { ok: true, id: 'roc-abc-123' }));
t('header row then one data row', () => { assert.strictEqual(env.rows.length, 2); assert.deepStrictEqual(env.rows[0], env.api.HEADERS); });
const row = env.rows[1];
const col = (h) => row[env.api.HEADERS.indexOf(h)];
t('columns line up', () => {
  assert.strictEqual(row.length, 15);
  assert.ok(col('Received') instanceof Date);
  assert.strictEqual(col('Name'), 'Test Customer');
  assert.strictEqual(col('Phone'), '860-555-0100');
  assert.strictEqual(col('Artist'), 'Selene');
  assert.strictEqual(col('Session'), 'Full Day');
  assert.strictEqual(col('Estimate'), '$1,080 – $1,620');
  assert.strictEqual(col('Preferred days'), 'Tue, Sat');
  assert.strictEqual(col('Budget'), '$300 – $600');
  assert.ok(String(col('Photos')).startsWith('https://drive.google.com/drive/folders/'));
  assert.strictEqual(col('Submission ID'), 'roc-abc-123');
});
t('formula injection guarded', () => assert.ok(col('Placement').startsWith("'=")));
t('idea capped at 4000 chars', () => assert.strictEqual(col('Idea').length, 4000));
t('photo saved to Drive', () => assert.strictEqual(env.files.length, 1));
t('one email, only to roc_tattoos@hotmail.com', () => {
  assert.strictEqual(env.sent.length, 1);
  assert.strictEqual(env.sent[0].to, 'roc_tattoos@hotmail.com');
  assert.strictEqual(env.api.NOTIFY_TO, 'roc_tattoos@hotmail.com');
});
t('email has subject, attachment and sheet link', () => {
  const m = env.sent[0];
  assert.ok(m.subject.startsWith('New session request: Test Customer — Selene, Full Day'));
  assert.strictEqual(m.opts.attachments.length, 1);
  assert.ok(m.body.includes('docs.google.com/spreadsheets'));
  assert.ok(m.opts.htmlBody.includes('Tue, Sat'));
});
const r2 = post(env.api, base);
t('duplicate submission_id ignored (cache)', () => {
  assert.strictEqual(r2.duplicate, true); assert.strictEqual(env.rows.length, 2); assert.strictEqual(env.sent.length, 1);
});
// Same id, cache cleared -> sheet column check still catches it
for (const k of Object.keys(env.cache)) delete env.cache[k];
const r3 = post(env.api, base);
t('duplicate submission_id ignored (sheet column)', () => {
  assert.strictEqual(r3.duplicate, true); assert.strictEqual(env.rows.length, 2); assert.strictEqual(env.sent.length, 1);
});
const r4 = post(env.api, { ...base, submission_id: 'roc-no-photos', photos: [] });
t('request without photos still logs + emails, no attachments', () => {
  assert.strictEqual(r4.ok, true); assert.strictEqual(env.rows.length, 3); assert.strictEqual(env.sent.length, 2);
  assert.ok(!env.sent[1].opts.attachments);
  assert.strictEqual(env.rows[2][env.api.HEADERS.indexOf('Photos')], 'No photos');
});
const bad = JSON.parse(env.api.doPost({ postData: { contents: 'not json' } }).text);
t('bad JSON -> ok:false', () => assert.strictEqual(bad.ok, false));
const miss = post(env.api, { ...base, submission_id: 'roc-x', name: '' });
t('missing name -> ok:false, nothing sent', () => { assert.strictEqual(miss.ok, false); assert.strictEqual(env.sent.length, 2); });
t('doGet health check', () => assert.strictEqual(env.api.doGet().text, 'Roc Tattoos form endpoint OK'));
console.log(`\n${passed}/14 Code.gs checks passed`);
