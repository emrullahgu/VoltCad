// Birden çok resim / PDF altlığı birlikte eklenince her biri sırayla yerleştirilir (tek 'pending' yuvası son dosyayı bırakıyordu).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { Editor } from '../src/editor.js';
import { CadDocument } from '../src/document.js';
import { createDropQueue } from '../src/dropqueue.js';
import { buildPdf, deflate } from '../src/pdf.js';
import * as I from '../src/ext/images.js';
import { attachPdf } from '../src/ext/pdfattach.js';
import * as R from '../src/raster/pdfrender.js';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
Object.assign(R.env, { lib: async () => pdfjs });

const png = new Uint8Array(33); png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 40, 0, 0, 0, 20, 8, 2]);
const file = (name) => ({ name, size: 33, arrayBuffer: async () => png.slice().buffer });
const tick = (n = 5) => new Promise((r) => setTimeout(r, n));
function world() {
  const doc = new CadDocument(), dialogs = [], msgs = [];
  const app = { doc, onSelection() {}, message: (m) => msgs.push(m), prompt() {}, onTool() {}, aliases: {}, inLayout: false };
  app.renderer = { canvas: { style: {}, addEventListener() {}, setPointerCapture() {}, focus() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, requestOverlay() {}, request() {} };
  const ed = new Editor(app), h = { app, editor: ed, renderer: app.renderer, doc, modelDoc: doc, h: () => ({ append() {} }), toast() {},
    openDlg: async () => { dialogs.push(ed.tool?.name || (ed.tool ? 'araç' : '')); return { embed: false, type: 'none', pages: '1', N: 1, rotation: 0, mono: false, bg: true, fade: 0 }; } };
  setHost(h);
  return { h, doc, ed, dialogs, msgs, types: () => doc.order.map((i) => doc.items.get(i).e.type) };
}
/** Aracın istemini bekler */
async function tool(ed) { for (let i = 0; i < 400 && !ed.tool; i++) await tick(); assert.ok(ed.tool, 'yerleştirme aracı başlamadı'); return ed.tool; }
async function place(ed, x) { const T = await tool(ed); T.onPoint([x, 0]); if (ed.tool === T) T.onPoint([x + 40, 0]); return T; }
const queue = (w, handle, o = {}) => createDropQueue({ handle, idle: () => w.ed.idle(), target: () => w.doc, ...o });

test('hata yinelenir: beklemeden arka arkaya bırakılan resimlerden yalnız sonuncusu yerleşir', async () => {
  const w = world();
  for (const n of ['a.png', 'b.png', 'c.png']) await I.dropImage(file(n));
  await place(w.ed, 0); await tick(20);
  assert.equal(w.ed.tool, null); assert.equal(w.types().length, 1);
});

test('sıra: üç resim de kendi yerine yerleşir; pencere önceki yerleştirme bitmeden açılmaz', async () => {
  const w = world(), run = queue(w, (n) => I.dropImage(file(n)))(['a.png', 'b.png', 'c.png']);
  for (const x of [0, 100, 200]) { await tool(w.ed); await tick(20); assert.equal(w.dialogs.length, x / 100 + 1); await place(w.ed, x); }
  await run;
  assert.deepEqual(w.doc.order.map((i) => w.doc.items.get(i).e.position.x), [0, 100, 200]);
  assert.deepEqual(w.dialogs, ['', '', '']);
});

test('Esc yalnız o dosyayı atlar; araya giren komut ve şeffaf komut sırayı bozmaz', async () => {
  const w = world(), run = queue(w, (n) => I.dropImage(file(n)))(['a.png', 'b.png', 'c.png']);
  await tool(w.ed); w.ed.cancel();
  await tool(w.ed); w.ed.run('line'); await tick(30); assert.equal(w.dialogs.length, 2, 'çizgi sürerken pencere açılmaz'); w.ed.finishTool();
  await place(w.ed, 200); await run;
  assert.deepEqual(w.doc.order.map((i) => w.doc.items.get(i).e.position.x), [200]);
});

test('PDF altlıkları ve resimler aynı sırada yerleşir', async () => {
  const pdf = buildPdf([{ W: 100, H: 80, stream: await deflate(new TextEncoder().encode('0 0 m 10 10 l S')) }], 'x'), bytes = new Uint8Array(await new Blob([pdf]).arrayBuffer());
  const w = world(), run = queue(w, (n) => (n.endsWith('.pdf') ? attachPdf({ name: n, path: null, bytes: bytes.slice() }) : I.dropImage(file(n))))(['1.pdf', '2.pdf', 'a.png']);
  await place(w.ed, 0); await place(w.ed, 500); await place(w.ed, 900); await run;
  assert.equal(w.types().length, 3); assert.equal(w.types().filter((x) => x === 'IMAGE').length, 1);
});

test('ikinci bırakma sıraya girer; hata sırayı durdurmaz; başka çizime geçilince kalan bırakılır', async () => {
  const w = world(), log = []; let doc = 1, wait = 0;
  const q = createDropQueue({ handle: async (n) => { log.push(n); if (n === 'x') throw new Error('okunamadı'); w.ed.run('line'); }, idle: () => w.ed.idle(), target: () => doc, waiting: (n) => { wait = n; }, stopped: (n) => log.push('kalan ' + n) });
  const err = console.error; console.error = () => {};
  try {
    const a = q(['x', 'a']), b = q(['b', 'c', 'd']); await tick(); assert.equal(wait, 3); assert.deepEqual(log, ['x', 'a']);
    w.ed.finishTool(); await a; await tick(); assert.deepEqual(log, ['x', 'a', 'b']);
    doc = 2; w.ed.cancel(); await b; assert.deepEqual(log, ['x', 'a', 'b', 'kalan 2']);
  } finally { console.error = err; }
});
