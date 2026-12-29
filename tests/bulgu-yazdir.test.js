// bulgu/yazdir: basılan çıktının uçtan uca denetimi (komut katmanı + PDF / SVG). Tarayıcı ve Electron yok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { line, model, sheet, plotOps, near } from './fixtures/d6-pafta.mjs';
import { readPdf, streams, drawn, checkXref } from './fixtures/pdfread.mjs';
import { pageToSvg, isSafePlotSvg } from '../src/plot/svg.js';
import { plotPage, plotPdfMulti } from '../src/pdf.js';
import { encodePng, base64 } from '../src/raster/svgimage.js';
import { pdfOptions } from '../src/plot/plotcalc.js';
import { normalizePageSetup } from '../src/plot/pagesetup.js';
import { makeTable } from '../src/plotstyle/model.js';
import { applyTemplate, formatDate } from '../src/fields.js';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import { setOutLang } from '../src/i18n.js';
import '../src/ext/fields.js';
import { setHost, getHost } from '../src/ext-api.js';
import { defaultPageSetup, currentPageSetup } from '../src/plot/pagesetup.js';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { runPublish } from '../src/ext/publish.js';
import * as plot from '../src/ext/plot.js';

const text = (s, x = 0, y = 0, h = 5, o = {}) => ({ type: 'TEXT', layer: '0', text: s, startPoint: { x, y }, endPoint: { x, y }, textHeight: h, rotation: 0, ...o });
const plain = { frame: false, titleBlock: false, paper: 'A3' };

test('Siyah-beyaz önizleme / yazıcı: JPEG önizlemeli OLE resmi siyah kutu olmaz, PDF\'teki gibi griye iner', async () => {
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 4, 0, 4, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 0xff, 0xd9]);
  const d = model([line(0, 0, 100, 50)]);
  d.items.set(99, { id: 99, e: { type: 'OLE2FRAME', layer: '0' }, bbox: [10, 10, 30, 20], prims: [{ t: 'img', ole: true, src: `data:image/jpeg;base64,${jpg.toString('base64')}`, o: [10, 10], u: [20, 0], v: [0, 10], W: 1, H: 1, layer: '0' }] });
  d.order.push(99);
  const mono = pageToSvg((await plotOps(d, { ...plain, styleTable: 'monochrome.ctb' })).pg);
  assert.ok(isSafePlotSvg(mono)); assert.match(mono, /<image /);
  assert.doesNotMatch(mono, /<path d="M0 0h1v1h-1Z" fill="#000000"/, 'resmin üstünde siyah kutu');
  assert.match(mono, /<path d="M0 0h1v1h-1Z" fill="#808080"[^>]*mix-blend-mode:saturation/, 'PDF\'teki Saturation örtüsü');
  assert.doesNotMatch(pageToSvg((await plotOps(d, { ...plain, styleTable: '' })).pg), /mix-blend-mode/, 'renkli çıktıda örtü yok');
});

test('Önizleme / yazıcı: dama dolgu deseninin kayık sıraları PDF\'teki gibi (kesik desenin başlangıcı korunur)', async () => {
  const T = makeTable({ kind: 'ctb', name: 'dama.ctb' });
  for (const s of T.styles) s.fill = 65; // dama
  const d = model([{ type: 'SOLID', layer: '0', corner1: { x: 0, y: 0 }, corner2: { x: 50, y: 0 }, corner3: { x: 0, y: 50 }, corner4: { x: 50, y: 50 }, points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 0, y: 50 }, { x: 50, y: 50 }] }]);
  const P = pdfOptions(d, normalizePageSetup({ ...plain, styleTable: '' }), { unitMm: 1 }), pg = await plotPage(P.doc, { ...P.opts, plotStyle: T });
  const phases = new Set([...pg.content.matchAll(/\] (\S+) d/g)].map((m) => +m[1]).filter((v) => v > 0));
  assert.equal(phases.size, 1, 'PDF: tek sıralar kayık');
  assert.match(pageToSvg(pg), new RegExp(`stroke-dashoffset="${[...phases][0]}"`));
});

/** Sahte ana makine: kaydedilen dosyalar ve iletiler. fonts: sistem yazı tipleri (yoksa web / okunamayan klasör) */
function host(d, { name = 'A.dxf', project = {} } = {}) {
  const saved = [], msgs = [], app = { fileName: name, filePath: null, message: (m) => msgs.push(m) };
  setHost({ app, doc: d, modelDoc: d, unitMm: () => 1, renderer: { viewRect: () => [0, 0, 10, 10] }, toast: (m) => msgs.push(m), h: () => ({}), project: () => project, saveProject() {}, $: () => null, editor: { sel: new Set() },
    saveBlob: async (n, b) => { saved.push([n, new Uint8Array(await b.arrayBuffer())]); return n; } });
  return { saved, msgs, app };
}
const sheetOf = (layout, o = {}) => ({ id: 'x', src: 'current', layout, label: layout || 'Model', include: true, setup: {}, ...o });

