// Uçtan uca okul senaryosu (kamu ihalesi): 3 kat, derslik, laboratuvar, spor salonu, kantin mutfağı, dış aydınlatma, UPS, GES, TT + TN-S.
// Beklenen değerler elle yazılmıştır; her değişiklikten sonra aynı değeri gösteren yerler birbiriyle karşılaştırılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { kur, bekle } from './_bosdeger.js';
import { registry, getHost, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { defaultState, normalizeState, costQuantities, computeCost, costCsv } from '../src/boqcost.js';
import { projectBoq } from '../src/boq.js';
import { examplePanel, newPanel, computeProject } from '../src/panel.js';
import { tagPanel, setAttr, syncPanel, collectCircuits, panelLocation, isLoadSymbol } from '../src/electrical.js';
import { loadItems, planCircuits, usedNumbers, circuitNumbers, autoCircuitChanges, commitWithPanels, applyCircuitKinds, balanceNewPhases, auditInstallation, scheduleDrift } from '../src/autocircuit.js';
import { lumenCalc } from '../src/lighting.js';
import { electricalReport } from '../src/elreport.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { dxfRoundtrip } from './_senaryo-denetim.js';
import { addList, compute } from '../src/ext/boqcost.js';
import { cmdLayout } from '../src/ext/lightauto.js';
import '../src/ext/progress.js';
import '../src/ext/scenes.js';
import { stateOf as sahneler } from '../src/ext/scenes.js';
import { store as enerji, addStudyZones, computeLeni } from '../src/ext/lightenergy.js';
import { addFile } from '../src/light/phfile.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';
import { freezeContract, mergeContract, manualItem, contractTotal } from '../src/progress/contract.js';
import { checkFormulas } from '../src/progress/xlsxf.js';
import { progressSheets } from '../src/progress/workbook.js';
import { contractRows } from '../src/progress/revdiff.js';
import { computeAll, normalizeProgress, defaultProgress, setLocked } from '../src/progress/model.js';

const near = (a, b, tol = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

// ---------------------------------------------------------------- hak edişten sonra keşfin yeniden dondurulması
/** Fiyatlandırılmış maliyet satırı (computeCost çıktısı biçiminde) */
const satir = (item, poz, qty, price, { unit = 'adet', pu = unit, k = 1 } = {}) => ({ key: `Semboller / bloklar|${item}`, cat: 'Semboller / bloklar', item, unit, qty, qtyGross: qty, status: 'ok', poz, pozDesc: poz, priceUnit: pu, unitPrice: price, rate: 1, factor: k, wastePct: 0, currency: 'TRY' });
const dondur = (...lines) => freezeContract({ currency: 'TRY', lines }).contract;
const durum = (contract, periods) => normalizeProgress({ ...defaultProgress(), contract, periods });

test('yeniden dondurma: ölçüm kendi kaleminde kalır; aynı pozlu yeni kalem listede önce gelse de ölçümü almaz', () => {
  const eski = dondur(satir('Lineer armatür', '35.100', 10, 100)), id = eski.items[0].id;
  const m = mergeContract(eski, dondur(satir('Asma armatür', '35.100', 4, 100), satir('Lineer armatür', '35.100', 10, 100)), new Set([id]));
  assert.deepEqual(m.items.map((i) => [i.item, i.id === id]), [['Asma armatür', false], ['Lineer armatür', true]]);
  // adı değişen kalem (armatür tipi değişti) pozundan tanınır
  assert.equal(mergeContract(eski, dondur(satir('Yeni ad', '35.100', 10, 100)), new Set([id])).items[0].id, id);
});

test('yeniden dondurma: elle eklenen kalem aynı pozlu keşif kalemi yüzünden sözleşmeden düşmez', () => {
  const eski = dondur(satir('Priz', '35.200', 10, 50));
  eski.items.push(manualItem({ poz: '35.300', desc: 'Onaylı yeni iş', qty: 3, price: 1000 }));
  const m = mergeContract(eski, dondur(satir('Priz', '35.200', 10, 50), satir('Buton', '35.300', 2, 1000)));
  near(contractTotal(m), 500 + 2000 + 3000);
});

test('yeniden dondurma: fiyat listesinde poz birimi değişince (m → 100 m) ölçülen miktar yeni birime çevrilir', () => {
  // 1500 m kablo, 40 TL/m; 1. hak ediş 1200 m = 48 000 TL (onaylı); 2. dönemde 2 × 50 m daha = 1300 m
  const eski = dondur(satir('NYM', '35.140', 1500, 40, { unit: 'm' })), id = eski.items[0].id;
  const st = durum(eski, [{ id: 'd1', no: 1, cum: { [id]: 1200 } }, { id: 'd2', no: 2, lines: [{ id: 's', itemId: id, expr: '2 x 50' }] }]);
  setLocked(st, st.periods[0], true);
  near(computeAll(st).q[1].work.cum, 52000);
  st.contract = mergeContract(st.contract, dondur(satir('NYM', '35.140', 1500, 4000, { unit: 'm', pu: '100 m', k: 0.01 })), new Set([id]), st.periods);
  const { q } = computeAll(normalizeProgress(st)), r = q.map((x) => x.items.get(id));
  near(r[0].cum, 12); near(q[0].work.cum, 48000); near(r[1].cum, 13); near(q[1].work.cum, 52000); near(q[1].work.now, 4000);
  // onay anındaki kalem bilgisi de aynı birimdedir: 12 × 100 m × 4000 TL = 48 000 TL (1500 m'nin 12'si gibi görünmez)
  assert.deepEqual([r[0].it.unit, r[0].it.qty, r[0].it.price], ['100 m', 15, 4000]); near(r[0].it.qty * r[0].it.price, 60000);
  assert.deepEqual(q.flatMap((x) => x.warnings), []);
  const f = checkFormulas(progressSheets(st, computeAll(st), { upTo: 1 })); assert.ok(f.checked > 20); assert.deepEqual([f.errors, f.mismatches], [[], []], 'XLSX formülleri çevrilen değerlerle tutarlı');
  // çevrilemeyen birim (m → adet): ölçüm eski kalemde ve eski biriminde kalır
  const e2 = dondur(satir('Kanal', '35.150', 100, 10, { unit: 'm' })), i2 = e2.items[0].id;
  const s2 = durum(e2, [{ id: 'd1', no: 1, cum: { [i2]: 60 } }]);
  s2.contract = mergeContract(e2, dondur(satir('Kanal', '35.150', 5, 200, { unit: 'adet' })), new Set([i2]), s2.periods);
  near(computeAll(s2).q[0].work.cum, 600);
  assert.equal(s2.contract.items.find((x) => x.id === i2).unit, 'm');
  assert.deepEqual(contractRows(s2.contract).map((x) => [x.unit, x.qty]), [['adet', 5]], 'metraj farkının tabanı yeni keşiftir');
});

test('onaylı hak ediş varken keşfin para birimi değişirse yeniden dondurulmaz', async () => {
  const doc = new CadDocument(), project = { list: [], ext: {} }, H = kur({ project, doc });
  const cs = project.ext.boqcost = normalizeState({ ...defaultState(), extra: [{ id: 'e', cat: 'Ek kalemler', item: 'İşçilik', unit: 'adet', qty: 10, panel: '' }] });
  cs.lists = [{ id: 'l', name: 'L', currency: 'TRY', items: [{ poz: 'A', desc: 'İşçilik', unit: 'adet', price: 100, currency: 'TRY' }] }];
  cs.map = { 'Ek kalemler|İşçilik': { poz: 'A' } };
  registry.actions.progresscontract(); await bekle();
  const st = project.ext.progress, id = st.contract.items[0].id;
  near(contractTotal(st.contract), 1000);
  st.periods.push({ id: 'd1', no: 1, cum: { [id]: 4 } }); normalizeProgress(st); setLocked(st, st.periods[0], true);
  cs.currency = 'EUR'; cs.rates.TRY = 0.02;
  registry.actions.progresscontract(); await bekle();
  assert.equal(st.contract.currency, 'TRY'); near(contractTotal(st.contract), 1000);
  assert.ok(H.toasts.some(([m, e]) => e && /para birim/.test(m)));
  setLocked(st, st.periods[0], false);
  registry.actions.progresscontract(); await bekle();
  assert.equal(st.contract.currency, 'EUR'); near(computeAll(st).q[0].work.cum, 8);
});

// ---------------------------------------------------------------- metraj ↔ maliyet
test('boyu girilmemiş devre ve besleme: METRAJ ve MALIYET ikisi de eksik kabloyu bildirir', () => {
  const p = { ...examplePanel(), name: 'KP-1' };
  p.circuits = p.circuits.slice(0, 2).map((c, i) => ({ ...c, L: i ? 20 : 0 })); p.feeder = { ...p.feeder, cable: 'NYY 5x10', S: 10, L: 0 };
  const not = (l) => l.filter((x) => /boyu girilmemiş/.test(x)).join();
  const m = not(projectBoq([p]).notes); assert.match(m, new RegExp(`KP-1/${p.circuits[0].no}`)); assert.match(m, /KP-1 beslemesi/);
  const q = costQuantities([p]), st = normalizeState(defaultState());
  assert.equal(not(q.notes), m); assert.match(costCsv(computeCost(q.rows, st, q)), /boyu girilmemiş/);
});

test('LENI bölgesi: derslik laboratuvara çevrilip armatür eklenince eski güçle verilen sonuç uyarı taşır', async () => {
  const doc = new CadDocument(), project = { list: [], ext: {} }, H = kur({ project, doc });
  ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL');
  const S = project.ext.photometry = { params: { Hm: 2.8, wp: 0.85, MF: 0.8, spacing: 2, defType: 'A' }, runs: [], calc: {}, files: {}, types: [], blockMap: {} };
  S.types.push({ id: 'A', hash: addFile(S, 'a.ldt', ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => 100)], flux: 4000, sets: [{ flux: 4000, watt: 36 }] })), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  const lum = (x, y) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name: 'VC_ARMATUR_PANEL', insertionPoint: { x, y, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0 });
  const ids = doc.addEntities('derslik', [lum(2000, 2000), lum(6000, 2000), lum(2000, 5000), lum(6000, 5000), { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[0, 0], [8000, 0], [8000, 7000], [0, 7000]].map(([x, y]) => ({ x, y })) }]);
  H.editor.sel = new Set(ids); registry.actions.lscene(H.editor, H.app); await bekle();
  assert.equal(sahneler(doc).studies.length, 1); assert.equal(addStudyZones(doc), 1);
  const z = enerji().zones[0]; z.tD = 1000; z.tN = 0;
  // 4 × 36 W × 1000 h / 56 m² = 2,571 kWh/(m²·a) (FO = 1, elle)
  let r = computeLeni(doc); near(r.WL, 144); near(r.LENI, 144 / 56, 1e-9); assert.deepEqual(r.issues, []);
  z.Pn = 150; assert.deepEqual(computeLeni(doc).issues, [], 'elle girilen Pn uyarı vermez'); z.Pn = 144;
  doc.addEntities('lab', [lum(4000, 2000), lum(4000, 5000)]);
  for (const id of doc.order) { const e = doc.items.get(id).e; if (e.type === 'INSERT') e.uid ||= `u-${id}`; }
  r = computeLeni(doc); assert.ok(r.issues.some((x) => /SAHNEHESAP/.test(x) && /144 W/.test(x)), r.issues.join());
  registry.actions.lscenerecalc(H.editor, H.app); await bekle(); addStudyZones(doc);
  r = computeLeni(doc); near(r.WL, 216); assert.deepEqual(r.issues, []);
});

