// Yazdırılmayan katman: blok başvurusu yazdırılmayan katmandaysa içindeki hiçbir şey basılmaz (AutoCAD); PUBLISH "Çizdirilmeyen katmanları atla".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { line, model, sheet, layCtx, plotOps, pubOps } from './fixtures/d6-pafta.mjs';
import { layoutDefault, defaultPageSetup, setCurrentPageSetup } from '../src/plot/pagesetup.js';
import { jobChars } from '../src/plot/publish.js';

const S0 = defaultPageSetup({ frame: false, titleBlock: false });
function blockDoc(over = {}) {
  const d = model();
  d.addLayer('WALL', '#ff0000'); d.addLayer('GUIDE', '#00ff00'); Object.assign(d.layers.get('GUIDE'), over);
  d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 10, 0), line(0, 5, 10, 5, { layer: 'WALL' }), { type: 'TEXT', layer: 'WALL', text: 'Ж', startPoint: { x: 0, y: 8, z: 0 }, textHeight: 1 }] });
  d.addEntities('t', [{ type: 'INSERT', layer: 'GUIDE', name: 'B', insertionPoint: { x: 0, y: 0, z: 0 } }, line(0, 20, 10, 20)]);
  return d;
}
test('Yazdırılmayan katmandaki blok: içindeki yazdırılan katman nesneleri de basılmaz', async () => {
  assert.equal((await plotOps(blockDoc(), S0)).S.length, 3, 'katman yazdırılıyorken üç çizgi');
  const d = blockDoc({ plot: false });
  assert.equal((await plotOps(d, S0)).S.length, 1);
  assert.equal((await plotOps(blockDoc({ plot: false, off: true }), { ...S0, area: 'window', window: [0, 0, 20, 30] })).S.length, 1, 'katman kapalıyken de');
  setCurrentPageSetup(d, null, S0);
  assert.equal((await pubOps(d, null)).S.length, 1, 'PUBLISH');
});
test('İç içe blok: içteki başvurunun katmanı yazdırılmıyorsa içindekiler basılmaz; kapalıysa basılır', async () => {
  const mk = (over) => {
    const d = blockDoc(over);
    d.blocks.set('ORTA', { name: 'ORTA', basePoint: { x: 0, y: 0 }, entities: [line(0, 30, 10, 30), { type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 0, y: 40, z: 0 } }] });
    d.blocks.set('DIS', { name: 'DIS', basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 10, 0), { type: 'INSERT', layer: 'GUIDE', name: 'ORTA', insertionPoint: { x: 0, y: 0, z: 0 } }] });
    d.clear?.(); d.addLayer('ARA', '#0000ff');
    d.addEntities('t', [{ type: 'INSERT', layer: 'ARA', name: 'DIS', insertionPoint: { x: 50, y: 0, z: 0 } }]);
    return d;
  };
  const W = { ...S0, area: 'window', window: [45, -5, 70, 60] };
  assert.equal((await plotOps(mk({}), W)).S.length, 4);
  const d = mk({ plot: false }); assert.equal((await plotOps(d, W)).S.length, 1);
  setCurrentPageSetup(d, null, W); assert.equal((await pubOps(d, null)).S.length, 1); assert.equal((await pubOps(d, null, { options: { skipNoPlot: false } })).S.length, 4);
  assert.deepEqual([...jobChars([{ doc: d, opts: {} }])], []);
  assert.equal((await plotOps(mk({ off: true }), W)).S.length, 2, 'kapalı katman: WALL çizgisi ve dış çizgi');
});
test('Kapalı ama yazdırılan katmandaki blokta öteki katmanların nesneleri basılır (AutoCAD)', async () => {
  assert.equal((await plotOps(blockDoc({ off: true }), { ...S0, area: 'window', window: [0, 0, 20, 30] })).S.length, 2);
});
test('Basılmayan bloğun yazısı için yazı tipi aranmaz', () => {
  const d = blockDoc({ plot: false });
  assert.deepEqual([...jobChars([{ doc: d, opts: {} }])], []);
  assert.deepEqual([...jobChars([{ doc: d, opts: { plotHidden: true } }])], ['Ж']);
  assert.deepEqual([...jobChars([{ doc: blockDoc(), opts: {} }])], ['Ж']);
});
test('PUBLISH: "Çizdirilmeyen katmanları atla" kapalıyken o katmanlar basılır', async () => {
  const d = model([line(0, 0, 10, 0), line(0, 5, 10, 5, { layer: 'NP' })]); d.addLayer('NP', '#ff0000'); d.layers.get('NP').plot = false;
  setCurrentPageSetup(d, null, S0);
  assert.equal((await pubOps(d, null)).S.length, 1);
  assert.equal((await pubOps(d, null, { options: { skipNoPlot: false } })).S.length, 2);
  setCurrentPageSetup(d, null, layoutDefault({ area: 'extents', scale: 'fit' }));
  assert.equal((await pubOps(d, null, { options: { skipNoPlot: false, pageSetups: false } })).S.length, 3, 'kayıtsız yol: iki çizgi + çerçeve');
});
test('Ekran çizicisi baskı kipinde (opts.noPlot) yazdırılmayan katmandaki bloğu içindekilerle atlar', async () => {
  const { Renderer } = await import('../src/renderer.js'), old = globalThis.Path2D, d = blockDoc({ plot: false });
  const count = (opts) => {
    let n = 0;
    globalThis.Path2D = class { constructor() { this.n = 0; } moveTo() { this.n++; } lineTo() {} closePath() {} };
    const ctx = new Proxy({ stroke: (p) => { n += p?.n || 0; }, measureText: () => ({ width: 1 }) }, { get: (o, k) => o[k] ?? (() => {}), set: () => true });
    const r = Object.assign(Object.create(Renderer.prototype), { doc: d, canvas: { width: 800, height: 600, clientWidth: 800, clientHeight: 600 }, dpr: 1, view: { cx: 5, cy: 10, s: 20 }, themeDark: true, colors: {}, selection: new Set(), showGrid: false, lwDefault: 25, lwScale: 1 });
    try { r.drawTo(ctx, 800, 600, r.view, { noSelection: true, noGrid: true, ...opts }); } finally { globalThis.Path2D = old; }
    return n;
  };
  assert.equal(count({}), 3); assert.equal(count({ noPlot: new Set(['GUIDE']) }), 1);
});
test('"Kâğıt alanı nesnelerini gizle" nesneleri çıkarmaz (AutoCAD: HIDE işlemi)', async () => {
  const d = sheet(420, 297, [line(50, 50, 100, 50)]);
  assert.equal((await plotOps(d, layoutDefault({ hidePaperspace: true }), layCtx(d))).S.length, 1);
});
