// Hak ediş (2e-14): sözleşme keşfi, dönem / kümülatif motoru, şablon aritmetiği, metraj farkı, formüllü XLSX, PDF, kayıtlar
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { examplePanel } from '../src/panel.js';
import { CadDocument } from '../src/document.js';
import { costQuantities, computeCost, autoMatch, defaultState } from '../src/boqcost.js';
import { parsePriceList, EXAMPLE_CSV } from '../src/prices.js';
import { readWorkbook } from '../src/xlsx.js';
import { freezeContract, mergeContract, manualItem, contractTotal, normalizeContract, itemAmount } from '../src/progress/contract.js';
import { evalQtyExpr, computeQuantities, newPeriod, normalizePeriods, measureEntities, measureLayers, measureUids, remeasureLine } from '../src/progress/periods.js';
import { computeIcmal, priceIndex, normalizeTemplate, sampleTemplate, emptyTemplate } from '../src/progress/icmal.js';
import { quantityDiff, contractRows, pricesFromContract, pricesFromCost, mergePrices, diffTableRows } from '../src/progress/revdiff.js';
import { writeXlsxF, checkFormulas, sheetRef, xround } from '../src/progress/xlsxf.js';
import { progressSheets, progressXlsx } from '../src/progress/workbook.js';
import { defaultProgress, normalizeProgress, computeAll, progressCsv, periodIndex } from '../src/progress/model.js';
import { buildProgressPdf } from '../src/progress/report.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `beklenen ${b}, bulunan ${a}`);

/** Kurgusal 3 kalemli sözleşme (elle) */
function contract3() {
  const c = normalizeContract({ currency: 'XTS', items: [] });
  c.items.push(manualItem({ poz: 'ORN-1', desc: 'Kurgusal kablo', unit: 'm', qty: 1000, price: 12.5 }));
  c.items.push(manualItem({ poz: 'ORN-2', desc: 'Kurgusal armatür', unit: 'adet', qty: 40, price: 333.33 }));
  c.items.push(manualItem({ poz: 'ORN-3', desc: 'Kurgusal pano', unit: 'adet', qty: 3, price: 2000.01 }));
  return normalizeContract(c);
}
/** Kümülatif oranlarla dönemler */
function periodsAt(c, fracs) {
  return normalizePeriods(fracs.map((f, i) => ({ no: i + 1, date: `2026-0${i + 1}-28`, cum: Object.fromEntries(c.items.map((it) => [it.id, Math.round(it.qty * f * 1000) / 1000])) })));
}

test('ifade: Türkçe ondalık, x çarpımı, ; ayırıcı, hata', () => {
  near(evalQtyExpr('2 x 4,20 x 3').value, 25.2);
  near(evalQtyExpr('(10+2,5)*2').value, 25);
  near(evalQtyExpr('max(1;2,5)').value, 2.5);
  near(evalQtyExpr('12.75').value, 12.75);
  assert.ok(evalQtyExpr('2 * ').error);
  assert.equal(evalQtyExpr('').value, null);
});

test('3 dönem %40/%70/%100: bu dönem toplamları sözleşme bedeline eşit, kümülatif − önceki = bu dönem', () => {
  const c = contract3();
  const total = contractTotal(c);
  near(total, round2(1000 * 12.5) + round2(40 * 333.33) + round2(3 * 2000.01), 1e-9);
  const q = computeQuantities(c, periodsAt(c, [0.4, 0.7, 1]));
  const sumNow = q.periods.reduce((s, P) => s + P.work.now, 0);
  near(sumNow, total, 0.005);
  near(q.periods[2].work.cum, total, 1e-9);
  for (const P of q.periods) {
    near(P.work.cum - P.work.prev, P.work.now, 1e-9);
    for (const it of c.items) { const x = P.items.get(it.id); near(x.cum - x.prev, x.now, 1e-9); near(x.amtCum - x.amtPrev, x.amtNow, 1e-9); }
    assert.equal(P.warnings.length, 0, P.warnings.join('; '));
  }
  // %70: 0.7×40 = 28 armatür, 0.7×3 = 2.1 pano
  near(q.periods[1].items.get(c.items[1].id).cum, 28);
  near(q.periods[1].items.get(c.items[2].id).now, 0.9);
});

