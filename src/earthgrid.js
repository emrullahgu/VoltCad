// Topraklama ağı: IEEE Std 80-2013 basitleştirilmiş adım / dokunma (ağ) gerilimi hesabı.
// Homojen toprak, dikdörtgen (Lx × Ly) eşit aralıklı ağ, isteğe bağlı düşey çubuklar.
// DOM içermez — arayüz: src/ext/earthgrid.js, testler: tests/earthgrid*.test.js
//
// Bağıntılar (ρ [Ω·m], uzunluklar [m], akım [A], süre [s]):
//   Cs        = 1 − 0,09·(1 − ρ/ρs)/(2·hs + 0,09)                               Denk. (27)
//   Eadım50   = (1000 + 6·Cs·ρs)·0,116/√ts      Eadım70   = (…)·0,157/√ts        Denk. (29), (30)
//   Edokunma50= (1000 + 1,5·Cs·ρs)·0,116/√ts    Edokunma70= (…)·0,157/√ts        Denk. (32), (33)
//   Rg        = ρ·[1/LT + 1/√(20A)·(1 + 1/(1 + h·√(20/A)))]   (Sverak)          Denk. (52)
//   Aşağıdakiler IEEE 80'in ağ/adım gerilimi basitleştirilmiş denklemleridir (numara yazılmamıştır):
//   Em = ρ·Km·Ki·IG/LM,  Es = ρ·Ks·Ki·IG/LS,  Ki = 0,644 + 0,148·n,  n = na·nb·nc·nd,
//   na = 2·LC/Lp, nb = √(Lp/(4√A)), nc = nd = 1 (dikdörtgen), Kh = √(1 + h/h0) (h0 = 1 m),
//   Kii = 1 (çubuk köşe/çevrede) ya da 1/(2n)^(2/n),
//   Km = 1/(2π)·[ln(D²/(16hd) + (D+2h)²/(8Dd) − h/(4d)) + Kii/Kh·ln(8/(π(2n−1)))],
//   Ks = 1/π·[1/(2h) + 1/(D+h) + (1 − 0,5^(n−2))/D],
//   LM = LC + LR  ya da  LC + [1,55 + 1,22·Lr/√(Lx²+Ly²)]·LR (çubuklar köşe/çevrede),  LS = 0,75·LC + 0,85·LR
//   IG = Df·Ig, Ig = Sf·If (If = 3I0),  Df = √(1 + Ta/tf·(1 − e^(−2tf/Ta))), Ta = (X/R)/(2πf),  GPR = IG·Rg

import { worldVerts } from './geometry.js';
import { isTiltedOcs } from './ocs.js';
import { resolveUTp, earthPotentialRise, utpDoubt } from './earthing/method.js';
import { t, tOut, numLocale, getOutLang, tn, tnOut } from './i18n.js';
import { tData } from './i18n-data.js';
import { alanDenetimi } from './karar.js';

export const K50 = 0.116; // √s·A — 50 kg vücut ağırlığı için IB = 0,116/√ts
export const K70 = 0.157; // √s·A — 70 kg
export const H0 = 1; // m — Kh için referans derinlik
export const LAYER = 'E-TOPRAKLAMA';
export const NOTE_LAYER = 'E-HESAP';
export const ROD_BLOCK = 'VC_TOPRAKLAMA_ELEKTROT';

/** Yalnız kesin olarak bilinen IEEE Std 80-2013 denklem numaraları; diğer bağıntılar numarasız gösterilir */
export const EQ = { Cs: '27', step50: '29', step70: '30', touch50: '32', touch70: '33', Rg: '52' };

const num = (v) => (v === '' || v == null ? NaN : +v);
/** Türkçe sayı biçimi (virgül) */
export const fmtN = (v, d = 3) => (v == null || v === '' || !isFinite(v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d }));
/** Çizime yazılan sayılar: belgenin çıktı dili */
const fmtNOut = (v, d = 3) => (v == null || v === '' || !isFinite(v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }));

/** Yüzey tabakası düzeltme katsayısı (Denk. 27). hs ≤ 0: yüzey tabakası yok → 1 */
export function surfaceCs(rho, rhoS, hs) {
  if (!(hs > 0) || !(rhoS > 0)) return 1;
  return 1 - (0.09 * (1 - rho / rhoS)) / (2 * hs + 0.09);
}

/** İzin verilen dokunma / adım gerilimleri [V] (Denk. 29, 30, 32, 33) */
export function tolerableVoltages(Cs, rhoS, ts) {
  const s = Math.sqrt(ts);
  const t = 1000 + 1.5 * Cs * rhoS, p = 1000 + 6 * Cs * rhoS;
  return { touch50: (t * K50) / s, touch70: (t * K70) / s, step50: (p * K50) / s, step70: (p * K70) / s };
}

/** Ağ direnci, Sverak (Denk. 52) */
export function sverakRg(rho, LT, A, h) {
  return rho * (1 / LT + (1 / Math.sqrt(20 * A)) * (1 + 1 / (1 + h * Math.sqrt(20 / A))));
}

/** Azalma (decrement) katsayısı Df; Ta = (X/R)/(2πf) */
export function decrementFactor(XR, tf, f = 50) {
  if (!(XR > 0)) return 1;
  const Ta = XR / (2 * Math.PI * f);
  return Math.sqrt(1 + (Ta / tf) * (1 - Math.exp((-2 * tf) / Ta)));
}

