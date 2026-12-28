// Çizim dokümanı: katmanlar, bloklar, varlıklar, geri al / yinele
import { transformMLine } from './mline.js';
import { readableMirror, reseatText, reseatMText, toggleBackward } from './textmirror.js';
import { ACI, ACI_TWIN, rgbIntToHex } from './colors.js';
import { tess, primsBBox, I, apply, mul, rotate, translate, lwValue, newTessPass, TESS_LIMITS, textWidth, cleanText } from './geometry.js';
import { registry as EXT, notifyCommit } from './ext-api.js';
import { layerPlotProps } from './plot/layerprops.js'; // Ü4.6
import { solve as solveConstraints, remapConstraints } from './constraints.js';
import { serializeGroups, restoreGroups } from './groups.js';
import { parseStyles, ltypeDef } from './textltype.js';
import { fastClone } from './fastclone.js';
import { robustExtents, removeFromOrder, placeInserted } from './perf.js';
import { ensureUid, stampChanges, ensureDocUids } from './uid.js';
import { migrateVcad, VCAD_VERSION } from './vcad-migrate.js';
import { keepReplaced, copyGroups } from './replaced.js';
import { clearErased } from './oops.js';
import { trimUndo } from './undomem.js';
import { freshIdentity, ensureUniqueHandles, normHandle } from './dxfident.js';
import { takePrebuilt, takePrebuiltExtents, releasePrebuilt } from './perfworker.js'; // d2/perfworker
import { nativizeMLeader, transformMLeader } from './mleader.js'; // d3b/annot
import { annoHidden } from './annoscale.js'; // anno/annoscale
import { newItemId } from './itemid.js';
import { normalizeVp, transformVp, linkVps } from './layout/vp.js'; // r6-pafta
import { loadVpItems, syncVpItems, vpPrims } from './layout/vpitems.js';
import { keepEmptyLayout } from './layout/names.js';
import { editingFrozen } from './vplayers.js';
import { t } from './i18n.js';
import { layoutPageUnitMm } from './plot/layoutpage.js';
import { OCS_TYPES, isTilted, normalOf, ocsTransform, turnNormal } from './ocs.js';
import { scaleDv, swapEnds } from './dim/vars.js';

export { newItemId }; // yeni oturum kimliği (öğe id)

// Yaygın çizgi tipleri (dosyada tanım yoksa) — çizim birimi cinsinden
export const DEFAULT_LTYPES = {
  DASHED: [12.7, -6.35], HIDDEN: [6.35, -3.175], CENTER: [31.75, -6.35, 6.35, -6.35], DASHDOT: [12.7, -6.35, 0, -6.35],
  PHANTOM: [31.75, -6.35, 6.35, -6.35, 6.35, -6.35], DOT: [0, -6.35], DIVIDE: [12.7, -6.35, 0, -6.35, 0, -6.35], BORDER: [12.7, -6.35, 12.7, -6.35, 0, -6.35],
};

/**
 * Ü7 fuzz: hücre dizini bu mutlak değeri aşarsa nesne "big" kümesine gider / sorgu tüm nesneleri döndürür. Çok büyük
 * koordinatta (ör. 1e20 / ızgara) i++ sayıyı değiştirmiyordu: sonsuz döngü + bellek taşması (bozuk DWG'yi açınca çökme).
 * Sınır, aritmetiğin gerçekten bozulduğu yerin altındadır: i·1e7 + j anahtarı |i| < ~9e8 iken tam sayıdır. Daha küçük sınır
 * (1e6) koordinatları büyük küçük alanları (UTM / ITRF: 4,5 milyon m kuzey, 300 m saha) dizinsiz bırakıyordu. |j| ≥ 1e7 iken
 * iki hücre aynı anahtarı alabilir; bu yalnız fazladan aday üretir.
 */
const GRID_MAX_INDEX = 5e8;
const gridOut = (i0, j0, i1, j1) => !(Math.abs(i0) <= GRID_MAX_INDEX && Math.abs(j0) <= GRID_MAX_INDEX && Math.abs(i1) <= GRID_MAX_INDEX && Math.abs(j1) <= GRID_MAX_INDEX);

/** Basit uzamsal ızgara: fare altı sorguları (seçim, yakalama) için O(1)'e yakın erişim */
export class SpatialGrid {
  constructor(size) { this.size = size; this.cells = new Map(); this.big = new Set(); this.dirty = 'all'; this.ver = 0; }
  /** Ekran yaması için: son sorudan beri eklenen/silinen kutular ([kutu…] | 'all': çok | null: yok). src/render/surface.js */
  takeDirty() { const d = this.dirty; this.dirty = null; return d; }
  /** İçerik sayacı: kutusu olan her ekleme/silmede artar */
  _mark(b) { this.ver++; const d = this.dirty; if (d === 'all') return; if (!d) this.dirty = [b]; else if (d.length < 64) d.push(b); else this.dirty = 'all'; }
  _markAll() { this.ver++; this.dirty = 'all'; } // sonsuz çizginin kutusu yoktur: bölge yaması yapılamaz
  _range(b) {
    const s = this.size;
    return [Math.floor(b[0] / s), Math.floor(b[1] / s), Math.floor(b[2] / s), Math.floor(b[3] / s)];
  }
  add(it) {
    const b = it.bbox;
    if (it.inf) { this.big.add(it.id); it.cells = 'big'; this._markAll(); return; } // XLINE / RAY (blok içinde de): her sorguda adaydır
    if (!b) return;
    this._mark(b);
    const s = this.size;
    const i0 = Math.floor(b[0] / s), j0 = Math.floor(b[1] / s), i1 = Math.floor(b[2] / s), j1 = Math.floor(b[3] / s);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 256 || !isFinite(i0 + j0 + i1 + j1) || gridOut(i0, j0, i1, j1)) { this.big.add(it.id); it.cells = 'big'; return; }
    const keys = [];
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = i * 1e7 + j;
      let c = this.cells.get(k); if (!c) { c = new Set(); this.cells.set(k, c); }
      c.add(it.id); keys.push(k);
    }
    it.cells = keys;
  }
  remove(it) {
    if (it.cells && it.bbox && !it.inf) this._mark(it.bbox); else if (it.cells) this._markAll();
    if (it.cells === 'big') this.big.delete(it.id);
    else if (it.cells) for (const k of it.cells) this.cells.get(k)?.delete(it.id);
    it.cells = null;
  }
  query(x0, y0, x1, y1, items) {
    const out = new Set(this.big);
    const [i0, j0, i1, j1] = this._range([x0, y0, x1, y1]);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 20000 || gridOut(i0, j0, i1, j1)) return new Set(items.keys());
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const c = this.cells.get(i * 1e7 + j); if (c) for (const id of c) out.add(id); }
    return out;
  }
}
const clone = fastClone; // structuredClone ile aynı sonuç (fastclone.js)

/**
 * Paftanın kâğıt birimi (INSUNITS kodu: 4 mm / 1 inç). İnç paftada içerik sınırları okunur (tüm nesneler); LIST, özellikler ve fare
 * iletisi birimi art arda sorar: aynı eşzamanlı işte, belge değişmedikçe sonuç saklanır.
 */
