#!/usr/bin/env python3
"""Static header/hardening check for the site's HTML pages (stdlib only).
Fails on: missing CSP or referrer meta, CSP that allows inline/eval script,
inline executable <script> (ld+json data blocks ignored), on*= handlers,
http:// URLs, absolute or target=_blank links without rel=noopener.
Run: python3 tests/headers/check_headers.py   (includes a negative control)"""
import os, sys
from html.parser import HTMLParser

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
PAGES = ['index.html', '404.html', 'thanks.html']
DATA_TYPES = ('application/ld+json', 'application/json', 'importmap')


class P(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.csp = None; self.referrer = False
        self.problems = []; self._script = None

    def handle_starttag(self, tag, attrs):
        a = {k.lower(): (v or '') for k, v in attrs}
        for k in a:
            if k.startswith('on'):
                self.problems.append('inline handler %s= on <%s>' % (k, tag))
        for k in ('href', 'src', 'action', 'data', 'poster'):
            if a.get(k, '').strip().lower().startswith('http://'):
                self.problems.append('http:// URL in %s=%s' % (k, a[k][:60]))
        if tag == 'meta':
            he = a.get('http-equiv', '').lower()
            if he == 'content-security-policy':
                self.csp = a.get('content', '')
            if a.get('name', '').lower() == 'referrer' and a.get('content'):
                self.referrer = True
        if tag == 'a':
            href = a.get('href', '').strip().lower()
            ext = href.startswith(('http://', 'https://', '//'))
            if ext or a.get('target', '').lower() == '_blank':
                if 'noopener' not in a.get('rel', '').lower().split():
                    self.problems.append('link without rel=noopener: %s' % a.get('href', '')[:60])
        if tag == 'script':
            if not a.get('src') and a.get('type', '').lower() not in DATA_TYPES:
                self._script = tag
                self.problems.append('inline executable <script>')

    def handle_endtag(self, tag):
        self._script = None


def check(html):
    p = P(); p.feed(html); out = list(p.problems)
    if p.csp is None:
        out.append('missing CSP meta')
    else:
        d = {}
        for part in p.csp.split(';'):
            t = part.split()
            if t: d[t[0].lower()] = t[1:]
        scripts = d.get('script-src', d.get('default-src', []))
        for tok in scripts:
            tl = tok.lower()
            if tl in ("'unsafe-inline'", "'unsafe-eval'") or tl.startswith(("'sha", "'nonce-")):
                out.append('CSP script-src allows %s' % tok)
    if not p.referrer:
        out.append('missing referrer meta')
    return out


BAD = ('<meta http-equiv="Content-Security-Policy" content="script-src \'self\' \'unsafe-inline\'">'
       '<script>alert(1)</script><a href="http://x.example" target="_blank">x</a>'
       '<a href="https://y.example">y</a><img src=a onerror="x()">')
GOOD = ('<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'">'
        '<meta name="referrer" content="no-referrer"><script type="application/ld+json">{}</script>'
        '<script src="a.js"></script><a href="https://y.example" rel="noopener">y</a>')


def main():
    n = fail = 0
    def t(name, ok, detail=''):
        nonlocal n, fail
        n += 1
        if not ok: fail += 1
        print(('PASS ' if ok else 'FAIL ') + name + (' - ' + detail if detail and not ok else ''))
    for pg in PAGES:
        probs = check(open(os.path.join(ROOT, pg), encoding='utf-8').read())
        t(pg + ' clean', not probs, '; '.join(probs))
    bad = check(BAD)
    for needle in ('inline handler', 'inline executable', 'http://', 'rel=noopener', 'unsafe-inline', 'missing referrer'):
        t('negative control flags: ' + needle, any(needle in x for x in bad), str(bad))
    t('negative control: good sample passes', not check(GOOD), str(check(GOOD)))
    print('%d/%d passed' % (n - fail, n))
    return 1 if fail else 0


if __name__ == '__main__':
    sys.exit(main())