test('PUBLISH, sistem yazı tipi yokken Kiril ve Yunan yazıyı PLOT gibi basar ("?" değil); tek ve ayrı PDF', async () => {
  const s = 'ПЛАН ΠΙΝΑΚΑΣ Çığ', d = model([line(0, 0, 100, 0), text(s, 0, 10)]), H = host(d);
  assert.equal(await plot.runPlot(defaultPageSetup(plain), plot.plotContext()), true);
  assert.match((await readPdf(H.saved[0][1])).pages[0].text, /ПЛАН ΠΙΝΑΚΑΣ Çığ/);
  for (const fontMode of ['auto', 'always']) {
    const r = await runPublish([sheetOf(null)], { options: { fontMode } });
    const b = H.saved.at(-1)[1], p = await readPdf(b);
    assert.equal(checkXref(b), null); assert.equal(p.pages[0].text, s, fontMode); assert.equal(r.missing, '');
  }
  await runPublish([sheetOf(null), sheetOf(null)], { options: { output: 'separate' } });
  for (const f of Object.values(unzipSync(H.saved.at(-1)[1]))) assert.equal((await readPdf(f)).pages[0].text, s);
  const off = await runPublish([sheetOf(null)], { options: { fontMode: 'off' } });
  assert.match(off.missing, /П/, '"Gömme" seçilince basılamayanlar bildirilir');
});

test('Çizdirme sırasında güncellenen alan (Rusça ay adı): yazı tipi güncel metne göre seçilir, PLOT ve PUBLISH "?" basmaz', async () => {
  const mk = () => { const d = model([line(0, 0, 100, 0), text('x', 0, 10)]); applyTemplate([...d.items.values()][1].e, '%<CIZIMTARIHI|d MMMM yyyy>%', { event: 'create' }); d._build([...d.items.values()][1]); return d; };
  const month = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' }).format(new Date()).replace(/^\S+ /, '');
  setOutLang('ru');
  try {
    let H = host(mk());
    await plot.runPlot(defaultPageSetup(plain), plot.plotContext());
    const a = (await readPdf(H.saved[0][1])).pages[0].text;
    H = host(mk());
    const r = await runPublish([sheetOf(null)]), b = (await readPdf(H.saved[0][1])).pages[0].text;
    for (const s of [a, b]) { assert.doesNotMatch(s, /\?|----/); assert.match(s, /[а-я]{3,}/, month); }
    assert.equal(r.missing, '');
  } finally { setOutLang(null); }
});

test('25 sayfalık kitapçıkta aynı logo PDF\'e bir kez gömülür; farklı resim ve farklı saydamlık ayrı kalır', async () => {
  const W = 64, HH = 48, px = (k) => Uint8Array.from({ length: W * HH * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 7919 * k + (i >> 3) * 104729) & 255));
  const url = (b) => `data:image/png;base64,${base64(encodePng(W, HH, b, 4))}`, logo = url(px(1)), half = px(1).map((v, i) => (i % 4 === 3 ? 128 : v));
  const page = (src, x = 10) => { const d = model([line(0, 0, 100, 50)]); d.items.set(99, { id: 99, e: { type: 'IMAGE', layer: '0' }, bbox: [x, 10, x + 20, 25], prims: [{ t: 'img', src, o: [x, 10], u: [20 / W, 0], v: [0, 15 / HH], W, H: HH, layer: '0' }] }); d.order.push(99); const P = pdfOptions(d, normalizePageSetup({ ...plain, styleTable: '' }), { unitMm: 1 }); return { doc: P.doc, opts: P.opts }; };
  const count = (b) => (Buffer.from(b).toString('latin1').match(/\/Subtype \/Image /g) || []).length;
  const one = await plotPdfMulti([page(logo)]), all = await plotPdfMulti(Array.from({ length: 25 }, (_, i) => page(logo, 10 + i)));
  assert.equal(checkXref(all), null); assert.equal(count(all), 1);
  assert.ok(all.length < one.length + 25 * 1500, `${all.length} bayt (tek sayfa ${one.length})`);
  const back = await readPdf(all); assert.equal(back.pages.length, 25);
  for (const c of streams(all)) assert.match(c, /\/Pi0 Do/);
  assert.equal(count(await plotPdfMulti([page(logo), page(url(px(3))), page(url(half)), page(logo)])), 4, 'iki opak resim + saydam olanın kendisi ve maskesi');
});

