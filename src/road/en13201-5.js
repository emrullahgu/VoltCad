// EN 13201-5 enerji göstergeleri (D_P, D_E), gece dimleme profili, TEDAŞ W/km denetimi ve tesis kodu.
// Saf mantık, DOM yok; node --test ile sınanır (tests/road-energy.test.js). Ayrıntı: docs/features/road-energy.md.
// Arayüz road-ext biriminde (src/ext/road.js, 4D) gelir; optimizasyon (road-optimize) ve rapor (road-report) bu modülü kullanır.
//
// Bağıntılar (EN 13201-5:2015; madde numaraları DOĞRULANMALI — bkz. CLAUSE):
//   Güç yoğunluğu göstergesi      D_P = P / Σ (Ē_i · A_i)                     [W/(lx·m²)]
//     P: hesap bölümündeki armatürlerin toplam sistem gücü (sürücü dahil) [W]; Ē_i: i. alt alanın bakımlı ortalama yatay
//     aydınlık düzeyi [lx]; A_i: o alt alanın alanı [m²]. Yol bölümü iki ardışık armatür arası (uzunluk S) alınır.
//   Yıllık enerji tüketimi göstergesi D_E = Σ_j (P_j · t_j) / A              [Wh/(m²·yıl)]
//     P_j: j. çalışma diliminde çekilen güç [W]; t_j: dilimin yıllık süresi [h]; A: aydınlatılan alan [m²].
//     Çalışmayan saatlerdeki bekleme gücü isteğe bağlı ayrı dilim olarak eklenir (varsayılan 0; doğrulanmalı).
//   Dimlemede güç oranı p(k) = p0 + (1 − p0)·k (k > 0), p(0) = 0 — src/light/energy.js dimPower ile aynı doğrusal model.
//     Sürücünün gerçek dimleme eğrisi ürün belgesinden alınmalıdır; p0 varsayılanı 0'dır.
// Düzen çarpanı (S boyunca armatür sayısı): S aynı sıradaki iki armatür arasıdır (road-model tanımı). Tek taraflı 1,
//   karşılıklı 2, kaydırılmış 2 (her sıra S'de bir, yarım faz), refüjde çift konsol 2, refüjde çift + karşılıklı 4,
//   serbest düzende sıra sayısı.
// Yıllık çalışma saatleri: alacakaranlık anahtarı güneş yükseltisi h0'da (varsayılan −0,833°, gün batımı/doğumu tanımı;
//   fotosel eşiği DOĞRULANMALI) açar/kapatır. Gün batımı ve doğumu saat açısından hesaplanır:
//     cos ω0 = (sin h0 − sin φ · sin δ) / (cos φ · cos δ);  öğle = 12 − EoT/60 + (15·tz − λ)/15  [yerel standart saat]
//   δ ve EoT src/pv/sun.js'ten gelir. Yaz saati uygulaması yoktur (tz sabit; Türkiye UTC+3).
// TEDAŞ (Usul ve Esaslar 2022 md. 13–15; madde eşlemesi DOĞRULANMALI): km başına kurulu güç W/km = n · P · 1000 / S.
//   Üst sınır src/rules/tedas-yol-2022.json "enerji.w_km_ust_sinir" alanındadır; programla boş (null) gelir, kullanıcı
//   kendi nüshasından girer (§6 K-Y2).
// Tesis kodu: her direk grubu için "<armatür kodu>-<direk yüksekliği m>-<konsol kol sayısı>", gruplar " / " ile ayrılır
//   (ör. "S3-12-1 / S2-10-0"). Alanların anlamı ve sırası TEDAŞ nüshasından DOĞRULANMALI; biçim `template` ile değişir.
// Standart ve şartname metni kopyalanmamıştır; bağıntılar ilk ilkelerden kurulmuştur.

import { t, N_, fmtNum } from '../i18n.js';
import { dimPower } from '../light/energy.js';
import { declinationOn, equationOfTime } from '../pv/sun.js';
import { layoutRoad } from './model.js';
import { DEFAULT_TEDAS_PROFILE } from './classes.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;

/** Sonuç biçim kimliği */
export const ENERGY_SCHEMA = 'vcroad-energy/1';

