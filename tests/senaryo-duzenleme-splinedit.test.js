// SPLINEDIT ve OOPS: komut satırından, her adımdan sonra geri al / yinele tam. Belge: docs/features/duzenleme-secenekleri.md, undo.md
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, snap, check } from './senaryo/surucu.mjs';
import { fitSpline } from '../src/cmdgeom.js';
import { curveOf, nurbsOf, nearestParam } from '../src/curves.js';
import { newId } from '../src/editor.js';

const FIT = [[0, 0], [10, 8], [22, 3], [30, 12]];
const fit = (P = FIT, o = {}) => ({ type: 'SPLINE', layer: '0', colorIndex: 256, flag: 8 | (o.closed ? 1 : 0), ...fitSpline(P, o), weights: [], fitPoints: P.map(([x, y]) => ({ x, y, z: 0 })), numberOfFitPoints: P.length });
const cv = (P = FIT) => ({ type: 'SPLINE', layer: '0', colorIndex: 256, flag: 8, degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], controlPoints: P.map(([x, y]) => ({ x, y, z: 0 })), weights: [1, 1, 1, 1], fitPoints: [] });
function make(...ents) {
  const R = rig(), { doc, ed } = R, ids = ents.map((e) => { const id = newId(); doc.commit('ekle', [{ id, before: null, after: e }]); return id; });
  const s0 = snap(doc), n0 = doc.undoStack.length;
  return { ...R, ids, E: (i = 0) => doc.items.get(ids[i])?.e,
    go(...seq) { for (const s of seq) { if (Array.isArray(s)) ed.tool.onPoint(s); else ed.input(s); } return this; },
    run(...seq) { ed.sel.clear(); ed.sel.add(ids[0]); ed.selectionChanged(); return this.go('SPLINEDIT', ...seq); },
    exact() { const s1 = snap(doc); assert.equal(check(doc), null); while (doc.undoStack.length > n0) doc.undo(); assert.equal(snap(doc), s0); while (doc.redoStack.length) doc.redo(); assert.equal(snap(doc), s1); return this; } };
}
/** a eğrisinin noktalarının b eğrisine en büyük uzaklığı */
const curveDiff = (a, b) => { const A = curveOf(a), B = curveOf(b); let m = 0; for (let i = 0; i <= 60; i++) { const p = A.ev(A.t0 + ((A.t1 - A.t0) * i) / 60); m = Math.max(m, nearestParam(B, p[0], p[1]).d); } return m; };
const ends = (e) => { const C = curveOf(e); return [C.ev(C.t0), C.ev(C.t1)]; };
const dir = (e, end) => { const C = curveOf(e), h = (C.t1 - C.t0) * 1e-5, [a, b] = end ? [C.ev(C.t1 - h), C.ev(C.t1)] : [C.ev(C.t0), C.ev(C.t0 + h)]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);

test('Kapat / Aç: uydurma eğrisi noktalardan geçer; denetim noktalı eğri biçimini korur, kapanış teğettir', () => {
  const r = make(fit()); r.run('C', 'X');
  assert.equal(r.E().flag & 1, 1); assert.equal(r.E().fitPoints.length, 4);
  for (const [x, y] of FIT) { const C = curveOf(r.E()); assert.ok(Math.min(...Array.from({ length: 4001 }, (_, i) => { const p = C.ev(C.t0 + ((C.t1 - C.t0) * i) / 4000); return Math.hypot(p[0] - x, p[1] - y); })) < 0.02); }
  near(dir(r.E(), 0), dir(r.E(), 1), 1e-3);
  r.run('O', 'X'); assert.ok(curveDiff(r.E(), fit()) < 1e-6, 'aç: ilk eğri geri gelir'); r.exact();
  const c = make(cv()); c.run('C', 'X'); assert.equal(c.E().flag & 1, 1); near(dir(c.E(), 0), dir(c.E(), 1), 1e-3);
  const [p, q] = ends(c.E()); near(p[0], q[0]); near(p[1], q[1]); assert.ok(curveDiff(cv(), c.E()) < 1e-5);
  c.run('O', 'X'); assert.ok(curveDiff(c.E(), cv()) < 1e-6); assert.equal(c.E().flag & 1, 0); c.exact();
});

