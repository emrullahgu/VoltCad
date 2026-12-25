// r6 dördüncü denetim: boş / hatalı pencere alanları, eksik sayfa, atlanan içerik iletisi, çizimler arası yapıştırma, geri alınan yol.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePdf } from './pdf-fixture.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { setHost, registry } from '../src/ext-api.js';
import { importPdf2 } from '../src/pdfimport2.js';
import { makePdfUnderlay, isPdfUnderlay, underKey } from '../src/raster/pdfunder.js';
import { makeImage } from '../src/raster/image.js';
import { rasterState } from '../src/raster/state.js';
import { clipFiles, relinkClip } from '../src/raster/edit.js';
import { buildClip, encodeClip, decodeClip, planPaste } from '../src/clipboard/clip.js';
import * as R from '../src/raster/pdfrender.js';
import { relinkPaths } from '../src/ext/images.js';
import { linesToEntities } from '../src/ext/imagevector.js';
import { runPdfImport } from '../src/ext/pdfimport2.js';
import '../src/ext/pdfattach.js';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
Object.assign(R.env, { lib: async () => pdfjs, canvas: () => { throw new Error('tuval yok'); } });
const all = (n) => [n, ...(n?.kids || []).flatMap(all)];
const el = (t, a, ...k) => Object.assign({ t, value: k.find((o) => o?.t === 'option')?.value ?? '', style: {}, dataset: {}, kids: k, append(...x) { this.kids.push(...x); }, replaceChildren() {} }, a);
function editor(doc) {
  const msgs = [], renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e6, -1e6, 1e6, 1e6], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
  const say = (m) => msgs.push(m), app = { renderer, doc, message: say, prompt() {}, onTool() {} }, ed = new Editor(app), h = { doc, modelDoc: doc, app, editor: ed, renderer, h: el, toast: say };
  setHost(h);
  return { ed, h, msgs };
}
/** Pencereyi açar; act(girişler, tamam) çalışır, kapanmadıysa null döner */
const dialog = (h, act) => { const st = { closed: 0 }; h.openDlg = (f) => new Promise((res) => { const form = el('form'); f(form, res, () => { st.closed++; }); const n = all(form); act(n.filter((q) => q?.t === 'input'), () => n.filter((q) => q?.t === 'button').at(-1).onclick(), st); if (!st.closed) res(null); }); return st; };
const tick = (n = 5) => new Promise((r) => { setTimeout(r, n); });
const under = (o = {}) => makePdfUnderlay({ path: 'a.pdf', key: 'a - 1', wpt: 100, hpt: 100, x: 0, y: 0, scale: 72, ...o });

