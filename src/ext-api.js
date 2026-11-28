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

// ---------------- Sistem değişkenleri ----------------
// registerSysvar('HPGAPTOL', {init, type: 'real'|'int'|'string', desc, normalize(v), onChange(v), readOnly})
// Komut satırında SETVAR / değişken adı ve LISP (getvar)/(setvar) ile okunur/yazılır (köprü: src/ext/gaptol.js).
registry.sysvars = registry.sysvars || {};
export function registerSysvar(name, spec = {}) {
  const k = String(name).toUpperCase();
  registry.sysvars[k] = { type: 'real', desc: '', ...spec, name: k, value: spec.value ?? spec.init ?? 0 };
  return registry.sysvars[k];
}
/** Kayıtlı sistem değişkeninin değeri (kayıtlı değilse def) */
export function getSysvar(name, def = undefined) {
  const s = registry.sysvars[String(name).toUpperCase()];
  return s ? s.value : def;
}
/** Değeri doğrulayıp atar ve döndürür; geçersizse Error fırlatır (mesajı kullanıcıya gösterilir) */
export function setSysvar(name, v) {
  const s = registry.sysvars[String(name).toUpperCase()];
  if (!s) throw new Error(`Bilinmeyen sistem değişkeni: ${name}`);
  if (s.readOnly) throw new Error(`${s.name} salt okunurdur`);
  const val = s.normalize ? s.normalize(v) : v;
  s.value = val;
  try { s.onChange?.(val); } catch { /* yok say */ }
  return val;
}

// ---------------- Yerleşik araçlara komut satırı seçeneği ----------------
// registerToolOption('hatch', {hint: (ed, tool) => ' · T=…', onValue: (ed, s, tool) => boolean})
// editor.input: aracın kendi onValue'su girdiyi işlemezse bu işleyici denenir.
// onEnter: (ed, tool) => boolean — editor.enter: true dönerse Enter aracı bitirmez (alt istemde <varsayılan> kuralı).
registry.toolOptions = registry.toolOptions || {};
export function registerToolOption(toolName, opt) { registry.toolOptions[toolName] = opt; }

// ---------------- İç noktadan sınır halkası bulucu ----------------
// registerRingFinder((ed, p, kind) => number[]|null)   kind: 'hatch' | 'light' | 'area'
// Kayıtlı değilse editor.js boundary.js/findBoundary'yi (yalnız görünür ekran, boşluksuz) kullanır.
registry.ringFinder = registry.ringFinder || null;
export function registerRingFinder(fn) { registry.ringFinder = fn; }
