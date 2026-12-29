// Uçtan uca alışveriş merkezi: blok başına iki OG trafosu ve kuplaj, paralel iki jeneratör, kendi sayacı olan 60 kiracı panosu, bara kanalı kolonlar, güvenlik servisleri,
// yük yönetimli 20 şarj ünitesi, 40 pafta; sonra gerçek projelerdeki değişiklikler (birleşen dükkânlar, restoran, düşen jeneratör, 22 kW şarj, bloğa ayrı abonelik, yeni kiracı numaraları).
// Beklenen sayılar buradaki el bağıntılarıyla bulunur; her değişiklikten sonra aynı değeri gösteren yerler karşılaştırılır.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { validate, dxfRoundtrip } from './_senaryo-denetim.js';
import { setHost, getHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newItemId } from '../src/itemid.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, getAttr, tagPanel, isLoadSymbol, panelLocation, syncPanel } from '../src/electrical.js';
import { loadItems, planCircuits, usedNumbers, circuitNumbers, suggestStartNo, autoCircuitChanges, applyCircuitKinds, commitWithPanels, scheduleDrift } from '../src/autocircuit.js';
import { labelDrift } from '../src/routelabel.js';
import { renamePanel, removePanel, circuitTracker } from '../src/panelkeys.js';
import { newPanel, computeProject, panelStatus, panelCsv, setPanelNet, setPanelSc, setPanelDemand } from '../src/panel.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities, computeCost, normalizeState } from '../src/boqcost.js';
import { genLoadsFromPanels, genLoadsSign, genStaleLoads } from '../src/ext/losses.js';
import { sizeGenerator } from '../src/net/sources.js';
import { buildNetModel, normalizeNet } from '../src/net/model.js';
import { scAnalyze, panelNetSc } from '../src/net/shortcircuit.js';
import { runLoadFlow } from '../src/net/loadflow.js';
import { dimensionProject, applyDimension } from '../src/net/dimension.js';
import { assignBusway } from '../src/ext/busbar.js';
import { electricalReport } from '../src/elreport.js';
import { fireFindings, safetyCategory } from '../src/rules/fire.js';

