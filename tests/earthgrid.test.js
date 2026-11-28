// IEEE Std 80-2013 topraklama ağı hesabı — beklenen değerler denklemlerden elle hesaplanmıştır.
// (70 m × 70 m, D = 7 m kare ağ girdi seti IEEE 80 Ek B'deki kare ağ örnekleriyle aynıdır; burada
//  yayımlanmış yuvarlatılmış sonuçlar değil, aşağıda adım adım yazılan elle hesap değerleri doğrulanır.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { surfaceCs, tolerableVoltages, sverakRg, decrementFactor, kmFactor, ksFactor, gridLayout, ieee80, calcSteps, EQ } from '../src/earthgrid.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

test('Cs ve izin verilen dokunma/adım gerilimleri (Denk. 27, 29, 30, 32, 33)', () => {
  // Cs = 1 − 0,09·(1 − 400/2500)/(2·0,102 + 0,09) = 1 − 0,0756/0,294 = 0,742857
  const Cs = surfaceCs(400, 2500, 0.102);
  near(Cs, 1 - 0.0756 / 0.294, 1e-12, 'Cs');
  near(Cs, 0.742857, 1e-6, 'Cs');
  const t = tolerableVoltages(Cs, 2500, 0.5);
  // dokunma: (1000 + 1,5·0,742857·2500) = 3785,714 ; adım: (1000 + 6·0,742857·2500) = 12142,857 ; √0,5 = 0,707107
  near(t.touch50, 3785.714286 * 0.116 / 0.7071068, 0.01, 'Edokunma,50'); // 621,04 V
  near(t.touch70, 3785.714286 * 0.157 / 0.7071068, 0.01, 'Edokunma,70'); // 840,55 V
  near(t.step50, 12142.857143 * 0.116 / 0.7071068, 0.01, 'Eadım,50'); // 1992,02 V
  near(t.step70, 12142.857143 * 0.157 / 0.7071068, 0.02, 'Eadım,70'); // 2696,10 V
  near(t.touch50, 621.04, 0.01); near(t.touch70, 840.55, 0.01); near(t.step50, 1992.02, 0.01); near(t.step70, 2696.10, 0.01);
  // Cs = 0,74'e yuvarlanırsa: (1000 + 2775)·0,157/√0,5 = 838,2 V ; (1000 + 11100)·0,157/√0,5 = 2686,6 V
  const t2 = tolerableVoltages(0.74, 2500, 0.5);
  near(t2.touch70, 838.17, 0.01); near(t2.step70, 2686.6, 0.05);
});

test('yüzey tabakası yoksa Cs = 1, ρs = ρ (ts = 1 s ile yuvarlak sayılar)', () => {
  assert.equal(surfaceCs(100, 100, 0), 1);
  const t = tolerableVoltages(1, 100, 1);
  near(t.touch50, (1000 + 150) * 0.116, 1e-9); // 133,4 V
  near(t.step50, (1000 + 600) * 0.116, 1e-9); // 185,6 V
  near(t.touch70, 1150 * 0.157, 1e-9); // 180,55 V
  const r = ieee80({ rho: 100, rhoS: 5000, hs: 0, Lx: 30, Ly: 30, D: 6, h: 0.5, d: 0.01, nR: 0, IG: 1000, ts: 1 });
  assert.ok(r.ok);
  assert.equal(r.Cs, 1); assert.equal(r.rhoS, 100); assert.equal(r.surface, false);
  near(r.tol.touch50, 133.4, 1e-9);
});

test('Sverak ağ direnci (Denk. 52)', () => {
  // A = 500 m² → √(20A) = 100, √(20/A) = 0,2 ; h = 0,5 → 1 + 1/(1 + 0,1) = 1,909091 ; LT = 100 m, ρ = 100 Ω·m
  // Rg = 100·(0,01 + 0,01909091) = 2,909091 Ω
  near(sverakRg(100, 100, 500, 0.5), 2.909091, 1e-6);
  // 70×70 m, LT = 1540 m: 400·(1/1540 + 1/313,0495·(1 + 1/1,0319438)) = 2,77569 Ω
  near(sverakRg(400, 1540, 4900, 0.5), 2.77569, 1e-5);
  near(sverakRg(400, 1690, 4900, 0.5), 2.75264, 1e-5);
});

