// Çalışma anında üçüncü taraf eklenti yükleme + SECURELOAD — arayüz ve çalışma zamanı.
// Saf mantık (manifest, izin, imza, güven kararı, protokol, korumalı alan kaynağı): src/plugin-host.js
// Masaüstü klasörü (userData/plugins) ve Node imza doğrulama: electron/plugins.cjs + electron/main.cjs ("Eklentiler" IPC)
// Ayrıntı: docs/features/pluginhost.md
//
// Komutlar:
//   PLUGINS (EKLENTILER, EKLENTIYONET)       eklenti yöneticisi: liste, etkin/devre dışı, izinler, durdur, kaldır
//   PLUGINLOAD (EKLENTIYUKLE)                .vcplugin / .zip / .js paketini kur (masaüstü: userData/plugins; tarayıcı: IndexedDB)
//   SECURELOAD (GUVENLIYUKLE)                0/1/2 — düşürmek onay ister (SETVAR / LISP / eklenti API'si değiştiremez)
//   TRUSTEDPATHS (GUVENILIRYOLLAR)           güvenilir klasörler (';' ayrılmış, sonda "\..." alt klasörleri kapsar)
//   TRUSTEDKEYS (GUVENILIRANAHTARLAR)        güvenilir Ed25519 yayımcı anahtarları
//   LISPTRUST (LISPGUVEN)                    güvenilen LISP ve betik dosya özetleri (otomatik yükleme, elle açılan .lsp / .scr)
//   PLUGINNETLOG (EKLENTIAG, EKLENTIAGGUNLUGU) eklenti ağ günlüğü: hangi eklenti hangi adrese ne zaman istek gönderdi (Dalga 4D)
// Korumalı alan sertleştirmesi (Dalga 4D, src/plugin/sandbox-policy.js; docs/features/plugin-sandbox-hardening.md): nabız
// bekçisi (yanıt vermeyen eklenti uyarıyla durdurulur), kalıcı ağ günlüğü, eklenti başına ağ ilkesi (sor / kapalı),
// "her seferinde sor" kipi (modify-drawing), manifest v2 izin gerekçeleri ve KVKK md. 10 aydınlatma bilgisi.
// Ayarlar çizime (.vcad / DXF) YAZILMAZ: bir çizim güvenlik düzeyini düşüremesin diye bu cihazda (localStorage) tutulur.
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerTab, registerSysvar, registerInit,
  registerLispAutoloadGuard, registerLispOpenGuard, getApi, getHost, registry, egressSend,
} from '../ext-api.js';
import { decideExecOpen, execInTrustedPath, scriptPreview, lispSaves, createSaveGate } from '../lispguard.js';
import { COMMANDS } from '../editor.js';
import { needStorage } from '../storageready.js';
import * as P from '../plugin-host.js';
import * as SP from '../plugin/sandbox-policy.js';
import { t, tn, numLocale } from '../i18n.js';
import { girilen, sayi } from '../karar.js';

const KEY_SEC = 'voltcad.secureload', KEY_STATE = 'voltcad.plugins', KEY_KEYS = 'voltcad.plugins.keys', KEY_LISP = 'voltcad.lisptrust', KEY_NET = 'voltcad.plugins.netlog';
const HAS_DOM = typeof window !== 'undefined' && typeof document !== 'undefined';
const desktop = () => (HAS_DOM && window.desktop && window.desktop.plugins ? window.desktop : null);
const H = () => getHost();
const toast = (m, err = false) => H()?.toast?.(m, err);
const msg = (m, err = false) => { const a = H()?.app; if (a?.message) a.message(m, err); else toast(m, err); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- kalıcı ayarlar (yalnız bu cihaz)
function readJson(key, def) { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v ?? def; } catch { return def; } }
function writeJson(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch { return false; /* depolama kapalı / dolu */ } }
const sec0 = readJson(KEY_SEC, {});
const SEC = {
  secureload: (() => { try { return P.normSecureload(sec0.secureload ?? 1); } catch { return 1; } })(),
  trustedPaths: typeof sec0.trustedPaths === 'string' ? sec0.trustedPaths : '',
};
const saveSec = () => { if (!writeJson(KEY_SEC, SEC)) toast(t('Güvenlik ayarı bu cihaza kaydedilemedi (depolama dolu ya da kapalı); yalnız bu oturumda geçerli.'), true); };
const pluginState = () => readJson(KEY_STATE, {});
function patchState(id, patch) { const s = pluginState(); s[id] = { ...(s[id] || { enabled: true }), ...patch }; writeJson(KEY_STATE, s); }
function dropState(id) { const s = pluginState(); delete s[id]; writeJson(KEY_STATE, s); }
const trustedKeys = () => { const k = readJson(KEY_KEYS, []); return Array.isArray(k) ? k : []; };
const lispTrust = () => { const k = readJson(KEY_LISP, []); return Array.isArray(k) ? k.filter((x) => x && typeof x.hash === 'string') : []; };
// eklenti ağ günlüğü (bu cihazda; gövde / sorgu dizgisi saklanmaz). localStorage yoksa (birim testi) bellekte.
const netLog = SP.createNetLog({ storage: typeof localStorage !== 'undefined' ? { get: () => readJson(KEY_NET, null), set: (v) => writeJson(KEY_NET, v) } : null });
const netMode = (id) => SP.normNetMode(pluginState()[id]?.netMode);

// ---------------------------------------------------------------- sistem değişkenleri
// Salt okunur değil ama normalize her zaman reddeder: SETVAR, LISP (setvar) ve eklenti API'si (setvar) değiştiremez;
// değer yalnız SECURELOAD / TRUSTEDPATHS komutlarıyla (gerektiğinde onayla) değişir.
const deny = (n) => () => { throw new Error(t('{name} güvenlik nedeniyle yalnız {name} komutuyla değiştirilebilir', { name: n })); };
const svSecure = registerSysvar('SECURELOAD', { type: 'int', init: SEC.secureload, desc: t('Eklenti / otomatik LISP güvenli yükleme düzeyi (0, 1, 2)'), normalize: deny('SECURELOAD') });
const svPaths = registerSysvar('TRUSTEDPATHS', { type: 'string', init: SEC.trustedPaths, desc: t('Güvenilir eklenti, LISP ve betik klasörleri (; ile ayrılmış, sonda \\... alt klasörler)'), normalize: deny('TRUSTEDPATHS') });
function setSecureload(v) { SEC.secureload = P.normSecureload(v); svSecure.value = SEC.secureload; saveSec(); }
function setTrustedPaths(s) { const w = []; const e = P.parseTrustedPaths(s, w); SEC.trustedPaths = P.formatTrustedPaths(e); svPaths.value = SEC.trustedPaths; saveSec(); return w; }

// ---------------------------------------------------------------- IndexedDB (tarayıcı paketleri + eklenti depoları)
const DB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return needStorage().then(() => new Promise((res, rej) => {
      try {
        const r = indexedDB.open('voltcad-plugins', 1);
        r.onupgradeneeded = () => { r.result.createObjectStore('pkg', { keyPath: 'id' }); r.result.createObjectStore('data'); };
        r.onsuccess = () => { this.db = r.result; res(this.db); };
        r.onerror = () => rej(r.error);
      } catch (e) { rej(e); }
    }));
  },
  async req(store, mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => { const tx = db.transaction(store, mode); const q = fn(tx.objectStore(store)); tx.oncomplete = () => res(q?.result); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
  },
  all: () => DB.req('pkg', 'readonly', (s) => s.getAll()),
  put: (rec) => DB.req('pkg', 'readwrite', (s) => s.put(rec)),
  del: (id) => DB.req('pkg', 'readwrite', (s) => s.delete(id)),
  getData: (id) => DB.req('data', 'readonly', (s) => s.get(id)),
  setData: (id, v) => DB.req('data', 'readwrite', (s) => s.put(v, id)),
  delData: (id) => DB.req('data', 'readwrite', (s) => s.delete(id)),
};

// ---------------------------------------------------------------- diyalog sırası
// Açılıştaki "kurtarma" ve diğer diyaloglarla çakışmamak için: sayfa açılışından ≥ 1 sn sonra ve #dlg boşken açılır; sırayla.
let dlgChain = Promise.resolve();
async function waitDlgFree() {
  while (true) {
    // önce bir görev bekle: önceki diyaloğun "close" olayı (eşzamansız) yeni diyaloğun onclose'unu tetiklemesin
    await sleep(60);
    const d = document.getElementById('dlg');
    if ((!d || !d.open) && performance.now() > 1000) return;
    await sleep(90);
  }
}
/** #dlg boşalınca açılan openDlg / confirm (zincirleme diyaloglar birbirini kapatmasın) */
const openQ = async (build) => { await waitDlgFree(); return H().openDlg(build); };
const confirmQ = async (...a) => { await waitDlgFree(); return H().confirm(...a); };
function queued(fn) { const p = dlgChain.then(async () => { await waitDlgFree(); return fn(); }); dlgChain = p.catch(() => {}); return p; }
const btn = (label, onclick, cls = 'btn') => H().h('button', { class: cls, type: 'button', onclick }, label);

// ---------------------------------------------------------------- çalışma zamanı
/** Form'a öğe ekler (null / false atlanır — Element.append bunları "null" metni olarak eklerdi) */
const add = (f, ...kids) => f.append(...kids.flat().filter((x) => x != null && x !== false));
/** id → kayıt: {id, raw, code, manifest, check, source, hash, sig, decision, status, error, grants, worker, ch, panels, cmdNames, log} */
const RT = new Map();
let rootPath = null, scanned = false, scanError = '', changeSub = null, discoverOverride = null;
const STATUS = { running: t('çalışıyor'), stopped: t('durduruldu'), disabled: t('devre dışı'), blocked: t('engellendi'), pending: t('onay bekliyor'), invalid: t('hatalı'), error: t('hata'), starting: t('başlatılıyor'), unresponsive: t('yanıt vermiyor') };

