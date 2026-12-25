// Rahatsız edici kamaşma (UGR) çekirdeği — DOM kullanmaz.
//
//   UGR = 8 · log10[ (0,25 / Lb) · Σ L² · ω / p² ]                       (CIE 117:1995, §3 — birleşik kamaşma oranı)
//     L  : armatürün gözlemci yönündeki ortalama parıltısı [cd/m²] = I(gözlemciye doğru) / A_p
//     A_p: ışık yayan yüzeyin gözlemci doğrultusundaki izdüşüm alanı [m²] (alt yüzey + yan yüzeyler)
//     ω  : armatürün gözlemciye gördüğü katı açı [sr] = A_p / r²
//     p  : Guth konum indeksi (görüş çizgisine göre konumun ağırlığı)
//     Lb : arka plan parıltısı [cd/m²] = E_ind / π (gözlemci gözündeki dolaylı aydınlık düzeyi)
//   Formülün geçerlilik aralığı 0,0003 sr < ω < 0,1 sr'dir (CIE 117 §3); aralık dışındaki kaynaklar hesaba katılır
//   ama uyarıyla bildirilir (küçük kaynak düzeltmesi — CIE 147 — uygulanmaz).
//
// Guth konum indeksi: CIE 117 Luckiesh–Guth (1949) çizelgesini kullanır. VoltCAD çizelgeyi kopyalamaz; aynı veriye
// uydurulmuş kapalı biçimli bağıntıyı kullanır (IES Lighting Handbook; Kim, Han ve Kim, Building and Environment 44 (2009)
// — evalglare/Radiance da aynı bağıntıyı kullanır):
//   p = exp[(35,2 − 0,31889·τ − 1,22·e^(−2τ/9))·10⁻³·σ + (21 + 0,26667·τ − 0,002963·τ²)·10⁻⁵·σ²]
//   σ: görüş çizgisi ile kaynağa doğrultu arası açı [°], τ: kaynağı ve görüş çizgisini içeren düzlemin düşeyle açısı [°].
//   Görüş koordinatları: R görüş çizgisi boyunca ileri uzaklık, T yanal uzaklık, H göz düzleminin üstündeki yükseklik;
//   σ = atan(√(T²+H²)/R), τ = atan(T/H). Kullanıcı kendi çizelgesini (H/R × T/R) verirse çift doğrusal enterpolasyon yapılır.
//   Görüş alanı (CIE 117 çizelge aralığı): H/R ≤ 1,9 ve T/R ≤ 3; göz düzleminin altındaki ve arkadaki kaynaklar alınmaz.
//
// Lb (radyozite gelene kadar, "yaklaşık" etiketli): oda, eşdeğer dikdörtgen kutu (zemin, duvarlar, tavan) kabul edilir.
//   1) Doğrudan akı paylaşımı (kullanım/yararlanma oranı): her armatürün dağılımı açı kutularına bölünür; yukarı akı tavana,
//      aşağı akı zemin düzlemine çarpıyorsa zemine (oda izi içinde), değilse duvarlara yazılır → E_dir,i = Φ_i / A_i.
//   2) Üç yüzeyli karşılıklı yansıma: E_ind,i = Σ_j F_ij · ρ_j · (E_dir,j + E_ind,j)   (F_ij: biçim çarpanı, Σ_j F_ij = 1;
//      paralel dikdörtgenler arası biçim çarpanı analitik bağıntıyla — Howell katalogu C-11; karşılıklılık A_i·F_ij = A_j·F_ji).
//   3) Lb = E_ind,duvar / π  (CIE 117 / CIE 190 tablo yönteminin duvar dolaylı aydınlık düzeyi kabulü; nokta yönteminde
//      radyozite ya da kullanıcı E_ind / Lb değeri verirse o kullanılır).
//
// Tablo yöntemi (CIE 117 §4, CIE 190:2010): standart odalar X × Y (H biriminde; X görüş çizgisine dik, Y boyunca),
// armatürler gözlemci göz düzleminin H üstünde, S = 0,25·H aralıklı düzenli ızgarada; gözlemci arka duvarın ortasında,
// yatay bakar. Değerler 1000 lm'ye (göreli fotometride lamba akısı, mutlak fotometride armatür akısı) normalize edilir;
// başka akıda UGR = UGR_tablo + 8·log10(Φ/1000). Σ L²ω/p² ve Lb aynı ölçekle H'den bağımsızdır (H sadeleşir).
// Standart metni ve çizelgeleri kopyalanmamıştır; bağıntılar ilk ilkelerden yeniden türetilmiştir (docs/features/ugr.md).
import { intensityC, localAngles, prepareInstance, bracket, lampSetFlux, lampSetScale } from './illum.js';
import { luminousFlux } from '../photometry.js';
import { iesRound } from './phfile.js';
import { decimalSep, getOutLang, t, tOut } from '../i18n.js';
import { csvRow, csvCell } from '../csvout.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;

export const OMEGA_MIN = 3e-4;
export const OMEGA_MAX = 0.1;
/** Guth çizelgesinin (CIE 117) kapsadığı görüş alanı */
export const GUTH_FOV = { HR: 1.9, TR: 3 };