function round2(v) { return Math.sign(v) * Math.round(Math.abs(v) * 100 * (1 + Number.EPSILON) + 1e-9) / 100; }

test('ölçüm satırları artıştır; kümülatif girdisi önceliklidir; negatif bu dönem ve aşım uyarısı', () => {
  const c = contract3();
  const [a, b] = c.items;
  const ps = normalizePeriods([
    { no: 1, date: '2026-01-31', lines: [{ itemId: a.id, expr: '2 x 150' }, { itemId: a.id, value: 50 }, { itemId: b.id, expr: '10' }] },
    { no: 2, date: '2026-02-28', lines: [{ itemId: a.id, value: 100 }], cum: { [b.id]: 8 } },
    { no: 3, date: '2026-03-31', cum: { [a.id]: 1100 }, lines: [{ itemId: a.id, value: 5 }, { itemId: 'yok', value: 1 }, { itemId: b.id, expr: '3*' }] },
  ]);
  const q = computeQuantities(c, ps);
  near(q.periods[0].items.get(a.id).cum, 350);
  near(q.periods[1].items.get(a.id).cum, 450);
  near(q.periods[1].items.get(a.id).now, 100);
  near(q.periods[1].items.get(b.id).now, -2); // 10 → 8
  assert.ok(q.periods[1].warnings.some((w) => /negatif/.test(w)));
  near(q.periods[2].items.get(a.id).cum, 1100); // kümülatif girildi, satır yok sayıldı
  const w3 = q.periods[2].warnings.join('\n');
  assert.match(w3, /aşıldı \(%110\.0\)/);
  assert.match(w3, /yok sayıldı/);
  assert.match(w3, /sözleşmede olmayan/);
  assert.match(w3, /İfade hatası/);
  // tarih sırası
  const bad = computeQuantities(c, normalizePeriods([{ no: 1, date: '2026-05-01' }, { no: 2, date: '2026-04-01' }]));
  assert.ok(bad.periods[1].warnings.some((w) => /önce/.test(w)));
});

test('newPeriod: sıradaki numara ve önceki tarih başlangıç', () => {
  const ps = normalizePeriods([{ no: 1, date: '2026-01-31' }]);
  const p = newPeriod(ps, '2026-02-28');
  assert.equal(p.no, 2);
  assert.equal(p.start, '2026-01-31');
});

