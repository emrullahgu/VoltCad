// Ü4.7 Çizim sırası (DRAWORDER, TEXTTOFRONT, HATCHTOBACK, HPDRAWORDER) — saf mantık, DOM yok.
// Arayüz/komutlar: src/ext/hatch3.js · belge: docs/features/hatch3.md
// Belge çizim sırası doc.order dizisidir (ilk öğe en altta çizilir). Fonksiyonlar yeni dizi döndürür; girdiyi değiştirmez.

/**
 * Seçili nesneleri yeniden sıralar (seçimin kendi iç sırası korunur).
 * @param {Array} order geçerli sıra
 * @param {Iterable} ids taşınacak nesneler
 * @param {'front'|'back'|'above'|'under'} where en üst / en alt / başvuru nesnelerinin üstü / altı
 * @param {Iterable} [refs] above/under için başvuru nesneleri (taşınanlar arasında olanlar yok sayılır)
 * @returns {Array|null} yeni sıra; geçersiz istekte null
 */
export function reorderIds(order, ids, where, refs = []) {
  const set = new Set(ids);
  const moved = order.filter((id) => set.has(id));
  if (!moved.length) return null;
  const rest = order.filter((id) => !set.has(id));
  if (where === 'back') return [...moved, ...rest];
  if (where === 'front') return [...rest, ...moved];
  const rs = new Set([...refs].filter((id) => !set.has(id)));
  if (!rs.size) return null;
  const idx = rest.map((id, i) => (rs.has(id) ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return null;
  const at = where === 'above' ? Math.max(...idx) + 1 : Math.min(...idx);
  return [...rest.slice(0, at), ...moved, ...rest.slice(at)];
}

/** İki sıra aynı mı (gereksiz geri alma adımı oluşmasın) */
export const sameOrder = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * HPDRAWORDER: yeni taramanın sıra konumu.
 *  0 Yok (en üste eklenir) · 1 En alta · 2 En üste · 3 Sınırın arkasına · 4 Sınırın önüne (AutoCAD varsayılanı 3)
 * Sınır nesnesi bulunamazsa (3 ve 4) olağan ekleme (en üst) uygulanır.
 * @param {Array} order
 * @param {Iterable} boundaryIds sınır nesneleri
 * @returns {number} doc._insert konumu (-1: sona)
 */
export function hatchInsertIndex(order, boundaryIds, mode) {
  const m = +mode || 0;
  if (m === 1) return 0;
  if (m !== 3 && m !== 4) return -1;
  const bs = new Set(boundaryIds || []);
  if (!bs.size) return -1;
  let lo = Infinity, hi = -1;
  order.forEach((id, i) => { if (bs.has(id)) { if (i < lo) lo = i; if (i > hi) hi = i; } });
  if (hi < 0) return -1;
  return m === 3 ? lo : hi + 1;
}

/** TEXTTOFRONT seçenekleri: hangi türler öne alınır */
export const TEXT_FRONT_TYPES = {
  T: ['TEXT', 'MTEXT', 'ATTDEF', 'ATTRIB', 'ARCALIGNEDTEXT', 'RTEXT'],
  D: ['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'TOLERANCE'],
  L: ['LEADER', 'MLEADER', 'MULTILEADER', 'QLEADER'],
};
TEXT_FRONT_TYPES.A = [...TEXT_FRONT_TYPES.T, ...TEXT_FRONT_TYPES.D, ...TEXT_FRONT_TYPES.L];

/** Sıradaki, türü verilen kümede olan nesneler (types: Set) */
export function idsOfTypes(order, items, types) {
  const ts = types instanceof Set ? types : new Set(types);
  return order.filter((id) => ts.has(items.get(id)?.e?.type));
}
