# Booking form spam protection

Scope: the booking form on `index.html`, its page script `script.js`, and the Apps Script backend `apps-script/Code.gs`. No third-party keys are needed. The optional Turnstile check is OFF by default.
Line numbers below are from branch commit time and were read with `grep -n` in this session; they will drift.

## Part 1 - How a booking flows today (verified)

1. `index.html:161` is `<form id="booking" action="https://formsubmit.co/roc_tattoos@hotmail.com">`. `index.html:170` holds the honeypot `<input name="_honey">`, hidden by `.honey { display: none }` (`styles.css:188`). There is no email field. Fields: name, phone, idea, placement, size, budget, photos, preferred days, plus hidden artist / session / estimate / discount.
2. `config.js` sets `window.ROC_ENDPOINT` to an Apps Script `/exec` URL. If it is empty the form falls back to a plain FormSubmit POST (`script.js` "FormSubmit fallback" branch, ~line 286).
3. `script.js:272` submit handler: fills the hidden days field; with an endpoint it `preventDefault()`s; if `_honey` is filled it fakes success and sends nothing (~line 279); otherwise `sendToScript()` (`script.js:220`).
4. `sendToScript` downscales photos, builds the JSON payload (`script.js:234`: submission_id, `_honey`, `elapsed_ms` = ms since page load, fields, photos) and `fetch`es it as `text/plain` (no CORS preflight). `{ok:true}` redirects to `thanks.html`; anything else shows the error text.
5. `Code.gs` `doPost` (line 41): parse JSON, checks, then under `LockService` script lock: duplicate check by `submission_id` (CacheService, then the sheet column), save photos to Drive, append a row to **Requests**, send one email via MailApp to `NOTIFY_TO` (max 30/hour).
6. Before this work the server had only two traps: honeypot filled, and `elapsed_ms < 3000`. A post with neither field passed. Validation was only "name present, id present, phone has 7+ digits". There was no rate limit besides the email cap and no log of dropped posts.

## Part 2 - What was added

All server logic is in `apps-script/Code.gs` (one file, so the existing "paste Code.gs" setup still works). Every drop answers `{ok:true}` so a bot learns nothing, and writes one row to a new **Dropped** tab (columns: Received, Reason, Name, Phone, Idea (start), Elapsed ms, Visitor, Page).

| Layer | Where | Behaviour |
|---|---|---|
| Honeypot | `screenTraps` | `_honey` filled -> silent drop. Already in the form and client; now logged. |
| Time-to-submit | `screenTraps` | `elapsed_ms` < 3000 or not a number -> silent drop. Missing `elapsed_ms` is accepted unless `REQUIRE_ELAPSED = true`. |
| Validation | `validateShape` | Text fields must be text; name 2-100 chars with a letter; phone only digits and `+ ( ) . - x #`, 7-15 digits; idea at least 3 chars; `submission_id` shape; photos must be a list. Failure -> `{ok:false,error:'invalid request'}` (a real person sees the normal error) and a log row. Artist/session/size/budget values are NOT checked against a list on purpose: a form edit would otherwise silently reject real customers. |
| Link + keyword filter | `screenContent` | A link in name, placement or days -> drop. In the idea, score = links + 2 per spam-markup + 2 per strong word (seo, backlinks, guest post, payday loan...) + 1 per weak word (bitcoin, casino, telegram...). Score >= 2 (`SPAM_SCORE_DROP`) -> drop. One reference link, or one word like "bitcoin", passes. Email addresses are not links. |
| Rate limit | `rateLimited` | Sliding 6-hour windows in CacheService: 3 per phone number (digits, last 10), 2 per identical idea text, 5 per browser id, 60 per hour for everyone. Refused -> silent drop and a log row. A resend of the same `submission_id` is a duplicate, not a rate hit. |
| Drop log | `logDropRow` | Max 100 rows an hour and 5000 rows in the tab, so a flood cannot fill the spreadsheet. Cells are formula-guarded. |

### What Apps Script can and cannot identify (rate limit)
- **Cannot:** the visitor's IP address or any request header. The `doPost` event only carries the body, query string and content length. `Session.getActiveUser()` is empty for anonymous callers. So a true per-IP limit is impossible here. (A per-IP limit would need a proxy such as a Cloudflare Worker in front. Unverified, check first: that is not set up.)
- **Cannot:** an email. The form has no email field.
- **Can:** the phone number, the idea text, the `submission_id`, and `visitor_id`, a random id the page stores in `localStorage`. The visitor id is chosen by the client, so a script that rotates it defeats that one limit. The phone and idea-text limits are also beaten by a bot that rotates both. The hourly total is the backstop.
- CacheService keeps entries at most 6 hours and may evict them early, so these limits are best effort. Windows are 6 hours for that reason.
- A real customer who books a 4th time on the same phone inside 6 hours is dropped silently; the Dropped tab shows it.

