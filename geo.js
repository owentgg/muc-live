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

// Part of a path between two fractions (0..1) of its length
export function slicePath(path, f0, f1) {
  const at = [0];
  for (let i = 1; i < path.length; i++) at.push(at[i - 1] + dist(path[i - 1], path[i]));
  const total = at[at.length - 1], a = total * Math.max(0, f0), b = total * Math.min(1, f1);
  const point = d => {
    const i = Math.max(1, at.findIndex(x => x >= d)), len = at[i] - at[i - 1];
    return len ? path[i - 1].map((v, k) => v + (path[i][k] - v) * (d - at[i - 1]) / len) : path[i];
  };
  return total ? [point(a), ...path.filter((_, i) => at[i] > a && at[i] < b), point(b)] : [path[0], path[0]];
}

// Cut a trip's line into one segment {path, dep, arr} per pair of stops [{lon, lat, arr, dep}]
export function split(stops, path) {
  let a = 0;
  const nearest = s => path.reduce((best, q, i) => i >= a && dist([s.lon, s.lat], q) < dist([s.lon, s.lat], path[best]) ? i : best, a);
  return stops.slice(1).map((s, i) => {
    const from = stops[i], start = a = nearest(from), end = a = nearest(s);
    return { path: end > start ? path.slice(start, end + 1) : [[from.lon, from.lat], [s.lon, s.lat]], dep: from.dep, arr: s.arr };
  });
}

// next = index of the stop it stands at (at: true) or is heading to. null once the trip is over.
export function vehicleAt(segs, now) {
  const i = segs.findIndex(s => now < s.arr);
  if (i < 0) return null;
  const s = segs[i], at = now < s.dep;
  return { pos: slicePath(s.path, 0, at ? 0 : (now - s.dep) / (s.arr - s.dep)).at(-1), next: at ? i : i + 1, at };
}

// The line a vehicle covered between two moments
export const trail = (segs, t0, t1) => segs.filter(s => s.dep < t1 && s.arr > t0)
  .flatMap(s => slicePath(s.path, (t0 - s.dep) / (s.arr - s.dep), (t1 - s.dep) / (s.arr - s.dep)));
