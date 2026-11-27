// TRIM/EXTEND seçenekleri: çit, kenar seçimi, kenar modu (sanal kesişim), polyline yay ucu uzatma
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { extendEntity } from '../src/modify.js';
import { collectEdges, trimAt, trimMulti, extendAt, fenceTrim, fenceExtend, fenceCrossings } from '../src/trimmodes.js';

const near = (a, b, t = 1e-9) => Math.abs(a - b) <= t;
const L = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });
const xs = (ents) => ents.map((e) => [e.startPoint.x, e.endPoint.x].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
const edgesFor = (doc, id, o = {}) => collectEdges(doc, { exclude: id, bbox: doc.items.get(id).bbox, ...o });

test('hızlı mod: tüm nesneler kesici — iki dikey arasındaki parça silinir', () => {
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(0, 0, 100, 0)]);
  doc.addEntities('x', [L(30, -10, 30, 10), L(70, -10, 70, 10)]);
  const r = trimAt(doc.items.get(h).e, 50, 0, edgesFor(doc, h));
  assert.deepEqual(xs(r.add), [[0, 30], [70, 100]]);
  assert.deepEqual(xs(r.cut), [[30, 70]]);
});

test('sınır seçimli kırpma: yalnız seçili kenarlar kesici, diğer kesişimler yok sayılır', () => {
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(0, 0, 100, 0)]);
  const [v1, v2, v3] = doc.addEntities('x', [L(30, -10, 30, 10), L(70, -10, 70, 10), L(50, -10, 50, 10)]);
  const e = doc.items.get(h).e;
  // kenarlar {x=30, x=70}: x=50'deki çizgi kesici değil → 30..70 silinir
  const sel = trimAt(e, 40, 0, edgesFor(doc, h, { ids: new Set([v1, v2]) }), { deleteIsolated: false });
  assert.deepEqual(xs(sel.add), [[0, 30], [70, 100]]);
  // hızlı modda x=50 de kesici → yalnız 30..50 silinir
  const all = trimAt(e, 40, 0, edgesFor(doc, h));
  assert.deepEqual(xs(all.add), [[0, 30], [50, 100]]);
  // seçili kenarla kesişmeyen nesne: kenar modunda kırpılmaz (null), hızlı modda tümden silinir
  const [far] = doc.addEntities('x', [L(0, 50, 100, 50)]);
  assert.equal(trimAt(doc.items.get(far).e, 10, 50, collectEdges(doc, { ids: new Set([v3]), exclude: far }), { deleteIsolated: false }), null);
  assert.deepEqual(trimAt(doc.items.get(far).e, 10, 50, edgesFor(doc, far)).add, []);
});

test('kenar seçimi: kenarın yalnız ucuna değen nesne (T bağlantısı) iç kesişim sayılmaz', () => {
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(30, 0, 100, 0)]);
  const [v] = doc.addEntities('x', [L(30, -10, 30, 10)]);
  assert.equal(trimAt(doc.items.get(h).e, 60, 0, collectEdges(doc, { ids: new Set([v]), exclude: h }), { deleteIsolated: false }), null);
});

test('çit kırpma: çitin kestiği her nesnenin kesilen parçası silinir', () => {
  const doc = new CadDocument();
  const [h1, h2] = doc.addEntities('x', [L(0, 0, 100, 0), L(0, 20, 100, 20)]);
  const [v1, v2] = doc.addEntities('x', [L(30, -10, 30, 30), L(70, -10, 70, 30)]);
  const res = fenceTrim(doc, [[50, -5], [50, 25]]);
  assert.deepEqual(res.map((r) => r.id).sort(), [h1, h2].sort());
  for (const r of res) { assert.deepEqual(xs(r.add), [[0, 30], [70, 100]]); assert.deepEqual(xs(r.cut), [[30, 70]]); }
  assert.ok(!res.some((r) => r.id === v1 || r.id === v2)); // çit dikeyleri kesmiyor
});

