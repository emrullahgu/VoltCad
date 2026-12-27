// Parametre tablosu ve formüllü boyutsal kısıtlar — saf mantık, DOM yok (arayüz: src/ext/constraints2.js).
//
// AutoCAD PARAMETERS (Parametre Yöneticisi) karşılığı: kullanıcı parametreleri (ad, ifade, birim, açıklama) ve
// adlandırılmış boyutsal kısıtlar (d1, rad1, dia1, ang1 …) tek bir ad uzayında birbirine başvurabilir.
//
// Güvenli ifade ayrıştırıcı (eval / Function YOK): özyinelemeli iniş ayrıştırıcısı → sözdizim ağacı → yorumlayıcı.
//   İşleçler: + - * / ^ (sağdan birleşir; -2^2 = -4), % (mod), parantez, tekli + -
//   Fonksiyonlar: sin cos tan (derece alır), asin acos atan (derece döner), atan2(y; x), sqrt abs min max round floor ceil trunc
//                 ln log (10 tabanlı) exp pow(a; b) — bağımsız değişken ayırıcı ',' ya da ';'
//   Sabitler: pi, e
//   Birim sonekli sayılar (bitişik yazılır): 10mm 2.5cm 3m 0.1km 12in 2ft (çizim birimine çevrilir — INSUNITS),
//                 30deg 30° (derece) 0.5rad (dereceye çevrilir)
//   Ondalık ayırıcı nokta (.) — virgül bağımsız değişken ayırıcıdır.
// Döngü tespiti: bağımlılık çizgesinde derinlik öncelikli arama (beyaz/gri/siyah); döngü yolu raporlanır.
import { DIMENSIONAL, nextDimName, consIds } from './constraints.js';
import { t } from './i18n.js';

export const MAX_EXPR = 1000;
const MAX_DEPTH = 64;
const R2D = 180 / Math.PI, D2R = Math.PI / 180;

/** Fonksiyonlar (trigonometrik olanlar derece ile çalışır — CAD ölçüleri derecedir) */
export const FUNCS = {
  sin: [1, (a) => Math.sin(a * D2R)], cos: [1, (a) => Math.cos(a * D2R)], tan: [1, (a) => Math.tan(a * D2R)],
  asin: [1, (a) => Math.asin(a) * R2D], acos: [1, (a) => Math.acos(a) * R2D], atan: [1, (a) => Math.atan(a) * R2D],
  atan2: [2, (y, x) => Math.atan2(y, x) * R2D],
  sqrt: [1, Math.sqrt], abs: [1, Math.abs], round: [1, (a) => Math.sign(a) * Math.round(Math.abs(a))], floor: [1, Math.floor], ceil: [1, Math.ceil], trunc: [1, Math.trunc],
  ln: [1, Math.log], log: [1, Math.log10], exp: [1, Math.exp], pow: [2, Math.pow],
  min: [-1, (...a) => Math.min(...a)], max: [-1, (...a) => Math.max(...a)],
};
export const CONSTS = { pi: Math.PI, e: Math.E };
/** Uzunluk birimleri → mm, açı birimleri → derece */
export const LEN_UNITS = { mm: 1, cm: 10, m: 1000, km: 1e6, in: 25.4, ft: 304.8 };
export const ANG_UNITS = { deg: 1, '°': 1, rad: R2D };
/**
 * INSUNITS → mm çarpanı (0 birimsiz: mm kabul edilir). Kodlar AutoCAD DXF başvurusu, HEADER $INSUNITS:
 * 0 birimsiz, 1 inç, 2 fit, 3 mil, 4 mm, 5 cm, 6 m, 7 km, 8 mikroinç, 9 mil (thou), 10 yarda, 11 ångström, 12 nanometre,
 * 13 mikron, 14 desimetre, 15 dekametre, 16 hektometre, 17 gigametre, 18 astronomi birimi, 19 ışık yılı, 20 parsek,
 * 21 ABD ölçme fiti, 22 ABD ölçme inçi, 23 ABD ölçme yardası, 24 ABD ölçme mili.
 * AU = 149 597 870 700 m (IAU 2012 Karar B2), ışık yılı = 9 460 730 472 580 800 m (IAU; Jülyen yılı × c),
 * parsek = 648000/π AU (IAU 2015 Karar B2); ABD ölçme fiti = 1200/3937 m.
 */
