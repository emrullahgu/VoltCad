// Dördüncü bağımsız inceleme: boş girdi 0 sayılmaz, atlanan hat söylenir, aynı seçenek iki komutta aynı sonucu verir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel, examplePanel, computeProject, panelStatus, panelEntities, balancePhases, feederPhases } from '../src/panel.js';
import { balanceNewPhases } from '../src/autocircuit.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities, computeCost, costCsv, normalizeState } from '../src/boqcost.js';
import { compareAlternatives, selectTransformer, tierCheck } from '../src/net/sources.js';
import { networkLosses, fillDefaults } from '../src/losses.js';
import { selectivity } from '../src/selectivity.js';
import { electricalReport } from '../src/elreport.js';
import { buildNetModel } from '../src/net/model.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { dimensionProject } from '../src/net/dimension.js';
import { initPanelUI, panelDialog } from '../src/ui/panel-ui.js';

const near = (a, b, msg = '') => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), `${msg} ${a} ≈ ${b}`);
const dev = (no, o = {}) => ({ no, desc: 'Priz', kind: 'priz', phase: 'L1', P: 1, cos: 0.9, L: 10, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 0, rcd: true, rcdIdn: 30, rcdType: 'A', ...o });
const pano = (name, o = {}) => ({ ...newPanel(), name, supply: 'trafo', Icn: 25, feeder: { cable: 'NYY 4x50', L: 50, S: 50, mat: 'Cu' }, circuits: [dev('1')], ...o });
const kaynak = (o = {}) => ({ SkQ: '', Sr: 100, uk: 4, Pk: 1.75, Ur: 400, c: 1.1, ...o });

test('boş x′ kısa devre zincirinde de 0,08 Ω/km sayılır', () => {
  const ik = (x) => computeProject([pano('A', { x })], kaynak()).get('A').Ik3;
  assert.equal(ik(''), ik(0.08));
  assert.ok(ik(0) > ik(0.08), 'yazılmış 0 geçerlidir');
});

test('PkrT girilmemişse Ze üst sınırdır: otomatik kesme olduğundan iyi görünmez', () => {
  const calc = (Pk) => computeProject([pano('A'), pano('B', { parent: 'A', feeder: { cable: 'NYY 5x10', L: 20, S: 10, mat: 'Cu' } })], kaynak({ Pk }));
  // el hesabı: |ZT| = uk·U²/S = 0,04·400²/100e3 = 0,064 Ω; döngü (2·Z1 + Z0)/3 = ZT; kablo R = 2·1,2·L/(56·S), X = 2·0,08·L/1000
  const ZT = 0.064, Rc = (2 * 1.2 * 50) / (56 * 50), Xc = (2 * 0.08 * 50) / 1000;
  const RT = (1.75e3 * 400 * 400) / 1e10, XT = Math.sqrt(ZT * ZT - RT * RT);
  const var_ = calc(1.75), yok = calc('');
  near(var_.get('A').Ze, Math.hypot(RT + Rc, XT + Xc), 'Pk var');
  near(yok.get('A').Ze, ZT + Math.hypot(Rc, Xc), 'Pk yok');
  assert.ok(yok.get('A').Ze >= var_.get('A').Ze && yok.get('B').Ze >= var_.get('B').Ze);
  assert.deepEqual([yok.get('B').zeBound, var_.get('B').zeBound], [true, false]);
  // KISADEVRE söyler, BOYUTLANDIR kısa devre sonucunun büyük Ik1min değerini kullanmaz
  const sc = (Pk) => { const project = { list: [pano('A')], source: kaynak({ Pk }) }; return { project, R: scAnalyze(buildNetModel({ project }), {}) }; };
  assert.ok(sc('').R.issues.some((i) => i.code === 'noPk' && i.severity === 'unchecked'));
  assert.ok(!sc(1.75).R.issues.some((i) => i.code === 'noPk'));
  const { project, R } = sc(''), bus = R.buses.find((b) => b.pano === 'A' || b.name === 'A'), Ze = computeProject(project.list, project.source).get('A').Ze;
  assert.ok(bus.Ik1min > (0.9 * 230) / Ze);
  const satir = dimensionProject({ list: project.list, source: project.source }, { sc: () => R }).rows[0];
  near(satir.Ik1minBus, (0.9 * 230) / Ze);
});

