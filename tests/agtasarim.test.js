// agtasarim (Dalga 3D): ağ görünümleri / mod paftaları (src/net/views.js), belge CSV (src/export/net/doccsv.js),
// AGTASARIM sihirbaz çekirdeği (src/net/agwizard.js). Fikstür: tests/netmodel-fixtures.js (KURGUSAL bina).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNetModel, normalizeNet } from '../src/net/model.js';
import { switchState, analyze, suggestModes, topology } from '../src/net/opmodes.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { runLoadFlow } from '../src/net/loadflow.js';
import { deviceResolver } from '../src/net/faultsim.js';
import { dimensionProject, normalizeDimSettings } from '../src/net/dimension.js';
import { newPanel, computeProject } from '../src/panel.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { CadDocument } from '../src/document.js';
import { applyOps } from '../src/ops.js';
import {
  layoutNet, modePage, modePages, pageSwitchStates, labelProviders, shortSwitch, VIEW_KINDS, VIEW_COLORS, BASE_LAYER, PAGE_MARK_RE, pageKey, PAPERS,
} from '../src/net/views.js';
import {
  DOC_CSV_SCHEMA, DOC_CSV_KINDS, docHeaders, docCsv, csvHeader, deviceRows, settingsRows, scRows, cableRows, selectivityRows, unevaluatedRows,
  coveredSwitches, deviceListCsv, settingsCsv, scListCsv, cableListCsv, selectivityDocCsv, unevaluatedCsv, docBundle,
} from '../src/export/net/doccsv.js';
import {
  normalizeWizard, buildWizardProject, wizardDimension, wizardReport, reportLines, reportCsv, viewOps, mergeBuild, scProviderFor, phaseAssign,
  defaultCable, normalizeFavorites, wizardModel, WIZ_SAMPLE, WIZ_STEPS, WIZ_DEFAULTS,
} from '../src/net/agwizard.js';
import { buswayRefFromType, SAMPLE_TYPES } from '../src/net/busway.js';
import { buildingProject, buildingNet, panel } from './netmodel-fixtures.js';

/** 2 modlu örnek: normal (K1 açık, G1 açık) ve kuplaj modu (TR2 girişi açık, K1 kapalı) + etkin olmayan üçüncü mod */
function twoModeNet() {
  const net = buildingNet();
  net.modes = [
    { id: 'NORMAL', name: 'Normal', kind: 'normal', sw: { 'Q:G1': 'open' }, active: true },
    { id: 'KUPLAJ', name: 'TR2 bakımda', kind: 'coupling', sw: { 'M:ADP-B': 'open', 'Q:K1': 'closed', 'Q:G1': 'open' }, active: true },
    { id: 'PASIF', name: 'Etkin olmayan', kind: 'other', sw: {}, active: false },
  ];
  return net;
}
const model = (net = twoModeNet(), proj = buildingProject()) => buildNetModel({ project: proj, net });

// ================================================================ views
test('views: 2 modlu örnek ağda 2 pafta, şalter durumları moddaki durumla aynı', () => {
  const M = model();
  const { pages } = modePages(M);
  assert.equal(pages.length, 2, 'yalnız etkin modlar');
  assert.deepEqual(pages.map((p) => p.mode.id), ['NORMAL', 'KUPLAJ']);
  for (const p of pages) {
    const st = pageSwitchStates(p);
    assert.equal(Object.keys(st).length, M.switches.size, 'her şalter paftada');
    for (const id of M.switches.keys()) assert.equal(st[id], switchState(M, p.mode, id), `${p.mode.id} ${id}`);
    assert.ok(p.entities.length > 50);
    assert.ok(p.entities.every((e) => e._vcnet === `pg:${p.key}` && PAGE_MARK_RE.test(e._vcnet)));
  }
  const [n, k] = pages;
  assert.equal(pageSwitchStates(n)['Q:K1'], 'open');
  assert.equal(pageSwitchStates(n)['M:ADP-B'], 'closed');
  assert.equal(pageSwitchStates(k)['Q:K1'], 'closed');
  assert.equal(pageSwitchStates(k)['M:ADP-B'], 'open');
  // açık şalter sayısı kadar yeşil "AÇIK" etiketi
  for (const p of pages) {
    const open = p.switches.filter((s) => s.state === 'open').length;
    assert.equal(p.entities.filter((e) => e.type === 'TEXT' && e.text === 'AÇIK' && e.colorIndex === VIEW_COLORS.open).length, open);
  }
  // açık şalterli dallarda yeşil bıçak çizgisi var (kapalı şalterler kırmızı)
  assert.ok(k.entities.some((e) => e.type === 'LINE' && e.colorIndex === VIEW_COLORS.open));
  assert.ok(k.entities.some((e) => e.type === 'LINE' && e.colorIndex === VIEW_COLORS.closed));
  // tüm modlar istenirse etkin olmayan da çizilir
  assert.equal(modePages(M, { all: true }).pages.length, 3);
  // açıkça seçilen modlar
  assert.equal(modePages(M, { modes: [M.net.modes[1]] }).pages[0].key, 'KUPLAJ');
});

