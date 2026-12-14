// Formül motoru — Pratt (öncelik tırmanmalı) ayrıştırıcı ve AST → metin yazıcı. Saf mantık, eval yok.
//
// İşleç önceliği (yüksekten düşüğe; Excel / LibreOffice ile aynı):
//   :  (aralık)                         90
//   -x +x (tekli; ^'dan önce bağlanır:  -2^2 = 4)   70
//   %  (sonek, /100)                    60
//   ^  (üs; soldan birleşimli: 2^3^2 = 64)          50
//   * /                                 40
//   + -                                 30
//   &  (metin birleştirme)              20
//   = <> < > <= >=                      10
// AST düğümleri:
//   {t:'num'|'str'|'bool'|'err', v}  {t:'ref', sheet, r, c, ar, ac}  {t:'range', sheet, a:{r,c,ar,ac}, b:{…}, col?: true}
//   {t:'prop', path}  {t:'name', name}  {t:'fn', name: kanonik ad, raw: yazılan ad, args}  {t:'missing'}
//   {t:'un', op, a}  {t:'pct', a}  {t:'bin', op, a, b}  {t:'paren', a}
import { tokenize, FormulaSyntaxError, MAX_ROWS, colLetters, foldName } from './lexer.js';
import { lookupFunction } from './functions.js';
import { t } from '../i18n.js';

const BIN = { '=': 10, '<>': 10, '<': 10, '>': 10, '<=': 10, '>=': 10, '&': 20, '+': 30, '-': 30, '*': 40, '/': 40, '^': 50 };
const UNARY_BP = 70, PCT_BP = 60, RANGE_BP = 90;

/** En çok iç içe derinlik (yığın taşmasına karşı) ve en uzun formül (Excel: 8192 karakter) */
export const MAX_DEPTH = 200;
export const MAX_LEN = 8192;

/**
 * Formül metnini ayrıştırır.
 * @param {string} text '=' ile ya da '=' olmadan
 * @param {{locale?: 'tr'|'en', functions?: Map}} opt functions: ek işlev tablosu (lookupFunction'a geçer)
 * @returns {object} AST
 * @throws {FormulaSyntaxError}
 */
