// Gün ışığı — gök parıltı modelleri (Dalga 4, dl-sky). Saf, DOM'suz; worker'da da çalışır.
// Belge: docs/features/daylight-sky.md
//
// Modeller:
//  • 'uniform'      düzgün parıltılı gök, L = Lz (Eh = π·Lz).
//  • 'cie-overcast' CIE geleneksel kapalı gök (Moon & Spencer 1942; CIE 1955): L = Lz·(1 + 2·cos Z)/3, Eh = (7π/9)·Lz,
//                   zenit/ufuk oranı 3:1.
//  • 'cie'          CIE genel gök, 15 standart tip (ISO 15469:2004 / CIE S 011/E:2003):
//                   L/Lz = f(χ)·φ(Z) / (f(Zs)·φ(0)); φ(Z) = 1 + a·exp(b/cos Z) (φ(90°) = 1);
//                   f(χ) = 1 + c·[exp(d·χ) − exp(d·π/2)] + e·cos²χ. Katsayılar src/rules/cie-sky-types.json
//                   ("doğrulanmalı", kullanıcı kendi tablosunu verebilir — §6 K-G1).
//  • 'cie-clear'    CIE açık gök (CIE 110-1994 / Kittler 1967 bağıntısının genel gök karşılığı): tip 12, kirli atmosfer
//                   için tip 13 (opts.polluted).
//  • 'perez'        Perez tüm-hava gök modeli (Perez, Seals, Michalsky 1993, Solar Energy 50(3):235–245):
//                   lv = [1 + a·exp(b/cos Z)]·[1 + c·exp(d·γ) + e·cos²γ]; a…e = x1 + x2·Zs + Δ·(x3 + x4·Zs),
//                   ε kutusu 1'de c = exp[(Δ·(c1 + c2·Zs))^c3] − c4, d = −exp[Δ·(d1 + d2·Zs)] + d3 + Δ·d4.
//                   ε (gök açıklığı) ve Δ (gök parlaklığı) Perez 1990 tanımlarıyla, ε kutuları ve hava kütlesi
//                   src/pv/transpose.js'ten (perezBin, airmassRelative), atmosfer dışı ışınım src/pv/decomp.js'ten.
//
// Bütün modeller GÖRELİ parıltı verir (CIE modellerinde L(zenit) = 1). Mutlak değer için normalizeSky / skyVector
// yatay aydınlık düzeyine (Eh) ya da zenit parıltısına (Lz) ölçekler. Perez modelinin ışık etkinliği (W → lm)
// dl-climate'tedir; burada çağıran yatay yaygın aydınlık düzeyini (Ev,d) verir.
// Kurallar: açılar derece; azimut kuzeyden saat yönünde; güneş yüksekliği < 0 ise dağılım biçimi için 0'a kırpılır
// (alacakaranlık); güneşin kendi diski bu modellere dahil değildir (dolaysız güneş ayrı hesaplanır).
// Radiance gendaylit/gensky yalnız kavram için okunmuştur; kod kopyalanmamıştır.

import CIE_SKY_JSON from '../rules/cie-sky-types.json' with { type: 'json' };
import { perezBin, airmassRelative } from '../pv/transpose.js';
import { extraRadiation } from '../pv/decomp.js';
import { t, N_ } from '../i18n.js';

const D2R = Math.PI / 180;
const HALF_PI = Math.PI / 2;

/** ISO 15469 tablosu (JSON; kullanici_dogruladi:false) */
export const CIE_SKY_TABLE = CIE_SKY_JSON;
/** 15 standart gök tipi: [{tip, grup, a, b, c, d, e, sinif}] */
export const CIE_SKY_TYPES = Object.freeze(CIE_SKY_JSON.tipler.map((r) => Object.freeze({ ...r })));

/** Model adları. skyModelLabel / cieSkyTypeLabel yalnız ana iş parçacığı (arayüz) içindir: worker'da t() Türkçe döner. */
export const SKY_MODELS = Object.freeze(['uniform', 'cie-overcast', 'cie', 'cie-clear', 'perez']);

