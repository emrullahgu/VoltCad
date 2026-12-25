// Ölçü ve çoklu kılavuz stillerinin çizimler arasında taşınması (pano, WBLOCK, başka çizimden blok). Saf mantık, DOM yok.
// Kural (AutoCAD): nesnelerin kullandığı stil birlikte gider; hedefte aynı adlı stil varsa hedefteki geçerlidir.
// SPDX-License-Identifier: GPL-3.0-or-later
import { dsState, findName, normalizeStyle, cleanName, fromLegacy, usageCount, STANDARD, RESERVED_RE } from '../dimstyle.js';
import { LEN_VARS } from './vars.js';
import { isMLeader, mlStyleName, serializeStyles, normalizeStyle as normalizeMl, styleTable as mlTable, BUILTIN_STYLES } from '../mleader.js';
import { forEachEntity } from '../standards.js';

const NAMED = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'LEADER', 'TOLERANCE']);
const BLK = ['DIMBLK', 'DIMBLK1', 'DIMBLK2', 'DIMLDRBLK'], LEN = ['DIMTXT', 'DIMASZ', 'DIMEXO', 'DIMEXE', 'DIMGAP', ...LEN_VARS];
const owner = (doc) => doc._model || doc; // tablo model belgesindedir
const up = (s) => String(s).toUpperCase();

/** Nesnelerin kullandığı stiller: {ad: stil} */
export function dimStylesOf(doc, ents) {
  const tbl = owner(doc)._dimStyles?.tbl, out = {};
  if (tbl) for (const e of ents) if (NAMED.has(e?.type) && e.styleName) { const k = findName(tbl, e.styleName); if (k && !out[k]) out[k] = normalizeStyle(tbl[k], k); }
  return out;
}
/** Stillerin ve ölçülerin adını verdiği yazı stilleri ve çizimdeki ok blokları */
export function dimRefs(doc, ents, styles) {
  const text = new Set(), blocks = new Set(), byU = new Map();
  for (const o of [...Object.values(styles), ...ents.map((e) => (e?.type === 'DIMENSION' ? e._dv : null))]) {
    if (!o) continue;
    if (o.DIMTXSTY) text.add(o.DIMTXSTY);
    for (const k of BLK) if (o[k]) { if (!byU.size) for (const n of doc.blocks.keys()) byU.set(up(n), n); const n = byU.get(up(o[k])); if (n) blocks.add(n); }
  }
  return { text, blocks };
}
/** Güvenilmez pano girdisi */
export function cleanDimStyles(o) {
  const out = {};
  for (const [n, s] of Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {}).slice(0, 500)) { const k = cleanName(n); if (k && k !== '__proto__' && !RESERVED_RE.test(k) && s && typeof s === 'object') out[k] = normalizeStyle(s, k); }
  return out;
}
/** Hedefte olmayan stiller, uzunlukları hedef birimine çevrilmiş (0 = otomatik değişmez): Map(ad → stil) */
export function missingDimStyles(doc, styles, f = 1) {
  const have = owner(doc)._dimStyles?.tbl || {}, out = new Map();
  for (const [n, s] of Object.entries(styles || {})) {
    if (up(n) === up(STANDARD) || findName(have, n)) continue; // Standard her çizimde vardır
    const x = structuredClone(s);
    if (f !== 1) for (const k of LEN) if (x[k]) x[k] *= f;
    out.set(n, x);
  }
  return out;
}
/** Tabloya ekler; {undo, redo}. legacy: tablo ilk kez kuruluyorsa Standard'a taşınacak eski tek stil (app.dimStyle) */
export function installDimStyles(doc, styles, legacy = null) {
  const md = owner(doc), put = () => {
    const fresh = !md._dimStyles, S = dsState(md);
    if (fresh && legacy && typeof legacy === 'object') S.tbl[STANDARD] = normalizeStyle({ ...S.tbl[STANDARD], ...fromLegacy(legacy) }, STANDARD);
    for (const [n, s] of styles) if (!findName(S.tbl, n)) S.tbl[n] = s;
  };
  put();
  // başka yerde (ör. paftada) kullanılan, geçerli olan ya da arada değiştirilen stil kalır
  return { undo: () => { const S = md._dimStyles; if (S) for (const [n, s] of styles) if (S.tbl[n] === s && S.cur !== n && !usageCount(md, n)) delete S.tbl[n]; }, redo: put };
}

// ---------------------------------------------------------------- çoklu kılavuz stilleri (doc._mlStyles; adlar büyük/küçük harfe duyarlı)
const ML_LEN = ['h', 'asz', 'dogleg', 'gap', 'bs'];
/** Çoklu kılavuzların kullandığı stiller: {ad: stil} (değişmemiş yerleşikler hariç) */
export function mlStylesOf(doc, ents) {
  const tbl = serializeStyles(owner(doc)) || {}, out = {};
  for (const e of ents) if (isMLeader(e)) { const n = mlStyleName(e); if (Object.hasOwn(tbl, n)) out[n] = tbl[n]; }
  return out;
}
/** Stillerin ve kılavuzların adını verdiği yazı stilleri ve çizimdeki bloklar */
export function mlRefs(doc, ents, styles) {
  const text = new Set(), blocks = new Set();
  for (const s of [...Object.values(styles).map((x) => [x.tstyle, x.block, x.arrow]), ...ents.filter(isMLeader).map((e) => [e._mlr?.tstyle, e._mlr?.arrow])]) {
    if (s[0]) text.add(s[0]);
    for (const n of s.slice(1)) if (n && doc.blocks.has(n)) blocks.add(n);
  }
  return { text, blocks };
}
export function cleanMlStyles(o) {
  const out = {};
  for (const [n, s] of Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {}).slice(0, 200)) if (s && typeof s === 'object') { const x = normalizeMl(s, n); if (x.name !== '__proto__') out[x.name] = x; }
  return out;
}
export function missingMlStyles(doc, styles, f = 1) {
  const have = owner(doc)._mlStyles || {}, out = new Map();
  for (const [n, s] of Object.entries(styles || {})) if (!Object.hasOwn(have, n) && !BUILTIN_STYLES[n]) { const x = { ...s }; for (const k of ML_LEN) if (x[k]) x[k] *= f; out.set(n, x); }
  return out;
}
export function installMlStyles(doc, styles) {
  const md = owner(doc), put = () => { const T = mlTable(md); for (const [n, s] of styles) T[n] ??= s; };
  put();
  return { undo: () => {
    const T = md._mlStyles, used = new Set();
    if (!T) return;
    forEachEntity(md, (e) => { if (isMLeader(e)) used.add(mlStyleName(e)); });
    for (const [n, s] of styles) if (T[n] === s && !used.has(n)) delete T[n];
  }, redo: put };
}
