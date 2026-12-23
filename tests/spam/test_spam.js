// Spam protection tests for apps-script/Code.gs.  Run: node tests/spam/test_spam.js
// Invented data, fake Google services, no network. Expectations are written by hand from the spec.
const assert = require('assert');
const { makeEnv, good, post } = require('./harness');

let passed = 0, total = 0;
function t(name, fn) { total++; try { fn(); passed++; console.log('PASS ' + name); } catch (e) { console.log('FAIL ' + name + '  — ' + (e && e.message)); } }
const dropReason = (env) => String((env.dropped().slice(-1)[0] || [])[1] || '');

/* a normal booking still works */
{
  const env = makeEnv();
  const r = post(env, good());
  t('a normal booking is saved and emailed', () => { assert.strictEqual(r.ok, true); assert.strictEqual(env.requests().length, 2); assert.strictEqual(env.sent.length, 1); assert.strictEqual(env.dropped().length, 0); });
}

/* honeypot */
{
  const env = makeEnv();
  const r = post(env, good({ _honey: 'hello' }));
  t('honeypot: ok:true to the bot, nothing saved or emailed, one Dropped row saying why', () => {
    assert.deepStrictEqual(r, { ok: true });
    assert.strictEqual(env.requests().length, 0); assert.strictEqual(env.sent.length, 0);
    assert.strictEqual(env.dropped().length, 2); // header + 1
    assert.deepStrictEqual(env.dropped()[0], env.api.DROP_HEADERS);
    assert.strictEqual(dropReason(env), 'honeypot filled');
  });
}

/* time trap */
{
  const env = makeEnv();
  post(env, good({ elapsed_ms: 1200 }));
  t('time trap: 1.2 s is dropped and logged', () => { assert.strictEqual(env.requests().length, 0); assert.strictEqual(dropReason(env), 'submitted too fast'); });
  post(env, good({ elapsed_ms: 'abc' }));
  t('time trap: non-numeric elapsed_ms is dropped', () => assert.strictEqual(env.requests().length, 0));
  post(env, good({ elapsed_ms: 3000 }));
  t('time trap: exactly 3 s passes', () => assert.strictEqual(env.requests().length, 2));
  const d = good(); delete d.elapsed_ms;
  post(env, d);
  t('missing elapsed_ms is accepted by default (old cached pages)', () => assert.strictEqual(env.requests().length, 3));
}
{
  const env = makeEnv();
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'apps-script', 'Code.gs'), 'utf8');
  t('REQUIRE_ELAPSED ships as false (Noah turns it on later)', () => assert.ok(/var REQUIRE_ELAPSED = false;/.test(src)));
}

/* validation */
{
  const cases = [
    ['name too short', { name: 'A' }], ['name with no letter', { name: '1234' }], ['name as an array', { name: ['Pat'] }],
    ['name over 100 chars', { name: 'x'.repeat(101) }], ['phone with letters', { phone: 'call me maybe 5555555' }],
    ['phone with 16 digits', { phone: '1234567890123456' }], ['phone 6 digits', { phone: '123456' }],
    ['idea missing', { idea: '' }], ['idea as an object', { idea: { a: 1 } }], ['bad submission id', { submission_id: 'a b!' }],
    ['photos not a list', { photos: 'x' }], ['no submission id', { submission_id: undefined }],
  ];
  for (const [label, over] of cases) {
    const env = makeEnv();
    const r = post(env, good(over));
    t('validation rejects: ' + label, () => {
      assert.deepStrictEqual(r, { ok: false, error: 'invalid request' });
      assert.strictEqual(env.requests().length, 0); assert.strictEqual(env.sent.length, 0);
      assert.ok(/^invalid: /.test(dropReason(env)), dropReason(env));
    });
  }
  const env = makeEnv();
  const arr = JSON.parse(env.api.doPost({ postData: { contents: '[1,2]' } }).text);
  t('a JSON array body is rejected', () => assert.deepStrictEqual(arr, { ok: false, error: 'invalid request' }));
  t('name with accents and a phone with +1 (xxx) are accepted', () => {
    const e2 = makeEnv();
    assert.strictEqual(post(e2, good({ name: 'José Núñez', phone: '+1 (860) 555-0101' })).ok, true);
    assert.strictEqual(e2.requests().length, 2);
  });
}

