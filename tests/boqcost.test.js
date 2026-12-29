// Canlı metraj + maliyet: pano bazında miktarlar, eşleştirme, maliyet bağıntıları, dağıtım, CSV, durum ve rapor bölümü
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { examplePanel } from '../src/panel.js';
import fs from 'node:fs';
import { projectBoq, sourceNotes } from '../src/boq.js';
import { normalizeContract } from '../src/progress/contract.js';
import { quantityDiff, contractRows } from '../src/progress/revdiff.js';
import { itemText } from '../src/symtext.js';
import { symbolOut } from '../src/i18nout.js';
import { addCatalog, setOutLang } from '../src/i18n.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { costQuantities, computeCost, autoMatch, matchRule, matchScore, tokens, resolvePrice, allocate, round, defaultState, normalizeState, costCsv, rateOf, mapOf, UNASSIGNED } from '../src/boqcost.js';
import { parsePriceList, EXAMPLE_CSV } from '../src/prices.js';
import { registry, setHost } from '../src/ext-api.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `beklenen ${b}, bulunan ${a}`);

function project() {
  const a = examplePanel(); a.name = 'ADP';
  const b = examplePanel(); b.name = 'TP-1'; b.parent = 'ADP'; b.feeder = { cable: 'NYY 5x10', L: 30, S: 10, mat: 'Cu' };
  return [a, b];
}
function drawing() {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI');
  ensureSymbolBlock(doc, 'VC_SPOT');
  const ins = (name, x, pano, extra = {}) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x, y: 0 }, xScale: 1, yScale: 1, rotation: 0, ...(pano ? { attribs: [{ tag: 'PANO', text: pano }] } : {}), ...extra });
  doc.addEntities('x', [ins('VC_PRIZ_TOPRAKLI', 1, 'ADP'), ins('VC_PRIZ_TOPRAKLI', 2, 'TP-1'), ins('VC_PRIZ_TOPRAKLI', 3, null),
    ins('VC_SPOT', 4, 'ADP', { columnCount: 3, rowCount: 2, columnSpacing: 1, rowSpacing: 1 })]);
  doc.addLayer('E-KABLO-KANALI', '#ff0');
  doc.addEntities('k', [{ type: 'LINE', layer: 'E-KABLO-KANALI', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 3000, y: 4000, z: 0 } },
    { type: 'LWPOLYLINE', layer: 'E-BORU', flag: 0, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 1000, y: 0, bulge: 0 }, { x: 1000, y: 2000, bulge: 0 }] },
    { type: 'LINE', layer: 'MIMARI-BORU', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9000, y: 0, z: 0 } }]);
  return doc;
}

test('costQuantities: METRAJ ile aynı kalem ve miktarlar + pano dağılımı', () => {
  const list = project();
  const doc = drawing();
  const q = costQuantities(list, doc, null, { linear: false });
  const boq = projectBoq(list, doc);
  // METRAJ satırlarının tümü aynı ad ve toplamla bulunur
  for (const r of boq.rows) {
    const x = q.rows.find((y) => y.cat === r.grp && y.item === r.item);
    assert.ok(x, `${r.grp} / ${r.item} yok`);
    near(x.qty, r.qty, 1e-6);
  }
  assert.equal(q.rows.length, boq.rows.length);
  const get = (item) => q.rows.find((r) => r.item === item);
  assert.deepEqual(get('NYM 3x2,5').byPanel, { ADP: 45, 'TP-1': 45 });
  assert.deepEqual(get('NYY 5x10').byPanel, { 'TP-1': 30 }); // besleme hattı beslenen panoya
  assert.deepEqual(get('Topraklı priz').byPanel, { ADP: 1, 'TP-1': 1, [UNASSIGNED]: 1 }); // PANO özniteliği
  assert.equal(get('Spot / tavan armatürü').qty, 6); // MINSERT 3 × 2
  assert.deepEqual(get('Dağıtım panosu').byPanel, { ADP: 1, 'TP-1': 1 });
  for (const r of q.rows) near(Object.values(r.byPanel).reduce((s, v) => s + v, 0), r.qty, 1e-6);
});