/** Km geometrik katsayısı (ağ gerilimi) */
export function kmFactor(D, h, d, Kii, Kh, n) {
  return (1 / (2 * Math.PI)) * (Math.log((D * D) / (16 * h * d) + (D + 2 * h) ** 2 / (8 * D * d) - h / (4 * d)) + (Kii / Kh) * Math.log(8 / (Math.PI * (2 * n - 1))));
}

/** Ks geometrik katsayısı (adım gerilimi) */
export function ksFactor(D, h, n) {
  return (1 / Math.PI) * (1 / (2 * h) + 1 / (D + h) + (1 / D) * (1 - 0.5 ** (n - 2)));
}

/**
 * Dikdörtgen ağ düzeni. nX: x eksenine paralel iletken sayısı (her biri Lx boyunda, y yönünde Dy aralıklı);
 * nY: y eksenine paralel iletken sayısı (her biri Ly boyunda, x yönünde Dx aralıklı).
 * mode 'D': aralık D verilir → iletken sayıları (gerçek aralık ≤ D); mode 'N': sayılar verilir → aralıklar.
 */
export function gridLayout(o) {
  const Lx = num(o.Lx), Ly = num(o.Ly);
  if (!(Lx > 0) || !(Ly > 0)) return { error: t('Ağ boyutları Lx, Ly > 0 olmalı') };
  let nX, nY;
  if (o.mode === 'N') {
    nX = num(o.nX); nY = num(o.nY);
    for (const [alan, v] of [['nX', nX], ['nY', nY]]) if (Number.isFinite(v) && !Number.isInteger(v)) return { error: t('{alan}: tam sayı olmalı (girilen "{v}")', { alan, v: String(v) }) };
    if (!(nX >= 2) || !(nY >= 2)) return { error: t('Her yönde en az 2 iletken olmalı') };
  } else {
    const D = num(o.D);
    if (!(D > 0)) return { error: t('İletken aralığı D > 0 olmalı') };
    nX = Math.ceil(Ly / D - 1e-9) + 1;
    nY = Math.ceil(Lx / D - 1e-9) + 1;
  }
  if (nX * nY > 250000) return { error: t('Ağ çok sık (düğüm sayısı > 250 000)') };
  const Dx = Lx / (nY - 1), Dy = Ly / (nX - 1);
  return { Lx, Ly, nX, nY, Dx, Dy, LC: nX * Lx + nY * Ly, Lp: 2 * (Lx + Ly), A: Lx * Ly, diag: Math.hypot(Lx, Ly) };
}

/** 0..M−1 arasından k adet eşit dağılmış indeks */
function pickEven(M, k) {
  const out = [];
  for (let i = 0; i < k; i++) out.push(Math.min(M - 1, Math.floor(((i + 0.5) * M) / k)));
  return out;
}

/** İç düğümlerden (köşe/çevre dışı) k adet, alt ızgara düzeninde */
function interiorNodes(g, k) {
  const cols = g.nY - 2, rows = g.nX - 2; // iç sütun (x) ve satır (y) sayısı
  if (k <= 0 || cols < 1 || rows < 1) return [];
  k = Math.min(k, cols * rows);
  let kx = Math.min(cols, Math.max(1, Math.ceil(Math.sqrt((k * cols) / rows))));
  let ky = Math.ceil(k / kx);
  if (ky > rows) { ky = rows; kx = Math.min(cols, Math.ceil(k / ky)); }
  const out = [];
  if (kx * ky >= k) {
    const ci = pickEven(cols, kx).map((i) => i + 1), rj = pickEven(rows, ky).map((j) => j + 1);
    for (const j of rj) for (const i of ci) if (out.length < k) out.push([i, j]);
  } else {
    for (const idx of pickEven(cols * rows, k)) out.push([1 + (idx % cols), 1 + Math.floor(idx / cols)]);
  }
  return out;
}

/**
 * Çubuk konumları (yerel, m; orijin ağın sol alt köşesi). place: 'perimeter' (önce köşeler, sonra çevre düğümleri,
 * artan çubuklar iç düğümlere) | 'interior' (yalnız iç düğümler). {pts, placed} — placed < nR ise yer yetmemiştir.
 */
export function rodPositions(g, nR, place = 'perimeter') {
  const nodes = [];
  if (nR > 0) {
    if (place === 'interior') nodes.push(...interiorNodes(g, nR));
    else {
      const I = g.nY - 1, J = g.nX - 1; // en büyük düğüm indisleri
      const loop = [];
      for (let i = 0; i <= I; i++) loop.push([i, 0]);
      for (let j = 1; j <= J; j++) loop.push([I, j]);
      for (let i = I - 1; i >= 0; i--) loop.push([i, J]);
      for (let j = J - 1; j >= 1; j--) loop.push([0, j]);
      const isCorner = ([i, j]) => (i === 0 || i === I) && (j === 0 || j === J);
      const corners = [[0, 0], [I, J], [I, 0], [0, J]];
      nodes.push(...corners.slice(0, Math.min(4, nR)));
      const rest = nR - nodes.length;
      const side = loop.filter((p) => !isCorner(p));
      if (rest > 0) {
        if (rest <= side.length) for (const k of pickEven(side.length, rest)) nodes.push(side[k]);
        else { nodes.push(...side); nodes.push(...interiorNodes(g, rest - side.length)); }
      }
    }
  }
  return { pts: nodes.map(([i, j]) => [i * g.Dx, j * g.Dy]), nodes, placed: nodes.length };
}

