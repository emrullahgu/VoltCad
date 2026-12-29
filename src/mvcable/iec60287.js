// OG kablo sürekli akım taşıma kapasitesi — IEC 60287-1-1 (akım ve kayıplar) + IEC 60287-2-1 (ısıl dirençler).
// Saf mantık, DOM yok. Arayüz: src/ext/thermeq.js (OGKABLO) · Belge: docs/features/thermeq.md · Test: tests/thermeq-iec60287.test.js
//
// Bağıntılar yeniden türetilmiş / yeniden yazılmıştır; standart metni gömülmez. Madde numaraları IEC 60287-1-1:2006+A1:2014
// ve IEC 60287-2-1:2015 düzenine göredir (eski baskılarda aynı bağıntılar 2.x maddelerindedir).
//
//   Sürekli akım (60287-1-1 §1.4.1.1, a.a.):
//     I = √{ [Δθ − Wd·(0,5·T1 + n·(T2 + T3 + T4))] / [R·T1 + n·R·(1+λ1)·T2 + n·R·(1+λ1+λ2)·(T3 + T4)] }
//   İletken a.a. direnci (§2.1): R = R′·(1 + ys + yp), R′ = R0·[1 + α20·(θ − 20)]
//     xs² = 8πf/R′·10⁻⁷·ks ; ys = xs⁴/(192 + 0,8·xs⁴) (xs ≤ 2,8; üstü için parçalı ifadeler)
//     xp² = 8πf/R′·10⁻⁷·kp ; yp = F(xp)·(dc/s)²·[0,312·(dc/s)² + 1,18/(F(xp) + 0,27)], F(x) = x⁴/(192 + 0,8·x⁴)
//   Dielektrik kayıp (§2.2): Wd = ω·C·U0²·tanδ, C = ε/(18·ln(Di/dc))·10⁻⁹ F/m
//   Ekran/kılıf kaybı (§2.3): λ1 = λ1′ (dolaşan akım, iki uçtan topraklı) + λ1″ (girdap akımı)
//     üçgen (trefoil): λ1′ = Rs/R · 1/(1 + (Rs/X)²), X = 2ω·10⁻⁷·ln(2s/d)
//     düz (transpozesiz): P = X + Xm, Q = X − Xm/3, Xm = 2ω·10⁻⁷·ln2 — dış ve orta kablo ifadeleri (§2.3.1 c)
//     girdap (tek nokta / çapraz bağlı, boru kılıf): λ1″ = Rs/R·[gs·λ0·(1 + Δ1 + Δ2) + (β1·ts)⁴/12·10¹²] (§2.3.6)
//   Isıl dirençler (60287-2-1 §4.1): T1 = ρT/2π·ln(1 + 2t1/dc), T2 = ρT/2π·ln(1 + 2t2/Ds), T3 = ρT/2π·ln(1 + 2t3/Da) (toprakta bitişik üçgende × 1,6)
//   Dış ısıl direnç T4 (§4.2):
//     toprak, tek kablo:          T4 = ρs/2π·ln(u + √(u² − 1)), u = 2L/De
//     üçgen bitişik (eşit yüklü): T4 = 1,5/π·ρs·[ln(2u) − 0,630]
//     düz bitişik (orta kablo):   T4 = ρs·[0,475·ln(2u) − 0,346]
//     aralıklı (Kennelly üst üste bindirme): T4 = ρs/2π·ln{(u + √(u² − 1))·Π d′pk/dpk}
//     boru içinde: T4 = T4′ + T4″ + T4‴; T4′ = U/[1 + 0,1·(V + Y·θm)·De] (De mm), T4″ = ρd/2π·ln(Do/Di), T4‴ toprak (De → Do)
//     havada (güneşten korunmuş ya da güneşli): T4 = 1/[π·De*·h·(Δθs)^¼], h = Z/(De*)^g + E
//   Neher-McGrath (AIEE 1957) karşılaştırması: toprak ısıl direnci yük kayıp katsayısı ile
//     Re = ρ/2π·[ln(Dx/De) + LF·ln(4L·F/Dx)], Dx = 1,02·√(δ·24 h) — toprak/boru kurulumunda.
//
// Kapsam / sınırlar: tek damarlı kablolar (üçgen, düz) ve tek tek ekranlı üç damarlı kablolar (SL tipi yaklaşımı); zırh kaybı λ2
// kullanıcı girdisidir (manyetik olmayan zırh/zırhsız: 0); beton kanal bloğu, toprak kuruması (iki bölge modeli), çok devreli
// gruplar ve kısmi transpozisyon kapsam dışıdır. Örnek kablo yapıları (data/mvcable) KURGUSALDIR.
import { alanDenetimi } from '../karar.js';
import { t, N_, numLocale } from '../i18n.js';

// REFS / FORMATIONS / INSTALLS / BONDINGS / AIR etiketleri / T4 yöntemi: N_ işaretli kaynak metin —
// arayüzde t(), rapora (PDF) yazarken tOut() ile çevrilir.
export const REFS = {
  rating: N_('IEC 60287-1-1:2006+A1:2014 §1.4 (sürekli akım), §2.1 (R_ac), §2.2 (Wd), §2.3 (λ1), §2.4 (λ2)'),
  thermal: N_('IEC 60287-2-1:2015 §4.1 (T1, T2, T3), §4.2 (T4: toprak, boru, hava)'),
  nm: 'J. H. Neher, M. H. McGrath, "The calculation of the temperature rise and load capability of cable systems", AIEE Trans. PAS-76, 1957',
  lv: N_('IEC 60364-5-52 tabloları 0,6/1 kV kablolar içindir; OG kablolarda IEC 60287 hesabı (ya da üretici/IEC 60502-2 verisi) gerekir'),
};

const MU = 1e-7; // μ0/4π
const PI = Math.PI;
const num = (v, d = NaN) => (v === '' || v == null || !isFinite(+v) ? d : +v);
const pos = (v, d = null) => { const x = num(v); return x > 0 ? x : d; };

