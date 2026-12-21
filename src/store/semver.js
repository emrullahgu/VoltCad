// Anlamsal sürüm (SemVer 2.0.0) — saf mantık (DOM yok, bağımlılık yok). Eklenti mağazası katalog biçimi (src/store/catalog.js)
// ve istemci (src/store/client.js) bunu kullanır. Ayrıntı: docs/features/eklenti-magazasi.md
//
// Kapsam:
//   * parse / valid: SemVer 2.0.0 §2, §9, §10 sözdizimi (resmî BNF ile aynı düzenli ifade; baştaki "v" ve boşluk KABUL EDİLMEZ).
//   * compare: §11 önceliği. Yapı üst verisi (+…) önceliğe katılmaz; ön sürüm (-…) aynı çekirdekli normal sürümden düşüktür;
//     ön sürüm alanları soldan sağa: sayısal alanlar sayı olarak, alfasayısal alanlar ASCII sırasıyla; sayısal < alfasayısal;
//     daha uzun alan kümesi (önceki alanlar eşitse) daha yüksektir.
//   * Aralık (range): npm'nin bilinen alt kümesi — "=", ">", ">=", "<", "<=", "^", "~", "x"/"*" joker, boşlukla VE, "||" ile VEYA.
//     Ön sürümler, aynı [büyük, küçük, yama] çekirdeğinde ön sürüm taşıyan bir karşılaştırıcı yoksa eşleşmez (npm davranışı);
//     { includePrerelease: true } bunu kaldırır.
// Sayısal alanlar Number.MAX_SAFE_INTEGER'ı aşamaz (aşarsa geçersiz sayılır; sessiz yuvarlama olmasın).

const NUM = '0|[1-9]\\d*';
const ALNUM = '\\d*[a-zA-Z-][0-9a-zA-Z-]*';
const PRE_ID = `(?:${NUM}|${ALNUM})`;
const BUILD_ID = '[0-9a-zA-Z-]+';
/** SemVer 2.0.0 resmî düzenli ifadesi (semver.org, "suggested regular expression") ile eşdeğer */
export const SEMVER_RE = new RegExp(`^(${NUM})\\.(${NUM})\\.(${NUM})(?:-(${PRE_ID}(?:\\.${PRE_ID})*))?(?:\\+(${BUILD_ID}(?:\\.${BUILD_ID})*))?$`);
/** Bir sürüm dizgisinin en çok uzunluğu (npm ile aynı) */
export const MAX_LENGTH = 256;

const isNumId = (s) => /^\d+$/.test(s);

/**
 * Sürüm dizgisi → { major, minor, patch, prerelease: (number|string)[], build: string[], version (yapısız), raw } | null
 * Donmuş nesne döner. Geçersizse null.
 */
export function parse(v) {
  if (typeof v !== 'string' || v.length > MAX_LENGTH) return null;
  const m = SEMVER_RE.exec(v);
  if (!m) return null;
  const major = Number(m[1]), minor = Number(m[2]), patch = Number(m[3]);
  if (![major, minor, patch].every(Number.isSafeInteger)) return null;
  const prerelease = [];
  if (m[4] != null) {
    for (const id of m[4].split('.')) {
      if (isNumId(id)) { const n = Number(id); if (!Number.isSafeInteger(n)) return null; prerelease.push(n); }
      else prerelease.push(id);
    }
  }
  const build = m[5] != null ? m[5].split('.') : [];
  const core = `${major}.${minor}.${patch}`;
  const version = prerelease.length ? `${core}-${prerelease.join('.')}` : core;
  return Object.freeze({ major, minor, patch, prerelease: Object.freeze(prerelease), build: Object.freeze(build), version, raw: v });
}

/** Geçerli SemVer 2.0.0 dizgisi mi */
export const valid = (v) => parse(v) !== null;

function toParsed(v) {
  const p = typeof v === 'string' ? parse(v) : v && typeof v === 'object' && Number.isInteger(v.major) ? v : null;
  if (!p) throw new TypeError(`Geçersiz anlamsal sürüm: ${JSON.stringify(v)}`);
  return p;
}

