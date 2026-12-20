// Gün ışığı — EPW aydınlık alanları ve saatlik gün ışığı serisi (Dalga 4, dl-climate). Saf, DOM'suz.
// Belge: docs/features/daylight-climate.md
//
// §6 K-G6 gereği ayrı okuyucudur: src/pv/weather.js DEĞİŞTİRİLMEZ, yalnız parseEpw çağrılır (aynı satır süzgeci, aynı
// zaman kuralı). EPW veri sözlüğü (EnergyPlus Auxiliary Programs, "EnergyPlus Weather File (EPW) Data Dictionary"):
//   alan 8  (dizin 7)  çiy noktası sıcaklığı [°C], eksik 99,9
//   alan 17 (dizin 16) küresel yatay aydınlık düzeyi [lx], eksik ≥ 999900
//   alan 18 (dizin 17) dolaysız normal aydınlık düzeyi [lx], eksik ≥ 999900
//   alan 19 (dizin 18) yaygın yatay aydınlık düzeyi [lx], eksik ≥ 999900
//   alan 20 (dizin 19) zenit parıltısı [cd/m²], eksik ≥ 9999
// Değerler, ışınım gibi, saat etiketinden ÖNCEKİ saatin ortalamasıdır. Zaman kuralı weather.js ile aynıdır: etiket h
// (h−1, h] aralığının sonu, yerel STANDART saat; güneş konumu aralık ortasında (etiket − 30 dk) hesaplanır. Yaz saati
// (DST) uygulanmaz: EPW standart saattedir, seri UTC'ye sabit saat dilimiyle çevrilir.
//
// Saatlik seri: dosyada aydınlık alanları varsa dosya, yoksa Perez 1990 modeli (efficacy.js) kullanılır ('auto').
// Ev,d,med: EN 17037:2018+A1:2021 Ek A'daki dış yaygın yatay aydınlık düzeyinin medyanı; D_T = E_T / Ev,d,med.
// Medyanın alındığı "gün ışığı saatleri" tanımı (yılın yarısı = 4380 saat) Ek A metninden DOĞRULANMALIDIR; seçenekler
// medianDiffuseIlluminance belgesindedir.

import { parseEpw } from '../pv/weather.js';
import { solarPositions } from '../pv/transpose.js';
import { dayOfYearUtc } from '../pv/decomp.js';
import { perezIlluminance, dewPoint } from './efficacy.js';
import { skyModel, normalizeSky, skyError } from './sky.js';
import { t, N_ } from '../i18n.js';

/** EPW aydınlık alanlarının dizinleri ve eksik değer eşikleri (veri sözlüğü) */
export const EPW_ILLUM_FIELDS = Object.freeze({
  tDew: Object.freeze({ index: 7, missing: 99.9 }),
  ghIllum: Object.freeze({ index: 16, missing: 999900 }),
  dnIllum: Object.freeze({ index: 17, missing: 999900 }),
  dhIllum: Object.freeze({ index: 18, missing: 999900 }),
  zenLum: Object.freeze({ index: 19, missing: 9999 }),
});

/** Seri kaynak kodları (series.source[i]) */
export const SOURCE = Object.freeze({ NIGHT: 0, FILE: 1, MODEL: 2, MISSING: 3 });

const fnum = (s) => {
  if (s == null) return NaN;
  const x = String(s).trim();
  if (x === '') return NaN;
  const v = Number(x);
  return Number.isFinite(v) ? v : NaN;
};

/**
 * EPW okuyucu (aydınlık alanlarıyla). parseEpw'nin bütün çıktısına şu diziler eklenir:
 *   tDew [°C], ghIllum, dnIllum, dhIllum [lx], zenLum [cd/m²] (eksik = NaN); label: {month, day, hour, minute}
 *   (dosyadaki etiket); illum: {present:boolean, counts:{gh,dn,dh,zl}, zeroFilled:boolean}
 * zeroFilled: dosyada alanlar sayı olarak var ama gündüz saatlerinin tamamında 0 (bazı dönüştürücüler böyle yazar) —
 * bu durumda present false olur ve alanlar eksik sayılır.
 * @param {string} text @param {object} [opts] parseEpw seçenekleri (coerceYear)
 */
