// Ağ modeli (src/net/model.js) + işletme modları ve topraklama kuralları (src/net/opmodes.js)
// Fikstür: iki trafolu + jeneratörlü kurgusal bina (tests/netmodel-fixtures.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNetModel, normalizeNet, serializeNet, isEmptyNet, resolveBus, switchList, sourceEquivalent, emptyNet, modelSummary } from '../src/net/model.js';
import {
  topology, feedPath, downstreamOf, sourcesOf, earthingCheck, analyze, suggestModes, runModes, envelope, modeMatrix, modesCsv, switchState, NORMAL_MODE, CLAUSE,
} from '../src/net/opmodes.js';
import { transformerZ } from '../src/sc60909.js';
import { buildNetGraph, SRC, TR } from '../src/netgraph.js';
import { buildingProject, buildingNet, panel } from './netmodel-fixtures.js';

const build = (patch = (n) => n, proj = buildingProject()) => buildNetModel({ project: proj, net: patch(buildingNet()) });
const codes = (arr, sev = null) => arr.filter((i) => !sev || i.severity === sev).map((i) => i.code);
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));

test('model: kaynaklar, baralar, dallar ve şalterler netgraph anahtarlarıyla kurulur', () => {
  const M = build();
  assert.deepEqual(M.sources, [TR, 'SRC:TR2', 'SRC:G1']);
  for (const b of ['P:ADP-A', 'P:ADP-B', 'P:TP-1', 'P:TP-2', 'P:ACIL']) assert.equal(M.nodes.get(b)?.kind, 'bus', b);
  // TR (proje kaynağı) yalnız ADP-A'yı besler; ADP-B'nin ana şalteri TR2'nin giriş şalteridir
  assert.ok(M.branches.has('I:TR/ADP-A'));
  assert.ok(!M.branches.has('I:TR/ADP-B'));
  assert.deepEqual(M.branches.get('I:TR2').switches, ['M:ADP-B']);
  assert.equal(M.switches.get('M:ADP-B').role, 'incomer');
  assert.equal(M.switches.get('M:ADP-B').poles, 4);
  assert.deepEqual(M.branches.get('I:G1').switches, ['Q:G1']);
  assert.equal(M.switches.get('Q:G1').normal, 'open', 'yedek kaynak normalde açık');
  assert.deepEqual(M.branches.get('K:K1').switches, ['Q:K1']);
  assert.equal(M.switches.get('Q:K1').normal, 'open');
  // tali pano: üst besleme şalteri + ana şalter aynı dalda
  assert.deepEqual(M.branches.get('B:ADP-A/→TP-1').switches, ['B:ADP-A/→TP-1', 'M:TP-1']);
  assert.equal(M.switches.get('M:TP-1').role, 'main');
  // devreler yük olarak, netgraph C: anahtarıyla
  assert.equal(M.nodes.get('C:ADP-A/1').kind, 'load');
  assert.equal(M.nodes.get('C:ADP-A/1').P, 10);
  assert.equal(M.nodes.get('C:ADP-A/1').phases, 3);
  assert.equal(M.branches.get('B:ADP-A/1').kind, 'circuit');
  const S = modelSummary(M);
  assert.equal(S.sources, 3); assert.equal(S.couplings, 1); assert.equal(S.loads, 7); assert.ok(near(S.kW, 38));
  // proje kaynağı parametreleri
  const tr = M.nodes.get(TR);
  assert.equal(tr.srcKind, 'mvtrafo'); assert.equal(tr.params.Sr, 1000); assert.equal(tr.params.SkQmax, 500); assert.equal(tr.earthing, 'TN-S');
  assert.equal(resolveBus(M, 'adp-b'), 'P:ADP-B');
  assert.equal(resolveBus(M, 'YOK'), null);
  // devre şalterleri listede varsayılan olarak yok
  assert.ok(switchList(M).every((s) => s.role !== 'circuit'));
  assert.equal(switchList(M)[0].role, 'incomer');
  assert.deepEqual(M.issues, []);
});

test('model: verilen netgraph ile aynı sonuç; trafosuz projede AG şebeke kaynağı', () => {
  const proj = buildingProject();
  const G = buildNetGraph(null, proj);
  const M = buildNetModel({ project: proj, graph: G, net: buildingNet() });
  assert.equal(M.G, G);
  const p2 = { list: [panel('ANA', null, [['1', 3]])], source: { SkQ: 20 } };
  const M2 = buildNetModel({ project: p2 });
  assert.deepEqual(M2.sources, [SRC]);
  assert.equal(M2.nodes.get(SRC).srcKind, 'grid');
  assert.ok(M2.nodes.get(SRC).earthingAssumed);
  assert.ok(M2.branches.has('I:SRC/ANA'));
});

