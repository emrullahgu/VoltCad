// Tekliften ödemeye: metraj → fiyat listesi (CSV / XLSX, Türkçe ve İngilizce sayı) → keşif → sözleşme → hak edişler → değişiklikler → çıktılar.
// Beklenen sayılar buradaki el hesaplarıdır; her değişiklikten sonra aynı değeri gösteren yerler karşılaştırılır.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { parseNumber, parsePriceList, detectDecimalInfo, priceListCsv } from '../src/prices.js';
import { kur, bekle, dugme, yaz } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { revisionImpact } from '../src/revimpact.js';
import '../src/ext/progress.js';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { DocxDoc } from '../src/docx.js';
import { costDocument } from '../src/costreport.js';
import { readFileSync } from 'node:fs';
import { setAttr } from '../src/devices.js';
import { cableDefEntity, ensureCableBlock } from '../src/cables.js';
import { parseVform, buildReport } from '../src/reports.js';
import '../src/ext/schemnet.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr as symAttr } from '../src/electrical.js';
import { writeXlsx, readWorkbook } from '../src/xlsx.js';
import { addList, compute, costState } from '../src/ext/boqcost.js';
import { readPriceSource, initialMapping, parseWithMapping, importParsedList, setSpecForms, makeSpec } from '../src/ext/budget.js';
import { dxfRoundtrip } from './_senaryo-denetim.js';
import { newPanel } from '../src/panel.js';
import { projectBoq } from '../src/boq.js';
import { defaultState, normalizeState, computeCost, costQuantities, costCsv, autoMatch } from '../src/boqcost.js';
import { freezeContract, mergeContract, manualItem, contractTotal, currencyClash } from '../src/progress/contract.js';
import { contractRows, quantityDiff, pricesFromContract } from '../src/progress/revdiff.js';
import { defaultProgress, normalizeProgress, computeAll, setLocked, progressCsv } from '../src/progress/model.js';
import { progressSheets } from '../src/progress/workbook.js';
import { checkFormulas } from '../src/progress/xlsxf.js';
import { measureToPoz } from '../src/progress/periods.js';

