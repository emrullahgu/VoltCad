import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import {
  triangulate, signedArea, selfIntersects, extrudeProfile, profileOf, isProfile, faceArea, faceEdges, make3dFace,
  getElevation, setElevation, getThickness, setThickness, applyCurrent3D, pickVertex, uniqueVertices, measure3, triArea3,
} from '../src/model3d.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { collect3D } from '../src/view3d.js';
import { Editor } from '../src/editor.js';
import { tess, I, translate } from '../src/geometry.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const triSum = (pts, tris) => tris.reduce((s, [a, b, c]) => s + signedArea([pts[a], pts[b], pts[c]]), 0);

test('üçgenleme: kare, L, CW giriş, yıldız, tarak — alan korunur, üçgenler CCW', () => {
  const sq = [[0, 0], [4, 0], [4, 3], [0, 3]];
  const t1 = triangulate(sq);
  assert.equal(t1.length, 2);
  near(triSum(sq, t1), 12); // 4 × 3

  const L = [[0, 0], [6, 0], [6, 2], [2, 2], [2, 5], [0, 5]]; // 6×2 + 2×3 = 18
  const tL = triangulate(L);
  assert.equal(tL.length, 4); // n − 2
  near(triSum(L, tL), 18);
  for (const [a, b, c] of tL) assert.ok(signedArea([L[a], L[b], L[c]]) > 0, 'üçgen CCW olmalı');

  const Lcw = [...L].reverse();
  const tLc = triangulate(Lcw);
  near(triSum(Lcw, tLc), 18);
  for (const [a, b, c] of tLc) assert.ok(signedArea([Lcw[a], Lcw[b], Lcw[c]]) > 0);

  // 5 kollu yıldız (R=5, r=2): alan = 10 · ½ · R · r · sin 36° = 50 · sin 36°
  const star = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 2 : 5, a = (Math.PI * 2 * i) / 10; return [r * Math.cos(a), r * Math.sin(a)]; });
  const ts = triangulate(star);
  assert.equal(ts.length, 8);
  near(triSum(star, ts), 50 * Math.sin(Math.PI / 5));

  // tarak: 10×5 dikdörtgenden iki 1×4 yarık → 50 − 8 = 42 (içbükey köşeler)
  const comb = [[0, 0], [10, 0], [10, 5], [9, 5], [9, 1], [8, 1], [8, 5], [7, 5], [7, 1], [6, 1], [6, 5], [0, 5]];
  near(triSum(comb, triangulate(comb)), 42);
  assert.equal(selfIntersects(comb), false);
  assert.equal(selfIntersects([[0, 0], [2, 2], [2, 0], [0, 2]]), true); // papyon

  // düzgün 64-gen (r=10): alan = n/2 · r² · sin(2π/n)
  const n = 64, poly = Array.from({ length: n }, (_, i) => [10 * Math.cos((2 * Math.PI * i) / n), 10 * Math.sin((2 * Math.PI * i) / n)]);
  const tp = triangulate(poly);
  assert.equal(tp.length, n - 2);
  near(triSum(poly, tp), (n / 2) * 100 * Math.sin((2 * Math.PI) / n));
  assert.deepStrictEqual(triangulate([[0, 0], [1, 1]]), []);
});