test('çit kırpma: zikzak çit aynı nesneyi iki kez keser, bitişik silinen aralıklar birleşir', () => {
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(0, 0, 100, 0)]);
  doc.addEntities('x', [L(30, -10, 30, 10), L(70, -10, 70, 10)]);
  // çit H'yi x=50 ve x=90'da keser → [30,70] ve [70,100] silinir, [0,30] kalır
  const cr = fenceCrossings(doc, [[50, 5], [50, -5], [90, -5], [90, 5]]);
  const hc = cr.find((c) => c.id === h);
  assert.deepEqual(hc.pts.map((p) => p.map((v) => +v.toFixed(9))), [[50, 0], [90, 0]]);
  const [r] = fenceTrim(doc, [[50, 5], [50, -5], [90, -5], [90, 5]]).filter((x) => x.id === h);
  assert.deepEqual(xs(r.add), [[0, 30]]);
  assert.deepEqual(xs(r.cut), [[30, 100]]);
});

test('çit kırpma: daire — kesilen üst yarı silinir, alt yarı yay olarak kalır', () => {
  const doc = new CadDocument();
  const [c] = doc.addEntities('x', [{ type: 'CIRCLE', layer: '0', center: { x: 200, y: 0 }, radius: 10 }]);
  doc.addEntities('x', [L(180, 0, 220, 0)]);
  const [r] = fenceTrim(doc, [[200, 5], [200, 15]]);
  assert.equal(r.id, c);
  assert.equal(r.add.length, 1);
  const a = r.add[0];
  assert.equal(a.type, 'ARC');
  assert.ok(near(a.startAngle, Math.PI) && (near(a.endAngle, 0) || near(a.endAngle, 2 * Math.PI)));
});

test('çit kırpma (kenar seçimi): seçili kenarla kesişmeyen nesneye dokunulmaz', () => {
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(0, 0, 100, 0)]);
  const [v1, v2] = doc.addEntities('x', [L(30, -10, 30, 10), L(70, -10, 70, 10)]);
  const [free] = doc.addEntities('x', [L(0, 40, 100, 40)]);
  const fence = [[50, -5], [50, 45]];
  const sel = fenceTrim(doc, fence, { edgeIds: new Set([v1, v2]), deleteIsolated: false });
  assert.deepEqual(sel.map((r) => r.id), [h]);
  const quick = fenceTrim(doc, fence);
  assert.deepEqual(quick.find((r) => r.id === free).add, []); // hızlı mod: kesişimsiz nesne silinir
});

test('kenar modu (E=Uzat): kısa sınırın uzantısına kadar uzatma — sanal kesişim', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('x', [L(0, 0, 10, 0)]);
  doc.addEntities('x', [L(50, 10, 50, 20)]); // y=0 doğrultusuna erişmiyor
  const e = doc.items.get(a).e;
  assert.equal(extendAt(e, 9, 0, collectEdges(doc, { exclude: a })), null);
  const r = extendAt(e, 9, 0, collectEdges(doc, { exclude: a, extend: true }));
  assert.equal(r.end, 'end');
  assert.ok(near(r.e.endPoint.x, 50) && near(r.e.endPoint.y, 0));
  assert.ok(near(r.e.startPoint.x, 0));
});

test('kenar modu: yay sınırı tam çembere uzar (x = 100 − √(20² − 0²) = 80)', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('x', [L(0, 0, 10, 0)]);
  // merkez (100,0) R=20, yalnız 60°..120° (üst) yayı: y=0 ile kesişmez; çemberi x=80 ve x=120'de keser
  doc.addEntities('x', [{ type: 'ARC', layer: '0', center: { x: 100, y: 0 }, radius: 20, startAngle: Math.PI / 3, endAngle: (2 * Math.PI) / 3 }]);
  const e = doc.items.get(a).e;
  assert.equal(extendAt(e, 9, 0, collectEdges(doc, { exclude: a })), null);
  const r = extendAt(e, 9, 0, collectEdges(doc, { exclude: a, extend: true }));
  assert.ok(near(r.e.endPoint.x, 80, 1e-9));
});

