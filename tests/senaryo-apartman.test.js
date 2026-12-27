// Uçtan uca konut projesi: bodrum, dükkân, 5 kat × 2 daire, ortak alan panosu; sonra gerçek projelerdeki değişiklikler.
// Beklenen sayılar buradaki el bağıntılarıyla bulunur; her değişiklikten sonra plan, cetvel, metraj, maliyet ve hesaplar karşılaştırılır.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cizim } from './_senaryo.js';
import { validate, dxfRoundtrip } from './_senaryo-denetim.js';
import { setHost, getHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newItemId } from '../src/itemid.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, getAttr, tagPanel, isLoadSymbol, panelLocation, syncPanel } from '../src/electrical.js';
import { loadItems, planCircuits, usedNumbers, circuitNumbers, suggestStartNo, autoCircuitChanges, applyCircuitKinds, commitWithPanels, auditInstallation, scheduleDrift, leftCircuitChanges } from '../src/autocircuit.js';
import { labelDrift, labelUpdates } from '../src/routelabel.js';
import { newPanel, computeProject, panelStatus, rowStatus, panelEntities, riserEntities, panelCsv, setPanelDemand, setPanelNet } from '../src/panel.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';
import { renamePanel, deletePanel } from '../src/panelkeys.js';
import { frameEntities } from '../src/titleblock.js';
import { makePanelDemandHook, hookOptions, loadSummary } from '../src/demand.js';
import { panelLosses, fillDefaults } from '../src/thermal.js';
import { genLoadsFromPanels } from '../src/ext/losses.js';
import { buildNetModel, normalizeNet } from '../src/net/model.js';
import { runLoadFlow } from '../src/net/loadflow.js';
import { dimensionProject, applyDimension } from '../src/net/dimension.js';
import { electricalReport } from '../src/elreport.js';
import { generate, scanGenerated, circuitsFromPanels } from '../src/schemgen.js';
import { schemForPanel, schemConsistency } from '../src/cabinet/schemdev.js';

const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel), `${msg} ${a} ≈ ${b}`);
const c = (no, desc, kind, phase, P, cos, L, cable, S, x = {}) => ({ no, desc, kind, phase, P, cos, L, cable, S, curve: 'B', In: 0, rcd: kind !== 'motor', rcdIdn: 30, rcdType: 'A', ...x });
const pano = (name, parent, cable, S, L, circuits, x = {}) => ({ ...newPanel(), name, parent, ks: 1, Ik3: 6, feeder: { cable, S, L, mat: 'Cu' }, circuits, ...x });
const DAIRE = [1, 2, 3, 4, 5].flatMap((k) => ['A', 'B'].map((s) => `D${k}${s}`));
const daireDevre = () => [c('1', 'Aydınlatma', 'aydinlatma', 'L1', 0.6, 0.95, 14, 'NYM 3x1,5', 1.5), c('2', 'Salon priz', 'priz', 'L2', 1.8, 0.9, 12, 'NYM 3x2,5', 2.5), c('3', 'Mutfak priz', 'priz', 'L3', 2.2, 0.9, 9, 'NYM 3x2,5', 2.5), c('4', 'Fırın', 'diger', 'L1', 2.5, 1, 8, 'NYM 3x4', 4)];
const apartman = (daire = daireDevre) => ({ cur: 0, source: null, ext: {}, list: [
  pano('ADP', '', 'NYY 4x50+25', 50, 15, [], { Ze: 0.15, Icn: 10, feeder: { cable: 'NYY 4x50+25', S: 50, Spe: 25, L: 15, mat: 'Cu' } }),
  pano('ORTAK', 'ADP', 'NYY 5x16', 16, 5, [
    c('1', 'Merdiven aydınlatma', 'aydinlatma', 'L1', 0.4, 0.95, 20, 'NYM 3x1,5', 1.5), c('2', 'Asansör', 'motor', '3F', 5.5, 0.84, 22, 'NYY 5x6', 6, { curve: 'D', eta: 0.89, kst: 6 }),
    c('3', 'Hidrofor', 'motor', '3F', 2.2, 0.82, 12, 'NYY 5x4', 4, { curve: 'D', eta: 0.85, kst: 6 }), c('4', 'Isı merkezi', 'diger', 'L2', 1.5, 0.9, 14, 'NYM 3x2,5', 2.5),
    c('5', 'Yangın pompası', 'motor', '3F', 7.5, 0.85, 18, 'NHXMH 5x10', 10, { curve: 'D', eta: 0.88, kst: 6 }), c('6', 'Acil aydınlatma', 'aydinlatma', 'L3', 0.1, 0.95, 25, 'NYM 3x1,5', 1.5)]),
  pano('DUKKAN', 'ADP', 'NYY 5x10', 10, 8, [c('1', 'Aydınlatma', 'aydinlatma', 'L1', 0.8, 0.95, 12, 'NYM 3x1,5', 1.5), c('2', 'Priz', 'priz', 'L2', 2, 0.9, 12, 'NYM 3x2,5', 2.5)]),
  ...DAIRE.map((n) => pano(n, 'ADP', 'NYY 5x10', 10, 6 + 3 * +n[1], daire(), { ks: 0.6 })),
] });
const ad = (P, n) => P.list.find((p) => p.name === n);

