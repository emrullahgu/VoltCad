// GES iklim zinciri — eğik düzlem (POA) ışınımı: izotropik, Hay-Davies ve Perez 1990 transpozisyonu, zemin yansıması,
// ufuk maskesi ve IAM (Dalga 3, pvweather). Saf, DOM'suz. Belge: docs/features/pvweather.md
//
// pvlib-python (BSD-3-Clause, © pvlib python Developers, https://github.com/pvlib/pvlib-python) pvlib.irradiance
// (aoi_projection, aoi, isotropic, haydavies, perez, get_ground_diffuse, poa_components, get_total_irradiance) ve
// pvlib.atmosphere.get_relative_airmass (kastenyoung1989) işlevlerinden JavaScript'e taşınmıştır.
// Kaynak denklemler:
//  • Liu, B., Jordan, R. (1963) Solar Energy 7:53–74 — izotropik gök: Id = DHI·(1 + cos β)/2; zemin: GHI·ρ·(1 − cos β)/2.
//  • Hay, J. E., Davies, J. A. (1980) "Calculation of the solar radiation incident on an inclined surface", Proc. First
//    Canadian Solar Radiation Data Workshop, 59–72 — anizotropi indeksi Ai = DNI/I0; Id = DHI·[Ai·Rb + (1 − Ai)(1 + cos β)/2].
//  • Perez, R., Ineichen, P., Seals, R., Michalsky, J., Stewart, R. (1990) "Modeling daylight availability and irradiance
//    components from direct and global irradiance", Solar Energy 44(5):271–289 — denklem 9 (ε), 10 (Δ), tablo 6
//    ("all sites composite") F1/F2 katsayıları; Perez ve ark. (1987) Solar Energy 39(3):221–231 — a/b oranı (b ≥ cos 85°).
//  • Kasten, F., Young, A. T. (1989) "Revised optical air mass tables and approximation formula", Applied Optics 28(22):4735.
// Kurallar: açılar derece; yüzey azimutu kuzeyden saat yönünde (güneye bakan = 180°), eğim yataydan.
// pvlib'den bilinçli sapma: Perez'de hava kütlesi tanımsızken (θz ≥ 90°) DHI > 0 ise pvlib 0 verir; burada izotropik
// değere düşülür (EPW saat ortası güneş batmış ama saat toplamında yaygın ışınım var) — bkz. opts.perezNightIsotropic.

import { sunPosition } from './sun.js';
import { extraRadiation, dayOfYearUtc, erbs, closure } from './decomp.js';
import { beamVisible, skyViewFactor } from './horizon.js';
import { iamFunction, iamDiffuseIntegrated, iamMartinRuizDiffuse } from './iam.js';

import { alanDenetimi } from '../karar.js';
import { t } from '../i18n.js';
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const cosd = (x) => Math.cos(x * D2R), sind = (x) => Math.sin(x * D2R);

/** cos(AOI): düzlem normali ile güneş vektörünün iç çarpımı, [−1, 1] */
export function aoiProjection(tilt, surfAz, zenith, azimuth) {
  const p = cosd(tilt) * cosd(zenith) + sind(tilt) * sind(zenith) * cosd(azimuth - surfAz);
  return Math.max(-1, Math.min(1, p));
}
/** Geliş açısı [°] */
export const aoi = (tilt, surfAz, zenith, azimuth) => Math.acos(aoiProjection(tilt, surfAz, zenith, azimuth)) * R2D;

/**
 * Göreli hava kütlesi (deniz seviyesi). θz > 90° → NaN.
 * @param {number} zenith [°] (görünür zenit önerilir) @param {'kastenyoung1989'|'kasten1966'|'simple'} [model]
 */
export function airmassRelative(zenith, model = 'kastenyoung1989') {
  if (!Number.isFinite(zenith) || zenith > 90) return NaN;
  if (model === 'simple') return 1 / cosd(zenith);
  if (model === 'kasten1966') return 1 / (cosd(zenith) + 0.15 * (93.885 - zenith) ** -1.253);
  return 1 / (cosd(zenith) + 0.50572 * (96.07995 - zenith) ** -1.6364);
}