/** Kaynak maddeler (arayüz/rapor için işaretli; çağıran tarafta t()/tOut() ile çevrilir) */
export const CLAUSE = Object.freeze({
  dp: N_('EN 13201-5:2015 güç yoğunluğu göstergesi D_P (madde no. doğrulanmalı)'),
  de: N_('EN 13201-5:2015 yıllık enerji tüketimi göstergesi D_E (madde no. doğrulanmalı)'),
  tedas: N_('TEDAŞ Usul ve Esaslar 2022 md. 13–15 (madde eşlemesi doğrulanmalı)'),
  code: N_('TEDAŞ tesis kodu biçimi (alan sırası doğrulanmalı)'),
  hours: N_('Yıllık çalışma saati: alacakaranlık anahtarı güneş yükseltisinde (eşik doğrulanmalı)'),
});

/** Varsayılan alacakaranlık eşiği: güneş yükseltisi [°] (gün batımı/doğumu tanımı; fotosel eşiği doğrulanmalı) */
export const DEFAULT_SWITCH_ELEVATION = -0.833;
/** Varsayılan dimleme dilimi sınırları (yerel saat): akşam → 22:00 → 00:00 → 05:00 → sabah (proje varsayımı) */
export const DEFAULT_BREAKS = Object.freeze([22, 24, 5]);
/** Bir yılın saati */
export const YEAR_HOURS = 8760;

/** Girdi sınırları (güvenilmeyen girdi) */
export const LIMITS = Object.freeze({ slices: 24, groups: 50, P: 1e5, S: 1000, tip: 16, latitude: 89.9 });

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const tErr = (msg, params = {}) => Object.assign(new Error(t(msg, params)), { msgId: msg, params });

// ------------------------------------------------------------------ düzen çarpanı, D_P, W/km

/**
 * Aynı sıradaki iki armatür arası (S) boyunca düşen armatür sayısı.
 * @param {string|{type:string, rows?:any[]}} arrangement  road-model düzeni ya da tür adı
 */
export function arrangementFactor(arrangement) {
  const type = typeof arrangement === 'string' ? arrangement : arrangement?.type;
  switch (type) {
    case 'single': return 1;
    case 'opposite': return 2;
    case 'staggered': return 2;
    case 'median-twin': return 2;
    case 'median-twin-opposite': return 4;
    case 'custom': {
      const n = Array.isArray(arrangement?.rows) ? arrangement.rows.length : 0;
      if (!n) throw tErr(N_('Serbest düzende sıra yok'));
      return n;
    }
    default: throw tErr(N_('Bilinmeyen armatür düzeni: {v}'), { v: String(type ?? '') });
  }
}

/**
 * Güç yoğunluğu göstergesi D_P = P / Σ(Ē_i·A_i) [W/(lx·m²)].
 * @param {number} P  toplam sistem gücü [W]
 * @param {{E:number, A:number}[]} areas  alt alanlar (bakımlı ortalama aydınlık düzeyi [lx], alan [m²])
 */
export function powerDensity(P, areas) {
  if (!fin(P) || P < 0) throw tErr(N_('Güç negatif olmayan bir sayı olmalı'));
  if (!Array.isArray(areas) || !areas.length) throw tErr(N_('En az bir alt alan gerekli'));
  let sum = 0;
  for (const a of areas) {
    if (!fin(a?.E) || a.E < 0) throw tErr(N_('Ortalama aydınlık düzeyi negatif olmayan bir sayı olmalı'));
    if (!fin(a?.A) || a.A <= 0) throw tErr(N_('Alan pozitif olmalı'));
    sum += a.E * a.A;
  }
  if (!(sum > 0)) throw tErr(N_('Σ(Ē·A) sıfır; D_P tanımsız'));
  return P / sum;
}

/** Km başına kurulu güç [W/km] = n · P · 1000 / S (n: S başına armatür sayısı, P: armatür sistem gücü) */
export function wattsPerKm({ P, S, n = 1 }) {
  checkPS(P, S);
  if (!fin(n) || n <= 0) throw tErr(N_('Armatür sayısı pozitif olmalı'));
  return (n * P * 1000) / S;
}

