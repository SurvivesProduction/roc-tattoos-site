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
CHROME = os.environ.get('ROC_CHROME', '/usr/bin/google-chrome')
SAMPLE = '/home/claude/roc/img/wolf.jpg'
if not os.path.exists(SAMPLE):
    SAMPLE = os.path.join(ROOT, 'img', 'work', 'roc-lettering.jpg')

# Optional: serve the real fonts from local files so screenshots match production (still fully offline).
FONT_DIR = '/home/claude/fonts' if os.path.exists('/home/claude/fonts/GrenzeGotisch.ttf') else None
FONT_CSS = (
    "@font-face{font-family:'Grenze Gotisch';font-weight:100 900;src:url(https://localfonts.test/GrenzeGotisch.ttf)}"
    "@font-face{font-family:'Archivo';font-weight:100 900;src:url(https://localfonts.test/Archivo.ttf)}"
)

# All 24 combos, worked out by hand from the price list (NOT generated from script.js):
# Jeremy $200/h, Selene $150/h, Alex $150/h, Match $150-$200/h; Hour = 1 h, Half = 4-6 h, Full = 8-12 h;
# discount = 10% off (veterans / college students).
ESTIMATES = [
    # (artist, session, discount, expected estimate)
    ('Jeremy', 'Hour', False, '$200 / hr'), ('Jeremy', 'Hour', True, '$180 / hr'),
    ('Jeremy', 'Half', False, '$800 – $1,200'), ('Jeremy', 'Half', True, '$720 – $1,080'),
    ('Jeremy', 'Full', False, '$1,600 – $2,400'), ('Jeremy', 'Full', True, '$1,440 – $2,160'),
    ('Selene', 'Hour', False, '$150 / hr'), ('Selene', 'Hour', True, '$135 / hr'),
    ('Selene', 'Half', False, '$600 – $900'), ('Selene', 'Half', True, '$540 – $810'),
    ('Selene', 'Full', False, '$1,200 – $1,800'), ('Selene', 'Full', True, '$1,080 – $1,620'),
    ('Alex', 'Hour', False, '$150 / hr'), ('Alex', 'Hour', True, '$135 / hr'),
    ('Alex', 'Half', False, '$600 – $900'), ('Alex', 'Half', True, '$540 – $810'),
    ('Alex', 'Full', False, '$1,200 – $1,800'), ('Alex', 'Full', True, '$1,080 – $1,620'),
    ('Match', 'Hour', False, '$150 – $200 / hr'), ('Match', 'Hour', True, '$135 – $180 / hr'),
    ('Match', 'Half', False, '$600 – $1,200'), ('Match', 'Half', True, '$540 – $1,080'),
    ('Match', 'Full', False, '$1,200 – $2,400'), ('Match', 'Full', True, '$1,080 – $2,160'),
]
DEAD_PROXY = {'server': 'http://127.0.0.1:9', 'bypass': '127.0.0.1,localhost'}  # nothing but the local test server is reachable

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
        if url == base + 'config.js':
            # These checks cover the FormSubmit fallback, so force an empty endpoint whatever config.js holds.
            await route.fulfill(status=200, content_type='text/javascript', body='window.ROC_ENDPOINT = "";')
        elif url.startswith(base):
            await route.continue_()
        elif FONT_DIR and url.startswith('https://fonts.googleapis.com/css2'):
            await route.fulfill(status=200, content_type='text/css', body=FONT_CSS)
        elif FONT_DIR and url.startswith('https://localfonts.test/'):
            name = url.rsplit('/', 1)[1]
            await route.fulfill(status=200, content_type='font/ttf', path=os.path.join(FONT_DIR, name))
        else:
            await route.abort()

    async def formsubmit(route):
        posts.append({'body': route.request.post_data_buffer or b'', 'headers': route.request.headers, 'url': route.request.url})
        await route.fulfill(status=200, content_type='text/html', body='<p>ok</p>')

    await page.route('**/*', block)
    await page.route('https://formsubmit.co/**', formsubmit)

    await page.goto(base + 'index.html')
    await page.evaluate("document.querySelectorAll('img').forEach(i => i.loading = 'eager')")
    await page.wait_for_function("Array.from(document.images).every(i => i.complete)")
    await page.evaluate("document.fonts.ready")

    sw = await page.evaluate('document.documentElement.scrollWidth')
    check(f'{label}: no horizontal overflow', sw <= width, f'scrollWidth {sw} > {width}')
    broken = await page.evaluate("Array.from(document.images).filter(i => i.id !== 'viewer-img' && !i.naturalWidth).map(i => i.getAttribute('src') || i.id)")
    check(f'{label}: all images load', not broken, ', '.join(broken))
    no_alt = await page.evaluate("Array.from(document.images).filter(i => !i.hasAttribute('alt')).length")
    check(f'{label}: every image has alt', no_alt == 0, f'{no_alt} missing')

    # Default state
    check(f'{label}: default estimate Jeremy/Half', (await page.text_content('#est-total')).strip() == '$800 – $1,200')
    for artist, session, disc, want in ESTIMATES:
        got = await set_state(page, artist, session, disc)
        check(f'{label}: estimate {artist}/{session}/{"disc" if disc else "no"} = {want}', got == want, f'got {got!r}')
    pressed = await page.get_attribute(f'.pick[data-artist="{ESTIMATES[-1][0]}"]', 'aria-pressed')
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
        check('form: fallback (no ROC_ENDPOINT) posts to formsubmit.co/roc_tattoos@hotmail.com',
              bool(posts) and posts[0]['url'] == 'https://formsubmit.co/roc_tattoos@hotmail.com', posts[0]['url'] if posts else '')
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
            check('form: payload has references file part', f'name="references"; filename="{os.path.basename(SAMPLE)}"'.encode() in body)
            nxt = body.split(b'name="_next"', 1)[1][:200] if b'name="_next"' in body else b''
            check('form: _next points at thanks.html', b'thanks.html' in nxt)

    check(f'{label}: no console errors', not errors, ' | '.join(errors)[:300])
    await ctx.close()