const USFT = (1200 / 3937) * 1000, AU = 149597870700e3;
const INSUNITS_MM = {
  0: 1, 1: 25.4, 2: 304.8, 3: 1609344, 4: 1, 5: 10, 6: 1000, 7: 1e6, 8: 0.0000254, 9: 0.0254, 10: 914.4,
  11: 1e-7, 12: 1e-6, 13: 0.001, 14: 100, 15: 1e4, 16: 1e5, 17: 1e12, 18: AU, 19: 9460730472580800e3, 20: (AU * 648000) / Math.PI,
  21: USFT, 22: USFT / 12, 23: USFT * 3, 24: USFT * 5280,
};
export const unitFactorMm = (insunits) => INSUNITS_MM[insunits] ?? 1;

const ID_START = /[A-Za-z_ÇĞİÖŞÜçğıöşü]/, ID_PART = /[A-Za-z0-9_ÇĞİÖŞÜçğıöşü]/;
const RESERVED = new Set([...Object.keys(FUNCS), ...Object.keys(CONSTS)]);

/** Geçerli parametre adı mı: harf/_ ile başlar, harf-rakam-_; 1–64 karakter; fonksiyon / sabit adı olamaz */
export function validName(n) {
  if (typeof n !== 'string' || !n.length || n.length > 64) return false;
  if (!ID_START.test(n[0])) return false;
  for (const ch of n) if (!ID_PART.test(ch)) return false;
  return !RESERVED.has(n.toLowerCase());
}

export class ExprError extends Error {}

// ---------------------------------------------------------------- sözcük çözümleyici

/** İfade → simgeler [{t:'num'|'id'|'op'|'(' |')'|',', v, pos, unit?}] */
export function tokenize(src) {
  const s = String(src ?? '');
  if (s.length > MAX_EXPR) throw new ExprError(t('İfade çok uzun (en çok {max} karakter)', { max: MAX_EXPR }));
  const out = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i));
      if (!m) throw new ExprError(t('Geçersiz sayı (konum {pos})', { pos: i + 1 }));
      const tok = { t: 'num', v: Number(m[0]), pos: i };
      i += m[0].length;
      // bitişik birim soneki
      const um = /^(mm|cm|km|m|in|ft|deg|rad|°)(?![A-Za-z0-9_ÇĞİÖŞÜçğıöşü])/.exec(s.slice(i));
      if (um) { tok.unit = um[1]; i += um[1].length; }
      if (!Number.isFinite(tok.v)) throw new ExprError(t('Geçersiz sayı (konum {pos})', { pos: tok.pos + 1 }));
      out.push(tok);
      continue;
    }
    if (ID_START.test(ch)) {
      let j = i + 1;
      while (j < s.length && ID_PART.test(s[j])) j++;
      out.push({ t: 'id', v: s.slice(i, j), pos: i });
      i = j; continue;
    }
    if ('+-*/^%'.includes(ch)) { out.push({ t: 'op', v: ch, pos: i }); i++; continue; }
    if (ch === '(' || ch === ')') { out.push({ t: ch, v: ch, pos: i }); i++; continue; }
    if (ch === ',' || ch === ';') { out.push({ t: ',', v: ch, pos: i }); i++; continue; }
    throw new ExprError(t("Beklenmeyen karakter '{ch}' (konum {pos})", { ch, pos: i + 1 }));
  }
  return out;
}

// ---------------------------------------------------------------- ayrıştırıcı

/**
 * İfade → sözdizim ağacı. Düğümler: {k:'num', v, unit?} {k:'ref', n} {k:'neg', a} {k:'bin', op, a, b} {k:'call', f, args}
 * Dilbilgisi: expr := term (('+'|'-') term)* ; term := unary (('*'|'/'|'%') unary)* ; unary := ('-'|'+') unary | power ;
 *             power := primary ('^' unary)? ; primary := num | id | id '(' args ')' | '(' expr ')'
 */
