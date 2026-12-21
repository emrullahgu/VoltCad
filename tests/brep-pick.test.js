// brep-pick (Dalga 4C): topoloji haritası (yüz/kenar/köşe ↔ üçgen), ışınla yüz, ekran mesafesiyle kenar/köşe seçimi,
// teğet zinciri, yeniden üçgenleme / BRep gidiş-dönüşü sonrası kalıcı eşleme. Gerçek OCCT sınamaları ikili bulunursa
// çalışır (node_modules/occt-wasm ya da VOLTCAD_OCCT_WASM=<yol>). Belge: docs/features/brep-pick.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { box, makeMesh } from '../src/kernel3d/mesh.js';
import { makeSolidEntity } from '../src/kernel3d/api.js';
import {
  topomapFromMesh, buildFromOcctData, extractTopology, remapTopology, remapSelection, faceTriangles, faceSoup, topoStats,
  polylineLength, polylineMid, polylineTangents,
} from '../src/brep/topomap.js';
import {
  project, invert4, screenRay, rayFace, pickEdge, pickVertex, pickTopo, tangentChain, smoothFaceChain, describe, createSelection, selKey,
} from '../src/brep/pick.js';
import { solidFromShape, loadShape } from '../src/brep/entity.js';
import { createBrepRuntime } from '../src/brep/runtime.js';
import { memoryStore } from '../src/brep/store.js';
import { OCCT_CACHE_KEY, OCCT_WASM, OCCT_GLUE_DIR, OCCT_VERSION } from '../src/brep/manifest.js';
import { registry } from '../src/ext-api.js';
import { topoItemsFor, brepPickState, describeText } from '../src/ext/brep-pick.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b} (±${tol})`);

// ------------------------------------------------------------------ kamera matrisleri (three.js ile aynı düzen)
function lookAt(eye, target, up) {
  const z = norm([eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]]);
  let x = norm(cross(up, z));
  if (!(Math.hypot(...x) > 0)) x = [1, 0, 0];
  const y = cross(z, x);
  // görünüm = dünya → kamera (sütun öncelikli)
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
}
function ortho(l, r, t, b, n, f) {
  return [2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, -2 / (f - n), 0, -(r + l) / (r - l), -(t + b) / (t - b), -(f + n) / (f - n), 1];
}
function persp(fovDeg, aspect, n, f) {
  const k = 1 / Math.tan((fovDeg * Math.PI) / 360);
  return [k / aspect, 0, 0, 0, 0, k, 0, 0, 0, 0, -(f + n) / (f - n), -1, 0, 0, (-2 * f * n) / (f - n), 0];
}
function mul4(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = Math.hypot(...a); return l ? a.map((v) => v / l) : a; };
/** Üstten dik görünüş: x ∈ [x0, x1] → 0 … W piksel */
const topView = (x0, x1, y0, y1, W = 400, H = 400) => ({ M: mul4(ortho(x0, x1, y1, y0, 0.1, 1000), lookAt([0, 0, 500], [0, 0, 0], [0, 1, 0])), W, H });
const isoView = (target, dist = 100, W = 600, H = 600) => {
  const eye = [target[0] - dist * 0.6, target[1] - dist * 0.7, target[2] + dist * 0.5];
  return { M: mul4(persp(45, W / H, 0.1, 10000), lookAt(eye, target, [0, 0, 1])), W, H, eye };
};

const boxMap = () => topomapFromMesh(box(0, 0, 0, 10, 20, 30));
const faceWithNormal = (map, n) => map.faces.findIndex((f) => f.normal && dot(f.normal, n) > 0.999);
const edgeAt = (map, mid, tol = 1e-6) => map.edges.findIndex((e) => Math.hypot(e.mid[0] - mid[0], e.mid[1] - mid[1], e.mid[2] - mid[2]) <= tol);

// ------------------------------------------------------------------ ağ kaynağı