test('costQuantities: kanal/boru katman kuralları (birim dönüşümü), ek kalemler, geçersiz kural, tanımsız pano uyarısı', () => {
  const doc = drawing(); // birim mm
  const q = costQuantities([], doc, null, { extra: [{ id: 'a', cat: 'Ek kalemler', item: 'Topraklama işçiliği', unit: 'götürü', qty: 1, panel: 'ADP' }] });
  const k = q.rows.find((r) => r.item === 'Kablo kanalı / tava — E-KABLO-KANALI');
  near(k.qty, 5); assert.equal(k.unit, 'm'); assert.equal(k.cat, 'Kanal / boru');
  near(q.rows.find((r) => r.item === 'Boru — E-BORU').qty, 3);
  assert.ok(!q.rows.some((r) => r.item.includes('MIMARI'))); // varsayılan kural yalnız E- önekli katmanlar
  assert.deepEqual(q.rows.find((r) => r.item === 'Topraklama işçiliği').byPanel, { ADP: 1 });
  assert.match(q.issues.join(), /"ADP" projede tanımlı değil/);
  const bad = costQuantities([], doc, null, { linearRules: [{ pattern: '(', label: 'x' }, { pattern: 'mimari', label: 'Boru (mimari)' }] });
  assert.match(bad.issues.join(), /geçersiz düzenli ifade/);
  near(bad.rows.find((r) => r.item === 'Boru (mimari) — MIMARI-BORU').qty, 9);
  assert.ok(!costQuantities([], doc, null, { linear: false }).rows.some((r) => r.cat === 'Kanal / boru'));
});

test('costQuantities: iç içe blok seçeneği (COUNT modeli)', () => {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_SPOT');
  doc.blocks.set('ODA', { name: 'ODA', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'INSERT', layer: '0', name: 'VC_SPOT', insertionPoint: { x: 1, y: 1 }, xScale: 1, yScale: 1, rotation: 0 }, { type: 'INSERT', layer: '0', name: 'VC_SPOT', insertionPoint: { x: 2, y: 1 }, xScale: 1, yScale: 1, rotation: 0 }] });
  doc.addEntities('x', [0, 10].map((x) => ({ type: 'INSERT', layer: '0', name: 'ODA', insertionPoint: { x, y: 0 }, xScale: 1, yScale: 1, rotation: 0 })));
  const flat = costQuantities([], doc, null, { nested: false });
  assert.equal(flat.rows.find((r) => r.item === 'ODA').qty, 2);
  assert.ok(!flat.rows.some((r) => r.item.startsWith('Spot')));
  const deep = costQuantities([], doc, null, { nested: true });
  assert.equal(deep.rows.find((r) => r.item.startsWith('Spot')).qty, 4);
});

test('tokens / matchRule / matchScore: tip, sayısal sözcük zorunluluğu, kural sözdizimi', () => {
  assert.deepEqual([...tokens('Kaçak akım rölesi (KAK) 30 mA A tipi 2P')], ['kacak', 'akim', 'rolesi', 'kak', '30ma', 'tip_a', '2p']);
  assert.ok(tokens('NYM 3x2.5 mm² kablo').has('3x2,5'));
  assert.equal(matchRule('MCB+B16 A 1P|C16 A 1P', 'Otomatik sigorta (MCB) C16 A 1P'), true);
  assert.equal(matchRule('MCB+B16 A 1P', 'Otomatik sigorta (MCB) B10 A 1P'), false);
  assert.equal(matchRule('/kanal|tava/', 'Kablo kanalı / tava — E-KANAL'), true);
  assert.equal(matchRule('/[/', 'x'), false);
  assert.equal(matchRule('', 'x'), null);
  const row = { cat: 'Kablolar', item: 'NYM 3x2,5', unit: 'm' };
  assert.ok(matchScore(row, { poz: 'A', desc: 'NYM 3x2.5 mm² kablo', unit: 'm' }) >= 0.99);
  assert.equal(matchScore(row, { poz: 'B', desc: 'NYM 3x1,5 kablo', unit: 'm' }), 0); // kesit farklı
  const rcd = { cat: 'Şalt', item: 'Kaçak akım rölesi (KAK) 30 mA A tipi 2P', unit: 'adet' };
  assert.equal(matchScore(rcd, { poz: 'C', desc: 'Kaçak akım rölesi 2P 30 mA AC tipi', unit: 'adet' }), 0); // tip farklı
  assert.ok(matchScore(rcd, { poz: 'D', desc: 'Kaçak akım rölesi 2P 30 mA A tipi', unit: 'adet' }) > 0.7);
  // birim uyumsuz öneri zayıflar
  assert.ok(matchScore({ cat: 'x', item: 'Topraklı priz', unit: 'adet' }, { poz: 'E', desc: 'Topraklı priz', unit: 'm' }) < 0.6);
});

