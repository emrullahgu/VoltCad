// 3B görünümde seçim (src/pick3d.js, src/ext/pick3d.js): parça → nesne kimliği, ışın / kenar seçimi, vurgu, köşeden nokta verme.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CadDocument } from '../src/document.js';
import { collect3D } from '../src/view3d.js';
import '../src/ext/solid3d.js';
import { primitiveEntity } from '../src/ext/solid3dcmds.js';
import { ownerOf, pickObject, highlightLines, eachOwned } from '../src/pick3d.js';
import { clickMode, givePoint } from '../src/ext/pick3d.js';
import { gripSelection, moveGrip, projectGrips, gripDistance, attachGrips } from '../src/grip3d.js';
import { solidInfo } from '../src/kernel3d/api.js';

const box = (x, y, z, s) => ({ type: 'LWPOLYLINE', layer: '0', flag: 1, elevation: z, thickness: s, vertices: [[x, y], [x + s, y], [x + s, y + s], [x, y + s]].map(([a, b]) => ({ x: a, y: b, bulge: 0 })) });
const line = (a, b) => ({ type: 'LINE', layer: '0', startPoint: { x: a[0], y: a[1], z: a[2] }, endPoint: { x: b[0], y: b[1], z: b[2] } });
const col = () => '#ffffff';

test('3B tutamaç: UTM, dik ve perspektif izdüşümde eksen boyunca uzaklık', () => {
  const p = new THREE.Vector3(500000, 4400000, 100);
  for (const camera of [new THREE.PerspectiveCamera(45, 4 / 3, 0.1, 1000), new THREE.OrthographicCamera(-40, 40, 30, -30, 0.1, 1000)]) {
    camera.position.copy(p).add(new THREE.Vector3(30, -45, 60));
    camera.up.set(0, 0, 1);
    camera.lookAt(p);
    const start = projectGrips(camera, p.toArray(), 800, 600);
    for (const [i, axis] of start.axes.entries()) {
      for (const d of [-12, 18]) {
        const q = p.clone().setComponent(i, p.getComponent(i) + d).project(camera);
        const dx = (q.x + 1) * 400 - start.x, dy = (1 - q.y) * 300 - start.y;
        assert.ok(Math.abs(gripDistance(axis, dx, dy) - d) < 1e-7);
      }
    }
    camera.position.copy(p).add(new THREE.Vector3(0, 0, 60));
    camera.up.set(0, 1, 0);
    camera.lookAt(p);
    assert.equal(projectGrips(camera, p.toArray(), 800, 600).axes[2], null);
  }
});

test('3B tutamaç: kilit, seçim değişikliği, tek geri alma, katı ve çizgi birlikte taşınır', () => {
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('x', [primitiveEntity('box', { dx: 2, dy: 3, dz: 4 }, [0, 0, 0], { props: { layer: '0' } }), line([0, 0, 0], [2, 0, 1])]);
  const ed = { doc, sel: new Set([a, b]) }, selected = gripSelection(ed, doc);
  const n = doc.undoStack.length;
  doc.layers.get('0').locked = true;
  assert.equal(moveGrip(ed, doc, selected, [0, 0, 4]), null);
  doc.layers.get('0').locked = false;
  ed.sel.delete(b);
  assert.equal(moveGrip(ed, doc, selected, [0, 0, 4]), null);
  ed.sel.add(b);
  assert.equal(moveGrip(ed, doc, selected, [0, 0, 0]), null);
  assert.equal(doc.undoStack.length, n);
  assert.ok(moveGrip(ed, doc, selected, [0, 0, 4]).ok);
  assert.equal(doc.undoStack.length, n + 1);
  const info = solidInfo(doc.items.get(a).e);
  assert.ok(info.closed);
  assert.equal(info.volume, 24);
  assert.equal(info.area, 52);
  assert.deepEqual(info.centroid, [1, 1.5, 6]);
  assert.equal(doc.items.get(b).e.endPoint.z, 5);
  assert.equal(moveGrip(ed, doc, selected, [0, 0, 4]), null, 'eski sürükleme tekrar uygulanamaz');
  doc.undo();
  assert.equal(doc.items.get(b).e.endPoint.z, 1);
  assert.deepEqual(solidInfo(doc.items.get(a).e).centroid, [1, 1.5, 2]);
});