test('ağ topolojisi: kutu 6 düzlem yüz, 12 doğru kenar, 8 köşe; alanlar, uzunluklar, kenar-yüz bağları', () => {
  const m = boxMap();
  assert.equal(m.source, 'mesh');
  assert.deepEqual(topoStats(m), { source: 'mesh', faces: 6, edges: 12, seams: 0, verts: 8, tris: 12 });
  for (const f of m.faces) { assert.equal(f.kind, 'plane'); assert.ok(f.normal); }
  const areas = m.faces.map((f) => f.area).sort((a, b) => a - b);
  assert.deepEqual(areas.map((a) => Math.round(a)), [200, 200, 300, 300, 600, 600]);
  assert.deepEqual(m.edges.map((e) => Math.round(e.length)).sort((a, b) => a - b), [10, 10, 10, 10, 20, 20, 20, 20, 30, 30, 30, 30]);
  for (const e of m.edges) {
    assert.equal(e.kind, 'line'); assert.equal(e.faces.length, 2); assert.ok(e.v[0] >= 0 && e.v[1] >= 0 && e.v[0] !== e.v[1]);
    near(dot(e.t0, e.t1), 1, 1e-12, 'doğru kenarda baş ve son teğet aynı');
  }
  for (const v of m.verts) assert.equal(v.edges.length, 3);
  // her yüz 2 üçgen, çorba 18 sayı
  for (let f = 0; f < 6; f++) { assert.equal(faceTriangles(m, f).length, 2); assert.equal(faceSoup(m, f).length, 18); }
});

test('ağ topolojisi: silindir yüzeyi tek yüz, kapak çemberleri köşesiz kapalı kenar; eşik açısı yüzleri ayırır', () => {
  // 32 bölümlü silindir ağı
  const n = 32, r = 5, h = 10, pos = [], tri = [];
  for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n; pos.push(r * Math.cos(a), r * Math.sin(a), 0, r * Math.cos(a), r * Math.sin(a), h); }
  pos.push(0, 0, 0, 0, 0, h);
  const c0 = 2 * n, c1 = 2 * n + 1;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = 2 * i, b = 2 * i + 1, c = 2 * j, d = 2 * j + 1;
    tri.push(a, c, d, a, d, b, c0, c, a, c1, b, d);
  }
  const m = topomapFromMesh(makeMesh(new Float64Array(pos), new Uint32Array(tri)));
  assert.equal(m.faces.length, 3);
  const side = m.faces.find((f) => f.kind === 'mesh');
  assert.ok(side && side.normal === null);
  near(side.area, 2 * n * r * Math.sin(Math.PI / n) * h, 1e-9, 'yan yüz alanı (çokgen)');
  assert.equal(m.edges.length, 2);
  for (const e of m.edges) { assert.ok(e.closed); assert.deepEqual(e.v, [-1, -1]); near(e.length, 2 * n * r * Math.sin(Math.PI / n), 1e-9); }
  assert.equal(m.verts.length, 0);
  // eşik 3°: 11,25° kıvrımlı yan yüz 32 parçaya ayrılır
  assert.equal(topomapFromMesh(makeMesh(new Float64Array(pos), new Uint32Array(tri)), { featureAngle: 3 }).faces.length, 2 + n);
});

test('çoklu çizgi yardımcıları: uzunluk, yay ortası, uç teğetleri', () => {
  const pts = new Float64Array([0, 0, 0, 3, 0, 0, 3, 4, 0]);
  assert.equal(polylineLength(pts), 7);
  assert.deepEqual(polylineMid(pts), [3, 0.5, 0]);
  const { t0, t1 } = polylineTangents(pts);
  assert.deepEqual(t0, [1, 0, 0]); assert.deepEqual(t1, [0, 1, 0]);
  assert.equal(polylineMid(new Float64Array(0)), null);
});

// ------------------------------------------------------------------ yüz seçimi (ışın)

