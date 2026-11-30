// UGR çekirdeği (src/light/glare.js) testleri: Guth konum indeksi, izdüşüm alan / parıltı, tek kaynaklı elle hesap,
// biçim çarpanı ve karşılıklı yansıma analitik durumları, CIE 190 tablo yönteminin yapısal özellikleri.
// Veriler sentetiktir (Lambert dağılımlı kurgusal panel); üretici verisi kullanılmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  guthIndex, guthIndexAngles, guthAngles, positionIndex, posFromTable, validatePosTable, ugrFromSum, fmtUgr,
  luminousGeometry, projectedArea, luminanceOf, ldtLuminousHeights, ugrAt, ugrSweep,
  ffParallelRect, boxFormFactors, interreflect, fluxSplit, fluxBins, backgroundLuminance, pointInRing,
  UGR_ROOMS, UGR_REFL, ugrTable, ugrStandardRoom, ugrTableValue, ugrTableCsv, luminanceTable, luminanceTableCsv, referenceFlux,
} from '../src/light/glare.js';
import { prepareInstance, prepareScene } from '../src/light/illum.js';
import { parsePhotometryEx } from '../src/light/phfile.js';
import { ldtText, C24, G19 } from './photometry-fixtures.js';
import { registerUgrBackground, ugrBackground } from '../src/ext-api.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const D = Math.PI / 180;
const G37 = Array.from({ length: 37 }, (_, i) => i * 5);
/** Kurgusal Lambert panel: I(γ) = I0·cos γ (cd/klm), aşağı yarım küre */
const lambertLdt = (flux = 3600, extra = {}) => ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G37, planes: [G37.map((g) => (g < 90 ? (1000 / Math.PI) * Math.cos(g * D) : 0))], flux, ...extra });
const panel = (flux = 3600, o = {}) => ({ id: 'A', ph: parsePhotometryEx(lambertLdt(flux), 'p.ldt'), emitL: 0.58, emitW: 0.58, ...o });
const isoAbs = (I) => ({ format: 'elle', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });

// ---------------------------------------------------------------- Guth konum indeksi

test('Guth: görüş çizgisi üzerinde p = 1; Luckiesh–Guth verisiyle uyum (H/R 0,5 → ≈2,86; 1,0 → ≈7,0)', () => {
  near(guthIndex(0, 0), 1, 1e-12);
  near(guthIndex(0, 0.5), 2.86, 0.03);
  near(guthIndex(0, 1.0), 7.0, 0.15);
  // yükseldikçe ve yana açıldıkça artar; aynı σ'da yanal kaynak üstteki kaynaktan daha az ağırlıklı (p daha küçük değil — daha büyük)
  assert.ok(guthIndex(0, 0.2) < guthIndex(0, 0.4) && guthIndex(0, 0.4) < guthIndex(0, 0.8));
  assert.ok(guthIndex(0.5, 0.5) > guthIndex(0, 0.5));
  assert.ok(guthIndex(1, 0) < guthIndex(0, 1), 'yanal kaynak üstteki kaynaktan daha az ağırlıklıdır');
});

test('Guth açıları: σ = atan(√(T²+H²)/R), τ = atan(T/H); positionIndex arkadaki kaynakta null', () => {
  const a = guthAngles(1, 1, Math.SQRT2);
  near(a.sigma, 45, 1e-9); near(a.tau, 45, 1e-9);
  near(guthIndexAngles(a.sigma, a.tau), guthIndex(1 / Math.SQRT2, 1 / Math.SQRT2), 1e-12);
  assert.equal(positionIndex(0, 1, -1), null);
  near(positionIndex(0, 2, 4), guthIndex(0, 0.5), 1e-12);
});

test('kullanıcı konum indeksi çizelgesi: çift doğrusal enterpolasyon, çizelge dışı null, doğrulama', () => {
  const tb = validatePosTable({ hr: [0, 1], tr: [0, 2], p: [[1, 2], [3, 5]] });
  near(posFromTable(tb, 1, 0.5), 2.75, 1e-12); // (1.5 + 4)/2
  assert.equal(posFromTable(tb, 3, 0.5), null);
  near(positionIndex(1, 0.5, 1, { table: tb }), 2.75, 1e-12);
  assert.throws(() => validatePosTable({ hr: [0], tr: [0, 1], p: [[1, 1]] }), /2 × 2/);
  assert.throws(() => validatePosTable({ hr: [0, 1], tr: [0, 1], p: [[1, 0.5], [1, 1]] }), /p ≥ 1/);
});

