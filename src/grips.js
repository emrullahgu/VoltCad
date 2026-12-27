// Ü3.3 — Tutamaç modeli (saf mantık, DOM yok). Ayrıntı: docs/features/tutamac.md. Testler: tests/u3-tutamac.test.js.
//
//   entityGrips(e, ctx)               varlığın tutamaçları: [{k, x, y, mid?, cv?}] (dünya koordinatı)
//   stretchByGrips(e, grips, dx, dy)  verilen tutamaçları birlikte (dx, dy) kadar esnetir; false: bu noktayla olmaz
//   gripOptions(e, k)                 çok işlevli tutamaç seçenekleri: [{id, label, prompt, now?}] (ilki daima 'stretch')
//   applyGripOption(e, k, id, p)      seçeneği p noktasıyla uygular (now: nokta kullanılmaz); false: uygulanamadı
//
// k 'move' ile başlıyorsa tutamaç nesnenin tamamını taşır (çizgi ortası, merkez, ekleme noktası). ctx: {bbox, mid: parça
// ortaları gösterilsin mi (GRIPS 2), px: bir pikselin dünya boyu, spline: 'fit' | 'cv' (hangi noktalar; yoksa splineMode)}.
// Eklenti türleri (ölçü tutamaçları dahil) ext-api registerGripProvider ile bağlanır; sağlayıcı yerleşik kurala baskındır.
import { registry as EXT } from './ext-api.js';
import { transformEntity } from './document.js';
import { translate } from './geometry.js';
import { nurbsOf, insertKnot } from './curves.js';
import { fitDefined, fitTwin, refitSpline } from './splinefit.js';
import { wipeoutRing, makeWipeout } from './wipeout.js';
import {
  polyGrips, mleaderGrips, stretchGripEntity, isEditablePoly, isArcSeg, segCount, isClosed,
  insertVertex, removeVertex, segmentToArc, segmentToLine, stretchSegment,
} from './gripedit.js';
import { ocsMatrix, ocsApply, ocsInverse, isTiltedOcs, isTilted, planeCopy, ellipseAxes } from './ocs.js';
import { t } from './i18n.js';
import { tameAngle } from './angle.js';

const TAU = Math.PI * 2;
const norm = (a) => ((a % TAU) + TAU) % TAU;
const flipOf = (e) => (e.extrusionDirection?.z < -0.5 ? -1 : 1);
export const isMoveGrip = (k) => /^move/.test(k);
const num = (k) => +k.replace(/^\D+/, '');
const POLY = new Set(['LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D']);

// ---------------------------------------------------------------- yay
const onArc = (e, a) => [e.center.x + e.radius * Math.cos(a), e.center.y + e.radius * Math.sin(a)];
const sweepOf = (e) => norm(e.endAngle - e.startAngle) || TAU;
/** Yayın üç noktası (OCS): başlangıç, orta, bitiş */
const arcPts3 = (e) => [onArc(e, e.startAngle), onArc(e, e.startAngle + sweepOf(e) / 2), onArc(e, e.endAngle)];
/** Üç noktadan geçen yay (OCS); doğrusal ya da çakışık noktada false. Uçlar yer değiştirebilir (yay hep saat yönü tersidir). */
function arcThrough(e, [a, m, b]) {
  const ax = a[0] - m[0], ay = a[1] - m[1], bx = b[0] - m[0], by = b[1] - m[1];
  const d = 2 * (ax * by - ay * bx), la = ax * ax + ay * ay, lb = bx * bx + by * by;
  if (Math.abs(d) <= 1e-9 * Math.sqrt(la * lb) || !la || !lb) return false;
  const ux = (by * la - ay * lb) / d, uy = (ax * lb - bx * la) / d;
  const cx = m[0] + ux, cy = m[1] + uy, r = Math.hypot(ux, uy);
  if (!Number.isFinite(r) || r > 1e12) return false;
  const an = (p) => norm(Math.atan2(p[1] - cy, p[0] - cx));
  let s = an(a), en = an(b);
  if (norm(an(m) - s) > norm(en - s)) [s, en] = [en, s];
  e.center.x = cx; e.center.y = cy; e.radius = r; e.startAngle = s; e.endAngle = en;
  return true;
}

