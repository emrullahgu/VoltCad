// rc.9 src/geo bağımsız denetimi: a9e3353f sürümünde kanıtlanan kusurların her biri için geri dönüş sınaması.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import * as C from '../src/geo/crs.js';
import * as D from '../src/geo/datum.js';
import { readGeoJson } from '../src/geo/geojson.js';
import { readKml, readKmz } from '../src/geo/kml.js';
import { readShapefile, readDbf } from '../src/geo/shp.js';
import { crsFromPrj } from '../src/geo/wkt.js';
import { measureParcel, ellipsoidRingArea } from '../src/geo/parcel.js';
import { checkRings, findCrossings, interiorPoint, makeResult, pointInRing } from '../src/geo/common.js';

const nan = (a, m) => assert.ok(a.every(Number.isNaN), m || JSON.stringify(a));
const codes = (r) => r.problems.map((p) => p.code);
const has = (r, code, re = /./) => { const p = r.problems.find((q) => q.code === code); assert.ok(p, `${code} yok: ${JSON.stringify(r.problems)}`); assert.match(p.message, re); return p; };
const gj = (list, epsg) => JSON.stringify({ type: 'FeatureCollection', ...(epsg ? { crs: { type: 'name', properties: { name: `EPSG:${epsg}` } } } : {}), features: list.map((geometry) => ({ type: 'Feature', properties: {}, geometry })) });
const point = (epsg, ...c) => readGeoJson(gj([{ type: 'Point', coordinates: c }], epsg));
const SQ = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], HOLE = [[2, 2], [2, 4], [4, 4], [4, 2], [2, 2]], FEW = [[0, 0], [1, 1], [0, 0]];
const mv = (p, d) => p.map(([x, y]) => [x + d, y]);