test('fiyat farkı ve kesinti şablon motoru: kullanıcı katsayılarıyla aritmetik', () => {
  const c = contract3();
  const ps = periodsAt(c, [0.5, 1]);
  ps[0].esc.idx = { L: 110, M: 210 };
  ps[1].esc.pn = 1.1;
  ps[1].ded = { ORN3: 123.45 };
  const tpl = normalizeTemplate(sampleTemplate());
  assert.equal(tpl.fictional, true);
  const pi = priceIndex(tpl, ps[0]);
  near(pi.pn, 0.3 * 110 / 100 + 0.7 * 210 / 200, 1e-9); // 1.065
  const q = computeQuantities(c, ps);
  const ic = computeIcmal(tpl, q).rows;
  const A1 = q.periods[0].work.now;
  near(ic[0].now.esc, round2(A1 * 0.9 * (1.065 - 1)), 1e-9);
  near(ic[0].now.total, round2(A1 + ic[0].now.esc), 1e-9);
  near(ic[0].now.vat, round2(ic[0].now.total * 0.10), 1e-9);
  near(ic[0].now.gross, ic[0].now.total + ic[0].now.vat, 1e-9);
  near(ic[0].ded[0].now, round2(A1 * 0.025), 1e-9);
  near(ic[0].ded[1].now, round2(ic[0].now.gross * 0.0125), 1e-9);
  near(ic[0].ded[2].now, 0);
  near(ic[0].now.pay, ic[0].now.gross - ic[0].now.dedTotal, 1e-9);
  // 2. dönem: doğrudan Pn ve elle kesinti
  const A2 = q.periods[1].work.now;
  near(ic[1].now.esc, round2(A2 * 0.9 * 0.1), 1e-9);
  near(ic[1].ded[2].now, 123.45);
  for (const k of ['work', 'esc', 'total', 'vat', 'gross', 'dedTotal', 'pay']) near(ic[1].cum[k], round2(ic[0].now[k] + ic[1].now[k]), 0.005);
  near(ic[1].prev.pay, ic[0].cum.pay);
  // ağırlık toplamı uyarısı, B yoksa uyarı, KDV yoksa uyarı
  const t2 = normalizeTemplate({ esc: { on: true, B: null, terms: [{ key: 'X', weight: 0.5, base: 100 }] } });
  const ic2 = computeIcmal(t2, computeQuantities(c, normalizePeriods([{ no: 1, esc: { idx: { X: 120 } }, cum: { [c.items[0].id]: 10 } }]))).rows[0];
  const w = ic2.warnings.join('\n');
  assert.match(w, /ağırlıkları toplamı 0\.5/);
  assert.match(w, /B katsayısı/);
  assert.match(w, /KDV oranı girilmemiş/);
  near(ic2.now.esc, 0);
  // boş şablonda hiç oran yok (yasal oran gömülü değil)
  const e = emptyTemplate();
  assert.equal(e.vatPct, null);
  assert.equal(e.deductions.length, 0);
  assert.equal(e.esc.on, false);
});

/** Pano projesi + kurgusal fiyat listesiyle keşif */
function costOf(L = 30, extraCable = 0) {
  const a = examplePanel(); a.name = 'ADP';
  const b = examplePanel(); b.name = 'TP-1'; b.parent = 'ADP'; b.feeder = { cable: 'NYY 5x10', L: L + extraCable, S: 10, mat: 'Cu' };
  const st = defaultState();
  st.lists = [parsePriceList(EXAMPLE_CSV, { name: 'KURGUSAL' }).list];
  st.rates.XTS = 1; st.currency = 'XTS';
  const q = costQuantities([a, b], null, null, { linear: false });
  st.map = autoMatch(q.rows, st.lists, {}).map;
  return { q, cost: computeCost(q.rows, st), st };
}

test('sözleşme dondurma: fiyat listesi değişse de sözleşme fiyatı sabit; yeniden dondurma kimlikleri korur', () => {
  const { cost, st } = costOf();
  const r = freezeContract(cost, { name: 'Deneme', date: '2026-01-01' });
  const c = r.contract;
  assert.ok(c.items.length >= 2);
  assert.equal(c.frozenAt, '2026-01-01');
  const nyy = c.items.find((it) => /NYY 5x10/.test(it.item));
  assert.equal(nyy.poz, 'ORN-K.04');
  near(nyy.price, 80);
  near(nyy.qty, 30 * 1.03, 1e-9); // fire %3 dahil
  near(contractTotal(c), cost.subtotal, 0.01 * c.items.length);
  // fiyat listesi değişti → sözleşme etkilenmez
  st.lists[0].items.find((x) => x.poz === 'ORN-K.04').price = 999;
  near(nyy.price, 80);
  near(computeCost(costOf().q.rows, st).lines.find((L) => L.poz === 'ORN-K.04').unitPrice, 999);
  // net metraj seçeneği
  near(freezeContract(cost, { includeWaste: false }).contract.items.find((it) => it.poz === 'ORN-K.04').qty, 30);
  // yeniden dondurma: aynı anahtar aynı kimlik; elle kalem korunur; ölçülmüş ama yeni keşifte olmayan kalem 0 miktarla kalır
  const man = manualItem({ poz: 'EK-1', desc: 'Ek iş', qty: 1, price: 10 });
  const gone = { ...c.items[0], id: 'GONE', key: 'Yok|yok', poz: 'ORN-YOK' };
  const old = normalizeContract({ ...c, items: [...c.items, man, gone] });
  const again = freezeContract(costOf(30, 20).cost).contract;
  const merged = mergeContract(old, again, new Set(['GONE']));
  assert.equal(merged.items.find((it) => it.key === nyy.key).id, nyy.id);
  near(merged.items.find((it) => it.key === nyy.key).qty, 50 * 1.03, 1e-9);
  assert.ok(merged.items.some((it) => it.poz === 'EK-1'));
  assert.equal(merged.items.find((it) => it.id === 'GONE').qty, 0);
  assert.deepEqual(merged.items.map((it) => it.no), merged.items.map((_, i) => String(i + 1)));
  // fiyatsız kalemler atlanır ve raporlanır
  assert.ok(Array.isArray(r.skipped));
});

