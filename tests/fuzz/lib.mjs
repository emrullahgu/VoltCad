// Ü7 ayrıştırıcı fuzzing: belirlenimci (tohumlu) PRNG ve mutasyon araçları. Ağ yok, dış dosya yok.
// Her durum (hedef, tohum, sıra) üçlüsünden yeniden üretilebilir: caseRng(seed, i) aynı girdiyi verir.
// Bu dosya `*.test.js` desenine uymaz; tests/fuzz.test.js ve tools/fuzz.mjs kullanır.

/** mulberry32: küçük, hızlı, belirlenimci 32 bit PRNG. Dönüş: {next() → [0,1), int(n) → [0,n), pick(a), chance(p)} */
export function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(next() * n);
  return { next, int, pick: (arr) => arr[int(arr.length)], chance: (p) => next() < p };
}
/** (tohum, sıra) → bağımsız PRNG (durumlar birbirinden bağımsız yeniden üretilir) */
export const caseRng = (seed, i) => rng((Math.imul(seed >>> 0, 0x9E3779B1) ^ Math.imul(i + 1, 0x85EBCA77)) >>> 0);

const INTERESTING_BYTES = [0x00, 0x01, 0x7f, 0x80, 0xff, 0xfe, 0x0a, 0x0d, 0x20, 0x22, 0x27, 0x28, 0x29, 0x2c, 0x2d, 0x2e, 0x30, 0x39, 0x3b, 0x3c, 0x3e, 0x5c, 0x23];
const INTERESTING_U32 = [0, 1, 0x7f, 0x80, 0xff, 0x100, 0x7fff, 0x8000, 0xffff, 0x10000, 0x7fffffff, 0x80000000, 0xffffffff, 0x40000000, 0x10000000];

/** Bayt dizisi mutasyonu (AFL benzeri yığın): bit çevirme, ilginç bayt/32 bit değer, aralık silme/çoğaltma/ekleme, kesme */
export function mutateBytes(src, r, rounds = 1 + r.int(8)) {
  let b = src instanceof Uint8Array ? src : new Uint8Array(src);
  b = new Uint8Array(b); // kopya
  for (let k = 0; k < rounds; k++) {
    const n = b.length;
    const op = r.int(10);
    if (!n && op < 8) { b = Uint8Array.of(r.int(256)); continue; }
    if (op === 0) { const i = r.int(n); b[i] ^= 1 << r.int(8); }
    else if (op === 1) b[r.int(n)] = r.int(256);
    else if (op === 2) b[r.int(n)] = r.pick(INTERESTING_BYTES);
    else if (op === 3 && n >= 4) { // ilginç 32 bit değer (küçük/büyük sonlu)
      const i = r.int(n - 3), v = r.pick(INTERESTING_U32), le = r.chance(0.5);
      for (let j = 0; j < 4; j++) b[i + j] = le ? (v >>> (8 * j)) & 0xff : (v >>> (8 * (3 - j))) & 0xff;
    } else if (op === 4) { // aralık sil
      const i = r.int(n), len = 1 + r.int(Math.min(n - i, 1 + (r.chance(0.2) ? n : 64)));
      b = concat(b.subarray(0, i), b.subarray(i + len));
    } else if (op === 5) { // aralık çoğalt (yerinde tekrar)
      const i = r.int(n), len = 1 + r.int(Math.min(n - i, 256)), reps = 1 + r.int(r.chance(0.1) ? 64 : 4);
      const chunk = b.subarray(i, i + len), parts = [b.subarray(0, i + len)];
      for (let j = 0; j < reps; j++) parts.push(chunk);
      parts.push(b.subarray(i + len));
      b = concat(...parts);
    } else if (op === 6) { // başka yerden aralık ekle
      const i = r.int(n), j = r.int(n), len = 1 + r.int(Math.min(n - j, 128));
      b = concat(b.subarray(0, i), b.subarray(j, j + len), b.subarray(i));
    } else if (op === 7) { // kes
      b = b.subarray(0, r.int(n + 1)).slice();
    } else if (op === 8 && n >= 2) { // iki aralığın yerini değiştir
      const len = 1 + r.int(Math.min(32, n >> 1)), i = r.int(n - len + 1), j = r.int(n - len + 1);
      const t = b.slice(i, i + len); b.copyWithin(i, j, j + len); b.set(t, j);
    } else { // rastgele baytlar ekle
      const i = r.int(n + 1), len = 1 + r.int(16), ins = new Uint8Array(len);
      for (let j = 0; j < len; j++) ins[j] = r.chance(0.5) ? r.pick(INTERESTING_BYTES) : r.int(256);
      b = concat(b.subarray(0, i), ins, b.subarray(i));
    }
  }
  return b;
}