test('kutu ağında ışın doğru yüz indeksine çarpar (6 yön, ekran ışını, kesit süzgeci)', () => {
  const m = boxMap();
  const cases = [
    [[5, 10, 100], [0, 0, -1], [0, 0, 1], 30], [[5, 10, -100], [0, 0, 1], [0, 0, -1], 0],
    [[50, 10, 15], [-1, 0, 0], [1, 0, 0], 10], [[-50, 10, 15], [1, 0, 0], [-1, 0, 0], 0],
    [[5, 80, 15], [0, -1, 0], [0, 1, 0], 20], [[5, -80, 15], [0, 1, 0], [0, -1, 0], 0],
  ];
  for (const [o, d, n, plane] of cases) {
    const h = rayFace(m, o, d);
    assert.ok(h, `çarpma ${o}`);
    assert.equal(h.face, faceWithNormal(m, n), `yüz ${n}`);
    const axis = n.findIndex((x) => x !== 0);
    near(h.point[axis], plane, 1e-9);
  }
  assert.equal(rayFace(m, [50, 50, 50], [1, 0, 0]), null, 'ıska');
  // ekran ışını: üstten dik görünüşte kutunun ortası → üst yüz
  const view = topView(-5, 15, -5, 25);
  const sc = project(view, [5, 10, 30]);
  const hit = pickTopo([{ key: 'k', map: m }], view, sc.x, sc.y, { filter: 'face' });
  assert.deepEqual([hit.kind, hit.index], ['face', faceWithNormal(m, [0, 0, 1])]);
  // kesit: z > 15 gizli → ışın üst yüzü atlar, alt yüze çarpar
  const keep = (p) => p[2] <= 15 + 1e-9;
  assert.equal(rayFace(m, [5, 10, 100], [0, 0, -1], { keep }).face, faceWithNormal(m, [0, 0, -1]));
  // ekran ışını perspektifte de doğru: göz → hedef doğrultusu
  const iv = isoView([5, 10, 15]);
  const r = screenRay(iv, iv.W / 2, iv.H / 2);
  const dir = norm(r.d), want = norm([5 - iv.eye[0], 10 - iv.eye[1], 15 - iv.eye[2]]);
  near(dot(dir, want), 1, 1e-9, 'merkez ışını hedefe');
  assert.equal(invert4(new Array(16).fill(0)), null);
});

// ------------------------------------------------------------------ kenar / köşe seçimi (ekran mesafesi)

test('kenar seçimi ekran mesafesine göre: en yakın kenar, tolerans dışı yok, dik görünüşte öndeki, gizli kenar seçilmez', () => {
  const m = boxMap();
  const view = topView(-5, 15, -5, 25); // 20 birim → 400 px: 1 birim = 20 px
  const items = [{ key: 'k', map: m }];
  // x = 10 üst kenarı (z = 30) ile alt kenarı (z = 0) aynı çizgiye düşer: 3 px uzakta → öndeki (üst) kenar
  const p = project(view, [10, 10, 30]);
  const e = pickEdge(m, view, p.x + 3, p.y);
  assert.ok(e); near(e.d, 3, 1e-6);
  assert.equal(e.edge, edgeAt(m, [10, 10, 30]), 'üstteki kenar');
  near(e.point[0], 10, 1e-9); near(e.point[2], 30, 1e-9);
  // tolerans (8 px) dışında kenar yok; otomatik kipte yüz (dışarıdaysa hiçbir şey)
  assert.equal(pickEdge(m, view, p.x + 12, p.y), null);
  assert.equal(pickTopo(items, view, p.x + 12, p.y), null, 'kutunun dışında');
  const inside = pickTopo(items, view, p.x - 12, p.y);
  assert.equal(inside.kind, 'face');
  // iki kenar arasında: daha yakın olan (x = 0 kenarına 2 px, x = 10 kenarına 198 px)
  const q = project(view, [0, 10, 30]);
  assert.equal(pickEdge(m, view, q.x + 2, q.y).edge, edgeAt(m, [0, 10, 30]));
  assert.equal(pickTopo(items, view, q.x + 2, q.y).kind, 'edge');
  // perspektifte arka (gizli) kenar: imleç ışını önce ön yüze çarpar → kenar değil yüz
  const iv = isoView([5, 10, 15], 120);
  const back = edgeAt(m, [10, 20, 15]); // x = 10, y = 20 dikey kenarı: kameradan (−x, −y) en uzak köşe
  const bp = project(iv, [10, 20, 15]);
  assert.equal(pickEdge(m, iv, bp.x, bp.y).edge, back, 'ham ekran mesafesinde arka kenar en yakın');
  const r = pickTopo(items, iv, bp.x, bp.y);
  assert.equal(r.kind, 'face', 'gizli kenar seçilmez');
  // görünen ön dikey kenar (0, 0) seçilir
  const fp = project(iv, [0, 0, 15]);
  const rf = pickTopo(items, iv, fp.x + 1, fp.y);
  assert.deepEqual([rf.kind, rf.index], ['edge', edgeAt(m, [0, 0, 15])]);
  // süzgeç: yalnız yüz
  assert.equal(pickTopo(items, iv, fp.x + 1, fp.y, { filter: 'face' }).kind, 'face');
});