// ------------------------------------------------------------------ Guth konum indeksi

/** σ, τ [°] → p (kapalı biçimli Guth bağıntısı; τ 0…90°) */
export function guthIndexAngles(sigma, tau) {
  const t = Math.max(0, Math.min(90, tau)), s = Math.max(0, sigma);
  return Math.exp((35.2 - 0.31889 * t - 1.22 * Math.exp((-2 * t) / 9)) * 1e-3 * s + (21 + 0.26667 * t - 0.002963 * t * t) * 1e-5 * s * s);
}
/** Görüş koordinatları (T, H, R) → {sigma, tau} [°] */
export function guthAngles(T, H, R) {
  const off = Math.hypot(T, H);
  return { sigma: Math.atan2(off, R) * R2D, tau: off > 1e-12 ? Math.atan2(Math.abs(T), Math.abs(H)) * R2D : 0 };
}
/** T/R ve H/R oranlarından p (kapalı biçim) */
export function guthIndex(TR, HR) {
  const { sigma, tau } = guthAngles(Math.abs(TR), Math.max(0, HR), 1);
  return guthIndexAngles(sigma, tau);
}
/**
 * Kullanıcı çizelgesi: {hr: number[] (artan), tr: number[] (artan), p: number[hr.length][tr.length]}.
 * Doğrulanır; geçersizse Error.
 */
export function validatePosTable(tb) {
  if (!tb || !Array.isArray(tb.hr) || !Array.isArray(tb.tr) || !Array.isArray(tb.p)) throw new Error(t('Konum indeksi çizelgesi: hr, tr ve p dizileri gerekli'));
  if (tb.hr.length < 2 || tb.tr.length < 2) throw new Error(t('Konum indeksi çizelgesi en az 2 × 2 olmalı'));
  for (const a of [tb.hr, tb.tr]) for (let i = 1; i < a.length; i++) if (!(a[i] > a[i - 1])) throw new Error(t('Konum indeksi çizelgesi: H/R ve T/R artan olmalı'));
  if (tb.p.length !== tb.hr.length || tb.p.some((r) => !Array.isArray(r) || r.length !== tb.tr.length || r.some((v) => !(v >= 1 - 1e-9)))) throw new Error(t('Konum indeksi çizelgesi: p boyutu hr × tr olmalı ve p ≥ 1'));
  return tb;
}
/** Çizelgeden çift doğrusal enterpolasyon; çizelge dışı → null */
export function posFromTable(tb, TR, HR) {
  const { hr, tr, p } = tb;
  if (HR < hr[0] - 1e-9 || HR > hr[hr.length - 1] + 1e-9 || TR < tr[0] - 1e-9 || TR > tr[tr.length - 1] + 1e-9) return null;
  const [i, u] = bracket(hr, HR), [j, v] = bracket(tr, TR);
  const i1 = Math.min(i + 1, hr.length - 1), j1 = Math.min(j + 1, tr.length - 1);
  const a = p[i][j] + (p[i][j1] - p[i][j]) * v, b = p[i1][j] + (p[i1][j1] - p[i1][j]) * v;
  return a + (b - a) * u;
}
/** p (kullanıcı çizelgesi varsa o, yoksa kapalı biçim) */
export function positionIndex(T, H, R, { table = null } = {}) {
  if (!(R > 0)) return null;
  const TR = Math.abs(T) / R, HR = H / R;
  if (table) return posFromTable(table, TR, HR);
  return guthIndex(TR, HR);
}

/** UGR toplamdan; toplam ≤ 0 → −Infinity (kamaştıran kaynak yok) */
export function ugrFromSum(sum, Lb) {
  if (!(Lb > 0)) throw new Error(t('Arka plan parıltısı Lb > 0 olmalı'));
  return sum > 0 ? 8 * Math.log10((0.25 / Lb) * sum) : -Infinity;
}
/** Gösterim: UGR < 10 ise "<10" (CIE 117 ölçeği 10…30), yuvarlama 0,1 */
export function fmtUgr(u, d = 1) {
  if (!Number.isFinite(u)) return '<10';
  if (u < 10) return '<10';
  return u.toFixed(d).replace('.', decimalSep());
}

// ------------------------------------------------------------------ ışık yayan yüzey ve parıltı

/** EULUMDAT satır 18–21: ışık yayan alanın C0, C90, C180, C270 yüzü yüksekliği [mm] → [m] (yoksa 0) */
export function ldtLuminousHeights(text) {
  const lines = String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  return [17, 18, 19, 20].map((k) => {
    const v = parseFloat(String(lines[k] ?? '').trim().replace(',', '.'));
    return Number.isFinite(v) && v > 0 ? v / 1000 : 0;
  });
}

/**
 * Işık yayan yüzey geometrisi [m]: {shape: 'rect'|'round', L (yerel X / C0), W (yerel Y / C90), D (yuvarlakta çap),
 * h: [C0, C90, C180, C270 yüzü yüksekliği]}.
 * Kaynak sırası: tip kaydı (emitL, emitW, emitH, round) → dosya (EULUMDAT satır 16–21; IES genişlik/boy/yükseklik, negatif = yuvarlak).
 */
