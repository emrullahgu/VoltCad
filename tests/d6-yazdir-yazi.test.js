// Hızlı yazdırma (tek iş, yön), L biçimli odada hesap yazısının yeri, TEXTSIZE'ın çizimle saklanması, Arapça ekranda bağıntı yönü.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { CadDocument } from '../src/document.js';
import { adoptCurrent, vcadCurrent, bindTextSize } from '../src/props/current.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { registerDxfFinalizer } from '../src/ext-api.js';
import { celFinalize, currentChanged } from '../src/props/dxfcel.js';
import { pointInRing } from '../src/light/glare.js';
import { textSpot, textBox, topLeft } from '../src/light/textspot.js';
import { isolateLtr, isolateTitle } from '../src/ui/bidi.js';
const require = createRequire(import.meta.url), S = require('../electron/security.cjs');
const oku = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
registerDxfFinalizer(celFinalize);

test('hızlı yazdırma: yön görüntüden gelir; ikinci istek iş açmaz; kapanan pencere işi bitirir', async () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  assert.match(S.printHtml(S.printPayload({ dataUrl: png, landscape: false })), /A3 portrait/);
  for (const landscape of [true, undefined, 'x']) assert.match(S.printHtml(S.printPayload({ dataUrl: png, landscape })), /A3 landscape/);
  const m = oku('electron/main.cjs'), i = m.indexOf('let printing = false;'), h = m.slice(i, m.indexOf('// ---------- Dosya kilidi', i));
  const handlers = {}, opts = []; let bitir;
  new Function('ipcMain', 'sec', 't', 'printHtmlFile', 'BrowserWindow', 'fs', 'require', h)({ handle: (k, f) => { handlers[k] = f; } }, S, String, (_d, _h, o) => { opts.push(o); return new Promise((r) => { bitir = r; }); }, null, null, () => ({}));
  const bas = (landscape) => handlers['print-image'](null, { dataUrl: png, title: 'x', landscape });
  const ilk = bas(true); assert.deepEqual(await bas(true), { ok: false, busy: true }); assert.equal(opts.length, 1); assert.equal(opts[0].landscape, true);
  bitir({ ok: true }); assert.deepEqual(await ilk, { ok: true });
  const sonra = bas(false); assert.equal(opts[1].landscape, false); bitir({ ok: true }); await sonra;
  const { printHtmlFile } = require('../electron/ipc/plot.cjs');
  class BW { constructor() { this.webContents = { print: () => setImmediate(() => this.f()) }; } once(_k, f) { this.f = f; } async loadFile() {} close() {} }
  assert.deepEqual(await printHtmlFile({ BrowserWindow: BW, fs: require('node:fs'), os: require('node:os') }, 'x', {}), { ok: false, canceled: true });
  assert.match(oku('src/main.js'), /printImage\([^\n]*c\.width >= c\.height\)/);
});

test('yüzey ve radyozite özeti üst kenarın sol köşesine bağlanır: L biçimli alanda komşu odaya düşmez', async () => {
  assert.deepEqual(topLeft([0, 0, 10, 0, 10, 10, 6, 10, 6, 4, 0, 4]), [6, 10]); // sınır kutusunun köşesi (0, 10) odanın dışında
  assert.deepEqual(topLeft([0, 0, 10, 0, 10, 6, 0, 6]), [0, 6]);
  const { _internal } = await import('../src/ext/lightcalc.js');
  const s = { orient: 'h', O: [0, 0], U: [1, 0], V: [0, 1], loops: [[0, 0, 10, 0, 10, 10, 6, 10, 6, 4, 0, 4]] };
  const [e] = _internal.resultEntities([{ s, name: 'A', checks: [], r: { measure: 'Eh', grid: { pts: [] }, values: [], stats: { Em: 300, Emin: 200, Emax: 400, Uo: 0.7, g2: 0.5 } } }], 1, { textH: 0.1 });
  assert.equal(e.insertionPoint.x, 6); assert.ok(e.insertionPoint.y > 10);
});

