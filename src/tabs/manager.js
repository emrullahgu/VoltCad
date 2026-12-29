// Çizim sekmeleri (Ü5.9) — sekme yöneticisi: açma, geçiş, kapatma, kurtarma kaydı. DOM yok (tests/u5-sekme-yonetici.test.js);
// çubuk ve pencereler src/ext/filetabs.js'te. Sözleşme ve ilkeler: docs/features/dosya-sekmeleri.md
//
// Güvenlik ilkesi: geçişin kendisi (doSwitch) tek eşzamanlı bloktur; arada hiçbir iş "yarı eski yarı yeni" belge göremez.
// Süren kayıt biterken beklenir, süren komut iptal edilir; komut bitmiyorsa kullanıcı geçişi reddedilir.
import { currentPath, savePathOf } from '../checkout.js';
import { vcadCurrent } from '../props/current.js';
import { captureState, applyState, saveModules, restoreModules, forgetModules } from './state.js';
import { pathKey, neighbor, afterClose, moveTab, uniqueName, memoryPressure } from './model.js';
import { packView, savedModelView } from '../layout/spaceview.js';
import { recKey, newId } from './session.js';
import { stringifyIdle } from '../bigjson.js';
import { rememberStart, hasWork } from './emptydoc.js';
import { projectKeys, projectFor, projectsByName, storeProject, projectSig, readProjects, ownerNote, projectParts, recordsOf, revertProjects, markRecord, NO_KEY } from './projects.js';
import { projectSaved, extOpening, registry as EXT } from '../ext-api.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Kurtarma kaydı: değişiklikten REC_SETTLE sonra, iki kayıt arasında en az REC_EVERY. Yazması uzun süren çizimde aralık sürenin
// 30 katıdır (en çok REC_MAX). Ölçüm (Electron 45): 50.000 nesne ≈ 85 ms, 200.000 nesne ≈ 350 ms. Kirli etkin çizim REC_MAX'ta bir her durumda yazılır.
export const REC_SETTLE = 2000, REC_EVERY = 15000, REC_MAX = 60000;
export const recGap = (cost) => Math.min(REC_MAX, Math.max(REC_EVERY, 30 * (cost || 0)));

/**
 * @param {{H: Object, sysvars: Object, docStates: () => Array, held: () => {soft: number, hard: number}, modalOpen?: () => boolean,
 *   commitEdits?: () => void (palette yazılmakta olan alanı bitirir),
 *   ask?: (tab) => Promise<'save'|'discard'|null>, say?: (kind, data?) => void, telling?: () => boolean (ekranda okunmamış ileti var mı), changed?: () => void, thumb?: () => any,
 *   idb?: () => Object, store?: Storage, newDrawingName?: string, sameHandle?: Function, sid?: string, storageOk?: () => boolean (depo açık mı; değilse kurtarma kaydı yazılmaz), softWait?: number, now?: () => number}} o
 */
