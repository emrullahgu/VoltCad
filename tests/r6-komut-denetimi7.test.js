// Komut denetimi, üçüncü inceleme: OOPS ile geri alma zinciri, çizim değişkeni değişince kaydedilmemiş sayılma, köşe yuvarlamada
// çizgi tipi üretimi. Belge: docs/features/komut-denetimi.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { sv } from '../src/cmdvars.js';
import '../src/ext/editcmds.js'; // OOPS (src/oops.js)
import '../src/ext/undo.js';
import { mergeSince } from '../src/undomem.js';
import '../src/ext/cmdparity.js';
import '../src/ext/cmdparity2.js';
import '../src/ext/cmdparity3.js';
import '../src/ext/cmdparity4.js';
import '../src/ext/actrec.js';

const B = { layer: '0', colorIndex: 256 };
const line = (a, b, c, d) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
const poly = (pts, flag) => ({ type: 'LWPOLYLINE', ...B, flag, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
function rig(ents = []) {
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [], msgs = [];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {} };
  const ed = new Editor({ renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt() {}, onTool() {} });
  const R = { ed, doc, ids, msgs, go(...q) { for (const s of q) { if (typeof s === 'string') ed.input(s); else ed.tool?.onPoint(s); } return R; }, sel(...l) { ed.sel.clear(); for (const i of l) ed.sel.add(i); return R; }, all: () => doc.order.map((id) => doc.items.get(id).e) };
  return R;
}

test('OOPS: geri alınmış SİL’in nesnesini diriltmez', () => {
  const R = rig([line(0, 0, 1, 1)]);
  R.sel(R.ids[0]).go('ERASE'); R.doc.undo(); R.doc.undo(); assert.equal(R.doc.order.length, 0, 'çizim de geri alındı');
  R.go('OOPS'); assert.equal(R.doc.order.length, 0); assert.equal(R.doc.redoStack.length, 2, 'yineleme yığını korunur');
  R.doc.redo(); R.doc.redo(); assert.equal(R.doc.order.length, 0); R.go('OOPS'); assert.deepEqual(R.doc.order, R.ids, 'yinelenen SİL yeniden OOPS edilebilir');
});

test('OOPS: SİL geri alınınca bir önceki silme, OOPS geri alınınca aynı silme geçerlidir', () => {
  const R = rig([line(0, 0, 1, 1), line(2, 0, 3, 1)]), [a, b] = R.ids;
  R.sel(a).go('ERASE'); R.sel(b).go('ERASE'); R.doc.undo(); assert.deepEqual(R.doc.order, [b]);
  R.go('OOPS'); assert.deepEqual(R.doc.order, [a, b]);
  R.doc.undo(); assert.deepEqual(R.doc.order, [b]); R.go('OOPS'); assert.deepEqual(R.doc.order, [a, b]);
  R.go('OOPS'); assert.deepEqual(R.doc.order, [a, b]);
});

test('OOPS: UNDO grubu ve çok adımlı komut tek adımda birleşince silme kaydı da geri alma ile yürür', () => {
  const R = rig(), n = () => R.doc.order.length;
  R.go('UNDO', 'BE', 'LINE', '0,0', '10,0', '', 'ERASE', 'L', '', 'UNDO', 'E', 'U'); assert.equal(n(), 0); assert.equal(R.doc.redoStack.length, 1);
  R.go('OOPS'); assert.equal(n(), 0, 'çizimi geri alınan nesne dirilmez'); assert.equal(R.doc.redoStack.length, 1, 'yineleme yığını korunur');
  R.doc.redo(); assert.equal(n(), 0); R.go('OOPS'); assert.equal(n(), 1, 'yinelenen gruptaki SİL geçerlidir');
  for (const flat of [false, true]) {
    const Q = rig([line(0, 0, 1, 1), line(2, 0, 3, 1), line(4, 0, 5, 1), line(6, 0, 7, 1)]), [a, b, c, d] = Q.ids;
    Q.sel(a).go('ERASE'); const st = Q.doc.undoStack, top = st.at(-1);
    if (!flat) Q.go('UNDO', 'BE');
    Q.sel(b).go('ERASE'); Q.sel(c).go('ERASE');
    if (flat) assert.ok(!mergeSince(Q.doc, st, top).ops, 'düz adım'); else Q.go('UNDO', 'E');
    Q.doc.undo(); assert.deepEqual(Q.doc.order, [b, c, d]);
    Q.doc.redo(); assert.deepEqual(Q.doc.order, [d]); Q.go('OOPS'); assert.deepEqual(Q.doc.order, [c, d], 'yinele: gruptaki son SİL');
    Q.doc.undo(); Q.doc.undo(); assert.deepEqual(Q.doc.order, [b, c, d]);
    Q.go('OOPS'); assert.deepEqual(Q.doc.order, [a, b, c, d], 'geri al: gruptan önceki SİL');
  }
});

test('çizimle saklanan değişken değişince çizim kaydedilmemiş sayılır; açılış ve aynı değer saymaz', () => {
  const R = rig([line(0, 0, 1, 1)]), mark = (fn) => { R.doc.dirty = false; fn(); return R.doc.dirty; };
  assert.equal(mark(() => R.go('FILL', 'OFF')), true); assert.equal(mark(() => R.go('FILL', 'OFF')), false, 'değer aynı');
  assert.equal(mark(() => R.go('PLINEGEN', '1')), true); assert.equal(mark(() => sv(R.ed, 'LIMMAX', [9, 9])), true);
  const d = new CadDocument(); d.loadNative(JSON.parse(JSON.stringify(R.doc.toNative())), 'x.vcad'); assert.equal(d.header.FILLMODE, 0); assert.equal(d.dirty, false, 'dosya açılışı değişiklik değildir');
  // paftada: başlık ortaktır, kirlenen çizimdir
  R.ed.app.doc = R.doc.paperDoc({ name: 'P', entities: [] });
  assert.equal(mark(() => R.go('QTEXT', 'ON')), true); assert.equal(mark(() => sv(R.ed, 'LIMMAX', [5, 5])), true);
});

test('FILLET / CHAMFER Polyline: çizgi tipi üretimi (128) korunur', () => {
  for (const [cmd, flag] of [['FILLET', 128], ['FILLET', 129], ['CHAMFER', 128], ['FILLET', 1]]) {
    const R = rig([poly([[0, 0], [20, 0], [20, 20]], flag)]); sv(R.ed, 'FILLETRAD', 2); sv(R.ed, 'CHAMFERA', 2); sv(R.ed, 'CHAMFERB', 2);
    R.go(cmd, 'P', [10, 0]); assert.ok(R.all()[0].vertices.length > 3); assert.equal(R.all()[0].flag, flag, cmd);
  }
});

test('REVCLOUD Dikdörtgen: kenarlar döndürülmüş UCS eksenlerine paraleldir', () => {
  const a = Math.PI / 6, R = rig(), at = (u, v) => [3 + u * Math.cos(a) - v * Math.sin(a), 4 + u * Math.sin(a) + v * Math.cos(a)];
  R.ed.setUcs({ o: [3, 4], a }); R.go('REVCLOUD', 'A', '5', 'D', at(1, 2), at(41, 22));
  const has = (p) => R.all()[0].vertices.some((v) => Math.hypot(v.x - p[0], v.y - p[1]) < 1e-9);
  for (const p of [at(1, 2), at(41, 2), at(41, 22), at(1, 22)]) assert.ok(has(p), p.join());
  R.go('REVCLOUD', 'D', at(0, 0), at(9, 0)); assert.equal(R.all().length, 1, 'alanı sıfır dikdörtgen'); assert.ok(R.msgs.at(-1)[1]); R.ed.cancel(true);
});

test('REVCLOUD Dikdörtgen: ülke koordinatlarında döndürülmüş UCS ile de sıfır alan reddedilir', () => {
  for (let d = 5; d < 90; d += 7) {
    const a = (d * Math.PI) / 180, o = [512345.12, 4456789.34], R = rig(), at = (u, v) => [o[0] + u * Math.cos(a) - v * Math.sin(a), o[1] + u * Math.sin(a) + v * Math.cos(a)];
    R.ed.setUcs({ o, a }); R.go('REVCLOUD', 'D', at(3.3, 7.1), at(43.3, 7.1)); assert.equal(R.all().length, 0, `${d}°`); assert.ok(R.msgs.at(-1)[1]); R.ed.cancel(true);
  }
});
