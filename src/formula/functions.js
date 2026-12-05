// Formül motoru — işlev tablosu (İngilizce ve Türkçe adlar; Türkçe karakterli adlar ASCII yazımla da tanınır:
// EĞER = EGER, DÜŞEYARA = DUSEYARA). Davranış Excel / LibreOffice Calc belgelenmiş anlamına göre yeniden yazıldı
// (kod kopyalanmadı); sınır durumları (boş hücre, metin, hata yayılımı, #SAYI!/#YOK) testlerde Excel sonuçlarıyla
// denetlenir. Ek işlevler (ör. VoltCAD VC.PARAM) parse/evaluate'e Map olarak verilir: registerFunction ya da opt.functions.
//
// İşlev tanımı: {en, tr, min, max, fn(args, ctx), lazy?, array?, xlfn?, refArgs?}
//   lazy: bağımsız değişkenler AST olarak gelir, ctx.ev(node) ile değerlendirilir (EĞER, EĞERHATA, VE kısa devre değil)
//   array: bağımsız değişkenler dizi bağlamında değerlendirilir (TOPLA.ÇARPIM: (A1:A3>1)*B1:B3)
//   xlfn: XLSX dosyasında '_xlfn.' önekiyle yazılır (Excel 2010+ işlevleri; ECMA-376 + MS-XLSX ek işlev listesi)
import {
  ERR, isErr, isArr, Arr, toNum, toStr, toBool, compareValues, round15, roundHalfAway, roundDir, textToNumber, numToText, cmpText, addSnap,
} from './values.js';
import { foldName } from './lexer.js';

const TABLE = new Map();
const DEFS = [];

/** İşlev ekler (tablo hem İngilizce hem Türkçe adla, katlanmış olarak dizinlenir) */
export function registerFunction(def, table = TABLE) {
  const d = { min: 0, max: null, ...def };
  for (const n of [d.en, d.tr, ...(d.aliases || [])]) if (n) table.set(foldName(n), d);
  if (table === TABLE) DEFS.push(d);
  return d;
}
/** Yazılan ad → katlanmış arama anahtarı (toLocaleUpperCase her değerlendirmede pahalı) */
const LOOKUP_KEYS = new Map();
/** Ad → tanım (önce ek tablo) */
export function lookupFunction(name, extra = null) {
  let k = LOOKUP_KEYS.get(name);
  if (k === undefined) {
    k = foldName(name).replace(/^_XLFN\./, '').replace(/^_XLWS\./, '');
    if (LOOKUP_KEYS.size > 4096) LOOKUP_KEYS.clear();
    LOOKUP_KEYS.set(name, k);
  }
  return (extra && extra.get(k)) || TABLE.get(k) || null;
}
/** Yerleşik işlev listesi (belgeleme / otomatik tamamlama) */
export const listFunctions = () => DEFS.slice();

// ---------------------------------------------------------------- yardımcılar

/** Skaler değer (dizi / başvuru → örtük kesişim) */
const sc = (ctx, v) => (isArr(v) ? ctx.scalar(v) : v);
const num = (ctx, v) => toNum(sc(ctx, v));
const str = (ctx, v) => toStr(sc(ctx, v), ctx.locale);
const bool = (ctx, v) => toBool(sc(ctx, v));
const isMissing = (v) => v === undefined;
const optNum = (ctx, v, def) => (isMissing(v) || v === null ? def : num(ctx, v));
const firstErr = (...xs) => xs.find(isErr);
const asArr = (v) => (isArr(v) ? v : Arr.scalar(v));

/**
 * Toplama türü işlevler için sayılar. Başvuru / dizideki metin, mantıksal ve boşlar atlanır; doğrudan yazılan
 * mantıksal ve sayısal metin sayılır, sayısal olmayan doğrudan metin #DEĞER!. Hata yayılır.
 * @returns {number[] | FErr}
 */
function nums(args, ctx, { direct = true } = {}) {
  const out = [];
  for (const a of args) {
    if (isMissing(a)) continue;
    if (isArr(a) && a.col && !a._data) {
      const src = a.col, end = a.off + a.h;
      for (let i = a.off; i < end; i++) { const v = src[i]; if (typeof v === 'number') out.push(v); else if (isErr(v)) return v; }
    } else if (isArr(a)) {
      for (const v of a.values()) { if (typeof v === 'number') out.push(v); else if (isErr(v)) return v; }
    } else if (direct) {
      if (a == null) { out.push(0); continue; }
      const n = toNum(a);
      if (isErr(n)) return n;
      out.push(n);
    }
  }
  return out;
}
const sum = (xs) => { let s = 0; for (const x of xs) s = addSnap(s, x); return s; };

/**
 * Sütun destekli tek aralığın TOPLA'sı, aynı başlangıçlı önceki toplamın kaldığı yerden sürdürülerek (soldan katlama
 * aynı sırayla yapıldığından sonuç nums + sum ile birebir aynıdır). Bellek kaynak dizideki sumMemo'dadır: başlangıç →
 * {end, s, err}; deps.js değeri değişen satırı kapsayan kayıtları siler. Birikimli toplam O(n²) → O(n).
 */
function columnSum(a) {
  const src = a.col, off = a.off, end = a.off + a.h;
  let memo = src.sumMemo;
  if (!memo) src.sumMemo = memo = new Map();
  let m = memo.get(off);
  if (!m || m.end > end) m = { end: off, s: 0, err: null };
  let { s, err } = m;
  for (let i = m.end; i < end && !err; i++) { const v = src[i]; if (typeof v === 'number') s = addSnap(s, v); else if (isErr(v)) err = v; }
  memo.set(off, { end, s, err });
  return err || s;
}

// ---------------- ölçüt (EĞERSAY / ETOPLA ailesi)

function wildRe(pattern) {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '~' && i + 1 < pattern.length && '*?~'.includes(pattern[i + 1])) { re += '\\' + pattern[++i]; continue; }
    if (ch === '*') re += '[\\s\\S]*';
    else if (ch === '?') re += '[\\s\\S]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$', 'iu');
}
const hasWild = (s) => /(^|[^~])[*?]/.test(s);
const upTr = (s) => s.toLocaleUpperCase('tr-TR');

