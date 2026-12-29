// VoltCAD eklenti API'si.
// src/ext/*.js modülleri yüklenirken (DOM'a dokunmadan) yalnız KAYIT yapar; çalışma anında getHost() ile
// uygulama nesnelerine erişir. main.js bu modülleri import.meta.glob ile otomatik yükler.
//
// Kayıt türleri:
//   registerCommand(['ALIAS1','ALIAS2'], 'toolName')       komut satırı adları → araç/eylem adı
//   registerTool('toolName', (ed) => tool, {needsSel})       etkileşimli araç (editor.js TOOLS ile aynı arayüz)
//   registerAction('name', (ed, app) => void, {needsSel, emptySel})    anında çalışan komut (emptySel: istem boş geçilince de çalışır)
//   registerMenuItem({label, kbd, run})                      "Araçlar ▾" menüsü
//   registerCalc({key, label, render: () => HTMLElement})    Hesap sekmesi hesap türü
//   registerReportSection((D, ctx) => void)                  elektrik hesap raporu "Ek hesaplar" bölümü (D: PdfDoc)
//   registerDxfWriter((e, owner, w) => boolean)              DXF 2004 yazımında nesne yazıcı (true: yazıldı)
//   registerDxfFinalizer((w) => void)                        DXF 2004 yazımı sonunda (ek tablo/nesne)
//   registerLoadHook((db, doc) => void)                      DWG/DXF yüklemesinin sonunda (ham libredwg verisi + belge)
//   registerTab({key, label, render: (el) => void})          sağ panele sekme
//   registerLispInstaller((lisp, host) => void)              LISP yorumlayıcısına fonksiyon ekleme

export const registry = {
  commands: {}, tools: {}, actions: {}, needsSel: new Set(), emptySel: new Set(),
  menu: [], calcs: [], reportSections: [], dxfWriters: [], dxfFinalizers: [], loadHooks: [], tabs: [], lispInstallers: [],
};

let host = null;
/** Kaynak sağlayıcıların çizimi: pafta sekmesinde de model (host.doc orada yalnız paftadır) */
const srcDoc = () => host?.modelDoc || host?.doc;
/** main.js tarafından: {app, editor, renderer, doc (getter), h, openDlg, toast, saveBlob, fmt, project(), saveProject(), unitMm()} */
export function setHost(h) { host = h; runInits(h); }
export function getHost() { return host; }
/** Çizimin (pafta belgesinde de) şimdiki dosya adı. doc.name açılış adıdır: başka adla kaydedilince değişmez */
export const drawingName = (doc = host?.modelDoc) => (doc && host?.modelDoc && [doc, doc._model].includes(host.modelDoc) && host.app?.fileName) || doc?.name || '';

export function registerCommand(aliases, name) { for (const a of [].concat(aliases)) registry.commands[String(a).toUpperCase()] = name; }
export function registerTool(name, factory, { needsSel = false } = {}) { registry.tools[name] = factory; if (needsSel) registry.needsSel.add(name); }
export function registerAction(name, fn, { needsSel = false, emptySel = false } = {}) { registry.actions[name] = fn; if (needsSel) registry.needsSel.add(name); if (emptySel) registry.emptySel.add(name); }
export function registerMenuItem(item) { registry.menu.push(item); }
export function registerCalc(c) { registry.calcs.push(c); }
export function registerReportSection(fn) { registry.reportSections.push(fn); }
export function registerDxfWriter(fn) { registry.dxfWriters.push(fn); }
export function registerDxfFinalizer(fn) { registry.dxfFinalizers.push(fn); }
export function registerLoadHook(fn) { registry.loadHooks.push(fn); }
export function registerTab(t) { registry.tabs.push(t); }
export function registerLispInstaller(fn) { registry.lispInstallers.push(fn); }

/** Proje kapsamlı eklenti verisi (.vcad ve tarayıcıda saklanır) */
export function extData(key, init = {}) {
  if (probe) return (probe[key] ||= init);
  const p = host?.project?.();
  if (!p) return init;
  p.ext = p.ext || {};
  if (!p.ext[key]) { p.ext[key] = init; noteDefault(init); }
  return p.ext[key];
}
let probe = null;
/** Birimin başlangıç kaydı projeye yazılmadan kurulsun (src/extblank.js): extData bu nesneye yazar. @returns {object|null} önceki */
export const setProbe = (p) => { const old = probe; probe = p; return old; };
// Kendiliğinden oluşan başlangıç verisi değişiklik sayılmaz (src/tabs/projects.js projectSig). Pencereler eksik alanları nesneyi oluşturdukları
// işin içinde doldurur: o işin sonundaki içerik de başlangıçtır. Kullanıcının değerini o anda yazan yollar projeyi en geç 0,3 sn'de kaydeder; kayıt geldiyse
// o içerik başlangıç sayılmaz (yanlışlıkla sormak, soru sormadan veri kaybetmekten iyidir).
const EXT_START = new WeakMap(); // nesne → başlangıç içeriği (JSON)
let projSaves = 0;
export const projectSaved = () => { projSaves++; };
export const isExtStart = (o) => !!o && typeof o === 'object' && EXT_START.has(o) && EXT_START.get(o) === JSON.stringify(o);
const EXT_FRESH = new WeakMap(); // nesne → {s, n}: oluştuğu işin sonundaki içerik (iş sürerken null); 1 sn'de kayıt gelmezse başlangıç olacak
/** Yeni oluştu, henüz kaydedilmedi: büyük olasılıkla başlangıç içeriği (src/sidestate.js) */
export const isExtFresh = (o) => { const q = o && typeof o === 'object' ? EXT_FRESH.get(o) : null; return !!q && q.n === projSaves && (q.s == null || q.s === JSON.stringify(o)); };
/** Kaydın içindeki pano durumu (panels[ad]) kendiliğinden oluştu: şimdiki içeriği başlangıçtır */
export const extPart = (o) => { EXT_START.set(o, JSON.stringify(o)); return o; };
/** Kaydın imzaya giren hali: yalnız açılmış panoların başlangıç durumu (extPart) çıkarılır; geriye başlangıç kalırsa undefined */
export function extContent(o) {
  if (isExtStart(o)) return undefined;
  const P = o?.panels;
  if (!P || typeof P !== 'object') return o;
  const auto = new Set(Object.keys(P).filter((k) => isExtStart(P[k])));
  if (!auto.size) return o;
  const rest = (x) => ({ ...x, panels: Object.fromEntries(Object.entries(x.panels || {}).filter(([k]) => !auto.has(k))) }), out = rest(o);
  return EXT_START.has(o) && JSON.stringify(rest(JSON.parse(EXT_START.get(o)))) === JSON.stringify(out) ? undefined : out;
}
/** Pencere açılırken kendiliğinden kaydediyorsa: fn'in doldurduğu, daha önce olmayan ya da hâlâ başlangıçtaki veri başlangıç sayılır. fn kullanıcı değeri yazmaz. */
export function extOpen(keys, fn) {
  const at = (k) => host?.project?.()?.ext?.[k], blank = keys.filter((k) => !at(k) || isExtStart(at(k)));
  opening++;
  try {
    const r = fn();
    for (const k of blank) if (at(k)) EXT_START.set(at(k), JSON.stringify(at(k)));
    return r;
  } finally { if (!--opening && openSaved) { openSaved = false; registry.fileTabs?.projectChanged?.(); } }
}
let opening = 0, openSaved = false;
/** Pencere açılırken proje kaydedildi (STRING örnek kaydı kataloğa ekler): değişiklik mi, içerik başlangıç olarak işaretlenince bakılır (src/tabs/manager.js) */
export const extOpening = () => opening > 0 && (openSaved = true);
function noteDefault(o) {
  if (!o || typeof o !== 'object') return;
  const n = projSaves;
  EXT_START.set(o, JSON.stringify(o)); EXT_FRESH.set(o, { s: null, n });
  queueMicrotask(() => { const s = JSON.stringify(o); EXT_FRESH.set(o, { s, n }); setTimeout(() => { EXT_FRESH.delete(o); if (n === projSaves) EXT_START.set(o, s); }, 1000)?.unref?.(); });
}

// Ek kayıt türü (.vcad v2 / kalıcı UID):
//   registerXdataField({key, label?, inBlocks?, get(e, doc), set(e, value, doc)})
//     DXF 2004'te nesnenin VOLTCAD XDATA'sına ek dizgi alanı (get boş dönerse yazılmaz); yüklemede set ile geri yüklenir
//     (model/pafta nesneleri). inBlocks: blok tanımındaki nesnelere de yazılır (geri okuması eklentinin işidir). geometry: set çizimi değiştirir → nesne yeniden kurulur.
//     Birden çok parçalı alan (r5/tablo): items(e, doc, w) → [[anahtar, dizgi ≤ 255], …], load(e, Map(anahtar → değer), doc) → nesne değişti mi (get / set yerine)
registry.xdataFields = [];
export function registerXdataField(f) { registry.xdataFields.push(f); }

// Tutamaç sağlayıcısı (Ü3.3, src/grips.js; ör. ölçü nesnelerinin tutamaçları). Yerleşik kurala baskındır:
//   registerGripProvider(['DIMENSION'], {
//     grips(e, {bbox, mid, px, id, doc}) → [{k, x, y, mid?}]   dünya koordinatı; k 'move' ile başlarsa tutamaç nesneyi taşır; null: yerleşik kural
//     stretch(e, grips, dx, dy) → true | false (bu noktayla olmaz) | null (yerleşik kural)   e kopyadır, yerinde değiştirilir
//     options?(e, k) → [{id, label, prompt?, now?, disabled?, title?}]   çok işlevli menü; ilki {id:'stretch'} olmalı
//     apply?(e, k, id, p) → boolean })                          seçeneği uygular (now: p null)
registry.gripProviders = {};
export function registerGripProvider(types, p) { for (const y of [].concat(types)) registry.gripProviders[String(y).toUpperCase()] = p; }

// ---- Ek uzantı noktaları (sona eklenir) ----
//   registerNativeHook({key, save: (doc) => data|undefined, load: (doc, data) => void})
//       .vcad'de belge kapsamlı eklenti verisi (toNative → o.docExt[key]; loadNative → load(doc, o.docExt?.[key]); veri yoksa undefined)
//   registerLayerPanel({render?: (ctx) => HTMLElement|null, filter?: (L, ctx) => boolean})
//       Katmanlar sekmesi: araç satırı ekleme ve liste süzgeci; ctx = {doc, counts: Map(katman → nesne sayısı), refresh()}
registry.nativeHooks = [];
registry.layerPanel = [];
export function registerNativeHook(h) { registry.nativeHooks.push(h); }
export function registerLayerPanel(p) { registry.layerPanel.push(p); }
//   registerLayerRename((doc, oldName, newName) => void)
//       Katman yeniden adlandırılınca (Katmanlar sekmesi katman diyaloğu) çağrılır; eklentiler kendi katman adı başvurularını günceller
registry.layerRename = [];
registry.layoutRename = [];
//   registerLayoutRename((doc, oldName, newName) => void)      pafta yeniden adlandırıldı (geri al / yinele dahil; src/layout/list.js)
export function registerLayoutRename(fn) { registry.layoutRename.push(fn); }
export function registerLayerRename(fn) { registry.layerRename.push(fn); }
// Ek kancalar (genel):
//   registerInit((host) => void)              uygulama hazır olduğunda bir kez (setHost sonrası): dinleyici, kaplama kurulumu
//   registerPlotHook((doc, opts) => void)     PDF sayfası (plot / PUBLISH) çizilmeden hemen önce (pdf.js); doc: model ya da pafta dokümanı
registry.inits = [];
registry.plotHooks = [];
function runInits(h) { for (const fn of registry.inits) { try { fn(h); } catch (err) { console.warn('Eklenti başlatma hatası', err); } } }
export function registerInit(fn) { registry.inits.push(fn); if (host) { try { fn(host); } catch (err) { console.warn('Eklenti başlatma hatası', err); } } }
export function registerPlotHook(fn) { registry.plotHooks.push(fn); }