test('ugrFromSum ve gösterim', () => {
  near(ugrFromSum(4 * 100 * 10 ** (20 / 8), 100), 20, 1e-9);
  assert.equal(ugrFromSum(0, 10), -Infinity);
  assert.throws(() => ugrFromSum(1, 0), /Lb/);
  assert.equal(fmtUgr(-Infinity), '<10');
  assert.equal(fmtUgr(9.4), '<10');
  assert.equal(fmtUgr(19.26), '19,3');
});

// ---------------------------------------------------------------- ışık yayan alan ve parıltı

test('izdüşüm alan: düz dikdörtgen A·cos γ; yan yüzler sin γ ile; yuvarlak π D²/4·cos γ + D·h·sin γ', () => {
  const flat = { shape: 'rect', L: 0.6, W: 0.3, D: 0, h: [0, 0, 0, 0] };
  near(projectedArea(flat, 0, 0), 0.18, 1e-12);
  near(projectedArea(flat, 37, 60), 0.09, 1e-12);
  near(projectedArea(flat, 0, 120), 0, 1e-12, 'göz armatürün üstünde: alt yüz görünmez');
  const box = { shape: 'rect', L: 0.6, W: 0.3, D: 0, h: [0.05, 0.04, 0.03, 0.02] };
  // C0 yönünde γ = 90°: yalnız C0 yüzü (W·h0)
  near(projectedArea(box, 0, 90), 0.3 * 0.05, 1e-12);
  near(projectedArea(box, 270, 90), 0.6 * 0.02, 1e-12);
  // C45, γ60: alt + C0 ve C90 yüzleri
  const exp = 0.18 * 0.5 + Math.sin(60 * D) * (0.3 * 0.05 * Math.cos(45 * D) + 0.6 * 0.04 * Math.sin(45 * D));
  near(projectedArea(box, 45, 60), exp, 1e-12);
  const rnd = { shape: 'round', L: 0.2, W: 0.2, D: 0.2, h: [0.04, 0.04, 0.04, 0.04] };
  near(projectedArea(rnd, 123, 30), (Math.PI * 0.04) / 4 * Math.cos(30 * D) + 0.2 * 0.04 * Math.sin(30 * D), 1e-12);
});

test('ışık yayan alan geometrisi: EULUMDAT satır 16–21 (yuvarlak: en 0), IES negatif boyut yuvarlak, tip kaydı önceliği', () => {
  const lines = lambertLdt().split('\r\n');
  lines[15] = '200'; lines[16] = '0'; lines[17] = '30'; lines[18] = '30'; lines[19] = '30'; lines[20] = '30';
  const txt = lines.join('\r\n');
  const ph = parsePhotometryEx(txt, 'r.ldt');
  const hs = ldtLuminousHeights(txt);
  assert.deepEqual(hs.map((v) => +v.toFixed(6)), [0.03, 0.03, 0.03, 0.03]);
  const g = luminousGeometry({ ph, emitL: 0.2, emitW: 0.2, emitH: hs });
  assert.equal(g.shape, 'round'); near(g.D, 0.2, 1e-12); near(g.h[0], 0.03, 1e-12);
  const g2 = luminousGeometry({ ph, emitL: 0.2, emitW: 0.1, round: false });
  assert.equal(g2.shape, 'rect'); assert.deepEqual(g2.h, [0, 0, 0, 0]);
  assert.deepEqual(ldtLuminousHeights('kısa'), [0, 0, 0, 0]);
});

test('parıltı: Lambert panelde L = I0/A her γ < 90° için sabit (cd/m²)', () => {
  const T = panel(3600);
  const P = prepareInstance({ x: 0, y: 0, z: 0 }, T);
  const L0 = ((1000 / Math.PI) * 3.6) / (0.58 * 0.58);
  for (const g of [0, 30, 65, 80]) near(luminanceOf(P, 17, g), L0, L0 * 2e-3, `γ=${g}`);
  assert.equal(luminanceOf(P, 0, 120), null, 'arkadan görünen alan yok');
});