export function skyModelLabel(model) {
  switch (model) {
    case 'uniform': return t('Düzgün gök');
    case 'cie-overcast': return t('CIE geleneksel kapalı gök');
    case 'cie': return t('CIE genel gök (15 tip)');
    case 'cie-clear': return t('CIE açık gök');
    case 'perez': return t('Perez tüm-hava gök');
    default: return String(model);
  }
}

/** 15 standart gök tipinin kısa Türkçe açıklaması (VoltCAD ekibinin kendi sözleri) */
export function cieSkyTypeLabel(n) {
  switch (n) {
    case 1: return t('Kapalı gök, dik dereceli, azimutta düzgün');
    case 2: return t('Kapalı gök, dik dereceli, güneşe doğru hafif parlama');
    case 3: return t('Kapalı gök, orta dereceli, azimutta düzgün');
    case 4: return t('Kapalı gök, orta dereceli, güneşe doğru hafif parlama');
    case 5: return t('Düzgün parıltılı gök');
    case 6: return t('Parçalı bulutlu gök, ufukta değişim yok, güneşe doğru hafif parlama');
    case 7: return t('Parçalı bulutlu gök, ufukta değişim yok, belirgin güneş halesi');
    case 8: return t('Parçalı bulutlu gök, ufukta değişim yok, belirgin güneş tacı');
    case 9: return t('Parçalı bulutlu gök, güneş örtük');
    case 10: return t('Parçalı bulutlu gök, parlak güneş çevresi');
    case 11: return t('Beyazımsı mavi gök, belirgin güneş tacı');
    case 12: return t('Açık gök, düşük bulanıklık');
    case 13: return t('Açık gök, kirli atmosfer');
    case 14: return t('Bulutsuz bulanık gök, geniş güneş tacı');
    case 15: return t('Beyazımsı mavi bulanık gök, geniş güneş tacı');
    default: return String(n);
  }
}

// ------------------------------------------------------------------ ortak yardımcılar

/**
 * Doğrulama hatası. Worker'da katalog yüklenmez ve t() Türkçe döner; bu yüzden hata, ana iş parçacığında yeniden
 * çevrilebilmesi için kararlı bir kod (.code) ile çevrilmemiş anahtarı (.i18nKey, N_ ile işaretli) ve parametreleri
 * (.i18nParams) taşır. Worker bunları iletir, arayüz (dl-ui) t(err.i18nKey, err.i18nParams) ile gösterir.
 * Ana iş parçacığında .message zaten çevrilmiştir.
 */
export function skyError(code, key, params) {
  const e = new Error(t(key, params));
  e.code = code; e.i18nKey = key; e.i18nParams = params;
  return e;
}

const num = (v, name) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw skyError('sky/not-number', N_('Gök parametresi sayı olmalı: {name}'), { name });
  return v;
};

/** Dereceleme işlevi φ(Z) = 1 + a·exp(b/cos Z); cos Z ≤ 0'da b < 0 için sınır değeri 1 */
function gradation(a, b, cosZ) {
  if (a === 0) return 1;
  if (b < 0) return cosZ <= 0 ? 1 : 1 + a * Math.exp(b / cosZ);
  if (b === 0) return 1 + a;
  return 1 + a * Math.exp(b / Math.max(cosZ, 0.01)); // b > 0 (yalnız Perez uç durumları): ufukta patlamayı önle
}

/** CIE saçılma işlevi f(χ) */
const cieIndicatrix = (c, d, e, chi) => {
  const cc = Math.cos(chi);
  return 1 + c * (Math.exp(d * chi) - Math.exp(d * HALF_PI)) + e * cc * cc;
};

/** İki yön arasındaki açı [rad] (yükseklik/azimut derece) */
export function angleBetween(alt1, az1, alt2, az2) {
  const e1 = alt1 * D2R, e2 = alt2 * D2R;
  const c = Math.sin(e1) * Math.sin(e2) + Math.cos(e1) * Math.cos(e2) * Math.cos((az1 - az2) * D2R);
  return Math.acos(Math.max(-1, Math.min(1, c)));
}