test('besleme %e sınırı 0 iken pano "uygun" değildir (düşüm hiç denetlenmezdi)', () => {
  const st = (limit) => { const p = pano('A', { limit, Ze: 0.1, Ik3: 3 }); return panelStatus(p, computeProject([p]).get('A')); };
  assert.equal(st(3).status, 'ok'); assert.equal(st('').status, 'ok');
  assert.equal(st(0).status, 'unchecked'); assert.ok(st(0).level.some((q) => q.code === 'PNL.PDATA' && /%e = 0/.test(q.text)));
});

test('boyu girilmemiş besleme ve devre metrajda, maliyette ve kayıpta adıyla söylenir', () => {
  const list = [pano('A', { feeder: { cable: 'NYY 5x16', L: '', S: 16, mat: 'Cu' }, circuits: [dev('1'), dev('2', { P: '', L: '' }), dev('3', { desc: 'Yedek', P: 0, L: '' })] })];
  const not = projectBoq(list).notes.find((n) => /boyu girilmemiş/.test(n));
  assert.match(not, /A beslemesi/); assert.match(not, /A\/2/); assert.doesNotMatch(not, /A\/3/);
  const q = costQuantities(list);
  assert.ok(q.issues.some((s) => /A beslemesi/.test(s)));
  assert.match(costCsv({ ...computeCost(q.rows, normalizeState({})), noLen: q.noLen }), /A beslemesi, A\/2/);
  const uy = (l) => networkLosses(l, computeProject(l), fillDefaults({}), {}).warnings.filter((w) => /kaybı hesaba katılmadı/.test(w));
  assert.match(uy(list)[0], /A\/2, A$/);
  // yazılmış 0 m besleme bilinen değerdir
  const tam = [pano('A', { feeder: { cable: 'NYY 5x16', L: 0, S: 16, mat: 'Cu' } })];
  assert.ok(!projectBoq(tam).notes.some((n) => /boyu girilmemiş/.test(n))); assert.deepEqual([costQuantities(tam).issues, uy(tam)], [[], []]);
});

test('faz dengeleme: tali pano yükü ve motorun elektriksel gücü iki komutta da sayılır', () => {
  const alt = pano('B', { parent: 'A', ks: 1, circuits: [dev('1', { P: 6, S: 10, cable: 'NYM 3x10' })] });
  const ust = pano('A', { circuits: [dev('1', { P: 2 }), dev('2', { P: 2, phase: 'L1' })] });
  const base = feederPhases(computeProject([ust, alt]).get('A'));
  near(base.L1, 6); near(base.L2 + base.L3, 0);
  balancePhases(ust, base);
  assert.deepEqual(ust.circuits.map((c) => c.phase).sort(), ['L2', 'L3']);
  const yeni = pano('A', { circuits: [dev('1', { P: 2 })] });
  balanceNewPhases(yeni, ['1'], base); assert.equal(yeni.circuits[0].phase, 'L2');
  // P = 1 kW mil, η = 0,5 → Pel = 2 kW (L1) > 1,5 kW (L2): yeni devre L3, sonraki L2
  const m = pano('A', { circuits: [dev('1', { kind: 'motor', P: 1, eta: 0.5, phase: 'L1' }), dev('2', { P: 1.5, phase: 'L2' }), dev('3', { P: 1.6 }), dev('4', { P: 0.1 })] });
  balanceNewPhases(m, ['3', '4']); assert.deepEqual(m.circuits.slice(2).map((c) => c.phase), ['L3', 'L2']);
});

test('trafo karşılaştırması: boş kayıp / fiyat en ucuz seçenek olmaz, kademe denetimi "uygun" demez', () => {
  const alts = [{ name: 'tam', Sr: 630, P0: 1, Pk: 6, price: 1000 }, { name: 'boş', Sr: 630, P0: '', Pk: '', price: '' }];
  const c = compareAlternatives(alts, { price: 1, years: 20, rate: 5 });
  assert.equal(c.best.name, 'tam'); assert.equal(c.rows[1].ok, false); assert.match(c.rows[1].error, /girilmedi/);
  assert.equal(compareAlternatives([{ ...alts[0], price: 0 }], { price: 1, years: 20, rate: 5 }).best.name, 'tam');
  const s = selectTransformer({ loadKVA: 400, criterion: 'toc', alternatives: [alts[1]], cap: {} });
  assert.equal(s.criterion, 'technical'); assert.ok(s.warnings.some((w) => /^boş: /.test(w)));
  const kademe = [{ Sr: 630, P0max: 750, Pkmax: 6000 }];
  assert.equal(tierCheck({ Sr: 630, P0: 0.5, Pk: '' }, kademe).ok, null);
  assert.equal(tierCheck({ Sr: 630, P0: 0.9, Pk: '' }, kademe).ok, false);
  assert.equal(tierCheck({ Sr: 630, P0: 0.5, Pk: 5 }, kademe).ok, true);
});

