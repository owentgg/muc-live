import assert from 'node:assert';
import { decode, pointAt, vehicleAt } from './geo.js';

assert.deepEqual(decode('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5), [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]);
const line = [[11, 48], [11, 48.1], [11, 48.4]];
assert.ok(Math.abs(pointAt(line, 0.5)[1] - 48.2) < 1e-9);
assert.deepEqual(pointAt(line, 2), [11, 48.4]);
const stops = [{ lon: 11, lat: 48, arr: 0, dep: 0 }, { lon: 11, lat: 48.1, arr: 100, dep: 120 }, { lon: 11, lat: 48.4, arr: 220, dep: 220 }];
assert.deepEqual(vehicleAt(stops, line, -5), { pos: [11, 48], next: 0 });      // not started
assert.ok(Math.abs(vehicleAt(stops, line, 50).pos[1] - 48.05) < 1e-9);         // moving
assert.deepEqual(vehicleAt(stops, line, 110), { pos: [11, 48.1], next: 1 });   // standing at a stop
assert.ok(Math.abs(vehicleAt(stops, line, 170).pos[1] - 48.25) < 1e-9);
assert.equal(vehicleAt(stops, line, 230), null);                               // finished
console.log('ok');