/** İzotropik gök yaygını */
export const isotropic = (tilt, dhi) => dhi * (1 + cosd(tilt)) * 0.5;

/** Zemin yansıması */
export const groundDiffuse = (tilt, ghi, albedo = 0.25) => ghi * albedo * (1 - cosd(tilt)) * 0.5;

/** pvlib get_ground_diffuse surface_type albedo tablosu (genel literatür değerleri) */
export const SURFACE_ALBEDO = Object.freeze({
  urban: 0.18, grass: 0.2, fresh_grass: 0.26, soil: 0.17, sand: 0.4, snow: 0.65, fresh_snow: 0.75, asphalt: 0.12,
  concrete: 0.3, aluminum: 0.85, copper: 0.74, fresh_steel: 0.35, dirty_steel: 0.08, sea: 0.06,
});

/**
 * Hay-Davies gök yaygını.
 * @returns {number|{sky_diffuse:number, isotropic:number, circumsolar:number, horizon:number}}
 */
export function haydavies(tilt, surfAz, dhi, dni, dniExtra, zenith, azimuth, { returnComponents = false, beamVisible: vis = true } = {}) {
  const cosTt = Math.max(aoiProjection(tilt, surfAz, zenith, azimuth), 0);
  const cosZ = cosd(zenith);
  const Rb = cosTt / Math.max(cosZ, 0.01745);
  const AI = dni / dniExtra;
  const iso = Math.max(dhi * (1 - AI) * (1 + cosd(tilt)) * 0.5, 0);
  const circ = vis ? Math.max(dhi * AI * Rb, 0) : 0;
  const sky = iso + circ;
  return returnComponents ? { sky_diffuse: sky, isotropic: iso, circumsolar: circ, horizon: 0 } : sky;
}

/**
 * Perez 1990 "all sites composite" F1/F2 katsayıları (Perez ve ark. 1990, tablo 6; yayımlanan 3 ondalıklı değerler —
 * pvlib-python irradiance.perez 'allsitescomposite1990' kümesiyle aynı). Satır = ε kutusu 1…8;
 * sütunlar [f11, f12, f13] ve [f21, f22, f23]; F1 = f11 + f12·Δ + f13·θz(rad).
 */
export const PEREZ_COEFFS = Object.freeze({
  allsitescomposite1990: Object.freeze({
    F1: [[-0.008, 0.588, -0.062], [0.130, 0.683, -0.151], [0.330, 0.487, -0.221], [0.568, 0.187, -0.295],
      [0.873, -0.392, -0.362], [1.132, -1.237, -0.412], [1.060, -1.600, -0.359], [0.678, -0.327, -0.250]],
    F2: [[-0.060, 0.072, -0.022], [-0.019, 0.066, -0.029], [0.055, -0.064, -0.026], [0.109, -0.152, -0.014],
      [0.226, -0.462, 0.001], [0.288, -0.823, 0.056], [0.264, -1.127, 0.131], [0.156, -1.377, 0.251]],
  }),
});
/** ε kutu sınırları (Perez 1990 tablo 1): [1, 1,065), [1,065, 1,23) … [6,2, ∞) — alt sınır dahil, üst sınır hariç */
export const PEREZ_EPS_BINS = Object.freeze([1.065, 1.23, 1.5, 1.95, 2.8, 4.5, 6.2]);

export function perezBin(eps) {
  if (!Number.isFinite(eps)) return 0;
  let k = 0;
  while (k < PEREZ_EPS_BINS.length && eps >= PEREZ_EPS_BINS[k]) k++;
  return k;
}

/**
 * Perez 1990 gök yaygını.
 * @param {number} airmass göreli hava kütlesi (pvlib: görünür zenitle Kasten-Young)
 * @param {{returnComponents?:boolean, coeffs?:string|{F1:number[][],F2:number[][]}, beamVisible?:boolean, perezNightIsotropic?:boolean}} [opts]
 */
