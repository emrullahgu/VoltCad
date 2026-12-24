// CIRCLE 3P / 2P istemlerinde TAN: üç nesneye (doğru, daire/yay, nokta karışık) teğet daire — Apollonius problemi. Saf geometri.
//
// Bilinmeyenler (x, y, r). Doğru: n·X − r·s = n·a. Daire ya da nokta (R = 0): |X − c|² = (r + s·R)². s = ±1 dış/iç
// teğetliktir; ikinci dereceli denklemler birbirinden çıkarılınca doğrusallaşır, geriye en çok bir ikinci derece kalır.
import { pieceEntity } from './cmdgeom.js';

const hyp = Math.hypot;

/** Seçilen nesne parçası → koşul; doğru, yay ve daire dışında null */
export function tangentTo(e, p) {
  const q = e && pieceEntity(e, p);
  if (q?.type === 'LINE') {
    const a = [q.startPoint.x, q.startPoint.y], d = [q.endPoint.x - a[0], q.endPoint.y - a[1]], L = hyp(d[0], d[1]);
    return L > 0 ? { t: 'line', a, n: [-d[1] / L, d[0] / L], p } : null;
  }
  if (q?.type === 'CIRCLE' || q?.type === 'ARC') return { t: 'circ', c: [q.center.x * (q.extrusionDirection?.z < -0.5 ? -1 : 1), q.center.y], r: q.radius, p };
  return null;
}
export const through = (p) => ({ t: 'pt', c: [p[0], p[1]], r: 0, p });

/** Çözüm dairesinin nesneye değdiği nokta */
function touch(k, x, y, r) {
  if (k.t === 'pt') return k.c;
  if (k.t === 'line') { const d = (x - k.a[0]) * k.n[0] + (y - k.a[1]) * k.n[1]; return [x - d * k.n[0], y - d * k.n[1]]; }
  const dx = x - k.c[0], dy = y - k.c[1], L = hyp(dx, dy);
  if (!(L > 1e-12 * (r + k.r))) return null; // eşmerkezli: teğet değil
  const s = Math.abs(L - (r + k.r)) <= Math.abs(L - Math.abs(r - k.r)) ? 1 : (r > k.r ? -1 : 1);
  return [k.c[0] + (dx / L) * k.r * s, k.c[1] + (dy / L) * k.r * s];
}

/** Üç koşula uyan bütün daireler [{c, r, tp}] */
export function tangentCircles(ks) {
  if (ks.length !== 3) return [];
  // sayısal koşul: yerel başlangıç noktası (büyük koordinatlar) ve birim ölçek
  const ref = ks.map((k) => k.p || k.c || k.a), o = [(ref[0][0] + ref[1][0] + ref[2][0]) / 3, (ref[0][1] + ref[1][1] + ref[2][1]) / 3];
  const S = Math.max(1e-12, ...ref.map((p) => hyp(p[0] - o[0], p[1] - o[1])), ...ks.map((k) => k.r || 0));
  const loc = (p) => [(p[0] - o[0]) / S, (p[1] - o[1]) / S];
  const K = ks.map((k) => (k.t === 'line' ? { ...k, a: loc(k.a) } : { ...k, c: loc(k.c), r: k.r / S }));
  const out = [];
  for (let bits = 0; bits < 8; bits++) {
    if (K.some((k, i) => k.t === 'pt' && (bits >> i) & 1)) continue;
    const lin = [], quad = [];
    K.forEach((k, i) => {
      const s = (bits >> i) & 1 ? -1 : 1;
      if (k.t === 'line') lin.push([k.n[0], k.n[1], -s, k.n[0] * k.a[0] + k.n[1] * k.a[1]]); // A x + B y + C r = D
      else quad.push([-2 * k.c[0], -2 * k.c[1], -2 * s * k.r, k.r * k.r - k.c[0] ** 2 - k.c[1] ** 2]); // x²+y²−r² + A x + B y + C r = D
    });
    for (let i = 1; i < quad.length; i++) lin.push(quad[i].map((v, j) => v - quad[0][j]));
    for (const [x, y, r] of quad.length ? lineQuad(lin, quad[0]) : solve3(lin)) if (r > 1e-9 && Number.isFinite(r) && r < 1e9) out.push([x, y, r]);
  }
  const res = [];
  for (const [x, y, r] of out) {
    const tp = K.map((k) => touch(k, x, y, r));
    if (tp.some((p, i) => !p || Math.abs(hyp(p[0] - x, p[1] - y) - r) > 1e-7 * Math.max(1, r) || (K[i].t === 'line' && Math.abs(Math.abs((x - K[i].a[0]) * K[i].n[0] + (y - K[i].a[1]) * K[i].n[1]) - r) > 1e-7 * Math.max(1, r)))) continue;
    if (res.some((q) => hyp(q.x - x, q.y - y) < 1e-9 && Math.abs(q.r - r) < 1e-9)) continue;
    res.push({ x, y, r, c: [x * S + o[0], y * S + o[1]], tp: tp.map((p) => [p[0] * S + o[0], p[1] * S + o[1]]) });
  }
  return res.map((q) => ({ c: q.c, r: q.r * S, tp: q.tp }));
}