// ---------------------------------------------------------------- UGR noktası

test('tek kaynak elle hesap: izotrop 1000 cd, 0,6 × 0,6 m düz alan, R = 4, H = 1,6 m, Lb = 40 cd/m²', () => {
  const S = prepareScene([{ x: 4, y: 0, z: 2.8, typeId: 'I' }], [{ id: 'I', ph: isoAbs(1000), emitL: 0.6, emitW: 0.6 }]);
  assert.equal(S.length, 1);
  const eye = { x: 0, y: 0, z: 1.2 };
  const r = ugrAt(S, eye, 0, { Lb: 40, detail: true });
  const gam = Math.atan2(4, 1.6);
  const A = 0.36 * Math.cos(gam), r2 = 16 + 1.6 * 1.6;
  const L = 1000 / A, w = A / r2;
  const sigma = Math.atan2(1.6, 4) / D;
  const p = Math.exp((35.2 - 1.22) * 1e-3 * sigma + 21e-5 * sigma * sigma);
  const exp = 8 * Math.log10((0.25 / 40) * ((L * L * w) / (p * p)));
  near(r.UGR, exp, 1e-9);
  assert.equal(r.n, 1);
  near(r.parts[0].omega, w, 1e-12);
  near(r.parts[0].p, p, 1e-12);
  // Lb iki katına çıkınca UGR 8·log10(2) azalır; MF yarıya inince (L ve Lb aynı oranda) UGR farkı 8·log10(0,5)
  near(ugrAt(S, eye, 0, { Lb: 80 }).UGR, exp - 8 * Math.log10(2), 1e-9);
});

test('UGR noktası: arkadaki, göz düzleminin altındaki ve görüş alanı dışındaki armatürler alınmaz', () => {
  const T = [{ id: 'I', ph: isoAbs(1000), emitL: 0.6, emitW: 0.6 }];
  const S = prepareScene([
    { x: -3, y: 0, z: 2.8, typeId: 'I' }, // arkada
    { x: 3, y: 0, z: 1.0, typeId: 'I' }, // göz altında
    { x: 0.5, y: 0, z: 2.8, typeId: 'I' }, // H/R = 3,2 > 1,9
    { x: 1, y: 3.5, z: 2.8, typeId: 'I' }, // T/R = 3,5 > 3
    { x: 4, y: 1, z: 2.8, typeId: 'I' }, // geçerli
  ], T);
  const r = ugrAt(S, { x: 0, y: 0, z: 1.2 }, 0, { Lb: 30, detail: true });
  assert.equal(r.n, 1);
  assert.deepEqual(r.parts.map((p) => p.why ?? 'ok'), ['arkada', 'göz düzleminde/altında', 'görüş alanı dışında', 'görüş alanı dışında', 'ok']);
  const r2 = ugrAt(S, { x: 0, y: 0, z: 1.2 }, 0, { Lb: 30, fov: false });
  assert.equal(r2.n, 3);
  // ışık yayan alanı bilinmeyen tip uyarıyla atlanır
  const S0 = prepareScene([{ x: 4, y: 0, z: 2.8, typeId: 'I' }], [{ id: 'I', ph: isoAbs(1000) }]);
  const r0 = ugrAt(S0, { x: 0, y: 0, z: 1.2 }, 0, { Lb: 30 });
  assert.equal(r0.n, 0); assert.equal(r0.UGR, -Infinity); assert.match(r0.warnings[0], /ışık yayan alanı/);
});

