// Birleştirme denetimi: ZIP64 sağlaması, dışarıdaki delik, GeoJSON'da yinelenen adlar
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { unzipLimited } from '../src/zipsafe.js';
import { readKmz } from '../src/geo/kml.js';
import { measureParcel } from '../src/geo/parcel.js';
import { ringsNested } from '../src/geo/common.js';
import { setbackArea } from '../src/geo/siteplan.js';
import { readGeoJson } from '../src/geo/geojson.js';

// ---------------- ZIP ----------------
/** Sıradan arşivi ZIP64 dizin sonuyla yeniden yazar (eski alanlar 0xFFFF / 0xFFFFFFFF) */
function zip64(z) {
  const e = z.length - 22, d = new DataView(z.buffer, z.byteOffset), n = d.getUint16(e + 10, true), size = d.getUint32(e + 12, true), at = d.getUint32(e + 16, true);
  const out = new Uint8Array(z.length + 76), v = new DataView(out.buffer);
  out.set(z.subarray(0, e)); out.set(z.subarray(e), e + 76);
  v.setUint32(e, 0x06064b50, true); v.setUint32(e + 4, 44, true); v.setUint16(e + 12, 45, true); v.setUint16(e + 14, 45, true);
  v.setUint32(e + 24, n, true); v.setUint32(e + 32, n, true); v.setUint32(e + 40, size, true); v.setUint32(e + 48, at, true);
  v.setUint32(e + 56, 0x07064b50, true); v.setUint32(e + 64, e, true); v.setUint32(e + 72, 1, true);
  v.setUint16(e + 84, 0xffff, true); v.setUint16(e + 86, 0xffff, true); v.setUint32(e + 88, 0xffffffff, true); v.setUint32(e + 92, 0xffffffff, true);
  return out;
}
/** Sıkıştırılmamış girdinin verisinde tek bit */
function boz(z, text) { const i = Buffer.from(z.buffer, z.byteOffset, z.length).indexOf(text), c = z.slice(); assert.ok(i > 0); c[i] ^= 1; return c; }
const KML = '<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><name>P</name><Polygon><outerBoundaryIs><LinearRing><coordinates>30,40 30.001,40 30.001,40.001 30,40</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></kml>';

test('ZIP64: sağlam arşiv açılır, bozuk veri sağlamadan geçemez', () => {
  const z = zip64(zipSync({ 'a.txt': strToU8('birinci'), 'b.txt': strToU8('ikinci veri') }, { level: 0 }));
  assert.equal(Buffer.from(unzipLimited(z)['b.txt']).toString(), 'ikinci veri');
  assert.throws(() => unzipLimited(boz(z, 'ikinci veri')), /"b\.txt" bozuk/);
  const bad = []; unzipLimited(boz(z, 'birinci'), { onBadCrc: (n) => bad.push(n) }); assert.deepEqual(bad, ['a.txt']);
  const k = zip64(zipSync({ 'doc.kml': strToU8(KML) }, { level: 0 }));
  assert.equal(readKmz(k).features.length, 1);
  const r = readKmz(boz(k, '30.001,40.001')); assert.equal(r.complete, false); assert.match(r.problems[0].message, /bozuk/);
});

test('ZIP: UTF-8 olmayan girdi adında (0x80–0x9f) da sağlama denetlenir', () => {
  const z = zipSync({ 'xy.txt': strToU8('icerik') }, { level: 0 });
  for (let i = Buffer.from(z.buffer, z.byteOffset, z.length).indexOf('xy.txt'); i >= 0; i = Buffer.from(z.buffer, z.byteOffset, z.length).indexOf('xy.txt', i + 1)) z[i] = 0x9e;
  assert.deepEqual(Object.keys(unzipLimited(z)), ['\x9ey.txt']);
  assert.throws(() => unzipLimited(boz(z, 'icerik')), /bozuk/);
});

test('ZIP: atlanan girdiler sağlamaların sırasını kaydırmaz', () => {
  const z = zipSync({ 'k/': new Uint8Array(0), 'a.txt': strToU8('aaa'), 'b.txt': strToU8('bbbb') }, { level: 0 });
  assert.deepEqual(Object.keys(unzipLimited(z, { keep: (n) => n === 'b.txt' })), ['b.txt']);
  assert.deepEqual(Object.keys(unzipLimited(boz(z, 'aaa'), { keep: (n) => n === 'b.txt' })), ['b.txt']);
});

// ---------------- alan ----------------
const kare = (x, y, a, hole = false) => ({ points: [[x, y], [x + a, y], [x + a, y + a], [x, y + a]], hole });

test('dışarıdaki ya da iç içe delikte alan verilmez; delik ve adacık doğru düşülür', () => {
  const alan = (...rings) => measureParcel({ rings });
  assert.equal(alan(kare(0, 0, 100)).planeArea, 10000);
  assert.equal(alan(kare(0, 0, 100), kare(10, 10, 20, true)).planeArea, 9600);
  assert.equal(alan(kare(0, 0, 100), kare(10, 10, 20, true), kare(15, 15, 5)).planeArea, 9625); // 10000 − 400 + 25
  assert.equal(alan(kare(0, 0, 100), kare(200, 0, 100), kare(210, 10, 20, true)).planeArea, 19600);
  // eskiden 9600, −4400, 9500
  for (const r of [[kare(0, 0, 100), kare(200, 0, 20, true)], [kare(0, 0, 100), kare(200, 0, 120, true)], [kare(0, 0, 100), kare(10, 10, 20, true), kare(12, 12, 10, true)], [kare(0, 0, 100), kare(10, 10, 20)], [kare(0, 0, 10, true)]]) {
    const m = alan(...r);
    assert.equal(m.planeArea, null); assert.equal(m.ellipsoidArea, null); assert.match(m.notes.join(), /alan hesaplanamadı/); assert.ok(m.planePerimeter > 0); assert.equal(m.sides.length, 4 * r.length);
    assert.equal(setbackArea(r, r.map(() => [1, 1, 1, 1])).status, 'error');
  }
  const g = measureParcel({ rings: [kare(30, 40, 0.001), kare(30.002, 40, 0.0005, true)] }, { crs: 'WGS84' });
  assert.equal(g.ellipsoidArea, null); assert.doesNotMatch(g.notes.join(), /sınırları dışında/);
});