test('normal mod: iki ada, her biri tek kaynak, tüm yükler enerjili', () => {
  const M = build();
  const T = topology(M);
  assert.equal(T.loadsOff.length, 0);
  assert.ok(near(T.kWOn, 38));
  const iA = T.islands[T.islandOf.get('P:ADP-A')], iB = T.islands[T.islandOf.get('P:ADP-B')];
  assert.notEqual(iA, iB);
  assert.deepEqual(iA.sources, [TR]);
  assert.deepEqual(iB.sources, ['SRC:TR2']);
  assert.deepEqual(sourcesOf(T, 'C:TP-1/1'), [TR]);
  assert.deepEqual(sourcesOf(T, 'C:ACIL/1'), ['SRC:TR2']);
  assert.ok(!T.islands.some((I) => I.parallel));
  assert.deepEqual(codes(T.issues), []);
  // besleme yolu ve alt ağaç
  const p = feedPath(T, 'C:TP-1/2');
  assert.deepEqual(p.map((x) => x.node), [TR, 'P:ADP-A', 'P:TP-1', 'C:TP-1/2']);
  assert.deepEqual(p.map((x) => x.branch), [null, 'I:TR/ADP-A', 'B:ADP-A/→TP-1', 'B:TP-1/2']);
  assert.ok(downstreamOf(T, 'P:ADP-B').includes('C:ACIL/1'));
  assert.ok(!downstreamOf(T, 'P:ADP-B').includes('C:TP-1/1'));
  // bara sistem tipi kaynaktan iner
  assert.equal(T.busSys.get('P:TP-2'), 'TN-S');
});

test('TR1 devre dışı: kuplaj kapanınca ADP-A TR2 üzerinden beslenir', () => {
  const M = build();
  const mode = { id: 'OUT', name: 'TR1 arıza', kind: 'coupling', sw: { 'M:ADP-A': 'open', 'Q:K1': 'closed' } };
  const T = topology(M, mode);
  assert.equal(T.loadsOff.length, 0);
  assert.deepEqual(sourcesOf(T, 'C:TP-1/1'), ['SRC:TR2']);
  assert.ok(feedPath(T, 'P:TP-1').some((x) => x.branch === 'K:K1'));
  assert.equal(switchState(M, mode, 'Q:K1'), 'closed');
  assert.equal(switchState(M, mode, 'M:ADP-B'), 'closed');
  // kuplaj açık kalırsa ADP-A tarafı enerjisiz
  const T2 = topology(M, { id: 'X', name: 'TR1 arıza, kuplaj açık', kind: 'coupling', sw: { 'M:ADP-A': 'open' } });
  assert.deepEqual(T2.loadsOff.sort(), ['C:ADP-A/1', 'C:ADP-A/2', 'C:TP-1/1', 'C:TP-1/2']);
  assert.ok(near(T2.kWOff, 20));
  assert.ok(codes(T2.issues).includes('deenergized'));
  assert.equal(T2.issues.find((i) => i.code === 'deenergized').severity, 'info');
});

test('jeneratör (acil) modu: trafolar açık, G1 tüm binayı besler; paralel ve kilit denetimi', () => {
  const M = build();
  const em = { id: 'EM', name: 'Jeneratör', kind: 'emergency', sw: { 'M:ADP-A': 'open', 'M:ADP-B': 'open', 'Q:G1': 'closed', 'Q:K1': 'closed' } };
  const T = topology(M, em);
  assert.equal(T.loadsOff.length, 0);
  for (const c of ['C:TP-1/1', 'C:ACIL/1', 'C:ADP-B/1']) assert.deepEqual(sourcesOf(T, c), ['SRC:G1']);
  // normal modda kuplaj kapanırsa TR1 ve TR2 paralel: izin yoksa hata
  const par = { id: 'P', name: 'Kuplaj kapalı', kind: 'parallel', sw: { 'Q:K1': 'closed' } };
  const Tp = topology(M, par);
  assert.ok(Tp.islands.some((I) => I.parallel));
  assert.deepEqual(codes(Tp.issues, 'error'), ['parallelNotAllowed']);
  const Tp2 = topology(M, { ...par, allowParallel: true });
  assert.deepEqual(codes(Tp2.issues, 'error'), []);
  assert.ok(codes(Tp2.issues).includes('parallel'));
  // jeneratör + trafo paralel (G1 kapalı, normal mod)
  const Tg = topology(M, { id: 'G', name: 'G1 senkron', kind: 'other', sw: { 'Q:G1': 'closed' } });
  assert.ok(codes(Tg.issues, 'error').includes('parallelNotAllowed'));
  // kilitli kuplajın durumu değiştirilemez
  const Ml = build((n) => { n.couplings[0].locked = true; return n; });
  assert.ok(codes(topology(Ml, par).issues, 'error').includes('lockedChanged'));
});

