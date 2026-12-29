// TCC tablo içe aktarma (DOM'suz): üretici seçicilik / kaskad tabloları, sayısallaştırılmış eğri ve sigorta kapı tabloları.
//
// Seçicilik tablosu (araştırma belgesi §4.2): satır biçimi {up_id, down_id, Is_kA | Icu_backup_kA, kaynak, tarih} ya da
// matris biçimi (ilk sütun alt cihaz, başlık satırı üst cihazlar, hücre Is [kA]; "T" / "TAM" = tam seçicilik).
// Veriler kullanıcıdan gelir; VoltCAD üretici tablosu dağıtmaz. Her satırda kaynak ve tarih saklanır.
import { t, brokenDigits } from '../i18n.js';
import { csvRow, csvDec, csvUnguard } from '../csvout.js';

/** CSV / TSV ayrıştırıcı: ayıraç kendiliğinden (; , sekme), tırnaklı alanlar, BOM ve boş satırlar */
export function parseCsv(text) {
  const s = String(text || '').replace(/^﻿/, '');
  const firstLine = s.split(/\r\n|\r|\n/).find((l) => l.trim()) || '';
  const cnt = (ch) => (firstLine.match(new RegExp(ch === '\t' ? '\\t' : `\\${ch}`, 'g')) || []).length;
  const delim = cnt('\t') > Math.max(cnt(';'), cnt(',')) ? '\t' : cnt(';') >= cnt(',') && cnt(';') > 0 ? ';' : ',';
  const rows = [];
  let row = [], f = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
    if (c === '"') q = true;
    else if (c === delim) { row.push(csvUnguard(f.trim())); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(csvUnguard(f.trim())); if (row.some((x) => x !== '')) rows.push(row); row = []; f = ''; }
    else f += c;
  }
  row.push(csvUnguard(f.trim()));
  if (row.some((x) => x !== '')) rows.push(row);
  return { rows, delim };
}

/**
 * Sayı: "1,5" / "1.5" / "1 500" / "1.234,5" ; geçersizse null.
 * Nokta binlik ayırıcı olarak yalnız belirsizlik yoksa okunur: değerde ondalık virgül de varsa ("1.234,5") ya da
 * birden çok nokta grubu varsa ("1.234.567"). Tek noktalı "1.200" / "0.006" her zaman ondalıktır (virgül ayıraçlı
 * CSV ve WebPlotDigitizer çıktısında nokta yalnız ondalık olabilir; 1000 kat ölçek hatası önlenir).
 */
export function toNumber(v) {
  if (v == null || brokenDigits(String(v))) return null; // "1 5" 15 değildir
  let s = String(v).trim().replace(/\s+/g, '');
  if (!s) return null;
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(s) || /^-?\d{1,3}(\.\d{3}){2,}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(s)) s = s.replace(/,/g, ''); // "1,234.5" (İngilizce binlik)
  else s = s.replace(',', '.');
  const n = +s;
  return Number.isFinite(n) ? n : null;
}

