// Kod okumasında bulunan düzenleme kusurları: kapalı eğride iç öteleme, kapalı spline'da köşe silme, OOPS yolları, gereksiz ölçü kaydı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, snap, check } from './senaryo/surucu.mjs';
import { offsetEntities } from '../src/offset2d.js';
import { curveOf, nearestParam, nurbsOf } from '../src/curves.js';
import { fitSpline } from '../src/cmdgeom.js';
import { cvForm, deletePoint, editPoints } from '../src/splineedit.js';
import { applyGripOption } from '../src/grips.js';
import { CadDocument } from '../src/document.js';
import { newId } from '../src/editor.js';
import { CommandEngine } from '../src/cmdengine.js';
import { setHost } from '../src/ext-api.js';
import { _blockDialog } from '../src/ext/blocks.js';
import { commitBlocks } from '../src/block/core.js';
import { dimAssocAfterCommit } from '../src/dimassoc.js';

const xyz = ([x, y]) => ({ x, y, z: 0 });
const line = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });

/** İç öteleme tek ve kapalı; hiçbir noktası kaynağa d'den yakın değil */
function closedOffset(e, d, x, y, name) {
  const r = offsetEntities(e, d, x, y), C = curveOf(e);
  assert.equal(r.length, 1, name); assert.equal(r[0].flag & 1, 1, `${name}: kapalı değil`);
  const K = curveOf(r[0]), a = K.ev(K.t0), b = K.ev(K.t1);
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6, `${name}: boşluk`);
  for (let i = 0; i <= 300; i++) { const p = K.ev(K.t0 + ((K.t1 - K.t0) * i) / 300), g = nearestParam(C, p[0], p[1]).d; assert.ok(g > d * 0.99, `${name}: ${g}`); }
}
test('ÖTELE: eğrilik yarıçapını aşan iç öteleme, başlangıç parametresi nerede olursa olsun kapalıdır', () => {
  for (let k = 0; k < 24; k++) {
    const a = (k * Math.PI) / 12 + (k % 2) * 0.013;
    closedOffset({ type: 'ELLIPSE', layer: '0', center: xyz([0, 0]), majorAxisEndPoint: xyz([100, 0]), axisRatio: 0.5, startAngle: a, endAngle: a + 2 * Math.PI }, 30, 0, 0, `elips ${a}`);
  }
});
test('ÖTELE: kapalı spline, uç noktası dikişin iki yanında da olsa iç ötelemesi kapalıdır', () => {
  const N = 200;
  for (const k of [0, 10, 24, 25, 26, 27, 50, 100, 125, 126, 150, 175]) { // elips biçimli eğri; dikiş geçerliliğin bittiği yerin hemen iki yanından da geçer
    const P = Array.from({ length: 24 }, (_, i) => { const a = (i * Math.PI) / 12 + (k * Math.PI) / N; return [100 * Math.cos(a), 50 * Math.sin(a)]; });
    const e = { type: 'SPLINE', layer: '0', flag: 9, ...fitSpline(P, { closed: true }), weights: [], fitPoints: [] };
    closedOffset(e, 30, 0, 0, `spline ${k}`);
  }
});

const CP = Array.from({ length: 10 }, (_, i) => [30 * Math.cos((i * Math.PI) / 5), 20 * Math.sin((i * Math.PI) / 5)]);
const fitOnly = () => ({ type: 'SPLINE', layer: '0', colorIndex: 256, flag: 9, degree: 3, knots: [], controlPoints: [], weights: [], fitPoints: CP.map(xyz), numberOfFitPoints: 10 });
const closedCv = (n = 11, z = 0) => { const c = CP.slice(0, n - 1).map(([x, y], i) => ({ x, y, z: z * i })); c.push({ ...c[0] }); return { type: 'SPLINE', layer: '0', colorIndex: 256, flag: 9, degree: 3, knots: [0, 0, 0, ...Array.from({ length: n - 2 }, (_, i) => i), n - 3, n - 3, n - 3], controlPoints: c, weights: [], fitPoints: [] }; };
const put = (R, e) => { const id = newId(); R.doc.commit('ekle', [{ id, before: null, after: e }]); return id; };
function spl(R, id, ...seq) { const { ed } = R; ed.sel.clear(); ed.sel.add(id); ed.selectionChanged(); for (const s of ['SPLINEDIT', ...seq]) { if (Array.isArray(s)) ed.tool.onPoint(s); else ed.input(s); } }

