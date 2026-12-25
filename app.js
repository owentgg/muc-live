import { style } from './imagery.js';
import { decode, split, trail, vehicleAt } from './geo.js';

const API = 'https://api.transitous.org/api/';
const MUNICH = [11.5755, 48.1374];
const COLORS = { SUBURBAN: '408335', SUBWAY: '0065ae', TRAM: 'd82020', BUS: '00576a' };
export const $ = id => document.getElementById(id);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
export const ms = iso => Date.parse(iso);
const clock = (t, tz) => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: tz }); // tz: local time of the stop
const color = x => '#' + (/^[0-9a-f]{6}$/i.test(x.routeColor) ? x.routeColor : COLORS[x.mode] || '4a5058');
export const lineName = l => l.routeShortName || l.displayName || '?';
// Icons on a 24 x 24 grid
export const ICONS = {
  train: 'M7 2h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3l2 3h-2.6l-2-3H9.6l-2 3H5l2-3a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3zM7 5v6h10V5zM8.5 13a1.4 1.4 0 1 0 0 2.8a1.4 1.4 0 0 0 0-2.8zM15.5 13a1.4 1.4 0 1 0 0 2.8a1.4 1.4 0 0 0 0-2.8z',
  tram: 'M8 1h8v1.7h-3.1V4.5H16a3 3 0 0 1 3 3V15a3 3 0 0 1-2.6 3l2 3h-2.5l-2-3h-3.8l-2 3H4.6l2-3A3 3 0 0 1 5 15V7.5a3 3 0 0 1 3-3h3.1V2.7H8zM7.5 7.5v5h9v-5zM12 13.8a1.4 1.4 0 1 0 0 2.8a1.4 1.4 0 0 0 0-2.8z',
  plane: 'M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z',
  bed: 'M7 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm12-6h-8v7H3V5H1v15h2v-3h18v3h2v-9a4 4 0 0 0-4-4z',
  pin: 'M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z',
  bus: 'M3 5h16a2 2 0 0 1 2 2v10h-2a2.5 2.5 0 0 1-5 0h-4a2.5 2.5 0 0 1-5 0H3zM5 7.5v4h3.5v-4zM10 7.5v4h3.5v-4zM15 7.5v4h4v-4z',
};
const kind = x => ({ BUS: 'bus', COACH: 'bus', TRAM: 'tram' })[x.mode] || 'train';
const get = async path => {
  const r = await fetch(API + path, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw Error(`Transitous ${r.status}`);
  return r.json();
};

export const sel = { from: null, via0: null, via1: null, to: null };
let me = null, trips = [], chosen = null, tracked = null, updated = 0, planned = 0, failed = false;

// ---- map ----
export const map = new maplibregl.Map({
  container: 'map', center: MUNICH, zoom: 13.2, attributionControl: false, dragRotate: false, pitchWithRotate: false,
  style,
});
map.touchZoomRotate.disableRotation();
const wide = () => innerWidth >= 800;
export const padding = () => wide() ? { left: 440, top: 60, right: 60, bottom: 60 } : { left: 40, right: 40, top: 80, bottom: $('sheet').offsetHeight + 30 };
// Centre of the part of the map the sheet leaves free
const offset = () => wide() ? [200, 0] : [0, -$('sheet').offsetHeight / 2];
export const points = features => ({ type: 'FeatureCollection', features });
export const lineOf = (coordinates, properties) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties });
export const point = (pos, properties = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: pos }, properties });