test('K eğrisi seçicilikte B sayılmaz: 14·32 = 448 A ≥ C63 alt sınırı 315 A', () => {
  const up = { kind: 'MCB', curve: 'C', In: 63 };
  assert.equal(selectivity(up, { kind: 'MCB', curve: 'K', In: 32 }, 200).level, 'yok');
  assert.equal(selectivity(up, { kind: 'MCB', curve: 'B', In: 32 }, 200).level, 'tam');
});

test('rapor ve çizim: bilinmeyen koruma "≥ In" yazılmaz, null / boş gerilim yazısı çıkmaz', async () => {
  const p = pano('A', { U1: null, Ze: 0.1, Ik3: 3, circuits: [dev('1', { P: '', Iz: 30 }), dev('2', { phase: null })] });
  const yazi = panelEntities(new CadDocument(), p, [0, 0], 2.5, [p]).entities.map((e) => e.text).filter(Boolean).join('|');
  assert.doesNotMatch(yazi, /null|undefined|NaN/); assert.match(yazi, /400\/\? V/);
  const out = [];
  class Doc { constructor() { return new Proxy(this, { get: (_, k) => (k === 'build' ? () => new Uint8Array() : (...a) => { out.push(...a.filter((x) => typeof x === 'string')); }) }); } }
  const q = pano('A', { Ze: 0.1, Ik3: 3, circuits: [dev('1', { P: '', Iz: 30 })] });
  await electricalReport([q], {}, null, { Doc });
  assert.ok(out.some((s) => /30 A \(elle\) \? In/.test(s)), out.filter((s) => /elle\)/.test(s)).join());
});

test('pano penceresi: K eğrisi ve seçilmemiş faz B / L1 gibi görünmez; şalter seçilemeyen tali pano "null" yazmaz', () => {
  installDom();
  Object.defineProperty(El.prototype, 'options', { configurable: true, get() { return this.querySelectorAll('option'); } });
  const f = new El('form'), dlg = new El('div'); document.body.append(dlg); dlg.append(f);
  setHost({ h, $: () => dlg, fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), toast() {}, openDlg: (fn) => new Promise((res) => { fn(f, res, () => {}); }), modelDoc: new CadDocument(), editor: {}, app: {} });
  const pn = pano('A', { circuits: [dev('1', { curve: 'K' }), dev('2', { phase: '' })] }), alt = pano('B', { parent: 'A', circuits: [dev('1', { phase: '3F', P: 2000, S: 300, cable: 'NYY 5x300' })] });
  const list = [pn, alt];
  initPanelUI({ project: { list, cur: 0, source: null }, current: pn, save() {}, projectResult: (p) => computeProject(list).get(p.name), descendants: () => new Set(['A']) });
  panelDialog();
  const secili = f.querySelectorAll('select').map((s) => s.querySelectorAll('option').find((o) => o.selected)?.value);
  assert.ok(secili.includes('K')); assert.equal(secili.filter((v) => v === 'L1').length, 1);
  assert.doesNotMatch(f.textContent, /null|undefined|NaN/);
});

