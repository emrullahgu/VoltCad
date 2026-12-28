// gG sigortanın standart SINIR değerleri ve bunlarla kanıtlanabilen seçicilik (DOM'suz).
//
// Buradaki tablolar bir ürünün eğrisi değildir: standarda uyan her gG sigortanın uyduğu sınırlardır. Bu yüzden yalnız güvenli zarf olarak
// kullanılır (en erken erime / en geç kesme); zarfla kanıtlanamayan sonuç "kontrol edilemedi" kalır. Kullanıcının ürün verisi önceliklidir.
//
// Kapılar arasında kullanılan tek ek bağıntı: ısınan elemanın (sigorta teli, bimetal) erime / açma I²t'si akım arttıkça artmaz (kısa sürede
// ısı kaybı azalır). Bilinen (Ik, tk) noktası için I ≤ Ik'da t ≥ tk·(Ik/I)², I ≥ Ik'da t ≤ tk·(Ik/I)². Ürün eğrisi gerekmez.
import P from '../../data/tcc/tolerance-presets.json' with { type: 'json' };
import { ggConventional, setFuseGates } from './fuse.js';
import { noTripI, assumedIi, isTyp, ownCurve } from './devices.js';

/**
 * gG kapıları ve 0,01 s'deki en küçük erime öncesi I²t (IEC 60269-1; bütün gövde tipleri, 16–1250 A):
 * In: [Imin(10 s), Imax(5 s), Imin(0,1 s), Imax(0,1 s) (A), I²t en az (A²s)]
 * Kaynaklar (27.12.2026'da iki kişi ayrı ayrı okudu, bütün satırlar aynı):
 *   IS 13703-1:1993 (= IEC 269-1:1986) Tablo III s.17 ve VI s.24 — law.resource.org/pub/in/bis/S05/is.13703.1.1993.pdf
 *   Schneider Electric CA908036E v3.2 (2018) s.2–3 — tekdok.dk/flipbooks/CA908036E/CA908036E.pdf
 *   UTE NO-DIS-MA-6501 (2008) Tablo V–VI — comprasestatales.gub.uy/Aclaraciones/aclar_llamado_i301163_1.pdf
 *   Enel GSCL004 (2016) Tablo 7 ve 14 (25, 40–630 A) — eneldistribuicao.com.br/ce/documentos/GSCL-004_R-00.pdf
 */
export const GG_GATES = {
  16: [33, 65, 85, 150, 300], 20: [42, 85, 110, 200, 500], 25: [52, 110, 150, 260, 1000], 32: [75, 150, 200, 350, 1800],
  40: [95, 190, 260, 450, 3000], 50: [125, 250, 350, 610, 5000], 63: [160, 320, 450, 820, 9000], 80: [215, 425, 610, 1100, 16000],
  100: [290, 580, 820, 1450, 27000], 125: [355, 715, 1100, 1910, 46000], 160: [460, 950, 1450, 2590, 86000], 200: [610, 1250, 1910, 3420, 140000],
  250: [750, 1650, 2590, 4500, 250000], 315: [1050, 2200, 3420, 6000, 400000], 400: [1420, 2840, 4500, 8060, 760000], 500: [1780, 3800, 6000, 10600, 1300000],
  630: [2200, 5100, 8060, 14140, 2250000], 800: [3060, 7000, 10600, 19000, 3800000], 1000: [4000, 9500, 14140, 24000, 7840000], 1250: [5000, 13000, 19000, 35000, 13700000],
};
/**
 * 16 A altı kapılar YALNIZ NH (IEC 60269-2 Sistem A) içindir; öteki gövdelerde sınır farklıdır, 0,01 s I²t değeri yoktur.
 * Kaynaklar: GOST IEC 60269-2 taslağı (= IEC 60269-2:2013+A1+A2) Tablo 102 — ksm.kz/media/coreapp/gostdiscussion/ru_1_401_2025.docx; UTE NO-DIS-MA-6501 Tablo V
 */
