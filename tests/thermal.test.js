// Pano ısıl hesabı (IEC TR 60890) ve bara sıcaklık artışı (DIN 43671) — beklenen değerler aşağıda
// adım adım yazılan elle hesaplardır (eğri katsayıları modüldeki sayısallaştırılmış tablolardan).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  coolingSurface, enclosureK, partitionD, cFactor, iec60890, requiredAe, poleLoss, breakerLoss, conductorR, conductorLoss,
  neutralCurrent, busbarCheck, panelLosses, thermalAnalysis, fillDefaults, calcSteps, advice, interp1, interp2, airRhoCp,
  K_NOVENT, VENT_AE, VENT_IN, K_VENT, C_F, C_NOVENT, CV_F, C_VENT, DIN43671, DEFAULTS,
} from '../src/thermal.js';
import { examplePanel, computePanel } from '../src/panel.js';
import { setHost } from '../src/ext-api.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

test('tablolar: monoton ve tutarlı (k azalan, c artan, DIN akımı kesitle artan)', () => {
  for (let i = 1; i < K_NOVENT.length; i++) { assert.ok(K_NOVENT[i][0] > K_NOVENT[i - 1][0]); assert.ok(K_NOVENT[i][1] < K_NOVENT[i - 1][1]); }
  for (const row of K_VENT) { assert.equal(row.length, VENT_AE.length); for (let j = 1; j < row.length; j++) assert.ok(row[j] <= row[j - 1]); }
  for (let j = 0; j < VENT_AE.length; j++) for (let i = 1; i < VENT_IN.length; i++) assert.ok(K_VENT[i][j] < K_VENT[i - 1][j], 'giriş büyüdükçe k azalır');
  for (const row of C_NOVENT) { assert.equal(row.length, C_F.length); for (let j = 1; j < row.length; j++) assert.ok(row[j] >= row[j - 1]); }
  for (let t = 1; t < 5; t++) for (let j = 0; j < C_F.length; j++) assert.ok(C_NOVENT[t][j] <= C_NOVENT[t - 1][j], 'kapalı kurulumda c küçülür');
  for (const row of C_VENT) { assert.equal(row.length, VENT_IN.length); for (let j = 1; j < row.length; j++) assert.ok(row[j] >= row[j - 1]); }
  assert.equal(C_VENT.length, CV_F.length);
  for (const [bare, painted] of Object.values(DIN43671)) assert.ok(painted > bare);
  // küçük/büyük pano eğrileri 1,25 m²'de birleşir
  near(enclosureK(1.25).k, 0.524, 0.002, 'k(1,25) küçük eğri');
  near(enclosureK(1.2501).k, 0.524, 0.001, 'k(1,25+) büyük eğri');
});

test('ara değer yardımcıları', () => {
  near(interp1([0, 1, 2], [0, 10, 30], 1.5), 20, 1e-12);
  assert.equal(interp1([0, 1], [5, 7], -1), 5);
  assert.equal(interp1([0, 1], [5, 7], 9), 7);
  // çift doğrusal: (giriş 225 cm², Ae 5 m²) → (0,141 + 0,127)/2 = 0,134
  near(interp2(VENT_IN, VENT_AE, K_VENT, 225, 5), 0.134, 1e-12);
});

test('Ae = Σ A0·b: duvara monte 600×800×250 mm', () => {
  // üst 0,6·0,25·1,4 = 0,21; ön 0,6·0,8·0,9 = 0,432; arka (kapalı) 0,48·0,5 = 0,24; yanlar 2·0,25·0,8·0,9 = 0,36 → 1,242 m²
  const s = coolingSurface({ W: 0.6, H: 0.8, D: 0.25 }, 'wall');
  near(s.Ae, 1.242, 1e-12, 'Ae');
  near(s.Ab, 0.15, 1e-12, 'Ab');
  assert.equal(s.type, 2);
  assert.deepEqual(s.faces.map((f) => f.b), [1.4, 0.9, 0.5, 0.9, 0.9]);
  // orta hücre, duvar önü, üstü kapalı → tür 5, üst b = 0,7, iki yan + arka 0,5
  const m = coolingSurface({ W: 1, H: 2, D: 0.5 }, 'midWall', true);
  assert.equal(m.type, 5);
  near(m.Ae, 0.5 * 0.7 + 2 * 0.9 + 2 * 0.5 + 2 * 1 * 0.5, 1e-12);
});