export function concat(...parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const INTERESTING_NUMS = ['0', '-0', '1', '-1', '1e308', '-1e308', '1e-320', '2147483647', '2147483648', '4294967296', '9007199254740993', '1e15', '65536', '1048577', '16385', '999999999', 'NaN', 'Infinity', '-Infinity', '0.0', '1.#INF', '1e999', '00000000000000000001', ''];
const INTERESTING_TOKENS = ['', ' ', '\n', '\r', '\r\n', '\t', '"', "'", '(', ')', '((((', '))))', '<', '>', '/', '\\', '#', '$', '*', '.', ',', ';', '=', '{', '}', '[', ']', '\u0000', '\uFFFF', '\uD800', '__proto__', 'constructor', 'prototype', '%', '&amp;', '&#1114112;', '&#x110000;', '..', '../../', 'NUL', '\u202E', 'ﬀ', 'İ'];

/** Metin mutasyonu: satır silme/çoğaltma/takas, sayı değiştirme, ilginç belirteç ekleme, bayt düzeyi mutasyon (latin1 üzerinden) */
export function mutateText(src, r, rounds = 1 + r.int(6)) {
  let s = String(src);
  for (let k = 0; k < rounds; k++) {
    const op = r.int(9);
    if (op <= 2) { // satır düzeyi
      const lines = s.split('\n');
      const n = lines.length, i = r.int(n);
      if (op === 0) lines.splice(i, 1 + r.int(Math.min(8, n - i)));
      else if (op === 1) { const len = 1 + r.int(Math.min(16, n - i)), reps = 1 + r.int(r.chance(0.1) ? 200 : 3); const chunk = lines.slice(i, i + len); for (let j = 0; j < reps; j++) lines.splice(i, 0, ...chunk); }
      else { const j = r.int(n); const t = lines[i]; lines[i] = lines[j]; lines[j] = t; }
      s = lines.join('\n');
    } else if (op === 3 || op === 4) { // sayı değiştir
      const re = /-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/g;
      const hits = [];
      let m;
      while ((m = re.exec(s)) && hits.length < 4096) hits.push([m.index, m[0].length]);
      if (!hits.length) continue;
      const [i, len] = r.pick(hits);
      const v = op === 3 ? r.pick(INTERESTING_NUMS) : String(Math.floor((r.next() - 0.5) * 10 ** r.int(12)));
      s = s.slice(0, i) + v + s.slice(i + len);
    } else if (op === 5) { // ilginç belirteç ekle
      const i = r.int(s.length + 1), tok = r.pick(INTERESTING_TOKENS).repeat(r.chance(0.1) ? 1 + r.int(5000) : 1);
      s = s.slice(0, i) + tok + s.slice(i);
    } else if (op === 6) { // aralığı başka yerden kopyala
      const i = r.int(s.length + 1), j = r.int(s.length + 1), len = r.int(Math.min(512, s.length - j + 1));
      s = s.slice(0, i) + s.slice(j, j + len) + s.slice(i);
    } else if (op === 7) { // aralık sil
      const i = r.int(s.length + 1), len = r.int(Math.min(256, s.length - i + 1));
      s = s.slice(0, i) + s.slice(i + len);
    } else { // bayt düzeyi
      s = Buffer.from(mutateBytes(Buffer.from(s, 'latin1'), r, 1 + r.int(3))).toString('latin1');
    }
  }
  return s;
}

/**
 * Bir hata "beklenen" mi? Ayrıştırıcılar bozuk girdiye anlamlı bir Error (iletiyle) atabilir; bulgu sayılanlar:
 *   - Error olmayan atılan değer (dizgi, undefined…)
 *   - yığın taşması (RangeError: Maximum call stack size exceeded) — tarayıcı işçisinde yığın daha küçüktür
 *   - geçersiz dizi uzunluğu / bellek (RangeError: Invalid array length / Array buffer allocation failed / Invalid typed array length)
 *   - TypeError (doğrulanmamış girdiyle iç kodda "cannot read properties of undefined" vb.)
 * @returns {null | {kind: string, message: string}}
 */
export function classifyError(err, { allowTypeError = false } = {}) {
  if (!(err instanceof Error)) {
    if (err && typeof err === 'object' && typeof err.message === 'string' && err.name) { // başka bağlamdan gelen Error (WASM/pdf.js)
      return classifyError(Object.assign(new Error(err.message), { name: err.name }), { allowTypeError });
    }
    return { kind: 'non-error-throw', message: String(err) };
  }
  const msg = String(err.message || '');
  if (/maximum call stack/i.test(msg) || /too much recursion/i.test(msg)) return { kind: 'stack-overflow', message: msg };
  if (/invalid (typed )?array length|array buffer allocation failed|out of memory|invalid string length|allocation failed/i.test(msg)) return { kind: 'allocation', message: msg };
  if (err.name === 'TypeError' && !allowTypeError) return { kind: 'type-error', message: msg };
  if (err.name === 'ReferenceError') return { kind: 'reference-error', message: msg };
  if (err.name === 'SyntaxError' && !/JSON/i.test(msg)) return { kind: 'syntax-error', message: msg }; // ör. dosyadan kurulan RegExp
  return null;
}
