// r5-plot inceleme: alan kırpması, sık / büyük tarama, çizim sırası, kalın-italik yazı, bozuk koordinat, altlık resim, ek açıklama, satır başına sayfa ayarı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { plotPdf, plotPage } from '../src/pdf.js';
import { pdfOptions } from '../src/plot/plotcalc.js';
import { normalizePageSetup, layoutDefault, setCurrentPageSetup, putNamedPageSetup } from '../src/plot/pagesetup.js';
import { layoutPage } from '../src/plot/layoutpage.js';
import { publishJob, toDsd, parseDsd, pickFonts, jobChars, imageFromDataUrl } from '../src/plot/publish.js';
import { familySegments } from '../src/hatchpat.js';
import { encodePng, base64 } from '../src/raster/svgimage.js';
import { registry as EXT } from '../src/ext-api.js';
import { autoFonts, resetAutoFont } from '../src/ext/plotfont.js';
import { pageToSvg } from '../src/plot/svg.js';
import { cfgRef, makeAnno, addScaleTo } from '../src/annoscale.js';
import { readFileSync } from 'node:fs';
import { addCatalog, setOutLang } from '../src/i18n.js';
import { visualText } from '../src/plot/bidi.js';
import { EmbeddedFont } from '../src/ttf.js';
import { readPdf, streams, drawn, checkXref } from './fixtures/pdfread.mjs';

