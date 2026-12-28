// Eğimli arazide gölge: yakın arazi, masadan masaya 3B gölge, gök yaygını. Saf, DOM'suz; metre, açı derece. Belge: docs/features/pvterrain.md
// Yöntem: öndeki masanın köşeleri güneş doğrultusunda arkadaki masanın düzlemine izdüşürülür ve masa dikdörtgenine kırpılır; birden çok
// masanın gölgesi birleşim alanıyla alınır. Uzaklık sınırı yoktur. Yakın arazi güneşi kapatıyorsa masanın direkt ışınımı tümüyle yoktur;
// o anda masa gölgesi ayrıca sayılmaz. Masa kalınlığı, taşıyıcı ve kablo gölgesi yoktur.
import { planePoint, planeAngles, sunLocal } from './tableplane.js';
import { tinToFrame, horizonTan, zAt } from './terrain.js';
import { arrayFrame } from './layout.js';
import { t } from '../i18n.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const EPS = 1e-9;
/** Bu alandan [m²] az gölge değen baypas hücresi gölgesiz sayılır */
const CELL_AREA = 1e-6;

// ---------------- 2B ----------------
/**
 * Farklı kot ve eğimde iki sonsuz sıra: arkadaki masanın gölgeli oranı.
 * @param {number} L1,b1 öndeki masanın derinliği ve eğimi; @param {number} L2,b2 arkadaki
 * @param {number} d alt kenarlar arası yatay uzaklık; @param {number} h arka alt kenar − ön alt kenar kotu; @param {number} ap profil açısı
 */
export function shadedFractionDz(L1, b1, L2, b2, d, h, ap) {
  const a = ap * D2R, den = L2 * Math.sin(a + b2 * D2R);
  if (!(den > 0)) return 0;
  return Math.max(0, Math.min(1, (L1 * Math.sin(a + b1 * D2R) - d * Math.sin(a) - h * Math.cos(a)) / den));
}

// ---------------- çokgen ----------------
/** Dışbükey çokgenin i. koordinatında sg·(x − lim) ≥ 0 yarısı */
function clip(P, i, lim, sg) {
  const out = [];
  for (let k = 0, n = P.length; k < n; k++) {
    const a = P[k], b = P[(k + 1) % n], da = sg * (a[i] - lim), db = sg * (b[i] - lim);
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) { const q = da / (da - db); out.push(a.map((v, j) => v + q * (b[j] - v))); }
  }
  return out;
}
function polyArea(P) {
  let a = 0;
  for (let k = 0, n = P.length; k < n; k++) { const p = P[k], q = P[(k + 1) % n]; a += (p[0] - P[0][0]) * (q[1] - P[0][1]) - (q[0] - P[0][0]) * (p[1] - P[0][1]); }
  return Math.abs(a / 2);
}
/**
 * Dışbükey çokgenlerin birleşimi: köşe ve kesişim t'leri arasındaki şeritlerde genişlik doğrusaldır, orta değer kesin sonuç verir.
 * @returns {{area: number, low: number}} low: [0, W] × [0, low] tümüyle örtülüdür
 */
