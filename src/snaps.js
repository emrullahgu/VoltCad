// Nesne yakalama (OSNAP) geometrisi — saf, DOM'suz. Arayüz bağlantısı: src/ext/osnap.js.
//
// Şekil gösterimi (dünya koordinatı, 2B):
//   { t: 'seg', a:[x,y], b:[x,y], inf: 0|1|2 }            doğru parçası (0), a'dan başlayan ışın (1), sonsuz doğru (2)
//   { t: 'arc', c:[x,y], r, a0, a1, full }                 a0'dan a1'e saat yönü tersi yay (full: tam daire)
//   { t: 'ell', c:[x,y], m:[mx,my], ratio, u0, u1, full }  P(t) = c + m·cos t + n·sin t, n = (−my, mx)·ratio; t ∈ [u0, u1] (artan)
//
// Yöntemler:
//   Dik (PER)      : doğruya dik ayak  F = A + ((Q−A)·d)·d ; daire/yay: C ± r·(Q−C)/|Q−C| ; elips: (P(t)−Q)·P'(t) = 0 kökleri (örnekleme + ikiye bölme)
//   Teğet (TAN)    : daire: t = φ ± arccos(r/|Q−C|), φ = atan2(Q−C) ; elips: afin dönüşümle birim çembere indirgenir (teğetlik afin dönüşümde korunur)
//   Ortak teğet    : n·(C₂−C₁) = r₁ − s·r₂ (s = +1 dış, −1 iç), temas noktaları C₁ + r₁·n ve C₂ + s·r₂·n
//                    Yöntem QCAD ShapeAlgorithms.getTangents (GPL-3.0-or-later, qcad/scripts/ShapeAlgorithms.js) yaklaşımı
//                    izlenerek JavaScript'te baştan yazıldı (kod kopyalanmadı).
//   Görünür kesişim (APP): doğrular sonsuz, yaylar tam daire kabul edilerek kesişim.
//   Uzantı (EXT)   : edinilen uç noktadan dış yöndeki ışın / yayın devamı olan çember parçası üzerine izdüşüm.
//   Paralel (PAR)  : son noktadan edinilen doğrultuya paralel ışın üzerine izdüşüm.
//   M2P            : (A + B) / 2.
import { t } from './i18n.js';

const TAU = Math.PI * 2;
const EPS = 1e-12;

/** AutoCAD OSMODE bitleri */
export const OSMODE_BITS = { end: 1, mid: 2, center: 4, node: 8, quad: 16, int: 32, ins: 64, per: 128, tan: 256, nea: 512, app: 2048, ext: 4096, par: 8192 };
export const OSMODE_OFF = 16384;
/** AutoCAD varsayılanı 4133 (Ü1.1): uç, merkez, kesişim, uzantı. Kayıtlı tercihi olan kullanıcının maskesi korunur. */
export const DEFAULT_OSMODE = 4133;
export const SNAP_KINDS = Object.keys(OSMODE_BITS);
/** Yalnız yeni (bu modülün hesapladığı) türler */
export const EXTRA_KINDS = ['per', 'tan', 'nea', 'app', 'ext', 'par'];

export const SNAP_NAMES = {
  end: t('Uç nokta'), mid: t('Orta nokta'), center: t('Merkez'), node: t('Düğüm'), quad: t('Çeyrek'), int: t('Kesişim'), ins: t('Ekleme noktası'),
  per: t('Dik'), tan: t('Teğet'), nea: t('En yakın'), app: t('Görünür kesişim'), ext: t('Uzantı'), par: t('Paralel'),
};
export const SNAP_ABBR = { end: 'END', mid: 'MID', center: 'CEN', node: 'NOD', quad: 'QUA', int: 'INT', ins: 'INS', per: 'PER', tan: 'TAN', nea: 'NEA', app: 'APP', ext: 'EXT', par: 'PAR' };