test('Kapalı spline: her denetim noktası silinebilir, eğri kapalı kalır, öteki noktalar yerinde; en az üç ayrı nokta kalır', () => {
  const src = closedCv(11, 1), w = { ...closedCv(), flag: 13, weights: [2, 1, 1, 3, 1, 1, 1, 1, 1, 1, 2] };
  for (const e of [src, w]) for (let i = 0; i < 10; i++) {
    const r = deletePoint(e, false, i); assert.ok(r, String(i));
    const N = nurbsOf(r), W = nurbsOf(e).w.slice(0, -1);
    assert.equal(r.controlPoints.length, 10); assert.equal(r.knots.length, 14); assert.equal(r.flag & 1, 1);
    assert.ok(r.knots.every((v, j) => !j || v >= r.knots[j - 1]));
    assert.deepEqual(editPoints(r, false), e.controlPoints.slice(0, -1).filter((_, j) => j !== i), `z dahil ${i}`);
    W.splice(i, 1); assert.deepEqual(N.w, [...W, W[0]]);
    const C = curveOf(r), a = C.ev(C.t0), b = C.ev(C.t1); assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9);
  }
  let e = src; for (let r; (r = deletePoint(e, false, 0)); e = r);
  assert.equal(e.controlPoints.length, 4);
});

test('Spline tutamacı, köşe ekle: z eğriyle birlikte bölünür, öteki noktalarınki kaymaz', () => {
  for (const weights of [[], [1, 2, 1, 3, 1, 1]]) {
    const P = [0, 10, 20, 30, 40, 50].map((x, i) => ({ x, y: (i % 2) * 10, z: x })); // z = x: eğrinin her noktasında ve her denetim noktasında
    const e = { type: 'SPLINE', layer: '0', flag: 8, degree: 3, controlPoints: P, knots: [0, 0, 0, 0, 1, 2, 3, 3, 3, 3], weights, fitPoints: [] };
    for (let i = 0; i < 6; i++) {
      const c = structuredClone(e); assert.ok(applyGripOption(c, `c${i}`, 'refine', [P[i].x, P[i].y]), String(i));
      assert.equal(c.controlPoints.length, 7); for (const q of c.controlPoints) assert.ok(Math.abs(q.z - q.x) < 1e-9, `${i}: ${q.x} / ${q.z}`);
    }
  }
});

test('SPLINEDIT köşe: uydurma verisi ancak ilk başarılı düzenlemeyle, aynı adımda düşer', () => {
  for (const key of ['D', 'M', 'W']) {
    const R = rig(), id = put(R, fitOnly()), s0 = snap(R.doc), n = R.doc.undoStack.length;
    spl(R, id, 'E', key, ...(key === 'D' ? [''] : ['X']), 'X', 'X');
    assert.ok(snap(R.doc) === s0, `${key}: vazgeçilince değişmez`); assert.equal(R.doc.undoStack.length, n);
  }
  const q = editPoints(cvForm(fitOnly()), false);
  for (const [key, ...seq] of [['D', [q[4].x, q[4].y], ''], ['M', 'S', [q[4].x, q[4].y], [1, 2], 'X'], ['W', 'S', [q[4].x, q[4].y], '4', 'X']]) {
    const R = rig(), id = put(R, fitOnly()), s0 = snap(R.doc), n = R.doc.undoStack.length;
    spl(R, id, 'E', key, ...seq, 'X', 'X');
    const e = R.doc.items.get(id).e;
    assert.equal(R.doc.undoStack.length, n + 1, `${key}: tek adım`); assert.equal(e.fitPoints.length, 0);
    assert.equal(editPoints(e, false).length, q.length - (key === 'D' ? 1 : 0));
    if (key === 'M') assert.deepEqual([e.controlPoints[4].x, e.controlPoints[4].y], [1, 2]);
    if (key === 'W') assert.equal(e.weights[4], 4);
    assert.equal(check(R.doc), null); R.doc.undo(); assert.ok(snap(R.doc) === s0);
  }
});