export function luminousGeometry(type, prep = null) {
  const ph = type?.ph || prep?.ph;
  const i = ph?.info || {};
  const L = prep ? prep.emitL : type?.emitL > 0 ? +type.emitL : 0;
  const W = prep ? prep.emitW : type?.emitW > 0 ? +type.emitW : 0;
  let round = typeof type?.round === 'boolean' ? type.round : false;
  if (typeof type?.round !== 'boolean') {
    if (ph?.format === 'EULUMDAT') round = i.emitL > 0 && !(i.emitW > 0);
    else if (ph?.format === 'IES' && i.dims) round = iesRound(i.dims);
  }
  let h = [0, 0, 0, 0];
  if (Array.isArray(type?.emitH) && type.emitH.length === 4) h = type.emitH.map((v) => (Number.isFinite(+v) && +v > 0 ? +v : 0));
  else if (ph?.format === 'IES' && i.dims) { const k = i.utype === 1 ? 0.3048 : 1; const hh = Math.abs(i.dims.height || 0) * k; h = [hh, hh, hh, hh]; }
  const D = round ? Math.max(L, W) : 0;
  return { shape: round ? 'round' : 'rect', L, W, D, h };
}

/**
 * Gözlemci doğrultusunda (armatür yerel fotometrik çerçevesinde C, γ [°]) izdüşüm ışık yayan alan [m²].
 * Dikdörtgen: A_p = L·W·max(0, cos γ) + sin γ·(W·h0·max(0, cos C) + L·h90·max(0, sin C) + W·h180·max(0, −cos C) + L·h270·max(0, −sin C)).
 * Yuvarlak (çap D): A_p = π·D²/4·max(0, cos γ) + D·h̄·sin γ.
 */
export function projectedArea(geom, C, gamma) {
  const cg = Math.cos(gamma * D2R), sg = Math.sin(gamma * D2R);
  const [h0, h90, h180, h270] = geom.h;
  if (geom.shape === 'round') {
    const D = geom.D;
    const hm = (h0 + h90 + h180 + h270) / 4;
    return (Math.PI * D * D) / 4 * Math.max(0, cg) + D * hm * Math.max(0, sg);
  }
  const cc = Math.cos(C * D2R), sc = Math.sin(C * D2R);
  const { L, W } = geom;
  return L * W * Math.max(0, cg) + Math.max(0, sg) * (W * h0 * Math.max(0, cc) + L * h90 * Math.max(0, sc) + W * h180 * Math.max(0, -cc) + L * h270 * Math.max(0, -sc));
}

/** Hazırlanmış armatürün (prepareInstance) C, γ yönündeki ortalama parıltısı [cd/m²]; alan 0 ise null */
export function luminanceOf(prep, C, gamma, geom = null) {
  const g = geom || luminousGeometry(prep.type, prep);
  const A = projectedArea(g, C, gamma);
  if (!(A > 1e-12)) return null;
  return (intensityC(prep.ph, C, gamma) * prep.k) / A;
}

// ------------------------------------------------------------------ UGR noktası

/**
 * Gözlemci noktasında tek bakış yönü için UGR.
 * @param {object[]} scene prepareScene çıktısı (önerilen MF = 1: UGR yeni durum değerleriyle verilir)
 * @param {{x:number, y:number, z:number}} eye göz konumu [m]
 * @param {number} azDeg bakış yönü (planda, +X'ten saat yönü tersine) [°]; görüş çizgisi yatay
 * @param {{Lb:number, fov?:boolean, table?:object, detail?:boolean}} o
 * @returns {{UGR:number, sum:number, Lb:number, n:number, parts?:object[], warnings:string[]}}
 */
