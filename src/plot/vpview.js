// r5-plot: pafta görünüm penceresinin model ↔ kâğıt dönüşümü (saf mantık, DOM yok). Ekran (renderer.js drawLayout), çizdirme
// (pdf.js) ve proje bağları (projstruct.js) aynı hesabı kullanır. Ayrıntı: docs/features/plot.md "Görünüm pencereleri".
// Dönüşümün ve pencere alanlarının tek kaynağı src/layout/vp.js'tir (r6-pafta); burası çizdirmenin gereksindiği özetidir.
import { tess, I } from '../geometry.js';
import { vpTwist as twistOf, vpModelCenter, vpModelBox, vpValid, modelToPaper, clipItem, setVpModelCenter, VP_OFF, VP_NONRECT } from '../layout/vp.js';

const hx = (h) => { const s = String(h ?? '').trim().replace(/^0x/i, '').replace(/^0+/, '').toUpperCase(); return /^[0-9A-F]+$/.test(s) ? s : ''; };

export { vpModelCenter };
/** Burulma açısı (rad); vp.twistAngle derecedir (DXF 51). Tam tur 0 sayılır */
export function vpTwist(vp) { const a = twistOf(vp); return Math.abs(Math.sin(a)) < 1e-11 && Math.cos(a) > 0 ? 0 : a; }
/** (x, y) model noktası merkeze gelecek görüntü merkezi (hedef ve burulma korunur) */
export function vpDisplayCenter(vp, x, y) { const c = { ...vp, displayCenter: { x: 0, y: 0 } }; setVpModelCenter(c, x, y); return { x: c.displayCenter.x, y: c.displayCenter.y }; }

/**
 * Pencere görünümü: {vs: kâğıt/model oranı, c: [kâğıt merkezi], m: [model merkezi], tw: burulma (rad), box: görünen model kutusu, off}
 * ya da null (ölçek geçersiz). off: kullanıcının son hâli (vp.off); yazılmamışsa dosyadaki bayrak.
 */
export function vpView(vp) {
  if (!vpValid(vp) || !Number.isFinite(vp.height / vp.viewHeight)) return null;
  return { vs: vp.height / vp.viewHeight, c: [vp.viewportCenter.x, vp.viewportCenter.y], m: vpModelCenter(vp), tw: vpTwist(vp), box: vpModelBox(vp), off: vp.off !== undefined ? !!vp.off : !!(vp.statusBitFlags & VP_OFF) };
}

/** Model noktası → kâğıt noktası */
export const vpToPaper = (vp, x, y) => (vpView(vp) ? modelToPaper(vp, x, y) : null);

/**
 * Dikdörtgen olmayan kırpma (VPCLIP): sınır nesnesinin kapalı halkaları, kâğıt koordinatında; yoksa ya da sınır
 * bulunamıyorsa null (dikdörtgen kırpma geçerlidir). Bağ clipUid'dir; bağlanmamış pencerede dosyadaki tutamaç (340) aranır.
 */
export function vpClipRings(vp, paperDoc) {
  if (!vp || !paperDoc?.items) return null;
  let it = clipItem(paperDoc, vp);
  if (!it && vp.clipUid === undefined && vp.statusBitFlags & VP_NONRECT) {
    const h = hx(vp.clippingBoundaryId);
    if (h) for (const q of paperDoc.items.values()) if (hx(q.e?.handle) === h) { it = q; break; }
  }
  const rings = (it?.prims || []).flatMap((p) => (p.t === 'pl' && !p.infinite ? [p.pts] : p.t === 'fill' ? p.rings : [])).filter((q) => q.length >= 6);
  return rings.length ? rings : null;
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
