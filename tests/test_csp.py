"""CSP meta on every public page; the 404 inline-script hash must match its script.
Run: python3 -I tests/test_csp.py  (stdlib only: no browser, no network)"""
import base64, hashlib, json, os, re, sys, xml.etree.ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGES = ['index.html', 'thanks.html', '404.html']
ok = fail = 0


def check(name, cond, extra=''):
    global ok, fail
    if cond:
        ok += 1
    else:
        fail += 1
        print('FAIL', name, extra)


def read(p):
    with open(os.path.join(ROOT, p), encoding='utf-8') as f:
        return f.read()


def csp_of(html):
    m = re.search(r'<meta http-equiv="Content-Security-Policy" content="([^"]*)"', html)
    if not m:
        return None
    return {d.split()[0]: d.split()[1:] for d in (x.strip() for x in m.group(1).split(';')) if d}


# ---- CSP ----
for page in PAGES:
    html = read(page)
    csp = csp_of(html)
    check(f'{page}: CSP meta present', csp is not None)
    if not csp:
        continue
    check(f'{page}: default-src self', csp.get('default-src') == ["'self'"], csp.get('default-src'))
    check(f'{page}: object-src none', csp.get('object-src') == ["'none'"])
    check(f'{page}: base-uri self', csp.get('base-uri') == ["'self'"])
    check(f'{page}: no unsafe-inline/unsafe-eval in script-src',
          not any(t in ("'unsafe-inline'", "'unsafe-eval'", '*') for t in csp.get('script-src', [])))
    check(f'{page}: no unsafe-inline in style-src', "'unsafe-inline'" not in csp.get('style-src', []))
    check(f'{page}: fonts allowed', 'https://fonts.googleapis.com' in csp.get('style-src', [])
          and 'https://fonts.gstatic.com' in csp.get('font-src', []))
    check(f'{page}: analytics beacon allowed', 'https://static.cloudflareinsights.com' in csp.get('script-src', []))
    # every inline <script> without a type must be covered by a hash; no inline style attributes / blocks
    for m in re.finditer(r'<script(?![^>]*(?:src=|type="application/ld\+json"|type=\'module\'))[^>]*>(.*?)</script>', html, re.S):
        h = "'sha256-" + base64.b64encode(hashlib.sha256(m.group(1).encode()).digest()).decode() + "'"
        check(f'{page}: inline script hash in CSP', h in csp.get('script-src', []), h)
    check(f'{page}: no inline style attribute', not re.search(r'\sstyle="', html))
    check(f'{page}: no <style> block', '<style' not in html)
    if page == 'index.html':
        check('index: connect-src allows Apps Script', 'https://script.google.com' in csp.get('connect-src', [])
              and 'https://script.googleusercontent.com' in csp.get('connect-src', []))
        check('index: form-action allows FormSubmit fallback', 'https://formsubmit.co' in csp.get('form-action', []))
        check('index: img-src allows data/blob', 'data:' in csp.get('img-src', []) and 'blob:' in csp.get('img-src', []))

print(f'{ok}/{ok + fail} CSP checks passed')
sys.exit(1 if fail else 0)
