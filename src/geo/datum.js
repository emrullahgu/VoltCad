// Datum dönüşümü ED50 <-> ITRF96 (rc.9): KULLANICININ verdiği 3 / 7 parametre ya da ortak noktalardan en küçük kareler.
// Yerleşik parametre YOKTUR: yayımlanmış Türkiye ortalamalarının hatası metre düzeyindedir. Parametre yoksa sonuç
// "dönüşüm parametresi yok"tur; koordinat hiçbir zaman sessizce kaydırılmaz.
//
// Kaynaklar:
//   [E] IOGP Guidance Note 7-2: yer merkezli öteleme (EPSG yöntemi 9603), "position vector" (9606), "coordinate frame" (9607).
//       X' = T + (1 + s) R X; position vector: R = [1 −rz ry; rz 1 −rx; −ry rx 1]; coordinate frame: dönüklük işaretleri ters.
//       Dönüklük matrisi [E]'deki gibi küçük açı biçimindedir; ters yön, aynı matrisin tam tersiyle hesaplanır.
//   [L] Doğrusal en küçük kareler, ağırlık merkezine indirgenmiş kapalı çözüm; uyumsuz nokta için dışta bırakma sınaması:
//       bırakılan noktanın normlanmış öngörü hatası kareler toplamı / (d s²) ~ F(d, serbestlik) (doğrusal modelin öngörüsü).
import { t } from '../i18n.js';
import { crsOf, toGeodetic, fromGeodetic, geodeticToGeocentric, geocentricToGeodetic } from './crs.js';

const SEC = Math.PI / 180 / 3600;
const fail = (problem) => ({ ok: false, problem });
/** ITRF96 (TUREF) ile WGS84 aynı sayılır (sonuca not düşülür); ED50 ayrı datumdur */
const family = (s) => (s.datum === 'ED50' ? 'ED50' : 'ITRF');

export const CONVENTIONS = Object.freeze(['position-vector', 'coordinate-frame']);

/**
 * Kullanıcının verdiği 3 ya da 7 parametre → dönüşüm nesnesi.
 * @param {{from: string, to: string, dx, dy, dz, rx?, ry?, rz?, s?, convention?}} p
 *   from / to: datumu belirten sistem kimlikleri (ör. 'ED50' → 'TUREF'); dx, dy, dz metre; rx, ry, rz yay saniyesi; s ppm.
 *   Dönüklük ve ölçek dörtlüsünün hepsi verilir ya da hiçbiri verilmez. Dönüklük varsa convention zorunludur.
 * @returns {{ok: true, shift} | {ok: false, problem: string}}
 */
export function makeShift7(p = {}) {
  const A = crsOf(p.from), B = crsOf(p.to);
  if (!A || !B || family(A) === family(B)) return fail(t('Dönüşümün yönü (kaynak ve hedef datum) belirtilmeli'));
  const given = (k) => p[k] !== undefined && p[k] !== null && p[k] !== '';
  const want = ['dx', 'dy', 'dz', ...(['rx', 'ry', 'rz', 's'].some(given) ? ['rx', 'ry', 'rz', 's'] : [])];
  const bad = want.filter((k) => !Number.isFinite(p[k]));
  if (bad.length) return fail(t('Eksik ya da geçersiz dönüşüm parametresi: {list}', { list: bad.join(', ') }));
  const seven = want.length === 7, r = seven ? [p.rx, p.ry, p.rz] : [0, 0, 0];
  if (r.some((v) => v !== 0) && !CONVENTIONS.includes(p.convention)) return fail(t('Dönüklük işaret kuralı belirtilmeli: position vector ya da coordinate frame'));
  if (!shiftOk({ kind: 'geocentric', T: [p.dx, p.dy, p.dz], r, m: 1 + (seven ? p.s : 0) * 1e-6 })) return fail(t('Eksik ya da geçersiz dönüşüm parametresi: {list}', { list: 's' }));
  const sg = p.convention === 'coordinate-frame' ? -SEC : SEC;
  return { ok: true, shift: { kind: 'geocentric', from: A.datum, to: B.datum, count: want.length, T: [p.dx, p.dy, p.dz], r: r.map((v) => v * sg), m: 1 + (seven ? p.s : 0) * 1e-6 } };
}
/** Dönüşüm nesnesi kullanılabilir mi: sayılar tam ve ölçek çarpanı sıfırdan büyük (değilse bütün noktalar tek noktaya düşer ya da ters döner) */
const shiftOk = (s) => (s.kind === 'planar' ? [s.a, s.b, ...(s.c || [NaN]), ...(s.c2 || [NaN])].every(Number.isFinite) && s.a * s.a + s.b * s.b > 0
  : Number.isFinite(s.m) && s.m > 0 && [...(s.T || [NaN]), ...(s.r || [NaN])].every(Number.isFinite));
