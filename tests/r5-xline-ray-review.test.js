// R5 — XLINE ve RAY incelemesinde bulunan hatalar ve boş kalan sınamalar (docs/features/xline-ray.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { CadDocument, transformEntity } from '../src/document.js';
import { trimAt, collectEdges, alongOf } from '../src/trimmodes.js';
import { breakEntity, explodeEntity } from '../src/modify.js';
import { cornerEntities } from '../src/editgeom.js';
import { pickRegion } from '../src/gaptol.js';
import { objectsOnRings } from '../src/hatchassoc.js';
import { clipPrims } from '../src/xclip.js';
import { buildClip } from '../src/clipboard/clip.js';
import { queryEntities } from '../src/ops.js';
import { entityGrips, stretchByGrips } from '../src/grips.js';
import { Cons, entToList, listToEnt } from '../src/lisp.js';
import { collect3D } from '../src/view3d.js';
import { packGeometry, attachPrebuilt, geomStats } from '../src/perfworker.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { dxfToDwgR2000 } from '../src/dwg/r2000.js';
import { parseDrawing } from '../src/parsecore.js';
import { roughBBox, compareDocs } from '../src/compare.js';
import { redactDrawing } from '../src/privacy/egress.js';
import { makeVisibilityBlock } from '../src/symbols.js';

