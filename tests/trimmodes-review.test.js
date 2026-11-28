// KIRP/UZAT gözden geçirme testleri: ELLIPSE/SPLINE kenar ve hedeflerinde gerçek eğri üzerinde kesişim, ters OCS polyline,
// büyük koordinatlar, 180°'yi aşan yay ucu, tekrarlı uç köşe, önceden seçili kenarlar, B takma adı, ezdxf denetimi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { collectEdges, trimAt, extendAt } from '../src/trimmodes.js';
import { trimExtendTool, trimSettings } from '../src/ext/trimmodes.js';

const near = (a, b, t = 1e-9) => Math.abs(a - b) <= t;
const L = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });
const EL = (cx, cy, mx, my, ratio, s = 0, e = 2 * Math.PI) => ({ type: 'ELLIPSE', layer: '0', center: { x: cx, y: cy }, majorAxisEndPoint: { x: mx, y: my }, axisRatio: ratio, startAngle: s, endAngle: e });
// kübik Bézier (clamped, tek açıklık): kontrol noktaları (50,−20) (60,−5) (40,5) (50,20) — t = 0,5'te (50, 0)
const SP = () => ({ type: 'SPLINE', layer: '0', degree: 3, flag: 8, knots: [0, 0, 0, 0, 1, 1, 1, 1], controlPoints: [{ x: 50, y: -20 }, { x: 60, y: -5 }, { x: 40, y: 5 }, { x: 50, y: 20 }], weights: [] });
const edgesFor = (doc, id, o = {}) => collectEdges(doc, { exclude: id, bbox: doc.items.get(id).bbox, ...o });
const xs = (ents) => ents.map((e) => [e.startPoint.x, e.endPoint.x].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);

test('elips kesici: kırpma ucu elipsin üzerinde (x = ±20·√(1 − 5²/10²) = ±17,3205…)', () => {
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(-40, 5, 40, 5)]);
  doc.addEntities('x', [EL(0, 0, 20, 0, 0.5)]);
  const r = trimAt(doc.items.get(h).e, 0, 5, edgesFor(doc, h));
  const X = 20 * Math.sqrt(0.75);
  const s = xs(r.add);
  assert.ok(near(s[0][1], -X, 1e-9) && near(s[1][0], X, 1e-9), JSON.stringify(s));
  // aynı elipse uzatma (sol uç)
  const [a] = doc.addEntities('x', [L(-100, 5, -90, 5)]);
  const ex = extendAt(doc.items.get(a).e, -91, 5, collectEdges(doc, { exclude: a }));
  assert.ok(near(ex.e.endPoint.x, -X, 1e-9));
});

test('spline kesici: kesişim gerçek NURBS üzerinde (simetri: y = 0 → x = 50; y = 10 → Bézier kökü)', () => {
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(0, 0, 100, 0), L(0, 10, 100, 10)]);
  doc.addEntities('x', [SP()]);
  const r = trimAt(doc.items.get(h).e, 70, 0, edgesFor(doc, h));
  assert.ok(near(xs(r.add)[0][1], 50, 1e-9));
  // y(t) = −20(1−t)³ − 15t(1−t)² + 15t²(1−t) + 20t³ = 10 → bağımsız ikiye bölme
  const yb = (t) => -20 * (1 - t) ** 3 - 15 * t * (1 - t) ** 2 + 15 * t * t * (1 - t) + 20 * t ** 3;
  let a = 0.5, b = 1;
  for (let k = 0; k < 80; k++) { const m = (a + b) / 2; if (yb(m) < 10) a = m; else b = m; }
  const t = a, xb = 50 * (1 - t) ** 3 + 180 * t * (1 - t) ** 2 + 120 * t * t * (1 - t) + 50 * t ** 3;
  const r2 = trimAt(doc.items.get(h + 1).e, 70, 10, edgesFor(doc, h + 1));
  assert.ok(near(xs(r2.add)[0][1], xb, 1e-9), `${xs(r2.add)[0][1]} ≠ ${xb}`);
});