async def other_pages(browser, base):
    ctx = await browser.new_context(viewport={'width': 1440, 'height': 900})
    page = await ctx.new_page()
    await page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
    for p in ['index.html', 'thanks.html', '404.html']:
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        await page.goto(base + p)
        await page.evaluate("document.querySelectorAll('img').forEach(i => i.loading = 'eager')")
        await page.wait_for_function("Array.from(document.images).every(i => i.complete)", timeout=10000)
        ok = await page.evaluate("Array.from(document.images).filter(i => i.id !== 'viewer-img').every(i => i.complete && i.naturalWidth > 0)")
        css = await page.evaluate("getComputedStyle(document.body).backgroundColor")
        check(f'{p}: loads styled with images', ok and css == 'rgb(13, 12, 10)' and not errs, f'imgs={ok} bg={css}')
        credit = await page.evaluate("(() => { const a = document.querySelector('footer .credit a'); return a ? a.href : ''; })()")
        check(f'{p}: SurvivesProduction credit link in footer', credit.startswith('https://survivesproduction.com'), credit)
    await ctx.close()


FAKE_EXEC = 'https://script.google.com/macros/s/TEST/exec'


def big_jpeg():
    """A 3000x2000 JPEG so the client-side downscale is exercised."""
    from io import BytesIO
    try:
        from PIL import Image
    except ImportError:
        return None
    buf = BytesIO()
    Image.new('RGB', (3000, 2000), (120, 60, 30)).save(buf, 'JPEG', quality=90)
    return buf.getvalue()


