// rc.9 harita altlığı: adres denetimi, karo aritmetiği, WMS eksen sırası, sınırlar, dünya dosyası, görüntü oturtma. Hiçbir sınama ağa çıkmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as T from '../src/geo/tiles.js';
import { projectionOf, tileBounds, tileOf } from '../src/geo/crs.js';
import { transformPoints } from '../src/geo/datum.js';

const near = (a, b, tol, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} ≠ ${b} (sınır ${tol})`);
const XYZ = { kind: 'xyz', url: 'https://karo.example/{z}/{x}/{y}.png' };
const src = (o, opt) => { const r = T.checkSource(o, opt); assert.equal(r.ok, true, r.problems.join('; ')); return r.source; };
const bad = (o, re, opt) => { const r = T.checkSource(o, opt); assert.equal(r.ok, false, JSON.stringify(o)); assert.equal(r.source, null); assert.match(r.problems.join('\n'), re); return r; };
const P = projectionOf('TUREF/TM33'), [cx, cy] = P.forward(39.9, 32.85), win = (w, h = w) => [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
const plan = (s, o) => { const r = T.planTiles(s, { crs: 'TUREF/TM33', window: win(300), scale: 1000, ...o }); assert.equal(r.ok, true, r.problem); return r; };
const query = (u) => Object.fromEntries(new URL(u).searchParams);

test('modül ağ işlevi içermez ve kapıyı söyler', () => {
  const s = readFileSync(new URL('../src/geo/tiles.js', import.meta.url), 'utf8'), code = s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\bfetch\b|XMLHttpRequest|WebSocket|new Image|\.src\b|import\(/); assert.match(s, /egress\.js/); assert.match(s, /opt-in/);
});
test('adres: yalnız https, kimlik bilgisi yok, bilinen yer tutucular', () => {
  assert.deepEqual(src(XYZ).origins, ['https://karo.example']); assert.equal(src({ ...XYZ, url: 'http://10.0.0.5/{z}/{x}/{y}' }, { allowHttp: true }).origins[0], 'http://10.0.0.5');
  for (const [url, re] of [['', /boş/], [undefined, /boş/], ['http://karo.example/{z}/{x}/{y}', /https/], ['ftp://a.b/{z}/{x}/{y}', /https/], ['javascript:alert(1)//{z}{x}{y}', /geçersiz/], ['karo.example/{z}/{x}/{y}', /geçersiz/],
    ['https:/karo.example/{z}/{x}/{y}', /geçersiz/], ['https:///karo.example/{z}/{x}/{y}', /geçersiz/], ['https://ali:gizli@karo.example/{z}/{x}/{y}', /parola/], ['https://ali@karo.example/{z}/{x}/{y}', /parola/],
    ['https://karo.example/{z}/{x}/{y} ', /karakter/], ['https://karo.example\\@kotu.example/{z}/{x}/{y}', /karakter/], ['https://karo.example/{z}/{x}/{y}#a', /karakter/], ['https://karo.example/\n{z}/{x}/{y}', /karakter/],
    ['https://karo.example/{z}/{x}/{y}?k={key}', /yer tutucu/], ['https://karo.example/{z}/{x}/{y}/{', /yer tutucu/], ['https://{x}.example/{z}/{x}/{y}', /Sunucu adında/], ['https://karo.example:99999/{z}/{x}/{y}', /geçersiz/], [`https://karo.example/{z}/{x}/{y}?a=${'b'.repeat(2000)}`, /uzun/],
    ['https://karo.example/{z}/{x}', /\{z\} \{x\} \{y\}/], ['https://karo.example/{z}/{x}/{y}/{-y}', /yer tutucuları/]]) bad({ kind: 'xyz', url }, re);
  bad({ url: XYZ.url }, /türü/); bad(null, /türü/); bad({ ...XYZ, kind: 'tms', url: 'https://a.example/{z}/{x}/{-y}' }, /alttan/);
  bad({ ...XYZ, tileSize: 0 }, /Karo boyu/); bad({ ...XYZ, minZoom: 9, maxZoom: 3 }, /Yakınlaştırma/); bad({ ...XYZ, maxZoom: 31 }, /Yakınlaştırma/);
  const S = 'https://{s}.karo.example/{z}/{x}/{y}'; assert.deepEqual(src({ ...XYZ, url: S, subdomains: 'abc' }).origins, ['https://a.karo.example', 'https://b.karo.example', 'https://c.karo.example']);
  assert.equal(src({ ...XYZ, url: S, subdomains: 't1, t2' }).origins[1], 'https://t2.karo.example'); bad({ ...XYZ, url: S }, /alt alan/); bad({ ...XYZ, subdomains: 'abc' }, /alt alan/);
  for (const s of [['kotu.example/'], ['a@b'], ['-a'], [''], [5], {}]) bad({ ...XYZ, url: S, subdomains: s }, /Alt alan/);
});
test('gösterilen adres: parola, anahtar ve jeton görünmez', () => {
  for (const [u, want] of [['https://a.example/{z}/{x}/{y}.png', 'https://a.example/{z}/{x}/{y}.png'], ['https://a.example/w?LAYERS=x&apikey=GIZLI&Map=GIZLI', 'https://a.example/w?LAYERS=x&apikey=•••&Map=•••'], ['https://ali:GIZLI@a.example/x', 'https://a.example/x'], ['https://a:b@GIZLI@a.example/x', 'https://a.example/x'],
    ['https://a.example/v4/pk1a2b3c4d5e6f7a8b9c0d1e2f/{z}', 'https://a.example/v4/•••/{z}'], ['https://a.example/x?GIZLI', 'https://a.example/x?•••'], ['https:///ali:GIZLI@a.example', '•••'], ['https:ali:GIZLI@a.example', '•••'], ['https://ali:GIZLI/x@a.example', '•••'], ['https://\\ali:GIZLI@a.example', '•••'], ['https://a.example/x@GIZLI', 'https://a.example/•••'], ['https://a.example/x#GIZLI', 'https://a.example/x'], [null, '•••']]) assert.equal(T.displayUrl(u), want);
  const r = bad({ ...XYZ, url: 'https://ali:GIZLI@a.example/{z}/{x}/{y}?key=GIZLI' }, /parola/); assert.doesNotMatch(JSON.stringify(r), /GIZLI/);
  const p = plan(src({ ...XYZ, url: XYZ.url + '?key=GIZLI' })); assert.match(p.requests[0].url, /key=GIZLI/); assert.doesNotMatch(p.requests[0].shown, /GIZLI/); assert.doesNotMatch(src({ ...XYZ, url: XYZ.url + '?key=GIZLI' }).name, /GIZLI/);
});
test('XYZ planı: karolar pencereyi örter, düzey ölçeğe uyar, köşeler yerinde', () => {
  const p = plan(src(XYZ)), t0 = tileOf(39.9, 32.85, p.level);
  // 1:1000, 0,28 mm → 0,28 m; 39,9°'de z 19 karosu 0,2986·cos φ = 0,229 m, z 18 0,458 m
  assert.equal(p.level, 19); near(p.resolution, 2 * Math.PI * 6378137 / 256 / 2 ** 19 * Math.cos(39.9 * Math.PI / 180), 1e-3);
  const mid = p.requests.find((r) => r.x === t0.x && r.y === t0.y); assert.ok(mid); assert.equal(mid.url, `https://karo.example/19/${t0.x}/${t0.y}.png`); assert.deepEqual(mid.bbox.map((v) => +v.toFixed(6)), tileBounds(t0.x, t0.y, 19).map((v) => +v.toFixed(6)));
  const inQuad = (q, a) => q.every((s, i) => { const e = q[(i + 1) % 4]; return (e[0] - s[0]) * (a[1] - s[1]) - (e[1] - s[1]) * (a[0] - s[0]) <= 1e-3; }); // köşeler saat yönünde
  const w = win(300); for (let i = 0; i <= 20; i++) for (let j = 0; j <= 20; j++) assert.ok(p.requests.some((r) => inQuad(r.quad, [w[0] + 15 * i, w[1] + 15 * j])));
  for (const r of p.requests) assert.ok(r.quad.some(() => true) && r.quad[0][1] > r.quad[3][1] && r.quad[1][0] > r.quad[0][0], 'sol üst, sağ üst, …, sol alt');
  assert.equal(new Set(p.requests.map((r) => r.url)).size, p.requests.length); assert.ok(p.warp < 0.01); assert.deepEqual(p.origins, ['https://karo.example']);
  const side = Math.ceil(300 / (p.resolution * 256)) + 1; assert.ok(p.requests.length <= side * side + 2 * side);
});
test('TMS: satır alttan; {-y} aynı sonucu verir; alt alan adları dağıtılır', () => {
  assert.equal(T.tileUrl(src({ ...XYZ, kind: 'tms' }), { z: 3, x: 4, y: 1 }), 'https://karo.example/3/4/6.png'); assert.equal(T.tileUrl(src({ ...XYZ, url: 'https://karo.example/{z}/{x}/{-y}.png' }), { z: 3, x: 4, y: 1 }), 'https://karo.example/3/4/6.png');
  const p = plan(src({ ...XYZ, url: 'https://{s}.karo.example/{z}/{x}/{y}', subdomains: 'ab' })); assert.equal(new Set(p.requests.map((r) => new URL(r.url).host)).size, 2); for (const r of p.requests) assert.ok(p.origins.includes(new URL(r.url).origin));
});
test('sınırlar: düzey düşürülür ve söylenir; olmuyorsa sorun', () => {
  const s = src(XYZ), p = plan(s, { window: win(20000), maxTiles: 50 }); assert.ok(p.requests.length <= 50); assert.ok(p.level < 19); assert.match(p.notes.join(), /daha kaba/);
  assert.ok(plan(s, { window: win(20000), maxTiles: 1e9, maxPixels: 1e12 }).requests.length <= T.TILE_LIMITS.maxTiles, 'çağıran üst sınırı aşamaz'); assert.ok(plan(s, { maxPixels: 256 * 256 * 4 }).requests.length <= 4);
  const fixed = src({ ...XYZ, minZoom: 19, maxZoom: 19 }), r = T.planTiles(fixed, { crs: 'TUREF/TM33', window: win(20000), scale: 1000 }); assert.equal(r.code, 'count'); assert.match(r.problem, /karo/);
  assert.match(plan(src({ ...XYZ, maxZoom: 14 })).notes.join(), /kaba kalıyor/); assert.equal(plan(s, { scale: 1 }).level, 19);
  const o = { crs: 'TUREF/TM33', window: win(300), scale: 1000 }, code = (x) => T.planTiles(s, { ...o, ...x }).code;
  assert.equal(code({ scale: 0 }), 'window'); assert.equal(code({ window: [0, 0, NaN, 1] }), 'window'); assert.equal(code({ window: [5, 5, 1, 9] }), 'window'); assert.equal(code({ crs: 'WGS84' }), 'crs'); assert.equal(code({ crs: 'x' }), 'crs'); assert.equal(code({ maxTiles: NaN }), 'limit'); { const r = T.planTiles(s, { ...o, window: [4e7, 0, 5e7, 1e6] }); assert.equal(r.ok, false); assert.match(r.problem, /sınır/); }
  assert.equal(T.planTiles(XYZ, o).code, 'source'); assert.equal(T.planTiles(s).code, 'window');
});
test('ED50 penceresi: dönüşüm parametresi olmadan karo verilmez', () => {
  const r = T.planTiles(src(XYZ), { crs: 'ED50/TM33', window: win(300), scale: 1000 }); assert.equal(r.ok, false); assert.match(r.problem, /dönüşüm parametresi/);
});
test('WMTS KVP: alanlar, tabandaki yinelenen alanlar, özel düzen', () => {
  const s = src({ kind: 'wmts', url: 'https://w.example/wmts?map=a%2Fb&service=WMS&Request=X', layer: 'orto foto', matrixPrefix: 'EPSG:3857:', format: 'image/jpeg' }), p = plan(s), r = p.requests[0], q = query(r.url);
  assert.deepEqual(q, { map: 'a/b', SERVICE: 'WMTS', REQUEST: 'GetTile', VERSION: '1.0.0', LAYER: 'orto foto', STYLE: 'default', FORMAT: 'image/jpeg', TILEMATRIXSET: 'GoogleMapsCompatible', TILEMATRIX: `EPSG:3857:${p.level}`, TILEROW: String(r.y), TILECOL: String(r.x) });
  // Özel düzen: TM33, sol üst (400000, 4500000), 0,28 m ve 2,8 m piksel
  const m = (id, d, n) => ({ id, scaleDenominator: d, topLeft: [400000, 4500000], tileWidth: 256, tileHeight: 256, matrixWidth: n, matrixHeight: n });
  const c = src({ kind: 'wmts', url: 'https://w.example/wmts', layer: 'a', matrixSet: 'tr', crs: 'TUREF/TM33', matrices: [m('ince', 1000, 5000), m('kaba', 10000, 500)] }), k = plan(c); assert.equal(k.level, 'ince'); near(k.resolution, 0.28, 1e-9); assert.ok(k.warp < 1e-6);
  const size = 256 * 0.28, col = Math.floor((cx - 400000) / size), row = Math.floor((4500000 - cy) / size), hit = k.requests.find((x) => x.x === col && x.y === row); assert.ok(hit); near(hit.quad[0][0], 400000 + col * size, 1e-6); near(hit.quad[0][1], 4500000 - row * size, 1e-6); assert.equal(query(hit.url).TILEMATRIX, 'ince');
  assert.equal(plan(c, { scale: 10000 }).level, 'kaba'); assert.equal(T.planTiles(c, { crs: 'TUREF/TM33', window: [300000, 4e6, 300100, 4000100], scale: 1000 }).code, 'outside');
  assert.match(plan(c, { window: [399900, 4400000, 400100, 4400100] }).notes.join(), /bir bölümü/);
  bad({ kind: 'wmts', url: 'https://w.example/{z}', layer: 'a' }, /yer tutucu olamaz/); bad({ kind: 'wmts', url: 'https://w.example/' }, /Katman/); bad({ kind: 'wmts', url: 'https://w.example/', layer: 'a', crs: 'TUREF/TM33', matrices: [{ ...m('x', -5, 1) }] }, /Karo düzeni/); bad({ kind: 'wmts', url: 'https://w.example/', layer: 'a', matrices: [m('x', 5, 1)] }, /sistemi/);
});
test('WMS: 1.1.1 her zaman x,y; 1.3.0 EPSG:4326 enlem,boylam; UTM ve 3857 x,y', () => {
  const w = (crs, version, o = {}) => src({ kind: 'wms', url: 'https://w.example/wms?MAP=x&SRS=EPSG:1&styles=eski', layers: 'a,b', crs, version, ...o }), box = (p) => query(p.requests[0].url).BBOX.split(',').map(Number);
  const a = plan(w('WGS84', '1.1.1')), b = plan(w('WGS84', '1.3.0')), qa = query(a.requests[0].url), qb = query(b.requests[0].url);
  assert.equal(qa.SRS, 'EPSG:4326'); assert.equal(qa.CRS, undefined); assert.equal(qb.CRS, 'EPSG:4326'); assert.equal(qb.SRS, undefined); assert.equal(qb.MAP, 'x'); assert.equal(qb.styles, undefined); assert.equal(qb.STYLES, ''); assert.equal(qb.LAYERS, 'a,b'); assert.equal(qb.TRANSPARENT, 'TRUE');
  near(box(a)[0], 32.85, 0.01); near(box(a)[1], 39.9, 0.01); near(box(b)[0], 39.9, 0.01); near(box(b)[1], 32.85, 0.01); assert.ok(box(b)[0] < box(b)[2] && box(b)[1] < box(b)[3]);
  for (const [crs, first] of [['TUREF/TM33', 'y'], ['TUREF/TM33/Z', 'y'], ['TUREF', 'y'], ['WGS84/UTM36', 'x'], ['WEBMERC', 'x']]) { const p = plan(w(crs, '1.3.0')), q = box(p), r = p.requests[0].bbox; near(q[0], first === 'y' ? r[1] : r[0], 1e-3, crs); near(q[3], first === 'y' ? r[2] : r[3], 1e-3, crs); near(box(plan(w(crs, '1.1.1')))[0], r[0], 1e-3); }
  const f = plan(w('TUREF/TM33', '1.3.0', { axis: 'xy' })); near(box(f)[0], f.requests[0].bbox[0], 1e-3, 'kullanıcı sırayı değiştirebilir');
  const m = w('TUREF/TM33', '1.3.0'), url = T.wmsUrl(m, { bbox: [1e-7, 0, 1e21 / 1e12, 5], width: 1, height: 1 }); assert.doesNotMatch(query(url).BBOX, /e/i);
  bad({ kind: 'wms', url: 'https://w.example/', layers: 'a', crs: 'TUREF/UTM36', version: '1.3.0' }, /EPSG/); bad({ kind: 'wms', url: 'https://w.example/', layers: 'a', crs: 'WGS84' }, /sürüm/); bad({ kind: 'wms', url: 'https://w.example/', layers: 'a\n', crs: 'WGS84', version: '1.3.0' }, /Katman/); bad({ kind: 'wms', url: 'https://w.example/', layers: 'a', crs: 'WGS84', version: '1.3.0', format: 'text/html' }, /biçimi/); bad({ kind: 'wms', url: 'https://w.example/', layers: 'a', crs: 'WGS84', version: '1.3.0', axis: 'z' }, /Eksen/);
});
test('WMS: büyük pencere bölünür, parçalar boşluksuz, piksel boyu tutarlı', () => {
  const s = src({ kind: 'wms', url: 'https://w.example/wms', layers: 'a', crs: 'TUREF/TM33', version: '1.1.1', maxSide: 500 }), p = plan(s, { window: win(420, 297) }); // 1500 × 1061 piksel
  assert.equal(p.requests.length, 3 * 3); near(p.resolution, 0.28, 1e-9); let area = 0;
  for (const r of p.requests) { near((r.bbox[2] - r.bbox[0]) / r.width, 0.28, 1e-9); near((r.bbox[3] - r.bbox[1]) / r.height, 0.28, 1e-9); assert.ok(r.width <= 500 && r.height <= 500); area += r.width * r.height; near(r.quad[0][0], r.bbox[0], 1e-6); near(r.quad[0][1], r.bbox[3], 1e-6); }
  assert.equal(area, 1500 * 1061); const big = plan(s, { window: win(1e5), maxTiles: 10 }); assert.ok(big.requests.length <= 10); assert.match(big.notes.join(), /daha kaba/);
});
test('kayma: kaba düzeyde bildirilir', () => {
  const p = plan(src({ ...XYZ, minZoom: 5, maxZoom: 5 }), { window: win(1000), scale: 1000 }); assert.ok(p.warp > 100); assert.match(p.notes.join(), /kayma/);
  const r = p.requests[0], c = transformPoints([[(r.bbox[0] + r.bbox[2]) / 2, (r.bbox[1] + r.bbox[3]) / 2]], 'WEBMERC', 'TUREF/TM33').points[0], q = [0, 1].map((i) => r.quad.reduce((s, v) => s + v[i], 0) / 4); assert.ok(p.warp >= Math.hypot(c[0] - q[0], c[1] - q[1]) - 1e-6);
});