// ------------------------------------------------------------------ izdüşüm ve datum
test('TM: 40° açıklığa kadar gidiş dönüş kapanır; ötesinde ters de NaN verir (ileri ile aynı sınır)', () => {
  let worst = 0;
  for (let lat = 0; lat < 85; lat += 5) for (let d = -40; d <= 40; d += 2.5) {
    const q = C.fromGeodetic('TUREF/TM33', lat, 33 + d), b = C.toGeodetic('TUREF/TM33', q[0], q[1]);
    worst = Math.max(worst, Math.abs(b[0] - lat) * 111e3, Math.abs(b[1] - 33 - d) * 111e3 * Math.cos(lat * Math.PI / 180));
  }
  assert.ok(worst < 1e-6, `${worst} m`);
  nan(C.toGeodetic('TUREF/TM33', 5.5e6, 4.3e6)); nan(C.fromGeodetic('TUREF/TM33', 39, 73.1));
});
test('TM: yaklaşım açısı sayısal türevle aynı; orta meridyenin doğusunda artı', () => {
  for (const [lat, lon] of [[39, 34.4], [39, 31.6], [36, 33.01], [-20, 34]]) {
    const P = C.projectionOf('TUREF/TM33'), a = P.forward(lat - 1e-4, lon), b = P.forward(lat + 1e-4, lon);
    // coğrafi kuzeyin grid üzerindeki doğrultusu (saat yönünde) = −yaklaşım açısı
    const north = Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI;
    assert.ok(Math.abs(P.factors(lat, lon).convergence + north) < 1e-7, `${lat} ${lon}`);
  }
  assert.ok(C.projectionOf('TUREF/TM33').factors(39, 34).convergence > 0);
});
test('dünya dışı değer derece gibi geri verilmez', () => {
  nan(C.toGeodetic('WEBMERC', 3.6e9, 4.8e9)); nan(C.toGeodetic('WGS84', 4e5, 4.3e6)); nan(C.fromGeodetic('TUREF', 4.3e6, 33));
  assert.equal(D.transformPoints([[4e5, 4.3e6]], 'TUREF', 'WGS84').ok, false); assert.equal(D.transformPoints([[4e5, 4.3e6]], 'TUREF', 'TUREF').ok, false);
  const m = [[5e5, 43e5], [500080, 43e5], [500080, 4300050]];
  assert.ok(Number.isNaN(ellipsoidRingArea('WGS84', m)));
  const r = measureParcel({ rings: [{ points: m, hole: false, part: 0 }] }, { crs: 'WGS84' }); assert.equal(r.ellipsoidArea, null); assert.ok(r.notes.length);
  assert.ok(Math.abs(C.toGeodetic('WEBMERC', C.WEB_HALF, 0)[1] - 180) < 1e-9, 'sınırın kendisi geçerli');
});
const S7 = D.makeShift7({ from: 'ED50', to: 'TUREF', dx: -80, dy: -90, dz: -120 }).shift; // uydurma değerler
test('yükseklik: NaN hata, null eksik sayılır; hiçbiri sessizce 0 olmaz', () => {
  assert.equal(D.transformPoints([[5e5, 43e5, NaN]], 'ED50/TM33', 'TUREF/TM33', { shift: S7 }).ok, false);
  const r = D.transformPoints([[5e5, 43e5, null]], 'ED50/TM33', 'TUREF/TM33', { shift: S7 });
  assert.equal(r.ok, true); assert.equal(r.points[0].length, 2); assert.ok(r.notes.some((n) => /yüksekliği 0/.test(n)));
});
test('uydurma: 45° doğrultuda ters eksen artık bırakmaz ama bildirilir', () => {
  const P = [[450000, 4380000], [451000, 4381000], [452500, 4382500]], o = { from: 'ED50/TM33', to: 'TUREF/TM33' };
  const r = D.fitPlanar(P.map((p) => ({ from: p, to: [p[1] - 50, p[0] - 180] })), o);
  assert.ok(r.rms < 1e-6); assert.ok(r.notes.some((n) => /eksen sırası/.test(n)), r.notes.join());
  const far = D.fitPlanar(P.map((p) => ({ from: p, to: [p[0] + 30000, p[1]] })), o); assert.ok(far.notes.some((n) => /km var/.test(n)));
  const ok = D.fitPlanar(P.map((p) => ({ from: p, to: [p[0] - 50, p[1] - 180] })), o); assert.ok(!ok.notes.some((n) => /km var|sınırları/.test(n)));
});
test('uydurma: neredeyse tek doğru üzerindeki noktalar ve kapsam dışı kullanım bildirilir', () => {
  const pair = (p, i) => { const q = D.transformPoints([p], 'ED50', 'TUREF', { shift: S7 }).points[0]; return { from: p, to: [q[0], q[1], q[2] + [0.01, -0.02, 0.015, -0.005][i]] }; };
  const line = D.fitGeocentric([[32, 39, 900], [32.3, 39.3, 905], [32.6, 39.6, 910], [32.9, 39.9, 900]].map(pair), { from: 'ED50', to: 'TUREF' });
  assert.ok(line.ok); assert.ok(line.notes.some((n) => /tek doğru/.test(n)));
  const wide = D.fitGeocentric([[32, 39, 900], [33, 39, 905], [32, 40, 910], [33, 40, 900]].map(pair), { from: 'ED50', to: 'TUREF' });
  assert.ok(!wide.notes.some((n) => /tek doğru/.test(n)));
  const at = (p) => D.transformPoints([p], 'ED50', 'TUREF', wide).notes.some((n) => /kapsadığı alanın dışında/.test(n));
  assert.equal(at([34, 39.5, 900]), true); assert.equal(at([32.5, 39.5, 900]), false);
});

