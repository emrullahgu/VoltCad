// Komut denetimi 3. bölüm: COPYM, MOCORO, EXTRIM, SPLINEDIT, -ARRAY, MULTIPLE, UCSICON, PLINEGEN, WIPEOUTFRAME, THICKNESS, IMPORT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { matchKeyword, keywordConflicts, normKw } from '../src/prompt.js';
import { gv, sv } from '../src/cmdvars.js';
import { curveOf } from '../src/curves.js';
import { fitSpline, cvSpline } from '../src/cmdgeom.js';
import { makeWipeout } from '../src/wipeout.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseDrawing as parseCore } from '../src/parsecore.js';
import { X2_SETS, sideOf, edgeSamples } from '../src/commands/express2.js';
import { closeSpline, openSpline, setTangents, addCv, setWeight } from '../src/splineedit.js';
import '../src/ext/editcmds.js';
import '../src/ext/klasikcli.js';
import { CP3_SETS } from '../src/ext/cmdparity3.js';
import '../src/ext/model3d.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/actrec.js';

const B = { layer: '0', colorIndex: 256 };
const line = (a, b, c, d) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
const circle = (x, y, r) => ({ type: 'CIRCLE', ...B, center: { x, y, z: 0 }, radius: r });
const near = (a, b, eps = 1e-6, m = '') => assert.ok(Math.abs(a - b) <= eps, `${m} ${a} ≈ ${b}`);
const P = (l) => l.map(([x, y]) => ({ x, y, z: 0 }));
const FIT = [[0, 0], [10, 10], [20, 0], [30, 10]];
const fitEnt = (pts = FIT, o = {}) => ({ type: 'SPLINE', ...B, flag: 8, ...fitSpline(pts, o), fitPoints: P(pts), numberOfFitPoints: pts.length });
const cvEnt = (pts = FIT) => ({ type: 'SPLINE', ...B, flag: 8, ...cvSpline(pts, 3), fitPoints: [], numberOfFitPoints: 0 });

function rig(ents = []) {
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [], msgs = [], prompts = [];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {} };
  const ed = new Editor({ renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt: (p) => prompts.push(p), onTool() {} });
  const R = {
    ed, doc, ids, msgs, go(...q) { for (const s of q) { if (typeof s === 'string') ed.input(s); else ed.tool.onPoint(s); } return R; }, sel(...l) { ed.sel.clear(); for (const i of l) ed.sel.add(i); return R; },
    all: (ty) => doc.order.map((id) => doc.items.get(id).e).filter((e) => !ty || e.type === ty), get prompt() { return prompts.at(-1); }, get msg() { return msgs.at(-1)?.[0]; }, idle: () => assert.equal(ed.tool, null, ed.tool?.prompt),
  };
  return R;
}
const xs = (R, ty = 'CIRCLE') => R.all(ty).map((e) => +e.center.x.toFixed(6));
const tick = () => new Promise((r) => setTimeout(r, 0));

test('seçenek kümeleri çakışmaz; AutoCAD harfleri her iki dilde seçer', () => {
  for (const [cmd, sets] of Object.entries({ X2: X2_SETS, CP3: CP3_SETS })) for (const set of sets) {
    assert.deepEqual(keywordConflicts(set), [], `${cmd}: ${set.map((k) => k.key).join('/')}`);
    for (const k of set) { const n = normKw(k); for (const lang of ['tr', 'en']) assert.equal(matchKeyword(n.enA, set, { lang })?.id, n.id, `${cmd} ${lang}: ${n.enA}`); if (n.trA) assert.equal(matchKeyword(n.trA, set, { lang: 'tr' })?.id, n.id, `${cmd} tr: ${n.trA}`); }
  }
});

test('COPYM: nokta, Yinele, Böl, Ölç, Geri al', () => {
  const R = rig([circle(0, 0, 1)]); R.sel(R.ids[0]);
  R.go('COPYM', '0,0', '10,0', 'R'); assert.deepEqual(xs(R), [0, 10, 20]);
  R.go('U'); assert.deepEqual(xs(R), [0, 10]); R.go('R'); assert.deepEqual(xs(R), [0, 10, 20]);
  R.go('U', 'U', 'D', '90,0', '3'); assert.deepEqual(xs(R), [0, 30, 60, 90]);
  R.go('U', 'M', '100,0', '40'); assert.deepEqual(xs(R), [0, 40, 80]); R.go(''); R.idle();
  R.sel(R.ids[0]).go('COPYM', '0,0', 'M', '10,0', '40'); assert.match(R.msg, /sığmıyor/); assert.equal(xs(R).length, 3);
});

