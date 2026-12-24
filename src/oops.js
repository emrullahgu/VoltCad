// OOPS: son SİL ya da -BLOCK ile çizimden kalkan nesneleri geri getirir. GERİ AL'dan farkı: aradaki işlemler kalır. DOM yok.
const last = new WeakMap(); // çizim → [{id, e, index}]
const keyOf = (doc) => doc.undoStack || doc; // aynı belgeye başka dosya yüklenince yığın yenilenir: önceki çizimin nesneleri gelmez

/** run() nesneleri siler; gerçekten silinenler (kilitli katmandakiler kalır) anımsanır */
export function erasing(doc, ids, run) {
  const list = [...new Set(ids)].map((id) => ({ id, e: doc.items.get(id)?.e })).filter((x) => x.e), at = new Map(doc.order.map((id, i) => [id, i]));
  const out = run();
  const gone = list.filter((x) => !doc.items.has(x.id)).map((x) => ({ ...x, index: at.get(x.id) ?? -1 })).sort((a, b) => a.index - b.index);
  if (gone.length) last.set(keyOf(doc), gone);
  return out;
}

/** Dönüş: geri gelen nesne sayısı. Tek geri alma adımıdır; GERİ AL ile zaten dönmüş nesne ikinci kez eklenmez */
export function oops(doc, label) {
  const back = (last.get(keyOf(doc)) || []).filter((x) => !doc.items.has(x.id));
  if (!back.length) return 0;
  doc.commit(label, back.map((x) => ({ id: x.id, before: null, after: x.e, index: x.index })));
  last.delete(keyOf(doc));
  return back.length;
}