function cmpNum(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
function cmpId(a, b) {
  const an = typeof a === 'number', bn = typeof b === 'number';
  if (an && bn) return cmpNum(a, b);
  if (an) return -1; // §11.4.3: sayısal alan alfasayısaldan düşük
  if (bn) return 1;
  return a < b ? -1 : a > b ? 1 : 0; // ASCII sıralaması (JS dizgi karşılaştırması: UTF-16 kod birimi; burada yalnız ASCII var)
}

/** Çekirdek (büyük.küçük.yama) karşılaştırması */
export function compareCore(a, b) {
  const x = toParsed(a), y = toParsed(b);
  return cmpNum(x.major, y.major) || cmpNum(x.minor, y.minor) || cmpNum(x.patch, y.patch);
}

/** Ön sürüm karşılaştırması (§11.3–11.4) */
export function comparePre(a, b) {
  const x = toParsed(a).prerelease, y = toParsed(b).prerelease;
  if (!x.length && !y.length) return 0;
  if (!x.length) return 1; // ön sürümsüz olan daha yüksek
  if (!y.length) return -1;
  for (let i = 0; ; i++) {
    if (i >= x.length && i >= y.length) return 0;
    if (i >= x.length) return -1; // §11.4.4: daha kısa küme daha düşük
    if (i >= y.length) return 1;
    const c = cmpId(x[i], y[i]);
    if (c) return c;
  }
}

/** §11 önceliği: -1 | 0 | 1 (yapı üst verisi yok sayılır). Geçersiz girdide TypeError. */
export function compare(a, b) { return compareCore(a, b) || comparePre(a, b); }
export const gt = (a, b) => compare(a, b) > 0;
export const gte = (a, b) => compare(a, b) >= 0;
export const lt = (a, b) => compare(a, b) < 0;
export const lte = (a, b) => compare(a, b) <= 0;
export const eq = (a, b) => compare(a, b) === 0;
/** Yapı üst verisi dahil tam eşitlik (katalogda aynı sürümün iki kaydını ayırmak için) */
export const identical = (a, b) => { const x = toParsed(a), y = toParsed(b); return compare(x, y) === 0 && x.build.join('.') === y.build.join('.'); };
/** Ön sürüm mü */
export const isPrerelease = (v) => toParsed(v).prerelease.length > 0;
/** Artan sıralı kopya (kararlı; eşit öncelikte yapı üst verisine göre ASCII sırası — deterministik çıktı için) */
export function sort(list) {
  return [...list].sort((a, b) => compare(a, b) || (toParsed(a).build.join('.') < toParsed(b).build.join('.') ? -1 : toParsed(a).build.join('.') > toParsed(b).build.join('.') ? 1 : 0));
}

// ---------------------------------------------------------------- aralıklar

const XR = '(?:0|[1-9]\\d*|[xX*])';
const PARTIAL_RE = new RegExp(`^v?(${XR})(?:\\.(${XR})(?:\\.(${XR})(?:-(${PRE_ID}(?:\\.${PRE_ID})*))?(?:\\+(${BUILD_ID}(?:\\.${BUILD_ID})*))?)?)?$`);
const isX = (s) => s == null || s === 'x' || s === 'X' || s === '*';

/** Kısmi sürüm "1", "1.2", "1.x", "1.2.3-rc.1" → {M, m, p, pre} (joker alanlar null) | null */
function parsePartial(s) {
  const r = PARTIAL_RE.exec(s);
  if (!r) return null;
  const M = isX(r[1]) ? null : Number(r[1]);
  const m = M == null || isX(r[2]) ? null : Number(r[2]);
  const p = m == null || isX(r[3]) ? null : Number(r[3]);
  for (const n of [M, m, p]) if (n != null && !Number.isSafeInteger(n)) return null;
  const pre = p != null && r[4] ? r[4] : '';
  if (p == null && r[4]) return null; // "1.2-rc" gibi biçimler kabul edilmez
  return { M, m, p, pre };
}
const ver = (M, m, p, pre = '') => parse(`${M}.${m}.${p}${pre ? '-' + pre : ''}`);
const cmpr = (op, v) => ({ op, v });

/**
 * Tek bir karşılaştırıcı belirteci → karşılaştırıcı listesi (VE). z: kısmi sürümden türeyen alt sınırlara eklenen ön sürüm
 * ('' ya da includePrerelease ile '0' — npm ile aynı: "1.x" ön sürümlerle birlikte 1.0.0-0'dan başlar).
 */
function expand(tok, z = '') {
  const m = /^(\^|~>?|>=|<=|>|<|=)?(.*)$/.exec(tok);
  const op = m[1] || '';
  const pv = parsePartial(m[2]);
  if (!pv) return null;
  const { M, m: mi, p, pre } = pv;
  if (op === '^') {
    if (M == null) return [];
    if (mi == null) return [cmpr('>=', ver(M, 0, 0, z)), cmpr('<', ver(M + 1, 0, 0, '0'))];
    if (p == null) return M > 0 ? [cmpr('>=', ver(M, mi, 0, z)), cmpr('<', ver(M + 1, 0, 0, '0'))] : [cmpr('>=', ver(0, mi, 0, z)), cmpr('<', ver(0, mi + 1, 0, '0'))];
    const lo = cmpr('>=', ver(M, mi, p, pre));
    if (M > 0) return [lo, cmpr('<', ver(M + 1, 0, 0, '0'))];
    if (mi > 0) return [lo, cmpr('<', ver(0, mi + 1, 0, '0'))];
    return [lo, cmpr('<', ver(0, 0, p + 1, '0'))];
  }
  if (op === '~' || op === '~>') {
    if (M == null) return [];
    if (mi == null) return [cmpr('>=', ver(M, 0, 0, z)), cmpr('<', ver(M + 1, 0, 0, '0'))];
    if (p == null) return [cmpr('>=', ver(M, mi, 0, z)), cmpr('<', ver(M, mi + 1, 0, '0'))];
    return [cmpr('>=', ver(M, mi, p, pre)), cmpr('<', ver(M, mi + 1, 0, '0'))];
  }
  if (op === '' || op === '=') {
    if (M == null) return [];
    if (mi == null) return [cmpr('>=', ver(M, 0, 0, z)), cmpr('<', ver(M + 1, 0, 0, '0'))];
    if (p == null) return [cmpr('>=', ver(M, mi, 0, z)), cmpr('<', ver(M, mi + 1, 0, '0'))];
    return [cmpr('=', ver(M, mi, p, pre))];
  }
  // >, >=, <, <=
  if (M == null) return op === '<' || op === '>' ? [cmpr('<', ver(0, 0, 0, '0'))] : []; // ">*" / "<*": hiçbir şey; ">=*": her şey
  if (p != null) return [cmpr(op, ver(M, mi, p, pre))];
  // kısmi: >1.2 → >=1.3.0 ; >=1.2 → >=1.2.0 ; <1.2 → <1.2.0-0 ; <=1.2 → <1.3.0-0
  if (op === '>') return [cmpr('>=', mi == null ? ver(M + 1, 0, 0, z) : ver(M, mi + 1, 0, z))];
  if (op === '>=') return [cmpr('>=', ver(M, mi ?? 0, 0, z))];
  if (op === '<') return [cmpr('<', ver(M, mi ?? 0, 0, '0'))];
  return [cmpr('<', mi == null ? ver(M + 1, 0, 0, '0') : ver(M, mi + 1, 0, '0'))]; // <=
}

/**
 * Aralık dizgisi → donmuş { raw, sets: [[{op, v}]] } | null (geçersiz).
 * "" ve "*" her sürümü (ön sürümler hariç) kabul eder.
 */
export function parseRange(range, { includePrerelease = false } = {}) {
  const z = includePrerelease ? '0' : '';
  if (typeof range !== 'string' || range.length > 1024) return null;
  const sets = [];
  for (const part of range.split('||')) {
    // "1.2.3 - 2.3.4" tire aralığı
    const s = part.trim().replace(/(\^|~>?|>=|<=|>|<|=)\s+/g, '$1');
    const hy = /^(\S+)\s+-\s+(\S+)$/.exec(s);
    let comps = [];
    if (hy) {
      const ap = parsePartial(hy[1]), bp = parsePartial(hy[2]);
      if (!ap || !bp) return null;
      const a = ap.p != null ? [cmpr('>=', ver(ap.M, ap.m, ap.p, ap.pre || z))] : expand('>=' + hy[1], z);
      let b;
      if (bp.M == null) b = [];
      else if (bp.p != null) b = [cmpr('<=', ver(bp.M, bp.m, bp.p, bp.pre))];
      else b = expand('<=' + hy[2]);
      if (!b) return null;
      comps = [...a, ...b];
    } else if (s !== '') {
      for (const tok of s.split(/\s+/)) { const e = expand(tok, z); if (!e) return null; comps.push(...e); }
    }
    sets.push(Object.freeze(comps.map((c) => Object.freeze(c))));
  }
  return Object.freeze({ raw: range, sets: Object.freeze(sets) });
}

/** Geçerli aralık mı */
export const validRange = (r) => parseRange(r) !== null;

function testComp(c, v) {
  const d = compare(v, c.v);
  switch (c.op) {
    case '=': return d === 0;
    case '>': return d > 0;
    case '>=': return d >= 0;
    case '<': return d < 0;
    case '<=': return d <= 0;
    default: return false;
  }
}
function testSet(set, v, includePrerelease) {
  for (const c of set) if (!testComp(c, v)) return false;
  if (v.prerelease.length && !includePrerelease) {
    // npm kuralı: ön sürüm ancak aynı çekirdekte ön sürüm taşıyan bir karşılaştırıcı varsa eşleşir
    return set.some((c) => c.v.prerelease.length > 0 && compareCore(c.v, v) === 0);
  }
  return true;
}

/** Sürüm aralığı sağlıyor mu. Geçersiz sürüm ya da aralık → false. */
export function satisfies(version, range, { includePrerelease = false } = {}) {
  const v = typeof version === 'string' ? parse(version) : version;
  const r = typeof range === 'string' ? parseRange(range, { includePrerelease }) : range;
  if (!v || !r) return false;
  return r.sets.some((set) => testSet(set, v, includePrerelease));
}

/** Listeden aralığı sağlayan en yüksek sürüm (yoksa null) */
export function maxSatisfying(list, range, opts) {
  let best = null;
  for (const v of list) if (valid(v) && satisfies(v, range, opts) && (best === null || gt(v, best))) best = v;
  return best;
}