/**
 * IEEE Std 80-2013 hesabı.
 * @param {object} o
 *  rho, rhoS, hs (hs ≤ 0: yüzey tabakası yok), Lx, Ly, mode ('D'|'N'), D | nX, nY, h, d,
 *  nR, Lr, rodPlace ('perimeter'|'interior'), igMode ('direct'|'fault'), IG | If, Sf, Df?, XR?, f?, tf, ts, weight (50|70)
 */
export function ieee80(o) {
  const errors = [], warnings = [];
  const rho = num(o.rho), hs = num(o.hs) > 0 ? num(o.hs) : 0, h = num(o.h), d = num(o.d), ts = num(o.ts), tf = num(o.tf);
  const surface = hs > 0;
  const rhoS = surface ? num(o.rhoS) : rho;
  const weight = +o.weight === 70 ? 70 : 50;
  if (!(rho > 0)) errors.push(t('Toprak özdirenci ρ > 0 olmalı'));
  // birim hatası (cm / mm): kalın tabaka ve uzun çubuk izin verilen gerilimi büyütür, hesaplanan gerilimi küçültür
  errors.push(...alanDenetimi([[hs, t('Yüzey kalınlığı hs [m]'), 0, 2], [num(o.nR) > 0 && num(o.Lr) > 0 ? num(o.Lr) : '', t('Çubuk boyu Lr [m]'), 0, 200, { bos: true }]]));
  if (surface && !(rhoS > 0)) errors.push(t('Yüzey tabakası özdirenci ρs > 0 olmalı'));
  if (!(h > 0)) errors.push(t('Gömülme derinliği h > 0 olmalı'));
  if (!(d > 0)) errors.push(t('İletken çapı d > 0 olmalı'));
  if (!(ts > 0)) errors.push(t('Şok süresi ts > 0 olmalı'));
  const g = gridLayout(o);
  if (g.error) errors.push(g.error);
  // yazılmış geçersiz değer "girilmedi" sayılıp öntanımlıya / başka kaynağa düşmez
  const typed = (v) => !(v === '' || v == null);
  for (const [k, name] of [['Df', 'Df'], ['XR', 'X/R'], ['UTp', 'UTp'], ['rFactor', 'r'], ['tf', 'tf']]) if (typed(o[k]) && !(num(o[k]) > 0) && (k[0] === 'U' || k[0] === 'r' || o.igMode === 'fault' || (k === 'tf' && o.earthMethod))) errors.push(t('{v} geçersiz ({x}): 0\'dan büyük olmalı ya da boş bırakılmalı', { v: name, x: String(o[k]) }));
  if (typed(o.nR) && !(num(o.nR) >= 0 && Number.isInteger(num(o.nR)))) errors.push(t('Çubuk sayısı 0 ya da pozitif tam sayı olmalı ({x})', { x: String(o.nR) }));
  const nR = Math.max(0, Math.round(num(o.nR) || 0));
  const Lr = nR ? num(o.Lr) : 0;
  if (nR && !(Lr > 0)) errors.push(t('Çubuk boyu Lr > 0 olmalı'));
  const rodsPerimeter = nR > 0 && o.rodPlace !== 'interior';

  let IG = NaN, Ig = null, If = null, Sf = null, Df = null, Ta = null, dfSrc = null;
  if (o.igMode === 'fault') {
    If = num(o.If); Sf = num(o.Sf);
    if (!(If > 0)) errors.push(t('Toprak arıza akımı If = 3I0 > 0 olmalı'));
    if (!(Sf > 0 && Sf <= 1)) errors.push(t('Akım bölme katsayısı 0 < Sf ≤ 1 olmalı'));
    const DfIn = num(o.Df), XR = num(o.XR), f = num(o.f) > 0 ? num(o.f) : 50;
    if (DfIn > 0) {
      Df = DfIn; dfSrc = 'input';
      if (Df < 1) errors.push(t('Azalma katsayısı Df ≥ 1 olmalı'));
    } else if (XR > 0) {
      if (!(tf > 0)) errors.push(t('Df hesabı için arıza süresi tf > 0 olmalı'));
      else { Ta = XR / (2 * Math.PI * f); Df = decrementFactor(XR, tf, f); dfSrc = 'XR'; }
    } else { Df = 1; dfSrc = 'none'; warnings.push(t('Df = 1 alındı (Df veya X/R girilmedi): asimetrik (DC) bileşen ihmal edildi')); }
    if (!errors.length) { Ig = Sf * If; IG = Df * Ig; }
  } else {
    IG = num(o.IG);
    if (!(IG > 0)) errors.push(t('En büyük ağ akımı IG > 0 olmalı'));
  }
  // çizilemeyen çubuklar LR'yi büyütüp Em/Es/Rg'yi iyimser gösterir: sonuç verilmez
  const rodFit = g.error ? null : rodPositions(g, nR, rodsPerimeter ? 'perimeter' : 'interior');
  if (rodFit && rodFit.placed < nR) {
    warnings.push(tn('{n} çubuğun yalnız {placed} tanesi ağ düğümlerine yerleştirilebilir (çizimde eksik kalır)', nR, { placed: rodFit.placed }));
    errors.push(t('Çubuk sayısı {n}, ağ düğümlerine sığan {placed}: çubuk sayısını azaltın ya da ağ aralığını küçültün', { n: nR, placed: rodFit.placed }));
  }
  if (errors.length) return { ok: false, errors, warnings };

  // yüzey tabakası ve izin verilen gerilimler
  const Cs = surfaceCs(rho, rhoS, hs);
  const tol = tolerableVoltages(Cs, rhoS, ts);
  const Etouch = weight === 70 ? tol.touch70 : tol.touch50, Estep = weight === 70 ? tol.step70 : tol.step50;

  // uzunluklar ve ağ direnci
  const LR = nR * Lr, LT = g.LC + LR;
  const Rg = sverakRg(rho, LT, g.A, h);
  const GPR = IG * Rg;

  // geometrik katsayılar
  const na = (2 * g.LC) / g.Lp, nb = Math.sqrt(g.Lp / (4 * Math.sqrt(g.A)));
  const nc = (g.Lx * g.Ly / g.A) ** ((0.7 * g.A) / (g.Lx * g.Ly)); // dikdörtgende tam 1
  const nd = 1; // kare, dikdörtgen ve L biçimli ağlarda 1
  const n = na * nb * nc * nd;
  const Kii = rodsPerimeter ? 1 : 1 / (2 * n) ** (2 / n);
  const Kh = Math.sqrt(1 + h / H0);
  const Ki = 0.644 + 0.148 * n;
  const LM = rodsPerimeter ? g.LC + (1.55 + 1.22 * (Lr / g.diag)) * LR : g.LC + LR;
  const LS = 0.75 * g.LC + 0.85 * LR;

  // aralıklar farklıysa her iki D ile hesaplanır, elverişsiz (büyük) gerilim esas alınır (proje kabulü)
  const Ds = Math.abs(g.Dx - g.Dy) <= 1e-9 * Math.max(g.Dx, g.Dy) ? [g.Dx] : [g.Dx, g.Dy];
  const cases = Ds.map((D) => {
    const Km = kmFactor(D, h, d, Kii, Kh, n), Ks = ksFactor(D, h, n);
    return { D, Km, Ks, Em: (rho * Km * Ki * IG) / LM, Es: (rho * Ks * Ki * IG) / LS };
  });
  const cm = cases.reduce((a, b) => (b.Em > a.Em ? b : a)), cs = cases.reduce((a, b) => (b.Es > a.Es ? b : a));

  // geçerlilik sınırları (IEEE 80 basitleştirilmiş denklemleri) ve uyarılar
  const Dmin = Math.min(g.Dx, g.Dy);
  // aralık dışında Em/Es (ya da izin verilen gerilim) kanıt sayılmaz: 'safe' verilmez, 'undetermined' döner
  const rangeTs = ts >= 0.03 && ts <= 3, rangeEm = n <= 25 && h >= 0.25 && h <= 2.5 && d < 0.25 * h && Dmin > 2.5;
  if (ts < 0.03 || ts > 3) warnings.push(t('ts = {ts} s: IB = k/√ts bağıntısı 0,03 s ≤ ts ≤ 3 s aralığı için geçerlidir', { ts: fmtN(ts) }));
  if (n > 25) warnings.push(t('n = {n} > 25: Em/Es basitleştirilmiş denklemlerinin geçerlilik aralığı dışında', { n: fmtN(n, 2) }));
  if (h < 0.25 || h > 2.5) warnings.push(t('h = {h} m: Em/Es ve Sverak denklemleri 0,25 m ≤ h ≤ 2,5 m için geçerlidir', { h: fmtN(h) }));
  if (!(d < 0.25 * h)) warnings.push(t('d ≥ 0,25·h: Em/Es basitleştirilmiş denklemleri d < 0,25·h için geçerlidir'));
  if (!(Dmin > 2.5)) warnings.push(t('D = {D} m ≤ 2,5 m: Em/Es basitleştirilmiş denklemleri D > 2,5 m için geçerlidir', { D: fmtN(Dmin) }));
  if (Ds.length > 1) warnings.push(t('Aralıklar farklı (Dx = {dx} m, Dy = {dy} m): denklemler eşit aralık varsayar; Em ve Es her iki aralıkla hesaplanıp büyük olan alındı (proje kabulü)', { dx: fmtN(g.Dx), dy: fmtN(g.Dy) }));
  if (surface && rhoS < rho) warnings.push(t('ρs < ρ: yüzey tabakası toprak özdirencinden düşük, Cs > 1 çıkar ve izin verilen gerilimler yüzey tabakasız duruma göre düşer'));
  if (rodsPerimeter && nR < 4) warnings.push(t('Kii = 1 ve çubuklu LM bağıntısı çubukların köşelerde/çevre boyunca bulunduğu ağlar içindir; az sayıda çubukta "iç bölge" seçeneği daha temkinlidir'));


  const checks = { touch: cm.Em <= Etouch, step: cs.Es <= Estep, gpr: GPR <= Etouch };
  // İzin verilen dokunma gerilimi UTp: yöntem profili (src/earthing/method.js — EN 50522 ya da TR Topraklamalar Yönetmeliği eğrisi,
  // tf'ye göre log-log) ya da elle girilen değer (girilmişse eğriden önce gelir; eski projelerle geriye uyumlu). Yöntem verilmez ve
  // elle değer yoksa UTp denetimi yapılmaz (önceki davranış). Girilirse Em ≤ UTp ve GPR ≤ UTp ayrıca raporlanır.
  const tUTp = tf > 0 ? tf : ts; // UTp eğrisi arıza süresine göre okunur; tf yoksa şok süresi
  const utp = resolveUTp({ method: o.earthMethod, tf: tUTp, manual: o.UTp, override: o.earthOverride });
  const UTp = utp.UTp;
  if (UTp != null) { checks.etty = cm.Em <= UTp; checks.ettyGpr = GPR <= UTp; }
  // EN 50522: UE = r·IE·ZE (IE = 3I0 = If; r boşsa If girişinde Sf, IG girişinde 1 ve IE = IG); ZE ≈ Rg
  const rIn = num(o.rFactor);
  const rFactor = rIn > 0 ? rIn : (Ig != null ? Sf : 1);
  const IE = Ig != null ? If : IG;
  const UE = earthPotentialRise({ r: rFactor, IE, ZE: Rg });
  if (rIn > 1) warnings.push(t('Azalma katsayısı r = {r} > 1: r toprağa akan payı gösterir, 0 < r ≤ 1 olmalı', { r: fmtN(rIn) }));
  if (UTp != null && UE != null) checks.ue = UE <= UTp;
  const warningsOut = [...warnings, ...utp.warningsOut]; // rapor: UTp uyarıları belgenin çıktı dilinde
  for (const w of utp.warnings) warnings.push(w);
  const doubt = utpDoubt(utp); // seçilen yöntemin UTp'si yok, doğrulanmamış, hatalı ya da süreyi kapsamıyor: aşım yine aşımdır, uygunluk kanıtlanmaz
  const pass = checks.touch && checks.step && (UTp == null || checks.etty);
  // GPR ≤ Edokunma (ve UTp varsa GPR ≤ UTp) ise ağ/adım gerilimi denklemlerine gerek yoktur
  // Df ve X/R girilmemişse IG alt sınırdır. Df'nin üst sınırı √3'tür (Ta → ∞: 1 + (Ta/tf)·(1 − e^(−2tf/Ta)) → 3); onunla da sağlanıyorsa kesin.
  const DF_MAX = Math.sqrt(3), kDf = dfSrc === 'none' ? DF_MAX : 1;
  const valid = rangeTs && (rangeEm || (GPR * kDf <= Etouch && (UTp == null || GPR * kDf <= UTp)));
  // ölçüt başına karar: aşım her zaman uygunsuzdur; sağlanan ölçüt ancak kanıtlanabiliyorsa true, yoksa null (kontrol edilemedi)
  const judge = (ok, E, lim) => (!ok ? false : valid && E * kDf <= lim ? true : null);
  const verdict = { touch: judge(checks.touch, cm.Em, Etouch), step: judge(checks.step, cs.Es, Estep), ...(UTp != null ? { etty: doubt && checks.etty ? null : judge(checks.etty, cm.Em, UTp) } : {}) };
  const dfUnknown = pass && !(cm.Em * kDf <= Etouch && cs.Es * kDf <= Estep && (UTp == null || cm.Em * kDf <= UTp));
  return {
    ok: true, errors, warnings, warningsOut, weight,
    rho, rhoS, hs, surface, h, d, ts, tf: tf > 0 ? tf : null,
    Cs, tol, Etouch, Estep,
    g, nR, Lr, LR, LT, rodsPerimeter, rodPlace: nR ? (rodsPerimeter ? 'perimeter' : 'interior') : 'none',
    Rg, IG, Ig, If, Sf, Df, Ta, dfSrc, f: num(o.f) > 0 ? num(o.f) : 50, GPR,
    na, nb, nc, nd, n, Kii, Kh, Ki, LM, LS,
    cases, Km: cm.Km, DEm: cm.D, Em: cm.Em, Ks: cs.Ks, DEs: cs.D, Es: cs.Es,
    checks, verdict, UTp, utp, rFactor, IE, UE, tUTp,
    safe: pass && valid && !dfUnknown && !doubt, undetermined: pass && (!valid || dfUnknown || !!doubt), dfUnknown: dfUnknown && valid, utpBeyond: pass && valid && !dfUnknown && doubt === 'beyond',
    utpDoubt: doubt, utpOnly: pass && valid && !dfUnknown && !!doubt && doubt !== 'beyond', rangeTs, rangeEm,
  };
}