test('EXTRUDE ağı: 4×3 dikdörtgen, z=100, h=300 → 4 yan + 4 kapak yüzü; alanlar ve görünmez kenarlar', () => {
  const rect = { type: 'LWPOLYLINE', layer: 'DUVAR', colorIndex: 3, flag: 1, elevation: 100, vertices: [[0, 0], [4, 0], [4, 3], [0, 3]].map(([x, y]) => ({ x, y, bulge: 0 })) };
  assert.ok(isProfile(rect));
  const r = extrudeProfile(rect, 300, { mode: 'mesh', caps: true });
  assert.equal(r.modified, null);
  assert.equal(r.faces.length, 8);
  const sides = r.faces.filter((f) => f.corner1.z !== f.corner3.z), caps = r.faces.filter((f) => f.corner1.z === f.corner3.z);
  assert.equal(sides.length, 4); assert.equal(caps.length, 4);
  near(sides.reduce((s, f) => s + faceArea(f), 0), 14 * 300); // çevre × h
  near(caps.reduce((s, f) => s + faceArea(f), 0), 2 * 12);
  assert.deepStrictEqual([...new Set(caps.map((f) => f.corner1.z))].sort((a, b) => a - b), [100, 400]);
  for (const f of r.faces) { assert.equal(f.type, '3DFACE'); assert.equal(f.layer, 'DUVAR'); assert.equal(f.colorIndex, 3); }
  // yan yüz: 2. kenar (düşey) her zaman gizli; köşelerde 4. kenar görünür → bayrak 2
  assert.deepStrictEqual(sides.map((f) => f.flag), [2, 2, 2, 2]);
  // kapak üçgeni: köşegen gizli, dikdörtgen kenarları görünür → her üçgende 2 görünür kenar
  for (const f of caps) assert.equal(faceEdges(f).length, 2);
  // alt kapak normali −Z, üst kapak +Z
  const nz = (f) => (f.corner2.x - f.corner1.x) * (f.corner3.y - f.corner1.y) - (f.corner2.y - f.corner1.y) * (f.corner3.x - f.corner1.x);
  for (const f of caps) assert.ok(f.corner1.z === 100 ? nz(f) < 0 : nz(f) > 0);

  // negatif yükseklik: aşağı doğru
  const d = extrudeProfile(rect, -300, { mode: 'mesh', caps: false });
  assert.equal(d.faces.length, 4);
  assert.deepStrictEqual([Math.min(...d.faces.map((f) => f.corner1.z)), Math.max(...d.faces.map((f) => f.corner3.z))], [-200, 100]);
  // sıfır yükseklik ve açık polyline reddedilir
  assert.ok(extrudeProfile(rect, 0).warning);
  const open = { ...rect, flag: 0 };
  assert.equal(isProfile(open), false);
  assert.equal(extrudeProfile(open, 10).faces.length, 0);
});

test('EXTRUDE kalınlık: daire → thickness, kapaklı 16-gen alanı; yaylı polyline profili', () => {
  const c = { type: 'CIRCLE', layer: '0', colorIndex: 1, center: { x: 5, y: 5, z: 20 }, radius: 10, thickness: 0 };
  const r = extrudeProfile(c, 1500, { mode: 'thickness', caps: false });
  assert.equal(r.modified.thickness, 1500); assert.equal(c.thickness, 0, 'özgün nesne değişmemeli');
  assert.equal(r.faces.length, 0);
  const rc = extrudeProfile(c, 50, { mode: 'thickness', caps: true, segments: 16 });
  assert.equal(rc.faces.length, 2 * 14); // 16-gen → 14 üçgen × (alt + üst)
  near(rc.faces.reduce((s, f) => s + faceArea(f), 0), 2 * 8 * 100 * Math.sin((2 * Math.PI) / 16));
  assert.deepStrictEqual([...new Set(rc.faces.map((f) => f.corner1.z))].sort((a, b) => a - b), [20, 70]);
  // daire ağı: 16 yan yüz; çeyrek noktalarında 4 düşey çizgi (ISOLINES=4 benzeri)
  const m = extrudeProfile(c, 50, { mode: 'mesh', segments: 16 });
  assert.equal(m.faces.length, 16);
  assert.equal(m.faces.filter((f) => !(f.flag & 8)).length, 4);
  // yarım daire uçlu yuvarlak: 2 düz kenar (10) + 2 yarım yay (r=1): alan = 10·2 + π·1² ; çokgen örneklemesi alttan yaklaşır
  const slot = { type: 'LWPOLYLINE', flag: 1, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 10, y: 0, bulge: 1 }, { x: 10, y: 2, bulge: 0 }, { x: 0, y: 2, bulge: 1 }] };
  const pr = profileOf(slot);
  const A = Math.abs(signedArea(pr.pts));
  assert.ok(A < 20 + Math.PI && A > 20 + Math.PI - 0.01, String(A));
  assert.equal(pr.corners.size, 4);
  const sc = extrudeProfile(slot, 5, { mode: 'mesh', caps: true });
  near(sc.faces.filter((f) => f.corner1.z === f.corner3.z).reduce((s, f) => s + faceArea(f), 0), 2 * A, 1e-9);
});

