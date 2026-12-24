// CSV çıktısının ortak kuralları (bütün raporlar) — saf mantık, DOM yok. Belge: docs/features/reports.md § XLSX ve CSV
//
// 1. Ayırıcı ve ondalık belgenin ÇIKTI DİLİNE göredir: ondalığı virgül olan dillerde (tr, de, fr, ru …) ';' ve ',',
//    ondalığı nokta olanlarda (en, zh, ja, ko, ar) ',' ve '.' — o dildeki Excel dosyayı doğrudan sütunlara açar.
// 2. Formül koruması: = + - @ (ve tam genişlikli biçimleri), sekme ya da satır başı ile başlayan METİN Excel'de formül
//    olarak çalışır ("-F2" F2 hücresinin eksisi, "=A1+K1-F2" bir toplam olur). Bu metinlerin başına ' konur; sayılar
//    ("-12,5", "+3 %") olduğu gibi kalır. İçe aktarma ' işaretini geri alır (csvUnguard).
import { decimalSep, getOutLang } from './i18n.js';

export const csvDec = (lang = getOutLang()) => (decimalSep(lang) === ',' ? ',' : '.');
export const csvSep = (lang = getOutLang()) => (csvDec(lang) === ',' ? ';' : ',');

const RISKY = /^[\s\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2060-\u2069\u061c]*[=+\-@\uff1d\uff0b\uff0d\uff20]|^[\t\r\n]/;
const NUMERIC = /^\s*[+-]?\s?\d[\d.,\s\u00a0\u202f']*(e[+-]?\d+)?\s*[%‰°]?\s*$|^\s*[+-]?[.,]\d+\s*$|^\s*[-+]+\s*$/i;
/** Formül olarak çalışabilecek metnin başına ' koyar */
export const csvGuard = (s) => (RISKY.test(s) && !NUMERIC.test(s) ? "'" + s : s);
/** csvGuard'ın tersi (içe aktarma) */
export const csvUnguard = (s) => (typeof s === 'string' && s[0] === "'" && RISKY.test(s.slice(1)) && !NUMERIC.test(s.slice(1)) ? s.slice(1) : s);

/** Hücre metni: number tipi çıktı dilinin ondalığıyla (gruplamasız), metin formül korumalı */
export function csvValue(v, dec = csvDec()) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v).replace('.', dec) : '';
  return csvGuard(String(v));
}
/** Hücre: yalnız gerektiğinde tırnaklı */
export function csvCell(v, sep = csvSep(), dec = csvDec()) {
  const s = csvValue(v, dec);
  return s.includes(sep) || /["\r\n;]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
/** Hücre: her zaman tırnaklı */
export const csvCellQ = (v) => `"${csvValue(v).replace(/"/g, '""')}"`;
/** Satır */
export const csvRow = (cells, cell = csvCell) => cells.map((v) => cell(v)).join(csvSep());