const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel), `${msg} ${a} ≈ ${b}`);
const c = (no, desc, kind, phase, P, cos, L, cable, S, x = {}) => ({ no, desc, kind, phase, P, cos, L, cable, S, curve: 'B', In: 0, rcd: kind !== 'motor', rcdIdn: 30, rcdType: 'A', ...x });
const pano = (name, parent, cable, S, L, circuits, x = {}) => ({ ...newPanel(), name, parent, ks: 1, Icn: 25, feeder: { cable, S, L, mat: 'Cu' }, circuits, ...x });
const BARA = { id: 'BK-1250', name: 'Bara kanalı 1250 A', mat: 'Cu', In: 1250, R20: 0.035, X: 0.02, Rpe: 0.05, Icw: 50, tcw: 1, Ipk: 105 };
const M = (i) => `M${String(i).padStart(2, '0')}`;
const dukkan = () => [c('1', 'Vitrin aydınlatma', 'aydinlatma', 'L1', 1.5, 0.95, 18, 'N2XH 3x2,5', 2.5), c('2', 'Priz', 'priz', 'L2', 2, 0.9, 15, 'N2XH 3x2,5', 2.5), c('3', 'Kasa priz', 'priz', 'L3', 1.5, 0.9, 12, 'N2XH 3x2,5', 2.5), c('4', 'Klima', 'diger', '3F', 5, 0.9, 20, 'N2XH 5x4', 4, { curve: 'C' })];
const ana = (name) => pano(name, '', '', 240, 15, [], { supply: 'trafo', Icn: 50, ks: 0.8, mainKind: 'MCCB', feeder: { cable: 'N2XH 4x240+120', S: 240, Spe: 120, L: 15, mat: 'Cu', n: 6 } });
const FE = 'NHXMH FE180 ';
const kac = (S, Spe, L) => ({ feeder: { cable: `${FE}4x${S}+${Spe}`, S, Spe, L, mat: 'Cu', fireClass: 'FE180' } });
function avm(dolu = dukkan) {
  const Q = { cur: 0, ext: {}, source: { Sr: 1600, uk: 6, Pk: 14, SkQ: 500, Ur: 400, c: 1.1 }, list: [ana('ADP-A1'), ana('ADP-A2'), ana('ADP-B1'), ana('ADP-B2')] };
  for (const b of ['A', 'B']) { const k = pano(`KOL-${b}`, `ADP-${b}1`, 'NYY 5x16', 16, 60, [], { ks: 0.7, Icn: 50 }); Q.list.push(k); assignBusway(k, null, BARA); }
  for (let i = 1; i <= 60; i++) Q.list.push(pano(M(i), i <= 30 ? 'KOL-A' : 'KOL-B', 'N2XH 5x16', 16, 10 + (i % 5) * 4, dolu(), { ks: 0.8 }));
  for (const b of ['A', 'B']) Q.list.push(pano(`ORTAK-${b}`, `ADP-${b}2`, 'N2XH 5x50', 50, 40, [c('1', 'Genel aydınlatma', 'aydinlatma', '3F', 12, 0.95, 60, 'N2XH 5x6', 6), c('2', 'Yürüyen merdiven', 'motor', '3F', 11, 0.85, 40, 'N2XH 5x6', 6, { eta: 0.9, start: 'VFD', curve: 'C' })]));
  Q.list.push(pano('EV', 'ADP-B2', '', 240, 50, Array.from({ length: 20 }, (_, i) => c(String(i + 1), `Şarj ünitesi ${i + 1}`, 'diger', '3F', 11, 1, 20 + i, 'N2XH 5x6', 6, { curve: 'C', rcdType: 'B' })), { ks: 0.5, mainKind: 'MCCB', feeder: { cable: 'N2XH 4x120+70', S: 120, Spe: 70, L: 50, mat: 'Cu' } }));
  const fe = (r) => ({ ...r, fireClass: 'FE180' }), fan = (k) => fe(c(String(k), `Duman tahliye fanı ${k}`, 'motor', '3F', 22, 0.86, 40, `${FE}4x25`, 25, { eta: 0.93, kst: 7, start: 'YD', curve: 'D' }));
  Q.list.push(pano('ACIL', 'ADP-A2', '', 150, 30, [], { mainKind: 'MCCB', Icn: 36, feeder: { ...kac(150, 70, 30).feeder, n: 2 } }), pano('DUMAN', 'ACIL', '', 95, 50, [1, 2, 3].map(fan), kac(95, 50, 50)),
    pano('YANGIN', 'ACIL', '', 70, 40, [fe(c('1', 'Yangın pompası', 'motor', '3F', 45, 0.86, 20, `${FE}4x50`, 50, { eta: 0.93, kst: 7, start: 'YD', curve: 'D' })), fe(c('2', 'Jokey pompa', 'motor', '3F', 3, 0.82, 20, `${FE}4x4`, 4, { eta: 0.85, kst: 6, curve: 'D' }))], kac(70, 35, 40)),
    pano('ACIL-AYD', 'ACIL', '', 10, 25, [fe(c('1', 'Kaçış yolu aydınlatması', 'aydinlatma', 'L1', 0.8, 0.95, 60, `${FE}3x4`, 4)), fe(c('2', 'Panik önleyici aydınlatma', 'aydinlatma', 'L2', 0.6, 0.95, 60, `${FE}3x4`, 4))], kac(10, 10, 25)));
  return Q;
}
const tr = (id, bus) => ({ id, kind: 'mvtrafo', name: id, bus, earthing: 'TN-S', params: { SkQmax: 500, Sr: 1600, uk: 6, Pk: 14 } });
const agVerisi = () => normalizeNet({ grid: { earthing: 'TN-S' }, system: 'TN-S', sources: [tr('TRA2', 'ADP-A2'), tr('TRB1', 'ADP-B1'), tr('TRB2', 'ADP-B2'), ...['J1', 'J2'].map((id) => ({ id, kind: 'gen', name: id, bus: 'ACIL', earthing: 'TN-S', params: { Sr: 400, xd2: 12, cosr: 0.8 } }))],
  couplings: [{ id: 'KA', a: 'ADP-A1', b: 'ADP-A2', poles: 4 }, { id: 'KB', a: 'ADP-B1', b: 'ADP-B2', poles: 4 }],
  modes: [{ id: 'N', name: 'Normal', kind: 'normal', sw: {} }, ...[['A1', 'KA'], ['A2', 'KA'], ['B1', 'KB'], ['B2', 'KB']].map(([x, k]) => ({ id: `T${x}`, name: `TR${x} devre dışı`, kind: 'coupling', sw: { [`M:ADP-${x}`]: 'open', [`Q:${k}`]: 'closed' } })),
    { id: 'J', name: 'Jeneratör', kind: 'emergency', allowParallel: true, sw: { 'Q:J1': 'closed', 'Q:J2': 'closed', 'B:ADP-A2/→ACIL': 'open' } }] });

