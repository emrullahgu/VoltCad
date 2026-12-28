// Belgedeki bütün varlıkları gezme (standards.js ve dimstyle.js ortak kullanır; ayrı dosya: ikisi birbirini içe aktarmasın)
export const skipBlock = (n) => /^\*(model|paper)_space/i.test(String(n || ''));

/** Belgedeki varlıkları (model, blok tanımları, pafta) ziyaret eder: fn(e, where) — where: {id} | {block} | {layout} */
export function forEachEntity(doc, fn) {
  const visit = (e, w) => { if (!e) return; fn(e, w); for (const a of e.attribs || []) fn(a, w); };
  for (const [id, it] of doc.items) visit(it.e, { id });
  for (const b of doc.blocks.values()) { if (skipBlock(b.name)) continue; for (const e of b.entities || []) visit(e, { block: b.name }); }
  for (const l of doc.layouts || []) {
    if (l._doc) for (const it of l._doc.items.values()) visit(it.e, { layout: l.name });
    else for (const e of l.entities || []) visit(e, { layout: l.name });
  }
}