let W, doc, P, sonHost;
before(() => { try { sonHost = getHost(); } catch { sonHost = null; } });
after(() => { setPanelDemand(null); setPanelNet(null); if (sonHost) setHost(sonHost); });
function kur(proje) {
  W = cizim(); doc = W.doc; P = proje; doc.units = 5; // cm
  for (const l of ['E-PRIZ', 'E-AYDINLATMA', 'E-PANO']) doc.addLayer(l, '#ff0000');
  setHost({ ...getHost(), app: W.app, editor: W.ed, renderer: W.app.renderer, get doc() { return doc; }, modelDoc: doc, project: () => P, saveProject() {}, unitMm: () => 10, toast() {}, renderLayers() {} });
}
const ins = (name, x, y, layer) => { ensureSymbolBlock(doc, name); ensureAttdefs(doc, name); return { type: 'INSERT', layer, colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 30, yScale: 30, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 }; };
const daireCiz = (x, y, n) => {
  const p = ins('VC_TALI_PANO', x, y, 'E-PANO'); tagPanel(doc, p, n);
  return [p, ...[[200, 200], [500, 200], [200, 500], [500, 500]].map(([a, b]) => ins('VC_SPOT', x + a, y + b, 'E-AYDINLATMA')), ...[[100, 100], [300, 100], [600, 100], [100, 600], [300, 600], [600, 600]].map(([a, b]) => ins('VC_PRIZ_TOPRAKLI', x + a, y + b, 'E-PRIZ'))];
};
const H = () => ({ project: () => P, saveProject() {} });
/** AUTODEVRE'nin yaptığı iş (src/ext/autocircuit.js): 10 armatür ya da 3 priz / devre */
function autodevre(ids, n) {
  const pn = ad(P, n), start = panelLocation(doc, n), { items } = loadItems(doc, ids, { VC_SPOT: 100, VC_PRIZ_TOPRAKLI: 300 });
  const plan = planCircuits(items, start, { limits: { aydinlatma: { maxCount: 10 }, priz: { maxCount: 3 } } }), u = usedNumbers(doc, pn, n, new Set(items.map((i) => i.id)));
  circuitNumbers(suggestStartNo(doc, pn, n), plan.length, (k) => u.hard.has(k) || u.soft.has(k)).forEach((k, i) => { plan[i].no = k; });
  const out = autoCircuitChanges(doc, plan, { pano: n, start, newId: newItemId, textHeight: 10, rowOf: (a, k) => ad(P, a)?.circuits.find((r) => String(r.no) === String(k)) || null });
  commitWithPanels(H(), doc, 'AUTODEVRE', out.changes, [n, ...out.oldPanos].filter((q) => ad(P, q)), (pns) => { for (const p of pns) { const r = syncPanel(p, doc, 0.01, { autoPhase: true, panels: P.list.map((q) => q.name) }); if (p === pn) applyCircuitKinds(p, plan, r.added); } });
}
const ents = () => [...doc.items.values()].map((i) => i.e);
const etiketler = (n) => ents().filter((e) => e._circuitLabel?.startsWith(n + '/')).map((e) => e.text).sort();
const satir = (n) => ad(P, n).circuits.map((r) => [r.no, r.P, r.L, r.phase]);
/** Bir daireyi COPY ile öbür dairelere kopyalar, pano sembolünü adlandırır, devreleri yeniden dağıtır */
function daireler(names = DAIRE) {
  const ids = doc.addEntities('daire', daireCiz(0, 0, names[0])); autodevre(ids.filter((i) => isLoadSymbol(doc.items.get(i).e)), names[0]);
  const kaynak = [...doc.order];
  names.slice(1).forEach((n, i) => {
    const eski = new Set(doc.order), k = i + 1;
    W.ed.sel.clear(); for (const id of kaynak) W.ed.sel.add(id);
    W.go('COPY', '0,0', `${(k % 2) * 1000},${Math.floor(k / 2) * 1000}`, '');
    const yeni = doc.order.filter((id) => !eski.has(id));
    doc.modifyIds('pano', yeni.filter((id) => doc.items.get(id).e.name === 'VC_TALI_PANO'), (e) => setAttr(doc, e, 'PANO', n));
    autodevre(yeni.filter((id) => isLoadSymbol(doc.items.get(id).e)), n);
  });
}
/** Aynı değeri gösteren yerler birbiriyle uyuşur */
function tutarli(where) {
  const m = computeProject(P.list, P.source), B = projectBoq(P.list, doc, P.source).rows, C = costQuantities(P.list, doc, P.source).rows;
  assert.deepEqual(B.map((r) => [r.item, r.qty]).sort(), C.map((r) => [r.item, r.qty]).sort(), `${where}: METRAJ = MALIYET`);
  const L = P.list.reduce((s, p) => s + (+p.feeder.L || 0) + p.circuits.reduce((q, r) => q + (+r.L || 0), 0), 0);
  near(B.filter((r) => r.unit === 'm').reduce((s, r) => s + r.qty, 0), L, 1e-6, `${where}: kablo boyu`);
  for (const p of P.list) for (const k of P.list.filter((x) => x.parent === p.name)) near(m.get(p.name).rows.find((r) => r.no === '→' + k.name).P, m.get(k.name).Pt, 2e-3, `${where}: ${p.name} → ${k.name}`);
  const D = dimensionProject(P, { checkOnly: true, sc: () => null });
  for (const r of D.rows) if (!r.virtual) near(r.criteria.c4.pct ?? 0, m.get(r.pano).rows[r.index].pct ?? 0, 1e-9, `${where}: ${r.pano}/${r.no} %e`);
  const lf = runLoadFlow({ M: buildNetModel({ project: P, doc }), panelRes: m }); assert.ok(lf.converged, `${where}: yük akışı`);
  const dr = scheduleDrift(doc, P.list, { unitM: 0.01 }); assert.deepEqual(dr, [], `${where}: cetvel = çizim`);
  return m;
}

