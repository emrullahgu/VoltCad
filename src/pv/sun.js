// Güneş konumu (Dalga 2e-8): saf, DOM'suz. src/light/sky.js (2d) henüz yok; araştırma belgesi §4.2/1 gereği
// güneş konumu kısmı bu birimde öne çekildi. sky.js geldiğinde aynı imzalar oradan yeniden dışa aktarılabilir.
// Belge: docs/features/pvlayout.md
//
// Algoritmalar (yayımlanmış makale/kitap denklemlerinden yeniden yazıldı; kod kopyalanmadı):
//  • 'meeus' (varsayılan): J. Meeus, Astronomical Algorithms, 2. bs. (1998) böl. 25 "düşük doğruluk" güneş koordinatları
//    (görünür boylam, nütasyon/sapınç düzeltmesi Ω terimiyle) + böl. 12 Greenwich ortalama yıldız zamanı (12.4).
//    NOAA güneş hesaplayıcısının da dayandığı denklemlerdir; 1950–2050 aralığında ≈ 0,01° doğruluk.
//  • 'psa': Blanco-Muriel, Alarcón-Padilla, López-Moratalla, Lara-Coira, "Computing the solar vector",
//    Solar Energy 70(5):431–441 (2001). Katsayılar 1999–2015 için uyarlanmıştır; sonrasında hata yavaşça büyür.
//  Referans: NREL SPA (Reda & Andreas 2004, Solar Energy 76(5):577–589; NREL/TP-560-34302) örnek noktası
//  17.10.2003 12:30:30 (UTC−7), Golden CO (39,742476° K, −105,1786° D, 1830 m, 820 mbar, 11 °C) →
//  toposentrik zenit 50,11162°, azimut 194,34024°. Bu modül iki algoritmayla da ±0,005° içinde kalır (tests/pvlayout-sun.test.js).
//
// Kurallar: enlem kuzey +, boylam DOĞU + (derece). Azimut kuzeyden saat yönünde (K = 0°, D = 90°, G = 180°, B = 270°).
// Zaman: UTC milisaniye (Date ya da sayı) ya da {year, month, day, hour, minute, second, tz} (tz = UTC'ye göre saat farkı,
// İstanbul +3). ΔT (TT − UT ≈ 69 s) ihmal edilir: güneş boylamında < 0,001° etki.
import { t } from '../i18n.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const mod = (x, m) => ((x % m) + m) % m;

/** Gregoryen takvim tarihi (UTC) → Julian günü (Meeus 7.1; 1582 sonrası) */
export function julianDayFromParts(year, month, day, hour = 0, minute = 0, second = 0) {
  let y = year, m = month;
  if (m <= 2) { y -= 1; m += 12; }
  const A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4);
  const dayFrac = day + (hour + minute / 60 + second / 3600) / 24;
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + dayFrac + B - 1524.5;
}
/** Takvimde var olan tarih mi (31 Şubat, 1,5. ay değil) */
export function takvimdeVar(year, month, day) {
  const d = new Date(Date.UTC(year, month - 1, day));
  return [year, month, day].every(Number.isInteger) && d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}
/** UTC milisaniye → Julian günü */
export const julianDayFromMs = (ms) => ms / 86400000 + 2440587.5;

/** Zaman girdisi → Julian günü (UT) */
export function toJulianDay(tm) {
  if (tm instanceof Date) return julianDayFromMs(tm.getTime());
  if (typeof tm === 'number') return julianDayFromMs(tm);
  if (tm && typeof tm === 'object' && Number.isFinite(tm.jd)) return +tm.jd;
  if (tm && typeof tm === 'object') {
    const { year, month = 1, day = 1, hour = 0, minute = 0, second = 0, tz = 0 } = tm;
    if (!Number.isFinite(+year)) throw new Error(t('Yıl eksik'));
    return julianDayFromParts(+year, +month, +day, +hour - +tz, +minute, +second);
  }
  throw new Error(t('Geçersiz zaman girdisi'));
}

/** Gök koordinatları (Meeus böl. 25, düşük doğruluk) — derece */
function celestialMeeus(jd) {
  const T = (jd - 2451545) / 36525;
  const L0 = mod(280.46646 + T * (36000.76983 + 0.0003032 * T), 360);
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const Mr = M * D2R;
  const C = Math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * Mr) * (0.019993 - 0.000101 * T) + Math.sin(3 * Mr) * 0.000289;
  const om = (125.04 - 1934.136 * T) * D2R;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(om); // görünür boylam
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(om);
  const lr = lambda * D2R, er = eps * D2R;
  const dec = Math.asin(Math.sin(er) * Math.sin(lr));
  const ra = mod(Math.atan2(Math.cos(er) * Math.sin(lr), Math.cos(lr)) * R2D, 360);
  const gmst = mod(280.46061837 + 360.98564736629 * (jd - 2451545) + 0.000387933 * T * T - (T * T * T) / 38710000, 360);
  // ortalama güneşin sağ açıklığı (zaman denklemi için)
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  return { lambda: mod(lambda, 360), eps, dec: dec * R2D, ra, gmst, L0, M, e };
}

