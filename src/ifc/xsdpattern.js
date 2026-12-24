// XSD deseni (xs:pattern) eşleyici — Ü7 fuzz. Saf mantık, DOM yok.
// Desen, dışarıdan gelen IDS dosyasından okunur. JavaScript RegExp'e doğrudan verilince geri izleme üstel olabiliyordu:
// "(a+)+b" deseni ve 40 karakterlik bir ad doğrulamayı bitmez hale getiriyordu. Burada desen belirlenimci olmayan bir
// otomata çevrilir ve bütün durumlar birlikte yürütülür: süre durum sayısı × metin boyu ile sınırlıdır, geri izleme yoktur.
//
// Kapsam: XSD 1.0 Ek F'nin kullanılan bölümü — seçenek |, grup ( ), nicelik ? * + {n} {n,} {n,m}, nokta, karakter sınıfı
// (aralık, değilleme, çıkarma [a-z-[aeiou]]), \d \w \s \i \c \p{…} ve değilleri, \n \r \t, kaçışlı noktalama.
// Eski davranış korunur: ^ ve $ metin başı / sonu sayılır, (?: ) kabul edilir. Geri başvuru ve ileri bakış desteklenmez (null).

/** En çok durum (nicelik açılımı dahil), iç içe grup ve derleme adımı */
export const PATTERN_LIMITS = { states: 5000, depth: 100, steps: 50000 };

const ESC = { n: '\n', r: '\r', t: '\t' };
const MULTI = { d: '\\d', D: '\\D', w: '\\w', W: '\\W', s: '\\s', S: '\\S', i: 'A-Za-z_:', c: '\\-A-Za-z0-9_:.' };
class Bad extends Error {}

/** Desen → sözdizimi ağacı. Karakter düğümü: {ch} (tek karakter) ya da {re} (tek karakterlik RegExp: geri izleme olmaz) */
function parse(src) {
  const s = Array.from(src);
  let i = 0;
  const one = (body, neg = false) => { try { return new RegExp(`^[${neg ? '^' : ''}${body}]$`, 'u'); } catch { throw new Bad(); } };
  /** \p{Lu} / \P{Lu}: i, 'p' harfinde */
  const prop = () => {
    let j = i + 1, b = '';
    if (s[j++] !== '{') throw new Bad();
    while (j < s.length && s[j] !== '}') b += s[j++];
    if (s[j] !== '}' || !/^\w+$/.test(b)) throw new Bad();
    const o = `\\${s[i]}{${b}}`;
    i = j + 1;
    return o;
  };
  const esc = () => { // i, '\' işaretinde → {ch} | {body, neg}
    const c = s[++i];
    if (c === undefined) throw new Bad();
    if (c === 'p' || c === 'P') return { body: prop() };
    i++;
    if (c in ESC) return { ch: ESC[c] };
    if (c === 'I' || c === 'C') return { body: MULTI[c.toLowerCase()], neg: true };
    if (c in MULTI) return { body: MULTI[c] };
    if (/[\p{L}\p{N}]/u.test(c)) throw new Bad(); // bilinmeyen kaçış, geri başvuru
    return { ch: c };
  };
  const lit = (c) => (/[\\\]^[\-]/.test(c) ? `\\${c}` : /[\n\r]/.test(c) ? (c === '\n' ? '\\n' : '\\r') : c);
  const cls = (depth) => { // i, '[' işaretinde → {re, not?: sınıf}
    if (depth > 20) throw new Bad();
    i++;
    const neg = s[i] === '^';
    if (neg) i++;
    let body = '', first = true, sub = null;
    const extra = []; // \I ve \C: sınıf içinde değil küme
    for (;; first = false) {
      const c = s[i];
      if (c === undefined) throw new Bad();
      if (c === ']' && !first) { i++; break; }
      if (c === '-' && s[i + 1] === '[') { i++; sub = cls(depth + 1); if (s[i] !== ']') throw new Bad(); i++; break; }
      if (c === '[' || (c === ']' && first)) throw new Bad();
      let a;
      if (c === '\\') a = esc(); else { a = { ch: c }; i++; }
      if (a.ch === undefined) { if (a.neg) extra.push(one(a.body, true)); else body += a.body; continue; }
      if (s[i] === '-' && s[i + 1] !== undefined && s[i + 1] !== ']' && s[i + 1] !== '[') {
        i++;
        let b;
        if (s[i] === '\\') b = esc(); else { b = { ch: s[i] }; i++; }
        if (b.ch === undefined || b.ch.codePointAt(0) < a.ch.codePointAt(0)) throw new Bad();
        body += `${lit(a.ch)}-${lit(b.ch)}`;
      } else body += lit(a.ch);
    }
    const re = body ? one(body) : null;
    return { test: (c) => ((!!re && re.test(c)) || extra.some((x) => x.test(c))) !== neg && !(sub && sub.test(c)) };
  };
  const quant = (node) => {
    let min, max;
    const c = s[i];
    if (c === '?') [min, max] = [0, 1]; else if (c === '*') [min, max] = [0, Infinity]; else if (c === '+') [min, max] = [1, Infinity];
    else if (c === '{') {
      const e = s.indexOf('}', i);
      const m = e < 0 ? null : /^(\d{1,6})(,(\d{1,6})?)?$/.exec(s.slice(i + 1, e).join(''));
      if (!m) throw new Bad();
      min = +m[1]; max = m[2] ? (m[3] !== undefined ? +m[3] : Infinity) : min;
      if (max < min) throw new Bad();
      i = e;
    } else return node;
    i++;
    if (s[i] === '?') i++; // tembel nicelik: tam eşleşmede aynı dil
    if (s[i] !== undefined && /[?*+{]/.test(s[i])) throw new Bad();
    return { rep: node, min, max };
  };
  const alt = (depth) => {
    if (depth > PATTERN_LIMITS.depth) throw new Bad();
    const alts = [];
    let seq = [];
    while (i < s.length && s[i] !== ')') {
      const c = s[i];
      if (c === '|') { alts.push({ seq }); seq = []; i++; continue; }
      if (c === '^' || c === '$') { seq.push({ at: c }); i++; continue; }
      let n;
      if (c === '(') {
        i++;
        if (s[i] === '?') { if (s[i + 1] !== ':') throw new Bad(); i += 2; }
        n = alt(depth + 1);
        if (s[i] !== ')') throw new Bad();
        i++;
      } else if (c === '[') n = cls(0);
      else if (c === '\\') { const a = esc(); n = a.ch !== undefined ? { ch: a.ch } : (() => { const re = one(a.body, a.neg); return { test: (x) => re.test(x) }; })(); }
      else if (c === '.') { n = { test: (x) => !/[\n\r\u2028\u2029]/.test(x) }; i++; }
      else if (/[?*+{}\]]/.test(c)) throw new Bad();
      else { n = { ch: c }; i++; }
      seq.push(quant(n));
    }
    alts.push({ seq });
    return alts.length === 1 ? alts[0] : { alts };
  };
  const root = alt(0);
  if (i < s.length) throw new Bad();
  return root;
}

