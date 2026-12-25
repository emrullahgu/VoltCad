// rc.5 bara, mesnet, DC ortak dal ve MCB seçicilik düzeltmeleri (bağımsız Rust karşılaştırmasının bulguları)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { busbarCheck, thermalAnalysis, fillDefaults, DIN43671 } from '../src/thermal.js';
import { busbarForces, SUPPORTS } from '../src/busbar-calc.js';
import { busbarFindings } from '../src/rules/busbar.js';
import { dcShortCircuit } from '../src/dc/sc61660.js';
import { runShortCircuit, defaultState, newSource } from '../src/dc/study.js';
import { selectivity, levelText } from '../src/selectivity.js';
import { evaluatePair } from '../src/tcc/coord.js';
import { tccFromLegacy } from '../src/tcc/devices.js';
import { analyzeCabinet } from '../src/cabinet.js';
import { setHost } from '../src/ext-api.js';

const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg} ${a} ≉ ${b} (±%${rel * 100})`);

// ------------------------------------------------------------------ 1. paralel bara
const P3 = { size: '100x5', n: 3, painted: true, Ta: 35, thetaMax: 65 };
test('paralel bara: yaklaşık katsayı tek başına "uygun" dedirtmez (3 × 100×5 boyalı, 2800 A)', () => {
  // Elle: paket dış çevresi 2·(100 + 25) = 250 mm, tek bara 210 mm → yalnız dış yüzeyle √(3·250/210)·1300 = 2457 A < 2800 A
  const r = busbarCheck({ ...P3, I: 2800 });
  assert.equal(r.pass, null);
  assert.match(r.why, /3 baralı toplam akımını "Tablo akımı elle"/);
  assert.ok(r.Iallow <= r.Imax + 1e-9, 'gösterilen tahmin fiziksel üst sınırı aşmaz');
});
test('paralel bara: tek bara akımına kadar uygun, ideal ısı dengesi üst sınırının üstünde uygun değil', () => {
  assert.equal(busbarCheck({ ...P3, I: 1300 }).pass, true); // DIN 43671 tek bara boyalı 100×5: 1300 A
  assert.equal(busbarCheck({ ...P3, I: 1301 }).pass, null);
  const hi = busbarCheck({ ...P3, I: 0 }).Imax;
  // Elle (50 °C film, Δθ = 30 K, h = 0,1 m, aralık 5 mm): ν = 1,79e-5, a = 2,557e-5, k = 0,0279 → g·β·Δθ/(ν·a) = 9,81·30/(323,15·4,577e-10) = 1,990e9
  // hc = 0,59·(1,990e6)^¼·0,279 = 6,18; hr = 0,8·5,67e-8·(338,15⁴ − 308,15⁴)/30 = 6,14 W/m²K
  // El = 1,990e9·0,005⁴/0,1 = 12,44; hg = (12,44/24)·(1 − e^(−2,814))^0,75·5,58 = 2,76 W/m²K
  // Q3/Q1 = [(6,18 + 6,14)·0,125 + 2,76·0,2]/[(6,18 + 6,14)·0,105] = 2,092/1,294 = 1,617 → √(3·1,617) = 2,203 → 2863 A
  near(hi, 2863, 0.003);
  assert.equal(busbarCheck({ ...P3, I: hi * 1.001 }).pass, false);
  // bağımsız karşılaştırmanın sınırı (ε = 0,9, AC etkisi yok): 2843 A
  near(hi, 2843, 0.01);
});
test('paralel bara: sınırlar her boyutta tutarlı; tek bara ve üretici akımı eskisi gibi', () => {
  for (const [size, tab] of Object.entries(DIN43671)) for (const painted of [false, true]) {
    const I1 = tab[painted ? 1 : 0];
    for (const n of [2, 3, 4]) {
      const r = busbarCheck({ size, n, painted, I: I1 * 1.05, Ta: 35, thetaMax: 65 });
      assert.equal(r.pass, null, `${n}×${size}`);
      assert.ok(r.Imax > I1 && r.Imax <= n * I1 + 1e-6, `${n}×${size}: ideal sınır tek baranın n katını aşamaz`);
    }
    assert.equal(busbarCheck({ size, n: 1, painted, I: I1, Ta: 35, thetaMax: 65 }).pass, true);
    assert.equal(busbarCheck({ size, n: 1, painted, I: I1 * 1.001, Ta: 35, thetaMax: 65 }).pass, false);
  }
  // üretici değeri girildiyse yargı onunladır
  assert.equal(busbarCheck({ ...P3, I: 2100, Itab: 2150 }).pass, true);
  assert.equal(busbarCheck({ ...P3, I: 2200, Itab: 2150 }).pass, false);
  // yatık yerleşimde alt sınır da azaltılır; θa ≥ θmax hiçbir akımda uygun değildir
  assert.equal(busbarCheck({ ...P3, flat: true, I: 1200 }).pass, null);
  assert.equal(busbarCheck({ ...P3, Ta: 70, I: 0 }).pass, false);
});

const PN = { name: 'ADP', ks: 1, mainKind: 'MCCB', feeder: {}, circuits: [] };
const RES = { main: 1600, rows: [{ no: '1', desc: 'M', phase: '3F', I: 900, InUsed: 1000, curve: 'C', S: 0 }] };
const busSt = (o) => fillDefaults({ W: 1000, H: 2200, D: 800, vent: true, Tlim: 200, report: true, bus: { on: true, size: '100x10', n: 2, thetaMax: 105, ...o } });
test('paralel bara: ısıl analiz, rapor ve pano denetimi aynı yargıyı verir', async () => {
  const a = thermalAnalysis(PN, RES, busSt({}));
  const I1 = a.bus.Imin;
  assert.ok(I1 < 1600 * 2 && a.bus.ok);
  const cases = [[{ size: '100x5' }, null], [{ size: '20x5' }, false], [{ size: '200x10' }, true], [{ size: '100x5', Itab: 3000 }, true]];
  const { reportSection } = await import('../src/ext/thermal.js');
  for (const [o, want] of cases) {
    const st = busSt(o);
    const b = thermalAnalysis(PN, RES, st).bus;
    assert.equal(b.pass, want, JSON.stringify(o));
    // rapor
    const proj = { list: [PN], cur: 0, ext: { thermal: { panels: { ADP: st } } } };
    setHost({ project: () => proj, saveProject() {}, h: () => null, fmt: String });
    const txt = [], issues = [], findings = [];
    reportSection(new Proxy({}, { get: (_t, k) => (...x) => { if (k === 'para') txt.push(x[0]); } }), { list: [PN], res: new Map([['ADP', RES]]), issues, findings });
    const line = txt.find((s) => s.startsWith('Ana bara'));
    if (want === true) assert.match(line, /— UYGUN$/); else if (want === false) assert.match(line, /UYGUN DEĞİL$/); else assert.match(line, /KONTROL EDİLEMEDİ — 2 paralel baranın/);
    assert.equal(issues.some((s) => /Ana bara/.test(s)), want !== true);
    assert.equal(findings.some((x) => x.code === 'THERM.BUS' && x.severity === 'unchecked'), want === null);
    // pano denetimi (kural paketi ve yardımcının kullandığı bulgular)
    const A = analyzeCabinet({ pn: PN, res: RES, cab: { mode: 'manual', enclosure: { W: 1000, H: 2200, D: 800, mount: 'floor' } }, thermalSt: st });
    const f = A.findings.filter((x) => x.code === 'PANO.ISI' && /Ana bara/.test(x.message));
    assert.deepEqual(f.map((x) => x.severity), want === true ? [] : [want === false ? 'error' : 'unchecked'], JSON.stringify(o));
  }
});

// ------------------------------------------------------------------ 2. mesnet kuvveti
const FS = { ip: 52, a: 0.1, l: 0.6, b: 60, d: 10, n: 1, support: 'fs', Rp02max: 290, Fsupport: 2200 };
test('mesnet kuvveti: sınır plastik β ile (fs, 52 kA) — elastik esas kuvveti düşürmez', () => {
  // Elle: Fm = 2e-7·0,866·52000²·0,6/(0,1/0,9485) = 2665 N; σF = 0,73·2665·600/(8·1000) = 145,9 N/mm²
  // VF·Vr = 0,8·290/145,9 = 1,590; Fd,A = 1,590·0,625·2665 = 2648 N > 2200 N
  const r = busbarForces(FS);
  near(r.sigmaF, 145.9, 0.002); near(r.VFVr, 1.59, 0.002); near(r.FdA, 2648, 0.002);
  near(r.sigmaTot, 199.9, 0.002, 'eğilme gerilmesi seçili (elastik) esasta kalır');
  assert.equal(r.okSupport, false); assert.equal(r.pass, false);
  assert.ok(r.steps.some((s) => s.sym === 'σF' && Math.abs(s.v - r.sigmaF) < 1e-9));
  const proj = { list: [{ name: 'P1' }], ext: { busbar: { panels: { P1: { ...FS, ipFrom: 'manual', barFrom: 'manual' } } } } };
  assert.ok(busbarFindings(proj).some((x) => x.code === 'BARA.MESNET'));
});
test('mesnet kuvveti: elastik ve plastik esas aynı kuvveti verir; kuvvet eski sınırın altına inmez (basit ve dinamik)', () => {
  for (const support of Object.keys(SUPPORTS)) for (const n of [1, 2, 3]) for (const method of ['simple', 'dynamic']) for (const ip of [20, 45, 70, 110]) {
    const p = { ...FS, support, n, gap: 10, ls: 0.3, a: 0.2, ip, method, kappa: 1.8 };
    const e = busbarForces(p), q = busbarForces({ ...p, basis: 'plastic' });
    near(e.FdA, q.FdA, 1e-12, `${support} n=${n} ${method} ${ip} kA`);
    const old = Math.min(2.7, Math.max(1, (0.8 * 290) / e.sigmaTot)); // σtot ile bulunan eski sınır
    const eski = method === 'dynamic' ? Math.min(old, Math.min(2.7, e.dyn.VF) * e.Vr) : old;
    assert.ok(e.VFVr >= eski - 1e-9);
  }
  // elle girilen β mesnet sınırında da geçerlidir
  near(busbarForces({ ...FS, beta: 0.9 }).betaF, 0.9, 1e-12);
});