test('autoMatch: kurgusal örnekle öneri; elle eşleme ve hariç tutma korunur; overwrite yalnız otomatikleri yeniler', () => {
  const list = parsePriceList(EXAMPLE_CSV, { name: 'Örnek' }).list;
  const q = costQuantities(project(), drawing(), null, {});
  const manual = { 'Kablolar|NYM 3x1,5': { poz: 'ORN-K.03', list: list.id }, 'Pano|Dağıtım panosu': { skip: true } };
  const r = autoMatch(q.rows, [list], manual);
  assert.equal(r.map['Kablolar|NYM 3x1,5'].poz, 'ORN-K.03'); // elle
  assert.equal(r.map['Pano|Dağıtım panosu'].poz, undefined);
  assert.equal(r.map['Kablolar|NYM 3x2,5'].poz, 'ORN-K.02');
  assert.equal(r.map['Kablolar|NYM 3x2,5'].auto, true);
  assert.equal(r.map['Şalt|Kaçak akım rölesi (KAK) 30 mA A tipi 2P'].poz, 'ORN-S.03');
  assert.equal(r.map['Semboller / bloklar|Topraklı priz'].poz, 'ORN-T.01');
  assert.equal(r.map['Kanal / boru|Kablo kanalı / tava — E-KABLO-KANALI'].poz, 'ORN-B.01');
  assert.equal(r.map['Kanal / boru|Boru — E-BORU'].poz, 'ORN-B.02');
  assert.equal(r.map['Şalt|Otomatik sigorta (MCB) B6 A 1P'], undefined); // ORN-S.01 yalnız B16
  const again = autoMatch(q.rows, [list], { ...r.map, 'Kablolar|NYM 3x2,5': { poz: 'ORN-K.01', list: list.id, auto: true } }, { overwrite: true });
  assert.equal(again.map['Kablolar|NYM 3x2,5'].poz, 'ORN-K.02');
  assert.equal(again.map['Kablolar|NYM 3x1,5'].poz, 'ORN-K.03');
});

test('resolvePrice: liste önceliği, büyük/küçük harf ve Türkçe karakter duyarsız poz', () => {
  const A = { id: 'a', name: 'A', items: [{ poz: 'İ.01', price: 1 }] }, B = { id: 'b', name: 'B', items: [{ poz: 'i.01', price: 2 }] };
  assert.equal(resolvePrice([A, B], { poz: 'i.01' }).item.price, 1);
  assert.equal(resolvePrice([A, B], { poz: 'I.01', list: 'b' }).item.price, 2);
  assert.equal(resolvePrice([A, B], { poz: 'x' }), null);
  assert.equal(resolvePrice([A, B], null), null);
});

test('allocate / round: kuruş korunumu, yarım değer yuvarlaması', () => {
  const a = allocate(100, { A: 1, B: 1, C: 1 });
  assert.deepEqual(Object.values(a).sort(), [33.33, 33.33, 33.34]);
  near(Object.values(allocate(10.01, { A: 2, B: 1 })).reduce((s, v) => s + v, 0), 10.01, 1e-9);
  assert.deepEqual(allocate(5, { A: 0 }), {});
  assert.equal(round(1.005), 1.01); assert.equal(round(2.675), 2.68); assert.equal(round(-1.005), -1.01); assert.equal(round(0.125, 2), 0.13);
});