let unitMemo = null;
function paperUnitOf(doc, L, pd) {
  const key = [pd, doc._pageSetups, doc._pageSetups?.current?.[L.name], L.name, doc.units, L.min?.x, L.min?.y, L.max?.x, L.max?.y, pd.items.size, pd.undoStack.at(-1), pd.redoStack.length];
  if (unitMemo?.key.every((v, i) => v === key[i])) return unitMemo.unit;
  if (!unitMemo) queueMicrotask(() => { unitMemo = null; });
  const unit = layoutPageUnitMm(doc, L.name) === 1 ? 4 : 1;
  unitMemo = { key, unit };
  return unit;
}

let undoing = false; // geri alma sürüyor (undo)
export class CadDocument {
  constructor() {
    this.name = t('Yeni çizim.dxf');
    this.layers = new Map(); // name -> {name,color,off,frozen,locked}
    this.blocks = new Map(); // name -> {name,basePoint,entities}
    this.items = new Map();  // id -> {id,e,prims,bbox}
    this.hatchItems = new Set(); // kurulmuş tarama öğeleri (eskiyenler okunurken ayıklanır): her commit bütün çizimi taramasın (hatchassoc.js)
    this.tessUsed = 0;         // Ü7 O-2: bütün blok başvurularının açılım harcaması (sınır: geometry.js TESS_LIMITS.doc)
    this.truncated = new Set(); // Ü7 O-2: açılımı sınırda kesilen öğeler — ekranda ve çıktıda EKSİK (src/ext/tesslimit.js uyarır)
    this.layouts = [];       // [{name, tab, min, max, entities, viewports}]
    this.constraints = [];   // [{id, type, a:{id,k}, b?:{id,k}, value?}]
    this.groups = new Map(); // adlandırılmış gruplar (groups.js): ANAHTAR → {name, desc, selectable, unnamed, ids}
    this.order = [];
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = false;
    this.units = 4; // mm
    this.ltscale = 1;
    this.ltypes = new Map(); // AD -> {name, pattern:[...], total, elems?}
    this.textStyles = new Map(); // AD -> yazı stili (textltype.js parseStyles)
    this.psltscale = 1;      // PSLTSCALE: 1 = pafta pencerelerinde çizgi tipi kâğıt birimiyle
    this.header = {};
    this.listeners = new Set();
    this.grid = new SpatialGrid(1000);
    this._resetLtypes();
    this.addLayer('0', '#ffffff');
  }

  /** Yalnız yerleşik çizgi tipleri (önceki dosyanınkiler yeni çizime taşınmaz) */
  _resetLtypes() { this.ltypes.clear(); for (const [n, p] of Object.entries(DEFAULT_LTYPES)) this.ltypes.set(n, { name: n, pattern: p, total: p.reduce((s, v) => s + Math.abs(v), 0) }); }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(kind) { for (const f of this.listeners) f(kind); }

  addLayer(name, color = '#ffffff', props = {}) {
    if (!this.layers.has(name)) this.layers.set(name, { name, color, off: false, frozen: false, locked: false, ...props });
    return this.layers.get(name);
  }

  load(db, name) {
    clearErased(this);
    this.name = name;
    this.layers.clear(); this.blocks.clear(); this.items.clear(); this.order = [];
    this.tessUsed = 0; this.truncated.clear();
    this.groups = new Map();
    this.undoStack = []; this.redoStack = []; this.dirty = false;
    this.units = db.header?.INSUNITS ?? 4;
    this.header = db.header || {};
    this.ltscale = db.header?.LTSCALE > 0 ? db.header.LTSCALE : 1;
    this.psltscale = db.header?.PSLTSCALE === 0 ? 0 : 1;
    this.textStyles = parseStyles(db.styles);
    this._resetLtypes();
    for (const lt of db.ltypes || []) {
      const def = ltypeDef(lt);
      if (def) this.ltypes.set(String(lt.name).toUpperCase(), def);
    }
    for (const [k, def] of db.ltypeDefs || []) this.ltypes.set(k, def); // hazır tanımlar (src/viewer/pdfopen.js)
    for (const l of db.layers || []) {
      let color = l.colorIndex >= 1 && l.colorIndex <= 255 ? ACI[l.colorIndex] : '#ffffff';
      if (l.color != null && l.color >= 0 && !(l.colorIndex >= 1 && l.colorIndex <= 255)) color = rgbIntToHex(l.color);
      this.layers.set(l.name, { name: l.name, color, off: !!l.off || l.colorIndex < 0, frozen: !!l.frozen, locked: !!l.locked,
        lt: (l.lineType || '').toUpperCase(), lw: lwValue(l.lineweight), ...layerPlotProps(db.plotFlagsOk ? l : { ...l, plotFlag: 1 }), // libredwg DXF'te 290 yokken de 0 verir
        ...(ACI_TWIN.has(l.colorIndex) ? { aci: l.colorIndex } : {}) }); // Ü4.4: renkten geri bulunamayan indeks (CTB araması)
    }
    this.addLayer('0', '#ffffff');
    for (const b of db.blocks || []) this.blocks.set(b.name, b);
    // Izgara toplu eklemeden sonra tek seferde, çizim sınırlarına göre kurulur (reindex)
    this.grid = null;
    // model / kâğıt alanı ayrımı
    const ms = (db.blocks || []).find((b) => /^\*model_space$/i.test(b.name))?.handle;
    const lays = new Map();
    for (const l of db.layouts || []) if (l.br && l.br !== ms) lays.set(l.br, { name: l.name, tab: l.tab ?? 0, min: l.min, max: l.max, entities: [], viewports: [] });
    this.layouts = [];
    for (const e of db.entities || []) {
      const own = e.ownerBlockRecordSoftId;
      const L = own && lays.get(own);
      if (L || e.isInPaperSpace) {
        const tgt = L || [...lays.values()][0];
        if (!tgt) continue;
        if (e.type === 'VIEWPORT') {
          // kâğıt alanının kendi (genel) penceresi: ID 1 ya da paftanın ilk, durum=1 penceresi (LibreDWG ID'leri yeniden numaralandırır)
          const first = !tgt._vpSeen; tgt._vpSeen = true;
          if (e.viewportId === 1 || (first && (e.status === 1 || e.status === 0))) continue;
          if (e.viewHeight > 0 && e.height > 0) tgt.viewports.push(normalizeVp(e)); // r6-pafta: kapalı (68 = 0) pencere de saklanır
        }
        else tgt.entities.push(e);
        continue;
      }
      if (e.type === 'VIEWPORT') continue;
      this._insert(e);
    }
    for (const l of lays.values()) delete l._vpSeen;
    this.layouts = [...lays.values()].filter((l) => l.entities.length || l.viewports.length || keepEmptyLayout(l.name)).sort((a, b) => a.tab - b.tab);
    for (const fn of EXT.loadHooks) { try { fn(db, this); } catch (err) { console.warn('Eklenti yükleme kancası hatası', err); } }
    linkVps(this.layouts, db.x2?.vps, normHandle, ensureUid); // r6-pafta
    this.reindex();
    releasePrebuilt(); // d2/perfworker: işçi geometrisi tek kullanımlık
    this.emit('load');
  }

