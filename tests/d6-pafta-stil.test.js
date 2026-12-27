// Çizim stili tabloları: aynı adlı tablo çakışması, etkin tablo, siyah-beyaz / gri kalınlık kuralı, gradyan, dolgu deseni.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { drawn } from './fixtures/pdfread.mjs';
import { line, model, sheet, layCtx, plotOps, pubOps, near } from './fixtures/d6-pafta.mjs';
import { setHost, registry } from '../src/ext-api.js';
import '../src/ext/plot.js';
import { setActiveTable } from '../src/ext/plotstyles.js';
import { defaultPageSetup, currentPageSetup, layoutDefault, setCurrentPageSetup } from '../src/plot/pagesetup.js';
import { makeTable, makeStyle, rgbToColor } from '../src/plotstyle/model.js';
import { hatchFields } from '../src/hatchpat.js';

const S0 = defaultPageSetup({ frame: false, titleBlock: false });
const sq = (x, y, s) => ({ boundaryPathTypeFlag: 2, isClosed: true, numberOfVertices: 4, vertices: [[x, y], [x + s, y], [x + s, y + s], [x, y + s]].map(([a, b]) => ({ x: a, y: b })) });
const office = (rgb) => JSON.parse(JSON.stringify(makeTable({ kind: 'ctb', name: 'Office.ctb', styles: [makeStyle({ name: 'Color_1', color: rgbToColor(...rgb) })] })));
/** Gömülü Office.ctb ve onu kullanan geçerli + adlandırılmış sayfa ayarı olan .vcad */
function vcad(rgb) {
  const n = model([line(0, 0, 50, 0, { colorIndex: 1 })]).toNative();
  const ps = { ...S0, styleTable: 'Office.ctb' };
  n.docExt = { ...n.docExt, plotstyle: { v: 1, table: 'Office.ctb', layers: {}, embedded: office(rgb) }, pagesetups: { v: 1, current: { Model: ps }, named: { N: { ...ps, name: 'N' } } } };
  return JSON.parse(JSON.stringify(n));
}
test('Aynı adlı gömülü CTB: ikinci çizim kendi tablosuyla basılır; sayfa ayarları yeni ada geçer', async () => {
  setHost({ app: { message() {} } });
  const a = new CadDocument(); a.loadNative(vcad([255, 0, 0]), 'a.vcad');
  const b = new CadDocument(); b.loadNative(vcad([0, 255, 0]), 'b.vcad');
  const col = async (d, s = currentPageSetup(d)) => (await plotOps(d, s)).S[0].stroke;
  assert.equal(await col(a), '1 0 0'); assert.equal(await col(b), '0 1 0');
  assert.equal(await col(b, b._pageSetups.named.N), '0 1 0');
  assert.equal((await pubOps(b, null)).S[0].stroke, '0 1 0');
  // yeniden kaydedilip açılınca da aynı; aynı belge nesnesine başka çizim yüklenince eski eşleme kalmaz
  const c = new CadDocument(); c.loadNative(JSON.parse(JSON.stringify(b.toNative())), 'b.vcad'); assert.equal(await col(c), '0 1 0');
  c.loadNative(vcad([255, 0, 0]), 'a.vcad'); assert.equal(await col(c), '1 0 0'); assert.equal(c._pageSetups.current.Model.styleTable, 'Office.ctb');
});
test('Kayıtlı sayfa ayarı yokken STYLESMANAGER\'daki etkin tablo PLOT\'ta da geçerlidir', async () => {
  const d = sheet(420, 297, [line(0, 9, 50, 9, { colorIndex: 1, lineweight: 50 })], { ents: [line(0, 0, 50, 0, { colorIndex: 1, lineweight: 50 })] });
  assert.equal(currentPageSetup(d).styleTable, 'monochrome.ctb');
  setActiveTable(d, 'voltcad-kalem.ctb');
  near((await plotOps(d, currentPageSetup(d))).S[0].w, 0.18, 0.001);
  near((await plotOps(d, currentPageSetup(d, 'P'), layCtx(d))).S[0].w, 0.18, 0.001);
  near((await pubOps(d, 'P')).S[0].w, 0.18, 0.001);
  setCurrentPageSetup(d, null, S0); assert.equal(currentPageSetup(d).styleTable, 'monochrome.ctb', 'kayıtlı seçim önceliklidir');
});
test('DXF / DWG açılınca önceki çizimin etkin tablosu taşınmaz', () => {
  const d = model([line(0, 0, 50, 0)]); setActiveTable(d, 'voltcad-kalem.ctb');
  for (const fn of registry.loadHooks) fn({ layers: [], layouts: [] }, d);
  assert.equal(currentPageSetup(d).styleTable, 'monochrome.ctb');
});
test('monochrome.ctb ve grayscale.ctb da nesne kalınlığını çizer (stil tablosu açıkken); stiller kapalıyken varsayılan kalınlık', async () => {
  const d = model([line(0, 0, 50, 0, { colorIndex: 1, lineweight: 50 })]), w = async (o) => (await plotOps(d, { ...S0, plotLw: false, lineMm: 0.18, ...o })).S[0];
  for (const t of ['voltcad.ctb', 'monochrome.ctb', 'grayscale.ctb', 'monochrome.stb']) near((await w({ styleTable: t })).w, 0.5, 0.001, t);
  assert.equal((await w({ styleTable: 'monochrome.ctb' })).stroke, '0 0 0'); assert.equal((await w({ styleTable: 'grayscale.ctb' })).stroke, '0.298 0.298 0.298');
  near((await w({ styleTable: 'monochrome.ctb', plotStyles: false })).w, 0.18, 0.001);
});
test('Gradyan: monochrome.ctb siyah dolgu, grayscale.ctb gri gradyan', async () => {
  const d = model([{ layer: '0', ...hatchFields({ paths: [sq(0, 0, 100)], kind: 'gradient', gradient: { name: 'linear', angle: 0, centered: true, one: false, color1: '#ff0000', color2: '#ffffff' } }) }]);
  const m = await plotOps(d, { ...S0, styleTable: 'monochrome.ctb' });
  assert.deepEqual(m.pg.shadings, []); assert.equal(m.ops.find((o) => o.op === 'f*').fill, '0 0 0');
  const g = await plotOps(d, { ...S0, styleTable: 'grayscale.ctb' }); assert.equal(g.pg.shadings.length, 1); assert.match(g.pg.shadings[0], /\[0\.29\d* 0\.29\d* 0\.29\d*\]/);
  assert.match((await plotOps(d, { ...S0, styleTable: '' })).pg.shadings[0], /\[1 0 0\]/);
  // PUBLISH "Siyah-beyaz" (kayıtlı ayar yok) PLOT'un varsayılanıyla aynı
  const p = await pubOps(d, null, { setup: { mono: true } }); assert.equal(p.ops.find((o) => o.op === 'f*')?.fill, '0 0 0');
});
test('Tablo dolgu deseni önceki çizginin kesik desenini almaz', async () => {
  const styles = []; styles[0] = makeStyle({ name: 'Color_1', linetype: 1 }); styles[1] = makeStyle({ name: 'Color_2', fill: 68 });
  const d = model([line(0, 0, 100, 0, { colorIndex: 1 }), { layer: '0', colorIndex: 2, ...hatchFields({ paths: [sq(0, 10, 50)], kind: 'solid' }) }]);
  const { makeStyler } = await import('../src/plotstyle/model.js'), { plotPage } = await import('../src/pdf.js');
  const pg = await plotPage(d, { window: [0, 0, 100, 60], paper: 'A3', landscape: true, unitMm: 1, scaleN: 1, noFrame: true, lineMm: 0.2, plotStyle: makeStyler(makeTable({ kind: 'ctb', name: 't.ctb', styles })) });
  const S = drawn(pg.content).filter((o) => o.op === 'S');
  assert.ok(S[0].dash.length); assert.deepEqual(S[1].dash, []); near(S[1].w, 0.4, 0.001);
});