async def apps_script_flow(browser, base):
    import base64
    import json
    from io import BytesIO
    for mode in ('ok', 'fail'):
        ctx = await browser.new_context(viewport={'width': 1440, 'height': 900})
        page = await ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        calls = []

        async def block(route):
            url = route.request.url
            if url == base + 'config.js':
                await route.fulfill(status=200, content_type='text/javascript',
                                    body=f'window.ROC_ENDPOINT = "{FAKE_EXEC}";')
            elif url.startswith(base):
                await route.continue_()
            else:
                await route.abort()

        async def script(route):
            calls.append({'body': route.request.post_data or '', 'headers': route.request.headers,
                          'method': route.request.method})
            if mode == 'ok':
                await route.fulfill(status=200, content_type='application/json', body='{"ok":true,"id":"x"}')
            else:
                await route.fulfill(status=500, content_type='text/plain', body='boom')

        await page.route('**/*', block)
        await page.route('https://script.google.com/**', script)
        await page.route('https://formsubmit.co/**', lambda r: (calls.append({'formsubmit': True}), r.abort())[1])
        await page.goto(base + 'index.html')
        await page.fill('input[name=name]', 'Script Tester')
        await page.fill('input[name=phone]', '860-555-0199')
        await page.fill('input[name=placement]', 'Forearm')
        await page.fill('textarea[name=idea]', 'Snake and peony, black and grey')
        await set_state(page, 'Alex', 'Half', True)
        for d in ('Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun (by request)', 'Mon (by request)'):
            await page.check(f'input[name=day][value="{d}"]')
        await page.select_option('select[name=size]', label='Half sleeve / large piece')
        await page.select_option('select[name=budget]', label='$1,000 – $2,500')
        img = big_jpeg()
        files = [{'name': 'big.jpg', 'mimeType': 'image/jpeg', 'buffer': img}] if img else SAMPLE
        await page.set_input_files('#references', files=files)

        if mode == 'ok':
            async with page.expect_navigation(url='**/thanks.html', timeout=15000):
                await page.click('#submit-btn')
            check('apps script: one POST to the /exec URL, no FormSubmit',
                  len(calls) == 1 and 'formsubmit' not in calls[0] and calls[0]['method'] == 'POST', str(len(calls)))
            c = calls[0] if calls else {'body': '', 'headers': {}}
            check('apps script: Content-Type is text/plain (no CORS preflight)',
                  c['headers'].get('content-type', '').startswith('text/plain'), c['headers'].get('content-type', ''))
            try:
                p = json.loads(c['body'])
            except Exception:
                p = {}
            want = {'name': 'Script Tester', 'phone': '860-555-0199', 'artist': 'Alex Night', 'session': 'Half Day',
                    'estimate': '$540 – $810', 'discount': 'Yes — veteran / college student (10%)',
                    'preferred_days': 'Tue, Wed, Thu, Fri, Sat, Sun (by request), Mon (by request)', 'placement': 'Forearm',
                    'size': 'Half sleeve / large piece', 'budget': '$1,000 – $2,500',
                    'idea': 'Snake and peony, black and grey', '_honey': ''}
            missing = [f'{k}={p.get(k)!r}' for k, v in want.items() if p.get(k) != v]
            for k in ('submission_id', 'submitted_at', 'page_url'):
                if not p.get(k):
                    missing.append(k)
            if not isinstance(p.get('elapsed_ms'), int) or p.get('elapsed_ms') < 0:
                missing.append(f"elapsed_ms={p.get('elapsed_ms')!r}")
            check('apps script: JSON payload has every field with the exact values', not missing, 'bad/missing: ' + ', '.join(missing))
            ok_img = False
            detail = 'no photos'
            if p.get('photos'):
                raw = base64.b64decode(p['photos'][0]['data'])
                try:
                    from PIL import Image
                    im = Image.open(BytesIO(raw))
                    ok_img = im.format == 'JPEG' and max(im.size) <= 1600
                    detail = f'{im.format} {im.size}'
                except ImportError:
                    ok_img = raw[:2] == b'\xff\xd8'
                    detail = 'jpeg magic only'
            check('apps script: photo is base64 JPEG, downscaled to <= 1600px', ok_img, detail)
            check('apps script: success goes to thanks.html', page.url.endswith('thanks.html'), page.url)
        else:
            await page.click('#submit-btn')
            await page.wait_for_selector('#submit-error:not(:empty)', timeout=15000)  # selector, not eval: the page CSP forbids string eval
            err = (await page.text_content('#submit-error')).strip()
            disabled = await page.evaluate("document.getElementById('submit-btn').disabled")
            label = (await page.text_content('#submit-btn')).strip()
            name_kept = await page.input_value('input[name=name]')
            check('apps script: server error shows inline message with phone',
                  '(860) 942-7925' in err and page.url.endswith('index.html'), err)
            check('apps script: button re-enabled + data kept after error',
                  not disabled and label == 'Request my session' and name_kept == 'Script Tester',
                  f'disabled={disabled} label={label!r} name={name_kept!r}')
        check(f'apps script ({mode}): no page errors', not errors, ' | '.join(errors)[:300])
        await ctx.close()