  /** Kısıtlamaları çöz: değişen nesneler için {id, before, after} listesi döner (uygulamaz) */
  solveConstraints(locked = new Set()) {
    const ids = new Set();
    for (const c of this.constraints) { ids.add(c.a.id); if (c.b) ids.add(c.b.id); if (c.m) ids.add(c.m.id); }
    const work = new Map();
    for (const id of ids) { const it = this.items.get(id); if (it) work.set(id, structuredClone(it.e)); }
    this.lastSolveError = solveConstraints(work, this.constraints, locked);
    const out = [];
    for (const [id, e] of work) {
      const before = this.items.get(id).e;
      if (JSON.stringify(before) !== JSON.stringify(e)) out.push({ id, before: structuredClone(before), after: e });
    }
    return out;
  }

  addConstraint(c) {
    c.id = (this._cid = (this._cid || 0) + 1);
    this.constraints.push(c);
    const extra = this.solveConstraints(new Set([c.a.id]));
    this.commit(t('Kısıtlama: {type}', { type: c.type }), extra, { undo: () => { this.constraints = this.constraints.filter((x) => x !== c); }, redo: () => { this.constraints.push(c); } });
    return c;
  }

  /** Pafta (layout) için kâğıt alanı dokümanı (katman/blok/çizgi tipi paylaşılır) */
  paperDoc(layout) {
    if (layout._doc) return layout._doc;
    const pd = new CadDocument();
    pd.layers = this.layers; pd.blocks = this.blocks; pd.ltypes = this.ltypes; pd.ltscale = this.ltscale; pd.units = this.units;
    pd.textStyles = this.textStyles; pd.psltscale = this.psltscale;
    pd.header = this.header; // çizim değişkenleri (FILLETRAD, PDMODE…) model ve paftalarda ortaktır
    Object.defineProperty(pd, '_model', { value: this }); // Ü2.10a: dinamik blok adı (src/dxf/effname.js); döngü kopya/JSON'a girmez
    pd.isPaper = true; // anno/annoscale: kâğıt alanında ek açıklama ölçeği uygulanmaz
    Object.defineProperty(pd, 'paperUnits', { get: () => paperUnitOf(this, layout, pd) }); // kâğıt birimi (INSUNITS kodu: mm / inç) PLOT ile aynı; pd.units modelin birimidir (src/units.js spaceUnits)
    for (const e of layout.entities) pd._insert(e);
    loadVpItems(pd, layout); // r6-pafta: pencereler seçilebilir öğedir (src/layout/vpitems.js)
    pd.reindex();
    layout._doc = pd;
    return pd;
  }

  /** VoltCAD yerel proje biçiminden yükle (.vcad) */
  loadNative(o, name, { migrated = false } = {}) {
    clearErased(this);
    if (!migrated) o = migrateVcad(o); // v1 → v2 …: kalıcı UID'ler (vcad-migrate.js)
    this.uid = o.uid;
    this.name = name;
    this.layers.clear(); this.blocks.clear(); this.items.clear(); this.order = [];
    this.tessUsed = 0; this.truncated.clear();
    this.undoStack = []; this.redoStack = []; this.dirty = false;
    this.units = o.units ?? 4; this.ltscale = o.ltscale || 1; this.header = o.header || {};
    for (const L of o.layers || []) this.layers.set(L.name, { off: false, frozen: false, locked: false, ...L });
    this.addLayer('0', '#ffffff');
    this._resetLtypes();
    for (const lt of o.ltypes || []) this.ltypes.set(lt.key, lt.def);
    this.textStyles = new Map((o.textStyles || []).filter((s) => s?.name).map((s) => [String(s.name).toUpperCase(), s])); this.psltscale = o.psltscale === 0 ? 0 : 1;
    for (const b of o.blocks || []) this.blocks.set(b.name, b);
    const newIds = (o.entities || []).map((e) => this._insert(e).id);
    // kısıtlamaların kimliklerini yeni kimliklere eşle
    const map = new Map((o.idMap || []).map((old, i) => [old, newIds[i]]));
    this.constraints = (o.constraints || []).map((c) => ({ ...c, a: { ...c.a, id: map.get(c.a.id) }, b: c.b ? { ...c.b, id: map.get(c.b.id) } : undefined })).filter((c) => c.a.id != null && (!c.b || c.b.id != null));
    restoreGroups(this, o.groups, map);
    this.layouts = (o.layouts || []).map((l) => ({ ...l }));
    for (const k of EXT.nativeHooks || []) { try { k.load(this, o.docExt?.[k.key]); } catch (err) { console.warn('Eklenti proje kancası hatası', err); } }
    linkVps(this.layouts, this._x2?.vps || o.docExt?.x2?.vps, normHandle, ensureUid, true); // r6-pafta: önceki sürümün pencere alanları
    this.reindex();
    this.dirty = false; // kancaların geri yüklediği değişkenler (CTABLESTYLE, ANNOAUTOSCALE…) yeni açılan çizimi kirletmez
    this.emit('load');
  }

  toNative(extra = {}) {
    ensureDocUids(this);
    return {
      format: 'voltcad', version: VCAD_VERSION, uid: this.uid, units: this.units, ltscale: this.ltscale, header: { INSUNITS: this.units },
      layers: [...this.layers.values()], ltypes: [...this.ltypes.entries()].map(([key, def]) => ({ key, def })), textStyles: [...this.textStyles.values()], psltscale: this.psltscale,
      blocks: [...this.blocks.values()], entities: this.order.map((id) => this.items.get(id)?.e).filter(Boolean),
      constraints: this.constraints, idMap: this.order,
      groups: serializeGroups(this),
      layouts: (this.layouts || []).map(({ _doc, ...l }) => ({ ...l, entities: _doc ? _doc.order.map((id) => _doc.items.get(id).e) : l.entities })),
      docExt: Object.fromEntries((EXT.nativeHooks || []).map((k) => [k.key, k.save(this)]).filter(([, v]) => v !== undefined)), ...extra,
    };
  }

  /** Çizim sırası: seçili nesneleri en alta / en üste al */
  reorder(ids, where) {
    const set = new Set(ids);
    const rest = this.order.filter((id) => !set.has(id)), sel = this.order.filter((id) => set.has(id));
    this.order = where === 'back' ? [...sel, ...rest] : [...rest, ...sel];
    this.dirty = true;
    this.emit('change');
  }

  _ensureLayer(name) { if (name && !this.layers.has(name)) this.addLayer(name, '#ffffff'); }

  _insert(e, id = newItemId(), index = -1) {
    ensureUid(e); // kalıcı kimlik (uid.js)
    this._ensureLayer(e.layer);
    const it = { id, e };
    this._build(it);
    this.items.set(id, it);
    if (this.grid) this.grid.add(it);
    if (this._vps && e.type === 'VIEWPORT') return it; // r6-pafta: pencere çizim sırasında yer almaz
    if (index < 0 || index > this.order.length) this.order.push(id); else this.order.splice(index, 0, id);
    return it;
  }

  reindex() {
    const ext = takePrebuiltExtents(this) ?? this.extents(false); // d2/perfworker: işçide hesaplanmış (doğrulanmış) sınırlar
    const size = ext ? Math.max(ext[2] - ext[0], ext[3] - ext[1]) / 128 : 1000;
    this.grid = new SpatialGrid(size > 0 && isFinite(size) ? size : 1000);
    for (const it of this.items.values()) this.grid.add(it);
  }

  /** Dikdörtgenle kesişen varlıklar (uzamsal ızgara üzerinden) */
  query(x0, y0, x1, y1) { if (!this.grid) this.reindex(); return this.grid.query(x0, y0, x1, y1, this.items); }

