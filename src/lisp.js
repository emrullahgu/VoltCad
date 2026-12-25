// VoltCAD AutoLISP yorumlayıcısı (alt küme). Not: Lisp#eval kendi ifade değerlendiricimizdir, JavaScript eval() kullanılmaz. Korumalı alanda çalışır: dosya sistemi / ağ / JS erişimi yoktur.
// Tam sayılar BigInt (AutoLISP INT, bölme kesirli kısmı atar), gerçek sayılar Number (REAL).
import { unitsOf, isDecimal, formatLength, formatDirection, parseLength, parseAngle, convertInput } from './units.js';
import { cleanMText } from './geometry.js';
import { SYSVARS, sysvarToLisp } from './sysvars.js';
import { t } from './i18n.js';
import { lastId } from './selectobj.js'; // Ü3.2
import { polySelect } from './selectgeom.js'; // Ü3.2: ssget F / WP / CP

export class Sym { constructor(name) { this.name = name; } toString() { return this.name; } }
const SYMS = new Map();
export const sym = (n) => { n = n.toUpperCase(); let s = SYMS.get(n); if (!s) { s = new Sym(n); SYMS.set(n, s); } return s; };
export class Cons { constructor(car, cdr) { this.car = car; this.cdr = cdr; } }
export class Ename { constructor(id) { this.id = id; } }
export class PickSet { constructor(ids) { this.ids = [...ids]; } }
export class LispError extends Error {}
class Closure { constructor(name, params, locals, body, env) { Object.assign(this, { name, params, locals, body, env }); } }
class Exit extends Error {}
export class LFile { constructor(name, mode, text) { this.name = name; this.mode = mode; this.lines = mode === 'r' ? text.split(/\r\n|\r|\n/) : null; this.pos = 0; this.buf = mode === 'a' ? text : ''; this.open = true; } }

const T = sym('T'), QUOTE = sym('QUOTE'), PAUSE = '\\';
const isNum = (x) => typeof x === 'bigint' || typeof x === 'number';
const num = (x) => { if (typeof x === 'bigint') return Number(x); if (typeof x === 'number') return x; throw new LispError(t('hatalı bağımsız değişken tipi: sayı bekleniyordu: {x}', { x: show(x) })); };
const int = (x) => { if (typeof x === 'bigint') return x; if (typeof x === 'number' && Number.isInteger(x)) return BigInt(x); throw new LispError(t('hatalı bağımsız değişken tipi: tam sayı bekleniyordu: {x}', { x: show(x) })); };
const L = (arr) => (arr && arr.length ? arr : null);
const asList = (x) => { if (x == null) return []; if (Array.isArray(x)) return x; throw new LispError(t('hatalı bağımsız değişken tipi: liste bekleniyordu: {x}', { x: show(x) })); };
const truthy = (x) => x != null && x !== false;
const bool = (b) => (b ? T : null);
const str = (x) => { if (typeof x !== 'string') throw new LispError(t('hatalı bağımsız değişken tipi: dize bekleniyordu: {x}', { x: show(x) })); return x; };
const pt = (x) => { const a = asList(x); if (a.length < 2) throw new LispError(t('hatalı nokta: {x}', { x: show(x) })); return [num(a[0]), num(a[1]), a.length > 2 ? num(a[2]) : 0]; };
const real = (v) => (typeof v === 'bigint' ? Number(v) : v);

export function fmtReal(v) {
  if (!isFinite(v)) return v > 0 ? '1.#INF' : v < 0 ? '-1.#INF' : '-1.#IND';
  let s = (+v.toPrecision(6)).toString();
  if (/e/.test(s)) s = v.toExponential(5).replace(/\.?0+e/, 'e');
  else if (!/\./.test(s)) s += '.0';
  return s;
}
export function show(x, princ = false) {
  if (x == null) return 'nil';
  if (x === true) return 'T';
  if (x instanceof Sym) return x.name;
  if (typeof x === 'bigint') return x.toString();
  if (typeof x === 'number') return fmtReal(x);
  if (typeof x === 'string') return princ ? x : '"' + x.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"';
  if (Array.isArray(x)) return '(' + x.map((v) => show(v, princ)).join(' ') + ')';
  if (x instanceof Cons) return '(' + show(x.car, princ) + ' . ' + show(x.cdr, princ) + ')';
  // LISP değeri (VL-PRINC-TO-STRING, PRINC/PRIN1 dosyaya): arayüz diline bağlı olmamalı — sabit biçim, çevrilmez
  if (x instanceof Ename) return `<Nesne adı: ${x.id.toString(16)}>`;
  if (x instanceof PickSet) return `<Seçim kümesi: ${x.ids.length}>`;
  if (x instanceof Closure) return `#<USUBR @${x.name || 'lambda'}>`;
  if (typeof x === 'function') return `#<SUBR @${x.lname || 'yerleşik'}>`;
  if (x instanceof LFile) return `#<file "${x.name}">`;
  return String(x);
}

// ---------------- Okuyucu ----------------
/** Okuyucunun izin verdiği en derin parantez iç içeliği (yığın taşmasına karşı) */
export const READ_MAX_DEPTH = 1000;
export function read(src) {
  const toks = [];
  const re = /\s*(?:(;\|[\s\S]*?\|;)|(;[^\r\n]*)|("(?:\\.|[^"\\])*")|([()'])|([^\s()';"]+))/y;
  let m; re.lastIndex = 0;
  while (re.lastIndex < src.length && (m = re.exec(src))) {
    if (m[1] || m[2]) continue;
    if (m[3]) toks.push({ s: m[3].slice(1, -1).replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t', r: '\r', e: '\x1b' }[c] ?? c)) });
    else if (m[4]) toks.push(m[4]);
    else if (m[5]) toks.push(m[5]);
    if (!m[0].length) break;
  }
  let i = 0, depth = 0;
  const atom = (t) => {
    if (typeof t === 'object') return t.s;
    if (/^[-+]?\d+$/.test(t)) return BigInt(t);
    if (/^[-+]?(\d+\.\d*|\.\d+|\d+)([eE][-+]?\d+)?$/.test(t)) return parseFloat(t);
    if (/^nil$/i.test(t)) return null;
    return sym(t);
  };
  const form = () => {
    if (i >= toks.length) throw new LispError(t('ifade eksik: kapanmamış parantez'));
    const tk = toks[i++];
    if (tk === '(') {
      // Ü7 fuzz: derin iç içelik (ör. 100 000 '(') okuyucuda yığın taşması (RangeError) veriyordu; gerçek kodda derinlik < 100
      if (++depth > READ_MAX_DEPTH) throw new LispError(t('ifade çok derin iç içe (en çok {n} düzey)', { n: READ_MAX_DEPTH }));
      const out = [];
      while (true) {
        if (i >= toks.length) throw new LispError(t('hatalı liste: ")" eksik'));
        if (toks[i] === ')') { i++; depth--; return L(out); }
        if (toks[i] === '.' && out.length) { i++; const cdr = form(); if (toks[i++] !== ')') throw new LispError(t('hatalı noktalı çift')); depth--; return cdr == null ? out : Array.isArray(cdr) ? [...out, ...cdr] : out.length === 1 ? new Cons(out[0], cdr) : (() => { throw new LispError(t('noktalı liste desteklenmez')); })(); }
        out.push(form());
      }
    }
    if (tk === ')') throw new LispError(t('fazla ")"'));
    if (tk === "'") { // Ü7: ''''… zinciri de derinlik sayılır (yığın taşması)
      if (++depth > READ_MAX_DEPTH) throw new LispError(t('ifade çok derin iç içe (en çok {n} düzey)', { n: READ_MAX_DEPTH }));
      const q = [QUOTE, form()]; depth--; return q;
    }
    return atom(tk);
  };
  const out = [];
  while (i < toks.length) out.push(form());
  return out;
}

// ---------------- Yardımcılar ----------------
function car(x) { if (x == null) return null; if (x instanceof Cons) return x.car; return asList(x)[0] ?? null; }
function cdr(x) { if (x == null) return null; if (x instanceof Cons) return x.cdr; return L(asList(x).slice(1)); }
function cons(a, b) { if (b == null) return [a]; if (Array.isArray(b)) return [a, ...b]; return new Cons(a, b); }
function equal(a, b, fuzz = 0) {
  if (isNum(a) && isNum(b)) return Math.abs(num(a) - num(b)) <= fuzz;
  if (a instanceof Ename && b instanceof Ename) return a.id === b.id;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equal(v, b[i], fuzz));
  if (a instanceof Cons && b instanceof Cons) return equal(a.car, b.car, fuzz) && equal(a.cdr, b.cdr, fuzz);
  return a === b;
}
function eq(a, b) { if (isNum(a) && isNum(b)) return typeof a === typeof b && a === b; if (a instanceof Ename && b instanceof Ename) return a.id === b.id; return a === b; }

