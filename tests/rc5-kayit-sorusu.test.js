// rc.5: çizimle birlikte saklanan her ayar değişince çizim kaydedilmemiş sayılır (kapanışta sorulur); saklanmayan ayar sormaz.
// Tarama gerçek yazıcılarla yapılır: bütün eklentiler yüklenir, her değişken değiştirilir, .vcad ve DXF çıktısı karşılaştırılır.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registry, setHost } from '../src/ext-api.js';
import { SYSVARS } from '../src/sysvars.js';
import '../src/cmdvars.js';
import { Editor } from '../src/editor.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { adoptCurrent, vcadCurrent, bindTextSize } from '../src/props/current.js';
import { world } from './_sekme-world.js';
import { world as lispWorld } from './r5-lisp-host.mjs';

const EXT_DIR = new URL('../src/ext/', import.meta.url);
let w, H;
before(async () => {
  for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT_DIR));
  w = world(); H = w.H; bindTextSize(H.app);
  for (const k of ['currentLayer', 'currentColor']) Object.defineProperty(H.editor, k, Object.getOwnPropertyDescriptor(Editor.prototype, k));
  Object.assign(H.editor, { currentLayer: '0', currentColor: 256, snapUnit: [10, 10], defaultTextHeight: () => 2.5, run() {}, selectionChanged() {} });
  Object.assign(H.app.renderer, { showGrid: true, gridUnit: [10, 10], resize() {} });
  Object.assign(H.app, { message() {} });
  Object.assign(H, { toast() {}, renderLayers() {} });
  setHost(H);
  await w.open('a.vcad', 'C:/a.vcad');
  w.doc.addLayer('K2'); w.doc.textStyles.set('S2', { name: 'S2', font: 'arial.ttf' });
});

const vcad = () => { const n = w.doc.toNative({ current: vcadCurrent(H.editor) }); delete n.docExt?.time; return JSON.stringify(n); };
const dxf = () => writeDxf2004(w.doc).replace(/\$TD\w+\r?\n.*\r?\n.*\r?\n/g, '');
const NEXT = { CLAYER: 'K2', CECOLOR: '3', CELTYPE: 'CONTINUOUS', CETRANSPARENCY: '50', TEXTSTYLE: 'S2', CANNOSCALE: '1:50', CMLEADERSTYLE: 'X' };
const put = (k, v) => SYSVARS.set(k, v, { source: 'setvar' });
/** Değişkeni başka bir geçerli değere getirir → değişti mi */
function change(k) {
  const e = SYSVARS.entry(k), v = SYSVARS.get(k), was = JSON.stringify(v);
  const tries = k in NEXT ? [NEXT[k]] : e.type === 'point' ? [[7, 9, 0]] : typeof v === 'number' ? [v + 1, v - 1, v ? 0 : 1, 2, 5, 25] : ['X', 'A', '1', '0'];
  for (const x of tries) { try { put(k, x); } catch { continue; } if (JSON.stringify(SYSVARS.get(k)) !== was) return true; }
  return false;
}

test('çizimle saklanan her değişken değişince çizim kaydedilmemiş sayılır, saklanmayan saymaz', () => {
  const silent = [], extra = [], seen = [];
  for (const e of Object.values(SYSVARS.entries)) {
    if (e.readOnly || e.scope === 'registry') continue;
    const v = SYSVARS.get(e.name), a = vcad(), b = dxf();
    w.doc.dirty = false;
    if (!change(e.name)) continue;
    const stored = vcad() !== a || dxf() !== b, dirty = w.doc.dirty;
    if (stored) seen.push(e.name);
    if (stored && !dirty) silent.push(e.name);
    if (!stored && dirty) extra.push(e.name);
    try { put(e.name, v); } catch { /* ilk değer boş olabilir */ }
  }
  assert.deepEqual(silent, [], 'saklanıyor ama sorulmuyor');
  assert.deepEqual(extra, [], 'saklanmıyor ama soruluyor');
  for (const k of ['LTSCALE', 'PSLTSCALE', 'CELTSCALE', 'CELWEIGHT', 'CELTYPE', 'USERI1', 'USERR5', 'CLAYER', 'CECOLOR', 'INSBASE', 'DIMASSOC', 'PDMODE', 'INSUNITS', 'TEXTSIZE']) assert.ok(seen.includes(k), k + ' tarandı');
  for (const k of ['ORTHOMODE', 'GRIDMODE', 'SNAPMODE']) assert.ok(!seen.includes(k), k + ' dosyaya yazılmaz');
});

