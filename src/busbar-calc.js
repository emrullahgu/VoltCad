// Rijit bara kısa devre kuvvetleri ve mekanik gerilme — IEC 60865-1:2011 madde 5 (rijit iletkenler) yaklaşımı.
// Saf mantık, DOM yok. Arayüz: src/ext/busbar.js (BARAKUVVET) · Testler: tests/busbar60865.test.js · Belge: docs/features/busbar.md
// Kaynak plan: docs/arastirma/2026-12-02-dalga-3-plani.md "busbar"; SIMARIS/EPLAN araştırması §5.3 S26; diğer araçlar §8.3.
//
// Standart metni ve tabloları GÖMÜLMEZ. Aşağıdaki bağıntılar elektromanyetik kuvvet ve kiriş teorisinden yeniden türetilmiştir;
// madde numaraları yalnız başvuru içindir. Katsayı tablolarının (Tablo 3 α/β/γ, Şekil 4 Vσ/Vr/VF eğrileri) yerine:
//   - α (mesnet tepki payı) ve γ (doğal frekans katsayısı) kiriş teorisinden hesaplanır (kendi türetmemiz, aşağıda),
//   - β (eğilme momenti oranı) "elastik" (eğilme gerilmesi için güvenli taraf) ya da "plastik göçme" esasına göre verilir; mesnet kuvveti sınırında hep plastik,
//   - Vσ, VF tek serbestlik dereceli (SDOF) dinamik modelin sayısal çözümünden bulunur (program hesabı).
// Kullanıcı lisanslı standarttaki değerleri elle girebilir (alpha/beta/gamma/Vsigma/VF alanları) — elle değer her zaman önceliklidir.
//
// Kuvvetler (μ0 = 4π·10⁻⁷ H/m, ip [A], l [m], am [m]):
//   Üç fazlı, orta iletken:   Fm3 = (μ0/2π)·(√3/2)·ip3²·l/am                       (IEC 60865-1 eş. 1)
//   İki fazlı:                Fm2 = (μ0/2π)·ip2²·l/am                              (IEC 60865-1 eş. 2)
//   Alt iletken (n paralel):  Fs  = (μ0/2π)·(ip/n)²·ls/as,   1/as = Σ k1i/a1i        (IEC 60865-1 eş. 3–4)
// Etkin aralık am, as: dikdörtgen kesitli iletkenlerde akım kesite düzgün dağılmış kabul edilerek kuvvetin tam integrali alınır
// (rectForceX). am = 1/Fx; Fx = birim akım çarpımı ve birim boy başına kuvvet katsayısı [1/m]. İnce iletken sınırında am → a.
// Gerilmeler:
//   Ana iletken:  σm = Vσ·Vr·β·Fm·l/(8·Z)                                            (IEC 60865-1 eş. 6; plan formülünde l eksikti)
//   Alt iletken:  σs = Vσs·Vrs·Fs·ls/(c·Zs)  c = 16 (plastik göçme, standarttaki değer) ya da 12 (elastik, gerilme için güvenli taraf)
//   Toplam:       σtot = σm + σs ≤ q·Rp0,2   ve   σs ≤ Rp0,2                             (IEC 60865-1 eş. 8–10)
//   q (plastiklik katsayısı) = Zplastik / Zelastik: dikdörtgen 1,5; dolu daire 16/(3π) ≈ 1,70; boru 16D(D³−d³)/(3π(D⁴−d⁴)).
// Mesnet kuvveti:    Fd = VF·Vr·α·Fm                                                   (IEC 60865-1 eş. 11)
// Doğal frekans:     fc = (γ/l²)·√(E·J/m′)                                              (IEC 60865-1 eş. 12)
//   γ = λ1²/(2π), λ1: düzgün yükün uyardığı (simetrik) birinci modun öz değeri (basit–basit π; ankastre–basit 3,9266;
//   ankastre–ankastre 4,7300). Sürekli kirişte simetrik mod: 2 açıklık → orta mesnette eğim 0 (her açıklık ankastre–basit),
//   ≥ 3 açıklık → iç açıklıklar aynı yönde eğilir, mesnetlerde eğim 0 (ankastre–ankastre).
// Isıl dayanım (adyabatik, IEC 60865-1 madde 6 yaklaşımı):
//   Sthr(Tkr) = (1/√Tkr)·√[(κ20·c·ρ/α20)·ln((1 + α20(θe − 20)) / (1 + α20(θb − 20)))]    Sth = Ith/S ≤ Sthr·√(Tkr/Tk)
import { RHO20, ALPHA20 } from './losses.js';
import { barGeometry } from './thermal.js';
import { overall } from './verdict.js';
import { ratingCheck } from './cabinet.js';
import { alanDenetimi } from './karar.js';
import { t, tOut, N_, numLocale, getOutLang } from './i18n.js';

export const MU0 = 4e-7 * Math.PI;
export const SQ3 = Math.sqrt(3);

/** Standart başvuruları (metin değil, yalnız madde numarası ve kısa Türkçe açıklama) */
export const REFS = {
  force: t('IEC 60865-1:2011 madde 5.2 (paralel iletkenler arası kuvvet; eş. 1–4)'),
  stress: t('IEC 60865-1:2011 madde 5.4.3 (iletken eğilme gerilmesi; eş. 6–10)'),
  support: t('IEC 60865-1:2011 madde 5.4.4 (mesnet kuvvetleri; eş. 11)'),
  freq: t('IEC 60865-1:2011 madde 5.4.5 (doğal frekans; eş. 12) ve Tablo 3 (mesnet türleri)'),
  thermal: t('IEC 60865-1:2011 madde 6 (ısıl etki, adyabatik ısınma)'),
  example: t('IEC 60865-2 (hesap örnekleri) — yayımlanmış örnek gömülmez; bağımsız sayısal doğrulama (Biot–Savart zaman alanı, kiriş frekans denklemleri)'),
  cabinet: 'IEC 61439-1:2011 md. 5.3.3 / 5.3.4 (Ipk / Icw) — src/cabinet.js ratingCheck (salt okuma)',
};

/**
 * Malzeme verisi. Fiziksel özellikler (ρ, c, E) genel mühendislik değerleridir; Rp0,2 değerleri TİPİK ve kullanıcı doğrulamalıdır
 * (bara alaşımı / sertlik derecesi üretici sertifikasından girilmelidir).
 *   E [Pa], dens [kg/m³], c [J/(kg·K)], kappa20 [MS/m] = 1/ρ20, alpha20 [1/K], Rp02 / Rp02max [N/mm²] (alt / üst akma sınırı)
 */
