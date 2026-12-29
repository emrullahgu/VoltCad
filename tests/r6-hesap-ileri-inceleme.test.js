// r6 hesap-ileri bağımsız inceleme: motor kalkışı, akü sıcaklığı, sessiz varsayılanlar, yük akışı artıkları
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { polesFromSpeed, buildMotorModel, normalizeMotorDyn, normalizeMdSettings, simulateStart, loadTorqueFn, theveninProvider, endSpeed } from '../src/net/motordyn.js';
import { motorData } from '../src/net/motorstart.js';
import { tempFactor, sizeBattery } from '../src/dc/battery.js';
import { runBattery, defaultState } from '../src/dc/study.js';
import { rateCable } from '../src/mvcable/iec60287.js';
import { ieee80 } from '../src/earthgrid.js';
import { analyze, normalizeState } from '../src/harmonics.js';
import { busbarForces } from '../src/busbar-calc.js';
import { coordinate, chartModel } from '../src/mvprot.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { evaluatePair } from '../src/tcc/coord.js';
import { tccChartModel } from '../src/tcc/chart.js';
import { simulateCycle, agingChartSvg, SAMPLE_PROFILE } from '../src/net/txaging.js';
import * as i18n from '../src/i18n.js';
import fs from 'node:fs';
import { buildNetModel } from '../src/net/model.js';
import { buildNetGraph } from '../src/netgraph.js';
import { simulateFault, faultCsv, inOutLang } from '../src/net/faultsim.js';
import { newPanel } from '../src/panel.js';
import { networkLosses } from '../src/losses.js';
import { fromLfNetwork, solveUnbalanced } from '../src/net/unbal.js';
import { solveLoadFlow } from '../src/net/loadflow.js';
import { solveLoadFlowY } from '../src/net/lfybus.js';

test('kutup sayısı: senkron hızın kendisi yazılsa da doğru (1500 → 4, 1000 → 6, 750 → 8)', () => {
  for (const [n, p] of [[3000, 2], [1500, 4], [1000, 6], [750, 8], [2900, 2], [1390, 4], [1495, 4], [980, 6], [735, 8], [590, 10]]) assert.equal(polesFromSpeed(n), p, `${n}`);
  assert.equal(polesFromSpeed(1800, 60), 4); assert.equal(polesFromSpeed(1750, 60), 4);
});

const md = (o = {}) => motorData({ P: 0.75, eta: 0.78, cos: 0.79, kst: 5, cosst: 0.6, ...o }, { Unom: 400, conn: '3F' });
const start = (nN, load, method = 'DOL', opts = {}) => {
  const m = buildMotorModel(md({ start: method }), normalizeMotorDyn({ nN }), normalizeMdSettings({}));
  return { m, r: simulateStart({ mdl: m, TL: loadTorqueFn(load, m), method, opts, provider: theveninProvider({ E: 400 / Math.sqrt(3) }) }) };
};

test('küçük motor (1390 / 1420 d/dk): anma yükünde "durdu" değil, etiket hızına ulaşır', () => {
  for (const nN of [1390, 1420]) for (const load of [{ type: 'const', t0: 1, tn: 1 }, { type: 'quad', t0: 0.1, tn: 1 }]) for (const meth of ['DOL', 'YD']) {
    if (meth === 'YD' && load.type === 'const') continue; // yıldızda sabit anma momenti gerçekten kaldırılamaz
    const { r } = start(nN, load, meth, { ydTime: 2 }); // tam17b: yıldızda 0,85·ns'ye ulaşılamaz (karesel yük); üçgene geçiren, girilen zaman rölesidir
    if (meth === 'YD') assert.equal(start(nN, load, meth, { ydSwitch: 0.85 }).r.status, 'stall', 'röle süresi girilmemişse geçiş olmaz');
    assert.equal(r.status, 'ok', `${nN} ${load.type} ${meth}`);
    assert.ok(Math.abs(r.last.n - nN) < 3, `${r.last.n}`);
  }
  assert.equal(endSpeed(0.95, 0.03), 0.95); // büyük motorda ölçüt değişmez
  assert.equal(start(1390, { type: 'const', t0: 3, tn: 3 }).r.ok, false); // aşırı yük hâlâ yakalanır
});