const fold = (s) => String(s || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').replace(/[^\p{L}\p{N}]+/gu, ''); // Latin dışı ad da kalır: silinseydi bütün Kiril / Arapça / CJK adlar aynı sayılırdı
const H_UP = ['up', 'upid', 'ust', 'ustcihaz', 'upstream', 'besleme', 'upstreamid'];
const H_DOWN = ['down', 'downid', 'alt', 'altcihaz', 'downstream', 'downstreamid'];
const H_IS = ['iska', 'is', 'sinirka', 'selectivityka', 'secicilikka', 'limitka', 'isel'];
const H_BK = ['icubackupka', 'backupka', 'kaskadka', 'cascadeka', 'icuka', 'backup', 'kaskad'];
// pencerenin ipucu ve bütün arayüz dillerindeki karşılıkları
const H_SRC = ['kaynak', 'source', 'ref', 'quelle', 'fuente', 'fonte', 'źródło', 'origem', 'источник', '来源', '出典', '출처', 'المصدر'].map(fold);
const H_DATE = ['tarih', 'date', 'datum', 'fecha', 'data', 'дата', '日期', '日付', '날짜', 'التاريخ'].map(fold);
const idx = (head, keys) => head.findIndex((h) => keys.includes(fold(h)));
const TOTAL = /^(t|tam|total|full|∞|inf)$/i;

/**
 * Seçicilik / kaskad tablosu ayrıştırma.
 * @returns {{rows: {up, down, Is_kA: number|null, total: boolean, backup_kA: number|null, source, date}[], errors: string[], format: 'rows'|'matrix'}}
 */
export function parseSelectivityTable(text, { source = '', date = '' } = {}) {
  const { rows } = parseCsv(text);
  const out = { rows: [], errors: [], format: 'rows' };
  if (!rows.length) { out.errors.push(t('Tablo boş')); return out; }
  const head = rows[0];
  const iu = idx(head, H_UP), id = idx(head, H_DOWN);
  const cell = (v) => { const s = String(v ?? '').trim(); if (!s || s === '-' || s === '—') return null; if (TOTAL.test(s)) return { total: true, v: null }; const n = toNumber(s); return n != null && n > 0 ? { total: false, v: n } : undefined; };
  if (iu >= 0 && id >= 0) {
    const iis = idx(head, H_IS), ib = idx(head, H_BK), isrc = idx(head, H_SRC), idt = idx(head, H_DATE);
    if (iis < 0 && ib < 0) { out.errors.push(t('Is_kA ya da Icu_backup_kA sütunu bulunamadı')); return out; }
    rows.slice(1).forEach((r, i) => {
      const up = (r[iu] || '').trim(), down = (r[id] || '').trim();
      if (!up || !down) { out.errors.push(t('{n}. satır: üst/alt cihaz kimliği eksik', { n: i + 2 })); return; }
      const c = iis >= 0 ? cell(r[iis]) : null, b = ib >= 0 ? cell(r[ib]) : null;
      if (c === undefined || b === undefined) { out.errors.push(t('{n}. satır: sayı değil', { n: i + 2 })); return; }
      if (!c && !b) { out.errors.push(t('{n}. satır: değer yok', { n: i + 2 })); return; }
      out.rows.push({ up, down, Is_kA: c && !c.total ? c.v : null, total: !!c?.total, backup_kA: b && !b.total ? b.v : null, source: (isrc >= 0 && r[isrc]) || source, date: (idt >= 0 && r[idt]) || date });
    });
    return out;
  }
  // matris: başlık satırının ilk hücresi alt cihaz sütunu, diğerleri üst cihazlar
  out.format = 'matrix';
  const ups = head.slice(1).map((x) => String(x || '').trim());
  if (!ups.length || ups.every((x) => !x)) { out.errors.push(t('Tablo biçimi tanınmadı (up/down sütunları ya da matris başlığı gerekli)')); return out; }
  rows.slice(1).forEach((r, i) => {
    const down = String(r[0] || '').trim();
    if (!down) return;
    ups.forEach((up, j) => {
      if (!up) return;
      const c = cell(r[j + 1]);
      if (c === null) return;
      if (c === undefined) { out.errors.push(t('{n}. satır, {up}: sayı değil ({value})', { n: i + 2, up, value: r[j + 1] })); return; }
      out.rows.push({ up, down, Is_kA: c.total ? null : c.v, total: c.total, backup_kA: null, source, date });
    });
  });
  if (!out.rows.length && !out.errors.length) out.errors.push(t('Tabloda değer bulunamadı'));
  return out;
}

const plain = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');
const soft = (s) => plain(s).toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i'); // noktalama kalır: "B-10" ile "B10" ayrı üründür
/** Tablo birleştirme: aynı (up, down) satırı yenisiyle değişir (büyük/küçük harf yok sayılır; noktalaması farklı ad ayrı satırdır) */
export function mergeTable(base = [], add = []) {
  const key = (r) => JSON.stringify([soft(r.up), soft(r.down)]);
  const m = new Map(base.map((r) => [key(r), r]));
  for (const r of add) m.set(key(r), r);
  return [...m.values()];
}

/**
 * (üst, alt) çifti için tablo satırı — kimlikler katalog kimliği ya da cihaz adı olabilir. Birebir aynı ad önce gelir, sonra yalnız büyük/küçük harfi,
 * en son noktalaması farklı olan (loose: true). Aynı yakınlıktaki satırlar farklı sonuç veriyorsa hangisinin bu cihaz olduğu bilinmez: {ambiguous: true, rows}.
 */
export function lookupSelectivity(rows, up, down) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const STEPS = [plain, soft, fold];
  const ids = (d) => [d?.device?.catalogId, d?.catalogId, d?.name, d?.id].map((x, i) => [x, i < 2 ? 0 : i - 1]).filter(([x]) => x && fold(x)).map(([x, p]) => ({ p, f: STEPS.map((g) => g(x)) }));
  // [yakınlık (0 birebir, 1 harf, 2 noktalama), kimliğin önceliği (katalog, ad, kayıt)]
  const near = (v, L) => { for (let i = 0; i < STEPS.length; i++) { const s = STEPS[i](v), hit = L.filter((x) => x.f[i] === s); if (hit.length) return [i, Math.min(...hit.map((x) => x.p))]; } return null; };
  const U = ids(up), D = ids(down), hits = [];
  if (!U.length || !D.length) return null;
  for (const r of rows) { const a = near(r?.up, U), b = a && near(r?.down, D); if (b) hits.push({ r, step: Math.max(a[0], b[0]), n: Math.max(a[0], b[0]) * 10 + a[1] + b[1] }); }
  if (!hits.length) return null;
  const n = Math.min(...hits.map((x) => x.n)), best = hits.filter((x) => x.n === n), val = best.filter(({ r }) => r.total || r.Is_kA > 0), q = val[0] || best[0];
  if (new Set(val.map(({ r }) => (r.total ? 'T' : +r.Is_kA))).size > 1) return { ambiguous: true, rows: val.map((x) => x.r) };
  return q.step === 2 ? { ...q.r, loose: true } : q.r;
}