test('computeCost: fire, birim çarpanı, kur, işçilik payı, KDV, kategori ve pano toplamları', () => {
  const rows = [
    { key: 'Kablolar|NYM 3x2,5', cat: 'Kablolar', item: 'NYM 3x2,5', unit: 'm', qty: 90, byPanel: { ADP: 45, 'TP-1': 45 } },
    { key: 'Kablolar|NYY 5x16', cat: 'Kablolar', item: 'NYY 5x16', unit: 'm', qty: 30, byPanel: { ADP: 30 } },
    { key: 'Şalt|MCB', cat: 'Şalt', item: 'MCB', unit: 'adet', qty: 4, byPanel: { ADP: 1, 'TP-1': 3 } },
    { key: 'Şalt|KAK', cat: 'Şalt', item: 'KAK', unit: 'adet', qty: 2, byPanel: { ADP: 2 } },
    { key: 'Pano|X', cat: 'Pano', item: 'X', unit: 'adet', qty: 1, byPanel: { ADP: 1 } },
    { key: 'Pano|Y', cat: 'Pano', item: 'Y', unit: 'adet', qty: 1, byPanel: { ADP: 1 } },
    { key: 'Pano|Z', cat: 'Pano', item: 'Z', unit: 'adet', qty: 1, byPanel: { ADP: 1 } },
    { key: 'Pano|W', cat: 'Pano', item: 'W', unit: 'adet', qty: 1, byPanel: { ADP: 1 } },
  ];
  const st = normalizeState({
    currency: 'TRY', vatOn: true, vatPct: 20, rates: { EUR: 35 }, catWaste: { Kablolar: 2 },
    lists: [{ id: 'L1', name: 'Liste', currency: 'TRY', items: [
      { poz: 'K1', desc: 'NYM', unit: 'm', price: 12.5, currency: 'TRY', waste: 5, labor: 40 },
      { poz: 'K2', desc: 'NYY', unit: '100 m', price: 3000, currency: 'TRY', waste: null, labor: null },
      { poz: 'S1', desc: 'MCB', unit: 'adet', price: 2, currency: 'EUR', waste: null, labor: 10 },
      { poz: 'S2', desc: 'KAK', unit: 'adet', price: 10, currency: 'USD', waste: null, labor: null },
      { poz: 'P0', desc: 'Fiyatsız', unit: 'adet', price: null, currency: 'TRY' },
      { poz: 'P1', desc: 'Metre', unit: 'm', price: 7, currency: 'TRY' },
    ] }],
    map: { 'Kablolar|NYM 3x2,5': { poz: 'K1' }, 'Kablolar|NYY 5x16': { poz: 'K2', waste: 10 }, 'Şalt|MCB': { poz: 'S1' }, 'Şalt|KAK': { poz: 'S2' },
      'Pano|X': { poz: 'P0' }, 'Pano|Y': { poz: 'YOK' }, 'Pano|Z': { poz: 'P1' }, 'Pano|W': { skip: true } },
  });
  const c = computeCost(rows, st);
  const L = (k) => c.lines.find((x) => x.key === k);
  // NYM: q′ = 90·1,05 = 94,5 m; T = 94,5·12,5 = 1181,25; fire = 1181,25 − 1125 = 56,25; işçilik %40 = 472,5
  near(L('Kablolar|NYM 3x2,5').qtyGross, 94.5); assert.equal(L('Kablolar|NYM 3x2,5').amount, 1181.25);
  assert.equal(L('Kablolar|NYM 3x2,5').wasteAmount, 56.25); assert.equal(L('Kablolar|NYM 3x2,5').labor, 472.5); assert.equal(L('Kablolar|NYM 3x2,5').material, 708.75);
  assert.deepEqual(L('Kablolar|NYM 3x2,5').byPanelAmount, { ADP: 590.63, 'TP-1': 590.62 });
  // NYY: eşleme fire %10 (kategori %2 yerine); 100 m birimi: 33 m × 0,01 × 3000 = 990
  assert.equal(L('Kablolar|NYY 5x16').wastePct, 10); assert.equal(L('Kablolar|NYY 5x16').factor, 0.01); assert.equal(L('Kablolar|NYY 5x16').amount, 990); assert.equal(L('Kablolar|NYY 5x16').wasteAmount, 90);
  // MCB: 4 · 2 EUR · 35 = 280
  assert.equal(L('Şalt|MCB').amount, 280); assert.equal(L('Şalt|MCB').labor, 28); assert.deepEqual(L('Şalt|MCB').byPanelAmount, { ADP: 70, 'TP-1': 210 });
  // KAK: USD kuru yok → toplama girmez
  assert.equal(L('Şalt|KAK').status, 'norate'); assert.equal(L('Şalt|KAK').amount, 0); assert.deepEqual(c.unconverted, { USD: 20 });
  assert.equal(L('Pano|X').status, 'noprice'); assert.equal(L('Pano|Y').status, 'missing');
  assert.equal(L('Pano|Z').status, 'warn'); assert.equal(L('Pano|Z').amount, 7); assert.match(L('Pano|Z').warnings[0], /Birim uyumsuz/);
  assert.equal(L('Pano|W').status, 'skip');
  assert.equal(c.subtotal, 1181.25 + 990 + 280 + 7);
  assert.equal(c.waste, 56.25 + 90);
  assert.equal(c.labor, 472.5 + 28);
  assert.equal(c.vat, round(c.subtotal * 0.2));
  assert.equal(c.total, round(c.subtotal + c.vat));
  assert.deepEqual(c.byCat.map((x) => [x.cat, x.amount]), [['Kablolar', 2171.25], ['Şalt', 280], ['Pano', 7]]);
  const sumPanels = c.byPanel.reduce((s, p) => s + p.amount, 0);
  near(sumPanels, c.subtotal, 1e-6);
  assert.deepEqual(c.counts, { rows: 8, mapped: 6, unmapped: 0, skipped: 1, problems: 3 });
  // KDV kapalı
  st.vatOn = false;
  const c2 = computeCost(rows, st);
  assert.equal(c2.vat, 0); assert.equal(c2.total, c2.subtotal);
  // CSV
  const csv = costCsv(c, { notes: ['n1'] });
  assert.ok(csv.startsWith('﻿'));
  assert.match(csv, /Kablolar;"NYM 3x2,5";90;m;K1;NYM;Liste;5;"94,5";m;"12,5";TRY;;"1181,25";"472,5";"708,75";/);
  assert.match(csv, /kur yok/); assert.match(csv, /\(20 USD\)/); assert.match(csv, /Genel toplam/); assert.match(csv, /Not;n1/);
});

