/* Roc Tattoos — booking estimate + form helpers.
 *
 * ==== EDIT PRICES HERE ====
 * RATES: hourly rate per artist as [low, high]. "Match" shows the full shop range.
 * SESSIONS: name and hour range for each session type.
 * DISCOUNT: veteran / college student discount (0.10 = 10%).
 * MINIMUM: shop minimum shown in the estimate note.
 * If you change these, also update the matching copy in index.html
 * (artist cards, "The Artists" section, and the policies list).
 */
const RATES = {
  Jeremy: [200, 200],
  Selene: [150, 150],
  Alex: [150, 150],
  Match: [150, 200],
};
const NAMES = { Jeremy: 'Roc', Selene: 'Selene', Alex: 'Alex Night', Match: 'Matched artist' };
const SESSIONS = { Hour: ['By the Hour', 1, 1], Half: ['Half Day', 4, 6], Full: ['Full Day', 8, 12] };
const DISCOUNT = 0.10;
const MINIMUM = 85;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // FormSubmit attachment cap

const state = { artist: 'Jeremy', session: 'Half', discount: false };
const PAGE_LOADED_AT = Date.now(); // sent as elapsed_ms: very fast submits are treated as bots

const $ = (sel) => document.querySelector(sel);
const money = (n) => '$' + Math.round(n).toLocaleString('en-US');

function compute() {
  const [lo, hi] = RATES[state.artist];
  const off = state.discount ? 1 - DISCOUNT : 1;
  const span = (a, b, f) => {
    const x = money(lo * a * f);
    const y = money(hi * b * f);
    return x === y ? x : x + ' – ' + y;
  };
  const [sName, h1, h2] = SESSIONS[state.session];
  return {
    hourPrice: span(1, 1, 1) + ' / hour',
    halfPrice: span(4, 6, 1),
    fullPrice: span(8, 12, 1),
    estimate: state.session === 'Hour' ? span(1, 1, off) + ' / hr' : span(h1, h2, off),
    estLabel: NAMES[state.artist] + ' · ' + sName + (state.discount ? ' · 10% veteran / student discount' : ''),
    estNote:
      (state.artist === 'Match' ? 'Your exact rate depends on the artist we match you with. ' : '') +
      'Final quote after we review your references. ' + money(MINIMUM) + ' shop minimum.' +
      (state.discount ? ' Bring your military or college ID.' : ''),
    sessionName: sName,
  };
}

function render() {
  const v = compute();
  document.querySelectorAll('.pick').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.artist === state.artist)));
  document.querySelectorAll('.session').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.session === state.session)));
  $('#p-hour').textContent = v.hourPrice;
  $('#p-half').textContent = v.halfPrice;
  $('#p-full').textContent = v.fullPrice;
  $('#est-total').textContent = v.estimate;
  $('#est-label').textContent = v.estLabel;
  $('#est-note').textContent = v.estNote;
  // Hidden fields sent with the booking request
  $('#f-artist').value = state.artist === 'Match' ? 'Match me (shop picks)' : NAMES[state.artist];
  $('#f-session').value = v.sessionName;
  $('#f-estimate').value = v.estimate;
  $('#f-discount').value = state.discount ? 'Yes — veteran / college student (10%)' : 'No';
}

document.querySelectorAll('.pick').forEach((b) =>
  b.addEventListener('click', () => { state.artist = b.dataset.artist; render(); }));
document.querySelectorAll('.session').forEach((b) =>
  b.addEventListener('click', () => { state.session = b.dataset.session; render(); }));
$('#discount').addEventListener('change', (e) => { state.discount = e.target.checked; render(); });

/* ---- Reference photos: drag and drop + size check ---- */
const drop = $('#drop');
const fileInput = $('#references');
const fileList = $('#file-list');
const fileError = $('#file-error');

function totalBytes() {
  return Array.from(fileInput.files).reduce((s, f) => s + f.size, 0);
}

function showFiles() {
  const files = Array.from(fileInput.files);
  if (!files.length) { fileList.textContent = ''; fileError.textContent = ''; return; }
  const mb = (totalBytes() / (1024 * 1024)).toFixed(1);
  fileList.textContent = files.length + (files.length === 1 ? ' photo' : ' photos') + ' (' + mb + ' MB): ' + files.map((f) => f.name).join(', ');
  fileError.textContent = totalBytes() > MAX_UPLOAD_BYTES
    ? 'Your photos add up to ' + mb + ' MB. Please keep them under 10 MB total (fewer or smaller photos).'
    : '';
}

fileInput.addEventListener('change', showFiles);
['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'dragend'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  const dropped = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
  if (!dropped.length) return;
  const dt = new DataTransfer();
  Array.from(fileInput.files).concat(dropped).forEach((f) => dt.items.add(f));
  fileInput.files = dt.files;
  showFiles();
});

