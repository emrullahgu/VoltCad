// GES iklim zinciri — atmosfer dışı ışınım, berraklık indeksi ve Erbs ayrıştırması (Dalga 3, pvweather).
// Saf, DOM'suz. Belge: docs/features/pvweather.md
//
// Algoritmalar pvlib-python'dan (BSD-3-Clause, © pvlib python Developers, https://github.com/pvlib/pvlib-python)
// JavaScript'e taşınmıştır: pvlib.irradiance.get_extra_radiation (method='spencer'), clearness_index, erbs.
// Kaynak denklemler:
//  • Spencer, J. W. (1971) "Fourier series representation of the position of the sun", Search 2(5):172 — Dünya–Güneş
//    uzaklık düzeltmesi (R0/R)²; güneş sabiti 1366,1 W/m² (pvlib varsayılanı).
//  • Erbs, D. G., Klein, S. A., Duffie, J. A. (1982) "Estimation of the diffuse radiation fraction for hourly, daily and
//    monthly-average global radiation", Solar Energy 29(4):293–302 — saatlik yaygın oran Kd(kt) (denklem 1).
//  • Maxwell, E. L. (1987) DISC raporu (SERI/TR-215-3087) — berraklık indeksi için cos θz alt sınırı yaklaşımı (pvlib).
// Birimler: W/m², açılar derece.

const D2R = Math.PI / 180;
const cosd = (x) => Math.cos(x * D2R);

/** Güneş sabiti [W/m²] (pvlib get_extra_radiation varsayılanı) */
export const SOLAR_CONSTANT = 1366.1;

/**
 * Atmosfer dışı normal ışınım [W/m²], Spencer (1971) Fourier açılımı.
 * @param {number} doy yılın günü (1…366; kesirli olabilir)
 * @param {number} [solarConstant=1366.1]
 */
export function extraRadiation(doy, solarConstant = SOLAR_CONSTANT) {
  const B = (2 * Math.PI * (doy - 1)) / 365;
  const r = 1.00011 + 0.034221 * Math.cos(B) + 0.00128 * Math.sin(B) + 0.000719 * Math.cos(2 * B) + 0.000077 * Math.sin(2 * B);
  return solarConstant * r;
}

/** UTC milisaniye → yılın günü (1…366, tamsayı, UTC takvimine göre; pvlib DatetimeIndex.dayofyear eşdeğeri) */
export function dayOfYearUtc(ms) {
  const d = new Date(ms);
  return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1;
}

/**
 * Berraklık indeksi kt = GHI / (I0 · max(cos θz, minCos)), [0, maxKt] aralığına kırpılır.
 * @param {number} ghi @param {number} zenith [°] @param {number} dniExtra [W/m²]
 */
export function clearnessIndex(ghi, zenith, dniExtra, { minCosZenith = 0.065, maxClearnessIndex = 2 } = {}) {
  if (!Number.isFinite(ghi) || !Number.isFinite(zenith)) return NaN;
  const I0h = dniExtra * Math.max(cosd(zenith), minCosZenith);
  const kt = ghi / I0h;
  return Math.min(Math.max(kt, 0), maxClearnessIndex);
}

/** Erbs (1982) saatlik yaygın oran Kd(kt) */
export function erbsDiffuseFraction(kt) {
  if (!Number.isFinite(kt)) return NaN;
  if (kt <= 0.22) return 1 - 0.09 * kt;
  if (kt <= 0.8) return 0.9511 - 0.1604 * kt + 4.388 * kt ** 2 - 16.638 * kt ** 3 + 12.336 * kt ** 4;
  return 0.165;
}

/**
 * Erbs ayrıştırması: GHI → DNI + DHI.
 * Geçersiz durumlar (θz > maxZenith, GHI < 0, hesaplanan DNI < 0) pvlib'deki gibi DNI = 0, DHI = GHI verir.
 * @param {number} ghi @param {number} zenith [°] gerçek (kırılmasız) zenit önerilir
 * @param {number} doyOrDniExtra yılın günü (≤ 366) ya da doğrudan atmosfer dışı ışınım (> 366 ise W/m² sayılır)
 * @returns {{dni:number, dhi:number, kt:number}}
 */
export function erbs(ghi, zenith, doyOrDniExtra, { minCosZenith = 0.065, maxZenith = 87 } = {}) {
  const I0 = doyOrDniExtra > 366 ? doyOrDniExtra : extraRadiation(doyOrDniExtra);
  const kt = clearnessIndex(ghi, zenith, I0, { minCosZenith });
  if (!Number.isFinite(kt)) return { dni: NaN, dhi: NaN, kt: NaN };
  const df = erbsDiffuseFraction(kt);
  let dhi = df * ghi;
  let dni = (ghi - dhi) / cosd(zenith);
  if (zenith > maxZenith || ghi < 0 || dni < 0 || !Number.isFinite(dni)) { dni = 0; dhi = ghi; }
  return { dni, dhi, kt };
}

/**
 * Seri sürümü.
 * @param {ArrayLike<number>} ghi @param {ArrayLike<number>} zenith @param {ArrayLike<number>} t UTC ms (yılın günü için)
 * @returns {{dni:Float64Array, dhi:Float64Array, kt:Float64Array}}
 */
export function erbsSeries(ghi, zenith, t, opts = {}) {
  const n = ghi.length;
  const dni = new Float64Array(n), dhi = new Float64Array(n), kt = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = erbs(ghi[i], zenith[i], extraRadiation(dayOfYearUtc(t[i])), opts);
    dni[i] = r.dni; dhi[i] = r.dhi; kt[i] = r.kt;
  }
  return { dni, dhi, kt };
}

/**
 * Bileşen kapanışı: GHI = DNI·cos θz + DHI. Eksik tek bileşeni diğer ikisinden tamamlar.
 * @returns {{ghi:number, dni:number, dhi:number}}
 */
export function closure({ ghi = NaN, dni = NaN, dhi = NaN }, zenith) {
  const cz = Math.max(cosd(zenith), 0);
  if (!Number.isFinite(ghi) && Number.isFinite(dni) && Number.isFinite(dhi)) ghi = dni * cz + dhi;
  else if (!Number.isFinite(dhi) && Number.isFinite(ghi) && Number.isFinite(dni)) dhi = Math.max(ghi - dni * cz, 0);
  else if (!Number.isFinite(dni) && Number.isFinite(ghi) && Number.isFinite(dhi)) dni = cz > 0.065 ? Math.max((ghi - dhi) / cz, 0) : 0;
  return { ghi, dni, dhi };
}
