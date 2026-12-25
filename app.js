import { decode, pointAt, vehicleAt } from './geo.js';

const API = 'https://api.transitous.org/api/';
const MUNICH = [11.5755, 48.1374];
const COLORS = { SUBURBAN: '408335', SUBWAY: '0065ae', TRAM: 'd82020', BUS: '00576a' };
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const ms = iso => Date.parse(iso);
const clock = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
const color = x => '#' + (/^[0-9a-f]{6}$/i.test(x.routeColor) ? x.routeColor : COLORS[x.mode] || '4a5058');
const lineName = l => l.routeShortName || l.displayName || '?';
const get = async path => {
  const r = await fetch(API + path, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw Error(`Transitous ${r.status}`);
  return r.json();
};

let me = null, from = null, to = null, trips = [], chosen = null, tracked = null, vehicles = [], updated = 0, planned = 0, failed = false;

// ---- map ----
const map = new maplibregl.Map({
  container: 'map', center: MUNICH, zoom: 13.2, attributionControl: false, dragRotate: false, pitchWithRotate: false,
  style: `https://tiles.openfreemap.org/styles/${matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'positron'}`,
});
map.touchZoomRotate.disableRotation();
const wide = () => innerWidth >= 800;
const padding = () => wide() ? { left: 440, top: 60, right: 60, bottom: 60 } : { left: 40, right: 40, top: 80, bottom: $('sheet').offsetHeight + 30 };
// Centre of the part of the map the sheet leaves free
const offset = () => wide() ? [200, 0] : [0, -$('sheet').offsetHeight / 2];
const points = features => ({ type: 'FeatureCollection', features });
const point = (pos, properties = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: pos }, properties });

