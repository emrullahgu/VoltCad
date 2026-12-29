// Üç fazlı simetrik kısa devre akımı — IEC 60909-0 empedans yöntemi (uzak-jeneratör kısa devresi, AG tarafı)
//   Şebeke:  ZQ = c·Un² / S"kQ   (AG'ye indirgenmiş), XQ = 0,995·ZQ, RQ = 0,1·XQ  (RQ/XQ bilinmiyorsa)
//   Trafo:   ZT = ukr/100 · UrT²/SrT,  RT = PkrT · UrT² / SrT²,  XT = √(ZT² − RT²)
//            KT = 0,95 · cmax / (1 + 0,6·xT),  xT = XT / (UrT²/SrT)   (IEC 60909-0 denklem 12a)
//   Kablo:   R = L/(k·S·n) (20 °C, en büyük akım için), X = x′·L/1000/n
//   I"k3 = c·Un / (√3·|Zk|),  κ = 1,02 + 0,98·e^(−3R/X),  ip = κ·√2·I"k3
// cmax: AG sistemleri için IEC 60909-0 Tablo 1: +%6 toleranslı sistemlerde 1,05, +%10 toleranslı sistemlerde 1,10;
// cmin (2016 baskısı): +%6 → 0,95, +%10 → 0,90 (2001 baskısında ikisinde de 0,95 idi). Pano zincirinde varsayılan +%10: 0,90.
//
// Faz-toprak (faz-PE) döngüsü — TN sisteminde otomatik kesme kontrolü için kaynak tarafı Ze:
//   Zloop,kaynak = (2·Z(1) + Z(0)) / 3,  Z(1) = ZQ + ZT,  Z(0) = Z(0)T
//   Dyn trafoda OG şebeke sıfır bileşen devresine geçmez; Z(0)T ≈ Z(1)T kabul edilir (IEC 60909-0'a göre Z(0)T/Z(1)T ≈ 0,8…1;
//   1 alınması en küçük arıza akımı için güvenli taraftır). Trafo KT düzeltmesi en küçük akım hesabında uygulanmaz.
//   I"k1min = cmin·U0 / |Zloop| (cmin = 0,90). Besleme kablosu döngüsü: c·L/(k·S) + c·L/(k·S_PE) + j·2·x′·L; c = 1,2 (PVC, ~70 °C) / 1,28 (XLPE, 90 °C) — ampacity.js hotFactor.

export const cplx = (R = 0, X = 0) => ({ R, X });
export const add = (a, b) => ({ R: a.R + b.R, X: a.X + b.X });
export const mag = (z) => Math.hypot(z.R, z.X);

/** OG şebekesinin en büyük gerilim katsayısı cQ (IEC 60909-0 Tablo 1, > 1 kV): AG tarafındaki c'den (1,05 / 1,10) bağımsızdır */
export const CQ_MV = 1.1;
export function networkZ({ SkQ, Un = 400, c = 1.1 }) {
  if (!(+SkQ > 0)) return cplx(0, 0); // sonsuz şebeke
  const Z = (c * Un * Un) / (+SkQ * 1e6);
  const X = 0.995 * Z;
  return { R: 0.1 * X, X, Z };
}

/**
 * Trafo etiket verisinin tutarsızlığı: 'uk' (uk ≥ %100) ya da 'Pk' (RT ≥ ZT: yük kaybı uk ile bağdaşmaz, çoğunlukla W/kW karışıklığı);
 * sorun yoksa null. Eskiden XT sessizce 0 alınırdı (akım ve κ yanlış).
 */
export function transformerIssue({ Sr, uk, Pk } = {}) {
  if (!(+Sr > 0) || !(+uk > 0)) return null; // eksik veri: ayrı durum
  if (+uk >= 100) return 'uk';
  return +Pk > 0 && (100 * +Pk) / +Sr >= +uk ? 'Pk' : null; // uR = 100·Pk/Sr [%]
}

export function transformerZ({ Sr, uk, Pk, Ur = 400, cmax = 1.1 }) {
  const S = +Sr * 1e3;
  if (!(S > 0) || !(+uk > 0) || transformerIssue({ Sr, uk, Pk })) return null;
  const ZT = (+uk / 100) * (Ur * Ur) / S;
  const RT = +Pk > 0 ? (+Pk * 1e3 * Ur * Ur) / (S * S) : 0;
  const XT = Math.sqrt(Math.max(0, ZT * ZT - RT * RT));
  const xT = XT / ((Ur * Ur) / S);
  const KT = (0.95 * cmax) / (1 + 0.6 * xT);
  return { ZT, RT, XT, xT, KT, R: KT * RT, X: KT * XT, Ir: S / (Math.sqrt(3) * Ur) };
}