export const MATERIALS = {
  Cu: { label: t('Bakır (yarı sert, tipik)'), E: 1.1e11, dens: 8900, c: 385, kappa20: 1 / RHO20.Cu, alpha20: ALPHA20.Cu, Rp02: 200, Rp02max: 290, typical: true },
  Al: { label: t('Alüminyum (tipik)'), E: 7.0e10, dens: 2700, c: 900, kappa20: 1 / RHO20.Al, alpha20: ALPHA20.Al, Rp02: 80, Rp02max: 120, typical: true },
};

// Kiriş öz değerleri λ1 (birinci mod; Euler–Bernoulli): basit–basit π, ankastre–basit 3,92660, ankastre–ankastre 4,73004
const LAMBDA = { ss: Math.PI, fs: 3.926602, ff: 4.730041 };
const gammaOf = (lam) => (lam * lam) / (2 * Math.PI);
/**
 * Mesnet türleri — kiriş teorisinden (kendi türetmemiz):
 *   alphaA / alphaB: düzgün yayılı yükte dış (A) ve iç (B) mesnet tepkisinin toplam yüke oranı (statik)
 *   betaEl: en büyük elastik moment / (F·l/8)   (basit 1; ankastre–basit 1 [ankastre uçta ql²/8]; iki ankastre 8/12;
 *           iki açıklık 1 [orta mesnette ql²/8]; ≥ 3 açıklık 0,8 [ilk iç mesnette 0,1·ql²])
 *   betaPl: plastik göçme momenti / (F·l/8)    (basit 1; iki ankastre 8/16 = 0,5; ankastre–basit ve sürekli kiriş: ideal plastik
 *           mafsal çözümü 8/11,657 = 0,686'dır, ancak standart Tablo 3 bu durumlar için 0,73 kullanır — güvenli taraf için 0,73 alınır)
 *   gamma: γ = λ1²/(2π), düzgün yükün uyardığı simetrik birinci mod. Sürekli kirişte basit mesnetli açıklık modu (γ = π/2)
 *          antisimetriktir ve düzgün yükle uyarılmaz: 2 açıklıkta simetri gereği orta mesnette eğim 0 → ankastre–basit (γ ≈ 2,454);
 *          ≥ 3 açıklıkta iç açıklıklar mesnetlerde eğimsiz → ankastre–ankastre (γ ≈ 3,561). (d3b/busbar-fix)
 */
const BETA_PL_FS = 0.73;
export const SUPPORTS = {
  ss: { label: t('Tek açıklık, iki ucu basit mesnetli'), alphaA: 0.5, alphaB: 0.5, betaEl: 1, betaPl: 1, gamma: gammaOf(LAMBDA.ss) },
  fs: { label: t('Tek açıklık, A ankastre – B basit'), alphaA: 0.625, alphaB: 0.375, betaEl: 1, betaPl: BETA_PL_FS, gamma: gammaOf(LAMBDA.fs) },
  ff: { label: t('Tek açıklık, iki ucu ankastre'), alphaA: 0.5, alphaB: 0.5, betaEl: 8 / 12, betaPl: 0.5, gamma: gammaOf(LAMBDA.ff) },
  c2: { label: t('Sürekli kiriş, 2 eşit açıklık'), alphaA: 0.375, alphaB: 1.25, betaEl: 1, betaPl: BETA_PL_FS, gamma: gammaOf(LAMBDA.fs) },
  c3: { label: t('Sürekli kiriş, ≥ 3 eşit açıklık'), alphaA: 0.4, alphaB: 1.1, betaEl: 0.8, betaPl: BETA_PL_FS, gamma: gammaOf(LAMBDA.ff) },
};
/** Alt iletken (aralayıcılar arası, iki ucu ankastre kabulü) γ */
export const GAMMA_SUB = gammaOf(LAMBDA.ff);

/** Basit yöntemdeki en büyük çarpanlar (frekans hesabı yapılmadığında; IEC 60865-1 "en büyük olası değerler" yaklaşımı) */
export const VMAX = { sigma: 1, rClose: 1.8, F: 2.7 };

const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const pos = (v, d = null) => { const x = num(v, null); return x != null && x > 0 ? x : d; };
const fmt = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));

// ---------------------------------------------------------------- etkin aralık (dikdörtgen kesit)

/**
 * İki özdeş dikdörtgen iletken arasındaki kuvvetin x bileşeni katsayısı (akım kesitte düzgün dağılmış).
 * Kuvvet: F = (μ0/2π)·I1·I2·l·Fx. İletken kesiti: x yönünde (kuvvet yönü) dAlong, y yönünde bPerp [m]; merkezler arası (ax, ay) [m].
 * y yönündeki çift integral kapalı biçimde alınır (∫(α ± v)·u/(u²+v²) dv = α·atan(v/u) ± (u/2)·ln(u²+v²)), x yönündeki integral
 * üçgen ağırlıklı bileşik Simpson ile sayısal hesaplanır. İnce iletken sınırında Fx → ax/(ax² + ay²).
 */
export function rectForceX(ax, ay, bPerp, dAlong, N = 400) {
  const b = +bPerp, d = +dAlong;
  if (!(b > 0) || !(d > 0)) return ax / (ax * ax + ay * ay);
  const c = ay;
  const H = (u) => {
    if (Math.abs(u) < 1e-15) return 0;
    const L2 = (v) => Math.log(u * u + v * v);
    const P = (v, al) => al * Math.atan(v / u) + (u / 2) * L2(v);
    const Q = (v, be) => be * Math.atan(v / u) - (u / 2) * L2(v);
    return (P(c, b - c) - P(c - b, b - c)) + (Q(c + b, b + c) - Q(c, b + c));
  };
  // ∫_{ax−d}^{ax+d} (d − |u − ax|)·H(u) du, iki yarıda Simpson (kırılma noktası u = ax)
  const n = Math.max(20, N + (N % 2));
  const simpson = (lo, hi, w) => {
    const h = (hi - lo) / n;
    let s = w(lo) * H(lo) + w(hi) * H(hi);
    for (let i = 1; i < n; i++) { const u = lo + i * h; s += (i % 2 ? 4 : 2) * w(u) * H(u); }
    return (s * h) / 3;
  };
  const left = simpson(ax - d, ax, (u) => d - (ax - u));
  const right = simpson(ax, ax + d, (u) => d - (u - ax));
  return (left + right) / (b * b * d * d);
}

/** İki ince şerit (kalınlık → 0, genişlik b, yüz yüze, aralık a) için kapalı biçim k = (2a/b)·atan(b/a) − (a/b)²·ln(1 + (b/a)²) */
export function thinStripK(a, b) {
  const r = b / a;
  return (2 / r) * Math.atan(r) - (1 / (r * r)) * Math.log(1 + r * r);
}

/**
 * Ana iletken ve alt iletken düzeni (geometri). Tüm ölçüler mm girer, m döner.
 * @param {{a: number (m, faz merkezleri arası), b: number (mm, kuvvete dik boyut), d: number (mm, kuvvet yönündeki boyut),
 *          n?: number, gap?: number (mm, alt iletkenler arası açıklık; varsayılan d), subAxis?: 'x'|'y'}} g
 *   subAxis 'x': alt iletkenler fazlar arası doğrultuda yan yana (yüz yüze); 'y': kuvvete dik doğrultuda üst üste.
 */
