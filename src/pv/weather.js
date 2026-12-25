// GES iklim zinciri — iklim (hava) verisi okuyucuları: EPW, PVGIS TMY (CSV/JSON) ve genel kullanıcı CSV'si
// (Dalga 3, pvweather). Saf, DOM'suz. Belge: docs/features/pvweather.md
//
// Okuyucular pvlib-python (BSD-3-Clause, © pvlib python Developers) pvlib.iotools.read_epw / read_pvgis_tmy
// mantığından esinlenerek yazılmıştır (alan sırası, eksik değer kodları, zaman etiketi kuralları).
//  • EPW: EnergyPlus Auxiliary Programs, "Weather Converter Program — EnergyPlus Weather File (EPW) Data Dictionary".
//    Saatlik değerler yerel STANDART saatte, saat h = (h−1, h] aralığının SONU; ışınım aralık toplamı (Wh/m² ≡ ort. W/m²).
//  • PVGIS TMY: JRC PVGIS 5.x "tmy" çıktısı; zaman UTC "YYYYMMDD:HHMM", ışınım o andaki (saatlik örnek) değerdir.
//    Veri kullanıcı tarafından indirilir ve içe aktarılır; program iklim verisi dağıtmaz. Atıf: "PVGIS © European Union".
//  • Genel CSV: sütun adları eş anlamlılardan tanınır (Türkçe/İngilizce); ayraç ve ondalık virgül kendiliğinden bulunur.
// Ortak çıktı (iklim nesnesi):
//   {source, meta:{name, lat, lon, elev, tz, attribution, …}, n, stepMin, stamp, t: Float64Array (UTC ms; güneş konumunun
//    hesaplanacağı an), ghi, dni, dhi, tAir, ws, rh, pressure [hPa], albedo: Float64Array (eksik = NaN), warnings: string[]}
import { t } from '../i18n.js';

const HOUR = 3600000, MIN = 60000;

const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const fnum = (x, decimalComma = false) => {
  if (x == null) return NaN;
  let s = String(x).trim();
  if (s === '') return NaN;
  if (decimalComma) s = s.replace(/\./g, '').replace(',', '.');
  const v = Number(s);
  return Number.isFinite(v) ? v : NaN;
};
const blank = (n) => new Float64Array(n).fill(NaN);
const COLS = ['ghi', 'dni', 'dhi', 'tAir', 'ws', 'rh', 'pressure', 'albedo'];

/** Ortak son işlem: negatif ışınımı 0'a kırpar, uyarı üretir */
function finish(w) {
  let neg = 0, big = 0;
  for (const k of ['ghi', 'dni', 'dhi']) {
    const a = w[k]; if (!a) continue;
    for (let i = 0; i < a.length; i++) { if (a[i] < 0) { a[i] = 0; neg++; } else if (a[i] > 1500) big++; }
  }
  if (neg) w.warnings.push(t('{neg} negatif ışınım değeri 0 yapıldı', { neg }));
  if (big) w.warnings.push(t('{big} ışınım değeri 1500 W/m² üzerinde — birim (W/m²) denetlenmeli', { big }));
  const perYear = Math.round((365 * 24 * 60) / (w.stepMin || 60));
  if (w.n && Math.abs(w.n - perYear) > (24 * 60) / (w.stepMin || 60) && Math.abs(w.n - perYear - (24 * 60) / (w.stepMin || 60)) > 0.5) {
    w.warnings.push(t('Kayıt sayısı {n}; tam yıl için {perYear} beklenir — yıllık toplamlar kısmi olur', { n: w.n, perYear }));
  }
  const miss = {};
  for (const k of ['ghi', 'dni', 'dhi']) { const a = w[k]; let m = 0; if (a) for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) m++; miss[k] = a ? m : w.n; }
  w.missing = miss;
  const gone = (a, i) => !a || !Number.isFinite(a[i]);
  let noRad = 0;
  for (let i = 0; i < w.n; i++) if (gone(w.ghi, i) && gone(w.dni, i) && gone(w.dhi, i)) noRad++;
  if (noRad) w.warnings.push(t('{n} adımda hiçbir ışınım değeri yok ({pct} %) — bu adımlarda üretim hesaplanamaz', { n: noRad, pct: ((100 * noRad) / w.n).toFixed(1) }));
  let noT = 0;
  for (let i = 0; i < w.n; i++) if (gone(w.tAir, i)) noT++;
  if (noT) w.warnings.push(t('{n} adımda hava sıcaklığı yok ({pct} %)', { n: noT, pct: ((100 * noT) / w.n).toFixed(1) }));
  if (miss.ghi === w.n && (miss.dni === w.n || miss.dhi === w.n)) throw new Error(t('Işınım sütunu bulunamadı (GHI ya da DNI+DHI gerekli)'));
  return w;
}

