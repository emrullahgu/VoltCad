// OOPS: son SİL (ERASE), BLOK ya da WBLOCK ile silinen nesneler geri gelir; aradaki işlemler geri alınmaz (AutoCAD).
// Belge: docs/features/undo.md. SPDX-License-Identifier: GPL-3.0-or-later
import { t, tn } from './i18n.js';
import { assocUids, dropAssoc } from './hatchrefs.js';

const LAST = new WeakMap(); // belge → [{id, e, index}] silinme sırasıyla

/** UNDO kapalıyken de son silme işlemini anımsar. */
export function noteErased(doc, op) {
  const gone = (op?.changes || []).filter((c) => c.after == null && c.before);
  if (gone.length) LAST.set(doc, gone.map((c) => ({ id: c.id, e: structuredClone(c.before), index: c.index })));
}

/** run() nesneleri siler; gerçekten silinenler (kilitli katmandakiler kalır) anımsanır. Değişikliği dönmeyen işlemler (-BLOCK, betik) için */
export function erasing(doc, ids, run) {
  const list = [...new Set(ids)].map((id) => ({ id, before: doc.items.get(id)?.e })).filter((x) => x.before), at = new Map(doc.order.map((id, i) => [id, i]));
  const out = run();
  noteErased(doc, { changes: list.filter((x) => !doc.items.has(x.id)).map((x) => ({ ...x, after: null, index: at.get(x.id) })).sort((a, b) => a.index - b.index).map((x, i) => ({ ...x, index: x.index - i })) }); // sıra: tek tek silinmiş gibi (restoreErased sondan başa ekler)
  return out;
}

export function clearErased(doc) { LAST.delete(doc); }

/** @returns {{ids:number[], missing:number}} geri gelenler; missing: bloğu artık çizimde olmayanlar */
export function restoreErased(doc) {
  const list = LAST.get(doc) || [], uids = new Set();
  for (const it of doc.items.values()) if (it.e?.uid) uids.add(it.e.uid);
  const back = list.filter((x) => !doc.items.has(x.id) && !uids.has(x.e.uid)); // SİL geri alınmışsa nesne zaten çizimdedir
  const ok = back.filter((x) => x.e.type !== 'INSERT' || doc.blocks.has(x.e.name));
  for (const x of ok) uids.add(x.e.uid);
  const changes = ok.reverse().map((x) => {
    // Sınır da aynı SİL ile silindiyse birlikte döner. Arada silindiyse taramanın şekli korunur.
    const lost = x.e.type === 'HATCH' && assocUids(x.e._hassoc).some((u) => !uids.has(u));
    return { id: x.id, before: null, after: lost ? dropAssoc(x.e) : structuredClone(x.e), index: x.index, keepUid: true };
  });
  if (changes.length) doc.commit(tn('{n} silinen nesne geri getirildi', '{n} silinen nesne geri getirildi', changes.length), changes);
  return { ids: ok.map((x) => x.id), missing: back.length - ok.length };
}

export function oops(ed, app) {
  const r = restoreErased(ed.doc);
  if (r.missing) app.message(tn('{n} blok örneği geri getirilemedi: blok tanımı çizimde yok', r.missing), true);
  if (r.ids.length) app.message(tn('{n} silinen nesne geri getirildi', r.ids.length));
  else if (!r.missing) app.message(t('Geri getirilecek silinmiş nesne yok'), true);
}
