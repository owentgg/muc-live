import assert from 'node:assert';
import { decode, slicePath, split, trail, vehicleAt } from './geo.js';

const near = (p, q) => p.forEach((v, i) => assert.ok(Math.abs(v - q[i]) < 1e-9, `${p} is not ${q}`));
assert.deepEqual(decode('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5), [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]);
const line = [[11, 48], [11, 48.1], [11, 48.4]];
const part = slicePath(line, .125, .5);
assert.equal(part.length, 3); near(part[0], [11, 48.05]); near(part[1], [11, 48.1]); near(part[2], [11, 48.2]);
near(slicePath(line, -1, 2).at(-1), [11, 48.4]);
assert.deepEqual(slicePath([[11, 48]], 0, 1), [[11, 48], [11, 48]]);                 // vehicle that does not move
const stops = [{ lon: 11, lat: 48, arr: 0, dep: 0 }, { lon: 11, lat: 48.1, arr: 100, dep: 120 }, { lon: 11, lat: 48.4, arr: 220, dep: 220 }];
const segs = split(stops, line);
let v = vehicleAt(segs, -5); near(v.pos, [11, 48]); assert.deepEqual([v.next, v.at], [0, true]);      // not started
v = vehicleAt(segs, 50); near(v.pos, [11, 48.05]); assert.deepEqual([v.next, v.at], [1, false]);      // moving
v = vehicleAt(segs, 110); near(v.pos, [11, 48.1]); assert.deepEqual([v.next, v.at], [1, true]);       // standing at a stop
assert.equal(vehicleAt(segs, 230), null);                                                             // finished
const t = trail(segs, 50, 170); near(t[0], [11, 48.05]); near(t.at(-1), [11, 48.25]);                 // across a stop
assert.deepEqual(trail(segs, -90, -10), []);
console.log('ok');