// ------------------------------------------------------------------ EPW
/** EPW eksik değer kodları (veri sözlüğü): alan dizini → eksik sayılan eşik */
const EPW_MISSING = { 6: 99.9, 8: 999, 9: 999999, 13: 9999, 14: 9999, 15: 9999, 21: 999, 32: 999 };

/**
 * EPW okuyucu.
 * @param {string} text
 * @param {{coerceYear?:number|null}} [opts] coerceYear: tüm satırları bu yıla taşır (TMY'de karışık yıllar). Verilmezse
 *   Şubat 29 içeren dosyada 2024, değilse 2023 kullanılır. false → dosyadaki yıllar korunur.
 */
export function parseEpw(text, opts = {}) {
  const lines = String(text ?? '').replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const loc = lines.find((l) => /^LOCATION\s*,/i.test(l));
  if (!loc) throw new Error(t('EPW: LOCATION satırı yok'));
  const L = loc.split(',');
  const meta = {
    name: [L[1], L[2], L[3]].map((s) => (s || '').trim()).filter((s) => s && s !== '-').join(', '),
    city: (L[1] || '').trim(), country: (L[3] || '').trim(), dataSource: (L[4] || '').trim(), wmo: (L[5] || '').trim(),
    lat: fnum(L[6]), lon: fnum(L[7]), tz: fnum(L[8]), elev: fnum(L[9]), format: 'EPW',
  };
  if (!Number.isFinite(meta.lat) || !Number.isFinite(meta.lon)) throw new Error(t('EPW: enlem/boylam okunamadı'));
  if (!Number.isFinite(meta.tz)) meta.tz = 0;
  let start = lines.findIndex((l) => /^DATA PERIODS/i.test(l));
  start = start >= 0 ? start + 1 : 8;
  const rows = [];
  for (let i = start; i < lines.length; i++) {
    const l = lines[i]; if (!l.trim()) continue;
    const c = l.split(',');
    if (c.length < 22 || !/^\s*\d{4}\s*$/.test(c[0])) continue;
    rows.push(c);
  }
  if (!rows.length) throw new Error(t('EPW: veri satırı yok'));
  const hasFeb29 = rows.some((c) => +c[1] === 2 && +c[2] === 29);
  const cy = opts.coerceYear === false ? null : (Number.isFinite(+opts.coerceYear) && opts.coerceYear ? +opts.coerceYear : (hasFeb29 ? 2024 : 2023));
  // adım: ilk iki satırın bitiş zamanı farkı
  const endMin = (c) => {
    const h = +c[3], m = +c[4];
    return (h - 1) * 60 + (m > 0 && m < 60 ? m : 60);
  };
  let stepMin = 60;
  if (rows.length > 1 && +rows[0][1] === +rows[1][1] && +rows[0][2] === +rows[1][2]) {
    const d = endMin(rows[1]) - endMin(rows[0]);
    if (d > 0 && d <= 60) stepMin = d;
  }
  const n = rows.length;
  const w = { source: 'epw', meta: { ...meta, coercedYear: cy, years: [...new Set(rows.map((c) => +c[0]))].sort() }, n, stepMin, stamp: 'end', t: new Float64Array(n), warnings: [] };
  for (const k of COLS) w[k] = blank(n);
  const val = (c, k) => { const v = fnum(c[k]); return !Number.isFinite(v) || (EPW_MISSING[k] != null && v >= EPW_MISSING[k]) ? NaN : v; };
  for (let i = 0; i < n; i++) {
    const c = rows[i];
    const y = cy ?? +c[0];
    // etiket aralık sonu → güneş konumu aralık ortasında
    w.t[i] = Date.UTC(y, +c[1] - 1, +c[2]) + (endMin(c) - stepMin / 2) * MIN - meta.tz * HOUR;
    w.tAir[i] = val(c, 6); w.rh[i] = val(c, 8);
    const p = val(c, 9); w.pressure[i] = Number.isFinite(p) ? p / 100 : NaN;
    w.ghi[i] = val(c, 13); w.dni[i] = val(c, 14); w.dhi[i] = val(c, 15); w.ws[i] = val(c, 21);
    w.albedo[i] = c.length > 32 ? val(c, 32) : NaN;
  }
  if (cy && hasFeb29 && !isLeap(cy)) w.warnings.push(t('Şubat 29 satırları artık olmayan yıla taşındı (1 Mart ile çakışır)'));
  return finish(w);
}

// ------------------------------------------------------------------ PVGIS TMY
const PVGIS_MAP = { 'G(h)': 'ghi', 'Gb(n)': 'dni', 'Gd(h)': 'dhi', T2m: 'tAir', WS10m: 'ws', RH: 'rh', SP: 'pressure' };
const PVGIS_ATTR = t('PVGIS © European Union (JRC); veri kullanıcı tarafından indirildi');