/** Yer merkezli dönüşümün parametreleri seçilen işaret kuralıyla: { dx, dy, dz (m), rx, ry, rz (″), s (ppm), convention } */
export function shiftParameters(shift, convention = 'position-vector') {
  const sg = convention === 'coordinate-frame' ? -1 : 1, [rx, ry, rz] = shift.r.map((v) => sg * v / SEC);
  return { dx: shift.T[0], dy: shift.T[1], dz: shift.T[2], rx, ry, rz, s: (shift.m - 1) * 1e6, convention };
}

const matOf = ({ m, r: [x, y, z] }) => [[m, -m * z, m * y], [m * z, m, -m * x], [-m * y, m * x, m]];
const mul3 = (M, v) => M.map((q) => q[0] * v[0] + q[1] * v[1] + q[2] * v[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((v, i) => v - b[i]);
const det3 = (M) => dot(M[0], cross(M[1], M[2]));
function inv3(M) {
  const d = det3(M), c0 = cross(M[1], M[2]), c1 = cross(M[2], M[0]), c2 = cross(M[0], M[1]);
  return [0, 1, 2].map((i) => [c0[i] / d, c1[i] / d, c2[i] / d]);
}
/** Yer merkezli nokta dönüştürücüsü; reverse: hedeften kaynağa (tam ters matris) */
export function geocentricMapper(shift, reverse = false) {
  const M = matOf(shift), T = shift.T;
  if (!reverse) return (X) => { const q = mul3(M, X); return [q[0] + T[0], q[1] + T[1], q[2] + T[2]]; };
  const I = inv3(M);
  return (X) => mul3(I, sub(X, T));
}
/** Düzlem benzerlik dönüştürücüsü: x' = x0' + a dx − b dy, y' = y0' + b dx + a dy (dx, dy ağırlık merkezinden) */
export function planarMapper(shift, reverse = false) {
  const { a, b, c, c2 } = shift;
  if (!reverse) return (x, y) => { const u = x - c[0], v = y - c[1]; return [c2[0] + a * u - b * v, c2[1] + b * u + a * v]; };
  const q = a * a + b * b;
  return (x, y) => { const u = x - c2[0], v = y - c2[1]; return [c[0] + (a * u + b * v) / q, c[1] + (a * v - b * u) / q]; };
}

// ------------------------------------------------------------------ nokta dönüşümü

const viaGeo = (P, Q) => (x, y) => { const g = toGeodetic(P, x, y); return fromGeodetic(Q, g[0], g[1]); };

/**
 * Noktaları bir sistemden ötekine taşır. Üçüncü değer (varsa) elipsoit yüksekliğidir; yoksa (null da yok demektir) 0 alınır
 * ve sonuçta verilmez. Sayı olmayan yükseklik (NaN) hatadır.
 * @param {number[][]} points [[x, y] | [x, y, h], …]
 * @param {{shift?: object}} o ED50 ile ITRF96 / WGS84 arasında zorunlu dönüşüm nesnesi (makeShift7, fitPlanar, fitGeocentric)
 * @returns {{ok: true, points: number[][], notes: string[]} | {ok: false, problem: string}}
 */
export function transformPoints(points, from, to, { shift = null } = {}) {
  const A = crsOf(from), B = crsOf(to);
  if (!A || !B) return fail(t('Koordinat sistemi bilinmiyor'));
  const hasH = (p) => p.length > 2 && p[2] !== null && p[2] !== undefined;
  const notes = new Set(), withH = points.some(hasH);
  const near = (P, Q) => { if (P.datum !== Q.datum) notes.add(t('WGS84 ile ITRF96 aynı sayıldı; aralarındaki fark metre altındadır')); };
  let step, outside = 0;
  const beyond = (x, y, box, hull) => { if ((box && (x < box[0] || y < box[1] || x > box[2] || y > box[3])) || (hull && outsideHull(x, y, hull))) outside++; };
  if (A === B) step = (p) => { const g = toGeodetic(A, p[0], p[1]), q = Number.isFinite(g[0]) ? [p[0], p[1]] : g; if (hasH(p)) q.push(p[2]); return q; };
  else if (family(A) === family(B)) {
    near(A, B);
    const g = viaGeo(A, B);
    step = (p) => { const q = g(p[0], p[1]); if (hasH(p)) q.push(p[2]); return q; };
  } else {
    const S = crsOf(shift?.from), T = crsOf(shift?.to);
    if (!S || !T || !['planar', 'geocentric'].includes(shift.kind) || !shiftOk(shift)) return fail(t('dönüşüm parametresi yok'));
    const reverse = family(S) !== family(A), P = reverse ? T : S, Q = reverse ? S : T;
    near(A, P); near(Q, B);
    if (shift.kind === 'planar') {
      const m = planarMapper(shift, reverse), pre = A === P ? null : viaGeo(A, P), post = Q === B ? null : viaGeo(Q, B);
      const ext = reverse ? shift.extentTo : shift.extentFrom, hull = reverse ? shift.hullTo : shift.hullFrom;
      if (withH) notes.add(t('Düzlem dönüşümü yüksekliği değiştirmez'));
      step = (p) => {
        let q = pre ? pre(p[0], p[1]) : p;
        beyond(q[0], q[1], ext, hull);
        q = m(q[0], q[1]);
        if (post) q = post(q[0], q[1]);
        if (hasH(p)) q.push(p[2]);
        return q;
      };
    } else {
      const m = geocentricMapper(shift, reverse), hull = reverse ? shift.hullTo : shift.hullFrom;
      if (points.some((p) => !hasH(p))) notes.add(t('Yüksekliği olmayan noktalarda elipsoit yüksekliği 0 alındı'));
      step = (p) => {
        const g = toGeodetic(A, p[0], p[1]), X = m(geodeticToGeocentric(A.ellipsoid, g[0], g[1], hasH(p) ? p[2] : 0));
        beyond(g[1], g[0], shift.extent, hull);
        const r = geocentricToGeodetic(B.ellipsoid, X[0], X[1], X[2]), q = fromGeodetic(B, r.lat, r.lon);
        if (hasH(p)) q.push(r.h);
        return q;
      };
    }
  }
  const out = new Array(points.length);
  for (let i = 0; i < points.length; i++) {
    const q = step(points[i]);
    if (!q.every(Number.isFinite)) return fail(t('{n}. nokta dönüştürülemedi: koordinat bu sistemin sınırları dışında', { n: i + 1 }));
    out[i] = q;
  }
  if (outside) notes.add(t('{n} nokta, ortak noktaların kapsadığı alanın dışında: doğruluk bilinmiyor', { n: outside }));
  return { ok: true, points: out, notes: [...notes] };
}

// ------------------------------------------------------------------ F dağılımı (uyumsuz nokta sınaması için)

function lgamma(x) { // Lanczos yaklaşımı (g = 7, 9 terim)
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  let s = c[0];
  for (let i = 1; i < 9; i++) s += c[i] / (x - 1 + i);
  const u = x + 6.5;
  return 0.5 * Math.log(2 * Math.PI) + (x - 0.5) * Math.log(u) - u + Math.log(s);
}
/** Düzenli eksik beta I_x(a, b): sürekli kesir (Lentz) */
function betaInc(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - betaInc(1 - x, b, a);
  const front = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x)) / a;
  let f = 1, C = 1, Q = 0;
  for (let i = 0; i <= 300; i++) {
    const m = i >> 1;
    const num = i === 0 ? 1 : i % 2 ? -((a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1)) : (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m));
    Q = 1 / ((1 + num * Q) || 1e-300); C = (1 + num / C) || 1e-300;
    f *= C * Q;
    if (Math.abs(1 - C * Q) < 1e-13) break;
  }
  return front * (f - 1);
}
/** P(F > f), d1 ve d2 serbestlik dereceli F dağılımı */
export const fTail = (f, d1, d2) => betaInc(d2 / (d2 + d1 * f), d2 / 2, d1 / 2);

