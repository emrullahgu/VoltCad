// 3B armatür çekirdeği (src/light/illum.js) ve fotometri dosyası katmanı (src/light/phfile.js) testleri.
// Analitik durumlar elle türetilmiştir (bkz. docs/features/illum.md); veriler sentetiktir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  intensityC, prepareInstance, prepareScene, illuminanceAt, measureSpec, eHoriz, eVert, eCyl, eSemiCyl, eHemi, eEye, eAt, allMeasures,
  poseMatrix, aimPose, tiltFactor, lampSetScale, lampSetFlux, resolveInstances, sanitizeOverride, attrOf, numOf, evalGrid, gridStats, localAngles,
} from '../src/light/illum.js';
import { parseIesEx, parsePhotometryEx, bToC, cToB, hashText, packText, unpackText, addFile, pruneFiles, typesFromLibrary, emitDims } from '../src/light/phfile.js';
import { parseLdt, parseIes, intensity, pointIlluminance, cAngleOf, computeGrid, gridField, luminousFlux, luminairesFromInserts } from '../src/photometry.js';
import { ldtText, iesText, G19, C24 } from './photometry-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const rel = (a, b, r, msg = '') => assert.ok(Math.abs(a - b) <= Math.abs(b) * r, `${msg} beklenen ${b}, bulunan ${a} (göreli tol ${r})`);
const D = Math.PI / 180;
const iso = (I = 1000) => parseLdt(ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => I / 10)], flux: 10000 }));
const one = (ph, inst = {}, type = {}) => [prepareInstance({ x: 0, y: 0, z: 2, ...inst }, { id: 'A', ph, ...type })];

// ---------------------------------------------------------------- analitik: izotrop nokta kaynak

test('izotrop 1000 cd, h = 2 m, dik altı: Eh = 250, Ez = 0, Esz = 0, Ehs = I·2/(4h²) = 125, Ev = 0', () => {
  const S = one(iso());
  near(eHoriz(S, [0, 0, 0]), 250, 1e-9);
  near(eCyl(S, [0, 0, 0]), 0, 1e-12);
  near(eSemiCyl(S, [0, 0, 0], 0), 0, 1e-12);
  near(eHemi(S, [0, 0, 0]), 125, 1e-9);
  near(eVert(S, [0, 0, 0], 37), 0, 1e-12);
  // aşağı bakan yüzey (tavan) ışığı arkadan alır → 0
  near(illuminanceAt(S, [0, 0, 0], 'Eh_down'), 0, 1e-12);
});

test('izotrop 1000 cd, 45° durumu (h = 2, yatay uzaklık 2): Eh = Ev(−X) = I·cos45/d², Ez = I·sin45/(πd²), Esz, Ehs elle türetilmiş', () => {
  const S = one(iso());
  const p = [2, 0, 0], d2 = 8, c = Math.SQRT1_2;
  near(eHoriz(S, p), (1000 * c) / d2, 1e-9);                      // 88,388
  near(eVert(S, p, 180), (1000 * c) / d2, 1e-9, 'Ev armatüre bakan');
  near(eVert(S, p, 0), 0, 1e-12, 'Ev arkası');
  near(eVert(S, p, 90), 0, 1e-9, 'Ev yan (ışık yüzeye teğet)');
  near(eVert(S, p, 135), (1000 * c * Math.cos(45 * D)) / d2, 1e-9);
  near(eCyl(S, p), (1000 * c) / (Math.PI * d2), 1e-9);               // 28,135
  near(eSemiCyl(S, p, 180), (1000 * c * 2) / (Math.PI * d2), 1e-9);  // α = 0 → (1+1)
  near(eSemiCyl(S, p, 90), (1000 * c) / (Math.PI * d2), 1e-9);       // α = 90° → (1+0)
  near(eSemiCyl(S, p, 0), 0, 1e-9);                                  // α = 180° → 0
  near(eHemi(S, p), (1000 * (1 + c)) / (4 * d2), 1e-9);
  // genel normal: armatüre doğru normal → I/d²
  near(eAt(S, p, [-1, 0, 1]), 1000 / d2, 1e-9);
  // göz: armatüre bakış → I/d², görüş konisi (yarı açı 30°) dışında 0
  near(eEye(S, [2, 0, 1.2], [-2, 0, 0.8]), 1000 / (4 + 0.64), 1e-9);
  near(eEye(S, [2, 0, 1.2], [1, 0, 0], 30), 0, 1e-12);
  const all = allMeasures(S, p, 180);
  near(all.Eh, (1000 * c) / d2, 1e-9); near(all.Ev, (1000 * c) / d2, 1e-9); near(all.Esz, (2000 * c) / (Math.PI * d2), 1e-9);
});

