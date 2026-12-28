// Koordinat sistemleri (rc.9): elipsoitler, coğrafi <-> yer merkezli dönüşüm, Transverse Mercator, Web Mercator ve
// Türkiye'de kullanılan sistemlerin listesi. Saf modül: DOM yok, ağ yok. Birimler metre ve derece.
//
// Sıra kuralı (bütün src/geo): nokta [x, y] = [sağa (doğu), yukarı (kuzey)]; coğrafi sistemde [boylam, enlem].
// Uyarı: Türk haritacılığında sağa değer "Y", yukarı değer "X" diye adlandırılır; burada x her zaman sağa değerdir.
//
// Kaynaklar:
//   [K] C. F. F. Karney, "Transverse Mercator with an accuracy of a few nanometers", J. Geodesy 85 (2011) 475-485:
//       Krüger n serisi, n^6 terimine kadar (denklem 7-28, 35, 36); merkezden 3900 km içinde kesme hatası birkaç nm.
//   [B] B. R. Bowring, "Transformation from spatial to geographical coordinates", Survey Review 23 (1976) 323-327.
//   [S] J. P. Snyder, "Map Projections: A Working Manual", USGS PP 1395 (1987): elipsoit eğrilik yarıçapları.
//   [E] IOGP Guidance Note 7-2: Web Mercator (EPSG yöntemi 1024).
import { t } from '../i18n.js';

const D = Math.PI / 180;
const freeze = Object.freeze;

// ------------------------------------------------------------------ elipsoitler

function makeEllipsoid(id, name, a, rf) {
  const f = 1 / rf, b = a * (1 - f), e2 = f * (2 - f);
  return freeze({ id, name, a, rf, f, b, e2, e: Math.sqrt(e2), ep2: e2 / (1 - e2), n: f / (2 - f) });
}
/** a: büyük yarı eksen (m), rf: basıklığın tersi (tanım değerleri) */
export const ELLIPSOIDS = freeze({
  GRS80: makeEllipsoid('GRS80', 'GRS 1980', 6378137, 298.257222101),
  WGS84: makeEllipsoid('WGS84', 'WGS 84', 6378137, 298.257223563),
  INTL1924: makeEllipsoid('INTL1924', 'International 1924 (Hayford)', 6378388, 297),
});

/** Coğrafi (derece, m) → yer merkezli [X, Y, Z] (m). X = (N + h) cosφ cosλ, Z = (N(1 − e²) + h) sinφ */
export function geodeticToGeocentric(el, lat, lon, h = 0) {
  const p = lat * D, l = lon * D, s = Math.sin(p), c = Math.cos(p);
  const N = el.a / Math.sqrt(1 - el.e2 * s * s);
  return [(N + h) * c * Math.cos(l), (N + h) * c * Math.sin(l), (N * (1 - el.e2) + h) * s];
}

/** Yer merkezli (m) → { lat, lon, h }. Bowring [B] formülü, enlem değişmeyene dek yinelenir. */
export function geocentricToGeodetic(el, X, Y, Z) {
  const p = Math.hypot(X, Y);
  if (!(p > 0 || Math.abs(Z) > 0)) return { lat: NaN, lon: NaN, h: NaN };
  let tb = (Z / p) * (el.a / el.b), lat = Math.atan2(Z, p);
  for (let i = 0; i < 10 && p > 0; i++) {
    const cb = 1 / Math.sqrt(1 + tb * tb), sb = tb * cb;
    const next = Math.atan2(Z + el.ep2 * el.b * sb ** 3, p - el.e2 * el.a * cb ** 3);
    const done = Math.abs(next - lat) < 1e-15;
    lat = next; tb = (el.b / el.a) * Math.tan(lat);
    if (done) break;
  }
  const s = Math.sin(lat), c = Math.cos(lat);
  // h = p cosφ + Z sinφ − a √(1 − e² sin²φ): kutupta da kararlı
  return { lat: lat / D, lon: Math.atan2(Y, X) / D, h: p * c + Z * s - el.a * Math.sqrt(1 - el.e2 * s * s) };
}

/** Meridyen (M) ve çapraz (N) eğrilik yarıçapları, m [S 4-18, 4-20] */
export function curvature(el, lat) {
  const s = Math.sin(lat * D), w = 1 - el.e2 * s * s;
  return { M: el.a * (1 - el.e2) / (w * Math.sqrt(w)), N: el.a / Math.sqrt(w) };
}

