// Büyük JSON — V8 dizgi sınırını (≈ 512 milyon karakter) aşan ya da ana iş parçacığını uzun süre tutan projeler için.
// Saf mantık, DOM yok. Çıktı her zaman JSON.stringify(obj, replacer) ile AYNI metindir; yalnız parça parça üretilir:
//   jsonParts      parçaları sırayla verir (üst düzey diziler dilimlenir)
//   packParts      parçalar → dizgi; sınırı aşarsa UTF-8 baytlar (dosya yine düz JSON'dur)
//   stringifyIdle  aynı iş, dilimler arasında ana iş parçacığı bırakılır (otomatik kayıt çizimi dondurmaz)
//   parseBigJson   dizgiye sığmayan UTF-8 JSON'u okur: üst düzey dizilerin öğeleri grup grup JSON.parse edilir

/** Bu uzunluğa kadar (karakter) tek dizgi; üstünde bayt. Sınır 2^29 − 24; UTF-16 birleştirme payı bırakılır */
export const MAX_TEXT = 256 * 1024 * 1024;
const SLICE = 2000; // bir JSON.stringify çağrısına giren en çok öğe

/**
 * JSON.stringify(obj, replacer) metninin parçaları (alan sırası korunur). slice öğeden uzun üst düzey diziler dilim dilim,
 * öteki bütün alanlar üretecin ilk adımında hesaplanır (lazy verilirse yalnız o adlı diziler sonraya kalır).
 * Böylece ara verilirken yerinde değişebilen kayıtlar (katman, blok, ayar) kayıt anındaki halleriyle yazılır; model
 * nesneleri düzenlenince kopyayla değiştirildiğinden (document.js _applyChanges) dizideki eski başvurular değişmez.
 */
export function* jsonParts(obj, replacer = undefined, { slice = SLICE, lazy = null } = {}) {
  const S = (v) => JSON.stringify(v, replacer);
  const cols = [];
  for (const k of Object.keys(obj)) {
    const v = replacer ? replacer.call(obj, k, obj[k]) : obj[k];
    if (Array.isArray(v) && v.length > slice && (!lazy || lazy.has(k))) { cols.push({ q: JSON.stringify(k), list: v.slice() }); continue; }
    const s = JSON.stringify(v, replacer && ((kk, vv) => (kk === '' ? vv : replacer(kk, vv))));
    if (s !== undefined) cols.push({ q: JSON.stringify(k), s });
  }
  yield '{';
  let sep = '';
  for (const c of cols) {
    if (c.s !== undefined) { yield `${sep}${c.q}:${c.s}`; sep = ','; continue; }
    yield `${sep}${c.q}:[`; sep = ',';
    for (let i = 0; i < c.list.length; i += slice) {
      const s = S(c.list.slice(i, i + slice));
      yield (i ? ',' : '') + s.slice(1, -1);
    }
    yield ']';
  }
  yield '}';
}

/** Parçalar → dizgi (maxText'e kadar) ya da UTF-8 Uint8Array */
export function packParts(parts, maxText = MAX_TEXT) {
  let n = 0;
  for (const p of parts) n += p.length;
  return n <= maxText ? parts.join('') : bytesOfParts(parts);
}
export function bytesOfParts(parts) {
  const enc = new TextEncoder(), out = [];
  let n = 0;
  for (const p of parts) { const b = enc.encode(p); out.push(b); n += b.length; }
  const all = new Uint8Array(n);
  let o = 0;
  for (const b of out) { all.set(b, o); o += b.length; }
  return all;
}

/** Kurtarma kaydının metni (dizgi ya da bayt) → ArrayBuffer */
export const recordBytes = (v) => { const b = typeof v === 'string' ? new TextEncoder().encode(v) : v; return b.byteOffset || b.byteLength !== b.buffer.byteLength ? b.slice().buffer : b.buffer; };

const breathe = () => new Promise((r) => { setTimeout(r, 0); });
// Ara verilirken yerinde değişmeyen (düzenlenince kopyayla değiştirilen) uzun diziler; katman ve bloklar yerinde değişebilir
const STABLE = new Set(['entities', 'idMap']);
/** jsonParts + packParts; her ~budget ms'de bir ana iş parçacığı bırakılır. → dizgi | Uint8Array */
export async function stringifyIdle(obj, { replacer, budget = 12, maxText = MAX_TEXT, pause = breathe, slice = 250, lazy = STABLE } = {}) {
  const parts = [];
  let t = performance.now();
  for (const p of jsonParts(obj, replacer, { slice, lazy })) {
    parts.push(p);
    if (performance.now() - t >= budget) { await pause(); t = performance.now(); }
  }
  return packParts(parts, maxText);
}

