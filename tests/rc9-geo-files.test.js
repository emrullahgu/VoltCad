// rc.9 harita dosyaları: GeoJSON, KML / KMZ, SHP + DBF + PRJ. SHP ve DBF sınamada bayt bayt kurulur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { readGeoJson } from '../src/geo/geojson.js';
import { readKml, readKmz, parseXml } from '../src/geo/kml.js';
import { readShapefile, readDbf, codepage } from '../src/geo/shp.js';
import { crsFromPrj, parseWkt } from '../src/geo/wkt.js';
import { SYSTEMS } from '../src/geo/crs.js';

const codes = (r) => r.problems.map((p) => p.code);
const has = (r, code, re) => { const p = r.problems.find((q) => q.code === code); assert.ok(p, `${code} yok: ${JSON.stringify(r.problems)}`); if (re) assert.match(p.message, re); return p; };
/** Okunamayan dosya: nesne yok, eksik olduğu ve nedeni yazıyor */
const failed = (r, code, re) => { assert.equal(r.features.length, 0); assert.equal(r.complete, false); assert.equal(has(r, code, re).level, 'error'); };
const SQ = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], HOLE = [[2, 2], [2, 4], [4, 4], [4, 2], [2, 2]];
const gj = (geometry, properties = {}, extra = {}) => JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties, geometry }], ...extra });

