// Ü3.6 — Katman araçları (LAYISO, LAYMRG, LAYDEL …): saf mantık, DOM yok. Ayrıntı: docs/features/katman-araclari.md
//
// Bütün işlemler tek geri alma adımıdır. Katman tablosu ve blok tanımları commit değişikliklerine girmediği için
// commit(label, değişiklikler, {undo, redo}) kancalarıyla geri alınır (layerstates.js commitEdits ile aynı kalıp).
import { t } from './i18n.js';
import { renameVpLayer, vpLayerSnapshot, restoreVpLayers } from './vplayers.js'; // u2-10a
import { ensureUid } from './uid.js';
import { sweepRefs } from './refsweep.js';
import { newItemId } from './itemid.js';
import { loadVpItems } from './layout/vpitems.js';

const FIELDS = ['off', 'frozen', 'locked'];
const pick = (L) => Object.fromEntries(FIELDS.map((k) => [k, !!L[k]]));
const fold = (s) => String(s ?? '').toUpperCase().replace(/İ/g, 'I');

/** Katman durumlarını değiştirir: fn(L) → {off?, frozen?, locked?} | null. Dönüş: [{name, before, after}] (uygulanmaz) */
export function layerEdits(doc, fn) {
  const out = [];
  for (const L of doc.layers.values()) {
    const p = fn(L);
    if (!p) continue;
    const before = pick(L), after = { ...before, ...p };
    if (FIELDS.some((k) => before[k] !== after[k])) out.push({ name: L.name, before, after });
  }
  return out;
}

/** Katman düzenlemelerini (ve geçerli katmanı) tek geri alma adımı olarak uygular. o: {doc, ed, refresh()} → değişiklik oldu mu */
export function commitLayerEdits({ doc, ed, refresh = () => {} }, label, edits, current = ed.currentLayer) {
  const prev = ed.currentLayer;
  if (!edits.length && current === prev) return false;
  const run = (side) => {
    for (const x of edits) { const L = doc.layers.get(x.name); if (L) Object.assign(L, x[side]); }
    ed.currentLayer = side === 'after' ? current : prev;
    refresh();
  };
  run('after');
  doc.commit(label, [], { undo: () => run('before'), redo: () => run('after') });
  return true;
}

// ------------------------------------------------------------------ LAYISO / LAYUNISO
/** Yalıtım: keep dışındaki katmanlar mode 'lock' → kilitlenir, 'off' → kapatılır; yalıtılanlar açık ve çözük olur */
export function isolateEdits(doc, keep, mode = 'lock') {
  return layerEdits(doc, (L) => (keep.has(L.name) ? { off: false, frozen: false } : mode === 'off' ? { off: true } : { locked: true }));
}
/** LAYUNISO: yalnız yalıtımın değiştirdiği ve o zamandan beri elle değiştirilmemiş alanlar eski hâline döner (AutoCAD) */
export function unisolateEdits(doc, saved) {
  const m = new Map((saved?.edits || []).map((e) => [e.name, e]));
  return layerEdits(doc, (L) => {
    const s = m.get(L.name);
    if (!s) return null;
    const out = {};
    for (const k of FIELDS) if (s.before[k] !== s.after[k] && !!L[k] === s.after[k]) out[k] = s.before[k];
    return out;
  });
}

// ------------------------------------------------------------------ nesneleri katman değiştirme
/** Nesnenin (ve özniteliklerinin) katmanını değiştirir; değişmediyse null */
function relayer(e, map) {
  const hit = (n) => map(n ?? '0');
  const at = (e.attribs || []).some((a) => hit(a.layer) != null);
  const to = hit(e.layer);
  if (to == null && !at) return null;
  const a = structuredClone(e);
  if (to != null) a.layer = to;
  for (const x of a.attribs || []) { const n = hit(x.layer); if (n != null) x.layer = n; }
  return a;
}
/** LAYMCH / LAYCUR: seçili nesneler hedef katmana (blok öznitelikleri blokla aynı katmandaysa birlikte) */
export function moveToLayer(doc, ids, layer) {
  const out = [];
  for (const id of ids) {
    const it = doc.items.get(id);
    if (!it || it.e.layer === layer || doc.isLocked(it)) continue;
    const from = it.e.layer;
    const after = relayer(it.e, (n) => (n === from ? layer : null));
    if (after) out.push({ id, before: structuredClone(it.e), after });
  }
  return out;
}