test('yönlü kuplaj: ters yönde besleme hatası', () => {
  const M = build((n) => { n.couplings[0].dir = 'a2b'; return n; }); // yalnız ADP-A → ADP-B
  const ok = topology(M, { id: 'a', name: 'TR2 arıza', sw: { 'M:ADP-B': 'open', 'Q:K1': 'closed' } });
  assert.ok(!codes(ok.issues).includes('reverseCoupling'));
  const bad = topology(M, { id: 'b', name: 'TR1 arıza', sw: { 'M:ADP-A': 'open', 'Q:K1': 'closed' } });
  assert.deepEqual(codes(bad.issues, 'error'), ['reverseCoupling']);
});

test('TN-S çok kaynak: fikstür kurallara uyar (CEP + 4P + yıldız noktası CEP\'te)', () => {
  const M = build();
  const E = earthingCheck(M);
  assert.equal(E.groups.length, 1);
  const G = E.groups[0];
  assert.deepEqual(G.sources, [TR, 'SRC:TR2', 'SRC:G1']);
  assert.ok(G.needsCep);
  assert.equal(G.cep, 'P:ADP-A');
  assert.deepEqual(G.fourPole.sort(), ['M:ADP-A', 'M:ADP-B', 'Q:G1', 'Q:K1']);
  assert.deepEqual(codes(E.issues), []);
});

test('TN-S çok kaynak: CEP yok / 3 kutup / bilinmeyen kutup / kaynakta N-PE / karışık sistem tipi', () => {
  let E = earthingCheck(build((n) => { n.cep.bus = ''; return n; }));
  const cep = E.issues.find((i) => i.code === 'cepMissing');
  assert.equal(cep.severity, 'error');
  assert.ok(cep.text.includes(CLAUSE.multiSource));
  assert.match(CLAUSE.multiSource, /444\.4\.6/);
  E = earthingCheck(build((n) => { n.sources[0].sw.poles = 3; return n; }));
  const p3 = E.issues.find((i) => i.code === 'poles3');
  assert.deepEqual(p3.ids, ['M:ADP-B']);
  assert.ok(p3.text.includes('444.4.7'));
  E = earthingCheck(build((n) => { n.couplings[0].poles = null; return n; }));
  assert.deepEqual(E.issues.filter((i) => i.code === 'polesUnknown').map((i) => [i.severity, i.ids[0]]), [['unchecked', 'Q:K1']]);
  // proje kaynağının giriş şalteri (M:ADP-A) kutup ayarı kaldırılırsa denetlenemez
  E = earthingCheck(build((n) => { n.switches = {}; return n; }));
  assert.deepEqual(E.issues.filter((i) => i.code === 'polesUnknown').map((i) => i.ids[0]), ['M:ADP-A']);
  E = earthingCheck(build((n) => { n.sources[1].nEarth = 'local'; return n; }));
  assert.deepEqual(codes(E.issues, 'error'), ['localStarEarth']);
  E = earthingCheck(build((n) => { n.sources[1].earthing = 'TT'; return n; }));
  assert.ok(codes(E.issues, 'error').includes('mixedEarthing'));
  // CEP grubun dışında
  E = earthingCheck(build((n) => { n.buses = [{ name: 'BASKA', extra: true }]; n.cep.bus = 'BASKA'; return n; }));
  assert.ok(codes(E.issues, 'error').includes('cepOutside'));
});