let P, W, doc, sonHost;
before(() => { try { sonHost = getHost(); } catch { sonHost = null; } });
after(() => { setPanelNet(null); setPanelSc(null); if (sonHost) setHost(sonHost); });
const ad = (n) => P.list.find((p) => p.name === n);
const hesap = () => computeProject(P.list, P.source);
const kisa = () => scAnalyze(buildNetModel({ project: P, net: doc.net }));
const boyut = () => { const D = dimensionProject(P, { sc: kisa, net: doc.net }); applyDimension(P, D); return D.changes.map((x) => `${x.pano}/${x.no}`); };
const akis = (id, m = hesap()) => runLoadFlow({ M: buildNetModel({ project: P, net: doc.net }), mode: doc.net.modes.find((x) => x.id === id), panelRes: m });
const kva = (lf, id) => [...lf.S.sources.values()].find((s) => s.name === id || s.id === id)?.kVA ?? 0;
function kur(proje = avm(), net = agVerisi()) {
  P = proje; W = cizim(); doc = W.doc; doc.units = 5; doc.net = net; setPanelDemand(null); setPanelNet(() => doc.net); setPanelSc((list, src) => panelNetSc(list, src, doc.net));
  for (const l of ['E-PRIZ', 'E-AYDINLATMA', 'E-PANO']) doc.addLayer(l, '#ff0000');
  setHost({ ...getHost(), app: W.app, editor: W.ed, renderer: W.app.renderer, get doc() { return doc; }, modelDoc: doc, project: () => P, saveProject() {}, unitMm: () => 10, toast() {}, renderLayers() {} });
}
const adlandir = (from, to) => renamePanel({ project: () => P, doc, pn: ad(from), to });
/** Kiracıya yazılan metraj ve maliyet: pano sütunlarının toplamı genel toplamdır */
function kiraci(d = doc, list = P.list) {
  const C = costQuantities(list, d, P.source), map = Object.fromEntries(C.rows.map((r) => [r.key, { list: 0, poz: r.unit }])), lists = [{ name: 'L', currency: 'TRY', items: [...new Set(C.rows.map((r) => r.unit))].map((u) => ({ poz: u, desc: u, unit: u, price: 10.01 })) }];
  const T = computeCost(C.rows, normalizeState({ lists, map }), C); assert.equal(T.counts.mapped, C.rows.length); near(T.byPanel.reduce((s, p) => s + p.amount, 0), T.subtotal, 1e-9, 'kiracı payları toplamı');
  for (const r of C.rows) near(Object.values(r.byPanel).reduce((s, q) => s + q, 0), r.qty, 1e-9, r.item);
  return new Map(T.byPanel.map((p) => [p.panel, p.amount]));
}
/** Aynı değeri gösteren yerler birbiriyle uyuşur: PANO, METRAJ, MALIYET, BOYUTLANDIR, KISADEVRE, YUKAKISI */
function tutarli(where, d = null) {
  const m = hesap(), M0 = buildNetModel({ project: P, net: doc.net }), B = projectBoq(P.list, d, P.source), C = costQuantities(P.list, d, P.source), R0 = scAnalyze(M0, { settings: { motors: 'off' } });
  assert.deepEqual(M0.issues, [], where);
  assert.deepEqual(B.rows.map((r) => [r.item, r.qty]).sort(), C.rows.map((r) => [r.item, r.qty]).sort(), `${where}: METRAJ = MALIYET`);
  near(B.rows.filter((r) => r.unit === 'm').reduce((s, r) => s + r.qty, 0), P.list.reduce((s, p) => s + (+p.feeder.L || 0) * (p.feeder.n || 1) + p.circuits.reduce((q, r) => q + (+r.L || 0) * (r.n || 1), 0), 0), 1e-6, `${where}: hat boyu`);
  for (const p of P.list) {
    const r = m.get(p.name);
    for (const k of P.list.filter((x) => x.parent === p.name)) near(r.rows.find((x) => x.no === '→' + k.name).P, m.get(k.name).Pt, 2e-3, `${where}: ${p.name} → ${k.name}`);
    near(r.Ik3 * 1000, R0.buses.find((b) => b.id === `P:${p.name}`).Ik3max, 1e-4, `${where}: ${p.name} Ik3`);
  }
  const D = dimensionProject(P, { checkOnly: true, sc: kisa, net: doc.net });
  for (const r of D.rows) { const x = m.get(r.pano).rows[r.index]; near(r.criteria.c4.pct ?? 0, x.pct ?? 0, 1e-9, `${where}: ${r.pano}/${r.no} %e`); }
  for (const q of doc.net.modes) assert.ok(akis(q.id, m).converged, `${where}: yük akışı ${q.id}`);
  return m;
}
const durum = (n, m = hesap()) => panelStatus(ad(n), m.get(n)).status;