test('kenar modu: kırpmada kısa kesicilerin uzantısı kullanılır', () => {
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(0, 0, 100, 0)]);
  const [v1, v2] = doc.addEntities('x', [L(30, 10, 30, 20), L(70, 10, 70, 20)]);
  const e = doc.items.get(h).e;
  const ids = new Set([v1, v2]);
  assert.equal(trimAt(e, 50, 0, collectEdges(doc, { ids, exclude: h }), { deleteIsolated: false }), null);
  const r = trimAt(e, 50, 0, collectEdges(doc, { ids, exclude: h, extend: true }), { deleteIsolated: false });
  assert.deepEqual(xs(r.add), [[0, 30], [70, 100]]);
});

test('polyline yay ucu uzatma: son yay parçası kendi çemberi üzerinde (sin θ = 5/10 → θ = 30°)', () => {
  const doc = new CadDocument();
  // (0,100)→(10,100) doğru, (10,100)→(20,110) 90° CCW yay: merkez (10,110), R=10
  const pl = { type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 100, bulge: 0 }, { x: 10, y: 100, bulge: Math.tan(Math.PI / 8) }, { x: 20, y: 110, bulge: 0 }] };
  const [id] = doc.addEntities('x', [pl]);
  doc.addEntities('x', [L(-50, 115, 50, 115)]); // sınır y = 115
  const e = doc.items.get(id).e;
  assert.equal(extendEntity(doc, id, 20, 110), null); // eski davranış: yay ucu reddedilir
  const r = extendAt(e, 20, 110, collectEdges(doc, { exclude: id }));
  assert.equal(r.end, 'end');
  const v = r.e.vertices;
  // yeni uç: (10 + 10·cos30°, 110 + 10·sin30°) = (18.660254…, 115); açıklık 90° + 30° = 120° → bulge = tan(30°)
  assert.ok(near(v[2].x, 10 + 5 * Math.sqrt(3), 1e-9) && near(v[2].y, 115, 1e-9));
  assert.ok(near(v[1].bulge, 1 / Math.sqrt(3), 1e-12));
  assert.ok(near(v[0].x, 0) && near(v[1].x, 10) && near(v[1].y, 100)); // diğer köşeler yerinde
});

test('polyline yay ucu uzatma: ilk yay parçası (CW) geriye doğru uzar', () => {
  const doc = new CadDocument();
  // (20,110)→(10,100) 90° CW yay (bulge < 0), sonra (0,100)
  const pl = { type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 20, y: 110, bulge: -Math.tan(Math.PI / 8) }, { x: 10, y: 100, bulge: 0 }, { x: 0, y: 100, bulge: 0 }] };
  const [id] = doc.addEntities('x', [pl]);
  doc.addEntities('x', [L(-50, 115, 50, 115)]);
  const r = extendAt(doc.items.get(id).e, 20, 111, collectEdges(doc, { exclude: id }));
  assert.equal(r.end, 'start');
  const v = r.e.vertices;
  assert.ok(near(v[0].x, 10 + 5 * Math.sqrt(3), 1e-9) && near(v[0].y, 115, 1e-9));
  assert.ok(near(v[0].bulge, -1 / Math.sqrt(3), 1e-12)); // açıklık −120°
  assert.ok(near(v[2].x, 0) && near(v[2].y, 100));
});

test('polyline yay ucu: çemberi kesen sınır yoksa null', () => {
  const doc = new CadDocument();
  const pl = { type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 100, bulge: 0 }, { x: 10, y: 100, bulge: Math.tan(Math.PI / 8) }, { x: 20, y: 110, bulge: 0 }] };
  const [id] = doc.addEntities('x', [pl]);
  doc.addEntities('x', [L(100, 0, 100, 50)]); // çemberle (merkez 10,110 R=10) kesişmiyor
  assert.equal(extendAt(doc.items.get(id).e, 20, 110, collectEdges(doc, { exclude: id })), null);
});