// ---------------------------------------------------------------- malzeme verileri
/** İletken / metal ekran malzemeleri: ρ20 [Ω·m], α20 [1/K] (IEC 60287-1-1 Tablo 1) */
export const METALS = {
  Cu: { label: t('Bakır'), rho: 1.7241e-8, alpha: 3.93e-3 },
  Al: { label: t('Alüminyum'), rho: 2.8264e-8, alpha: 4.03e-3 },
  Pb: { label: t('Kurşun'), rho: 21.4e-8, alpha: 4.0e-3 },
  St: { label: t('Çelik'), rho: 13.8e-8, alpha: 4.5e-3 },
};
/** Yalıtım: θmax [°C], ε, tanδ (60287-1-1 Tablo 3), ρT [K·m/W] (60287-2-1 Tablo 1), Wd'nin dikkate alındığı en düşük U0 [kV] */
export const INSULATIONS = {
  XLPE: { label: t('XLPE (dolgusuz)'), theta: 90, eps: 2.5, tand: 0.004, rhoT: 3.5, u0Wd: 127 },
  XLPEF: { label: t('XLPE (dolgulu)'), theta: 90, eps: 3.0, tand: 0.008, rhoT: 3.5, u0Wd: 63.5 },
  EPR: { label: 'EPR', theta: 90, eps: 3.0, tand: 0.02, rhoT: 3.5, u0Wd: 63.5 },
  HEPR: { label: 'HEPR (105 °C)', theta: 105, eps: 3.0, tand: 0.02, rhoT: 3.5, u0Wd: 63.5 },
  PE: { label: 'PE (HD/LD)', theta: 70, eps: 2.3, tand: 0.001, rhoT: 3.5, u0Wd: 127 },
};
/** Dış kılıf / yatak malzemeleri: ρT [K·m/W] (60287-2-1 Tablo 1), güneş ışınımı soğurma katsayısı σ (Tablo 4) */
export const JACKETS = {
  PE: { label: 'PE', rhoT: 3.5, sigma: 0.4 },
  PVC: { label: 'PVC (> 3 kV)', rhoT: 6.0, sigma: 0.6 },
  PCP: { label: t('Polikloropren'), rhoT: 5.5, sigma: 0.8 },
  LSOH: { label: t('Halojensiz (LSOH) — PVC değeri kabulü'), rhoT: 6.0, sigma: 0.6 },
};
/** Boru (kanal) sabitleri U, V, Y (60287-2-1 Tablo 4) ve boru cidarı ısıl direnci ρd [K·m/W] */
export const DUCTS = {
  PE: { label: t('PE / PVC plastik boru'), U: 1.87, V: 0.312, Y: 0.0037, rho: 3.5 },
  PVC: { label: t('PVC boru (ρd = 6,0)'), U: 1.87, V: 0.312, Y: 0.0037, rho: 6.0 },
  EARTH: { label: t('Toprak (pişmiş kil) boru'), U: 1.87, V: 0.28, Y: 0.0036, rho: 1.2 },
  METAL: { label: t('Metal boru'), U: 5.2, V: 1.4, Y: 0.011, rho: 0 },
  FIBRE: { label: t('Lif boru (toprakta)'), U: 5.2, V: 0.91, Y: 0.010, rho: 4.8 },
  CEMENT: { label: t('Çimento esaslı boru (toprakta)'), U: 5.2, V: 1.1, Y: 0.011, rho: 2.0 },
};
/** Havada kablo ısı yayınım sabitleri Z, E, g (60287-2-1 Tablo 2; duvardan ≥ 0,5·De uzak, yatay) */
export const AIR = {
  single: { label: N_('Tek kablo'), Z: 0.21, E: 3.94, g: 0.60 },
  two: { label: N_('İki kablo bitişik (yatay)'), Z: 0.29, E: 2.35, g: 0.50 },
  trefoil: { label: N_('Üç kablo üçgen (trefoil)'), Z: 0.96, E: 1.25, g: 0.20 },
  flat: { label: N_('Üç kablo düz bitişik (yatay)'), Z: 0.62, E: 1.95, g: 0.25 },
};
export const FORMATIONS = { trefoil: N_('Üçgen (trefoil)'), flat: N_('Düz (yan yana)'), single: N_('Tek kablo (üç damarlı)') };
export const INSTALLS = { ground: N_('Doğrudan toprağa gömülü'), duct: N_('Toprakta boru içinde (her kablo ayrı boruda)'), air: N_('Havada (serbest, duvardan uzak)') };
export const BONDINGS = { both: N_('İki uçtan topraklı (dolaşan akım)'), single: N_('Tek noktadan / çapraz bağlı (dolaşan akım yok)') };

/** rateCable sonucunun T4 yöntem metni; tr = t (arayüz) ya da tOut (rapor) */
export function t4MethodText(r, tr = t) {
  if (!r?.T4method) return '';
  return tr(r.T4method, r.install === 'air' ? { label: r.T4parts?.label ? tr(r.T4parts.label) : undefined } : undefined);
}

// ---------------------------------------------------------------- iletken direnci, deri ve yakınlık etkisi
/** R′ [Ω/m] θ'da; R20 verilmişse (Ω/km, IEC 60228 en büyük değer) onu, yoksa ρ20/S kullanır */
export function conductorRdc({ S, mat = 'Cu', R20 = null, theta = 90 }) {
  const m = METALS[mat] || METALS.Cu;
  const r20 = pos(R20) ? R20 / 1000 : (pos(S) ? m.rho / (S * 1e-6) : NaN);
  return r20 * (1 + m.alpha * (theta - 20));
}
/** F(x) = x⁴/(192 + 0,8·x⁴) ve x > 2,8 için parçalı ifadeler (60287-1-1 §2.1.2 notu) */
export function skinF(x) {
  if (!(x > 0)) return 0;
  if (x <= 2.8) { const x4 = x ** 4; return x4 / (192 + 0.8 * x4); }
  if (x <= 3.8) return -0.136 - 0.0177 * x + 0.0563 * x * x;
  return 0.354 * x - 0.733;
}
/**
 * Deri ve yakınlık etkisi katsayıları.
 * @param {object} p {Rp (Ω/m, θ'da), f (Hz), ks, kp, dc (mm), s (mm, iletken eksenleri arası), proximity (false → yp = 0)}
 */
export function skinProximity({ Rp, f = 50, ks = 1, kp = 1, dc, s, proximity = true }) {
  const xs = Math.sqrt(8 * PI * f / Rp * 1e-7 * ks);
  const ys = skinF(xs);
  let yp = 0, xp = 0;
  if (proximity && pos(dc) && pos(s)) {
    xp = Math.sqrt(8 * PI * f / Rp * 1e-7 * kp);
    const Fp = xp <= 2.8 ? (xp ** 4) / (192 + 0.8 * xp ** 4) : skinF(xp);
    const r = dc / s;
    yp = Fp * r * r * (0.312 * r * r + 1.18 / (Fp + 0.27));
  }
  return { xs, ys, xp, yp };
}

/** Dielektrik kayıp Wd [W/m] ve kapasite C [F/m]; U0 kV, Di/dc mm */
export function dielectricLoss({ U0, f = 50, eps = 2.5, tand = 0.004, Di, dc }) {
  if (!(Di > dc && dc > 0 && U0 > 0)) return { C: 0, Wd: 0 };
  const C = eps / (18 * Math.log(Di / dc)) * 1e-9;
  const w = 2 * PI * f;
  return { C, Wd: w * C * (U0 * 1000) ** 2 * tand };
}

