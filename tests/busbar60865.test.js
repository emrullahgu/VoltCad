// IEC 60865-1 rijit bara kısa devre kuvvetleri (src/busbar-calc.js) — Dalga 3B "busbar".
// Örnek hesaplar IEC 60865-2 TARZINDADIR ama standarttaki örnek değil: girdiler kendi seçimimiz, beklenen değerler testte bağıntılardan
// ve bağımsız kaba kuvvet (filaman toplamı) ile elle hesaplanır; kabul ±%2. Bu örnekler kodun iç tutarlılığını gösterir; yayımlanmış
// IEC 60865-2 örneği (lisanslı metin) burada YOKTUR. Kaynaktan bağımsız doğrulamalar tests/busbar-fix.test.js içindedir: zaman alanında
// doğrudan Biot–Savart kuvvet tepesi ↔ Fm3 ve kiriş frekans denklemlerinin sayısal kökleri ↔ γ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MU0, rectForceX, thinStripK, effectiveDistances, busbarForces, dynamicResponse, vfBound, plasticityFactor, sthr, thermalWithstand,
  ipFromCabinet, barFromThermal, panelBusbarInput, SUPPORTS, GAMMA_SUB, rxFromKappa, forceShape,
} from '../src/busbar-calc.js';
import { barGeometry } from '../src/thermal.js';
import { busbarFindings } from '../src/rules/busbar.js';

