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
export function setHost(h) { host = h; }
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

// Ek kayıt türü (.vcad v2 / kalıcı UID):
//   registerXdataField({key, label?, inBlocks?, get(e, doc), set(e, value, doc)})
//     DXF 2004'te nesnenin VOLTCAD XDATA'sına ek dizgi alanı (get boş dönerse yazılmaz); yüklemede set ile geri yüklenir
//     (model/pafta nesneleri). inBlocks: blok tanımındaki nesnelere de yazılır (geri okuması eklentinin işidir).
registry.xdataFields = [];
export function registerXdataField(f) { registry.xdataFields.push(f); }