test('silindirik: ortalama düşey aydınlık düzeyi tanımı — Ez, dört düşey yön Ev ortalamasının π/… değil, sonsuz yön ortalamasıdır', () => {
  // Ez = (1/2π)∫Ev(φ)dφ : 360 yönde sayısal ortalama analitik değere eşit olmalı
  const S = one(iso());
  const p = [1.3, -0.7, 0.4];
  let s = 0; const N = 3600;
  for (let i = 0; i < N; i++) s += eVert(S, p, (360 * (i + 0.5)) / N);
  rel(s / N, eCyl(S, p), 1e-6);
  // Esz = (1/π)∫_{−90}^{90} Ev(φ+az) dφ
  let t = 0;
  for (let i = 0; i < N; i++) t += eVert(S, p, 20 - 90 + (180 * (i + 0.5)) / N);
  rel(t / N, eSemiCyl(S, p, 20), 1e-6);
});

// ---------------------------------------------------------------- analitik: Lambert dağılımı

test('Lambert dağılımı I = I₀·cos γ: Φ = π·I₀, yatay düzlemde E = I₀·cos⁴γ/h²', () => {
  const G = Array.from({ length: 181 }, (_, i) => i * 0.5); // 0…90° (0,5°)
  const ph = parseIes(iesText({ lm: -1, v: G, hz: [0], cd: [G.map((g) => 1000 * Math.cos(g * D))] }));
  rel(luminousFlux(ph), Math.PI * 1000, 2e-4, 'akı');
  const S = one(ph);
  for (const x of [0, 0.5, 1, 2, 4]) {
    const g = Math.atan2(x, 2);
    rel(eHoriz(S, [x, 0, 0]), (1000 * Math.cos(g) ** 4) / 4, 5e-5, `x = ${x}`);
  }
  // E_göz armatüre bakarken I(γ)/d²
  rel(eEye(S, [1, 0, 0], [-1, 0, 2]), (1000 * Math.cos(Math.atan2(1, 2))) / 5, 5e-5);
});

test('Lambert dikdörtgen kaynak: d < 5·boyut iken alt kaynaklara bölünür ve analitik çözüme yaklaşır; uzakta nokta kaynakla aynı', () => {
  const G = Array.from({ length: 181 }, (_, i) => i * 0.5);
  const ph = parseIes(iesText({ lm: -1, v: G, hz: [0], cd: [G.map((g) => 1000 * Math.cos(g * D))] }));
  const a = 0.6, h = 0.6;
  const S = one(ph, { z: h }, { emitL: a, emitW: a });
  // Lambert dikdörtgen: köşe altında E = (L/2)·[X/√(1+X²)·atan(Y/√(1+X²)) + Y/√(1+Y²)·atan(X/√(1+Y²))], X = a/h, Y = b/h ; L = I₀/A
  const corner = (A, B) => { const X = A / h, Y = B / h; return 0.5 * ((X / Math.sqrt(1 + X * X)) * Math.atan(Y / Math.sqrt(1 + X * X)) + (Y / Math.sqrt(1 + Y * Y)) * Math.atan(X / Math.sqrt(1 + Y * Y))); };
  const L = 1000 / (a * a);
  const Ean = 4 * L * corner(a / 2, a / 2);
  rel(eHoriz(S, [0, 0, 0]), Ean, 0.02, 'merkez altı');
  assert.ok(eHoriz(S, [0, 0, 0]) < 1000 / (h * h), 'nokta kaynak yakında fazla verir');
  // uzakta (d > 5·a) bölme yapılmaz
  const P = one(ph, { z: h });
  near(eHoriz(S, [4, 0, 0]), eHoriz(P, [4, 0, 0]), 1e-12);
});

// ---------------------------------------------------------------- eski API ile regresyon

