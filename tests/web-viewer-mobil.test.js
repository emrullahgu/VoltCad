// Web görüntüleyici: taranmış PDF, süzülmüş dil kataloğu, çevrimdışı okuyucu grubu, telefon düzeni ve dokunmatik (tarayıcısız).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { rasterPlan, rasterBudget, rasterPages, imageCoverage, RASTER_LAYER } from '../src/viewer/pdfraster.js';
import { reachableSources, usedStrings, mergeCatalogs, missingModules } from '../tools/viewer-locales.mjs';
import { CadDocument } from '../src/document.js';
import { classifyAsset } from '../src/pwa/plan.js';
import { createViewerOpen } from '../src/viewer/open.js';
import { printViewer } from '../src/viewer/print.js';
import { openPdf, closePdf, inspectPdf, importPdfDoc, parsePageRange } from '../src/pdfimport2.js';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

/** Resim içeren küçük PDF: sayfa 200×100 punto; içerik akışı verilir. */
function makePdf(content) {
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R/Resources<</XObject<</I 5 0 R>>>>>>',
    `<</Length ${content.length}>>stream\n${content}\nendstream`,
    '<</Type/XObject/Subtype/Image/Width 2/Height 2/ColorSpace/DeviceGray/BitsPerComponent 8/Length 4>>stream\nABCD\nendstream'];
  let s = '%PDF-1.4\n'; const off = [];
  objs.forEach((o, i) => { off.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = s.length;
  return new Uint8Array(Buffer.from(s + `xref\n0 6\n0000000000 65535 f \n${off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`, 'latin1'));
}
async function coverage(content) {
  const pdf = await pdfjs.getDocument({ data: makePdf(content), verbosity: 0 }).promise;
  const page = await pdf.getPage(1);
  const c = imageCoverage(await page.getOperatorList(), pdfjs.OPS, 200 * 100);
  await pdf.loadingTask.destroy();
  return c;
}

test('resim oranı gerçek pdf.js işlem listesinden: tam sayfa tarama, küçük logo, iç içe dönüşüm', async () => {
  near(await coverage('q 200 0 0 100 0 0 cm /I Do Q'), 1);
  near(await coverage('q 20 0 0 10 0 0 cm /I Do Q 0 0 m 5 5 l S'), 0.01);
  near(await coverage('q 2 0 0 2 0 0 cm q 50 0 0 50 0 0 cm /I Do Q Q'), 0.5);
  assert.equal(await coverage('0 0 m 5 5 l S'), 0);
});

test('resim bütçesi: iOS tuval sınırı, telefon toplamı, çok sayfada okunur çözünürlük', () => {
  const m = rasterBudget(true), d = rasterBudget(false), A0 = { w: 2384, h: 3370 }, A4 = { w: 595, h: 842 };
  for (const b of [m, d]) for (const pg of [[A0], [A4], Array(5).fill(A0), Array(200).fill(A4), [{ w: 14400, h: 100 }]]) {
    const p = rasterPlan(pg, b);
    let total = 0;
    p.scales.forEach((s, i) => {
      const w = pg[i].w * s, h = pg[i].h * s;
      assert.ok(w * h <= Math.min(b.pagePx, 16777216 * (b === m ? 1 : 2)) + 1 && Math.max(w, h) <= b.maxSide + 1e-6);
      total += w * h;
    });
    assert.ok(total <= b.totalPx + 1);
    assert.equal(p.scales.length + p.dropped, pg.length);
  }
  near(rasterPlan([A4], d).scales[0], 300 / 72);
  assert.equal(rasterPlan(Array(200).fill(A4), m).dropped, 200 - 12);
});

/** Sahte sayfa ve tuval: paint(x) false → tek renk (boş) sayfa. */
function fakePdf(sizes, { blankPages = [] } = {}) {
  const canvases = [];
  return {
    canvases, canvas: () => { const c = { width: 0, height: 0, no: 0, toDataURL: () => 'data:image/jpeg;base64,AA', getContext: () => ({ fillRect() {},
      getImageData: (_x, _y, w) => { const u = new Uint32Array(w).fill(0xffffffff); if (!blankPages.includes(c.no)) u[w >> 1] = 1; return { data: new Uint8ClampedArray(u.buffer) }; } }) }; canvases.push(c); return c; },
    getPage: async (n) => ({ getViewport: ({ scale }) => ({ width: sizes[n - 1][0] * scale, height: sizes[n - 1][1] * scale, transform: [scale, 0, 0, -scale, 0, 0] }),
      getOperatorList: async () => ({ fnArray: [], argsArray: [] }), render: (o) => { o.canvas.no = n; return { promise: Promise.resolve() }; }, cleanup() {} }),
  };
}

test('taranmış sayfa kâğıt ölçüsünde IMAGE olur; sayfalar vektör içe aktarmayla aynı yerde; tuval boşaltılır; boş sayfa sayılır', async () => {
  const P = fakePdf([[595.276, 841.89], [841.89, 595.276], [100, 100]], { blankPages: [3] });
  const r = await rasterPages(P, [1, 2, 3], pdfjs, { all: true, canvas: P.canvas, budget: rasterBudget(true) });
  assert.deepEqual([r.entities.length, r.blank, r.dropped], [2, 1, 0]);
  assert.ok(P.canvases.every((c) => c.width === 0 && c.height === 0), 'tuval belleği bırakıldı');
  const doc = new CadDocument();
  doc.load({ layers: [{ name: '0', colorIndex: 7 }, { name: RASTER_LAYER, colorIndex: 7 }], blocks: [], entities: r.entities, header: { INSUNITS: 4 } }, 'tarama.pdf');
  const e = doc.extents();
  near(e[0], 0, 1e-3); near(e[1], 0, 1e-3); near(e[2], 210 + 10 + 297, 0.01); near(e[3], 297, 0.01);
  // vektörel sayfada (resim oranı düşük) altlık eklenmez
  assert.equal((await rasterPages(P, [1], pdfjs, { canvas: P.canvas })).entities.length, 0);
});

test('PDF açma: taranmış PDF resim olarak yüklenir; boş ya da parolalı PDF açık çizime dokunmaz; vektörde resim hatası açmayı bozmaz', async () => {
  const { createPdfOpener } = await import('../src/viewer/pdfopen.js');
  const run = async (engine) => {
    const doc = new CadDocument();
    doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } }], header: {} }, 'eski.dxf');
    const toasts = [];
    const H = { modelDoc: doc, app: { fileName: 'eski.dxf' }, toast: (m, e) => toasts.push([m, !!e]), renderer: {}, editor: { cancel() {}, sel: new Set() } };
    const E = { loadPdfjs: async () => ({}), openPdf: async () => ({}), inspectPdf: async () => ({ pages: 1 }), closePdf: async () => {}, importPdfDoc: async () => ({ entities: [], layers: [], page: 1, pages: 1, pageList: [1] }), ...engine };
    const ce = console.error, cw = console.warn; console.error = console.warn = () => {};
    try { return { ok: await createPdfOpener({ hostFn: () => H, engine: E, ask: null })('t.pdf', new ArrayBuffer(0), {}), doc, toasts }; } finally { console.error = ce; console.warn = cw; }
  };
  const img = { type: 'IMAGE', layer: RASTER_LAYER, _src: 'data:image/jpeg;base64,AA', _frame: false, position: { x: 0, y: 0 }, uPixel: { x: 1, y: 0 }, vPixel: { x: 0, y: 1 }, imageSize: { x: 210, y: 297 } };
  const seen = [];
  const a = await run({ rasterPages: async (_p, pages, _l, o) => { seen.push([pages, o.all]); return { entities: [{ ...img }], dropped: 0, blank: 0 }; } });
  assert.deepEqual([a.ok, a.doc.name, a.doc.items.size, a.doc.dirty, a.doc.undoStack.length], [true, 't.pdf', 1, false, 0]);
  assert.deepEqual(seen, [[[1], true]]);
  assert.ok(a.doc.layers.has(RASTER_LAYER) && !a.toasts[0][1]);
  const b = await run({ rasterPages: async () => ({ entities: [], dropped: 0, blank: 1 }) });
  assert.deepEqual([b.ok, b.doc.name, b.toasts[0][1]], [false, 'eski.dxf', true]);
  const c = await run({ openPdf: async () => { throw Object.assign(new Error('No password given'), { name: 'PasswordException' }); } });
  assert.deepEqual([c.ok, c.doc.name], [false, 'eski.dxf']);
  assert.match(c.toasts[0][0], /parola/);
  const LINE = { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 9, y: 9 } };
  const d = await run({ importPdfDoc: async () => ({ entities: [LINE], layers: [], page: 1, pages: 1 }), rasterPages: async () => { throw new Error('bellek'); } });
  assert.deepEqual([d.ok, d.doc.items.size], [true, 1]);
});