test('IEC TR 60890, küçük pano (Ae ≤ 1,25 m²): k, c(g), Δt0,5 / Δt1,0 / Δt0,75', () => {
  // Ae = 1,242 m²: k = 3,973·(1,242/0,08)^−0,737 = 3,973·15,525^−0,737 = 3,973·0,13250 = 0,52642
  // g = h/w = 0,8/0,6 = 1,3333 → c = 1,19 + (1,3333 − 1)/0,5·(1,28 − 1,19) = 1,25
  // P = 50 W, x = 0,804: P^x = 23,2259 → Δt0,5 = 1·0,52642·23,2259 = 12,226 K; Δt1,0 = 1,25·12,226 = 15,283 K = Δt0,75
  const r = iec60890({ W: 600, H: 800, D: 250, arrangement: 'wall', P: 50, Ta: 35, Tlim: 55 });
  assert.ok(r.ok);
  assert.equal(r.large, false);
  near(r.k, 0.52642, 2e-5, 'k');
  near(r.g, 0.8 / 0.6, 1e-12, 'g');
  near(r.c, 1.25, 1e-12, 'c');
  assert.equal(r.d, 1); assert.equal(r.x, 0.804);
  near(r.dt05, 12.2264, 1e-3, 'Δt0,5');
  near(r.dt10, 15.2831, 1e-3, 'Δt1,0');
  near(r.dt075, r.dt10, 1e-12, 'küçük panoda Δt0,75 = Δt1,0');
  near(r.T10, 50.2831, 1e-3, 'T1,0');
  assert.equal(r.okDev, true);
  // Pizin = (ΔT/(c·d·k))^(1/x) = (20/(1,25·0,52642))^(1/0,804) = 30,393^1,24378 = 69,87 W
  near(r.Pallow, 69.87, 0.02, 'Pizin');
  assert.equal(r.lambda, null);
});

test('IEC TR 60890, büyük serbest pano havalandırmasız: 800×2000×600 mm, P = 800 W', () => {
  // Ae = 0,48·1,4 + 2·1,6·0,9 + 2·1,2·0,9 = 0,672 + 2,88 + 2,16 = 5,712 m²
  // k: log-log (5,5; 0,126)–(6; 0,115): t = ln(5,712/5,5)/ln(6/5,5) = 0,43464 → k = 0,126·(0,115/0,126)^t = 0,121095
  // f = 2^1,35/0,48 = 2,54912/0,48 = 5,31067; tür 1: c = 1,415 + 0,62134·(1,435 − 1,415) = 1,427427
  // P^x = 800^0,804 = 215,816 → Δt0,5 = 26,134 K; Δt1,0 = 37,305 K; Δt0,75 = 31,720 K
  const r = iec60890({ W: 800, H: 2000, D: 600, arrangement: 'free', P: 800, Ta: 35, Tlim: 55 });
  assert.ok(r.ok);
  assert.equal(r.large, true);
  near(r.Ae, 5.712, 1e-12, 'Ae');
  near(r.k, 0.121095, 2e-6, 'k');
  near(r.f, 5.31067, 1e-5, 'f');
  near(r.c, 1.427427, 2e-6, 'c');
  near(r.dt05, 26.134, 2e-3, 'Δt0,5');
  near(r.dt10, 37.305, 2e-3, 'Δt1,0');
  near(r.dt075, (r.dt05 + r.dt10) / 2, 1e-12, 'Δt0,75 doğrusal profil');
  assert.equal(r.okDev, false);
  // Pizin = (20/(1,427427·0,121095))^(1/0,804) = 115,70^1,24378 = 368,4 W
  near(r.Pallow, 368.43, 0.05, 'Pizin');
  // sabit kayıp yok: λ = √(Pizin/P) = √(368,43/800) = 0,67863
  near(r.lambda, Math.sqrt(r.Pallow / 800), 1e-12, 'λ');
  // cebri havalandırma: ρ·cp(35 °C) = 101325/(287,05·308,15)·1007 = 1153,5 J/(m³K); V̇ = 431,57·3600/(1153,5·20) = 67,34 m³/h
  near(airRhoCp(35), 1153.52, 0.05, 'ρ·cp');
  near(r.fanM3h, 67.34, 0.02, 'V̇');
  // gereken Ae: k(Ae) = 20/(c·d·P^x) = 0,064925 → tablo (12; 0,064)–(11,5; 0,066) arasında
  assert.ok(r.AeReq > 11.5 && r.AeReq < 12);
  near(enclosureK(r.AeReq).k * r.c * Math.pow(800, 0.804), 20, 1e-6, 'gereken Ae ters çözümü');
  const adv = advice(r);
  assert.match(adv[0], /UYGUN DEĞİL/);
  assert.ok(adv.some((t) => /m³\/h/.test(t)));
  assert.ok(adv.some((t) => /%68/.test(t)));
});