export function parseEpwIllum(text, opts = {}) {
  const w = parseEpw(text, opts);
  const lines = String(text ?? '').replace(/^﻿/, '').split(/\r\n|\r|\n/);
  let start = lines.findIndex((l) => /^DATA PERIODS/i.test(l));
  start = start >= 0 ? start + 1 : 8;
  const n = w.n;
  const A = () => new Float64Array(n).fill(NaN);
  const out = { tDew: A(), ghIllum: A(), dnIllum: A(), dhIllum: A(), zenLum: A() };
  const label = { month: new Uint8Array(n), day: new Uint8Array(n), hour: new Uint8Array(n), minute: new Uint8Array(n) };
  let r = 0;
  // parseEpw ile AYNI satır süzgeci: ≥ 22 alan ve 4 haneli yıl
  for (let i = start; i < lines.length && r < n; i++) {
    const l = lines[i]; if (!l.trim()) continue;
    const c = l.split(',');
    if (c.length < 22 || !/^\s*\d{4}\s*$/.test(c[0])) continue;
    label.month[r] = +c[1]; label.day[r] = +c[2]; label.hour[r] = +c[3]; label.minute[r] = +c[4] || 0;
    for (const [k, f] of Object.entries(EPW_ILLUM_FIELDS)) {
      const v = fnum(c[f.index]);
      out[k][r] = Number.isFinite(v) && v < f.missing && (k === 'tDew' || v >= 0) ? v : NaN;
    }
    r++;
  }
  if (r !== n) throw skyError('epw/rows', N_('EPW: aydınlık alanları için satır sayısı uyuşmuyor ({r} / {n})'), { r, n });
  const counts = {};
  for (const [k, short] of [['ghIllum', 'gh'], ['dnIllum', 'dn'], ['dhIllum', 'dh'], ['zenLum', 'zl']]) {
    let m = 0; for (let i = 0; i < n; i++) if (Number.isFinite(out[k][i])) m++;
    counts[short] = m;
  }
  // gündüz (ghi > 0) saatlerinde aydınlık toplamı 0 ise alanlar boş doldurulmuştur
  let dayHours = 0, illumSum = 0;
  for (let i = 0; i < n; i++) {
    if (w.ghi[i] > 0) { dayHours++; if (Number.isFinite(out.ghIllum[i])) illumSum += out.ghIllum[i]; if (Number.isFinite(out.dhIllum[i])) illumSum += out.dhIllum[i]; }
  }
  const zeroFilled = dayHours > 0 && (counts.gh > 0 || counts.dh > 0) && illumSum === 0;
  if (zeroFilled) {
    for (const k of ['ghIllum', 'dnIllum', 'dhIllum', 'zenLum']) out[k].fill(NaN);
    w.warnings.push(t('EPW aydınlık alanları gündüz saatlerinde hep 0 — eksik sayıldı, Perez modeli kullanılacak'));
  }
  const present = !zeroFilled && counts.dh > 0;
  if (!present && !zeroFilled) w.warnings.push(t('EPW dosyasında yaygın aydınlık alanı yok — Perez modeli kullanılacak'));
  return Object.assign(w, out, { label, illum: { present, counts, zeroFilled } });
}

/**
 * Saatlik gün ışığı serisi.
 * @param {object} w parseEpwIllum (ya da parseWeather) çıktısı
 * @param {{source?:'auto'|'file'|'model', sun?:object, table?:object}} [opts]
 *   source 'auto' (varsayılan): o saat için dosyada yaygın aydınlık varsa dosya, yoksa model; 'file': yalnız dosya
 *   (eksikler MISSING, değer NaN); 'model': hep Perez modeli. sun: solarPositions(w) önbelleği. table: kullanıcının
 *   Perez katsayı tablosu.
 * @returns {{n:number, t:Float64Array, stepMin:number, tz:number, sunAlt:Float64Array, sunAz:Float64Array,
 *   Evg:Float64Array, Evd:Float64Array, Evb:Float64Array, Evbh:Float64Array, Lvz:Float64Array, source:Uint8Array,
 *   counts:{night:number, file:number, model:number, missing:number}}}
 *   Gece saatlerinde (güneş yüksekliği ≤ 0 aralık ortasında) bütün değerler 0'dır.
 */