function sunOf(opts, required) {
  const { sunAlt, sunAz } = opts;
  if (!Number.isFinite(sunAlt) || !Number.isFinite(sunAz)) {
    if (required) throw skyError('sky/sun-required', N_('Güneş konumu gerekli (yükseklik ve azimut, derece)'));
    return { sunAlt: 90, sunAz: 0, clipped: false };
  }
  return { sunAlt: Math.min(90, Math.max(0, sunAlt)), sunAz, clipped: sunAlt < 0 };
}

// ------------------------------------------------------------------ CIE modelleri

/** CIE geleneksel kapalı gök: L/Lz = (1 + 2·sin h)/3 */
export const cieOvercastRel = (altDeg) => (altDeg < 0 ? 0 : (1 + 2 * Math.sin(Math.min(altDeg, 90) * D2R)) / 3);

/**
 * CIE genel gök tipinin katsayıları.
 * @param {number|{a:number,b:number,c:number,d:number,e:number}} type 1…15 ya da özel katsayılar
 * @param {{table?:{tipler:object[]}}} [opts] table: kullanıcının yüklediği tablo (cie-sky-types.json biçiminde)
 */
export function cieSkyParams(type, { table } = {}) {
  if (type && typeof type === 'object') {
    const p = { a: num(type.a, 'a'), b: num(type.b, 'b'), c: num(type.c, 'c'), d: num(type.d, 'd'), e: num(type.e, 'e') };
    if (p.b > 0) throw skyError('sky/cie-b-positive', N_('CIE dereceleme katsayısı b sıfırdan büyük olamaz: {b}'), { b: p.b });
    return p;
  }
  const rows = table?.tipler || CIE_SKY_TYPES;
  const r = Number.isInteger(type) ? rows.find((x) => x.tip === type) : null;
  if (!r) throw skyError('sky/type-range', N_('CIE gök tipi 1–15 arasında olmalı: {type}'), { type: String(type) });
  return cieSkyParams({ a: r.a, b: r.b, c: r.c, d: r.d, e: r.e });
}

/**
 * CIE genel gök göreli parıltısı L/Lz.
 * @returns {(altDeg:number, azDeg:number) => number}
 */
export function cieGeneralSky(type, sunAlt, sunAz, opts = {}) {
  num(sunAlt, 'sunAlt'); num(sunAz, 'sunAz');
  const { a, b, c, d, e } = cieSkyParams(type, opts);
  const sAlt = Math.min(90, Math.max(0, sunAlt));
  const Zs = (90 - sAlt) * D2R;
  const den = cieIndicatrix(c, d, e, Zs) * gradation(a, b, 1);
  const sAs = Math.sin(sAlt * D2R), cAs = Math.cos(sAlt * D2R);
  return (altDeg, azDeg) => {
    if (altDeg < 0) return 0;
    const al = Math.min(altDeg, 90) * D2R;
    const sa = Math.sin(al), ca = Math.cos(al);
    const cc = sa * sAs + ca * cAs * Math.cos((azDeg - sunAz) * D2R);
    const chi = Math.acos(Math.max(-1, Math.min(1, cc)));
    return (cieIndicatrix(c, d, e, chi) * gradation(a, b, sa)) / den;
  };
}

// ------------------------------------------------------------------ Perez tüm-hava modeli

/**
 * Perez, Seals, Michalsky (1993) tablo 1 katsayıları; satır = ε kutusu 1…8, sütun [x1, x2, x3, x4].
 * Yayımlanmış makale değerleridir (Radiance gendaylit ve birçok açık kaynak araç aynı tabloyu kullanır);
 * VoltCAD ekibince makalenin özgün nüshasından yeniden DOĞRULANMALIDIR.
 */