// ---------------------------------------------------------------- elips
/** Yarı eksen vektörleri: P(t) = C + M cos t + m sin t */
const axes = (e) => { const { U, V } = ellipseAxes(e); return { M: U, m: V }; };
const ellAt = (e, a) => { const { M, m } = axes(e), c = Math.cos(a), s = Math.sin(a); return [e.center.x + M[0] * c + m[0] * s, e.center.y + M[1] * c + m[1] * s]; };
const ellSweep = (e) => { let d = tameAngle((e.endAngle ?? TAU) - (e.startAngle ?? 0)); while (d <= 1e-9) d += TAU; return d; };
const ellFull = (e) => ellSweep(e) >= TAU - 1e-9;
function ellParam(e, p) {
  const { M, m } = axes(e), dx = p[0] - e.center.x, dy = p[1] - e.center.y;
  if (isTilted(e.extrusionDirection)) { const D = M[0] * m[1] - M[1] * m[0], s = Math.sign(D); return Math.atan2((M[0] * dy - M[1] * dx) * s, (dx * m[1] - dy * m[0]) * s); } // eşlenik (dik olmayan) yarı eksenler
  return Math.atan2((dx * m[0] + dy * m[1]) / (m[0] ** 2 + m[1] ** 2), (dx * M[0] + dy * M[1]) / (M[0] ** 2 + M[1] ** 2));
}
/** q. çeyrek tutamacı: o eksenin yarı uzunluğu = merkez–nokta uzaklığı; büyük eksen hep uzun olandır (DXF oranı ≤ 1) */
function ellStretchAxis(e, q, p) {
  const L = Math.hypot(p[0] - e.center.x, p[1] - e.center.y);
  const { M, m } = axes(e), a = Math.hypot(...M), b = Math.hypot(...m);
  if (!(L > 1e-12) || !(a > 0) || !(b > 0)) return false;
  if (isTilted(e.extrusionDirection)) { // izdüşümdeki oran düzlemdeki oranla aynıdır; büyük eksen küçülüp ötekinden kısalamaz
    const k = L / (q % 2 ? b : a), r = q % 2 ? e.axisRatio * k : e.axisRatio / k;
    if (!(r <= 1)) return false;
    e.axisRatio = r;
    if (!(q % 2)) for (const c of ['x', 'y', 'z']) if (e.majorAxisEndPoint[c]) e.majorAxisEndPoint[c] *= k;
    return true;
  }
  const na = q % 2 ? a : L, nb = q % 2 ? L : b;
  if (nb <= na) {
    e.majorAxisEndPoint.x = (M[0] / a) * na; e.majorAxisEndPoint.y = (M[1] / a) * na;
    e.axisRatio = nb / na;
    return true;
  }
  e.majorAxisEndPoint.x = (m[0] / b) * nb; e.majorAxisEndPoint.y = (m[1] / b) * nb;
  e.axisRatio = na / nb;
  if (!ellFull(e)) { const w = ellSweep(e); e.startAngle = norm((e.startAngle ?? 0) - Math.PI / 2); e.endAngle = e.startAngle + w; }
  return true;
}

