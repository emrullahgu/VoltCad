// rc.5: paftada DIST, AREA, MEASUREGEOM, LIST, ID ve özellikler kâğıt birimini (mm / inç) yazar; INSUNITS yalnız modeli ilgilendirir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { setCurrentPageSetup, layoutDefault } from '../src/plot/pagesetup.js';
import { lenUnitText, areaText } from '../src/units.js';
import { budget } from './_env.js';

const EXT = new URL('../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT));
const { measureGeomTool } = await import('../src/ext/geomtools.js');

const p = (x, y) => ({ x, y, z: 0 });
const square = (s) => ({ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [p(0, 0), p(s, 0), p(s, s), p(0, s)] });
/** units: INSUNITS; max: pafta sınırı; setup: kayıtlı sayfa ayarı birimi; header: LUNITS … */
function mk({ units = 6, max = p(420, 297), setup = null, header = {} } = {}) {
  const doc = new CadDocument(); doc.units = units; doc.header = { ...doc.header, ...header };
  const modelIds = doc.addEntities('m', [square(40)]);
  doc.layouts = [{ name: 'Kat', tab: 1, min: p(0, 0), max, entities: [square(4)], viewports: [{ type: 'VIEWPORT', layer: '0', status: 2, viewportId: 2, statusBitFlags: 0, viewportCenter: p(5, 5), width: 6, height: 6, displayCenter: p(0, 0), viewHeight: 0.3 }] }];
  if (setup) setCurrentPageSetup(doc, 'Kat', layoutDefault({ units: setup }));
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 4, cx: 0, cy: 0 }, W: 800, H: 600, layout: null, viewRect: () => [0, 0, 420, 297], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
  const msgs = [], texts = [];
  const app = { renderer, doc, inLayout: false, layoutIndex: -1, message: (m) => msgs.push(m), prompt() {}, onTool() {}, showText: (a, b) => texts.push(b) };
  const ed = new Editor(app); app.editor = ed;
  setHost({ app, editor: ed, doc, modelDoc: doc, renderer });
  const go = (cmd, ...s) => { ed.run(cmd); for (const x of s) ed.input(x); return msgs.at(-1); };
  /** Pafta sekmesi (main.js setLayout gibi); model: Model sekmesi. Etkin pencerede de (MSPACE) app.inLayout false olur, ed.doc modeldir */
  const paper = () => { const pd = doc.paperDoc(doc.layouts[0]); app.inLayout = true; app.layoutIndex = 0; renderer.layout = { L: doc.layouts[0], name: 'Kat', paperDoc: pd, viewports: doc.layouts[0].viewports }; assert.equal(ed.doc, pd); return pd; };
  const model = () => { app.inLayout = false; renderer.layout = null; assert.equal(ed.doc, doc); };
  return { doc, ed, app, msgs, texts, go, paper, model, modelIds };
}
const DIST = ['DIST', '0,0', '30,40'], AREA = ['AREA', '0,0', '40,0', '40,40', '0,40', ''];
const mea = (m) => { m.ed.tool = measureGeomTool(m.ed); m.ed.tool.onPoint([0, 0]); m.ed.tool.onPoint([30, 40]); const s = m.msgs.at(-1); m.ed.cancel(true); return s; };
const list = (m, id) => { m.ed.sel.clear(); m.ed.sel.add(id); registry.actions.listinfo(m.ed, m.app); return m.texts.at(-1); };

for (const [name, units] of [['metre', 6], ['cm', 5], ['inç', 1], ['ayak', 2], ['birimsiz', 0], ['mm', 4]]) {
  test(`mm paftada ölçüm, çizim birimi ${name}: sonuç mm`, () => {
    const m = mk({ units }), pd = m.paper();
    assert.equal(m.ed.unitName(), 'mm');
    assert.match(m.go(...DIST), /^Mesafe: 50 mm {2}\|/);
    assert.equal(m.go(...AREA), 'Alan: 1.600 mm² (0,0016 m²)  |  Çevre: 160 mm');
    assert.match(mea(m), /^Mesafe: 50 mm {2}\|/);
    const s = list(m, pd.order[0]);
    assert.match(s, /Alan: 16 mm²/); assert.match(s, /Uzunluk: 16 mm(\n|$)/);
    assert.equal(areaText(pd, 1600), '1.600 mm²'); assert.equal(lenUnitText(pd, 50), '50 mm');
    assert.equal(pd.units, units, 'çizim birimi değişmez');
  });
}