/** Km başına armatür sayısı = n · 1000 / S */
export function luminairesPerKm({ S, n = 1 }) {
  if (!fin(S) || S <= 0 || S > LIMITS.S) throw tErr(N_('Direk aralığı 0 ile {max} m arasında olmalı'), { max: LIMITS.S });
  return (n * 1000) / S;
}

function checkPS(P, S) {
  if (!fin(P) || P <= 0 || P > LIMITS.P) throw tErr(N_('Armatür gücü 0 ile {max} W arasında olmalı'), { max: LIMITS.P });
  if (!fin(S) || S <= 0 || S > LIMITS.S) throw tErr(N_('Direk aralığı 0 ile {max} m arasında olmalı'), { max: LIMITS.S });
}

// ------------------------------------------------------------------ yıllık çalışma saatleri ve dimleme dilimleri

/** Gün batımı/doğumu saat açısı [°] (güneş yükseltisi h0'da); kutup günü 0, kutup gecesi 180 */
export function switchHourAngle(lat, decl, h0 = DEFAULT_SWITCH_ELEVATION) {
  const la = lat * D2R, dr = decl * D2R;
  const x = (Math.sin(h0 * D2R) - Math.sin(la) * Math.sin(dr)) / (Math.cos(la) * Math.cos(dr));
  if (x <= -1) return 180;
  if (x >= 1) return 0;
  return Math.acos(x) * R2D;
}

/**
 * Bir günün güneş olayları (yerel standart saat, saat cinsinden 0…24).
 * @returns {{noon:number, sunset:number, sunrise:number, dayLength:number}}
 */
export function sunEvents({ year, month, day }, { lat, lon = 0, tz = 0, h0 = DEFAULT_SWITCH_ELEVATION } = {}) {
  const parts = { year, month, day };
  const decl = declinationOn(parts);
  const eot = equationOfTime({ ...parts, hour: 12, tz: 0 });
  const noon = 12 - eot / 60 + (15 * tz - lon) / 15;
  const w = switchHourAngle(lat, decl, h0) / 15;
  return { noon, sunrise: noon - w, sunset: noon + w, dayLength: 2 * w };
}

/** Saat sınırını gece eksenine taşır: öğleden önceki saatler ertesi güne (+24) */
const nightAxis = (b) => (b < 12 ? b + 24 : b);

function checkBreaks(breaks) {
  if (!Array.isArray(breaks)) throw tErr(N_('Dilim sınırları bir dizi olmalı'));
  if (breaks.length + 1 > LIMITS.slices) throw tErr(N_('En fazla {max} dilim olabilir'), { max: LIMITS.slices });
  const ax = breaks.map((b) => {
    if (!fin(b) || b < 0 || b > 24) throw tErr(N_('Dilim sınırı 0 ile 24 saat arasında olmalı'));
    return nightAxis(b);
  });
  for (let i = 1; i < ax.length; i++) if (!(ax[i] > ax[i - 1])) throw tErr(N_('Dilim sınırları akşamdan sabaha artan sırada olmalı'));
  return ax;
}

/**
 * Yıllık gece saatlerini saat sınırlarıyla dilimlere böler. Dilimler: [akşam → b1], [b1 → b2], … [bn → sabah].
 * Her günün gecesi o günün batımından ertesi günün doğumuna kadardır; sınır gecenin dışındaysa dilim kısalır ya da boşalır.
 * @param {{lat:number, lon?:number, tz?:number, year?:number, h0?:number, breaks?:number[]}} o
 * @returns {{hours:number[], total:number, days:number, h0:number, breaks:number[]}}
 */
