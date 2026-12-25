// d6 kullanım düzeltmelerinin ikinci incelemesi: birimi yanlış plan ve pafta, 32 bitten uzun tutamaç, UGR adı, kalan dosya ve ölçek adları
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { setup, openDialog, registry } from './_diyalog.js';
import { CadDocument } from '../src/document.js';
import { planTextHeight } from '../src/schemsize.js';
import { parseDrawing } from '../src/parsecore.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { setLang } from '../src/i18n.js';
import { newPanel } from '../src/panel.js';

const L = (a, b) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } });
const plan = (w, h, units) => { const d = new CadDocument(); d.units = units; d.addEntities('p', [L([0, 0], [w, 0]), L([w, 0], [w, h])]); return d; };

test('metreyle çizilip birimi mm ya da birimsiz kalan planda şema yazısı planı ezmez', () => {
  // 12 × 10 "mm": 12/800 = 0,015; 10/550 = 0,0182 → 50:1 (N = 0,02) → 2,5 · 0,02 = 0,05 birim (plan boyunun 1/240'ı); eskiden 2,5 birim
  for (const u of [4, 0]) for (const cur of [null, '1:1', '1:100']) {
    const d = plan(12, 10, u); if (cur) d.annoscale = { cur };
    assert.equal(planTextHeight(d), 0.05, `${u} ${cur}`);
  }
  assert.equal(planTextHeight(plan(297, 210, 4)), 2.5, 'A4 antet 1:1 kalır');
});

test('paftada şema yazısı kâğıtta 2,5 mm: model birimi ve pafta içeriği etkilemez', () => {
  const d = plan(12, 10, 6), pd = d.paperDoc({ name: 'Pafta1', viewports: [], entities: [] });
  const birim = (u) => Object.create(pd, { paperUnits: { value: u } });
  assert.equal(planTextHeight(birim(4)), 2.5, 'boş pafta');
  pd.addEntities('p', [L([0, 0], [841, 0]), L([841, 0], [841, 594])]);
  assert.equal(planTextHeight(birim(4)), 2.5, 'A1 çerçeve, model metre');
  assert.equal(planTextHeight(birim(1)), 0.0984, 'inç pafta: 2,5 / 25,4');
});

test('32 bitten uzun tutamaçlı ölçünün çizim bloğu yitmez', async () => {
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url))), doc = new CadDocument();
  doc.addEntities('d', [0, 5000].map((x) => ({ type: 'DIMENSION', _native: true, layer: '0', _dimTxt: 50, _dimAsz: 40, _prec: 0, _dsep: ',', styleName: 'VOLTCAD', text: '', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: { x, y: 0 }, subDefinitionPoint2: { x: x + 3000, y: 500 }, definitionPoint: { x: x + 3000, y: -400 } })));
  const s = writeDxf2004(doc).replace(/(\nDIMENSION\r?\n\s*5\r?\n)\w+/, '$11FFFFFFFF');
  const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'x.dxf', new TextEncoder().encode(s).buffer, { minDims: 1 });
  assert.deepEqual(db.entities.map((e) => e.name), ['*D1', '*D2']);
});

test('UGR noktası: önerilen ad kayıtlı bir sonucun adı olmaz (aynı ad eski sonucun yerine yazardı)', async () => {
  await import('../src/ext/ugr.js');
  const H = setup([newPanel()]);
  H.project().ext = { ugr: { params: {}, runs: [{ name: 'UGR 2', eyes: [] }], tables: [], tcalc: {} } };
  const [id] = H.doc.addEntities('a', [{ type: 'INSERT', name: 'ARMATUR', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 }]) || [];
  const key = id ?? [...H.doc.items.keys()][0];
  const ed = { ...H.editor, sel: new Set([key]), run() {}, setPrompt() {}, finishTool() {} };
  await openDialog(H, () => { registry.actions.ugrpoint(ed, H.app); const tl = registry.tools.ugrpoint_pick(ed); tl.onPoint([0, 0]); tl.finish(); });
  assert.equal(H.open.querySelectorAll('input')[0].value, 'UGR 3');
});

test('STANDARTDENETLE penceresi ve -WBLOCK önerisi farklı kaydedilen adı kullanır', async () => {
  await import('../src/ext/standards.js'); await import('../src/ext/blockedit.js');
  const H = setup([]); H.modelDoc.name = 'Eski.dxf'; H.app.fileName = 'Yeni.dxf';
  await openDialog(H, () => { registry.actions.checkstandards(H.editor, H.app); });
  assert.match(H.open.textContent, /Yeni\.dxf/); assert.doesNotMatch(H.open.textContent, /Eski/);
  const tl = registry.tools['-wblock']({ ...H.editor, setPrompt() {} });
  assert.match(JSON.stringify(tl.spec), /Yeni/); assert.doesNotMatch(JSON.stringify(tl.spec), /Eski/);
});

test('ek açıklama ölçek listeleri de türetilmiş adı arayüz dilinin ayırıcısıyla gösterir; değer saklanan addır', async () => {
  const { objectScaleDialog } = await import('../src/ext/annoscale.js'), { scaleLabel } = await import('../src/ext/scalelist.js');
  const H = setup([]), d = H.doc; d._scaleList = [{ name: '1:33,333', paper: 1, drawing: 33.333 }, { name: 'Detay 1,5', paper: 1, drawing: 1.5 }];
  d.addEntities('t', [{ type: 'TEXT', layer: '0', text: 'a', startPoint: { x: 0, y: 0 }, textHeight: 1, _anno: { paper: { h: 2.5 }, scales: ['1:33,333'], k: 33.333 } }]);
  setLang('en', { persist: false });
  try {
    await openDialog(H, () => { objectScaleDialog(H, [...d.items.keys()]); });
    const l = H.open.querySelectorAll('label').map((x) => x.textContent);
    assert.ok(l.includes('1:33.333') && l.includes('Detay 1,5'), l.join('|'));
    assert.equal(scaleLabel(d, '1:33,333'), '1:33.333'); assert.equal(scaleLabel(d, 'yok 1,5'), 'yok 1,5');
  } finally { setLang('tr', { persist: false }); }
});
