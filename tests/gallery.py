"""Work gallery checks: per-artist rows, thumbnails load, click opens the full-size photo, prev/next, Esc closes.
Run: python3 -I tests/gallery.py  (serves the repo on a local port; nothing leaves the machine)"""
import asyncio, os, sys, threading, http.server, functools
from playwright.async_api import async_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(os.path.dirname(ROOT), 'roc-site-shots')  # outside the repo, same as smoke.py
os.makedirs(SHOTS, exist_ok=True)
CHROME = os.environ.get('ROC_CHROME', '/usr/bin/google-chrome')
ok = fail = 0
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
def check(name, cond):
    global ok, fail
    if cond: ok += 1
    else: fail += 1; print('FAIL', name)
async def main():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{srv.server_address[1]}/'
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--proxy-server=127.0.0.1:9', '--proxy-bypass-list=127.0.0.1'])
        for w in (1280, 390):
            pg = await b.new_page(viewport={'width': w, 'height': 900})
            errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(url); await pg.wait_for_timeout(300)
            heads = await pg.locator('.work-artist-head h3').all_text_contents()
            check(f'{w}: artist rows', heads == ['Roc', 'Selene', 'Alex Night'])
            check(f'{w}: 9 tiles', await pg.locator('.work .tile').count() == 9)
            check(f'{w}: old photos gone', await pg.evaluate("!document.body.innerHTML.match(/img\\/(wolf|snake|tiger|bear|spartan)\\.jpg/)"))
            await pg.locator('.work').scroll_into_view_if_needed()
            await pg.evaluate("document.querySelectorAll('.work .tile img').forEach(i=>i.loading='eager')"); await pg.wait_for_timeout(500)
            check(f'{w}: thumbs loaded', await pg.evaluate("[...document.querySelectorAll('.work .tile img')].every(i=>i.complete&&i.naturalWidth>0)"))
            await pg.locator('.work .tile').nth(0).click(); await pg.wait_for_timeout(500)
            check(f'{w}: viewer opens', await pg.evaluate("document.getElementById('viewer').open"))
            nat = await pg.evaluate("document.getElementById('viewer-img').naturalWidth")
            check(f'{w}: full-size photo shown (2160px)', nat == 2160)
            check(f'{w}: fits screen', await pg.evaluate("(()=>{const r=document.getElementById('viewer-img').getBoundingClientRect();return r.width<=innerWidth&&r.height<=innerHeight})()"))
            await pg.keyboard.press('ArrowRight'); await pg.wait_for_timeout(300)
            check(f'{w}: next -> roc-eye', (await pg.get_attribute('#viewer-img', 'src')).endswith('roc-eye.jpg'))
            await pg.keyboard.press('ArrowLeft'); await pg.keyboard.press('ArrowLeft'); await pg.wait_for_timeout(200)
            check(f'{w}: prev wraps within Roc', (await pg.get_attribute('#viewer-img', 'src')).endswith('roc-lettering.jpg'))
            await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
            check(f'{w}: Esc closes', not await pg.evaluate("document.getElementById('viewer').open"))
            await pg.locator('.work .tile').nth(5).click(); await pg.wait_for_timeout(300)
            await pg.locator('.viewer-next').click(); await pg.wait_for_timeout(200)
            check(f'{w}: next stays in Selene', (await pg.get_attribute('#viewer-img', 'src')).endswith('selene-zeus.jpg'))
            await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
            await pg.locator('.work .tile').nth(8).click(); await pg.wait_for_timeout(300)
            await pg.locator('.viewer-next').click(); await pg.wait_for_timeout(200)
            check(f'{w}: next stays in Alex', (await pg.get_attribute('#viewer-img', 'src')).endswith('alex-jester.jpg'))
            await pg.locator('.viewer-close').click(); await pg.wait_for_timeout(200)
            check(f'{w}: close button', not await pg.evaluate("document.getElementById('viewer').open"))
            check(f'{w}: no sideways scroll', await pg.evaluate("document.documentElement.scrollWidth<=innerWidth"))
            check(f'{w}: no JS errors', not errs)
            if w == 1280:
                await pg.locator('.work').screenshot(path=os.path.join(SHOTS, 'work-desktop.png'))
                await pg.locator('.work .tile').nth(3).click(); await pg.wait_for_timeout(500)
                await pg.screenshot(path=os.path.join(SHOTS, 'viewer.png')); await pg.keyboard.press('Escape')
            else:
                await pg.locator('.work').screenshot(path=os.path.join(SHOTS, 'work-mobile.png'))
        await b.close()
    srv.shutdown()
asyncio.run(main())
print(f'{ok}/{ok+fail} gallery checks passed'); sys.exit(1 if fail else 0)