export function layout(g) {
  const n = Math.max(1, Math.min(8, Math.round(num(g.n, 1))));
  const b = num(g.b, 0) / 1000, d = num(g.d, 0) / 1000;
  const gap = (num(g.gap, null) ?? num(g.d, 0)) / 1000;
  const axis = g.subAxis === 'y' ? 'y' : 'x';
  const pitch = axis === 'x' ? d + gap : b + gap;
  const pos2 = Array.from({ length: n }, (_, i) => { const o = (i - (n - 1) / 2) * pitch; return axis === 'x' ? [o, 0] : [0, o]; });
  const width = axis === 'x' ? n * d + (n - 1) * gap : d; // ana iletkenin kuvvet yönündeki toplam genişliği
  return { n, b, d, gap, axis, pitch, pos: pos2, width };
}

/**
 * Etkin aralıklar: am (ana iletkenler arası, eşit akım paylaşımı) ve as (dış alt iletkene etkiyen kuvvet için).
 * @returns {{am, as, k12, ok, error?}}
 */
export function effectiveDistances(g, N = 400) {
  const L = layout(g);
  const a = num(g.a, 0);
  if (!(L.b > 0) || !(L.d > 0)) return { ok: false, error: t('bara boyutları (b, d) girilmedi') };
  if (!(a > 0)) return { ok: false, error: t('faz aralığı a girilmedi') };
  if (a <= L.width + 1e-9) return { ok: false, error: t('faz aralığı a = {a} mm ana iletken genişliğinden ({w} mm) büyük olmalı', { a: fmt(a * 1000, 0), w: fmt(L.width * 1000, 0) }) };
  if (L.n > 1 && !(L.gap > 0)) return { ok: false, error: t('alt iletken açıklığı > 0 olmalı') };
  let F = 0;
  for (const [xi, yi] of L.pos) for (const [xj, yj] of L.pos) F += rectForceX(a + xj - xi, yj - yi, L.b, L.d, N);
  F /= L.n * L.n;
  const am = 1 / F;
  let as = null;
  if (L.n > 1) {
    let Fs = 0;
    const [x1, y1] = L.pos[0];
    for (let j = 1; j < L.n; j++) {
      const [xj, yj] = L.pos[j];
      // kuvvet alt iletken dizilişi doğrultusunda: 'y' dizilişinde koordinatlar döndürülür (kuvvete dik boyut d, kuvvet yönü b)
      Fs += L.axis === 'x' ? Math.abs(rectForceX(xj - x1, yj - y1, L.b, L.d, N)) : Math.abs(rectForceX(yj - y1, xj - x1, L.d, L.b, N));
    }
    as = 1 / Fs;
  }
  return { ok: true, am, as, k12: a / am, layout: L };
}

// ---------------------------------------------------------------- kesit özellikleri

/** q = Zpl/Zel: 'rect' 1,5 · 'round' 16/(3π) · 'tube' (D, s mm) */
export function plasticityFactor(shape = 'rect', { D = null, s = null } = {}) {
  if (shape === 'round') return 16 / (3 * Math.PI);
  if (shape === 'tube' && D > 0 && s > 0 && 2 * s < D) {
    const di = D - 2 * s;
    return (16 * D * (D ** 3 - di ** 3)) / (3 * Math.PI * (D ** 4 - di ** 4));
  }
  return 1.5;
}

/**
 * Kesit özellikleri (SI). Ana iletken: kuvvet x yönünde. stiff 'none': alt iletkenler bağımsız eğilir (Z = n·Zs, güvenli taraf);
 * 'full': x dizilişinde tam bileşik kesit (rijit bağlantı parçaları; Steiner) — yalnız gerçekten rijit bağlantıda seçilmeli.
 */
export function sectionProps(L, stiff = 'none') {
  const { b, d, n } = L;
  const Jx = (b * d ** 3) / 12, Zx = (b * d ** 2) / 6; // kuvvet x yönünde (d boyunca eğilme)
  const Jy = (d * b ** 3) / 12, Zy = (d * b ** 2) / 6;
  let J = n * Jx, Z = n * Zx;
  if (stiff === 'full' && L.axis === 'x' && n > 1) {
    J = L.pos.reduce((s, [x]) => s + Jx + b * d * x * x, 0);
    Z = J / (L.width / 2);
  }
  const sub = L.axis === 'x' ? { J: Jx, Z: Zx } : { J: Jy, Z: Zy };
  return { J, Z, Js: sub.J, Zs: sub.Z, A: n * b * d, As: b * d };
}

// ---------------------------------------------------------------- dinamik yanıt (SDOF)

/** κ → R/X (κ = 1,02 + 0,98·e^(−3R/X)); κ ≥ 2 → 0 (sönmeyen DC); κ ≤ 1,02 → ∞ */
export function rxFromKappa(kappa) {
  const k = num(kappa, 1.8);
  if (k >= 2 - 1e-9) return 0;
  if (k <= 1.02 + 1e-9) return Infinity;
  return -Math.log((k - 1.02) / 0.98) / 3;
}

/**
 * Normalleştirilmiş kuvvet zaman işlevi g(t, φ) (statik en büyük kuvvete Fm bölünmüş):
 *   akımlar (birim √2·I"k): i_k = sin(ωt + φ − (k−1)·2π/3) − e^(−t/τ)·sin(φ − (k−1)·2π/3)
 *   üç fazlı orta iletken: g = i2·(i3 − i1) / ((√3/2)·κ²)        iki fazlı: g = i² / κ²
 */
export function forceShape({ phases = 3, kappa = 1.8, f = 50 } = {}) {
  const w = 2 * Math.PI * f;
  const rx = rxFromKappa(kappa);
  const inv = rx === 0 ? 0 : rx === Infinity ? Infinity : w * rx; // 1/τ
  const k = Math.min(2, Math.max(1.02, num(kappa, 1.8)));
  const dc = (t) => (inv === Infinity ? (t > 0 ? 0 : 1) : Math.exp(-t * inv));
  if (phases === 2) {
    const norm = k * k;
    return (t, phi) => { const i = Math.sin(w * t + phi) - dc(t) * Math.sin(phi); return (i * i) / norm; };
  }
  const norm = (SQ3 / 2) * k * k, s = (2 * Math.PI) / 3;
  return (t, phi) => {
    const e = dc(t);
    const i1 = Math.sin(w * t + phi) - e * Math.sin(phi);
    const i2 = Math.sin(w * t + phi - s) - e * Math.sin(phi - s);
    const i3 = Math.sin(w * t + phi - 2 * s) - e * Math.sin(phi - 2 * s);
    return (i2 * (i3 - i1)) / norm;
  };
}

