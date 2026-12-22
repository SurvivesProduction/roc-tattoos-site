// Node test: the booking form must only ever go to the Apps Script backend (honeypot + hourly cap).
// No third-party form service in the HTML, no multipart fallback in script.js. Run: node tests/test_no_thirdparty_form.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('index.html'), src = read('script.js');
const form = (html.match(/<form id="booking"[\s\S]*?<\/form>/) || [''])[0];
let ok = 0, n = 0;
const t = (name, fn) => { n++; try { fn(); ok++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + ' - ' + e.message); } };
t('booking form found', () => assert.ok(form.length > 100));
t('form has no external action', () => assert.ok(!/<form[^>]*\saction\s*=\s*["']?https?:/i.test(form)));
t('form has no action at all (never navigates to a third party)', () => assert.ok(!/<form[^>]*\saction\s*=/i.test(form)));
t('no formsubmit anywhere in html/script/config', () => { for (const f of ['index.html', 'script.js', 'config.js', 'thanks.html']) assert.ok(!/formsubmit/i.test(read(f)), f); });
t('no _subject/_template/_next hidden fields', () => assert.ok(!/name="_(subject|template|next)"/.test(form)));
t('honeypot field still present', () => assert.ok(/name="_honey"/.test(form)));
t('script.js has no f-next wiring', () => assert.ok(!/f-next/.test(src)));
t('submit handler always preventDefault before anything else', () => {
  const i = src.indexOf("form.addEventListener('submit'"); assert.ok(i > 0);
  const body = src.slice(i, i + 400);
  assert.ok(/e\.preventDefault\(\)/.test(body.split('const url')[0]), 'preventDefault must come before the endpoint check');
});
t('missing endpoint shows call-us message and does not submit', () => {
  const i = src.indexOf("form.addEventListener('submit'"), blk = src.slice(i, src.indexOf('// Back button'));
  assert.ok(/if \(!url\)/.test(blk) && /call or text us/.test(blk.split('sendToScript')[0]));
});
console.log(`\n${ok}/${n} no-third-party-form checks passed`);
process.exit(ok === n ? 0 : 1);