export function ugrAt(scene, eye, azDeg, { Lb, fov = true, table = null, detail = false } = {}) {
  if (!(Lb > 0)) throw new Error(t('Arka plan parıltısı Lb > 0 olmalı'));
  const a = azDeg * D2R, sx = Math.cos(a), sy = Math.sin(a);
  let sum = 0, n = 0, small = 0, large = 0, noArea = 0;
  const parts = detail ? [] : null;
  const ex = eye.x, ey = eye.y, ez = eye.z;
  for (let i = 0; i < scene.length; i++) {
    const P = scene[i];
    const vx = P.x - ex, vy = P.y - ey, vz = P.z - ez;
    const R = vx * sx + vy * sy, T = Math.abs(-vx * sy + vy * sx), H = vz;
    let why = null;
    if (!(R > 1e-9)) why = t('arkada');
    else if (!(H > 1e-9)) why = t('göz düzleminde/altında');
    else if (fov && (H / R > GUTH_FOV.HR + 1e-9 || T / R > GUTH_FOV.TR + 1e-9)) why = t('görüş alanı dışında');
    let p = null;
    if (!why) { p = positionIndex(T, H, R, { table }); if (!(p >= 1 - 1e-9)) why = t('konum indeksi çizelge dışında'); }
    if (why) { if (parts) parts.push({ i, R, T, H, why }); continue; }
    // armatürden göze doğrultu
    const { C, gamma } = localAngles(P, -vx, -vy, -vz);
    const geom = P._geom || (P._geom = luminousGeometry(P.type, P));
    const A = projectedArea(geom, C, gamma);
    if (!(A > 1e-12)) { noArea++; if (parts) parts.push({ i, R, T, H, why: t('ışık yayan alan yok') }); continue; }
    const I = intensityC(P.ph, C, gamma) * P.k;
    const r2 = vx * vx + vy * vy + vz * vz;
    const L = I / A, omega = A / r2;
    const term = (L * L * omega) / (p * p);
    if (omega < OMEGA_MIN) small++; else if (omega > OMEGA_MAX) large++;
    sum += term; n++;
    if (parts) parts.push({ i, R, T, H, p, C, gamma, I, A, L, omega, term });
  }
  const warnings = [];
  if (noArea) warnings.push(t('{noArea} armatürün ışık yayan alanı bilinmiyor — hesaba katılmadı (tipte ışık yayan alan boyutlarını girin)', { noArea }));
  if (small) warnings.push(t('{small} kaynağın katı açısı ω < 0,0003 sr (küçük kaynak; CIE 117 formül geçerlilik sınırı dışında)', { small }));
  if (large) warnings.push(t('{large} kaynağın katı açısı ω > 0,1 sr (büyük kaynak; CIE 117 formül geçerlilik sınırı dışında)', { large }));
  const out = { UGR: ugrFromSum(sum, Lb), sum, Lb, n, warnings, nOmega: (small ? 1 : 0) + (large ? 1 : 0) };
  if (parts) out.parts = parts;
  return out;
}

/** Bakış taramasında en çok yön sayısı (aşılırsa tarama kesilmez, hata verilir) */
export const UGR_SWEEP_MAX = 720;

/**
 * Bakış yönü taraması: from…to (to hariç, 360 tam tur) adım step [°]. En büyük UGR ve yönü döner.
 * to ≤ from ise aralık 0°'dan sarılır (to += 360; örn. 270 → 90 kuzey üzerinden 270…450).
 * Yön sayısı UGR_SWEEP_MAX'ı aşarsa hata verilir (kısmi tarama en büyük değeri kaçırabilir).
 * @returns {{rows: {az:number, UGR:number, n:number}[], max: {az:number, UGR:number}, warnings: string[]}}
 */
export function ugrSweep(scene, eye, { from = 0, to = 360, step = 15, Lb, fov = true, table = null } = {}) {
  if (!(step > 0)) throw new Error(t('Bakış açısı adımı > 0 olmalı'));
  if (!Number.isFinite(from) || !Number.isFinite(to)) throw new Error(t('Bakış açısı başlangıç / bitiş sayı olmalı'));
  if (to <= from) to += 360;
  if (!(to > from)) throw new Error(t('Bakış açısı aralığı boş'));
  const full = Math.abs(to - from - 360) < 1e-9;
  const span = (to - from) / step;
  const count = full ? Math.ceil(span - 1e-9) : Math.floor(span + 1e-9) + 1;
  if (count > UGR_SWEEP_MAX) throw new Error(t('Bakış taraması {count} yön gerektiriyor (en çok {UGR_SWEEP_MAX}) — adımı büyütün ya da aralığı daraltın', { count, UGR_SWEEP_MAX }));
  const rows = [], warn = new Set();
  for (let k = 0; k < count; k++) {
    const az = from + k * step;
    const r = ugrAt(scene, eye, az, { Lb, fov, table });
    rows.push({ az: ((az % 360) + 360) % 360, UGR: r.UGR, n: r.n });
    for (const w of r.warnings) warn.add(w);
  }
  let max = rows[0];
  for (const r of rows) if (r.UGR > max.UGR) max = r;
  return { rows, max: { az: max.az, UGR: max.UGR }, warnings: [...warn] };
}

// ------------------------------------------------------------------ Lb: oda kutusu, akı paylaşımı, karşılıklı yansıma

/** Eşit iki paralel dikdörtgen (a × b, aralarında c) arası biçim çarpanı (Howell C-11) */
export function ffParallelRect(a, b, c) {
  if (!(a > 0 && b > 0)) return 0;
  if (!(c > 0)) return 1;
  const X = a / c, Y = b / c;
  const X2 = X * X, Y2 = Y * Y;
  const s1 = Math.sqrt(1 + Y2), s2 = Math.sqrt(1 + X2);
  const v = 0.5 * Math.log(((1 + X2) * (1 + Y2)) / (1 + X2 + Y2)) + X * s1 * Math.atan(X / s1) + Y * s2 * Math.atan(Y / s2) - X * Math.atan(X) - Y * Math.atan(Y);
  return (2 / (Math.PI * X * Y)) * v;
}