// ------------------------------------------------------------------ GeoJSON
test('GeoJSON: delik, çoklu çokgen, çizgi, nokta, küme, ad', () => {
  const r = readGeoJson(gj({ type: 'Polygon', coordinates: [SQ, HOLE] }, { Ad: 'Arsa', ParselNo: 5 }));
  assert.equal(r.complete, true); assert.deepEqual(r.problems, []); assert.equal(r.crs, 'WGS84'); assert.ok(r.crsReason);
  const [f] = r.features;
  assert.equal(f.type, 'polygon'); assert.equal(f.name, 'Arsa'); assert.equal(f.props.ParselNo, 5);
  assert.deepEqual(f.rings.map((q) => [q.points.length, q.hole, q.part]), [[4, false, 0], [4, true, 0]]);
  const far = SQ.map(([x, y]) => [x + 20, y]), m = readGeoJson(gj({ type: 'MultiPolygon', coordinates: [[SQ, HOLE], [far]] }));
  assert.deepEqual(m.features[0].rings.map((q) => [q.hole, q.part]), [[false, 0], [true, 0], [false, 1]]);
  const c = readGeoJson(gj({ type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [1, 2, 3] }, { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]], [[2, 2], [3, 3]]] }, { type: 'MultiPoint', coordinates: [[1, 1], [2, 2]] }] }));
  assert.deepEqual(c.features.map((q) => q.type), ['point', 'line', 'point']); assert.deepEqual(c.features[0].points, [[1, 2, 3]]); assert.equal(c.features[1].lines.length, 2);
  assert.equal(readGeoJson(JSON.stringify({ type: 'Point', coordinates: [1, 2] })).features.length, 1);
  assert.equal(readGeoJson(Buffer.from('﻿' + gj(null))).problems[0].code, 'empty');
});
test('GeoJSON: koordinat sistemi yalnız tanınıyorsa verilir', () => {
  const crs = (name) => readGeoJson(gj({ type: 'Point', coordinates: [500000, 4300000] }, {}, { crs: name === null ? null : { type: 'name', properties: { name } } }));
  assert.equal(crs('urn:ogc:def:crs:EPSG::5255').crs, 'TUREF/TM33'); assert.equal(crs('EPSG:2320').crs, 'ED50/TM30'); assert.equal(crs('urn:ogc:def:crs:EPSG:8.9:23036').crs, 'ED50/UTM36');
  assert.equal(crs('urn:ogc:def:crs:OGC:1.3:CRS84').crs, 'WGS84');
  for (const n of ['EPSG:27700', 'saçma', null]) { const r = crs(n); assert.equal(r.crs, null); has(r, 'crs'); }
  has(readGeoJson(gj({ type: 'Point', coordinates: [500000, 4300000] })), 'range', /500000/);
  has(readGeoJson(gj({ type: 'Point', coordinates: [4300000, 500000] }, {}, { crs: { type: 'name', properties: { name: 'EPSG:5255' } } })), 'axis');
});
test('GeoJSON: kapanmamış, kendini kesen, yinelenen, üst üste, dışarıda delik', () => {
  const poly = (...c) => readGeoJson(gj({ type: 'Polygon', coordinates: c }));
  has(poly(SQ.slice(0, 4)), 'unclosed', /nesne 1/);
  const bow = poly([[0, 0], [10, 10], [10, 0], [0, 10], [0, 0]]);
  assert.match(has(bow, 'crossing').message, /1\.1 .* 1\.3 .*5, 5/); assert.equal(bow.complete, true); assert.equal(bow.problems[0].feature, 0);
  const dup = poly([[0, 0], [10, 0], [10, 0], [10, 10], [0, 10], [0, 0]]);
  has(dup, 'duplicate', /köşe 3/); assert.equal(dup.features[0].rings[0].points.length, 5, 'köşe silinmez');
  has(poly([[0, 0], [10, 0], [10, 10], [15, 10], [10, 10], [0, 10], [0, 0]]), 'overlap');
  assert.equal(has(poly([[0, 0], [5, 5], [10, 0], [10, 10], [5, 5], [0, 10], [0, 0]]), 'touch').level, 'info');
  has(poly(SQ, HOLE.map(([x, y]) => [x + 50, y])), 'hole-outside'); has(poly(SQ, HOLE.map(([x, y]) => [x + 7, y])), 'crossing');
  const few = poly([[0, 0], [1, 1], [0, 0]]);
  assert.equal(few.features.length, 0); assert.equal(few.complete, false); has(few, 'few-points');
  assert.deepEqual(readGeoJson(gj({ type: 'Polygon', coordinates: [[[0, 0], [10, 10], [10, 0], [0, 10], [0, 0]]] }), { check: false }).problems, []);
});
test('GeoJSON: bozuk dosya yeriyle bildirilir, kısmi sonuç sessiz kalmaz', () => {
  const s = gj({ type: 'Polygon', coordinates: [SQ] });
  failed(readGeoJson(s.slice(0, -9)), 'syntax', /satır 1, sütun \d+/);
  failed(readGeoJson('{\n "type": "FeatureCollection",\n "features": [ x ]\n}'), 'syntax', /satır 3, sütun 16:/);
  for (const [bad, col] of [['{"a" 1}', 6], ['{"a":1,}', 8], ['[1,]', 4], ['[01]', 3], ['{"a":[1}', 8], ['[1] 2', 5], ['{"a":"x\ty"}', 6], ['{a:1}', 2], ['["\\q"]', 2], ['', 1], ['[-1.5e+3,"\\u00e9",tru]', 19]]) failed(readGeoJson(bad), 'syntax', new RegExp(`satır 1, sütun ${col}:`));
  failed(readGeoJson('['.repeat(100) + ']'.repeat(100)), 'depth', /sütun 65/); failed(readGeoJson('[]'), 'format'); failed(readGeoJson('{"type":"FeatureCollection"}'), 'format');
  failed(readGeoJson(s, { maxBytes: 20 }), 'size'); failed(readGeoJson(Uint8Array.of(0x7B, 0xFF, 0xFE)), 'encoding');
  const r = readGeoJson(JSON.stringify({ type: 'FeatureCollection', features: [
    { type: 'Feature', properties: null, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 'a']]] } },
    { type: 'Feature', properties: null, geometry: { type: 'Point', coordinates: [1, 2] } }, { type: 'Saçma' }] }));
  assert.equal(r.features.length, 1); assert.equal(r.complete, false); assert.equal(r.problems.filter((p) => p.level === 'error').length, 2); has(r, 'geometry', /nesne 1.*Polygon/);
});
test('GeoJSON: "__proto__" özelliği prototipi değiştirmez; metindeki ayraç derinlik sayılmaz', () => {
  const r = readGeoJson(`{"type":"Feature","properties":{"__proto__":{"kirli":1},"a":"${'['.repeat(200)}\\""},"geometry":{"type":"Point","coordinates":[1,2]}}`);
  assert.equal(r.features.length, 1); assert.equal({}.kirli, undefined); assert.equal(Object.getPrototypeOf(r.features[0].props), null);
});