export const NH_SMALL = { 6: [11, 28, 26, 72], 8: [16, 35.2, 41.6, 92], 10: [22, 46.5, 58, 110], 12: [24, 55.2, 69.6, 140.4] };
/**
 * NH (IEC 60269-2 Sistem A): prospektif akımda en küçük erime öncesi I²t. In: [[Ip (A), I²t (A²s)], …]
 *   1. nokta Tablo 113 (seçicilik deneyi) — kaynaklar: IEC 60269-2:2013/AMD2:2024 açık ön izlemesi s.7 (cdn.standards.iteh.ai/samples/103792/…), GOST IEC 60269-2 taslağı Tablo 113
 *   2. nokta Tablo 108 (kesiciyle seçicilik) — kaynaklar: Enel GSCL004 Tablo 15 s.29, e-distribución NNL011 (2017) Tablo 14 s.25, GOST IEC 60269-2 taslağı Tablo 108
 */
export const NH_PRE = {
  2: [[13, 0.67]], 4: [[35, 4.9]], 6: [[64, 16.4]], 8: [[100, 40]], 10: [[130, 67.6]], 12: [[180, 130]], 16: [[270, 291]], 20: [[400, 640]],
  25: [[550, 1210], [900, 810]], 32: [[790, 2500]], 35: [[790, 3000]], 40: [[1000, 4000], [1580, 2500]], 50: [[1200, 5750], [2000, 4000]],
  63: [[1500, 9000], [2510, 6300]], 80: [[1850, 13700], [3160, 10000]], 100: [[2300, 21200], [4000, 16000]], 125: [[3000, 36000], [4900, 24000]],
  160: [[4000, 64000], [6520, 42500]], 200: [[5100, 104000], [8830, 78000]], 224: [[5900, 139000]], 250: [[6800, 185000]], 300: [[8700, 302000]],
  315: [[8700, 302000]], 355: [[10200, 412000]], 400: [[11800, 557000]], 425: [[11800, 650000]], 500: [[15000, 900000]], 630: [[20000, 1600000]],
  800: [[26000, 2700000]], 1000: [[37000, 5470000]], 1250: [[50000, 10000000]],
};
/**
 * Otomatik sigorta, enerji sınıfı 3: Icn'e kadar geçirilen en büyük I²t (A²s). [In üst sınırı, {Icn: I²t}] — EN 60898-1:2019 Ek ZA Tablo ZA.1 (B), ZA.2 (C).
 * Kaynaklar: OVE EN 60898-1 yayıncı ön izlemeleri (2021-02 s.3 ve 2025-09 s.9, shop.ove.at), BEAMA kesici standartları kılavuzu (2020) s.16–17.
 * 2012 öncesi baskıda C sınırları daha yüksektir; D eğrisi ve 63 A üstü için sınır yoktur.
 */
export const CLASS3 = {
  B: [[16, { 3000: 15000, 4500: 25000, 6000: 35000, 10000: 70000 }], [32, { 3000: 18000, 4500: 32000, 6000: 45000, 10000: 90000 }], [40, { 3000: 21600, 4500: 38400, 6000: 54000, 10000: 108000 }], [63, { 3000: 28000, 4500: 48000, 6000: 65000, 10000: 135000 }]],
  C: [[16, { 3000: 17000, 4500: 28000, 6000: 40000, 10000: 80000 }], [32, { 3000: 20000, 4500: 37000, 6000: 52000, 10000: 100000 }], [40, { 3000: 24000, 4500: 45000, 6000: 63000, 10000: 120000 }], [63, { 3000: 30000, 4500: 55000, 6000: 75000, 10000: 145000 }]],
};
export const ICN3 = [3000, 4500, 6000, 10000];
/** Bu akım noktasından önce zaman eğrileri karar verir: standart kapıda 0,1 s; ürün eğrisinde 0,05 s (kesicide zaman–akım eğrisi ~50 ms altında kullanılmaz: IEC TR 61912-2 3.2.10; Schneider CA908036E s.5) */
const T_CURVE = 0.05;
const SQ2 = Math.SQRT2;