// Komut satırı geçersiz kılma sözcükleri (AutoCAD + Türkçe). Türkçe karakterler önce sadeleştirilir.
const TOKENS = {
  END: 'end', ENDP: 'end', ENDPOINT: 'end', UC: 'end', UCNOKTA: 'end',
  MID: 'mid', MIDPOINT: 'mid', ORTA: 'mid', ORTANOKTA: 'mid',
  CEN: 'center', CENTER: 'center', MERKEZ: 'center',
  NOD: 'node', NODE: 'node', DUGUM: 'node',
  QUA: 'quad', QUAD: 'quad', QUADRANT: 'quad', CEYREK: 'quad',
  INT: 'int', INTERSECTION: 'int', KES: 'int', KESISIM: 'int',
  INS: 'ins', EKLEME: 'ins',
  PER: 'per', PERP: 'per', PERPENDICULAR: 'per', DIK: 'per',
  TAN: 'tan', TANGENT: 'tan', TEG: 'tan', TEGET: 'tan',
  NEA: 'nea', NEAR: 'nea', NEAREST: 'nea', YAKIN: 'nea', ENYAKIN: 'nea',
  APP: 'app', APPINT: 'app', GKES: 'app', GORUNURKESISIM: 'app',
  EXT: 'ext', EXTENSION: 'ext', UZANTI: 'ext',
  PAR: 'par', PARALLEL: 'par', PARALEL: 'par',
};
const CHAINS = { FROM: 'from', FRO: 'from', BAZDAN: 'from', M2P: 'm2p', MTP: 'm2p', IKIORTA: 'm2p' };
const NONE = new Set(['NON', 'NONE', 'YOK']);

export function normToken(s) {
  return String(s ?? '').trim().replace(/^[_'-]+/, '').toLocaleUpperCase('tr-TR')
    .replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C');
}

/** Nokta isteminde yazılan geçersiz kılma: {kind} | {chain:'from'|'m2p'} | {none:true} | null */
export function parseOverride(s) {
  const t = normToken(s);
  if (!t) return null;
  if (TOKENS[t]) return { kind: TOKENS[t] };
  if (CHAINS[t]) return { chain: CHAINS[t] };
  if (NONE.has(t)) return { none: true };
  return null;
}

/** "END,MID,PER" / "NONE" → OSMODE maskesi (tanınmayan sözcükte null) */
export function parseModeList(s) {
  const parts = String(s ?? '').split(/[\s,;]+/).map(normToken).filter(Boolean);
  if (!parts.length) return null;
  if (parts.length === 1 && (NONE.has(parts[0]) || parts[0] === 'OFF')) return 0;
  let m = 0;
  for (const p of parts) { const k = TOKENS[p]; if (!k) return null; m |= OSMODE_BITS[k]; }
  return m;
}

export function maskKinds(mask) {
  const s = new Set();
  for (const [k, b] of Object.entries(OSMODE_BITS)) if (mask & b) s.add(k);
  return s;
}
export function kindsMask(kinds) { let m = 0; for (const k of kinds) m |= OSMODE_BITS[k] || 0; return m; }

// ---------------- Vektör yardımcıları ----------------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const len = (a) => Math.hypot(a[0], a[1]);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const unit = (a) => { const L = len(a); return L > EPS ? [a[0] / L, a[1] / L] : null; };
export const normA = (a) => { a %= TAU; return a < 0 ? a + TAU : a; };

export function midBetween(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }

// ---------------- Şekil çıkarımı ----------------
/** Varlığın tam (eğri korunarak) şekilleri; desteklenmeyen türde null (çağıran tessellate edilmiş parçaları kullanır) */
export function entityShapes(e) {
  if (!e || e._xf) return null;
  const flip = e.extrusionDirection?.z < -0.5;
  const fx = flip ? -1 : 1;
  switch (e.type) {
    case 'LINE':
      return [{ t: 'seg', a: [e.startPoint.x, e.startPoint.y], b: [e.endPoint.x, e.endPoint.y], inf: 0 }];
    case 'XLINE': case 'RAY': {
      const p = e.firstPoint || e.basePoint || e.position, d = e.unitDirection || e.direction;
      if (!p || !d || Math.hypot(d.x, d.y) < EPS) return [];
      return [{ t: 'seg', a: [p.x, p.y], b: [p.x + d.x, p.y + d.y], inf: e.type === 'RAY' ? 1 : 2 }];
    }
    case 'CIRCLE':
      if (!(e.radius > 0)) return [];
      return [{ t: 'arc', c: [e.center.x * fx, e.center.y], r: e.radius, a0: 0, a1: TAU, full: true }];
    case 'ARC': {
      if (!(e.radius > 0)) return [];
      const a0 = flip ? Math.PI - e.endAngle : e.startAngle, a1 = flip ? Math.PI - e.startAngle : e.endAngle;
      return [arcShape([e.center.x * fx, e.center.y], e.radius, a0, a1)];
    }
    case 'ELLIPSE': {
      const m = [e.majorAxisEndPoint.x, e.majorAxisEndPoint.y];
      if (len(m) < EPS || !(e.axisRatio > 0)) return [];
      const t0 = e.startAngle ?? 0, t1 = e.endAngle ?? TAU;
      const u0 = flip ? t1 : t0, u1 = flip ? t0 : t1;
      let sw = normA(u1 - u0); const full = sw < 1e-9 || Math.abs(Math.abs(t1 - t0) - TAU) < 1e-9;
      if (full) sw = TAU;
      return [{ t: 'ell', c: [e.center.x, e.center.y], m, ratio: e.axisRatio, u0: full ? 0 : u0, u1: full ? TAU : u0 + sw, full }];
    }
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      if (e.flag & 6) return null; // eğri/spline uydurmalı: tessellate edilmiş geometri kullanılır
      const vs = (e.vertices || []).filter((v) => !(v.flag & 16));
      const n = vs.length, closed = (e.flag & 1) === 1, out = [];
      if (n < 2) return out;
      const segs = closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        const p = vs[i], q = vs[(i + 1) % n];
        const a = [p.x * fx, p.y], b = [q.x * fx, q.y];
        const bulge = (+p.bulge || 0) * fx;
        if (dist(a, b) < EPS) continue;
        out.push(Math.abs(bulge) < 1e-9 ? { t: 'seg', a, b, inf: 0 } : bulgeArc(a, b, bulge));
      }
      return out;
    }
    default: return null;
  }
}

