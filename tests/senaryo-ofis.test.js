// Uçtan uca ofis kulesi: 12 kat, otopark, iki trafo ve kuplaj, jeneratör, bara kanalı kolon, KGK, 40 şarj ünitesi, sürücülü soğutma grupları; sonra gerçek projelerdeki değişiklikler.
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
import { ensureAttdefs, setAttr, tagPanel, isLoadSymbol, panelLocation, syncPanel } from '../src/electrical.js';
import { loadItems, planCircuits, usedNumbers, circuitNumbers, suggestStartNo, autoCircuitChanges, applyCircuitKinds, commitWithPanels, scheduleDrift } from '../src/autocircuit.js';
import { labelDrift, labelUpdates } from '../src/routelabel.js';
import { newPanel, computeProject, computePanel, panelStatus, rowIssues, panelEntities, riserEntities, panelCsv, setPanelNet, setPanelSc, setPanelDemand } from '../src/panel.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities, rowKey } from '../src/boqcost.js';
import { genLoadsFromPanels, genStaleLoads } from '../src/ext/losses.js';
import { networkLosses, fillDefaults as lossDefaults } from '../src/losses.js';
import { sizeGenerator } from '../src/net/sources.js';
import { buildNetModel, normalizeNet } from '../src/net/model.js';
import { scAnalyze, panelNetSc } from '../src/net/shortcircuit.js';
import { runLoadFlow, solveLoadFlow } from '../src/net/loadflow.js';
import { solveLoadFlowY } from '../src/net/lfybus.js';
import { fromLfNetwork, solveUnbalanced } from '../src/net/unbal.js';
import { dimensionProject, applyDimension } from '../src/net/dimension.js';
import { assignBusway } from '../src/ext/busbar.js';
import { revisionImpact } from '../src/revimpact.js';
import { electricalReport } from '../src/elreport.js';

const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel), `${msg} ${a} ≈ ${b}`);
const c = (no, desc, kind, phase, P, cos, L, cable, S, x = {}) => ({ no, desc, kind, phase, P, cos, L, cable, S, curve: 'B', In: 0, rcd: kind !== 'motor', rcdIdn: 30, rcdType: 'A', ...x });
const pano = (name, parent, cable, S, L, circuits, x = {}) => ({ ...newPanel(), name, parent, ks: 1, Icn: 25, feeder: { cable, S, L, mat: 'Cu' }, circuits, ...x });
const BARA = { id: 'BK-1600', name: 'Bara kanalı 1600 A', mat: 'Cu', In: 1600, R20: 0.03, X: 0.02, Rpe: 0.05, Icw: 50, tcw: 1, Ipk: 105 };
const KAT = Array.from({ length: 12 }, (_, i) => `K${i + 1}`);
const kat = () => [c('1', 'DALI grubu 1', 'aydinlatma', 'L1', 1.2, 0.95, 25, 'N2XH 3x2,5', 2.5), c('2', 'DALI grubu 2', 'aydinlatma', 'L2', 1.2, 0.95, 30, 'N2XH 3x2,5', 2.5), c('3', 'Priz', 'priz', 'L3', 2.5, 0.9, 20, 'N2XH 3x2,5', 2.5), c('4', 'Fan coil', 'diger', '3F', 6, 0.85, 25, 'N2XH 5x4', 4, { curve: 'C' })];
const ana = (name) => pano(name, '', '', 240, 15, [], { supply: 'trafo', Icn: 50, ks: 0.8, feeder: { cable: 'N2XH 4x240+120', S: 240, Spe: 120, L: 15, mat: 'Cu', n: 4 } });
const surucu = { eta: 0.95, curve: 'C', start: 'VFD' };
function ofis(katlar = kat) {
  const P = { cur: 0, ext: {}, source: { Sr: 1250, uk: 6, Pk: 11, SkQ: 500, Ur: 400, c: 1.1 }, list: [
    ana('ADP-A'), ana('ADP-B'), pano('KOLON', 'ADP-A', 'NYY 5x16', 16, 48, [], { ks: 0.8, Icn: 50 }), ...KAT.map((n) => pano(n, 'KOLON', 'N2XH 5x16', 16, 5, katlar())),
    pano('EV', 'ADP-B', '', 240, 40, Array.from({ length: 40 }, (_, i) => c(String(i + 1), `Şarj ünitesi ${i + 1}`, 'diger', '3F', 11, 1, 30 + i, 'N2XH 5x6', 6, { curve: 'C', rcdType: 'B' })), { ks: 0.3, feeder: { cable: 'N2XH 4x240+120', S: 240, Spe: 120, L: 40, mat: 'Cu' } }),
    pano('CHL', 'ADP-B', 'N2XH 5x185', 185, 60, [c('1', 'Soğutma grubu 1', 'motor', '3F', 110, 0.95, 20, 'N2XH 5x120', 120, surucu), c('2', 'Soğutma grubu 2', 'motor', '3F', 110, 0.95, 25, 'N2XH 5x120', 120, surucu)]),
    pano('ACIL', 'ADP-A', 'N2XH 5x50', 50, 30, [c('1', 'Yangın pompası', 'motor', '3F', 37, 0.86, 40, 'NHXMH 5x35', 35, { eta: 0.93, kst: 7, curve: 'D' }), c('2', 'Acil aydınlatma', 'aydinlatma', 'L1', 1, 0.95, 40, 'NHXMH 3x4', 4)]),
    pano('KGK', 'ACIL', 'N2XH 5x25', 25, 12, [c('1', 'Sunucu', 'diger', '3F', 15, 0.95, 20, 'N2XH 5x6', 6, { curve: 'C' })]),
  ] };
  assignBusway(ad(P, 'KOLON'), null, BARA);
  return P;
}
const ad = (P, n) => P.list.find((p) => p.name === n);
const agVerisi = () => normalizeNet({ grid: { earthing: 'TN-S' }, sources: [{ id: 'TR2', kind: 'mvtrafo', bus: 'ADP-B', earthing: 'TN-S', params: { SkQmax: 500, Sr: 1250, uk: 6, Pk: 11 } }, { id: 'JEN', kind: 'gen', bus: 'ACIL', earthing: 'TN-S', params: { Sr: 200 } }],
  couplings: [{ id: 'KUP', a: 'ADP-A', b: 'ADP-B', poles: 4 }],
  modes: [{ id: 'N', name: 'Normal', kind: 'normal', sw: {} }, { id: 'K', name: 'Kuplaj kapalı', kind: 'parallel', allowParallel: true, active: false, sw: { 'Q:KUP': 'closed' } }, { id: 'T1', name: 'TR2 devre dışı', kind: 'coupling', sw: { 'M:ADP-B': 'open', 'Q:KUP': 'closed' } }, { id: 'T2', name: 'TR1 devre dışı', kind: 'coupling', sw: { 'M:ADP-A': 'open', 'Q:KUP': 'closed' } }, { id: 'J', name: 'Jeneratör', kind: 'emergency', active: false, sw: { 'Q:JEN': 'closed', 'B:ADP-A/→ACIL': 'open' } }] });