test('apartman: talep, ana kolon ve en uzak prizin Σ%e değeri el hesabıyla aynı', () => {
  const p = apartman(), m = computeProject(p.list);
  const PkD = 0.6 + 1.8 + 2.2 + 2.5, PtD = 0.6 * PkD; // daire
  near(m.get('D5B').Pt, PtD, 1e-9);
  const PtO = 0.4 + 5.5 / 0.89 + 2.2 / 0.85 + 1.5 + 7.5 / 0.88 + 0.1; near(m.get('ORTAK').Pt, PtO, 1e-9);
  near(m.get('ADP').Pt, 10 * PtD + PtO + 2.8, 1e-4);
  // dengeli düşüm: 100·P·(R + X·tanφ)/U²; priz 1F: 2 iletken
  const vd = (P0, cos, L, S) => { const R = L / (56 * S), X = (0.08 * L) / 1000; return (100 * P0 * 1000 * (R + X * Math.tan(Math.acos(cos)))) / 400 ** 2; };
  const S = 0.6 / 0.95 + 4 / 0.9 + 2.5, A = m.get('ADP'), r = m.get('D5B').rows[1];
  const priz = (200 * 1800 * (12 / (56 * 2.5) + (0.08 * 12 / 1000) * Math.tan(Math.acos(0.9)))) / 230 ** 2;
  near(r.cum, vd(A.Pt, A.cos, 15, 50) + vd(PtD, PkD / S, 21, 10) + priz, 1e-6);
  for (const q of p.list) assert.equal(panelStatus(q, m.get(q.name)).status, 'ok', q.name);
});

test('plan: daire kopyalanır, yeni devre numarası alır; geri al / yinele, .vcad ve DXF aynı sonucu verir', async () => {
  kur(apartman(() => [])); daireler();
  const ilk = satir('D1A'); assert.deepEqual(ilk.map((r) => r.slice(0, 2)), [['1', 0.4], ['2', 0.9], ['3', 0.9]]); // 4×100 W, 3×300 W
  for (const n of DAIRE) { assert.deepEqual(satir(n), ilk, n); assert.equal(etiketler(n).length, 3); }
  let m = tutarli('plan'); near(m.get('ADP').Pt, 10 * 0.6 * 2.2 + 2.8 + m.get('ORTAK').Pt, 1e-4);
  W.go('U'); assert.deepEqual(satir('D5B'), []); assert.deepEqual(satir('D1A'), ilk); W.go('REDO'); assert.deepEqual(satir('D5B'), ilk);
  const A = auditInstallation(doc, P, { unitM: 0.01 }); assert.deepEqual([A.orphanRoutes, A.noRoute, A.unknownPanels, A.unassigned.count], [[], [], [], 0]);
  const B = projectBoq(P.list, doc).rows, { obj } = decodeVcad(encodeVcad(doc.toNative({ panels: P })).data), d2 = new CadDocument(); d2.loadNative(obj, 'x.vcad');
  assert.deepEqual(projectBoq(obj.panels.list, d2).rows, B); assert.deepEqual(scheduleDrift(d2, obj.panels.list, { unitM: 0.01 }), []);
  validate(doc); const d3 = await dxfRoundtrip(doc);
  assert.deepEqual(projectBoq(P.list, d3).rows, B); assert.deepEqual(scheduleDrift(d3, P.list, { unitM: 0.01 }), []);
});