const tUi = t, fmtNUi = fmtN;
/**
 * Hesap adımları (arayüz ve rapor ortak): [{group}] | [{sym, formula, v, unit, dg, eq}]
 * v: sayı (biçimlendirme çağıranda), eq: kesin bilinen IEEE 80-2013 denklem numarası ya da ''.
 * out: true → PDF raporu için belgenin çıktı dili (tOut, çıktı sayı biçimi); varsayılan arayüz dili.
 */
export function calcSteps(r, { out = false } = {}) {
  if (!r?.ok) return [];
  const t = out ? tOut : tUi, fmtN = out ? fmtNOut : fmtNUi; // aşağıdaki t() / fmtN() çağrıları bu seçime uyar
  const S = [];
  const G = (g) => S.push({ group: g });
  const R = (sym, formula, v, unit = '', dg = 3, eq = '') => S.push({ sym, formula, v, unit, dg, eq });
  G(t('Yüzey tabakası ve izin verilen gerilimler'));
  if (r.surface) R('Cs', '1 − 0,09·(1 − ρ/ρs)/(2·hs + 0,09)', r.Cs, '', 4, EQ.Cs);
  else R('Cs', t('1 (yüzey tabakası yok, ρs = ρ)'), r.Cs, '', 4, '');
  R(t('Edokunma,50'), '(1000 + 1,5·Cs·ρs)·0,116/√ts', r.tol.touch50, 'V', 1, EQ.touch50);
  R(t('Edokunma,70'), '(1000 + 1,5·Cs·ρs)·0,157/√ts', r.tol.touch70, 'V', 1, EQ.touch70);
  R(t('Eadım,50'), '(1000 + 6·Cs·ρs)·0,116/√ts', r.tol.step50, 'V', 1, EQ.step50);
  R(t('Eadım,70'), '(1000 + 6·Cs·ρs)·0,157/√ts', r.tol.step70, 'V', 1, EQ.step70);
  G(t('Ağ geometrisi'));
  R('nX, nY', t('x\'e paralel {nX} × Lx, y\'ye paralel {nY} × Ly', { nX: r.g.nX, nY: r.g.nY }), null);
  R('Dx', 'Lx/(nY − 1)', r.g.Dx, 'm', 3);
  R('Dy', 'Ly/(nX − 1)', r.g.Dy, 'm', 3);
  R('LC', 'nX·Lx + nY·Ly', r.g.LC, 'm', 2);
  R('LR', 'nR·Lr', r.LR, 'm', 2);
  R('LT', 'LC + LR', r.LT, 'm', 2);
  R('Lp', '2·(Lx + Ly)', r.g.Lp, 'm', 2);
  R('A', 'Lx·Ly', r.g.A, 'm²', 2);
  G(t('Ağ direnci ve toprak potansiyel yükselmesi'));
  R('Rg', 'ρ·[1/LT + 1/√(20·A)·(1 + 1/(1 + h·√(20/A)))]  (Sverak)', r.Rg, 'Ω', 4, EQ.Rg);
  if (r.Ig != null) {
    if (r.dfSrc === 'XR') {
      R('Ta', '(X/R)/(2π·f)', r.Ta, 's', 5);
      R('Df', '√(1 + (Ta/tf)·(1 − e^(−2·tf/Ta)))', r.Df, '', 4);
    } else R('Df', r.dfSrc === 'input' ? t('girdi') : t('kabul: 1 (DC bileşeni ihmal)'), r.Df, '', 4);
    R('Ig', 'Sf·If', r.Ig, 'A', 1);
    R('IG', 'Df·Ig', r.IG, 'A', 1);
  } else R('IG', t('girdi'), r.IG, 'A', 1);
  R('GPR', 'IG·Rg', r.GPR, 'V', 1);
  if (r.UE != null && r.utp?.source !== 'none' && r.utp) R('UE', `r·IE·ZE (EN 50522; r = ${fmtN(r.rFactor, 3)}, IE = ${r.Ig != null ? '3I0 = If' : 'IG'}, ZE ≈ Rg)`, r.UE, 'V', 1);
  if (r.UTp != null) R('UTp', r.utp?.source === 'curve' ? t('eğri(tf = {tf} s), log-log — {profile}', { tf: fmtN(r.tUTp, 3), profile: out ? r.utp.profile?.ad || '' : tData(r.utp.profile?.ad || '') }) : t('elle girildi'), r.UTp, 'V', 1);
  G(t('Geometrik katsayılar'));
  R('na', '2·LC/Lp', r.na, '', 4);
  R('nb', '√(Lp/(4·√A))', r.nb, '', 4);
  R('nc', t('[Lx·Ly/A]^(0,7·A/(Lx·Ly)) = 1 (dikdörtgen)'), r.nc, '', 4);
  R('nd', t('1 (kare / dikdörtgen / L biçimli)'), r.nd, '', 4);
  R('n', 'na·nb·nc·nd', r.n, '', 4);
  R('Kii', r.rodsPerimeter ? t('1 (çubuklar köşelerde / çevre boyunca)') : '1/(2·n)^(2/n)', r.Kii, '', 4);
  R('Kh', '√(1 + h/h0), h0 = 1 m', r.Kh, '', 4);
  R('Ki', '0,644 + 0,148·n', r.Ki, '', 4);
  G(t('Ağ (dokunma) gerilimi'));
  R('Km', `1/(2π)·[ln(D²/(16·h·d) + (D + 2h)²/(8·D·d) − h/(4·d)) + Kii/Kh·ln(8/(π·(2n − 1)))], D = ${fmtN(r.DEm)} m`, r.Km, '', 4);
  R('LM', r.rodsPerimeter ? 'LC + [1,55 + 1,22·Lr/√(Lx² + Ly²)]·LR' : 'LC + LR', r.LM, 'm', 2);
  R('Em', 'ρ·Km·Ki·IG/LM', r.Em, 'V', 1);
  G(t('Adım gerilimi'));
  R('Ks', `1/π·[1/(2h) + 1/(D + h) + (1 − 0,5^(n − 2))/D], D = ${fmtN(r.DEs)} m`, r.Ks, '', 4);
  R('LS', '0,75·LC + 0,85·LR', r.LS, 'm', 2);
  R('Es', 'ρ·Ks·Ki·IG/LS', r.Es, 'V', 1);
  return S;
}