class El {
  constructor(tag, attrs, kids = []) { this.tag = tag; this.style = {}; this.kids = []; this.ev = {}; for (const [k, v] of Object.entries(attrs || {})) if (k !== 'style') this[k] = v; this.append(...kids); if (tag === 'select') this.value ??= this.options.find((o) => o.selected)?.value ?? this.options[0]?.value; }
  append(...k) { this.kids.push(...k.filter((x) => x != null && x !== '')); }
  replaceChildren(...k) { this.kids = []; this.append(...k); }
  prepend(...k) { this.kids.unshift(...k); }
  addEventListener(n, f) { (this.ev[n] ||= []).push(f); }
  setAttribute(k, v) { this[k] = v; }
  focus() {} select() {}
  get options() { return this.all((k) => k.tag === 'option'); }
  all(p) { return this.kids.flatMap((k) => (k instanceof El ? [...(p(k) ? [k] : []), ...k.all(p)] : [])); }
  get txt() { return this.kids.map((k) => (k instanceof El ? k.txt : String(k))).join(''); }
}
const btn = (f, t) => f.all((e) => e.tag === 'button' && e.txt === t)[0];

test('Antetteki çizim adı sayfa ayarına gömülmez: çizim başka adla kaydedilince antet, dosya adı ve <Önceki yazdırma> yeni adı kullanır', async () => {
  const doc0 = globalThis.document;
  globalThis.document = { createElementNS: (_n, t) => new El(t), getElementById: () => null };
  try {
    const d = model([line(0, 0, 100, 50)]), H = host(d, { name: 'eski.dwg' }), forms = [], h = getHost();
    h.h = (t, a, ...k) => new El(t, a, k.flat()); h.openDlg = (b) => new Promise((r) => { const f = new El('form'); b(f, r, () => {}); forms.push(f); });
    const drw = (f) => f.all((e) => e.placeholder === 'Pafta / çizim')[0];
    let got = null;
    plot.plotDialog(h, { mode: 'setup', onResult: (s) => { got = s; } });
    assert.equal(drw(forms[0]).value, 'eski', 'pencerede çizimin adı görünür');
    btn(forms[0], 'Tamam').onclick();
    assert.equal(got.title.drawing, '');
    plot.plotDialog(h); btn(forms[1], 'Sayfa ayarına kaydet').onclick(); await btn(forms[1], 'Yazdır').onclick();
    assert.match(H.saved[0][0], /^eski_/); assert.match((await readPdf(H.saved[0][1])).pages[0].text, /eski/);
    H.app.fileName = 'yeni.dwg';
    assert.equal(await plot.runPlot(currentPageSetup(d, null), plot.plotContext()), true);
    assert.match(H.saved[1][0], /^yeni_/); assert.match((await readPdf(H.saved[1][1])).pages[0].text, /yeni/);
    plot.plotDialog(h); const ps = forms[2].all((e) => e.tag === 'select')[0]; ps.value = '@prev'; ps.ev.change.forEach((f) => f()); assert.equal(drw(forms[2]).value, 'yeni');
    drw(forms[2]).value = 'Kat planı'; btn(forms[2], 'Sayfa ayarına kaydet').onclick();
    assert.equal(currentPageSetup(d, null).title.drawing, 'Kat planı', 'elle yazılan ad kalır');
  } finally { globalThis.document = doc0; }
});

test('Pafta PLOT çıktısının PDF başlığı çizim ve pafta adıdır ("VoltCAD" değil)', async () => {
  const d = sheet(420, 297, [line(10, 10, 100, 10)]), H = host(d, { name: 'ev.dwg' });
  await plot.runPlot(currentPageSetup(d, 'P'), plot.plotContext(undefined, 'P'));
  const s = Buffer.from(H.saved[0][1]).toString('latin1');
  assert.ok(s.includes(`/Title <FEFF${Buffer.from('ev - P', 'utf16le').swap16().toString('hex').toUpperCase()}>`), /\/Title <[^>]*>/.exec(s)?.[0]);
});

