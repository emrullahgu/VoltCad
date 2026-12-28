// Ü3.9 PURGE diyaloğu — kullanılmayan tanımların önizlemesi ve seçerek temizlenmesi. Saf mantık, DOM yok.
// Tarama src/hygiene.js purgeScan'dir (erişilebilirlik: model + paftalar + kullanılan blokların içi; iç içe kullanılmayan
// bloklar da bulunur). Bu modül önizleme ağacını, temizlenemeyenlerin nedenini ve seçili öğelerin TEK geri alma
// adımında silinmesini ekler. Sıfır uzunluklu geometri / boş yazı seçeneği hygiene.js runHygiene ile bulunur.
// doc HER ZAMAN model belgesidir: pafta belgesi blok / katman tablolarını modelle paylaşır ama modelin nesnelerini
// içermez; yalnız paftaya bakmak kullanılan tanımları "kullanılmıyor" gösterirdi. Etkin belge (geri alma yığını) opts.lead'dir.
// Arayüz: src/ext/blocks.js · Testler: tests/block-purge.test.js
import { purgeScan, runHygiene } from '../hygiene.js';
import { getDimStyleTable } from '../standards.js';
import { blockUsage } from './core.js';
import { commitAcross } from '../multicommit.js';
import { putTable, putDimState, namesUsed } from '../tablemerge.js';
import { t, N_ } from '../i18n.js';
import { renameVpLayer, vpLayerSnapshot, restoreVpLayers } from '../vplayers.js'; // u2-10a

export const PURGE_KINDS = [
  { key: 'blocks', label: N_('Bloklar') },
  { key: 'layers', label: N_('Katmanlar') },
  { key: 'linetypes', label: N_('Çizgi tipleri') },
  { key: 'textStyles', label: N_('Yazı stilleri') },
  { key: 'dimStyles', label: N_('Ölçü stilleri') },
];
const MAP_OF = { blocks: 'blocks', layers: 'layers', linetypes: 'ltypes', textStyles: 'textStyles' };

export function dimStyleNames(doc) {
  const out = [];
  try { for (const r of getDimStyleTable(doc).values()) for (const v of Object.values(r)) if (typeof v === 'string') out.push(v); } catch { /* yok say */ }
  return out;
}

/** Hiçbir ölçü / kılavuzun kullanmadığı, geçerli ve Standard olmayan ölçü stilleri (model, paftalar, blok tanımlarının içi) */
function unusedDimStyles(doc) {
  const st = doc._dimStyles;
  if (!st?.tbl) return [];
  const used = new Set(['STANDARD', String(st.cur || '').toUpperCase()]);
  const see = (e) => { if (e?.styleName && /DIMENSION|LEADER|TOLERANCE/.test(e.type)) used.add(String(e.styleName).toUpperCase()); };
  for (const it of doc.items.values()) see(it.e);
  for (const L of doc.layouts || []) { if (L._doc) for (const it of L._doc.items.values()) see(it.e); else (L.entities || []).forEach(see); }
  for (const b of doc.blocks.values()) (b?.entities || []).forEach(see);
  return Object.keys(st.tbl).filter((n) => !used.has(n.toUpperCase()) && !n.includes('|'));
}
/** purgeScan + korunacak bloklar (ör. BEDIT'te açık blok): eklemesi varmış gibi, içindekilerle birlikte kullanılmış sayılır */
function scan(doc, o) {
  const keep = (o.keepBlocks || []).filter((n) => doc.blocks.has(n));
  const M = keep.length ? { _x2: doc._x2, items: doc.items, blocks: doc.blocks, layers: doc.layers, ltypes: doc.ltypes, textStyles: doc.textStyles, tableStyles: doc.tableStyles, _dimStyles: doc._dimStyles, _mlStyles: doc._mlStyles,
    layouts: [...(doc.layouts || []), { entities: keep.map((name) => ({ type: 'INSERT', layer: '0', name })) }] } : doc;
  return purgeScan(M, { keepLayers: o.currentLayer ? [o.currentLayer] : [], keepStyles: dimStyleNames(doc) });
}
/** Sıfır uzunluklu geometri / boş yazı: model + paftalar. Map(belge → silme değişiklikleri) ve sayaçlar */
function geometryScan(doc) {
  const per = new Map();
  let zero = 0, emptyText = 0;
  for (const d of [doc, ...(doc.layouts || []).filter((L) => L._doc || L.entities?.length).map((L) => doc.paperDoc(L))]) {
    const r = runHygiene(d, geometryOpts(), {});
    const fx = r.report.steps?.find?.((x) => x.key === 'degenerate')?.fixes || {};
    zero += fx.zero || 0; emptyText += fx.emptyText || 0;
    const ch = [...r.model.touched].filter((id) => d.items.has(id) && !r.model.items.has(id)).map((id) => ({ id, before: structuredClone(d.items.get(id).e), after: null }));
    if (ch.length) per.set(d, ch);
  }
  return { per, zero, emptyText };
}