test('köşe seçimi: köşe kenardan önceliklidir; süzgeç ve tolerans', () => {
  const m = boxMap();
  const iv = isoView([5, 10, 15], 120);
  const items = [{ key: 'k', map: m }];
  const vp = project(iv, [0, 0, 30]);
  const r = pickTopo(items, iv, vp.x + 2, vp.y + 1);
  assert.equal(r.kind, 'vertex');
  assert.deepEqual(m.verts[r.index].p, [0, 0, 30]);
  assert.equal(pickTopo(items, iv, vp.x + 2, vp.y + 1, { filter: 'edge' }).kind, 'edge');
  assert.equal(pickVertex(m, iv, vp.x + 20, vp.y, { tolPx: 8 }), null);
  // birden çok katı: anahtar doğru döner
  const m2 = topomapFromMesh(box(40, 0, 0, 50, 20, 30));
  const v2 = project(iv, [40, 0, 30]);
  const r2 = pickTopo([{ key: 'a', map: m }, { key: 'b', map: m2 }], iv, v2.x, v2.y);
  assert.deepEqual([r2.key, r2.kind], ['b', 'vertex']);
});

// ------------------------------------------------------------------ teğet zinciri (sentetik)

/** Köşeleri yuvarlatılmış dikdörtgen (z = h): 4 doğru + 4 çeyrek yay, sentetik OCCT verisi */
function roundedRectData(a = 10, b = 20, r = 2, h = 30) {
  const segs = [];
  const arc = (cx, cy, a0) => { const p = []; for (let k = 0; k <= 8; k++) { const t = a0 + (Math.PI / 2) * (k / 8); p.push(cx + r * Math.cos(t), cy + r * Math.sin(t), h); } return p; };
  segs.push([r, 0, h, a - r, 0, h]); segs.push(arc(a - r, r, -Math.PI / 2));
  segs.push([a, r, h, a, b - r, h]); segs.push(arc(a - r, b - r, 0));
  segs.push([a - r, b, h, r, b, h]); segs.push(arc(r, b - r, Math.PI / 2));
  segs.push([0, b - r, h, 0, r, h]); segs.push(arc(r, r, Math.PI));
  const points = [], edgeGroups = [], edgeGroupsIndexed = [];
  segs.forEach((s, i) => { edgeGroups.push(points.length, s.length, 1000 + i); edgeGroupsIndexed.push(i); points.push(...s); });
  // köşe i: kenar i ile i+1 arasında
  const offsets = [0], values = [];
  for (let v = 0; v < 8; v++) { values.push(v, (v + 1) % 8); offsets.push(values.length); }
  const vertPos = segs.map((s) => s.slice(-3));
  return {
    mesh: { positions: new Float32Array(0), indices: new Uint32Array(0), faceGroups: [], faceGroupsIndexed: [] },
    wire: { points: new Float32Array(points), edgeGroups, edgeGroupsIndexed }, nFaces: 0, nEdges: 8, nVerts: 8,
    edgeFaces: { offsets: new Array(9).fill(0), values: [] }, vertEdges: { offsets, values }, vertPos,
  };
}

