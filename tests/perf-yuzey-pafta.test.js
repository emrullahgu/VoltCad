// Büyük çizim yüzeyi paftada (src/render/surface.js): kâğıt alanındaki yazının seçimi, düzenlemesi ve büyük pafta.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
let NC = null;
try { NC = await import('@napi-rs/canvas'); } catch { /* isteğe bağlı bağımlılık */ }
const skip = NC ? false : '@napi-rs/canvas yok';
const raf = new Map(); let rid = 0;
const mk = () => Object.assign(NC.createCanvas(1, 1), { style: {}, parentElement: { getBoundingClientRect: () => ({ width: 640, height: 400 }) } });
if (NC) Object.assign(globalThis, {
  Path2D: NC.Path2D, window: { devicePixelRatio: 1 }, document: { createElement: mk },
  ResizeObserver: class { observe() {} }, requestAnimationFrame: (f) => { raf.set(++rid, f); return rid; },
});
const { CadDocument } = await import('../src/document.js');
const { Renderer } = await import('../src/renderer.js');
after(() => { delete globalThis.window; delete globalThis.document; });

const frame = () => { const f = [...raf.values()]; raf.clear(); f.forEach((g) => g()); };
const done = (r) => { frame(); r.surface.finish(); raf.clear(); r._raf = 0; };
const px = (c) => Buffer.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
function diff(r) { // ekran ile tek geçişli çizim arasındaki farklı piksel
  const c = NC.createCanvas(r.canvas.width, r.canvas.height); r.drawLayout(c.getContext('2d'), r.W, r.H, r.view);
  const a = px(r.canvas), b = px(c); let n = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
  return n;
}
const lines = (n) => Array.from({ length: n }, (_, i) => ({ type: 'LINE', layer: '0', startPoint: { x: (i % 100) * 4, y: Math.floor(i / 100) * 4, z: 0 }, endPoint: { x: (i % 100) * 4 + 3, y: Math.floor(i / 100) * 4 + 2, z: 0 } }));
/** Belge + etkin pafta (renderer.layout: main.js setLayout'taki biçim) */
function make(model, paper) {
  const d = new CadDocument(); d.addEntities('m', lines(model)); d.reindex();
  const L = { name: 'Pafta1', entities: lines(paper), viewports: [{ viewportCenter: { x: 100, y: 140 }, width: 150, height: 100, displayCenter: { x: 200, y: 100 }, viewHeight: 220, status: 1, viewportId: 2 }] };
  d.layouts = [L];
  const r = new Renderer(mk(), d), pd = d.paperDoc(L);
  pd.on((k) => { if (k === 'change') r.request(); });
  r.layout = { name: L.name, paperDoc: pd, viewports: L.viewports, limits: [0, 0, 420, 297] };
  r.zoomExtents(); frame(); r.surface?.finish(); raf.clear(); r._raf = 0;
  return { r, pd };
}

test('paftada seçilen yazı seçim rengine döner, seçim kalkınca eski rengini alır', { skip }, () => {
  const { r, pd } = make(6000, 0);
  const [id] = pd.addEntities('y', [{ type: 'TEXT', layer: '0', text: 'PAFTA BAŞLIĞI', textHeight: 20, startPoint: { x: 200, y: 200 } }]);
  done(r); const plain = px(r.canvas);
  assert.equal(diff(r), 0);
  r.selection.add(id); r.requestSelection(); done(r);
  assert.equal(diff(r), 0, 'seçili');
  assert.notDeepEqual(px(r.canvas), plain);
  r.selection.clear(); r.requestSelection(); done(r);
  assert.equal(diff(r), 0, 'seçim kalktı');
});

test('paftadaki düzenleme yalnız yumuşak istekle de görünür', { skip }, () => {
  const { r, pd } = make(6000, 0);
  r.request = () => {}; // belge olayı çizim istemese de
  pd.addEntities('ç', [{ type: 'LINE', layer: '0', startPoint: { x: 200, y: 20, z: 0 }, endPoint: { x: 400, y: 280, z: 0 } }]);
  r.requestSelection(); done(r);
  assert.equal(diff(r), 0);
});

test('modeli küçük, paftası büyük çizim de dilimli yüzeyi kullanır', { skip }, () => {
  const { r } = make(10, 5200);
  assert.ok(r.surface);
  assert.equal(diff(r), 0);
});
