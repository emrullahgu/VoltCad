// VoltCAD — üç sonuçlu karar: uygun (true) · uygun değil (false) · kontrol edilemedi (null).
//
// İlke: eksik, boş, sonlu olmayan ya da olanaksız girdi "uygun" sonucu veremez. Bütün denetimler bu yardımcılarla birleştirilir:
//   sayi()    boş / null / sayı olmayan → null (JavaScript'te Number('') ve Number(null) 0'dır; `null >= 0` doğrudur)
//   sinir()   değer ya da sınır bilinmiyorsa null
//   birlesik() biri uygun değilse false; değilse biri bile denetlenemediyse (ya da hiç denetim yoksa) null; hepsi uygunsa true

import { N_, t, tOut, localeNum, numLocale, getOutLang } from './i18n.js';

/** Girilmiş sonlu sayı; boş / null / undefined / mantıksal / sayı olmayan metin → null (ondalık virgül kabul edilir) */
export function sayi(v) {
  if (v == null || typeof v === 'boolean' || typeof v === 'object') return null;
  const s = typeof v === 'string' ? v.trim().replace(',', '.') : v;
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
/** Sıfırdan büyük girilmiş sayı; değilse null (uzunluk, kesit, güç gibi 0 olamayan girdiler) */
export function pozitif(v) { const n = sayi(v); return n != null && n > 0 ? n : null; }

/**
 * Hesap alanlarının ortak girdi denetimi: boş, okunamayan ya da aralık dışı değer varsayılana çevrilmez, alanın adıyla bildirilir.
 * Yalnız hesaba giren (görünen) alanlar verilir. undefined: çağıran alanı hiç vermemiş, belgelenmiş varsayılan geçerlidir.
 * alt / ust olabilirlik sınırıdır (birim / yazım hatası yakalar), standart değeri değildir.
 * @param {[*, string, number, number, {acik?: boolean, bos?: boolean, tam?: boolean}?][]} alanlar [değer, ad, alt, ust, {acik: alt sınırın kendisi geçersiz, bos: boş bırakılabilir, tam: adet, kesirli olamaz}]
 * @param {Function} [T] çevirmen (arayüz: t, çıktı: tOut) @returns {string[]} iletiler
 */
export function alanDenetimi(alanlar, T = t) {
  const out = [], f = (x) => localeNum(x, T === tOut ? numLocale(getOutLang()) : numLocale(), 6, true);
  for (const [v, alan, alt, ust, { acik = false, bos = false, tam = false } = {}] of alanlar) {
    if (v === undefined) continue;
    if (v === null || String(v).trim() === '') { if (!bos) out.push(T(N_('{alan}: değer girilmedi'), { alan })); continue; }
    const n = sayi(v);
    if (n == null || !(acik ? n > alt : n >= alt) || n > ust) out.push(T(N_('{alan}: {alt} … {ust} aralığında olmalı (girilen "{v}")'), { alan, alt: `${acik ? '> ' : ''}${f(alt)}`, ust: f(ust), v: String(v) }));
    else if (tam && !Number.isInteger(n)) out.push(T(N_('{alan}: tam sayı olmalı (girilen "{v}")'), { alan, v: String(v) }));
  }
  return out;
}

/**
 * Pencere alanındaki sayı. Boş ya da geçersizse 0 sayılmaz: alana eski değer geri yazılır, değer istenir, null döner.
 * @param {HTMLInputElement} el @param {*} eski kayıtlı değer @param {(ileti: string, hata: boolean) => void} [uyar]
 */
export function girilen(el, eski, uyar) {
  const n = sayi(el.value);
  if (n != null) return n;
  el.value = String(eski ?? '');
  uyar?.(t('Alan boş bırakılamaz: değer girin (0 yazılabilir). Eski değer korundu.'), true);
  return null;
}

/** Alanın görünen adı: önündeki etiket ya da tablo sütununun başlığı; ikisi de yoksa anahtarı */
function alanAdi(el, k) {
  for (let x = el; x?.parentNode; x = x.parentNode) {
    const c = [...(x.parentNode.children || [])], i = c.indexOf(x);
    if (c[i - 1]?.tagName === 'LABEL') return c[i - 1].textContent;
    if (x.tagName === 'TD') return x.closest('table')?.querySelectorAll('th')[i]?.textContent || k;
  }
  return k;
}
/** Reddedilen değer: alana eski değer geri yazılır, nedeni alanın adıyla bildirilir */
export function geriAl(el, eski, uyar, k = '') {
  const v = el.value, alan = alanAdi(el, k);
  el.value = String(eski ?? '');
  uyar?.(String(v).trim() === '' ? `${alan}: ${t('Alan boş bırakılamaz: değer girin (0 yazılabilir). Eski değer korundu.')}` : t('{alan}: "{v}" kabul edilmedi (sayı değil ya da alanın sınırları dışında). Eski değer korundu.', { alan, v }), true);
}
/** Düzenleyicinin üst sınır koymadığı ayarların olabilirlik aralığı: "sınır %1e12" denetimi hep uygun çıkarır (standart değeri değildir) */
const AYAR_ARALIK = { vufMax: [0, 100], Umin: [0, 200], Umax: [0, 200], Uop: [0, 200], tap: [-30, 30], inRatio: [0, 1000], pst: [0, 100], plt: [0, 100], dmax: [0, 100], dc: [0, 100], tmax: [0, 60], thetaVd: [-60, 250], thetaCut: [-60, 250] };
/**
 * Etüt ayarı alanı. Ayar düzenleyici (normalize…) olanaksız değeri varsayılana çevirir; varsayılan, kullanıcının önceki sınırından yumuşak
 * olabilir. Bu yüzden düzenleyicinin değiştireceği değer hiç yazılmaz: eski değer kalır ve bildirilir.
 * @param {HTMLInputElement} el @param {object} st saklanan ayarlar @param {object} o st ya da içindeki alt nesne @param {string} k alan
 * @param {(st: object) => object} duzenle @param {(ileti: string, hata: boolean) => void} [uyar] @returns {boolean} yazıldı mı
 */
export function ayarYaz(el, st, o, k, duzenle, uyar) {
  const bul = (x, y = []) => { if (x === o) return y; for (const [a, b] of Object.entries(x)) if (b && typeof b === 'object') { const r = bul(b, [...y, a]); if (r) return r; } return null; };
  const yol = bul(st), bos = el.value.trim() === '', v = bos ? null : sayi(el.value), vardi = k in o, eski = o[k];
  const [alt, ust] = AYAR_ARALIK[k] || [-1e6, 1e6];
  if (!bos && !(v != null && v >= alt && v <= ust)) { geriAl(el, eski, uyar, k); return false; }
  o[k] = v;
  if (!yol) return true;
  const son = yol.reduce((x, a) => x?.[a], duzenle(structuredClone(st)))?.[k] ?? null;
  if (son === v || (v != null && son === Math.round(v))) return true;
  if (vardi) o[k] = eski; else delete o[k];
  geriAl(el, eski, uyar, k);
  return false;
}

/** Sınır karşılaştırması → true | false | null (değer ya da sınır bilinmiyor). op: '≤' | '≥' */
export function sinir(value, op, limit, tol = 1e-9) {
  const a = value === Infinity || value === -Infinity ? value : sayi(value), b = sayi(limit);
  if (a == null || b == null) return null;
  return op === '≥' ? a >= b - tol : a <= b + tol;
}

/** Alt denetimlerden ({ok} nesneleri ya da true / false / null) genel karar. Boş liste: hiçbir şey denetlenmedi → null */
export function birlesik(checks) {
  const v = (checks || []).map((c) => (c && typeof c === 'object' ? c.ok : c));
  if (v.some((x) => x === false)) return false;
  return v.length && v.every((x) => x === true) ? true : null;
}

const METIN = { true: N_('uygun'), false: N_('uygun değil'), null: N_('kontrol edilemedi') };
const anahtar = (ok) => (ok === true ? 'true' : ok === false ? 'false' : 'null');
/** Karar metni: arayüz dili (out: belge çıktı dili) */
export function kararMetni(ok, { out = false } = {}) { return (out ? tOut : t)(METIN[anahtar(ok)]); }
/** Karar imi: ✓ / ✗ / ? */
export function kararImi(ok) { return ok === true ? '✓' : ok === false ? '✗' : '?'; }
