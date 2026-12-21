// Kesirli sıra anahtarı (fractional index) — saf mantık, DOM yok. Ortak çalışma modelinde (src/collab/model.js) çizim
// sırası, katman/blok/pafta sırası bu anahtarlarla tutulur: iki komşu anahtarın arasına her zaman yeni bir anahtar
// üretilebilir, böylece eşler sırayı birbirini beklemeden değiştirir (tek nesnenin anahtarı değişir, dizinin tamamı değil).
//
// Biçim (David Greenspan'ın "fractional-indexing" düzeninin kendi uygulaması, kod alınmadı):
//   anahtar = tamsayı bölümü + kesir bölümü; rakamlar base62 '0-9A-Za-z' (ASCII sırası = sayı sırası).
//   Tamsayı bölümünün ilk harfi uzunluğu verir: 'a'..'z' → 1..26 rakam (pozitif), 'Z'..'A' → 1..26 rakam (negatif).
//   'a0' sıfırdır. Kesir bölümü '0' ile bitmez (yoksa araya anahtar sığmayan çiftler oluşur).
// Ardışık sona ekleme tamsayıyı artırır → anahtar uzunluğu log62(n) büyür (100 000 ekleme ≈ 4–5 karakter).
// İki eş aynı yere aynı anda ekleme yaparsa aynı anahtar çıkabilir: sıralama her zaman (anahtar, kimlik) çiftiyle yapılır
// (compareOrder), bu yüzden sonuç bütün eşlerde aynıdır.

import { t } from '../i18n.js';

export const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;
const di = (c) => DIGITS.indexOf(c);
const SMALLEST_INT = 'A' + '0'.repeat(26);

function intLength(h) {
  if (h >= 'a' && h <= 'z') return h.charCodeAt(0) - 97 + 2;
  if (h >= 'A' && h <= 'Z') return 90 - h.charCodeAt(0) + 2;
  throw new Error(t('Kesirli indeks: geçersiz anahtar {k}', { k: h }));
}
const intPart = (key) => { const n = intLength(key[0]); if (n > key.length) throw new Error(t('Kesirli indeks: geçersiz anahtar {k}', { k: key })); return key.slice(0, n); };

/** Anahtar geçerli mi? (tamsayı bölümü tam, rakamlar base62, kesir '0' ile bitmiyor, en küçük tamsayı değil) */
export function validOrderKey(key) {
  if (typeof key !== 'string' || !key || key === SMALLEST_INT) return false;
  try {
    const i = intPart(key), f = key.slice(i.length);
    for (const c of key.slice(1)) if (di(c) < 0) return false;
    return !f.endsWith('0');
  } catch { return false; }
}

// a < b olan iki kesir arasındaki en kısa kesir ('' alt sınır, null üst sınır)
function midpoint(a, b) {
  if (b != null && a >= b) throw new Error(t('Kesirli indeks: {a} ≥ {b}', { a, b }));
  if (b != null) {
    let n = 0;
    while ((a[n] || '0') === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a ? di(a[0]) : 0, db = b != null ? di(b[0]) : BASE;
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)];
  if (b != null && b.length > 1) return b.slice(0, 1);
  return DIGITS[da] + midpoint(a.slice(1), null);
}

function incrementInt(x) {
  const head = x[0], d = x.slice(1).split('');
  let carry = true;
  for (let i = d.length - 1; carry && i >= 0; i--) { const v = di(d[i]) + 1; if (v === BASE) d[i] = '0'; else { d[i] = DIGITS[v]; carry = false; } }
  if (!carry) return head + d.join('');
  if (head === 'Z') return 'a0';
  if (head === 'z') return null;
  const h = String.fromCharCode(head.charCodeAt(0) + 1);
  if (h > 'a') d.push('0'); else d.pop();
  return h + d.join('');
}

function decrementInt(x) {
  const head = x[0], d = x.slice(1).split('');
  let borrow = true;
  for (let i = d.length - 1; borrow && i >= 0; i--) { const v = di(d[i]) - 1; if (v === -1) d[i] = 'z'; else { d[i] = DIGITS[v]; borrow = false; } }
  if (!borrow) return head + d.join('');
  if (head === 'a') return 'Z' + 'z';
  if (head === 'A') return null;
  const h = String.fromCharCode(head.charCodeAt(0) - 1);
  if (h < 'Z') d.push('z'); else d.pop();
  return h + d.join('');
}

