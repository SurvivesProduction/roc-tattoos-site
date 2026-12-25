"""Open-now line: checks rocOpenStatus() against hand-worked shop times (America/New_York), incl. daylight time.
Run: python3 -I tests/hours.py"""
import asyncio, os, sys, threading, http.server, functools
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chrome import chrome_path
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
# (UTC instant, expected open?, expected text)  Dec = EST (UTC-5), Jul = EDT (UTC-4)
CASES = [
    ('2026-12-15T18:30:00Z', True,  'Open now · walk-ins welcome until 7 PM'),   # Tue 1:30 PM
    ('2026-12-15T23:59:00Z', True,  'Open now · walk-ins welcome until 7 PM'),   # Tue 6:59 PM
    ('2026-12-16T00:00:00Z', False, 'Closed now · opens tomorrow at 1 PM'),      # Tue 7:00 PM
    ('2026-12-16T16:00:00Z', False, 'Opens today at 1 PM · walk-ins welcome'),   # Wed 11 AM
    ('2026-12-17T00:30:00Z', True,  'Open now · walk-ins welcome until 8 PM'),   # Wed 7:30 PM
    ('2026-12-19T17:00:00Z', True,  'Open now · walk-ins welcome until 5 PM'),   # Sat 12 PM
    ('2026-12-19T22:00:00Z', False, 'Closed now · opens Tue at 1 PM'),           # Sat 5 PM
    ('2026-12-13T02:00:00Z', False, 'Closed now · opens Tue at 1 PM'),           # Sat 9 PM
    ('2026-12-14T15:00:00Z', False, 'Closed now · opens tomorrow at 1 PM'),      # Mon 10 AM
    ('2026-07-14T17:30:00Z', True,  'Open now · walk-ins welcome until 7 PM'),   # Tue 1:30 PM EDT
    ('2026-07-14T16:30:00Z', False, 'Opens today at 1 PM · walk-ins welcome'),   # Tue 12:30 PM EDT
]
async def main():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    ok = fail = 0
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=chrome_path(), args=['--proxy-server=127.0.0.1:9', '--proxy-bypass-list=127.0.0.1'])
        pg = await b.new_page(timezone_id='America/Los_Angeles')  # visitor in another zone: answer must still be shop time
        await pg.goto(f'http://127.0.0.1:{srv.server_address[1]}/')
        for iso, want_open, want in CASES:
            got = await pg.evaluate("iso => window.rocOpenStatus(new Date(iso))", iso)
            if got['open'] == want_open and got['text'] == want: ok += 1
            else: fail += 1; print('FAIL', iso, got, 'want', want)
        vis = await pg.evaluate("(()=>{const e=document.getElementById('open-now');return !e.hidden && e.textContent.length>0})()")
        if vis: ok += 1
        else: fail += 1; print('FAIL open-now line not shown')
        await b.close()
    srv.shutdown()
    print(f'{ok}/{ok+fail} hours checks passed'); sys.exit(1 if fail else 0)
asyncio.run(main())