test('dil kataloğu süzgeci: dinamik çevrilen metin ve bağlamlı anahtar korunur, kullanılmayan atılır, öncelik sırası aynı', (tc) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-kat-'));
  tc.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const w = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
  w('src/a.js', "import { t } from './i18n.js';\nimport('./b.js');\nnew Worker(new URL('./isci.js', import.meta.url));\nconst M = import.meta.glob(['./ext/*.js', '!./ext/yok.js'], { eager: true });\nt('Doğrudan');");
  w('src/i18n.js', ''); w('src/b.js', "export const TABLO = { ad: 'Tablodan' };"); w('src/isci.js', "const x = `Şablon`;"); w('src/ext/var.js', "tc('menü', etiket); const L = ['Bağlamlı'];"); w('src/ext/yok.js', "t('Dışlanan')");
  w('src/locales/en/a.json', JSON.stringify({ '// not': 'x', Doğrudan: 'Direct', Tablodan: 'Eski', Dışlanan: 'Excluded' }));
  w('src/locales/en/b.json', JSON.stringify({ Tablodan: 'From table', Şablon: 'Template', 'menü\u0004Bağlamlı': 'Ctx' }));
  w('src/locales/en/_missing.json', JSON.stringify({ Doğrudan: 'YANLIŞ' }));
  const files = reachableSources([path.join(dir, 'src/a.js')]);
  assert.deepEqual([...files].map((f) => path.basename(f)).sort(), ['a.js', 'b.js', 'i18n.js', 'isci.js', 'var.js']);
  assert.deepEqual(mergeCatalogs(path.join(dir, 'src/locales/en'), usedStrings(files)), { Doğrudan: 'Direct', Tablodan: 'From table', Şablon: 'Template', 'menü\u0004Bağlamlı': 'Ctx' });
  assert.deepEqual(missingModules([...files, path.join(dir, 'src/ext/yok.js'), path.join(dir, 'node_modules/x/i.js')], files, dir), ['src/ext/yok.js']);
});

test('çevrimdışı: açılan türün okuyucusu ve pdf.js resim çözücüleri doğru önbellek grubunda', async () => {
  const { readerGroup } = await import('../src/viewer/app.js');
  assert.deepEqual(['a.DWG', 'b.dxf', 'c.pdf', '', undefined, 'd.vcad'].map(readerGroup), ['dwg', 'dwg', 'pdf', null, null, null]);
  for (const f of ['jbig2', 'openjpeg', 'qcms_bg']) assert.deepEqual(classifyAsset({ fileName: `pdfwasm/${f}.wasm` }), { tier: 'lazy', group: 'pdf' });
});

test('görüntüleyici açılışı: uzantı, boş dosya ve bellek onayı okuma öncesinde, hata sonrası tekrar açılabilir', async () => {
  const messages = [], opened = [];
  const open = createViewerOpen({ toast: (m) => messages.push(m), confirm: async () => false }, { mobile: true, deviceMemoryGB: 1 });
  const read = () => assert.fail('dosya okunmamalı');
  const route = (name, data) => opened.push([name, data.byteLength]);
  for (const [name, size] of [['x.vcad', 10], ['a.dxf', 0], ['b.PDF', 65 * 1048576]]) {
    assert.equal(await open({ name, size, arrayBuffer: read }, route), false);
  }
  await open({ name: 'x.dwg', size: 1, arrayBuffer: async () => { throw new Error('erişim'); } }, route);
  assert.match(messages.at(-1), /erişim/);
  let finish;
  const first = open({ name: 'a.DXF', buffer: new ArrayBuffer(2) }, () => new Promise((resolve) => { finish = resolve; }));
  assert.equal(await open({ name: 'b.dwg', size: 1, arrayBuffer: read }, route), false);
  finish();
  await first;
  await open({ name: 'b.dwg', buffer: new ArrayBuffer(3) }, route);
  assert.deepEqual(opened, [['b.dwg', 3]]);
});

test('DWG/DXF: görüntüleyicide kayıt kopyaları olmadan aynı model, katman ve paftalar okunur', async () => {
  const { LibreDwg, Dwg_File_Type, Dwg_Object_Type } = await import('@mlightcad/libredwg-web');
  const { parseDrawing } = await import('../src/parsecore.js');
  const { fileURLToPath } = await import('node:url');
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  for (const name of ['example_2018.dwg', 'layout_test.dxf']) {
    const bytes = fs.readFileSync(new URL('../samples/' + name, import.meta.url));
    const parse = (viewer) => parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, Uint8Array.from(bytes).buffer, { viewer });
    const full = parse(false), view = parse(true);
    assert.ok(full.dwgSource || full.srcDxf);
    assert.ok(!view.dwgSource && !view.srcDxf);
    assert.deepEqual(view.layers, full.layers);
    assert.deepEqual(view.layouts, full.layouts);
    assert.deepEqual(view.entities.map((e) => [e.type, e.layer]), full.entities.map((e) => [e.type, e.layer]));
  }
});

