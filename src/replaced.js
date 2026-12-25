// "Yer değiştirme": bir adımda silinen nesnenin yerini alan ekleme (KIRP, KOPAR, BİRLEŞTİR…; aynı UID — uid.js) — saf mantık.
// Belge: docs/features/duzenleme-secenekleri.md ("Kırpılan nesnenin kimliği"). SPDX-License-Identifier: GPL-3.0-or-later
//
// AutoCAD'de kırpılan nesne aynı nesnedir: tutamacı, çizim sırası ve grup üyeliği sürer. Burada kırpma sil + ekle olduğundan üçü de aktarılır.

import { groupsOf, gkey } from './groups.js';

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
  if (!pairs.length && !changes.some((c) => c?.after && c.splitFrom != null)) return hooks; // yerinde kalan nesneden bölünen parçalar (HATCHEDIT ayrı taramalar) da gruba girer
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
  if (doc.groups?.size) {
    // KIRP / KOPAR / ayrı taramalar: yalnız ilk parça UID'yi devralır, bütün parçalar aynı gruplara girer.
    const sources = new Map(pairs.map(({ del, add }) => [add.id, del.id]));
    for (const c of changes) if (c?.after && c.splitFrom != null) sources.set(c.id, c.splitFrom);
    for (const g of doc.groups.values()) {
      const members = new Set(g.ids), add = [];
      for (const [id, source] of sources) if (members.has(source) && !members.has(id)) add.push(id);
      if (add.length) swaps.push({ g, from: g.ids, to: [...g.ids, ...add] });
    }
  }
  if (!swaps.length) return hooks;
  for (const s of swaps) s.g.ids = s.to;
  return { ...hooks, undo: () => { hooks?.undo?.(); for (const s of swaps) s.g.ids = s.from; }, redo: () => { for (const s of swaps) s.g.ids = s.to; hooks?.redo?.(); } };
}

/**
 * Grup kopyası (AutoCAD): bir grubun bütün üyeleri birlikte kopyalanınca (KOPYALA, AYNALA, DİZİ, yapıştırma) kopyalar da adsız bir
 * grup olur. Kaynak eşlemesi: kopyanın _srcUid'si (dxfident.js freshIdentity); yapıştırmada değişikliğin grp alanı (clip.js).
 */
export function copyGroups(doc, changes, hooks) {
  const adds = changes.filter((c) => c && c.before == null && c.after), pasted = adds.filter((c) => c.grp);
  if (!pasted.length && !(doc.groups?.size && adds.some((c) => c.after._srcUid))) return hooks;
  const sets = []; // [{ids, desc, selectable}]
  if (pasted.length) {
    const by = new Map();
    for (const c of pasted) { for (const g of c.grp) { if (!by.has(g)) by.set(g, []); by.get(g).push(c.id); } delete c.grp; }
    for (const [g, ids] of by) sets.push({ ids, desc: g.desc, selectable: g.selectable });
  } else {
    const src = new Map();
    for (const c of adds) if (c.after._srcUid) { const u = c.after._srcUid; if (!src.has(u)) src.set(u, []); src.get(u).push(c.id); }
    for (const g of doc.groups.values()) {
      const copies = g.ids.filter((id) => doc.items.has(id)).map((id) => src.get(doc.items.get(id).e.uid));
      if (copies.length < 2 || copies.some((l) => !l || l.length !== copies[0].length)) continue; // eksik kopyalanan grup çoğalmaz
      for (let k = 0; k < copies[0].length; k++) sets.push({ ids: copies.map((l) => l[k]), desc: g.desc, selectable: g.selectable });
    }
  }
  if (!sets.length) return hooks;
  const G = groupsOf(doc), made = [];
  let n = 1;
  for (const s of sets) { while (G.has(gkey('*A' + n))) n++; made.push({ name: '*A' + n, desc: String(s.desc || ''), selectable: s.selectable !== false, unnamed: true, ids: s.ids }); n++; }
  const put = () => { const T = groupsOf(doc); for (const g of made) T.set(gkey(g.name), g); };
  put();
  return { ...hooks, undo: () => { const T = groupsOf(doc); for (const g of made) T.delete(gkey(g.name)); hooks?.undo?.(); }, redo: () => { hooks?.redo?.(); put(); } };
}