// ---------------------------------------------------------------- spline
const hasCv = (e) => e.controlPoints?.length >= 2;
/** Spline'da hangi tutamaçlar: 'fit' uydurma, 'cv' denetim noktaları. want: kullanıcının seçimi (iki tanım da varsa geçerli) */
export function splineMode(e, want = null) {
  const cv = hasCv(e), fit = e.fitPoints?.length >= 2;
  if (cv && fit) return want || (fitDefined(e) ? 'fit' : 'cv');
  return cv ? 'cv' : 'fit';
}
const samePt = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= 1e-9 * Math.max(1, Math.abs(a.x), Math.abs(a.y));
/** Kapalı eğride birlikte hareket etmesi gereken denetim noktaları: periyodikte son 'derece' nokta ilklerin eşidir */
function cvTwin(e) {
  const c = e.controlPoints, n = c.length, d = e.degree || 3;
  if (!(e.flag & 3) || n < 3) return null;
  if (n > 2 * d && c.slice(0, d).every((p, i) => samePt(p, c[n - d + i]))) return { from: n - d, step: n - d };
  if (samePt(c[0], c[n - 1])) return { from: n - 1, step: n - 1 };
  return null;
}
/** Denetim noktaları değişti: uydurma noktaları artık eğriyi tanımlamaz */
function dropFit(e) { if (e.fitPoints?.length) { e.fitPoints = []; if ('numberOfFitPoints' in e) e.numberOfFitPoints = 0; } }
/** Homojen denetim noktaları: [x·w, y·w, w, z·w] (z de taşınır: nokta eklenince / silinince öteki noktaların z'si kaymaz) */
const homog = (ctrl, w) => ctrl.map((p, j) => [p.x * w[j], p.y * w[j], w[j], (p.z || 0) * w[j]]);
function setNurbs(e, H, U, deg) {
  e.controlPoints = H.map((h) => ({ x: h[0] / h[2], y: h[1] / h[2], z: h[3] / h[2] }));
  e.knots = U; e.degree = deg;
  e.weights = H.some((h) => Math.abs(h[2] - 1) > 1e-12) ? H.map((h) => h[2]) : [];
  if ('numberOfControlPoints' in e) e.numberOfControlPoints = H.length;
  if ('numberOfKnots' in e) e.numberOfKnots = U.length;
  dropFit(e);
}
/** i. denetim noktasını iki noktaya böler; eğrinin biçimi değişmez (Boehm düğüm ekleme, Greville noktasında) */
function refineCv(e, i) {
  const N = nurbsOf(e), { deg, ctrl, knots: U, w } = N, n = ctrl.length;
  let u = 0; for (let j = 1; j <= deg; j++) u += U[i + j]; u /= deg;
  const lo = U[deg], hi = U[n];
  if (!(u > lo && u < hi)) u = i === 0 ? lo + (U.find((x) => x > lo) - lo) / 2 : hi - (hi - U.findLast((x) => x < hi)) / 2;
  if (!(u > lo && u < hi) || U.filter((x) => Math.abs(x - u) < 1e-12).length >= deg) return false;
  const [H, K] = insertKnot(homog(ctrl, w), U, deg, u);
  setNurbs(e, H, K, deg);
  return true;
}
/** Uçları çakışık (sıkıştırılmış) kapalı eğride de silinir, en az üç ayrı nokta kalır; sarmalanan periyodik noktalarda silinmez */
const canRemoveCv = (e) => { const tw = cvTwin(e), n = e.controlPoints.length, d = e.degree || 3; return tw ? tw.from === n - 1 && n > Math.max(d + 1, 4) : n > d + 1; };
function removeCv(e, i) {
  if (!canRemoveCv(e)) return false;
  const N = nurbsOf(e), { deg, ctrl, knots, w } = N, n = ctrl.length;
  const H = homog(ctrl, w), seam = cvTwin(e) && (i === 0 || i === n - 1);
  if (seam) i = 0;
  H.splice(i, 1);
  if (seam) H[n - 2] = [...H[0]]; // dikiş noktası iki uçta birden silinir: eğri yeni ilk noktada kapanır
  const U = [...knots]; U.splice(Math.max(deg + 1, Math.min(n - 1, i + Math.ceil((deg + 1) / 2))), 1); // iç düğümlerden biri düşer
  setNurbs(e, H, U, deg);
  return true;
}

// ---------------------------------------------------------------- yazı, blok
const bodyOf = (e) => (e.type !== 'TEXT' && e.text && typeof e.text === 'object' ? e.text : e);
const nonZero = (p) => p && (p.x !== 0 || p.y !== 0);
/** Yazının çizimde kullanılan noktası (hizalıysa hizalama noktası) */
function textAnchor(e) {
  const b = bodyOf(e);
  return (b.halign || b.valign) && nonZero(b.endPoint) ? b.endPoint : b.startPoint;
}
const mtextDir = (e) => { const d = e.direction, a = d && (d.x || d.y) ? Math.atan2(d.y, d.x) : e.rotation || 0; return [Math.cos(a), Math.sin(a)]; };
/** MTEXT genişlik tutamacı ekleme noktasının hangi yanında ve kaç katı uzaklıkta: sol hizada sağda W, ortada W/2, sağ hizada solda W */
const mtextSide = (e) => [1, 0.5, -1][((e.attachmentPoint || 1) - 1) % 3];