export const PEREZ_1993 = Object.freeze({
  a: [[1.3525, -0.2576, -0.2690, -1.4366], [-1.2219, -0.7730, 1.4148, 1.1016], [-1.1000, -0.2515, 0.8952, 0.0156],
    [-0.5484, -0.6654, -0.2672, 0.7117], [-0.6000, -0.3566, -2.5000, 2.3250], [-1.0156, -0.3670, 1.0078, 1.4051],
    [-1.0000, 0.0211, 0.5025, -0.5119], [-1.0500, 0.0289, 0.4260, 0.3590]],
  b: [[-0.7670, 0.0007, 1.2734, -0.1233], [-0.2054, 0.0367, -3.9128, 0.9156], [0.2782, -0.1812, -4.5000, 1.1766],
    [0.7234, -0.6219, -5.6812, 2.6297], [0.2937, 0.0496, -5.6812, 1.8415], [0.2875, -0.5328, -3.8500, 3.3750],
    [-0.3000, 0.1922, 0.7023, -1.6317], [-0.3250, 0.1156, 0.7781, 0.0025]],
  c: [[2.8000, 0.6004, 1.2375, 1.0000], [6.9750, 0.1774, 6.4477, -0.1239], [24.7219, -13.0812, -37.7000, 34.8438],
    [33.3389, -18.3000, -62.2500, 52.0781], [21.0000, -4.7656, -21.5906, 7.2492], [14.0000, -0.9999, -7.1406, 7.5469],
    [19.0000, -5.0000, 1.2438, -1.9094], [31.0625, -14.5000, -46.1148, 55.3750]],
  d: [[1.8734, 0.6297, 0.9738, 0.2809], [-1.5798, -0.5081, -1.7812, 0.1080], [-5.0000, 1.5218, 3.9229, -2.6204],
    [-3.5000, 0.0016, 1.1477, 0.1062], [-3.5000, -0.1554, 1.4062, 0.3988], [-3.4000, -0.1078, -1.0750, 1.5702],
    [-4.0000, 0.0250, 0.3844, 0.2656], [-7.2312, 0.4050, 13.3500, 0.6234]],
  e: [[0.0356, -0.1246, -0.5718, 0.9938], [0.2624, 0.0672, -0.2190, -0.4285], [-0.0156, 0.1597, 0.4199, -0.5562],
    [0.4659, -0.3296, -0.0876, -0.0329], [0.0032, 0.0766, -0.0656, -0.1294], [-0.0672, 0.4016, 0.3017, -0.4844],
    [1.0468, -0.3788, -2.4517, 1.4656], [1.5000, -0.6426, 1.8564, 0.5636]],
});

/** Perez modelinin geçerli kabul edilen parametre aralığı (ölçüm kümesinin kabaca kapsadığı aralık — doğrulanmalı) */
export const PEREZ_LIMITS = Object.freeze({ epsMin: 1, epsMax: 12, deltaMin: 0.01, deltaMax: 0.6 });

/**
 * Işınım verisinden Perez ε ve Δ (Perez 1990 denklem 1–2; κ = 1,041, Zs radyan).
 * @param {{dhi:number, dni:number, sunAlt:number, doy?:number, dniExtra?:number, airmass?:number}} p [W/m²]
 * @returns {{epsilon:number, delta:number, bin:number, dark:boolean}} dark: yaygın ışınım yok (gök karanlık)
 */
export function perezParams({ dhi, dni, sunAlt, doy, dniExtra, airmass } = {}) {
  num(dhi, 'dhi'); num(dni, 'dni'); num(sunAlt, 'sunAlt');
  if (dhi <= 0) return { epsilon: 1, delta: 0, bin: 0, dark: true };
  const zenDeg = 90 - Math.max(0, Math.min(90, sunAlt));
  const z = zenDeg * D2R;
  const k = 1.041 * z ** 3;
  const epsilon = ((dhi + Math.max(dni, 0)) / dhi + k) / (1 + k);
  const E0 = Number.isFinite(dniExtra) ? dniExtra : extraRadiation(Number.isFinite(doy) ? doy : 172);
  let m = Number.isFinite(airmass) ? airmass : airmassRelative(Math.min(zenDeg, 90));
  if (!Number.isFinite(m)) m = airmassRelative(90);
  const delta = (dhi * m) / E0;
  return { epsilon, delta, bin: perezBin(Math.max(epsilon, 1)), dark: false };
}

