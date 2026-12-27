// VoltCAD AutoLISP yorumlayıcısı (alt küme). Not: Lisp#eval kendi ifade değerlendiricimizdir, JavaScript eval() kullanılmaz. Korumalı alanda çalışır: dosya sistemi / ağ / JS erişimi yoktur.
// Tam sayılar BigInt (AutoLISP INT, bölme kesirli kısmı atar), gerçek sayılar Number (REAL).
// Nesne/seçim/tablo fonksiyonları: src/lispent.js; ek yerleşikler: src/lispext.js; sayı biçimleri: src/lispfmt.js.
import { unitsOf, fromUserAngle, toUserAngle } from './units.js';
import { t } from './i18n.js';
import { installEntityFns } from './lispent.js';
import { installExtraFns } from './lispext.js';
import { rtos, angtos, distof, angtof, atof } from './lispfmt.js';

/** s[j] === ';' ile başlayan LISP yorumunun son dizini: satır sonuna ya da ;| … |; bloğunun sonuna kadar */
export function commentEnd(s, j) { const b = s[j + 1] === '|', k = s.indexOf(b ? '|;' : '\n', j + (b ? 2 : 1)); return k < 0 ? s.length : b ? k + 1 : k; }
export class Sym { constructor(name) { this.name = name; } toString() { return this.name; } }
const SYMS = new Map();
export const sym = (n) => { n = n.toUpperCase(); let s = SYMS.get(n); if (!s) { s = new Sym(n); SYMS.set(n, s); } return s; };
export class Cons { constructor(car, cdr) { this.car = car; this.cdr = cdr; } }
export class Ename { constructor(id) { this.id = id; } }
export class PickSet { constructor(ids) { this.ids = [...ids]; } }
export class LispError extends Error {}
export class Closure { constructor(name, params, locals, body, env) { Object.assign(this, { name, params, locals, body, env }); } }
/** (exit) / (quit): komutu sessizce bitirir */
export class Exit extends LispError { constructor(m = 'quit / exit abort') { super(m); this.lispCancel = true; this.lispExit = true; } }
/** vl-catch-all-apply'ın döndürdüğü hata nesnesi */
export class CatchError { constructor(msg, err) { this.lispError = msg; this.err = err; } }
/** Esc: kullanıcı iptali */
export const cancelError = () => Object.assign(new LispError('*İptal*'), { lispCancel: true });
const isCancel = (e) => !!(e?.lispCancel || e?.scrCancel || /^\*İptal\*$/.test(e?.message || ''));
/** *error* işleyicisine verilen metin: iptal ve çıkış iletileri AutoLISP'teki sabit İngilizce dizgilerdir (rutinler bunlarla karşılaştırır) */
const MAX_CALLS = 20000; // sonsuz özyineleme belleği doldurup uygulamayı kapatmadan kesilir
export const errorText = (e) => (e?.lispExit ? 'quit / exit abort' : isCancel(e) ? 'Function cancelled' : String(e?.message ?? e));
export class LFile { constructor(name, mode, text) { this.name = name; this.mode = mode; this.text = mode === 'r' ? text.replace(/\r\n?/g, '\n') : null; this.pos = 0; this.buf = mode === 'a' ? text : ''; this.open = true; } get lines() { return this.text == null ? null : this.text.split('\n'); } }

const T = sym('T'), QUOTE = sym('QUOTE'), PAUSE = '\\', ERROR_FN = sym('*ERROR*'), NUL = sym('');
const isNum = (x) => typeof x === 'bigint' || typeof x === 'number';
const num = (x) => { if (typeof x === 'bigint') return Number(x); if (typeof x === 'number') return x; throw new LispError(t('hatalı bağımsız değişken tipi: sayı bekleniyordu: {x}', { x: show(x) })); };
const int = (x) => { if (typeof x === 'bigint') return x; if (typeof x === 'number' && Number.isInteger(x)) return BigInt(x); throw new LispError(t('hatalı bağımsız değişken tipi: tam sayı bekleniyordu: {x}', { x: show(x) })); };
const L = (arr) => (arr && arr.length ? arr : null);
const asList = (x) => { if (x == null) return []; if (Array.isArray(x)) return x; throw new LispError(t('hatalı bağımsız değişken tipi: liste bekleniyordu: {x}', { x: show(x) })); };
const truthy = (x) => x != null && x !== false;
const bool = (b) => (b ? T : null);
const str = (x) => { if (typeof x !== 'string') throw new LispError(t('hatalı bağımsız değişken tipi: dize bekleniyordu: {x}', { x: show(x) })); return x; };
const pt = (x) => { const a = asList(x); if (a.length < 2) throw new LispError(t('hatalı nokta: {x}', { x: show(x) })); return [num(a[0]), num(a[1]), a.length > 2 ? num(a[2]) : 0]; };

