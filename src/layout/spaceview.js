// Her alanın (model, her pafta) kendi görünümü: sekme değişince bırakıldığı yerden devam eder; .vcad'in "view" alanı. DOM yok.
import { storeTile, show, packTiles, unpackTiles } from './tiles.js';

const V = new WeakMap(); // CadDocument (model) ya da pafta kaydı → {cx, cy, s}
const keyOf = (r) => r.layout?.L || r.doc;
/** Alan değişmeden önce çağrılır */
export function rememberView(r) { if (!r.layout) storeTile(r); V.set(keyOf(r), { ...r.view }); }
/** setLayout: bırakılan alanın görünümü saklanır. VPMAX açıkken sekmeyle çıkılırsa VPMIN gibi modelin eski görünümü kalır */
export function leaveSpace(app, r) {
  rememberView(r);
  if (app.vpMaxed && !r.layout) { setModelView(r, app.vpMaxed.model); app.vpMaxed = null; }
}
/** Alan değiştikten sonra: saklı görünüm varsa uygular */
export function recallView(r) {
  const v = V.get(keyOf(r));
  if (!v || !(v.s > 0)) return false;
  r.view = { ...v }; r.cacheView = null; r.request?.();
  return true;
}
export const peekModelView = (r) => (r.layout ? V.get(r.doc) || null : { ...r.view });
/** Arka plandaki sekmenin model görünümü (paftada bırakılmışsa) */
export const savedModelView = (doc) => V.get(doc) || null;
export const setModelView = (r, v) => { if (v) V.set(r.doc, { ...v }); };

/** .vcad "view": model görünümü (paftadayken de) ve VPORTS düzeni */
export function packView(doc, view, r = null) {
  const v = r ? peekModelView(r) : view, tiles = packTiles(doc, r);
  return v ? { cx: v.cx, cy: v.cy, s: v.s, ...(tiles ? { tiles } : {}) } : tiles ? { tiles } : null;
}
/** DXF/DWG açıldı: dosyadaki bölmeler görünümleriyle, yoksa çizim sığdırılır */
export function openedView(r) { if (r.doc?.vtiles?.list?.length > 1) show(r); else r.zoomExtents(); }
/** Dosyadaki görünümü uygular; yoksa ya da bozuksa çizim sığdırılır */
export function applyView(r, v) {
  unpackTiles(r.doc, v?.tiles);
  if (r.doc.vtiles) show(r);
  else if (v && v.s > 0 && Number.isFinite(v.cx) && Number.isFinite(v.cy)) { r.view = { cx: v.cx, cy: v.cy, s: v.s }; r.request?.(); } else r.zoomExtents();
}