/**
 * Perez tanım bölgesi düzeltmesi (gendaylit'in parametre denetimindeki kavramla aynı; kod kopyalanmadı — DOĞRULANMALI):
 * düşük açıklıklı kutularda (1,065 ≤ ε < 2,8; kutular 2–5) Δ < 0,2 için a < −1 ve b ≳ 0 olur, dereceleme terimi
 * 1 + a·exp(b/cos Z) bütün yarıkürede negatife düşer ve gök tümüyle kararır. Bu kutularda Δ en az 0,2'ye çekilir.
 */
export const PEREZ_DOMAIN = Object.freeze({ epsLow: 1.065, epsHigh: 2.8, deltaFloor: 0.2, deltaStep: 0.02, minLit: 0.25 });

/**
 * Perez katsayıları a…e (ε, Δ, Zs).
 * @param {number} epsilon @param {number} delta @param {number} sunZenithRad
 * @param {{clamp?:boolean, domain?:boolean}} [opts] clamp (varsayılan true): ε ve Δ PEREZ_LIMITS aralığına kırpılır;
 *   domain (varsayılan true): PEREZ_DOMAIN Δ tabanı uygulanır (uygulanırsa adjusted: true)
 * @returns {{a:number,b:number,c:number,d:number,e:number,bin:number,epsilon:number,delta:number,deltaInput:number,adjusted:boolean}}
 *   delta: kullanılan Δ; deltaInput: kırpmadan/düzeltmeden önceki Δ
 */
export function perezCoefficients(epsilon, delta, sunZenithRad, { clamp = true, domain = true } = {}) {
  num(epsilon, 'epsilon'); num(delta, 'delta'); num(sunZenithRad, 'Zs');
  let eps = Math.max(epsilon, PEREZ_LIMITS.epsMin), dl = Math.max(delta, 0);
  if (clamp) {
    eps = Math.min(eps, PEREZ_LIMITS.epsMax);
    dl = Math.min(Math.max(dl, PEREZ_LIMITS.deltaMin), PEREZ_LIMITS.deltaMax);
  }
  let adjusted = false;
  if (domain && eps >= PEREZ_DOMAIN.epsLow && eps < PEREZ_DOMAIN.epsHigh && dl < PEREZ_DOMAIN.deltaFloor) {
    dl = PEREZ_DOMAIN.deltaFloor; adjusted = true;
  }
  const Z = Math.min(Math.max(sunZenithRad, 0), HALF_PI);
  const bin = perezBin(eps);
  const lin = (x) => x[0] + x[1] * Z + dl * (x[2] + x[3] * Z);
  const P = PEREZ_1993;
  const a = lin(P.a[bin]), b = lin(P.b[bin]), e = lin(P.e[bin]);
  let c, d;
  if (bin === 0) {
    const [c1, c2, c3, c4] = P.c[0], [d1, d2, d3, d4] = P.d[0];
    const base = dl * (c1 + c2 * Z);
    c = Math.exp(Math.max(base, 0) ** c3) - c4;
    d = -Math.exp(dl * (d1 + d2 * Z)) + d3 + dl * d4;
  } else {
    c = lin(P.c[bin]); d = lin(P.d[bin]);
  }
  return { a, b, c, d, e, bin, epsilon: eps, delta: dl, deltaInput: delta, adjusted };
}

/** Katsayılardan ham Perez parıltı işlevi (negatif değerler 0'a kırpılır) */
function perezShape({ a, b, c, d, e }, sAlt, sunAz) {
  const sAs = Math.sin(sAlt * D2R), cAs = Math.cos(sAlt * D2R);
  return (altDeg, azDeg) => {
    if (altDeg < 0) return 0;
    const al = Math.min(altDeg, 90) * D2R;
    const sa = Math.sin(al), ca = Math.cos(al);
    const cg = sa * sAs + ca * cAs * Math.cos((azDeg - sunAz) * D2R);
    const g = Math.acos(Math.max(-1, Math.min(1, cg)));
    const cgc = Math.cos(g);
    const v = gradation(a, b, sa) * (1 + c * Math.exp(d * g) + e * cgc * cgc);
    return Number.isFinite(v) && v > 0 ? v : 0;
  };
}