/**
 * Tek serbestlik dereceli kiriş modeli: ẍ + 2ζωc·ẋ + ωc²·x = ωc²·g(t), x(0) = ẋ(0) = 0; RK4.
 * VF = en büyük |x| (arıza süresince ve arıza kesildikten sonraki serbest titreşim genliği √(x² + (ẋ/ωc)²)) — en kötü φ taranır.
 * Statik (çok rijit) sınırda VF → max|g| ≈ 1. Program hesabıdır; standart eğrilerinin yerine geçmez (elle Vσ / VF girilebilir).
 * Başarım (d3b/busbar-fix): sonuçlar girdiye göre önbelleklenir (her yeniden çizimde / kural değerlendirmesinde tekrar çözülmez) ve
 * fc/f ≥ 10 (yarı statik bölge, f ve 2f rezonansından uzak) iken benzetim süresi DC bileşeni sönene dek (8τ + 2 periyot, en az 0,1 s)
 * kısaltılır: sonrasında kuvvetin tepeleri küçülür, serbest titreşim genliği sabit kalır ve sona eklenen serbest genlik ile kapsanır.
 * full: true → kısaltma ve önbellek yok (test / karşılaştırma).
 * @returns {{VF, gMax, phi, ratio, quasiStatic, Tsim}}
 */