test('3B tutamaç: işaretçi önizlemesi, Esc, yakalama kaybı ve bırakma', () => {
  const doc = new CadDocument(), ids = doc.addEntities('x', [line([0, 0, 0], [2, 0, 0])]);
  const ed = { doc, sel: new Set(ids), app: { in3D: true }, r: {} };
  const D = new EventTarget();
  D.defaultView = new EventTarget();
  D.createElement = () => ({
    style: {}, children: [], append(child) { this.children.push(child); }, remove() {},
    setPointerCapture() { this.captured = true; }, hasPointerCapture() { return this.captured; }, releasePointerCapture() { this.captured = false; },
  });
  const container = D.createElement();
  container.ownerDocument = D;
  const camera = new THREE.OrthographicCamera(-40, 40, 30, -30, 0.1, 1000);
  camera.position.z = 50;
  const hi = new THREE.Group();
  const v = { container, doc, camera, canvas: { clientWidth: 800, clientHeight: 600 }, clip: { on: false }, render() { grips.draw(); } };
  const grips = attachGrips(v, () => ed, hi);
  try {
    grips.sync([0, 0, 0, 2, 0, 0], true);
    const button = container.children[0].children[1];
    const ev = { pointerId: 1, button: 0, clientX: 100, clientY: 50, preventDefault() {} };
    const drag = () => {
      button.onpointerdown(ev);
      button.onpointermove({ ...ev, clientX: 130 });
      assert.equal(hi.position.x, 3);
      assert.equal(doc.items.get(ids[0]).e.startPoint.x, 0);
    };
    drag();
    D.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    assert.equal(hi.position.x, 0);
    button.onpointerup(ev);
    drag();
    button.onlostpointercapture(ev);
    assert.equal(hi.position.x, 0);
    drag();
    button.onpointerup(ev);
    assert.equal(doc.items.get(ids[0]).e.startPoint.x, 3);
    assert.equal(doc.undoStack.length, 2);
  } finally { grips.dispose(); }
});
/** (x,y,z) noktasına bakan kamera ve o noktanın ekran konumunda sorgu */
function query(eye, at, p, x = {}) {
  const c = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 1e5); c.up.set(0, 0, 1); c.position.set(...eye); c.lookAt(...at); c.updateMatrixWorld();
  const s = new THREE.Vector3(...p).project(c), W = 800, H = 600;
  const a = new THREE.Vector3(s.x, s.y, -1).unproject(c), b = new THREE.Vector3(s.x, s.y, 0.5).unproject(c);
  return { m: new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).elements, W, H, mx: ((s.x + 1) / 2) * W, my: ((1 - s.y) / 2) * H, o: a.toArray(), d: b.sub(a).normalize().toArray(), ...x };
}

test('öndeki yüz seçilir; arkadaki gizlidir, tel kafeste kenar seçilir', () => {
  const doc = new CadDocument();
  const [near, far, ln] = doc.addEntities('x', [box(0, 0, 0, 10), box(0, 40, 0, 10), line([-20, 5, 30], [30, 5, 30])]);
  const D = collect3D(doc, col), eye = [5, -60, 5], at = [5, 0, 5];
  assert.equal(pickObject(D, query(eye, at, [5, 0, 5])).id, near);
  assert.equal(pickObject(D, query(eye, at, [5, 0, 5], { wire: true })), null, 'tel kafeste yüzün içi boş');
  assert.equal(pickObject(D, query(eye, at, [5, 40, 5], { keep: (p) => p[1] > 20 })).id, far, 'kesitle gizlenen yüz atlanır');
  assert.equal(pickObject(D, query(eye, at, [10, 0, 5])).id, near, 'kenar');
  assert.equal(pickObject(D, query(eye, at, [8, 5, 30])).id, ln, 'çizgi');
  assert.equal(pickObject(D, query(eye, at, [25, 0, -15])), null, 'boşluk');
});

test('sahiplik: katı, blok içeriği başvurunun kimliğiyle; UTM; vurgu yalnız seçilenden', () => {
  const doc = new CadDocument(), U = [500000, 4400000];
  doc.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [box(0, 0, 0, 10), line([0, 0, 20], [10, 0, 20])] });
  const [ins, sol] = doc.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: U[0], y: U[1], z: 0 } }, primitiveEntity('box', { dx: 10, dy: 10, dz: 10 }, [U[0] + 30, U[1], 0], { layer: '0' })]);
  const D = collect3D(doc, col), eye = [U[0] + 20, U[1] - 80, 40], at = [U[0] + 20, U[1], 5];
  assert.equal(pickObject(D, query(eye, at, [U[0] + 5, U[1], 5])).id, ins);
  const h = pickObject(D, query(eye, at, [U[0] + 35, U[1], 5]));
  assert.equal(h.id, sol); assert.ok(Math.abs(h.p[1] - U[1]) < 1e-4);
  let n = 0; for (const a of [...D.faces.values(), ...D.edges.values(), ...D.lines.values()]) { assert.ok(Object.keys(a).length === a.length); for (let i = 0; i < a.length; i += 3) { n++; assert.equal(ownerOf(a, i), a[i] < U[0] + 20 ? ins : sol); } }
  assert.ok(n > 50);
  const L = highlightLines(D, new Set([sol]));
  assert.ok(L.pts.length >= 72); for (let i = 0; i < L.pts.length; i += 3) assert.ok(L.pts[i] >= U[0] + 30);
  let c = 0; eachOwned(D.faces, new Set([ins]), (a, i, j) => { c += j - i; }); assert.ok(c > 0 && c % 9 === 0);
});

test('tıklamanın anlamı: seçim, nokta; köşe komuta x, y, z olarak gider', () => {
  assert.equal(clickMode(null), null);
  assert.equal(clickMode({ tool: null }), 'select');
  const got = [], ed = { tool: { name: 'm', onPoint: (p) => got.push(p) }, r: {} };
  assert.equal(clickMode(ed), 'point'); givePoint(ed, { x: 1, y: 2, z: 3 }); assert.deepEqual(got, [[1, 2, 3]]);
  assert.equal(clickMode({ tool: { name: 'pan', onPoint() {} }, r: {} }), null);
});