test('OOPS: BLOCKDLG (sil / dönüştür) ve betik SİL ile silinen nesneler geri gelir', async () => {
  const el = (tag, attrs, ...kids) => { const n = { tag, attrs: attrs || {}, kids: [], append(...k) { n.kids.push(...k.flat().filter(Boolean)); }, replaceChildren() {}, classList: { add() {}, remove() {} } }; n.append(...kids); return n; };
  const all = (n) => (n && typeof n === 'object' ? [n, ...n.kids.flatMap(all)] : []), text = (n) => (typeof n === 'string' ? n : (n?.kids || []).map(text).join(''));
  for (const [i, objects] of ['retain', 'convert', 'delete'].entries()) {
    const R = rig(), { doc, ed, app } = R, [old] = doc.addEntities('eski', [line(0, 50, 9, 50)]), ids = doc.addEntities('m', [line(0, 0, 10, 0), line(0, 5, 10, 5)]), uids = ids.map((k) => doc.items.get(k).e.uid);
    ed.sel.add(old); ed.selectionChanged(); ed.input('ERASE'); // daha eski, ilgisiz SİL
    setHost({ app, editor: ed, renderer: R.renderer, doc, modelDoc: doc, h: el, toast() {}, confirm: async () => true, openDlg: (fn) => new Promise((resolve) => {
      const f = el('form'); fn(f, resolve, () => {}); const A = all(f);
      A.filter((x) => x.tag === 'input' && x.attrs.type === 'radio')[i].attrs.onchange();
      A.find((x) => x.tag === 'button' && text(x) === 'Tamam').attrs.onclick();
    }) });
    ed.sel.clear(); for (const k of ids) ed.sel.add(k);
    await _blockDialog(ed);
    assert.equal(ids.some((k) => doc.items.has(k)), objects === 'retain', objects);
    ed.input('OOPS');
    assert.deepEqual(ids.map((k) => doc.items.get(k)?.e.uid), uids, objects); assert.equal(doc.items.has(old), objects === 'retain', objects);
    assert.equal(check(doc), null);
  }
  const { doc, ed } = rig(), ids = doc.addEntities('m', [line(0, 0, 10, 0), line(0, 5, 10, 5)]);
  const eng = new CommandEngine({ doc, editor: ed, app: ed.app, lastPoint: [0, 0], prevSelection: ids });
  await eng.run(['ERASE', 'P', '']);
  assert.equal(doc.items.size, 0); ed.input('OOPS'); assert.deepEqual([...doc.order], ids);
});

test('commitBlocks işlemi döndürür', () => {
  const { doc } = rig(), b = { name: 'YENI', basePoint: xyz([0, 0]), entities: [line(0, 0, 1, 0)] };
  assert.equal(commitBlocks(doc, 'b', [{ name: 'YENI', before: null, after: b }]), doc.undoStack.at(-1));
});

test('bölünen nesneye bağlı ölçü: hiçbir başvurusu değişmediyse kayda ve sayaca girmez', () => {
  const dim = (x0, x1) => ({ type: 'DIMENSION', layer: '0', _native: true, dimensionType: 1, definitionPoint: { x: x1, y: 5, z: 0 }, subDefinitionPoint1: { x: x0, y: 0, z: 0 }, subDefinitionPoint2: { x: x1, y: 0, z: 0 }, textPoint: { x: (x0 + x1) / 2, y: 5, z: 0 }, text: '', _dimTxt: 2.5 });
  const { doc } = rig(), [a, , d1, d2] = [line(0, 0, 100, 0), line(-20, 0, -20, 30), dim(-20, 0), dim(-20, 100)].map((e) => { const id = newId(); doc.commit('ekle', [{ id, before: null, after: e }]); return id; });
  const e = doc.items.get(a).e; assert.ok(doc.items.get(d1).e._dassoc.r.filter(Boolean).length === 2);
  const part = (p, q) => { const n = structuredClone(e); delete n.handle; n.startPoint.x = p; n.endPoint.x = q; return { id: newId(), before: null, after: n }; };
  const op = doc.commit('böl', [{ id: a, before: structuredClone(e), after: null }, part(0, 40), part(60, 100)]);
  assert.ok(!op.changes.some((c) => c.id === d1), 'değişmeyen ölçü'); assert.ok(op.changes.some((c) => c.id === d2), 'öteki parçaya bağlanan ölçü');
  let n = 0; assert.deepEqual(dimAssocAfterCommit(doc, op.changes.filter((c) => c.id !== d2), { onRegen: (k) => { n += k; } }).filter((c) => c.id === d1), []); assert.equal(n, 0);
  assert.equal(check(doc), null);
});