test('views: yerleşim moddan bağımsız; kuplajla bağlı kök baralar komşu; kaynaklar üst sırada', () => {
  const M = model();
  const L1 = layoutNet(M);
  assert.deepEqual(L1.roots, ['P:ADP-A', 'P:ADP-B']);
  for (const s of M.sources) assert.equal(L1.pos.get(s).y, 0);
  assert.ok(L1.bars.get('P:ADP-A').x1 < L1.bars.get('P:ADP-B').x0, 'ADP-A solda');
  assert.ok(L1.pos.get('P:TP-1').y < L1.pos.get('P:ADP-A').y, 'tali pano aşağıda');
  assert.equal(L1.parent.get('P:TP-1').from, 'P:ADP-A');
  assert.ok(L1.lanes.has('K:K1'));
  // aynı baraya bağlı iki kaynak (TR2, G1) farklı x'te
  assert.notEqual(L1.pos.get('SRC:TR2').x, L1.pos.get('SRC:G1').x);
  // iki modun paftasında baraların geometrisi aynı (yalnız renkler değişir)
  const { pages } = modePages(M);
  const bars = (p) => p.entities.filter((e) => e.type === 'LWPOLYLINE' && e.constantWidth > 0).map((e) => e.vertices.map((v) => [v.x - p.entities[0].vertices?.[0]?.x || 0, v.y]));
  assert.equal(bars(pages[0]).length, bars(pages[1]).length);
  const geo = (p) => { const x0 = Math.min(...p.entities.filter((e) => e.layer === 'E-NET-ANTET' && e.type === 'LWPOLYLINE').map((e) => e.vertices[0].x)); return p.entities.filter((e) => e.type === 'LWPOLYLINE' && e.constantWidth > 0).map((e) => e.vertices.map((v) => [+(v.x - x0).toFixed(6), +v.y.toFixed(6)])); };
  assert.deepEqual(geo(pages[0]), geo(pages[1]));
  // enerjisiz renk: kuplaj modunda her şey enerjili; jeneratör girişi ölü değil (kaynak tarafı)
  const T = topology(M, M.net.modes[1]);
  assert.equal(T.loadsOff.length, 0);
});

test('views: renkler — enerjisiz düğüm gri, enerjili hat besleyen kaynağın renginde', () => {
  const net = twoModeNet();
  net.modes.push({ id: 'KAPALI', name: 'ADP-A kapalı', kind: 'other', sw: { 'M:ADP-A': 'open', 'Q:K1': 'open', 'Q:G1': 'open' }, active: true });
  const M = model(net);
  const p = modePage(M, M.net.modes[3]);
  assert.ok(p.deenergized.includes('P:ADP-A') && p.deenergized.includes('P:TP-1'));
  const bar = p.entities.find((e) => e.type === 'TEXT' && e.text === 'ADP-A');
  assert.equal(bar.colorIndex, VIEW_COLORS.dead);
  const barB = p.entities.find((e) => e.type === 'TEXT' && e.text === 'ADP-B');
  assert.equal(barB.colorIndex, VIEW_COLORS.palette[1], 'ADP-B ikinci kaynağın (TR2) renginde');
});