test('Uydurma verisi: ekle, taşı, sil, teğet, temizle', () => {
  const r = make(fit());
  r.run('F', 'A', [10, 8], [15, 9], '', 'M', 'N', [16, 10], 'X', 'X', 'X');
  assert.deepEqual(r.E().fitPoints.map((p) => [p.x, p.y]), [[0, 0], [10, 8], [15, 9], [16, 10], [30, 12]]);
  r.exact();
  const d = make(fit()); d.run('F', 'D', [22, 3], '', 'X', 'X'); assert.equal(d.E().fitPoints.length, 3); d.exact();
  const g = make(fit()); g.run('F', 'T', '90', '0', 'X', 'X'); near(dir(g.E(), 0), Math.PI / 2, 1e-3); near(dir(g.E(), 1), 0, 1e-3); g.exact();
  const p = make(fit()); p.run('F', 'P', 'X'); assert.equal(p.E().fitPoints.length, 0); assert.ok(curveDiff(p.E(), fit()) < 1e-9); p.exact();
});

test('Köşe düzenle: ekle ve derece yükselt biçimi değiştirmez; taşı, ağırlık, sil', () => {
  const r = make(cv()), C = curveOf(cv());
  r.run('E', 'A', C.ev(0.4), '', 'X', 'X'); assert.equal(r.E().controlPoints.length, 5); assert.ok(curveDiff(r.E(), cv()) < 1e-6);
  r.run('E', 'E', '6', 'X', 'X'); assert.equal(r.E().degree, 5); assert.ok(curveDiff(r.E(), cv()) < 1e-5, 'derece');
  r.exact();
  const m = make(cv()); m.run('E', 'M', 'N', [10, 20], 'X', 'W', 'S', [22, 3], '5', 'X', 'X', 'X');
  assert.deepEqual([m.E().controlPoints[1].x, m.E().controlPoints[1].y], [10, 20]); assert.deepEqual(m.E().weights, [1, 1, 5, 1]); m.exact();
  const k = make(cv()); k.run('E', 'A', C.ev(0.4), '', 'D', [10, 8], '', 'X', 'X'); assert.equal(k.E().controlPoints.length, 4); assert.equal(nurbsOf(k.E()).knots.length, 8); k.exact();
  const z = make(cv()); z.run('E', 'D', [10, 8], '', 'X', 'X'); assert.equal(z.E().controlPoints.length, 4, 'en az derece + 1 nokta kalır');
});

test('Birleştir, Ters çevir, Polyline\'a dönüştür, Geri al; kapalı periyodik eğride nokta taşımak eğriyi açmaz', () => {
  const r = make(cv(), { type: 'LINE', layer: '0', startPoint: { x: 30, y: 12, z: 0 }, endPoint: { x: 50, y: 12, z: 0 } });
  const u = r.E().uid; r.run('J', [40, 12], '', 'R', 'X'); assert.equal(r.doc.items.size, 1); assert.equal(r.E().uid, u);
  assert.deepEqual(ends(r.E()).map((p) => Math.round(p[0])), [50, 0]); r.exact();
  const p = make(cv()); p.run('P', '20'); assert.equal(p.E().type, 'LWPOLYLINE'); assert.equal(p.ed.tool, null); p.exact();
  const n = make(cv()), s = snap(n.doc); n.run('R', 'C', 'U', 'U', 'X'); assert.equal(snap(n.doc), s);
  const c = make(fit([[0, 0], [10, 10], [20, 0], [10, -10]], { closed: true })); c.run('E', 'M', [3, -3], 'X', 'X', 'X');
  const [a, b] = ends(c.E()); near(a[0], b[0]); near(a[1], b[1]); c.exact();
});

test('OOPS: son SİL geri gelir, sonraki işler korunur; çizim sırası, tutamaç, UID aynı; tek geri alma adımı', () => {
  const L = (y) => ({ type: 'LINE', layer: '0', startPoint: { x: 0, y, z: 0 }, endPoint: { x: 9, y, z: 0 } });
  const r = make(L(0), L(1), L(2)), { doc, ed, ids } = r, e1 = JSON.stringify(r.E(1));
  const erase = (...l) => { ed.sel.clear(); for (const i of l) ed.sel.add(ids[i]); ed.selectionChanged(); r.go('ERASE'); };
  erase(1); doc.addEntities('x', [L(9)]); const u = doc.undoStack.length;
  r.go('OOPS'); assert.equal(JSON.stringify(r.E(1)), e1); assert.equal(doc.order.indexOf(ids[1]), 1); assert.equal(doc.items.size, 4); assert.equal(doc.undoStack.length, u + 1); r.exact();
  r.go('OOPS'); assert.equal(doc.undoStack.length, u + 1, 'ikinci OOPS nesneyi çoğaltmaz');
  erase(0, 2); r.go('U'); r.go('OOPS'); assert.equal(doc.items.size, 4, 'geri alınan SİL sonrası çoğalma yok');
  erase(0, 1, 2); r.go('OOPS'); assert.deepEqual(doc.order.slice(0, 3), ids); assert.equal(check(doc), null);
});