test('AVM: talep, kuplaj ve jeneratör modlarında kaynak yükleri el hesabıyla aynı; bütün panolar uygun', () => {
  kur(); const m = tutarli('ilk'), Pk = 1.5 + 2 + 1.5 + 5, acil = 3 * 22 / 0.93 + 45 / 0.93 + 3 / 0.85 + 1.4;
  near(m.get('M07').Pt, 0.8 * Pk, 1e-9); near(m.get('KOL-A').Pt, 0.7 * 30 * 0.8 * Pk, 1e-6); near(m.get('EV').Pt, 0.5 * 220, 1e-9); near(m.get('ACIL').Pt, acil, 1e-4);
  near(m.get('ADP-B2').Pt, 0.8 * (110 + 12 + 11 / 0.9), 1e-4);
  for (const p of P.list) assert.equal(durum(p.name, m), 'ok', p.name);
  const n = akis('N', m), a = akis('TA2', m), j = akis('J', m), top = (lf) => ['TRB1', 'TRB2'].reduce((s, x) => s + kva(lf, x), 0);
  assert.equal(kva(a, 'TRA2'), 0); near(top(a), top(n), 1e-3, 'A bloğundaki arıza B bloğunu değiştirmez');
  near(kva(j, 'J1') + kva(j, 'J2'), Math.hypot(acil, 3 * 22 / 0.93 * Math.tan(Math.acos(0.86)) + 45 / 0.93 * Math.tan(Math.acos(0.86)) + 3 / 0.85 * Math.tan(Math.acos(0.82)) + 1.4 * Math.tan(Math.acos(0.95))), 0.02, 'jeneratör yükü');
});

test('güvenlik panolarının beslemesi de yangına dayanıklı olmalı: yalnız güvenlik servisi besleyen pano ve panik önleyici aydınlatma sessiz kalmaz', () => {
  kur(); const nere = () => fireFindings(P, hesap()).map((x) => `${x.refs.panel}/${x.refs.circuit ?? ''}`);
  assert.deepEqual(nere(), []);
  for (const n of ['ACIL', 'YANGIN', 'ACIL-AYD', 'DUMAN']) { const f = ad(n).feeder, k = f.fireClass; delete f.fireClass; assert.deepEqual(nere(), [`${n}/`], n); f.fireClass = k; }
  delete ad('ACIL-AYD').circuits[1].fireClass; assert.deepEqual(nere(), ['ACIL-AYD/2'], 'panik önleyici');
  ad('ACIL-AYD').circuits[1].fireClass = 'FE180'; delete ad('YANGIN').feeder.fireClass; ad('YANGIN').safety = 'yok'; assert.deepEqual(nere(), [], 'kullanıcı işareti önceliklidir'); delete ad('YANGIN').safety;
  // karışık yüklü pano algılanmaz (kendi aküsü olan armatürler); yedek satır sonucu değiştirmez
  ad('YANGIN').circuits.push(c('3', 'Yedek', 'diger', '3F', 0, 1, 0, '', 2.5)); assert.deepEqual(nere(), ['YANGIN/']);
  ad('YANGIN').circuits.push(c('4', 'Priz', 'priz', 'L1', 1, 1, 10, 'N2XH 3x2,5', 2.5)); assert.deepEqual(nere(), []);
  // öbür dillerde yazılmış açıklamalar
  for (const [s, id] of [['Sicherheitsbeleuchtung EG', 'acil-aydinlatma'], ['Éclairage de sécurité', 'acil-aydinlatma'], ['Аварийное освещение', 'acil-aydinlatma'], ['إنارة الطوارئ', 'acil-aydinlatma'], ['Bomba contra incendios', 'yangin-pompasi'], ['消防泵', 'yangin-pompasi'], ['Oddymianie', 'duman-kontrol'], ['Brandmeldeanlage', 'yangin-alarm'], ['비상조명', 'acil-aydinlatma']]) assert.equal(safetyCategory({ desc: s })?.id, id, s);
  for (const s of ['Beleuchtung', 'Éclairage', 'Освещение', 'Pompa', 'Aufzug 1', '照明', 'Panik butonu']) assert.equal(safetyCategory({ desc: s }), null, s);
});