test('elips hedef × çember: x² = 500/3, y² = 175/3 → t = atan2(y/10, x/20)', () => {
  const doc = new CadDocument();
  const [el] = doc.addEntities('x', [EL(0, 0, 20, 0, 0.5)]);
  doc.addEntities('x', [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 15 }]);
  const r = trimAt(doc.items.get(el).e, 20, 0, edgesFor(doc, el));
  const t = Math.atan2(Math.sqrt(175 / 3) / 10, Math.sqrt(500 / 3) / 20);
  assert.equal(r.add.length, 1);
  assert.ok(near(r.add[0].startAngle, t, 1e-12) && near(r.add[0].endAngle, 2 * Math.PI - t, 1e-12));
});

test('elips hedef × elips kesici (eğri–eğri, Newton): x = y = √80 → t = atan 2', () => {
  const doc = new CadDocument();
  const [el] = doc.addEntities('x', [EL(0, 0, 20, 0, 0.5)]);
  doc.addEntities('x', [EL(0, 0, 0, 20, 0.5)]); // x²/10² + y²/20² = 1
  const r = trimAt(doc.items.get(el).e, 20, 0, edgesFor(doc, el));
  assert.ok(near(r.add[0].startAngle, Math.atan(2), 1e-9) && near(r.add[0].endAngle, 2 * Math.PI - Math.atan(2), 1e-9));
});

test('kenar modu: kısa elips yayının tam elips uzantısına uzatma tam x = 80', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('x', [L(0, 0, 10, 0)]);
  doc.addEntities('x', [EL(100, 0, 20, 0, 0.5, Math.PI / 3, (2 * Math.PI) / 3)]);
  assert.equal(extendAt(doc.items.get(a).e, 9, 0, collectEdges(doc, { exclude: a })), null);
  const r = extendAt(doc.items.get(a).e, 9, 0, collectEdges(doc, { exclude: a, extend: true }));
  assert.ok(near(r.e.endPoint.x, 80, 1e-9) && near(r.e.endPoint.y, 0, 1e-12));
});

test('ters OCS (z = −1) polyline yay ucu: sonuç dünya koordinatında, bulge = tan 30°', () => {
  const doc = new CadDocument();
  // OCS'de x işaretli: dünya (0,100)→(10,100) doğru, (10,100)→(20,110) 90° CCW yay
  const pl = { type: 'LWPOLYLINE', layer: '0', flag: 0, extrusionDirection: { x: 0, y: 0, z: -1 }, vertices: [{ x: 0, y: 100, bulge: 0 }, { x: -10, y: 100, bulge: -Math.tan(Math.PI / 8) }, { x: -20, y: 110, bulge: 0 }] };
  const [id] = doc.addEntities('x', [pl]);
  doc.addEntities('x', [L(-50, 115, 50, 115)]);
  const r = extendAt(doc.items.get(id).e, 20, 110, collectEdges(doc, { exclude: id }));
  assert.equal(r.e.extrusionDirection.z, 1);
  const v = r.e.vertices;
  assert.ok(near(v[2].x, 10 + 5 * Math.sqrt(3)) && near(v[2].y, 115) && near(v[1].bulge, Math.tan(Math.PI / 6), 1e-12));
});

test('180°yi aşan yay ucu: 90° + 120° = 210° → bulge = tan 52,5° (> 1)', () => {
  const doc = new CadDocument();
  const pl = { type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 100, bulge: 0 }, { x: 10, y: 100, bulge: Math.tan(Math.PI / 8) }, { x: 20, y: 110, bulge: 0 }] };
  const [id] = doc.addEntities('x', [pl]);
  doc.addEntities('x', [L(5, 110, 5, 125)]); // merkez (10,110), R = 10: x = 5 → cos φ = −0,5 → φ = 120°
  const r = extendAt(doc.items.get(id).e, 20, 110, collectEdges(doc, { exclude: id }));
  const v = r.e.vertices;
  assert.ok(near(v[1].bulge, Math.tan((210 * Math.PI) / 180 / 4), 1e-12));
  assert.ok(near(v[2].x, 5, 1e-9) && near(v[2].y, 110 + Math.sqrt(75), 1e-9));
});