test('MOCORO: taşıma bazı da götürür; döndür, ölçekle, kopya; geri alma bazı geri getirir', () => {
  const R = rig([line(0, 0, 10, 0)]); R.sel(R.ids[0]);
  const L = () => R.all('LINE')[0];
  R.go('MOCORO', '0,0', 'M', '5,5'); near(L().startPoint.x, 5); near(L().startPoint.y, 5);
  R.go('R', '90'); near(L().startPoint.x, 5); near(L().endPoint.x, 5); near(L().endPoint.y, 15);
  R.go('S', '2'); near(L().endPoint.y, 25);
  R.go('C', '15,5'); assert.equal(R.all('LINE').length, 2);
  R.go('U', 'U', 'U'); assert.equal(R.all('LINE').length, 1); near(L().endPoint.x, 15); near(L().endPoint.y, 5);
  R.go('U'); near(L().startPoint.x, 0); R.go('R', '90'); near(L().endPoint.x, 0); near(L().endPoint.y, 10); // baz yine 0,0
  R.go(''); R.idle();
});

test('MOCORO Geri al: araya başka işlem girerse nesneler silinmez', () => {
  const R = rig([line(0, 0, 10, 0)]); R.sel(R.ids[0]).go('MOCORO', '0,0', 'M', '5,0');
  R.doc.addEntities('başka', [circle(0, 0, 1)]); R.go('U'); assert.equal(R.all('LINE').length, 1); assert.match(R.msg, /başka bir değişiklik/);
});

test('EXTRIM: daire içi / dışı, polyline yanı; değmeyen ve kenarda biten nesne kalır', () => {
  const mk = () => rig([circle(0, 0, 10), line(-20, 0, 20, 0), line(0, -20, 0, 20), line(10, 0, 30, 5), line(-3, -3, 3, 3)]);
  let R = mk(); R.go('EXTRIM', [Math.SQRT1_2 * 10, Math.SQRT1_2 * 10], [2, 1]); R.idle();
  let l = R.all('LINE'); assert.equal(l.length, 6, 'iki çizgi ikişer parçaya ayrıldı, ikisi dokunulmadı');
  assert.ok(l.every((e) => Math.max(Math.hypot(e.startPoint.x, e.startPoint.y), Math.hypot(e.endPoint.x, e.endPoint.y)) > 4));
  R.doc.undo(); assert.equal(R.all('LINE').length, 4);
  R = mk(); R.go('EXTRIM', [Math.SQRT1_2 * 10, Math.SQRT1_2 * 10], [50, 1]); l = R.all('LINE'); assert.equal(l.length, 4);
  for (const e of l.slice(0, 2)) near(Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y), 20, 1e-6); // kırpılan parça çizim sırasındaki yerinde kalır
  assert.equal(R.all('CIRCLE').length, 1);
  // köşeli açık kenar: sol (üst) yan
  R = rig([{ type: 'LWPOLYLINE', ...B, flag: 0, constantWidth: 0, vertices: [[0, 0], [10, 0], [10, 10]].map(([x, y]) => ({ x, y, bulge: 0 })) }, line(5, -5, 5, 5), line(5, 5, 15, 5)]);
  R.go('EXTRIM', [3, 0], [2, 4]); l = R.all('LINE');
  assert.equal(l.length, 2); near(Math.max(l[0].startPoint.y, l[0].endPoint.y), 0); near(Math.min(l[1].startPoint.x, l[1].endPoint.x), 10);
  R.go('EXTRIM', [3, 0], [2, 4]); assert.match(R.msg, /kırpılacak nesne yok/);
  const S = edgeSamples(circle(0, 0, 10)); assert.equal(sideOf(S, [0, 0]), -sideOf(S, [0, 11]));
  // elips ve spline kenar
  R = rig([{ type: 'ELLIPSE', ...B, center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 20, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI }, line(-30, 0, 30, 0)]);
  R.go('EXTRIM', [0, 10], [1, 1]); assert.deepEqual(R.all('LINE').map((e) => +Math.min(Math.abs(e.startPoint.x), Math.abs(e.endPoint.x)).toFixed(4)), [20, 20]);
});