test('jeneratör listesi pano ve devre adlarını izler: yeniden adlandırılan pano "silinmiş", silinen devre adsız görünmez', () => {
  kur(); const L = () => P.ext.losses.gen.loads, eski = () => genStaleLoads(L(), P.list, hesap()), loads = genLoadsFromPanels(P.list, hesap()).filter((l) => /^(ACIL|DUMAN|YANGIN)/.test(l.ref)); P.ext.losses = { gen: { loads, from: genLoadsSign(loads) } };
  assert.equal(loads.length, 6); loads[1].name = 'Elle yazılan ad';
  adlandir('ACIL-AYD', 'E-AYD'); adlandir('DUMAN', 'SMK');
  assert.deepEqual(eski(), []); assert.deepEqual(L().map((l) => l.ref), ['SMK/1', 'SMK/2', 'SMK/3', 'YANGIN/1', 'YANGIN/2', 'E-AYD']);
  assert.match(L()[0].name, /^SMK\/1 Duman/); assert.equal(L()[1].name, 'Elle yazılan ad'); assert.match(L()[5].name, /^E-AYD diğer/);
  // iki pano adını değiştirir: yük adıyla birlikte gider
  adlandir('SMK', 'X'); adlandir('YANGIN', 'SMK'); adlandir('X', 'YANGIN'); assert.deepEqual(eski(), []); assert.match(L()[3].name, /^SMK\/1 Yangın pompası/);
  const s = ad('YANGIN'), iz = circuitTracker(() => P, s, () => doc); s.circuits.splice(2, 1); iz(); assert.deepEqual(eski(), [{ name: 'YANGIN/3 Duman tahliye fanı 3', from: 22, to: null }]);
  s.circuits[0].no = '9'; iz(); assert.match(L()[0].name, /^YANGIN\/9 Duman/);
});