/** Gerçek sayı → AutoLISP yazımı (%g, 6 anlamlı basamak): 1.0, 0.333333, 1.23457e+06, 1.0e-05 */
export function fmtReal(v) {
  if (!isFinite(v)) return v > 0 ? '1.#INF' : v < 0 ? '-1.#INF' : '-1.#IND';
  if (v === 0) return '0.0';
  const [m, e] = v.toExponential(5).split('e'), x = Number(e);
  if (x < -4 || x >= 6) { const d = m.replace(/0+$/, '').replace(/\.$/, '.0'); return `${d}e${x < 0 ? '-' : '+'}${String(Math.abs(x)).padStart(2, '0')}`; }
  const s = v.toFixed(Math.max(0, 5 - x));
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '.0') : s + '.0';
}
export function show(x, princ = false) {
  if (x == null) return 'nil';
  if (x === true) return 'T';
  if (x instanceof Sym) return x.name;
  if (typeof x === 'bigint') return x.toString();
  if (typeof x === 'number') return fmtReal(x);
  if (typeof x === 'string') return princ ? x : '"' + x.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t').replace(/\x1b/g, '\\e') + '"';
  if (Array.isArray(x)) return '(' + x.map((v) => show(v, princ)).join(' ') + ')';
  if (x instanceof Cons) { // (1 . 2), (1 2 . 3)
    let s = '(' + show(x.car, princ), r = x.cdr;
    while (r instanceof Cons) { s += ' ' + show(r.car, princ); r = r.cdr; }
    return s + (r == null ? ')' : ' . ' + show(r, princ) + ')');
  }
  if (x instanceof CatchError) return '#<%catch-all-apply-error%>';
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
  let m, end = 0; re.lastIndex = 0;
  while (re.lastIndex < src.length && (m = re.exec(src))) {
    end = re.lastIndex;
    if (m[2]?.startsWith(';|')) throw new LispError(t('kapanmamış açıklama: |; eksik'));
    if (m[1] || m[2]) continue;
    if (m[3]) toks.push({ s: m[3].slice(1, -1).replace(/\\(?:U\+([0-9A-Fa-f]{4})|([0-7]{3})|([\s\S]))/g, (_, u, o, c) => (u ? String.fromCharCode(parseInt(u, 16)) : o ? String.fromCharCode(parseInt(o, 8)) : { n: '\n', t: '\t', r: '\r', e: '\x1b' }[c] ?? c)) });
    else if (m[4]) toks.push(m[4]);
    else if (m[5]) toks.push(m[5]);
    if (!m[0].length) break;
  }
  if (/^\s*"/.test(src.slice(end, end + 1000).trimStart())) throw new LispError(t('kapanmamış dize: çift tırnak eksik')); // eskiden dosyanın kalanı sessizce atlanıyordu
  let i = 0, depth = 0;
  const atom = (t) => {
    if (typeof t === 'object') return t.s;
    if (/^[-+]?\d+$/.test(t)) { const n = BigInt(t); return n > 2147483647n || n < -2147483648n ? Number(t) : n; } // 32 bit dışı → REAL (AutoLISP)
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
        if (toks[i] === '.' && out.length) { i++; const cdr = form(); if (toks[i++] !== ')') throw new LispError(t('hatalı noktalı çift')); depth--; return cdr == null ? out : Array.isArray(cdr) ? [...out, ...cdr] : out.reduceRight((r, v) => new Cons(v, r), cdr); }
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
export function car(x) { if (x == null) return null; if (x instanceof Cons) return x.car; return asList(x)[0] ?? null; }
export function cdr(x) { if (x == null) return null; if (x instanceof Cons) return x.cdr; return L(asList(x).slice(1)); }
export function cons(a, b) { if (b == null) return [a]; if (Array.isArray(b)) return [a].concat(b); return new Cons(a, b); }
export function equal(a, b, fuzz = 0) {
  if (isNum(a) && isNum(b)) return Math.abs(num(a) - num(b)) <= fuzz;
  if (a instanceof Ename && b instanceof Ename) return a.id === b.id;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equal(v, b[i], fuzz));
  if (a instanceof Cons && b instanceof Cons) return equal(a.car, b.car, fuzz) && equal(a.cdr, b.cdr, fuzz);
  return a === b;
}
export function eq(a, b) { if (isNum(a) && isNum(b)) return typeof a === typeof b && a === b; if (a instanceof Ename && b instanceof Ename) return a.id === b.id; return a === b; }

/** Joker eşleştirme (WCMATCH): iki göstergeli tarama — çok yıldızlı desende de süre uzunlukla orantılı kalır */
export function wcmatch(s, pattern, ci = false) {
  const LET = 'A-Za-zÇĞİÖŞÜçğıöşü', one = (body) => { const re = new RegExp('^' + body + '$', ci ? 'is' : 's'); return (c) => re.test(c); };
  const conv = (p) => {
    const toks = []; let neg = false;
    if (p.startsWith('~')) { neg = true; p = p.slice(1); }
    for (let i = 0; i < p.length; i++) {
      const c = p[i], lit = (x) => toks.push(ci ? one(x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : (y) => y === x);
      if (c === '`') { if (i + 1 < p.length) lit(p[++i]); } else if (c === '*') { if (toks.at(-1) !== '*') toks.push('*'); } else if (c === '?') toks.push(() => true);
      else if (c === '#') toks.push(one('[0-9]')); else if (c === '@') toks.push(one(`[${LET}]`)); else if (c === '.') toks.push(one(`[^${LET}0-9]`));
      else if (c === '[') {
        const j = p.indexOf(']', i + 1); if (j < 0) { lit(c); continue; }
        let cls = p.slice(i + 1, j), r = ''; const not = cls.startsWith('~'); if (not) cls = cls.slice(1);
        const q = (x) => (/[\\\]^[-]/.test(x) ? '\\' + x : x);
        for (let k = 0; k < cls.length; k++) if (cls[k + 1] === '-' && k + 2 < cls.length) { const [x, y] = [cls[k], cls[k + 2]].sort(); r += q(x) + '-' + q(y); k += 2; } else r += q(cls[k]);
        toks.push(one(`[${not ? '^' : ''}${r}]`)); i = j;
      } else lit(c);
    }
    return { toks, neg };
  };
  const match = (tk) => {
    let i = 0, j = 0, star = -1, back = 0;
    while (i < s.length) {
      if (tk[j] === '*') { star = j++; back = i; } else if (j < tk.length && tk[j](s[i])) { i++; j++; } else if (star >= 0) { j = star + 1; i = ++back; } else return false;
    }
    while (tk[j] === '*') j++;
    return j === tk.length;
  };
  return pattern.split(/(?<!`),/).some((p) => { const { toks, neg } = conv(p); return match(toks) !== neg; });
}

const D2R = Math.PI / 180;

// ---------------- Yorumlayıcı ----------------
export class Lisp {
  /** host: { doc, editor, app, print(s), getPoint(prompt, base), getString(prompt, spaces), getSelection(prompt), command(args) } */
  constructor(host) {
    this.host = host;
    this.globals = new Map();
    this.initget = null;
    this.specials = new Map(); // Sym → (biçim, ip) => değer
    this.stacks = new Map();   // Sym → [{fr, v}]: etkin fonksiyonların parametre/yerel bağları (AutoLISP dinamik kapsam)
    this.steps = 0;
    this.maxSteps = host?.breathe ? Infinity : 5e7; // etkileşimli ortamda uzun rutin Esc ile kesilir
    this.depth = 0;            // iç içe evalString / runCommand
    this.calls = 0;            // iç içe kullanıcı işlevi çağrısı
    this.catching = 0;         // etkin vl-catch-all-apply sayısı
    this.aborted = false;
    this.files = new Set();    // açık yazma dosyaları
    this.installBuiltins();
  }

  out(s) { this.host?.print?.(s); }

  async evalString(src) {
    return this.session(async () => { let res = null; for (const f of read(src)) res = await this.eval(f, null); return res; });
  }

  get running() { return this.depth > 0; }
  /** Esc: çalışan ifade ilk değerlendirmede "Function cancelled" ile kesilir (istem bekleniyorsa istem kendisi reddeder) */
  abort() { if (!this.depth) return; this.aborted = true; this.strike(); }
  /** Art arda üçüncü vazgeçiş (Esc, uyarı / DCL penceresinde Vazgeç): vl-catch-all-apply artık yakalamaz, döngü kesin durur. Dönüş: kesildi mi */
  strike() { const now = Date.now(); this.escs = [...(this.escs || []).filter((x) => now - x < 5000), now]; if (this.escs.length >= 3) this.hard = this.aborted = true; return !!this.hard; }

  /** En dış çağrı: *error* işleyicisi, yarım kalan (command …) ve açık dosyalar burada toparlanır */
  async session(fn) {
    const top = this.depth++ === 0; if (top) { this.escs = null; this.hard = false; }
    try {
      const r = await fn();
      if (top) await this.host?.endCommand?.(); // bekleyen komut kullanıcıya bırakılır
      return r;
    } catch (err) {
      const e = this.normError(err);
      if (top) { await this.handleError(e); this.dropPending?.(); try { await this.host?.cancelCommand?.(); } catch { /* yok say */ } }
      throw e;
    } finally {
      this.depth--;
      if (top) { this.aborted = this.hard = false; this.catching = 0; let put = false; for (const f of this.files) { try { if (f.open && f.saved !== f.buf) { this.host?.vfs?.set(f.name, f.buf); f.saved = f.buf; put = true; } } catch { /* yok say */ } } if (put) this.host?.onVfsChange?.(); } // kapatılmamış dosyanın içeriği kaybolmaz; yeni yazı yoksa dosyanın sonraki hâli ezilmez
    }
  }

  /** JS çalışma zamanı hatası LISP hatasına çevrilir: İngilizce motor iletisi kullanıcıya ulaşmaz (ayrıntı konsolda) */
  normError(e) {
    if (e instanceof RangeError) return new LispError(/call stack/i.test(e.message) ? t('özyineleme çok derin (yığın taşması)') : t('sayı ya da boyut aralık dışında'));
    if (e instanceof TypeError || e instanceof SyntaxError) { console.warn('LISP', e); return new LispError(t('hatalı bağımsız değişken tipi')); }
    return e;
  }

  /**
   * *error* işleyicisi: AutoLISP'te hatanın oluştuğu yerde, yerel değişkenler henüz çözülmeden çağrılır (rutinler eski
   * OSMODE gibi değerleri yerelden okur). Kullanıcı işleyicisi çalıştıysa e.lispUser olur; çağıran ayrıca ileti yazmaz.
   */
  async handleError(e) {
    if (e.lispHandled || this.catching || this.inHandler) return;
    e.lispHandled = true;
    const h = this.lookup(ERROR_FN);
    if (h == null) return;
    this.aborted = false; this.inHandler = true;
    try { await this.host?.cancelCommand?.(); } catch { /* yok say */ } // yarım (command …) kesilir: işleyicinin UNDO / SETVAR çağrıları ona yanıt sayılıp işleyiciyi düşürmesin
    try { await this.apply(h, [errorText(e)]); e.lispUser = true; }
    catch (e2) { if (e2 instanceof Exit) e.lispUser = true; }
    finally { this.inHandler = false; }
  }

  /** UCS noktası ↔ dünya noktası (düzenleyicisiz ortamda ve dünya UCS'sinde aynı) */
  toW(p) { const ed = this.host?.editor; return ed?.ucs && ed.toW ? [...ed.toW(p), ...p.slice(2)] : p; }
  toU(p) { const ed = this.host?.editor; return ed?.ucs && ed.toU ? [...ed.toU(p), ...p.slice(2)] : p; }

  /** c:KOMUT tanımlı mı */
  commandFn(name) { const v = this.globals.get(sym('C:' + name)); return v instanceof Closure || typeof v === 'function' ? v : null; }
  async runCommand(name) { const f = this.commandFn(name); if (!f) return false; await this.session(() => this.apply(f, [])); return true; }

  // AutoLISP dinamik kapsamlıdır: sembolün en son bağlandığı etkin fonksiyon çerçevesi, yoksa genel değer
  lookup(s) {
    const st = this.stacks.get(s);
    if (st !== undefined && st.length) return st[st.length - 1].v;
    const g = this.globals.get(s);
    return g === undefined ? null : g;
  }
  assign(s, v) {
    const st = this.stacks.get(s);
    if (st !== undefined && st.length) st[st.length - 1].v = v; else this.globals.set(s, v);
    return v;
  }
  bind(s, v, fr) { const st = this.stacks.get(s); if (st) st.push({ fr, v }); else this.stacks.set(s, [{ fr, v }]); }
  /** Çerçevenin bağını kaldırır (eşzamansız araya giren çağrılarda sıra bozulsa da doğru bağ kalkar) */
  unbind(s, fr) { const st = this.stacks.get(s); for (let i = st.length - 1; i >= 0; i--) if (st[i].fr === fr) { st.splice(i, 1); return; } }

  /** Uzun döngüde ~50 ms'de bir olay döngüsüne nefes (Esc işlenebilsin). Yalnız host.breathe ortamında */
  async breath() {
    const now = Date.now();
    if (this.lastBreath && now - this.lastBreath < 50) return;
    await new Promise((r) => setTimeout(r, 0));
    this.lastBreath = Date.now();
  }

  async eval(x, env) {
    if (++this.steps > this.maxSteps) throw new LispError(t('işlem sınırı aşıldı (sonsuz döngü?)'));
    if ((this.steps & 255) === 0 && this.host?.breathe) await this.breath();
    if (this.aborted) { this.aborted = false; throw cancelError(); }
    if (x instanceof Sym) return x === T ? T : this.lookup(x);
    if (!Array.isArray(x)) return x ?? null;
    const head = x[0];
    if (head instanceof Sym) {
      switch (head.name) {
        case 'QUOTE': case 'FUNCTION': return x[1] ?? null;
        case 'SETQ': { let v = null; for (let i = 1; i < x.length; i += 2) { if (!(x[i] instanceof Sym)) throw new LispError(t('setq: sembol bekleniyordu')); v = await this.eval(x[i + 1], env); this.assign(x[i], v); } return v; }
        case 'IF': return truthy(await this.eval(x[1], env)) ? this.eval(x[2], env) : x.length > 3 ? this.eval(x[3], env) : null;
        case 'COND': { for (const cl of x.slice(1)) { const c = asList(cl); const t = await this.eval(c[0], env); if (truthy(t)) { let r = t; for (const f of c.slice(1)) r = await this.eval(f, env); return r; } } return null; }
        case 'PROGN': { let r = null; for (const f of x.slice(1)) r = await this.eval(f, env); return r; }
        case 'AND': { for (const f of x.slice(1)) if (!truthy(await this.eval(f, env))) return null; return T; }
        case 'OR': { for (const f of x.slice(1)) if (truthy(await this.eval(f, env))) return T; return null; }
        case 'WHILE': { let r = null; while (truthy(await this.eval(x[1], env))) for (const f of x.slice(2)) r = await this.eval(f, env); return r; }
        case 'REPEAT': { const n = Number(int(await this.eval(x[1], env))); const body = x.slice(2); let r = null; if (body.length) for (let k = 0; k < n; k++) for (const f of body) r = await this.eval(f, env); return r; }
        case 'FOREACH': {
          const v = x[1]; if (!(v instanceof Sym)) throw new LispError(t('foreach: sembol bekleniyordu'));
          const lst = asList(await this.eval(x[2], env)), fr = {}; let r = null;
          for (const it of lst) { this.bind(v, it, fr); try { for (let i = 3; i < x.length; i++) r = await this.eval(x[i], env); } finally { this.unbind(v, fr); } }
          return r;
        }
        case 'DEFUN': case 'DEFUN-Q': { const name = x[1]; if (!(name instanceof Sym)) throw new LispError(t('defun: sembol bekleniyordu')); this.assign(name, this.makeClosure(name.name, x[2], x.slice(3), null)); return name; }
        case 'LAMBDA': return this.makeClosure(null, x[1], x.slice(2), env);
        default: { const sp = this.specials.get(head); if (sp) return sp(x, this); break; } // eklenti özel biçimleri (vlax-for)
      }
    }
    const f = await this.eval(head, env);
    const args = [];
    for (let i = 1; i < x.length; i++) { const a = x[i]; args.push(a instanceof Sym ? (a === T ? T : this.lookup(a)) : Array.isArray(a) ? await this.eval(a, env) : a ?? null); }
    return this.apply(f, args, head);
  }

  makeClosure(name, params, body, env) {
    const ps = asList(params);
    const slash = ps.findIndex((p) => p instanceof Sym && p.name === '/');
    return new Closure(name, slash >= 0 ? ps.slice(0, slash) : ps, slash >= 0 ? ps.slice(slash + 1) : [], body, env);
  }

  async apply(f, args, head) {
    if (f instanceof Sym) { const g = this.lookup(f); if (g instanceof Sym || g == null) throw new LispError(t('tanımsız fonksiyon: {name}', { name: f.name })); return this.apply(g, args, f); }
    if (typeof f === 'function') { const r = f(args, this); return r === undefined ? null : r; }
    if (f instanceof Closure) {
      if (args.length !== f.params.length) throw new LispError(t('bağımsız değişken sayısı hatalı: {name}', { name: f.name || 'lambda' }));
      const fr = {}, { params, locals } = f;
      for (let i = 0; i < params.length; i++) this.bind(params[i], args[i], fr);
      for (const l of locals) this.bind(l, null, fr);
      let r = null; this.calls++;
      try { if (this.calls > MAX_CALLS) throw new LispError(t('özyineleme çok derin (yığın taşması)')); for (const b of f.body) r = await this.eval(b, null); }
      catch (err) { const e = this.normError(err); await this.handleError(e); throw e; }
      finally { this.calls--; for (const l of locals) this.unbind(l, fr); for (const p of params) this.unbind(p, fr); }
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
    const big = () => !!this.host?.bigInts; // korumalı ajan yorumlayıcısı: tam sayı kendi bit sınırına kadar tam kalır (cad-lisp.js)
    const wide = (v) => (typeof v === 'bigint' && !big() && (v > 2147483647n || v < -2147483648n) ? Number(v) : v); // 32 bit dışına taşan sonuç → REAL (okuyucudaki kural)
    const fin = (v, x) => { if (Number.isNaN(v) || !Number.isFinite(v)) throw new LispError(t('işlev bu değer için tanımsız: {x}', { x: show(x) })); return v; };
    const arith = (op, a, init) => {
      if (!a.length) return init;
      if (a.every((v) => typeof v === 'bigint')) {
        if (a.length === 1) return op === '-' ? -a[0] : a[0]; // (/ n) = n: tek değer 1'e bölünür
        return a.slice(1).reduce((s, v) => { if (op === '/' && v === 0n) err(t('sıfıra bölme')); return op === '+' ? s + v : op === '-' ? s - v : op === '*' ? s * v : s / v; }, a[0]);
      }
      const n = a.map(num);
      if (n.length === 1) return op === '-' ? -n[0] : n[0];
      return n.slice(1).reduce((s, v) => { if (op === '/' && v === 0) err(t('sıfıra bölme')); return op === '+' ? s + v : op === '-' ? s - v : op === '*' ? s * v : s / v; }, n[0]);
    };
    const err = (m) => { throw new LispError(m); };
    d('+', (a) => wide(arith('+', a, 0n))); d('-', (a) => wide(arith('-', a, 0n))); d('*', (a) => wide(arith('*', a, 1n))); d('/', (a) => wide(arith('/', a, 0n)));
    d('1+', ([a]) => (typeof a === 'bigint' ? wide(a + 1n) : num(a) + 1)); d('1-', ([a]) => (typeof a === 'bigint' ? wide(a - 1n) : num(a) - 1));
    d('REM', (a) => (!a.length ? 0n : a.slice(1).some((v) => num(v) === 0) ? err(t('sıfıra bölme')) : a.every((v) => typeof v === 'bigint') ? a.slice(1).reduce((s, v) => s % v, a[0]) : a.slice(1).reduce((s, v) => s % num(v), num(a[0]))));
    d('ABS', ([a]) => (typeof a === 'bigint' ? (a < 0n ? -a : a) : Math.abs(num(a))));
    d('MIN', (a) => (!a.length ? 0n : a.every((v) => typeof v === 'bigint') ? a.reduce((s, v) => (v < s ? v : s)) : Math.min(...a.map(num))));
    d('MAX', (a) => (!a.length ? 0n : a.every((v) => typeof v === 'bigint') ? a.reduce((s, v) => (v > s ? v : s)) : Math.max(...a.map(num))));
    d('SQRT', ([a]) => fin(Math.sqrt(num(a)), a)); d('SIN', ([a]) => Math.sin(num(a))); d('COS', ([a]) => Math.cos(num(a)));
    d('ATAN', ([a, b]) => (b === undefined ? Math.atan(num(a)) : Math.atan2(num(a), num(b))));
    d('EXP', ([a]) => Math.exp(num(a))); d('LOG', ([a]) => fin(Math.log(num(a)), a));
    d('EXPT', ([a, b]) => { if (big() && typeof a === 'bigint' && typeof b === 'bigint' && b >= 0n) return a ** b; const v = Math.pow(num(a), num(b)); return typeof a === 'bigint' && typeof b === 'bigint' && b >= 0n && Math.abs(v) <= 2147483648 ? wide(BigInt(v)) : fin(v, a); });
    d('FIX', ([a]) => { const v = Math.trunc(fin(num(a), a)); return Math.abs(v) > 2147483648 && !big() ? v : wide(BigInt(v)); }); d('FLOAT', ([a]) => num(a));
    d('GCD', ([a, b]) => { let x = int(a), y = int(b); while (y) [x, y] = [y, x % y]; return x < 0n ? -x : x; });
    d('LOGAND', (a) => a.reduce((s, v) => s & int(v), -1n)); d('LOGIOR', (a) => a.reduce((s, v) => s | int(v), 0n));
    d('~', ([a]) => ~int(a)); d('LSH', ([a, n]) => { const k = Number(int(n)); return Math.abs(k) > 31 ? 0n : BigInt.asIntN(32, k >= 0 ? int(a) << BigInt(k) : BigInt.asUintN(32, int(a)) >> BigInt(-k)); }); // 32 bit mantıksal kaydırma
    // karşılaştırma
    const cmp = (f) => (a) => { for (let i = 1; i < a.length; i++) { const x = a[i - 1], y = a[i]; const r = typeof x === 'string' && typeof y === 'string' ? f(x < y ? -1 : x > y ? 1 : 0) : f(num(x) - num(y)); if (!r) return null; } return T; };
    const same = (x, y) => (isNum(x) && isNum(y) ? num(x) === num(y) : eq(x, y));
    d('=', (a) => { for (let i = 1; i < a.length; i++) if (!same(a[i - 1], a[i])) return null; return T; });
    d('/=', (a) => { for (let i = 1; i < a.length; i++) if (same(a[i - 1], a[i])) return null; return T; });
    d('AND', (a) => bool(a.every(truthy))); d('OR', (a) => bool(a.some(truthy))); d('PROGN', (a) => a.at(-1) ?? null);
    d('SET', ([s, v]) => { if (!(s instanceof Sym)) throw new LispError(t('set: sembol bekleniyordu')); return this.assign(s, v ?? null); });
    d('<', cmp((v) => v < 0)); d('>', cmp((v) => v > 0)); d('<=', cmp((v) => v <= 0)); d('>=', cmp((v) => v >= 0));
    d('EQ', ([a, b]) => bool(eq(a, b))); d('EQUAL', ([a, b, f]) => bool(equal(a, b, f == null ? 0 : num(f))));
    d('NOT', ([a]) => bool(!truthy(a))); d('NULL', ([a]) => bool(!truthy(a)));
    d('ZEROP', ([a]) => bool(num(a) === 0)); d('MINUSP', ([a]) => bool(num(a) < 0));
    d('NUMBERP', ([a]) => bool(isNum(a))); d('LISTP', ([a]) => bool(a == null || Array.isArray(a) || a instanceof Cons)); d('ATOM', ([a]) => bool(!(Array.isArray(a) || a instanceof Cons)));
    d('BOUNDP', ([a]) => bool(a instanceof Sym && (a === T || this.lookup(a) != null)));
    d('TYPE', ([a]) => a == null ? null : sym(typeof a === 'bigint' ? 'INT' : typeof a === 'number' ? 'REAL' : typeof a === 'string' ? 'STR' : a instanceof Sym ? 'SYM' : Array.isArray(a) || a instanceof Cons ? 'LIST' : a instanceof Ename ? 'ENAME' : a instanceof PickSet ? 'PICKSET' : a instanceof Closure ? 'USUBR' : typeof a === 'function' ? 'SUBR' : a instanceof LFile ? 'FILE' : a instanceof CatchError ? 'VL-CATCH-ALL-APPLY-ERROR' : 'UNKNOWN'));
    // listeler
    d('LIST', (a) => L([...a])); d('CONS', ([a, b]) => cons(a, b)); d('CAR', ([a]) => car(a)); d('CDR', ([a]) => cdr(a));
    for (const nm of [2, 3, 4].flatMap((n) => Array.from({ length: 1 << n }, (_, k) => 'C' + [...Array(n).keys()].map((b) => (k >> b & 1 ? 'D' : 'A')).join('') + 'R'))) {
      const path = nm.slice(1, -1).split('').reverse();
      d(nm, ([a]) => path.reduce((v, c) => (c === 'A' ? car(v) : cdr(v)), a));
    }
    d('NTH', ([n, l]) => asList(l)[Number(int(n))] ?? null); d('LENGTH', ([l]) => BigInt(asList(l).length));
    d('APPEND', (a) => L(a.flatMap(asList))); d('REVERSE', ([l]) => L([...asList(l)].reverse())); d('LAST', ([l]) => asList(l).at(-1) ?? null);
    d('ASSOC', ([k, l]) => asList(l).find((it) => equal(car(it), k)) ?? null);
    d('MEMBER', ([x, l]) => { const a = asList(l); const i = a.findIndex((v) => equal(v, x)); return i < 0 ? null : a.slice(i); });
    d('SUBST', ([n, o, l]) => { return L(asList(l).map((x) => (equal(x, o) ? n : x))); });
    d('MAPCAR', async (a, ip) => { const f = a[0]; const ls = a.slice(1).map(asList); const n = Math.min(...ls.map((l) => l.length)); const out = []; for (let i = 0; i < n; i++) out.push(await ip.apply(f, ls.map((l) => l[i]))); return L(out); });
    d('APPLY', async ([f, l], ip) => ip.apply(f, asList(l)));
    d('EVAL', async ([x], ip) => ip.eval(x, null));
    d('VL-REMOVE', ([x, l]) => L(asList(l).filter((v) => !equal(v, x))));
    d('VL-REMOVE-IF', async ([f, l], ip) => { const o = []; for (const v of asList(l)) if (!truthy(await ip.apply(f, [v]))) o.push(v); return L(o); });
    d('VL-REMOVE-IF-NOT', async ([f, l], ip) => { const o = []; for (const v of asList(l)) if (truthy(await ip.apply(f, [v]))) o.push(v); return L(o); });
    d('VL-MEMBER-IF', async ([f, l], ip) => { const a = asList(l); for (let i = 0; i < a.length; i++) if (truthy(await ip.apply(f, [a[i]]))) return a.slice(i); return null; });
    const lists = (a) => { const ls = a.slice(1).map(asList); return [ls, Math.min(...ls.map((l) => l.length))]; };
    d('VL-SOME', async (a, ip) => { const [ls, n] = lists(a); for (let i = 0; i < n; i++) { const r = await ip.apply(a[0], ls.map((l) => l[i])); if (truthy(r)) return r; } return null; });
    d('VL-EVERY', async (a, ip) => { const [ls, n] = lists(a); for (let i = 0; i < n; i++) if (!truthy(await ip.apply(a[0], ls.map((l) => l[i])))) return null; return T; });
    d('VL-CATCH-ALL-APPLY', async ([f, l], ip) => {
      const top = ip.catching++;
      try { return await ip.apply(f, asList(l)); } catch (err) { const e = ip.normError(err); if (ip.hard) throw e; ip.aborted = false; return new CatchError(errorText(e), e); } finally { ip.catching = top; }
    });
    d('VL-POSITION', ([x, l]) => { const i = asList(l).findIndex((v) => equal(v, x)); return i < 0 ? null : BigInt(i); });
    // kararlı birleştirme sıralaması; dönüş: dizinler
    const sortIdx = async (l, f, ip) => {
      let a = asList(l), idx = a.map((_, i) => i);
      for (let w = 1; w < idx.length; w *= 2) {
        const out = [];
        for (let s = 0; s < idx.length; s += 2 * w) {
          let i = s, j = Math.min(s + w, idx.length); const m = j, e = Math.min(s + 2 * w, idx.length);
          while (i < m && j < e) out.push(truthy(await ip.apply(f, [a[idx[j]], a[idx[i]]])) ? idx[j++] : idx[i++]);
          while (i < m) out.push(idx[i++]); while (j < e) out.push(idx[j++]);
        }
        idx = out;
      }
      return idx;
    };
    d('VL-SORT', async ([l, f], ip) => { const a = asList(l); return L((await sortIdx(l, f, ip)).map((i) => a[i])); });
    d('VL-SORT-I', async ([l, f], ip) => L((await sortIdx(l, f, ip)).map(BigInt)));
    d('VL-LIST-LENGTH', ([l]) => (l instanceof Cons ? null : BigInt(asList(l).length)));
    d('VL-CATCH-ALL-ERROR-P', ([x]) => bool(x instanceof CatchError));
    d('VL-CATCH-ALL-ERROR-MESSAGE', ([x]) => x?.lispError ?? null);
    d('VL-LOAD-COM', () => null);
    d('VL-CONSP', ([x]) => bool(Array.isArray(x) || x instanceof Cons));
    // dizeler
    d('STRCAT', (a) => a.map(str).join('')); d('STRLEN', (a) => BigInt(a.map(str).join('').length));
    d('SUBSTR', ([s, st, n]) => { const i = Number(int(st)) - 1; if (i < 0) throw new LispError(t('hatalı bağımsız değişken değeri: pozitif tam sayı bekleniyordu: {n}', { n: i + 1 })); return str(s).substr(i, n == null ? undefined : Number(int(n))); });
    d('STRCASE', ([s, lower]) => (truthy(lower) ? str(s).replace(/İ/g, 'i').toLowerCase() : str(s).toUpperCase()));
    d('ITOA', ([n]) => int(n).toString()); d('ATOI', ([s]) => { const v = parseInt(str(s), 10) || 0; return Math.abs(v) > 2147483648 && !big() ? v : wide(BigInt(v)); }); d('ATOF', ([s]) => atof(str(s)));
    d('CHR', ([n]) => String.fromCharCode(Number(int(n)))); d('ASCII', ([s]) => BigInt(str(s).charCodeAt(0) || 0));
    // kip verilmezse çizimin LUNITS / LUPREC / AUNITS / AUPREC değerleri; açılar ANGBASE / ANGDIR'e göre (AutoCAD)
    const uv = (n, def) => { const v = this.unitVar?.(n); return v == null ? def : Number(v); };
    const arg = (x, n, def) => (x == null ? uv(n, def) : Number(int(x)));
    const units = () => unitsOf(this.host.doc), plain = (u) => !u.angbase && !u.angdir;
    this.angleIn = (s, mode) => { const r = angtof(s, mode), u = units(); return r == null || plain(u) || /^\s*[NSEW]/i.test(s) ? r : fromUserAngle(r / D2R, u) * D2R; };
    d('RTOS', ([n, mode, prec]) => rtos(num(n), arg(mode, 'LUNITS', 2), arg(prec, 'LUPREC', 4), uv('DIMZIN', 0)));
    d('ANGTOS', ([a, mode, prec]) => { const u = units(), m = arg(mode, 'AUNITS', 0); return angtos(plain(u) || m === 4 ? num(a) : toUserAngle(num(a) / D2R, u) * D2R, m, prec == null && this.host.doc?.header?.AUPREC == null ? 0 : arg(prec, 'AUPREC', 0)); });
    d('DISTOF', ([s]) => distof(str(s).replace(/^([-+]?\d*),(\d+)$/, '$1.$2'))); // Türkçe ondalık virgül (2,5)
    d('ANGTOF', ([s, mode]) => this.angleIn(str(s), arg(mode, 'AUNITS', 0)));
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
    d('DISTANCE', ([a, b]) => { const p = pt(a), q = pt(b); return a.length > 2 && b.length > 2 ? Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) : Math.hypot(q[0] - p[0], q[1] - p[1]); }); // biri 2B ise Z yok sayılır
    d('ANGLE', ([a, b]) => { const p = pt(a), q = pt(b); let r = Math.atan2(q[1] - p[1], q[0] - p[0]); if (r < 0) r += 2 * Math.PI; return r; });
    d('POLAR', ([a, ang, dd]) => { const p = pt(a); const t = num(ang), r = num(dd); const out = [p[0] + r * Math.cos(t), p[1] + r * Math.sin(t)]; return asList(a).length > 2 ? [...out, p[2]] : out; });
    d('INTERS', ([a, b, c, dd, onseg]) => {
      // dört nokta da 3B ise doğrular uzayda kesişmelidir; biri 2B ise XY izdüşümü alınır ve sonuç 2B'dir
      const d3 = [a, b, c, dd].every((q) => asList(q).length > 2), P = [a, b, c, dd].map((q) => { const v = pt(q); if (!d3) v[2] = 0; return v; });
      const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]], X = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
      const d1 = sub(P[1], P[0]), d2 = sub(P[3], P[2]), w = sub(P[2], P[0]), n = X(d1, d2), nn = dot(n, n), len = Math.hypot(...n); if (len < 1e-14) return null;
      if (Math.abs(dot(w, n)) / len > 1e-8 * (1 + Math.hypot(...w))) return null; // aykırı doğrular
      const u = dot(X(w, d2), n) / nn, v = dot(X(w, d1), n) / nn;
      if ((onseg === undefined || truthy(onseg)) && (u < -1e-12 || u > 1 + 1e-12 || v < -1e-12 || v > 1 + 1e-12)) return null;
      const out = P[0].map((q, k) => q + d1[k] * u); return d3 ? out : out.slice(0, 2);
    });
        d('DEG2RAD', ([a]) => num(a) * D2R);
    // çıktı
    const toFile = (f, s) => { if (!(f instanceof LFile) || !f.open || f.mode === 'r') throw new LispError(t('yazma için açık dosya bekleniyordu')); f.buf += s; };
    const princ = (q) => (a) => { if (!a.length) return NUL; const x = a[0]; const s = q ? show(x) : show(x, true); if (a[1] instanceof LFile) toFile(a[1], s); else this.out(s); return x ?? null; };
    d('PRINC', princ(false)); d('PRIN1', princ(true)); d('PRINT', ([x, f]) => { const s = '\n' + show(x) + ' '; if (f instanceof LFile) toFile(f, s); else this.out(s); return x; });
    // ---- dosya G/Ç: korumalı sanal klasör (host.vfs) ----
    const vfs = () => { if (!this.host.vfs) throw new LispError(t('dosya sistemi kullanılamıyor')); return this.host.vfs; };
    const base = (n) => String(n).split(/[\\/]/).pop();
    d('OPEN', ([name, mode]) => {
      const n = base(str(name)), md = str(mode).toLowerCase()[0];
      if (!'rwa'.includes(md)) throw new LispError(t('open: kip "r", "w" veya "a" olmalı'));
      const cur = vfs().get(n);
      if (md === 'r' && cur == null) return null;
      const f = new LFile(n, md, cur ?? ''); if (md !== 'r') this.files.add(f);
      return f;
    });
    d('CLOSE', ([f]) => { if (!(f instanceof LFile)) throw new LispError(t('close: dosya bekleniyordu')); if (f.open && f.mode !== 'r') vfs().set(f.name, f.buf); f.open = false; this.files.delete(f); this.host.onVfsChange?.(); return null; });
    d('READ-LINE', ([f]) => { if (!(f instanceof LFile) || f.mode !== 'r') throw new LispError(t('read-line: okuma için açık dosya bekleniyordu')); if (f.pos >= f.text.length) return null; const k = f.text.indexOf('\n', f.pos), s = f.text.slice(f.pos, k < 0 ? undefined : k); f.pos = k < 0 ? f.text.length : k + 1; return s; }); // READ-CHAR ile ortak konum
    d('READ-CHAR', ([f]) => { if (!(f instanceof LFile) || f.mode !== 'r') return null; return f.pos < f.text.length ? BigInt(f.text.charCodeAt(f.pos++)) : null; });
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
    d('ALERT', async ([s]) => { if ((await this.host.alert?.(str(s))) === false) this.strike(); return null; }); // Vazgeç / Esc: uyarı döngüsü de durdurulabilir
    d('EXIT', () => { throw new Exit(); }); d('QUIT', () => { throw new Exit(); });
    d('GC', () => null); d('MEM', () => null); d('TEXTSCR', () => null); d('GRAPHSCR', () => null); d('REDRAW', () => { this.host?.app?.renderer?.request?.(); return null; });
    d('VER', () => 'VoltCAD LISP 1.0');
    d('LOAD', async ([name, ...fail], ip) => { const code = await this.host.loadSource?.(str(name)); if (code == null && fail.length) { const f = fail[0], fn = f instanceof Closure || typeof f === 'function' || (f instanceof Sym && f !== T); return fn ? ip.apply(f, []) : f; } if (code == null) throw new LispError(t('yüklenemedi: {name}', { name })); return ip.evalString(code); });
    // etkileşim
    installInputFns(this);
    // çizim ve nesne erişimi
    installEntityFns(this);
    installExtraFns(this);
  }
}

// ---------------- Kullanıcı girişi ----------------
/** initget anahtar sözcükleri: "LTYPE,LT", "eXit" (büyük harfler kısaltma), "Evet Hayır _Yes No" (yerel → genel ad) */
export function parseKeywords(kw) {
  const w = String(kw || '').split(/\s+/).filter(Boolean), g = w.findIndex((x) => x.startsWith('_'));
  const local = g >= 0 ? w.slice(0, g) : w, glob = g >= 0 ? w.slice(g).map((x) => x.replace(/^_/, '')) : [];
  return (g === 0 ? glob : local).map((x, i) => {
    const [full, ...abbr] = x.split(','), caps = (/[A-ZÇĞİÖŞÜ0-9]+/.exec(full) || [''])[0]; // ilk büyük harf öbeği
    return { full, abbr, caps, ret: g > 0 && glob[i] ? glob[i].split(',')[0] : full };
  });
}
const foldKw = (s) => String(s).toUpperCase().replace(/İ/g, 'I');
/** Yazılan metin → anahtar sözcük (AutoCAD: en az büyük harfli kısım yazılmalı) ya da null */
export function matchKw(kws, input) {
  const raw = String(input ?? '').trim(), s = foldKw(raw.replace(/^_/, ''));
  if (!s) return null;
  for (const k of kws) if (foldKw(k.full) === s || foldKw(k.ret) === s || k.abbr.some((a) => foldKw(a) === s)) return k.ret;
  for (const k of kws) {
    if (!k.caps || k.abbr.length) continue;
    const c = foldKw(k.caps), f = foldKw(k.full);
    if (s === c) return k.ret;
    if (k.caps !== k.full && f.startsWith(c) && f.startsWith(s) && s.length >= c.length) return k.ret;
  }
  return null;
}

function installInputFns(ip) {
  const d = (n, f) => ip.def(n, f), host = ip.host;
  const errno = (n) => { ip.sysvars?.set('ERRNO', BigInt(n)); };
  d('INITGET', ([bits, kw]) => { if (typeof bits === 'string') { kw = bits; bits = 0n; } ip.initget = { bits: bits == null ? 0n : int(bits), kw: parseKeywords(kw ?? '') }; return null; });
  const ig = ip.takeInitget = () => { const g = ip.initget || { bits: 0n, kw: [] }; ip.initget = null; return g; };
  const bit = (g, b) => (g.bits & BigInt(b)) !== 0n;
  const say = (m) => ip.out('\n' + m);
  /** İki noktayla ya da değer yazarak giriş; [taban, ileti] sırası serbest */
  const args = (a) => { const p = a.find((x) => Array.isArray(x)), m = a.find((x) => typeof x === 'string'); return [p ? pt(p) : null, m]; };
  // LISP noktaları geçerli UCS'dedir (AutoCAD); ekran ve belge dünya koordinatı kullanır
  const getPt = async (m, p, ...o) => { const r = await host.getPoint(m, p && ip.toW(p), ...o); return Array.isArray(r) ? ip.toU(r) : r; };
  // Ortak döngü: conv(yanıt) → değer | undefined (geçersiz)
  const ask = async (g, read, conv, bad) => {
    for (;;) {
      const r = await read();
      if (r == null || r === '') { if (bit(g, 1)) { say(t('Boş giriş kabul edilmez.')); if (ip.aborted) throw cancelError(); await ip.breath(); continue; } errno(52); return null; }
      if (typeof r === 'string') { const k = matchKw(g.kw, r); if (k != null) return k; }
      const v = await conv(r);
      if (typeof v === 'number' || typeof v === 'bigint') {
        if (bit(g, 2) && Number(v) === 0) { say(t('Sıfır olamaz.')); continue; }
        if (bit(g, 4) && Number(v) < 0) { say(t('Negatif olamaz.')); continue; }
      }
      if (v !== undefined) return v;
      if (bit(g, 128) && typeof r === 'string') return r;
      say(bad);
    }
  };
  const nat = (g) => ({ ...g, kw: g.kw.map((k) => k.ret), local: g.kw });
  const dist = (s) => { const v = distof(String(s).replace(/^([-+]?\d*),(\d+)$/, '$1.$2')); return v == null ? undefined : v; }; // klavyeden 2,5 de kabul edilir
  d('GETPOINT', async (a) => { const g = ig(), [p, msg] = args(a); return ask(g, () => getPt(msg ?? t('Nokta belirtin: '), p, nat(g), bit(g, 128)), (r) => (Array.isArray(r) ? r : undefined), t('Geçersiz nokta.')); });
  d('GETCORNER', async (a) => { const g = ig(), [p, msg] = args(a); return ask(g, () => getPt(msg ?? t('Karşı köşe: '), p, nat(g), bit(g, 128)), (r) => (Array.isArray(r) ? r : undefined), t('Geçersiz nokta.')); });
  const getNum = (isInt) => async (a) => {
    const g = ig();
    return ask(g, () => host.getString(a[0] ?? (isInt ? t('Tam sayı girin: ') : t('Sayı girin: '))), (r) => { const v = dist(r); return v === undefined || (isInt && !Number.isInteger(v)) ? undefined : isInt ? BigInt(v) : v; }, isInt ? t('Tam sayı gerekli.') : t('Sayı gerekli.'));
  };
  d('GETREAL', getNum(false)); d('GETINT', getNum(true));
  const second = async (p) => { const q = await getPt(t('İkinci nokta: '), p); return Array.isArray(q) ? q : null; };
  d('GETDIST', async (a) => {
    const g = ig(), [p, msg] = args(a);
    return ask(g, () => getPt(msg ?? t('Mesafe: '), p, nat(g), true), async (r) => {
      if (!Array.isArray(r)) return dist(r);
      const b = p || r, q = p ? r : await second(r);
      return q ? Math.hypot(q[0] - b[0], q[1] - b[1], bit(g, 64) ? 0 : (q[2] || 0) - (b[2] || 0)) : undefined; // initget 64: iki boyutlu
    }, t('Sayı gerekli.'));
  });
  // GETANGLE: 0 yönü ANGBASE'tir; GETORIENT: 0 hep doğudur. İkisinde de yazılan değer ANGBASE / ANGDIR'e göre okunur, sonuç saat yönünün tersinedir (AutoCAD)
  const getAng = async (a, orient) => {
    const base = () => (orient ? 0 : unitsOf(host.doc).angbase), wrap = (v) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const g = ig(), [p, msg] = args(a);
    return ask(g, () => getPt(msg ?? t('Açı: '), p, nat(g), true), async (r) => {
      if (!Array.isArray(r)) { const v = ip.angleIn(String(r).replace(/^([-+]?\d*),(\d+)$/, '$1.$2'), unitsOf(host.doc).aunits), z = base(); return v == null ? undefined : z ? wrap(v - z) : /^\s*-/.test(r) && v > Math.PI ? v - 2 * Math.PI : v; } // -30: -π/6
      const b = p || r, q = p ? r : await second(r);
      if (!q) return undefined;
      return wrap(Math.atan2(q[1] - b[1], q[0] - b[0]) - base());
    }, t('Sayı gerekli.'));
  };
  d('GETANGLE', (a) => getAng(a, false)); d('GETORIENT', (a) => getAng(a, true));
  d('GETSTRING', async (a) => {
    const g = ig(), msg = a.find((x) => typeof x === 'string'), sp = a.length > 1 ? truthy(a[0]) : a.length === 1 && typeof a[0] !== 'string' && truthy(a[0]);
    const r = await host.getString(msg ?? t('Metin: '), sp); return matchKw(g.kw, r) ?? r ?? '';
  });
  d('GETKWORD', async ([msg]) => { const g = ig(); return ask(g, () => host.getString(msg ?? t('Seçenek: ')), () => undefined, t('Geçersiz seçenek.')); });
}

export { entToList, listToEnt } from './lispent.js';
export { T, PAUSE, truthy, asList, bool, str, int, L as listOf, num as toNum, pt as toPoint };