// ---------------------------------------------------------------- bütün proje
const GUC = { VC_ARMATUR_PANEL: 36, VC_ARMATUR_LINEER: 36, VC_PRIZ_TOPRAKLI: 300 };
const sembol = (name, x, y, layer) => ({ type: 'INSERT', layer, colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 300, yScale: 300, zScale: 300, rotation: 0 });
const pano = (name, o = {}) => { const p = newPanel(); return { ...p, name, circuits: [], supply: '', Icn: 10, ...o, feeder: { ...p.feeder, ...o.feeder } }; };
const sync = (S, p) => syncPanel(p, S.doc, 0.001, { panels: S.project.list.map((q) => q.name) });
/** AUTODEVRE penceresinin yaptığı iş (devre başına en çok 18 armatür / 8 priz) */
function devreler(S, ids, pn) {
  const { doc, H, project: { list } } = S, { items, missing } = loadItems(doc, ids, GUC);
  assert.deepEqual(missing, []);
  const start = panelLocation(doc, pn.name), plan = planCircuits(items, start, { limits: { aydinlatma: { maxCount: 18 }, priz: { maxCount: 8 } } });
  const used = usedNumbers(doc, pn, pn.name, new Set(items.map((i) => i.id))), nos = circuitNumbers('1', plan.length, (n) => used.hard.has(n) || used.soft.has(n));
  plan.forEach((c, i) => { c.no = nos[i]; });
  const out = autoCircuitChanges(doc, plan, { pano: pn.name, start, newId: () => `d${S.no++}`, textHeight: 200, rowOf: (p, no) => list.find((x) => x.name === p)?.circuits.find((r) => String(r.no) === String(no)) || null });
  commitWithPanels(H, doc, 'AUTODEVRE', out.changes, [pn.name, ...out.oldPanos].filter((n) => list.some((p) => p.name === n)), (ps) => {
    for (const p of ps) { const r = sync(S, p); if (p === pn) { applyCircuitKinds(p, plan, r.added); balanceNewPhases(p, r.added); } }
  });
}
/** 3 kat × 8 derslik (8 × 7 m); derslikte lümen yöntemiyle 12 armatür, 4 priz, data, duman, anahtar; kat panoları + mutfak panosu */
function okul() {
  const S = cizim(); S.no = 1;
  S.panoKoy = (ad, x, y) => { const [id] = S.doc.addEntities('pano', [sembol('VC_TALI_PANO', x, y, 'E-PANO')]); S.doc.modifyIds('ad', [id], (e) => tagPanel(S.doc, e, ad)); };
  S.project = { list: [], cur: 0, source: { SkQ: 500, Sr: 400, uk: 4, Pk: 4.6, Ur: 400, c: 1.1 }, ext: {}, meta: {} };
  S.H = { ...getHost(), editor: S.ed, app: S.app, renderer: S.app.renderer, doc: S.doc, modelDoc: S.doc, project: () => S.project, saveProject() {}, unitMm: () => 1, confirm: async () => true, saveBlob: async () => {}, updateTitle() {}, openDlg: async () => null };
  setHost(S.H);
  const { doc, project: { list } } = S;
  doc.units = 4;
  for (const n of ['VC_ARMATUR_PANEL', 'VC_ARMATUR_LINEER', 'VC_PRIZ_TOPRAKLI', 'VC_ANAHTAR', 'VC_DATA', 'VC_DUMAN', 'VC_TALI_PANO']) ensureSymbolBlock(doc, n);
  for (const l of ['ODA', 'E-AYDINLATMA', 'E-PRIZ', 'E-ZAYIF', 'E-PANO']) doc.addLayer(l, '#ffffff');
  const kat = [0, 1, 2].map((f) => {
    const X = f * 60000, ids = [];
    S.panoKoy(`KP-${f + 1}`, X + 16000, 8000);
    for (let k = 0; k < 8; k++) {
      const x = X + (k % 4) * 8000, y = k < 4 ? 0 : 9000, ring = [x, y, x + 8000, y, x + 8000, y + 7000, x, y + 7000];
      const [oda] = doc.addEntities('oda', [{ type: 'LWPOLYLINE', layer: 'ODA', colorIndex: 256, flag: 1, vertices: [0, 2, 4, 6].map((i) => ({ x: ring[i], y: ring[i + 1], bulge: 0 })) }]);
      S.oda ??= oda;
      S.isik = lumenCalc({ ring, toM: 0.001, H: 3, wp: 0.85, susp: 0, E: 300, phi: 3600, P: 36, UF: 0.6, MF: 0.8 });
      ids.push(...doc.addEntities('armatür', S.isik.points.map(([a, b]) => sembol('VC_ARMATUR_PANEL', a, b, 'E-AYDINLATMA'))), ...doc.addEntities('priz', [1, 3, 5, 7].map((i) => sembol('VC_PRIZ_TOPRAKLI', x + i * 1000, y + 200, 'E-PRIZ'))));
      doc.addEntities('zayıf', [sembol('VC_DATA', x + 500, y + 3000, 'E-ZAYIF'), sembol('VC_DUMAN', x + 4000, y + 3500, 'E-ZAYIF'), sembol('VC_ANAHTAR', x + 300, y + 500, 'E-ZAYIF')]);
    }
    return ids;
  });
  list.push(pano('ADP', { ks: 0.8, supply: 'trafo', Icn: 25, feeder: { cable: 'NYY 4x95+50', S: 95, Spe: 50, L: 30 } }));
  for (const f of [0, 1, 2]) list.push(pano(`KP-${f + 1}`, { parent: 'ADP', ks: 0.7, feeder: { cable: 'NYY 5x16', S: 16, L: 15 + 4 * f } }));
  const m = (no, desc, P, S1) => ({ no, desc, kind: 'diger', phase: '3F', P, cos: 0.95, L: 20, cable: `NYM 5x${S1}`, S: S1, curve: 'C', In: 0, rcd: true, rcdIdn: 30, rcdType: 'A' });
  list.push(pano('MP', { parent: 'ADP', ks: 1, feeder: { cable: 'NYY 5x25', S: 25, L: 40 }, circuits: [m('1', 'Fırın', 12, 6), m('2', 'Bulaşık', 9, 6), m('3', 'Ocak', 14, 10)] }));
  kat.forEach((ids, f) => devreler(S, ids, list[f + 1]));
  return S;
}
/** Aynı değeri gösteren yerler: çizim ↔ cetvel ↔ METRAJ ↔ MALIYET */
function olc(S, doc = S.doc, project = S.project) {
  const { list, source } = project, b = projectBoq(list, doc, source), q = costQuantities(list, doc, source), m = new Map(q.rows.map((r) => [r.item, r.qty]));
  assert.equal(b.rows.length, q.rows.length, 'METRAJ ve MALIYET aynı kalemleri sayar');
  for (const r of b.rows) near(m.get(r.item) ?? NaN, r.qty, 0.051, r.item);
  const a = auditInstallation(doc, project, { unitM: 0.001 });
  return { n: Object.fromEntries(b.rows.map((r) => [r.item, r.qty])), eski: b.notes.filter((x) => /cetvel çizimle uyumlu değil/.test(x)), eskiM: q.notesOut.filter((x) => /cetvel çizimle uyumlu değil/.test(x)), drift: a.drift.map((d) => `${d.pano}/${d.no}`), bos: a.unassigned.count, sahipsiz: a.orphanRoutes.length, P: Object.fromEntries([...computeProject(list, source)].map(([k, r]) => [k, +r.Pt.toFixed(3)])) };
}
const secKat = (S, x0, x1) => S.doc.order.filter((id) => { const e = S.doc.items.get(id).e, x = (e.insertionPoint || e.vertices?.[0] || e.startPoint).x; return x >= x0 && x <= x1; });

