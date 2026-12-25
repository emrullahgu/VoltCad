// Üç sonuçlu denetim yargısı (ortak yardımcı) — saf mantık, DOM yok.
//   true  : denetim yapıldı ve sağlandı        → UYGUN
//   false : denetim yapıldı ve sağlanmadı      → UYGUN DEĞİL
//   null  : girdi eksik / geçersiz, yapılamadı → KONTROL EDİLEMEDİ (eksik girdinin adıyla)
// Boş alan 0 sayılmaz (+'' === 0 tuzağı); genel sonuç yalnız her denetim yapılıp sağlandıysa "uygun"dur.
// Belge: docs/features/denetim-yargisi.md
import { t, tOut, N_ } from './i18n.js';

/** Değer gerçekten girilmiş ve sonlu bir sayı mı ('' / boşluk / null / NaN / true → hayır) */
export const given = (v) => (typeof v === 'number' ? Number.isFinite(v) : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v));
/** Girilmiş ve sıfırdan büyükse sayı, değilse null */
export const posOf = (v) => (given(v) && +v > 0 ? +v : null);
/** Geçerli güç katsayısı (0 < cos φ ≤ 1) mı */
export const cosGiven = (v) => given(v) && +v > 0 && +v <= 1;

/** Yazılmış ama kullanılamayan değer: '' ve undefined (alan hiç yok) dışında, sayı değil ya da min'den küçük */
export const wrong = (v, min = 0) => v != null && v !== '' && !(given(v) && +v >= min);
/** AG gerilimi (IEC 60364: AC 1000 V'a kadar) */
export const lvVolt = (v) => given(v) && +v > 0 && +v <= 1000;

/**
 * Birden çok denetimin genel sonucu: biri sağlanmadıysa false; biri bile yapılamadıysa (ya da hiç denetim yoksa) null; yoksa true.
 * @param {(boolean|null|undefined)[]} list
 */
export function overall(list) {
  if (list.some((v) => v === false)) return false;
  return !list.length || list.some((v) => v !== true) ? null : true;
}

/**
 * Bir yönde bilinen (alt sınır) değerle yargı: eksik girdi varken bile sağlanmıyorsa kesin false, sağlanıyorsa null.
 * @param {boolean} pass @param {boolean} unknown eksik / kabul edilmiş girdi var mı
 */
export const judge = (pass, unknown = false) => (pass ? (unknown ? null : true) : false);

/** Yargı metni. T: çevirmen (arayüz: t, çıktı: tOut) */
export const verdictText = (v, T = t) => (v === true ? T(N_('UYGUN')) : v === false ? T(N_('UYGUN DEĞİL')) : T(N_('KONTROL EDİLEMEDİ')));
export const verdictTextOut = (v) => verdictText(v, tOut);
/** "KONTROL EDİLEMEDİ — eksik: L, cos φ" */
export const uncheckedText = (missing = [], T = t) => (missing.length ? T(N_('KONTROL EDİLEMEDİ — eksik ya da geçersiz: {list}'), { list: missing.join(', ') }) : verdictText(null, T));

/** Çizimde nesne, pano projesinde devre yok: denetim özeti "sorun yok" diyemez */
export const nothingToCheck = (doc, project) => !(doc?.items?.size > 0) && !(doc?.layouts || []).some((L) => (L?._doc?.order ?? L?.entities ?? []).length > 0) && !(project?.list || []).some((p) => (p.circuits || []).length);
export const emptyText = (T = t) => T(N_('Çizim ve pano projesi boş: denetlenecek bir şey yok'));