test('rateOf / normalizeState: varsayılanlar, tür düzeltme, bozuk veri', () => {
  const st = normalizeState({ currency: 'tl', vatPct: '18', vatOn: 0, rates: { EUR: '35,5' }, lists: [null, { id: 1, items: [] }], map: { a: 3, b: { poz: 'x' } }, extra: [{ item: 'x', qty: '2' }], linearRules: 'bozuk' });
  assert.equal(st.currency, 'TRY'); assert.equal(st.vatPct, 18); assert.equal(st.vatOn, false);
  assert.equal(st.lists.length, 1); assert.equal(st.lists[0].id, '1');
  assert.deepEqual(Object.keys(st.map), ['b']);
  assert.deepEqual(st.extra[0], { id: '', cat: 'Ek kalemler', item: 'x', unit: 'adet', qty: 2, panel: '' });
  assert.ok(Array.isArray(st.linearRules) && st.linearRules.length === 2);
  assert.equal(rateOf(st, 'TRY'), 1); assert.equal(rateOf(st, 'EUR'), null); // '35,5' metin → sayı değil
  assert.equal(rateOf({ currency: 'TRY', rates: { EUR: 35.5 } }, 'EUR'), 35.5);
  assert.deepEqual(normalizeState(null), defaultState());
});

test('rapor bölümü ve sekme kaydı (src/ext/boqcost.js)', async () => {
  const before = registry.reportSections.length;
  const tabs = registry.tabs.length;
  await import('../src/ext/boqcost.js');
  assert.equal(registry.reportSections.length, before + 1);
  assert.equal(registry.tabs.length, tabs + 1);
  assert.equal(registry.commands.MALIYET, 'boqcost'); assert.equal(registry.commands.BOQCOST, 'boqcost');
  assert.equal(registry.commands.FIYATLISTESI, 'pricelist'); assert.equal(registry.commands.MALIYETCSV, 'costexport');
  const section = registry.reportSections[before];
  const list = project();
  const proj = { list, source: null, ext: {} };
  setHost({ project: () => proj, modelDoc: drawing() });
  const rec = () => { const log = []; return { log, heading: (t) => log.push(['h', t]), para: (t) => log.push(['p', t]), kv: (p) => log.push(['kv', p]), table: (c, rows) => log.push(['t', rows]), space() {} }; };
  let D = rec(); section(D, { list }); assert.equal(D.log.length, 0); // durum yok
  const l = parsePriceList(EXAMPLE_CSV, { name: 'Örnek' }).list;
  const st = { ...defaultState(), report: true, lists: [l], rates: { XTS: 2 } };
  proj.ext.boqcost = st;
  D = rec(); section(D, { list }); assert.match(D.log[1][1], /eşlenmiş metraj kalemi yok/);
  st.map = autoMatch(costQuantities(list, drawing(), null, {}).rows, [l], {}).map;
  D = rec(); section(D, { list });
  assert.equal(D.log[0][1], 'Keşif ve maliyet özeti');
  const tables = D.log.filter((x) => x[0] === 't');
  assert.ok(tables[0][1].some((r) => r[0] === 'NYM 3x2,5' && r[2] === 'ORN-K.02'));
  assert.ok(tables[1][1].some((r) => r[0] === 'Kablolar'));
  assert.ok(tables[2][1].some((r) => r[0] === 'ADP'));
  const kv = D.log.filter((x) => x[0] === 'kv').at(-1)[1];
  assert.equal(kv.at(-1)[0], 'Genel toplam');
  // NYM 3x2,5: 90 m × 1,05 × 14 XTS × 2 = 2646,00 TRY
  assert.ok(tables[0][1].some((r) => r[0] === 'NYM 3x2,5' && r[5] === '2.646,00 TRY'));
  setHost(null);
});

