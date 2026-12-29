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

const PN = { name: 'ADP', ks: 1, mainKind: 'MCCB', feeder: { S: 240, n: 4 }, circuits: [] };
const RES = { main: 1600, rows: [{ no: '1', desc: 'M', phase: '3F', I: 900, InUsed: 1000, curve: 'C', S: 600 }] };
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

// ------------------------------------------------------------------ 3. DC ortak dal
/**
 * Bağımsız zaman alanı çözümü: 6 diyotlu köprü (faz başına R + L, DC dalı R + L), akü (E ve R 100 ms ile ip → Ik değerine iner),
 * ortak Rc. Geri Euler, düğüm denklemleri; diyot iletim durumu her adımda yinelenir. En kötü faz açısı taranır.
 */
function circuit({ bats = [], recs = [], Rc, T = 0.5, dt = 1e-4, N = 3 }) {
  const w = 100 * Math.PI, n = 1 + 5 * recs.length, on = 2e3, off = 1e-5;
  const solve = (A, b) => {
    for (let i = 0; i < n; i++) {
      let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
      for (let r = i + 1; r < n; r++) { const m = A[r][i] / A[i][i]; if (m) { for (let c = i; c < n; c++) A[r][c] -= m * A[i][c]; b[r] -= m * b[i]; } }
    }
    for (let i = n - 1; i >= 0; i--) { for (let c = i + 1; c < n; c++) b[i] -= A[i][c] * b[c]; b[i] /= A[i][i]; }
    return b;
  };
  let ip = 0, Ik = 0;
  for (let q = 0; q < N; q++) {
    const phi = (q * Math.PI) / 3 / N, S = recs.map(() => ({ i: [0, 0, 0], id: 0, u: [0, 0, 0], l: [0, 0, 0] })), ib = bats.map(() => 0);
    const steps = Math.round(T / dt), last = Math.round(0.02 / dt);
    let acc = 0;
    for (let s = 1; s <= steps; s++) {
      const t = s * dt, x = 1 - Math.exp(-t / 0.1);
      const Eb = (B) => 1.05 * B.UnB_V * (1 - 0.05 * x), Rb = (B) => (0.9 + 0.1 * x) * B.RB_ohm + B.RBL_ohm + B.LBBr_H / dt;
      const e = (D, k) => (Math.SQRT2 * D.c * D.UnN_V / Math.sqrt(3)) * Math.sin(w * t + phi - (k * 2 * Math.PI) / 3);
      const La = (D) => D.XN_ohm / w / dt, Rd = (D) => D.RDBr_ohm + 1e-7 + D.LDBr_H / dt;
      let v;
      for (let it = 0; it < 25; it++) {
        const A = Array.from({ length: n }, () => new Float64Array(n)), b = new Float64Array(n);
        const g2 = (i, j, g) => { A[i][i] += g; A[j][j] += g; A[i][j] -= g; A[j][i] -= g; };
        A[0][0] += 1 / Rc;
        bats.forEach((B, k) => { A[0][0] += 1 / Rb(B); b[0] += (Eb(B) + (B.LBBr_H / dt) * ib[k]) / Rb(B); });
        recs.forEach((D, k) => {
          const o = 1 + 5 * k, g = 1 / (D.RN_ohm + La(D));
          for (let f = 0; f < 3; f++) { g2(o + f, o + 4, g); const J = g * (e(D, f) + La(D) * S[k].i[f]); b[o + f] += J; b[o + 4] -= J; g2(o + f, o + 3, S[k].u[f] ? on : off); A[o + f][o + f] += S[k].l[f] ? on : off; }
          A[o + 4][o + 4] += 1e-6; g2(o + 3, 0, 1 / Rd(D)); const J = ((D.LDBr_H / dt) * S[k].id) / Rd(D); b[o + 3] -= J; b[0] += J;
        });
        v = solve(A, b);
        let ch = false;
        S.forEach((z, k) => { const o = 1 + 5 * k; for (let f = 0; f < 3; f++) { const u = +(v[o + f] > v[o + 3]), l = +(v[o + f] < 0); if (u !== z.u[f] || l !== z.l[f]) { z.u[f] = u; z.l[f] = l; ch = true; } } });
        if (!ch) break;
      }
      bats.forEach((B, k) => { ib[k] = (Eb(B) + (B.LBBr_H / dt) * ib[k] - v[0]) / Rb(B); });
      recs.forEach((D, k) => { const o = 1 + 5 * k, z = S[k]; for (let f = 0; f < 3; f++) z.i[f] = (e(D, f) + La(D) * z.i[f] + v[o + 4] - v[o + f]) / (D.RN_ohm + La(D)); z.id = (v[o + 3] - v[0] + (D.LDBr_H / dt) * z.id) / Rd(D); });
      const i = v[0] / Rc; ip = Math.max(ip, i); if (s > steps - last) acc += i;
    }
    Ik = Math.max(Ik, acc / last);
  }
  return { ip, Ik };
}
const REC = { kind: 'rectifier', UnN_V: 400, c: 1.1, RN_ohm: 0.04, XN_ohm: 0.4, RDBr_ohm: 0, LDBr_H: 0 };
const BATT = { kind: 'battery', UnB_V: 220, RB_ohm: 0.0644, RBL_ohm: 0.005, LBBr_H: 20e-6 };
const trafo = (S, uk, RD, LD) => { const Z = (uk / 100) * 400 ** 2 / S, R = 0.018 * 400 ** 2 / S; return { ...REC, RN_ohm: R, XN_ohm: Math.sqrt(Z * Z - R * R), RDBr_ohm: RD, LDBr_H: LD }; };