let loaded;
export const ready = new Promise(ok => { loaded = ok; });
map.on('load', () => {
  for (const id of ['paths', 'route', 'trails', 'vehicles', 'bookings', 'tracked', 'me']) map.addSource(id, { type: 'geojson', data: points([]) });
  const line = (id, source, paint) => map.addLayer({ id, type: 'line', source, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint });
  line('paths-case', 'paths', { 'line-color': '#fff', 'line-width': 5, 'line-opacity': .8 });
  line('paths', 'paths', { 'line-color': ['get', 'color'], 'line-width': 3 });
  line('route-case', 'route', { 'line-color': '#fff', 'line-width': ['+', ['get', 'width'], 3] });
  line('route', 'route', { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'] });
  // butt ends, so that the three parts of a trail do not overlap
  map.addLayer({ id: 'trails-case', type: 'line', source: 'trails', paint: { 'line-color': '#fff', 'line-width': 7, 'line-opacity': ['*', .75, ['get', 'opacity']] } });
  map.addLayer({ id: 'trails', type: 'line', source: 'trails', paint: { 'line-color': ['get', 'color'], 'line-width': 4.5, 'line-opacity': ['get', 'opacity'] } });
  const badges = (id, size) => map.addLayer({ id, type: 'symbol', source: id, layout: { 'icon-image': ['get', 'icon'], 'icon-size': size, 'icon-allow-overlap': true, 'icon-ignore-placement': true }, paint: { 'icon-opacity': ['get', 'opacity'] } });
  badges('vehicles', ['interpolate', ['linear'], ['zoom'], 12, .7, 15, 1]);
  badges('bookings', 1.1);
  map.addLayer({ id: 'me', type: 'circle', source: 'me', paint: { 'circle-radius': 8, 'circle-color': '#1a73e8', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  badges('tracked', 1.35);
  addLabels();
  map.on('click', 'vehicles', e => { const t = trips[e.features[0].properties.trip]; if (t) choose(t); });
  showMe();
  draw();
  setInterval(tick, 1000);
  loaded();
});

// Street and place names on top of the photo. The map works without them.
async function addLabels() {
  try {
    const style = await (await fetch('https://tiles.openfreemap.org/styles/positron')).json();
    map.setGlyphs(style.glyphs);
    map.addSource('openmaptiles', style.sources.openmaptiles);
    for (const l of style.layers) {
      if (l.type !== 'symbol' || /shield|label_other/.test(l.id)) continue;
      map.addLayer({ ...l, layout: { ...l.layout, 'text-field': ['coalesce', ['get', 'name:de'], ['get', 'name:latin'], ['get', 'name']] }, paint: { 'text-color': '#fff', 'text-halo-color': '#0b0f13', 'text-halo-width': 1.4 } }, 'paths-case');
    }
  } catch (e) { console.error(e); }
}

// Draws "icon + line number" when the map first asks for it. id: kind|colour|line
map.on('styleimagemissing', ({ id }) => {
  const [shape, fill, ...line] = id.split('|');
  if (!ICONS[shape]) return;
  const R = 3, text = line.join('|'), c = document.createElement('canvas'), g = c.getContext('2d');
  const font = '700 14px -apple-system, system-ui, sans-serif';
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 36, h = 26;
  c.width = (w + 6) * R; c.height = (h + 6) * R;
  g.scale(R, R); g.translate(3, 2); g.font = font;
  g.shadowColor = '#000a'; g.shadowBlur = 3 * R; g.shadowOffsetY = R;
  g.fillStyle = '#fff'; g.beginPath(); g.roundRect(0, 0, w, h, 9); g.fill();
  g.shadowColor = 'transparent';
  g.fillStyle = fill; g.beginPath(); g.roundRect(1.5, 1.5, w - 3, h - 3, 7.5); g.fill();
  g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, 27, h / 2 + .5);
  g.translate(7, 4.5); g.scale(.71, .71); g.fill(new Path2D(ICONS[shape]), 'evenodd');
  if (!map.hasImage(id)) map.addImage(id, g.getImageData(0, 0, c.width, c.height), { pixelRatio: R });
});

// ---- the vehicles that matter: every ride of the connections on offer, or of the chosen one ----
const HORIZON = 90 * 60000; // later rides are not on the road yet
const relevant = () => (chosen ? [chosen] : trips).flatMap(t => rides(t).map(l => ({ l, trip: trips.indexOf(t) })))
  .filter(({ l }) => l.tripId && ms(l.startTime) < Date.now() + HORIZON && ms(l.endTime) > Date.now());
let following = 0;
async function followRides() {
  const run = ++following, legs = relevant().map(x => x.l), ids = [...new Set(legs.map(l => l.tripId))].slice(0, 15);
  const done = await Promise.allSettled(ids.map(async id => {
    const full = (await get('v6/trip?' + new URLSearchParams({ tripId: id }))).legs.find(x => x.legGeometry);
    const stops = toStops(full), segs = split(stops, decode(full.legGeometry.points, full.legGeometry.precision));
    for (const l of legs) if (l.tripId === id) update(l, full, stops, segs);
  }));
  if (run !== following) return;
  for (const d of done) if (d.reason) console.error(d.reason);
  if (ids.length) { failed = done.every(d => d.reason); if (!failed) updated = Date.now(); }
}
function update(l, full, stops, segs) {
  const a = indexOf(stops, l.from), b = indexOf(stops, l.to);
  l.full = { stops, segs, a, b };
  if (a >= 0 && stops[a].departure) l.startTime = stops[a].departure;
  if (b >= 0 && stops[b].arrival) l.endTime = stops[b].arrival;
  l.realTime = full.realTime;
  l.cancelled = full.cancelled || stops[a]?.cancelled || stops[b]?.cancelled;
}

// The last stretch of a vehicle's way in three parts, fading out towards the back
const trailOf = (segs, now, length, color, strength) => [.3, .6, 1].flatMap((opacity, i) => {
  const line = trail(segs, now - length * (3 - i) / 3, now - length * (2 - i) / 3);
  return line.length > 1 ? [lineOf(line, { color, opacity: opacity * strength })] : [];
});
function drawVehicles(now) {
  const badges = [], trails = [];
  if (chosen) { if (tracked) trails.push(...tracked.trails); }
  else {
    const seen = new Set();
    for (const { l, trip } of relevant()) {
      if (!l.full || seen.has(l.tripId)) continue;
      const v = vehicleAt(l.full.segs, now);
      if (!v || (v.at && v.next === 0) || v.next > l.full.b) continue; // not started, or past the exit
      seen.add(l.tripId);
      const opacity = l.realTime ? 1 : .6;
      badges.push(point(v.pos, { icon: `${kind(l)}|${color(l)}|${lineName(l)}`, trip, opacity }));
      trails.push(...trailOf(l.full.segs, now, 300000, color(l), opacity));
    }
  }
  map.getSource('vehicles').setData(points(badges));
  map.getSource('trails').setData(points(trails));
}

// ---- location ----
const firstFix = new Promise((ok, no) => {
  if (!navigator.geolocation) return no();
  navigator.geolocation.watchPosition(p => { me = { lat: p.coords.latitude, lon: p.coords.longitude, name: 'your start' }; showMe(); ok(me); }, () => me || no(), { enableHighAccuracy: true, maximumAge: 15000 });
});
firstFix.then(() => { if (!chosen) map.easeTo({ center: [me.lon, me.lat], zoom: 14.5, offset: offset(), duration: 0 }); }, () => {});
const showMe = () => me && map.getSource('me')?.setData(points([point([me.lon, me.lat])]));
$('locate').onclick = () => firstFix.then(() => map.easeTo({ center: [me.lon, me.lat], zoom: 15, offset: offset() }), () => message('Location is off for this site. You can type where you start.'));

// ---- search ----
const recent = () => { try { return JSON.parse(localStorage.recent) || []; } catch { return []; } };
const saveRecent = p => { try { localStorage.recent = JSON.stringify([p, ...recent().filter(r => r.name !== p.name)].slice(0, 6)); } catch {} };
export const search = async (text, placeBias = 5) => {
  const c = map.getCenter(); // what you look at, so that it also works for a trip far away
  const seen = new Set();
  return (await get('v1/geocode?' + new URLSearchParams({ text, place: `${c.lat},${c.lng}`, placeBias })))
    .filter(p => p.modes?.join() !== 'RIDE_SHARING')
    .map(p => ({ name: p.name, lat: p.lat, lon: p.lon, area: [p.areas?.find(a => a.default)?.name, p.country !== 'DE' && p.country].filter(Boolean).join(', '), stop: p.type === 'STOP', key: p.id?.match(/de:\d+:\d+/)?.[0] })) // key: the same station in several feeds
    .filter(p => { const k = p.key || p.name + p.area + p.stop; return !seen.has(k) && seen.add(k); }).slice(0, 7);
};
const FIELDS = Object.keys(sel);
let field = 'to', typed = 0, places = [];
function showPlaces(list) {
  places = list;
  $('list').innerHTML = list.map((p, i) => `<button class="row" data-place="${i}"><div>${esc(p.name)}<small>${p.stop ? 'Stop' : 'Place'}${p.area ? ', ' + esc(p.area) : ''}</small></div></button>`).join('');
}
const isVia = id => id.startsWith('via');
const showRecent = () => showPlaces(recent());
const typing = on => { $('sheet').classList.toggle('typing', on); $('back').hidden = !on && !chosen; $('back').textContent = on ? '‹ Map' : '‹ All connections'; };
// A route search still running must not replace the suggestions
const edit = id => { field = id; planRun++; typing(true); };
for (const id of FIELDS) {
  $(id).onfocus = () => { edit(id); showRecent(); };
  $(id).oninput = () => {
    edit(id);
    const n = ++typed, text = $(id).value.trim();
    sel[id] = null;
    if (text.length < 2) return showRecent();
    setTimeout(async () => {
      if (n !== typed) return;
      try {
        const found = await search(text);
        if (n === typed) found.length ? showPlaces(found) : message('Nothing found. Try a stop name or a street with its number.');
      } catch { if (n === typed) message('Search is not reachable. Check your connection and try again.'); }
    }, 250);
  };
}
$('form').onsubmit = e => { e.preventDefault(); if (places[0] && $(field).value.trim()) pick(places[0]); };
const message = html => { places = []; $('list').innerHTML = `<p class="msg">${html}</p>`; };

// Used by My trip
export const current = () => chosen;
export function goTo(p) {
  chosen = null;
  sel.to = p; sel.via0 = sel.via1 = null;
  $('mode').value = 'now'; $('time').hidden = true; $('form').hidden = false;
  stopTyping();
}
function pick(p) {
  sel[field] = p;
  saveRecent(p);
  stopTyping();
}
// Back to the map: every field shows what is really selected, empty stops disappear
function stopTyping() {
  typed++;
  $(field).blur();
  typing(false);
  for (const id of FIELDS) {
    $(id).value = sel[id]?.name || '';
    if (isVia(id)) $(id).parentElement.hidden = !sel[id];
  }
  $('add').hidden = !!(sel.via0 && sel.via1);
  if (sel.to) plan(true); else home();
}
for (const i of [0, 1]) {
  $('stay' + i).innerHTML = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120].map(m => `<option value="${m}">${m} min</option>`).join('');
  $('stay' + i).value = 10;
  $('stay' + i).onchange = () => sel['via' + i] && stopTyping();
}
$('fields').onclick = e => { const i = e.target.dataset.remove; if (i) { field = 'via' + i; sel[field] = null; stopTyping(); } };
$('add').onclick = () => { const id = sel.via0 ? 'via1' : 'via0'; $(id).parentElement.hidden = false; $(id).focus(); };
$('mode').onchange = () => {
  $('time').hidden = $('mode').value === 'now';
  if (!$('time').hidden && !$('time').value) {
    const d = new Date(Date.now() + 3600000);
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    $('time').value = d.toISOString().slice(0, 16);
  }
  stopTyping();
};
$('time').onchange = stopTyping;
const later = () => $('mode').value !== 'now' && $('time').value;

// ---- connections ----
const rides = t => t.legs.filter(l => l.mode !== 'WALK');
const leaveAt = t => {
  const i = t.legs.findIndex(l => l.mode !== 'WALK');
  return i < 0 ? Date.now() : ms(t.legs[i].startTime) - t.legs.slice(0, i).reduce((s, l) => s + l.duration * 1000 + (l.stay?.ms || 0), 0);
};
const day = (t, tz) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', timeZone: tz });
const when = (t, sentence, tz) => {
  const m = Math.floor((t - Date.now()) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return (sentence ? 'in ' : '') + m + ' min';
  const at = clock(t, tz);
  return m < 1440 && day(t, tz) === day(Date.now(), tz) ? (sentence ? 'at ' : '') + at : `${day(t, tz)} ${at}`;
};
const delay = (real, planned) => {
  const m = Math.round((real - planned) / 60000);
  return m > 0 ? `<span class="late">${m} min late</span>` : m < 0 ? `<span class="late">${-m} min early</span>` : '<span class="ok">On time</span>';
};
const badge = l => `<span class="b" style="background:${color(l)}"><svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" role="img" aria-label="${kind(l)}"><path d="${ICONS[kind(l)]}"/></svg>${esc(lineName(l))}</span>`;

const vias = () => [0, 1].filter(i => sel['via' + i]).map(i => ({ place: sel['via' + i], ms: $('stay' + i).value * 60000 }));

// All ways from a to b, walking included. time: ms, or falsy for now
async function ways(a, b, time, arriveBy, n) {
  const d = await get('v6/plan?' + new URLSearchParams({
    fromPlace: `${a.lat},${a.lon}`, toPlace: `${b.lat},${b.lon}`, numItineraries: n,
    ...time && { time: new Date(time).toISOString(), arriveBy },
  }));
  const all = [...(d.direct || []).slice(0, 1), ...d.itineraries.filter(t => rides(t).length)];
  for (const t of all) if (t.legs.at(-1).mode === 'WALK') t.legs.at(-1).to.name = b.name;
  return all;
}
// With stops on the way: plan part by part and join. "Arrive by" starts with the last part and works backwards.
async function journeys(start) {
  const stops = vias(), places = [start, ...stops.map(s => s.place), sel.to], back = $('mode').value === 'arrive';
  const time = later() && ms(later());
  if (!stops.length) return ways(start, sel.to, time, back, 6);
  const parts = places.slice(1).map((p, i) => [places[i], p]);
  const [first, ...rest] = back ? parts.toReversed() : parts;
  let found = (await ways(...first, time, back, 4)).slice(0, 4);
  for (const [i, part] of rest.entries()) {
    const stop = back ? stops[stops.length - 1 - i] : stops[i];
    if (!found.length) break;
    // One request for all of them, because Transitous slows down many requests in a row
    const limit = t => back ? ms(t.startTime) - stop.ms : ms(t.endTime) + stop.ms;
    const options = await ways(...part, back ? Math.max(...found.map(limit)) : Math.min(...found.map(limit)), back, 8);
    found = found.map(t => {
      const fits = options.filter(w => back ? ms(w.endTime) <= limit(t) : ms(w.startTime) >= limit(t));
      const next = structuredClone(fits.sort((x, y) => back ? ms(y.startTime) - ms(x.startTime) : ms(x.endTime) - ms(y.endTime))[0]);
      if (!next) return null;
      const [x, y] = back ? [next, t] : [t, next];
      x.legs.at(-1).stay = { name: stop.place.name, ms: stop.ms };
      return { startTime: x.startTime, endTime: y.endTime, duration: (ms(y.endTime) - ms(x.startTime)) / 1000, legs: [...x.legs, ...y.legs] };
    }).filter(Boolean);
  }
  return found;
}

let planRun = 0;
async function plan(loud) {
  const run = ++planRun;
  if (loud) {
    chosen = tracked = null; trips = []; draw(); message('Finding connections…');
    await new Promise(r => setTimeout(r, 300)); // several quick changes: only the last one asks the server
    if (run !== planRun) return;
  }
  const start = sel.from || me || await firstFix.catch(() => null);
  if (run !== planRun) return;
  if (!start) return message('Allow location for this site, or type where you start.');
  try {
    const found = await journeys(start);
    if (run !== planRun) return;
    trips = found;
    planned = Date.now(); failed = false;
    if (!chosen) {
      showTrips(); draw();
      if (loud) fitTrips();
      await followRides();
      if (!chosen && run === planRun) { showTrips(); if (loud) fitTrips(); }
    }
  } catch (e) {
    console.error(e); failed = true;
    if (loud && run === planRun) message('Transitous is not answering. <button id="retry" class="b" style="background:#0065ae">Try again</button>');
  }
}
// With the live delay of the last ride
const arrival = t => {
  const i = t.legs.findLastIndex(l => l.mode !== 'WALK');
  return i < 0 ? ms(t.endTime) : ms(t.legs[i].endTime) + t.legs.slice(i + 1).reduce((s, l) => s + l.duration * 1000, 0);
};
function showTrips() {
  if ($('sheet').classList.contains('typing')) return;
  const list = trips.map((t, i) => ({ t, i, leave: leaveAt(t) })).filter(x => x.leave > Date.now() - 60000);
  if (!list.length) return message(later() ? 'No connection found for this time.' : 'No connection found for now.');
  $('list').innerHTML = list.map(({ t, i, leave }) => {
    const r = rides(t), end = arrival(t), tz = r[0]?.from.tz, tzEnd = r.at(-1)?.to.tz;
    if (!r.length) return `<button class="row" data-trip="${i}"><div class="when">Walk<b>${Math.round(t.duration / 60)} min</b></div><div>Arrive ${clock(end)}<small>On foot all the way</small></div></button>`;
    const f = r[0], gone = r.some(l => l.cancelled);
    return `<button class="row" data-trip="${i}"><div class="when">Leave<b data-leave="${leave}" data-tz="${esc(tz)}"${when(leave, false, tz).length > 6 ? ' class="long"' : ''}>${when(leave, false, tz)}</b></div><div><div class="badges">${r.map(badge).join('<i>›</i>')}</div>${clock(ms(f.startTime), tz)} from ${esc(f.from.name)}<small>${gone ? '<span class="late">Cancelled</span>' : f.realTime ? delay(ms(f.startTime), ms(f.scheduledStartTime)) : 'Timetable only'}, arrive ${clock(end, tzEnd)} (${Math.round((end - leave) / 60000)} min)</small></div></button>`;
  }).join('');
}

// ---- one connection, followed live ----
const toStops = l => [l.from, ...(l.intermediateStops || []), l.to].map(s => ({ name: s.name, id: s.stopId, lat: s.lat, lon: s.lon, cancelled: s.cancelled, arr: ms(s.arrival || s.departure), dep: ms(s.departure || s.arrival), arrival: s.arrival, departure: s.departure }));
const indexOf = (stops, s) => { const i = stops.findIndex(x => x.id === s.stopId); return i < 0 ? stops.findIndex(x => x.name === s.name) : i; };

async function refreshChosen() {
  const t = chosen;
  if (!t || document.hidden) return;
  await followRides();
  if (t === chosen) { showChosen(); tick(); }
}
function tooTight(t, leg) { // the previous ride arrives too late for the walk to this one
  const i = t.legs.indexOf(leg), p = t.legs.slice(0, i).findLastIndex(l => l.mode !== 'WALK');
  if (p < 0) return false;
  return ms(t.legs[p].endTime) + t.legs.slice(p + 1, i).reduce((s, l) => s + l.duration * 1000, 0) > ms(leg.startTime);
}
function choose(t) {
  chosen = t;
  showChosen(); draw(); tick(); $('scroll').scrollTop = 0;
  const box = new maplibregl.LngLatBounds();
  for (const l of t.legs) for (const p of decode(l.legGeometry.points, l.legGeometry.precision)) box.extend(p);
  const fit = () => map.fitBounds(box, { padding: padding(), maxZoom: 16 });
  fit();
  refreshChosen().then(() => { // bring the approaching vehicle into view, unless it is still far out of town
    const p = tracked?.badge.geometry.coordinates;
    if (t === chosen && p && box.getCenter().distanceTo(new maplibregl.LngLat(...p)) < 15000) { box.extend(p); fit(); }
  });
}
function showChosen() {
  const t = chosen, top = $('scroll').scrollTop;
  $('form').hidden = true; typing(false);
  const legs = t.legs.map((l, i) => {
    const after = t.legs.slice(i + 1), k = after.findIndex(x => x.mode !== 'WALK');
    // time at the stop = until the next ride, minus the walk to it
    const free = k < 0 ? l.stay?.ms : ms(after[k].startTime) - after.slice(0, k).reduce((s, x) => s + x.duration * 1000, 0) - ms(l.endTime);
    const stay = l.stay ? `<div class="stay">Your stop: ${Math.round(free / 60000)} min at ${esc(l.stay.name)}</div>` : '';
    if (l.mode === 'WALK') return `<div class="walk">Walk ${Math.max(1, Math.round(l.duration / 60))} min to ${esc(l.to.name)}</div>${stay}`;
    const track = l.from.track || l.from.scheduledTrack;
    return `<div class="leg" style="--c:${color(l)}"><time>${clock(ms(l.startTime), l.from.tz)}</time><div class="rail"></div><div class="what"><b>${esc(l.from.name)}</b>${track ? `, platform ${esc(track)}` : ''}<div class="badges" style="margin-top:6px">${badge(l)} to ${esc(l.headsign)}</div><small>${l.cancelled ? '<span class="late">Cancelled</span>' : l.realTime ? delay(ms(l.startTime), ms(l.scheduledStartTime)) : 'Timetable only'}${tooTight(t, l) ? ', <span class="late">you may miss this change</span>' : ''}</small></div><time>${clock(ms(l.endTime), l.to.tz)}</time><div class="off"><b>${esc(l.to.name)}</b></div></div>${stay}`;
  });
  $('list').innerHTML = '<div class="track" id="track"></div>' + legs.join('') + (rides(t).length ? '<button class="wide" data-save>Save to My trip</button>' : '');
  $('scroll').scrollTop = top;
}
function follow(now) {
  const l = rides(chosen).find(x => now < ms(x.endTime));
  if (!l) { tracked = null; return ['Trip finished', '']; }
  const board = ms(l.startTime), first = l === rides(chosen)[0], leave = leaveAt(chosen);
  const head = l.cancelled ? `${lineName(l)} is cancelled` : now >= board ? `Get off at ${l.to.name}, ${clock(ms(l.endTime), l.to.tz)}`
    : first && leave > now ? `Leave ${when(leave, true, l.from.tz)}` : `${lineName(l)} leaves ${when(board, true, l.from.tz)}`;
  if (!l.full) return [head, `Locating the ${lineName(l)}…`];
  const { stops, segs, a, b } = l.full, v = vehicleAt(segs, now);
  if (!v) { tracked = null; return [head, '']; }
  tracked = { badge: point(v.pos, { icon: `${kind(l)}|${color(l)}|${lineName(l)}`, opacity: 1 }), trails: trailOf(segs, now, 600000, color(l), 1) };
  if (v.next === 0) return [head, `${lineName(l)} starts at ${stops[0].name} ${when(stops[0].dep, true, l.from.tz)}`];
  const n = (now >= board ? b : a) - v.next;
  const where = `${lineName(l)} is ${v.at ? 'at' : 'arriving at'} ${stops[v.next].name}`;
  return [head, n > 0 ? `${where}, ${n} ${n === 1 ? 'stop' : 'stops'} before ${now >= board ? 'your exit' : 'you'}` : where];
}
// The chosen connection, or all on offer as thinner lines
function draw() {
  map.getSource('route')?.setData(points((chosen ? [chosen] : trips).flatMap(t => t.legs.map(l =>
    lineOf(decode(l.legGeometry.points, l.legGeometry.precision), l.mode === 'WALK' ? { color: '#5b6570', width: chosen ? 3 : 1 } : { color: color(l), width: chosen ? 5 : 3 })))));
}
function fitTrips() {
  const box = new maplibregl.LngLatBounds();
  for (const t of trips) for (const l of t.legs) for (const p of decode(l.legGeometry.points, l.legGeometry.precision)) box.extend(p);
  if (box.isEmpty()) return;
  const centre = box.getCenter();
  for (const { l } of relevant()) { // approaching vehicles too, unless they are still far out of town
    const v = l.full && vehicleAt(l.full.segs, Date.now());
    if (v && v.next <= l.full.a && centre.distanceTo(new maplibregl.LngLat(...v.pos)) < 15000) box.extend(v.pos);
  }
  map.fitBounds(box, { padding: padding(), maxZoom: 16 });
}
function home() {
  chosen = tracked = null; $('form').hidden = false; typing(false); draw();
  if (sel.to) showTrips(); else showPlaces(recent());
}
$('back').onclick = () => { if ($('sheet').classList.contains('typing')) return stopTyping(); home(); fitTrips(); followRides(); if (Date.now() - planned > 60000) plan(); };
$('list').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.place) { if (!$('sheet').classList.contains('typing')) field = 'to'; pick(places[b.dataset.place]); }
  else if (b.dataset.trip) choose(trips[b.dataset.trip]);
  else if (b.id === 'retry') plan(true);
};
// Leaving the search without picking anything
map.on('click', () => { if ($('sheet').classList.contains('typing')) stopTyping(); });

// ---- clockwork ----
function tick() {
  const now = Date.now();
  if (document.hidden) return;
  if (chosen && $('track')) {
    const [head, sub] = follow(now), html = `<strong>${esc(head)}</strong>${esc(sub)}`;
    if ($('track').innerHTML !== html) $('track').innerHTML = html;
  }
  drawVehicles(now);
  map.getSource('tracked').setData(points(chosen && tracked ? [tracked.badge] : []));
  for (const el of document.querySelectorAll('[data-leave]')) el.textContent = when(+el.dataset.leave, false, el.dataset.tz || undefined);
  $('status').hidden = !failed && !((chosen || trips.length) && updated);
  $('status').textContent = failed ? 'No connection' + (updated ? ', data from ' + clock(updated) : '') : `Live, ${clock(updated)}`;
}
setInterval(() => { if (document.hidden) return; if (chosen) refreshChosen(); else if (sel.to && !vias().length) plan(); else followRides(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (chosen) refreshChosen(); else if (sel.to) plan(); } });

// ---- opened from an iOS Shortcut: #to=Marienplatz or #to=48.137,11.575 ----
async function fromHash() {
  const want = new URLSearchParams(location.hash.slice(1).replace(/\+/g, '%2B')).get('to')?.trim();
  if (!want) return home();
  const c = want.match(/^(-?\d+\.\d+),\s*(-?\d+\.\d+)$/);
  message('Finding connections…');
  try { sel.to = c ? { lat: +c[1], lon: +c[2], name: 'Destination' } : (await search(want))[0]; } catch { return message('Search is not reachable. Check your connection and try again.'); }
  $('to').value = sel.to?.name || want;
  if (sel.to) plan(true); else message('Nothing found. Try a stop name or a street with its number.');
}
addEventListener('hashchange', fromHash);
fromHash();