export function parseExpr(src) {
  const toks = tokenize(src);
  if (!toks.length) throw new ExprError(t('Boş ifade'));
  let p = 0, depth = 0;
  const peek = () => toks[p];
  const want = (ty) => { const k = toks[p]; if (!k || k.t !== ty) throw new ExprError(k ? t("'{tok}' bekleniyordu (konum {pos})", { tok: ty, pos: k.pos + 1 }) : t("'{tok}' bekleniyordu (ifade bitti)", { tok: ty })); p++; return k; };
  const enter = () => { if (++depth > MAX_DEPTH) throw new ExprError(t('İfade çok derin iç içe')); };
  const expr = () => {
    enter();
    let a = term();
    while (peek()?.t === 'op' && (peek().v === '+' || peek().v === '-')) { const op = toks[p++].v; a = { k: 'bin', op, a, b: term() }; }
    depth--; return a;
  };
  const term = () => {
    let a = unary();
    while (peek()?.t === 'op' && '*/%'.includes(peek().v)) { const op = toks[p++].v; a = { k: 'bin', op, a, b: unary() }; }
    return a;
  };
  const unary = () => {
    const k = peek();
    if (k?.t === 'op' && (k.v === '-' || k.v === '+')) { p++; enter(); const a = unary(); depth--; return k.v === '-' ? { k: 'neg', a } : a; }
    return power();
  };
  const power = () => {
    const a = primary();
    if (peek()?.t === 'op' && peek().v === '^') { p++; enter(); const b = unary(); depth--; return { k: 'bin', op: '^', a, b }; }
    return a;
  };
  const primary = () => {
    const k = toks[p];
    if (!k) throw new ExprError(t('İfade beklenmedik şekilde bitti'));
    if (k.t === 'num') { p++; return k.unit ? { k: 'num', v: k.v, unit: k.unit } : { k: 'num', v: k.v }; }
    if (k.t === '(') { p++; const a = expr(); want(')'); return a; }
    if (k.t === 'id') {
      p++;
      if (peek()?.t === '(') {
        const f = k.v.toLowerCase();
        if (!FUNCS[f]) throw new ExprError(t('Bilinmeyen fonksiyon: {name}', { name: k.v }));
        p++;
        const args = [];
        if (peek()?.t !== ')') { args.push(expr()); while (peek()?.t === ',') { p++; args.push(expr()); } }
        want(')');
        const n = FUNCS[f][0];
        if (n >= 0 && args.length !== n) throw new ExprError(t('{f}() {n} bağımsız değişken alır', { f, n }));
        if (n < 0 && !args.length) throw new ExprError(t('{f}() en az bir bağımsız değişken alır', { f }));
        return { k: 'call', f, args };
      }
      const c = k.v.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(CONSTS, c)) return { k: 'num', v: CONSTS[c] };
      return { k: 'ref', n: k.v };
    }
    throw new ExprError(t("Beklenmeyen '{ch}' (konum {pos})", { ch: k.v, pos: k.pos + 1 }));
  };
  const ast = expr();
  if (p < toks.length) throw new ExprError(t("Fazla simge '{ch}' (konum {pos})", { ch: toks[p].v, pos: toks[p].pos + 1 }));
  return ast;
}

/** Ağacın başvurduğu adlar */
export function refsOf(ast, out = new Set()) {
  if (!ast) return out;
  switch (ast.k) {
    case 'ref': out.add(ast.n); break;
    case 'neg': refsOf(ast.a, out); break;
    case 'bin': refsOf(ast.a, out); refsOf(ast.b, out); break;
    case 'call': ast.args.forEach((a) => refsOf(a, out)); break;
    default: break;
  }
  return out;
}

/**
 * Ağacı değerlendirir.
 * @param {(name:string) => number} lookup  ad → değer (bilinmiyorsa ExprError fırlatmalı)
 * @param {{lenFactor?: number}} opts  lenFactor: 1 mm'nin çizim birimindeki karşılığı (mm çizimde 1, m çizimde 0.001)
 */
