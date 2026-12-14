// Yol yüzeyi r-tablosu (indirgenmiş parıltı katsayısı) veri modeli, içe aktarma ve enterpolasyon — saf modül, DOM yok.
//
// Kaynak kavramlar: prEN 13201-3:2026 §5.3 (r-tablosu), §5.3.2 (enterpolasyon ve tablo dışı), Ek A; CIE 144:2001
// (yol yüzeyi yansıma özellikleri, q0 / S1 / S2); CIE 140:2019 (hesap yöntemi). Standart metinleri ve CIE r-tabloları
// (R1–R4, C1–C2, N1–N4) TELİFLİDİR: bu modül tablo DAĞITMAZ (plan §6 K-Y1 "a + c"). Tabloyu kullanıcı kendi lisanslı
// nüshasından içe aktarır; tablo yoksa yalnız C/P (aydınlık düzeyi) sınıfları hesaplanabilir (road-ext).
//
// Tanımlar (CIE 144):
//   q(β, γ)  parıltı katsayısı  L = q·E  [cd·m⁻²·lx⁻¹]
//   r(β, γ) = q(β, γ)·cos³γ      indirgenmiş parıltı katsayısı; tablolar genelde r·10⁴ olarak yazılır (olcek = 1e-4)
//   β        ışığın geliş düzlemi ile gözlem düzlemi arasındaki açı [°], 0…180 (simetrik tablo)
//   tanγ     ışığın geliş açısının (dikeyle) tanjantı, 0…12
//   q0 = (1/Ω0)·∫Ω0 q dω   ortalama parıltı katsayısı (Ω0: tablonun kapsadığı geliş yönleri katı açısı)
//        dω = sinγ dγ dβ ve q = r/cos³γ olduğundan  q dω = r · t dt dβ  (t = tanγ) → integral doğrudan tablodan alınır.
//   S1 = r(0, 2) / r(0, 0)         ayna yansıması (parlaklık) göstergesi
//   S2 = q0 / r(0, 0)
//
// Enterpolasyon: β ve tanγ eksenlerinde ikili doğrusal (düğümlerde birebir, iki düğüm arasında doğrusal).
// q0 integralinde q = r/cos³γ düğümler arasında doğrusal alınır ve kapalı biçimde integrallenir — Lambert tablosu
// için tamdır (tests/road-rtable.test.js, %0,5 ölçütü).
//
// tanγ > son eksen değeri (ör. 12) kuralı: varsayılan 'zero' (r = 0, katkı yok). prEN 13201-3:2026 §5.3.2'deki
// kesin ifade **doğrulanmalı**; 'clamp' (son satır) ve 'error' (hata) seçenekleri de vardır.
// Boş hücre (CIE tablolarında büyük β / büyük tanγ köşesi): null saklanır, enterpolasyon ve q0'da 0 sayılır.
//
// Belge: docs/features/road-rtable.md   Şema: src/road/rtable-schema.json   Test: tests/road-rtable.test.js
import { t } from '../i18n.js';

export const FORMAT = 'voltcad-rtable/1';

/** CIE/EN 13201-3 r-tablosu eksenleri (yalnız eksen tanımı; tablo DEĞERLERİ dağıtılmaz) */
export const CIE_BETA = Object.freeze([0, 2, 5, 10, 15, 20, 25, 30, 35, 40, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180]);
export const CIE_TANG = Object.freeze([0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2,
  2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10, 10.5, 11, 11.5, 12]);

/** Tablo değerlerinin varsayılan ölçeği: değerler r·10⁴ olarak yazılır */
export const DEFAULT_SCALE = 1e-4;

/** Tablo dışı tanγ kuralları */
export const OUT_OF_RANGE = Object.freeze(['zero', 'clamp', 'error']);

/**
 * S1'e göre sınıf eşikleri (CIE 144 / CIE 66 R ve C serileri). Eşikler **doğrulanmalı** (kullanıcı kendi nüshasıyla).
 * Standart q0 değerleri bilgi amaçlıdır; hesapta tablonun kendi q0'ı (ya da kullanıcının beyan ettiği q0) kullanılır.
 */
