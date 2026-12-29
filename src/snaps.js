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
import { t, tc } from './i18n.js';
import { ocsMatrix, ocsApply, isTiltedOcs, isTilted, ellipseAxes, planeCopy, normalOf } from './ocs.js';
import { tess, minsertGrid, mul, translate, rotate, scale as scaleM, I as IDENT, inBlockChain } from './geometry.js';
import { infPrim } from './infline.js'; // XLINE / RAY


const TAU = Math.PI * 2;
const EPS = 1e-12;

/** AutoCAD OSMODE bitleri (Ü1.7: 1024 = GCEN geometrik merkez, AutoCAD 2016+) */
export const OSMODE_BITS = { end: 1, mid: 2, center: 4, node: 8, quad: 16, int: 32, ins: 64, per: 128, tan: 256, nea: 512, gcen: 1024, app: 2048, ext: 4096, par: 8192 };
export const OSMODE_OFF = 16384;
/** AutoCAD varsayılanı 4133 (Ü1.1): uç, merkez, kesişim, uzantı. Kayıtlı tercihi olan kullanıcının maskesi korunur. */
export const DEFAULT_OSMODE = 4133;
export const SNAP_KINDS = Object.keys(OSMODE_BITS);
/** Yalnız yeni (bu modülün hesapladığı) türler */
export const EXTRA_KINDS = ['per', 'tan', 'nea', 'app', 'ext', 'par'];

export const SNAP_NAMES = {
  end: t('Uç nokta'), mid: t('Orta nokta'), center: t('Merkez'), node: tc('yakalama', 'Düğüm'), quad: t('Çeyrek'), int: t('Kesişim'), ins: t('Ekleme noktası'),
  per: t('Dik'), tan: t('Teğet'), nea: t('En yakın'), app: t('Görünür kesişim'), ext: t('Uzantı'), par: t('Paralel'), gcen: t('Geometrik merkez'),
};
export const SNAP_ABBR = { end: 'END', mid: 'MID', center: 'CEN', node: 'NOD', quad: 'QUA', int: 'INT', ins: 'INS', per: 'PER', tan: 'TAN', nea: 'NEA', app: 'APP', ext: 'EXT', par: 'PAR', gcen: 'GCEN' };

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
  GCEN: 'gcen', GCE: 'gcen', GEOMETRICCENTER: 'gcen', GMERKEZ: 'gcen', GEOMERKEZ: 'gcen',
};
const CHAINS = { FROM: 'from', FRO: 'from', BAZDAN: 'from', M2P: 'm2p', MTP: 'm2p', IKIORTA: 'm2p', TT: 'tt', GECICIIZ: 'tt', GIZ: 'tt' };
const NONE = new Set(['NON', 'NONE', 'YOK']);