test('metraj farkı: keşif artışı yüzdesi, eklenen / kalkan kalem, sözleşme ↔ güncel', () => {
  const oldRows = [{ key: 'K|kablo', cat: 'K', item: 'kablo', unit: 'm', qty: 100 }, { key: 'S|priz', cat: 'S', item: 'priz', unit: 'adet', qty: 10 }, { key: 'S|eski', cat: 'S', item: 'eski', unit: 'adet', qty: 2 }];
  const newRows = [{ key: 'K|kablo', cat: 'K', item: 'kablo', unit: 'm', qty: 120 }, { key: 'S|priz', cat: 'S', item: 'priz', unit: 'adet', qty: 10 }, { key: 'S|yeni', cat: 'S', item: 'yeni', unit: 'adet', qty: 1 }];
  const prices = new Map([['K|kablo', { price: 10, poz: 'P1' }], ['S|priz', { price: 50, poz: 'P2' }], ['S|eski', { price: 100, poz: 'P3' }]]);
  const d = quantityDiff(oldRows, newRows, { prices });
  // taban: 1000 + 500 + 200 = 1700 ; yeni: 1200 + 500 + 0 = 1700 (yeni kalem fiyatsız)
  near(d.totals.old, 1700); near(d.totals.new, 1700); near(d.totals.d, 0);
  assert.equal(d.counts.added, 1); assert.equal(d.counts.removed, 1); assert.equal(d.counts.changed, 1); assert.equal(d.counts.unpriced, 1);
  const k = d.rows.find((r) => r.key === 'K|kablo');
  near(k.dQty, 20); near(k.pct, 20); near(k.dAmt, 200);
  assert.ok(!d.rows.some((r) => r.status === 'same'));
  // yalnız kablo artışı: %20 keşif artışı
  const d2 = quantityDiff(oldRows.slice(0, 1), newRows.slice(0, 1), { prices });
  near(d2.totals.pct, 20);
  const dk = quantityDiff(oldRows, newRows, { prices, keepSame: true });
  near(dk.totals.old, d.totals.old); near(dk.totals.new, d.totals.new);
  assert.ok(dk.rows.some((r) => r.status === 'same'));
  assert.equal(diffTableRows(dk, { currency: 'XTS' }).length, dk.rows.length + 2);
  // sözleşme ↔ güncel: sözleşme miktarı metraj birimine geri çevrilir
  const { cost, q } = costOf();
  // fire dahil dondurulmuş sözleşme: net miktara geri dönülür, değişmeyen kalemde fark çıkmaz
  const cw = freezeContract(cost).contract;
  const same = quantityDiff(contractRows(cw), q.rows, { prices: pricesFromContract(cw) });
  assert.equal(same.rows.filter((r) => r.status !== 'added').length, 0, JSON.stringify(same.rows));
  near(same.totals.old, contractTotal(cw), 0.01 * cw.items.length);
  const c = freezeContract(cost, { includeWaste: false }).contract;
  const after = costOf(30, 15);
  const pr = mergePrices(pricesFromContract(c), pricesFromCost(after.cost));
  const dc = quantityDiff(contractRows(c), after.q.rows, { prices: pr });
  const row = dc.rows.find((r) => /NYY 5x10/.test(r.item));
  near(row.dQty, 15); near(row.dAmt, 15 * 80);
  near(dc.totals.pct, 1200 / contractTotal(c) * 100, 1e-6);
  assert.equal(q.rows.length > 0, true);
});