// ---------------------------------------------------------------- ekran / kılıf kayıpları
/**
 * Ekran kayıp katsayısı λ1 = λ1′ + λ1″.
 * @param {object} p {R (Ω/m, iletken a.a.), Rs (Ω/m, ekran θs'de), d (mm, ekran ortalama çapı), s (mm, eksenler arası),
 *   f, formation ('trefoil'|'flat'|'single'), bonding ('both'|'single'), tube (boru kılıf: girdap kaybı hesaplanır),
 *   ts (mm kılıf kalınlığı), Ds (mm kılıf dış çapı), rhoS (Ω·m, θs'de)}
 */
export function sheathLoss({ R, Rs, d, s, f = 50, formation = 'trefoil', bonding = 'both', tube = false, ts = 0, Ds = 0, rhoS = 0 }) {
  const w = 2 * PI * f;
  const out = { l1p: 0, l1pp: 0, X: null, cases: null };
  if (!(Rs > 0) || !(R > 0) || !(d > 0)) return { ...out, l1: 0 };
  if (formation === 'single' && !(s > 0)) return { ...out, l1: 0 };
  const X = 2 * w * MU * Math.log(2 * s / d);
  out.X = X;
  if (bonding === 'both') {
    if (formation === 'flat') {
      const Xm = 2 * w * MU * Math.log(2);
      const P = X + Xm, Q = X - Xm / 3;
      const a = Rs * Rs + P * P, b = Rs * Rs + Q * Q;
      // §2.3.1 c): dış kablolar ¾·P²/(Rs²+P²) + ¼·Q²/(Rs²+Q²) ± çapraz terim
      const base = 0.75 * P * P / a + 0.25 * Q * Q / b;
      const cross = (2 * Rs * P * Q * Xm) / (Math.sqrt(3) * a * b);
      const lead = (Rs / R) * (base + cross), lag = (Rs / R) * (base - cross), mid = (Rs / R) * (Q * Q / b);
      out.cases = { lead, lag, mid };
      out.l1p = Math.max(lead, lag, mid); // en çok kayıplı kablo (güvenli yan)
    } else {
      out.l1p = (Rs / R) / (1 + (Rs / X) ** 2);
    }
  } else if (tube && ts > 0 && Ds > 0 && rhoS > 0) {
    // girdap akımı (yalnız boru kılıf; tel ekranlarda ihmal edilir — §2.3.6 notu)
    const m = w / Rs * 1e-7;
    const r = d / (2 * s);
    let l0, D1 = 0, D2 = 0;
    if (formation === 'flat') { // orta kablo (en ağır λ0 değeri)
      l0 = 6 * (m * m / (1 + m * m)) * r * r;
      if (m > 0.1) D1 = 0.86 * m ** 3.08 * r ** (1.4 * m + 0.7);
    } else {
      l0 = 3 * (m * m / (1 + m * m)) * r * r;
      if (m > 0.1) D1 = (1.14 * m ** 2.45 + 0.33) * r ** (0.92 * m + 1.66);
    }
    const b1 = Math.sqrt(4 * PI * w / (1e7 * rhoS));
    const gs = 1 + (ts / Ds) ** 1.74 * (b1 * Ds * 1e-3 - 1.6);
    out.l1pp = (Rs / R) * (gs * l0 * (1 + D1 + D2) + (b1 * ts) ** 4 / 12e12);
    out.m = m; out.gs = gs;
  }
  return { ...out, l1: out.l1p + out.l1pp };
}

// ---------------------------------------------------------------- ısıl dirençler
/** Silindirik katman ısıl direnci ρ/2π·ln(1 + 2t/D) [K·m/W] (t, D mm) */
export const layerT = (rho, t, D) => (rho > 0 && t > 0 && D > 0 ? rho / (2 * PI) * Math.log(1 + 2 * t / D) : 0);
const acoshU = (u) => Math.log(u + Math.sqrt(Math.max(0, u * u - 1)));

/** Kablo eksen konumları [m] (x yatay, y derinlik); L grup ekseninin derinliği [m], s eksenler arası [m] */
export function cablePositions(formation, L, s) {
  if (formation === 'flat') return [[-s, L], [0, L], [s, L]];
  if (formation === 'trefoil') {
    const r = s / Math.sqrt(3); // ağırlık merkezine uzaklık; tepe yukarıda
    return [[0, L - r], [-s / 2, L + r / 2], [s / 2, L + r / 2]];
  }
  return [[0, L]];
}
/** Kennelly üst üste bindirme: p kablosu için Π d′pk/dpk */
export function mutualF(pos3, p) {
  let F = 1;
  const [xp, yp] = pos3[p];
  pos3.forEach(([x, y], k) => {
    if (k === p) return;
    const d = Math.hypot(x - xp, y - yp), d2 = Math.hypot(x - xp, y + yp);
    if (d > 0) F *= d2 / d;
  });
  return F;
}

/**
 * Toprakta dış ısıl direnç T4 [K·m/W].
 * @param {object} p {rho (K·m/W), L (m, grup ekseni derinliği), De (m, kablo ya da boru dış çapı), s (m, eksenler arası), formation,
 *   metallic: yüzey metal kılıflı/ekranlı kablo ya da metal boru (varsayılan). Metal olmayan bitişik borularda çevresel ısı iletimi
 *   yoktur: bitişik (1,5/π; 0,475…) bağıntıları yerine süperpozisyon (Kennelly) kullanılır — T4 büyür, akım düşer}
 * @returns {{T4, method, u, hottest}}
 */
export function t4Ground({ rho, L, De, s = De, formation = 'trefoil', metallic = true }) {
  const touching = metallic && !(s > De * 1.001);
  if (formation === 'single') { const u = 2 * L / De; return { T4: rho / (2 * PI) * acoshU(u), method: N_('tek kablo'), u }; }
  if (touching && formation === 'trefoil') { const u = 2 * L / De; return { T4: 1.5 / PI * rho * (Math.log(2 * u) - 0.630), method: N_('üçgen bitişik'), u, touching: true }; }
  if (touching && formation === 'flat') { const u = 2 * L / De; return { T4: rho * (0.475 * Math.log(2 * u) - 0.346), method: N_('düz bitişik (orta kablo)'), u, touching: true }; }
  // aralıklı: Kennelly, en sıcak kablo
  const P = cablePositions(formation, L, s);
  let best = null;
  P.forEach(([, y], p) => {
    const u = 2 * y / De;
    const T = rho / (2 * PI) * Math.log((u + Math.sqrt(u * u - 1)) * mutualF(P, p));
    if (!best || T > best.T4) best = { T4: T, u, hottest: p };
  });
  return { ...best, method: s > De * 1.001 ? N_('aralıklı (Kennelly)') : N_('bitişik, metal olmayan yüzey (Kennelly)') };
}

/**
 * Sürekli akım bağıntısı (60287-1-1 §1.4.1.1; güneş terimi §1.4.1.2): kayıp katsayıları ve ısıl dirençlerden I [A].
 * @param {object} p {dTheta (K), R (Ω/m), Wd (W/m), T1…T4 (K·m/W), n, lambda1, lambda2, sun (σ·De*·H, W/m; havada güneşli)}
 */