export const CLASS_LIMITS = Object.freeze({
  R: Object.freeze([
    { cls: 'R1', min: 0, max: 0.42, q0: 0.10 },
    { cls: 'R2', min: 0.42, max: 0.85, q0: 0.07 },
    { cls: 'R3', min: 0.85, max: 1.35, q0: 0.07 },
    { cls: 'R4', min: 1.35, max: Infinity, q0: 0.08 },
  ]),
  C: Object.freeze([
    { cls: 'C1', min: 0, max: 0.4, q0: 0.10 },
    { cls: 'C2', min: 0.4, max: Infinity, q0: 0.07 },
  ]),
});

/** Doğrulama/içe aktarma hatası. code makine için, message arayüz dilinde. */
export class RtableError extends Error {
  constructor(code, message, info = {}) {
    super(message);
    this.name = 'RtableError';
    this.code = code;
    Object.assign(this, info);
  }
}

/**
 * "Düşmüş satır/sütun" eşiği: eksen CIE ekseninin KESİN alt kümesiyse ve CIE ekseninin en az bu oranı kadar değer
 * içeriyorsa (uç değerler dahil hangi değerler eksik olursa olsun) tablo bozuk sayılır. Daha seyrek, kendi ızgarası
 * olan tablolar (ör. [0, 1, 3, 6, 12]) kabul edilir. Bilerek kesilmiş tablo için opts.allowSubsetAxes = true.
 */
const SUBSET_MIN_RATIO = 0.5;
/** İçe aktarılmış (modele girmiş) tabloyu yeniden doğrularken: alt küme denetimi içe aktarma kapısıdır, burada tekrarlanmaz */
const REVALIDATE = Object.freeze({ allowSubsetAxes: true });
const fail = (code, message, info) => { throw new RtableError(code, message, info); };
const DEG = Math.PI / 180;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const sameAxis = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
const isSubsetOf = (a, ref) => a.every((v) => ref.some((x) => Math.abs(x - v) < 1e-9));

// ------------------------------------------------------------------ doğrulama

/**
 * Tablo nesnesini doğrular ve normalleştirilmiş KOPYASINI döndürür. Hata varsa RtableError fırlatır.
 * Biçim (rtable-schema.json): { format, ad, kaynak?, olcek, q0Beyan?, beta[], tanGamma[], r[tanGamma][beta], dogrulandi, not? }
 * Eksen kuralları: kesin artan; beta 0…180; tanGamma 0'dan başlar, ≥ 0. Değerler sayı (≥ 0) ya da null (boş hücre).
 * "Eksik satır/sütun" denetimi: eksen CIE ekseninin kesin alt kümesi ve CIE ekseninin en az %50'si kadar değer içeriyorsa
 * (iç satır, son satır tanγ = 12 ya da son sütun β = 180 düşmüş olabilir) hata; eksik değerler listelenir.
 * Daha seyrek, kendi ızgarası olan tablolar kabul edilir (özette uyarı). opts.allowSubsetAxes = true bu denetimi kapatır.
 * İsteğe bağlı uyarilar[] (içe aktarma uyarıları, metin) korunur ve summarize() uyarılarına eklenir.
 */