const B = { layer: '0', colorIndex: 256 };
const line = (a, b, c, d) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
const inf = (type) => (x, y, deg) => { const a = (deg * Math.PI) / 180; return { type, ...B, firstPoint: { x, y, z: 0 }, unitDirection: { x: +Math.cos(a).toFixed(15), y: +Math.sin(a).toFixed(15), z: 0 } }; };
const xline = inf('XLINE'), ray = inf('RAY');
const make = (...ents) => { const doc = new CadDocument(); return { doc, ids: doc.addEntities('x', ents) }; };
const nr = (a, b, m = '', eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${m} ${a} ≈ ${b}`);
const np = (p, x, y, z, m = '') => { nr(p.x, x, m + ' x'); nr(p.y, y, m + ' y'); if (z != null) nr(p.z, z, m + ' z'); };
const boxOf = (r) => { const xs = r.filter((_, i) => !(i % 2)), ys = r.filter((_, i) => i % 2); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };

test('HPGAPTOL: sonsuz doğrunun arama bölgesindeki kırpma ucu serbest uç sayılmaz (paralel çift kapanmaz)', () => {
  for (const mode of ['region', 'ring']) {
    assert.equal(pickRegion(make(xline(0, 0, 0), xline(0, 10, 0)).doc, 5, 5, [-20, -20, 20, 20], { gapTol: 12, mode }), null, mode);
    assert.equal(pickRegion(make(xline(0, 0, 0), xline(0, 0, 10)).doc, 15, 1, [-20, -20, 20, 20], { gapTol: 50, mode }), null, mode);
  }
  // ışının kendi başlangıcı gerçek uçtur: 2 birimlik açıklık köprülenir
  const { doc } = make(ray(2, 0, 0), line(0, 0, 0, 10), line(0, 10, 20, 10), line(20, 10, 20, -5));
  const r = pickRegion(doc, 5, 5, [-30, -30, 30, 30], { gapTol: 3 });
  boxOf(r.outer).forEach((v, i) => nr(v, [0, 0, 20, 10][i], 'kutu'));
  assert.equal(pickRegion(doc, 5, 5, [-30, -30, 30, 30], { gapTol: 1 }), null);
});

test('sınır arama: kesişimleri ekranın ve çizim kapsamının dışında kalan XLINE bölgesi bulunur', () => {
  const box = [xline(0, 0, 0), xline(0, 100, 0), xline(0, 0, 90), xline(200, 0, 90)];
  for (const doc of [make(...box).doc, make(...box, line(48, 48, 52, 48)).doc]) for (const mode of ['region', 'ring']) {
    const r = pickRegion(doc, 50, 50, [47, 47, 53, 53], { mode });
    assert.ok(r, mode); boxOf(r.outer).forEach((v, i) => nr(v, [0, 0, 200, 100][i], mode));
  }
});

test('ilişkili tarama: bölgenin kenarını oluşturan sonsuz doğru, bazı uzakta olsa da sınır nesnesidir', () => {
  const { doc, ids } = make(xline(1e5, 0, 0), xline(0, 1e5, 90), ray(-500, 10, 0), xline(20, -900, 90), xline(0, 5, 45));
  const uid = (i) => doc.items.get(ids[i]).e.uid;
  assert.deepEqual(objectsOnRings(doc, [[0, 0, 20, 0, 20, 10, 0, 10]]).sort(), [0, 1, 2, 3].map(uid).sort());
});

test('ters XCLIP: sınırın uzağında başlayan ışın geriye doğru uzamaz', () => {
  const { doc, ids } = make(ray(-1000, 5, 0));
  const [a, b, ...rest] = clipPrims(doc.items.get(ids[0]).prims, [0, 0, 10, 0, 10, 10, 0, 10], true);
  assert.equal(rest.length, 0);
  assert.ok(!a.infinite); a.pts.forEach((v, i) => nr(v, [-1000, 5, 0, 5][i]));
  assert.ok(b.infinite && b.ray); nr(b.pts[0], 10);
});

test('eğik (3B) doğru: parçalarda Z ve eğim korunur; taşıma ve yön tutamacı eğimi bozmaz', () => {
  const e = { ...ray(0, 0, 0), firstPoint: { x: 0, y: 0, z: 5 }, unitDirection: { x: 0.6, y: 0, z: 0.8 } };
  const [a, b] = breakEntity(e, [30, 0], [60, 0]);
  np(a.startPoint, 0, 0, 5); np(a.endPoint, 30, 0, 45); np(b.firstPoint, 60, 0, 85); np(b.unitDirection, 0.6, 0, 0.8);
  const m = structuredClone(e); transformEntity(m, [1, 0, 0, 1, 7, 8]); np(m.unitDirection, 0.6, 0, 0.8);
  const g = structuredClone(e), d1 = entityGrips(g, { px: 1 }).find((k) => k.k === 'd1');
  assert.ok(stretchByGrips(g, [d1], -d1.x, 40)); np(g.unitDirection, 0, 0.6, 0.8);
});

test('tutamaçlar: baz noktası taşır, yön tutamaçları döndürür (XLINE iki, RAY bir yön tutamacı)', () => {
  const x = xline(10, 10, 0), G = entityGrips(x, { px: 1 });
  assert.deepEqual(G.map((g) => g.k), ['move', 'd1', 'd2']);
  assert.deepEqual(entityGrips(ray(0, 0, 0), { px: 1 }).map((g) => g.k), ['move', 'd1']);
  assert.ok(stretchByGrips(x, [G[0]], 5, -5)); np(x.firstPoint, 15, 5); np(x.unitDirection, 1, 0);
  const y = xline(10, 10, 0);
  assert.ok(stretchByGrips(y, [G[2]], 60, -30)); np(y.firstPoint, 10, 10); np(y.unitDirection, 0, 1);
});

test('pano: yalnız sonsuz doğru kopyalanınca baz noktası kullanılır (yapıştırılan nesne imleçten uzağa düşmez)', () => {
  const { doc, ids } = make(xline(5e5, 4.5e6, 30), line(1, 2, 3, 4));
  assert.deepEqual(buildClip(doc, [ids[0]]).base, [5e5, 4.5e6]);
  assert.deepEqual(buildClip(doc, ids).base, [1, 2]);
});

test('nesne sorgusu (kutu): kutudan geçen sonsuz doğru döner, geçmeyen dönmez', () => {
  const { doc } = make(xline(0, 0, 0), ray(200, 0, 0), line(0, 50, 1, 50));
  assert.deepEqual(queryEntities(doc, { bbox: [100, -1, 101, 1] }).map((e) => e.type), ['XLINE']);
});

test('LISP: entget 10 / 11 gruplarını verir, entmake yönü birimler, eksik yönde hata verir', () => {
  const l = entToList(1, xline(3, 4, 90)).filter((x) => Array.isArray(x)).map((x) => x.map(Number));
  assert.deepEqual(l, [[10, 3, 4, 0], [11, 0, 1, 0]]);
  const e = listToEnt([new Cons(0n, 'RAY'), [10n, 1, 2, 0], [11n, 0, 5, 0]]);
  assert.equal(e.type, 'RAY'); np(e.firstPoint, 1, 2, 0); np(e.unitDirection, 0, 1, 0);
  assert.throws(() => listToEnt([new Cons(0n, 'XLINE'), [10n, 1, 2, 0]]), /11/);
  assert.throws(() => listToEnt([new Cons(0n, 'XLINE'), [10n, 1, 2, 0], [11n, 0, 0, 0]]), /11/);
});

test('3B görünüm: çizim kapsamına kırpılır, Z baz noktasından; dışa aktarmada istenirse atlanır', () => {
  const x = xline(1e6, 5, 0); x.firstPoint.z = 7;
  const { doc } = make(line(0, 0, 100, 0), line(0, 0, 0, 50), x), col = () => '#fff';
  const seg = [...collect3D(doc, col).lines.values()].flat();
  assert.equal(seg.length, 18);
  assert.deepEqual(seg.slice(12).map((v) => Math.round(v * 1e6) / 1e6), [0, 5, 7, 100, 5, 7]);
  assert.equal([...collect3D(doc, col, { infinite: false }).lines.values()].flat().length, 12);
  assert.equal([...collect3D(make(xline(0, 0, 0)).doc, col).lines.values()].flat().length, 0);
});

test('PATLAT: blok içindeki XLINE ve RAY kendi türünde, dönmüş ve ölçeklenmiş yerinde çıkar', () => {
  const doc = new CadDocument();
  doc.blocks.set('K', { name: 'K', basePoint: { x: 0, y: 0 }, entities: [xline(0, 0, 90), ray(1, 1, 0), line(0, 0, 1, 0)] });
  const [id] = doc.addEntities('x', [{ type: 'INSERT', ...B, name: 'K', insertionPoint: { x: 50, y: 7, z: 0 }, xScale: 2, yScale: 2, zScale: 1, rotation: Math.PI / 2 }]);
  const [x, r, l] = explodeEntity(doc, doc.items.get(id).e);
  assert.deepEqual([x.type, r.type, l.type], ['XLINE', 'RAY', 'LINE']);
  np(x.firstPoint, 50, 7); nr(Math.abs(x.unitDirection.x), 1); np(r.firstPoint, 48, 9); np(r.unitDirection, 0, 1);
});

test('işçide hazırlanan geometri (büyük dosya açılışı) sonsuzluk ve ışın işaretlerini taşır', () => {
  const db = { tables: {}, header: {}, entities: [{ handle: 'A1', ...xline(0, 0, 0) }, { handle: 'A2', ...ray(5, 5, 90) }, { handle: 'A3', ...line(0, 0, 9, 9) }] };
  const { g, transfer } = packGeometry(structuredClone(db)), copy = structuredClone(db);
  assert.ok(attachPrebuilt(copy, structuredClone(g, { transfer })));
  const doc = new CadDocument(); doc.load(copy, 'a.dxf');
  assert.equal(geomStats().taken, 3);
  const [x, r, l] = [...doc.items.values()];
  assert.deepEqual([x.inf, r.inf, l.inf], [true, true, false]); assert.equal(r.prims[0].ray, true);
  assert.ok(doc.query(1e4, -1, 1e4 + 1, 1).has(x.id)); assert.deepEqual(doc.extents(), [0, 0, 9, 9]);
});

test('DWG R2000 gidiş dönüşü: kırpılmış ve yuvarlatılmış sonuçlar aynı türde ve yerde', async () => {
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const { doc, ids } = make(xline(0, 0, 30), line(40, -90, 40, 90));
  const t = trimAt(doc.items.get(ids[0]).e, 400, 230, collectEdges(doc, { exclude: ids[0] }));
  const c = cornerEntities(xline(0, 700, 0), [50, 700], xline(0, 700, 90), [0, 750], { r: 5 });
  const { doc: out } = make(...t.add, c.a, c.b, c.add, xline(1, 2, 45));
  const { bytes } = dxfToDwgR2000(writeDxf2004(out)), u = new Uint8Array(bytes);
  const doc2 = new CadDocument();
  doc2.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dwg', u.buffer.slice(u.byteOffset, u.byteOffset + u.length)), 'k.dwg');
  const E = [...doc2.items.values()].map((i) => i.e);
  assert.deepEqual(E.map((e) => e.type), ['RAY', 'RAY', 'RAY', 'ARC', 'XLINE']);
  np(E[0].firstPoint, 40, 40 * Math.tan(Math.PI / 6)); np(E[0].unitDirection, -Math.cos(Math.PI / 6), -0.5);
  np(E[1].firstPoint, 5, 700); np(E[1].unitDirection, 1, 0); np(E[2].firstPoint, 0, 705); np(E[2].unitDirection, 0, 1); np(E[4].firstPoint, 1, 2);
});

test('KIRP: XLINE hedefinde kenar ön elemesi sonucu değiştirmez; kenar modu Uzat ışını geriye de uzatır', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const ents = Array.from({ length: 300 }, (_, i) => {
    const x = rnd() * 1000, y = rnd() * 1000, r = 1 + rnd() * 40;
    if (i % 3 === 0) return line(x, y, x + r, y - r);
    if (i % 3 === 1) return { type: 'CIRCLE', ...B, center: { x, y, z: 0 }, radius: r };
    return { type: 'ARC', ...B, center: { x, y, z: 0 }, radius: r, startAngle: rnd() * 6, endAngle: rnd() * 6 };
  });
  const { doc, ids } = make(...ents, xline(1, 2, 41), ray(500, 500, 200), xline(0, 0, 0), xline(700, 0, 90));
  for (const id of ids.slice(-4)) {
    const e = doc.items.get(id).e, all = collectEdges(doc, { exclude: id }), few = collectEdges(doc, { exclude: id, along: alongOf(e) });
    assert.ok(few.length < all.length / 2);
    for (const p of [[300, 300], [-900, 0], [700, 900]]) assert.deepEqual(trimAt(e, ...p, few), trimAt(e, ...p, all));
  }
  // y = 0 doğrusu ışının arkasında: yalnız uzatılmış kenar keser
  const k = make(line(0, 0, 100, 0), ray(40, 5, 90)), t = k.doc.items.get(k.ids[0]).e;
  assert.equal(trimAt(t, 90, 0, collectEdges(k.doc, { exclude: k.ids[0] }), { deleteIsolated: false }), null);
  np(trimAt(t, 90, 0, collectEdges(k.doc, { exclude: k.ids[0], extend: true })).add[0].endPoint, 40, 0);
});

test('KIRP, UTM koordinatı: başı bir çizginin üzerinde kalan ışın o çizgiyi keser (yuvarlama payı)', () => {
  let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 400; i++) {
    const a = rnd() * 6.28, b = a + 0.15 + rnd() * 2.8, x = 5e5 + rnd() * 50, y = 4.5e6 + rnd() * 50, c = Math.cos(a), s = Math.sin(a);
    const l = line(x - 50 * c, y - 50 * s, x + 50 * c, y + 50 * s), X = xline(x - 300 * Math.cos(b), y - 300 * Math.sin(b), (b * 180) / Math.PI);
    const [r] = trimAt(X, x - 20 * Math.cos(b), y - 20 * Math.sin(b), collectEdges(make(l).doc)).add;
    assert.equal(r.type, 'RAY');
    const t = trimAt(l, x + 49 * c, y + 49 * s, collectEdges(make(r).doc), { deleteIsolated: false });
    assert.ok(t, `deneme ${i}`); np(t.add[0].endPoint, x, y);
  }
  // payın sınırı: başı çizgiden 0,001 uzakta olan ışın kesmez
  assert.equal(trimAt(line(5e5, 4.5e6, 5e5 + 10, 4.5e6), 5e5 + 9, 4.5e6, collectEdges(make(ray(5e5 + 5, 4.5e6 + 0.001, 90)).doc), { deleteIsolated: false }), null);
});

test('karşılaştırma: XLINE kutusu yalnız baz noktasıdır, yön vektörü nokta sayılmaz (yakınlaştırma ve revizyon bulutu)', () => {
  assert.deepEqual(roughBBox(xline(5e5, 4.5e6, 30)), [5e5, 4.5e6, 5e5, 4.5e6]);
  const l = line(5e5, 4.5e6, 5e5 + 900, 4.5e6 + 900);
  const [d] = compareDocs(make(xline(5e5, 4.5e6 + 3, 0), l).doc, make(xline(5e5, 4.5e6, 0), l).doc).items;
  assert.equal(d.kind, 'moved'); assert.deepEqual(d.bbox, [5e5, 4.5e6, 5e5, 4.5e6 + 3]);
});

test('gizlilik: orijine taşımada yön vektörü kaydırılmaz ve gerçek koordinat kalmaz', () => {
  const { data } = redactDrawing({ entities: [xline(5e5, 4.5e6, 90), line(5e5 + 10, 4.5e6 + 5, 5e5 + 20, 4.5e6 + 5)] }, { toOrigin: true });
  np(data.entities[0].firstPoint, 0, 0); np(data.entities[0].unitDirection, 0, 1); np(data.entities[1].startPoint, 10, 5);
});

test('görünürlük durumlu blok: XLINE öteki nesnelerle birlikte taban noktasına kaydırılır', () => {
  const doc = new CadDocument();
  doc.blocks.set('K', { name: 'K', basePoint: { x: 100, y: 50 }, entities: [xline(100, 50, 0), line(100, 50, 110, 50)] });
  const [x, l] = makeVisibilityBlock(doc, 'D', [['A', 'K']]).entities;
  np(x.firstPoint, 0, 0); np(x.unitDirection, 1, 0); np(l.startPoint, 0, 0);
});

// Yapım doğrusu ızgara hücresini büyütmemeli: tek XLINE bütün çizimi birkaç hücreye düşürüp sınamayı N²'ye çıkarıyordu
// (6000 çizgide 20 sn ve "Set maximum size exceeded"). Süre sınırı olağan sürenin en az on katıdır.
test('sınır arama: tek yapım doğrusu 6000 çizgili çizimi yavaşlatmaz, boşlukta sınır yok', () => {
  const many = Array.from({ length: 6000 }, (_, i) => { const x = (i % 100) * 10, y = Math.floor(i / 100) * 10; return line(x, y, x + 4, y + (i % 3)); });
  const cross = [xline(-300, 0, 90), xline(0, -100, 0), xline(5e4, 0, 90), xline(0, 4e4, 0)]; // kapsamın 50 katı uzakta kesişir
  for (const [name, extra] of [['bir XLINE', [xline(0, -100, 0)]], ['eğik XLINE ve RAY', [xline(0, -100, 7), ray(-50, 0, 91)]], ['uzakta kapanan', cross]]) {
    const { doc } = make(...many, ...extra);
    for (const [mode, gapTol] of [['ring', 0], ['region', 0], ['ring', 0.5]]) for (const view of [[490, 290, 500, 300], [-100, -200, 1100, 700]]) {
      const t0 = performance.now(), r = pickRegion(doc, 497, 297, view, { mode, gapTol }), ms = performance.now() - t0;
      assert.ok(ms < 8000, `${name} ${mode} ${gapTol}: ${Math.round(ms)} ms`);
      if (process.env.SURE) console.log(name, mode, gapTol, Math.round(ms));
      if (extra !== cross) assert.equal(r, null, name);
      else boxOf(r.outer).forEach((v, i) => nr(v, [-300, -100, 5e4, 4e4][i], name, 1e-3));
    }
  }
});

test('sınır arama: çok sayıda yapım doğrusunda da sonuç doğru ve hata yok', () => {
  const many = Array.from({ length: 3000 }, (_, i) => line((i % 60) * 10, Math.floor(i / 60) * 10, (i % 60) * 10 + 4, Math.floor(i / 60) * 10));
  const grid = Array.from({ length: 200 }, (_, i) => xline(i * 20 + 7, i * 20 + 7, i % 2 ? 0 : 90));
  const r = pickRegion(make(...many, ...grid).doc, 50, 30, [0, 0, 600, 500], { mode: 'region' });
  boxOf(r.outer).forEach((v, i) => nr(v, [47, 27, 87, 67][i], 'göz'));
});

// Arama kapsamı daraltılırken erişim kaybolmamalı: köşe çizimin 100 katından uzakta (≈ 250 kat) olsa da göz bulunur
test('sınır arama: neredeyse paralel iki yapım doğrusunun çok uzaktaki kesişimi de sınır kapatır', () => {
  const { doc } = make(line(60, -5, 100, -100), xline(0, 0, 90), xline(0, 0, 0), xline(50, 0, 90 + Math.atan2(50, 25000) * 180 / Math.PI));
  for (const mode of ['ring', 'region']) {
    const r = pickRegion(doc, 20, 30, [0, -100, 100, 60], { mode });
    boxOf(r.outer).forEach((v, i) => nr(v, [0, 0, 50, 25000][i], mode, 1e-2));
    nr(r.area, 50 * 25000 / 2, mode, 1);
  }
});
