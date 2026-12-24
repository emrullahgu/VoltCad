// ESNET (STRETCH): pencere içindeki tanım noktaları kayar — saf mantık. Belge: docs/features/duzenleme-secenekleri.md
// SPDX-License-Identifier: GPL-3.0-or-later
//
// AutoCAD kuralları: tümü pencerede kalan nesne bütün olarak taşınır. Kesilen nesnede köşe, uç, denetim noktası gibi tanım noktaları kayar;
// yayda kiriş ile yay ortası arasındaki yükseklik korunur; daire, elips, blok ve yazı yalnız merkez / ekleme noktası pencerede ise taşınır.
import { transformEntity, normalizeOcs } from './document.js';
import { stretchVp } from './layout/vp.js'; // r6-pafta
import { translate } from './geometry.js';
import { nativizeMLeader, stretchMLeader } from './mleader.js';
import { inPoly } from './selectgeom.js';
import { ocsMatrix, ocsInverse, ocsApply, isTiltedOcs, normalOf } from './ocs.js';

const TAU = Math.PI * 2, norm = (a) => ((a % TAU) + TAU) % TAU;
const CORNERS = ['corner1', 'corner2', 'corner3', 'corner4'];
const nonZero = (p) => p && (p.x || p.y);

/** Yazı, blok, daire… için tek tanım noktası (WCS) */
function anchorOf(e) {
  const t = typeof e.text === 'object' && e.text ? e.text : e;
  const just = (t.halign || t.valign) && t.halign !== 3 && t.halign !== 5 && nonZero(t.endPoint);
  const p = e.insertionPoint || e.center || (just ? t.endPoint : t.startPoint) || e.position || e.firstPoint || e.basePoint; // firstPoint: XLINE / RAY
  if (!p) return p;
  const q = ocsApply(ocsMatrix({ ...e, extrusionDirection: normalOf(t) || normalOf(e) }), [p.x, p.y]); // −Z: ayna, eğik: izdüşüm
  return { x: q[0], y: q[1] };
}
/** Uçları A ve B'ye giden yay (A'dan B'ye saat yönünün tersi), yay yüksekliği korunur */
function reshapeArc(e, A, B) {
  let sw = norm(e.endAngle - e.startAngle); if (sw < 1e-12) sw = TAU;
  const c = Math.hypot(B[0] - A[0], B[1] - A[1]), h = e.radius * (1 - Math.cos(sw / 2));
  if (!(c > 1e-9) || !(h > 1e-12)) return false;
  const b = (2 * h) / c, th = 4 * Math.atan(b), r = c / (2 * Math.sin(th / 2)), k = r * Math.cos(th / 2);
  const cx = (A[0] + B[0]) / 2 - (k * (B[1] - A[1])) / c, cy = (A[1] + B[1]) / 2 + (k * (B[0] - A[0])) / c;
  if (![cx, cy, r].every(Number.isFinite)) return false;
  e.center.x = cx; e.center.y = cy; e.radius = Math.abs(r);
  e.startAngle = norm(Math.atan2(A[1] - cy, A[0] - cx)); e.endAngle = norm(Math.atan2(B[1] - cy, B[0] - cx));
  return true;
}

/**
 * @param win [x0, y0, x1, y1] (+ more: aynı nesneyi kesen öteki pencereler, poly: kement / çokgen seçimi)
 * @param bbox nesnenin çizilen kutusu; bütünüyle bir pencerede kalan nesne bütün taşınır
 */
