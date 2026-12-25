import { $, ICONS, current, esc, goTo, lineName, lineOf, map, ms, padding, point, points, ready, search } from './app.js';
import { arc, byDay, readPass, readSheet, today } from './trips.js';
import { satelliteKey } from './imagery.js';

const TYPES = {
  flight: { name: 'Flight', icon: 'plane', color: '#2a74e6' },
  train: { name: 'Train', icon: 'train', color: '#d6202c' },
  hotel: { name: 'Hotel', icon: 'bed', color: '#b3268a' },
  other: { name: 'Other', icon: 'pin', color: '#7a5af0' },
};
// [key, label, input type, extra attributes]
const FORM = {
  flight: [['title', 'Flight number', 'text', 'required placeholder="LH 400" autocapitalize="characters"'], ['from', 'From', 'place'], ['to', 'To', 'place'], ['start', 'Departs (local time)', 'datetime-local', 'required'], ['end', 'Arrives (local time)', 'datetime-local'], ['ref', 'Booking code', 'text'], ['seat', 'Seat', 'text'], ['link', 'Link to booking or check-in', 'url']],
  train: [['title', 'Train', 'text', 'required placeholder="ICE 29"'], ['from', 'From', 'place'], ['to', 'To', 'place'], ['start', 'Departs', 'datetime-local', 'required'], ['end', 'Arrives', 'datetime-local'], ['ref', 'Order number (Auftragsnummer)', 'text'], ['seat', 'Coach and seat', 'text'], ['link', 'Link from DB Navigator or bahn.de', 'url']],
  hotel: [['title', 'Hotel', 'text', 'required'], ['to', 'Address or name on the map', 'place'], ['start', 'Check-in', 'datetime-local', 'required'], ['end', 'Check-out', 'datetime-local', 'required'], ['ref', 'Booking number', 'text'], ['link', 'Link to booking', 'url']],
  other: [['title', 'What', 'text', 'required'], ['to', 'Place', 'place'], ['start', 'Starts', 'datetime-local', 'required'], ['end', 'Ends', 'datetime-local'], ['ref', 'Booking number', 'text'], ['link', 'Link', 'url']],
};
const svg = icon => `<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="${ICONS[icon]}"/></svg>`;
const web = link => /^https:\/\//i.test(link || '') ? link : '';
const iPhone = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

// ---- storage: only on this device ----
const load = () => { try { return JSON.parse(localStorage.trips) || []; } catch { return []; } };
let items = load();
function store(next) {
  try { localStorage.trips = JSON.stringify(next); } catch { note('Could not save. This browser blocks storage for the site.'); return false; }
  items = next;
  render(); drawBookings();
  if (tab === 'trip') fit();
  return true;
}
navigator.storage?.persist?.();