export function daylightSeries(w, opts = {}) {
  const mode = opts.source || 'auto';
  if (!['auto', 'file', 'model'].includes(mode)) throw skyError('epw/source', N_('Bilinmeyen gün ışığı kaynağı: {source}'), { source: String(mode) });
  const sun = opts.sun || solarPositions(w);
  const n = w.n;
  const F = () => new Float64Array(n);
  const s = { n, t: w.t, stepMin: w.stepMin || 60, tz: w.meta?.tz ?? 0, sunAlt: sun.elevation, sunAz: sun.azimuth,
    Evg: F(), Evd: F(), Evb: F(), Evbh: F(), Lvz: F(), source: new Uint8Array(n), counts: { night: 0, file: 0, model: 0, missing: 0 } };
  const has = (a, i) => a && Number.isFinite(a[i]);
  for (let i = 0; i < n; i++) {
    const h = sun.elevation[i];
    if (!(h > 0)) { s.source[i] = SOURCE.NIGHT; s.counts.night++; continue; }
    const sinH = Math.sin((h * Math.PI) / 180);
    if (mode !== 'model' && has(w.dhIllum, i)) {
      s.Evd[i] = w.dhIllum[i];
      s.Evb[i] = has(w.dnIllum, i) ? w.dnIllum[i] : NaN;
      s.Evbh[i] = Number.isFinite(s.Evb[i]) ? s.Evb[i] * sinH : NaN;
      s.Evg[i] = has(w.ghIllum, i) ? w.ghIllum[i] : (Number.isFinite(s.Evbh[i]) ? s.Evbh[i] + s.Evd[i] : NaN);
      s.Lvz[i] = has(w.zenLum, i) ? w.zenLum[i] : NaN;
      s.source[i] = SOURCE.FILE; s.counts.file++;
      continue;
    }
    if (mode === 'file') {
      for (const k of ['Evg', 'Evd', 'Evb', 'Evbh', 'Lvz']) s[k][i] = NaN;
      s.source[i] = SOURCE.MISSING; s.counts.missing++;
      continue;
    }
    const dni = w.dni?.[i], dhi = w.dhi?.[i], ghi = w.ghi?.[i];
    if (!Number.isFinite(dhi) || !Number.isFinite(dni)) {
      for (const k of ['Evg', 'Evd', 'Evb', 'Evbh', 'Lvz']) s[k][i] = NaN;
      s.source[i] = SOURCE.MISSING; s.counts.missing++;
      continue;
    }
    const tDew = has(w.tDew, i) ? w.tDew[i] : dewPoint(w.tAir?.[i], w.rh?.[i]);
    const r = perezIlluminance({ ghi, dni, dhi, sunAlt: h, doy: dayOfYearUtc(w.t[i]), tDew, table: opts.table });
    s.Evg[i] = r.Evg; s.Evd[i] = r.Evd; s.Evb[i] = r.Evb; s.Evbh[i] = r.Evbh; s.Lvz[i] = r.Lvz;
    s.source[i] = SOURCE.MODEL; s.counts.model++;
  }
  return s;
}

/**
 * Yıllık (seri boyu) aydınlanma toplamları [klx·h] — sonlu değerler toplanır.
 * @param {object} s daylightSeries çıktısı @param {Uint8Array|boolean[]} [mask] yalnız mask[i] doğru saatler
 * @returns {{Hvg:number, Hvd:number, Hvbh:number, hours:number}}
 */
export function illuminanceSums(s, mask = null) {
  const step = (s.stepMin || 60) / 60 / 1000;
  const out = { Hvg: 0, Hvd: 0, Hvbh: 0, hours: 0 };
  for (let i = 0; i < s.n; i++) {
    if (mask && !mask[i]) continue;
    if (Number.isFinite(s.Evg[i])) out.Hvg += s.Evg[i] * step;
    if (Number.isFinite(s.Evd[i])) out.Hvd += s.Evd[i] * step;
    if (Number.isFinite(s.Evbh[i])) out.Hvbh += s.Evbh[i] * step;
    out.hours += (s.stepMin || 60) / 60;
  }
  return out;
}

/**
 * Dosyadaki aydınlık alanlarını Perez modeliyle karşılaştırır (ikisinin de bulunduğu gündüz saatlerinde).
 * @returns {{hours:number, file:{Hvg,Hvd}, model:{Hvg,Hvd}, ratio:{global:number, diffuse:number}}} oran = model/dosya
 */
export function compareFileModel(w, opts = {}) {
  const sun = opts.sun || solarPositions(w);
  const f = daylightSeries(w, { ...opts, sun, source: 'file' });
  const m = daylightSeries(w, { ...opts, sun, source: 'model' });
  const step = (w.stepMin || 60) / 60 / 1000;
  const file = { Hvg: 0, Hvd: 0 }, model = { Hvg: 0, Hvd: 0 };
  let hours = 0;
  for (let i = 0; i < w.n; i++) {
    if (f.source[i] !== SOURCE.FILE || m.source[i] !== SOURCE.MODEL) continue;
    if (!Number.isFinite(f.Evg[i]) || !Number.isFinite(f.Evd[i])) continue;
    file.Hvg += f.Evg[i] * step; file.Hvd += f.Evd[i] * step;
    model.Hvg += m.Evg[i] * step; model.Hvd += m.Evd[i] * step;
    hours++;
  }
  return { hours, file, model, ratio: { global: file.Hvg > 0 ? model.Hvg / file.Hvg : NaN, diffuse: file.Hvd > 0 ? model.Hvd / file.Hvd : NaN } };
}

