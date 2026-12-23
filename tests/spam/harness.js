// Fake Google services for apps-script/Code.gs. Invented data only. No network, no timers.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'apps-script', 'Code.gs'), 'utf8');

function makeEnv(opts = {}) {
  const tabs = {};            // sheet name -> rows
  const sent = [];
  const cache = {};
  const props = Object.assign({}, opts.props);
  const logs = [];
  const fetches = [];
  let now = opts.now || Date.UTC(2026, 11, 10, 23, 0, 0);
  const makeSheet = (rows) => ({
    getLastRow: () => rows.length,
    appendRow: (r) => rows.push(r),
    getRange: (r, c, nr = 1, nc = 1) => ({
      setFontWeight() { return this; }, setNote() { return this; },
      getValues: () => rows.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc)),
    }),
    setFrozenRows() {},
    getParent: () => ({ getUrl: () => 'https://docs.google.com/spreadsheets/d/TEST' }),
  });
  const sheetNamed = (n) => { if (!tabs[n]) tabs[n] = { rows: [], sheet: null }; if (!tabs[n].sheet) tabs[n].sheet = makeSheet(tabs[n].rows); return tabs[n].sheet; };
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  const g = {
    Date: FakeDate,
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: sheetNamed, insertSheet: sheetNamed }) },
    DriveApp: { createFolder: () => ({ getId: () => 'f1', getUrl: () => 'https://drive.example/f1', createFolder: () => ({ getUrl: () => 'https://drive.example/f2', createFile: () => ({ getUrl: () => 'https://drive.example/file' }) }) }), getFolderById: () => { throw new Error('gone'); } },
    MailApp: { sendEmail: (to, subject, body, o) => { sent.push({ to, subject, body, o }); } },
    CacheService: { getScriptCache: () => ({ get: (k) => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = String(v); } }) },
    LockService: { getScriptLock: () => ({ waitLock() { if (opts.lockBusy) throw new Error('busy'); }, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }) },
    UrlFetchApp: { fetch: (url, o) => {
      fetches.push({ url, o });
      if (opts.fetchThrows) throw new Error('network down');
      return { getContentText: () => JSON.stringify({ success: (opts.verify || (() => true))(o.payload) }) };
    } },
    Utilities: {
      formatDate: (d) => new RealDate(d).toISOString().slice(0, 13).replace(/\D/g, ''),
      base64Decode: (s) => Array.from(Int8Array.from(Buffer.from(s, 'base64'))),
      newBlob: (bytes, type, name) => ({ bytes, type, name }),
    },
    console: { log() {}, info() {}, warn() {}, error: (...a) => logs.push(a.join(' ')) },
  };
  const names = Object.keys(g);
  const code = src.replace(/^var TURNSTILE_ENABLED = false;/m, 'var TURNSTILE_ENABLED = ' + (opts.turnstile ? 'true' : 'false') + ';');
  const api = new Function(...names, code + '\nreturn {doPost, doGet, HEADERS, DROP_HEADERS};')(...names.map((n) => g[n]));
  return {
    api, sent, cache, props, logs, fetches,
    requests: () => (tabs.Requests ? tabs.Requests.rows : []),
    dropped: () => (tabs.Dropped ? tabs.Dropped.rows : []),
    advance: (ms) => { now += ms; },
  };
}

let seq = 0;
// A believable booking, all invented. `n` makes phone and idea unique unless overridden.
function good(over = {}) {
  const n = ++seq;
  return Object.assign({
    submission_id: 'roc-test-' + n, elapsed_ms: 45000, _honey: '', visitor_id: 'v-' + n,
    name: 'Pat Example', phone: '860-555-' + String(1000 + n), artist: 'Selene', session: 'Full Day',
    estimate: '$1,200 – $1,800', discount: 'No', preferred_days: 'Tue, Sat', placement: 'Forearm',
    size: 'Palm-size or smaller', budget: '$300 – $600', idea: 'A wolf in black and grey, idea number ' + n,
    page_url: 'https://roctattoos.com/', photos: [],
  }, over);
}
const post = (env, obj) => JSON.parse(env.api.doPost({ postData: { contents: JSON.stringify(obj) } }).text);
module.exports = { makeEnv, good, post };