test('formüllü XLSX yazıcı: <f> ve <v> birlikte, fullCalcOnLoad, denetleyici', () => {
  const sheets = [
    { name: "A'nın sayfası", rows: [['x', 'y', 'top'], [1.5, 2, { f: 'ROUND(A2*B2,2)', v: 3 }], [2, 3, { f: 'A3*B3', v: 6 }], ['', '', { f: 'SUM(C2:C3)', v: 9 }]] },
    { name: 'B', rows: [[{ f: `${sheetRef("A'nın sayfası")}C4*2`, v: 18 }, { f: 'SUMPRODUCT(\'A\'\'nın sayfası\'!A2:A3,\'A\'\'nın sayfası\'!B2:B3)', v: 9 }, { f: 'ROUND(-2.345,2)', v: -2.35 }, { f: 'MAX(1,ABS(-4))', v: 4 }]] },
  ];
  const chk = checkFormulas(sheets);
  assert.equal(chk.errors.length, 0, JSON.stringify(chk.errors));
  assert.equal(chk.mismatches.length, 0, JSON.stringify(chk.mismatches));
  assert.equal(chk.checked, 7);
  const bad = checkFormulas([{ name: 'S', rows: [[1, { f: 'A1+1', v: 5 }, { f: 'NOW()', v: 0 }]] }]);
  assert.equal(bad.mismatches.length, 1);
  assert.equal(bad.errors.length, 1);
  near(xround(2.675, 2), 2.68); near(xround(-0.5, 0), -1);
  const bytes = writeXlsxF(sheets, { title: 'deneme' });
  const z = unzipSync(bytes);
  const s1 = strFromU8(z['xl/worksheets/sheet1.xml']);
  assert.match(s1, /<c r="C2" ?[^>]*><f>ROUND\(A2\*B2,2\)<\/f><v>3<\/v><\/c>/);
  const s2 = strFromU8(z['xl/worksheets/sheet2.xml']);
  assert.match(s2, /<f>'A''nın sayfası'!C4\*2<\/f>/);
  assert.match(strFromU8(z['xl/workbook.xml']), /fullCalcOnLoad="1"/);
  const wb = readWorkbook(bytes);
  assert.equal(wb.sheets[0].rows[3][2], 9);
  assert.equal(wb.sheets[1].rows[0][0], 18);
});

/** Tam durum: elle sözleşme + 3 dönem + kurgusal şablon */
function fullState() {
  const st = defaultProgress();
  st.contract = contract3();
  st.periods = periodsAt(st.contract, [0.4, 0.7, 1]);
  st.periods[0].esc.idx = { L: 105, M: 204 };
  st.periods[1].esc.pn = 1.08;
  st.periods[2].esc.amount = 77.7;
  st.periods[1].ded = { ORN3: 10 };
  st.periods[0].lines = [{ itemId: st.contract.items[0].id, expr: '2 x 12,5', desc: 'koridor' }];
  st.template = sampleTemplate();
  st.meta.project = 'Kurgusal iş';
  return normalizeProgress(st);
}