// ---------------- Çizim ----------------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];

/**
 * 4 köşeden dikdörtgen çerçevesi. ux: başvuru yönüne (varsayılan dünya +X; UCS etkinse UCS +X) en yakın kenar
 * yönü, uy = ux'in 90° döndürülmüşü.
 * @param {{x:number,y:number,bulge?:number}[]} vertices (kapalı; son nokta ilkini yineleyebilir)
 * @param {number[]} [ref] başvuru yönü [x, y]
 * @returns {{o:number[], ux:number[], uy:number[], Lx:number, Ly:number, angle:number}|null} (çizim birimi)
 */
export function rectFrame(vertices, ref = [1, 0]) {
  if (!Array.isArray(vertices)) return null;
  let v = vertices.map((p) => [+p.x, +p.y]);
  if (v.length === 5 && Math.hypot(v[4][0] - v[0][0], v[4][1] - v[0][1]) <= 1e-9 * (1 + Math.abs(v[0][0]) + Math.abs(v[0][1]))) v = v.slice(0, 4);
  if (v.length !== 4 || vertices.slice(0, 4).some((p) => Math.abs(p.bulge || 0) > 1e-9)) return null;
  const e1 = sub(v[1], v[0]), e2 = sub(v[3], v[0]);
  const l1 = Math.hypot(...e1), l2 = Math.hypot(...e2);
  if (!(l1 > 0) || !(l2 > 0)) return null;
  const tol = 1e-6 * Math.max(l1, l2);
  if (Math.abs(dot(e1, e2)) / Math.max(l1, l2) > tol) return null;
  if (Math.hypot(v[0][0] + e1[0] + e2[0] - v[2][0], v[0][1] + e1[1] + e2[1] - v[2][1]) > tol) return null;
  const cands = [[e1[0] / l1, e1[1] / l1], [-e1[0] / l1, -e1[1] / l1], [e2[0] / l2, e2[1] / l2], [-e2[0] / l2, -e2[1] / l2]];
  const rl = Math.hypot(ref?.[0], ref?.[1]), rx = rl > 0 ? ref[0] / rl : 1, ry = rl > 0 ? ref[1] / rl : 0;
  const score = (c) => c[0] * rx + c[1] * ry + 1e-9 * (c[1] * rx - c[0] * ry); // eşitlikte başvurunun soluna bakan kenar
  const ux = cands.reduce((a, b) => (score(b) > score(a) ? b : a));
  const uy = [-ux[1], ux[0]];
  const px = v.map((c) => dot(c, ux)), py = v.map((c) => dot(c, uy));
  const x0 = Math.min(...px), y0 = Math.min(...py);
  return { o: [ux[0] * x0 + uy[0] * y0, ux[1] * x0 + uy[1] * y0], ux, uy, Lx: Math.max(...px) - x0, Ly: Math.max(...py) - y0, angle: Math.atan2(ux[1], ux[0]) };
}