export function evalAst(ast, lookup, opts = {}) {
  const lf = opts.lenFactor ?? 1;
  const ev = (n) => {
    switch (n.k) {
      case 'num': {
        if (!n.unit) return n.v;
        if (LEN_UNITS[n.unit] != null) return n.v * LEN_UNITS[n.unit] * lf;
        return n.v * ANG_UNITS[n.unit];
      }
      case 'ref': return lookup(n.n);
      case 'neg': return -ev(n.a);
      case 'bin': {
        const a = ev(n.a), b = ev(n.b);
        switch (n.op) {
          case '+': return a + b; case '-': return a - b; case '*': return a * b;
          case '/': if (b === 0) throw new ExprError(t('Sıfıra bölme')); return a / b;
          case '%': if (b === 0) throw new ExprError(t('Sıfıra göre mod')); return a % b;
          case '^': return Math.pow(a, b);
          default: throw new ExprError(t('Bilinmeyen işleç {op}', { op: n.op }));
        }
      }
      case 'call': return FUNCS[n.f][1](...n.args.map(ev));
      default: throw new ExprError(t('Bozuk ifade'));
    }
  };
  const v = ev(ast);
  if (!Number.isFinite(v)) throw new ExprError(t('Sonuç sayı değil (tanım dışı değer)'));
  return v;
}

/** Tek ifadeyi değerlendirir (env: ad → değer nesnesi ya da Map) */
export function evaluate(src, env = {}, opts = {}) {
  const ast = parseExpr(src);
  const get = env instanceof Map ? (n) => env.get(n) : (n) => (Object.prototype.hasOwnProperty.call(env, n) ? env[n] : undefined);
  return evalAst(ast, (n) => { const v = get(n); if (!Number.isFinite(v)) throw new ExprError(t('Tanımsız ad: {name}', { name: n })); return v; }, opts);
}

/**
 * Tanım listesini bağımlılık sırasıyla değerlendirir.
 * @param {{name:string, expr:string}[]} defs
 * @returns {{values: Map<string, number>, errors: Map<string, string>, order: string[], cycles: string[][]}}
 */
export function evaluateAll(defs, opts = {}) {
  const values = new Map(), errors = new Map(), order = [], cycles = [];
  const byName = new Map();
  for (const d of defs) {
    if (byName.has(d.name)) { errors.set(d.name, `Yinelenen ad: ${d.name}`); continue; }
    byName.set(d.name, d);
  }
  const asts = new Map();
  for (const [n, d] of byName) {
    try { asts.set(n, parseExpr(d.expr)); } catch (err) { errors.set(n, err.message); }
  }
  const color = new Map(); // 0 beyaz, 1 gri, 2 siyah
  const stack = [];
  const visit = (n) => {
    if (color.get(n) === 2) return;
    if (color.get(n) === 1) { const i = stack.indexOf(n); const cyc = [...stack.slice(i), n]; cycles.push(cyc); for (const x of stack.slice(i)) if (!errors.has(x)) errors.set(x, t('Döngüsel başvuru: {cycle}', { cycle: cyc.join(' → ') })); return; }
    color.set(n, 1); stack.push(n);
    const ast = asts.get(n);
    if (ast) for (const r of refsOf(ast)) if (byName.has(r)) visit(r);
    stack.pop(); color.set(n, 2);
    if (!ast || errors.has(n)) return;
    try {
      const v = evalAst(ast, (r) => {
        if (values.has(r)) return values.get(r);
        if (errors.has(r)) throw new ExprError(t('{name} hatalı', { name: r }));
        throw new ExprError(t('Tanımsız ad: {name}', { name: r }));
      }, opts);
      values.set(n, v); order.push(n);
    } catch (err) { errors.set(n, err.message); }
  };
  for (const n of byName.keys()) visit(n);
  return { values, errors, order, cycles };
}

// ---------------------------------------------------------------- belge bağlama

export const PARAM_UNITS = { len: t('Uzunluk'), ang: t('Açı'), none: t('Birimsiz') };
const UNIT_OF = { LEN: 'len', DX: 'len', DY: 'len', RAD: 'len', DIA: 'len', ANG: 'ang' };