map.on('load', () => {
  for (const id of ['route', 'vehicles', 'tracked', 'me']) map.addSource(id, { type: 'geojson', data: points([]) });
  map.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'] } });
  const badge = (source, r) => {
    map.addLayer({ id: source, type: 'circle', source, paint: { 'circle-radius': r, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5, 'circle-opacity': ['get', 'opacity'], 'circle-stroke-opacity': ['get', 'opacity'] } });
    map.addLayer({ id: source + '-label', type: 'symbol', source, layout: { 'text-field': ['get', 'line'], 'text-font': ['Noto Sans Bold'], 'text-size': r * .85, 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': '#fff' } });
  };
  badge('vehicles', 12);
  map.addLayer({ id: 'me', type: 'circle', source: 'me', paint: { 'circle-radius': 8, 'circle-color': '#1a73e8', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  badge('tracked', 18);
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

// ---- all vehicles in view ----
async function loadVehicles() {
  if (chosen || document.hidden) return; // following one connection needs no city-wide data
  if (map.getZoom() < 12) { vehicles = []; updated = 0; return; }
  const b = map.getBounds(), now = Date.now();
  const asked = loadVehicles.asked = now;
  try {
    // Segments for the next 4 minutes, so a refresh every 2 minutes is enough
    const q = new URLSearchParams({
      zoom: Math.floor(map.getZoom()), precision: 5, min: `${b.getSouth()},${b.getWest()}`, max: `${b.getNorth()},${b.getEast()}`,
      startTime: new Date(now).toISOString(), endTime: new Date(now + 240000).toISOString(),
    });
    const data = await get('v6/map/trips?' + q);
    if (asked !== loadVehicles.asked) return;
    const byTrip = new Map();
    for (const s of data) {
      const { tripId, displayName } = s.trips[0];
      if (!tripId.includes('de-DELFI') || !displayName || displayName === '?') continue; // other feeds repeat the same trains
      const seg = { line: displayName.split(' ')[0], color: color(s), live: s.realTime, dep: ms(s.departure), arr: ms(s.arrival), planned: ms(s.scheduledArrival), next: s.to.name, poly: s.polyline };
      byTrip.has(tripId) ? byTrip.get(tripId).push(seg) : byTrip.set(tripId, [seg]);
    }
    vehicles = [...byTrip.values()].map(v => v.sort((x, y) => x.dep - y.dep));
    updated = now; failed = false;
  } catch (e) { console.error(e); failed = true; }
}

function drawVehicles(now) {
  if (chosen) return map.getSource('vehicles').setData(points([]));
  const out = [];
  for (const segs of vehicles) {
    const s = segs.find(x => now < x.arr);
    if (!s || (s === segs[0] && now < s.dep)) continue;
    s.path ??= decode(s.poly, 5);
    if (!s.path.length) continue;
    out.push(point(pointAt(s.path, (now - s.dep) / (s.arr - s.dep)), { line: s.line, color: s.color, live: s.live, next: s.next, arr: s.arr, planned: s.planned, opacity: s.live ? 1 : .45 }));
  }
  map.getSource('vehicles').setData(points(out));
}

// ---- location ----
const firstFix = new Promise((ok, no) => {
  if (!navigator.geolocation) return no();
  navigator.geolocation.watchPosition(p => { me = { lat: p.coords.latitude, lon: p.coords.longitude, name: 'My location' }; showMe(); ok(me); }, () => me || no(), { enableHighAccuracy: true, maximumAge: 15000 });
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
    .map(p => ({ name: p.name, lat: p.lat, lon: p.lon, area: p.areas?.find(a => a.default)?.name || '', stop: p.type === 'STOP' }))
    .filter(p => { const k = p.name + p.area + p.stop; return !seen.has(k) && seen.add(k); }).slice(0, 7);
};
let field = 'to', typed = 0, places = [];
function showPlaces(list, title = '') {
  places = list;
  $('list').innerHTML = title + list.map((p, i) => `<button class="row" data-place="${i}"><div>${esc(p.name)}<small>${p.stop ? 'Stop' : 'Place'}${p.area ? ', ' + esc(p.area) : ''}</small></div></button>`).join('');
}
for (const id of ['from', 'to']) {
  $(id).onfocus = () => { field = id; $('sheet').classList.add('typing'); showPlaces(recent()); };
  $(id).oninput = () => {
    const n = ++typed, text = $(id).value.trim();
    if (id === 'from') from = null; else to = null;
    if (text.length < 2) return showPlaces(recent());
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
  typed++;
  if (field === 'from') from = p; else to = p;
  $(field).value = p.name;
  saveRecent(p);
  $(field).blur();
  $('sheet').classList.remove('typing');
  if (to) plan(true); else home();
}

// ---- connections ----
const rides = t => t.legs.filter(l => l.mode !== 'WALK');
const leaveAt = t => {
  const i = t.legs.findIndex(l => l.mode !== 'WALK');
  return i < 0 ? Date.now() : ms(t.legs[i].startTime) - t.legs.slice(0, i).reduce((s, l) => s + l.duration * 1000, 0);
};
const inMin = t => { const m = Math.floor((t - Date.now()) / 60000); return m < 1 ? 'now' : m < 60 ? m + ' min' : clock(t); };
const delay = (real, planned) => {
  const m = Math.round((real - planned) / 60000);
  return m > 0 ? `<span class="late">${m} min late</span>` : m < 0 ? `<span class="late">${-m} min early</span>` : '<span class="ok">On time</span>';
};
const badge = l => `<span class="b" style="background:${color(l)}">${esc(lineName(l))}</span>`;

let planRun = 0;
async function plan(loud) {
  const run = ++planRun;
  if (loud) { chosen = tracked = null; draw(); message('Finding connections…'); }
  const start = from || me || await firstFix.catch(() => null);
  if (run !== planRun) return;
  if (!start) return message('Allow location for this site, or type where you start.');
  try {
    const d = await get('v6/plan?' + new URLSearchParams({ fromPlace: `${start.lat},${start.lon}`, toPlace: `${to.lat},${to.lon}`, numItineraries: 6 }));
    if (run !== planRun) return;
    trips = [...(d.direct || []).slice(0, 1), ...d.itineraries.filter(t => rides(t).length)];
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
  if (!list.length) return message('No connection found for now.');
  $('list').innerHTML = list.map(({ t, i, leave }) => {
    const r = rides(t), end = ms(t.endTime);
    if (!r.length) return `<button class="row" data-trip="${i}"><div class="when">Walk<b>${Math.round(t.duration / 60)} min</b></div><div>Arrive ${clock(end)}<small>On foot all the way</small></div></button>`;
    const f = r[0], gone = r.some(l => l.cancelled);
    return `<button class="row" data-trip="${i}"><div class="when">Leave<b data-leave="${leave}">${inMin(leave)}</b></div><div><div class="badges">${r.map(badge).join('')}</div>${clock(ms(f.startTime))} from ${esc(f.from.name)}<small>${gone ? '<span class="late">Cancelled</span>' : f.realTime ? delay(ms(f.startTime), ms(f.scheduledStartTime)) : 'Timetable only'}, arrive ${clock(end)}</small></div></button>`;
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
      l.full = { stops, path: decode(full.legGeometry.points, full.legGeometry.precision), a, b };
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
    const p = tracked?.geometry.coordinates;
    if (t === chosen && p && box.getCenter().distanceTo(new maplibregl.LngLat(...p)) < 15000) { box.extend(p); fit(); }
  });
}
function showChosen() {
  const t = chosen, top = $('scroll').scrollTop;
  $('form').hidden = true; $('back').hidden = false;
  $('list').innerHTML = '<div class="track" id="track"></div>' + t.legs.map((l, i) => {
    const dest = i === t.legs.length - 1 ? to.name : l.to.name;
    if (l.mode === 'WALK') return `<div class="row"><div class="time"></div><div>Walk ${Math.max(1, Math.round(l.duration / 60))} min to ${esc(dest)}</div></div>`;
    const track = l.from.track || l.from.scheduledTrack;
    return `<div class="row"><div class="time">${clock(ms(l.startTime))}</div><div><div class="badges">${badge(l)} to ${esc(l.headsign)}</div>${esc(l.from.name)}${track ? `, platform ${esc(track)}` : ''}<small>${l.cancelled ? '<span class="late">Cancelled</span>' : l.realTime ? delay(ms(l.startTime), ms(l.scheduledStartTime)) : 'Timetable only'}${tooTight(t, l) ? ', <span class="late">you may miss this change</span>' : ''}</small><small>Get off at ${esc(l.to.name)}, ${clock(ms(l.endTime))}</small></div></div>`;
  }).join('');
  $('scroll').scrollTop = top;
}
function follow(now) {
  const l = rides(chosen).find(x => now < ms(x.endTime));
  if (!l) { tracked = null; return ['Trip finished', '']; }
  const board = ms(l.startTime), first = l === rides(chosen)[0], leave = leaveAt(chosen);
  const head = l.cancelled ? `${lineName(l)} is cancelled` : now >= board ? `Get off at ${l.to.name}, ${clock(ms(l.endTime))}`
    : first && leave > now ? `Leave ${inMin(leave) === 'now' ? 'now' : 'in ' + inMin(leave)}` : `${lineName(l)} leaves ${inMin(board) === 'now' ? 'now' : 'in ' + inMin(board)}`;
  if (!l.full) return [head, `Locating the ${lineName(l)}…`];
  const { stops, path, a, b } = l.full, v = vehicleAt(stops, path, now);
  if (!v) { tracked = null; return [head, '']; }
  tracked = point(v.pos, { line: lineName(l), color: color(l), opacity: l.realTime ? 1 : .5 });
  if (v.next === 0) return [head, `${lineName(l)} starts at ${stops[0].name} at ${clock(stops[0].dep)}`];
  const at = now >= stops[v.next].arr, n = (now >= board ? b : a) - v.next;
  const where = `${lineName(l)} is ${at ? 'at' : 'arriving at'} ${stops[v.next].name}`;
  return [head, n > 0 ? `${where}, ${n} ${n === 1 ? 'stop' : 'stops'} before ${now >= board ? 'your exit' : 'you'}` : where];
}
function draw() {
  if (!map.getSource('route')) return;
  map.getSource('route').setData(points(chosen ? chosen.legs.map(l => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: decode(l.legGeometry.points, l.legGeometry.precision) }, properties: l.mode === 'WALK' ? { color: '#8a929a', width: 4 } : { color: color(l), width: 6 } })) : []));
}
function home() {
  chosen = tracked = null; $('form').hidden = false; $('back').hidden = true; draw();
  if (to) return showTrips();
  showPlaces(recent());
}
$('back').onclick = () => { home(); loadVehicles(); if (Date.now() - planned > 60000) plan(); };
$('list').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.place) pick(places[b.dataset.place]);
  else if (b.dataset.trip) choose(trips[b.dataset.trip]);
  else if (b.id === 'retry') plan(true);
};
// Leaving the search without picking anything
map.on('click', () => { if ($('sheet').classList.contains('typing')) { $('sheet').classList.remove('typing'); home(); } });

// ---- clockwork ----
function tick() {
  const now = Date.now();
  if (document.hidden) return;
  drawVehicles(now);
  if (chosen && $('track')) {
    const [head, sub] = follow(now), html = `<strong>${esc(head)}</strong>${esc(sub)}`;
    if ($('track').innerHTML !== html) $('track').innerHTML = html;
  }
  map.getSource('tracked').setData(points(chosen && tracked ? [tracked] : []));
  for (const el of document.querySelectorAll('[data-leave]')) el.textContent = inMin(+el.dataset.leave);
  $('status').textContent = failed ? `No connection${updated ? ', data from ' + clock(updated) : ''}` : !chosen && map.getZoom() < 12 ? 'Zoom in to see vehicles' : updated ? `Live, ${clock(updated)}` : 'Loading…';
}
setInterval(loadVehicles, 120000);
setInterval(() => { if (document.hidden) return; if (chosen) refreshChosen(); else if (to) plan(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadVehicles(); if (chosen) refreshChosen(); else if (to) plan(); } });

// ---- opened from an iOS Shortcut: #to=Marienplatz or #to=48.137,11.575 ----
async function fromHash() {
  const want = new URLSearchParams(location.hash.slice(1).replace(/\+/g, '%2B')).get('to')?.trim();
  if (!want) return home();
  const c = want.match(/^(-?\d+\.\d+),\s*(-?\d+\.\d+)$/);
  message('Finding connections…');
  try { to = c ? { lat: +c[1], lon: +c[2], name: 'Destination' } : (await search(want))[0]; } catch { return message('Search is not reachable. Check your connection and try again.'); }
  $('to').value = to?.name || want;
  if (to) plan(true); else message('Nothing found. Try a stop name or a street with its number.');
}
addEventListener('hashchange', fromHash);
fromHash();
