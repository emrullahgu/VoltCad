// Ü1.3 — CAL / QUICKCALC ifade hesaplayıcısı (saf; eval kullanılmaz). AutoCAD CAL'ın sık kullanılan alt kümesi:
//   sayılar (1.5, 2,5 değil: virgül nokta ayırıcıdır), + - * / ^, parantez, birim çarpanları yok
//   noktalar [x,y] / [x,y,z]; nokta ± nokta, sayı * nokta, nokta / sayı
//   işlevler: sqrt abs round trunc sin cos tan asin acos atan (derece), ln log exp, r2d d2r, pi,
//             dist(p1,p2), ang(p1,p2) (derece), mid(p1,p2) → nokta, rad, min, max
// Sonuç sayı ya da nokta. Şeffaf kullanımda ('CAL) sonuç dış komutun istemine girdi olarak verilir.

import { t } from '../i18n.js';

const FN1 = {
  sqrt: Math.sqrt, abs: Math.abs, round: Math.round, trunc: Math.trunc,
  sin: (d) => Math.sin((d * Math.PI) / 180), cos: (d) => Math.cos((d * Math.PI) / 180), tan: (d) => Math.tan((d * Math.PI) / 180),
  asin: (v) => (Math.asin(v) * 180) / Math.PI, acos: (v) => (Math.acos(v) * 180) / Math.PI, atan: (v) => (Math.atan(v) * 180) / Math.PI,
  ln: Math.log, log: Math.log10, exp: Math.exp, r2d: (r) => (r * 180) / Math.PI, d2r: (d) => (d * Math.PI) / 180,
};
const CONST = { pi: Math.PI, e: Math.E };

const isPt = (v) => Array.isArray(v);
function bin(op, a, b) {
  if (!isPt(a) && !isPt(b)) {
    switch (op) { case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return a / b; case '^': return a ** b; }
  }
  if (isPt(a) && isPt(b)) {
    const n = Math.max(a.length, b.length), A = (i) => a[i] || 0, B = (i) => b[i] || 0;
    if (op === '+') return Array.from({ length: n }, (_, i) => A(i) + B(i));
    if (op === '-') return Array.from({ length: n }, (_, i) => A(i) - B(i));
    if (op === '*') return Array.from({ length: n }, (_, i) => A(i) * B(i)).reduce((s, x) => s + x, 0); // iç çarpım
    throw new Error(t('noktalarla bu işlem yapılamaz'));
  }
  if (op === '*') return isPt(a) ? a.map((x) => x * b) : b.map((x) => x * a);
  if (op === '/' && isPt(a)) return a.map((x) => x / b);
  throw new Error(t('noktalarla bu işlem yapılamaz'));
}

function tokenize(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    const m = s.slice(i).match(/^(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)/i);
    if (m) { out.push({ k: 'n', v: parseFloat(m[1]) }); i += m[1].length; continue; }
    const w = s.slice(i).match(/^[a-z_][a-z0-9_]*/i);
    if (w) { out.push({ k: 'w', v: w[0].toLowerCase() }); i += w[0].length; continue; }
    if ('+-*/^()[],'.includes(c)) { out.push({ k: c }); i++; continue; }
    throw new Error(`"${c}"`);
  }
  return out;
}

/** İfadeyi hesaplar → sayı ya da [x,y(,z)]. Hata: Error (ileti kısa) */
export function evalCal(expr, vars = {}) {
  const tk = tokenize(String(expr ?? ''));
  let p = 0;
  const peek = () => tk[p], eat = (k) => { if (tk[p]?.k !== k) throw new Error(k); p++; };
  const args = () => { eat('('); const a = []; if (peek()?.k !== ')') { a.push(expr0()); while (peek()?.k === ',') { p++; a.push(expr0()); } } eat(')'); return a; };
  function atom() {
    const q = peek();
    if (!q) throw new Error(t('ifade eksik'));
    if (q.k === 'n') { p++; return q.v; }
    if (q.k === '(') { p++; const v = expr0(); eat(')'); return v; }
    if (q.k === '[') { p++; const v = [expr0()]; while (peek()?.k === ',') { p++; v.push(expr0()); } eat(']'); if (v.some(isPt) || v.length < 2 || v.length > 3) throw new Error(t('geçersiz nokta')); return v; }
    if (q.k === 'w') {
      p++;
      const n = q.v;
      if (peek()?.k === '(') {
        const a = args();
        if (FN1[n] && a.length === 1 && !isPt(a[0])) return FN1[n](a[0]);
        if (n === 'dist' && a.length === 2 && isPt(a[0]) && isPt(a[1])) return Math.hypot(...bin('-', a[0], a[1]));
        if (n === 'ang' && a.length === 2 && isPt(a[0]) && isPt(a[1])) { const d = (Math.atan2(a[1][1] - a[0][1], a[1][0] - a[0][0]) * 180) / Math.PI; return d < 0 ? d + 360 : d; }
        if (n === 'mid' && a.length === 2 && isPt(a[0]) && isPt(a[1])) return bin('/', bin('+', a[0], a[1]), 2);
        if ((n === 'min' || n === 'max') && a.length && !a.some(isPt)) return Math[n](...a);
        throw new Error(n);
      }
      if (n in vars) return vars[n];
      if (n in CONST) return CONST[n];
      throw new Error(n);
    }
    throw new Error(q.k);
  }
  /** Üs işaretten önce gelir: −2^2 = −4; üssün kendisi işaretli olabilir: 2^−2 */
  function unary() {
    if (peek()?.k === '-') { p++; const v = unary(); return isPt(v) ? v.map((x) => -x) : -v; }
    if (peek()?.k === '+') { p++; return unary(); }
    return power();
  }
  function power() { const a = atom(); if (peek()?.k !== '^') return a; p++; return bin('^', a, unary()); }
  function term() { let a = unary(); while (peek()?.k === '*' || peek()?.k === '/') { const op = tk[p++].k; a = bin(op, a, unary()); } return a; }
  function expr0() { let a = term(); while (peek()?.k === '+' || peek()?.k === '-') { const op = tk[p++].k; a = bin(op, a, term()); } return a; }
  const v = expr0();
  if (p !== tk.length) throw new Error(t('ifadenin sonunda fazlalık var'));
  if (isPt(v) ? v.some((x) => !Number.isFinite(x)) : !Number.isFinite(v)) throw new Error(t('sonuç sayı değil'));
  return v;
}

/** Sonucu komut satırı girdisine çevirir (nokta: "x,y[,z]") */
export function calText(v, d = 8) {
  const f = (x) => String(+x.toFixed(d));
  return isPt(v) ? v.map(f).join(',') : f(v);
}