export function validateTable(input, opts = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('E_TYPE', t('r-tablosu bir nesne olmalı'));
  if (input.format != null && input.format !== FORMAT) {
    fail('E_FORMAT', t('Desteklenmeyen r-tablosu biçimi: {f} (beklenen {e})', { f: String(input.format), e: FORMAT }));
  }
  const beta = input.beta, tg = input.tanGamma, r = input.r;
  if (!Array.isArray(beta) || !Array.isArray(tg) || !Array.isArray(r)) {
    fail('E_FIELDS', t('r-tablosunda beta, tanGamma ve r alanları zorunlu'));
  }
  checkAxis(beta, 'beta', 0, 180);
  checkAxis(tg, 'tanGamma', 0, Infinity);
  if (Math.abs(tg[0]) > 1e-12) fail('E_TANG0', t('tanγ ekseni 0 ile başlamalı (ilk satır eksik)'));
  if (!opts.allowSubsetAxes) {
    const missT = missingOf(tg, CIE_TANG);
    if (missT) fail('E_MISSING_ROW', t('Eksik satır: tanγ = {v}', { v: missT.join(', ') }), { missing: missT });
    const missB = missingOf(beta, CIE_BETA);
    if (missB) fail('E_MISSING_COL', t('Eksik sütun: β = {v}°', { v: missB.join(', ') }), { missing: missB });
  }
  if (r.length !== tg.length) {
    fail('E_ROWS', t('Satır sayısı tanγ ekseniyle uyuşmuyor ({n} / {m})', { n: r.length, m: tg.length }));
  }
  const rows = r.map((row, i) => {
    if (!Array.isArray(row) || row.length !== beta.length) {
      fail('E_ROW_LEN', t('{i}. satırda hücre sayısı β ekseniyle uyuşmuyor ({n} / {m})',
        { i: i + 1, n: Array.isArray(row) ? row.length : 0, m: beta.length }), { row: i });
    }
    return row.map((v, j) => {
      if (v === null) return null;
      if (!isNum(v)) fail('E_CELL', t('Sayı olmayan hücre: satır {i}, sütun {j}', { i: i + 1, j: j + 1 }), { row: i, col: j });
      if (v < 0) fail('E_NEG', t('Negatif değer: satır {i}, sütun {j}', { i: i + 1, j: j + 1 }), { row: i, col: j });
      return v;
    });
  });
  if (!isNum(rows[0][0]) || rows[0][0] <= 0) fail('E_R00', t('r(0, 0) pozitif bir sayı olmalı'));
  const olcek = input.olcek == null ? DEFAULT_SCALE : input.olcek;
  if (!isNum(olcek) || olcek <= 0) fail('E_SCALE', t('Ölçek pozitif bir sayı olmalı'));
  const q0Beyan = input.q0Beyan == null ? null : input.q0Beyan;
  if (q0Beyan !== null && (!isNum(q0Beyan) || q0Beyan <= 0)) fail('E_Q0', t('Beyan edilen q0 pozitif bir sayı olmalı'));
  return {
    format: FORMAT,
    ad: input.ad == null ? '' : String(input.ad),
    kaynak: input.kaynak == null ? '' : String(input.kaynak),
    olcek,
    q0Beyan,
    beta: beta.slice(),
    tanGamma: tg.slice(),
    r: rows,
    // Kullanıcı tablosu: değerleri kullanıcı kendi nüshasıyla doğrulamadıkça false
    dogrulandi: input.dogrulandi === true,
    not: input.not == null ? '' : String(input.not),
    uyarilar: Array.isArray(input.uyarilar) ? input.uyarilar.filter((u) => typeof u === 'string') : [],
  };
}

/** Eksen CIE ekseninin kesin alt kümesi ve yeterince "yakın" ise eksik değerleri (uçlar dahil), değilse null döner. */
function missingOf(ax, ref) {
  if (sameAxis(ax, ref) || !isSubsetOf(ax, ref) || ax.length < Math.ceil(ref.length * SUBSET_MIN_RATIO)) return null;
  return ref.filter((v) => !ax.some((x) => Math.abs(x - v) < 1e-9));
}

function checkAxis(ax, name, lo, hi) {
  if (ax.length < 2) fail('E_AXIS_LEN', t('{a} ekseninde en az iki değer olmalı', { a: name }));
  for (let i = 0; i < ax.length; i++) {
    const v = ax[i];
    if (!isNum(v)) fail('E_AXIS_NUM', t('{a} ekseninde sayı olmayan değer ({i}. sıra)', { a: name, i: i + 1 }));
    if (v < lo - 1e-12 || v > hi + 1e-12) {
      fail('E_AXIS_RANGE', t('{a} ekseni değeri aralık dışında: {v}', { a: name, v }));
    }
    if (i > 0 && !(v > ax[i - 1])) fail('E_AXIS_ORDER', t('{a} ekseni kesin artan olmalı ({i}. sıra)', { a: name, i: i + 1 }));
  }
}

// ------------------------------------------------------------------ CSV içe/dışa aktarma

function splitLine(line, delim) {
  // Basit CSV: tırnak içindeki ayırıcıyı korur ("" kaçışı)
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function detectDelim(lines) {
  const sample = lines.slice(0, 5).join('\n');
  const count = (ch) => sample.split(ch).length - 1;
  if (count('\t') > 0) return '\t';
  if (count(';') > 0) return ';';
  return ',';
}

/** Hücre metnini sayıya çevirir: '' / '-' / '–' → null (boş hücre). Metin hücre → NaN. */
function parseCell(s, decimalComma) {
  const v = s.trim();
  if (v === '' || v === '-' || v === '–' || v === '—') return null;
  const norm = decimalComma ? v.replace(',', '.') : v;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(norm)) return NaN;
  return Number(norm);
}