//   registerSavePathHook((path) => boolean)    masaüstü DXF kaydı: hedef yol diyalogdan sonra belli olunca (app.savePath atanmış);
//                                              bir kanca true dönerse DXF yeni yolla yeniden yazılır (ör. DOSYA alanları)
registry.savePathHooks = [];
export function registerSavePathHook(fn) { registry.savePathHooks.push(fn); }
/** Kancalardan biri yeniden yazım istiyor mu (hatalı kanca yok sayılır) */
export function savePathNeedsRewrite(path) {
  let need = false;
  for (const fn of registry.savePathHooks) { try { if (fn(path)) need = true; } catch (err) { console.warn('Kayıt yolu kancası', err); } }
  return need;
}
// ---------------- Sistem değişkenleri ----------------
// registerSysvar('HPGAPTOL', {init, type: 'real'|'int'|'string'|'point', desc, normalize(v), onChange(v), readOnly,
//                             scope: 'session'|'drawing'|'registry', min, max, values, get(ctx), set(v, ctx)})
// Komut satırında SETVAR / değişken adı ve LISP (getvar)/(setvar) ile okunur/yazılır.
// Tek kaynak: src/sysvars.js (SYSVARS); registry.sysvars aynı kayıt nesnesidir (yerleşik CLAYER, OSMODE … dahil).
import { SYSVARS } from './sysvars.js';
import { t } from './i18n.js';
registry.sysvars = SYSVARS.entries;
export function registerSysvar(name, spec = {}) { return SYSVARS.define(name, spec); }
/** Kayıtlı sistem değişkeninin değeri (kayıtlı değilse def) */
export function getSysvar(name, def = undefined) { return SYSVARS.has(name) ? SYSVARS.get(name) : def; }
/** Değeri doğrulayıp atar ve döndürür; geçersizse Error fırlatır (mesajı kullanıcıya gösterilir). Değişiklik olayı yayılır. */
export function setSysvar(name, v) { return SYSVARS.set(name, v, { source: 'api' }); }

// ---------------- Yerleşik araçlara komut satırı seçeneği ----------------
// registerToolOption('hatch', {hint: (ed, tool) => ' · T=…', onValue: (ed, s, tool) => boolean})
// editor.input: aracın kendi onValue'su girdiyi işlemezse bu işleyici denenir.
// onEnter: (ed, tool) => boolean — editor.enter: true dönerse Enter aracı bitirmez (alt istemde <varsayılan> kuralı).
registry.toolOptions = registry.toolOptions || {};
export function registerToolOption(toolName, opt) { registry.toolOptions[toolName] = opt; }