test('bakış taraması: 0–360°/15° → 24 yön; en büyük UGR armatüre bakan yön', () => {
  const S = prepareScene([{ x: 0, y: 4, z: 2.8, typeId: 'I' }], [{ id: 'I', ph: isoAbs(1000), emitL: 0.6, emitW: 0.6 }]);
  const sw = ugrSweep(S, { x: 0, y: 0, z: 1.2 }, { Lb: 30, step: 15 });
  assert.equal(sw.rows.length, 24);
  // kapalı biçimli Guth bağıntısı görüş çizgisi yakınında çok hafif yanal düşüş gösterir: en büyük değer 90° ± 15° içinde
  assert.ok(Math.abs(sw.max.az - 90) <= 15, `en büyük yön ${sw.max.az}`);
  near(sw.rows.find((r) => r.az === 90).UGR, sw.max.UGR, 0.2);
  assert.equal(sw.rows.find((r) => r.az === 270).UGR, -Infinity);
  const part = ugrSweep(S, { x: 0, y: 0, z: 1.2 }, { Lb: 30, from: 0, to: 90, step: 45 });
  assert.deepEqual(part.rows.map((r) => r.az), [0, 45, 90]);
  assert.throws(() => ugrSweep(S, { x: 0, y: 0, z: 1.2 }, { Lb: 30, step: 0 }), /adım/);
});

// ---------------------------------------------------------------- biçim çarpanı, karşılıklı yansıma, akı paylaşımı

test('paralel dikdörtgen biçim çarpanı: küpte 0,19982; uzaklık büyüdükçe 0; kutu satır toplamları 1 ve karşılıklılık', () => {
  near(ffParallelRect(1, 1, 1), 0.19982, 1e-5);
  assert.ok(ffParallelRect(1, 1, 100) < 1e-4);
  assert.ok(ffParallelRect(100, 100, 1) > 0.98);
  const { A, F } = boxFormFactors(4, 8, 2);
  for (const row of F) near(row.reduce((s, v) => s + v, 0), 1, 1e-12);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) near(A[i] * F[i][j], A[j] * F[j][i], 1e-9, `A${i}F${i}${j}`);
});

test('karşılıklı yansıma: eşit ρ ve alanla orantılı doğrudan akıda E_ind = ρ·E/(1−ρ) (kapalı kutu enerji dengesi)', () => {
  const X = 5, Y = 3, Hh = 2.5, rho = 0.5;
  const { A } = boxFormFactors(X, Y, Hh);
  const E = 300;
  const ir = interreflect({ X, Y, Hh, rho: { f: rho, w: rho, c: rho }, flux: A.map((a) => a * E) });
  for (const e of ir.Eind) near(e, (rho * E) / (1 - rho), 1e-6);
  // ρ = 0 → dolaylı bileşen yok
  const z = interreflect({ X, Y, Hh, rho: { f: 0, w: 0, c: 0 }, flux: [1000, 1000, 1000] });
  for (const e of z.Eind) near(e, 0, 1e-12);
  assert.throws(() => interreflect({ X, Y, Hh, rho: { f: 1, w: 0.5, c: 0.5 }, flux: [1, 1, 1] }), /ρ/);
});

test('akı paylaşımı: izotrop kaynakta yarı akı tavana; çok geniş odada aşağı akının tamamı zemine; toplam dağılımın akısı', () => {
  const S = prepareScene([{ x: 0, y: 0, z: 3, typeId: 'I' }], [{ id: 'I', ph: isoAbs(100) }]);
  const big = fluxSplit(S, { x0: -1e4, x1: 1e4, y0: -1e4, y1: 1e4, zF: 0 });
  near(big.total, 4 * Math.PI * 100, 4 * Math.PI * 100 * 1e-6);
  near(big.flux[2], 2 * Math.PI * 100, 1e-6);
  assert.ok(big.flux[1] / big.total < 0.01, 'ufka yakın kutular dışında duvar yok');
  const small = fluxSplit(S, { x0: -1, x1: 1, y0: -1, y1: 1, zF: 0 });
  assert.ok(small.flux[1] > small.flux[0], 'dar odada aşağı akının çoğu duvara');
  // çokgen iz: dikdörtgen halka ile aynı sonuç
  const ring = [-1, -1, 1, -1, 1, 1, -1, 1];
  const sr = fluxSplit(S, { x0: -1, x1: 1, y0: -1, y1: 1, zF: 0, ring });
  near(sr.flux[0], small.flux[0], 1e-9);
  assert.ok(pointInRing(ring, 0, 0) && !pointInRing(ring, 2, 0));
  // kutu ağırlıkları dağılımın toplam akısını verir
  const bins = fluxBins({ ph: isoAbs(1), k: 1 });
  near(bins.reduce((s, b) => s + b.w, 0), 4 * Math.PI, 1e-9);
});