const kotuUzaklik = (e, r, d) => { // sonucun kaynağa uzaklığının d'den en büyük sapması (sıklaştırılmış kaynak)
  const C = curveOf(e), R = curveOf(r); let m = 0;
  for (let i = 0; i <= 150; i++) { const [x, y] = R.ev(R.t0 + ((R.t1 - R.t0) * i) / 150); m = Math.max(m, Math.abs(nearestParam(C, x, y, 400).d - d)); }
  return m;
};
/** Bir köşesi keskin kapalı eğri: köşe 0'da, eğri sağa doğru şişer. a: köşedeki yarım açı (a > 90°: köşe içeri bakar) */
const koseli = (a, ox = 0, oy = 0, rot = 0) => {
  const P = [[0, 0], [60 * Math.cos(a), 60 * Math.sin(a)], [90, 70], [140, 0], [90, -70], [60 * Math.cos(a), -60 * Math.sin(a)], [0, 0]], c = Math.cos(rot), s = Math.sin(rot);
  return { type: 'SPLINE', layer: '0', colorIndex: 1, flag: 9, degree: 3, knots: [0, 0, 0, 0, 1, 2, 3, 4, 4, 4, 4], weights: P.map(() => 1), fitPoints: [], numberOfFitPoints: 0, controlPoints: P.map(([x, y]) => ({ x: ox + x * c - y * s, y: oy + x * s + y * c, z: 0 })) };
};
test('ÖTELE: başlangıcında keskin köşe olan kapalı spline köşeyi kesmez; içe ve dışa, köşenin iki türünde', () => {
  const bad = [];
  for (const [ox, oy] of [[0, 0], [-3e6, 7e6]]) for (const deg of [40, 75, 89.9, 100, 125, 150]) for (const rot of [ox ? 1 : 0]) for (const d of [1, 10]) for (const pt of [[100, 0], [400, 300], [2, 0], [-2, 0]]) {
    const e = koseli((deg * Math.PI) / 180, ox, oy, rot), q = [ox + pt[0] * Math.cos(rot) - pt[1] * Math.sin(rot), oy + pt[0] * Math.sin(rot) + pt[1] * Math.cos(rot)];
    const R = offsetEntities(e, d, ...q), m = `${deg}° d=${d} @${ox} ${pt} rot=${rot}`;
    if (R.length !== 1 || !(R[0].flag & 1)) { bad.push(`${m}: ${R.length} parça, kapalı ${R[0]?.flag & 1}`); continue; }
    const g = kotuUzaklik(e, R[0], d); if (g > 0.01 * d) bad.push(`${m}: sapma ${g.toPrecision(3)}`);
    const inside = pt[0] > 0 && pt[0] < 200, w = (z) => Math.max(...z.map((v) => v[0] * Math.cos(rot) + v[1] * Math.sin(rot))), S = (z) => { const C = curveOf(z); return Array.from({ length: 200 }, (_, i) => C.ev(C.t0 + ((C.t1 - C.t0) * i) / 199).map((v, k) => v - (k ? oy : ox))); };
    if ((w(S(R[0])) < w(S(e))) !== inside) bad.push(`${m}: ters taraf`);
  }
  assert.deepEqual(bad, []);
});
test('ÖTELE: 1. dereceden kapalı spline (dikdörtgen) köşelerde bel vermez', () => {
  const P = [[0, 0], [60, 0], [60, 40], [0, 40], [0, 0]].map(xyz), e = { type: 'SPLINE', layer: '0', colorIndex: 1, flag: 9, degree: 1, knots: [0, 0, 1, 2, 3, 4, 4], controlPoints: P, weights: P.map(() => 1), fitPoints: [], numberOfFitPoints: 0 };
  for (const d of [1, 3, 5, 12]) {
    const r = offsetEntities(e, d, 30, 20), C = curveOf(r[0]);
    assert.equal(r.length, 1);
    for (let i = 0; i <= 2000; i++) { const [x, y] = C.ev(C.t0 + ((C.t1 - C.t0) * i) / 2000); assert.ok(Math.abs(Math.min(x, 60 - x, y, 40 - y) - d) < 2e-3 * d, `d=${d} ${x},${y}`); }
  }
});
test('ÖTELE: köşesi eğrinin ortasında da olan spline (tam katlı düğüm) parça parça ötelenir; sonuç kayıttan sonra aynıdır', async () => {
  const [{ LibreDwg, Dwg_File_Type, Dwg_Object_Type }, { parseDrawing }, { writeDxf2004 }, { fileURLToPath }] = await Promise.all([import('@mlightcad/libredwg-web'), import('../src/parsecore.js'), import('../src/dxf2004.js'), import('node:url')]);
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const reopen = (doc) => { const b = Buffer.from(writeDxf2004(doc)), d = new CadDocument(); d.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'x.dxf', b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), 'x'); return d; };
  const P = [[0, 0], [20, 60], [70, 70], [90, 10], [140, 40], [150, -60], [60, -80], [20, -50], [0, 0]].map(xyz);
  const src = (flag, C) => ({ type: 'SPLINE', layer: '0', colorIndex: 1, flag, degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 2, 3, ...Array(4).fill(4)], controlPoints: C, weights: C.map(() => 1), fitPoints: [], numberOfFitPoints: 0 });
  for (const e of [src(9, P), src(8, [...P.slice(0, -1), xyz([-20, -90])])]) for (const d of [1, 8]) for (const pt of [[70, 0], [300, 300]]) {
    const r = offsetEntities(e, d, ...pt), m = `${e.flag} ${d} ${pt}`;
    assert.equal(r.length, 1, m); assert.equal(r[0].flag & 1, e.flag & 1, m);
    assert.ok(kotuUzaklik(e, r[0], d) < 0.02 * d, m);
    if (d === 1) continue;
    const D = new CadDocument(); D.addEntities('x', [r[0]]);
    const s = [...reopen(D).items.values()].map((i) => i.e).find((x) => x.type === 'SPLINE');
    assert.equal(s.flag & 1, e.flag & 1); assert.ok(kotuUzaklik(e, s, d) < 0.02 * d, `${m} kayıttan sonra`);
  }
});