test('EXTRIM: kilitli katmandaki nesne kırpılmaz', () => {
  const R = rig([circle(0, 0, 10), { ...line(-20, 0, 20, 0), layer: 'K' }]); R.doc.layers.get('K').locked = true; R.doc.rebuildAll();
  R.go('EXTRIM', [0, 10], [1, 1]); assert.equal(R.all('LINE').length, 1);
});

test('-ARRAY: dikdörtgen (aralık ve birim hücre), dairesel döndürerek ve döndürmeden', () => {
  let R = rig([circle(0, 0, 1)]); R.sel(R.ids[0]).go('-ARRAY', 'R', '2', '3', '10', '20'); R.idle();
  assert.deepEqual(R.all('CIRCLE').map((e) => [e.center.x, e.center.y]), [[0, 0], [20, 0], [40, 0], [0, 10], [20, 10], [40, 10]]);
  R.doc.undo(); assert.equal(R.all().length, 1);
  R.sel(R.ids[0]).go('-ARRAY', '', '2', '2', '0;0', '5;7'); assert.deepEqual(R.all('CIRCLE').map((e) => [e.center.x, e.center.y]), [[0, 0], [5, 0], [0, 7], [5, 7]]);
  R = rig([line(10, 0, 12, 0)]); R.sel(R.ids[0]).go('-ARRAY', 'P', '0,0', '4', '', ''); let l = R.all('LINE'); assert.equal(l.length, 4); near(l[1].startPoint.y, 10); near(l[1].endPoint.y, 12);
  R = rig([line(10, 0, 12, 0)]); R.sel(R.ids[0]).go('-ARRAY', 'P', '0,0', '3', '180', 'N'); l = R.all('LINE'); near(l[1].endPoint.x - l[1].startPoint.x, 2); near(l[2].startPoint.x, -10); near(l[1].startPoint.y, 10); // çizginin baz noktası başlangıcıdır (AutoCAD)
  R = rig([circle(0, 0, 1)]); R.sel(R.ids[0]).go('-ARRAY', 'R', '30000', '30000', '1', '1'); R.idle(); assert.equal(R.all().length, 1); assert.match(R.msgs.map((m) => m[0]).join('|'), /çok büyük/i);
});

test('SPLINEDIT geometri: kapat / aç, teğet, düğüm ekleme biçimi korur, ağırlık', () => {
  const c = closeSpline(fitEnt()); assert.equal(c.flag & 1, 1);
  const C = curveOf(c); near(C.ev(C.t0)[0], C.ev(C.t1)[0]); near(C.ev(C.t0)[1], C.ev(C.t1)[1]);
  const o = openSpline(c), O = curveOf(o), W = curveOf(fitEnt()); assert.equal(o.flag & 1, 0);
  for (let i = 0; i <= 20; i++) { const a = O.ev(O.t0 + ((O.t1 - O.t0) * i) / 20), b = W.ev(W.t0 + ((W.t1 - W.t0) * i) / 20); near(a[0], b[0]); near(a[1], b[1]); }
  const k = closeSpline(cvEnt()); assert.equal(k.controlPoints.length, 7); openSpline(k).controlPoints.forEach((p, i) => { near(p.x, cvEnt().controlPoints[i].x); near(p.y, cvEnt().controlPoints[i].y); });
  const T = setTangents(fitEnt(), [0, 1], [1, 0]), d = [T.controlPoints[1].x - T.controlPoints[0].x, T.controlPoints[1].y - T.controlPoints[0].y]; near(d[0], 0); assert.ok(d[1] > 0);
  const e = cvEnt(), a = addCv(e, ...curveOf(e).ev(0.4)); assert.equal(a.controlPoints.length, 5);
  const E = curveOf(e), A = curveOf(a); for (let i = 0; i <= 20; i++) { const p = E.ev(i / 20), q = A.ev(i / 20); near(p[0], q[0], 1e-9); near(p[1], q[1], 1e-9); }
  const w = setWeight(e, 1, 5); assert.deepEqual(w.weights, [1, 5, 1, 1]); assert.equal(w.flag & 4, 4); assert.ok(curveOf(w).ev(0.3)[1] > E.ev(0.3)[1]);
  { const z = closeSpline({ ...e, controlPoints: e.controlPoints.map((p, i) => ({ ...p, z: i })) }); assert.ok(z === null || [0, 1, 2, 3].every((v) => Math.abs(z.controlPoints[v].z - v) < 1e-9), '3B eğri düzleştirilmez'); }
  // düğüm kuralı (merkezcil) kapat/aç sonrası korunur
  const s = fitEnt([[0, 0], [1, 0], [20, 5], [30, 0]], { knots: 1 }), r = openSpline(closeSpline(s)); r.controlPoints.forEach((p, i) => { near(p.x, s.controlPoints[i].x); near(p.y, s.controlPoints[i].y); });
});