test('views: görünüm etiketleri ayrı katmanlarda (cihaz / yük akışı / kısa devre / enerji)', () => {
  const M = model();
  const md = M.net.modes[0];
  const A = analyze(M);
  const sc = scAnalyze(M, { modes: A.modes, topo: A.topo });
  const lf = runLoadFlow({ M, mode: md });
  const p = modePage(M, md, { views: ['device', 'load', 'sc', 'energy'], lf, sc });
  const on = (layer) => p.entities.filter((e) => e.layer === layer && e.type === 'TEXT').map((e) => e.text);
  assert.ok(on(VIEW_KINDS.device.layer).some((t) => /4P/.test(t)), 'kutup sayısı');
  assert.ok(on(VIEW_KINDS.load.layer).some((t) => /^U %/.test(t)), 'gerilim');
  assert.ok(on(VIEW_KINDS.load.layer).some((t) => /^I .* A · P/.test(t)), 'dal akımı');
  assert.ok(on(VIEW_KINDS.sc.layer).some((t) => /^Ik3 [\d,]+ kA/.test(t)), 'kısa devre');
  assert.ok(on(VIEW_KINDS.energy.layer).some((t) => /^ΣP/.test(t)), 'enerji');
  // görünüm seçilmezse o katmanda nesne yok
  const p2 = modePage(M, md, { views: ['device'] });
  assert.equal(p2.entities.filter((e) => e.layer === VIEW_KINDS.sc.layer).length, 0);
  assert.equal(shortSwitch('B:ADP-A/→TP-1'), '→TP-1');
  assert.equal(shortSwitch('B:ADP-A/2'), '2');
  assert.equal(shortSwitch('M:ACIL'), 'M ACIL');
  assert.equal(shortSwitch('Q:K1'), 'K1');
  const T = topology(M, md);
  assert.deepEqual(labelProviders(M, T, {}).load('bus', 'P:ADP-A'), [], 'sonuç yoksa etiket yok');
});

test('views: kâğıt seçimi, çizim birimi ölçeği, pafta anahtarı', () => {
  const M = model();
  const p = modePage(M, M.net.modes[0]);
  assert.equal(p.paper, 'A3');
  assert.equal(p.scale, 1);
  // büyük pano: 60 devre → daha büyük kâğıt
  const proj = { list: [panel('ANA', null, Array.from({ length: 60 }, (_, i) => [String(i + 1), 1]))], source: { SkQ: 500, Sr: 630, uk: 6, Ur: 400 } };
  const Mb = buildNetModel({ project: proj });
  const pb = modePage(Mb, { id: '_normal', name: 'Normal', sw: {} });
  assert.ok(PAPERS.findIndex((x) => x[0] === pb.paper) > 0, pb.paper);
  // birim: m çizimde koordinatlar 1/1000
  const pm = modePage(M, M.net.modes[0], { unit: 0.001 });
  const fr = (q) => q.entities.find((e) => e.layer === 'E-NET-ANTET' && e.type === 'LWPOLYLINE');
  assert.ok(Math.abs(fr(pm).vertices[1].x - fr(p).vertices[1].x / 1000) < 1e-9);
  assert.equal(pageKey('EM-G1'), 'EM-G1');
  assert.match(pageKey('a b/ç'), /^a_b__\.[0-9a-f]{8}$/);
});

// ================================================================ doccsv
function docSetup() {
  const proj = buildingProject();
  proj.list[0].circuits[0].tcc = newTccDevice('ETU-LSIG', { In: 250, settings: { Ir: 0.8, Isd: 5, tsd: 0.2, Ig: 0.5, tg: 0.3 } });
  const net = twoModeNet();
  const M = buildNetModel({ project: proj, net });
  const A = analyze(M);
  const sc = scAnalyze(M, { modes: A.modes, topo: A.topo });
  const D = dimensionProject(proj, { net, sc: () => sc, settings: { selectivity: true } });
  return { proj, net, M, sc, D, resolver: deviceResolver(proj), panelRes: computeProject(proj.list, proj.source) };
}