test('pano adı değişince plan (sembol, güzergâh, etiket), ağ modeli ve hesap ayarları birlikte değişir; tek adımda geri alınır', () => {
  kur(apartman(() => [])); daireler(['D1A', 'D1B']);
  P.ext = { thermal: { panels: { D1A: { W: 600 } } }, arcflash: { buses: { 'P:D1A': { gap: 32 }, 'P:D1B': { gap: 25 } } }, motorstart: { sequence: { steps: [{ t: 0, motors: ['D1A/2', 'ORTAK/2'] }] } }, faultsim: { devices: { 'B:ADP/→D1A': { tccId: 'x' }, 'B:D1A/2': { tccId: 'y' } } }, gridconn: { pcc: 'D1A' }, boqcost: { extra: [{ item: 'D1A', panel: 'D1A' }] } };
  doc.net = normalizeNet({ buses: [{ name: 'D1A', sys: 'TT' }], sources: [{ id: 'JEN', kind: 'generator', bus: 'D1A' }], cep: { bus: 'P:D1A' }, switches: { 'M:D1A': { poles: 4 }, 'B:ADP/→D1A': { poles: 4 } }, loadConn: { 'C:D1A/1': { conn: 'b' } } });
  setPanelNet(() => doc.net);
  const once = structuredClone([P, doc.net]), sys = () => computeProject(P.list).get(P.list[3].name);
  assert.equal(sys().sys, 'TT'); const st0 = sys().rows.map((r) => rowStatus(P.list[3], r));
  assert.deepEqual(st0, ['unchecked', 'unchecked', 'unchecked'], 'TT: RA girilmedi');
  const q = renamePanel({ project: () => P, doc, pn: P.list[3], to: 'KAPICI' });
  assert.ok(q.changed >= 11 + 6); assert.equal(q.nested, 0);
  assert.equal(sys().sys, 'TT'); assert.deepEqual(sys().rows.map((r) => rowStatus(P.list[3], r)), st0, 'topraklama sistemi TN sayılıp "uygun" çıkmaz');
  assert.deepEqual(etiketler('D1A'), []); assert.deepEqual(etiketler('KAPICI'), ['KAPICI/1  NYM 3x1,5', 'KAPICI/2  NYM 3x2,5', 'KAPICI/3  NYM 3x2,5']); assert.equal(etiketler('D1B').length, 3);
  assert.ok(!ents().some((e) => getAttr(e, 'PANO') === 'D1A' || e._circuit?.startsWith('D1A/')));
  assert.deepEqual(P.ext, { thermal: { panels: { KAPICI: { W: 600 } } }, arcflash: { buses: { 'P:D1B': { gap: 25 }, 'P:KAPICI': { gap: 32 } } }, motorstart: { sequence: { steps: [{ t: 0, motors: ['KAPICI/2', 'ORTAK/2'] }] } }, faultsim: { devices: { 'B:ADP/→KAPICI': { tccId: 'x' }, 'B:KAPICI/2': { tccId: 'y' } } }, gridconn: { pcc: 'KAPICI' }, boqcost: { extra: [{ item: 'D1A', panel: 'KAPICI' }] } });
  assert.deepEqual(buildNetModel({ project: P, doc, net: doc.net }).issues.filter((i) => /^(unknownBus|stale)/.test(i.code)), []);
  tutarli('ad');
  W.go('U'); assert.deepEqual([P, doc.net], once); assert.equal(etiketler('D1A').length, 3); tutarli('ad geri');
  W.go('REDO'); assert.equal(P.list[3].name, 'KAPICI'); assert.equal(doc.net.buses[0].name, 'KAPICI'); tutarli('ad yinele');
  doc.net = null;
});

test('pano adı: adı benzeyen panoya dokunulmaz; dolu ada geri dönülmez', () => {
  kur(apartman(() => []));
  P.list.push(pano('D1', 'ADP', 'NYY 5x10', 10, 5, []), pano('D1/2', 'ADP', 'NYY 5x10', 10, 5, []));
  P.ext = { arcflash: { buses: { 'P:D1': 1, 'P:D1/2': 2, 'P:D1A': 3, 'B:D1/2/1': 4, 'B:D1/1': 5 } } };
  renamePanel({ project: () => P, doc, pn: ad(P, 'D1'), to: 'X' });
  assert.deepEqual(P.ext.arcflash.buses, { 'P:D1/2': 2, 'P:D1A': 3, 'B:D1/2/1': 4, 'P:X': 1, 'B:X/1': 5 });
  assert.equal(doc.undoStack.length, 1, 'yalnız ad ve ayarlar değişse de tek geri alma adımı');
  doc.undo(); assert.ok(ad(P, 'D1')); assert.equal(ad(P, 'X'), undefined); assert.deepEqual(P.ext.arcflash.buses, { 'P:D1': 1, 'P:D1/2': 2, 'P:D1A': 3, 'B:D1/2/1': 4, 'B:D1/1': 5 });
  doc.redo(); assert.deepEqual(P.ext.arcflash.buses, { 'P:D1/2': 2, 'P:D1A': 3, 'B:D1/2/1': 4, 'P:X': 1, 'B:X/1': 5 });
});