test('azalma katsayısı Df = √(1 + Ta/tf·(1 − e^(−2tf/Ta)))', () => {
  // X/R = 10, f = 50 Hz → Ta = 10/(100π) = 0,0318310 s ; tf = 0,5 s → e^(−31,4) ≈ 0 → Df = √(1 + 0,0636620) = 1,031340
  near(decrementFactor(10, 0.5, 50), 1.031340, 1e-6);
  // f = 60 Hz → Ta = 10/(120π) = 0,0265258 → Df = √1,0530516 = 1,026183
  near(decrementFactor(10, 0.5, 60), 1.026183, 1e-6);
  // tf = Ta için: Df = √(1 + 1·(1 − e^−2)) = √1,8646647 = 1,365527
  const Ta = 20 / (2 * Math.PI * 50);
  near(decrementFactor(20, Ta, 50), 1.365527, 1e-6);
  assert.equal(decrementFactor(0, 0.5), 1);
});

test('ağ düzeni: aralıktan iletken sayısı ve sayılardan aralık', () => {
  const a = gridLayout({ Lx: 70, Ly: 70, mode: 'D', D: 7 });
  assert.equal(a.nX, 11); assert.equal(a.nY, 11); near(a.LC, 1540, 1e-9); near(a.Lp, 280, 1e-9); near(a.A, 4900, 1e-9);
  // 50 × 30 m, D = 7 → x yönü 50/7 = 7,14 → 8 açıklık → nY = 9, Dx = 6,25 ; y yönü 30/7 = 4,29 → 5 açıklık → nX = 6, Dy = 6
  const b = gridLayout({ Lx: 50, Ly: 30, mode: 'D', D: 7 });
  assert.equal(b.nY, 9); assert.equal(b.nX, 6); near(b.Dx, 6.25, 1e-12); near(b.Dy, 6, 1e-12);
  near(b.LC, 6 * 50 + 9 * 30, 1e-9);
  const c = gridLayout({ Lx: 84, Ly: 63, mode: 'N', nX: 10, nY: 13 });
  near(c.Dx, 7, 1e-12); near(c.Dy, 7, 1e-12); near(c.LC, 840 + 819, 1e-9);
  assert.ok(gridLayout({ Lx: 10, Ly: 10, mode: 'N', nX: 1, nY: 3 }).error);
  assert.ok(gridLayout({ Lx: 0, Ly: 10, D: 2 }).error);
});

const SQ = { rho: 400, rhoS: 2500, hs: 0.102, Lx: 70, Ly: 70, mode: 'D', D: 7, h: 0.5, d: 0.01, nR: 0, Lr: 7.5, rodPlace: 'perimeter', igMode: 'direct', IG: 1908, tf: 0.5, ts: 0.5, weight: 70 };

test('70 × 70 m kare ağ, çubuksuz: n, Kii, Kh, Km, Ki, LM, Em, Ks, LS, Es', () => {
  const r = ieee80(SQ);
  assert.ok(r.ok, r.errors?.join());
  // na = 2·1540/280 = 11, nb = √(280/(4·70)) = 1, nc = nd = 1 → n = 11
  near(r.na, 11, 1e-12); near(r.nb, 1, 1e-12); near(r.nc, 1, 1e-12); assert.equal(r.nd, 1); near(r.n, 11, 1e-12);
  // Kii = 1/22^(2/11) = 0,570063 ; Kh = √1,5 = 1,224745 ; Ki = 0,644 + 0,148·11 = 2,272
  near(r.Kii, 0.570063, 1e-6); near(r.Kh, 1.224745, 1e-6); near(r.Ki, 2.272, 1e-12);
  // ln(49/0,08 + 64/0,56 − 0,5/0,04) = ln(714,2857) = 6,571283 ; ln(8/(21π)) = −2,109805
  // Km = (6,571283 + 0,570063/1,224745·(−2,109805))/(2π) = 0,889559
  near(r.Km, (6.571283 + (0.570063 / 1.224745) * -2.109805) / (2 * Math.PI), 2e-6);
  near(r.Km, kmFactor(7, 0.5, 0.01, r.Kii, r.Kh, 11), 1e-12);
  near(r.LM, 1540, 1e-9);
  // Em = 400·0,889559·2,272·1908/1540 = 1001,6 V
  near(r.Em, (400 * r.Km * 2.272 * 1908) / 1540, 1e-9); near(r.Em, 1001.61, 0.02);
  // Ks = (1/π)·(1/1 + 1/7,5 + (1 − 0,5^9)/7) = 1,275922/π = 0,406135
  near(r.Ks, (1 + 1 / 7.5 + (1 - 0.5 ** 9) / 7) / Math.PI, 1e-12); near(r.Ks, 0.406135, 1e-6);
  near(r.LS, 0.75 * 1540, 1e-9);
  near(r.Es, (400 * r.Ks * 2.272 * 1908) / 1155, 1e-9); near(r.Es, 609.73, 0.02);
  near(r.Rg, 2.77569, 1e-5); near(r.GPR, 1908 * r.Rg, 1e-9);
  // 70 kg: Em 1001,6 V > Edokunma,70 840,55 V → uygun değil; Es 609,7 V ≤ 2696 V
  assert.equal(r.checks.touch, false); assert.equal(r.checks.step, true); assert.equal(r.safe, false);
  assert.equal(r.checks.gpr, false);
  assert.deepEqual(r.warnings, []);
});