function pvgisTime(s, cy) {
  const m = /^(\d{4})(\d{2})(\d{2}):(\d{2})(\d{2})$/.exec(String(s).trim());
  if (!m) return NaN;
  return Date.UTC(cy ?? +m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
}

/**
 * Satır damgasının anı → [ms]: takvim saatiyle eşleme (yük profili) içindir; güneş konumu için w.t kullanılır.
 * PVGIS'te w.t = tam saatlik damga + ışınım kayması olduğundan eksi kayma anı önceki saate taşır; kayma geri alınır.
 * Kayma w.meta'dan okunur ve yalnız geri alınca bütün damgalar tam saate geliyorsa uygulanmış sayılır (eski kayıtlar da doğru okunur).
 */
export function labelTimes(w) {
  const h = w?.source === 'pvgis-tmy' ? w.meta?.irradianceTimeOffsetH : null;
  const off = Number.isFinite(h) && Math.abs(h) <= 1 ? Math.round(h * 60) * MIN : 0;
  // ±60 dk kayma tam saate denk gelir; uygulanıp uygulanmadığını pvgisRecords kaydeder
  if (!off || (off % HOUR === 0 && !w.meta.offsetApplied)) return w.t;
  for (let i = 0; i < w.n; i++) if ((w.t[i] - off) % HOUR !== 0) return w.t;
  return Float64Array.from(w.t, (x) => x - off);
}

function pvgisRecords(records, meta, opts) {
  const n = records.length;
  if (!n) throw new Error(t('PVGIS: saatlik kayıt yok'));
  const yrs = [...new Set(records.map((r) => +String(r['time(UTC)']).slice(0, 4)))].sort();
  const cy = opts.coerceYear === false ? null : (Number.isFinite(+opts.coerceYear) && opts.coerceYear ? +opts.coerceYear : 2023);
  // PVGIS ≥ 5.2: satır damgası tam saat, ışınım değeri damga + "Irradiance Time Offset" anına ait (uydu geçişi). Damga zaten
  // dakika taşıyorsa (eski dosyalar, ör. :0010) kayma damganın içindedir ve yeniden eklenmez.
  const offH = meta.irradianceTimeOffsetH;
  const offMs = Number.isFinite(offH) && Math.abs(offH) <= 1 && records.every((r) => /:\d{2}00$/.test(String(r['time(UTC)']).trim())) ? Math.round(offH * 60) * MIN : 0;
  const w = { source: 'pvgis-tmy', meta: { ...meta, tz: Number.isFinite(opts.tz) ? opts.tz : 0, coercedYear: cy, years: yrs, attribution: PVGIS_ATTR, format: 'PVGIS TMY' }, n, stepMin: 60, stamp: 'instant', t: new Float64Array(n), warnings: [] };
  if (offMs) w.meta.offsetApplied = true; // labelTimes
  for (const k of COLS) w[k] = blank(n);
  for (let i = 0; i < n; i++) {
    const r = records[i];
    w.t[i] = pvgisTime(r['time(UTC)'], cy);
    w.t[i] += offMs;
    if (!Number.isFinite(w.t[i])) throw new Error(t('PVGIS: zaman okunamadı: {v}', { v: r['time(UTC)'] }));
    for (const [src, k] of Object.entries(PVGIS_MAP)) { const v = fnum(r[src]); w[k][i] = k === 'pressure' && Number.isFinite(v) ? v / 100 : v; }
  }
  return finish(w);
}

/** PVGIS TMY CSV okuyucu (outputformat=csv) */
export function parsePvgisTmyCsv(text, opts = {}) {
  const lines = String(text ?? '').replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const meta = {};
  const mval = (re) => { const l = lines.find((x) => re.test(x)); if (!l) return NaN; const m = /:\s*(-?[\d.]+)/.exec(l); return m ? +m[1] : NaN; };
  meta.lat = mval(/^Latitude/i); meta.lon = mval(/^Longitude/i); meta.elev = mval(/^Elevation/i);
  const off = mval(/^Irradiance Time Offset/i); if (Number.isFinite(off)) meta.irradianceTimeOffsetH = off;
  const hi = lines.findIndex((l) => /^time\(UTC\)\s*,/i.test(l.trim()));
  if (hi < 0) {
    if (lines.some((l) => /\bG\(i\)|\bGb\(i\)/.test(l))) throw new Error(t('Bu PVGIS saatlik seri dosyası eğik düzlem (G(i)) ışınımı içeriyor; yatay düzlem TMY (G(h), Gb(n), Gd(h)) gerekli'));
    throw new Error(t('PVGIS TMY: "time(UTC)" başlığı yok'));
  }
  const head = lines[hi].split(',').map((s) => s.trim());
  const recs = [];
  for (let i = hi + 1; i < lines.length; i++) {
    const c = lines[i].split(',');
    if (!/^\d{8}:\d{4}$/.test((c[0] || '').trim())) { if (recs.length) break; continue; }
    const r = {}; head.forEach((h, j) => { r[h] = c[j]; }); recs.push(r);
  }
  // ay → yıl tablosu (bilgi)
  const mi = lines.findIndex((l) => /^month\s*,\s*year/i.test(l.trim()));
  if (mi >= 0) { meta.monthYears = []; for (let i = mi + 1; i < hi; i++) { const m = /^(\d+)\s*,\s*(\d{4})/.exec(lines[i].trim()); if (m) meta.monthYears.push([+m[1], +m[2]]); } }
  meta.name = opts.name || `PVGIS TMY ${Number.isFinite(meta.lat) ? meta.lat.toFixed(3) : '?'}, ${Number.isFinite(meta.lon) ? meta.lon.toFixed(3) : '?'}`;
  return pvgisRecords(recs, meta, opts);
}

/** PVGIS TMY JSON okuyucu (outputformat=json) */
export function parsePvgisTmyJson(textOrObj, opts = {}) {
  const j = typeof textOrObj === 'string' ? JSON.parse(textOrObj) : textOrObj;
  const recs = j?.outputs?.tmy_hourly;
  if (!Array.isArray(recs)) throw new Error(t('PVGIS JSON: outputs.tmy_hourly yok'));
  const loc = j?.inputs?.location || {};
  const meta = { lat: +loc.latitude, lon: +loc.longitude, elev: +loc.elevation };
  if (loc.irradiance_time_offset != null && Number.isFinite(+loc.irradiance_time_offset)) meta.irradianceTimeOffsetH = +loc.irradiance_time_offset;
  if (Array.isArray(j?.outputs?.months_selected)) meta.monthYears = j.outputs.months_selected.map((m) => [+m.month, +m.year]);
  meta.name = opts.name || `PVGIS TMY ${meta.lat}, ${meta.lon}`;
  return pvgisRecords(recs, meta, opts);
}

// ------------------------------------------------------------------ genel CSV
const fold = (s) => String(s).toLowerCase().replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/İ/g, 'i');
const keyOf = (s) => fold(s).replace(/\s+/g, '').replace(/[[(](w\/m2|w\/m²|wh\/m2|°c|degc|c|m\/s|%|pa|hpa|mbar|-)[\])]$/, '').replace(/[_\-.]/g, '');
/** Sütun eş anlamlıları (keyOf uygulanmış biçim) */
export const CSV_ALIASES = Object.freeze({
  time: ['time', 'timestamp', 'datetime', 'zaman', 'tarihsaat', 'time(utc)', 'utc', 'date/time', 'zamandamgasi'],
  date: ['date', 'tarih', 'gun'],
  hour: ['hour', 'saat', 'hr'],
  ghi: ['ghi', 'g(h)', 'gh', 'global', 'globalhorizontal', 'kuresel', 'kureselisinim', 'yataykuresel', 'ghiwm2'],
  dni: ['dni', 'gb(n)', 'bn', 'directnormal', 'direktnormal', 'dniwm2'],
  dhi: ['dhi', 'gd(h)', 'dh', 'diffuse', 'diffusehorizontal', 'yaygin', 'yayginisinim', 'dhiwm2'],
  tAir: ['tair', 'tempair', 'temp', 't2m', 'ta', 'tamb', 'sicaklik', 'temperature', 'drybulb', 'havasicakligi'],
  ws: ['windspeed', 'ws', 'ws10m', 'wind', 'ruzgar', 'ruzgarhizi'],
  rh: ['rh', 'relativehumidity', 'nem', 'bagilnem'],
  pressure: ['pressure', 'sp', 'basinc', 'p', 'airpressure'],
  albedo: ['albedo'],
});