async function verifiers() {
  const v = [P.webcryptoVerify];
  const D = desktop();
  if (D) v.push(async (m, s, k) => D.plugins.verify({ message: P.bytesToBase64(m), signature: P.bytesToBase64(s), publicKey: P.bytesToBase64(k) }));
  return v;
}

/** Paket kaynaklarını oku (masaüstü klasörü ya da IndexedDB) → ham kayıtlar */
async function discover() {
  if (discoverOverride) return discoverOverride();
  const out = [];
  const D = desktop();
  if (D) {
    const r = await D.plugins.list();
    rootPath = r?.root || null;
    for (const p of r?.plugins || []) {
      const rec = { source: { kind: 'folder', path: p.path, dir: p.dir }, code: p.code || '', raw: null, loadError: p.error || null };
      if (!rec.loadError) {
        try { rec.raw = JSON.parse(String(p.manifest).replace(/^\uFEFF/, '')); } catch (err) { rec.loadError = t('manifest.json geçerli JSON değil: {message}', { message: err.message }); }
        if (rec.raw && p.signature && rec.raw.signature == null) { try { rec.raw.signature = JSON.parse(String(p.signature).replace(/^\uFEFF/, '')); } catch { rec.loadError = t('signature.json geçerli JSON değil'); } }
      }
      out.push(rec);
    }
  } else {
    const list = await DB.all(); // okunamazsa hata refresh'e gider: "kurulu eklenti yok" denmez, çalışanlar durdurulmaz
    for (const p of list || []) out.push({ source: { kind: 'idb', file: p.fileName || '' }, raw: p.manifest, code: p.code || '', loadError: null });
  }
  return out;
}

/** Kaynakları tara, doğrula, güven kararını ver; gerekirse onay sor ve başlat */
async function refresh({ ask = true } = {}) {
  let found;
  try { found = await discover(); scanError = ''; } catch (err) { scanError = t('Kurulu eklentiler okunamadı: {message}', { message: err?.message || String(err) }); throw new Error(scanError); }
  const keys = trustedKeys(), vf = await verifiers();
  const seen = new Set();
  const tp = P.parseTrustedPaths(SEC.trustedPaths);
  const toAsk = [];
  // aynı kimlikli birden çok klasör: kimlikle aynı adlı klasör (PLUGINLOAD'ın kurduğu yer) kazanır, diğerleri gölgelenir
  const pick = P.pickPluginSources(found.map((f) => ({ id: typeof f.raw?.id === 'string' ? f.raw.id : null, dir: f.source.dir ?? null })));
  for (const [fi, f] of found.entries()) {
    if (!pick.keep.has(fi)) { console.warn('Aynı kimlikli eklenti klasörü yok sayıldı:', f.source.path || f.source.dir || f.source.file); continue; }
    const dupes = (pick.duplicates.get(f.raw?.id) || []).map((x) => found[x.index].source.path || x.dir || '?');
    const check = f.raw ? P.validateManifest(f.raw) : { ok: false, errors: [f.loadError || t('Manifest okunamadı')], warnings: [] };
    const id = check.manifest?.id || (typeof f.raw?.id === 'string' ? f.raw.id : `?${f.source.dir || f.source.file || RT.size}`);
    if (seen.has(id)) { console.warn('Aynı kimlikli ikinci eklenti yok sayıldı:', id); continue; }
    seen.add(id);
    let e = RT.get(id);
    const hash = check.ok ? P.packageHash(f.raw, f.code) : null;
    if (e && e.hash === hash && e.worker) { // değişmemiş, çalışıyor — imza güveni yine de yenilenir (TRUSTEDKEYS değişmiş olabilir)
      e.source = f.source; e.dupes = dupes;
      e.sig = await P.checkSignature(f.raw, f.code, keys, vf);
      continue;
    }
    if (e?.worker) stop(e, STATUS.stopped);
    e = { id, raw: f.raw, code: f.code, manifest: check.manifest, check, source: f.source, hash, panels: new Map(), cmdNames: [], log: [], status: STATUS.invalid, error: f.loadError || (check.ok ? null : check.errors.join(' · ')), grants: [], dupes };
    RT.set(id, e);
    if (!check.ok) continue;
    e.sig = await P.checkSignature(f.raw, f.code, keys, vf);
    toAsk.push(e);
  }
  for (const id of [...RT.keys()]) if (!seen.has(id)) { const e = RT.get(id); stop(e); RT.delete(id); }
  scanned = true;
  for (const e of [...RT.values()].filter((x) => x.manifest)) await evaluate(e, { ask: ask && toAsk.includes(e) });
  renderTab();
}

/** Güven kararı (ayar değişince çalışan eklentiler de yeniden değerlendirilir) */
async function evaluate(e, { ask = false, manual = false } = {}) {
  const st = pluginState()[e.id] || {};
  const inTrustedPath = e.source.kind === 'folder' && P.isPathTrusted(e.source.path, P.parseTrustedPaths(SEC.trustedPaths));
  const d = P.decideLoad({ secureload: SEC.secureload, inTrustedPath, sig: e.sig?.status || 'none', consent: st.hash ? st : null, hash: e.hash, enabled: st.enabled !== false });
  e.decision = d;
  if (d.action === 'skip') { if (e.worker) stop(e); e.status = STATUS.disabled; return; }
  if (d.action === 'block') { if (e.worker) stop(e); e.status = STATUS.blocked; e.error = d.reasons.join(' · '); return; }
  // nabzı kesilen eklenti ayar değişikliğiyle kendiliğinden yeniden başlatılmaz (yalnız ▶ / Yenile ile)
  if (d.action === 'load') { if (!e.worker && (manual || e.status !== STATUS.unresponsive)) { const g = P.grantedSubset(e.manifest.permissions, st.grants); start(e, g, SP.normAsk(st.ask, g)); } return; }
  if (e.worker) return; // çalışırken (aynı özet) yeniden sorulmaz
  e.status = STATUS.pending;
  if (ask) await consentFlow(e);
}

async function consentFlow(e) {
  const r = await queued(() => consentDialog(e));
  if (!r) return;
  if (r.disable) { patchState(e.id, { enabled: false }); e.status = STATUS.disabled; renderTab(); return; }
  if (r.trustKey && e.raw?.signature?.publicKey) {
    try { writeJson(KEY_KEYS, P.addTrustedKey(trustedKeys(), { name: e.manifest.author || e.manifest.name, publicKey: e.raw.signature.publicKey })); e.sig = { ...e.sig, status: 'valid-trusted' }; } catch (err) { toast(t('Anahtar eklenemedi: {message}', { message: err.message }), true); }
  }
  if (!r.allow) return;
  const ask = SP.normAsk(r.ask, r.grants);
  patchState(e.id, { enabled: true, hash: e.hash, grants: r.grants, ask, at: Date.now() });
  start(e, r.grants, ask);
  renderTab();
}

function start(e, grants, ask = []) {
  if (!HAS_DOM || typeof Worker === 'undefined') { e.status = STATUS.error; e.error = t('Bu ortamda Web Worker yok'); return; }
  const m = e.manifest;
  e.grants = grants;
  e.ask = SP.normAsk(ask, grants);
  e.error = null;
  e.status = STATUS.starting;
  let url = null, w;
  try {
    const src = P.sandboxWorkerSource(e.code, { id: m.id, name: m.name, version: m.version, apiVersion: m.apiVersion, grants });
    url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    w = new Worker(url, { name: 'eklenti:' + m.id });
  } catch (err) { e.status = STATUS.error; e.error = t('Başlatılamadı: {error}', { error: err?.message || err }); if (url) URL.revokeObjectURL(url); return; }
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  e.worker = w;
  e.ch = P.createHostChannel({
    manifest: m, grants, post: (x) => w.postMessage(x), handlers: handlersFor(e),
    onReady: () => { e.status = STATUS.running; renderTab(); },
    onError: (s) => { logLine(e, 'HATA: ' + s); e.error = s; renderTab(); },
    onLog: (s) => logLine(e, s),
    ask: e.ask, confirm: (req) => queued(() => askDialog(e, req)),
    onPong: (n) => e.wd?.pong(n),
    onNetAttempt: (a) => { netLog.append({ ...a, plugin: m.id }); logLine(e, t('Ağ isteği engellendi: {method} {url} ({reason})', { method: a.method, url: String(a.url).slice(0, 200), reason: netReasonText(a.reason) })); },
  });
  // nabız bekçisi: Worker yanıt veremez hâle gelirse (sonsuz döngü, kilitlenme) eklenti uyarıyla durdurulur
  const ch = e.ch;
  e.wd = SP.createWatchdog({ ping: (n) => ch.ping(n), onDead: (info) => { if (e.ch === ch) unresponsive(e, info); } });
  e.wd.start();
  e.status = STATUS.running;
  w.onmessage = (ev) => { e.ch?.receive(ev.data); };
  w.onmessageerror = () => logLine(e, t('Çözülemeyen ileti'));
  w.onerror = (ev) => { ev.preventDefault?.(); e.error = ev.message || t('Çalışma hatası'); logLine(e, 'HATA: ' + e.error); renderTab(); };
  logLine(e, t('Başlatıldı — izinler: {v}', { v: grants.length ? grants.join(', ') : t('yok') }));
}

function stop(e, status = STATUS.stopped) {
  try { e.worker?.terminate(); } catch { /* yok */ }
  e.ch?.dispose();
  e.wd?.stop();
  e.worker = null; e.ch = null; e.wd = null;
  for (const n of e.cmdNames) if (String(registry.commands[n] ?? '').startsWith(`plugin:${e.id}:`)) delete registry.commands[n];
  for (const k of Object.keys(registry.actions)) if (k.startsWith(`plugin:${e.id}:`)) delete registry.actions[k];
  e.cmdNames = [];
  e.panels.clear();
  e.status = status;
  renderTab();
}
/** Nabız kesildi: Worker sonlandırılır, kullanıcı uyarılır (onay kaydı korunur; ▶ ile yeniden başlatılabilir) */
function unresponsive(e, info) {
  const s = Math.round((info?.silentMs || 0) / 1000);
  stop(e, STATUS.unresponsive);
  e.error = t('Yanıt vermiyor: nabız {s} sn kesildi, eklenti durduruldu (sonsuz döngü ya da kilitlenme olabilir)', { s });
  logLine(e, 'HATA: ' + e.error);
  toast(t('{name} yanıt vermiyor, durduruldu ({s} sn)', { name: e.manifest?.name || e.id, s }), true);
  renderTab();
}
const actionOf = (e, name) => `plugin:${e.id}:${name}`;
function logLine(e, s) { e.log.push(`${new Date().toLocaleTimeString(numLocale())}  ${s}`); if (e.log.length > 200) e.log.shift(); }