test('IMAGEADJUST / PDFADJUST: silinen ya da aralık dışı alan 0 ya da varsayılan olarak yazılmaz', async () => {
  for (const [cmd, e] of [['IMAGEADJUST', makeImage({ path: 'a.png', key: 'a', w: 10, h: 10, x: 0, y: 0, width: 10, props: { layer: '0' } })], ['PDFADJUST', { ...under(), contrast: 60, fade: 30 }]]) {
    const d = new CadDocument(), [id] = d.addEntities('x', [e]), { ed, h, msgs } = editor(d), before = structuredClone(d.items.get(id).e), n = d.undoStack.length;
    ed.sel.add(id);
    const st = dialog(h, (inp, ok) => {
      for (const bad of ['', 'x', '500']) for (const i of cmd === 'PDFADJUST' ? [0, 1] : [0, 1, 2]) { const v = inp[i].value; inp[i].value = bad; const m = msgs.length; ok(); assert.equal(msgs.length, m + 1, `${cmd} ${i} "${bad}"`); assert.doesNotMatch(msgs.at(-1), /undefined|NaN|null/); inp[i].value = v; }
    });
    ed.input(cmd); await tick();
    assert.equal(st.closed, 0); assert.equal(d.undoStack.length, n); assert.deepEqual(d.items.get(id).e, before);
    dialog(h, (inp, ok) => { inp[0].value = '40'; ok(); }); ed.sel.add(id); ed.input(cmd); await tick();
    assert.equal(d.items.get(id).e[cmd === 'PDFADJUST' ? 'contrast' : 'brightness'], 40);
  }
});
test('PDFFRAME, PDFOSNAP, IMAGEFRAME: boş değer 0 sayılmaz', () => {
  for (const k of ['PDFFRAME', 'PDFOSNAP', 'IMAGEFRAME']) { const v = [...(registry.sysvars.values?.() || Object.values(registry.sysvars))].find((q) => q.name === k) || registry.sysvars[k]; for (const x of ['', null, undefined]) assert.throws(() => v.normalize(x), Error, k); assert.equal(v.normalize('0'), 0); }
});
test('PDFATTACH: boş alanlar ve bir bölümü olmayan sayfa aralığı kabul edilmez; bozuk sayfa atlanır ve söylenir', async () => {
  const src = Buffer.from(makePdf({ pages: [1, 2, 3].map(() => ({ w: 72, h: 72, content: '0 0 m 9 9 l S' })) })).toString('latin1');
  const pdf = new Uint8Array(Buffer.from(src.replace('8 0 obj\n<< ', '8 0 obj\n42%'), 'latin1')), w0 = globalThis.window; // 3. sayfa bozuk
  try {
    globalThis.window = { desktop: { call: async (_n, m) => (m === 'pick' ? { path: 'C:\\p\\a.pdf', bytes: pdf } : m === 'read' ? null : []) } };
    const d = new CadDocument(), { ed, h, msgs } = editor(d);
    dialog(h, (inp, ok, st) => {
      const no = (i, v, re) => { const o = inp[i].value; inp[i].value = v; ok(); assert.equal(st.closed, 0, `${i} "${v}"`); assert.match(msgs.at(-1), re); inp[i].value = o; };
      no(0, '', /Sayfa/); no(0, '1,9', /9/); no(0, '1-9', /1-9/); no(0, '1,x', /x/); no(1, '', /Ölçek/); no(1, '0', /Ölçek/); no(2, '', /Dönme/); no(2, '9O', /Dönme/); no(3, '', /Soldurma/);
      inp[0].value = '*'; inp[1].value = '1'; ok(); assert.equal(st.closed, 1);
    });
    ed.input('PDFATTACH');
    for (let i = 0; i < 300 && !/sol alt/.test(ed.tool?.prompt || ''); i++) await tick(10);
    ed.input('0,0');
    assert.deepEqual([...d.items.values()].map((i) => i.e._idef.page), ['1', '2']); assert.match(msgs.at(-1), /2 sayfa.*okunamadı: 3$/);
  } finally { globalThis.window = w0; }
});
test('PDFIMPORT penceresi: boş ölçek 1, boş nokta 0 sayılmaz; olmayan sayfa sessizce atlanmaz', async () => {
  const { h, msgs } = editor(new CadDocument()), pdf = makePdf({ pages: [{ content: '10 10 m 90 90 l S' }] }), g = await import('../src/pdfimport.js');
  if (!g.loadPdfjs) return;
  const st = dialog(h, (inp, ok) => { for (const [i, v] of [[0, ''], [0, '1,7'], [1, ''], [1, '0'], [2, ''], [3, ''], [4, '']]) { const o = inp[i].value, m = msgs.length; inp[i].value = v; ok(); assert.equal(msgs.length, m + 1, `${i} "${v}"`); inp[i].value = o; } st0.ran = 1; });
  const st0 = { ran: 0 };
  await runPdfImport('a.pdf', pdf.buffer.slice(0));
  assert.equal(st0.ran, 1, msgs.join('|')); assert.equal(st.closed, 0);
});
test('PDF içe aktarma: alınmayan görüntü ve nesne sınırı sayılır', async () => {
  const img = 'q 50 0 0 50 0 0 cm BI /W 1 /H 1 /BPC 8 /CS /G ID a EI Q ', pdf = (c) => makePdf({ pages: [{ content: c }] });
  const a = await importPdf2(pdf(img + '10 10 m 90 90 l S'), { units: 4 }, pdfjs); assert.equal(a.stats.images, 1); assert.equal(a.stats.truncated, 0); assert.equal(a.entities.length, 1);
  const b = await importPdf2(pdf(Array.from({ length: 30 }, (_, i) => `0 ${i * 5} m 90 ${i * 7} l S`).join(' ')), { units: 4, maxEntities: 5, join: false }, pdfjs); assert.equal(b.stats.truncated, 1);
});
test('başka klasördeki çizime yapıştırma: göreli yol aynı dosyayı göstermeyi sürdürür', () => {
  const a = new CadDocument(), b = new CadDocument(), path = '.\\pdf\\a.pdf', file = 'C:\\p\\pdf\\a.pdf', e = under({ path });
  a.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0 }, entities: [under({ path })] });
  const ids = a.addEntities('x', [e, { type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 }]);
  rasterState(a.blocks).files.set(underKey(e), { path, st: 'ok', found: file });
  const clip = buildClip(a, ids); clip.files = clipFiles(a.blocks, clip);
  const got = decodeClip(encodeClip(clip).text), paste = (d, host) => { const p = planPaste(d, relinkClip(got, d.blocks, host)); return [p.ents.find(isPdfUnderlay)._idef.path, p.blocks.get('B')?.entities[0]._idef.path]; };
  assert.deepEqual(paste(b, 'C:\\q\\b.dxf'), ['..\\p\\pdf\\a.pdf', '..\\p\\pdf\\a.pdf']);
  assert.deepEqual(paste(b, null), [file, file]);
  assert.equal(paste(b, 'C:\\p\\b.dxf')[0], path); assert.equal(paste(a, 'C:\\p\\a.dxf')[0], path);
  assert.equal(relinkClip({ ...got, files: { [path]: '\\\\srv\\x\\a.pdf' } }, b.blocks, null).entities[0]._idef.path, path); // ağ yolu panodan sızmaz
});
test('farklı klasöre kaydettikten sonra geri alınan altlık dosyasını kaybetmez', () => {
  const d = new CadDocument(), path = '.\\a.pdf', [id, keep] = d.addEntities('x', [under({ path }), under({ path: '.\\b.pdf', key: 'b - 1' })]);
  editor(d);
  for (const it of [...d.items.values()]) rasterState(d.blocks).files.set(underKey(it.e), { path: it.e._idef.path, st: 'ok', found: 'C:\\p\\' + it.e._idef.path.slice(2), w: 100, h: 100 });
  d.transformIds('taşı', [keep], [1, 0, 0, 1, 5, 0]); d.deleteIds('sil', [id]);
  relinkPaths(d, 'C:\\q\\b.dxf'); d.undo(); d.undo();
  assert.deepEqual([id, keep].map((i) => d.items.get(i).e._idef.path), ['..\\p\\a.pdf', '..\\p\\b.pdf']);
  assert.equal(rasterState(d.blocks).files.get(underKey(d.items.get(id).e))?.found, 'C:\\p\\a.pdf');
});
test('PDFALTLIKAL, RESIMCIZGI: birden çok seçimde yalnız ilki sessizce işlenmez', async () => {
  for (const cmd of ['PDFALTLIKAL', 'RESIMCIZGI']) {
    const d = new CadDocument(), ids = d.addEntities('x', [under(), under({ x: 200 })]), { ed, h, msgs } = editor(d);
    for (const it of d.items.values()) rasterState(d.blocks).files.set(underKey(it.e), { path: 'a.pdf', st: 'ok', w: 100, h: 100, with: async () => { throw new Error('dosya silinmiş'); } });
    let opened = 0; h.openDlg = async () => { opened++; return null; };
    ids.forEach((i) => ed.sel.add(i)); ed.input(cmd); await tick();
    assert.equal(opened, 0); assert.match(msgs.at(-1), /2 seçili/);
    if (cmd === 'PDFALTLIKAL') { ed.sel.clear(); ed.sel.add(ids[0]); ed.input(cmd); await tick(); assert.match(msgs.at(-1), /okunamadı/); }
    ed.sel.clear(); ed.input(cmd); await tick(); assert.match(msgs.at(-1), /seçin/); // boş seçim, hata fırlatmaz
  }
});
test('RESIMCIZGI: dosyanın en–boyu kayıttan farklıysa çizgi resmin göründüğü yere düşer', () => {
  const e = makeImage({ path: 'a.png', key: 'a', w: 100, h: 100, x: 0, y: 0, width: 100, props: { layer: '0' } }); // dosya artık 100 × 200
  const [l] = linesToEntities(e, [[[-0.5, 199.5], [99.5, -0.5]]], 1, {}, 2);
  for (const [a, b] of [[l.startPoint, [0, 0]], [l.endPoint, [100, 100]]]) assert.ok(Math.hypot(a.x - b[0], a.y - b[1]) < 1e-9, JSON.stringify(a));
});
test('PDFLAYERS: başka PDF\'i gösteren seçili altlık atlanınca söylenir', async () => {
  const d = new CadDocument(), [a, b] = d.addEntities('x', [under(), under({ path: 'b.pdf', key: 'b - 1' })]), { ed, h, msgs } = editor(d);
  rasterState(d.blocks).files.set(underKey(d.items.get(a).e), { path: 'a.pdf', st: 'ok', w: 100, h: 100, layers: [{ name: 'Duvar', visible: true }] });
  dialog(h, (inp, ok) => { inp[0].checked = false; ok(); });
  ed.sel.add(a); ed.sel.add(b); ed.input('PDFLAYERS'); await tick();
  assert.deepEqual([a, b].map((i) => d.items.get(i).e._und.lay), [['-Duvar'], []]); assert.match(msgs.at(-1), /a\.pdf.*1 altlık başka/);
});