def site_file(rel):
    rel = rel.split('?')[0].split('#')[0] or 'index.html'
    if rel.endswith('/'):
        rel += 'index.html'
    fp = os.path.normpath(os.path.join(ROOT, rel))
    return fp if fp.startswith(ROOT) and os.path.isfile(fp) else None


async def not_found_pages(browser):
    """GitHub Pages serves 404.html for any missing path: check it styles itself and links home
    both under the project path (github.io/roc-tattoos-site/) and at a domain root (roctattoos.com/)."""
    for prefix in ('https://survivesproduction.github.io/roc-tattoos-site/', 'https://roctattoos.com/'):
        ctx = await browser.new_context(viewport={'width': 1440, 'height': 900})
        page = await ctx.new_page()

        def make_handler(prefix):
            async def handler(route):
                await serve_under(route, prefix)
            return handler

        async def serve_under(route, prefix):
            url = route.request.url
            if url.startswith(prefix):
                fp = site_file(url[len(prefix):])
                if fp:
                    await route.fulfill(path=fp)
                else:
                    await route.fulfill(status=404, path=os.path.join(ROOT, '404.html'), content_type='text/html')
            else:
                await route.abort()
        await page.route('**/*', make_handler(prefix))
        await page.goto(prefix + 'does/not/exist')
        await page.wait_for_function("Array.from(document.images).every(i => i.complete)", timeout=10000)
        imgs = await page.evaluate("Array.from(document.images).every(i => i.naturalWidth > 0)")
        bg = await page.evaluate("getComputedStyle(document.body).backgroundColor")
        home = await page.evaluate("(() => { const a = Array.from(document.querySelectorAll('main a')).find(x => /homepage/i.test(x.textContent)); return a ? a.href : ''; })()")
        where = 'github.io subpath' if 'github.io' in prefix else 'domain root'
        check(f'404 ({where}): styled + images load', imgs and bg == 'rgb(13, 12, 10)', f'imgs={imgs} bg={bg}')
        check(f'404 ({where}): homepage link points at the site', home == prefix + 'index.html', home)
        await ctx.close()