// ---------------------------------------------------------------- resim, maske
const imgVecs = (e) => {
  const o = e.position || e.insertionPoint, u = e.uPixel || e.uVector, v = e.vPixel || e.vVector, s = e.imageSize;
  return o && u && v && s ? { o, u, v, s } : null;
};
function imgCorners(e) {
  const g = imgVecs(e);
  if (!g) return [];
  const at = (i, j) => [g.o.x + i * g.u.x + j * g.v.x, g.o.y + i * g.u.y + j * g.v.y];
  return [at(0, 0), at(g.s.x, 0), at(g.s.x, g.s.y), at(0, g.s.y)];
}
const ringPts = (e) => { const r = wipeoutRing(e) || [], out = []; for (let i = 0; i < r.length; i += 2) out.push([r[i], r[i + 1]]); return out; };

const lineBase = (e) => e.firstPoint || e.basePoint || e.position;
const lineDir = (e) => e.unitDirection || e.direction;
const CORNERS = ['corner1', 'corner2', 'corner3', 'corner4'];
const at = (k, p, extra) => ({ k, x: p[0], y: p[1], ...extra });
const xy = (k, p, extra) => ({ k, x: p.x, y: p.y, ...extra });

const MAX = 500; // tek nesnede en çok köşe tutamacı

const FLAT = new Set(['LWPOLYLINE', 'POLYLINE2D', 'CIRCLE', 'ARC', 'SOLID', 'TRACE']); // köşeleri kendi düzleminde olanlar
/** Varlığın tutamaçları (dünya koordinatı) */
export function entityGrips(e, { bbox = null, mid = true, px = 1, id = null, doc = null, spline = null } = {}) {
  const ext = EXT.gripProviders?.[e.type];
  if (ext) { const r = ext.grips?.(e, { bbox, mid, px, id, doc }); if (r) return r; }
  if (FLAT.has(e.type) && isTiltedOcs(e)) { // eğik düzlem: tutamaçlar izdüşüm yerinde
    const M = ocsMatrix(e);
    return entityGrips(planeCopy(e), { mid, px, id, doc }).map((g) => { const [x, y] = ocsApply(M, [g.x, g.y]); return { ...g, x, y }; });
  }
  const f = flipOf(e), W = (o, p) => { const [x, y] = ocsApply(ocsMatrix(o), [p.x, p.y]); return { x, y }; }, fallback = () => (bbox && bbox.every((v) => Number.isFinite(v)) ? [at('move', [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2])] : []);
  switch (e.type) {
    case 'LINE': return [xy('start', e.startPoint), xy('end', e.endPoint), at('move', [(e.startPoint.x + e.endPoint.x) / 2, (e.startPoint.y + e.endPoint.y) / 2])];
    case 'LWPOLYLINE': case 'POLYLINE2D': return polyGrips(id, e, f, MAX).filter((g) => mid || !g.mid);
    case 'POLYLINE3D': return (e.vertices || []).slice(0, MAX).map((v, i) => at('v' + i, [v.x * f, v.y]));
    case 'CIRCLE': {
      const x = e.center.x * f, y = e.center.y, r = e.radius;
      return [at('move', [x, y]), at('q0', [x + r, y]), at('q1', [x, y + r]), at('q2', [x - r, y]), at('q3', [x, y - r])];
    }
    case 'ARC': {
      const [s, m, en] = arcPts3(e).map((p) => [p[0] * f, p[1]]);
      return [at('move', [e.center.x * f, e.center.y]), at('start', s), at('end', en), at('amid', m)];
    }
    case 'ELLIPSE': {
      const g = [xy('move', e.center)], full = ellFull(e), a0 = e.startAngle ?? 0, w = ellSweep(e);
      if (!full) g.push(at('start', ellAt(e, a0)), at('end', ellAt(e, a0 + w)));
      for (let q = 0; q < 4; q++) { const a = norm((q * Math.PI) / 2 - a0); if (full || (a > 1e-6 && a < w - 1e-6)) g.push(at('q' + q, ellAt(e, (q * Math.PI) / 2))); }
      return g;
    }
    case 'SPLINE': {
      if (splineMode(e, spline) === 'cv') { const tw = cvTwin(e); return e.controlPoints.slice(0, tw ? tw.from : undefined).slice(0, MAX).map((p, i) => xy('c' + i, p, { cv: true })); }
      return (e.fitPoints || []).slice(0, fitTwin(e) ? -1 : undefined).slice(0, MAX).map((p, i) => xy('f' + i, p));
    }
    case 'TEXT': case 'ATTDEF': {
      const b = bodyOf(e), p = textAnchor(e);
      if (!p) return fallback();
      const g = [xy('move', W(e, p))], s = b.startPoint && b.startPoint !== p ? W(e, b.startPoint) : null, pad = (b.textHeight || 2.5) * 0.5; // aynalı / eğik düzlem: çizildiği yer
      if (s && bbox && s.x >= bbox[0] - pad && s.x <= bbox[2] + pad && s.y >= bbox[1] - pad && s.y <= bbox[3] + pad) g.push(xy('move1', s)); // hizalı yazının sol alt noktası

      return g;
    }
    case 'MTEXT': {
      const p = e.insertionPoint, g = [xy('move', p)];
      if (e.rectWidth > 0) { const d = mtextDir(e), L = e.rectWidth * mtextSide(e); g.push(at('w', [p.x + d[0] * L, p.y + d[1] * L])); }
      return g;
    }
    case 'INSERT': {
      const g = [xy('move', W(e, e.insertionPoint))];
      (e.attribs || []).slice(0, MAX).forEach((a, i) => { const p = textAnchor(a); if (p && !(a.flags & 1) && a.isVisible !== false) g.push(xy('a' + i, W(a, p))); });
      return g;
    }
    case 'POINT': return [xy('move', e.position)];
    case 'XLINE': case 'RAY': {
      const p = lineBase(e), d = lineDir(e);
      if (!p || !d) return [];
      const L = (60 * px) / (Math.hypot(d.x, d.y) || 1), g = [xy('move', p), at('d1', [p.x + d.x * L, p.y + d.y * L])];
      if (e.type === 'XLINE') g.push(at('d2', [p.x - d.x * L, p.y - d.y * L]));
      return g;
    }
    case 'SOLID': case 'TRACE': case '3DFACE': { const s = e.type === '3DFACE' ? 1 : f; return CORNERS.flatMap((c, i) => (e[c] ? [at('k' + i, [e[c].x * s, e[c].y])] : [])); }
    case 'LEADER': return (e.vertices || []).slice(0, MAX).map((v, i) => xy('l' + i, v));
    case 'IMAGE': case 'PDFUNDERLAY': {
      const c = imgCorners(e);
      return c.length ? [at('move', [(c[0][0] + c[2][0]) / 2, (c[0][1] + c[2][1]) / 2]), ...c.map((p, i) => at('i' + i, p))] : fallback();
    }
    case 'WIPEOUT': { const r = ringPts(e); return r.length ? r.slice(0, MAX).map((p, i) => at('w' + i, p)) : fallback(); }
    case 'MULTILEADER': case 'MLEADER': { const g = mleaderGrips(id, e); return g.length ? g : fallback(); }
    default: return fallback();
  }
}

