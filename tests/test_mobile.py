"""Phone-width checks: no sideways scroll at 320-768 px on all three pages, nav/footer/Instagram links are at least
44 px tall (touch targets), and form placeholders meet 4.5:1 contrast. Nothing leaves the machine.
Run: python3 -I tests/test_mobile.py"""
import asyncio, functools, http.server, os, sys, threading
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('ROC_CHROME', '/usr/bin/google-chrome')
ok = fail = 0


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


def check(name, cond, extra=''):
    global ok, fail
    if cond: ok += 1
    else: fail += 1; print('FAIL', name, extra)


def lum(rgb):
    c = [x / 255 for x in rgb]
    c = [x / 12.92 if x <= .03928 else ((x + .055) / 1.055) ** 2.4 for x in c]
    return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]


def ratio(a, b):
    x, y = sorted([lum(a), lum(b)], reverse=True)
    return (x + .05) / (y + .05)


async def main():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{srv.server_address[1]}/'
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=['--proxy-server=127.0.0.1:9', '--proxy-bypass-list=127.0.0.1'])
        for name in ('', 'thanks.html', '404.html'):
            for w in (320, 360, 390, 768):
                pg = await b.new_page(viewport={'width': w, 'height': 800})
                await pg.goto(base + name); await pg.wait_for_timeout(250)
                check(f'{name or "index"} @{w}: no sideways scroll', await pg.evaluate('document.documentElement.scrollWidth <= innerWidth'))
                small = await pg.evaluate("""() => [...document.querySelectorAll('.site-nav a, .site-footer .wrap a, a.ig')]
                    .filter(e => e.getBoundingClientRect().height < 43.5).map(e => e.textContent.trim().slice(0, 20) + ' h' + Math.round(e.getBoundingClientRect().height))""")
                check(f'{name or "index"} @{w}: nav/footer/IG links >= 44px tall', not small, small)
                if name == '' and w == 390:
                    col = await pg.evaluate("""() => { const s = getComputedStyle(document.querySelector('.field input'), '::placeholder').color;
                        const bg = getComputedStyle(document.querySelector('.field input')).backgroundColor; return [s, bg]; }""")
                    nums = lambda s: [int(float(x)) for x in s[s.index('(') + 1:s.index(')')].split(',')[:3]]
                    r = ratio(nums(col[0]), nums(col[1]))
                    check('placeholder contrast >= 4.5:1', r >= 4.5, round(r, 2))
                await pg.close()
        await b.close()
    srv.shutdown()
    print(f'{ok}/{ok + fail} mobile checks passed'); sys.exit(1 if fail else 0)

asyncio.run(main())