/** Uyumsuz noktanın bildirildiği toplam yanılma olasılığı (nokta sayısına bölünür: Bonferroni) */
export const OUTLIER_ALPHA = 0.01;
/** Kalan noktalar kusursuz uysa da bundan küçük sapma (m) uyumsuz sayılmaz: koordinatlar genellikle mm'ye yuvarlıdır */
const OUTLIER_FLOOR = 0.001;

/** Dışta bırakma sınaması. fit(liste) → çözüm; predict(çözüm, çift) → { d2: normlanmış kare, v: sapma (m) } */
function findOutlier(pairs, dim, params, residuals, fit, predict) {
  const n = pairs.length, nu = dim * (n - 1) - params;
  if (nu < 1) return { outlier: null, tested: false };
  let idx = residuals.map((_, i) => i);
  if (n > 300) idx = idx.sort((a, b) => residuals[b].v - residuals[a].v).slice(0, 30); // çok noktada yalnız en büyük artıklar
  let best = null;
  for (const i of idx) {
    const f = fit(pairs.filter((_, k) => k !== i));
    if (!f) continue;
    const { d2, v } = predict(f, pairs[i]), F = d2 / (dim * Math.max(f.vv / nu, (OUTLIER_FLOOR / 3) ** 2)), p = fTail(F, dim, nu);
    if (v > OUTLIER_FLOOR && p < OUTLIER_ALPHA / n && (!best || F > best.F)) best = { index: i, name: pairs[i].name ?? null, F, p, deviation: v };
  }
  return { outlier: best, tested: true };
}
function summary(n, dim, params, residuals, test, notes) {
  const vv = residuals.reduce((s, r) => s + r.v * r.v, 0), dof = dim * n - params, o = test.outlier;
  if (dof === 0) notes.push(t('Fazla ölçü yok: artıklar sıfır çıkar, doğruluk kontrol edilemez'));
  else if (!test.tested) notes.push(t('Hatalı ortak noktayı ayırt etmek için nokta sayısı yetersiz'));
  if (o) notes.push(t('Uyumsuz ortak nokta olabilir: {name} (ötekilere göre sapması {v} m)', { name: o.name ?? o.index + 1, v: o.deviation.toFixed(3) }));
  return { residuals, dof, rms: Math.sqrt(vv / n), s0: dof > 0 ? Math.sqrt(vv / dof) : null, outlier: o, notes };
}
const finite = (p, k) => Array.isArray(p) && p.length >= k && p.slice(0, k).every(Number.isFinite);
const oddSize = () => t('Ölçek ya da dönüklük olağandışı büyük: eksen sırası, dilim ya da nokta eşleşmesi yanlış olabilir');