test('etiket hızı kutup sayısıyla bağdaşmıyorsa kullanılmaz ve kabul listesinde bildirilir', () => {
  const st = normalizeMdSettings({});
  for (const nN of [1500, 1750]) {
    const m = buildMotorModel(md(), normalizeMotorDyn({ nN }), st);
    assert.equal(m.sN, st.sN); assert.ok(m.assumed.some((x) => /nN/.test(x) && /kullanılmadı/.test(x)), `${nN}`);
  }
  assert.ok(!buildMotorModel(md(), normalizeMotorDyn({ nN: 1450 }), st).assumed.some((x) => /kullanılmadı/.test(x)));
});

test('kurşun-asit akü sıcaklık çarpanı yayımlanan değerlere %1,5 içinde uyar (10 °C 1,19; 4,4 °C 1,30; 15,6 °C 1,11)', () => {
  for (const chem of ['PbA-V', 'PbA-VRLA']) for (const [T, want] of [[15.6, 1.11], [10, 1.19], [4.4, 1.3]]) {
    const v = tempFactor({ chem, T_C: T }).Tt;
    assert.ok(Math.abs(v - want) < 0.015 * want, `${T} °C: ${v}`);
  }
});

test('geçersiz isteğe bağlı değerler sessizce varsayılana dönmez: κ, CTI, LF, k', () => {
  const b = { ip: 50, l: 1, a: 0.2, b: 60, d: 10 };
  assert.equal(busbarForces({ ...b, kappa: 18 }).ok, false); assert.equal(busbarForces({ ...b, kappa: 0.5 }).ok, false);
  assert.equal(busbarForces({ ...b, kappa: '' }).kappa, 1.8); assert.equal(busbarForces({ ...b, kappa: 1.6 }).kappa, 1.6);
  assert.ok(coordinate({ cti: -1, devices: [] }).warns.some((w) => /CTI/.test(w)));
  assert.equal(coordinate({ cti: '', devices: [] }).warns.length, 0); assert.equal(coordinate({ cti: 0.25, devices: [] }).warns.length, 0);
  const w = (st) => networkLosses([], new Map(), st).warnings.filter((x) => /Yük/.test(x)).length;
  assert.equal(w({ LF: 60 }), 1); assert.equal(w({ LF: 0.6, k: -1 }), 1); assert.equal(w({ LF: '0.6', k: 0.2 }), 0); assert.equal(w({ mode: 'profile', profile: [] }), 1);
});

test('dengesiz akış: reddedilen trafo tanımı kablo modeline düşmez; dal açık, hata bildirilir', () => {
  const lf = { nodes: [{ id: 'a', Un: 34500 }, { id: 'b', Un: 400 }], sources: [{ id: 'a', E: 34500 / Math.sqrt(3), Z: { re: 0, im: 0 } }],
    branches: [{ id: 't', a: 'a', b: 'b', Z: { re: 0.01, im: 0.01 } }], loads: [{ id: 'l', node: 'b', conn: '3F', P: 10, Q: 0, model: 'P', Unom: 400 }] };
  const bad = fromLfNetwork(lf, { lines: { t: { xf: { conn: 'Dyn11', Sn: 1000, uk: 6, Pk: 10000 } } } });
  assert.equal(bad.net.branches.length, 0);
  assert.ok(bad.issues.some((i) => i.code === 'lineSpec' && i.severity === 'error'));
  assert.equal(solveUnbalanced(bad.net).energized.has('b'), false);
  assert.equal(fromLfNetwork(lf, { lines: { t: { xf: { conn: 'Dyn11', Sn: 1000, uk: 6, Pk: 10 } } } }).net.branches[0].kind, 'xf');
});