// ---- eklenti çağrılarının uygulama tarafı ----
const SAVE_EXT = /\.(txt|csv|tsv|json|xml|dxf|svg|md|lsp|scr|log)$/i;
const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
function handlersFor(e) {
  const m = e.manifest;
  const tag = `EKLENTI:${m.id}`;
  const afterEdit = () => { const h = H(); h?.editor?.selectionChanged?.(); h?.renderLayers?.(); h?.renderer?.request?.(); };
  const optsOf = (o, label) => ({ dryRun: !!(isObj(o) && o.dryRun), label: `${m.name}: ${String((isObj(o) && o.label) || label).slice(0, 80)}`, cmd: tag });
  return {
    'drawing.query': ([f]) => getApi().query(isObj(f) ? f : {}),
    'drawing.entget': ([uid]) => getApi().entget(uid),
    'drawing.getvar': ([n]) => getApi().getvar(String(n ?? '')),
    'drawing.entmod': ([uid, patch, o]) => { const r = getApi().entmod(uid, patch, optsOf(o, t('nesne değiştir'))); afterEdit(); return r; },
    'drawing.applyOps': ([ops, o]) => { const r = getApi().applyOps(ops, optsOf(o, t('değişiklik'))); afterEdit(); return r; },
    'drawing.setvar': ([n, v]) => { const r = getApi().setvar(String(n ?? ''), v); afterEdit(); return r; },
    'commands.register': ([name, decl]) => {
      const names = [decl.name, ...decl.aliases];
      const act = actionOf(e, decl.name);
      for (const n of names) {
        const cur = registry.commands[n];
        if (COMMANDS[n] || (cur && cur !== act) || H()?.app?.aliases?.[n]) throw new Error(t('{name} komutu zaten var — eklenti komutu yerleşik / başka komutu örtemez', { name: n }));
      }
      registry.actions[act] = () => { if (e.ch?.emit('command', { name: decl.name })) logLine(e, `Komut: ${decl.name}`); else msg(t('{name}: eklenti çalışmıyor', { name: decl.name }), true); };
      for (const n of names) { registry.commands[n] = act; e.cmdNames.push(n); }
      logLine(e, t('Komut eklendi: {names}', { names: names.join(', ') }));
      return true;
    },
    'commands.unregister': ([name]) => {
      const act = actionOf(e, name);
      for (const n of [...e.cmdNames]) if (registry.commands[n] === act) { delete registry.commands[n]; e.cmdNames.splice(e.cmdNames.indexOf(n), 1); }
      delete registry.actions[act];
      return true;
    },
    'ui.panel': ([spec]) => { e.panels.set(spec.id, { ...spec, values: {} }); renderTab(true); return true; },
    'ui.closePanel': ([id]) => { e.panels.delete(id); renderTab(); return true; },
    'ui.toast': ([s, err]) => { toast(`${m.name}: ${s}`, err); return true; },
    'files.open': ([o]) => fileOpenDialog(e, isObj(o) ? o : {}),
    'files.save': ([name, data, mime]) => fileSaveDialog(e, name, data, mime),
    'storage.get': async ([k]) => { const s = (await DB.getData(m.id)) || {}; return Object.prototype.hasOwnProperty.call(s, k) ? JSON.parse(s[k]) : null; },
    'storage.set': async ([k, v]) => { const s = (await DB.getData(m.id)) || {}; await DB.setData(m.id, P.storageSet(s, k, v)); return true; },
    'storage.remove': async ([k]) => { const s = { ...((await DB.getData(m.id)) || {}) }; delete s[k]; await DB.setData(m.id, s); return true; },
    'storage.keys': async () => Object.keys((await DB.getData(m.id)) || {}),
    'net.fetch': async ([req]) => {
      logLine(e, t('Ağ: {method} {url}', { method: req.init.method, url: req.url }));
      const size = req.init.body != null ? P.utf8(req.init.body).length : 0;
      const nl = (x) => netLog.append({ plugin: m.id, url: req.url, method: req.init.method, size, ...x });
      // eklenti başına ağ ilkesi (kapıdan önce): "kapalı" ise hiç istek çıkmaz
      const pol = SP.netPolicyDecision({ mode: netMode(m.id), readsDrawing: e.grants.includes('read-drawing') });
      if (!pol.allow) { nl({ result: 'blocked', reason: 'policy' }); throw Object.assign(new Error(t('Bu eklentinin ağ erişimi kapalı (Eklenti yöneticisi → Ağ)')), { code: 'EPERM' }); }
      // yayımcının metni (köken amacı, yoksa KVKK beyanındaki amaç) yalnız istek özetinde ve "yayımcının beyanı" etiketiyle
      // gösterilir; kapının rıza diyaloğundaki "Amaç" satırı uygulamanın sabit metnidir (yayımcı onu taklit edemesin)
      const purpose = m.networkPurposes?.find((x) => x.origin === new URL(req.url).origin)?.purpose || m.privacy?.purpose || '';
      const summary = [purpose ? t('Yayımcının beyanı: {purpose}', { purpose }) : '', pol.warn ? t('Dikkat: bu eklenti çizimi okuma iznine de sahip; gönderilen içerik çizim verisi içerebilir.') : ''].filter(Boolean).join(' ');
      // çıkış kapısı (src/privacy/egress.js): rıza + her istekte önizleme + denetim kaydı; masaüstünde ana süreçten gider
      let res;
      try {
        res = await egressSend({ target: { id: `plugin:${m.id}`, label: t('Eklenti: {name}', { name: m.name }), origins: m.network, kind: 'plugin', purpose: t('Eklentinin manifestte bildirdiği adreslere ağ isteği') }, url: req.url, method: req.init.method, headers: req.init.headers, body: req.init.body ?? null, redirect: 'error', summary });
      } catch (err) { nl(SP.egressResult(err)); throw err; }
      nl({ result: 'sent', status: Number.isInteger(res?.status) ? res.status : null });
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length > P.LIMITS.fetchResponseBytes) throw new Error(t('Yanıt çok büyük'));
      return { ok: res.ok, status: res.status, contentType: res.headers.get('content-type') || '', text: P.decodeUtf8(buf) };
    },
  };
}

function fileOpenDialog(e, o) {
  const exts = (Array.isArray(o.accept) ? o.accept : []).map((x) => String(x).replace(/^\./, '').toLowerCase()).filter((x) => /^[a-z0-9]{1,8}$/.test(x)).slice(0, 10);
  const H0 = H();
  // Dosya, pencere KAPANDIKTAN sonra seçilir: close() pencerenin yanıtını null yapar, sonradan verilen yanıt yok sayılırdı.
  // Seçim diyalog sırasının dışındadır: yanıtlanmayan dosya penceresi LISP / izin sorularını bekletmesin
  const pick = async () => {
    try {
      let name, bytes;
      const D = desktop();
      if (D) { const r = await D.openFile(exts.length ? [{ name: t('Dosya'), extensions: exts }] : undefined); if (!r) return null; name = r.name; bytes = new Uint8Array(r.data); }
      else {
        const file = await new Promise((res) => { const i = H0.h('input', { type: 'file', accept: exts.map((x) => '.' + x).join(',') }); i.onchange = () => res(i.files[0] || null); i.oncancel = () => res(null); i.click(); });
        if (!file) return null;
        name = file.name; bytes = new Uint8Array(await file.arrayBuffer());
      }
      if (bytes.length > 16 * 1048576) { toast(t('Dosya çok büyük (en çok 16 MB)'), true); return null; }
      logLine(e, t('Dosya verildi: {name}', { name }));
      return o.binary ? { name, base64: P.bytesToBase64(bytes) } : { name, text: P.decodeUtf8(bytes) };
    } catch (err) { toast(t('Dosya okunamadı: {message}', { message: err.message }), true); return null; }
  };
  return queued(() => H0.openDlg((f, resolve, close) => {
    add(f, H0.h('h2', {}, t('{name} bir dosya istiyor', { name: e.manifest.name })),
      H0.h('p', { class: 'muted' }, t('Seçeceğiniz dosyanın içeriği eklentiye verilecek{v}. Başka dosyalara erişemez.', { v: exts.length ? ` (${exts.map((x) => '.' + x).join(', ')})` : '' })),
      H0.h('div', { class: 'actions' }, btn(t('Vazgeç'), () => { resolve(null); close(); }), btn(t('Dosya seç…'), () => { resolve(true); close(); }, 'btn primary')));
  })).then((ok) => (ok ? pick() : null));
}