test('DC ortak dal: tek kaynakta Rc kaynağın dalına seri girer (614,9 A değil 828,7 A)', () => {
  // Elle: ZN = √(0,04² + 0,4²) = 0,4020 Ω; Ik(Rc = 0) = (3√2/π)·1,1·400/(√3·0,4020) = 853,4 A
  // R = 0,1 Ω seri: λ = √[(1 + 0,1²)/(1 + ((0,04 + ⅔·0,1)/0,4)²)] = √(1,01/1,0711) = 0,9710 → Ik = 828,7 A
  const T = dcShortCircuit({ sources: [REC], UnDC_V: 220, Rc_ohm: 0.1 }).total;
  near(T.Ik, 828.7, 0.0005); near(T.ip, 1255.7, 0.0005);
  const own = dcShortCircuit({ sources: [{ ...REC, RDBr_ohm: 0.1 }], UnDC_V: 220 }).total;
  near(T.Ik, own.Ik, 1e-12); near(T.ip, own.ip, 1e-12); near(T.joule, own.joule, 1e-9);
  // akü: Ik = 0,95·231/(0,0694 + 0,02) = 2454,7 A; ip = 231/(0,9·0,0644 + 0,005 + 0,02) = 2784,5 A
  const B = dcShortCircuit({ sources: [BATT], UnDC_V: 220, Rc_ohm: 0.02 }).total;
  near(B.Ik, 2454.7, 1e-4); near(B.ip, 2784.5, 1e-4);
});
test('DC ortak dal: sonuç bağımsız zaman alanı devre çözümünün belirgin altında değil', () => {
  const T0 = circuit({ recs: [REC], Rc: 0.1 });
  near(T0.Ik, 828.7, 0.005, 'devre çözümü elle hesapla doğrulanır');
  const cases = [
    [[BATT, trafo(25e3, 6, 0.02, 0.002)], [0.005, 0.02]], [[BATT, trafo(100e3, 6, 0, 0)], [0.01, 0.05]],
    [[BATT, trafo(250e3, 4, 0.005, 2e-4)], [0.005, 0.02]], [[trafo(100e3, 6, 0.01, 2e-4), trafo(250e3, 4, 0.002, 0)], [0.005]],
    [[BATT, { ...BATT, RB_ohm: 0.02, LBBr_H: 5e-5 }], [0.02]], [[trafo(250e3, 4, 0.005, 2e-4)], [0.005, 0.02]],
  ];
  for (const [src, Rcs] of cases) for (const Rc of Rcs) {
    const T = dcShortCircuit({ sources: src, UnDC_V: 220, Rc_ohm: Rc }).total;
    const c = circuit({ bats: src.filter((x) => x.kind === 'battery'), recs: src.filter((x) => x.kind === 'rectifier'), Rc });
    const tag = `${src.map((x) => x.kind[0] + (x.RB_ohm ?? x.XN_ohm.toFixed(3))).join('+')} Rc=${Rc}`;
    assert.ok(T.Ik >= 0.97 * c.Ik, `${tag}: Ik ${T.Ik.toFixed(0)} < devre ${c.Ik.toFixed(0)}`);
    assert.ok(T.ip >= 0.97 * c.ip, `${tag}: ip ${T.ip.toFixed(0)} < devre ${c.ip.toFixed(0)}`);
    const T00 = dcShortCircuit({ sources: src, UnDC_V: 220 }).total;
    assert.ok(T.Ik < T00.Ik && T.ip < T00.ip, `${tag}: Rc akımı büyütemez`);
  }
});
test('DC ortak dal: kesme kapasitesi hatası artık yakalanır; kabuller uyarı olarak yazılır', () => {
  const st = defaultState();
  st.arc.on = false;
  st.sc.sources = [{ ...newSource('rectifier'), Sr_kVA: 250, Pk_W: 3250, uk_pct: 4 }];
  Object.assign(st.sc, { Rc_ohm: 0.02, Icu_kA: 6 }); // eskiden 5,34 kA → hata yok; seri dirençle ≈ 7,98 kA
  const r = runShortCircuit(st);
  near(r.sc.total.Ik, 7980, 0.005);
  assert.ok(r.issues.some((i) => i.code === 'DC.SC.ICU' && i.severity === 'error'));
  const rc = (sources, Rc) => { const s = defaultState(); s.arc.on = false; s.sc.sources = sources; s.sc.Rc_ohm = Rc; return runShortCircuit(s).issues.filter((i) => i.code === 'DC.SC.RC'); };
  const bat = newSource('battery'), rec = newSource('rectifier'), cus = { ...newSource('custom'), ip_A: 2000, Ik_A: 100, tp_s: 0.001, tau1_s: 0.0003, tau2_s: 0.005 };
  assert.equal(rc([bat, rec], 0).length, 0);
  assert.deepEqual(rc([bat], 0.01).map((i) => i.severity), []);
  assert.ok(rc([bat, rec], 0.01).some((i) => i.severity === 'warning' && /Birden çok kaynak/.test(i.text)));
  assert.ok(rc([rec], 1).some((i) => /ρ > 1/.test(i.text)), 'direnç baskın bölge');
  assert.ok(rc([cus], 0.05).some((i) => /elle girilen kaynak/.test(i.text)));
  // elle girilen kaynakta Norton: 2000/(1 + 0,05·2000/220) = 1375 A; Ik: 100/(1 + 0,05·100/220) = 97,78 A
  const C = dcShortCircuit({ sources: [cus], UnDC_V: 220, Rc_ohm: 0.05 }).total;
  near(C.ip, 1375, 1e-5); near(C.Ik, 97.78, 1e-4);
});