  _build(it) {
    if (it.e?.type === 'HATCH') this.hatchItems.add(it);
    if (it.e?._hsrc) (this.srcHatches ||= new Set()).add(it.id); // AutoCAD ilişkili taramalar: commit başına tüm çizim taranmaz (hatchsource.js)
    if (this.grid && it.cells) this.grid.remove(it);
    const pre = takePrebuilt(it.e); // d2/perfworker: doc.load sırasında işçide hazırlanmış ilkeller (yoksa null)
    if (it.cost) this._uncost(it);
    if (pre) { this._cost(it, pre.cost, pre.trunc); it.prims = pre.prims; it.snaps = null; it.bbox = pre.bbox; it.inf = pre.prims.some((p) => p.infinite); if (this.grid && this.items.has(it.id)) this.grid.add(it); return; }
    if (this._vps && it.e.type === 'VIEWPORT') { it.prims = vpPrims(it.e, this); it.snaps = null; it.bbox = primsBBox(it.prims); if (this.grid && this.items.has(it.id)) this.grid.add(it); return; } // r6-pafta
    const prims = [];
    const pass = newTessPass(TESS_LIMITS.doc - this.tessUsed);
    try { tess(it.e, { m: I, layer: null, color: null, blocks: this.blocks, depth: 0, styles: this.textStyles, pass, attmode: this.header?.ATTMODE }, prims); } catch (err) { console.warn('Çizilemeyen varlık', it.e?.type, err); }
    this._cost(it, pass.used, pass.truncated);
    for (const fn of EXT.primFilters || []) { try { const r = fn(it.e, prims, this); if (r && r !== prims) { prims.length = 0; for (const p of r) prims.push(p); } } catch (err) { console.warn('İlkel süzgeci', err); } } // ör. XCLIP (src/xclip.js)
    it.prims = prims;
    it.snaps = null;
    it.bbox = primsBBox(prims);
    it.inf = prims.some((p) => p.infinite); // sonsuz doğru: kutuya girmez (src/infline.js)
    if (this.grid && this.items.has(it.id)) this.grid.add(it);
  }

  /** Ü7 O-2: öğenin açılım harcaması belge toplamına yazılır; kesilen öğe truncated kümesine girer */
  _cost(it, used, trunc) {
    if (used) { it.cost = used; this.tessUsed += used; }
    if (trunc) this.truncated.add(it); else if (this.truncated.size) this.truncated.delete(it);
  }
  /** Öğe silindi / yeniden kurulacak: harcaması geri verilir */
  _uncost(it) { if (it.cost) { this.tessUsed -= it.cost; delete it.cost; } if (this.truncated.size) this.truncated.delete(it); }

  rebuildAll() { for (const it of this.items.values()) this._uncost(it); for (const it of this.items.values()) this._build(it); this.emit('change'); }

  extents(onlyVisible = true) {
    const boxes = [];
    for (const it of this.items.values()) {
      if (!it.bbox) continue;
      if (onlyVisible && !this.isVisible(it)) continue;
      boxes.push(it.bbox);
    }
    // Aykırı (aşırı büyük veya çok uzaktaki) nesneler "tümünü göster"den hariç tutulur (perf.js)
    return robustExtents(boxes);
  }

  isVisible(it) {
    if (!layerShown(this.layers, it.e.layer) || editingFrozen(this, it.e.layer) || this._isoHidden?.has(it.id)) return false; // _isoHidden: ISOLATEOBJECTS / HIDEOBJECTS
    return !(it.e?._anno && annoHidden(this, it.e)); // anno/annoscale: ANNOALLVISIBLE = 0 iken geçerli ölçeği desteklemeyen
  }

  primVisible(p, editing = false) {
    return layerShown(this.layers, p.layer) && !(editing && editingFrozen(this, p.layer));
  }

  isLocked(it) { return !!this.layers.get(it.e.layer)?.locked; }

  // ---------- Komut tabanlı düzenleme (geri alınabilir) ----------
  /** changes: [{id, before, after}] ; before/after null => ekleme/silme */
  /** hooks: {undo(), redo(), before?('undo' | 'redo')} — nesne dışı durum değişiklikleri (kısıtlama, görünüm penceresi…) için */
  /**
   * opts.remote (ortak çalışma, src/collab/binding.js): değişiklik başka bir eşten geldi. Değişiklikler olduğu gibi
   * uygulanır — UID damgası, tutamaç düzeltmesi, kısıt çözümü ve eklenti işlem kancaları ÇALIŞMAZ (yazan eş bunları
   * zaten yaptı, sonucu değişikliklerin içinde; burada yeniden çalışmaları eşleri ayrıştırırdı). Geri al / yinele
   * yığınları değişmez ("yalnız kendi adımlarım", plan §6 K-C5). Kancalara kind 'remote' bildirilir (işlem günlüğü
   * kind:'remote' yazar; bağlama kendi yansımasını bu türle ayırır). opts.peer: kaynak eş etiketi (günlük için).
   */
  commit(label, changes, hooks = null, opts = null) {
    if (opts?.remote) return this._commitRemote(label, changes, hooks, opts);
    if (!changes.length && !hooks) return;
    // before → 'veto': işlem hiç yapılmamış sayılır; çağıranın commit öncesi uyguladığı nesne dışı durum da (katman, blok …) geri çevrilir
    for (const h of EXT.txHooks || []) { try { if (h.before?.(this, changes) === 'veto') { hooks?.undo?.(); return; } } catch (err) { console.warn('Eklenti işlem kancası', err); } } // ör. kopyalanan ilişkili tarama (ext-api d2/hatch2)
    if (!changes.length && !hooks) return; // Ü2.7: kanca bütün değişiklikleri reddetti (proxy izin bayrakları): boş geri alma adımı olmaz
    stampChanges(this, changes); // UID: yeni nesneye yeni, değişene aynı (uid.js)
    hooks = copyGroups(this, changes, keepReplaced(this, changes, hooks)); // kırpılan nesne: tutamaç, çizim sırası, grup (replaced.js)
    ensureUniqueHandles(this, changes); // tutamaç (handle): eklenen nesne canlı nesneyle çakışmaz (dxfident.js)
    this._applyChanges(changes, 'after');
    // silinen nesnelerin kısıtlamaları kaldırılır; kalanlar çözülür ve düzeltmeler aynı geri al adımına eklenir
    if (this.constraints.length) {
      const removed = new Set(changes.filter((c) => c.after == null).map((c) => c.id));
      if (removed.size) {
        const gone = this.constraints.filter((c) => removed.has(c.a.id) || removed.has(c.b?.id) || removed.has(c.m?.id));
        if (gone.length) {
          const original = this.constraints;
          const deleted = new Set(gone);
          this.constraints = original.filter((c) => !deleted.has(c));
          const prev = hooks; // ...prev: journal / bytes gibi üst veriler sarmalayıcıda korunur (İşlem günlüğü)
          hooks = { ...prev, undo: () => { this.constraints = original.slice(); prev?.undo?.(); }, redo: () => { this.constraints = this.constraints.filter((c) => !deleted.has(c)); prev?.redo?.(); } };
        }
      }
      const mv = remapConstraints(this.constraints, changes, { get: (id) => this.items.get(id)?.e }); // köşe sırası değişen polyline, uçları yer değiştiren çizgi / yay
      if (mv) {
        const from = this.constraints, prev = hooks;
        this.constraints = mv.list;
        hooks = { ...prev, undo: () => { this.constraints = from.slice(); prev?.undo?.(); }, redo: () => { prev?.redo?.(); this.constraints = mv.list.slice(); } };
        if (mv.dropped) EXT.constraintsDropped?.(this, mv.dropped);
      }
      const extra = this.solveConstraints(new Set(changes.filter((c) => c.after != null).map((c) => c.id)));
      if (extra.length) { this._applyChanges(extra, 'after'); changes = [...changes, ...extra]; }
    }
    for (const h of EXT.txHooks || []) { // ör. ilişkili taramanın yeniden kurulması — aynı geri alma adımına eklenir
      try { const extra = h.after?.(this, changes); if (extra?.length) { this._applyChanges(extra, 'after'); changes = [...changes, ...extra]; } } catch (err) { console.warn('Eklenti işlem kancası', err); }
    }
    for (const c of changes) { // kopya kaynağı (dxfident freshIdentity → _srcUid) yalnız bu commit içindir
      if (c?.after && '_srcUid' in c.after) { delete c.after._srcUid; const it = this.items.get(c.id); if (it?.e) delete it.e._srcUid; }
    }
    const op = { label, changes, hooks };
    this.undoStack.push(op);
    trimUndo(this); // adım sınırı yok: bellek bütçesi (UNDOMEM) aşılınca en eski adımlar atılır (undomem.js)
    this.redoStack = [];
    this.dirty = true;
    if (EXT.commitHooks?.length) notifyCommit(this, 'commit', op); // işlem günlüğü / API onChange (ext-api.js)
    this.emit('change');
    return op;
  }

