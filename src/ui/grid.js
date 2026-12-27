// Tek sanal kaydırmalı veri ızgarası (VERITABLO ve diğer modüller için) — Dalga 2e-12.
//
// İki katman:
//   GridModel   saf mantık (DOM yok, Node testleri doğrudan kullanır): sütun türleri ve doğrulama, sıralama, süzgeç,
//               çoklu seçim (dikdörtgen aralıklar), bekleyen düzenlemeler, yerel geri al / yinele, Excel TSV kopyala /
//               yapıştır, aşağı doldur (Ctrl+D), temizle. Belgeye yazma bu modelin işi değildir: kaynak, changes()
//               çıktısını işlem API'sine (src/ops.js applyOps → tek geri alma adımı) ya da proje verisine çevirir.
//   createGrid  DOM görünümü: yalnız görünen satırları çizer (100 000+ satır akıcı), sütun genişliği sürükleme, başlığa
//               tıklayarak sıralama (Shift: ikincil), süzgeç satırı, satır içi düzenleyici (metin / liste / onay),
//               klavye (oklar, Shift/Ctrl ile genişletme ve kenara atlama, PgUp/PgDn, Home/End, Tab, Enter/F2, Esc,
//               Del, Ctrl+C/X/V/D/Z/Y/A). Pano erişimi gizli bir textarea üzerinden copy/cut/paste olaylarıyla yapılır
//               (izin istemez; Electron ve tarayıcıda aynı).
//
// Sütun tanımı: {key, label, type: 'text'|'num'|'int'|'bool'|'enum', readOnly?: bool | (row) => bool, width?, get?(row),
//   options?: [değer | {value, label}] (enum), min?, max?, nullable? (sayı boş bırakılabilir), digits? (gösterim ondalığı),
//   validate?(value, row) → hata metni | null, unit?, title?, multiline?, live?(row, düzenlemeler) (yazılmamış hücrenin öbür
//   bekleyen değerlere göre değeri), links?: [sütun anahtarı] (aynı ölçünün başka yazımları: yalnız son yazılan bekler)}
// Satır kimliği: opts.key(row, i) (varsayılan row.key ?? i) — düzenlemeler bu kimlikle tutulur, sıralama/süzgeçten etkilenmez.

import { isMod, isModClick } from '../platform.js';
import { t, numLocale, tc, decimalSep, brokenDigits } from '../i18n.js';
import { csvGuardData, csvUnguardData } from '../csvout.js';

const collator = typeof Intl !== 'undefined' ? new Intl.Collator('tr', { numeric: true, sensitivity: 'base' }) : null;
const lower = (s) => String(s ?? '').toLocaleLowerCase('tr-TR');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// ---------------------------------------------------------------- değer ayrıştırma / biçimleme

/**
 * Sayı metni → sayı. Türkçe ve İngilizce yazım: "2,5", "2.5", "1.234,5", "1,234.5", "1 234,5", "-3e-2".
 * Boş metin → null; geçersiz → NaN.
 */
export function parseNumber(text) {
  if (isNum(text)) return text;
  text = String(text ?? '').replace(/\p{Cf}/gu, ''); // yön imleri (Arapça gösterim)
  if (brokenDigits(text)) return NaN;
  let s = String(text ?? '').replace(/[\s  ]/g, '');
  if (!s) return null;
  if (/^[+-]?\d+(?:[.,]\d+)?e[+-]?\d+$/i.test(s)) return Number(s.replace(',', '.'));
  const lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.'); // 1.234,5
    else s = s.replace(/,/g, ''); // 1,234.5
  } else if (lastComma >= 0) {
    if ((s.match(/,/g) || []).length > 1) s = s.replace(/,/g, ''); // 1,234,567
    else s = s.replace(',', '.');
  } else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, ''); // 1.234.567
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
  return Number(s);
}

// Dışa aktarılan evet / hayır belgenin çıktı dilindedir, Excel de mantıksalı kendi dilinde yazar: bütün arayüz dilleri okunur
const TRUE_WORDS = new Set(['1', 'true', 'evet', 'e', 'x', 'doğru', 'dogru', 'yes', 'y', 'var', '✓', '✔', 'açık', 'acik', 'on',
  'ja', 'oui', 'sí', 'si', 'sì', 'sim', 'tak', 'да', 'نعم', '是', 'はい', '예', 'wahr', 'vrai', 'verdadero', 'vero', 'verdadeiro', 'prawda', 'истина']);
const FALSE_WORDS = new Set(['0', 'false', 'hayır', 'hayir', 'h', 'yanlış', 'yanlis', 'no', 'n', 'yok', '', '-', 'kapalı', 'kapali', 'off',
  'nein', 'non', 'não', 'nao', 'nie', 'нет', 'لا', '否', 'いいえ', '아니요', '아니오', 'falsch', 'faux', 'falso', 'fałsz', 'falsz', 'ложь']);
/** Mantıksal metin → true / false; tanınmazsa null */
export function parseBool(text) {
  if (typeof text === 'boolean') return text;
  if (isNum(text)) return text !== 0;
  const s = lower(String(text ?? '').trim());
  const u = s.replace(/ı/g, 'i'); // "SIM", "VRAI"
  if (TRUE_WORDS.has(s) || TRUE_WORDS.has(u)) return true;
  if (FALSE_WORDS.has(s) || FALSE_WORDS.has(u)) return false;
  // arayüz dilindeki gösterim (formatCell: t('evet') / t('hayır')) geri okunabilsin
  if (s === lower(t('evet'))) return true;
  if (s === lower(t('hayır'))) return false;
  return null;
}

/** Sütun seçenekleri → [{value, label}] */
export const optionsOf = (col) => (col?.options || []).map((o) => (o != null && typeof o === 'object' ? { value: o.value, label: String(o.label ?? o.value) } : { value: o, label: String(o ?? '') }));

/** Sayıyı kısa yazar: 12 anlamlı basamak (kayan nokta gürültüsü atılır) ya da en çok digits ondalık (sondaki sıfırlar atılır);
 *  decimalComma: ondalık ayırıcı virgül */
export function numText(v, decimalComma = false, digits = null) {
  if (!isNum(v)) return '';
  const s = digits != null ? String(+v.toFixed(digits)) : String(+v.toPrecision(12));
  return decimalComma ? s.replace('.', ',') : s;
}

/**
 * Metin girdisini sütun türüne göre değere çevirir ve doğrular.
 * @returns {{ok: true, value} | {ok: false, error: string}}
 */
export function parseCell(col, input, row = null) {
  const ty = col?.type || 'text';
  let value;
  if (ty === 'num' || ty === 'int') {
    const n = typeof input === 'number' ? input : input == null ? null : parseNumber(input);
    if (n == null) {
      if (!col.nullable) return { ok: false, error: t('{label}: sayı gerekli', { label: col.label || col.key }) };
      value = null;
    } else {
      if (!Number.isFinite(n)) return { ok: false, error: t('{label}: geçersiz sayı "{input}"', { label: col.label || col.key, input }) };
      if (ty === 'int' && !Number.isInteger(n)) return { ok: false, error: t('{label}: tam sayı gerekli', { label: col.label || col.key }) };
      if (col.min != null && n < col.min) return { ok: false, error: t('{label}: en az {min}', { label: col.label || col.key, min: col.min }) };
      if (col.max != null && n > col.max) return { ok: false, error: t('{label}: en çok {max}', { label: col.label || col.key, max: col.max }) };
      value = n;
    }
  } else if (ty === 'bool') {
    const b = parseBool(input);
    if (b == null) return { ok: false, error: t('{label}: evet/hayır bekleniyor ("{input}")', { label: col.label || col.key, input }) };
    value = b;
  } else if (ty === 'enum') {
    const opts = optionsOf(col);
    const s = String(input ?? '').trim();
    const hit = opts.find((o) => String(o.value) === s) || opts.find((o) => lower(o.value) === lower(s) || lower(o.label) === lower(s));
    if (!hit) {
      if (s === '' && col.nullable) value = null;
      else return { ok: false, error: t('{label}: "{value}" geçerli değil ({options}{more})', { label: col.label || col.key, value: s, options: opts.slice(0, 8).map((o) => o.label).join(', '), more: opts.length > 8 ? '…' : '' }) };
    } else value = hit.value;
  } else {
    value = input == null ? '' : String(input);
    if (col.maxLength && value.length > col.maxLength) return { ok: false, error: t('{label}: en çok {maxLength} karakter', { label: col.label || col.key, maxLength: col.maxLength }) };
  }
  if (typeof col.validate === 'function') {
    let msg = null;
    try { msg = col.validate(value, row); } catch (err) { msg = err.message || String(err); }
    if (msg) return { ok: false, error: `${col.label || col.key}: ${msg}` };
  }
  return { ok: true, value };
}