export function wcmatch(s, pattern, ci = false) {
  const conv = (p) => {
    let neg = false;
    if (p.startsWith('~')) { neg = true; p = p.slice(1); }
    let r = '';
    for (let i = 0; i < p.length; i++) {
      const c = p[i];
      if (c === '`') { r += (p[++i] || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); continue; }
      if (c === '*') r += '.*'; else if (c === '?') r += '.'; else if (c === '#') r += '[0-9]'; else if (c === '@') r += '[A-Za-zÇĞİÖŞÜçğıöşü]';
      else if (c === '.') r += '[^A-Za-z0-9]';
      else if (c === '[') { const j = p.indexOf(']', i + 1); if (j < 0) { r += '\\['; continue; } let cls = p.slice(i + 1, j); if (cls.startsWith('~')) cls = '^' + cls.slice(1); r += '[' + cls.replace(/\\/g, '\\\\') + ']'; i = j; }
      else r += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    return { re: new RegExp('^' + r + '$', ci ? 'i' : ''), neg };
  };
  return pattern.split(',').some((p) => { const { re, neg } = conv(p); return re.test(s) !== neg; });
}

const D2R = Math.PI / 180;

// ---------------- Yorumlayıcı ----------------
export class Lisp {
  /** host: { doc, editor, app, print(s), getPoint(prompt, base), getString(prompt, spaces), getSelection(prompt), command(args) } */
  constructor(host) {
    this.host = host;
    this.globals = new Map();
    this.initget = null;
    this.dyn = [];
    this.steps = 0;
    this.maxSteps = 5e7;
    this.installBuiltins();
  }

  out(s) { this.host.print?.(s); }

  async evalString(src) {
    let res = null;
    for (const f of read(src)) res = await this.eval(f, null);
    return res;
  }

  /** c:KOMUT tanımlı mı */
  commandFn(name) { const v = this.globals.get(sym('C:' + name)); return v instanceof Closure || typeof v === 'function' ? v : null; }
  async runCommand(name) { const f = this.commandFn(name); if (!f) return false; await this.apply(f, []); return true; }

  // AutoLISP dinamik kapsamlıdır: önce sözcüksel zincir, sonra çağrı yığınındaki etkin defun çerçeveleri
  lookup(s, env) {
    for (let e = env; e; e = e.parent) if (e.vars.has(s)) return e.vars.get(s);
    for (let i = this.dyn.length - 1; i >= 0; i--) if (this.dyn[i].vars.has(s)) return this.dyn[i].vars.get(s);
    return this.globals.has(s) ? this.globals.get(s) : null;
  }
  assign(s, v, env) {
    for (let e = env; e; e = e.parent) if (e.vars.has(s)) { e.vars.set(s, v); return v; }
    for (let i = this.dyn.length - 1; i >= 0; i--) if (this.dyn[i].vars.has(s)) { this.dyn[i].vars.set(s, v); return v; }
    this.globals.set(s, v); return v;
  }

  async eval(x, env) {
    if (++this.steps > this.maxSteps) throw new LispError(t('işlem sınırı aşıldı (sonsuz döngü?)'));
    if (x instanceof Sym) { if (x === T) return T; return this.lookup(x, env); }
    if (!Array.isArray(x)) return x;
    const head = x[0];
    if (head instanceof Sym) {
      switch (head.name) {
        case 'QUOTE': case 'FUNCTION': return x[1] ?? null;
        case 'SETQ': { let v = null; for (let i = 1; i < x.length; i += 2) { if (!(x[i] instanceof Sym)) throw new LispError(t('setq: sembol bekleniyordu')); v = await this.eval(x[i + 1], env); this.assign(x[i], v, env); } return v; }
        case 'IF': return truthy(await this.eval(x[1], env)) ? this.eval(x[2], env) : x.length > 3 ? this.eval(x[3], env) : null;
        case 'COND': { for (const cl of x.slice(1)) { const c = asList(cl); const t = await this.eval(c[0], env); if (truthy(t)) { let r = t; for (const f of c.slice(1)) r = await this.eval(f, env); return r; } } return null; }
        case 'PROGN': { let r = null; for (const f of x.slice(1)) r = await this.eval(f, env); return r; }
        case 'AND': { for (const f of x.slice(1)) if (!truthy(await this.eval(f, env))) return null; return T; }
        case 'OR': { for (const f of x.slice(1)) if (truthy(await this.eval(f, env))) return T; return null; }
        case 'WHILE': { let r = null; while (truthy(await this.eval(x[1], env))) for (const f of x.slice(2)) r = await this.eval(f, env); return r; }
        case 'REPEAT': { const n = Number(int(await this.eval(x[1], env))); let r = null; for (let k = 0; k < n; k++) for (const f of x.slice(2)) r = await this.eval(f, env); return r; }
        case 'FOREACH': { const v = x[1]; const lst = asList(await this.eval(x[2], env)); const e2 = { vars: new Map(), parent: env }; let r = null; for (const it of lst) { e2.vars.set(v, it); for (const f of x.slice(3)) r = await this.eval(f, e2); } return r; }
        case 'DEFUN': { const name = x[1]; const f = this.makeClosure(name.name, x[2], x.slice(3), null); this.globals.set(name, f); return name; }
        case 'LAMBDA': return this.makeClosure(null, x[1], x.slice(2), env);
        case 'VL-CATCH-ALL-APPLY': { const f = await this.eval(x[1], env); const args = asList(await this.eval(x[2], env)); try { return await this.apply(f, args); } catch (e) { if (e instanceof Exit) throw e; return { lispError: e.message }; } }
        default: break;
      }
    }
    const f = await this.eval(head, env);
    const args = [];
    for (let i = 1; i < x.length; i++) args.push(await this.eval(x[i], env));
    return this.apply(f, args, head);
  }

  makeClosure(name, params, body, env) {
    const ps = asList(params);
    const slash = ps.findIndex((p) => p instanceof Sym && p.name === '/');
    return new Closure(name, slash >= 0 ? ps.slice(0, slash) : ps, slash >= 0 ? ps.slice(slash + 1) : [], body, env);
  }

  async apply(f, args, head) {
    if (f instanceof Sym) { head = f; f = this.globals.get(f) ?? null; }
    if (typeof f === 'function') return f(args, this);
    if (f instanceof Closure) {
      if (args.length !== f.params.length) throw new LispError(t('bağımsız değişken sayısı hatalı: {name}', { name: f.name || 'lambda' }));
      const env = { vars: new Map(), parent: f.env };
      f.params.forEach((p, i) => env.vars.set(p, args[i]));
      for (const l of f.locals) env.vars.set(l, null);
      let r = null;
      this.dyn.push(env);
      try { for (const b of f.body) r = await this.eval(b, env); } finally { this.dyn.pop(); }
      return r;
    }
    if (Array.isArray(f) && f[0] instanceof Sym && f[0].name === 'LAMBDA') return this.apply(this.makeClosure(null, f[1], f.slice(2), null), args);
    throw new LispError(t('tanımsız fonksiyon: {name}', { name: head instanceof Sym ? head.name : show(f) }));
  }

  def(name, fn) { fn.lname = name; this.globals.set(sym(name), fn); }

  installBuiltins() {
    const d = (n, f) => this.def(n, f);
    this.globals.set(sym('PI'), Math.PI);
    this.globals.set(sym('PAUSE'), PAUSE);
    // aritmetik
    const arith = (op, a, init) => {
      if (!a.length) return init;
      if (a.every((v) => typeof v === 'bigint')) {
        if (a.length === 1) return op === '-' ? -a[0] : op === '/' ? (a[0] === 0n ? err(t('sıfıra bölme')) : 1n / a[0]) : a[0];
        return a.slice(1).reduce((s, v) => { if (op === '/' && v === 0n) err(t('sıfıra bölme')); return op === '+' ? s + v : op === '-' ? s - v : op === '*' ? s * v : s / v; }, a[0]);
      }
      const n = a.map(num);
      if (n.length === 1) return op === '-' ? -n[0] : op === '/' ? 1 / n[0] : n[0];
      return n.slice(1).reduce((s, v) => { if (op === '/' && v === 0) err(t('sıfıra bölme')); return op === '+' ? s + v : op === '-' ? s - v : op === '*' ? s * v : s / v; }, n[0]);
    };
    const err = (m) => { throw new LispError(m); };
    d('+', (a) => arith('+', a, 0n)); d('-', (a) => arith('-', a, 0n)); d('*', (a) => arith('*', a, 1n)); d('/', (a) => arith('/', a, 0n));
    d('1+', ([a]) => (typeof a === 'bigint' ? a + 1n : num(a) + 1)); d('1-', ([a]) => (typeof a === 'bigint' ? a - 1n : num(a) - 1));
    d('REM', (a) => (a.every((v) => typeof v === 'bigint') ? a.slice(1).reduce((s, v) => s % v, a[0]) : a.slice(1).reduce((s, v) => s % num(v), num(a[0]))));
    d('ABS', ([a]) => (typeof a === 'bigint' ? (a < 0n ? -a : a) : Math.abs(num(a))));
    d('MIN', (a) => (a.every((v) => typeof v === 'bigint') ? a.reduce((s, v) => (v < s ? v : s)) : Math.min(...a.map(num))));
    d('MAX', (a) => (a.every((v) => typeof v === 'bigint') ? a.reduce((s, v) => (v > s ? v : s)) : Math.max(...a.map(num))));
    d('SQRT', ([a]) => Math.sqrt(num(a))); d('SIN', ([a]) => Math.sin(num(a))); d('COS', ([a]) => Math.cos(num(a)));
    d('ATAN', ([a, b]) => (b === undefined ? Math.atan(num(a)) : Math.atan2(num(a), num(b))));
    d('EXP', ([a]) => Math.exp(num(a))); d('LOG', ([a]) => Math.log(num(a)));
    d('EXPT', ([a, b]) => (typeof a === 'bigint' && typeof b === 'bigint' && b >= 0n ? a ** b : Math.pow(num(a), num(b))));
    d('FIX', ([a]) => BigInt(Math.trunc(num(a)))); d('FLOAT', ([a]) => num(a));
    d('GCD', ([a, b]) => { let x = int(a), y = int(b); while (y) [x, y] = [y, x % y]; return x < 0n ? -x : x; });
    d('LOGAND', (a) => a.reduce((s, v) => s & int(v), -1n)); d('LOGIOR', (a) => a.reduce((s, v) => s | int(v), 0n));
    d('~', ([a]) => ~int(a)); d('LSH', ([a, n]) => { const k = Number(int(n)); return k >= 0 ? int(a) << BigInt(k) : int(a) >> BigInt(-k); });
    // karşılaştırma
    const cmp = (f) => (a) => { for (let i = 1; i < a.length; i++) { const x = a[i - 1], y = a[i]; const r = typeof x === 'string' ? f(x.localeCompare(y)) : f(num(x) - num(y)); if (!r) return null; } return T; };
    d('=', (a) => { for (let i = 1; i < a.length; i++) if (!(typeof a[0] === 'string' ? a[i] === a[0] : num(a[i]) === num(a[0]))) return null; return T; });
    d('/=', ([a, b]) => bool(typeof a === 'string' ? a !== b : num(a) !== num(b)));
    d('<', cmp((v) => v < 0)); d('>', cmp((v) => v > 0)); d('<=', cmp((v) => v <= 0)); d('>=', cmp((v) => v >= 0));
    d('EQ', ([a, b]) => bool(eq(a, b))); d('EQUAL', ([a, b, f]) => bool(equal(a, b, f == null ? 0 : num(f))));
    d('NOT', ([a]) => bool(!truthy(a))); d('NULL', ([a]) => bool(!truthy(a)));
    d('ZEROP', ([a]) => bool(num(a) === 0)); d('MINUSP', ([a]) => bool(num(a) < 0));
    d('NUMBERP', ([a]) => bool(isNum(a))); d('LISTP', ([a]) => bool(a == null || Array.isArray(a) || a instanceof Cons)); d('ATOM', ([a]) => bool(!(Array.isArray(a) || a instanceof Cons)));
    d('BOUNDP', ([a]) => bool(a instanceof Sym && this.globals.get(a) != null));
    d('TYPE', ([a]) => sym(a == null ? 'NIL' : typeof a === 'bigint' ? 'INT' : typeof a === 'number' ? 'REAL' : typeof a === 'string' ? 'STR' : a instanceof Sym ? 'SYM' : Array.isArray(a) || a instanceof Cons ? 'LIST' : a instanceof Ename ? 'ENAME' : a instanceof PickSet ? 'PICKSET' : a instanceof Closure ? 'USUBR' : typeof a === 'function' ? 'SUBR' : 'UNKNOWN'));
    // listeler
    d('LIST', (a) => L([...a])); d('CONS', ([a, b]) => cons(a, b)); d('CAR', ([a]) => car(a)); d('CDR', ([a]) => cdr(a));
    for (const nm of ['CAAR', 'CADR', 'CDAR', 'CDDR', 'CADDR', 'CDDDR', 'CADAR', 'CAADR', 'CADDDR']) {
      const path = nm.slice(1, -1).split('').reverse();
      d(nm, ([a]) => path.reduce((v, c) => (c === 'A' ? car(v) : cdr(v)), a));
    }
    d('NTH', ([n, l]) => asList(l)[Number(int(n))] ?? null); d('LENGTH', ([l]) => BigInt(asList(l).length));
    d('APPEND', (a) => L(a.flatMap(asList))); d('REVERSE', ([l]) => L([...asList(l)].reverse())); d('LAST', ([l]) => asList(l).at(-1) ?? null);
    d('ASSOC', ([k, l]) => asList(l).find((it) => equal(car(it), k)) ?? null);
    d('MEMBER', ([x, l]) => { const a = asList(l); const i = a.findIndex((v) => equal(v, x)); return i < 0 ? null : a.slice(i); });
    d('SUBST', ([n, o, l]) => { const rec = (x) => (equal(x, o) ? n : Array.isArray(x) ? x.map(rec) : x instanceof Cons ? new Cons(rec(x.car), rec(x.cdr)) : x); return rec(l); });
    d('MAPCAR', async (a, ip) => { const f = a[0]; const ls = a.slice(1).map(asList); const n = Math.min(...ls.map((l) => l.length)); const out = []; for (let i = 0; i < n; i++) out.push(await ip.apply(f, ls.map((l) => l[i]))); return L(out); });
    d('APPLY', async ([f, l], ip) => ip.apply(f, asList(l)));
    d('EVAL', async ([x], ip) => ip.eval(x, null));
    d('VL-REMOVE', ([x, l]) => L(asList(l).filter((v) => !equal(v, x))));
    d('VL-REMOVE-IF', async ([f, l], ip) => { const o = []; for (const v of asList(l)) if (!truthy(await ip.apply(f, [v]))) o.push(v); return L(o); });
    d('VL-REMOVE-IF-NOT', async ([f, l], ip) => { const o = []; for (const v of asList(l)) if (truthy(await ip.apply(f, [v]))) o.push(v); return L(o); });
    d('VL-MEMBER-IF', async ([f, l], ip) => { const a = asList(l); for (let i = 0; i < a.length; i++) if (truthy(await ip.apply(f, [a[i]]))) return a.slice(i); return null; });
    d('VL-SOME', async ([f, l], ip) => { for (const v of asList(l)) if (truthy(await ip.apply(f, [v]))) return T; return null; });
    d('VL-EVERY', async ([f, l], ip) => { for (const v of asList(l)) if (!truthy(await ip.apply(f, [v]))) return null; return T; });
    d('VL-POSITION', ([x, l]) => { const i = asList(l).findIndex((v) => equal(v, x)); return i < 0 ? null : BigInt(i); });
    d('VL-SORT', async ([l, f], ip) => { const a = [...asList(l)]; for (let i = 1; i < a.length; i++) { const v = a[i]; let j = i - 1; while (j >= 0 && truthy(await ip.apply(f, [v, a[j]]))) { a[j + 1] = a[j]; j--; } a[j + 1] = v; } return L(a); });
    d('VL-LIST-LENGTH', ([l]) => BigInt(asList(l).length));
    d('VL-CATCH-ALL-ERROR-P', ([x]) => bool(x && typeof x === 'object' && 'lispError' in x));
    d('VL-CATCH-ALL-ERROR-MESSAGE', ([x]) => x?.lispError ?? null);
    d('VL-LOAD-COM', () => null);
    d('VL-CONSP', ([x]) => bool(Array.isArray(x) || x instanceof Cons));
    // dizeler
    d('STRCAT', (a) => a.map(str).join('')); d('STRLEN', (a) => BigInt(a.map(str).join('').length));
    d('SUBSTR', ([s, st, n]) => { const i = Number(int(st)) - 1; return str(s).substr(i, n == null ? undefined : Number(int(n))); });
    d('STRCASE', ([s, lower]) => (truthy(lower) ? str(s).toLocaleLowerCase('tr') : str(s).toLocaleUpperCase('tr')));
    d('ITOA', ([n]) => int(n).toString()); d('ATOI', ([s]) => BigInt(parseInt(str(s), 10) || 0)); d('ATOF', ([s]) => parseFloat(str(s).replace(',', '.')) || 0);
    d('CHR', ([n]) => String.fromCharCode(Number(int(n)))); d('ASCII', ([s]) => BigInt(str(s).charCodeAt(0) || 0));
    // kip verilmezse çizimin LUNITS / LUPREC / AUNITS / AUPREC değerleri (AutoCAD)
    const uo = (lin, mode, prec) => { const dd = this.host.doc, u = unitsOf(dd), i = (x) => Number(int(x)); if (lin) { if (mode != null) u.lunits = i(mode); if (prec != null) u.luprec = Math.max(0, Math.min(15, i(prec))); } else { if (mode != null) u.aunits = i(mode); if (prec != null) u.auprec = Math.max(0, Math.min(15, i(prec))); else if (dd?.header?.AUPREC == null) u.auprec = 0; } return u; };
    d('RTOS', ([n, mode, prec]) => formatLength(num(n), uo(true, mode, prec), { fixed: true }));
    d('ANGTOS', ([a, mode, prec]) => formatDirection(num(a) / D2R, uo(false, mode, prec), { fixed: true, bare: true }));
    d('DISTOF', ([s, mode]) => { const u = uo(true, mode); if (/^\s*[+-]?[\d\s-]*\d+\/\d+\s*$/.test(str(s)) && isDecimal(u)) u.lunits = 5; /* "1/2" 1 değil 0.5 */ if (!isDecimal(u)) { const q = parseLength(str(s), u); return Number.isFinite(q) ? q : null; } const v = parseFloat(str(s).replace(',', '.')); return isNaN(v) ? null : v; });
    d('ANGTOF', ([s, mode]) => { const u = uo(false, mode); if (u.aunits || u.angbase || u.angdir || Number.isFinite(parseAngle(str(s), u))) { const q = parseAngle(str(s), u); return Number.isFinite(q) ? q * D2R : null; } const v = parseFloat(str(s).replace(',', '.')); return isNaN(v) ? null : v * D2R; });
    d('WCMATCH', ([s, p]) => bool(wcmatch(str(s), str(p))));
    d('VL-STRING-SEARCH', ([p, s, st]) => { const i = str(s).indexOf(str(p), st == null ? 0 : Number(int(st))); return i < 0 ? null : BigInt(i); });
    d('VL-STRING-SUBST', ([n, p, s, st]) => { const S = str(s); const i = S.indexOf(str(p), st == null ? 0 : Number(int(st))); return i < 0 ? S : S.slice(0, i) + str(n) + S.slice(i + p.length); });
    d('VL-STRING-TRIM', ([c, s]) => { const set = new Set(str(c)); let a = 0, b = s.length; while (a < b && set.has(s[a])) a++; while (b > a && set.has(s[b - 1])) b--; return s.slice(a, b); });
    d('VL-STRING-LEFT-TRIM', ([c, s]) => { const set = new Set(str(c)); let a = 0; while (a < s.length && set.has(s[a])) a++; return s.slice(a); });
    d('VL-STRING-RIGHT-TRIM', ([c, s]) => { const set = new Set(str(c)); let b = s.length; while (b > 0 && set.has(s[b - 1])) b--; return s.slice(0, b); });
    d('VL-PRINC-TO-STRING', ([x]) => show(x, true)); d('VL-PRIN1-TO-STRING', ([x]) => show(x));
    d('VL-STRING->LIST', ([s]) => L([...str(s)].map((c) => BigInt(c.charCodeAt(0)))));
    d('VL-LIST->STRING', ([l]) => asList(l).map((c) => String.fromCharCode(Number(int(c)))).join(''));
    d('READ', ([s]) => read(str(s))[0] ?? null);
    d('VL-SYMBOL-NAME', ([s]) => s.name);
    // geometri
    d('DISTANCE', ([a, b]) => { const p = pt(a), q = pt(b); return Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); });
    d('ANGLE', ([a, b]) => { const p = pt(a), q = pt(b); let r = Math.atan2(q[1] - p[1], q[0] - p[0]); if (r < 0) r += 2 * Math.PI; return r; });
    d('POLAR', ([a, ang, dd]) => { const p = pt(a); const t = num(ang), r = num(dd); const out = [p[0] + r * Math.cos(t), p[1] + r * Math.sin(t)]; return asList(a).length > 2 ? [...out, p[2]] : out; });
    d('INTERS', ([a, b, c, dd, onseg]) => {
      const p1 = pt(a), p2 = pt(b), p3 = pt(c), p4 = pt(dd);
      const d1x = p2[0] - p1[0], d1y = p2[1] - p1[1], d2x = p4[0] - p3[0], d2y = p4[1] - p3[1];
      const den = d1x * d2y - d1y * d2x; if (Math.abs(den) < 1e-14) return null;
      const u = ((p3[0] - p1[0]) * d2y - (p3[1] - p1[1]) * d2x) / den, v = ((p3[0] - p1[0]) * d1y - (p3[1] - p1[1]) * d1x) / den;
      if ((onseg === undefined || truthy(onseg)) && (u < -1e-12 || u > 1 + 1e-12 || v < -1e-12 || v > 1 + 1e-12)) return null;
      return [p1[0] + d1x * u, p1[1] + d1y * u, 0];
    });
    d('TRANS', ([p]) => p); d('OSNAP', ([p]) => p);
    d('DEG2RAD', ([a]) => num(a) * D2R);
    // çıktı
    const toFile = (f, s) => { if (!(f instanceof LFile) || !f.open || f.mode === 'r') throw new LispError(t('yazma için açık dosya bekleniyordu')); f.buf += s; };
    const princ = (q) => (a) => { if (!a.length) return ''; const x = a[0]; const s = q ? show(x) : show(x, true); if (a[1] instanceof LFile) toFile(a[1], s); else this.out(s); return x ?? null; };
    d('PRINC', princ(false)); d('PRIN1', princ(true)); d('PRINT', ([x, f]) => { const s = '\n' + show(x) + ' '; if (f instanceof LFile) toFile(f, s); else this.out(s); return x; });
    // ---- dosya G/Ç: korumalı sanal klasör (host.vfs) ----
    const vfs = () => { if (!this.host.vfs) throw new LispError(t('dosya sistemi kullanılamıyor')); return this.host.vfs; };
    const base = (n) => String(n).split(/[\\/]/).pop();
    d('OPEN', ([name, mode]) => {
      const n = base(str(name)), md = str(mode).toLowerCase()[0];
      if (!'rwa'.includes(md)) throw new LispError(t('open: kip "r", "w" veya "a" olmalı'));
      const cur = vfs().get(n);
      if (md === 'r' && cur == null) return null;
      return new LFile(n, md, cur ?? '');
    });
    d('CLOSE', ([f]) => { if (!(f instanceof LFile)) throw new LispError(t('close: dosya bekleniyordu')); if (f.open && f.mode !== 'r') vfs().set(f.name, f.buf); f.open = false; this.host.onVfsChange?.(); return null; });
    d('READ-LINE', ([f]) => { if (!(f instanceof LFile) || f.mode !== 'r') throw new LispError(t('read-line: okuma için açık dosya bekleniyordu')); if (f.pos >= f.lines.length || (f.pos === f.lines.length - 1 && f.lines[f.pos] === '')) return null; return f.lines[f.pos++]; });
    d('READ-CHAR', ([f]) => { if (!(f instanceof LFile) || f.mode !== 'r') return null; const all = f.lines.join('\n'); f.cpos = f.cpos || 0; return f.cpos < all.length ? BigInt(all.charCodeAt(f.cpos++)) : null; });
    d('WRITE-LINE', ([x, f]) => { const s = str(x); if (f instanceof LFile) toFile(f, s + '\n'); else this.out('\n' + s); return s; });
    d('WRITE-CHAR', ([c, f]) => { const s = String.fromCharCode(Number(int(c))); if (f instanceof LFile) toFile(f, s); else this.out(s); return c; });
    d('FINDFILE', ([n]) => (vfs().has(base(str(n))) ? base(n) : null));
    d('VL-FILE-DELETE', ([n]) => { const k = base(str(n)); const had = vfs().delete(k); this.host.onVfsChange?.(); return bool(had); });
    d('VL-FILE-RENAME', ([a, b]) => { const A = base(str(a)), B = base(str(b)); if (!vfs().has(A) || vfs().has(B)) return null; vfs().set(B, vfs().get(A)); vfs().delete(A); this.host.onVfsChange?.(); return T; });
    d('VL-FILE-SIZE', ([n]) => { const v = vfs().get(base(str(n))); return v == null ? null : BigInt(new TextEncoder().encode(v).length); });
    d('VL-DIRECTORY-FILES', ([, pat]) => L([...vfs().keys()].filter((k) => !pat || wcmatch(k, str(pat), true)).sort()));
    d('VL-FILENAME-BASE', ([n]) => base(str(n)).replace(/\.[^.]*$/, ''));
    d('VL-FILENAME-EXTENSION', ([n]) => { const m = base(str(n)).match(/\.[^.]*$/); return m ? m[0] : null; });
    d('GETFILED', async ([title, def, ext, flags]) => {
      const save = (Number(flags ?? 0n) & 1) === 1;
      if (save) { const n = await this.host.getString(t('{title} — dosya adı <{def}>: ', { title: str(title), def: def || 'cikti.' + (ext || 'txt') }), true); return base(n || def || 'cikti.' + (ext || 'txt')); }
      const n = await this.host.pickFile?.(ext ? '.' + String(ext).split(';')[0] : '');
      return n ?? null;
    }); d('TERPRI', () => { this.out('\n'); return null; });
    d('PROMPT', ([s]) => { this.out(str(s)); return null; });
    d('ALERT', async ([s]) => { await this.host.alert?.(str(s)); return null; });
    d('EXIT', () => { throw new Exit('çıkış'); }); d('QUIT', () => { throw new Exit('çıkış'); });
    d('GC', () => null); d('MEM', () => null); d('TEXTSCR', () => null); d('GRAPHSCR', () => null); d('REDRAW', () => { this.host.app?.renderer.request(); return null; });
    d('VER', () => 'VoltCAD LISP 1.0');
    d('LOAD', async ([name], ip) => { const code = await this.host.loadSource?.(str(name)); if (code == null) throw new LispError(t('yüklenemedi: {name}', { name })); return ip.evalString(code); });
    // etkileşim
    d('INITGET', ([bits, kw]) => { if (typeof bits === 'string') { kw = bits; bits = 0n; } this.initget = { bits: bits == null ? 0n : int(bits), kw: kw ? kw.split(/\s+/).filter(Boolean) : [] }; return null; });
    const ig = () => { const g = this.initget; this.initget = null; return g; };
    const kwMatch = (g, s) => g?.kw.find((k) => k.toUpperCase() === s.toUpperCase() || k.replace(/[^A-ZÇĞİÖŞÜ]/g, '') === s.toUpperCase());
    d('GETPOINT', async (a) => { const g = ig(); const [p, msg] = typeof a[0] === 'string' ? [null, a[0]] : [a[0], a[1]]; for (;;) { const r = await this.host.getPoint(msg ?? t('Nokta belirtin: '), p ? pt(p) : null, g); if (r === '') return null; if (typeof r === 'string') { const k = kwMatch(g, r); if (k) return k; continue; } if (r == null && (g && g.bits & 1n)) continue; return r; } });
    d('GETCORNER', async ([p, msg]) => this.host.getPoint(msg ?? t('Karşı köşe: '), pt(p), ig()));
    const getNum = (isInt) => async (a) => {
      const g = ig();
      for (;;) {
        const r = await this.host.getString(a[0] ?? (isInt ? t('Tam sayı girin: ') : t('Sayı girin: ')));
        if (r == null || r === '') { if (g && g.bits & 1n) continue; return null; }
        const k = kwMatch(g, r); if (k) return k;
        const v = Number(r.replace(',', '.'));
        if (isNaN(v) || (isInt && !Number.isInteger(v))) { this.out('\n' + (isInt ? t('Tam sayı gerekli.') : t('Sayı gerekli.'))); continue; }
        if ((g && g.bits & 2n) && v === 0) { this.out('\n' + t('Sıfır olamaz.')); continue; }
        if ((g && g.bits & 4n) && v < 0) { this.out('\nNegatif olamaz.'); continue; }
        return isInt ? BigInt(v) : v;
      }
    };
    d('GETREAL', getNum(false)); d('GETINT', getNum(true));
    d('GETDIST', async (a) => { const [p, msg] = typeof a[0] === 'string' ? [null, a[0]] : [a[0], a[1]]; const r = await this.host.getPoint(msg ?? t('Mesafe: '), p ? pt(p) : null, ig(), true); if (r == null) return null; if (typeof r === 'string') { const v = Number((convertInput(r, uo(true), { kind: 'distance' }) ?? 'x').replace(',', '.')); return isNaN(v) ? null : v; } if (!p) { const q = await this.host.getPoint(t('İkinci nokta: '), r); return q ? Math.hypot(q[0] - r[0], q[1] - r[1]) : null; } const b = pt(p); return Math.hypot(r[0] - b[0], r[1] - b[1]); });
    // GETANGLE: 0 yönü ANGBASE'tir; GETORIENT: 0 hep doğudur. İkisinde de yazılan değer ANGBASE / ANGDIR'e göre okunur, sonuç saat yönünün tersinedir (AutoCAD)
    const getAng = async (a, orient) => {
      const [p, msg] = typeof a[0] === 'string' ? [null, a[0]] : [a[0], a[1]], T = 2 * Math.PI, wrap = (x) => ((x % T) + T) % T;
      const r = await this.host.getPoint(msg ?? t('Açı: '), p ? pt(p) : null, ig(), true), u = uo(false);
      if (r == null) return null;
      if (typeof r === 'string') { const v = Number((convertInput(r, u, { kind: 'angle', angle: 'dir' }) ?? 'x').replace(',', '.')) * D2R; return isNaN(v) ? null : u.angdir || u.angbase || u.aunits === 4 ? wrap(orient ? v : v - u.angbase) : v; }
      const b = p ? pt(p) : r, q = p ? r : await this.host.getPoint(t('İkinci nokta: '), r);
      return q ? wrap(Math.atan2(q[1] - b[1], q[0] - b[0]) - (orient ? 0 : u.angbase)) : null;
    };
    d('GETANGLE', (a) => getAng(a, false));
    d('GETORIENT', (a) => getAng(a, true));
    d('GETSTRING', async (a) => { const [sp, msg] = typeof a[0] === 'string' ? [false, a[0]] : [truthy(a[0]), a[1]]; const r = await this.host.getString(msg ?? t('Metin: '), sp); return r ?? ''; });
    d('GETKWORD', async ([msg]) => { const g = ig(); for (;;) { const r = await this.host.getString(msg ?? t('Seçenek: ')); if (r == null || r === '') { if (g && g.bits & 1n) continue; return null; } const k = kwMatch(g, r); if (k) return k; this.out('\n' + t('Geçersiz seçenek.')); } });
    // çizim ve nesne erişimi
    installEntityFns(this);
  }
}

