# Roc Tattoos website

One-page site for **Roc Tattoos LLC**, a licensed tattoo shop at 157 Boston Post Rd, Suite #4, North Windham, CT 06256 (est. 2014). Plain HTML, CSS and vanilla JS. There is no build step: GitHub Pages serves the files as they are.

## Files

| Path | What it is |
|---|---|
| `index.html` | The whole site: header, hero logo, The Work gallery, The Artists, Book a Session form, Visit/Hours/Contact, footer |
| `styles.css` | All styling (colors are CSS variables at the top) |
| `config.js` | One line: the Apps Script web-app URL (`ROC_ENDPOINT`) |
| `script.js` | Live price estimate, artist/session pickers, photo drag-and-drop, form submit (Apps Script or FormSubmit) |
| `apps-script/` | Google Apps Script backend (`Code.gs`, `appsscript.json`, `SETUP.md`) |
| `thanks.html` | Page shown after a booking request is sent |
| `404.html` | Not-found page |
| `img/` | Logo, monogram, favicons; `img/work/` has each artist's photos (full-size `.jpg` for the viewer, `-thumb.webp` for the grid) |
| `tests/smoke.py` | Playwright smoke test (layout, images, estimate math, both form paths) |
| `tests/gallery.py`, `tests/hours.py` | Playwright checks for the photo viewer and the open-now line |
| `tests/test_csp.py`, `tests/test_seo.py`, `tests/test_portable.py` | Static checks (stdlib only): CSP, meta tags/links/robots/sitemap/hours, portability |
| `tests/test_csp_browser.py`, `tests/test_mobile.py` | Playwright: no CSP violations; phone widths, touch targets, placeholder contrast |
| `docs/bughunt-1223/findings.md` | Bug-hunt findings table (2026-12-23) |
| `tests/test_code_gs.js` | Node test of `Code.gs` with stubbed Google services |

## Changing prices, minimum or discount

1. Open `script.js`. The **EDIT PRICES HERE** block at the top has:
   - `RATES`: hourly rate per artist (`Jeremy`, `Selene`, `Alex`, and `Match`, which is the full shop range)
   - `SESSIONS`: hour ranges for By the Hour / Half Day (4–6) / Full Day (8–12)
   - `DISCOUNT`: veteran / college student discount (`0.10` = 10%)
   - `MINIMUM`: shop minimum shown in the estimate note
2. Update the matching text in `index.html`. Prices are written in the artist picker cards, the "The Artists" section and the policies list beside the booking form ($85 minimum, 10% off).
3. Run the test (below) and update the expected estimates in `tests/smoke.py` if the rates changed.

Shop hours are still a placeholder ("Call or message us for current hours"). Search `index.html` for `TODO`.

## Booking form

**Primary: Google Apps Script → Sheet + Drive + email.** When `config.js` has `window.ROC_ENDPOINT` set to the Apps Script `/exec` URL, the form sends one JSON request (Content-Type `text/plain`, so no CORS preflight). Each request:
- adds a row to the **Requests** tab of the "Roc Tattoos — Booking Requests" Google Sheet (running list),
- saves the reference photos to a Drive folder ("Roc Tattoos — Reference photos", one subfolder per request),
- emails **roc_tattoos@hotmail.com** with every field and the photos attached (or a folder link if over 20 MB). It emails nobody else.

Photos are downscaled in the browser to 1600 px JPEG before sending. A `submission_id` stops double rows if someone retries. Backend code and setup: `apps-script/Code.gs`, `apps-script/SETUP.md`.

Safeguards in `Code.gs` (limits are constants at the top of the file):
- Photos: only real JPEG / PNG / WEBP / HEIC / HEIF (checked by their bytes; the browser's file name and type are ignored), max 20 per request, 6 MB each, 25 MB total. Anything else is skipped and the email says how many.
- Spam: the hidden `_honey` field or a submit less than 3 s after the page loaded gets a fake "ok" and nothing is saved or sent. At most 30 emails an hour; past that, rows are still logged and the row gets a note.
- If an email fails (quota, outage) the request is still saved, the customer still sees the thanks page, and the row gets an "Email not sent: …" note.
- Text is trimmed and capped; line breaks are stripped from single-line fields; cells starting with = + - @ are stored as plain text; errors returned to the browser are generic.

**Fallback: FormSubmit (until `ROC_ENDPOINT` is set).** With `ROC_ENDPOINT` empty, the form posts multipart to `https://formsubmit.co/roc_tattoos@hotmail.com`.
- One-time activation: the first submission sends an activation email to roc_tattoos@hotmail.com, which must be clicked once.
- 10 MB attachment cap: the form blocks bigger uploads and tells the customer.

Either way, the customer lands on `thanks.html` afterwards.

## Custom domain

The site starts at `https://survivesproduction.github.io/roc-tattoos-site/`. To move it to the shop's domain, add a `CNAME` file containing the domain (for example `roctattoos.com`) and point the GoDaddy DNS at GitHub Pages, following the Orbit doc. Do not change the domain's MX (email) records.

## Testing

```
python3 -I tests/smoke.py
python3 -I tests/gallery.py
python3 -I tests/hours.py
python3 -I tests/test_csp_browser.py
python3 -I tests/test_mobile.py
python3 -I tests/test_csp.py
python3 -I tests/test_seo.py
python3 -I tests/test_portable.py
node tests/test_code_gs.js
```

The test serves the folder locally and blocks outside requests. It checks desktop and phone layouts, images, all 24 estimate combinations (hand-computed), the FormSubmit fallback payload, the Apps Script path (exact JSON payload, downscaled photo, success and error handling), the 404 page under both the github.io project path and a domain root, the back button after a booking (with the back/forward cache on), and the honeypot. Set `ROC_CHROME` to use a different Chrome binary (default `/usr/bin/google-chrome`). Chrome runs behind a dead proxy so nothing leaves the machine. The Node test checks the Sheet row, the formula guard for = + - @, duplicate handling, photo type and size limits, spam traps, the hourly email cap, email failures, and that the only email goes to roc_tattoos@hotmail.com. Screenshots go to `../roc-site-shots/`.