/** Katman silinebilir / birleştirilebilir mi → hata metni | null. AutoCAD: 0, Defpoints, geçerli ve dış referans katmanları olmaz */
export function layerRemovable(doc, name, current) {
  if (!doc.layers.has(name)) return t('"{name}" katmanı bulunamadı.', { name });
  if (name === '0' || fold(name) === 'DEFPOINTS') return t('{name} katmanı silinemez.', { name });
  if (name === current) return t('Geçerli katman silinemez: {name}', { name });
  if (name.includes('|')) return t('Dış referansa bağlı katman silinemez: {name}', { name });
  return null;
}

/** Çizimdeki bütün alanlar: model + paftalar. {doc?} canlı belge, {layout} henüz açılmamış pafta */
function spaces(model) {
  return [{ doc: model }, ...(model.layouts || []).map((l) => (l._doc ? { doc: l._doc, layout: l } : { layout: l }))];
}

/**
 * Katmanları kaldırır: target verilirse nesneler (bloklar, paftalar dahil) hedefe taşınır (LAYMRG), yoksa silinir (LAYDEL).
 * Tek geri alma adımı active belgesine yazılır; öteki alanlar kancalarla değişir. → {n: etkilenen nesne}
 * rename: hedef katmanın yeni kaydı (renameLayer); onSide(ileri mi): ek durum kancası (katman adı izleyenler).
 */