// ---------------- Nesne fonksiyonları (entget/entmod/entmake/ssget ...) ----------------
const DXF_TYPE = { POLYLINE2D: 'POLYLINE', POLYLINE3D: 'POLYLINE', MLEADER: 'MULTILEADER' };
const c = (code, v) => new Cons(BigInt(code), v);
const p3 = (code, p) => [BigInt(code), p?.x ?? 0, p?.y ?? 0, p?.z ?? 0];

export function entToList(id, e) {
  const out = [c(-1, new Ename(id)), c(0, DXF_TYPE[e.type] || e.type)];
  if (e.handle) out.push(c(5, e.handle));
  out.push(c(100, 'AcDbEntity'), c(8, e.layer || '0'));
  if (e.lineType && !/^bylayer$/i.test(e.lineType)) out.push(c(6, e.lineType));
  if (e.colorIndex != null && e.colorIndex !== 256 && e.colorIndex <= 256) out.push(c(62, BigInt(e.colorIndex)));
  if (e.lineTypeScale && e.lineTypeScale !== 1) out.push(c(48, e.lineTypeScale));
  switch (e.type) {
    case 'LINE': out.push(p3(10, e.startPoint), p3(11, e.endPoint)); break;
    case 'CIRCLE': out.push(p3(10, e.center), c(40, e.radius)); break;
    case 'ARC': out.push(p3(10, e.center), c(40, e.radius), c(50, e.startAngle), c(51, e.endAngle)); break;
    case 'POINT': out.push(p3(10, e.position)); break;
    case 'TEXT': out.push(p3(10, e.startPoint), c(40, e.textHeight), c(1, e.text ?? ''), c(50, e.rotation || 0), c(41, e.xScale || 1), c(7, e.styleName || 'Standard'), c(72, BigInt(e.halign || 0)), p3(11, e.endPoint), c(73, BigInt(e.valign || 0))); break;
    case 'MTEXT': out.push(p3(10, e.insertionPoint), c(40, e.textHeight), c(41, e.rectWidth || 0), c(71, BigInt(e.attachmentPoint || 1)), c(1, e.text ?? ''), c(50, e.rotation || 0)); break;
    case 'INSERT': out.push(c(2, e.name), p3(10, e.insertionPoint), c(41, e.xScale ?? 1), c(42, e.yScale ?? 1), c(43, e.zScale ?? 1), c(50, e.rotation || 0)); if (e.attribs?.length) out.push(c(66, 1n)); break;
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const v = e.vertices || [];
      out.push(c(100, 'AcDbPolyline'), c(90, BigInt(v.length)), c(70, BigInt(e.flag || 0)), c(43, e.constantWidth || 0));
      for (const q of v) out.push([10n, q.x, q.y], c(42, q.bulge || 0));
      break;
    }
    case 'ELLIPSE': out.push(p3(10, e.center), p3(11, e.majorAxisEndPoint), c(40, e.axisRatio), c(41, e.startAngle), c(42, e.endAngle)); break;
    case 'DIMENSION': out.push(c(1, e.text || ''), p3(10, e.definitionPoint), p3(13, e.subDefinitionPoint1), p3(14, e.subDefinitionPoint2), c(42, e.measurement ?? 0)); break;
    case 'HATCH': out.push(c(2, e.patternName || ''), c(70, BigInt(e.solidFill || 0))); break;
    default: break;
  }
  return out;
}