test('görüntüleyici başlangıcı: kayıt ve paylaşım kapalı, PDF komutları yazdırmaya bağlı, eski resim önbelleği boşaltılır', async () => {
  const { registry, setHost } = await import('../src/ext-api.js');
  const { isReviewLocked } = await import('../src/ext/review.js');
  await import('../src/ext/reviewprint.js');
  const doc = new CadDocument(), messages = [];
  const renderer = { doc, imgCache: new Map([['eski', {}]]), adjCache: new Map([['eski', {}]]) };
  registry.filePlatform = { save: () => assert.fail('dosyaya yazma') };
  registry.actions.recentfiles = () => assert.fail('yerel kopya');
  registry.commands.SONDOSYALAR = 'recentfiles';
  setHost({ modelDoc: doc, doc, renderer, app: {}, toast: (m) => messages.push(m), saveBlob: () => assert.fail('PDF indirme') });
  assert.ok(isReviewLocked());
  assert.equal(await registry.filePlatform.save({}), null);
  assert.equal(registry.commands.SONDOSYALAR, undefined);
  assert.equal(registry.actions.recentfiles, undefined);
  assert.equal(registry.actions.reviewpdf, registry.actions.reviewprint);
  assert.equal(registry.actions.reviewpublish(), false);
  assert.equal(registry.actions.reviewpdf(), false);
  assert.equal(messages.length, 2);
  doc.load({ layers: [], entities: [], blocks: [] }, 'yeni.dxf');
  assert.deepEqual([renderer.imgCache.size, renderer.adjCache.size], [0, 0]);
});

test('PDF: bozuk dosyanın işçisi kapatılır, aktarılan tampon kopyalanmaz, çok büyük aralık sınırlanır', async () => {
  let destroyed = 0;
  const buf = new ArrayBuffer(10);
  const lib = { getDocument: ({ data }) => {
    assert.equal(data.buffer, buf);
    return { promise: Promise.reject(new Error('bozuk')), destroy: async () => { destroyed++; } };
  } };
  await assert.rejects(openPdf(buf, lib, {}, { transfer: true }), /bozuk/);
  assert.equal(destroyed, 1);
  assert.equal(parsePageRange('*', 1e9, 32).length, 33);
  assert.equal(parsePageRange('1-999999999', 1e9, 32).length, 33);
  const doc = await openPdf(makePdf('0 0 m 5 5 l S 0 0 m 10 10 l S'), pdfjs);
  try {
    const r = await importPdfDoc(doc, { strictLimit: true, maxEntities: 1, join: false }, pdfjs);
    assert.equal(r.stats.truncated, true);
  } finally { await closePdf(doc); }
});

test('PDF: nesne sınırında kısmi çizim yüklenmez, eski belge ve seçim korunur', async () => {
  const { createPdfOpener } = await import('../src/viewer/pdfopen.js');
  const doc = new CadDocument();
  doc.load({ entities: [], layers: [], blocks: [] }, 'eski.dwg');
  const H = { modelDoc: doc, app: { fileName: doc.name }, editor: { sel: new Set([4]) }, toast: () => {} };
  let closed = 0;
  const engine = {
    loadPdfjs: async () => ({}), openPdf: async () => ({}), inspectPdf: async () => ({ pages: 1 }),
    closePdf: async () => { closed++; }, importPdfDoc: async () => ({ entities: [{}], stats: { truncated: true } }),
  };
  assert.equal(await createPdfOpener({ hostFn: () => H, engine })('eksik.pdf', new ArrayBuffer(1)), false);
  assert.deepEqual([closed, doc.name, H.app.fileName, ...H.editor.sel], [1, 'eski.dwg', 'eski.dwg', 4]);
});

test('pafta baskısı: model boş olsa da paftalar çizilir, geçerli görünüm korunur ve bellek sınırında baskı başlamaz', (tc) => {
  const previous = { window: globalThis.window, document: globalThis.document };
  tc.after(() => { for (const [key, v] of Object.entries(previous)) if (v === undefined) delete globalThis[key]; else globalThis[key] = v; });
  const output = [], pages = [], notices = [];
  const el = (tag) => ({ tag, kids: [], append(...nodes) { this.kids.push(...nodes); }, remove() {},
    getContext: () => ({}), toDataURL: () => 'data:image/png;base64,AA' });
  globalThis.document = { createElement: el, getElementById: () => null, body: { append: (n) => output.push(n) } };
  globalThis.window = { print: () => assert.fail('resimler yüklenmeden yazdırma'), addEventListener() {} };
  const layout = { limits: [0, 0, 420, 297], paperDoc: { name: 'A' }, viewports: [] };
  const renderer = { layout, doc: { items: new Map() }, drawTo: () => assert.fail('model çizilmemeli'),
    drawLayout(_ctx, w, h, view, opts) { pages.push([this.layout.paperDoc.name, w > h, view.cx, opts.noSelection]); } };
  const modelDoc = { items: new Map(), layouts: [{ name: 'A' }, { name: 'B' }], paperDoc: (s) => s };
  const host = { renderer, modelDoc, app: { layoutLimits: () => layout.limits }, toast: (m) => notices.push(m) };
  assert.equal(printViewer(host, true, rasterBudget(true)), true);
  assert.deepEqual(pages, [['A', true, 210, true], ['B', true, 210, true]]);
  assert.equal(output[0].kids.filter((n) => n.tag === 'img').length, 2);
  assert.equal(renderer.layout, layout);
  assert.equal(printViewer(host, true, { pagePx: 1e6, totalPx: 1e6 }), false);
  assert.equal(output.length, 1);
  assert.match(notices[0], /Bellek/);
});

