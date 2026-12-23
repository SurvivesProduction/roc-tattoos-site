// Browser test for the booking form's spam bits in script.js.  Run: node tests/spam/test_client.js
// Needs Playwright + Chromium. Every outside request is blocked; the endpoint and Turnstile are fakes.
const path = require('path');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..', '..');
const PAGE = 'file://' + path.join(ROOT, 'index.html');
const EP = 'https://script.example.test/exec';

let passed = 0, total = 0;
function t(name, ok, detail) { total++; if (ok) { passed++; console.log('PASS ' + name); } else console.log('FAIL ' + name + '  — ' + (detail || '')); }

async function open(browser, config) {
  const ctx = await browser.newContext();
  const posts = [];
  await ctx.route('**/*', async (route) => {
    const u = route.request().url();
    if (u.endsWith('/config.js')) { // the page's own config.js is replaced by the test's config
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.ROC_ENDPOINT=' + JSON.stringify(EP) + ';' + (config ? 'window.ROC_TURNSTILE=' + JSON.stringify(config) + ';' : '') });
    }
    if (u.startsWith('file://')) return route.continue();
    if (u === EP) { posts.push(JSON.parse(route.request().postData())); return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"ok":true}' }); }
    if (u.startsWith('https://challenges.example.test/')) {
      return route.fulfill({ status: 200, contentType: 'text/javascript', body:
        'window.__resets=0;window.turnstile={render:function(el,o){window.__sitekey=o.sitekey;el.setAttribute("data-fake","1");return "w1"},getResponse:function(){return window.__tok||""},reset:function(){window.__resets++}};' +
        'if(window.rocTurnstileReady)window.rocTurnstileReady();' });
    }
    return route.abort();
  });
  const page = await ctx.newPage();
  await page.goto(PAGE);
  return { page, posts, ctx };
}
async function fill(page) {
  await page.fill('input[name=name]', 'Pat Example');
  await page.fill('input[name=phone]', '860-555-0100');
  await page.fill('textarea[name=idea]', 'A wolf, black and grey');
}
const press = (page) => page.evaluate(() => document.querySelector('#booking').requestSubmit());

(async () => {
  const browser = await chromium.launch();
  {
    const { page, posts, ctx } = await open(browser, undefined);
    await fill(page); await press(page);
    await page.waitForTimeout(300);
    const p = posts[0] || {};
    t('Turnstile OFF by default: no widget box, no script tag', await page.locator('#turnstile-box').count() === 0 && await page.locator('script[src*="turnstile"]').count() === 0);
    t('payload has a visitor_id (v-...), an empty turnstile_token and elapsed_ms', /^v-[a-z0-9]+$/.test(p.visitor_id || '') && p.turnstile_token === '' && typeof p.elapsed_ms === 'number', JSON.stringify(Object.keys(p)));
    t('payload still has the honeypot field (empty)', p._honey === '');
    await ctx.close();
  }
  {
    const { page, posts, ctx } = await open(browser, undefined);
    await page.evaluate(() => { document.querySelector('input[name=_honey]').value = 'bot'; });
    await fill(page); await press(page);
    await page.waitForTimeout(300);
    t('honeypot filled in the browser: nothing is sent', posts.length === 0);
    await ctx.close();
  }
  {
    const { page, posts, ctx } = await open(browser, { enabled: true, siteKey: '' });
    t('enabled with an empty site key stays OFF (no key, no widget)', await page.locator('#turnstile-box').count() === 0);
    await ctx.close();
  }
  {
    const { page, posts, ctx } = await open(browser, { enabled: true, siteKey: 'FAKE-SITE-KEY', scriptUrl: 'https://challenges.example.test/api.js?render=explicit&onload=rocTurnstileReady' });
    await page.waitForFunction(() => window.__sitekey, null, { timeout: 5000 });
    t('Turnstile ON: widget rendered into #turnstile-box with the configured site key', (await page.evaluate(() => window.__sitekey)) === 'FAKE-SITE-KEY' && await page.locator('#turnstile-box[data-fake]').count() === 1);
    await fill(page); await press(page);
    await page.waitForTimeout(300);
    t('Turnstile ON, no token yet: nothing sent, user sees a message, button usable again', posts.length === 0 && /complete the check/.test(await page.textContent('#submit-error')) && !(await page.isDisabled('#submit-btn')));
    await page.evaluate(() => { window.__tok = 'tok-123'; });
    await press(page);
    await page.waitForTimeout(300);
    t('Turnstile ON with a token: the token goes in the payload', posts.length === 1 && posts[0].turnstile_token === 'tok-123', JSON.stringify(posts.map((p) => p.turnstile_token)));
    await ctx.close();
  }
  await browser.close();
  console.log(`\n${passed}/${total} client checks passed`);
  process.exit(passed === total ? 0 : 1);
})().catch((e) => { console.log('ERROR ' + (e && e.stack || e)); process.exit(1); });