const mod = (N, id, on = true) => { N.modes.find((m) => m.id === id).active = on; };

let P, N, W, doc, sonHost;
before(() => { try { sonHost = getHost(); } catch { sonHost = null; } });
after(() => { setPanelNet(null); setPanelSc(null); if (sonHost) setHost(sonHost); });
function hesap(proje = ofis(), net = agVerisi()) { P = proje; N = net; setPanelDemand(null); setPanelNet(() => N); setPanelSc((list, src) => panelNetSc(list, src, N)); return computeProject(P.list, P.source); }
const kisa = () => scAnalyze(buildNetModel({ project: P, net: N }));
const bus = (R, n) => R.buses.find((b) => b.id === `P:${n}`);
/** Aynı değeri gösteren yerler birbiriyle uyuşur: PANO, METRAJ, MALIYET, BOYUTLANDIR, KISADEVRE, YUKAKISI */
function tutarli(where, d = null) {
  const m = computeProject(P.list, P.source), B = projectBoq(P.list, d, P.source), C = costQuantities(P.list, d, P.source), R = kisa(), R0 = scAnalyze(buildNetModel({ project: P, net: N }), { settings: { motors: 'off' } });
  assert.deepEqual(B.rows.map((r) => [r.item, r.qty]).sort(), C.rows.map((r) => [r.item, r.qty]).sort(), `${where}: METRAJ = MALIYET`);
  near(B.rows.filter((r) => r.unit === 'm').reduce((s, r) => s + r.qty, 0), P.list.reduce((s, p) => s + (+p.feeder.L || 0) * (p.feeder.n || 1) + p.circuits.reduce((q, r) => q + (+r.L || 0) * (r.n || 1), 0), 0), 1e-6, `${where}: hat boyu`);
  for (const p of P.list) {
    const r = m.get(p.name), b = bus(R, p.name);
    for (const k of P.list.filter((x) => x.parent === p.name)) near(r.rows.find((x) => x.no === '→' + k.name).P, m.get(k.name).Pt, 2e-3, `${where}: ${p.name} → ${k.name}`);
    // PANO Ik3'ü motorsuz yazar ve motor payının üst sınırını ayrıca bildirir (IkMotor): ikisi de KISADEVRE ile karşılaştırılır
    near(r.Ik3 * 1000, bus(R0, p.name).Ik3max, 1e-4, `${where}: ${p.name} Ik3`); assert.ok((r.Ik3 + r.IkMotor) * 1000 >= b.Ik3max * (1 - 1e-4), `${where}: ${p.name} Ik3 ${r.Ik3} + ${r.IkMotor} kA, KISADEVRE ${b.Ik3max / 1000} kA`);
    assert.ok(r.Ik1min <= b.Ik1min * (1 + 1e-6), `${where}: ${p.name} Ik1 min`);
  }
  const D = dimensionProject(P, { checkOnly: true, sc: kisa, net: N });
  for (const r of D.rows) { const x = m.get(r.pano).rows[r.index]; near(r.criteria.c4.pct ?? 0, x.pct ?? 0, 1e-9, `${where}: ${r.pano}/${r.no} %e`); assert.ok(!(r.criteria.c1.status === 'bad' && x.okIz), `${where}: ${r.pano}/${r.no} Iz`); }
  const lf = runLoadFlow({ M: buildNetModel({ project: P, net: N }), panelRes: m }); assert.ok(lf.converged, `${where}: yük akışı`);
  return m;
}

