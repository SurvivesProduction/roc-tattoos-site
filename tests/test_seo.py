"""Meta tags, local links, robots.txt, sitemap.xml, and hours agreement (visible vs JSON-LD vs script.js).
Run: python3 -I tests/test_seo.py  (stdlib only: no browser, no network)"""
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


# ---- meta tags ----
idx = read('index.html')
for tag in ['twitter:title', 'twitter:description', 'twitter:image:alt', 'og:site_name', 'og:locale']:
    check(f'index: {tag} present', re.search(r'<meta (?:name|property)="%s"' % re.escape(tag), idx) is not None)
check('index: og:image file exists', os.path.exists(os.path.join(ROOT, 'img/og.jpg')))
with open(os.path.join(ROOT, 'img/og.jpg'), 'rb') as f:
    d = f.read()
i = 2
while i < len(d) and d[i] == 0xFF and d[i + 1] not in (0xC0, 0xC2):
    i += 2 + int.from_bytes(d[i + 2:i + 4], 'big')
check('og.jpg is 1200x630', (int.from_bytes(d[i + 7:i + 9], 'big'), int.from_bytes(d[i + 5:i + 7], 'big')) == (1200, 630))
check('canonical matches CNAME', ('https://%s/' % read('CNAME').strip()) in idx)

# ---- local links resolve ----
for page in PAGES:
    html = re.sub(r'<script.*?</script>', '', read(page), flags=re.S)
    for u in re.findall(r'(?:src|href)="([^"#?]+)"', html):
        if re.match(r'(https?:|mailto:|tel:|/|\+)', u):
            continue
        check(f'{page}: {u} exists', os.path.exists(os.path.join(ROOT, u)))

# ---- robots / sitemap ----
check('robots.txt exists', os.path.exists(os.path.join(ROOT, 'robots.txt')))
if os.path.exists(os.path.join(ROOT, 'robots.txt')):
    r = read('robots.txt')
    check('robots.txt points at sitemap', 'Sitemap: https://roctattoos.com/sitemap.xml' in r)
    check('robots.txt does not block everything', not re.search(r'(?im)^disallow:\s*/\s*$', r))
check('sitemap.xml exists', os.path.exists(os.path.join(ROOT, 'sitemap.xml')))
if os.path.exists(os.path.join(ROOT, 'sitemap.xml')):
    ns = {'s': 'http://www.sitemaps.org/schemas/sitemap/0.9'}
    locs = [e.text for e in ET.parse(os.path.join(ROOT, 'sitemap.xml')).getroot().findall('s:url/s:loc', ns)]
    check('sitemap lists the homepage only (thanks/404 are noindex)', locs == ['https://roctattoos.com/'], locs)

# ---- hours: visible text, JSON-LD and script.js must agree ----
ld = json.loads(re.search(r'ld\+json">(.*?)</script>', idx, re.S).group(1))
ld_hours = {}
for spec in ld['openingHoursSpecification']:
    days = spec['dayOfWeek'] if isinstance(spec['dayOfWeek'], list) else [spec['dayOfWeek']]
    for dname in days:
        ld_hours[dname[:3]] = (int(spec['opens'][:2]), int(spec['closes'][:2]))
js = read('script.js')
js_block = re.search(r'SHOP_HOURS = \{(.*?)\};', js, re.S).group(1)
names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
js_hours = {names[int(a)]: (int(b), int(c)) for a, b, c in re.findall(r'(\d):\s*\[(\d+),\s*(\d+)\]', js_block)}
check('JSON-LD hours == script.js SHOP_HOURS', ld_hours == js_hours, (ld_hours, js_hours))
vis = re.search(r'<dl class="hours">(.*?)</dl>', idx, re.S).group(1)
check('visible hours match JSON-LD (Tue 1-7, Wed-Fri 1-8, Sat 12-5)',
      all(s in vis for s in ['<dt>Tue</dt><dd>1 – 7 PM', '<dt>Wed – Fri</dt><dd>1 – 8 PM', '<dt>Sat</dt><dd>12 – 5 PM']))

print(f'{ok}/{ok + fail} SEO checks passed')
sys.exit(1 if fail else 0)