// ------------------------------------------------------------------ dosyalar
test('birim ve eksen: km / mm değerleri, önekli ters eksen, enlem-boylam sırası uyarı verir; doğru veri vermez', () => {
  for (const c of [[500.1, 4300.2], [5e8, 4.3e9], [500000, 6900000]]) has(point(5255, ...c), 'range');
  has(point(5271, 4300000, 11500000), 'axis'); has(point(null, 39.9, 32.8), 'axis', /enlem/);
  for (const r of [point(5255, 500000, 4300000), point(5271, 11500000, 4300000), point(null, 32.8, 39.9), point(null, 39.9, 39.5), point(null, 2.35, 48.85), point(23035, 700000, 4300000)]) assert.deepEqual(codes(r), []);
});
test('atlanan nesnenin sorunu sonraki nesneyi göstermez; atılan dış sınırın deliği de atılır', () => {
  const r = readGeoJson(gj([{ type: 'Polygon', coordinates: [FEW] }, { type: 'Polygon', coordinates: [SQ] }]));
  assert.equal(r.features.length, 1); assert.equal(r.complete, false); assert.equal('feature' in has(r, 'few-points'), false);
  const m = readGeoJson(gj([{ type: 'MultiPolygon', coordinates: [[FEW, HOLE], [mv(SQ, 20)]] }]));
  assert.equal(measureParcel(m.features[0]).planeArea, 100); assert.equal(m.complete, false);
});
test('beklenmeyen tür ve boş küme: çökme yok, sessizlik yok', () => {
  const r = readGeoJson('{"type":"Feature","geometry":{"type":{"toString":1,"valueOf":1}}}'); assert.equal(r.complete, false); assert.equal(r.features.length, 0);
  assert.ok(codes(readGeoJson(gj([{ type: 'GeometryCollection', geometries: [] }]))).length); assert.ok(codes(readKml('<kml><Placemark><MultiGeometry/></Placemark></kml>')).length);
  assert.equal(readKml('<kml><NetworkLink/></kml>').complete, false, 'asıl veri başka dosyada');
});
test('öğe sayısı sınırları: küçük arşiv milyonlarca öğeye açılamaz', () => {
  const few = (r) => { assert.equal(r.features.length, 0); assert.equal(r.complete, false); assert.ok(r.problems.some((p) => /çok fazla öğe/.test(p.message)), JSON.stringify(r.problems)); };
  few(readGeoJson('{"type":"FeatureCollection","features":[' + '{},'.repeat(50) + '{}]}', { maxItems: 20 }));
  few(readKml('<kml>' + '<a/>'.repeat(50) + '</kml>', { maxNodes: 20 }));
  few(readKml('<kml><Placemark><LineString><coordinates>' + '1,2 '.repeat(50) + '</coordinates></LineString></Placemark></kml>', { maxPoints: 20 }));
  few(readKmz(zipSync({ 'doc.kml': strToU8('<kml>' + '<a/>'.repeat(50) + '</kml>') }), { maxNodes: 20 }));
  const t0 = performance.now(); few(readKml('<kml>' + '<a/>'.repeat(2.5e6) + '</kml>')); assert.ok(performance.now() - t0 < 5000);
});
test('eğik kenara değen delik dışarıda sayılmaz (yuvarlama)', () => {
  const o = [[500000.13, 4300000.27], [500100.51, 4300037.77], [500061.3, 4300120.9]], c = [500054, 4300053];
  for (let i = 1; i < 300; i++) {
    const u = i / 300, v = [o[0][0] + u * (o[1][0] - o[0][0]), o[0][1] + u * (o[1][1] - o[0][1])], m = [(c[0] + v[0]) / 2, (c[1] + v[1]) / 2];
    const h = [v, [m[0] + 0.5, m[1]], [m[0] - 0.5, m[1]]];
    assert.ok(!codes(readGeoJson(gj([{ type: 'Polygon', coordinates: [[...o, o[0]], [...h, h[0]]] }], 5255))).includes('hole-outside'), String(i));
  }
});
test('iç içe aynı tür halka bildirilir; deliğin içindeki ada bildirilmez', () => {
  const inner = SQ.map(([x, y]) => [x / 10 + 2.5, y / 10 + 2.5]), run = (...p) => codes(readGeoJson(gj([{ type: 'MultiPolygon', coordinates: p }])));
  assert.ok(run([SQ], [inner]).includes('nested')); assert.ok(!run([SQ, HOLE], [inner]).includes('nested')); assert.ok(run([SQ, HOLE, inner]).includes('nested')); assert.ok(!run([SQ], [mv(SQ, 20)]).includes('nested'));
});
test('iç nokta her zaman içeridedir; denetimin iş bütçesi biterse söylenir', () => {
  for (const p of [[[0, 0], [10, 0], [10, 10], [5, 0.1], [0, 10]], [[0, 0], [4, 0], [4, 4], [3, 4], [3, 1], [1, 1], [1, 4], [0, 4]], SQ.slice(0, 4)]) assert.equal(pointInRing(interiorPoint(p), p), 1);
  assert.equal(interiorPoint([[0, 0], [1, 0], [2, 0]]), null);
  const out = makeResult(); out.work = 1; checkRings([{ points: SQ.slice(0, 4), hole: false, part: 0 }, { points: HOLE.slice(0, 4), hole: true, part: 0 }], out);
  assert.ok(codes(out.res).includes('check-stopped')); assert.ok(findCrossings([SQ.slice(0, 4)]).tests > 0);
});

