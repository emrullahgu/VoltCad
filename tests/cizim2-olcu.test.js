// Ölçü: gösterilen değer başka özellik değişince değişmez; DIMCONTINUE geri al; DIMCENTER yüksekliği. Beklenenler elden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { dimString } from '../src/dim/format.js';
import { rawMeasure } from '../src/dim/measure.js';
import { matchProps } from '../src/matchprop.js';
import { CadDocument } from '../src/document.js';
import { changeSpace } from '../src/ext/paper.js';
import { applyField } from '../src/props/model.js';
import { defsFor } from '../src/props/registry.js';
import { overrideDimsChanges, dsState } from '../src/dimstyle.js';

/** Stil tablosu kurulu çizim (stil yöneticisi açılmış ya da dosyadan gelmiş gibi): ölçüler Standard stiline bağlıdır */
const ciz = () => { const c = cizim(); dsState(c.doc); return c; };
const val = (e) => dimString(e, rawMeasure(e));
const dims = (c) => c.all('DIMENSION');
const only = (c, k) => { c.ed.sel.clear(); c.ed.sel.add(c.doc.order.filter((id) => c.doc.items.get(id).e.type === 'DIMENSION').at(k)); };


test('sürekli ve taban ölçü, taban ölçüsünün geçersiz kılmalarını taşır: yazı yüksekliği değişince değer değişmez', () => {
  for (const [cmd, want] of [['DCO', '10'], ['DBA', '20']]) {
    const c = ciz();
    c.go('DLI', '0,0', '100,0', '0,10'); only(c, 0);
    c.go('DOV', 'DIMLFAC', '0.1', ''); assert.equal(val(dims(c)[0]), '10');
    c.go(cmd, '200,0', '', ''); assert.deepEqual(dims(c).map(val), ['10', want]);
    only(c, 1); c.go('DOV', 'DIMTXT', '4', '');
    assert.deepEqual(dims(c).map(val), ['10', want], cmd); assert.equal(dims(c)[1]._dimTxt, 4);
  }
});

test('DIMCONTINUE Geri al, taban değiştirildikten sonra da önceki zincirin ucuna döner', () => {
  const c = ciz();
  c.go('DLI', '0,0', '100,0', '0,10', 'DCO', '200,0', 'S', [0, 5], 'U', '300,0', '', '');
  const X = dims(c).map((e) => [e.subDefinitionPoint1 || e.firstPoint, e.subDefinitionPoint2 || e.secondPoint].map((p) => Math.round(p.x)).sort((a, b) => a - b));
  assert.deepEqual(X, [[0, 100], [100, 300]]);
});

test('DIMCENTER işareti dairenin yüksekliğindedir', () => {
  const c = ciz();
  c.go('C', '0,0', '10'); c.ed.sel.add(c.doc.order[0]); c.go('3DMOVE', '0,0,0', '0,0,100');
  assert.equal(c.last('CIRCLE').center.z, 100);
  c.ed.sel.clear(); c.go('DIMCENTER', [10, 0], '');
  const L = c.all('LINE'); assert.ok(L.length >= 2);
  for (const e of L) assert.deepEqual([e.startPoint.z, e.endPoint.z], [100, 100]);
  // geçerli ELEVATION işarete ikinci kez eklenmez
  c.go('ELEV', '7', '0'); const n = L.length; c.go('DIMCENTER', [10, 0], '');
  const M = c.all('LINE').slice(n); assert.equal(M.length, n); for (const e of M) assert.equal(e.startPoint.z, 100);
  c.go('ELEV', '0', '0');
});

test('Özellikler panelindeki uzunluk ölçeği, duyarlık ve sonek sonraki geçersiz kılmada kaybolmaz', () => {
  const c = ciz(); c.go('DLI', '0,0', '100,0', '0,10'); only(c, 0);
  const id = [...c.ed.sel][0], F = (k) => defsFor('DIMENSION').find((f) => f.key === k);
  for (const [k, v] of [['dimlfac', 0.123], ['dimdec', 1], ['dimpost', ' cm']]) assert.equal(applyField(c.doc, [id], F(k), v, {}).n, 1);
  const s = val(dims(c)[0]); assert.match(s, /^12[.,]3 cm$/);
  c.go('DOV', 'DIMTXT', '4', ''); assert.equal(val(dims(c)[0]), s);
  assert.equal(dims(c)[0]._dimTxt, 4);
});

test('MATCHPROP ölçü değerini geçersiz kılmasıyla taşır', () => {
  const c = ciz(); c.go('DLI', '0,0', '100,0', '0,10', 'DLI', '0,50', '100,50', '0,60');
  only(c, 0); c.go('DOV', 'DIMLFAC', '0.1', '');
  const [a, b] = dims(c), m = matchProps(a, b).e;
  assert.equal(val(m), '10'); assert.deepEqual(m._dovr, a._dovr);
  delete m._dovr; assert.deepEqual(matchProps(b, a).e._dovr, undefined); // kaynakta yoksa hedefte de kalmaz
});

test('eski dosyadaki, geçersiz kılması yazılmamış ölçü çarpanı yazı yüksekliği değişince korunur; açıkça değiştirilen değişir', () => {
  const c = ciz(); c.go('DLI', '0,0', '100,0', '0,10');
  c.doc.items.get(c.doc.order[0]).e._lfac = 0.1; assert.equal(val(dims(c)[0]), '10');
  only(c, 0); c.go('DOV', 'DIMTXT', '4', ''); assert.equal(val(dims(c)[0]), '10');
  only(c, 0); c.go('DOV', 'DIMLFAC', '2', ''); assert.equal(val(dims(c)[0]), '200');
  only(c, 0); c.go('DOV', 'C', ''); assert.equal(val(dims(c)[0]), '100');
});

test('CHSPACE ile kâğıda geçen yarıçap ölçüsü model değerini yazı yüksekliği değişince de gösterir', () => {
  const c = ciz(); c.go('C', '0,0', '50', 'DRA', [50, 0], '80,20');
  const e = c.last('DIMENSION'), v = val(e);
  const pd = new CadDocument(); pd.isPaper = true;
  changeSpace(c.doc, pd, [c.doc.order.at(-1)], [0.1, 0, 0, 0.1, 0, 0]);
  const id = pd.order[0], q = () => pd.items.get(id).e; assert.equal(val(q()), v);
  pd.commit('x', overrideDimsChanges({ items: pd.items, units: 4, _dimStyles: c.doc._dimStyles }, [id], { DIMTXT: 4 }));
  assert.equal(val(q()), v); assert.equal(q()._dovr.DIMLFAC, 10);
});

test('DIMTEDIT Açı 0: yazı varsayılan yönüne döner (AutoCAD); yazılı açı kalır', () => {
  const c = ciz(); c.go('DLI', '0,0', '0,100', '10,0');
  c.go('DIMTEDIT', c.pick?.(0) ?? [10, 50], '_Angle', '30'); const e = () => dims(c)[0];
  assert.ok(Math.abs(e()._txtRot - Math.PI / 6) < 1e-9);
  c.go('DIMTEDIT', [10, 50], '_Angle', '0'); assert.equal(e()._txtRot, undefined);
  c.go('UCS', 'Z30'); assert.ok(c.ed.ucs?.a > 0.5); c.go('DIMTEDIT', [10, 50], '_Angle', '0'); assert.equal(e()._txtRot, undefined); // dönük UCS'te de 0 = varsayılan
});