async def back_button_after_booking(base):
    """Real browsers restore the page from the back/forward cache: the form must be usable again."""
    import json
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROME, proxy=DEAD_PROXY,
                                          ignore_default_args=['--disable-back-forward-cache'])
        ctx = await browser.new_context(viewport={'width': 1440, 'height': 900})
        page = await ctx.new_page()
        posts = []

        async def block(route):
            url = route.request.url
            if url == base + 'config.js':
                await route.fulfill(status=200, content_type='text/javascript', body=f'window.ROC_ENDPOINT = "{FAKE_EXEC}";')
            elif url.startswith(base):
                await route.continue_()
            else:
                await route.abort()

        async def script(route):
            posts.append(json.loads(route.request.post_data or '{}'))
            await route.fulfill(status=200, content_type='application/json', body='{"ok":true,"id":"x"}')
        await page.route('**/*', block)
        await page.route('https://script.google.com/**', script)
        await page.goto(base + 'index.html')
        await page.evaluate('window.__sameDoc = 1')
        await page.fill('input[name=name]', 'First Person')
        await page.fill('input[name=phone]', '860-555-0101')
        await page.fill('textarea[name=idea]', 'Rose')
        async with page.expect_navigation(url='**/thanks.html', timeout=15000):
            await page.click('#submit-btn')
        await page.go_back(wait_until='commit')
        await page.wait_for_timeout(1000)
        restored = await page.evaluate('window.__sameDoc === 1')
        st = await page.evaluate("[document.getElementById('submit-btn').disabled, document.getElementById('submit-btn').textContent.trim(), document.getElementById('booking').dataset.submissionId || '']")
        check('back button: page came back from the back/forward cache (test is meaningful)', restored, str(restored))
        check('back button: submit button usable again', st[0] is False and st[1] == 'Request my session', str(st))
        await page.fill('input[name=name]', 'Second Person')
        async with page.expect_navigation(url='**/thanks.html', timeout=15000):
            await page.click('#submit-btn')
        ids = [x.get('submission_id') for x in posts]
        check('back button: second request is sent with a new submission id', len(posts) == 2 and ids[0] != ids[1], str(ids))
        await browser.close()


async def honeypot(browser, base):
    ctx = await browser.new_context(viewport={'width': 1440, 'height': 900})
    page = await ctx.new_page()
    posts = []

    async def block(route):
        url = route.request.url
        if url == base + 'config.js':
            await route.fulfill(status=200, content_type='text/javascript', body=f'window.ROC_ENDPOINT = "{FAKE_EXEC}";')
        elif url.startswith(base):
            await route.continue_()
        else:
            await route.abort()

    async def script(route):
        posts.append(route.request.post_data or '')
        await route.fulfill(status=200, content_type='application/json', body='{"ok":true}')
    await page.route('**/*', block)
    await page.route('https://script.google.com/**', script)
    await page.goto(base + 'index.html')
    await page.fill('input[name=name]', 'Bot')
    await page.fill('input[name=phone]', '860-555-0102')
    await page.fill('textarea[name=idea]', 'spam')
    await page.evaluate("document.querySelector('input[name=_honey]').value = 'http://spam.example'")
    async with page.expect_navigation(url='**/thanks.html', timeout=15000):
        await page.click('#submit-btn')
    check('honeypot filled: nothing sent to Apps Script (looks like success to the bot)', not posts, f'{len(posts)} POST(s)')
    await ctx.close()


def email_check():
    bad = []
    for dp, dns, fns in os.walk(ROOT):
        if '.git' in dp.split(os.sep):
            continue
        for fn in fns:
            if fn.endswith(('.html', '.js', '.css', '.md', '.gs', '.json')):
                with open(os.path.join(dp, fn), encoding='utf-8', errors='ignore') as f:
                    if 'theshop@' in f.read():
                        bad.append(fn)
    check('site: no theshop@ address left anywhere', not bad, ', '.join(bad))
    with open(os.path.join(ROOT, 'index.html'), encoding='utf-8') as f:
        h = f.read()
    check('site: contact strip + JSON-LD use roc_tattoos@hotmail.com',
          'mailto:roc_tattoos@hotmail.com' in h and '"email": "roc_tattoos@hotmail.com"' in h)


async def main():
    email_check()
    httpd, base = serve()
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROME, proxy=DEAD_PROXY)
        await run_viewport(browser, base, 'desktop', 1440, 900)
        await run_viewport(browser, base, 'phone', 390, 844)
        await other_pages(browser, base)
        await apps_script_flow(browser, base)
        await not_found_pages(browser)
        await honeypot(browser, base)
        await browser.close()
    await back_button_after_booking(base)
    httpd.shutdown()
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} checks passed')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    asyncio.run(main())