/**
 * Kutu oda (X × Y taban, yükseklik Hh) üç yüzey (0 zemin, 1 duvarlar, 2 tavan) biçim çarpanları ve alanları.
 * @returns {{A:number[], F:number[][]}}
 */
export function boxFormFactors(X, Y, Hh) {
  if (!(X > 0 && Y > 0 && Hh > 0)) throw new Error(t('Oda boyutları (X, Y, yükseklik) > 0 olmalı'));
  const Af = X * Y, Aw = 2 * (X + Y) * Hh;
  const Ffc = ffParallelRect(X, Y, Hh);
  const Ffw = 1 - Ffc;
  const Fwf = (Af * Ffw) / Aw;
  const Fww = Math.max(0, 1 - 2 * Fwf);
  return { A: [Af, Aw, Af], F: [[0, Ffw, Ffc], [Fwf, Fww, Fwf], [Ffc, Ffw, 0]] };
}

/** 3 × 3 doğrusal sistem (kısmi pivotlu Gauss) */
function solve3(A, b) {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-15) throw new Error(t('Karşılıklı yansıma sistemi çözülemedi'));
    for (let r = 0; r < 3; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[3] / r[i]);
}

/**
 * Üç yüzeyli karşılıklı yansıma: E_ind = F·ρ·(E_dir + E_ind).
 * @param {{X:number, Y:number, Hh:number, rho:{f:number, w:number, c:number}, flux:number[]}} o flux: [zemin, duvar, tavan] doğrudan akı [lm]
 * @returns {{A:number[], F:number[][], Edir:number[], Eind:number[], M:number[], L:number[]}}
 */
export function interreflect({ X, Y, Hh, rho, flux }) {
  const { A, F } = boxFormFactors(X, Y, Hh);
  const r = [rho.f, rho.w, rho.c].map((v) => {
    if (!(v >= 0 && v < 1)) throw new Error(t('Yansıtma katsayıları 0 ≤ ρ < 1 olmalı'));
    return v;
  });
  const Edir = flux.map((f, i) => (f > 0 ? f : 0) / A[i]);
  const K = F.map((row) => row.map((f, j) => f * r[j]));
  const Mat = K.map((row, i) => row.map((v, j) => (i === j ? 1 : 0) - v));
  const rhs = K.map((row) => row.reduce((s, v, j) => s + v * Edir[j], 0));
  const Eind = solve3(Mat, rhs);
  const M = Eind.map((e, i) => r[i] * (Edir[i] + e));
  return { A, F, Edir, Eind, M, L: M.map((m) => m / Math.PI) };
}

/** Işık dağılımını akı kutularına böler (yerel fotometrik yön, akı ağırlığı I·dΩ; k dahil) */
export function fluxBins(prep, { dC = 5, dG = 5 } = {}) {
  const nC = Math.round(360 / dC), nG = Math.round(180 / dG);
  const out = [];
  const dCr = (2 * Math.PI) / nC;
  for (let j = 0; j < nG; j++) {
    const g0 = (j * 180) / nG, g1 = ((j + 1) * 180) / nG, gm = (g0 + g1) / 2;
    const zone = (Math.cos(g0 * D2R) - Math.cos(g1 * D2R)) * dCr;
    const sg = Math.sin(gm * D2R), cg = Math.cos(gm * D2R);
    for (let i = 0; i < nC; i++) {
      const C = (i + 0.5) * (360 / nC);
      const w = intensityC(prep.ph, C, gm) * prep.k * zone;
      if (w > 0) out.push({ lx: sg * Math.cos(C * D2R), ly: sg * Math.sin(C * D2R), lz: -cg, w });
    }
  }
  return out;
}

/** Nokta çokgen içinde mi (çift-tek kuralı; ring düz [x0, y0, x1, y1, …]) */
export function pointInRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Doğrudan akı paylaşımı: yukarı akı → tavan, zemin düzlemine (zF) oda izi içinde çarpan aşağı akı → zemin, kalan → duvarlar.
 * @param {object[]} scene prepareScene çıktısı (isteğe bağlı her öğede w: ağırlık — temsilî armatür)
 * @param {{x0:number, x1:number, y0:number, y1:number, zF?:number, ring?:number[]}} room
 * @returns {{flux:number[], total:number}} flux: [zemin, duvar, tavan] [lm]
 */
export function fluxSplit(scene, room, { dC = 5, dG = 5 } = {}) {
  const zF = room.zF ?? 0;
  const inside = room.ring ? (x, y) => pointInRing(room.ring, x, y) : (x, y) => x >= room.x0 && x <= room.x1 && y >= room.y0 && y <= room.y1;
  const flux = [0, 0, 0];
  const cache = new Map();
  for (const P of scene) {
    let bins = cache.get(P.ph);
    if (!bins) { bins = fluxBins({ ph: P.ph, k: 1 }, { dC, dG }); cache.set(P.ph, bins); }
    const R = P.R, s = P.s < 0 ? -1 : 1, k = P.k * (P.w ?? 1);
    const h = P.z - zF;
    for (const b of bins) {
      const fy = s * b.ly;
      const wx = R[0] * b.lx + R[1] * fy + R[2] * b.lz;
      const wy = R[3] * b.lx + R[4] * fy + R[5] * b.lz;
      const wz = R[6] * b.lx + R[7] * fy + R[8] * b.lz;
      const w = b.w * k;
      if (wz >= -1e-12) { flux[2] += w; continue; }
      const t = h > 0 ? h / -wz : 0;
      if (inside(P.x + t * wx, P.y + t * wy)) flux[0] += w; else flux[1] += w;
    }
  }
  return { flux, total: flux[0] + flux[1] + flux[2] };
}