test('yaklaşık Lb: ρ arttıkça artar; duvar dolaylı aydınlık düzeyi / π', () => {
  const T = panel(3600);
  const S = prepareScene([0, 1, 2].flatMap((i) => [0, 1].map((j) => ({ x: 1 + 2 * i, y: 1 + 2 * j, z: 2.8, typeId: 'A' }))), [T]);
  const room = { x0: 0, x1: 6, y0: 0, y1: 4, zF: 0, zC: 2.8 };
  const lo = backgroundLuminance(S, room, { c: 0.3, w: 0.3, f: 0.2 });
  const hi = backgroundLuminance(S, room, { c: 0.7, w: 0.5, f: 0.2 });
  assert.ok(hi.Lb > lo.Lb && lo.Lb > 0);
  near(hi.Lb, hi.ir.Eind[1] / Math.PI, 1e-12);
  assert.equal(hi.approx, true);
  near(hi.split.flux[2], 0, 1e-9, 'Lambert panelde yukarı akı yok');
});

// ---------------------------------------------------------------- tablo yöntemi (CIE 190)

test('UGR tablosu yapısı: 19 oda × 5 yansıtma × enine/boyuna; döner simetride enine = boyuna; ρ arttıkça UGR azalır', () => {
  const tab = ugrTable(panel(3600));
  assert.equal(tab.rooms.length, 19); assert.equal(UGR_ROOMS.length, 19); assert.equal(UGR_REFL.length, 5);
  assert.equal(tab.cross.length, 19); assert.ok(tab.cross.every((r) => r.length === 5));
  for (let i = 0; i < 19; i++) for (let k = 0; k < 5; k++) near(tab.cross[i][k], tab.end[i][k], 1e-9);
  for (const row of tab.cross) {
    assert.ok(row[0] < row[1], '70/50/20 < 70/30/20');
    assert.ok(row[2] < row[3], '50/50/20 < 50/30/20');
    assert.ok(row[3] < row[4], '50/30/20 < 30/30/20');
    assert.ok(row.every(Number.isFinite));
  }
  // büyük odalarda UGR büyür (2H × 2H < 4H × 8H < 8H × 8H)
  const v = (r) => ugrTableValue(tab, r, 0, 'cross');
  assert.ok(v([2, 2]) < v([4, 8]) && v([4, 8]) < v([8, 8]));
  // akı düzeltmesi: 3600 lm → 8·log10(3,6)
  near(tab.correction, 8 * Math.log10(3.6), 1e-9);
  near(ugrTableValue(tab, [4, 8], 0, 'cross', { corrected: true }), v([4, 8]) + tab.correction, 1e-12);
  assert.equal(ugrTableValue(tab, [5, 5]), null);
  assert.deepEqual(tab.warnings, []);
});

test('UGR tablosu: 1000 lm normalizasyonu dosya akısından bağımsız; H\'den bağımsız; alan 2 katına çıkınca −8·log10(2)', () => {
  const a = ugrTable(panel(3600)), b = ugrTable(panel(1500));
  for (let i = 0; i < 19; i++) for (let k = 0; k < 5; k++) near(a.cross[i][k], b.cross[i][k], 1e-9);
  const T = panel(3600);
  const h2 = ugrStandardRoom(T, 4, 8, 'cross', { H: 2 }), h5 = ugrStandardRoom(T, 4, 8, 'cross', { H: 5 });
  for (let k = 0; k < 5; k++) near(h2.vals[k].UGR, h5.vals[k].UGR, 1e-6);
  const big = ugrTable(panel(3600, { emitL: 0.58 * 2 }));
  for (let i = 0; i < 19; i++) near(big.cross[i][0], a.cross[i][0] - 8 * Math.log10(2), 1e-9);
});