// ------------------------------------------------------------------ 4. MCB seçiciliği
test('seçicilik: D100 / D40, Ik = 900 A — gecikmeli bantlar örtüşür, "tam" denmez', () => {
  // Elle, 255 A: D100 2,55·In'de en erken 1 s; D40 üst sınırı (102 A, 120 s) → (800 A, 0,1 s) doğrusu: 120·2,5^−3,44 = 5,1 s > 1 s
  const s = selectivity({ kind: 'MCB', curve: 'D', In: 100 }, { kind: 'MCB', curve: 'D', In: 40 }, 900);
  assert.equal(s.level, 'kısmi'); assert.equal(s.reason, 'gecikmeli');
  near(s.Is, 186, 0.01);
  assert.match(levelText(s), /gecikmeli bölgesinde bantlar örtüşüyor/);
  assert.equal(selectivity({ kind: 'MCB', curve: 'C', In: 63 }, { kind: 'MCB', curve: 'B', In: 16 }, 250).level, 'tam');
});
test('seçicilik: iki MCB için "tam" hiçbir yerde TCC taramasının gecikmeli örtüşmesiyle çelişmez', () => {
  let tam = 0, dusen = 0;
  for (const uc of 'BCD') for (const dc of 'BCD') for (const u of [16, 25, 40, 63, 100]) for (const d of [6, 10, 16, 25, 40]) {
    if (d >= u) continue;
    const Ik = { B: 3, C: 5, D: 10 }[uc] * u * 0.8, U = { kind: 'MCB', curve: uc, In: u }, D = { kind: 'MCB', curve: dc, In: d };
    const s = selectivity(U, D, Ik);
    if (s.level === 'tam') { tam++; assert.equal(evaluatePair(tccFromLegacy(U), tccFromLegacy(D), { Ikmax: Ik }).overloadOverlap, false, `${uc}${u}/${dc}${d}`); }
    if (s.reason === 'gecikmeli') dusen++;
  }
  assert.ok(tam > 20 && dusen > 5, `${tam} tam, ${dusen} kısmi`);
});

