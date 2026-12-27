// Formül motoru — değer türleri ve dönüşümler (Excel anlamına yakın). Saf mantık.
//
// Değerler: sayı (number), metin (string), mantıksal (boolean), boş (null), hata (FErr), dizi / başvuru (Arr).
// Kayan nokta uyumu: Excel 15 anlamlı basamakla gösterir ve karşılaştırır; toplama / çıkarmada sonuç işlenenlere
// göre 1e-15 göreli büyüklükten küçükse 0'a çekilir (0,1+0,2-0,3 = 0). ROUND ailesi önce 15 basamağa yuvarlar
// (2,675 → 2,68), sonra yarımı sıfırdan uzağa yuvarlar.
import { ERROR_CODES } from './lexer.js';
import { brokenDigits } from '../i18n.js';

export class FErr {
  constructor(code) { this.code = code; }
  toString() { return this.code; }
  toJSON() { return this.code; }
}
/** Paylaşılan hata nesneleri */
export const ERR = {
  NULL: new FErr('#NULL!'), DIV0: new FErr('#DIV/0!'), VALUE: new FErr('#VALUE!'), REF: new FErr('#REF!'),
  NAME: new FErr('#NAME?'), NUM: new FErr('#NUM!'), NA: new FErr('#N/A'), CYCLE: new FErr('#CYCLE!'),
};
const BY_CODE = new Map(Object.values(ERR).map((e) => [e.code, e]));
export const errOf = (code) => BY_CODE.get(code) || new FErr(code);
export const isErr = (v) => v instanceof FErr;
/** Hata metni (tr: Türkçe gösterim) */
export const errText = (e, locale = 'tr') => (locale === 'tr' ? ERROR_CODES[e.code] || e.code : e.code === '#CYCLE!' ? '#CYCLE!' : e.code);

/**
 * Dizi ya da hücre başvurusu. data: satırlar × sütunlar; ref: {sheet, r0, c0} (başvurudan geldiyse — ROW/COLUMN,
 * örtük kesişim ve ISREF için).
 */
export class Arr {
  constructor(data, ref = null) {
    this._data = data;
    this.h = data ? data.length : 0;
    this.w = this.h ? data[0].length : 0;
    this.ref = ref;
    /** Sütun destekli dizi (Arr.column): kaynak düz dizi ve başlangıç; satır dizileri gerektiğinde üretilir */
    this.col = null;
    this.off = 0;
  }
  get data() {
    if (!this._data && this.col) {
      const d = new Array(this.h);
      for (let i = 0; i < this.h; i++) { const v = this.col[this.off + i]; d[i] = [v === undefined ? null : v]; }
      this._data = d;
    }
    return this._data;
  }
  at(i, j) {
    if (this.col && !this._data) { if (j !== 0 || i < 0 || i >= this.h) return null; const v = this.col[this.off + i]; return v === undefined ? null : v; }
    const row = this.data[i]; return row ? (row[j] === undefined ? null : row[j]) : null;
  }
  /** Satır satır tüm değerler */
  *values() {
    if (this.col && !this._data) { for (let i = 0; i < this.h; i++) { const v = this.col[this.off + i]; yield v === undefined ? null : v; } return; }
    for (const row of this.data) for (const v of row) yield v;
  }
  static scalar(v) { return new Arr([[v]]); }
  /**
   * Tek sütunluk başvuru dizisi; değerler src[off … off+h-1] üzerinden okunur (kopyalanmaz). Büyük aralıkların her
   * değerlendirmede yeniden okunmasını önler (deps.js sütun önbelleği). src değerlendirme süresince değişmemeli.
   */
  static column(src, off, h, ref = null) {
    const a = new Arr(null, ref);
    a.col = src; a.off = off; a.h = h; a.w = h ? 1 : 0;
    return a;
  }
}
export const isArr = (v) => v instanceof Arr;

const SIG = 15;
/** 15 anlamlı basamağa yuvarlar (Excel gösterim hassasiyeti) */
export function round15(x) {
  if (!Number.isFinite(x) || x === 0) return x;
  return Number(x.toPrecision(SIG));
}

/** Toplama / çıkarma: işlenenlere göre çok küçük artık 0'a çekilir */
export function addSnap(a, b) {
  const s = a + b;
  if (s !== 0 && a !== 0 && b !== 0 && Math.abs(s) < Math.max(Math.abs(a), Math.abs(b)) * 1e-15) return 0;
  return s;
}

/** Yarımı sıfırdan uzağa yuvarlama (Excel ROUND); d negatif olabilir */
export function roundHalfAway(x, d = 0) {
  if (!Number.isFinite(x)) return x;
  d = Math.trunc(d);
  if (d > 15) d = 15;
  const f = Math.pow(10, Math.abs(d));
  const y = d >= 0 ? round15(x * f) : round15(x / f);
  const r = Math.sign(y) * Math.floor(Math.abs(y) + 0.5);
  const out = d >= 0 ? r / f : r * f;
  return round15(out);
}
/** mode: 'up' (sıfırdan uzağa) | 'down' (sıfıra doğru) */
export function roundDir(x, d, mode) {
  if (!Number.isFinite(x)) return x;
  d = Math.trunc(d);
  if (d > 15) d = 15;
  const f = Math.pow(10, Math.abs(d));
  const y = d >= 0 ? round15(x * f) : round15(x / f);
  const a = Math.abs(y);
  const r = Math.sign(y) * (mode === 'up' ? Math.ceil(a) : Math.floor(a));
  return round15(d >= 0 ? r / f : r * f);
}

