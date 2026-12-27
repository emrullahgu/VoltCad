// Metraj, maliyet ve hak ediş bulguları: her test düzeltmeden önce başarısızdı. Beklenen tutarlar elle hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, dugme, alan, bekle } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { defaultState, costQuantities, computeCost, costCsv, resolvePrice, matchRule } from '../src/boqcost.js';
import { parsePriceList, priceListCsv } from '../src/prices.js';
import { projectBoq } from '../src/boq.js';
import { newPanel } from '../src/panel.js';
import { applyDevice } from '../src/catalog.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { addList, compute } from '../src/ext/boqcost.js';
import { importParsedList } from '../src/ext/budget.js';
import '../src/ext/progress.js';
import { defaultProgress, normalizeProgress } from '../src/progress/model.js';
import { mergeContract, freezeContract, contractTotal } from '../src/progress/contract.js';
import { quantityDiff, pricesFromCost, diffTableRows } from '../src/progress/revdiff.js';
import { progressSheets } from '../src/progress/workbook.js';
import { computeAll } from '../src/progress/model.js';
import { buildSpec, catalogLinks, itemHint, guessCatalog } from '../src/spec/sartname.js';

const ek = (item, qty, unit = 'm') => ({ id: item, cat: 'Ek kalemler', item, unit, qty, panel: '' });
const liste = (id, currency, ...items) => ({ id, name: id, currency, items: items.map((x) => ({ desc: x.poz, unit: 'm', currency, waste: null, labor: null, cat: '', match: '', note: '', ...x })) });
function ortam(cost) {
  const project = { list: [], cur: 0, source: null, ext: { boqcost: { ...defaultState(), vatOn: false, ...cost } } }, H = kur({ project });
  const sekme = (key) => { const el = H.h('div'); document.body.append(el); const ciz = () => registry.tabs.find((x) => x.key === key).render(el); ciz(); return { el, ciz }; };
  return { H, project, st: project.ext.boqcost, sekme, ilet: () => H.toasts.map(([m]) => m).join('\n') };
}
const dondur = async () => { registry.actions.progresscontract(); await bekle(); };

// ---------------------------------------------------------------- hak ediş
test('sözleşme eksik metrajdan dondurulursa metraj uyarısı iletide yazılır', async () => {
  const cost = { extra: [ek('Kablo', 10)], lists: [liste('L1', 'TRY', { poz: 'P1', price: 5 })], map: { 'Ek kalemler|Kablo': { poz: 'P1', list: 'L1' } } };
  let o = ortam({ ...cost, linear: true, linearRules: [{ pattern: '[', label: 'Boru' }] }); await dondur(); assert.match(o.ilet(), /düzenli ifade: "\["[^]*Keşif eksik/);
  o = ortam(cost); await dondur(); assert.match(o.ilet(), /donduruldu/); assert.doesNotMatch(o.ilet(), /Keşif eksik/);
});