function sweep(polys, W = Infinity) {
  const ts = [], seg = [];
  for (const P of polys) for (let i = 0, n = P.length; i < n; i++) {
    const a = P[i], b = P[(i + 1) % n];
    ts.push(a[1]);
    if (Math.abs(a[1] - b[1]) > EPS) { const [p, q] = a[1] < b[1] ? [a, b] : [b, a]; seg.push([p[1], q[1], p[0], (q[0] - p[0]) / (q[1] - p[1])]); }
  }
  for (let i = 0; i < seg.length; i++) for (let j = i + 1; j < seg.length; j++) {
    const a = seg[i], b = seg[j], dm = a[3] - b[3];
    if (Math.abs(dm) < 1e-12) continue;
    const x = (b[2] - b[3] * b[0] - a[2] + a[3] * a[0]) / dm;
    if (x > Math.max(a[0], b[0]) && x < Math.min(a[1], b[1])) ts.push(x);
  }
  ts.sort((a, b) => a - b);
  let area = 0, low = 0, open = !(ts[0] <= EPS);
  for (let i = 1, from = ts[0]; i < ts.length; i++) {
    const to = ts[i];
    if (to - from <= EPS) continue;
    const m = (from + to) / 2, iv = [];
    for (const P of polys) {
      let lo = Infinity, hi = -Infinity;
      for (let k = 0, n = P.length; k < n; k++) {
        const a = P[k], b = P[(k + 1) % n];
        if ((a[1] - m) * (b[1] - m) > 0 || a[1] === b[1]) continue;
        const x = a[0] + ((m - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
      if (hi > lo) iv.push([lo, hi]);
    }
    iv.sort((a, b) => a[0] - b[0]);
    let w = 0, end = -Infinity;
    for (const [a, b] of iv) { if (b <= end) continue; w += b - Math.max(a, end); end = b; }
    area += w * (to - from);
    if (!open) { if (w >= W - EPS) low = to; else open = true; }
    from = to;
  }
  return { area, low };
}
/** Dışbükey çokgenlerin birleşim alanı [m²] (kesin) */
export const unionArea = (polys) => (!polys.length ? 0 : polys.length === 1 ? polyArea(polys[0]) : sweep(polys).area);

// ---------------- izdüşüm ----------------
/** Dünya noktasını güneş doğrultusunda B düzleminin (s, t) koordinatına taşıyan doğrusal bağıntı */
function caster(B, s) {
  const { A, D, N } = B, sn = s[0] * N[0] + s[1] * N[1] + s[2] * N[2];
  if (!(sn > EPS)) return null; // güneş masanın arkasında: direkt ışınım yok
  const ka = (s[0] * A[0] + s[1] * A[1] + s[2] * A[2]) / sn, kd = (s[0] * D[0] + s[1] * D[1] + s[2] * D[2]) / sn;
  return { B, a: [A[0] - ka * N[0], A[1] - ka * N[1], A[2] - ka * N[2]], d: [D[0] - kd * N[0], D[1] - kd * N[1], D[2] - kd * N[2]] };
}
const S4 = new Float64Array(4), T4 = new Float64Array(4);
/** C[o…o+11]: gölge yapan masanın dört köşesi. floor: [0, W] × [0, floor] zaten gölgelidir, onun içinde kalan gölge aranmaz */
function cast({ B, a, d }, C, o, floor = 0) {
  const { u0, v0, z0, W, L, N } = B;
  let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
  for (let k = 0; k < 4; k++) {
    const x = C[o + 3 * k] - u0, y = C[o + 3 * k + 1] - v0, z = C[o + 3 * k + 2] - z0, q = x * a[0] + y * a[1] + z * a[2], r = x * d[0] + y * d[1] + z * d[2];
    S4[k] = q; T4[k] = r;
    if (q < s0) s0 = q;
    if (q > s1) s1 = q;
    if (r < t0) t0 = r;
    if (r > t1) t1 = r;
  }
  if (t1 <= floor + EPS || t0 >= L || s1 <= 0 || s0 >= W) return null;
  let P = [], cut = false;
  for (let k = 0; k < 4; k++) {
    const h = (C[o + 3 * k] - u0) * N[0] + (C[o + 3 * k + 1] - v0) * N[1] + (C[o + 3 * k + 2] - z0) * N[2];
    if (h < 0) cut = true;
    P.push([S4[k], T4[k], h]);
  }
  if (cut) P = clip(P, 2, 0, 1); // yalnız B düzleminin güneş yanındaki parça gölge yapar
  for (const [i, lim, sg] of [[0, 0, 1], [0, W, -1], [1, 0, 1], [1, L, -1]]) { if (P.length < 3) return null; P = clip(P, i, lim, sg); }
  return P.length >= 3 && polyArea(P) > 1e-12 ? P : null;
}
function corners(m, C = new Float64Array(12), o = 0) {
  [[0, 0], [m.W, 0], [m.W, m.L], [0, m.L]].forEach(([s, r], k) => C.set(planePoint(m, s, r), o + 3 * k));
  return C;
}
/**
 * A masasının B masası üzerindeki gölgesi.
 * @param {object} B,A tablePlane sonucu; @param {number[]} s sunLocal sonucu
 * @returns {number[][]|null} B'nin (s, t) koordinatında dışbükey çokgen
 */
export function shadowPolygon(B, A, s) {
  const c = caster(B, s), P = c && cast(c, corners(A), 0);
  return P ? P.map((p) => [p[0], p[1]]) : null;
}

/** Gölge değen baypas hücrelerinin oranı (cols × nb) */
function closedCells(polys, { W, L }, cols, nb) {
  const hit = new Uint8Array(cols * nb), part = polys.length > 1 ? new Map() : null, w = W / cols, h = L / nb;
  for (const P of polys) {
    let t0 = Infinity, t1 = -Infinity;
    for (const p of P) { t0 = Math.min(t0, p[1]); t1 = Math.max(t1, p[1]); }
    for (let j = Math.max(0, Math.floor(t0 / h)); j < nb && j * h < t1; j++) {
      const R = nb === 1 ? P : clip(clip(P, 1, j * h, 1), 1, (j + 1) * h, -1);
      if (R.length < 3) continue;
      let s0 = Infinity, s1 = -Infinity;
      for (const p of R) { s0 = Math.min(s0, p[0]); s1 = Math.max(s1, p[0]); }
      for (let i = Math.max(0, Math.floor(s0 / w)); i < cols && i * w < s1; i++) {
        const k = j * cols + i;
        if (hit[k]) continue;
        const Q = clip(clip(R, 0, i * w, 1), 0, (i + 1) * w, -1), a = Q.length < 3 ? 0 : polyArea(Q);
        if (a > CELL_AREA) hit[k] = 1;
        else if (a > 0 && part) { const l = part.get(k); if (l) l.push(Q); else part.set(k, [Q]); }
      }
    }
  }
  if (part) for (const [k, l] of part) if (!hit[k] && l.length > 1 && unionArea(l) > CELL_AREA) hit[k] = 1;
  let n = 0;
  for (const x of hit) n += x;
  return n / hit.length;
}

// ---------------- yönelim grupları ----------------
/**
 * Sıra ekseni eğimine göre masa grupları; grup düzlemi masaların modül ağırlıklı ortalama eğimiyle kurulur.
 * @param {number} [step] grup genişliği [°]; en büyük sapma bir genişlikten küçüktür
 * @returns {{tau, tilt, az, w: number, tables: number[]}[]} w: modül payı (toplam 1); eğim sırasında
 */
export function tauGroups(tables, azimuth, beta, step = 0.5) {
  const by = new Map();
  let all = 0;
  for (const x of tables) {
    const tau = x.plane.tau, n = x.modules.length, key = Math.sign(tau) * Math.round(Math.abs(tau) / step) + 0;
    if (!by.has(key)) by.set(key, { n: 0, sum: 0, plain: 0, tables: [] });
    const g = by.get(key);
    g.n += n; g.sum += n * tau; g.plain += tau; g.tables.push(x.id); all += n;
  }
  return [...by].sort((a, b) => a[0] - b[0]).map(([, g]) => {
    const tau = g.n ? g.sum / g.n : g.plain / g.tables.length;
    return { tau, ...planeAngles(beta, tau, azimuth), w: all ? g.n / all : 0, tables: g.tables };
  });
}

// ---------------- masa şeritleri ----------------
/** Bakış yönüne dik eksende (p) kovalanmış masalar: güneş yönünde öndeki masalar uzaklık sınırı olmadan bulunur */
function strips(C, n, hx, hy) {
  const p0 = new Float64Array(n), p1 = new Float64Array(n), q0 = new Float64Array(n), q1 = new Float64Array(n);
  let lo = Infinity, hi = -Infinity, wide = 0;
  for (let i = 0; i < n; i++) {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (let k = 0; k < 4; k++) {
      const x = C[12 * i + 3 * k], y = C[12 * i + 3 * k + 1], p = hx * y - hy * x, q = hx * x + hy * y;
      a = Math.min(a, p); b = Math.max(b, p); c = Math.min(c, q); d = Math.max(d, q);
    }
    p0[i] = a; p1[i] = b; q0[i] = c; q1[i] = d;
    lo = Math.min(lo, a); hi = Math.max(hi, a); wide = Math.max(wide, b - a);
  }
  const s = Math.max(wide, (hi - lo) / 5000, 1e-3), m = Math.floor((hi - lo) / s) + 1, bin = Array.from({ length: m }, () => []);
  for (let i = 0; i < n; i++) bin[Math.floor((p0[i] - lo) / s)].push(i);
  /** i masasının güneş yanında, p izi kesişen masalar */
  const ahead = (i, fn) => {
    for (let k = Math.max(0, Math.floor((p0[i] - lo) / s) - 1), e = Math.floor((p1[i] - lo) / s); k <= e && k < m; k++) {
      for (const j of bin[k]) if (j !== i && p0[j] < p1[i] && p1[j] > p0[i] && q1[j] > q0[i]) fn(j, q0[j] - q1[i]);
    }
  };
  return { ahead };
}

// ---------------- gölge yüzeyi ----------------
/** Güneş ızgarası: azimut 5°; yükseklik 0,25°, 10°'ye kadar 1°, üstünde 2,5° */
const DAZ = 5, NAZ = 360 / DAZ;
const LEVELS = [0.25];
for (let e = 1; e <= 90; e += e < 10 ? 1 : 2.5) LEVELS.push(e);
const CHUNK = 100; // masa: iki duruş arasındaki iş
const NODE = 1000; // düğüm anahtarı: azimut no · NODE + yükseklik no
/** Ufuk geçişinin doğrudan hesabına ayrılan iş (an · masa): süre çok masada ya da saat altı adımlı seride katlanmasın. Önce geçişteki masa payı büyük gözler alınır */
const EXACT_WORK = 4e5;

/**
 * Yerleşimin gölge yüzeyi. Grup değerleri modül sayısı ağırlıklı ortalamadır.
 * hill: yakın arazinin güneşi kapattığı pay; fs: masaların gölgelediği alan payı; blk: gölge değen baypas hücresi payı (fs yerine geçer, eklenmez).
 * @param {object} layout tables[i] = {id, plane, cols, modules}; frame (arrayFrame) varsa arazi onunla yerel çerçeveye çevrilir
 * @param {object|null} tin arazi yüzeyi; frame varsa dünya koordinatında. Yoksa ya da bir masanın altında değilse yakın arazi bilinmez (noTin true)
 * @param {{nb?: number, azimuth: number, beta: number}} o nb: masa derinliğindeki baypas bloğu sayısı
 */
export function buildShade(layout, tin, { nb = 1, azimuth, beta } = {}) {
  const tabs = layout?.tables || [], n = tabs.length;
  if (!n) throw new Error(t('Arazi yerleşiminde masa yok: gölge hesaplanamaz'));
  if (!Number.isFinite(azimuth) || !Number.isFinite(beta) || tabs.some((x) => !x.plane || !(x.plane.W > 0) || !(x.plane.L > 0) || !Number.isFinite(x.plane.u0 + x.plane.v0 + x.plane.z0 + x.plane.tau))) throw new Error(t('Masa düzlemi bilinmiyor: gölge hesaplanamaz'));
  const Q = layout.frame, turn = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
  if ((Number.isFinite(Q?.azimuth) && turn(Q.azimuth, azimuth) > 1e-6) || tabs.some((x) => Math.abs(x.plane.beta - beta) > 1e-6)) throw new Error(t('Gölge hesabının eğimi ya da azimutu yerleşiminkinden farklı'));
  const blocks = Math.max(1, Math.round(+nb) || 1);
  const groups = tauGroups(tabs, azimuth, beta), G = groups.length, grp = new Int32Array(n), mods = new Float64Array(n), sumW = new Float64Array(G);
  const at0 = new Map(tabs.map((x, i) => [x.id, i]));
  groups.forEach((g, k) => { for (const id of g.tables) grp[at0.get(id)] = k; });
  const C = new Float64Array(12 * n), zLo = new Float64Array(n), zHi = new Float64Array(n);
  tabs.forEach((x, i) => {
    corners(x.plane, C, 12 * i);
    zLo[i] = Math.min(C[12 * i + 2], C[12 * i + 5], C[12 * i + 8], C[12 * i + 11]); zHi[i] = Math.max(C[12 * i + 2], C[12 * i + 5], C[12 * i + 8], C[12 * i + 11]);
    mods[i] = x.modules.length; sumW[grp[i]] += mods[i];
  });
  if (!sumW.some((x) => x > 0)) throw new Error(t('Arazi yerleşiminde masa yok: gölge hesaplanamaz'));
  const mean = (a) => { for (let g = 0; g < G; g++) a[g] = sumW[g] > 0 ? a[g] / sumW[g] : 0; return a; };
  // yerleşim çerçevesi kayıtta yalnız açıdır (azimuth, northDeg); dönüşüm işlevleri arrayFrame'den kurulur
  const gt = tin ? (Q ? tinToFrame(tin, Q.toLocal ? Q : arrayFrame(Q.azimuth, Q.northDeg)) : tin) : null;
  // arazi masaların altında değilse (başka yer, başka koordinat) ufku bilinmez: "engel yok" sayılmaz
  const noTin = !gt || tabs.some((x) => { const p = planePoint(x.plane, x.plane.W / 2, 0); return !Number.isFinite(zAt(gt, p[0], p[1])); });

  // yakın arazi ufku [°], 72 yönde, yalnız güneşin geçtiği yönler için; masanın alt kenar ortasından, masa derinliğinden uzağı
  const HZ = [], DIR = Array.from({ length: NAZ }, (_, j) => sunLocal(0, j * DAZ, azimuth));
  const horizonAt = (j, i) => {
    const h = (HZ[j] ||= new Float64Array(n).fill(NaN));
    if (Number.isNaN(h[i])) { const m = tabs[i].plane, p = planePoint(m, m.W / 2, 0), q = gt ? horizonTan(gt, p[0], p[1], p[2], DIR[j][0], DIR[j][1], { from: m.L }) : -Infinity; h[i] = q === -Infinity ? -90 : Math.atan(q) * R2D; }
    return h[i];
  };

  /** Aynı güneş azimutunda artan yükseklikler. Yükseklik bitince true, uzun işte arada bir false ile durur (arayüz donmasın) */
  function* column(az, els, put) {
    const a = (((az % 360) + 360) % 360) / DAZ, j = Math.floor(a) % NAZ, y = a - Math.floor(a);
    const dir = sunLocal(0, az, azimuth), S = strips(C, n, dir[0], dir[1]), tMin = Math.tan(els[0] * D2R), top = els[els.length - 1], sTop = sunLocal(top, az, azimuth);
    const hz = new Float64Array(n), from = new Int32Array(n), to = new Int32Array(n);
    let who = new Int32Array(8 * n), tan = new Float64Array(8 * n), m = 0;
    for (let i = 0; i < n; i++) {
      if (i % CHUNK === CHUNK - 1) yield false;
      hz[i] = horizonAt(j, i); from[i] = m;
      if (y > 0) hz[i] += y * (horizonAt((j + 1) % NAZ, i) - hz[i]);
      const { N, u0, v0, z0 } = tabs[i].plane;
      if (hz[i] <= top && sTop[0] * N[0] + sTop[1] * N[1] + sTop[2] * N[2] > EPS) S.ahead(i, (k, gap) => {
        const dz = zHi[k] - zLo[i], q = dz <= 0 ? 0 : gap > 0 ? dz / gap : Infinity; // engel açısının tanjantı (üst sınır)
        if (!(q > tMin)) return;
        let over = false; // hiçbir köşesi masa düzleminin üstünde değilse gölge yapamaz (arkadaki ve aynı düzlemdeki masalar)
        for (let e = 12 * k; e < 12 * k + 12 && !over; e += 3) over = (C[e] - u0) * N[0] + (C[e + 1] - v0) * N[1] + (C[e + 2] - z0) * N[2] > EPS;
        if (!over) return;
        if (m === who.length) { const w2 = new Int32Array(2 * m), t2 = new Float64Array(2 * m); w2.set(who); t2.set(tan); who = w2; tan = t2; }
        who[m] = k; tan[m++] = q;
      });
      to[i] = m;
    }
    for (const el of els) {
      const s = sunLocal(el, az, azimuth), te = Math.tan(el * D2R), r = { hill: new Float64Array(G), fs: new Float64Array(G), blk: new Float64Array(G) };
      for (let i = 0; i < n; i++) {
        if (i % CHUNK === CHUNK - 1) yield false;
        if (el < hz[i]) { r.hill[grp[i]] += mods[i]; continue; }
        if (from[i] === to[i]) continue;
        // güneşin altında kalan komşu daha yüksek güneşte de gölge yapmaz: listeden düşer
        let e = from[i];
        for (let k = from[i]; k < to[i]; k++) if (tan[k] > te) { who[e] = who[k]; tan[e++] = tan[k]; }
        to[i] = e;
        const c = e > from[i] ? caster(tabs[i].plane, s) : null, q = c && shadeOf(i, c, who, tan, from[i], e);
        if (q) { r.fs[grp[i]] += mods[i] * q[0]; r.blk[grp[i]] += mods[i] * q[1]; }
      }
      mean(r.hill); mean(r.fs); mean(r.blk);
      put(el, r);
      yield true;
    }
  }
  function shadeOf(i, c, who, tan, a, b) {
    const B = tabs[i].plane, order = Array.from({ length: b - a }, (_, k) => a + k), polys = [];
    if (order.length > 3) order.sort((x, y) => tan[y] - tan[x]);
    let low = 0, next = 3;
    for (const k of order) {
      const P = cast(c, C, 12 * who[k], low);
      if (!P) continue;
      polys.push(P);
      if (polys.length === next) { low = sweep(polys, B.W).low; next *= 2; if (low >= B.L - EPS) return [1, 1]; }
    }
    if (!polys.length) return null;
    return [Math.min(1, unionArea(polys) / (B.W * B.L)), closedCells(polys, B, Math.max(1, tabs[i].cols || 1), blocks)];
  }

  const cache = new Map(), exact = new Map(), crossing = new Map(); // exact: 'yükseklik|azimut' → doğrudan hesap; crossing: göz → geçişteki masaların payı
  let grid = new Set(); // işe sığmayan gözler: son hazırlanan seride ızgaradan okunur
  /** Güneşin ızgara gözü: yükseklik ve azimut düğümü, göz içindeki yeri */
  const cellOf = (el, az) => {
    let i = 0, x = 0;
    if (el > LEVELS[0]) { while (i < LEVELS.length - 1 && LEVELS[i + 1] <= el) i++; if (i < LEVELS.length - 1) x = (el - LEVELS[i]) / (LEVELS[i + 1] - LEVELS[i]); }
    const a = (((az % 360) + 360) % 360) / DAZ, j = Math.floor(a);
    return { i, x, j: j % NAZ, y: a - j };
  };
  /**
   * Gözün köşelerinde aynı masa hem arazi ufkunun altında hem üstünde mi: arazi gölgesi orada bir anda kalkar, altındaki masa gölgesi ortaya çıkar; ara
   * değer ikisini de yanlış verir. O gözdeki güneş doğrudan hesaplanır (dönen değer: geçişteki masaların payı, yoksa 0). Ufuk düğüm azimutları arasında doğrusal olduğundan köşeleri aynı olan gözün içi de aynıdır
   */
  const cellKey = ({ i, x, j, y }) => ((i * 2 + (x > 0)) * NAZ + j) * 2 + (y > 0);
  function* mixed(c) {
    const { i, x, j, y } = c, key = cellKey(c);
    let r = crossing.get(key);
    if (r === undefined) {
      const lo = LEVELS[i], hi = x > 0 ? LEVELS[i + 1] : lo;
      r = 0;
      for (let k = 0; k < n; k++) {
        if (k % CHUNK === CHUNK - 1) yield;
        const a = horizonAt(j, k), b = y > 0 ? horizonAt((j + 1) % NAZ, k) : a;
        if (lo < Math.max(a, b) && hi >= Math.min(a, b)) r += 1 / n;
      }
      crossing.set(key, r);
    }
    return r;
  }
  const isMixed = (c) => { const it = mixed(c); let r = it.next(); while (!r.done) r = it.next(); return r.value; };
  const sunKey = (el, az) => `${el}|${az}`;
  /** Güneşi çevreleyen düğümler ve ağırlıkları */
  const around = ({ i, x, j, y }, fn) => {
    for (const [di, wi] of [[0, 1 - x], [1, x]]) for (const [dj, wj] of [[0, 1 - y], [1, y]]) if (wi * wj > 0) fn(((j + dj) % NAZ) * NODE + i + di, wi * wj);
  };
  const zero = () => ({ hill: new Float64Array(G).fill(1), fs: new Float64Array(G), blk: new Float64Array(G) }); // güneş ufkun altında
  return {
    groups, nb: blocks, noTin, terrain: layout.terrain ?? null, modules: mods.reduce((a, b) => a + b, 0),
    diff: diffuseLoss(tabs, C, n, zLo, zHi, beta, (i, v, a) => { a[grp[i]] += mods[i] * v; }, new Float64Array(G), mean),
    direct(el, az) {
      if (!(el > 0)) return zero();
      let r = null;
      for (const _ of column(az, [el], (e, q) => { r = q; }));
      return r;
    },
    at(el, az) {
      if (!(el > 0)) return zero();
      const c = cellOf(el, az);
      if (!grid.has(cellKey(c)) && isMixed(c)) {
        const k = sunKey(el, az);
        let q = exact.get(k);
        if (!q) exact.set(k, (q = this.direct(Math.max(el, LEVELS[0]), az)));
        return { hill: q.hill.slice(), fs: q.fs.slice(), blk: q.blk.slice() };
      }
      const r = { hill: new Float64Array(G), fs: new Float64Array(G), blk: new Float64Array(G) };
      around(c, (key, w) => {
        let q = cache.get(key);
        if (!q) cache.set(key, (q = this.direct(LEVELS[key % NODE], Math.floor(key / NODE) * DAZ)));
        for (let g = 0; g < G; g++) { r.hill[g] += w * q.hill[g]; r.fs[g] += w * q.fs[g]; r.blk[g] += w * q.blk[g]; }
      });
      return r;
    },
    *prepare(sun) {
      const need = new Map(), cells = new Map(), alone = []; // cells: göz → [geçişteki pay, o gözdeki anlar]
      let total = 0, done = 0, work = 0;
      const node = (key) => {
        const j = Math.floor(key / NODE), k = key % NODE;
        if (cache.has(key)) return;
        if (!need.has(j)) need.set(j, new Set());
        if (!need.get(j).has(k)) { need.get(j).add(k); total++; }
      };
      grid = new Set();
      for (let i = 0; i < sun.zenith.length; i++) if (sun.zenith[i] < 90 && sun.elevation[i] > 0) {
        const c = cellOf(sun.elevation[i], sun.azimuth[i]), it = mixed(c);
        let r = it.next();
        while (!r.done) { yield { done: 0, total: 1 }; r = it.next(); }
        if (!r.value) { around(c, node); continue; }
        const key = cellKey(c);
        if (!cells.has(key)) cells.set(key, [r.value, []]);
        cells.get(key)[1].push(i);
      }
      for (const [key, [, list]] of [...cells].sort((a, b) => b[1][0] - a[1][0] || a[0] - b[0])) {
        work += list.length * n;
        if (work > EXACT_WORK) { grid.add(key); for (const i of list) around(cellOf(sun.elevation[i], sun.azimuth[i]), node); } else for (const i of list) if (!exact.has(sunKey(sun.elevation[i], sun.azimuth[i]))) { alone.push(i); total++; }
      }
      for (const [j, set] of [...need].sort((a, b) => a[0] - b[0])) {
        const ks = [...set].sort((a, b) => a - b);
        for (const ok of column(j * DAZ, ks.map((k) => LEVELS[k]), (e, q) => cache.set(j * NODE + LEVELS.indexOf(e), q))) { if (ok) done++; yield { done, total }; }
      }
      for (const i of alone) {
        const el = sun.elevation[i], az = sun.azimuth[i];
        for (const ok of column(az, [Math.max(el, LEVELS[0])], (e, q) => exact.set(sunKey(el, az), q))) { if (ok) done++; yield { done, total }; }
      }
    },
    get nodes() { return cache.size + exact.size; },
  };
}

/** Öndeki masaların kapattığı gök payı: masada 3 × 20 noktada, sıraya dik düşey kesitte (2B) üst kenarların en büyük açısı */
function diffuseLoss(tabs, C, n, zLo, zHi, beta, add, out, mean) {
  const S = strips(C, n, 0, -1), b = beta * D2R, cb = Math.cos(b), list = [];
  for (let i = 0; i < n; i++) {
    const m = tabs[i].plane;
    list.length = 0;
    S.ahead(i, (k) => { if (zHi[k] > zLo[i] && C[12 * k + 10] < C[12 * i + 10]) list.push(12 * k); });
    let sum = 0;
    if (list.length) for (const f of [1 / 6, 1 / 2, 5 / 6]) for (let q = 0; q < 20; q++) {
      const [u, v, z] = planePoint(m, f * m.W, ((q + 0.5) / 20) * m.L);
      let best = 0;
      for (const o of list) {
        const ul = C[o + 9], ur = C[o + 6], dv = v - C[o + 10];
        if (u < ul || u > ur || !(dv > EPS)) continue;
        const r = (C[o + 11] + ((u - ul) / (ur - ul)) * (C[o + 8] - C[o + 11]) - z) / dv;
        if (r > best) best = r;
      }
      if (best > 0) sum += Math.max(0, (cb - Math.cos(Math.atan(best) + b)) / (1 + cb));
    }
    add(i, sum / 60, out);
  }
  return mean(out);
}