/**
 * Önizleme ağacı.
 * @param {object} doc  model belgesi
 * @param {{currentLayer?: string, geometry?: boolean, keepBlocks?: string[]}} [o]  keepBlocks: temizlenmeyecek bloklar (açık BEDIT); geometry: sıfır uzunluklu / boş yazı sayısı da hesaplanır
 * @returns {{purgeable:{blocks:string[], layers:string[], linetypes:string[], textStyles:string[]}, inUse:{blocks:{name,count}[], layers:{name,count}[]}, geometry:{zero:number, emptyText:number}|null}}
 */
export function purgePreview(doc, o = {}) {
  const s = scan(doc, o);
  const purgeable = { blocks: s.blocks.filter((n) => !/^\*(model|paper)_space/i.test(n)).sort(cmp), layers: s.layers.sort(cmp), linetypes: s.linetypes.sort(cmp), textStyles: s.textStyles.sort(cmp), dimStyles: unusedDimStyles(doc).sort(cmp) };
  // temizlenemeyenler ve nedenleri (AutoCAD "temizlenemeyen öğeleri bul")
  const usage = blockUsage(doc);
  const gone = new Set(purgeable.blocks);
  const inUseBlocks = [...doc.blocks.keys()].filter((n) => !gone.has(n) && !/^\*/.test(n)).map((name) => {
    const u = usage.get(name) || { model: 0, layouts: 0, nested: 0 };
    return { name, count: u.model + u.layouts + u.nested, model: u.model, layouts: u.layouts, nested: u.nested };
  }).sort((a, b) => cmp(a.name, b.name));
  const layerCount = new Map();
  const count = (e) => { const L = e?.layer || '0'; layerCount.set(L, (layerCount.get(L) || 0) + 1); };
  for (const it of doc.items.values()) count(it.e);
  for (const L of doc.layouts || []) { if (L._doc) for (const it of L._doc.items.values()) count(it.e); else (L.entities || []).forEach(count); }
  const goneL = new Set(purgeable.layers);
  const inUseLayers = [...doc.layers.keys()].filter((n) => !goneL.has(n)).map((name) => ({
    name, count: layerCount.get(name) || 0,
    reason: name === '0' ? 'zero' : String(name).toUpperCase() === 'DEFPOINTS' ? 'defpoints' : name === o.currentLayer ? 'current' : String(name).includes('|') ? 'xref' : 'used',
  })).sort((a, b) => cmp(a.name, b.name));
  let geometry = null;
  if (o.geometry) {
    const { zero, emptyText } = geometryScan(doc);
    geometry = { zero, emptyText };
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
 * @param {object} doc  model belgesi
 * @param {{blocks?:string[], layers?:string[], linetypes?:string[], textStyles?:string[]}} sel
 * @param {{currentLayer?:string, geometry?:boolean, onRestore?:Function, label?:string, keepBlocks?:string[], lead?:object}} [o]
 *   lead: geri alma adımının yazılacağı etkin belge (pafta sekmesinde pafta belgesi); varsayılan doc
 * @returns {{counts:Object<string,number>, geometry:number}|null}
 */
export function purgeApply(doc, sel, o = {}) {
  const v = validSelection(doc, sel, o);
  const counts = Object.fromEntries(PURGE_KINDS.map(({ key }) => [key, v[key].length]));
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  const label = o.label || t('Kullanılmayanları temizle');
  const g = o.geometry ? geometryScan(doc) : { per: new Map(), zero: 0, emptyText: 0 };
  const geometry = g.zero + g.emptyText;
  if (!total && !geometry) return null;
  const before = {}, after = {};
  const dim = v.dimStyles.length ? [structuredClone(doc._dimStyles), { ...structuredClone(doc._dimStyles), tbl: Object.fromEntries(Object.entries(doc._dimStyles.tbl).filter(([n]) => !v.dimStyles.includes(n)).map(([n, s]) => [n, structuredClone(s)])) }] : null;
  if (total) for (const { key } of PURGE_KINDS) {
    const map = doc[MAP_OF[key]];
    if (!map) continue;
    before[key] = [...map];
    const drop = new Set(v[key]);
    after[key] = [...map].filter(([n]) => !drop.has(n));
  }
  // yalnız bu adımın sildikleri gider ya da geri gelir: öteki sekmede sonradan açılan tanım kalır, sonradan kullanılan tanım yinelerken silinmez
  const setSide = (from, to, used = null) => {
    if (dim) putDimState(doc, dim[to === after ? 0 : 1], dim[to === after ? 1 : 0], used?.dimStyles);
    for (const k of Object.keys(to)) putTable(doc[MAP_OF[k]], from[k], to[k], { used: used?.[MAP_OF[k]], auto: k === 'layers' });
  };
  // u2-10a: silinen katmanın pencere ayarları da gider
  const vpWas = v.layers.length ? vpLayerSnapshot(doc) : null, dropVp = () => { for (const n of v.layers) renameVpLayer(doc, n, null); };
  setSide(before, after); dropVp();
  commitAcross(o.lead || doc, g.per, label, { undo: () => { setSide(after, before); if (vpWas) restoreVpLayers(vpWas); o.onRestore?.('undo'); }, redo: () => { setSide(before, after, namesUsed(doc)); dropVp(); o.onRestore?.('redo'); } });
  doc.dirty = true;
  return { counts, geometry };
}