test('kontrol seviyesi ve elle k / c / Ae', () => {
  const base = { W: 800, H: 2000, D: 600, arrangement: 'free', P: 400, Ta: 35, Tlim: 60, kManual: 0.1, cManual: 1.5 };
  const r1 = iec60890({ ...base, level: '1.0' }), r5 = iec60890({ ...base, level: '0.5' }), r75 = iec60890({ ...base, level: '0.75' });
  // Δt0,5 = 0,1·400^0,804 = 0,1·123,37… ; seviye katsayısı m: 1,0h → c, 0,75h → (1 + c)/2, 0,5h → 1
  const dt05 = 0.1 * Math.pow(400, 0.804);
  near(r1.dt05, dt05, 1e-9); near(r1.Tdev, 35 + 1.5 * dt05, 1e-9); near(r75.Tdev, 35 + 1.25 * dt05, 1e-9); near(r5.Tdev, 35 + dt05, 1e-9);
  assert.ok(r1.warnings.some((w) => /k elle/.test(w)) && r1.warnings.some((w) => /c elle/.test(w)));
  const ra = iec60890({ ...base, AeManual: 3 });
  near(ra.Ae, 3, 1e-12); assert.notEqual(ra.AeCalc, 3);
});

test('havalandırmalı pano: x = 0,715, d(bölme), k(giriş, Ae), çıkış ≥ 1,1·giriş uyarısı', () => {
  assert.equal(partitionD(2, true), 1.1); assert.equal(partitionD(2, false), 1.15); assert.equal(partitionD(3, false), 1.3); assert.equal(partitionD(2, false, false), 1);
  near(enclosureK(5, { vent: true, inlet: 200 }).k, 0.141, 1e-12);
  const r = iec60890({ W: 800, H: 2000, D: 600, arrangement: 'free', vent: true, inlet: 200, outlet: 200, partitions: 2, P: 800, kManual: 0.1, cManual: 1.6 });
  assert.equal(r.x, 0.715); assert.equal(r.d, 1.1);
  // Δt0,5 = 1,1·0,1·800^0,715 = 0,11·e^(0,715·ln 800) = 0,11·119,36 = 13,13 K
  near(r.dt05, 0.11 * Math.pow(800, 0.715), 1e-9);
  near(r.dt10, 1.6 * r.dt05, 1e-9);
  assert.ok(r.warnings.some((w) => /1,1 katı/.test(w)));
  assert.ok(r.warnings.some((w) => /%50/.test(w)));
  // eğri c: f = 5,31067, giriş 200 → satırlar f = 5 (1,68) ve 6 (1,71) arası: 1,68 + 0,31067·0,03 = 1,68932
  const rc = iec60890({ W: 800, H: 2000, D: 600, arrangement: 'free', vent: true, inlet: 200, outlet: 250, P: 800 });
  near(rc.c, 1.68 + 0.310669 * 0.03, 1e-5, 'c (havalandırmalı)');
  near(cFactor({ large: true, vent: true, f: rc.f, inlet: 200 }).c, rc.c, 1e-12);
  // küçük panoda havalandırma → havalandırmasız hesap (uyarılı)
  const rs = iec60890({ W: 600, H: 800, D: 250, arrangement: 'wall', vent: true, inlet: 100, outlet: 120, P: 50 });
  assert.equal(rs.vent, false); assert.ok(rs.warnings.some((w) => /Ae > 1,25/.test(w)));
});