test('70 × 70 m kare ağ + 20 × 7,5 m çevre çubuğu: Kii = 1, LM, LS, Em, Es', () => {
  const r = ieee80({ ...SQ, nR: 20 });
  assert.ok(r.ok);
  assert.equal(r.Kii, 1); near(r.LR, 150, 1e-12); near(r.LT, 1690, 1e-12);
  // Km = (6,571283 − 2,109805/1,224745)/(2π) = 0,771683
  near(r.Km, 0.771683, 2e-6);
  // LM = 1540 + (1,55 + 1,22·7,5/√9800)·150 = 1540 + (1,55 + 0,092429)·150 = 1786,364 m
  near(r.LM, 1540 + (1.55 + (1.22 * 7.5) / Math.sqrt(9800)) * 150, 1e-9); near(r.LM, 1786.364, 1e-3);
  near(r.LS, 1155 + 127.5, 1e-9);
  near(r.Em, (400 * r.Km * 2.272 * 1908) / r.LM, 1e-9); near(r.Em, 749.06, 0.02);
  near(r.Es, (400 * r.Ks * 2.272 * 1908) / 1282.5, 1e-9); near(r.Es, 549.11, 0.02);
  near(r.Rg, 2.75264, 1e-5); near(r.GPR, 5252.04, 0.02);
  assert.equal(r.checks.touch, true); assert.equal(r.checks.step, true); assert.equal(r.safe, true);
  // 50 kg ölçütü: Edokunma,50 = 621,04 V < Em → uygun değil
  const r50 = ieee80({ ...SQ, nR: 20, weight: 50 });
  near(r50.Etouch, 621.04, 0.01); assert.equal(r50.checks.touch, false); assert.equal(r50.checks.step, true);
});

test('çubuklar yalnız iç bölgede: Kii = 1/(2n)^(2/n), LM = LC + LR', () => {
  const r = ieee80({ ...SQ, nR: 9, rodPlace: 'interior' });
  near(r.Kii, 0.570063, 1e-6); near(r.LM, 1540 + 9 * 7.5, 1e-9); near(r.LS, 1155 + 0.85 * 67.5, 1e-9);
  assert.equal(r.rodsPerimeter, false);
});

test('dikdörtgen ağ 84 × 63 m (nX = 10, nY = 13): na, nb, n, Ki', () => {
  const r = ieee80({ ...SQ, Lx: 84, Ly: 63, mode: 'N', nX: 10, nY: 13 });
  assert.ok(r.ok);
  // LC = 10·84 + 13·63 = 1659, Lp = 294, A = 5292 ; na = 3318/294 = 11,285714
  near(r.g.LC, 1659, 1e-9); near(r.na, 11.285714, 1e-6);
  // nb = √(294/(4·√5292)) = √(294/290,9845) = 1,005168 ; n = 11,34404 ; Ki = 0,644 + 0,148·n = 2,322918
  near(r.nb, 1.005168, 1e-6); near(r.n, 11.34404, 1e-5); near(r.Ki, 2.322918, 2e-6);
  near(r.nc, 1, 1e-12);
});