test('tekrarlı uç köşe (sıfır uzunluklu son parça) atlanır, önceki parça doğrultusunda uzar', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('x', [{ type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 10, y: 0, bulge: 0 }, { x: 10, y: 0, bulge: 0 }] }]);
  const [id2] = doc.addEntities('x', [{ type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 20, bulge: 0 }, { x: 0, y: 20, bulge: 0 }, { x: 10, y: 20, bulge: 0 }] }]);
  doc.addEntities('x', [L(50, -10, 50, 30), L(-30, -10, -30, 30)]);
  const r = extendAt(doc.items.get(id).e, 10, 0, collectEdges(doc, { exclude: id }));
  assert.deepEqual(r.e.vertices.map((p) => [p.x, p.y]), [[0, 0], [50, 0]]);
  const r2 = extendAt(doc.items.get(id2).e, 0, 20, collectEdges(doc, { exclude: id2 }));
  assert.deepEqual(r2.e.vertices.map((p) => [p.x, p.y]), [[-30, 20], [10, 20]]);
});

test('büyük koordinatlar (5·10⁶): kırpma ve uzatma tam değerde', () => {
  const doc = new CadDocument();
  const X = 5e6, Y = 4.5e6;
  const [h] = doc.addEntities('x', [L(X, Y, X + 100, Y)]);
  doc.addEntities('x', [L(X + 30, Y - 10, X + 30, Y + 10), L(X + 70, Y - 10, X + 70, Y + 10), L(X + 150, Y - 10, X + 150, Y + 10)]);
  const r = trimAt(doc.items.get(h).e, X + 50, Y, edgesFor(doc, h));
  assert.deepEqual(xs(r.add).map((s) => s.map((v) => v - X)), [[0, 30], [70, 100]]);
  const ex = extendAt(doc.items.get(h).e, X + 99, Y, collectEdges(doc, { exclude: h }));
  assert.equal(ex.e.endPoint.x - X, 150);
});

test('sınır kutusu olmayan XLINE (çizilmez, seçilemez) kesici sayılmaz — "görünür nesneler" kuralı', () => {
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(0, 0, 100, 0)]);
  const [xl] = doc.addEntities('x', [{ type: 'XLINE', layer: '0', firstPoint: { x: 30, y: 1000, z: 0 }, unitDirection: { x: 0, y: 1, z: 0 } }, L(70, -10, 70, 10)]);
  assert.equal(doc.items.get(xl).bbox, null);
  assert.equal(collectEdges(doc, { ids: new Set([xl]) }).length, 0);
  const r = trimAt(doc.items.get(h).e, 40, 0, collectEdges(doc, { exclude: h }));
  assert.deepEqual(xs(r.add), [[70, 100]]); // yalnız x = 70 kesici: 0..70 silinir
});

/** Araçların kullandığı Editor alt kümesi */
function fakeEditor(doc, sel = []) {
  const ed = {
    doc, sel: new Set(sel), msgs: [], prompt: '', tool: null,
    app: { message: (m) => ed.msgs.push(m) },
    tol: () => 0.5,
    setPrompt(p) { if (ed.tool) ed.tool.prompt = p; ed.prompt = p; },
    selectionChanged() {},
    finishTool() { ed.tool = null; },
    hitTest(x, y, tol, filter = null) {
      let best = null, bd = tol;
      for (const it of doc.items.values()) {
        if (filter && !filter(it)) continue;
        for (const p of it.prims) for (let i = 0; p.t === 'pl' && i + 3 < p.pts.length; i += 2) {
          const [a, b, c, d] = [p.pts[i], p.pts[i + 1], p.pts[i + 2], p.pts[i + 3]], dx = c - a, dy = d - b, l2 = dx * dx + dy * dy;
          const u = l2 ? Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / l2)) : 0, dd = Math.hypot(a + u * dx - x, b + u * dy - y);
          if (dd < bd) { bd = dd; best = it.id; }
        }
      }
      return best;
    },
    boxSelect() { return []; },
  };
  return ed;
}
const spans = (doc, y) => [...doc.items.values()].map((it) => it.e).filter((e) => e.type === 'LINE' && near(e.startPoint.y, y) && near(e.endPoint.y, y)).map((e) => [e.startPoint.x, e.endPoint.x].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);