test('doccsv: her listenin CSV başlıkları belgelenmiş şemaya uyar', () => {
  const S = docSetup();
  const B = docBundle({ M: S.M, resolver: S.resolver, panelRes: S.panelRes, sc: S.sc, pairs: S.D.selectivity });
  assert.deepEqual(Object.keys(B).sort(), [...DOC_CSV_KINDS].sort());
  for (const k of DOC_CSV_KINDS) {
    const hdr = csvHeader(B[k]);
    assert.deepEqual(hdr, docHeaders(k), k);
    assert.equal(new Set(hdr).size, hdr.length, `${k}: başlıklar benzersiz`);
    assert.ok(B[k].startsWith('﻿'), 'BOM');
    // her satır aynı sütun sayısı
    for (const line of B[k].replace(/^﻿/, '').split('\r\n')) assert.equal(csvHeader(line).length, hdr.length, `${k}: ${line}`);
  }
  // kısayollar aynı başlığı verir
  assert.deepEqual(csvHeader(deviceListCsv(S.M)), docHeaders('devices'));
  assert.deepEqual(csvHeader(settingsCsv(S.M)), docHeaders('settings'));
  assert.deepEqual(csvHeader(scListCsv(S.sc)), docHeaders('shortcircuit'));
  assert.deepEqual(csvHeader(cableListCsv(S.M)), docHeaders('cables'));
  assert.deepEqual(csvHeader(selectivityDocCsv([])), docHeaders('selectivity'));
  assert.deepEqual(csvHeader(unevaluatedCsv(S.M, [])), docHeaders('unevaluated'));
  // şema sabit: belge tablosundaki ilk / son sütunlar (docs/features/agtasarim.md)
  assert.equal(docHeaders('devices')[0], 'Kategori');
  assert.equal(docHeaders('settings').at(-1), 'Ayar özeti');
  assert.equal(docHeaders('shortcircuit')[3], 'I"k3 max (kA)');
  assert.equal(docHeaders('cables').length, 15);
  assert.throws(() => docCsv('yok', []), /Bilinmeyen/);
  assert.deepEqual(csvHeader('"a""b";c'), ['a"b', 'c']);
});

test('doccsv: satır içerikleri (cihaz, ayar, kısa devre, kablo, seçicilik, değerlendirilmeyen)', () => {
  const S = docSetup();
  const dev = deviceRows(S.M, { resolver: S.resolver });
  assert.equal(dev.length, S.M.sources.length + S.M.switches.size);
  assert.equal(dev.filter((r) => r.category === 'Kaynak').length, 3);
  const k1 = dev.find((r) => r.id === 'Q:K1');
  assert.equal(k1.category, 'Kuplaj şalteri'); assert.equal(k1.normal, 'açık'); assert.equal(k1.poles, 4);
  const set = settingsRows(S.M, { resolver: S.resolver });
  const etu = set.find((r) => r.id === 'B:ADP-A/1');
  assert.equal(etu.Ir, '0,8'); assert.equal(etu.Isd, '5'); assert.equal(etu.Ig, '0,5'); assert.equal(etu.tg, '0,3'); assert.equal(etu.data, 'satır TCC kaydı');
  const mcb = set.find((r) => r.id === 'B:TP-1/1');
  assert.equal(mcb.curve, 'B'); assert.equal(mcb.Ir, '');
  assert.equal(set.find((r) => r.id === 'Q:K1').data, 'yok');
  const sc = scRows(S.sc);
  const a = sc.find((r) => r.node === 'ADP-A');
  assert.ok(+a.Ik3max.replace(',', '.') > 1);
  assert.equal(sc.filter((r) => r.kind === 'devre ucu').length, 7);
  const cab = cableRows(S.M, { panelRes: S.panelRes });
  assert.equal(cab.length, S.M.branches.size);
  const f = cab.find((r) => r.id === 'B:ADP-A/→TP-1');
  assert.equal(f.kind, 'tali pano beslemesi'); assert.ok(f.Ib !== '' && f.In !== '');
  assert.equal(cab.find((r) => r.id === 'K:K1').medium, 'kuplaj (bara bağlantısı)');
  const sel = selectivityRows(S.D.selectivity);
  assert.equal(sel.length, S.D.selectivity.length);
  const cov = coveredSwitches(S.D.selectivity);
  assert.ok(cov.has('M:TP-1') && cov.has('B:ADP-A/→TP-1'));
  const un = unevaluatedRows(S.M, S.D.selectivity, { resolver: S.resolver });
  assert.ok(un.some((r) => r.id === 'Q:K1' && /kuplaj/.test(r.reason)));
  assert.ok(un.some((r) => r.id === 'Q:G1' && /giriş/.test(r.reason)));
  assert.ok(un.every((r) => !cov.has(r.id)));
  // seçicilik verisi yoksa tüm şalterler değerlendirilmemiş
  assert.equal(unevaluatedRows(S.M, []).length, S.M.switches.size);
  assert.ok(Object.isFrozen(DOC_CSV_SCHEMA));
});