/** Dalga 1'deki pointIlluminance'ın birebir kopyası (regresyon kâhini) */
function oldPoint(x, y, lums, ph, { h, MF = 1, fluxScale = 1, toM = 1 }) {
  let E = 0;
  for (const L of lums) {
    const dx = x - L.x, dy = y - L.y;
    const d = Math.hypot(dx, dy) * toM;
    const gamma = (Math.atan2(d, h) * 180) / Math.PI;
    const C = d > 1e-12 ? cAngleOf(L, dx, dy) : 0;
    const I = intensity(ph, C, gamma) * fluxScale;
    const cg = h / Math.sqrt(h * h + d * d);
    E += (I * cg ** 3) / (h * h);
  }
  return E * MF;
}

test('regresyon: asimetrik dağılım, döndürülmüş ve aynalı armatürler — yeni çekirdek eski formülle aynı sonucu verir', () => {
  // Isym=0: I(C, γ) = (100 + 2C)·cos(γ/2) (cd/klm, 1000 lm) → C'de ve γ'da değişken
  const planes = C24.map((c) => G19.map((g) => (100 + 2 * c) * Math.cos((g * D) / 2)));
  const ph = parseLdt(ldtText({ Isym: 0, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes }));
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const lums = Array.from({ length: 9 }, () => ({ x: rnd() * 8000, y: rnd() * 6000, a0: (rnd() - 0.5) * 7, s: rnd() < 0.4 ? -1 : 1 }));
  for (let k = 0; k < 200; k++) {
    const x = rnd() * 9000 - 500, y = rnd() * 7000 - 500;
    const o = { h: 1.5 + rnd() * 3, MF: 0.8, fluxScale: 1.3, toM: 0.001 };
    const ref = oldPoint(x, y, lums, ph, o);
    near(pointIlluminance(x, y, lums, ph, o), ref, Math.max(1e-9, ref * 1e-12));
    // doğrudan 3B çekirdek: armatürler z = h, nokta z = 0
    const S = prepareScene(lums.map((L) => ({ x: L.x * o.toM, y: L.y * o.toM, z: o.h, rotZ: L.a0, s: L.s, typeId: 'A' })), [{ id: 'A', ph, fluxScale: o.fluxScale }], { MF: o.MF });
    near(eHoriz(S, [x * o.toM, y * o.toM, 0]), ref, Math.max(1e-9, ref * 1e-12));
  }
});

test('regresyon: computeGrid (eski) ile evalGrid + gridStats (yeni) aynı ızgara istatistiklerini verir', () => {
  const ph = iso();
  const ring = [0, 0, 4000, 0, 4000, 4000, 0, 4000];
  const lums = [{ x: 2000, y: 2000, a0: 0, s: 1 }, { x: 500, y: 3000, a0: 1, s: -1 }];
  const r = computeGrid({ ring, lums, ph, h: 2, MF: 0.9, toM: 0.001, spacing: 500 });
  const S = prepareScene(lums.map((L) => ({ x: L.x / 1000, y: L.y / 1000, z: 2.85, rotZ: L.a0, s: L.s, typeId: 'A' })), [{ id: 'A', ph }], { MF: 0.9 });
  const st = gridStats(evalGrid(gridField(ring, 500), S, { toM: 0.001, z: 0.85 }));
  assert.equal(st.n, r.n);
  near(st.Emin, r.Emin, 1e-9); near(st.Eavg, r.Eavg, 1e-9); near(st.Emax, r.Emax, 1e-9); near(st.U0, r.U0, 1e-12);
  near(st.g2, r.Emin / r.Emax, 1e-12);
});

test('regresyon: pointIlluminance ayrıntı çıktısı (d, γ, C, I, E) eski biçimde', () => {
  const ph = iso();
  const r = pointIlluminance(2000, 0, [{ x: 0, y: 0, a0: 0, s: 1 }], ph, { h: 2, toM: 0.001, detail: true });
  near(r.parts[0].d, 2, 1e-12); near(r.parts[0].gamma, 45, 1e-9); near(r.parts[0].C, 0, 1e-12); near(r.parts[0].I, 1000, 1e-9);
  near(r.E, 88.38834764831846, 1e-9);
});

// ---------------------------------------------------------------- duruş: dönüş, eğim, yanal eğim, ayna