export function removeLayers({ model, active, ed, refresh = () => {}, rename = null, onSide = () => {} }, names, target, label) {
  const set = new Set(names);
  const map = (n) => (set.has(n) ? target : null);
  const changesFor = (d) => {
    const out = [];
    for (const [id, it] of d.items) {
      if (target == null && set.has(it.e.layer)) { out.push({ id, before: structuredClone(it.e), after: null }); continue; }
      const after = target == null ? dropAttribs(it.e, set) : relayer(it.e, map);
      if (after) out.push({ id, before: structuredClone(it.e), after });
    }
    return out;
  };
  const relist = (list) => (list || []).filter((e) => target != null || !set.has(e.layer)).map((e) => (target == null ? dropAttribs(e, set) : relayer(e, map)) || e);
  /** İşlem sırasında açılmamış, sonra açılmış pafta (silme / birleştirme): nesneler kalıcı kimlikle bulunur, sonraki düzenlemeler kalır */
  const lateSheet = (d, list, fwd) => {
    const at = new Map([...d.items].map(([id, it]) => [it.e.uid, id])), ch = [];
    for (const e of list) {
      const id = at.get(e.uid), cur = id != null ? d.items.get(id).e : null;
      if (target == null && set.has(e.layer)) { if (fwd ? cur : !cur) ch.push(fwd ? { id, before: cur, after: null } : { id: newItemId(), before: null, after: structuredClone(e) }); continue; }
      if (!cur || !(target == null ? dropAttribs(e, set) : relayer(e, map))) continue;
      const after = fwd ? (target == null ? dropAttribs(cur, set) : relayer(cur, map)) : { ...structuredClone(cur), layer: e.layer, ...(e.attribs ? { attribs: structuredClone(e.attribs) } : {}) };
      if (after) ch.push({ id, before: cur, after });
    }
    if (ch.length) { d._applyChanges(ch, 'after'); d.dirty = true; d.emit?.('change'); }
  };
  let n = 0, own = [];
  const side = []; // etkin belge dışındaki alanlar: {apply(ileri mi)}
  const swept = rename ? (fwd) => { // yeniden adlandırma: öteki sekmeler (sonradan açılan pafta dahil) ve bütün geri alma adımları (src/refsweep.js)
    const m = (nm) => (fwd ? map(nm) : nm === target ? names[0] : null);
    for (const s of spaces(model)) if (s.doc) sweepRefs(s.doc, (e) => relayer(e, m), s.doc !== active);
  } : null;
  for (const s of spaces(model)) {
    if (s.doc) {
      const ch = changesFor(s.doc);
      n += ch.length;
      if (s.doc === active) own = ch;
      else if (ch.length && !swept) side.push((fwd) => { s.doc._applyChanges(fwd ? ch : [...ch].reverse(), fwd ? 'after' : 'before'); s.doc.emit?.('change'); });
    } else {
      s.layout.entities?.forEach(ensureUid); // sonradan açılan paftada nesne bununla bulunur
      const b = s.layout.entities, a = relist(b);
      const c = a.length !== b.length || a.some((e, i) => e !== b[i]);
      if (c) { n += b.filter((e) => set.has(e.layer)).length; side.push((fwd) => { s.layout.entities = fwd ? a : b; if (!rename && s.layout._doc) lateSheet(s.layout._doc, b, fwd); }); }
    }
    if (!s.doc && s.layout?.viewports?.some((v) => set.has(v.layer))) {
      const L = s.layout, b = [...L.viewports], a = target == null ? b.filter((v) => !set.has(v.layer)) : b;
      // pencere nesneleri başvuruyla tutulur (görünüm düzenleme): yalnız katman alanı değişir
      const was = b.map((v) => v.layer);
      n += b.filter((v) => set.has(v.layer)).length;
      side.push((fwd) => { b.forEach((v, i) => { if (target != null && set.has(was[i])) v.layer = fwd ? target : was[i]; }); L.viewports.splice(0, L.viewports.length, ...(fwd ? a : b)); if (L._doc) loadVpItems(L._doc, L); });
    }
  }
  const blocks = [];
  for (const b of model.blocks.values()) {
    const before = b.entities || [], after = relist(before);
    if (after.length !== before.length || after.some((e, i) => e !== before[i])) blocks.push({ b, before, after });
  }
  // görünürlük durumlu blokta nesne dizinleri (_vis.states[].idx) silmeyle kayar
  for (const x of blocks) if (target == null && x.b._vis?.states) {
    const at = new Map(); let k = 0;
    x.before.forEach((e, i) => { if (!set.has(e.layer)) at.set(i, k++); });
    x.visB = x.b._vis; x.visA = { ...x.b._vis, states: x.b._vis.states.map((s) => ({ ...s, idx: s.idx.filter((i) => at.has(i)).map((i) => at.get(i)) })) };
  }
  const order = [...model.layers.keys()], gone = names.filter((nm) => model.layers.has(nm)).map((nm) => [nm, model.layers.get(nm)]);
  const prevCur = ed.currentLayer, nextCur = set.has(prevCur) ? target ?? '0' : prevCur;
  let vpWas = null; // u2-10a: silinen katmanın pencere ayarları da gider (aynı adla açılan yeni katmana geçmesin)
  const tables = (fwd) => {
    if (fwd) vpWas = vpLayerSnapshot(model);
    if (fwd && rename) {
      const live = new Map(model.layers); // yinelemede tablo yeniden okunur (kayıtlar o arada yenilenmiş olabilir)
      model.layers.clear();
      for (const nm of order) if (nm === names[0]) model.layers.set(target, rename); else if (live.has(nm)) model.layers.set(nm, live.get(nm));
      for (const [nm, L] of live) if (!model.layers.has(nm) && nm !== names[0]) model.layers.set(nm, L);
      renameVpLayer(model, names[0], target); // pencere ayarları yeni adla sürer
    } else if (fwd) for (const [nm] of gone) { model.layers.delete(nm); renameVpLayer(model, nm, null); }
    else {
      if (rename) model.layers.delete(target);
      const all = new Map([...model.layers, ...gone]);
      const list = [...order.filter((nm) => all.has(nm)), ...[...all.keys()].filter((nm) => !order.includes(nm))];
      model.layers.clear();
      for (const nm of list) model.layers.set(nm, all.get(nm));
      if (vpWas) restoreVpLayers(vpWas);
    }
    for (const x of blocks) { x.b.entities = fwd ? x.after : x.before; if (x.visB) x.b._vis = fwd ? x.visA : x.visB; }
    ed.currentLayer = fwd ? nextCur : prevCur;
  };
  const run = (fwd) => {
    if (!fwd) tables(false); // geri alırken katmanlar önce gelir (nesne eklenirken varsayılan katman üretilmesin)
    for (const f of side) f(fwd);
    swept?.(fwd);
    if (fwd) tables(true);
    onSide(fwd);
    if (blocks.length) for (const s of spaces(model)) s.doc?.rebuildAll();
    refresh();
  };
  // önce yan değişiklikler, sonra commit: inceleme modu commit'i engellerse hooks.undo hepsini geri alır (review/mode.js)
  run(true);
  active.commit(label, own, { undo: () => run(false), redo: () => run(true) });
  return { n };
}
/** Katman yeniden adlandırılabilir mi → hata metni | null (AutoCAD: 0, Defpoints ve dış referans katmanları olmaz) */
export function layerRenamable(doc, name, to) {
  if (!doc.layers.has(name)) return t('"{name}" katmanı bulunamadı.', { name });
  if (name === '0' || fold(name) === 'DEFPOINTS' || name.includes('|')) return t('Bu katman yeniden adlandırılamaz: {name}', { name });
  for (const n of doc.layers.keys()) if (n !== name && fold(n) === fold(to)) return t('Bu adda katman var');
  return null;
}
/**
 * Katmanı yeniden adlandırır: model, paftalar (açılmamışlar dahil), bloklar ve öznitelikler birlikte; kilitli katman da olur.
 * Kimlik (uid) ve tablo sırası korunur. Tek geri alma adımı. onSide(ileri mi): ada bağlı ek durumlar (filtre, malzeme…).
 */