function arcShape(c, r, a0, a1) {
  const sw = normA(a1 - a0);
  if (sw < 1e-12) return { t: 'arc', c, r, a0: 0, a1: TAU, full: true };
  return { t: 'arc', c, r, a0: normA(a0), a1: normA(a0) + sw, full: false };
}

/** Bulge'lı parça → yay şekli (θ = 4·atan b; b > 0 saat yönü tersi) */
export function bulgeArc(a, b, bulge) {
  const th = 4 * Math.atan(bulge);
  const d = sub(b, a), c = len(d);
  const r = c / (2 * Math.sin(th / 2));
  const m = midBetween(a, b), h = r * Math.cos(th / 2);
  const cx = m[0] - (h * d[1]) / c, cy = m[1] + (h * d[0]) / c;
  const sa = Math.atan2(a[1] - cy, a[0] - cx), ea = Math.atan2(b[1] - cy, b[0] - cx);
  return th > 0 ? arcShape([cx, cy], Math.abs(r), sa, ea) : arcShape([cx, cy], Math.abs(r), ea, sa);
}

/** Tessellate edilmiş çizgilerden imleç kutusundaki doğru parçaları (bloklar, spline vb.) */
export function primSegsNear(prims, x, y, tol, out = [], budget = 600) {
  for (const p of prims || []) {
    if (p.t !== 'pl' || p.infinite || p.point) continue;
    const r = p.pts, n = r.length + (p.closed ? 2 : 0);
    for (let i = 0; i + 3 < n && out.length < budget; i += 2) {
      const ax = r[i], ay = r[i + 1], bx = r[(i + 2) % r.length], by = r[(i + 3) % r.length];
      if (Math.max(ax, bx) < x - tol || Math.min(ax, bx) > x + tol || Math.max(ay, by) < y - tol || Math.min(ay, by) > y + tol) continue;
      if (Math.hypot(bx - ax, by - ay) < EPS) continue;
      out.push({ t: 'seg', a: [ax, ay], b: [bx, by], inf: 0, approx: true });
    }
  }
  return out;
}

// ---------------- Şekil sorguları ----------------
export const isRound = (sh) => sh.t === 'arc';
function sweepOf(sh) { return sh.full ? TAU : sh.t === 'arc' ? sh.a1 - sh.a0 : sh.u1 - sh.u0; }
/** Açı (yay) / parametre (elips) şeklin kapsamında mı */
export function inSweep(sh, ang, tol = 1e-9) {
  if (sh.full) return true;
  const s0 = sh.t === 'arc' ? sh.a0 : sh.u0;
  return normA(ang - s0) <= sweepOf(sh) + tol || normA(ang - s0) >= TAU - tol;
}
export function ellPoint(sh, t) {
  const [mx, my] = sh.m, nx = -my * sh.ratio, ny = mx * sh.ratio, c = Math.cos(t), s = Math.sin(t);
  return [sh.c[0] + mx * c + nx * s, sh.c[1] + my * c + ny * s];
}
function ellDeriv(sh, t) {
  const [mx, my] = sh.m, nx = -my * sh.ratio, ny = mx * sh.ratio, c = Math.cos(t), s = Math.sin(t);
  return [-mx * s + nx * c, -my * s + ny * c];
}
const arcPoint = (sh, a) => [sh.c[0] + sh.r * Math.cos(a), sh.c[1] + sh.r * Math.sin(a)];