test('uygulama sınırları: bölme > 3, akım > 3150 A, eğri dışı, hatalı girdi', () => {
  const r = iec60890({ W: 800, H: 2000, D: 600, partitions: 5, P: 100, Itot: 4000 });
  assert.equal(r.parts, 3); assert.equal(r.d, 1.3);
  assert.ok(r.warnings.some((w) => /3 yatay bölme/.test(w)) && r.warnings.some((w) => /3150/.test(w)));
  const big = iec60890({ W: 3000, H: 2200, D: 800, arrangement: 'free', P: 2000 });
  assert.ok(big.Ae > 14 && big.k < 0.056 && big.warnings.some((w) => /14 m²/.test(w)));
  assert.equal(iec60890({ W: 0, H: 800, D: 200, P: 10 }).ok, false);
  assert.equal(iec60890({ W: 600, H: 800, D: 200, P: -1 }).ok, false);
  const hot = iec60890({ W: 600, H: 800, D: 250, P: 10, Ta: 56, Tlim: 55 });
  assert.equal(hot.Pallow, null); assert.equal(hot.okDev, false);
  assert.ok(hot.warnings.some((w) => /pasif soğutma/.test(w)));
  assert.ok(calcSteps(hot).length > 10);
  assert.deepEqual(calcSteps({ ok: false }), []);
});

test('requiredAe: küçük–büyük eğri geçişi ve ters çözüm', () => {
  const A = requiredAe(100, 15);
  // k(A)·100^0,804 = 15
  near(enclosureK(A).k * Math.pow(100, 0.804), 15, 1e-6);
  assert.equal(requiredAe(100, 15, { kOverride: true }), null);
});

test('cihaz ve iletken kayıpları', () => {
  assert.equal(poleLoss(6), 3); assert.equal(poleLoss(16), 3.5); assert.equal(poleLoss(20), 4.5); assert.equal(poleLoss(63), 13); assert.equal(poleLoss(125), 20); assert.equal(poleLoss(250), 30);
  // 1 kutup, In = 16 A, Ib = 12 A: 3,5·(12/16)² = 1,96875 W
  near(breakerLoss({ In: 16, currents: [12] }), 1.96875, 1e-12);
  // 3 kutup, In = 63 A, Ib = 50 A: 3·13·(50/63)² = 24,5654 W
  near(breakerLoss({ In: 63, currents: [50, 50, 50] }), 3 * 13 * (50 / 63) ** 2, 1e-12);
  // R'(70 °C, 2,5 mm² Cu) = 0,017241·(1 + 0,00393·50)/2,5 = 0,017241·1,1965/2,5 = 0,0082515 Ω/m
  near(conductorR(2.5, 70), 0.0082515, 1e-7);
  near(conductorR(2.5, 20, 'Al'), 0.028264 / 2.5, 1e-12);
  near(conductorR(2.5, 20, 'Cu', 1.1), 1.1 * 0.017241 / 2.5, 1e-12);
  near(conductorLoss({ currents: [20, 20], S: 2.5, L: 1, theta: 70 }), 2 * 400 * 0.017241 * 1.1965 / 2.5, 1e-9);
  assert.equal(conductorLoss({ currents: [20], S: 0, L: 1 }), 0);
  near(neutralCurrent(10, 10, 10), 0, 1e-12); near(neutralCurrent(10, 0, 0), 10, 1e-12); near(neutralCurrent(10, 20, 30), Math.sqrt(300), 1e-12);
});