  /** Uzak (başka eşten gelen) değişiklik: yalnız uygula, bildir, çiz (bkz. commit opts.remote) */
  _commitRemote(label, changes, hooks, opts) {
    if (!changes?.length && !hooks) return;
    if (changes?.length) this._applyChanges(changes, 'after');
    EXT.sideState?.accept(this);
    const op = { label, changes: changes || [], hooks, remote: true, ...(opts.peer != null ? { peer: opts.peer } : {}) };
    this.dirty = true;
    if (EXT.commitHooks?.length) notifyCommit(this, 'remote', op);
    this.emit('change');
  }

  _applyChanges(changes, side) {
    this._applyChanges0(changes, side);
    if (this._vps) syncVpItems(this, changes); // r6-pafta
  }
  /** r6-pafta: öğeyi değişiklik kaydı olmadan bırakır (pencere listesi dışarıdan değişti) */
  _dropItem(id) { const it = this.items.get(id); if (!it) return; this.grid?.remove(it); this._uncost(it); this.items.delete(id); const i = this.order.indexOf(id); if (i >= 0) this.order.splice(i, 1); }
  _applyChanges0(changes, side) {
    let plain = 0, plainIns = 0; // bu konumlara kadarki silmeler / eklemeler tek tek yapılır
    for (let k = 0; k < changes.length; k++) {
      const c = changes[k];
      const data = c[side];
      if (data == null) {
        if (k >= plain) {
          // ardışık çok sayıda silme (SİL, geri al): order tek geçişte güncellenir, sonuç aynı (perf.js)
          let r = k + 1; while (r < changes.length && changes[r][side] == null) r++;
          if (r - k >= 64 && this._removeRun(changes.slice(k, r))) { k = r - 1; continue; }
          plain = r;
        }
        // silinen öğenin sıradaki konumu her iki yönde kaydedilir: geri alınan SİL nesneleri
        // çizim sırasındaki eski yerlerine döner (önceden sona ekleniyor, üstteki nesneleri örtüyordu)
        const idx = this.order.indexOf(c.id);
        c.index = idx;
        const old = this.items.get(c.id);
        if (old) { this.grid?.remove(old); this._uncost(old); }
        this.items.delete(c.id);
        if (idx >= 0) this.order.splice(idx, 1);
      } else if (this.items.has(c.id)) {
        const it = this.items.get(c.id);
        it.e = clone(data);
        this._ensureLayer(it.e.layer);
        this._build(it);
      } else {
        if (k >= plainIns) {
          // ardışık çok sayıda ekleme (geri alınan SİL): kayıtlı konumlara tek geçişte (perf.js placeInserted)
          let r = k; const seen = new Set();
          while (r < changes.length) { const x = changes[r]; if (x[side] == null || this.items.has(x.id) || seen.has(x.id)) break; seen.add(x.id); r++; }
          if (r - k >= 64 && !(this._vps && changes.slice(k, r).some((x) => x[side].type === 'VIEWPORT'))) { this._insertRun(changes, k, r, side); k = r - 1; continue; }
          plainIns = r;
        }
        this._insert(clone(data), c.id, c.index ?? -1);
      }
    }
  }

  _removeRun(run) {
    const idx = removeFromOrder(this.order, run.map((c) => c.id));
    if (!idx) return false;
    for (let i = 0; i < run.length; i++) {
      const c = run[i];
      c.index = idx[i];
      const old = this.items.get(c.id);
      if (old) { this.grid?.remove(old); this._uncost(old); }
      this.items.delete(c.id);
    }
    return true;
  }

  /** changes[k..r) yeni öğeler: önce sona eklenir, sonra tek tek splice ile aynı konumlara taşınır */
  _insertRun(changes, k, r, side) {
    const base = this.order.length, idxs = new Array(r - k);
    for (let i = k; i < r; i++) { const c = changes[i]; idxs[i - k] = c.index ?? -1; this._insert(clone(c[side]), c.id, -1); }
    placeInserted(this.order, base, idxs);
  }

  undo() {
    // bağlı adım (src/multicommit.js) dıştaki geri almanın içinden geri alınır: yan durumu yalnız dıştaki bağlar. İç çağrı yarıda kalan durumu yeni değişiklik sanıp adım açardı
    if (undoing) return this._undo(null);
    undoing = true; this.stepNote = null; // adım tam işlenemediyse kanca nedenini yazar (src/refsweep.js)
    try { return this._undo(EXT.sideState); } finally { undoing = false; }
  }
  _undo(sideState) {
    // hooks.veto(): adım şimdi geri alınamaz (ör. içinde çizim yapılmış paftanın oluşturulması) → neden undoBlocked'dadır
    // Hemen ardından gelen ikinci GERİ AL o adımı atlar: yalnız reddedilen işten oluşan adım yığından düşer, birleşik adımın
    // öteki parçaları geri alınır (kanca reddettiği parçaya dokunmaz). Yoksa altındaki adımlara bir daha ulaşılamazdı.
    const side = sideState?.inCommand(this) ? null : sideState; // süren komutun kendi Geri al'ı: komutun açtığı katman kalır, komut bitince adımına bağlanır
    side?.settle(this); // henüz adımı olmayan katman / değişken / ayar değişikliği önce geri alınır (src/sidestate.js)
    for (let o; side && this.undoStack.length > 1 && (o = this.undoStack.at(-1)).hooks?.idle?.();) { this.undoStack.pop(); o.hooks.undo(); this.redoStack.push(o); } // hesabın kendiliğinden yazdığı ayar: altındaki iş de geri alınır
    const vetoOf = (o) => o?.hooks?.veto?.() || null, only = (o) => (o.ops ? o.ops.every(only) : !o.changes?.length && !!vetoOf(o));
    let top = this.undoStack.at(-1);
    this.undoBlocked = vetoOf(top);
    if (this.undoBlocked && this._undoSkip === top) {
      this.undoBlocked = null;
      const drop = (o) => { o.ops?.forEach(drop); o.hooks?.skip?.(); };
      if (only(top)) { drop(top); this.undoStack.pop(); top = this.undoStack.at(-1); this.undoBlocked = vetoOf(top); }
    }
    this._undoSkip = this.undoBlocked ? top : null;
    if (this.undoBlocked) return null;
    const op = this.undoStack.pop();
    if (!op) return null;
    op.hooks?.before?.('undo');
    this._applyChanges([...op.changes].reverse(), 'before');
    op.hooks?.undo?.();
    this.redoStack.push(op);
    side?.accept(this);
    if (!op.hooks?.quiet) this.dirty = true; // quiet: dosyada değişen yoksa kaydetmek sorulmaz (src/sidestate.js)
    if (EXT.commitHooks?.length) notifyCommit(this, 'undo', op);
    this.emit('change');
    return op.label;
  }

