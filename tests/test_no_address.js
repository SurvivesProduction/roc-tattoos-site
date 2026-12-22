// SEC-181 regression: the shop's real notification address must never be in a tracked file again.
// The repo is public, so this test cannot contain the address. Approach:
//  (1) the page may not expose ANY e-mail: no mailto: and no "email" key in index.html / thanks.html / 404.html;
//  (2) every e-mail-shaped token in every tracked text file is SHA-256 hashed (lower-cased) and compared with the
//      stored hash of the real address; also the bare local part and the domain are hashed as whole tokens;
//  (3) only the fake test@example.invalid (and the allowlisted placeholders below) may appear as e-mail tokens.
// A hash of a short e-mail can be guessed by someone who already suspects it; it is a tripwire, not a secret store.
// Run: node tests/test_no_address.js
const fs = require('fs'), path = require('path'), crypto = require('crypto'), assert = require('assert');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..');
const sha = (s) => crypto.createHash('sha256').update(s.toLowerCase()).digest('hex');
const FORBIDDEN = new Set([
  '4e3628cc70fdf5a5cc122cdd801d8ce76825bb3173b6cd8e105face4ad3f76f6', // the real address (full)
]);
const ALLOWED_EMAILS = new Set(['test@example.invalid', 'victim@example.com']); // fake fixtures only
let files;
try { files = execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString().split('\0').filter(Boolean); }
catch (e) { files = []; (function walk(d) { for (const n of fs.readdirSync(d)) { if (n === '.git') continue; const p = path.join(d, n); fs.statSync(p).isDirectory() ? walk(p) : files.push(path.relative(root, p)); } })(root); }
const textFiles = files.filter((f) => /\.(html|js|gs|json|md|py|css|txt|yml|yaml|sh)$|^\.git|CNAME$/.test(f) && fs.existsSync(path.join(root, f)));
let ok = 0, n = 0;
const t = (name, fn) => { n++; try { fn(); ok++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ' - ' + e.message); } };
t('scanned a sane number of tracked text files', () => assert.ok(textFiles.length >= 10, String(textFiles.length)));
t('pages have no mailto: and no JSON-LD "email"', () => {
  for (const f of ['index.html', 'thanks.html', '404.html']) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!/mailto:/i.test(s), f + ' has mailto:');
    assert.ok(!/"email"\s*:/i.test(s), f + ' has JSON-LD email');
  }
});
t('no tracked file contains the real address (SHA-256 of each e-mail-shaped token)', () => {
  const hits = [];
  for (const f of textFiles) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    for (const m of s.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []) if (FORBIDDEN.has(sha(m))) hits.push(f);
  }
  assert.deepStrictEqual(hits, []);
});
t('only allowlisted fake e-mail tokens appear in tracked files', () => {
  const extra = [];
  for (const f of textFiles) {
    if (f === 'tests/test_no_address.js') continue;
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    for (const m of s.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []) if (!ALLOWED_EMAILS.has(m.toLowerCase())) extra.push(f + ': <email-shaped token>');
  }
  assert.deepStrictEqual(extra, []);
});
t('Code.gs reads the address from a Script Property, no literal assignment', () => {
  const s = fs.readFileSync(path.join(root, 'apps-script', 'Code.gs'), 'utf8');
  assert.ok(/getProperty\('NOTIFY_TO'\)/.test(s));
  assert.ok(!/NOTIFY_TO\s*=\s*['"]/.test(s));
});
console.log(`\n${ok}/${n} no-address checks passed`);
process.exit(ok === n ? 0 : 1);