export function cableZ({ L, S, mat = 'Cu', x = 0.08, n = 1 }) {
  const k = mat === 'Al' ? 35 : 56;
  const np = Math.max(1, Math.round(+n || 1));
  return { R: (+L || 0) / (k * (+S || 1) * np), X: ((+x || 0) * (+L || 0)) / 1000 / np };
}

export function shortCircuit(Z, { Un = 400, c = 1.1 } = {}) {
  const Zm = mag(Z);
  if (!(Zm > 0)) return null;
  const Ik3 = (c * Un) / (Math.sqrt(3) * Zm);
  const rx = Z.X > 0 ? Z.R / Z.X : Infinity;
  const kappa = isFinite(rx) ? 1.02 + 0.98 * Math.exp(-3 * rx) : 1.02;
  return { Ik3, kappa, ip: kappa * Math.SQRT2 * Ik3, R: Z.R, X: Z.X, Z: Zm, rx };
}

export const CMIN = 0.9;

/** Kaynak (şebeke + Dyn trafo) faz-PE döngü empedansı, Z(0)T = Z(1)T kabulü */
export function sourceLoopZ(ZQ, T) {
  if (!T) return null;
  const Z1 = add(ZQ || cplx(), cplx(T.RT, T.XT));
  const Z0 = cplx(T.RT, T.XT);
  return { R: (2 * Z1.R + Z0.R) / 3, X: (2 * Z1.X + Z0.X) / 3 };
}

/** Kablonun faz-PE döngü empedansı (sıcak iletken, c: ampacity.js hotFactor); n paralel kablo */
export function cableLoopZ({ L, S, Spe, mat = 'Cu', x = 0.08, n = 1, c = 1.2 }) {
  const k = mat === 'Al' ? 35 : 56, np = Math.max(1, Math.round(+n || 1)), Ll = +L || 0, Sf = (+S || 1) * np, Sp = (+Spe || +S || 1) * np;
  return { R: (c * Ll) / (k * Sf) + (c * Ll) / (k * Sp), X: (2 * (+x || 0) * Ll) / 1000 / np };
}

/**
 * d3b/busbar-fix: pano beslemesi bara kanalıysa (feeder.busway; tip kopyası, src/net/busway.js normBuswayRef biçimi) dal empedansı
 * kablo bağıntısı yerine tipin birim boy değerlerinden: R = R′20·L, X = X′·L (R′, X′ mΩ/m; 20 °C, en büyük akım).
 * loop: faz-PE döngüsü (sıcak iletken c = 1,2): R = c·(R′20 + R′pe)·L, X = 2·X′·L (bara kanalı ~70 °C; R′pe yoksa R′20).
 * Bara kanalı yoksa / geçersizse null (çağıran kablo bağıntısına döner — eski davranış). busway.js sc60909'u içe aktardığı için
 * döngüsel bağımlılık olmasın diye burada yeniden yazıldı (busway.js buswayZ ile aynı bağıntı).
 */
export function feederBuswayZ(f, { loop = false, c = 1.2 } = {}) {
  const bw = f?.busway;
  const n = (v) => { const x = +String(v ?? '').replace(',', '.'); return Number.isFinite(x) && x > 0 ? x : null; };
  if (!bw || typeof bw !== 'object' || !n(bw.R20) || !n(bw.In)) return null;
  const L = buswayLen(f) ?? 0;
  const R20 = n(bw.R20) / 1000, X = (n(bw.X) ?? 0) / 1000, Rpe = (n(bw.Rpe) ?? n(bw.R20)) / 1000;
  if (loop) return { R: c * (R20 + Rpe) * L, X: 2 * X * L };
  return { R: R20 * L, X: X * L };
}

/** Bara kanalının boyu [m]: satırın L'si, boş ya da 0 ise tip kopyasındaki L. Yazılmış 0 bilinen değerdir; boş, eksi ya da okunamayan: null */
export function buswayLen(f) {
  const n = (v) => (v == null || v === '' ? null : +String(v).replace(',', '.')), L = n(f?.L), T = n(f?.busway?.L);
  return L == null || L === 0 ? (T > 0 ? T : L) : L > 0 && L < Infinity ? L : null;
}
/** Bara kanalının empedansını bilinmez kılan girdi: 'R' (In, R′20) | 'L' | 'X' ya da null */
export const buswayMiss = (f) => (!feederBuswayZ(f) ? 'R' : buswayLen(f) == null ? 'L' : f.busway.X == null || f.busway.X === '' || !(+String(f.busway.X).replace(',', '.') >= 0) ? 'X' : null);