/** CSV satırı → alanlar; tırnak içindeki ayraç bölmez ("1,234.5"), çift tırnak "" tek tırnaktır. Alanın ortasındaki tırnak düz karakterdir. */
export function splitCsvLine(line, sep) {
  if (!line.includes('"')) return line.split(sep).map((s) => s.trim());
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"' && q) { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else if (c === '"' && !cur.trim()) { q = true; cur = ''; } else if (c === sep && !q) { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  out.push(cur.trim());
  return out;
}
function detectSep(lines) {
  const sample = lines.slice(0, 20).join('\n');
  const cnt = (ch) => (sample.match(new RegExp(ch === '\t' ? '\t' : `\\${ch}`, 'g')) || []).length;
  const c = { ';': cnt(';'), '\t': cnt('\t'), ',': cnt(',') };
  // ondalık virgüllü çok sütunda ("0,5;20,5;3,1") virgül sayısı ayracı geçer: her satırda bulunan ; / sekme ayraçtır
  for (const ch of [';', '\t']) if (lines.length > 1 && lines.slice(0, 20).every((l) => l.includes(ch))) return ch;
  if (c['\t'] >= c[';'] && c['\t'] >= c[','] && c['\t'] > 0) return '\t';
  if (c[';'] >= c[','] && c[';'] > 0) return ';';
  return ',';
}

/**
 * Zaman metni → UTC ms. Dilim içermeyen metin tz (saat) yerel saatinde sayılır.
 * Desteklenen: ISO 8601 ("2023-01-01 00:00", "2023-01-01T00:00:00Z", "+03:00"), "01.01.2023 00:00", "1/1/2023 0:00" (G/A/Y),
 * "20230101:0010" (PVGIS), sayı (Unix saniyesi > 1e9).
 */
