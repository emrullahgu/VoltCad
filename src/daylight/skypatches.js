// Gün ışığı — gök küresinin bölütlenmesi: Tregenza (145 parça) ve Reinhart MF n alt bölütlemesi (Dalga 4, dl-sky).
// Saf, DOM'suz; worker'da da çalışır. Belge: docs/features/daylight-sky.md
//
// Kaynaklar (yalnız yöntem; kod kopyalanmadı):
//  • Tregenza, P. R. (1987) "Subdivision of the sky hemisphere for luminance measurements", Lighting Research &
//    Technology 19(1):13–14 — 7 yükseklik bandı × 12°, bant başına 30/30/24/24/18/12/6 parça + zenit başlığı = 145.
//  • Reinhart, C. F., Walkenhorst, O. (2001) Energy and Buildings 33(7):683–697 ve Radiance reinhart.cal kavramı —
//    MF n: her Tregenza bandı n alt banda, her bant n kat azimut parçasına bölünür; bant yüksekliği 90°/(7n + 0,5),
//    zenit başlığı yarım bant. Parça sayısı 144·n² + 1 (MF1 = 145, MF2 = 577, MF4 = 2305; zeminle +1).
//
// Kurallar: açılar derece; azimut kuzeyden saat yönünde (doğu = 90°); yön vektörü x = doğu, y = kuzey, z = yukarı
// (src/pv/sun.js sunVector ile aynı). Parçalar ufuktan zenite bant bant, bant içinde kuzeyden başlayıp saat yönünde
// sıralanır; ilk parçanın merkezi azimut 0°'dadır. Bu sıralama Radiance genskyvec sırasıyla aynı olmayabilir
// (karşılaştırma dl-validation'da yapılır — doğrulanmalı). Zemin parçası istenirse EN SONA eklenir.

import { N_ } from '../i18n.js';
import { skyError } from './sky.js';

const D2R = Math.PI / 180;
/** Tregenza bantlarındaki parça sayıları (ufuktan yukarı) */
export const TREGENZA_ROW_COUNTS = Object.freeze([30, 30, 24, 24, 18, 12, 6]);
/** İzin verilen en büyük bölütleme katsayısı (MF12 = 20 737 parça) */
export const MAX_MF = 12;

/** MF n için gök parçası sayısı (zemin hariç) */
export function patchCount(mf = 1) {
  checkMf(mf);
  return 144 * mf * mf + 1;
}

function checkMf(mf) {
  if (!Number.isInteger(mf) || mf < 1 || mf > MAX_MF) throw skyError('sky/mf-range', N_('Bölütleme katsayısı (MF) 1–{max} arasında tam sayı olmalı: {mf}'), { max: MAX_MF, mf: String(mf) });
}

/** MF n bant yüksekliği [°] */
export const rowHeight = (mf = 1) => 90 / (7 * mf + 0.5);

/**
 * Reinhart MF n gök bölütlemesi.
 * @param {number} [mf=1] 1 = Tregenza 145 parça
 * @param {{ground?:boolean}} [opts] ground: sona tek zemin parçası ekle (yön aşağı, Ω = 2π, Ω·cos = π)
 * @returns {{mf:number, count:number, skyCount:number, groundIndex:number, rowHeight:number,
 *   rows:{altLo:number, altHi:number, n:number, start:number}[],
 *   alt:Float64Array, az:Float64Array, omega:Float64Array, omegaCos:Float64Array, dir:Float64Array}}
 *   alt/az: parça merkezi [°]; omega: katı açı [sr]; omegaCos: yatay düzleme izdüşümlü katı açı ∫cos Z dω [sr]
 *   (bant için kesin); dir: 3·count birim vektör. Diziler her çağrıda yeniden üretilir.
 */
export function reinhartPatches(mf = 1, { ground = false } = {}) {
  checkMf(mf);
  const h = rowHeight(mf);
  const skyCount = 144 * mf * mf + 1;
  const count = skyCount + (ground ? 1 : 0);
  const alt = new Float64Array(count), az = new Float64Array(count);
  const omega = new Float64Array(count), omegaCos = new Float64Array(count), dir = new Float64Array(3 * count);
  const rows = [];
  let k = 0;
  const put = (i, a, z, om, oc) => {
    alt[i] = a; az[i] = z; omega[i] = om; omegaCos[i] = oc;
    const e = a * D2R, b = z * D2R;
    dir[3 * i] = Math.cos(e) * Math.sin(b); dir[3 * i + 1] = Math.cos(e) * Math.cos(b); dir[3 * i + 2] = Math.sin(e);
  };
  for (let r = 0; r < 7 * mf; r++) {
    const altLo = r * h, altHi = (r + 1) * h;
    const n = mf * TREGENZA_ROW_COUNTS[Math.floor(r / mf)];
    const sLo = Math.sin(altLo * D2R), sHi = Math.sin(altHi * D2R);
    const om = (2 * Math.PI * (sHi - sLo)) / n;
    const oc = (Math.PI * (sHi * sHi - sLo * sLo)) / n;
    rows.push({ altLo, altHi, n, start: k });
    const ac = (altLo + altHi) / 2, dAz = 360 / n;
    for (let j = 0; j < n; j++) put(k++, ac, j * dAz, om, oc);
  }
  // zenit başlığı: yükseklik 7n·h … 90°
  const capLo = 7 * mf * h, sCap = Math.sin(capLo * D2R);
  rows.push({ altLo: capLo, altHi: 90, n: 1, start: k });
  put(k++, 90, 0, 2 * Math.PI * (1 - sCap), Math.PI * (1 - sCap * sCap));
  let groundIndex = -1;
  if (ground) {
    groundIndex = k;
    put(k++, -90, 0, 2 * Math.PI, Math.PI);
  }
  return { mf, count, skyCount, groundIndex, rowHeight: h, rows, alt, az, omega, omegaCos, dir };
}

/** Tregenza 145 parça (= reinhartPatches(1)) */
export const tregenzaPatches = (opts) => reinhartPatches(1, opts);

/**
 * Bir yönün düştüğü gök parçasının sırası.
 * @param {number} altDeg yükseklik [°] (< 0 → zemin: ground parçası varsa onun sırası, yoksa −1)
 * @param {number} azDeg azimut [°], kuzeyden saat yönünde
 * @param {number|{mf:number, groundIndex?:number}} [mfOrPatches=1]
 */
export function patchIndex(altDeg, azDeg, mfOrPatches = 1) {
  const mf = typeof mfOrPatches === 'number' ? mfOrPatches : mfOrPatches.mf;
  const groundIndex = typeof mfOrPatches === 'number' ? -1 : (mfOrPatches.groundIndex ?? -1);
  checkMf(mf);
  if (!Number.isFinite(altDeg) || !Number.isFinite(azDeg)) return -1;
  if (altDeg < 0) return groundIndex;
  const h = rowHeight(mf);
  const r = Math.floor(Math.min(altDeg, 90) / h);
  if (r >= 7 * mf) return 144 * mf * mf; // zenit başlığı
  let start = 0;
  for (let q = 0; q < r; q++) start += mf * TREGENZA_ROW_COUNTS[Math.floor(q / mf)];
  const n = mf * TREGENZA_ROW_COUNTS[Math.floor(r / mf)];
  const a = ((azDeg % 360) + 360) % 360;
  const j = Math.round(a / (360 / n)) % n;
  return start + j;
}