test('farklı aralıklarda (Dx ≠ Dy) elverişsiz durum alınır ve uyarı verilir', () => {
  const r = ieee80({ ...SQ, Lx: 60, Ly: 40, mode: 'N', nX: 5, nY: 11, nR: 8 });
  assert.equal(r.cases.length, 2);
  near(r.g.Dx, 6, 1e-12); near(r.g.Dy, 10, 1e-12);
  assert.equal(r.Em, Math.max(...r.cases.map((c) => c.Em)));
  assert.equal(r.Es, Math.max(...r.cases.map((c) => c.Es)));
  for (const c of r.cases) {
    near(c.Km, kmFactor(c.D, 0.5, 0.01, r.Kii, r.Kh, r.n), 1e-12);
    near(c.Ks, ksFactor(c.D, 0.5, r.n), 1e-12);
  }
  assert.equal(r.DEm, 10); assert.equal(r.DEs, 6); // Km aralıkla artar, Ks azalır
  assert.ok(r.warnings.some((w) => w.includes('Aralıklar farklı')));
});

test('IG = Df·Sf·If ve Df girişleri', () => {
  const base = { ...SQ, igMode: 'fault', If: 3180, Sf: 0.6, Df: '', XR: '' };
  const a = ieee80(base);
  near(a.Ig, 1908, 1e-9); assert.equal(a.Df, 1); near(a.IG, 1908, 1e-9);
  assert.ok(a.warnings.some((w) => w.includes('Df = 1')));
  const b = ieee80({ ...base, Df: 1.1 });
  near(b.IG, 1908 * 1.1, 1e-9);
  const c = ieee80({ ...base, XR: 10, f: 60 });
  near(c.Df, 1.026183, 1e-6); near(c.IG, 1908 * c.Df, 1e-9); near(c.Ta, 10 / (120 * Math.PI), 1e-12);
  assert.equal(ieee80({ ...base, Sf: 1.5 }).ok, false);
  assert.equal(ieee80({ ...base, Df: 0.8 }).ok, false);
});

test('geçerlilik sınırı uyarıları ve hatalı girdiler', () => {
  const w = (o) => ieee80({ ...SQ, ...o }).warnings.join(' | ');
  assert.match(w({ h: 0.2 }), /0,25 m ≤ h ≤ 2,5 m/);
  assert.match(w({ ts: 4 }), /0,03 s ≤ ts ≤ 3 s/);
  assert.match(w({ Lx: 20, Ly: 20, D: 2 }), /D > 2,5 m/);
  assert.match(w({ d: 0.2 }), /d < 0,25·h/);
  assert.match(w({ Lx: 300, Ly: 300, D: 5 }), /n = .* > 25/);
  assert.match(w({ rhoS: 100 }), /ρs < ρ/);
  assert.match(w({ nR: 2 }), /Kii = 1/);
  assert.equal(ieee80({ ...SQ, rho: 0 }).ok, false);
  assert.equal(ieee80({ ...SQ, IG: '' }).ok, false);
  assert.equal(ieee80({ ...SQ, nR: 4, Lr: 0 }).ok, false);
});

test('hesap adımları: denklem numaraları yalnız kesin bilinenlerde', () => {
  const S = calcSteps(ieee80({ ...SQ, nR: 20 }));
  const bySym = Object.fromEntries(S.filter((s) => s.sym).map((s) => [s.sym, s]));
  assert.equal(bySym.Cs.eq, '27'); assert.equal(bySym.Rg.eq, '52');
  assert.equal(bySym['Edokunma,50'].eq, '32'); assert.equal(bySym['Edokunma,70'].eq, '33');
  assert.equal(bySym['Eadım,50'].eq, '29'); assert.equal(bySym['Eadım,70'].eq, '30');
  for (const k of ['Km', 'Ks', 'Em', 'Es', 'LM', 'LS', 'Ki', 'Kii', 'Kh', 'n', 'na', 'nb', 'GPR']) assert.equal(bySym[k].eq, '', k);
  assert.deepEqual(new Set(Object.values(EQ)), new Set(['27', '29', '30', '32', '33', '52']));
  near(bySym.Em.v, 749.06, 0.02);
  assert.deepEqual(calcSteps({ ok: false }), []);
});
