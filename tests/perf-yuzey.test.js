// Büyük çizim yüzeyi (src/render/surface.js): süre değil İŞ sayılır; bitmiş görüntü tek geçişli çizimle piksel piksel aynıdır.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
let NC = null;
try { NC = await import('@napi-rs/canvas'); } catch { /* isteğe bağlı bağımlılık */ }
const skip = NC ? false : '@napi-rs/canvas yok';

const raf = new Map(); let rid = 0;
const mk = () => { const c = NC.createCanvas(1, 1); return Object.assign(c, { style: {}, parentElement: { getBoundingClientRect: () => ({ width: 640, height: 400 }) } }); };
if (NC) Object.assign(globalThis, {
  Path2D: NC.Path2D, window: { devicePixelRatio: 1 }, document: { createElement: mk },
  ResizeObserver: class { observe() {} }, requestAnimationFrame: (f) => { raf.set(++rid, f); return rid; },
});
const { CadDocument } = await import('../src/document.js');
const { Renderer } = await import('../src/renderer.js');
after(() => { delete globalThis.window; delete globalThis.document; });

function rnd(seed) { let a = seed; return () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; }; }
function makeDoc(n = 6000) {
  const d = new CadDocument(), R = rnd(7), ents = [];
  d.addLayer('A', '#ff0000'); d.addLayer('B', '#00ff00', { lt: 'DASHED' }); d.addLayer('C', '#3060ff', { lw: 70 });
  const L = ['0', 'A', 'B', 'C'];
  for (let i = 0; i < n; i++) {
    const x = R() * 4000, y = R() * 2500, layer = L[i % 4];
    if (i % 37 === 0) ents.push({ type: 'TEXT', layer, text: `K${i}`, textHeight: 40, startPoint: { x, y } });
    else if (i % 11 === 0) ents.push({ type: 'CIRCLE', layer, center: { x, y }, radius: 5 + R() * 60 });
    else if (i % 211 === 0) ents.push({ type: 'SOLID', layer, points: [{ x, y }, { x: x + 80, y }, { x, y: y + 60 }, { x: x + 80, y: y + 60 }] });
    else ents.push({ type: 'LINE', layer, startPoint: { x, y, z: 0 }, endPoint: { x: x + R() * 200 - 100, y: y + R() * 200 - 100, z: 0 } });
  }
  const ids = d.addEntities('t', ents); d.reindex();
  return { d, ids };
}
const frame = () => { const f = [...raf.values()]; raf.clear(); f.forEach((g) => g()); };
const px = (c) => Buffer.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
function reference(r) { const c = NC.createCanvas(r.canvas.width, r.canvas.height), x = c.getContext('2d'); r.drawTo(x, r.W, r.H, r.view); return px(c); }
function diff(a, b) { let n = 0; for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++; return n; }
function make(n) {
  const { d, ids } = makeDoc(n), canvas = mk(), r = new Renderer(canvas, d);
  d.on((k) => { if (k === 'change') r.request(); });
  r.zoomExtents(); frame(); r.surface?.finish(); raf.clear(); r._raf = 0;
  return { d, ids, r, S: r.surface };
}
const done = (r) => { frame(); r.surface.finish(); raf.clear(); r._raf = 0; };

test('ilk çizim ve kaydırma sonrası görüntü tek geçişli çizimle aynıdır', { skip }, () => {
  const { r } = make();
  assert.equal(diff(px(r.canvas), reference(r)), 0);
  r.showLw = true; r.view = { ...r.view, cx: r.view.cx + 300, s: r.view.s * 3 }; r.request(); done(r);
  assert.equal(diff(px(r.canvas), reference(r)), 0);
});

test('seçim bütün çizimi yeniden çizdirmez; seçim çizgisi ve seçili yazı rengi aynıdır', { skip }, () => {
  const { r, ids, S } = make();
  const b0 = S.stats.bodyStart;
  for (const id of ids.slice(1, 12).filter((x, i) => i % 11 !== 36)) r.selection.add(id);
  r.requestSelection(); frame();
  assert.equal(S.stats.bodyStart, b0, 'çizgi/daire seçimi çizimi yeniden başlatmaz');
  assert.equal(diff(px(r.canvas), reference(r)), 0);
  r.selection.clear(); r.requestSelection(); frame();
  assert.equal(S.stats.bodyStart, b0);
  assert.equal(diff(px(r.canvas), reference(r)), 0);
  r.selection.add(ids[37]); r.requestSelection(); frame(); // yazı: yama hemen, kesin çizim ardından
  assert.equal(S.stats.patch, 1);
  done(r);
  assert.equal(diff(px(r.canvas), reference(r)), 0);
});

test('çizilen ve silinen nesne ilk karede görünür (yama), kesin görüntü ardından aynı olur', { skip }, () => {
  const { r, d, S } = make();
  const b0 = S.stats.bodyStart, before = px(r.canvas);
  const [id] = d.addEntities('ç', [{ type: 'LINE', layer: 'A', startPoint: { x: 500, y: 500, z: 0 }, endPoint: { x: 900, y: 700, z: 0 } }]);
  frame();
  assert.equal(S.stats.patch, 1); assert.equal(S.stats.bodyStart, b0, 'ilk karede tam çizim yok');
  assert.ok(diff(px(r.canvas), before) > 50, 'yeni çizgi görünür');
  done(r); assert.equal(diff(px(r.canvas), reference(r)), 0);
  d.deleteIds('s', [id]); frame();
  assert.equal(S.stats.patch, 2);
  done(r); assert.equal(diff(px(r.canvas), before), 0);
});