test('aynı değer, dosyadan yükleme ve sekme / çizim açılışı çizimi kaydedilmemiş saymaz', () => {
  w.doc.dirty = false;
  for (const k of ['LTSCALE', 'PSLTSCALE', 'CELTSCALE', 'CELWEIGHT', 'USERI1', 'CLAYER', 'CECOLOR', 'INSBASE']) put(k, SYSVARS.get(k));
  assert.equal(w.doc.dirty, false, 'aynı değer');
  put('USERI1', 7); put('CELTSCALE', 3); put('LTSCALE', 2);
  const n = JSON.parse(vcad()), d = new CadDocument();
  d.loadNative(n, 'b.vcad');
  assert.equal(SYSVARS.get('USERI1', { doc: d }), 7, 'ayar dosyadan geri gelir');
  assert.equal(d.dirty, false, '.vcad açılışı');
  w.doc.dirty = false;
  SYSVARS.restore({ USERI1: 9, CELTSCALE: 5 }, { scope: 'drawing' });
  adoptCurrent(H.editor, w.doc, { layer: 'K2', color: 3 });
  assert.equal(w.doc.dirty, false, 'yükleme');
});

test('geçerli katman ve renk: katman paleti ve COLOR komutu da çizimi kaydedilmemiş sayar', async () => {
  const { setCurrent } = await import('../src/ext/layerpalette.js'), { setCurrentColor } = await import('../src/ext/propcmds.js');
  H.editor.currentLayer = '0'; H.editor.currentColor = 256; w.doc.dirty = false;
  setCurrent('0'); setCurrentColor(H.editor, 256);
  assert.equal(w.doc.dirty, false, 'aynı katman ve renk');
  setCurrent('K2'); assert.equal(w.doc.dirty, true, 'katman'); assert.equal(H.editor.currentLayer, 'K2');
  w.doc.dirty = false;
  setCurrentColor(H.editor, 3); assert.equal(w.doc.dirty, true, 'renk'); assert.equal(H.editor.currentColor, 3);
});

test('LISP ActiveLayer, tasarım merkezi ve .vcad çiziminde UCS seçimi de sorulur; UCS yazılmayan DXF ve paftada sorulmaz', async () => {
  const L = lispWorld(); L.doc.addLayer('K2'); L.doc.dirty = false;
  await L.ev('(vla-put-ActiveLayer (setq d (vla-get-ActiveDocument (vlax-get-acad-object))) (vla-Item (vla-get-Layers d) "K2"))');
  setHost(H); // LISP dünyası kendi ana uygulamasını bağlar
  assert.equal(L.doc.dirty, true, 'vla-put-ActiveLayer');
  assert.ok(!/\.currentLayer = /.test(fs.readFileSync(new URL('../src/ext/designcenter.js', import.meta.url), 'utf8')), 'tasarım merkezi: pickCurrent');
  const d = { dirty: false }, noop = () => {}, app = { doc: d, fileName: 'a.vcad', inLayout: false };
  const ed = Object.assign(Object.create(Editor.prototype), { app, r: { request: noop, requestOverlay: noop }, ucs: null, ucsPrev: null, ucsOf: new WeakMap() });
  ed.pickUcs(null); assert.equal(d.dirty, false, 'aynı UCS');
  ed.pickUcs({ o: [5, 6], a: 0 }); assert.equal(d.dirty, true, '.vcad UCS\'yi saklar'); assert.deepEqual(ed.modelUcs(), { o: [5, 6], a: 0 });
  d.dirty = false; ed.pickUcs({ o: [5, 6], a: 0 }); assert.equal(d.dirty, false, 'eşit UCS');
  ed.setUcs(null); assert.equal(d.dirty, false, 'açılış ve sekme geçişi');
  app.fileName = 'a.dxf'; ed.pickUcs({ o: [1, 1], a: 0 }); assert.equal(d.dirty, false, 'DXF');
  app.fileName = 'a.vcad'; app.inLayout = true; ed.pickUcs({ o: [2, 2], a: 0 }); assert.equal(d.dirty, false, 'pafta UCS\'si');
  assert.deepEqual(ed.ucsPrev, { o: [1, 1], a: 0 }, 'önceki UCS');
});