test('AUTODEVRE "tüm devreleri dengele" pano penceresindeki dengelemeyle aynı sonucu verir; sonuç başlığı çevrilir', async () => {
  const { setup, openDialog, change, settle, registry } = await import('./_diyalog.js');
  await import('../src/ext/autocircuit.js');
  const { ensureSymbolBlock } = await import('../src/symbols.js');
  const { ensureAttdefs, setAttr } = await import('../src/electrical.js');
  const { setLang, getLang, addCatalog } = await import('../src/i18n.js');
  globalThis.localStorage ??= { getItem: () => null, setItem() {} };
  const doc = new CadDocument(), sym = (name, x) => { ensureSymbolBlock(doc, name); ensureAttdefs(doc, name); return { type: 'INSERT', layer: '0', name, insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 }; };
  doc.units = 4;
  const panoSym = sym('VC_ANA_PANO', 0); setAttr(doc, panoSym, 'PANO', 'A');
  doc.commit('ekle', [{ id: 'p', before: null, after: panoSym }, { id: 'a', before: null, after: sym('VC_PRIZ_TOPRAKLI', 1000) }, { id: 'b', before: null, after: sym('VC_PRIZ_TOPRAKLI', 2000) }, { id: 'c', before: null, after: sym('VC_PRIZ_TOPRAKLI', 5000) }, { id: 'd', before: null, after: sym('VC_PRIZ_TOPRAKLI', 5500) }]);
  (await import('../src/arrays.js')).createRectArray(doc, ['c', 'd'], { rows: 1, cols: 2, rowSpacing: 0, colSpacing: 3000, angle: 0 }, { assoc: true });
  const alt = pano('B', { parent: 'A', ks: 1, circuits: [dev('1', { P: 6, S: 10, cable: 'NYM 3x10' })] }), ust = pano('A', { circuits: [] });
  const H = setup([ust, alt], doc);
  H.editor.sel = new Set(['a', 'b']);
  const eski = getLang(); addCatalog('en', { Faz: 'Phase' }); setLang('en');
  try {
    const f = await openDialog(H, registry.actions.autocircuit);
    const q = (n) => f.querySelectorAll('input').concat(f.querySelectorAll('select')).find((i) => i.name === n || i.getAttribute('name') === n);
    await change(q('maxCount-priz'), '1');
    q('phase').value = 'all';
    f.querySelectorAll('button').find((b) => /Oluştur/.test(b.textContent)).fire('click'); await settle();
    assert.deepEqual(H.bad, []);
    assert.deepEqual(ust.circuits.map((c) => c.phase).sort(), ['L2', 'L3'], 'B panosunun 6 kW yükü L1’dedir');
    assert.ok(H.open.querySelectorAll('th').some((x) => x.textContent === 'Phase'));
    assert.match(H.open.textContent, /4 priz . armatür sembolü ilişkili dizi içinde/, 'dağıtılmayan semboller söylenir');
  } finally { setLang(eski); }
});

test('asistan faz dengeleme önerisi tali pano yükünü sayar', async () => {
  const { panelSchedule } = await import('../src/agent/tools/elec-panel.js');
  const alt = pano('B', { parent: 'A', ks: 1, circuits: [dev('1', { P: 6, S: 10, cable: 'NYM 3x10' })] }), ust = pano('A', { circuits: [dev('1', { P: 2 }), dev('2', { P: 2 })] });
  const r = panelSchedule({ list: [ust, alt] }, { panel: 'A', suggest: ['balance'] }), b = (r.suggestions || r.head?.suggestions).balance;
  assert.deepEqual(b.changes.map((x) => x.to).sort(), ['L2', 'L3']);
  // fazlar 6 / 2 / 2 kW: (6 − 2) / (10/3) = %120
  assert.equal(b.unbalance_after_pct, 120);
});