/** Şeklin uç noktaları (açık şekiller) */
export function endpointsOf(sh) {
  if (sh.t === 'seg') return sh.inf === 0 ? [sh.a, sh.b] : sh.inf === 1 ? [sh.a] : [];
  if (sh.full) return [];
  if (sh.t === 'arc') return [arcPoint(sh, sh.a0), arcPoint(sh, sh.a1)];
  return [ellPoint(sh, sh.u0), ellPoint(sh, sh.u1)];
}

/** Doğruda parametre: t ∈ ℝ, ayak noktası */
function segProj(sh, q) {
  const d = sub(sh.b, sh.a), L2 = dot(d, d);
  const t = L2 > EPS ? dot(sub(q, sh.a), d) / L2 : 0;
  return { t, p: [sh.a[0] + d[0] * t, sh.a[1] + d[1] * t] };
}
function clampSeg(sh, t) { return sh.inf === 2 ? t : sh.inf === 1 ? Math.max(0, t) : Math.min(1, Math.max(0, t)); }

/** Elipste (P(t) − Q)·P'(t) = 0 kökleri (tam elips üzerinde, [0, 2π)) */
function ellStationary(sh, q) {
  const f = (t) => dot(sub(ellPoint(sh, t), q), ellDeriv(sh, t));
  const N = 144, roots = [];
  let t0 = 0, f0 = f(0);
  for (let i = 1; i <= N; i++) {
    const t1 = (TAU * i) / N, f1 = f(t1);
    if (f0 === 0) roots.push(t0);
    else if (f0 * f1 < 0) {
      let lo = t0, hi = t1, flo = f0;
      for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2, fm = f(mid); if (flo * fm <= 0) hi = mid; else { lo = mid; flo = fm; } }
      roots.push((lo + hi) / 2);
    }
    t0 = t1; f0 = f1;
  }
  return roots;
}

/** Şekil üzerinde Q'ya en yakın nokta: {p, d} */
export function closestOn(sh, q) {
  if (sh.t === 'seg') {
    const { t } = segProj(sh, q); const tc = clampSeg(sh, t);
    const p = [sh.a[0] + (sh.b[0] - sh.a[0]) * tc, sh.a[1] + (sh.b[1] - sh.a[1]) * tc];
    return { p, d: dist(p, q) };
  }
  if (sh.t === 'arc') {
    const v = sub(q, sh.c);
    const ang = len(v) > EPS ? Math.atan2(v[1], v[0]) : sh.a0;
    if (inSweep(sh, ang)) { const p = arcPoint(sh, ang); return { p, d: dist(p, q) }; }
    const e = endpointsOf(sh), d0 = dist(e[0], q), d1 = dist(e[1], q);
    return d0 <= d1 ? { p: e[0], d: d0 } : { p: e[1], d: d1 };
  }
  let best = null;
  const cand = ellStationary(sh, q).filter((t) => inSweep(sh, t)).map((t) => ellPoint(sh, t)).concat(endpointsOf(sh));
  for (const p of cand) { const d = dist(p, q); if (!best || d < best.d) best = { p, d }; }
  return best || { p: [...sh.c], d: dist(sh.c, q) };
}

/** Q'dan şekle dik ayak noktaları (doğruda uzantı dahil; yay/elipste yalnız kapsam içi) */
export function perpFeet(sh, q) {
  if (sh.t === 'seg') return [segProj(sh, q).p];
  if (sh.t === 'arc') {
    const u = unit(sub(q, sh.c));
    if (!u) return []; // merkezden her doğrultu dik: belirsiz
    return [1, -1].map((s) => [sh.c[0] + s * sh.r * u[0], sh.c[1] + s * sh.r * u[1]])
      .filter((p) => inSweep(sh, Math.atan2(p[1] - sh.c[1], p[0] - sh.c[0])));
  }
  return ellStationary(sh, q).filter((t) => inSweep(sh, t)).map((t) => ellPoint(sh, t));
}

/** Q'dan daire/yay/elipse teğet temas noktaları (Q içerideyse boş) */
export function tangentPts(sh, q) {
  if (sh.t === 'arc') {
    const v = sub(q, sh.c), d = len(v);
    if (d <= sh.r * (1 + 1e-12)) return [];
    const phi = Math.atan2(v[1], v[0]), al = Math.acos(sh.r / d);
    return [phi + al, phi - al].filter((a) => inSweep(sh, a)).map((a) => arcPoint(sh, a));
  }
  if (sh.t === 'ell') {
    // afin dönüşüm: q − c = u·m + v·n  →  birim çember; teğetlik afin dönüşümde korunur
    const [mx, my] = sh.m, n = [-my * sh.ratio, mx * sh.ratio], w = sub(q, sh.c);
    const u = dot(w, sh.m) / dot(sh.m, sh.m), v = dot(w, n) / dot(n, n), d = Math.hypot(u, v);
    if (d <= 1 + 1e-12) return [];
    const phi = Math.atan2(v, u), al = Math.acos(1 / d);
    return [phi + al, phi - al].filter((t) => inSweep(sh, t)).map((t) => ellPoint(sh, t));
  }
  return [];
}