export function perez(tilt, surfAz, dhi, dni, dniExtra, zenith, azimuth, airmass, opts = {}) {
  const { returnComponents = false, coeffs = 'allsitescomposite1990', beamVisible: vis = true, perezNightIsotropic = true } = opts;
  const C = typeof coeffs === 'string' ? PEREZ_COEFFS[coeffs] : coeffs;
  if (!C) throw new Error(t('Bilinmeyen Perez katsayı kümesi: {coeffs}', { coeffs }));
  const pack = (sky, iso, circ, hor) => (returnComponents ? { sky_diffuse: sky, isotropic: iso, circumsolar: circ, horizon: hor } : sky);
  if (!Number.isFinite(dhi) || !Number.isFinite(dni)) return pack(NaN, NaN, NaN, NaN);
  if (!Number.isFinite(airmass)) {
    const iso = perezNightIsotropic && dhi > 0 ? isotropic(tilt, dhi) : 0;
    return pack(iso, iso, 0, 0);
  }
  const kappa = 1.041; // θz radyan (Perez 1990 denklem 9)
  const z = zenith * D2R;
  const delta = (dhi * airmass) / dniExtra;
  const eps = dhi > 0 ? ((dhi + dni) / dhi + kappa * z ** 3) / (1 + kappa * z ** 3) : NaN;
  const k = perezBin(eps);
  const f1 = C.F1[k], f2 = C.F2[k];
  const F1 = Math.max(f1[0] + f1[1] * delta + f1[2] * z, 0);
  const F2 = f2[0] + f2[1] * delta + f2[2] * z;
  const A = Math.max(aoiProjection(tilt, surfAz, zenith, azimuth), 0);
  const B = Math.max(cosd(zenith), cosd(85));
  const t1 = 0.5 * (1 - F1) * (1 + cosd(tilt));
  const t2 = vis ? (F1 * A) / B : 0;
  const t3 = F2 * sind(tilt);
  const sky = Math.max(dhi * (t1 + t2 + t3), 0);
  if (!returnComponents) return sky;
  // bileşenler (pvlib return_components): izotropik, çevre-güneş, ufuk bandı; toplam ≤ 0 ise hepsi 0
  const raw = dhi * (t1 + t2 + t3);
  let iso = dhi * t1, circ = dhi * t2, hor = dhi * t3;
  if (raw <= 0) { iso = 0; circ = 0; hor = 0; }
  return { sky_diffuse: sky, isotropic: iso, circumsolar: circ, horizon: hor };
}

/** POA bileşenleri (pvlib poa_components): direkt = DNI·max(cos AOI, 0) */
export function poaComponents(aoiDeg, dni, skyDiffuse, groundDiff) {
  const direct = Math.max(dni * cosd(aoiDeg), 0);
  const diffuse = skyDiffuse + groundDiff;
  return { poa_global: direct + diffuse, poa_direct: direct, poa_diffuse: diffuse, poa_sky_diffuse: skyDiffuse, poa_ground_diffuse: groundDiff };
}

/**
 * Tek zaman adımı için toplam POA.
 * @param {object} p
 * @param {number} p.tilt @param {number} p.surfAz @param {number} p.zenith görünür zenit @param {number} p.azimuth güneş azimutu
 * @param {number} p.ghi @param {number} p.dni @param {number} p.dhi
 * @param {number} [p.dniExtra] verilmezse p.doy'dan Spencer @param {number} [p.doy]
 * @param {number} [p.airmass] verilmezse Kasten-Young (görünür zenit)
 * @param {number} [p.albedo=0.25] @param {'isotropic'|'haydavies'|'perez'} [p.model='perez']
 * @param {object|null} [p.horizon] ufuk profili; güneş arkasındaysa direkt + çevre-güneş = 0
 * @param {number} [p.elevation] ufuk denetimi için güneş yüksekliği (verilmezse 90 − zenit)
 * @param {number} [p.svf=1] izotropik gök yaygınına uygulanacak gök görüş faktörü
 * @param {{direct:(a:number)=>number, sky:number, ground:number}|null} [p.iam] hazır IAM (bkz. makeIam)
 */