test('hak ediş çalışma kitabı: tüm formüller önbellek değerleriyle tutarlı; icmal/dönem sayfaları', () => {
  const st = fullState();
  const res = computeAll(st);
  const diff = { label: 'deneme', d: quantityDiff([{ key: 'K|a', cat: 'K', item: 'a', unit: 'm', qty: 10 }, { key: 'K|b', cat: 'K', item: 'b', unit: 'm', qty: 5 }], [{ key: 'K|a', cat: 'K', item: 'a', unit: 'm', qty: 12.5 }, { key: 'K|b', cat: 'K', item: 'b', unit: 'm', qty: 5 }], { prices: new Map([['K|a', { price: 3.3333 }], ['K|b', { price: 1 }]]), keepSame: true }) };
  for (const upTo of [0, 1, 2]) {
    const sheets = progressSheets(st, res, { upTo, diff });
    const names = sheets.map((s) => s.name);
    assert.ok(names.includes('Sözleşme') && names.includes(`İcmal ${upTo + 1}`) && names.includes(`Ataşman ${upTo + 1}`) && names.includes(`Fiyat farkı ${upTo + 1}`) && names.includes('Dönemler') && names.includes('Metraj farkı'));
    assert.equal(names.filter((n) => n.startsWith('Hak ediş ')).length, upTo + 1);
    const chk = checkFormulas(sheets);
    assert.equal(chk.errors.length, 0, JSON.stringify(chk.errors.slice(0, 3)));
    assert.equal(chk.mismatches.length, 0, JSON.stringify(chk.mismatches.slice(0, 3)));
    assert.ok(chk.checked > 40);
  }
  // XLSX baytları: icmalde ödenecek tutar önbellekte
  const bytes = progressXlsx(st, res, { upTo: 2, diff });
  const wb = readWorkbook(bytes);
  const ic = wb.sheets.find((s) => s.name === 'İcmal 3');
  const payRow = ic.rows.find((r) => r[0] === 'Ödenecek tutar');
  near(payRow[3], res.icmal[2].now.pay, 0.005);
  near(payRow[1], res.icmal[2].cum.pay, 0.005);
  const hk = wb.sheets.find((s) => s.name === 'Hak ediş 3');
  const tot = hk.rows.find((r) => r[2] === 'Toplam');
  near(tot[10], contractTotal(st.contract), 0.005);
  const z = unzipSync(bytes);
  const hx = strFromU8(z[`xl/worksheets/sheet${wb.sheets.findIndex((s) => s.name === 'Hak ediş 2') + 1}.xml`]);
  assert.match(hx, /<f>'Hak ediş 1'!I\d+<\/f>/); // önceki kümülatif önceki dönem sayfasına bağlı
  // ataşmandaki ifade formül olarak yazılır (seçili dönemin ataşmanı)
  const b1 = progressXlsx(st, res, { upTo: 0 });
  const wb1 = readWorkbook(b1);
  const at = strFromU8(unzipSync(b1)[`xl/worksheets/sheet${wb1.sheets.findIndex((s) => s.name === 'Ataşman 1') + 1}.xml`]);
  assert.match(at, /<f>2\*12\.5<\/f><v>25<\/v>/);
});