/**
 * İki çemberin ortak teğetleri: [{a: C₁ üzerindeki temas, b: C₂ üzerindeki temas, inner}]
 * (QCAD ShapeAlgorithms.getTangents yaklaşımı, GPL-3.0-or-later — yeniden yazıldı)
 */
export function circleTangents(c1, r1, c2, r2) {
  const v = sub(c2, c1), d = len(v), out = [];
  if (d < EPS) return out;
  const vx = v[0] / d, vy = v[1] / d;
  for (const s of [1, -1]) {
    const c = (r1 - s * r2) / d;
    if (c * c > 1 + 1e-12) continue;
    const h = Math.sqrt(Math.max(0, 1 - c * c));
    for (const k of h < 1e-12 ? [1] : [1, -1]) {
      const nx = vx * c - k * h * vy, ny = vy * c + k * h * vx;
      out.push({ a: [c1[0] + r1 * nx, c1[1] + r1 * ny], b: [c2[0] + s * r2 * nx, c2[1] + s * r2 * ny], inner: s < 0 });
    }
  }
  return out;
}

// ---------------- Kesişimler (uzatılmış) ----------------
export function lineLine(a1, a2, b1, b2) {
  const d1 = sub(a2, a1), d2 = sub(b2, b1), den = cross(d1, d2);
  if (Math.abs(den) < EPS * len(d1) * len(d2) || Math.abs(den) < 1e-300) return [];
  const t = cross(sub(b1, a1), d2) / den;
  return [[a1[0] + d1[0] * t, a1[1] + d1[1] * t]];
}
export function lineCircle(a, b, c, r) {
  const d = sub(b, a), L2 = dot(d, d);
  if (L2 < EPS) return [];
  const f = sub(a, c), B = 2 * dot(f, d), C = dot(f, f) - r * r, disc = B * B - 4 * L2 * C;
  if (disc < -1e-12 * Math.max(1, B * B)) return [];
  const sq = Math.sqrt(Math.max(0, disc));
  const ts = sq < 1e-12 * Math.max(1, Math.abs(B)) ? [-B / (2 * L2)] : [(-B + sq) / (2 * L2), (-B - sq) / (2 * L2)];
  return ts.map((t) => [a[0] + d[0] * t, a[1] + d[1] * t]);
}
export function circleCircle(c1, r1, c2, r2) {
  const v = sub(c2, c1), d = len(v);
  if (d < EPS || d > r1 + r2 + 1e-12 * (r1 + r2) || d < Math.abs(r1 - r2) - 1e-12 * (r1 + r2)) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const m = [c1[0] + (v[0] * a) / d, c1[1] + (v[1] * a) / d];
  if (h < 1e-12 * r1) return [m];
  return [[m[0] - (v[1] * h) / d, m[1] + (v[0] * h) / d], [m[0] + (v[1] * h) / d, m[1] - (v[0] * h) / d]];
}
/** Görünür kesişim: doğrular sonsuz, yaylar tam daire (elips desteklenmez) */
export function extIntersections(s1, s2) {
  if (s1 === s2) return [];
  if (s1.t === 'seg' && s2.t === 'seg') return lineLine(s1.a, s1.b, s2.a, s2.b);
  if (s1.t === 'seg' && s2.t === 'arc') return lineCircle(s1.a, s1.b, s2.c, s2.r);
  if (s1.t === 'arc' && s2.t === 'seg') return lineCircle(s2.a, s2.b, s1.c, s1.r);
  if (s1.t === 'arc' && s2.t === 'arc') return circleCircle(s1.c, s1.r, s2.c, s2.r);
  return [];
}