// ---------------- İç noktadan sınır halkası bulucu ----------------
// registerRingFinder((ed, p, kind) => number[]|null)   kind: 'hatch' | 'light' | 'area'; halkada .warn: gösterilecek kuşku iletisi
// Kayıtlı değilse editor.js boundary.js/findBoundary'yi (yalnız görünür ekran, boşluksuz) kullanır.
registry.ringFinder = registry.ringFinder || null;
export function registerRingFinder(fn) { registry.ringFinder = fn; }
// 3B görüntüleyici eklentileri: registerView3DAddon((viewer) => addon | null)
// Viewer3D (src/view3d.js) her oluşturulduğunda çağrılır; addon isteğe bağlı olarak şunları sağlar:
//   onBuild()      model yeniden kurulduktan (ve görünüm sığdırıldıktan) sonra
//   afterRender()  her 3B çizimden sonra (kamera değişince)
//   sync()         izdüşüm (dik/perspektif) değişince
//   dispose()      görüntüleyici kapatılınca
registry.view3dAddons = [];
export function registerView3DAddon(fn) { registry.view3dAddons.push(fn); }
// "Dışa aktar ▾" menüsüne öğe: registerExportItem({label, kbd, run})  (main.js menüyü kurarken ekler)
registry.exportItems = [];
export function registerExportItem(item) { registry.exportItems.push(item); }
// ---- d2/journal ----
// Belge değişiklik kancası ve sürümlü, dar "VoltCAD İşlem API'si" (v1). Ayrıntı: docs/features/journal.md
//   registerCommitHook(({doc, kind, op}) => void)   her commit / geri al / yinele sonrası (document.js notifyCommit çağırır)
//       kind: 'commit' | 'undo' | 'redo';  op: geri alma adımı {label, changes:[{id, before, after}], hooks, ops?}
//   getApi() → dondurulmuş nesne {apiVersion: 1, query(filter), entget(uid), entmod(uid, patch), applyOps(ops, opts),
//       getvar(name), setvar(name, value), onChange(cb) → aboneliği kaldıran işlev}
//   getHost() İÇ KULLANIM içindir (uygulama nesneleri, kararlılık güvencesi yok); eklentiler mümkünse getApi() kullanmalı.
import { applyOps as opsApply, queryEntities, entityByUid, makeVarAdapter } from './ops.js';
registry.commitHooks = registry.commitHooks || [];
export function registerCommitHook(fn) { registry.commitHooks.push(fn); return () => { const i = registry.commitHooks.indexOf(fn); if (i >= 0) registry.commitHooks.splice(i, 1); }; }
/** document.js: değişiklik sonrası kancaları çağırır (hatalı kanca yok sayılır) */
export function notifyCommit(doc, kind, op) {
  for (const fn of registry.commitHooks) { try { fn({ doc, kind, op }); } catch (err) { console.warn('Değişiklik kancası hatası', err); } }
}
export const API_VERSION = 1;
const apiListeners = new Set();
/** Geri alma adımındaki değişiklikler → {added, modified, deleted} UID listeleri (birleşik adımlar düzleştirilir) */
export function opUidSummary(op, kind = 'commit') {
  const out = { added: [], modified: [], deleted: [] };
  const undo = kind === 'undo';
  const walk = (o) => {
    for (const c of o?.changes || []) {
      const b = undo ? c.after : c.before, a = undo ? c.before : c.after;
      if (b == null && a != null) out.added.push(a.uid);
      else if (a == null && b != null) out.deleted.push(b.uid);
      else if (a != null) out.modified.push(a.uid);
    }
    for (const x of o?.ops || []) walk(x);
  };
  walk(op);
  return out;
}
registry.commitHooks.push(({ doc, kind, op }) => {
  if (!apiListeners.size || !host) return;
  const space = doc === host.modelDoc ? 'model' : 'layout';
  const ev = Object.freeze({ kind, label: op?.label ?? '', space, ...opUidSummary(op, kind), cmd: op?.hooks?.journal?.cmd ?? null });
  for (const cb of [...apiListeners]) { try { cb(ev); } catch (err) { console.warn('API onChange dinleyicisi hatası', err); } }
});
let apiObj = null;
/** Sürümlü dar API (v1): düz veri alır / verir; tüm düzenlemeler UID ile ve tek geri alma adımı olarak yapılır */
export function getApi() {
  if (apiObj) return apiObj;
  const curDoc = () => { const d = host?.doc; if (!d) throw new Error(t('VoltCAD API: belge hazır değil')); return d; };
  const vars = (d) => makeVarAdapter(d, registry.sysvars, setSysvar);
  const run = (ops, opts = {}) => {
    const d = curDoc();
    return opsApply(d, ops, { ...opts, vars: vars(d), currentLayer: host?.editor?.currentLayer, cmd: opts.cmd || 'API' });
  };
  apiObj = Object.freeze({
    apiVersion: API_VERSION,
    query: (filter = {}) => queryEntities(curDoc(), filter),
    entget: (uid) => entityByUid(curDoc(), uid),
    entmod: (uid, patch, opts = {}) => run([{ op: 'mod', uid, patch }], { label: t('API: nesne değiştir'), ...opts }),
    applyOps: (ops, opts = {}) => run(ops, opts),
    getvar: (name) => vars(curDoc()).get(name),
    setvar: (name, value) => {
      const d = curDoc(), v = vars(d);
      if (!v.has(name)) throw new Error(t('Bilinmeyen sistem değişkeni: {name}', { name }));
      const r = v.set(String(name).toUpperCase(), v.normalize(name, value));
      d.emit('change');
      return r;
    },
    onChange: (cb) => { if (typeof cb !== 'function') throw new Error(t('onChange bir işlev bekler')); apiListeners.add(cb); return () => apiListeners.delete(cb); },
  });
  return apiObj;
}
// ---- d2/constraints2 ----
//   registerConstraintTool((ed, type) => tool | null)   GH/GV/GPA… ('gc:<TÜR>' komutları) için etkileşimli araç; null: yerleşik araç (editor.js)
//   registerConstraintOverlay((ctx, r, ed) => boolean)  kısıt simgelerini çizer (renkli teşhis); true: yerleşik çizim atlanır
registry.constraintTool = null;
registry.constraintOverlay = null;
export function registerConstraintTool(fn) { registry.constraintTool = fn; }
export function registerConstraintOverlay(fn) { registry.constraintOverlay = fn; }
// ---- d2/hatchless ----
//   registerEntityTess('REGION', (e, api) => void)   geometry.js tess: yerleşik çizimi olmayan türün ilkelleri;
//       api = {pl(pts, closed, curve, m?), fill(rings, m?, extra?), m, ctx, out} (m: _xf dahil matris)
//   registerExploder('REGION', (doc, e) => entity[] | null)   modify.js explodeEntity (X / EXPLODE): türe özel parçalama
registry.entityTess = registry.entityTess || {};
registry.exploders = registry.exploders || {};
export function registerEntityTess(type, fn) { registry.entityTess[String(type).toUpperCase()] = fn; }
export function registerExploder(type, fn) { registry.exploders[String(type).toUpperCase()] = fn; }
// ---- d2/hatch2 ----
// Tarama (src/ext/hatch2.js) için kancalar:
//   registerTxHook({before?: (doc, changes) => void, after?: (doc, changes) => change[]|void})
//       document.commit: before — UID damgasından önce (changes yerinde düzenlenebilir: ör. kopyalanan ilişkili tarama;
//       'veto' döndürürse işlem hiç yapılmaz, nesne dışı durum hooks.undo ile geri çevrilir);
//       after — değişiklikler uygulanıp kısıtlar çözüldükten sonra; dönen [{id, before, after}] aynı geri alma adımına eklenir
//       (ilişkili taramanın sınırı değişince yeniden kurulması). Hatalı kanca yok sayılır.
//   registerHatchBuilder((ed, {paths, ids, rings, res}) => entity[] | null)
//       HATCH aracı: iletişim kutusu sonucundan tarama varlık(lar)ı kurar (null: yerleşik makeHatch kullanılır).
//       rings[i].seed: o halkanın iç noktası (tıklanan nokta)
//   registerHatchBoundaryFilter((e) => boolean)   HATCH aracında "kapalı nesne seç" için ek nesne türleri (ELLIPSE, SPLINE…)
registry.txHooks = [];
registry.hatchBuilder = null;
registry.hatchBoundaryOk = null;
export function registerTxHook(h) { registry.txHooks.push(h); }
export function registerHatchBuilder(fn) { registry.hatchBuilder = fn; }
export function registerHatchBoundaryFilter(fn) { registry.hatchBoundaryOk = fn; }
// ---- d2/pdfimport2 ----
// registerFileImporter('pdf', async (name, buffer, ctx) => void)   uzantıya göre dosya içe aktarıcı. main.js openAny
//   DWG/DXF/VCAD/resim/LSP/DCL/SCR/CSV dışındaki uzantılarda yerleşik içe aktarmadan önce bunu çağırır.
//   ctx = {path, ensureDrawing(), busy(on, text)}. Kayıtlı değilse eski yol çalışır (ör. main.js importPdfFile).
registry.fileImporters = registry.fileImporters || {};
export function registerFileImporter(ext, fn) { registry.fileImporters[String(ext).toLowerCase()] = fn; }
// ---- d2/xref ----
//   registerBlockWriteHook((b, name, doc) => ({flags?, path?, noEntities?}) | null)
//       DXF 2004 BLOCK yazımı: blok bayrağı (70), dış referans yolu (1) ve içeriksiz yazım (dış referans blokları)
//   registerPrimFilter((e, prims, doc) => prims | undefined)
//       doc._build sonrası nesnenin çizim ilkellerini değiştirir (ör. XCLIP kırpması); yeni dizi dönerse yerine konur
registry.blockWriteHooks = [];
//   writeView: (doc, run) => run()   DXF / DWG yazılırken çizimin geçici görünümü (r6-blok: açık BEDIT oturumu kaydedilmiş gibi yazılır)
registry.writeView = null;
registry.primFilters = [];
//   registerDxfPrepare((doc) => geriAl)
//       DXF 2004 yazımından hemen önce belgeye geçici kayıt ekler; dönen işlev yazım bitince (hata olsa da) çağrılır
registry.dxfPrepares = [];
//   registerExtraBlocks((doc) => [blok adı])   hiç eklemesi olmasa da DXF'e yazılacak bloklar
registry.extraBlocks = [];
export function registerExtraBlocks(fn) { registry.extraBlocks.push(fn); }
export function registerDxfPrepare(fn) { registry.dxfPrepares.push(fn); }
export function registerBlockWriteHook(fn) { registry.blockWriteHooks.push(fn); }
export function registerPrimFilter(fn) { registry.primFilters.push(fn); }
/** Kayıtlı kancalardan ilk dolu yanıt (hatalı kanca yok sayılır) */
export function blockWriteInfo(b, name, doc) {
  for (const fn of registry.blockWriteHooks) { try { const r = fn(b, name, doc); if (r) return r; } catch (err) { console.warn('Blok yazım kancası', err); } }
  return null;
}
// ---- d2x/legacy ----
//   registerBoqSection((doc, {project}?) => ({rows, notes?, skipBlocks?}))
//       METRAJ (boq.js) ve MALIYET (boqcost.js) aynı satırları alır; satır: {grp, item, qty, unit, note?, cat? (maliyet kategorisi, Türkçe), info? (yalnız metraj)}
//       project: çizimin kendi pano projesi (eski sürüm); verilmezse açık proje
//       metraj (boq.js projectBoq) ek satırları; skipBlocks: genel "Semboller / bloklar" sayımından çıkarılacak blok adları
registry.boqSections = registry.boqSections || [];
export function registerBoqSection(fn) { registry.boqSections.push(fn); }
//   registerHarmonicSource((doc) => [{key, label, I1?, Irms?, THDi, THDi3n?, TDD?, IN?, K?, lossFactor?, spectrum?}])
//       harmonik (THDi) sonuçlarını sonraki modüllere (N kesiti, kayıplar, VFD yükü) açar; çıkış fonksiyonu döndürür
//       {key, label, THDi: null, incomplete: true}: girdisi eksik satır — ilgili olabilecek denetim "uygun" sayılmamalı
//   getHarmonics(doc?) → tüm kaynakların profilleri ({source} alanı eklenir; hatalı kaynak yok sayılır)
//   getHarmonicThdi(key = 'bus', doc?) → ilk eşleşen profilin THDi'si [%] ya da null
registry.harmonicSources = registry.harmonicSources || [];
export function registerHarmonicSource(fn, name = 'harmonics') {
  const ent = { fn, name };
  registry.harmonicSources.push(ent);
  return () => { const i = registry.harmonicSources.indexOf(ent); if (i >= 0) registry.harmonicSources.splice(i, 1); };
}
export function getHarmonics(doc = srcDoc()) {
  const out = [];
  for (const { fn, name } of registry.harmonicSources) {
    try { for (const p of fn(doc) || []) if (p && (Number.isFinite(p.THDi) || p.incomplete)) out.push({ source: name, ...p }); } catch (err) { console.warn('Harmonik kaynağı', err); }
  }
  return out;
}
export function getHarmonicThdi(key = 'bus', doc = srcDoc()) {
  const p = getHarmonics(doc).find((x) => x.key === key);
  return p ? p.THDi : null;
}
// ---- d2x/losses ----
//   registerLossLoadSource(({list, res, source}) => {label, currentOf?(kind, pn, row), transformerKVA?} | null)
//       Kayıp raporu (KAYIPRAPOR, src/ext/losses.js) için yük akımı kaynağı. Kayıtlı ve dolu yanıt veren ilk kaynak
//       kullanılır; yoksa devre Ib'leri (panel.js) esas alınır. Yük akışı (Dalga 2c-5) burada kayıt olur.
//       currentOf: kind 'circuit' (row: devre satırı) → A ya da [I1, I2, I3(, IN)]; kind 'feeder' (row: null) → pano girişi
//       faz akımları [I1, I2, I3(, IN)] ya da tek değer; null → Ib yedeği. transformerKVA: trafo yükü [kVA].
registry.lossLoadSources = registry.lossLoadSources || [];
export function registerLossLoadSource(fn) { registry.lossLoadSources.push(fn); return () => { const i = registry.lossLoadSources.indexOf(fn); if (i >= 0) registry.lossLoadSources.splice(i, 1); }; }
/** İlk dolu yük kaynağı yanıtı (hatalı kaynak yok sayılır) */
export function lossLoadSource(ctx) {
  for (const fn of registry.lossLoadSources) { try { const r = fn(ctx); if (r) return r; } catch (err) { console.warn('Kayıp yük kaynağı', err); } }
  return null;
}
// ---- d2x/maint ----
// Bakım faktörü yardımcısı (CIE 97 yöntemi, src/ext/maint.js kaydeder):
//   registerMfAssist((input, ctx, onPick) => HTMLElement)  MF giriş alanını "hesapla" düğmesiyle sarar.
//     ctx: {source, k?: () => oda indeksi, ring?, toM?, hm?: () => m}; onPick(MF) seçilen tasarım MF'sini alana yazar.
//   mfAssist(input, ctx, onPick)  kayıt yoksa (ya da hata olursa) alanı aynen döndürür — eski davranış korunur.
registry.mfAssist = null;
export function registerMfAssist(fn) { registry.mfAssist = fn; }
export function mfAssist(input, ctx, onPick) {
  if (!registry.mfAssist) return input;
  try { return registry.mfAssist(input, ctx || {}, onPick) || input; } catch (err) { console.warn('MF yardımcısı hatası', err); return input; }
}
// ---- d2x/actrec ----
// Makro kaydedici ve sistem değişkenleri (src/ext/actrec.js, src/actrec.js, src/sysvars.js). Ayrıntı: docs/features/actrec.md
//   registerScriptHook({pre?: (raw, eng) => boolean|Promise<boolean>, fallback?: (raw, eng) => boolean|Promise<boolean>})
//       Komut motoru (cmdengine.js exec, .scr / (command …)): pre — her komuttan önce (true: işlendi, yerleşik yol atlanır);
//       fallback — motorun ve LISP c:KOMUT'larının tanımadığı komutta (true: işlendi; yoksa "bilinmeyen komut" hatası).
//       eng: CommandEngine (eng.next(), eng.selection(), eng.point() ile sıradaki belirteçleri tüketir).
//   registerDxfHeaderHook((doc) => [['$AD', [[kod, değer], …]], …])
//       DXF 2004 yazımında başlık değişkenleri (şablonda olan $AD kayıtlarının değeri değiştirilir; ör. $USERI1)
registry.scriptHooks = registry.scriptHooks || [];
registry.dxfHeaderHooks = registry.dxfHeaderHooks || [];
export function registerScriptHook(h) { registry.scriptHooks.push(h); return () => { const i = registry.scriptHooks.indexOf(h); if (i >= 0) registry.scriptHooks.splice(i, 1); }; }
// Ölçü stili başvurusu (src/ext/dimstyle.js): DXF 2004 yazıcısı yerel ölçünün 3 grubuna yazılacak stil adını sorar.
//   registerDimStyleRef((e, w) => ({name, xd: [[kod, değer], …]}) | null)   xd: stilden farklar (ACAD "DSTYLE" XDATA'sı)
//   null → yazıcının içerik anahtarlı VOLTCAD_n kaydı. Dönen adın DIMSTYLE kaydını kancayı kuran eklenti yazar.
registry.dimStyleRef = registry.dimStyleRef || null;
export function registerDimStyleRef(fn) { registry.dimStyleRef = fn; }
export function registerDxfHeaderHook(fn) { registry.dxfHeaderHooks.push(fn); }
// ---- d2x/pluginhost ----
// Çalışma anında eklenti yükleme ve SECURELOAD (src/plugin-host.js, src/ext/pluginhost.js; docs/features/pluginhost.md)
//   registerLispAutoloadGuard(async (name, code) => boolean)
//       main.js açılışta LISP kütüphanesindeki "otomatik yükle" dosyalarını yüklemeden önce sorar; bir koruyucu false dönerse
//       (ya da hata verirse) dosya yüklenmez. Koruyucu yoksa eski davranış (hepsi yüklenir).
registry.lispAutoloadGuards = [];
export function registerLispAutoloadGuard(fn) { registry.lispAutoloadGuards.push(fn); }
/** Otomatik yüklenecek LISP dosyasına izin var mı (tüm koruyucular onaylamalı; hatalı koruyucu = izin yok) */
export async function lispAutoloadAllowed(name, code) {
  for (const fn of registry.lispAutoloadGuards) {
    try { if (!(await fn(name, code))) return false; } catch (err) { console.warn('LISP otomatik yükleme koruyucusu', err); return false; }
  }
  return true;
}
registry.lispAutoloadAllowed = lispAutoloadAllowed; // main.js EXT.lispAutoloadAllowed(...) olarak çağırır
// ---- d2y/loadflow ----
// Yük akışı (src/net/loadflow.js, src/ext/loadflow.js YUKAKISI; docs/features/loadflow.md)
//   registerLoadFlowProvider((opts) => sonuç | null)
//       Yük akışı sonucunu sonraki birimlere (boyutlandırma, ağ şeması etiketleri) açar; çıkış fonksiyonu döndürür.
//       opts: {mode?: işletme modu kimliği, settings?: ayar yaması}. Sonuç: runLoadFlow çıktısı ({S, R, mode, settings, issues…}).
//   loadFlowResult(opts?) → ilk dolu sağlayıcı yanıtı ya da null (hatalı sağlayıcı yok sayılır)
registry.loadFlowProviders = registry.loadFlowProviders || [];
export function registerLoadFlowProvider(fn) { registry.loadFlowProviders.push(fn); return () => { const i = registry.loadFlowProviders.indexOf(fn); if (i >= 0) registry.loadFlowProviders.splice(i, 1); }; }
export function loadFlowResult(opts = {}) {
  for (const fn of registry.loadFlowProviders) { try { const r = fn(opts); if (r) return r; } catch (err) { console.warn('Yük akışı sağlayıcısı', err); } }
  return null;
}
// ---- d2y/sc2 ----
// Çok kaynaklı kısa devre sonuçları (IEC 60909-0; src/net/shortcircuit.js, src/ext/sc2.js; docs/features/sc2.md)
//   registerShortCircuitSource((ctx) => R | null)   ctx = {doc}; R = scAnalyze çıktısı {settings, modes, perMode, buses[],
//       circuits[], sources[], issues[]} (bara / devre satırlarında Ik3max, Ik1min … ve belirleyici mod). Çıkış işlevi döndürür.
//   getShortCircuit(ctx?) → ilk dolu yanıt ya da null (hatalı kaynak yok sayılır). Boyutlandırma (2c-8) Ikmax/Ikmin'i buradan alır.
registry.shortCircuitSources = registry.shortCircuitSources || [];
export function registerShortCircuitSource(fn) { registry.shortCircuitSources.push(fn); return () => { const i = registry.shortCircuitSources.indexOf(fn); if (i >= 0) registry.shortCircuitSources.splice(i, 1); }; }
export function getShortCircuit(ctx = {}) {
  for (const fn of registry.shortCircuitSources) { try { const r = fn({ doc: srcDoc(), ...ctx }); if (r) return r; } catch (err) { console.warn('Kısa devre kaynağı', err); } }
  return null;
}
// ---- d2y/reports ----
// Rapor motoru (src/reports.js, src/ext/reports.js; docs/features/reports.md) için veri kaynağı kaydı:
//   registerReportSource('terminals', {label, fields?: [{key, label}], rows: (ctx) => object[], note?})
//       .vform şablonundaki "source" adıyla eşleşen satır üreticisi. ctx = {doc, data, project, catalog(id), revisions, now}.
//       Aynı adla kayıt yerleşik kaynağı (devices, bom, pages, toc, panels, revisions, terminals, cables) gölgeler.
//       Klemens planı ve kablo listesi (2c-11) bu kancayla bağlanır. Çıkış fonksiyonu döndürür.
registry.reportSources = registry.reportSources || {};
export function registerReportSource(key, spec) {
  const k = String(key);
  registry.reportSources[k] = spec;
  return () => { if (registry.reportSources[k] === spec) delete registry.reportSources[k]; };
}
// ---- d2y/lightviz ----
// Aydınlatma hesap sonucu yayını (görselleştirme: src/ext/lightviz.js; ayrıntı: docs/features/lightviz.md)
//   registerLightResultHook((res) => void) → kaydı kaldıran işlev
//       Bir aydınlık düzeyi ızgarası hesaplandığında (FOTOMETRİ "Hesapla"; ileride diğer hesap birimleri) çağrılır.
//       res = {source, name, field (gridField + değerler; hesap çerçevesinde, çizim birimi), stats {Emin, Eavg, Emax, U0, g2},
//              toM, wp [m], ua (UCS dönüşü, rad: çizim = rotate(ua) · hesap çerçevesi), measure, MF, ring, scene (illum.js
//              prepareScene; metre), instances}. Hatalı kanca yok sayılır.
//   publishLightResult(res)   hesap modülleri çağırır
registry.lightResultHooks = registry.lightResultHooks || [];
export function registerLightResultHook(fn) { registry.lightResultHooks.push(fn); return () => { const i = registry.lightResultHooks.indexOf(fn); if (i >= 0) registry.lightResultHooks.splice(i, 1); }; }
export function publishLightResult(res) {
  for (const fn of registry.lightResultHooks) { try { fn(res); } catch (err) { console.warn('Aydınlatma sonucu kancası', err); } }
}
// ---- d2y/ugr ----
// UGR (src/light/glare.js, src/ext/ugr.js; docs/features/ugr.md) arka plan parıltısı kaynağı:
//   registerUgrBackground(({scene, eye, room, rho}) => ({Eind, label?}) | null)
//       UGRNOKTA, gözlemci gözündeki dolaylı aydınlık düzeyini [lx] önce kayıtlı kaynaklardan ister (ör. radyozite final gather);
//       dolu yanıt yoksa kutu oda karşılıklı yansıma yaklaşımı ("yaklaşık") kullanılır. Lb = Eind / π.
registry.ugrBackgrounds = registry.ugrBackgrounds || [];
export function registerUgrBackground(fn) { registry.ugrBackgrounds.push(fn); return () => { const i = registry.ugrBackgrounds.indexOf(fn); if (i >= 0) registry.ugrBackgrounds.splice(i, 1); }; }
/** İlk dolu yanıt (Eind > 0); hatalı kaynak yok sayılır */
export function ugrBackground(ctx) {
  for (const fn of registry.ugrBackgrounds) { try { const r = fn(ctx); if (r && r.Eind > 0) return r; } catch (err) { console.warn('UGR arka plan kaynağı', err); } }
  return null;
}
// ---- d2z/room ----
// Oda modeli (src/light/room.js, src/ext/room.js ODA; docs/features/room.md) sonraki birimlere (radyozite L9, gün ışığı,
// UGR arka planı) açılır:
//   registerRoomProvider((ctx) => Room[] | null)   ctx = {doc}; Room: buildRoom çıktısı (metre). Çıkış işlevi döndürür.
//   getRooms(ctx?) → tüm sağlayıcıların odaları (hatalı sağlayıcı yok sayılır)
registry.roomProviders = registry.roomProviders || [];
export function registerRoomProvider(fn) { registry.roomProviders.push(fn); return () => { const i = registry.roomProviders.indexOf(fn); if (i >= 0) registry.roomProviders.splice(i, 1); }; }
export function getRooms(ctx = {}) {
  const out = [];
  for (const fn of registry.roomProviders) { try { for (const r of fn({ doc: srcDoc(), ...ctx }) || []) if (r) out.push(r); } catch (err) { console.warn('Oda sağlayıcısı', err); } }
  return out;
}
// ---- d2z/lightreport ----
// Aydınlatma tasarım raporu (AYDRAPOR; src/light/lightreport.js, src/ext/lightreport.js; docs/features/lightreport.md):
//   registerLightReportPart({key, label, engine?: 'indirect', assume?: (ctx) => string[], render?: (D, ctx) => void})
//       Rapora eklenti katkısı: engine 'indirect' → "kullanılan motor" dolaylı bileşen yaklaşımı olarak yazılır (ör. radyozite);
//       assume → kabuller listesine satırlar; render → ayrı rapor sayfası (D: PdfDoc, ctx: {model, fmt, mark}). Çıkış fonksiyonu döndürür.
//   registerLightEnergySource((ctx) => ({rows: [{name, area, P, LPD?, LENI?, limit?, limitLabel?, ok?}], label?, note?}) | null)
//       Enerji sayfası kaynağı (ör. LENI birimi). İlk dolu yanıt kullanılır; yoksa rapor LPD'yi kendisi hesaplar.
registry.lightReportParts = registry.lightReportParts || [];
registry.lightEnergySources = registry.lightEnergySources || [];
export function registerLightReportPart(part) {
  if (!part || typeof part !== 'object') return () => {};
  registry.lightReportParts.push(part);
  return () => { const i = registry.lightReportParts.indexOf(part); if (i >= 0) registry.lightReportParts.splice(i, 1); };
}
export function registerLightEnergySource(fn) { registry.lightEnergySources.push(fn); return () => { const i = registry.lightEnergySources.indexOf(fn); if (i >= 0) registry.lightEnergySources.splice(i, 1); }; }
/** İlk dolu enerji yanıtı (rows dizisi dolu); hatalı kaynak yok sayılır */
export function lightEnergy(ctx = {}) {
  for (const fn of registry.lightEnergySources) { try { const r = fn(ctx); if (r && Array.isArray(r.rows) && r.rows.length) return r; } catch (err) { console.warn('Aydınlatma enerji kaynağı', err); } }
  return null;
}
// ---- d2z/demand ----
// Talep katsayısı ve yük özeti (src/demand.js, src/ext/demand.js TALEP; docs/features/demand.md)
//   registerDemandSummarySource((ctx) => özet | null)   ctx = {list?, res?}; özet = loadSummary çıktısı {panels[], building, byClass[]}
//       (pano ve bina kurulu/talep kW, kVA, akım; profil adı ve sınıf açılımı). Sonraki birimler (hak ediş, GES bağlantısı, raporlar)
//       bina talebini buradan alır. Çıkış işlevi döndürür.
//   getDemandSummary(ctx?) → ilk dolu yanıt ya da null (hatalı kaynak yok sayılır)
registry.demandSummarySources = registry.demandSummarySources || [];
export function registerDemandSummarySource(fn) { registry.demandSummarySources.push(fn); return () => { const i = registry.demandSummarySources.indexOf(fn); if (i >= 0) registry.demandSummarySources.splice(i, 1); }; }
export function getDemandSummary(ctx = {}) {
  for (const fn of registry.demandSummarySources) { try { const r = fn(ctx); if (r) return r; } catch (err) { console.warn('Talep özeti kaynağı', err); } }
  return null;
}
// ---- d2v/harmflow ----
// Ağ çapında harmonik yük akışı (src/net/harmflow.js, src/ext/harmflow.js HARMONIKAG; docs/features/harmflow.md)
//   registerHarmFlowProvider((opts) => çalışma | null)   opts = {mode?, settings?}; çalışma = runHarmonicStudy çıktısı
//       {settings, mode, buses[] (THDv, Vh %), branches[] (I1, Ih[], THDi, K, IN), caps[] (görev), pcc, emission, scan, issues}.
//       Sonraki birimler (N kesiti, kayıplar, OG koruma, filtre boyutlandırma) dal / bara harmonik sonuçlarını buradan alır.
//   harmFlowResult(opts?) → ilk dolu sağlayıcı yanıtı ya da null (hatalı sağlayıcı yok sayılır)
registry.harmFlowProviders = registry.harmFlowProviders || [];
export function registerHarmFlowProvider(fn) { registry.harmFlowProviders.push(fn); return () => { const i = registry.harmFlowProviders.indexOf(fn); if (i >= 0) registry.harmFlowProviders.splice(i, 1); }; }
export function harmFlowResult(opts = {}) {
  for (const fn of registry.harmFlowProviders) { try { const r = fn(opts); if (r) return r; } catch (err) { console.warn('Harmonik ağ sağlayıcısı', err); } }
  return null;
}
// ---- d2v/motorstart ----
// Statik motor kalkışı (src/net/motorstart.js, src/ext/motorstart.js MOTORKALKIS; docs/features/motorstart.md)
//   registerMotorStartProvider((opts) => sonuç | null)
//       Motor kalkışı etüdünü sonraki birimlere (flicker, jeneratör boyutlandırma, raporlar) açar; çıkış işlevi döndürür.
//       opts: {mode?: işletme modu kimliği, settings?: ayar yaması}. Sonuç: runMotorStart çıktısı ({motors, cases, sequence, issues…}).
//   motorStartResult(opts?) → ilk dolu sağlayıcı yanıtı ya da null (hatalı sağlayıcı yok sayılır)
registry.motorStartProviders = registry.motorStartProviders || [];
export function registerMotorStartProvider(fn) { registry.motorStartProviders.push(fn); return () => { const i = registry.motorStartProviders.indexOf(fn); if (i >= 0) registry.motorStartProviders.splice(i, 1); }; }
export function motorStartResult(opts = {}) {
  for (const fn of registry.motorStartProviders) { try { const r = fn(opts); if (r) return r; } catch (err) { console.warn('Motor kalkışı sağlayıcısı', err); } }
  return null;
}
// ---- d2v/radiosity ----
// Dolaylı bileşen (radyozite; src/light/radiosity.js, src/ext/radiosity.js RADYOZITE; docs/features/radiosity.md):
//   registerIndirectSource((ctx) => ({values: Float64Array, engine?: 'radiosity', label?}) | null) → çıkış işlevi
//       ctx = {doc, surface (CalcSurface, metre), grid (calcsurf surfaceGrid çıktısı), measure (illum.measureSpec), scene}
//       YUZEYHESAP "dolaylı bileşen" seçiliyken her hesap yüzeyi için çağrılır; values ızgara noktası başına E_ind [lx]'tir ve
//       doğrudan değerlere eklenir (Etoplam = Edir + Eind). Yanıt yoksa yalnız doğrudan bileşen kalır.
//   indirectFor(ctx) → ilk dolu yanıt (values dizisi) ya da null (hatalı kaynak yok sayılır)
registry.indirectSources = registry.indirectSources || [];
export function registerIndirectSource(fn) { registry.indirectSources.push(fn); return () => { const i = registry.indirectSources.indexOf(fn); if (i >= 0) registry.indirectSources.splice(i, 1); }; }
export function indirectFor(ctx = {}) {
  for (const fn of registry.indirectSources) { try { const r = fn(ctx); if (r && r.values && r.values.length) return r; } catch (err) { console.warn('Dolaylı bileşen kaynağı', err); } }
  return null;
}
// ---- d2v/gridconn ----
// GES / BESS bağlantı ön değerlendirmesi (src/net/dergen.js, src/ext/gridconn.js GESBAGLANTI; docs/features/gridconn.md)
//   registerGridConnSource((ctx) => A | null)   ctx = {doc, settings?: ayar yaması}; A = assessDg çıktısı {pcc, buses[], dg[],
//       reverse, sc, protection[], export, checks[], issues[]} (gerilim yükselmesi, ters güç, evirici Ik katkısı, kural kümesi
//       denetimleri). Sonraki birimler (TR proje dosyası, raporlar) bağlantı sonucunu buradan alır. Çıkış işlevi döndürür.
//   gridConnResult(ctx?) → ilk dolu yanıt ya da null (hatalı kaynak yok sayılır)
registry.gridConnSources = registry.gridConnSources || [];
export function registerGridConnSource(fn) { registry.gridConnSources.push(fn); return () => { const i = registry.gridConnSources.indexOf(fn); if (i >= 0) registry.gridConnSources.splice(i, 1); }; }
export function gridConnResult(ctx = {}) {
  for (const fn of registry.gridConnSources) { try { const r = fn({ doc: srcDoc(), ...ctx }); if (r) return r; } catch (err) { console.warn('GES bağlantı kaynağı', err); } }
  return null;
}
// ---- d3a/bvhcommon ----
// Ortak BVH ışın sorgu hizmeti (src/geom/bvh.js, src/geom/bvhservice.js, işçi src/geom/bvhworker.js; src/ext/bvhcommon.js;
// docs/features/bvhcommon.md). Çakışma, FV yakın gölge, kesit / FLATSHOT, IFC kat kesiti gibi birimler aynı işçiyi paylaşır.
//   registerBvhService(factory)  factory() → createBvhClient() benzeri istemci {build, load, raycast, closest, plane, stats,
//       drop, keys, terminate, mode}; çıkış işlevi döndürür. src/ext/bvhcommon.js varsayılan (tek örnek) istemciyi kaydeder.
//   bvhService() → ilk dolu yanıt ya da null (hatalı fabrika yok sayılır). Saf hesap için doğrudan src/geom/bvh.js kullanılır.
registry.bvhServices = registry.bvhServices || [];
export function registerBvhService(fn) { registry.bvhServices.push(fn); return () => { const i = registry.bvhServices.indexOf(fn); if (i >= 0) registry.bvhServices.splice(i, 1); }; }
export function bvhService() {
  for (const fn of registry.bvhServices) { try { const s = fn(); if (s) return s; } catch (err) { console.warn('BVH hizmeti', err); } }
  return null;
}
// ---- d3a/kernel3d ----
// 3B geometri sağlayıcısı (src/view3d.js collect3D içinde; docs/features/kernel3d.md). registerView3DAddon'dan farkı: o,
// görüntüleyici sahnesine nesne ekler ve collect3D'ye girmez; bu ise collect3D'ye üçgen/kenar verir, böylece görsel stiller,
// Z kesit düzlemi, 3B ölçüm (köşe yakalama) ve 3B dışa aktarma (export3d.js) sağlayıcı geometrisini de görür.
//   registerView3dProvider({entity?, scene?}) → çıkış işlevi (kaydı kaldırır)
//     entity(e, api) → true: nesne sağlayıcıca çizildi (yerleşik çizim atlanır). Model ve blok içi (INSERT) her nesne için;
//         api = {tri(col, a, b, c), quad(col, a, b, c, d), edge(col, p, q), seg(col, p, q),
//                triArray(col, [x,y,z ×3 …], solid?) (toplu üçgen; solid: tek katının tamamı, iç kabukları boşluktur), m (2B afin; blok dönüşümü),
//                zOff, col (çözülmüş renk), layer, depth, doc, colorOf, stats}  (noktalar [x, y, z] WCS)
//     scene(api) → model gezildikten sonra bir kez: nesneye bağlı olmayan geometri (ör. tava ağı, IFC); api.m/zOff/col yok
//   Hatalı sağlayıcı yok sayılır (uyarı yazılır).
registry.view3dProviders = registry.view3dProviders || [];
export function registerView3dProvider(p) {
  const pv = typeof p === 'function' ? { scene: p } : p;
  if (!pv || (typeof pv.entity !== 'function' && typeof pv.scene !== 'function')) throw new Error(t('registerView3dProvider: entity ya da scene işlevi gerekli'));
  registry.view3dProviders.push(pv);
  return () => { const i = registry.view3dProviders.indexOf(pv); if (i >= 0) registry.view3dProviders.splice(i, 1); };
}
// ---- d3a/unbal1 ----
// Dengesiz 3 faz yük akışı, aşama 1 (src/net/unbal.js, src/net/linecalc.js, src/net/unbalrun.js; src/ext/unbal.js DENGESIZAKIS;
// docs/features/unbal1.md)
//   registerUnbalProvider((opts) => U | null)   opts = {mode?, settings?}; U = runUnbalanced çıktısı {S: {nodes (Ua/Ub/Uc, VUF, V0/V1/V2),
//       branches (Ia/Ib/Ic, IN), loads, source, totals}, issues, converged, mode}. Sonraki birimler (AG tasarım sihirbazı, raporlar)
//       faz gerilimi / nötr akımı / dengesizlik sonucunu buradan alır. Çıkış işlevi döndürür.
//   unbalResult(opts?) → ilk dolu yanıt ya da null (hatalı sağlayıcı yok sayılır)
registry.unbalProviders = registry.unbalProviders || [];
export function registerUnbalProvider(fn) { registry.unbalProviders.push(fn); return () => { const i = registry.unbalProviders.indexOf(fn); if (i >= 0) registry.unbalProviders.splice(i, 1); }; }
export function unbalResult(opts = {}) {
  for (const fn of registry.unbalProviders) { try { const r = fn(opts); if (r) return r; } catch (err) { console.warn('Dengesiz akış sağlayıcısı', err); } }
  return null;
}
// ---- d3a/pvweather ----
// İklim verisi (src/pv/weather.js, decomp.js, transpose.js, horizon.js, iam.js; src/ext/pvweather.js IKLIMVERISI;
// docs/features/pvweather.md). Verim motoru (pvyield) ve gün ışığı simülasyonu iklim serisini buradan alır:
//   registerWeatherSource((ctx) => W | null) → çıkış işlevi. W = {weather (parseWeather çıktısı: t, ghi, dni, dhi, tAir, ws …),
//       horizon (ufuk profili {az[], el[]} | null), site: {lat, lon, tz, elev}, id, name}. ctx = {doc, id?: kayıt kimliği}
//   getWeather(ctx?) → ilk dolu yanıt ya da null (hatalı kaynak yok sayılır)
registry.weatherSources = registry.weatherSources || [];
export function registerWeatherSource(fn) { registry.weatherSources.push(fn); return () => { const i = registry.weatherSources.indexOf(fn); if (i >= 0) registry.weatherSources.splice(i, 1); }; }
export function getWeather(ctx = {}) {
  for (const fn of registry.weatherSources) { try { const r = fn({ doc: srcDoc(), ...ctx }); if (r && r.weather) return r; } catch (err) { console.warn('İklim verisi kaynağı', err); } }
  return null;
}
// ---- d3a/formula ----
// Formül motoru (src/formula/*.js, src/ext/formula.js FORMUL; docs/features/formula.md)
//   registerFormulaFunction({en, tr?, aliases?, min?, max?, fn(args, ctx)}) → çıkış işlevi
//       Izgara formüllerine (VERITABLO) ve FORMUL komutuna ek işlev tanımlar. Ad çakışmasını önlemek için 'VC.' ya da
//       eklenti önekiyle adlandırın (ör. 'VC.KESIT'); yerleşik Excel adları ezilmez (ek tablo önce aranır, bu yüzden aynı
//       ad verilirse yerleşiği gölgeler — yapmayın). args: değerlendirilmiş bağımsız değişkenler (aralıklar Arr; tek
//       değer için ctx.scalar(v)); ctx.host = uygulama; hata için src/formula/values.js ERR.* döndürün.
//       Bu işlevler XLSX'e formül olarak YAZILMAZ (Excel tanımaz); hücrenin değeri yazılır.
//   formulaFunctionDefs() → kayıtlı ek işlev tanımları (kopya)
registry.formulaFunctions = registry.formulaFunctions || [];
registry.formulaFunctionListeners = registry.formulaFunctionListeners || [];
export function registerFormulaFunction(def) {
  if (!def || !def.en || typeof def.fn !== 'function') throw new Error('registerFormulaFunction: {en, fn} gerekli');
  registry.formulaFunctions.push(def);
  for (const fn of registry.formulaFunctionListeners) { try { fn(def, false); } catch (err) { console.warn('Formül işlevi dinleyicisi', err); } }
  return () => {
    const i = registry.formulaFunctions.indexOf(def);
    if (i < 0) return;
    registry.formulaFunctions.splice(i, 1);
    for (const fn of registry.formulaFunctionListeners) { try { fn(def, true); } catch (err) { console.warn('Formül işlevi dinleyicisi', err); } }
  };
}
export function formulaFunctionDefs() { return registry.formulaFunctions.slice(); }
// ---- d3b/annot ----
// İlişkisel ölçü + yerel MLEADER (src/dimassoc.js, src/mleader.js, src/ext/annot.js; docs/features/annot.md)
//   registerNoteBuilder((ed, {tip, elbow, text, height, props}) => entity[] | null)
//       NOT / NOTE / QLEADER aracı (editor.js): yazı alındıktan sonra varlıkları kurar (ör. yerel MLEADER). null ya da boş
//       dizi → yerleşik polyline + ok + yazı kullanılır (eski davranış).
//   registerMLeaderWriter((e, owner, w) => boolean)
//       DXF 2004 yazımında MULTILEADER/MLEADER (dxf2004.js, eklenti yazıcılarından sonra, çekirdek LEADER+MTEXT patlatmasından
//       önce): true → yazıldı (ör. VoltCAD yerel MLEADER'ı: varsayılan LEADER+MTEXT/INSERT, isteğe bağlı yerel MULTILEADER)
registry.noteBuilder = null;
registry.mleaderWriter = null;
export function registerNoteBuilder(fn) { registry.noteBuilder = typeof fn === 'function' ? fn : null; }
export function registerMLeaderWriter(fn) { registry.mleaderWriter = typeof fn === 'function' ? fn : null; }
// ---- d3b/ifcin ----
// IFC içe aktarma (src/ifc/*.js, src/ext/ifc.js IFCAL / IFCKAT; docs/features/ifcin.md). Belgedeki IFC referans modellerini
// sonraki birimlere (IFC4 dışa aktarma, çakışma denetimi, federasyon) açar:
//   registerIfcSource((ctx) => Model[] | null)   ctx = {doc}; Model = {id, name, summary (katlar, mahaller, kapı/pencere zarfları,
//       sayımlar), place: {k, ox, oy} (çizim = IFC metre · k + öteleme), imported: [{storey, z}], mesh: {meshes, origin} | null}.
//       Çıkış işlevi döndürür.
//   ifcModels(ctx?) → tüm kaynakların modelleri (hatalı kaynak yok sayılır)
registry.ifcSources = registry.ifcSources || [];
export function registerIfcSource(fn) { registry.ifcSources.push(fn); return () => { const i = registry.ifcSources.indexOf(fn); if (i >= 0) registry.ifcSources.splice(i, 1); }; }
export function ifcModels(ctx = {}) {
  const out = [];
  for (const fn of registry.ifcSources) { try { for (const m of fn({ doc: srcDoc(), ...ctx }) || []) if (m) out.push(m); } catch (err) { console.warn('IFC kaynağı', err); } }
  return out;
}
// ---- d3b/pvyield ----
// GES yıllık verim motoru (src/pv/yield.js, celltemp.js, dcmodel.js, inverter.js, selfuse.js, yieldreport.js; src/ext/pvyield.js
// GESVERIM; docs/features/pvyield.md). Ekonomi / rapor birimleri son verim sonucunu buradan alır:
//   registerPvYieldProvider((ctx) => Y | null) → çıkış işlevi. Y = {annual: {E_grid, E_ac, E_dc, Yf, PR, H_poa …}, monthly[], waterfall[],
//       sizes: {Pstc_W, Pac_W, nInv, dcac}, self: öz tüketim özeti | null, at: ISO zaman}. ctx = {doc, run?: true → yeniden hesapla}
//   pvYieldResult(ctx?) → ilk dolu yanıt ya da null (hatalı sağlayıcı yok sayılır)
registry.pvYieldProviders = registry.pvYieldProviders || [];
export function registerPvYieldProvider(fn) { registry.pvYieldProviders.push(fn); return () => { const i = registry.pvYieldProviders.indexOf(fn); if (i >= 0) registry.pvYieldProviders.splice(i, 1); }; }
export function pvYieldResult(ctx = {}) {
  for (const fn of registry.pvYieldProviders) { try { const r = fn({ doc: srcDoc(), ...ctx }); if (r) return r; } catch (err) { console.warn('GES verim sağlayıcısı', err); } }
  return null;
}
// ---- d3b/motordyn ----
// Dinamik motor hızlanması + flicker (src/net/motordyn.js, src/net/flicker.js, src/ext/motordyn.js; docs/features/motordyn.md)
//   registerMotorDynProvider((opts) => sonuç | null) → çıkış işlevi
//       sonuç: {dyn: runDynamicStart çıktısı | null, flicker: runFlicker çıktısı | null}; opts: {keys?, mode?, settings?}
//   motorDynResult(opts?) → ilk dolu sağlayıcı yanıtı ya da null (hatalı sağlayıcı yok sayılır)
registry.motorDynProviders = registry.motorDynProviders || [];
export function registerMotorDynProvider(fn) { registry.motorDynProviders.push(fn); return () => { const i = registry.motorDynProviders.indexOf(fn); if (i >= 0) registry.motorDynProviders.splice(i, 1); }; }
export function motorDynResult(opts = {}) {
  for (const fn of registry.motorDynProviders) { try { const r = fn(opts); if (r) return r; } catch (err) { console.warn('Dinamik kalkış sağlayıcısı', err); } }
  return null;
}
// ---- d3d/ifcout ----
// IFC4 dışa aktarma + IDS doğrulama (src/ifc/{collect,export,psets,ids,guid,stepwrite}.js, src/ext/ifcout.js IFCVER / IFCEXPORT /
// IFCIDS; docs/features/ifcout.md). Başka birimler dışa aktarılan modele öğe ekleyebilir:
//   registerIfcExportContributor((ctx) => Item[] | null)  ctx = {doc, xf: {s, ox, oy}, heights, project}; Item biçimi src/ifc/collect.js
//       collectExport öğesidir ({key, cls, pre, name, at, rot, body, p …}); key kalıcı ve benzersiz olmalı (GlobalId ondan
//       türetilir, ör. nesne UID'si). Çıkış işlevi döndürür.
//   ifcExportContributions(ctx?) → tüm katkıların öğeleri (hatalı katkı yok sayılır)
registry.ifcExportContributors = registry.ifcExportContributors || [];
export function registerIfcExportContributor(fn) { registry.ifcExportContributors.push(fn); return () => { const i = registry.ifcExportContributors.indexOf(fn); if (i >= 0) registry.ifcExportContributors.splice(i, 1); }; }
export function ifcExportContributions(ctx = {}) {
  const out = [];
  for (const fn of registry.ifcExportContributors) { try { for (const it of fn({ doc: srcDoc(), ...ctx }) || []) if (it && it.key && it.cls) out.push(it); } catch (err) { console.warn('IFC dışa aktarma katkısı', err); } }
  return out;
}
// ---- anno/annoscale ----
// Ek açıklama ölçeği (src/annoscale.js, src/ext/annoscale.js CANNOSCALE / ANNOTATIVE / OBJECTSCALE; docs/features/annoscale.md)
//   registerPropsSection((ctx) => HTMLElement | null)   Özellikler sekmesine bölüm ekler (main.js renderProps, "Genel"den sonra).
//       ctx = {doc, ids, ents, h, refresh()} — ids boşsa seçim yok (çizim özellikleri). Hatalı bölüm yok sayılır.
registry.propsSections = registry.propsSections || [];
export function registerPropsSection(fn) { registry.propsSections.push(fn); return () => { const i = registry.propsSections.indexOf(fn); if (i >= 0) registry.propsSections.splice(i, 1); }; }
/** Kayıtlı özellik bölümleri (hatalı bölüm atlanır) */
export function propsSections(ctx) {
  const out = [];
  for (const fn of registry.propsSections) { try { const el = fn(ctx); if (el) out.push(el); } catch (err) { console.warn('Özellik bölümü', err); } }
  return out;
}
// --- Dalga 4: egress-gate ---
// Çizim verisi çıkış kapısı (src/privacy/egress.js saf mantık, src/privacy/auditlog.js denetim kaydı, src/ext/privacy.js
// arayüz + rıza / önizleme diyalogları, electron/ipc/egress.cjs ana süreç; docs/features/privacy.md).
// KURAL: makineden veri gönderen HER ağ çağrısı bu kapıdan geçer; kapıdan geçmeyen fetch / WebSocket kod incelemesinde reddedilir.
//   registerEgressTarget({id, label, origins: ['https://api.ornek.com', 'https://*.ornek.com', 'http://127.0.0.1:11434'],
//                         purpose?, kind?, scope?: 'global'|'project', lan?: bool, consent?: 'required'|'none'})
//       → kaydı silen işlev. Rıza varsayılan KAPALI; consent:'none' yalnız bütün kökenler loopback ise geçerlidir.
//   egressSend({target: id | spec, url, method?, headers?, body?, scope?, summary?}) → Promise<yanıt>
//       Sıra: köken denetimi → (web) CSP → rıza (yoksa sorulur) → önizleme (her gönderimde) → ağ → denetim kaydı.
//       Yanıt: {ok, status, url, headers: {get(ad)}, arrayBuffer(), text(), json()}. Ret: Error (code: ORIGIN | NO_TARGET |
//       NO_CONSENT | CANCELLED | CSP | BAD_TARGET | NET | NO_GATE).
//   setEgressGate(gate) / getEgressGate()   kapı örneği (src/ext/privacy.js kurar; kurulmadıysa egressSend reddeder)
registry.egressTargets = registry.egressTargets || new Map();
let egressGate = null;
export function registerEgressTarget(spec) {
  const id = String(spec?.id ?? '');
  const off = egressGate ? egressGate.register(spec) : null; // geçersiz tanım burada fırlatır
  registry.egressTargets.set(id, spec);
  return () => { if (registry.egressTargets.get(id) === spec) registry.egressTargets.delete(id); try { off ? off() : egressGate?.unregister?.(id); } catch { /* yok say */ } };
}
export function setEgressGate(gate) {
  egressGate = gate || null;
  if (egressGate) for (const s of registry.egressTargets.values()) { try { egressGate.register(s); } catch (err) { console.warn('Çıkış hedefi kaydedilemedi', err); } }
}
export function getEgressGate() { return egressGate; }
export function egressSend(req) {
  if (!egressGate) return Promise.reject(Object.assign(new Error('egress-gate: no gate'), { code: 'NO_GATE' }));
  return egressGate.send(req);
}
// --- Dalga 4: agent-core ---
// Yapay zekâ ajanı araç kaydı (src/agent/{registry,loop,schema,proposals,context,prompt-tr}.js; docs/features/agent-core.md)
//   registerAgentTool({name, description, input_schema, kind: 'read' | 'propose', run: async (input, ctx) => sonuç,
//       title?, source?, maxResultBytes?, timeoutMs?}) → çıkış işlevi. Hatalı tanımda Error fırlatır.
//       'read': yalnız okur. 'propose': belgeyi değiştirmez, {ops (İşlem API v1), label?, rationale?} döndürür; öneri
//       yalnız kullanıcı onayıyla uygulanır (tek geri alma adımı, günlükte cmd='AGENT'). "apply" türü / adı yasaktır.
//       ctx = {view (salt okunur belge görünümü: query, entity, layers, getvar, summary, dryRun), signal, turn, tool, kind, …}
//   agentToolRegistry → uygulama geneli kayıt (list, specs, get, onChange)
import { agentToolRegistry } from './agent/registry.js';
export { agentToolRegistry };
export function registerAgentTool(def) { return agentToolRegistry.register(def); }
// --- Dalga 4: collab-model ---
// Ortak çalışma veri modeli (src/collab/{model,crdt-adapter,fracindex,blobs}.js; docs/features/collab-model.md).
// Eklenti verisi ortak oturumda YALNIZ bu kayıtla senkronize edilir; kayıtsız veri yerelde kalır ve arayüzde listelenir.
//   registerCollabField({key, scope?, label?}) → çıkış işlevi
//       scope 'doc'     (varsayılan) .vcad docExt[key] (registerNativeHook verisi) — tek değer, son yazan kazanır
//       scope 'project' .vcad üst düzey alanı (ör. 'panels') — tek değer, son yazan kazanır
//       scope 'entity'  nesne özelliği e[key] — nesnede kendi alan grubu (geometri/renk düzenlemesiyle karışmaz)
//       Yerleşik alanlar (uid, type, layer, renk…, vcad üst düzey alanları, view/ucs/saved/app) kaydedilemez; 'entity'
//       anahtarı eklenti ad alanında olmalı ('_x' ya da 'eklenti.alan'; çekirdeğin geometri '_' alanları hariç).
//       Kurallar src/collab/fields.js normalizeCollabField'dadır. Aynı (kapsam, anahtar) ikinci kez kaydedilemez.
//   collabFields() → kayıtlı alanların kopyası (model.js vcadToSnapshot/unsyncedKeys için `fields` seçeneği)
import { normalizeCollabField } from './collab/fields.js'; // kurallar tek yerde (model.js ile ortak)
registry.collabFields = registry.collabFields || [];
export function registerCollabField(f) {
  const { key, scope, label } = normalizeCollabField(f);
  if (registry.collabFields.some((x) => x.key === key && x.scope === scope)) throw new Error(t('Ortak çalışma alanı: {key} zaten kayıtlı', { key }));
  const rec = Object.freeze({ key, scope, label });
  registry.collabFields.push(rec);
  return () => { const i = registry.collabFields.indexOf(rec); if (i >= 0) registry.collabFields.splice(i, 1); };
}
export function collabFields() { return registry.collabFields.slice(); }
// --- Dalga 4: agent-providers ---
// Yapay zekâ ajanı sağlayıcıları (src/agent/providers/*, electron/ipc/agent.cjs, src/ext/agent-providers.js;
// docs/features/agent-providers.md). Anthropic Claude, OpenAI uyumlu uç noktalar, yerel Ollama. Bütün istekler çıkış
// kapısından geçer; bulut sağlayıcı varsayılan kapalıdır (sağlayıcı + proje başına rıza).
//   agentProviders() → sağlayıcı yöneticisi ya da null: {list, get, upsert, remove, provider(id?) (runAgent sağlayıcısı),
//       listModels(id?), setModel, active, setActive, scope, setScope, keys, onChange}
//   setAgentProviders(manager)   (src/ext/agent-providers.js kurar)
let agentProviderManager = null;
export function setAgentProviders(m) { agentProviderManager = m || null; }
export function agentProviders() { return agentProviderManager; }
// --- Dalga 4: dokunmatik-jest ---
// İşaretçi süzgeci (src/touch/gestures.js, src/touch/loupe.js, src/ext/touchgest.js; docs/features/touch-gestures.md).
// Editörün tuval işaretçi olaylarından ÖNCE çağrılır (src/editor.js bind()).
//   registerPointerFilter(fn, {order?}) → çıkış işlevi
//       fn(type: 'down' | 'move' | 'up' | 'cancel', e: PointerEvent, ed: Editor) → true: olay tüketildi, editör işlemez.
//       Süzgeçler order'a göre (küçük önce, eşitse kayıt sırası) çağrılır; ilk true kazanır. Hatalı süzgeç yok sayılır.
//       Bir işaretçi dizisini yarıda devralan süzgeç editörün durumunu kendisi temizler (ed.pointers.delete(id); ed.drag = null).
//   pointerFiltered(type, e, ed) → boolean   (editor.js çağırır; süzgeç yoksa hemen false)
registry.pointerFilters = registry.pointerFilters || [];
export function registerPointerFilter(fn, { order = 0 } = {}) {
  if (typeof fn !== 'function') throw new Error('registerPointerFilter: fn gerekli');
  const rec = { fn, order: Number.isFinite(order) ? order : 0 };
  const list = registry.pointerFilters;
  let i = list.length;
  while (i > 0 && list[i - 1].order > rec.order) i--;
  list.splice(i, 0, rec);
  return () => { const k = registry.pointerFilters.indexOf(rec); if (k >= 0) registry.pointerFilters.splice(k, 1); };
}
export function pointerFiltered(type, e, ed) {
  const list = registry.pointerFilters;
  if (!list.length) return false;
  for (const rec of list.slice()) { try { if (rec.fn(type, e, ed) === true) return true; } catch (err) { console.warn('İşaretçi süzgeci', err); } }
  return false;
}
// --- Dalga 4B: collab-binding notu (d2/journal kancalarına ek; yukarıdaki satırlar değişmedi) ---
// registerCommitHook ve getApi().onChange olaylarında kind ayrıca 'remote' olabilir: değişiklik ortak çalışmada başka bir
// eşten geldi (document.commit(…, {remote:true}), src/collab/binding.js). Yerel kullanıcı düzenlemesi DEĞİLDİR; geri al
// yığınına girmez. op.peer: eşin oturum etiketi (yalnız bellekte; işlem günlüğü takma ada çevirir).
//   Dinleyiciler 'remote' adıma tepki olarak türetilmiş veri COMMIT ETMEMELİDİR: yazan eş bunu zaten yaptı ve sonucu
//   değişikliğin içindedir; her eş yeniden türetirse çakışan yazımlar doğar. Bu onarımı yalnız collab-invariants'ın tek
//   onarım kiracısı yapar. Önbellek temizleme / yeniden çizim gibi yan etkisiz tepkiler serbesttir.
//   ("undo dışındaki her tür yerel düzenlemedir" varsayımı artık yanlıştır; kind === 'commit' | 'redo' denetlenmelidir.)
// ---- u0/guvenlik ----
// Ü0 güvenlik Y-3 (docs/features/security.md): elle açılan LISP / betik dosyası ve betikten kaydetme onayı.
//   registerLispOpenGuard(async ({kind, name, code, path}) => boolean)
//       kind: 'lsp'  — .lsp dosyası yüklenecek (Aç, sürükle-bırak, komut satırı / dosya ilişkilendirmesi, LISP sekmesi)
//             'scr'  — .scr betiği çalıştırılacak (önizleme)
//             'save' — betik ya da LISP (command "QSAVE") çizimi kaydedecek (path: sessizce yazılacak yol ya da null)
//       Tüm koruyucular true dönmeli; hata = ret. Koruyucu hiç yoksa RET (güvenli varsayılan; src/ext/pluginhost.js kaydeder).
//   lispOpenAllowed(req) → Promise<boolean>   (main.js EXT.lispOpenAllowed(...) olarak çağırır)
registry.lispOpenGuards = registry.lispOpenGuards || [];
export function registerLispOpenGuard(fn) {
  if (typeof fn !== 'function') throw new Error('registerLispOpenGuard: fn gerekli');
  registry.lispOpenGuards.push(fn);
  return () => { const i = registry.lispOpenGuards.indexOf(fn); if (i >= 0) registry.lispOpenGuards.splice(i, 1); };
}
export async function lispOpenAllowed(req) {
  const list = registry.lispOpenGuards;
  if (!list.length) { console.warn('LISP / betik onay koruyucusu yok: reddedildi', req && req.kind); return false; }
  for (const fn of list.slice()) {
    try { if (!(await fn(req || {}))) return false; } catch (err) { console.warn('LISP / betik onay koruyucusu', err); return false; }
  }
  return true;
}
registry.lispOpenAllowed = lispOpenAllowed;
// --- Dalga 4: agent-keys-privacy ---
// Ajan anahtar kasası ve KVKK katmanı (src/agent/{consent,redact,keyvault}.js, electron/ipc/secrets.cjs,
// src/ext/agent-settings.js; docs/features/agent-keys-privacy.md).
//   agentPrivacy() → null ya da {provider(id?) (GİZLEYEN + KVKK önizlemeli sağlayıcı; agent-ui runAgent'e bunu vermeli,
//       agentProviders().provider() değil), redactor(scope?), settings(), consentStore, openSettings()}
//   setAgentPrivacy(api)   (src/ext/agent-settings.js kurar)
let agentPrivacyApi = null;
export function setAgentPrivacy(api) { agentPrivacyApi = api || null; }
export function agentPrivacy() { return agentPrivacyApi; }