// ---------------------------------------------------------------- esnetme
/** Polyline: sıcak köşeler ve düz parça uçları birlikte ötelenir (köşe iki kez taşınmaz); tek başına yay ortası yayı büker */
function stretchPoly(e, grips, dx, dy) {
  const f = flipOf(e), n = e.vertices.length, move = new Set(), arcs = [];
  for (const g of grips) {
    const i = num(g.k);
    if (g.k[0] === 'v') { if (!e.vertices[i]) return false; move.add(i); continue; }
    if (isArcSeg(e, i)) arcs.push([i, g]); else { move.add(i); move.add((i + 1) % n); }
  }
  for (const i of move) { e.vertices[i].x += dx * f; e.vertices[i].y += dy; }
  for (const [i, g] of arcs) {
    const a = move.has(i), b = move.has((i + 1) % n);
    if (a && b) continue; // iki ucu da taşınan yay olduğu gibi ötelendi
    if (!stretchSegment(e, i, [(g.x + dx) * f, g.y + dy])) return false;
  }
  return true;
}

/** f'yi nesnenin kendi düzleminde (normal +Z) çalıştırır; normal sonra geri konur */
function inPlane(e, f) {
  const n = e.extrusionDirection;
  e.extrusionDirection = { x: 0, y: 0, z: 1 };
  try { return f(e); } finally { e.extrusionDirection = n; }
}
export function stretchByGrips(e, grips, dx, dy) {
  if (!grips.length) return false;
  const ext = EXT.gripProviders?.[e.type];
  if (ext?.stretch) { const r = ext.stretch(e, grips, dx, dy); if (r != null) return r; }
  if (grips.some((g) => isMoveGrip(g.k))) { transformEntity(e, translate(dx, dy)); return true; }
  if (FLAT.has(e.type) && isTiltedOcs(e)) { // eğik düzlem: imlecin düzlemdeki karşılığıyla; kenardan görünüyorsa belirsiz
    const V = ocsInverse(ocsMatrix(e));
    if (!V) return false;
    return inPlane(e, (q) => { const L = [V[0], V[1], V[2], V[3], 0, 0], [x, y] = ocsApply(L, [dx, dy]); return stretchByGrips(q, grips.map((g) => { const [gx, gy] = ocsApply(V, [g.x, g.y]); return { ...g, x: gx, y: gy }; }), x, y); });
  }
  const f = flipOf(e), P = (g) => [g.x + dx, g.y + dy], last = grips.at(-1);
  if (POLY.has(e.type)) return stretchPoly(e, grips, dx, dy);
  const shift = (p, s = 1) => { p.x += dx * s; p.y += dy; };
  switch (e.type) {
    case 'LINE': for (const g of grips) shift(g.k === 'start' ? e.startPoint : e.endPoint); return true;
    case 'CIRCLE': { const p = P(last), r = Math.hypot(p[0] * f - e.center.x, p[1] - e.center.y); if (!(r > 1e-12)) return false; e.radius = r; return true; }
    case 'ARC': {
      const pts = arcPts3(e), ks = new Set(grips.map((g) => ['start', 'amid', 'end'].indexOf(g.k)));
      if (ks.has(-1)) return false;
      if (ks.size === 3) { transformEntity(e, translate(dx, dy)); return true; }
      for (const i of ks) { pts[i][0] += dx * f; pts[i][1] += dy; }
      return arcThrough(e, pts);
    }
    case 'ELLIPSE': {
      for (const g of grips) {
        if (g.k[0] === 'q') { if (!ellStretchAxis(e, num(g.k), P(g))) return false; continue; }
        const w = ellParam(e, P(g));
        if (!Number.isFinite(w)) return false;
        const a0 = g.k === 'start' ? w : e.startAngle, a1 = g.k === 'end' ? w : e.endAngle;
        if (norm(a1 - a0) < 1e-9) return false;
        e.startAngle = norm(a0); e.endAngle = e.startAngle + norm(a1 - a0);
      }
      return true;
    }
    case 'SPLINE': {
      if (grips[0].k[0] === 'f') {
        return refitSpline(e, () => {
          const f = e.fitPoints, tw = fitTwin(e);
          for (const g of grips) { const i = num(g.k); if (!f[i]) return false; shift(f[i]); if (tw && i === 0) shift(f.at(-1)); }
          return true;
        });
      }
      const arr = e.controlPoints, tw = cvTwin(e);
      for (const g of grips) { const i = num(g.k); if (!arr[i]) return false; shift(arr[i]); if (tw && i + tw.step < arr.length) shift(arr[i + tw.step]); }
      dropFit(e);
      return true;
    }
    case 'MTEXT': {
      const p = P(last), d = mtextDir(e), s = mtextSide(e);
      const w = ((p[0] - e.insertionPoint.x) * d[0] + (p[1] - e.insertionPoint.y) * d[1]) / s;
      if (!(w > (e.textHeight || 2.5) * 0.5)) return false;
      e.rectWidth = w;
      return true;
    }
    case 'INSERT': for (const g of grips) { const a = e.attribs?.[num(g.k)]; if (!a) return false; transformEntity(a, translate(dx, dy)); } return true;
    case 'XLINE': case 'RAY': {
      const b = lineBase(e), d = lineDir(e), p = P(last), s = last.k === 'd2' ? -1 : 1, L = Math.hypot(p[0] - b.x, p[1] - b.y);
      if (!(L > 1e-12)) return false;
      const h = Math.hypot(d.x, d.y) || 1; // eğik (3B) yönün eğimi korunur
      d.x = (s * h * (p[0] - b.x)) / L; d.y = (s * h * (p[1] - b.y)) / L;
      return true;
    }
    case 'SOLID': case 'TRACE': case '3DFACE': for (const g of grips) { const c = e[CORNERS[num(g.k)]]; if (!c) return false; shift(c, e.type === '3DFACE' ? 1 : f); } return true;
    case 'LEADER': for (const g of grips) { const v = e.vertices[num(g.k)]; if (!v) return false; shift(v); } return true;
    case 'IMAGE': case 'PDFUNDERLAY': { // en-boy oranı korunur; karşı köşe sabit
      const c = imgCorners(e), i = num(last.k), a = c[(i + 2) % 4], b = c[i], p = P(last);
      const vx = b[0] - a[0], vy = b[1] - a[1], k = ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy);
      if (!(k > 1e-6)) return false;
      transformEntity(e, [k, 0, 0, k, a[0] * (1 - k), a[1] * (1 - k)]);
      return true;
    }
    case 'WIPEOUT': {
      const r = ringPts(e);
      for (const g of grips) { const q = r[num(g.k)]; if (!q) return false; q[0] += dx; q[1] += dy; }
      const w = makeWipeout(r, {}, { frame: e._frame !== false });
      if (!w) return false;
      for (const k of ['position', 'uPixel', 'vPixel', 'imageSize', 'clipping', 'clippingBoundaryType', 'countBoundaryPoints', 'clippingBoundaryPath']) e[k] = w[k];
      if (e.clipMode) e.clipMode = 0; // Ü2.4: ters kırpma sınırı halkanın içine işlendi (ikinci kez tersine çevrilmesin)
      return true;
    }
    default: { let ok = false; for (const g of grips) ok = stretchGripEntity(e, g.k, P(g)) || ok; return ok; } // MLEADER
  }
}