test('teğet zinciri (sentetik yuvarlatılmış dikdörtgen): 8 kenar; keskin köşede durur; ters yönlü çoklu çizgi', () => {
  const m = buildFromOcctData(roundedRectData());
  assert.equal(m.edges.length, 8);
  assert.deepEqual(m.edges[0].v, [7, 0]);
  assert.deepEqual(tangentChain(m, 0).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(tangentChain(m, 5).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7]);
  // yarıçap 0: dik köşeli dikdörtgen (yaylar sıfır boylu) yerine yalnız doğrular → zincir tek kenar
  const d = roundedRectData();
  const lines = [0, 2, 4, 6];
  const pts = [], groups = [];
  const sq = [[0, 0, 30, 10, 0, 30], [10, 0, 30, 10, 20, 30], [10, 20, 30, 0, 20, 30], [0, 20, 30, 0, 0, 30]];
  sq.forEach((s, i) => { groups.push(pts.length, 6, i); pts.push(...s); });
  const off = [0], val = [];
  for (let v = 0; v < 4; v++) { val.push(v, (v + 1) % 4); off.push(val.length); }
  const sqm = buildFromOcctData({ ...d, wire: { points: new Float32Array(pts), edgeGroups: groups, edgeGroupsIndexed: [0, 1, 2, 3] }, nEdges: 4, nVerts: 4, edgeFaces: { offsets: [0, 0, 0, 0, 0], values: [] }, vertEdges: { offsets: off, values: val }, vertPos: sq.map((s) => s.slice(3)) });
  assert.deepEqual(tangentChain(sqm, 0), [0], 'keskin köşe zinciri keser');
  assert.equal(lines.length, 4);
  // kesin teğetler parametre yönünde verilip çoklu çizgi ters sırada gelirse hizalanır
  const rev = roundedRectData();
  rev.edgeInfo = Array.from({ length: 8 }, (_, i) => (i === 0 ? { kind: 'line', length: 6, tans: [[-1, 0, 0], [-1, 0, 0]] } : {}));
  const mr = buildFromOcctData(rev);
  assert.deepEqual(mr.edges[0].t0.map((x) => x + 0), [1, 0, 0]);
  assert.equal(mr.edges[0].kind, 'line');
  assert.deepEqual(tangentChain(mr, 0).length, 8);
});

// ------------------------------------------------------------------ kalıcı eşleme

test('kalıcı eşleme: konum + parmak izi; ağ yeniden kurulunca kimlik; değişen yüz kopuk; belirsiz eşleşme kopuk', () => {
  const a = boxMap(), b = boxMap();
  const r = remapTopology(a, b);
  assert.deepEqual([...r.faces], [0, 1, 2, 3, 4, 5]);
  assert.deepEqual([...r.edges], [...Array(12).keys()]);
  assert.deepEqual([...r.verts], [...Array(8).keys()]);
  // üst yüz yükseldi (z 30 → 35): üst yüz ve yan yüzler değişti, alt yüz bulunur
  const c = topomapFromMesh(box(0, 0, 0, 10, 20, 35));
  const rc = remapTopology(a, c);
  const bottom = faceWithNormal(a, [0, 0, -1]), top = faceWithNormal(a, [0, 0, 1]);
  assert.equal(rc.faces[bottom], faceWithNormal(c, [0, 0, -1]));
  assert.equal(rc.faces[top], -1);
  const sel = remapSelection([{ key: 'k', kind: 'face', index: bottom }, { key: 'k', kind: 'face', index: top }], a, c);
  assert.equal(sel.lost, 1); assert.equal(sel.items.length, 1);
  // sıra karışık harita: parmak izi ile bulunur
  const shuffled = { ...b, faces: b.faces.slice().reverse().map((f, i) => ({ ...f, i })) };
  const rs = remapTopology(a, shuffled);
  assert.deepEqual([...rs.faces], [5, 4, 3, 2, 1, 0]);
  // belirsiz: aynı parmak izli iki aday (tolerans içinde) → −1
  const dup = { ...b, faces: [{ ...b.faces[0] }, { ...b.faces[0] }], edges: [], verts: [] };
  const amb = { ...a, faces: [{ ...a.faces[0], center: a.faces[0].center.map((x) => x + 1e9) }, a.faces[0]], edges: [], verts: [] };
  assert.equal(remapTopology(amb, dup).faces[1], 1, 'konum eşleşmesi önce');
  const amb2 = { ...a, faces: [a.faces[0]], edges: [], verts: [] };
  const dup2 = { ...b, faces: [{ ...b.faces[1] }, { ...b.faces[0] }, { ...b.faces[0] }], edges: [], verts: [] };
  assert.equal(remapTopology(amb2, dup2).faces[0], -1, 'iki eşit aday → kopuk');
});