/** Tablo → CSV (dışa aktarma) */
export function selectivityCsv(rows) {
  const f = (v) => (v == null ? '' : String(v).replace('.', csvDec()));
  return [csvRow('up_id;down_id;Is_kA;Icu_backup_kA;kaynak;tarih'.split(';')), ...rows.map((r) => csvRow([r.up, r.down, r.total ? 'T' : f(r.Is_kA), f(r.backup_kA), r.source, r.date]))].join('\r\n');
}

/**
 * Sayısallaştırılmış eğri (WebPlotDigitizer vb.): "I;t" satırları ya da "egri;I;t" (egri: min/max, en erken/en geç).
 * Başlık satırı isteğe bağlı. Birim: "xIn" başlıkta ya da {unit} ile.
 * @returns {{min: [I,t][], max: [I,t][], errors: string[], unit: 'A'|'xIn'}}
 */
export function parseCurveCsv(text, { unit = null } = {}) {
  const { rows } = parseCsv(text);
  const out = { min: [], max: [], errors: [], unit: unit || 'A' };
  let start = 0;
  if (rows.length && rows[0].every((c) => toNumber(c) == null)) {
    if (!unit && rows[0].some((c) => /x\s*in|×\s*in|katı/i.test(c))) out.unit = 'xIn';
    start = 1;
  }
  for (let i = start; i < rows.length; i++) {
    const r = rows[i];
    let which = 'max', a = r[0], b = r[1];
    if (r.length >= 3 && toNumber(r[0]) == null) { which = /min|erken|pre|alt/i.test(r[0]) ? 'min' : 'max'; a = r[1]; b = r[2]; }
    const I = toNumber(a), ts = toNumber(b);
    if (!(I > 0) || !(ts > 0)) { out.errors.push(t('{n}. satır: geçersiz ({row})', { n: i + 1, row: r.join(' ') })); continue; }
    out[which].push([I, ts]);
  }
  for (const k of ['min', 'max']) out[k].sort((x, y) => x[0] - y[0]);
  if (!out.min.length && !out.max.length) out.errors.push(t('Nokta bulunamadı'));
  return out;
}

/**
 * İçe aktarılan eğriyi (parseCurveCsv sonucu) cihazın eğrileriyle birleştirir; girdiler değişmez. Dosyada olmayan eğri korunur ve iki eğri
 * tek birimde kalır: gelen noktalar korunan eğrinin birimine In ile çevrilir (A ÷ In = ×In). Yalnız "max" taşıyan dosya, tek eğrili cihazda
 * eski "max" eğrisini "min" yapar. Çevirmek için In gerekli ve bilinmiyorsa {error}.
 * @returns {{curves: {min, max, unit}}|{error: string}}
 */