/**
 * Gökte yeterli ışık var mı: kaba örneklemede (eşit izdüşümlü katı açılı 24 × 48 nokta) parıltısı > 0 olan noktaların
 * payı en az PEREZ_DOMAIN.minLit olmalı. Yalnız "tümlev > 0" yetmez: çok küçük aydınlık bir bölge kalırsa gök biçimi
 * bozuktur ve MF1 parça toplamı sürekli tümlevden %20'den çok sapar.
 */
function hasLight(L) {
  const nV = 24, nAz = 48;
  let lit = 0;
  for (let i = 0; i < nV; i++) {
    const alt = Math.asin(Math.sqrt((i + 0.5) / nV)) / D2R;
    for (let j = 0; j < nAz; j++) if (L(alt, ((j + 0.5) * 360) / nAz) > 0) lit++;
  }
  return lit / (nV * nAz) >= PEREZ_DOMAIN.minLit;
}

/**
 * Perez tüm-hava gök göreli parıltısı (ham lv, negatif değerler 0'a kırpılır).
 * Güvence (opts.guard, varsayılan true): kırpmadan sonra gök tümüyle ya da büyük ölçüde karanlık kalırsa (aydınlık
 * pay < PEREZ_DOMAIN.minLit) Δ, PEREZ_LIMITS.deltaMax'a dek
 * PEREZ_DOMAIN.deltaStep adımlarla artırılır; yine ışık yoksa CIE geleneksel kapalı gök biçimine düşülür. Sessizce
 * sıfır gök dönmez: ne yapıldığı dönen işlevin .info alanında yazar
 * ({...katsayılar, adjusted:boolean, fallback:null|'cie-overcast'}).
 * @returns {((altDeg:number, azDeg:number) => number) & {info:object}}
 */
export function perezSky(epsilon, delta, sunAlt, sunAz, opts = {}) {
  num(sunAlt, 'sunAlt'); num(sunAz, 'sunAz');
  const sAlt = Math.min(90, Math.max(0, sunAlt));
  const Zs = (90 - sAlt) * D2R;
  let co = perezCoefficients(epsilon, delta, Zs, opts);
  let L = perezShape(co, sAlt, sunAz);
  let adjusted = co.adjusted, fallback = null;
  if (opts.guard !== false && !hasLight(L)) {
    let found = false;
    for (let k = 1; ; k++) {
      const d = co.delta + k * PEREZ_DOMAIN.deltaStep;
      if (d > PEREZ_LIMITS.deltaMax + 1e-9) break;
      const c2 = perezCoefficients(epsilon, d, Zs, { ...opts, clamp: true });
      const L2 = perezShape(c2, sAlt, sunAz);
      if (hasLight(L2)) { co = c2; L = L2; found = true; break; }
    }
    adjusted = true;
    if (!found) { fallback = 'cie-overcast'; L = (alt) => cieOvercastRel(alt); }
  }
  const info = { ...co, deltaInput: delta, adjusted, fallback };
  const out = (alt, az) => L(alt, az);
  out.info = info;
  return out;
}

// ------------------------------------------------------------------ genel üretici

/**
 * Gök modeli üretir.
 * @param {object} spec
 * @param {'uniform'|'cie-overcast'|'cie'|'cie-clear'|'perez'} spec.model
 * @param {number} [spec.type] 'cie' için 1…15 (ya da {a,b,c,d,e})
 * @param {number} [spec.sunAlt] @param {number} [spec.sunAz] güneş konumu [°] (cie / cie-clear / perez için gerekli)
 * @param {boolean} [spec.polluted] 'cie-clear' için tip 13
 * @param {number} [spec.epsilon] @param {number} [spec.delta] 'perez' için; yoksa dhi/dni (+doy) ile hesaplanır
 * @param {object} [spec.table] kullanıcının CIE tablosu
 * @returns {{model:string, L:(alt:number, az:number)=>number, Lz:number, sunAlt:number|null, sunAz:number|null,
 *   params:object, dark:boolean, sunClipped:boolean, adjusted:boolean, fallback:null|string}} L göreli parıltı;
 *   Lz = L(zenit). adjusted/fallback yalnız Perez'de dolabilir (bkz. perezSky): Δ düzeltildi / kapalı gök biçimine düşüldü.
 */