export function normToken(s) {
  return String(s ?? '').trim().replace(/^[_'-]+/, '').toLocaleUpperCase('tr-TR')
    .replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C');
}

/** Nokta isteminde yazılan geçersiz kılma: {kind} | {chain:'from'|'m2p'|'tt'} | {filter:'x'|'y'|'z'|'xy'|'xz'|'yz'} | {none:true} | null */
export function parseOverride(s) {
  const f = parseFilter(s);
  if (f) return { filter: f };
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

export function midBetween(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, ...(a.length + b.length > 4 ? [((a[2] || 0) + (b[2] || 0)) / 2] : [])]; }

/**
 * r6: sonsuz doğrunun / ışının ikinci noktası. p + d yazılsaydı büyük koordinatta doğrultu yuvarlanırdı (Y ≈ 4,5 milyonda
 * 1 birimlik vektörün hatası 1000 birim ötede 5e-7 olur); nokta koordinat büyüklüğü kadar (2'nin kuvveti) uzağa konur.
 */
export function along(p, d) {
  const m = Math.max(Math.abs(p[0]), Math.abs(p[1])), k = m > 1 && Number.isFinite(m) ? 2 ** Math.ceil(Math.log2(m)) : 1;
  return [p[0] + d[0] * k, p[1] + d[1] * k];
}

// ---------------- Şekil çıkarımı ----------------
/** Varlığın tam (eğri korunarak) şekilleri; desteklenmeyen türde null (çağıran tessellate edilmiş parçaları kullanır) */
export function entityShapes(e) {
  if (!e || e._xf) return null;
  if (isTiltedOcs(e)) { // eğik düzlem: şekiller izdüşümüyle (daire → elips); kenardan görünüyorsa null → çizim parçaları
    const M = ocsMatrix(e), out = entityShapes(planeCopy(e))?.map((s) => transformShape(s, M));
    return out?.every(Boolean) ? out.filter((s) => s.t !== 'seg' || dist(s.a, s.b) >= EPS) : null;
  }
  const flip = e.extrusionDirection?.z < -0.5;
  const fx = flip ? -1 : 1;
  switch (e.type) {
    case 'LINE':
      return [{ t: 'seg', a: [e.startPoint.x, e.startPoint.y], b: [e.endPoint.x, e.endPoint.y], inf: 0 }];
    case 'XLINE': case 'RAY': {
      const p = e.firstPoint || e.basePoint || e.position, d = e.unitDirection || e.direction;
      if (!p || !d || Math.hypot(d.x, d.y) < EPS) return [];
      return [{ t: 'seg', a: [p.x, p.y], b: along([p.x, p.y], [d.x, d.y]), inf: e.type === 'RAY' ? 1 : 2 }];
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
      const u0 = flip ? -t1 : t0, u1 = flip ? -t0 : t1; // −Z normal: küçük eksen ters, parametre işaret değiştirir
      let sw = normA(u1 - u0); const full = sw < 1e-9 || Math.abs(Math.abs(t1 - t0) - TAU) < 1e-9;
      if (full) sw = TAU;
      if (isTilted(e.extrusionDirection)) { const { U, V } = ellipseAxes(e), t2 = t0 + (normA(t1 - t0) || TAU), s = conicShape([e.center.x, e.center.y], U, V, t0, t2, full); return s ? [s] : null; }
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
    if (p.t !== 'pl' || p.point) continue;
    if (p.infinite) { const g = infPrim(p); if (g && out.length < budget) out.push({ t: 'seg', a: [g.x, g.y], b: along([g.x, g.y], [g.dx, g.dy]), inf: g.ray ? 1 : 2 }); continue; }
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
/** r6: koordinat büyüklüğünden gelen yuvarlama payı (uzunluk). Harita koordinatında (Y ≈ 4,5 milyon) ≈ 8e-9 birim */
export const coordEps = (...ps) => { let m = 0; for (const p of ps) m = Math.max(m, Math.abs(p[0]), Math.abs(p[1])); return m * 1.8e-15; };
/** Merkezden doğruya dik uzaklıkla çözülür: ayak ± √(r²−h²); değen (teğet) doğru, yuvarlama payı içinde tek nokta verir */
export function lineCircle(a, b, c, r) {
  const d = sub(b, a), L2 = dot(d, d);
  if (L2 < EPS) return [];
  const L = Math.sqrt(L2), f = sub(a, c), t0 = -dot(f, d) / L2, h = Math.abs(cross(d, f)) / L, tt = 1e-12 * r + coordEps(a, b, c);
  if (h > r + tt) return [];
  const F = [a[0] + d[0] * t0, a[1] + d[1] * t0], w = h >= r - tt ? 0 : Math.sqrt((r - h) * (r + h));
  return (w ? [w, -w] : [0]).map((k) => [F[0] + (d[0] / L) * k, F[1] + (d[1] / L) * k]);
}
export function circleCircle(c1, r1, c2, r2) {
  const v = sub(c2, c1), d = len(v);
  const tt = 1e-12 * (r1 + r2) + coordEps(c1, c2);
  if (d < EPS || d > r1 + r2 + tt || d < Math.abs(r1 - r2) - tt) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const m = [c1[0] + (v[0] * a) / d, c1[1] + (v[1] * a) / d];
  if (h < 1e-12 * r1 || d > r1 + r2 - tt || d < Math.abs(r1 - r2) + tt) return [m]; // değen çemberler: tek nokta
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

/** Ertelenmiş ilk noktayı (def = {k:'tan'|'per', sh, pick}) ikinci nokta Q'ya göre çözer; çözüm yoksa (ör. Q dairenin içinde) null */
export function resolveDeferred(def, q) {
  const pts = def.k === 'tan' ? tangentPts(def.sh, q) : perpFeet(def.sh, q);
  if (!pts.length && def.k === 'per' && def.sh.t === 'arc' && dist(q, def.sh.c) <= 1e-9 * def.sh.r) return [...def.pick]; // merkezden her yarıçap diktir
  return nearestTo(pts, def.pick);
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
    for (const a of extAcq) { const s = extensionSnap(a, q, tol); if (s) add({ x: s.p[0], y: s.p[1], k: 'ext', d: Math.max(s.perp, 0.8 * tol), from: s.from, arc: s.arc, acq: a }); }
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
    case 'gcen': ctx.moveTo(x + s, y); ctx.arc(x, y, s, 0, TAU); ctx.moveTo(x - s * 0.5, y); ctx.lineTo(x + s * 0.5, y); ctx.moveTo(x, y - s * 0.5); ctx.lineTo(x, y + s * 0.5); break;
    default: ctx.rect(x - s, y - s, 2 * s, 2 * s); ctx.moveTo(x - s, y); ctx.lineTo(x + s, y);
  }
}

// =====================================================================================================
// Ü1.7 (ürünleşme planı §8.1): blok içi kesin şekiller (CEN/QUA/TAN/PER blok içinde), kesin kesişim (doğru, yay, daire,
// elips; spline ve diğerleri tessellate edilmiş parçalarla yaklaşık), merkez/çeyrek/geometrik merkez adayları,
// Tab döngüsü listesi, nokta süzgeçleri (.X .Y .Z .XY .XZ .YZ).

// ---------------- Afin dönüşüm ----------------
const apM = (M, p) => [M[0] * p[0] + M[2] * p[1] + M[4], M[1] * p[0] + M[3] * p[1] + M[5]];
const linM = (M, v) => [M[0] * v[0] + M[2] * v[1], M[1] * v[0] + M[3] * v[1]];

/**
 * P(t) = c + U·cos t + V·sin t (t ∈ [u0, u1]) konik yayını şekle çevirir: daireyse 'arc', değilse asal eksenli 'ell'.
 * Asal eksen: t₀ = ½·atan2(2U·V, |U|²−|V|²) (|P−c| en büyük), M' = U cos t₀ + V sin t₀, N' = −U sin t₀ + V cos t₀;
 * P = c + M' cos(t−t₀) + N' sin(t−t₀). U×V < 0 (aynalı) ise N' = −(M' dik)·oran: parametre σ = t₀ − t (artan) olur.
 * Yassılmış (doğruya inmiş) dönüşümde null.
 */
export function conicShape(c, U, V, u0, u1, full) {
  const det = cross(U, V), uu = dot(U, U), vv = dot(V, V), uv = dot(U, V);
  if (!(uu + vv > 0) || Math.abs(det) <= 1e-12 * (uu + vv)) return null;
  const t0 = 0.5 * Math.atan2(2 * uv, uu - vv), c0 = Math.cos(t0), s0 = Math.sin(t0);
  const Mx = [U[0] * c0 + V[0] * s0, U[1] * c0 + V[1] * s0], Nx = [-U[0] * s0 + V[0] * c0, -U[1] * s0 + V[1] * c0];
  const a = len(Mx), ratio = Math.min(1, len(Nx) / a);
  let lo = 0, hi = TAU;
  if (!full) { if (det > 0) { lo = u0 - t0; hi = u1 - t0; } else { lo = t0 - u1; hi = t0 - u0; } }
  if (Math.abs(ratio - 1) < 1e-9) {
    if (full) return { t: 'arc', c, r: a, a0: 0, a1: TAU, full: true };
    const phi = Math.atan2(Mx[1], Mx[0]);
    return arcShape(c, a, lo + phi, hi + phi);
  }
  return { t: 'ell', c, m: Mx, ratio, u0: lo, u1: hi, full: !!full };
}

/** Şekli 2B afin matrisle dönüştürür (geometry.js biçimi [a,b,c,d,e,f]); daire eşit olmayan ölçekte elips olur */
export function transformShape(sh, M) {
  if (sh.t === 'seg' && sh.inf) { const p = apM(M, sh.a), d = unit(linM(M, sub(sh.b, sh.a))); return d && { ...sh, a: p, b: along(p, d) }; } // r6: doğrultu ayrı dönüştürülür (büyük koordinat)
  if (sh.t === 'seg') return { ...sh, a: apM(M, sh.a), b: apM(M, sh.b) };
  if (sh.t === 'arc') return conicShape(apM(M, sh.c), linM(M, [sh.r, 0]), linM(M, [0, sh.r]), sh.a0, sh.a1, sh.full);
  const [mx, my] = sh.m;
  return conicShape(apM(M, sh.c), linM(M, sh.m), linM(M, [-my * sh.ratio, mx * sh.ratio]), sh.u0, sh.u1, sh.full);
}

// Blok içinde yakalama geometrisi olmayan türler (OSNAPHATCH = 0: tarama yok sayılır; yazılar yalnız INS verir)
const NO_SHAPE = new Set(['HATCH', 'TEXT', 'MTEXT', 'ATTDEF', 'ATTRIB', 'IMAGE', 'PDFUNDERLAY', 'WIPEOUT', 'OLE2FRAME', 'POINT', 'SOLID', 'TRACE', 'MLEADER', 'MULTILEADER', 'ACAD_TABLE']);

/**
 * INSERT (blok başvurusu) içindeki geometrinin dünya koordinatında şekilleri: [{sh, sid}] — sid: blok içi alt nesne kimliği
 * (iç içe bloklar "0.3.1" gibi). Doğru/yay/daire/elips/polyline kesin; spline vb. tessellate edilmiş parçalarla (approx).
 * Dönüşüm geometry.js tess ile aynı: T(ip)·R(rot)·T(dizi)·S(sx,sy)·T(−taban), OCS aynası, görünürlük durumu.
 */
export function insertShapes(e, blocks, opts = {}) {
  const out = [], acc = { out, max: opts.max ?? 5000, cut: false };
  walkInsert(e, blocks, e._xf || IDENT, 0, null, acc, '', e.layer || '0');
  // sınıra ulaşıldı: şekiller eksik — itemShapes null döner, çağıran tüm ilkelleri (yaklaşık parçalar) kullanır
  if (acc.cut) Object.defineProperty(out, 'truncated', { value: true, enumerable: false });
  return out;
}
/** Bir blok başvurusunda gezilen nesne sınırı: noktası/şekli olmayan nesnelerle dolu dizilerde (MINSERT) ve iç içe büyük bloklarda imleç takılmasın */
const VISITS = 200_000;
/** lay: bu INSERT'in etkin katmanı — blok içinde '0' katmanındaki nesneler onu devralır (geometry.js tess ile aynı) */
function walkInsert(e, blocks, M, depth, chain, acc, sid, lay) {
  const { out, max } = acc;
  const blk = blocks?.get?.(e.name);
  if (!blk || depth > 16 || inBlockChain(chain, e.name)) return;
  const ch = { name: e.name, up: chain };
  const om = ocsMatrix(e), mo = om ? mul(M, om) : M;
  const bp = blk.basePoint || { x: 0, y: 0 }, ip = e.insertionPoint || { x: 0, y: 0 };
  const { cols, rows } = minsertGrid(e);
  let idx = (blk.entities || []).map((_, i) => i);
  if (blk._vis?.states?.length) {
    const st = blk._vis.states.find((s) => s.name === e._state) || blk._vis.states[0];
    const keep = new Set(st.idx); idx = idx.filter((i) => keep.has(i));
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const local = mul(translate(ip.x, ip.y), mul(rotate(e.rotation || 0), mul(translate(c * (e.columnSpacing || 0), r * (e.rowSpacing || 0)), mul(scaleM(e.xScale ?? 1, e.yScale ?? 1), translate(-bp.x, -bp.y)))));
    const Mi = mul(mo, local), cell = rows * cols > 1 ? `@${r},${c}` : '';
    for (const k of idx) {
      if (out.length >= max || (acc.left = (acc.left ?? VISITS) - 1) < 0) { acc.cut = true; return; }
      const be = blk.entities[k];
      if (!be || be.isVisible === false) continue;
      if (be.type === 'INSERT' && be._xclip && be._xclip.on !== false) { if (acc.ins) continue; acc.cut = true; return; } // iç içe kırpma: üst düzeydeki gibi kırpılmış ilkeller kullanılır
      if (acc.ins) { // r6: yalnız ekleme noktaları (insPts)
        if (acc.ins.length >= max) return;
        const Mb = be._xf ? mul(Mi, be._xf) : Mi, el = be.layer === '0' && lay ? lay : be.layer || '0';
        const p = be.type === 'ATTDEF' ? null : insOf(be);
        if (p) { const [x, y] = apM(Mb, p); acc.ins.push({ x, y, layer: el, nested: true }); }
        if (be.type === 'INSERT') { walkInsert(be, blocks, Mb, depth + 1, ch, acc, '', el); if (acc.cut) return; for (const a of be.attribs || []) if (!(a.flags & 1)) { const q = insOf(a), w = q && apM(Mb, q); if (w) acc.ins.push({ x: w[0], y: w[1], layer: el, nested: true }); } }
        continue;
      }
      if (NO_SHAPE.has(be.type)) continue;
      const id = `${sid}${sid ? '.' : ''}${k}${cell}`;
      const Mb = be._xf ? mul(Mi, be._xf) : Mi;
      const el = be.layer === '0' && lay ? lay : be.layer || '0'; // etkin katman (yakalama anında görünürlük süzgeci)
      if (be.type === 'INSERT') { walkInsert(be, blocks, Mb, depth + 1, ch, acc, id, el); if (acc.cut) return; continue; }
      const shapes = entityShapes(be._xf ? { ...be, _xf: undefined } : be);
      if (shapes) {
        for (const s of shapes) { const ts = transformShape(s, Mb); if (ts?.t === 'arc') ts.qa = normA(Math.atan2(Mb[1], Mb[0])) % (Math.PI / 2); if (ts) out.push({ sh: ts, sid: id, layer: el }); }
        continue;
      }
      const prims = []; // spline, eğri uydurmalı polyline, ölçü…: yaklaşık parçalar
      try { tess(be, { m: Mi, layer: lay, color: null, blocks, depth: depth + 1, chain: ch }, prims); } catch { continue; }
      for (const p of prims) {
        if (p.t !== 'pl' || p.infinite || p.point) continue;
        const pts = p.pts, n = pts.length + (p.closed ? 2 : 0);
        for (let i = 0; i + 3 < n; i += 2) {
          if (out.length >= max) { acc.cut = true; return; }
          const a = [pts[i], pts[i + 1]], b = [pts[(i + 2) % pts.length], pts[(i + 3) % pts.length]];
          if (dist(a, b) > EPS) out.push({ sh: { t: 'seg', a, b, inf: 0, approx: true }, sid: id, layer: p.layer || el });
        }
      }
    }
  }
}

/** Yazı, blok ve özniteliğin ekleme noktası [x, y] (WCS): yaslanmış yazıda hizalama noktası (AutoCAD), aynalı / eğik düzlemde çizildiği yer */
function insOf(e) {
  if (e.type === 'MTEXT') return e.insertionPoint ? [e.insertionPoint.x, e.insertionPoint.y] : null; // MTEXT noktası WCS'dedir
  let p, o = e;
  if (e.type === 'INSERT') p = e.insertionPoint;
  else if (e.type === 'TEXT' || e.type === 'ATTRIB' || e.type === 'ATTDEF') {
    o = e.type !== 'TEXT' && e.text && typeof e.text === 'object' ? e.text : e;
    const ha = o.halign || 0, al = (ha || o.valign) && ha !== 3 && ha !== 5 && o.endPoint && (o.endPoint.x || o.endPoint.y);
    p = (al ? o.endPoint : o.startPoint) || o.insertionPoint;
  }
  return p ? ocsApply(ocsMatrix({ type: e.type, extrusionDirection: normalOf(o) || normalOf(e), startPoint: o.startPoint, insertionPoint: e.insertionPoint }), [p.x, p.y]) : null;
}
/** INS noktaları: nesnenin kendisi, görünür öznitelikleri ve blok içindeki yazılar/bloklar (nested) */
export function insPts(e, blocks) {
  const own = insOf(e), out = own && !(e.type === 'ATTRIB' && e.flags & 1) ? [{ x: own[0], y: own[1] }] : [];
  if (e.type !== 'INSERT') return out;
  for (const a of e.attribs || []) { const p = a.flags & 1 ? null : insOf(a); if (p) out.push({ x: p[0], y: p[1] }); }
  if (!e._xclip) walkInsert(e, blocks, e._xf || IDENT, 0, null, { out: [], max: 3000, cut: false, ins: out }, '', e.layer || '0');
  return out;
}

/**
 * Yakalama için varlık şekilleri: [{sh, sid?, layer?}] ya da null (desteklenmeyen tür, XCLIP ya da şekil sınırını aşan blok:
 * çağıran tessellate edilmiş parçaları kullanır). layer: blok içi nesnenin etkin katmanı — çağıran kapalı/donuk katmanı atlar.
 */
export function itemShapes(e, blocks, opts) {
  if (e?.type === 'INSERT') { // XCLIP: kırpılmış ilkeller kullanılır
    if (e._xclip || !blocks?.get?.(e.name)) return null;
    const out = insertShapes(e, blocks, opts);
    return out.truncated ? null : out;
  }
  const s = entityShapes(e);
  return s ? s.map((sh) => ({ sh })) : null;
}

/** Şeklin sınır kutusu [x0, y0, x1, y1] (sonsuz doğruda sınırsız); şekil üzerinde saklanır (sayılmayan özellik) */
export function shapeBox(sh) {
  if (sh.bb) return sh.bb;
  let b;
  if (sh.t === 'seg') b = sh.inf ? [-Infinity, -Infinity, Infinity, Infinity] : [Math.min(sh.a[0], sh.b[0]), Math.min(sh.a[1], sh.b[1]), Math.max(sh.a[0], sh.b[0]), Math.max(sh.a[1], sh.b[1])];
  else if (sh.t === 'arc') b = [sh.c[0] - sh.r, sh.c[1] - sh.r, sh.c[0] + sh.r, sh.c[1] + sh.r];
  else {
    const [mx, my] = sh.m, nx = -my * sh.ratio, ny = mx * sh.ratio, ex = Math.hypot(mx, nx), ey = Math.hypot(my, ny);
    b = [sh.c[0] - ex, sh.c[1] - ey, sh.c[0] + ex, sh.c[1] + ey];
  }
  Object.defineProperty(sh, 'bb', { value: b, enumerable: false, configurable: true });
  return b;
}
const boxesMeet = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

// ---------------- Kesin kesişim ----------------
/** Elips yerel koordinatı (elips birim çembere gider): w = p − c → (w·m/|m|², w·n/|n|²) */
function ellLocal(sh, p) {
  const [mx, my] = sh.m, n = [-my * sh.ratio, mx * sh.ratio], w = sub(p, sh.c);
  return [dot(w, sh.m) / dot(sh.m, sh.m), dot(w, n) / dot(n, n)];
}
/** Elips üzerindeki noktanın parametresi */
export function ellParamOf(sh, p) { const u = ellLocal(sh, p); return Math.atan2(u[1], u[0]); }
/** Sonsuz doğru (a, b) ile tam elips: afin indirgeme (doğru doğruya, elips birim çembere gider) — kesin */
export function lineEllipse(a, b, sh) {
  return lineCircle(ellLocal(sh, a), ellLocal(sh, b), [0, 0], 1).map((u) => ellPoint(sh, Math.atan2(u[1], u[0])));
}
/** Kapalı eğrinin örtük işlevi g(p): içeride < 0, üstünde 0 (daire: (|p−c|²−r²)/r², elips: |yerel|²−1) */
function implicitOf(sh) {
  if (sh.t === 'arc') { const r2 = sh.r * sh.r; return (p) => ((p[0] - sh.c[0]) ** 2 + (p[1] - sh.c[1]) ** 2 - r2) / r2; }
  return (p) => { const u = ellLocal(sh, p); return u[0] * u[0] + u[1] * u[1] - 1; };
}
/**
 * Tam elips e1 ile tam daire/elips s2: g₂(P₁(t)) = 0 kökleri — 720 aralıkta işaret değişimi + 60 adım ikiye bölme
 * (sayısal; dört kesişime kadar); değen (çift kök) noktalar |g| en küçüğünden bulunur.
 */
export function ellipseCurve(e1, s2) {
  const g = implicitOf(s2), f = (t) => g(ellPoint(e1, t)), N = 720, out = [];
  let t0 = 0, f0 = f(0), fp = f(-TAU / N);
  for (let i = 1; i <= N; i++) {
    const t1 = (TAU * i) / N, f1 = f(t1);
    if (f0 === 0) out.push(ellPoint(e1, t0));
    else if (f0 * f1 < 0) {
      let lo = t0, hi = t1, flo = f0;
      for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2, fm = f(m); if (flo * fm <= 0) hi = m; else { lo = m; flo = fm; } }
      out.push(ellPoint(e1, (lo + hi) / 2));
    } else if (fp * f0 > 0 && Math.abs(f0) <= Math.abs(fp) && Math.abs(f0) <= Math.abs(f1) && Math.abs(f0) < 1e-2) {
      // r6: değen eğriler (çift kök) — işaret değişmez, |g| en küçük noktada sıfıra iner
      let lo = t0 - TAU / N, hi = t1;
      for (let k = 0; k < 90; k++) { const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3; if (Math.abs(f(a)) < Math.abs(f(b))) hi = b; else lo = a; }
      if (Math.abs(f((lo + hi) / 2)) < 1e-10 + coordEps(e1.c, s2.c)) out.push(ellPoint(e1, (lo + hi) / 2));
    }
    t0 = t1; fp = f0; f0 = f1;
  }
  return out;
}
/** Uzatılmış (sonsuz doğru, tam daire, tam elips) kesişim — elips dahil */
export function extIntersectionsAll(s1, s2) {
  if (s1 === s2) return [];
  if (s1.t !== 'ell' && s2.t !== 'ell') return extIntersections(s1, s2);
  if (s1.t === 'seg') return lineEllipse(s1.a, s1.b, s2);
  if (s2.t === 'seg') return lineEllipse(s2.a, s2.b, s1);
  return s1.t === 'ell' ? ellipseCurve(s1, s2) : ellipseCurve(s2, s1);
}
/** Nokta şeklin kendi kapsamında mı (doğru parçası/ışın parametresi, yay/elips süpürmesi) */
export function onShape(sh, p, tol = 1e-9) {
  if (sh.t === 'seg') {
    if (sh.inf === 2) return true;
    const { t } = segProj(sh, p), L = Math.max(dist(sh.a, sh.b), EPS), e = (sh.inf ? tol / Math.max(1, L) : tol) + coordEps(p) / L;
    return t >= -e && (sh.inf === 1 || t <= 1 + e);
  }
  if (sh.full) return true;
  const ang = sh.t === 'arc' ? Math.atan2(p[1] - sh.c[1], p[0] - sh.c[0]) : ellParamOf(sh, p);
  return inSweep(sh, ang, 1e-7 + coordEps(p) / (sh.t === 'arc' ? sh.r : len(sh.m) * sh.ratio));
}
/** Gerçek (sınırlı) kesişim noktaları: doğru/yay/daire/elips her ikili */
export function shapeIntersections(s1, s2) {
  return extIntersectionsAll(s1, s2).filter((p) => onShape(s1, p) && onShape(s2, p));
}
/** r6: açık yayın orta noktası; elips yayında yay uzunluğunun yarısı (512 parçalı toplam, parça içinde doğrusal) */
export function arcMid(sh) {
  if (sh.t === 'seg' || sh.full) return null;
  if (sh.t === 'arc') return arcPoint(sh, (sh.a0 + sh.a1) / 2);
  const N = 512, h = (sh.u1 - sh.u0) / N, L = [0];
  for (let i = 1; i <= N; i++) { const [x, y] = ellDeriv(sh, sh.u0 + (i - 0.5) * h); L.push(L[i - 1] + Math.hypot(x, y)); }
  const half = L[N] / 2, i = L.findIndex((v) => v >= half);
  return ellPoint(sh, sh.u0 + h * (i - 1 + (half - L[i - 1]) / (L[i] - L[i - 1])));
}
const isEndOf = (sh, p) => endpointsOf(sh).some((e) => dist(e, p) <= 1e-9 * (1 + Math.abs(p[0]) + Math.abs(p[1])));

/**
 * INT adayları: imleç çevresindeki şekillerin ikili kesin kesişimleri (aynı nesnenin ortak köşesi atlanır — o END'dir).
 * near: [{sh, sid|id}] (yakından uzağa); d = uzaklık·0,95 (köşede kesişim uca yeğlenir — eski davranış).
 */
export function intersectionCands(near, q, tol, max = 60) {
  const list = near.slice(0, max), out = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const A = list[i], B = list[j];
    if (A.sh === B.sh || !boxesMeet(shapeBox(A.sh), shapeBox(B.sh))) continue;
    for (const p of shapeIntersections(A.sh, B.sh)) {
      const d = dist(p, q);
      if (!(d < tol)) continue;
      if ((A.sid ?? A.id) === (B.sid ?? B.id) && isEndOf(A.sh, p) && isEndOf(B.sh, p)) continue;
      out.push({ x: p[0], y: p[1], k: 'int', d: d * 0.95 });
    }
  }
  return out;
}

/**
 * Çeyrek noktaları: yayda süpürme içindeki 0°/90°/180°/270° (AutoCAD: etkin UCS'nin X eksenine göre, ref), elipste eksen
 * uçları. Blok içindeki daire/yayın çeyrekleri blokla döner (sh.qa).
 */
export function quadPts(sh, ref = 0) {
  if (sh.t === 'seg') return [];
  const o = sh.t === 'arc' ? sh.qa ?? ref : 0;
  const as = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2].map((a) => (o ? normA(a + o) : a)).filter((a) => inSweep(sh, a, 1e-9));
  return as.map((a) => (sh.t === 'arc' ? arcPoint(sh, a) : ellPoint(sh, a)));
}

/**
 * İmleç eğri/kenar üzerindeyken önerilen uzak merkezin (CEN, GCEN) skoru: açıklıktaki her gerçek nokta adayının
 * (END, INT, QUA, MID…) gerisinde kalır ama açıklık içinde sayılır (Tab listesinde yer alır). AutoCAD: CEN işareti yalnız
 * açıklıkta başka nokta yokken görünür.
 */
export const hoverD = (tol) => tol * (1 - 1e-6);
/** r6: uzak noktalar (merkez, uç, orta, çeyrek…) kendi aralarında imlece yakın olandan başlar; hepsi açıklıktaki adayların gerisindedir */
export const farD = (tol, d) => tol * (1 - 1e-6 / (1 + d / tol));

/**
 * Şekil tabanlı nokta adayları (blok içi dahil):
 *   CEN — imleç yayın/dairenin/elipsin ÜZERİNDEYKEN de merkez önerilir (AutoCAD): merkez açıklıktaysa d = |C−Q|, değilse
 *         d = hoverD(tol) — açıklıktaki tüm gerçek nokta yakalamaları (uç, kesişim, çeyrek…) merkezden önce gelir;
 *   QUA — çeyrek noktaları (ref: UCS açısı); MID — blok içi yayın ortası (blok dışı yaylarınki Editor.snapsOf'tan gelir).
 * near: [{sh, d, blk}], on(k) → tür etkin mi.
 */
export function shapePointCands(near, q, tol, on = () => true, ref = 0) {
  const out = [];
  let n;
  const add = (p, k, d, far) => { if (d < tol && (!n.vis || n.vis(p)) && Number.isFinite(p[0]) && Number.isFinite(p[1])) out.push(far ? { x: p[0], y: p[1], k, d, far } : { x: p[0], y: p[1], k, d }); };
  for (n of near) {
    const sh = n.sh;
    if (sh.t === 'seg') continue;
    if (on('center')) { const dc = dist(sh.c, q); if (dc < tol) add(sh.c, 'center', dc); else add(sh.c, 'center', farD(tol, dc), true); }
    if (on('quad')) for (const p of quadPts(sh, ref)) add(p, 'quad', dist(p, q));
    if (n.blk && on('mid') && !sh.full) { const p = arcMid(sh); add(p, 'mid', dist(p, q) * 1.15); }
  }
  return out;
}

/** Çokgen alan merkezi (düz [x,y,…] dizisi; son nokta ilkine eşitse yinelenmez); alan sıfırsa null */
export function polygonCentroid(pts) {
  let n = pts.length >> 1;
  if (n > 3 && pts[0] === pts[2 * n - 2] && pts[1] === pts[2 * n - 1]) n--;
  if (n < 3) return null;
  const ox = pts[0], oy = pts[1];
  let A = 0, cx = 0, cy = 0, s = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, x0 = pts[2 * i] - ox, y0 = pts[2 * i + 1] - oy, x1 = pts[2 * j] - ox, y1 = pts[2 * j + 1] - oy;
    const c = x0 * y1 - x1 * y0;
    A += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c; s = Math.max(s, Math.abs(x0), Math.abs(y0));
  }
  if (!(Math.abs(A) > 1e-12 * s * s)) return null;
  return [ox + cx / (3 * A), oy + cy / (3 * A)];
}
/** GCEN: kapalı polyline / spline'ın geometrik merkezi (ağırlık merkezi; yaylı parçalar tessellate edilmiş ilkelden) */
export function gcenOf(e, prims) {
  const closed = (e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D' || e?.type === 'SPLINE') && (e.flag & 1) === 1;
  if (!closed) return null;
  const p = (prims || []).find((x) => x.t === 'pl' && !x.infinite && !x.point && x.pts?.length >= 6);
  return p ? polygonCentroid(p.pts) : null;
}

/** Düz [x, y, …] kırık çizgisinin uzunlukça ortası (spline MID: yaklaşık) */
function midAlong(p) {
  let L = 0;
  for (let i = 2; i < p.length; i += 2) L += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  for (let i = 2, r = L / 2; i < p.length; i += 2) { const d = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); if (d >= r && d > 0) return [p[i - 2] + ((p[i] - p[i - 2]) * r) / d, p[i - 1] + ((p[i + 1] - p[i - 1]) * r) / d]; r -= d; }
  return [p[0], p[1]];
}
/** Nesnenin yakalama noktaları [{x, y, k, layer?, nested?}] (dünya koordinatı). prims: çizim ilkelleri; blocks: blok içi ekleme noktaları için */
export function itemSnapPts(e, prims, blocks = null) {
  const out = [];
  let lay = null; // r6: noktanın geldiği ilkelin katmanı (blok içinde kapalı/donuk katman yakalanmaz)
  const add = (x, y, k) => out.push(lay == null ? { x, y, k } : { x, y, k, layer: lay });
  if (e.type === 'CIRCLE' || e.type === 'ARC') { // aynalı / eğik düzlem: çizildiği yer; eğikte izdüşüm elipsinin çeyrekleri
    const M = ocsMatrix(e), w = (x, y, k) => add(...ocsApply(M, [x, y]), k), sh = isTiltedOcs(e) ? entityShapes(e)?.[0] : null;
    w(e.center.x, e.center.y, 'center');
    if (e.type === 'CIRCLE' && sh) for (const q of quadPts(sh)) add(q[0], q[1], 'quad');
    else if (e.type === 'CIRCLE') for (let k = 0; k < 4; k++) w(e.center.x + e.radius * Math.cos((k * Math.PI) / 2), e.center.y + e.radius * Math.sin((k * Math.PI) / 2), 'quad');
  }
  for (const p of insPts(e, blocks)) { lay = p.layer ?? null; add(p.x, p.y, 'ins'); if (p.nested) out.at(-1).nested = true; } // r6: yaslanmış yazı, aynalı OCS, blok içindeki blok ve yazılar
  lay = null;
  if (e.type === 'POINT') add(e.position.x, e.position.y, 'node');
  if (e.type === 'XLINE' || e.type === 'RAY') { const sh = entityShapes(e)?.[0]; if (sh) add(sh.a[0], sh.a[1], sh.inf === 1 ? 'end' : 'mid'); } // r6: yapı çizgisinin kök noktası MID, ışının başlangıcı END (AutoCAD)
  // Ü1.7: ölçü tanım noktaları ve yazı orijini (NOD), kapalı polyline/spline ağırlık merkezi (GCEN)
  if (/DIMENSION$/.test(e.type)) for (const k of ['definitionPoint', 'subDefinitionPoint1', 'subDefinitionPoint2', 'textPoint']) if (e[k]) add(e[k].x, e[k].y, 'node');
  const gc = gcenOf(e, prims);
  if (gc) add(gc[0], gc[1], 'gcen');
  let budget = 3000;
  for (const p of prims || []) {
    if (p.t !== 'pl') continue;
    const pts = p.pts, n = pts.length;
    lay = p.layer ?? null;
    if (p.infinite) { const g = e.type !== 'XLINE' && e.type !== 'RAY' && infPrim(p); if (g) add(g.x, g.y, g.ray ? 'end' : 'mid'); continue; } // blok içindeki yapı çizgisi
    if (p.point) { add(pts[0], pts[1], 'node'); continue; } // Ü1.7: nokta nesnesi (blok içindekiler dahil) NOD verir, END değil
    if (p.sn) { // yaylı polyline: gerçek köşeler (END) ve parça ortaları (MID) — geometry.js polySnapPts
      const sn = p.sn;
      for (let i = 0; i + 2 < sn.length && budget > 0; i += 3, budget--) add(sn[i], sn[i + 1], sn[i + 2] ? 'mid' : 'end');
      continue;
    }
    if (p.curve) { // r6: tam daire ve elipsin uç noktası yoktur (AutoCAD); yay ortaları kesin
      const full = p.closed || Math.hypot(pts[0] - pts[n - 2], pts[1] - pts[n - 1]) < 1e-9 * (1 + Math.abs(pts[0]) + Math.abs(pts[1]));
      if (!full || e.type === 'SPLINE' || e.type === 'ARC') { add(pts[0], pts[1], 'end'); add(pts[n - 2], pts[n - 1], 'end'); }
      if (e.type === 'ARC' || e.type === 'ELLIPSE') { const m = entityShapes(e)?.[0], c = m && arcMid(m); if (c) add(c[0], c[1], 'mid'); }
      else if (e.type === 'SPLINE' && !p.closed) { const c = midAlong(pts); add(c[0], c[1], 'mid'); }
      continue;
    }
    for (let i = 0; i < n && budget > 0; i += 2, budget--) {
      add(pts[i], pts[i + 1], 'end');
      if (i + 3 < n) add((pts[i] + pts[i + 2]) / 2, (pts[i + 1] + pts[i + 3]) / 2, 'mid');
    }
    if (p.closed && n >= 4 && (pts[0] !== pts[n - 2] || pts[1] !== pts[n - 1])) add((pts[0] + pts[n - 2]) / 2, (pts[1] + pts[n - 1]) / 2, 'mid');
  }
  return out;
}

// ---------------- Tab döngüsü ----------------
/** Tab ile dolaşılacak adaylar: d'ye göre sıralı; aynı yerdeki adaylardan yalnız en yakın skorlu olan kalır */
export function snapCycleList(cands, eps = 1e-9) {
  const sorted = cands.filter((c) => Number.isFinite(c?.d) && Number.isFinite(c.x) && Number.isFinite(c.y)).sort((a, b) => a.d - b.d), out = [];
  for (const c of sorted) if (!out.some((o) => Math.abs(o.x - c.x) <= eps && Math.abs(o.y - c.y) <= eps)) out.push(c);
  return out;
}
/** Döngüdeki n. aday (negatif de olabilir) */
export function cycledSnap(list, n) { return list.length ? list[((n % list.length) + list.length) % list.length] : null; }
/** Tab ile seçilmiş adayın anahtarı ve listedeki yeri (fare oynadıkça liste yeniden sıralansa da aynı aday korunur) */
export const snapKey = (c) => (c ? { k: c.k, x: c.x, y: c.y } : null);
export function snapKeyIndex(list, key, eps = 1e-9) {
  if (!key) return -1;
  const at = (c) => Math.abs(c.x - key.x) <= eps && Math.abs(c.y - key.y) <= eps;
  const i = list.findIndex((c) => c.k === key.k && at(c));
  return i >= 0 ? i : list.findIndex(at); // aynı yerde tür değişmiş olabilir (snapCycleList yerdeşlerden birini tutar)
}

// ---------------- Nokta süzgeçleri ----------------
const FILTERS = new Set(['X', 'Y', 'Z', 'XY', 'XZ', 'YZ']);
/** ".X", "_.xy" … → 'x' | 'y' | 'z' | 'xy' | 'xz' | 'yz' | null */
export function parseFilter(s) {
  const m = /^\s*_?\.([A-Za-z]{1,2})\s*$/.exec(String(s ?? ''));
  const f = m && m[1].toUpperCase();
  return f && FILTERS.has(f) ? f.toLowerCase() : null;
}
/** Süzgeç adımı: acc ({x?, y?, z?}) ← p'nin f harfleri (2B: Z yalnız "alındı" sayılır) */
export function filterTake(acc, f, p) {
  const o = { ...acc };
  for (const ch of f) { if (ch === 'x') o.x = p[0]; else if (ch === 'y') o.y = p[1]; else if (ch === 'z') { o.z = p[2] ?? 0; o.k = p.length > 2; } }
  return o;
}
/** Eksik koordinatlar (AutoCAD "(need YZ)") */
export function filterNeed(acc) { return ['x', 'y', 'z'].filter((k) => acc[k] === undefined).join('').toUpperCase(); }
/** X ve Y belli olunca nokta (Z'nin alındığı nokta kotluysa üç bileşenli), değilse null */
export function filterPoint(acc) { return acc.x !== undefined && acc.y !== undefined ? [acc.x, acc.y, ...(acc.k ? [acc.z] : [])] : null; }