export function renameLayer(ctx, name, to, label, onSide = () => {}) {
  const L = ctx.model.layers.get(name);
  ensureUid(L); // yeni kayıt aynı katmandır (OOPS silinen nesneyi yeni ada koyar)
  return removeLayers({ ...ctx, rename: { ...L, name: to }, onSide }, [name], to, label);
}
/** Silinen katmandaki öznitelikler düşer; yoksa null */
function dropAttribs(e, set) {
  if (!(e.attribs || []).some((a) => set.has(a.layer))) return null;
  const c = structuredClone(e);
  c.attribs = c.attribs.filter((a) => !set.has(a.layer));
  return c;
}

/** Katman başına nesne sayısı (model + paftalar; açılmamış paftanın pencereleri dahil) */
export function countByLayer(model) {
  const m = new Map();
  const add = (n) => m.set(n, (m.get(n) || 0) + 1);
  for (const s of spaces(model)) { if (s.doc) for (const it of s.doc.items.values()) add(it.e.layer); else for (const e of [...(s.layout.entities || []), ...(s.layout.viewports || [])]) add(e.layer); }
  return m;
}

// ------------------------------------------------------------------ LAYWALK
/** Görünümü kalıcı yapan düzenlemeler: seçilenler ∪ her zaman gösterilenler açık/çözük, (known içindeki) ötekiler kapalı */
export function walkEdits(doc, shown, always = new Set(), known = null) {
  return layerEdits(doc, (L) => (shown.has(L.name) || always.has(L.name) ? { off: false, frozen: false } : !known || known.has(L.name) ? { off: true } : null));
}
/** Geçici görünüm: known (panel açılırken var olan) katmanlar ad → görünür mü. Sonradan eklenen katman kendi durumunda kalır */
export const walkView = (known, shown, always = new Set()) => new Map([...known].map((n) => [n, shown.has(n) || always.has(n)]));
/** Geçici görünümü uygular (null: kaldırır). Katman tablosu değişmez; paftalar aynı tabloyu paylaştığı için birlikte etkilenir */
export function setWalkView(doc, view) { if (view) doc.layers.walk = view; else delete doc.layers.walk; }

/** Kilitli katman soldurma çarpanı (LAYLOCKFADECTL: 1–90 yüzde; 0 ve eksi değer: kapalı) */
export const lockFade = (v) => (v > 0 ? 1 - Math.min(90, v) / 100 : 1);