// ------------------------------------------------------------------ KML / KMZ
const ring = (pts) => `<LinearRing><coordinates>${pts.map((p) => p.join(',')).join('\n ')}</coordinates></LinearRing>`;
const poly = (o, ...h) => `<Polygon><outerBoundaryIs>${ring(o)}</outerBoundaryIs>${h.map((x) => `<innerBoundaryIs>${ring(x)}</innerBoundaryIs>`).join('')}</Polygon>`;
const kml = (body) => `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${body}</Document></kml>`;
const FAR = SQ.map(([x, y]) => [x + 20, y]);
test('KML: delik, çoklu çokgen, öznitelikler, varlıklar, CDATA, ad alanı öneki', () => {
  const r = readKml(kml(`<!-- <Placemark> --><Folder><Placemark><name>101 &amp; &#x130;l&#231;e</name><description><![CDATA[<b>x</b>]]></description>
    <ExtendedData><Data name="Ada"><value>101</value></Data><SchemaData schemaUrl="#s"><SimpleData name="Parsel">7</SimpleData></SchemaData></ExtendedData>
    ${poly(SQ, HOLE)}</Placemark></Folder><Placemark><MultiGeometry>${poly(SQ)}${poly(FAR)}<Point><coordinates>1,2,3</coordinates></Point></MultiGeometry></Placemark>`));
  assert.deepEqual(r.problems, []); assert.equal(r.crs, 'WGS84'); assert.equal(r.features.length, 3);
  const [a, b, c] = r.features;
  assert.equal(a.name, '101 & İlçe'); assert.equal(a.props.Ada, '101'); assert.equal(a.props.Parsel, '7'); assert.equal(a.props.description, '<b>x</b>');
  assert.deepEqual(a.rings.map((q) => [q.points.length, q.hole]), [[4, false], [4, true]]); assert.deepEqual(b.rings.map((q) => q.part), [0, 1]); assert.deepEqual(c.points, [[1, 2, 3]]);
  const pre = readKml('<k:kml xmlns:k="x"><k:Placemark><k:LineString><k:coordinates>1,2 3,4,</k:coordinates></k:LineString></k:Placemark></k:kml>');
  assert.deepEqual(pre.features[0].lines, [[[1, 2], [3, 4]]]);
});
test('KML: dış varlık ve belge türü reddedilir, bağlantı izlenmez', () => {
  failed(readKml('<?xml version="1.0"?>\n<!DOCTYPE kml [<!ENTITY x SYSTEM "file:///etc/passwd">]><kml>&x;</kml>'), 'syntax', /satır 2, sütun 1.*DOCTYPE/);
  failed(readKml(kml('<Placemark><name>&x;</name></Placemark>')), 'syntax', /&x;/);
  failed(readKml(kml('<Placemark><name>&constructor;</name></Placemark>')), 'syntax');
  const r = readKml(kml('<NetworkLink><Link><href>http://ornek.invalid/a.kml</href></Link></NetworkLink>'));
  has(r, 'ignored', /NetworkLink/); assert.equal(r.features.length, 0);
});
test('KML: bozuk dosyalar yeriyle; bozuk geometri atlanır ve söylenir', () => {
  const s = kml(`<Placemark>${poly(SQ)}</Placemark>`);
  for (const cut of [30, 60, 120, s.length - 3]) failed(readKml(s.slice(0, cut)), 'syntax', /satır \d+, sütun \d+/);
  failed(readKml('<kml><a></b></kml>'), 'syntax', /sütun 9/); failed(readKml('<kml/><kml/>'), 'syntax'); failed(readKml(''), 'syntax'); failed(readKml('<html/>'), 'format');
  failed(readKml('<kml>' + '<a>'.repeat(99) + '</a>'.repeat(99) + '</kml>'), 'syntax', /64/); failed(readKml(s, { maxBytes: 50 }), 'size');
  const r = readKml(kml('<Placemark><Point><coordinates>1,x</coordinates></Point></Placemark><Placemark><Point><coordinates>3,4</coordinates></Point></Placemark><Placemark><Model/></Placemark><Placemark><Polygon/></Placemark>'));
  assert.equal(r.features.length, 1); assert.equal(r.complete, false); assert.equal(r.problems.filter((p) => p.level === 'error').length, 3); has(r, 'geometry', /nesne 1 \(satır 2/);
  assert.throws(() => parseXml('<a b="<"/>'));
});
test('KML: bildirilen kodlama (windows-1254)', () => {
  const b = Buffer.from('<?xml version="1.0" encoding="windows-1254"?><kml><Placemark><name>\xDE\xFD\xF0</name><Point><coordinates>1,2</coordinates></Point></Placemark></kml>', 'latin1');
  assert.equal(readKml(new Uint8Array(b)).features[0].name, 'Şığ');
  failed(readKml(new Uint8Array(Buffer.from('<?xml version="1.0" encoding="yok-1"?><kml/>'))), 'encoding', /yok-1/);
});
test('KMZ: doc.kml seçilir, birden çok KML ve bozuk arşiv bildirilir', () => {
  const p = (x) => strToU8(kml(`<Placemark><Point><coordinates>${x},2</coordinates></Point></Placemark>`));
  const r = readKmz(zipSync({ 'a.kml': p(1), 'doc.kml': p(5), 'files/x.png': new Uint8Array(9) }));
  assert.equal(r.features[0].points[0][0], 5); assert.equal(r.complete, false); has(r, 'kmz-more', /doc\.kml/);
  assert.deepEqual(readKmz(zipSync({ 'b.kml': p(7) })).problems, []); assert.equal(readKmz(p(3)).features.length, 1);
  const z = zipSync({ 'doc.kml': p(5) });
  failed(readKmz(z.slice(0, 60)), 'zip'); failed(readKmz(zipSync({ 'a.txt': p(1) })), 'format');
  failed(readKmz(zipSync({ 'doc.kml': new Uint8Array(3e6) }), { maxBytes: 1e6 }), 'zip');
});

// ------------------------------------------------------------------ SHP / DBF: bayt bayt
/** ESRI beyaz kâğıdı: 100 baytlık başlık, kayıt başlığı büyük uçlu, içerik küçük uçlu */
function shpFile(type, recs) {
  const body = recs.map((r, i) => { const h = Buffer.alloc(8); h.writeInt32BE(i + 1, 0); h.writeInt32BE(r.length / 2, 4); return Buffer.concat([h, r]); });
  const head = Buffer.alloc(100), len = 100 + body.reduce((s, b) => s + b.length, 0);
  head.writeInt32BE(9994, 0); head.writeInt32BE(len / 2, 24); head.writeInt32LE(1000, 28); head.writeInt32LE(type, 32);
  return new Uint8Array(Buffer.concat([head, ...body]));
}
const i32 = (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeInt32LE(x, 4 * i)); return b; };
const f64 = (...v) => { const b = Buffer.alloc(8 * v.length); v.forEach((x, i) => b.writeDoubleLE(x, 8 * i)); return b; };
const xyBytes = (pts) => { const b = Buffer.alloc(16 * pts.length); pts.forEach((p, i) => { b.writeDoubleLE(p[0], 16 * i); b.writeDoubleLE(p[1], 16 * i + 8); }); return b; };
const partsRec = (type, parts, z = null) => {
  const all = parts.flat(); let o = 0; const starts = parts.map((p) => { const s = o; o += p.length; return s; });
  return Buffer.concat([i32(type), f64(0, 0, 1, 1), i32(parts.length, all.length, ...starts), xyBytes(all), ...(z ? [f64(0, 1, ...z)] : [])]);
};
/** dBASE III: 32 baytlık başlık + alan başına 32 bayt + 0x0D + satırlar + 0x1A */
function dbfFile(fields, rows, { ldid = 0, deleted = [] } = {}) {
  const recLen = 1 + fields.reduce((s, f) => s + f[2], 0), headLen = 33 + 32 * fields.length, b = Buffer.alloc(headLen + recLen * rows.length + 1, 0x20);
  b.fill(0, 0, headLen); b[0] = 3; b.writeUInt32LE(rows.length, 4); b.writeUInt16LE(headLen, 8); b.writeUInt16LE(recLen, 10); b[29] = ldid;
  fields.forEach(([name, type, len, dec = 0], i) => { const p = 32 + 32 * i; Buffer.from(name, 'latin1').copy(b, p); b.write(type, p + 11, 'latin1'); b[p + 16] = len & 255; b[p + 17] = dec || len >> 8; });
  b[headLen - 1] = 0x0D;
  rows.forEach((r, k) => { let q = headLen + k * recLen; b[q++] = deleted.includes(k) ? 0x2A : 0x20; r.forEach((v, i) => { Buffer.from(v).copy(b, q); q += fields[i][2]; }); });
  b[b.length - 1] = 0x1A;
  return new Uint8Array(b);
}
const latin = (s) => Buffer.from(s, 'latin1');
const CW = [...SQ].reverse(), CCW_HOLE = [...HOLE].reverse(); // SHP: dış saat yönünde, delik ters
const PRJ33 = 'PROJCS["TUREF_TM33",GEOGCS["GCS_TUREF",DATUM["D_Turkish_National_Reference_Frame",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",33.0],PARAMETER["Scale_Factor",1.0],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';