/**
 * Yaklaşık arka plan parıltısı (radyozite yokken): kutu oda + doğrudan akı paylaşımı + üç yüzeyli karşılıklı yansıma.
 * Lb = E_ind,duvar / π.
 * @param {{x0, x1, y0, y1, zF?, zC, ring?}} room metre; zC tavan düzlemi
 * @param {{f:number, w:number, c:number}} rho
 */
export function backgroundLuminance(scene, room, rho, o = {}) {
  const X = room.x1 - room.x0, Y = room.y1 - room.y0, Hh = room.zC - (room.zF ?? 0);
  const split = fluxSplit(scene, room, o);
  const ir = interreflect({ X, Y, Hh, rho, flux: split.flux });
  return { Lb: ir.Eind[1] / Math.PI, Eind: ir.Eind[1], split, ir, approx: true };
}

// ------------------------------------------------------------------ tablo yöntemi (CIE 117 / CIE 190)

/** Standart odalar [X, Y] (H biriminde; X görüş çizgisine dik, Y boyunca) — 19 satır */
export const UGR_ROOMS = [[2, 2], [2, 3], [2, 4], [2, 6], [2, 8], [2, 12], [4, 2], [4, 3], [4, 4], [4, 6], [4, 8], [4, 12], [8, 4], [8, 6], [8, 8], [8, 12], [12, 4], [12, 6], [12, 8]];
/** Yansıtma birleşimleri [tavan, duvar, zemin] — 5 sütun (enine ve boyuna için ayrı ayrı) */
export const UGR_REFL = [[0.7, 0.5, 0.2], [0.7, 0.3, 0.2], [0.5, 0.5, 0.2], [0.5, 0.3, 0.2], [0.3, 0.3, 0.2]];

/** Tipin tablo normalizasyon akısı [lm] ve gerçek akısı: göreli → lamba akısı, mutlak → armatür akısı (dağılımdan) */
export function referenceFlux(type) {
  const ph = type.ph;
  if (ph.absolute) {
    const f = luminousFlux(ph);
    return { base: f, actual: f * (type.fluxScale ?? 1), kind: 'armatür' };
  }
  const base = ph.phiLamp > 0 ? ph.phiLamp : luminousFlux(ph);
  const set = lampSetFlux(ph, type.lampSet ?? 0).flux;
  const actual = (set > 0 ? set : base * lampSetScale(ph, type.lampSet ?? 0)) * (type.fluxScale ?? 1);
  return { base, actual, kind: 'lamba' };
}

/**
 * Tablo yöntemi için armatür ekseni: ışık yayan alanın uzun kenarı (emitDims: L yerel X / C0–C180, W yerel Y / C90–C270; EULUMDAT'ta boy C90, IES'te boy C0 doğrultusunda).
 * L > W → eksen C0–C180; aksi halde (W ≥ L, kare / yuvarlak dahil) C90–C270 kabul edilir.
 * @returns {'C0'|'C90'}
 */
export function tableAxis(type) {
  const g = luminousGeometry(type);
  return g.shape !== 'round' && g.L > g.W ? 'C0' : 'C90';
}

/**
 * Tablo odası dönüşü: görüş çizgisi dünya +Y. Enine (crosswise): armatür ekseni görüş çizgisine dik (dünya X);
 * boyuna (endwise): armatür ekseni görüş çizgisine paralel (dünya Y).
 */
export function tableRotZ(type, view = 'cross') {
  const axisX = tableAxis(type) === 'C0';
  const cross = view !== 'end';
  return axisX === cross ? 0 : Math.PI / 2;
}

/**
 * Tek standart oda için UGR değerleri (5 yansıtma birleşimi).
 * @param {object} type armatür tipi (ph, emitL, emitW, emitH?, round?)
 * @param {number} X @param {number} Y H biriminde @param {'cross'|'end'} view
 */
