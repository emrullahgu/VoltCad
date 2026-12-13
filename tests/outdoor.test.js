// Dış alan aydınlatması (src/light/outdoor.js: EN 12464-2 alanı + GR) ve ışık kirliliği (src/light/obtrusive.js: CIE 150)
// testleri. Beklenen değerler elle türetilmiştir (bkz. docs/features/outdoor.md); fotometri verisi sentetiktir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOutdoor, outdoorSurface, evalOutdoorArea, grFromL, lveOf, sightDir, grAt, grSweep, grArea, sweepAngles, observerPoints, fmtGr,
  checkOutdoor, verdictOf, outdoorRequirement, validateOutdoorRules, normalizeOutdoorRules, DEFAULT_OUTDOOR_RULES, DEFAULT_OUTDOOR_RULES_JSON, surfaceZ,
} from '../src/light/outdoor.js';
import {
  computeObtrusive, installationULR, fluxSplitWorld, partialFlux, windowSurface, windowCheck, intensitiesToward, checkObtrusive, zoneLimits,
  normalizeObtrusiveRules, validateObtrusiveRules, DEFAULT_OBTRUSIVE, ZONES,
} from '../src/light/obtrusive.js';
import { prepareInstance, illuminanceAt, measureSpec } from '../src/light/illum.js';
import { parseLdt } from '../src/photometry.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const D2R = Math.PI / 180;
const rectB = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
/** İzotrop I [cd] fotometri (mutlak) */
const isoPh = (I) => ({ format: 'test', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
const lum = (x, y, z, I = 1000, pose = {}) => prepareInstance({ x, y, z, ...pose }, { id: 'T', ph: isoPh(I) });
/** Tam kesimli (full cut-off) dağılım: I(γ) = 1000·cos γ (γ ≤ 90°), γ ≥ 90° → 0 (LDT, dönel simetri) */
const cutoffPh = () => parseLdt(ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 100 * Math.cos(g * D2R) : 0))], flux: 10000 }));
const isoLdt = () => parseLdt(ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => 100)], flux: 10000 }));

// ---------------------------------------------------------------- kurallar

test('kural şablonu: doğrulanmamış, GR üssü 0,9 (doğrulanmalı), örnek profiller KURGUSAL, bölge sınırları boş', () => {
  const R = DEFAULT_OUTDOOR_RULES;
  assert.equal(R.verified, false);
  near(R.gr.exp, 0.9);
  assert.equal(R.gr.expVerified, false);
  near(R.gr.kLve, 0.035);
  near(R.gr.eyeH, 1.5);
  near(R.gr.thetaMin, 1.5);
  near(R.gr.thetaMax, 60);
  assert.equal(R.grid.edgeBand, 0);
  assert.ok(R.profiles.length >= 1 && R.profiles.every((p) => p.sample));
  for (const z of ZONES) {
    const L = zoneLimits(DEFAULT_OBTRUSIVE, z, 'once');
    assert.equal(L.Ev, null); assert.equal(L.I, null); assert.equal(L.ULR, null);
  }
  assert.equal(DEFAULT_OBTRUSIVE.verified, false);
  assert.deepEqual(validateObtrusiveRules(DEFAULT_OUTDOOR_RULES_JSON), []);
  assert.deepEqual(validateOutdoorRules(DEFAULT_OUTDOOR_RULES_JSON).errors, []);
});