// ---- bookings from a Google Sheet, read only. The last copy stays on the device for use offline ----
const read = (key, empty) => { try { return JSON.parse(localStorage[key]) ?? empty; } catch { return empty; } };
const keep = (key, value) => { try { localStorage[key] = JSON.stringify(value); } catch {} };
let sheet = read('sheet', null); // {id, gid, items, at}
const all = () => [...items, ...(sheet?.items || [])];
const sheetUrl = () => `https://docs.google.com/spreadsheets/d/${sheet.id}/edit#gid=${sheet.gid}`;
async function sync() {
  const now = sheet;
  if (!now || document.hidden) return;
  const say = text => { $('sheetnote').textContent = text; };
  try {
    const answer = await fetch(`https://docs.google.com/spreadsheets/d/${now.id}/export?format=csv&gid=${now.gid}`, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!answer.ok || !/csv/.test(answer.headers.get('content-type'))) return say('The sheet cannot be read. In Google Sheets, set Share to "Anyone with the link" as Viewer.');
    const { items: rows, skipped } = readSheet(await answer.text());
    if (now !== sheet) return; // another sheet was connected meanwhile
    const known = read('found', {});
    for (const i of rows) for (const k of ['from', 'to']) if (i[k] && known[i[k].name]) Object.assign(i[k], known[i[k].name]);
    const at = Date.now();
    sheet = { ...now, items: rows, at };
    keep('sheet', sheet); refresh();
    say(`${rows.length} bookings from your sheet, updated ${new Date(at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}.${skipped.length ? ' Not shown: ' + skipped.join('. ') + '.' : ''}`);
    locate(sheet);
  } catch (e) { console.error(e); if (now === sheet) say(`No connection to your sheet${now.at ? '. Showing the copy from ' + new Date(now.at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : ''}.`); }
}
// Put places on the map: each name is looked up once
async function locate(now) {
  const known = read('found', {});
  for (const i of now.items) for (const k of ['from', 'to']) {
    const p = i[k];
    if (!p || p.lat || known[p.name] !== undefined) { if (p && known[p.name]) Object.assign(p, known[p.name]); continue; }
    try { const [hit] = await search(p.name, 0); known[p.name] = hit ? { lat: hit.lat, lon: hit.lon } : null; } catch { continue; }
    if (known[p.name]) Object.assign(p, known[p.name]);
    keep('found', known);
    if (now !== sheet) return;
  }
  keep('sheet', now); refresh();
}
function refresh() { render(); drawBookings(); }
$('sheetlink').value = sheet ? sheetUrl() : '';
$('sheetlink').onchange = e => {
  const text = e.target.value.trim(), id = /\/spreadsheets\/d\/([\w-]{20,})/.exec(text)?.[1];
  if (text && !id) { $('sheetnote').textContent = 'This is not a link to a Google Sheet.'; return; }
  sheet = id ? { id, gid: /gid=(\d+)/.exec(text)?.[1] || '0', items: [], at: 0 } : null;
  keep('sheet', sheet); refresh();
  $('sheetnote').textContent = sheet ? 'Connecting…' : 'Disconnected.';
  sync();
};
setInterval(sync, 5 * 60000);
document.addEventListener('visibilitychange', sync);
addEventListener('storage', e => { if (e.key === 'trips') { items = load(); render(); drawBookings(); } });

// ---- tabs ----
let tab = 'go';
function show(next) {
  tab = next;
  $('go').hidden = tab !== 'go'; $('trip').hidden = tab !== 'trip';
  for (const b of $('tabs').children) b.setAttribute('aria-selected', b.dataset.tab === tab);
  drawBookings();
  ready.then(() => { for (const l of ['route-case', 'route', 'trails-case', 'trails', 'vehicles', 'tracked']) map.setLayoutProperty(l, 'visibility', tab === 'go' ? 'visible' : 'none'); });
  if (tab === 'trip') { fit(); sync(); }
}
function fit() { // everything still ahead
  const box = new maplibregl.LngLatBounds();
  for (const i of all()) if (i.start >= today() || i.end >= today()) for (const p of [i.from, i.to]) if (p?.lat) box.extend([p.lon, p.lat]);
  if (!box.isEmpty()) map.fitBounds(box, { padding: padding(), maxZoom: 14 });
}
$('tabs').onclick = e => { const b = e.target.closest('button'); if (b) show(b.dataset.tab); };

// ---- map: hotels always, the rest while My trip is open ----
async function drawBookings() {
  await ready;
  const pins = [], paths = [];
  for (const i of all()) {
    const t = TYPES[i.type], pin = (p, text) => p?.lat && pins.push(point([p.lon, p.lat], { icon: `${t.icon}|${t.color}|${text.length > 20 ? text.slice(0, 19) + '…' : text}`, id: i.id, opacity: 1 }));
    if (i.type === 'hotel') { if (i.end >= today()) pin(i.to, i.title); continue; }
    if (tab !== 'trip') continue;
    pin(i.to, i.title);
    if (i.from?.lat && i.to?.lat) paths.push(lineOf(i.type === 'flight' ? arc(i.from, i.to) : [[i.from.lon, i.from.lat], [i.to.lon, i.to.lat]], { color: t.color }));
  }
  map.getSource('bookings').setData(points(pins));
  map.getSource('paths').setData(points(paths));
}
map.on('click', 'bookings', e => { const i = all().find(x => x.id === e.features[0].properties.id); if (i) view(i); });

