// OOPS: son SİL (ERASE), BLOK ya da WBLOCK ile silinen nesneler geri gelir; aradaki işlemler geri alınmaz (AutoCAD).
// Belge: docs/features/undo.md. SPDX-License-Identifier: GPL-3.0-or-later
import { t, tn } from './i18n.js';
import { assocUids, dropAssoc } from './hatchrefs.js';

const LAST = new WeakMap(); // belge → [{id, e, index}] silinme sırasıyla

const STEP = new WeakMap(); // silme adımı → {was: önceki kayıt, now: geri alınan kayıt}
/** UNDO kapalıyken de son silme işlemini anımsar. */
export function noteErased(doc, op) {
  const gone = (op?.changes || []).filter((c) => c.after == null && c.before);
  if (!gone.length) return;
  const top = doc.undoStack?.at(-1);
  if (top?.changes?.some((c) => c.id === gone[0].id && c.after == null)) STEP.set(top, { was: LAST.get(doc) || null });
  LAST.set(doc, gone.map((c) => ({ id: c.id, e: structuredClone(c.before), index: c.index, layers: new Map(layered(c.before).map((o) => [o.layer, doc.layers.get(o.layer)])) })));
}

/** Adımlar tek adımda birleşince (UNDO grubu, LISP, çok parçalı komut: undomem.js) silme kaydı birleşik adıma geçer: geri alınınca ilk silmeden önceki kayıt geçerli olur */
export function carryErased(ops, op) {
  const first = ops.find((o) => STEP.has(o));
  if (first) STEP.set(op, { was: STEP.get(first).was });
  return op;
}

/** run() nesneleri siler; gerçekten silinenler (kilitli katmandakiler kalır) anımsanır. Değişikliği dönmeyen işlemler (-BLOCK, betik) için */
export function erasing(doc, ids, run) {
  const list = [...new Set(ids)].map((id) => ({ id, before: doc.items.get(id)?.e })).filter((x) => x.before), at = new Map(doc.order.map((id, i) => [id, i]));
  const out = run();
  noteErased(doc, { changes: list.filter((x) => !doc.items.has(x.id)).map((x) => ({ ...x, after: null, index: at.get(x.id) })).sort((a, b) => a.index - b.index).map((x, i) => ({ ...x, index: x.index - i })) }); // sıra: tek tek silinmiş gibi (restoreErased sondan başa ekler)
  return out;
}

export function clearErased(doc) { LAST.delete(doc); }

/** Kayıt geri alma ile birlikte yürür: SİL geri alınınca ondan önceki silme, yinelenince aynı silme geçerli olur (registerCommitHook, src/ext/editcmds.js) */
export function trackErased({ doc, kind, op }) {
  const q = op && STEP.get(op), put = (l) => (l ? LAST.set(doc, l) : LAST.delete(doc));
  if (q && kind === 'undo') { q.now = LAST.get(doc) || null; put(q.was); } else if (q && kind === 'redo') put(q.now);
}

const layered = (e) => [e, ...(e.attribs || [])].filter((o) => o.layer);
/** Silinirken L olan katmanın şimdiki adı: arada yeniden adlandırılan katman UID'siyle bulunur (laytools.js renameLayer); temizlenmişse null */
function layerNow(doc, name, L) {
  const now = doc.layers.get(name);
  if (now && (now === L || !L?.uid || now.uid === L.uid)) return name;
  if (L?.uid) for (const [n, x] of doc.layers) if (x.uid === L.uid) return n;
  return now ? name : null;
}
/** Nesnenin geri konacak kopyası; katmanı çizimde kalmadıysa null (sessizce beyaz yeni katman açılmaz) */
function relayered(doc, x) {
  const e = structuredClone(x.e);
  for (const o of layered(e)) {
    const n = layerNow(doc, o.layer, x.layers.get(o.layer));
    if (n == null && o === e) return null;
    o.layer = n ?? e.layer;
  }
  return e;
}

/** @returns {{ids:number[], missing:number, noLayer:number}} geri gelenler; missing: bloğu, noLayer: katmanı artık çizimde olmayanlar */
export function restoreErased(doc) {
  const list = LAST.get(doc) || [], uids = new Set();
  for (const it of doc.items.values()) if (it.e?.uid) uids.add(it.e.uid);
  const back = list.filter((x) => !doc.items.has(x.id) && !uids.has(x.e.uid)); // SİL geri alınmışsa nesne zaten çizimdedir
  const placed = back.filter((x) => x.e.type !== 'INSERT' || doc.blocks.has(x.e.name)), missing = back.length - placed.length;
  const ok = placed.map((x) => ({ ...x, e: relayered(doc, x) })).filter((x) => x.e);
  for (const x of ok) uids.add(x.e.uid);
  const changes = ok.reverse().map((x) => {
    // Sınır da aynı SİL ile silindiyse birlikte döner. Arada silindiyse taramanın şekli korunur.
    const lost = x.e.type === 'HATCH' && assocUids(x.e._hassoc).some((u) => !uids.has(u));
    return { id: x.id, before: null, after: lost ? dropAssoc(x.e) : x.e, index: x.index, keepUid: true };
  });
  if (changes.length) doc.commit(tn('{n} silinen nesne geri getirildi', '{n} silinen nesne geri getirildi', changes.length), changes);
  return { ids: ok.map((x) => x.id), missing, noLayer: placed.length - ok.length };
}

export function oops(ed, app) {
  const r = restoreErased(ed.doc);
  if (r.missing) app.message(tn('{n} blok örneği geri getirilemedi: blok tanımı çizimde yok', r.missing), true);
  if (r.noLayer) app.message(tn('{n} nesne geri getirilemedi: katmanı çizimde yok', r.noLayer), true);
  if (r.ids.length) app.message(tn('{n} silinen nesne geri getirildi', r.ids.length));
  else if (!r.missing && !r.noLayer) app.message(t('Geri getirilecek silinmiş nesne yok'), true);
}
