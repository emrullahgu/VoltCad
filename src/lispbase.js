// LISP'in ortak temel tanımları (sembol tablosu, hata sınıfı, yorum sınırı, PAUSE). Yorumlayıcının kendisi src/lisp.js'tedir ve
// bunları yeniden dışa aktarır. Yalnız bunları isteyen modül (paletler, katman durumları…) buradan alır: web görüntüleyicide
// yorumlayıcı ilk yüklemeye girmez (src/viewer/latelisp.js).

/** s[j] === ';' ile başlayan LISP yorumunun son dizini: satır sonuna ya da ;| … |; bloğunun sonuna kadar */
export function commentEnd(s, j) { const b = s[j + 1] === '|', k = s.indexOf(b ? '|;' : '\n', j + (b ? 2 : 1)); return k < 0 ? s.length : b ? k + 1 : k; }
export class Sym { constructor(name) { this.name = name; } toString() { return this.name; } }
const SYMS = new Map();
export const sym = (n) => { n = n.toUpperCase(); let s = SYMS.get(n); if (!s) { s = new Sym(n); SYMS.set(n, s); } return s; };
export class LispError extends Error {}
/** (command …) içinde kullanıcıya bırakılan girdi */
export const PAUSE = '\\';

/** DIESEL ortamı: GETVAR / GETENV ve birim biçimleri yorumlayıcıdan */
export function dieselEnv(ip) {
  const g = (n) => ip.globals.get(sym(n));
  return {
    getvar: (n) => { try { const v = g('GETVAR')([n], ip); return typeof v === 'bigint' ? String(v) : v; } catch { return null; } },
    getenv: (n) => g('GETENV')([n], ip),
    units: { angtos: (a, m, p) => g('ANGTOS')([a, m == null ? null : BigInt(m), p == null ? null : BigInt(p)], ip), rtos: (v, m, p) => g('RTOS')([v, m == null ? null : BigInt(m), p == null ? null : BigInt(p)], ip) },
  };
}