test('keşfi yeniden dondurma: kur silinmişse dolu sözleşme boş sözleşmeyle değişmez', async () => {
  const o = ortam({ extra: [ek('Kablo', 10)], lists: [liste('L1', 'USD', { poz: 'P1', price: 5 })], map: { 'Ek kalemler|Kablo': { poz: 'P1', list: 'L1' } }, rates: { USD: 30 } });
  await dondur();
  const C = () => normalizeProgress(o.project.ext.progress).contract;
  assert.equal(contractTotal(C()), 1500); // 10 m × 5 USD × 30
  o.st.rates.USD = ''; o.H.sorular.length = 0;
  await dondur();
  assert.equal(contractTotal(C()), 1500); assert.equal(C().items.length, 1);
  assert.equal(o.H.sorular.length, 0, 'sorulacak bir şey yok');
  assert.ok(o.H.toasts.some(([m, e]) => e && /kur/.test(m)), o.ilet());
});
test('keşfi yeniden dondurma: sözleşmeden düşecek fiyatsız kalem onaydan önce adıyla yazılır', async () => {
  const o = ortam({ extra: [ek('Kablo', 10), ek('Boru', 4)], lists: [liste('L1', 'USD', { poz: 'P1', price: 5 }), liste('L2', 'TRY', { poz: 'P2', price: 7 })],
    map: { 'Ek kalemler|Kablo': { poz: 'P1', list: 'L1' }, 'Ek kalemler|Boru': { poz: 'P2', list: 'L2' } }, rates: { USD: 30 } });
  await dondur(); o.st.rates.USD = ''; o.H.onay = false;
  await dondur();
  assert.equal(o.H.sorular.length, 1); assert.match(o.H.sorular[0], /Kablo/); assert.doesNotMatch(o.H.sorular[0], /Boru/);
  assert.equal(o.project.ext.progress.contract.items.length, 2);
});
test('sözleşme ↔ güncel: başka para birimindeki yeni kalem çevrilip toplanır (1 000 TRY + 100 EUR × 40 = 5 000 TRY)', async () => {
  const o = ortam({ extra: [ek('Kablo', 100)], lists: [liste('L1', 'TRY', { poz: 'P1', price: 10 }), liste('L2', 'EUR', { poz: 'P2', price: 1 })], map: { 'Ek kalemler|Kablo': { poz: 'P1', list: 'L1' } } });
  await dondur();
  o.st.extra.push(ek('Yeni', 100)); o.st.map['Ek kalemler|Yeni'] = { poz: 'P2', list: 'L2' };
  o.st.currency = 'EUR'; o.st.rates = { TRY: 0.025 }; // 1 TRY = 0,025 EUR → 1 EUR = 40 TRY
  const fark = async () => { const s = o.sekme('progress'); dugme(s.el, /^Metraj farkı$/).click(); dugme(s.el, /Sözleşme ↔ güncel/).click(); await bekle(); return o.project.ext.progress.lastDiff.d; };
  const d = await fark();
  assert.deepEqual([d.totals.old, d.totals.new, d.totals.pct, d.currency], [1000, 5000, 400, 'TRY']);
  // kur yoksa toplanmaz; fiyatsız sayılır ve söylenir
  o.st.rates = {}; o.H.toasts.length = 0;
  const y = await fark();
  assert.deepEqual([y.totals.old, y.totals.new, y.counts.unpriced], [1000, 1000, 1]);
  assert.match(o.ilet(), /EUR → TRY/);
});
test('sözleşmesiz metraj farkı keşif para biriminde yazılır (EUR tutara TRY denmez)', () => {
  const rows = (q) => [{ key: 'Ek kalemler|Kablo', cat: 'Ek kalemler', item: 'Kablo', unit: 'm', qty: q, byPanel: {} }];
  const cost = computeCost(rows(10), { ...defaultState(), currency: 'EUR', lists: [liste('L', 'EUR', { poz: 'P1', price: 3 })], map: { 'Ek kalemler|Kablo': { poz: 'P1' } } });
  const d = { ...quantityDiff(rows(5), rows(10), { prices: pricesFromCost(cost), keepSame: true }), currency: 'EUR' };
  const st = normalizeProgress(defaultProgress()), sh = progressSheets(st, computeAll(st), { diff: { d, label: '' } });
  const metin = JSON.stringify(sh.find((s) => s.name === 'Metraj farkı').rows);
  assert.match(metin, /\(EUR\)/); assert.doesNotMatch(metin, /\(TRY\)/);
  assert.ok(diffTableRows(d, { currency: 'TRY' })[0].some((x) => /EUR/.test(x)));
});
test('yeniden dondurma: poz numarası olmayan listenin satır numarası (#2) başka malzemeyi eski ölçüme bağlamaz', () => {
  const satir = (item) => ({ key: `Ek kalemler|${item}`, cat: 'Ek kalemler', item, unit: 'm', qty: 10, qtyGross: 10, status: 'ok', poz: '#2', pozDesc: item, priceUnit: 'm', unitPrice: 1, factor: 1, rate: 1 });
  const c = (x) => freezeContract({ currency: 'TRY', lines: [satir(x)] }).contract, eski = c('Kablo'), id = eski.items[0].id;
  const m = mergeContract(eski, c('Boru'), new Set([id]));
  assert.deepEqual(m.items.map((i) => [i.item, i.id === id, i.qty]), [['Boru', false, 10], ['Kablo', true, 0]]);
});