export function skyModel(spec = {}) {
  const model = spec.model || 'cie-overcast';
  let L, params = {}, dark = false, sun = { sunAlt: null, sunAz: null, clipped: false };
  switch (model) {
    case 'uniform':
      L = (alt) => (alt < 0 ? 0 : 1);
      break;
    case 'cie-overcast':
      L = cieOvercastRel;
      break;
    case 'cie':
    case 'cie-clear': {
      sun = sunOf(spec, true);
      const type = model === 'cie-clear' ? (spec.polluted ? 13 : 12) : (spec.type ?? 1);
      params = { type, ...cieSkyParams(type, spec) };
      L = cieGeneralSky(type, sun.sunAlt, sun.sunAz, spec);
      break;
    }
    case 'perez': {
      sun = sunOf(spec, true);
      let eps = spec.epsilon, dl = spec.delta;
      if (!Number.isFinite(eps) || !Number.isFinite(dl)) {
        if (!Number.isFinite(spec.dhi) || !Number.isFinite(spec.dni)) throw skyError('sky/perez-input', N_('Perez modeli için ε ve Δ ya da DHI ve DNI gerekli'));
        const pp = perezParams({ ...spec, sunAlt: spec.sunAlt });
        eps = pp.epsilon; dl = pp.delta; dark = pp.dark;
      }
      if (dark) {
        params = perezCoefficients(eps, dl, (90 - sun.sunAlt) * D2R, spec);
        L = () => 0;
      } else {
        L = perezSky(eps, dl, sun.sunAlt, sun.sunAz, spec);
        params = L.info;
      }
      break;
    }
    default:
      throw skyError('sky/unknown-model', N_('Bilinmeyen gök modeli: {model}'), { model: String(model) });
  }
  return { model, L, Lz: L(90, 0), sunAlt: sun.sunAlt, sunAz: sun.sunAz, params, dark, sunClipped: sun.clipped,
    adjusted: !!params.adjusted, fallback: params.fallback || null };
}

// ------------------------------------------------------------------ tümleme ve normalizasyon

/**
 * Yatay aydınlık düzeyi Eh = ∫ L·cos Z dω (gök yarıküresi) — sayısal tümleme.
 * Değişken v = sin²(yükseklik) ile dω·cos Z = ½·dv·dφ olur; v ve φ'de orta nokta kuralı.
 * @param {(alt:number, az:number)=>number|{L:Function}} sky
 * @param {{nV?:number, nAz?:number}} [opts]
 */
export function horizontalIlluminance(sky, { nV = 256, nAz = 512 } = {}) {
  const L = typeof sky === 'function' ? sky : sky.L;
  const R2D = 180 / Math.PI;
  let s = 0;
  for (let i = 0; i < nV; i++) {
    const v = (i + 0.5) / nV;
    const alt = Math.asin(Math.sqrt(v)) * R2D;
    let row = 0;
    for (let j = 0; j < nAz; j++) row += L(alt, ((j + 0.5) * 360) / nAz);
    s += row;
  }
  return (s * 0.5 * (1 / nV) * ((2 * Math.PI) / nAz));
}

/** Analitik Eh/Lz oranları: düzgün gök π, CIE kapalı gök 7π/9 */
export const EH_OVER_LZ = Object.freeze({ uniform: Math.PI, 'cie-overcast': (7 * Math.PI) / 9 });

/**
 * Göreli modeli mutlak parıltıya ölçekler.
 * @param {{L:Function, model:string}} sky skyModel çıktısı
 * @param {{Eh?:number, Lz?:number, nV?:number, nAz?:number}} target Eh [lx] (yatay gök aydınlık düzeyi) ya da Lz [cd/m²]
 * @returns {{L:(alt:number, az:number)=>number, scale:number, Eh:number, Lz:number, degenerate:boolean}}
 *   degenerate: gök karanlık değil (dark ≠ true) ama tümlev/zenit ≤ 0, ölçek 0 — çağıran bunu hata saymalıdır
 */
