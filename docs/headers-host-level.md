# Security headers: what the files do and what the host must do

Site is served by GitHub Pages with a `CNAME` (roctattoos.com). Hosting itself was not changed.

## Done in the files (checked by `tests/headers/check_headers.py`)
- `<meta http-equiv="Content-Security-Policy">` on index, 404, thanks. `script-src 'self' https://static.cloudflareinsights.com` only: no `'unsafe-inline'`, no hashes, no `'unsafe-eval'`. The one former inline script (404 base-path fix) now lives in `404-base.js`.
- `<meta name="referrer" content="strict-origin-when-cross-origin">` on every page.
- No `on*=` handlers, no inline executable scripts (the `application/ld+json` block is data), no `http://` URLs.
- Every absolute or `target=_blank` link carries `rel="noopener"`.
- `style-src` still has `'unsafe-inline'` (styles only; inline `style=` attributes exist). Not changed here.

## Cannot be set from a meta tag (host-level only)
| Header | Why a meta can't do it |
|---|---|
| `X-Content-Type-Options: nosniff` | header only |
| `frame-ancestors` (clickjacking) | ignored in a CSP meta; `X-Frame-Options` is header only too |
| `Strict-Transport-Security` | header only |
| TLS 1.2 minimum | TLS-terminator setting |
| `Permissions-Policy` | header only; browsers ignore it as a meta, so none was added |

## What GitHub Pages can do
- Custom response headers: **unverified, check first.** Believed not supported (no config file for headers).
- "Enforce HTTPS" toggle in repo settings (redirects http to https; whether Pages also sends HSTS is **unverified**, check with `curl -I`). Not changed here.
- TLS minimum: set by GitHub, not configurable. Actual minimum version: **unverified**.

## Options if the headers are wanted
Put Cloudflare in front of the domain (the site already uses Cloudflare Web Analytics; whether DNS is proxied through Cloudflare is **unverified**) and add response-header rules for `X-Content-Type-Options`, `Permissions-Policy`, `Content-Security-Policy: frame-ancestors 'none'`, HSTS, and minimum TLS 1.2. Or move to Netlify/Cloudflare Pages with a `_headers` file.

## Known behaviour note
`404.html` loads `/404-base.js` and `/roc-tattoos-site/404-base.js`; only the one matching the hosting root exists, so the other logs a harmless 404 in the console on the 404 page. Relative paths cannot be used because the base is not yet set.