// ---- yük akışı: çözücüden bağımsız düğüm akım dengesi (Kirchhoff) ----
const c = (re, im = 0) => ({ re, im }), add = (a, b) => c(a.re + b.re, a.im + b.im), sub = (a, b) => c(a.re - b.re, a.im - b.im);
const div = (a, b) => { const d = b.re ** 2 + b.im ** 2; return c((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d); };
const abs = (a) => Math.hypot(a.re, a.im);
function drawn(ld, V) {
  const o = [c(0), c(0), c(0), c(0)];
  const el = (p, q, P, Q, Un) => {
    const U = sub(V[p], V[q]), k = abs(U) / Un, f = ld.model === 'Z' ? k * k : ld.model === 'I' ? k : 1;
    const s = div(c(P * f, Q * f), U), I = c(s.re, -s.im);
    o[p] = add(o[p], I); o[q] = sub(o[q], I);
  };
  if (ld.conn === '3F') for (const [p, q] of [[0, 1], [1, 2], [2, 0]]) el(p, q, ld.P * 1e3 / 3, ld.Q * 1e3 / 3, 400);
  else el(+ld.conn[1] - 1, 3, ld.P * 1e3, ld.Q * 1e3, 230);
  return o;
}
test('yük akışı (süpürme ve Y-bus): rastgele gözlü, dengesiz, iki kaynaklı ağlarda düğüm akım dengesi < 10 mA', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 30; k++) {
    const n = 4 + Math.floor(rnd() * 10), nodes = Array.from({ length: n }, (_, i) => ({ id: `n${i}`, Un: 400 })), branches = [], loads = [];
    for (let i = 1; i < n; i++) branches.push({ id: `b${i}`, a: `n${Math.floor(rnd() * i)}`, b: `n${i}`, Z: c(0.002 + rnd() * 0.03, 0.001 + rnd() * 0.01), Zn: c(0.002 + rnd() * 0.05, 0.002) });
    for (let j = 0; j < 3; j++) { const a = Math.floor(rnd() * n), b = Math.floor(rnd() * n); if (a !== b) branches.push({ id: `m${j}`, a: `n${a}`, b: `n${b}`, Z: c(0.01, 0.004), Zn: c(0.01, 0.004) }); }
    for (let i = 1; i < n; i++) { const conn = ['L1', 'L2', 'L3', '3F'][Math.floor(rnd() * 4)]; loads.push({ id: `l${i}`, node: `n${i}`, conn, P: rnd() * 6, Q: rnd() * 3, model: ['P', 'I', 'Z'][Math.floor(rnd() * 3)], Unom: conn === '3F' ? 400 : 230 }); }
    const sources = [{ id: 'n0', E: 231, Z: c(0.002, 0.008) }, ...(k % 2 ? [{ id: `n${n - 1}`, E: 229, Z: c(0.004, 0.01) }] : [])];
    for (const solve of [solveLoadFlow, solveLoadFlowY]) {
      const R = solve({ nodes, branches, loads, sources });
      assert.ok(R.converged);
      for (const { id } of nodes) for (let p = 0; p < 4; p++) {
        const V = R.V.get(id), s = sources.find((x) => x.id === id);
        if (s && p === 3) continue; // kaynak yıldız noktası topraklı
        let I = c(0);
        for (const b of branches) if (b.a === id || b.b === id) I = add(I, div(sub(R.V.get(b.a === id ? b.b : b.a)[p], V[p]), p === 3 ? b.Zn : b.Z));
        for (const l of loads) if (l.node === id) I = sub(I, drawn(l, V)[p]);
        if (s) { const a = [0, -2, 2][p] * Math.PI / 3; I = add(I, div(sub(c(s.E * Math.cos(a), s.E * Math.sin(a)), V[p]), s.Z)); }
        assert.ok(abs(I) < 0.01, `${id}/${p}: ${abs(I)} A`);
      }
    }
  }
});

