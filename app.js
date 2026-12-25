import { decode, split, trail, vehicleAt } from './geo.js';

const API = 'https://api.transitous.org/api/';
const MUNICH = [11.5755, 48.1374];
const COLORS = { SUBURBAN: '408335', SUBWAY: '0065ae', TRAM: 'd82020', BUS: '00576a' };
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const ms = iso => Date.parse(iso);
const clock = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
const color = x => '#' + (/^[0-9a-f]{6}$/i.test(x.routeColor) ? x.routeColor : COLORS[x.mode] || '4a5058');
const lineName = l => l.routeShortName || l.displayName || '?';
// Icons on a 24 x 24 grid
const ICONS = {
  train: 'M7 2h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3l2 3h-2.6l-2-3H9.6l-2 3H5l2-3a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3zM7 5v6h10V5zM8.5 13a1.4 1.4 0 1 0 0 2.8a1.4 1.4 0 0 0 0-2.8zM15.5 13a1.4 1.4 0 1 0 0 2.8a1.4 1.4 0 0 0 0-2.8z',
  tram: 'M8 1h8v1.7h-3.1V4.5H16a3 3 0 0 1 3 3V15a3 3 0 0 1-2.6 3l2 3h-2.5l-2-3h-3.8l-2 3H4.6l2-3A3 3 0 0 1 5 15V7.5a3 3 0 0 1 3-3h3.1V2.7H8zM7.5 7.5v5h9v-5zM12 13.8a1.4 1.4 0 1 0 0 2.8a1.4 1.4 0 0 0 0-2.8z',
  bus: 'M3 5h16a2 2 0 0 1 2 2v10h-2a2.5 2.5 0 0 1-5 0h-4a2.5 2.5 0 0 1-5 0H3zM5 7.5v4h3.5v-4zM10 7.5v4h3.5v-4zM15 7.5v4h4v-4z',
};
const kind = x => ({ BUS: 'bus', COACH: 'bus', TRAM: 'tram' })[x.mode] || 'train';
const get = async path => {
  const r = await fetch(API + path, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw Error(`Transitous ${r.status}`);
  return r.json();
};

const sel = { from: null, via0: null, via1: null, to: null };
let me = null, trips = [], chosen = null, tracked = null, vehicles = [], updated = 0, planned = 0, failed = false;

// ---- map ----
const map = new maplibregl.Map({
  container: 'map', center: MUNICH, zoom: 13.2, attributionControl: false, dragRotate: false, pitchWithRotate: false,
  style: {
    version: 8,
    sources: { photo: { type: 'raster', tiles: ['https://wmtsod1.bayernwolke.de/wmts/by_dop/smerc/{z}/{x}/{y}'], tileSize: 256, maxzoom: 19 } },
    layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#1b2127' } }, { id: 'photo', type: 'raster', source: 'photo', paint: { 'raster-brightness-max': .8, 'raster-saturation': -.15 } }],
  },
});
map.touchZoomRotate.disableRotation();
const wide = () => innerWidth >= 800;
const padding = () => wide() ? { left: 440, top: 60, right: 60, bottom: 60 } : { left: 40, right: 40, top: 80, bottom: $('sheet').offsetHeight + 30 };
// Centre of the part of the map the sheet leaves free
const offset = () => wide() ? [200, 0] : [0, -$('sheet').offsetHeight / 2];
const points = features => ({ type: 'FeatureCollection', features });
const lineOf = (coordinates, properties) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties });
const point = (pos, properties = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: pos }, properties });