test('yükseklik / kalınlık: get/set ve ELEV uygulaması', () => {
  const line = { type: 'LINE', startPoint: { x: 0, y: 0, z: 10 }, endPoint: { x: 5, y: 0, z: 30 } };
  assert.equal(getElevation(line), 10);
  setElevation(line, 100); // eğim korunur
  assert.deepStrictEqual([line.startPoint.z, line.endPoint.z], [100, 120]);
  const pl = { type: 'LWPOLYLINE', vertices: [] };
  assert.equal(getElevation(pl), 0); setElevation(pl, 250); assert.equal(pl.elevation, 250);
  const face = make3dFace([{ x: 0, y: 0, z: 5 }, { x: 1, y: 0, z: 7 }, { x: 1, y: 1, z: 9 }]);
  assert.equal(getElevation(face), 5); setElevation(face, 0);
  assert.deepStrictEqual([face.corner1.z, face.corner2.z, face.corner3.z, face.corner4.z], [0, 2, 4, 4]);
  assert.equal(getElevation({ type: 'HATCH' }), null);
  assert.equal(getThickness({ type: 'TEXT' }), null);
  assert.equal(setThickness({ type: 'MTEXT' }, 5), false);
  const ci = { type: 'CIRCLE', center: { x: 0, y: 0 } };
  assert.equal(getThickness(ci), 0); setThickness(ci, 12); assert.equal(ci.thickness, 12);

  const L2 = applyCurrent3D({ type: 'LINE', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }, { elevation: 100, thickness: 250 });
  assert.deepStrictEqual([L2.startPoint.z, L2.endPoint.z, L2.thickness], [100, 100, 250]);
  const T = applyCurrent3D({ type: 'TEXT', startPoint: { x: 1, y: 2 } }, { elevation: 100, thickness: 250 });
  assert.equal(T.startPoint.z, 100); assert.equal(T.thickness, undefined);
  const dim = { type: 'DIMENSION', textPoint: { x: 0, y: 0, z: 0 } };
  assert.deepStrictEqual(applyCurrent3D(structuredClone(dim), { elevation: 5, thickness: 5 }), dim);
  // dejenere yüz reddedilir
  assert.equal(make3dFace([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }]), null);
});

test('parsePoint: x,y,z ve @dx,dy,dz (2B giriş değişmez)', () => {
  const ed = Object.create(Editor.prototype);
  Object.assign(ed, { tool: null, ucs: null, cursor: [0, 0] });
  assert.deepStrictEqual(ed.parsePoint('10,20,30'), [10, 20, 30]);
  assert.deepStrictEqual(ed.parsePoint('-1.5,2,-3'), [-1.5, 2, -3]);
  assert.deepStrictEqual(ed.parsePoint('10,20'), [10, 20]);
  ed.tool = { base: () => [1, 2, 3] };
  assert.deepStrictEqual(ed.parsePoint('@1,1,1'), [2, 3, 4]);
  ed.tool = { base: () => [1, 2] };
  assert.deepStrictEqual(ed.parsePoint('@1,1,5'), [2, 3, 5]);
  ed.ucs = { o: [100, 0], a: Math.PI / 2 }; ed.tool = null; // UCS: XY döner, Z değişmez
  const p = ed.parsePoint('10,0,7');
  near(p[0], 100); near(p[1], 10); assert.equal(p[2], 7);
  // göreli 2B giriş 3B taban noktasının Z'sini korur (@dx,dy ≡ @dx,dy,0); 2B tabanda 2B kalır
  ed.ucs = null; ed.tool = { base: () => [1, 2, 3] };
  assert.deepStrictEqual(ed.parsePoint('@1,1'), [2, 3, 3]);
  const q = ed.parsePoint('@2<90'); near(q[0], 1); near(q[1], 4); assert.equal(q[2], 3);
  ed.tool = { base: () => [1, 2] };
  assert.deepStrictEqual(ed.parsePoint('@1,1'), [2, 3]);
});

