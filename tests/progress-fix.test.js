// Hak ediş (2e-14) inceleme düzeltmeleri — regresyon testleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { manualItem, normalizeContract, freezeContract, mergeContract, toPozUnit } from '../src/progress/contract.js';
import { evalQtyExpr, normalizePeriods, measureEntities, measureToPoz, defaultMeasure, remeasureLine } from '../src/progress/periods.js';
import { sampleTemplate } from '../src/progress/icmal.js';
import { contractRows, quantityDiff, pricesFromContract, pricesFromCost, mergePrices } from '../src/progress/revdiff.js';
import { checkFormulas } from '../src/progress/xlsxf.js';
import { progressSheets } from '../src/progress/workbook.js';
import { defaultProgress, normalizeProgress, computeAll, setLocked } from '../src/progress/model.js';
import { ensureUid } from '../src/uid.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `beklenen ${b}, bulunan ${a}`);

/** 100 m × 10 tek kalemli kurgusal durum, KDV %20 */
function oneItem() {
  const st = normalizeProgress(defaultProgress());
  st.contract.items.push(manualItem({ poz: 'ORN-1', desc: 'Kurgusal kablo', unit: 'm', qty: 100, price: 10 }));
  st.template.vatPct = 20;
  return normalizeProgress(st);
}

test('düzeltme kimliği korur: dönem, satır, kalem, şablon, künye nesneleri yeniden normalize edilince kopmaz', () => {
  const st = oneItem();
  st.periods.push({ no: 1, date: '2026-01-31', lines: [{ itemId: st.contract.items[0].id, value: 3 }] });
  st.template = sampleTemplate();
  normalizeProgress(st);
  const periods = st.periods, p = st.periods[0], L = p.lines[0], it = st.contract.items[0], items = st.contract.items;
  const T = st.template, d0 = T.deductions[0], meta = st.meta, cum = p.cum;
  for (let k = 0; k < 3; k++) normalizeProgress(st);
  assert.equal(st.periods, periods); assert.equal(st.periods[0], p); assert.equal(st.periods[0].lines[0], L);
  assert.equal(st.contract.items, items); assert.equal(st.contract.items[0], it);
  assert.equal(st.template, T); assert.equal(st.template.deductions[0], d0); assert.equal(st.meta, meta); assert.equal(st.periods[0].cum, cum);
  // arayüz kapanışlarının yaptığı değişiklikler projeye yansır
  p.lines.push({ id: 'S-x', itemId: it.id, desc: '', expr: '', value: 5, src: 'manual' });
  p.cum[it.id] = 42; meta.project = 'Kurgusal'; d0.rate = 7; it.price = 11;
  normalizeProgress(st);
  assert.equal(st.periods[0].lines.length, 2); assert.equal(st.periods[0].cum[it.id], 42);
  assert.equal(st.meta.project, 'Kurgusal'); assert.equal(st.template.deductions[0].rate, 7); assert.equal(st.contract.items[0].price, 11);
  // dizi olmayan dönem listesi yine düzeltilir; geçersiz alanlar düşer
  assert.deepEqual(normalizePeriods(null), []);
  p.bogus = 1; normalizeProgress(st);
  assert.equal(p.bogus, undefined);
});

test('arayüz: XLSX / seçimsiz HAKEDISOLC sonrasında panelin tuttuğu dönem nesnesi hâlâ projede', async () => {
  const { registry, setHost } = await import('../src/ext-api.js');
  await import('../src/ext/progress.js');
  const project = { list: [], ext: {} };
  const toasts = [];
  const doc = new CadDocument();
  setHost({ project: () => project, editor: { sel: new Set(), doc }, doc, modelDoc: doc, toast: (t) => toasts.push(t), saveProject() {}, h: () => ({}) });
  try {
    const st0 = normalizeProgress(project.ext.progress = defaultProgress());
    st0.contract.items.push(manualItem({ poz: 'ORN-1', desc: 'kablo', unit: 'm', qty: 100, price: 10 }));
    registry.actions.progressperiod();
    const st1 = normalizeProgress(project.ext.progress);
    const p = st1.periods[0], C = st1.contract; // render() bunları tutar
    registry.actions.progressmeasure(); // seçim yok → yalnız uyarı, yeniden çizim yok
    assert.ok(toasts.some((t) => /seçin/.test(t)));
    p.lines.push({ id: 'S1', itemId: C.items[0].id, desc: '', expr: '', value: 5, src: 'manual' }); // "Ekle" kapanışı
    C.items.push(manualItem({ poz: 'ORN-2', desc: 'priz', unit: 'adet', qty: 4, price: 50 }));
    const st2 = normalizeProgress(project.ext.progress);
    assert.equal(st2.periods[0], p);
    assert.equal(st2.periods[0].lines.length, 1);
    assert.equal(st2.contract.items.length, 2);
    near(computeAll(st2).q[0].items.get(C.items[0].id).cum, 5);
  } finally { setHost(null); }
});