export function annualNightSlices({ lat, lon = 0, tz = 0, year = 2026, h0 = DEFAULT_SWITCH_ELEVATION, breaks = DEFAULT_BREAKS } = {}) {
  if (!fin(lat) || Math.abs(lat) > LIMITS.latitude) throw tErr(N_('Enlem −{max}° ile {max}° arasında olmalı'), { max: LIMITS.latitude });
  if (!fin(lon) || Math.abs(lon) > 180) throw tErr(N_('Boylam −180° ile 180° arasında olmalı'));
  if (!fin(tz) || Math.abs(tz) > 14) throw tErr(N_('Saat dilimi −14 ile 14 saat arasında olmalı'));
  if (!fin(h0) || h0 < -18 || h0 > 10) throw tErr(N_('Açma eşiği güneş yükseltisi −18° ile 10° arasında olmalı'));
  if (!Number.isInteger(year) || year < 1900 || year > 2200) throw tErr(N_('Yıl 1900 ile 2200 arasında olmalı'));
  const ax = checkBreaks(breaks);
  const hours = new Array(ax.length + 1).fill(0);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = leap ? 366 : 365;
  const ev = (d) => {
    const dt = new Date(Date.UTC(year, 0, 1 + d));
    return sunEvents({ year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() }, { lat, lon, tz, h0 });
  };
  // 1 Ocak sabahı önceki yılın 31 Aralık gecesinin sonudur; yıl başından doğuma kadar olan kısım da sayılır
  let next = ev(0);
  // yılın ilk sabahı (00:00 → doğum): önceki gecenin parçası, gece ekseninde [24, 24 + doğum]
  addSpan(hours, ax, 24, 24 + Math.max(0, Math.min(24, next.sunrise)));
  for (let d = 0; d < days; d++) {
    const cur = next;
    next = d + 1 < days ? ev(d + 1) : null;
    const start = cur.dayLength >= 24 ? null : Math.max(0, Math.min(24, cur.sunset));
    if (start == null) continue; // kutup günü: gece yok
    // son gün: gece yıl sonunda (24:00) kesilir
    const end = next ? 24 + Math.max(0, Math.min(24, next.sunrise)) : 24;
    addSpan(hours, ax, start, end);
  }
  const total = hours.reduce((a, b) => a + b, 0);
  return { hours, total, days, h0, breaks: breaks.slice() };
}

function addSpan(hours, ax, a, b) {
  if (!(b > a)) return;
  const edges = [-Infinity, ...ax, Infinity];
  for (let i = 0; i < hours.length; i++) {
    const lo = Math.max(a, edges[i]), hi = Math.min(b, edges[i + 1]);
    if (hi > lo) hours[i] += hi - lo;
  }
}

/**
 * Dilim dizisini doğrular ve normalleştirir.
 * Dilim: {h: yıllık saat, level: akı oranı 0…1, name?} ya da {share: toplam saatin kesri, level}.
 * @param {object[]} slices  @param {number} [totalHours]  share kullanılıyorsa gerekli
 * @returns {{h:number, level:number, name:string}[]}
 */
export function normalizeSlices(slices, totalHours = null) {
  if (!Array.isArray(slices) || !slices.length) throw tErr(N_('En az bir çalışma dilimi gerekli'));
  if (slices.length > LIMITS.slices) throw tErr(N_('En fazla {max} dilim olabilir'), { max: LIMITS.slices });
  const out = slices.map((s, i) => {
    const level = s?.level ?? 1;
    if (!fin(level) || level < 0 || level > 1) throw tErr(N_('Dimleme düzeyi 0 ile 1 arasında olmalı (dilim {i})'), { i: i + 1 });
    let h;
    if (s?.h != null) h = s.h;
    else if (s?.share != null) {
      if (!fin(totalHours) || totalHours < 0) throw tErr(N_('Kesirli dilimler için toplam çalışma saati gerekli'));
      if (!fin(s.share) || s.share < 0 || s.share > 1) throw tErr(N_('Dilim kesri 0 ile 1 arasında olmalı (dilim {i})'), { i: i + 1 });
      h = s.share * totalHours;
    } else throw tErr(N_('Dilim süresi eksik (dilim {i})'), { i: i + 1 });
    if (!fin(h) || h < 0 || h > YEAR_HOURS) throw tErr(N_('Dilim süresi 0 ile {max} saat arasında olmalı (dilim {i})'), { i: i + 1, max: YEAR_HOURS });
    return { h, level, name: String(s?.name ?? '').slice(0, 40) };
  });
  const sum = out.reduce((a, s) => a + s.h, 0);
  if (sum > YEAR_HOURS + 1e-6) throw tErr(N_('Dilim süreleri toplamı {h} saat, bir yılı ({max} saat) aşıyor'), { h: fmtNum(sum, 0), max: YEAR_HOURS });
  return out;
}