test('telefon düzeni: gizlenen marka seçicisi viewer.html ile eşleşir; dokunmatik düğmeler inceleme çubuğunun altında, geri al yok', () => {
  const app = rd('src/viewer/app.js'), html = rd('viewer.html'), g = rd('src/ext/touchgest.js');
  assert.ok(app.includes('.brand-word') && html.includes('class="brand-word"') && !app.includes('.brand span'));
  assert.match(g, /body\.review-mode \.vc-touchnav \{ top: calc\(68px/);
  assert.match(g, /body\.review-mode \.vc-touchnav \.vc-edit \{ display: none/);
  assert.equal((g.match(/classList\.add\('vc-edit'\)/g) || []).length, 2);
  assert.match(g, /multiTap: reviewing\(\) \? 0/);
});

test('yazdırma: yeni pencere açılamazsa aynı sayfadan .print-area ile yazdırılır, önceki alan silinir', async () => {
  const { printCanvas } = await import('../src/exporters.js');
  const body = [], ev = {};
  const el = (tag) => ({ tag, kids: [], append(...k) { this.kids.push(...k); }, remove() { body.splice(body.indexOf(this), 1); }, set src(v) { this._s = v; this.onload?.(); } });
  const old = { window: globalThis.window, document: globalThis.document };
  let printed = 0;
  globalThis.window = { open: () => null, print: () => printed++, addEventListener: (k, f) => { ev[k] = f; } };
  globalThis.document = { createElement: el, body: { append: (x) => body.push(x) }, getElementById: (id) => body.find((x) => x.id === id) };
  try {
    const c = { width: 200, height: 100, toDataURL: () => 'data:image/png;base64,AA' };
    assert.equal(printCanvas(c, 'x'), true);
    assert.equal(printCanvas(c, 'x'), true);
    assert.equal(body.length, 1);
    assert.equal(body[0].className, 'print-area');
    assert.match(body[0].kids[0].textContent, /A3 landscape/);
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(printed, 1, 'yerine yenisi gelen iş basılmaz');
    delete globalThis.window.print;
    assert.equal(printCanvas(c, 'x'), false);
  } finally { Object.assign(globalThis, old); if (old.window === undefined) delete globalThis.window; if (old.document === undefined) delete globalThis.document; }
});

test('yazdırma: çözülmesi süren resim beklenir; bozuk resim yazdırmayı engellemez, kullanıcı uyarılır', async (tc) => {
  const previous = { window: globalThis.window, document: globalThis.document };
  tc.after(() => { for (const [key, v] of Object.entries(previous)) if (v === undefined) delete globalThis[key]; else globalThis[key] = v; });
  const output = [], notices = [];
  let draws = 0;
  globalThis.document = { createElement: (tag) => ({ tag, kids: [], append(...n) { this.kids.push(...n); }, remove() {}, getContext: () => ({}), toDataURL: () => 'data:image/png;base64,AA' }), getElementById: () => null, body: { append: (n) => output.push(n) } };
  globalThis.window = { print() {}, addEventListener() {} };
  const late = Object.assign(new EventTarget(), { complete: false, naturalWidth: 0 }), broken = { complete: true, naturalWidth: 0 };
  const layout = { limits: [0, 0, 420, 297], paperDoc: {}, viewports: [] };
  const renderer = { layout, doc: { items: new Map() }, imgCache: new Map([['a', late]]), drawLayout: () => { draws++; } };
  const host = { renderer, modelDoc: { items: new Map(), layouts: [] }, app: {}, toast: (m, e) => notices.push([m, !!e]) };
  const wait = printViewer(host);
  assert.equal(output.length, 0);
  late.complete = true; late.naturalWidth = 5;
  late.dispatchEvent(new Event('load'));
  assert.equal(await wait, true);
  assert.deepEqual([draws, output.length, notices.length], [2, 1, 0]);
  renderer.imgCache.set('b', broken);
  assert.equal(printViewer(host), true);
  assert.equal(output.length, 2);
  assert.match(notices[0][0], /1 resim/);
  // beklerken başka çizime / paftaya geçildi: eski sayfa basılmaz
  const late2 = Object.assign(new EventTarget(), { complete: false });
  renderer.imgCache.set('c', late2);
  const w2 = printViewer(host);
  renderer.layout = { ...layout };
  late2.dispatchEvent(new Event('error'));
  assert.equal(await w2, false);
  assert.equal(output.length, 2);
});

test('PDF ölçeği: ölçüm gerçek boyuta gelir; bakılan yer, katman ve resim korunur; geri alma adımı oluşmaz', async () => {
  const { applyPdfScale, pdfScale, setPdfScale, parseLength, scaleFromLength, isPdfDoc } = await import('../src/viewer/pdfscale.js');
  assert.deepEqual([parseLength('12,5'), parseLength(' 50 '), parseLength('0.5')], [12.5, 50, 0.5]);
  for (const s of ['', '-5', '1.000,5', '1e3', 'abc', '1:50']) assert.ok(Number.isNaN(parseLength(s)), s);
  near(scaleFromLength(1, 80, 4, 1000), 50); // 80 mm ölçüldü, gerçekte 4 m
  near(scaleFromLength(50, 4000, 8, 1000), 100);
  for (const a of [[1, 0, 5], [1, 5, 0], [1, 5, NaN], [1, 1e-9, 5]]) assert.ok(Number.isNaN(scaleFromLength(...a)));
  const doc = new CadDocument();
  doc.load({ header: { INSUNITS: 4 }, blocks: [], layers: [{ name: '0', colorIndex: 7 }, { name: 'DUVAR', color: 0x12ab34 }], entities: [
    { type: 'IMAGE', layer: '0', _src: 'data:image/jpeg;base64,AA', _frame: false, position: { x: 0, y: 0 }, uPixel: { x: 1, y: 0 }, vPixel: { x: 0, y: 1 }, imageSize: { x: 210, y: 297 } },
    { type: 'LINE', layer: 'DUVAR', startPoint: { x: 10, y: 10 }, endPoint: { x: 90, y: 10 } },
    { type: 'CIRCLE', layer: '0', center: { x: 20, y: 20 }, radius: 5 },
    { type: 'TEXT', layer: '0', text: 'A', startPoint: { x: 1, y: 2 }, textHeight: 3, rotation: 0 }] }, 'plan.pdf');
  setPdfScale(doc, 1);
  doc.layers.get('DUVAR').off = true;
  const H = { modelDoc: doc, app: {}, renderer: { view: { cx: 50, cy: 10, s: 4 }, request() {} }, editor: { cancel() {}, sel: new Set([1]), measure: {} }, toast() {} };
  assert.ok(isPdfDoc(doc));
  assert.equal(applyPdfScale(H, 50), true);
  let [im, ln, ci, tx] = doc.order.map((id) => doc.items.get(id).e);
  near(ln.endPoint.x - ln.startPoint.x, 4000); near(ci.radius, 250); near(tx.textHeight, 150); near(im.uPixel.x * im.imageSize.x, 10500);
  assert.equal(im._src, 'data:image/jpeg;base64,AA');
  assert.deepEqual([doc.layers.get('DUVAR').off, doc.layers.get('DUVAR').color, doc.ltscale, doc.dirty, doc.undoStack.length], [true, '#12ab34', 50, false, 0]);
  assert.deepEqual([H.renderer.view.cx, H.renderer.view.s, H.editor.measure, H.editor.sel.size], [2500, 0.08, null, 0]);
  assert.equal(applyPdfScale(H, 100), true); // 1:50'den 1:100'e: iki kat, baştan değil
  [, ln] = doc.order.map((id) => doc.items.get(id).e);
  near(ln.endPoint.x - ln.startPoint.x, 8000);
  assert.equal(pdfScale(doc), 100);
  assert.equal(applyPdfScale(H, NaN), false);
});

test('PDF parolası: sorulur, yanlışta yeniden sorulur, vazgeçilince iletisiz kapanır', async () => {
  const { createPdfOpener } = await import('../src/viewer/pdfopen.js');
  const lib = { getDocument: (o) => {
    assert.equal('onPassword' in o && o.onPassword !== undefined, false);
    let ok, no;
    const task = { promise: new Promise((a, b) => { ok = a; no = b; }), destroy: async () => {} };
    const ask = (reason) => task.onPassword((p) => { if (p instanceof Error) no(Object.assign(p, { name: 'PasswordException' })); else if (p === 'dogru') ok({ parola: p }); else ask(2); }, reason);
    setTimeout(() => ask(1), 0);
    return task;
  } };
  const run = async (answers) => {
    const doc = new CadDocument(), toasts = [], wrong = [];
    const engine = { loadPdfjs: async () => lib, openPdf: (d, l, x) => openPdf(d, l, x, { onPassword: x.onPassword }), closePdf: async () => {}, inspectPdf: async () => ({ pages: 1 }),
      importPdfDoc: async () => ({ entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 9, y: 9 } }], layers: [], page: 1, pages: 1 }) };
    const ok = await createPdfOpener({ hostFn: () => ({ modelDoc: doc, app: {}, toast: (m) => toasts.push(m) }), engine, askPw: async (_h, _n, w) => { wrong.push(w); return answers.shift(); } })('gizli.pdf', new ArrayBuffer(1));
    return { ok, wrong, toasts, name: doc.name };
  };
  const a = await run(['yanlis', 'dogru']);
  assert.deepEqual([a.ok, a.wrong, a.name], [true, [false, true], 'gizli.pdf']);
  const b = await run([null]);
  assert.deepEqual([b.ok, b.toasts.length], [false, 0]);
});