test('tek kaynak ya da birbirine bağlanamayan kaynaklar: CEP / 4P gerekmez', () => {
  // kuplaj ve jeneratör yok: TR ve TR2 ayrı gruplar
  const M = build((n) => { n.couplings = []; n.sources = n.sources.slice(0, 1); n.cep.bus = ''; n.switches = {}; n.sources[0].sw.poles = 3; return n; });
  const E = earthingCheck(M);
  assert.equal(E.groups.filter((g) => g.buses.length).length, 2);
  assert.deepEqual(codes(E.issues), []);
  // TN-C çok kaynak: uyarı
  const Mc = build((n) => { n.system = 'TN-C'; n.grid.earthing = 'TN-C'; return n; });
  assert.ok(codes(earthingCheck(Mc).issues, 'warn').includes('tncMulti'));
});

test('PEN yeniden birleştirilemez: TN-S altında TN-C bara hatadır; TN-C-S → TN-S uygundur', () => {
  const bad = build((n) => { n.buses = [{ name: 'TP-1', sys: 'TN-C' }]; return n; });
  const T = topology(bad);
  const e = T.issues.find((i) => i.code === 'penRecombine');
  assert.ok(e && e.severity === 'error' && e.ids[0] === 'P:TP-1');
  assert.ok(e.text.includes('543.4'));
  const ok = build((n) => { n.grid.earthing = 'TN-C-S'; n.sources.forEach((s) => { s.earthing = 'TN-C-S'; }); n.buses = [{ name: 'TP-1', sys: 'TN-S' }]; return n; });
  const T2 = topology(ok);
  assert.ok(!codes(T2.issues).includes('penRecombine'));
  assert.equal(T2.busSys.get('C:TP-1/1'), 'TN-S');
  const tt = build((n) => { n.buses = [{ name: 'TP-2', sys: 'TT' }]; return n; });
  assert.ok(codes(topology(tt).issues, 'warn').includes('sysSeparation'));
});

test('önerilen modlar, tüm modların çözümlemesi ve zarf (belirleyici mod)', () => {
  const M = build();
  const modes = suggestModes(M);
  assert.deepEqual(modes.map((m) => m.id), ['NORMAL', 'OUT-TR', 'OUT-TR2', 'EM-G1']);
  assert.equal(modes[0].sw['Q:G1'], 'open');
  assert.equal(modes[1].sw['M:ADP-A'], 'open');
  assert.equal(modes[1].sw['Q:K1'], 'closed', 'kaynaksız taraf kuplajla bağlanır');
  assert.equal(modes[3].sw['Q:G1'], 'closed');
  assert.equal(modes[3].sw['Q:K1'], 'closed');
  const A = analyze(M, modes);
  assert.equal(A.counts.error, 0, JSON.stringify(A.issues.filter((i) => i.severity === 'error')));
  for (const m of modes) assert.equal(A.topo.get(m.id).loadsOff.length, 0, m.id);
  // zarf: TR2'nin beslediği en büyük güç (TR1 devre dışı modunda tüm bina)
  const R = runModes(M, modes);
  const env = envelope(R, (T) => T.islands.filter((I) => I.sources.includes('SRC:TR2')).reduce((s, I) => s + I.kW, 0), 'max');
  assert.equal(env.mode, 'OUT-TR');
  assert.ok(near(env.value, 38));
  const envMin = envelope(R, (T) => T.islands.filter((I) => I.sources.includes('SRC:TR2')).reduce((s, I) => s + I.kW, 0), 'min');
  assert.equal(envMin.mode, 'OUT-TR2');
  assert.equal(envMin.value, 0);
  // matris ve CSV
  const mx = modeMatrix(M, modes);
  const k1 = mx.find((r) => r.sw.id === 'Q:K1');
  assert.deepEqual(k1.cells.map((c) => c.state), ['open', 'closed', 'closed', 'closed']);
  assert.deepEqual(k1.cells.map((c) => c.explicit), [false, true, true, true]);
  const csv = modesCsv(M, A);
  assert.ok(csv.startsWith('﻿'));
  assert.ok(csv.includes('ŞALTER × MOD MATRİSİ'));
  assert.ok(csv.includes('TR2 devre dışı'));
});

test('kayıtlı mod yoksa örtük normal mod; bara tipinin moda göre değişmesi uyarılır', () => {
  const M = build();
  const A = analyze(M);
  assert.deepEqual(A.modes, [NORMAL_MODE]);
  const Mx = build((n) => { n.sources[1].earthing = 'TN-C-S'; n.modes = suggestModes(buildNetModel({ project: buildingProject(), net: buildingNet() })); return n; });
  const Ax = analyze(Mx);
  assert.ok(codes(Ax.issues, 'warn').includes('sysByMode'));
  assert.ok(codes(Ax.issues, 'error').includes('mixedEarthing'));
});

