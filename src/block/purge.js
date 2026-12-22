// Ü3.9 PURGE diyaloğu — kullanılmayan tanımların önizlemesi ve seçerek temizlenmesi. Saf mantık, DOM yok.
// Tarama src/hygiene.js purgeScan'dir (erişilebilirlik: model + paftalar + kullanılan blokların içi; iç içe kullanılmayan
// bloklar da bulunur). Bu modül önizleme ağacını, temizlenemeyenlerin nedenini ve seçili öğelerin TEK geri alma
// adımında silinmesini ekler. Sıfır uzunluklu geometri / boş yazı seçeneği hygiene.js (runHygiene + commitHygiene) ile yapılır.
// Arayüz: src/ext/blocks.js · Testler: tests/block-purge.test.js
import { purgeScan, runHygiene, commitHygiene } from '../hygiene.js';
import { getDimStyleTable } from '../standards.js';
import { blockUsage } from './core.js';
import { combineOps, isGroupOpen } from '../undomem.js';
import { t, N_ } from '../i18n.js';

export const PURGE_KINDS = [
  { key: 'blocks', label: N_('Bloklar') },
  { key: 'layers', label: N_('Katmanlar') },
  { key: 'linetypes', label: N_('Çizgi tipleri') },
  { key: 'textStyles', label: N_('Yazı stilleri') },
];
const MAP_OF = { blocks: 'blocks', layers: 'layers', linetypes: 'ltypes', textStyles: 'textStyles' };

function dimStyleNames(doc) {
  const out = [];
  try { for (const r of getDimStyleTable(doc).values()) for (const v of Object.values(r)) if (typeof v === 'string') out.push(v); } catch { /* yok say */ }
  return out;
}

/**
 * Önizleme ağacı.
 * @param {object} doc
 * @param {{currentLayer?: string, geometry?: boolean}} [o]  geometry: sıfır uzunluklu / boş yazı sayısı da hesaplanır
 * @returns {{purgeable:{blocks:string[], layers:string[], linetypes:string[], textStyles:string[]}, inUse:{blocks:{name,count}[], layers:{name,count}[]}, geometry:{zero:number, emptyText:number}|null}}
 */
export function purgePreview(doc, o = {}) {
  const keepLayers = o.currentLayer ? [o.currentLayer] : [];
  const s = purgeScan(doc, { keepLayers, keepStyles: dimStyleNames(doc) });
  const purgeable = { blocks: s.blocks.filter((n) => !/^\*(model|paper)_space/i.test(n)).sort(cmp), layers: s.layers.sort(cmp), linetypes: s.linetypes.sort(cmp), textStyles: s.textStyles.sort(cmp) };
  // temizlenemeyenler ve nedenleri (AutoCAD "temizlenemeyen öğeleri bul")
  const usage = blockUsage(doc);
  const gone = new Set(purgeable.blocks);
  const inUseBlocks = [...doc.blocks.keys()].filter((n) => !gone.has(n) && !/^\*/.test(n)).map((name) => {
    const u = usage.get(name) || { model: 0, layouts: 0, nested: 0 };
    return { name, count: u.model + u.layouts + u.nested, model: u.model, layouts: u.layouts, nested: u.nested };
  }).sort((a, b) => cmp(a.name, b.name));
  const layerCount = new Map();
  for (const it of doc.items.values()) { const L = it.e?.layer || '0'; layerCount.set(L, (layerCount.get(L) || 0) + 1); }
  const goneL = new Set(purgeable.layers);
  const inUseLayers = [...doc.layers.keys()].filter((n) => !goneL.has(n)).map((name) => ({
    name, count: layerCount.get(name) || 0,
    reason: name === '0' ? 'zero' : String(name).toUpperCase() === 'DEFPOINTS' ? 'defpoints' : name === o.currentLayer ? 'current' : String(name).includes('|') ? 'xref' : 'used',
  })).sort((a, b) => cmp(a.name, b.name));
  let geometry = null;
  if (o.geometry) {
    const r = runHygiene(doc, geometryOpts(), {});
    const fx = r.report.steps?.find?.((x) => x.key === 'degenerate')?.fixes || {};
    geometry = { zero: fx.zero || 0, emptyText: fx.emptyText || 0, result: r };
  }
  return { purgeable, inUse: { blocks: inUseBlocks, layers: inUseLayers }, geometry };
}
const cmp = (a, b) => String(a).localeCompare(String(b), 'tr');
export const geometryOpts = () => ({ audit: false, degenerate: true, emptyText: true, emptyBlockRefs: false, overkill: false, gaps: false, joinPlines: false, closePlines: false, purge: false, standards: false });

/** Seçili öğelerin hepsi hâlâ temizlenebilir mi (önizlemeden sonra çizim değişmiş olabilir): geçerli olanları döndürür */
export function validSelection(doc, sel, o = {}) {
  const cur = purgePreview(doc, o).purgeable;
  const out = {};
  for (const { key } of PURGE_KINDS) { const ok = new Set(cur[key]); out[key] = (sel[key] || []).filter((n) => ok.has(n)); }
  return out;
}

/**
 * Seçili tanımları siler: TEK geri alma adımı. "Tümünü temizle" yinelemeli: bir blok silinince içindeki tanımlar
 * kullanılmaz hâle gelebilir (iç içe) — purgeScan erişilebilirlik taradığından ilk taramada zaten bulunurlar.
 * @param {object} doc
 * @param {{blocks?:string[], layers?:string[], linetypes?:string[], textStyles?:string[]}} sel
 * @param {{currentLayer?:string, geometry?:boolean, onRestore?:Function, label?:string}} [o]
 * @returns {{counts:Object<string,number>, geometry:number}|null}
 */
export function purgeApply(doc, sel, o = {}) {
  const v = validSelection(doc, sel, o);
  const counts = Object.fromEntries(PURGE_KINDS.map(({ key }) => [key, v[key].length]));
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  const label = o.label || t('Kullanılmayanları temizle');
  const st = doc.undoStack;
  const ops = [];
  if (total) {
    const before = {}, after = {};
    for (const { key } of PURGE_KINDS) {
      const map = doc[MAP_OF[key]];
      if (!map) continue;
      before[key] = [...map];
      const drop = new Set(v[key]);
      after[key] = [...map].filter(([n]) => !drop.has(n));
    }
    const setSide = (side) => {
      const src = side === 'after' ? after : before;
      for (const k of Object.keys(src)) { const map = doc[MAP_OF[k]]; map.clear(); for (const [n, x] of src[k]) map.set(n, x); }
    };
    setSide('after');
    doc.commit(label, [], { undo: () => { setSide('before'); o.onRestore?.('undo'); }, redo: () => { setSide('after'); o.onRestore?.('redo'); } });
    ops.push(st[st.length - 1]);
  }
  let geometry = 0;
  if (o.geometry) {
    const r = runHygiene(doc, geometryOpts(), {});
    const fx = r.report.steps?.find?.((x) => x.key === 'degenerate')?.fixes || {};
    geometry = (fx.zero || 0) + (fx.emptyText || 0);
    if (geometry) {
      const top = st[st.length - 1];
      if (commitHygiene(doc, r, { label, onRestore: o.onRestore }) && st[st.length - 1] !== top) ops.push(st[st.length - 1]);
    }
  }
  if (!total && !geometry) return null;
  if (ops.length > 1 && !isGroupOpen(doc) && ops.every((op, i) => st[st.length - ops.length + i] === op)) {
    st.splice(st.length - ops.length, ops.length);
    st.push(combineOps(doc, ops, label));
  }
  doc.dirty = true;
  doc.emit?.('change');
  return { counts, geometry };
}