test('PDF: içeriği hasarlı sayfada okunabilen bölüm açılır ve uyarı verilir', async () => {
  const { createPdfOpener } = await import('../src/viewer/pdfopen.js');
  const doc = new CadDocument(), toasts = [], extras = [];
  const engine = { loadPdfjs: async () => pdfjs, openPdf: (d, l, x) => { extras.push(x); return openPdf(d, l, { verbosity: 0, stopAtErrors: x.stopAtErrors ?? true }, { transfer: true }); },
    closePdf, inspectPdf: async (p) => ({ pages: p.numPages }), importPdfDoc };
  const H = { modelDoc: doc, app: {}, toast: (m, e) => toasts.push([m, !!e]) };
  const cw = console.warn; console.warn = () => {};
  try {
    assert.equal(await createPdfOpener({ hostFn: () => H, engine })('hasarli.pdf', makePdf('0 0 m 50 50 l S /Yok Do 0 0 m 10 60 l S').buffer), true);
  } finally { console.warn = cw; }
  assert.equal(extras.length, 2);
  assert.equal(extras[1].stopAtErrors, false);
  assert.ok(doc.items.size >= 1);
  assert.match(toasts[0][0], /hasarlı/);
});

test('PDF ölçeği girişi: "1:50" kabul edilir, binlik mi ondalık mı belli olmayan sayı reddedilir', async () => {
  const { parseScale, parseReal } = await import('../src/viewer/pdfscale.js');
  assert.deepEqual(['50', '1:50', ' 1 / 200 ', '12,5', '1000', '0.125', '1'].map(parseScale), [50, 50, 200, 12.5, 1000, 0.125, 1]);
  for (const s of ['1.250', '1,000', '1:2.500', '2:1', '1:', '']) assert.ok(Number.isNaN(parseScale(s)), s);
  assert.equal(parseReal('1.250', 1000), 1.25);
  for (const u of [1, 10]) assert.ok(Number.isNaN(parseReal('1.250', u)));
  assert.equal(parseReal('1250', 1), 1250);
});

test('bütün paftaları yazdırma: ikinci paftanın resmi de beklenir; beklerken başka dosya açılırsa basılmaz', async (tc) => {
  const previous = { window: globalThis.window, document: globalThis.document };
  tc.after(() => { for (const [key, v] of Object.entries(previous)) if (v === undefined) delete globalThis[key]; else globalThis[key] = v; });
  const output = [], notices = [];
  globalThis.document = { createElement: (tag) => ({ tag, kids: [], append(...n) { this.kids.push(...n); }, remove() {}, getContext: () => ({}), toDataURL: () => 'data:image/png;base64,AA' }), getElementById: () => null, body: { append: (n) => output.push(n) } };
  globalThis.window = { print() {}, addEventListener() {} };
  const imgs = [], shown = [];
  const renderer = { layout: null, doc: { items: new Map() }, imgCache: new Map(), drawLayout() {
    const k = this.layout.paperDoc.name; // gerçek çizici gibi: resim ilk çizimde istenir, hazır değilse atlanır
    let img = this.imgCache.get(k);
    if (!img) { img = Object.assign(new EventTarget(), { complete: false, naturalWidth: 0 }); this.imgCache.set(k, img); imgs.push(img); }
    if (img.complete) shown.push(k);
  } };
  const modelDoc = { items: new Map(), layouts: [{ name: 'A' }, { name: 'B' }], paperDoc: (s) => s };
  const host = { renderer, modelDoc, app: { layoutLimits: () => [0, 0, 420, 297] }, toast: (m) => notices.push(m) };
  const finish = () => { for (const i of imgs.splice(0)) { i.complete = true; i.naturalWidth = 4; i.dispatchEvent(new Event('load')); } };
  const w = printViewer(host, true);
  finish();
  assert.equal(await w, true);
  assert.deepEqual([shown, output.length, notices.length], [['A', 'B'], 1, 0]);
  renderer.imgCache.clear();
  const w2 = printViewer(host, true);
  modelDoc.layouts = [{ name: 'C' }];
  finish();
  assert.equal(await w2, false);
  assert.equal(output.length, 1);
});

