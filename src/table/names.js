// Tablo — hücre modelindeki ad başvuruları (blok, yazı stili). RENAME (src/block/rename.js)
// modeli de izlemezse tablonun sonraki düzenlemesi eski adı arar: hücredeki blok kaybolur, yazı Standard'a döner. Belge: docs/features/tablo.md
import { contentHash } from '../dxfident.js';
import { dec } from './scan.js';

const cellsOf = (e) => (e?.type === 'INSERT' && Array.isArray(e._tbl?.cells) ? e._tbl.cells : []);
/** e._tbl hücrelerindeki adları yerinde değiştirir → değişti mi. block / style: (ad) → yeni ad ya da undefined. dry: yalnız bakar */
export function renameInTable(e, { block = null, style = null }, dry = false) {
  let hit = false;
  const src = !dry && e?._tsrc?.key && cellsOf(e).length && e._tsrc.key === contentHash({ t: e._tbl });
  for (const row of cellsOf(e)) for (const x of row || []) {
    const b = block && x?.blk ? block(x.blk.name) : undefined, s = style && x?.st ? style(x.st) : undefined;
    if (b === undefined && s === undefined) continue;
    if (dry) return true;
    if (b !== undefined) x.blk.name = b;
    if (s !== undefined) x.st = s;
    hit = true;
  }
  if (dry || !e?._tsrc) return hit;
  // kaynaktaki ACAD_TABLE ad değişince tablo olarak kalır: içerik anahtarı ve kayıttaki yazı stili adı da değişir
  if (style && Array.isArray(e._tsrc.rec)) { const n = (p) => (p[0] === 7 ? style(dec(p[1])) : undefined); if (e._tsrc.rec.some((p) => n(p) !== undefined)) e._tsrc = { ...e._tsrc, rec: e._tsrc.rec.map((p) => { const v = n(p); return v === undefined ? p : [7, v]; }) }; }
  if (hit && src) e._tsrc = { ...e._tsrc, key: contentHash({ t: e._tbl }) };
  return hit;
}
/** Tablo stillerindeki yazı stili adları ({ad → stil} yerinde değişir) */
export function renameInTableStyles(tbl, style) {
  for (const S of Object.values(tbl || {})) for (const k of ['title', 'header', 'data']) { const v = S?.[k]?.st ? style(S[k].st) : undefined; if (v !== undefined) S[k].st = v; }
}
/** Hücrelere verilen yazı stili adları: boş hücreninki çizimde görünmez ama kullanılıyor sayılır (PURGE, pano, WBLOCK) */
export const cellTextStyles = (e) => [...new Set(cellsOf(e).flatMap((row) => (row || []).map((x) => x?.st)).filter(Boolean))];