test('elektrik raporu (PDF) maliyet bölümüyle üretilir', async () => {
  const { electricalReport } = await import('../src/elreport.js');
  await import('../src/ext/boqcost.js');
  const list = project();
  const l = parsePriceList(EXAMPLE_CSV, { name: 'Örnek' }).list;
  const st = { ...defaultState(), report: true, lists: [l], rates: { XTS: 1 } };
  st.map = autoMatch(costQuantities(list, null, null, {}).rows, [l], {}).map;
  const proj = { list, source: null, ext: { boqcost: st } };
  setHost({ project: () => proj, modelDoc: null });
  const bytes = await electricalReport(list, { project: 'Deneme' });
  assert.ok(bytes.length > 1000);
  setHost(null);
});

test('düzeltme: autoMatch elle eşlemeyi poz bulunamasa da değiştirmez (liste kaldırılıp başka liste yüklenince)', () => {
  const rows = [{ key: 'Kablolar|NYM 3x2,5', cat: 'Kablolar', item: 'NYM 3x2,5', unit: 'm', qty: 10 }];
  const B = { id: 'b', name: 'B', currency: 'TRY', items: [{ poz: 'B.01', desc: 'NYM 3x2,5 kablo', unit: 'm', price: 5 }] };
  const map = { 'Kablolar|NYM 3x2,5': { poz: 'X.01', list: 'a', auto: false } };
  for (const overwrite of [false, true]) {
    const r = autoMatch(rows, [B], map, { overwrite });
    assert.deepEqual(r.map['Kablolar|NYM 3x2,5'], { poz: 'X.01', list: 'a', auto: false });
    assert.equal(r.matched.length, 0);
  }
  // elle eşleme 'missing' olarak görünür kalır
  const st = { ...defaultState(), lists: [B], map };
  assert.equal(computeCost(rows, st).lines[0].status, 'missing');
  // bulunamayan OTOMATİK eşleme ise yeniden önerilir
  const r2 = autoMatch(rows, [B], { 'Kablolar|NYM 3x2,5': { poz: 'X.01', list: 'a', auto: true } });
  assert.equal(r2.map['Kablolar|NYM 3x2,5'].poz, 'B.01');
});

test('düzeltme: Eşleşme kuralı sözcük sınırlı; yalnız kalem adında aranır', () => {
  assert.equal(matchRule('NYY 5x1', 'NYY 5x10'), false);
  assert.equal(matchRule('NYY 5x10', 'NYY 5x10'), true);
  assert.equal(matchRule('B16', 'Otomatik sigorta (MCB) B160 A 1P'), false);
  assert.equal(matchRule('MCB+B16 A 1P', 'Otomatik sigorta (MCB) B16 A 1P'), true);
  assert.equal(matchRule('NYM 3x1', 'NYM 3x1,5'), false); // ondalık virgülle süren sayı
  assert.equal(matchRule('3x1,5', 'NYM 3x1,5'), true);
  assert.equal(matchRule('Spot', 'Spot armatür'), true);
  assert.equal(matchRule('Dağıtım panosu', 'Dağıtım panosu'), true);
  // kategori metni kurala katılmaz (Kanal / boru kategorisindeki kanal kalemi /boru/ kuralıyla eşleşmemeli)
  const row = { cat: 'Kablolar', item: 'NYY 5x10', unit: 'm' };
  assert.ok(matchScore(row, { poz: 'K', desc: 'x', unit: 'm', match: 'NYY 5x10' }) >= 1);
  assert.equal(matchScore({ cat: 'Kanal / boru', item: 'Kablo kanalı — E-KANAL', unit: 'm' }, { poz: 'B', desc: 'x', unit: 'm', match: '/boru|spiral/' }), 0);
  assert.equal(matchScore(row, { poz: 'K', desc: 'x', unit: 'm', match: 'NYY 5x1' }), 0);
});

