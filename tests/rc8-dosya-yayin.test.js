// rc.8 dosya: açık sekme olmayan çizimin resim ve PDF altlıkları (PUBLISH "Çizim ekle…"), açılmamış pafta, bulunamayan altlığın bildirilmesi, DXF'te PDF sayfa boyu, .vcad iletisi
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { makePdf } from './pdf-fixture.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { registry, setHost, getHost } from '../src/ext-api.js';
import { runPublish } from '../src/ext/publish.js';
import { plotContext, runPlot } from '../src/ext/plot.js';
import { currentPageSetup } from '../src/plot/pagesetup.js';
import { makePdfUnderlay } from '../src/raster/pdfunder.js';
import { makeImage } from '../src/raster/image.js';
import { imageList } from '../src/raster/store.js';
import { parseDrawing } from '../src/parsecore.js';
import * as R from '../src/raster/pdfrender.js';

const env = await createEnv(), P = (x, y) => ({ x, y, z: 0 }), enc = new TextEncoder();
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
const cv = await import('@napi-rs/canvas').catch(() => null), skip = cv ? false : '@napi-rs/canvas yok';
Object.assign(R.env, { lib: async () => pdfjs, canvas: (w, h) => cv.createCanvas(w, h), blob: async (c) => new Blob([await c.encode('png')], { type: 'image/png' }) });
const PDF = makePdf({ pages: [{ w: 1191, h: 842, content: '1 0 0 rg 0 0 600 842 re f' }] });
const png = cv && await (() => { const c = cv.createCanvas(20, 10); c.getContext('2d').fillRect(0, 0, 20, 10); return c.encode('png'); })();
const PR = { layer: '0', colorIndex: 256 };
/** Çizgi, PDF altlığı (kapsamı belirler) ve resim; pafta: yalnız paftada duran ikinci resim */
const cizim = ({ pafta = false } = {}) => {
  const d = new CadDocument(); d.name = 'alt.dxf';
  d.addEntities('x', [{ type: 'LINE', ...PR, startPoint: P(0, 0), endPoint: P(100, 0) }, makePdfUnderlay({ path: '.\\plan.pdf', key: 'plan - 1', page: 1, wpt: 1191, hpt: 842, x: 0, y: 50, scale: 25.4, props: PR }), makeImage({ path: '.\\res.png', key: 'res', w: 20, h: 10, x: 0, y: -60, width: 100, props: PR })]);
  if (pafta) d.layouts = [{ name: 'P1', entities: [makeImage({ path: '.\\logo.png', key: 'logo', w: 20, h: 10, x: 10, y: 10, width: 50, props: PR })], viewports: [], min: P(0, 0), max: P(420, 297) }];
  return d;
};
const yaz = async (d, b) => (b === 'dxf' ? enc.encode(writeDxf2004(d, {})) : (await writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, backend: 'js', dwgType: 0 })).bytes);
const ab = (u) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength);
const DIR = 'D:\\proje\\u\\';
/** Sahte masaüstü: files yol → bayt */
async function ortam(files, fn) {
  const eski = getHost(), saved = [], say = [], model = new CadDocument(); model.name = 'ana.dxf'; model.addEntities('x', [{ type: 'LINE', ...PR, startPoint: P(0, 0), endPoint: P(10, 0) }]);
  const proj = { ext: {}, meta: {} };
  const H = { modelDoc: model, doc: model, project: () => proj, saveProject() {}, toast: (s) => say.push(s), saveBlob: async (n, b) => { saved.push(new Uint8Array(await b.arrayBuffer())); return n; },
    app: { fileName: 'ana.dxf', filePath: 'D:\\baska\\ana.dxf', message: (s) => say.push(s), parseCad: async (name, buf) => ({ db: parseDrawing(env.lib, env.consts, name, buf) }) } };
  globalThis.window = { requestAnimationFrame: (f) => setTimeout(f, 0), desktop: { isDesktop: true, openPath: async (p) => (files[p] ? { name: p.split('\\').pop(), path: p, data: ab(files[p]) } : null),
    call: async (m, k, a) => { if (m !== 'images') return m === 'fonts' ? [] : null; if (k === 'folders') return []; if (k !== 'read') return null; for (const p of a.paths) if (files[p]) return { path: p, bytes: files[p] }; return null; } } };
  const l = registry.inits; registry.inits = []; setHost(H); registry.inits = l;
  registry.inits.find((f) => String(f).includes('createImageLoader'))(H);
  try { return await fn({ H, saved, say, open: (doc, name) => { doc.name = name; H.modelDoc = H.doc = doc; H.app.fileName = name; H.app.filePath = DIR + name; } }); } finally { l.length; const i = registry.inits; registry.inits = []; setHost(eski); registry.inits = i; delete globalThis.window; }
}
const satir = (file, layout = null) => ({ id: 's', include: true, src: 'file', file, layout, label: 'x', setup: {} });
const kendi = (layout = null) => ({ id: 's', include: true, src: 'current', layout, label: 'x', setup: {} });
const metin = (b) => Buffer.from(b).toString('latin1').replace(/\/(CreationDate|ModDate) \([^)]*\)/g, '').replace(/\/ID \[[^\]]*\]/g, '');
const resim = (b) => (metin(b).match(/\/Subtype ?\/Image/g) || []).length;

