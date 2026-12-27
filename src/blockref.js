// Blok tablosuna adıyla (e.name) başvuran nesne türleri. Ölçülerin ve tablonun çizimi kendi "*D4" / "*T1" bloğundadır:
// yalnız INSERT ve DIMENSION'ı izleyen kod, AutoCAD'in yay uzunluğu ölçüsünü resimsiz bırakırdı. Saf veri, bağımlılık yok.
export const BLOCK_REF_TYPES = new Set(['INSERT', 'MINSERT', 'DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'ACAD_TABLE']);
/** Nesnenin başvurduğu blok adı; yoksa null (MLEADER içerik bloğu: mleaderrefs.js) */
export const blockRefName = (e) => (e && typeof e.name === 'string' && e.name && BLOCK_REF_TYPES.has(e.type) ? e.name : null);
/** names bloklarına (iç içe dahil) bağlı tüm blok adları */
export function dependentBlocks(blocks, names) {
  const dep = new Set(names);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [bn, b] of blocks) {
      if (dep.has(bn)) continue;
      if ((b?.entities || []).some((x) => dep.has(blockRefName(x)))) { dep.add(bn); grew = true; }
    }
  }
  return dep;
}