test('OCS Z = −1 (aynalı) nesneler: WCS yükseklik/kalınlık, EXTRUDE yönü, 3B toplama ve dönüşüm', () => {
  const N = { x: 0, y: 0, z: -1 };
  // keyfi eksen algoritması: N = (0,0,−1) → WCS (x, y, z) = (−x, y, −z); kalınlık normal (−Z) yönünde
  const c = { type: 'CIRCLE', layer: '0', center: { x: 10, y: 0, z: 5 }, radius: 2, thickness: 100, extrusionDirection: N };
  assert.equal(getElevation(c), -5); assert.equal(getThickness(c), -100);
  const c2 = structuredClone(c); setElevation(c2, 20); setThickness(c2, 30);
  assert.deepStrictEqual([c2.center.z, c2.thickness], [-20, -30]); // saklanan OCS değerleri
  const pl = { type: 'LWPOLYLINE', flag: 1, elevation: 7, extrusionDirection: N, vertices: [[0, 0], [4, 0], [4, 3], [0, 3]].map(([x, y]) => ({ x, y, bulge: 0 })) };
  assert.equal(getElevation(pl), -7);
  const ln = { type: 'LINE', startPoint: { x: 0, y: 0, z: 4 }, endPoint: { x: 1, y: 0, z: 4 }, thickness: 9, extrusionDirection: N };
  assert.equal(getElevation(ln), 4); assert.equal(getThickness(ln), -9); // LINE noktaları WCS'de

  // EXTRUDE: h > 0 her zaman WCS +Z (yukarı)
  const t = extrudeProfile({ ...c, thickness: 0 }, 100, { mode: 'thickness', caps: true, segments: 16 });
  assert.equal(t.modified.thickness, -100); assert.equal(getThickness(t.modified), 100);
  assert.deepStrictEqual([...new Set(t.faces.map((f) => f.corner1.z))].sort((a, b) => a - b), [-5, 95]);
  for (const f of t.faces) assert.ok(f.corner1.x < -7.9 && f.corner1.x > -12.1); // WCS merkez x = −10
  const m = extrudeProfile(pl, 10, { mode: 'mesh' });
  assert.deepStrictEqual([Math.min(...m.faces.map((f) => f.corner1.z)), Math.max(...m.faces.map((f) => f.corner3.z))], [-7, 3]);
  assert.ok(m.faces.every((f) => f.corner1.x <= 0 && f.corner1.x >= -4));

  // 3B toplama: aynalı daire kalınlığı aşağı, aynalı yay açıları aynalanır, aynalı polyline x'i aynalanır
  const doc = new CadDocument();
  doc.addEntities('t', [c, { type: 'ARC', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2, extrusionDirection: N }, pl,
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 30 }, thickness: 5 }]);
  const d = collect3D(doc, () => '#fff');
  const all = (mp) => [...mp.values()].flat();
  const F = all(d.faces), Lw = all(d.lines), E = all(d.edges);
  const zsF = F.filter((_, i) => i % 3 === 2);
  // daire: z = −5 … −105; eğik çizgi: 0 … 35
  assert.equal(Math.min(...zsF), -105); assert.equal(Math.max(...zsF), 35);
  // yay (OCS 0…90°, r=10) WCS'de 90…180° çeyreği: x ≤ 0, y ≥ 0
  const arcX = [], arcY = []; for (let i = 0; i < Lw.length; i += 3) { arcX.push(Lw[i]); arcY.push(Lw[i + 1]); }
  assert.ok(Math.max(...arcX) <= 1e-9 && Math.min(...arcX) >= -10 - 1e-9 && Math.min(...arcY) >= -1e-9, `${Math.min(...arcX)} ${Math.max(...arcX)}`);
  // eğik kalınlıklı çizginin üst kenarı her uçta +5 (eski: iki uç en küçük Z'de)
  const ez = []; for (let i = 0; i < E.length; i += 3) ez.push(E[i + 2]);
  assert.ok(ez.includes(35) && ez.includes(5));
  // polyline (OCS x 0…4) WCS'de x −4…0, z = −7
  const plEdgeX = []; for (let i = 0; i < Lw.length; i += 3) if (Math.abs(Lw[i + 2] + 7) < 1e-9) plEdgeX.push(Lw[i]);
  assert.deepStrictEqual([Math.min(...plEdgeX), Math.max(...plEdgeX)], [-4, 0]);

  // OCS'si ters blok: x aynalanır (2B tess ile aynı), Z ve kalınlık işaret değiştirir
  const db = new CadDocument();
  db.blocks.set('B3', { name: 'B3', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 1, y: 0, z: 10 }, endPoint: { x: 2, y: 0, z: 10 }, thickness: 5 }] });
  db.addEntities('t', [{ type: 'INSERT', layer: '0', name: 'B3', insertionPoint: { x: 100, y: 0, z: 3 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, extrusionDirection: N }]);
  const dbF = all(collect3D(db, () => '#fff').faces);
  const bx = dbF.filter((_, i) => i % 3 === 0), bz = dbF.filter((_, i) => i % 3 === 2);
  assert.deepStrictEqual([Math.min(...bx), Math.max(...bx), Math.min(...bz), Math.max(...bz)], [-102, -101, -18, -13]);
  const p2 = []; tess(db.items.get(db.order[0]).e, { m: I, layer: null, color: null, blocks: db.blocks, depth: 0 }, p2);
  assert.deepStrictEqual([Math.min(p2[0].pts[0], p2[0].pts[2]), Math.max(p2[0].pts[0], p2[0].pts[2])], [-102, -101]); // 2B ile aynı x

  // nesne rengi (ACI) 3B'de korunur; ByLayer → katman rengi
  const dc = new CadDocument();
  dc.addEntities('t', [{ type: 'LINE', layer: '0', colorIndex: 1, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 }, thickness: 1 },
    { type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }]);
  const dcol = collect3D(dc, (p) => p.color || 'KATMAN');
  assert.deepStrictEqual([[...dcol.faces.keys()], [...dcol.lines.keys()]], [['#ff0000'], ['KATMAN']]);

  // dönüşüm (normalizeOcs): WCS konum, yükseklik ve kalınlık yönü korunur
  const moved = structuredClone(c); transformEntity(moved, translate(1, 0));
  assert.equal(moved.extrusionDirection.z, 1);
  assert.deepStrictEqual([moved.center.x, moved.center.z, moved.thickness], [-9, -5, -100]);
  assert.deepStrictEqual([getElevation(moved), getThickness(moved)], [-5, -100]);
});