map.on('load', () => {
  for (const id of ['route', 'trails', 'vehicles', 'tracked', 'me']) map.addSource(id, { type: 'geojson', data: points([]) });
  const line = (id, source, paint) => map.addLayer({ id, type: 'line', source, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint });
  line('route-case', 'route', { 'line-color': '#fff', 'line-width': ['+', ['get', 'width'], 3] });
  line('route', 'route', { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'] });
  // butt ends, so that the three parts of a trail do not overlap
  map.addLayer({ id: 'trails-case', type: 'line', source: 'trails', paint: { 'line-color': '#fff', 'line-width': 7, 'line-opacity': ['*', .75, ['get', 'opacity']] } });
  map.addLayer({ id: 'trails', type: 'line', source: 'trails', paint: { 'line-color': ['get', 'color'], 'line-width': 4.5, 'line-opacity': ['get', 'opacity'] } });
  const badges = (id, size) => map.addLayer({ id, type: 'symbol', source: id, layout: { 'icon-image': ['get', 'icon'], 'icon-size': size, 'icon-allow-overlap': true, 'icon-ignore-placement': true }, paint: { 'icon-opacity': ['get', 'opacity'] } });
  badges('vehicles', ['interpolate', ['linear'], ['zoom'], 12, .7, 15, 1]);
  map.addLayer({ id: 'me', type: 'circle', source: 'me', paint: { 'circle-radius': 8, 'circle-color': '#1a73e8', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  badges('tracked', 1.35);
  addLabels();
  map.on('click', 'vehicles', e => {
    const p = e.features[0].properties;
    new maplibregl.Popup({ closeButton: false, offset: 14 }).setLngLat(e.features[0].geometry.coordinates)
      .setHTML(`<b>${esc(p.line)}</b> next stop ${esc(p.next)}, ${clock(p.arr)}<br>${p.live ? delay(p.arr, p.planned) : 'Timetable only, no live data'}`).addTo(map);
  });
  map.on('moveend', () => { clearTimeout(moveTimer); moveTimer = setTimeout(loadVehicles, 700); });
  showMe();
  draw();
  loadVehicles();
  setInterval(tick, 1000);
});
let moveTimer;

// Street and place names on top of the photo. The map works without them.
async function addLabels() {
  try {
    const style = await (await fetch('https://tiles.openfreemap.org/styles/positron')).json();
    map.setGlyphs(style.glyphs);
    map.addSource('openmaptiles', style.sources.openmaptiles);
    for (const l of style.layers) {
      if (l.type !== 'symbol' || /shield|label_other/.test(l.id)) continue;
      map.addLayer({ ...l, layout: { ...l.layout, 'text-field': ['coalesce', ['get', 'name:de'], ['get', 'name']] }, paint: { 'text-color': '#fff', 'text-halo-color': '#0b0f13', 'text-halo-width': 1.4 } }, 'route-case');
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

// ---- all vehicles in view ----
async function loadVehicles() {
  if (chosen || document.hidden) return; // following one connection needs no city-wide data
  if (map.getZoom() < 12) { vehicles = []; updated = 0; return; }
  const b = map.getBounds(), now = Date.now();
  const asked = loadVehicles.asked = now;
  try {
    // From 3 minutes ago (for the trails) to 4 minutes ahead (so a refresh every 2 minutes is enough)
    const q = new URLSearchParams({
      zoom: Math.floor(map.getZoom()), precision: 5, min: `${b.getSouth()},${b.getWest()}`, max: `${b.getNorth()},${b.getEast()}`,
      startTime: new Date(now - 180000).toISOString(), endTime: new Date(now + 240000).toISOString(),
    });
    const data = await get('v6/map/trips?' + q);
    if (asked !== loadVehicles.asked) return;
    const byTrip = new Map();
    for (const s of data) {
      const { tripId, displayName } = s.trips[0];
      if (!tripId.includes('de-DELFI') || !displayName || displayName === '?') continue; // other feeds repeat the same trains
      const seg = { line: displayName.split(' ')[0], kind: kind(s), color: color(s), live: s.realTime, dep: ms(s.departure), arr: ms(s.arrival), planned: ms(s.scheduledArrival), next: s.to.name, poly: s.polyline };
      byTrip.has(tripId) ? byTrip.get(tripId).push(seg) : byTrip.set(tripId, [seg]);
    }
    vehicles = [...byTrip.values()].map(v => v.sort((x, y) => x.dep - y.dep));
    updated = now; failed = false;
  } catch (e) { console.error(e); failed = true; }
}

// The last stretch of a vehicle's way in three parts, fading out towards the back
const trailOf = (segs, now, length, color, strength) => [.3, .6, 1].flatMap((opacity, i) => {
  const line = trail(segs, now - length * (3 - i) / 3, now - length * (2 - i) / 3);
  return line.length > 1 ? [lineOf(line, { color, opacity: opacity * strength })] : [];
});
function drawVehicles(now) {
  const badges = [], trails = [];
  if (chosen) { if (tracked) trails.push(...tracked.trails); }
  else for (const segs of vehicles) {
    for (const s of segs) if (s.arr > now - 150000) s.path ??= decode(s.poly, 5);
    const live = segs.filter(s => s.path?.length), v = vehicleAt(live, now);
    if (!v || (v.at && v.next === 0)) continue;
    const s = live[v.at ? v.next : v.next - 1], opacity = s.live ? 1 : .5;
    badges.push(point(v.pos, { icon: `${s.kind}|${s.color}|${s.line}`, line: s.line, live: s.live, next: s.next, arr: s.arr, planned: s.planned, opacity }));
    trails.push(...trailOf(live, now, 150000, s.color, opacity));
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
$('locate').onclick = () => firstFix.then(() => map.easeTo({ center: [me.lon, me.lat], zoom: 15, offset: offset() }), () => { $('status').textContent = 'Location is off for this site'; });

// ---- search ----
const recent = () => { try { return JSON.parse(localStorage.recent) || []; } catch { return []; } };
const saveRecent = p => { try { localStorage.recent = JSON.stringify([p, ...recent().filter(r => r.name !== p.name)].slice(0, 6)); } catch {} };
const search = async text => {
  const c = me || { lat: MUNICH[1], lon: MUNICH[0] };
  const seen = new Set();
  return (await get('v1/geocode?' + new URLSearchParams({ text, place: `${c.lat},${c.lon}`, placeBias: 5 })))
    .filter(p => p.modes?.join() !== 'RIDE_SHARING')
    .map(p => ({ name: p.name, lat: p.lat, lon: p.lon, area: p.areas?.find(a => a.default)?.name || '', stop: p.type === 'STOP', key: p.id?.match(/de:\d+:\d+/)?.[0] })) // key: the same station in several feeds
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
const day = t => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'Europe/Berlin' });
const when = (t, sentence) => {
  const m = Math.floor((t - Date.now()) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return (sentence ? 'in ' : '') + m + ' min';
  const at = clock(t);
  return m < 1440 && day(t) === day(Date.now()) ? (sentence ? 'at ' : '') + at : `${day(t)} ${at}`;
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
    chosen = tracked = null; draw(); message('Finding connections…');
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
    if (!chosen) showTrips();
  } catch (e) {
    console.error(e); failed = true;
    if (loud && run === planRun) message('Transitous is not answering. <button id="retry" class="b" style="background:#0065ae">Try again</button>');
  }
}
function showTrips() {
  if ($('sheet').classList.contains('typing')) return;
  const list = trips.map((t, i) => ({ t, i, leave: leaveAt(t) })).filter(x => x.leave > Date.now() - 60000);
  if (!list.length) return message(later() ? 'No connection found for this time.' : 'No connection found for now.');
  $('list').innerHTML = list.map(({ t, i, leave }) => {
    const r = rides(t), end = ms(t.endTime);
    if (!r.length) return `<button class="row" data-trip="${i}"><div class="when">Walk<b>${Math.round(t.duration / 60)} min</b></div><div>Arrive ${clock(end)}<small>On foot all the way</small></div></button>`;
    const f = r[0], gone = r.some(l => l.cancelled);
    return `<button class="row" data-trip="${i}"><div class="when">Leave<b data-leave="${leave}"${when(leave).length > 6 ? ' class="long"' : ''}>${when(leave)}</b></div><div><div class="badges">${r.map(badge).join('<i>›</i>')}</div>${clock(ms(f.startTime))} from ${esc(f.from.name)}<small>${gone ? '<span class="late">Cancelled</span>' : f.realTime ? delay(ms(f.startTime), ms(f.scheduledStartTime)) : 'Timetable only'}, arrive ${clock(end)} (${Math.round((end - leave) / 60000)} min)</small></div></button>`;
  }).join('');
}

// ---- one connection, followed live ----
const toStops = l => [l.from, ...(l.intermediateStops || []), l.to].map(s => ({ name: s.name, id: s.stopId, lat: s.lat, lon: s.lon, cancelled: s.cancelled, arr: ms(s.arrival || s.departure), dep: ms(s.departure || s.arrival), arrival: s.arrival, departure: s.departure }));
const indexOf = (stops, s) => { const i = stops.findIndex(x => x.id === s.stopId); return i < 0 ? stops.findIndex(x => x.name === s.name) : i; };

async function refreshChosen() {
  const t = chosen;
  if (!t || document.hidden) return;
  try {
    await Promise.all(rides(t).map(async l => {
      const full = (await get('v6/trip?' + new URLSearchParams({ tripId: l.tripId }))).legs.find(x => x.legGeometry);
      const stops = toStops(full), a = indexOf(stops, l.from), b = indexOf(stops, l.to);
      l.full = { stops, segs: split(stops, decode(full.legGeometry.points, full.legGeometry.precision)), a, b };
      if (a >= 0 && stops[a].departure) l.startTime = stops[a].departure;
      if (b >= 0 && stops[b].arrival) l.endTime = stops[b].arrival;
      l.realTime = full.realTime;
      l.cancelled = full.cancelled || stops[a]?.cancelled || stops[b]?.cancelled;
    }));
    updated = Date.now(); failed = false;
  } catch (e) { console.error(e); failed = true; }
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
    return `<div class="leg" style="--c:${color(l)}"><time>${clock(ms(l.startTime))}</time><div class="rail"></div><div class="what"><b>${esc(l.from.name)}</b>${track ? `, platform ${esc(track)}` : ''}<div class="badges" style="margin-top:6px">${badge(l)} to ${esc(l.headsign)}</div><small>${l.cancelled ? '<span class="late">Cancelled</span>' : l.realTime ? delay(ms(l.startTime), ms(l.scheduledStartTime)) : 'Timetable only'}${tooTight(t, l) ? ', <span class="late">you may miss this change</span>' : ''}</small></div><time>${clock(ms(l.endTime))}</time><div class="off"><b>${esc(l.to.name)}</b></div></div>${stay}`;
  });
  $('list').innerHTML = '<div class="track" id="track"></div>' + legs.join('');
  $('scroll').scrollTop = top;
}
function follow(now) {
  const l = rides(chosen).find(x => now < ms(x.endTime));
  if (!l) { tracked = null; return ['Trip finished', '']; }
  const board = ms(l.startTime), first = l === rides(chosen)[0], leave = leaveAt(chosen);
  const head = l.cancelled ? `${lineName(l)} is cancelled` : now >= board ? `Get off at ${l.to.name}, ${clock(ms(l.endTime))}`
    : first && leave > now ? `Leave ${when(leave, true)}` : `${lineName(l)} leaves ${when(board, true)}`;
  if (!l.full) return [head, `Locating the ${lineName(l)}…`];
  const { stops, segs, a, b } = l.full, v = vehicleAt(segs, now);
  if (!v) { tracked = null; return [head, '']; }
  tracked = { badge: point(v.pos, { icon: `${kind(l)}|${color(l)}|${lineName(l)}`, opacity: 1 }), trails: trailOf(segs, now, 600000, color(l), 1) };
  if (v.next === 0) return [head, `${lineName(l)} starts at ${stops[0].name} ${when(stops[0].dep, true)}`];
  const n = (now >= board ? b : a) - v.next;
  const where = `${lineName(l)} is ${v.at ? 'at' : 'arriving at'} ${stops[v.next].name}`;
  return [head, n > 0 ? `${where}, ${n} ${n === 1 ? 'stop' : 'stops'} before ${now >= board ? 'your exit' : 'you'}` : where];
}
function draw() {
  if (!map.getSource('route')) return;
  map.getSource('route').setData(points(chosen ? chosen.legs.map(l => lineOf(decode(l.legGeometry.points, l.legGeometry.precision), l.mode === 'WALK' ? { color: '#5b6570', width: 3 } : { color: color(l), width: 5 })) : []));
}
function home() {
  chosen = tracked = null; $('form').hidden = false; typing(false); draw();
  if (sel.to) showTrips(); else showPlaces(recent());
}
$('back').onclick = () => { if ($('sheet').classList.contains('typing')) return stopTyping(); home(); if (me) map.easeTo({ center: [me.lon, me.lat], zoom: 14.5, offset: offset() }); loadVehicles(); if (Date.now() - planned > 60000) plan(); };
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
  for (const el of document.querySelectorAll('[data-leave]')) el.textContent = when(+el.dataset.leave);
  $('status').textContent = failed ? `No connection${updated ? ', data from ' + clock(updated) : ''}` : !chosen && map.getZoom() < 12 ? 'Zoom in to see vehicles' : updated ? `Live, ${clock(updated)}` : 'Loading…';
}
setInterval(loadVehicles, 120000);
setInterval(() => { if (document.hidden) return; if (chosen) refreshChosen(); else if (sel.to && !vias().length) plan(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadVehicles(); if (chosen) refreshChosen(); else if (sel.to) plan(); } });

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