const DYN_CACHE = new Map();
const DYN_CACHE_MAX = 128;
export function dynamicResponse(o = {}) {
  const key = o.full ? null : JSON.stringify([o.fc, o.f ?? 50, o.kappa ?? 1.8, o.phases ?? 3, o.Tk ?? 0.1, o.zeta ?? 0, o.nPhi ?? 36]);
  if (key && DYN_CACHE.has(key)) return { ...DYN_CACHE.get(key) };
  const r = dynamicResponseRaw(o);
  if (key) { if (DYN_CACHE.size >= DYN_CACHE_MAX) DYN_CACHE.delete(DYN_CACHE.keys().next().value); DYN_CACHE.set(key, r); }
  return { ...r };
}
function dynamicResponseRaw({ fc, f = 50, kappa = 1.8, phases = 3, Tk = 0.1, zeta = 0, nPhi = 36, full = false } = {}) {
  const g = forceShape({ phases, kappa, f });
  const T = Math.min(Math.max(num(Tk, 0.1), 0.01), 1);
  const ratio = fc / f;
  const phis = Array.from({ length: nPhi }, (_, i) => (i * Math.PI) / nPhi);
  // quasi-statik: max |g| (ince ızgara)
  let gMax = 0, phiG = 0;
  const dtg = 1 / (f * 400);
  for (const phi of phis) for (let t = 0; t <= Math.min(T, 0.1) + 1e-12; t += dtg) { const v = Math.abs(g(t, phi)); if (v > gMax) { gMax = v; phiG = phi; } }
  if (!(fc > 0) || ratio > 40) return { VF: gMax, gMax, phi: phiG, ratio, quasiStatic: true };
  const wc = 2 * Math.PI * fc, z = Math.max(0, num(zeta, 0));
  // adım: periyot başına 80 (yarı statik bölgede kısaltılmış süre boyunca 40 yeterli — RK4 genlik hatası < %0,1)
  const dt = Math.min(1 / (f * 400), 1 / (fc * (!full && ratio >= 10 ? 40 : 80)));
  let Tsim = T;
  if (!full && ratio >= 10) {
    const rx = rxFromKappa(kappa);
    const tau = rx === 0 ? Infinity : rx === Infinity ? 0 : 1 / (2 * Math.PI * f * rx);
    if (Number.isFinite(tau)) Tsim = Math.min(T, Math.max(0.1, 8 * tau + 2 / f));
  }
  const steps = Math.ceil(Tsim / dt);
  let best = 0, phiB = 0;
  for (const phi of phis) {
    let x = 0, v = 0, t = 0, mx = 0;
    const acc = (tt, xx, vv) => wc * wc * (g(tt, phi) - xx) - 2 * z * wc * vv;
    for (let s = 0; s < steps; s++) {
      const k1x = v, k1v = acc(t, x, v);
      const k2x = v + 0.5 * dt * k1v, k2v = acc(t + 0.5 * dt, x + 0.5 * dt * k1x, v + 0.5 * dt * k1v);
      const k3x = v + 0.5 * dt * k2v, k3v = acc(t + 0.5 * dt, x + 0.5 * dt * k2x, v + 0.5 * dt * k2v);
      const k4x = v + dt * k3v, k4v = acc(t + dt, x + dt * k3x, v + dt * k3v);
      x += (dt / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
      v += (dt / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
      t += dt;
      if (Math.abs(x) > mx) mx = Math.abs(x);
    }
    const free = Math.sqrt(x * x + (v / wc) ** 2); // arıza kesildikten sonra serbest titreşim genliği
    if (free > mx) mx = free;
    if (mx > best) { best = mx; phiB = phi; }
  }
  return { VF: best, gMax, phi: phiB, ratio, quasiStatic: false, Tsim };
}

/**
 * Mesnet kuvveti çarpanı VF·Vr için plastik sınır (iletken akarsa mesnede aktarılan kuvvet sınırlanır):
 *   σ ≥ 0,8·R′p0,2 → 1 ; 0,8·R′p0,2 > σ ≥ 0,8·R′p0,2/2,7 → 0,8·R′p0,2/σ ; daha küçük → 2,7. σ plastik esasla (σF) verilmelidir.
 * Program uygulamasıdır; lisanslı standarttaki tabloyla doğrulayın (elle VF girilebilir).
 */
export function vfBound(sigmaTot, Rp02max) {
  if (!(Rp02max > 0) || !(sigmaTot >= 0)) return VMAX.F;
  const lim = 0.8 * Rp02max;
  if (sigmaTot >= lim) return 1;
  if (sigmaTot >= lim / VMAX.F) return lim / sigmaTot;
  return VMAX.F;
}

// ---------------------------------------------------------------- ısıl dayanım

/** Adyabatik ısınmada 1 s'lik anma kısa süreli akım yoğunluğu Sthr [A/mm²] */
export function sthr({ mat = 'Cu', thetaB = 65, thetaE = 200, Tkr = 1, M = null } = {}) {
  const m = { ...(MATERIALS[mat] || MATERIALS.Cu), ...(M || {}) };
  const a = m.alpha20, K = (m.kappa20 * 1e6 * m.c * m.dens) / a; // A²·s/m⁴
  const r = (1 + a * (thetaE - 20)) / (1 + a * (thetaB - 20));
  if (!(r > 1)) return 0;
  return Math.sqrt((K * Math.log(r)) / Tkr) / 1e6;
}

/**
 * Isıl kısa devre dayanımı. Ith [kA] (ya da Ik [kA] + κ ile Ith = Ik·√(m+n), n = 1), Tk [s], S [mm²].
 * @returns {{Sth, SthrTk, Sthr1, ok, Ith}}
 */
export function thermalWithstand({ S, Ith = null, Ik = null, kappa = null, Tk = 1, mat = 'Cu', thetaB = 65, thetaE = 200, f = 50, M = null } = {}) {
  const Sx = pos(S), T = pos(Tk, 1);
  let I = pos(Ith);
  if (I == null && pos(Ik)) {
    const k = num(kappa, null);
    let m = 0;
    if (k > 1.0001) { const l = Math.log(Math.min(k, 1.9999) - 1); m = (Math.exp(4 * f * T * l) - 1) / (2 * f * T * l); }
    I = pos(Ik) * Math.sqrt(m + 1);
  }
  if (!Sx || I == null) return { ok: null, Sth: null, SthrTk: null, Sthr1: null, Ith: I };
  const Sthr1 = sthr({ mat, thetaB, thetaE, Tkr: 1, M });
  const SthrTk = Sthr1 * Math.sqrt(1 / T);
  const Sth = (I * 1000) / Sx;
  return { ok: Sth <= SthrTk + 1e-9, Sth, SthrTk, Sthr1, Ith: I, Tk: T, thetaB, thetaE };
}

// ---------------------------------------------------------------- girdi kaynakları (salt okuma)

/**
 * ip'yi pano anma alanlarından (src/cabinet.js ratingCheck; pn.iec61439) okur. Pano DEĞİŞMEZ (panelRating çağrılmaz).
 * basis: 'fault' = hesaplanan ip = n·Ik3 (IEC 61439-1 Tablo 7 n); 'rated' = Ipk (elle ya da n·Icw); 'auto' = önce fault, yoksa rated.
 * @returns {{ip: kA|null, src, IkA, Icw, tcw, Ipk, kappa}}
 */
export function ipFromCabinet(pn, res, { basis = 'auto' } = {}) {
  const rating = pn?.iec61439 && typeof pn.iec61439 === 'object' ? pn.iec61439 : {};
  let R;
  try { R = ratingCheck(pn, res, rating); } catch { R = null; }
  if (!R) return { ip: null, src: null, IkA: null, Icw: null, tcw: null, Ipk: null, kappa: null };
  const fault = R.ip ? { ip: R.ip, src: t('hesaplanan ip = n·Ik3 (n = {n})', { n: fmt(R.n, 2) }) } : null;
  const rated = R.Ipk ? { ip: R.Ipk, src: t('pano anma Ipk ({src})', { src: R.IpkSrc || t('elle') }) } : null;
  const pick = basis === 'rated' ? rated || null : basis === 'fault' ? fault || null : fault || rated;
  const kappa = R.ip && R.IkA ? R.ip / (Math.SQRT2 * R.IkA) : R.Ipk && R.Icw ? R.Ipk / (Math.SQRT2 * R.Icw) : null;
  return { ip: pick?.ip ?? null, src: pick?.src ?? null, IkA: R.IkA, Icw: R.Icw, tcw: R.tcw, Ipk: R.Ipk, kappa };
}

/**
 * Isıl hesabın bara kaydından (ext.thermal.panels[pano].bus) geometri: dik yerleşimde yüz yüze (b = genişlik, d = kalınlık),
 * yatık yerleşimde (flat) kuvvet yönündeki boyut genişliktir (b = kalınlık, d = genişlik). Alt iletken açıklığı her iki durumda bir
 * bara kalınlığıdır (üst üste yatık baralar da kalınlık kadar aralıkla dizilir; d3b/busbar-fix). Kayıt değişmez.
 */
export function barFromThermal(bus) {
  const g = barGeometry(bus);
  if (!g) return null;
  return g.flat ? { b: g.t, d: g.w, n: g.n, subAxis: 'y', gap: g.t, size: g.size, mat: g.mat, L: g.L } : { b: g.w, d: g.t, n: g.n, subAxis: 'x', gap: g.t, size: g.size, mat: g.mat, L: g.L };
}

// ---------------------------------------------------------------- tam hesap

export const DEFAULTS = {
  phases: 3, ip: '', ip2: '', kappa: '', f: 50, Tk: 0.1, reclose: false,
  a: 0.2, l: 1, ls: '', b: 60, d: 10, n: 1, gap: '', subAxis: 'x', stiff: 'none', shape: 'rect',
  mat: 'Cu', E: '', dens: '', Rp02: '', Rp02max: '', mExtra: '',
  support: 'ss', basis: 'elastic', alpha: '', beta: '', gamma: '',
  method: 'simple', zeta: 0, Vsigma: '', Vr: '', VF: '', Fsupport: '',
  thermal: { on: false, Ith: '', Ik: '', Tk: 1, thetaB: 65, thetaE: 200 },
  ipFrom: 'cabinet', ipBasis: 'auto', barFrom: 'thermal', report: false,
};

/**
 * IEC 60865-1 rijit bara hesabı.
 * @param {object} p DEFAULTS alanları (ip kA; a, l, ls m; b, d, gap mm; E Pa; dens kg/m³; Rp02 N/mm²; mExtra kg/m; Fsupport N)
 * @returns {{ok, errors, warnings, ...}}
 */
export function busbarForces(p0 = {}) {
  const p = { ...DEFAULTS, ...(p0 || {}), thermal: { ...DEFAULTS.thermal, ...(p0?.thermal || {}) } };
  const errors = [], warnings = [];
  const phases = +p.phases === 2 ? 2 : 3;
  const ipkA = pos(phases === 2 ? p.ip2 : p.ip); // iki fazlıda formda görünmeyen ip3 kullanılmaz
  if (!ipkA) errors.push(t('Darbe kısa devre akımı ip girilmedi (pano Ipk/Icw alanından ya da elle)'));
  const l = pos(p.l), a = pos(p.a);
  if (!l) errors.push(t('Mesnet aralığı l girilmedi'));
  // l metre girilir: mm yazılırsa (400) doğal frekans sıfıra iner, dinamik yöntem "uygun" verirdi
  if (l > 50) errors.push(t('Mesnet aralığı l = {l} m olanaksız: değer metre olmalı (400 mm = 0,4 m)', { l: fmt(l, 2) }));
  // a metre girilir: mm yazılırsa (200) kuvvet bin kat küçülür ve her düzen "uygun" çıkardı
  if (a > 10) errors.push(t('Faz aralığı a = {a} m olanaksız: değer metre olmalı (200 mm = 0,2 m)', { a: fmt(a, 2) }));
  const sup = SUPPORTS[p.support] || SUPPORTS.ss;
  const M0 = MATERIALS[p.mat] || MATERIALS.Cu;
  const M = { ...M0, E: pos(p.E, M0.E), dens: pos(p.dens, M0.dens), Rp02: pos(p.Rp02, M0.Rp02), Rp02max: pos(p.Rp02max, M0.Rp02max) };
  if (M.Rp02max < M.Rp02) warnings.push(t('Üst akma sınırı R′p0,2 alt değerden küçük girildi — alt değer kullanıldı')), (M.Rp02max = M.Rp02);
  // girilmiş ama 1…2 dışındaki κ sessizce varsayılana dönmez (ör. 18 yazılmış)
  const kIn = num(p.kappa, null);
  if (kIn != null && !(kIn >= 1 && kIn <= 2)) errors.push(t('Darbe katsayısı κ 1 ile 2 arasında olmalı (girilen: {v})', { v: fmt(kIn, 3) }));
  const D = effectiveDistances({ a, b: p.b, d: p.d, n: p.n, gap: p.gap, subAxis: p.subAxis });
  if (!D.ok) errors.push(D.error);
  // boş bırakılabilen alan boşken belgelenmiş varsayılanı alır; yazılmış olanaksız değer varsayılana dönmez, sonucu da yumuşatmaz (Rp0,2 = 1e12)
  const bos = { bos: true }, poz = { bos: true, acik: true }, dyn0 = p.method === 'dynamic', isil = p.thermal.on;
  errors.push(...alanDenetimi([
    [pos(p.b) ?? '', t('b (mm) — kuvvete dik'), 0, 1000, bos], [pos(p.d) ?? '', t('d (mm) — kuvvet yönünde'), 0, 1000, bos],
    [p.n, t('Alt iletken sayısı n'), 1, 8], ...(+p.n > 1 ? [[p.gap, t('Alt iletken açıklığı (mm)'), 0, 1000, bos], [p.ls, t('Bağlantı parçası aralığı ls (m)'), 0, 100, poz]] : []),
    [p.Rp02, t('Rp0,2 (N/mm²)'), 0, 2000, poz], [p.Rp02max, t('R′p0,2 üst (N/mm²)'), 0, 2000, poz], [p.E, 'E (Pa)', 1e9, 5e11, bos], [p.mExtra, t('Ek kütle (kg/m)'), 0, 1000, bos],
    [p.beta, t('β (Tablo 3, elle)'), 0, 2, poz], [p.gamma, t('γ (Tablo 3, elle)'), 0, 10, poz], [p.alpha, t('α dış mesnet (elle)'), 0, 2, poz], [p.Vsigma, t('Vσ (elle)'), 0, 5, poz], [p.VF, t('VF (elle)'), 0, 5, poz],
    ...(pos(p.Fsupport) ? [[p.Fsupport, t('Mesnet dayanımı (N)'), 0, 1e7]] : []),
    ...(dyn0 || isil ? [[p.f, 'f (Hz)', 0, 1000, { acik: true }]] : []), ...(dyn0 && pos(p.Tk) ? [[p.Tk, 'Tk (s)', 0, 60]] : []),
    ...(isil ? [[p.thermal.Ith, t('Isıl kontrol Ith (kA)'), 0, 1000, poz], ...(pos(p.thermal.Tk) ? [[p.thermal.Tk, t('Tk ısıl (s)'), 0, 60]] : []), [p.thermal.thetaB, 'θb (°C)', -60, 400, bos], [p.thermal.thetaE, 'θe (°C)', -60, 600, bos]] : []),
  ]));
  if (errors.length) return { ok: false, errors, warnings };
  const L = D.layout;
  const S = sectionProps(L, p.stiff);
  const ip = ipkA * 1000;
  const kF = MU0 / (2 * Math.PI);
  const Fm = phases === 3 ? kF * (SQ3 / 2) * ip * ip * l / D.am : kF * ip * ip * l / D.am;
  const ls = L.n > 1 ? pos(p.ls, l) : null;
  if (L.n > 1 && ls > l + 1e-9) warnings.push(t('Alt iletken bağlantı aralığı ls mesnet aralığından büyük — ls = l alındı'));
  const lsU = ls != null ? Math.min(ls, l) : null;
  const Fs = L.n > 1 ? kF * (ip / L.n) ** 2 * lsU / D.as : 0;
  // doğal frekans
  const gamma = pos(p.gamma, sup.gamma);
  const mLine = M.dens * S.A + num(p.mExtra, 0);
  const fc = (gamma / (l * l)) * Math.sqrt((M.E * S.J) / mLine);
  const fcs = L.n > 1 ? (GAMMA_SUB / (lsU * lsU)) * Math.sqrt((M.E * S.Js) / (M.dens * S.As)) : null;
  const f = pos(p.f, 50);
  const kappa = kIn ?? 1.8;
  if (kIn == null && p.method === 'dynamic') warnings.push(t('κ girilmedi — dinamik yanıt için κ = 1,8 alındı'));
  // çarpanlar
  const Vr = pos(p.Vr, p.reclose ? VMAX.rClose : 1);
  let Vsigma, Vsigmas, VFdyn = null, dyn = null, dyns = null;
  if (p.method === 'dynamic') {
    dyn = dynamicResponse({ fc, f, kappa, phases, Tk: p.Tk, zeta: p.zeta });
    Vsigma = Math.min(VMAX.sigma, dyn.VF);
    VFdyn = Math.min(VMAX.F, dyn.VF);
    if (fcs) { dyns = dynamicResponse({ fc: fcs, f, kappa, phases, Tk: p.Tk, zeta: p.zeta }); Vsigmas = Math.min(VMAX.sigma, dyns.VF); } else Vsigmas = VMAX.sigma;
  } else { Vsigma = VMAX.sigma; Vsigmas = VMAX.sigma; }
  if (pos(p.Vsigma)) Vsigma = +p.Vsigma, Vsigmas = +p.Vsigma;
  const beta = pos(p.beta, p.basis === 'plastic' ? sup.betaPl : sup.betaEl);
  const subDiv = p.basis === 'plastic' ? 16 : 12;
  // gerilmeler [N/mm²]
  const sigmaM = (Vsigma * Vr * beta * Fm * l) / (8 * S.Z) / 1e6;
  const sigmaS = L.n > 1 ? (Vsigmas * Vr * Fs * lsU) / (subDiv * S.Zs) / 1e6 : 0;
  const sigmaTot = sigmaM + sigmaS;
  const q = plasticityFactor(p.shape);
  const limMain = q * M.Rp02;
  const okMain = sigmaTot <= limMain + 1e-9;
  const okSub = L.n > 1 ? sigmaS <= M.Rp02 + 1e-9 : null;
  // mesnet kuvvetleri: plastik sınır ayrı gerilmeyle (plastik β, alt iletkende 16). Büyük tutulan (elastik) gerilme sınırı ve
  // mesnet kuvvetini küçültürdü; bu yüzden seçili esas yalnız eğilme gerilmesi denetiminde kullanılır.
  const betaF = pos(p.beta, sup.betaPl);
  const sigmaF = ((Vsigma * Vr * betaF * Fm * l) / (8 * S.Z) + (L.n > 1 ? (Vsigmas * Vr * Fs * lsU) / (16 * S.Zs) : 0)) / 1e6;
  const bound = vfBound(sigmaF, M.Rp02max);
  let VFVr = p.method === 'dynamic' ? Math.min(bound, VFdyn * Vr) : bound;
  if (pos(p.VF)) VFVr = +p.VF * Vr;
  const alphaA = pos(p.alpha, sup.alphaA), alphaB = sup.alphaB;
  const FdA = VFVr * alphaA * Fm, FdB = VFVr * alphaB * Fm;
  const Fsup = pos(p.Fsupport);
  const okSupport = Fsup ? Math.max(FdA, FdB) <= Fsup + 1e-9 : null;
  // girdisi eksik / geçersiz denetimler: genel sonuç "uygun" olamaz (boş mesnet dayanımı da eksik girdidir)
  const missing = [];
  if (!Fsup) missing.push(t('Mesnet dayanımı (N)'));
  const noTk = p.method === 'dynamic' && !pos(p.Tk); // dinamik yanıt süreye bağlıdır; boşken varsayılan 0,1 s ile hesaplanan sonuç onay sayılmaz
  if (noTk) missing.push('Tk (s)');
  // ısıl
  let th = null;
  if (p.thermal?.on) {
    th = thermalWithstand({ S: S.A * 1e6, Ith: p.thermal.Ith, Ik: p.thermal.Ik, kappa, Tk: p.thermal.Tk, f, mat: p.mat, thetaB: num(p.thermal.thetaB, 65), thetaE: num(p.thermal.thetaE, 200) });
    if (th.Ith == null) { warnings.push(t('Isıl kontrol: Ith (ya da Ik / Icw) girilmedi')); missing.push(t('Isıl kontrol Ith (kA)')); }
    if (!pos(p.thermal.Tk)) { th = { ...th, ok: null }; missing.push(t('Tk ısıl (s)')); }
    if (num(p.thermal.thetaB) == null || num(p.thermal.thetaE) == null) { th = { ...th, ok: null }; missing.push('θb / θe (°C)'); }
  }
  // uyarılar
  if (M0.typical && !pos(p.Rp02)) warnings.push(t('Rp0,2 = {v} N/mm² tipik değerdir — bara malzeme sertifikasındaki değeri girin', { v: fmt(M.Rp02, 0) }));
  if (p.method === 'dynamic' && dyn && !dyn.quasiStatic && dyn.ratio > 0.5 && dyn.ratio < 3) warnings.push(t('fc/f = {r}: rezonans bölgesine yakın (f ve 2f) — mesnet aralığını değiştirmeyi düşünün', { r: fmt(dyn.ratio, 2) }));
  if (p.method === 'dynamic') warnings.push(t('Vσ ve VF tek serbestlik dereceli modelin sayısal çözümüdür (program hesabı); lisanslı standarttaki eğri değerleri elle girilebilir'));
  if (!pos(p.beta) && !pos(p.gamma)) warnings.push(t('β ve γ kiriş teorisinden ({basis}) alındı; standart Tablo 3 değerleri elle girilebilir', { basis: p.basis === 'plastic' ? t('plastik göçme') : t('elastik; yalnız eğilme gerilmesi için güvenli taraf') }));
  if (L.n > 1 && p.stiff === 'full') warnings.push(t('Tam bileşik kesit (rijit bağlantı) seçildi — Z yalnız gerçekten rijit bağlantı parçalarıyla geçerlidir'));
  const steps = [
    { sym: 'am', formula: t('etkin aralık (dikdörtgen kesit tam integral), a = {a} mm, k12 = a/am', { a: fmt(a * 1000, 0) }), v: D.am * 1000, unit: 'mm', dg: 1 },
    { sym: 'k12', formula: 'a / am', v: D.k12, unit: '', dg: 4 },
    { sym: phases === 3 ? 'Fm3' : 'Fm2', formula: phases === 3 ? '(μ0/2π)·(√3/2)·ip3²·l/am' : '(μ0/2π)·ip2²·l/am', v: Fm, unit: 'N', dg: 0 },
  ];
  if (L.n > 1) steps.push({ sym: 'as', formula: t('1/as = Σ k1i/a1i (dış alt iletken)'), v: D.as * 1000, unit: 'mm', dg: 1 }, { sym: 'Fs', formula: '(μ0/2π)·(ip/n)²·ls/as', v: Fs, unit: 'N', dg: 0 });
  steps.push(
    { sym: 'J', formula: p.stiff === 'full' && L.n > 1 ? t('Σ(b·d³/12 + b·d·x²) (bileşik)') : 'n·b·d³/12', v: S.J * 1e8, unit: 'cm⁴', dg: 3 },
    { sym: 'Z', formula: p.stiff === 'full' && L.n > 1 ? t('J / (genişlik/2)') : 'n·b·d²/6', v: S.Z * 1e6, unit: 'cm³', dg: 3 },
    { sym: 'fc', formula: `(γ/l²)·√(E·J/m′), γ = ${fmt(gamma, 3)}, m′ = ${fmt(mLine, 2)} kg/m`, v: fc, unit: 'Hz', dg: 1 },
    { sym: 'Vσ·Vr', formula: p.method === 'dynamic' ? t('SDOF yanıtı (fc/f = {r}), Vσ ≤ 1', { r: fmt(fc / f, 2) }) + (p.reclose ? ', ' + t('Vr = 1,8 (tekrar kapama)') : '') : t('en büyük değer') + (p.reclose ? ' ' + t('(tekrar kapamalı)') : ''), v: Vsigma * Vr, unit: '', dg: 3 },
    { sym: 'β', formula: pos(p.beta) ? t('elle') : `${sup.label} (${p.basis === 'plastic' ? t('plastik') : t('elastik')})`, v: beta, unit: '', dg: 3 },
    { sym: 'σm', formula: 'Vσ·Vr·β·Fm·l/(8·Z)', v: sigmaM, unit: 'N/mm²', dg: 1 },
  );
  if (L.n > 1) steps.push({ sym: 'σs', formula: `Vσs·Vrs·Fs·ls/(${subDiv}·Zs)`, v: sigmaS, unit: 'N/mm²', dg: 1 });
  steps.push(
    { sym: 'σtot', formula: 'σm + σs', v: sigmaTot, unit: 'N/mm²', dg: 1 },
    { sym: 'q·Rp0,2', formula: `q = ${fmt(q, 3)}, Rp0,2 = ${fmt(M.Rp02, 0)} N/mm²`, v: limMain, unit: 'N/mm²', dg: 1 },
    { sym: 'σF', formula: `${t('mesnet kuvveti sınırı için')}: Vσ·Vr·βF·Fm·l/(8·Z)${L.n > 1 ? ' + Vσs·Vrs·Fs·ls/(16·Zs)' : ''}, βF = ${fmt(betaF, 3)} (${pos(p.beta) ? t('elle') : t('plastik')})`, v: sigmaF, unit: 'N/mm²', dg: 1 },
    { sym: 'VF·Vr', formula: pos(p.VF) ? t('elle') : p.method === 'dynamic' ? t('min(SDOF·Vr, plastik sınır)') : t('plastik sınır (σF, R′p0,2)'), v: VFVr, unit: '', dg: 3 },
    { sym: 'Fd,A / Fd,B', formula: `VF·Vr·α·Fm (αA = ${fmt(alphaA, 3)}, αB = ${fmt(alphaB, 3)})`, v: Math.max(FdA, FdB), unit: 'N', dg: 0 },
  );
  return {
    ok: true, errors, warnings, phases, ip: ipkA, l, a, ls: lsU, layout: L, section: S, mat: M, support: sup, supportKey: SUPPORTS[p.support] ? p.support : 'ss',
    am: D.am, as: D.as, k12: D.k12, Fm, Fs, fc, fcs, ratio: fc / f, gamma, kappa, dyn, dyns,
    Vsigma, Vsigmas, Vr, beta, betaF, sigmaM, sigmaS, sigmaTot, sigmaF, q, limMain, okMain, okSub,
    VFVr, FdA, FdB, alphaA, alphaB, Fsupport: Fsup, okSupport, thermal: th, missing, pass: overall([okMain, okSub !== false, okSupport !== false, th?.ok !== false, missing.length ? null : true]), steps, method: p.method === 'dynamic' ? 'dynamic' : 'simple',
  };
}

/** Kısa sonuç metni (rapor / bulgu). T: denetlenmeyenlerin dili (arayüz t, çıktı tOut) */
export function summaryText(r, T = t) {
  const fmt = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(T === tOut ? numLocale(getOutLang()) : numLocale(), { maximumFractionDigits: d }));
  if (!r?.ok) return T(N_('Hesap yapılamadı: {err}'), { err: (r?.errors || []).join('; ') });
  const parts = [`Fm = ${fmt(r.Fm, 0)} N`, `σtot = ${fmt(r.sigmaTot, 1)} N/mm² ${r.okMain ? '≤' : '>'} q·Rp0,2 = ${fmt(r.limMain, 1)} N/mm²`];
  if (r.okSub != null) parts.push(`σs = ${fmt(r.sigmaS, 1)} N/mm² ${r.okSub ? '≤' : '>'} Rp0,2`);
  parts.push(`Fd = ${fmt(Math.max(r.FdA, r.FdB), 0)} N${r.okSupport == null ? '' : r.okSupport ? ` (${T(N_('mesnet uygun'))})` : ` > ${fmt(r.Fsupport, 0)} N (${T(N_('mesnet yetersiz'))})`}`);
  if (r.okSupport == null) parts.push(T(N_('mesnet kontrol edilemedi (dayanım girilmedi ya da geçersiz)')));
  if (r.thermal?.ok != null) parts.push(`Sth = ${fmt(r.thermal.Sth, 1)} A/mm² ${r.thermal.ok ? '≤' : '>'} Sthr = ${fmt(r.thermal.SthrTk, 1)} A/mm²`);
  else if (r.thermal) parts.push(T(N_('ısıl dayanım kontrol edilemedi')));
  return parts.join(' · ');
}

/**
 * Pano için hesap girdisi: kayıtlı durum (ext.busbar.panels[pano]) + salt okunur kaynaklar:
 *   ipFrom 'cabinet' → ip (ve κ) pano anma alanlarından (ipFromCabinet); ısıl kontrolde Ith yoksa Ik3 (hesaplanan) ya da Icw/tcw;
 *   barFrom 'thermal' → bara boyutu ısıl hesap kaydından (ext.thermal.panels[pano].bus; barFromThermal).
 * Girdi nesneleri değişmez. @returns {{input, notes: string[], cabinet, bar}}
 */
export function panelBusbarInput(pn, res, st = {}, thermalSt = null) {
  const s = st && typeof st === 'object' ? st : {};
  const p = { ...DEFAULTS, ...s, thermal: { ...DEFAULTS.thermal, ...(s.thermal || {}) } };
  const notes = [];
  let cab = null, bar = null;
  if ((s.ipFrom ?? 'cabinet') === 'cabinet') p.ip = p.ip2 = ''; // kaynak pano iken alan gizli: eski elle değer hesaba girmez
  if ((s.ipFrom ?? 'cabinet') === 'cabinet' && pn) {
    cab = ipFromCabinet(pn, res, { basis: s.ipBasis || 'auto' });
    if (cab.ip) {
      p.ip = cab.ip; p.ip2 = '';
      notes.push(`ip = ${fmt(cab.ip, 2)} kA — ${cab.src}`);
      if (+p.phases === 2) { p.ip2 = (SQ3 / 2) * cab.ip; notes.push(t('İki fazlı: ip2 = (√3/2)·ip3 = {ip2} kA (Z(2) = Z(1) kabulü)', { ip2: fmt(p.ip2, 2) })); }
    }
    else notes.push(t('Pano anma alanlarında Ik3 / Ipk / Icw yok — ip elle girilmeli'));
    if (num(s.kappa, null) == null && cab.kappa > 1) p.kappa = Math.min(2, cab.kappa);
    if (p.thermal.on && !pos(s.thermal?.Ith) && !pos(s.thermal?.Ik)) {
      if (cab.IkA) { p.thermal.Ik = cab.IkA; notes.push(t('Isıl kontrol: Ik3 = {ik} kA, Tk = {tk} s', { ik: fmt(cab.IkA, 2), tk: fmt(p.thermal.Tk, 2) })); }
      else if (cab.Icw) { p.thermal.Ith = cab.Icw; p.thermal.Tk = cab.tcw || 1; notes.push(t('Isıl kontrol: Icw = {icw} kA, tcw = {tcw} s', { icw: fmt(cab.Icw, 1), tcw: fmt(cab.tcw || 1, 2) })); }
    }
  }
  if ((s.barFrom ?? 'thermal') === 'thermal' && thermalSt?.bus) {
    bar = barFromThermal(thermalSt.bus);
    if (bar) {
      p.b = bar.b; p.d = bar.d; p.n = bar.n; p.subAxis = bar.subAxis; p.mat = bar.mat;
      if (!pos(s.gap)) p.gap = bar.gap;
      notes.push(t('Bara: ısıl hesap kaydı {n}{size} mm {axis}', { n: bar.n > 1 ? bar.n + ' × ' : '', size: bar.size, axis: bar.subAxis === 'y' ? t('(yatık)') : t('(dik, yüz yüze)') }));
    }
  }
  return { input: p, notes, cabinet: cab, bar };
}
