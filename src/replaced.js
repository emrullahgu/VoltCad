// "Yer değiştirme": bir adımda silinen nesnenin yerini alan ekleme (KIRP, KOPAR, BİRLEŞTİR…; aynı UID — uid.js) — saf mantık.
// Belge: docs/features/duzenleme-secenekleri.md ("Kırpılan nesnenin kimliği"). SPDX-License-Identifier: GPL-3.0-or-later
//
// AutoCAD'de kırpılan nesne aynı nesnedir: tutamacı, çizim sırası ve grup üyeliği sürer. Burada kırpma sil + ekle olduğundan üçü de aktarılır.

/** Silinen → yerini alan ekleme çiftleri: [{del, add}] */
export function replacedPairs(changes) {
  let gone = null;
  for (const c of changes) if (c && c.after == null && c.before?.uid) (gone ||= new Map()).set(c.before.uid, c);
  if (!gone) return [];
  const out = [];
  for (const c of changes) {
    const u = c?.before == null && c?.after?.uid, d = u && gone.get(u);
    if (d) { gone.delete(u); out.push({ del: d, add: c }); }
  }
  return out;
}

/**
 * commit() içinde, stampChanges ile ensureUniqueHandles arasında çağrılır (nesneler henüz silinmemiştir).
 * @returns hooks (grup üyeliği aktarıldıysa sarılmış)
 */
export function keepReplaced(doc, changes, hooks) {
  const pairs = replacedPairs(changes);
  if (!pairs.length) return hooks;
  // tutamaç: tür aynıysa sürer (daire → yay gibi değişimde DWG/DXF kaydı eski türün tutamacına yazmasın diye yenisi verilir)
  for (const { del, add } of pairs) if (add.after.handle == null && del.before.handle != null && add.after.type === del.before.type) add.after.handle = del.before.handle;
  // çizim sırası: silinenin yerine (yeni ikinci parçalar en üstte kalır)
  const pos = new Map(), gone = new Set(changes.filter((c) => c && c.after == null).map((c) => c.id));
  if (pairs.length * gone.size < 4e6) {
    doc.order.forEach((id, i) => { if (gone.has(id)) pos.set(id, i); });
    const of = new Map(pairs.map((p) => [p.add, pos.get(p.del.id)])), out = [], put = [];
    for (const c of changes) {
      if (!c) continue;
      if (c.after == null) { if (pos.has(c.id)) out.push(pos.get(c.id)); continue; }
      const p = of.get(c); if (p == null) continue;
      let k = p; for (const q of out) if (q < p) k--; for (const q of put) if (q < p) k++;
      c.index = k; put.push(p);
    }
  }
  // grup üyeliği
  const swaps = [];
  if (doc.groups?.size) for (const g of doc.groups.values()) {
    const add = pairs.filter((p) => g.ids.includes(p.del.id) && !g.ids.includes(p.add.id)).map((p) => p.add.id);
    if (add.length) swaps.push({ g, from: g.ids, to: [...g.ids, ...add] });
  }
  if (!swaps.length) return hooks;
  for (const s of swaps) s.g.ids = s.to;
  return { ...hooks, undo: () => { hooks?.undo?.(); for (const s of swaps) s.g.ids = s.from; }, redo: () => { for (const s of swaps) s.g.ids = s.to; hooks?.redo?.(); } };
}