/* link and keyword filter */
{
  const dropped = [
    ['link in the name', { name: 'Buy now www.spam-example.com' }],
    ['bare domain in the name', { name: 'cheapstuff.xyz' }],
    ['link in placement', { placement: 'http://spam.example/x' }],
    ['two links in the idea', { idea: 'see https://a.example/1 and https://b.example/2' }],
    ['html anchor in the idea', { idea: '<a href="x">tattoo</a> ' }],
    ['strong spam word alone (seo)', { idea: 'We offer SEO for your tattoo shop' }],
    ['link plus a weak word', { idea: 'join my crypto group https://t.example/abc' }],
    ['two weak words', { idea: 'bitcoin casino telegram' }],
    ['strong word hidden with zero-width chars around a link', { idea: 'guest post \u200B http://x.example' }],
  ];
  for (const [label, over] of dropped) {
    const env = makeEnv();
    const r = post(env, good(over));
    t('filter drops silently: ' + label, () => {
      assert.deepStrictEqual(r, { ok: true }); assert.strictEqual(env.requests().length, 0); assert.strictEqual(env.sent.length, 0);
      assert.ok(/^(link|link\/keyword)/.test(dropReason(env)), dropReason(env));
    });
  }
  const kept = [
    ['one reference link', { idea: 'Like this one https://pinterest.example/pin/1 but in black and grey' }],
    ['one weak word (bitcoin tattoo)', { idea: 'A small bitcoin symbol on the wrist' }],
    ['an email address in the name is not a link', { name: 'Eve victim@example.com' }],
    ['a normal idea with a period and dots', { idea: 'Mr. Smith wants a rose... maybe two roses. St. Louis style.' }],
    ['the word "seo" inside another word', { idea: 'Seoul skyline, Raseone' }],
  ];
  for (const [label, over] of kept) {
    const env = makeEnv();
    const r = post(env, good(over));
    t('filter keeps: ' + label, () => { assert.strictEqual(r.ok, true); assert.strictEqual(env.requests().length, 2, dropReason(env)); });
  }
}

/* rate limits */
{
  const env = makeEnv();
  const phone = '860-555-7777';
  const results = [1, 2, 3, 4].map((i) => post(env, good({ phone, idea: 'unique idea ' + i })));
  t('same phone: 3 accepted per 6 h, 4th dropped silently and logged', () => {
    assert.ok(results.every((r) => r.ok === true));
    assert.strictEqual(env.requests().length - 1, 3); assert.strictEqual(env.sent.length, 3);
    assert.ok(/same phone/.test(dropReason(env)), dropReason(env));
  });
  t('same phone written differently ((860) 555-7777) counts as the same phone', () => {
    post(env, good({ phone: '(860) 555 7777', idea: 'another unique idea' }));
    assert.strictEqual(env.requests().length - 1, 3);
  });
  env.advance(6 * 3600 * 1000 + 1000);
  post(env, good({ phone, idea: 'after the window' }));
  t('same phone is allowed again after 6 h', () => assert.strictEqual(env.requests().length - 1, 4));
}
{
  const env = makeEnv();
  [1, 2, 3].forEach((i) => post(env, good({ idea: 'same text everywhere', phone: '860-555-90' + i })));
  t('same idea text: 2 per window, 3rd dropped even with a new phone', () => { assert.strictEqual(env.requests().length - 1, 2); assert.ok(/same idea/.test(dropReason(env))); });
}
{
  const env = makeEnv();
  for (let i = 1; i <= 6; i++) post(env, good({ visitor_id: 'v-same' }));
  t('same browser id: 5 per window, 6th dropped', () => { assert.strictEqual(env.requests().length - 1, 5); assert.ok(/browser id/.test(dropReason(env))); });
}
{
  const env = makeEnv();
  for (let i = 1; i <= 62; i++) post(env, good());
  t('all visitors: 60 accepted per hour, the rest dropped and logged', () => { assert.strictEqual(env.requests().length - 1, 60); assert.strictEqual(env.dropped().length - 1, 2); assert.ok(/hourly cap/.test(dropReason(env))); });
}
{
  const env = makeEnv();
  const d = good({ phone: '860-555-4444' });
  post(env, d); post(env, Object.assign({}, d, { submission_id: 'roc-other-' + 1 }));
  const retry = post(env, d);
  t('a retry of the same submission_id is a duplicate, not a rate-limit hit', () => assert.strictEqual(retry.duplicate, true));
  t('a post refused by one window does not use up the others', () => {
    const e2 = makeEnv();
    const same = good({ idea: 'only the text repeats' });
    post(e2, same); post(e2, good({ idea: 'only the text repeats' }));
    post(e2, good({ idea: 'only the text repeats', visitor_id: 'v-x' })); // refused: idea window full
    const list = JSON.parse(e2.cache['rl:v:v-x'] || '[]');
    assert.strictEqual(list.length, 0);
  });
}