function fileSaveDialog(e, name0, data, mime) {
  const H0 = H();
  let name = String(name0 ?? '').split(/[\\/]/).pop().replace(/[<>:"|?*\u0000-\u001f]/g, '_').slice(0, 100);
  if (!SAVE_EXT.test(name)) return Promise.reject(new Error(t('İzin verilen uzantılar: .txt .csv .tsv .json .xml .dxf .svg .md .lsp .scr .log')));
  let payload;
  if (typeof data === 'string') payload = data;
  else if (isObj(data) && typeof data.base64 === 'string') payload = P.base64ToBytes(data.base64);
  else return Promise.reject(new Error(t('Veri metin ya da {base64} olmalı')));
  if ((payload.length || 0) > 32 * 1048576) return Promise.reject(new Error(t('Dosya çok büyük')));
  return queued(() => H0.openDlg((f, resolve, close) => {
    add(f, H0.h('h2', {}, t('{name} bir dosya kaydetmek istiyor', { name: e.manifest.name })),
      H0.h('p', { class: 'muted' }, t('Dosya: {name} ({v} KB). Konumu siz seçersiniz.', { name, v: Math.ceil((payload.length || 0) / 1024) })),
      H0.h('div', { class: 'actions' }, btn(t('Vazgeç'), () => { resolve(false); close(); }), btn(t('Kaydet…'), () => { resolve(true); close(); }, 'btn primary')));
  })).then(async (ok) => {
    if (!ok) return false;
    try { const ext = name.split('.').pop(); const r = await H0.saveBlob(name, payload, typeof mime === 'string' && /^[a-z]+\/[a-z0-9.+-]+$/i.test(mime) ? mime : 'text/plain', [{ name: ext.toUpperCase(), extensions: [ext] }]); if (r) logLine(e, t('Dosya kaydedildi: {name}', { name })); return !!r; } catch (err) { toast(err.message, true); return false; }
  });
}

// ---------------------------------------------------------------- onay diyaloğu
const RISK_TEXT = { yüksek: t('risk: yüksek'), orta: t('risk: orta'), düşük: t('risk: düşük') };
const RISK_CLS = { yüksek: 'color:var(--danger,#d64545);font-weight:600', orta: 'color:var(--accent2,#d9a400)', düşük: 'opacity:.8' };
function srcText(e) { return e.source.kind === 'folder' ? t('Klasör: {path}', { path: e.source.path }) : t('Tarayıcı deposu{v}', { v: e.source.file ? t(' (dosya: {file})', { file: e.source.file }) : '' }); }
function sigText(e) { const s = e.sig || { status: 'none' }; return `${P.SIG_TEXT[s.status] || s.status}${s.fingerprint ? t(' · parmak izi {fingerprint}', { fingerprint: s.fingerprint }) : ''}${s.keyName ? ` · ${s.keyName}` : ''}`; }

function consentDialog(e) {
  const { h } = H(); const openDlg = openQ;
  const m = e.manifest, d = e.decision || { warnings: [], reasons: [] };
  const prev = new Set(pluginState()[e.id]?.grants || m.permissions);
  const prevAsk = new Set(pluginState()[e.id]?.ask || []);
  return openDlg((f, resolve, close) => {
    const boxes = m.permissions.map((p) => {
      const P0 = P.PERMISSIONS[p];
      const cb = h('input', { type: 'checkbox', checked: prev.has(p) });
      const netList = (m.networkPurposes || []).map((x) => (x.purpose ? `${x.origin} (${x.purpose})` : x.origin)).join(', ') || m.network.join(', ');
      const extra = p === 'network' ? ` — ${netList}` : p === 'commands' ? ` — ${m.commands.map((c) => c.name).join(', ')}` : p === 'ui-panels' && m.panels.length ? ` — ${m.panels.map((x) => x.title).join(', ')}` : '';
      const reason = m.permissionReasons?.[p];
      // "her seferinde sor" (Dalga 4D): izin verilir ama her çağrıdan önce önizlemeyle sorulur
      const askCb = SP.ASKABLE.includes(p) ? h('input', { type: 'checkbox', checked: prevAsk.has(p) }) : null;
      const netNote = p === 'network' ? h('span', { class: 'muted' }, h('br'), t('Her istek gönderilmeden önce çıkış kapısı önizlemesiyle sorulur; Eklenti yöneticisinden ağ erişimini tümüyle kapatabilirsiniz.')) : null;
      return { p, cb, askCb, el: h('label', { style: 'display:flex;gap:6px;align-items:flex-start;margin:3px 0' }, cb, h('span', {}, h('b', {}, P0.label), ` (${p}) `, h('span', { style: RISK_CLS[P0.risk] || '' }, RISK_TEXT[P0.risk] || P0.risk), h('br'), h('span', { class: 'muted' }, P0.desc + extra),
        reason ? h('span', {}, h('br'), h('i', {}, t('Yayımcının gerekçesi: {reason}', { reason }))) : null,
        askCb ? h('span', { style: 'display:flex;gap:6px;margin-top:2px' }, askCb, t('Her seferinde sor (her değişiklikten önce özetini gösterip onayınızı ister)')) : null, netNote)) };
    });
    const trustCb = e.sig?.status === 'valid-untrusted' ? h('input', { type: 'checkbox' }) : null;
    const grants = () => boxes.filter((b) => b.cb.checked).map((b) => b.p);
    const askList = () => boxes.filter((b) => b.cb.checked && b.askCb?.checked).map((b) => b.p);
    const pv = m.privacy;
    // KVKK 6698 md. 10 aydınlatma yükümlülüğü: manifest v2 "privacy" alanı (yayımcının beyanı; VoltCAD doğrulamaz)
    const privacyEl = pv ? h('div', { style: 'border:1px solid var(--line);border-radius:4px;padding:6px;margin:6px 0' },
      h('div', { class: 'section-title' }, t('Kişisel veri ve çizim verisi aydınlatması (yayımcının beyanı)')),
      h('p', { class: 'muted', style: 'margin:2px 0' }, t('Veri sorumlusu: {v}', { v: pv.controller })),
      h('p', { class: 'muted', style: 'margin:2px 0' }, t('Amaç: {purpose}', { purpose: pv.purpose })),
      h('p', { class: 'muted', style: 'margin:2px 0' }, t('Alıcılar: {v}', { v: pv.recipients })),
      pv.retention ? h('p', { class: 'muted', style: 'margin:2px 0' }, t('Saklama süresi: {v}', { v: pv.retention })) : null,
      pv.contact ? h('p', { class: 'muted', style: 'margin:2px 0' }, t('Başvuru: {v}', { v: pv.contact })) : null,
      h('p', { class: 'note', style: 'margin:2px 0' }, t('Bu beyan VoltCAD tarafından denetlenmemiştir. Veri yalnız sizin onayınızla ve her gönderimde önizlemeyle çıkar.')))
      : m.permissions.includes('network') ? h('p', { class: 'note', style: 'color:var(--danger,#d64545)' }, t('Eklenti ağ erişimi istiyor ama veri işleme beyanı (manifest v2 "privacy") yok.')) : null;
    add(f, 
      h('h2', {}, t('Eklenti izni — {name}', { name: m.name })),
      h('p', {}, h('b', {}, `${m.name} ${m.version}`), ` · ${m.id}${m.author ? ` · ${m.author}` : ''}`),
      m.description ? h('p', { class: 'muted' }, m.description) : null,
      h('p', { class: 'muted', style: 'word-break:break-all' }, srcText(e)),
      h('p', {}, t('İmza: '), h('span', { style: e.sig?.status === 'valid-trusted' ? 'color:var(--link)' : '' }, sigText(e))),
      ...d.reasons.map((r) => h('p', { class: 'muted' }, r)),
      ...d.warnings.map((w) => h('p', { style: 'color:var(--danger,#d64545)' }, '⚠ ' + w)),
      h('div', { class: 'section-title' }, m.permissions.length ? t('İstenen izinler (işaretini kaldırdığınız izin verilmez)') : t('Eklenti hiçbir izin istemiyor')),
      ...boxes.map((b) => b.el),
      privacyEl,
      trustCb ? h('label', { style: 'display:flex;gap:6px;margin-top:6px' }, trustCb, t('Bu yayımcı anahtarını güvenilir listeye ekle ({fingerprint})', { fingerprint: e.sig.fingerprint })) : null,
      h('p', { class: 'note' }, t('Eklenti ayrı bir iş parçacığında, ağ ve disk erişimi kapalı olarak çalışır; yalnız verdiğiniz izinler kadar işlem yapabilir. Tarayıcıda çalışan üçüncü taraf kod yine de tümüyle güvenli sayılamaz: yalnız tanıdığınız kaynaklardan eklenti yükleyin.')),
      h('div', { class: 'actions' },
        btn(t('Devre dışı bırak'), () => { resolve({ disable: true }); close(); }),
        btn(t('Bu kez yükleme'), () => { resolve({ allow: false, trustKey: !!trustCb?.checked }); close(); }),
        btn(t('İzin ver ve yükle'), () => { resolve({ allow: true, grants: grants(), ask: askList(), trustKey: !!trustCb?.checked }); close(); }, 'btn primary')));
  });
}

// ---------------------------------------------------------------- "her seferinde sor" onayı (Dalga 4D)
/** Kısaltılmış ad listesi: ilk 5 ad (her biri en çok 40 karakter) + "+N" */
function clipNames(list, max = 5) {
  const a = (Array.isArray(list) ? list : []).map((x) => String(x).slice(0, 40));
  return a.slice(0, max).join(', ') + (a.length > max ? ` (+${a.length - max})` : '');
}
/**
 * Değişiklik özeti: applyOps için dryRun (belge değişmez), entmod / setvar için hedef. api: test için (varsayılan getApi()).
 * ops.js özeti UID / ad DİZİLERİDİR ({added, modified, deleted, vars, layers, blocks, order}): sayılar gösterilir, katman /
 * sistem değişkeni / blok adları kısaltılarak listelenir, çizim sırası değişiyorsa belirtilir.
 */
function askSummary(req, api = null) {
  const [a0, a1] = req.args || [];
  if (req.method === 'drawing.applyOps') {
    const n = Array.isArray(a0) ? a0.length : 0;
    let s = tn('{n} işlem', n, { n });
    try {
      const r = (api || getApi()).applyOps(a0, { dryRun: true, label: 'önizleme', cmd: 'EKLENTI:onizleme' });
      const su = r?.summary;
      if (su) {
        const len = (x) => (Array.isArray(x) ? x.length : 0);
        const parts = [t('eklenecek {a}, değişecek {m}, silinecek {d} nesne', { a: len(su.added), m: len(su.modified), d: len(su.deleted) })];
        if (len(su.layers)) parts.push(t('katmanlar: {names}', { names: clipNames(su.layers) }));
        if (len(su.vars)) parts.push(t('sistem değişkenleri: {names}', { names: clipNames(su.vars) }));
        if (len(su.blocks)) parts.push(t('bloklar: {names}', { names: clipNames(su.blocks) }));
        if (su.order) parts.push(t('çizim sırası değişecek'));
        if (r.noop) parts.push(t('belgede değişiklik yok'));
        s += ' · ' + parts.join(' · ');
      }
    } catch (err) { s += ' · ' + t('önizleme yapılamadı: {message}', { message: String(err?.message || err).slice(0, 200) }); }
    return s;
  }
  if (req.method === 'drawing.entmod') return t('Nesne {uid} değiştirilecek: {fields}', { uid: String(a0 ?? '').slice(0, 40), fields: isObj(a1) ? Object.keys(a1).slice(0, 12).join(', ') : '—' });
  if (req.method === 'drawing.setvar') return t('Sistem değişkeni {name} = {value}', { name: String(a0 ?? '').slice(0, 40), value: String(JSON.stringify(a1) ?? '').slice(0, 80) });
  return req.method;
}
function askDialog(e, req) {
  if (!HAS_DOM || !H()?.openDlg) return Promise.resolve('deny');
  const { h } = H();
  const label = P.PERMISSIONS[req.permission]?.label || req.permission;
  return H().openDlg((f, resolve, close) => {
    add(f, h('h2', {}, t('{name} çizimi değiştirmek istiyor', { name: e.manifest.name })),
      h('p', {}, askSummary(req)),
      h('p', { class: 'muted' }, t('İzin: {label} — "her seferinde sor" kipinde. Onaylarsanız değişiklik tek geri alma adımı olarak uygulanır.', { label })),
      h('div', { class: 'actions' },
        btn(t('Bu oturumda sorma'), () => { resolve('session'); close(); }),
        btn(t('Uygula'), () => { resolve('allow'); close(); }),
        btn(t('Reddet'), () => { resolve('deny'); close(); }, 'btn primary')));
  }).then((v) => { logLine(e, t('Onay sorusu ({method}): {answer}', { method: req.method, answer: SP.normAnswer(v) })); return SP.normAnswer(v); });
}

// ---------------------------------------------------------------- ağ günlüğü (Dalga 4D)
// günlükte dile bağlı olmayan kodlar saklanır; metin gösterim anında (etkin dilde) üretilir
const netResultText = (r) => ({ sent: t('gönderildi'), denied: t('rıza yok'), cancelled: t('iptal'), blocked: t('engellendi'), error: t('hata') }[r] || String(r ?? ''));
/** Neden kodu → metin (SP.NETLOG_REASONS); bilinmeyen / serbest metin ('error' sonucu, eski kayıt) olduğu gibi */
function netReasonText(r) {
  const T = {
    permission: t('ağ izni verilmedi'), undeclared: t('manifestte bildirilmemiş adres'), request: t('geçersiz istek'),
    policy: t('ağ erişimi kapalı'), consent: t('veri gönderme izni yok'), preview: t('önizlemede iptal edildi'),
    origin: t('adres izinli değil'), csp: t('güvenlik ilkesi (CSP) engelledi'), gate: t('çıkış kapısı yok'), target: t('geçersiz hedef'),
  };
  return Object.prototype.hasOwnProperty.call(T, r) ? T[r] : String(r ?? '');
}
async function netLogDialog(pluginId = null) {
  const { h } = H(); const openDlg = openQ;
  let again = false;
  await openDlg((f, resolve, close) => {
    const list = netLog.list({ plugin: pluginId }).slice(-300).reverse();
    const stats = SP.netLogStats(netLog.list({ plugin: pluginId }));
    const nameOf = (id) => RT.get(id)?.manifest?.name || id;
    add(f, h('h2', {}, pluginId ? t('Ağ günlüğü — {name}', { name: nameOf(pluginId) }) : t('Eklenti ağ günlüğü')),
      h('p', { class: 'muted' }, t('Bu cihazda tutulur; istek gövdesi, başlıklar ve adresin sorgu kısmı saklanmaz. En çok {n} kayıt, {d} gün.', { n: SP.NETLOG_MAX, d: SP.NETLOG_RETENTION_DAYS })),
      Object.keys(stats).length ? h('p', {}, ...Object.entries(stats).map(([id, s]) => h('span', { style: 'margin-right:12px' }, h('b', {}, nameOf(id)), ': ', t('gönderilen {a}, engellenen {b}, reddedilen {c}', { a: s.sent, b: s.blocked, c: s.denied + s.cancelled })))) : null,
      list.length ? h('div', { style: 'max-height:50vh;overflow:auto' }, h('table', { class: 'co-table', style: 'border-collapse:collapse;font-size:12px' },
        h('thead', {}, h('tr', {}, ...[t('Zaman'), t('Eklenti'), t('Yöntem'), t('Adres'), t('Boyut'), t('Sonuç')].map((x) => h('th', { style: 'text-align:left;padding:2px 8px 2px 0' }, x)))),
        h('tbody', {}, ...list.map((x) => h('tr', {},
          h('td', { style: 'white-space:nowrap;padding-right:8px' }, new Date(x.at).toLocaleString(numLocale())),
          h('td', { style: 'padding-right:8px' }, nameOf(x.plugin)),
          h('td', { style: 'padding-right:8px' }, x.method),
          h('td', { style: 'padding-right:8px;word-break:break-all' }, (x.origin || '—') + (x.path || '')),
          h('td', { style: 'padding-right:8px' }, String(x.size)),
          h('td', {}, `${netResultText(x.result)}${x.status ? ` (${x.status})` : ''}${x.reason ? ` · ${netReasonText(x.reason)}` : ''}`)))))) : h('p', { class: 'muted' }, t('Kayıt yok.')),
      h('div', { class: 'actions' },
        btn(t('Günlüğü temizle'), async () => { resolve(null); close(); if (await confirmQ(t('Ağ günlüğünü temizle'), pluginId ? t('"{name}" eklentisinin ağ günlüğü silinsin mi?', { name: nameOf(pluginId) }) : t('Bütün eklentilerin ağ günlüğü silinsin mi?'), t('Temizle'))) { netLog.clear(pluginId); again = true; } }),
        btn(t('Kapat'), () => { resolve(null); close(); }, 'btn primary')));
  });
  if (again) return netLogDialog(pluginId);
}

// ---------------------------------------------------------------- kurulum / kaldırma
async function pickPackage() {
  const D = desktop(), H0 = H();
  if (D) { const r = await D.openFile([{ name: t('VoltCAD eklentisi'), extensions: ['vcplugin', 'zip', 'js'] }]); return r ? { name: r.name, data: new Uint8Array(r.data) } : null; }
  const file = await new Promise((res) => { const i = H0.h('input', { type: 'file', accept: '.vcplugin,.zip,.js' }); i.onchange = () => res(i.files[0] || null); i.oncancel = () => res(null); i.click(); });
  return file ? { name: file.name, data: new Uint8Array(await file.arrayBuffer()) } : null;
}

export async function installPackage(name, data) {
  let pkg;
  try { pkg = P.parsePluginPackage(name, data); } catch (err) { toast(err.message, true); return false; }
  const v = P.validateManifest(pkg.manifest);
  if (!v.ok) { await queued(() => H().app.showText?.(t('Eklenti kurulamadı'), `${name}\n\n${v.errors.map((x) => '• ' + x).join('\n')}`) ?? toast(v.errors[0], true)); return false; }
  const D = desktop();
  if (D) {
    const r = await D.plugins.install({ id: v.manifest.id, manifest: JSON.stringify(pkg.manifest, null, 2), code: pkg.code });
    if (!r?.ok) { if (!r?.canceled) toast(t('Kurulamadı: {error}', { error: r?.error || t('bilinmeyen hata') }), true); return false; }
  } else {
    if (RT.has(v.manifest.id) && !(await confirmQ(t('Eklentiyi güncelle'), t('{id} zaten kurulu. {version} sürümüyle değiştirilsin mi?', { id: v.manifest.id, version: v.manifest.version }), t('Güncelle')))) return false;
    try { await DB.put({ id: v.manifest.id, manifest: pkg.manifest, code: pkg.code, fileName: String(name || '').slice(0, 120), installedAt: Date.now() }); } catch (err) { toast(t('Eklenti saklanamadı: {message}', { message: err.message }), true); return false; }
  }
  toast(t('{name} {version} kuruldu', { name: v.manifest.name, version: v.manifest.version }));
  if (v.warnings.length) console.warn('Eklenti manifest uyarıları:', v.warnings);
  await refresh();
  const ie = RT.get(v.manifest.id);
  if (ie?.dupes?.length) toast(t('Uyarı: {id} kimlikli başka eklenti klasörü de var (yüklenmiyor): {dupes} — eski kopyayı silin', { id: v.manifest.id, dupes: ie.dupes.join(', ') }), true);
  return true;
}

async function removePlugin(e) {
  const D = desktop();
  if (D && e.source.kind === 'folder') {
    const r = await D.plugins.remove(e.source.dir, e.manifest?.name || e.id);
    if (!r?.ok) { if (!r?.canceled) toast(t('Kaldırılamadı: {error}', { error: r?.error || '' }), true); return false; }
  } else {
    if (!(await confirmQ(t('Eklentiyi kaldır'), t('"{name}" kaldırılsın mı? Eklentinin kendi deposundaki veriler de silinir.', { name: e.manifest?.name || e.id }), t('Kaldır')))) return false;
    try { await DB.del(e.id); } catch (err) { toast(t('Kaldırılamadı: {error}', { error: err?.message || String(err) }), true); return false; } // depoda kaldı: yeniden açılışta geri gelirdi
  }
  stop(e);
  RT.delete(e.id);
  dropState(e.id);
  try { await DB.delData(e.id); } catch { /* yok */ }
  toast(t('{name} kaldırıldı', { name: e.manifest?.name || e.id }));
  renderTab();
  return true;
}

// ---------------------------------------------------------------- eklenti yöneticisi (APPLOAD benzeri)
async function managerDialog() {
  if (!scanned) { try { await refresh(); } catch (err) { console.warn('Eklentiler', err); } } // neden pencerede yazılır
  const { h } = H(); const openDlg = openQ;
  const D = desktop();
  let again = null;
  await openDlg((f, resolve, close) => {
    const go = (fn) => () => { again = fn; resolve(null); close(); };
    const rows = [...RT.values()].sort((a, b) => a.id.localeCompare(b.id)).map((e) => {
      const m = e.manifest;
      const st = pluginState()[e.id] || {};
      const en = h('input', { type: 'checkbox', checked: st.enabled !== false, disabled: !m, title: t('Etkin'), onchange: (ev) => { again = async () => { patchState(e.id, { enabled: ev.target.checked }); await evaluate(e, { ask: true }); }; resolve(null); close(); } });
      const perms = e.worker ? (e.grants.length ? e.grants.join(', ') : t('izinsiz')) : (m?.permissions.join(', ') || '—');
      return h('tr', {},
        h('td', {}, en),
        h('td', {}, h('b', {}, m?.name || e.id), h('br'), h('span', { class: 'muted' }, `${m ? m.version + ' · ' : ''}${e.id}`)),
        h('td', {}, e.status, e.error ? h('div', { class: 'muted', style: 'max-width:260px;white-space:normal;color:var(--danger,#d64545)' }, e.error) : null,
          e.dupes?.length ? h('div', { class: 'muted', style: 'max-width:260px;white-space:normal;color:var(--danger,#d64545)' }, t('⚠ Aynı kimlikli yüklenmeyen kopya: {dupes}', { dupes: e.dupes.join(', ') })) : null),
        h('td', { style: 'max-width:200px;white-space:normal' }, perms),
        h('td', { style: 'max-width:200px;white-space:normal' }, m ? sigText(e) : '—'),
        h('td', { style: 'white-space:nowrap' },
          m && !e.worker && e.status !== STATUS.disabled ? h('button', { class: 'btn small', type: 'button', title: t('İzin sor ve başlat'), onclick: go(async () => { await evaluate(e, { ask: false, manual: true }); if (!e.worker && e.status === STATUS.pending) await consentFlow(e); }) }, '▶') : null,
          e.worker ? h('button', { class: 'btn small', type: 'button', title: t('Durdur (bu oturum)'), onclick: go(() => stop(e)) }, '■') : null,
          m ? h('button', { class: 'btn small', type: 'button', title: t('İzinleri yeniden sor'), onclick: go(async () => { patchState(e.id, { hash: null }); stop(e); await evaluate(e, { ask: true }); }) }, t('İzinler')) : null,
          h('button', { class: 'btn small', type: 'button', title: t('Günlük'), onclick: go(() => queued(() => H().app.showText?.(t('{name} — günlük', { name: m?.name || e.id }), e.log.join('\n') || t('(boş)')))) }, '≡'),
          m?.permissions.includes('network') ? h('button', { class: 'btn small', type: 'button', title: t('Ağ erişimi: {mode} — değiştirmek için tıklayın', { mode: netMode(e.id) === 'block' ? t('kapalı') : t('her istekte sor') }), onclick: go(() => { const nx = netMode(e.id) === 'block' ? 'ask' : 'block'; patchState(e.id, { netMode: nx }); toast(nx === 'block' ? t('{name}: ağ erişimi kapatıldı', { name: m.name }) : t('{name}: ağ erişimi her istekte sorulur', { name: m.name })); }) }, netMode(e.id) === 'block' ? t('Ağ: kapalı') : t('Ağ: sor')) : null,
          m?.permissions.includes('network') ? h('button', { class: 'btn small', type: 'button', title: t('Ağ günlüğü'), onclick: go(() => netLogDialog(e.id)) }, t('Ağ günlüğü')) : null,
          (e.source.kind === 'folder' && D) || e.source.kind === 'idb' ? h('button', { class: 'btn small danger', type: 'button', title: t('Kaldır'), onclick: go(() => removePlugin(e)) }, '×') : null));
    });
    add(f, 
      h('h2', {}, t('Eklenti yöneticisi')),
      h('p', { class: 'muted' }, `SECURELOAD = ${SEC.secureload} (${secText(SEC.secureload)})`, D && rootPath ? h('br') : null, D && rootPath ? t('Eklenti klasörü: {rootPath}', { rootPath }) : null),
      rows.length ? h('div', { style: 'max-height:55vh;overflow:auto' }, h('table', { class: 'co-table', style: 'border-collapse:collapse;font-size:12px' },
        h('thead', {}, h('tr', {}, ...['', t('Eklenti'), t('Durum'), t('İzinler'), t('İmza'), ''].map((x) => h('th', { style: 'text-align:left;padding:2px 8px 2px 0' }, x)))),
        h('tbody', {}, ...rows))) : scanError ? null : h('p', { class: 'muted' }, t('Kurulu eklenti yok.')),
      scanError ? h('p', { style: 'color:var(--danger,#d64545)' }, scanError) : null,
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        btn(t('Eklenti kur…'), go(async () => { const p = await pickPackage(); if (p) await installPackage(p.name, p.data); })),
        D ? btn(t('Klasörü aç'), go(() => D.plugins.reveal())) : null,
        btn(t('Yenile'), go(() => refresh())),
        btn(t('Güvenlik…'), go(() => securityDialog())),
        btn(t('Kapat'), () => { resolve(null); close(); }, 'btn primary')));
  });
  if (again) { try { await again(); } catch (err) { toast(err.message, true); } return managerDialog(); }
  return null;
}

// ---------------------------------------------------------------- güvenlik ayarları
/** Düzey açıklaması, baştaki "0 — " olmadan (ayraç dile göre değişir: "0: ", "0 – ") */
const secText = (n) => P.SECURELOAD_TEXT[n].replace(/^\d\s*[—–:：-]\s*/, '');
async function confirmLower(next) {
  if (next >= SEC.secureload) return true;
  return confirmQ(t('Güvenlik düzeyini düşür'), t('SECURELOAD {secureload} → {next}: {v}. Güvenilmeyen konumlardaki eklentiler {v2} yüklenebilir. Devam edilsin mi?', { secureload: SEC.secureload, next, v: secText(next), v2: next === 0 ? t('ve otomatik yüklenen LISP dosyaları uyarısız') : t('uyarıyla') }), t('Düşür'));
}
async function applySecureload(v) {
  const n = P.normSecureload(v);
  if (!(await confirmLower(n))) return false;
  setSecureload(n);
  for (const e of RT.values()) if (e.manifest) await evaluate(e, { ask: false });
  renderTab();
  msg(`SECURELOAD = ${n}`);
  return true;
}
async function applyTrustedPaths(s) {
  const w = setTrustedPaths(s);
  for (const e of RT.values()) if (e.manifest) await evaluate(e, { ask: false });
  renderTab();
  if (w.length) toast(w.join(' · '), true);
}

async function securityDialog() {
  const { h } = H(); const openDlg = openQ;
  const D = desktop();
  let again = null;
  await openDlg((f, resolve, close) => {
    const go = (fn) => () => { again = fn; resolve(null); close(); };
    const sel = h('select', {}, ...[0, 1, 2].map((i) => h('option', { value: String(i), selected: i === SEC.secureload }, P.SECURELOAD_TEXT[i])));
    const ta = h('textarea', { rows: 4, spellcheck: false, placeholder: 'C:\\Eklentilerim\\...\nD:\\Ortak\\VoltCAD', style: 'font-family:var(--font-mono);font-size:12px' });
    ta.value = SEC.trustedPaths.split(';').filter(Boolean).join('\n');
    const keys = trustedKeys(), lt = lispTrust();
    add(f, h('h2', {}, t('Eklenti güvenliği')),
      h('label', {}, 'SECURELOAD', sel),
      h('label', {}, t('TRUSTEDPATHS — güvenilir klasörler (satır başına bir; sonda \\... alt klasörleri de kapsar)'), ta),
      D && rootPath ? h('div', { class: 'row' }, btn(t('Eklenti klasörünü ekle'), () => { ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + rootPath.replace(/[\\/]$/, '') + '\\...'; }, 'btn small')) : h('p', { class: 'note' }, t('Tarayıcıda eklentiler bir klasörden değil, tarayıcı deposundan yüklenir: güvenilir konum yoktur; güven ancak imza (güvenilir anahtar) ya da onayla verilir.')),
      h('p', { class: 'muted' }, tn('Güvenilir anahtarlar: {n} · güvenilen LISP dosyaları: {n2}', keys.length, { n2: lt.length })),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        btn(t('Anahtarlar…'), go(() => keysDialog())),
        btn(t('LISP güveni…'), go(() => lispTrustDialog())),
        btn(t('Vazgeç'), () => { resolve(null); close(); }),
        btn(t('Uygula'), go(async () => { await applyTrustedPaths(ta.value.split(/\r?\n|;/).map((x) => x.trim()).filter(Boolean).join(';')); if (+sel.value !== SEC.secureload) await applySecureload(+sel.value); }), 'btn primary')));
  });
  if (again) { try { await again(); } catch (err) { toast(err.message, true); } }
}

