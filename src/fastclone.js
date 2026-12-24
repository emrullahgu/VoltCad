// Varlık kopyası: structuredClone ile aynı sonuç, düz nesne ve dizilerde birkaç kat hızlı.
// Düz olmayan her şeyde (Map, Set, tarih, tipli dizi, sınıf örneği, işlev, döngü, aynı alt nesneye iki başvuru,
// boşluklu ya da adlı alanı olan dizi) bütün kopya structuredClone'a bırakılır; yani davranış değişmez.
const BAIL = Symbol('yavaş yol');
const MAX_DEPTH = 32;
const OP = Object.prototype, AP = Array.prototype;
let seen = []; // bu kopyadaki alt nesneler: yinelenen başvuru aranır (varlıklarda birkaç tane; doğrusal arama)
let set = null;

function mark(o) {
  if (set) { if (set.has(o)) throw BAIL; set.add(o); return; }
  for (let i = 0; i < seen.length; i++) if (seen[i] === o) throw BAIL;
  seen.push(o);
  if (seen.length > 24) set = new Set(seen);
}
function copy(v, depth) {
  if (typeof v !== 'object' || v === null) { if (typeof v === 'function' || typeof v === 'symbol') throw BAIL; return v; }
  if (depth > MAX_DEPTH) throw BAIL;
  mark(v);
  const proto = Object.getPrototypeOf(v);
  if (proto === AP) {
    const n = v.length, keys = Object.keys(v);
    if (keys.length !== n || (n && keys[n - 1] !== String(n - 1))) throw BAIL; // boşluk ya da adlı alan
    const out = new Array(n);
    for (let i = 0; i < n; i++) { const x = v[i]; out[i] = typeof x === 'number' || typeof x === 'string' ? x : copy(x, depth + 1); }
    return out;
  }
  if (proto !== OP) throw BAIL;
  const out = {}, keys = Object.keys(v);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i], x = v[k];
    if (k === '__proto__') throw BAIL;
    out[k] = typeof x === 'number' || typeof x === 'string' ? x : copy(x, depth + 1);
  }
  return out;
}

/** o'nun derin kopyası (null / undefined olduğu gibi) */
export function fastClone(o) {
  if (o == null || typeof o !== 'object') return o == null ? o : structuredClone(o);
  seen.length = 0; set = null;
  try { return copy(o, 0); } catch (err) { if (err !== BAIL) throw err; return structuredClone(o); } finally { seen.length = 0; set = null; }
}