test('ofis: talep, bara kanalının düşümü ve Σ%e el hesabıyla aynı', () => {
  const m = hesap(), Pk = 1.2 * 2 + 2.5 + 6;
  near(m.get('K7').Pt, Pk, 1e-9); near(m.get('KOLON').Pt, 0.8 * 12 * Pk, 1e-6); near(m.get('EV').Pt, 0.3 * 440, 1e-9); near(m.get('CHL').Pt, 220 / 0.95, 1e-9);
  near(m.get('ADP-A').Pt, 0.8 * (0.8 * 12 * Pk + 37 / 0.93 + 1 + 15), 1e-4);
  const k = m.get('KOLON'), tan = Math.tan(Math.acos(k.cos)); near(k.feed.pct, (100 * k.Pt * 1000 * 0.048 * (0.03 + 0.02 * tan)) / 400 ** 2, 1e-6); // R′ = 0,03, X′ = 0,02 mΩ/m, 48 m
  // iki trafonun beslediği modlar etkin: kesin sonuç. Jeneratör modu etkin değil: ACIL'deki KAK'sız pompada otomatik kesme "kontrol edilemedi" (KGK devreleri KAK ile kesilir)
  for (const p of P.list) { const s = panelStatus(p, m.get(p.name)), jen = p.name === 'ACIL'; assert.equal(s.status, jen ? 'unchecked' : 'ok', `${p.name} ${JSON.stringify(s)}`); if (jen) assert.ok(s.level.some((q) => q.code === 'PNL.LOOPUNK' && /JEN/.test(q.text)), p.name); }
  tutarli('ilk');
});

