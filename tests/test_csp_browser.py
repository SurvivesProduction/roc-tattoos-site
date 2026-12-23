"""Browser check: the CSP meta must not block anything the pages really use (no securitypolicyviolation events).
Exercises: all three pages, the gallery viewer, the estimate, a photo downscale (blob/canvas), and an Apps Script
submit with the network call faked. Nothing leaves the machine. Run: python3 -I tests/test_csp_browser.py"""
import asyncio, functools, http.server, json, os, sys, threading
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('ROC_CHROME', '/usr/bin/google-chrome')
HOOK = """window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));"""
ok = fail = 0


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


def check(name, cond, extra=''):
    global ok, fail
    if cond: ok += 1
    else: fail += 1; print('FAIL', name, extra)


async def main():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{srv.server_address[1]}/'
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--proxy-server=127.0.0.1:9', '--proxy-bypass-list=127.0.0.1'])
        for page_name in ('', 'thanks.html', 'does-not-exist/404.html'):
            pg = await b.new_page(viewport={'width': 390, 'height': 900})
            await pg.add_init_script(HOOK)
            await pg.goto(base + page_name.replace('does-not-exist/', ''))
            await pg.wait_for_timeout(300)
            v = [x for x in await pg.evaluate('window.__csp') if 'fonts.' not in x and 'cloudflareinsights' not in x]
            check(f'{page_name or "index"}: no CSP violations on load', not v, v)
            check(f'{page_name or "index"}: styles applied', await pg.evaluate("getComputedStyle(document.body).backgroundColor") == 'rgb(13, 12, 10)')
            if page_name == '':
                await pg.locator('.work .tile').first.click(); await pg.wait_for_timeout(300)
                check('gallery viewer opens under CSP', await pg.evaluate("document.getElementById('viewer').open"))
                await pg.keyboard.press('Escape')
                await pg.click('.pick[data-artist="Selene"]')
                check('estimate updates under CSP', 'Selene' in await pg.inner_text('#est-label'))
                # photo downscale uses blob/canvas; submit goes to the (faked) Apps Script URL
                await pg.evaluate("window.ROC_ENDPOINT='https://script.google.com/macros/s/FAKE/exec'")
                await pg.route('https://script.google.com/**', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps({'ok': True})))
                await pg.fill('[name=idea]', 'test idea'); await pg.fill('[name=name]', 'Test Person'); await pg.fill('[name=phone]', '555-0100')
                await pg.set_input_files('#references', os.path.join(ROOT, 'img/work/roc-lettering.jpg'))
                await pg.wait_for_timeout(2500)
                await pg.click('#submit-btn')
                await pg.wait_for_url('**/thanks.html', timeout=8000)
                check('submit reaches thanks.html under CSP', True)
            await pg.close()
        # CSP violations from a fetch to a host that is NOT allowed must be caught (proves the listener works)
        pg = await b.new_page(); await pg.add_init_script(HOOK); await pg.goto(base)
        await pg.evaluate("fetch('https://example.invalid/x').catch(()=>{})"); await pg.wait_for_timeout(300)
        check('listener sees a blocked host', any('connect-src' in x for x in await pg.evaluate('window.__csp')))
        await b.close()
    srv.shutdown()
    print(f'{ok}/{ok + fail} CSP browser checks passed'); sys.exit(1 if fail else 0)

asyncio.run(main())
