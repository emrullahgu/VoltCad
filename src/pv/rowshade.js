// FV sıra aralığı, GCR ve sıradan sıraya gölge (Dalga 2e-8): saf, DOM'suz. Belge: docs/features/pvlayout.md
// Geometri yeniden türetilmiştir (2B profil düzlemi; sonsuz uzun sıralar, düz ve aynı kotta zemin):
//   L   : eğim yönündeki masa derinliği (modül + aralıklar, eğik uzunluk) [m]
//   β   : eğim açısı; γ: dizi azimutu (masanın baktığı yön, K = 0° saat yönünde; güney = 180°)
//   αs, γs: güneş yükseltisi ve azimutu
//   Profil açısı (dizi azimutuna dik düzlemdeki görünür yükselti): tan αp = tan αs / cos(γs − γ)
//   Ön sıranın üst kenarının (yükseklik L·sinβ) gölgesi arka sıranın tabanına ulaşmıyorsa gölge yoktur:
//     d ≥ L·cosβ + L·sinβ / tan αp  =  L·cosβ + L·sinβ·cos(γs − γ) / tan αs        (sıra aralığı = adım, önden öne)
//   Gölgeli oran (arka masanın eğik derinliğinin alttan gölgelenen kesri):
//     fs = clamp(1 − d·sin αp / (L·sin(αp + β)), 0, 1)
//   Sınır açısı (güneşin bu profil açısının altında kalması gölge demektir):
//     tan α_lim = L·sinβ / (d − L·cosβ)
//   GCR (zemin kaplama oranı) = L / d
// Ölçüt: kış gündönümünde (kuzey yarıkürede 21 Aralık) gerçek güneş saatiyle seçilen aralıkta (ör. 10:00–14:00) gölge olmaması.
// Bu yaklaşım yaygın mühendislik pratiğidir; bir standart maddesine dayanmaz (bağlayıcı bir eşik yoktur — proje kararı).
import { sunFromSolarTime, sunPosition, declinationOn, winterSolstice } from './sun.js';

import { t, fmtNum } from '../i18n.js';
import { alanDenetimi } from '../karar.js';
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const fin = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : +v);
const angDiff = (a, b) => (((a - b) % 360) + 540) % 360 - 180;

/** Profil açısı [°] (dizi azimutuna dik düşey düzlemde güneşin görünür yükseltisi); güneş dizinin arkasındaysa null */
export function profileAngle(sunElev, sunAz, arrayAz) {
  if (!(sunElev > 0)) return null;
  const c = Math.cos(angDiff(sunAz, arrayAz) * D2R);
  if (c <= 1e-9) return null; // güneş masanın arkasında: ön sıra arka sırayı gölgelemez
  return Math.atan(Math.tan(sunElev * D2R) / c) * R2D;
}

/**
 * Gölgesiz sıra adımı (önden öne, yatay) [m] — tek güneş konumu için.
 * @returns {number|null} güneş ufkun altında: null; güneş dizinin arkasında: L·cosβ (yalnız masa izdüşümü)
 */
export function pitchForSun(L, tilt, sunElev, sunAz, arrayAz) {
  if (!(sunElev > 0)) return null;
  const b = tilt * D2R;
  const c = Math.cos(angDiff(sunAz, arrayAz) * D2R);
  return L * Math.cos(b) + Math.max(0, L * Math.sin(b) * c / Math.tan(sunElev * D2R));
}

/** Gölgeli oran (0…1) — arka masanın eğik derinliğinin alttan gölgelenen kesri */
export function shadedFraction(L, tilt, pitch, sunElev, sunAz, arrayAz) {
  const ap = profileAngle(sunElev, sunAz, arrayAz);
  if (ap == null) return sunElev > 0 ? 0 : 1;
  const b = tilt * D2R, a = ap * D2R;
  const den = L * Math.sin(a + b);
  if (!(den > 0)) return 0;
  return Math.max(0, Math.min(1, 1 - (pitch * Math.sin(a)) / den));
}

/** Sınır açısı α_lim [°]: bu profil açısının altında arka sıra gölgede kalır */
export function limitAngle(L, tilt, pitch) {
  const b = tilt * D2R;
  const dx = pitch - L * Math.cos(b);
  if (!(dx > 0)) return 90;
  return Math.atan2(L * Math.sin(b), dx) * R2D;
}

export const gcr = (L, pitch) => (pitch > 0 ? L / pitch : null);
export const pitchFromGcr = (L, g) => (g > 0 ? L / g : null);

/**
 * Gölge ölçütüyle sıra adımı.
 * @param {object} p
 * @param {number} p.L eğim yönündeki masa derinliği [m]
 * @param {number} p.tilt eğim [°]
 * @param {number} [p.azimuth=180] dizi azimutu [°] (K = 0, saat yönü; güneye bakan = 180; güney yarıkürede kuzeye bakan = 0)
 * @param {number} p.lat enlem [°]
 * @param {number} [p.lon] boylam [°] — yalnız saat='clock' ise
 * @param {number} [p.tz] saat dilimi [h] — yalnız saat='clock' ise
 * @param {{year,month,day}} [p.date] gün (varsayılan: yarıküreye göre kış gündönümü)
 * @param {number} [p.from=10] başlangıç saati; @param {number} [p.to=14] bitiş saati
 * @param {'solar'|'clock'} [p.time='solar'] saatler gerçek güneş saati mi, yerel saat mi
 * @param {number} [p.stepMin=5] örnekleme adımı [dk]
 * @returns {{ok, pitch, gcr, limitAngle, worst:{hour, elevation, azimuth, profile}, samples, declination, date, errors, notes}}
 */