test('eklenen çizimin PDF ve resim altlığı, çizim açıkken yayınlandığı gibi basılır (kapsam dahil)', { skip }, async () => {
  for (const b of ['dxf', 'js']) {
    const ad = b === 'dxf' ? 'alt.dxf' : 'alt.dwg', files = { [DIR + ad]: await yaz(cizim(), b), [DIR + 'plan.pdf']: PDF, [DIR + 'res.png']: new Uint8Array(png) };
    await ortam(files, async ({ saved, open }) => {
      const r = await runPublish([satir(DIR + ad)]); assert.deepEqual([r.pages, r.images, r.xrefs], [1, [], []], b);
      const bos = metin(saved[0]); assert.ok(resim(saved[0]) >= 2, `${b}: ${resim(saved[0])} resim`);
      const o = openDocument(env, ad, files[DIR + ad]).doc; open(o, ad);
      const q = await runPublish([kendi()]); assert.deepEqual(q.images, []);
      assert.equal(resim(saved[1]), resim(saved[0])); assert.equal(bos.length, metin(saved[1]).length, `${b}: aynı sayfa`);
    });
  }
});

test('bulunamayan altlık adıyla bildirilir; dosya geri gelince sonraki yayında basılır', { skip }, async () => {
  const files = { [DIR + 'alt.dxf']: await yaz(cizim(), 'dxf'), [DIR + 'res.png']: new Uint8Array(png) };
  await ortam(files, async ({ saved }) => {
    let r = await runPublish([satir(DIR + 'alt.dxf')]); assert.deepEqual(r.images, ['alt: plan.pdf']);
    files[DIR + 'plan.pdf'] = enc.encode('bozuk dosya bozuk dosya'); r = await runPublish([satir(DIR + 'alt.dxf')]); assert.deepEqual(r.images, ['alt: plan.pdf']);
    files[DIR + 'plan.pdf'] = PDF; r = await runPublish([satir(DIR + 'alt.dxf')]); assert.deepEqual(r.images, []); assert.ok(resim(saved.at(-1)) >= 2);
    r = await runPublish([satir(DIR + 'alt.dxf')], { options: { images: false } }); assert.deepEqual(r.images, []);
  });
});

test('açılmamış paftadaki resim de yüklenir: eklenen ve açık çizimde, PUBLISH ve PLOT', { skip }, async () => {
  const files = { [DIR + 'alt.dxf']: await yaz(cizim({ pafta: true }), 'dxf'), [DIR + 'plan.pdf']: PDF, [DIR + 'res.png']: new Uint8Array(png), [DIR + 'logo.png']: new Uint8Array(png) };
  await ortam(files, async ({ saved, open, H, say }) => {
    let r = await runPublish([satir(DIR + 'alt.dxf', 'P1')]); assert.deepEqual(r.images, []); assert.ok(resim(saved.at(-1)) >= 1);
    let o = openDocument(env, 'alt.dxf', files[DIR + 'alt.dxf']).doc; open(o, 'alt.dxf');
    r = await runPublish([kendi('P1')]); assert.deepEqual(r.images, []); assert.ok(resim(saved.at(-1)) >= 1);
    delete files[DIR + 'logo.png']; o = openDocument(env, 'alt.dxf', files[DIR + 'alt.dxf']).doc; open(o, 'alt.dxf'); say.length = 0;
    const c = plotContext(H, 'P1'); assert.equal(await runPlot(currentPageSetup(o, 'P1'), c, H, { toFile: true }), true); assert.ok(say.some((s) => s.includes('logo.png')), say.join('\n'));
  });
});