/** Grup kodu listesinden varlık güncelle/oluştur */
export function listToEnt(list, base = null) {
  const items = asList(list);
  const get = (code) => { const it = items.find((x) => Number(car(x)) === code); return it == null ? undefined : it instanceof Cons ? it.cdr : cdr(it); };
  const P = (code) => { const v = get(code); if (v === undefined) return undefined; const a = asList(v); return { x: num(a[0]), y: num(a[1]), z: a[2] != null ? num(a[2]) : 0 }; };
  const N = (code) => { const v = get(code); return v === undefined ? undefined : num(v); };
  const S = (code) => get(code);
  const type = String(S(0) ?? base?.type ?? '').toUpperCase();
  const e = base ? structuredClone(base) : { type, colorIndex: 256, layer: '0' };
  const setIf = (k, v) => { if (v !== undefined) e[k] = v; };
  setIf('layer', S(8)); if (N(62) !== undefined) { e.colorIndex = N(62); delete e.color; }
  setIf('lineType', S(6)); setIf('lineTypeScale', N(48));
  switch (type) {
    case 'LINE': setIf('startPoint', P(10)); setIf('endPoint', P(11)); break;
    case 'CIRCLE': setIf('center', P(10)); setIf('radius', N(40)); break;
    case 'ARC': setIf('center', P(10)); setIf('radius', N(40)); setIf('startAngle', N(50)); setIf('endAngle', N(51)); break;
    case 'POINT': setIf('position', P(10)); break;
    case 'TEXT': setIf('startPoint', P(10)); setIf('textHeight', N(40)); if (S(1) !== undefined) e.text = String(S(1)); setIf('rotation', N(50)); setIf('xScale', N(41)); setIf('halign', N(72)); setIf('valign', N(73)); setIf('endPoint', P(11)); if (!e.endPoint) e.endPoint = { x: 0, y: 0 }; break;
    case 'MTEXT': setIf('insertionPoint', P(10)); setIf('textHeight', N(40)); setIf('rectWidth', N(41)); setIf('attachmentPoint', N(71)); if (S(1) !== undefined) e.text = String(S(1)); setIf('rotation', N(50)); break;
    case 'INSERT': if (S(2) !== undefined) e.name = String(S(2)); setIf('insertionPoint', P(10)); setIf('xScale', N(41)); setIf('yScale', N(42)); setIf('zScale', N(43)); setIf('rotation', N(50)); break;
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      setIf('flag', N(70)); setIf('constantWidth', N(43));
      const verts = [];
      for (const it of items) {
        const code = Number(car(it));
        if (code === 10) { const a = asList(cdr(it)); verts.push({ x: num(a[0]), y: num(a[1]), bulge: 0 }); }
        else if (code === 42 && verts.length) verts[verts.length - 1].bulge = num(it instanceof Cons ? it.cdr : cdr(it));
      }
      if (verts.length) e.vertices = verts;
      if (!base) e.type = 'LWPOLYLINE';
      break;
    }
    case 'ELLIPSE': setIf('center', P(10)); setIf('majorAxisEndPoint', P(11)); setIf('axisRatio', N(40)); setIf('startAngle', N(41)); setIf('endAngle', N(42)); break;
    default: if (!base) throw new LispError(t('entmake: desteklenmeyen tür {type}', { type }));
  }
  if (!base) { e.type = type === 'POLYLINE2D' ? 'LWPOLYLINE' : e.type; if (type === 'TEXT' && e.xScale == null) e.xScale = 1; if (type === 'INSERT') { e.xScale ??= 1; e.yScale ??= 1; e.zScale ??= 1; e.rotation ??= 0; } if (type === 'ARC' || type === 'CIRCLE') e.extrusionDirection = { x: 0, y: 0, z: 1 }; }
  return e;
}