/**
 * Proje zinciri: kaynak (şebeke + trafo) → kök panoların beslemesi → tali panolar.
 * @param {object} src {SkQ, Sr, uk, Pk, Ur, c}
 * @param {object[]} list panolar
 * @returns {Map<string, {Z:{R,X}, sc:object, path:string[]}>|null}
 */
export function projectShortCircuit(src, list) {
  if (!src || !(+src.Sr > 0) || !(+src.uk > 0) || transformerIssue(src)) return null;
  const c = +src.c || 1.1, Un = +src.Ur || 400;
  const ZQ = networkZ({ SkQ: src.SkQ, Un, c: CQ_MV });
  const T = transformerZ({ Sr: src.Sr, uk: src.uk, Pk: src.Pk, Ur: Un, cmax: c });
  const Z0 = add(ZQ, T);
  const byName = new Map(list.map((p) => [p.name, p]));
  const out = new Map();
  const zOf = (pn, depth = 0) => {
    if (out.has(pn.name)) return out.get(pn.name).Z;
    const par = pn.parent && byName.get(pn.parent);
    const base = par && depth < 50 ? zOf(par, depth + 1) : Z0;
    const f = pn.feeder || {};
    const Z = add(base, feederBuswayZ(f) || (f.busway ? cplx() : cableZ({ L: f.L, S: f.S, mat: f.mat, x: pn.x ?? 0.08, n: f.n }))); // d3b/busbar-fix: bara kanalı beslemesi; tipi eksikse eski kablo değil 0 (üst sınır)
    out.set(pn.name, { Z, sc: shortCircuit(Z, { Un, c }) });
    return Z;
  };
  for (const p of list) zOf(p);
  const loop = sourceLoopZ(ZQ, T);
  const U0 = Un / Math.sqrt(3);
  out.source = { ZQ, T, Z0, bus: shortCircuit(Z0, { Un, c }), c, Un, loop, U0, Ik1minBus: loop ? (CMIN * U0) / mag(loop) : null };
  return out;
}

// ================================================================ 2c-6: kısa devre genişletme (d2y/sc2)
// Ağ çözümü (Z-bus, işletme modları, sonuç tabloları): src/net/shortcircuit.js · Belge: docs/features/sc2.md
// Madde numaraları IEC 60909-0:2016 içindekiler düzenine göredir (2001 baskısında numaralar farklıdır); metin kopyalanmadı,
// bağıntılar kendi ifademizle yeniden türetildi. Simetrili bileşenler, Z(2) = Z(1) kabulü (5.3.2):
//   Ik3 = c·Un / (√3·|Z(1)|)                       (7.2)
//   Ik2 = c·Un / |Z(1) + Z(2)| = (√3/2)·Ik3        (7.3)
//   Ik1 = √3·c·Un / |Z(1) + Z(2) + Z(0)|            (7.5, faz-toprak)

/** Gerilim katsayısı c (IEC 60909-0:2016 Tablo 1). AG: tol = +%6 → 1,05 / 0,95; +%10 → 1,10 / 0,90. 1 kV üstü: 1,10 / 1,00 */
export function cFactor(Un = 400, { tol = 10 } = {}) {
  if (+Un > 1000) return { cmax: 1.1, cmin: 1.0 };
  return { cmax: +tol === 6 ? 1.05 : 1.1, cmin: +tol === 6 ? 0.95 : 0.9 };
}

/** İletken direncinin sıcaklık katsayısı (Cu, Al, Al alaşım için 0,004 1/K — en küçük akım hesabında son sıcaklık) */
export const ALPHA_R = 0.004;
/** R(θ)/R(20 °C) = 1 + 0,004·(θ − 20) */
export const tempFactor = (theta = 20) => 1 + ALPHA_R * ((theta !== null && theta !== '' && isFinite(+theta) ? +theta : 20) - 20);
const numOr = (v, d) => (v === null || v === '' || v === undefined || !isFinite(+v) ? d : +v);