export function ugrStandardRoom(type, X, Y, view = 'cross', { S = 0.25, norm = 1000, fov = true, table = null, refl = UGR_REFL, H = 2, scale = null } = {}) {
  const ref = referenceFlux(type);
  const k = scale ?? (norm > 0 ? norm / ref.base : 1);
  const rotZ = tableRotZ(type, view);
  const T0 = { ...type, fluxScale: k, lampSet: 0, c0: 0 };
  const Xm = X * H, Ym = Y * H, s = S * H;
  const nx = Math.max(1, Math.round(Xm / s)), ny = Math.max(1, Math.round(Ym / s));
  const sx = Xm / nx, sy = Ym / ny;
  const base = prepareInstance({ x: 0, y: 0, z: H, rotZ }, T0, { MF: 1 });
  const scene = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) scene.push({ ...base, x: (i + 0.5) * sx, y: (j + 0.5) * sy });
  const eye = { x: Xm / 2, y: 0, z: 0 };
  const g = ugrAt(scene, eye, 90, { Lb: 1, fov, table });
  // akı paylaşımı: temsilî armatürler (eksen başına ≤ 16, ağırlıklı)
  const rep = [];
  const pick = (n) => { const m = Math.min(n, 16), out = []; for (let q = 0; q < m; q++) out.push(Math.min(n - 1, Math.floor(((q + 0.5) * n) / m))); return { idx: out, w: n / m }; };
  const px = pick(nx), py = pick(ny);
  for (const j of py.idx) for (const i of px.idx) rep.push({ ...base, x: (i + 0.5) * sx, y: (j + 0.5) * sy, w: px.w * py.w });
  const split = fluxSplit(rep, { x0: 0, x1: Xm, y0: 0, y1: Ym, zF: 0 });
  const vals = refl.map(([c, w, f]) => {
    const ir = interreflect({ X: Xm, Y: Ym, Hh: H, rho: { f, w, c }, flux: split.flux });
    const Lb = ir.Eind[1] / Math.PI;
    return { UGR: Lb > 0 ? ugrFromSum(g.sum, Lb) : NaN, Lb, Eind: ir.Eind[1] };
  });
  return { vals, sum: g.sum, n: g.n, nLum: nx * ny, split, warnings: g.warnings.slice(0, g.warnings.length - g.nOmega), omegaWarnings: g.warnings.slice(g.warnings.length - g.nOmega) };
}

/**
 * CIE 190 tablosu: 19 oda × (5 yansıtma × enine / boyuna).
 * @returns {{rooms, refl, cross: number[][], end: number[][], flux, k, correction, warnings, S, norm}}
 */
export function ugrTable(type, { S = 0.25, norm = 1000, fov = true, table = null } = {}) {
  if (!type?.ph) throw new Error(t('Armatür tipi için fotometri yok'));
  const geom = luminousGeometry(type);
  if (!(geom.L > 0 || geom.W > 0 || geom.D > 0)) throw new Error(t('Işık yayan alan boyutları bilinmiyor — tipte ışık yayan alanı (C0 × C90, m) girin'));
  const ref = referenceFlux(type);
  if (!(ref.base > 0)) throw new Error(t('Tablo normalizasyonu için akı bulunamadı'));
  const cross = [], end = [], warn = new Set();
  for (const [X, Y] of UGR_ROOMS) {
    const a = ugrStandardRoom(type, X, Y, 'cross', { S, norm, fov, table });
    const b = ugrStandardRoom(type, X, Y, 'end', { S, norm, fov, table });
    cross.push(a.vals.map((v) => v.UGR)); end.push(b.vals.map((v) => v.UGR));
    // ω geçerlilik uyarıları (omegaWarnings) tabloda anlamsızdır (tablo H'den bağımsızdır; ω mutlak H'ye bağlıdır)
    for (const w of [...a.warnings, ...b.warnings]) warn.add(w);
  }
  const flux = norm > 0 ? norm : ref.base;
  const correction = norm > 0 && ref.actual > 0 ? 8 * Math.log10(ref.actual / norm) : 0;
  return { rooms: UGR_ROOMS, refl: UGR_REFL, axis: tableAxis(type), cross, end, flux, base: ref.base, actual: ref.actual, fluxKind: ref.kind, correction, S, norm, warnings: [...warn] };
}

/** Tablodan oda / yansıtma için değer: room [X, Y], reflIdx 0…4, view 'cross' | 'end'; düzeltme dahil isteğe bağlı */
export function ugrTableValue(tab, room, reflIdx = 0, view = 'cross', { corrected = false } = {}) {
  const i = tab.rooms.findIndex((r) => r[0] === room[0] && r[1] === room[1]);
  if (i < 0) return null;
  const v = (view === 'end' ? tab.end : tab.cross)[i][reflIdx];
  return corrected ? v + tab.correction : v;
}