// --- Dalga 4: pwa-dosya ---
// Platform dosya katmanı (src/platform/files.js saf mantık, src/ext/pwafiles.js arayüz; docs/features/pwa-dosya.md).
// YALNIZ web sürümünde kurulur; Electron'da kurulmaz ve src/main.js masaüstü yolu (desktop.openFile / saveFile) değişmez.
//   setFilePlatform(p) / filePlatform()   p = {pickOpen({accept}), save({name, data, type, filters, key, reuse}),
//       opened({name, data, handle}), attach({openAny, download}), forget(key?)}; registry.filePlatform aynı nesnedir.
//       pickOpen → {file, handle} | null (iptal) | undefined (seçici yok: <input type=file> yolu).
//       save → {how: 'fsa'|'share'|'download', name} | null (iptal). key + reuse: FSA'da "Kaydet" aynı dosyaya yazar.
export function setFilePlatform(p) { registry.filePlatform = p || null; }
export function filePlatform() { return registry.filePlatform || null; }

// --- Ürünleşme Ü1.2: yapılandırılmış istem ---
// AutoCAD biçimli komut istemi (src/prompt.js; docs/features/prompt-api.md). Eklenti araçları da kullanır:
//   toolPrompt(ed, tool, text, {title, keywords:[{key:'Close', tr:'Kapat', alias:['C','K']}], default, defaultText,
//       inputKind:'point'|'distance'|'angle'|'int'|'real'|'string'|'keyword'|'selection', onPoint, onValue, onKeyword,
//       onEnter, onText, onSelection}) → spec ('selection': nesne seçimi motoru, src/selectobj.js) (tool.spec, tool.prompt kurulur; seçenekler komut satırında tıklanabilir)
//   promptTool(ed, {start(tool), preview?, base?, cancel?…}) → onPoint/onValue/finish geçerli isteme giden araç
//   matchKeyword(input, keywords) → ortak seçenek ayrıştırıcı (AutoCAD kısaltması/önek + Türkçe + takma ad + _evrensel)
export { prompt as toolPrompt, promptTool, matchKeyword, readInput, makeSpec } from './prompt.js';