test('SHP + DBF + PRJ: delikli ve çok parçalı çokgen, Türkçe öznitelik', () => {
  const far = CW.map(([x, y]) => [x + 20, y]);
  const shp = shpFile(5, [partsRec(5, [CW, far, CCW_HOLE]), i32(0), partsRec(5, [far])]);
  const dbf = dbfFile([['ILCE', 'C', 12], ['PARSELNUMA', 'N', 8], ['ALAN', 'N', 12, 2], ['TARIH', 'D', 8], ['VAR', 'L', 1], ['NOT', 'M', 10]], [
    [latin('\xDEi\xFEli'), latin('      12'), latin('      100.25'), latin('20261228'), latin('T'), latin('')],
    [latin('a'), latin(''), latin('************'), latin(''), latin('?'), latin('')],
    [latin('\xC7ankaya'), latin('       9'), latin('        1,50'), latin('2026'), latin('n'), latin('')]], { ldid: 0xCA, deleted: [2] });
  const r = readShapefile({ shp, dbf, prj: PRJ33 });
  assert.equal(r.crs, 'TUREF/TM33'); assert.equal(r.complete, true); assert.equal(r.features.length, 2);
  assert.deepEqual(r.features[0].rings.map((q) => [q.points.length, q.hole, q.part]), [[4, false, 0], [4, true, 0], [4, false, 1]], 'delik, içinde kaldığı dış sınıra bağlanır');
  assert.deepEqual({ ...r.features[0].props }, { ILCE: 'Şişli', PARSELNUMA: 12, ALAN: 100.25, TARIH: '2026-12-28', VAR: true, NOT: null });
  const p = r.features[1].props;
  assert.equal(p.ILCE, 'Çankaya', 'boş kayıttan sonra satır eşleşmesi kaymaz'); assert.equal(p.ALAN, 1.5); assert.equal(p.TARIH, null); assert.equal(p.VAR, false);
  // örnek koordinatlar (0-30 m) TM33'ün olağan alanında değil: iki nesne de uyarı alır
  assert.deepEqual(codes(r).sort(), ['deleted', 'empty', 'field-type', 'range', 'range']); has(r, 'deleted', /kayıt 3/);
});
test('SHP: nokta, çoklu nokta, çizgi, Z türleri', () => {
  const pt = readShapefile({ shp: shpFile(11, [Buffer.concat([i32(11), f64(1, 2, 3, 0)])]) });
  assert.deepEqual(pt.features[0].points, [[1, 2, 3]]);
  assert.deepEqual(readShapefile({ shp: shpFile(1, [Buffer.concat([i32(1), f64(5, 6)])]) }).features[0].points, [[5, 6]]);
  assert.deepEqual(readShapefile({ shp: shpFile(8, [Buffer.concat([i32(8), f64(0, 0, 1, 1), i32(2), f64(1, 2, 3, 4)])]) }).features[0].points, [[1, 2], [3, 4]]);
  assert.equal(readShapefile({ shp: shpFile(3, [partsRec(3, [SQ, HOLE])]) }).features[0].lines.length, 2);
  assert.deepEqual(readShapefile({ shp: shpFile(15, [partsRec(15, [CW], [1, 2, 3, 4, 1])]) }).features[0].rings[0].points[1], [...CW[1], 2]);
  const alone = readShapefile({ shp: shpFile(1, []) });
  assert.equal(alone.crs, null); assert.deepEqual(codes(alone), ['crs', 'dbf']);
});
test('SHP: ters yönlü halka, bozuk kayıt, kesik dosya, satır sayısı farkı', () => {
  has(readShapefile({ shp: shpFile(5, [partsRec(5, [SQ])]) }), 'ring-direction', /kayıt 1/);
  const shp = shpFile(5, [partsRec(5, [CW]), partsRec(5, [CW])]);
  const cut = readShapefile({ shp: shp.slice(0, -20) });
  assert.equal(cut.features.length, 1); assert.equal(cut.complete, false); has(cut, 'truncated', /kayıt 2.*bayt 236.*1 nesne/);
  const badParts = shp.slice(); new DataView(badParts.buffer).setInt32(100 + 8 + 36, 1e9, true);
  const b = readShapefile({ shp: badParts }); assert.equal(b.features.length, 1); assert.equal(b.complete, false); has(b, 'geometry', /kayıt 1/);
  const badLen = shp.slice(); new DataView(badLen.buffer).setInt32(104, -5, false);
  const l = readShapefile({ shp: badLen }); assert.equal(l.complete, false); has(l, 'truncated', /bayt 100/);
  has(readShapefile({ shp, dbf: dbfFile([['A', 'C', 2]], [[latin('x')]]) }), 'count', /\(1\).*\(2\)/);
  has(readShapefile({ shp: new Uint8Array([...shp, 1, 2, 3, 4]) }), 'extra', /4 bayt/);
  failed(readShapefile({ shp: new Uint8Array(200) }), 'format'); failed(readShapefile({ shp: new Uint8Array(3) }), 'format'); failed(readShapefile({}), 'format'); failed(readShapefile({ shp: shpFile(31, []) }), 'shape-type', /31/);
  for (let i = 0; i < 400; i++) { const m = shp.slice(); m[(i * 7919) % m.length] ^= 1 << (i % 8); readShapefile({ shp: m, dbf: m }); } // tek bitlik bozulma çökertmez
});