const META_KEYS = {
  ad: 'ad', name: 'ad', tablo: 'ad', table: 'ad',
  kaynak: 'kaynak', source: 'kaynak',
  olcek: 'olcek', ölçek: 'olcek', scale: 'olcek',
  q0: 'q0Beyan', q0beyan: 'q0Beyan',
  not: 'not', note: 'not',
};

/**
 * CSV metnini r-tablosuna çevirir (validateTable'dan geçmiş nesne döner; hata → RtableError).
 * Düzen: ilk veri satırı başlıktır. İlk hücre etiket (ör. "tanγ\β"), kalanlar β değerleri (°). Sonraki her satır:
 * tanγ, r değerleri (varsayılan r·10⁴). Düzen önce ilk hücre etiketinden okunur: tanγ (tan/γ/gamma) β'dan (β/beta)
 * önce geliyorsa normal ("tanγ\β"), β önce geliyorsa DEVRİK ("β\tanγ": satırlar β, sütunlar tanγ). Etiket boş ya da
 * belirsizse başlığın en büyük değeri ≤ 12 ise devrik varsayılır ve tabloya uyarı eklenir. opts.transposed her şeyi ezer.
 * '#' ile başlayan satırlar yorumdur; "# anahtar: değer" biçimi üst veridir (ad, kaynak, olcek, q0, not).
 * Ayırıcı: virgül, noktalı virgül ya da sekme (kendiliğinden). Noktalı virgül/sekmede ondalık virgül kabul edilir.
 * Boş hücre ya da '-' → null. Metin hücre, negatif değer, eksik hücre/satır → hata.
 */