// ---------------- Uzantı ve paralel ----------------
/** Uç noktadan uzantı edinimi: doğru → dış yönlü ışın, yay → yayın devamı (elips: yok) */
export function extAcqOf(sh, endIdx) {
  if (sh.t === 'seg' && sh.inf === 0) {
    const p = endIdx ? sh.b : sh.a, o = endIdx ? sh.a : sh.b, d = unit(sub(p, o));
    return d ? { t: 'line', p: [...p], d } : null;
  }
  if (sh.t === 'arc' && !sh.full) return { t: 'arc', p: arcPoint(sh, endIdx ? sh.a1 : sh.a0), c: [...sh.c], r: sh.r, a0: sh.a0, a1: sh.a1 };
  return null;
}
/** Uzantı yakalaması: {p, perp, from} | null */
export function extensionSnap(acq, q, tol) {
  if (acq.t === 'line') {
    const v = sub(q, acq.p), s = dot(v, acq.d), perp = Math.abs(cross(acq.d, v));
    if (s <= tol * 0.5 || perp > tol) return null;
    return { p: [acq.p[0] + acq.d[0] * s, acq.p[1] + acq.d[1] * s], perp, from: acq.p };
  }
  const v = sub(q, acq.c), d = len(v);
  if (d < EPS || Math.abs(d - acq.r) > tol) return null;
  const ang = Math.atan2(v[1], v[0]);
  if (inSweep({ t: 'arc', a0: acq.a0, a1: acq.a1, full: false }, ang, 1e-6)) return null; // yayın kendisi
  const p = [acq.c[0] + acq.r * Math.cos(ang), acq.c[1] + acq.r * Math.sin(ang)];
  if (dist(p, acq.p) <= tol * 0.5) return null;
  return { p, perp: Math.abs(d - acq.r), from: acq.p, arc: { c: acq.c, r: acq.r } };
}
/** İki doğrusal uzantı ışınının kesişimi (ikisinin de dış yönünde) */
export function extExtIntersection(a1, a2) {
  if (a1.t !== 'line' || a2.t !== 'line') return null;
  const den = cross(a1.d, a2.d);
  if (Math.abs(den) < 1e-9) return null;
  const w = sub(a2.p, a1.p), s = cross(w, a2.d) / den, t = cross(w, a1.d) / den;
  if (s < -1e-9 || t < -1e-9) return null;
  return [a1.p[0] + a1.d[0] * s, a1.p[1] + a1.d[1] * s];
}
/** Paralel yakalaması: B tabanından d doğrultusundaki doğruya izdüşüm */
export function parallelSnap(base, d, q, tol) {
  const v = sub(q, base), s = dot(v, d), perp = Math.abs(cross(d, v));
  if (perp > tol || Math.abs(s) <= tol) return null;
  return { p: [base[0] + d[0] * s, base[1] + d[1] * s], perp };
}
/** Doğru parçasının birim doğrultusu (PAR edinimi; eğrilerde null) */
export const dirOf = (sh) => (sh.t === 'seg' ? unit(sub(sh.b, sh.a)) : null);

// ---------------- Ertelenmiş dik / teğet ----------------
const nearestTo = (pts, ref) => { let b = null, bd = Infinity; for (const p of pts) { const d = dist(p, ref); if (d < bd) { bd = d; b = p; } } return b; };

/** Ertelenmiş ilk noktayı (def = {k:'tan'|'per', sh, pick}) ikinci nokta Q'ya göre çözer */
export function resolveDeferred(def, q) {
  const pts = def.k === 'tan' ? tangentPts(def.sh, q) : perpFeet(def.sh, q);
  return nearestTo(pts, def.pick) || [...def.pick];
}

/**
 * Ertelenmiş ilk nokta + ikinci nesne çözümü: {a: ilk nokta, b: ikinci nokta} | null
 *   TAN–TAN: iki çemberin ortak teğeti; TAN–PER: çembere teğet, doğruya dik; PER–TAN: doğruya dik, çembere teğet.
 */
export function pairSolution(def, sh2, k2, cursor) {
  const s1 = def.sh, sols = [];
  if (def.k === 'tan' && k2 === 'tan' && s1.t === 'arc' && sh2.t === 'arc') {
    for (const s of circleTangents(s1.c, s1.r, sh2.c, sh2.r)) {
      if (dist(s.a, s.b) < EPS) continue;
      if (inSweep(s1, Math.atan2(s.a[1] - s1.c[1], s.a[0] - s1.c[0])) && inSweep(sh2, Math.atan2(s.b[1] - sh2.c[1], s.b[0] - sh2.c[0]))) sols.push(s);
    }
  } else if (def.k === 'tan' && k2 === 'per' && s1.t === 'arc' && sh2.t === 'seg') {
    const d = dirOf(sh2);
    if (d) for (const s of [1, -1]) {
      const a = [s1.c[0] + s * s1.r * d[0], s1.c[1] + s * s1.r * d[1]];
      if (inSweep(s1, Math.atan2(a[1] - s1.c[1], a[0] - s1.c[0]))) sols.push({ a, b: segProj(sh2, a).p });
    }
  } else if (def.k === 'per' && k2 === 'tan' && s1.t === 'seg' && sh2.t === 'arc') {
    const d = dirOf(s1);
    if (d) for (const s of [1, -1]) {
      const b = [sh2.c[0] + s * sh2.r * d[0], sh2.c[1] + s * sh2.r * d[1]];
      if (inSweep(sh2, Math.atan2(b[1] - sh2.c[1], b[0] - sh2.c[0]))) sols.push({ a: segProj(s1, b).p, b });
    }
  }
  let best = null, bs = Infinity;
  for (const s of sols) { const sc = dist(s.a, def.pick) + dist(s.b, cursor); if (sc < bs) { bs = sc; best = s; } }
  return best;
}