// ---------------------------------------------------------------- fiyat listeleri
const csv = (...r) => ['Tanım;Birim;Birim Fiyat', ...r].join('\n');
const bas = (project) => compute(project).cost;
test('poz numarasız fiyat listesi: satır sırası değişince kalem kendi malzemesinin fiyatında kalır', () => {
  const o = ortam({ extra: [ek('Kordon', 100)] });
  addList(csv('Kordon;m;10', 'Boru;m;100'), 'Tedarikçi'); assert.equal(bas().subtotal, 1000);
  addList(csv('Boru;m;100', 'Kordon;m;10'), 'Tedarikçi'); assert.equal(bas().subtotal, 1000);
  // elle seçilmiş eşleme de malzemesini izler; fire korunur (100 × 1,1 × 10)
  Object.assign(o.st.map['Ek kalemler|Kordon'], { auto: false, waste: 10 });
  addList(csv('Kordon;m;10', 'Boru;m;100'), 'Tedarikçi'); assert.equal(bas().subtotal, 1100);
  // malzeme listeden çıktı: başka malzemenin fiyatı alınmaz, kalem eşlenmemiş görünür
  o.H.toasts.length = 0;
  addList(csv('Boru;m;100', 'Boru büyük;m;200'), 'Tedarikçi');
  assert.equal(bas().subtotal, 0); assert.equal(bas().lines[0].status, 'unmapped'); assert.equal(o.st.map['Ek kalemler|Kordon'].waste, 10);
});
test('poz numarasız fiyat listesi: FIYATAL ile yenileme de aynı kurala uyar; poz numaralı listede eşleme durur', () => {
  const oku = (m) => parsePriceList(m, { name: 'X' }).list;
  let o = ortam({ extra: [ek('Kordon', 100)] });
  importParsedList(oku(csv('Kordon;m;10', 'Boru;m;100'))); importParsedList(oku(csv('Boru;m;100', 'Kordon;m;10')));
  assert.equal(bas().subtotal, 1000);
  o = ortam({ extra: [ek('Kordon', 100)] });
  const p = (ad) => `Poz No;Tanım;Birim;Birim Fiyat\nA1;${ad};m;10`;
  importParsedList(oku(p('Kordon'))); importParsedList(oku(p('Kordon (yeni tanım)')));
  assert.equal(bas().subtotal, 1000);
});
test('satır numarası (#2) başka listede aranmaz; gerçek poz numarası aranır', () => {
  const L = [liste('B', 'TRY', { poz: '#2', price: 9 }, { poz: 'P1', price: 3 })];
  assert.equal(resolvePrice(L, { poz: '#2', list: 'silinen' }), null);
  assert.equal(resolvePrice(L, { poz: 'P1', list: 'silinen' }).item.price, 3);
  assert.equal(resolvePrice(L, { poz: '#2' }).item.price, 9);
});
test('para birimi değişince eski kurlar yeni birimin kuru sayılmaz; geri dönünce yerindedir', () => {
  const o = ortam({ extra: [ek('Kablo', 1000)], lists: [liste('L', 'USD', { poz: 'P1', price: 1 })], map: { 'Ek kalemler|Kablo': { poz: 'P1', list: 'L' } } });
  const s = o.sekme('boqcost'), birim = (v) => yaz(alan(s.el, /^Para birimi$/), v);
  yaz(alan(s.el, /^1 USD =/), '32'); assert.equal(bas().subtotal, 32000);
  birim('EUR'); assert.equal(bas().subtotal, 0); assert.equal(bas().lines[0].status, 'norate'); assert.deepEqual(bas().unconverted, { USD: 1000 });
  yaz(alan(s.el, /^1 USD =/), '0.8'); assert.equal(bas().subtotal, 800);
  birim('TRY'); assert.equal(bas().subtotal, 32000);
  birim('EUR'); assert.equal(bas().subtotal, 800);
});
test('liste önceliği (↑): aynı poz üste alınan listenin fiyatını kullanır; satır numaraları ve öbür pozlar yerinde kalır', () => {
  const o = ortam({ extra: [ek('Kablo', 100), ek('Boru', 1), ek('Tava', 1)], lists: [liste('A', 'TRY', { poz: 'P1', price: 10 }, { poz: 'P9', price: 50 }, { poz: '#2', price: 7 }), liste('B', 'TRY', { poz: 'P1', price: 2 }, { poz: '#2', price: 900 })],
    map: { 'Ek kalemler|Kablo': { poz: 'P1', list: 'A' }, 'Ek kalemler|Boru': { poz: 'P9', list: 'A' }, 'Ek kalemler|Tava': { poz: '#2', list: 'A' } } });
  assert.equal(bas().subtotal, 1057);
  const s = o.sekme('boqcost'); dugme(s.el, /^↑$/).click();
  assert.deepEqual(o.st.lists.map((l) => l.id), ['B', 'A']); assert.equal(bas().subtotal, 257); // 100 × 2 + 50 + 7
  dugme(s.el, /^↑$/).click(); assert.equal(bas().subtotal, 1057);
});
test('fiyat listesi CSV olarak kaydedilip yüklenince fiyat, fire ve işçilik yuvarlanmaz; maliyet CSV’si tam fiyatı yazar', () => {
  const l = parsePriceList('Poz No;Tanım;Birim;Birim Fiyat;Fire %;İşçilik %\nP;A;m;1,234567;3,125;12,3456\nQ;B;m;0,0000125;;', { name: 'L' }).list;
  const b = parsePriceList(priceListCsv(l), { name: 'L' }).list;
  assert.deepEqual(b.items.map((x) => [x.price, x.waste, x.labor]), [[1.234567, 3.125, 12.3456], [0.0000125, null, null]]);
  const cost = computeCost([{ key: 'k', cat: 'Ek kalemler', item: 'A', unit: 'm', qty: 10000, byPanel: {} }], { ...defaultState(), lists: [{ ...b, id: 'L' }], map: { k: { poz: 'P', waste: 0 } } });
  assert.equal(cost.subtotal, 12345.67); assert.match(costCsv(cost), /;1,234567;|"1,234567"/);
});