/** Ölçüt → eşleşme işlevi (Excel: "<5", ">=2", "<>a", "=x", "a*", 5, DOĞRU, "" boş) */
export function compileCriterion(crit, locale = 'tr') {
  if (isErr(crit)) return () => false;
  if (typeof crit === 'number') return (v) => (typeof v === 'number' ? round15(v) === round15(crit) : typeof v === 'string' && textToNumber(v) === crit);
  if (typeof crit === 'boolean') return (v) => v === crit;
  if (crit == null) return (v) => v == null || v === '' ;
  const s = String(crit);
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(s);
  const op = m[1] || '', rest = m[2];
  const n = rest.trim() === '' ? null : textToNumber(rest);
  const B = upTr(rest);
  const boolArg = B === 'TRUE' || B === 'DOĞRU' || B === 'DOGRU' ? true : B === 'FALSE' || B === 'YANLIŞ' || B === 'YANLIS' ? false : null;
  if (rest === '') {
    if (op === '') return (v) => v == null || v === '';
    if (op === '=') return (v) => v == null || v === '';
    if (op === '<>') return (v) => !(v == null || v === '');
    return () => false;
  }
  if (n != null) {
    const cmp = (v) => {
      const x = typeof v === 'number' ? v : null;
      if (x == null) return null;
      const a = round15(x), b = round15(n);
      return a === b ? 0 : a < b ? -1 : 1;
    };
    switch (op) {
      case '': case '=': return (v) => cmp(v) === 0 || (typeof v === 'string' && textToNumber(v) === n);
      case '<>': return (v) => !(cmp(v) === 0 || (typeof v === 'string' && textToNumber(v) === n));
      case '<': return (v) => cmp(v) === -1;
      case '<=': return (v) => { const c = cmp(v); return c === -1 || c === 0; };
      case '>': return (v) => cmp(v) === 1;
      case '>=': return (v) => { const c = cmp(v); return c === 1 || c === 0; };
    }
  }
  if (boolArg != null && (op === '' || op === '=' || op === '<>')) return op === '<>' ? (v) => v !== boolArg : (v) => v === boolArg;
  if (op === '' || op === '=' || op === '<>') {
    const eq = hasWild(rest) ? ((re) => (v) => typeof v === 'string' && re.test(v))(wildRe(rest)) : (v) => typeof v === 'string' && cmpText(v, rest) === 0;
    return op === '<>' ? (v) => !eq(v) : eq;
  }
  return (v) => {
    if (typeof v !== 'string') return false;
    const c = cmpText(v, rest);
    return op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : c >= 0;
  };
}

/** ...IFS ölçüt çiftlerinden eşleşen konumlar; boyutlar uyuşmazsa #DEĞER! */
function ifsMask(pairs, ctx, h, w) {
  const mask = new Array(h * w).fill(true);
  for (let k = 0; k < pairs.length; k += 2) {
    const rng = asArr(pairs[k]);
    if (rng.h !== h || rng.w !== w) return ERR.VALUE;
    const crit = sc(ctx, pairs[k + 1]);
    if (isErr(crit)) return crit;
    const f = compileCriterion(crit, ctx.locale);
    for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) if (mask[i * w + j] && !f(rng.at(i, j))) mask[i * w + j] = false;
  }
  return mask;
}
/** EĞERSAY ailesi tek ölçüt: (aralık, ölçüt, [toplam aralığı]) → toplam aralığından eşleşen değerler (sum aralığı ilk hücreden aralık boyutunda) */
function ifMatches(ctx, range, crit, sumRange) {
  const r = asArr(range);
  const c = sc(ctx, crit);
  if (isErr(c)) return c;
  const f = compileCriterion(c, ctx.locale);
  const s = sumRange === undefined ? r : asArr(sumRange);
  const out = [];
  for (let i = 0; i < r.h; i++) for (let j = 0; j < r.w; j++) if (f(r.at(i, j))) out.push(s.ref && (i >= s.h || j >= s.w) ? ctx.cellAt?.(s.ref, i, j) ?? null : s.at(i, j));
  return out;
}

// ---------------- arama

/** Tam eşleşme (metinde büyük/küçük harf duyarsız; wild: joker) */
function eqLookup(a, b, wild) {
  if (typeof a === 'string' && typeof b === 'string') {
    if (wild && hasWild(a)) return wildRe(a).test(b);
    return cmpText(a, b) === 0;
  }
  if (typeof a === 'number' && typeof b === 'number') return round15(a) === round15(b);
  return a === b && a != null;
}
/** Sıralı dizide yaklaşık arama: v'den küçük ya da eşit son öğe (aynı türden); desc: büyük ya da eşit (KAÇINCI -1) */
function approxIndex(list, v, desc = false) {
  let best = -1;
  const t = typeof v;
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    if (x == null || typeof x !== t) continue;
    const c = compareValues(x, v);
    if (!desc) { if (c <= 0) best = i; else break; }
    else { if (c >= 0) best = i; else break; }
  }
  return best;
}
const exactIndex = (list, v, wild = true, rev = false) => {
  if (rev) { for (let i = list.length - 1; i >= 0; i--) if (eqLookup(v, list[i], wild)) return i; return -1; }
  for (let i = 0; i < list.length; i++) if (eqLookup(v, list[i], wild)) return i;
  return -1;
};
const column = (a, j) => Array.from({ length: a.h }, (_, i) => a.at(i, j));
const rowOf = (a, i) => Array.from({ length: a.w }, (_, j) => a.at(i, j));
/** Tek satır / tek sütun dizisi → düz liste; ikisi de değilse null */
const vector = (a) => (a.h === 1 ? rowOf(a, 0) : a.w === 1 ? column(a, 0) : null);

/** Dizi sonucunu (alt aralık) başvuru bilgisi korunarak kurar */
function subArr(a, i0, j0, h, w) {
  const data = [];
  for (let i = 0; i < h; i++) { const row = []; for (let j = 0; j < w; j++) row.push(a.at(i0 + i, j0 + j)); data.push(row); }
  return new Arr(data, a.ref ? { sheet: a.ref.sheet, r0: a.ref.r0 + i0, c0: a.ref.c0 + j0 } : null);
}

// ---------------- metin

const upper = (s, ctx) => (ctx.locale === 'tr' ? s.toLocaleUpperCase('tr-TR') : s.toUpperCase());
const lowerS = (s, ctx) => (ctx.locale === 'tr' ? s.toLocaleLowerCase('tr-TR') : s.toLowerCase());
const chars = (s) => Array.from(s);