test('nokta yöntemi standart odada tablo değerini verir (aynı Lb yaklaşımı, ±0,1)', () => {
  const T = panel(3600);
  const Hh = 2, X = 4 * Hh, Y = 8 * Hh, s = 0.25 * Hh;
  const k = 1000 / referenceFlux(T).base;
  const insts = [];
  for (let j = 0; j < Y / s; j++) for (let i = 0; i < X / s; i++) insts.push({ x: (i + 0.5) * s, y: (j + 0.5) * s, z: Hh, rotZ: Math.PI / 2, typeId: 'A' });
  const S = prepareScene(insts, [{ ...T, fluxScale: k }]);
  const bg = backgroundLuminance(S, { x0: 0, x1: X, y0: 0, y1: Y, zF: 0, zC: Hh }, { c: 0.7, w: 0.5, f: 0.2 });
  const r = ugrAt(S, { x: X / 2, y: 0, z: 0 }, 90, { Lb: bg.Lb });
  const tab = ugrTable(T);
  near(r.UGR, ugrTableValue(tab, [4, 8], 0, 'cross'), 0.1);
});

test('asimetrik dağılımda enine ve boyuna farklı; ışık yayan alan yoksa hata', () => {
  // C0–C180 düzleminde geniş, C90–C270'te dar (kurgusal)
  const planes = [0, 1, 2, 3, 4, 5, 6].map((c) => G19.map((g) => (g < 90 ? 300 * Math.cos(g * D) ** (1 + c) : 0)));
  const ph = parsePhotometryEx(ldtText({ Isym: 4, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes, flux: 4000 }), 'a.ldt');
  const tab = ugrTable({ id: 'B', ph, emitL: 1.2, emitW: 0.1 });
  assert.ok(tab.cross.some((r, i) => Math.abs(r[0] - tab.end[i][0]) > 0.2));
  assert.throws(() => ugrTable({ id: 'C', ph }), /ışık yayan alan/i);
});

test('CSV: başlık, ρ satırları ve 19 oda satırı; ondalık virgül', () => {
  const tab = ugrTable(panel(3600));
  const csv = ugrTableCsv(tab, { title: 'A — test' });
  const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
  assert.equal(lines[0], 'A — test');
  assert.ok(lines.some((l) => l.startsWith('ρ tavan;0,70;0,70;0,50;0,50;0,30')));
  assert.equal(lines.filter((l) => /^\d+H × \d+H;/.test(l)).length, 19);
  assert.match(csv, /8·log10/);
  const corr = ugrTableCsv(tab, { corrected: true });
  assert.match(corr, /düzeltilmiş/);
});

// ---------------------------------------------------------------- parıltı sınır tablosu

test('parıltı tablosu: γ ≥ 65° en büyük değer ve sınır denetimi', () => {
  const T = panel(3600);
  const L0 = ((1000 / Math.PI) * 3.6) / (0.58 * 0.58);
  const t = luminanceTable(T, { limit: 3000 });
  assert.equal(t.gamma.length, 9); assert.equal(t.C.length, 24);
  near(t.max, L0, L0 * 3e-3);
  assert.ok(t.over > 0);
  const ok = luminanceTable(T, { limit: 5000 });
  assert.equal(ok.over, 0);
  const csv = luminanceTableCsv(t, { title: 'A' });
  assert.match(csv, /γ \\ C;C0;C15/);
  assert.match(csv, /aşıyor/);
  assert.throws(() => luminanceTable({ id: 'X', ph: isoAbs(10) }), /ışık yayan alan/i);
});

// ---------------------------------------------------------------- ext-api kancası

test('registerUgrBackground: ilk dolu yanıt; hatalı kaynak yok sayılır; çıkış işlevi kaldırır', () => {
  const off1 = registerUgrBackground(() => { throw new Error('bozuk'); });
  const off2 = registerUgrBackground(() => null);
  const off3 = registerUgrBackground(({ eye }) => ({ Eind: 100 + eye.z, label: 'radyozite' }));
  const orig = console.warn; console.warn = () => {};
  try {
    const r = ugrBackground({ eye: { z: 1.2 } });
    near(r.Eind, 101.2, 1e-12); assert.equal(r.label, 'radyozite');
  } finally { console.warn = orig; }
  off1(); off2(); off3();
  assert.equal(ugrBackground({ eye: { z: 1 } }), null);
});