test('SPLINEDIT komutu: Kapat, Geri al, uydurma ekle / sil / taşı, köşe, birleştir, polyline', () => {
  const R = rig([fitEnt()]), S = () => R.all('SPLINE')[0];
  R.go('SPE', [0, 0], 'C'); assert.equal(S().flag & 1, 1); assert.match(R.prompt, /Aç/); R.go('U'); assert.equal(S().flag & 1, 0);
  R.go('F', 'A', [30, 10], [40, 0], ''); assert.equal(S().fitPoints.length, 5); near(S().fitPoints[4].x, 40);
  R.go('D', [40, 0], ''); assert.equal(S().fitPoints.length, 4);
  R.go('M', 'S', [30, 10], [30, 20], 'X'); near(S().fitPoints[3].y, 20); near(S().controlPoints.at(-1).y, 20);
  R.go('T', '90', ''); near(S().controlPoints[1].x, 0);
  R.go('P'); assert.equal(S().fitPoints.length, 0);
  const n = S().controlPoints.length; R.go('E', 'D', [S().controlPoints[2].x, S().controlPoints[2].y], '', ''); assert.equal(S().controlPoints.length, n - 1);
  R.go('X'); R.idle();
  const Q = rig([cvEnt(), line(30, 10, 50, 10)]); Q.go('SPLINEDIT', [0, 0], 'J', '40,10', ''); assert.equal(Q.all('LINE').length, 0); near(Q.all('SPLINE')[0].controlPoints.at(-1).x, 50);
  Q.go('U'); assert.equal(Q.all('LINE').length, 1, 'birleştirme geri alındı');
  Q.go('P', '5'); Q.idle(); assert.equal(Q.all('SPLINE').length, 0); assert.equal(Q.all('LWPOLYLINE').length, 1);
});

test('MULTIPLE: komut Esc’e kadar yinelenir; Esc sonrası ve başka komutta durur', async () => {
  const R = rig(); R.go('MULTIPLE', 'CIRCLE'); assert.match(R.prompt, /DAİRE/);
  R.go('0,0', '5'); R.go('20,0', '5'); // betik hızında: ara verilmeden
  await tick(); assert.equal(R.ed.tool?.name, 'circle'); assert.equal(R.all('CIRCLE').length, 2);
  R.ed.cancel(); await tick(); R.idle(); assert.equal(R.ed._multiple, null); assert.ok(!Object.hasOwn(R.ed, 'finishTool'));
  R.go('MULTIPLE', 'C'); R.ed.run('LINE'); await tick(); assert.equal(R.ed.tool?.name, 'line'); R.ed.cancel(); await tick(); R.idle();
  R.go('MULTIPLE', 'REGENALL'); await tick(); R.idle(); assert.equal(R.ed._multiple, null, 'istemsiz komut döngüye girmez');
  R.go('MULTIPLE', 'YOKBOYLEKOMUT'); await tick(); R.idle(); assert.ok(!R.ed._multiple);
});

test('MULTIPLE ERASE: her turda yeni seçim', async () => {
  const R = rig([circle(0, 0, 5), circle(50, 0, 5)]); R.go('MULTIPLE', 'ERASE'); assert.equal(R.ed.pendingCommand, 'erase');
  R.go('5,0', ''); await tick(); assert.equal(R.all().length, 1); assert.equal(R.ed.pendingCommand, 'erase'); R.go('55,0', ''); await tick(); assert.equal(R.all().length, 0); R.ed.cancel(); await tick(); assert.equal(R.ed.pendingCommand, null);
});

