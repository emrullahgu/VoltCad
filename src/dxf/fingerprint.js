// Bellekteki varlığın hızlı içerik parmak izi (53 bit sayı): "yüklemeden beri değişti mi" sorusu için. Ara dizgi kurulmaz,
// bu yüzden dizgi üzerinden özetten birkaç kat hızlıdır. Dosyaya YAZILMAZ: yalnız aynı oturumda alınan iki parmak izi
// karşılaştırılır (tanım serbestçe değişebilir; kalıcı özet dxfident.js contentHash'tir). Alan sırası önemsizdir. İki kural kümesi:
//   fingerprint  DXF kaynak yaması (patchwriter.js): contentHash gibi — kimlik alanları atılır, sayılar ~12 hane (40 anlamlı bit)
//   strictPrint  DWG yerinde kayıt (dwg/inplace/plan.js): kayıpsız — sayılar tam duyarlıkta, null = alan yok, döngüde hata
import { VOLATILE, VOLATILE_TOP } from '../dxfident.js';
import { underlayIdentity } from '../raster/image.js';

const LOOSE = { keys: new Map(), all: VOLATILE, strict: false, sub: null };
let C = LOOSE; // geçerli kural kümesi

let A = 0, B = 0;
const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
const mix = (v) => { A = Math.imul(A ^ v, 0x9e3779b1); A ^= A >>> 15; B = Math.imul(B + v, 0x85ebca6b); B ^= B >>> 13; };
function str(s) {
  const n = s.length;
  let a = A ^ n, b = B + n | 0;
  for (let i = 0; i < n; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b + c | 0, 0x5bd1e995); b ^= b >>> 15; }
  A = a; B = b; mix(n);
}
function num(v) {
  if (!Number.isFinite(v)) { mix(v !== v ? 11 : v > 0 ? 12 : 13); return; }
  if (v === 0 || (!C.strict && Math.abs(v) < 1e-12)) { mix(10); return; }
  if (C.strict) { f64[0] = v; mix(u32[0]); mix(u32[1]); return; }
  const c = v * 8193, r = c - (c - v); // Veltkamp: en yakın 40 bitlik sayı
  f64[0] = Number.isFinite(r) ? r : v;
  mix(u32[0]); mix(u32[1]);
}
function keyOf(k) {
  const keys = C.keys;
  let q = keys.get(k); // alan adı → {a, b, skip}
  if (!q) {
    A = 0x243f6a88; B = 0x3c6ef372; str(k);
    q = { a: A, b: B, skip: C.all.has(k) };
    if (keys.size > 20000) keys.clear();
    keys.set(k, q);
  }
  return q;
}
/** skip: bu düzeyde atlanan alanlar (Set ya da null) */
function walk(v, skip, depth) {
  if (depth > 64 && !C.strict) { mix(9); return; }
  switch (typeof v) {
    case 'number': mix(1); num(v); return;
    case 'string': mix(2); str(v); return;
    case 'boolean': mix(v ? 3 : 4); return;
    case 'bigint': mix(5); str(v.toString()); return;
    case 'object': break;
    default: mix(6); return;
  }
  if (v === null) { mix(6); return; }
  if (depth > 200) throw new Error('fingerprint: derinlik'); // döngü: imza alınamaz
  if (C.strict) {
    if (v instanceof ArrayBuffer) v = new Uint8Array(v);
    else if (v instanceof DataView) v = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    if (ArrayBuffer.isView(v)) mix(14);
    else if (v instanceof Date) { mix(15); num(v.getTime()); return; }
    else if (v instanceof Set) { mix(16); v = [...v]; } else if (v instanceof Map) { mix(17); v = [...v]; }
  }
  if (Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView))) {
    mix(7); mix(v.length);
    for (let i = 0; i < v.length; i++) walk(v[i], null, depth + 1);
    return;
  }
  if (v instanceof Map) v = Object.fromEntries(v);
  else if (v.type === 'PDFUNDERLAY') v = underlayIdentity(v); // r6: PDF bulununca öğrenilen sayfa boyu değişiklik değildir
  // alan sırasından bağımsız: her alanın özeti ayrı hesaplanıp toplanır
  const a = A, b = B;
  let sa = 0, sb = 0, n = 0;
  for (const k of Object.keys(v)) {
    const x = v[k];
    if (x === undefined || typeof x === 'function' || (x === null && C.strict)) continue;
    const q = keyOf(k);
    if (q.skip || (skip !== null && skip.has(k))) continue;
    A = q.a; B = q.b;
    walk(x, C.sub !== null && k === C.sub.key ? C.sub.skip : null, depth + 1);
    mix(0x7f4a7c15);
    sa = (sa + A) | 0; sb = (sb + B) | 0; n++;
  }
  A = a; B = b;
  mix(8); mix(n); mix(sa); mix(sb);
}

function print(v, skip, rules) {
  C = rules;
  A = 0x811c9dc5 | 0; B = 0x6b43a9b5 | 0;
  walk(v, skip, 0);
  mix(0x2545f491);
  return ((A >>> 0) * 2097152 + (B >>> 11)) || 1;
}
/** Varlık (ya da pafta penceresi) → 0'dan büyük tam sayı */
export const fingerprint = (e) => print(e, VOLATILE_TOP, LOOSE);
/** Kayıpsız kural kümesi: all = her düzeyde atlanan alanlar; sub = {key, skip}: o alanın altında ayrıca atlananlar → (değer, üst düzeyde atlananlar) => sayı */
export function strictPrint(all, sub = null) {
  const rules = { keys: new Map(), all, strict: true, sub };
  return (v, skip = null) => print(v, skip, rules);
}
