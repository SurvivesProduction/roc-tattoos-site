# Roc Tattoos website

One-page site for **Roc Tattoos LLC**, a licensed tattoo shop at 157 Boston Post Rd, Suite #4, North Windham, CT 06256 (est. 2014). Plain HTML, CSS and vanilla JS. There is no build step: GitHub Pages serves the files as they are.

## Files

| Path | What it is |
|---|---|
| `index.html` | The whole site: header, hero logo, The Work gallery, The Artists, Book a Session form, Visit/Hours/Contact, footer |
| `styles.css` | All styling (colors are CSS variables at the top) |
| `script.js` | Live price estimate, artist/session pickers, photo drag-and-drop, form submit helpers |
| `thanks.html` | Page shown after a booking request is sent |
| `404.html` | Not-found page |
| `img/` | Logo, monogram, favicons, gallery photos |
| `tests/smoke.py` | Playwright smoke test (layout, images, estimate math, form payload) |

## Changing prices, minimum or discount

1. Open `script.js`. The **EDIT PRICES HERE** block at the top has:
   - `RATES`: hourly rate per artist (`Jeremy`, `Selene`, `Alex`, and `Match`, which is the full shop range)
   - `SESSIONS`: hour ranges for By the Hour / Half Day (4–6) / Full Day (8–12)
   - `DISCOUNT`: veteran / college student discount (`0.10` = 10%)
   - `MINIMUM`: shop minimum shown in the estimate note
2. Update the matching text in `index.html`. Prices are written in the artist picker cards, the "The Artists" section and the policies list beside the booking form ($85 minimum, 10% off).
3. Run the test (below) and update the expected estimates in `tests/smoke.py` if the rates changed.

Shop hours are still a placeholder ("Call or message us for current hours"). Search `index.html` for `TODO`.

## Booking form (FormSubmit)

The form posts to `https://formsubmit.co/theshop@roctattoos.com`. Each request arrives as an email with the reference photos attached.

- **One-time activation:** the first real submission sends an activation email to theshop@roctattoos.com. Someone has to click the link in it once, or no requests will be delivered.
- **10 MB cap:** FormSubmit only accepts attachments up to 10 MB total. The form blocks bigger uploads and tells the customer.
- After sending, the customer lands on `thanks.html`.

## Custom domain

The site starts at `https://survivesproduction.github.io/roc-tattoos-site/`. To move it to the shop's domain, add a `CNAME` file containing the domain (for example `roctattoos.com`) and point the GoDaddy DNS at GitHub Pages, following the Orbit doc. Do not change the domain's MX (email) records.

## Testing

```
python3 -I tests/smoke.py
```

The test serves the folder locally and blocks outside requests. It checks desktop and phone layouts, images, every estimate combination and the multipart form payload. Screenshots go to `../roc-site-shots/`.