test('kural doğrulama: hatalı değerler raporlanır; kullanıcı sınırları okunur', () => {
  const bad = validateOutdoorRules({ gr: { us: -1, theta_min_derece: 70, theta_max_derece: 60 }, profiller: [{ ref: '', Em: 0, Uo: 2 }] });
  assert.ok(bad.errors.some((e) => /gr\.us/.test(e)));
  assert.ok(bad.errors.some((e) => /theta_min/.test(e)));
  assert.ok(bad.errors.some((e) => /profiller\[0\]\.ref/.test(e)));
  assert.ok(bad.errors.some((e) => /profiller\[0\]\.Em/.test(e)));
  assert.ok(bad.errors.some((e) => /profiller\[0\]\.Uo/.test(e)));
  assert.ok(validateOutdoorRules(null).errors.length);
  assert.ok(validateObtrusiveRules({ isik_kirliligi: { bolgeler: [{ kod: 'E9' }] } }).length);
  assert.ok(validateObtrusiveRules({ isik_kirliligi: { bolgeler: [{ kod: 'E2', ULR: 1.5 }] } }).some((e) => /ULR/.test(e)));
  assert.ok(validateObtrusiveRules({ isik_kirliligi: { bolgeler: [{ kod: 'E2', Ev_once: -1 }] } }).some((e) => /Ev_once/.test(e)));
  // kullanıcı (kurgusal) sınırları
  const user = { isik_kirliligi: { dogrulandi: true, bolgeler: [{ kod: 'E2', ad: 'Test', Ev_once: 5, Ev_sonra: 1, I_once: 7000, I_sonra: 500, ULR: 0.05 }] } };
  const OR = normalizeObtrusiveRules(user);
  assert.equal(OR.verified, true);
  const L = zoneLimits(OR, 'E2', 'sonra');
  assert.deepEqual([L.Ev, L.I, L.ULR, L.period], [1, 500, 0.05, 'sonra']);
  assert.equal(zoneLimits(OR, 'E3', 'once').Ev, null, 'eksik bölge şablondan (boş)');
  assert.throws(() => zoneLimits(OR, 'E7'), /Bilinmeyen/);
  // üs kullanıcı tarafından değiştirilebilir
  const R8 = normalizeOutdoorRules({ gr: { us: 0.8, us_dogrulandi: true } });
  near(R8.gr.exp, 0.8);
  assert.equal(R8.gr.expVerified, true);
});

test('gereksinim: profil + elle değer (elle girilen önceliklidir)', () => {
  const R = DEFAULT_OUTDOOR_RULES, p = R.profiles[0];
  const a = outdoorRequirement({ ref: p.ref }, R);
  assert.equal(a.Em, p.Em); assert.equal(a.GRL, p.GRL); assert.equal(a.sample, true);
  const b = outdoorRequirement({ ref: p.ref, Em: 77, GRL: '' }, R);
  assert.equal(b.Em, 77); assert.equal(b.GRL, p.GRL);
  const c = outdoorRequirement({}, R);
  assert.deepEqual([c.Em, c.Uo, c.GRL, c.Ra], [null, null, null, null]);
});

// ---------------------------------------------------------------- alan: nokta E illum.js ile aynı

test('dış alan ızgarası: her noktada E = illum.js illuminanceAt (Eh); Em / Emin / Uo istatistiği', () => {
  const scene = [lum(5, 5, 8, 2000), lum(15, 5, 8, 2000)];
  const s = outdoorSurface({ loops: [rectB(0, 0, 20, 10)], z: 0 });
  const r = evalOutdoorArea(s, scene);
  assert.ok(r.grid.pts.length > 10);
  const m = measureSpec('Eh');
  let sum = 0, mn = Infinity;
  r.grid.pts.forEach((p, k) => {
    const E = illuminanceAt(scene, [p.x, p.y, p.z], m);
    near(r.values[k], E, 1e-9, `nokta ${k}`);
    sum += E; mn = Math.min(mn, E);
  });
  near(r.stats.Em, sum / r.grid.pts.length, 1e-9);
  near(r.stats.Emin, mn, 1e-9);
  near(r.stats.Uo, mn / (sum / r.grid.pts.length), 1e-9);
  near(r.Ehav, r.stats.Em, 1e-12, 'yatay yüzeyde E_hav = Em');
  // EN 12464-1 ile aynı ızgara bağıntısı: d = 20 m → p = 0,2·5^log10(20) = 1,62 m üst sınır
  assert.ok(r.grid.su <= 0.2 * 5 ** Math.log10(20) + 1e-9);
  // dış alanda kenar bandı yok: ilk nokta yarım hücre içeride
  near(r.grid.pts[0].x, r.grid.su / 2, 1e-9);
});

test('tek nokta analitik: izotrop 1000 cd, h = 4 m, dik altı Eh = 62,5 lx; elle verilen kot ve eğik yüzey kotu', () => {
  const scene = [lum(0.5, 0.5, 4, 1000)];
  const s = outdoorSurface({ loops: [rectB(0, 0, 1, 1)], z: 0 });
  const r = evalOutdoorArea(s, scene, { spacing: 1 });
  assert.equal(r.grid.pts.length, 1);
  near(r.values[0], 1000 / 16, 1e-9);
  // eğik yüzey: eğim 10°, +X yönünde yükselir → x = 1 m'de kot tan10°
  const si = outdoorSurface({ loops: [rectB(0, 0, 4, 4)], z: 0, slope: 10, az: 0 });
  near(surfaceZ(si, 1, 2), Math.tan(10 * D2R), 1e-9);
  near(surfaceZ(s, 3, 3), 0, 1e-12);
});

// ---------------------------------------------------------------- GR