export function parse(text, opt = {}) {
  const s = String(text ?? '');
  if (s.length > MAX_LEN) throw new FormulaSyntaxError(t('Formül çok uzun (en çok {n} karakter)', { n: MAX_LEN }), 0);
  const toks = tokenize(s, opt);
  let p = 0, depth = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const fail = (msg, tok = peek()) => { throw new FormulaSyntaxError(msg, tok?.pos ?? 0); };

  function nud(tok) {
    switch (tok.type) {
      case 'num': return { t: 'num', v: tok.value };
      case 'str': return { t: 'str', v: tok.value };
      case 'bool': return { t: 'bool', v: tok.value };
      case 'err': return { t: 'err', v: tok.value };
      case 'prop': return { t: 'prop', path: tok.value };
      case 'ref': return { t: 'ref', sheet: tok.sheet, r: tok.r, c: tok.c, ar: tok.ar, ac: tok.ac };
      case 'colrange': return { t: 'range', sheet: tok.sheet, col: true, a: { r: 0, c: tok.c0, ar: true, ac: tok.ac0 }, b: { r: MAX_ROWS - 1, c: tok.c1, ar: true, ac: tok.ac1 } };
      case 'lp': {
        const a = expr(0);
        if (peek().type !== 'rp') fail(t("')' bekleniyor"));
        next();
        return { t: 'paren', a };
      }
      case 'op':
        if (tok.value === '-' || tok.value === '+') return { t: 'un', op: tok.value, a: expr(UNARY_BP) };
        return fail(t('Beklenmeyen işleç: {op}', { op: tok.value }), tok);
      case 'name': {
        if (!tok.call) return { t: 'name', name: tok.value };
        next(); // (
        const def = lookupFunction(tok.value, opt.functions);
        const args = [];
        if (peek().type === 'rp') { next(); }
        else {
          for (;;) {
            if (peek().type === 'sep' || peek().type === 'rp') args.push({ t: 'missing' });
            else args.push(expr(0));
            const tk = next();
            if (tk.type === 'rp') break;
            if (tk.type !== 'sep') fail(t("İşlev {name}: ';' ya da ')' bekleniyor", { name: tok.value }), tk);
          }
        }
        if (def) {
          if (args.length < def.min) fail(t('{name}: en az {n} bağımsız değişken gerekli', { name: tok.value, n: def.min }), tok);
          if (def.max != null && args.length > def.max) fail(t('{name}: en çok {n} bağımsız değişken alır', { name: tok.value, n: def.max }), tok);
        }
        return { t: 'fn', name: def ? def.en : foldName(tok.value), raw: tok.value, known: !!def, args };
      }
      case 'eof': return fail(t('Formül eksik'));
      default: return fail(t('Beklenmeyen simge'), tok);
    }
  }

  function expr(rbp) {
    if (++depth > MAX_DEPTH) fail(t('Formül çok derin iç içe'));
    let left = nud(next());
    for (;;) {
      const t = peek();
      if (t.type !== 'op') break;
      const op = t.value;
      if (op === ':') {
        if (RANGE_BP <= rbp) break;
        next();
        const right = nud(next());
        left = makeRange(left, right, t);
        continue;
      }
      if (op === '%') {
        if (PCT_BP <= rbp) break;
        next();
        left = { t: 'pct', a: left };
        continue;
      }
      const bp = BIN[op];
      if (bp == null || bp <= rbp) break;
      next();
      // soldan birleşimli: sağ taraf aynı öncelikle ayrıştırılır
      left = { t: 'bin', op, a: left, b: expr(bp) };
    }
    depth--;
    return left;
  }

  function makeRange(a, b, tok) {
    const pt = (x) => (x.t === 'ref' ? { r: x.r, c: x.c, ar: x.ar, ac: x.ac, sheet: x.sheet } : null);
    const A = pt(a), B = pt(b);
    if (!A || !B) fail(t("':' iki hücre başvurusu arasında olmalı"), tok);
    if (B.sheet && A.sheet && foldName(B.sheet) !== foldName(A.sheet)) fail(t('Aralığın iki ucu aynı sayfada olmalı'), tok);
    return { t: 'range', sheet: A.sheet || B.sheet || null, a: { r: A.r, c: A.c, ar: A.ar, ac: A.ac }, b: { r: B.r, c: B.c, ar: B.ar, ac: B.ac } };
  }

  const ast = expr(0);
  if (peek().type !== 'eof') {
    const tk = peek();
    fail(tk.type === 'sep' ? t('Bağımsız değişken ayırıcı yalnız işlev içinde kullanılabilir') : tk.type === 'rp' ? t("Fazladan ')'") : t('Beklenmeyen simge'), tk);
  }
  return ast;
}

// ---------------------------------------------------------------- yazıcı

const needsQuote = (name) => !/^[A-Za-z_À-ɏ][A-Za-z0-9_.À-ɏ]*$/.test(name) || /^[A-Za-z]{1,3}[0-9]+$/.test(name);
const sheetPrefix = (sh) => (sh ? (needsQuote(sh) ? `'${sh.replace(/'/g, "''")}'!` : `${sh}!`) : '');
const cellText = (p) => `${p.ac ? '$' : ''}${colLetters(p.c)}${p.ar ? '$' : ''}${p.r + 1}`;

/** Sayıyı formül metnine yazar (en kısa gidiş-dönüş gösterimi; tr'de ',' ondalık) */
export function numberLiteral(v, locale = 'en') {
  let s = String(v);
  if (/e/.test(s)) s = s.replace('e+', 'E+').replace('e-', 'E-');
  return locale === 'tr' ? s.replace('.', ',') : s;
}

/**
 * AST → formül metni ('=' olmadan).
 * @param {object} ast
 * @param {{locale?: 'tr'|'en', names?: 'tr'|'en'|'raw', xlsx?: boolean, functions?: Map,
 *          prop?: (node) => string|null, ref?: (node) => object|null, errText?: (code) => string}} opt
 *   locale: ayırıcı ve ondalık; names: işlev adları (raw: yazıldığı gibi); xlsx: OOXML dosya biçimi (en, _xlfn. önekleri,
 *   TRUE/FALSE); prop: özellik başvurusunu metne çevirir (ör. A1 başvurusu) — null ise [yol] yazılır; ref: başvuru
 *   düğümünü değiştirir (sütun yeniden eşleme), null dönerse #REF! yazılır.
 */
