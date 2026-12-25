// r6 üçüncü denetim: komut akışları (istem, ileti, varsayılan) — sayfa aralığı, paftada ölçek, PDFCLIP istemleri, aynalanmış altlık (normal 0,0,-1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from './raster-fixture.js';
import { makePdf, underlayDxf } from './pdf-fixture.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { setHost } from '../src/ext-api.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parsePageRange } from '../src/pdfimport2.js';
import { makePdfUnderlay, isPdfUnderlay } from '../src/raster/pdfunder.js';
import { cornerRing } from '../src/raster/image.js';
import * as R from '../src/raster/pdfrender.js';
import '../src/ext/images.js';
import '../src/ext/pdfattach.js';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
// tuval yok: önizleme ve sayfa çizimi atlanır, komut akışı bundan etkilenmez
Object.assign(R.env, { lib: async () => pdfjs, canvas: () => { throw new Error('tuval yok'); } });
const unders = (d) => [...d.items.values()].map((i) => i.e).filter(isPdfUnderlay);
const near = (a, b, m, eps = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= eps, `${m ?? ''} ${a} ≠ ${b}`));
const all = (n) => [n, ...(n?.kids || []).flatMap(all)];
const el = (t, a, ...k) => Object.assign({ t, value: k.find((o) => o?.t === 'option')?.value ?? '', style: {}, kids: k, append(...x) { this.kids.push(...x); }, replaceChildren() {} }, a);
function editor(doc, model = doc) {
  const msgs = [], prompts = [], renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e6, -1e6, 1e6, 1e6], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
  const app = { renderer, doc, message: (m) => msgs.push(m), prompt: (p) => prompts.push(p), onTool() {} }, ed = new Editor(app), h = { doc, modelDoc: model, app, editor: ed, renderer, h: el };
  setHost(h);
  return { ed, h, msgs, prompts };
}

