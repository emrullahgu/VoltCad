// XCLIP kırpma geometrisi (src/xclip.js): parça / çoklu çizgi / halka kırpma, ters kırpma, blok koordinatı dönüşümü, XDATA kodlaması
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clipSegment, clipPolyline, clipRing, clipPrims, pointInPolygon, polygonArea, isConvex, cleanPolygon, rectPts, insertMatrix, invertMatrix,
  transformPts, makeClip, worldClipPolygon, applyXclip, encodeClip, decodeClip, chunkString, spatialFilterPairs,
} from '../src/xclip.js';
import { CadDocument } from '../src/document.js';
import { registerPrimFilter } from '../src/ext-api.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const SQ = [0, 0, 10, 0, 10, 10, 0, 10];

test('nokta-çokgen ve çokgen yardımcıları', () => {
  assert.equal(pointInPolygon(5, 5, SQ), true);
  assert.equal(pointInPolygon(15, 5, SQ), false);
  near(polygonArea(SQ), 100);
  assert.equal(isConvex(SQ), true);
  const L = [0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10]; // L biçimi (içbükey)
  assert.equal(isConvex(L), false);
  assert.equal(pointInPolygon(8, 8, L), false);
  assert.deepEqual(cleanPolygon([0, 0, 0, 0, 10, 0, 10, 10, 0, 0]), [0, 0, 10, 0, 10, 10]);
  assert.equal(cleanPolygon([0, 0, 10, 0, 20, 0]), null, 'sıfır alan');
  assert.deepEqual(rectPts([10, 5], [0, 0]), [0, 0, 10, 0, 10, 5, 0, 5]);
});

test('doğru parçası kırpma: içeride kalan aralık, ters kırpmada dışarıda kalanlar', () => {
  const k = clipSegment(-5, 5, 15, 5, SQ);
  assert.equal(k.length, 1); near(k[0][0], 0.25); near(k[0][1], 0.75);
  const inv = clipSegment(-5, 5, 15, 5, SQ, true);
  assert.equal(inv.length, 2); near(inv[0][1], 0.25); near(inv[1][0], 0.75);
  assert.deepEqual(clipSegment(20, 20, 30, 30, SQ), []);
  assert.deepEqual(clipSegment(1, 1, 2, 2, SQ), [[0, 1]]);
});

test('içbükey sınırda çoklu çizgi: çentikten geçen çizgi iki parçaya ayrılır', () => {
  const U = [0, 0, 10, 0, 10, 10, 7, 10, 7, 3, 3, 3, 3, 10, 0, 10]; // U biçimi
  const parts = clipPolyline([-1, 6, 11, 6], false, U);
  assert.equal(parts.length, 2);
  near(parts[0][0], 0); near(parts[0][2], 3);
  near(parts[1][0], 7); near(parts[1][2], 10);
  // kapalı kare tamamen içeride: tek parça, aynı noktalar
  const inner = clipPolyline([1, 1, 2, 1, 2, 2, 1, 2], true, SQ);
  assert.equal(inner.length, 1);
  assert.equal(inner[0].length, 10);
});

test('halka kırpma (Sutherland–Hodgman) ve ilkel kırpma: dolgu, yazı, sonsuz çizgi, ters mod', () => {
  const r = clipRing([5, 5, 15, 5, 15, 15, 5, 15], SQ);
  near(Math.abs(polygonArea(r)), 25);
  const prims = [
    { t: 'pl', pts: [-5, 5, 15, 5], closed: false, layer: '0' },
    { t: 'fill', rings: [[5, 5, 15, 5, 15, 15, 5, 15]], layer: '0' },
    { t: 'text', x: 2, y: 2, h: 1, rot: 0, str: 'İÇ', layer: '0' },
    { t: 'text', x: 20, y: 2, h: 1, rot: 0, str: 'DIŞ', layer: '0' },
    { t: 'pl', pts: [100, 100, 200, 200], closed: false, layer: '0' },
  ];
  const out = clipPrims(prims, SQ);
  assert.equal(out.filter((p) => p.t === 'text').map((p) => p.str).join(), 'İÇ');
  const pl = out.filter((p) => p.t === 'pl');
  assert.equal(pl.length, 1); near(pl[0].pts[0], 0); near(pl[0].pts[2], 10);
  near(Math.abs(polygonArea(out.find((p) => p.t === 'fill').rings[0])), 25);
  const inv = clipPrims(prims, SQ, true);
  assert.equal(inv.filter((p) => p.t === 'text').map((p) => p.str).join(), 'DIŞ');
  assert.equal(inv.filter((p) => p.t === 'pl').length, 3, 'iki dış parça + uzaktaki çizgi');
  assert.equal(inv.find((p) => p.t === 'fill').rings.length, 2, 'ters: kesişim delik halkası olarak eklenir');
});

