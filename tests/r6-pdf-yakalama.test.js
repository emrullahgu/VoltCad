// r6: PDF altlığındaki çizgilere nesne yakalama (PDFOSNAP): ızgara, yer / ölçek / dönme / ayna dönüşümü, kırpma, katman, düzenleyici bağı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from './raster-fixture.js';
import { makePdf } from './pdf-fixture.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { makePdfUnderlay, underKey } from '../src/raster/pdfunder.js';
import { clipPatch, pixelToWorld } from '../src/raster/image.js';
import { createImageLoader } from '../src/raster/store.js';
import { rasterState } from '../src/raster/state.js';
import { snapIndex, recIndex, underShapes, underPoints } from '../src/raster/pdfsnap.js';
import * as R from '../src/raster/pdfrender.js';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
const cv = await import('@napi-rs/canvas').catch(() => null), skip = cv ? false : '@napi-rs/canvas yok';
Object.assign(R.env, { lib: async () => pdfjs, canvas: (w, h) => cv.createCanvas(w, h), blob: async (c) => new Blob([await c.encode('png')], { type: 'image/png' }) });

const PDF = makePdf({ ocgs: [{ name: 'Duvar' }, { name: 'Gizli', off: true }], pages: [
  { w: 200, h: 100, content: '/OC /oc1 BDC 10 10 m 110 10 l S 60 0 m 60 90 l S EMC /OC /oc2 BDC 150 50 m 190 50 l S EMC' },
  { w: 200, h: 100, rotate: 90, content: '10 10 m 110 10 l S' }] });
const load = async (...es) => {
  const d = new CadDocument(); d.addEntities('x', es);
  const L = createImageLoader({ io: { read: async (q) => ({ path: q.paths[0], bytes: PDF }) }, docOf: (b) => (b === d.blocks ? d : null), hostOf: () => 'C:\\p\\a.dxf' });
  L.reset(d); await L.idle(d.blocks);
  const idx = async (e) => { const r = rasterState(d.blocks).files.get(underKey(e)); recIndex(r, e); await r.snap.job; return r.snap.idx; };
  return { d, L, idx };
};
const mk = (o = {}) => makePdfUnderlay({ path: 'C:\\p\\a.pdf', key: 'a - 1', page: 1, wpt: 200, hpt: 100, x: 1000, y: 500, scale: 72, ...o });
const has = (list, k, x, y, eps = 1e-3) => list.some((c) => c.k === k && Math.hypot(c.x - x, c.y - y) < eps);

test('ızgara: uzun eğik doğru yalnız geçtiği hücrelerde, her noktasında bulunur', () => {
  const L = (a, b) => ({ type: 'LINE', startPoint: { x: a[0], y: a[1] }, endPoint: { x: b[0], y: b[1] } });
  const I = snapIndex([L([3, 980], [990, 7]), L([5, 5], [5, 900]), { type: 'CIRCLE', center: { x: 500, y: 500 }, radius: 40 }], 1000, 1000);
  for (let i = 0; i <= 500; i++) { const t = i / 500; assert.ok(I.near(3 + 987 * t, 980 - 973 * t, 0.01).some((s) => s.i === 0), `t = ${t}`); }
  assert.ok(I.near(5, 450, 0.1).some((s) => s.i === 1)); assert.ok(I.near(540, 500, 0.5).some((s) => s.i === 2)); assert.equal(I.near(900, 900, 1).length, 0);
});
test('uç, orta, kesişim; ölçekli, dönük ve aynalı altlıkta; gizli PDF katmanı yakalanmaz', { skip }, async () => {
  const e = mk({ rotation: 0.4, scale: 7200 }), { idx } = await load(e), I = await idx(e);
  for (const M of [null, [-1, 0, 0, 1, 50, 0]]) {
    if (M) transformEntity(e, M);
    const at = (a, b) => pixelToWorld(e, a - 0.5, 100 - b - 0.5), q = (a, b) => { const [x, y] = at(a, b); return underPoints(underShapes(I, e, x + 3, y - 2, 20), e, x + 3, y - 2, 20); };
    assert.ok(has(q(10, 10), 'end', ...at(10, 10))); assert.ok(has(q(110, 10), 'end', ...at(110, 10))); assert.ok(has(q(60, 45), 'mid', ...at(60, 45)));
    assert.equal(q(150, 50).length, 0); assert.equal(underShapes(I, e, ...at(170, 50), 20).length, 0);
  }
  const on = mk({ lay: ['+Gizli'] }), g = await load(on), J = await g.idx(on), [x, y] = [1150, 550];
  assert.ok(has(underPoints(underShapes(J, on, x, y, 1), on, x, y, 1), 'end', x, y), 'açılan katman yakalanır');
});
test('/Rotate uygulanmış sayfa ve kırpılmış bölge', { skip }, async () => {
  const r = mk({ page: 2, wpt: 100, hpt: 200 }), { idx } = await load(r), I = await idx(r); // 90° saat yönü: (x, y) → (y, 200 − x)
  assert.ok(has(underPoints(underShapes(I, r, 1010, 690, 1), r, 1010, 690, 1), 'end', 1010, 690)); assert.ok(has(underPoints(underShapes(I, r, 1010, 590, 1), r, 1010, 590, 1), 'end', 1010, 590));
  const c = mk(); Object.assign(c, clipPatch(c, [[1000, 500], [1050, 600]]));
  const { idx: ix } = await load(c), J = await ix(c);
  assert.ok(underShapes(J, c, 1040, 510, 1).length); assert.equal(underShapes(J, c, 1080, 510, 1).length, 0); assert.equal(underPoints(underShapes(J, c, 1010, 510, 1), c, 1010, 510, 1).length, 1);
});
test('düzenleyici: findSnap altlıktaki uç, kesişim ve çizimdeki nesneyle kesişimi verir; kanca yoksa eski davranış', { skip }, async () => {
  const e = mk(), { d, idx } = await load(e, { type: 'LINE', layer: '0', startPoint: { x: 1020, y: 400, z: 0 }, endPoint: { x: 1020, y: 700, z: 0 } }), I = await idx(e);
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [900, 300, 1300, 800], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
  const ed = new Editor({ renderer, doc: d, message() {}, prompt() {}, onTool() {} });
  assert.notEqual(ed.findSnap(1060, 510, 1)?.k, 'int');
  ed.underSnap = { shapes: (u, x, y, t) => underShapes(I, u, x, y, t), points: (u, x, y, t, on) => underPoints(underShapes(I, u, x, y, t), u, x, y, t, on) };
  ed.snapFilter = (k) => k === 'int' || k === 'end';
  let s = ed.findSnap(1060.2, 510.1, 1); assert.equal(s.k, 'int'); assert.ok(Math.hypot(s.x - 1060, s.y - 510) < 1e-3);
  s = ed.findSnap(1020.2, 510.1, 1); assert.equal(s.k, 'int'); assert.ok(Math.hypot(s.x - 1020, s.y - 510) < 1e-3);
  s = ed.findSnap(1010.2, 510.1, 1); assert.equal(s.k, 'end');
});
