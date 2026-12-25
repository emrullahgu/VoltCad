// VERITABLO penceresi: kaynak / tür / seçim değişince bekleyen düzenleme sorulmadan atılmaz; yan alanlarda Enter kendi düğmesine basar
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, settle } from './_diyalog.js';
import { openDataGrid, persistFormulas, state } from '../src/ext/datagrid.js';

const C = (r) => ({ type: 'CIRCLE', layer: '0', center: { x: r, y: 0, z: 0 }, radius: r });
async function kur({ sel = 0, formulas = null } = {}) {
  const H = setup(), ids = H.doc.addEntities('x', [C(1), C(2), { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 5, y: 0 } }]);
  H.renderLayers = () => {}; if (sel != null) H.editor.sel = new Set([ids[sel]]);
  const uid = ids.map((i) => H.doc.items.get(i).e.uid);
  Object.assign(state(), { last: { kind: 'entities', params: {} }, formulas: formulas ? { 'entities:*': formulas(uid) } : {}, calc: {}, layout: {}, profiles: {} });
  openDataGrid({ kind: 'entities', params: { type: '*' }, onlySel: false }); await settle();
  const f = H.open, [kind, param] = f.querySelectorAll('select'), sc = f.querySelectorAll('input').filter((x) => x.getAttribute('type') === 'checkbox' && !x.closest('.vgrid'))[0];
  const by = (ph) => f.querySelectorAll('input').find((x) => x.getAttribute('placeholder') === ph);
  return { H, f, kind, param, sc, uid, by, model: () => f.querySelector('.vgrid').vgrid.model, pick: (el, v) => { el.value = v; el.onchange(); }, check: (on) => { sc.checked = on; sc.onchange(); } };
}
const edit = (m, key, v) => m.applyBatch([{ key, colKey: 'color', value: v }]);
const ren = (m, key) => m.edits.get(key)?.get('color');

test('tür ya da kaynak değişince bekleyen düzenleme ilk seferde korunur, aynı seçim yinelenince atılır', async () => {
  const k = await kur(); edit(k.model(), k.uid[0], 3);
  k.param.value = '*'; k.param._v = '*';
  k.pick(k.param, 'LINE'); assert.equal(ren(k.model(), k.uid[0]), 3); assert.equal(k.param.value, '*', 'kutu eski değerine döner'); assert.match(k.f.textContent, /bekleyen değişiklik/);
  k.pick(k.kind, 'attributes'); assert.equal(ren(k.model(), k.uid[0]), 3); assert.equal(k.kind.value, 'entities');
  k.pick(k.kind, 'attributes'); assert.equal(k.model().editCount, 0); assert.equal(k.model().rows.length, 0);
});

test('düzenleme yokken tür hemen değişir', async () => {
  const k = await kur(); k.pick(k.param, 'LINE'); assert.equal(k.model().rows.length, 1);
});

test('"Yalnız seçili" bekleyen düzenlemeyi korur; gizlenecek satırda düzenleme varsa önce uyarır', async () => {
  const k = await kur({ sel: 0 }); edit(k.model(), k.uid[0], 3);
  k.check(true); assert.equal(k.model().rows.length, 1); assert.equal(ren(k.model(), k.uid[0]), 3);
  k.check(false); assert.equal(k.model().rows.length, 3); assert.equal(ren(k.model(), k.uid[0]), 3);
  edit(k.model(), k.uid[1], 4);
  k.check(true); assert.equal(k.model().rows.length, 3); assert.equal(k.sc.checked, false); assert.equal(ren(k.model(), k.uid[1]), 4);
  k.check(true); assert.equal(k.model().rows.length, 1); assert.equal(ren(k.model(), k.uid[0]), 3);
});

test('yalnız seçili satırlarla Uygula öbür satırların kayıtlı formüllerini silmez', async () => {
  const k = await kur({ sel: 0, formulas: (u) => ({ [u[1]]: { color: '=1+1' } }) });
  k.check(true); edit(k.model(), k.uid[0], 3);
  k.f.querySelectorAll('button').find((b) => /^Uygula/.test(b.textContent)).onclick(); await settle();
  assert.deepEqual(state().formulas['entities:*'], { [k.uid[1]]: { color: '=1+1' } });
  k.check(false); assert.equal(k.model().value(k.model().viewIndexOfKey(k.uid[1]), k.model().colIndex('color')), 2, 'seçim kalkınca formül yine çalışır'); void persistFormulas;
});

test('hesap sütunu ve profil adında Enter kendi Kaydet düğmesini çalıştırır, bekleyen düzenleme çizime yazılmaz', async () => {
  const k = await kur(); edit(k.model(), k.uid[0], 3); const n = k.H.doc.undoStack.length;
  k.by('Sütun adı').value = 'Çap'; const fx = k.by('=[Ib]*1,25'); fx.value = '=2+3';
  assert.ok(fx.fire('keydown', { key: 'Enter' }).defaultPrevented);
  assert.deepEqual(state().calc['entities:*'].map((d) => [d.label, d.formula]), [['Çap', '=2+3']]);
  assert.equal(ren(k.model(), k.uid[0]), 3); assert.equal(k.H.doc.undoStack.length, n);
  const p = k.by('Profil adı'); p.value = 'Benim'; assert.ok(p.fire('keydown', { key: 'Enter' }).defaultPrevented); assert.ok(state().profiles.benim);
});