export function totalIrradiance(p) {
  const { tilt, surfAz, zenith, azimuth, model = 'perez', albedo = 0.25, horizon = null, svf = 1, iam = null } = p;
  let { ghi, dni, dhi } = p;
  const dniExtra = Number.isFinite(p.dniExtra) ? p.dniExtra : extraRadiation(Number.isFinite(p.doy) ? p.doy : 1);
  const elev = Number.isFinite(p.elevation) ? p.elevation : 90 - zenith;
  const vis = zenith < 90 && (!horizon || beamVisible(horizon, elev, azimuth));
  const dniEff = vis ? dni : 0;
  const ang = aoi(tilt, surfAz, zenith, azimuth);
  let comp;
  if (model === 'isotropic') { const i = isotropic(tilt, dhi); comp = { sky_diffuse: i, isotropic: i, circumsolar: 0, horizon: 0 }; }
  else if (model === 'haydavies') comp = haydavies(tilt, surfAz, dhi, dni, dniExtra, zenith, azimuth, { returnComponents: true, beamVisible: vis });
  else if (model === 'perez') {
    const am = Number.isFinite(p.airmass) || p.airmass === null ? p.airmass : airmassRelative(zenith);
    comp = perez(tilt, surfAz, dhi, dni, dniExtra, zenith, azimuth, am ?? NaN, { returnComponents: true, beamVisible: vis, coeffs: p.coeffs, perezNightIsotropic: p.perezNightIsotropic !== false });
  } else throw new Error(`Bilinmeyen transpozisyon modeli: ${model}`);
  if (svf !== 1 && Number.isFinite(svf)) {
    const lost = comp.isotropic * (1 - svf);
    comp = { ...comp, isotropic: comp.isotropic - lost, sky_diffuse: comp.sky_diffuse - lost };
  }
  const gnd = groundDiffuse(tilt, ghi, albedo);
  const out = { ...poaComponents(ang, dniEff, comp.sky_diffuse, gnd), aoi: ang, poa_isotropic: comp.isotropic, poa_circumsolar: comp.circumsolar, poa_horizon: comp.horizon, beam_visible: vis };
  if (iam) {
    const fd = ang < 90 ? iam.direct(ang) : 0;
    // çevre-güneş bileşeni direkt gibi AOI ile, kalan gök yaygını gök IAM'iyle (pvlib/PVsyst yaygın yaklaşımı)
    out.iam_direct = fd;
    out.poa_effective = out.poa_direct * fd + comp.circumsolar * fd + (comp.sky_diffuse - comp.circumsolar) * iam.sky + gnd * iam.ground;
  } else out.poa_effective = out.poa_global;
  return out;
}

/**
 * IAM yardımcı paketi: direkt işlev + eğime göre gök/zemin yaygın IAM'i.
 * @param {'ashrae'|'martin_ruiz'|'physical'|'none'} model @param {object} params @param {number} tilt
 */
export function makeIam(model, params = {}, tilt = 0) {
  if (!model || model === 'none') return null;
  const direct = iamFunction(model, params);
  let d;
  if (String(model).toLowerCase().replace('-', '_') === 'martin_ruiz') d = iamMartinRuizDiffuse(tilt, params.a_r ?? 0.16);
  else d = iamDiffuseIntegrated(direct, tilt, 60);
  return { model, params, direct, sky: d.sky, ground: d.ground };
}

/**
 * Güneş konumları serisi (weather.t UTC ms anlarında).
 * @returns {{zenith:Float64Array, azimuth:Float64Array, elevation:Float64Array, zenithTrue:Float64Array}}
 */