/** Şebeke besleme empedansı (AG'ye indirgenmiş): ZQ = c·Un²/S"kQ, XQ = ZQ/√(1+(RQ/XQ)²) (6.2). S"kQ yoksa sonsuz şebeke. */
export function gridZ({ SkQ, Un = 400, c = 1.1, RX = 0.1 } = {}) {
  if (!(+SkQ > 0)) return { R: 0, X: 0, infinite: true };
  const Z = (c * Un * Un) / (+SkQ * 1e6), rx = Math.max(0, numOr(RX, 0.1));
  const X = Z / Math.sqrt(1 + rx * rx);
  return { R: rx * X, X, Z };
}

/**
 * Trafo sıfır bileşen / pozitif bileşen oranları (AG tarafından görülen; TİPİK değerler, standart değeri değildir — kullanıcı
 * üretici verisini girer). null: AG tarafında topraklı yıldız noktası yok → sıfır bileşen yolu yok.
 *   Dyn: Z(0)T ≈ Z(1)T (0,8…1; 1 en küçük akım için güvenli) · Yzn: zikzak sargıda Z(0)T küçük · Yyn: üç bacaklı çekirdekte
 *   sıfır bileşen akısı tanktan kapanır, Z(0)T birkaç kat büyük (beş bacaklı / mantel çekirdekte daha da büyük).
 */
export const VG_Z0 = { Dyn: 1, Yzn: 0.1, Yyn: 7, Dd: null, Yd: null };
/** Trafonun sıfır bileşen empedansı (AG tarafı): oran·(RT + jXT)·K (KT en büyük akım hesabında sıfır bileşene de uygulanır) */
export function transformerZ0(T, { vg = 'Dyn', z0 = null, K = 1 } = {}) {
  if (!T) return null;
  const base = vg in VG_Z0 ? VG_Z0[vg] : VG_Z0.Dyn;
  if (base == null) return null;
  const r = numOr(z0, 0) > 0 ? +z0 : base;
  return { R: K * r * T.RT, X: K * r * T.XT };
}

/**
 * Senkron jeneratör (6.6): X"d = x"d·UrG²/SrG, RGf = (RGf/X"d)·X"d (UrG ≤ 1 kV için 0,15), KG = (Un/UrG)·cmax/(1 + x"d·sin φrG)
 * Z(1) = Z(2) = KG·(RGf + jX"d). Z(0): x0 [%] verilmezse 0,5·x"d (VARSAYIM; üretici verisi girilmeli), R0 = (RGf/X"d)·X0, KG ile.
 */
export function generatorZ({ Sr, Ur = 400, xd2, cosr = 0.8, RGX = 0.15, x0 = null } = {}, { Un = null, cmax = 1.1 } = {}) {
  const S = +Sr * 1e3, xd = +xd2 / 100, U = +Ur || 400;
  if (!(S > 0) || !(xd > 0)) return null;
  const base = (U * U) / S;
  const Xd = xd * base, rg = Math.max(0, numOr(RGX, 0.15));
  const cos = +cosr > 0 && +cosr <= 1 ? +cosr : 0.8;
  const KG = (((+Un || U) / U) * cmax) / (1 + xd * Math.sqrt(1 - cos * cos));
  const x0p = numOr(x0, 0) > 0 ? +x0 / 100 : 0.5 * xd;
  const X0 = x0p * base;
  return { KG, Xd, RG: rg * Xd, R: KG * rg * Xd, X: KG * Xd, R0: KG * rg * X0, X0: KG * X0, Ir: S / (Math.sqrt(3) * U), x0Assumed: !(numOr(x0, 0) > 0) };
}

/**
 * Asenkron motor (6.10; 2001 baskısında 3.8 — madde numarası baskıya göre doğrulanmalı):
 *   SrM = PrM/(ηr·cos φr), ZM = (1/(ILR/IrM))·UrM²/SrM; AG motor grubu (bağlantı kablosu dahil) RM/XM = 0,42 → XM = ZM/√(1+0,42²)
 * P [kW] mil gücü. Sıfır bileşende motor yoktur (yıldız noktası topraksız).
 */
export function motorZ({ P, eta = 0.85, cos = 0.85, kst = 7, Un = 400, RX = 0.42 } = {}) {
  const e = +eta > 0 && +eta <= 1 ? +eta : 0.85, cf = +cos > 0 && +cos <= 1 ? +cos : 0.85, k = +kst > 1 ? +kst : 7;
  const Sr = (+P || 0) / (e * cf); // kVA
  if (!(Sr > 0)) return null;
  const Z = (1 / k) * (Un * Un) / (Sr * 1e3);
  const X = Z / Math.sqrt(1 + RX * RX);
  return { R: RX * X, X, Z, Sr, Ir: (Sr * 1e3) / (Math.sqrt(3) * Un), kst: k };
}