test('okul projesi: kurulum el hesabıyla aynı; .vcad ve DXF gidiş-dönüşünde değişmez', async () => {
  const S = okul(), r = olc(S);
  // N = 300·56 / (3600·0,6·0,8) = 9,72 → 4 × 3 = 12; Ē = 12·1728 / 56 = 370,3 lx
  assert.equal(S.isik.n, 12); near(S.isik.Eavg, 370.2857, 1e-3);
  assert.equal(r.n['LED panel armatür'], 288); assert.equal(r.n['Topraklı priz'], 96); assert.equal(r.n['Duman dedektörü'], 24); assert.equal(r.n['Data prizi (RJ45)'], 24);
  // pano bir kez sayılır: 5 cetvel panosu; plandaki 3 pano sembolü ayrıca malzeme değildir
  assert.equal(r.n['Dağıtım panosu'], 5); assert.equal(r.n['Tali pano'], undefined);
  // kat: 0,7·(96·36 + 32·300) W = 9,139 kW; mutfak ks = 1: 35 kW; ana: 0,8·(3·9,139 + 35) = 49,934 kW
  near(r.P['KP-2'], 9.139, 1e-3); near(r.P.MP, 35); near(r.P.ADP, 49.934, 1e-3);
  assert.deepEqual([r.drift, r.bos, r.sahipsiz, r.eski, r.eskiM], [[], 0, 0, [], []]);
  const o = decodeVcad(encodeVcad(S.doc.toNative({ panels: S.project })).data).obj, d = new CadDocument(); d.loadNative(o, 'x');
  assert.deepEqual(olc(S, d, o.panels), r);
  assert.deepEqual(olc(S, await dxfRoundtrip(S.doc)), r);
  assert.ok((await electricalReport(S.project.list, { project: 'Okul' }, S.project.source, { drift: scheduleDrift(S.doc, S.project.list, { unitM: 0.001 }) })).length > 5000);
});