test('değişiklikler: restoran, düşen jeneratör, 22 kW şarj, B bloğuna ayrı abonelik; her adımda pencereler uyuşur', async () => {
  kur(); let m = hesap(); const b0 = kiraci();
  // M12 restoran olur: 90 kW; boyutlandırma yalnız yetersiz hatları değiştirir
  ad('M12').circuits = [c('1', 'Aydınlatma', 'aydinlatma', '3F', 6, 0.95, 20, 'N2XH 5x2,5', 2.5), c('2', 'Fırın', 'diger', '3F', 45, 1, 20, 'N2XH 5x16', 16, { curve: 'C' }), c('3', 'Ocak', 'diger', '3F', 30, 1, 20, 'N2XH 5x10', 10, { curve: 'C' }), c('4', 'Davlumbaz', 'diger', '3F', 9, 0.9, 20, 'N2XH 5x4', 4, { curve: 'C' })]; ad('M12').ks = 1;
  m = tutarli('restoran'); near(m.get('M12').Pt, 90, 1e-9); near(m.get('KOL-A').Pt, 0.7 * (29 * 8 + 90), 1e-6); assert.equal(durum('KOL-A', m), 'bad');
  assert.ok(boyut().includes('KOL-A/→M12')); m = tutarli('restoran, boyutlandı'); for (const n of ['M12', 'KOL-A', 'ADP-A1']) assert.equal(durum(n, m), 'ok', n);
  assert.ok(ad('M12').feeder.S >= 50); const b1 = kiraci(); for (const [k, v] of b0) if (!['M12', 'KOL-A', 'ADP-A1'].includes(k)) near(b1.get(k), v, 1e-9, `${k} payı değişmez`);
  // bir jeneratör düşer: kalan ünite bütün güvenlik yükünü taşır, paylaşım biter
  const iki = akis('J', m), n1 = structuredClone(doc.net); n1.sources = n1.sources.filter((s) => s.id !== 'J2'); const ikiIk = m.get('ACIL').Ik1min; doc.net = n1; m = tutarli('tek jeneratör');
  near(kva(akis('J', m), 'J1'), kva(iki, 'J1') + kva(iki, 'J2'), 0.01); assert.ok(m.get('ACIL').Ik1min < ikiIk, 'tek ünitede arıza akımı küçülür');
  const G = genLoadsFromPanels(P.list, m).filter((l) => /^(ACIL|DUMAN|YANGIN)/.test(l.ref)); assert.ok(sizeGenerator({ loads: G }).step.Sstart > 0);
  // şarj üniteleri 22 kW: yük yönetimi (ks 0,5) kalır
  for (const x of ad('EV').circuits) x.P = 22; m = tutarli('22 kW'); near(m.get('EV').Pt, 220, 1e-9); assert.equal(durum('ADP-B2', m), 'bad');
  boyut(); m = tutarli('22 kW, boyutlandı'); for (const n of ['EV', 'ADP-B2']) assert.equal(durum(n, m), 'ok', n); near(kva(akis('TB1', m), 'TRB2'), kva(akis('N', m), 'TRB1') + kva(akis('N', m), 'TRB2'), 0.02);
  // B bloğu kendi aboneliğini alır: TRB1 yerine şebeke bağlantısı; A bloğunun sonuçları değişmez, B'nin arıza akımı girilen güçten gelir
  const a0 = m.get('M07').Ik3, n2 = structuredClone(doc.net), i = n2.sources.findIndex((s) => s.id === 'TRB1'); n2.sources[i] = { id: 'TRB1', kind: 'grid', name: 'B bloğu aboneliği', bus: 'ADP-B1', earthing: 'TN-S', params: { SkQmax: 20, SkQmin: 12, Un: 400 } }; doc.net = normalizeNet(n2);
  m = tutarli('B aboneliği'); assert.equal(m.get('M07').Ik3, a0); near(kisa().perMode.get('N').max.buses.get('P:ADP-B1').Ik3, 20e6 / (Math.sqrt(3) * 400), 0.01, 'Ik = SkQ / (√3·Un)');
  assert.ok((await electricalReport(P.list, {}, P.source)).length > 5000);
});

// ---- plan ----
const ins = (name, x, y, layer) => { ensureSymbolBlock(doc, name); ensureAttdefs(doc, name); return { type: 'INSERT', layer, colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 30, yScale: 30, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 }; };
function autodevre(ids, n) {
  const pn = ad(n), start = panelLocation(doc, n), { items } = loadItems(doc, ids, { VC_SPOT: 100, VC_PRIZ_TOPRAKLI: 300 });
  const plan = planCircuits(items, start, { limits: { aydinlatma: { maxCount: 10 }, priz: { maxCount: 3 } } }), u = usedNumbers(doc, pn, n, new Set(items.map((i) => i.id)));
  circuitNumbers(suggestStartNo(doc, pn, n), plan.length, (k) => u.hard.has(k) || u.soft.has(k)).forEach((k, i) => { plan[i].no = k; });
  const out = autoCircuitChanges(doc, plan, { pano: n, start, newId: newItemId, textHeight: 10, rowOf: (a, k) => ad(a)?.circuits.find((r) => String(r.no) === String(k)) || null });
  commitWithPanels({ project: () => P, saveProject() {} }, doc, 'AUTODEVRE', out.changes, [n, ...out.oldPanos].filter((q) => ad(q)), (pns) => { for (const p of pns) { const r = syncPanel(p, doc, 0.01, { autoPhase: true, panels: P.list.map((q) => q.name) }); if (p === pn) applyCircuitKinds(p, plan, r.added); } });
  return out.emptied;
}
const yukler = (ids) => ids.filter((id) => doc.items.has(id) && isLoadSymbol(doc.items.get(id).e));
const panosu = (n, ad0) => [...doc.items.entries()].filter(([, i]) => i.e.type === 'INSERT' && i.e.name === ad0 && getAttr(i.e, 'PANO') === n).map(([id]) => id);