/** Evirici beslemeli kaynak (KGK, FV, depolama): akım sınırlı, Ilim = k·Ir (k ürün / kullanıcı verisi; standart değeri değildir) */
export function converterSource({ Sr, Ur = 400, Ilimit = 1.5, Ilimit1 = null } = {}) {
  const S = +Sr * 1e3, U = +Ur || 400;
  if (!(S > 0)) return null;
  const Ir = S / (Math.sqrt(3) * U), k = numOr(Ilimit, 0) > 0 ? +Ilimit : 1.5, k1 = numOr(Ilimit1, 0) > 0 ? +Ilimit1 : k;
  return { Ir, Ilim: k * Ir, Ilim1: k1 * Ir };
}

/**
 * Kablo pozitif ve sıfır bileşen empedansı (dönüş PE / PEN iletkeninden): Z(1) = R + jX, Z(0) = R + 3·R_PE + jX0
 * R = L/(k·S·n)·[1 + 0,004·(θ − 20)] (θ = 20 °C: en büyük akım; θe: en küçük akım), X0 = x0·L/1000/n (x0 verilmezse 4·x′:
 * (2·Z(1)+Z(0))/3 = R + R_PE + j2X döngüsü — cableLoopZ ile tutarlı; VARSAYIM).
 */
export function cableSeqZ({ L, S, Spe, mat = 'Cu', x = 0.08, x0 = null, n = 1, theta = 20 } = {}) {
  const k = mat === 'Al' ? 35 : 56, np = Math.max(1, Math.round(+n || 1)), Ll = +L || 0, tf = tempFactor(theta);
  const Sf = (+S || 1) * np, Sp = (+Spe || +S || 1) * np, xx = Math.max(0, numOr(x, 0.08));
  const R = (Ll / (k * Sf)) * tf, Rpe = (Ll / (k * Sp)) * tf;
  const X = (xx * Ll) / 1000 / np, X0 = ((numOr(x0, 0) > 0 ? +x0 : 4 * xx) * Ll) / 1000 / np;
  return { Z1: { R, X }, Z0: { R: R + 3 * Rpe, X: X0 }, Rpe };
}

/** κ = 1,02 + 0,98·e^(−3R/X) (8.1.1) */
export const kappaOf = (rx) => (isFinite(rx) && rx >= 0 ? 1.02 + 0.98 * Math.exp(-3 * rx) : 1.02);
/** Gözlü ağ yöntem B (8.1.2): κb = 1,15·κ(R/X kısa devre yerinde); AG'de 1,8, OG'de 2,0 ile sınırlanır (κ'nın altına inmez) */
export function kappaB(rx, Un = 400) {
  const k = kappaOf(rx);
  return Math.max(k, Math.min(1.15 * k, +Un > 1000 ? 2.0 : 1.8));
}
/** Gözlü ağ yöntem C (8.1.2): eşdeğer frekans fc (50 Hz → 20 Hz, 60 Hz → 24 Hz) ile Zc = Rc + jXc; R/X = (Rc/Xc)·(fc/f) */
export function kappaC(Zc, { f = 50, fc = null } = {}) {
  const fcc = fc ?? (f === 60 ? 24 : 20);
  if (!Zc || !(Zc.X > 0)) return 1.02;
  return kappaOf((Zc.R / Zc.X) * (fcc / f));
}
/** Darbe akımı ip = κ·√2·I"k (8.1; faz-faz ve faz-toprakta aynı κ: 8.2, 8.4) */
export const peakOf = (I, kappa) => (I == null ? null : kappa * Math.SQRT2 * I);

/** DC bileşen ısıl katsayısı m (Bölüm 14): m = [e^(4·f·Tk·ln(κ−1)) − 1] / (2·f·Tk·ln(κ−1)) */
export function thermalM(kappa, Tk = 1, f = 50) {
  if (!(kappa > 1.0001) || !(Tk > 0)) return 0;
  const l = Math.log(Math.min(kappa, 1.9999) - 1);
  return (Math.exp(4 * f * Tk * l) - 1) / (2 * f * Tk * l);
}
/** Isıl eşdeğer kısa süreli akım Ith = I"k·√(m + n) (Bölüm 14); n = 1 uzak-jeneratör (jeneratör yakınında n < 1: n = 1 güvenli taraf) */
export const ithOf = (Ik, kappa, Tk = 1, { f = 50, n = 1 } = {}) => (Ik == null ? null : Ik * Math.sqrt(thermalM(kappa, Tk, f) + n));