test('kuplaj kapanınca iki trafo paralel çalışır: PANO kesme kapasitesini tek trafonun akımıyla "uygun" göstermez', async () => {
  hesap(); N = null; const zincir = computeProject(P.list, P.source).get('ADP-A').Ik3;
  let m = hesap(); const once = m.get('ADP-A').Ik3;
  // el hesabı: bir kol Z = ZQ + KT·ZT + kablo (15 m, 4 × 240 mm²); ana baralar kuplajla birleşince Z/2
  const zq = 1.1 * 400 ** 2 / 500e6, ZT = 0.06 * 400 ** 2 / 1250e3, RT = 11e3 * 400 ** 2 / 1250e3 ** 2, XT = Math.sqrt(ZT ** 2 - RT ** 2), KT = 0.95 * 1.1 / (1 + 0.6 * XT / (400 ** 2 / 1250e3));
  const kol = (rx, L = 15) => { const xq = rx ? 0.995 * zq : zq / Math.sqrt(1.01); return Math.hypot(0.1 * xq + KT * RT + L / (56 * 960), xq + KT * XT + 0.08 * L / 4000); };
  near(zincir, 1.1 * 400 / (Math.sqrt(3) * kol(true)) / 1000, 1e-4);
  near(once, 1.1 * 400 / (Math.sqrt(3) * kol(true, 0)) / 1000, 2e-3); // TR1 devre dışıyken A'yı TR2 besler (kablosuz bağlı): zincirdekinden büyük
  assert.equal(panelStatus(ad(P, 'ADP-A'), m.get('ADP-A')).status, 'ok');
  mod(N, 'K'); m = tutarli('kuplaj');
  assert.ok(m.get('ADP-A').Ik3 >= 1.1 * 400 / (Math.sqrt(3) * kol(false) / 2) / 1000 * (1 - 1e-3)); assert.ok(m.get('ADP-A').Ik3 < 2.4 * once, 'motor payı küçük');
  for (const n of ['ADP-A', 'ADP-B', 'K1', 'EV']) { const s = panelStatus(ad(P, n), m.get(n)); assert.equal(s.status, 'bad', n); assert.ok(s.level.some((q) => q.code === 'PNL.ICN' && /Kuplaj kapalı/.test(q.text)), n); }
  assert.match(panelCsv(ad(P, 'ADP-A'), P.list, P.source), /Kuplaj kapalı/); assert.ok((await electricalReport(P.list, {}, P.source)).length > 5000);
  // elle girilmiş eski değer: ağın akımına Icn yetmiyorsa "uygun değil" (kaynak verisi tam); tek trafoda zincirdekinden küçük değer "kontrol edilemedi"
  ad(P, 'ADP-A').Ik3 = once; let s = panelStatus(ad(P, 'ADP-A'), computeProject(P.list, P.source).get('ADP-A')); assert.equal(s.status, 'bad'); assert.ok(s.level.some((q) => q.code === 'PNL.ICN'));
  const ag = N; N = null; Object.assign(ad(P, 'ADP-A'), { Ik3: zincir / 2, Icn: 0.98 * zincir }); s = panelStatus(ad(P, 'ADP-A'), computeProject(P.list, P.source).get('ADP-A')); assert.equal(s.status, 'unchecked'); assert.ok(s.level.some((q) => q.code === 'PNL.ICNUNK'));
  Object.assign(ad(P, 'ADP-A'), { Ik3: once, Icn: 50 }); N = ag;
  ad(P, 'ADP-A').Icn = 100; s = panelStatus(ad(P, 'ADP-A'), computeProject(P.list, P.source).get('ADP-A')); assert.equal(s.status, 'ok');
  // sürücülü motorların payı: ILR/IrM = 3, RM/XM = 0,10; ana baralarda iki 110 kW motor (kablo empedansı yok sayılınca) en çok 3·ΣIrM verir
  const mot = kisa().perMode.get('N').max.buses.get('P:CHL'), IrM = 2 * 110e3 / 0.95 / 0.95 / (Math.sqrt(3) * 400); const pay = mot.contrib.find((x) => x.id === 'motors').I; assert.ok(pay > 0.9 * 1.1 * 3 * IrM && pay < 1.1 * 3 * IrM + 1, `${pay} A`);
  // kuplaj ve ek kaynak yoksa sonuç değişmez
  mod(N, 'K', false); N = null; ad(P, 'ADP-A').Ik3 = ''; assert.equal(computeProject(P.list, P.source).get('ADP-A').Ik3, zincir);
});

test('jeneratör modunda en küçük arıza akımı küçülür: PANO otomatik kesmeyi şebeke değeriyle "uygun" göstermez', () => {
  let m = hesap(); ad(P, 'ACIL').circuits.push(c('3', 'Duman tahliye', 'diger', '3F', 100, 0.9, 40, 'NHXMH 5x95', 95, { curve: 'C', In: 200, rcd: false }));
  m = computeProject(P.list, P.source); let r0 = m.get('ACIL').rows[2]; assert.equal(r0.loop, null); assert.equal(r0.loopMiss, 'SRC', 'jeneratör modu hesapta yok: şebekeyle bulunan sonuç kanıt değildir');
  setPanelNet(() => null); setPanelSc(null); r0 = computeProject(P.list, P.source).get('ACIL').rows[2]; assert.equal(r0.loop.ok, true); setPanelNet(() => N); setPanelSc((list, src) => panelNetSc(list, src, N)); // yalnız şebeke
  mod(N, 'J'); m = tutarli('jeneratör'); const r1 = m.get('ACIL').rows[2], X = 0.12 * 400 ** 2 / 200e3; // x″d = %12, 200 kVA
  // Zs = (2·Z1 + Z0)/3 = X″·(2 + 0,5)/3 (Z0 = 0,5·x″d, R = 0,15·X), MCCB 200 A, Ii = 10·In → Ia = 1,2 · 2000 = 2400 A
  const KG = 1.1 / (1 + 0.12 * 0.6); near(m.get('ACIL').Ze, KG * (2.5 / 3) * X * Math.hypot(1, 0.15) * (230 * Math.sqrt(3) / 400), 1e-6); // Ze · Ia = 198 V, hat eklenir
  assert.ok(r0.loop.Zs * 2400 < 230 && r1.loop.Zs * 2400 > 230); assert.equal(r1.loop.ok, false);
  assert.ok(m.get('KGK').Ze > m.get('ACIL').Ze); assert.equal(m.get('K1').Ze, computeProject(P.list, P.source).get('K1').Ze);
});

