// PANO penceresinde koruma cihazının geçirdiği enerji girdileri: enerji sınıfı (ecl: 1 | 2 | 3) ve I²t (A²s). Saf mantık, DOM yok.
// Kullanan yargı: src/net/withstand.js. Belge: docs/features/dimension.md
import { isMccbMain } from '../selectivity.js';
import { curveShown, mainCurveShown } from '../readmark.js';

/**
 * Yazılan I²t değeri → {v: A²s | null (boş)} | {err: 'unit' | 'num'}. Birim yazılmamış ve 1000'den küçük sayıda birim belirsizdir (üretici tabloları çoğu kez
 * kA²s verir): tahmin edilmez, sorulur.
 */
export function parseI2t(text) {
  const s = String(text ?? '').trim();
  if (!s) return { v: null };
  const m = /^(\d[\d.,\s]*?)\s*(k?)(A(?:²|2|\^2)\s*[.·]?\s*s)?$/i.exec(s);
  if (!m || (m[2] && !m[3])) return { err: 'num' };
  const n = m[1].replace(/\s/g, ''), grouped = /^[1-9]\d{0,2}([.,]\d{3})+$/.test(n);
  if (grouped && m[2]) return { err: 'unit' }; // "35.000 kA²s": 35 mi 35 000 mi belli değil
  const v = +(grouped ? n.replace(/[.,]/g, '') : n.replace(',', '.'));
  if (!(v > 0) || !Number.isFinite(v)) return { err: 'num' };
  return !m[3] && v < 1000 ? { err: 'unit' } : { v: Math.round(v * (m[2] ? 1000 : 1) * 1e6) / 1e6 };
}

/**
 * Panodaki B / C otomatların (devreler, tali pano çıkışları, ana şalter) BOŞ enerji sınıfı alanlarını doldurur; girilmiş değer değişmez.
 * @param {object} res computeProject sonucu · @param {object[]} list proje panoları
 * @returns {number} yazılan şalter sayısı
 */
export function fillEnergyClass(pn, res, list, ecl) {
  let n = 0;
  const put = (o, k) => { if (o && !o[k]) { o[k] = +ecl; n++; } };
  const bc = (kind, curve, In) => kind !== 'MCCB' && (curve === 'B' || curve === 'C') && !(In > 63); // 63 A üstünde ve D eğrisinde sınıf sınırı yoktur
  (res?.rows || []).forEach((r, i) => {
    const d = r.ownDev; if (d ? d.parametric.model !== 'MCB-60898' : r.mccb) return;
    if (!bc('', d?.device.curve ?? curveShown(r), r.InUsed)) return;
    put(r.virtual ? list.find((p) => p.name === String(r.no).slice(1) && p.parent === pn.name)?.feeder : pn.circuits[i], 'ecl');
  });
  if (bc(isMccbMain(pn, res?.main) ? 'MCCB' : '', mainCurveShown(pn), res?.main)) put(pn, 'mainEcl');
  return n;
}
