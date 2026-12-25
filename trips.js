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