async function keysDialog() {
  const { h } = H(); const openDlg = openQ;
  let again = null;
  await openDlg((f, resolve, close) => {
    const go = (fn) => () => { again = fn; resolve(null); close(); };
    const name = h('input', { placeholder: t('Yayımcı adı') }), key = h('input', { placeholder: t('Ed25519 genel anahtarı (base64, 32 bayt)'), spellcheck: false });
    const list = trustedKeys();
    add(f, h('h2', {}, t('Güvenilir yayımcı anahtarları')),
      list.length ? h('div', {}, ...list.map((k) => h('div', { class: 'layer', style: 'grid-template-columns:1fr auto auto' }, h('span', { class: 'name' }, k.name), h('span', { class: 'cnt' }, k.fingerprint), h('button', { class: 'btn small danger', type: 'button', title: t('Listeden çıkar'), onclick: go(async () => { writeJson(KEY_KEYS, P.removeTrustedKey(trustedKeys(), k.fingerprint)); await refresh({ ask: false }); }) }, '×')))) : h('p', { class: 'muted' }, t('Liste boş.')),
      h('div', { class: 'section-title' }, t('Anahtar ekle')), name, key,
      h('p', { class: 'note' }, t('Anahtarı yayımcıdan güvenli bir kanalla alın ve parmak izini onunla karşılaştırın. Güvenilir anahtarla imzalı eklenti, SECURELOAD açısından güvenilir konumdan yüklenmiş sayılır (izin onayı yine sorulur).')),
      h('div', { class: 'actions' }, btn(t('Kapat'), () => { resolve(null); close(); }),
        btn(t('Ekle'), () => {
          try {
            const cur = trustedKeys(), next = P.addTrustedKey(cur, { name: name.value, publicKey: key.value });
            if (next.length === cur.filter((x) => typeof x?.publicKey === 'string').length) { toast(t('Bu anahtar zaten listede: {v}', { v: P.keyFingerprint(key.value) }), true); return; }
            if (!writeJson(KEY_KEYS, next)) throw new Error(t('Anahtar bu cihaza kaydedilemedi (depolama dolu ya da kapalı).'));
            again = () => refresh({ ask: false }); resolve(null); close(); toast(t('Anahtar eklendi: {v}', { v: next.at(-1).fingerprint })); }
          catch (err) { toast(err.message, true); }
        }, 'btn primary')));
  });
  if (again) { await again(); return keysDialog(); }
}

