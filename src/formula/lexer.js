// Formül motoru — sözcük çözümleyici (lexer). Saf mantık, DOM yok, eval yok.
//
// Desteklenen sözdizimi (Excel / LibreOffice Calc formül dilinin ızgara için gereken alt kümesi; ECMA-376 Bölüm 1
// §18.17 "Formulas" dilbilgisinden bağımsız olarak yeniden yazıldı):
//   sayı        12  3,5 (tr) / 3.5  1e-3  ,5
//   metin       "abc"  ("" → ")
//   mantıksal   TRUE / FALSE / DOĞRU / YANLIŞ (DOGRU / YANLIS)
//   hata        #DIV/0! #N/A #NAME? #NULL! #NUM! #REF! #VALUE! ve Türkçe karşılıkları (#SAYI/0! #YOK #AD? …), #DÖNGÜ!
//   başvuru     A1  $A$1  Sayfa!A1  'Sayfa adı'!A1  A:A (tüm sütun; aralık belirteci olarak)
//   özellik     [alan]  [Devre.Ib]  [P1/3.Ib] — nesne / satır özelliği başvurusu (ızgara katmanı çözer)
//   işleçler    + - * / ^ & = <> < > <= >= % :  ( )
//   ayırıcı     ';' her yerel ayarda; ',' yalnız 'en' yerel ayarında (tr'de ',' ondalık ayırıcıdır)
// Yerel ayar: 'tr' (Türkçe Excel: ';' ayırıcı, ',' ondalık; '.' ondalık da kabul edilir) ya da 'en' (',' ayırıcı, '.' ondalık).

import { t } from '../i18n.js';

export class FormulaSyntaxError extends Error {
  constructor(message, pos = 0) { super(message); this.name = 'FormulaSyntaxError'; this.pos = pos; }
}

/** Excel sınırları: satır 1 048 576, sütun 16 384 (XFD) */
export const MAX_ROWS = 1048576;
export const MAX_COLS = 16384;

/** Hata kodları (kanonik İngilizce) → Türkçe gösterim. CYCLE VoltCAD'e özgüdür (Excel döngüde uyarı verip 0 gösterir). */
export const ERROR_CODES = {
  '#NULL!': '#BOŞ!', '#DIV/0!': '#SAYI/0!', '#VALUE!': '#DEĞER!', '#REF!': '#BAŞV!', '#NAME?': '#AD?', '#NUM!': '#SAYI!',
  '#N/A': '#YOK', '#CYCLE!': '#DÖNGÜ!',
};
const fold = (s) => String(s).toLocaleUpperCase('tr-TR').replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C');
const ERR_LOOKUP = new Map();
for (const [en, tr] of Object.entries(ERROR_CODES)) { ERR_LOOKUP.set(fold(en), en); ERR_LOOKUP.set(fold(tr), en); }
ERR_LOOKUP.set('#DONGU!', '#CYCLE!');
/** Hata metni → kanonik kod (tanınmazsa null) */
export function errorCode(text) { return ERR_LOOKUP.get(fold(text)) || null; }
/** Türkçe / ASCII katlama (işlev adı ve hata eşlemesi için): büyük harf, İ→I, Ş→S, Ğ→G, Ü→U, Ö→O, Ç→C */
export const foldName = fold;

/** Sütun harfi → 0 tabanlı dizin (A → 0); geçersizse -1 */
export function colIndex(letters) {
  const s = String(letters).toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(s)) return -1;
  let n = 0;
  for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1 < MAX_COLS ? n - 1 : -1;
}
/** 0 tabanlı dizin → sütun harfi (0 → A) */
export function colLetters(i) {
  let n = Math.floor(i) + 1, s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

const isDigit = (c) => c >= '0' && c <= '9';
const ID_START = /[A-Za-z_À-ɏ\\]/;
const ID_PART = /[A-Za-z0-9_.À-ɏ]/;
const ERR_RE = /^#(?:DIV\/0!|N\/A|NAME\?|NULL!|NUM!|REF!|VALUE!|CYCLE!|SAYI\/0!|YOK|AD\?|BOŞ!|BOS!|SAYI!|BAŞV!|BASV!|DEĞER!|DEGER!|DÖNGÜ!|DONGU!)/i;
const REF_RE = /^(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,7})/;
const COLRANGE_RE = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_(.!])/;