### Client (`script.js`)
Adds `visitor_id` and `turnstile_token` to the payload, and the optional Turnstile widget. The honeypot and `elapsed_ms` were already there. `elapsed_ms` is client-reported: a bot that posts straight to the `/exec` URL can send any value, or leave it out, which is why the other layers exist. The FormSubmit fallback path (no endpoint) only has FormSubmit's own honeypot.

### Known limits
- Obfuscated links ("h t t p", "spam [dot] com") and non-English spam are not caught.
- Two weak words together (for example "bitcoin" and "casino" in one idea) are dropped, which could hit a real customer. They are logged in Dropped.
- The booking-form markup (`index.html`) and `config.js` were not edited (not in this task's scope).

## Part 3 - Turnstile scaffold (OFF by default)

**Noah adds the key.** Nothing is active until all of these are done:

1. Cloudflare dashboard -> Turnstile -> add a widget for `roctattoos.com` -> copy the **site key** and **secret key**. Never commit either secret.
2. `config.js` (add under the endpoint line; site keys are public by design):
   ```js
   window.ROC_TURNSTILE = { enabled: true, siteKey: 'PASTE_SITE_KEY_HERE' };
   ```
3. Apps Script editor -> Project Settings -> Script properties -> add `TURNSTILE_SECRET` = the secret key.
4. In `Code.gs` change `var TURNSTILE_ENABLED = false;` to `true`.
5. In `appsscript.json` add `"https://www.googleapis.com/auth/script.external_request"` to `oauthScopes`.
6. Redeploy (steps below); Google asks you to authorize the new scope.

Behaviour when on: the page adds a widget above the submit button; no token -> the form asks the visitor to complete the check; the server verifies the token with Cloudflare and silently drops failures. If the secret is missing or Cloudflare is unreachable the server lets the booking through and logs an error (bookings matter more than the check). To turn it off: set `enabled: false` (or remove the line) in `config.js`, and `TURNSTILE_ENABLED = false`.

Status: tested only against fakes (`tests/spam/`). Never run against real Cloudflare. Unverified, check first: the live widget, the real verify call, and that the site has no Content-Security-Policy blocking `challenges.cloudflare.com` (no CSP meta tag was found in `*.html` with `grep`; response headers from the host were not checked).

## Deploy steps (Noah only - these were not run)

1. Review and merge the branch. Open `apps-script/Code.gs` from `main`.
2. Open the Booking Requests sheet -> Extensions -> Apps Script. Replace the whole of `Code.gs` with the repo file. (`appsscript.json` only changes if Turnstile is turned on.)
3. Deploy -> Manage deployments -> pencil -> Version: **New version** -> Deploy. The `/exec` URL stays the same, so `config.js` needs no change for the spam filters.
4. Open the `/exec` URL in a browser; it must say `Roc Tattoos form endpoint OK`.
5. Publish `script.js` (merge to main / Pages deploy). Hard-refresh the live page.
6. Check: submit one real test booking from a phone; confirm a row in **Requests** and the email. The **Dropped** tab appears on the first dropped post. To see it work, fill a test booking with the idea `seo guest post` and confirm it lands in Dropped, not Requests.
7. A week later: look at **Dropped**. If real customers appear, loosen `SPAM_SCORE_DROP` or the word lists. Once every browser has the new `script.js`, set `REQUIRE_ELAPSED = true` and redeploy.
8. Roll back: Deploy -> Manage deployments -> pencil -> pick the previous version.

## Tests (`tests/spam/`)

- `node tests/spam/test_spam.js` - Code.gs against fake Google services (spreadsheet, cache, lock, mail, UrlFetch).
- `node tests/spam/test_client.js` - script.js in Chromium with every outside request blocked and a fake endpoint and fake Turnstile (needs Playwright for Node and Chromium).
- `node tests/test_code_gs.js` - the older Code.gs tests; their fake spreadsheet was changed so the Dropped tab is separate from Requests, and the 31-post email-cap test now uses different phone numbers.