test('3B toplama: kalınlık kenar/yüz, 3DFACE görünmez kenarlar, 2B tesselasyon', () => {
  const doc = new CadDocument();
  const f15 = make3dFace([{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, { x: 0, y: 1, z: 1 }], { layer: '0' }, 15);
  const f0 = make3dFace([{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, { x: 0, y: 1, z: 1 }], { layer: '0' }, 0);
  const f5 = make3dFace([{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, { x: 0, y: 1, z: 1 }], { layer: '0' }, 5); // 1. ve 3. kenar gizli
  doc.addEntities('t', [f15, f0, f5, { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 100 }, endPoint: { x: 10, y: 0, z: 100 }, thickness: 50 }, { type: 'LINE', layer: '0', startPoint: { x: 0, y: 5, z: 0 }, endPoint: { x: 10, y: 5, z: 0 } }]);
  const col = () => '#ffffff';
  const { lines, edges, faces, stats } = collect3D(doc, col);
  const n = (m) => [...m.values()].reduce((s, a) => s + a.length, 0);
  assert.equal(n(faces) / 9, 3 * 2 + 2); // üç dörtgen yüz + kalınlıklı çizginin yan yüzü
  assert.equal(n(lines) / 6, 1); // kalınlıksız çizgi: tel
  assert.equal(n(edges) / 6, 0 + 4 + 2 + (2 + 2)); // f15:0, f0:4, f5:2, kalınlık: alt+üst + 2 düşey
  assert.equal(stats.segs, 1 + 10);
  const zs = [...faces.values()].flatMap((a) => a.filter((_, i) => i % 3 === 2));
  assert.equal(Math.max(...zs), 150);
  // 2B: görünmez kenarlar çizilmez (f5: 2 kenar)
  const prims = []; tess(f5, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0 }, prims);
  assert.equal(prims.length, 2);
  const p0 = []; tess(f15, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0 }, p0);
  assert.equal(p0.length, 0);
});