// ---------------------------------------------------------------- metraj
const RCBO = { id: 'RC1', kind: 'RCBO', description: 'Kurgusal RCBO', electrical: { In: [16], poles: 2, Icn_kA: 6, IdN_mA: [30], rcdType: 'A' }, trip: { params: { curve: 'B' } } };
const RCBO_AD = 'Kaçak akım korumalı otomatik sigorta (RCBO) B16 A 30 mA A tipi 2P';
function rcboPano() {
  const pn = newPanel('P1');
  const c = { no: 1, desc: 'Priz', P: 2000, L: 10, cable: 'NYM 3x2,5', phase: 'L1', In: 16, curve: 'B', cos: 1 };
  pn.circuits = [applyBack(c), { ...c, no: 2, phase: 'L2', rcd: true }]; // 2: ayrı MCB + KAK
  return pn;
}
const applyBack = (c) => { const x = { ...c }; applyDevice(x, RCBO); return x; };
test('RCBO tek cihazdır: METRAJ, MALIYET ve şartname bir kalem yazar; ayrı KAK’lı devre iki kalem kalır', () => {
  const list = [rcboPano()], salt = (rows, k) => rows.filter((r) => r[k] === 'Şalt' && !/ana şalter/.test(r.item)).map((r) => [r.item, r.qty]).sort();
  const bekle1 = [[RCBO_AD, 1], ['Kaçak akım rölesi (KAK) 30 mA A tipi 2P', 1], ['Otomatik sigorta (MCB) B16 A 1P', 1]].sort();
  const b = projectBoq(list), q = costQuantities(list);
  assert.deepEqual(salt(b.rows, 'grp'), bekle1); assert.deepEqual(salt(q.rows, 'cat'), bekle1);
  assert.ok(b.notes.some((n) => /RCBO/.test(n)));
  assert.deepEqual(catalogLinks(list).get(`Şalt|${RCBO_AD}`), ['RC1']);
  const sp = buildSpec({ rows: q.rows, links: catalogLinks(list), lookup: (id) => (id === 'RC1' ? RCBO : null) }).items.filter((x) => x.catalog?.id === 'RC1');
  assert.deepEqual(sp.map((x) => [x.item, x.qty, x.hint.type]), [[RCBO_AD, 1, 'rcbo']]);
  const h = itemHint({ cat: 'Şalt', item: RCBO_AD });
  assert.deepEqual(h, { type: 'rcbo', curve: 'B', In: 16, IdN: 30, rcdType: 'A', poles: 2 });
  assert.equal(guessCatalog(h, [RCBO]), RCBO); assert.equal(guessCatalog({ ...h, IdN: 300 }, [RCBO]), null);
  assert.equal(matchRule('MCB+B16 A 1P', RCBO_AD), false);
});
test('sayım tablosu malzeme sayılmaz: METRAJ ile MALIYET aynı sembolleri yazar', () => {
  const doc = new CadDocument(); ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI');
  const ins = (name) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 });
  doc.blocks.set('VC_SAYIM_TABLO_1', { name: 'VC_SAYIM_TABLO_1', basePoint: { x: 0, y: 0, z: 0 }, entities: [], _countTable: {} });
  doc.addEntities('t', [ins('VC_PRIZ_TOPRAKLI'), ins('VC_SAYIM_TABLO_1')]);
  const b = projectBoq([], doc).rows, q = costQuantities([], doc).rows;
  assert.deepEqual(b.map((r) => r.qty), [1]); assert.deepEqual(b.map((r) => r.item), q.map((r) => r.item));
});