/** Belgenin kullanıcı parametreleri ([{name, expr, unit, desc, value}]) */
export function getParams(doc) {
  if (!Array.isArray(doc.vcParams)) doc.vcParams = [];
  return doc.vcParams;
}

/** Boyutsal kısıtlar (adlı) */
export const dimConstraints = (doc) => (doc.constraints || []).filter((c) => DIMENSIONAL.has(c.type));

/** Ad uzayındaki tüm tanımlar: kullanıcı parametreleri + adlı boyutsal kısıtlar (ifadesizse değeri) */
export function allDefs(doc) {
  const defs = getParams(doc).map((p) => ({ name: p.name, expr: p.expr, kind: 'param', ref: p }));
  for (const c of dimConstraints(doc)) if (c.name) defs.push({ name: c.name, expr: c.expr ?? fmtNum(c.value), kind: 'dim', ref: c });
  return defs;
}
export const fmtNum = (v) => (Number.isFinite(v) ? String(+v.toPrecision(12)) : '0');
const lenOpts = (doc) => ({ lenFactor: 1 / unitFactorMm(doc?.units ?? 4) });

/** Belgenin parametre ve formüllerini değerlendirir (değiştirmez) */
export function evaluateDoc(doc) { return evaluateAll(allDefs(doc), lenOpts(doc)); }

/**
 * Kısıt değeri türü için geçerli mi. c verilirse kısıtın biçimi de gözetilir: yayın içerdiği açı (tek nesneli ANG)
 * validConstraint ile aynı biçimde 0 < v < 360 olmalıdır (iki çizgi arası açı: −360 < v < 360).
 */
export function validDimValue(type, v, c = null) {
  if (!Number.isFinite(v)) return false;
  if (type === 'DX' || type === 'DY') return v >= 0;
  if (type === 'ANG') return c && !c.b ? v > 0 && v < 360 : v > -360 && v < 360;
  return v > 0;
}
/** validDimValue reddinin açıklaması */
export const dimValueHint = (type, c = null) => (type === 'DX' || type === 'DY' ? t('negatif olamaz')
  : type === 'ANG' ? (c && !c.b ? t('yay açısı 0 ile 360 arasında olmalı') : t('−360 ile 360 arasında olmalı')) : t('pozitif olmalı'));

const snapState = (doc) => ({
  params: structuredClone(getParams(doc)),
  cons: new Map(dimConstraints(doc).map((c) => [c, { value: c.value, expr: c.expr, name: c.name }])),
});
const putState = (doc, st) => {
  doc.vcParams = structuredClone(st.params);
  for (const [c, v] of st.cons) { c.value = v.value; if (v.expr == null) delete c.expr; else c.expr = v.expr; if (v.name == null) delete c.name; else c.name = v.name; }
};

/**
 * Parametre tablosunu değiştirir, tüm formülleri yeniden değerlendirir, kısıtları çözer — tek geri alma adımı.
 * mutate(doc) içinde getParams(doc) / kısıt name-expr alanları değiştirilir. Hata (sözdizimi, döngü, geçersiz değer,
 * çözülemeyen kısıt) varsa hiçbir şey değişmez ve Error fırlatılır.
 * @returns {{values: Map, changed: object[]}}
 */