test('DIN 43671 bara kontrolü: tablo noktası, ortam düzeltmesi, paralel bara', () => {
  // 40×10 çıplak, 35 °C / 65 °C: k2 = 1, Iizin = 715 A; I = 715 A → θ = 65 °C
  const a = busbarCheck({ size: '40x10', I: 715, Ta: 35, thetaMax: 65 });
  assert.ok(a.ok); near(a.k2, 1, 1e-12); near(a.Iallow, 715, 1e-9); near(a.theta, 65, 1e-9); assert.equal(a.pass, true);
  // 2 × 40×10 boyalı, θa = 45 °C, θmax = 85 °C: I0 = 850·1,7 = 1445 A; k2 = (40/30)^(1/1,7) = 1,18438 → Iizin = 1711,4 A
  // I = 1000 A: Δθ = 30·(1000/1445)^1,7 = 30·0,534862 = 16,046 K → θ = 61,05 °C
  const b = busbarCheck({ size: '40x10', n: 2, painted: true, I: 1000, Ta: 45, thetaMax: 85 });
  near(b.Ibase, 1445, 1e-9); near(b.k2, 1.18438, 1e-5); near(b.Iallow, 1711.43, 0.05); near(b.dTheta, 16.046, 2e-3); near(b.theta, 61.046, 2e-3);
  assert.equal(b.S, 800);
  assert.ok(b.warnings.some((w) => /paralel bara/.test(w)));
  // aşırı yük
  const c = busbarCheck({ size: '20x5', I: 400, Ta: 50, thetaMax: 85 });
  assert.equal(c.pass, false); assert.ok(c.theta > 85);
  // yatık yerleşim, elle tablo akımı, hatalı boyut
  near(busbarCheck({ size: '30x5', flat: true, I: 0, Ta: 35, thetaMax: 65 }).Iallow, 379 * 0.85, 1e-9);
  near(busbarCheck({ size: '30x5', n: 2, Itab: 700, I: 0, Ta: 35, thetaMax: 65 }).Iallow, 700, 1e-9);
  assert.equal(busbarCheck({ size: '33x7', I: 100 }).ok, false);
  assert.equal(busbarCheck({ size: '33x7', Itab: 400, I: 100 }).ok, true);
  near(busbarCheck({ size: '40x10', I: 100, Ta: 70, thetaMax: 65 }).Iallow, 0, 1e-12);
});

// elle kurulan pano sonucu (panel.js computePanel çıktısıyla aynı alan adları)
const FIX_PN = { name: 'T', ks: 1, feeder: { S: 10, mat: 'Cu' } };
const FIX_RES = { main: 40, rows: [
  { no: '1', desc: 'A', phase: 'L1', I: 8, InUsed: 10, curve: 'B', S: 1.5, rcd: false },
  { no: '2', desc: 'M', phase: '3F', I: 20, InUsed: 25, curve: 'C', S: 4 },
] };
test('panelLosses: elle hesaplanmış kayıp tablosu', () => {
  const st = fillDefaults({ LwFeed: 0 });
  const L = panelLosses(FIX_PN, FIX_RES, st);
  const P = Object.fromEntries(L.rows.map((r) => [r.key, r.P]));
  // devre 1: 1 kutup 3·(8/10)² = 1,92 W; iletken 2×1,5 mm²·1 m: 2·64·0,017241·1,1965/1,5 = 1,76045 W
  near(P['c:1'], 1.92, 1e-12);
  near(P['w:1'], 2 * 64 * 0.017241 * 1.1965 / 1.5, 1e-9);
  // devre 2: 3 kutup 3·4,5·(20/25)² = 8,64 W; iletken 3×4 mm²: 3·400·0,017241·1,1965/4 = 6,18869 W
  near(P['c:2'], 8.64, 1e-12);
  near(P['w:2'], 3 * 400 * 0.017241 * 1.1965 / 4, 1e-9);
  // fazlar: L1 = 8 + 20 = 28, L2 = L3 = 20 A; IN = √(784 + 400 + 400 − 560 − 400 − 560) = 8 A
  assert.deepEqual(L.IL, [28, 20, 20]); near(L.IN, 8, 1e-12);
  // ana şalter 40 A 3K: 7,5·(28² + 20² + 20²)/40² = 7,5·0,99 = 7,425 W
  near(P.main, 7.425, 1e-12);
  assert.equal(P.feed, undefined);
  near(L.total, 1.92 + 2 * 64 * 0.017241 * 1.1965 / 1.5 + 8.64 + 3 * 400 * 0.017241 * 1.1965 / 4 + 7.425, 1e-9);
  // geçersiz kılmalar: devre 1 hariç, ana şalter Ppol = 10 W, iletken 2 elle 2 W, ek satır 10 W × 2
  st.overrides = { 'c:1': { off: true }, main: { Ppole: 10 }, 'w:2': { P: 2 } };
  st.custom = [{ name: 'Güç kaynağı', W: 10, qty: 2 }];
  const L2 = panelLosses(FIX_PN, FIX_RES, st);
  const P2 = Object.fromEntries(L2.rows.map((r) => [r.key, r.P]));
  assert.equal(P2['c:1'], 0); near(P2.main, 9.9, 1e-12); assert.equal(P2['w:2'], 2); assert.equal(P2['x:0'], 20);
  near(L2.fixed, 22, 1e-12, 'sabit kayıplar (elle + ek satır)');
  // RDF = 0,5: devre akımları yarıya → cihaz kayıpları 1/4
  const L3 = panelLosses(FIX_PN, FIX_RES, fillDefaults({ LwFeed: 0, rdf: 0.5 }));
  near(L3.rows.find((r) => r.key === 'c:2').P, 8.64 / 4, 1e-12);
  // ks: ana şalter akımı ks ile, 4 kutup → nötr kutbu da yüklü
  const L4 = panelLosses({ ...FIX_PN, ks: 0.5 }, FIX_RES, fillDefaults({ LwFeed: 1, mainPoles: 4 }));
  assert.deepEqual(L4.IL, [14, 10, 10]);
  near(L4.rows.find((r) => r.key === 'main').P, 7.5 * (14 ** 2 + 10 ** 2 + 10 ** 2 + 4 ** 2) / 1600, 1e-12);
  // besleme iletkeni 10 mm², 1 m, L1-L3 + N
  near(L4.rows.find((r) => r.key === 'feed').P, (196 + 100 + 100 + 16) * 0.017241 * 1.1965 / 10, 1e-9);
});