const isFuse = (m) => m.model === 'FUSE';
const hasCurve = (m) => m.dev.curves.min.length > 0 || m.dev.curves.max.length > 0;
/** Kapı satırı {g: [Imin10, Imax5, Imin01, Imax01], pre: [[Ip, I²t]…]} | null. own: kullanıcının kapı satırı (öncelikli) */
export function fuseLimits(In, sys = '', own = null) {
  const s = GG_GATES[In] || (sys === 'NH' ? NH_SMALL[In] : null), g = ['Imin10', 'Imax5', 'Imin01', 'Imax01'].map((k, i) => (+own?.[k] > 0 ? +own[k] : s?.[i]));
  if (g.some((x) => !(x > 0))) return null;
  return { g, own: !!own, pre: [...(s?.[4] ? [[Math.sqrt(s[4] / 0.01), s[4]]] : []), ...((sys === 'NH' && NH_PRE[In]) || [])] };
}
setFuseGates(fuseLimits);
/** Bilinen [I, t] noktalarından I²t bağıntısıyla süre sınırları */
const loFrom = (pts, I) => Math.max(0, ...pts.filter((p) => I <= p[0]).map(([a, t]) => t * (a / I) ** 2));
const hiFrom = (pts, I) => Math.min(Infinity, ...pts.filter((p) => I >= p[0]).map(([a, t]) => t * (a / I) ** 2));

/** gG sigortanın standart süre zarfı: {lo(I) en erken erime, hi(I) en geç kesme}. Inf'e kadar ∞: geleneksel sürede erimez */
export function fuseEnvelope(In, L) {
  const c = ggConventional(In), [i10, i5, i01, x01] = L.g;
  return {
    lo: (I) => (I <= c.InfA ? Infinity : loFrom([[i10, 10], [i01, 0.1]], I)),
    hi: (I) => (I >= x01 ? 0.1 : hiFrom([[c.IfA, c.t], [i5, 5]], I)), // 0,1 s altında ark süresi de vardır: 0,1 s'nin altına inilmez
    pickLo: c.InfA, pickHi: c.IfA, fast: x01,
  };
}
/** Otomatik sigortanın IEC 60898-1 noktalarından kanıtlanan süre zarfı; noktalar arasında eğri biçimi kabul edilmez */
export function mcbEnvelope(In, magLo, magHi) {
  const c = P.mcb.conventional, t255 = In > 32 ? c.t255maxGt32 : c.t255maxLe32;
  return {
    lo: (I) => (I <= c.Int * In ? Infinity : loFrom([[c.I255 * In, c.t255min], [magLo, P.mcb.magTime * (1 + 1e-9)]], I)), // alt sınırda 0,1 s içinde açmaz
    hi: (I) => (I >= magHi ? P.mcb.magTime * (1 - 1e-9) : hiFrom([[c.It * In, c.t], [c.I255 * In, t255]], I)), // ani bölgede t < 0,1 s
  };
}
/** Kesicinin yalnız standarttan bilinen zarfı (ısıl bölgenin ara biçimi kabul edilmez) */
function breakerEnvelope(m) {
  const d = m.dev, s = d.device.settings, In = d.device.In, own = ownCurve(d);
  if (m.model === 'MCB-60898' && m.std) return { ...mcbEnvelope(In, m.std.magLo, m.std.magHi), pickLo: m.pickLo, pickHi: m.pickHi, fast: m.std.magHi, inst: m.std.magLo };
  if (m.model === 'TM-60947' && m.std && !d.parametric.t6 && !own) {
    const IrA = s.Ir * In, Tc = In <= 63 ? P.tm.conventional.tLe63 : P.tm.conventional.tGt63;
    return {
      th: true, lo: (I) => (I <= P.tm.conventional.Int * IrA ? Infinity : 0),
      hi: (I) => (I >= m.std.magHi ? P.tm.tInstMax : hiFrom([[P.tm.conventional.It * IrA, Tc]], I)),
      pickLo: m.pickLo, pickHi: m.pickHi, fast: m.std.magHi, inst: m.std.magLo,
    };
  }
  return modelEnvelope(m);
}
/** Ürün eğrisi / ayarı girilmiş cihaz: kendi modeli. Sigortada son veri noktasının ötesi kanıt değildir (erime I²t'si düşmeye, ark payı artmaya devam edebilir) */
function modelEnvelope(m) {
  const c = m.dev.curves, s = m.dev.device.settings, own = ownCurve(m.dev);
  // kesicinin 50 ms'den önce açabildiği en küçük akım: üstünde süreler değil, sigortanın geçirdiği tepe akımı karar verir
  const inst = isFuse(m) ? null : Math.min(own ? Infinity : m.std?.magLo ?? (m.model === 'ETU-LSIG' && s.Ii != null ? m.breaks[m.breaks.length - 2] : Infinity), noTripI(m, T_CURVE) ?? Infinity);
  // standart modelin ani açma süresi (10 / 30 ms) tipik kabuldür: kanıtta 0,1 s
  const hi = m.std && !own ? (I) => (I >= m.std.magHi ? P.mcb.magTime * (1 - 1e-9) : m.tmax(I)) : m.tmax;
  const e = { lo: m.tmin, hi, pickLo: m.pickLo, pickHi: m.pickHi, fast: m.std?.magHi ?? m.instI, inst };
  if (!isFuse(m)) return e;
  const k = c.unit === 'xIn' ? m.dev.device.In : 1, last = (p) => Math.max(...p.map((x) => x[0])) * k, tol = m.dev.parametric.tol?.F || P.fuse.tol.F;
  const nLo = c.min.length ? last(c.min) : last(c.max) * (1 + tol[0]), nHi = c.max.length ? last(c.max) : last(c.min) * (1 + tol[1]);
  return { ...e, lo: (I) => (I > nLo * (1 + 1e-9) ? 0 : m.tmin(I)), hi: (I) => m.tmax(Math.min(I, nHi)), nLo };
}

