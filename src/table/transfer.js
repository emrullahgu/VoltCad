// Tablo — belgeler arası taşıma (saf mantık): pano, WBLOCK ve içerik kaynağında tablo stilleri; birim ölçeği. Belge: docs/features/tablo.md
import { isTable, styleTable, normalizeTableStyle, sanitizeTable, tableStyleOf } from './model.js';
import { refreshTable, resyncTables } from './geom.js';

const up = (s) => String(s ?? '').trim().toUpperCase();
const scaled = (S, f) => ({ ...S, hm: S.hm * f, vm: S.vm * f, title: { ...S.title, h: S.title.h * f }, header: { ...S.header, h: S.header.h * f }, data: { ...S.data, h: S.data.h * f } });
/** Nesnelerin (ve bloklardaki tabloların) kullandığı stiller: {ad → stil} */
export function stylesOf(doc, ents) {
  const have = (doc._model || doc).tableStyles?.tbl || styleTable(doc).tbl, out = {};
  for (const e of ents) if (isTable(e)) { const k = Object.keys(have).find((n) => up(n) === up(e._tbl.style)); if (k) out[k] = structuredClone(have[k]); }
  return out;
}
/** Güvenilmez pano girdisi: bozuk model atılır (tablo blok olarak kalır), stiller doğrulanır */
export function cleanTables(ents) { for (const e of ents) if (e._tbl !== undefined) { const T = e.type === 'INSERT' ? sanitizeTable(e._tbl) : null; if (T) e._tbl = T; else delete e._tbl; } return ents; }
export const cleanStyles = (o) => Object.fromEntries(Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {}).filter(([n, s]) => n && n.length <= 255 && s && typeof s === 'object').map(([n, s]) => [n, normalizeTableStyle(s, n)]));
/** Hedefte olmayan stiller, hedef birimine ölçeklenmiş: Map(ad → stil) */
export function missingStyles(doc, styles, f = 1) {
  const have = new Set(Object.keys(styleTable(doc).tbl).map(up));
  return new Map(Object.entries(styles || {}).filter(([n]) => !have.has(up(n))).map(([n, s]) => [n, f === 1 ? structuredClone(s) : scaled(s, f)]));
}
/** Birim ölçeği ekleme yerine modele işlenir: hedefin stili (hedef birimindedir) ikinci kez ölçeklenmesin */
export function bakeScale(e, f) {
  if (!isTable(e) || f === 1) return e;
  const T = e._tbl;
  T.rows = T.rows.map((v) => v * f); T.cols = T.cols.map((v) => v * f);
  for (const k of ['hm', 'vm']) if (T[k] != null) T[k] *= f;
  for (const row of T.cells) for (const x of row || []) if (x) { if (x.h) x.h *= f; if (x.blk && !x.blk.auto) x.blk.k *= f; }
  for (const k of ['xScale', 'yScale', 'zScale']) e[k] = (e[k] ?? 1) / f;
  return e;
}
/** Eklenen stiller için geri al / yinele: {undo, redo} */
export function installStyles(doc, styles) {
  const tbl = () => styleTable(doc).tbl, put = () => { for (const [n, s] of styles) tbl()[n] ??= s; };
  put();
  return { undo: () => { for (const [n, s] of styles) if (tbl()[n] === s) delete tbl()[n]; }, redo: () => { put(); resyncTables(doc); } };
}
/** Yapıştırılan tablonun bloğu yeniden mi çizilmeli: birim farklı ya da hedefte aynı adlı başka bir stil var (hedefin stili geçerlidir) */
export function redrawOnPaste(doc, styles, e, f) {
  if (!isTable(e)) return false;
  if (f !== 1) return true;
  const n = Object.keys(styles || {}).find((k) => up(k) === up(e._tbl.style)), S = tableStyleOf(doc, e._tbl.style);
  return !!n && up(S.name) === up(n) && JSON.stringify({ ...normalizeTableStyle(S, n) }) !== JSON.stringify(normalizeTableStyle(styles[n], n));
}
/** Tablo bloklarını hedefin stiliyle kurar; belgeye dokunmaz, yeni bloklar plana eklenir */
export function redrawPasted(doc, plan, ents) {
  if (!ents.length) return;
  const cur = styleTable(doc), pd = { blocks: new Map([...doc.blocks, ...plan.blocks]), textStyles: new Map([...plan.textStyles, ...doc.textStyles]), units: doc.units, tableStyles: { cur: cur.cur, tbl: { ...cur.tbl, ...Object.fromEntries(plan.tableStyles) } } };
  for (const e of ents) { refreshTable(pd, e); if (!doc.blocks.has(e.name)) plan.blocks.set(e.name, pd.blocks.get(e.name)); }
}
