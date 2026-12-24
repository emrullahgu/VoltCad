// r6 — ikinci bağımsız inceleme: yapı çizgileri (XLINE/RAY) çizilir, seçilir, yakalanır; büyük koordinatta eğik doğrultu;
// çok kopyalı bloklarda imleç takılmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { Renderer } from '../src/renderer.js';
import { exportSvg } from '../src/exporters.js';
import { polySelect } from '../src/selectgeom.js';
import { clipInf } from '../src/infline.js';
import { pathHit } from '../src/pathsnap.js';
import * as S from '../src/snaps.js';

const UP = { x: 0, y: 0, z: 1 }, P = (x, y) => ({ x, y, z: 0 });
const B = { layer: '0', colorIndex: 256, extrusionDirection: UP };
const L = (x1, y1, x2, y2, o) => ({ type: 'LINE', ...B, startPoint: P(x1, y1), endPoint: P(x2, y2), ...o });
const XL = (x, y, a, type = 'XLINE') => ({ type, ...B, firstPoint: P(x, y), unitDirection: P(Math.cos(a), Math.sin(a)) });
const INS = (name, o) => ({ type: 'INSERT', ...B, name, insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
const ox = 487654.321, oy = 4512345.678;

function mk(ents, doc = new CadDocument()) {
  const r = {
    canvas: { addEventListener() {}, focus() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600,
    toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {},
  };
  const ed = new Editor({ renderer: r, doc, message() {}, prompt() {}, onTool() {}, inLayout: false });
  ed.polar = false; ed.otrack = false;
  return { ed, doc, ids: doc.addEntities('t', ents) };
}
const only = (ed, k) => { ed.snapFilter = (x) => x === k; };

test('XLINE / RAY tıklama, kesişen pencere, çit ve KÇokgenle seçilir; pencereyle ve ışının arkasından seçilmez; silinir ve geri gelir', () => {
  const { ed, doc, ids: [x, r] } = mk([XL(0, 0, Math.PI / 4), XL(0, 500, 0, 'RAY'), L(0, 0, 1, 0)]);
  assert.equal(ed.hitTest(3000, 3001, 5), x);
  assert.equal(ed.hitTest(3000, 501, 5), r);
  assert.equal(ed.hitTest(-3000, 501, 5), null);
  assert.deepEqual(ed.boxSelect([990, 990, 1010, 1010], true), [x]);
  assert.deepEqual(ed.boxSelect([-1010, 490, -990, 510], true), []);
  assert.ok(!ed.boxSelect([-1e9, -1e9, 1e9, 1e9], false).includes(x), 'sonsuz çizgi pencerenin içinde olamaz');
  assert.deepEqual(polySelect(doc, [[900, 480], [900, 520]], 'fence'), [r]);
  assert.deepEqual(polySelect(doc, [[2000, 1990], [2010, 1990], [2005, 2020]], 'crossing'), [x]);
  assert.deepEqual(polySelect(doc, [[-1e9, -1e9], [1e9, -1e9], [1e9, 1e9], [-1e9, 1e9]], 'window').filter((i) => i !== ids3(doc)), []);
  doc.layers.get('0').locked = true; assert.equal(ed.hitTest(3000, 3001, 5), null); doc.layers.get('0').locked = false;
  doc.deleteIds('sil', [x]); assert.equal(ed.hitTest(3000, 3001, 5), null);
  doc.undo(); assert.equal(ed.hitTest(3000, 3001, 5), x);
  assert.deepEqual(doc.extents(false).slice(0, 2), [0, 0], 'çizim sınırlarına katılmaz');
});
const ids3 = (doc) => [...doc.items.values()].find((i) => i.e.type === 'LINE').id;

test('XLINE / RAY yakalama: INT, kök noktası MID (yapı çizgisi) ve END (ışın); UTM koordinatında tam', () => {
  const a = Math.PI / 7, X = ox + 1500 * Math.cos(a), Y = oy + 1500 * Math.sin(a);
  const { ed } = mk([XL(ox, oy, a), L(X, Y - 9, X, Y + 9), XL(ox + 50, oy - 80, 0, 'RAY')]);
  ed.tool = { name: 't', prompt: '', pts: [], onPoint() {} };
  only(ed, 'int'); const s = ed.findSnap(X + 0.2, Y + 0.1, 1);
  assert.ok(s && Math.hypot(s.x - X, s.y - Y) < 5e-9, JSON.stringify(s));
  only(ed, 'mid'); const m = ed.findSnap(ox + 0.1, oy, 1); assert.deepEqual([m.x, m.y], [ox, oy]);
  only(ed, 'end'); const e = ed.findSnap(ox + 50.1, oy - 80, 1); assert.deepEqual([e.x, e.y], [ox + 50, oy - 80]);
  assert.equal(ed.findSnap(ox, oy, 1), null, 'yapı çizgisinin ucu yoktur');
});

test('eğik polar yolu – nesne kesişimi ve blok içindeki yapı çizgisi UTM koordinatında 1e-8 içinde', () => {
  let worst = 0, worstB = 0;
  for (let i = 1; i < 60; i++) {
    const a = i * 0.103, d = 700 + 37 * i, X = ox + d * Math.cos(a), Y = oy + d * Math.sin(a), n = [-Math.sin(a), Math.cos(a)];
    const seg = { t: 'seg', a: [X - 9 * n[0], Y - 9 * n[1]], b: [X + 9 * n[0], Y + 9 * n[1]], inf: 0 };
    const h = pathHit([X, Y], 1, [{ o: [ox, oy], a, ray: true }], [seg]);
    worst = Math.max(worst, Math.hypot(h.x - X, h.y - Y));
    const [sh] = S.insertShapes(INS('K', { insertionPoint: P(ox, oy), rotation: a }), new Map([['K', { name: 'K', basePoint: P(0, 0), entities: [XL(0, 0, 0)] }]]));
    const [q] = S.shapeIntersections(sh.sh, seg);
    worstB = Math.max(worstB, Math.hypot(q[0] - X, q[1] - Y));
  }
  assert.ok(worst < 1e-8, String(worst)); assert.ok(worstB < 1e-8, String(worstB));
  // ışının gerisi, uzağa konan ikinci nokta yüzünden kapsama girmez
  const ray = S.entityShapes(XL(ox, oy, 0, 'RAY'))[0];
  assert.equal(S.onShape(ray, [ox - 1e-3, oy]), false); assert.equal(S.onShape(ray, [ox, oy]), true);
});

test('XLINE / RAY görünüme kırpılarak çizilir ve SVG çıktısına girer', () => {
  const p = { t: 'pl', infinite: true, layer: '0', pts: [-1e7, 0, 1e7, 0] };
  const c = clipInf(p, [100, -50, 200, 50]).pts;
  assert.ok(c[0] <= 100 && c[0] >= 98 && c[2] >= 200 && c[2] <= 202 && c[1] === 0 && c[3] === 0, String(c));
  assert.equal(clipInf(p, [100, 10, 200, 50]), null);
  assert.equal(clipInf({ ...p, ray: true, pts: [0, 0, 1e7, 0] }, [-200, -50, -100, 50]), null, 'ışının arkası');
  const d = clipInf(p, [100, -50, 200, 50], 7).pts; // desen, baz noktasından (0, 0) desen boyunun katı uzaklıkta başlar: kaydırmada yerinde durur
  assert.ok(Math.abs(d[0] / 7 - Math.round(d[0] / 7)) < 1e-6 && d[0] <= 100 && d[0] > 93);
  const { doc, ids } = mk([XL(0, 40, 0), L(0, 0, 100, 100)]);
  assert.ok(doc.items.get(ids[0]).inf && !doc.items.get(ids[0]).bbox);
  assert.equal((exportSvg(doc).match(/<path /g) || []).length, 2);
  // tuval: çizilen yol görünümün hemen dışında biter (dev koordinat gönderilmez)
  const paths = [], old = globalThis.Path2D;
  globalThis.Path2D = class { constructor() { this.c = []; paths.push(this); } moveTo(x, y) { this.c.push(x, y); } lineTo(x, y) { this.c.push(x, y); } closePath() {} rect() {} };
  try {
    const R = Object.create(Renderer.prototype);
    Object.assign(R, { doc, colors: {}, selection: new Set() });
    for (const [k, value] of [['darkBg', true], ['W', 800], ['H', 600]]) Object.defineProperty(R, k, { value });
    const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
    R.drawTo(ctx, 800, 600, { cx: 50, cy: 50, s: 2 }, { noClear: true, noGrid: true });
  } finally { globalThis.Path2D = old; }
  const xs = paths.flatMap((q) => q.c);
  assert.ok(xs.some((v) => v <= 0) && xs.some((v) => v >= 800), 'boydan boya');
  assert.ok(xs.every((v) => Math.abs(v) < 2000), String(xs));
});

test('noktası olmayan çok kopyalı MINSERT ve iç içe büyük blok yakalamada takılmaz', () => {
  const blocks = new Map([['K', { name: 'K', basePoint: P(0, 0), entities: [L(0, 0, 1, 0), { type: 'HATCH', ...B }] }]]);
  blocks.set('H', { name: 'H', basePoint: P(0, 0), entities: [{ type: 'HATCH', ...B }] });
  const grid = { columnCount: 20000, rowCount: 20000, columnSpacing: 2, rowSpacing: 2 }, t0 = performance.now();
  assert.equal(S.insPts(INS('K', grid), blocks).length, 1);
  assert.equal(S.itemShapes(INS('H', grid), blocks), null, 'sınır aşıldı: çağıran ilkelleri kullanır');
  assert.ok(performance.now() - t0 < 2000);
});

test('paftadan modele dönünce pafta nesnelerinin seçimi bırakılır (main.js setLayout)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(src, /if \(i < 0\) \{ if \(app\.inLayout\) editor\.sel\.clear\(\);/);
});