export function shadingPitch(p = {}) {
  const errors = [], notes = [];
  const L = fin(p.L), tilt = fin(p.tilt) ?? 0, lat = fin(p.lat), az = fin(p.azimuth) ?? (lat < 0 ? 0 : 180);
  if (!(L > 0)) errors.push(t('Masa derinliği L > 0 olmalı'));
  if (!(tilt >= 0 && tilt < 90)) errors.push(t('Eğim 0…90° aralığında olmalı'));
  if (lat == null || Math.abs(lat) > 90) errors.push(t('Enlem −90…90° aralığında olmalı'));
  // boş eğim 0°, boş saat 10 / 14 sayılmaz; 24'ten büyük saat örnek dizisini belleği dolduracak kadar uzatırdı
  errors.push(...alanDenetimi([...(p.tilt === null || p.tilt === '' ? [[p.tilt, t('Eğim β [°]'), 0, 90]] : []), [p.from, t('Başlangıç (güneş saati)'), 0, 24], [p.to, t('Bitiş (güneş saati)'), 0, 24], [p.azimuth, t('Azimut γ [°]'), -360, 360]]));
  const from = fin(p.from) ?? 10, to = fin(p.to) ?? 14;
  if (!(to >= from)) errors.push(t('Bitiş saati başlangıçtan önce olamaz'));
  const time = p.time === 'clock' ? 'clock' : 'solar';
  if (time === 'clock' && (fin(p.lon) == null || fin(p.tz) == null)) errors.push(t('Yerel saat ölçütü için boylam ve saat dilimi gerekir'));
  if (errors.length) return { ok: false, errors, notes, pitch: null, gcr: null, limitAngle: null, samples: [], worst: null };
  const date = p.date || winterSolstice(lat, p.year || 2026);
  const decl = declinationOn(date);
  const step = Math.max(1, fin(p.stepMin) ?? 5) / 60;
  const samples = [];
  let worst = null, below = 0, behind = 0;
  // bitiş anı her zaman örneklenir (aralık adımın tam katı olmasa da; en kötü an çoğu kez uçtadır)
  const nStep = Math.ceil((to - from) / step - 1e-6);
  for (let k = 0; k <= nStep; k++) {
    const h = k === nStep ? to : from + k * step;
    let s;
    if (time === 'solar') s = sunFromSolarTime(lat, decl, h);
    else {
      const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
      s = sunPosition({ ...date, hour: hh, minute: mm, second: 0, tz: +p.tz }, lat, +p.lon, { refraction: p.refraction !== false });
    }
    const d = pitchForSun(L, tilt, s.elevation, s.azimuth, az);
    samples.push({ hour: h, elevation: s.elevation, azimuth: s.azimuth, pitch: d });
    if (d == null) { below++; continue; }
    if (Math.cos(angDiff(s.azimuth, az) * D2R) <= 1e-9) behind++;
    if (!worst || d > worst.pitch) worst = { hour: h, elevation: s.elevation, azimuth: s.azimuth, profile: profileAngle(s.elevation, s.azimuth, az), pitch: d };
  }
  if (!worst) return { ok: false, errors: [t('Seçilen saatlerde güneş ufkun altında — saat aralığını daraltın')], notes, pitch: null, gcr: null, limitAngle: null, samples, worst: null, declination: decl, date };
  if (below) notes.push(t('{below} örnekte güneş ufkun altında (bu anlar ölçüt dışında bırakıldı)', { below }));
  const above = samples.length - below;
  const sunBehind = above > 0 && behind === above;
  if (sunBehind) notes.push(t('Ölçüt saatlerinin tümünde güneş dizinin arkasında (dizi azimutu {az}°, enlem {lat}°) — gölge ölçütü yalnız masa izdüşümünü verir; dizi ekvatora bakmıyor olabilir ({v}), azimutu denetleyin', { az: fmtNum(az, 0), lat: fmtNum(lat, 1), v: lat < 0 ? t('güney yarıkürede kuzeye, azimut 0°') : t('kuzey yarıkürede güneye, azimut 180°') }));
  if (worst.elevation < 5) notes.push(t('En kötü anda güneş yükseltisi {elevation}° — çok düşük yükseltide ölçüt sıra adımını aşırı büyütür', { elevation: fmtNum(worst.elevation, 1) }));
  const pitch = worst.pitch;
  return { ok: true, errors, notes, pitch, gcr: gcr(L, pitch), limitAngle: limitAngle(L, tilt, pitch), worst, samples, declination: decl, date, time, sunBehind };
}

/**
 * Masa derinliği: eğim yönünde nRows modül (aralıklı), dikey/yatay yerleşim.
 * @param {{length, width}} mod modül boyutları [m] (length: uzun kenar)
 * @param {'portrait'|'landscape'} orient dikey: uzun kenar eğim yönünde
 */
export function tableDims(mod, orient, nCols, nRows, gapX = 0.02, gapY = 0.02) {
  const lng = +mod.length, sht = +mod.width;
  const along = orient === 'landscape' ? lng : sht; // sıra boyunca (masa genişliği yönünde) modül ölçüsü
  const slope = orient === 'landscape' ? sht : lng; // eğim yönünde modül ölçüsü
  const c = Math.max(1, Math.round(nCols)), r = Math.max(1, Math.round(nRows));
  return { along, slope, width: c * along + (c - 1) * gapX, depth: r * slope + (r - 1) * gapY, nCols: c, nRows: r };
}