  redo() {
    const op = this.redoStack.pop();
    this.stepNote = null;
    if (!op) return null;
    op.hooks?.before?.('redo');
    this._applyChanges(op.changes, 'after');
    op.hooks?.redo?.();
    this.undoStack.push(op);
    EXT.sideState?.accept(this);
    if (!op.hooks?.quiet) this.dirty = true;
    if (EXT.commitHooks?.length) notifyCommit(this, 'redo', op);
    this.emit('change');
    return op.label;
  }

  /** pre: aynı geri alma adımında önce uygulanacak değişiklikler (ör. eski sonucun silinmesi) */
  addEntities(label, ents, pre = []) {
    const ids = [];
    const changes = ents.map((e) => { const id = newItemId(); ids.push(id); return { id, before: null, after: clone(e) }; });
    this.commit(label, [...pre, ...changes]);
    return ids;
  }

  deleteIds(label, ids) {
    return this.commit(label, ids.filter((id) => this.items.has(id)).map((id) => ({ id, before: clone(this.items.get(id).e), after: null })));
  }

  /** Nesneyi yerinde dönüştürür (bu modülü içe aktaramayan çekirdek modüller için: src/symbols.js) */
  moveEntity(e, m) { return transformEntity(e, m); }
  modifyIds(label, ids, fn) {
    const changes = [];
    for (const id of ids) {
      const it = this.items.get(id);
      if (!it) continue;
      const before = clone(it.e), after = clone(it.e);
      fn(after, id);
      changes.push({ id, before, after });
    }
    this.commit(label, changes);
  }

  transformIds(label, ids, m, copy = false) {
    const o = +this.header?.MIRRTEXT === 1 ? { mirrText: true } : undefined; // yalnız aynalamada etkili
    if (copy) {
      // kopyalar zaten taze nesneler: addEntities'teki ikinci kopyalama atlanır (aynı sonuç)
      const out = [];
      const changes = ids.map((id) => this.items.get(id)).filter(Boolean).map((it) => { const e = clone(it.e); transformEntity(e, m, o); freshIdentity(this, e); const nid = newItemId(); out.push(nid); return { id: nid, before: null, after: e }; });
      this.commit(label, changes);
      return out;
    }
    this.modifyIds(label, ids, (e) => transformEntity(e, m, o));
    return ids;
  }
}

// ---------- Varlık dönüşümü (taşı / döndür / ölçekle / aynala) ----------
const POINT_KEYS = ['startPoint', 'endPoint', 'center', 'insertionPoint', 'position', 'corner1', 'corner2', 'corner3', 'corner4',
  'definitionPoint', 'textPoint', 'subDefinitionPoint1', 'subDefinitionPoint2', 'centerPoint', 'arcPoint', 'leaderEndPoint',
  'firstPoint', 'basePoint', 'location', 'alignmentPoint', 'textLocation', '_txtPt', '_ovr', '_jogPt']; // _txtPt / _ovr / _jogPt: ölçü yazısı, sahte merkez, kırık yeri
const VEC_KEYS = ['majorAxisEndPoint', 'direction', 'unitDirection', 'uPixel', 'vPixel', 'horizontalDirection'];

function tp(p, m) { if (p && typeof p.x === 'number') { const [x, y] = apply(m, p.x, p.y); p.x = x; p.y = y; } }
function tv(v, m) { if (v && typeof v.x === 'number') { const x = m[0] * v.x + m[2] * v.y, y = m[1] * v.x + m[3] * v.y; v.x = x; v.y = y; } }

/**
 * OCS z=-1 (aynalı) 2B varlıkları WCS (z=+1) karşılığına çevirir. Keyfi eksen algoritmasında N = (0,0,−1) için
 * WCS (x, y, z) = (−x, y, −z): x ve yükseklik (OCS z) işaret değiştirir; kalınlık (DXF 39) normal yönünde ölçüldüğünden
 * normal +Z olunca o da işaret değiştirir (3B konum ve yükseltme yönü korunur).
 */
export function normalizeOcs(e) {
  const z = e.extrusionDirection;
  if (!z || !(z.z < -0.5) || isTilted(z)) return;
  if (e.type === 'CIRCLE') { e.center.x = -e.center.x; if (e.center.z) e.center.z = -e.center.z; }
  else if (e.type === 'ARC') { e.center.x = -e.center.x; if (e.center.z) e.center.z = -e.center.z; const s = e.startAngle; e.startAngle = Math.PI - e.endAngle; e.endAngle = Math.PI - s; }
  else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') { for (const v of e.vertices || []) { v.x = -v.x; v.bulge = -(v.bulge || 0); if (v._tan != null) v._tan = Math.PI - v._tan; if (v.flag & 2 && v.tangentDirection != null) v.tangentDirection = Math.PI - v.tangentDirection; } if (e.elevation) e.elevation = -e.elevation; }
  else return;
  if (e.thickness) e.thickness = -e.thickness;
  e.extrusionDirection = { x: 0, y: 0, z: 1 };
}

/**
 * Katman ekranda görünür mü. layers.walk (Map ad → görünür mü; src/laytools.js walkView): LAYWALK'ın geçici görünümü.
 * Katman kayıtlarını değiştirmez (kayıt, geri alma, katman paneli etkilenmez); içinde olmayan katman kendi durumunu kullanır.
 */
export function layerShown(layers, name) {
  const w = layers.walk?.get(name);
  if (w !== undefined) return w;
  const L = layers.get(name);
  return !L || (!L.off && !L.frozen);
}

/** Eğik düzlemdeki (OCS) varlık: kendi düzleminde dönüşür, normali ve yüksekliği güncellenir. Öznitelikler kendi normalleriyle. */
function transformOcs(e, m, n0, opts) {
  const T = ocsTransform(n0, m), o = e.text && typeof e.text === 'object' ? e.text : e, atts = e.type === 'INSERT' ? e.attribs : null;
  o.extrusionDirection = { x: 0, y: 0, z: 1 };
  if (atts) e.attribs = [];
  transformEntity(e, T.mm, opts);
  o.extrusionDirection = T.n;
  if (atts) { e.attribs = atts; for (const a of atts) transformEntity(a, m, opts); }
  const zp = (p) => { if (p && typeof p.x === 'number') p.z = T.z(p.z || 0); };
  if (e.type === 'CIRCLE' || e.type === 'ARC') zp(e.center);
  else if (e.type === 'INSERT') zp(e.insertionPoint);
  else if (e.type === 'SOLID' || e.type === 'TRACE') for (const k of ['corner1', 'corner2', 'corner3', 'corner4']) zp(e[k]);
  else if (o.startPoint) { const h = T.z(o.startPoint.z ?? o.elevation ?? 0); o.startPoint.z = h; if (o.endPoint) o.endPoint.z = h; if (o.elevation != null) o.elevation = h; } else e.elevation = T.z(e.elevation || 0);
}