test('PUBLISH\'e eklenen başka çizimin alanları: çizdirme tarihi ve kendi dosya adı güncel, proje bilgisi geçerli çizimden alınmaz', async () => {
  const src = model([line(0, 0, 100, 0)]);
  src.layouts = [{ name: 'P', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] }];
  src.paperDoc(src.layouts[0]).addEntities('t', [text('%<CIZIMTARIHI>%', 20, 20), text('%<DOSYAADI>%', 20, 40), text('%<PROJE>% / %<OZEL:Rev>%', 20, 60)]);
  host(src, { name: 'taslak.dxf', project: { meta: { project: 'B PROJESI' }, ext: { fields: { custom: { Rev: 'R7' } } } } }); // B kendi oturumunda kaydedilir
  const dxf = Buffer.from(String(writeDxf2004(src)), 'latin1');
  assert.match(dxf.toString('latin1'), /----/); assert.match(dxf.toString('latin1'), /B PROJESI \/ R7/);
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const H = host(model([line(0, 0, 10, 0)]), { project: { meta: { project: 'A PROJESI' }, ext: { fields: { custom: { Rev: 'A1' } } } } });
  H.app.parseCad = async (name, buffer) => ({ db: parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, buffer) });
  const w0 = globalThis.window;
  globalThis.window = { desktop: { openPath: async (p) => ({ name: 'B.dxf', path: p, data: dxf.buffer.slice(dxf.byteOffset, dxf.byteOffset + dxf.length) }) } };
  try {
    await runPublish([sheetOf('P', { src: 'file', file: 'D:/is/B.dxf' })]);
    const items = (await readPdf(H.saved[0][1])).pages[0].items.map((i) => i.str);
    assert.ok(items.includes(formatDate(new Date())), `çizdirme tarihi: ${items}`);
    assert.ok(items.includes('B'), `dosya adı: ${items}`);
    assert.ok(items.includes('B PROJESI / R7'), `proje bilgisi: ${items}`);
  } finally { if (w0) globalThis.window = w0; else delete globalThis.window; }
});

test('Büyük yarıçaplı yay, çember ve bulge kâğıtta çokgen olmaz: gerçek yaydan sapma ≤ 0,03 mm; tarama sınırı ve elle çizilmiş çokgen', async () => {
  const dev = (pts, cx, cy, r) => { let m = 0; for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]]; for (const q of [a, b, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]]) m = Math.max(m, Math.abs(Math.hypot(q[0] - cx, q[1] - cy) - r)); } return m; };
  const setup = { ...plain, paper: 'A1', scale: 500, center: false, offset: [0, 0], area: 'window', window: [0, 0, 420000, 297000], styleTable: '' };
  const bulge = Math.tan(Math.PI / 8 / 4 * 2); // 45° yay
  const R = 250000, cx = 200000, cy = -100000, at = (a) => ({ x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) }); // yol yayı r = 250 m, 1:500 → 500 mm
  const d = model([
    { type: 'ARC', layer: '0', center: { x: cx, y: cy, z: 0 }, radius: R, startAngle: Math.PI / 3, endAngle: 2 * Math.PI / 3 },
    { type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ ...at(3 * Math.PI / 8), bulge }, at(5 * Math.PI / 8)] },
    { type: 'CIRCLE', layer: '0', center: { x: 200000, y: 148000, z: 0 }, radius: 140000 },
    { type: 'HATCH', layer: '0', patternName: 'SOLID', solidFill: 1, hatchStyle: 0, boundaryPaths: [{ type: 2, flag: 3, isClosed: true, hasBulge: true, vertices: [{ x: 60000, y: 148000, bulge: 1 }, { x: 340000, y: 148000, bulge: 1 }] }] },
    { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: Array.from({ length: 24 }, (_, i) => ({ x: 200000 + 140000 * Math.cos(i * Math.PI / 12), y: 148000 + 140000 * Math.sin(i * Math.PI / 12) })) },
  ]);
  const { ops } = await plotOps(d, setup), S = ops.filter((o) => o.op === 'S');
  for (const [i, x, y, r] of [[0, 400, -200, 500], [1, 400, -200, 500], [2, 400, 296, 280]]) { const e = dev(S[i].pts[0], x, y, r); assert.ok(e <= 0.03, `nesne ${i}: ${e.toFixed(3)} mm`); }
  const f = ops.find((o) => o.op === 'f*'); assert.ok(dev(f.pts[0], 400, 296, 280) <= 0.03, 'dolgu sınırı');
  assert.equal(new Set(S[3].pts[0].map(String)).size, 24, 'köşeleri kullanıcının olan çokgen yuvarlatılmaz');
  const small = await plotOps(model([{ type: 'CIRCLE', layer: '0', center: { x: 50, y: 50, z: 0 }, radius: 18 }]), { ...plain, scale: 1 });
  assert.equal(small.S[0].pts[0].length, 97, 'küçük çember eskisi gibi (dosya büyümez)');
});