/** Dar ışınlı armatür: γ ≤ 10° → 1000 cd, ötesi 0 (doğrusal geçiş 10…11°) */
const beam = () => {
  const G = [0, 5, 10, 11, 90, 180];
  return parseIes(iesText({ lm: -1, v: G, hz: [0], cd: [[1000, 1000, 1000, 0, 0, 0]] }));
};

test('eğim (tilt > 0 ışık eksenini C0 yönüne kaldırır) ve yanal eğim (roll > 0 C90 yönüne)', () => {
  const ph = beam();
  const T = one(ph, { tilt: 45 * D });
  near(eHoriz(T, [0, 0, 0]), 0, 1e-12, 'nadir artık karanlık');
  near(eHoriz(T, [2, 0, 0]), (1000 * Math.SQRT1_2) / 8, 1e-9, 'ışın C0 yönünde');
  near(eHoriz(T, [-2, 0, 0]), 0, 1e-12);
  const Rr = one(ph, { roll: 45 * D });
  near(eHoriz(Rr, [0, 2, 0]), (1000 * Math.SQRT1_2) / 8, 1e-9, 'ışın C90 yönünde');
  near(eHoriz(Rr, [2, 0, 0]), 0, 1e-12);
  // dönüş + eğim: rotZ = 90° → C0 dünya +Y; eğimli ışın +Y'ye
  const RT = one(ph, { rotZ: 90 * D, tilt: 45 * D });
  near(eHoriz(RT, [0, 2, 0]), (1000 * Math.SQRT1_2) / 8, 1e-9);
  // aynalı eklemede yanal eğim C90'a göre (yerel Y çevrili): ışın dünya −Y'ye
  const M = one(ph, { roll: 45 * D, s: -1 });
  near(eHoriz(M, [0, -2, 0]), (1000 * Math.SQRT1_2) / 8, 1e-9);
  // hedefe yöneltme
  const pose = aimPose({ x: 0, y: 0, z: 2 }, { x: -1, y: -1, z: 0 });
  const A = one(ph, pose);
  near(eHoriz(A, [-1, -1, 0]), (1000 * (2 / Math.sqrt(6))) / 6, 1e-9);
  // duruş matrisi dik (ortonormal) olmalı
  const R = poseMatrix(0.3, 0.7, -1.1);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) near(R[i * 3] * R[j * 3] + R[i * 3 + 1] * R[j * 3 + 1] + R[i * 3 + 2] * R[j * 3 + 2], i === j ? 1 : 0, 1e-12);
});

test('asimetrik dağılımda C açısı: rotZ armatür C0 yönünü döndürür; tip c0 ofseti eklenir', () => {
  const ph = parseLdt(ldtText({ Isym: 4, Mc: 4, Dc: 90, cAngles: [0, 90, 180, 270], gAngles: G19, planes: [G19.map(() => 100), G19.map(() => 200)] }));
  const S0 = one(ph);
  near(localAngles(S0[0], 1, 0, -1).C, 0, 1e-12);
  near(eHoriz(S0, [2, 0, 0]) / eHoriz(S0, [0, 2, 0]), 0.5, 1e-12);
  const S90 = one(ph, { rotZ: 90 * D });
  near(eHoriz(S90, [0, 2, 0]) / eHoriz(S90, [2, 0, 0]), 0.5, 1e-12);
  const Sc = one(ph, {}, { c0: 90 });
  near(eHoriz(Sc, [0, 2, 0]) / eHoriz(Sc, [2, 0, 0]), 0.5, 1e-12);
  near(intensityC(ph, 45, 30), 150, 1e-9);
});

// ---------------------------------------------------------------- çoklu tip ve lamba setleri