export function stretchEntity(e, win, dx, dy, bbox = null) {
  const areas = [win, ...(win.more || [])];
  const inside = (x, y, w) => x >= w[0] && x <= w[2] && y >= w[1] && y <= w[3] && (!w.poly || inPoly(x, y, w.poly));
  const inw = (p) => !!p && areas.some((w) => inside(p.x, p.y, w));
  const mv = (p) => { p.x += dx; p.y += dy; }, whole = () => transformEntity(e, translate(dx, dy));
  /** Listedeki noktalar (f: x işareti). Dönüş: kayan nokta sayısı */
  const pts = (list, f = 1) => { let n = 0; for (const p of list || []) if (p && inw({ x: p.x * f, y: p.y })) { p.x += dx * f; p.y += dy; n++; } return n; };
  if (bbox && areas.some((w) => inside(bbox[0], bbox[1], w) && inside(bbox[2], bbox[3], w) && inside(bbox[0], bbox[3], w) && inside(bbox[2], bbox[1], w))) { whole(); return; }
  const f = e.extrusionDirection?.z < -0.5 ? -1 : 1;
  if (isTiltedOcs(e) && ['LWPOLYLINE', 'POLYLINE2D', 'SOLID', 'TRACE'].includes(e.type)) { // eğik düzlem: köşe çizildiği yerde sınanır, düzlem içindeki karşılığıyla kayar
    const M = ocsMatrix(e), V = ocsInverse(M), list = (e.vertices || CORNERS.map((k) => e[k])).filter(Boolean), at = (v) => { const q = ocsApply(M, [v.x, v.y]); return { x: q[0], y: q[1] }; };
    if (!V) { if (list.every((v) => inw(at(v)))) whole(); return; } // kenardan görünen düzlem: yalnız bütünü taşınır
    for (const v of list) if (inw(at(v))) { v.x += V[0] * dx + V[2] * dy; v.y += V[1] * dx + V[3] * dy; }
    return;
  }
  if (e.type === 'ARC' && isTiltedOcs(e)) { const c = anchorOf(e); if (!c || inw(c)) whole(); return; }
  switch (e.type) {
    case 'LINE': pts([e.startPoint, e.endPoint]); return;
    case 'LWPOLYLINE': case 'POLYLINE2D': pts(e.vertices, f); return;
    case 'POLYLINE3D': case 'LEADER': pts(e.vertices); return;
    case 'MLINE': { // köşeler WCS'dedir; yön ve gönye çizimde / kayıtta yeniden hesaplanır (mline.js)
      const v = (e.vertices || []).map((q) => q.vertex || q);
      if (pts(v) && e.startPoint) { e.startPoint.x = v[0].x; e.startPoint.y = v[0].y; }
      return;
    }
    case 'SOLID': case 'TRACE': pts(CORNERS.map((k) => e[k]), f); return;
    case '3DFACE': pts(CORNERS.map((k) => e[k])); return;
    case 'SPLINE': {
      if (!e.controlPoints?.length) { pts(e.fitPoints); return; }
      const n = pts(e.controlPoints);
      if (n && n < e.controlPoints.length && e.fitPoints?.length) { e.fitPoints = []; e.numberOfFitPoints = 0; delete e.startTangent; delete e.endTangent; } else if (n) for (const p of e.fitPoints || []) mv(p);
      return;
    }
    case 'ARC': {
      const c = { ...e.center, x: e.center.x * f }, at = (a) => ({ x: c.x + f * e.radius * Math.cos(a), y: c.y + e.radius * Math.sin(a) });
      const s = inw(at(e.startAngle)), t = inw(at(e.endAngle));
      if (s && t) whole();
      else if (s || t) {
        const x = structuredClone(e); normalizeOcs(x);
        const q = (a, on) => [x.center.x + x.radius * Math.cos(a) + (on ? dx : 0), x.center.y + x.radius * Math.sin(a) + (on ? dy : 0)];
        const [S, T] = f < 0 ? [t, s] : [s, t]; // ters normalde uçlar yer değiştirir
        if (reshapeArc(x, q(x.startAngle, S), q(x.endAngle, T))) Object.assign(e, x);
      }
      return;
    }
    case 'VIEWPORT': stretchVp(e, (p) => !!inw(p), dx, dy); return;
    case 'DIMENSION':
      if (!e._native) { whole(); return; }
      if (e.centerPoint && e._kind !== 'ang') { // yarıçap, çap, yay uzunluğu: ölçülen değer değişmez; merkez dışarıdaysa yalnız ölçü çizgisinin ucu ve yazı kayar
        if (inw(e.centerPoint)) whole(); else pts([...(e._kind === 'arclen' ? [e.textPoint] : [e.arcPoint, e._jogPt, e._ovr]), e._txtPt]);
        return;
      }
      pts([e.subDefinitionPoint1, e.subDefinitionPoint2, e.definitionPoint, e._txtPt, ...(e._textMoved && !e._kind ? [e.textPoint] : []), ...(e._kind === 'ang' || e._kind === 'ord' ? [e.centerPoint, e.firstPoint, e.arcPoint, e.textPoint] : [])]); return;
    case 'MULTILEADER': case 'MLEADER': if (nativizeMLeader(e)) { stretchMLeader(e, win.slice(0, 4), dx, dy); return; } // yalnız penceredeki köşeler
    // falls through
    default: { const ref = anchorOf(e); if (!ref || inw(ref)) whole(); }
  }
}