export function currentFromLosses({ dTheta, R, Wd = 0, T1 = 0, T2 = 0, T3 = 0, T4 = 0, n = 1, lambda1 = 0, lambda2 = 0, sun = 0 }) {
  const numr = dTheta - Wd * (0.5 * T1 + n * (T2 + T3 + T4)) - sun * T4;
  const den = R * T1 + n * R * (1 + lambda1) * T2 + n * R * (1 + lambda1 + lambda2) * (T3 + T4);
  return numr > 0 && den > 0 ? Math.sqrt(numr / den) : 0;
}

// ---------------------------------------------------------------- yapı → geometri
/**
 * Kablo yapısından boyutlar (mm) ve ekran direnci.
 * Yapı alanları: {cores (1|3), mat, S (mm²), dc (mm), R20 (Ω/km), ks, kp, ins, ti (mm, iç+dış yarı iletken dahil yalıtım),
 *   screen: {mat, type: 'wire'|'tape'|'tube', A (mm², tel ekran kesiti), Rs20 (Ω/km), t (mm, eşdeğer kalınlık / tel çapı)},
 *   t2 (mm yatak, zırhlıysa), armour: {t (mm), lambda2}, t3 (mm dış kılıf), jacket, De (mm, dış çap — verilirse esas),
 *   U0, U (kV)}
 */
export function geometry(c) {
  const dc = num(c.dc);
  const ti = num(c.ti);
  const Di = dc + 2 * ti; // yalıtım (dış yarı iletken dahil) üzeri
  const sc = c.screen || {};
  const tsc = pos(sc.t, 0.8);
  const Dsc = Di + 2 * tsc; // ekran dış çapı
  const dmean = Di + tsc; // ekran ortalama çapı
  const sm = METALS[sc.mat] || METALS.Cu;
  const Rs20 = pos(sc.Rs20) ? sc.Rs20 / 1000 : (pos(sc.A) ? sm.rho / (sc.A * 1e-6) : (sc.type === 'tube' ? sm.rho / (PI * dmean * tsc * 1e-6) : null));
  const three = +c.cores === 3;
  const t2 = Math.max(0, num(c.t2, 0));
  const ta = Math.max(0, num(c.armour?.t, 0));
  // üç damarlı: damarlar üçgen bitişik; çevreleyen çap 2,155·Ddamar (= (1 + 2/√3)·Ddamar)
  const Dcore = Dsc;
  const Dlaid = three ? (1 + 2 / Math.sqrt(3)) * Dcore : Dsc;
  const Dbed = Dlaid + 2 * t2; // yatak (üç damarlıda dolgu + yatak) dışı
  const Da = Dbed + 2 * ta;
  let t3 = num(c.t3, NaN);
  let De = num(c.De, NaN);
  if (!(De > 0)) De = Da + 2 * (t3 > 0 ? t3 : 0);
  if (!(t3 > 0)) t3 = Math.max(0, (De - Da) / 2);
  return { dc, ti, Di, tsc, Dsc, dmean, Rs20, alphaS: sm.alpha, rhoS20: sm.rho, three, t2, ta, Dcore, Dlaid, Dbed, Da, t3, De, tube: sc.type === 'tube' };
}

const DOLU_PAY = 1.1;
/** Yapı doğrulaması: hata listesi */
export function validateCable(c) {
  const e = [];
  if (!(num(c?.S) > 0)) e.push(t('İletken kesiti (S) girilmeli'));
  if (!(num(c?.dc) > 0)) e.push(t('İletken çapı (dc) girilmeli'));
  if (!(num(c?.ti) > 0)) e.push(t('Yalıtım kalınlığı (ti) girilmeli'));
  if (!(num(c?.U0) > 0)) e.push('U0 (kV) girilmeli');
  const g = c && num(c.dc) > 0 && num(c.ti) > 0 ? geometry(c) : null;
  if (g && num(c.De) > 0 && num(c.De) < g.Da - 1e-6) e.push(t('Dış çap De ({De} mm) iç katmanların toplamından ({Da} mm) küçük', { De: c.De, Da: g.Da.toFixed(1) }));
  // Kesit ve direnç çapla bağdaşmalı: dc çaplı dolu daireden büyük kesit, onun direncinden küçük R20 olanaksızdır. Anma kesiti gerçek alandan biraz
  // büyük olabilir (sıkıştırılmış iletkende birkaç %): DOLU_PAY kadar pay tanınır (program ölçütü, standart değeri değildir)
  if (num(c?.dc) > 0) {
    const A = (PI * num(c.dc) ** 2) / 4, Rmin = (METALS[c.mat === 'Al' ? 'Al' : 'Cu'].rho / (A * 1e-6)) * 1000, nf = (v, d) => v.toLocaleString(numLocale(), { maximumFractionDigits: d });
    if (num(c.S) > A * DOLU_PAY) e.push(t('Kesit S = {S} mm² olanaksız: {dc} mm çaplı iletkenin dolu alanı {A} mm²', { S: nf(num(c.S), 1), dc: nf(num(c.dc), 2), A: nf(A, 1) }));
    if (num(c.R20) > 0 && num(c.R20) < Rmin / DOLU_PAY) e.push(t('R20 = {R} Ω/km olanaksız: {dc} mm çaplı dolu iletkenin direnci {Rmin} Ω/km', { R: nf(num(c.R20), 5), dc: nf(num(c.dc), 2), Rmin: nf(Rmin, 5) }));
  }
  if (g && !(g.Rs20 > 0)) e.push(t('Metal ekran direnci ya da kesiti girilmeli (Rs20 veya A)'));
  // yazılmış olanaksız değer öntanımlıya dönmez: ks = −1 ya da R20 = 1e-9 akım kapasitesini yükseltirdi. Yukarıda istenen alanların yalnız üst sınırı burada
  const bos = { bos: true }, poz = { bos: true, acik: true }, ust = (v) => (pos(v) ? v : ''), sc = c?.screen || {};
  e.push(...alanDenetimi([
    [ust(c?.S), t('Kesit S'), 0, 5000, bos], [ust(c?.dc), t('İletken çapı dc'), 0, 200, bos], [ust(c?.ti), t('Yalıtım kalınlığı ti (yarı iletkenler dahil)'), 0, 100, bos], [ust(c?.U0), 'U0', 0, 500, bos], [c?.U, 'U', 0, 1000, poz],
    [c?.R20, 'R20 (IEC 60228)', 1e-3, 1000, bos], [c?.ks, 'ks', 0, 2, bos], [c?.kp, 'kp', 0, 2, bos],
    [sc.A, `${t('Ekran kesiti A / kalınlık t')} [A]`, 0, 5000, poz], [sc.t, `${t('Ekran kesiti A / kalınlık t')} [t]`, 0, 50, { acik: true }], [sc.Rs20, t('Ekran R20 (boş: A\'dan)'), 0, 1e4, poz],
    [c?.t2, `${t('Yatak t2 / dış kılıf t3')} [t2]`, 0, 100, bos], [c?.t3, `${t('Yatak t2 / dış kılıf t3')} [t3]`, 0, 100, { bos: pos(c?.De) != null }], [c?.De, t('Dış çap De (boş: hesap)'), 0, 1000, poz],
    [c?.armour?.t, `${t('Zırh t / λ2 (elle)')} [t]`, 0, 100, bos], [c?.armour?.lambda2, `${t('Zırh t / λ2 (elle)')} [λ2]`, 0, 10, bos],
  ]));
  return e;
}