test('uzat: yay ucu sınıra (ARC ve çizgi kesişimi analitik)', () => {
  const doc = new CadDocument();
  // merkez (0,0) R=10, 0°..90° yay; sınır x = −5 → cos θ = −0.5 → θ = 120°
  const [a] = doc.addEntities('x', [{ type: 'ARC', layer: '0', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2 }]);
  doc.addEntities('x', [L(-5, -20, -5, 20)]);
  const r = extendAt(doc.items.get(a).e, 0, 10, collectEdges(doc, { exclude: a }));
  assert.ok(near(r.e.endAngle, (2 * Math.PI) / 3, 1e-12));
  assert.equal(r.e.startAngle, 0);
});

test('çit ile uzat: çite değen uçlar en yakın sınıra uzar (her uç bir kez)', () => {
  const doc = new CadDocument();
  const [l1, l2] = doc.addEntities('x', [L(0, 0, 10, 0), L(0, 5, 10, 5)]);
  doc.addEntities('x', [L(50, -10, 50, 20), L(-40, -10, -40, 20)]);
  const res = fenceExtend(doc, [[8, -2], [8, 8]]);
  assert.deepEqual(res.map((r) => r.id).sort(), [l1, l2].sort());
  for (const r of res) { assert.ok(near(r.after.endPoint.x, 50)); assert.ok(near(r.after.startPoint.x, 0)); }
  // çit her iki uca yakın kesişirse iki uç da uzar
  const [l3] = doc.addEntities('x', [L(0, 15, 10, 15)]);
  const [r3] = fenceExtend(doc, [[1, 12], [1, 18], [9, 18], [9, 12]]).filter((r) => r.id === l3);
  assert.ok(near(r3.after.startPoint.x, -40) && near(r3.after.endPoint.x, 50));
});

test('kapalı polyline: tek kesişimle kırpılamaz, iki kesişimle açık polyline kalır', () => {
  const doc = new CadDocument();
  const sq = { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[0, 0], [10, 0], [10, 10], [0, 10]].map(([x, y]) => ({ x, y, bulge: 0 })) };
  const [id] = doc.addEntities('x', [sq]);
  const [short] = doc.addEntities('x', [L(5, -5, 5, 5)]); // yalnız alt kenarı keser
  assert.equal(trimMulti(doc.items.get(id).e, [[10, 5]], collectEdges(doc, { exclude: id })), null);
  doc.deleteIds('x', [short]);
  doc.addEntities('x', [L(5, -5, 5, 15)]); // alt ve üst kenarı x=5'te keser
  const r = trimMulti(doc.items.get(id).e, [[10, 5]], collectEdges(doc, { exclude: id }));
  assert.equal(r.add.length, 1);
  const v = r.add[0].vertices.map((p) => [+p.x.toFixed(9), +p.y.toFixed(9)]);
  assert.deepEqual(v, [[5, 10], [0, 10], [0, 0], [5, 0]]); // sağ yarı silindi
  assert.equal(r.add[0].flag & 1, 0);
});

test('ters OCS (z = −1) daire: kalan yay dünya koordinatında (merkez x işaret değiştirir)', () => {
  const doc = new CadDocument();
  const [c] = doc.addEntities('x', [{ type: 'CIRCLE', layer: '0', center: { x: 5, y: 0 }, radius: 2, extrusionDirection: { x: 0, y: 0, z: -1 } }]);
  doc.addEntities('x', [L(-10, 0, 0, 0)]); // dünya merkezi (−5, 0)
  const r = trimAt(doc.items.get(c).e, -5, 2, collectEdges(doc, { exclude: c }));
  const a = r.add[0];
  assert.equal(a.type, 'ARC');
  assert.ok(near(a.center.x, -5) && a.extrusionDirection.z === 1);
  assert.ok(near(a.startAngle, Math.PI) && (near(a.endAngle, 0) || near(a.endAngle, 2 * Math.PI)));
});

