// Ü5.3 — Başka bir çizimin tanımları (blok, katman, çizgi tipi, yazı/ölçü stili, pafta) ve bunların geçerli çizime
// kopyalanması. DesignCenter ve Bloklar paletinin (Kitaplıklar) ortak saf mantığı; DOM yok.
// Bağımlılıklar (iç bloklar, katmanlar, çizgi tipleri, yazı stilleri) pano planlayıcısıyla (clipboard/clip.js) taşınır.
import { buildClip, planPaste } from './clipboard/clip.js';
import { userBlocks, blockDeps } from './block/core.js';
import { dsState } from './dimstyle.js';
import { installNamed } from './styletransfer.js';
import { installStyles } from './table/transfer.js';
import { isXrefBlock } from './xref.js';
import { docPageSetups, setCurrentPageSetup } from './plot/pagesetup.js';
import { ensureUid } from './uid.js';
import { unitFactor } from './palettes.js';
import { t, N_ } from './i18n.js';
import { drawingKey } from './fields.js';
import { copyName, findLayout } from './layout/names.js';
import { scaleVpModel } from './layout/vp.js';
import { mapOvr } from './vplayers.js';

/** İçerik türleri (DesignCenter ağacındaki sıra) */
export const KINDS = Object.freeze([
  { id: 'blocks', label: N_('Bloklar') }, { id: 'layers', label: N_('Katmanlar') }, { id: 'layouts', label: N_('Paftalar') },
  { id: 'ltypes', label: N_('Çizgi tipleri') }, { id: 'textStyles', label: N_('Yazı stilleri') }, { id: 'dimStyles', label: N_('Ölçü stilleri') }, { id: 'xrefs', label: N_('Dış referanslar') },
].map(Object.freeze));

const cmp = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' }).compare;
const up = (s) => String(s ?? '').replace(/İ/g, 'I').toUpperCase();
const findCi = (keys, n) => { const k = up(n); for (const x of keys) if (up(x) === k) return x; return null; };

/** Belgedeki tanım adları, tür → sıralı liste. Bağımlı (dış referanstan gelen "x|y") kayıtlar gösterilmez */
export function contentOf(doc) {
  const own = (l) => l.filter((n) => n && !String(n).includes('|')).sort(cmp);
  return {
    blocks: userBlocks(doc).filter((n) => !n.includes('|')).sort(cmp),
    layers: own([...doc.layers.keys()]),
    layouts: (doc.layouts || []).map((L) => L.name),
    ltypes: own([...doc.ltypes.keys()].filter((k) => !['BYLAYER', 'BYBLOCK'].includes(k))),
    textStyles: own([...doc.textStyles.values()].filter((s) => s?.name && !s.shape).map((s) => s.name)),
    dimStyles: own(Object.keys(doc._dimStyles?.tbl || {})),
    xrefs: [...doc.blocks].filter(([, b]) => isXrefBlock(b)).map(([n]) => n).sort(cmp),
  };
}

/** Seçili varlıkların tek kullanımlık pano kırpması (kaynak belgeye dokunmaz) */
function clipOf(src, ents) {
  const items = new Map(ents.map((e, i) => [i, { e }]));
  return buildClip({ order: [...items.keys()], items, layers: src.layers, blocks: src.blocks, ltypes: src.ltypes, textStyles: src.textStyles, units: src.units, _scaleList: src._scaleList, _dimStyles: src._dimStyles, _mlStyles: src._mlStyles, ...(src.tableStyles && { tableStyles: src.tableStyles }) }, [...items.keys()], { base: [0, 0] });
}
/** Nesnelerle gelen ölçü, kılavuz ve tablo stilleri (hedefte yoksa) */
const putStyles = (dst, plan) => { installNamed(dst, plan.named); if (plan.tableStyles?.size) installStyles(dst, plan.tableStyles); };
const put = (map, from) => { let n = 0; for (const [k, v] of from) if (!map.has(k)) { map.set(k, v); n++; } return n; };

/**
 * Kaynaktaki bloğun tanımını çizime kurar (tablolar DOĞRUDAN değişir; geri alma: tabletx.js). Çizimde aynı adlı blok varsa
 * çizimdeki tanım korunur (AutoCAD); redefine: kaynaktaki tanımla değiştirilir.
 * @returns {{name: string, kept: boolean}}
 */