// ---------------------------------------------------------------- ana hesap
export const DEFAULT_INSTALL = {
  install: 'ground', formation: 'trefoil', bonding: 'both', L: 1.0, s: 0, rhoSoil: 1.0, theta0: 20, f: 50,
  duct: 'PE', ductDi: 0, ductDo: 0, sun: false, H: 1000, air: '', wd: 'auto', thetaMax: null, Iload: null,
};

function buildCtx(cable, inst0) {
  const inst = { ...DEFAULT_INSTALL, ...(inst0 || {}) };
  const errors = validateCable(cable);
  const g = errors.length ? null : geometry(cable);
  const ins = INSULATIONS[cable.ins] || INSULATIONS.XLPE;
  const jk = JACKETS[cable.jacket] || JACKETS.PE;
  const f = pos(inst.f, 50);
  const three = g?.three;
  const formation = three ? 'single' : (FORMATIONS[inst.formation] && inst.formation !== 'single' ? inst.formation : 'trefoil');
  // yazılmış geçersiz değer ve silinmiş ortam sıcaklığı öntanımlıya dönmez: akım kapasitesi iyimser çıkardı
  const thetaMax = inst.thetaMax === '' || inst.thetaMax == null ? ins.theta : num(inst.thetaMax);
  const theta0 = inst.theta0 === undefined ? 20 : num(inst.theta0);
  if (!Number.isFinite(theta0)) errors.push(t('Ortam sıcaklığı θ0 (°C) girilmeli'));
  else if (theta0 < -90) errors.push(t('Ortam sıcaklığı θ0 = {v} °C gerçekçi değil', { v: theta0 }));
  else
  if (!(thetaMax > theta0)) errors.push(t('İletken en yüksek sıcaklığı ortam sıcaklığından büyük olmalı'));
  const install = INSTALLS[inst.install] ? inst.install : 'ground', toprak = install !== 'air', poz = { bos: true, acik: true };
  errors.push(...alanDenetimi([
    [inst.f, t('Frekans'), 0, 1000, { acik: true }], [inst.s, t('Eksenler arası s (boş: bitişik)'), 0, 1e4, { bos: true }], [inst.thetaMax ?? '', t('İletken θmax (boş: yalıtım)'), -90, 400, { bos: true }],
    ...(toprak ? [[pos(inst.L) ?? '', t('Derinlik L (grup ekseni)'), 0, 50, poz], [pos(inst.rhoSoil) ?? '', t('Toprak ısıl direnci ρ'), 0.05, 20, poz]] : []),
    ...(install === 'duct' ? [[inst.ductDi, `${t('Boru iç / dış çap')} [Di]`, 0, 5000, { bos: true }], [inst.ductDo, `${t('Boru iç / dış çap')} [Do]`, 0, 5000, { bos: true }]] : []),
  ]));
  const ductErrors = [];
  if (g && install === 'duct') {
    const { Di } = ductDims({ g, inst }), di = num(inst.ductDi, 0), dOut = num(inst.ductDo, 0);
    if (di !== 0 && !(di > g.De)) ductErrors.push(t('Boru iç çapı {Di} mm kablo dış çapından ({De} mm) büyük olmalı', { Di: di, De: g.De.toFixed(1) }));
    else if (dOut !== 0 && !(dOut > Di)) ductErrors.push(t('Boru dış çapı {Do} mm iç çaptan ({Di} mm) büyük olmalı', { Do: dOut, Di }));
    errors.push(...ductErrors);
  }
  // yazılmış, kablo / boru çapından küçük eksen aralığı olanaksızdır; yalnız boş alan bitişik demektir. Pay: ekranda 0,1 mm'ye yuvarlanan çap yazılabilir
  const sIn = three ? null : pos(inst.s, null);
  if (g && sIn != null) {
    const Dx = install === 'duct' && !ductErrors.length ? ductDims({ g, inst }) : null;
    if (sIn < g.De - 0.05) errors.push(t('Eksenler arası s = {s} mm olanaksız: kablo dış çapından ({min} mm) küçük — birimi (mm) denetleyin; bitişik diziliş için alanı boş bırakın', { s: sIn, min: g.De.toFixed(1) }));
    else if (Dx && sIn < Dx.Do - 0.05) { errors.push(t('Eksenler arası s = {s} mm olanaksız: boru dış çapından ({min} mm) küçük — birimi (mm) denetleyin; bitişik diziliş için alanı boş bırakın', { s: sIn, min: Dx.Do.toFixed(1) })); if (Dx.assumed) errors.push(t('Boru çapı girilmedi: Di = {Di} mm, Do = {Do} mm kabul edildi', { Di: Dx.Di, Do: Dx.Do })); }
  }
  if (install !== 'air' && !(num(inst.L) > 0)) errors.push(t('Gömme derinliği L (m) girilmeli'));
  if (install !== 'air' && !(num(inst.rhoSoil) > 0)) errors.push(t('Toprak ısıl direnci ρ (K·m/W) girilmeli'));
  if (g && install !== 'air' && num(inst.L) > 0) {
    // u = 2L/De > 1 olmalı (T4 ifadeleri, 60287-2-1 §4.2); boruda boru dış yarıçapı esas (ductDims kabulü)
    const Dod = install === 'duct' ? ductDims({ g, inst }).Do : g.De;
    const rMm = Math.max(g.De, Dod) / 2;
    if (!(num(inst.L) * 1000 > rMm)) errors.push(t('Gömme derinliği L ({L} m) kablo/boru yarıçapından ({rMm} mm) büyük olmalı — birim (m) denetlenmeli', { L: inst.L, rMm: rMm.toFixed(1) }));
    else if (formation === 'trefoil') {
      // L grup ekseninin derinliğidir: tepe kablo s/√3 daha yukarıdadır ve o da bütünüyle toprak altında kalmalı (yoksa u < 1, T4 tanımsız)
      const top = Math.max(spacingMm({ g, inst, install }), 2 * rMm) / Math.sqrt(3);
      if (!(num(inst.L) * 1000 - top > rMm)) errors.push(t('Üçgen dizilişte tepe kablo toprak yüzeyinin üstünde kalıyor: L ({L} m) en az {min} mm olmalı (s/√3 + yarıçap)', { L: inst.L, min: (top + rMm).toFixed(0) }));
    }
  }
  return { inst, g, ins, jk, f, three, formation, thetaMax, theta0, install, errors, ductErrors };
}