export function solarPositions(w, opts = {}) {
  const { lat, lon } = w.meta || {};
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error(t('İklim verisinde enlem/boylam yok'));
  const n = w.n, zenith = new Float64Array(n), azimuth = new Float64Array(n), elevation = new Float64Array(n), zenithTrue = new Float64Array(n);
  const press = w.pressure;
  for (let i = 0; i < n; i++) {
    const pr = press && Number.isFinite(press[i]) ? press[i] : 1010;
    const ta = w.tAir && Number.isFinite(w.tAir[i]) ? w.tAir[i] : 12;
    const s = sunPosition(w.t[i], lat, lon, { algorithm: opts.algorithm, pressure: pr, temperature: ta });
    zenith[i] = s.zenith; azimuth[i] = s.azimuth; elevation[i] = s.elevation; zenithTrue[i] = s.zenithTrue;
  }
  return { zenith, azimuth, elevation, zenithTrue };
}

/**
 * Eksik bileşenleri tamamlar: GHI varsa ve DNI/DHI ikisi de yoksa Erbs; tek bileşen eksikse kapanış denklemi.
 * Girdi değiştirilmez; yeni dizilerle kopya döner. filled: tamamlanan adım sayıları.
 */
export function completeComponents(w, sun = null, { decomposition = 'erbs', force = false } = {}) {
  const sp = sun || solarPositions(w);
  const n = w.n;
  const ghi = Float64Array.from(w.ghi || new Float64Array(n).fill(NaN));
  const dni = Float64Array.from(w.dni || new Float64Array(n).fill(NaN));
  const dhi = Float64Array.from(w.dhi || new Float64Array(n).fill(NaN));
  const filled = { dni: 0, dhi: 0, ghi: 0 };
  for (let i = 0; i < n; i++) {
    const z = sp.zenith[i];
    const hasG = Number.isFinite(ghi[i]), hasB = Number.isFinite(dni[i]), hasD = Number.isFinite(dhi[i]);
    if (hasG && (force || (!hasB && !hasD))) {
      if (decomposition !== 'erbs') throw new Error(t('Bilinmeyen ayrıştırma modeli: {decomposition}', { decomposition }));
      const r = erbs(ghi[i], sp.zenithTrue ? sp.zenithTrue[i] : z, extraRadiation(dayOfYearUtc(w.t[i])));
      dni[i] = r.dni; dhi[i] = r.dhi; filled.dni++; filled.dhi++;
    } else if (!(hasG && hasB && hasD)) {
      const c = closure({ ghi: ghi[i], dni: dni[i], dhi: dhi[i] }, z);
      if (!hasG && Number.isFinite(c.ghi)) filled.ghi++;
      if (!hasB && Number.isFinite(c.dni)) filled.dni++;
      if (!hasD && Number.isFinite(c.dhi)) filled.dhi++;
      ghi[i] = c.ghi; dni[i] = c.dni; dhi[i] = c.dhi;
    }
  }
  return { ...w, ghi, dni, dhi, filled };
}

/** Düzlem alanları: boş eğim 0° (yatay), eksi albedo 0,2 sayılmaz; olanaksız değer alanın adıyla hata verir */
export function planeCheck(p) {
  const bad = alanDenetimi([[p.tilt, t('Eğim β [°]'), 0, 180], [p.surfAz, t('Yüzey azimutu [°] (güney 180)'), -360, 360], [Array.isArray(p.albedo) ? undefined : p.albedo, 'Albedo ρ', 0, 1]]);
  if (bad.length) throw new Error(bad.join('; '));
}