test('araç: komuttan önce seçili nesneler kenar kümesi olur; K + Enter ile tüm nesnelere dönülür', () => {
  trimSettings.edgeExtend = false;
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(0, 0, 100, 0)]);
  const [v1, v2] = doc.addEntities('x', [L(30, -10, 30, 10), L(70, -10, 70, 10), L(50, -10, 50, 10)]);
  const ed = fakeEditor(doc, [v1, v2]);
  const t = (ed.tool = trimExtendTool(ed, 'trim'));
  assert.match(t.prompt, /^KIRP \[kenar: 2 seçili/);
  assert.match(ed.msgs.at(-1), /Önceden seçili 2 nesne kesici kenarı/);
  t.onPoint([40, 0]);
  assert.deepEqual(spans(doc, 0), [[0, 30], [70, 100]]); // x = 50 kesici değil
  t.onValue('G');
  assert.ok(doc.items.has(h));
  t.onValue('k'); t.finish(); // seçim yok → tümü
  assert.match(t.prompt, /^KIRP \[kenar: tümü/);
  t.onPoint([40, 0]);
  assert.deepEqual(spans(doc, 0), [[0, 30], [50, 100]]);
});

test('araç: hızlı modda kırp → K ile kenar seç → G yalnız kırpmayı geri alır, yeni kenar kümesi korunur', () => {
  trimSettings.edgeExtend = false;
  const doc = new CadDocument();
  const [h] = doc.addEntities('x', [L(0, 0, 100, 0)]);
  const [v1, v2] = doc.addEntities('x', [L(30, -10, 30, 10), L(70, -10, 70, 10), L(50, -10, 50, 10)]);
  const ed = fakeEditor(doc);
  const t = (ed.tool = trimExtendTool(ed, 'trim'));
  t.onPoint([40, 0]); // hızlı mod: 30..50 silinir
  assert.deepEqual(spans(doc, 0), [[0, 30], [50, 100]]);
  t.onValue('K'); t.onPoint([30, 5]); t.onPoint([70, 5]); t.finish();
  assert.match(t.prompt, /2 seçili/);
  t.onValue('G');
  assert.deepEqual(spans(doc, 0), [[0, 100]]);
  assert.match(t.prompt, /2 seçili/); // kenar kümesi "tümü"ne dönmemeli
  assert.deepEqual([...ed.sel].sort(), [v1, v2].sort());
  assert.ok(doc.items.has(h));
});

test('araç: kenar olarak seçili nesne kırpılınca parçaları kenar kalır; G eski nesneyi kenar kümesine geri koyar', () => {
  const doc = new CadDocument();
  const [h, v] = doc.addEntities('x', [L(0, 0, 100, 0), L(50, -10, 50, 10)]);
  const [w] = doc.addEntities('x', [L(20, -10, 20, 10)]);
  const ed = fakeEditor(doc, [h, v, w]);
  const t = (ed.tool = trimExtendTool(ed, 'trim'));
  t.onPoint([10, 0]); // h, x = 20'de kesilir: 0..20 silinir, 20..100 kalır (yeni id)
  assert.ok(!doc.items.has(h));
  assert.equal(ed.sel.size, 3);
  t.onValue('G');
  assert.ok(doc.items.has(h));
  assert.deepEqual([...ed.sel].sort(), [h, v, w].sort());
});