// ================================================================ sihirbaz
/** Elle kurulan proje: sihirbazın belgelediği alan eşlemesiyle (docs/features/agtasarim.md) */
function handBuilt() {
  const mk = (name, parent, ks, feeder, circuits) => {
    const p = newPanel();
    p.name = name; if (parent) p.parent = parent; else delete p.parent;
    p.U = 400; p.U1 = 230; p.ks = ks; p.supply = 'trafo'; p.feeder = feeder; p.circuits = circuits;
    return p;
  };
  const C = (no, desc, kind, phase, P, cos, L, S, cable, curve, rcd, extra = {}) => ({ no, desc, kind, phase, P, cos, L, S, cable, curve, rcd, ...extra, In: 0, ...(rcd ? { rcdIdn: 30, rcdType: 'A' } : {}) });
  const list = [
    mk('ADP', null, 0.8, { cable: 'NYY 4x(1x240)', L: 12, S: 240, mat: 'Cu', n: 1 }, [
      C('1', 'Hidrofor pompası (VFD)', 'motor', '3F', 7.5, 0.85, 35, 4, 'NYY 4x4', 'D', false, { start: 'VFD', eta: 0.89, kst: 7 }),
      C('2', 'Asansör', 'motor', '3F', 11, 0.85, 45, 4, 'NYY 4x4', 'D', false, { eta: 0.89, kst: 7 }),
    ]),
    mk('KAT-1', 'ADP', 0.7, { cable: 'NYY 5x16', L: 40, S: 16, mat: 'Cu', n: 1 }, [
      C('1', 'Aydınlatma', 'aydinlatma', 'L1', 1.2, 0.95, 30, 1.5, 'NYM 3x1,5', 'B', true),
      C('2', 'Priz', 'priz', 'L2', 2.5, 0.9, 25, 2.5, 'NYM 3x2,5', 'B', true),
      C('3', 'Klima', 'diger', 'L3', 3, 0.9, 20, 2.5, 'NYM 3x2,5', 'C', true),
    ]),
    mk('KAT-2', 'ADP', 0.7, { cable: 'NYY 5x16', L: 55, S: 16, mat: 'Cu', n: 1 }, [
      C('1', 'Aydınlatma', 'aydinlatma', 'L1', 1.2, 0.95, 30, 1.5, 'NYM 3x1,5', 'B', true),
      C('2', 'Priz', 'priz', 'L2', 2.5, 0.9, 25, 2.5, 'NYM 3x2,5', 'B', true),
    ]),
  ];
  return { list, source: { SkQ: 500, Sr: 630, uk: 6, Pk: null, Ur: 400, c: 1.1 } };
}
const noBackup = () => ({ ...JSON.parse(JSON.stringify(WIZ_SAMPLE)), backup: { on: false } });