test('kaynak eşdeğeri: trafo sc60909 ile aynı, jeneratör KG düzeltmeli, KGK akım sınırlı', () => {
  const M = build();
  const tr2 = sourceEquivalent(M.nodes.get('SRC:TR2'));
  const T = transformerZ({ Sr: 1000, uk: 6, Pk: 10.5, Ur: 400, cmax: 1.1 });
  const Z = (1.1 * 400 * 400) / 500e6, XQ = Z / Math.sqrt(1 + 0.01);
  assert.ok(near(tr2.R, 0.1 * XQ + T.R));
  assert.ok(near(tr2.X, XQ + T.X));
  const g = sourceEquivalent(M.nodes.get('SRC:G1'));
  const Xd = 0.12 * 400 * 400 / 400e3, KG = 1.1 / (1 + 0.12 * 0.6);
  assert.ok(near(g.X, KG * Xd));
  assert.ok(near(g.R, KG * 0.15 * Xd));
  assert.ok(near(g.KG, KG));
  const ups = sourceEquivalent({ srcKind: 'ups', params: { Sr: 60, Ur: 400, Ilimit: 1.5 } });
  assert.equal(ups.R, null);
  assert.ok(near(ups.Ilim, 1.5 * 60e3 / (Math.sqrt(3) * 400)));
  assert.equal(sourceEquivalent({ srcKind: 'gen', params: { Sr: 0 } }), null);
});

test('normalizeNet: geçersiz kayıtları atar, varsayılanları tamamlar; serileştirme gidiş-dönüş', () => {
  const N = normalizeNet({
    system: 'tn-s', sources: [{ id: 'G1', kind: 'gen', bus: 'X' }, { id: 'G1', kind: 'gen' }, { id: 'a/b', kind: 'gen' }, { id: 'Z', kind: 'nuclear' }, { id: 'TR', kind: 'trafo' }],
    couplings: [{ id: 'G1', a: 'A', b: 'B' }, { id: 'K1', a: 'A', b: 'B', poles: 5 }], switches: { 'M:A': { poles: 4 }, 'M:B': { poles: 2 } },
    modes: [{ id: 'X', sw: { a: 'open', b: 'bozuk' } }, { id: 'X' }], activeMode: 'YOK', junk: 1,
  });
  assert.equal(N.system, 'TN-S');
  assert.deepEqual(N.sources.map((s) => s.id), ['G1']);
  assert.equal(N.sources[0].role, 'backup');
  assert.equal(N.sources[0].sw.normal, 'open');
  assert.equal(N.sources[0].params.xd2, 12);
  assert.deepEqual(N.couplings.map((c) => [c.id, c.poles, c.normal]), [['K1', null, 'open']]);
  assert.deepEqual(Object.keys(N.switches), ['M:A']);
  assert.deepEqual(N.modes.map((m) => m.id), ['X', 'X_']);
  assert.deepEqual(N.modes[0].sw, { a: 'open' });
  assert.equal(N.activeMode, 'X');
  assert.ok(!('junk' in N));
  assert.ok(isEmptyNet(emptyNet()));
  assert.equal(serializeNet(null), undefined);
  assert.equal(serializeNet(emptyNet()), undefined);
  const full = normalizeNet(buildingNet());
  assert.deepEqual(normalizeNet(JSON.parse(JSON.stringify(serializeNet(full)))), full);
});

test('model bulguları: bilinmeyen bara, kendine kuplaj, eski şalter ayarı, eksik üst pano', () => {
  const proj = buildingProject();
  proj.list.push(panel('YETIM', 'YOK', [['1', 1]]));
  const M = build((n) => { n.sources.push({ id: 'X1', kind: 'ups', bus: 'HAYALET' }); n.couplings.push({ id: 'K9', a: 'TP-1', b: 'TP-1' }); n.switches['M:SILINDI'] = { poles: 4 }; return n; }, proj);
  const c = codes(M.issues);
  assert.ok(c.includes('unknownBus'));
  assert.ok(c.includes('couplingSelf'));
  assert.ok(c.includes('staleSwitch'));
  assert.ok(c.includes('missingParent'));
  const T = topology(M);
  assert.ok(T.loadsOff.includes('C:YETIM/1'));
  assert.equal(T.issues.find((i) => i.code === 'deenergized').severity, 'warn');
});