test('boş ks alanı talep profilinde 0 kW saymaz; ısıl hesap ve jeneratör listesi etkin katsayıyı kullanır', () => {
  const p = apartman(), st = { profile: 'tr-ic-tesisler', useKs: true }, d = ad(p, 'D1A'), o = ad(p, 'ORTAK');
  setPanelDemand(makePanelDemandHook(hookOptions(st, p.list)));
  for (const ks of ['', null, 0]) {
    d.ks = ks; const m = computeProject(p.list);
    near(m.get('D1A').Pt, 7.1, 1e-9, `ks = ${JSON.stringify(ks)}`); near(loadSummary(p.list, m).panels.find((x) => x.name === 'D1A').k, 1, 1e-12); assert.ok(loadSummary(p.list, m).building.Pd > 0);
  }
  // profil etkin, ks ek çarpan değil: PANO k = 1 kullanır, ks = 0,5 yok sayılır
  o.ks = 0.5; setPanelDemand(makePanelDemandHook(hookOptions({ ...st, useKs: false }, p.list)));
  const m = computeProject(p.list), r = m.get('ORTAK');
  near(panelLosses(o, r, fillDefaults({ useKs: true, rdf: 1 })).Imax, r.Imax, 5e-3, 'PANOISI = PANO');
  near(genLoadsFromPanels([o], m).find((x) => !x.motor).kW, 0.4 + 1.5 + 0.1, 1e-9);
  setPanelDemand(null);
  near(genLoadsFromPanels([o], computeProject(p.list)).find((x) => !x.motor).kW, 1, 1e-9);
});

test('çizime yerleştirilen tek hat, kolon şeması, antet ve pano sembolü metraja ikinci kez girmez; atlananlar notta yazılır', () => {
  kur(apartman(() => [])); daireler(['D1A', 'D1B']);
  const say = () => projectBoq(P.list, doc).rows.map((r) => [r.item, r.qty]), once = say(), once$ = costQuantities(P.list, doc).rows;
  assert.ok(!once.some(([k]) => k === 'Tali pano')); assert.equal(once.find(([k]) => k === 'Dağıtım panosu')[1], 13);
  assert.equal(once.find(([k]) => k === 'Topraklı priz')[1], 12);
  for (const p of P.list) doc.addEntities('sld', panelEntities(doc, p, [5000, 0], 10, P.list).entities);
  doc.addEntities('kolon', riserEntities(doc, P.list, [9000, 0], 10).entities);
  doc.addEntities('antet', frameEntities(doc, 420, 297, {}));
  assert.deepEqual(say(), once); assert.deepEqual(costQuantities(P.list, doc).rows, once$); tutarli('şema');
  // FV tek hattı ve pano ön görünüşü: ayrı notta; kullanıcının şema katmanına koyduğu bağlantısız sigorta malzemedir
  doc.blocks.set('VC_PANO_ADP', { name: 'VC_PANO_ADP', basePoint: { x: 0, y: 0 }, entities: [] });
  const ek = doc.addEntities('ek', [ins('VC_PANO_ADP', -5000, 0, '0'), ins('VC_MCB', -6000, 0, 'FV-TEKHAT')]);
  assert.deepEqual(say(), once); assert.match(projectBoq(P.list, doc).notes.join(' '), /1 × VC_PANO_ADP, 1 × Anahtarlı otomatik sigorta/);
  const mcb = doc.addEntities('mcb', [ins('VC_MCB', -7000, 0, 'E-TEK-HAT')]);
  assert.deepEqual(say().filter(([x]) => !once.some(([y]) => y === x)), [['Anahtarlı otomatik sigorta', 1]]);
  doc.deleteIds('sil', [...ek, ...mcb]);
  // 13 ana şalter + 6 ortak + 2 dükkân + 2 × 3 daire + 12 tali çıkış
  const not = projectBoq(P.list, doc).notes.join(' '); assert.match(not, /39 × Anahtarlı otomatik sigorta/); assert.match(not, /Kaçak akım rölesi/); assert.match(costQuantities(P.list, doc).notes.join(' '), /39 × Anahtarlı otomatik sigorta/);
  // cetvel yoksa elle çizilmiş şema tek kaynaktır; projede olmayan pano sembolü sayılır
  assert.equal(projectBoq([], doc).rows.find((r) => r.item === 'Anahtarlı otomatik sigorta').qty, 39); assert.equal(projectBoq([], doc).rows.find((r) => r.item === 'Tali pano').qty, 2);
});

