// Ortak tablodaki bir ad değişince (RENAME: blok, katman, çizgi tipi, yazı stili) o adı kullanan bütün nesneler, hangi sekmede olurlarsa
// olsunlar, aynı anda yeni ada geçer: canlı nesneler ve geri al / yinele adımlarında saklanan hâlleri. Yoksa pafta sonradan açıldığında ya da
// o sekmede başka iş yapıldığında geri alma tanımı eski ada döndürür, pafta yeni adda kalır ve blok ekrandan kaybolurdu. Saf mantık, DOM yok.
import { eachChange } from './undomem.js';

/**
 * @param {object} doc belge; fix(e) → değişmiş kopya | null (değişmedi)
 * @param {boolean} items canlı nesneler de (etkin belgede yalnız adımlar: nesneleri adımın kendi değişiklikleri çevirir)
 */
export function sweepRefs(doc, fix, items = true) {
  for (const op of [...(doc.undoStack || []), ...(doc.redoStack || [])]) for (const c of eachChange(op)) for (const k of ['before', 'after']) { const q = c[k] && fix(c[k]); if (q) c[k] = q; }
  const ch = [];
  if (items) for (const [id, it] of doc.items) { const after = fix(it.e); if (after) ch.push({ id, before: it.e, after }); }
  if (ch.length) { doc._applyChanges(ch, 'after'); doc.dirty = true; doc.emit?.('change'); }
  return ch.length;
}