function solve3(m) {
  const det = (a, b, c) => a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  const D = det(...m);
  if (Math.abs(D) < 1e-12) return [];
  return [[0, 1, 2].map((k) => det(...m.map((r) => [0, 1, 2].map((j) => (j === k ? r[3] : r[j])))) / D)];
}
/** İki düzlemin ortak doğrusu ile x²+y²−r² + A x + B y + C r = D yüzeyinin kesişimi */
function lineQuad([p, q], [A, B, C, D]) {
  const d = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]], L2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
  if (L2 < 1e-20) return [];
  const base = solve3([p, q, [...d, 0]])[0];
  if (!base) return [];
  const L = Math.sqrt(L2), [u, v, w] = d.map((x) => x / L), [x, y, z] = base;
  const a = u * u + v * v - w * w, b = 2 * (x * u + y * v - z * w) + A * u + B * v + C * w, c = x * x + y * y - z * z + A * x + B * y + C * z - D;
  let ts;
  if (Math.abs(a) < 1e-12) ts = Math.abs(b) < 1e-12 ? [] : [-c / b];
  else { let k = b * b - 4 * a * c; if (k < 0 && k > -1e-12 * Math.max(1, b * b)) k = 0; if (k < 0) return []; const s = Math.sqrt(k), h = -0.5 * (b + (b < 0 ? -s : s)); ts = h ? [h / a, c / h] : [0]; }
  return ts.map((t) => [x + t * u, y + t * v, z + t * w]);
}

/** Teğet noktaları seçim noktalarına en yakın daire: {c, r} | null */
export function tangentCircle(ks) {
  let best = null, bd = Infinity;
  for (const q of tangentCircles(ks)) {
    const d = q.tp.reduce((s, p, i) => s + hyp(p[0] - ks[i].p[0], p[1] - ks[i].p[1]), 0);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

/** CIRCLE 2P: çapın iki ucu; TAN ucunda çap nesneye diktir → [a, b] | null */
export function tangentDiameter(k1, k2) {
  const foot = (k, q) => { // q'dan nesneye dik ayaklar; seçime yakını
    if (k.t === 'pt') return k.c;
    if (k.t === 'line') { const d = (q[0] - k.a[0]) * k.n[0] + (q[1] - k.a[1]) * k.n[1]; return [q[0] - d * k.n[0], q[1] - d * k.n[1]]; }
    const dx = q[0] - k.c[0], dy = q[1] - k.c[1], L = hyp(dx, dy);
    if (!(L > 0)) return null;
    const c = [1, -1].map((s) => [k.c[0] + (s * dx * k.r) / L, k.c[1] + (s * dy * k.r) / L]);
    return hyp(c[0][0] - k.p[0], c[0][1] - k.p[1]) <= hyp(c[1][0] - k.p[0], c[1][1] - k.p[1]) ? c[0] : c[1];
  };
  // doğru + daire: çap doğruya diktir ve merkezden geçer (doğru merkezden geçse de yön bellidir); seçime yakın uç
  const along = (k, n) => { const c = [1, -1].map((s) => [k.c[0] + s * n[0] * k.r, k.c[1] + s * n[1] * k.r]); return hyp(c[0][0] - k.p[0], c[0][1] - k.p[1]) <= hyp(c[1][0] - k.p[0], c[1][1] - k.p[1]) ? c[0] : c[1]; };
  let a, b;
  if (k1.t === 'pt') { a = k1.c; b = foot(k2, a); }
  else if (k2.t === 'pt') { b = k2.c; a = foot(k1, b); }
  else if (k1.t === 'line' && k2.t === 'line') { if (Math.abs(k1.n[0] * k2.n[1] - k1.n[1] * k2.n[0]) > 1e-9) return null; a = foot(k1, k1.p); b = foot(k2, a); } // paralel doğrular
  else if (k1.t === 'line') { b = along(k2, k1.n); a = foot(k1, k2.c); }
  else if (k2.t === 'line') { a = along(k1, k2.n); b = foot(k2, k1.c); }
  else { a = foot(k1, k2.c); b = foot(k2, k1.c); }
  return a && b && hyp(a[0] - b[0], a[1] - b[1]) > 1e-12 ? [a, b] : null;
}
