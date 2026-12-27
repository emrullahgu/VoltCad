// Ü5.3 — Tanım tablolarını (katman, blok, çizgi tipi, yazı/ölçü stili, pafta, katman filtresi) tek geri alma adımıyla değiştirir.
// Tablolar commit değişikliklerine girmediğinden önce/sonra farkı commit kancalarıyla geri yazılır (xref.js xrefTransaction kalıbı).
// Yalnız dokunulan kayıtlar geri yazılır: sonradan kayıtsız değişen başka kayıtlar korunur. DOM yok.
import { dsState } from './dimstyle.js';
import { BUILTIN_STYLES } from './mleader.js';
import { styleTable } from './table/model.js';
import { snapshot, restoreSnapshot, diffSnapshots, applyDiff, rebuildRefs } from './xref.js';

const MAPS = ['ltypes', 'textStyles'];
const copy = (v) => (v == null ? v : structuredClone(v));
function snap(doc) {
  const s = snapshot(doc);
  s.maps = MAPS.map((k) => (doc[k] instanceof Map ? new Map(doc[k]) : null));
  s.lays = [...(doc.layouts || [])];
  s.dim = copy(doc._dimStyles);
  s.filters = copy(doc.layerFilters);
  s.ml = copy(doc._mlStyles); s.tbls = copy(doc.tableStyles?.tbl);
  return s;
}
function restore(doc, s) {
  restoreSnapshot(doc, s);
  MAPS.forEach((k, i) => { if (s.maps[i]) { doc[k].clear(); for (const [a, b] of s.maps[i]) doc[k].set(a, b); } });
  doc.layouts = s.lays;
  if (s.dim === undefined) delete doc._dimStyles; else doc._dimStyles = s.dim;
  if (s.filters === undefined) delete doc.layerFilters; else doc.layerFilters = s.filters;
  if (s.ml === undefined) delete doc._mlStyles; else doc._mlStyles = s.ml;
  if (s.tbls === undefined) delete doc.tableStyles; else doc.tableStyles.tbl = s.tbls;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Anahtarlı iki tablonun farkı: [anahtar, önce, sonra] (yalnız değişenler) */
const rows = (x, y) => [...new Set([...x.keys(), ...y.keys()])].filter((k) => !same(x.get(k), y.get(k))).map((k) => [k, x.get(k), y.get(k)]);
const byName = (l) => new Map((l || []).map((f) => [f.name, f]));
const dimTable = (s) => new Map(Object.entries(s?.tbl || {}));
function diff(a, b) {
  const d = diffSnapshots(a, b);
  d.maps = MAPS.map((_, i) => {
    const x = a.maps[i] || new Map(), y = b.maps[i] || new Map(), out = [];
    for (const k of new Set([...x.keys(), ...y.keys()])) if (x.get(k) !== y.get(k)) out.push([k, x.get(k), y.get(k)]);
    return out;
  });
  d.laysAdded = b.lays.filter((L) => !a.lays.includes(L));
  if (!same(a.dim, b.dim)) d.dim = { rows: rows(dimTable(a.dim), dimTable(b.dim)), fresh: !a.dim };
  if (!same(a.filters, b.filters)) d.filters = rows(byName(a.filters), byName(b.filters));
  // yerleşik stiller ilk okumada kendiliğinden oluşur: değişiklik sayılmaz
  d.ml = rows(dimTable({ tbl: a.ml }), dimTable({ tbl: b.ml })).filter(([k, x]) => x || !BUILTIN_STYLES[k]);
  d.tbls = rows(dimTable({ tbl: a.tbls }), dimTable({ tbl: b.tbls })).filter(([k, x]) => x || k !== 'Standard');
  d.empty = !d.ml.length && !d.tbls.length && !d.blocks.length && !d.layers.length && !d.layouts.length && !d.maps.some((m) => m.length) && !d.laysAdded.length && !d.dim && !d.filters;
  return d;
}
function apply(doc, d, side) {
  applyDiff(doc, d, side);
  const i = side === 'before' ? 1 : 2;
  MAPS.forEach((k, n) => { for (const r of d.maps[n]) { if (r[i] === undefined) doc[k].delete(r[0]); else doc[k].set(r[0], r[i]); } });
  if (d.laysAdded.length) doc.layouts = side === 'before' ? doc.layouts.filter((L) => !d.laysAdded.includes(L)) : [...(doc.layouts || []), ...d.laysAdded];
  if (d.dim) {
    const s = dsState(doc);
    for (const r of d.dim.rows) { if (r[i] === undefined) delete s.tbl[r[0]]; else s.tbl[r[0]] = copy(r[i]); }
    if (side === 'before' && d.dim.fresh && !Object.keys(s.tbl).length) delete doc._dimStyles; else dsState(doc); // geçerli stil silindiyse Standard'a döner
  }
  const put = (tbl, l) => { for (const r of l) { if (r[i] === undefined) delete tbl[r[0]]; else tbl[r[0]] = copy(r[i]); } };
  if (d.ml.length) put(doc._mlStyles ||= {}, d.ml);
  if (d.tbls.length) put(styleTable(doc).tbl, d.tbls);
  if (d.filters) {
    const l = (doc.layerFilters ||= []);
    for (const r of d.filters) { const k = l.findIndex((f) => f.name === r[0]), v = copy(r[i]); if (v === undefined) { if (k >= 0) l.splice(k, 1); } else if (k >= 0) l[k] = v; else l.push(v); }
  }
}

/**
 * mutate() tabloları değiştirir; değişiklik TEK adım olarak kaydedilir.
 * @param {{doc: object, ed?: object, lead?: object, refresh?: Function, hooks?: {undo?: Function, redo?: Function}}} o
 *   doc: model belgesi · lead: adımın yazılacağı (etkin) belge · refresh(side): arayüz yenileme
 * @returns {{changed: boolean, res: any}}
 */
export function tableTx({ doc, ed = null, lead = ed?.doc || doc, refresh = () => {}, hooks = null }, label, mutate) {
  const st = stageTables({ doc, ed, refresh }, mutate);
  if (st.empty) return { changed: false, res: st.res };
  st.commit(lead, label, [], hooks);
  return { changed: true, res: st.res };
}

/**
 * Tanımları kaydetmeden (geçici) uygular: blok yerleştirmede önizleme tanım ister, geri alma adımı ise ilk ekleme ile
 * birlikte yazılır. commit(lead, label, changes) → adım; revert() → vazgeç (tanımlar silinir).
 */
export function stageTables({ doc, ed = null, refresh = () => {} }, mutate) {
  const before = snap(doc), cur0 = ed?.currentLayer, stack = doc.undoStack;
  let res;
  try { res = mutate(); } catch (err) { restore(doc, before); if (ed) ed.currentLayer = cur0; throw err; }
  const d = diff(before, snap(doc)), cur1 = ed?.currentLayer;
  const names = new Set(d.blocks.map(([k]) => k));
  const run = (side) => {
    apply(doc, d, side);
    if (ed && cur0 !== cur1) ed.currentLayer = side === 'after' ? cur1 : cur0;
    if (names.size) rebuildRefs(doc, names);
    refresh(side);
  };
  if (!d.empty) { if (names.size) rebuildRefs(doc, names); refresh('after'); }
  let open = true;
  return {
    res, empty: d.empty && cur0 === cur1, get pending() { return open; },
    commit(lead, label, changes = [], extra = null) {
      open = false;
      lead.commit(label, changes, { undo: () => { run('before'); extra?.undo?.(); }, redo: () => { run('after'); extra?.redo?.(); } });
      if (lead !== doc) doc.dirty = true;
    },
    revert() { if (!open) return; open = false; if (doc.undoStack !== stack) return; /* bu arada başka çizim yüklendi */ if (!d.empty || cur0 !== cur1) run('before'); }, // doc.dirty'ye dokunulmaz: yerleştirme sürerken yapılan başka değişiklik kaydedilmemiştir
  };
}
