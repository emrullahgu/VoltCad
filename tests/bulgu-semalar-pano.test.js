// Pano yerleşimi bulguları (gpt-semalar): kilitli konumlar yeniden üretimde kalır, kapı cihazları ve klemens dizileri görünüş, lejant ve malzemede
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { setHost } from '../src/ext-api.js';
import { getTag } from '../src/devtag.js';
import { newPanel, exampleCircuits } from '../src/panel.js';
import { generate, circuitsFromPanels } from '../src/schemgen.js';
import { doorPlacements } from '../src/cabinet/schemdev.js';
import { legendRows, bomRows, frontViewEntities, frontViewSvg } from '../src/cabinet.js';
const ext = await import('../src/ext/cabinet.js');

function kur() {
  const doc = new CadDocument(), pn = { ...newPanel(), circuits: exampleCircuits() }, project = { list: [pn], cur: 0, source: null };
  setHost({ doc, modelDoc: doc, app: {}, editor: {}, toast() {}, project: () => project, saveProject() {}, unitMm: () => 1 });
  const uret = () => generate(doc, { circuits: circuitsFromPanels([pn]), panels: '*' });
  uret();
  const cab = ext.cabinetOf(pn); cab.mode = 'manual'; cab.enclosure = { W: 600, H: 800, D: 250, mount: 'wall' };
  return { doc, pn, cab, uret, A: () => ext.analyzeFor(pn) };
}
const yer = (A) => Object.fromEntries(A.pack.placed.map((p) => [p.tag, `${p.rail}:${p.x.toFixed(2)}`]));

test('kilitli yerleşim: şema yeniden üretilince kontaktörler yerinde kalır', () => {
  const { pn, cab, uret, A } = kur(), once = A();
  cab.pins = ext.pinsOf(once);
  pn.circuits.push({ ...exampleCircuits()[1], no: '5', desc: 'Priz 2' }); uret();
  const a = yer(once), b = yer(A());
  assert.ok(b['-Q1'] && b['-Q2'] && b['-Q3']);
  assert.deepEqual(Object.fromEntries(Object.keys(a).map((k) => [k, b[k]])), a);
});
test('eski sürümün UID anahtarlı kilidi aynı şemada geçerli kalır', () => {
  const { doc, cab, A } = kur(), once = A(), p = once.pack.placed.find((x) => x.tag === '-Q2');
  const uid = [...doc.layouts].flatMap((L) => [...doc.paperDoc(L).items.values()]).find((i) => i.e.name === 'VC_BOBIN' && getTag(i.e, 'DT') === '-Q2').e.uid;
  cab.pins = { [`s:${uid}`]: { rail: p.rail, x: 250 } };
  const b = A(), q = b.pack.placed.find((x) => x.tag === '-Q2');
  assert.equal(q.x - b.layout.rails[p.rail].x0, 250);
});

test('kapı cihazları ön görünüşte, lejantta ve malzeme listesinde birer kez geçer', () => {
  const { cab, A } = kur(), once = A();
  cab.door.push(...doorPlacements(once.schem, once.enc, [])); assert.deepEqual(cab.door.map((d) => d.tag), ['-S1', '-S2']);
  const a = A(), V = frontViewEntities(a), yazi = V.entities.filter((e) => e.type === 'TEXT').map((e) => e.text);
  for (const d of cab.door) {
    assert.equal(legendRows(a).filter((r) => r.tag === d.tag).length, 1);
    assert.equal(yazi.filter((s) => s === d.tag).length, 2, 'görünüş + lejant');
    assert.ok(V.entities.some((e) => e.type === 'LWPOLYLINE' && e.vertices[0].x === d.x && e.vertices[0].y === d.y));
  }
  const adet = (A1) => bomRows(A1).filter((r) => r.unit !== 'm').reduce((s, r) => s + r.qty, 0);
  assert.equal(adet(a) - adet(once), 2); assert.equal(bomRows(a).find((r) => r.item === 'Buton').qty, 2);
  assert.equal(frontViewSvg(a).split('<rect').length - frontViewSvg(once).split('<rect').length, 2);
  // aynı etiket raya da ek cihaz olarak girilmişse ikinci kez sayılmaz
  cab.extra.push({ tag: '-S1', name: 'Buton', modules: 1, qty: 1 }); const b = A();
  assert.equal(legendRows(b).filter((r) => r.tag === '-S1').length, 1); assert.equal(adet(b), adet(a));
});

test('klemens lejantı dizi başına satır verir, kesitleri doğru yazar; dar klemensin etiketi çizilir', () => {
  const { A } = kur(), a = A(), X = legendRows(a).filter((r) => r.key.startsWith('X:'));
  const T = a.pack.placed.filter((p) => p.role === 'X');
  assert.equal(X.reduce((s, r) => s + r.qty, 0), T.length);
  for (const r of X) assert.equal(r.qty, T.filter((p) => p.tag.split(':')[0] === r.tag && p.w === r.w).length, r.tag);
  assert.deepEqual(X.slice(0, 3).map((r) => [r.tag, r.qty]), [['-X1', 3], ['-X2', 3], ['-X3', 3]]);
  assert.match(X[0].label, /1,5 mm²/); assert.match(X[1].label, /2,5 mm²/);
  const yazi = frontViewEntities(a).entities.filter((e) => e.type === 'TEXT').map((e) => e.text);
  for (const p of T) assert.ok(yazi.includes(p.tag), p.tag);
});