/** METNEÇEVİR / TEXT biçimi (alt küme): 0, 0.00, #,##0.00, 0%, 0.00E+00, "metin"; tr yerel ayarında ',' ondalık '.' binlik */
export function formatNumber(x, fmt, locale = 'tr') {
  const dec = locale === 'tr' ? ',' : '.', grp = locale === 'tr' ? '.' : ',';
  let f = String(fmt);
  if (/^(genel|general)$/i.test(f.trim())) return numToText(x, locale);
  const lit = [];
  f = f.replace(/"([^"]*)"/g, (m, t) => { lit.push(t); return `\u0001${lit.length - 1}\u0001`; });
  const pct = (f.match(/%/g) || []).length;
  if (pct) x *= Math.pow(100, pct);
  const m = /([#0?][#0?.,]*(?:[eE][+-]0+)?)/.exec(f);
  if (!m) return f.replace(/\u0001(\d+)\u0001/g, (_, k) => lit[+k]);
  let body = m[1];
  // yerel ayarı tr ise biçimde ',' ondalık, '.' binlik
  if (locale === 'tr') body = body.replace(/[.,]/g, (c) => (c === ',' ? '.' : ','));
  const expM = /[eE]([+-])(0+)$/.exec(body);
  let out;
  if (expM) {
    const mant = body.slice(0, expM.index);
    const decs = (mant.split('.')[1] || '').length;
    let e = x === 0 ? 0 : Math.floor(Math.log10(Math.abs(x)));
    let mv = roundHalfAway(x / Math.pow(10, e), decs);
    if (Math.abs(mv) >= 10) { e++; mv = roundHalfAway(x / Math.pow(10, e), decs); }
    out = `${mv.toFixed(decs).replace('.', dec)}E${e < 0 ? '-' : expM[1] === '+' ? '+' : ''}${String(Math.abs(e)).padStart(expM[2].length, '0')}`;
  } else {
    const [ip, fp = ''] = body.split('.');
    const decs = fp.replace(/[^0#?]/g, '').length;
    const minDec = (fp.match(/0/g) || []).length;
    const useGrp = ip.includes(',');
    const minInt = (ip.match(/0/g) || []).length;
    const r = roundHalfAway(Math.abs(x), decs);
    let [is, fs = ''] = r.toFixed(decs).split('.');
    while (fs.length > minDec && fs.endsWith('0')) fs = fs.slice(0, -1);
    if (is === '0' && minInt === 0) is = '';
    is = is.padStart(minInt, '0');
    if (useGrp) is = is.replace(/\B(?=(\d{3})+(?!\d))/g, grp);
    out = (x < 0 && r !== 0 ? '-' : '') + is + (fs ? dec + fs : '');
  }
  return (f.slice(0, m.index) + out + f.slice(m.index + m[1].length)).replace(/\u0001(\d+)\u0001/g, (_, k) => lit[+k]);
}

// ---------------------------------------------------------------- tanımlar

const R = registerFunction;
const math1 = (en, tr, f, dom = null) => R({
  en, tr, min: 1, max: 1, fn: ([a], ctx) => {
    const x = num(ctx, a); if (isErr(x)) return x;
    if (dom && !dom(x)) return ERR.NUM;
    const y = f(x); return Number.isFinite(y) ? y : ERR.NUM;
  },
});

// ---- matematik
R({ en: 'SUM', tr: 'TOPLA', min: 1, fn: (a, ctx) => { if (a.length === 1 && isArr(a[0]) && a[0].col && !a[0]._data) return columnSum(a[0]); const xs = nums(a, ctx); return isErr(xs) ? xs : sum(xs); } });
R({ en: 'PRODUCT', tr: 'ÇARPIM', min: 1, fn: (a, ctx) => { const xs = nums(a, ctx); if (isErr(xs)) return xs; if (!xs.length) return 0; let p = 1; for (const x of xs) p *= x; return Number.isFinite(p) ? p : ERR.NUM; } });
R({ en: 'SUMSQ', tr: 'TOPKARE', min: 1, fn: (a, ctx) => { const xs = nums(a, ctx); return isErr(xs) ? xs : sum(xs.map((x) => x * x)); } });
R({ en: 'ROUND', tr: 'YUVARLA', min: 2, max: 2, fn: ([x, d], ctx) => { const a = num(ctx, x), b = num(ctx, d); return firstErr(a, b) || roundHalfAway(a, b); } });
R({ en: 'ROUNDUP', tr: 'YUKARIYUVARLA', min: 2, max: 2, fn: ([x, d], ctx) => { const a = num(ctx, x), b = num(ctx, d); return firstErr(a, b) || roundDir(a, b, 'up'); } });
R({ en: 'ROUNDDOWN', tr: 'AŞAĞIYUVARLA', min: 2, max: 2, fn: ([x, d], ctx) => { const a = num(ctx, x), b = num(ctx, d); return firstErr(a, b) || roundDir(a, b, 'down'); } });
R({ en: 'TRUNC', tr: 'NSAT', min: 1, max: 2, fn: ([x, d], ctx) => { const a = num(ctx, x), b = optNum(ctx, d, 0); return firstErr(a, b) || roundDir(a, b, 'down'); } });
math1('INT', 'TAMSAYI', (x) => Math.floor(round15(x)));
math1('ABS', 'MUTLAK', Math.abs);
math1('SQRT', 'KAREKÖK', Math.sqrt, (x) => x >= 0);
math1('EXP', 'ÜS', Math.exp);
math1('LN', 'LN', Math.log, (x) => x > 0);
math1('LOG10', 'LOG10', Math.log10, (x) => x > 0);
math1('SIN', 'SİN', Math.sin);
math1('COS', 'COS', Math.cos);
math1('TAN', 'TAN', Math.tan);
math1('ASIN', 'ASİN', Math.asin, (x) => x >= -1 && x <= 1);
math1('ACOS', 'ACOS', Math.acos, (x) => x >= -1 && x <= 1);
math1('ATAN', 'ATAN', Math.atan);
math1('SINH', 'SİNH', Math.sinh);
math1('COSH', 'COSH', Math.cosh);
math1('TANH', 'TANH', Math.tanh);
math1('DEGREES', 'DERECE', (x) => (x * 180) / Math.PI);
math1('RADIANS', 'RADYAN', (x) => (x * Math.PI) / 180);
math1('SIGN', 'İŞARET', (x) => (x > 0 ? 1 : x < 0 ? -1 : 0));
math1('EVEN', 'ÇİFT', (x) => { const a = Math.ceil(round15(Math.abs(x))); return Math.sign(x) * (a % 2 ? a + 1 : a); });
math1('ODD', 'TEK', (x) => { let a = Math.ceil(round15(Math.abs(x))); if (a % 2 === 0) a += 1; return x < 0 ? -a : a; });
math1('FACT', 'ÇARPINIM', (x) => { let p = 1; for (let i = 2; i <= Math.floor(x); i++) p *= i; return p; }, (x) => x >= 0 && x < 171);
R({ en: 'LOG', tr: 'LOG', min: 1, max: 2, fn: ([x, b], ctx) => { const a = num(ctx, x), c = optNum(ctx, b, 10); const e = firstErr(a, c); if (e) return e; if (a <= 0 || c <= 0) return ERR.NUM; if (c === 1) return ERR.DIV0; return Math.log(a) / Math.log(c); } });
R({ en: 'PI', tr: 'Pİ', min: 0, max: 0, fn: () => Math.PI });
R({ en: 'POWER', tr: 'KUVVET', min: 2, max: 2, fn: ([x, y], ctx) => { const a = num(ctx, x), b = num(ctx, y); return firstErr(a, b) || power(a, b); } });
R({ en: 'MOD', tr: 'MOD', min: 2, max: 2, fn: ([x, y], ctx) => { const a = num(ctx, x), b = num(ctx, y); const e = firstErr(a, b); if (e) return e; if (b === 0) return ERR.DIV0; const r = a - b * Math.floor(round15(a / b)); return round15(r); } });
R({ en: 'QUOTIENT', tr: 'BÖLÜM', min: 2, max: 2, fn: ([x, y], ctx) => { const a = num(ctx, x), b = num(ctx, y); const e = firstErr(a, b); if (e) return e; if (b === 0) return ERR.DIV0; return Math.trunc(round15(a / b)); } });
R({ en: 'ATAN2', tr: 'ATAN2', min: 2, max: 2, fn: ([x, y], ctx) => { const a = num(ctx, x), b = num(ctx, y); const e = firstErr(a, b); if (e) return e; if (a === 0 && b === 0) return ERR.DIV0; return Math.atan2(b, a); } });
const multOf = (fn) => ([x, s], ctx) => {
  const a = num(ctx, x), b = isMissing(s) ? (a < 0 ? -1 : 1) : num(ctx, s);
  const e = firstErr(a, b); if (e) return e;
  return fn(a, b);
};
R({ en: 'CEILING', tr: 'TAVANAYUVARLA', min: 1, max: 2, fn: multOf((a, b) => { if (b === 0) return 0; if (a > 0 && b < 0) return ERR.NUM; return round15(Math.ceil(round15(a / b)) * b); }) });
R({ en: 'FLOOR', tr: 'TABANAYUVARLA', min: 1, max: 2, fn: multOf((a, b) => { if (b === 0) return a === 0 ? 0 : ERR.DIV0; if (a > 0 && b < 0) return ERR.NUM; return round15(Math.floor(round15(a / b)) * b); }) });
R({
  en: 'CEILING.MATH', tr: 'TAVANAYUVARLA.MATEMATİK', xlfn: true, min: 1, max: 3, fn: ([x, s, m], ctx) => {
    const a = num(ctx, x), b = optNum(ctx, s, 1), mode = optNum(ctx, m, 0); const e = firstErr(a, b, mode); if (e) return e;
    const B = Math.abs(b); if (B === 0) return 0;
    const q = round15(a / B);
    return round15((a < 0 && mode !== 0 ? Math.floor(q) : Math.ceil(q)) * B);
  },
});
R({
  en: 'FLOOR.MATH', tr: 'TABANAYUVARLA.MATEMATİK', xlfn: true, min: 1, max: 3, fn: ([x, s, m], ctx) => {
    const a = num(ctx, x), b = optNum(ctx, s, 1), mode = optNum(ctx, m, 0); const e = firstErr(a, b, mode); if (e) return e;
    const B = Math.abs(b); if (B === 0) return 0;
    const q = round15(a / B);
    return round15((a < 0 && mode !== 0 ? Math.ceil(q) : Math.floor(q)) * B);
  },
});
R({ en: 'MROUND', tr: 'KYUVARLA', min: 2, max: 2, fn: ([x, s], ctx) => { const a = num(ctx, x), b = num(ctx, s); const e = firstErr(a, b); if (e) return e; if (b === 0) return 0; if (a * b < 0) return ERR.NUM; return round15(roundHalfAway(a / b, 0) * b); } });
R({
  en: 'SUMPRODUCT', tr: 'TOPLA.ÇARPIM', array: true, min: 1, fn: (args, ctx) => {
    const arrs = args.map(asArr);
    const h = arrs[0].h, w = arrs[0].w;
    if (arrs.some((a) => a.h !== h || a.w !== w)) return ERR.VALUE;
    let s = 0;
    for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
      let p = 1;
      for (const a of arrs) { const v = a.at(i, j); if (isErr(v)) return v; p *= typeof v === 'number' ? v : 0; }
      s = addSnap(s, p);
    }
    return s;
  },
});

// ---- istatistik
const avg = (xs) => (xs.length ? sum(xs) / xs.length : ERR.DIV0);
R({ en: 'AVERAGE', tr: 'ORTALAMA', min: 1, fn: (a, ctx) => { const xs = nums(a, ctx); return isErr(xs) ? xs : avg(xs); } });
R({ en: 'MIN', tr: 'MİN', min: 1, fn: (a, ctx) => { const xs = nums(a, ctx); return isErr(xs) ? xs : xs.length ? Math.min(...xs) : 0; } });
R({ en: 'MAX', tr: 'MAK', min: 1, fn: (a, ctx) => { const xs = nums(a, ctx); return isErr(xs) ? xs : xs.length ? Math.max(...xs) : 0; } });
R({
  en: 'COUNT', tr: 'BAĞ_DEĞ_SAY', min: 1, fn: (args) => {
    let n = 0;
    for (const a of args) {
      if (isMissing(a)) continue;
      if (isArr(a)) { for (const v of a.values()) if (typeof v === 'number') n++; }
      else if (typeof a === 'number' || typeof a === 'boolean' || (typeof a === 'string' && textToNumber(a) != null)) n++;
    }
    return n;
  },
});
R({
  en: 'COUNTA', tr: 'BAĞ_DEĞ_DOLU_SAY', min: 1, fn: (args) => {
    let n = 0;
    for (const a of args) {
      if (isMissing(a)) continue;
      if (isArr(a)) { for (const v of a.values()) if (v != null) n++; } else n++;
    }
    return n;
  },
});
R({ en: 'COUNTBLANK', tr: 'BOŞLUKSAY', min: 1, max: 1, fn: ([a]) => { let n = 0; for (const v of asArr(a).values()) if (v == null || v === '') n++; return n; } });
R({
  en: 'MEDIAN', tr: 'ORTANCA', min: 1, fn: (a, ctx) => {
    const xs = nums(a, ctx); if (isErr(xs)) return xs; if (!xs.length) return ERR.NUM;
    xs.sort((p, q) => p - q); const m = xs.length >> 1;
    return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2;
  },
});
const variance = (xs, sample) => { const n = xs.length; if (n - (sample ? 1 : 0) <= 0) return ERR.DIV0; const m = sum(xs) / n; let s = 0; for (const x of xs) s += (x - m) * (x - m); return s / (n - (sample ? 1 : 0)); };
const sqrtE = (v) => (isErr(v) ? v : Math.sqrt(v));
R({ en: 'STDEV', tr: 'STDSAPMA', min: 1, fn: (a, ctx) => { const xs = nums(a, ctx); return isErr(xs) ? xs : sqrtE(variance(xs, true)); } });
R({ en: 'STDEV.S', tr: 'STDSAPMA.S', xlfn: true, min: 1, fn: (a, ctx) => { const xs = nums(a, ctx); return isErr(xs) ? xs : sqrtE(variance(xs, true)); } });
R({ en: 'STDEVP', tr: 'STDSAPMAS', min: 1, fn: (a, ctx) => { const xs = nums(a, ctx); return isErr(xs) ? xs : sqrtE(variance(xs, false)); } });
R({ en: 'STDEV.P', tr: 'STDSAPMA.P', xlfn: true, min: 1, fn: (a, ctx) => { const xs = nums(a, ctx); return isErr(xs) ? xs : sqrtE(variance(xs, false)); } });
R({ en: 'VAR', tr: 'VAR', min: 1, fn: (a, ctx) => { const xs = nums(a, ctx); return isErr(xs) ? xs : variance(xs, true); } });
R({ en: 'VAR.S', tr: 'VAR.S', xlfn: true, min: 1, fn: (a, ctx) => { const xs = nums(a, ctx); return isErr(xs) ? xs : variance(xs, true); } });
R({ en: 'VARP', tr: 'VARS', min: 1, fn: (a, ctx) => { const xs = nums(a, ctx); return isErr(xs) ? xs : variance(xs, false); } });
R({ en: 'VAR.P', tr: 'VAR.P', xlfn: true, min: 1, fn: (a, ctx) => { const xs = nums(a, ctx); return isErr(xs) ? xs : variance(xs, false); } });
const kth = (largest) => ([arr, k], ctx) => {
  const xs = nums([asArr(arr)], ctx); if (isErr(xs)) return xs;
  const kk = num(ctx, k); if (isErr(kk)) return kk;
  const i = Math.ceil(kk);
  if (i < 1 || i > xs.length) return ERR.NUM;
  xs.sort((p, q) => (largest ? q - p : p - q));
  return xs[i - 1];
};
R({ en: 'LARGE', tr: 'BÜYÜK', min: 2, max: 2, fn: kth(true) });
R({ en: 'SMALL', tr: 'KÜÇÜK', min: 2, max: 2, fn: kth(false) });
const rankFn = ([x, ref, ord], ctx) => {
  const v = num(ctx, x); if (isErr(v)) return v;
  const o = optNum(ctx, ord, 0); if (isErr(o)) return o;
  const xs = nums([asArr(ref)], ctx); if (isErr(xs)) return xs;
  if (!xs.some((y) => round15(y) === round15(v))) return ERR.NA;
  let r = 1;
  for (const y of xs) if (o ? y < v : y > v) r++;
  return r;
};
R({ en: 'RANK', tr: 'RANK', min: 2, max: 3, fn: rankFn });
R({ en: 'RANK.EQ', tr: 'RANK.EŞİT', xlfn: true, min: 2, max: 3, fn: rankFn });

// ---- koşullu toplama / sayma
R({ en: 'COUNTIF', tr: 'EĞERSAY', min: 2, max: 2, fn: ([r, c], ctx) => { const m = ifMatches(ctx, r, c); return isErr(m) ? m : m.length; } });
R({ en: 'SUMIF', tr: 'ETOPLA', min: 2, max: 3, fn: ([r, c, s], ctx) => { const m = ifMatches(ctx, r, c, s); if (isErr(m)) return m; const e = m.find(isErr); return e || sum(m.filter((v) => typeof v === 'number')); } });
R({ en: 'AVERAGEIF', tr: 'EĞERORTALAMA', min: 2, max: 3, fn: ([r, c, s], ctx) => { const m = ifMatches(ctx, r, c, s); if (isErr(m)) return m; const e = m.find(isErr); return e || avg(m.filter((v) => typeof v === 'number')); } });
const ifsAgg = (agg, xlfn = false) => (args, ctx) => {
  const target = asArr(args[0]);
  const pairs = args.slice(1);
  if (pairs.length % 2) return ERR.VALUE;
  const mask = ifsMask(pairs, ctx, target.h, target.w);
  if (isErr(mask)) return mask;
  const xs = [];
  for (let i = 0; i < target.h; i++) for (let j = 0; j < target.w; j++) if (mask[i * target.w + j]) { const v = target.at(i, j); if (isErr(v)) return v; if (typeof v === 'number') xs.push(v); }
  void xlfn;
  return agg(xs);
};
R({ en: 'SUMIFS', tr: 'ÇOKETOPLA', min: 3, fn: ifsAgg(sum) });
R({ en: 'AVERAGEIFS', tr: 'ÇOKEĞERORTALAMA', min: 3, fn: ifsAgg(avg) });
R({ en: 'MAXIFS', tr: 'ÇOKEĞERMAK', xlfn: true, min: 3, fn: ifsAgg((xs) => (xs.length ? Math.max(...xs) : 0)) });
R({ en: 'MINIFS', tr: 'ÇOKEĞERMİN', xlfn: true, min: 3, fn: ifsAgg((xs) => (xs.length ? Math.min(...xs) : 0)) });
R({
  en: 'COUNTIFS', tr: 'ÇOKEĞERSAY', min: 2, fn: (args, ctx) => {
    if (args.length % 2) return ERR.VALUE;
    const first = asArr(args[0]);
    const mask = ifsMask(args, ctx, first.h, first.w);
    if (isErr(mask)) return mask;
    return mask.filter(Boolean).length;
  },
});

// ---- mantıksal
R({
  en: 'IF', tr: 'EĞER', lazy: true, min: 2, max: 3, fn: (args, ctx) => {
    const c = bool(ctx, ctx.ev(args[0])); if (isErr(c)) return c;
    const pick = c ? args[1] : args[2];
    if (pick === undefined) return false; // EĞER(koşul; a) koşul yanlışsa YANLIŞ
    if (pick.t === 'missing') return 0;
    return ctx.ev(pick);
  },
});
R({
  en: 'IFS', tr: 'ÇOKEĞER', xlfn: true, lazy: true, min: 2, fn: (args, ctx) => {
    if (args.length % 2) return ERR.NA;
    for (let k = 0; k < args.length; k += 2) { const c = bool(ctx, ctx.ev(args[k])); if (isErr(c)) return c; if (c) return ctx.ev(args[k + 1]); }
    return ERR.NA;
  },
});
R({
  en: 'IFERROR', tr: 'EĞERHATA', lazy: true, min: 2, max: 2, fn: ([a, b], ctx) => { const v = ctx.ev(a); const s = isArr(v) ? ctx.scalar(v) : v; return isErr(s) ? (b.t === 'missing' ? 0 : ctx.ev(b)) : v; },
});
R({
  en: 'IFNA', tr: 'EĞERYOKSA', xlfn: true, lazy: true, min: 2, max: 2, fn: ([a, b], ctx) => { const v = ctx.ev(a); const s = isArr(v) ? ctx.scalar(v) : v; return isErr(s) && s.code === '#N/A' ? (b.t === 'missing' ? 0 : ctx.ev(b)) : v; },
});
/** VE / YADA / ÖZELVEYA için mantıksal değerler: aralıkta metin ve boş atlanır; hiç yoksa #DEĞER! */
function logicals(args, ctx) {
  const out = [];
  for (const a of args) {
    if (isMissing(a)) continue;
    if (isArr(a)) { for (const v of a.values()) { if (isErr(v)) return v; if (typeof v === 'boolean') out.push(v); else if (typeof v === 'number') out.push(v !== 0); } }
    else { const b = toBool(a); if (isErr(b)) return b; out.push(b); }
  }
  return out.length ? out : ERR.VALUE;
}
R({ en: 'AND', tr: 'VE', min: 1, fn: (a, ctx) => { const xs = logicals(a, ctx); return isErr(xs) ? xs : xs.every(Boolean); } });
R({ en: 'OR', tr: 'YADA', min: 1, fn: (a, ctx) => { const xs = logicals(a, ctx); return isErr(xs) ? xs : xs.some(Boolean); } });
R({ en: 'XOR', tr: 'ÖZELVEYA', xlfn: true, min: 1, fn: (a, ctx) => { const xs = logicals(a, ctx); return isErr(xs) ? xs : xs.filter(Boolean).length % 2 === 1; } });
R({ en: 'NOT', tr: 'DEĞİL', min: 1, max: 1, fn: ([a], ctx) => { const b = bool(ctx, a); return isErr(b) ? b : !b; } });
R({ en: 'TRUE', tr: 'DOĞRU', min: 0, max: 0, fn: () => true });
R({ en: 'FALSE', tr: 'YANLIŞ', min: 0, max: 0, fn: () => false });
R({
  en: 'CHOOSE', tr: 'ELEMAN', lazy: true, min: 2, fn: (args, ctx) => {
    const i = num(ctx, ctx.ev(args[0])); if (isErr(i)) return i;
    const k = Math.trunc(i);
    if (k < 1 || k >= args.length) return ERR.VALUE;
    return args[k].t === 'missing' ? 0 : ctx.ev(args[k]);
  },
});
R({
  en: 'SWITCH', tr: 'İLKEŞLEŞEN', xlfn: true, lazy: true, min: 3, fn: (args, ctx) => {
    const v = sc(ctx, ctx.ev(args[0])); if (isErr(v)) return v;
    let k = 1;
    for (; k + 1 < args.length; k += 2) { const c = sc(ctx, ctx.ev(args[k])); if (isErr(c)) return c; if (compareValues(v, c) === 0 && typeof v === typeof c) return ctx.ev(args[k + 1]); }
    return k < args.length ? ctx.ev(args[k]) : ERR.NA;
  },
});

// ---- arama ve başvuru
R({
  en: 'VLOOKUP', tr: 'DÜŞEYARA', min: 3, max: 4, fn: ([v, tbl, col, approx], ctx) => {
    const x = sc(ctx, v); if (isErr(x)) return x;
    const t = asArr(tbl);
    const c = num(ctx, col); if (isErr(c)) return c;
    const ap = isMissing(approx) ? true : bool(ctx, approx); if (isErr(ap)) return ap;
    const ci = Math.trunc(c);
    if (ci < 1) return ERR.VALUE;
    if (ci > t.w) return ERR.REF;
    const keys = column(t, 0);
    const i = ap ? approxIndex(keys, x) : exactIndex(keys, x);
    if (i < 0) return ERR.NA;
    const r = t.at(i, ci - 1);
    return r;
  },
});
R({
  en: 'HLOOKUP', tr: 'YATAYARA', min: 3, max: 4, fn: ([v, tbl, row, approx], ctx) => {
    const x = sc(ctx, v); if (isErr(x)) return x;
    const t = asArr(tbl);
    const r = num(ctx, row); if (isErr(r)) return r;
    const ap = isMissing(approx) ? true : bool(ctx, approx); if (isErr(ap)) return ap;
    const ri = Math.trunc(r);
    if (ri < 1) return ERR.VALUE;
    if (ri > t.h) return ERR.REF;
    const keys = rowOf(t, 0);
    const j = ap ? approxIndex(keys, x) : exactIndex(keys, x);
    if (j < 0) return ERR.NA;
    return t.at(ri - 1, j);
  },
});
R({
  en: 'MATCH', tr: 'KAÇINCI', min: 2, max: 3, fn: ([v, arr, type], ctx) => {
    const x = sc(ctx, v); if (isErr(x)) return x;
    const list = vector(asArr(arr)); if (!list) return ERR.NA;
    const t = optNum(ctx, type, 1); if (isErr(t)) return t;
    const i = t === 0 ? exactIndex(list, x) : approxIndex(list, x, t < 0);
    return i < 0 ? ERR.NA : i + 1;
  },
});
R({
  en: 'INDEX', tr: 'İNDİS', min: 2, max: 3, fn: ([arr, row, col], ctx) => {
    const a = asArr(arr);
    let r = optNum(ctx, row, 0), c = optNum(ctx, col, 0);
    const e = firstErr(r, c); if (e) return e;
    r = Math.trunc(r); c = Math.trunc(c);
    if (r < 0 || c < 0) return ERR.VALUE;
    if (isMissing(col) && (a.h === 1 || a.w === 1)) { // tek boyutlu: tek indis konumdur
      const list = vector(a);
      if (r === 0) return a;
      if (r > list.length) return ERR.REF;
      return a.h === 1 ? subArr(a, 0, r - 1, 1, 1) : subArr(a, r - 1, 0, 1, 1);
    }
    if (r > a.h || c > a.w) return ERR.REF;
    if (r === 0 && c === 0) return a;
    if (r === 0) return subArr(a, 0, c - 1, a.h, 1);
    if (c === 0) return subArr(a, r - 1, 0, 1, a.w);
    return subArr(a, r - 1, c - 1, 1, 1);
  },
});
R({
  en: 'XLOOKUP', tr: 'ÇAPRAZARA', xlfn: true, lazy: true, min: 3, max: 6, fn: (args, ctx) => {
    const x = sc(ctx, ctx.ev(args[0])); if (isErr(x)) return x;
    const look = asArr(ctx.ev(args[1])), ret = asArr(ctx.ev(args[2]));
    const mode = args[4] && args[4].t !== 'missing' ? num(ctx, ctx.ev(args[4])) : 0;
    const search = args[5] && args[5].t !== 'missing' ? num(ctx, ctx.ev(args[5])) : 1;
    const e = firstErr(mode, search); if (e) return e;
    const list = vector(look); if (!list) return ERR.VALUE;
    const vertical = look.w === 1 && look.h !== 1 ? true : look.h === 1 && look.w !== 1 ? false : look.w === 1;
    if (vertical ? ret.h !== list.length : ret.w !== list.length) return ERR.VALUE;
    const rev = search < 0;
    let i = -1;
    if (mode === 0 || mode === 2) i = exactIndex(list, x, mode === 2, rev);
    else {
      // -1: tam ya da bir sonraki küçük; 1: tam ya da bir sonraki büyük
      let best = -1;
      const order = rev ? [...list.keys()].reverse() : [...list.keys()];
      for (const k of order) {
        const y = list[k];
        if (y == null || typeof y !== typeof x) continue;
        const c = compareValues(y, x);
        if (c === 0) { best = k; break; }
        if (mode < 0 && c < 0 && (best < 0 || compareValues(y, list[best]) > 0)) best = k;
        if (mode > 0 && c > 0 && (best < 0 || compareValues(y, list[best]) < 0)) best = k;
      }
      i = best;
    }
    if (i < 0) return args[3] && args[3].t !== 'missing' ? ctx.ev(args[3]) : ERR.NA;
    return vertical ? subArr(ret, i, 0, 1, ret.w) : subArr(ret, 0, i, ret.h, 1);
  },
});
R({ en: 'ROWS', tr: 'SATIRSAY', min: 1, max: 1, fn: ([a]) => asArr(a).h });
R({ en: 'COLUMNS', tr: 'SÜTUNSAY', min: 1, max: 1, fn: ([a]) => asArr(a).w });
R({ en: 'ROW', tr: 'SATIR', min: 0, max: 1, fn: ([a], ctx) => { if (isMissing(a)) return ctx.pos.r + 1; return isArr(a) && a.ref ? a.ref.r0 + 1 : ERR.VALUE; } });
R({ en: 'COLUMN', tr: 'SÜTUN', min: 0, max: 1, fn: ([a], ctx) => { if (isMissing(a)) return ctx.pos.c + 1; return isArr(a) && a.ref ? a.ref.c0 + 1 : ERR.VALUE; } });

// ---- metin
R({ en: 'CONCATENATE', tr: 'BİRLEŞTİR', min: 1, fn: (args, ctx) => { let s = ''; for (const a of args) { if (isMissing(a)) continue; const t = str(ctx, a); if (isErr(t)) return t; s += t; } return s.length > 32767 ? ERR.VALUE : s; } });
const flatText = (args, ctx, skipEmpty = false) => {
  const out = [];
  for (const a of args) {
    if (isMissing(a)) { if (!skipEmpty) out.push(''); continue; }
    const vs = isArr(a) ? [...a.values()] : [a];
    for (const v of vs) { const t = toStr(v, ctx.locale); if (isErr(t)) return t; if (skipEmpty && t === '') continue; out.push(t); }
  }
  return out;
};
R({ en: 'CONCAT', tr: 'ARALIKBİRLEŞTİR', xlfn: true, min: 1, fn: (args, ctx) => { const xs = flatText(args, ctx); return isErr(xs) ? xs : xs.join(''); } });
R({
  en: 'TEXTJOIN', tr: 'METİNBİRLEŞTİR', xlfn: true, min: 3, fn: ([d, ign, ...rest], ctx) => {
    const del = str(ctx, d); if (isErr(del)) return del;
    const ig = bool(ctx, ign); if (isErr(ig)) return ig;
    const xs = flatText(rest, ctx, ig); return isErr(xs) ? xs : xs.join(del);
  },
});
const textArgs = (ctx, s, n, def) => { const t = str(ctx, s); const k = optNum(ctx, n, def); return [t, k, firstErr(t, k)]; };
R({ en: 'LEFT', tr: 'SOLDAN', min: 1, max: 2, fn: ([s, n], ctx) => { const [t, k, e] = textArgs(ctx, s, n, 1); if (e) return e; if (k < 0) return ERR.VALUE; return chars(t).slice(0, Math.trunc(k)).join(''); } });
R({ en: 'RIGHT', tr: 'SAĞDAN', min: 1, max: 2, fn: ([s, n], ctx) => { const [t, k, e] = textArgs(ctx, s, n, 1); if (e) return e; if (k < 0) return ERR.VALUE; const c = chars(t); const kk = Math.trunc(k); return kk === 0 ? '' : c.slice(Math.max(0, c.length - kk)).join(''); } });
R({
  en: 'MID', tr: 'PARÇAAL', min: 3, max: 3, fn: ([s, st, n], ctx) => {
    const t = str(ctx, s), a = num(ctx, st), k = num(ctx, n); const e = firstErr(t, a, k); if (e) return e;
    if (a < 1 || k < 0) return ERR.VALUE;
    return chars(t).slice(Math.trunc(a) - 1, Math.trunc(a) - 1 + Math.trunc(k)).join('');
  },
});
R({ en: 'LEN', tr: 'UZUNLUK', min: 1, max: 1, fn: ([s], ctx) => { const t = str(ctx, s); return isErr(t) ? t : chars(t).length; } });
R({ en: 'UPPER', tr: 'BÜYÜKHARF', min: 1, max: 1, fn: ([s], ctx) => { const t = str(ctx, s); return isErr(t) ? t : upper(t, ctx); } });
R({ en: 'LOWER', tr: 'KÜÇÜKHARF', min: 1, max: 1, fn: ([s], ctx) => { const t = str(ctx, s); return isErr(t) ? t : lowerS(t, ctx); } });
R({
  en: 'PROPER', tr: 'YAZIM.DÜZENİ', min: 1, max: 1, fn: ([s], ctx) => {
    const t = str(ctx, s); if (isErr(t)) return t;
    let out = '', prevLetter = false;
    for (const ch of t) { const letter = /\p{L}/u.test(ch); out += letter ? (prevLetter ? lowerS(ch, ctx) : upper(ch, ctx)) : ch; prevLetter = letter; }
    return out;
  },
});
R({ en: 'TRIM', tr: 'KIRP', min: 1, max: 1, fn: ([s], ctx) => { const t = str(ctx, s); return isErr(t) ? t : t.replace(/ +/g, ' ').replace(/^ | $/g, ''); } });
R({
  en: 'SUBSTITUTE', tr: 'YERİNEKOY', min: 3, max: 4, fn: ([s, o, n, k], ctx) => {
    const t = str(ctx, s), a = str(ctx, o), b = str(ctx, n); const e = firstErr(t, a, b); if (e) return e;
    if (a === '') return t;
    if (isMissing(k)) return t.split(a).join(b);
    const kk = num(ctx, k); if (isErr(kk)) return kk;
    if (kk < 1) return ERR.VALUE;
    let idx = -1;
    for (let i = 0; i < Math.trunc(kk); i++) { idx = t.indexOf(a, idx + 1); if (idx < 0) return t; }
    return t.slice(0, idx) + b + t.slice(idx + a.length);
  },
});
R({
  en: 'REPLACE', tr: 'DEĞİŞTİR', min: 4, max: 4, fn: ([s, st, n, nw], ctx) => {
    const t = str(ctx, s), a = num(ctx, st), k = num(ctx, n), b = str(ctx, nw); const e = firstErr(t, a, k, b); if (e) return e;
    if (a < 1 || k < 0) return ERR.VALUE;
    const c = chars(t); const i = Math.trunc(a) - 1;
    return c.slice(0, i).join('') + b + c.slice(i + Math.trunc(k)).join('');
  },
});
const findFn = (ci) => ([f, s, st], ctx) => {
  const a = str(ctx, f), t = str(ctx, s), k = optNum(ctx, st, 1); const e = firstErr(a, t, k); if (e) return e;
  const c = chars(t);
  if (k < 1 || k > c.length + 1) return ERR.VALUE;
  const from = Math.trunc(k) - 1;
  if (ci) {
    const re = hasWild(a) ? wildRe(a).source.replace(/^\^|\$$/g, '') : a.replace(/[.+^${}()|[\]\\*?]/g, '\\$&');
    const m = new RegExp(re, 'iu').exec(c.slice(from).join(''));
    return m ? from + chars(c.slice(from).join('').slice(0, m.index)).length + 1 : ERR.VALUE;
  }
  const i = c.slice(from).join('').indexOf(a);
  return i < 0 ? ERR.VALUE : from + chars(c.slice(from).join('').slice(0, i)).length + 1;
};
R({ en: 'FIND', tr: 'BUL', min: 2, max: 3, fn: findFn(false) });
R({ en: 'SEARCH', tr: 'MBUL', min: 2, max: 3, fn: findFn(true) });
R({ en: 'REPT', tr: 'YİNELE', min: 2, max: 2, fn: ([s, n], ctx) => { const t = str(ctx, s), k = num(ctx, n); const e = firstErr(t, k); if (e) return e; if (k < 0 || t.length * Math.trunc(k) > 32767) return ERR.VALUE; return t.repeat(Math.trunc(k)); } });
R({ en: 'EXACT', tr: 'ÖZDEŞ', min: 2, max: 2, fn: ([a, b], ctx) => { const x = str(ctx, a), y = str(ctx, b); return firstErr(x, y) || x === y; } });
R({ en: 'VALUE', tr: 'SAYIYAÇEVİR', min: 1, max: 1, fn: ([s], ctx) => { const v = sc(ctx, s); if (isErr(v)) return v; if (typeof v === 'number') return v; if (v == null) return 0; if (typeof v === 'boolean') return ERR.VALUE; const n = textToNumber(v); return n == null ? ERR.VALUE : n; } });
R({ en: 'TEXT', tr: 'METNEÇEVİR', min: 2, max: 2, fn: ([v, f], ctx) => { const x = sc(ctx, v), fm = str(ctx, f); if (isErr(x)) return x; if (isErr(fm)) return fm; if (typeof x === 'string' && textToNumber(x) == null) return x; const n = toNum(x); return isErr(n) ? n : formatNumber(n, fm, ctx.locale); } });
R({ en: 'FIXED', tr: 'SAYIDÜZENLE', min: 1, max: 3, fn: ([v, d, nc], ctx) => { const x = num(ctx, v), k = optNum(ctx, d, 2), no = isMissing(nc) ? false : bool(ctx, nc); const e = firstErr(x, k, no); if (e) return e; const dd = Math.max(0, Math.trunc(k)); const r = roundHalfAway(x, Math.trunc(k)); return formatNumber(r, (no ? '0' : '#,##0') + (dd ? '.' + '0'.repeat(dd) : ''), ctx.locale === 'tr' ? 'en' : 'en').replace(/[.,]/g, (c) => (ctx.locale === 'tr' ? (c === '.' ? ',' : '.') : c)); } });
R({ en: 'CHAR', tr: 'DAMGA', min: 1, max: 1, fn: ([n], ctx) => { const k = num(ctx, n); if (isErr(k)) return k; const i = Math.trunc(k); return i < 1 || i > 255 ? ERR.VALUE : String.fromCharCode(i); } });
R({ en: 'CODE', tr: 'KOD', min: 1, max: 1, fn: ([s], ctx) => { const t = str(ctx, s); if (isErr(t)) return t; return t === '' ? ERR.VALUE : t.codePointAt(0); } });
R({ en: 'UNICHAR', tr: 'UNİKARAKTER', xlfn: true, min: 1, max: 1, fn: ([n], ctx) => { const k = num(ctx, n); if (isErr(k)) return k; const i = Math.trunc(k); return i < 1 || i > 0x10ffff ? ERR.VALUE : String.fromCodePoint(i); } });
R({ en: 'UNICODE', tr: 'UNİKOD', xlfn: true, min: 1, max: 1, fn: ([s], ctx) => { const t = str(ctx, s); if (isErr(t)) return t; return t === '' ? ERR.VALUE : t.codePointAt(0); } });
R({ en: 'T', tr: 'M', min: 1, max: 1, fn: ([v], ctx) => { const x = sc(ctx, v); if (isErr(x)) return x; return typeof x === 'string' ? x : ''; } });
R({ en: 'N', tr: 'S', min: 1, max: 1, fn: ([v], ctx) => { const x = sc(ctx, v); if (isErr(x)) return x; return typeof x === 'number' ? x : typeof x === 'boolean' ? (x ? 1 : 0) : 0; } });

// ---- bilgi
const info = (en, tr, f) => R({ en, tr, min: 1, max: 1, fn: ([v], ctx) => f(sc(ctx, v), v) });
info('ISBLANK', 'EBOŞSA', (x) => x == null);
info('ISNUMBER', 'ESAYIYSA', (x) => typeof x === 'number');
info('ISTEXT', 'EMETİNSE', (x) => typeof x === 'string');
info('ISNONTEXT', 'EMETİNDEĞİLSE', (x) => typeof x !== 'string');
info('ISLOGICAL', 'EMANTIKSALSA', (x) => typeof x === 'boolean');
info('ISERROR', 'EHATALIYSA', (x) => isErr(x));
info('ISERR', 'EHATA', (x) => isErr(x) && x.code !== '#N/A');
info('ISNA', 'EYOKSA', (x) => isErr(x) && x.code === '#N/A');
info('ISREF', 'EREFSE', (x, raw) => isArr(raw) && !!raw.ref);
R({ en: 'ISEVEN', tr: 'ÇİFTMİ', min: 1, max: 1, fn: ([v], ctx) => { const x = num(ctx, v); return isErr(x) ? x : Math.trunc(x) % 2 === 0; } });
R({ en: 'ISODD', tr: 'TEKMİ', min: 1, max: 1, fn: ([v], ctx) => { const x = num(ctx, v); return isErr(x) ? x : Math.abs(Math.trunc(x)) % 2 === 1; } });
R({ en: 'NA', tr: 'YOKSAY', min: 0, max: 0, fn: () => ERR.NA });
R({ en: 'ERROR.TYPE', tr: 'HATA.TİPİ', min: 1, max: 1, fn: ([v], ctx) => { const x = sc(ctx, v); if (!isErr(x)) return ERR.NA; return ({ '#NULL!': 1, '#DIV/0!': 2, '#VALUE!': 3, '#REF!': 4, '#NAME?': 5, '#NUM!': 6, '#N/A': 7 })[x.code] ?? ERR.NA; } });

/**
 * Üs alma (Excel: 0^0 #SAYI!, 0^-1 #SAYI/0!; negatif tabanın kesirli üssü yalnız 1/üs tek tam sayıysa gerçeldir
 * ((-8)^(1/3) = -2), değilse #SAYI!)
 */
export function power(a, b) {
  if (a === 0 && b === 0) return ERR.NUM;
  if (a === 0 && b < 0) return ERR.DIV0;
  if (a < 0 && !Number.isInteger(b)) {
    const inv = 1 / b, n = Math.round(inv);
    if (Math.abs(inv - n) > 1e-9 * Math.max(1, Math.abs(n)) || Math.abs(n % 2) !== 1) return ERR.NUM;
    const m = -Math.pow(-a, b);
    return Number.isFinite(m) ? m : ERR.NUM;
  }
  const r = Math.pow(a, b);
  return Number.isFinite(r) ? r : ERR.NUM;
}