// ---- itinerary ----
const dayName = d => new Date(d + 'T12:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const PART = { hotel: { start: 'Check in', stay: 'Night at', end: 'Check out' } };
function render() {
  const now = today(), days = byDay(all());
  $('days').innerHTML = days.map(({ day, entries }) => `<section${day < now ? ' class="past"' : ''}><h2>${day === now ? 'Today, ' : ''}${dayName(day)}</h2>${entries.map(({ item, part, time }) => {
    const t = TYPES[item.type], way = [item.from?.name, item.to?.name].filter(Boolean).join(' to ');
    const sub = item.type === 'hotel' ? (part === 'stay' ? '' : item.to?.name !== item.title && item.to?.name || '') : way + (item.end ? `, arrives ${item.end.slice(0, 10) !== day ? dayName(item.end.slice(0, 10)).split(' ')[0] + ' ' : ''}${item.end.slice(11)}` : '');
    return `<button class="item${part === 'stay' ? ' stay-night' : ''}" data-item="${esc(item.id)}"><time>${esc(time)}</time><span class="tile" style="background:${t.color}">${svg(t.icon)}</span><span><b>${PART[item.type]?.[part] ? PART[item.type][part] + ' ' : ''}${esc(item.title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span></button>`;
  }).join('')}</section>`).join('') || '<p class="msg">Nothing planned yet. Add your first flight, train or hotel above.</p>';
  $('install').hidden = !(iPhone && navigator.standalone === false);
}
$('days').onclick = e => { const b = e.target.closest('[data-item]'), i = b && all().find(x => x.id === b.dataset.item); if (i) view(i); };
$('new').innerHTML = Object.entries(TYPES).map(([k, t]) => `<button data-new="${k}"><span class="tile" style="background:${t.color}">${svg(t.icon)}</span>${t.name}</button>`).join('');
$('new').onclick = e => { const b = e.target.closest('button'); if (b) edit({ type: b.dataset.new }); };

// ---- dialog: look at a booking ----
const box = $('dialog');
const close = () => box.close();
const note = text => { $('tripnote').textContent = text; };
box.onclick = e => { if (e.target === box || e.target.dataset.close !== undefined) close(); };
const day = s => s ? `${dayName(s.slice(0, 10))}, ${s.slice(11)}` : '';
function view(i) {
  const t = TYPES[i.type], link = web(i.link), db = /(^|\.)bahn\.de$/.test(link && new URL(link).hostname);
  const rows = [[i.type === 'hotel' ? 'Check-in' : 'Start', day(i.start)], [i.type === 'hotel' ? 'Check-out' : 'End', day(i.end)], ['From', i.from?.name], [i.from || i.type === 'flight' ? 'To' : 'Place', i.to?.name], ['Booking', i.ref], ['Seat', i.seat], ['Note', i.note]];
  const flight = i.type === 'flight' && i.title.replace(/\s/g, '').toLowerCase();
  box.innerHTML = `<header><span class="tile" style="background:${t.color}">${svg(t.icon)}</span><h2>${esc(i.title)}</h2><button data-close aria-label="Close">×</button></header>
    <dl>${rows.filter(r => r[1]).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <div class="actions">
      ${flight ? `<a href="https://www.flightradar24.com/data/flights/${encodeURIComponent(flight)}" target="_blank" rel="noopener">Live flight status</a>` : ''}
      ${flight && iPhone ? '<a href="shoebox://">Open Apple Wallet</a>' : ''}
      ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener">${db ? 'Open in DB Navigator' : i.type === 'flight' ? 'Open booking or check-in' : 'Open booking'}</a>` : ''}
      ${(i.type === 'hotel' || i.type === 'other' ? i.to : i.from)?.lat ? '<button data-go>Connections to get there</button>' : ''}
      ${i.ref ? '<button data-copy>Copy booking number</button>' : ''}
      ${i.sheet ? `<a href="${sheetUrl()}" target="_blank" rel="noopener">Change in Google Sheets</a>` : '<button data-edit>Edit</button><button data-delete class="late">Delete</button>'}
    </div>`;
  const on = (sel, f) => { const b = box.querySelector(sel); if (b) b.onclick = () => f(b); };
  on('[data-go]', () => { close(); show('go'); goTo(i.type === 'hotel' || i.type === 'other' ? { ...i.to, name: i.title } : i.from); });
  on('[data-copy]', b => navigator.clipboard.writeText(i.ref).then(() => { b.textContent = 'Copied'; }, () => {}));
  on('[data-edit]', () => edit(i));
  on('[data-delete]', b => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Tap again to delete'; } else if (store(items.filter(x => x.id !== i.id))) close(); });
  if (!box.open) box.showModal();
}

// ---- dialog: add or change a booking ----
function edit(i) {
  const t = TYPES[i.type], draft = structuredClone(i);
  box.innerHTML = `<form method="dialog"><header><span class="tile" style="background:${t.color}">${svg(t.icon)}</span><h2>${i.id ? 'Edit' : 'New'} ${t.name.toLowerCase()}</h2><button type="button" data-close aria-label="Close">×</button></header>
    ${i.type === 'flight' ? '<label class="wide file">Fill in from a Wallet boarding pass (.pkpass)<input type="file" id="pass" accept=".pkpass,application/vnd.apple.pkpass"></label>' : ''}
    <p class="msg" id="hint" role="status"></p>
    ${FORM[i.type].map(([k, label, type, more = '']) => `<label class="input">${label}<input name="${k}" type="${type === 'place' ? 'search' : type}" ${more} autocomplete="off" value="${esc(type === 'place' ? i[k]?.name : i[k])}"></label>${type === 'place' ? `<div class="suggest" id="s-${k}"></div>` : ''}`).join('')}
    <label class="input">Note<textarea name="note" rows="2">${esc(i.note)}</textarea></label>
    <button class="wide save">Save</button></form>`;
  const form = box.querySelector('form'), hint = text => { $('hint').textContent = text; };
  for (const [k, , type] of FORM[i.type]) if (type === 'place') suggest(form.elements[k], $('s-' + k), p => { draft[k] = p; });
  const setPlace = (k, p) => { draft[k] = p; form.elements[k].value = p.name; };

  if (i.type === 'flight') {
    // Route from the flight number. codes: airports on the boarding pass, which win over the database
    const lookup = async codes => {
      const no = form.elements.title.value.replace(/\s/g, '').toUpperCase();
      if (!/^[A-Z\d]{2,3}\d{1,4}[A-Z]?$/.test(no)) return;
      try {
        const r = (await (await fetch('https://api.adsbdb.com/v0/callsign/' + no, { signal: AbortSignal.timeout(12000) })).json()).response?.flightroute;
        if (!r) throw 0;
        for (const [k, a] of [['from', r.origin], ['to', r.destination]]) {
          if (codes ? codes[k] === a.iata_code : !form.elements[k].value) setPlace(k, { name: `${a.municipality} (${a.iata_code})`, lat: a.latitude, lon: a.longitude });
        }
        hint(`${r.airline?.name || no}: ${r.origin.municipality} to ${r.destination.municipality}. Please check it against your ticket.`);
      } catch { if (!codes) hint('No route found for this flight number. Please fill in the airports.'); }
    };
    form.elements.title.onchange = () => lookup();
    $('pass').onchange = async e => {
      try {
        const p = await readPass(await e.target.files[0].arrayBuffer());
        if (!p) return hint('This pass is not a boarding pass.');
        form.elements.title.value = p.flight.replace(/^(..)(\d)/, '$1 $2');
        for (const k of ['ref', 'seat', 'end']) if (p[k]) form.elements[k].value = p[k];
        form.elements.start.value = p.start || p.date + 'T00:00';
        for (const k of ['from', 'to']) setPlace(k, { name: p[k] });
        hint(p.start ? 'Filled in from your boarding pass.' : 'Filled in from your boarding pass. It has no departure time, so please add it.');
        lookup(p);
      } catch (err) { console.error(err); hint('This file could not be read. It has to be a .pkpass file.'); }
    };
  }
  form.onsubmit = e => {
    e.preventDefault();
    const next = { id: i.id || crypto.randomUUID(), type: i.type };
    for (const [k, , type] of FORM[i.type]) {
      const v = form.elements[k].value.trim();
      if (v) next[k] = type !== 'place' ? v : draft[k]?.name === v ? draft[k] : { name: v };
    }
    if (form.elements.note.value.trim()) next.note = form.elements.note.value.trim();
    if (next.link && !web(next.link)) return hint('The link has to start with https://');
    if (next.end && i.type !== 'flight' && next.end < next.start) return hint('The end is before the start.');
    if (store([...items.filter(x => x.id !== next.id), next])) close();
  };
  if (!box.open) box.showModal();
  box.scrollTop = 0;
}
function suggest(input, list, pick) {
  let n = 0;
  input.oninput = () => {
    const run = ++n, text = input.value.trim();
    pick(null); list.innerHTML = '';
    if (text.length > 2) setTimeout(async () => {
      if (run !== n) return;
      const found = (await search(text).catch(() => [])).slice(0, 4);
      if (run !== n) return;
      list.innerHTML = found.map((p, k) => `<button type="button" data-k="${k}">${esc(p.name)}<small>${esc(p.area)}</small></button>`).join('');
      list.onclick = e => { const b = e.target.closest('button'); if (!b) return; const { name, lat, lon } = found[b.dataset.k]; input.value = name; pick({ name, lat, lon }); list.innerHTML = ''; };
    }, 300);
  };
}

// ---- from a connection to the itinerary ----
$('list').addEventListener('click', e => {
  const b = e.target.closest('[data-save]'), t = b && current();
  if (!t) return;
  const r = t.legs.filter(l => l.mode !== 'WALK'), a = r[0], z = r.at(-1);
  const local = (l, k, p) => new Date(ms(l[k])).toLocaleString('sv-SE', { timeZone: p.tz }).slice(0, 16).replace(' ', 'T');
  const place = p => ({ name: p.name, lat: p.lat, lon: p.lon });
  if (store([...items, { id: crypto.randomUUID(), type: 'train', title: r.map(lineName).join(', '), from: place(a.from), to: place(z.to), start: local(a, 'startTime', a.from), end: local(z, 'endTime', z.to) }])) { b.textContent = 'Saved'; b.disabled = true; }
});

// ---- backup ----
$('backup').onclick = async () => {
  const file = new File([JSON.stringify(items, null, 1)], `my-trip-${today()}.json`, { type: 'application/json' });
  if (iPhone && navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
};
$('restore').onchange = async e => {
  try {
    const list = JSON.parse(await e.target.files[0].text());
    const date = s => /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s), text = s => s === undefined || typeof s === 'string';
    const good = list.filter(i => TYPES[i?.type] && typeof i.id === 'string' && typeof i.title === 'string' && date(i.start) && (!i.end || date(i.end)) && [i.ref, i.seat, i.link, i.note, i.from?.name, i.to?.name].every(text));
    const ids = new Set(good.map(i => i.id));
    if (store([...items.filter(i => !ids.has(i.id)), ...good])) note(`${good.length} of ${list.length} bookings restored.`);
  } catch { note('This is not a backup file from this site.'); }
  e.target.value = '';
};
$('mapkey').value = satelliteKey();
$('mapkey').onchange = e => {
  const key = e.target.value.trim();
  if (key && !/^[\w-]+$/.test(key)) return note('This does not look like a MapTiler key.');
  try { localStorage.maptiler = key; location.reload(); } catch { note('This browser blocks storage for the site.'); }
};
$('logo').hidden = !satelliteKey();
render(); drawBookings();
sync();