test('armatür tipi her yerde değişir (BLOCKREPLACE): pano / devre / güç kalır; hak ediş ve maliyet', async () => {
  const S = okul(), r0 = olc(S), P = S.project;
  const csv = (k) => ['Poz No;Tanım;Birim;Birim Fiyat;Para Birimi;Kategori;İşçilik %;Fire %;Eşleşme', `35.140.1101;Kablo 3x1,5;m;${k ? '42,50' : '35,00'};TL;;30;5;NYM 3x1,5`, '35.140.1102;Kablo 3x2,5;m;50,00;TL;;30;5;NYM 3x2,5', `35.170.1201;LED panel;adet;1.250,00;TL;;20;;LED panel armatür`, '35.170.1301;Lineer;adet;900,00;TL;;20;;Lineer / floresan', '35.115.1001;Priz;Ad.;185,40;TL;;40;;Topraklı priz'].join('\r\n');
  addList(csv(0), 'Kurgusal birim fiyat');
  const L15 = r0.n['NYM 3x1,5'], L25 = r0.n['NYM 3x2,5'];
  const bedel = (k, arm) => Math.round((Math.round(L15 * 1.05 * k * 100) + Math.round(L25 * 1.05 * 50 * 100)) + (288 * arm + 96 * 185.4) * 100) / 100;
  near(compute().cost.subtotal, bedel(35, 1250), 0.011);
  registry.actions.progresscontract(); await bekle(); registry.actions.progressperiod();
  const st = P.ext.progress, poz = (p) => st.contract.items.find((i) => i.poz === p);
  near(contractTotal(st.contract), compute().cost.subtotal, 0.05);
  st.periods[0].cum[poz('35.170.1201').id] = 100; st.periods[0].cum[poz('35.140.1101').id] = 300; setLocked(st, st.periods[0], true);
  near(computeAll(st).q[0].work.cum, 100 * 1250 + 300 * 35);
  S.go('BLOCKREPLACE', 'VC_ARMATUR_PANEL', 'VC_ARMATUR_LINEER', '');
  assert.ok(S.msgs.some(([m]) => /Güç \(GUC\) eski sembolden taşındı/.test(m)), 'eski güç taşınınca söylenir');
  const r = olc(S);
  assert.equal(r.n['Lineer / floresan'], 288); assert.equal(r.n['LED panel armatür'], undefined);
  assert.deepEqual([r.P, r.drift, r.bos, r.sahipsiz], [r0.P, [], 0, 0], 'devre atamaları taşındı');
  S.doc.undo(); assert.deepEqual(olc(S), r0); S.doc.redo(); assert.deepEqual(olc(S), r);
  // birim fiyat güncellenir, keşif yeniden dondurulur: onaylı hak ediş aynı kalır
  addList(csv(1), 'Kurgusal birim fiyat'); near(compute().cost.subtotal, bedel(42.5, 900), 0.011);
  registry.actions.progresscontract(); await bekle();
  near(poz('35.140.1101').price, 42.5); near(poz('35.170.1301').qty, 288); near(poz('35.170.1201').qty, 0);
  const { q } = computeAll(st); near(q[0].work.cum, 135500); near(contractTotal(st.contract), bedel(42.5, 900), 0.05);
});