test('blok koordinatı: döndürülmüş/ölçekli eklemede sınır eklemeyle birlikte hareket eder', () => {
  const blk = { basePoint: { x: 1, y: 1 } };
  const e = { type: 'INSERT', name: 'B', insertionPoint: { x: 100, y: 50 }, xScale: 2, yScale: 2, rotation: Math.PI / 2 };
  const m = insertMatrix(e, blk), inv = invertMatrix(m);
  const p = transformPts(inv, transformPts(m, [3, 4]));
  near(p[0], 3); near(p[1], 4);
  const world = [90, 50, 110, 50, 110, 70, 90, 70];
  const c = makeClip(e, blk, world);
  const back = worldClipPolygon({ ...e, _xclip: c }, blk);
  for (let i = 0; i < world.length; i++) near(back[i], world[i], 1e-9);
  // ekleme taşınınca dünya sınırı da taşınır
  const moved = worldClipPolygon({ ...e, insertionPoint: { x: 200, y: 50 }, _xclip: c }, blk);
  near(moved[0], 190);
  assert.equal(worldClipPolygon({ ...e, _xclip: { ...c, on: false } }, blk), null, 'OFF: kırpma yok');
  assert.throws(() => makeClip({ ...e, xScale: 0 }, blk, world), /sıfır/);
});

test('XDATA kodlaması: parçalara bölünür, eksik parça kabul edilmez', () => {
  const pts = []; for (let i = 0; i < 40; i++) pts.push(Math.cos(i / 6.3) * 1234.5678901 + i, Math.sin(i / 6.3) * 987.654321);
  const c = { pts, invert: true, on: false };
  const s = encodeClip(c);
  const parts = chunkString(s);
  assert.ok(parts.length > 1 && parts.every((q) => q.length <= 240));
  const d = decodeClip(parts.join(''));
  assert.equal(d.invert, true); assert.equal(d.on, false); assert.equal(d.pts.length, pts.length);
  near(d.pts[5], pts[5], 1e-6);
  assert.equal(decodeClip(parts.slice(0, -1).join('')), null, 'eksik parça');
  assert.equal(decodeClip('bozuk'), null);
});

test('SPATIAL_FILTER grupları: dikdörtgen iki köşe, köşeler blok koordinatında, iki matris birim (satır öncelikli)', () => {
  const num = (v) => String(+(+v).toPrecision(15));
  const r = spatialFilterPairs({ pts: [0, 0, 10, 0, 10, 5, 0, 5] }, { handle: 'A1', owner: 'A0', num });
  assert.equal(r[0][1], 'SPATIAL_FILTER');
  assert.equal(r.find((p) => p[0] === 70)[1], '2');
  const m40 = r.filter((p) => p[0] === 40).map((p) => +p[1]);
  assert.equal(m40.length, 24);
  const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  assert.deepEqual(m40, [...id, ...id]);
  assert.equal(r.find((p) => p[0] === 71)[1], '1');
  assert.equal(spatialFilterPairs({ pts: [0, 0, 10, 0, 5, 8], on: false }, { handle: 'B', owner: 'C', num }).find((p) => p[0] === 71)[1], '0');
  const poly = spatialFilterPairs({ pts: [0, 0, 10, 0, 5, 8] }, { handle: 'B', owner: 'C', num });
  assert.equal(poly.find((p) => p[0] === 70)[1], '3');
});

test('belge: kırpılan INSERT ilkelleri ilkel süzgeciyle kırpılır, çerçeve eklenir; geri al çalışır', () => {
  registerPrimFilter((e, prims, doc) => (e?._xclip ? applyXclip(e, prims, doc.blocks, { frame: 1 }) : undefined));
  const doc = new CadDocument();
  doc.blocks.set('KUTU', { name: 'KUTU', basePoint: { x: 0, y: 0, z: 0 }, entities: [
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 100, y: 0 } },
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 10 }, endPoint: { x: 100, y: 10 } },
  ] });
  const [id] = doc.addEntities('ekle', [{ type: 'INSERT', layer: '0', name: 'KUTU', insertionPoint: { x: 1000, y: 0 }, xScale: 1, yScale: 1, rotation: 0 }]);
  near(doc.items.get(id).bbox[2], 1100);
  const c = makeClip(doc.items.get(id).e, doc.blocks.get('KUTU'), rectPts([1000, -1], [1050, 11]));
  doc.modifyIds('XCLIP', [id], (e) => { e._xclip = c; });
  const it = doc.items.get(id);
  near(it.bbox[2], 1050);
  assert.ok(it.prims.some((p) => p._xclipFrame));
  doc.undo();
  near(doc.items.get(id).bbox[2], 1100);
  doc.redo();
  near(doc.items.get(id).bbox[2], 1050);
});