await (await import('./roundtrip/harness.js')).loadExtensions(); // DXF okuma yolunun eklentileri: sahte DOM kurulmadan önce yüklenir
// durum çubuğunu 10 sn bekleyen eklenti (annoscale) test sürecini açık tutmasın
after(() => { for (const id of ['stSel', 'stAnno']) { const e = document.createElement('i'); e.id = id; document.body.append(e); } });
const near = (a, b, tol = 0.005, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const kalem = (item, unit, qty) => ({ key: `Kablolar|${item}`, cat: 'Kablolar', item, unit, qty, byPanel: { P: qty } });
const poz = (no, unit, price, x = {}) => ({ poz: no, desc: no, unit, price, currency: 'TRY', ...x });
/** Keşif: satırlar, pozlar, {kalem: poz no} */
const kesif = (rows, items, map, x = {}) => computeCost(rows, normalizeState({ ...defaultState(), lists: [{ id: 'L', name: 'Liste', currency: 'TRY', items }], map: Object.fromEntries(Object.entries(map).map(([k, p]) => [`Kablolar|${k}`, { poz: p }])), ...x }));
const sozlesme = (...a) => freezeContract(kesif(...a), { date: '2026-01-05' }).contract;
/** Hak ediş durumu: sözleşme + dönem kümülatifleri [{kalem adı: miktar}] */
function hakedis(contract, ...cums) {
  const st = normalizeProgress(defaultProgress());
  st.contract = contract; st.template.vatPct = 20;
  st.periods = cums.map((c, i) => ({ id: `D${i + 1}`, no: i + 1, date: `2026-0${i + 2}-01`, cum: Object.fromEntries(Object.entries(c).map(([k, v]) => [contract.items.find((x) => x.item === k).id, v])) }));
  return normalizeProgress(st);
}
const olculen = (st) => new Set(st.periods.flatMap((p) => [...Object.keys(p.cum), ...p.lines.map((L) => L.itemId)]));
const yenile = (st, c) => { st.contract = mergeContract(st.contract, c, olculen(st), st.periods); return normalizeProgress(st); };
/** Formüllü Excel her dönemde kendi değerleriyle tutarlı */
function excelTutar(st) {
  const res = computeAll(st);
  st.periods.forEach((_, upTo) => { const c = checkFormulas(progressSheets(st, res, { upTo })); assert.deepEqual([c.mismatches, c.errors], [[], []]); });
  return res;
}

test('yeniden dondurma: pozun birimi m iken km olursa ölçülmüş 300 m, 300 km sayılmaz', () => {
  const st = hakedis(sozlesme([kalem('NYY', 'm', 500)], [poz('P1', 'm', 10)], { NYY: 'P1' }), { NYY: 300 });
  near(computeAll(st).icmal[0].now.work, 3000); // 300 m × 10 TL/m
  const km = sozlesme([kalem('NYY', 'm', 600)], [poz('P1', 'km', 12345.67)], { NYY: 'P1' });
  // dönemler verilmezse ölçüm çevrilemez: eski kalem ölçümüyle ve biriminde kalır
  const donemsiz = { ...st, contract: mergeContract(st.contract, km, olculen(st)) };
  near(computeAll(donemsiz).icmal[0].now.work, 3000); assert.equal(donemsiz.contract.items.length, 2);
  yenile(st, km);
  const it = st.contract.items[0], r = excelTutar(st);
  assert.equal(st.contract.items.length, 1);
  near(contractTotal(st.contract), 7407.4); // 0,6 km × 12345,67
  near(r.icmal[0].now.work, 3703.7); // 0,3 km × 12345,67
  near(measureToPoz(it, 100, 'length') * it.price, 1234.57); // çizimden 100 m
  near(contractRows(st.contract)[0].qty, 600);
  // onaylı dönem: tutar aynı kalır, miktar yeni birimdedir (300 m = 3 × 100 m)
  setLocked(st, st.periods[0], true);
  yenile(st, sozlesme([kalem('NYY', 'm', 600)], [poz('P1', '100 m', 1500)], { NYY: 'P1' }));
  const o = computeAll(st).q[0].items.get(it.id);
  near(o.cum, 3, 1e-9); near(o.amtCum, 3703.7); assert.equal(o.it.unit, '100 m'); near(o.it.price, 1234.567, 1e-6); near(contractTotal(st.contract), 9000); // 6 × 1500
});

test('yeniden dondurma: çevrilemeyen birimde (m → adet) ölçüm yeni birime geçmez', () => {
  const st = hakedis(sozlesme([kalem('NYY', 'm', 500)], [poz('P1', 'm', 10)], { NYY: 'P1' }), { NYY: 300 });
  const eski = st.contract.items[0].id;
  yenile(st, sozlesme([kalem('NYY', 'm', 500)], [poz('P1', 'adet', 900)], { NYY: 'P1' }));
  near(excelTutar(st).icmal[0].now.work, 3000); // ölçülen iş eski birim ve fiyatıyla kalır
  const [yeni, kalan] = st.contract.items;
  assert.notEqual(yeni.id, eski); assert.equal(kalan.id, eski); assert.deepEqual([kalan.unit, kalan.qty, kalan.price], ['m', 0, 10]);
  assert.deepEqual(contractRows(st.contract).map((r) => r.qty), [500]); // metraj farkında kalem bir kez, sıfırlanmadan
});

test('yeniden dondurma: aynı pozlu yeni satır, duran kalemin ölçümünü almaz; elle kalem aynı pozda da korunur', () => {
  const P = [poz('P1', 'm', 10)];
  const st = hakedis(sozlesme([kalem('NYY 5x10', 'm', 100)], P, { 'NYY 5x10': 'P1' }), { 'NYY 5x10': 60 });
  const id = st.contract.items[0].id;
  st.contract.items.push(manualItem({ poz: 'P1', desc: 'Şantiye geçici hattı', unit: 'm', qty: 40, price: 11 }));
  yenile(st, sozlesme([kalem('NYY 4x10', 'm', 20), kalem('NYY 5x10', 'm', 100)], P, { 'NYY 4x10': 'P1', 'NYY 5x10': 'P1' }));
  assert.equal(st.contract.items.find((x) => x.item === 'NYY 5x10').id, id);
  assert.notEqual(st.contract.items.find((x) => x.item === 'NYY 4x10').id, id);
  near(contractTotal(st.contract), 200 + 1000 + 440);
  // kalem adı değişti, pozu aynı: ölçüm yeni ada geçer (eski davranış)
  yenile(st, sozlesme([kalem('NYY 5x10 RE', 'm', 90)], P, { 'NYY 5x10 RE': 'P1' }));
  assert.equal(st.contract.items.find((x) => x.item === 'NYY 5x10 RE').id, id);
});

test('ölçülmüş kalemin pozu listeden silinirse metraj farkı onu 0’dan yeni eklenmiş saymaz', () => {
  const rows = [kalem('NYY', 'm', 500), kalem('NYM', 'm', 100)], m = { NYY: 'P1', NYM: 'P2' };
  const st = hakedis(sozlesme(rows, [poz('P1', 'm', 10), poz('P2', 'm', 2)], m), { NYY: 300 });
  yenile(st, sozlesme(rows, [poz('P2', 'm', 2)], m)); // P1 yeni listede yok
  near(excelTutar(st).icmal[0].now.work, 3000);
  const d = quantityDiff(contractRows(st.contract), rows, { prices: pricesFromContract(st.contract), keepSame: true });
  assert.deepEqual(d.rows.map((r) => r.status), ['same', 'same']); near(d.totals.d, 0); near(d.totals.old, 5200);
  const once = st.contract.items.find((x) => x.item === 'NYY').note;
  yenile(st, sozlesme(rows, [poz('P2', 'm', 2)], m)); assert.equal(st.contract.items.find((x) => x.item === 'NYY').note, once, 'not yinelenmez');
});

test('fiyat listesi: "0.125" ve "1.2345" ondalık virgüllü sütunda da binlik sayılmaz (Türkçe ve İngilizce yazım)', () => {
  assert.deepEqual(['1.2345', '0.125', '1234.567', '-0.125', '1.234', '12.500'].map((x) => parseNumber(x, ',')), [1.2345, 0.125, 1234.567, -0.125, 1234, 12500]);
  assert.deepEqual(['1,2345', '0,125', '1234,567', '1,234'].map((x) => parseNumber(x, '.')), [1.2345, 0.125, 1234.567, 1234]);
  assert.deepEqual(['1.234.567,8', '1234.567,89', '12,345.67'].map((x) => parseNumber(x)), [1234567.8, 1234567.89, 12345.67]);
  assert.equal(parseNumber('1.23456,7'), null); // bozuk gruplama: okunamadı uyarısı
  assert.deepEqual(detectDecimalInfo(['0.125', '0.375'], ','), { dec: '.', basis: 'strong', ambiguous: 0 });
  const csv = (s) => parsePriceList(`Poz No;Tanım;Birim;Birim Fiyat\n${s.map((x, i) => `P${i};K${i};m;${x}`).join('\n')}\n`);
  assert.deepEqual(csv(['12,50', '7,25', '0.125', '1.2345', '1.250']).list.items.map((x) => x.price), [12.5, 7.25, 0.125, 1.2345, 1250]);
  // iki yazım karışıksa "1.250" çoğunluğa göre okunur ama uyarısız geçmez
  assert.ok(csv(['12.50', '7.25', '3,5', '1.250']).warnings.some((w) => /1 fiyat hücresi "1.250"/.test(w)));
  assert.deepEqual(csv(['0.125', '0.375']).list.items.map((x) => x.price), [0.125, 0.375]);
  // aynı liste CSV'ye yazılıp okununca fiyat değişmez
  const L = csv(['0,125', '1.250,50', '3']).list;
  assert.deepEqual(parsePriceList(priceListCsv(L)).list.items.map((x) => x.price), [0.125, 1250.5, 3]);
});

test('km pozunda metre yutulmaz: sözleşme bedeli = keşif ara toplamı, ölçülen 12,5 m = 0,0125 km', () => {
  const cost = kesif([kalem('NYY', 'm', 12.5)], [poz('P1', 'km', 12345)], { NYY: 'P1' });
  near(cost.subtotal, 154.31); // 0,0125 × 12345
  const c = freezeContract(cost).contract; near(contractTotal(c), 154.31);
  near(contractRows(c)[0].qty, 12.5);
  const st = hakedis(c, { NYY: 0.0125 }), r = excelTutar(st);
  near(r.icmal[0].now.work, 154.31); assert.ok(!r.icmal[0].warnings.some((w) => /aşıldı/.test(w)));
  assert.match(progressCsv(st, r, 0), /;"0,0125";/); // CSV'de miktar tutarla uyuşur
  const x = progressSheets(st, r)[0].rows.flat().find((v) => v?.v === 0.0125); assert.ok(x);
});

test('şablondan silinen kesinti: önceki dönemlerde kesilen tutar icmalde kalır, satırlar toplamı tutar', () => {
  const st = hakedis(sozlesme([kalem('NYY', 'm', 100)], [poz('P1', 'm', 10)], { NYY: 'P1' }), { NYY: 50 }, { NYY: 80 });
  st.template.deductions = [{ id: 'K1', label: 'Teminat', kind: 'pct', base: 'work', rate: 10 }, { id: 'K2', label: 'Avans', kind: 'pct', base: 'work', rate: 5 }];
  normalizeProgress(st); setLocked(st, st.periods[0], true); // 500 TL: 50 + 25 kesildi
  st.template.deductions.shift(); normalizeProgress(st);
  const I = excelTutar(st).icmal[1];
  assert.deepEqual(I.ded.map((d) => [d.label, d.prev, d.now, d.cum]), [['Avans', 25, 15, 40], ['Teminat', 50, 0, 50]]);
  near(I.ded.reduce((s, d) => s + d.cum, 0), I.cum.dedTotal); near(I.now.pay, 300 * 1.2 - 15);
});

test('onaydan sonra birim fiyat değişirse önceki işin farkı uyarısız sonraki hak edişe girmez', () => {
  const st = hakedis(sozlesme([kalem('NYY', 'm', 100)], [poz('P1', 'm', 10)], { NYY: 'P1' }), { NYY: 50 }, { NYY: 80 });
  setLocked(st, st.periods[0], true);
  assert.ok(!computeAll(st).icmal[1].warnings.some((w) => /birim fiyat/.test(w)));
  yenile(st, sozlesme([kalem('NYY', 'm', 100)], [poz('P1', 'm', 12)], { NYY: 'P1' }));
  const r = excelTutar(st);
  near(r.icmal[0].now.work, 500); near(r.icmal[1].now.work, 80 * 12 - 500); // 30 × 12 + 50 × 2
  assert.ok(r.icmal[1].warnings.some((w) => /P1.*birim fiyat.*50.*100,00/.test(w)), r.icmal[1].warnings.join('|'));
  assert.ok(!r.icmal[0].warnings.some((w) => /birim fiyat/.test(w)));
});

test('para birimi değişince onaylı TRY hak edişin üstüne EUR sözleşme kurulmaz', () => {
  const rows = [kalem('NYY', 'm', 100)], P = [poz('P1', 'm', 10)], m = { NYY: 'P1' };
  const st = hakedis(sozlesme(rows, P, m), { NYY: 50 });
  const eur = sozlesme(rows, P, m, { currency: 'EUR', rates: { TRY: 0.02 } });
  assert.equal(eur.currency, 'EUR'); near(eur.items[0].price, 0.2);
  const clash = () => currencyClash(st.contract, eur, st.periods, olculen(st));
  assert.equal(clash(), false); // yalnız taslak ölçüm: tümüyle yeni para biriminde hesaplanır
  st.contract.items.push(manualItem({ poz: 'EK', desc: 'Ek iş', qty: 1, price: 100 })); assert.equal(clash(), true); // 100 TRY, 100 EUR olurdu
  st.contract.items.pop(); setLocked(st, st.periods[0], true); assert.equal(clash(), true);
  assert.equal(currencyClash(st.contract, sozlesme(rows, P, m), st.periods, olculen(st)), false);
});

test('sözleşme bedeli teklif ara toplamına eşittir; miktarın tamamı yapılınca "aşıldı" denmez', () => {
  const cost = kesif([kalem('NYM', 'm', 41.75)], [poz('P1', 'm', 1250.5, { waste: 5 })], { NYM: 'P1' });
  near(cost.subtotal, 54818.79, 1e-9); // 41,75 × 1,05 × 1250,50
  const c = freezeContract(cost).contract; near(contractTotal(c), 54818.79, 1e-9);
  const st = hakedis(c, { NYM: 43.8375 }), son = () => excelTutar(st).icmal[0];
  near(son().now.work, 54818.79, 1e-9);
  assert.ok(!son().warnings.some((w) => /aşıldı/.test(w)));
  st.periods[0].cum[c.items[0].id] = 43.838; assert.ok(!son().warnings.some((w) => /aşıldı/.test(w))); // 3 ondalıkla yazılmış aynı miktar
  st.periods[0].cum[c.items[0].id] = 43.9; assert.ok(son().warnings.some((w) => /aşıldı/.test(w)));
});

test('METRAJ ile MALIYET aynı kablo boyunu yazar (12,35 + 9,40 + 20 = 41,75 m)', () => {
  const pn = { ...newPanel(), name: 'P', feeder: {}, circuits: [12.35, 9.4, 20].map((L, i) => ({ no: String(i + 1), kind: 'priz', phase: 'L1', P: 1, cos: 0.9, L, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16 })) };
  const q = (rows) => rows.find((r) => r.unit === 'm').qty;
  assert.equal(q(costQuantities([pn]).rows), 41.75); assert.equal(q(projectBoq([pn]).rows), 41.75);
});

test('metraj farkı: km birimli kalemde metre yutulmaz (12,5 m → 13,4 m; %7,2)', () => {
  const a = [kalem('Hat', 'km', 0.0125)], b = [kalem('Hat', 'km', 0.0134)];
  const d = quantityDiff(a, b, { prices: new Map([['Kablolar|Hat', { price: 12000, unit: 'km' }]]) });
  assert.deepEqual([d.rows[0].qOld, d.rows[0].qNew, d.rows[0].dQty], [0.0125, 0.0134, 0.0009]); near(d.totals.d, 10.8); near(d.rows[0].pct, 7.2, 1e-9);
  const c = sozlesme(a, [poz('P1', 'km', 12000)], { Hat: 'P1' });
  assert.equal(contractRows(c)[0].qty, 0.0125);
  assert.equal(contractRows(freezeContract(kesif(a, [], {})).contract)[0].qty, 0.0125); // fiyatsız kalemin tabanı
});

test('revizyon karşılaştırması: eski revizyonun ek kalemleri eski dosyadan okunur (ek iş 1 → 3 adet)', async () => {
  const pn = { ...newPanel(), name: 'P', feeder: {}, circuits: [{ no: '1', kind: 'priz', phase: 'L1', P: 1, cos: 0.9, L: 10, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16 }] };
  const ek = (item, qty) => ({ id: item, cat: 'Ek kalemler', item, unit: 'adet', qty, panel: '' });
  const proje = (extra) => ({ list: [structuredClone(pn)], cur: 0, source: null, ext: { boqcost: normalizeState({ ...defaultState(), extra, lists: [{ id: 'L', name: 'L', currency: 'TRY', items: [poz('E1', 'adet', 500)] }], map: { 'Ek kalemler|Devreye alma': { poz: 'E1' } } }) } });
  const eski = new CadDocument(), yeni = new CadDocument(), project = proje([ek('Devreye alma', 3)]), H = kur({ project, doc: yeni });
  const kod = encodeVcad(eski.toNative({ panels: proje([ek('Devreye alma', 1), ek('Nakliye', 2)]) })).data, bytes = typeof kod === 'string' ? new TextEncoder().encode(kod) : kod;
  // METRAJFARKI: .vcad ↔ güncel (gerçek pencere)
  globalThis.window.desktop = { openFile: async () => ({ name: 'eski.vcad', data: bytes }) };
  try {
    registry.actions.qtydiff(); const el = H.h('div'); document.body.append(el); registry.tabs.find((x) => x.key === 'progress').render(el);
    dugme(el, /^.vcad ↔ güncel$/).click(); await bekle(); await new Promise((r) => setTimeout(r, 30)); assert.deepEqual(H.toasts.filter((x) => x[1]), []);
  } finally { delete globalThis.window.desktop; }
  const D = project.ext.progress.lastDiff.d;
  assert.deepEqual(D.rows.filter((r) => r.status !== 'same').map((r) => [r.item, r.qOld, r.qNew, r.dAmt ?? null]), [['Devreye alma', 1, 3, 1000], ['Nakliye', 2, 0, null]]);
  // REVETKI aynı farkı verir
  const taraf = (doc, p) => ({ doc, project: p, extra: p.ext.boqcost.extra });
  const imp = revisionImpact({ old: taraf(eski, proje([ek('Devreye alma', 1), ek('Nakliye', 2)])), new: taraf(yeni, project), cost: project.ext.boqcost });
  assert.deepEqual(imp.boq.rows.map((r) => [r.item, r.qOld, r.qNew]), [['Devreye alma', 1, 3], ['Nakliye', 2, 0]]); near(imp.boq.totals.d, 1000);
});

/** Word belgesinin düz metni */
const wordMetni = async (cost, st) => strFromU8(unzipSync(await costDocument(cost, st, { Doc: DocxDoc }))['word/document.xml']).replace(/<\/w:p>/g, '|').replace(/<[^>]+>/g, '');

test('poz kendi listesinden silinince aynı numaralı başka listenin fiyatı işaretsiz kullanılmaz; teklif belgesinde de görünür', async () => {
  const st = normalizeState({ ...defaultState(), map: { 'Kablolar|NYY 5x10': { poz: '1', list: 'A' } }, lists: [
    { id: 'A', name: 'Tedarikçi A', currency: 'TRY', items: [poz('1', 'm', 80)] }, { id: 'B', name: 'Tedarikçi B', currency: 'TRY', items: [poz('1', 'm', 900, { desc: 'Bara kanalı' }), poz('7', 'm', 85, { desc: 'NYY 5x10' })] }] });
  const rows = [kalem('NYY 5x10', 'm', 10)], hesap = () => computeCost(rows, st);
  assert.deepEqual([hesap().subtotal, hesap().lines[0].warnings], [800, []]);
  st.lists[0].items = [poz('2', 'm', 81, { desc: 'NYM 3x2,5' })];
  let c = hesap(); assert.equal(c.lines[0].listName, 'Tedarikçi B');
  assert.match(c.lines[0].warnings.join(), /"1" pozu seçilen listede yok.*Tedarikçi B/);
  assert.match(costCsv(c), /seçilen listede yok/);
  assert.match(await wordMetni(c, st), /Denetlenecek kalemler \(1\).*NYY 5x10.*seçilen listede yok/);
  // otomatik eşleme yeniden önerilir, elle eşleme uyarıyla kalır
  assert.equal(autoMatch(rows, st.lists, st.map).map[rows[0].key].poz, '1');
  st.map[rows[0].key].auto = true; st.map = autoMatch(rows, st.lists, st.map).map; c = hesap();
  assert.deepEqual([c.lines[0].poz, c.subtotal, c.lines[0].warnings], ['7', 850, []]);
  // birimi uymayan (1:1 alınan) kalem de belgede uyarısıyla yazılır
  st.lists[1].items[1].unit = 'adet';
  assert.match(await wordMetni(hesap(), st), /Denetlenecek kalemler \(1\).*Birim uyumsuz/);
});

test('fiyat listesi başlığı: "Fiyat Birimi" sütunu "Birim Fiyat"ın yerini almaz', () => {
  const r = parsePriceList('Poz No;Tanım;Birim;Fiyat Birimi;Birim Fiyat;Para Birimi\nA;x;m;TL;12,5;TL\n');
  assert.deepEqual([r.list.items[0].price, r.list.items[0].unit, r.warnings], [12.5, 'm', []]);
});

test('kablo listesi: boyu girilmemiş kablo toplamda sessizce 0 sayılmaz', () => {
  const doc = new CadDocument();
  [['-W1', 12.5], ['-W2', 30.2], ['-W3', '']].forEach(([dt, length], i) => { ensureCableBlock(doc); doc.addEntities('k', [cableDefEntity(i * 100, 0, { dt, type: 'NYY-J 5x2,5', length }, 10, setAttr)]); });
  const form = parseVform(readFileSync(new URL('../forms/kablo-listesi.vform', import.meta.url), 'utf8')).form;
  const son = (d) => { const r = buildReport(form, { doc: d }, { sources: registry.reportSources }); return [r.rows.length, r.items.at(-1).raw]; };
  let [n, raw] = son(doc); assert.equal(n, 3); assert.equal(raw.at(-1), 42.7);
  assert.ok(raw.some((x) => /Toplam \(3\).*1 satırda değer yok/.test(x)), raw.join('|'));
  doc.deleteIds('sil', [doc.order.at(-1)]); [n, raw] = son(doc); assert.ok(raw.some((x) => x === 'Toplam (2)'), raw.join('|'));
});

// ---------------- baştan sona: gerçek pencereler, komutlar ve dosyalar ----------------
const BEKLE = (ms) => new Promise((r) => setTimeout(r, ms));
const devre = (no, phase, P, L) => ({ no, desc: `Devre ${no}`, kind: 'priz', phase, P, cos: 0.9, L, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A' });

test('tekliften ödemeye: CSV + XLSX fiyat, kur, KDV, iki hak ediş, değişiklikler, bütün çıktılar, .vcad ve DXF', async () => {
  const doc = new CadDocument(); doc.units = 5; // cm
  for (const l of ['E-PRIZ', 'E-TAVA']) doc.addLayer(l, '#ff0000');
  const project = { cur: 0, source: null, ext: {}, list: [
    { ...newPanel(), name: 'ADP', circuits: [devre('1', 'L1', 1, 12.35), devre('2', 'L2', 1, 20)], feeder: { cable: 'NYY 4x50+25', S: 50, L: 15, mat: 'Cu' } },
    { ...newPanel(), name: 'TP', parent: 'ADP', circuits: [devre('1', 'L1', 1, 9.4)], feeder: { cable: 'NYY 5x10', S: 10, L: 30, mat: 'Cu' } }] };
  const H = kur({ project, doc }); H.app.fileName = 'okul.vcad';
  ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI'); ensureAttdefs(doc, 'VC_PRIZ_TOPRAKLI');
  const prizler = Array.from({ length: 7 }, (_, i) => { const e = { type: 'INSERT', layer: 'E-PRIZ', colorIndex: 256, name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: i * 100, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 }; symAttr(doc, e, 'PANO', i < 4 ? 'TP' : 'ADP'); return e; });
  doc.addEntities('çizim', [...prizler, { type: 'LINE', layer: 'E-TAVA', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1250, y: 0, z: 0 } }]);
  // fiyatlar: Türkçe CSV + İngilizce sayılı XLSX
  addList('Poz No;Tanım;Birim;Birim Fiyat;Para Birimi;Fire %;İşçilik %;Eşleşme\n35.1;"NYM 3x2,5";m;"1.250,50";TL;5;30;"NYM 3x2,5"\n35.2;NYY 5x10;km;45.000,00;TL;3;;NYY 5x10\n35.3;NYY 4x50+25;100 m;1.500;EUR;;;NYY 4x50+25\n35.4;MCB;adet;0,125;USD;;;MCB\n', 'Tedarikçi A', 'a.csv');
  const kitap = writeXlsx([{ name: 'Prices', rows: [['Supplier B'], [], ['Item code', 'Description', 'Unit', 'Unit price', 'Currency', 'Waste %', 'Match'], ['B1', 'Socket', 'pcs', '1,234.50', 'USD', '', 'Topraklı priz'], ['B2', 'Tray', 'm', 60.5, 'TRY', 5, '/kanal|tava/'], ['B3', 'Panel', 'ea', 2000, 'TRY', '', 'Dağıtım panosu'], ['B4', 'RCD', 'ea', '300', 'TRY', '', 'KAK'], ['B5', 'Main switch', 'ea', '1,500', 'TRY', '', 'ana şalteri']] }]);
  const S0 = (await readPriceSource('b.xlsx', kitap)).sheets[0], cfg = initialMapping(S0), r = parseWithMapping(S0, cfg, { name: 'Supplier B', currency: 'TRY' });
  assert.deepEqual(r.errors, []); importParsedList(r.list, { sig: cfg.sig, cfg });
  // kur girilmeden dövizli kalem toplama katılmaz
  assert.deepEqual(Object.keys(compute().cost.unconverted).sort(), ['EUR', 'USD']);
  Object.assign(costState().rates, { USD: 34.5, EUR: 37 });
  const EL = { // el hesabı
    'NYM 3x2,5': 54818.79, // 41,75 × 1,05 × 1250,50
    'NYY 4x50+25': 8325, 'NYY 5x10': 1390.5, // 0,15 × 1500 × 37 · 0,03 × 1,03 × 45000
    MCB: 17.25, KAK: 900, ana: 3000, Pano: 4000, // (3 + 1) × 0,125 × 34,5 (12,94 + 4,31) · 3 × 300 · 2 × 1500 · 2 × 2000
    priz: 298131.75, tava: 794.06 }; // 7 × 1234,5 × 34,5 · 12,5 × 1,05 × 60,5
  const ara = 371377.35; near(Object.values(EL).reduce((s, v) => s + v, 0), ara, 1e-6);
  let c = compute().cost;
  near(c.subtotal, ara, 1e-9); near(c.vat, 74275.47, 1e-9); near(c.total, 445652.82, 1e-9); assert.equal(c.counts.unmapped, 0);
  near(c.byPanel.reduce((s, p) => s + p.amount, 0), ara, 1e-6);
  // METRAJ = MALIYET (kanal METRAJ'da yoktur)
  const adet = (L) => L.map((x) => [x.item, x.qty]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  assert.deepEqual(adet(projectBoq(project.list, doc).rows), adet(compute().q.rows.filter((x) => x.cat !== 'Kanal / boru')));

  // sözleşme ve 1. hak ediş (komutlarla)
  registry.actions.progresscontract(); await bekle(); registry.actions.progressperiod(); await bekle();
  const st = () => normalizeProgress(project.ext.progress), it = (p) => st().contract.items.find((x) => x.poz === p), hesap = () => computeAll(st());
  near(hesap().total, ara, 1e-9); assert.equal(st().template.vatPct, 20);
  Object.assign(st().periods[0].cum, { [it('35.1').id]: 30, [it('B1').id]: 7 });
  setLocked(st(), st().periods[0], true);
  const D1 = 30 * 1250.5 + 298131.75, onayli = () => { const n = hesap().icmal[0].now; near(n.work, D1, 1e-9); near(n.pay, D1 * 1.2); };
  onayli();
  // değişiklik emri: iki priz silinir, kablo 10 m uzar, NYM fiyatı ve birimi değişir, pano pozu listeden kalkar
  const sil = doc.order.filter((id) => doc.items.get(id).e.type === 'INSERT').slice(0, 2); doc.deleteIds('Sil', sil);
  assert.equal(compute().q.rows.find((x) => x.item === 'Topraklı priz').qty, 5);
  doc.undo(); assert.equal(compute().q.rows.find((x) => x.item === 'Topraklı priz').qty, 7); doc.redo();
  project.list[0].circuits[1].L += 10;
  addList('Poz No;Tanım;Birim;Birim Fiyat;Para Birimi;Fire %;İşçilik %;Eşleşme\n35.1;"NYM 3x2,5";100 m;"130.000,00";TL;5;30;"NYM 3x2,5"\n35.2;NYY 5x10;km;45.000,00;TL;3;;NYY 5x10\n35.3;NYY 4x50+25;100 m;1.500;EUR;;;NYY 4x50+25\n35.4;MCB;adet;0,125;USD;;;MCB\n', 'Tedarikçi A', 'a2.csv');
  costState().lists[1].items = costState().lists[1].items.filter((x) => x.poz !== 'B3');
  near(hesap().total, ara, 1e-9); onayli(); // sözleşme fiyat listesinden bağımsız
  registry.actions.progresscontract(); await bekle(); onayli();
  const nym = 51.75 * 1.05 * 1300, yeni = Math.round((nym + 5 * 1234.5 * 34.5 + ara - EL['NYM 3x2,5'] - EL.priz - EL.Pano) * 100) / 100;
  near(compute().cost.subtotal, yeni); near(hesap().total, yeni); // pano fiyatsız: sözleşmeden düştü
  assert.ok(H.toasts.some(([m]) => /1 kalem fiyatsız/.test(m)));
  assert.deepEqual([it('35.1').unit, it('35.1').price], ['100 m', 130000]); near(st().periods[0].cum[it('35.1').id], 0.3, 1e-9); // ölçülen 30 m yeni birime çevrilir
  // 2. hak ediş: NYM 40 m; ödenmiş 7 prizin 5'i kaldı
  registry.actions.progressperiod(); await bekle();
  Object.assign(st().periods[1].cum, { [it('35.1').id]: 0.4, [it('B1').id]: 5 });
  const D2 = 40 * 1300 - 30 * 1250.5 - 2 * 1234.5 * 34.5; let I = hesap().icmal[1];
  near(I.now.work, D2); near(I.cum.work, D1 + D2); near(I.cum.pay, (D1 + D2) * 1.2);
  for (const re of [/B1.*negatif \(-2\)/, /35\.1.*onaydan sonra değişti/, /Ödenecek tutar negatif/]) assert.ok(I.warnings.some((w) => re.test(w)), String(re));
  excelTutar(st());
  // para birimi EUR yapılırsa sözleşme değişmez
  const once = JSON.stringify(st().contract); costState().currency = 'EUR'; costState().rates.TRY = 1 / 37;
  registry.actions.progresscontract(); await bekle(); assert.equal(JSON.stringify(st().contract), once); assert.ok(H.toasts.at(-1)[1] && /TRY.*EUR/.test(H.toasts.at(-1)[0]));
  costState().currency = 'TRY';

  // çıktılar: aynı sayılar
  st().cur = st().periods[1].id; H.files.length = 0; H.toasts.length = 0;
  for (const k of ['progressxlsx', 'progresspdf', 'progressword', 'progresscsv', 'costxlsx', 'costpdf', 'costword', 'costexport']) { const n = H.files.length; registry.actions[k](H.editor); for (let i = 0; i < 200 && H.files.length === n; i++) await BEKLE(10); }
  assert.deepEqual(H.toasts.filter((x) => x[1]), []); assert.equal(H.files.length, 8);
  const dosya = async (re) => { const d = H.files.find(([n]) => re.test(n))[1]; return typeof d === 'string' ? d : new Uint8Array(await d.arrayBuffer()); };
  const tl = (v) => v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), sayi = (v) => String(Math.round(v * 100) / 100).replace('.', ',');
  const word = async (re) => strFromU8(unzipSync(await dosya(re))['word/document.xml']).replace(/<\/w:p>/g, '|').replace(/<[^>]+>/g, '');
  const hw = await word(/hakedis_2\.docx/), hc = await dosya(/hakedis_2\.csv/), mw = await word(/maliyet\.docx/), mc = await dosya(/maliyet\.csv/);
  for (const v of [I.now.work, I.cum.work, I.now.pay, I.cum.pay]) { assert.ok(hw.includes(tl(v)), `Word ${tl(v)}`); assert.ok(hc.includes(`"${sayi(v)}"`), `CSV ${sayi(v)}`); }
  c = compute().cost;
  for (const v of [c.subtotal, c.vat, c.total]) { assert.ok(mw.includes(tl(v)), `Word ${tl(v)}`); assert.ok(mc.includes(sayi(v)), `CSV ${sayi(v)}`); }
  assert.match(mw, /Toplama girmeyen kalemler \(1\).*Dağıtım panosu/);
  const hucre = (u8) => readWorkbook(u8).sheets.flatMap((s) => s.rows.flat()).filter((v) => typeof v === 'number');
  const hx = hucre(await dosya(/hakedis_2\.xlsx/)), mx = hucre(await dosya(/maliyet\.xlsx/));
  for (const v of [I.now.work, I.cum.work, I.now.pay]) assert.ok(hx.some((x) => Math.abs(x - v) < 0.005));
  for (const v of [c.subtotal, c.total]) assert.ok(mx.some((x) => Math.abs(x - v) < 0.005));
  for (const re of [/hakedis_2\.pdf/, /maliyet\.pdf/]) assert.equal(Buffer.from((await dosya(re)).slice(0, 5)).toString(), '%PDF-');
  // şartname aynı kalem ve miktarları yazar; fiyatsız kalan pano "poz listede yok"
  setSpecForms({ a: readFileSync(new URL('../forms/sartname/teknik-sartname.vform', import.meta.url), 'utf8') });
  const spec = makeSpec(); assert.deepEqual(adet(spec.items), adet(c.lines)); assert.equal(spec.items.find((x) => x.item === 'Dağıtım panosu').status, 'missing');

  // .vcad ve DXF
  const kod = encodeVcad(doc.toNative({ panels: project })).data, { obj } = decodeVcad(kod), d2 = new CadDocument(); d2.loadNative(obj, 'okul.vcad');
  assert.deepEqual(computeAll(normalizeProgress(obj.panels.ext.progress)).icmal.map((x) => [x.now, x.cum]), hesap().icmal.map((x) => [x.now, x.cum]));
  const o = (d, P) => { const s = normalizeState(P.ext.boqcost); return computeCost(costQuantities(P.list, d, null, s).rows, s); };
  near(o(d2, obj.panels).total, c.total, 1e-9);
  near(o(await dxfRoundtrip(doc), project).total, c.total, 1e-9);
});