test('BLOCKREPLACE: yeni blokta karşılığı olmayan dolu öznitelik sessizce silinmez', () => {
  const S = okul();
  S.doc.blocks.set('OZEL', { name: 'OZEL', basePoint: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }] });
  S.go('BLOCKREPLACE', 'VC_PRIZ_TOPRAKLI', 'OZEL', '');
  assert.ok(S.msgs.some(([m, e]) => e && /96 eklemede dolu öznitelik/.test(m)), JSON.stringify(S.msgs.slice(-3)));
});

test('kat aynalanıp kopyalanır, pano ikiye bölünür: eski cetvel satırları METRAJ ve MALIYET notunda söylenir', () => {
  const S = okul(), { doc, project: { list } } = S, r0 = olc(S);
  for (const id of secKat(S, 119000, 160000)) S.ed.sel.add(id);
  S.go('MIRROR', [200000, 0], [200000, 1000], 'H');
  let r = olc(S);
  assert.equal(r.n['LED panel armatür'], 384); assert.equal(r.n['Tali pano'], 1, 'aynı adlı ikinci pano sembolü ayrıca görünür');
  assert.equal(r.drift.length, 10); assert.ok(r.drift.every((x) => x.startsWith('KP-3/'))); assert.equal(r.eski.length, 1); assert.deepEqual(r.eskiM, r.eski);
  const kopya = secKat(S, 239000, 290000);
  list.push(pano('KP-4', { parent: 'ADP', ks: 0.7, feeder: { cable: 'NYY 5x16', S: 16, L: 27 } }));
  doc.modifyIds('ad', kopya.filter((id) => doc.items.get(id).e.name === 'VC_TALI_PANO'), (e) => setAttr(doc, e, 'PANO', 'KP-4'));
  devreler(S, kopya.filter((id) => isLoadSymbol(doc.items.get(id).e)), list.at(-1));
  r = olc(S); assert.deepEqual([r.drift, r.eski, r.n['Tali pano']], [[], [], undefined]); near(r.P['KP-4'], r0.P['KP-3'], 1e-3); near(r.P['KP-3'], r0.P['KP-3'], 1e-9);
  near(r.n['NYM 3x1,5'], r0.n['NYM 3x1,5'] * 4 / 3, 0.2);
  // KP-1 prizleri yeni KP-1P panosuna
  list.push(pano('KP-1P', { parent: 'KP-1', ks: 0.7, feeder: { cable: 'NYY 5x10', S: 10, L: 3 } })); S.panoKoy('KP-1P', 17000, 8000);
  const once = r.n['NYM 3x2,5'];
  devreler(S, secKat(S, 0, 40000).filter((id) => doc.items.get(id).e.name === 'VC_PRIZ_TOPRAKLI'), list.at(-1));
  r = olc(S); assert.deepEqual(r.drift, ['KP-1/7', 'KP-1/8', 'KP-1/9', 'KP-1/10']); assert.ok(r.n['NYM 3x2,5'] > once);
  assert.match(r.eski[0], /KP-1: 7, 8, 9, 10/); assert.deepEqual(r.eskiM, r.eski);
  const kp1 = list.find((p) => p.name === 'KP-1'); kp1.circuits = kp1.circuits.filter((c) => +c.no < 7);
  r = olc(S); assert.deepEqual([r.drift, r.eski], [[], []]);
  near(r.P['KP-1P'], 0.7 * 9.6); near(r.P['KP-1'], 0.7 * (3.456 + 0.7 * 9.6), 1e-3); near(r.P['KP-4'], r0.P['KP-3'], 1e-3);
});