test('durum: JSON gidiş-dönüş, CSV, PDF, seçili dönem', async () => {
  const st = fullState();
  st.lastDiff = { label: 'x', t: 't', d: quantityDiff([], [], {}) };
  const back = normalizeProgress(JSON.parse(JSON.stringify(st)));
  assert.equal(back.periods.length, 3);
  assert.equal(back.contract.items.length, 3);
  assert.ok(back.lastDiff);
  assert.deepEqual(computeAll(back).icmal.map((r) => r.now.pay), computeAll(st).icmal.map((r) => r.now.pay));
  assert.equal(periodIndex(back), 2);
  back.cur = back.periods[0].id;
  assert.equal(periodIndex(back), 0);
  const res = computeAll(back);
  const csv = progressCsv(back, res, 1);
  assert.match(csv, /2 No'lu hak ediş/);
  assert.match(csv, /Ödenecek tutar/);
  const pdf = await buildProgressPdf(back, res, 2, { diff: { label: 'x', d: quantityDiff([{ key: 'a', cat: 'K', item: 'a', unit: 'm', qty: 1 }], [{ key: 'a', cat: 'K', item: 'a', unit: 'm', qty: 2 }], {}) } });
  assert.equal(String.fromCharCode(...pdf.slice(0, 5)), '%PDF-');
  // bozuk veri düzeltilir
  const n = normalizeProgress({ contract: { items: [null, { poz: 'A', qty: 'x', price: '2' }] }, periods: [{ no: 1 }, { no: 1 }], template: { deductions: [{ kind: 'zz', base: 'yok' }] }, lastDiff: { d: 1 } });
  assert.equal(n.contract.items.length, 1);
  assert.equal(n.contract.items[0].qty, 0);
  assert.deepEqual(n.periods.map((p) => p.no), [1, 2]);
  assert.equal(n.template.deductions[0].kind, 'pct');
  assert.equal(n.template.deductions[0].base, 'work');
  assert.equal(n.lastDiff, null);
});

test('çizimden ölçüm: uzunluk (mm → m), adet (MINSERT), alan, katman jokeri, UID', () => {
  const doc = new CadDocument();
  doc.units = 4; // mm
  doc.addLayer('E-YAPILDI-KABLO', '#fff');
  doc.addEntities('x', [
    { type: 'LINE', layer: 'E-YAPILDI-KABLO', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 3000, y: 4000, z: 0 }, uid: 'U1' },
    { type: 'LWPOLYLINE', layer: 'E-YAPILDI-KABLO', flag: 1, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 2000, y: 0, bulge: 0 }, { x: 2000, y: 1000, bulge: 0 }, { x: 0, y: 1000, bulge: 0 }], uid: 'U2' },
    { type: 'LINE', layer: 'DIGER', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1000, y: 0, z: 0 }, uid: 'U3' },
    { type: 'INSERT', layer: 'DIGER', name: 'X', insertionPoint: { x: 0, y: 0 }, columnCount: 3, rowCount: 2, uid: 'U4' },
  ]);
  const ents = [...doc.items.values()].map((x) => x.e);
  near(measureEntities(doc, ents.slice(0, 2), 'length').value, 5 + 6);
  near(measureEntities(doc, ents.slice(1, 2), 'area').value, 2);
  assert.equal(measureEntities(doc, ents, 'count').value, 3 + 6);
  near(measureLayers(doc, ['e-yapildi-*'], 'length').value, 11);
  assert.equal(measureLayers(doc, ['YOK'], 'length').n, 0);
  const [u1, , u3] = ents.map((e) => e.uid);
  const mu = measureUids(doc, [u1, u3, 'KAYIP'], 'length');
  near(mu.value, 6); assert.deepEqual(mu.missing, ['KAYIP']);
  const r = remeasureLine(doc, { src: 'sel', uids: [u1], measure: 'length' }, { factor: 0.01, unit: '100 m', qtyUnit: 'm' });
  near(r.value, 0.05);
  assert.equal(remeasureLine(doc, { src: 'manual' }, {}), null);
});

test('eklenti kayıtları: komutlar, sekme, dışa aktarım, rapor kaynağı', async () => {
  const { registry } = await import('../src/ext-api.js');
  await import('../src/ext/progress.js');
  for (const c of ['HAKEDIS', 'PROGRESS', 'HAKEDISDONEM', 'HAKEDISXLSX', 'HAKEDISPDF', 'HAKEDISCSV', 'HAKEDISKESIF', 'HAKEDISOLC', 'METRAJFARKI', 'QTYDIFF']) assert.ok(registry.commands[c], c);
  assert.equal(typeof registry.actions[registry.commands.HAKEDISXLSX], 'function');
  assert.ok(registry.tabs.some((t) => t.key === 'progress'));
  assert.ok(registry.exportItems.some((x) => x.kbd === 'HAKEDISXLSX'));
  const src = registry.reportSources.progress;
  assert.ok(src);
  const st = fullState();
  const rows = src.rows({ project: { ext: { progress: JSON.parse(JSON.stringify(st)) } } });
  assert.equal(rows.length, 3);
  near(rows[0].cum, 1000);
  // itemAmount: kuruş yuvarlaması
  near(itemAmount({ price: 0.125 }, 1), 0.13);
});