// LISPTRUST kaydı: {hash, name, at, kind: 'autoload' | 'lsp' | 'scr'} (eski kayıtlarda kind yok → otomatik yükleme)
const TRUST_KINDS = new Set(['autoload', 'lsp', 'scr']);
function trustHash(hash, name, kind) {
  writeJson(KEY_LISP, [...lispTrust().filter((x) => x.hash !== hash), { hash, name: String(name).slice(0, 120), at: Date.now(), kind: TRUST_KINDS.has(kind) ? kind : 'autoload' }]);
}
function trustKindLabel(x) {
  const k = TRUST_KINDS.has(x?.kind) ? x.kind : 'autoload';
  return k === 'scr' ? t('betik') : k === 'lsp' ? t('LISP') : t('otomatik yükleme');
}

async function lispTrustDialog() {
  const { h } = H(); const openDlg = openQ;
  let again = false;
  await openDlg((f, resolve, close) => {
    const list = lispTrust();
    add(f, h('h2', {}, t('Güvenilen LISP ve betik dosyaları')),
      list.length ? h('div', {}, ...list.map((x) => h('div', { class: 'layer', style: 'grid-template-columns:1fr auto auto' }, h('span', { class: 'name', title: x.hash }, x.name), h('span', { class: 'cnt', title: x.hash }, `${trustKindLabel(x)} · ${x.hash.slice(0, 12)}`), h('button', { class: 'btn small danger', type: 'button', onclick: () => { writeJson(KEY_LISP, lispTrust().filter((y) => y.hash !== x.hash)); again = true; resolve(null); close(); } }, '×')))) : h('p', { class: 'muted' }, t('Liste boş.')),
      h('p', { class: 'note' }, t('Güven dosya içeriğinin SHA-256 özetine verilir: dosya değişirse yeniden sorulur. Listeden çıkarılan dosya (otomatik yüklenen LISP, elle açılan LISP ya da betik önizlemesi) bir sonraki açılışta yine sorulur.')),
      h('p', { class: 'note' }, t('Bir klasördeki tüm dosyalara güvenmek için TRUSTEDPATHS kullanın.')),
      h('div', { class: 'actions' }, btn(t('Tümünü unut'), () => { writeJson(KEY_LISP, []); again = true; resolve(null); close(); }), btn(t('Kapat'), () => { resolve(null); close(); }, 'btn primary')));
  });
  if (again) return lispTrustDialog();
}