test('thermalAnalysis: elle P, pano + bara yinelemesi, %80 In uyarısı', () => {
  const st = fillDefaults({ src: 'manual', Pmanual: 800, W: 800, H: 2000, D: 600, arrangement: 'free' });
  const a = thermalAnalysis(null, null, st);
  assert.ok(a.ok); near(a.r.dt05, 26.134, 2e-3); assert.equal(a.losses, null);

  const pn = examplePanel();
  const res = computePanel(pn);
  const st2 = fillDefaults({});
  st2.bus.on = true; st2.bus.size = '20x5';
  const b = thermalAnalysis(pn, res, st2);
  assert.ok(b.ok && b.usePanel);
  near(b.r.P, b.losses.total, 1e-12);
  // yineleme yakınsadı: kayıp hesabındaki bara sıcaklığı = üst seviye hava + Δθ(Iyük)
  const chk = busbarCheck({ ...st2.bus, I: b.losses.Imax, Ta: b.r.T10 });
  near(b.thetaBar, chk.theta, 0.02, 'bara sıcaklığı yakınsaması');
  assert.equal(b.bus.checkMode, 'In'); assert.equal(b.bus.I, res.main);
  assert.ok(b.warnings.some((w) => /%80 In/.test(w)));
  // hatalı boyut → hata listesi
  const bad = thermalAnalysis(pn, res, fillDefaults({ W: 0 }));
  assert.equal(bad.ok, false); assert.ok(bad.errors.length);
});

test('fillDefaults: eksik anahtarlar tamamlanır, varsayılan nesne paylaşılmaz', () => {
  const a = fillDefaults({ W: 1000, bus: { on: true } });
  assert.equal(a.W, 1000); assert.equal(a.H, DEFAULTS.H); assert.equal(a.bus.on, true); assert.equal(a.bus.size, DEFAULTS.bus.size);
  const b = fillDefaults({});
  b.custom.push({ W: 1 }); b.bus.n = 3;
  assert.equal(DEFAULTS.custom.length, 0); assert.equal(DEFAULTS.bus.n, 1);
});