// --- Ürünleşme Ü4 (u4-plot): yazdırma çekirdeği ---
// PLOT / -PLOT / PAGESETUP / PREVIEW (src/plot/*.js, src/ext/plot.js; docs/features/plot.md).
//   registerPlotStyleTable({name: 'acad.ctb', kind?: 'ctb'|'stb', colorMode?: 'color'|'mono'|'gray',
//                           styleFor(p, {doc, layer}) => ({color?: '#rrggbb', lw?: mm}) | null}) → çıkış işlevi
//       PLOT / PAGESETUP diyaloğunun "çizim stili tablosu" listesine tablo ekler (Ü4.4 CTB/STB birimi bağlar).
//       styleFor her çizim ilkeli (p.color, p.layer, p.lw …) için çağrılır; hata = stil yok. monochrome.ctb ve
//       grayscale.ctb yerleşiktir (kayıt gerekmez).
//   plotStyleTables() → kayıtlı tabloların kopyası
registry.plotStyleTables = registry.plotStyleTables || [];
export function registerPlotStyleTable(tbl) {
  if (!tbl || typeof tbl.name !== 'string' || !tbl.name.trim()) throw new Error('registerPlotStyleTable: name gerekli');
  registry.plotStyleTables.push(tbl);
  return () => { const i = registry.plotStyleTables.indexOf(tbl); if (i >= 0) registry.plotStyleTables.splice(i, 1); };
}
export function plotStyleTables() { return registry.plotStyleTables.slice(); }
// --- Ürünleşme Ü4.4: çizim stili tabloları (CTB/STB) ---
// PDF çizdirme (src/pdf.js pageContent) o.plotStyle verilmezse registry.plotStyleFor(doc, o) sorar; dönen değer
// src/plotstyle/model.js makeStyler sonucu, makeTable kaydı ya da null (tablo yok → eski davranış, o.mono geçerli).
// Sağlayıcıyı src/ext/plotstyles.js kurar (çizimin etkin tablosu, .vcad 'plotstyle'; paftada model belgesinin ayarı).
//   setPlotStyleProvider(fn)   fn(doc, o) → styler | table | null ; hata fırlatırsa tablo kapalı sayılır
export function setPlotStyleProvider(fn, names) { registry.plotStyleFor = typeof fn === 'function' ? fn : null; registry.plotStyleNames = typeof names === 'function' ? names : null; }
//   plotStyleNames() → sağlayıcının tablo adları (PLOT penceresinin listesi)
export function plotStyleNames() { try { return registry.plotStyleNames ? registry.plotStyleNames() : []; } catch { return []; } }
// --- Ürünleşme Ü4.6: PUBLISH / PDF çıktı kancaları ---
// PDF çıktısında raster ve özel ilkel türleri (src/pdf.js pageContent; docs/features/publish.md).
//   registerPdfImageResolver(async (src, prim) => {w, h, rgb|rgba|jpeg} | null)   'img' ilkelinin kaynağını piksele çevirir
//       (ör. OLE2FRAME önizleme bitmap'i, harici IMAGE dosyası). Sırayla denenir; ilk dolu sonuç kullanılır.
//   registerPdfPrimEmitter(type, (prim, {X, Y, k, PT, n, color, mono}) => 'PDF işleçleri' | '')   eklentinin ilkel türü
//       (prim.t === type) için içerik akışı parçası; X/Y çizim → pt dönüşümü.
//   registerPublishSource({id, label, sheets(host) → [{key, label, doc, layout|null, group}]})  PUBLISH sayfa listesine ek kaynak
//       (ör. çoklu çizim sekmesi geldiğinde açık diğer çizimler). src/ext/publish.js okur.
registry.pdfImageResolvers = [];
registry.pdfPrimEmitters = {};
registry.publishSources = [];
export function registerPdfImageResolver(fn) { if (typeof fn === 'function') registry.pdfImageResolvers.push(fn); }
export function registerPdfPrimEmitter(type, fn) { if (type && typeof fn === 'function') registry.pdfPrimEmitters[String(type)] = fn; }
export function registerPublishSource(src) { if (src && typeof src.sheets === 'function') registry.publishSources.push(src); }
// --- Ürünleşme Ü6: hesap-yetki ---
// Hesap, abonelik kademeleri ve özellik bayrakları (src/license/*, src/ext/license.js, electron/ipc/license.cjs, server/;
// docs/features/hesap-yetki.md). Özellik anahtarları src/license/plans.js FEATURES ('elec.calc', 'data.catalog', 'ai.quota',
// 'cloud.storage', 'team.cloud' …). Kip 'off' (hesap sunucusu yapılandırılmamış topluluk derlemesi) iken her özellik açıktır.
//   hasFeature(f) → bool                       eşzamanlı karar (imzası doğrulanmış yetki belirtecinden)
//   requireFeature(f, {label?}) → Promise<bool> yetkisizse yükseltme / deneme penceresi; strict kipte false, honor kipte
//                                               kullanıcı "Yine de devam et" derse true
//   proBadge(f) → HTMLElement | null           "PRO" / "TEAM" rozeti (özellik açıksa ya da kip kapalıysa null)
//   licenseState() → {mode, plan, features, status, offline, trial, seat, watermark, …} | null
//   onLicenseChange(fn) → çıkış işlevi
//   registerFeatureCommand(f, ['ickomut', …]) → çıkış işlevi   komut satırı / araç çubuğu kapısı ve PRO rozeti için
//   setLicenseApi(api)                         (src/ext/license.js kurar)
let licenseApi = null;
const pendingFeatureCommands = [];
export function setLicenseApi(api) {
  licenseApi = api || null;
  if (licenseApi) for (const [f, names, box] of pendingFeatureCommands.splice(0)) box.off = licenseApi.registerFeatureCommand(f, names);
}
export function hasFeature(f) { return licenseApi ? licenseApi.hasFeature(f) : true; }
export function requireFeature(f, opts = {}) { return licenseApi ? licenseApi.requireFeature(f, opts) : Promise.resolve(true); }
export function proBadge(f) { return licenseApi ? licenseApi.proBadge(f) : null; }
export function licenseState() { return licenseApi ? licenseApi.state() : null; }
export function onLicenseChange(fn) { return licenseApi ? licenseApi.onChange(fn) : () => {}; }
export function registerFeatureCommand(f, names) {
  if (licenseApi) return licenseApi.registerFeatureCommand(f, names);
  const box = { off: null };
  const rec = [f, names, box];
  pendingFeatureCommands.push(rec);
  return () => { const i = pendingFeatureCommands.indexOf(rec); if (i >= 0) pendingFeatureCommands.splice(i, 1); box.off?.(); };
}
// --- Ürünleşme Ü6.9: bulut-depo ---
// Bulut proje deposu (src/cloud/*, src/ext/cloud.js, server/storage; docs/features/cloud.md). Bulut istekleri çıkış
// kapısından geçer (hedef 'voltcad-cloud'); yetki, hesap servisinin imzaladığı yetki belirteciyle (Ü6.2) sağlanır.
//   setCloudTokenProvider(fn: async ({refresh}) => belirteç | null) → kaydı kaldıran işlev. Hesap / yetki modülü kurar
//       (src/ext/license.js); belirteç hesap servisinin DEPOYA ÖZEL kısa ömürlü hizmet belirtecidir (typ vc-svc+jwt, aud
//       voltcad-storage; server/storage/README.md sözleşme) — genel yetki ya da yenileme belirteci verilmez. refresh true:
//       depo eldekini reddetti, yenisi alınır. null dönerse kullanıcıdan giriş istenir.
//   cloudToken({refresh, strict}) → Promise<belirteç | null>   (sağlayıcı yoksa null; hata verirse null, strict ise hata fırlar)
let cloudTokenProvider = null;
export function setCloudTokenProvider(fn) {
  cloudTokenProvider = typeof fn === 'function' ? fn : null;
  const mine = cloudTokenProvider;
  return () => { if (cloudTokenProvider === mine) cloudTokenProvider = null; };
}
export async function cloudToken({ refresh = false, strict = false } = {}) {
  if (!cloudTokenProvider) return null;
  try { const v = await cloudTokenProvider({ refresh }); return typeof v === 'string' && v ? v : null; } catch (err) {
    if (strict) throw err;
    console.warn('Bulut belirteci', err); return null; }
}
// --- Ü7 O-2: çıktı öncesi denetim ---
// fn(docs: CadDocument[], kind) → true: sür, false: vazgeç (src/pdf.js outputAllowed). Ör. src/ext/tesslimit.js: eksik açılmış çizim onayı.
registry.outputGuards = [];
export function registerOutputGuard(fn) { registry.outputGuards.push(fn); return () => { const i = registry.outputGuards.indexOf(fn); if (i >= 0) registry.outputGuards.splice(i, 1); }; }
// --- Ürünleşme Ü8A: tek tık proje dosyası (PROJEPAKET) ---
// Paket bölümü sağlayıcıları (src/projpack.js saf mantık, src/ext/projpack.js arayüz; docs/features/projpack.md).
//   registerPackPart({key, label, section: 'drawing'|'sheets'|'calc'|'reports'|'boq'|'revisions'|'other', order?,
//       defaultOn?: boolean, available(ctx) → true | false | 'neden metni', build(ctx) → Promise<[{name, data, mime?, title?}]>})
//   ctx = {host, doc (model), project (pano projesi), meta: {project, location, owner, author, date, revision}, revisions}
//   Aynı key ile ikinci kayıt öncekinin yerine geçer (ör. ön kontrol / revizyon etki raporu birimi kendi bölümünü ekler).
registry.packParts = [];
export function registerPackPart(p) {
  if (!p || !p.key || typeof p.build !== 'function') return;
  const i = registry.packParts.findIndex((x) => x.key === p.key);
  if (i >= 0) registry.packParts[i] = p; else registry.packParts.push(p);
}
// --- Ürünleşme Ü2.6: DWG yerinde kayıt — kayıt işleyicisi ---
//   registerSaveHandler(fn)   fn({saveAs, format, doc, app}) → Promise<boolean>; true: kaydı işleyici yaptı (DXF yazılmaz).
//       src/ext/dwginplace.js kaydeder: DWG'den açılan çizim özgün DWG sürümüyle yerinde kaydedilir; desteklenmezse yedek yazıcı.
//   runSaveHandlers(ctx)      main.js kayıt girişinden çağrılır (tek satırlık bağlantı noktası, docs/features/dwg-yerinde.md);
//       ilk true dönen işleyicide durur. Hatalı işleyici yok sayılır (false sayılır).
registry.saveHandlers = registry.saveHandlers || [];
export function registerSaveHandler(fn) { registry.saveHandlers.push(fn); return () => { const i = registry.saveHandlers.indexOf(fn); if (i >= 0) registry.saveHandlers.splice(i, 1); }; }
export async function runSaveHandlers(ctx = {}) {
  for (const fn of registry.saveHandlers) {
    try { if (await fn(ctx)) return true; } catch (err) { console.warn('Kayıt işleyicisi hatası', err); }
  }
  return false;
}
// --- Ürünleşme Ü3.6: Özellikler paleti ---
// Palet src/ext/propspalette.js'te çizilir (main.js renderProps yalnız çağırır); belge: docs/features/ozellikler.md
//   registerPropsPalette((box: HTMLElement) => void)
//   Türe özgü alan eklemek:         src/props/registry.js  registerEntityProps(TÜR, alanlar)
//   MATCHPROP grubunu genişletmek:  src/matchprop.js       registerMatchHandler(anahtar, (src, dst) => bool)
registry.propsPalette = registry.propsPalette || null;
export function registerPropsPalette(fn) { registry.propsPalette = fn; }
// --- Ürünleşme Ü5.9: çizim sekmeleri (docs/features/dosya-sekmeleri.md) ---
// Her sekmenin kendi CadDocument'ı vardır; host.modelDoc ETKİN sekmenin belgesidir ve sekme değişince değişir.
//   onActiveDoc(fn, h?)       host.modelDoc.on yerine kullanılır: fn(kind, info, doc) hangi sekme etkinse onun olaylarını alır.
//       Sekme değişince fn('load', {switch: true}, doc) gelir: panel / önizleme durumu tazelenir ama belgeye bağlı veri SİLİNMEZ.
//       Belge gerçekten yüklendiyse info tanımsızdır. host.onActiveDoc yoksa (testler) host.modelDoc.on'a düşer.
//   registerDocState({key, save(doc), restore(doc, state|undefined)})   modül düzeyindeki belgeye bağlı durum: sekmeden çıkarken
//       save (eski belge hâlâ etkin), girince restore çağrılır; yeni sekmede state tanımsızdır → modül sıfırlanmalıdır.
//       forget?(state, doc): sekme kapanınca (kilit bırakma, geçici dosya silme).
//   holdTabs(iş, {hard})      iş (söz) sürerken sekme değiştirilemez. hard: kayıt gibi; dosya açma bile bitmesini bekler.
//   tabsHeld()                {soft, hard} süren iş sayıları
registry.docStates = [];
registry.templates = null; // src/ext/templates.js kurar: NEW / QNEW şablon akışı ({start, openFile}); yoksa boş çizim
registry.fileTabs = null; // src/ext/filetabs.js kurar; yoksa (web görüntüleyici) tek belge kipi
registry.saveAllDrawings = null; // SAVEALL'un bütün sekmeler uygulaması (filetabs.js kurar, filecmds.js çağırır)
export function onActiveDoc(fn, h = host) {
  if (typeof h?.onActiveDoc === 'function') return h.onActiveDoc(fn);
  return h?.modelDoc?.on?.((kind) => fn(kind, undefined, h.modelDoc)) || (() => {});
}
export function registerDocState(s) {
  if (!s || !s.key || typeof s.restore !== 'function') return;
  const i = registry.docStates.findIndex((x) => x.key === s.key);
  if (i >= 0) registry.docStates[i] = s; else registry.docStates.push(s);
}
const SOFT_HOLD_MS = 60000; // hiç çözülmeyen söz (yerine başka pencere açılan soru) sekmeleri kalıcı kilitlemesin
const holds = new Set();
export function holdTabs(work, { hard = false } = {}) {
  if (typeof work?.then !== 'function') return work;
  const h = { hard, t: Date.now() };
  holds.add(h);
  const off = () => holds.delete(h);
  work.then(off, off);
  return work;
}
export function tabsHeld() {
  let soft = 0, hard = 0;
  for (const h of holds) { if (h.hard) hard++; else if (Date.now() - h.t < SOFT_HOLD_MS) soft++; else holds.delete(h); }
  return { soft, hard };
}
// --- Ürünleşme Ü5.3: Katman Özellikleri Yöneticisi ---
//   registerLayersPalette({render: (box) => void, counts: () => void})   src/ext/layerpalette.js; main.js renderLayers yalnız çağırır
registry.layersPalette = registry.layersPalette || null;
export function registerLayersPalette(p) { registry.layersPalette = p; }
//   registerXrefSource({key, rows: (doc) => satır[]})   Dış referanslar paletine başka referans türleri ekler
//     (görüntü, PDF, nokta bulutu…). satır: {id, name, status, type, count?, bad?: bool, title?, details: [[etiket, değer]],
//     actions: [{label, title?, danger?, run}], select?: () => void (çift tık)}. id kaynağı içinde tekildir.
registry.xrefSources = registry.xrefSources || [];
export function registerXrefSource(s) { registry.xrefSources.push(s); registry.xrefPalette?.(); return () => { const i = registry.xrefSources.indexOf(s); if (i >= 0) registry.xrefSources.splice(i, 1); }; }