export function parseCSV(text, opts = {}) {
  if (typeof text !== 'string') fail('E_TYPE', t('CSV metni bekleniyordu'));
  const raw = text.replace(/^﻿/, '').split(/\r?\n/);
  const meta = {};
  const lines = [];
  for (let k = 0; k < raw.length; k++) {
    const s = raw[k].trim();
    if (!s) continue;
    if (s.startsWith('#')) {
      const m = /^#\s*([^:=]+?)\s*[:=]\s*(.*)$/.exec(s);
      if (m) {
        const key = META_KEYS[m[1].trim().toLowerCase()];
        if (key) meta[key] = m[2].trim();
      }
      continue;
    }
    lines.push({ s, n: k + 1 });
  }
  if (lines.length < 3) fail('E_CSV_SHORT', t('CSV çok kısa: başlık ve en az iki satır gerekli'));
  const delim = opts.delimiter || detectDelim(lines.map((l) => l.s));
  const decimalComma = delim !== ',';
  const rows = lines.map((l) => ({ cells: splitLine(l.s, delim), n: l.n }));
  // Satır sonundaki boş hücreleri (Excel'in eklediği fazladan ayırıcılar) başlık genişliğine göre kırp
  const head = rows[0].cells;
  while (head.length > 1 && head[head.length - 1] === '') head.pop();
  const width = head.length;
  if (width < 3) fail('E_CSV_HEAD', t('CSV başlığında en az iki eksen değeri olmalı'));
  const hdr = head.slice(1).map((s) => parseCell(s, decimalComma));
  hdr.forEach((v, j) => {
    if (v === null || !Number.isFinite(v)) {
      fail('E_CSV_HEAD', t('Başlıkta sayı olmayan eksen değeri: "{v}" (satır {n})', { v: head[j + 1], n: rows[0].n }));
    }
  });
  const colAxis = hdr;
  const rowAxis = [];
  const grid = [];
  for (let i = 1; i < rows.length; i++) {
    const { cells, n } = rows[i];
    while (cells.length > width && cells[cells.length - 1] === '') cells.pop();
    if (cells.length < width) {
      fail('E_ROW_LEN', t('Eksik hücre: satır {n} ({k} / {m} hücre)', { n, k: cells.length, m: width }), { line: n });
    }
    if (cells.length > width) {
      fail('E_ROW_LEN', t('Fazla hücre: satır {n} ({k} / {m} hücre)', { n, k: cells.length, m: width }), { line: n });
    }
    const a = parseCell(cells[0], decimalComma);
    if (a === null || !Number.isFinite(a)) {
      fail('E_AXIS_NUM', t('Satır başında sayı olmayan eksen değeri: "{v}" (satır {n})', { v: cells[0], n }), { line: n });
    }
    rowAxis.push(a);
    grid.push(cells.slice(1).map((c, j) => {
      const v = parseCell(c, decimalComma);
      if (Number.isNaN(v)) fail('E_CELL', t('Sayı olmayan hücre: "{v}" (satır {n}, sütun {j})', { v: c, n, j: j + 2 }), { line: n, col: j + 1 });
      if (v !== null && v < 0) fail('E_NEG', t('Negatif değer: {v} (satır {n}, sütun {j})', { v: c, n, j: j + 2 }), { line: n, col: j + 1 });
      return v;
    }));
  }
  const uyarilar = [];
  let transposed;
  if (opts.transposed != null) transposed = !!opts.transposed;
  else {
    const byLabel = layoutFromLabel(head[0]);
    if (byLabel != null) transposed = byLabel;
    else {
      transposed = Math.max(...colAxis) <= 12;
      uyarilar.push(transposed
        ? t('CSV düzeni başlık etiketinden anlaşılamadı; devrik (satırlar β, sütunlar tanγ) varsayıldı')
        : t('CSV düzeni başlık etiketinden anlaşılamadı; satırlar tanγ, sütunlar β varsayıldı'));
    }
  }
  let beta, tanGamma, r;
  if (!transposed) {
    beta = colAxis; tanGamma = rowAxis; r = grid;
  } else {
    beta = rowAxis; tanGamma = colAxis;
    r = tanGamma.map((_, i) => beta.map((__, j) => grid[j][i]));
  }
  const num = (v) => (v == null || v === '' ? undefined : parseCell(String(v), true));
  const obj = {
    format: FORMAT,
    ad: opts.ad ?? meta.ad ?? '',
    kaynak: opts.kaynak ?? meta.kaynak ?? '',
    olcek: opts.olcek ?? num(meta.olcek) ?? DEFAULT_SCALE,
    q0Beyan: opts.q0Beyan ?? num(meta.q0Beyan) ?? null,
    beta, tanGamma, r,
    dogrulandi: false,
    not: meta.not || '',
    uyarilar,
  };
  if (Number.isNaN(obj.olcek)) fail('E_SCALE', t('Ölçek pozitif bir sayı olmalı'));
  if (Number.isNaN(obj.q0Beyan)) fail('E_Q0', t('Beyan edilen q0 pozitif bir sayı olmalı'));
  return validateTable(obj, opts);
}

/**
 * Başlığın ilk hücresinden düzeni okur: false = normal (satırlar tanγ), true = devrik (satırlar β), null = belirsiz.
 * "tanγ\β", "tanG\beta" → false; "β\tanγ", "beta/tanG" → true. Yalnız biri adlandırılmışsa o, satır ekseni sayılır.
 */
export function layoutFromLabel(label) {
  const s = String(label ?? '').toLowerCase();
  const iT = s.search(/tan|γ|gamma/);
  const iB = s.search(/β|beta/);
  if (iT < 0 && iB < 0) return null;
  if (iB < 0) return false;
  if (iT < 0) return true;
  return iB < iT;
}

/** r-tablosunu CSV'ye yazar (satırlar tanγ, sütunlar β; ayırıcı virgül, ondalık nokta). Boş hücre → boş. */
export function toCSV(table) {
  const tb = validateTable(table, REVALIDATE);
  const out = [];
  if (tb.ad) out.push(`# ad: ${tb.ad}`);
  if (tb.kaynak) out.push(`# kaynak: ${tb.kaynak}`);
  out.push(`# olcek: ${tb.olcek}`);
  if (tb.q0Beyan != null) out.push(`# q0: ${tb.q0Beyan}`);
  out.push(['tanG\\beta', ...tb.beta].join(','));
  tb.tanGamma.forEach((g, i) => out.push([g, ...tb.r[i].map((v) => (v == null ? '' : v))].join(',')));
  return out.join('\n') + '\n';
}