/**
 * Dört dilimli gece profili: akşam tam güç, 22–24 tam güç, 00–05 dimli, sabah tam güç (varsayılan sınırlar DEFAULT_BREAKS).
 * Dilim saatleri annualNightSlices ile hesaplanır. `levels` ile her dilimin düzeyi ayrı verilebilir.
 * @param {{lat:number, lon?:number, tz?:number, year?:number, h0?:number, breaks?:number[], dim?:number, levels?:number[]}} o
 */
export function nightProfile({ dim = 0.5, levels = null, ...o } = {}) {
  const sl = annualNightSlices(o);
  const lv = levels ?? sl.hours.map((_, i) => (sl.hours.length === 4 ? [1, 1, dim, 1][i] : 1));
  if (!Array.isArray(lv) || lv.length !== sl.hours.length) throw tErr(N_('Dimleme düzeyi sayısı dilim sayısına ({n}) eşit olmalı'), { n: sl.hours.length });
  const names = sliceNames(sl.breaks);
  return normalizeSlices(sl.hours.map((h, i) => ({ h, level: lv[i], name: names[i] })));
}

const hh = (b) => `${String(Math.floor(b % 24)).padStart(2, '0')}:${String(Math.round((b % 1) * 60)).padStart(2, '0')}`;
/** Dilim adları ("akşam–22:00", "22:00–00:00", …); metin çağıran tarafta değil burada t() ile çevrilir */
export function sliceNames(breaks) {
  const pts = [t('akşam'), ...breaks.map(hh), t('sabah')];
  return pts.slice(0, -1).map((p, i) => `${p}–${pts[i + 1]}`);
}

/**
 * Dilimli yıllık enerji: E = Σ_j P · p(k_j) · t_j  (+ bekleme gücü × çalışılmayan saat).
 * @param {number} P  tam güçte sistem gücü [W]
 * @param {object[]} slices  normalizeSlices girdisi
 * @param {{p0?:number, standby?:number, totalHours?:number}} [o]  standby: çalışılmayan saatlerdeki güç [W]
 * @returns {{E:number (Wh/yıl), hours:number, perSlice:{name:string, h:number, level:number, p:number, E:number}[], standbyE:number,
 *   equivalentFullHours:number}}
 */
export function profileEnergy(P, slices, { p0 = 0, standby = 0, totalHours = null } = {}) {
  if (!fin(P) || P < 0) throw tErr(N_('Güç negatif olmayan bir sayı olmalı'));
  if (!fin(p0) || p0 < 0 || p0 >= 1) throw tErr(N_('Dimleme taban güç oranı p0 0 ile 1 arasında olmalı'));
  if (!fin(standby) || standby < 0) throw tErr(N_('Bekleme gücü negatif olmayan bir sayı olmalı'));
  const sl = normalizeSlices(slices, totalHours);
  let E = 0, hours = 0;
  const perSlice = sl.map((s) => {
    const p = dimPower(s.level, p0);
    const e = P * p * s.h;
    E += e; hours += s.h;
    return { name: s.name, h: s.h, level: s.level, p, E: e };
  });
  const standbyE = standby * Math.max(0, YEAR_HOURS - hours);
  return { E: E + standbyE, hours, perSlice, standbyE, equivalentFullHours: P > 0 ? E / P : 0 };
}

/** Yıllık enerji tüketimi göstergesi D_E = E / A [Wh/(m²·yıl)] */
export function energyDensity(E, A) {
  if (!fin(E) || E < 0) throw tErr(N_('Enerji negatif olmayan bir sayı olmalı'));
  if (!fin(A) || A <= 0) throw tErr(N_('Alan pozitif olmalı'));
  return E / A;
}

// ------------------------------------------------------------------ TEDAŞ W/km ve tesis kodu

/**
 * TEDAŞ km başına güç denetimi.
 * @param {number} wkm  @param {object} [profile]  classes.js normalizeTedasProfile çıktısı
 * @returns {{value:number, limit:number|null, ok:boolean|null, verified:boolean, warnings:string[]}}
 *   ok null: sınır girilmemiş
 */