test('DBF: kod sayfaları (CPG, LDID, CP857, bildirilmemiş), uzun alan, bozuk başlık', () => {
  const one = (bytes, o) => readDbf(dbfFile([['AD', 'C', 10]], [[bytes]], o), o);
  assert.equal(one(latin('\x98\x8D\xA7\x9E\x80\x87\xA6'), { ldid: 0x6B }).rows[0].AD, 'İığŞÇçĞ', 'CP857 (değerler Python cp857 ile aynı)');
  assert.equal(one(latin('\xDD\xFD\xF0'), { cpg: 'ISO 8859-9' }).rows[0].AD, 'İığ');
  assert.equal(one(Buffer.from('Şığ'), { cpg: 'UTF-8', ldid: 0xCA }).rows[0].AD, 'Şığ', 'CPG, LDID\'den önce gelir');
  const guess = one(latin('\xDDl'), { ldid: 0x57 }); assert.equal(guess.rows[0].AD, 'İl'); assert.match(guess.problems[0].message, /1254 varsayıldı/);
  const utf = one(Buffer.from('Şığ'), {}); assert.equal(utf.rows[0].AD, 'Şığ'); assert.equal(utf.problems.length, 1); assert.deepEqual(one(latin('abc'), {}).problems, []);
  assert.equal(one(latin('\xDDl'), { encoding: '1254', cpg: 'UTF-8' }).rows[0].AD, 'İl');
  assert.equal(one(Buffer.from('ABCDEFGHIŞ').subarray(0, 10), { cpg: 'utf-8' }).problems[0].code, 'characters');
  assert.equal(readDbf(dbfFile([['UZUN', 'C', 300]], [[latin('x'.repeat(300))]])).rows[0].UZUN.length, 300);
  const id = readDbf(dbfFile([['NO', 'N', 19], ['X', 'N', 4]], [[latin('1234567890123456789'), latin('12a')]]));
  assert.equal(id.rows[0].NO, '1234567890123456789'); assert.equal(id.rows[0].X, '12a'); assert.equal(id.problems[0].code, 'number');
  const d = dbfFile([['A', 'C', 5]], [[latin('x')], [latin('y')]]);
  for (const bad of [d.slice(0, 20), d.slice(0, 70), new Uint8Array(100)]) { const r = readDbf(bad); assert.equal(r.ok, false); assert.equal(r.rows.length, 0); assert.match(r.problems[0].message, /^DBF: .*bayt \d+/); }
  assert.equal(codepage('Shift_JIS'), null); assert.equal(codepage(''), null);
});