/* ---- Submit ----
 * If config.js sets ROC_ENDPOINT (Apps Script /exec URL): send JSON (text/plain, no CORS preflight)
 * with downscaled photos -> Sheet row + Drive folder + email to the shop.
 * If it is empty: plain multipart POST to FormSubmit (emails the shop, 10 MB attachment cap).
 */
const form = $('#booking');
const submitBtn = $('#submit-btn');
const submitError = $('#submit-error');
$('#f-next').value = new URL('thanks.html', location.href).href;

const MAX_EDGE = 1600;          // longest side after downscaling
const JPEG_QUALITY = 0.82;
const MAX_RAW_UNCONVERTED = 4 * 1024 * 1024; // HEIC etc. sent as-is only if <= 4 MB
const MAX_PAYLOAD = 20 * 1024 * 1024;        // total base64 photo data cap

function endpoint() { return (window.ROC_ENDPOINT || '').trim(); }

/* ---- Spam protection (server side: apps-script/Code.gs, docs/spam-protection.md) ---- */
// Random id kept in this browser. Forgeable, so it only slows down naive repeats.
function visitorId() {
  try {
    let v = localStorage.getItem('roc_visitor');
    if (!v) { v = 'v-' + Math.random().toString(36).slice(2, 12); localStorage.setItem('roc_visitor', v); }
    return v;
  } catch (err) { return ''; }
}

// Optional Cloudflare Turnstile. OFF unless config.js sets window.ROC_TURNSTILE = { enabled: true, siteKey: '...' }.
// Noah adds the key.
const TS = window.ROC_TURNSTILE || {};
const turnstileOn = TS.enabled === true && typeof TS.siteKey === 'string' && TS.siteKey.trim() !== '' && !!endpoint();
let turnstileWidget = null;
if (turnstileOn) {
  const box = document.createElement('div');
  box.id = 'turnstile-box';
  submitBtn.parentNode.insertBefore(box, submitBtn);
  window.rocTurnstileReady = () => {
    turnstileWidget = window.turnstile.render(box, { sitekey: TS.siteKey.trim() });
  };
  const ts = document.createElement('script');
  ts.src = TS.scriptUrl || 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=rocTurnstileReady';
  ts.async = true;
  document.head.appendChild(ts);
}
function turnstileToken() {
  return turnstileOn && turnstileWidget !== null && window.turnstile ? String(window.turnstile.getResponse(turnstileWidget) || '') : '';
}

function newId() {
  return 'roc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

function readAsBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

async function downscale(file) {
  // Returns {name, type, data} or null when the browser can't decode the image.
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', JPEG_QUALITY));
    if (!blob) return null;
    return { name: file.name.replace(/\.[^.]+$/, '') + '.jpg', type: 'image/jpeg', data: await readAsBase64(blob) };
  } catch (err) {
    return null;
  }
}

async function collectPhotos() {
  const photos = [];
  const skipped = [];
  let total = 0;
  for (const f of Array.from(fileInput.files)) {
    let p = await downscale(f);
    if (!p) {
      if (f.size <= MAX_RAW_UNCONVERTED) {
        p = { name: f.name, type: f.type || 'application/octet-stream', data: await readAsBase64(f) };
      } else {
        skipped.push(f.name);
        continue;
      }
    }
    if (total + p.data.length > MAX_PAYLOAD) { skipped.push(f.name); continue; }
    total += p.data.length;
    photos.push(p);
  }
  return { photos, skipped };
}

function field(name) {
  const el = form.elements[name];
  return el ? String(el.value || '').trim() : '';
}

function setSending(on) {
  submitBtn.disabled = on;
  submitBtn.textContent = on ? 'Sending…' : 'Request my session';
}

async function sendToScript(url) {
  setSending(true);
  submitError.textContent = '';
  try {
    const { photos, skipped } = await collectPhotos();
    if (skipped.length) {
      fileError.textContent = 'Couldn\'t attach: ' + skipped.join(', ') + ' (too large or unsupported). We\'ll ask for them by text.';
    }
    if (turnstileOn && !turnstileToken()) {
      submitError.textContent = 'Please complete the check above the button, then press the button again.';
      setSending(false);
      return;
    }
    if (!form.dataset.submissionId) form.dataset.submissionId = newId();
    const payload = {
      visitor_id: visitorId(),
      turnstile_token: turnstileToken(),
      submission_id: form.dataset.submissionId,
      _honey: field('_honey'),
      elapsed_ms: Date.now() - PAGE_LOADED_AT,
      submitted_at: new Date().toISOString(),
      name: field('name'),
      phone: field('phone'),
      artist: $('#f-artist').value,
      session: $('#f-session').value,
      estimate: $('#f-estimate').value,
      discount: $('#f-discount').value,
      preferred_days: $('#f-days').value,
      placement: field('placement'),
      size: field('size'),
      budget: field('budget'),
      idea: field('idea'),
      page_url: location.href,
      photos,
    };
    const res = await fetch(url, {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    });
    let out = null;
    try { out = await res.json(); } catch (err) { out = null; }
    if (!res.ok || !out || out.ok !== true) throw new Error((out && out.error) || ('HTTP ' + res.status));
    delete form.dataset.submissionId; // a later, different request must get a new id
    location.href = new URL('thanks.html', location.href).href;
  } catch (err) {
    submitError.textContent = 'Sorry, your request didn\'t go through. Please try again, or call or text us at (860) 942-7925.';
    setSending(false);
    if (turnstileOn && turnstileWidget !== null && window.turnstile) window.turnstile.reset(turnstileWidget); // tokens are single-use
  }
}

