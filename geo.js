const rad = Math.PI / 180;
const dist = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos(a[1] * rad), b[1] - a[1]);

// Google encoded polyline -> [[lon, lat], ...]
export function decode(str, precision) {
  const f = 10 ** precision, out = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let shift = 1, r = 0, b;
    do { b = str.charCodeAt(i++) - 63; r += (b & 31) * shift; shift *= 32; } while (b >= 32);
    return r % 2 ? -(r + 1) / 2 : r / 2;
  };
  while (i < str.length) { lat += next(); lon += next(); out.push([lon / f, lat / f]); }
  return out;
}

// Point at a fraction (0..1) of a path's length
export function pointAt(path, frac) {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += dist(path[i - 1], path[i]);
  let left = total * Math.min(1, Math.max(0, frac));
  for (let i = 1; i < path.length; i++) {
    const d = dist(path[i - 1], path[i]);
    if (d && left <= d) return path[i - 1].map((v, k) => v + (path[i][k] - v) * left / d);
    left -= d;
  }
  return path[path.length - 1];
}

// stops: [{lon, lat, arr, dep}] in ms. Returns {pos, next}: next = index of the stop it is at or heading to.
export function vehicleAt(stops, path, now) {
  const next = stops.findIndex((s, i) => now < (i === stops.length - 1 ? s.arr : s.dep));
  if (next < 0) return null; // finished
  const to = stops[next], end = [to.lon, to.lat];
  if (next === 0 || now >= to.arr) return { pos: end, next };
  const from = stops[next - 1], start = [from.lon, from.lat];
  const nearest = (p, a) => path.reduce((best, q, i) => i >= a && dist(p, q) < dist(p, path[best]) ? i : best, a);
  const a = nearest(start, 0), b = nearest(end, a);
  const piece = b > a ? path.slice(a, b + 1) : [start, end];
  return { pos: pointAt(piece, (now - from.dep) / (to.arr - from.dep)), next };
}