test('UCSICON, WIPEOUTFRAME, THICKNESS / ELEVATION, IMPORT', () => {
  const R = rig([makeWipeout([[0, 0], [5, 0], [5, 5]], B)]), old = gv(R.ed, 'UCSICON');
  let n = 0; const ctx = new Proxy({}, { get: () => () => { n++; }, set: () => true });
  R.go('UCSICON', 'OFF'); assert.equal(gv(R.ed, 'UCSICON') & 1, 0); R.ed.drawUcsIcon(ctx, R.ed.r); assert.equal(n, 0); R.go('UCSICON', 'ON'); R.ed.drawUcsIcon(ctx, R.ed.r); assert.ok(n > 0);
  R.go('UCSICON', 'N'); assert.equal(gv(R.ed, 'UCSICON'), 1); R.go('UCSICON', 'OR'); assert.equal(gv(R.ed, 'UCSICON'), 3); sv(R.ed, 'UCSICON', old);
  assert.equal(gv(R.ed, 'WIPEOUTFRAME'), 1); R.go('WIPEOUTFRAME', '0'); assert.equal(R.all('WIPEOUT')[0]._frame, false); R.doc.undo(); assert.equal(gv(R.ed, 'WIPEOUTFRAME'), 1);
  sv(R.ed, 'THICKNESS', 4); assert.equal(gv(R.ed, 'THICKNESS'), 4); sv(R.ed, 'THICKNESS', 0); assert.throws(() => sv(R.ed, 'WIPEOUTFRAME', 3));
  R.go('IMP'); assert.match(R.prompt, /IMPORT/); R.ed.cancel();
});

test('PLINEGEN: yeni polyline çizgi tipi üretimli; DXF başlığından geri okunur', async () => {
  const R = rig(); R.go('PLINE', '0,0', '10,0', ''); assert.equal(R.all('LWPOLYLINE')[0].flag & 128, 0);
  sv(R.ed, 'PLINEGEN', 1); R.go('PLINE', '0,0', '10,0', '10,10', 'C'); assert.equal(R.all('LWPOLYLINE')[1].flag, 129); R.go('RECTANG', '0,0', '5,5'); assert.equal(R.all('LWPOLYLINE')[2].flag, 129);
  const txt = writeDxf2004(R.doc), lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const s = typeof txt === 'string' ? txt : txt.text ?? txt.dxf, buf = Buffer.from(s, 'latin1'), d = new CadDocument(); d.load(parseCore(lib, { Dwg_File_Type, Dwg_Object_Type }, 'a.dxf', buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)), 'a.dxf');
  assert.equal(d.header.PLINEGEN, 1); assert.equal(d.items.get(d.order[1]).e.flag & 128, 128);
});

test('LWPOLYLINE bayrağı DXF açılışında korunur: çizgi tipi üretimi ve ters normalli AÇIK polyline', async () => {
  const d0 = new CadDocument(), pl = (flag, z) => ({ type: 'LWPOLYLINE', ...B, flag, constantWidth: 0, extrusionDirection: { x: 0, y: 0, z }, vertices: [[0, 0], [10, 0], [10, 10]].map(([x, y]) => ({ x, y, bulge: 0 })) });
  const want = [[0, 1], [0, -1], [1, 1], [1, -1], [128, 1], [129, -1]]; d0.addEntities('x', want.map((w) => pl(...w)));
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/'), out = writeDxf2004(d0), buf = Buffer.from(typeof out === 'string' ? out : out.text ?? out.dxf, 'latin1');
  const d = new CadDocument(); d.load(parseCore(lib, { Dwg_File_Type, Dwg_Object_Type }, 'a.dxf', buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)), 'a.dxf');
  assert.deepEqual(d.order.map((i) => d.items.get(i).e.flag), want.map((w) => w[0]));
});

test('TIME sayacı DWG yerinde kayıt imzasını değiştirmez; başlık değişikliği değiştirir', async () => {
  const { docRestSig } = await import('../src/dwg/inplace/plan.js'), { timeOf } = await import('../src/ext/cmdparity.js');
  const R = rig([line(0, 0, 1, 1)]), a = docRestSig(R.doc); timeOf(R.doc).updated = 12345; timeOf(R.doc).acc += 60000; assert.equal(docRestSig(R.doc), a);
  sv(R.ed, 'PLINEGEN', 1); assert.notEqual(docRestSig(R.doc), a);
});