export function tedasPowerCheck(wkm, profile = DEFAULT_TEDAS_PROFILE) {
  if (!fin(wkm) || wkm < 0) throw tErr(N_('W/km negatif olmayan bir sayı olmalı'));
  const warnings = [];
  const lim = profile?.energy?.w_km_ust_sinir;
  const limit = fin(lim) && lim > 0 ? lim : null;
  if (limit == null) warnings.push(t('TEDAŞ W/km üst sınırı girilmemiş (tedas-yol-2022.json "enerji.w_km_ust_sinir"); denetim yapılmadı'));
  if (!profile?.verified) warnings.push(t('TEDAŞ profili doğrulanmamış (src/rules/tedas-yol-2022.json “dogrulandi”: false)'));
  return { value: wkm, limit, ok: limit == null ? null : wkm <= limit + 1e-9, verified: profile?.verified === true, warnings };
}

const TIP_RE = /^[A-Za-z0-9ÇĞİÖŞÜçğıöşü._]{1,16}$/;
/** Sayıyı kod içinde yazar: tam sayı ondalıksız, değilse en çok bir ondalık, ondalık ayırıcı nokta */
const codeNum = (v) => { const r = Math.round(v * 10) / 10; return Number.isInteger(r) ? String(r) : r.toFixed(1); };

/**
 * Tek direk grubunun kodu. template yer tutucuları: {tip}, {H}, {kol}.
 * @param {{tip:string, H:number, kol:number}} g  @param {string} [template]
 */
export function groupCode(g, template = '{tip}-{H}-{kol}') {
  const tip = String(g?.tip ?? '').trim();
  if (!TIP_RE.test(tip)) throw tErr(N_('Armatür kodu 1–16 harf/rakam olmalı: {v}'), { v: tip });
  if (!fin(g?.H) || g.H <= 0 || g.H > 100) throw tErr(N_('Direk yüksekliği 0 ile 100 m arasında olmalı'));
  if (!Number.isInteger(g?.kol) || g.kol < 0 || g.kol > 8) throw tErr(N_('Konsol kol sayısı 0 ile 8 arasında tam sayı olmalı'));
  if (typeof template !== 'string' || template.length > 64) throw tErr(N_('Kod şablonu geçersiz'));
  return template.replace(/\{tip\}/g, tip).replace(/\{H\}/g, codeNum(g.H)).replace(/\{kol\}/g, String(g.kol));
}

/**
 * Tesis kodu: gruplar " / " ile birleşir; aynı kodlu gruplar bir kez yazılır (sıra korunur).
 * @param {{tip:string, H:number, kol:number}[]} groups  @param {{template?:string, sep?:string}} [o]
 */
export function installationCode(groups, { template, sep = ' / ' } = {}) {
  if (!Array.isArray(groups) || !groups.length) throw tErr(N_('Tesis kodu için en az bir direk grubu gerekli'));
  if (groups.length > LIMITS.groups) throw tErr(N_('En fazla {max} direk grubu olabilir'), { max: LIMITS.groups });
  const seen = new Set(), parts = [];
  for (const g of groups) {
    const c = groupCode(g, template);
    if (!seen.has(c)) { seen.add(c); parts.push(c); }
  }
  return parts.join(sep);
}

/**
 * Yol modelinden direk grupları. Refüjde çift konsolda iki sıra aynı direği paylaşır (kol 2). Yan sıralarda kol
 * varsayılanı `kol` seçeneğidir (1: tek kollu konsol; 0: direk tepesi). Serbest düzende her sıra ayrı direktir.
 * @param {object} road  road-model modeli ya da layoutRoad çıktısı
 * @param {{tip:string|Record<string,string>, kol?:number}} o  tip: tek kod ya da sıra kimliği → kod
 */
export function roadPoleGroups(road, { tip, kol = 1 } = {}) {
  const L = road?.luminaires ? road : layoutRoad(road);
  const tipOf = (id) => (typeof tip === 'string' ? tip : tip?.[id] ?? tip?.['*']);
  const groups = [];
  const median = L.rows.filter((r) => r.ref === 'median');
  if (median.length) groups.push({ tip: tipOf(median[0].id) ?? tipOf('median'), H: median[0].H, kol: median.length });
  for (const r of L.rows) if (r.ref !== 'median') groups.push({ tip: tipOf(r.id), H: r.H, kol });
  return groups;
}