/** Sayı → metin (Excel "Genel" biçimi: en çok 15 anlamlı basamak; çok büyük / küçükte üstel) */
export function numToText(x, locale = 'tr') {
  if (!Number.isFinite(x)) return locale === 'tr' ? '#SAYI!' : '#NUM!';
  if (x === 0) return '0';
  let s;
  const a = Math.abs(x);
  if (a >= 1e15 || a < 1e-9) {
    s = x.toExponential(14).replace(/\.?0+e/, 'e');
    const m = /^(-?[\d.]+)e([+-])(\d+)$/.exec(s);
    if (m) s = `${m[1]}E${m[2]}${m[3].padStart(2, '0')}`;
  } else {
    s = String(round15(x));
    if (/e/i.test(s)) s = Number(s).toFixed(20).replace(/0+$/, '').replace(/\.$/, '');
  }
  return locale === 'tr' ? s.replace('.', ',') : s;
}

/**
 * Metin → sayı (Excel'in örtük dönüşümü). Kabul: "12", "-3,5" / "3.5", "1.234,5" / "1,234.5", "1e3", "50%", baştaki /
 * sondaki boşluk. Tanınmazsa null.
 */
export function textToNumber(text) {
  const raw = String(text).trim();
  let s = raw.replace(/[   ]/g, '');
  if (!s) return null;
  let pct = false;
  if (s.endsWith('%')) { pct = true; s = s.slice(0, -1); }
  if (brokenDigits(raw.replace('%', ''))) return null; // "1 2" 12 değildir
  let v;
  if (/^[+-]?(\d+([.,]\d*)?|[.,]\d+)(e[+-]?\d+)?$/i.test(s)) v = Number(s.replace(',', '.'));
  else if (/^[+-]?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) v = Number(s.replace(/\./g, '').replace(',', '.'));
  else if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) v = Number(s.replace(/,/g, ''));
  else return null;
  if (!Number.isFinite(v)) return null;
  return pct ? v / 100 : v;
}

const TRUE_T = new Set(['TRUE', 'DOĞRU', 'DOGRU']);
const FALSE_T = new Set(['FALSE', 'YANLIŞ', 'YANLIS']);
/** Değer → sayı ya da hata (boş 0, mantıksal 1/0, sayısal metin) */
export function toNum(v) {
  if (typeof v === 'number') return v;
  if (v == null) return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (isErr(v)) return v;
  if (typeof v === 'string') { const n = textToNumber(v); return n == null ? ERR.VALUE : n; }
  return ERR.VALUE;
}
/** Değer → metin ya da hata */
export function toStr(v, locale = 'tr') {
  if (typeof v === 'string') return v;
  if (v == null) return '';
  if (typeof v === 'number') return numToText(v, locale);
  if (typeof v === 'boolean') return locale === 'tr' ? (v ? 'DOĞRU' : 'YANLIŞ') : v ? 'TRUE' : 'FALSE';
  if (isErr(v)) return v;
  return ERR.VALUE;
}
/** Değer → mantıksal ya da hata */
export function toBool(v) {
  if (typeof v === 'boolean') return v;
  if (v == null) return false;
  if (typeof v === 'number') return v !== 0;
  if (isErr(v)) return v;
  if (typeof v === 'string') {
    const u = v.trim().toLocaleUpperCase('tr-TR');
    if (TRUE_T.has(u)) return true;
    if (FALSE_T.has(u)) return false;
    return ERR.VALUE;
  }
  return ERR.VALUE;
}

const coll = typeof Intl !== 'undefined' ? new Intl.Collator('tr', { sensitivity: 'accent' }) : null;
/** Metin karşılaştırma (büyük/küçük harf duyarsız, Türkçe) */
export function cmpText(a, b) {
  const A = a.toLocaleUpperCase('tr-TR'), B = b.toLocaleUpperCase('tr-TR');
  if (A === B) return 0;
  return coll ? Math.sign(coll.compare(A, B)) : A < B ? -1 : 1;
}
const rank = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : typeof v === 'boolean' ? 2 : 3);
/**
 * Excel karşılaştırması: sayı < metin < mantıksal; boş, karşı tarafın türünde boş değer sayılır (0, "", YANLIŞ).
 * Sayılar 15 anlamlı basamakta karşılaştırılır.
 * @returns {-1|0|1}
 */
export function compareValues(a, b) {
  if (a == null && b == null) return 0;
  if (a == null) a = typeof b === 'number' ? 0 : typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b == null) b = typeof a === 'number' ? 0 : typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra < rb ? -1 : 1;
  if (ra === 0) { const x = round15(a), y = round15(b); return x === y ? 0 : x < y ? -1 : 1; }
  if (ra === 1) return cmpText(a, b);
  if (ra === 2) return a === b ? 0 : a ? 1 : -1;
  return 0;
}