// ------------------------------------------------------------------ Transverse Mercator (Krüger n serisi, 6. derece)

const poly = (n, c) => { let s = 0; for (let i = c.length - 1; i >= 0; i--) s = s * n + c[i]; return s; };
const krugerCache = new Map();
/** [K] denklem 14 (A), 35 (α), 36 (β) */
function kruger(el) {
  let k = krugerCache.get(el);
  if (k) return k;
  const n = el.n;
  const A = el.a / (1 + n) * poly(n * n, [1, 1 / 4, 1 / 64, 1 / 256]);
  const alpha = [
    n * poly(n, [1 / 2, -2 / 3, 5 / 16, 41 / 180, -127 / 288, 7891 / 37800]),
    n ** 2 * poly(n, [13 / 48, -3 / 5, 557 / 1440, 281 / 630, -1983433 / 1935360]),
    n ** 3 * poly(n, [61 / 240, -103 / 140, 15061 / 26880, 167603 / 181440]),
    n ** 4 * poly(n, [49561 / 161280, -179 / 168, 6601661 / 7257600]),
    n ** 5 * poly(n, [34729 / 80640, -3418889 / 1995840]),
    n ** 6 * (212378941 / 319334400),
  ];
  const beta = [
    n * poly(n, [1 / 2, -2 / 3, 37 / 96, -1 / 360, -81 / 512, 96199 / 604800]),
    n ** 2 * poly(n, [1 / 48, 1 / 15, -437 / 1440, 46 / 105, -1118711 / 3870720]),
    n ** 3 * poly(n, [17 / 480, -37 / 840, -209 / 4480, 5569 / 90720]),
    n ** 4 * poly(n, [4397 / 161280, -11 / 504, -830251 / 7257600]),
    n ** 5 * poly(n, [4583 / 161280, -108847 / 3991680]),
    n ** 6 * (20648693 / 638668800),
  ];
  k = { A, alpha, beta };
  krugerCache.set(el, k);
  return k;
}
/** Merkez meridyenden en büyük açıklık (°): bunun ötesinde iki yönde de sonuç NaN (seri orada denenmedi) */
export const TM_MAX_DLON = 40;
const TAN_MAX = Math.tan((TM_MAX_DLON + 1e-9) * D);
const wrap180 = (d) => (d > 180 || d < -180 ? d - 360 * Math.round(d / 360) : d);

/**
 * Transverse Mercator izdüşümü.
 * @param {object} el elipsoit
 * @param {{cm: number, k0?: number, fe?: number, fn?: number}} o cm: dilim orta meridyeni (°), k0: ölçek, fe / fn: öteleme (m)
 * @returns {{forward, inverse, factors, probe}}
 *   forward(lat, lon) → [e, n];  inverse(e, n) → [lat, lon];
 *   factors(lat, lon) → { convergence, scale }: convergence, coğrafi kuzeyden saat yönüne grid kuzeyinin açısı (°; orta
 *   meridyenin doğusunda, kuzey yarımkürede artı), scale = grid uzunluğu / elipsoit uzunluğu.
 *   probe(e, n, out): inverse ile factors'ın integrallerde gereken büyüklükleri tek geçişte, nesne üretmeden (out: PROBE).
 */