// ---------------- Aday toplama ----------------
/**
 * Yeni yakalama türlerinin adayları. Her aday {x, y, k, d} — d: karşılaştırma uzaklığı (küçük kazanır, < tol).
 * Öncelik: uç/orta/kesişim gibi nokta yakalamaları imlece 0,6·tol içindeyse dik/teğetten, dik/teğet de en yakından,
 * uzantı ve paralelden önce gelir (AutoCAD davranışına benzer).
 * o: {x, y, tol, kinds:Set, near:[{sh, d}], base, deferred, override, extAcq:[], parAcq:[{d}], hov:[sh]}
 */
export function collectSnaps(o) {
  const { x, y, tol, kinds, near = [], base = null, deferred = null, override = false, extAcq = [], parAcq = [], hov = [] } = o;
  const q = [x, y], out = [];
  const pd = (p) => dist(p, q);
  const add = (c) => { if (Number.isFinite(c.x) && Number.isFinite(c.y) && c.d < tol) out.push(c); };
  const objW = (dObj, p) => Math.min(Math.max(dObj, 0.6 * tol), pd(p));
  if (deferred) {
    for (const { sh, d } of near) {
      for (const k of ['tan', 'per']) {
        if (!kinds.has(k) || (k === 'tan' && sh.t !== 'arc') || (k === 'per' && sh.t !== 'seg')) continue;
        const s = pairSolution(deferred, sh, k, q);
        if (s) add({ x: s.b[0], y: s.b[1], k, d: objW(d, s.b), pair: s.a });
      }
    }
  } else if (base) {
    for (const { sh, d } of near) {
      if (kinds.has('per')) { const p = nearestTo(perpFeet(sh, base), q); if (p && dist(p, base) > EPS) add({ x: p[0], y: p[1], k: 'per', d: objW(d, p), from: [...base] }); }
      if (kinds.has('tan') && sh.t !== 'seg') { const p = nearestTo(tangentPts(sh, base), q); if (p) add({ x: p[0], y: p[1], k: 'tan', d: objW(d, p), from: [...base] }); }
    }
  } else if (override) {
    // son nokta yok: ertelenmiş dik/teğet (ikinci nokta belirlenince çözülür)
    for (const { sh, d } of near) {
      for (const k of ['per', 'tan']) {
        if (!kinds.has(k) || (k === 'tan' && sh.t === 'seg')) continue;
        const c = closestOn(sh, q);
        add({ x: c.p[0], y: c.p[1], k, d: c.d, def: sh, deferred: true });
      }
    }
  }
  if (kinds.has('nea')) {
    for (const { sh } of near) { const c = closestOn(sh, q); add({ x: c.p[0], y: c.p[1], k: 'nea', d: Math.max(c.d, 0.92 * tol) }); }
  }
  if (kinds.has('app')) {
    const nearSh = near.slice(0, 12).map((n) => n.sh), pool = [...nearSh];
    for (const h of hov) if (!pool.includes(h) && pool.length < 16) pool.push(h);
    for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) {
      for (const p of extIntersections(pool[i], pool[j])) {
        const dp = pd(p);
        if (dp < tol) add({ x: p[0], y: p[1], k: 'app', d: dp * 0.97 });
        else if (override && (nearSh.includes(pool[i]) !== nearSh.includes(pool[j]))) {
          const sNear = nearSh.includes(pool[i]) ? pool[i] : pool[j];
          add({ x: p[0], y: p[1], k: 'app', d: Math.max(near.find((n) => n.sh === sNear).d, 0.7 * tol) });
        }
      }
    }
  }
  if (kinds.has('ext')) {
    for (const a of extAcq) { const s = extensionSnap(a, q, tol); if (s) add({ x: s.p[0], y: s.p[1], k: 'ext', d: Math.max(s.perp, 0.8 * tol), from: s.from, arc: s.arc }); }
    for (let i = 0; i < extAcq.length; i++) for (let j = i + 1; j < extAcq.length; j++) {
      const p = extExtIntersection(extAcq[i], extAcq[j]);
      if (p && pd(p) < tol) add({ x: p[0], y: p[1], k: 'ext', d: pd(p) * 0.9, from: extAcq[i].p, from2: extAcq[j].p });
    }
  }
  if (kinds.has('par') && base) {
    for (const a of parAcq) { const s = parallelSnap(base, a.d, q, tol); if (s) add({ x: s.p[0], y: s.p[1], k: 'par', d: Math.max(s.perp, 0.85 * tol), from: [...base], dir: a.d, at: a.at }); }
  }
  return out;
}