/** Medyan (çift sayıda öğede ortadaki ikisinin ortalaması); boş dizide NaN */
export function median(values) {
  const a = Float64Array.from(values).sort();
  const n = a.length;
  if (!n) return NaN;
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
}

/** Ev,d,med için gün ışığı saati tanımları */
export const EVD_BASES = Object.freeze(['half-year', 'sun-up', 'mask']);

/**
 * Ev,d,med — dış yaygın yatay aydınlık düzeyinin medyanı [lx] (EN 17037:2018+A1:2021 Ek A, D_T = E_T / Ev,d,med).
 * @param {object} s daylightSeries çıktısı
 * @param {{basis?:'half-year'|'sun-up'|'mask', mask?:Uint8Array}} [opts]
 *   'half-year' (varsayılan): güneş yüksekliği en büyük olan yılın yarısı saatler (saatlik veride 8760/2 = 4380 saat;
 *   EN 17037 "gün ışığı saatlerinin yarısı" kavramının VoltCAD yorumu — Ek A metninden DOĞRULANMALI);
 *   'sun-up': güneşin ufkun üstünde olduğu bütün saatler; 'mask': yalnız mask[i] doğru saatler (ör. kullanım takvimi).
 *   Değeri NaN olan (eksik) saatler atlanır.
 * @returns {{Evdmed:number, hours:number, basis:string, fileHours:number, modelHours:number}}
 */
export function medianDiffuseIlluminance(s, opts = {}) {
  const basis = opts.basis || 'half-year';
  if (!EVD_BASES.includes(basis)) throw skyError('epw/basis', N_('Bilinmeyen gün ışığı saati tanımı: {basis}'), { basis: String(basis) });
  let idx = [];
  if (basis === 'mask') {
    if (!opts.mask || opts.mask.length !== s.n) throw skyError('epw/mask', N_('Takvim maskesi seri uzunluğunda olmalı'));
    for (let i = 0; i < s.n; i++) if (opts.mask[i]) idx.push(i);
  } else if (basis === 'sun-up') {
    for (let i = 0; i < s.n; i++) if (s.sunAlt[i] > 0) idx.push(i);
  } else {
    const all = Array.from({ length: s.n }, (_, i) => i).sort((a, b) => s.sunAlt[b] - s.sunAlt[a]);
    idx = all.slice(0, Math.floor(s.n / 2));
  }
  const vals = [];
  let fileHours = 0, modelHours = 0;
  for (const i of idx) {
    const v = s.Evd[i];
    if (!Number.isFinite(v)) continue;
    vals.push(v);
    if (s.source[i] === SOURCE.FILE) fileHours++; else if (s.source[i] === SOURCE.MODEL) modelHours++;
  }
  return { Evdmed: median(vals), hours: vals.length, basis, fileHours, modelHours };
}

/**
 * Kullanıcının EPW metninden Ev,d,med (kısa yol): parseEpwIllum + daylightSeries + medianDiffuseIlluminance.
 * @param {string} text @param {{source?:'auto'|'file'|'model', basis?:string, mask?:Uint8Array, table?:object,
 *   coerceYear?:boolean}} [opts] source burada SAATLİK SERİNİN kaynağıdır (daylightSeries); Ev,d,med kaynağı
 *   (epw/manual) için resolveEvdMed kullanılır.
 * @returns {{Evdmed:number, hours:number, basis:string, fileHours:number, modelHours:number, site:{name,lat,lon,tz}, warnings:string[]}}
 */
export function evdMedFromEpw(text, opts = {}) {
  const w = parseEpwIllum(text, opts);
  const s = daylightSeries(w, opts);
  const r = medianDiffuseIlluminance(s, opts);
  return { ...r, site: { name: w.meta.name, lat: w.meta.lat, lon: w.meta.lon, tz: w.meta.tz }, warnings: w.warnings };
}

