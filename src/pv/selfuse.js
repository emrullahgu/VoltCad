// GES öz tüketim (Dalga 3, pvyield): saatlik yük profili CSV okuyucu, üretim serisiyle hizalama ve öz tüketim / öz yeterlilik
// hesabı. Saf, DOM'suz. Belge: docs/features/pvyield.md
//   Öz tüketim (adım başına): E_öz = min(E_üretim, E_tüketim) ; ihracat = max(E_üretim − E_tüketim, 0) ; ithalat = max(E_tüketim − E_üretim, 0)
//   Öz tüketim oranı = Σ E_öz / Σ E_üretim ; öz yeterlilik (otarşi) = Σ E_öz / Σ E_tüketim
//   İhracat sınırı (kW) verilirse sınır üstü ihracat kısılır (curtailment).
// Batarya, talep yönetimi ve tarifeler bu birimde yoktur. Örnek profiller KURGUSALDIR (gerçek ölçüm değildir).
import { parseTimeStamp, parseClock, slashDayFirst, splitCsvLine } from './weather.js';

import { t, fmtNum } from '../i18n.js';
const numv = (v) => { if (v === '' || v == null) return null; if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).trim().replace(/[\s\u00a0\u202f]/g, '');
  // iki ayraç birlikteyse sonda olan ondalıktır ("1.234,5" / "1,234.5"); aynı ayraç birden çoksa binliktir
  const c = s.lastIndexOf(','), p = s.lastIndexOf('.');
  if (c >= 0 && p >= 0) { const [th, dec] = c > p ? ['.', ','] : [',', '.']; if (!new RegExp(`^[-+]?\\d{1,3}(\\${th}\\d{3})+\\${dec}\\d*$`).test(s)) return null; s = s.split(th).join('').replace(dec, '.'); }
  else if (/^[-+]?\d{1,3}(([.,])\d{3})(\2\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
  else s = s.replace(',', '.');
  const n = +s; return s !== '' && Number.isFinite(n) ? n : null; };
const DAY_MS = 86400000, H_MS = 3600000;
const TH_ONE = /^[-+]?[1-9]\d{0,2}([.,])\d{3}$/;
const bare = (c) => String(c ?? '').replace(/[\s\u00a0\u202f]/g, '');
/**
 * "1.234" 1,234 mü 1234 mü — hücre hücre değil SÜTUN düzeyinde karar verilir (yanlışı 1000 kat hatadır).
 * Kesin kanıt aranır: "1.234,5" / "1.234.567" ya da öbür işaretin ondalık olması ("987,5") → binlik; "0.987", "12.5" ya da ayraçsız
 * dört haneli tamsayı ("1234") → ondalık. Kanıt yoksa ("987" ve "1.234", "12" ve "1.234") metin gerçekten belirsizdir: seçilmez, bildirilir.
 * @returns {{sep: '.'|','|null, sample: string, ambiguous: '.'|','|null}}
 */
function thousandsOf(cells) {
  const one = new Set(), grp = new Set(), dec = new Set();
  let sample = '', plain = false;
  for (const c of cells) {
    const s = bare(c);
    const g = /^[-+]?\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*(?!\1)[.,]\d+$/.exec(s) || /^[-+]?\d{1,3}([.,])\d{3}(?:\1\d{3})+$/.exec(s);
    if (g) { grp.add(g[1]); continue; }
    const m = TH_ONE.exec(s);
    if (m) { sample ||= s; one.add(m[1]); } else if (/^[-+]?\d{4,}$/.test(s)) plain = true; else { const d = /^[-+]?\d*([.,])\d+$/.exec(s); if (d) dec.add(d[1]); }
  }
  if (!one.size) return { sep: null, sample, ambiguous: null };
  const o = [...one][0], other = o === '.' ? ',' : '.';
  if (one.size > 1 || (grp.has(o) && (dec.has(o) || grp.has(other)))) return { sep: null, sample, ambiguous: o };
  if (grp.has(o) || (dec.has(other) && !dec.has(o))) return { sep: o, sample, ambiguous: null };
  return { sep: null, sample, ambiguous: grp.has(other) || dec.has(o) || plain ? null : o };
}

/** Ayraç tahmini (`;` sekme `,`). Tek sütun + ondalık virgül ("0,55") ayraç sanılmaz. */
export function detectSep(lines) {
  const cand = [';', '\t', ','];
  const sample = lines.slice(0, 20);
  let best = ';', bestN = -1;
  for (const c of cand) {
    const counts = sample.map((l) => l.split(c).length - 1);
    const mn = Math.min(...counts);
    if (mn > bestN) { bestN = mn; best = c; }
  }
  if (bestN > 0 && best === ',' && isDecimalCommaColumn(lines)) return null;
  return bestN > 0 ? best : null;
}
/**
 * Her satır tam bir virgül içerip iki yanı yalnız rakamsa (`;` / sekme yok) virgül ondalık işaretidir — Türkçe Excel'in
 * tek sütunlu çıktısı. İstisna: sol taraf ardışık tamsayı dizisiyse (0,1,2… / 1,2,3…) bu bir sıra no + değer sütunudur.
 */
function isDecimalCommaColumn(lines) {
  const re = /^"?(-?\d+),(\d+)"?$/;
  const left = [];
  for (const l of lines) {
    if (l.includes(';') || l.includes('\t')) return false;
    const m = re.exec(l);
    if (!m) return false;
    if (left.length < 50) left.push(+m[1]);
  }
  if (left.length >= 3 && left.every((v, i) => i === 0 || v === left[i - 1] + 1)) return false;
  return true;
}
const VALUE_HINT = /(kwh|kw\b|kw[\s(\[]|^w\b|\bw\b|watt|load|yük|yuk|tüketim|tuketim|consum|power|güç|guc|demand|talep|değer|deger|value|enerji|energy)/i;
const TIME_HINT = /(time|zaman|tarih|date|saat|hour|timestamp)/i;

/**
 * Yük profili CSV'si.
 * Biçimler: (a) tek sütun sayı (adım adım, varsayılan saatlik, 1 Ocak 00:00'dan), (b) zaman + değer, (c) tarih + saat + değer,
 * (d) 24 değer (tipik gün) ya da 288 değer (12 ay × 24 saat tipik günler).
 * Birim: başlıktan (`kWh`, `kW`, `W`, `Wh`) ya da opts.unit ('kWh' | 'kW' | 'W' | 'Wh'); güç birimleri adım süresiyle enerjiye çevrilir.
 * @param {string} text @param {{unit?:string, tz?:number, year?:number, stepMin?:number, column?:string|number, thousands?:'.'|','|false}} opts
 *   thousands: "1.234" biçimli değerlerde kullanıcının seçtiği binlik ayraç (false: ondalık); verilmezse sütundan çıkarılır
 * @returns {{n, stepMin, kind:'series'|'day24'|'month288', values:Float64Array (kWh/adım), t:Float64Array|null (UTC ms, aralık başı),
 *           unit, annual_kWh, peak_kW, warnings:string[], name?:string,
 *           ambiguous:{sep, sample}|null (binlik mi ondalık mı belirsiz: değerler ondalık okundu, kullanıcıya sorulmalı)}}
 */
export function parseLoadCsv(text, opts = {}) {
  const warnings = [];
  const raw = String(text || '').replace(/^﻿/, '').split(/\r\n|\r|\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!raw.length) throw new Error(t('Yük profili dosyası boş'));
  const sep = detectSep(raw);
  const rows = raw.map((l) => (sep ? splitCsvLine(l, sep) : [l.replace(/^"|"$/g, '')]));
  let header = null;
  if (rows[0].some((c) => c && numv(c) == null && !/^\d{1,4}[-./]\d/.test(c))) header = rows.shift();
  if (!rows.length) throw new Error(t('Yük profilinde veri satırı yok'));
  const ncol = Math.max(...rows.map((r) => r.length));
  // sütun rolleri
  let vCol = null, tCol = null, hCol = null;
  if (opts.column != null) vCol = typeof opts.column === 'number' ? opts.column : header ? header.findIndex((h) => h.toLowerCase() === String(opts.column).toLowerCase()) : null;
  if (header) {
    if (vCol == null || vCol < 0) vCol = header.findIndex((h) => VALUE_HINT.test(h) && !TIME_HINT.test(h));
    tCol = header.findIndex((h) => TIME_HINT.test(h) && !/^(saat|hour)$/i.test(h.trim()));
    hCol = header.findIndex((h) => /^(saat|hour|hh)$/i.test(h.trim()));
    if (tCol < 0) tCol = null;
    if (hCol < 0) hCol = null;
    if (vCol < 0) vCol = null;
  }
  const isNumCol = (c) => rows.slice(0, 50).every((r) => numv(r[c]) != null);
  if (vCol == null) {
    for (let c = ncol - 1; c >= 0; c--) if (c !== tCol && c !== hCol && isNumCol(c)) { vCol = c; break; }
  }
  if (vCol == null) throw new Error(t('Yük profilinde sayısal değer sütunu bulunamadı'));
  if (tCol == null && ncol > 1) {
    for (let c = 0; c < ncol; c++) if (c !== vCol && c !== hCol && rows.slice(0, 5).every((r) => r[c] && !isNaN(parseTimeStamp(r[c], 0)))) { tCol = c; break; }
  }
  // birim
  const hText = header && vCol != null ? header[vCol] : '';
  let unit = opts.unit || (/kwh/i.test(hText) ? 'kWh' : /\bwh\b/i.test(hText) ? 'Wh' : /\bkw\b|\(kw\)|\[kw\]/i.test(hText) ? 'kW' : /\bw\b|\(w\)|\[w\]|watt/i.test(hText) ? 'W' : 'kWh');
  if (!opts.unit && !/kwh|wh|kw|\bw\b|watt/i.test(hText)) warnings.push(t('Birim belirtilmemiş: değerler adım başına kWh kabul edildi'));
  const vals = [], th = thousandsOf(rows.map((r) => r[vCol])), thSep = opts.thousands === undefined ? th.sep : opts.thousands || null;
  const ambiguous = opts.thousands === undefined && th.ambiguous ? { sep: th.ambiguous, sample: th.sample } : null;
  if (thSep && th.sample) warnings.push(t('Değerlerdeki "{sep}" binlik ayraç sayıldı (ör. {v} → {n})', { sep: thSep, v: th.sample, n: th.sample.split(thSep).join('') }));
  else if (ambiguous) warnings.push(t('Değerlerdeki "{sep}" binlik ayraç mı ondalık işareti mi belirsiz (ör. {v}): ondalık sayıldı — denetleyin', { sep: ambiguous.sep, v: ambiguous.sample }));
  for (const r of rows) {
    const s = bare(r[vCol]), v = numv(thSep && TH_ONE.exec(s)?.[1] === thSep ? s.split(thSep).join('') : r[vCol]);
    vals.push(v == null ? NaN : v);
  }
  const bad = vals.filter((v) => !Number.isFinite(v)).length;
  if (bad) warnings.push(t('{bad} satırda değer okunamadı (0 alındı)', { bad }));
  const neg = vals.filter((v) => v < 0).length;
  if (neg) warnings.push(t('{neg} negatif değer 0 yapıldı', { neg }));
  const tz = numv(opts.tz) ?? 3;
  // zaman
  let ts = null;
  if (tCol != null) {
    ts = new Float64Array(rows.length);
    const dF = slashDayFirst(rows.map((r) => r[tCol]));
    if (dF.ambiguous) warnings.push(t('Tarih sırası belirsiz (gün/ay): ay/gün/yıl kabul edildi — GG.AA.YYYY ya da YYYY-AA-GG biçimini kullanın'));
    for (let i = 0; i < rows.length; i++) {
      let s = rows[i][tCol];
      ts[i] = parseTimeStamp(s, tz, dF.dayFirst);
      if (hCol != null && !/:/.test(s)) { // ayrı saat sütunu: "7", "07:15", "24:00" (dakika korunur: 15 dk'lık sayaç dökümleri)
        const c = String(rows[i][hCol] ?? '').split(/\s*[-–]\s*/)[0], hh = c ? parseClock(c) : 0;
        s = `${s} ${rows[i][hCol] ?? ''}`; ts[i] = Number.isFinite(ts[i]) ? ts[i] + hh * H_MS : NaN;
      }
      if (!Number.isFinite(ts[i])) throw new Error(t('Zaman okunamadı (satır {v}): {s}', { v: i + 1, s }));
    }
  }
  let kind = 'series';
  let stepMin = numv(opts.stepMin) ?? 60;
  if (!ts && vals.length === 24) kind = 'day24';
  else if (!ts && vals.length === 288) kind = 'month288';
  else if (ts && ts.length > 1) {
    const d = [];
    for (let i = 1; i < Math.min(ts.length, 50); i++) d.push(ts[i] - ts[i - 1]);
    d.sort((a, b) => a - b);
    stepMin = Math.round(d[Math.floor(d.length / 2)] / 60000);
    if (!(stepMin > 0)) throw new Error(t('Zaman damgaları artan değil'));
  } else if (!ts) {
    if (vals.length === 35040 || vals.length === 35136) stepMin = 15;
    else if (vals.length === 17520 || vals.length === 17568) stepMin = 30;
  }
  const stepH = stepMin / 60;
  const conv = unit === 'kW' ? stepH : unit === 'W' ? stepH / 1000 : unit === 'Wh' ? 1 / 1000 : 1;
  const values = Float64Array.from(vals, (v) => (Number.isFinite(v) && v > 0 ? v * conv : 0));
  if (!ts && kind === 'series') {
    const year = numv(opts.year) ?? 2023;
    const t0 = Date.UTC(year, 0, 1) - tz * H_MS;
    ts = Float64Array.from(values, (_, i) => t0 + i * stepMin * 60000);
  }
  // saat altı → saatlik
  let out = { n: values.length, stepMin, kind, values, t: ts, unit, warnings, ambiguous };
  if (kind === 'series' && stepMin < 60 && 60 % stepMin === 0) out = toHourly(out);
  let ann = 0, pk = 0;
  for (const v of out.values) { ann += v; if (v / (out.stepMin / 60) > pk) pk = v / (out.stepMin / 60); }
  if (kind === 'day24') ann *= 365;
  if (kind === 'series' && out.t && out.n > 1) {
    const span = out.t[out.n - 1] - out.t[0] + out.stepMin * 60000;
    const nYears = span / (365 * DAY_MS);
    if (nYears > 1.01) {
      ann /= nYears;
      warnings.push(t('Yük profili {nYears} yıl kapsıyor — yıllık tüketim yıllık ortalamadır; hizalamada aynı takvim saatinin yılları ortalanır', { nYears: fmtNum(nYears, 2) }));
    }
  }
  if (kind === 'month288') { ann = 0; const dm = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; for (let m = 0; m < 12; m++) for (let h = 0; h < 24; h++) ann += out.values[m * 24 + h] * dm[m]; }
  out.annual_kWh = ann; out.peak_kW = pk;
  return out;
}

/** Saat altı seriyi saatlik toplama (aralık başı damgalarına göre) */
export function toHourly(load) {
  if (!load.t || load.stepMin >= 60) return load;
  const map = new Map();
  for (let i = 0; i < load.n; i++) {
    const k = Math.floor(load.t[i] / H_MS);
    map.set(k, (map.get(k) || 0) + load.values[i]);
  }
  const keys = [...map.keys()].sort((a, b) => a - b);
  return { ...load, n: keys.length, stepMin: 60, t: Float64Array.from(keys, (k) => k * H_MS), values: Float64Array.from(keys, (k) => map.get(k)) };
}

/** Yerel (ay, gün, saat) anahtarı — farklı yıllara ait seriler takvim günüyle eşlenir */
const localKey = (ms, tz) => { const d = new Date(ms + tz * H_MS); return (d.getUTCMonth() * 31 + d.getUTCDate() - 1) * 24 + d.getUTCHours(); };

/**
 * Yük profilini üretim zaman adımlarına hizalar (kWh / üretim adımı).
 * - Tipik gün (24) / aylık tipik günler (288): yerel saate göre yinelenir.
 * - Zamanlı seri: yerel takvim (ay, gün, saat) anahtarıyla; 29 Şubat yoksa 28 Şubat kullanılır; bulunamayan adım 0 (uyarı).
 * Üretim anı (weather.js labelTimes: EPW/CSV'de aralık ortası, PVGIS'te satır damgası) yerel saatin tabanına göre eşlenir.
 * Üretim adımı saatlik değilse değerler süre oranıyla ölçeklenir.
 * @param {object} load parseLoadCsv çıktısı @param {{t:Float64Array, n:number, stepH:number, tz:number}} prod
 * @returns {{values:Float64Array, missing:number}}
 */
export function alignLoad(load, prod) {
  const n = prod.n, tz = prod.tz ?? 0, stepH = prod.stepH ?? 1;
  const out = new Float64Array(n);
  let missing = 0;
  const ratio = stepH / ((load.stepMin || 60) / 60);
  if (load.kind === 'day24' || load.kind === 'month288') {
    for (let i = 0; i < n; i++) {
      // üretim anı (weather.t) aralık ortası ya da aralık içindeki an → yerel saatin tabanı aralık başıdır
      const d = new Date(prod.t[i] + tz * H_MS);
      const h = d.getUTCHours();
      out[i] = (load.kind === 'day24' ? load.values[h] : load.values[d.getUTCMonth() * 24 + h]) * ratio;
    }
    return { values: out, missing };
  }
  // aynı takvim saatine düşen değerler toplanır (saat altı adımlar), çok yıllı seride yıl sayısına bölünür (ortalama)
  const acc = new Map();
  for (let i = 0; i < load.n; i++) {
    const k = localKey(load.t[i], tz), y = new Date(load.t[i] + tz * H_MS).getUTCFullYear();
    let a = acc.get(k);
    if (!a) acc.set(k, (a = { s: 0, y: new Set() }));
    a.s += load.values[i]; a.y.add(y);
  }
  const map = new Map();
  for (const [k, a] of acc) map.set(k, a.s / a.y.size);
  const feb29 = (1 * 31 + 28) * 24, feb28 = (1 * 31 + 27) * 24;
  for (let i = 0; i < n; i++) {
    const k = localKey(prod.t[i], tz);
    let v = map.get(k);
    if (v == null && k >= feb29 && k < feb29 + 24) v = map.get(feb28 + (k - feb29));
    if (v == null) { missing++; v = 0; }
    out[i] = v * ratio;
  }
  return { values: out, missing };
}

/**
 * Öz tüketim hesabı.
 * @param {ArrayLike<number>} prod üretim [kWh/adım] (negatif: gece tüketimi → yüke eklenir)
 * @param {ArrayLike<number>} load tüketim [kWh/adım]
 * @param {{stepH?:number, exportLimit_kW?:number|null, t?:ArrayLike<number>, tz?:number}} o
 * @returns {{E_prod, E_load, E_self, E_export, E_import, E_curtailed, selfConsumption, selfSufficiency, monthly:object[], peakExport_kW, hours:{export, import}}}
 */
export function selfConsumption(prod, load, o = {}) {
  const n = Math.min(prod.length, load.length);
  const stepH = o.stepH ?? 1;
  const lim = Number.isFinite(+o.exportLimit_kW) && o.exportLimit_kW !== null && o.exportLimit_kW !== '' && +o.exportLimit_kW >= 0 ? +o.exportLimit_kW * stepH : null;
  const tz = o.tz ?? 0;
  const r = { E_prod: 0, E_load: 0, E_self: 0, E_export: 0, E_import: 0, E_curtailed: 0, peakExport_kW: 0, hours: { export: 0, import: 0 } };
  const mon = Array.from({ length: 12 }, (_, k) => ({ month: k + 1, E_prod: 0, E_load: 0, E_self: 0, E_export: 0, E_import: 0, E_curtailed: 0 }));
  for (let i = 0; i < n; i++) {
    let p = +prod[i] || 0, l = +load[i] || 0;
    if (p < 0) { l -= p; p = 0; }
    const self = Math.min(p, l);
    let ex = p - self;
    const im = l - self;
    let cur = 0;
    if (lim != null && ex > lim) { cur = ex - lim; ex = lim; }
    r.E_prod += p; r.E_load += l; r.E_self += self; r.E_export += ex; r.E_import += im; r.E_curtailed += cur;
    if (ex > 0) r.hours.export += stepH;
    if (im > 0) r.hours.import += stepH;
    if (ex / stepH > r.peakExport_kW) r.peakExport_kW = ex / stepH;
    if (o.t) {
      const m = new Date(o.t[i] + tz * H_MS).getUTCMonth();
      const x = mon[m];
      x.E_prod += p; x.E_load += l; x.E_self += self; x.E_export += ex; x.E_import += im; x.E_curtailed += cur;
    }
  }
  r.selfConsumption = r.E_prod > 0 ? r.E_self / r.E_prod : null;
  r.selfSufficiency = r.E_load > 0 ? r.E_self / r.E_load : null;
  for (const x of mon) { x.selfConsumption = x.E_prod > 0 ? x.E_self / x.E_prod : null; x.selfSufficiency = x.E_load > 0 ? x.E_self / x.E_load : null; }
  r.monthly = o.t ? mon : null;
  return r;
}

/**
 * KURGUSAL örnek yük profilleri (gerçek ölçüm değildir; yalnız deneme / ön fizibilite için). 24 saatlik bağıl biçim
 * (ortalaması 1), hafta sonu çarpanı ve aylık çarpanlar.
 */
export const SAMPLE_PROFILES = Object.freeze({
  konut: Object.freeze({ label: t('Konut (örnek, kurgusal)'), day: [0.55, 0.5, 0.48, 0.47, 0.48, 0.55, 0.8, 1.05, 0.95, 0.85, 0.8, 0.82, 0.88, 0.85, 0.82, 0.88, 1.0, 1.3, 1.65, 1.8, 1.7, 1.45, 1.1, 0.75], weekend: 1.1, months: [1.2, 1.12, 1.02, 0.92, 0.88, 0.95, 1.08, 1.1, 0.92, 0.9, 1.0, 1.18] }),
  ticari: Object.freeze({ label: t('Ticari / ofis (örnek, kurgusal)'), day: [0.35, 0.33, 0.32, 0.32, 0.33, 0.4, 0.7, 1.2, 1.6, 1.75, 1.8, 1.8, 1.7, 1.78, 1.8, 1.75, 1.6, 1.3, 0.9, 0.65, 0.5, 0.45, 0.4, 0.37], weekend: 0.45, months: [1.05, 1.0, 0.95, 0.9, 0.95, 1.08, 1.18, 1.18, 1.02, 0.92, 0.9, 1.0] }),
  sanayi: Object.freeze({ label: t('Sanayi, iki vardiya (örnek, kurgusal)'), day: [0.45, 0.42, 0.42, 0.42, 0.45, 0.6, 1.1, 1.35, 1.4, 1.4, 1.42, 1.38, 1.25, 1.38, 1.4, 1.4, 1.38, 1.3, 1.2, 1.1, 1.0, 0.8, 0.55, 0.45], weekend: 0.6, months: [1, 1, 1, 1, 1, 1, 1, 0.85, 1, 1, 1, 1.05] }),
  duz: Object.freeze({ label: t('Sabit yük'), day: new Array(24).fill(1), weekend: 1, months: new Array(12).fill(1) }),
});

/**
 * Biçimden saatlik yıllık yük serisi (yerel standart saatte 1 Ocak 00:00'dan, 8760 / 8784 saat).
 * @param {{annual_kWh:number, shape?:string|{day:number[], weekend?:number, months?:number[]}, year?:number, tz?:number}} p
 */
export function profileFromShape({ annual_kWh, shape = 'konut', year = 2023, tz = 3 } = {}) {
  const S = typeof shape === 'string' ? SAMPLE_PROFILES[shape] : shape;
  if (!S || !Array.isArray(S.day) || S.day.length !== 24) throw new Error(t('Bilinmeyen yük biçimi: {shape}', { shape }));
  const t0 = Date.UTC(year, 0, 1) - tz * H_MS;
  const nd = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY_MS;
  const n = nd * 24;
  const raw = new Float64Array(n), ts = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const loc = new Date(Date.UTC(year, 0, 1) + i * H_MS);
    const wd = loc.getUTCDay(), we = wd === 0 || wd === 6;
    const v = S.day[loc.getUTCHours()] * (we ? S.weekend ?? 1 : 1) * (S.months ? S.months[loc.getUTCMonth()] : 1);
    raw[i] = v; sum += v; ts[i] = t0 + i * H_MS;
  }
  const k = (+annual_kWh || 0) / (sum || 1);
  for (let i = 0; i < n; i++) raw[i] *= k;
  let pk = 0;
  for (const v of raw) if (v > pk) pk = v;
  return { n, stepMin: 60, kind: 'series', values: raw, t: ts, unit: 'kWh', annual_kWh: +annual_kWh || 0, peak_kW: pk, warnings: [], sample: true, name: S.label || t('Biçim') };
}

/** Saklama: Wh tamsayıları + zaman düzenliyse t0/adım */
export function packLoad(load) {
  if (!load) return null;
  const regular = load.t && load.n > 1 && Array.from({ length: load.n - 1 }, (_, i) => load.t[i + 1] - load.t[i]).every((d) => Math.abs(d - load.stepMin * 60000) < 1);
  return {
    v: 1, kind: load.kind, n: load.n, stepMin: load.stepMin, unit: load.unit, name: load.name || '', sample: !!load.sample,
    t0: regular ? load.t[0] : null, t: !regular && load.t ? Array.from(load.t) : null,
    wh: Array.from(load.values, (x) => Math.round(x * 1000)), annual_kWh: load.annual_kWh, peak_kW: load.peak_kW,
  };
}
export function unpackLoad(o) {
  if (!o || !Array.isArray(o.wh)) return null;
  const values = Float64Array.from(o.wh, (x) => (+x || 0) / 1000);
  const t = o.t ? Float64Array.from(o.t) : o.t0 != null ? Float64Array.from(values, (_, i) => o.t0 + i * o.stepMin * 60000) : null;
  return { n: values.length, stepMin: o.stepMin || 60, kind: o.kind || 'series', values, t, unit: o.unit || 'kWh', annual_kWh: o.annual_kWh, peak_kW: o.peak_kW, warnings: [], name: o.name || '', sample: !!o.sample };
}
