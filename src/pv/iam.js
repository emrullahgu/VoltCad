// GES iklim zinciri — geliş açısı değiştiricisi (IAM) (Dalga 3, pvweather). Saf, DOM'suz.
// Belge: docs/features/pvweather.md
//
// pvlib-python (BSD-3-Clause, © pvlib python Developers) pvlib.iam modülünden JavaScript'e taşınmıştır:
// ashrae, martin_ruiz, martin_ruiz_diffuse, physical; yaygın ışınım için sayısal yarıküre integrali (marion_integrate fikri).
// Kaynak denklemler:
//  • ASHRAE: Souka, A. F., Safwat, H. H. (1966) "Determination of the optimum orientations for the double exposure flat-plate
//    collector and its reflections", Solar Energy 10:170–174; ASHRAE Standard 93-77. IAM = 1 − b0·(1/cos θ − 1), b0 = 0,05.
//  • Martin, N., Ruiz, J. M. (2001) "Calculation of the PV modules angular losses under field conditions by means of an
//    analytical model", Solar Energy Materials & Solar Cells 70:25–38 — denklem 3 (direkt), 4–5 (yaygın, c1 = 4/(3π)).
//  • Fizik tabanlı: De Soto, W., Klein, S., Beckman, W. (2006) Solar Energy 80(1):78–88 — Fresnel yansıması + Bouguer soğurması.
//  • Yaygın IAM integrali: Marion, B. (2017) "Numerical method for angle-of-incidence correction factors for diffuse
//    radiation incident photovoltaic modules", Solar Energy 147:344–348.
// Açılar derece. θ = geliş açısı (AOI); |θ| ≥ 90° → IAM = 0.
import { t } from '../i18n.js';

const D2R = Math.PI / 180;

/** ASHRAE IAM. b: 0,05 tipik (cam yüzey) */
export function iamAshrae(aoi, b = 0.05) {
  if (!Number.isFinite(aoi)) return NaN;
  if (Math.abs(aoi) >= 90) return 0;
  return Math.max(0, 1 - b * (1 / Math.cos(aoi * D2R) - 1));
}

/** Martin-Ruiz IAM (direkt). a_r: açısal kayıp katsayısı, 0,16 tipik */
export function iamMartinRuiz(aoi, a_r = 0.16) {
  if (!Number.isFinite(aoi)) return NaN;
  if (!(a_r > 0)) throw new Error(t('Martin-Ruiz a_r > 0 olmalı'));
  if (Math.abs(aoi) >= 90) return 0;
  return (1 - Math.exp(-Math.cos(aoi * D2R) / a_r)) / (1 - Math.exp(-1 / a_r));
}

/**
 * Fizik tabanlı IAM (Fresnel s/p ortalaması + cam içinde soğurma), normal gelişe göre normalize.
 * @param {number} aoi @param {number} [n=1.526] kırılma indisi @param {number} [K=4] sönüm katsayısı [1/m] @param {number} [L=0.002] cam kalınlığı [m]
 */
export function iamPhysical(aoi, n = 1.526, K = 4, L = 0.002) {
  if (!Number.isFinite(aoi)) return NaN;
  if (Math.abs(aoi) >= 90) return 0;
  const tau = (th) => {
    const c = Math.cos(th * D2R), s = Math.sin(th * D2R);
    const sr = s / n, cr = Math.sqrt(1 - sr * sr);
    const rs = ((c - n * cr) / (c + n * cr)) ** 2;
    const rp = ((cr - n * c) / (cr + n * c)) ** 2;
    const att = Math.exp(-K * L / cr);
    return 0.5 * ((1 - rs) + (1 - rp)) * att;
  };
  return Math.max(0, tau(aoi) / tau(0));
}

/** Model adıyla IAM işlevi üretir: 'ashrae' | 'martin_ruiz' | 'physical' | 'none' */
export function iamFunction(model = 'ashrae', params = {}) {
  switch (String(model).toLowerCase()) {
    case 'none': case 'yok': return () => 1;
    case 'ashrae': { const b = params.b ?? 0.05; return (a) => iamAshrae(a, b); }
    case 'martin_ruiz': case 'martinruiz': case 'martin-ruiz': { const ar = params.a_r ?? 0.16; return (a) => iamMartinRuiz(a, ar); }
    case 'physical': case 'fizik': { const { n = 1.526, K = 4, L = 0.002 } = params; return (a) => iamPhysical(a, n, K, L); }
    default: throw new Error(`Bilinmeyen IAM modeli: ${model}`);
  }
}

/**
 * Martin-Ruiz yaygın IAM (gök ve zemin), kapalı biçim (Martin & Ruiz 2001, denklem 4–5).
 * c2 verilmezse 0,5·a_r − 0,154 (makalenin önerisi).
 * @returns {{sky:number, ground:number}}
 */
export function iamMartinRuizDiffuse(tilt, a_r = 0.16, c1 = 4 / (3 * Math.PI), c2 = null) {
  if (c2 == null) c2 = 0.5 * a_r - 0.154;
  const b = Math.min(Math.max(tilt, 0), 180) * D2R;
  const sb = Math.sin(b), cb = Math.cos(b);
  const tSky = sb + (Math.PI - b - sb) / (1 + cb);
  // zemin terimi β → 0'da 0/0: limit 0
  const tGnd = b < 1e-6 ? 0 : sb + (b - sb) / (1 - cb);
  const f = (t) => 1 - Math.exp(-(c1 + c2 * t) * t / a_r);
  return { sky: Math.max(0, f(tSky)), ground: Math.max(0, f(tGnd)) };
}

/**
 * Herhangi bir IAM işlevi için izotropik gök ve zemin yaygın IAM'i — sayısal yarıküre integrali (Marion 2017 yaklaşımı):
 * IAM_d = ∫ IAM(θ)·cos θ dΩ / ∫ cos θ dΩ, modülün önündeki yarıküre gök (z > 0) ve zemin (z < 0) bölgelerine ayrılarak.
 * @param {(aoi:number)=>number} fn @param {number} tilt [°] @param {number} [nTheta=90]
 * @returns {{sky:number, ground:number}}
 */
export function iamDiffuseIntegrated(fn, tilt, nTheta = 90) {
  const b = tilt * D2R, sb = Math.sin(b), cb = Math.cos(b);
  const nPhi = nTheta * 2;
  let wS = 0, iS = 0, wG = 0, iG = 0;
  for (let i = 0; i < nTheta; i++) {
    const th = ((i + 0.5) / nTheta) * (Math.PI / 2);
    const st = Math.sin(th), ct = Math.cos(th);
    const iam = fn(th / D2R);
    const w0 = ct * st * (Math.PI / 2 / nTheta) * (2 * Math.PI / nPhi);
    for (let j = 0; j < nPhi; j++) {
      const ph = ((j + 0.5) / nPhi) * 2 * Math.PI;
      // modül çerçevesinde yön: x yatay, y eğim yukarı, z normal; dünya düşey bileşeni:
      const z = st * Math.sin(ph) * sb + ct * cb;
      if (z >= 0) { wS += w0; iS += w0 * iam; } else { wG += w0; iG += w0 * iam; }
    }
  }
  return { sky: wS > 0 ? iS / wS : 0, ground: wG > 0 ? iG / wG : 0 };
}
