// r6 — nesne seçme istemi (yakalamasız), uzak nokta önerisi, yol–nesne kesişimi, INS noktaları, pencere seçimi, koordinat girişi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { trimExtendTool } from '../src/ext/trimmodes.js';
import { offsetTool } from '../src/ext/offset2d.js';
import * as S from '../src/snaps.js';
import { osnapAt } from '../src/ext/osnap.js';
import { pathHit, snapPath, lineShape } from '../src/pathsnap.js';


const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const nearP = (p, q, eps = 1e-9) => { near(p[0], q[0], eps); near(p[1], q[1], eps); };
const UP = { x: 0, y: 0, z: 1 }, DOWN = { x: 0, y: 0, z: -1 };
const P = (x, y) => ({ x, y, z: 0 });
const B = { layer: '0', colorIndex: 256, extrusionDirection: UP };
const L = (x1, y1, x2, y2, o) => ({ type: 'LINE', ...B, startPoint: P(x1, y1), endPoint: P(x2, y2), ...o });
const C = (x, y, radius) => ({ type: 'CIRCLE', ...B, center: P(x, y), radius });
const T = (o) => ({ type: 'TEXT', ...B, startPoint: P(0, 0), textHeight: 5, text: 'MOTOR', rotation: 0, xScale: 1, ...o });
const INS = (name, x, y, o) => ({ type: 'INSERT', ...B, name, insertionPoint: P(x, y), xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
const ON = (...k) => (x) => k.includes(x);
const DEF = ON('end', 'int', 'center', 'ext'); // OSMODE 4133

function mk(ents = [], doc = new CadDocument(), s = 1) {
  const r = {
    canvas: { addEventListener() {}, focus() {}, setPointerCapture() {}, style: {} }, selection: new Set(), view: { s, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-400, -300, 400, 300], toScreen: (x, y) => [x * s, y * s], toWorld: (x, y) => [x / s, y / s], request() {}, requestOverlay() {}, invalidate() {},
  };
  const msgs = [], app = { renderer: r, doc, message: (m, e) => msgs.push([m, !!e]), prompt() {}, onTool() {}, inLayout: false };
  const ed = new Editor(app);
  ed.polar = false; ed.otrack = false; ed.osnap = true; ed.snapFilter = DEF;
  if (ents.length) doc.addEntities('t', ents);
  return { ed, doc, app, r, msgs };
}
const click = (ed, x, y) => { ed.updateCursor(x, y); ed.toolClick({ button: 0 }); };
const pt = (got, base = null) => ({ name: 'test', prompt: 'Nokta:', pts: base ? [base] : [], base: () => base, onPoint(p) { got.push([p[0], p[1]]); } });

test('nesne seçme istemi: daire kenarına tıklama merkeze yakalanmaz; Ortho ve ızgara da kaydırmaz', () => {
  const { ed, doc } = mk([C(100, 100, 50), L(0, 0, 0, 200)]);
  ed.ortho = true; ed.snapMode = true;
  ed.tool = offsetTool(ed);
  ed.tool.onValue('10');
  assert.ok(ed.picking, 'nesne seçilirken');
  click(ed, 100 + 50 * Math.cos(1), 100 + 50 * Math.sin(1));
  assert.equal(ed.picking, false, 'yan nokta istemi');
  ed.ortho = false; ed.snapMode = false;
  click(ed, 100, 100);
  const c = [...doc.items.values()].filter((i) => i.e.type === 'CIRCLE').map((i) => i.e.radius).sort((a, b) => a - b);
  assert.deepEqual(c, [40, 50]);
});

test('KIRP: Ortho ve yakalama açıkken tıklanan parça kırpılır', () => {
  const { ed, doc } = mk([C(100, 0, 50), L(0, 0, 200, 0)]);
  ed.tool = trimExtendTool(ed, 'trim'); ed.tool.start?.();
  click(ed, 100 + 50 * Math.cos(1), 50 * Math.sin(1));
  assert.ok(![...doc.items.values()].some((i) => i.e.type === 'CIRCLE'), 'daire doğruda kırpıldı');
});

test('işaretsiz araç: hitTest yakalanan noktayla çağrılsa da tıklanan yerdeki nesne bulunur; tek seferlik yakalama çalışır', () => {
  const { ed } = mk([C(100, 100, 50)]);
  const ids = [];
  ed.tool = { name: 'x', prompt: '?', onPoint(p) { ids.push(ed.hitTest(p[0], p[1], ed.tol(8))); } };
  click(ed, 150, 100.5);
  assert.notEqual(ids[0], null);
  ed.tool = { ...ed.tool, picking: true };
  ed.updateCursor(150, 101); assert.equal(ed.snap, null); assert.deepEqual(ed.cursor, [150, 101]);
});

test('uzak nokta: imleç doğrunun üzerindeyken en yakın uç / orta önerilir; NEA açıkken yakın nokta kazanır', () => {
  const { ed } = mk([L(0, 0, 200, 0)]), got = [];
  ed.tool = pt(got); ed.snapFilter = ON('end');
  click(ed, 60, 2); click(ed, 140, -3);
  assert.deepEqual(got, [[0, 0], [200, 0]]);
  ed.snapFilter = ON('end', 'mid'); ed.updateCursor(70, 1); assert.equal(ed.snap.k, 'mid');
  const sh = ed.snapShapes(70, 1, 10), nea = S.bestOf(S.collectSnaps({ x: 70, y: 1, tol: 10, kinds: new Set(['nea']), near: sh }), S.farD(10, 70)); // ek türler son en iyiyi (uzak END) geçer
  assert.equal(nea.k, 'nea');
  ed.snapFilter = ON('end'); ed.updateCursor(70, 30); assert.equal(ed.snap, null, 'nesneye değmiyorsa öneri yok');
});

test('uzak nokta Ortho, polar ve ızgaraya yenilir', () => {
  const { ed } = mk([L(0, 50, 200, 50)]);
  ed.tool = pt([], [100, 0]); ed.snapFilter = ON('end');
  ed.ortho = true; ed.updateCursor(101, 50); nearP(ed.cursor, [100, 50]); ed.ortho = false;
  ed.polar = true; ed.updateCursor(101, 52); assert.equal(ed.snap, null); near(ed.cursor[0], 100); ed.polar = false;
  ed.updateCursor(101, 50); assert.equal(ed.snap.k, 'end');
});

test('polar yolu nesneyi kesiyorsa tam kesişim; büyük koordinatta da', () => {
  for (const [ox, oy] of [[0, 0], [487654.25, 4512345.5]]) {
    const { ed, r } = mk([L(ox + 50, oy - 40, ox + 50, oy + 90)]);
    r.toWorld = (x, y) => [x + ox, y + oy]; r.toScreen = (x, y) => [x - ox, y - oy];
    ed.tool = pt([], [ox, oy]); ed.polar = true; ed.snapFilter = ON('int');
    ed.updateCursor(53, 2);
    assert.equal(ed.alignHit.kind, 'int');
    nearP(ed.cursor, [ox + 50, oy], 1e-9);
    ed.snapFilter = ON('end'); ed.updateCursor(53, 2);
    assert.equal(ed.alignHit.kind, 'path'); near(ed.cursor[0], ox + 53);
  }
});

test('INS: yaslanmış yazı hizalama noktası, aynalı OCS, blok içindeki yazı ve blok, uzaktan', () => {
  const doc = new CadDocument();
  doc.blocks.set('IC', { name: 'IC', basePoint: P(0, 0), entities: [L(0, 0, 4, 0)] });
  doc.blocks.set('D', { name: 'D', basePoint: P(0, 0), entities: [L(0, 0, 20, 0), T({ startPoint: P(5, 5) }), INS('IC', 3, 3)] });
  const m = T({ startPoint: P(10, 5), endPoint: P(20, 5), halign: 1 });
  assert.deepEqual(S.insPts(m, doc.blocks), [{ x: 20, y: 5 }]);
  const f = S.insPts(INS('D', 100, 0, { extrusionDirection: DOWN }), doc.blocks).map((p) => [p.x, p.y]);
  assert.deepEqual(f, [[-100, 0], [-105, 5], [-103, 3]]);
  const { ed } = mk([INS('D', 100, 0)], doc);
  ed.tool = pt([]); ed.snapFilter = ON('ins');
  ed.updateCursor(118, 1); assert.deepEqual([ed.snap.x, ed.snap.y], [103, 3].map((v, i) => (ed.snap.nested ? v : [100, 0][i])));
});

test('pencere: kesişen kutu dolgunun içinde, kapanış kenarında ve dönük yazının yanında doğru karar verir', () => {
  const { ed, doc } = mk([
    { type: 'LWPOLYLINE', ...B, flag: 1, vertices: [[0, 0], [100, 0], [100, 100], [0, 100]].map(([x, y]) => ({ x, y })) },
    T({ startPoint: P(300, 0), textHeight: 10, text: 'UZUN YAZI METNI', rotation: Math.PI / 4 }),
  ]);
  const [pl, tx] = [...doc.items.keys()];
  assert.deepEqual(ed.boxSelect([-5, 40, 5, 60], true), [pl], 'kapanış kenarı');
  assert.deepEqual(ed.boxSelect([-5, 40, 5, 60], false), []);
  const b = doc.items.get(tx).bbox;
  assert.deepEqual(ed.boxSelect([b[2] - 6, b[1] + 1, b[2] - 1, b[1] + 6], true), [], 'yazının sınır kutusunun boş köşesi');
  assert.deepEqual(ed.boxSelect([b[0] - 1, b[1] - 1, b[2] + 1, b[3] + 1], false), [tx]);
});

test('koordinat girişi: bozuk sayı reddedilir; işaret, kesir, üs; eksen açıları tam', () => {
  const { ed } = mk();
  ed.tool = pt([], [0, 0]); ed.updateCursor(10, 0);
  for (const s of ['1.2.3,4', '1.2.3', '..', '-', '1,2.3.4', '@1..2<30']) assert.equal(ed.parsePoint(s), null, s);
  assert.deepEqual(ed.parsePoint('+5,-3'), [5, -3]);
  assert.deepEqual(ed.parsePoint('1/2,3/4'), [0.5, 0.75]);
  assert.deepEqual(ed.parsePoint('@1e3,5'), [1000, 5]);
  assert.deepEqual(ed.parsePoint('@100<90').map((v) => v + 0), [0, 100]);
  assert.deepEqual(ed.parsePoint('@100<180').map((v) => v + 0), [-100, 0]);
  assert.deepEqual(ed.parsePoint('-5').map((v) => v + 0), [-5, 0], 'eksi mesafe ters yönde');
  assert.equal(ed.parsePoint('L'), null);
});

test('doğrudan mesafe: döndürülmüş UCS’de Ortho ile büyük koordinatta tam eksen', () => {
  const { ed, r } = mk(), o = [487654.321, 4512345.678];
  r.toWorld = (x, y) => [x + o[0], y + o[1]]; r.toScreen = (x, y) => [x - o[0], y - o[1]];
  ed.setUcs({ o: [0, 0], a: 0.3 }); ed.ortho = true; ed.tool = pt([], o);
  ed.updateCursor(50, 17);
  const p = ed.parsePoint('1000');
  nearP([p[0] - o[0], p[1] - o[1]], [1000 * Math.cos(0.3), 1000 * Math.sin(0.3)], 2e-9);
  ed.updateCursor(-50, -17);
  near(ed.parsePoint('1000')[0] - o[0], -1000 * Math.cos(0.3), 2e-9);
});

test('LISP (osnap): nesne üzerindeki noktadan uç ve orta bulunur (entsel noktasıyla kullanım)', () => {
  const { ed } = mk([L(0, 0, 200, 0)]);
  assert.deepEqual(osnapAt(ed, [60, 0], '_mid'), [100, 0]);
  assert.deepEqual(osnapAt(ed, [160, 0], '_end'), [200, 0]);
});

test('uzantı yolu polar ışını, iz yolu ve nesneyle kesişir', () => {
  const ext = { k: 'ext', acq: { t: 'seg', p: [10, 0], d: [1, 0] }, x: 52, y: 0 };
  const sp = snapPath(ext);
  const X = pathHit([52, 1], 5, [sp], [{ t: 'seg', a: [50, -20], b: [50, 20] }]);
  nearP([X.x, X.y], [50, 0]);
  const Y = pathHit([49, 1], 5, [{ o: [50, 100], a: -Math.PI / 2, ray: true }], [sp]);
  assert.ok(Y.x === 50 && Math.abs(Y.y) < 1e-9);
  assert.equal(pathHit([40, 1], 5, [sp], [{ t: 'seg', a: [50, -20], b: [50, 20] }]), null);
  assert.equal(snapPath({ k: 'end' }), null);
  assert.equal(lineShape({ o: [0, 0], a: 0, ray: true }).inf, 1);
});