/**
 * m: afin matris (eşit ölçek + dönme + öteleme + isteğe bağlı ayna).
 * Eşit olmayan ölçek desteklenmez (yay/daire geometrisini bozar).
 * opts.mirrText: aynalamada yazının kendisi de aynalanır (MIRRTEXT 1); yoksa okunur kalır (src/textmirror.js).
 */
export function transformEntity(e, m, opts) {
  if (e._anno?.off) e._anno.off = e._anno.off.map(([k, x, y]) => [k, m[0] * x + m[2] * y, m[1] * x + m[3] * y]); // Ü2.10b: ölçek başına konum farkları
  const det = m[0] * m[3] - m[1] * m[2];
  const sc = Math.sqrt(Math.abs(det)) || 1;
  const mir = det < 0;
  normalizeOcs(e);
  const nz = normalOf(e);
  if (OCS_TYPES.has(e.type) && !e._xf && isTilted(nz)) { transformOcs(e, m, nz, opts); return; } // eğik düzlem
  if (isTilted(nz)) e.extrusionDirection = turnNormal(nz, m); // WCS varlığı: yalnız normali döner
  const ocs = (x) => (x.extrusionDirection?.z < -0.5 ? [m[0], -m[1], -m[2], m[3], -m[4], m[5]] : m); // F·m·F, F = x işaretini çevirir
  const mm = OCS_TYPES.has(e.type) ? ocs(e) : m;
  const ang = Math.atan2(mm[1], mm[0]); // aynada: 2α (ayna ekseni açısının iki katı)
  const phi = (a) => Math.atan2(mm[1] * Math.cos(a) + mm[3] * Math.sin(a), mm[0] * Math.cos(a) + mm[2] * Math.sin(a));

  if (e.type === 'VIEWPORT') { transformVp(e, m); return; } // r6-pafta
  if (nativizeMLeader(e)) { transformMLeader(e, m); return; } // d3b/annot: yerel MLEADER noktaları dönüşür (_xf yerine)
  if (['ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'MULTILEADER', 'MLEADER', 'ACAD_TABLE', 'TOLERANCE', '3DSOLID', 'REGION', 'BODY', 'VSOLID', 'OLE2FRAME', 'OLEFRAME'].includes(e.type) // VSOLID: d3a/kernel3d (ağ _xf ile, kernel3d/mesh.js xfMesh)
    || (e.type === 'DIMENSION' && !e._native) || e._pass?.raw) { // _pass.raw: ham saklanan bilinmeyen varlık (dxfpass.js)
    e._xf = mul(m, e._xf || I); // blok tabanlı geometri
    return;
  }
  if (e.type === 'TEXT' || e.type === 'ATTDEF' || e.type === 'ATTRIB') {
    const t = e.type === 'TEXT' ? e : (typeof e.text === 'object' ? e.text : e);
    const nonZeroEnd = t.endPoint && (t.endPoint.x !== 0 || t.endPoint.y !== 0), M = ocs(t), a = Math.atan2(M[1], M[0]);
    tp(t.startPoint, M); if (nonZeroEnd) { tp(t.endPoint, M); if (!t.endPoint.x && !t.endPoint.y) t.endPoint.x = 1e-9; } // tam (0,0) "nokta yok" demektir
    if (t !== e) tp(e.alignmentPoint, M);
    const r0 = t.rotation || 0, h = t.textHeight = (t.textHeight || 2.5) * sc;
    if (!mir) t.rotation = r0 + a;
    else if (opts?.mirrText) { t.rotation = Math.atan2(-Math.sin(a - r0), -Math.cos(a - r0)); toggleBackward(t); }
    else { const r = readableMirror(a - r0, r0); t.rotation = r.rot; reseatText(t, { flipU: r.flipU, h, width: () => textWidth(cleanText(typeof t.text === 'string' ? t.text : ''), h) * (t.xScale > 0 ? t.xScale : 1) }); }
    return;
  }
  for (const k of POINT_KEYS) tp(e[k], mm);
  for (const k of VEC_KEYS) tv(e[k], mm);
  if (e.vertices) for (const v of e.vertices) { if (v.vertex) tp(v.vertex, mm); else { tp(v, mm); if (mir && v.bulge) v.bulge = -v.bulge; if (v._tan != null) v._tan = phi(v._tan); if (v.flag & 2 && v.tangentDirection != null) v.tangentDirection = phi(v.tangentDirection); if (v.startWidth) v.startWidth *= sc; if (v.endWidth) v.endWidth *= sc; } } // _tan: PEDIT köşe teğeti (dünya açısı); tangentDirection: dosyadaki uydurma teğeti (VERTEX 50)
  if (e.fitPoints) for (const p of e.fitPoints) tp(p, mm);
  if (e.controlPoints) for (const p of e.controlPoints) tp(p, mm);
  if (e.startTangent && e.type === 'SPLINE') tv(e.startTangent, mm);
  if (e.endTangent && e.type === 'SPLINE') tv(e.endTangent, mm);
  switch (e.type) {
    case 'CIRCLE': e.radius *= sc; break;
    case 'ARC': {
      e.radius *= sc;
      const s = phi(e.startAngle), en = phi(e.endAngle);
      if (mir) { e.startAngle = en; e.endAngle = s; } else { e.startAngle = s; e.endAngle = en; }
      break;
    }
    case 'ELLIPSE':
      if (mir) { const s = e.startAngle; e.startAngle = -e.endAngle; e.endAngle = -s; }
      break;
    case 'LWPOLYLINE': case 'POLYLINE2D':
      if (e.constantWidth) e.constantWidth *= sc;
      if (e.startWidth) e.startWidth *= sc; if (e.endWidth) e.endWidth *= sc; // POLYLINE varsayılan genişlikleri
      if (mir && e._calcsurf?.o === 'v') e._calcsurf = { ...e._calcsurf, f: e._calcsurf.f === -1 ? 1 : -1 }; // düşey hesap yüzeyinin bakış yönü çizim yönüne göredir
      break;
    case 'INSERT': {
      e.xScale = (e.xScale ?? 1) * sc; e.yScale = (e.yScale ?? 1) * sc; e.zScale = (e.zScale ?? 1) * sc;
      if (mir) { e.rotation = ang - (e.rotation || 0); e.yScale = -e.yScale; } else e.rotation = (e.rotation || 0) + ang;
      e.columnSpacing = (e.columnSpacing || 0) * sc; e.rowSpacing = (e.rowSpacing || 0) * sc * (mir ? -1 : 1); // aynada yScale gibi satır yönü de döner (MINSERT)
      for (const at of e.attribs || []) transformEntity(at, m, opts);
      break;
    }
    case 'MTEXT': {
      e.textHeight = (e.textHeight || 2.5) * sc; e.rectWidth = (e.rectWidth || 0) * sc;
      if (sc !== 1) {
        for (const k of ['columnWidth', 'columnGutter', 'rectHeight']) if (e[k] > 0) e[k] *= sc;
        if (Array.isArray(e.columnHeights)) e.columnHeights = e.columnHeights.map((v) => v * sc);
      }
      const hasDir = e.direction && (e.direction.x || e.direction.y);
      if (mir) {
        const refl = hasDir ? Math.atan2(e.direction.y, e.direction.x) : ang - (e.rotation || 0), r = readableMirror(refl, ang - refl), r1 = opts?.mirrText ? refl : r.rot; // direction yukarıda dönüştü
        if (opts?.mirrText) e.extrusionDirection = { x: 0, y: 0, z: e.extrusionDirection?.z < -0.5 ? 1 : -1 }; else reseatMText(e, r.flipU);
        if (hasDir || opts?.mirrText) { e.direction = { x: Math.cos(r1), y: Math.sin(r1), z: 0 }; e.rotation = r1; } else e.rotation = r1; // normal −Z'de DXF 50 açısı OCS'ye göredir: yön (11) yazılır
      } else if (!hasDir) e.rotation = (e.rotation || 0) + ang;
      break;
    }
    case 'LEADER':
      if (e._lar?.s > 0 && sc !== 1) e._lar = { ...e._lar, s: e._lar.s * sc }; // ok boyu: DXF yazıcısı da DIMSCALE'i aynı oranla büyütür (dxf/nativerec.js)
      break;
    case 'DIMENSION':
      if (e.rotationAngle != null) e.rotationAngle = phi(e.rotationAngle);
      // yay uzunluğu: firstPoint → arcPoint CCW ölçülür; aynada dönüş yönü tersine döner, uçlar yer değiştirmezse tümler yay ölçülür
      if (mir && e._kind === 'arclen' && e.firstPoint && e.arcPoint) { const f = e.firstPoint; e.firstPoint = e.arcPoint; e.arcPoint = f; if (e._dassoc?.r?.length === 3) { const [m, a, b] = e._dassoc.r; e._dassoc = { ...e._dassoc, r: [m, b, a] }; } if (e._dv) e._dv = swapEnds(e._dv); if (e._dovr) e._dovr = swapEnds(e._dovr); }
      e._dimTxt = (e._dimTxt || 2.5) * sc; if (e._dimAsz) e._dimAsz *= sc;
      if (sc !== 1) { for (const k of ['_dimExo', '_dimExe', '_dimGap']) if (e[k]) e[k] *= sc; if (e._dv) e._dv = scaleDv(e._dv, sc); }
      if (e._txtRot != null) e._txtRot = mir ? readableMirror(phi(e._txtRot), e._txtRot).rot : phi(e._txtRot); // aynada yazı baş aşağı kalmaz
      if (e._kind === 'ord') { // ölçülen eksen nesneyle döner / aynalanır: değer değişmez
        const q = e._axis === 'Y' ? Math.PI / 2 : 0, a = Math.atan2(Math.sin(phi((e._ordA || 0) + q) - q), Math.cos(phi((e._ordA || 0) + q) - q));
        if (Math.abs(a) > 1e-12) e._ordA = a; else delete e._ordA;
      }
      if (mir && e._obl != null) e._obl = -e._obl;
      for (const b of e._brk || []) { tp(b, mm); b.r *= sc; }
      if (e.radius) e.radius *= sc;
      break;
    case 'MLINE': transformMLine(e, m); break; // Ü2.10b
    case 'XLINE': case 'RAY': {
      const d = e.unitDirection || e.direction; if (d) { const dz = (d.z || 0) * sc, L = Math.hypot(d.x, d.y, dz) || 1; d.x /= L; d.y /= L; if (d.z) d.z = dz / L; }
      break;
    }
    case 'HATCH': {
      // aynalanmış düzlemde (OCS z = −1) açılar da OCS'dedir: dönme yönü mm'den alınır
      const phi = (a) => Math.atan2(mm[1] * Math.cos(a) + mm[3] * Math.sin(a), mm[0] * Math.cos(a) + mm[2] * Math.sin(a));
      for (const bp of e.boundaryPaths || []) {
        if (bp.vertices) for (const v of bp.vertices) { tp(v, mm); if (mir && v.bulge) v.bulge = -v.bulge; }
        for (const ed of bp.edges || []) {
          if (ed.type === 1) { tp(ed.start, mm); tp(ed.end, mm); }
          else if (ed.type === 2) {
            tp(ed.center, mm); ed.radius *= sc;
            const ccw = ed.isCCW !== false;
            // kenar açıları: ccw değilse ters işaretli saklanır
            const a0 = ccw ? ed.startAngle : -ed.startAngle, a1 = ccw ? ed.endAngle : -ed.endAngle;
            const b0 = phi(a0), b1 = phi(a1);
            const nccw = mir ? !ccw : ccw;
            ed.startAngle = nccw ? b0 : -b0; ed.endAngle = nccw ? b1 : -b1; ed.isCCW = nccw;
          } else if (ed.type === 3) {
            tp(ed.center, mm); tv(ed.end, mm); ed.lengthOfMinorAxis *= sc;
            if (mir) ed.isCCW = !(ed.isCCW !== false); // gerçek parametre işaret değiştirir; saat yönünde zaten ters işaretli saklandığından sayı aynı kalır
          } else if (ed.type === 4) {
            for (const p of ed.controlPoints || []) tp(p, mm);
            for (const p of ed.fitDatum || []) tp(p, mm);
          }
        }
      }
      for (const dl of e.definitionLines || []) { tp(dl.base, mm); tv(dl.offset, mm); dl.angle = phi(dl.angle); if (dl.dashLengths && Math.abs(sc - 1) > 1e-12) dl.dashLengths = dl.dashLengths.map((v) => v * sc); }
      // desen/gradyan açısı da döner (DXF 52 / 460): sonraki HATCHEDIT çizimdeki deseni eski yönüne çevirmesin. Aynada kütüphane deseninin açısı kalır (çizgileri aynalanır).
      const turn = Math.atan2(mm[1], mm[0]), pos = (a) => { a %= 2 * Math.PI; return a < 0 ? a + 2 * Math.PI : a; };
      if (e.gradientFlag > 0) { if (mir || turn) e.gradientRotation = pos(phi(e.gradientRotation || 0)); } else if (e.solidFill !== 1) {
        if (!mir && turn) e.patternAngle = pos((e.patternAngle || 0) + turn);
        else if (mir && (e.patternType === 0 || /^_USER$/i.test(e.patternName || ''))) e.patternAngle = pos(phi(e.patternAngle || 0));
      }
      if (e._hatchOrigin) tp(e._hatchOrigin, mm); // desen orijini de taramayla taşınır
      if (e.patternScale) e.patternScale *= sc;
      if (e._hassoc?.p) { // yol şeridi: genişlik de ölçeklenir, aynada yan değişir (m: src/hatchassoc.js regenHatch)
        const a = e._hassoc = { ...e._hassoc };
        if (Math.abs(sc - 1) > 1e-12) a.w *= sc;
        if (mir && (a.j === 'L' || a.j === 'R')) { if (a.m) delete a.m; else a.m = 1; }
      }
      for (const p of e.seedPoints || []) tp(p, mm);
      break;
    }
    default: break;
  }
}

export { rotate, translate, mul };
