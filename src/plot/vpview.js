// r5-plot: pafta görünüm penceresinin model ↔ kâğıt dönüşümü (saf mantık, DOM yok). Ekran (renderer.js drawLayout), çizdirme
// (pdf.js) ve proje bağları (projstruct.js) aynı hesabı kullanır. Ayrıntı: docs/features/plot.md "Görünüm pencereleri".
// VIEWPORT: görüntü merkezi (12/22) görüntü koordinatındadır (DCS). DCS = R(burulma) · (model − hedef); hedef 17/27, burulma 51 (derece).
import { tess, I } from '../geometry.js';

const NONRECT = 0x10000, OFF = 0x20000; // VIEWPORT 90
const hx = (h) => { const s = String(h ?? '').trim().replace(/^0x/i, '').replace(/^0+/, '').toUpperCase(); return /^[0-9A-F]+$/.test(s) ? s : ''; };

/** Burulma açısı (rad); vp.twistAngle derecedir (DXF 51) */
export function vpTwist(vp) {
  const a = +vp?.twistAngle;
  return Number.isFinite(a) && Math.abs(a % 360) > 1e-9 ? ((a % 360) * Math.PI) / 180 : 0;
}

/** Pencerenin merkezinde görünen model noktası [x, y] */
export function vpModelCenter(vp) {
  const dc = vp.displayCenter || { x: 0, y: 0 }, tg = vp.targetPoint || { x: 0, y: 0 }, a = vpTwist(vp), c = Math.cos(a), s = Math.sin(a);
  return [(+tg.x || 0) + c * dc.x + s * dc.y, (+tg.y || 0) - s * dc.x + c * dc.y];
}
/** vpModelCenter'ın tersi: (x, y) model noktası merkeze gelecek görüntü merkezi (hedef ve burulma korunur) */
export function vpDisplayCenter(vp, x, y) {
  const tg = vp.targetPoint || { x: 0, y: 0 }, a = vpTwist(vp), c = Math.cos(a), s = Math.sin(a), dx = x - (+tg.x || 0), dy = y - (+tg.y || 0);
  return { x: c * dx - s * dy, y: s * dx + c * dy };
}

/**
 * Pencere görünümü: {vs: kâğıt/model oranı, c: [kâğıt merkezi], m: [model merkezi], tw: burulma (rad), box: görünen model kutusu, off}
 * ya da null (ölçek geçersiz).
 */
export function vpView(vp) {
  const vs = vp?.height / vp?.viewHeight;
  if (!(vs > 0) || !Number.isFinite(vs) || !vp.viewportCenter) return null;
  const m = vpModelCenter(vp), tw = vpTwist(vp), hw = vp.width / vs / 2, hh = vp.height / vs / 2;
  const ex = tw ? Math.abs(Math.cos(tw)) * hw + Math.abs(Math.sin(tw)) * hh : hw, ey = tw ? Math.abs(Math.sin(tw)) * hw + Math.abs(Math.cos(tw)) * hh : hh;
  return { vs, c: [vp.viewportCenter.x, vp.viewportCenter.y], m, tw, box: [m[0] - ex, m[1] - ey, m[0] + ex, m[1] + ey], off: !!(vp.statusBitFlags & OFF) };
}

/** Model noktası → kâğıt noktası */
export function vpToPaper(vp, x, y) {
  const v = vpView(vp);
  if (!v) return null;
  const c = Math.cos(v.tw), s = Math.sin(v.tw), dx = (x - v.m[0]) * v.vs, dy = (y - v.m[1]) * v.vs;
  return [v.c[0] + c * dx - s * dy, v.c[1] + s * dx + c * dy];
}

/**
 * Dikdörtgen olmayan kırpma (VPCLIP): sınır nesnesinin (340) kapalı halkaları, kâğıt koordinatında; yoksa ya da sınır
 * bulunamıyorsa null (dikdörtgen kırpma geçerlidir).
 */
export function vpClipRings(vp, paperDoc) {
  const h = hx(vp?.clippingBoundaryId);
  if (!h || !(vp.statusBitFlags & NONRECT) || !paperDoc?.items) return null;
  for (const it of paperDoc.items.values()) {
    if (hx(it.e?.handle) !== h) continue;
    const rings = (it.prims || []).filter((p) => p.t === 'pl' && !p.infinite && p.pts.length >= 6).map((p) => p.pts);
    return rings.length ? rings : null;
  }
  return null;
}

/** Çerçevesi olarak çizilecek ilkeller: AutoCAD pencere sınırını kendi katmanında çizdirir (kırpılmışta sınır nesnesi zaten kâğıttadır) */
export function vpBorderPrims(vp, paperDoc) {
  if (vpClipRings(vp, paperDoc)) return [];
  const c = vp.viewportCenter, w = vp.width / 2, h = vp.height / 2, out = [];
  if (!(w > 0) || !(h > 0) || !Number.isFinite(c?.x) || !Number.isFinite(c?.y)) return out;
  const vertices = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => ({ x: c.x + x, y: c.y + y }));
  tess({ ...vp, type: 'LWPOLYLINE', layer: vp.layer || '0', colorIndex: vp.colorIndex ?? 256, flag: 1, vertices }, { m: I, layer: null, color: null, blocks: new Map(), depth: 0 }, out);
  return out;
}