/**
 * Ortak noktaların iki sistemdeki yerleri birbirine yakın mı: datumlar arasındaki fark birkaç yüz metredir. Yanlış dilim, ters
 * eksen ya da yanlış birim, artıkları sıfır olan "kusursuz" bir uydurma verebilir (ör. 45° doğrultudaki noktalarda ters eksen).
 */
const MAX_SHIFT_KM = 5;
function farNote(A, B, pairs) {
  let worst = 0;
  for (const { from: p, to: q } of pairs) {
    const a = toGeodetic(A, p[0], p[1]), b = toGeodetic(B, q[0], q[1]);
    const km = 111 * Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos(a[0] * Math.PI / 180));
    if (!Number.isFinite(km)) return t('Ortak noktanın koordinatı bildirilen sistemin sınırları dışında: eksen sırası, dilim ya da birim yanlış olabilir');
    worst = Math.max(worst, km);
  }
  return worst > MAX_SHIFT_KM ? t('Bir ortak noktanın iki sistemdeki yerleri arasında {km} km var: eksen sırası, dilim, birim ya da nokta eşleşmesi yanlış olabilir', { km: Math.round(worst) }) : null;
}

// ------------------------------------------------------------------ düzlem benzerlik (4 parametre)

function solvePlanar(list) {
  const n = list.length, c = [0, 0], c2 = [0, 0];
  for (const { from: p, to: q } of list) { c[0] += p[0] / n; c[1] += p[1] / n; c2[0] += q[0] / n; c2[1] += q[1] / n; }
  let S = 0, a = 0, b = 0;
  for (const { from: p, to: q } of list) {
    const u = p[0] - c[0], v = p[1] - c[1], U = q[0] - c2[0], V = q[1] - c2[1];
    S += u * u + v * v; a += u * U + v * V; b += u * V - v * U;
  }
  if (!(S > 1e-6)) return null;
  const f = { a: a / S, b: b / S, c, c2, S, n, vv: 0 }, m = planarMapper(f);
  for (const { from: p, to: q } of list) { const r = m(p[0], p[1]); f.vv += (q[0] - r[0]) ** 2 + (q[1] - r[1]) ** 2; }
  return f;
}
const extent = (l) => l.reduce((e, p) => [Math.min(e[0], p[0]), Math.min(e[1], p[1]), Math.max(e[2], p[0]), Math.max(e[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
/**
 * Ortak noktaların dış çokgeni (saat yönünün tersi); kapsam dışı uyarısı kutuya değil buna bakar. Noktalar tek doğru üzerindeyse çokgen
 * yoktur: null, yalnız kutu kullanılır.
 */
function hullOf(points) {
  const s = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]), turn = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const half = (l) => { const h = []; for (const p of l) { while (h.length > 1 && turn(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push([p[0], p[1]]); } h.pop(); return h; };
  const h = [...half(s), ...half(s.reverse())];
  return h.length > 2 ? h : null;
}
/** Nokta çokgenin dışında mı; sınırdaki nokta (yuvarlama payıyla) içeridedir */
function outsideHull(x, y, h) {
  return h.some((a, i) => { const b = h[(i + 1) % h.length], dx = b[0] - a[0], dy = b[1] - a[1]; return dx * (y - a[1]) - dy * (x - a[0]) < -1e-9 * Math.max(1, Math.abs(x), Math.abs(y)) * Math.hypot(dx, dy); });
}

/**
 * Ortak noktalardan düzlem benzerlik dönüşümü (Helmert, 4 parametre).
 * @param {{name?: string, from: [number, number], to: [number, number]}[]} pairs
 * @param {{from: string, to: string}} o iki düzlem sistemin kimlikleri (ör. 'ED50/TM33' → 'TUREF/TM33')
 * @returns {{ok: true, shift, scalePpm, rotationSec, residuals: {name, vx, vy, v}[], rms, s0, dof, outlier, notes} | {ok: false, problem}}
 *   artık = verilen − hesaplanan (m); rms = √(Σv²/n) nokta başına; s0 = √(Σv²/dof) birim ölçünün standart sapması
 */
export function fitPlanar(pairs, { from, to } = {}) {
  const A = crsOf(from), B = crsOf(to);
  if (A?.kind !== 'tm' || B?.kind !== 'tm' || family(A) === family(B)) return fail(t('Dönüşümün yönü (kaynak ve hedef datum) belirtilmeli'));
  if (!Array.isArray(pairs) || pairs.length < 2) return fail(t('En az {n} ortak nokta gerekir', { n: 2 }));
  const bad = pairs.findIndex((p) => !finite(p?.from, 2) || !finite(p?.to, 2));
  if (bad >= 0) return fail(t('{n}. ortak noktanın koordinatı eksik ya da geçersiz', { n: bad + 1 }));
  const f = solvePlanar(pairs);
  if (!f || !(f.a * f.a + f.b * f.b > 0)) return fail(t('Ortak noktalar üst üste ya da tek doğru üzerinde: dönüşüm hesaplanamaz'));
  const m = planarMapper(f);
  const residuals = pairs.map((p) => { const r = m(p.from[0], p.from[1]), vx = p.to[0] - r[0], vy = p.to[1] - r[1]; return { name: p.name ?? null, vx, vy, v: Math.hypot(vx, vy) }; });
  const test = findOutlier(pairs, 2, 4, residuals, solvePlanar, (g, p) => {
    const r = planarMapper(g)(p.from[0], p.from[1]), v2 = (p.to[0] - r[0]) ** 2 + (p.to[1] - r[1]) ** 2;
    const d2 = (p.from[0] - g.c[0]) ** 2 + (p.from[1] - g.c[1]) ** 2;
    return { d2: v2 / (1 + 1 / g.n + d2 / g.S), v: Math.sqrt(v2) };
  });
  const far = farNote(A, B, pairs), notes = far ? [far] : [], scalePpm = (Math.hypot(f.a, f.b) - 1) * 1e6, rotationSec = Math.atan2(f.b, f.a) / SEC;
  if (Math.abs(scalePpm) > 1000 || Math.abs(rotationSec) > 3600) notes.push(oddSize());
  const shift = { kind: 'planar', from: A.id, to: B.id, a: f.a, b: f.b, c: f.c, c2: f.c2, extentFrom: extent(pairs.map((p) => p.from)), extentTo: extent(pairs.map((p) => p.to)), hullFrom: hullOf(pairs.map((p) => p.from)), hullTo: hullOf(pairs.map((p) => p.to)) };
  return { ok: true, shift, scalePpm, rotationSec, ...summary(pairs.length, 2, 4, residuals, test, notes) };
}

// ------------------------------------------------------------------ yer merkezli benzerlik (7 parametre)

/**
 * X' = T + m X + u × X, u = m r: bilinmeyenlerde doğrusaldır, yineleme gerekmez. Ağırlık merkezine indirgenince
 * m = ΣΔ·Δ' / Σ|Δ|², u = J⁻¹ ΣΔ×Δ', J = Σ(|Δ|² I − ΔΔᵀ) (çapraz terimler sıfırdır).
 */
function solveGeocentric(list) {
  const n = list.length, c = [0, 0, 0], c2 = [0, 0, 0];
  for (const p of list) for (let i = 0; i < 3; i++) { c[i] += p.X[i] / n; c2[i] += p.Y[i] / n; }
  let S = 0, ms = 0;
  const w = [0, 0, 0], J = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of list) {
    const d = sub(p.X, c), q = sub(p.Y, c2), dd = dot(d, d), k = cross(d, q);
    S += dd; ms += dot(d, q);
    for (let i = 0; i < 3; i++) { w[i] += k[i]; for (let j = 0; j < 3; j++) J[i][j] += (i === j ? dd : 0) - d[i] * d[j]; }
  }
  // Tek doğru üzerindeki noktalarda J tekildir (doğru çevresindeki dönüklük belirsiz)
  if (!(S > 1e-6) || !(ms > 0) || !(det3(J) > 1e-9 * S ** 3)) return null;
  const Ji = inv3(J), m = ms / S, r = mul3(Ji, w).map((v) => v / m);
  const f = { m, r, c, c2, S, Ji, n, T: null, vv: 0, flat: det3(J) / S ** 3 };
  f.T = sub(c2, mul3(matOf(f), c));
  for (const p of list) { const e = residual3(f, p); f.vv += dot(e, e); }
  return f;
}
/** Artık, ağırlık merkezine indirgenmiş koordinatla (yuvarlama hatası küçük kalsın) */
const residual3 = (f, p) => { const q = mul3(matOf(f), sub(p.X, f.c)); return p.Y.map((v, i) => v - f.c2[i] - q[i]); };

/** Ortak noktaların [boylam, enlem] kutusu; pay iki datumun farkından büyüktür */
const around = (l) => { const e = extent(l), k = 0.01; return [e[0] - k, e[1] - k, e[2] + k, e[3] + k]; };

/**
 * Ortak noktalardan 7 parametreli benzerlik dönüşümü.
 * @param {{name?: string, from: [x, y, h], to: [x, y, h]}[]} pairs h: elipsoit yüksekliği (m), zorunlu
 * @param {{from: string, to: string}} o noktaların sistemleri (coğrafi ya da düzlem)
 * @returns {{ok: true, shift, residuals: {name, vx, vy, vz, ve, vn, vu, v}[], rms, s0, dof, outlier, notes} | {ok: false, problem}}
 *   Küçük bir bölgede parametreler birbirine çok bağlıdır: tek tek anlamlı değildir, yalnız birlikte ve o bölgede kullanılır.
 */
export function fitGeocentric(pairs, { from, to } = {}) {
  const A = crsOf(from), B = crsOf(to);
  if (!A || !B || family(A) === family(B)) return fail(t('Dönüşümün yönü (kaynak ve hedef datum) belirtilmeli'));
  if (!Array.isArray(pairs) || pairs.length < 3) return fail(t('En az {n} ortak nokta gerekir', { n: 3 }));
  const list = [];
  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i], ok = finite(p?.from, 3) && finite(p?.to, 3);
    const g = ok ? toGeodetic(A, p.from[0], p.from[1]) : [NaN], h = ok ? toGeodetic(B, p.to[0], p.to[1]) : [NaN];
    if (!Number.isFinite(g[0]) || !Number.isFinite(h[0])) return fail(t('{n}. ortak noktanın koordinatı eksik ya da geçersiz', { n: i + 1 }));
    list.push({ name: p.name ?? null, X: geodeticToGeocentric(A.ellipsoid, g[0], g[1], p.from[2]), Y: geodeticToGeocentric(B.ellipsoid, h[0], h[1], p.to[2]), lat: h[0], lon: h[1], at: [g[1], g[0]] });
  }
  const f = solveGeocentric(list);
  if (!f) return fail(t('Ortak noktalar üst üste ya da tek doğru üzerinde: dönüşüm hesaplanamaz'));
  const residuals = list.map((p) => {
    const [vx, vy, vz] = residual3(f, p), a = p.lat * Math.PI / 180, l = p.lon * Math.PI / 180;
    const h = Math.cos(l) * vx + Math.sin(l) * vy; // yerel doğu, kuzey, yukarı bileşenleri
    return { name: p.name, vx, vy, vz, ve: Math.cos(l) * vy - Math.sin(l) * vx, vn: Math.cos(a) * vz - Math.sin(a) * h, vu: Math.cos(a) * h + Math.sin(a) * vz, v: Math.hypot(vx, vy, vz) };
  });
  const test = findOutlier(list, 3, 7, residuals, solveGeocentric, (g, p) => {
    const e = residual3(g, p), d = sub(p.X, g.c), U = [[0, d[2], -d[1]], [-d[2], 0, d[0]], [d[1], -d[0], 0]]; // u × d = U u
    const UJ = U.map((q) => [0, 1, 2].map((j) => q[0] * g.Ji[0][j] + q[1] * g.Ji[1][j] + q[2] * g.Ji[2][j]));
    const C = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 + 1 / g.n : 0) + d[i] * d[j] / g.S + dot(UJ[i], U[j])));
    return { d2: dot(e, mul3(inv3(C), e)), v: Math.hypot(...e) };
  });
  const far = farNote(A, B, pairs), notes = far ? [far] : [];
  // flat ≈ (doğrudan sapma / doğrunun boyu)²: %2'nin altında doğru çevresindeki dönüklüğü ölçü hatası belirler
  if (f.flat < 4e-4) notes.push(t('Ortak noktalar neredeyse tek doğru üzerinde: doğrunun uzağında sonuç güvenilmez'));
  if (Math.abs(f.m - 1) > 1e-3 || Math.hypot(...f.r) > 3600 * SEC) notes.push(oddSize());
  const shift = { kind: 'geocentric', from: A.datum, to: B.datum, count: 7, T: f.T, r: f.r, m: f.m, extent: around(list.map((p) => [p.lon, p.lat])), hullFrom: hullOf(list.map((p) => p.at)), hullTo: hullOf(list.map((p) => [p.lon, p.lat])) };
  return { ok: true, shift, ...summary(list.length, 3, 7, residuals, test, notes) };
}