/** En küçük d'li aday (d < bd), yoksa null */
export function bestOf(cands, bd = Infinity) {
  let best = null;
  for (const c of cands) if (c.d < bd) { bd = c.d; best = c; }
  return best;
}

// ---------------- İşaret (glyph) çizimi ----------------
/** AutoCAD benzeri yakalama işareti yolu (çağıran beginPath / stroke yapar); s: yarı boyut (piksel) */
export function glyphPath(ctx, k, x, y, s = 6) {
  switch (k) {
    case 'end': ctx.rect(x - s, y - s, 2 * s, 2 * s); break;
    case 'mid': ctx.moveTo(x, y - s - 1); ctx.lineTo(x + s + 1, y + s - 1); ctx.lineTo(x - s - 1, y + s - 1); ctx.closePath(); break;
    case 'center': ctx.moveTo(x + s, y); ctx.arc(x, y, s, 0, TAU); break;
    case 'node': ctx.moveTo(x + s, y); ctx.arc(x, y, s, 0, TAU); ctx.moveTo(x - s * 0.7, y - s * 0.7); ctx.lineTo(x + s * 0.7, y + s * 0.7); ctx.moveTo(x - s * 0.7, y + s * 0.7); ctx.lineTo(x + s * 0.7, y - s * 0.7); break;
    case 'quad': ctx.moveTo(x, y - s - 1); ctx.lineTo(x + s + 1, y); ctx.lineTo(x, y + s + 1); ctx.lineTo(x - s - 1, y); ctx.closePath(); break;
    case 'int': ctx.moveTo(x - s, y - s); ctx.lineTo(x + s, y + s); ctx.moveTo(x - s, y + s); ctx.lineTo(x + s, y - s); break;
    case 'ins': ctx.moveTo(x - s, y - s); ctx.lineTo(x + s * 0.2, y - s); ctx.lineTo(x + s * 0.2, y - s * 0.2); ctx.lineTo(x + s, y - s * 0.2); ctx.lineTo(x + s, y + s); ctx.lineTo(x - s * 0.2, y + s); ctx.lineTo(x - s * 0.2, y + s * 0.2); ctx.lineTo(x - s, y + s * 0.2); ctx.closePath(); break;
    case 'per': ctx.moveTo(x - s, y - s); ctx.lineTo(x - s, y + s); ctx.lineTo(x + s, y + s); ctx.moveTo(x - s, y); ctx.lineTo(x, y); ctx.lineTo(x, y + s); break;
    case 'tan': ctx.moveTo(x + s * 0.8, y + s * 0.2); ctx.arc(x, y + s * 0.2, s * 0.8, 0, TAU); ctx.moveTo(x - s, y - s * 0.6); ctx.lineTo(x + s, y - s * 0.6); break;
    case 'nea': ctx.moveTo(x - s, y - s); ctx.lineTo(x + s, y - s); ctx.lineTo(x - s, y + s); ctx.lineTo(x + s, y + s); ctx.closePath(); break;
    case 'app': ctx.rect(x - s, y - s, 2 * s, 2 * s); ctx.moveTo(x - s, y - s); ctx.lineTo(x + s, y + s); ctx.moveTo(x - s, y + s); ctx.lineTo(x + s, y - s); break;
    case 'ext': ctx.moveTo(x - s, y); ctx.lineTo(x + s, y); ctx.moveTo(x, y - s); ctx.lineTo(x, y + s); ctx.moveTo(x + s * 0.5 + 2, y); ctx.arc(x, y, s * 0.5 + 2, 0, TAU); break;
    case 'par': ctx.moveTo(x - s, y + s * 0.4); ctx.lineTo(x - s * 0.1, y - s); ctx.moveTo(x + s * 0.1, y + s); ctx.lineTo(x + s, y - s * 0.4); break;
    default: ctx.rect(x - s, y - s, 2 * s, 2 * s); ctx.moveTo(x - s, y); ctx.lineTo(x + s, y);
  }
}
