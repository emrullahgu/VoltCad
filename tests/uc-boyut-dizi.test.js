// POLYSOLID ve 3DARRAY (src/ext/solid3dmore.js, src/kernel3d/wall.js): komut satırı girdisi, analitik hacim, tek geri alma adımı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { keywordConflicts, matchKeyword } from '../src/prompt.js';
import { solidInfo, solidWorldMesh } from '../src/kernel3d/api.js';
import { checkClosed, meshBBox, meshVolume } from '../src/kernel3d/mesh.js';
import { wallMesh } from '../src/kernel3d/wall.js';
import { primitiveEntity } from '../src/ext/solid3dcmds.js';
import { KWM_SETS, polysolidCommand, array3Command, arrayRect3, arrayPolar3 } from '../src/ext/solid3dmore.js';

const P = { layer: '0', colorIndex: 256 };
const nr = (a, b, m = '', e = 1e-9) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${m} ${a} ≈ ${b}`);
function rig(ents = []) {
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [], msgs = [];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  const ed = new Editor({ renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt() {}, onTool() {}, showText() { return true; } });
  const S = () => doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === 'VSOLID');
  return { doc, ed, ids, msgs, S, go: (...q) => { for (const s of q) if (typeof s === 'string') ed.input(s); else ed.tool.onPoint(s); }, sel: (...l) => { ed.sel.clear(); for (const i of l) ed.sel.add(i); } };
}
const V = (e) => { const i = solidInfo(e); assert.ok(i.closed); return i.volume; };

test('duvar: gönyeli açık / kapalı yol, hizalama, UTM; geçersiz yollar reddedilir', () => {
  const L = [[0, 0], [10, 0], [10, 10]], o = { width: 1, height: 3 };
  nr(meshVolume(wallMesh(L, o).mesh), 20 * 3, 'ortalı: boy × genişlik × yükseklik');
  nr(meshVolume(wallMesh(L, { ...o, justify: 'left' }).mesh), 21 * 3, 'yol solda, sola dönüş: dış yan'); nr(meshVolume(wallMesh(L, { ...o, justify: 'right' }).mesh), 19 * 3);
  const Q = [[0, 0], [10, 0], [10, 8], [0, 8]];
  for (const pts of [Q, Q.slice().reverse()]) { const w = wallMesh(pts, { ...o, closed: true }).mesh; assert.ok(checkClosed(w).closed); nr(meshVolume(w), (11 * 9 - 9 * 7) * 3, 'kapalı'); }
  const U = wallMesh(L.map(([x, y]) => [x + 5e5, y + 4.4e6]), { ...o, z: 7, height: -3 }).mesh; assert.ok(checkClosed(U).closed); nr(meshVolume(U), 60, 'UTM', 1e-8); assert.deepEqual([meshBBox(U)[2], meshBBox(U)[5]], [4, 7]);
  assert.throws(() => wallMesh([[0, 0], [10, 0], [5, 0]], o), /geri dönüyor/); assert.throws(() => wallMesh([[0, 0], [10, 0], [10, 10], [5, -5]], o), /kesişiyor/);
  assert.throws(() => wallMesh([[0, 0], [10, 0], [10, 1], [0, 1]], { width: 3, height: 1 })); assert.throws(() => wallMesh([[0, 0]], o)); assert.throws(() => wallMesh(L, { width: 0, height: 1 }));
});

test('POLYSOLID komut satırından: genişlik, yükseklik, kapat, nesneden, geri al', () => {
  for (const s of KWM_SETS) { assert.deepEqual(keywordConflicts(s), []); for (const lang of ['tr', 'en']) for (const k of s) assert.equal(matchKeyword(/[A-Z]/.exec(k.key)[0], s, { lang })?.id, k.id || k.key.toLowerCase(), `${lang} ${k.key}`); }
  const R = rig();
  R.go('POLYSOLID', 'W', '1', 'H', '3', '0,0', '10,0', '10,10', ''); assert.equal(R.S().length, 1, JSON.stringify(R.msgs)); nr(V(R.S()[0]), 60);
  R.go('POLYSOLID', '0,0', '10,0', '10,8', '0,8', 'C'); nr(V(R.S()[1]), 36 * 3); R.doc.undo(); assert.equal(R.S().length, 1);
  const arc = polysolidCommand(R.doc, Array.from({ length: 65 }, (_, i) => [10 * Math.cos((i * Math.PI) / 64), 10 * Math.sin((i * Math.PI) / 64), 2]), { width: 1, height: 3 }); assert.ok(arc.ok, arc.msg); nr(V(R.S()[1]), Math.PI * 10 * 3, 'yay', 2e-3);
  assert.equal(polysolidCommand(R.doc, [[0, 0, 0], [5, 0, 1]], {}).ok, false, 'eğik yol');
});

test('3DARRAY: dikdörtgen, dairesel (döndürmeli / döndürmesiz), tek geri alma adımı, sınırlar', () => {
  const R = rig([primitiveEntity('box', { dx: 2, dy: 2, dz: 2 }, [10, -1, 0], { props: P })]), id = R.ids[0], n0 = R.doc.undoStack.length;
  R.sel(id); R.go('3DARRAY', 'R', '2', '3', '2', '5', '6', '7'); assert.equal(R.S().length, 12, JSON.stringify(R.msgs)); assert.equal(R.doc.undoStack.length, n0 + 1);
  const b = R.S().map((e) => meshBBox(solidWorldMesh(e))); nr(Math.max(...b.map((q) => q[3])), 24); nr(Math.max(...b.map((q) => q[4])), 6); nr(Math.max(...b.map((q) => q[5])), 9);
  assert.equal(new Set(R.S().map((e) => e.uid)).size, 12, 'kimlikler benzersiz'); R.doc.undo(); assert.equal(R.S().length, 1);
  R.sel(id); R.go('3DARRAY', 'P', '4', '360', 'Y', '0,0', ''); assert.equal(R.S().length, 4, JSON.stringify(R.msgs)); for (const e of R.S()) nr(V(e), 8);
  const c = R.S().map((e) => solidInfo(e).centroid.map((v) => Math.round(v * 1e6) / 1e6 + 0)); assert.deepEqual(c, [[11, 0, 1], [0, 11, 1], [-11, 0, 1], [0, -11, 1]]); R.doc.undo();
  R.sel(id); R.go('3DARRAY', 'P', '3', '180', 'N', '0,0,0', '10,0,0'); assert.equal(R.S().length, 3); // X ekseni çevresinde: merkez z −1'e iner, kutu dönmez
  nr(solidInfo(R.S()[2]).centroid[2], -1); R.doc.undo();
  assert.equal(array3Command(R.doc, [id], []).ok, false); assert.equal(arrayRect3(3, 3, 3, 1, 1, 1).length, 26); assert.equal(arrayPolar3(5, Math.PI, [0, 0, 0], [0, 0, 1]).length, 4);
  R.sel(id); const n = R.doc.undoStack.length; R.go('3DARRAY', 'R', '1000', '1000', '1', '5', '5'); assert.equal(R.doc.undoStack.length, n); assert.equal(R.ed.tool, null);
});