test('onaylı dönem donar: KDV / kesinti oranı / fiyat değişse de onaylı tutarlar ve sonraki "önceki" sabit', () => {
  const st = oneItem();
  const id = st.contract.items[0].id;
  st.periods.push({ no: 1, cum: { [id]: 50 } });
  normalizeProgress(st);
  near(computeAll(st).icmal[0].now.pay, 600);
  setLocked(st, st.periods[0], true);
  assert.ok(st.periods[0].snap);
  st.template.vatPct = 10; // yasal oran değişti (yalnız sonraki dönemlere)
  let r = computeAll(st);
  near(r.icmal[0].now.pay, 600); near(r.icmal[0].vatPct, 20); assert.equal(r.icmal[0].frozen, true);
  // 2. dönem: önceki = onaylı kümülatif; yeni oran yalnız bu döneme
  st.periods.push({ no: 2, cum: { [id]: 80 } });
  normalizeProgress(st);
  r = computeAll(st);
  near(r.q[1].items.get(id).prev, 50); near(r.q[1].items.get(id).amtPrev, 500);
  near(r.icmal[1].prev.pay, 600); near(r.icmal[1].now.vat, 30); near(r.icmal[1].now.pay, 330); near(r.icmal[1].cum.pay, 930);
  // yeniden dondurma (yeni fiyat, kimlik korunur): onaylı dönem eski fiyatla kalır, sonraki dönem öncekini onaylı tutardan alır
  st.contract.items[0].price = 12;
  r = computeAll(st);
  near(r.q[0].items.get(id).amtCum, 500); near(r.icmal[0].now.pay, 600);
  near(r.q[1].items.get(id).amtPrev, 500); near(r.q[1].items.get(id).amtCum, 960); near(r.q[1].items.get(id).amtNow, 460);
  // kesinti oranı sonradan eklenir: onaylı dönemde kesinti yok
  st.template.deductions = [{ id: 'X', label: 'Kurgusal kesinti', kind: 'pct', base: 'work', rate: 10 }];
  normalizeProgress(st);
  r = computeAll(st);
  near(r.icmal[0].now.dedTotal, 0); near(r.icmal[1].now.dedTotal, 46);
  // JSON gidiş-dönüş anlık görüntüyü korur
  const back = normalizeProgress(JSON.parse(JSON.stringify(st)));
  const rb = computeAll(back);
  near(rb.icmal[0].now.pay, 600); near(rb.icmal[1].now.pay, r.icmal[1].now.pay);
  // formüllü XLSX: onaylı dönem değerleri formülle tutmasa da çalışma kitabı tutarlı
  for (const upTo of [0, 1]) {
    const chk = checkFormulas(progressSheets(st, r, { upTo }));
    assert.equal(chk.errors.length, 0, JSON.stringify(chk.errors.slice(0, 3)));
    assert.equal(chk.mismatches.length, 0, JSON.stringify(chk.mismatches.slice(0, 3)));
  }
  // onayı kaldırmak güncel girdilerle yeniden hesaplar
  setLocked(st, st.periods[0], false);
  assert.equal(st.periods[0].snap, undefined);
  r = computeAll(st);
  near(r.q[0].items.get(id).amtCum, 600); near(r.icmal[0].vatPct, 10);
});

test('onaylı dönem: anlık görüntüsü olmayan eski kilitli dönem ilk hesapta donar; önceki dönem değişince uyarı', () => {
  const st = oneItem();
  const id = st.contract.items[0].id;
  st.periods.push({ no: 1, cum: { [id]: 20 } }, { no: 2, locked: true, cum: { [id]: 50 } });
  normalizeProgress(st);
  const r0 = computeAll(st);
  assert.ok(st.periods[1].snap);
  near(r0.icmal[1].now.pay, 360);
  st.periods[0].cum[id] = 30; // onaydan sonra taslak dönem düzenlendi
  const r = computeAll(st);
  near(r.icmal[1].now.pay, 360); near(r.q[1].items.get(id).prev, 20);
  assert.ok(r.icmal[1].warnings.some((w) => /onaydan sonra/.test(w)));
});