test('bir trafo devre dışı, kuplaj kapalı: karşı baranın akımı besleyen panonun eşzamanlılığıyla ikinci kez küçülmez (üç çözücü)', () => {
  const m = hesap(); mod(N, 'T1'); const lf = runLoadFlow({ M: buildNetModel({ project: P, net: N }), mode: N.modes.find((x) => x.id === 'T1'), panelRes: m });
  const b = (id) => lf.S.branches.get(id).mag.slice(0, 3), kup = b('K:KUP')[0], top = b('I:TR/ADP-A')[0];
  const kendi = 0.8 * (b('B:ADP-A/→KOLON')[0] + b('B:ADP-A/→ACIL')[0]); assert.ok(Math.abs(top - (kup + kendi)) < 0.03 * top, `${top} ≈ ${kup} + ${kendi}`);
  // en küçük ağ: A barası 10 kW, B barası 10 kW, ks 0,5; kuplaj akımı A'nın ks'siyle çarpılmaz → 5 + 5 kW
  const net = { nodes: [{ id: 'S' }, { id: 'A', ks: 0.5 }, { id: 'B', ks: 0.5 }, { id: 'a' }, { id: 'b' }].map((n) => ({ Un: 400, ...n })), sources: [{ id: 'S', E: 400 / Math.sqrt(3), Z: { re: 0, im: 0 } }],
    branches: [{ id: 'g', a: 'S', b: 'A', kind: 'incomer' }, { id: 'k', a: 'A', b: 'B', kind: 'coupling' }, { id: '1', a: 'A', b: 'a', kind: 'circuit' }, { id: '2', a: 'B', b: 'b', kind: 'circuit' }].map((x) => ({ ...x, Z: { re: 1e-6, im: 0 }, Zn: { re: 1e-6, im: 0 } })),
    loads: ['a', 'b'].map((n) => ({ id: n, node: n, conn: '3F', P: 10, Q: 0, model: 'P', Unom: 400 })) };
  const I = 10e3 / (Math.sqrt(3) * 400), amp = (z) => Math.hypot(z.re, z.im);
  near(amp(solveLoadFlow(net).Ibr.get('A')[0]), I, 1e-4); near(amp(solveLoadFlowY(net).Ibr.get('A')[0]), I, 1e-4); near(amp(solveUnbalanced(fromLfNetwork(net).net).Ibr.get('A')[0]), I, 1e-4);
});

test('bara kanalı kolon: BOYUTLANDIR kablo kesiti yazmaz, şema ve cetvel eski kablo adını göstermez, kayıp R′20 ile bulunur', () => {
  let m = hesap(); assert.equal(dimensionProject(P, { sc: kisa, net: N }).rows.find((x) => x.child === 'KOLON').criteria.c2.status, 'unchecked', 'Ii girilmemiş: ani açma kanıtlanamaz');
  ad(P, 'KOLON').feeder.Ii = 8000; m = computeProject(P.list, P.source); const D = dimensionProject(P, { sc: kisa, net: N });
  assert.ok(!D.changes.some((x) => x.child === 'KOLON'), 'bara kanalına kablo kesiti önerilmez'); const r = D.rows.find((x) => x.child === 'KOLON'), v = m.get('ADP-A').rows.find((x) => x.no === '→KOLON');
  assert.deepEqual([r.evalOnly, r.criteria.c1.Iz, r.status], [true, 1600, 'ok']);
  near(r.criteria.c3.Ik1, (0.9 * 230) / (m.get('ADP-A').Ze + 0.048 * Math.hypot(1.2 * 0.08, 0.04)), 1e-6); near(v.loop.Zs, r.criteria.c3.Zs, 0.05);
  assert.equal(r.criteria.c2.status, 'ok'); ad(P, 'KOLON').feeder.busway.Icw = null; assert.equal(dimensionProject(P, { sc: kisa, net: N }).rows.find((x) => x.child === 'KOLON').criteria.c2.status, 'unchecked', 'Icw yoksa ısıl dayanım denetlenmez');
  ad(P, 'KOLON').feeder.busway.Icw = 0.5; assert.equal(dimensionProject(P, { sc: kisa, net: N }).rows.find((x) => x.child === 'KOLON').criteria.c2.status !== 'ok', true); ad(P, 'KOLON').feeder.busway.Icw = 50;
  const yazi = (E) => E.entities.map((e) => e.text || '').join('\n'), d = new CadDocument();
  for (const s of [yazi(panelEntities(d, ad(P, 'ADP-A'), [0, 0], 10, P.list, P.source)), yazi(panelEntities(d, ad(P, 'KOLON'), [0, 0], 10, P.list, P.source)), yazi(riserEntities(d, P.list, [0, 0], 10, P.source)), panelCsv(ad(P, 'ADP-A'), P.list, P.source)]) { assert.match(s, /Bara kanalı 1600 A/); assert.doesNotMatch(s, /NYY 5x16/); }
  const kayip = networkLosses(P.list, m, lossDefaults({ theta: 'fixed' }), { source: P.source }).items.find((x) => x.key === 'c:ADP-A:→KOLON:k'), Ib = m.get('KOLON').It, tf = 1 + 0.00393 * (kayip.theta - 20);
  assert.ok(kayip.P < 1.6 * 3 * Ib ** 2 * 0.03e-3 * 48 * tf && kayip.P > 0.99 * 3 * Ib ** 2 * 0.03e-3 * 48 * tf, `${kayip.P} W`); // 3·I²·R′20·L; dengesizlik payı ile
});