/**
 * Metni (JSON ya da CSV) içe aktarır. Dosya adı ".json" ile bitiyorsa ya da metin '{' ile başlıyorsa JSON.
 * Dönen tablo her zaman dogrulandi:false'tur (kullanıcı ayrıca onaylar).
 */
export function importTable(text, { fileName = '', ...opts } = {}) {
  const s = String(text ?? '').replace(/^﻿/, '');
  const isJson = /\.json$/i.test(fileName) || s.trimStart().startsWith('{');
  if (isJson) {
    let obj;
    try { obj = JSON.parse(s); } catch (e) { fail('E_JSON', t('JSON okunamadı: {m}', { m: e.message })); }
    return { ...validateTable(obj, opts), dogrulandi: false };
  }
  return parseCSV(s, opts);
}

// ------------------------------------------------------------------ enterpolasyon

/** Eksende x'i çevreleyen [i, i+1] aralığı ve kesir (x eksen içinde varsayılır) */
function bracket(ax, x) {
  const n = ax.length;
  if (x <= ax[0]) return { i: 0, f: 0 };
  if (x >= ax[n - 1]) return { i: n - 2, f: 1 };
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ax[m] <= x) lo = m; else hi = m; }
  return { i: lo, f: (x - ax[lo]) / (ax[lo + 1] - ax[lo]) };
}

/** β'yı tablo aralığına indirger: simetri (β ↔ 360−β, β ↔ −β) */
export function foldBeta(beta) {
  let b = Math.abs(Number(beta)) % 360;
  if (b > 180) b = 360 - b;
  return b;
}

const cell = (v) => (v == null ? 0 : v);

/**
 * r(β, tanγ) — GERÇEK birimde (cd·m⁻²·lx⁻¹; tablo değeri × olcek). İkili doğrusal enterpolasyon.
 * opts.outOfRange: tanγ > son eksen değeri için 'zero' (varsayılan) | 'clamp' | 'error'.
 * opts.raw: true ise ölçeksiz tablo değeri (ör. r·10⁴) döner.
 * Negatif ya da sayı olmayan tanγ ve sayı olmayan β geçersizdir (hata). β tablo aralığı dışındaysa en yakın kenara sabitlenir.
 */
export function rAt(table, beta, tanG, opts = {}) {
  const { outOfRange = 'zero', raw = false } = opts;
  if (!OUT_OF_RANGE.includes(outOfRange)) fail('E_OPT', t('Geçersiz tablo dışı kuralı: {v}', { v: String(outOfRange) }));
  if (!isNum(tanG) || tanG < 0) fail('E_TANG', t('tanγ negatif olmayan bir sayı olmalı'));
  if (!isNum(beta)) fail('E_BETA', t('β sayı olmalı'));
  const tg = table.tanGamma, bx = table.beta, rr = table.r;
  const tmax = tg[tg.length - 1];
  let x = tanG;
  if (x > tmax + 1e-12) {
    if (outOfRange === 'zero') return 0;
    if (outOfRange === 'error') fail('E_RANGE', t('tanγ = {v} tablo aralığı dışında (en çok {m})', { v: x, m: tmax }));
    x = tmax;
  }
  let b = foldBeta(beta);
  b = Math.min(Math.max(b, bx[0]), bx[bx.length - 1]);
  const gi = bracket(tg, x), bi = bracket(bx, b);
  const r00 = cell(rr[gi.i][bi.i]), r01 = cell(rr[gi.i][bi.i + 1]);
  const r10 = cell(rr[gi.i + 1][bi.i]), r11 = cell(rr[gi.i + 1][bi.i + 1]);
  const v0 = r00 + (r01 - r00) * bi.f;
  const v1 = r10 + (r11 - r10) * bi.f;
  const v = v0 + (v1 - v0) * gi.f;
  return raw ? v : v * (table.olcek ?? DEFAULT_SCALE);
}

/**
 * q(β, γ) = r / cos³γ (gerçek birimde). tanγ verilir.
 * 'clamp' kuralında tablo dışı tanγ için hem r hem cos⁻³γ çarpanı son eksen değerinde alınır (q sınırsız büyümez).
 */