/** Kullanıcı noktaları: aralıkta log-log ara değer; dışında yalnız izin verilen yönde uç değer, yoksa null */
function at(pts, I, below, above) {
  const S = [...(pts || [])].sort((a, b) => a[0] - b[0]);
  if (!S.length) return null;
  const a = S[0], z = S[S.length - 1];
  if (I < a[0]) return below ? a[1] : null;
  if (I > z[0] * (1 + 1e-9)) return above ? z[1] : null;
  for (let i = 1; i < S.length; i++) if (I <= S[i][0]) return S[i - 1][1] * (S[i][1] / S[i - 1][1]) ** (Math.log(I / S[i - 1][0]) / Math.log(S[i][0] / S[i - 1][0]));
  return z[1];
}
/** Enerji sınıfı 3 seçilmiş B / C otomatik sigortada {Icn, i2t} | null */
export function class3(dev, Un = null) {
  const Icn = +dev.device.icn3, In = dev.device.In;
  if (dev.parametric.model !== 'MCB-60898' || !ICN3.includes(Icn) || Un > 440) return null; // EN 60898-1 en çok 440 V içindir
  const row = CLASS3[dev.device.curve]?.find(([max]) => In <= max);
  return row ? { Icn, i2t: row[1][Icn] } : null;
}
/** Kullanıcının girdiği toplam I²t verisi (A²s), yalnız kanıt olduğu aralıkta: ilk noktanın altı (orada kanıt ani açma süresidir: provenBound), son noktanın ötesi ve şebekeninkinden düşük gerilimin verisi null */
export function i2tInRange(dev, I, Un = null) {
  const lt = dev?.letThrough, fuse = dev?.parametric?.model === 'FUSE';
  if (!lt?.i2t?.length || (Un > 0 && +lt.U > 0 && +lt.U < Un * 0.999)) return null;
  return at(lt.i2t, I, false, fuse && lt.i2t.length === 1);
}
/**
 * I²t verisi olmayan koruyucuda ani açmanın kanıtlı ÜST SINIRI (A²s) {bound, boundBy: 'sınıf3' | 'süre', tb}. Akım sınırlama sayılmaz: I²t = (m + n)·Ik²·tb,
 * AG'de κ ≤ 1,8 iken m + n < 2 (IEC 60909-0). tb: ani açmanın standarttaki en uzun süresi — otomatik sigorta 0,1 s (IEC 60898-1 Tablo 7), standart
 * modelli kompakt şalter 0,2 s (IEC 60947-2 8.3.3.1.2); girilmiş ürün eğrisi 0,1 s altını gösteriyorsa 0,1 s.
 */