export function mergeCurveCsv(cur, r, In) {
  const old = { min: cur?.min || [], max: cur?.max || [] }, unit = cur?.unit === 'xIn' ? 'xIn' : 'A';
  if (!r.min.length && r.max.length && old.max.length && !old.min.length) old.min = old.max;
  const kept = (!r.min.length && old.min.length) || (!r.max.length && old.max.length);
  if (!kept || unit === r.unit) return { curves: { ...cur, min: r.min.length ? r.min : old.min, max: r.max.length ? r.max : old.max, unit: r.unit } };
  if (!(+In > 0)) return { error: t('Dosyanın birimi ({a}) cihazdaki öbür eğrinin biriminden ({b}) farklı ve In girilmemiş: çevrilemez, içe aktarılmadı. Önce In değerini girin.', { a: r.unit === 'xIn' ? '×In' : 'A', b: unit === 'xIn' ? '×In' : 'A' }) };
  const conv = (pts) => pts.map(([I, ts]) => [+(unit === 'xIn' ? I / +In : I * +In).toPrecision(10), ts]);
  return { curves: { ...cur, min: r.min.length ? conv(r.min) : old.min, max: r.max.length ? conv(r.max) : old.max, unit } };
}

/**
 * Nokta tablosu metni (TCC penceresindeki min / max alanları): her satır bir "akım; süre" çifti.
 * Ayıraç: ";" ya da sekme varsa onlar; yoksa ", " (virgül + boşluk); yoksa boşluk; yoksa tek virgül ("160,7200").
 * ";" / sekme ayıraçlı satırda boşluk binlik ayırıcıdır ("1 500; 20" → [1500, 20]). İki sayı vermeyen satır hataya yazılır.
 * @returns {{pts: [number, number][], errors: string[]}}
 */
export function parsePointText(text) {
  const out = { pts: [], errors: [] };
  String(text || '').split(/\r\n|\r|\n/).forEach((raw, i) => {
    const l = raw.trim();
    if (!l || l.startsWith('#')) return;
    let parts;
    if (/[;\t]/.test(l)) parts = l.split(/\s*[;\t]\s*/);
    else if (/,\s/.test(l)) parts = l.split(/\s*,\s+/);
    else if (/\s/.test(l)) parts = l.split(/\s+/);
    else parts = l.split(',');
    const n = parts.filter((x) => x !== '').map(toNumber);
    if (n.length !== 2 || !(n[0] > 0) || !(n[1] > 0)) { out.errors.push(t('{n}. satır: "akım; süre" çifti değil ({line})', { n: i + 1, line: l })); return; }
    out.pts.push([n[0], n[1]]);
  });
  out.pts.sort((a, b) => a[0] - b[0]);
  return out;
}

/**
 * Sigorta kapı tablosu (kullanıcı verisi, IEC 60269-2'den ekipçe sayısallaştırılır):
 * sütunlar In; Imin10 (Imin(10 s)); Imax5 (Imax(5 s)); Imin01 (Imin(0,1 s)); Imax01 (Imax(0,1 s)) — akımlar A.
 */
export function parseGateCsv(text) {
  const { rows } = parseCsv(text);
  const out = { rows: [], errors: [] };
  if (!rows.length) { out.errors.push(t('Tablo boş')); return out; }
  const head = rows[0].map(fold);
  const col = (alts) => head.findIndex((h) => alts.includes(h));
  const ci = { In: col(['in', 'ina', 'anma']), Imin10: col(['imin10', 'imin10s']), Imax5: col(['imax5', 'imax5s']), Imin01: col(['imin01', 'imin01s']), Imax01: col(['imax01', 'imax01s']) };
  const hasHead = ci.In >= 0;
  const order = hasHead ? ci : { In: 0, Imin10: 1, Imax5: 2, Imin01: 3, Imax01: 4 };
  rows.slice(hasHead ? 1 : 0).forEach((r, i) => {
    const g = {};
    for (const [k, j] of Object.entries(order)) g[k] = j >= 0 ? toNumber(r[j]) : null;
    if (!(g.In > 0)) { out.errors.push(t('{n}. satır: In geçersiz', { n: i + (hasHead ? 2 : 1) })); return; }
    out.rows.push(g);
  });
  return out;
}