test('rapor bölümü: işaretli pano yazılır, uygunsuzluk Sonuç listesine eklenir', async () => {
  const pn = examplePanel();
  const proj = { list: [pn], cur: 0, ext: { thermal: { panels: {
    [pn.name]: { report: true, W: 300, H: 300, D: 150, arrangement: 'wall', Tlim: 40, bus: { on: true, size: '12x2' } },
    'YOK': { report: true },
  } } } };
  setHost({ project: () => proj, saveProject() {}, h: () => null, fmt: (v) => String(v) });
  const { reportSection } = await import('../src/ext/thermal.js');
  const calls = [];
  const D = new Proxy({}, { get: (_t, k) => (...a) => { calls.push([k, a]); } });
  const issues = [];
  reportSection(D, { list: [pn], res: new Map([[pn.name, computePanel(pn)]]), issues });
  const heads = calls.filter(([k]) => k === 'heading').map(([, a]) => a[0]);
  assert.equal(heads.length, 1, 'yalnız projede bulunan pano');
  assert.match(heads[0], /TP-1/);
  assert.ok(calls.some(([k]) => k === 'table'));
  assert.ok(issues.some((t) => /Pano ısıl hesabı \(TP-1\)/.test(t)), 'küçük pano 40 °C sınırını aşar');
  // rapor işareti yoksa hiçbir şey yazılmaz
  proj.ext.thermal.panels[pn.name].report = false;
  const calls2 = [];
  reportSection(new Proxy({}, { get: (_t, k) => (...a) => { calls2.push(k); } }), { list: [pn], issues: [] });
  assert.deepEqual(calls2, ['para']); // yalnız projede olmayan 'YOK' panosunun iletisi
  assert.ok(issues.some((t) => /"YOK" panosu projede yok/.test(t)));
  // gerçek PdfDoc ile (tablo satırı nesneleri, kv, para imzaları) hatasız PDF üretilir
  proj.ext.thermal.panels[pn.name].report = true;
  proj.ext.thermal.panels[pn.name].custom = [{ name: 'Güç kaynağı', W: 8, qty: 1 }];
  const { PdfDoc } = await import('../src/pdfdoc.js');
  const P = new PdfDoc({ title: 'test' });
  reportSection(P, { list: [pn], issues: [] });
  const bytes = await P.build();
  assert.ok(bytes.length > 1000);
  assert.equal(new TextDecoder('latin1').decode(bytes.slice(0, 5)), '%PDF-');
});

test('regresyon: bara konumu seçimi sayı (UI) ya da metin olarak etkili', () => {
  const pn = examplePanel();
  const res = computePanel(pn);
  const mk = (pos) => { const st = fillDefaults({ W: 800, H: 2000, D: 600, arrangement: 'free' }); st.bus.on = true; st.bus.pos = pos; return thermalAnalysis(pn, res, st); };
  for (const [pos, key] of [['0.5', 'T05'], [0.5, 'T05'], ['0.75', 'T075'], [0.75, 'T075'], ['1.0', 'T10'], [1, 'T10']]) {
    const a = mk(pos);
    assert.ok(a.ok && a.bus?.ok, `pos=${pos}`);
    near(a.bus.Ta, a.r[key], 1e-9, `pos=${JSON.stringify(pos)} → ${key}`);
  }
  assert.ok(mk(0.5).bus.Ta < mk(1).bus.Ta, '0,5h havası üst seviyeden serin');
});

test('regresyon: θa ≥ θmax iken I = 0 bile uygun değil', () => {
  const b = busbarCheck({ size: '30x5', I: 0, Ta: 90, thetaMax: 85 });
  assert.ok(b.ok); assert.equal(b.Iallow, 0); assert.equal(b.pass, false);
  assert.ok(b.warnings.some((w) => /θmax/.test(w)));
  assert.equal(busbarCheck({ size: '30x5', I: 0, Ta: 85, thetaMax: 85 }).pass, false);
  // normal durumda I = 0 uygun
  const n = busbarCheck({ size: '30x5', I: 0, Ta: 35, thetaMax: 65 });
  assert.equal(n.pass, true); assert.equal(n.util, 0);
});