/**
 * Bir saatin mutlak gök parıltı dağılımı: Perez tüm-hava gök biçimi (dl-sky) yaygın yatay aydınlık düzeyine (Evd)
 * ölçeklenir. O saatte DHI ışınımı yoksa (yalnız dosyadaki aydınlık alanı varsa) biçim için CIE kapalı gök kullanılır
 * (shape: 'cie-overcast'). Gece saatinde dark: true ve L ≡ 0.
 * @param {object} w iklim nesnesi (dni, dhi) @param {object} s daylightSeries çıktısı @param {number} i saat dizini
 * @returns {{L:(alt:number, az:number)=>number, Evd:number, sunAlt:number, sunAz:number, dark:boolean, sky:object|null,
 *   shape:'perez'|'cie-overcast'|null}}
 */
export function hourSky(w, s, i) {
  const Evd = s.Evd[i];
  const base = { Evd: Number.isFinite(Evd) ? Evd : 0, sunAlt: s.sunAlt[i], sunAz: s.sunAz[i] };
  if (s.source[i] === SOURCE.NIGHT || !(Evd > 0)) return { L: () => 0, ...base, dark: true, sky: null, shape: null };
  const dhi = w.dhi?.[i];
  const sky = Number.isFinite(dhi) && dhi > 0
    ? skyModel({ model: 'perez', dhi, dni: Number.isFinite(w.dni?.[i]) ? Math.max(0, w.dni[i]) : 0, sunAlt: s.sunAlt[i], sunAz: s.sunAz[i], doy: dayOfYearUtc(w.t[i]) })
    : skyModel({ model: 'cie-overcast' });
  const ns = normalizeSky(sky, { Eh: Evd });
  if (ns.degenerate) return { L: () => 0, ...base, dark: true, sky, shape: null };
  return { L: ns.L, ...base, dark: false, sky, shape: sky.model };
}

/** Ev,d,med kaynakları: kullanıcının EPW'si ya da elle girilen değer (§6 K-G2) */
export const EVD_SOURCES = Object.freeze(['epw', 'manual']);

/**
 * Ev,d,med'i çözer (§6 K-G2: kullanıcının EPW'si; il/istasyon değeri elle girilebilir).
 * @param {{source?:'epw'|'manual', manual?:number, epwText?:string, series?:object, seriesSource?:'auto'|'file'|'model',
 *   basis?:string, mask?:Uint8Array, table?:object, coerceYear?:boolean}} opts
 *   source: istenen Ev,d,med kaynağı (EVD_SOURCES). Verilmezse manual (> 0) varsa 'manual', yoksa 'epw'.
 *     'manual': manual değeri gerekir (dayanağı kullanıcının sorumluluğundadır); 'epw': manual yok sayılır, değer
 *     series (daylightSeries çıktısı) ya da epwText'ten hesaplanır.
 *   seriesSource: epwText'ten seri kurulurken saatlik serinin kaynağı (daylightSeries opts.source: 'auto' | 'file' |
 *     'model'; varsayılan 'auto'). Hazır series verildiğinde kullanılmaz.
 * @returns {{Evdmed:number, source:'epw'|'manual', hours:number, basis:string|null, fileHours:number, modelHours:number, warnings:string[]}}
 */
export function resolveEvdMed(opts = {}) {
  const { source, seriesSource, manual, epwText, series, ...rest } = opts;
  if (source != null && !EVD_SOURCES.includes(source)) {
    throw skyError('epw/evd-source', N_('Bilinmeyen Ev,d,med kaynağı: {source}'), { source: String(source) });
  }
  const hasManual = manual != null && manual !== '';
  if (source === 'manual' && !hasManual) throw skyError('epw/manual-missing', N_('Ev,d,med kaynağı elle seçildi ama değer girilmedi'));
  if (hasManual && source !== 'epw') {
    const v = Number(manual);
    if (!(Number.isFinite(v) && v > 0)) throw skyError('epw/manual', N_('Elle girilen Ev,d,med pozitif bir sayı olmalı (lx): {value}'), { value: String(manual) });
    return { Evdmed: v, source: 'manual', hours: 0, basis: null, fileHours: 0, modelHours: 0, warnings: [] };
  }
  if (series) return { ...medianDiffuseIlluminance(series, rest), source: 'epw', warnings: [] };
  if (typeof epwText === 'string') {
    const { site, ...r } = evdMedFromEpw(epwText, { ...rest, source: seriesSource });
    return { ...r, source: 'epw', site };
  }
  throw skyError('epw/evd-input', N_('Ev,d,med için EPW dosyası ya da elle girilen değer gerekli'));
}
