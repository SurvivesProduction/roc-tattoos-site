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
const NAMES = { Jeremy: 'Jeremy Rodriguez', Selene: 'Selene', Alex: 'Alex Night', Match: 'Matched artist' };
const SESSIONS = { Hour: ['By the Hour', 1, 1], Half: ['Half Day', 4, 6], Full: ['Full Day', 8, 12] };
const DISCOUNT = 0.10;
const MINIMUM = 85;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // FormSubmit attachment cap

const state = { artist: 'Jeremy', session: 'Half', discount: false };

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

/* ---- Submit: fill hidden fields, block oversize uploads ---- */
const form = $('#booking');
$('#f-next').value = new URL('thanks.html', location.href).href;

form.addEventListener('submit', (e) => {
  render();
  $('#f-days').value = Array.from(form.querySelectorAll('input[name="day"]:checked')).map((i) => i.value).join(', ');
  if (totalBytes() > MAX_UPLOAD_BYTES) {
    e.preventDefault();
    showFiles();
    fileError.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
});

render();