export function toText(ast, opt = {}) {
  const locale = opt.xlsx ? 'en' : opt.locale || 'en';
  const names = opt.xlsx ? 'en' : opt.names || 'raw';
  const sep = locale === 'tr' ? ';' : ',';
  const w = (n) => {
    switch (n.t) {
      case 'num': return numberLiteral(n.v, locale);
      case 'str': return `"${n.v.replace(/"/g, '""')}"`;
      case 'bool': return names === 'tr' ? (n.v ? 'DOĞRU' : 'YANLIŞ') : n.v ? 'TRUE' : 'FALSE';
      case 'err': return opt.errText ? opt.errText(n.v) : n.v === '#CYCLE!' ? '#REF!' : n.v;
      case 'missing': return '';
      case 'prop': { const t = opt.prop?.(n); return t != null ? t : `[${n.path}]`; }
      case 'name': return n.name;
      case 'ref': {
        const m = opt.ref ? opt.ref(n) : n;
        if (!m) return '#REF!';
        return sheetPrefix(m.sheet) + cellText(m);
      }
      case 'range': {
        if (n.col) return `${sheetPrefix(n.sheet)}${n.a.ac ? '$' : ''}${colLetters(n.a.c)}:${n.b.ac ? '$' : ''}${colLetters(n.b.c)}`;
        const a = opt.ref ? opt.ref({ ...n.a, sheet: n.sheet, t: 'ref' }) : { ...n.a, sheet: n.sheet };
        const b = opt.ref ? opt.ref({ ...n.b, sheet: n.sheet, t: 'ref' }) : { ...n.b, sheet: n.sheet };
        if (!a || !b) return '#REF!';
        return `${sheetPrefix(a.sheet)}${cellText(a)}:${cellText(b)}`;
      }
      case 'paren': return `(${w(n.a)})`;
      case 'un': return n.op + w(n.a);
      case 'pct': return w(n.a) + '%';
      case 'bin': return w(n.a) + n.op + w(n.b);
      case 'fn': {
        const def = lookupFunction(n.name, opt.functions);
        let name;
        if (names === 'raw' || !def) name = n.raw;
        else if (names === 'tr') name = def.tr || def.en;
        else name = (opt.xlsx && def.xlfn ? '_xlfn.' : '') + def.en;
        return `${name}(${n.args.map(w).join(sep)})`;
      }
      default: return '';
    }
  };
  return w(ast);
}

/** AST'deki tüm başvuruları (hücre, aralık, özellik) ziyaret eder */
export function walk(ast, fn) {
  const v = (n) => {
    if (!n) return;
    fn(n);
    if (n.t === 'paren' || n.t === 'un' || n.t === 'pct') v(n.a);
    else if (n.t === 'bin') { v(n.a); v(n.b); }
    else if (n.t === 'fn') n.args.forEach(v);
  };
  v(ast);
}

/**
 * Göreli başvuruları kaydırır (Excel'de formül kopyalama / aşağı doldurma). Mutlak ($) bileşenler değişmez.
 * Tablo dışına taşan başvuru #REF! olur.
 * @returns {object} yeni AST
 */
export function shiftAst(ast, dr, dc) {
  const mv = (p) => {
    const r = p.ar ? p.r : p.r + dr, c = p.ac ? p.c : p.c + dc;
    return r < 0 || c < 0 || r >= MAX_ROWS ? null : { ...p, r, c };
  };
  const cp = (n) => {
    switch (n.t) {
      case 'ref': { const m = mv(n); return m ? m : { t: 'err', v: '#REF!' }; }
      case 'range': {
        if (n.col) { const a = n.a.ac ? n.a.c : n.a.c + dc, b = n.b.ac ? n.b.c : n.b.c + dc; return a < 0 || b < 0 ? { t: 'err', v: '#REF!' } : { ...n, a: { ...n.a, c: a }, b: { ...n.b, c: b } }; }
        const a = mv(n.a), b = mv(n.b);
        return a && b ? { ...n, a, b } : { t: 'err', v: '#REF!' };
      }
      case 'paren': case 'un': case 'pct': return { ...n, a: cp(n.a) };
      case 'bin': return { ...n, a: cp(n.a), b: cp(n.b) };
      case 'fn': return { ...n, args: n.args.map(cp) };
      default: return n;
    }
  };
  return cp(ast);
}