test('elips: kesici çizgilerle tam elipsin seçilen yarısı silinir', () => {
  const doc = new CadDocument();
  // merkez (0,0), a = 20, b = 10; x = 0 doğrusu elipsi (0, ±10)'da keser
  const [el] = doc.addEntities('x', [{ type: 'ELLIPSE', layer: '0', center: { x: 0, y: 0 }, majorAxisEndPoint: { x: 20, y: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI }]);
  doc.addEntities('x', [L(0, -30, 0, 30)]);
  const r = trimAt(doc.items.get(el).e, 20, 0, collectEdges(doc, { exclude: el }));
  assert.equal(r.add.length, 1);
  const k = r.add[0];
  // kalan sol yarı: parametrik açı π/2 → 3π/2
  assert.ok(near(k.startAngle, Math.PI / 2, 1e-6) && near(k.endAngle, (3 * Math.PI) / 2, 1e-6));
});

let hasEzdxf = true;
try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { hasEzdxf = false; }

test('DXF 2004: kırpma/uzatma sonuçları ezdxf recover denetiminden hatasız geçer', { skip: !hasEzdxf && 'ezdxf yok' }, () => {
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(0, 0, 100, 0)]);
  doc.addEntities('x', [L(30, -10, 30, 10), L(70, -10, 70, 10), L(-50, 115, 50, 115)]);
  const [c] = doc.addEntities('x', [{ type: 'CIRCLE', layer: '0', center: { x: 200, y: 0 }, radius: 10 }]);
  doc.addEntities('x', [L(180, 0, 220, 0)]);
  const [pl] = doc.addEntities('x', [{ type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 100, bulge: 0 }, { x: 10, y: 100, bulge: Math.tan(Math.PI / 8) }, { x: 20, y: 110, bulge: 0 }] }]);
  const ch = [];
  for (const id of [h, c]) {
    const r = trimAt(doc.items.get(id).e, id === h ? 50 : 200, id === h ? 0 : 10, collectEdges(doc, { exclude: id }));
    ch.push({ id, before: doc.items.get(id).e, after: null }, ...r.add.map((e, i) => ({ id: 9e8 + id * 10 + i, before: null, after: e })));
  }
  ch.push({ id: pl, before: doc.items.get(pl).e, after: extendAt(doc.items.get(pl).e, 20, 110, collectEdges(doc, { exclude: pl })).e });
  doc.commit('kırp/uzat', ch);
  const file = path.join(os.tmpdir(), `voltcad-trimmodes-${process.pid}.dxf`);
  fs.writeFileSync(file, writeDxf2004(doc));
  const py = `import ezdxf,sys,json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
msp = doc.modelspace()
pl = [e for e in msp if e.dxftype() == "LWPOLYLINE"][0]
print(json.dumps({"errors": [str(x.message) for x in auditor.errors], "types": sorted(e.dxftype() for e in msp),
  "pl": [list(p) for p in pl.get_points("xyb")], "arcs": [[e.dxf.start_angle, e.dxf.end_angle] for e in msp.query("ARC")]}))`;
  const a = JSON.parse(execFileSync('python3', ['-c', py, file]).toString());
  fs.unlinkSync(file);
  assert.deepEqual(a.errors, []);
  assert.deepEqual(a.types, ['ARC', 'LINE', 'LINE', 'LINE', 'LINE', 'LINE', 'LINE', 'LWPOLYLINE']);
  assert.ok(near(a.pl[2][0], 10 + 5 * Math.sqrt(3), 1e-9) && near(a.pl[2][1], 115, 1e-9) && near(a.pl[1][2], 1 / Math.sqrt(3), 1e-12));
  assert.ok(near(a.arcs[0][0], 180, 1e-9) && (near(a.arcs[0][1], 0, 1e-9) || near(a.arcs[0][1], 360, 1e-9))); // alt yarı kalır
});