/** Eksenler arası uzaklık (mm): girilmemişse bitişik (kablo dış çapı ya da boru dış çapı) */
function spacingMm(ctx) {
  const { g, inst, install } = ctx;
  const base = install === 'duct' ? Math.max(g.De, ductDims(ctx).Do) : g.De; // boru çapı kabul edilse de eksen aralığı boru dış çapıdır (λ1, yp)
  const s = pos(inst.s, 0);
  return s > 0 ? Math.max(s, base) : base;
}

/** Boru boyutları (mm): girilmemişse Di = 1,5·De, Do = 1,15·Di (kabul) */
function ductDims(ctx) {
  const Di = pos(ctx.inst.ductDi, 0) > ctx.g.De ? +ctx.inst.ductDi : Math.ceil(1.5 * ctx.g.De);
  const Do = pos(ctx.inst.ductDo, 0) > Di ? +ctx.inst.ductDo : Math.ceil(1.15 * Di);
  return { Di, Do, assumed: !(pos(ctx.inst.ductDi, 0) > ctx.g.De) };
}

/**
 * IEC 60287 sürekli akım taşıma kapasitesi.
 * @param {object} cable kablo yapısı (bkz. geometry)
 * @param {object} inst kurulum {install, formation, bonding, L (m), s (mm), rhoSoil, theta0, f, duct, ductDi, ductDo, sun, H, wd, thetaMax}
 * @returns {object} {ok, I, R, Rdc, ys, yp, Wd, Wc, lambda1, lambda2, T1, T2, T3, T4, T4parts, thetaS, thetaE, warnings, errors, ...}
 */