/**
 * Formül metnini belirteçlere böler. Baştaki '=' atılır.
 * Belirteç: {type, value, pos, ...}; type: num | str | bool | err | ref | colrange | prop | name | op | lp | rp | sep | eof
 * @param {string} text
 * @param {{locale?: 'tr'|'en'}} opt
 */
export function tokenize(text, { locale = 'tr' } = {}) {
  const s = String(text ?? '');
  const out = [];
  let i = 0;
  if (s[0] === '=') i = 1;
  const n = s.length;
  const tr = locale !== 'en';
  const prevIsValue = () => {
    const p = out[out.length - 1];
    return p && (p.type === 'num' || p.type === 'str' || p.type === 'bool' || p.type === 'err' || p.type === 'ref' || p.type === 'colrange' || p.type === 'prop' || p.type === 'rp' || p.type === 'name' || (p.type === 'op' && p.value === '%'));
  };
  while (i < n) {
    const c = s[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === ' ') { i++; continue; }
    const start = i;
    // sayı
    if (isDigit(c) || ((c === '.' || (tr && c === ',')) && isDigit(s[i + 1] || '') && !prevIsValue())) {
      let j = i;
      while (j < n && isDigit(s[j])) j++;
      // başvuru mu? (ör. "1" ardından harf değil) — sayı harfle başlayan başvurularla karışmaz
      let num = s.slice(i, j);
      if ((s[j] === '.' || (tr && s[j] === ',')) && isDigit(s[j + 1] || '')) {
        let k = j + 1;
        while (k < n && isDigit(s[k])) k++;
        num += '.' + s.slice(j + 1, k);
        j = k;
      } else if (s[j] === '.' && !isDigit(s[j + 1] || '')) {
        j++; // "5." → 5
      }
      if ((s[j] === 'e' || s[j] === 'E') && (isDigit(s[j + 1] || '') || ((s[j + 1] === '+' || s[j + 1] === '-') && isDigit(s[j + 2] || '')))) {
        let k = j + 1;
        if (s[k] === '+' || s[k] === '-') k++;
        while (k < n && isDigit(s[k])) k++;
        num += s.slice(j, k);
        j = k;
      }
      const v = Number(num.startsWith('.') ? '0' + num : num);
      if (!Number.isFinite(v)) throw new FormulaSyntaxError(t('Geçersiz sayı: {text}', { text: s.slice(i, j) }), i);
      out.push({ type: 'num', value: v, pos: start });
      i = j;
      continue;
    }
    // metin
    if (c === '"') {
      let j = i + 1, buf = '';
      for (;;) {
        if (j >= n) throw new FormulaSyntaxError(t('Kapanmayan metin (")'), i);
        if (s[j] === '"') { if (s[j + 1] === '"') { buf += '"'; j += 2; continue; } j++; break; }
        buf += s[j++];
      }
      out.push({ type: 'str', value: buf, pos: start });
      i = j;
      continue;
    }
    // tırnaklı sayfa adı: 'Sayfa adı'!A1
    if (c === "'") {
      let j = i + 1, buf = '';
      for (;;) {
        if (j >= n) throw new FormulaSyntaxError(t("Kapanmayan sayfa adı (')"), i);
        if (s[j] === "'") { if (s[j + 1] === "'") { buf += "'"; j += 2; continue; } j++; break; }
        buf += s[j++];
      }
      if (s[j] !== '!') throw new FormulaSyntaxError(t("Sayfa adından sonra '!' bekleniyor"), j);
      i = j + 1;
      const r = readRef(s, i, buf, start);
      if (!r) throw new FormulaSyntaxError(t("Sayfa başvurusu geçersiz: '{ref}'!", { ref: buf }), i);
      out.push(r.tok); i = r.end;
      continue;
    }
    // hata değişmezi
    if (c === '#') {
      const m = ERR_RE.exec(s.slice(i));
      if (!m) throw new FormulaSyntaxError(t('Tanınmayan hata değeri: {text}', { text: s.slice(i, i + 8) }), i);
      out.push({ type: 'err', value: errorCode(m[0]), pos: start });
      i += m[0].length;
      continue;
    }
    // özellik başvurusu [..]; iç köşeli ayraçlar dengeli olmalı: "etiket [birim]" alan adı → [L [m]], [Devre.Ib [A]]
    if (c === '[') {
      let j = i + 1, depth = 1;
      for (; j < n; j++) { if (s[j] === '[') depth++; else if (s[j] === ']' && --depth === 0) break; }
      if (j >= n) throw new FormulaSyntaxError(t("Kapanmayan özellik başvurusu ('[')"), i);
      const path = s.slice(i + 1, j).trim();
      if (!path) throw new FormulaSyntaxError(t('Boş özellik başvurusu []'), i);
      out.push({ type: 'prop', value: path, pos: start });
      i = j + 1;
      continue;
    }
    // tüm sütun aralığı A:A / $A:$C
    if (c === '$' || /[A-Za-z]/.test(c)) {
      const m = COLRANGE_RE.exec(s.slice(i));
      if (m && colIndex(m[2]) >= 0 && colIndex(m[4]) >= 0) {
        out.push({ type: 'colrange', sheet: null, c0: colIndex(m[2]), c1: colIndex(m[4]), ac0: !!m[1], ac1: !!m[3], pos: start });
        i += m[0].length;
        continue;
      }
    }
    // A1 başvurusu (ardından '(' ya da ad karakteri gelmemeli: LOG10( işlevdir)
    if (c === '$' || /[A-Za-z]/.test(c)) {
      const r = readRef(s, i, null, start);
      if (r) { out.push(r.tok); i = r.end; continue; }
    }
    // ad: işlev, mantıksal, sayfa öneki
    if (ID_START.test(c)) {
      let j = i + 1;
      while (j < n && ID_PART.test(s[j])) j++;
      const name = s.slice(i, j);
      if (s[j] === '!') {
        const r = readRef(s, j + 1, name, start);
        if (!r) throw new FormulaSyntaxError(t('Sayfa başvurusu geçersiz: {ref}!', { ref: name }), j);
        out.push(r.tok); i = r.end;
        continue;
      }
      let k = j;
      while (k < n && (s[k] === ' ' || s[k] === '\t')) k++;
      const call = s[k] === '(';
      const F = fold(name);
      if (!call && (F === 'TRUE' || F === 'DOGRU')) out.push({ type: 'bool', value: true, pos: start });
      else if (!call && (F === 'FALSE' || F === 'YANLIS')) out.push({ type: 'bool', value: false, pos: start });
      else out.push({ type: 'name', value: name, call, pos: start });
      i = j;
      continue;
    }
    // iki karakterli işleçler
    const two = s.slice(i, i + 2);
    if (two === '<>' || two === '<=' || two === '>=') { out.push({ type: 'op', value: two, pos: start }); i += 2; continue; }
    if ('+-*/^&=<>%:'.includes(c)) { out.push({ type: 'op', value: c, pos: start }); i++; continue; }
    if (c === '(') { out.push({ type: 'lp', pos: start }); i++; continue; }
    if (c === ')') { out.push({ type: 'rp', pos: start }); i++; continue; }
    if (c === ';' || (!tr && c === ',')) { out.push({ type: 'sep', pos: start }); i++; continue; }
    if (c === ',' && tr) throw new FormulaSyntaxError(t("Türkçe yazımda bağımsız değişken ayırıcı ';' olmalı (',' ondalık ayırıcıdır)"), i);
    if (c === '{') throw new FormulaSyntaxError(t('Dizi sabitleri ({…}) desteklenmez'), i);
    throw new FormulaSyntaxError(t('Beklenmeyen karakter: {ch}', { ch: c }), i);
  }
  out.push({ type: 'eof', pos: n });
  return out;
}

function readRef(s, i, sheet, start) {
  const m = REF_RE.exec(s.slice(i));
  if (!m) return null;
  const next = s[i + m[0].length] || '';
  if (/[A-Za-z0-9_.!(À-ɏ]/.test(next)) return null; // LOG10( işlev, A1B ad, vb.
  // boşluktan sonra '(' gelirse de işlevdir
  let k = i + m[0].length;
  while (s[k] === ' ') k++;
  if (s[k] === '(') return null;
  const c = colIndex(m[2]);
  const r = Number(m[4]) - 1;
  if (c < 0 || r < 0 || r >= MAX_ROWS) return null;
  return { tok: { type: 'ref', sheet, r, c, ar: !!m[3], ac: !!m[1], pos: start }, end: i + m[0].length };
}