test('sihirbaz: sihirbazla kurulan ağın BOYUTLANDIR sonucu elle kurulan ağınkiyle aynı', () => {
  const B = buildWizardProject(noBackup());
  assert.deepEqual(B.issues, []);
  const hand = handBuilt();
  assert.deepEqual(JSON.parse(JSON.stringify(B.project)), JSON.parse(JSON.stringify(hand)), 'aynı pano alanları');
  const handNet = normalizeNet({ system: 'TN-S', grid: { earthing: 'TN-S', params: { SkQmin: 250, RX: 0.1 } } });
  assert.deepEqual(B.net, handNet);
  const st = normalizeDimSettings({ normProfile: 'TR-ETTY' });
  const Rw = dimensionProject(B.project, { settings: st, net: B.net, sc: scProviderFor(B.net) });
  const Rh = dimensionProject(hand, { settings: st, net: handNet, sc: scProviderFor(handNet) });
  const strip = (R) => JSON.parse(JSON.stringify({ rows: R.rows, changes: R.changes, counts: R.counts, iterations: R.iterations, selectivity: R.selectivity }));
  assert.deepEqual(strip(Rw), strip(Rh));
  assert.ok(Rw.rows.length >= 9);
  // wizardDimension aynı sonucu verir ve kopyaya uygular (girdi değişmez)
  const before = JSON.stringify(B.project);
  const { R, project } = wizardDimension(B);
  assert.deepEqual(strip(R), strip(Rw));
  assert.equal(JSON.stringify(B.project), before);
  assert.ok(R.changes.length > 0);
  for (const ch of R.changes.filter((c) => !c.virtual)) assert.equal(project.list.find((p) => p.name === ch.pano).circuits[ch.index].S, ch.to.S);
});

test('sihirbaz: yedek jeneratör — CEP, 4 kutup, önerilen modlar; elle kurulan eşdeğer ağla aynı BOYUTLANDIR', () => {
  const B = buildWizardProject(WIZ_SAMPLE);
  assert.equal(B.net.sources.length, 1);
  assert.equal(B.net.sources[0].kind, 'gen');
  assert.equal(B.net.sources[0].bus, 'ADP');
  assert.equal(B.net.cep.bus, 'ADP');
  assert.equal(B.net.switches['M:ADP'].poles, 4);
  assert.deepEqual(B.net.modes.map((m) => m.id), ['NORMAL', 'EM-G1']);
  const M = wizardModel(B);
  const A = analyze(M);
  assert.deepEqual(A.issues.filter((i) => i.severity === 'error').map((i) => i.code), []);
  // elle: aynı ağ verisi AGMODELI'nde girilmiş gibi
  const hand = handBuilt();
  const net = { system: 'TN-S', grid: { earthing: 'TN-S', nEarth: 'cep', params: { SkQmin: 250, RX: 0.1 } }, sources: [{ id: 'G1', kind: 'gen', name: 'G1', bus: 'ADP', role: 'backup', earthing: 'TN-S', nEarth: 'cep', params: { Sr: 200, xd2: 12, cosr: 0.8, Ur: 400 }, sw: { poles: 4 } }], cep: { bus: 'ADP', note: 'AGTASARIM: ana pano PE barası' }, switches: { 'M:ADP': { poles: 4 } } };
  net.modes = suggestModes(buildNetModel({ project: hand, net }));
  const handNet = normalizeNet(net);
  assert.deepEqual(B.net, handNet);
  const st = normalizeDimSettings({});
  const strip = (R) => JSON.parse(JSON.stringify({ rows: R.rows, changes: R.changes }));
  assert.deepEqual(strip(dimensionProject(B.project, { settings: st, net: B.net, sc: scProviderFor(B.net) })), strip(dimensionProject(hand, { settings: st, net: handNet, sc: scProviderFor(handNet) })));
});

