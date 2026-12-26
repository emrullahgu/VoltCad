// Ölçü bulguları, pencere tarafı: UNITS 0 yönü ve STYLE genişliğinin MLEADER'a etkisi (sahte DOM)
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, change, settle, registry } from './_diyalog.js';
import { gv, sv } from '../src/cmdvars.js';
import { primsBBox } from '../src/geometry.js';
import { buildMLeader } from '../src/mleader.js';
import '../src/ext/units.js';
import '../src/ext/textltype.js';

const near = (a, b, eps = 1e-6, m = '') => assert.ok(Math.abs(a - b) <= eps, `${m} ${a} ≠ ${b}`);

test('11: UNITS: hane değişince elle yazılmamış 0 yönü yuvarlanmaz', async () => {
  const host = setup(), D2R = Math.PI / 180, doc = host.doc;
  const v = (k) => gv({ doc, app: host.app }, k);
  for (const [k, x] of [['ANGBASE', 22.5 * D2R], ['AUNITS', 0], ['AUPREC', 0]]) sv({ doc, app: host.app, editor: host.editor }, k, x);
  const g = (f, k) => f.querySelector(`[data-u="${k}"]`), run = async () => { const f = await openDialog(host, () => registry.actions.units(host.editor)); g(f, 'base').value = 'x'; return f; }; // sahte DOM 'selected' seçeneğini değere yansıtmaz
  let f = await run(); await change(g(f, 'luprec'), '2'); g(f, 'ok').click();
  assert.equal(v('LUPREC'), 2); near(v('ANGBASE'), 22.5 * D2R, 1e-12);
  f = await run(); await change(g(f, 'aunits'), '2'); g(f, 'ok').click();
  assert.equal(v('AUNITS'), 2); near(v('ANGBASE'), 22.5 * D2R, 1e-9, 'birim değişince');
  f = await run(); await change(g(f, 'aunits'), '0'); await change(g(f, 'baseval'), '30'); g(f, 'ok').click();
  near(v('ANGBASE'), 30 * D2R, 1e-12, 'kullanıcının yazdığı');
});

test('14: yazı stilinin genişliği değişince soldaki MLEADER yazısı iniş çizgisine binmez; tek geri al', async () => {
  const host = setup(), doc = host.doc;
  doc.textStyles.set('TITLE', { name: 'Title', font: 'arial.ttf', bigFont: '', widthFactor: 1, obliqueAngle: 0, fixedHeight: 0 });
  const mk = () => buildMLeader({ leaders: [[[50, 0]]], landing: [20, 20], text: 'LONG NOTE', style: { h: 2.5, tstyle: 'Title' }, props: { layer: '0', colorIndex: 256 } });
  const [id] = doc.addEntities('m', [mk()]);
  doc.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0 }, entities: [mk()] });
  doc.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [mk()], viewports: [] }];
  const e = () => doc.items.get(id).e, right = () => doc.items.get(id).prims.filter((p) => p.t === 'text').map((p) => p.x + (primsBBox([p])[2] - p.x))[0];
  const x0 = e().textAnchor.x, r0 = right();
  const f = await openDialog(host, () => registry.actions.textstyle());
  const row = f.querySelectorAll('tr').find((r) => r.children.some((c) => c.textContent === 'Title'));
  row.querySelectorAll('input').filter((i) => i.getAttribute('type') === 'number')[1].value = '2';
  f.querySelectorAll('button').find((b) => /primary/.test(b.className)).click(); await settle();
  assert.equal(doc.textStyles.get('TITLE').widthFactor, 2);
  near(right(), r0, 1e-6, 'yazının sağ kenarı'); assert.ok(e().textAnchor.x < x0 - 5);
  near(doc.blocks.get('B').entities[0].textAnchor.x, e().textAnchor.x); near([...doc.layouts[0]._doc.items.values()][0].e.textAnchor.x, e().textAnchor.x);
  doc.undo();
  near(e().textAnchor.x, x0); near(right(), r0); near(doc.blocks.get('B').entities[0].textAnchor.x, x0); assert.equal(doc.textStyles.get('TITLE').widthFactor, 1);
  doc.redo(); near(right(), r0); assert.ok(e().textAnchor.x < x0 - 5);
});