export function transverseMercator(el, { cm, k0 = 1, fe = 500000, fn = 0 }) {
  const { A, alpha, beta } = kruger(el), e = el.e, kA = k0 * A;
  // [K] 7-9: τ → τ′ (uyumlu enlemin tanjantı)
  const conformal = (tau) => {
    const r = Math.sqrt(1 + tau * tau), sg = Math.sinh(e * Math.atanh(e * tau / r));
    return tau * Math.sqrt(1 + sg * sg) - sg * r;
  };
  function forward(lat, lon) {
    const dl = wrap180(lon - cm);
    if (!(Math.abs(dl) <= TM_MAX_DLON && Math.abs(lat) < 90)) return [NaN, NaN];
    const l = dl * D, tp = conformal(Math.tan(lat * D)), cl = Math.cos(l);
    const x0 = Math.atan2(tp, cl), y0 = Math.asinh(Math.sin(l) / Math.sqrt(tp * tp + cl * cl)); // [K] 10
    let xi = x0, eta = y0;
    for (let j = 1; j <= 6; j++) { // [K] 11
      xi += alpha[j - 1] * Math.sin(2 * j * x0) * Math.cosh(2 * j * y0);
      eta += alpha[j - 1] * Math.cos(2 * j * x0) * Math.sinh(2 * j * y0);
    }
    return [fe + kA * eta, fn + kA * xi];
  }
  function inverse(E, N) {
    const xi = (N - fn) / kA, eta = (E - fe) / kA;
    if (!(Math.abs(eta) < 0.8 && Math.abs(xi) < Math.PI / 2)) return [NaN, NaN];
    let x0 = xi, y0 = eta;
    for (let j = 1; j <= 6; j++) { // [K] 15
      x0 -= beta[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
      y0 -= beta[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    }
    const sh = Math.sinh(y0), cx = Math.cos(x0);
    const tp = Math.sin(x0) / Math.sqrt(sh * sh + cx * cx), l = Math.atan2(sh, cx); // [K] 18
    if (!(Math.abs(l) / D <= TM_MAX_DLON + 1e-9)) return [NaN, NaN];
    let tau = tp;
    for (let i = 0; i < 6; i++) { // Newton [K] 19-21
      const ti = conformal(tau);
      const d = (tp - ti) / Math.sqrt(1 + ti * ti) * (1 + (1 - el.e2) * tau * tau) / ((1 - el.e2) * Math.sqrt(1 + tau * tau));
      tau += d;
      if (Math.abs(d) <= 1e-15 * Math.max(1, Math.abs(tau))) break;
    }
    return [Math.atan(tau) / D, wrap180(cm + l / D)];
  }
  function factors(lat, lon) {
    const dl = wrap180(lon - cm);
    if (!(Math.abs(dl) <= TM_MAX_DLON && Math.abs(lat) < 90)) return { convergence: NaN, scale: NaN };
    const l = dl * D, tau = Math.tan(lat * D), tp = conformal(tau), cl = Math.cos(l), h2 = tp * tp + cl * cl;
    const x0 = Math.atan2(tp, cl), y0 = Math.asinh(Math.sin(l) / Math.sqrt(h2));
    let p = 1, q = 0;
    for (let j = 1; j <= 6; j++) { // [K] 12
      p += 2 * j * alpha[j - 1] * Math.cos(2 * j * x0) * Math.cosh(2 * j * y0);
      q += 2 * j * alpha[j - 1] * Math.sin(2 * j * x0) * Math.sinh(2 * j * y0);
    }
    const s = Math.sin(lat * D);
    return { // [K] 22-25
      convergence: (Math.atan(tp / Math.sqrt(1 + tp * tp) * Math.tan(l)) + Math.atan2(q, p)) / D,
      scale: k0 * A / el.a * Math.sqrt(p * p + q * q) * Math.sqrt(1 - el.e2 * s * s) * Math.sqrt(1 + tau * tau) / Math.sqrt(h2),
    };
  }
  const b2 = beta.map((b, i) => 2 * (i + 1) * b), kInv = el.a / kA;
  /** Grid noktasında out[PROBE.*]; menzil dışında hepsi NaN. Türev β serisinden [K] 24-25: dζ′/dζ = P + iR = 1 / (dζ/dζ′) */
  function probe(E, N, out) {
    const xi = (N - fn) / kA, eta = (E - fe) / kA;
    out[0] = out[1] = out[2] = out[3] = NaN;
    if (!(Math.abs(eta) < 0.8 && Math.abs(xi) < Math.PI / 2)) return;
    const s1 = Math.sin(2 * xi), c1 = Math.cos(2 * xi), h1 = Math.sinh(2 * eta), g1 = Math.sqrt(1 + h1 * h1);
    let x0 = xi, y0 = eta, P = 1, R = 0, s = s1, c = c1, h = h1, g = g1; // sin, cos (2jξ); sinh, cosh (2jη): toplam formülleriyle
    for (let j = 0; ; j++) {
      x0 -= beta[j] * s * g; y0 -= beta[j] * c * h;
      P -= b2[j] * c * g; R += b2[j] * s * h;
      if (j === 5) break;
      const sn = s * c1 + c * s1, hn = h * g1 + g * h1;
      c = c * c1 - s * s1; s = sn; g = g * g1 + h * h1; h = hn;
    }
    const sh = Math.sinh(y0), sx = Math.sin(x0), cx = Math.cos(x0), q2 = sh * sh + cx * cx;
    if (!(Math.abs(sh) <= TAN_MAX * cx)) return; // |λ − λ0| sınırı
    const tp = sx / Math.sqrt(q2);
    let tau = tp * (1 + el.e2);
    for (let i = 0; i < 6; i++) { // Newton [K] 19-21; ikinci derece yakınsar: 1e-9'luk adımdan sonra kalan hata yuvarlamanın altındadır
      const ti = conformal(tau);
      const d = (tp - ti) / Math.sqrt(1 + ti * ti) * (1 + (1 - el.e2) * tau * tau) / ((1 - el.e2) * Math.sqrt(1 + tau * tau));
      tau += d;
      if (Math.abs(d) <= 1e-9 * Math.max(1, Math.abs(tau))) break;
    }
    const r = Math.sqrt(1 + tau * tau), sl = tau / r, ch = Math.sqrt(1 + sh * sh), u = cx * ch, v = sx * sh, m = kA * q2;
    out[0] = sl;
    out[1] = kInv * Math.sqrt((P * P + R * R) / (q2 * (1 - el.e2 * sl * sl))) / r;
    out[2] = (u * P - v * R) / m; // cos γ / (k N cosφ)
    out[3] = (u * R + v * P) / m; // sin γ / (k N cosφ)
  }
  return { forward, inverse, factors, probe };
}
/** probe çıktısının sıraları: sinφ; 1/k; grid adımının (dx, dy) boylam karşılığı dλ = dx·LX + dy·LY (radyan / m) */
export const PROBE = freeze({ SIN: 0, INV_SCALE: 1, LX: 2, LY: 3 });

// ------------------------------------------------------------------ Web Mercator

const RW = ELLIPSOIDS.WGS84.a;
/** Karo haritalarının yarım genişliği: π a (m) */
export const WEB_HALF = Math.PI * RW;
/** Web Mercator [E]: WGS84 enlemi küre formülüne konur; açı ve alan korumaz, ölçü almaya uygun değildir */
export const webMercator = freeze({
  forward: (lat, lon) => (Math.abs(lat) < 90 ? [RW * lon * D, RW * Math.asinh(Math.tan(lat * D))] : [NaN, NaN]),
  /** Karo dünyasının dışındaki doğu değeri ve kutba taşan kuzey değeri (yanlış birim) NaN verir */
  inverse: (x, y) => { const lat = Math.atan(Math.sinh(y / RW)) / D; return Math.abs(x) <= WEB_HALF * (1 + 1e-9) && Math.abs(lat) < 90 ? [lat, x / RW / D] : [NaN, NaN]; },
  /** Doğu-batı ve kuzey-güney ölçekleri farklıdır: secφ·a/N ve secφ·a/M; scale = geometrik ortalamaları */
  factors: (lat) => {
    const { M, N } = curvature(ELLIPSOIDS.WGS84, lat), sec = 1 / Math.cos(lat * D);
    const scaleE = RW * sec / N, scaleN = RW * sec / M;
    return { convergence: 0, scale: Math.sqrt(scaleE * scaleN), scaleE, scaleN };
  },
});
/** Enlem, boylam (°) → karo { x, y, z } (kuzeybatı kökenli XYZ düzeni), z: yakınlaştırma 0-30 */
export function tileOf(lat, lon, z) {
  const n = 2 ** z, [x, y] = webMercator.forward(lat, lon);
  const cl = (v) => Math.min(n - 1, Math.max(0, Math.floor(v * n)));
  return { x: cl((x + WEB_HALF) / (2 * WEB_HALF)), y: cl((WEB_HALF - y) / (2 * WEB_HALF)), z };
}
/** Karonun Web Mercator sınırları [minX, minY, maxX, maxY] (m) */
export function tileBounds(x, y, z) {
  const s = 2 * WEB_HALF / 2 ** z;
  return [x * s - WEB_HALF, WEB_HALF - (y + 1) * s, (x + 1) * s - WEB_HALF, WEB_HALF - y * s];
}

// ------------------------------------------------------------------ sistem listesi

/** 3° dilimlerin orta meridyenleri; dilim numarası = orta meridyen / 3 (9-15) */
export const TM3_MERIDIANS = freeze([27, 30, 33, 36, 39, 42, 45]);
/** 6° (UTM) dilimlerin orta meridyenleri; dilim numarası 35-38 */
export const UTM_MERIDIANS = freeze([27, 33, 39, 45]);
const DATUM_EL = { TUREF: ELLIPSOIDS.GRS80, WGS84: ELLIPSOIDS.WGS84, ED50: ELLIPSOIDS.INTL1924 };

/**
 * EPSG kodları 2026-12-28'de epsg.io ile karşılaştırıldı: karşılaştırma 39 kod bildiriyor, hepsi aynı. (Listede 40 kod var;
 * sayılmayan kodun hangisi olduğu bildirilmedi.) Kodu bilinmeyen sistemde epsg null: TUREF 6° (iki biçim), ED50 ve WGS84 6° dilim numaralı.
 */
const LIST = [];
const add = (id, name, datum, kind, epsg, extra = {}) => LIST.push(freeze({ id, name, datum, kind, epsg, ellipsoid: DATUM_EL[datum], ...extra }));
add('TUREF', 'TUREF / ITRF96 (φ, λ)', 'TUREF', 'geographic', 5252);
add('ED50', 'ED50 (φ, λ)', 'ED50', 'geographic', 4230);
add('WGS84', 'WGS 84 (φ, λ)', 'WGS84', 'geographic', 4326);
add('WEBMERC', 'WGS 84 / Web Mercator', 'WGS84', 'webmercator', 3857);
const addTm = (id, name, datum, epsg, width, zone, cm, prefixed) => {
  const k0 = width === 3 ? 1 : 0.9996, fe = 500000 + (prefixed ? zone * 1e6 : 0);
  add(id, name, datum, 'tm', epsg, { width, zone, cm, k0, fe, fn: 0, prefixed });
};
TM3_MERIDIANS.forEach((cm, i) => {
  addTm(`TUREF/TM${cm}`, `TUREF / ITRF96 TM${cm} 3°`, 'TUREF', 5253 + i, 3, cm / 3, cm, false);
  addTm(`TUREF/TM${cm}/Z`, `TUREF / ITRF96 TM${cm} 3° (${cm / 3}…)`, 'TUREF', 5269 + i, 3, cm / 3, cm, true);
  addTm(`ED50/TM${cm}`, `ED50 TM${cm} 3°`, 'ED50', 2319 + i, 3, cm / 3, cm, false);
  addTm(`ED50/TM${cm}/Z`, `ED50 TM${cm} 3° (${cm / 3}…)`, 'ED50', 2206 + i, 3, cm / 3, cm, true);
});
UTM_MERIDIANS.forEach((cm, i) => {
  const zn = 35 + i;
  for (const [datum, label, epsg] of [['TUREF', 'TUREF / ITRF96', null], ['ED50', 'ED50', 23035 + i], ['WGS84', 'WGS 84', 32635 + i]]) {
    addTm(`${datum}/UTM${zn}`, `${label} UTM ${zn}N 6°`, datum, epsg, 6, zn, cm, false);
    addTm(`${datum}/UTM${zn}/Z`, `${label} UTM ${zn}N 6° (${zn}…)`, datum, null, 6, zn, cm, true);
  }
});
/** Bütün sistemler: { id, name, datum: 'TUREF'|'ED50'|'WGS84', kind: 'geographic'|'tm'|'webmercator', epsg|null, ellipsoid, width?, zone?, cm?, k0?, fe?, fn?, prefixed? } */
export const SYSTEMS = freeze(LIST);
const BY_ID = new Map(SYSTEMS.map((s) => [s.id, s]));
const BY_EPSG = new Map(SYSTEMS.filter((s) => s.epsg).map((s) => [s.epsg, s]));

/** Kimlik ya da sistem nesnesi → sistem; tanınmazsa null */
export const crsOf = (c) => (typeof c === 'string' ? BY_ID.get(c) || null : c && BY_ID.get(c.id) === c ? c : null);
/** EPSG kodu → sistem ya da null (liste dışı kod tahmin edilmez) */
export const crsFromEpsg = (code) => BY_EPSG.get(Number(code)) || null;

const projCache = new Map();
/** Sistemin izdüşümü { forward(lat, lon) → [x, y], inverse(x, y) → [lat, lon], factors(lat, lon) }; coğrafi sistemde null */
export function projectionOf(crs) {
  const s = crsOf(crs);
  if (!s || s.kind === 'geographic') return null;
  if (s.kind === 'webmercator') return webMercator;
  let p = projCache.get(s.id);
  if (!p) { p = transverseMercator(s.ellipsoid, s); projCache.set(s.id, p); }
  return p;
}
const onEarth = (lat, lon) => Math.abs(lat) <= 90 && Math.abs(lon) <= 360;
/** [x, y] → [enlem, boylam] (sistemin kendi datumunda); tanınmayan sistemde ve derece olamayacak değerde [NaN, NaN] */
export function toGeodetic(crs, x, y) {
  const s = crsOf(crs);
  if (!s) return [NaN, NaN];
  if (s.kind === 'geographic') return onEarth(y, x) ? [y, x] : [NaN, NaN];
  return projectionOf(s).inverse(x, y);
}
/** Enlem, boylam (sistemin kendi datumunda) → [x, y]; tanınmayan sistemde ve derece olamayacak değerde [NaN, NaN] */
export function fromGeodetic(crs, lat, lon) {
  const s = crsOf(crs);
  if (!s) return [NaN, NaN];
  if (s.kind === 'geographic') return onEarth(lat, lon) ? [lon, lat] : [NaN, NaN];
  return projectionOf(s).forward(lat, lon);
}

// ------------------------------------------------------------------ sistem tahmini

/** Türkiye'yi saran kaba kutu (°): yalnız tahminde aday elemek içindir, sınır tanımı değildir */
export const TURKEY_BOX = freeze({ minLat: 35.5, maxLat: 42.5, minLon: 25, maxLon: 45.5 });
/** Dilim kenarının ötesinde kabul edilen pay (°): projeler dilim sınırını biraz aşabilir */
const ZONE_MARGIN = 0.25;

/**
 * Koordinatların hangi sistemde olabileceği: ADAYLAR ve gerekçeleri; hiçbir zaman karar değildir.
 * Dilim öneki yoksa bütün dilimler, ED50 ile TUREF ise her zaman birlikte aday kalır (değerlerden ayırt edilemezler).
 * @param {number[][]} points [[x, y], …]
 * @param {{near?: {lat: number, lon: number}, nearKm?: number}} o near: kullanıcının bildirdiği yaklaşık yer; uzaktaki adaylar elenir
 * @returns {{candidates: {crs: string, swapped: boolean, lat: number, lon: number, reasons: string[]}[], note: string}}
 */
export function guessCrs(points, { near = null, nearKm = 100 } = {}) {
  let sx = 0, sy = 0, n = 0;
  for (const p of points || []) if (p && Number.isFinite(p[0]) && Number.isFinite(p[1])) { sx += p[0]; sy += p[1]; n++; }
  const candidates = [], B = TURKEY_BOX;
  if (n) for (const swapped of [false, true]) {
    const x = (swapped ? sy : sx) / n, y = (swapped ? sx : sy) / n;
    for (const s of SYSTEMS) {
      const [lat, lon] = toGeodetic(s, x, y);
      if (!(lat >= B.minLat && lat <= B.maxLat && lon >= B.minLon && lon <= B.maxLon)) continue;
      if (s.kind === 'tm' && Math.abs(lon - s.cm) > s.width / 2 + ZONE_MARGIN) continue;
      if (near && Math.hypot((lat - near.lat) * 111, (lon - near.lon) * 111 * Math.cos(lat * D)) > nearKm) continue;
      const reasons = [];
      if (s.kind === 'geographic') reasons.push(t('Değerler derece aralığında'));
      if (s.kind === 'webmercator') reasons.push(t('Değerler Web Mercator aralığında'));
      if (s.prefixed) reasons.push(t('Sağa değer {zone} dilim numarasıyla başlıyor', { zone: s.zone }));
      if (s.kind === 'tm') reasons.push(t('Orta nokta bu dilimin içine düşüyor'));
      reasons.push(t('Orta nokta: enlem {lat}°, boylam {lon}°', { lat: lat.toFixed(4), lon: lon.toFixed(4) }));
      if (swapped) reasons.push(t('Eksen sırası ters: önce yukarı değer (ya da enlem) yazılmış'));
      candidates.push({ crs: s.id, swapped, lat, lon, reasons });
    }
  }
  const note = candidates.length
    ? t('Bu bir tahmindir: ED50 ile ITRF96 yalnız değerlerden ayırt edilemez. Sistemi ve dilimi siz seçin.')
    : t('Koordinatlar Türkiye için bilinen hiçbir sisteme uymuyor');
  return { candidates, note };
}
