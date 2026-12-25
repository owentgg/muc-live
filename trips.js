// Bookings: pure logic, no page access. Times are local to the place, as "2026-12-28T10:05".

const pad = n => String(n).padStart(2, '0');
export const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// [{day, entries: [{item, part: 'start' | 'stay' | 'end', time}]}]
export function byDay(items) {
  const days = new Map();
  const add = (day, entry) => days.has(day) ? days.get(day).push(entry) : days.set(day, [entry]);
  for (const item of items) {
    const [day, time] = item.start.split('T');
    add(day, { item, part: 'start', time });
    if (item.type !== 'hotel' || !item.end) continue;
    const [last, out] = item.end.split('T');
    for (let d = new Date(day + 'T12:00'); ;) {
      d.setDate(d.getDate() + 1);
      if (today(d) >= last) break;
      add(today(d), { item, part: 'stay', time: '' });
    }
    if (last > day) add(last, { item, part: 'end', time: out });
  }
  return [...days].sort(([a], [b]) => a < b ? -1 : 1)
    .map(([day, entries]) => ({ day, entries: entries.sort((a, b) => a.time < b.time ? -1 : a.time > b.time ? 1 : 0) }));
}

// The barcode every airline prints (IATA BCBP): fixed positions, date as day of the year without a year
export function readBarcode(text, now = new Date()) {
  const m = /^M\d.{20}.(.{7})([A-Z]{3})([A-Z]{3})(.{3})(.{5})(\d{3}).(.{4})/.exec(text || '');
  if (!m) return null;
  const [, ref, from, to, airline, number, day, seat] = m;
  const date = [-1, 0, 1].map(y => new Date(now.getFullYear() + y, 0, +day))
    .sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
  return { flight: airline.trim() + number.trim().replace(/^0+/, ''), from, to, date: today(date), ref: ref.trim(), seat: seat.trim().replace(/^0+/, '') };
}

// One file out of a zip archive
export async function unzip(buffer, name) {
  const v = new DataView(buffer), bytes = new Uint8Array(buffer);
  let e = buffer.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw Error('Not a zip file');
  let p = v.getUint32(e + 16, true);
  for (let n = v.getUint16(e + 10, true); n--;) {
    const len = v.getUint16(p + 28, true);
    if (new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + len)) === name) {
      const h = v.getUint32(p + 42, true), start = h + 30 + v.getUint16(h + 26, true) + v.getUint16(h + 28, true);
      const data = bytes.subarray(start, start + v.getUint32(p + 20, true));
      if (!v.getUint16(p + 10, true)) return new TextDecoder().decode(data);
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    p += 46 + len + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  throw Error(name + ' is missing');
}

// Apple Wallet boarding pass (.pkpass) -> what the flight form needs, or null if it is no boarding pass
export async function readPass(buffer, now) {
  const pass = JSON.parse(await unzip(buffer, 'pass.json')), s = pass.semantics || {};
  const code = readBarcode((pass.barcodes?.[0] || pass.barcode)?.message, now);
  if (!code) return null;
  // Only times with a real offset are local time. "Z" would be UTC.
  const local = t => /T\d\d:\d\d.*[+-]\d\d:?\d\d$/.test(t || '') ? t.slice(0, 16) : '';
  const start = local(s.currentDepartureDate || s.originalDepartureDate), end = local(s.currentArrivalDate || s.originalArrivalDate);
  return { ...code, start, end };
}

// Shortest line over the globe
export function arc(a, b, n = 64) {
  const r = Math.PI / 180, xyz = p => [Math.cos(p.lat * r) * Math.cos(p.lon * r), Math.cos(p.lat * r) * Math.sin(p.lon * r), Math.sin(p.lat * r)];
  const A = xyz(a), B = xyz(b), w = Math.acos(Math.min(1, A.reduce((s, v, i) => s + v * B[i], 0)));
  if (!w) return [[a.lon, a.lat], [b.lon, b.lat]];
  let last = a.lon;
  return Array.from({ length: n + 1 }, (_, i) => {
    const f = Math.sin((1 - i / n) * w) / Math.sin(w), g = Math.sin(i / n * w) / Math.sin(w), [x, y, z] = A.map((v, k) => v * f + B[k] * g);
    let lon = Math.atan2(y, x) / r;
    lon += Math.round((last - lon) / 360) * 360; // stay on one side across the date line
    last = lon;
    return [lon, Math.atan2(z, Math.hypot(x, y)) / r];
  });
}

// ---- a Google Sheet kept by someone else, such as an assistant ----
export function parseCsv(text) {
  const rows = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); }
    else if (c !== '\r') cell += c;
  }
  rows.at(-1).push(cell);
  return rows.map(r => r.map(c => c.trim())).filter(r => r.some(Boolean));
}
// 2026-12-28 10:55 or 28.12.2026 10:55, because Sheets shows dates in the sheet's own country format. 12/28/2026 is refused: day and month could be swapped.
function readDate(text, noTime) {
  const m = /^(?:(\d{4})-(\d\d?)-(\d\d?)|(\d\d?)\.(\d\d?)\.(\d{4}))(?:[T ,]+(\d\d?):(\d\d)(?::\d\d)?)?$/.exec(text || '');
  if (!m) return '';
  const [y, mo, d] = m[1] ? [m[1], m[2], m[3]] : [m[6], m[5], m[4]];
  if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31 || +(m[7] || 0) > 23 || +(m[8] || 0) > 59) return '';
  return `${y}-${pad(+mo)}-${pad(+d)}T${m[7] ? pad(+m[7]) + ':' + m[8] : noTime}`;
}
// -> {items, skipped: ['Row 3: ...']}. Row numbers are those seen in the sheet when it has no empty rows.
export function readSheet(csv) {
  const [head = [], ...rows] = parseCsv(csv), names = head.map(h => h.toLowerCase());
  const items = [], skipped = [], seen = new Map();
  if (!['type', 'title', 'start'].every(n => names.includes(n))) return { items, skipped: ['The first row needs the columns type, title and start.'] };
  rows.forEach((r, i) => {
    const v = Object.fromEntries(names.map((n, k) => [n, r[k] || ''])), type = v.type.toLowerCase(), hotel = type === 'hotel';
    const bad = why => skipped.push(`Row ${i + 2}: ${why}`);
    if (!['flight', 'train', 'hotel', 'other'].includes(type)) return bad('type has to be flight, train, hotel or other');
    if (!v.title) return bad('no title');
    const start = readDate(v.start, hotel ? '15:00' : '00:00'), end = readDate(v.end, hotel ? '11:00' : '00:00');
    if (!start) return bad('start has to look like 2026-12-28 10:55');
    if ((v.end || hotel) && !end) return bad('end has to look like 2026-12-28 13:50');
    const key = `sheet|${type}|${v.title}|${start}`, n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    const item = { id: n > 1 ? `${key}|${n}` : key, type, title: v.title, start, sheet: true };
    if (end) item.end = end;
    for (const k of ['seat', 'link', 'note']) if (v[k]) item[k] = v[k];
    if (v.booking) item.ref = v.booking;
    for (const k of ['from', 'to']) if (v[k]) item[k] = { name: v[k] };
    items.push(item);
  });
  return { items, skipped };
}
