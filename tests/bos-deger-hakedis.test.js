// Hak ediş: ölçülemeyen nesne ve boş miktar 0 sayılmaz (sahte DOM, gerçek pencere kodu)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, dugme, bekle } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { manualItem } from '../src/progress/contract.js';
import { normalizeProgress, defaultProgress } from '../src/progress/model.js';
import '../src/ext/progress.js';

const line = (x, layer = 'K') => ({ type: 'LINE', layer, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x, y: 0, z: 0 } });
const yazi = (layer = 'K') => ({ type: 'TEXT', layer, text: 'a', startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 0 }, textHeight: 2, rotation: 0 });
function ortam(ents) {
  const doc = new CadDocument(); doc.units = 6; const ids = doc.addEntities('t', ents);
  const project = { list: [], ext: {} }, H = kur({ project, doc });
  const st = normalizeProgress(project.ext.progress = defaultProgress());
  st.contract.items.push(manualItem({ poz: 'ORN-1', desc: 'kablo', unit: 'm', qty: 100, price: 10 }));
  st.periods.push({ no: 1 }); normalizeProgress(st); st.cur = st.periods[0].id;
  const el = H.h('div'); document.body.append(el);
  const ciz = () => registry.tabs.find((x) => x.key === 'progress').render(el);
  ciz();
  return { H, st, p: st.periods[0], it: st.contract.items[0], ids, el, ciz, doc };
}

test('HAKEDISOLC: hiçbir nesne ölçülemezse satır eklenmez, "eklendi" denmez', async () => {
  const { H, p, ids } = ortam([yazi(), yazi()]);
  for (const i of ids) H.editor.sel.add(i);
  registry.actions.progressmeasure(H.editor); await bekle();
  dugme(H.form, /^Ekle$/).click(); await bekle();
  assert.equal(p.lines.length, 0); assert.ok(!H.toasts.some(([m]) => /eklendi/.test(m)));
});
test('HAKEDISOLC: kısmi ölçümde ölçülemeyen sayısı bildirimde yazılır', async () => {
  const { H, p, ids } = ortam([line(5), yazi()]);
  for (const i of ids) H.editor.sel.add(i);
  registry.actions.progressmeasure(H.editor); await bekle();
  dugme(H.form, /^Ekle$/).click(); await bekle();
  assert.equal(p.lines.length, 1); assert.equal(p.lines[0].value, 5);
  assert.ok(H.toasts.some(([m]) => /eklendi/.test(m) && /1 nesne ölçülemedi/.test(m)), JSON.stringify(H.toasts));
});
const acik = (o) => o.el.querySelectorAll('button').some((b) => /Katmandan/.test(b.textContent));
const editorAc = (o) => { if (!acik(o)) o.el.querySelectorAll('tr').find((x) => /ORN-1/.test(x.textContent)).click(); if (!acik(o)) o.ciz(); };
async function katmandan(o) {
  editorAc(o);
  dugme(o.el, /Katmandan/).click(); await bekle();
  o.H.form.querySelector('input').value = 'K'; dugme(o.H.form, /Tamam/).click(); await bekle();
}
test('Katmandan: ölçülemeyen nesne varsa kümülatif onaysız değişmez', async () => {
  const o = ortam([line(5), yazi()]); o.p.cum[o.it.id] = 40; o.ciz(); o.H.onay = false;
  await katmandan(o);
  assert.equal(o.p.cum[o.it.id], 40); assert.match(o.H.sorular.join(), /1 nesne/);
  o.H.onay = true; await katmandan(o); assert.equal(o.p.cum[o.it.id], 5);
});
test('Katmandan: hepsi ölçülürse soru sorulmaz', async () => {
  const o = ortam([line(5), line(7)]); await katmandan(o);
  assert.equal(o.p.cum[o.it.id], 12); assert.equal(o.H.sorular.length, 0);
});
test('Yeniden ölç: nesneler silinmişse kayıtlı miktar 0 olmaz', async () => {
  const o = ortam([line(5)]);
  o.p.lines.push({ id: 'S1', itemId: o.it.id, desc: '', expr: '', value: 5, src: 'sel', uids: ['yok-1'], measure: 'length' }); o.ciz();
  editorAc(o); dugme(o.el, /↻/).click(); await bekle();
  assert.equal(o.p.lines[0].value, 5); assert.ok(o.H.toasts.some(([, e]) => e));
});
test('Elle sözleşme kalemi: boş miktar kabul edilmez, 0 kabul edilir', async () => {
  const o = ortam([]);
  if (!o.el.querySelectorAll('input').some((x) => x.getAttribute('placeholder') === 'miktar')) { dugme(o.el, /Sözleşme/).click(); await bekle(); }
  const g = (ph) => o.el.querySelectorAll('input').find((x) => x.getAttribute('placeholder') === ph), n = o.st.contract.items.length;
  yaz(g('tanım'), 'ek iş'); yaz(g('birim fiyat'), '5');
  const ekle = () => { const L = o.el.querySelectorAll('button').filter((b) => /^Ekle$/.test(b.textContent)); L.at(-1).click(); };
  ekle(); assert.equal(o.st.contract.items.length, n); assert.ok(o.H.toasts.some(([m]) => /Miktar ve birim fiyat girin/.test(m)));
  yaz(g('miktar'), '0'); ekle(); assert.equal(o.st.contract.items.length, n + 1); assert.equal(o.st.contract.items.at(-1).qty, 0);
});