test('çoklu armatür tipi tek hesapta: toplam = tiplerin ayrı katkıları; tip başına akı ölçeği', () => {
  const A = { id: 'A', ph: iso(1000) };
  const B = { id: 'B', ph: beam(), fluxScale: 2 };
  const inst = [{ x: 0, y: 0, z: 3, typeId: 'A' }, { x: 1, y: 0, z: 2.5, typeId: 'B' }, { x: -1, y: 1, z: 4, typeId: 'A' }];
  const S = prepareScene(inst, [A, B], { MF: 0.8 });
  const p = [0.9, 0.1, 0.85];
  const sep = inst.reduce((s, i) => s + eHoriz(prepareScene([i], [A, B], { MF: 0.8 }), p), 0);
  near(eHoriz(S, p), sep, 1e-12);
  // B: dik altında 2·1000 cd·0,8 / 1,65²
  near(eHoriz(prepareScene([inst[1]], [A, B], { MF: 0.8 }), [1, 0, 0.85]), (2000 * 0.8) / (1.65 * 1.65), 1e-9);
  assert.throws(() => prepareScene([{ x: 0, y: 0, z: 1, typeId: 'C' }], [A, B]), /fotometri yok/);
});

test('EULUMDAT çoklu lamba seti: set seçimi ve tüm setler (Φ_k / Φ₁ ölçeği)', () => {
  const ph = parseLdt(ldtText({ Isym: 1, Mc: 1, Dc: 0, cAngles: [0], gAngles: G19, planes: [G19.map(() => 100)], sets: [{ flux: 3000, watt: 30 }, { flux: 5000, watt: 45 }] }));
  near(lampSetScale(ph, 0), 1); near(lampSetScale(ph, 1), 5 / 3, 1e-12); near(lampSetScale(ph, 'sum'), 8 / 3, 1e-12);
  assert.deepEqual(lampSetFlux(ph, 1), { flux: 5000, watt: 45 });
  assert.deepEqual(lampSetFlux(ph, 'sum'), { flux: 8000, watt: 75 });
  const S1 = one(ph, { z: 1 }, { lampSet: 1 });
  near(eHoriz(S1, [0, 0, 0]), 500, 1e-9); // 100 cd/klm · 5 klm
  near(eHoriz(one(ph, { z: 1 }, { lampSet: 'sum' }), [0, 0, 0]), 800, 1e-9);
});

// ---------------------------------------------------------------- IES TILT

test('IES TILT=INCLUDE: çarpan tablosu okunur, armatür eğimine göre uygulanır (geometri 1: düşey lamba)', () => {
  const txt = iesText({ tilt: 'INCLUDE', v: [0, 90, 180], hz: [0], cd: [[1000, 1000, 1000]] }).replace('TILT=INCLUDE\n', 'TILT=INCLUDE\n1\n3\n0 45 90\n1 0.8 0.5\n');
  assert.throws(() => parseIes(txt), /TILT=NONE/, 'eski ayrıştırıcı değişmedi');
  const ph = parseIesEx(txt, 't.ies');
  assert.deepEqual(ph.tilt, { geometry: 1, angles: [0, 45, 90], mult: [1, 0.8, 0.5], source: 'INCLUDE' });
  near(intensityC(ph, 0, 30), 1000);
  near(eHoriz(one(ph), [0, 0, 0]), 250, 1e-9, 'eğimsiz: çarpan 1');
  near(prepareInstance({ x: 0, y: 0, z: 2, tilt: 45 * D }, { id: 'A', ph }).k, 0.8, 1e-12);
  near(prepareInstance({ x: 0, y: 0, z: 2, tilt: 22.5 * D }, { id: 'A', ph }).k, 0.9, 1e-12);
  near(prepareInstance({ x: 0, y: 0, z: 2, roll: 90 * D }, { id: 'A', ph }).k, 0.5, 1e-12);
});

test('IES TILT geometri 2 / 3: çarpan armatür eğim açısıyla okunur (eğim ya da yanal eğim); TILT=<dosya>', () => {
  const tilt = { geometry: 2, angles: [0, 30, 90], mult: [1, 0.7, 0.4] };
  near(tiltFactor(tilt, poseMatrix(0, 0, 40 * D)), 0.65, 1e-12);
  near(tiltFactor(tilt, poseMatrix(0.5, 30 * D, 0)), 0.7, 1e-12);
  near(tiltFactor({ ...tilt, geometry: 3 }, poseMatrix(0, 0, 30 * D)), 0.7, 1e-12);
  const base = iesText({ tilt: 'lamba.tlt', v: [0, 90], hz: [0], cd: [[1000, 0]] });
  const noFile = parseIesEx(base);
  assert.ok(noFile.warnings.some((w) => /dış eğim dosyası/.test(w)));
  assert.equal(noFile.tilt, undefined);
  const withFile = parseIesEx(base, 'x.ies', { tiltText: '3 2\n0 90\n1 0.5' });
  assert.deepEqual(withFile.tilt, { geometry: 3, angles: [0, 90], mult: [1, 0.5], source: 'lamba.tlt' });
  assert.throws(() => parseIesEx(iesText({ tilt: 'INCLUDE', v: [0, 90], hz: [0], cd: [[1, 0]] }).replace('TILT=INCLUDE\n', 'TILT=INCLUDE\n5\n1\n0\n1\n')), /geometrisi/);
});

