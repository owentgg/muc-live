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

// ---- bookings ----
import { deflateRawSync } from 'node:zlib';
import { arc, byDay, readBarcode, readPass } from './trips.js';
const plan = byDay([
  { id: 1, type: 'hotel', start: '2026-12-30T15:00', end: '2027-01-02T11:00' },
  { id: 2, type: 'flight', start: '2026-12-30T08:15', end: '2026-12-30T10:00' },
  { id: 3, type: 'train', start: '2027-01-02T12:30' },
]);
assert.deepEqual(plan.map(d => [d.day, ...d.entries.map(e => e.item.id + e.part)]), [
  ['2026-12-30', '2start', '1start'], ['2026-12-31', '1stay'], ['2027-01-01', '1stay'], ['2027-01-02', '1end', '3start']]);
const code = 'M1DESMARAIS/LUC       EABC123 YULFRAAC 0834 326J001A0025 100';
assert.deepEqual(readBarcode(code, new Date(2026, 10, 1)), { flight: 'AC834', from: 'YUL', to: 'FRA', date: '2026-11-22', ref: 'ABC123', seat: '1A' });
assert.equal(readBarcode(code.replace(' 326', ' 003'), new Date(2026, 11, 25)).date, '2027-01-03'); // new year
assert.equal(readBarcode('https://example.com'), null);
const zip = (name, text, deflate) => { // smallest valid archive with one file
  const raw = Buffer.from(text), data = deflate ? deflateRawSync(raw) : raw, n = Buffer.from(name), m = deflate ? 8 : 0;
  const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50); l.writeUInt16LE(m, 8); l.writeUInt32LE(data.length, 18); l.writeUInt16LE(n.length, 26);
  const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(m, 10); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(n.length, 28);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50); e.writeUInt16LE(1, 10); e.writeUInt32LE(30 + n.length + data.length, 16);
  const b = Buffer.concat([l, n, data, c, n, e]); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
};
for (const deflate of [true, false]) {
  const pass = await readPass(zip('pass.json', JSON.stringify({ barcodes: [{ message: code }], semantics: { originalDepartureDate: '2026-11-22T18:40:00-05:00', originalArrivalDate: '2026-11-23T07:00:00Z' } }), deflate), new Date(2026, 10, 1));
  assert.equal(pass.flight, 'AC834'); assert.equal(pass.start, '2026-11-22T18:40'); assert.equal(pass.end, '');
}
assert.equal(await readPass(zip('pass.json', '{"barcode":{"message":"LOYALTY"}}', true)), null);
const pacific = arc({ lat: 35.5, lon: 139.8 }, { lat: 37.6, lon: -122.4 });
assert.ok(pacific.every((p, i) => !i || Math.abs(p[0] - pacific[i - 1][0]) < 20)); assert.ok(Math.abs(pacific.at(-1)[0] - 237.6) < 1e-6);
console.log('bookings ok');

// ---- sheet ----
import { readSheet } from './trips.js';
const sheet = readSheet(`Type,Title,From,To,Start,End,Booking,Seat,Link,Note\r
flight,LH 400,Frankfurt Airport,"New York, JFK",2026-12-28 10:55,2026-12-28 13:50:00,X7,12A,https://a.b,"Said ""hi""\nline 2"\r
Hotel,Example,,Berlin,28.12.2026,31.12.2026,,,,\r
train,ICE 29,A,B,12/28/2026 9:00,,,,,\r
bus,x,,,2026-12-28,,,,,\r
hotel,No end,,,2026-12-28,,,,,`);
assert.equal(sheet.items.length, 2);
assert.deepEqual(sheet.items[0].to, { name: 'New York, JFK' }); assert.equal(sheet.items[0].note, 'Said "hi"\nline 2'); assert.equal(sheet.items[0].end, '2026-12-28T13:50');
assert.deepEqual([sheet.items[1].type, sheet.items[1].start, sheet.items[1].end], ['hotel', '2026-12-28T15:00', '2026-12-31T11:00']);
assert.deepEqual(sheet.skipped.map(s => s.slice(0, 6)), ['Row 4:', 'Row 5:', 'Row 6:']);
assert.match(readSheet('a,b\n1,2').skipped[0], /columns/);
console.log('sheet ok');