export function installFrom(dst, src, name, { redefine = false } = {}) {
  const def = src.blocks.get(name);
  if (!def) throw new Error(t('Blok yok: {name}', { name }));
  if (isXrefBlock(def)) throw new Error(t('Dış referans bloğu kopyalanamaz: {name}', { name }));
  const have = findCi(dst.blocks.keys(), name);
  if (src === dst || (have != null && !redefine)) return { name: have ?? name, kept: true };
  if (have != null && isXrefBlock(dst.blocks.get(have))) throw new Error(t('Bu adda dış referans var: {name}', { name: have }));
  // yeniden tanımlamada planlayıcı eski tanımı görmez; iç bloklar yine korunur
  const view = have == null ? dst : Object.create(dst, { blocks: { value: new Map([...dst.blocks].filter(([k]) => k !== have)) } });
  const plan = planPaste(view, clipOf(src, [{ type: 'INSERT', layer: '0', name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]));
  if (have != null) { // korunan iç blok yeniden tanımlanan bloğu içeriyorsa tanım kendini içerirdi
    const defs = new Map([...view.blocks, ...plan.blocks].map(([k, b]) => [k === name ? have : k, b])), inner = new Set();
    for (const e of defs.get(have)?.entities || []) if (e?.type === 'INSERT' && e.name) inner.add(e.name === name ? have : e.name);
    if (blockDeps(defs, [...inner]).has(have)) throw new Error(t('"{name}" yeniden tanımlanamaz: çizimdeki bir iç blok onu içeriyor (döngü)', { name: have }));
  }
  put(dst.ltypes, plan.ltypes); put(dst.textStyles, plan.textStyles); put(dst.layers, plan.layers); putStyles(dst, plan);
  for (const [k, b] of plan.blocks) {
    const n = k === name && have != null ? have : k;
    // birimi yazılmamış blok kaynak çizimin birimindedir (açıklayıcı blok kâğıt mm'sinde): eklerken doğru ölçeklensin
    dst.blocks.set(n, { ...b, name: n, ...(k === name && !b.units && src.units ? { units: b.annotative ? 4 : src.units } : {}) });
  }
  return { name: have ?? name, kept: false };
}

const noun = { layers: N_('Katman'), ltypes: N_('Çizgi tipi'), textStyles: N_('Yazı stili'), dimStyles: N_('Ölçü stili'), layouts: N_('Pafta'), blocks: N_('Blok') };
export const kindNoun = (kind) => t(noun[kind] || kind);

/** Ölçülerin kullandığı ölçü stilleri */
const dimStylesOf = (ents) => [...new Set(ents.filter((e) => e.type === 'DIMENSION' || e.type === 'LEADER').map((e) => e.styleName).filter(Boolean))];
/** Pafta adını çizimde tekil yapar: "A1" → "A1 (2)" */
function layoutName(dst, name) {
  return findLayout(dst.layouts, name) < 0 ? name : copyName(dst.layouts, name);
}
function addLtype(dst, src, key) { const k = up(key), d = src.ltypes.get(k); if (d && !dst.ltypes.has(k)) dst.ltypes.set(k, structuredClone(d)); }
function addStyle(dst, src, name) { const k = up(name), s = src.textStyles.get(k); if (s && !dst.textStyles.has(k)) { dst.textStyles.set(k, structuredClone(s)); return true; } return false; }

/**
 * Tanımları kopyalar; aynı adlı kayıt çizimde varsa atlanır (AutoCAD: "yinelenen tanımlar yok sayılır").
 * @returns {{added: string[], kept: string[]}}
 */
export function importDefs(dst, src, kind, names) {
  const added = [], kept = [], pages = []; // pages: [[pafta adı, sayfa ayarı]] (çağıran geri alınabilir yazar)
  const strip = (o) => { const c = structuredClone(o); delete c.uid; delete c.handle; return c; };
  for (const n of names) {
    let ok = false, as = n;
    if (kind === 'blocks') ok = !installFrom(dst, src, n).kept;
    else if (kind === 'layers') {
      const L = src.layers.get(n);
      if (L && findCi(dst.layers.keys(), n) == null) { dst.layers.set(n, strip(L)); if (L.lt) addLtype(dst, src, L.lt); ok = true; }
    } else if (kind === 'ltypes') { ok = !dst.ltypes.has(up(n)) && src.ltypes.has(up(n)); addLtype(dst, src, n); }
    else if (kind === 'textStyles') ok = addStyle(dst, src, n);
    else if (kind === 'dimStyles') {
      const s = src._dimStyles?.tbl?.[n], D = dsState(dst);
      if (s && findCi(Object.keys(D.tbl), n) == null) { D.tbl[n] = structuredClone(s); if (s.DIMTXSTY) addStyle(dst, src, s.DIMTXSTY); ok = true; }
    } else if (kind === 'layouts') {
      const L = (src.layouts || []).find((x) => x.name === n);
      if (L) { as = layoutName(dst, n); copyLayout(dst, src, L, as); ok = true; importDefs(dst, src, 'dimStyles', dimStylesOf(dst.layouts.at(-1).entities)); const p = src._pageSetups?.current?.[n]; if (p) pages.push([as, structuredClone(p)]); }
    }
    (ok ? added : kept).push(as);
  }
  return { added, kept, pages };
}
/**
 * Üretilmiş sayfanın (SEMAURET, PLCSAYFA) kopyası kullanıcının paftasıdır: sayfa işareti taşınmaz, yoksa yeniden üretim kopyayı ya da
 * özgün sayfayı siler. Devre / kanal işareti ("sayfa:devre") aynı çizimde kalır (pano, malzeme ve kart ucu bağı); başka çizimde anlamsızdır.
 */
function unmarkGenerated(e, same) {
  for (const k of ['_sg', '_plcpg']) if (e[k] != null && !(same && String(e[k]).includes(':'))) delete e[k];
  if (!e._plcpg) { delete e._plccard; delete e._plcf; }
}
export function copyLayout(dst, src, L, name) {
  const ents = L._doc ? L._doc.order.map((id) => L._doc.items.get(id)?.e).filter(Boolean) : L.entities || [];
  const clip = ents.length ? clipOf(src, ents) : null;
  let list = [];
  const hk = (h) => String(h ?? '').replace(/^0+/, '').toUpperCase(), moved = new Map(); // kaynak tutamaç → kopyanın tutamacı
  if (clip) {
    const plan = planPaste(dst, { ...clip, from: drawingKey(src), units: dst.units }); // kâğıt mm'dir: çizim birimine göre ölçeklenmez; from: aynı çizimde kopyalanan pafta alanın dosyadaki yazısını korur
    put(dst.ltypes, plan.ltypes); put(dst.textStyles, plan.textStyles); put(dst.layers, plan.layers); put(dst.blocks, plan.blocks); putStyles(dst, plan);
    for (const e of plan.ents) delete e._srcUid;
    for (const e of plan.ents) unmarkGenerated(e, dst === src);
    list = plan.ents;
    if (list.length === ents.length) ents.forEach((e, i) => { if (e.handle && list[i].handle) moved.set(hk(e.handle), list[i].handle); });
  }
  const extra = structuredClone(Object.fromEntries(Object.entries(L).filter(([k]) => !['name', 'tab', 'entities', 'viewports', '_doc', 'uid', 'handle', 'br', '_vcReport', '_vcSchem', '_vcPlcPg'].includes(k))));
  delete extra.srcName; // kaynağın LAYOUT kaydına yalnız özgün pafta başvurur
  const vps = structuredClone(L.viewports || []).map((v) => { for (const k of ['uid', 'handle', 'ownerBlockRecordSoftId']) delete v[k]; return v; });
  // r6-pafta: dikdörtgen olmayan pencerenin sınırı kopyadaki nesneye bağlanır; hedefte olmayan katmanın donukluğu taşınmaz
  // pencere görünümü model birimindedir: başka birimli çizime alınınca 1:N ölçeği ve gösterilen yer korunur
  for (const v of vps) scaleVpModel(v, dst === src ? 1 : unitFactor(src.units, dst.units));
  const by = new Map(clip && list.length === ents.length ? ents.map((e, i) => [e.uid, i]) : []);
  for (const v of vps) {
    if (v.clipUid) v.clipUid = by.has(v.clipUid) ? ensureUid(list[by.get(v.clipUid)]) : null;
    if (v.clippingBoundaryId) { // yalnız tutamaçla bağlı sınır (VPCLIP): kopyadaki nesne; eski tutamaç bu çizimde başka bir nesneyi gösterebilir
      const h = moved.get(hk(v.clippingBoundaryId));
      if (h) v.clippingBoundaryId = h; else { delete v.clippingBoundaryId; if (!v.clipUid) v.statusBitFlags &= ~0x10000; }
    }
    if (v.frozenLayers) v.frozenLayers = v.frozenLayers.map((n) => findCi(dst.layers.keys(), n)).filter(Boolean);
    if (v.layerOvr) v.layerOvr = mapOvr(v.layerOvr, (n) => findCi(dst.layers.keys(), n));
    for (const o of Object.values(v.layerOvr || {})) if (o?.lt) addLtype(dst, src, o.lt);
  }
  // aynı çizimde: penceredeki model noktalarına bağlı ölçüler kopyanın kendi penceresine bağlanır (src/layout/transdim.js)
  if (dst === src && clip && list.length === ents.length) {
    const to = new Map((L.viewports || []).map((v, i) => [v.uid, ensureUid(vps[i])]));
    ents.forEach((e, i) => { const r = e._dassoc?.r; if (r?.some(Boolean) && r.every((x) => !x || (x.v && to.has(x.v)))) list[i]._dassoc = { ...structuredClone(e._dassoc), r: r.map((x) => x && { ...x, v: to.get(x.v) }) }; });
  }
  dst.layouts = [...(dst.layouts || []), { ...extra, name, tab: (dst.layouts || []).length + 1, entities: list, viewports: vps }];
  const ps = docPageSetups(src).current[L.name];
  if (ps) setCurrentPageSetup(dst, name, ps); // sayfa ayarı paftayla gelir (kâğıt, ölçek, stil tablosu)
  for (const v of vps) {
    if (!v.layer) continue;
    const existing = findCi(dst.layers.keys(), v.layer);
    if (existing != null) { v.layer = existing; continue; }
    const layer = structuredClone(src.layers.get(v.layer) || { name: v.layer, color: '#ffffff', off: false, frozen: false, locked: false });
    delete layer.uid; delete layer.handle;
    dst.layers.set(v.layer, layer);
    if (layer.lt) addLtype(dst, src, layer.lt);
  }
}

// ---------------- son dosyalar, sık kullanılanlar (yalnız yol ve ad; içerik saklanmaz) ----------------
/** Kitaplık listesi [{name, path}] doğrulaması; yol yoksa kayıt tutulmaz (web'de dosya yeniden seçilir) */
export function normalizeFiles(v, max = 30) {
  const out = [], seen = new Set();
  for (const f of Array.isArray(v) ? v : []) {
    if (typeof f?.path !== 'string' || !f.path || f.path.length > 2000) continue;
    const k = f.path.replace(/\\/g, '/').toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ name: String(f.name || f.path.split(/[\\/]/).pop()).slice(0, 255), path: f.path });
    if (out.length >= max) break;
  }
  return out;
}
/** Blok sık kullanılanları: [{name, path|null}]; path null: geçerli çizimdeki bu adlı blok */
export function normalizeFavs(v, max = 200) {
  const out = [], seen = new Set();
  for (const f of Array.isArray(v) ? v : []) {
    if (typeof f?.name !== 'string' || !f.name) continue;
    const o = { name: f.name.slice(0, 255), path: typeof f.path === 'string' && f.path ? f.path : null, file: typeof f.file === 'string' ? f.file.slice(0, 255) : '' };
    const k = `${o.path || ''}\n${up(o.name)}`;
    if (!seen.has(k)) { seen.add(k); out.push(o); }
    if (out.length >= max) break;
  }
  return out;
}
export const isDrawingFile = (n) => /\.(dwg|dxf|dwt|vcad)$/i.test(String(n || ''));
