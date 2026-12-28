// Motor verisinin bütün tüketicileri (PANO, MOTORKALKIS, JENSEC, KISADEVRE, yük akışı, pano yerleşimi) aynı etkin verimi, güç
// katsayısını ve kalkış gücünü kullanır; kabul edilen değer adıyla yazılır. Beklenen değerler elle hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel, computeProject } from '../src/panel.js';
import { sizeGenerator, startKVA, loadKVA, motorAssumed, START_METHODS } from '../src/net/sources.js';
import { computeAll, genLoadsFromPanels, genLoadsSign } from '../src/ext/losses.js';
import { buildNetModel } from '../src/net/model.js';
import { runMotorStart, MS_DEFAULTS } from '../src/net/motorstart.js';
import { buildLfNetwork, normalizeLfSettings } from '../src/net/loadflow.js';
import { topology, NORMAL_MODE } from '../src/net/opmodes.js';
import { scAnalyze } from '../src/net/shortcircuit.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const SRC = { SkQ: 250, Sr: 1000, uk: 6, Pk: 10, Ur: 400 };
function kur(circuits, ext = {}) {
  const p = Object.assign(newPanel(), { name: 'ADP', U: 400, U1: 230, ks: 1, circuits });
  const project = { list: [p], source: SRC, ext }, doc = new CadDocument();
  setHost({ doc, modelDoc: doc, app: {}, editor: {}, project: () => project, saveProject() {}, toast() {} });
  return { p, project };
}
const mot = (o = {}) => ({ no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 23, eta: 0.92, cos: 0.86, kst: 7, L: 40, cable: 'NYY 4x16', S: 16, curve: 'D', In: 80, ...o });
const etut = (project, settings = {}) => runMotorStart({ M: buildNetModel({ project }), settings });
const gen = (p) => sizeGenerator({ loads: genLoadsFromPanels([p]), diversity: 1, maxLoading: 80, xd: 0.25, dip: 15, startCap: 2.5 });

test('bulgu 3: verimi girilmemiş motorda jeneratör PANO ve MOTORKALKIS ile aynı 0,85 kabulünü kullanır', () => {
  const { p, project } = kur([mot({ eta: '' })]);
  // 23/(0,85·0,86) = 31,464 kVA; ×7 = 220,25 kVA; ×0,25·0,85/0,15 = 312,02 kVA → 350 kVA
  const G = gen(p);
  near(G.step.Sstart, 220.25, 0.01); near(G.Sreq, 312.02, 0.01); assert.equal(G.Sgen, 350);
  near(etut(project).motors[0].md.Sline, G.step.Sstart, 1e-9);
  assert.match(G.warnings.join('\n'), /η = 0,85/);
  // elle yazılan listede de aynı kabul
  near(loadKVA({ motor: true, kW: 23, cos: 0.86, eta: '' }), 31.464, 0.001);
});

test('bulgu 4: sürücülü motorun kalkış gücü kilitli rotor akımına bağlı değildir', () => {
  const S = (kst, x = {}) => { const { p, project } = kur([mot({ P: 55, eta: 0.94, cos: 0.95, pfIn: 0.95, start: 'VFD', kst, ...x })]); const G = gen(p); near(etut(project).motors[0].md.Sline, G.step.Sstart, 1e-9); return G; };
  // 55/(0,94·0,95) = 61,59 kVA; sürekli 61,59/0,8 = 76,99; çökme 61,59·0,25·0,85/0,15 = 87,25 → 100 kVA
  for (const k of [7, 4, '']) { const G = S(k); near(G.step.Sstart, 61.59, 0.005); near(G.Sreq, 87.25, 0.01); assert.equal(G.Sgen, 100); }
  near(S(7, { vfdK: 1.5 }).step.Sstart, 1.5 * 61.59, 0.01);
  assert.match(S(7).warnings.join('\n'), /Pompa.*1×In/);
  assert.doesNotMatch(S(7, { vfdK: 1 }).warnings.join('\n'), /×In/, 'girilen değer kabul diye yazılmaz');
  // listede Ist/In elle değiştirilse de sürücünün kalkış gücü değişmez
  const { p } = kur([mot({ start: 'VFD', vfdK: 1.5 })]), [l] = genLoadsFromPanels([p]);
  near(startKVA({ ...l, kst: 4 }), startKVA(l), 1e-9);
});