test('3B ölçüm: köşe yakalama (derinlik önceliği, kesit filtresi) ve mesafe', () => {
  const verts = uniqueVertices([[0, 0, 0.5, 0, 0, -0.5, 0, 0, 0.5, 0.5, 0.5, 0]], 1e-9);
  assert.equal(verts.length / 3, 3); // tekrar eden köşe birleşti
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; // birim matris: NDC = (x, y, z)
  const p = pickVertex(verts, m, 200, 200, 103, 100, 12);
  assert.equal(p.z, -0.5); // aynı ekran noktasında kameraya yakın olan (NDC z küçük)
  near(p.sx, 100); near(p.sy, 100);
  assert.equal(pickVertex(verts, m, 200, 200, 103, 100, 12, 0).z, -0.5);
  assert.equal(pickVertex(verts, m, 200, 200, 103, 100, 12, -1), null); // tümü kesit düzleminin üstünde
  const q = pickVertex(verts, m, 200, 200, 150, 50, 12);
  assert.deepStrictEqual([q.x, q.y, q.z], [0.5, 0.5, 0]);
  assert.equal(pickVertex(verts, m, 200, 200, 180, 180, 12), null);
  const r = measure3({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 12 });
  assert.deepStrictEqual([r.d, r.dxy, r.dz], [13, 5, 12]); // 3-4-5 ve 5-12-13 üçlüleri
  near(triArea3({ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 0 }, { x: 0, y: 0, z: 4 }), 6);
});

let hasEzdxf = true;
try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { hasEzdxf = false; }