/**
 * İklim serisinden POA serisi.
 * @param {object} w parseWeather() çıktısı
 * @param {{tilt:number, surfAz:number, model?:string, albedo?:number, useWeatherAlbedo?:boolean, horizon?:object|null,
 *          horizonDiffuse?:boolean, iam?:{model:string, params?:object}|null, decomposition?:string, sun?:object}} o
 * @returns {{n, t, poa_global, poa_direct, poa_sky_diffuse, poa_ground_diffuse, poa_effective, aoi, beamVisible:Uint8Array,
 *           zenith, azimuth, elevation, sums:{H_ghi, H_poa, H_poa_direct, H_poa_diffuse, H_poa_effective, horizonLoss}, filled}}
 *   toplamlar kWh/m² (adım süresiyle çarpılmış)
 */
export function poaSeries(w, o) {
  const tilt = +o.tilt, surfAz = +o.surfAz;
  if (!Number.isFinite(tilt) || !Number.isFinite(surfAz)) throw new Error(t('Eğim ve yüzey azimutu gerekli'));
  planeCheck(o);
  const sun = o.sun || solarPositions(w);
  const wc = completeComponents(w, sun, { decomposition: o.decomposition || 'erbs' });
  const n = w.n, model = o.model || 'perez';
  const svf = o.horizon && o.horizonDiffuse ? skyViewFactor(o.horizon) : 1;
  const iam = o.iam ? makeIam(o.iam.model, o.iam.params || {}, tilt) : null;
  const A = () => new Float64Array(n);
  const r = { n, t: w.t, poa_global: A(), poa_direct: A(), poa_sky_diffuse: A(), poa_ground_diffuse: A(), poa_effective: A(), aoi: A(), beamVisible: new Uint8Array(n), zenith: sun.zenith, azimuth: sun.azimuth, elevation: sun.elevation, filled: wc.filled, svf, iam: iam ? { model: iam.model, sky: iam.sky, ground: iam.ground } : null };
  const hStep = (w.stepMin || 60) / 60 / 1000;
  const sums = { H_ghi: 0, H_poa: 0, H_poa_direct: 0, H_poa_diffuse: 0, H_poa_effective: 0, horizonLoss: 0 };
  for (let i = 0; i < n; i++) {
    const ghi = wc.ghi[i], dni = wc.dni[i], dhi = wc.dhi[i];
    if (!Number.isFinite(ghi) || !Number.isFinite(dni) || !Number.isFinite(dhi)) { for (const k of ['poa_global', 'poa_direct', 'poa_sky_diffuse', 'poa_ground_diffuse', 'poa_effective', 'aoi']) r[k][i] = NaN; continue; }
    const alb = o.useWeatherAlbedo !== false && w.albedo && Number.isFinite(w.albedo[i]) && w.albedo[i] > 0 && w.albedo[i] < 1 ? w.albedo[i] : (o.albedo ?? 0.2);
    const base = { tilt, surfAz, zenith: sun.zenith[i], azimuth: sun.azimuth[i], elevation: sun.elevation[i], ghi, dni, dhi, doy: dayOfYearUtc(w.t[i]), albedo: alb, model, svf, iam, coeffs: o.coeffs };
    const x = totalIrradiance({ ...base, horizon: o.horizon || null });
    r.poa_global[i] = x.poa_global; r.poa_direct[i] = x.poa_direct; r.poa_sky_diffuse[i] = x.poa_sky_diffuse; r.poa_ground_diffuse[i] = x.poa_ground_diffuse;
    r.poa_effective[i] = x.poa_effective; r.aoi[i] = x.aoi; r.beamVisible[i] = x.beam_visible ? 1 : 0;
    sums.H_ghi += ghi * hStep; sums.H_poa += x.poa_global * hStep; sums.H_poa_direct += x.poa_direct * hStep; sums.H_poa_diffuse += (x.poa_sky_diffuse + x.poa_ground_diffuse) * hStep; sums.H_poa_effective += x.poa_effective * hStep;
    if (o.horizon && ((sun.zenith[i] < 90 && !x.beam_visible) || svf !== 1)) {
      const free = totalIrradiance({ ...base, horizon: null, svf: 1 });
      sums.horizonLoss += (free.poa_global - x.poa_global) * hStep;
    }
  }
  r.sums = sums;
  return r;
}