export function parseTimeStamp(s, tz = 0, dayFirst = null) {
  const x = String(s ?? '').trim();
  if (!x) return NaN;
  if (/^\d{9,11}(\.\d+)?$/.test(x)) return +x * 1000;
  let m = /^(\d{4})(\d{2})(\d{2}):(\d{2})(\d{2})$/.exec(x);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(x);
  let y, mo, d, h = 0, mi = 0, se = 0, off = null;
  if (m) {
    [y, mo, d] = [+m[1], +m[2], +m[3]]; h = +(m[4] || 0); mi = +(m[5] || 0); se = +(m[6] || 0);
    if (m[7]) off = m[7].toUpperCase() === 'Z' ? 0 : (m[7][0] === '-' ? -1 : 1) * (+m[7].slice(1, 3) + +m[7].replace(':', '').slice(3, 5) / 60);
  } else {
    m = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AP])M)?)?$/i.exec(x);
    if (!m) return NaN;
    // nokta / tire: G.A.Y (TR, AB); eğik çizgi: dosya düzeyinde dayFirst (slashDayFirst), verilmemişse A/G/Y (ABD) — ilk alan 12'den büyükse G/A/Y
    const dmy = m[2] !== '/' || (dayFirst ?? +m[1] > 12);
    if (dmy) { d = +m[1]; mo = +m[3]; } else { mo = +m[1]; d = +m[3]; }
    y = +m[4]; h = +(m[5] || 0); mi = +(m[6] || 0); se = +(m[7] || 0);
    if (m[8]) { if (h < 1 || h > 12) return NaN; h = (h % 12) + (m[8].toUpperCase() === 'P' ? 12 : 0); }
  }
  // geçersiz ay / gün (ör. 13. ay, 31 Şubat) sessizce sonraki aya kaymasın
  if (!(mo >= 1 && mo <= 12) || !(d >= 1 && d <= new Date(Date.UTC(y, mo, 0)).getUTCDate()) || h > 24 || mi > 59 || se > 59) return NaN;
  const base = Date.UTC(y, mo - 1, d, h, mi, se);
  return base - (off != null ? off : tz) * HOUR;
}

/**
 * Eğik çizgili tarihlerin sırası DOSYA düzeyinde: G/A/Y mi A/G/Y mi. Satır satır karar verilirse G/A/Y dosyada ayın 1–12'si
 * ay/gün yer değiştirerek okunur ve güneş konumu yanlış olur. Kural: ilk alanda 12'den büyük değer → G/A/Y; ikincide → A/G/Y;
 * ikisi de yoksa satırlar boyunca daha sık değişen alan gündür.
 * @param {Iterable<string>} values @returns {{dayFirst: boolean|null, ambiguous: boolean}} dayFirst null: eğik çizgili tarih yok ya da belirsiz
 */
export function slashDayFirst(values) {
  let n = 0, ca = 0, cb = 0, pa = null, pb = null;
  for (const v of values) {
    const m = /^\s*(\d{1,2})\/(\d{1,2})\/\d{4}\b/.exec(String(v ?? ''));
    if (!m) continue;
    const a = +m[1], b = +m[2];
    if (a > 12) return { dayFirst: true, ambiguous: false };
    if (b > 12) return { dayFirst: false, ambiguous: false };
    if (n) { if (a !== pa) ca++; if (b !== pb) cb++; }
    pa = a; pb = b; n++;
  }
  if (!n) return { dayFirst: null, ambiguous: false };
  if (ca !== cb) return { dayFirst: ca > cb, ambiguous: false };
  return { dayFirst: null, ambiguous: true };
}

/**
 * Saat sütunu → ondalık saat: "10", "10.5", "10,5", "10:00", "10:30:15", "24:00". Geçersizse NaN.
 */
export function parseClock(x) {
  const s = String(x ?? '').trim();
  if (!s) return NaN;
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(s);
  if (m) {
    const h = +m[1], mi = +m[2], se = +(m[3] || 0);
    if (h > 24 || mi > 59 || se > 59) return NaN;
    return h + mi / 60 + se / 3600;
  }
  const v = fnum(s.replace(',', '.'));
  return Number.isFinite(v) && v >= 0 && v <= 24 ? v : NaN;
}

/**
 * Genel CSV okuyucu.
 * @param {string} text
 * @param {{lat?:number, lon?:number, elev?:number, tz?:number, name?:string, year?:number, stepMin?:number,
 *          stamp?:'start'|'center'|'end'|'instant', map?:Record<string,string>, units?:'W'|'kW'}} [opts]
 *   stamp: zaman etiketinin aralıktaki yeri (varsayılan 'start' → güneş konumu aralık ortasında hesaplanır)
 *   map: {ghi:'Sütun adı', …} elle sütun eşlemesi; time sütunu yoksa year/stepMin ile ardışık seri kurulur
 */