/** a ile b arasında (a < sonuç < b) yeni anahtar; a = null → baş, b = null → son */
export function keyBetween(a, b) {
  if (a != null && !validOrderKey(a)) throw new Error(t('Kesirli indeks: geçersiz anahtar {k}', { k: a }));
  if (b != null && !validOrderKey(b)) throw new Error(t('Kesirli indeks: geçersiz anahtar {k}', { k: b }));
  if (a != null && b != null && a >= b) throw new Error(t('Kesirli indeks: {a} ≥ {b}', { a, b }));
  if (a == null) {
    if (b == null) return 'a0';
    const ib = intPart(b), fb = b.slice(ib.length);
    if (ib === SMALLEST_INT) return ib + midpoint('', fb);
    if (ib < b) return ib;
    const r = decrementInt(ib);
    if (r == null) throw new Error(t('Kesirli indeks: alt sınır aşıldı'));
    return r;
  }
  const ia = intPart(a), fa = a.slice(ia.length);
  if (b == null) { const i = incrementInt(ia); return i == null ? ia + midpoint(fa, null) : i; }
  const ib = intPart(b), fb = b.slice(ib.length);
  if (ia === ib) return ia + midpoint(fa, fb);
  const i = incrementInt(ia);
  if (i == null) throw new Error(t('Kesirli indeks: üst sınır aşıldı'));
  return i < b ? i : ia + midpoint(fa, null);
}

/** a ile b arasında n adet artan anahtar (toplu ekleme / ilk dönüştürme) */
export function nKeysBetween(a, b, n) {
  if (n <= 0) return [];
  if (n === 1) return [keyBetween(a, b)];
  if (b == null) { const out = []; let k = a; for (let i = 0; i < n; i++) out.push(k = keyBetween(k, null)); return out; }
  if (a == null) { const out = []; let k = b; for (let i = 0; i < n; i++) out.push(k = keyBetween(null, k)); return out.reverse(); }
  const mid = Math.floor(n / 2), c = keyBetween(a, b);
  return [...nKeysBetween(a, c, mid), c, ...nKeysBetween(c, b, n - mid - 1)];
}

/** Belirlenimci sıra: önce anahtar, eşitse kimlik (eşzamanlı aynı anahtar üreten eşler için) */
export function compareOrder(ka, ida, kb, idb) {
  if (ka !== kb) return ka < kb ? -1 : 1;
  return ida === idb ? 0 : (ida < idb ? -1 : 1);
}

/**
 * Sıralı kimlik listesine anahtar atar; önceki anahtarları (prevKeyOf(id)) olabildiğince korur. Önceki anahtarı sırayla
 * uyumlu olan en uzun alt dizi (LIS, kesin artan) aynen kalır; yalnız yeni, yer değiştirmiş ya da eşit anahtarlı kimlikler
 * komşularının arasına yeni anahtar alır. Böylece tek nesneyi taşımak / silmek / eklemek yalnız o nesnenin anahtarını
 * yazar (fark yazımı, eşzamanlı sıra değişiklikleri birbirini ezmez). O(n log n).
 */
export function stableOrderKeys(ids, prevKeyOf = () => undefined) {
  const n = ids.length;
  const prev = ids.map((id) => { const k = prevKeyOf(id); return validOrderKey(k) ? k : null; });
  const tail = [], parent = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    if (prev[i] == null) continue;
    let lo = 0, hi = tail.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (prev[tail[mid]] < prev[i]) lo = mid + 1; else hi = mid; }
    parent[i] = lo > 0 ? tail[lo - 1] : -1;
    tail[lo] = i;
  }
  const keep = new Uint8Array(n);
  for (let j = tail.length ? tail[tail.length - 1] : -1; j >= 0; j = parent[j]) keep[j] = 1;
  const out = new Array(n);
  for (let i = 0; i < n;) {
    if (keep[i]) { out[i] = prev[i]; i++; continue; }
    const s = i;
    while (i < n && !keep[i]) i++;
    const ks = nKeysBetween(s > 0 ? out[s - 1] : null, i < n ? prev[i] : null, i - s);
    for (let j = s; j < i; j++) out[j] = ks[j - s];
  }
  return out;
}