test('baskı: yazdırılmayan katman ve Defpoints modelde ve paftada basılmaz; ekran ve PNG değişmez', async (tc) => {
  const { Renderer } = await import('../src/renderer.js');
  const { renderImage } = await import('../src/exporters.js');
  const previous = { document: globalThis.document, Path2D: globalThis.Path2D };
  tc.after(() => { for (const [key, v] of Object.entries(previous)) if (v === undefined) delete globalThis[key]; else globalThis[key] = v; });
  let moves = [];
  globalThis.Path2D = class { moveTo(x, y) { moves.push([x, y]); } lineTo() {} rect() {} closePath() {} };
  globalThis.document = { createElement: () => ({ getContext: () => new Proxy({}, { get: (o, k) => o[k] ?? (() => {}), set: (o, k, v) => { o[k] = v; return true; } }) }) };
  const line = (layer, y) => ({ type: 'LINE', layer, startPoint: { x: 0, y }, endPoint: { x: 100, y } });
  const doc = new CadDocument();
  doc.load({ plotFlagsOk: true, header: {}, blocks: [], layers: [{ name: '0', colorIndex: 7, plotFlag: 1 }, { name: 'NOT', colorIndex: 1, plotFlag: 0 }, { name: 'Defpoints', colorIndex: 7, plotFlag: 1 }],
    entities: [line('0', 0), line('NOT', 10), line('Defpoints', 20)] }, 'a.dwg');
  const r = Object.assign(Object.create(Renderer.prototype), { doc, colors: {}, canvas: { width: 800, height: 600 }, dpr: 1, view: { cx: 50, cy: 10, s: 5 }, layout: null, showLw: false, lwDefault: 25, lwScale: 1 });
  const count = (o) => { moves = []; renderImage(r, { maxPx: 1000, view: r.view, ...o }); return moves.length; };
  assert.equal(count({}), 3);
  assert.equal(count({ printLayout: true }), 1);
  r.layout = { limits: [0, 0, 100, 60], paperDoc: Object.assign(Object.create(doc), {}), viewports: [] };
  assert.equal(count({ view: null, printLayout: true }), 1);
});