// ------------------------------------------------------------------ dünya dosyası
test('dünya dosyası: satır sırası A D B E C F, gidiş dönüş, bozuk içerik', () => {
  assert.deepEqual(T.worldFileNames('C:/a.b/Harita.jpg'), ['C:/a.b/Harita.jgw', 'C:/a.b/Harita.jpgw', 'C:/a.b/Harita.wld']); assert.deepEqual(['x.png', 'x.tif', 'x.jpeg'].map((n) => T.worldFileNames(n)[0]), ['x.pgw', 'x.tfw', 'x.jgw']); assert.deepEqual(T.worldFileNames('x'), []);
  const r = T.parseWorldFile('\uFEFF0.5\r\n0.1\r\n0.2\r\n-0.5\r\n486000.25\r\n4412999.75\r\n\r\n'); assert.deepEqual(r.world, { a: 0.5, d: 0.1, b: 0.2, e: -0.5, c: 486000.25, f: 4412999.75 });
  for (const w of [r.world, { a: 1.2345678901234567e-7, d: 0, b: 0, e: -8.983152841195214e-6, c: 32.850000000000001, f: 39.9 }]) { const text = T.writeWorldFile(w); assert.doesNotMatch(text, /e/i); assert.deepEqual(T.parseWorldFile(text).world, w); }
  const code = (x) => T.parseWorldFile(x).code; assert.equal(code('1\n0\n0\n-1\n5'), 'lines'); assert.equal(code('1\n0\n0\n-1\n5\n6\n7'), 'lines'); assert.equal(code('0,5\n0\n0\n-1\n5\n6'), 'number'); assert.equal(code('0x10\n0\n0\n-1\n5\n6'), 'number'); assert.equal(code('1e999\n0\n0\n-1\n5\n6'), 'number'); assert.equal(code('0\n0\n0\n0\n5\n6'), 'singular'); assert.equal(code('1\n1\n1\n1\n5\n6'), 'singular'); assert.equal(code(null), 'text'); assert.equal(code('1'.repeat(20000)), 'text'); assert.equal(T.writeWorldFile({ a: NaN }), null);
});
test('görüntü köşeleri: yarım piksel, ayna, dönüklük, sistem', () => {
  const world = { a: 0.5, d: 0, b: 0, e: -0.5, c: 486000.25, f: 4412999.75 }, g = T.georeferenceImage({ width: 1000, height: 600, world, crs: 'TUREF/TM33' });
  assert.deepEqual(g.corners, [[486000, 4413000], [486500, 4413000], [486500, 4412700], [486000, 4412700]]); assert.deepEqual([g.mirrored, g.rotation, g.notes.length], [false, 0, 0]);
  assert.match(T.georeferenceImage({ width: 10, height: 6, world }).notes.join(), /sistemini söylemez/); const m = T.georeferenceImage({ width: 10, height: 6, world: { ...world, e: 0.5 }, crs: 'TUREF/TM33' }); assert.equal(m.mirrored, true); assert.match(m.notes.join(), /aynalanmış/);
  const c = Math.cos(0.3), s = Math.sin(0.3), r = T.georeferenceImage({ width: 10, height: 6, world: { a: c, d: s, b: s, e: -c, c: 486000, f: 4412000 }, crs: 'TUREF/TM33' }); near(r.rotation, 0.3 * 180 / Math.PI, 1e-9); assert.equal(r.mirrored, false); assert.deepEqual(r.notes, []);
  assert.match(T.georeferenceImage({ width: 10, height: 6, world: { ...world, e: -0.7 }, crs: 'TUREF/TM33' }).notes.join(), /kare değil/);
  assert.equal(T.georeferenceImage({ width: 10, height: 6, world, crs: 'WGS84' }).code, 'range'); assert.equal(T.georeferenceImage({ width: 0, height: 6, world }).code, 'size'); assert.equal(T.georeferenceImage({ width: 1, height: 6, world, crs: 'x' }).code, 'crs'); assert.equal(T.georeferenceImage({ width: 1, height: 6 }).code, 'world'); assert.equal(T.georeferenceImage().code, 'size');
});
test('noktalardan oturtma: benzerlik, afin, artıklar, yetersiz nokta', () => {
  const c = 0.4 * Math.cos(0.2), s = 0.4 * Math.sin(0.2), g = { a: c, d: s, b: s, e: -c, c: 486000, f: 4412000 }, to = (w, [u, v]) => [w.a * u + w.b * v + w.c, w.d * u + w.e * v + w.f], pairs = (w, l) => l.map((pixel) => ({ pixel, at: to(w, pixel) })), same = (w, v) => { for (const k of 'adbe') near(w[k], v[k], 1e-10, k); near(w.c, v.c, 1e-6); near(w.f, v.f, 1e-6); };
  const two = T.fitImage(pairs(g, [[10, 20], [900, 500]])); same(two.world, g); assert.equal(two.rms, null); assert.match(two.notes.join(), /kontrol edilemez/);
  const A = { a: 0.5, d: 0.02, b: -0.03, e: -0.6, c: 486000, f: 4412000 }, pts = [[0, 0], [1000, 0], [1000, 800], [0, 800], [500, 300]]; assert.equal(T.fitImage(pairs(A, pts.slice(0, 3))).rms, null); const five = T.fitImage(pairs(A, pts)); same(five.world, A); near(five.rms, 0, 1e-6); assert.deepEqual(five.notes, []);
  const off = pairs(A, pts.slice(0, 4)); off[2].at[0] += 4; const r = T.fitImage(off); for (const v of r.residuals) near(v, 1, 1e-6, 'dikdörtgende 4 m hata dört köşeye 1 m dağılır'); near(r.rms, 1, 1e-6);
  const code = (p) => T.fitImage(p).code; assert.equal(code([]), 'count'); assert.equal(code(null), 'count'); assert.equal(code(pairs(g, [[1, 1], [1, 1]])), 'same'); assert.equal(code([{ pixel: [0, 0], at: [5, 5] }, { pixel: [9, 0], at: [5, 5] }]), 'same'); assert.equal(code(pairs(g, [[0, 0], [10, 10], [20, 20], [700, 700.01]])), 'line'); assert.equal(code([{ pixel: [0, NaN], at: [1, 1] }, { pixel: [1, 1], at: [2, 2] }]), 'point');
});