export function i2tBound(model, I, Un = null) {
  const own = ownCurve(model.dev);
  const tb = !own && (model.model === 'TM-60947' || model.model === 'ETU-LSIG' || isTyp(model.dev) /* IEC 60947-2'ye göre üretilir */) ? 0.2 : 0.1, up = 2 * I * I * tb;
  const cls = model.dev?.device ? class3(model.dev, Un) : null;
  return cls && I >= (model.std?.magHi ?? Infinity) && I <= cls.Icn && cls.i2t < up ? { bound: cls.i2t, boundBy: 'sınıf3', tb } : { bound: up, boundBy: 'süre', tb };
}
/** En küçük standart Icn (A), IEC 60898-1: kesme kapasitesi girilmemişken otomatik sigortada yalnız buraya kadar kanıt vardır */
export const ICN_MIN = 1500;
/**
 * I²t verisi olmayan koruyucuda I akımında KANITLANAN üst sınır (A²s): {bound, boundBy, tb} | {no: neden}. Kanıtlanamayan her hâl nedeniyle döner:
 *   'ICN'   akım kesme kapasitesinin üstünde ya da kesme kapasitesi bilinmiyor (yedek korumayla kesilen arızanın enerjisi de bilinmez)
 *   'II'    kompakt şalterin ani açma ayarı girilmemiş: 10·In kabuldür, cihaz gecikmeli (kullanım sınıfı B) de olabilir
 *   'KZ'    K / Z eğrisinin ani açma eşiği standartta yoktur, tipik üretici değeri kanıt sayılmaz: ürünün eğrisi girilmelidir
 *   'CURVE' ani açma bölgesinin altında ya da ani / gecikmeli açması kapalı: süre standarttan bilinmez
 * Otomatik sigortada ani açmanın altındaki enerji 2,55·In noktasından (IEC 60898-1 8.6.1) sınırlanır: ısıl açmanın I²t'si akımla artmaz ('zarf').
 * @param {{Un?: number|null, Icn?: number|null, iiUnset?: boolean}} o Icn: A | null (bilinmiyor); iiUnset: Ii alanı boş
 */
export function provenBound(model, I, { Un = null, Icn = null, iiUnset = false } = {}) {
  const d = model.dev, s = d.device.settings, In = d.device.In, own = ownCurve(d), fuse = isFuse(model), mcb = model.model === 'MCB-60898';
  const cls = class3(d, Un), t = model.tmax(I);
  if (!fuse && (Icn > 0 ? I > Icn * (1 + 1e-9) : I > (cls ? cls.Icn : mcb ? ICN_MIN : 0) * (1 + 1e-9))) return { no: 'ICN' };
  if (!own && model.model === 'TM-60947' && (iiUnset || assumedIi(d)?.[1] === 10)) return { no: 'II' };
  if (!own && isTyp(d)) return { no: 'KZ' };
  if (!own && model.model === 'ETU-LSIG' && s.Isd == null && s.Ii == null) return { no: 'CURVE' };
  if (t < 0.1) return i2tBound(model, I, Un);
  if (own || !model.std || !mcb) return { no: 'CURVE' };
  const c = P.mcb.conventional;
  return I >= c.I255 * In ? { bound: (c.I255 * In) ** 2 * (In > 32 ? c.t255maxGt32 : c.t255maxLe32), boundBy: 'zarf' } : { no: 'CURVE' };
}
/** t ≥ 0,1 s'de modelin süresi kanıt mı: ürün eğrisi ve girilmiş ayar evet; standart noktalar arasındaki ara değer ve 6·Ir süre kabulü hayır */
export const timeAssumed = (model) => !ownCurve(model.dev) && (model.model === 'MCB-60898' || (model.model === 'TM-60947' && !model.dev.parametric.t6));

/**
 * Sigortalı çiftin kanıtlanabilen seçicilik sınırı.
 * U, D: tripModel sonuçları (eğrisi olmayan sigortada ok = false olabilir)
 * @returns {{first: number|null, why: string, v?: object, bad: number|null, fast: number, gate: boolean, i2t: boolean, ratio: boolean, used: object[]} | {none: string, In?: number}}
 *   first: kanıtın bittiği akım (null: Ib'ye kadar kanıtlı); bad: seçici olmadığı KESİN olan ilk akım
 */