/** Gök koordinatları (PSA 2001) — derece */
function celestialPsa(jd) {
  const n = jd - 2451545;
  const om = 2.1429 - 0.0010394594 * n;
  const L = 4.895063 + 0.017202791698 * n;
  const g = 6.24006 + 0.0172019699 * n;
  const lam = L + 0.03341607 * Math.sin(g) + 0.00034894 * Math.sin(2 * g) - 0.0001134 - 0.0000203 * Math.sin(om);
  const eps = 0.4090928 - 6.214e-9 * n + 0.0000396 * Math.cos(om);
  const ra = mod(Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)) * R2D, 360);
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam)) * R2D;
  // GMST (saat) = 6,6974243242 + 0,0657098283·n + UT; n saat kesrini de içerir (böylece 1,0027379·UT çarpanı kendiliğinden oluşur)
  const ut = mod((jd - 0.5) * 24, 24);
  const gmst = mod((6.6974243242 + 0.0657098283 * n + ut) * 15, 360);
  return { lambda: mod(lam * R2D, 360), eps: eps * R2D, dec, ra, gmst };
}

/** Atmosferik kırılma düzeltmesi [°] (görünür yükselti − gerçek yükselti); SPA (Reda & Andreas 2004) eşitlik 42 biçimi */
export function refraction(elevDeg, { pressure = 1010, temperature = 10 } = {}) {
  if (!(elevDeg >= -0.5667 - 0.26667)) return 0; // güneş diski ufkun altında: düzeltme yok
  return (pressure / 1010) * (283 / (273 + temperature)) * 1.02 / (60 * Math.tan((elevDeg + 10.3 / (elevDeg + 5.11)) * D2R));
}

/**
 * Güneş konumu.
 * @param {Date|number|object} t zaman (UTC ms / Date / {year,month,day,hour,minute,second,tz})
 * @param {number} lat enlem [°], kuzey +
 * @param {number} lon boylam [°], doğu +
 * @param {{algorithm?:'meeus'|'psa', refraction?:boolean, pressure?:number, temperature?:number}} [opts]
 * @returns {{zenith, elevation, azimuth, zenithTrue, elevationTrue, declination, hourAngle, rightAscension, eclipticLongitude, obliquity, jd, algorithm}}
 *   açılar derece; hourAngle −180…180 (öğleden sonra +); azimut kuzeyden saat yönünde.
 */
export function sunPosition(t, lat, lon, opts = {}) {
  const jd = toJulianDay(t);
  const alg = opts.algorithm === 'psa' ? 'psa' : 'meeus';
  const c = alg === 'psa' ? celestialPsa(jd) : celestialMeeus(jd);
  const H = mod(c.gmst + lon - c.ra + 180, 360) - 180;
  const la = lat * D2R, dr = c.dec * D2R, hr = H * D2R;
  const cz = Math.max(-1, Math.min(1, Math.sin(la) * Math.sin(dr) + Math.cos(la) * Math.cos(dr) * Math.cos(hr)));
  let z = Math.acos(cz) * R2D;
  // yer merkezli → topo merkezli paralaks (ort. yatay paralaks 8,794″; PSA: Dünya yarıçapı / AU)
  z += (alg === 'psa' ? (6371.01 / 149597890) * R2D : 8.794 / 3600) * Math.sin(z * D2R);
  const az = mod(Math.atan2(-Math.sin(hr), Math.tan(dr) * Math.cos(la) - Math.sin(la) * Math.cos(hr)) * R2D, 360);
  const eTrue = 90 - z;
  const dE = opts.refraction === false ? 0 : refraction(eTrue, opts);
  return {
    zenith: z - dE, elevation: eTrue + dE, azimuth: az, zenithTrue: z, elevationTrue: eTrue,
    declination: c.dec, hourAngle: H, rightAscension: c.ra, eclipticLongitude: c.lambda, obliquity: c.eps, jd, algorithm: alg,
  };
}

/**
 * Zaman denklemi [dakika] (gerçek güneş zamanı − ortalama güneş zamanı); Meeus 28.3 (Smart'ın açılımı).
 */