test('sayfa aralığı: tire çevresinde boşluk; altlıkta olmayan sayfa sessizce 1. sayfa olmaz', () => {
  assert.deepEqual(parsePageRange('1 - 2', 40), [1, 2]); assert.deepEqual(parsePageRange('3 – 4, 7', 40), [3, 4, 7]);
  assert.deepEqual(parsePageRange('5 -', 6), [5, 6]);
  assert.deepEqual(parsePageRange('7', 3, true), []); assert.deepEqual(parsePageRange('-', 3, true), []); assert.deepEqual(parsePageRange('2', 3, true), [2]);
});
test('PDFATTACH: metre çizimin paftasında kâğıt mm; olmayan sayfada pencere kapanmaz', async () => {
  const pdf = makePdf({ pages: [{ w: 720, h: 360, content: '0 0 m 9 9 l S' }] }), w0 = globalThis.window;
  const desktop = { call: async (_n, m) => (m === 'pick' ? { path: 'C:\\p\\a.pdf', bytes: pdf } : m === 'read' ? null : []) };
  try {
    globalThis.window = { desktop };
    for (const [paper, width] of [[false, 0.254], [true, 254]]) {
      const model = new CadDocument(); model.units = 6;
      const doc = paper ? model.paperDoc({ name: 'Pafta1', entities: [] }) : model, { ed, h, msgs } = editor(doc, model);
      let closed = 0;
      h.openDlg = (f) => new Promise((res) => {
        const form = el('form'); f(form, res, () => { closed++; });
        const inp = all(form).find((n) => n?.t === 'input'), ok = all(form).filter((n) => n?.t === 'button').at(-1), N = all(form).filter((n) => n?.t === 'input')[1]; N.value = '1';
        inp.value = '9'; ok.onclick(); assert.equal(closed, 0); assert.match(msgs.at(-1), /9/);
        inp.value = '1'; ok.onclick();
      });
      ed.input('PDFATTACH');
      for (let i = 0; i < 200 && ed.tool?.name !== 'pdfplace' && !/sol alt/.test(ed.tool?.prompt || ''); i++) await new Promise((r) => { setTimeout(r, 10); });
      ed.input('10,20');
      const [e] = unders(doc); assert.ok(e); near(cornerRing(e).slice(0, 3), [10, 20, 10 + width], paper ? 'pafta' : 'model');
    }
  } finally { globalThis.window = w0; }
});
test('PDFCLIP: istemler ve ileti PDF altlığını söyler; sınır yokken AÇ kırpma açmaz; U istemi günceller', () => {
  const d = new CadDocument(), [id] = d.addEntities('x', [makePdfUnderlay({ path: 'a.pdf', key: 'a - 1', wpt: 100, hpt: 100, x: 0, y: 0, scale: 72 })]), { ed, msgs, prompts } = editor(d), run = (...a) => { ed.sel.clear(); ed.sel.add(id); prompts.length = 0; for (const s of a) ed.input(s); };
  run('PDFCLIP', 'ON'); assert.equal(d.items.get(id).e.clipping, 0); assert.equal(msgs.at(-1), 'Kırpma sınırı yok');
  run('PDFCLIP', '', 'P', '0,0', '50,0', 'U', '60,0', '60,60', '');
  assert.ok(prompts.filter((p) => /CLIP/.test(p)).every((p) => p.startsWith('PDFCLIP'))); assert.equal(prompts.filter((p) => /\(1 nokta/.test(p)).length, 2);
  assert.equal(msgs.at(-1), '1 PDF altlığı kırpıldı'); assert.equal(d.items.get(id).e.clippingBoundaryPath.length, 4);
  run('PDFCLIP', 'OFF'); assert.equal(d.items.get(id).e.clipping, 0); run('PDFCLIP', 'ON'); assert.equal(d.items.get(id).e.clipping, 1);
});
test('aynalanmış altlık: normal 0,0,-1 okunur (nesne koordinatı), aynalanan altlık aynı biçimde yazılır', () => {
  // OCS (0,0,-1): X ekseni (-1,0,0), Y ekseni (0,1,0). Yer (-100,20) → dünya (100,20); 0° sayfa sola uzanır
  const body = (r) => [[10, -100], [20, 20], [30, 0], [41, 72], [42, 72], [43, 72], [50, r], [210, 0], [220, 0], [230, -1], [280, 3], [281, 100], [282, 0], [11, 0], [21, 0], [11, 2], [21, 1]];
  near(cornerRing(unders(X.open(underlayDxf({ body: body(0) })))[0]), [100, 20, -44, 20, -44, 92, 100, 92]);
  near(cornerRing(unders(X.open(underlayDxf({ body: body(90) })))[0]), [100, 20, 100, 164, 172, 164, 172, 20]);
  const d = X.open(underlayDxf({ body: body(30) })), it = [...d.items.values()].find((i) => isPdfUnderlay(i.e)), ring = cornerRing(it.e).map((v, i) => v + (i % 2 ? 0 : 5));
  d.transformIds('taşı', [it.id], [1, 0, 0, 1, 5, 0]);
  for (const patch of [true, false]) {
    const o = writeDxf2004(d, { patch }), r = X.recsOf(o).find((q) => q.type === 'PDFUNDERLAY');
    assert.equal(+X.val(r, 230), -1); assert.ok(+X.val(r, 41) > 0 && +X.val(r, 42) > 0); near([+X.val(r, 10), +X.val(r, 50)], [-105, 30]);
    near(cornerRing(unders(X.open(o))[0]), ring);
  }
});
test('sayfalar yüklenirken farklı klasöre kaydedilen çizimde göreli PDF yolu da tazelenir', async () => {
  const { relinkPaths } = await import('../src/ext/images.js'), { createImageLoader, imageList } = await import('../src/raster/store.js');
  const pdf = makePdf({ pages: Array.from({ length: 5 }, () => ({ w: 720, h: 360, content: '0 0 m 9 9 l S' })) }), d = new CadDocument(), asked = [], c0 = R.env.canvas, l0 = R.env.lib;
  let go, begun; const gate = new Promise((r) => { go = r; }), start = new Promise((r) => { begun = r; });
  R.env.lib = async () => { begun(); await gate; return pdfjs; }; // yavaş açılan PDF
  const file = 'C:\\p\\pdf\\a.pdf', L = createImageLoader({ io: { read: async (q) => { asked.push(q.paths); return q.paths.includes(file) ? { path: file, bytes: pdf } : null; } }, docOf: (b) => (b === d.blocks ? d : null), hostOf: () => 'C:\\p\\a.dxf' });
  try {
    d.addEntities('x', [1, 2, 3, 4, 5].map((page) => makePdfUnderlay({ path: '.\\pdf\\a.pdf', key: `a - ${page}`, page, wpt: 720, hpt: 360, x: 0, y: 0, scale: 25.4 })));
    await start; assert.ok(imageList(d).every((r) => r.st === 'want'));
    assert.equal(relinkPaths(d, 'C:\\q\\b.dxf').size, 1); go(); await L.idle(d.blocks);
    assert.ok(unders(d).every((e) => e._idef.path === '..\\p\\pdf\\a.pdf'));
    assert.ok(imageList(d).every((r) => r.found === file && r.why !== 'missing' && r.st !== 'missing' && r.st !== 'want'), JSON.stringify(imageList(d).map((r) => [r.st, r.found])));
  } finally { go(); R.env.canvas = c0; R.env.lib = l0; L.dispose(); R.dropPdfs(); }
});