test('araç: UZAT içinde B (Boundary edges) kenar seçimini başlatır', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('x', [L(0, 0, 10, 0)]);
  const [b1] = doc.addEntities('x', [L(30, -10, 30, 10), L(60, -10, 60, 10)]);
  const ed = fakeEditor(doc);
  const t = (ed.tool = trimExtendTool(ed, 'extend'));
  assert.equal(t.onValue('b'), true);
  assert.match(ed.prompt, /Sınır kenarlarını seçin/);
  t.onPoint([60, 5]); t.finish();
  t.onPoint([9, 0]);
  assert.ok(near(doc.items.get(a).e.endPoint.x, 60)); // x = 30 sınır değil
  assert.ok(doc.items.has(b1));
});

let hasEzdxf = true;
try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { hasEzdxf = false; }

test('DXF 2004: elips/spline kesicili kırpma ve 180°+ yay ucu uzatma ezdxf recover denetiminden hatasız geçer', { skip: !hasEzdxf && 'ezdxf yok' }, () => {
  const doc = new CadDocument();
  const [el] = doc.addEntities('x', [EL(0, 0, 20, 0, 0.5)]);
  const [h] = doc.addEntities('x', [L(-40, 5, 40, 5)]);
  doc.addEntities('x', [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 15 }]);
  const [pl] = doc.addEntities('x', [{ type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 100, bulge: 0 }, { x: 10, y: 100, bulge: Math.tan(Math.PI / 8) }, { x: 20, y: 110, bulge: 0 }] }]);
  doc.addEntities('x', [L(5, 110, 5, 125)]);
  const ch = [];
  const re = trimAt(doc.items.get(el).e, 20, 0, edgesFor(doc, el));
  ch.push({ id: el, before: doc.items.get(el).e, after: null }, ...re.add.map((e, i) => ({ id: 9e8 + i, before: null, after: e })));
  const rh = trimAt(doc.items.get(h).e, 0, 5, edgesFor(doc, h));
  ch.push({ id: h, before: doc.items.get(h).e, after: null }, ...rh.add.map((e, i) => ({ id: 9e8 + 10 + i, before: null, after: e })));
  ch.push({ id: pl, before: doc.items.get(pl).e, after: extendAt(doc.items.get(pl).e, 20, 110, collectEdges(doc, { exclude: pl })).e });
  doc.commit('kırp/uzat', ch);
  const file = path.join(os.tmpdir(), `voltcad-trimmodes-review-${process.pid}.dxf`);
  fs.writeFileSync(file, writeDxf2004(doc));
  const py = `import ezdxf,sys,json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
msp = doc.modelspace()
el = [e for e in msp if e.dxftype() == "ELLIPSE"][0]
pl = [e for e in msp if e.dxftype() == "LWPOLYLINE"][0]
print(json.dumps({"errors": [str(x.message) for x in auditor.errors], "el": [el.dxf.start_param, el.dxf.end_param], "pl": [list(p) for p in pl.get_points("xyb")]}))`;
  const a = JSON.parse(execFileSync('python3', ['-c', py, file]).toString());
  fs.unlinkSync(file);
  assert.deepEqual(a.errors, []);
  const t = Math.atan2(Math.sqrt(175 / 3) / 10, Math.sqrt(500 / 3) / 20);
  // elipsi y = 5 doğrusu t = π/6'da (sin t = 5/10), çember t'de keser: (20, 0) çevresindeki [2π − t, π/6] aralığı silinir
  assert.ok(near(a.el[0], Math.PI / 6, 1e-9) && near(a.el[1], 2 * Math.PI - t, 1e-9), JSON.stringify(a.el));
  assert.ok(near(a.pl[1][2], Math.tan((210 * Math.PI) / 180 / 4), 1e-9) && near(a.pl[2][0], 5, 1e-9));
});