test('DXF 2004 ve R12: LINE/CIRCLE/ARC/(LW)POLYLINE kalınlık (39), yükseklik ve 3DFACE bayrakları — ezdxf denetimi', { skip: !hasEzdxf && 'ezdxf yok' }, async () => {
  const doc = new CadDocument();
  const rect = { type: 'LWPOLYLINE', layer: 'DUVAR', colorIndex: 256, flag: 1, elevation: 100, thickness: 3000, constantWidth: 0, vertices: [[0, 0], [4000, 0], [4000, 3000], [0, 3000]].map(([x, y]) => ({ x, y, bulge: 0 })) };
  const caps = extrudeProfile({ ...rect, thickness: 0 }, 3000, { mode: 'thickness', caps: true }).faces;
  const mesh = extrudeProfile({ type: 'CIRCLE', layer: 'KOLON', colorIndex: 1, center: { x: 6000, y: 0, z: 0 }, radius: 300 }, 2800, { mode: 'mesh', caps: true, segments: 32 }).faces;
  doc.addEntities('t', [
    { type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0, z: 100 }, endPoint: { x: 1000, y: 0, z: 100 }, thickness: 250 },
    { type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x: 0, y: 0, z: 50 }, radius: 400, thickness: 1500, extrusionDirection: { x: 0, y: 0, z: 1 } },
    { type: 'ARC', layer: '0', colorIndex: 256, center: { x: 0, y: 0, z: 0 }, radius: 200, startAngle: 0, endAngle: Math.PI / 2, thickness: -20, extrusionDirection: { x: 0, y: 0, z: 1 } },
    rect, ...caps, ...mesh,
  ]);
  const txt = writeDxf2004(doc);
  const file = path.join(os.tmpdir(), `voltcad-model3d-${process.pid}.dxf`);
  const py = `import ezdxf,sys,json
from ezdxf import recover
doc, aud = recover.readfile(sys.argv[1])
msp = doc.modelspace()
th = lambda t: [e.dxf.thickness for e in msp.query(t)]
faces = list(msp.query("3DFACE"))
pl = list(msp.query("LWPOLYLINE POLYLINE"))
print(json.dumps({"ver": doc.dxfversion, "errors": [str(x.message) for x in aud.errors], "fixes": len(aud.fixes), "line": th("LINE"), "circle": th("CIRCLE"), "arc": th("ARC"),
  "circleZ": [e.dxf.center.z for e in msp.query("CIRCLE")], "lw": [e.dxf.thickness for e in pl],
  "lwElev": [e.dxf.elevation if e.dxftype() == "LWPOLYLINE" else e.dxf.elevation.z for e in pl], "lineZ": [e.dxf.start.z for e in msp.query("LINE")],
  "nFace": len(faces), "inv": sorted(set(e.dxf.invisible_edges for e in faces)), "zmax": max(max(v.z for v in e.wcs_vertices()) for e in faces)}))`;
  // kendi yazıcılarımız: DXF 2004 (varsayılan) ve R12 (AC1009; 2004 yazılamazsa yedek)
  for (const [ver, out] of [['AC1018', txt], ['AC1009', writeDxf(doc)]]) {
    fs.writeFileSync(file, out);
    const a = JSON.parse(execFileSync('python3', ['-c', py, file]).toString());
    console.log('ezdxf:', JSON.stringify(a));
    assert.equal(a.ver, ver);
    assert.deepStrictEqual(a.errors, []); assert.equal(a.fixes, 0);
    assert.deepStrictEqual(a.line, [250]); assert.deepStrictEqual(a.lineZ, [100]);
    assert.deepStrictEqual(a.circle, [1500]); assert.deepStrictEqual(a.circleZ, [50]);
    assert.deepStrictEqual(a.arc, [-20]);
    assert.deepStrictEqual(a.lw, [3000]); assert.deepStrictEqual(a.lwElev, [100]);
    assert.equal(a.nFace, caps.length + mesh.length);
    assert.equal(a.zmax, 3100);
    assert.ok(a.inv.includes(2) && a.inv.some((v) => v & 8), JSON.stringify(a.inv));
  }

  // libredwg ile geri okuma: LWPOLYLINE kalınlığı/yüksekliği ve 3DFACE görünmez kenar bayrakları korunur
  const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const lw = db.entities.find((e) => e.type === 'LWPOLYLINE');
  assert.equal(lw.thickness, 3000); assert.equal(lw.elevation, 100);
  const fl = db.entities.filter((e) => e.type === '3DFACE').map((e) => e.flag);
  assert.equal(fl.length, caps.length + mesh.length);
  assert.deepStrictEqual(fl, [...caps, ...mesh].map((f) => f.flag || 0));
  fs.rmSync(file, { force: true });
});