test('bir bara bölümü kabloyla değiştirilir: revizyon etkisi hattı yazar, boyutlandırma kabloyu seçer, bütün yerler uyuşur', () => {
  hesap(); const eski = structuredClone(P), k = ad(P, 'KOLON'); assignBusway(k, null, null);
  const imp = revisionImpact({ old: { project: eski }, new: { project: P } }).cables.find((x) => x.panel === 'KOLON'); assert.deepEqual([imp?.from, imp?.to, imp?.dir], ['Bara kanalı 1600 A', 'NYY 5x16', 'type']);
  let m = tutarli('kablo, 16 mm²'); assert.equal(panelStatus(ad(P, 'ADP-A'), m.get('ADP-A')).status, 'bad');
  applyDimension(P, dimensionProject(P, { sc: kisa, net: N })); m = tutarli('kablo, boyutlandı'); assert.ok(k.feeder.S >= 95); assert.equal(panelStatus(ad(P, 'ADP-A'), m.get('ADP-A')).status, 'ok');
  assert.equal(projectBoq(P.list, null, P.source).rows.find((x) => x.item === k.feeder.cable)?.qty, 48); assert.ok(!projectBoq(P.list).rows.some((x) => /Bara kanalı/.test(x.item)));
});

test('metraj: boyu ya da adı girilmemiş besleme sessizce düşmez; kablo tipi N2XH olarak yazılır, kayıtlı fiyat eşlemesi korunur', () => {
  hesap(); ad(P, 'KGK').feeder.L = ''; ad(P, 'K3').feeder.cable = ''; Object.assign(ad(P, 'K4').feeder, { cable: '', L: 0 }); ad(P, 'K5').feeder.L = 0;
  const B = projectBoq(P.list, null, P.source), C = costQuantities(P.list, null, P.source);
  for (const s of [B.notes, C.notes, C.notesOut]) { const w = s.find((x) => /boyu girilmemiş/.test(x)); assert.match(w || '', /KGK beslemesi/); assert.doesNotMatch(w, /K4/, 'kablo adı yok, 0 m yazılmış: kablosuz bağlantı'); assert.match(w, /K5 beslemesi/, 'kablo adı var, boyu 0'); }
  for (const Q of [B, C]) { assert.equal(Q.rows.find((x) => x.item === '(tanımsız)')?.qty, 5); assert.equal(Q.rows.find((x) => x.item === 'N2XH 5x4')?.qty, 300); assert.ok(!Q.rows.some((x) => /xH/.test(x.item))); }
  assert.equal(C.rows.find((x) => x.item === 'N2XH 5x4').key, rowKey('Kablolar', 'N2xH 5x4'), 'eski projelerin eşleme anahtarı');
});