/** Hücre değeri → gösterim metni */
export function formatCell(col, v, { decimalComma = true, copy = false } = {}) {
  if (v == null) return '';
  if (typeof col?.format === 'function' && !copy) { try { return String(col.format(v) ?? ''); } catch { /* düz biçime düş */ } }
  const ty = col?.type || 'text';
  if (typeof v === 'number') return numText(v, decimalComma, copy ? null : col?.digits ?? null);
  if (typeof v === 'boolean') return v ? t('evet') : t('hayır');
  if (ty === 'enum') { const o = optionsOf(col).find((x) => x.value === v); return o ? (copy ? String(o.value) : o.label) : String(v); }
  if (typeof v === 'object') { try { return JSON.stringify(v); } catch { return String(v); } }
  return String(v);
}

/** Değerler eşit mi (sayılarda göreli 1e-12) */
export function sameValue(a, b) {
  if (a === b) return true;
  if ((a == null || a === '') && (b == null || b === '')) return true;
  if (isNum(a) && isNum(b)) return Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b));
  return false;
}

/** Sıralama karşılaştırması: boşlar sonda, sayılar sayısal, metinler Türkçe doğal sıra */
export function compareCells(a, b) {
  const ea = a == null || a === '', eb = b == null || b === '';
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  if (isNum(a) && isNum(b)) return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return (a ? 1 : 0) - (b ? 1 : 0);
  const sa = String(a), sb = String(b);
  return collator ? collator.compare(sa, sb) : sa < sb ? -1 : sa > sb ? 1 : 0;
}

// ---------------------------------------------------------------- Excel TSV

/**
 * Excel / LibreOffice pano metni (sekmeyle ayrılmış) → satırlar. Tırnaklı hücreler (içinde sekme, satır sonu, "" kaçışı)
 * desteklenir; tırnakla başlayıp düzgün kapanmayan hücre olduğu gibi alınır. Sondaki satır sonu boş satır üretmez.
 */
export function parseTsv(text) {
  const s = String(text ?? '').replace(/^﻿/, '');
  const rows = [];
  if (!s) return rows;
  let row = [], i = 0;
  const n = s.length;
  const endRow = () => { rows.push(row); row = []; };
  while (i <= n) {
    if (i === n) { row.push(''); endRow(); break; }
    let cell = null;
    if (s[i] === '"') {
      // tırnaklı hücre: kapanış tırnağından sonra sekme / satır sonu / metin sonu gelmeli
      let j = i + 1, buf = '', closed = false;
      while (j < n) {
        const ch = s[j];
        if (ch === '"') {
          if (s[j + 1] === '"') { buf += '"'; j += 2; continue; }
          const nx = s[j + 1];
          if (nx === undefined || nx === '\t' || nx === '\n' || nx === '\r') { closed = true; j++; }
          break;
        }
        buf += ch; j++;
      }
      if (closed) { cell = buf; i = j; }
    }
    if (cell == null) {
      let j = i;
      while (j < n && s[j] !== '\t' && s[j] !== '\n' && s[j] !== '\r') j++;
      cell = s.slice(i, j); i = j;
    }
    row.push(csvUnguardData(cell));
    if (i >= n) { endRow(); break; }
    const ch = s[i];
    if (ch === '\t') { i++; if (i === n) { row.push(''); endRow(); break; } continue; }
    // satır sonu
    if (ch === '\r' && s[i + 1] === '\n') i += 2; else i++;
    endRow();
    if (i >= n) break;
  }
  return rows;
}

