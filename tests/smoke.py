"""Smoke test for the Roc Tattoos site.

Run from anywhere:  python3 -I tests/smoke.py
Serves the repo folder on a free local port, blocks all outside requests (fonts etc.),
and checks layout, images, the live estimate and the booking form payload.
Screenshots: ../roc-site-shots/{desktop,phone}.png (outside the repo).
"""
import asyncio
import http.server
import os
import socket
import socketserver
import sys
import threading
from functools import partial

from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(os.path.dirname(ROOT), 'roc-site-shots')
CHROME = '/usr/bin/google-chrome'
SAMPLE = '/home/claude/roc/img/wolf.jpg'
if not os.path.exists(SAMPLE):
    SAMPLE = os.path.join(ROOT, 'img', 'wolf.jpg')

# Optional: serve the real fonts from local files so screenshots match production (still fully offline).
FONT_DIR = '/home/claude/fonts' if os.path.exists('/home/claude/fonts/GrenzeGotisch.ttf') else None
FONT_CSS = (
    "@font-face{font-family:'Grenze Gotisch';font-weight:100 900;src:url(https://localfonts.test/GrenzeGotisch.ttf)}"
    "@font-face{font-family:'Archivo';font-weight:100 900;src:url(https://localfonts.test/Archivo.ttf)}"
)

ESTIMATES = [
    # (artist, session, discount, expected estimate)
    ('Jeremy', 'Half', False, '$800 – $1,200'),
    ('Selene', 'Full', True, '$1,080 – $1,620'),
    ('Match', 'Hour', False, '$150 – $200 / hr'),
    ('Alex', 'Half', True, '$540 – $810'),
]

results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (('  — ' + detail) if detail and not ok else ''))