test('inceleme modunda geçerli katman seçimi (görüntüleme) çizimi kaydedilmemiş saymaz', async () => {
  const review = await import('../src/ext/review.js'), { setCurrent } = await import('../src/ext/layerpalette.js');
  H.editor.currentLayer = '0'; w.doc.dirty = false;
  review.setActive(true, { quiet: true });
  try { setCurrent('K2'); assert.equal(H.editor.currentLayer, 'K2'); assert.equal(w.doc.dirty, false, 'kaydedilemeyen modda kayıt sorulmaz'); } finally { review.setActive(false, { quiet: true }); }
});

test('inceleme modu: çizimi yazan her yol kayıt işlevinde durur, mod kapanınca açılır', async () => {
  const review = await import('../src/ext/review.js'), { createSaver } = await import('../src/savedrawing.js');
  const { runDwgOut } = await import('../src/ext/dwgout.js'), { saveBackDwg } = await import('../src/ext/dwginplace.js');
  const { _test: cloud } = await import('../src/ext/cloud.js');
  const said = [], writes = [];
  H.app.message = (m) => said.push(m); H.toast = (m) => said.push(m);
  H.saveBlob = async (n) => { writes.push(n); return n; };
  const saver = createSaver({
    get doc() { return w.doc; }, app: H.app, EXT: registry, h: () => ({}), openDlg: async () => null, toast: (m) => said.push(m), writeDxf2004, writeDxf: writeDxf2004,
    desktop: { saveFile: async (o) => { writes.push(o.defaultName || o.path); return o.path || 'C:/x/' + o.defaultName; } }, vcadPack: () => ({ data: '{}', mime: 'application/json' }),
    getSysvar: (_n, d) => d, setSysvar() {}, runSaveHandlers: async () => false, savePathNeedsRewrite: () => false, updateTitle() {}, saved() {},
  });
  w.doc.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 5, y: 0 } }]);
  assert.equal(await saver.save({ saveAs: true, format: 'dxf2018', quiet: true }), true, 'mod kapalıyken yazılır');
  assert.equal(writes.length, 1); writes.length = 0;
  review.setActive(true, { quiet: true });
  try {
    assert.equal(review.isReviewActive(), true);
    said.length = 0;
    for (const format of ['dxf2018', 'dxf2004', 'dxfr12', 'vcad', 'dwg2000']) assert.equal(await saver.save({ saveAs: true, format, quiet: true }), false, format);
    assert.match(said.join(), /İnceleme modunda kaydetme/, 'nedeni söylenir');
    assert.equal(await saver.exportCopy('dxf2018'), false);
    said.length = 0;
    await runDwgOut();
    assert.equal(await saveBackDwg({ allowDxf: true }), true, 'işlendi: DXF yazıcısına düşülmez');
    await cloud.cloudSave();
    assert.deepEqual(said.filter((m) => !/İnceleme modunda/.test(m)), [], 'yazıcılar hiç başlamaz (ileti seyreltilir)');
    assert.deepEqual(writes, []);
  } finally { review.setActive(false, { quiet: true }); }
  assert.equal(await saver.save({ saveAs: true, format: 'dxf2018', quiet: true }), true, 'moddan çıkınca yazılır');
});