/**
 * Kapalı LWPOLYLINE / POLYLINE2D dikdörtgeninin çerçevesi (dünya koordinatı) ya da null.
 * OCS normali −Z olan (aynalanmış) polyline'larda köşelerin x'i ters çevrilir; yay parçalı kenar kabul edilmez.
 */
export function entityRectFrame(e, ref) {
  if (!e || (e.type !== 'LWPOLYLINE' && e.type !== 'POLYLINE2D')) return null;
  const vs = (e.vertices || []).filter((q) => !(q.flag & 16)); // spline çerçeve noktaları hariç
  if (!((e.flag & 1) || vs.length === 5)) return null;
  if (isTiltedOcs(e)) return vs.some((q) => q.bulge) ? null : rectFrame(worldVerts(e, vs).map((q) => ({ x: q.x, y: q.y, bulge: 0 })), ref);
  const fl = e.extrusionDirection?.z < -0.5 ? -1 : 1;
  return rectFrame(vs.map((q) => ({ x: fl * q.x, y: q.y, bulge: q.bulge || 0 })), ref);
}

/** Çizimdeki notun sonuç satırı */
const gridNoteLine = (r, fmt = (v) => fmtNOut(v, 2)) => `IEEE 80: Rg = ${fmt(r.Rg)} Ω, GPR = ${fmt(r.GPR)} V, Em = ${fmt(r.Em)} V ${r.checks.touch ? '≤' : '>'} Ed,${r.weight} = ${fmt(r.Etouch)} V, Es = ${fmt(r.Es)} V ${r.checks.step ? '≤' : '>'} Ea,${r.weight} = ${fmt(r.Estep)} V`;
/**
 * Çizimdeki ağ notları şimdiki hesapla: {old: uymayanların nesne kimlikleri, current: uyan not sayısı}. Yalnız rakamlar ve ≤ / > işaretleri karşılaştırılır
 * (dil ve ayırıcı değişse de geçerli). Her not ayrı değerlendirilir: projede tek ağ hesabı tutulur, uymayan not başka ağın da olabilir ama doğrulanmamıştır.
 */