// ---------------------------------------------------------------- otomatik yüklenen LISP için güven
export async function lispGuard(name, code) {
  const hash = P.sha256Hex(String(code ?? ''));
  const d = P.decideLispAutoload({ secureload: SEC.secureload, hash, trusted: lispTrust().map((x) => x.hash) });
  if (d === 'load') return true;
  if (d === 'block') { toast(t('{name}: SECURELOAD=2 — güvenilmeyen LISP otomatik yüklenmedi (LISPTRUST / LISP sekmesinden elle yükleyebilirsiniz)', { name }), true); return false; }
  if (!HAS_DOM || !H()?.openDlg) return false;
  const r = await queued(() => H().openDlg((f, resolve, close) => {
    const { h } = H();
    const lines = String(code).split('\n').length;
    add(f, h('h2', {}, t('LISP otomatik yükleme')),
      h('p', {}, t('"{name}" açılışta otomatik yüklenmek istiyor ({lines} satır).', { name, lines })),
      h('p', { class: 'muted' }, t('Bu dosyaya henüz güvenmediniz ya da dosya son onaydan sonra değişti. SHA-256: {v}…', { v: hash.slice(0, 16) })),
      h('p', { class: 'note' }, t('LISP korumalı alanda çalışır (disk / ağ yok) ama çizimi değiştirebilir ve komut tanımlayabilir.')),
      h('div', { class: 'actions' },
        btn(t('Yükleme'), () => { resolve('no'); close(); }),
        btn(t('Bir kez yükle'), () => { resolve('once'); close(); }),
        btn(t('Her zaman yükle'), () => { resolve('always'); close(); }, 'btn primary')));
  }));
  if (r === 'always') { trustHash(hash, name, 'autoload'); return true; }
  return r === 'once';
}

// ---------------------------------------------------------------- Ü0 Y-3: elle açılan LISP / betik ve betikten kaydetme
// src/lispguard.js kararları; AutoCAD "Security - Unsigned Executable File" sorusunun karşılığı. Güven, otomatik yükleme
// ile aynı listeye (LISPTRUST, içerik SHA-256 özeti, kind: 'lsp' | 'scr') verilir; TRUSTEDPATHS klasörleri sorulmaz. DOM yokken soru sorulamaz: güvenilmeyen dosya reddedilir.
const saveGate = createSaveGate();
export async function lispOpenGuard(req) {
  const kind = req && req.kind, name = String((req && req.name) || '');
  if (kind === 'save') {
    if (SEC.secureload === 0 || saveGate.allowed) return true;
    if (!HAS_DOM || !H()?.openDlg) return false;
    const path = req.path ? String(req.path) : '';
    const r = await queued(() => H().openDlg((f, resolve, close) => {
      const { h } = H();
      add(f, h('h2', {}, t('Betik çizimi kaydetmek istiyor')),
        h('p', {}, path ? t('Çalışan betik ya da LISP, çizimi şu dosyanın üzerine kaydetmek istiyor: {path}', { path }) : t('Çalışan betik ya da LISP çizimi kaydetmek istiyor ({name}).', { name })),
        h('p', { class: 'note' }, t('Bir betiğin sizden habersiz kaydetmesi, açtığınız dosyanın bozulmuş hâliyle değişmesine yol açabilir.')),
        h('div', { class: 'actions' },
          btn(t('Bu oturumda hep izin ver'), () => { resolve('session'); close(); }),
          btn(t('Kaydet'), () => { resolve('once'); close(); }),
          btn(t('Kaydetme'), () => { resolve('no'); close(); }, 'btn primary')));
    }));
    if (r === 'session') { saveGate.allowSession(); return true; }
    return r === 'once';
  }
  if (kind !== 'lsp' && kind !== 'scr') return false;
  const code = String((req && req.code) ?? '');
  const hash = P.sha256Hex(code);
  // AutoCAD: TRUSTEDPATHS içindeki klasörden açılan dosya SECURELOAD 1 ve 2'de sormadan yüklenir (yalnız masaüstü disk yolu)
  const inTrustedPath = !!req.path && execInTrustedPath(String(req.path), SEC.trustedPaths);
  const d = decideExecOpen({ secureload: SEC.secureload, hash, trusted: lispTrust().map((x) => x.hash), inTrustedPath });
  if (d === 'load') return true;
  if (d === 'block') {
    toast(kind === 'lsp'
      ? t('{name}: SECURELOAD=2 — güvenilir konumda olmayan LISP yüklenmedi (klasörü TRUSTEDPATHS ile ekleyin; SECURELOAD 1 iken sorulur)', { name })
      : t('{name}: SECURELOAD=2 — güvenilir konumda olmayan betik çalıştırılmadı (klasörü TRUSTEDPATHS ile ekleyin; SECURELOAD 1 iken sorulur)', { name }), true);
    return false;
  }
  if (!HAS_DOM || !H()?.openDlg) return false;
  const r = await queued(() => H().openDlg((f, resolve, close) => {
    const { h } = H();
    const hashNote = h('p', { class: 'muted' }, t('Bu dosyaya henüz güvenmediniz ya da dosya son onaydan sonra değişti. SHA-256: {v}…', { v: hash.slice(0, 16) }));
    if (kind === 'lsp') {
      const lines = code.split('\n').length;
      add(f, h('h2', {}, t('Güvenlik — LISP dosyası')),
        h('p', {}, t('"{name}" yüklensin mi? ({lines} satır)', { name, lines })), hashNote,
        h('p', { class: 'note' }, t('LISP korumalı alanda çalışır (disk / ağ yok) ama çizimi değiştirebilir, komut tanımlayabilir ve çizimi kaydedebilir. Yalnız güvendiğiniz kaynaktan gelen dosyaları yükleyin.')),
        lispSaves(code) ? h('p', { class: 'note', style: 'color:var(--danger, #e66)' }, t('Dikkat: dosya çizimi kaydetme komutu (QSAVE / SAVE) içeriyor.')) : null,
        h('div', { class: 'actions' },
          btn(t('Her zaman yükle'), () => { resolve('always'); close(); }),
          btn(t('Bir kez yükle'), () => { resolve('once'); close(); }),
          btn(t('Yükleme'), () => { resolve('no'); close(); }, 'btn primary')));
    } else {
      const pv = scriptPreview(code);
      add(f, h('h2', {}, t('Betik önizleme — {name}', { name })),
        h('p', {}, tn('Betik {n} satır. Çalıştırmadan önce içeriğini gözden geçirin:', pv.total, { n: pv.total })),
        h('pre', { class: 'result', style: 'max-height:300px;overflow:auto;white-space:pre;font-family:var(--font-mono);font-size:11px;margin:6px 0' }, pv.text),
        pv.more ? h('p', { class: 'muted' }, tn('… ve {n} satır daha', pv.more, { n: pv.more })) : null,
        hashNote,
        pv.saves ? h('p', { class: 'note', style: 'color:var(--danger, #e66)' }, t('Dikkat: betik çizimi kaydetme komutu (QSAVE / SAVE) içeriyor.')) : null,
        pv.lisp ? h('p', { class: 'note' }, t('Betik LISP ifadeleri içeriyor.')) : null,
        h('div', { class: 'actions' },
          btn(t('Her zaman çalıştır'), () => { resolve('always'); close(); }),
          btn(t('Bir kez çalıştır'), () => { resolve('once'); close(); }),
          btn(t('İptal'), () => { resolve('no'); close(); }, 'btn primary')));
    }
  }));
  if (r === 'always') { trustHash(hash, name, kind); return true; }
  return r === 'once';
}
registerLispOpenGuard(lispOpenGuard);