test('kalkış yöntemi kabulleri tek yerde: JENSEC varsayılanı MOTORKALKIS ayarıyla aynıdır', () => {
  assert.equal(START_METHODS.VFD.x, MS_DEFAULTS.vfdK); assert.equal(START_METHODS.SS.x, MS_DEFAULTS.ssLim); near(START_METHODS.AT.k, MS_DEFAULTS.atTap ** 2, 1e-12);
  const m = { motor: true, kW: 30, cos: 0.85, eta: 0.92, kst: 4 }; // S = 30/(0,92·0,85) = 38,363 kVA
  near(startKVA({ ...m, start: 'SS' }), 3 * 38.363, 0.01); near(startKVA({ ...m, start: 'SS', kst: 2.5 }), 2.5 * 38.363, 0.01);
  assert.deepEqual(motorAssumed({ ...m, start: 'SS' }), ['Ist = 3×In']); assert.deepEqual(motorAssumed({ ...m, start: 'DOL' }), []);
});

test('sürücü giriş güç katsayısı motorunkinden düşükse MOTORKALKIS de hattın kVA değerini kullanır', () => {
  const { p, project } = kur([mot({ P: 55, eta: 0.94, cos: 0.9, pfIn: 0.7, start: 'VFD' })]);
  const S = 55 / (0.94 * 0.7); // 83,59 kVA; motorun cos φ'siyle 65,01 olurdu
  const md = etut(project).motors[0].md, r = computeProject([p], SRC).get('ADP').rows[0];
  near(md.Sline, S, 1e-9); near(gen(p).step.Sstart, S, 1e-9); near(r.motor.Ist, (S * 1000) / (Math.sqrt(3) * 400), 1e-6); near(md.Iline, r.motor.Ist, 1e-6);
});

test('motor türünde olmayan sürücülü yük jeneratör listesinde de ayrı kalkış yüküdür (P şebekeden çekilen güçtür)', () => {
  const { p, project } = kur([{ ...mot({ P: 40, cos: 0.9, start: 'VFD', vfdK: 1.4, desc: 'Yük' }), kind: 'diger' }]), L = genLoadsFromPanels([p]);
  assert.equal(L.length, 1); assert.equal(L[0].motor, true); near(startKVA(L[0]), 1.4 * 40 / 0.9, 1e-9);
  near(etut(project).motors[0].md.Sline, startKVA(L[0]), 1e-9);
});

test('kalkış verisi sLR ya da kod harfiyle girilmiş motorda PANO ve KISADEVRE 7 kabul etmez', () => {
  // sLR 9 kVA/kW: kst = 9·0,92·0,86 = 7,1208 · kod K: üst sınır 9 kVA/hp = 12,064 kVA/kW → 9,545
  for (const [x, k] of [[{ kst: '', slr: 9 }, 7.1208], [{ kst: '', kstCode: 'K' }, (9 / 0.746) * 0.92 * 0.86]]) {
    const { p, project } = kur([mot(x)]), r = computeProject([p], SRC).get('ADP').rows[0].motor, md = etut(project).motors[0].md;
    near(r.kst, k, 1e-3); near(r.kst, md.kst, 1e-9); assert.equal(r.kstAssumed, false);
    const sc = scAnalyze(buildNetModel({ project }), { settings: { motors: 'on' } });
    assert.ok(!sc.issues.some((i) => i.code === 'motorAssumed'), 'kst kabul edilmedi');
    near(startKVA(genLoadsFromPanels([p])[0]), md.Sline, 0.05);
  }
});