export function gridNotes(doc, r) {
  if (!r?.ok || !doc?.order) return { old: [], current: 0 };
  let current = 0;
  const digits = (s) => s.slice(s.indexOf('IEEE 80: Rg')).replace(/\\U\+2264/gi, '≤').replace(/[^\d≤>]/g, ''), now = digits(gridNoteLine(r)), old = [];
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (e?.type !== 'MTEXT' || typeof e.text !== 'string' || !e.text.includes('IEEE 80: Rg')) continue;
    if (digits(e.text) === now) current++; else old.push(id);
  }
  return { old, current };
}
/** Şimdiki hesaba uymayan notların kimlikleri */
export const gridNoteStale = (doc, r) => gridNotes(doc, r).old;
/** Uymayan not bulgusu (pencere, rapor, MESAJLAR ortak): {severity, text} ya da null. Uyan not da varsa ötekiler başka ağın olabilir: kontrol edilemedi */
export function gridNoteIssue(doc, r, { out = false } = {}) {
  const { old, current } = gridNotes(doc, r), T = out ? tOut : t, F = out ? fmtNOut : fmtN;
  if (!old.length) return null;
  return current ? { severity: 'unchecked', text: T('Topraklama ağı: çizimde şimdiki hesaba uymayan başka notlar var ({n}; başka ağ ya da eski hesap), sonuçları kontrol edilemedi', { n: old.length }) }
    : { severity: 'warning', text: T('Topraklama ağı: çizimdeki not eski sonucu gösteriyor (şimdi Rg = {Rg} Ω, Em = {Em} V)', { Rg: F(r.Rg, 2), Em: F(r.Em, 2) }) };
}