export function fusePair(U, D, { Ia: from = null, Ib, dt = 0, gates = [], Un = null } = {}) {
  const used = [], env = [];
  for (const m of [U, D]) {
    if (!isFuse(m)) { env.push(null); continue; }
    if (hasCurve(m)) { if (!m.ok) return { none: 'model' }; env.push(modelEnvelope(m)); continue; }
    const { In, fuseClass, fuseSys } = m.dev.device;
    if (fuseClass !== 'gG') return { none: 'aM', dev: m.dev.name };
    const own = (gates || []).find((g) => Math.abs(+g.In - In) < 1e-6), L = fuseLimits(In, fuseSys, own);
    if (!L) return { none: 'In', dev: m.dev.name, In };
    env.push({ ...fuseEnvelope(In, L), L, gate: true });
    used.push({ k: own ? 'own' : 'std', d: m.dev.name });
  }
  const gate = env.some((e) => e?.gate);
  [U, D].forEach((m, i) => { env[i] ||= breakerEnvelope(m); });
  const [u, d] = env, uF = isFuse(U), dF = isFuse(D);
  const Ulim = (dev) => !(Un > 0) || !(+dev.letThrough.U > 0) || +dev.letThrough.U >= Un * 0.999; // geçirilen I²t gerilimle artar: daha düşük gerilimin verisi kanıt değildir
  const cls = dF ? null : class3(D.dev, Un), lt = D.dev.letThrough, volt = Ulim(D.dev);
  const own = lt.i2t.length > 0;
  /** Alt cihazın geçirdiği en büyük I²t */
  const pass = (I) => {
    if (own) return !volt || I < (dF ? 0 : d.fast) ? null : at(lt.i2t, I, !dF, dF && lt.i2t.length === 1);
    if (cls) return I >= d.fast && I <= cls.Icn ? cls.i2t : null;
    return null;
  };
  /** Üst sigortanın en küçük erime öncesi I²t'si: ürün değeri, ürün eğrisi (I²·t), yoksa standart sınır */
  const pre = (I) => {
    const p = at(U.dev.letThrough.i2tPre, I, true, U.dev.letThrough.i2tPre.length === 1);
    if (p != null) return p;
    if (u.nLo && I <= u.nLo) return I * I * u.lo(I);
    const { In, fuseSys, fuseClass } = U.dev.device, L = u.L || (fuseClass === 'gG' ? fuseLimits(In, fuseSys) : null), k = (L?.pre || []).filter((x) => x[0] >= I * (1 - 1e-9)).map((x) => x[1]);
    return k.length ? Math.max(...k) : null;
  };
  // IEC 60269-2 madde 7.8: 16 A ve üstü NH gG'de 1:1,6 oranı madde 8.7.4'teki değerlere kadar seçicidir (Enel GSCL004 8.7, e-distribución NNL011 7.6).
  // Sınır, alt sigortanın Tablo 113'teki en çok kesme I²t'sinin deney akımıdır (= iki kademe üstünün 1. noktası); üstünde sınır değerler kanıt vermez.
  // Yalnız kullanıcı verisi yokken: girilen eğri, kapı ya da I²t oranla ezilmez
  const f = [U.dev.device, D.dev.device];
  const ratio = uF && dF && f.every((x) => x.fuseClass === 'gG' && x.In >= 16 && x.fuseSys === 'NH') && !(gate && (hasCurve(U) || hasCurve(D) || u.L.own || d.L.own)) && !lt.i2t.length && !U.dev.letThrough.i2tPre.length && f[0].In / f[1].In >= P.fuse.ratioGG - 0.05 && !!GG_GATES[f[0].In] && !!GG_GATES[f[1].In] && Object.keys(GG_GATES).filter((x) => +x > f[1].In && +x <= f[0].In).length >= 2;
  // girilen eğri gG'nin en küçük erime öncesi I²t'sinin altındaysa ürün standardı sağlamıyordur: oran güvencesi de kullanılamaz
  const low = ratio && u.nLo > 0 && u.nLo ** 2 * u.lo(u.nLo) < Math.max(0, ...(NH_PRE[f[0].In] || []).filter((x) => x[0] >= u.nLo).map((x) => x[1])) * (1 - 1e-9);
  const ratioI = ratio && !low ? NH_PRE[Object.keys(GG_GATES).filter((x) => +x > f[1].In)[1]][0][0] : 0;
  let byRatio = false; // sonuç bir yerde eğriye değil orana dayanıyor
  const crossed = (I) => !gate && !(D.tmax(I) + dt < U.tmin(I)); // ürün eğrileri örtüşüyor
  const i2tOk = (I) => { if (!uF) return null; const a = pass(I), b = pre(I); return a == null || b == null ? null : a < b; };
  const peak = (I) => at(D.dev.letThrough.ipeak, I, false, false);
  const ok = (I) => {
    const lo = u.lo(I);
    if (lo === Infinity) return true;
    if (!uF && u.inst != null && I > u.inst * (1 + 1e-9)) { const p = peak(I); return p != null && p <= SQ2 * u.inst && p < SQ2 * I; } // ani açma: sigortanın geçirdiği tepe, açma eşiğinin tepesini aşmamalı
    if (d.hi(I) + dt < lo && (!uF || lo >= (u.gate ? 0.1 : T_CURVE) * (1 - 1e-9))) return true;
    const e = i2tOk(I);
    if (e != null || I > ratioI * (1 + 1e-9) || crossed(I)) return !!e;
    return (byRatio = true);
  };
  const Ia = from ?? Math.min(u.pickLo, d.pickLo) * 0.98, n = 400, xs = [], q = Math.log(Ib / Ia) / n;
  const marks = [u, d].flatMap((e) => [e.pickLo, e.pickHi, e.fast, e.inst, e.nLo, ...(e.L ? [...e.L.g, ...e.L.pre.map((x) => x[0])] : [])]);
  for (const m of [U, D]) if (m.std || m.model === 'ETU-LSIG') marks.push(...m.breaks);
  for (const l of [lt.i2t, lt.ipeak, U.dev.letThrough.i2tPre]) marks.push(...l.map((x) => x[0]));
  if (cls) marks.push(cls.Icn);
  if (ratio) marks.push(ratioI);
  for (let i = 0; i <= n; i++) xs.push(Ia * Math.exp(q * i));
  for (const x of marks) if (x > Ia && x < Ib) xs.push(x * (1 - 1e-6), x, x * (1 + 1e-6));
  xs.sort((a, b) => a - b);
  let first = null, bad = null, prev = null, i2t = false;
  for (const x of xs) {
    if (first == null && !ok(x)) {
      let a = prev ?? x, b = x;
      for (let i = 0; i < 50 && b / a > 1 + 1e-9; i++) { const m = Math.sqrt(a * b); if (ok(m)) a = m; else b = m; }
      first = b;
    }
    if (first == null && uF && (!dF || i2tOk(x)) && u.lo(x) !== Infinity && !(d.hi(x) + dt < u.lo(x) && u.lo(x) >= T_CURVE)) i2t = true;
    // kesin seçici değil: üst cihaz en geç, alt cihazın en erken çalışmasından önce kesiyor
    if (bad == null && gate && isFinite(u.hi(x)) && d.lo(x) >= u.hi(x)) bad = x;
    prev = x;
  }
  if (i2t) used.push(own ? { k: 'let', d: D.dev.name, U: +lt.U || null } : { k: 'cls', d: D.dev.name, ...cls });
  const out = { first, bad, fast: d.fast, pickHi: d.pickHi, gate, i2t, ratio: ratio && first == null, byRatio: byRatio && first == null, used, why: '' };
  if (first == null) return out;
  // kanıt daha önce bitse de kullanıcının I²t değerleri Ik'de seçiciliği çürütüyorsa sonuç "kontrol edilemedi" değildir
  if (!gate && own && volt && (U.dev.letThrough.i2tPre.length > 0 || !!u.nLo) && i2tOk(Ib) === false) return { ...out, why: 'i2t', v: { a: pass(Ib), b: pre(Ib) }, hard: true };
  const I = first * (1 + 2e-6), a = pass(I), b = uF ? pre(I) : null;
  if (!uF && u.inst != null && first >= u.inst * (1 - 1e-6)) return { ...out, why: lt.ipeak.length ? 'peak' : 'nopeak', v: { I: SQ2 * u.inst } };
  if (uF && !dF && first >= d.fast * (1 - 1e-6)) {
    if (own && !volt) return { ...out, why: 'volt', v: { U: +lt.U } };
    if (a != null && b != null) return { ...out, why: 'i2t', v: { a, b }, hard: own && (U.dev.letThrough.i2tPre.length > 0 || !!u.nLo) };
    if (a == null) return { ...out, why: own ? 'letEnd' : cls ? 'icn' : 'nolet' };
    return { ...out, why: 'nopre' };
  }
  if (uF && dF && (!gate || first >= d.fast)) return { ...out, why: a != null && b != null ? 'i2t' : 'ff', v: { a, b }, hard: a != null && b != null && (U.dev.letThrough.i2tPre.length > 0 || !!u.nLo) };
  return { ...out, why: [u, d].some((e) => e.th) ? 'th' : 'zone' };
}