test('açıklama ve seçim kümesi', () => {
  const m = boxMap();
  const top = faceWithNormal(m, [0, 0, 1]);
  const d = describe(m, 'face', top);
  assert.equal(d.type, 'plane'); near(d.area, 200, 1e-9); assert.equal(d.edges, 4); d.center.forEach((v, k) => near(v, [5, 10, 30][k], 1e-9));
  const e = describe(m, 'edge', edgeAt(m, [10, 10, 30]));
  near(e.length, 20, 1e-12); assert.equal(e.faces.length, 2); assert.equal(e.ends.length, 2);
  assert.equal(describe(m, 'vertex', 0).edges.length, 3);
  assert.equal(describe(m, 'face', 99), null);
  const s = createSelection();
  s.add({ key: 'a', kind: 'face', index: 1 });
  assert.equal(s.toggle({ key: 'a', kind: 'edge', index: 2 }), true);
  assert.equal(s.toggle({ key: 'a', kind: 'face', index: 1 }), false);
  assert.deepEqual(s.list(), [{ key: 'a', kind: 'edge', index: 2 }]);
  assert.equal(selKey(s.list()[0]), 'a|edge|2');
  s.replace([{ key: 'b', kind: 'vertex', index: 0 }]); assert.equal(s.size, 1); s.clear(); assert.equal(s.size, 0);
  // arayüz metni (Türkçe kaynak)
  assert.match(describeText(d), /Yüz/);
  assert.match(describeText(e), /Kenar/);
});

test('arayüz modülü: komutlar kayıtlı; B-rep\'siz katı ağ topolojisiyle seçilir', async () => {
  for (const c of ['BREPSEC', 'BREPPICK', 'TOPOSEC']) assert.equal(registry.commands[c], 'brepPick');
  assert.equal(typeof registry.actions.brepPick, 'function');
  const e = makeSolidEntity(box(0, 0, 0, 10, 20, 30));
  const doc = { order: ['1'], items: new Map([['1', { e }]]), layers: new Map() };
  const items = await topoItemsFor(doc, { useOcct: false });
  assert.equal(items.length, 1);
  assert.equal(items[0].map.source, 'mesh');
  assert.equal(items[0].map.faces.length, 6);
  // kapalı katman atlanır
  const doc2 = { ...doc, items: new Map([['1', { e: { ...e, layer: 'K' } }]]), layers: new Map([['K', { off: true }]]) };
  assert.equal((await topoItemsFor(doc2, { useOcct: false })).length, 0);
  assert.equal(brepPickState().active, false);
});

// ------------------------------------------------------------------ gerçek OCCT

function findRealWasm() {
  const cands = [process.env.VOLTCAD_OCCT_WASM, path.join(ROOT, 'node_modules', 'occt-wasm', 'dist', 'occt-wasm.wasm')].filter(Boolean);
  for (const p of cands) if (fs.existsSync(p)) return p;
  return null;
}
const REAL = findRealWasm();
const realOpts = { skip: REAL ? false : 'occt-wasm.wasm yok (npm install ya da VOLTCAD_OCCT_WASM=<yol>)' };
let rtP = null;
function realRuntime() {
  rtP ||= (async () => {
    const store = memoryStore();
    await store.put(OCCT_CACHE_KEY, new Uint8Array(fs.readFileSync(REAL)), { version: OCCT_VERSION, sha256: OCCT_WASM.sha256, modified: false });
    const rt = createBrepRuntime({ store, worker: false, glueBase: pathToFileURL(path.join(ROOT, 'public', OCCT_GLUE_DIR) + path.sep).href });
    await rt.ensure();
    return rt;
  })();
  return rtP;
}
/** Dikey 4 kenarı r ile yuvarlatılmış kutu */
async function filletBox(s, r = 2, [a, b, c] = [10, 20, 30]) {
  const bx = await s.call('makeBox', a, b, c);
  const edges = await s.call('getSubShapes', bx, 'edge');
  const vert = [];
  for (const e of edges) { const t = await s.call('curveTangent', e, 0); if (Math.abs(t.z) > 0.9) vert.push(e); }
  return s.call('fillet', bx, vert, r);
}