const i32 = (...v) => new Uint8Array(Int32Array.from(v).buffer), f64 = (v) => new Uint8Array(Float64Array.from(v).buffer);
function shpFile(parts) { // tek kayıtlı çokgen dosyası
  let o = 0; const starts = parts.map((p) => { const s = o; o += p.length; return s; });
  const rec = Buffer.concat([i32(5), f64([0, 0, 1, 1]), i32(parts.length, o), new Uint8Array(Int32Array.from(starts).buffer), f64(parts.flat(2))]), h = Buffer.alloc(108);
  h.writeInt32BE(9994, 0); h.writeInt32BE((108 + rec.length) / 2, 24); h.writeInt32LE(1000, 28); h.writeInt32LE(5, 32); h.writeInt32BE(1, 100); h.writeInt32BE(rec.length / 2, 104);
  return new Uint8Array(Buffer.concat([h, rec]));
}
const area = (r) => measureParcel(r.features[0]).planeArea;
test('SHP: yönleri ters yazılmış dosyada delik düşülür', () => {
  const r = readShapefile({ shp: shpFile([SQ, HOLE]) }), ok = readShapefile({ shp: shpFile([[...SQ].reverse(), [...HOLE].reverse()]) });
  assert.equal(area(r), 96); has(r, 'ring-direction'); assert.equal(area(ok), 96); assert.ok(!codes(ok).includes('ring-direction'));
});
test('SHP: başlıkta yazan uzunluk yanlışsa boş ama "tam" sonuç çıkmaz', () => {
  const zero = shpFile([[...SQ].reverse()]); new DataView(zero.buffer).setInt32(24, 0); const r = readShapefile({ shp: zero });
  assert.equal(r.complete, false); has(r, 'truncated');
  const short = shpFile([[...SQ].reverse()]); new DataView(short.buffer).setInt32(24, 50); assert.equal(readShapefile({ shp: short }).complete, false, 'okunmamış kayıt var');
});
test('SHP: 20 000 dış sınır ve 20 000 delik kısa sürede doğru eşlenir', () => {
  const p = []; for (let i = 0; i < 20000; i++) p.push(mv([...SQ].reverse(), 20 * i), mv([...HOLE].reverse(), 20 * i));
  const t0 = performance.now(), r = readShapefile({ shp: shpFile(p) }), ms = performance.now() - t0;
  assert.equal(area(r), 20000 * 96); assert.ok(ms < 2000, `${ms} ms`);
});
function dbf(rows, recLen, lens, ldid, text) {
  const hl = 33 + 32 * lens.length, b = new Uint8Array(hl + rows * recLen).fill(32), v = new DataView(b.buffer);
  b.fill(0, 0, hl); b[0] = 3; b[29] = ldid; v.setUint32(4, rows, true); v.setUint16(8, hl, true); v.setUint16(10, recLen, true);
  lens.forEach((n, i) => { b[32 + 32 * i] = 65 + i % 26; b[43 + 32 * i] = 67; b[48 + 32 * i] = n; }); b[hl - 1] = 13; if (text) b.set(text, hl + 1);
  return b;
}
test('DBF: sıfır uzunluklu alan ve dev tablo reddedilir; 1252 yazan Türkçe veri uyarı verir', () => {
  assert.equal(readDbf(dbf(20, 1, [0, 0, 0], 0)).ok, false); assert.equal(readDbf(dbf(20, 11, [5, 5], 0), { maxCells: 10 }).ok, false); assert.equal(readDbf(dbf(20, 11, [5, 5], 0)).ok, true);
  const r = readDbf(dbf(1, 11, [10], 3, [0xDE, 0x69, 0xFE, 0x6C, 0x69])); assert.equal(r.rows[0].A, 'Þiþli', 'bildirilen kod sayfası sessizce değiştirilmez');
  assert.ok(r.problems.some((p) => /windows-1254/.test(p.message))); assert.ok(!readDbf(dbf(1, 11, [10], 3, [0xE9])).problems.some((p) => /1254/.test(p.message)));
});
test('PRJ: çok uzun metin çökertmez, tanınmadı der', () => {
  for (const s of ['PROJCS["' + 'a'.repeat(3e7), 'PROJCS["' + '""'.repeat(5e6)]) { const r = crsFromPrj(s); assert.equal(r.crs, null); assert.ok(r.reason); }
});