test('ikinci trafonun aşırı yükü proje trafosununki gibi söylenir: normal bağlantı, TRB1 devre dışı modu ve kapalı kuplaj', () => {
  kur(); const trafo = () => panelStatus(ad('ADP-B2'), hesap().get('ADP-B2')).level.filter((x) => /TRAFO/.test(x.code)), kod = () => trafo().map((x) => x.code), T = doc.net.sources.find((s) => s.id === 'TRB2').params, Sr = (v) => Object.assign(T, { Sr: v, Pk: v / 100 });
  // el hesabı: TRB2 normalde yalnız ADP-B2'yi, TRB1 devre dışıyken kuplajla ADP-B1'i de (30 kiracı) taşır; görünür güçler pano cos φ'siyle toplanır
  const P2 = 0.8 * (110 + 12 + 11 / 0.9), P1 = 0.8 * 0.7 * 30 * 0.8 * 10, m = hesap(), S2 = P2 / m.get('ADP-B2').cos, S1 = P1 / m.get('ADP-B1').cos;
  near(m.get('ADP-B2').trafo.P, P2, 1e-4); near(m.get('ADP-B2').trafo.S, S2, 1e-4); near(P1 + P2, 241.778, 1e-5); assert.deepEqual(kod(), []);
  Sr((P1 + P2 + S1 + S2) / 2); assert.deepEqual(kod(), ['PNL.TRAFOQ'], 'modda yalnız görünür güç aşar'); Sr((S1 + S2) * 1.01); assert.deepEqual(kod(), []);
  Sr(200); assert.deepEqual(kod(), ['PNL.TRAFO'], 'normalde 107 kW yeter, TRB1 devre dışıyken 242 kW aşar'); assert.match(trafo()[0].text, /TRB1 devre dışı/); assert.equal(durum('ADP-B2'), 'bad'); assert.ok(akis('TB1').issues.some((q) => q.code === 'sourceOverload')); assert.ok(!akis('N').issues.some((q) => q.code === 'sourceOverload'));
  // kuplaj normalde kapalı: 1600 + 200 kVA birlikte yeter, ama TRB1 devre dışıyken TRB2 yine tek başınadır
  const k = doc.net.couplings.find((x) => x.id === 'KB'); k.normal = 'closed'; assert.deepEqual(kod(), ['PNL.TRAFO']);
  // yedekleme modları yoksa yalnız normal bağlantı: açık kuplajda TRB2 yalnız ADP-B2'yi taşır, kapalı kuplajda güçler toplanır
  doc.net.modes = doc.net.modes.filter((x) => x.kind === 'normal'); assert.deepEqual(kod(), []); near(hesap().get('ADP-B2').trafo.Sr, 1800, 1e-9); k.normal = 'open';
  Sr((P2 + S2) / 2); assert.deepEqual(kod(), ['PNL.TRAFOQ']); Sr(100); assert.deepEqual(kod(), ['PNL.TRAFO']); k.normal = 'closed'; assert.deepEqual(kod(), []); k.normal = 'open';
  P.source.Sr = ''; assert.deepEqual(kod(), ['PNL.TRAFO'], 'proje trafosu girilmese de'); T.Sr = null; assert.deepEqual(kod(), [], 'güç girilmemişse uydurulmaz');
});