test('gerçek OCCT: kutu topolojisi; yüz grupları meshShape\'te dolu (tessellate\'te yok); ışın yüzü = castRays yüzü', realOpts, async () => {
  const rt = await realRuntime();
  await rt.withScope(async (s) => {
    const b = await s.call('makeBox', 10, 20, 30);
    const t = await s.call('tessellate', b, { linearDeflection: 0.1 });
    assert.equal(t.faceGroups, undefined, 'occt-wasm 5.27: tessellate yüz grubu döndürmez (doğrulandı)');
    const m = await extractTopology(s, b);
    assert.equal(m.source, 'occt');
    assert.deepEqual(topoStats(m), { source: 'occt', faces: 6, edges: 12, seams: 0, verts: 8, tris: 12 });
    for (const f of m.faces) { assert.equal(f.kind, 'plane'); assert.ok(Number.isInteger(f.hash)); }
    near(m.faces.reduce((acc, f) => acc + f.area, 0), 2 * (200 + 600 + 300), 1e-9);
    for (const e of m.edges) { assert.equal(e.kind, 'line'); assert.equal(e.faces.length, 2); assert.equal(e.smooth, false, 'kutu kenarı keskin'); }
    for (const [o, d] of [[[5, 10, 100], [0, 0, -1]], [[50, 10, 15], [-1, 0, 0]], [[5, -80, 15], [0, 1, 0]], [[3, 7, -50], [0, 0, 1]]]) {
      const mine = rayFace(m, o, d);
      const [occ] = await s.call('castRays', b, [{ origin: { x: o[0], y: o[1], z: o[2] }, direction: { x: d[0] * 1000, y: d[1] * 1000, z: d[2] * 1000 } }]);
      assert.equal(mine.face, occ.face, `ışın ${o}`);
    }
    // köşe ↔ kenar uçları tutarlı
    for (const e of m.edges) for (const [k, v] of e.v.entries()) {
      const p = m.verts[v].p, q = k === 0 ? e.pts.slice(0, 3) : e.pts.slice(-3);
      near(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), 0, 1e-6);
    }
  });
});

test('gerçek OCCT: fillet\'li kutuda teğet zinciri seçilir; teğet yüz şeridi; dikiş yok', realOpts, async () => {
  const rt = await realRuntime();
  await rt.withScope(async (s) => {
    const f = await filletBox(s, 2);
    const m = await extractTopology(s, f);
    assert.equal(m.faces.length, 10);
    assert.equal(m.edges.length, 24);
    // üst yüzün sınırı: 4 doğru + 4 yay (z = 30), birbirine teğet
    const top = m.faces.findIndex((x) => x.kind === 'plane' && x.normal && x.normal[2] > 0.999);
    const topEdges = m.edges.filter((e) => e.faces.includes(top)).map((e) => e.i);
    assert.equal(topEdges.length, 8);
    const start = topEdges.find((i) => m.edges[i].kind === 'line');
    const chain = tangentChain(m, start).sort((a, b) => a - b);
    assert.deepEqual(chain, topEdges.slice().sort((a, b) => a - b), 'teğet zinciri üst sınırın 8 kenarı');
    assert.equal(chain.filter((i) => m.edges[i].kind === 'circle').length, 4);
    // dikey keskin kenar yok; yan yüz ile fillet arası kenar teğet (smooth)
    const cyl = m.faces.findIndex((x) => x.kind === 'cylinder');
    const sideEdges = m.edges.filter((e) => e.faces.includes(cyl) && !e.faces.includes(top) && m.faces[e.faces.find((x) => x !== cyl)].kind === 'plane' && Math.abs(e.t0[2]) > 0.99);
    assert.ok(sideEdges.length >= 2);
    for (const e of sideEdges) assert.equal(e.smooth, true, 'fillet–düzlem kenarı teğet');
    // teğet yüz şeridi: 4 yan düzlem + 4 fillet; üst / alt dahil değil
    const band = smoothFaceChain(m, cyl);
    assert.equal(band.length, 8);
    assert.ok(!band.includes(top));
    // üst yüz–fillet kenarı keskin (90°)
    assert.ok(m.edges.filter((e) => e.faces.includes(top)).every((e) => e.smooth === false));
    assert.ok(m.edges.every((e) => !e.seam));
  });
});