export function updateParams(doc, label, mutate) {
  const before = snapState(doc);
  try {
    mutate?.(doc);
    // ad çakışmaları
    const names = new Set();
    for (const d of allDefs(doc)) {
      if (!validName(d.name)) throw new ExprError(t('Geçersiz ad: "{name}" (harfle başlamalı; harf, rakam, _ — fonksiyon/sabit adı olamaz)', { name: d.name }));
      const key = d.name.toLocaleUpperCase('tr');
      if (names.has(key)) throw new ExprError(t('Ad zaten kullanılıyor: {name}', { name: d.name }));
      names.add(key);
    }
    const r = evaluateDoc(doc);
    if (r.errors.size) { const [n, m] = r.errors.entries().next().value; throw new ExprError(`${n}: ${m}`); }
    const changed = [];
    for (const p of getParams(doc)) p.value = r.values.get(p.name);
    for (const c of dimConstraints(doc)) {
      if (!c.name || !r.values.has(c.name)) continue;
      const v = r.values.get(c.name);
      if (!validDimValue(c.type, v, c)) throw new ExprError(t('{name}: geçersiz değer {v} ({hint})', { name: c.name, v: fmtNum(v), hint: dimValueHint(c.type, c) }));
      if (Math.abs(v - c.value) > 1e-12 * Math.max(1, Math.abs(v))) { c.value = v; changed.push(c); }
    }
    const after = snapState(doc);
    const locked = new Set(changed.flatMap(consIds));
    const extra = doc.solveConstraints(locked);
    if (changed.length && doc.lastSolveError > 1e-6) {
      // çözülemiyor: geri al
      throw new ExprError(t('Kısıtlar bu değerlerle sağlanamıyor (kalan hata {err}) — değişiklik uygulanmadı', { err: doc.lastSolveError.toExponential(2) }));
    }
    doc.commit(label, extra, { undo: () => putState(doc, before), redo: () => putState(doc, after) });
    return { values: r.values, changed };
  } catch (err) {
    putState(doc, before);
    throw err;
  }
}

/** Kullanıcı parametresi ekler / günceller (ifade ya da sayı) */
export function setParam(doc, name, expr, extra = {}) {
  const src = typeof expr === 'number' ? fmtNum(expr) : String(expr ?? '').trim();
  return updateParams(doc, t('Parametre: {name}', { name }), () => {
    const dim = dimConstraints(doc).find((c) => c.name === name);
    if (dim) { dim.expr = src; return; }
    const ps = getParams(doc);
    const p = ps.find((x) => x.name === name);
    if (p) { p.expr = src; Object.assign(p, extra); } else ps.push({ name, expr: src, unit: extra.unit || 'len', desc: extra.desc || '' });
  });
}

/** Parametreyi siler (başka formüller kullanıyorsa hata) */
export function deleteParam(doc, name) {
  const users = allDefs(doc).filter((d) => d.name !== name && (() => { try { return refsOf(parseExpr(d.expr)).has(name); } catch { return false; } })());
  if (users.length) throw new ExprError(t('{name} şu formüllerde kullanılıyor: {list}', { name, list: users.map((d) => d.name).join(', ') }));
  return updateParams(doc, t('Parametre sil: {name}', { name }), () => { doc.vcParams = getParams(doc).filter((p) => p.name !== name); });
}

/** Ad → değer (parametre ya da adlı boyutsal kısıt; yoksa undefined) */
export function getParamValue(doc, name) {
  const p = getParams(doc).find((x) => x.name === name);
  if (p) { if (Number.isFinite(p.value)) return p.value; const r = evaluateDoc(doc); return r.values.get(name); }
  const c = dimConstraints(doc).find((x) => x.name === name);
  return c ? c.value : undefined;
}

/** Yeni boyutsal kısıt için ad (parametre adlarıyla da çakışmaz) */
export function newDimName(doc, type) {
  const taken = new Set(allDefs(doc).map((d) => d.name));
  return nextDimName(type, taken);
}

/** Birim türü (gösterim için) */
export const unitOfConstraint = (c) => UNIT_OF[c.type] || 'none';

/** .vcad / DXF için serileştirme */
export function serializeParams(doc) {
  const ps = getParams(doc);
  return ps.length ? ps.map(({ name, expr, unit, desc }) => ({ name, expr, unit, desc })) : undefined;
}
export function restoreParams(doc, data) {
  doc.vcParams = Array.isArray(data) ? data.filter((p) => p && typeof p.name === 'string' && typeof p.expr === 'string').map((p) => ({ name: p.name, expr: p.expr, unit: p.unit in PARAM_UNITS ? p.unit : 'none', desc: String(p.desc ?? '') })) : [];
  const r = evaluateDoc(doc);
  for (const p of doc.vcParams) p.value = r.values.get(p.name);
  return r;
}
