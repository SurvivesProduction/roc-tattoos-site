# Bug hunt X7-BUGHUNT-ROC (2026-12-23)

Branch `crew/x7-bughunt-roc-1223`, started from `cloud/base-1221` (78e3903). Scope: public pages, images, meta tags, CSP,
mobile widths, thanks and 404 pages, tests/. Fixtures and invented data only; no homeowner data, no credentials read.

## Baseline (before any change)

| Command | Result |
|---|---|
| `node --check script.js` | clean |
| `node tests/test_code_gs.js` | 29/29 passed |
| `python3 -I tests/smoke.py` | 103/103 passed |
| `python3 -I tests/gallery.py` | 30/30 passed |
| `python3 -I tests/hours.py` | 12/12 passed |

Setup note: the VM had no Python Playwright, so `pip install playwright` (1.66.1) was run. Its bundled browser lookup did
not match the preinstalled Chromium, so every test (like the repo's own) launches `/usr/bin/google-chrome`, a wrapper around
`/opt/pw-browsers/chromium`. No host was blocked.

## Ranked findings

Severity: M = medium, L = low, I = info. "Proof" says what was run; anything not run is marked unverified, check first.

| # | Sev | File:line | Finding | How proven | Fix / status |
|---|---|---|---|---|---|
| 1 | M | index.html, thanks.html, 404.html (head) | No Content-Security-Policy on any page. | `grep -n "Content-Security" -r .` found nothing at base. `tests/test_csp.py` fails 3 of 3 checks at base (the CSP-present check per page). | **Fixed 63628ac.** Meta CSP (self, Google Fonts, Cloudflare beacon, Apps Script hosts, FormSubmit form-action; 404 inline script allowed by hash; the one inline `style=` moved to styles.css). `test_csp_browser.py` loads all pages, gallery, estimate, photo downscale and a faked submit with zero violations; its blocked-host canary check fails without the CSP. |
| 2 | M? | index.html:267 (also thanks.html, 404.html) | Cloudflare beacon is loaded as `type='module'`. Module scripts have `document.currentScript === null`, which the beacon may use to find `data-cf-beacon`. If so analytics never records. | **Unverified, check first**: no network to Cloudflare here. Check the Web Analytics dashboard for recent visits. | Left for Noah. Change to a plain `defer` script if the dashboard is empty. The CSP now also constrains what the beacon may load (unverified live). |
| 3 | L | styles.css (nav, `.ig`, footer links) | Plain nav links were 22 px, @handle links 23 px, footer links 16-20 px tall (below 24 px WCAG 2.2 minimum, well under 44 px). | Playwright probe at 320/360/390/768: heights listed above. `test_mobile.py` failed 13/25 at base. | **Fixed 76a7d1d** (44 px min-height). Checked visually: "@handle on Instagram →" keeps its spacing. |
| 4 | L | styles.css (placeholder rule) | Placeholder text #7D7563 on #15130F = 4.06:1 (needs 4.5:1). | Contrast computed by hand and read back from the browser in `test_mobile.py`. | **Fixed 76a7d1d** (#8C846F = 4.99:1). |
| 5 | L | index.html head | No `twitter:title`, `twitter:description`, `twitter:image:alt`, `og:site_name`, `og:locale`. | `tests/test_seo.py` failed 5 checks at base. | **Fixed 40dbd76.** |
| 6 | L | repo root | No robots.txt or sitemap.xml; GitHub Pages answers both with the noindex 404 page. | `ls`; test failed at base. | **Fixed 40dbd76** (homepage only; thanks/404 are noindex). |
| 7 | L | tests/gallery.py (3 screenshot paths) | Screenshots written to `/home/claude/pdf` (outside the repo, one machine's layout; fails for a non-root user without that directory). hours.py/smoke.py/gallery.py hard-wire the Chrome path. | By reading. I moved the directory aside and the run still passed (Playwright creates parent dirs), so this is **not** a runtime failure here; only the static guard `test_portable.py` fails at base. | **Fixed 51053a4** (`../roc-site-shots`, `ROC_CHROME` override). |
| 8 | L | tests/smoke.py:320 | `wait_for_function("string")` evaluates a string in the page; any page CSP without `unsafe-eval` breaks it. | Seen: smoke.py errored once the CSP was added. | **Fixed 63628ac** (selector wait). |
| 9 | L | img/logo.webp (470 KB), index.html:78 | Hero logo is the largest image on the page (LCP), not preloaded and no `fetchpriority`. | `ls -la img` sizes. Load time not measured. | Not fixed: wants a recompress with visual check. Suggest `fetchpriority="high"` and a ~150 KB export. Decision below. |
| 10 | L | index.html:39 | JSON-LD `image` points at logo.png (932 KB); og.jpg is 104 KB. | `ls -la img`. | Not fixed (SEO preference). One-line change if Noah agrees. |
| 11 | L | script.js:85-92 (owner: X4) | After choosing photos, the "keep under 10 MB total" error shows even when `ROC_ENDPOINT` is set (photos are downscaled and submit is not blocked on that path, see script.js:248 which only runs for the FormSubmit fallback). A customer with big phone photos is told they are over the limit and can still submit. | By reading `showFiles()` against the submit handler. Not exercised in a browser. | **Left for owner: crew X4** (booking form script). Fix: only show the message when `endpoint()` is empty. |
| 12 | L? | index.html:167 form | FormSubmit fallback form has no `_captcha=false`, so FormSubmit would show its own captcha page. Only reachable if `config.js` empties `ROC_ENDPOINT`. | **Unverified, check first** (FormSubmit not reachable here). | Not changed. Check once if the fallback is ever turned on. |
| 13 | I | hosting | GitHub Pages cannot send headers: no `frame-ancestors`, HSTS or `X-Content-Type-Options`. Meta CSP cannot carry `frame-ancestors`. | Known platform limit. Whether the domain is behind Cloudflare is **unverified, check first**. | Decision below. |
| 14 | I | repo | No CI workflow runs the tests. | `ls -a` shows no `.github/`. | Left (would add a workflow file; Noah decides). |
| 15 | I | README.md | Testing section named only smoke.py and test_code_gs.js. | Read. | Fixed in the docs commit (lists all test files). |

## Checked and fine (all run, not assumed)

- No sideways scroll at 320/360/390/768 on index, thanks and 404 (`test_mobile.py`).
- No duplicate ids; every local `src`/`href` in the three pages exists; og.jpg is exactly 1200x630; canonical equals CNAME.
- JSON-LD hours, visible hours and `SHOP_HOURS` in script.js agree (`test_seo.py`).
- 404 base-href trick works at the github.io subpath and the domain root (smoke.py) and under the CSP.
- Code.gs test passes 29/29 (apps-script/ is X4's; not reviewed further).

## Not run

- No live-site checks (no access to roctattoos.com from the test browser by design; fonts and Cloudflare blocked in tests).
- Real FormSubmit, Apps Script and Cloudflare endpoints were never called (faked or blocked).
- No Lighthouse or real-device run.