// ---------------------------------------------------------------- okuma
const Q = 34, BS = 92, OB = 123, CB = 125, OA = 91, CA = 93, COMMA = 44, COLON = 58;
const ws = (c) => c === 32 || c === 10 || c === 13 || c === 9;

/**
 * UTF-8 JSON nesnesini dizgi sınırına takılmadan okur. parse(metin, ad): alt metni ayrıştırır (güvenli canlandırıcı
 * çağıranda); ad: alan adı. Üst düzey bir dizi maxText'ten uzunsa öğeleri gruplar halinde ayrıştırılır; tek öğe maxText'i aşarsa RangeError.
 */
export function parseBigJson(bytes, parse, { maxText = MAX_TEXT } = {}) {
  const dec = new TextDecoder('utf-8'), n = bytes.length, text = (a, b) => dec.decode(bytes.subarray(a, b));
  let i = n > 2 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const bad = () => new SyntaxError(`JSON @ ${i}`);
  const skip = () => { while (i < n && ws(bytes[i])) i++; };
  const str = () => { // i açılış tırnağında → kapanışın ardı
    i++;
    for (; i < n; i++) { const c = bytes[i]; if (c === BS) i++; else if (c === Q) { i++; return; } }
    throw bad();
  };
  /** Değerin sonuna gider; cuts verilirse dizinin 1. düzey virgüllerinin konumları eklenir */
  const value = (cuts = null) => {
    let depth = 0;
    const from = i;
    while (i < n) {
      const c = bytes[i];
      if (c === Q) { str(); if (!depth) return; continue; }
      if (c === OB || c === OA) depth++;
      else if (c === CB || c === CA) { if (!depth) { if (i === from) throw bad(); return; } i++; if (--depth === 0) return; continue; }
      else if (c === COMMA) { if (!depth) { if (i === from) throw bad(); return; } if (cuts && depth === 1) cuts.push(i); }
      i++;
    }
    if (depth) throw bad();
  };
  skip();
  if (bytes[i] !== OB) throw bad();
  i++;
  const out = {};
  const put = (k, v) => { if (k !== '__proto__' && v !== undefined) out[k] = v; }; // Ü7 O-1
  skip();
  if (bytes[i] === CB) i++;
  else for (;;) {
    skip();
    if (bytes[i] !== Q) throw bad();
    const a = i; str();
    const key = JSON.parse(text(a, i));
    skip();
    if (bytes[i] !== COLON) throw bad();
    i++; skip();
    const v0 = i, isArr = bytes[i] === OA, cuts = isArr ? [] : null;
    value(cuts);
    if (!isArr || i - v0 <= maxText) put(key, parse(text(v0, i), key));
    else {
      if (bytes[i - 1] !== CA) throw bad();
      const ends = [...sliceEnds(cuts, v0 + 1, maxText), i - 1], list = [];
      let s = v0 + 1;
      for (const e of ends) {
        if (e - s > maxText * 1.9) throw new RangeError(`JSON "${key}"`);
        const part = parse(`[${text(s, e)}]`, key);
        if (!part.length && ends.length > 1) throw bad(); // "[," ya da ",]"
        for (const x of part) list.push(x);
        s = e + 1;
      }
      put(key, list);
    }
    skip();
    if (bytes[i] === COMMA) { i++; continue; }
    if (bytes[i] === CB) { i++; break; }
    throw bad();
  }
  skip();
  if (i < n) throw bad();
  return out;
}
/** Virgül konumlarından, parça boyu ~max olacak kesimler */
function sliceEnds(cuts, from, max) {
  const out = [], lim = Math.min(max, 32 * 1024 * 1024);
  let s = from, prev = -1;
  for (const c of cuts) {
    if (c - s > lim && prev >= 0) { out.push(prev); s = prev + 1; }
    prev = c;
  }
  if (prev >= 0 && !(out.length && out.at(-1) === prev)) out.push(prev);
  return out;
}