/**
 * Ağ iletkenleri (LINE), çubuklar (INSERT, VC_TOPRAKLAMA_ELEKTROT) ve isteğe bağlı sonuç notu (MTEXT).
 * frame: rectFrame (çizim birimi); r: ieee80 sonucu (m); toM: çizim birimi → m.
 * @returns {{ents: object[], lines: number, rods: number}}
 */
export function gridEntities(frame, r, { toM = 1, layer = LAYER, noteLayer = NOTE_LAYER, note = true, fmt = (v) => fmtNOut(v, 2) } = {}) {
  const { o, ux, uy } = frame, g = r.g;
  const W = ([x, y]) => ({ x: o[0] + (ux[0] * x + uy[0] * y) / toM, y: o[1] + (ux[1] * x + uy[1] * y) / toM, z: 0 });
  const ents = [];
  const L = (a, b) => ents.push({ type: 'LINE', layer, colorIndex: 256, startPoint: W(a), endPoint: W(b) });
  for (let j = 0; j < g.nX; j++) L([0, j * g.Dy], [g.Lx, j * g.Dy]);
  for (let i = 0; i < g.nY; i++) L([i * g.Dx, 0], [i * g.Dx, g.Ly]);
  const lines = ents.length;
  const rods = rodPositions(g, r.nR, r.rodsPerimeter ? 'perimeter' : 'interior');
  const s = Math.min(3, Math.max(0.4, Math.min(g.Dx, g.Dy) / 3)) / toM; // sembol boyu (m → çizim birimi)
  for (const p of rods.pts) ents.push({ type: 'INSERT', layer, colorIndex: 256, name: ROD_BLOCK, insertionPoint: W(p), xScale: s, yScale: s, zScale: s, rotation: frame.angle, columnCount: 1, rowCount: 1 });
  if (note) {
    const th = Math.min(1.5, Math.max(0.2, Math.min(g.Dx, g.Dy) / 10)); // m
    const lines2 = [
      tOut('TOPRAKLAMA AĞI {lx} × {ly} m — {nx}+{ny} iletken (Dx {dx} m, Dy {dy} m), LC = {lc} m, h = {h} m', { lx: fmt(g.Lx), ly: fmt(g.Ly), nx: g.nX, ny: g.nY, dx: fmt(g.Dx), dy: fmt(g.Dy), lc: fmt(g.LC), h: fmt(r.h) }),
      r.nR ? tnOut('{n} çubuk × {lr} m ({place})', r.nR, { lr: fmt(r.Lr), place: r.rodsPerimeter ? tOut('köşe/çevre') : tOut('iç bölge') }) : tOut('Çubuk yok'),
      gridNoteLine(r, fmt),
    ];
    ents.push({ type: 'MTEXT', layer: noteLayer, colorIndex: 256, insertionPoint: W([0, -th * 2]), textHeight: th / toM, rectWidth: 0, attachmentPoint: 1, rotation: frame.angle, lineSpacing: 1, text: lines2.join('\\P') });
  }
  return { ents, lines, rods: rods.pts.length };
}
