// Dalların kesişiminde git'in bildirmediği anlam çakışmaları: iki dalın davranışı birlikte sınanır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { CadDocument } from '../src/document.js';
import { restoreErased } from '../src/oops.js';
import { CMIN } from '../src/ampacity.js';
import { cFactor } from '../src/sc60909.js';
import { SC_DEFAULTS } from '../src/net/shortcircuit.js';

const line = (x) => ({ type: 'LINE', layer: '0', startPoint: { x, y: 0, z: 0 }, endPoint: { x: x + 10, y: 0, z: 0 } });

test('UCS (secim-yakalama + senaryo-cizim): MSPACE modelin UCS\'sine geçer, pencere içindeyken kaydedilen UCS modelinkidir, PSPACE paftanınkine döner', () => {
  const c = cizim(), { ed, app, doc } = c, M = { o: [1000, 2000], a: Math.PI / 2 }, P = { o: [5, 7], a: 0 };
  ed.setUcs(M);
  doc.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] }];
  app.setLayout(0); assert.equal(ed.ucs, null);
  ed.setUcs(P); assert.deepEqual(ed.modelUcs(), M);
  c.go('MV', '30,60', '@280,220', 'MS');
  assert.ok(app.mspace); assert.deepEqual(ed.ucs, M); assert.deepEqual(ed.modelUcs(), M);
  c.go('L', '0,0', '10,0', ''); const e = c.last('LINE'); // modelin UCS'sinde: X ekseni dünya +Y
  assert.deepEqual([e.startPoint.x, e.startPoint.y, e.endPoint.x, e.endPoint.y].map((v) => +v.toFixed(6)), [1000, 2000, 1000, 2010]);
  c.go('PS'); assert.equal(app.mspace ?? null, null); assert.deepEqual(ed.ucs, P); assert.deepEqual(ed.modelUcs(), M);
  app.setLayout(-1); assert.deepEqual(ed.ucs, M);
});

test('OOPS (senaryo-cizim + senaryo-duzenleme): elle SİL, betik ERASE ve -BLOCK sonrası aynı UID ve sırayla döner; tek kayıt', async () => {
  const c = cizim(), { doc } = c;
  doc.addEntities('x', [line(0), line(20), line(40), line(60)]);
  const uids = () => doc.order.map((id) => doc.items.get(id).e.uid), ids = [...doc.order], was = uids();
  c.ed.sel.add(ids[1]); c.ed.sel.add(ids[2]); c.go('E'); assert.equal(doc.items.size, 2);
  c.go('OOPS'); assert.deepEqual(uids(), was);
  await c.lsp('(command "_.ERASE" "_ALL" "")'); assert.equal(doc.items.size, 0);
  c.go('OOPS'); assert.deepEqual(uids(), was);
  c.go('-B', 'KUTU', '0,0', 'ALL', ''); assert.equal(doc.items.size, 0);
  c.go('OOPS'); assert.deepEqual(uids(), was); assert.ok(doc.blocks.has('KUTU'));
  c.go('OOPS'); assert.equal(doc.items.size, 4); // ikinci kez eklenmez
});

test('OOPS: bloğu artık olmayan ekleme geri getirilmez', () => {
  const d = new CadDocument(); d.blocks.set('B', { name: 'B', entities: [line(0)] });
  const [i] = d.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  return import('../src/oops.js').then(({ noteErased }) => { noteErased(d, d.deleteIds('sil', [i])); d.blocks.delete('B'); assert.deepEqual(restoreErased(d), { ids: [], missing: 1, noLayer: 0 }); assert.equal(d.items.size, 0); });
});

test('kopya kimlikleri (senaryo-cizim + senaryo-duzenleme): iki çizimde kopyalanan nesnelerin kimliği çakışmaz', () => {
  const a = new CadDocument(), b = new CadDocument(), m = [1, 0, 0, 1, 5, 5];
  const ids = [a, b].flatMap((d) => { const x = d.addEntities('x', [line(0)]); return [...x, ...d.transformIds('kopya', x, m, true)]; });
  assert.equal(new Set(ids).size, 4);
});

test('cmin (hesap-ileri + senaryo-elektrik): pano hesabı kısa devre motorunun varsayılan gerilim toleransıyla aynı katsayıyı kullanır', () => {
  // IEC 60909-0 Tablo 1, AG: +%10 tolerans → 0,90 / 1,10; +%6 → 0,95 / 1,05
  assert.deepEqual(cFactor(400, { tol: 10 }), { cmax: 1.1, cmin: 0.9 }); assert.deepEqual(cFactor(400, { tol: 6 }), { cmax: 1.05, cmin: 0.95 });
  assert.equal(CMIN, cFactor(400, { tol: SC_DEFAULTS.tol }).cmin);
});

test('birim (birimler + lisp-makro + senaryo-cizim): betik ve LISP komutları AUNITS / ANGBASE / ANGDIR ve fit-inç yazımını okur; silindirik koordinat', async () => {
  const c = cizim(), { doc } = c, near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
  Object.assign(doc.header ||= {}, { LUNITS: 4, AUNITS: 1, ANGBASE: Math.PI / 2, ANGDIR: 1 }); // kuzeyden saat yönünde
  await c.script(`LINE 0,0 @1'6"<30d30'\n\n`);
  let e = c.last('LINE'); near(e.endPoint.x, 18 * Math.sin((30.5 * Math.PI) / 180)); near(e.endPoint.y, 18 * Math.cos((30.5 * Math.PI) / 180));
  await c.lsp('(command "_.ROTATE" (entlast) "" (list 0 0) 90)'); // saat yönünde 90°
  e = c.last('LINE'); near(e.endPoint.x, 18 * Math.cos((30.5 * Math.PI) / 180)); near(e.endPoint.y, -18 * Math.sin((30.5 * Math.PI) / 180));
  await c.lsp(`(command "_.CIRCLE" (list 0 0) "1'-0 1/2\\"")`); near(c.last('CIRCLE').radius, 12.5);
  near(await c.lsp('(angtof "0" 0)'), Math.PI / 2); assert.equal(await c.lsp('(angtos 0.0 0 0)'), '90');
  await c.script(`LINE 0,0,0 @1'<90,2'\n\n`); e = c.last('LINE'); near(e.endPoint.x, 12); near(e.endPoint.z, 24);
});