export function normalizeSky(sky, target = {}, opts = {}) {
  const rel = typeof sky === 'function' ? { L: sky, model: '' } : sky;
  const ratio = EH_OVER_LZ[rel.model];
  const lz0 = rel.L(90, 0);
  const eh0 = ratio !== undefined ? ratio * lz0 : horizontalIlluminance(rel.L, opts);
  let scale;
  if (Number.isFinite(target.Lz)) scale = lz0 > 0 ? target.Lz / lz0 : 0;
  else scale = eh0 > 0 ? (Number.isFinite(target.Eh) ? target.Eh : 1) / eh0 : 0;
  const degenerate = !rel.dark && !(scale > 0) && !(target.Eh === 0 || target.Lz === 0);
  return { L: (alt, az) => scale * rel.L(alt, az), scale, Eh: scale * eh0, Lz: scale * lz0, degenerate };
}

/**
 * Gök vektörü: her gök parçasının merkezindeki parıltı (göreli ya da ölçekli) ve aydınlık düzeyi payları.
 * @param {{L:Function, model?:string}} sky skyModel çıktısı (ya da L işlevi)
 * @param {{count:number, skyCount?:number, groundIndex?:number, alt:Float64Array, az:Float64Array, omegaCos:Float64Array}} patches
 * @param {{Eh?:number, Lz?:number, normalize?:'continuous'|'discrete', groundReflectance?:number}} [opts]
 *   normalize 'continuous' (varsayılan): sürekli modelin tümlevi Eh olacak biçimde ölçekler (parça toplamı ≈ Eh);
 *   'discrete': parça toplamı Σ L·Ω·cos tam olarak Eh olur. groundReflectance: zemin parçası varsa L = ρ·Eh/π.
 * @returns {{L:Float64Array, weights:Float64Array, Eh:number, EhPatches:number, scale:number, degenerate:boolean}}
 *   degenerate: gök karanlık değil ama parça toplamı ya da tümlev ≤ 0 (sessiz sıfır yerine işaret)
 *   L [cd/m²] (hedef verilmezse Eh = 1'e göre); weights: L·Ω·cos / Σ (gök parçaları, toplam 1)
 */
export function skyVector(sky, patches, opts = {}) {
  const rel = typeof sky === 'function' ? { L: sky, model: '' } : sky;
  const { normalize = 'continuous', groundReflectance = 0.2 } = opts;
  const n = patches.count, nSky = patches.skyCount ?? n;
  const raw = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < nSky; i++) {
    raw[i] = rel.L(patches.alt[i], patches.az[i]);
    sum += raw[i] * patches.omegaCos[i];
  }
  let scale, degenerate = !rel.dark && !(sum > 0);
  if (normalize === 'discrete' && !Number.isFinite(opts.Lz)) {
    const Eh = Number.isFinite(opts.Eh) ? opts.Eh : 1;
    scale = sum > 0 ? Eh / sum : 0;
  } else {
    const ns = normalizeSky(rel, { Eh: opts.Eh, Lz: opts.Lz }, opts);
    scale = ns.scale; degenerate = degenerate || ns.degenerate;
  }
  const L = new Float64Array(n), weights = new Float64Array(n);
  for (let i = 0; i < nSky; i++) {
    L[i] = raw[i] * scale;
    weights[i] = sum > 0 ? (raw[i] * patches.omegaCos[i]) / sum : 0;
  }
  const EhPatches = sum * scale;
  const gi = patches.groundIndex ?? -1;
  if (gi >= 0 && gi < n) L[gi] = (groundReflectance * EhPatches) / Math.PI;
  if (opts.Eh === 0 || opts.Lz === 0) degenerate = false;
  return { L, weights, Eh: Number.isFinite(opts.Eh) ? opts.Eh : EhPatches, EhPatches, scale, degenerate };
}

/** En parlak gök parçasının sırası (sınamalar ve görselleştirme için) */
export function brightestPatch(sky, patches) {
  const L = typeof sky === 'function' ? sky : sky.L;
  let best = -1, bv = -Infinity;
  const nSky = patches.skyCount ?? patches.count;
  for (let i = 0; i < nSky; i++) {
    const v = L(patches.alt[i], patches.az[i]);
    if (v > bv) { bv = v; best = i; }
  }
  return best;
}