export function qAt(table, beta, tanG, opts = {}) {
  const r = rAt(table, beta, tanG, opts);
  const tmax = table.tanGamma[table.tanGamma.length - 1];
  const x = opts.outOfRange === 'clamp' ? Math.min(tanG, tmax) : tanG;
  return r * Math.pow(1 + x * x, 1.5);
}

/**
 * Yol yüzeyinin parıltı katkısı: L = r(β, tanγ) · I / H²   [cd/m²]
 * I: armatürün o noktaya yönelik ışık şiddeti [cd], H: armatür montaj yüksekliği (yüzeyden) [m].
 * (EN 13201-3 bağıntısının tek armatür terimi; bakım katsayısı ve toplam road-luminance biriminde.)
 */
export function luminanceTerm(table, { beta, tanG, intensity, height }, opts = {}) {
  if (!(isNum(height) && height > 0)) fail('E_HEIGHT', t('Montaj yüksekliği pozitif olmalı'));
  if (!isNum(intensity) || intensity < 0) fail('E_INTENSITY', t('Işık şiddeti negatif olmayan bir sayı olmalı'));
  return rAt(table, beta, tanG, opts) * intensity / (height * height);
}

// ------------------------------------------------------------------ türetilmiş büyüklükler

/**
 * q0 — ortalama parıltı katsayısı (gerçek birimde):
 *   q0 = ∫Ω0 q dω / Ω0,   dω = sinγ dγ dβ,   Ω0 = Δβ · (1 − 1/√(1 + tmax²))
 * Her β sütununda q = r·(1+t²)^{3/2} düğümler arasında t'ye göre doğrusal alınır ve
 *   ∫ (a + m·t) · t·(1+t²)^{−3/2} dt
 * kapalı biçimde hesaplanır (Lambert yüzeyi için tam). β boyunca yamuk kuralı (parçalı doğrusal → tam).
 * Not: r'yi doğrusal alıp integrallemek kaba tanγ ızgarasında Lambert için ≈ %1 fazla verir; q'da doğrusal
 * alınması fiziksel tanıma uygundur. DİKKAT: rAt/qAt r'yi doğrusal enterpole eder, q0Of ise q'yu — aynı tablo için
 * iki farklı ara değer (düğümlerde aynı, düğümler arasında ≈ %1 mertebesinde fark). Boş hücre 0 sayılır; gerçek CIE
 * tablolarının boş köşesinin q0'a etkisi CIE 144 q0 değerleriyle **doğrulanmalı**.
 */
export function q0Of(table) {
  const tg = table.tanGamma, bx = table.beta, rr = table.r;
  const sc = table.olcek ?? DEFAULT_SCALE;
  const qn = (i, j) => cell(rr[i][j]) * Math.pow(1 + tg[i] * tg[i], 1.5);
  // F1(t) = ∫ t(1+t²)^{-3/2} dt,  F2(t) = ∫ t²(1+t²)^{-3/2} dt
  const F1 = (x) => -1 / Math.sqrt(1 + x * x);
  const F2 = (x) => Math.asinh(x) - x / Math.sqrt(1 + x * x);
  const colInt = bx.map((_, j) => {
    let s = 0;
    for (let i = 0; i < tg.length - 1; i++) {
      const a = tg[i], b = tg[i + 1], qa = qn(i, j), qb = qn(i + 1, j);
      const m = (qb - qa) / (b - a);
      s += (qa - m * a) * (F1(b) - F1(a)) + m * (F2(b) - F2(a));
    }
    return s;
  });
  let tot = 0;
  for (let j = 0; j < bx.length - 1; j++) tot += (colInt[j] + colInt[j + 1]) / 2 * (bx[j + 1] - bx[j]) * DEG;
  const dB = (bx[bx.length - 1] - bx[0]) * DEG;
  const tmax = tg[tg.length - 1];
  const omega = dB * (1 - 1 / Math.sqrt(1 + tmax * tmax));
  return (tot / omega) * sc;
}

/** S1 = r(0, 2) / r(0, 0) */
export function s1Of(table) {
  const r0 = rAt(table, 0, 0, { raw: true });
  return rAt(table, 0, 2, { raw: true, outOfRange: 'zero' }) / r0;
}