// ---------------------------------------------------------------- çok işlevli tutamaç seçenekleri
const O = {
  stretch: () => ({ id: 'stretch', label: t('Esnet') }),
  addv: () => ({ id: 'addv', label: t('Köşe ekle'), prompt: t('Yeni köşenin konumunu belirtin') }),
  remv: () => ({ id: 'remv', label: t('Köşe sil'), now: true }),
  toarc: () => ({ id: 'toarc', label: t('Yaya dönüştür'), prompt: t('Yayın geçeceği noktayı belirtin') }),
  toline: () => ({ id: 'toline', label: t('Doğruya dönüştür'), now: true }),
  lengthen: () => ({ id: 'lengthen', label: t('Uzunluğu değiştir'), prompt: t('Yeni uç noktayı belirtin') }),
  radius: () => ({ id: 'radius', label: t('Yarıçap'), prompt: t('Yarıçapı belirtin') }),
  addfit: () => ({ id: 'addfit', label: t('Uydurma noktası ekle'), prompt: t('Yeni uydurma noktasını belirtin') }),
  remfit: () => ({ id: 'remfit', label: t('Uydurma noktasını sil'), now: true }),
  refine: () => ({ id: 'refine', label: t('Köşeyi böl (biçim korunur)'), now: true }),
  showcv: () => ({ id: 'showcv', label: t('Kontrol noktalarını göster'), now: true, view: 'cv' }),
  showfit: () => ({ id: 'showfit', label: t('Uydurma noktalarını göster'), now: true, view: 'fit' }),
  remcv: () => ({ id: 'remcv', label: t('Köşe sil'), now: true }),
};
/** Kullanılamayan seçenek listede gri kalır: disabled, title (neden) */
const off = (o, cond, title) => (cond ? { ...o, disabled: true, title } : o);