test('TESISATDENETIM: ilişkili dizi ve blok içindeki atanmamış semboller varken "tümü atanmış" denmez', async () => {
  const { setup, openDialog, registry } = await import('./_diyalog.js');
  await import('../src/ext/autocircuit.js');
  const { ensureSymbolBlock } = await import('../src/symbols.js');
  const { ensureAttdefs, setAttr } = await import('../src/electrical.js');
  const { createRectArray } = await import('../src/arrays.js');
  const { auditInstallation } = await import('../src/autocircuit.js');
  const { electricalAudit } = await import('../src/agent/tools/elec-audit.js');
  const doc = new CadDocument(); doc.units = 4;
  const sym = (x, o = {}) => { ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI'); ensureAttdefs(doc, 'VC_PRIZ_TOPRAKLI'); const e = { type: 'INSERT', layer: '0', name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 }; for (const [k, v] of Object.entries(o)) setAttr(doc, e, k, v); return e; };
  doc.commit('a', [{ id: 'a', before: null, after: sym(0, { PANO: 'A', DEVRE: '1', GUC: '1000' }) }, { id: 'b', before: null, after: sym(1000) }, { id: 'c', before: null, after: sym(1500) }]);
  createRectArray(doc, ['b', 'c'], { rows: 2, cols: 3, rowSpacing: 1000, colSpacing: 3000, angle: 0 }, { assoc: true });
  const project = { list: [pano('A')], source: null }, A = auditInstallation(doc, project, { unitM: 0.001 });
  assert.deepEqual([A.unassigned.count, A.unassigned.nested.n, A.unassigned.inBlock.n], [0, 12, 0]);
  const g = electricalAudit(doc, project);
  assert.equal(g.counts.unassigned, 12); assert.ok(g.findings.some((q) => q.section === 'unassigned' && q.nested && q.count === 12));
  const f = await openDialog(setup(project.list, doc), registry.actions.installaudit);
  assert.match(f.textContent, /12 priz \/ armatür sembolü ilişkili dizi içinde/); assert.doesNotMatch(f.textContent, /sembolleri bir devreye atanmış/);
  // sıradan blok (lejant olabilir): bulgu değildir, denetlenmediği yazılır
  const L = new CadDocument(); L.units = 4; ensureSymbolBlock(L, 'VC_PRIZ_TOPRAKLI');
  L.blocks.set('LEJANT', { name: 'LEJANT', basePoint: { x: 0, y: 0 }, entities: [sym(0), sym(100)] });
  L.commit('l', [{ id: 'l', before: null, after: { type: 'INSERT', layer: '0', name: 'LEJANT', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 } }]);
  const B = auditInstallation(L, { list: [] }); assert.deepEqual([B.total, B.unassigned.nested.n, B.unassigned.inBlock.n], [0, 0, 2]);
  assert.match((await openDialog(setup([], L), registry.actions.installaudit)).textContent, /Blok içindeki 2 priz/);
});

test('yeni devrenin fazı: çizimden güncelleme, "+ Devre" ve AUTODEVRE aynı fazı seçer (motor η, tali pano yükü)', async () => {
  const { setup, openDialog, settle } = await import('./_diyalog.js');
  const { phasePicker } = await import('../src/panel.js');
  // Pel: L1 = 1/0,5 = 2 kW, L2 = 1,5 kW, L3 = 1,8 kW → L2 (mil gücüyle bakılsaydı L1)
  const m = () => pano('A', { circuits: [dev('1', { kind: 'motor', P: 1, eta: 0.5 }), dev('2', { P: 1.5, phase: 'L2' }), dev('3', { P: 1.8, phase: 'L3' })] });
  assert.equal(phasePicker({ list: [m()] }, m())(), 'L2');
  // tali panonun 6 kW yükü L1'de: yeni devreler L2, L3
  const alt = pano('B', { parent: 'A', ks: 1, circuits: [dev('1', { P: 6, S: 10, cable: 'NYM 3x10' })] }), ust = pano('A', { circuits: [] });
  const f = await openDialog(setup([ust, alt]), panelDialog), ekle = f.querySelectorAll('button').find((b) => b.textContent === '+ Devre');
  ekle.fire('click'); ekle.fire('click'); await settle();
  assert.deepEqual(ust.circuits.map((c) => c.phase), ['L2', 'L3']);
  const { syncPanel, ensureAttdefs, setAttr } = await import('../src/electrical.js'), { ensureSymbolBlock } = await import('../src/symbols.js');
  const doc = new CadDocument(), N = 'VC_PRIZ_TOPRAKLI'; ensureSymbolBlock(doc, N); ensureAttdefs(doc, N);
  doc.commit('x', ['1', '2'].map((no, i) => { const e = { type: 'INSERT', layer: '0', name: N, insertionPoint: { x: i * 1000, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 }; for (const [k, v] of [['PANO', 'A'], ['DEVRE', no], ['GUC', '1000']]) setAttr(doc, e, k, v); return { id: no, before: null, after: e }; }));
  ust.circuits = []; syncPanel(ust, doc, 0.001, { autoPhase: phasePicker({ list: [ust, alt] }, ust) });
  assert.deepEqual(ust.circuits.map((c) => c.phase), ['L2', 'L3']);
});

test('kablo adı olmayan hat çizimde null yazmaz', () => {
  const p = pano('A', { circuits: [dev('1', { cable: null })], feeder: { L: 10, S: 16 } });
  const e = panelEntities(new CadDocument(), p, [0, 0], 2.5, [p]).entities.filter((x) => x.type === 'TEXT');
  assert.ok(e.every((x) => typeof x.text === 'string' && !/null|undefined/.test(x.text)), JSON.stringify(e.map((x) => x.text)));
});

test('metraj ve maliyet: ilişkili dizi içindeki sembollerin tek tek sayılmadığı söylenir', async () => {
  const { ensureSymbolBlock } = await import('../src/symbols.js'), { createRectArray } = await import('../src/arrays.js');
  const doc = new CadDocument(); ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI');
  doc.commit('a', ['a', 'b'].map((id, i) => ({ id, before: null, after: { type: 'INSERT', layer: '0', name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: i * 1000, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 } })));
  const var_ = () => [projectBoq([], doc).notes, costQuantities([], doc).issues].map((l) => l.some((n) => /ilişkili dizi.*VC_ARRAY_1/.test(n)));
  assert.deepEqual(var_(), [false, false]);
  createRectArray(doc, ['a', 'b'], { rows: 2, cols: 3, rowSpacing: 1000, colSpacing: 3000, angle: 0 }, { assoc: true });
  assert.deepEqual(var_(), [true, true]);
  assert.ok(!costQuantities([], doc, null, { nested: true }).issues.some((n) => /ilişkili dizi/.test(n)), 'iç içe sayımda uyarı gerekmez');
  assert.equal(costQuantities([], doc, null, { nested: true }).rows.find((r) => /priz/i.test(r.item)).qty, 12);
});

test('TALEP: boş ks 0 sayılmaz, eksik yük ve bilinmeyen akım söylenir, yinelenen pano adında sekme boş kalmaz', async () => {
  const { setup, openTab, registry } = await import('./_diyalog.js');
  const D = await import('../src/demand.js');
  const { setPanelDemand } = await import('../src/panel.js');
  await import('../src/ext/demand.js');
  // el hesabı: kural k = 0,5; 2 kW → Pt = 2·0,5·ks; boş ks = 1
  const prof = { id: 'x', name: 'x', rules: {}, default: { method: 'constant', factor: 0.5 } };
  const geri = setPanelDemand(D.makePanelDemandHook({ profileFor: () => prof, useKs: () => true }));
  try { for (const [ks, Pt] of [['', 1], [null, 1], [1, 1], [0.7, 0.7]]) near(computeProject([pano('A', { ks, circuits: [dev('1', { P: 2 })] })]).get('A').Pt, Pt, `ks=${ks}`); } finally { geri(); }
  const oz = (l) => D.loadSummary(l, computeProject(l), {});
  assert.deepEqual([oz([pano('A', { ks: '' })]).panels[0].k, oz([pano('A')]).building.buildingFactor], [1, 1]);
  const u = oz([pano('A', { U: '' })]); assert.deepEqual([u.panels[0].I, u.building.I], [null, null]);
  const eksik = [pano('A', { circuits: [dev('1'), dev('2', { P: '' }), dev('3', { desc: 'Yedek', P: 0 })] }), pano('B', { parent: 'A', circuits: [dev('7', { cos: '' })] })];
  assert.deepEqual(oz(eksik).incomplete, ['A/2', 'B/7']); assert.match(D.summaryCsv(oz(eksik)), /A.2, B.7/); assert.equal(D.incompleteText(oz([pano('A')])), '');
  setup(eksik); assert.match((await openTab('demand')).textContent, /eksik devreler: A.2, B.7/);
  const H = setup([pano('A'), pano('A')]); let yazildi = 0; H.saveBlob = async () => { yazildi++; };
  assert.match((await openTab('demand')).textContent, /Pano hesabı yapılamadı/);
  const { exportCsv } = await import('../src/ext/demand.js'); await assert.rejects(exportCsv(), /Pano hesabı yapılamadı/); assert.equal(yazildi, 0);
  assert.ok(registry.tabs.some((x) => x.key === 'demand'));
});

test('KISADEVRE: kaynağı girilmemiş yeni panoda motor notu "Infinity" yazmaz', () => {
  const p = pano('A', { feeder: { cable: 'NYY 5x16', S: 16, L: '', mat: 'Cu' }, circuits: [dev('1', { kind: 'motor', phase: '3F', P: 5.5 })] });
  const tx = scAnalyze(buildNetModel({ project: { list: [p], source: null } }), {}).issues.map((i) => i.text).join('|');
  assert.match(tx, /Motor katkısı ihmal edildi.*— kA/); assert.doesNotMatch(tx, /Infinity|NaN|∞/);
});
