// Harita çekirdeği, 3. denetim (rc.9): her sınama ayrı bir gerçek hatayı gösterir. Dosyalar bayt bayt burada kurulur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { readGeoJson } from '../src/geo/geojson.js';
import { readKml, readKmz } from '../src/geo/kml.js';
import { readShapefile, readDbf } from '../src/geo/shp.js';
import { crsFromPrj } from '../src/geo/wkt.js';
import * as D from '../src/geo/datum.js';
import * as S from '../src/geo/siteplan.js';
import * as T from '../src/geo/tiles.js';
import { crsOf, toGeodetic } from '../src/geo/crs.js';
import { unzipLimited, ZipLimitError } from '../src/zipsafe.js';

const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ''} ${a} ~ ${b}`);
const codes = (r) => r.problems.map((p) => p.code);
const named = (n) => ({ type: 'name', properties: { name: n } });
const point = (x = 32.5, y = 40.2, extra = {}) => ({ type: 'Point', coordinates: [x, y], ...extra });
const feature = (geometry, extra = {}) => ({ type: 'Feature', properties: {}, geometry, ...extra });
const all = (features, extra = {}) => readGeoJson(JSON.stringify({ type: 'FeatureCollection', features, ...extra }));

test('GeoJSON: nesnede ve geometride yazan sistem yok sayılmaz', () => {
  for (const r of [all([feature(point(), { crs: named('EPSG:4230') })]), all([feature(point(32, 40, { crs: named('urn:ogc:def:crs:EPSG::4230') }))]),
    all([feature({ type: 'GeometryCollection', geometries: [point(32, 40, { crs: named('EPSG:4230') })] })]), all([feature(point(), { crs: named('EPSG:4230') })], { crs: named('EPSG:4230') })]) {
    assert.equal(r.crs, 'ED50'); assert.match(r.crsReason, /4230/); assert.deepEqual(r.problems, []);
  }
  assert.equal(D.transformPoints([[32.5, 40.2]], all([feature(point(), { crs: named('EPSG:4230') })]).crs, 'TUREF/TM33').ok, false, 'ED50 parametresiz dönüşmez');
});
test('GeoJSON: çelişen sistemler tek sisteme indirilmez, tanınmayan sistem bildirilir', () => {
  const ed = feature(point(), { crs: named('EPSG:4230') });
  for (const r of [all([ed, feature(point())]), all([ed], { crs: named('EPSG:4326') }), all([ed, feature(point(), { crs: named('EPSG:5254') })]), all([feature({ type: 'GeometryCollection', geometries: [point(), point(33, 40, { crs: named('EPSG:4230') })] })])]) {
    assert.equal(r.crs, null); assert.equal(r.complete, false); assert.ok(codes(r).includes('crs')); assert.match(r.crsReason, /birden çok/);
  }
  const u = all([feature(point(), { crs: named('EPSG:2154') })]); assert.equal(u.crs, null); assert.equal(u.complete, true); assert.match(u.crsReason, /2154/);
  const n = all([feature(point(), { crs: null })]); assert.equal(n.crs, null, 'crs: null, sistem bilinmiyor demektir');
  // olağan dosyalar: iç içe aynı sistem, geometrisiz nesnenin bildirimi, özelliklerdeki "crs"
  assert.equal(all([feature(point()), feature(null, { crs: named('EPSG:4230') })]).crs, 'WGS84');
  assert.deepEqual(all([feature(point(), { properties: { crs: 'EPSG:4230' } })]).problems, []);
  assert.equal(all([feature(point(), { crs: named('EPSG:4326') }), feature(point())]).crs, 'WGS84');
});

const box = (x, y, w, h = w) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const ring = (points, hole = false, part = 0) => ({ points, hole, part });
const eq = (rings, d) => S.setbackArea(rings, rings.map((r) => r.points.map(() => d)));
test('yaklaşma alanı: dışarıdaki ya da delik içindeki delik yapı alanına dönüşmez', () => {
  const out = ring(box(487300, 4412100, 60));
  for (const rings of [[out, ring(box(487500, 4412100, 15).reverse(), true)], [out, ring(box(487310, 4412110, 40).reverse(), true), ring(box(487320, 4412120, 10).reverse(), true)], [out, ring(box(487310, 4412110, 20))]]) {
    const r = eq(rings, 2); assert.equal(r.status, 'error', r.message); assert.equal(r.area, null); assert.deepEqual(r.pieces, []);
  }
  // Olağan: delik içindeki ada ayrı bir parçadır; dış sınıra içten değen delik geçerlidir
  const isle = eq([out, ring(box(487310, 4412110, 40).reverse(), true), ring(box(487320, 4412120, 20), false, 1)], 0);
  assert.equal(isle.status, 'ok'); near(isle.area, 3600 - 1600 + 400, 1e-4);
  assert.equal(eq([ring(box(0, 0, 50)), ring([[0, 25], [10, 20], [10, 30]].reverse(), true)], 1).status, 'ok');
});

const u16 = (b, p, v) => { b[p] = v & 255; b[p + 1] = v >> 8; };
const u32 = (b, p, v) => { for (let i = 0; i < 4; i++) b[p + i] = (v >>> (8 * i)) & 255; };
/** Merkezi dizin kayıtlarının yerleri */
function central(z) { const dv = new DataView(z.buffer, z.byteOffset, z.byteLength), out = []; for (let p = dv.getUint32(z.length - 6, true); dv.getUint32(p, true) === 0x02014b50; p += 46 + dv.getUint16(p + 28, true) + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true)) out.push(p); return out; }
test('ZIP: sıkıştırılmadan saklanan girdi gerçek boyutuyla sınanır', () => {
  const z = zipSync({ 'doc.kml': new Uint8Array(5000).fill(65) }, { level: 0 }); u32(z, central(z)[0] + 24, 3);
  assert.throws(() => unzipLimited(z, { maxEntryBytes: 4000 }), ZipLimitError);
  assert.throws(() => unzipLimited(z, { maxEntryBytes: 9000, maxTotalBytes: 4000 }), ZipLimitError);
  assert.throws(() => unzipLimited(z, { maxEntryBytes: 1000, big: { name: 'doc.kml', maxBytes: 2000, maxRatio: 100 } }), ZipLimitError);
  const good = zipSync({ a: [new Uint8Array(500), { level: 0 }], b: new Uint8Array(500) }); assert.equal(unzipLimited(good, { maxEntryBytes: 500, maxTotalBytes: 1000 }).a.length, 500);
});
const kml = (body) => `<kml><Document>${body}</Document></kml>`, mark = (x) => `<Placemark>${x}</Placemark>`;
const co = (s) => `<coordinates>${s}</coordinates>`, lr = (s) => `<LinearRing>${co(s)}</LinearRing>`;
const OUT = '32,39 32.002,39 32.002,39.002 32,39', IN = '32.001,39.0002 32.0015,39.0002 32.0015,39.0004 32.001,39.0002';
test('ZIP: aynı adlı iki girdi biri ötekini silmeden bildirilir', () => {
  const twice = (first, second) => { const z = zipSync({ 'doc.kml': strToU8(first), 'dos.kml': strToU8(second) }), at = []; for (let i = 0; i + 7 <= z.length; i++) if (String.fromCharCode(...z.subarray(i, i + 7)) === 'dos.kml') at.push(i); at.forEach((i) => { z[i + 2] = 99; }); return z; };
  const z = twice(kml(mark(`<Point>${co('32,39')}</Point>`)), '<kml/>');
  assert.throws(() => unzipLimited(z), /doc\.kml/);
  const seen = []; assert.ok(unzipLimited(z, { onBadCrc: (n) => seen.push(n) })['doc.kml']); assert.ok(seen.includes('doc.kml'), 'hoşgörülü açma: hasarlı sayılır');
  const r = readKmz(z); assert.equal(r.complete, false); assert.deepEqual(codes(r), ['zip']);
});
test('KML: çerçevesi eksik delik sessizce düşmez', () => {
  for (const inner of [co(IN), `<Ring>${co(IN)}</Ring>`, `<LinearRing>${co(IN)}${co(IN)}</LinearRing>`]) {
    const r = readKml(kml(mark(`<Polygon><outerBoundaryIs>${lr(OUT)}</outerBoundaryIs><innerBoundaryIs>${inner}</innerBoundaryIs></Polygon>`)));
    assert.equal(r.complete, false, inner); assert.match(r.problems[0].message, /nesne 1.*innerBoundaryIs/);
  }
  assert.equal(readKml(kml(mark(`<LineString>${co('32,39 33,40')}${co('33,40 34,40')}</LineString>`))).complete, false, 'ikinci koordinat listesi');
  const ok = readKml(kml(mark(`<Polygon><outerBoundaryIs>${lr(OUT)}</outerBoundaryIs><innerBoundaryIs></innerBoundaryIs><innerBoundaryIs>${lr(IN)}</innerBoundaryIs></Polygon>`)));
  assert.equal(ok.complete, true); assert.equal(ok.features[0].rings.length, 2);
});
test('KML ve DBF: yinelenen alan adları doğrusal sürede, değer yitmeden', () => {
  const data = (k, v) => `<Data name="${k}"><value>${v}</value></Data>`, ext = (s) => kml(mark(`<ExtendedData>${s}</ExtendedData><Point>${co('32,39')}</Point>`));
  const few = readKml(ext(data('Ada', 1) + data('Ada', 2) + data('Ada', 1) + data('Ada_', 7) + data('Ada', 3))), p = few.features[0].props;
  assert.equal(p.Ada, '1'); assert.deepEqual(Object.values(p).sort(), ['1', '2', '3', '7']); assert.equal(few.complete, true);
  assert.equal(few.problems.filter((q) => q.code === 'duplicate-field').length, 1); assert.match(few.problems[0].message, /Ada/);
  assert.deepEqual(readKml(ext(data('Ada', 1) + data('Ada', 1))).problems, []);
  let t0 = performance.now(); const many = readKml(ext(Array.from({ length: 6000 }, (_, i) => data('no', i)).join('')));
  assert.equal(Object.keys(many.features[0].props).length, 6000); assert.ok(performance.now() - t0 < 3000, `${performance.now() - t0} ms`);
  const n = 2000, b = new Uint8Array(33 + 32 * n + 1 + n); b[0] = 3; u32(b, 4, 1); u16(b, 8, 33 + 32 * n); u16(b, 10, 1 + n);
  for (let i = 0; i < n; i++) { b.set(strToU8('AYNI'), 32 + 32 * i); b[43 + 32 * i] = 67; b[48 + 32 * i] = 1; }
  b[32 + 32 * n] = 13; b.fill(32, 33 + 32 * n); t0 = performance.now();
  const d = readDbf(b); assert.ok(d.ok); assert.equal(new Set(d.fields.map((f) => f.name)).size, n); assert.ok(performance.now() - t0 < 1000, `${performance.now() - t0} ms`);
});

test('koordinat ağı: sayılamayacak kadar büyük değerde döngüye girmez', () => {
  for (const [x, step] of [[2 ** 54, 1], [-(2 ** 54), 1], [4e15, 0.5], [5e6, 1e-9]]) {
    const pl = S.makePlacement({ origin: [x, 4300000], unit: 'm' }).placement, r = S.coordinateGrid({ placement: pl, scale: 1000, window: [0, 0, step * 2, step * 2], step });
    assert.equal(r.ok, false, `${x}`); assert.equal(r.code, 'range');
  }
  const ok = S.coordinateGrid({ placement: S.makePlacement({ origin: [33456789.12, 4300000], unit: 'mm' }).placement, scale: 100, window: [0, 0, 400, 400], step: 0.1 }); assert.equal(ok.ok, true); assert.ok(ok.lines.length + ok.labels.length > 4);
});

const PRJ = (...par) => `PROJCS["TUREF_TM36",GEOGCS["g",DATUM["D_TUREF",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["Central_Meridian",36.0],PARAMETER["Scale_Factor",1.0],PARAMETER["Latitude_Of_Origin",0.0],${par.map((p) => p + ',').join('')}UNIT["Meter",1.0]]`;
test('PRJ: tanınmayan ya da çelişen izdüşüm parametresi yok sayılmaz', () => {
  assert.equal(crsFromPrj(PRJ()).crs, 'TUREF/TM36'); assert.equal(crsFromPrj(PRJ('PARAMETER["Azimuth",0.0]')).crs, 'TUREF/TM36', 'sıfır değer sonucu değiştirmez');
  for (const p of ['PARAMETER["northing_at_false_origin",250000]', 'PARAMETER["Rotation",1.5]', 'PARAMETER["False_Easting",600000]', 'PARAMETER["Azimuth","5"]']) assert.equal(crsFromPrj(PRJ(p)).crs, null, p);
  assert.equal(crsFromPrj(PRJ('PARAMETER["False_Easting",500000]')).crs, 'TUREF/TM36');
});

const PRJ84 = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
function pointShp(numbers) {
  const b = Buffer.alloc(100 + 28 * numbers.length); b.writeInt32BE(9994, 0); b.writeInt32BE(b.length / 2, 24); b.writeInt32LE(1000, 28); b.writeInt32LE(1, 32);
  numbers.forEach((n, i) => { const p = 100 + 28 * i; b.writeInt32BE(n, p); b.writeInt32BE(10, p + 4); b.writeInt32LE(1, p + 8); b.writeDoubleLE(30 + i, p + 12); b.writeDoubleLE(39, p + 20); });
  return new Uint8Array(b);
}
function idDbf(ids) {
  const b = Buffer.alloc(65 + 5 * ids.length + 1, 32); b.fill(0, 0, 65); b[0] = 3; b.writeUInt32LE(ids.length, 4); b.writeUInt16LE(65, 8); b.writeUInt16LE(5, 10); b.write('PARSEL', 32); b.write('C', 43); b[48] = 4; b[64] = 13;
  ids.forEach((v, i) => b.write(String(v), 65 + 5 * i + 1)); b[b.length - 1] = 26; return new Uint8Array(b);
}
test('SHP: başka bir sıra bildiren kayıt numaraları öznitelikleri şüpheli yapar', () => {
  const read = (n, dbf = idDbf(n.map((_, i) => 70 + i))) => readShapefile({ shp: pointShp(n), dbf, prj: PRJ84 });
  const r = read([1, 3, 2]); assert.equal(r.complete, false); assert.deepEqual(codes(r), ['record-order']); assert.match(r.problems[0].message, /kayıt 2.*3/);
  for (const n of [[1, 2, 3], [0, 1, 2], [5, 6, 7]]) assert.deepEqual(read(n).problems, [], 'sabit fark sırayı bozmaz');
  for (const n of [[1, 2, 4], [0, 0, 0], [1, 1, 1]]) { const w = read(n); assert.equal(w.complete, true, 'numara yalnız uyarı'); assert.deepEqual(codes(w), ['record-order']); }
  assert.ok(!codes(read([2, 1], null)).includes('record-order'), 'DBF yoksa bağlanacak öznitelik de yok');
});

test('datum: ölçek çarpanı sıfır ya da eksi olamaz; bozuk dönüşüm nesnesi kullanılmaz', () => {
  const p = { from: 'ED50', to: 'TUREF', dx: -84, dy: -103, dz: -122, rx: 0, ry: 0, rz: 0 };
  for (const s of [-1e6, -2e6, 1e308 * 10]) assert.equal(D.makeShift7({ ...p, s }).ok, false, `${s}`);
  const good = D.makeShift7({ ...p, s: 2.5 }).shift, go = (shift, a = 'ED50', b = 'TUREF') => D.transformPoints([[32, 39], [35, 38]], a, b, { shift });
  assert.ok(go(good).ok);
  for (const bad of [{ m: 0 }, { m: -1 }, { m: NaN }, { m: undefined }]) { assert.equal(go({ ...good, ...bad }).ok, false); assert.equal(go({ ...good, ...bad }, 'TUREF', 'ED50').ok, false); }
  const fit = D.fitPlanar([[0, 0], [900, 0], [0, 900]].map(([x, y]) => ({ from: [480000 + x, 4400000 + y], to: [479930 + x, 4399850 + y] })), { from: 'ED50/TM33', to: 'TUREF/TM33' });
  assert.equal(D.transformPoints([[480100, 4400100], [480200, 4400100]], 'ED50/TM33', 'TUREF/TM33', { shift: { ...fit.shift, a: 0, b: 0 } }).ok, false);
});
test('datum: ortak noktaların dış çokgeni dışında kalan nokta bildirilir', () => {
  const C = [[480000, 4400000], [483000, 4400000], [480000, 4403000]], move = ([x, y]) => [x - 70, y - 150], o = { from: 'ED50/TM33', to: 'TUREF/TM33' };
  const f = D.fitPlanar(C.map((p) => ({ from: p, to: move(p) })), o), go = (p, a, b, s = f.shift) => D.transformPoints([p], a, b, { shift: s }).notes.length;
  assert.equal(go([482500, 4402500], o.from, o.to), 1); assert.equal(go(move([482500, 4402500]), o.to, o.from), 1);
  for (const p of [[481000, 4401000], [481500, 4401500], ...C]) { assert.equal(go(p, o.from, o.to), 0, `${p}`); assert.equal(go(move(p), o.to, o.from), 0); }
  const old = { ...f.shift }; delete old.hullFrom; delete old.hullTo; assert.equal(go([482500, 4402500], o.from, o.to, old), 0, 'eski kayıt: yalnız kutu'); assert.equal(go([490000, 4402500], o.from, o.to, old), 1);
  // Yer merkezli çözüm: üçgenin uzun kenarının çok ötesi
  const L = [[32, 39, 900], [33, 39, 1100], [32, 40, 1000], [32.2, 39.2, 700]], g7 = D.makeShift7({ from: 'ED50', to: 'TUREF', dx: -84, dy: -103, dz: -122 }).shift;
  const q = D.transformPoints(L, 'ED50', 'TUREF', { shift: g7 }).points, G = D.fitGeocentric(L.map((p, i) => ({ from: p, to: q[i] })), { from: 'ED50', to: 'TUREF' });
  const say = (p, a, b) => D.transformPoints([p], a, b, { shift: G.shift }).notes.filter((n) => /dışında/.test(n)).length;
  assert.equal(say([32.9, 39.9, 0], 'ED50', 'TUREF'), 1); assert.equal(say([32.9, 39.9, 0], 'TUREF', 'ED50'), 1);
  L.forEach((p, i) => { assert.equal(say(p, 'ED50', 'TUREF'), 0); assert.equal(say(q[i], 'TUREF', 'ED50'), 0); });
});

test('gösterilen adres: kısa anahtar yolda ve sorguda da görünmez', () => {
  for (const u of ['https://harita.example/key/Zx81kQ7/{z}/{x}/{y}.png', 'https://harita.example/token/GizliAnahtar/{z}/{x}/{y}.png', 'https://harita.example/Zx81kQ7mP2/{z}/{x}/{y}.png', 'https://harita.example/a;k=Zx81kQ7/{z}/{x}/{y}',
    'https://harita.example/{z}/{x}/{y}?LAYERS=a;key=Zx81kQ7', 'https://harita.example/{z}/{x}/{y}?layers=a%3Bkey%3DZx81kQ7', 'https://harita.example/{z}/{x}/{y}?style=Zx81kQ7mP2Zx81kQ7mP2a', 'https://harita.example/ab12-cd34-ef56/{z}/{x}/{y}']) {
    const c = T.checkSource({ kind: 'xyz', url: u }); assert.ok(c.ok, u);
    const p = T.planTiles(c.source, { window: [500000, 4400000, 500100, 4400100], crs: 'TUREF/TM33', scale: 1000 });
    for (const s of [c.source.name, c.source.shown, p.requests[0].shown]) { assert.doesNotMatch(s, /Zx81|Gizli|cd34/, s); assert.match(s, /•••/); }
    if (/Zx81/.test(u)) assert.match(p.requests[0].url, /Zx81kQ7/);
  }
  for (const u of ['https://a.example/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', 'https://a.example/v1.3/uydu-2023/{z}/{x}/{y}.jpg', 'https://a.example/wms?service=WMS&layers=ada,parsel&crs=EPSG:5255']) assert.equal(T.displayUrl(u), u);
});
test('WMS: pencerenin eğri kenarı görüntülerin dışında kalmaz', () => {
  const src = T.checkSource({ kind: 'wms', url: 'https://w.example/wms', layers: 'a', crs: 'WGS84', version: '1.3.0' }).source;
  for (const w of [[486000, 4400000, 515000, 4401000], [493000, 4400000, 509000, 4400500], [500000, 4400000, 520000, 4401000]]) {
    const p = T.planTiles(src, { window: w, crs: 'TUREF/TM33', scale: 10000 }); assert.ok(p.ok);
    const top = Math.max(...p.requests.map((r) => r.bbox[3])), low = Math.min(...p.requests.map((r) => r.bbox[1]));
    let hi = -Infinity, lo = Infinity; for (let i = 0; i <= 5000; i++) { const x = w[0] + (w[2] - w[0]) * i / 5000; hi = Math.max(hi, toGeodetic(crsOf('TUREF/TM33'), x, w[3])[0]); lo = Math.min(lo, toGeodetic(crsOf('TUREF/TM33'), x, w[1])[0]); }
    assert.ok(top >= hi - 1e-10, `${(hi - top) * 111e6} mm`); assert.ok(low <= lo + 1e-10);
  }
});
test('tapu alanı: sınıra tam eşit fark sınırın içindedir', () => {
  for (const [deed, area, tolerance] of [[100, 100.3, 0.3], [250, 249.9, 0.1], [12345.6, 12346.7, 1.1]]) assert.equal(S.parcelLabel({ deedArea: deed, area, tolerance }).status, 'within', `${area - deed}`);
  assert.equal(S.parcelLabel({ deedArea: 100, area: 100.301, tolerance: 0.3 }).status, 'over'); assert.equal(S.parcelLabel({ deedArea: 100, area: 100.01, tolerance: 0 }).status, 'over');
});
