// Konut projesi: PANO penceresinde ad değişikliği / silme ve TESISATDENETIM'de eski kablo etiketi (gerçek pencereler, sahte DOM)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, change, settle, registry } from './_diyalog.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, getAttr } from '../src/electrical.js';
import { routeEntities } from '../src/autocircuit.js';
import { newPanel } from '../src/panel.js';
import { panelDialog } from '../src/ui/panel-ui.js';
import '../src/ext/autocircuit.js';

test('PANO penceresi: ad değişikliği ve silme çizimle birlikte yapılır; TESISATDENETIM eski kabloyu yazan etiketi listeler ve yeniler', async () => {
  const doc = new CadDocument(); ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI'); ensureAttdefs(doc, 'VC_PRIZ_TOPRAKLI');
  const e = { type: 'INSERT', layer: '0', name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: 1000, y: 0 }, xScale: 1, yScale: 1, rotation: 0 };
  for (const [k, v] of [['PANO', 'D1A'], ['DEVRE', '2'], ['GUC', '900']]) setAttr(doc, e, k, v);
  const id = doc.addEntities('x', [e, ...routeEntities('D1A/2', [[0, 0], [1000, 0]], { cable: 'NYM 3x2,5' })])[0];
  const list = [{ ...newPanel(), name: 'D1A', circuits: [{ no: '2', desc: 'Priz', kind: 'priz', phase: 'L1', P: 0.9, cos: 0.9, L: 1, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 0, rcd: true }] }, { ...newPanel(), name: 'EV', parent: 'D1A' }];
  const h = setup(list, doc), etiket = () => [...doc.items.values()].find((x) => x.e.type === 'TEXT').e.text;
  h.app.inLayout = false;
  let f = await openDialog(h, panelDialog);
  await change(f.querySelectorAll('input').find((i) => i.value === 'D1A'), 'KAPICI');
  assert.deepEqual([list[0].name, list[1].parent, getAttr(doc.items.get(id).e, 'PANO'), etiket()], ['KAPICI', 'KAPICI', 'KAPICI', 'KAPICI/2  NYM 3x2,5']);
  Object.assign(list[0].circuits[0], { cable: 'NYM 3x4', S: 4 });
  f = await openDialog(h, () => registry.actions.installaudit());
  assert.ok(f.textContent.includes('KAPICI/2: planda NYM 3x2,5, cetvelde NYM 3x4'));
  f.querySelectorAll('button').find((b) => b.textContent === 'Etiketleri yenile').fire('click'); await settle();
  assert.equal(etiket(), 'KAPICI/2  NYM 3x4');
  await new Promise((r) => setTimeout(r, 20)); // denetim penceresi kendini yeniden açar
  f = await openDialog(h, panelDialog);
  f.querySelectorAll('button').find((b) => b.textContent === 'Panoyu sil').fire('click'); await settle();
  assert.deepEqual(list.map((p) => [p.name, p.parent]), [['EV', '']]); assert.ok(h.bad.some((m) => m.includes('"KAPICI" panosuna bağlı 1 sembol')), h.bad.join());
});