test('soğutma grubu büyür: sürücülü motorda doğrudan yol verme akımı aranmaz; jeneratör listesi yöntemi alır ve eskidiğini söyler', () => {
  let m = hesap(); const chl = ad(P, 'CHL'), G = genLoadsFromPanels(P.list, m), S = genStaleLoads(G, P.list, m); assert.deepEqual(S, []);
  const Ib = 110e3 / 0.95 / (Math.sqrt(3) * 400 * 0.95), mt = m.get('CHL').rows[0].motor; near(mt.Ist, Ib, 1e-9); assert.equal(mt.ok, true); assert.ok(!rowIssues(chl, m.get('CHL').rows[0]).some((x) => x.kind === 'motor'));
  assert.equal(computePanel({ ...chl, circuits: [{ ...chl.circuits[0], start: '' }] }).rows[0].motor.ok, false, 'doğrudan yol vermede 7·Ib > anma şalterinin sınırı');
  assert.deepEqual(G.filter((x) => x.motor).map((x) => x.start), ['VFD', 'VFD', 'DOL']);
  near(sizeGenerator({ loads: G.filter((x) => /^CHL/.test(x.name)) }).step.Sstart, 110 / 0.95 / 0.95, 1e-9); // eski beklenti 7·0,2: sürücünün kalkış gücü kilitli rotor akımından bulunuyordu (senaryo bulgusu 4); MOTORKALKIS 1×In
  for (const x of chl.circuits) x.P = 160; ad(P, 'EV').ks = 1; ad(P, 'EV').Icn = 50; m = computeProject(P.list, P.source); // yük yönetimi de kapatılır
  assert.deepEqual(genStaleLoads(G, P.list, m), [{ name: 'EV', from: 132, to: 440 }, { name: 'CHL/1', from: 110, to: 160 }, { name: 'CHL/2', from: 110, to: 160 }]);
  assert.equal(panelStatus(ad(P, 'ADP-B'), m.get('ADP-B')).status, 'bad', 'beslemeler yetersiz');
  applyDimension(P, dimensionProject(P, { sc: kisa, net: N })); m = tutarli('büyüme'); near(m.get('ADP-B').Pt, 0.8 * (440 + 320 / 0.95), 1e-4);
  for (const n of ['EV', 'CHL']) assert.equal(panelStatus(ad(P, n), m.get(n)).status, 'ok', `${n} ${JSON.stringify(panelStatus(ad(P, n), m.get(n)))}`);
});

// ---- plan ----
const ins = (name, x, y, layer) => { ensureSymbolBlock(doc, name); ensureAttdefs(doc, name); return { type: 'INSERT', layer, colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 30, yScale: 30, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 }; };
function kur(proje) {
  hesap(proje); W = cizim(); doc = W.doc; doc.units = 5; // cm
  for (const l of ['E-PRIZ', 'E-AYDINLATMA', 'E-PANO']) doc.addLayer(l, '#ff0000');
  setHost({ ...getHost(), app: W.app, editor: W.ed, renderer: W.app.renderer, get doc() { return doc; }, modelDoc: doc, project: () => P, saveProject() {}, unitMm: () => 10, toast() {}, renderLayers() {} });
}
function autodevre(ids, n) {
  const pn = ad(P, n), start = panelLocation(doc, n), { items } = loadItems(doc, ids, { VC_SPOT: 100, VC_PRIZ_TOPRAKLI: 300 });
  const plan = planCircuits(items, start, { limits: { aydinlatma: { maxCount: 10 }, priz: { maxCount: 3 } } }), u = usedNumbers(doc, pn, n, new Set(items.map((i) => i.id)));
  circuitNumbers(suggestStartNo(doc, pn, n), plan.length, (k) => u.hard.has(k) || u.soft.has(k)).forEach((k, i) => { plan[i].no = k; });
  const out = autoCircuitChanges(doc, plan, { pano: n, start, newId: newItemId, textHeight: 10, rowOf: (a, k) => ad(P, a)?.circuits.find((r) => String(r.no) === String(k)) || null });
  commitWithPanels({ project: () => P, saveProject() {} }, doc, 'AUTODEVRE', out.changes, [n, ...out.oldPanos].filter((q) => ad(P, q)), (pns) => { for (const p of pns) { const r = syncPanel(p, doc, 0.01, { autoPhase: true, panels: P.list.map((q) => q.name) }); if (p === pn) applyCircuitKinds(p, plan, r.added); } });
  return out.emptied;
}
const satir = (n) => ad(P, n).circuits.map((r) => [r.no, r.P, r.L]);
const etiket = (n) => [...doc.items.values()].map((i) => i.e).filter((e) => e._circuitLabel?.startsWith(n + '/')).map((e) => e.text).sort();
const yukler = (ids) => ids.filter((id) => isLoadSymbol(doc.items.get(id).e));
function kopyala(kaynak, n, k) {
  const eski = new Set(doc.order); W.ed.sel.clear(); for (const id of kaynak) W.ed.sel.add(id); W.go('COPY', '0,0', `${(k % 4) * 1200},${Math.floor(k / 4) * 1200}`, '');
  const yeni = doc.order.filter((id) => !eski.has(id)); doc.modifyIds('pano', yeni.filter((id) => doc.items.get(id).e.name === 'VC_TALI_PANO'), (e) => setAttr(doc, e, 'PANO', n)); autodevre(yukler(yeni), n); return yeni;
}