/** Tutamacın seçenekleri; tek seçenek (yalnız Esnet) varsa menü gösterilmez */
export function gripOptions(e, k) {
  const ext = EXT.gripProviders?.[e?.type];
  if (ext?.options) { const r = ext.options(e, k); if (r) return r; }
  const only = [O.stretch()];
  if (!e) return only;
  if (/^[vm]\d+$/.test(k) && isEditablePoly(e)) {
    const i = num(k);
    if (k[0] === 'v') return [O.stretch(), O.addv(), off(O.remv(), e.vertices.length <= 2, t('Polyline en az 2 köşeli olmalı'))];
    return [O.stretch(), O.addv(), isArcSeg(e, i) ? O.toline() : O.toarc()];
  }
  if ((e.type === 'LINE' || e.type === 'ARC') && (k === 'start' || k === 'end')) return [O.stretch(), O.lengthen()];
  if (e.type === 'ARC' && k === 'amid') return [O.stretch(), O.radius()];
  if (e.type === 'SPLINE' && k[0] === 'f') return [O.stretch(), O.addfit(), off(O.remfit(), e.fitPoints.length <= (fitTwin(e) ? 3 : 2), t('En az 2 uydurma noktası kalmalı')), ...(hasCv(e) ? [O.showcv()] : [])];
  if (e.type === 'SPLINE' && k[0] === 'c') {
    return [O.stretch(), ...(cvTwin(e) ? [] : [O.refine(), off(O.remcv(), !canRemoveCv(e), t('Bu derece için kontrol noktası sayısı en azda'))]), ...(e.fitPoints?.length >= 2 ? [O.showfit()] : [])];
  }
  return only;
}