test('L biçimli odada hesap yazısı odanın içinde ve duvara taşmadan durur', () => {
  const [w, h] = textBox('A=20 m²  Ē=300 lx\\P4 × 3000 lm', 0.18);
  for (const o of [0, 5e5]) for (const L of [[0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10], [0, 0, 12, 0, 12, 3.5, 3.5, 3.5, 3.5, 12, 0, 12], [10, 10, 0, 10, 0, 6, 6, 6, 6, 0, 10, 0]]) {
    const r = L.map((v) => v + o), [x, y] = textSpot(r, w, h);
    for (const [a, b] of [[0, 0], [-w / 2, -h / 2], [w / 2, -h / 2], [-w / 2, h / 2], [w / 2, h / 2]]) assert.ok(pointInRing(r, x + a, y + b), `${o} ${x} ${y}`);
  }
  assert.deepEqual(textSpot([0, 0, 10, 0, 10, 6, 0, 6], w, h), [5, 3]);
  const [x, y] = textSpot([0, 0, 10, 0, 10, 1, 1, 1, 1, 10, 0, 10], 20, 5); assert.ok(pointInRing([0, 0, 10, 0, 10, 1, 1, 1, 1, 10, 0, 10], x, y), 'sığmasa da içeride');
  for (const p of ['src/main.js', 'src/ext/lightauto.js']) assert.match(oku(p), /textSpot\([^\n]*textBox\(text/);
});

const kur = () => { const doc = new CadDocument(), app = bindTextSize({ doc, textHeight: null }), ed = { app, doc, currentLayer: '0', currentColor: 256 }; doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [], header: {} }, 'a.dxf'); return { doc, app, ed }; };
const baslik = (s) => /\$TEXTSIZE\r?\n\s*40\r?\n\s*([^\r\n]+)/.exec(s)?.[1];
test('TEXTSIZE çizimle saklanır: DXF, R12 ve .vcad; verilmemişse yazılmaz ve açılışta zorlanmaz', () => {
  const { doc, app, ed } = kur();
  assert.equal(+baslik(writeDxf2004(doc)), 2.5); assert.equal(baslik(writeDxf(doc)), undefined); assert.ok(!('textSize' in vcadCurrent(ed)));
  app.textHeight = 180;
  assert.equal(+baslik(writeDxf2004(doc)), 180); assert.equal(+baslik(writeDxf(doc)), 180); assert.equal(vcadCurrent(ed).textSize, 180);
  assert.equal(currentChanged(doc, '$TEXTSIZE', [[40, '180.0']]), false); assert.equal(currentChanged(doc, '$TEXTSIZE', [[40, '2.5']]), true);
  const b = kur(); adoptCurrent(b.ed, b.doc, { layer: '0', color: 256, textSize: 2.5 }); assert.equal(b.app.textHeight, 2.5, '.vcad değeri olduğu gibi');
  b.doc._srcHdr = { TEXTSIZE: 250 }; adoptCurrent(b.ed, b.doc, b.doc.header); assert.equal(b.app.textHeight, 250);
  b.doc._srcHdr = { TEXTSIZE: 2.5 }; adoptCurrent(b.ed, b.doc, b.doc.header); assert.equal(b.app.textHeight, null, 'dokunulmamış varsayılan');
  assert.equal(currentChanged(b.doc, '$TEXTSIZE', [[40, '2.5']]), false);
  b.app.textHeight = 9; adoptCurrent(b.ed, b.doc, null); assert.equal(b.app.textHeight, null, 'yeni çizim');
});

test('Arapça ekranda "2×185" ve bağıntılar soldan sağa kalır (hücre ve ipucu)', () => {
  assert.equal(isolateTitle('Ik1 = 0,9 × 230 / 0,2 A\nمحسوب'), '\u2066Ik1 = 0,9 × 230 / 0,2 A\u2069\nمحسوب');
  const el = (tagName, text, attrs = {}, kids = null) => ({ nodeType: 1, tagName, style: {}, attrs, textContent: text, childNodes: kids || [{ nodeType: 3, data: text }], getAttribute(k) { return this.attrs[k] ?? null; }, setAttribute(k, v) { this.attrs[k] = v; } });
  const td = el('TD', '2×185/95', { title: 'S = 2×185' }), ok = el('TD', 'مناسب', { title: 'Zs·Ia = 1' });
  isolateLtr(el('TR', '2×185/95 مناسب', {}, [td, ok]), true);
  assert.equal(td.attrs.dir, 'ltr'); assert.equal(td.attrs.title, '\u2066S = 2×185\u2069'); assert.equal(ok.attrs.dir, undefined); assert.equal(ok.attrs.title, '\u2066Zs·Ia = 1\u2069');
  assert.equal((oku('src/ext/dimension.js').match(/isolateLtr\(/g) || []).length, 3);
});