test('tip kat çizilir, düzenlenir ve sekiz kata kopyalanır; kiracı iki katı birleştirir: plan, cetvel, metraj ve dosyalar uyuşur', async () => {
  kur(ofis(() => [])); const p = ins('VC_TALI_PANO', 0, 0, 'E-PANO'); tagPanel(doc, p, 'K3');
  const ids = doc.addEntities('kat', [p, ...[[200, 200], [500, 200], [200, 500], [500, 500]].map(([a, b]) => ins('VC_SPOT', a, b, 'E-AYDINLATMA')), ...[[100, 100], [300, 100], [600, 100]].map(([a, b]) => ins('VC_PRIZ_TOPRAKLI', a, b, 'E-PRIZ'))]); autodevre(yukler(ids), 'K3');
  assert.deepEqual(satir('K3').map((r) => r.slice(0, 2)), [['1', 0.4], ['2', 0.9]]);
  // tip kat düzenlenir: iki armatür eklenir, devreler yeniden dağıtılır
  doc.addEntities('ek', [[800, 200], [800, 500]].map(([a, b]) => ins('VC_SPOT', a, b, 'E-AYDINLATMA'))); const bos = autodevre(yukler([...doc.order]), 'K3');
  assert.deepEqual(bos, ['K3/1', 'K3/2']); assert.ok(scheduleDrift(doc, P.list, { unitM: 0.01 }).length, 'boşalan satırlar sessiz kalmaz'); ad(P, 'K3').circuits = ad(P, 'K3').circuits.filter((r) => !bos.includes(`K3/${r.no}`));
  const tip = satir('K3'); assert.equal(+tip.reduce((s, r) => s + r[1], 0).toFixed(3), 1.5); const kaynak = [...doc.order], sekiz = KAT.slice(3, 11);
  sekiz.forEach((n, i) => kopyala(kaynak, n, i + 1));
  const uyus = (w) => { const m = tutarli(w, doc); assert.deepEqual(scheduleDrift(doc, P.list, { unitM: 0.01 }), [], w); assert.deepEqual(labelDrift(doc, P.list), [], w); return m; };
  for (const n of sekiz) { assert.deepEqual(satir(n).map((r) => r.slice(1)), tip.map((r) => r.slice(1)), n); assert.equal(etiket(n).length, 2, n); }
  let m = uyus('kopya'); near(m.get('KOLON').Pk, 9 * 1.5, 1e-6); assert.equal(projectBoq(P.list, doc).rows.find((r) => r.item === 'Topraklı priz').qty, 27);
  W.go('U'); assert.deepEqual(satir('K11'), []); W.go('REDO'); assert.deepEqual(satir('K11').map((r) => r.slice(1)), tip.map((r) => r.slice(1)));
  // kesit değişir: plandaki etiket yenilenir; geri al / yinele
  const r = ad(P, 'K5').circuits[1]; Object.assign(r, { cable: 'N2XH 3x4', S: 4 }); assert.deepEqual(labelDrift(doc, P.list).map((x) => x.key), [`K5/${r.no}`]); doc.commit('etiket', labelUpdates(doc, P.list).changes); uyus('etiket');
  // kiracı K5 ve K6'yı alır: K6 panosu K5'ten beslenir
  const once = m.get('KOLON').Pt; ad(P, 'K6').parent = 'K5'; m = uyus('kiracı'); near(m.get('KOLON').Pt, once, 1e-6); near(m.get('K5').Pt, 3, 1e-6);
  const Q = projectBoq(P.list, doc, P.source).rows, { obj } = decodeVcad(encodeVcad(doc.toNative({ panels: P })).data), d2 = new CadDocument(); d2.loadNative(obj, 'x.vcad');
  assert.deepEqual(projectBoq(obj.panels.list, d2, obj.panels.source).rows, Q); assert.deepEqual(obj.panels.list.find((x) => x.name === 'KOLON').feeder.busway, ad(P, 'KOLON').feeder.busway); assert.deepEqual(scheduleDrift(d2, obj.panels.list, { unitM: 0.01 }), []);
  validate(doc); const d3 = await dxfRoundtrip(doc); assert.deepEqual(projectBoq(P.list, d3, P.source).rows, Q); assert.deepEqual(scheduleDrift(d3, P.list, { unitM: 0.01 }), []);
});