/** Menü başlığı */
export function gripTitle(e, k) {
  if (/^v\d+$/.test(k) || (e?.type === 'SPLINE' && /^[cf]\d+$/.test(k))) return t('Köşe {n}', { n: num(k) + 1 });
  if (/^m\d+$/.test(k)) return t('Parça {n}{arc}', { n: num(k) + 1, arc: isArcSeg(e, num(k)) ? t(' (yay)') : '' });
  return k === 'amid' ? t('Orta nokta') : t('Uç nokta');
}

/** Seçeneği uygular (p dünya noktası; now seçeneklerinde yok) */
export function applyGripOption(e, k, id, p) {
  const ext = EXT.gripProviders?.[e.type];
  if (ext?.apply) { const r = ext.apply(e, k, id, p); if (r != null) return r; }
  if (isTiltedOcs(e)) { const V = p ? ocsInverse(ocsMatrix(e)) : null; return !!(V || !p) && inPlane(e, (x) => applyGripOption(x, k, id, p && ocsApply(V, p))); }
  const f = flipOf(e), i = num(k), q = p ? [p[0] * f, p[1]] : null;
  switch (id) {
    case 'addv': return insertVertex(e, i, q) >= 0;
    case 'remv': return removeVertex(e, i);
    case 'toarc': return segmentToArc(e, i, q);
    case 'toline': return i < segCount(e) && segmentToLine(e, i);
    case 'lengthen': {
      if (e.type === 'ARC') {
        const a = Math.atan2(q[1] - e.center.y, q[0] - e.center.x), s = k === 'start';
        if (!Number.isFinite(a) || norm((s ? e.endAngle : a) - (s ? a : e.startAngle)) < 1e-9) return false;
        if (s) e.startAngle = norm(a); else e.endAngle = norm(a);
        return true;
      }
      const a = k === 'start' ? e.endPoint : e.startPoint, b = k === 'start' ? e.startPoint : e.endPoint;
      const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
      const s = L2 ? ((p[0] - a.x) * dx + (p[1] - a.y) * dy) / L2 : 0;
      if (!(Math.abs(s) > 1e-9)) return false;
      if (b.z != null && a.z != null) b.z = a.z + (b.z - a.z) * s;
      b.x = a.x + dx * s; b.y = a.y + dy * s;
      return true;
    }
    case 'radius': { const r = Math.hypot(q[0] - e.center.x, q[1] - e.center.y); if (!(r > 1e-12)) return false; e.radius = r; return true; }
    case 'addfit': {
      const n = e.fitPoints.length, j = i === n - 1 && isClosed(e) ? n : i + 1;
      if (Math.hypot(p[0] - e.fitPoints[i].x, p[1] - e.fitPoints[i].y) < 1e-12) return false;
      return refitSpline(e, () => { e.fitPoints.splice(j, 0, { ...e.fitPoints[i], x: p[0], y: p[1] }); });
    }
    case 'remfit': {
      const tw = fitTwin(e);
      if (e.fitPoints.length <= (tw ? 3 : 2)) return false;
      return refitSpline(e, () => { e.fitPoints.splice(i, 1); if (tw && i === 0) e.fitPoints[e.fitPoints.length - 1] = { ...e.fitPoints[0] }; });
    }
    case 'refine': return refineCv(e, i);
    case 'remcv': return removeCv(e, i);
    default: return false;
  }
}

/**
 * Yazılan sayının ölçüldüğü merkez: daire/elips çeyrek tutamacında ve yay "Yarıçap" seçeneğinde uzaklık tutamaçtan değil
 * merkezden ölçülür (AutoCAD). Yoksa null.
 */
export function gripCenter(e, k, opt = 'stretch') {
  if (!e?.center || isTilted(e.extrusionDirection)) return null; // eğik düzlemde uzaklık izdüşümde kısalır
  const f = e.type === 'ELLIPSE' ? 1 : flipOf(e);
  return /^q\d$/.test(k) || opt === 'radius' ? [e.center.x * f, e.center.y] : null;
}