test('gerçek OCCT: hash eşlemesi yeniden üçgenleme sonrası kararlı; BRep gidiş-dönüşünde konum + parmak izi kararlı', realOpts, async () => {
  const rt = await realRuntime();
  await rt.withScope(async (s) => {
    const f = await filletBox(s, 2);
    const coarse = await extractTopology(s, f, { deflection: { linearDeflection: 0.5, angularDeflection: 0.5 } });
    const fine = await extractTopology(s, f, { deflection: { linearDeflection: 0.005, angularDeflection: 0.05 } });
    assert.ok(fine.triFace.length > coarse.triFace.length * 2, `üçgen sayısı değişti (${coarse.triFace.length} → ${fine.triFace.length})`);
    assert.deepEqual(fine.faces.map((x) => x.hash), coarse.faces.map((x) => x.hash), 'yüz özetleri aynı');
    assert.deepEqual(fine.edges.map((x) => x.hash), coarse.edges.map((x) => x.hash), 'kenar özetleri aynı');
    const r = remapTopology(coarse, fine);
    assert.deepEqual([...r.faces], [...coarse.faces.keys()]);
    assert.deepEqual([...r.edges], [...coarse.edges.keys()]);
    assert.deepEqual([...r.verts], [...coarse.verts.keys()]);
    // aynı yüzün üçgenleri değişse de ışın aynı yüze çarpar
    for (const o of [[5, 10, 100], [9.9, 19.9, 100], [-50, 1, 15], [0.3, -40, 15]]) {
      const c = [5 - o[0], 10 - o[1], 15 - o[2]];
      assert.equal(rayFace(fine, o, c)?.face, rayFace(coarse, o, c)?.face, `ışın ${o}`);
    }
    // BRep gidiş-dönüşü (yeni şekil): özetler değişebilir, konum + parmak izi aynı
    const back = await s.call('fromBREPBinary', await s.call('toBREPBinary', f));
    const m2 = await extractTopology(s, back);
    const r2 = remapTopology(coarse, m2);
    assert.deepEqual([...r2.faces], [...coarse.faces.keys()]);
    assert.deepEqual([...r2.edges], [...coarse.edges.keys()]);
  });
});

test('gerçek OCCT: VSOLID varlığından dünya koordinatında (UTM) topoloji; arayüz yardımcısı OCCT haritası kurar', realOpts, async () => {
  const rt = await realRuntime();
  const e = await rt.withScope(async (s) => solidFromShape(s, await filletBox(s, 2), { layer: '0' }, { op: 'import' }));
  const moved = { ...e, _xf: [1, 0, 0, 1, 500000, 4400000] };
  const m = await rt.withScope(async (s) => extractTopology(s, await loadShape(s, moved)));
  const top = m.faces.findIndex((x) => x.kind === 'plane' && x.normal && x.normal[2] > 0.999);
  near(m.faces[top].center[0], 500005, 1e-6, 'UTM X hassasiyeti');
  near(m.faces[top].center[1], 4400010, 1e-6);
  const xs = m.verts.map((v) => v.p[0]).sort((a, b) => a - b);
  near(xs[0], 500000, 1e-6); near(xs[xs.length - 1], 500010, 1e-6);
  const doc = { order: ['1'], items: new Map([['1', { e: moved }]]), layers: new Map() };
  const items = await topoItemsFor(doc, { runtime: rt, useOcct: true });
  assert.equal(items[0].map.source, 'occt');
  assert.equal(items[0].map.faces.length, 10);
});