test('derslik laboratuvar olur (ARMYERLES 500 lx): duran eski armatürler ve kalkan devre atamaları bildirilir', () => {
  const S = okul(), pn = S.project.list[1];
  let r = cmdLayout(S.ed, [S.oda], { E: 500, phi: 3600, UF: 0.6, MF: 0.8, P: 36, place: true });
  assert.deepEqual([r.removed, r.others, r.unwired], [0, 12, 0]); assert.equal(olc(S).n['LED panel armatür'], 288 + r.placed);
  S.doc.undo();
  for (const id of secKat(S, 0, 7999)) { const e = S.doc.items.get(id).e; if (e.name === 'VC_ARMATUR_PANEL' && e.insertionPoint.y < 7000) S.ed.sel.add(id); }
  S.go('ERASE');
  r = cmdLayout(S.ed, [S.oda], { E: 300, place: true }); assert.equal(r.others, 0);
  devreler(S, collectCircuits(S.doc).unassigned, pn);
  const n = r.placed; r = cmdLayout(S.ed, [S.oda], { E: 500, place: true });
  assert.deepEqual([r.removed, r.others, r.unwired], [n, 0, n]);
  const x = olc(S); assert.equal(x.bos, r.placed); assert.equal(x.eski.length, 1, 'cetvel eski: metraj söyler');
  S.doc.undo(); assert.deepEqual([olc(S).bos, olc(S).eski], [0, []]);
});