def serve():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    handler = partial(Quiet, directory=ROOT)
    httpd = socketserver.TCPServer(('127.0.0.1', port), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f'http://127.0.0.1:{port}/'


async def set_state(page, artist, session, discount):
    await page.click(f'.pick[data-artist="{artist}"]')
    await page.click(f'.session[data-session="{session}"]')
    await page.set_checked('#discount', discount)
    return (await page.text_content('#est-total')).strip()


async def run_viewport(browser, base, label, width, height):
    ctx = await browser.new_context(viewport={'width': width, 'height': height})
    page = await ctx.new_page()
    errors = []
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'ERR_FAILED' not in m.text else None)
    page.on('pageerror', lambda e: errors.append(str(e)))
    posts = []

    async def block(route):
        url = route.request.url
        if url.startswith(base):
            await route.continue_()
        elif FONT_DIR and url.startswith('https://fonts.googleapis.com/css2'):
            await route.fulfill(status=200, content_type='text/css', body=FONT_CSS)
        elif FONT_DIR and url.startswith('https://localfonts.test/'):
            name = url.rsplit('/', 1)[1]
            await route.fulfill(status=200, content_type='font/ttf', path=os.path.join(FONT_DIR, name))
        else:
            await route.abort()

    async def formsubmit(route):
        posts.append({'body': route.request.post_data_buffer or b'', 'headers': route.request.headers})
        await route.fulfill(status=200, content_type='text/html', body='<p>ok</p>')

    await page.route('**/*', block)
    await page.route('https://formsubmit.co/**', formsubmit)

    await page.goto(base + 'index.html')
    await page.evaluate("document.querySelectorAll('img').forEach(i => i.loading = 'eager')")
    await page.wait_for_function("Array.from(document.images).every(i => i.complete)")
    await page.evaluate("document.fonts.ready")

    sw = await page.evaluate('document.documentElement.scrollWidth')
    check(f'{label}: no horizontal overflow', sw <= width, f'scrollWidth {sw} > {width}')
    broken = await page.evaluate("Array.from(document.images).filter(i => !i.naturalWidth).map(i => i.getAttribute('src'))")
    check(f'{label}: all images load', not broken, ', '.join(broken))
    no_alt = await page.evaluate("Array.from(document.images).filter(i => !i.hasAttribute('alt')).length")
    check(f'{label}: every image has alt', no_alt == 0, f'{no_alt} missing')

    # Default state
    check(f'{label}: default estimate Jeremy/Half', (await page.text_content('#est-total')).strip() == '$800 – $1,200')
    for artist, session, disc, want in ESTIMATES:
        got = await set_state(page, artist, session, disc)
        check(f'{label}: estimate {artist}/{session}/{"disc" if disc else "no"} = {want}', got == want, f'got {got!r}')
    pressed = await page.get_attribute('.pick[data-artist="Alex"]', 'aria-pressed')
    check(f'{label}: aria-pressed follows selection', pressed == 'true', f'aria-pressed={pressed}')

    # Back to defaults for the screenshot
    await set_state(page, 'Jeremy', 'Half', False)
    os.makedirs(SHOTS, exist_ok=True)
    await page.screenshot(path=os.path.join(SHOTS, f'{label}.png'), full_page=True)

    if label == 'desktop':
        # Required fields block an empty submit
        await page.click('button[type=submit]')
        await page.wait_for_timeout(300)
        valid = await page.evaluate("document.getElementById('booking').checkValidity()")
        check('form: empty required submit is blocked', not valid and not posts, f'valid={valid} posts={len(posts)}')

        # Oversize upload is blocked with an inline message
        await page.fill('input[name=name]', 'Test Customer')
        await page.fill('input[name=phone]', '860-555-0100')
        await page.fill('textarea[name=idea]', 'Black and grey wolf on forearm')
        big = b'\xff\xd8' + b'0' * (11 * 1024 * 1024)
        await page.set_input_files('#references', files=[{'name': 'huge.jpg', 'mimeType': 'image/jpeg', 'buffer': big}])
        await page.click('button[type=submit]')
        await page.wait_for_timeout(400)
        err = (await page.text_content('#file-error')).strip()
        check('form: >10 MB upload blocked with message', not posts and '10 MB' in err, f'posts={len(posts)} err={err!r}')

        # Drag and drop adds files
        await page.set_input_files('#references', files=[])
        await page.evaluate("""() => {
          const dt = new DataTransfer();
          dt.items.add(new File([new Uint8Array(2048)], 'dropped.png', {type: 'image/png'}));
          const z = document.getElementById('drop');
          z.dispatchEvent(new DragEvent('dragover', {dataTransfer: dt, bubbles: true, cancelable: true}));
          z.dispatchEvent(new DragEvent('drop', {dataTransfer: dt, bubbles: true, cancelable: true}));
        }""")
        n = await page.evaluate("document.getElementById('references').files.length")
        listed = (await page.text_content('#file-list')).strip()
        check('form: drag-and-drop adds photo', n == 1 and 'dropped.png' in listed, f'files={n} list={listed!r}')

        # Real submit
        await page.set_input_files('#references', SAMPLE)
        await set_state(page, 'Selene', 'Full', True)
        await page.check('input[name=day][value=Tue]')
        await page.check('input[name=day][value=Sat]')
        async with page.expect_request('https://formsubmit.co/**'):
            await page.click('button[type=submit]')
        await page.wait_for_timeout(300)
        check('form: submit sends one POST to FormSubmit', len(posts) == 1, f'posts={len(posts)}')
        if posts:
            body = posts[0]['body']
            ctype = posts[0]['headers'].get('content-type', '')
            check('form: multipart encoding', 'multipart/form-data' in ctype, ctype)
            def has(field, value=None):
                needle = f'name="{field}"'.encode()
                if needle not in body:
                    return False
                if value is None:
                    return True
                seg = body.split(needle, 1)[1][:400]
                return value.encode() in seg
            for f, v in [('name', 'Test Customer'), ('phone', '860-555-0100'), ('artist', 'Selene'),
                         ('session', 'Full Day'), ('estimate', '$1,080 – $1,620'), ('preferred_days', 'Tue, Sat'),
                         ('idea', 'wolf'), ('discount', 'Yes'), ('_subject', 'New session request'),
                         ('_template', 'table')]:
                check(f'form: payload has {f}', has(f, v))
            check('form: payload has references file part', b'name="references"; filename="wolf.jpg"' in body)
            nxt = body.split(b'name="_next"', 1)[1][:200] if b'name="_next"' in body else b''
            check('form: _next points at thanks.html', b'thanks.html' in nxt)

    check(f'{label}: no console errors', not errors, ' | '.join(errors)[:300])
    await ctx.close()


async def other_pages(browser, base):
    ctx = await browser.new_context(viewport={'width': 1440, 'height': 900})
    page = await ctx.new_page()
    await page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
    for p in ['thanks.html', '404.html']:
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(base + p)
        ok = await page.evaluate("Array.from(document.images).every(i => i.complete && i.naturalWidth > 0)")
        css = await page.evaluate("getComputedStyle(document.body).backgroundColor")
        check(f'{p}: loads styled with images', ok and css == 'rgb(13, 12, 10)' and not errs, f'imgs={ok} bg={css}')
    await ctx.close()


async def main():
    httpd, base = serve()
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROME)
        await run_viewport(browser, base, 'desktop', 1440, 900)
        await run_viewport(browser, base, 'phone', 390, 844)
        await other_pages(browser, base)
        await browser.close()
    httpd.shutdown()
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} checks passed')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    asyncio.run(main())