/** Ağaç → durumlar: {ch|test, next} karakter, {a, b} çatal, {at, next} metin başı / sonu, {end} kabul */
function build(root) {
  const st = [{ end: true }];
  let steps = 0;
  const push = (o) => { if (st.length >= PATTERN_LIMITS.states) throw new Bad(); st.push(o); return st.length - 1; };
  const comp = (n, next) => {
    if (++steps > PATTERN_LIMITS.steps) throw new Bad();
    if (n.seq) { let k = next; for (let j = n.seq.length - 1; j >= 0; j--) k = comp(n.seq[j], k); return k; }
    if (n.alts) { let k = comp(n.alts[n.alts.length - 1], next); for (let j = n.alts.length - 2; j >= 0; j--) k = push({ a: comp(n.alts[j], next), b: k }); return k; }
    if (n.at) return push({ at: n.at, next });
    if (n.rep) {
      let k = next;
      if (n.max === Infinity) { k = push({ a: -1, b: next }); st[k].a = comp(n.rep, k); } else for (let j = n.min; j < n.max; j++) k = push({ a: comp(n.rep, k), b: next });
      for (let j = 0; j < n.min; j++) k = comp(n.rep, k);
      return k;
    }
    return push(n.ch !== undefined ? { ch: n.ch, next } : { test: n.test, next });
  };
  return { st, start: comp(root, 0) };
}

/** Eşleme iş sınırı aşıldı: sonuç "değerlendirilemedi" sayılmalı (uymadı DEĞİL) */
export class PatternBudgetError extends Error {}

/**
 * Deseni derler.
 * @returns {{test(text: string, budget?: {steps: number}): boolean}|null} null: geçersiz ya da desteklenmeyen desen.
 *   budget.steps her durum adımında azalır; eksiye düşünce PatternBudgetError atılır (birden çok eşleme aynı bütçeyi paylaşır).
 */
export function compilePattern(src) {
  let N;
  try { N = build(parse(String(src))); } catch (err) { if (err instanceof Bad) return null; throw err; }
  const { st, start } = N;
  const mark = new Uint32Array(st.length);
  let gen = 0;
  return {
    test(text, budget = { steps: 5e7 }) {
      const s = Array.from(text);
      const add = (list, k0, pos) => { // ε kapanışı (yinelemeli yığın)
        const stack = [k0];
        while (stack.length) {
          const k = stack.pop();
          if (mark[k] === gen) continue;
          mark[k] = gen;
          if (--budget.steps < 0) throw new PatternBudgetError('xs:pattern');
          const q = st[k];
          if (q.a !== undefined) stack.push(q.b, q.a);
          else if (q.at) { if (q.at === '^' ? pos === 0 : pos === s.length) stack.push(q.next); } else list.push(q);
        }
      };
      const nextGen = () => { if (++gen > 0xFFFFFFF0) { mark.fill(0); gen = 1; } };
      let cur = [];
      nextGen(); add(cur, start, 0);
      for (let p = 0; p < s.length && cur.length; p++) {
        const nx = [];
        nextGen();
        for (const q of cur) if (!q.end && (q.ch !== undefined ? q.ch === s[p] : q.test(s[p]))) add(nx, q.next, p + 1);
        cur = nx;
      }
      return cur.some((q) => q.end);
    },
  };
}