/* drop log is bounded and safe */
{
  const env = makeEnv();
  for (let i = 0; i < 130; i++) post(env, good({ _honey: 'x' }));
  t('drop log: at most 100 rows an hour (flood cannot fill the sheet)', () => assert.strictEqual(env.dropped().length - 1, 100));
  const e2 = makeEnv();
  post(e2, good({ _honey: 'x', name: '=HYPERLINK("http://x")', idea: '@evil' + 'y'.repeat(300) }));
  t('drop log: formulas are neutralised and text is cut short', () => {
    const row = e2.dropped()[1];
    assert.strictEqual(row[2][0], "'"); assert.strictEqual(row[4][0], "'"); assert.ok(row[4].length <= 122);
  });
  const e3 = makeEnv({ lockBusy: true });
  const r = post(e3, good({ _honey: 'x' }));
  t('drop with a busy lock still answers ok:true and logs an error', () => { assert.deepStrictEqual(r, { ok: true }); assert.ok(e3.logs.length >= 1); });
}

/* Turnstile scaffold */
{
  const env = makeEnv();
  post(env, good());
  t('Turnstile OFF by default: no verification call, no token needed', () => { assert.strictEqual(env.fetches.length, 0); assert.strictEqual(env.requests().length, 2); });
}
{
  const env = makeEnv({ turnstile: true, props: { TURNSTILE_SECRET: 'fake-secret' }, verify: (pl) => pl.response === 'good-token' });
  const missing = post(env, good());
  t('Turnstile ON: missing token dropped silently + logged', () => { assert.deepStrictEqual(missing, { ok: true }); assert.strictEqual(env.requests().length, 0); assert.strictEqual(dropReason(env), 'turnstile failed'); assert.strictEqual(env.fetches.length, 0); });
  post(env, good({ turnstile_token: 'bad-token' }));
  t('Turnstile ON: rejected token dropped', () => assert.strictEqual(env.requests().length, 0));
  post(env, good({ turnstile_token: 'good-token' }));
  t('Turnstile ON: valid token accepted; the call carries the secret and the token', () => {
    assert.strictEqual(env.requests().length, 2);
    const f = env.fetches.slice(-1)[0];
    assert.strictEqual(f.url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    assert.strictEqual(f.o.payload.secret, 'fake-secret'); assert.strictEqual(f.o.payload.response, 'good-token');
  });
}
{
  const env = makeEnv({ turnstile: true, props: { TURNSTILE_SECRET: 'fake-secret' }, fetchThrows: true });
  post(env, good({ turnstile_token: 't' }));
  t('Turnstile ON but Cloudflare unreachable: booking still goes through (fail open) and an error is logged', () => { assert.strictEqual(env.requests().length, 2); assert.ok(env.logs.length >= 1); });
  const e2 = makeEnv({ turnstile: true });
  post(e2, good({ turnstile_token: 't' }));
  t('Turnstile ON but no secret saved: booking goes through, error logged', () => { assert.strictEqual(e2.requests().length, 2); assert.ok(e2.logs.some((l) => /TURNSTILE_SECRET/.test(l))); });
}
{
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'apps-script', 'Code.gs'), 'utf8');
  t('Code.gs ships with TURNSTILE_ENABLED = false', () => assert.ok(/^var TURNSTILE_ENABLED = false;/m.test(src)));
  t('no key or secret is written in Code.gs', () => assert.ok(!/0x4[A-Za-z0-9_-]{10,}|secret\s*[:=]\s*'[A-Za-z0-9]/.test(src)));
}

console.log(`\n${passed}/${total} spam checks passed`);
process.exit(passed === total ? 0 : 1);