test('seçicilik: Is, Ik büyüyünce ya da bilinmeyince yükselmez (D100 / D40)', () => {
  const U = { kind: 'MCB', curve: 'D', In: 100 }, D = { kind: 'MCB', curve: 'D', In: 40 };
  for (const [Ik, level] of [[1100, 'yok'], [6000, 'yok'], [null, 'yok']]) {
    const s = selectivity(U, D, Ik);
    assert.equal(s.level, level); near(s.Is, 186, 0.01, `Ik ${Ik}`);
    assert.match(levelText(s), /bantlar 186 A'den itibaren örtüşüyor/); // BOYUTLANDIR / TCC ile aynı yargı
  }
  // gecikmeli örtüşmesi olmayan çiftte Is üst cihazın ani açma sınırıdır: C63 → 5·63 = 315 A
  assert.equal(selectivity({ kind: 'MCB', curve: 'C', In: 63 }, { kind: 'MCB', curve: 'B', In: 16 }, 6000).Is, 315);
});
test('DC ortak dal: ρ > 1 payı içinde kalan kesme kapasitesi doğrulanmış sayılmaz', () => {
  // Dirençli sınır (R ≫ X): gerçek Ik = (3√2/π)·1,1·400/R; standart bağıntı √3/2 katı. R = 100 Ω: 5,942 A / 5,146 A
  const lim = dcShortCircuit({ sources: [REC], UnDC_V: 220, Rc_ohm: 100 }).total;
  near(lim.Ik, 5.146, 0.002); near(lim.IkMax, 5.942, 0.002);
  const run = (sources, Rc, Icu) => { const s = defaultState(); s.arc.on = false; s.sc.sources = sources; Object.assign(s.sc, { Rc_ohm: Rc, Icu_kA: Icu }); return runShortCircuit(s); };
  const rec = { ...newSource('rectifier'), Sr_kVA: 250, Pk_W: 3250, uk_pct: 4 };
  const T = run([rec], 0.1, 100).sc.total;
  assert.ok(T.IkMax > T.Ik * 1.1);
  const mid = run([rec], 0.1, (T.Ik + T.IkMax) / 2000).issues;
  assert.ok(mid.some((i) => i.code === 'DC.SC.ICU' && i.severity === 'warning' && /KONTROL EDİLEMEDİ/.test(i.text)));
  assert.ok(!mid.some((i) => /Ik uygun/.test(i.text)), 'doğrulanmamış Ik için "uygun" yazılmaz');
  assert.ok(!run([rec], 0.1, (T.IkMax * 1.01) / 1000).issues.some((i) => i.code === 'DC.SC.ICU'));
  assert.ok(run([rec], 0.1, (T.Ik * 0.99) / 1000).issues.some((i) => i.code === 'DC.SC.ICU' && i.severity === 'error'));
  // bara gerilimini besleyemediği bulunan doğrultucu: katkısı 0, ama uyarı yazılır (150 V köprü, 220 V akü, Rc = 0,9 Ω)
  const Z = dcShortCircuit({ sources: [BATT, { ...REC, UnN_V: 150 }], UnDC_V: 220, Rc_ohm: 0.9 }).total;
  assert.equal(Z.parts[1].IkCor, 0); assert.ok(Z.notes.some((n) => /ρ > 1/.test(n)));
});