test('PRJ: datum, elipsoit ve izdüşüm birlikte eşleşir; eşleşmeyen null', () => {
  const D = { TUREF: ['D_TUREF', 6378137, 298.257222101], ED50: ['D_European_1950', 6378388, 297], WGS84: ['D_WGS_1984', 6378137, 298.257223563] };
  const wkt = (s, d = D[s.datum]) => `PROJCS["x",GEOGCS["g",DATUM["${d[0]}",SPHEROID["s",${d[1]},${d[2]}]],PRIMEM["Greenwich",0],UNIT["Degree",0.0174532925199433]],PROJECTION["Gauss_Kruger"],PARAMETER["False_Easting",${s.fe}],PARAMETER["False_Northing",0],PARAMETER["Central_Meridian",${s.cm}],PARAMETER["Scale_Factor",${s.k0}],PARAMETER["Latitude_Of_Origin",0],UNIT["Meter",1]]`;
  for (const s of SYSTEMS.filter((q) => q.kind === 'tm')) assert.equal(crsFromPrj(wkt(s)).crs, s.id);
  assert.equal(crsFromPrj(PRJ33).crs, 'TUREF/TM33');
  const s = SYSTEMS.find((q) => q.id === 'TUREF/TM33');
  for (const bad of [wkt(s, ['D_ETRS_1989', 6378137, 298.257222101]), wkt(s, ['D_TUREF', 6378388, 297]), wkt({ ...s, cm: 31 }), wkt({ ...s, fe: 0 }), PRJ33.replace('"Meter",1.0', '"Foot",0.3048'), PRJ33.slice(0, -1), 'LOCAL_CS["x"]', '', null, '[[[', 'A['.repeat(100)]) {
    const r = crsFromPrj(bad); assert.equal(r.crs, null, String(bad)); assert.ok(r.reason);
  }
  assert.equal(crsFromPrj('GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]').crs, 'WGS84');
  assert.equal(parseWkt('A["b ""c""",1.5e-3]').args[0], 'b "c"');
});