/** CSV sayısı: belgenin çıktı dilinin ondalık ayırıcısıyla (başlıklarla aynı dil) */
const csvNum = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d).replace('.', decimalSep(getOutLang())) : (v === -Infinity ? '<10' : ''));
/** Tabloyu CSV'ye (';' ayraç, ondalık virgül — Excel TR) çevirir */
export function ugrTableCsv(tab, { title = '', corrected = false } = {}) {
  const add = corrected ? tab.correction : 0;
  const rows = [];
  if (title) rows.push(csvCell(title));
  rows.push(csvCell(tOut('UGR tablosu (CIE 117 / CIE 190 tablo yöntemi; S = {v}H; {v2})', { v: String(tab.S).replace('.', decimalSep(getOutLang())), v2: corrected ? tOut('Φ = {actual} lm için düzeltilmiş', { actual: Math.round(tab.actual) }) : tOut('{norm} lm\'ye normalize', { norm: tab.norm }) })));
  rows.push(csvRow([tOut('ρ tavan'), ...tab.refl.map((r) => csvNum(r[0], 2)), ...tab.refl.map((r) => csvNum(r[0], 2))]));
  rows.push(csvRow([tOut('ρ duvar'), ...tab.refl.map((r) => csvNum(r[1], 2)), ...tab.refl.map((r) => csvNum(r[1], 2))]));
  rows.push(csvRow([tOut('ρ zemin'), ...tab.refl.map((r) => csvNum(r[2], 2)), ...tab.refl.map((r) => csvNum(r[2], 2))]));
  rows.push(csvRow([tOut('Oda X × Y'), ...tab.refl.map(() => tOut('enine')), ...tab.refl.map(() => tOut('boyuna'))]));
  tab.rooms.forEach((r, i) => rows.push(csvRow([`${r[0]}H × ${r[1]}H`, ...tab.cross[i].map((v) => csvNum(v + add)), ...tab.end[i].map((v) => csvNum(v + add))])));
  if (!corrected && tab.norm > 0) rows.push(csvCell(tOut('Başka akı için: UGR = UGR_tablo + 8·log10(Φ/{norm}); bu tip için Φ = {actual} lm → {v}{correction}', { norm: tab.norm, actual: Math.round(tab.actual), v: tab.correction >= 0 ? '+' : '', correction: csvNum(tab.correction, 2) })));
  if (tab.axis) rows.push(csvCell(tOut('Armatür ekseni {v} (ışık yayan alanın uzun kenarı); enine: eksen görüş çizgisine dik, boyuna: eksen görüş çizgisine paralel', { v: tab.axis === 'C0' ? 'C0–C180' : 'C90–C270' })));
  rows.push(csvCell(tOut('Lb: kutu oda karşılıklı yansıma yaklaşımı (duvar dolaylı aydınlık düzeyi / π); VoltCAD hesabıdır, üretici veri sayfasıyla karşılaştırılmalıdır.')));
  return '﻿' + rows.join('\r\n') + '\r\n';
}

// ------------------------------------------------------------------ parıltı (luminans) sınır tablosu

/**
 * Armatür ortalama parıltı tablosu L(C, γ) [cd/m²] = I(C, γ)·k / A_p(C, γ) (yeni durum, MF = 1).
 * Ekran çalışma yerlerinde γ ≥ 65° parıltı sınırları için (EN 12464-1 ekranlı iş yerleri bölümü; sınır değeri kullanıcı girer).
 * @returns {{C:number[], gamma:number[], L:(number|null)[][], max:number, maxAt:{C,gamma}, over?:number}}
 */
export function luminanceTable(type, { C = [0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180, 195, 210, 225, 240, 255, 270, 285, 300, 315, 330, 345], gamma = [45, 50, 55, 60, 65, 70, 75, 80, 85], limit = null, limitFrom = 65 } = {}) {
  if (!type?.ph) throw new Error(t('Armatür tipi için fotometri yok'));
  const prep = prepareInstance({ x: 0, y: 0, z: 0 }, { ...type, c0: 0 }, { MF: 1 });
  const geom = luminousGeometry(type, prep);
  if (!(geom.L > 0 || geom.W > 0 || geom.D > 0)) throw new Error(t('Işık yayan alan boyutları bilinmiyor — tipte ışık yayan alanı (C0 × C90, m) girin'));
  let max = 0, maxAt = null, over = 0;
  const L = gamma.map((g) => C.map((c) => {
    const v = luminanceOf(prep, c, g, geom);
    if (v != null && g >= limitFrom - 1e-9) {
      if (v > max) { max = v; maxAt = { C: c, gamma: g }; }
      if (limit > 0 && v > limit) over++;
    }
    return v;
  }));
  return { C, gamma, L, max, maxAt, limit: limit > 0 ? limit : null, limitFrom, over };
}

/** Parıltı tablosu CSV */
export function luminanceTableCsv(t, { title = '' } = {}) {
  const rows = [];
  if (title) rows.push(csvCell(title));
  rows.push(csvCell(tOut('Ortalama parıltı L(C, γ) [cd/m²] = I / A_p (yeni durum)')));
  rows.push(csvRow(['γ \\ C', ...t.C.map((c) => `C${c}`)]));
  t.gamma.forEach((g, i) => rows.push(csvRow([`${g}°`, ...t.L[i].map((v) => (v == null ? '' : String(Math.round(v))))])));
  rows.push(csvCell(tOut('γ ≥ {limitFrom}° en büyük: {max} cd/m²{v}{v2}', { limitFrom: t.limitFrom, max: Math.round(t.max), v: t.maxAt ? ` (C${t.maxAt.C}, γ ${t.maxAt.gamma}°)` : '', v2: t.limit ? tOut('; sınır {limit} cd/m² → {v}', { limit: t.limit, v: t.over ? tOut('{over} değer aşıyor', { over: t.over }) : tOut('uygun') }) : '' })));
  return '﻿' + rows.join('\r\n') + '\r\n';
}