function filterMatch(e, filter) {
  for (const f of filter) {
    const code = Number(car(f)); const v = f instanceof Cons ? f.cdr : cdr(f);
    if (code === -4) continue;
    if (code === 0 && !wcmatch((DXF_TYPE[e.type] || e.type), String(v).toUpperCase(), true) && !(String(v).toUpperCase() === 'LWPOLYLINE' && e.type === 'POLYLINE2D')) return false;
    if (code === 8 && !wcmatch(e.layer || '0', String(v), true)) return false;
    if (code === 2 && !(e.type === 'INSERT' && wcmatch(e.name || '', String(v), true))) return false;
    if (code === 62 && (e.colorIndex ?? 256) !== Number(v)) return false;
    if (code === 1 && !(typeof e.text === 'string' && wcmatch(e.type === 'MTEXT' ? cleanMText(e.text) : e.text, String(v), true))) return false;
  }
  return true;
}

function installEntityFns(ip) {
  const host = ip.host;
  const d = (n, f) => ip.def(n, f);
  const doc = () => host.doc;
  const ent = (en) => { if (!(en instanceof Ename)) throw new LispError(t('hatalı nesne adı: {x}', { x: show(en) })); const it = doc().items.get(en.id); return it || null; };
  d('ENTGET', ([en]) => { const it = ent(en); return it ? entToList(it.id, it.e) : null; });
  d('ENTLAST', () => { const o = doc().order; return o.length ? new Ename(o[o.length - 1]) : null; });
  d('ENTNEXT', ([en]) => { const o = doc().order; if (en == null) return o.length ? new Ename(o[0]) : null; const i = o.indexOf(ent(en)?.id ?? -1); return i >= 0 && i + 1 < o.length ? new Ename(o[i + 1]) : null; });
  d('ENTDEL', ([en]) => { const it = ent(en); if (it) doc().deleteIds('LISP entdel', [it.id]); return en; });
  d('ENTMOD', ([l]) => {
    const en = asList(l).find((x) => Number(car(x)) === -1);
    const it = en && ent(en instanceof Cons ? en.cdr : cdr(en));
    if (!it) throw new LispError(t('entmod: geçersiz nesne'));
    const ne = listToEnt(l, it.e);
    doc().modifyIds('LISP entmod', [it.id], (e) => Object.assign(e, ne));
    return l;
  });
  d('ENTUPD', ([en]) => en);
  d('ENTMAKE', ([l]) => {
    const e = listToEnt(l, null);
    if (!e.layer) e.layer = host.editor.currentLayer;
    if (e.type === 'INSERT' && !doc().blocks.has(e.name)) throw new LispError(t('entmake: blok tanımlı değil: {name}', { name: e.name }));
    doc().addEntities('LISP entmake', [e]);
    return l;
  });
  d('HANDENT', ([h]) => { for (const it of doc().items.values()) if (it.e.handle === h) return new Ename(it.id); return null; });
  d('ENTSEL', async ([msg]) => {
    const p = await host.getPoint(msg ?? t('Nesne seçin: '), null, null);
    if (!Array.isArray(p)) return null;
    const id = host.editor.hitTest(p[0], p[1], host.editor.tol(8));
    return id == null ? null : [new Ename(id), p];
  });
  d('NENTSEL', (a) => ip.globals.get(sym('ENTSEL'))(a));
  // seçim kümeleri
  d('SSGET', async (a) => {
    const ed = host.editor;
    let mode = typeof a[0] === 'string' ? a[0].toUpperCase().replace(/^_/, '') : null;
    let rest = mode != null ? a.slice(1) : a;
    let filter = null;
    if (rest.length && Array.isArray(rest[rest.length - 1]) && rest[rest.length - 1].every((x) => x instanceof Cons || (Array.isArray(x) && typeof x[0] === 'bigint'))) filter = rest.pop();
    let ids;
    if (mode === 'X' || mode === 'A') ids = [...doc().order];
    else if (mode === 'I') ids = [...ed.sel];
    else if (mode === 'L') { const l = lastId(doc(), { locked: true }); ids = l == null ? [] : [l]; }
    else if ((mode === 'F' || mode === 'WP' || mode === 'CP') && Array.isArray(rest[0])) ids = polySelect(doc(), asList(rest[0]).map(pt), { F: 'fence', WP: 'window', CP: 'crossing' }[mode]);
    else if (mode === 'P') ids = [...(host.prevSelection || [])];
    else if (mode === 'W' || mode === 'C') { const p = pt(rest[0]), q = pt(rest[1]); ids = ed.boxSelect([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])], mode === 'C'); }
    else if (mode == null && rest.length && Array.isArray(rest[0]) && isNum(rest[0][0])) { const p = pt(rest[0]); const id = ed.hitTest(p[0], p[1], ed.tol(8)); ids = id == null ? [] : [id]; }
    else if (mode == null || mode === ':S' || mode === ':E') ids = await host.getSelection(t('Nesneleri seçin (Enter: bitir): '));
    else throw new LispError(t('ssget: desteklenmeyen kip "{mode}"', { mode }));
    if (!ids) return null;
    if (filter) ids = ids.filter((id) => { const it = doc().items.get(id); return it && filterMatch(it.e, asList(filter)); });
    host.prevSelection = ids;
    return ids.length ? new PickSet(ids) : null;
  });
  d('SSLENGTH', ([s]) => (s instanceof PickSet ? BigInt(s.ids.length) : null));
  d('SSNAME', ([s, i]) => { if (!(s instanceof PickSet)) return null; const id = s.ids[Number(int(i))]; return id == null ? null : new Ename(id); });
  d('SSADD', ([en, s]) => { const ids = s instanceof PickSet ? [...s.ids] : []; if (en instanceof Ename && !ids.includes(en.id)) ids.push(en.id); return new PickSet(ids); });
  d('SSDEL', ([en, s]) => { if (!(s instanceof PickSet)) return null; s.ids = s.ids.filter((x) => x !== en.id); return s; });
  d('SSMEMB', ([en, s]) => (s instanceof PickSet && s.ids.includes(en?.id) ? en : null));
  d('SSSETFIRST', ([, s]) => { const ed = host.editor; ed.sel.clear(); if (s instanceof PickSet) for (const id of s.ids) ed.sel.add(id); ed.selectionChanged(); return null; });
  // tablolar ve sistem değişkenleri
  d('TBLSEARCH', ([tbl, name]) => {
    const t = str(tbl).toUpperCase(), n = str(name);
    if (t === 'LAYER') { const L0 = [...doc().layers.values()].find((x) => x.name.toUpperCase() === n.toUpperCase()); return L0 ? [c(0, 'LAYER'), c(2, L0.name), c(70, BigInt((L0.frozen ? 1 : 0) | (L0.locked ? 4 : 0))), c(62, BigInt(L0.off ? -7 : 7)), c(6, L0.lt || 'Continuous')] : null; }
    if (t === 'BLOCK') return doc().blocks.has(n) ? [c(0, 'BLOCK'), c(2, n), p3(10, doc().blocks.get(n).basePoint)] : null;
    if (t === 'LTYPE') return doc().ltypes.has(n.toUpperCase()) || /^continuous$/i.test(n) ? [c(0, 'LTYPE'), c(2, n)] : null;
    if (t === 'STYLE') return /^standard$/i.test(n) ? [c(0, 'STYLE'), c(2, 'Standard')] : null;
    return null;
  });
  const sysvars = ip.sysvars = new Map();
  // Sistem değişkenleri: tek kaynak src/sysvars.js (SYSVARS — yerleşik CLAYER, OSMODE … ve registerSysvar kayıtları).
  // Tabloda olmayan adlar eskisi gibi yorumlayıcıya özel geçici bir tabloda tutulur.
  const vctx = { get doc() { return doc(); }, get editor() { return host.editor; }, get app() { return host.app; }, get lastPoint() { return host.lastPoint; }, set lastPoint(v) { host.lastPoint = v; } };
  const jsv = (v) => (typeof v === 'bigint' ? Number(v) : Array.isArray(v) ? v.map(jsv) : v);
  d('GETVAR', ([n]) => { const k = str(n).toUpperCase(); const e = SYSVARS.entry(k); if (e) return sysvarToLisp(e, SYSVARS.get(k, vctx)); return sysvars.has(k) ? sysvars.get(k) : null; });
  d('SETVAR', ([n, v]) => {
    const k = str(n).toUpperCase();
    if (!SYSVARS.has(k)) { sysvars.set(k, v); return v; }
    try { SYSVARS.set(k, jsv(v), { ctx: vctx, source: 'lisp' }); } catch (err) { throw new LispError(err.message); }
    return v;
  });
  // komut çalıştırma
  d('COMMAND', async (a) => { await host.command(a); return null; });
  d('VL-CMDF', async (a) => { await host.command(a); return T; });
  d('COMMAND-S', async (a) => { await host.command(a); return null; });
}

export { T, PAUSE, truthy, asList, num as toNum, pt as toPoint };