const C240 = { cores: 1, mat: 'Cu', S: 240, dc: 18.4, R20: 0.0754, ks: 1, kp: 1, ins: 'XLPE', ti: 6.9, screen: { mat: 'Cu', type: 'wire', A: 25, t: 0.8 }, t3: 2.5, jacket: 'PE', U0: 12, U: 20 };
test('üçgen dizilişte tepe kablo toprağın üstünde kalıyorsa gerekçeyle reddedilir (T4 = NaN, I = 0 değil)', () => {
  for (const inst of [{ install: 'duct', ductDi: 180, ductDo: 200, s: 200, L: 0.2 }, { install: 'ground', s: 500, L: 0.3 }]) {
    const r = rateCable(C240, { formation: 'trefoil', bonding: 'both', rhoSoil: 1, theta0: 20, ...inst });
    assert.equal(r.ok, false); assert.ok(r.errors.some((e) => /tepe kablo/.test(e)), r.errors.join());
  }
  for (const inst of [{ install: 'ground', L: 0.7 }, { install: 'ground', s: 500, L: 0.35 }, { install: 'duct', ductDi: 180, ductDo: 200, s: 200, L: 0.8 }]) {
    const r = rateCable(C240, { formation: 'trefoil', bonding: 'both', rhoSoil: 1, theta0: 20, ...inst });
    assert.ok(r.ok && r.I > 0 && Number.isFinite(r.T4), JSON.stringify([inst, r.errors, r.I, r.T4]));
  }
});

test('topraklama ağı: denklem aralığı dışında GPR > UTp iken "güvenli" denmez', () => {
  // h = 3 m > 2,5 m: Em denklemi aralık dışı; GPR yalnız Edokunma'nın altında
  const o = { rho: 100, rhoS: 5000, hs: 0.2, Lx: 70, Ly: 70, mode: 'D', D: 7, h: 3, d: 0.01, nR: 0, ts: 0.5, tf: 0.5, IG: 600 };
  const a = ieee80(o);
  assert.ok(a.ok && a.rangeEm === false && a.checks.gpr && a.safe, 'UTp yokken GPR ≤ Edokunma yeter');
  const b = ieee80({ ...o, UTp: (a.GPR + a.Em) / 2 });
  assert.ok(b.checks.etty && !b.checks.ettyGpr, 'örnek: Em ≤ UTp < GPR');
  assert.equal(b.safe, false); assert.equal(b.undetermined, true);
  assert.equal(ieee80({ ...o, UTp: a.GPR + 1 }).safe, true);
});

test('harmonik: IL, f ve PLL-R için 0 sessizce varsayılana dönmez', () => {
  for (const k of ['IL', 'f', 'PLLR']) for (const v of [0, '0', '0,0', -1]) {
    const r = analyze(normalizeState({ [k]: v }));
    assert.ok(r.errors.some((e) => e.startsWith(k === 'PLLR' ? 'PLL-R' : k)), `${k} = ${v}: ${r.errors.join()}`);
  }
  assert.deepEqual(analyze(normalizeState({ IL: '', f: 50, PLLR: '' })).errors, []);
});

test('akü: Tt ≤ 0 ve negatif rastgele yük reddedilir; boş / sıfır rastgele yük geçerlidir', () => {
  const p = { chem: 'PbA-VRLA', periods: [{ A: 50, M: 60 }], n: 55 };
  assert.ok(sizeBattery({ ...p, random: { A: 0, M: 1 } }).ok);
  for (const x of [{ Tt: 0 }, { Tt: -1 }, { random: { A: -20, M: 1 } }]) assert.equal(sizeBattery({ ...p, ...x }).ok, false, JSON.stringify(x));
  const st = defaultState();
  assert.ok(runBattery(st).batt.ok, 'varsayılan durum');
  st.batt.random = { A: -20, M: 1 };
  const r = runBattery(st);
  assert.equal(r.batt.ok, false); assert.ok(r.issues.some((i) => i.code === 'DC.BAT.INPUT'));
});

/** Dağıtılan İngilizce katalog (birleşik) */
function loadEn() {
  const dir = new URL('../src/locales/en/', import.meta.url);
  const cat = {};
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && !x.startsWith('_'))) Object.assign(cat, JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')));
  i18n.addCatalog('en', cat);
}