/** Standart güvenlik işleyicisi, 40 bit RC4 (V1 R2): gerçek parolalı PDF. */
function encryptedPdf(content, password) {
  const PAD = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex');
  const md5 = (b) => createHash('md5').update(b).digest();
  const rc4 = (key, data) => {
    const s = [...Array(256).keys()], out = Buffer.alloc(data.length);
    for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; [s[i], s[j]] = [s[j], s[i]]; }
    for (let i = 0, a = 0, b = 0; i < data.length; i++) { a = (a + 1) & 255; b = (b + s[a]) & 255; [s[a], s[b]] = [s[b], s[a]]; out[i] = data[i] ^ s[(s[a] + s[b]) & 255]; }
    return out;
  };
  const id = md5(Buffer.from('kimlik')), pw = Buffer.concat([Buffer.from(password, 'latin1'), PAD]).subarray(0, 32), O = rc4(md5(pw).subarray(0, 5), pw), P = Buffer.alloc(4);
  P.writeInt32LE(-44);
  const key = md5(Buffer.concat([pw, O, P, id])).subarray(0, 5), U = rc4(key, PAD);
  const body = rc4(md5(Buffer.concat([key, Buffer.from([4, 0, 0, 0, 0])])).subarray(0, 10), Buffer.from(content, 'latin1')).toString('latin1');
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R/Resources<<>>>>', `<</Length ${body.length}>>stream\n${body}\nendstream`];
  let s = '%PDF-1.4\n'; const off = [];
  objs.forEach((o, i) => { off.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = s.length, hex = (b) => `<${b.toString('hex')}>`;
  s += `xref\n0 5\n0000000000 65535 f \n${off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 5/Root 1 0 R/ID[${hex(id)}${hex(id)}]/Encrypt<</Filter/Standard/V 1/R 2/O${hex(O)}/U${hex(U)}/P -44>>>>\nstartxref\n${x}\n%%EOF`;
  return new Uint8Array(Buffer.from(s, 'latin1')).buffer;
}

test('PDF parolası gerçek pdf.js ile: yanlış, doğru, vazgeç ve hasarlı içerikte ikinci kez sormadan kurtarma', async () => {
  const { createPdfOpener } = await import('../src/viewer/pdfopen.js');
  const engine = { loadPdfjs: async () => pdfjs, closePdf, inspectPdf, importPdfDoc, openPdf: (d, l, x) => openPdf(d, l, { verbosity: 0, stopAtErrors: true, ...x }, { transfer: true, onPassword: x.onPassword }) };
  const run = async (content, answers) => {
    const doc = new CadDocument(), wrong = [], toasts = [], cw = console.warn;
    console.warn = () => {};
    try {
      const ok = await createPdfOpener({ hostFn: () => ({ modelDoc: doc, app: {}, toast: (m) => toasts.push(m) }), engine, askPw: async (_h, _n, w) => { wrong.push(w); return answers.shift() ?? null; } })('gizli.pdf', encryptedPdf(content, 'gizli'));
      return [ok, wrong, doc.items.size, toasts];
    } finally { console.warn = cw; }
  };
  const L = '0 0 m 100 0 l S';
  assert.deepEqual((await run(L, ['yanlış', 'gizli'])).slice(0, 3), [true, [false, true], 1]);
  assert.deepEqual(await run(L, []), [false, [false], 0, []]);
  const d = await run(`${L} /Yok Do 0 50 m 100 50 l S`, ['gizli']);
  assert.deepEqual(d.slice(0, 3), [true, [false], 2]);
  assert.match(d[3][0], /hasarlı/);
});

test('PDF beyazı kâğıt rengindedir: beyaz kutu baskıda siyah çıkmaz, üstündeki yazı iki zeminde de okunur; ölçekten sonra da', async (tc) => {
  const { loadPdfResult, viewerPdfOptions } = await import('../src/viewer/pdfopen.js');
  const { applyPdfScale } = await import('../src/viewer/pdfscale.js');
  const { Renderer } = await import('../src/renderer.js');
  const napi = await import('@napi-rs/canvas').catch(() => null); // pdfjs-dist'in isteğe bağlı bağımlılığı
  if (!napi) return tc.skip('tuval kitaplığı kurulu değil');
  const { createCanvas, Path2D } = napi;
  const old = globalThis.Path2D; globalThis.Path2D = Path2D;
  tc.after(() => { globalThis.Path2D = old; });
  const pdf = await openPdf(makePdf('0 0 1 rg 0 0 200 100 re f 1 1 1 rg 50 25 100 50 re f 0 0 0 RG 4 w 60 50 m 140 50 l S'), pdfjs);
  const doc = new CadDocument();
  try { loadPdfResult(doc, await importPdfDoc(pdf, viewerPdfOptions('1'), pdfjs), 'maske.pdf'); } finally { await closePdf(pdf); }
  const r = Object.assign(Object.create(Renderer.prototype), { doc, colors: {}, darkBg: true, selection: new Set(), canvas: { width: 400, height: 200 }, dpr: 1 });
  const pixels = (darkBg) => {
    const [x0, y0, x1, y1] = doc.extents(), c = createCanvas(400, 200), cx = c.getContext('2d');
    r.drawTo(cx, 400, 200, { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, s: 400 / (x1 - x0) }, { darkBg, noSelection: true, noGrid: true, lineWidth: 4 });
    return [[10, 10], [120, 70], [200, 100]].map(([x, y]) => '#' + [...cx.getImageData(x, y, 1, 1).data].slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join(''));
  };
  const check = () => { assert.deepEqual(pixels(false), ['#0000ff', '#ffffff', '#000000']); assert.deepEqual(pixels(true), ['#0000ff', '#1b1f24', '#ffffff']); };
  check();
  applyPdfScale({ modelDoc: doc, app: {} }, 50);
  check();
});

test('PDF: tek sayfa nesne sınırını aşarsa eksik çizim ya da ret yerine sayfa resim olarak açılır', async () => {
  const { createPdfOpener } = await import('../src/viewer/pdfopen.js');
  const { setHost } = await import('../src/ext-api.js');
  const doc = new CadDocument(), notes = [], H = { modelDoc: doc, app: {}, toast: (m, e) => notes.push([m, !!e]) };
  setHost(H);
  const engine = { loadPdfjs: async () => ({}), openPdf: async () => ({}), closePdf: async () => {}, inspectPdf: async () => ({ pages: 1 }),
    importPdfDoc: async () => ({ entities: [{ type: 'LINE', layer: '0' }], layers: [], page: 1, pages: 1, pageList: [1], stats: { truncated: true } }),
    rasterPages: async (_p, pages, _l, o) => { assert.deepEqual([pages, o.all], [[1], true]);
      return { entities: [{ type: 'IMAGE', layer: RASTER_LAYER, _src: 'data:image/jpeg;base64,AA', position: { x: 0, y: 0 }, uPixel: { x: 1, y: 0 }, vPixel: { x: 0, y: 1 }, imageSize: { x: 210, y: 297 } }], dropped: 0, blank: 0 }; } };
  assert.equal(await createPdfOpener({ hostFn: () => H, engine })('yogun.pdf', new ArrayBuffer(1)), true);
  assert.deepEqual([...doc.items.values()].map((it) => it.e.type), ['IMAGE']);
  assert.match(notes.at(-1)[0], /sınırı aştığı/);
  assert.equal(notes.at(-1)[1], true);
});

test('taramalı sayfanın üstündeki vektörler: sayfa resmi en üstte çizilir, koyu zeminde siyah yazı beyaza dönüp kaybolmaz', async (tc) => {
  const { createPdfOpener } = await import('../src/viewer/pdfopen.js');
  const { Renderer } = await import('../src/renderer.js');
  const napi = await import('@napi-rs/canvas').catch(() => null);
  if (!napi) return tc.skip('tuval kitaplığı kurulu değil');
  const old = globalThis.Path2D; globalThis.Path2D = napi.Path2D;
  tc.after(() => { globalThis.Path2D = old; });
  const page = napi.createCanvas(200, 100), px = page.getContext('2d'); // pdf.js'in çizeceği sayfa: beyaz kâğıt + siyah çizgi
  px.fillStyle = '#fff'; px.fillRect(0, 0, 200, 100); px.fillStyle = '#000'; px.fillRect(0, 45, 200, 10);
  const img = Object.assign(await napi.loadImage(page.toBuffer('image/png')), {});
  const doc = new CadDocument(), H = { modelDoc: doc, app: {}, toast() {} };
  const engine = { loadPdfjs: async () => ({}), openPdf: async () => ({}), closePdf: async () => {}, inspectPdf: async () => ({ pages: 1 }),
    importPdfDoc: async () => ({ entities: [{ type: 'LINE', layer: 'PDF', colorIndex: 256, startPoint: { x: 0, y: 50 }, endPoint: { x: 200, y: 50 } }], layers: [{ name: 'PDF', color: '#ffffff' }], page: 1, pages: 1, pageList: [1] }),
    rasterPages: async () => ({ entities: [{ type: 'IMAGE', layer: RASTER_LAYER, colorIndex: 256, _src: 'sayfa', _opacity: 1, _frame: false, position: { x: 0, y: 0 }, uPixel: { x: 1, y: 0 }, vPixel: { x: 0, y: 1 }, imageSize: { x: 200, y: 100 } }], dropped: 0, blank: 0 }) };
  assert.equal(await createPdfOpener({ hostFn: () => H, engine })('damgali.pdf', new ArrayBuffer(1)), true);
  const cache = new Map([['sayfa', { complete: true, naturalWidth: 200, naturalHeight: 100 }]]);
  const r = Object.assign(Object.create(Renderer.prototype), { doc, colors: {}, darkBg: true, imgCache: cache, canvas: { width: 200, height: 100 }, dpr: 1 });
  const c = napi.createCanvas(200, 100), cx = c.getContext('2d'), draw = cx.drawImage.bind(cx);
  cx.drawImage = (_i, ...a) => draw(img, ...a);
  r.drawTo(cx, 200, 100, { cx: 100, cy: 50, s: 1 }, { darkBg: true, noSelection: true, noGrid: true, lineWidth: 6 });
  assert.deepEqual([...cx.getImageData(100, 50, 1, 1).data].slice(0, 3), [0, 0, 0]);
  assert.deepEqual([...cx.getImageData(100, 10, 1, 1).data].slice(0, 3), [255, 255, 255]);
});

test('yarım inmiş DWG boş çizim gibi açılmaz: hata verir ya da kurtarılan kısım hasarlı diye bildirilir, sonraki sağlam dosya aynı okuyucuyla açılır', async () => {
  const { LibreDwg, Dwg_File_Type, Dwg_Object_Type } = await import('@mlightcad/libredwg-web');
  const { parseDrawing } = await import('../src/parsecore.js');
  const { fileURLToPath } = await import('node:url');
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const good = fs.readFileSync(new URL('../samples/example_2018.dwg', import.meta.url));
  const parse = (b) => parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'a.dwg', Uint8Array.from(b).buffer, { viewer: true });
  assert.throws(() => parse(good.subarray(0, Math.floor(good.length * 0.1))), /Dosya okunamadı/);
  for (const k of [0.5, 0.95]) { // r6: kurtarılabilen kısım açılır, ama hasarlı diye bildirilir
    const r = parse(good.subarray(0, Math.floor(good.length * k)));
    assert.ok(r.entities.length > 0); assert.equal(r.damage.truncated, true);
  }
  assert.equal(parse(good).damage, undefined);
  assert.ok(parse(good).entities.length > 0);
});

test('pdf.js eski tarayıcı derlemesi: çağdaş derleme Chrome 136 düzeyindeki motorda PDF açamaz; Function yedeği CSP denetimine takılmadan çıkar', async () => {
  const src = rd('src/pdfimport.js');
  assert.match(src, /import\('pdfjs-dist\/legacy\/build\/pdf\.mjs'\)/);
  assert.match(src, /'pdfjs-dist\/legacy\/build\/pdf\.worker\.min\.mjs'/, 'işçi de aynı derlemeden: karışık sürüm açılmaz');
  const { removeGlobalFallback, codegenViolations } = await import('../src/viewer/noeval.js');
  for (const f of ['pdf.mjs', 'pdf.worker.min.mjs']) {
    const code = rd('node_modules/pdfjs-dist/legacy/build/' + f), out = removeGlobalFallback(code);
    assert.ok(codegenViolations(code).length > 0, f);
    assert.deepEqual(codegenViolations(out), [], f);
    assert.ok(code.length - out.length < 80, 'yalnız yedek ifade çıkar');
  }
  assert.equal(removeGlobalFallback('a || Function("return 1")()'), null, 'başka kod üretimi gizlenmez');
});