test('adı değişen sembol: eski projedeki fiyat eşlemesi, fiyat listesi ve sözleşme kalemi geçerli kalır, yeni adı taşıyan kullanıcı bloğuyla birleşmez', () => {
  const eski = 'Frekans dönüştürücü (sürücü)', yeni = 'Frekans çevirici (sürücü)', K = (x) => `Semboller / bloklar|${x}`;
  const doc = new CadDocument({}); ensureSymbolBlock(doc, 'VC_FREKANS_DONUSTURUCU');
  doc.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'VC_FREKANS_DONUSTURUCU', insertionPoint: { x: 0, y: 0 }, xScale: 1, yScale: 1, rotation: 0 }]);
  // anahtar sembolün kimliğidir (ilk ad), görünen ad değişir. Önceki sınama kayıtları yeni ada taşıyordu: aynı adlı kullanıcı bloğunun fiyatı siliniyor, iki sözleşme kalemi birleşiyordu
  const row = costQuantities([], doc, null, {}).rows.find((r) => r.key === K(eski)); assert.equal(row?.item, yeni);
  const map = { [K(eski)]: { poz: 'P1' }, [`${K(eski)}|m`]: { poz: 'P2' }, [K(yeni)]: { poz: 'P3' } };
  assert.deepEqual(normalizeState({ map: structuredClone(map) }).map, map);
  doc.blocks.set(yeni, { name: yeni, basePoint: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }] });
  doc.addEntities('y', [0, 5].map((x) => ({ type: 'INSERT', layer: '0', name: yeni, insertionPoint: { x, y: 9 }, xScale: 1, yScale: 1, rotation: 0 })));
  const iki = costQuantities([], doc, null, {}).rows.filter((r) => r.cat === 'Semboller / bloklar');
  assert.deepEqual(Object.fromEntries(iki.map((r) => [r.key, [r.item, r.qty]])), { [K(eski)]: [yeni, 1], [K(yeni)]: [yeni, 2] });
  assert.deepEqual(iki.map((r) => mapOf(map, r).poz).sort(), ['P1', 'P3']);
  assert.deepEqual(projectBoq([], doc).rows.filter((r) => r.item === yeni).map((r) => r.qty).sort(), [1, 2]);
  const s2 = normalizeContract({ items: [{ key: K(eski), item: eski, qty: 1, unit: 'adet' }, { key: K(yeni), item: yeni, qty: 2, unit: 'adet' }] });
  assert.equal(quantityDiff(contractRows(s2), iki).rows.length, 0); // çizim değişmedi: fark yok
  assert.equal(matchScore(row, { desc: eski, poz: 'P1', unit: 'adet' }), 2);
  const c = normalizeContract({ items: [{ key: K(eski), item: eski, desc: eski, cat: 'Semboller / bloklar' }], baseline: [{ key: K(eski), item: eski }] });
  assert.deepEqual([c.items[0].key, c.items[0].item, c.baseline[0].key], [K(eski), eski, K(eski)]); // sözleşme değişmez
  assert.equal(itemText(eski), yeni);
  addCatalog('en', JSON.parse(fs.readFileSync(new URL('../src/locales/en/root-c.json', import.meta.url), 'utf8')));
  setOutLang('en'); try { assert.notEqual(symbolOut(yeni), yeni); assert.equal(symbolOut(eski), symbolOut(yeni)); } finally { setOutLang(null); }
  assert.equal(symbolOut(eski), eski);
  const not = (item) => sourceNotes([{ kind: 'pv', name: 'FV1', S: 10 }], [{ item }]).join();
  assert.doesNotMatch(not('Frekans çevirici 30 kW'), /elle eklenen/); assert.match(not('FV evirici 10 kW'), /elle eklenen/);
});