test('grafik çıktıları belgenin dilinde: KORUMA ve TCC açıklamaları, yaşlanma eksen yazısı, sayı ayırıcısı', async () => {
  loadEn();
  const pts = '100; 10\n1000; 0,1', ptsMin = '80; 10\n800; 0,1';
  const st = { Ubase: 0.4, cti: 0.3, devices: [
    { id: 'a', kind: 'relay', name: 'R1', U: 34.5, ph: { I1: { on: true, mode: 'idmt', curve: 'IEC-SI', Is: 50, tms: 0.2 } }, e: { I1: { on: true, Is: 10, t: 0.5 } } },
    { id: 'b', kind: 'fuse', name: 'F1', U: 34.5, ptsMax: pts, ptsMin }], pairs: { b: { Imax: 900 } } };
  const tcc = { Un: 400, devices: [], overlays: [{ id: 'k', type: 'cable', S: 95, mat: 'Cu', ins: 'PVC' }, { id: 'm', type: 'motor', In: 65.5, kst: 6.5, tst: 5 }], Ik: { max: 12340, min: 900 } };
  const texts = () => { const m = chartModel(st), q = tccChartModel(tcc); return [...m.legend, ...m.vlines, ...q.legend, ...q.vlines].map((x) => x.label).join(' | '); };
  const age = simulateCycle({ profile: SAMPLE_PROFILE, ambient: 20, params: { R: 8, dThetaOr: 50, dThetaHr: 23 } });
  assert.match(texts(), /kesikli: toprak.*kesikli: en erken.*Ik maks F1.*Kablo 95.*65,5 A.*12,34 kA/);
  assert.match(agingChartSvg(age), />saat</);
  i18n.setOutLang('en');
  try {
    assert.match(texts(), /34\.5 kV.*dashed: earth.*dashed: earliest.*Ik max F1.*Cable 95.*65\.5 A.*Ik max 12\.34 kA/);
    assert.doesNotMatch(texts(), /kesikli|maks|Kablo|\d,\d/);
    assert.match(agingChartSvg(age), />hour</);
  } finally { i18n.setOutLang(null); }
});