/** S2 = q0 / r(0, 0) (q0 tablodan hesaplanır) */
export function s2Of(table) {
  return q0Of(table) / rAt(table, 0, 0);
}

/** S1'e göre sınıf (seri 'R' ya da 'C'). Eşikler doğrulanmalı (CLASS_LIMITS). */
export function classifyS1(s1, series = 'R') {
  const lim = CLASS_LIMITS[series];
  if (!lim) fail('E_OPT', t('Bilinmeyen sınıf serisi: {v}', { v: String(series) }));
  if (!isNum(s1) || s1 < 0) return null;
  return lim.find((c) => s1 >= c.min && s1 < c.max)?.cls ?? null;
}

/**
 * Tablonun özeti: q0, S1, S2, R/C sınıfı ve beyan edilen q0 ile fark.
 * { q0, s1, s2, sinifR, sinifC, q0Beyan, q0Fark (oransal, beyan yoksa null), dogrulandi, uyarilar[] }
 */
export function summarize(table) {
  const tb = validateTable(table, REVALIDATE);
  const q0 = q0Of(tb), s1 = s1Of(tb), s2 = s2Of(tb);
  const uyarilar = [];
  const q0Fark = tb.q0Beyan != null ? (q0 - tb.q0Beyan) / tb.q0Beyan : null;
  if (q0Fark != null && Math.abs(q0Fark) > 0.05) {
    uyarilar.push(t('Hesaplanan q0 ({q}) beyan edilen değerden %{p} farklı', { q: q0.toFixed(4), p: (q0Fark * 100).toFixed(1) }));
  }
  if (!sameAxis(tb.beta, CIE_BETA) || !sameAxis(tb.tanGamma, CIE_TANG)) {
    uyarilar.push(t('Eksenler CIE/EN 13201-3 standart ızgarasından farklı'));
  }
  if (tb.r.some((row) => row.some((v) => v === null))) uyarilar.push(t('Boş hücreler 0 kabul edildi'));
  uyarilar.push(...tb.uyarilar);
  if (!tb.dogrulandi) uyarilar.push(t('Tablo değerleri kullanıcı tarafından doğrulanmadı'));
  return {
    q0, s1, s2,
    sinifR: classifyS1(s1, 'R'), sinifC: classifyS1(s1, 'C'),
    q0Beyan: tb.q0Beyan, q0Fark, dogrulandi: tb.dogrulandi, uyarilar,
  };
}

/**
 * Tabloyu hedef q0'a ölçekler (biçim/şekil korunur, yalnız olcek değişir). CIE tabloları normalleştirilmiş verilir;
 * gerçek yüzeyin ölçülmüş q0'ı biliniyorsa r değerleri q0_gercek / q0_tablo oranıyla çarpılır.
 */
export function scaleToQ0(table, q0Target) {
  const tb = validateTable(table, REVALIDATE);
  if (!isNum(q0Target) || q0Target <= 0) fail('E_Q0', t('Beyan edilen q0 pozitif bir sayı olmalı'));
  const q = q0Of(tb);
  return { ...tb, olcek: tb.olcek * (q0Target / q), q0Beyan: q0Target };
}

/**
 * Lambert (tam yayıcı) yüzey tablosu — sınama ve kıyas içindir (telifli veri değildir):
 *   r = (ρ/π)·cos³γ · 10⁴  →  q0 = ρ/π, S1 = cos³(atan 2), S2 = 1.
 */
export function lambertTable(rho, { beta = CIE_BETA, tanGamma = CIE_TANG } = {}) {
  if (!isNum(rho) || rho <= 0 || rho > 1) fail('E_RHO', t('Yansıtma oranı 0 ile 1 arasında olmalı'));
  const q = rho / Math.PI;
  return validateTable({
    format: FORMAT,
    ad: `Lambert ρ=${rho}`,
    kaynak: 'analitik',
    olcek: DEFAULT_SCALE,
    q0Beyan: q,
    beta: [...beta],
    tanGamma: [...tanGamma],
    r: tanGamma.map((tg) => beta.map(() => q * Math.pow(1 + tg * tg, -1.5) * 1e4)),
    dogrulandi: true,
    not: '',
  }, { allowSubsetAxes: true });
}