test('neden bilinmeyen istek (katman rengi) çizimi baştan kurar; iş sürerken yapılan değişiklik kaybolmaz', { skip }, () => {
  const { r, d, S } = make();
  d.layers.get('A').color = '#ffff00'; r.request(); done(r);
  assert.equal(diff(px(r.canvas), reference(r)), 0);
  // iş başladı, sürerken nesne eklendi
  r.request(); S.frame({ full: true, sel: false, fast: false });
  d.layers.get('B').off = true; d.addEntities('ç', [{ type: 'CIRCLE', layer: 'A', center: { x: 2000, y: 1200 }, radius: 300 }]);
  done(r);
  assert.equal(diff(px(r.canvas), reference(r)), 0);
});

test('dilim: uzun çizim parçalara bölünür, yarım çizim ekrana çıkmaz', { skip }, () => {
  const { r, S } = make();
  const before = px(r.canvas);
  S.invalidate(); S.wantBody = 1;
  S.startBody(S.viewNow());
  const g = S.job.gen; g.next();
  let n = 0; while (!g.next(0).done) n++;
  assert.ok(n > 20, `dilim sayısı ${n}`);
  assert.equal(diff(px(r.canvas), before), 0);
  S.job = null; r.request(); done(r);
  assert.equal(diff(px(r.canvas), before), 0);
});

test('küçük çizim eski yolda kalır', { skip }, () => {
  const { r } = make(300);
  assert.equal(r.surface, undefined);
  assert.equal(diff(px(r.canvas), reference(r)), 0);
});

test('komut başlatma ve seçim kaynakları bütün çizimi istemez (yumuşak istek); küçük çizimde softRequest olağan çizimdir', { skip }, async () => {
  const { readFileSync } = await import('node:fs'), { softRequest } = await import('../src/render/surface.js');
  const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  assert.match(src('editor.js'), /app\.onTool\?\.\(name\);\r?\n\s+softRequest\(this\.r\)/);
  for (const f of ['selection.js', 'selectobj.js']) assert.doesNotMatch(src(f), /ed\.r\.request\(\)/, f);
  const { r, S } = make(), b0 = S.stats.bodyStart;
  for (let i = 0; i < 5; i++) { softRequest(r); frame(); }
  assert.equal(S.stats.bodyStart, b0);
  let n = 0; softRequest({ request() { n++; } }); assert.equal(n, 1, 'requestSelection olmayan çizici');
});

test('resim/maske öncesi basımda ara verilirken başka çizim (dışa aktarım) araya girerse kilitli katman solukluğu ve nesne saydamlığı bozulmaz', { skip }, () => {
  const { r, d } = make();
  const box = (x, y, w) => [{ x, y }, { x: x + w, y }, { x, y: y + w }, { x: x + w, y: y + w }];
  const wipe = { type: 'WIPEOUT', layer: 'A', transparencyType: 3, transparency: 80, position: { x: 1500, y: 900, z: 0 } };
  const [w] = d.addEntities('m', [wipe]), it = d.items.get(w); // maske + çerçeve: çerçeve nesnenin saydamlığıyla
  it.bbox = [1500, 900, 2300, 1500];
  it.prims = [{ t: 'wipe', layer: 'A', rings: [[1500, 900, 2300, 900, 2300, 1500, 1500, 1500]] }, { t: 'fill', layer: 'A', rings: [[1600, 1000, 1900, 1000, 1900, 1300, 1600, 1300]] }];
  d.addEntities('s', [0, 1, 2].map((i) => { const [corner1, corner2, corner3, corner4] = box(1550 + i * 200, 1350, 120); return { type: 'SOLID', layer: 'A', corner1, corner2, corner3, corner4 }; }));
  d.layers.get('A').locked = true; r.lockAlpha = 0.3;
  const ref = reference(r), c = NC.createCanvas(r.canvas.width, r.canvas.height), other = NC.createCanvas(64, 40).getContext('2d');
  const g = r.drawGen(c.getContext('2d'), r.W, r.H, r.view);
  g.next();
  while (!g.next(0).done) r.drawTo(other, 64, 40, r.view, { noSelection: true }); // her arada soldurmasız dışa aktarım
  assert.equal(diff(px(c), ref), 0);
});

test('seçim çizgisi büyük çizimde de tek geçişli çizimle aynı: QTEXTMODE, FILLMODE, gizlenmiş nesne, kesikli XLINE', { skip }, () => {
  const { r, d, ids } = make();
  const text = ids[37], solid = ids[211], line = ids[1];
  const check = (what, sel) => {
    r.selection.clear(); for (const id of sel) r.selection.add(id);
    r.request(); done(r);
    assert.equal(diff(px(r.canvas), reference(r)), 0, what);
  };
  d.header.QTEXTMODE = 1; check('QTEXTMODE: yazı kutusu', [text]);
  d.header.QTEXTMODE = 0; d.header.FILLMODE = 0; check('FILLMODE 0: dolgu kenarı', [solid]);
  d.header.FILLMODE = 1; d._isoHidden = new Set([line]); check('HIDEOBJECTS: gizli nesne', [line, ids[2]]);
  d._isoHidden = null;
  const [x] = d.addEntities('x', [{ type: 'XLINE', layer: 'B', firstPoint: { x: 700, y: 900, z: 0 }, unitDirection: { x: 0.8, y: 0.6, z: 0 } }]);
  assert.ok(d.items.get(x).inf); check('XLINE', [x]);
});