test('ARIZASIM CSV: simülasyon iletileri de çıktı dilinde (arayüz dili karışmaz)', () => {
  loadEn();
  const p = Object.assign(newPanel(), { name: 'DB', feeder: { L: 5, S: 25, mat: 'Cu' }, mainKind: 'MCCB', mainIn: 63, mainIix: 10,
    circuits: [{ no: '1', desc: 'C1', kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 20, S: 2.5, Spe: 2.5, cable: 'NYY', curve: 'B', In: 16 }] });
  const project = { list: [p], source: { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400 } };
  const M = buildNetModel({ project, graph: buildNetGraph(null, project), net: { system: 'TN-S' } });
  const node = [...M.nodes.values()].find((n) => n.kind === 'load').id;
  const run = () => simulateFault(M, node, { project });
  i18n.setOutLang('en');
  try {
    const csv = faultCsv(M, inOutLang(run));
    assert.match(csv, /Fault cleared|Fault:/i);
    assert.doesNotMatch(csv, /Arıza|açar|açabilir|açmaz|maks|en geç|seçici/, csv); // şalter ve mod adları modelden gelir
    assert.match(run().cases[1].timeline[0].text, /^Arıza: Ik1 min \(faz-toprak/, 'diyalog arayüz dilinde kalır');
  } finally { i18n.setOutLang(null); }
});

// ---- ikinci inceleme ----
test('OG kablo borusu: boru çapı kabul edilince λ1 ve akım, aynı çaplar elle girilmiş gibi çıkar (eksen aralığı = boru dış çapı)', () => {
  for (const formation of ['trefoil', 'flat']) {
    const inst = { install: 'duct', formation, bonding: 'both', L: 1, rhoSoil: 1, theta0: 20 };
    const a = rateCable(C240, inst), b = rateCable(C240, { ...inst, ductDi: a.duct.Di, ductDo: a.duct.Do });
    assert.equal(a.spacing, a.duct.Do);
    assert.ok(Math.abs(a.I / b.I - 1) < 1e-9, `${formation}: ${a.I} / ${b.I}`);
    // el hesabı: üçgende λ1′ = Rs/R / (1 + (Rs/X)²), X = 2ω·10⁻⁷·ln(2s/d), s = Do, d = 18,4 + 2·6,9 + 0,8 = 33 mm
    const X = 2 * 100 * Math.PI * 1e-7 * Math.log((2 * a.duct.Do) / 33);
    assert.ok(Math.abs(a.X / X - 1) < 1e-9);
    if (formation === 'trefoil') assert.ok(Math.abs(a.lambda1 / (a.Rs / a.R / (1 + (a.Rs / X) ** 2)) - 1) < 1e-4);
  }
});

test('OG kablo: kullanılmayan boru / aralık girdisi ve geçerlilik sınırının altındaki u sessiz kalmaz', () => {
  const w = (o) => rateCable(C240, { install: 'duct', formation: 'trefoil', bonding: 'both', L: 1, rhoSoil: 1, theta0: 20, ...o }).warnings.join(' | ');
  assert.match(w({ ductDi: 30 }), /iç çapı 30 mm/); assert.match(w({ ductDi: 100, ductDo: 90 }), /dış çapı 90 mm/);
  assert.match(rateCable(C240, { install: 'ground', s: 0.2 }).errors.join(' | '), /s = 0\.2 mm/); // metre yazılmış: olanaksız aralık, akım verilmez
  assert.equal(w({ ductDi: 100, ductDo: 110, s: 200 }), ''); assert.equal(w({ install: 'ground' }), '');
  assert.match(w({ install: 'ground', L: 0.07 }), /Sığ gömme/); // De = 38,8 mm → u = 3,6
  assert.match(w({ duct: 'METAL', ductDi: 180, ductDo: 200, L: 0.35 }), /Sığ gömme/);
  assert.doesNotMatch(w({ ductDi: 180, ductDo: 200, L: 0.35 }), /Sığ gömme/); // plastik boru: Kennelly, sınır yok
});

test('TCC: tarama ızgarasından dar bant örtüşmesi de bulunur ("tam seçici" denmez)', () => {
  // üst ETU 400 A, Isd = 3,3·Ir (−%10 → 1188 A), 0,2 s · alt TM 100 A, Ii = 10·In (+%20 → 1200 A): 1188–1200 A'da üst 0,18 s'de, alt saniyelerce sonra
  const dn = newTccDevice('TM-60947', { In: 100, settings: { Ir: 1, Ii: 10 } });
  for (const [Isd, sel] of [[3.3, false], [3.33, false], [3.34, true], [3.6, true]]) {
    const up = newTccDevice('ETU-LSIG', { In: 400, settings: { Ir: 1, tr: 20, Isd, tsd: 0.2, Ii: null } });
    for (const n of [200, 400, 401]) assert.equal(evaluatePair(up, dn, { Ikmax: 20000, n }).level === 'tam', sel, `Isd ${Isd} n ${n}`);
  }
  const r = evaluatePair(newTccDevice('ETU-LSIG', { In: 400, settings: { Ir: 1, tr: 20, Isd: 3.3, tsd: 0.2, Ii: null } }), dn, { Ikmax: 20000 });
  assert.ok(Math.abs(r.Is - 1188) < 0.1, `${r.Is}`);
});

test('KORUMA: nokta tablosunda gereken uç eğrisi yoksa Δt\'nin iyimser olduğu yazılır', () => {
  const run = (a, b) => coordinate({ cti: 0.3, devices: [{ id: 'a', kind: 'fuse', name: 'F1', U: 34.5, ...a }, { id: 'b', kind: 'fuse', name: 'F2', U: 34.5, ...b }], pairs: { b: { Imax: 900 } } }).pairs[0].cases[0].warn.join(' | ');
  const up = '100; 10\n1000; 0,5', dn = '50; 1\n1000; 0,05';
  assert.equal(run({ ptsMin: up }, { ptsMax: dn }), '');
  assert.match(run({ ptsMax: up }, { ptsMax: dn }), /^üst cihazın en erken/); assert.match(run({ ptsMin: up }, { ptsMin: dn }), /^alt cihazın toplam açma/);
});

test('akü: −5 °C altında tipik sıcaklık katsayısı uyarısız kullanılmaz', () => {
  const w = (o) => sizeBattery({ periods: [{ A: 20, M: 60 }], ...o }).warnings.some((x) => /Tt çarpanını/.test(x));
  assert.equal(w({ T_C: -20 }), true); assert.equal(w({ T_C: 0 }), false); assert.equal(w({ T_C: -20, Tt: 1.8 }), false); assert.equal(w({}), false);
});