test('km / 100 m poz birimli kalem: çizimden metre ölçümü poz birimine çevrilir', () => {
  const it = manualItem({ unit: 'km', qty: 2, price: 5000 });
  assert.equal(defaultMeasure(it), 'length');
  const doc = new CadDocument(); doc.units = 6; // metre
  doc.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 100, y: 0, z: 0 }, uid: 'UK1' }]);
  const e = [...doc.items.values()][0].e;
  const m = measureEntities(doc, [e], 'length');
  near(m.value, 100);
  near(toPozUnit(it, m.value), 0.1); near(measureToPoz(it, m.value, 'length'), 0.1);
  near(measureToPoz(manualItem({ unit: '100 m' }), 250, 'length'), 2.5);
  // eski kayıt (qtyUnit = km, çarpan 1) da doğru çevrilir
  const old = { unit: 'km', qtyUnit: 'km', factor: 1 };
  near(measureToPoz(old, 100, 'length'), 0.1);
  const u = ensureUid(e);
  near(remeasureLine(doc, { src: 'sel', uids: [u], measure: 'length' }, old).value, 0.1);
  // metraj birimi m olan keşif kalemi: kalem çarpanı
  near(measureToPoz({ unit: '100 m', qtyUnit: 'm', factor: 0.01 }, 300, 'length'), 3);
  near(measureToPoz(manualItem({ unit: 'adet' }), 4, 'count'), 4);
});

test('ifade: binlik ayracı ve x sonrası eksi', () => {
  assert.deepEqual(evalQtyExpr('1.250,50'), { value: 1250.5, error: null });
  assert.deepEqual(evalQtyExpr('1.250.000'), { value: 1250000, error: null });
  assert.deepEqual(evalQtyExpr('3 x -2'), { value: -6, error: null });
  assert.deepEqual(evalQtyExpr('2 x 1.250,5'), { value: 2501, error: null });
  near(evalQtyExpr('1.25').value, 1.25);
  near(evalQtyExpr('2 x 4,20 x 3').value, 25.2);
  near(evalQtyExpr('max(1;2,5)').value, 2.5);
  assert.ok(evalQtyExpr('3x+2').error);
  // ataşman sayfasında formül olarak yazılır ve tutarlıdır
  const st = oneItem();
  st.periods.push({ no: 1, lines: [{ itemId: st.contract.items[0].id, expr: '1.250,50' }, { itemId: st.contract.items[0].id, expr: '3 x -2' }] });
  normalizeProgress(st);
  const sheets = progressSheets(st, computeAll(st), { upTo: 0 });
  const at = sheets.find((s) => s.name === 'Ataşman 1');
  assert.ok(at.rows.some((r) => r[5]?.f === '1250.50'));
  assert.ok(at.rows.some((r) => r[5]?.f === '3*-2'));
  const chk = checkFormulas(sheets);
  assert.equal(chk.errors.length, 0); assert.equal(chk.mismatches.length, 0);
});

test('metraj farkı: dondurmada fiyatsız kalan satır "Eklendi" sayılmaz ve keşif artışını şişirmez', () => {
  const L = (key, status, qty, extra = {}) => ({ key, cat: 'K', item: key.split('|')[1], unit: 'm', qty, qtyGross: qty, factor: 1, status, poz: status === 'ok' ? 'ORN-1' : '', unitPrice: 5, rate: 1, currency: 'XTS', amount: qty * 5, ...extra });
  const cost0 = { currency: 'XTS', lines: [L('K|a', 'ok', 10), L('K|b', 'unmapped', 7), L('K|c', 'skip', 3)] };
  const { contract, skipped } = freezeContract(cost0, { date: '2026-01-01' });
  assert.equal(contract.items.length, 1); assert.equal(skipped.length, 1);
  assert.deepEqual(contract.baseline.map((b) => b.key), ['K|b', 'K|c']);
  const c = normalizeContract(JSON.parse(JSON.stringify(contract)));
  assert.equal(c.baseline.length, 2);
  // sonradan b fiyatlandı; çizim değişmedi
  const cost1 = { currency: 'XTS', lines: [L('K|a', 'ok', 10), L('K|b', 'ok', 7, { amount: 70 }), L('K|c', 'skip', 3)] };
  const cur = [{ key: 'K|a', cat: 'K', item: 'a', unit: 'm', qty: 10 }, { key: 'K|b', cat: 'K', item: 'b', unit: 'm', qty: 7 }, { key: 'K|c', cat: 'K', item: 'c', unit: 'm', qty: 3 }];
  const d = quantityDiff(contractRows(c), cur, { prices: mergePrices(pricesFromContract(c), pricesFromCost(cost1)), keepSame: true });
  assert.equal(d.counts.added, 0); assert.equal(d.counts.changed, 0);
  near(d.totals.d, 0); near(d.totals.pct, 0);
  // gerçek artış yine görünür
  const d2 = quantityDiff(contractRows(c), cur.map((r) => (r.key === 'K|b' ? { ...r, qty: 9 } : r)), { prices: mergePrices(pricesFromContract(c), pricesFromCost(cost1)) });
  assert.equal(d2.counts.changed, 1); near(d2.totals.d, 20);
  // yeniden dondurma tabanı yeni keşiften alır
  const m = mergeContract(c, freezeContract(cost1).contract);
  assert.deepEqual(m.baseline.map((b) => b.key), ['K|c']);
});
