// VoltCAD — üç sonuçlu karar: uygun (true) · uygun değil (false) · kontrol edilemedi (null).
//
// İlke: eksik, boş, sonlu olmayan ya da olanaksız girdi "uygun" sonucu veremez. Bütün denetimler bu yardımcılarla birleştirilir:
//   sayi()    boş / null / sayı olmayan → null (JavaScript'te Number('') ve Number(null) 0'dır; `null >= 0` doğrudur)
//   sinir()   değer ya da sınır bilinmiyorsa null
//   birlesik() biri uygun değilse false; değilse biri bile denetlenemediyse (ya da hiç denetim yoksa) null; hepsi uygunsa true

import { N_, t, tOut, parseNum } from './i18n.js';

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

/** girilen() ile aynı, düz metin alanı için: sayı arayüz dilinin binlik / ondalık ayırıcısıyla okunur (en "1,000" = 1000) */
export function girilenMetin(el, eski, uyar) { const n = parseNum(el.value); return Number.isFinite(n) ? n : girilen(el, eski, uyar); }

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
