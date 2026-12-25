// r5-plot: çizdirmede yazı — Kiril / Arapça / Çince PLOT'ta da basılır ve aranır; önizleme SVG'si; SHX tek çizgili; antet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { CadDocument } from '../src/document.js';
import { plotPdf, plotPage } from '../src/pdf.js';
import { pageToSvg, isSafePlotSvg } from '../src/plot/svg.js';
import { visualText, shapeArabic } from '../src/plot/bidi.js';
import { pickFonts } from '../src/plot/publish.js';
import { resetAutoFont } from '../src/ext/plotfont.js';
import { readPdf, streams, drawn, checkXref } from './fixtures/pdfread.mjs';

const near = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≈ ${b}`);
const O = { window: [0, 0, 297, 210], paper: 'A4', landscape: true, scaleN: 1, unitMm: 1, margin: 0, noFrame: true, lineMm: 0.25, useLw: true, title: null };
const text = (str, x, y, o = {}) => ({ type: 'TEXT', layer: '0', startPoint: { x, y }, endPoint: { x: 0, y: 0 }, text: str, textHeight: 5, rotation: 0, ...o });
const mk = (...e) => { const d = new CadDocument(); d.units = 4; d.addEntities('t', e); return d; };
const codes = (a) => a.map((x) => x.ch.codePointAt(0).toString(16)).join(' ');

test('Arapça biçimleme ve görsel sıra (UAX #9)', () => {
  assert.equal(codes(shapeArabic('سلام')), 'feb3 fefc fee1'); // baş sin, son lam-elif, yalın mim
  assert.equal(codes(shapeArabic('پگ')), 'fb58 fb93'); // Farsça harfler
  assert.equal(codes(shapeArabic('بَب')), 'fe91 64e fe90'); // hareke bağlantıyı kesmez
  assert.equal(codes(visualText('سلام')), 'fee1 fefc feb3');
  const v = (s) => visualText(s).map((x) => x.u).join('');
  assert.equal(v('A אבג 12.5 kV'), 'A 12.5 גבא kV');
  assert.equal(visualText('אב (גד) x').map((x) => x.ch).join(''), '(דג) בא x');
  assert.equal(v('abc (1)'), 'abc (1)');
});

test('Tek yazı tipi yetmezse kalan karakterler için ikincisi seçilir', async () => {
  const fake = (s) => ({ font: { gid: (ch) => (s.includes(ch) ? 1 : 0) }, label: s });
  const r = await pickFonts(['Жا', '中文', 'x'], new Set(['Ж', '中']), async (s) => fake(s));
  assert.deepEqual(r.map((x) => x.label), ['Жا', '中文']);
});

const FONTS = 'C:/Windows/Fonts', have = ['arial.ttf', 'msyh.ttc'].every((f) => fs.existsSync(`${FONTS}/${f}`));
test('Gerçek sistem yazı tipleriyle: Türkçe, Kiril, Arapça, Çince basılır ve aranır; genişlik/konum doğru', { skip: !have && 'Windows yazı tipleri yok' }, async () => {
  const { createFontStore } = createRequire(import.meta.url)('../electron/ipc/fonts.cjs');
  const st = createFontStore({ fs, dirs: [FONTS] });
  globalThis.window = { desktop: { call: async (_c, m, a) => (m === 'list' ? st.list() : st.read(a)) } };
  try {
    const S = ['Şalter ığüöç İĞ', 'Щит освещения', 'لوحة كهرباء', '配电盘 100A'];
    const d = mk(...S.map((s, i) => text(s, 20, 180 - i * 30)), text('Щит', 200, 20, { halign: 2, horizontalAlignment: 2, endPoint: { x: 250, y: 20 } }));
    let miss = '';
    const r = await plotPdf(d, { ...O, onMissing: (m) => { miss = m; }, title: { project: 'Проект 配', drawing: 'Çizim', author: '', date: '' } });
    assert.equal(miss, ''); assert.equal(checkXref(r.bytes), null);
    const p = (await readPdf(r.bytes)).pages[0], all = p.items.map((x) => x.str).join('|');
    for (const s of [S[0], S[1], '配电盘', '100A', 'Проект', 'Çizim']) assert.ok(all.replace(/\|/g, '').includes(s) || all.includes(s), `${s} ← ${all}`);
    for (const w of S[2].split(' ')) assert.ok(all.includes(w) || all.includes([...w].reverse().join('')), `${w} ← ${all}`);
    assert.ok(!streams(r.bytes)[0].includes('(???'));
    const pg = await plotPage(d, O), svg = pageToSvg(pg);
    assert.ok(isSafePlotSvg(svg));
    for (const s of S) assert.ok(svg.includes(s), s);
  } finally { delete globalThis.window; }
});

test('Yazı tipi yokken önizleme / SVG yine Unicode metin taşır; PDF eksik karakterleri bildirir', async () => {
  resetAutoFont();
  const d = mk(text('Ж中', 10, 10)); let miss = '';
  const r = await plotPdf(d, { ...O, onMissing: (m) => { miss = m; } });
  assert.equal(miss, '中'); // Kiril: Liberation gömülür
  assert.ok((await readPdf(r.bytes)).pages[0].text.includes('Ж'));
  assert.match(pageToSvg(await plotPage(d, O)), />Ж中</);
});

test('SHX stili tek çizgili çizdirilir (nesne kalınlığıyla), yazı aranabilir kalır', async () => {
  const d = mk(text('PANO A1', 50, 60, { styleName: 'S', lineweight: 35 }));
  d.textStyles = new Map([['S', { name: 'S', font: 'romans.shx', height: 0, width: 1, oblique: 0 }]]);
  for (const id of d.order) d._build(d.items.get(id));
  assert.ok(d.items.get(d.order[0]).prims[0].sx, 'fikstür: SHX ilkeli');
  const r = await plotPdf(d, O), ops = drawn(streams(r.bytes)[0]), g = ops.find((o) => o.op === 'S');
  near(g.w, 0.35, 0.001); assert.ok(g.pts.length > 5);
  const ys = g.pts.flat().map((q) => q[1]), xs = g.pts.flat().map((q) => q[0]);
  near(Math.min(...ys), 60, 0.05); near(Math.max(...ys), 65, 0.05);
  const it = (await readPdf(r.bytes)).pages[0].items[0];
  assert.equal(it.str, 'PANO A1'); near(it.x, 50, 0.05); near(it.x + it.w, Math.max(...xs), 2.5);
  assert.doesNotMatch(pageToSvg(await plotPage(d, O)), /<text/);
});