// ---------------------------------------------------------------- "Eklentiler" sekmesi (bildirimsel paneller)
let tabEl = null;
function renderTab(reveal = false) {
  if (!HAS_DOM) return;
  const el = tabEl || document.getElementById('tab-x-plugins');
  if (!el) return;
  if (!reveal && el.classList.contains('hidden') && tabEl) { tabEl = el; return; }
  tabEl = el;
  paintTab(el);
}
function paintTab(el) {
  const h0 = H();
  if (!h0) return;
  const { h } = h0;
  const running = [...RT.values()].filter((e) => e.worker);
  const panels = running.flatMap((e) => [...e.panels.values()].map((p) => ({ e, p })));
  el.replaceChildren(
    h('div', { class: 'row', style: 'flex-wrap:wrap' }, h('button', { class: 'btn small', onclick: () => managerDialog() }, t('Eklenti yöneticisi…')), h('button', { class: 'btn small', onclick: async () => { const p = await pickPackage(); if (p) await installPackage(p.name, p.data); } }, t('Eklenti kur…'))),
    h('p', { class: 'muted' }, tn('{n} eklenti çalışıyor · SECURELOAD={secureload}', running.length, { secureload: SEC.secureload })),
    ...(panels.length ? panels.map(({ e, p }) => panelEl(e, p)) : [h('p', { class: 'muted' }, t('Panel gösteren eklenti yok.'))]));
}
function panelEl(e, spec) {
  const { h } = H();
  const vals = spec.values;
  const ctl = new Map();
  const values = () => { const o = {}; for (const [k, c] of ctl) o[k] = c.type === 'checkbox' ? c.el.checked : c.type === 'number' ? sayi(c.el.value) ?? sayi(vals[k]) ?? c.def : c.el.value; return o; };
  const send = (id, type, value) => { if (!e.ch?.emit('ui', { panel: spec.id, id, type, value, values: values() })) toast(t('{name} çalışmıyor', { name: e.manifest.name }), true); };
  const kids = spec.items.map((it) => {
    switch (it.type) {
      case 'heading': return h('div', { class: 'section-title' }, it.text);
      case 'text': return h('p', { style: 'white-space:pre-wrap;margin:4px 0' }, it.text);
      case 'separator': return h('hr', { style: 'border:0;border-top:1px solid var(--line);margin:6px 0' });
      case 'button': return h('button', { class: 'btn small', type: 'button', onclick: () => send(it.id, 'click') }, it.label || it.id);
      case 'input': case 'number': {
        const inp = h('input', { type: it.type === 'number' ? 'number' : 'text', step: 'any' });
        inp.value = String(vals[it.id] ?? it.value);
        inp.addEventListener('change', () => {
          if (it.type === 'number' && girilen(inp, vals[it.id] ?? it.value, toast) == null) return;
          vals[it.id] = inp.value; send(it.id, 'change', it.type === 'number' ? +inp.value : inp.value);
        });
        ctl.set(it.id, { type: it.type, el: inp, def: it.value });
        return h('label', {}, it.label || it.id, inp);
      }
      case 'checkbox': {
        const cb = h('input', { type: 'checkbox', checked: vals[it.id] ?? it.value });
        cb.addEventListener('change', () => { vals[it.id] = cb.checked; send(it.id, 'change', cb.checked); });
        ctl.set(it.id, { type: 'checkbox', el: cb });
        return h('label', { style: 'display:flex;gap:6px' }, cb, it.label || it.id);
      }
      case 'select': {
        const s = h('select', {}, ...it.options.map((o) => h('option', { value: o.value, selected: o.value === (vals[it.id] ?? it.value) }, o.label)));
        s.addEventListener('change', () => { vals[it.id] = s.value; send(it.id, 'change', s.value); });
        ctl.set(it.id, { type: 'select', el: s });
        return h('label', {}, it.label || it.id, s);
      }
      case 'table': return h('div', { style: 'max-height:300px;overflow:auto' }, h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' },
        it.columns.length ? h('thead', {}, h('tr', {}, ...it.columns.map((c) => h('th', { style: 'text-align:left;border-bottom:1px solid var(--line);padding:2px 6px 2px 0' }, c)))) : null,
        h('tbody', {}, ...it.rows.map((r) => h('tr', {}, ...r.map((c) => h('td', { style: 'border-bottom:1px solid var(--line);padding:2px 6px 2px 0' }, c)))))));
      default: return null;
    }
  });
  return h('div', { style: 'border:1px solid var(--line);border-radius:4px;padding:6px;margin:6px 0' },
    h('div', { style: 'display:flex;justify-content:space-between;gap:6px' }, h('b', {}, spec.title), h('span', { class: 'muted', title: e.id }, e.manifest.name)), ...kids);
}

// ---------------------------------------------------------------- kayıtlar
registerCommand(['PLUGINS', 'EKLENTILER', 'EKLENTIYONET'], 'pluginmgr');
registerCommand(['PLUGINLOAD', 'EKLENTIYUKLE'], 'pluginload');
registerCommand(['SECURELOAD', 'GUVENLIYUKLE'], 'secureload');
registerCommand(['TRUSTEDPATHS', 'GUVENILIRYOLLAR'], 'trustedpaths');
registerCommand(['TRUSTEDKEYS', 'GUVENILIRANAHTARLAR'], 'trustedkeys');
registerCommand(['LISPTRUST', 'LISPGUVEN'], 'lisptrust');
registerCommand(['PLUGINNETLOG', 'EKLENTIAG', 'EKLENTIAGGUNLUGU'], 'pluginnetlog');
registerAction('pluginnetlog', () => { netLogDialog().catch((err) => toast(err.message, true)); });
registerAction('pluginmgr', () => { managerDialog().catch((err) => toast(err.message, true)); });
registerAction('pluginload', () => { pickPackage().then((p) => p && installPackage(p.name, p.data)).catch((err) => toast(err.message, true)); });
registerAction('trustedpaths', () => { securityDialog().catch((err) => toast(err.message, true)); });
registerAction('trustedkeys', () => { keysDialog().catch((err) => toast(err.message, true)); });
registerAction('lisptrust', () => { lispTrustDialog().catch((err) => toast(err.message, true)); });
// SECURELOAD: komut satırı istemi (AutoCAD gibi); düşürmek onay ister
registerTool('secureload', (ed) => {
  const tt = {
    prompt: t('SECURELOAD için yeni değer girin [0/1/2] <{secureload}>:', { secureload: SEC.secureload }),
    onValue(s) {
      const v = s.trim();
      if (!v) { ed.finishTool(t('SECURELOAD = {secureload} (değişmedi)', { secureload: SEC.secureload })); return true; }
      let n;
      try { n = P.normSecureload(v); } catch (err) { ed.app?.message?.(err.message, true); return true; }
      ed.finishTool();
      applySecureload(n).catch((err) => msg(err.message, true));
      return true;
    },
    finish() { ed.finishTool(t('SECURELOAD = {secureload} (değişmedi)', { secureload: SEC.secureload })); },
  };
  ed.setPrompt(tt.prompt);
  return tt;
});
registerMenuItem({ label: t('Eklenti yöneticisi…'), kbd: 'PLUGINS', run: () => managerDialog() });
registerTab({ key: 'plugins', label: t('Eklentiler'), render: (el) => { tabEl = el; paintTab(el); } });
registerLispAutoloadGuard(lispGuard);

registerInit(() => {
  if (!HAS_DOM) return;
  // çizim değişiklikleri → abone eklentilere (yalnız read-drawing izni olanlara iletilir)
  if (!changeSub) changeSub = getApi().onChange((ev) => { for (const e of RT.values()) e.ch?.emit('change', ev); });
  // açılış: kurulu eklentileri tara; onay gerekenler diyalog sırasıyla sorulur
  setTimeout(() => { refresh().catch((err) => console.warn('Eklentiler yüklenemedi', err)); }, 1200);
});

// Yalnız birim testleri için (DOM'suz): kaynak keşfini taklit et, çalışma zamanı tablosunu ve güvenlik ayarını oku / ayarla
export const __test = Object.freeze({
  RT, refresh, netLog, handlersFor, unresponsive, STATUS, askSummary, netReasonText,
  setDiscover(fn) { discoverOverride = typeof fn === 'function' ? fn : null; },
  setSecureload(v) { SEC.secureload = P.normSecureload(v); svSecure.value = SEC.secureload; },
  keysDialog, removePlugin, managerDialog, setDb(o) { Object.assign(DB, o); },
});