export function equationOfTime(t) {
  const jd = toJulianDay(t);
  const c = celestialMeeus(jd);
  const y = Math.tan((c.eps / 2) * D2R) ** 2;
  const L0 = c.L0 * D2R, M = c.M * D2R, e = c.e;
  const E = y * Math.sin(2 * L0) - 2 * e * Math.sin(M) + 4 * e * y * Math.sin(M) * Math.cos(2 * L0) - 0.5 * y * y * Math.sin(4 * L0) - 1.25 * e * e * Math.sin(2 * M);
  return 4 * E * R2D;
}

/** Yaklaşık güneş deklinasyonu [°] — Cooper (1969): δ = 23,45·sin(360·(284 + n)/365); n yılın günü (1…366). Elle hesap / denetim için. */
export const declinationCooper = (doy) => 23.45 * Math.sin((360 * (284 + doy) / 365) * D2R);

/** Yılın günü (1…366) */
export function dayOfYear(year, month, day) {
  return Math.round(julianDayFromParts(year, month, day) - julianDayFromParts(year, 1, 1)) + 1;
}

/**
 * Gerçek güneş zamanında (öğle = 12:00) saat açısı ve deklinasyondan güneş yükselti/azimutu.
 * Gölge ölçütü gibi "güneş saatine göre" sorular için (boylam/saat dilimi gerekmez).
 * @param {number} lat enlem [°]; @param {number} decl deklinasyon [°]; @param {number} solarHour gerçek güneş saati (0…24)
 */
export function sunFromSolarTime(lat, decl, solarHour) {
  const H = 15 * (solarHour - 12);
  const la = lat * D2R, dr = decl * D2R, hr = H * D2R;
  const se = Math.max(-1, Math.min(1, Math.sin(la) * Math.sin(dr) + Math.cos(la) * Math.cos(dr) * Math.cos(hr)));
  const elevation = Math.asin(se) * R2D;
  const azimuth = mod(Math.atan2(-Math.sin(hr), Math.tan(dr) * Math.cos(la) - Math.sin(la) * Math.cos(hr)) * R2D, 360);
  return { elevation, azimuth, zenith: 90 - elevation, hourAngle: H };
}

/** Gün doğumu/batımı saat açısı [°] (geometrik, kırılmasız): cos ωs = −tan φ·tan δ; kutup günü/gecesi için 180 / 0 */
export function sunsetHourAngle(lat, decl) {
  const x = -Math.tan(lat * D2R) * Math.tan(decl * D2R);
  if (x <= -1) return 180;
  if (x >= 1) return 0;
  return Math.acos(x) * R2D;
}

/** Kış gündönümü günü (kuzey yarıküre 21 Aralık, güney 21 Haziran) — tarih parçaları */
export const winterSolstice = (lat, year = 2026) => (lat >= 0 ? { year, month: 12, day: 21 } : { year, month: 6, day: 21 });

/** Verilen günün (UT gün ortası) deklinasyonu [°] */
export function declinationOn(parts, opts = {}) {
  return sunPosition({ ...parts, hour: 12, minute: 0, second: 0, tz: 0 }, 0, 0, { ...opts, refraction: false }).declination;
}

/**
 * Vektör sürümü (8760 saatlik seriler için): yerel standart saatle başlayan, eşit adımlı seri.
 * @param {number} lat @param {number} lon @param {number} tz UTC'ye göre saat farkı (İstanbul +3)
 * @param {number} year @param {number} [stepMin=60] adım [dk]; zaman damgası adımın ORTASI (ör. 00:30, 01:30 …)
 * @returns {{n, t: Float64Array(UTC ms), elevation, azimuth, zenith, declination: Float64Array}}
 */
export function sunPositionSeries(lat, lon, tz, year, stepMin = 60, opts = {}) {
  const step = Math.max(1, +stepMin || 60) * 60000;
  const t0 = Date.UTC(year, 0, 1, 0, 0, 0) - tz * 3600000;
  const t1 = Date.UTC(year + 1, 0, 1, 0, 0, 0) - tz * 3600000;
  const n = Math.floor((t1 - t0) / step);
  const t = new Float64Array(n), elevation = new Float64Array(n), azimuth = new Float64Array(n), zenith = new Float64Array(n), declination = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ms = t0 + (i + 0.5) * step;
    const p = sunPosition(ms, lat, lon, opts);
    t[i] = ms; elevation[i] = p.elevation; azimuth[i] = p.azimuth; zenith[i] = p.zenith; declination[i] = p.declination;
  }
  return { n, t, elevation, azimuth, zenith, declination };
}

/** Güneş yönü birim vektörü (x = doğu, y = kuzey, z = yukarı) */
export function sunVector(elevation, azimuth) {
  const e = elevation * D2R, a = azimuth * D2R;
  return [Math.cos(e) * Math.sin(a), Math.cos(e) * Math.cos(a), Math.sin(e)];
}