test('parseIesEx / parsePhotometryEx: TILT=NONE tip C dosyada eski ayrıştırıcıyla birebir aynı', () => {
  const t = iesText({ mult: 2, lm: 1200, v: [0, 45, 90], hz: [0, 90], cd: [[500, 400, 0], [300, 200, 0]] });
  const a = parseIes(t, 'a.ies'), b = parsePhotometryEx(t, 'a.ies');
  assert.deepEqual(b.planes, a.planes); assert.deepEqual(b.gAngles, a.gAngles); assert.equal(b.sym, a.sym); assert.equal(b.phiLamp, a.phiLamp);
  const l = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => 100)], flux: 10000 });
  const L = parsePhotometryEx(l, 'x.ldt');
  assert.deepEqual(L.planes, parseLdt(l).planes);
  near(L.info.emitL, 580); near(L.info.emitW, 580);
  assert.deepEqual(emitDims(L), { L: 0.58, W: 0.58 });
});

// ---------------------------------------------------------------- tip B → tip C

test('tip B ↔ C yön dönüşümü: ana eksen nadir, +V → C0, +H → C90; gidiş-dönüş', () => {
  near(bToC(0, 0).gamma, 0, 1e-12);
  const v = bToC(0, 30); near(v.C, 0, 1e-9); near(v.gamma, 30, 1e-9);
  const hh = bToC(30, 0); near(hh.C, 90, 1e-9); near(hh.gamma, 30, 1e-9);
  for (const [H, V] of [[10, 20], [-35, 50], [80, -70], [-5, -89]]) {
    const c = bToC(H, V), b = cToB(c.C, c.gamma);
    near(b.H, H, 1e-9); near(b.V, V, 1e-9);
  }
});