test('PDF: çok sayfalı dosyadan seçilen TEK yoğun sayfa da resim olarak açılır; birden çok sayfada daha az sayfa istenir', async () => {
  const { createPdfOpener } = await import('../src/viewer/pdfopen.js');
  const run = async (list) => {
    const doc = new CadDocument(), notes = [], H = { modelDoc: doc, app: {}, toast: (m, e) => notes.push([m, !!e]) };
    const engine = { loadPdfjs: async () => ({}), openPdf: async () => ({}), closePdf: async () => {}, inspectPdf: async () => ({ pages: 12 }),
      importPdfDoc: async () => ({ entities: [{ type: 'LINE', layer: '0' }], layers: [], page: list[0], pages: 12, pageList: list, stats: { truncated: true } }),
      rasterPages: async (_p, pages, _l, o) => { assert.deepEqual([pages, o.all], [[7], true]);
        return { entities: [{ type: 'IMAGE', layer: RASTER_LAYER, _src: 'data:image/jpeg;base64,AA', position: { x: 0, y: 0 }, uPixel: { x: 1, y: 0 }, vPixel: { x: 0, y: 1 }, imageSize: { x: 210, y: 297 } }], dropped: 0, blank: 0 }; } };
    const ok = await createPdfOpener({ hostFn: () => H, engine, ask: async () => list.join(',') })('set.pdf', new ArrayBuffer(1));
    return [ok, [...doc.items.values()].map((it) => it.e.type), notes.at(-1)[0]];
  };
  const one = await run([7]);
  assert.deepEqual(one.slice(0, 2), [true, ['IMAGE']]);
  assert.match(one[2], /sınırı aştığı/);
  const two = await run([7, 8]);
  assert.deepEqual(two.slice(0, 2), [false, []]);
  assert.match(two[2], /Daha az sayfa/);
});

test('PDF: gömülü olmayan Çince yazı (GBK-EUC-H) karakter tablosuyla okunur; tablolar çekirdek önbelleğe girmez', async () => {
  const stream = 'BT /F 10 Tf 20 20 Td <b5e7c6f8> Tj ET';
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>', `<</Length ${stream.length}>>stream\n${stream}\nendstream`,
    '<</Type/Font/Subtype/Type0/BaseFont/SimSun/Encoding/GBK-EUC-H/DescendantFonts[6 0 R]>>',
    '<</Type/Font/Subtype/CIDFontType2/BaseFont/SimSun/CIDSystemInfo<</Registry(Adobe)/Ordering(GB1)/Supplement 2>>/DW 1000/FontDescriptor 7 0 R>>',
    '<</Type/FontDescriptor/FontName/SimSun/Flags 4/FontBBox[0 0 1000 1000]/ItalicAngle 0/Ascent 800/Descent -200/StemV 80>>'];
  let s = '%PDF-1.4\n'; const off = [];
  objs.forEach((o, i) => { off.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = s.length;
  s += `xref\n0 8\n0000000000 65535 f \n${off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 8/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  const { fileURLToPath } = await import('node:url');
  const cMapUrl = fileURLToPath(new URL('../node_modules/pdfjs-dist/cmaps/', import.meta.url)).replaceAll(path.sep, '/');
  const pdf = await openPdf(new Uint8Array(Buffer.from(s, 'latin1')), pdfjs, { cMapUrl, cMapPacked: true, verbosity: 0 });
  try { assert.deepEqual((await importPdfDoc(pdf, { pages: '1' }, pdfjs)).entities.map((e) => e.text), ['电气']); } finally { await closePdf(pdf); }
  assert.match(rd('src/viewer/pdfopen.js'), /cMapUrl: at\('\.\/pdfcmaps\/'\), cMapPacked: true/);
  assert.deepEqual(classifyAsset({ fileName: 'pdfcmaps/GBK-EUC-H.bcmap' }), { tier: 'skip', group: null });
});

test('PDF: vektörel sayfada gösterilmeyen küçük resim kullanıcıya söylenir', async () => {
  const pdf = await pdfjs.getDocument({ data: makePdf('q 100 0 0 60 0 0 cm /I Do Q 0 0 m 50 50 l S'), verbosity: 0 }).promise;
  try { assert.deepEqual(await rasterPages(pdf, [1], pdfjs), { entities: [], dropped: 0, blank: 0, hidden: 1 }); } finally { await pdf.loadingTask.destroy(); }
  const { createPdfOpener } = await import('../src/viewer/pdfopen.js');
  const notes = [], H = { modelDoc: new CadDocument(), app: {}, toast: (m, e) => notes.push([m, !!e]) };
  const engine = { loadPdfjs: async () => ({}), openPdf: async () => ({}), closePdf: async () => {}, inspectPdf: async () => ({ pages: 1 }),
    importPdfDoc: async () => ({ entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 9, y: 9 } }], layers: [], page: 1, pages: 1, pageList: [1] }), rasterPages: async () => ({ entities: [], dropped: 0, blank: 0, hidden: 1 }) };
  assert.equal(await createPdfOpener({ hostFn: () => H, engine })('r.pdf', new ArrayBuffer(1)), true);
  assert.match(notes.at(-1)[0], /resimler gösterilmiyor/);
});

test('okuyucu hatası: kitaplığın İngilizce bellek iletisi ve WASM kapanı Türkçe söylenir, dolmuş örnek bırakılır; diğer iletiler aynen', async () => {
  const { parseErrorInfo } = await import('../src/parsecore.js');
  const lib = rd('node_modules/@mlightcad/libredwg-web/dist/libredwg-web.js').match(/"(Failed to decode DWG: out of[^"]+)"/)[1];
  for (const m of [lib, 'Data cannot be cloned, out of memory.', 'Array buffer allocation failed']) {
    const r = parseErrorInfo(new Error(m));
    assert.equal(r.fresh, true, m);
    assert.match(r.text, /bellek yetmedi/, m);
  }
  const trap = parseErrorInfo(new WebAssembly.RuntimeError('memory access out of bounds'));
  assert.deepEqual([trap.fresh, /Dosya okunamadı/.test(trap.text)], [true, true]);
  assert.deepEqual(parseErrorInfo(new Error('Dosya boş')), { fresh: false, text: 'Dosya boş' });
  assert.match(rd('src/parser.worker.js'), /parseErrorInfo\(err\)[\s\S]*libPromise = null/);
});