const near = (a, b, rel = 0.02, msg = '') => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${msg} ${a} ≠ ${b} (±${rel * 100}%)`);

/** Bağımsız kaba kuvvet: iki dikdörtgen kesit N×N filamana bölünür, x kuvvet bileşenleri toplanır (birim akım, μ0/2π hariç) */
function bruteFx(ax, ay, b, d, N = 50) {
  let s = 0;
  const xs = [], ys = [];
  for (let i = 0; i < N; i++) { xs.push(-d / 2 + ((i + 0.5) * d) / N); ys.push(-b / 2 + ((i + 0.5) * b) / N); }
  for (const x1 of xs) for (const y1 of ys) for (const x2 of xs) for (const y2 of ys) { const dx = ax + x2 - x1, dy = ay + y2 - y1; s += dx / (dx * dx + dy * dy); }
  return s / N ** 4;
}

test('etkin aralık: ince şerit kapalı biçimi ve kaba kuvvet filaman toplamı', () => {
  // ince şerit sınırı: d → 0
  for (const [a, b] of [[0.05, 0.1], [0.2, 0.06], [0.03, 0.12]]) near(rectForceX(a, 0, b, 1e-7) * a, thinStripK(a, b), 1e-6, 'ince şerit');
  // dikdörtgen kesit (yüz yüze ve kaydırılmış) — kaba kuvvetle ±%0,5
  near(rectForceX(0.02, 0, 0.1, 0.01), bruteFx(0.02, 0, 0.1, 0.01), 0.005, 'yüz yüze');
  near(rectForceX(0.03, 0.05, 0.06, 0.01), bruteFx(0.03, 0.05, 0.06, 0.01), 0.005, 'kaydırılmış');
  // simetri: aynı x'te üst üste iki iletken arasında x kuvveti yok
  assert.ok(Math.abs(rectForceX(0, 0.12, 0.1, 0.01)) < 1e-9);
  // uzak iletkenler: am → a
  const D = effectiveDistances({ a: 2, b: 60, d: 10, n: 1 });
  near(D.am, 2, 1e-3);
});

test('IEC 60865-2 tarzı örnek A: tek bara 60×10 Cu, üç fazlı, basit mesnet — ±%2', () => {
  const ip = 80, a = 0.2, l = 1.0, b = 0.06, d = 0.01;
  // elle hesap (bağımsız)
  const am = 1 / bruteFx(a, 0, b, d, 40);
  const Fm = (MU0 / (2 * Math.PI)) * (Math.sqrt(3) / 2) * (ip * 1000) ** 2 * l / am;
  const Z = (b * d * d) / 6, J = (b * d ** 3) / 12, m = 8900 * b * d;
  const sigma = (1 * 1 * 1 * Fm * l) / (8 * Z) / 1e6; // Vσ = Vr = β = 1
  const fc = (Math.PI / 2 / (l * l)) * Math.sqrt((1.1e11 * J) / m);
  const Fd = 2.7 * 0.5 * Fm; // σtot > 0,8·R′p0,2 değilse VF·Vr = 2,7 (aşağıda σ büyük → 1)
  const r = busbarForces({ phases: 3, ip, a, l, b: 60, d: 10, n: 1, mat: 'Cu', Rp02: 250, Rp02max: 300, support: 'ss', method: 'simple' });
  assert.equal(r.ok, true, r.errors?.join());
  near(r.am, am, 0.02, 'am');
  near(r.Fm, Fm, 0.02, 'Fm3');
  near(r.sigmaM, sigma, 0.02, 'σm');
  near(r.fc, fc, 0.02, 'fc');
  // σtot = 683 N/mm² ≥ 0,8·300 → VF·Vr = 1 (iletken akar, mesnede aktarılan kuvvet sınırlı)
  assert.ok(r.sigmaTot > 0.8 * 300);
  near(r.VFVr, 1, 1e-9);
  near(r.FdA, 0.5 * Fm, 0.02, 'Fd');
  assert.ok(Fd > r.FdA);
  near(r.q, 1.5, 1e-12);
  assert.equal(r.okMain, false); // 683 > 1,5·250 = 375
  // aynı örnek, mesnet aralığı 0,5 m → σ dört kat küçülür (Fm·l ∝ l²)
  const r2 = busbarForces({ phases: 3, ip, a, l: 0.5, b: 60, d: 10, mat: 'Cu', Rp02: 250, Rp02max: 300 });
  near(r2.sigmaM, sigma / 4, 0.02, 'σm(l/2)');
  assert.equal(r2.okMain, true);
});

test('IEC 60865-2 tarzı örnek B: 2×(60×10) alt iletken, iki fazlı, ankastre — ±%2', () => {
  const ip2 = 50, a = 0.25, l = 0.8, ls = 0.4, b = 0.06, d = 0.01, gap = 0.01;
  // ana iletkenler: 4 alt iletken çifti, akım eşit paylaşılır
  const xs = [-(d + gap) / 2, (d + gap) / 2];
  let F = 0;
  for (const xi of xs) for (const xj of xs) F += bruteFx(a + xj - xi, 0, b, d, 36);
  const am = 1 / (F / 4);
  const as = 1 / bruteFx(d + gap, 0, b, d, 36);
  const k = MU0 / (2 * Math.PI);
  const Fm = k * (ip2 * 1000) ** 2 * l / am;
  const Fs = k * ((ip2 * 1000) / 2) ** 2 * ls / as;
  const Zs = (b * d * d) / 6, Z = 2 * Zs;
  const beta = SUPPORTS.ff.betaPl; // plastik esas: 0,5
  const sigmaM = (beta * Fm * l) / (8 * Z) / 1e6;
  const sigmaS = (Fs * ls) / (16 * Zs) / 1e6;
  const r = busbarForces({ phases: 2, ip2, a, l, ls, b: 60, d: 10, n: 2, gap: 10, subAxis: 'x', support: 'ff', basis: 'plastic', Rp02: 200, Rp02max: 280 });
  assert.equal(r.ok, true, r.errors?.join());
  near(r.am, am, 0.02, 'am');
  near(r.as, as, 0.02, 'as');
  near(r.Fm, Fm, 0.02, 'Fm2');
  near(r.Fs, Fs, 0.02, 'Fs');
  near(r.sigmaM, sigmaM, 0.02, 'σm');
  near(r.sigmaS, sigmaS, 0.02, 'σs');
  near(r.sigmaTot, sigmaM + sigmaS, 0.02, 'σtot');
  assert.equal(r.okSub, sigmaS <= 200);
  // alt iletken doğal frekansı: iki ucu ankastre, γ = 3,56
  near(GAMMA_SUB, 3.5608, 1e-3);
  near(r.fcs, (GAMMA_SUB / ls ** 2) * Math.sqrt((1.1e11 * (b * d ** 3) / 12) / (8900 * b * d)), 1e-9);
  // elastik esas daha güvenli taraf: β = 8/12, σs bölen 12
  const re = busbarForces({ phases: 2, ip2, a, l, ls, b: 60, d: 10, n: 2, gap: 10, support: 'ff', basis: 'elastic' });
  assert.ok(re.sigmaM > r.sigmaM && re.sigmaS > r.sigmaS);
  // elle β ve γ (lisanslı Tablo 3 değeri) önceliklidir
  const rm = busbarForces({ phases: 2, ip2, a, l, ls, b: 60, d: 10, n: 2, gap: 10, support: 'ff', beta: 0.5, gamma: 3.56, Vsigma: 1 });
  near(rm.beta, 0.5, 1e-12); near(rm.gamma, 3.56, 1e-12);
});

test('kiriş teorisi katsayıları: γ = λ1²/(2π), α statik tepkiler', () => {
  near(SUPPORTS.ss.gamma, Math.PI / 2, 1e-9);
  near(SUPPORTS.fs.gamma, 2.4539, 1e-3);
  near(SUPPORTS.ff.gamma, 3.5608, 1e-3);
  for (const s of Object.values(SUPPORTS)) assert.ok(s.betaPl <= s.betaEl + 1e-12);
  near(SUPPORTS.fs.alphaA + SUPPORTS.fs.alphaB, 1, 1e-12);
  near(2 * SUPPORTS.c2.alphaA + SUPPORTS.c2.alphaB, 2, 1e-12); // 2 açıklık: toplam yük 2·q·l
  near(2 * SUPPORTS.c3.alphaA + 2 * SUPPORTS.c3.alphaB, 3, 1e-12); // 3 açıklık: 0,4 + 1,1 + 1,1 + 0,4 = 3·q·l
});

test('dinamik yanıt: rijit sınırda VF → 1, düşük frekansta küçük, rezonansta büyük', () => {
  const hi = dynamicResponse({ fc: 2500, f: 50, kappa: 1.8 });
  near(hi.VF, 1, 0.03, 'rijit');
  const lo = dynamicResponse({ fc: 5, f: 50, kappa: 1.8, Tk: 0.1 });
  assert.ok(lo.VF < 0.3, `düşük fc VF = ${lo.VF}`);
  const res = dynamicResponse({ fc: 100, f: 50, kappa: 1.8, Tk: 0.1 });
  assert.ok(res.VF > 2, `2f rezonansı VF = ${res.VF}`);
  // normalleştirilmiş kuvvetin tepe değeri ≈ 1 (Fm3 bağıntısı en büyük kuvvettir)
  near(hi.gMax, 1, 0.03);
  near(dynamicResponse({ fc: 1e9, phases: 2, kappa: 1.8 }).gMax, 1, 0.03);
  // κ ↔ R/X
  near(1.02 + 0.98 * Math.exp(-3 * rxFromKappa(1.7)), 1.7, 1e-9);
  assert.equal(rxFromKappa(2), 0);
  assert.equal(typeof forceShape({})(0.01, 0.3), 'number');
  // yöntem 'dynamic': düşük fc'de σ basit yöntemden küçük; Vσ ≤ 1
  const base = { ip: 40, a: 0.2, l: 2, b: 60, d: 10, kappa: 1.8, Tk: 0.1 };
  const s = busbarForces({ ...base, method: 'simple' }), dy = busbarForces({ ...base, method: 'dynamic' });
  assert.ok(dy.Vsigma <= 1 && dy.sigmaM < s.sigmaM);
});

test('plastik sınır VF·Vr, q katsayısı, ısıl dayanım', () => {
  assert.equal(vfBound(300, 300), 1);
  near(vfBound(150, 300), 240 / 150, 1e-12);
  assert.equal(vfBound(10, 300), 2.7);
  near(plasticityFactor('rect'), 1.5, 1e-12);
  near(plasticityFactor('round'), 16 / (3 * Math.PI), 1e-12);
  near(plasticityFactor('tube', { D: 40, s: 19.999 }), 16 / (3 * Math.PI), 1e-3);
  // adyabatik Sthr (Cu, 65 → 200 °C, 1 s): elle
  const a = 0.00393, K = (1e6 / 0.017241) * 385 * 8900 / a;
  const S1 = Math.sqrt(K * Math.log((1 + a * 180) / (1 + a * 45))) / 1e6;
  near(sthr({ mat: 'Cu', thetaB: 65, thetaE: 200 }), S1, 1e-9);
  const th = thermalWithstand({ S: 600, Ith: 50, Tk: 1 });
  near(th.Sth, 50000 / 600, 1e-12); assert.equal(th.ok, th.Sth <= th.SthrTk);
  // Ik + κ → Ith = Ik·√(m + 1)
  const t2 = thermalWithstand({ S: 600, Ik: 30, kappa: 1.8, Tk: 0.5 });
  assert.ok(t2.Ith > 30 && t2.Ith < 30 * 1.2);
});

test('girdi kaynakları: pano Ipk/Icw (salt okuma) ve PANOISI bara kaydı', () => {
  const pn = { name: 'ADP', iec61439: { Icw: 50, tcw: 1, Ipk: '' } };
  const res = { Ik3: 30, rows: [] };
  const c = ipFromCabinet(pn, res);
  near(c.ip, 2.1 * 30, 1e-9); // IEC 61439-1 Tablo 7: 20 < I ≤ 50 kA → n = 2,1
  const rated = ipFromCabinet(pn, res, { basis: 'rated' });
  near(rated.ip, 2.1 * 50, 1e-9);
  const bare = { name: 'X' };
  ipFromCabinet(bare, res);
  assert.equal(bare.iec61439, undefined, 'pano değişmemeli (panelRating çağrılmaz)');
  // ısıl bara kaydı
  assert.deepEqual(barGeometry({ size: '10x60', n: 2 }).size, '60x10');
  const g = barFromThermal({ size: '60x10', n: 2 });
  assert.deepEqual([g.b, g.d, g.n, g.subAxis], [60, 10, 2, 'x']);
  const gf = barFromThermal({ size: '60x10', n: 1, flat: true });
  assert.deepEqual([gf.b, gf.d], [10, 60]);
  const thermalSt = { bus: { size: '80x10', n: 2 } };
  const before = JSON.stringify({ pn, thermalSt });
  const { input, notes } = panelBusbarInput(pn, res, { a: 0.25, l: 0.6 }, thermalSt);
  assert.equal(JSON.stringify({ pn, thermalSt }), before);
  assert.deepEqual([input.ip, input.b, input.d, input.n], [63, 80, 10, 2]);
  assert.ok(notes.length >= 2);
  near(input.kappa, 63 / (Math.SQRT2 * 30), 1e-9);
});

test('hatalar ve kural paketi bulguları', () => {
  assert.equal(busbarForces({ ip: 40, a: 0.005, l: 1, b: 60, d: 10 }).ok, false);
  assert.equal(busbarForces({ a: 0.2, l: 1 }).ok, false);
  const pn = { name: 'ADP', circuits: [], iec61439: { Icw: 50, Ipk: 105 } };
  const project = { list: [pn], ext: { busbar: { panels: { ADP: { ipBasis: 'rated', a: 0.1, l: 1.5, b: 30, d: 5, Fsupport: 1000 } } } } };
  const F = busbarFindings(project, new Map([['ADP', { rows: [] }]]));
  const codes = F.map((x) => x.code);
  assert.ok(codes.includes('BARA.KUVVET'), codes.join());
  assert.ok(codes.includes('BARA.MESNET'), codes.join());
  const F2 = busbarFindings({ list: [{ name: 'ADP', circuits: [] }], ext: { busbar: { panels: { ADP: { ipFrom: 'manual', a: 0.2, l: 1 } } } } });
  assert.deepEqual(F2.map((x) => x.code), ['BARA.VERI']);
});