test('60 kiracı planı, sayaçlar ve 40 pafta: iki dükkân birleşir, kiracı numaraları kayar; plan, cetvel, kiracı metrajı ve dosyalar uyuşur', async () => {
  kur(avm(() => [])); const yer = {};
  for (let i = 1; i <= 60; i++) {
    const x = ((i - 1) % 10) * 1200, y = Math.floor((i - 1) / 10) * 1200, p = ins('VC_TALI_PANO', x, y, 'E-PANO'), s = ins('VC_SAYAC', x, y + 60, 'E-PANO'); tagPanel(doc, p, M(i)); tagPanel(doc, s, M(i));
    yer[i] = doc.addEntities('dükkân', [p, s, ...[[200, 200], [500, 200], [200, 500], [500, 500]].map(([a, b]) => ins('VC_SPOT', x + a, y + b, 'E-AYDINLATMA')), ...[[100, 100], [300, 100], [600, 100]].map(([a, b]) => ins('VC_PRIZ_TOPRAKLI', x + a, y + b, 'E-PRIZ'))]); autodevre(yukler(yer[i]), M(i));
  }
  for (let i = 1; i <= 40; i++) W.go('-LAYOUT', 'N', `P${String(i).padStart(2, '0')}`); W.app.setLayout(-1); // paftanın kendi geri alma geçmişi var
  const paftalar = doc.layouts.length; assert.ok(paftalar >= 40);
  const uyus = (w) => { const m = tutarli(w, doc); assert.deepEqual(scheduleDrift(doc, P.list, { unitM: 0.01 }), [], w); assert.deepEqual(labelDrift(doc, P.list), [], w); return m; };
  let m = uyus('plan'); near(m.get('M33').Pt, 0.8 * (0.4 + 0.9), 1e-6); const sayac = () => projectBoq(P.list, doc).rows.find((r) => r.item === 'Sayaç')?.qty; assert.equal(sayac(), 60);
  const once = kiraci(); assert.ok(once.get('M05') > 0);
  // M05 ile M06 birleşir: yükler M05'e geçer, M06'nın panosu ve sayacı kalkar
  const bos = autodevre([...yukler(yer[5]), ...yukler(yer[6])], 'M05'); for (const k of bos) { const [n, no] = k.split('/'); ad(n).circuits = ad(n).circuits.filter((r) => String(r.no) !== no); }
  doc.deleteIds('pano', [...panosu('M06', 'VC_TALI_PANO'), ...panosu('M06', 'VC_SAYAC')]); assert.deepEqual(ad('M06').circuits, []);
  removePanel({ project: () => P, doc, pn: ad('M06') }); m = uyus('birleşme'); near(m.get('M05').Pt, 2 * 0.8 * 1.3, 1e-6); near(m.get('KOL-A').Pt, 0.7 * 30 * 0.8 * 1.3, 1e-6); assert.equal(sayac(), 59); assert.ok(!kiraci().has('M06'));
  W.go('U'); assert.ok(ad('M06')); W.go('REDO'); assert.ok(!ad('M06'));
  // numaralar kayar: M07 → M06 … M60 → M59; her kiracının metrajı yeni adıyla gider
  const b1 = kiraci(), ik = hesap().get('M40').Ik3; for (let i = 7; i <= 60; i++) adlandir(M(i), M(i - 1)); m = uyus('yeni numara'); const b2 = kiraci();
  assert.deepEqual([...b2].filter(([k]) => /^M\d/.test(k)), [...b1].filter(([k]) => /^M\d/.test(k)).map(([k, v]) => [+k.slice(1) > 6 ? M(+k.slice(1) - 1) : k, v])); assert.equal(m.get('M39').Ik3, ik); assert.equal(panosu('M60', 'VC_SAYAC').length, 0);
  for (let i = 0; i < 54; i++) W.go('U'); assert.ok(ad('M60') && !ad('M06')); uyus('geri'); for (let i = 0; i < 54; i++) W.go('REDO'); uyus('yinele');
  // kaydet / aç, DXF
  const Q = projectBoq(P.list, doc, P.source).rows, { obj } = decodeVcad(encodeVcad(doc.toNative({ panels: P })).data), d2 = new CadDocument(); d2.loadNative(obj, 'x.vcad');
  assert.deepEqual(projectBoq(obj.panels.list, d2, obj.panels.source).rows, Q); assert.deepEqual(d2.net, doc.net); assert.equal(d2.layouts.length, paftalar); assert.deepEqual([...kiraci(d2, obj.panels.list)], [...b2]);
  assert.deepEqual(obj.panels.list.map((p) => panelCsv(p, obj.panels.list, obj.panels.source)), P.list.map((p) => panelCsv(p, P.list, P.source)));
  validate(doc); const d3 = await dxfRoundtrip(doc); assert.deepEqual(projectBoq(P.list, d3, P.source).rows, Q); assert.deepEqual(scheduleDrift(d3, P.list, { unitM: 0.01 }), []); assert.equal(d3.layouts.length, paftalar);
});