form.addEventListener('submit', (e) => {
  render();
  $('#f-days').value = Array.from(form.querySelectorAll('input[name="day"]:checked')).map((i) => i.value).join(', ');
  const url = endpoint();
  if (url) {
    e.preventDefault();
    if (submitBtn.disabled) return;
    if (field('_honey')) { // hidden field only bots fill in: fake success, send nothing
      location.href = new URL('thanks.html', location.href).href;
      return;
    }
    sendToScript(url);
    return;
  }
  // FormSubmit fallback: keep the 10 MB attachment cap.
  if (totalBytes() > MAX_UPLOAD_BYTES) {
    e.preventDefault();
    showFiles();
    fileError.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
});

// Back button after a booking: the browser may restore this page from its cache with the
// button still saying "Sending…". Reset it, and use a new id for the next request.
window.addEventListener('pageshow', (e) => {
  if (e.persisted) {
    setSending(false);
    delete form.dataset.submissionId;
  }
});

// Work gallery: click a photo to see it full size. Prev/next stay within that artist's photos.
(() => {
  const viewer = document.getElementById('viewer');
  if (!viewer || typeof viewer.showModal !== 'function') return; // old browsers just open the image link
  const img = document.getElementById('viewer-img');
  let tiles = [];
  let idx = 0;
  const show = (i) => {
    idx = (i + tiles.length) % tiles.length;
    const t = tiles[idx];
    img.src = t.getAttribute('href');
    img.alt = t.querySelector('img').alt;
    viewer.querySelector('.viewer-prev').hidden = viewer.querySelector('.viewer-next').hidden = tiles.length < 2;
  };
  document.querySelectorAll('.work .tile').forEach((a) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      tiles = Array.from(a.closest('.gallery').querySelectorAll('.tile'));
      show(tiles.indexOf(a));
      viewer.showModal();
    });
  });
  viewer.querySelector('.viewer-close').addEventListener('click', () => viewer.close());
  viewer.querySelector('.viewer-prev').addEventListener('click', () => show(idx - 1));
  viewer.querySelector('.viewer-next').addEventListener('click', () => show(idx + 1));
  viewer.addEventListener('click', (e) => { if (e.target === viewer) viewer.close(); });
  viewer.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') show(idx - 1);
    if (e.key === 'ArrowRight') show(idx + 1);
  });
  viewer.addEventListener('close', () => { img.removeAttribute('src'); });
})();

// "Open now" line under the hero, worked out in shop time (America/New_York) so it is right for any visitor.
// Hours: Tue 1-7 PM, Wed-Fri 1-8 PM, Sat 12-5 PM, Sun/Mon by request.
const SHOP_HOURS = { 2: [13, 19], 3: [13, 20], 4: [13, 20], 5: [13, 20], 6: [12, 17] }; // day (0=Sun) -> [open, close] hour
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fmtHour = (h) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
function rocOpenStatus(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  const day = DAY_NAMES.indexOf(parts.weekday);
  const hour = Number(parts.hour) + Number(parts.minute) / 60;
  const today = SHOP_HOURS[day];
  if (today && hour >= today[0] && hour < today[1]) {
    return { open: true, text: `Open now · walk-ins welcome until ${fmtHour(today[1])}` };
  }
  // Next opening: later today, or the next day with hours.
  if (today && hour < today[0]) return { open: false, text: `Opens today at ${fmtHour(today[0])} · walk-ins welcome` };
  for (let i = 1; i <= 7; i += 1) {
    const d = (day + i) % 7;
    if (SHOP_HOURS[d]) {
      const when = i === 1 ? 'tomorrow' : DAY_NAMES[d];
      return { open: false, text: `Closed now · opens ${when} at ${fmtHour(SHOP_HOURS[d][0])}` };
    }
  }
  return { open: false, text: '' };
}
window.rocOpenStatus = rocOpenStatus;
(() => {
  const el = document.getElementById('open-now');
  if (!el) return;
  const paint = () => {
    const s = rocOpenStatus();
    el.textContent = s.text;
    el.classList.toggle('is-open', s.open);
    el.hidden = !s.text;
  };
  paint();
  setInterval(paint, 60 * 1000);
})();

render();