test('DEVRE ile taşınan kopya: kaynak devrenin boyu iki katına çıkmaz, boşalan devrenin güzergâhı kalmaz', () => {
  kur(apartman(() => [])); daireler(['D1A']);
  const ilk = satir('D1A'), eski = new Set(doc.order); W.ed.sel.clear(); for (const id of eski) W.ed.sel.add(id); W.go('COPY', '0,0', '1000,0', '');
  const yeni = doc.order.filter((id) => !eski.has(id)), spot = yeni.filter((id) => doc.items.get(id).e.name === 'VC_SPOT');
  const tasi = (ids, n, no) => {
    const ch = ids.map((id) => { const before = structuredClone(doc.items.get(id).e), after = structuredClone(before); setAttr(doc, after, 'PANO', n); setAttr(doc, after, 'DEVRE', no); return { id, before, after }; });
    ch.push(...leftCircuitChanges(doc, ids, `${n}/${no}`, { newId: newItemId, textHeight: 10, rowOf: (a, k) => ad(P, a)?.circuits.find((r) => r.no === k) }));
    commitWithPanels(H(), doc, 'DEVRE', ch, ['D1A', n], (pns) => pns.map((p) => syncPanel(p, doc, 0.01)));
  };
  const boy = () => ents().find((e) => e._circuitLabel === 'D1A/1').textHeight, lid = doc.order.find((id) => doc.items.get(id).e._circuitLabel === 'D1A/1');
  doc.modifyIds('boy', [lid], (e) => { e.textHeight = 37; });
  tasi(spot, 'D1B', '7');
  assert.equal(boy(), 37, 'yeniden çizilen etiket boyunu korur');
  assert.deepEqual(satir('D1A')[0], ilk[0]); assert.deepEqual(etiketler('D1A').filter((x) => x.startsWith('D1A/1 ')), ['D1A/1  NYM 3x1,5']);
  tasi([...eski].filter((id) => doc.items.get(id)?.e.name === 'VC_SPOT'), 'D1B', '7');
  assert.ok(!ents().some((e) => e._circuit === 'D1A/1' || e._circuitLabel === 'D1A/1'), 'boşalan devrenin güzergâhı silinir');
  assert.match(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /leftCircuitChanges\(doc, ids, key,/);
});

test('daireye su ısıtıcı ve klima, bodruma şarj ünitesi: kesit değişince plandaki etiket yenilenir, metraj ve hesaplar uyuşur', () => {
  kur(apartman(() => [])); daireler(['D1A', 'D1B']); tutarli('önce');
  const d = ad(P, 'D1A'), pt = computeProject(P.list).get('ADP').Pt;
  d.circuits.push(c('4', 'Ani su ısıtıcı', 'diger', 'L1', 7.2, 1, 9, 'NYM 3x6', 6), c('5', 'Klima', 'diger', 'L2', 2.5, 0.85, 11, 'NYM 3x2,5', 2.5, { curve: 'C' }));
  P.list.push(pano('EV', 'ADP', 'NYY 5x6', 6, 25, [c('1', 'EV şarj ünitesi', 'diger', '3F', 11, 1, 20, 'NYY 5x6', 6, { rcdType: 'B' })]));
  let m = tutarli('ek yük'); near(m.get('ADP').Pt, pt + 0.6 * 9.7 + 11, 1e-4);
  near(m.get('D1A').rows[3].I, 7200 / 230, 1e-9); assert.equal(m.get('D1A').rows[3].InUsed, 32); assert.ok(m.get('D1A').main >= 32);
  // sigorta 32 A seçilir: 2,5 mm² (C yöntemi, 27 A) yetmez, BOYUTLANDIR büyütür
  d.circuits[1].In = 32; assert.equal(rowStatus(d, computeProject(P.list).get('D1A').rows[1]), 'bad');
  applyDimension(P, dimensionProject(P, {})); assert.ok(d.circuits[1].S > 2.5);
  const eski = auditInstallation(doc, P, { unitM: 0.01 }).labels; assert.deepEqual(eski.map((x) => [x.key, x.cable, x.panel]).filter((x) => x[0] === 'D1A/2'), [['D1A/2', 'NYM 3x2,5', d.circuits[1].cable]]);
  doc.addEntities('not', [{ type: 'TEXT', layer: 'E-LINYE', text: 'D1A/2 tavandan', startPoint: { x: 0, y: 0 }, textHeight: 5 }, { type: 'TEXT', layer: 'E-KABLO-ETIKET', text: 'D1A/2 NYM 3x2,5 L=99 m', startPoint: { x: 0, y: 0 }, textHeight: 5 }]);
  const lu = labelUpdates(doc, P.list); assert.deepEqual([lu.changes.length, lu.skipped.length], [eski.length + 1, 0]);
  doc.commit('etiket', lu.changes); assert.deepEqual(labelDrift(doc, P.list), []);
  assert.ok(etiketler('D1A').includes(`D1A/2  ${d.circuits[1].cable}`)); assert.ok(ents().some((e) => e.text === 'D1A/2 tavandan')); assert.ok(ents().some((e) => e.text === `D1A/2 ${d.circuits[1].cable} L=99 m`));
  W.go('U'); assert.equal(labelDrift(doc, P.list).length, eski.length + 1); W.go('REDO'); tutarli('boyut');
});

test('kolon ikiye ayrılır, kat ve kök pano silinir: toplamlar tutar, tali panolar sınırını ve topraklama sistemini korur', async () => {
  kur(apartman()); setPanelNet(() => doc.net);
  const once = computeProject(P.list).get('ADP');
  P.list.push(pano('KOLON-1', 'ADP', 'NYY 4x25', 25, 4, []), pano('KOLON-2', 'ADP', 'NYY 4x25', 25, 4, []));
  for (const n of DAIRE) ad(P, n).parent = n.endsWith('A') ? 'KOLON-1' : 'KOLON-2';
  let m = tutarli('kolon'); near(m.get('ADP').Pt, once.Pt, 1e-3); near(m.get('KOLON-1').Pt, 5 * 0.6 * 7.1, 1e-3); assert.ok(m.get('D5A').cumFeedMax > once.feed.pct);
  for (const n of ['D5A', 'D5B']) deletePanel(P, ad(P, n), doc.net);
  m = tutarli('kat silindi'); near(m.get('ADP').Pt, once.Pt - 2 * 0.6 * 7.1, 1e-3);
  assert.ok((await electricalReport(P.list, {}, P.source)).length > 5000); assert.match(panelCsv(P.list[0], P.list), /KOLON-2/);
  // ADP silinir: TT bara kaydı ve besleme şekli yeni köklere geçer
  doc.net = normalizeNet({ buses: [{ name: 'ADP', sys: 'TT' }] }); ad(P, 'DUKKAN').supply = '';
  assert.equal(computeProject(P.list).get('DUKKAN').sys, 'TT'); const lim = computeProject(P.list).get('DUKKAN').rows[0].limT;
  deletePanel(P, ad(P, 'ADP'), doc.net);
  const r = computeProject(P.list).get('DUKKAN'); assert.equal(r.sys, 'TT'); assert.equal(lim, 1.5); assert.equal(r.rows[0].limT, lim);
  doc.net = null;
});

test('pano adı: "D1" değişince "D1/2" panosunun güzergâhı ve etiketi taşınmaz', () => {
  kur({ cur: 0, ext: {}, source: null, list: [pano('ADP', '', 'NYY 5x10', 10, 5, []), pano('D1', 'ADP', 'NYY 5x10', 10, 5, []), pano('D1/2', 'ADP', 'NYY 5x10', 10, 5, [])] });
  daireler(['D1', 'D1/2']); const et = etiketler('D1/2'), sat = satir('D1/2'); assert.equal(et.length, 3);
  renamePanel({ project: () => P, doc, pn: ad(P, 'D1'), to: 'YENI' });
  assert.deepEqual(etiketler('D1/2'), et); assert.deepEqual(satir('D1/2'), sat); assert.equal(etiketler('YENI').length, 3);
  assert.equal(ents().filter((e) => e._circuit?.startsWith('D1/2/')).length, 3); tutarli('D1/2');
});

test('pano adı eski ad + "/" + devre no olunca ("D1A" → "D1A/1") panonun kendi ayarları kaybolmaz', () => {
  kur(apartman()); P.ext = { thermal: { panels: { D1A: { W: 600 }, D1B: { W: 500 } } }, arcflash: { buses: { 'P:D1A': { gap: 32 }, 'C:D1A/1': { gap: 25 } } } }; const once = structuredClone(P);
  renamePanel({ project: () => P, doc, pn: ad(P, 'D1A'), to: 'D1A/1' });
  assert.deepEqual(P.ext, { thermal: { panels: { 'D1A/1': { W: 600 }, D1B: { W: 500 } } }, arcflash: { buses: { 'P:D1A/1': { gap: 32 }, 'C:D1A/1/1': { gap: 25 } } } });
  renamePanel({ project: () => P, doc, pn: ad(P, 'D1A/1'), to: 'D1A' }); assert.deepEqual(P, once);
});

test('pano adı: SEMAURET sayfaları ve yol verme seçimi yeni ada bağlanır; yeniden üretimde cihaz ve sayfa ikilenmez', () => {
  kur(apartman()); const uret = () => generate(doc, { circuits: circuitsFromPanels(P.list, { overrides: doc.vcSchemgen?.settings.overrides }), settings: { overrides: doc.vcSchemgen?.settings.overrides || { 'ORTAK/2': { start: 'yd' } } }, panels: P.list.map((p) => p.name) });
  uret(); const sayfa = scanGenerated(doc).length, cihaz = (n) => [...(schemForPanel(doc, ad(P, n), P.list)?.tags || [])].sort(), tag = cihaz('ORTAK'), st = structuredClone(doc.vcSchemgen); assert.ok(tag.length > 10);
  renamePanel({ project: () => P, doc, pn: ad(P, 'ORTAK'), to: 'ORTAK-ALAN' });
  assert.deepEqual(cihaz('ORTAK-ALAN'), tag); assert.deepEqual(doc.vcSchemgen.settings.overrides, { 'ORTAK-ALAN/2': { start: 'yd' } });
  assert.ok(scanGenerated(doc).every((p) => !p.locked), 'sayfa elle değişmiş sayılmaz');
  assert.ok(schemConsistency({ md: doc, pn: ad(P, 'ORTAK-ALAN'), schem: schemForPanel(doc, ad(P, 'ORTAK-ALAN'), P.list) }).some((f) => f.code === 'PANO.SEMAESKI'), 'eski adı yazan sayfa bildirilir');
  W.go('U'); assert.deepEqual(doc.vcSchemgen, st); assert.deepEqual(cihaz('ORTAK'), tag); W.go('REDO'); assert.deepEqual(cihaz('ORTAK-ALAN'), tag);
  assert.deepEqual(uret().kept, []); assert.equal(scanGenerated(doc).length, sayfa); assert.deepEqual(cihaz('ORTAK-ALAN'), tag, 'cihaz tanımları korunur');
});

test('ana pano silinince tali panolar geçerli besleme şeklini alır: kullanılmayan eski alan Σ%e sınırını gevşetmez', () => {
  for (const [kok, tali, lim] of [['sayac', 'trafo', 1.5], ['trafo', 'sayac', 6.5]]) {
    const p = apartman(); ad(p, 'ADP').supply = kok; ad(p, 'DUKKAN').supply = tali; // tali panoda alan pencerede kapalıdır, hesap kökünkini kullanır
    assert.equal(computeProject(p.list).get('DUKKAN').rows[0].limT, lim);
    deletePanel(p, ad(p, 'ADP')); assert.equal(computeProject(p.list).get('DUKKAN').rows[0].limT, lim);
  }
});

test('DEVRE: kopya ayrılınca kaynak devrenin elle çizilmiş güzergâhı olduğu gibi kalır', () => {
  kur(apartman(() => [])); const s = ins('VC_SPOT', 0, 0, 'E-AYDINLATMA'), at = (x) => ({ ...structuredClone(s), insertionPoint: { x, y: 0, z: 0 } }), yol = (x) => ({ type: 'LWPOLYLINE', layer: 'E-LINYE', flag: 0, _circuit: 'D1A/1', vertices: [[x - 400, 0], [x - 400, 300], [x, 300], [x, 0]].map(([a, b]) => ({ x: a, y: b, bulge: 0 })) });
  const yazi = (x) => ({ type: 'TEXT', layer: 'E-LINYE', _circuitLabel: 'D1A/1', text: 'D1A/1  NYM 3x1,5', startPoint: { x: x - 200, y: 310, z: 0 }, textHeight: 10 });
  const sym = [at(0), at(2000)]; for (const e of sym) for (const [k, v] of [['PANO', 'D1A'], ['DEVRE', '1'], ['GUC', '100']]) setAttr(doc, e, k, v);
  const id = doc.addEntities('x', [sym[0], yol(0), yazi(0), sym[1], yol(2000), yazi(2000)]);
  const ch = leftCircuitChanges(doc, [id[3]], 'D1B/1', { newId: newItemId });
  assert.deepEqual(ch.map((c) => [c.id, c.after]), [[id[4], null], [id[5], null]]);
});

test('ks talep profiline ek çarpanken geçersiz ya da 0 girilirse sonuç "uygun" olmaz; boş alan ve kullanılmayan ks sonucu etkilemez', () => {
  const hal = (ks, useKs) => { const p = apartman(), d = ad(p, 'D1A'); d.ks = ks; setPanelDemand(makePanelDemandHook(hookOptions({ profile: 'tr-ic-tesisler', useKs }, p.list))); const r = computeProject(p.list).get('D1A'); setPanelDemand(null); near(r.Pt, (useKs && +ks > 0 ? +ks : 1) * 7.1, 1e-9); return panelStatus(d, r).status; };
  for (const ks of [0, '0', 'abc', -1]) { assert.equal(hal(ks, true), 'unchecked', `ks = ${ks}`); assert.equal(hal(ks, false), 'ok', `ks = ${ks}, kullanılmıyor`); }
  for (const ks of ['', null, 1, 0.5]) assert.equal(hal(ks, true), 'ok', `ks = ${ks}`);
});

test('üst pano kaydı projede bulunmayan kök silinince tali panolar kök olur ve besleme şeklini alır', () => {
  const p = apartman(); Object.assign(ad(p, 'ADP'), { parent: 'YOK', supply: 'trafo' });
  deletePanel(p, ad(p, 'ADP')); assert.deepEqual([ad(p, 'DUKKAN').parent, ad(p, 'DUKKAN').supply], ['', 'trafo']);
});