export function parseWeatherCsv(text, opts = {}) {
  const lines = String(text ?? '').replace(/^﻿/, '').split(/\r\n|\r|\n/).filter((l) => l.trim() && !/^\s*#/.test(l));
  if (!lines.length) throw new Error(t('CSV boş'));
  const sep = detectSep(lines);
  const split = (l) => splitCsvLine(l, sep);
  const cells = sep === ',' ? lines.slice(1, 30).flatMap(split) : [];
  const dc = sep === ',' ? cells.some((v) => /^-?\d+,\d+$/.test(v)) && !cells.some((v) => /^-?\d+\.\d+$/.test(v)) // tırnaklı ondalık virgül ("20,5")
    : lines.slice(1, 30).some((l) => /\d,\d/.test(l));
  // başlık: sayısal olmayan alan içeren ilk satır (ardından sayısal veri gelir)
  let hi = -1;
  for (let i = 0; i < Math.min(lines.length - 1, 40); i++) {
    const c = split(lines[i]);
    const isHead = c.length >= 1 && c.some((v) => /[a-zçğıöşü]/i.test(v)) && !c.slice(1).some((v) => Number.isFinite(fnum(v, dc)) && v !== '');
    if (isHead) { hi = i; break; }
  }
  if (hi < 0) throw new Error(t('CSV başlık satırı bulunamadı (sütun adları gerekli: ör. time, ghi, dni, dhi, temp_air)'));
  const head = split(lines[hi]);
  if (head.some((h) => /^G\(i\)$|^Gb\(i\)$/.test(h))) throw new Error(t('Dosya eğik düzlem (G(i)) ışınımı içeriyor; yatay düzlem GHI (ve varsa DNI/DHI) gerekli'));
  const keys = head.map(keyOf);
  const col = {};
  for (const [k, al] of Object.entries(CSV_ALIASES)) {
    const want = opts.map?.[k];
    const j = want != null ? head.findIndex((h) => h === want || keyOf(h) === keyOf(want)) : keys.findIndex((h) => al.includes(h));
    if (j >= 0) col[k] = j;
  }
  const tz = Number.isFinite(+opts.tz) ? +opts.tz : 0;
  const stamp = opts.stamp || 'start';
  const rows = [];
  for (let i = hi + 1; i < lines.length; i++) { const c = split(lines[i]); if (c.length >= 1 && c.some((v) => v !== '')) rows.push(c); }
  const n = rows.length;
  if (!n) throw new Error(t('CSV veri satırı yok'));
  const w = { source: 'csv', meta: { name: opts.name || t('Kullanıcı CSV iklim verisi'), lat: +opts.lat, lon: +opts.lon, elev: Number.isFinite(+opts.elev) ? +opts.elev : null, tz, format: 'CSV', columns: Object.fromEntries(Object.entries(col).map(([k, j]) => [k, head[j]])) }, n, stepMin: 60, stamp, t: new Float64Array(n), warnings: [] };
  for (const k of COLS) w[k] = blank(n);
  // zaman
  if (col.time != null || col.date != null) {
    let dF = slashDayFirst(rows.map((c) => c[col.time]));
    if (dF.dayFirst == null && !dF.ambiguous && col.date != null) dF = slashDayFirst(rows.map((c) => c[col.date]));
    const dayFirst = dF.dayFirst;
    if (dF.ambiguous) w.warnings.push(t('Tarih sırası belirsiz (gün/ay): ay/gün/yıl kabul edildi — GG.AA.YYYY ya da YYYY-AA-GG biçimini kullanın'));
    for (let i = 0; i < n; i++) {
      const c = rows[i];
      let ms, what = c[col.time ?? col.date];
      if (col.time != null) {
        ms = parseTimeStamp(c[col.time], tz, dayFirst);
        // ayrı "Date" + "Time" sütunları: Time yalnız saatse ("10:00") tarihle birleştirilir
        if (!Number.isFinite(ms) && col.date != null && col.date !== col.time) {
          const h = parseClock(c[col.time]), d0 = parseTimeStamp(c[col.date], tz, dayFirst);
          if (Number.isFinite(h) && Number.isFinite(d0)) ms = d0 + h * HOUR;
          what = `${c[col.date]} ${c[col.time]}`;
        }
      } else {
        ms = parseTimeStamp(c[col.date], tz, dayFirst);
        if (col.hour != null) {
          const raw = c[col.hour], h = parseClock(raw);
          if (Number.isFinite(h)) ms += h * HOUR;
          else if (String(raw ?? '').trim() !== '') throw new Error(t('CSV satır {v}: saat okunamadı: "{raw}" (sayı ya da SS:DD bekleniyor)', { v: hi + 2 + i, raw }));
        }
      }
      if (!Number.isFinite(ms)) throw new Error(t('CSV satır {v}: zaman okunamadı: "{what}"', { v: hi + 2 + i, what }));
      w.t[i] = ms;
    }
    // zaman damgaları kesin artan olmalı: yinelenen / geri giden damga sessizce yanlış güneş konumu üretir
    let bad = 0, first = -1;
    for (let i = 1; i < n; i++) if (!(w.t[i] > w.t[i - 1])) { bad++; if (first < 0) first = i; }
    if (bad) {
      const msg = t('CSV satır {v}: zaman damgası öncekinden büyük değil ({bad} satırda yinelenen ya da geri giden zaman)', { v: hi + 2 + first, bad });
      if (bad * 2 >= n - 1) throw new Error(t('{msg} — tarih/saat sütunları doğru okunamıyor', { msg }));
      w.warnings.push(msg);
    }
    if (n > 1) {
      const diffs = [];
      for (let i = 1; i < Math.min(n, 50); i++) diffs.push(w.t[i] - w.t[i - 1]);
      diffs.sort((a, b) => a - b);
      const d = diffs[Math.floor(diffs.length / 2)] / MIN;
      if (d > 0 && d <= 24 * 60) w.stepMin = d;
    }
    if (Number.isFinite(+opts.stepMin) && +opts.stepMin > 0) w.stepMin = +opts.stepMin;
  } else {
    const year = Number.isFinite(+opts.year) ? +opts.year : 2023;
    w.stepMin = Number.isFinite(+opts.stepMin) && +opts.stepMin > 0 ? +opts.stepMin : 60;
    const t0 = Date.UTC(year, 0, 1) - tz * HOUR;
    for (let i = 0; i < n; i++) w.t[i] = t0 + i * w.stepMin * MIN;
    w.warnings.push(t('Zaman sütunu yok: {year} yılı 1 Ocak 00:00\'dan (UTC{v}{tz}) {stepMin} dk adımla ardışık kabul edildi', { year, v: tz >= 0 ? '+' : '', tz, stepMin: w.stepMin }));
  }
  const shift = stamp === 'start' ? w.stepMin / 2 : stamp === 'end' ? -w.stepMin / 2 : 0;
  if (shift) for (let i = 0; i < n; i++) w.t[i] += shift * MIN;
  const scale = opts.units === 'kW' ? 1000 : 1;
  for (const k of COLS) {
    if (col[k] == null) continue;
    const j = col[k], a = w[k];
    for (let i = 0; i < n; i++) a[i] = fnum(rows[i][j], dc);
    if (['ghi', 'dni', 'dhi'].includes(k) && scale !== 1) for (let i = 0; i < n; i++) a[i] *= scale;
  }
  // basınç Pa verilmişse hPa'ya
  if (col.pressure != null) { const p = w.pressure; let s = 0, c = 0; for (let i = 0; i < n; i++) if (Number.isFinite(p[i])) { s += p[i]; c++; } if (c && s / c > 20000) for (let i = 0; i < n; i++) p[i] /= 100; }
  // albedo yüzde verilmişse
  if (col.albedo != null) { const a = w.albedo; let mx = 0; for (let i = 0; i < n; i++) if (a[i] > mx) mx = a[i]; if (mx > 1.5) for (let i = 0; i < n; i++) a[i] /= 100; }
  if (!Number.isFinite(w.meta.lat) || !Number.isFinite(w.meta.lon)) w.warnings.push(t('Enlem/boylam verilmedi — transpozisyondan önce girilmeli'));
  if (col.time == null && col.date == null) w.meta.year = Number.isFinite(+opts.year) ? +opts.year : 2023;
  return finish(w);
}

// ------------------------------------------------------------------ ortak giriş
/** Biçim tanıma: 'epw' | 'pvgis-csv' | 'pvgis-json' | 'csv' */
export function detectWeatherFormat(text, name = '') {
  const s = String(text ?? '').replace(/^﻿/, '').trimStart();
  if (/\.epw$/i.test(name) || /^LOCATION\s*,/i.test(s)) return 'epw';
  if (s[0] === '{') return 'pvgis-json';
  if (/^Latitude \(decimal degrees\)/im.test(s) && /^time\(UTC\)\s*,/im.test(s)) return 'pvgis-csv';
  if (/^time\(UTC\)\s*,\s*T2m/im.test(s)) return 'pvgis-csv';
  return 'csv';
}

/**
 * İklim dosyası okuyucu (biçimi kendisi tanır).
 * @param {string} text @param {string} [name] dosya adı @param {object} [opts] okuyucuya geçer; lat/lon/tz dosyadakini ezmez
 *   (yalnız CSV ve dilimsiz PVGIS için kullanılır), override:true verilirse ezer.
 */
export function parseWeather(text, name = '', opts = {}) {
  const fmt = opts.format || detectWeatherFormat(text, name);
  let w;
  if (fmt === 'epw') w = parseEpw(text, opts);
  else if (fmt === 'pvgis-json') w = parsePvgisTmyJson(text, opts);
  else if (fmt === 'pvgis-csv') w = parsePvgisTmyCsv(text, opts);
  else w = parseWeatherCsv(text, opts);
  if (opts.override) for (const k of ['lat', 'lon', 'elev']) if (Number.isFinite(+opts[k])) w.meta[k] = +opts[k];
  if (name) w.meta.file = String(name).split(/[\\/]/).pop();
  return w;
}

// ------------------------------------------------------------------ özet ve saklama
/**
 * Yıllık / aylık özet. Aylar yerel standart saatle (meta.tz) gruplanır.
 * @returns {{n, stepMin, H_ghi, H_dni, H_dhi, tMean, tMin, tMax, wsMean, monthly:{H_ghi:number[], H_dhi:number[], tMean:number[]}, coverage:number}}
 *   H_* kWh/m² (bileşen dosyada hiç yoksa NaN)
 */
export function weatherSummary(w) {
  const h = (w.stepMin || 60) / 60 / 1000, tz = Number.isFinite(w.meta?.tz) ? w.meta.tz : 0;
  const mG = new Array(12).fill(0), mD = new Array(12).fill(0), mT = new Array(12).fill(0), mC = new Array(12).fill(0);
  let G = 0, B = 0, D = 0, nb = 0, nd = 0, ts = 0, tc = 0, tMin = Infinity, tMax = -Infinity, ws = 0, wc = 0, ok = 0;
  for (let i = 0; i < w.n; i++) {
    const mo = new Date(w.t[i] + tz * HOUR).getUTCMonth();
    const g = w.ghi?.[i], b = w.dni?.[i], d = w.dhi?.[i], t = w.tAir?.[i], v = w.ws?.[i];
    if (Number.isFinite(g)) { G += g * h; mG[mo] += g * h; ok++; }
    if (Number.isFinite(b)) { B += b * h; nb++; }
    if (Number.isFinite(d)) { D += d * h; mD[mo] += d * h; nd++; }
    if (Number.isFinite(t)) { ts += t; tc++; mT[mo] += t; mC[mo]++; if (t < tMin) tMin = t; if (t > tMax) tMax = t; }
    if (Number.isFinite(v)) { ws += v; wc++; }
  }
  return {
    n: w.n, stepMin: w.stepMin, H_ghi: ok ? G : NaN, H_dni: nb ? B : NaN, H_dhi: nd ? D : NaN, tMean: tc ? ts / tc : NaN, tMin: tc ? tMin : NaN, tMax: tc ? tMax : NaN, wsMean: wc ? ws / wc : NaN,
    monthly: { H_ghi: mG, H_dhi: mD, tMean: mT.map((s, k) => (mC[k] ? s / mC[k] : NaN)) }, coverage: w.n ? ok / w.n : 0,
  };
}

/**
 * .vcad içinde saklamak için sıkı düz nesne: ışınım/sıcaklık ×10 tamsayı (0,1 çözünürlük), eksik = null.
 * Zaman düzenliyse yalnız t0 + adım; değilse dakika farkları.
 */
export function packWeather(w) {
  const cols = {};
  for (const k of COLS) {
    const a = w[k]; if (!a) continue;
    let any = false; const arr = new Array(w.n);
    const sc = k === 'albedo' ? 1000 : 10;
    for (let i = 0; i < w.n; i++) { const v = a[i]; if (Number.isFinite(v)) { arr[i] = Math.round(v * sc); any = true; } else arr[i] = null; }
    if (any) cols[k] = arr;
  }
  const step = (w.stepMin || 60) * MIN;
  let regular = true;
  for (let i = 1; i < w.n; i++) if (Math.abs(w.t[i] - w.t[i - 1] - step) > 1000) { regular = false; break; }
  const t = regular ? null : Array.from(w.t, (v) => Math.round((v - w.t[0]) / MIN));
  return { v: 1, source: w.source, meta: w.meta, n: w.n, stepMin: w.stepMin, stamp: w.stamp, t0: w.n ? w.t[0] : 0, t, cols, warnings: w.warnings || [] };
}

/** packWeather tersi */
export function unpackWeather(o) {
  if (!o || o.v !== 1 || !Number.isFinite(o.n)) throw new Error(t('Saklanan iklim verisi okunamadı'));
  const n = o.n, ts = new Float64Array(n), step = (o.stepMin || 60) * MIN;
  for (let i = 0; i < n; i++) ts[i] = o.t ? o.t0 + o.t[i] * MIN : o.t0 + i * step;
  const w = { source: o.source, meta: { ...(o.meta || {}) }, n, stepMin: o.stepMin || 60, stamp: o.stamp, t: ts, warnings: [...(o.warnings || [])] };
  for (const k of COLS) {
    const a = o.cols?.[k], sc = k === 'albedo' ? 1000 : 10;
    const f = blank(n);
    if (Array.isArray(a)) for (let i = 0; i < n; i++) if (a[i] != null) f[i] = a[i] / sc;
    w[k] = f;
  }
  return w;
}
