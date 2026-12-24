// SELECTIONANNODISPLAY: seçili ek açıklamalı nesnenin öteki ölçek temsilleri model alanında soluk gösterilir (AutoCAD).
// Çizen: src/renderer.js drawTo (seçim bittikten sonra). Belge: docs/features/annoscale.md · testler: tests/r5-annotative.test.js
import { isAnno, nOfName, kOfN, repPrims } from '../annoscale.js';

export const selAnnoDisplay = { on: 1 };
export const REP_ALPHA = 0.35;
const MAX_OBJECTS = 200, MAX_REPS = 1000;

/** Seçimin geçerli olmayan temsilleri: drawTo'ya verilecek {items, order} görünüm belgesi ya da null */
export function otherReps(doc, sel) {
  if (!selAnnoDisplay.on || !doc || doc.isPaper || !sel?.size) return null;
  const items = new Map(), order = [];
  let n = 0, seen = 0;
  for (const id of sel) {
    if (++seen > 20000) break; // çok büyük seçim: gezinme akıcı kalsın
    const it = doc.items.get(id), a = it?.e?._anno;
    if (!a || !(a.scales?.length > 1) || it.e.type === 'HATCH' || !isAnno(it.e)) continue;
    if (++n > MAX_OBJECTS || order.length >= MAX_REPS) break;
    const ks = new Set([(+a.k).toPrecision(9)]);
    for (const nm of a.scales) {
      const N = nOfName(doc, nm), k = kOfN(doc, N);
      if (!(k > 0) || ks.has(k.toPrecision(9)) || order.length >= MAX_REPS) continue;
      ks.add(k.toPrecision(9));
      const r = repPrims(doc, it, N), key = `${id}|${nm}`;
      if (r?.bbox) { items.set(key, { id: key, e: it.e, prims: r.prims, bbox: r.bbox }); order.push(key); }
    }
  }
  return order.length ? Object.create(doc, { items: { value: items }, order: { value: order }, grid: { value: null } }) : null;
}
