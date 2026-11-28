// VoltCAD eklenti API'si.
// src/ext/*.js modülleri yüklenirken (DOM'a dokunmadan) yalnız KAYIT yapar; çalışma anında getHost() ile
// uygulama nesnelerine erişir. main.js bu modülleri import.meta.glob ile otomatik yükler.
//
// Kayıt türleri:
//   registerCommand(['ALIAS1','ALIAS2'], 'toolName')       komut satırı adları → araç/eylem adı
//   registerTool('toolName', (ed) => tool, {needsSel})       etkileşimli araç (editor.js TOOLS ile aynı arayüz)
//   registerAction('name', (ed, app) => void, {needsSel})    anında çalışan komut
//   registerMenuItem({label, kbd, run})                      "Araçlar ▾" menüsü
//   registerCalc({key, label, render: () => HTMLElement})    Hesap sekmesi hesap türü
//   registerReportSection((D, ctx) => void)                  elektrik hesap raporu "Ek hesaplar" bölümü (D: PdfDoc)
//   registerDxfWriter((e, owner, w) => boolean)              DXF 2004 yazımında nesne yazıcı (true: yazıldı)
//   registerDxfFinalizer((w) => void)                        DXF 2004 yazımı sonunda (ek tablo/nesne)
//   registerLoadHook((db, doc) => void)                      DWG/DXF yüklemesinin sonunda (ham libredwg verisi + belge)
//   registerTab({key, label, render: (el) => void})          sağ panele sekme
//   registerLispInstaller((lisp, host) => void)              LISP yorumlayıcısına fonksiyon ekleme

export const registry = {
  commands: {}, tools: {}, actions: {}, needsSel: new Set(),
  menu: [], calcs: [], reportSections: [], dxfWriters: [], dxfFinalizers: [], loadHooks: [], tabs: [], lispInstallers: [],
};

let host = null;
/** main.js tarafından: {app, editor, renderer, doc (getter), h, openDlg, toast, saveBlob, fmt, project(), saveProject(), unitMm()} */
export function setHost(h) { host = h; runInits(h); }
export function getHost() { return host; }

export function registerCommand(aliases, name) { for (const a of [].concat(aliases)) registry.commands[String(a).toUpperCase()] = name; }
export function registerTool(name, factory, { needsSel = false } = {}) { registry.tools[name] = factory; if (needsSel) registry.needsSel.add(name); }
export function registerAction(name, fn, { needsSel = false } = {}) { registry.actions[name] = fn; if (needsSel) registry.needsSel.add(name); }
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
  const p = host?.project?.();
  if (!p) return init;
  p.ext = p.ext || {};
  if (!p.ext[key]) p.ext[key] = init;
  return p.ext[key];
}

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