const near = (a, b, e = 0.02, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≈ ${b}`);
const line = (x0, y0, x1, y1, o = {}) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 }, ...o });
const text = (str, x, y, o = {}) => ({ type: 'TEXT', layer: '0', startPoint: { x, y }, endPoint: { x: 0, y: 0 }, text: str, textHeight: 5, rotation: 0, ...o });
const hatch = (x1, y1, step, dash = []) => ({ type: 'HATCH', layer: '0', patternName: 'X', solidFill: 0, hatchStyle: 0, boundaryPaths: [{ type: 2, flag: 3, isClosed: true, hasBulge: false, vertices: [{ x: 0, y: 0 }, { x: x1, y: 0 }, { x: x1, y: y1 }, { x: 0, y: y1 }] }], definitionLines: [{ angle: 0, base: { x: 0, y: 0 }, offset: { x: 0, y: step }, dashLengths: dash }] });
const mk = (...e) => { const d = new CadDocument(); d.units = 4; d.addEntities('t', e); return d; };
const O = { window: [0, 0, 297, 210], paper: 'A4', landscape: true, scaleN: 1, unitMm: 1, margin: 0, noFrame: true, lineMm: 0.25, useLw: true, title: null };
const run = async (d, o = {}) => { const r = await plotPdf(d, { ...O, ...o }); assert.equal(checkXref(r.bytes), null); const c = streams(r.bytes)[0]; return { bytes: r.bytes, c, ops: drawn(c), pdf: await readPdf(r.bytes) }; };
const VP = { type: 'VIEWPORT', layer: 'Defpoints', status: 2, viewportId: 2, statusBitFlags: 0, viewportCenter: { x: 150, y: 100 }, width: 100, height: 100, displayCenter: { x: 50, y: 50 }, viewHeight: 100 };
const P1 = (d, entities = [], vp = {}) => { d.layouts = [{ name: 'P', tab: 1, min: { x: 0, y: 0 }, max: { x: 297, y: 210 }, entities, viewports: [{ ...VP, ...vp }] }]; return d.layouts[0]; };

test('Pencere / Sınırlar / Ekran alanı: kâğıtta yer kalsa da alanın dışı çizdirilmez; Tümü kırpılmaz', async () => {
  const d = mk(line(0, 0, 100, 0)); d.header.LIMMIN = { x: 50, y: 0 }; d.header.LIMMAX = { x: 90, y: 50 };
  const clip = async (s, ctx = {}) => { const P = pdfOptions(d, normalizePageSetup({ paper: 'A4', landscape: true, scale: 1, frame: false, titleBlock: false, ...s }), { unitMm: 1, ...ctx }); return (await run(P.doc, P.opts)).ops[0].clip; };
  for (const [s, ctx, w, h] of [[{ area: 'window', window: [50, 0, 100, 50] }, {}, 50, 50], [{ area: 'limits' }, {}, 40, 50], [{ area: 'display' }, { viewRect: [0, 0, 60, 30] }, 60, 30]]) {
    const r = (await clip(s, ctx)).at(-1)[0];
    near(r[1][0] - r[0][0], w, 0.01, s.area); near(r[2][1] - r[1][1], h, 0.01); near((r[0][0] + r[1][0]) / 2, 148.5, 0.01);
  }
  assert.equal((await clip({ area: 'extents' })).length, 1);
});

test('Kâğıtta birleşecek kadar sık tarama kaybolmaz: dolu basılır; seyrek taramada çizgi kalır', async () => {
  const big = { window: [0, 0, 29700, 21000], scaleN: 100 };
  assert.equal((await run(mk(hatch(5000, 3000, 3)), big)).ops[0].op, 'f*'); // 0,03 mm aralık
  assert.equal((await run(mk(hatch(5000, 3000, 3, [10, -5])), big)).ops[0].op, 'f*');
  assert.equal((await run(mk(hatch(5000, 3000, 100)), big)).ops[0].op, 'S');
});

test('Çok büyük taramanın ayrıntısı: yalnız görünen çizgiler üretilir, tarama kaybolmaz, desen evresi aynı', async () => {
  const { ops } = await run(mk(hatch(1e6, 1e6, 10, [6, -4])), { window: [500000, 500000, 500297, 500210] }); // 100 000 çizgi
  const S = ops[0]; assert.equal(S.op, 'S');
  const ys = [...new Set(S.pts.map((p) => +p[0][1].toFixed(2)))]; assert.ok(ys.length >= 21 && ys.length <= 25, String(ys.length));
  assert.ok(S.pts.some((p) => Math.abs(p[0][0] - 10) < 0.01 && Math.abs(p[1][0] - 16) < 0.01), 'kesik 10…16 mm');
  const rg = [[0, 0, 50, 0, 50, 50, 0, 50]], L = { angle: 0.4, base: { x: 1, y: 2 }, offset: { x: 3, y: 5 }, dashLengths: [2, -1] };
  const inn = ([a, b, c, e]) => { const x = (a + c) / 2, y = (b + e) / 2; return x > 22 && x < 28 && y > 22 && y < 28; }, key = (q) => q.map((v) => v.toFixed(6)).join();
  assert.deepEqual(familySegments(rg, L, { view: [10, 10, 40, 40] }).segs.filter(inn).map(key), familySegments(rg, L).segs.filter(inn).map(key));
});

test('Paftada kâğıt alanı pencerelerin üstüne basılır (ekrandaki ve AutoCAD\'deki sıra)', async () => {
  const d = mk({ type: 'SOLID', layer: '0', corner1: { x: 0, y: 0 }, corner2: { x: 100, y: 0 }, corner3: { x: 0, y: 100 }, corner4: { x: 100, y: 100 } });
  const L = P1(d, [text('USTTE', 140, 100)]);
  for (const st of [null, layoutDefault({ paper: 'A4' })]) {
    if (st) setCurrentPageSetup(d, 'P', st);
    const P = layoutPage(d, L), { c } = await run(P.doc, P.opts);
    assert.ok(c.search(/ f\*?\n/) > 0 && c.indexOf('(USTTE)') > c.search(/ f\*?\n/), st ? 'kayıtlı' : 'ayarsız');
  }
});

test('Kalın ve italik yazı PDF\'e geçer; çok küçük yazı atlanmaz', async () => {
  const d = mk(text('NORMAL', 10, 10), text('KALIN', 10, 30), text('ITALIK', 10, 50), text('kucuk', 10, 70, { textHeight: 0.2 }));
  const P = [...d.order].map((id) => d.items.get(id).prims[0]); P[1].fb = true; P[2].fi = true;
  const { c, pdf } = await run(d);
  assert.match(c, /\/F1 [\d.]+ Tf \(NORMAL\)/); assert.match(c, /\/F3 [\d.]+ Tf \(KALIN\)/); assert.match(c, /BT 1 0 0\.2126 1 [\d.]+ [\d.]+ Tm [\d.]+ Tz \/F1 [\d.]+ Tf \(ITALIK\)/);
  assert.ok(pdf.pages[0].text.includes('kucuk'));
});

test('Bozuk ya da çok büyük koordinat PDF\'i ve önizlemeyi bozmaz', async () => {
  const d = mk(line(NaN, 0, 5, 5), line(-1e22, 0, 1e22, 5), line(0, 0, 100, 0));
  const { c, ops } = await run(d);
  assert.doesNotMatch(c, /NaN|Infinity|\de[+-]/); assert.ok(ops.length >= 2);
  assert.doesNotMatch(pageToSvg(await plotPage(d, O)), /NaN|Infinity|undefined/);
});

test('Altlık resim PLOT\'ta da basılır: yer, boyut, dönüş; soluklaştırma sonraki nesnelere bulaşmaz', async () => {
  const src = `data:image/png;base64,${base64(encodePng(2, 2, new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9]), 3))}`;
  const im = { type: 'IMAGE', layer: '0', _src: src, _opacity: 0.5, _frame: false, position: { x: 50, y: 40, z: 0 }, uPixel: { x: 0, y: 30, z: 0 }, vPixel: { x: -20, y: 0, z: 0 }, imageSize: { x: 2, y: 2 } };
  const d = mk(im, line(0, 0, 100, 0)), had = EXT.resolvePlotImage;
  EXT.resolvePlotImage = async (s) => imageFromDataUrl(s);
  try {
    const P = pdfOptions(d, normalizePageSetup({ paper: 'A4', area: 'window', window: [0, 0, 297, 210], scale: 1, frame: false, titleBlock: false }), { unitMm: 1 });
    const { c, bytes, ops } = await run(P.doc, P.opts);
    const m = /q ([-\d. ]+) cm \/\w+ Do Q/.exec(c)[1].trim().split(' ').map((v) => (+v * 25.4) / 72);
    [0, 60, -40, 0, 50, 40].forEach((v, i) => near(m[i], v, 0.01, `cm[${i}]`));
    assert.match(Buffer.from(bytes).toString('latin1'), /\/Subtype \/Image \/Width 2 \/Height 2/);
    assert.match(c, /\/GA50 gs/); assert.notEqual(ops.at(-1).gs, '/GA50');
    assert.match(pageToSvg(await plotPage(P.doc, P.opts)), /<g opacity="0\.5"><image /);
  } finally { EXT.resolvePlotImage = had; }
});

test('Ek açıklamalı yazı her pencerede kâğıtta aynı boyda; ölçeği olmayan pencerede basılmaz', async () => {
  const d = new CadDocument(); d.units = 4; cfgRef(d).cur = '1:100'; cfgRef(d).allVis = 0;
  const ids = d.addEntities('t', [text('NOT', 0, 0, { textHeight: 250 })]);
  d.modifyIds('a', ids, (e) => { makeAnno(d, e); addScaleTo(e, '1:50'); });
  const L = P1(d, [], { displayCenter: { x: 0, y: 0 }, viewHeight: 5000 });
  L.viewports.push({ ...VP, viewportId: 3, viewportCenter: { x: 50, y: 100 }, width: 60, displayCenter: { x: 0, y: 0 }, viewHeight: 10000 }, { ...VP, viewportId: 4, viewportCenter: { x: 250, y: 100 }, width: 60, displayCenter: { x: 0, y: 0 }, viewHeight: 2000 });
  const { pdf } = await run(d.paperDoc(L), { layout: { viewports: L.viewports, modelDoc: d } }), it = pdf.pages[0].items.filter((x) => x.str === 'NOT');
  assert.deepEqual(it.map((x) => Math.round(x.x)).sort((a, b) => a - b), [50, 150]);
  for (const x of it) near(x.h * (1409 / 2048), 2.5, 0.01); // gömülü Liberation Sans'ın büyük harf yüksekliği
});

test('PUBLISH satırına adlandırılmış sayfa ayarı: kâğıt ve ölçek ondan; bulunamayan bildirilir; DSD Setup= gidip gelir', async () => {
  const d = mk(line(0, 0, 10, 0)), L = P1(d); d.paperDoc(L);
  setCurrentPageSetup(d, 'P', layoutDefault({ paper: 'A4' })); putNamedPageSetup(d, 'A2 çıktı', { ...layoutDefault({ paper: 'A2', scale: 0.5 }), model: false });
  const sh = (named) => ({ id: 'x', src: 'current', layout: 'P', label: 'P', include: true, setup: { named } });
  const job = (named, options) => publishJob([{ sheet: sh(named), doc: d }], { options });
  assert.deepEqual([job('a2 çıktı').pages[0].opts.paper, job('A2 çıktı', { pageSetups: false }).pages[0].opts.scaleN], ['A2', 0.5]);
  assert.equal(job('').pages[0].opts.paper, 'A4');
  assert.deepEqual([job('yok').pages[0].opts.paper, job('yok').setupsMissing], ['A4', ['yok']]);
  const back = parseDsd(toDsd([sh('A2 çıktı')], { path: 'C:\\a.dwg' }), { currentPath: 'C:\\a.dwg' });
  assert.equal(back[0].setup.named, 'A2 çıktı');
  assert.equal(parseDsd('[DWF6Sheet:x]\nDWG=a.dwg\nLayout=P\nSetup=A2|C:\\s.dwg\n')[0].setup.named, 'A2');
});

test('Yazı tipi seçimi: dosyalar bir kez okunur; hiçbirinde olmayan karakter sonraki çizdirmede yeniden aranmaz', async () => {
  const fake = (s) => ({ font: { gid: (ch) => (s.includes(ch) ? 1 : 0), embeddable: true }, label: s }); let n = 0;
  const r = await pickFonts(['Ж', 'ا', '中', 'Жا', 'zz'], new Set(['Ж', 'ا', '中', '\ue000']), async (s) => { n++; return fake(s); });
  assert.deepEqual([r.map((x) => x.label), [...r.uncovered]], [['Жا', '中'], ['\ue000']]); assert.equal(n, 7); // 5 tarama + seçilen 2
  resetAutoFont(); let reads = 0;
  globalThis.window = { desktop: { call: async (_c, m) => (m === 'list' ? [{ id: 'f0', name: 'x', file: 'x.ttf', rank: 0 }] : (reads++, null)) } };
  try { await autoFonts(new Set(['\ue000'])); await autoFonts(new Set(['\ue000'])); } finally { delete globalThis.window; resetAutoFont(); }
  assert.ok(reads <= 3, `${reads} okuma`);
});

test('SHX glifiyle basılan karakter "eksik" sayılmaz', () => {
  const d = mk(text('Ω中', 0, 0)); assert.deepEqual([...jobChars([{ doc: d }]).drawn], []);
  assert.ok(jobChars([{ doc: d }]).has('中'));
});

test('Aynalanan ayraç: aynı glif sağdan sola ve soldan sağa yazıda aynı karaktere eşlenir (ToUnicode)', () => {
  const f = { gid: (c) => (typeof c === 'string' ? c.codePointAt(0) : c), width: () => 0, unitsPerEm: 1000 }, E = new EmbeddedFont(f, 'FU');
  for (const s of ['לוח (1)', 'Щит (2)']) { const v = visualText(s); E.encode(v.map((x) => x.ch).join(''), v.map((x) => x.u)); }
  const of = (g) => { const u = E.used.get(g); return typeof u === 'string' ? u : String.fromCodePoint(u); };
  assert.equal(of(40), '('); assert.equal(of(41), ')');
});

test('Tek boyutlu uzun pafta içeriği A3\'e düşmez; merkezi olmayan pencere çizdirmeyi durdurmaz', async () => {
  const d = mk(line(0, 0, 10, 0));
  const L = { name: 'P', tab: 1, entities: [line(0, 10, 1500, 10)], viewports: [] }; d.layouts = [L];
  const P = layoutPage(d, L), { pdf } = await run(P.doc, P.opts); near(pdf.pages[0].w, 1500, 0.1); near(pdf.pages[0].h, 10, 0.1);
  L.viewports.push({ type: 'VIEWPORT', layer: '0', width: 10, height: 10, viewHeight: 10, status: 2, statusBitFlags: 0 });
  const Q = layoutPage(d, L); assert.ok((await run(Q.doc, Q.opts)).ops.length);
  assert.ok(writeDxf2004(d).length > 1000, 'DXF kaydı da durmaz');
});

test('Antet başlıkları çıktı dilinde: Latin dışı dilde yazı tipi istenir ve "?" basılmaz', async () => {
  const d = mk(line(0, 0, 10, 0)), o = { ...O, title: { project: 'X' } };
  for (const g of ['root-b', 'root-c', 'u-u7-sertlestirme']) addCatalog('ru', JSON.parse(readFileSync(new URL(`../src/locales/ru/${g}.json`, import.meta.url), 'utf8')));
  setOutLang('ru');
  try {
    const need = jobChars([{ doc: d, opts: o }]); assert.ok(need.size > 5, [...need].join(''));
    assert.equal(jobChars([{ doc: d, opts: O }]).size, 0);
    const svg = pageToSvg(await plotPage(d, o)); assert.ok(!svg.includes('>???')); assert.ok([...need].every((ch) => svg.includes(ch)));
    d.truncated = [{ e: { name: 'B' }, prims: [] }];
    assert.ok(jobChars([{ doc: d, opts: O }]).size > 5, 'uyarı notu da taranır');
    assert.ok(!pageToSvg(await plotPage(d, O)).includes('>???'));
  } finally { setOutLang(null); }
});