test('GR bağıntısı: 27 + 24·log10(Lvl / Lve^0,9); Lve = 0,035·ρ·E/π; Lvl ≤ 0 → kamaşma yok', () => {
  near(grFromL(1, 0.1, 0.9), 27 + 24 * 0.9, 1e-12);                 // 48,6
  near(grFromL(10, 1, 0.9), 51, 1e-12);
  near(grFromL(2, 0.5, 0.8), 27 + 24 * Math.log10(2 / 0.5 ** 0.8), 1e-12);
  assert.equal(grFromL(0, 1), -Infinity);
  assert.throws(() => grFromL(1, 0), /Lve/);
  near(lveOf(0.2, 20), (0.035 * 0.2 * 20) / Math.PI, 1e-12);       // 0,04456
  assert.equal(fmtGr(-Infinity), '<10');
  assert.equal(fmtGr(48.64), '48,6');
  const d = sightDir(90, 2);
  near(d[0], 0, 1e-12); near(d[1], Math.cos(2 * D2R), 1e-12); near(d[2], -Math.sin(2 * D2R), 1e-12);
});

test('GR örneği (elle türetilmiş, ±0,5): izotrop 10000 cd, 10 m yükseklik, gözlemci 20 m ötede', () => {
  // Armatür (20, 0, 10); göz (0, 0, 1,5), bakış +X yönünde yatayın 2° altında.
  // Doğrultu v = (20, 0, 8,5), d² = 400 + 72,25 = 472,25, d = 21,7313
  // θ = açı(v, bakış) = atan(8,5/20) + 2° = 23,0261° + 2° = 25,0261°
  // E_göz = I·cos θ / d² = 10000·0,906139 / 472,25 = 19,1877 lx
  // Lvl = 10·E/θ² = 191,877 / 626,306 = 0,306364 cd/m²
  // ρ = 0,25, E_hav = 15 lx → Lve = 0,035·0,25·15/π = 0,0417782 cd/m²
  // GR = 27 + 24·log10(0,306364 / 0,0417782^0,9) = 27 + 24·log10(0,306364 / 0,057507) = 27 + 24·0,72652 = 44,44
  const scene = [lum(20, 0, 10, 10000)];
  const Lve = lveOf(0.25, 15);
  near(Lve, 0.0417782, 1e-6);
  const r = grAt(scene, { x: 0, y: 0, z: 1.5 }, 0, { Lve, exp: 0.9, down: 2, detail: true });
  assert.equal(r.n, 1);
  near(r.parts[0].theta, 25.0261, 1e-3, 'θ');
  near(r.parts[0].E, 19.1877, 1e-3, 'E_göz');
  near(r.Lvl, 0.306364, 1e-4, 'Lvl');
  near(r.GR, 44.44, 0.5, 'GR');
  near(r.GR, 44.44, 0.02, 'GR (dar tolerans)');
  // ters yönde bakış: armatür 60° konisi dışında → kamaşma yok
  const back = grAt(scene, { x: 0, y: 0, z: 1.5 }, 180, { Lve });
  assert.equal(back.n, 0);
  assert.equal(back.GR, -Infinity);
  // θ < 1,5° → θmin: armatür tam bakış doğrultusunda
  const dir = sightDir(0, 2);
  const L2 = [lum(10 * dir[0], 0, 1.5 + 10 * dir[2], 1000)];
  const r2 = grAt(L2, { x: 0, y: 0, z: 1.5 }, 0, { Lve, detail: true });
  near(r2.parts[0].theta, 0, 1e-6);
  near(r2.Lvl, (10 * (1000 / 100)) / (1.5 * 1.5), 1e-6);
});

test('GR taraması: açı listesi, en büyük yön; alan değerlendirmesi en elverişsiz gözlemci', () => {
  assert.deepEqual(sweepAngles(0, 360, 45), [0, 45, 90, 135, 180, 225, 270, 315]);
  assert.deepEqual(sweepAngles(0, 90, 45), [0, 45, 90]);
  assert.deepEqual(sweepAngles(270, 90, 90), [270, 0, 90]);
  const scene = [lum(20, 0, 10, 10000)];
  const Lve = lveOf(0.25, 15);
  const sw = grSweep(scene, { x: 0, y: 0, z: 1.5 }, { Lve, step: 45 });
  assert.equal(sw.max.az, 0);
  near(sw.max.GR, 44.44, 0.05);
  const obs = [{ x: 0, y: 0, z: 1.5 }, { x: -40, y: 0, z: 1.5 }];
  const A = grArea(scene, obs, { rho: 0.25, Ehav: 15, step: 45 });
  near(A.max.GR, 44.44, 0.05);
  assert.equal(A.max.obs.x, 0);
  assert.ok(A.per[1].GR < A.per[0].GR);
  assert.throws(() => grArea(scene, obs, { rho: 0, Ehav: 15 }), /ρ/);
  assert.throws(() => grArea(scene, obs, { rho: 0.2, Ehav: 0 }), /sıfır/);
  const op = observerPoints({ pts: Array.from({ length: 1000 }, (_, i) => ({ x: i, y: 0, z: 0 })) }, { eyeH: 1.5, maxObs: 100 });
  assert.equal(op.length, 100);
  near(op[0].z, 1.5);
});