export function rateCable(cable, inst = {}) {
  const ctx = buildCtx(cable, inst);
  if (ctx.errors.length) return { ok: false, errors: ctx.errors, warnings: ctx.ductErrors };
  const { g, ins, jk, f, three, formation, thetaMax, theta0, install } = ctx;
  const warnings = [];
  const n = three ? 3 : 1;
  const w = 2 * PI * f;
  const mat = cable.mat === 'Al' ? 'Al' : 'Cu';
  // iletken direnci θmax'ta
  const Rdc = conductorRdc({ S: +cable.S, mat, R20: cable.R20, theta: thetaMax });
  if (!(pos(cable.R20) > 0)) warnings.push(t('R20 girilmedi: iletken direnci ρ/S ile hesaplandı; IEC 60228 değeri daha büyüktür, akım kapasitesi gerçekte daha küçük olur'));
  const sMm = three ? g.Dcore : spacingMm(ctx); // iletken eksenleri arası (yakınlık etkisi ve λ1)
  const sp = skinProximity({ Rp: Rdc, f, ks: num(cable.ks, 1), kp: num(cable.kp, 1), dc: g.dc, s: sMm, proximity: true });
  const R = Rdc * (1 + sp.ys + sp.yp);
  // dielektrik kayıp
  const dl = dielectricLoss({ U0: +cable.U0, f, eps: num(cable.eps, ins.eps), tand: num(cable.tand, ins.tand), Di: g.Di, dc: g.dc });
  const wdMode = ctx.inst.wd === 'on' ? true : ctx.inst.wd === 'off' ? false : +cable.U0 >= ins.u0Wd;
  const Wd = wdMode ? dl.Wd : 0;
  // ısıl dirençler (kullanıcı geçersiz kılabilir)
  const ov = cable.Tover || {};
  const T1 = pos(ov.T1) ?? layerT(num(cable.rhoIns, ins.rhoT), g.ti, g.dc);
  // üç damarlı: dolgu + yatak katmanı (silindirik kabuk yaklaşımı, tüm kablo için) — yaklaşık
  let T2 = pos(ov.T2, null);
  if (T2 == null) {
    if (three) T2 = g.Dbed > g.Dlaid ? (jk.rhoT / (2 * PI)) * Math.log(g.Dbed / g.Dlaid) : 0;
    else T2 = layerT(jk.rhoT, g.t2, g.Dsc);
  }
  const T3raw = pos(ov.T3) ?? layerT(jk.rhoT, g.t3, g.Da);
  // toprağa gömülü bitişik üçgende metal ekranın üstündeki dış kılıf ısıyı çevresinin yalnız bir bölümünden verir: T3 × 1,6 (60287-2-1)
  const T3k = install === 'ground' && formation === 'trefoil' && !three && !(sMm > g.De * 1.001) && !(pos(ov.T3) > 0) ? 1.6 : 1;
  const T3 = T3k * T3raw;
  const lambda2 = Math.max(0, num(cable.armour?.lambda2, 0));
  if (three && !(pos(ov.T2) > 0)) warnings.push(t('Üç damarlı kabloda dolgu/yatak ısıl direnci (T2) silindirik kabuk yaklaşımıyla hesaplandı (IEC 60287-2-1 geometrik çarpanı yerine) — üretici değeri varsa T2 alanına girin'));
  // ekran direnci
  const RsAt = (th) => g.Rs20 * (1 + g.alphaS * (th - 20));
  const De = g.De / 1000; // m
  const Dx = install === 'duct' ? ductDims(ctx) : null;
  // T4 (havada sıcaklığa bağlı; yinelemede)
  let T4parts = null, T4 = 0, T4meta = null;
  const groundT4 = (Dm) => t4Ground({ rho: +ctx.inst.rhoSoil, L: +ctx.inst.L, De: Dm, s: (three ? Dm * 1000 : Math.max(sMm, Dm * 1000)) / 1000, formation, metallic: install !== 'duct' || ctx.inst.duct === 'METAL' });
  if (install === 'ground') { T4meta = groundT4(De); T4 = T4meta.T4; }
  const airK = AIR[ctx.inst.air] || (formation === 'trefoil' ? AIR.trefoil : formation === 'flat' ? (sMm >= 2 * g.De ? AIR.single : AIR.flat) : AIR.single);
  // yineleme: θs (ekran sıcaklığı), boru içi ortalama θm, havada yüzey sıcaklık farkı Δθs
  let thetaS = thetaMax - 10, thetaM = theta0 + 20, dTs = 10, I = 0, sl = null;
  let iter = 0, conv = false;
  const sun = install === 'air' && !!ctx.inst.sun;
  const sigma = num(cable.sigma, jk.sigma), Hsun = pos(ctx.inst.H, 1000);
  for (; iter < 200; iter++) {
    const Rs = RsAt(thetaS);
    sl = sheathLoss({ R, Rs, d: g.dmean, s: three ? g.Dcore : sMm, f, formation: three ? 'trefoil' : formation, bonding: three ? 'both' : ctx.inst.bonding, tube: g.tube, ts: g.tsc, Ds: g.Dsc, rhoS: g.rhoS20 * (1 + g.alphaS * (thetaS - 20)) });
    const l1 = sl.l1;
    if (install === 'duct') {
      const D = DUCTS[ctx.inst.duct] || DUCTS.PE;
      const t4a = D.U / (1 + 0.1 * (D.V + D.Y * thetaM) * g.De);
      const t4b = D.rho > 0 ? D.rho / (2 * PI) * Math.log(Dx.Do / Dx.Di) : 0;
      const gm = groundT4(Dx.Do / 1000);
      T4parts = { T4a: t4a, T4b: t4b, T4c: gm.T4, method: gm.method, D: D.label };
      T4meta = gm;
      T4 = t4a + t4b + gm.T4;
    } else if (install === 'air') {
      const h = airK.Z / De ** airK.g + airK.E;
      T4 = 1 / (PI * De * h * Math.max(dTs, 1e-6) ** 0.25);
      T4parts = { h, Z: airK.Z, E: airK.E, g: airK.g, label: airK.label };
    }
    I = currentFromLosses({ dTheta: thetaMax - theta0, R, Wd, T1, T2, T3, T4, n, lambda1: l1, lambda2, sun: sun ? sigma * De * Hsun : 0 });
    const Wc = I * I * R;
    const thS2 = thetaMax - (Wc + 0.5 * Wd) * T1;
    const Wtot = n * (Wc * (1 + l1 + lambda2) + Wd);
    const dTs2 = (Wtot + (sun ? sigma * De * Hsun : 0)) * T4; // yüzey sıcaklık artışı (havada)
    let thM2 = thetaM;
    if (install === 'duct') thM2 = theta0 + Wtot * (T4parts.T4b + T4parts.T4c) + 0.5 * Wtot * T4parts.T4a;
    const dlt = Math.max(Math.abs(thS2 - thetaS), install === 'air' ? Math.abs(dTs2 - dTs) : 0, install === 'duct' ? Math.abs(thM2 - thetaM) : 0);
    thetaS = thS2; dTs = Math.max(dTs2, 1e-3); thetaM = thM2;
    if (dlt < 1e-4 && iter > 1) { conv = true; break; }
  }
  if (!conv) warnings.push(t('Yineleme tam yakınsamadı — sonuçları denetleyin'));
  if (!(I > 0)) warnings.push(t('Kayıp terimleri izin verilen sıcaklık artışını aşıyor: akım taşıma kapasitesi sıfır'));
  const Wc = I * I * R;
  const l1 = sl.l1;
  // bitişik dizilişin kısaltılmış T4 bağıntılarının geçerlilik sınırı (60287-2-1): üçgen u ≥ 4, düz u ≥ 5
  const uMin = T4meta?.touching ? (formation === 'flat' ? 5 : 4) : 0;
  if (uMin && T4meta.u < uMin) warnings.push(t('Sığ gömme: u = 2L/De = {u} < {min}, bitişik dizilişin T4 bağıntısının geçerlilik aralığı dışında — sonuç yaklaşıktır, derinliği artırın ya da ayrıntılı hesap yapın', { u: T4meta.u.toFixed(2), min: uMin }));
  if (install === 'duct' && Dx.assumed) warnings.push(t('Boru çapı girilmedi: Di = {Di} mm, Do = {Do} mm kabul edildi', { Di: Dx.Di, Do: Dx.Do }));
  if (!three && formation === 'flat' && ctx.inst.bonding === 'both') warnings.push(t('Düz dizilişte iki uçtan topraklı ekran: λ1 en kayıplı kablonun (dış, geride kalan faz) değeri alındı, T4 orta kablonun (güvenli yan)'));
  if (sp.xs > 2.8) warnings.push(t('xs = {xs} > 2,8: büyük kesit — bölümlü (Milliken) iletken için ks/kp değerlerini üreticiden alın', { xs: sp.xs.toFixed(2) }));
  const out = {
    ok: true, errors: [], warnings, assumptions: assumedInputs(cable, inst, { f, thetaMax, theta0, install, three, sMm, De: g.De }), inst: ctx.inst, I, n, f, thetaMax, thetaIns: ins.theta, theta0, install, formation, bonding: three ? 'both' : ctx.inst.bonding,
    Rdc, R, ys: sp.ys, yp: sp.yp, xs: sp.xs, xp: sp.xp, C: dl.C, WdCalc: dl.Wd, Wd, wdIncluded: wdMode, Wc,
    Ws: Wc * l1, Wa: Wc * lambda2, Wtot: n * (Wc * (1 + l1 + lambda2) + Wd),
    lambda1: l1, lambda1p: sl.l1p, lambda1pp: sl.l1pp, lambda1Cases: sl.cases, X: sl.X, Rs: RsAt(thetaS), lambda2,
    T1, T2, T3, T3raw, T3k, T4, T4parts, T4method: T4meta?.method || (install === 'air' ? N_('havada: {label}') : ''), u: T4meta?.u ?? null,
    thetaS, thetaE: theta0 + (n * (Wc * (1 + l1 + lambda2) + Wd) + (sun ? sigma * De * Hsun : 0)) * T4,
    geom: g, spacing: sMm, duct: Dx, iterations: iter + 1, sun, refs: REFS,
  };
  return out;
}

/** Boş bırakılan ve hesabın kabul ettiği değerlerle doldurulan alanlar: sonuçta adıyla yazılır (boru çapı kendi uyarısında) */
function assumedInputs(c, inst, { f, thetaMax, theta0, install, three, sMm, De }) {
  const out = [], bos = (v) => v == null || String(v).trim() === '', nf = (v, d = 2) => (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }), add = (v, text) => { if (bos(v)) out.push(text); };
  add(c.R20, t('R20 girilmedi, ρ20/S = {v} Ω/km', { v: nf(conductorRdc({ S: +c.S, mat: c.mat === 'Al' ? 'Al' : 'Cu', theta: 20 }) * 1000, 4) }));
  add(inst.theta0, t('ortam sıcaklığı θ0 girilmedi, {v} °C', { v: nf(theta0) })); add(inst.f, t('frekans girilmedi, {v} Hz', { v: nf(f) })); add(inst.thetaMax, t('θmax girilmedi, yalıtımdan {v} °C', { v: nf(thetaMax) }));
  if (install !== 'air') { add(inst.L, t('gömme derinliği girilmedi, {v} m', { v: nf(DEFAULT_INSTALL.L) })); add(inst.rhoSoil, t('toprak ısıl direnci girilmedi, {v} K·m/W', { v: nf(DEFAULT_INSTALL.rhoSoil) })); }
  if (bos(c.ks) || bos(c.kp)) out.push(t('ks / kp girilmedi, 1'));
  if (!three && !(+inst.s > 0)) out.push(t('eksen aralığı girilmedi, bitişik ({v} mm)', { v: nf(sMm, 1) }));
  if (!(+c.De > 0)) out.push(t('dış çap girilmedi, katmanlardan {v} mm', { v: nf(De, 1) }));
  return out;
}