test('sihirbaz: rapor faultsim, vfdload, busbar ve unbal1 sonuçlarını içerir', () => {
  const W = JSON.parse(JSON.stringify(WIZ_SAMPLE));
  // KAT-2 beslemesi kurgusal bara kanalıyla
  W.feeders[1].feeder.busway = buswayRefFromType(SAMPLE_TYPES[0]);
  const B = buildWizardProject(W);
  const { R, project } = wizardDimension(B);
  const rep = wizardReport({ ...B, project }, { dim: R });
  for (const k of ['model', 'modes', 'sc', 'dimension', 'faultsim', 'vfd', 'busbar', 'unbal']) assert.ok(rep[k], k);
  for (const k of ['sc', 'faultsim', 'vfd', 'busbar', 'unbal']) assert.equal(rep[k].error, undefined, `${k}: ${rep[k].error}`);
  assert.equal(rep.modes.length, 2);
  assert.ok(rep.faultsim.nodes > 0);
  assert.equal(rep.vfd.count, 1);
  assert.deepEqual(rep.vfd.rows, ['ADP/1']);
  assert.equal(rep.busbar.count, 1);
  assert.equal(rep.busbar.items[0].label, 'KAT-2 besleme');
  assert.equal(rep.unbal.converged, true);
  assert.ok(rep.unbal.maxVuf >= 0);
  assert.ok(rep.sc.maxIk3.kA > 1);
  const lines = reportLines(rep);
  for (const re of [/^Kısa devre/, /^BOYUTLANDIR/, /^Arıza simülasyonu/, /^VFD yükleri: 1 devre/, /^Bara kanalı: 1 atama/, /^Dengesiz akış/]) assert.ok(lines.some((l) => re.test(l)), String(re));
  const csv = reportCsv(rep);
  assert.deepEqual(csvHeader(csv.split('\r\n').slice(2).join('\r\n')), ['Bölüm', 'Sonuç']);
});

test('sihirbaz: girdi doğrulama, faz dağıtımı, döngü / yinelenen ad / bilinmeyen üst pano', () => {
  const W = normalizeWizard({ source: { kind: 'xx', SkQmax: 100, SkQmin: 400 }, main: { name: 'a b' }, settings: { vdRef: 'zz', views: ['sc', 'yok'] } });
  assert.equal(W.source.kind, 'mvtrafo');
  assert.equal(W.source.SkQmin, 100, 'min ≤ max');
  assert.equal(W.main.name, WIZ_DEFAULTS.main.name);
  assert.equal(W.settings.vdRef, 'lv');
  assert.deepEqual(W.settings.views, ['sc']);
  const g = normalizeWizard({ source: { kind: 'grid', SkQmax: 20, Sr: 630 } });
  assert.equal(g.source.Sr, null, 'AG şebekesinde trafo yok');
  const Bg = buildWizardProject({ source: { kind: 'grid', SkQmax: 20 } });
  assert.equal(Bg.project.list[0].supply, 'sayac');
  assert.equal(buildWizardModelKind(Bg), 'grid');
  assert.deepEqual(phaseAssign([{ phase: 'auto' }, { phase: '3F' }, { phase: 'auto' }, { phase: 'auto' }, { phase: 'auto' }]).map((c) => c.phase), ['L1', '3F', 'L2', 'L3', 'L1']);
  assert.equal(defaultCable({ S: 2.5, kind: 'priz' }, false), 'NYM 3x2,5');
  assert.equal(defaultCable({ S: 4, kind: 'motor' }, true), 'NYY 4x4');
  const B = buildWizardProject({
    feeders: [
      { name: 'TP-1', parent: 'TP-2', circuits: [{ kind: 'priz', P: 1 }] },
      { name: 'TP-2', parent: 'TP-1', circuits: [] },
      { name: 'TP-3', parent: 'YOK' },
      { name: 'TP-3', circuits: [] },
    ],
  });
  const codes = B.issues.map((i) => i.code).sort();
  assert.ok(codes.includes('cycle') && codes.includes('dupName') && codes.includes('unknownParent'), codes.join());
  assert.deepEqual(B.project.list.map((p) => p.name), ['ADP', 'TP-3']);
  assert.equal(B.project.list[1].parent, 'ADP');
  // adım sınırı: kaynak adımında devresiz ana pano
  const S0 = buildWizardProject(WIZ_SAMPLE, { upTo: 'source' });
  assert.equal(S0.project.list.length, 1);
  assert.equal(S0.project.list[0].circuits.length, 0);
  assert.equal(buildWizardProject(WIZ_SAMPLE, { upTo: 'main' }).project.list.length, 1);
  assert.equal(WIZ_STEPS.length, 5);
  assert.deepEqual(normalizeFavorites([{ name: 'B', data: {} }, { name: 'A', data: WIZ_SAMPLE }, { name: 'A', data: {} }, { name: '', data: {} }]).map((x) => x.name), ['A', 'B']);
});
function buildWizardModelKind(B) { return wizardModel(B).nodes.get(wizardModel(B).defaultSource).srcKind; }