test('computeOutdoor: alan + GR + profil denetimi ve uyarılar (doğrulanmamış tablo, kurgusal profil, üs)', () => {
  const scene = [lum(5, 5, 8, 3000), lum(15, 5, 8, 3000)];
  const R = DEFAULT_OUTDOOR_RULES;
  const req = outdoorRequirement({ ref: R.profiles[0].ref }, R);
  const res = computeOutdoor({ loops: [rectB(0, 0, 20, 10)] }, scene, { rules: R, req, rho: 0.2, step: 90 });
  assert.ok(res.gr && Number.isFinite(res.gr.max.GR));
  assert.ok(res.checks.some((c) => c.key === 'GR'));
  assert.ok(res.warnings.some((w) => /doğrulanmamış/.test(w)));
  assert.ok(res.warnings.some((w) => /KURGUSAL/.test(w)));
  assert.ok(res.warnings.some((w) => /üssü/.test(w)));
  near(res.area, 200, 1e-9);
  // ρ yoksa GR hesaplanmaz
  const r2 = computeOutdoor({ loops: [rectB(0, 0, 20, 10)] }, scene, { rho: '' });
  assert.equal(r2.gr, null);
  assert.ok(r2.warnings.some((w) => /ρ/.test(w)));
  // kullanıcı gözlemci noktası (plan) → kot yüzeyden + göz yüksekliği
  const r3 = computeOutdoor({ loops: [rectB(0, 0, 20, 10)], z: 2 }, scene, { rho: 0.2, observers: [{ x: 1, y: 1 }], step: 90 });
  near(r3.gr.max.obs.z, 3.5, 1e-9);
  // denetim
  const ch = checkOutdoor({ Em: 30, Uo: 0.2, GR: 40, Ra: NaN }, { Em: 20, Uo: 0.25, GRL: 45, Ra: 20 });
  assert.deepEqual(ch.map((c) => c.ok), [true, false, true, null]);
  assert.equal(verdictOf(ch), false);
  assert.equal(verdictOf(checkOutdoor({ Em: 30 }, { Em: 20 })), true);
  assert.equal(verdictOf([]), null);
});

// ---------------------------------------------------------------- ışık kirliliği

test('ULR = 0: tam kesimli armatür, 0° eğim; izotrop armatür ULR = 0,5', () => {
  const ph = cutoffPh();
  const L = prepareInstance({ x: 0, y: 0, z: 6 }, { id: 'FCO', ph });
  const f = fluxSplitWorld(L);
  assert.equal(f.up, 0);
  assert.equal(f.ULR, 0);
  assert.ok(f.total > 0);
  const U = installationULR([L, prepareInstance({ x: 10, y: 0, z: 6 }, { id: 'FCO', ph })]);
  assert.equal(U.ULR, 0);
  assert.equal(U.per.length, 2);
  // izotrop: yarısı yukarı
  const Li = prepareInstance({ x: 0, y: 0, z: 6 }, { id: 'ISO', ph: isoLdt() });
  near(fluxSplitWorld(Li).ULR, 0.5, 1e-6);
  // yerel çerçevede akı: izotrop 1000 cd → Φ = 4π·1000 lm (orta nokta kuralı)
  near(partialFlux(isoLdt(), 0, 180), 4 * Math.PI * 1000, 4 * Math.PI * 1000 * 1e-3); // 100 cd/klm × 10 klm = 1000 cd
  near(partialFlux(ph, 90, 180), 0, 1e-12);
});