/**
 * Verilen yük akımında iletken sıcaklığı (θmax bisection; R(θ) ve λ1(θs) tutarlı).
 * @returns {number|null} θc [°C]
 */
export function conductorTemperature(cable, inst, Iload) {
  const I0 = pos(Iload);
  if (!I0) return null;
  const at = (th) => rateCable(cable, { ...inst, thetaMax: th });
  const lo0 = num(inst?.theta0, 20) + 0.01;
  let lo = lo0, hi = 400;
  const rh = at(hi);
  if (!rh.ok || rh.I < I0) return null;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    const r = at(mid);
    if (!r.ok) return null;
    if (r.I < I0) lo = mid; else hi = mid;
    if (hi - lo < 1e-3) break;
  }
  return (lo + hi) / 2;
}

// ---------------------------------------------------------------- Neher-McGrath karşılaştırması
/**
 * Neher-McGrath (1957) yöntemi: aynı iç dirençler, toprak ısıl direnci yük kayıp katsayısı (LF) ve Kennelly karşılıklı
 * ısınma çarpanı F ile. Yalnız toprak / boru kurulumu.
 * @param {object} base rateCable sonucu (iç dirençler, λ, Wd buradan alınır)
 * @param {object} opts {LF (0…1, kayıp yük katsayısı; varsayılan 1), delta (m²/h toprak ısıl yayınımı; varsayılan 0,0018), rho, L}
 */
/** Kayıp yük katsayısı alanının denetimi (alanDenetimi satırı) */
export const lfAlan = (LF) => [[LF, t('N-M kayıp yük katsayısı LF'), 0, 1, { bos: true, acik: true }]];
export function neherMcGrath(base, opts = {}) {
  if (!base?.ok || base.install === 'air') return null;
  if (alanDenetimi(lfAlan(opts.LF)).length) return null; // 0,01'e çekilen LF akımı büyütürdü
  const LF = Math.max(0.01, num(opts.LF, 1));
  const delta = pos(opts.delta, 0.0018);
  const rho = pos(opts.rho, null), L = pos(opts.L, null);
  if (!rho || !L) return null;
  const Dm = (base.install === 'duct' ? base.duct.Do : base.geom.De) / 1000; // m
  const s = (base.formation === 'single' ? Dm * 1000 : Math.max(base.spacing, Dm * 1000)) / 1000;
  const P = cablePositions(base.formation, L, s);
  const Dx = 1.02 * Math.sqrt(delta * 24);
  let worst = null;
  P.forEach(([, y], p) => {
    const F = mutualF(P, p);
    const ReLF = (x) => (Dx > Dm ? rho / (2 * PI) * (Math.log(Dx / Dm) + x * Math.log(4 * y * F / Dx)) : rho / (2 * PI) * Math.log(4 * y * F / Dm));
    const Re = ReLF(LF), Re1 = ReLF(1);
    if (!worst || Re > worst.Re) worst = { Re, Re1, F, p };
  });
  const extra = base.install === 'duct' ? (base.T4parts.T4a + base.T4parts.T4b) : 0;
  const { n, R, lambda1: l1, lambda2: l2, T1, T2, Wd } = base;
  const T3 = base.T3raw ?? base.T3; // 1,6 çarpanı 60287'nin bitişik üçgen T4 bağıntısına aittir; Neher-McGrath'ta uygulanmaz
  const Te = extra + worst.Re, Te1 = extra + worst.Re1;
  const dTd = Wd * (0.5 * T1 + n * (T2 + T3 + Te1));
  const den = R * (T1 + n * (1 + l1) * T2 + n * (1 + l1 + l2) * (T3 + Te));
  const numr = base.thetaMax - base.theta0 - dTd;
  const I = numr > 0 ? Math.sqrt(numr / den) : 0;
  return { I, LF, Dx, F: worst.F, Re: worst.Re, Re1: worst.Re1, Te, dTd, diffPct: base.I > 0 ? (I / base.I - 1) * 100 : null, ref: REFS.nm };
}

// ---------------------------------------------------------------- OG koruma: IEC 60364 tablosu uyarısı
/** Kablo adından anma gerilimi U0/U (kV): '12/20 kV', '18/30kV', 'N2XSY … 6/10' → {U0, U}; bulunamazsa null */
export function cableVoltage(name) {
  const s = String(name || '');
  const m = s.match(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)\s*(?:\(\s*\d+(?:[.,]\d+)?\s*\))?\s*kV/i) || s.match(/\b(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)\b(?!\s*(?:mm|V\b))/);
  if (!m) return null;
  const U0 = +m[1].replace(',', '.'), U = +m[2].replace(',', '.');
  if (!(U0 > 0 && U > U0 && U <= 500 && U / U0 > 1.5 && U / U0 < 1.9)) return null; // U = √3·U0 kalıbı (ör. 0,6/1; 12/20)
  // birimsiz yazımda (ör. 'N2XSY 1x240 12/20') yalnız OG aralığı (U ≤ 45) kabul; '300/500', '450/750' gibi AG volt değerleri kV sanılmasın
  if (!/kV/i.test(m[0]) && U > 45) return null;
  return { U0, U };
}
/** OG kablo tipi adı (ekranlı tek damarlı XLPE kalıpları): N2XSY, NA2XS(F)2Y, N2XSEY, NA2XSEYRGY … */
export const MV_TYPE_RE = /\bN?A?2XS/i;

/**
 * IEC 60364-5-52 tablosunun OG kabloya uygulanıp uygulanmadığını denetler.
 * @param {object} p {U (V, devre/pano hat gerilimi), cable (ad), usesTable (Iz tablo değerinden mi)}
 * @returns {null|{code, message, reason}}
 */
export function mvTableGuard({ U, cable, usesTable = true }) {
  if (!usesTable) return null;
  const Uv = num(U, NaN);
  const cv = cableVoltage(cable);
  let reason = null;
  if (Uv > 1000) reason = t('hat gerilimi {Uv} V > 1 kV', { Uv: Uv.toLocaleString(numLocale()) });
  else if (cv && cv.U > 1) reason = t('kablo anma gerilimi {U0}/{U} kV', { U0: (+cv.U0).toLocaleString(numLocale()), U: (+cv.U).toLocaleString(numLocale()) });
  else if (MV_TYPE_RE.test(String(cable || ''))) reason = t('{cable} OG kablo tipi', { cable: String(cable).split(/\s+/)[0] });
  if (!reason) return null;
  return { code: 'OG.AMPASITE', reason, message: t('OG kablosu ({reason}) için IEC 60364-5-52 akım tablosu kullanılmış — geçersiz; IEC 60287 hesabı yapın (OGKABLO)', { reason }) };
}