test('inç paftada sonuç inç; sayfa ayarı INSUNITS\'ten önce gelir', () => {
  for (const o of [{ units: 1, max: p(17, 11) }, { units: 4, max: p(17, 11), setup: 'in' }, { units: 6, max: p(17, 11), setup: 'in' }]) {
    const m = mk(o); m.paper();
    assert.match(m.go(...DIST), /^Mesafe: 50 in {2}\|/); assert.match(m.go(...AREA), /^Alan: 1\.600 in² \(1,0323 m²\)/);
  }
  const m = mk({ units: 1, setup: 'mm' }); m.paper(); assert.match(m.go(...DIST), /^Mesafe: 50 mm /);
});

test('mimari (fit-inç) yazım: mm paftada fit-inç sanılmaz, inç paftada ve modelde sürer', () => {
  const header = { LUNITS: 4, LUPREC: 4 }, a = mk({ units: 1, header }), pd = a.paper();
  assert.match(a.go(...DIST), /^Mesafe: 50 mm /); assert.equal(a.go('ID', '40,30').split('   ')[0], 'X = 40'); assert.match(list(a, pd.order[0]), /Alan: 16 mm²/);
  const b = mk({ units: 1, header, max: p(17, 11) }); b.paper(); assert.match(b.go(...DIST), /^Mesafe: 4'-2"/);
  a.model(); assert.match(a.go(...DIST), /^Mesafe: 4'-2"/);
});

test('modelde ve etkin pencerenin içinde ölçüm değişmez', () => {
  const m = mk({ units: 6 }); m.paper(); m.model();
  assert.match(m.go(...DIST), /^Mesafe: 50 m {2}\|/);
  assert.equal(m.go(...AREA), 'Alan: 1.600 m²  |  Çevre: 160 m');
  assert.match(mea(m), /^Mesafe: 50 m {2}\|/);
  assert.match(list(m, m.modelIds[0]), /Alan: 1\.?600 m²/);
  const ms = mk({ units: 6 }); ms.paper(); ms.app.inLayout = false; // MSPACE: pafta açık, düzenlenen belge model (src/layout/mspace.js enterMspace)
  assert.match(ms.go(...DIST), /^Mesafe: 50 m {2}\|/);
  const c = mk({ units: 5 }); assert.equal(c.go(...AREA), 'Alan: 1.600 cm² (0,16 m²)  |  Çevre: 160 cm');
});

test('kalabalık inç paftada birim her satırda yeniden hesaplanmaz; ayar ya da içerik değişince hemen güncellenir', () => {
  const m = mk({ units: 1, max: p(17, 11) }), pd = m.paper();
  pd.addEntities('çok', Array.from({ length: 20000 }, (_, i) => ({ type: 'LINE', layer: '0', startPoint: p(i % 17, 0), endPoint: p(1, 1) })));
  const t0 = performance.now();
  for (let i = 0; i < 3000; i++) lenUnitText(pd, 50);
  assert.ok(performance.now() - t0 < budget(500), `${performance.now() - t0} ms`); // önce: her çağrıda bütün nesneler okunurdu
  assert.equal(lenUnitText(pd, 50), '50 in');
  const k = mk({ units: 1, max: p(17, 11) }), qd = k.paper(); assert.equal(lenUnitText(qd, 50), '50 in');
  qd.addEntities('mm içerik', [{ type: 'LINE', layer: '0', startPoint: p(0, 0), endPoint: p(400, 280) }]);
  assert.equal(lenUnitText(qd, 50), '50 mm'); // sınırlar güncellenmemiş mm paftası (PLOT ile aynı)
  qd.undo(); assert.equal(lenUnitText(qd, 50), '50 in');
  setCurrentPageSetup(k.doc, 'Kat', layoutDefault({ units: 'mm' })); assert.equal(lenUnitText(qd, 50), '50 mm');
});
