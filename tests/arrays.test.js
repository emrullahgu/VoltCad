import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { apply } from '../src/geometry.js';
import {
  rectParams, rectOffset, rectArrayCopies, assocRectArray, editAssocRect, nextArrayBlockName, isArrayInsert, arrayParamsOf,
  createRectArray, editRectArray, pathModel, pathPoint, reversePath, pathArrayItems, createPathArray, MAX_ARRAY_ENTITIES,
} from '../src/arrays.js';

const D = Math.PI / 180;
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b}`);
const nearP = (p, x, y, tol = 1e-9, msg = '') => { near(p[0] ?? p.x, x, tol, msg + ' x'); near(p[1] ?? p.y, y, tol, msg + ' y'); };
const line = (x0, y0, x1, y1, extra = {}) => ({ type: 'LINE', layer: 'E-AYD', colorIndex: 256, startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 }, ...extra });
const rectPl = (x, y, w, h) => ({ type: 'LWPOLYLINE', layer: 'E-AYD', colorIndex: 256, flag: 1, vertices: [{ x, y, bulge: 0 }, { x: x + w, y, bulge: 0 }, { x: x + w, y: y + h, bulge: 0 }, { x, y: y + h, bulge: 0 }] });
let seq = 0; const nid = () => 5e9 + ++seq;

// ---------------------------------------------------------------- dikdörtgen dizi
test('rectParams: doğrulama', () => {
  assert.ok(rectParams({ rows: 1, cols: 1, rowSpacing: 1, colSpacing: 1 }).error, '1×1 dizi reddedilir');
  assert.ok(rectParams({ rows: 2, cols: 1, rowSpacing: 0, colSpacing: 5 }).error, 'çok satırda satır aralığı 0 reddedilir');
  assert.ok(rectParams({ rows: 0, cols: 3, colSpacing: 1 }).error);
  const p = rectParams({ rows: '2', cols: 3.4, rowSpacing: -5, colSpacing: 10, angle: 0 });
  assert.deepEqual(p, { rows: 2, cols: 3, rowSpacing: -5, colSpacing: 10, angle: 0 });
  assert.equal(rectParams({ rows: 1, cols: 4, rowSpacing: 0, colSpacing: 2 }).cols, 4, 'tek satırda satır aralığı önemsiz');
});

test('rectOffset: R(açı)·(c·sütunAralığı, r·satırAralığı)', () => {
  const p = rectParams({ rows: 2, cols: 3, rowSpacing: 5, colSpacing: 10, angle: 0 });
  nearP(rectOffset(p, 1, 2), 20, 5);
  const q = { ...p, angle: 90 * D };
  nearP(rectOffset(q, 0, 1), 0, 10, 1e-12, 'sütun ekseni +Y');
  nearP(rectOffset(q, 1, 0), -5, 0, 1e-12, 'satır ekseni −X');
  const r30 = { ...p, angle: 30 * D };
  // (10·cos30, 10·sin30) = (8,660254…, 5)
  nearP(rectOffset(r30, 0, 1), 10 * Math.sqrt(3) / 2, 5, 1e-12);
  nearP(rectOffset(r30, 1, 0), -2.5, 5 * Math.sqrt(3) / 2, 1e-12);
});

test('ilişkisiz dikdörtgen dizi: 2×3 → 5 kopya, konumlar', () => {
  const p = rectParams({ rows: 2, cols: 3, rowSpacing: 5, colSpacing: 10 });
  const out = rectArrayCopies([line(0, 0, 2, 0)], p);
  assert.equal(out.length, 5);
  const starts = out.map((e) => [e.startPoint.x, e.startPoint.y]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  assert.deepEqual(starts, [[10, 0], [20, 0], [0, 5], [10, 5], [20, 5]]);
  assert.ok(out.every((e) => !('handle' in e)));
});

/** ilkel listesini karşılaştırılabilir imzalara çevir (çoklu küme) */
function sig(prims) {
  const f6 = (v) => (Math.abs(v) < 5e-7 ? 0 : v).toFixed(6);
  return prims.map((p) => (p.t === 'pl' ? 'pl:' + p.pts.map(f6).join(',') : p.t === 'text' ? `tx:${p.x.toFixed(6)},${p.y.toFixed(6)},${(((p.rot % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).toFixed(6)},${p.h.toFixed(6)}` : p.t)).sort();
}

test('ilişkili dizi (tek INSERT) ilişkisiz kopyalarla aynı geometriyi verir — 30° dizi açısı', () => {
  const src = [line(0, 0, 4, 0), rectPl(1, 1, 3, 2), { type: 'TEXT', layer: 'E-AYD', colorIndex: 256, text: 'A1', startPoint: { x: 0, y: -1, z: 0 }, textHeight: 1, rotation: 0 }];
  const p = rectParams({ rows: 3, cols: 4, rowSpacing: 6, colSpacing: 8, angle: 30 * D });
  // ilişkisiz
  const d1 = new CadDocument();
  const ids1 = d1.addEntities('kaynak', src);
  createRectArray(d1, ids1, p, { assoc: false, newId: nid });
  assert.equal(d1.items.size, 3 * 4 * 3);
  // ilişkili
  const d2 = new CadDocument();
  const ids2 = d2.addEntities('kaynak', src);
  const bb = ids2.map((id) => d2.items.get(id).bbox).reduce((u, x) => [Math.min(u[0], x[0]), Math.min(u[1], x[1])], [Infinity, Infinity]);
  const r = createRectArray(d2, ids2, p, { assoc: true, newId: nid });
  assert.equal(r.name, 'VC_ARRAY_1');
  assert.equal(d2.items.size, 1, 'kaynaklar bloğa alınır, tek INSERT kalır');
  const ins = d2.items.get(r.insertId).e;
  assert.equal(ins.type, 'INSERT');
  assert.equal(ins.rowCount, 3); assert.equal(ins.columnCount, 4);
  assert.equal(ins.rowSpacing, 6); assert.equal(ins.columnSpacing, 8);
  near(ins.rotation, 30 * D);
  nearP(ins.insertionPoint, bb[0], bb[1], 1e-12, 'baz = seçim sınır kutusunun sol alt köşesi');
  assert.equal(ins.layer, 'E-AYD', 'ortak katman');
  assert.ok(isArrayInsert(ins));
  assert.deepEqual(arrayParamsOf(ins), { rows: 3, cols: 4, rowSpacing: 6, colSpacing: 8, angle: 30 * D });
  const all1 = [...d1.items.values()].flatMap((it) => it.prims);
  const all2 = d2.items.get(r.insertId).prims;
  assert.equal(all2.length, all1.length);
  assert.deepEqual(sig(all2), sig(all1));
});

test('ilişkili dizi: geri al / yinele blok tanımını da geri alır', () => {
  const d = new CadDocument();
  const ids = d.addEntities('kaynak', [line(0, 0, 1, 0), line(0, 0, 0, 1)]);
  const r = createRectArray(d, ids, rectParams({ rows: 2, cols: 2, rowSpacing: 3, colSpacing: 3 }), { assoc: true, newId: nid });
  assert.ok(d.blocks.has(r.name));
  const n = d.items.get(r.insertId).prims.length;
  assert.equal(n, 8);
  d.undo();
  assert.equal(d.items.size, 2); assert.ok(d.items.has(ids[0]) && d.items.has(ids[1]));
  assert.ok(!d.blocks.has(r.name), 'geri alınca VC_ARRAY bloğu kalkar');
  d.redo();
  assert.equal(d.items.size, 1);
  assert.ok(d.blocks.has(r.name));
  assert.equal(d.items.get(r.insertId).prims.length, n, 'yinelemede ilkel yeniden üretilir');
  assert.equal(nextArrayBlockName(d.blocks), 'VC_ARRAY_2');
});

test('ARRAYEDIT: sayı/aralık değişimi + açı değişiminde öğe yönü korunur, geri alınabilir', () => {
  const d = new CadDocument();
  const ids = d.addEntities('kaynak', [line(0, 0, 4, 0), line(0, 0, 0, 2)]);
  const r = createRectArray(d, ids, rectParams({ rows: 2, cols: 2, rowSpacing: 5, colSpacing: 10 }), { assoc: true, newId: nid });
  const id = r.insertId, blk0 = d.blocks.get(r.name);
  // yalnız sayı/aralık: blok değişmez
  let e = editRectArray(d, id, rectParams({ rows: 3, cols: 4, rowSpacing: 6, colSpacing: 12, angle: 0 }));
  assert.ok(e.ok); assert.equal(d.blocks.get(r.name), blk0);
  let ins = d.items.get(id).e;
  assert.equal(ins.rowCount, 3); assert.equal(ins.columnCount, 4); assert.equal(ins.rowSpacing, 6); assert.equal(ins.columnSpacing, 12);
  assert.equal(d.items.get(id).prims.length, 3 * 4 * 2);
  // açı 90°: (0,0) öğesinin çizgileri aynı kalır; (0,1) öğesi +Y yönünde 12 birim
  e = editRectArray(d, id, rectParams({ rows: 3, cols: 4, rowSpacing: 6, colSpacing: 12, angle: 90 * D }));
  assert.ok(e.ok); assert.equal(e.name, r.name, 'başka başvuru yok: blok yerinde güncellenir');
  ins = d.items.get(id).e;
  near(ins.rotation, 90 * D);
  const segs = d.items.get(id).prims.map((p) => p.pts.map((v) => +v.toFixed(9)));
  const has = (a) => segs.some((s) => s.length === 4 && s.every((v, i) => Math.abs(v - a[i]) < 1e-9));
  assert.ok(has([0, 0, 4, 0]) && has([0, 0, 0, 2]), 'öğe (0,0) yönünü korur');
  assert.ok(has([0, 12, 4, 12]), 'sütun ekseni 90° döndü: öğe (0,1) +Y yönünde');
  assert.ok(has([-6, 0, -2, 0]), 'satır ekseni −X yönünde: öğe (1,0)');
  // geri al → açı 0, blok eski içerik
  d.undo();
  ins = d.items.get(id).e;
  assert.equal(ins.rotation, 0);
  assert.equal(d.blocks.get(r.name), blk0);
  const segs0 = d.items.get(id).prims.map((p) => p.pts.map((v) => +v.toFixed(9)).join(','));
  assert.ok(segs0.includes('0,6,4,6') && segs0.includes('12,0,16,0'), 'geri alınca eski ızgara');
  d.redo();
  near(d.items.get(id).e.rotation, 90 * D);
  assert.ok(d.items.get(id).prims.some((p) => p.pts.map((v) => +v.toFixed(9)).join(',') === '0,12,4,12'));
});

test('ARRAYEDIT: blok başka eklemede de kullanılıyorsa yeni VC_ARRAY bloğu oluşturulur', () => {
  const d = new CadDocument();
  const ids = d.addEntities('kaynak', [line(0, 0, 4, 0)]);
  const r = createRectArray(d, ids, rectParams({ rows: 1, cols: 3, rowSpacing: 0, colSpacing: 10 }), { assoc: true, newId: nid });
  const copy = structuredClone(d.items.get(r.insertId).e); copy.insertionPoint.y = 100;
  const [cid] = d.addEntities('kopya', [copy]);
  const before = d.items.get(cid).prims.map((p) => p.pts.join(','));
  const e = editRectArray(d, r.insertId, rectParams({ rows: 1, cols: 3, rowSpacing: 0, colSpacing: 10, angle: 45 * D }));
  assert.ok(e.ok && e.newBlock); assert.equal(e.name, 'VC_ARRAY_2');
  assert.equal(d.items.get(r.insertId).e.name, 'VC_ARRAY_2');
  assert.deepEqual(d.items.get(cid).prims.map((p) => p.pts.join(',')), before, 'diğer ekleme etkilenmez');
  d.undo();
  assert.ok(!d.blocks.has('VC_ARRAY_2')); assert.equal(d.items.get(r.insertId).e.name, 'VC_ARRAY_1');
});

test('editAssocRect: aynalı (yScale<0) eklemede ters açıyla döndürür; eşit olmayan ölçek reddedilir', () => {
  const { block, insert } = assocRectArray([line(0, 0, 4, 0)], rectParams({ rows: 1, cols: 2, colSpacing: 10 }), { name: 'VC_ARRAY_9', base: [0, 0] });
  const mir = { ...insert, yScale: -1 };
  const r = editAssocRect(mir, block, rectParams({ rows: 1, cols: 2, colSpacing: 10, angle: 90 * D }));
  const L = r.block.entities[0];
  // dünya: R(90°)·diag(1,−1)·b' = b → b' = diag(1,−1)·R(−90°)·b ; (4,0) → R(−90)(4,0)=(0,−4) → (0,4)
  nearP([L.endPoint.x, L.endPoint.y], 0, 4, 1e-12);
  assert.ok(editAssocRect({ ...insert, xScale: 2, yScale: 1 }, block, rectParams({ rows: 1, cols: 2, colSpacing: 10, angle: 0.5 })).error);
});

test('çok büyük dizi reddedilir', () => {
  const d = new CadDocument();
  const ids = d.addEntities('k', [line(0, 0, 1, 0)]);
  const r = createRectArray(d, ids, rectParams({ rows: 1000, cols: 1000, rowSpacing: 1, colSpacing: 1 }), { newId: nid });
  assert.ok(r.error && MAX_ARRAY_ENTITIES < 1e6);
  assert.equal(d.items.size, 1);
});

// ---------------------------------------------------------------- yol modeli ve yol dizisi
test('yol: doğru üzerinde eşit bölme (5 öğe) konum ve açılar', () => {
  const P = pathModel(line(0, 0, 100, 0));
  const L = pathArrayItems(P, { method: 'divide', count: 5 });
  assert.equal(L.count, 5); near(L.spacing, 25);
  assert.deepEqual(L.items.map((i) => +i.x.toFixed(9)), [0, 25, 50, 75, 100]);
  assert.ok(L.items.every((i) => Math.abs(i.y) < 1e-12 && Math.abs(i.angle) < 1e-12 && Math.abs(i.rot) < 1e-12));
});

test('yol: yay (r=10, 0→180°) 3 öğe — konum, teğet, hizalama dönüşü', () => {
  const P = pathModel({ type: 'ARC', center: { x: 0, y: 0, z: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI });
  near(P.length, 10 * Math.PI);
  const L = pathArrayItems(P, { method: 'divide', count: 3, align: true });
  nearP(L.items[0], 10, 0, 1e-12); nearP(L.items[1], 0, 10, 1e-12); nearP(L.items[2], -10, 0, 1e-12);
  near(L.items[0].angle, 90 * D, 1e-12); near(Math.abs(L.items[1].angle), 180 * D, 1e-12); near(L.items[2].angle, -90 * D, 1e-12);
  near(L.items[1].rot, 90 * D, 1e-12, 'ilk öğeye göre 90° döner');
  near(Math.cos(L.items[2].rot), -1, 1e-12, '180° döner');
  // yaya teğet kısa çizgi tepe noktasında yatay olur: (10,−1)-(10,1) → (1,10)-(−1,10)
  const d = new CadDocument();
  const ids = d.addEntities('k', [line(10, -1, 10, 1)]);
  const r = createPathArray(d, ids, L, { newId: nid });
  assert.equal(r.ids.length, 2); assert.equal(r.moved, false, 'ilk öğe yerinde');
  const top = d.items.get(r.ids[0]).e;
  nearP([top.startPoint.x, top.startPoint.y], 1, 10, 1e-12); nearP([top.endPoint.x, top.endPoint.y], -1, 10, 1e-12);
  d.undo(); assert.equal(d.items.size, 1);
});

test('yol: daire (kapalı) 4 öğe — başlangıç tekrarlanmaz', () => {
  const P = pathModel({ type: 'CIRCLE', center: { x: 5, y: 5, z: 0 }, radius: 10 });
  assert.ok(P.closed);
  const L = pathArrayItems(P, { method: 'divide', count: 4 });
  near(L.spacing, 2 * Math.PI * 10 / 4);
  [[15, 5], [5, 15], [-5, 5], [5, -5]].forEach(([x, y], k) => nearP(L.items[k], x, y, 1e-12, `öğe ${k}`));
});

test('yol: bulge yaylı polyline — analitik nokta ve teğet', () => {
  // (0,0)→(10,0) doğru, (10,0)→(10,10) bulge=1 (yarım daire, merkez (10,5), r=5, saat yönü tersi)
  const P = pathModel({ type: 'LWPOLYLINE', flag: 0, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 10, y: 0, bulge: 1 }, { x: 10, y: 10, bulge: 0 }] });
  near(P.length, 10 + 5 * Math.PI, 1e-12);
  const q = pathPoint(P, 10 + 5 * Math.PI / 2);
  nearP(q, 15, 5, 1e-12); near(q.angle, 90 * D, 1e-12);
  const end = pathPoint(P, P.length);
  nearP(end, 10, 10, 1e-12); near(Math.abs(end.angle), 180 * D, 1e-12);
  // ters yön
  const R = reversePath(P);
  nearP(pathPoint(R, 0), 10, 10, 1e-12); near(pathPoint(R, 0).angle, 0, 1e-12);
  nearP(pathPoint(R, 5 * Math.PI / 2), 15, 5, 1e-12); near(pathPoint(R, 5 * Math.PI / 2).angle, -90 * D, 1e-12);
});

test('yol: aralıkla yerleştirme (ölç) — sığan öğe sayısı ve üst sınır', () => {
  const P = pathModel(line(0, 0, 100, 0));
  let L = pathArrayItems(P, { method: 'measure', spacing: 30 });
  assert.equal(L.count, 4); assert.equal(L.fit, 4); assert.deepEqual(L.items.map((i) => i.x), [0, 30, 60, 90]);
  L = pathArrayItems(P, { method: 'measure', spacing: 25 });
  assert.equal(L.count, 5, '100/25 → uçta da öğe');
  L = pathArrayItems(P, { method: 'measure', spacing: 30, count: 10 });
  assert.equal(L.count, 4); assert.equal(L.clipped, true);
  L = pathArrayItems(P, { method: 'measure', spacing: 30, count: 2 });
  assert.equal(L.count, 2);
  const C = pathModel({ type: 'CIRCLE', center: { x: 0, y: 0, z: 0 }, radius: 10 });
  L = pathArrayItems(C, { method: 'measure', spacing: 20 });
  assert.equal(L.count, 4, '62,83/20 → 0, 20, 40, 60');
  assert.equal(pathArrayItems(P, { method: 'measure', spacing: 0 }), null);
});

test('yol: baz noktası ve teğet yönü (ref açı) — kaynaklar ilk öğe konumuna alınır', () => {
  const P = pathModel(line(0, 0, 0, 100)); // düşey yol, teğet 90°
  const d = new CadDocument();
  const ids = d.addEntities('k', [line(49, 49, 51, 49)]); // yatay kısa çizgi, yoldan uzakta
  const L = pathArrayItems(P, { method: 'divide', count: 3, align: true, base: [50, 49], refAngle: 0 });
  near(L.items[1].rot, 90 * D, 1e-12, 'kaynağın +X doğrultusu yol teğetine hizalanır');
  const r = createPathArray(d, ids, L, { newId: nid });
  assert.equal(r.moved, true);
  const e0 = d.items.get(ids[0]).e;
  nearP([e0.startPoint.x, e0.startPoint.y], 0, -1, 1e-12); nearP([e0.endPoint.x, e0.endPoint.y], 0, 1, 1e-12);
  const e2 = d.items.get(r.ids[1]).e;
  nearP([e2.startPoint.x, e2.startPoint.y], 0, 99, 1e-12); nearP([e2.endPoint.x, e2.endPoint.y], 0, 101, 1e-12);
  d.undo();
  assert.equal(d.items.size, 1); near(d.items.get(ids[0]).e.startPoint.x, 49);
  // hizalama kapalı: yalnız öteleme
  const N = pathArrayItems(P, { method: 'divide', count: 3, align: false, base: [50, 49] });
  assert.ok(N.items.every((i) => i.rot === 0));
  nearP(apply(N.items[2].m, 51, 49), 1, 100, 1e-12);
});

test('yol: elips (tam) 4 eşit yay parçası ve çevre; spline', () => {
  const P = pathModel({ type: 'ELLIPSE', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 20, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI });
  assert.ok(P.closed);
  // Ramanujan yaklaşımı: π[3(a+b) − √((3a+b)(a+3b))], a=20, b=10 → 96,8845
  const ram = Math.PI * (3 * 30 - Math.sqrt(70 * 50));
  near(P.length, ram, 2e-3);
  const L = pathArrayItems(P, { method: 'divide', count: 4 });
  [[20, 0], [0, 10], [-20, 0], [0, -10]].forEach(([x, y], k) => nearP(L.items[k], x, y, 5e-3, `elips öğe ${k}`));
  near(Math.abs(L.items[1].angle), 180 * D, 1e-2);
  const S = pathModel({ type: 'SPLINE', flag: 0, fitPoints: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }] });
  near(S.length, 100, 1e-9);
  nearP(pathPoint(S, 50), 50, 0, 1e-9);
});

test('.vcad (toNative/loadNative): ilişkili dizi bloğu ve INSERT alanları korunur', () => {
  const d = new CadDocument();
  const ids = d.addEntities('k', [line(0, 0, 4, 0), rectPl(0, 0, 4, 2)]);
  const r = createRectArray(d, ids, rectParams({ rows: 2, cols: 5, rowSpacing: 3, colSpacing: 6, angle: 20 * D }), { assoc: true, newId: nid });
  const o = JSON.parse(JSON.stringify(d.toNative()));
  const d2 = new CadDocument(); d2.loadNative(o, 'x.vcad');
  const it = [...d2.items.values()].find((x) => x.e.type === 'INSERT');
  assert.equal(it.e.name, r.name); assert.ok(d2.blocks.has(r.name));
  assert.deepEqual(arrayParamsOf(it.e), arrayParamsOf(d.items.get(r.insertId).e));
  assert.deepEqual(sig(it.prims), sig(d.items.get(r.insertId).prims));
});

test('AYNALA (MIRROR) ilişkili diziyi ilişkisiz kopyalarla aynı sonuca götürür (satır aralığı işaret değiştirir)', async () => {
  const { mul, translate, rotate, scale } = await import('../src/geometry.js');
  const src = [line(0, 0, 4, 0), line(0, 0, 0, 2)];
  const p = rectParams({ rows: 3, cols: 2, rowSpacing: 5, colSpacing: 8, angle: 25 * D });
  // 30° eğik eksene göre ayna: R(30°)·diag(1,−1)·R(−30°), (3,1) noktasından geçen
  const m = mul(translate(3, 1), mul(rotate(30 * D), mul(scale(1, -1), mul(rotate(-30 * D), translate(-3, -1)))));
  const d1 = new CadDocument(); const i1 = d1.addEntities('k', src); createRectArray(d1, i1, p, { newId: nid });
  d1.transformIds('ayna', [...d1.items.keys()], m);
  const d2 = new CadDocument(); const i2 = d2.addEntities('k', src); const r = createRectArray(d2, i2, p, { assoc: true, newId: nid });
  d2.transformIds('ayna', [r.insertId], m);
  assert.equal(d2.items.get(r.insertId).e.rowSpacing, -5);
  assert.deepEqual(sig(d2.items.get(r.insertId).prims), sig([...d1.items.values()].flatMap((it) => it.prims)));
});

// ---------------------------------------------------------------- DXF (ezdxf) + LibreDWG geri okuma
let hasEzdxf = true;
try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { hasEzdxf = false; }
const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');

test('DXF 2004: ilişkili dizi → ezdxf 0 hata, satır/sütun/aralık/açı ve MINSERT konumları; LibreDWG ile yeniden yükleme', { skip: !hasEzdxf && 'ezdxf yok' }, () => {
  const d = new CadDocument();
  const ids = d.addEntities('k', [{ type: 'CIRCLE', layer: 'E-AYD', colorIndex: 256, center: { x: 10, y: 10, z: 0 }, radius: 2 }, line(8, 10, 12, 10, { colorIndex: 1 })]);
  const p = rectParams({ rows: 2, cols: 3, rowSpacing: 5, colSpacing: 10, angle: 30 * D });
  const r = createRectArray(d, ids, p, { assoc: true, newId: nid });
  // ayrıca ilişkisiz bir yol dizisi (ayrı kopyalar)
  const pid = d.addEntities('yol', [line(0, 50, 60, 50)]);
  const sid = d.addEntities('k2', [line(-1, 49, 1, 49)]);
  createPathArray(d, sid, pathArrayItems(pathModel(d.items.get(pid[0]).e), { method: 'divide', count: 4, base: [0, 49] }), { newId: nid });
  const txt = writeDxf2004(d);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vc-arrays-')), 'arrays.dxf');
  fs.writeFileSync(file, txt, 'latin1');
  const py = `import ezdxf,sys,json
from ezdxf import recover
doc, a = recover.readfile(sys.argv[1])
msp = doc.modelspace()
ins = [e for e in msp.query("INSERT") if e.dxf.name.startswith("VC_ARRAY")][0]
print(json.dumps({"errors": [str(x.message) for x in a.errors], "name": ins.dxf.name, "rows": ins.dxf.row_count, "cols": ins.dxf.column_count,
  "rs": ins.dxf.row_spacing, "cs": ins.dxf.column_spacing, "rot": ins.dxf.rotation, "ins": list(ins.dxf.insert)[:2],
  "pos": [list(v.dxf.insert)[:2] for v in ins.multi_insert()], "blk": len(doc.blocks.get(ins.dxf.name)), "lines": len(msp.query("LINE"))}))`;
  const a = JSON.parse(execFileSync('python3', ['-c', py, file]).toString());
  assert.deepEqual(a.errors, []);
  assert.equal(a.name, r.name);
  assert.equal(a.rows, 2); assert.equal(a.cols, 3); near(a.rs, 5); near(a.cs, 10); near(a.rot, 30, 1e-9);
  assert.equal(a.blk, 2);
  assert.equal(a.lines, 1 + 4, 'yol + 4 yol dizisi öğesi');
  // ezdxf'in MINSERT yorumu ile VoltCAD öğe kaymaları aynı
  const ip = d.items.get(r.insertId).e.insertionPoint;
  const ours = [];
  for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) { const o = rectOffset(p, i, j); ours.push([ip.x + o[0], ip.y + o[1]]); }
  const key = (q) => q.map((v) => v.toFixed(6)).join(',');
  assert.deepEqual(a.pos.map(key).sort(), ours.map(key).sort());
  // LibreDWG ile geri oku: satır/sütun alanları ve çizim aynı
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const li = db.entities.find((e) => e.type === 'INSERT' && e.name === r.name);
  assert.equal(li.columnCount, 3); assert.equal(li.rowCount, 2); near(li.columnSpacing, 10); near(li.rowSpacing, 5); near(li.rotation, 30 * D, 1e-9);
  const d2 = new CadDocument();
  d2.load({ header: db.header, layers: db.tables.LAYER.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities }, 'rt');
  const back = [...d2.items.values()].find((it) => it.e.type === 'INSERT' && it.e.name === r.name);
  assert.ok(isArrayInsert(back.e));
  const b1 = d.items.get(r.insertId).bbox, b2 = back.bbox;
  b1.forEach((v, i) => near(b2[i], v, 1e-6, 'sınır kutusu'));
  assert.equal(back.prims.length, d.items.get(r.insertId).prims.length);
});

// ---------------------------------------------------------------- bağımsız gözden geçirme (v2) eklemeleri
test('ilişkili dizi: tek sembol (açı = dizi açısı) doğrudan MINSERT olur — blok adı, öznitelikler, metraj/devre/fotometri sayımı korunur', async () => {
  const { ensureSymbolBlock, countBlocks } = await import('../src/symbols.js');
  const { ensureAttdefs, setAttr, collectCircuits } = await import('../src/electrical.js');
  const { luminairesFromInserts } = await import('../src/photometry.js');
  const { canDirectMinsert } = await import('../src/arrays.js');
  const mk = (rot) => {
    const d = new CadDocument();
    ensureSymbolBlock(d, 'VC_ARMATUR_PANEL'); ensureAttdefs(d, 'VC_ARMATUR_PANEL');
    const e = { type: 'INSERT', layer: 'E-AYDINLATMA', colorIndex: 256, name: 'VC_ARMATUR_PANEL', insertionPoint: { x: 1000, y: 1000, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: rot, columnCount: 1, rowCount: 1 };
    setAttr(d, e, 'PANO', 'TP1'); setAttr(d, e, 'DEVRE', 'L1'); setAttr(d, e, 'GUC', '40');
    const [id] = d.addEntities('sembol', [e]);
    return { d, id };
  };
  const p = rectParams({ rows: 3, cols: 4, rowSpacing: 2400, colSpacing: 2000, angle: 30 * D });
  // doğrudan: sembol açısı = dizi açısı
  const { d, id } = mk(30 * D);
  assert.ok(canDirectMinsert([d.items.get(id).e], p));
  const r = createRectArray(d, [id], p, { assoc: true, newId: nid });
  assert.equal(r.direct, true); assert.equal(r.insertId, id, 'aynı nesne MINSERT olur');
  assert.equal(r.name, 'VC_ARMATUR_PANEL');
  assert.ok(![...d.blocks.keys()].some((k) => /^VC_ARRAY_/.test(k)), 'VC_ARRAY bloğu oluşmaz');
  const ins = d.items.get(id).e;
  assert.equal(ins.rowCount, 3); assert.equal(ins.columnCount, 4); assert.equal(ins.attribs.length, 3);
  assert.deepEqual(countBlocks(d).map((x) => [x.name, x.count]), [['VC_ARMATUR_PANEL', 12]]);
  const c = [...collectCircuits(d).circuits.values()];
  assert.equal(c.length, 1); assert.equal(c[0].W, 12 * 40, 'GUC × öğe sayısı');
  // fotometri: armatür konumları ilişkisiz kopyaların ekleme noktalarıyla aynı
  const lums = luminairesFromInserts([ins]).map((l) => [l.x.toFixed(6), l.y.toFixed(6)]).sort().join(';');
  const exp = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) { const o = rectOffset(p, i, j); exp.push([(1000 + o[0]).toFixed(6), (1000 + o[1]).toFixed(6)]); }
  assert.equal(lums, exp.sort().join(';'));
  // geometri ilişkisiz diziyle aynı (öznitelik yazıları hariç: MINSERT özniteliği bir kez çizilir)
  const u = mk(30 * D);
  createRectArray(u.d, [u.id], p, { assoc: false, newId: nid });
  const noTxt = (ps) => sig(ps.filter((x) => x.t !== 'text'));
  assert.deepEqual(noTxt(d.items.get(id).prims), noTxt([...u.d.items.values()].flatMap((it) => it.prims)));
  d.undo();
  assert.equal(d.items.get(id).e.columnCount, 1, 'geri al: tek sembol');
  // açı farklı: VC_ARRAY bloğuna sarılır (sembol iç içe)
  const w = mk(90 * D);
  assert.ok(!canDirectMinsert([w.d.items.get(w.id).e], p));
  const rw = createRectArray(w.d, [w.id], p, { assoc: true, newId: nid });
  assert.ok(!rw.direct); assert.equal(rw.name, 'VC_ARRAY_1'); assert.ok(!w.d.items.has(w.id));
});

test('DXF 2004: öznitelikli doğrudan sembol MINSERT → ezdxf 0 hata, 70/71/44/45 + ATTRIB; LibreDWG geri okuma', { skip: !hasEzdxf && 'ezdxf yok' }, async () => {
  const { ensureSymbolBlock } = await import('../src/symbols.js');
  const { ensureAttdefs, setAttr, getAttr } = await import('../src/electrical.js');
  const d = new CadDocument();
  ensureSymbolBlock(d, 'VC_PRIZ_TOPRAKLI'); ensureAttdefs(d, 'VC_PRIZ_TOPRAKLI');
  const e = { type: 'INSERT', layer: 'E-PRIZ', colorIndex: 256, name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: 50, y: 20, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 };
  setAttr(d, e, 'PANO', 'TP2'); setAttr(d, e, 'DEVRE', 'P3'); setAttr(d, e, 'GUC', '300');
  const [id] = d.addEntities('priz', [e]);
  const r = createRectArray(d, [id], rectParams({ rows: 2, cols: 5, rowSpacing: 4, colSpacing: 3 }), { assoc: true, newId: nid });
  assert.ok(r.direct);
  const txt = writeDxf2004(d);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vc-arrays-')), 'minsert.dxf');
  fs.writeFileSync(file, txt, 'latin1');
  const py = `import sys,json
from ezdxf import recover
doc, a = recover.readfile(sys.argv[1])
i = doc.modelspace().query("INSERT")[0]
print(json.dumps({"errors": [str(x.message) for x in a.errors], "name": i.dxf.name, "rows": i.dxf.row_count, "cols": i.dxf.column_count, "rs": i.dxf.row_spacing, "cs": i.dxf.column_spacing,
  "att": sorted(x.dxf.tag + "=" + x.dxf.text for x in i.attribs), "n": len(list(i.multi_insert()))}))`;
  const a = JSON.parse(execFileSync('python3', ['-c', py, file]).toString());
  assert.deepEqual(a.errors, []);
  assert.equal(a.name, 'VC_PRIZ_TOPRAKLI'); assert.equal(a.rows, 2); assert.equal(a.cols, 5); near(a.rs, 4); near(a.cs, 3); assert.equal(a.n, 10);
  assert.deepEqual(a.att, ['DEVRE=P3', 'GUC=300', 'PANO=TP2']);
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const li = db.entities.find((x) => x.type === 'INSERT' && x.name === 'VC_PRIZ_TOPRAKLI');
  assert.equal(li.columnCount, 5); assert.equal(li.rowCount, 2); near(li.columnSpacing, 3); near(li.rowSpacing, 4);
  assert.equal(getAttr(li, 'DEVRE'), 'P3');
});

test('3B görünüm (collect3D): ilişkili dizi (MINSERT) tüm öğeleri, kalınlıkla birlikte, ilişkisiz diziyle aynı üretir', async () => {
  const { collect3D } = await import('../src/view3d.js');
  const src = [line(0, 0, 4, 0, { thickness: 3 }), rectPl(0, 1, 2, 2)];
  const p = rectParams({ rows: 2, cols: 3, rowSpacing: 6, colSpacing: 8, angle: 20 * D });
  const d1 = new CadDocument(); createRectArray(d1, d1.addEntities('k', src), p, { newId: nid });
  const d2 = new CadDocument(); const r = createRectArray(d2, d2.addEntities('k', src), p, { assoc: true, newId: nid });
  assert.ok(d2.items.get(r.insertId).e.rowCount === 2);
  const col = () => '#ffffff';
  const a = collect3D(d1, col), b = collect3D(d2, col);
  assert.equal(b.stats.faces, a.stats.faces, 'kalınlık yüzleri her öğede');
  assert.equal(b.stats.segs, a.stats.segs);
  const bb = (g) => { const v = [Infinity, Infinity, -Infinity, -Infinity]; for (const arr of [...g.lines.values(), ...g.faces.values()]) for (let i = 0; i < arr.length; i += 3) { v[0] = Math.min(v[0], arr[i]); v[1] = Math.min(v[1], arr[i + 1]); v[2] = Math.max(v[2], arr[i]); v[3] = Math.max(v[3], arr[i + 1]); } return v; };
  bb(b).forEach((v, i) => near(v, bb(a)[i], 1e-6, '3B sınır kutusu'));
});

test('ARRAYEDIT: açı değişmediyse (1e-9 rad içinde) blok kopyalanmaz; çok büyük düzenleme blok nesne sayısıyla reddedilir', () => {
  const d = new CadDocument();
  d.blocks.set('MOTOR', { name: 'MOTOR', basePoint: { x: 0, y: 0, z: 0 }, entities: Array.from({ length: 50 }, (_, i) => line(i, 0, i, 1)) });
  const rot = 0.123456789;
  const [id] = d.addEntities('minsert', [{ type: 'INSERT', layer: '0', colorIndex: 256, name: 'MOTOR', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: rot, columnCount: 2, rowCount: 2, columnSpacing: 100, rowSpacing: 50 }]);
  const e = editRectArray(d, id, rectParams({ rows: 3, cols: 2, rowSpacing: 50, colSpacing: 100, angle: rot + 4e-10 }));
  assert.ok(e.ok); assert.equal(e.name, 'MOTOR'); assert.equal(e.newBlock, false);
  assert.equal(d.items.get(id).e.rotation, rot, 'açı tam korunur');
  const big = editRectArray(d, id, rectParams({ rows: 50, cols: 50, rowSpacing: 50, colSpacing: 100, angle: rot }));
  assert.ok(big.error, '50×50 öğe × 50 blok nesnesi > sınır');
  assert.equal(d.items.get(id).e.rowCount, 3);
});

test('ARRAYEDIT: dinamik (görünürlük durumlu) blok dizisinde açı değişince durum süzmesi korunur', async () => {
  const { ensureDynamicSymbol } = await import('../src/symbols.js');
  const d = new CadDocument();
  const blk = ensureDynamicSymbol(d, 'VC_DIN_PRIZ');
  const [id] = d.addEntities('priz', [{ type: 'INSERT', layer: 'E-PRIZ', colorIndex: 256, name: 'VC_DIN_PRIZ', _state: 'Çift', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 3, rowCount: 1, columnSpacing: 2, rowSpacing: 0 }]);
  const n0 = d.items.get(id).prims.length;
  const nState = blk._vis.states.find((s) => s.name === 'Çift').idx.length;
  assert.ok(nState < blk.entities.length);
  const e = editRectArray(d, id, rectParams({ rows: 1, cols: 3, colSpacing: 2, angle: 90 * D }));
  assert.ok(e.ok && e.newBlock); assert.equal(e.renamed, 'VC_DIN_PRIZ');
  assert.ok(d.blocks.get(e.name)._vis, 'görünürlük durumları kopyalanır');
  assert.equal(d.items.get(id).prims.length, n0, 'yalnız etkin durumun nesneleri çizilir');
});