test('.vcad yayın listesine eklenirken dosyanın bozuk olduğu söylenmez, ne yapılacağı söylenir', async () => {
  const el = (tag, attrs, ...kids) => ({ tag, kids: kids.flat().filter((x) => x != null), textContent: '', ...(attrs || {}), append(...x) { this.kids.push(...x.flat()); }, replaceChildren(...x) { this.kids = x; } });
  const bul = (n, ad) => (typeof n !== 'object' ? null : n.tag === 'button' && n.kids.includes(ad) ? n : n.kids.map((k) => bul(k, ad)).find(Boolean));
  await ortam({}, async ({ H, say }) => {
    let form; Object.assign(H, { h: el, $: () => null, editor: { sel: new Set() }, openDlg: async (build) => { form = el('form'); build(form, () => {}, () => {}); } });
    globalThis.window.desktop.openFile = async () => ({ name: 'proje.vcad', path: DIR + 'proje.vcad', data: enc.encode('{"format":"voltcad"}') });
    const err = console.error; console.error = () => {};
    try { await registry.actions.publish(); for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); await bul(form, 'Çizim ekle…').onclick(); } finally { console.error = err; }
    const m = say.join('\n'); assert.match(m, /dosya sağlam/); assert.match(m, /DXF \/ DWG olarak kaydedip/); assert.doesNotMatch(m, /bozuk/);
  });
});

test('PDF bulunamayınca DXF\'teki altlık çerçevesi PDF sayfasının boyundadır', () => {
  const d = cizim(), g = openDocument(env, 'alt.dxf', enc.encode(writeDxf2004(d, {}))).doc;
  const e = [...g.items.values()].map((i) => i.e).find((x) => x.type === 'PDFUNDERLAY');
  assert.deepEqual(e.imageSize, { x: 1191, y: 842 }); assert.ok(!e._pass?.xd);
  const h = openDocument(env, 'alt2.dxf', enc.encode(writeDxf2004(g, {}))).doc; assert.deepEqual([...h.items.values()].map((i) => i.e).find((x) => x.type === 'PDFUNDERLAY').imageSize, { x: 1191, y: 842 });
  assert.equal(imageList(g).filter((r) => r.pdf).length, 1);
});

test('eksik altlık yalnız basılan sayfada görünüyorsa bildirilir (pafta, model, kapalı katman, blok)', { skip }, async () => {
  const kur = () => { const d = cizim({ pafta: true }); d.layouts.push({ name: 'P2', entities: [{ type: 'LINE', ...PR, startPoint: P(0, 0), endPoint: P(99, 9) }], viewports: [], min: P(0, 0), max: P(420, 297) }); return d; };
  const files = { [DIR + 'alt.dxf']: await yaz(kur(), 'dxf'), [DIR + 'plan.pdf']: PDF, [DIR + 'res.png']: new Uint8Array(png) }; // logo.png (P1) yok
  await ortam(files, async ({ open, H, say }) => {
    const y = async (...s) => (await runPublish(s)).images, F = (l) => ({ ...satir(DIR + 'alt.dxf', l), id: String(l) });
    assert.deepEqual(await y(F('P2')), []); assert.deepEqual(await y(F(null)), []); assert.deepEqual(await y(F('P2'), F('P1')), ['alt: logo.png']);
    const o = openDocument(env, 'alt.dxf', files[DIR + 'alt.dxf']).doc; open(o, 'alt.dxf');
    assert.deepEqual(await y(kendi('P2')), []); assert.deepEqual(await y(kendi('P1')), ['alt: logo.png']);
    const bas = async (ad) => { say.length = 0; assert.equal(await runPlot(currentPageSetup(o, ad), plotContext(H, ad), H, { toFile: true }), true); return say.some((s) => s.includes('logo.png')); };
    assert.equal(await bas('P2'), false); assert.equal(await bas(null), false); assert.equal(await bas('P1'), true);
    o.layers.get('0').plot = false; assert.deepEqual(await registry.imagesReady(o, undefined, ['P1']), []); o.layers.get('0').plot = true;
    o.blocks.set('LOGO', { name: 'LOGO', basePoint: P(0, 0), entities: [makeImage({ path: '.\\yok.png', key: 'yok', w: 20, h: 10, x: 0, y: 0, width: 5, props: PR })] });
    assert.deepEqual(await registry.imagesReady(o, undefined, [null]), []);
    o.addEntities('b', [{ type: 'INSERT', ...PR, name: 'LOGO', insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
    assert.deepEqual(await registry.imagesReady(o, undefined, [null]), ['yok.png']);
  });
});
