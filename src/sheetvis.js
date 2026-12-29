// Pafta çıktısında (PDF / baskı) gerçekten ne görünür — saf mantık, DOM yok. Ön kontrol (src/precheck.js) çizdirmenin
// (src/pdf.js drawDoc) görünürlük kurallarını buradan okur: kapalı / donuk / çizdirilmeyen katman, gizlenmiş nesne, kapalı ya da
// geçersiz pencere, pencerede donuk katman, kâğıdın dışında kalan içerik. Belge: docs/features/precheck.md
import { layerShown } from './document.js';
import { isPlotLayer, viaSome } from './plot/noplot.js';
import { vpView } from './plot/vpview.js';
import { layoutPage } from './plot/layoutpage.js';
import { vpBox } from './layout/vp.js';
import { withVpLayers } from './vplayers.js';

/** Katman çıktıda neden görünmez: 'frozen' | 'off' | 'noplot' | null (görünür) */
export function hiddenLayer(layers, name) {
  const L = layers?.get?.(name);
  if (layers && !layerShown(layers, name)) return L?.frozen ? 'frozen' : 'off';
  return isPlotLayer(name, L) ? null : 'noplot';
}
const hits = (a, b) => !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
/** Öğenin çizdirilecek en az bir ilkeli var mı (src/pdf.js drawDoc ile aynı süzgeç) */
export function drawn(D, it) {
  if (!it?.prims?.length || D._isoHidden?.has(it.id) || !isPlotLayer(it.e?.layer, D.layers.get(it.e?.layer))) return false;
  const no = (n) => !isPlotLayer(n, D.layers.get(n));
  return it.prims.some((p) => D.primVisible(p) && !p.oleFrame && !p.noplot && !no(p.layer) && !viaSome(p, no));
}

/**
 * Paftanın çıktısı: {live: pafta zaten yüklüydü (nesne kimlikleri kalıcı), pd: kâğıt belgesi, page: sayfaya düşen kâğıt alanı | null, windows: [{vp, box, state}]}
 * state: null (model görünür) | 'invalid' | 'off' | 'outside' (kâğıdın dışında) | 'empty' (görünür nesnesi yok)
 * Yüklü olmayan paftanın kâğıt belgesi yalnız denetim için kurulur ve paftada bırakılmaz: denetim çizimi değiştirmez.
 */
export function sheetOutput(doc, L) {
  const live = !!L._doc;
  try { return { live, ...outputOf(doc, L) }; } finally { if (!live) delete L._doc; }
}
function outputOf(doc, L) {
  const pd = doc.paperDoc(L);
  let page = null;
  try { const w = layoutPage(doc, L).opts?.window; if (w?.length === 4 && w.every(Number.isFinite)) page = w; } catch { /* sayfa kurulamadı: kâğıt sınırı denetlenmez */ }
  const windows = (L.viewports || []).map((vp) => {
    const V = vpView(vp);
    const state = !V ? 'invalid' : V.off ? 'off' : page && !hits(vpBox(vp), page) ? 'outside'
      : withVpLayers(doc, vp, () => doc.order.some((id) => { const it = doc.items.get(id); return !!it?.bbox && hits(it.bbox, V.box) && drawn(doc, it); })) ? null : 'empty';
    return { vp, box: V?.box || null, state };
  });
  return { pd, page, windows };
}

/** Kâğıt (S: sheetOutput) ya da model nesnesi çıktıda neden görünmez: hiddenLayer nedenleri | 'empty' | 'outside' | null */
export function hiddenItem(D, id, page = null) {
  const it = D.items.get(id), r = hiddenLayer(D.layers, it?.e?.layer);
  if (r) return r;
  if (!drawn(D, it)) return 'empty';
  return page && it.bbox && !hits(it.bbox, page) ? 'outside' : null;
}

/** Hiçbir etkin pencerede çizdirilmeyen model nesneleri (paftasız çizimde: modelde görünmeyenler) */
export function unseenItems(doc, ids, sheets) {
  const active = sheets.flatMap((s) => s.windows.filter((w) => !w.state));
  let rest = ids;
  if (!sheets.length) return rest.filter((id) => !drawn(doc, doc.items.get(id)));
  for (const w of active) {
    if (!rest.length) break;
    rest = withVpLayers(doc, w.vp, () => rest.filter((id) => { const it = doc.items.get(id); return !(it?.bbox && hits(it.bbox, w.box) && drawn(doc, it)); }));
  }
  return rest;
}