test('rastgele motorlar: PANO, MOTORKALKIS, yük akışı ve JENSEC aynı çalışma ve kalkış gücünü verir', () => {
  let s = 20261229; const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647, sec = (a) => a[Math.floor(rnd() * a.length)], r2 = (a, b) => +(a + (b - a) * rnd()).toFixed(3);
  for (let i = 0; i < 150; i++) {
    const c = mot({ P: r2(0.5, 200), eta: sec(['', undefined, r2(0.7, 0.97)]), cos: sec([r2(0.6, 0.98), r2(0.6, 0.98), '']), kst: sec(['', r2(2, 9), r2(2, 9)]), start: sec(['', 'DOL', 'YD', 'AT', 'SS', 'VFD', 'VFD']), phase: sec(['3F', '3F', '3F', 'L2']) });
    if (rnd() < 0.3) c.pfIn = r2(0.6, 1); if (rnd() < 0.3) c.vfdK = r2(0.8, 2); if (rnd() < 0.3) c.startLim = r2(1.5, 6); if (rnd() < 0.3) c.startTap = r2(0.5, 0.9); if (rnd() < 0.2) { delete c.start; c.loadType = 'vfd'; }
    if (rnd() < 0.1) c.slr = r2(4, 12);
    const ms = rnd() < 0.3 ? { vfdK: r2(1, 2), ssLim: r2(2, 5), atTap: r2(0.5, 0.8) } : {}, not = JSON.stringify([c, ms]);
    const { p, project } = kur([c], { motorstart: ms }), [l] = genLoadsFromPanels([p]), row = computeProject([p], SRC).get('ADP').rows[0], M = buildNetModel({ project }), md = runMotorStart({ M, settings: ms }).motors[0].md;
    near(startKVA(l), md.Sline, 2e-3 * md.Sline, not);
    near(l.kW / (+l.eta || 0.85), row.Pel, 1e-9 * row.Pel, not);
    const ld = buildLfNetwork(M, topology(M, NORMAL_MODE), normalizeLfSettings({}), {}).net.loads[0]; near(ld.P, row.Pel, 1e-9 * row.Pel, not);
    if (c.cos > 0) near(loadKVA(l), (row.I * (c.phase === '3F' ? Math.sqrt(3) * 400 : 230)) / 1000, 1e-6 * loadKVA(l), not); // cos φ boşsa PANO yalnız alt sınır bilir
    // kabul edilen her değer adıyla yazılır
    const a = motorAssumed(l).join(); if (!(c.eta > 0)) assert.match(a, /η = 0,85/, not); assert.equal(/cos φ/.test(a), !(c.cos > 0) && !/VFD/.test(l.start) || (!(c.cos > 0) && !(c.pfIn < 0.85)), not);
    assert.equal(/Ist\/In/.test(a), !(c.kst > 0) && !(c.slr > 0) && !['VFD'].includes(l.start), not);
  }
});

test('eski projede kayıtlı liste: değerleri yeterli motorun izi değişmez, eksik verimli listenin sonucu doğru kabulle hesaplanır', () => {
  const { p } = kur([mot()]); assert.equal(genLoadsSign(genLoadsFromPanels([p])), JSON.stringify([[23, 0.86, 0.92, 7, true, 'DOL']]));
  // eski sürümün AT / VFD izi (startFactor = hat / kilitli rotor, 4 basamak) yeni listeyle eşittir
  kur([mot()]); const v = kur([mot({ start: 'VFD', vfdK: 1.5 })]).p;
  assert.equal(genLoadsSign(genLoadsFromPanels([v])), JSON.stringify([[23, 0.86, 0.92, 7, true, 'VFD', +(1.5 / 7).toFixed(4)]]));
  const eski = [{ name: 'M', kW: 23, cos: 0.86, eta: 0.92, kst: 7, motor: true, start: 'VFD', startFactor: 0.2143 }];
  near(startKVA(eski[0]), 1.5 * 23 / 0.92 / 0.86, 0.01);
  const e = kur([mot({ eta: '' })]).p, loads = genLoadsFromPanels([e]), A = computeAll({ list: [e], source: SRC, st: { gen: { loads, from: genLoadsSign(loads) } } });
  assert.equal(A.gen.stale, false); assert.equal(A.gen.rows[0].S.toFixed(3), '31.464');
});

test('belge dili: kabul edilen kalkış değerleri dilden bağımsız yazılır, listedeki yöntem değişince eski katsayı kalkar', () => {
  assert.deepEqual(motorAssumed({ motor: true, start: 'VFD' }), ['cos φ = 0,85', 'η = 0,85', 'Ist = 1×In']);
  assert.deepEqual(motorAssumed({ motor: true, cos: 0.9, eta: 0.9, kst: 6, start: 'AT' }), ['a = 0,65']);
  assert.deepEqual(motorAssumed({ motor: true, cos: 0.9, eta: 0.9, kst: 6, start: 'SS', startX: 2 }), []);
});