// μ ve q katsayı bağıntılarının sabitleri (tmin = 0,02 / 0,05 / 0,10 / ≥ 0,25 s)
const MU_T = [[0.02, 0.84, 0.26, 0.26], [0.05, 0.71, 0.51, 0.30], [0.1, 0.62, 0.72, 0.32], [0.25, 0.56, 0.94, 0.38]];
const Q_T = [[0.02, 1.03, 0.12], [0.05, 0.79, 0.12], [0.1, 0.57, 0.12], [0.25, 0.26, 0.10]];
const pickT = (tab, tmin) => { let r = tab[0]; for (const t of tab) if (+tmin >= t[0] - 1e-12) r = t; return r; };
/** Kesme akımı katsayısı μ (10.2): x = I"kG/IrG; x ≤ 2 → 1. tmin listelenen değerlerin arasındaysa küçük olanınki (güvenli taraf) */
export function muFactor(x, tmin = 0.02) {
  if (!(x > 2)) return 1;
  const [, a, b, c] = pickT(MU_T, tmin);
  return Math.min(1, a + b * Math.exp(-c * x));
}
/** Asenkron motor kesme katsayısı q (10.2): m = PrM/p [MW / kutup çifti]; 0…1 */
export function qFactor(m, tmin = 0.02) {
  if (!(m > 0)) return 0;
  const [, a, b] = pickT(Q_T, tmin);
  return Math.max(0, Math.min(1, a + b * Math.log(m)));
}

/**
 * Bir noktada (Thevenin) arıza akımları — eşdeğer gerilim kaynağı E = c·Un/√3 (5.3.1), Z(2) = Z(1).
 * Evirici (akım sınırlı) kaynak j, pozitif bileşen transfer empedansı Z(1)ij üzerinden ek gerilim |Z(1)ij|·Ij oluşturur
 * (süperpozisyon; tam dönüştürücülü birimlerin bağıntılarıyla aynı yapı, yeniden türetildi):
 *   Ik3 = (E + Σ|Zij|·Ij)/|Z1|,  Ik2 = √3·(E + Σ|Zij|·Ij)/|2·Z1|,  Ik1 = 3·(E + Σ|Zij|·Ij1)/|2·Z1 + Z0|
 * Her evirici katkısı kendi akım sınırını aşamaz (en kötü durum: fazlar aynı yönde toplanır).
 * @param {{Z1:{R,X}|null, Z0:{R,X}|null, Un, c, conv?: [{zr, I, I1}]}} p  zr = |Z(1)ij| (Ω)
 */
export function faultCurrents({ Z1, Z0 = null, Un = 400, c = 1.1, conv = [] } = {}) {
  const E = (c * Un) / Math.sqrt(3);
  const z1 = Z1 ? Math.hypot(Z1.R, Z1.X) : 0;
  const sum = (fn) => conv.reduce((s, q) => s + fn(q), 0);
  if (!(z1 > 0)) {
    // yalnız evirici beslemeli ada: akımlar sınır değerlerinde
    const I3 = sum((q) => q.I), I1 = sum((q) => q.I1 ?? q.I);
    return { Ik3: I3 || null, Ik2: I3 || null, Ik1: I1 || null, Ik3conv: I3, Ik2conv: I3, Ik1conv: I1, rx: null, Z1: null, Z0: null, Zloop: null, convOnly: true };
  }
  const Ik3conv = sum((q) => Math.min(q.I, (q.zr / z1) * q.I));
  const Ik2conv = sum((q) => Math.min(q.I, ((Math.sqrt(3) / 2) * q.zr / z1) * q.I));
  let Ik1 = null, Ik1conv = 0, Zloop = null;
  if (Z0) {
    const zs = Math.hypot(2 * Z1.R + Z0.R, 2 * Z1.X + Z0.X);
    Zloop = zs / 3;
    Ik1conv = sum((q) => Math.min(q.I1 ?? q.I, ((3 * q.zr) / zs) * (q.I1 ?? q.I)));
    Ik1 = zs > 0 ? (3 * E) / zs + Ik1conv : null;
  }
  return { Ik3: E / z1 + Ik3conv, Ik2: (Math.sqrt(3) * E) / (2 * z1) + Ik2conv, Ik1, Ik3conv, Ik2conv, Ik1conv, rx: Z1.X > 0 ? Z1.R / Z1.X : Infinity, Z1, Z0, Zloop };
}
