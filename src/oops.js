// OOPS: son SİL (ERASE), BLOK ya da WBLOCK ile silinen nesneler geri gelir; aradaki işlemler geri alınmaz (AutoCAD).
// Belge: docs/features/undo.md. SPDX-License-Identifier: GPL-3.0-or-later
import { t, tn } from './i18n.js';

const LAST = new WeakMap(); // belge → [{id, e, index}] silinme sırasıyla

/** Az önce commit edilen silme adımını OOPS için anımsar (deleteIds / commit'ten hemen sonra çağrılır) */
export function noteErased(doc) {
  const gone = (doc.undoStack.at(-1)?.changes || []).filter((c) => c.after == null && c.before);
  if (gone.length) LAST.set(doc, gone.map((c) => ({ id: c.id, e: structuredClone(c.before), index: c.index })));
}

/** @returns {{ids:number[], missing:number}} geri gelenler; missing: bloğu artık çizimde olmayanlar */
export function restoreErased(doc) {
  const list = LAST.get(doc) || [], uids = new Set();
  for (const it of doc.items.values()) if (it.e?.uid) uids.add(it.e.uid);
  const back = list.filter((x) => !doc.items.has(x.id) && !uids.has(x.e.uid)); // SİL geri alınmışsa nesne zaten çizimdedir
  const ok = back.filter((x) => x.e.type !== 'INSERT' || doc.blocks.has(x.e.name));
  if (ok.length) doc.commit(tn('{n} silinen nesne geri getirildi', '{n} silinen nesne geri getirildi', ok.length), ok.reverse().map((x) => ({ id: x.id, before: null, after: structuredClone(x.e), index: x.index, keepUid: true })));
  return { ids: ok.map((x) => x.id), missing: back.length - ok.length };
}

export function oops(ed, app) {
  const r = restoreErased(ed.doc);
  if (r.missing) app.message(tn('{n} blok örneği geri getirilemedi: blok tanımı çizimde yok', r.missing), true);
  if (r.ids.length) app.message(tn('{n} silinen nesne geri getirildi', r.ids.length));
  else if (!r.missing) app.message(t('Geri getirilecek silinmiş nesne yok'), true);
}