test('sihirbaz: tek hat çizimi applyOps dry-run ile önizlenir, uygulanır, yeniden üretimde eskisi silinir', () => {
  const doc = new CadDocument();
  const B = buildWizardProject(WIZ_SAMPLE);
  const M = wizardModel(B);
  const V = viewOps(M, { views: ['device'], hasLayer: (n) => doc.layers.has(n) });
  assert.equal(V.pages.length, 2);
  const nEnt = V.pages.reduce((s, p) => s + p.entities.length, 0);
  const dr = applyOps(doc, V.ops, { dryRun: true });
  assert.ok(dr.ok && dr.dryRun);
  assert.equal(dr.summary.added.length, nEnt);
  assert.ok(dr.summary.layers.includes(BASE_LAYER));
  assert.equal(doc.items.size, 0, 'dry-run belgeyi değiştirmez');
  const r = applyOps(doc, V.ops, { label: 'AGGORUNUM' });
  assert.ok(r.ok);
  assert.equal(doc.items.size, nEnt);
  const uids = [...doc.items.values()].filter((it) => it.e._vcnet === 'pg:NORMAL').map((it) => it.e.uid);
  assert.equal(uids.length, V.pages[0].entities.length);
  // yeniden üretim: eski NORMAL paftası silinir, katmanlar yeniden oluşturulmaz
  const V2 = viewOps(M, { views: ['device'], modes: [M.net.modes[0]], existing: uids, hasLayer: (n) => doc.layers.has(n) });
  assert.equal(V2.ops.filter((o) => o.op === 'layer').length, 0);
  const r2 = applyOps(doc, V2.ops, { label: 'AGGORUNUM' });
  assert.ok(r2.ok);
  assert.equal(doc.items.size, nEnt);
  doc.undo();
  assert.equal(doc.items.size, nEnt);
  doc.undo();
  assert.equal(doc.items.size, 0);
});

test('sihirbaz: projeye birleştirme (değiştir / ekle, ad çakışması)', () => {
  const B = buildWizardProject(WIZ_SAMPLE);
  const T = buildingProject();
  const bad = mergeBuild(JSON.parse(JSON.stringify(T)), null, buildWizardProject({ main: { name: 'ADP-A' } }), { mode: 'append' });
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0], /ADP-A/);
  const ap = mergeBuild(JSON.parse(JSON.stringify(T)), buildingNet(), B, { mode: 'append' });
  assert.ok(ap.ok);
  assert.equal(ap.project.list.length, T.list.length + 3);
  assert.deepEqual(ap.net.sources.map((s) => s.id), ['TR2', 'G1', 'G1-2'], 'sihirbazın G1 kimliği çakışır → G1-2');
  assert.ok(ap.errors.some((e) => /G1-2/.test(e)));
  assert.equal(ap.project.source.Sr, T.source.Sr, 'mevcut kaynak korunur');
  const rp = mergeBuild(JSON.parse(JSON.stringify(T)), buildingNet(), B, { mode: 'replace' });
  assert.deepEqual(rp.project.list.map((p) => p.name), ['ADP', 'KAT-1', 'KAT-2']);
  assert.equal(rp.project.source.Sr, 630);
  assert.deepEqual(rp.net, B.net);
});