test('hız: 100 000 köşe okuma ve denetim bir saniyenin altında (GeoJSON, KML, SHP)', () => {
  const n = 100000, c = Array.from({ length: n }, (_, i) => { const a = 2 * Math.PI * i / n, r = 0.1 + 0.001 * Math.sin(500 * a); return [33 + r * Math.cos(a), 39 + r * Math.sin(a)]; }); c.push(c[0]);
  const js = gj({ type: 'Polygon', coordinates: [c] }), km = kml(`<Placemark>${poly(c)}</Placemark>`), sh = shpFile(5, [partsRec(5, [[...c].reverse()])]);
  for (const [name, fn] of [['GeoJSON', () => readGeoJson(js)], ['KML', () => readKml(km)], ['SHP', () => readShapefile({ shp: sh })]]) {
    const t0 = performance.now(), r = fn(), ms = performance.now() - t0;
    assert.equal(r.features[0].rings[0].points.length, n); assert.ok(!codes(r).includes('check-stopped') && !codes(r).includes('crossing')); assert.ok(ms < 1000, `${name}: ${ms} ms`);
  }
  const many = kml('<Placemark><Point><coordinates>1,2</coordinates></Point></Placemark>\n'.repeat(50000)), t0 = performance.now();
  assert.equal(readKml(many).features.length, 50000); assert.ok(performance.now() - t0 < 1000);
});