test('tip B (projektör) dosyası tip C’ye çevrilir: eksen simetrik ışında I(γ) korunur; yarı düzlem farkı doğru tarafta', () => {
  // I(H, V) = 1000·(cosH·cosV)^8 → ana eksene göre dönel simetrik: C sisteminde I = 1000·cos⁸γ
  const H = Array.from({ length: 19 }, (_, i) => i * 5); // 0…90 → yanal simetri
  const V = Array.from({ length: 37 }, (_, i) => -90 + i * 5);
  const cd = H.map((h) => V.map((v) => 1000 * (Math.cos(h * D) * Math.cos(v * D)) ** 8));
  const txt = iesText({ lm: -1, ptype: 2, v: V, hz: H, cd });
  assert.throws(() => parseIes(txt), /tip C/, 'eski ayrıştırıcı tip B reddetmeye devam eder');
  const ph = parseIesEx(txt, 'flood.ies');
  assert.equal(ph.sym, 'c0');
  assert.equal(ph.info.converted, 'B→C');
  assert.ok(ph.warnings.some((w) => /tip C'ye çevrildi/.test(w)));
  for (const [C, g] of [[0, 0], [0, 20], [90, 20], [45, 15], [200, 30], [300, 10]]) {
    rel(intensityC(ph, C, g), 1000 * Math.cos(g * D) ** 8, 0.03, `C=${C} γ=${g}`);
  }
  near(intensityC(ph, 0, 120), 0, 1e-9, 'arka yarım küre ölçülmemiş → 0');
  // V > 0 (yukarı) 1000 cd, V < 0 500 cd: C0 tarafı (V > 0) 1000
  const cd2 = H.map(() => V.map((v) => (v > 0 ? 1000 : v < 0 ? 500 : 750)));
  const ph2 = parseIesEx(iesText({ lm: -1, ptype: 2, v: V, hz: H, cd: cd2 }));
  near(intensityC(ph2, 0, 30), 1000, 1e-6); near(intensityC(ph2, 180, 30), 500, 1e-6);
  // projektör hedefe çevrilir: ışık ekseni yataya yakın hedefe
  const pose = aimPose({ x: 0, y: 0, z: 10 }, { x: 20, y: 0, z: 0 });
  const S = [prepareInstance({ x: 0, y: 0, z: 10, ...pose }, { id: 'F', ph })];
  const Eax = eAt(S, [20, 0, 0], [-20, 0, 10]);
  rel(Eax, 1000 / 500, 0.01, 'eksen doğrultusunda I/d²');
  assert.throws(() => parseIesEx(iesText({ ptype: 3, v: [0, 90], hz: [0], cd: [[1, 0]] })), /tipi A/);
});

// ---------------------------------------------------------------- örnek çözümü (öznitelik, blok, geçersiz kılma, yükselti)

test('resolveInstances: tip ve montaj yüksekliği önceliği — armatür > öznitelik > blok > yükselti > tip > genel', () => {
  const types = [{ id: 'A', ph: iso(), Hm: '' }, { id: 'B', name: 'Spot X', ph: beam(), Hm: 2.4 }];
  const att = (tag, text) => ({ type: 'ATTRIB', tag, text });
  const e1 = { type: 'INSERT', name: 'P', attribs: [att('ARMATUR_TIPI', 'b'), att('MONTAJ_Z', '3,2 m')] };
  const e2 = { type: 'INSERT', name: 'P', _illum: { t: 'A', z: 2.9, tilt: 15, roll: -5, rot: 90, k: 0.5 }, attribs: [att('TIP', 'B')] };
  const e3 = { type: 'INSERT', name: 'S' };
  const e4 = { type: 'INSERT', name: 'Q' };
  const lums = [
    { x: 1000, y: 0, a0: 0, s: 1, name: 'P', e: e1, path: [e1], z: 0 },
    { x: 0, y: 0, a0: 0, s: 1, name: 'P', e: e2, path: [e2], z: 0 },
    { x: 0, y: 0, a0: 0, s: -1, name: 'S', e: e3, path: [e3], z: 0 },
    { x: 0, y: 0, a0: 0, s: 1, name: 'Q', e: e4, path: [e4], z: 2600 },
    { x: 0, y: 0, a0: 0, s: 1, name: 'Q', e: e4, path: [e4], z: 0 },
  ];
  const r = resolveInstances(lums, { types, blockMap: { S: { type: 'Spot X', z: '' }, Q: { type: 'A' } }, defaultType: 'A', Hm: 2.8, toM: 0.001, useElev: true });
  assert.equal(r.issues.length, 0);
  const [i1, i2, i3, i4, i5] = r.instances;
  assert.equal(i1.typeId, 'B'); near(i1.z, 3.2); assert.equal(i1.src.type, 'öznitelik'); near(i1.x, 1);
  assert.equal(i2.typeId, 'A'); near(i2.z, 2.9); near(i2.tilt, 15 * D, 1e-12); near(i2.roll, -5 * D, 1e-12); near(i2.rotZ, 90 * D, 1e-12); near(i2.fluxScale, 0.5);
  assert.equal(i3.typeId, 'B'); near(i3.z, 2.4); assert.equal(i3.src.z, 'tip'); assert.equal(i3.s, -1);
  assert.equal(i4.typeId, 'A'); near(i4.z, 2.6); assert.equal(i4.src.z, 'yükselti');
  near(i5.z, 2.8); assert.equal(i5.src.z, 'genel');
  assert.equal(r.byType.get('A'), 3); assert.equal(r.byType.get('B'), 2);
  // tanımsız tip: sorun bildirilir, öznitelik/varsayılana düşülür
  const r2 = resolveInstances([{ x: 0, y: 0, a0: 0, s: 1, name: 'Z', e: { type: 'INSERT', _illum: { t: 'YOK' } }, z: 0 }], { types, Hm: 2.8, toM: 1 });
  assert.equal(r2.instances.length, 0);
  assert.ok(r2.issues.some((s) => /YOK/.test(s)));
  // iç içe: yaprakta geçersiz kılma yoksa üst eklemeninki kullanılır
  const top = { type: 'INSERT', name: 'VC_ARRAY_1', _illum: { z: 3.5 } }, leaf = { type: 'INSERT', name: 'P' };
  const r3 = resolveInstances([{ x: 0, y: 0, a0: 0, s: 1, name: 'P', e: leaf, path: [top, leaf], z: 0 }], { types, defaultType: 'A', Hm: 2.8, toM: 1 });
  near(r3.instances[0].z, 3.5);
});

test('yardımcılar: öznitelik okuma, sayı ayrıştırma, geçersiz kılma temizliği, luminairesFromInserts z ve zincir', () => {
  assert.equal(attrOf({ attribs: [{ tag: 'tip', text: { text: 'B2' } }] }, ['TIP']), 'B2');
  assert.equal(attrOf({}, ['TIP']), null);
  near(numOf('2,75 m'), 2.75); assert.ok(Number.isNaN(numOf('yok')));
  assert.deepEqual(sanitizeOverride({ t: ' A ', z: '3', tilt: 'x', k: -1, junk: 5 }), { t: 'A', z: 3 });
  assert.equal(sanitizeOverride({}), null);
  const ins = { type: 'INSERT', name: 'L', insertionPoint: { x: 10, y: 20, z: 2500 }, rotation: 0 };
  const out = luminairesFromInserts([ins]);
  assert.equal(out[0].z, 2500); assert.equal(out[0].e, ins); assert.deepEqual(out[0].path, [ins]);
  const blocks = new Map([['K', { name: 'K', basePoint: { x: 0, y: 0 }, entities: [{ type: 'INSERT', name: 'L', insertionPoint: { x: 1, y: 0, z: 100 } }] }]]);
  const nested = luminairesFromInserts([{ type: 'INSERT', name: 'K', insertionPoint: { x: 0, y: 0, z: 2000 } }], 0, { blocks, classify: (e) => (e.name === 'K' ? 'container' : 'leaf') });
  assert.equal(nested[0].z, 2100); assert.equal(nested[0].path.length, 2);
});

// ---------------------------------------------------------------- saklama: hash ve sıkıştırma

test('fotometri saklama: içerik özeti kararlı, sıkıştırma gidiş-dönüş, aynı içerik bir kez, tip kitaplığı', () => {
  const small = iesText({ v: [0, 90], hz: [0], cd: [[1000, 0]] });
  const big = ldtText({ Isym: 0, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: C24.map((c) => G19.map((g) => 100 + c + g)), flux: 3000 });
  assert.equal(hashText(small), hashText(small.replace(/\n/g, '\r\n')), 'satır sonu farkı özeti değiştirmez');
  assert.notEqual(hashText(small), hashText(small + ' '));
  assert.match(hashText(big), /^ph[0-9a-f]{16}$/);
  const ps = packText('a.ies', small); assert.equal(ps.enc, 'txt'); assert.equal(unpackText(ps), small);
  const pb = packText('b.ldt', big); assert.equal(pb.enc, 'deflate'); assert.ok(pb.data.length < big.length); assert.equal(unpackText(pb), big);
  const lib = {};
  const h1 = addFile(lib, 'b.ldt', big), h2 = addFile(lib, 'kopya.ldt', big), h3 = addFile(lib, 'a.ies', small);
  assert.equal(h1, h2); assert.equal(Object.keys(lib.files).length, 2);
  lib.types = [{ id: 'A', hash: h1, phi: '6000' }, { id: 'B', hash: h3, lampSet: 0 }, { id: 'X', hash: 'phyok' }];
  const { types, errors } = typesFromLibrary(lib);
  assert.equal(types.length, 2); assert.ok(errors.some((e) => /X/.test(e)));
  near(types[0].fluxScale, 2); assert.equal(types[0].file, 'b.ldt');
  near(intensityC(types[0].ph, 0, 0), parseLdt(big).planes[0].v[0], 1e-9);
  lib.types = lib.types.filter((t) => t.id === 'A');
  assert.equal(pruneFiles(lib), 1); assert.deepEqual(Object.keys(lib.files), [h1]);
});

test('ölçü tanımı hataları ve etiketler', () => {
  assert.throws(() => measureSpec('Exx'), /Bilinmeyen/);
  assert.throws(() => measureSpec('En', { n: [0, 0, 0] }), /sıfır/);
  assert.equal(measureSpec('Ez').label, 'Ez');
});