test('halka yapısı: süpürme, bütün çiftlere bakan basit yolla aynı', () => {
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const ic = (a, b) => a.points[0][0] >= b.points[0][0] && a.points[0][1] >= b.points[0][1] && a.points[2][0] <= b.points[2][0] && a.points[2][1] <= b.points[2][1];
  let evet = 0;
  for (let k = 0; k < 400; k++) {
    const rings = [];
    // kesişmeyen kareler: her biri ya bir öncekinin içinde ya da ayrı hücrede
    for (let c = 0; c < 3; c++) { let x = c * 100, y = 0, a = 90; for (let d = 0; d < 1 + Math.floor(rnd() * 4); d++) { rings.push(kare(x, y, a, rnd() < 0.1 ? d % 2 === 0 : d % 2 === 1)); x += 5 + rnd() * 3; y += 5; a -= 20; } }
    rings.sort(() => rnd() - 0.5);
    const want = rings.every((r) => { const out = rings.filter((q) => q !== r && ic(r, q)).sort((p, q) => (ic(p, q) ? -1 : 1))[0]; return out ? out.hole !== r.hole : !r.hole; });
    assert.equal(ringsNested(rings), want); evet += want;
  }
  assert.ok(evet > 50 && evet < 350, String(evet));
});

test('hız: 5000 delikli parselin alanı', () => {
  const rings = [kare(0, 0, 1000)]; for (let i = 0; i < 5000; i++) rings.push(kare(5 + (i % 100) * 9.9, 5 + Math.floor(i / 100) * 19, 2, true));
  const t0 = performance.now(); assert.equal(measureParcel({ rings }).planeArea, 1e6 - 20000); const ms = performance.now() - t0; assert.ok(ms < 5000, `${ms} ms`);
});

// ---------------- yinelenen adlar ----------------
const GEOM = '{"type":"Polygon","coordinates":[[[30,40],[30.001,40],[30.001,40.001],[30,40]]]}';
const oku = (props, { geom = `"geometry":${GEOM}`, bas = '' } = {}) => readGeoJson(`{"type":"FeatureCollection",${bas}"features":[{"type":"Feature","properties":${props},${geom}}]}`);
const yine = (r) => r.problems.filter((p) => p.code === 'duplicate-name');

test('GeoJSON: aynı nesnede yinelenen ad bildirilir', () => {
  assert.equal(yine(oku('{"ada":"1","parsel":"2","not":{"ada":"3"}}')).length, 0, 'ayrı nesnelerdeki aynı ad yineleme değildir');
  const f = yine(oku('{"renk":"mavi",\n "renk":"al"}'));
  assert.equal(f.length, 1); assert.equal(f[0].level, 'warn'); assert.match(f[0].message, /satır 2.*"renk" adı aynı nesnede yineleniyor/);
  assert.equal(yine(oku('{"renk":"al","renk": "al"}'))[0].level, 'info');
  // kaçışla yazılan ad aynı addır; dizgi içindeki ayraç ve tırnak yanıltmaz
  assert.equal(yine(oku('{"renk":"},{\\"renk\\":","\\u0072enk":"al"}')).length, 1);
  assert.equal(yine(oku('{"__proto__":1,"constructor":2}')).length, 0);
});

test('GeoJSON: parsel bilgisi, geometri ya da sistem iki farklı değerliyse okuma eksik sayılır', () => {
  for (const r of [oku('{"parsel":"5","parsel":"6"}'), oku('{}', { geom: `"geometry":null,"geometry":${GEOM}` }), oku('{}', { bas: '"features":[],' }), oku('{}', { geom: `"geometry":{"type":"Polygon","coordinates":[],"coordinates":${GEOM.slice(32, -1)}}` }),
    oku('{}', { bas: '"crs":{"type":"name","properties":{"name":"EPSG:4326","name":"urn:ogc:def:crs:OGC:1.3:CRS84"}},' })]) {
    assert.equal(yine(r).length, 1); assert.equal(yine(r)[0].level, 'error'); assert.equal(r.complete, false);
  }
  const ayni = oku('{"parsel":"5","parsel":"5"}'); assert.equal(yine(ayni)[0].level, 'info'); assert.equal(ayni.complete, true);
});

test('hız: büyük GeoJSON metninde ad denetimi', () => {
  const f = `{"type":"Feature","properties":{"ada":"1","parsel":"2","a":1,"b":2},"geometry":${GEOM}}`, text = `{"type":"FeatureCollection","features":[${Array(20000).fill(f).join()}]}`;
  const t0 = performance.now(), r = readGeoJson(text), ms = performance.now() - t0; assert.equal(yine(r).length, 0); assert.ok(ms < 10000, `${ms} ms`);
});