test('ULR > 0: tam kesimli armatür 30° eğik kurulunca yukarı akı oluşur (dünya çerçevesinde tümlev)', () => {
  const ph = cutoffPh();
  const tilted = prepareInstance({ x: 0, y: 0, z: 6, tilt: 30 * D2R }, { id: 'FCO', ph });
  const f = fluxSplitWorld(tilted);
  // Elle: I = I0 cos γ yarı küre dağılımında eğim β ile yatay üstüne çıkan akı oranı
  //   ULR = ∫_{γ<90, üst} I0 cos γ dΩ / (π I0). Lambert yarı küresi için kapalı biçim: (1 − cos β)/2 = 0,0670 (β = 30°)
  near(f.ULR, (1 - Math.cos(30 * D2R)) / 2, 0.01, 'ULR');
  near(f.total, fluxSplitWorld(prepareInstance({ x: 0, y: 0, z: 6 }, { id: 'FCO', ph })).total, f.total * 2e-3, 'eğim toplam akıyı değiştirmez');
});

test('pencere: Ev = Σ I·cos ψ / d² (pencere düzlemine dik), I en büyük; dış yüz otomatik', () => {
  // izotrop 1000 cd armatür (0, 0, 5); pencere x = 10 düzleminde, y −0,5…0,5, z 4,5…5,5 (tek ızgara noktası: aralık 1 m)
  const scene = [lum(0, 0, 5, 1000)];
  const w = windowSurface({ p0: [10, -0.5], p1: [10, 0.5], z0: 4.5, z1: 5.5 }, scene);
  near(w.N[0], -1, 1e-9, 'pencere armatürlere bakar');
  const r = windowCheck(scene, w, { spacing: 1 });
  assert.equal(r.n, 1);
  near(r.EvMax, 1000 / 100, 1e-9);                 // dik geliş: 10 lx
  near(r.Imax, 1000, 1e-9);
  // illum.js 'En' ile aynı
  near(r.EvMax, illuminanceAt(scene, [10, 0, 5], measureSpec('En', { n: [-1, 0, 0] })), 1e-12);
  // ters yüz: armatür arkada → 0 ve I sayılmaz
  const wb = windowSurface({ p0: [10, -0.5], p1: [10, 0.5], z0: 4.5, z1: 5.5, face: 'left' }, scene);
  const wr = windowSurface({ p0: [10, -0.5], p1: [10, 0.5], z0: 4.5, z1: 5.5, face: 'right' }, scene);
  const back = [wb, wr].find((s) => s.N[0] > 0);
  const rb = windowCheck(scene, back, { spacing: 1 });
  near(rb.EvMax, 0, 1e-12);
  near(rb.Imax, 0, 1e-12);
  const I = intensitiesToward([lum(0, 0, 5, 500), lum(1, 0, 5, 900)], { x: 10, y: 0, z: 5 });
  assert.deepEqual(I.map((x) => x.I), [900, 500]);
});

test('computeObtrusive: bölge sınırlarıyla denetim; sınır yoksa yalnız değer raporu', () => {
  const ph = cutoffPh();
  const scene = [prepareInstance({ x: 0, y: 0, z: 6 }, { id: 'FCO', ph })];
  const windows = [{ p0: [8, -1], p1: [8, 1], z0: 1, z1: 3, name: 'P1' }];
  const r0 = computeObtrusive(scene, { windows, zone: 'E2' });
  assert.ok(r0.checks.every((c) => c.ok === null));
  assert.equal(r0.ok, null);
  assert.ok(r0.warnings.some((w) => /sınır girilmemiş/.test(w)));
  assert.equal(r0.ulr.ULR, 0);
  assert.ok(r0.Ev > 0 && r0.I > 0);
  const rules = normalizeObtrusiveRules({ isik_kirliligi: { dogrulandi: true, bolgeler: [{ kod: 'E2', Ev_once: 1000, Ev_sonra: 0.001, I_once: 1e6, I_sonra: 1e6, ULR: 0.01 }] } });
  const ok = computeObtrusive(scene, { windows, zone: 'E2', period: 'once', rules });
  assert.equal(ok.ok, true);
  const bad = computeObtrusive(scene, { windows, zone: 'E2', period: 'sonra', rules });
  assert.equal(bad.ok, false);
  assert.equal(bad.checks.find((c) => c.key === 'Ev').ok, false);
  assert.equal(bad.windows[0].checks.find((c) => c.key === 'Ev').ok, false);
  const noWin = computeObtrusive(scene, { zone: 'E2', rules });
  assert.ok(noWin.warnings.some((w) => /Pencere/.test(w)));
  assert.equal(noWin.checks.find((c) => c.key === 'ULR').ok, true);
  assert.throws(() => computeObtrusive([], { zone: 'E2' }), /Armatür/);
  assert.deepEqual(checkObtrusive({ Ev: 2, I: NaN, ULR: 0 }, { Ev: 1, I: 5, ULR: null }).map((c) => c.ok), [false, null, null]);
});