// ------------------------------------------------------------------ yol değerlendirmesi

/** evaluateRoadIllum alanlarından ya da tek Ē'den alt alanlar (A_i = genişlik · S) */
function litAreas(L, { illum, Eavg }) {
  const S = L.road.geometry.spacing;
  if (illum?.fields?.length) {
    return illum.fields.map((f) => {
      const E = f.values?.E_ort ?? f.values?.Ehs_ort;
      if (!fin(E)) throw tErr(N_('Aydınlık düzeyi sonucunda ortalama değer yok (alan {i})'), { i: f.strip });
      return { E, A: f.width * S, strip: f.strip, kind: f.kind };
    });
  }
  if (!fin(Eavg) || Eavg < 0) throw tErr(N_('Ortalama aydınlık düzeyi (Ē) ya da aydınlık düzeyi sonucu gerekli'));
  return L.cs.carriageways.map((k) => ({ E: Eavg, A: L.cs.strips[k].width * S, strip: k, kind: 'carriageway' }));
}

/**
 * Yol bölümü (uzunluk S) için EN 13201-5 göstergeleri, TEDAŞ W/km ve tesis kodu.
 * @param {object} road  road-model modeli ya da layoutRoad çıktısı
 * @param {{P:number, Eavg?:number, illum?:object, slices?:object[], profile?:object, totalHours?:number, p0?:number,
 *   standby?:number, tedas?:object, tip?:string|object, kol?:number, template?:string}} o
 *   P: armatür başına sistem gücü [W]; Eavg ya da illum (evaluateRoadIllum sonucu); slices: dimleme dilimleri
 *   (verilmezse `profile` = nightProfile girdisi; o da yoksa D_E hesaplanmaz); tip verilirse tesis kodu üretilir.
 */
export function roadEnergy(road, o = {}) {
  const L = road?.luminaires ? road : layoutRoad(road);
  const { P } = o;
  const S = L.road.geometry.spacing;
  checkPS(P, S);
  const warnings = [];
  const n = arrangementFactor(L.road.arrangement);
  const areas = litAreas(L, o);
  const A = areas.reduce((a, x) => a + x.A, 0);
  const Psec = n * P;
  const DP = powerDensity(Psec, areas);
  const wkm = wattsPerKm({ P, S, n });
  const perKm = luminairesPerKm({ S, n });
  if (o.illum?.mfDefaulted) warnings.push(t('Ē bakımlı değer değil (MF = 1); D_P bakımlı aydınlık düzeyiyle hesaplanmalı'));
  if (!o.illum) warnings.push(t('Ē elle girildi; bakımlı ortalama aydınlık düzeyi olduğu varsayıldı'));

  let annual = null;
  const slices = o.slices ?? (o.profile ? nightProfile(o.profile) : null);
  if (slices) {
    const pe = profileEnergy(Psec, slices, { p0: o.p0 ?? 0, standby: (o.standby ?? 0) * n, totalHours: o.totalHours ?? null });
    // bölüm uzunluğu S [m]: km başına Wh = E·1000/S, kWh/km = E/S
    annual = { ...pe, DE: energyDensity(pe.E, A), kWhPerKm: pe.E / S };
  } else warnings.push(t('Çalışma profili verilmedi; D_E hesaplanmadı'));

  const tedas = tedasPowerCheck(wkm, o.tedas ?? DEFAULT_TEDAS_PROFILE);
  let code = null;
  if (o.tip != null) code = installationCode(roadPoleGroups(L, { tip: o.tip, kol: o.kol ?? 1 }), { template: o.template });
  const seen = new Set();
  const all = [...warnings, ...tedas.warnings].filter((w) => (seen.has(w) ? false : seen.add(w)));
  return {
    schema: ENERGY_SCHEMA,
    edition: L.road.edition,
    arrangement: L.road.arrangement.type,
    n, S, P, Psec, areas, A,
    DP, wPerKm: wkm, luminairesPerKm: perKm,
    annual,
    tedas,
    code,
    clauses: { ...CLAUSE },
    warnings: all,
  };
}