/** Satırlar → Excel TSV (sekme / satır sonu / tırnak içeren hücreler tırnaklanır; satırlar CRLF ile ayrılır) */
export function toTsv(rows) {
  const q = (v) => {
    const s = v == null ? '' : typeof v === 'number' ? String(v) : csvGuardData(String(v)); // dışarı istek / komut içeren formül etkisizleşir
    return /[\t\r\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return (rows || []).map((r) => (r || []).map(q).join('\t')).join('\r\n');
}

// ---------------------------------------------------------------- süzgeç ifadeleri

/** "(boş)" → "boş": tam enli ayraç, büyük / küçük harf ve ı / i farkı sayılmaz; ayraçsız metin → '' */
const filterWord = (s) => { const m = /^[(（]([^()（）]+)[)）]$/.exec(String(s ?? '').normalize('NFC').trim()); return m ? m[1].replace(/\s+/g, ' ').trim().toLowerCase().normalize('NFC').replace(/i̇|ı/g, 'i') : ''; };
// ipucu arayüz dilinde yazılır: bütün dillerin sözcükleri her dilde okunur
const EMPTY_WORDS = new Set(['boş', 'bos', 'empty', 'blank', 'leer', 'vacío', 'vacio', 'vide', 'vuoto', 'puste', 'vazio', 'пусто', 'فارغ', '空', '空白', '비어 있음'].map((s) => filterWord(`(${s})`)));
const FULL_WORDS = new Set(['dolu', 'non-empty', 'nonempty', 'not empty', 'nicht leer', 'no vacío', 'no vacio', 'non vide', 'non vuoto', 'niepuste', 'preenchido', 'não vazio', 'nao vazio', 'не пусто', 'غير فارغ', '非空', '空でない', '비어 있지 않음'].map((s) => filterWord(`(${s})`)));

/**
 * Sütun süzgeci: "metin" (içerir), "=metin" (eşit), "!metin" (içermez), ">5", ">=5", "<5", "<=5", "<>5", "a*b" (joker),
 * "(boş)" / "(dolu)" ve öbür arayüz dillerindeki karşılıkları. Büyük/küçük harf duyarsız (Türkçe).
 * @returns {(value, text) => boolean}
 */
export function compileFilter(expr) {
  const word = filterWord(expr);
  const raw = String(expr ?? '').trim();
  if (!raw) return null;
  const low = lower(raw);
  if (EMPTY_WORDS.has(word)) return (v, t) => t === '';
  if (FULL_WORDS.has(word)) return (v, t) => t !== '';
  const m = /^(>=|<=|<>|>|<|=|!)(.*)$/.exec(raw);
  if (m) {
    const op = m[1], arg = m[2].trim();
    const n = parseNumber(arg);
    if (op === '!') { const a = lower(arg); return (v, t) => !lower(t).includes(a); }
    if (op === '=') { const a = lower(arg); return (v, t) => (isNum(v) && isNum(n) ? sameValue(v, n) : lower(t) === a); }
    if (op === '<>') { const a = lower(arg); return (v, t) => !(isNum(v) && isNum(n) ? sameValue(v, n) : lower(t) === a); }
    if (!isNum(n)) {
      const a = lower(arg);
      const cmp = (t) => (collator ? collator.compare(lower(t), a) : lower(t).localeCompare(a));
      return (v, t) => t !== '' && ({ '>': cmp(t) > 0, '>=': cmp(t) >= 0, '<': cmp(t) < 0, '<=': cmp(t) <= 0 })[op];
    }
    return (v, t) => {
      const x = isNum(v) ? v : parseNumber(t);
      if (!isNum(x)) return false;
      return op === '>' ? x > n : op === '>=' ? x >= n : op === '<' ? x < n : x <= n;
    };
  }
  if (/[*?]/.test(raw)) {
    const re = new RegExp('^' + low.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 's');
    return (v, t) => re.test(lower(t));
  }
  return (v, t) => lower(t).includes(low);
}

// ---------------------------------------------------------------- model

const normRect = (a) => ({ r0: Math.min(a.r0, a.r1), r1: Math.max(a.r0, a.r1), c0: Math.min(a.c0, a.c1), c1: Math.max(a.c0, a.c1) });

export class GridModel {
  /**
   * @param {{columns: object[], rows?: object[], key?: (row, i) => string|number, decimalComma?: boolean,
   *          onChange?: (what) => void, maxHistory?: number}} opt
   */
  constructor(opt = {}) {
    this.columns = (opt.columns || []).map((c) => ({ type: 'text', ...c }));
    this.keyOf = typeof opt.key === 'function' ? opt.key : (r, i) => (r && r.key != null ? r.key : i);
    this.decimalComma = opt.decimalComma ?? decimalSep() === ','; // gösterim ve kopya: arayüz dilinin ondalığı
    this.onChange = opt.onChange || null;
    this.maxHistory = opt.maxHistory || 500;
    this.edits = new Map(); // satır kimliği → Map(sütun anahtarı → değer)
    this.undoStack = []; this.redoStack = [];
    this.sort = []; this.filters = {}; this.quick = ''; this.onlyEdited = false;
    this.sel = { ranges: [{ r0: 0, c0: 0, r1: 0, c1: 0 }], active: { r: 0, c: 0 } };
    this.lastErrors = [];
    this.setRows(opt.rows || []);
  }

  _emit(what, info) { try { this.onChange?.(what, info); } catch (err) { console.warn('Izgara dinleyicisi', err); } }

  /** Satırları değiştirir; kimliği kalan satırların bekleyen düzenlemeleri korunur */
  setRows(rows) {
    this.rows = Array.isArray(rows) ? rows : [];
    this.byKey = new Map();
    this.rowIndex = new Map();
    this.rows.forEach((r, i) => { this.byKey.set(this.keyOf(r, i), i); if (r && typeof r === 'object') this.rowIndex.set(r, i); });
    for (const k of [...this.edits.keys()]) if (!this.byKey.has(k)) this.edits.delete(k);
    this.refresh();
  }

  colIndex(key) { return this.columns.findIndex((c) => c.key === key); }
  get colCount() { return this.columns.length; }
  get rowCount() { return this.view.length; }
  get totalRows() { return this.rows.length; }
  rowAt(vr) { const i = this.view[vr]; return i == null ? null : this.rows[i]; }
  keyAt(vr) { const i = this.view[vr]; return i == null ? null : this.keyOf(this.rows[i], i); }
  /** Görünüm satırı (süzgeçte yoksa -1) */
  viewIndexOfKey(key) { const i = this.byKey.get(key); if (i == null) return -1; return this.view.indexOf(i); }

  baseOf(row, col) {
    if (!row || !col) return undefined;
    try { return typeof col.get === 'function' ? col.get(row) : row[col.key]; } catch { return undefined; }
  }
  _valueByIndex(i, col) {
    const ed = this.edits.get(this.keyOf(this.rows[i], i));
    if (ed && ed.has(col.key)) return ed.get(col.key);
    if (ed && col.live) return col.live(this.rows[i], ed); // öbür alanların bekleyen değerine bağlı (yarıçap → çap, alan)
    return this.baseOf(this.rows[i], col);
  }
  /** Satır nesnesinin (kimlikle) sütun değeri, bekleyen düzenleme dahil — dışa aktarma için */
  rowValue(row, col) {
    const i = this.rowIndex.get(row);
    return i != null && col ? this._valueByIndex(i, col) : this.baseOf(row, col);
  }
  /** Hücre değeri (bekleyen düzenleme varsa o) */
  value(vr, c) { const i = this.view[vr], col = this.columns[c]; return i == null || !col ? undefined : this._valueByIndex(i, col); }
  text(vr, c, copy = false) { return formatCell(this.columns[c], this.value(vr, c), { decimalComma: this.decimalComma, copy }); }
  isEdited(vr, c) { const k = this.keyAt(vr); const ed = k == null ? null : this.edits.get(k); return !!ed && ed.has(this.columns[c]?.key); }
  isReadOnly(vr, c) {
    const col = this.columns[c];
    if (!col) return true;
    const ro = col.readOnly;
    if (typeof ro === 'function') { try { return !!ro(this.rowAt(vr)); } catch { return true; } }
    return !!ro;
  }
  get editCount() { let n = 0; for (const m of this.edits.values()) n += m.size; return n; }
  get dirty() { return this.edits.size > 0; }

  // ---------------- görünüm (süzgeç + sıralama)
  setSort(list) { this.sort = (list || []).filter((s) => this.colIndex(s.key) >= 0).map((s) => ({ key: s.key, dir: s.dir === 'desc' ? 'desc' : 'asc' })); this.refresh(); }
  /** Başlık tıklaması: aynı sütun → yön değişir → kaldırılır; add: ikincil sıralama olarak ekler */
  toggleSort(key, add = false) {
    const cur = this.sort.find((s) => s.key === key);
    let next;
    if (!cur) next = add ? [...this.sort, { key, dir: 'asc' }] : [{ key, dir: 'asc' }];
    else if (cur.dir === 'asc') next = (add ? this.sort : [cur]).map((s) => (s.key === key ? { key, dir: 'desc' } : s));
    else next = add ? this.sort.filter((s) => s.key !== key) : [];
    this.setSort(next);
  }
  setFilter(key, text) { if (text == null || String(text).trim() === '') delete this.filters[key]; else this.filters[key] = String(text); this.refresh(); }
  setQuickFilter(text) { this.quick = String(text ?? ''); this.refresh(); }
  setOnlyEdited(on) { this.onlyEdited = !!on; this.refresh(); }

  /** Süzgeç ve sıralamayı yeniden uygular (seçim görünüm sınırına çekilir) */
  refresh() {
    const n = this.rows.length;
    let idx = [];
    const fl = Object.entries(this.filters).map(([k, t]) => ({ col: this.columns[this.colIndex(k)], f: compileFilter(t) })).filter((x) => x.col && x.f);
    const q = lower(this.quick.trim());
    if (!fl.length && !q && !this.onlyEdited) { idx = new Array(n); for (let i = 0; i < n; i++) idx[i] = i; }
    else {
      for (let i = 0; i < n; i++) {
        if (this.onlyEdited && !this.edits.has(this.keyOf(this.rows[i], i))) continue;
        let ok = true;
        for (const { col, f } of fl) {
          const v = this._valueByIndex(i, col);
          if (!f(v, formatCell(col, v, { decimalComma: this.decimalComma }))) { ok = false; break; }
        }
        if (ok && q) {
          ok = false;
          for (const col of this.columns) { const v = this._valueByIndex(i, col); if (lower(formatCell(col, v, { decimalComma: this.decimalComma })).includes(q)) { ok = true; break; } }
        }
        if (ok) idx.push(i);
      }
    }
    if (this.sort.length) {
      const specs = this.sort.map((s) => ({ col: this.columns[this.colIndex(s.key)], sgn: s.dir === 'desc' ? -1 : 1 })).filter((s) => s.col);
      const keys = specs.map((s) => { const a = new Array(n); for (const i of idx) a[i] = this._valueByIndex(i, s.col); return a; });
      idx.sort((a, b) => {
        for (let k = 0; k < specs.length; k++) {
          const va = keys[k][a], vb = keys[k][b];
          const ea = va == null || va === '', eb = vb == null || vb === '';
          if (ea || eb) { if (ea !== eb) return ea ? 1 : -1; continue; } // boşlar her iki yönde sonda
          const d = compareCells(va, vb);
          if (d) return d * specs[k].sgn;
        }
        return a - b; // kararlı
      });
    }
    this.view = idx;
    this._clampSel();
    this._emit('view');
  }

  // ---------------- seçim
  _clampSel() {
    const R = Math.max(0, this.rowCount - 1), C = Math.max(0, this.colCount - 1);
    const cl = (v, m) => Math.max(0, Math.min(m, v));
    this.sel.ranges = this.sel.ranges.map((r) => ({ r0: cl(r.r0, R), r1: cl(r.r1, R), c0: cl(r.c0, C), c1: cl(r.c1, C) }));
    this.sel.active = { r: cl(this.sel.active.r, R), c: cl(this.sel.active.c, C) };
  }
  /** Birincil (son) aralık, normalize */
  primary() { return normRect(this.sel.ranges[this.sel.ranges.length - 1]); }
  rects() { return this.sel.ranges.map(normRect); }
  /** Hücre seçili mi */
  isSelected(vr, c) { for (const r of this.sel.ranges) { const n = normRect(r); if (vr >= n.r0 && vr <= n.r1 && c >= n.c0 && c <= n.c1) return true; } return false; }
  /**
   * Hücre seçer. extend: etkin hücreden bu hücreye aralık (Shift); add: yeni aralık ekler (Ctrl).
   */
  select(vr, c, { extend = false, add = false } = {}) {
    const R = this.rowCount - 1, C = this.colCount - 1;
    vr = Math.max(0, Math.min(R, vr)); c = Math.max(0, Math.min(C, c));
    if (extend) {
      const last = this.sel.ranges[this.sel.ranges.length - 1];
      last.r1 = vr; last.c1 = c;
    } else if (add) {
      this.sel.ranges.push({ r0: vr, c0: c, r1: vr, c1: c });
      this.sel.active = { r: vr, c };
    } else {
      this.sel.ranges = [{ r0: vr, c0: c, r1: vr, c1: c }];
      this.sel.active = { r: vr, c };
    }
    this._emit('sel');
  }
  /** Tüm satırlar (add: mevcut seçime ekle) */
  selectRows(r0, r1, add = false) {
    const rg = { r0, r1, c0: 0, c1: Math.max(0, this.colCount - 1) };
    if (add) this.sel.ranges.push(rg); else this.sel.ranges = [rg];
    if (!add || this.sel.ranges.length === 1) this.sel.active = { r: r0, c: this.sel.active.c };
    this._clampSel();
    this._emit('sel');
  }
  selectAll() { this.sel.ranges = [{ r0: 0, c0: 0, r1: Math.max(0, this.rowCount - 1), c1: Math.max(0, this.colCount - 1) }]; this._emit('sel'); }
  /** Seçili satırların görünüm dizinleri (artan, tekil) */
  selectedViewRows() {
    const s = new Set();
    for (const r of this.rects()) for (let i = r.r0; i <= r.r1 && i < this.rowCount; i++) s.add(i);
    return [...s].sort((a, b) => a - b);
  }
  selectedRows() { return this.selectedViewRows().map((vr) => this.rowAt(vr)).filter(Boolean); }
  /**
   * Klavye hareketi. extend: Shift (aralığın ucu taşınır); edge: Ctrl (dolu/boş sınırına ya da tablo kenarına atlar).
   */
  move(dr, dc, { extend = false, edge = false } = {}) {
    const last = this.sel.ranges[this.sel.ranges.length - 1];
    const from = extend ? { r: last.r1, c: last.c1 } : this.sel.active;
    let r = from.r, c = from.c;
    if (edge) {
      if (dr) r = dr > 0 ? this.rowCount - 1 : 0;
      if (dc) c = dc > 0 ? this.colCount - 1 : 0;
    } else { r += dr; c += dc; }
    if (extend) this.select(r, c, { extend: true });
    else this.select(r, c);
  }

  // ---------------- düzenleme
  _rawSet(key, colKey, has, value) {
    let m = this.edits.get(key);
    if (!has) { if (m) { m.delete(colKey); if (!m.size) this.edits.delete(key); } return; }
    if (!m) { m = new Map(); this.edits.set(key, m); }
    m.set(colKey, value);
  }
  _snap(key, colKey) { const m = this.edits.get(key); return m && m.has(colKey) ? { has: true, value: m.get(colKey) } : { has: false }; }

  /**
   * Toplu düzenleme (tek yerel geri alma adımı). items: [{vr, c, text}] ya da [{vr, c, value}] (value: ayrıştırılmış)
   * ya da {key, colKey, …}. Salt okunur hücreler atlanır; geçersiz girdiler uygulanmaz ve errors'a yazılır.
   * @returns {{applied: number, skipped: number, errors: {vr, c, key, colKey, error}[]}}
   */
  applyBatch(items, label = t('Düzenleme')) {
    const step = { label, cells: [] };
    const errors = [];
    let applied = 0, skipped = 0;
    // anahtarla verilen öğeler için görünüm sırası yalnız hata raporunda gerekir: ters dizin tembel ve bir kez kurulur (O(n))
    let inv = null;
    const vrOfIndex = (i) => { if (!inv) { inv = new Map(); this.view.forEach((x, k) => inv.set(x, k)); } return inv.has(i) ? inv.get(i) : -1; };
    for (const it of items || []) {
      let vr = it.vr, c = it.c;
      if (c == null && it.colKey != null) c = this.colIndex(it.colKey);
      const col = this.columns[c];
      let i = vr != null ? this.view[vr] : this.byKey.get(it.key);
      if (i == null || !col) { skipped++; continue; }
      const row = this.rows[i], key = this.keyOf(row, i);
      const ro = typeof col.readOnly === 'function' ? (() => { try { return !!col.readOnly(row); } catch { return true; } })() : !!col.readOnly;
      if (ro) { skipped++; continue; }
      let value;
      if ('value' in it) {
        const p = parseCell(col, it.value, row);
        if (!p.ok) { errors.push({ vr: vr ?? vrOfIndex(i), c, key, colKey: col.key, error: p.error }); continue; }
        value = p.value;
      } else {
        const p = parseCell(col, it.text, row);
        if (!p.ok) { errors.push({ vr: vr ?? vrOfIndex(i), c, key, colKey: col.key, error: p.error }); continue; }
        value = p.value;
      }
      const before = this._snap(key, col.key);
      const base = this.baseOf(row, col);
      const after = sameValue(base, value) ? { has: false } : { has: true, value };
      const cur = before.has ? before.value : base;
      const links = (col.links || []).filter((k) => k !== col.key && this._snap(key, k).has); // aynı ölçünün önceki yazımı (yarıçap ↔ çap) düşer
      if (sameValue(cur, value) && before.has === after.has && !links.length) continue;
      for (const k of links) { step.cells.push({ key, colKey: k, before: this._snap(key, k), after: { has: false } }); this._rawSet(key, k, false); }
      this._rawSet(key, col.key, after.has, after.value);
      step.cells.push({ key, colKey: col.key, before, after });
      applied++;
    }
    if (step.cells.length) {
      this.undoStack.push(step);
      if (this.undoStack.length > this.maxHistory) this.undoStack.shift();
      this.redoStack = [];
      this._emit('edit', step.cells);
    }
    this.lastErrors = errors;
    return { applied, skipped, errors };
  }

  /** Tek hücre (metin girdisi) */
  setCell(vr, c, text) {
    if (this.isReadOnly(vr, c)) return { ok: false, error: t('Salt okunur hücre') };
    const r = this.applyBatch([{ vr, c, text }], t('Hücre'));
    return r.errors.length ? { ok: false, error: r.errors[0].error } : { ok: true };
  }

  _cellsOf(rects) {
    const out = [];
    const seen = new Set();
    for (const r of rects) for (let vr = r.r0; vr <= r.r1 && vr < this.rowCount; vr++) for (let c = r.c0; c <= r.c1 && c < this.colCount; c++) {
      const k = vr * 65536 + c;
      if (seen.has(k)) continue;
      seen.add(k); out.push({ vr, c });
    }
    return out;
  }

  /** Seçili hücreleri boşaltır (sayı sütununda boş izinli değilse hata) */
  clearSelection() {
    return this.applyBatch(this._cellsOf(this.rects()).filter(({ vr, c }) => !this.isReadOnly(vr, c)).map(({ vr, c }) => ({ vr, c, text: this.columns[c].type === 'bool' ? 'hayır' : '' })), t('Temizle'));
  }
  /** Seçili hücrelerdeki bekleyen düzenlemeleri geri çevirir (özgün değere döner) */
  revertSelection() {
    const items = [];
    for (const { vr, c } of this._cellsOf(this.rects())) if (this.isEdited(vr, c)) items.push({ vr, c, value: this.baseOf(this.rowAt(vr), this.columns[c]) });
    return this.applyBatch(items, t('Özgün değer'));
  }

  /**
   * Aşağı doldur (Ctrl+D, Excel gibi): her aralıkta ilk satırın değerleri altındaki satırlara kopyalanır; tek satırlık
   * aralıkta üstteki satırdan kopyalanır.
   */
  fillDown() {
    const items = [];
    for (const r of this.rects()) {
      const src = r.r0 === r.r1 ? r.r0 - 1 : r.r0;
      if (src < 0) continue;
      const from = r.r0 === r.r1 ? r.r0 : r.r0 + 1;
      for (let c = r.c0; c <= r.c1; c++) {
        const v = this.value(src, c);
        for (let vr = from; vr <= r.r1; vr++) if (!this.isReadOnly(vr, c)) items.push({ vr, c, value: v ?? (this.columns[c].type === 'text' ? '' : null) });
      }
    }
    return this.applyBatch(items, t('Aşağı doldur'));
  }

  /** Birincil aralık → TSV (Excel'e yapıştırılabilir; sayılar decimalComma'ya göre) */
  copy({ headers = false } = {}) {
    const r = this.primary();
    const out = [];
    if (headers) out.push(this.columns.slice(r.c0, r.c1 + 1).map((c) => c.label || c.key));
    for (let vr = r.r0; vr <= r.r1 && vr < this.rowCount; vr++) {
      const row = [];
      for (let c = r.c0; c <= r.c1; c++) row.push(this.text(vr, c, true));
      out.push(row);
    }
    return toTsv(out);
  }

  /**
   * Excel TSV yapıştırma. Kurallar (Excel'e yakın): tek hücrelik pano tüm seçime yayılır; seçim pano boyutunun tam
   * katıysa döşenir; aksi halde birincil aralığın sol üstünden pano boyutunda yapıştırılır (tablo kenarında kırpılır).
   * Salt okunur hücreler atlanır; geçersiz değerler uygulanmaz. Yapıştırılan alan seçilir.
   * @returns {{applied, skipped, errors, rows, cols, clipped}}
   */
  paste(text) {
    const data = parseTsv(text);
    if (!data.length || !this.rowCount || !this.colCount) return { applied: 0, skipped: 0, errors: [], rows: 0, cols: 0, clipped: false };
    const dr = data.length, dc = Math.max(...data.map((r) => r.length));
    const items = [];
    let clipped = false;
    const R = this.primary();
    const selH = R.r1 - R.r0 + 1, selW = R.c1 - R.c0 + 1;
    let area;
    if (dr === 1 && dc === 1) {
      for (const { vr, c } of this._cellsOf(this.rects())) items.push({ vr, c, text: data[0][0] });
      area = null;
    } else if ((selH > 1 || selW > 1) && selH % dr === 0 && selW % dc === 0) {
      for (let vr = R.r0; vr <= R.r1; vr++) for (let c = R.c0; c <= R.c1; c++) {
        const t = data[(vr - R.r0) % dr][(c - R.c0) % dc];
        if (t !== undefined) items.push({ vr, c, text: t });
      }
      area = R;
    } else {
      for (let i = 0; i < dr; i++) {
        const vr = R.r0 + i;
        if (vr >= this.rowCount) { clipped = true; break; }
        for (let j = 0; j < data[i].length; j++) {
          const c = R.c0 + j;
          if (c >= this.colCount) { clipped = true; break; }
          items.push({ vr, c, text: data[i][j] });
        }
      }
      area = { r0: R.r0, c0: R.c0, r1: Math.min(this.rowCount - 1, R.r0 + dr - 1), c1: Math.min(this.colCount - 1, R.c0 + dc - 1) };
    }
    const res = this.applyBatch(items, t('Yapıştır'));
    if (area) { this.sel.ranges = [area]; this.sel.active = { r: area.r0, c: area.c0 }; this._emit('sel'); }
    return { ...res, rows: dr, cols: dc, clipped };
  }

  undo() {
    const st = this.undoStack.pop();
    if (!st) return null;
    for (let i = st.cells.length - 1; i >= 0; i--) { const x = st.cells[i]; this._rawSet(x.key, x.colKey, x.before.has, x.before.value); }
    st.undo?.(); // katman kancası (ör. formül metni: src/formula/gridlayer.js)
    this.redoStack.push(st);
    this._emit('edit', st.cells);
    return st.label;
  }
  redo() {
    const st = this.redoStack.pop();
    if (!st) return null;
    for (const x of st.cells) this._rawSet(x.key, x.colKey, x.after.has, x.after.value);
    st.redo?.();
    this.undoStack.push(st);
    this._emit('edit', st.cells);
    return st.label;
  }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  /**
   * Bekleyen değişiklikler (satır sırasıyla).
   * @returns {{key, row, index, fields: Record<string, {from, to}>}[]}
   */
  changes() {
    const out = [];
    for (const [key, m] of this.edits) {
      const i = this.byKey.get(key);
      if (i == null) continue;
      const row = this.rows[i];
      const fields = {};
      for (const [ck, v] of m) { const col = this.columns[this.colIndex(ck)]; fields[ck] = { from: this.baseOf(row, col), to: v }; }
      out.push({ key, row, index: i, fields });
    }
    return out.sort((a, b) => a.index - b.index);
  }
  /** Bekleyen düzenlemeleri atar (geçmiş de silinir) */
  discard() { this.edits.clear(); this.undoStack = []; this.redoStack = []; this.refresh(); this._emit('edit'); }

  /** Seçimin sayısal özeti (durum çubuğu): {count, numeric, sum, avg, min, max} */
  selectionStats() {
    let count = 0, numeric = 0, sum = 0, min = Infinity, max = -Infinity;
    const cells = this._cellsOf(this.rects());
    if (cells.length > 200000) return { count: cells.length, numeric: 0, sum: 0, avg: null, min: null, max: null };
    for (const { vr, c } of cells) {
      const v = this.value(vr, c);
      if (v == null || v === '') continue;
      count++;
      if (isNum(v)) { numeric++; sum += v; if (v < min) min = v; if (v > max) max = v; }
    }
    return { count, numeric, sum, avg: numeric ? sum / numeric : null, min: numeric ? min : null, max: numeric ? max : null };
  }
}

// ---------------------------------------------------------------- DOM görünümü

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const STYLE_ID = 'vgrid-style';
const CSS = `
.vgrid{position:relative;display:flex;flex-direction:column;border:1px solid var(--line,#444);background:var(--bg,#1e2228);color:inherit;font-size:12px;outline:none;min-height:120px}
.vgrid:focus-within{border-color:var(--accent,#4a8cff)}
.vg-headwrap{overflow:hidden;flex:none;border-bottom:1px solid var(--line,#444);background:var(--bg2,#262b33)}
.vg-head,.vg-frow{display:flex;white-space:nowrap}
.vg-h{position:relative;flex:none;box-sizing:border-box;padding:3px 14px 3px 5px;border-right:1px solid var(--line,#444);font-weight:600;cursor:pointer;overflow:hidden;text-overflow:ellipsis;user-select:none}
.vg-h .rz{position:absolute;right:0;top:0;bottom:0;width:6px;cursor:col-resize}
.vg-h .so{position:absolute;right:7px;top:3px;font-size:10px;opacity:.8}
.vg-h.ro{font-weight:500;opacity:.8;font-style:italic}
.vg-f{flex:none;box-sizing:border-box;border-right:1px solid var(--line,#444);padding:1px}
.vg-f input{width:100%;box-sizing:border-box;font-size:11px;padding:1px 3px;margin:0;min-width:0}
.vg-body{position:relative;overflow:auto;flex:1 1 auto}
.vg-sp{position:relative}
.vg-rows{position:absolute;left:0;top:0}
.vg-r{display:flex;white-space:nowrap}
.vg-c{flex:none;box-sizing:border-box;padding:0 5px;border-right:1px solid var(--line2,rgba(128,128,128,.25));border-bottom:1px solid var(--line2,rgba(128,128,128,.25));overflow:hidden;text-overflow:ellipsis;cursor:cell}
.vg-c.n{text-align:right;font-variant-numeric:tabular-nums}
.vg-c.ro{color:var(--muted,#9aa3ad)}
.vg-c.ed{background:rgba(255,196,0,.16)}
.vg-c.s{background:rgba(74,140,255,.22)}
.vg-c.ed.s{background:rgba(160,170,120,.35)}
.vg-c.a{outline:2px solid var(--accent,#4a8cff);outline-offset:-2px}
.vg-g{flex:none;box-sizing:border-box;padding:0 4px;text-align:right;color:var(--muted,#9aa3ad);border-right:1px solid var(--line,#444);border-bottom:1px solid var(--line2,rgba(128,128,128,.25));cursor:pointer;background:var(--bg2,#262b33);user-select:none}
.vg-g.dirty{color:var(--accent2);font-weight:700}
.vg-edit{position:absolute;z-index:3;box-sizing:border-box;margin:0;border:2px solid var(--accent,#4a8cff);font:inherit;padding:0 4px;background:var(--bg,#1e2228);color:inherit}
.vg-edit.bad{border-color:var(--danger)}
.vg-status{flex:none;display:flex;gap:12px;padding:2px 6px;border-top:1px solid var(--line,#444);font-size:11px;color:var(--muted,#9aa3ad);white-space:nowrap;overflow:hidden}
.vg-status .err{color:var(--danger)}
.vg-cl{color:var(--muted);font-weight:400;font-size:10px;margin-right:3px}
.vg-c.fx{box-shadow:inset 3px 0 0 rgba(74,140,255,.55)}
.vg-c.fe{color:var(--danger)}
.vg-kb{position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;padding:0;border:0;resize:none;overflow:hidden;pointer-events:none}
`;
function ensureStyle(doc) {
  if (!doc || doc.getElementById(STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = STYLE_ID; st.textContent = CSS;
  doc.head.appendChild(st);
}

/**
 * Izgara görünümü kurar.
 * @param {HTMLElement} host  kapsayıcı (ızgara içine yerleşir)
 * @param {GridModel} model
 * @param {{height?: string, rowHeight?: number, gutter?: boolean, onStatus?: (text) => void, onLayout?: (widths) => void,
 *          onActivate?: (row, vr) => void, contextActions?: object}} opt
 * @returns {{el, model, render(), focus(), destroy(), scrollTo(vr), setStatus(text, err?)}}
 */
export function createGrid(host, model, opt = {}) {
  const doc = host.ownerDocument || document;
  ensureStyle(doc);
  const RH = opt.rowHeight || 22, OVER = 8, GUT = opt.gutter === false ? 0 : 56;
  const mk = (tag, cls, attrs = {}) => { const e = doc.createElement(tag); if (cls) e.className = cls; for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const root = mk('div', 'vgrid');
  root.style.height = opt.height || '60vh';
  const headWrap = mk('div', 'vg-headwrap');
  const head = mk('div', 'vg-head'), frow = mk('div', 'vg-frow');
  headWrap.append(head, frow);
  const body = mk('div', 'vg-body');
  const sp = mk('div', 'vg-sp'), rowsEl = mk('div', 'vg-rows');
  sp.append(rowsEl); body.append(sp);
  const status = mk('div', 'vg-status');
  const kb = mk('textarea', 'vg-kb', { 'aria-label': t('Veri tablosu'), autocomplete: 'off', spellcheck: 'false', tabindex: '0' });
  root.append(kb, headWrap, body, status);
  host.append(root);

  let editor = null, msg = '', msgErr = false, raf = 0, dragging = false, destroyed = false;
  const widths = () => model.columns.map((c) => Math.max(36, c.width || 110));
  const totalW = () => GUT + widths().reduce((a, b) => a + b, 0);
  const colLeft = (c) => { let x = GUT; const w = widths(); for (let i = 0; i < c; i++) x += w[i]; return x; };

  function drawHead() {
    const w = widths();
    const so = (k) => { const i = model.sort.findIndex((s) => s.key === k); if (i < 0) return ''; return `${model.sort[i].dir === 'asc' ? '▲' : '▼'}${model.sort.length > 1 ? i + 1 : ''}`; };
    head.innerHTML = (GUT ? `<div class="vg-h" style="width:${GUT}px;cursor:default" title="${esc(t('Satır'))}">#</div>` : '') + model.columns.map((c, i) =>
      `<div class="vg-h${c.readOnly === true ? ' ro' : ''}" data-c="${i}" style="width:${w[i]}px" title="${esc(c.title || c.label || c.key)}${c.readOnly === true ? ' ' + esc(t('(salt okunur)')) : ''} — ${esc(t('tıkla: sırala, Shift+tıkla: ikincil sıralama'))}">${opt.colLabel ? `<span class="vg-cl">${esc(opt.colLabel(i))}</span>` : ''}${esc(c.label || c.key)}${c.unit ? ` <span style="opacity:max(.6, var(--dim-min))">[${esc(c.unit)}]</span>` : ''}<span class="so">${so(c.key)}</span><span class="rz" data-rz="${i}"></span></div>`).join('');
    // süzgeç satırı (değerler korunur)
    const old = new Map([...frow.querySelectorAll('input')].map((x) => [x.dataset.k, x]));
    frow.replaceChildren();
    if (GUT) { const g = mk('div', 'vg-f'); g.style.width = GUT + 'px'; g.title = t('Süzgeç: metin (içerir), =tam, !içermez, >5, <=3, a*b, (boş), (dolu)'); g.textContent = '⧩'; g.style.textAlign = 'center'; frow.append(g); }
    model.columns.forEach((c, i) => {
      const cell = mk('div', 'vg-f'); cell.style.width = w[i] + 'px';
      const inp = old.get(c.key) || mk('input', '', { type: 'text', placeholder: t('süz…') });
      inp.dataset.k = c.key;
      if (!old.has(c.key)) inp.value = model.filters[c.key] || '';
      cell.append(inp); frow.append(cell);
    });
    head.style.width = frow.style.width = totalW() + 'px';
  }

  function drawStatus() {
    const st = model.selectionStats();
    const R = model.primary();
    const parts = [t('{shown} / {total} satır', { shown: model.rowCount.toLocaleString(numLocale()), total: model.totalRows.toLocaleString(numLocale()) })];
    parts.push(t('seçim {rows}×{cols}', { rows: R.r1 - R.r0 + 1, cols: R.c1 - R.c0 + 1 }) + (model.sel.ranges.length > 1 ? ' ' + t('(+{n} aralık)', { n: model.sel.ranges.length - 1 }) : ''));
    if (st.numeric > 1) parts.push(t('Σ {sum} · ort. {avg} · en az {min} · en çok {max}', { sum: numText(st.sum, model.decimalComma), avg: numText(st.avg, model.decimalComma), min: numText(st.min, model.decimalComma), max: numText(st.max, model.decimalComma) }));
    parts.push(t('{editCount} bekleyen değişiklik', { editCount: model.editCount }));
    const extra = opt.statusExtra?.(model);
    if (extra) parts.push(extra);
    status.innerHTML = parts.map((p) => `<span>${esc(p)}</span>`).join('') + (msg ? `<span class="${msgErr ? 'err' : ''}" title="${esc(msg)}">${esc(msg)}</span>` : '');
    opt.onStatus?.(model);
  }

  function drawRows() {
    raf = 0;
    if (destroyed) return;
    const n = model.rowCount;
    sp.style.height = Math.max(n * RH, 1) + 'px';
    sp.style.width = totalW() + 'px';
    const top = body.scrollTop, hgt = body.clientHeight || 400;
    const first = Math.max(0, Math.floor(top / RH) - OVER);
    const last = Math.min(n - 1, Math.ceil((top + hgt) / RH) + OVER);
    rowsEl.style.top = first * RH + 'px';
    const w = widths();
    const A = model.sel.active;
    const rects = model.rects();
    const inSel = (vr, c) => { for (const r of rects) if (vr >= r.r0 && vr <= r.r1 && c >= r.c0 && c <= r.c1) return true; return false; };
    let html = '';
    for (let vr = first; vr <= last; vr++) {
      const key = model.keyAt(vr);
      const dirty = model.edits.has(key);
      html += `<div class="vg-r" style="height:${RH}px;line-height:${RH - 1}px">`;
      if (GUT) html += `<div class="vg-g${dirty ? ' dirty' : ''}" data-g="${vr}" style="width:${GUT}px">${dirty ? '● ' : ''}${opt.rowLabel ? esc(opt.rowLabel(vr)) : vr + 1}</div>`;
      for (let c = 0; c < w.length; c++) {
        const col = model.columns[c];
        const cls = ['vg-c'];
        if (col.type === 'num' || col.type === 'int') cls.push('n');
        if (model.isReadOnly(vr, c)) cls.push('ro');
        if (model.isEdited(vr, c)) cls.push('ed');
        if (inSel(vr, c)) cls.push('s');
        if (A.r === vr && A.c === c) cls.push('a');
        let t = model.text(vr, c), tip = '';
        const ci = opt.cellInfo?.(vr, c); // katman: formül hücresi işareti / hata metni / ipucu
        if (ci) { if (ci.text != null) t = ci.text; if (ci.cls) cls.push(ci.cls); if (ci.title) tip = ci.title; }
        html += `<div class="${cls.join(' ')}" data-r="${vr}" data-c="${c}" style="width:${w[c]}px" title="${tip ? esc(tip) : t.length > 24 ? esc(t) : ''}">${col.type === 'bool' ? (model.value(vr, c) ? '☑' : '☐') : esc(t)}</div>`;
      }
      html += '</div>';
    }
    rowsEl.innerHTML = html;
    const ev = editor ? model.viewIndexOfKey(editor.key) : -1;
    if (ev >= 0) editor.el.style.top = ev * RH + 'px';
    drawStatus();
  }
  const request = () => { if (!raf) raf = (doc.defaultView?.requestAnimationFrame || ((f) => setTimeout(f, 16)))(drawRows); };
  function render() { drawHead(); request(); }

  function scrollTo(vr, c = null) {
    if (vr < 0) return;
    const y = vr * RH, h = body.clientHeight || 400;
    if (y < body.scrollTop) body.scrollTop = y;
    else if (y + RH > body.scrollTop + h) body.scrollTop = y + RH - h;
    if (c != null) {
      const x = colLeft(c), w = widths()[c] || 100, W = body.clientWidth || 600;
      if (x - GUT < body.scrollLeft) body.scrollLeft = Math.max(0, x - GUT);
      else if (x + w > body.scrollLeft + W) body.scrollLeft = x + w - W;
    }
  }
  const setStatus = (text, err = false) => { msg = text || ''; msgErr = err; drawStatus(); };
  const focus = () => { if (editor) { editor.el.focus(); return; } try { kb.focus({ preventScroll: true }); } catch { kb.focus(); } };
  const reportBatch = (r, what) => {
    if (r.errors?.length) setStatus(t('{what}: {applied} hücre; {invalid} geçersiz — {error}', { what, applied: r.applied, invalid: r.errors.length, error: r.errors[0].error }), true);
    else setStatus((r.skipped ? t('{what}: {applied} hücre, {skipped} salt okunur atlandı', { what, applied: r.applied, skipped: r.skipped }) : t('{what}: {applied} hücre', { what, applied: r.applied })) + (r.clipped ? ' ' + t('(tablo kenarında kırpıldı)') : ''));
  };

  // ---------------- satır içi düzenleyici
  // Satır kimliğiyle tutulur: düzenleyici açıkken görünüm değişse de değer kendi satırına yazılır
  const waiting = new Map(); // geçersiz değer yüzünden bekleyen süzgeçler
  /** fn'i düzenleyici kapanınca çalıştırır (açık hücre önce işlenir; değeri geçersizse düzeltilene dek beklenir) */
  function whenClosed(id, fn) { if (closeEditor(true, 0, 0, false)) fn(); else waiting.set(id, fn); }
  function closeEditor(commit, moveR = 0, moveC = 0, takeFocus = true) {
    if (!editor) return true;
    const { el, key, c, kind, orig } = editor;
    if (commit && el.value !== orig) { // değişmeden kapanan metin yazılmaz (gösterim yuvarlaması, satır sonu)
      const text = kind === 'bool' ? (el.checked ? 'evet' : 'hayır') : el.value;
      const vr = model.viewIndexOfKey(key), b = vr < 0 ? model.applyBatch([{ key, colKey: model.columns[c].key, text }], t('Hücre')) : null; // süzgeçle gizlenmiş satır
      const r = b ? { ok: !b.errors.length, error: b.errors[0]?.error } : model.setCell(vr, c, text);
      if (!r.ok) { el.classList.add('bad'); el.title = r.error; setStatus(r.error, true); return false; }
    }
    editor = null;
    el.remove();
    if (moveR || moveC) model.move(moveR, moveC);
    const a = model.sel.active; scrollTo(a.r, a.c);
    request(); if (takeFocus) focus();
    for (const [id, fn] of [...waiting]) { waiting.delete(id); fn(); }
    return true;
  }
  function openEditor(initial = null) {
    if (editor) return;
    const { r: vr, c } = model.sel.active;
    if (!model.rowCount || !model.colCount) return;
    if (model.isReadOnly(vr, c)) { setStatus(t('Salt okunur hücre'), true); return; }
    const col = model.columns[c];
    scrollTo(vr, c);
    let el, seek = null, orig;
    const fxText = initial == null ? opt.editText?.(vr, c) ?? null : null;
    const fx = initial != null ? String(initial).startsWith('=') : fxText != null;
    if (col.type === 'enum' && !fx) {
      el = mk('select', 'vg-edit');
      const cur = model.value(vr, c);
      const opts = optionsOf(col);
      if (col.nullable) opts.unshift({ value: '', label: '' });
      for (const o of opts) { const op = mk('option'); op.value = String(o.value ?? ''); op.textContent = o.label; if (o.value === cur) op.selected = true; el.append(op); }
      // yazılan harf(ler) seçeneği seçer; açılışta basılan tuş da sayılır (yutulursa Enter eski değeri yazardı)
      let typed = '', at = 0;
      seek = (ch) => {
        const now = Date.now(); typed = now - at < 1000 ? typed + ch : ch; at = now;
        const by = (f) => opts.findIndex((o) => lower(o[f]).startsWith(lower(typed))), i = by('label') < 0 ? by('value') : by('label');
        if (i >= 0) { el.value = String(opts[i].value ?? ''); setStatus(''); } else setStatus(parseCell(col, typed).error || '', true);
      };
      if (initial != null) for (const ch of String(initial)) seek(ch);
    } else if (col.type === 'bool' && !fx) {
      el = mk('input', 'vg-edit', { type: 'checkbox' });
      el.checked = !!model.value(vr, c);
    } else {
      const was = fxText ?? model.text(vr, c, true);
      el = !fx && (col.multiline || /\n/.test(was)) ? mk('textarea', 'vg-edit', { spellcheck: 'false' }) : mk('input', 'vg-edit', { type: 'text', spellcheck: 'false' }); // tek satırlık kutu satır sonlarını siler
      el.value = initial ?? was;
      if (initial == null) orig = el.value;
    }
    const w = widths()[c];
    Object.assign(el.style, { left: colLeft(c) + 'px', top: vr * RH + 'px', width: Math.max(w, col.type === 'bool' ? 24 : 120) + 'px', height: (el.tagName === 'TEXTAREA' ? RH * Math.min(6, Math.max(2, el.value.split('\n').length)) : RH) + 'px' });
    sp.append(el);
    editor = { el, key: model.keyAt(vr), c, kind: fx ? 'text' : col.type, orig };
    el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (seek && e.key.length === 1 && e.key !== ' ' && !isMod(e) && !e.altKey) { e.preventDefault(); seek(e.key); return; }
      if (e.key === 'Enter' && e.altKey && el.tagName === 'TEXTAREA') { e.preventDefault(); el.setRangeText('\n', el.selectionStart, el.selectionEnd, 'end'); }
      else if (e.key === 'Enter') { e.preventDefault(); closeEditor(true, e.shiftKey ? -1 : 1, 0); }
      else if (e.key === 'Tab') { e.preventDefault(); closeEditor(true, 0, e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape') { e.preventDefault(); closeEditor(false); setStatus(''); }
      else if (kind() === 'text' && el.tagName !== 'TEXTAREA' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); closeEditor(true, e.key === 'ArrowUp' ? -1 : 1, 0); }
    });
    const kind = () => (!fx && (col.type === 'enum' || col.type === 'bool') ? col.type : 'text');
    el.addEventListener('blur', () => { setTimeout(() => { if (!editor || editor.el !== el || destroyed) return; const a = doc.activeElement; closeEditor(true, 0, 0, !a || a === el || a.contains(root)); }, 0); }); // odak başka kutuya geçtiyse orada kalır
    if (!fx && (col.type === 'enum' || col.type === 'bool')) el.addEventListener('change', () => { if (col.type === 'bool') closeEditor(true); });
    el.focus();
    if (el.select && initial == null && (fx || col.type !== 'enum')) el.select();
    else if (initial != null && el.setSelectionRange) el.setSelectionRange(el.value.length, el.value.length);
  }

  // ---------------- olaylar
  const cellAt = (t) => { const x = t?.closest?.('[data-r]'); return x ? { vr: +x.dataset.r, c: +x.dataset.c } : null; };
  body.addEventListener('scroll', () => { headWrap.scrollLeft = body.scrollLeft; request(); });
  body.addEventListener('mousedown', (e) => {
    if (e.target.classList?.contains('vg-edit')) return;
    if (editor && !closeEditor(true)) { e.preventDefault(); return; }
    const g = e.target.closest?.('[data-g]');
    if (g) {
      const vr = +g.dataset.g;
      if (e.shiftKey) { const a = model.sel.active.r; model.selectRows(Math.min(a, vr), Math.max(a, vr)); } else model.selectRows(vr, vr, isModClick(e)); // macOS: ⌘+tık (Ctrl+tık sağ tıktır)
      e.preventDefault(); focus(); request(); return;
    }
    const p = cellAt(e.target);
    if (!p) return;
    e.preventDefault();
    model.select(p.vr, p.c, { extend: e.shiftKey, add: isModClick(e) && !e.shiftKey });
    dragging = true; focus(); request();
  });
  body.addEventListener('mousemove', (e) => {
    if (!dragging || !(e.buttons & 1)) { dragging = false; return; }
    const p = cellAt(e.target);
    if (!p) return;
    const last = model.sel.ranges[model.sel.ranges.length - 1];
    if (last.r1 !== p.vr || last.c1 !== p.c) { model.select(p.vr, p.c, { extend: true }); request(); }
  });
  const stopDrag = () => { dragging = false; };
  doc.addEventListener('mouseup', stopDrag);
  body.addEventListener('dblclick', (e) => {
    const p = cellAt(e.target);
    if (!p) return;
    if (model.isReadOnly(p.vr, p.c)) { opt.onActivate?.(model.rowAt(p.vr), p.vr); return; }
    model.select(p.vr, p.c); openEditor();
  });
  head.addEventListener('mousedown', (e) => {
    const rz = e.target.dataset?.rz;
    if (rz == null) return;
    e.preventDefault(); e.stopPropagation();
    const c = +rz, x0 = e.clientX, w0 = widths()[c];
    const mv = (ev) => { model.columns[c].width = Math.max(36, Math.min(900, w0 + ev.clientX - x0)); drawHead(); request(); };
    const up = () => { doc.removeEventListener('mousemove', mv); doc.removeEventListener('mouseup', up); opt.onLayout?.(Object.fromEntries(model.columns.map((cc) => [cc.key, cc.width]))); };
    doc.addEventListener('mousemove', mv); doc.addEventListener('mouseup', up);
  });
  head.addEventListener('click', (e) => {
    if (e.target.dataset?.rz != null) return;
    const h = e.target.closest?.('[data-c]');
    if (!h || !closeEditor(true, 0, 0, false)) return; // geçersiz değer açıkken satırlar yer değiştirmez
    model.toggleSort(model.columns[+h.dataset.c].key, e.shiftKey);
    drawHead(); request(); opt.onLayout?.(null);
  });
  let ft = 0;
  frow.addEventListener('input', (e) => {
    const k = e.target.dataset?.k;
    if (k == null) return;
    clearTimeout(ft);
    ft = setTimeout(() => { whenClosed(k, () => { model.setFilter(k, e.target.value); body.scrollTop = 0; request(); }); }, 160);
  });
  frow.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); if (e.key === 'Escape') { e.target.value = ''; const k = e.target.dataset.k; whenClosed(k, () => { model.setFilter(k, ''); request(); }); } focus(); } });

  kb.addEventListener('copy', (e) => { e.preventDefault(); e.clipboardData?.setData('text/plain', model.copy()); setStatus(t('Kopyalandı (Excel\'e yapıştırılabilir)')); });
  kb.addEventListener('cut', (e) => { e.preventDefault(); if (model.sel.ranges.length > 1) { setStatus(t('Birden çok aralık kesilemez; tek aralık seçin'), true); return; } /* panoya yalnız son aralık girer */ e.clipboardData?.setData('text/plain', model.copy()); reportBatch(model.clearSelection(), t('Kes')); request(); });
  kb.addEventListener('paste', (e) => {
    e.preventDefault();
    const txt = e.clipboardData?.getData('text/plain') ?? '';
    reportBatch(model.paste(txt), t('Yapıştır'));
    const a = model.sel.active; scrollTo(a.r, a.c); request();
  });
  // pano olaylarının yalnız ızgara odaktayken çalışması için seçili metin tutulur
  const primeClipboard = () => { kb.value = ' '; kb.select(); };
  kb.addEventListener('focus', primeClipboard);
  // keydown üretmeyen girişler (IME, ekran klavyesi): yazılan metinle düzenleyici açılır
  kb.addEventListener('input', () => {
    const v = kb.value.replace(/^ /, '');
    if (editor || !v) { primeClipboard(); return; }
    primeClipboard();
    openEditor(v);
  });

  kb.addEventListener('keydown', (e) => {
    if (editor) return;
    const ctrl = isMod(e);
    const k = e.key;
    const page = Math.max(1, Math.floor((body.clientHeight || 400) / RH) - 1);
    let handled = true;
    if (k === 'ArrowDown') model.move(1, 0, { extend: e.shiftKey, edge: ctrl });
    else if (k === 'ArrowUp') model.move(-1, 0, { extend: e.shiftKey, edge: ctrl });
    else if (k === 'ArrowRight') model.move(0, 1, { extend: e.shiftKey, edge: ctrl });
    else if (k === 'ArrowLeft') model.move(0, -1, { extend: e.shiftKey, edge: ctrl });
    else if (k === 'PageDown') model.move(page, 0, { extend: e.shiftKey });
    else if (k === 'PageUp') model.move(-page, 0, { extend: e.shiftKey });
    else if (k === 'Home') { if (ctrl) model.select(0, 0, { extend: e.shiftKey }); else model.select(e.shiftKey ? model.sel.ranges.at(-1).r1 : model.sel.active.r, 0, { extend: e.shiftKey }); }
    else if (k === 'End') { if (ctrl) model.select(model.rowCount - 1, model.colCount - 1, { extend: e.shiftKey }); else model.select(e.shiftKey ? model.sel.ranges.at(-1).r1 : model.sel.active.r, model.colCount - 1, { extend: e.shiftKey }); }
    else if (k === 'Tab') model.move(0, e.shiftKey ? -1 : 1);
    else if (k === 'Enter' || k === 'F2') {
      const col = model.columns[model.sel.active.c];
      if (k === 'Enter' && e.shiftKey) model.move(-1, 0);
      else if (k === 'Enter' && model.isReadOnly(model.sel.active.r, model.sel.active.c)) { opt.onActivate?.(model.rowAt(model.sel.active.r), model.sel.active.r); }
      else { openEditor(); void col; return void e.preventDefault(); }
    } else if (k === ' ' && !ctrl && model.columns[model.sel.active.c]?.type === 'bool') {
      const { r, c } = model.sel.active;
      reportBatch(model.applyBatch([{ vr: r, c, value: !model.value(r, c) }], tc('hücre', 'Onay')), t('Değiştir'));
    } else if (k === 'Delete' || k === 'Backspace') reportBatch(model.clearSelection(), t('Temizle'));
    else if (ctrl && (k === 'a' || k === 'A')) model.selectAll();
    else if (ctrl && (k === 'd' || k === 'D')) reportBatch(model.fillDown(), t('Aşağı doldur'));
    else if (ctrl && !e.shiftKey && (k === 'z' || k === 'Z')) { const l = model.undo(); setStatus(l ? t('Geri alındı: {l}', { l }) : t('Geri alınacak düzenleme yok')); }
    else if (ctrl && ((k === 'y' || k === 'Y') || (e.shiftKey && (k === 'z' || k === 'Z')))) { const l = model.redo(); setStatus(l ? t('Yinelendi: {l}', { l }) : t('Yinelenecek düzenleme yok')); }
    else if (ctrl && (k === 'c' || k === 'C' || k === 'x' || k === 'X' || k === 'v' || k === 'V')) { primeClipboard(); return; } // tarayıcı copy/cut/paste olayını üretir
    else if (k === 'Escape') { if (model.sel.ranges.length > 1 || model.primary().r1 !== model.primary().r0 || model.primary().c1 !== model.primary().c0) { model.select(model.sel.active.r, model.sel.active.c); } else handled = false; }
    else if (k.length === 1 && !ctrl && !e.altKey) { openEditor(k); e.preventDefault(); return; }
    else handled = false;
    if (handled) {
      e.preventDefault(); e.stopPropagation();
      const last = model.sel.ranges[model.sel.ranges.length - 1];
      scrollTo(last.r1, last.c1);
      request();
    }
  });

  const unsub = (() => { const prev = model.onChange; model.onChange = (w, x) => { prev?.(w, x); if (w === 'view' || w === 'edit') request(); }; return () => { model.onChange = prev; }; })();
  render();
  const api = {
    el: root, model, render, request, focus, scrollTo, setStatus, openEditor, whenClosed, drawNow: () => { if (raf) { (doc.defaultView?.cancelAnimationFrame || clearTimeout)(raf); raf = 0; } drawRows(); },
    destroy() { destroyed = true; unsub(); doc.removeEventListener('mouseup', stopDrag); root.remove(); },
    copyText: () => model.copy(),
  };
  root.vgrid = api; // otomasyon / hata ayıklama erişimi
  return api;
}
