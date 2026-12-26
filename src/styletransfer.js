// Ölçü ve çoklu kılavuz stillerinin başka çizime taşınması (pano, WBLOCK) — saf mantık, DOM yok. Tablo stilleri: src/table/transfer.js
// Nesne görünüşünü kendinde taşır; stil tanımı gelmezse hedefte stil yönetilemez (AutoCAD kullanılan stilleri nesneyle birlikte taşır).
// Hedefte aynı adlı stil varsa hedefinki geçerlidir. Belge: docs/features/pano.md
import { STANDARD, dsState, findName, normalizeStyle as normDim } from './dimstyle.js';
import { REF_TABLE } from './dim/vars.js';
import { BUILTIN_STYLES, isMLeader, mlStyleName, normalizeStyle as normMl, styleTable as mlTable } from './mleader.js';

const LENS = { dim: ['DIMTXT', 'DIMASZ', 'DIMEXO', 'DIMEXE', 'DIMGAP', 'DIMTSZ', 'DIMDLE', 'DIMDLI', 'DIMFXL', 'DIMCEN'], ml: ['h', 'asz', 'dogleg', 'gap', 'bs'] };
const up = (s) => String(s ?? '').toUpperCase();
const DIMS = /DIMENSION$|^LEADER$|^TOLERANCE$/;
const main = (doc) => doc._model || doc;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** Nesnelerin kullandığı adlı stiller: {dim: {ad: stil}, ml: {ad: stil}} (yerleşik olanlar hariç) */
export function namedStylesOf(doc, ents) {
  const m = main(doc), out = { dim: {}, ml: {} };
  for (const e of ents) {
    if (DIMS.test(e?.type) && e.styleName) {
      const k = findName(m._dimStyles?.tbl, e.styleName);
      if (k && up(k) !== up(STANDARD)) out.dim[k] ??= normDim(m._dimStyles.tbl[k], k);
    } else if (isMLeader(e)) {
      const k = findName(m._mlStyles, mlStyleName(e));
      if (k && !BUILTIN_STYLES[k]) out.ml[k] ??= normMl(m._mlStyles[k], k);
    }
  }
  return out;
}
export const hasStyles = (s) => Object.keys(s.dim).length + Object.keys(s.ml).length > 0;
/** Nesnelerin ve stillerin başvurduğu bloklar (özel ok, içerik bloğu) ile yazı stilleri: {blocks: [ad], text: [ad]} */
export function styleRefs(styles, ents = []) {
  const blocks = new Set(), text = new Set();
  for (const s of [...Object.values(styles.dim), ...ents.map((e) => e?._dv).filter(isObj)]) for (const [k, T] of Object.entries(REF_TABLE)) if (s[k]) (T === 'STYLE' ? text : blocks).add(s[k]);
  for (const s of Object.values(styles.ml)) { for (const n of [s.block, s.arrow]) if (n) blocks.add(n); if (s.tstyle) text.add(s.tstyle); }
  return { blocks: [...blocks], text: [...text] };
}
/** Güvenilmez pano girdisi */
export function cleanNamedStyles(o) {
  const of = (x, norm) => { const out = {}; for (const [n, s] of Object.entries(isObj(x) ? x : {}).slice(0, 500)) if (isObj(s)) { const v = norm(s, n); if (v.name === n) out[n] = v; } return out; };
  return { dim: of(o?.dim, normDim), ml: of(o?.ml, normMl) };
}
const scaled = (s, keys, f) => { const o = structuredClone(s); if (f !== 1) for (const k of keys) if (o[k]) o[k] *= f; return o; };
/** Hedefte olmayan stiller, hedefin birimine ölçeklenmiş: {dim: Map, ml: Map} */
export function missingNamed(doc, styles, f = 1) {
  const m = main(doc), pick = (tbl, src, keys) => new Map(Object.entries(src || {}).filter(([n]) => !findName(tbl, n)).map(([n, s]) => [n, scaled(s, keys, f)]));
  return { dim: pick(m._dimStyles?.tbl, styles?.dim, LENS.dim), ml: pick(m._mlStyles, styles?.ml, LENS.ml) };
}
/** Stilleri ekler → geri alma kancaları {undo, redo}; eklenecek yoksa null */
export function installNamed(doc, add) {
  if (!add || !(add.dim.size + add.ml.size)) return null;
  const m = main(doc), put = () => { for (const [n, s] of add.dim) dsState(m).tbl[n] ??= s; for (const [n, s] of add.ml) mlTable(m)[n] ??= s; };
  put();
  return {
    undo: () => { // bu arada geçerli yapılan ya da düzenlenen stil kullanıcınındır
      const D = dsState(m), M = mlTable(m);
      for (const [n, s] of add.dim) if (D.tbl[n] === s && D.cur !== n) delete D.tbl[n];
      for (const [n, s] of add.ml) if (M[n] === s) delete M[n];
    },
    redo: put,
  };
}