export function createTabs(o) {
  const { H, sysvars, docStates, held } = o;
  const core = H.tabCore, app = H.app, ed = H.editor;
  const now = o.now || Date.now, say = o.say || (() => {}), changed = o.changed || (() => {}), modalOpen = o.modalOpen || (() => false);
  const store = o.store || null, idbOf = o.idb || null, sid = o.sid || newId(), softWait = o.softWait ?? 1500;
  let seq = 0, entering = null, reloadKey = '', reloadAt = null, closing = false, memTold = null, recFailed = false, recBusy = false, recJob = null, tellAt = null;
  const mk = (doc) => ({ id: ++seq, doc, state: null, modules: null, thumb: null, rev: 0, recRev: '', recT: 0, recCost: 0, chgT: null, rec: false, closed: false });
  const tabs = [mk(H.modelDoc)];
  let active = tabs[0];
  let startSig = null; // ana modül bu sırada hâlâ kuruluyor (proje sonra tanımlanır): açılıştaki proje bir sonraki görevde okunur
  const untouched = () => startSig == null || projSigNow() === startSig; // önceki oturumdan kalan proje bu oturumda değişmedi
  setTimeout(() => { startSig ??= projSigNow(); if (!tabs[0]?.doc.dirty) rememberStart(tabs[0].doc); }, 0);
  const blankProject = () => safeJson(core.newProject());
  function safeJson(x) { try { return JSON.stringify(x ?? null); } catch { return ''; } }

  /** Sekmenin adı / yolu */
  const info = (tab) => { const a = tab === active ? app : tab.state?.app || {}; return { name: a.fileName || '', path: currentPath(a), filePath: a.filePath || null, savePath: savePathOf(a), fileName: a.fileName || null, fileId: o.fileIdOf?.(tab === active ? undefined : tab.modules?.get('pwafiles') || null) || null }; };
  // fresh: NEW ile açılmış, hiç kaydedilmemiş çizim. "Yeni çizim.dxf" bir dosya değildir: projesi o adla saklanmaz, değişikliği sorulur
  const keysOf = (tab) => (tab.fresh || !store ? [] : projectKeys(info(tab)));
  const blank = (tab) => !info(tab).name && !tab.doc.items.size && !tab.doc.dirty;
  /** Başlangıç ekranında yalnız pano girildi (geri alma adımı oluşsa da çizim yoktur): belge boş kalır, panolar yeni çizime geçer */
  const onlyPanels = (tab) => { const d = tab.doc, L = [...d.undoStack, ...d.redoStack]; return tabs.length === 1 && !info(tab).name && !d.items.size && !d.net && !tab.projFull && L.length > 0 && L.every((op) => op.hooks?.pano); };
  const isBlank = () => tabs.length === 1 && blank(active);
  const visible = () => (isBlank() ? [] : tabs);
  const byPath = (p) => { const k = pathKey(p); return k ? tabs.find((x) => { const i = info(x); return pathKey(i.filePath) === k || pathKey(i.savePath) === k; }) || null : null; };

  // ---------------- komut iptali / bekleme ----------------
  function cancelAll() {
    try { o.commitEdits?.(); } catch (err) { console.warn('Açık alan', err); } // yazılmakta olan alan KENDİ çizimine işlenir
    const on = () => ed.tool || ed.pendingCommand || ed.lispSelect || ed.transStack?.length;
    for (let i = 0; i < 4 && on(); i++) ed.cancel();
    ed.cancel(true);
    core.abort();
  }
  /** Süren kaydı bekler, komutu iptal eder → komut da bittiyse true */
  async function settle() {
    if (held().hard) { say('saving'); while (held().hard) await sleep(30); }
    cancelAll();
    if (!held().soft) return true;
    const end = Date.now() + softWait;
    while ((held().soft || held().hard) && Date.now() < end) await sleep(20);
    while (held().hard) await sleep(30);
    return !held().soft;
  }

  // ---------------- geçiş (eşzamanlı) ----------------
  function doSwitch(target) {
    if (target === active) return;
    core.close3D(); cancelAll();
    const from = active;
    EXT.sideState?.settle(ed.doc); // adımı olmayan değişiklik bu sekmenin yığınına yazılır
    checkProject();
    try { from.thumb = o.thumb?.() ?? null; } catch { from.thumb = null; }
    keepProject();
    from.projSig ??= projSigNow(); from.baseSig ??= from.projSig; // açılışın hemen ardından geçildi (onDoc'taki ertelenmiş okuma bu sekmeye bakamaz): .vcad pano değişikliği yine izlenir
    if (!entering || entering.tab !== from) markCarried(from);
    if (from.doc.dirty) { from.rev++; from.recT = 0; } // arka plana geçen çizim aralık beklemeden yazılır; olay yayımlamayan değişiklikler de (pafta, ölçek listesi…) kurtarma kaydına girsin
    from.modules = saveModules(docStates(), from.doc);
    from.state = captureState(H, sysvars);
    active = target;
    core.swap(target.doc);
    applyState(H, sysvars, target.state);
    restoreModules(docStates(), target.doc, target.modules);
    core.notifySwitch();
    core.refresh();
    keepProject();
    changed('switch');
  }
  function drop(tab) {
    const i = tabs.indexOf(tab);
    if (i >= 0) tabs.splice(i, 1);
    tab.closed = true;
    forgetModules(docStates(), tab.doc, tab.modules);
    delRec(tab);
    changed('close');
  }
  const addTab = () => { const x = mk(core.newDoc()); tabs.push(x); return x; };

  async function switchTo(tab) {
    if (!tabs.includes(tab)) return false;
    if (tab === active) return true;
    if (modalOpen()) return false;
    if (!(await settle())) { say('busy'); return false; }
    if (!tabs.includes(tab) || modalOpen()) return false;
    doSwitch(tab);
    return true;
  }

  // ---------------- açma ----------------
  /** Dosya açılmadan önce: aynı dosya açıksa o sekmeye geçilir (false: açma sürmez) */
  async function beforeOpen(path) {
    const x = byPath(path);
    if (!x) return true;
    if (reloadKey && reloadKey === pathKey(path)) { // yeniden yükleme (REVERT, diskte değişti): kaydedilmemiş değişiklikler sorulmadan silinmez
      if (!x.doc.dirty || !core.confirmDiscard || ((await switchTo(x)) && await core.confirmDiscard(path))) { reloadAt = { sig: sigOf(x), gen: x.doc._dirtyGen }; return true; }
      reloadKey = '';
      return false;
    }
    if (await switchTo(x)) say('already', info(x).name);
    return false;
  }
  /** Tarayıcı (yol yok): dosyanın kimliğiyle saklanmış pano projesi yoksa, aynı adla saklanmış olan kullanıcıya sorulur → {id, p} | null */
  async function askOwner(name) {
    const f = store && H.setProject && /\.(dwg|dxf)$/i.test(name) ? await o.openingId?.() : null;
    if (!f?.id) return null;
    keepProject(); // etkin çizimin son hâli de adaylardandır
    const keys = projectKeys({ fileName: name, fileId: f.id }), none = projectSig(core.newProject());
    if (projectFor(store, keys)) return { id: f.id };
    const list = projectsByName(store, name, f.others).filter((r) => projectSig(r.p) !== none);
    for (const [i, r] of o.askProject ? list.entries() : []) {
      while (modalOpen()) await sleep(150);
      const yes = await o.askProject(name, r, list.length - i - 1);
      if (yes === 'none') break; // öbür kayıtlar sorulmaz
      if (yes == null) return { id: f.id }; // yanıtsız kapatıldı: bir sonraki açılışta yeniden sorulur
      if (yes) return { id: f.id, p: structuredClone(r.p) };
    }
    return { id: f.id, p: o.askProject && list.length ? core.newProject() : null };
  }
  /** Yol, dışa aktarılmış bir kopyanınkiyse ama dosyanın içeriği o kopya değilse (aynı adla başka çizim yazılmış, dosya başka yerden gelmiş ya da başka
   *  programda düzenlenmiş olabilir) saklanan proje sorulmadan yüklenmez → {p: boş proje} | null. Yanıtsız kapatılırsa dosya açılmaz, kayıt durur */
  async function askCopied(name, path, sum) {
    const keys = store && H.setProject && o.askCopy ? projectKeys({ filePath: path }) : [], r = keys.length ? recordsOf(store, keys)[keys[0]] : null;
    if (!r?.h || projectSig(r.p) === projectSig(core.newProject())) return null;
    const d = await sum;
    if (!d?.sha256 || d.sha256 === r.h) return null;
    while (modalOpen()) await sleep(150);
    const yes = await o.askCopy(name, r);
    if (yes == null) throw Object.assign(new Error('copy'), { cancelled: true });
    if (!yes) return { p: core.newProject() };
    markRecord(store, keys, JSON.stringify(r.p));
    return null;
  }
  /** Çözümleme bitti, belge yüklenmek üzere: hedef sekme etkinleşir. Dönüşten yüklemenin sonuna dek çağıran beklemez. sum: açılan içeriğin özeti (söz) */
  async function enter({ name = '', path = null, sum = null } = {}) {
    const key = pathKey(path), reload = !!key && reloadKey === key, own = path ? (reload ? null : await askCopied(name, path, sum)) : await askOwner(name);
    const pick = () => { const there = byPath(path); return there && (reload || !there.doc.dirty) ? there : isBlank() ? active : null; };
    let target;
    for (;;) { // beklerken açılan pencere / değişen sekme: koşullar yeniden bakılır, belge açık bir sorunun altından değişmez
      if (modalOpen()) { say('modal'); while (modalOpen()) await sleep(150); }
      target = pick();
      if (target !== active) { while (!(await settle()) && held().hard) await sleep(30); } // süren komut bitmese de iptal edildi; kayıt mutlaka beklenir
      else { if (reload) await settle(); while (held().hard) await sleep(30); } // yeniden yüklenen çizimde açık alan / yazı da bitirilir: değişiklik sayılsın
      if (modalOpen() || pick() !== target) continue;
      if (!reload || !target || !reloadAt || sigOf(target) === reloadAt.sig) break;
      // izin verildikten sonra (dosya okunurken) düzenlendi: yeniden sorulur. Bu arada kaydedildiyse okunan içerik eskidir, yüklenmez
      const saved = !target.doc.dirty && target.doc._dirtyGen !== reloadAt.gen;
      if (saved || (target.doc.dirty && core.confirmDiscard && !((await switchTo(target)) && await core.confirmDiscard(path)))) { reloadKey = ''; throw Object.assign(new Error('reload'), { cancelled: true }); }
      reloadAt = { sig: sigOf(target), gen: target.doc._dirtyGen };
    }
    if (reload) reloadKey = '';
    const again = reload && !!target; // değişiklikler başka adla kaydedildiyse dosya yeni sekmede açılır
    const drop = again && target.doc.dirty; // "Hayır, kaydetme" denip diskten yeniden yükleniyor
    entering = { prev: active, tab: target, wasBlank: target ? blank(target) : false };
    if (!target) entering.tab = target = addTab();
    target.fresh = false;
    doSwitch(target);
    if (drop && projEdited(target)) { entering.proj = H.project(); revert(target); setProj(projectFor(store, keysOf(target)) || core.newProject()); }
    if (!again && /\.(dwg|dxf)$/i.test(name)) openProject({ fileName: name, filePath: path, fileId: own?.id }, own?.p);
  }
  /** Yükleme başarısız: yarım kalan sekme kapanır, önceki çizime dönülür */
  function openFailed() {
    const e = entering;
    entering = null; reloadKey = '';
    if (!e) return;
    if (e.proj) { setProj(e.proj); keepProject(); } // çizim yüklenmedi: ekrandaki hâli sürer
    if (e.prev !== e.tab && tabs.includes(e.prev)) { if (!e.tab.state || e.wasBlank) { doSwitch(e.prev); drop(e.tab); } return; }
    if (e.wasBlank) { const x = addTab(); doSwitch(x); drop(e.tab); }
  }
  /** Başlangıç ekranındaki proje yeni çizime geçer mi. Önceki oturumun çiziminden kaldıysa geçmez (kendi dosyasında / kurtarma kaydında durur).
   *  Hiçbir çizime ait değilse ya da bu oturumda değiştirildiyse tek kopyadır: geçer ve değişiklik sayılır. Eski sürüm yeni çizimin projesini
   *  'ad:Yeni çizim.dxf' sahibiyle yazar ve kapanışta sormazdı: o da tek kopyadır */
  const startOwned = () => {
    const { owner, v } = readProjects(store), old = projectKeys({ fileName: o.newDrawingName || 'Yeni çizim.dxf' })[0];
    return !!owner && (v || owner !== old) && untouched();
  };
  /** Başlangıç ekranında çizimsiz girilmiş, başka yerde kopyası olmayan pano var mı: dosya açılmadan önce yeni çizime alınır (main.js), yoksa dosyanınki onu ezer */
  const startTyped = () => !!store && !!H.setProject && isBlank() && !startOwned() && projSigNow() !== projectSig(core.newProject());
  /** Çizim yokken gösterilen dolu pano projesi önceki oturumun çiziminin mi → sahibinin anahtarı, değilse null */
  const startOwner = () => (store && H.setProject && isBlank() && startOwned() && projSigNow() !== projectSig(core.newProject()) ? readProjects(store).owner : null);
  function carryStart(keep) {
    if (!keep && startOwned()) { H.setProject?.(core.newProject()); return; }
    const s = projSigNow();
    if (s === projectSig(core.newProject())) return;
    active.carried = s;
    if (!keep) say('projcarry');
  }
  /** NEW: yeni sekme (boş başlangıç belgesi varsa o). Kayıt sürüyorsa false. keep: başlangıç ekranında açık proje çizime yerleştirilecek */
  function enterNew(keep = false) {
    if (isBlank()) { entering = { prev: active, tab: active, wasBlank: true }; active.fresh = true; carryStart(keep); return true; }
    if (held().hard) { say('saving'); return false; }
    if (modalOpen()) return false;
    entering = { prev: active, tab: addTab(), wasBlank: true };
    entering.tab.fresh = true;
    doSwitch(entering.tab);
    return true;
  }
  const newName = () => uniqueName(o.newDrawingName || 'Yeni çizim.dxf', tabs.filter((x) => x !== active).map((x) => info(x).name));

  // ---------------- kapatma ----------------
  /** Etkin çizimi kaydeder → kaydedildi mi. Dosya arka plandayken diskte değiştiyse kaydedilmez: soru kullanıcıya gösterilir */
  async function saveActive() {
    const tab = active;
    if ((await o.fileReady?.()) === false || tab !== active) return false;
    await core.save();
    return !tab.doc.dirty;
  }
  const saveTab = async (tab) => (await switchTo(tab)) && saveActive();
  async function closeTab(tab) {
    if (closing || !tabs.includes(tab) || modalOpen()) return false;
    if (tabs.length === 1 && blank(tab)) return true;
    closing = true;
    try {
      for (let discard = false; ;) {
        // önce komut / açık alan bitirilir: iptal sırasında yazılan değişiklik de sorulur
        if (tab === active && !(await settle())) { say('busy'); return false; }
        if (!tabs.includes(tab)) return false;
        if (tab === active && !discard) { checkProject(); keepProject(); } // depo doluysa sekme kapanmadan sorulur
        if (!tab.doc.dirty) break;
        if (discard) { letGo(tab); break; }
        if (!(await switchTo(tab))) return false; // AutoCAD gibi: sorulan çizim görünür
        const k = await (o.ask ? o.ask(tab) : 'discard');
        if (!k || tab !== active) return false;
        if (k !== 'save') discard = true;
        else if (!(await saveActive())) return false; // kayıt penceresinden vazgeçildi / kayıt başarısız
      }
      if (tab === active) doSwitch(afterClose(tabs, tab) || addTab());
      drop(tab);
      return true;
    } finally { closing = false; }
  }
  /** Sırayla kapatır; biri vazgeçilirse durur */
  async function closeMany(list) { for (const x of [...list]) if (tabs.includes(x) && !(await closeTab(x))) return false; return true; }
  // Pencere kapanışı / QUIT: "kaydetme" denen çizim sekmesinde durur ama artık sorulmaz; yeniden değişirse ya da pencere kapanmazsa işaret kalkar
  const unsaved = (x) => !!x.doc.dirty && !x.dropped;
  function undrop(list) { let n = 0; for (const x of list) if (x.dropped) { x.dropped = false; n++; takeBack(x); } if (n) core.titleChanged?.(); }
  /** Kaydedilmemiş her çizim için Kaydet / Kaydetme / Vazgeç → hepsi yanıtlandıysa true. Hiçbir sekme kapatılmaz; vazgeçilirse her şey olduğu gibi kalır.
   *  keep: yanıtlar yalnız bu soruda geçerli (tarayıcı sekmesini uygulama kapatamaz) */
  async function confirmQuit({ keep = false } = {}) {
    if (closing || modalOpen()) return false;
    closing = true;
    const skip = [];
    try {
      checkProject(); keepProject();
      for (const x of [...tabs]) {
        if (!tabs.includes(x) || !unsaved(x)) continue;
        if (!(await switchTo(x))) return false;
        const k = await (o.ask ? o.ask(x) : 'discard');
        if (!k || x !== active || (k === 'save' && !(await saveActive()))) return false;
        if (k !== 'save') skip.push(x);
      }
      if (keep || tabs.some((x) => unsaved(x) && !skip.includes(x))) return keep;
      for (const x of skip) { x.dropped = true; letGo(x); await delRec(x); }
      core.titleChanged?.();
      if (skip.length) setTimeout(() => undrop(skip), o.dropMs ?? 10000).unref?.();
      return true;
    } finally { closing = false; }
  }
  /**
   * İşletim sistemi penceresinde "Kaydetmeden çık": yalnız ekrandaki çizim kaydedilmemişse onun kurtarma kaydı silinir (bilinçli
   * vazgeçme; yeni açılışta sunulmaz). Başka kaydedilmemiş çizim varsa hiçbir kayda dokunulmaz. Pencere kapanmazsa çizim yine korunur.
   */
  async function discardActive() {
    const l = tabs.filter(unsaved), x = active;
    if (closing || l.length !== 1 || l[0] !== x) return false;
    x.dropped = true; letGo(x);
    await delRec(x); await recJob; // yazımı süren kayıt da silinir (writeRec sonu)
    core.titleChanged?.();
    setTimeout(() => undrop([x]), o.dropMs ?? 10000).unref?.();
    return true;
  }
  async function saveAll() {
    const back = active; let n = 0;
    for (const x of [...tabs]) {
      if (!tabs.includes(x) || !x.doc.dirty) continue;
      if (!(await switchTo(x)) || !(await saveActive())) return n; // vazgeçildi / soru bekliyor: o çizim görünür kalır
      n++;
    }
    if (tabs.includes(back)) await switchTo(back);
    return n;
  }

  // ---------------- dosya başına pano projesi ----------------
  const projOf = (x) => (x === active ? H.project?.() : x.state?.project);
  /** Son kayıttan (yoksa açılıştan) beri yazılmış ve yalnız bu cihazda duran proje bilgisi / pano verisi var mı */
  function projEdited(x) { try { return !!x.base && x.baseSig != null && keysOf(x).length > 0 && projectSig(projOf(x)) !== x.baseSig; } catch { return false; } }
  const losesProject = () => !!active.from || projEdited(active);
  /** Çizim açıldı ya da kaydedildi: "Hayır, kaydetme" bu cihazdaki kaydı bu ana döndürür */
  function rebase(x) { x.base = store ? recordsOf(store, keysOf(x)) : null; }
  const packBase = (x) => Object.fromEntries(Object.entries(x.base || {}).map(([k, r]) => [k, { r, p: x.put }]));
  const revert = (x) => revertProjects(store, packBase(x));
  function setProj(p) { active.projSig = null; H.setProject(p); active.projSig = projSigNow(); }
  /** "Hayır, kaydetme": saklanan proje son kayda / açılışa döner ve sekme kapanana dek yeniden yazılmaz. Ekrandaki "son proje" de (bir sonraki açılışta okunur) */
  function letGo(x) {
    if (x.from) revertProjects(store, x.from); // kurtarılan kopyadan da vazgeçildi: özgün dosyanın verisi son kaydına döner
    if (!projEdited(x)) return;
    x.gone = true; revert(x);
    if (x === active) try { store.setItem('voltcad.panels', JSON.stringify(projectFor(store, keysOf(x)) || core.newProject())); } catch { /* yer yok */ }
  }
  /** Pencere kapanmadı: ekrandaki proje yeniden saklanır */
  function takeBack(x) {
    if (!x.gone) return;
    x.gone = false;
    if (x === active) { keepProject(); H.saveProject?.(); return; }
    const p = projOf(x);
    if (p && storeProject(store, keysOf(x), p, { blank: blankProject(), now: now(), owner: readProjects(store).owner })) x.put = safeJson(p);
  }
  /** Sekme bu kaydı yazabilir mi. Kaydı başka pencere (ya da aynı adlı dosyanın sekmesi) daha yeni içerikle yazdıysa, burada yeni bir değişiklik yokken
   *  ezilmez (fresh: var ya da çizim kaydediliyor); varsa yazılır ama "Hayır, kaydetme" o içeriğe döner */
  function ours(x, k, fresh) {
    const b = x.base[k], r = recordsOf(store, [k])[k];
    if (!(k in x.base) || x.put === undefined) return true;
    const mine = !!r && JSON.stringify(r.p) === x.put;
    if (!mine && (!r || (r.t || 0) < (b?.t || 0)) && (!b || JSON.stringify(b.p) === x.put)) return true; // başka yerde silinmiş ya da eskisine döndürülmüş: ekrandaki yeniden saklanır
    if (!mine && !(fresh && projEdited(x))) return false;
    if (r && (!mine || r.s)) x.base[k] = r;
    return true;
  }
  function keepProject(saving = false) {
    if (!store || !H.project || active.gone) return;
    const x = active, p = H.project(), keys = keysOf(x), named = !!info(x).name;
    x.projPend = false;
    if (!named && untouched()) return; // başlangıç ekranı: önceki oturumun projesi kendi çiziminin kalır
    const fresh = saving || safeJson(p) !== x.put, own = x.base ? keys.filter((k) => ours(x, k, fresh)) : keys;
    let ok = false;
    try { ok = storeProject(store, own, p, { blank: blankProject(), now: now(), owner: keys[0] || (named ? NO_KEY : null) }); } catch (err) { console.warn('Pano projesi', err); }
    if (ok) {
      x.projFull = false; if (own.length) x.put = safeJson(p);
      if (x.base && keys.some((k) => !(k in x.base))) { rebase(x); x.baseSig = projSigNow(); } // çizim başka dosyaya geçti (saved çağrılmadan): ilk dosyanın kaydı artık bu sekmenin değil
      return;
    }
    if (x.projSafe && x.projSafe === projectSig(p)) return; // aynı içerik .vcad olarak kaydedildi (etkin pano görünümdür, sayılmaz)
    // depo dolu: pano projesi yalnız bellekte. Kapanışta sorulsun diye çizim kaydedilmemiş sayılır
    if (!x.doc.dirty) { x.doc.dirty = true; core.titleChanged?.(); changed('mark'); }
    if (!x.projFull) { x.projFull = true; say('projfull'); }
  }
  function openProject(f, given = null) {
    if (!store || !H.setProject) return;
    const keys = projectKeys(f), saved = given || projectFor(store, keys);
    if (given) storeProject(store, keys, given, { now: now() }); // yanıt saklanır: aynı dosyada yeniden sorulmaz
    if (saved) { H.setProject(saved); return; }
    // başlangıç sekmesindeki "son proje" başka bir çizimin ise taşınmaz (kendi kaydı durur)
    const { owner } = readProjects(store);
    if (owner && !keys.includes(owner) && untouched()) H.setProject(core.newProject());
  }

  // .vcad projeyi kendi içinde taşır, yeni çizimin ise henüz dosyası yoktur (dosya başına kayıt tutulmaz): proje değişikliği çizimi kaydedilmemiş yapar.
  // DXF / DWG dosyası projeyi taşıyamaz: çizim değişmiş SAYILMAZ (kaydetmek dosyaya bir şey eklemez). Çizim başka bir değişiklikle kaydedilmemişse "Hayır,
  // kaydetme" bu veriyi de son kayda döndürür (letGo). Proje en geç 1 sn'de bu cihazda dosyanın yoluyla saklanır, yeniden açınca gelir; saklanamazsa keepProject çizimi kirletir. Kullanıcıya sekme başına bir kez söylenir.
  const projSigNow = () => { try { return projectSig(H.project?.()); } catch { return ''; } };
  function projectChanged() {
    projectSaved();
    if (!extOpening()) checkProject();
  }
  /** Gecikmeli kaydı (hesap pencereleri 0,3 sn) henüz gelmemiş değişiklik de sayılsın diye geçiş ve kapanıştan önce de çağrılır */
  function checkProject() {
    const x = active;
    if (x.projSig == null || !info(x).name) return;
    const s = projSigNow();
    if (x.projSig === s) return;
    x.projSig = s;
    if (keysOf(x).length) { x.projPend = true; tellLocal(x); if (x.doc.dirty) core.titleChanged?.(); return; } // kapanış sorusu uygulamada mı sorulacak (asksOnClose)
    markProject(x);
  }
  /** Açık çizimin kopyası bu yola yazıldı (DWG R2000, DXF dışa aktarımı): kopya bu bilgisayarda açılınca proje verisi de gelir */
  async function keepCopy(path, sum = null) { // sum: yazılan içeriğin özeti (söz): aynı yola sonradan başka dosya gelirse askCopied sorar
    const x = active, keys = store && H.project && /[\\/]/.test(path || '') ? projectKeys({ filePath: path }) : [];
    if (!keys.length) return;
    if (keysOf(x).includes(keys[0])) { checkProject(); keepProject(true); confirmed(x); return; } // kendi dosyasının üzerine yazıldı
    const json = safeJson(H.project());
    if (!storeProject(store, keys, JSON.parse(json), { blank: blankProject(), now: now(), owner: readProjects(store).owner })) { say('projfull'); return; }
    const h = (await sum)?.sha256;
    if (h) markRecord(store, keys, json, { h });
  }
  /** Dosya yazıldı: saklanan proje artık onundur, "Hayır, kaydetme" buraya döner */
  function confirmed(x) { if (store) markRecord(store, keysOf(x), x.put, { s: 1, now: now() }); rebase(x); x.baseSig = projSigNow(); }
  const parts = () => projectParts(H.project?.(), core.newProject());
  function tellLocal(x, wait = 0) { if (!x.told) { x.told = true; tellAt = now() + wait; } }
  /** Çizimsiz girilip yeni çizime alınan panolar: tek kopya, değişiklik sayılır. Hemen ardından dosya açılırsa sekme artık etkin değildir; geçişte de çağrılır */
  function markCarried(x) { if (x.carried && x.carried === x.projSig) markProject(x); x.carried = null; }
  function markProject(x) {
    x.projDirty = true; x.rev++; undrop([x]);
    const was = x.doc.dirty;
    x.doc.dirty = true; // zaten kirliyse de yazılır: süren kayıt bu değişikliği içermediğini böyle anlar (savedrawing.js watchDirty)
    core.titleChanged?.(); // Kaydet'in hedef biçimi de değişebilir (yeni çizimde .vcad)
    if (!was) changed('mark');
  }

  /** Kayıt bitti (src/savedrawing.js, dwginplace.js). native: .vcad yazıldı; edited: kayıt sürerken çizim değişti, kurtarma kaydı durur. Projesi değişmiş .vcad yalnız DXF olarak indirildiyse çizim kaydedilmemiş kalır */
  function saved({ native = false, edited = false } = {}) {
    active.fresh = false; active.from = null; undrop([active]);
    EXT.fileSaved?.(active.doc);
    if (active.projDirty && !native && keysOf(active).length) tellLocal(active, 8000); // önce kayıt sonucu okunur
    if (edited) { active.rev++; keepProject(true); confirmed(active); changed('saved'); return; }
    if (active.projDirty && !native && !keysOf(active).length) { active.doc.dirty = true; core.titleChanged?.(); say('project'); } else { active.projDirty = false; delRec(active); }
    active.projSig = projSigNow();
    if (native) active.projSafe = projSigNow();
    active.projFull = false; // depo hâlâ doluysa her kayıtta yeniden söylenir: DXF kaydından sonra kapanış neden durdu, kullanıcı bilsin
    keepProject(true); confirmed(active); changed('saved');
  }

  // ---------------- kurtarma kayıtları ----------------
  function snapshot(tab) {
    if (tab === active) return H.vcadData();
    const s = tab.state, p = s.project;
    const n = tab.doc.toNative({ panel: p?.list?.[p.cur || 0], panels: p, ucs: (s.modelUcs === undefined ? s.ucs : s.modelUcs) || null, view: packView(tab.doc, s.layout ? savedModelView(tab.doc) : s.view), current: vcadCurrent(s.editor, s.app), app: 'VoltCAD', saved: new Date(now()).toISOString() });
    // değeri tek tabloda duran çizim değişkenleri (DIMASSOC, ACISTESS…) arka plandaki çizimde sekmenin durumundadır
    if (n.docExt && Object.keys(s.vars || {}).length) { const a = n.docExt.actrec; n.docExt.actrec = { macros: [], ...a, sysvars: { ...s.vars, ...a?.sysvars } }; }
    return n;
  }
  const sigOf = (x) => `${x.rev}/${x.doc._dirtyGen ?? 0}`; // olaylar + doğrudan 'dirty = true' atamaları (savedrawing.js)
  function writeRec(tab) { const p = writeRecNow(tab); recJob = p; return p; }
  async function writeRecNow(tab) {
    if (!idbOf) return;
    if (o.storageOk?.() === false) return false;
    const idb = idbOf(), sig = sigOf(tab), i = info(tab), time = now(); // içeriğin anı: metin üretimi saniyeler sürebilir
    recBusy = true; tab.chgT = null; tab.recT = time;
    try {
      const vcad = await stringifyIdle(snapshot(tab)); // görüntü eşzamanlı alınır (sekme değişse de doğru çizim), metin dilim dilim üretilir (büyük çizim donmaz)
      if (tab.dropped) return false; // bu arada vazgeçildi
      await idb.put(recKey(sid, tab.id), { name: i.name, path: i.path, time, vcad, ...(projEdited(tab) ? { base: packBase(tab) } : tab.from ? { base: tab.from } : {}) }); // base: kayıt silinirse dosyanın saklanan projesi de döner
      tab.recRev = sig; tab.rec = true; tab.recCost = now() - time;
      recFailed = false;
      if (tab.closed || !unsaved(tab)) await delRec(tab);
      return tab.rec && sigOf(tab) === sig;
    } catch (err) {
      tab.recRev = '';
      console.warn('Kurtarma kaydı yazılamadı', err);
      if (!recFailed) { recFailed = true; say('recfail'); }
      return false;
    } finally { recBusy = false; }
  }
  async function delRec(tab) {
    if (!tab.rec || !idbOf) return;
    tab.rec = false; tab.recRev = ''; tab.recT = 0; tab.chgT = null;
    try { await idbOf().del(recKey(sid, tab.id)); } catch { /* yok say */ }
  }
  /** Zamanlayıcı: en çok bir çizim yazar (büyük çizimlerde arayüz takılmasın). settle: son yazımdan sonraki ilk değişiklik en az bu kadar eski olmalı */
  function recTick(settle = REC_SETTLE) {
    for (const x of tabs) if (!x.doc.dirty) { delRec(x); x.chgT = null; }
    if (active.projPend) keepProject();
    if (tellAt != null && now() >= tellAt && !modalOpen() && !o.telling?.()) { tellAt = null; const L = parts().lost; if (L.length) say('projlocal', L); else active.told = false; } // yalnız yayın listesi: söylenecek kayıp yok
    if (recBusy || entering) return;
    const at = now();
    const due = tabs.filter((x) => {
      if (!unsaved(x)) return false;
      if (x === active && x.rec && at - x.recT >= REC_MAX) return true; // her değişiklik iz bırakmaz
      if (x.rec && sigOf(x) === x.recRev) return false;
      if (!x.rec && !x.projDirty && !hasWork(x.doc)) return false; // yeni, dokunulmamış çizim
      x.chgT ??= at;
      return at - x.chgT >= settle && (!x.recT || at - x.recT >= recGap(x.recCost));
    });
    const x = due.sort((a, b) => a.recT - b.recT)[0];
    if (x) return writeRec(x);
  }
  function tick() { keepProject(); return recTick(0); }

  /** İşletim sistemi oturumu kapanıyor: kaydedilmemiş bütün çizimlerin kurtarma kaydı hemen yazılır */
  async function flush() { for (const x of [...tabs]) if (unsaved(x) && (x.rec || x.projDirty || hasWork(x.doc))) await writeRec(x); }

  // ---------------- belge olayları ----------------
  function onDoc(kind, inf) {
    if (inf?.switch) return;
    active.rev++; undrop([active]);
    if (kind === 'change' && active.doc.dirty && onlyPanels(active)) { active.doc.dirty = false; core.titleChanged?.(); }
    if (kind === 'load') { const x = active; entering = null; x.projSig = null; x.baseSig = null; x.base = null; x.put = undefined; x.projDirty = false; setTimeout(() => { if (x === active) x.projSig = x.baseSig = projSigNow(); if (!x.doc.dirty) rememberStart(x.doc); markCarried(x); keepProject(); rebase(x); checkMemory(); changed('open'); }, 0); }
  }
  function background(doc, kind) {
    const x = tabs.find((q) => q.doc === doc);
    if (!x) return;
    if (kind === 'change' || kind === 'load') { x.rev++; undrop([x]); }
    changed('mark');
  }
  function checkMemory() {
    const m = globalThis.performance?.memory;
    const why = memoryPressure({ items: visible().map((x) => x.doc.items.size), used: m?.usedJSHeapSize || 0, limit: m?.jsHeapSizeLimit || 0 });
    if (why && why !== memTold) say('memory', why);
    memTold = why;
  }

  // ---------------- son oturum ----------------
  const handleOf = (tab) => o.handleOf?.(tab === active ? undefined : tab.modules?.get('pwafiles') || null) || null;
  async function activateHandle(handle) {
    for (const x of tabs) {
      const q = handleOf(x);
      try { if (q && await q.isSameEntry?.(handle)) { if (await switchTo(x)) say('already', info(x).name); return true; } } catch { /* karşılaştırılamadı */ }
    }
    return false;
  }

  /** Tarayıcı: bu tutamak başka sekmedeki çizimin dosyası mı */
  async function handleElsewhere(handle) {
    for (const x of tabs) { if (x === active) continue; try { if (await handleOf(x)?.isSameEntry?.(handle)) return true; } catch { /* karşılaştırılamadı */ } }
    return false;
  }

  return {
    tabs, sid, info, snapshot, sigOf, get active() { return active; }, visible, isBlank, switchTo, beforeOpen, enter, openFailed, enterNew, startTyped, startNote: () => ownerNote(startOwner()), newName,
    expectReload: (p) => { reloadKey = pathKey(p); }, closeTab, closeActive: () => closeTab(active), closeMany, saveAll,
    step: (d) => switchTo(neighbor(tabs, active, d)), move: (tab, i) => { const r = moveTab(tabs, tab, i); if (r) changed('order'); return r; },
    anyDirty: () => tabs.some(unsaved), confirmQuit, discardActive,
    /** Pencere kapanırken çizim çizim sorulsun mu (birden çok çizim ya da görünmeyen çizim); değilse işletim sistemi penceresi yeter */
    asksOnClose: () => { const l = tabs.filter(unsaved); return l.length > 1 || (l.length === 1 && (l[0] !== active || losesProject())); }, // silinecek proje verisi pencerede söylenir
    /** Etkin çizimde DXF / DWG'ye yazılmayan proje verisi, adıyla */
    projectParts: () => parts(), keepCopy,
    projectEdited: losesProject,
    openElsewhere: (p) => { const k = pathKey(p); return !!k && tabs.some((x) => x !== active && [info(x).filePath, info(x).savePath].some((q) => pathKey(q) === k)); }, paint: () => changed('mark'), handleElsewhere,
    /** Öbür sekmelerin dosyaları: ana süreç, kayıt penceresinde bunlardan biri seçilirse yazmaz */
    pathsElsewhere: () => [...new Set(tabs.filter((x) => x !== active).flatMap((x) => [info(x).filePath, info(x).savePath]).filter(Boolean))],
    /** Etkin çizimde boş projeden farklı pano / hesap verisi var mı (yeni çizimin kayıt biçimi: src/savedrawing.js) */
    hasProject: () => { try { return !!H.project && projSigNow() !== projectSig(core.newProject()); } catch { return false; } },
    saveTab, projectChanged, checkProject, saved, background, onDoc, tick, recTick, flush, writeRec, keepProject: () => keepProject(), handleOf, activateHandle, byPath,
    _doSwitch: doSwitch,
  };
}
