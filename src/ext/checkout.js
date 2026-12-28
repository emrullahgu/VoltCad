// Dosya kilidi (checkout) ve dış değişiklik algılama — arayüz.
// Mantık: src/checkout.js (soru metinleri, diskle fark), electron/vclock.cjs + electron/main.cjs (kilit dosyası, izleme).
// Masaüstünde açılan DWG/DXF/VCAD çizimin yanına <ad>.vclock yazılır; başkasının kilitlediği dosya "salt okunur aç / kilidi devral"
// sorusuyla açılır; dosya dışarıda değişince "yeniden yükle / karşılaştır / benimkini koru" sorulur. Tarayıcıda yalnız bilgi verir.
// Komutlar: DOSYAKILIDI (VCKILIT, CHECKOUT), WHOHAS (KIMDE), REVERT (YENIDENYUKLE, VCRELOAD), DISKFARK (VCDIFF)
import { registerCommand, registerAction, registerMenuItem, getHost, onActiveDoc, registerDocState, registry } from '../ext-api.js';
import { CadDocument } from '../document.js';
import { decodeVcad } from '../vcadfile.js';
import { docPathOf, samePath, baseName, parsePrefs, DEFAULT_PREFS, badgeModel, lockPrompt, changePrompt, diffEntities, diffSummary, fmtTime, fmtBytes } from '../checkout.js';
import { t } from '../i18n.js';
import { fileLoss, noticeLoss } from './openguard.js';

const PREF_KEY = 'voltcad.checkout';
const WEB_MSG = t('Dosya kilidi ve dış değişiklik izleme yalnız masaüstü (Windows) sürümünde çalışır — tarayıcı diskteki dosyaya erişemez.');
const desktop = () => (typeof window !== 'undefined' && window.desktop && typeof window.desktop.acquireLock === 'function' ? window.desktop : null);

/** Açık belgenin kilit/izleme durumu */
const S = {
  path: null, mode: 'none', // none | held | readonly | error
  info: null, desc: '', error: '',
  loadTick: 0, seenTick: 0, busy: false, quiet: null, prefs: { ...DEFAULT_PREFS }, errShown: new Set(),
};
let badge = null;

function toast(msg, err = false) { getHost()?.toast?.(msg, err); }
function loadPrefs() { try { return parsePrefs(localStorage.getItem(PREF_KEY)); } catch { return { ...DEFAULT_PREFS }; } }
function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(S.prefs)); } catch { /* depolama kapalı */ } }

// ---------- Başlatma ----------
let tries = 0;
function init() {
  const H = getHost();
  if (!H || !H.app || !H.modelDoc || !document.getElementById('stFile')) { if (++tries < 400) setTimeout(init, 25); return; }
  const D = desktop();
  if (!D) return; // tarayıcı: komutlar yalnız bilgi verir
  S.prefs = loadPrefs();
  injectStyle();
  badge = H.h('span', { id: 'stLock', class: 'st-lock hidden', role: 'button', tabindex: '0', onclick: () => manageDialog(), onkeydown: (e) => { if (e.key === 'Enter') manageDialog(); } });
  document.getElementById('stFile').after(badge);
  // belge yüklenince (aç, yeniden yükle) yol değişmese de durum yeniden değerlendirilir
  onActiveDoc((k, info) => { if (k !== 'load') return; if (info?.switch) { setTimeout(sync, 0); return; } S.loadTick++; setTimeout(sync, 30); }, H);
  D.onExternalChange(onFileEvent);
  const tv = setInterval(sync, 1000); // Kaydet / Farklı kaydet / Yeni çizim yol değişikliklerini yakalar
  tv?.unref?.(); // (yalnız Node testlerinde anlamlı)
  sync();
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') setTimeout(init, 0);

function injectStyle() {
  if (document.getElementById('checkout-style')) return;
  const st = document.createElement('style');
  st.id = 'checkout-style';
  st.textContent = `
.status .st-lock { cursor: pointer; padding: 0 6px; border-radius: 3px; font-weight: 600; }
.status .st-lock.hidden { display: none; }
.status .st-lock.held { color: var(--link); }
.status .st-lock.ro { color: #fff; background: #b3261e; }
.status .st-lock.off { color: var(--accent2); }
.dlg .co-table { border-collapse: collapse; margin: 6px 0; font-size: 12px; }
.dlg .co-table th, .dlg .co-table td { border-bottom: 1px solid var(--line); padding: 3px 10px 3px 0; text-align: left; }
.dlg .co-table td.n { text-align: right; font-variant-numeric: tabular-nums; }
.dlg .co-path { word-break: break-all; }`;
  document.head.append(st);
}

function renderBadge() {
  if (!badge) return;
  const m = badgeModel(S);
  badge.className = 'st-lock ' + (m ? m.cls : 'hidden');
  badge.textContent = m ? m.text : '';
  badge.title = m ? m.title : '';
}

// ---------- Yol değişimi: kilidi bırak / al, izlemeyi taşı ----------
async function sync() {
  const H = getHost(), D = desktop();
  if (!H || !D || S.busy) return;
  const p = docPathOf(H.app);
  const reloaded = S.loadTick !== S.seenTick;
  if (samePath(p, S.path) && !reloaded) return;
  S.busy = true;
  try {
    S.seenTick = S.loadTick;
    // kendi başlattığımız yeniden yüklemeden sonra kilit sorusu tekrar sorulmaz
    const quiet = !!(S.quiet && samePath(S.quiet.path, p) && Date.now() < S.quiet.until);
    if (reloaded) S.quiet = null;
    if (!samePath(p, S.path)) {
      await leave();
      Object.assign(S, { path: p, mode: 'none', ro: false, info: null, desc: '', error: '' });
      await D.watchFile(p && S.prefs.watch ? p : null);
      if (p && S.prefs.lock) await claim(p, !quiet);
    } else if (p) {
      await D.watchFile(S.prefs.watch ? p : null); // yeniden yüklendi: diskteki durum artık bilinen
      if (S.prefs.lock && S.mode !== 'held') await claim(p, !quiet);
    }
  } catch (err) { console.warn('Dosya kilidi:', err); } finally { S.busy = false; renderBadge(); }
}

async function leave() {
  if (S.path && S.mode === 'held') { try { await desktop().releaseLock(S.path); } catch { /* yok say */ } }
}

function apply(r) {
  if (r.writable !== undefined) {
    if (r.writable === false && !S.ro) toast(t('{name} salt okunur işaretli; değişiklikleri kaydetmek için farklı bir ad istenir.', { name: baseName(S.path) }));
    S.ro = r.writable === false;
  }
  if (r.status === 'acquired') Object.assign(S, { mode: 'held', info: r.info, desc: r.desc, error: '' });
  else if (r.status === 'locked') Object.assign(S, { mode: 'readonly', info: r.info, desc: r.desc, error: '' });
  else if (r.status === 'error') {
    Object.assign(S, { mode: 'error', info: null, desc: '', error: r.error || t('hata') });
    const key = String(S.path).toLowerCase();
    if (!S.errShown.has(key)) { S.errShown.add(key); toast(t('{path} için kilit dosyası yazılamadı ({error}) — kilitsiz devam ediliyor; başkaları dosyanın açık olduğunu göremez.', { path: baseName(S.path), error: S.error }), true); }
  } else Object.assign(S, { mode: 'none', info: null, desc: '' });
  renderBadge();
}

async function claim(p, prompt) {
  const D = desktop();
  let r = await D.acquireLock(p);
  if (r.status === 'locked' && r.state === 'stale' && r.own) {
    // aynı kullanıcı + aynı bilgisayardan kalan bayat kilit (ör. program çöktü): sormadan devralınır
    const r2 = await D.acquireLock(p, { force: true });
    if (r2.status === 'acquired') { r = r2; toast(t('{p}: önceki oturumunuzdan kalan eski kilit kaldırıldı', { p: baseName(p) })); }
  }
  if (!samePath(p, S.path)) { if (r.status === 'acquired') D.releaseLock(p).catch(() => {}); return; } // bu arada başka dosya açıldı
  apply(r);
  if (r.status === 'locked' && prompt) enqueue('lock', { path: p, res: r });
}

async function takeOver(p) {
  const r = await desktop().acquireLock(p, { force: true });
  if (!samePath(p, S.path)) return;
  apply(r);
  if (r.status === 'acquired') toast(t('Kilit devralındı: {p}{v}', { p: baseName(p), v: r.tookOverDesc ? t(' (önceki sahibi: {tookOverDesc})', { tookOverDesc: r.tookOverDesc }) : '' }));
  else toast(t('Kilit devralınamadı: {v}', { v: r.error || r.status }), true);
}

// ---------- Çizim sekmeleri (Ü5.9): her sekmenin kendi kilidi vardır; arka plandaki sekmenin kilidi bırakılmaz ----------
const parked = new Set(); // arka plandaki sekmelerin {path, mode, info, desc, error, stat} durumu
let checking = null; // sekmeye dönünce süren disk denetimi
/** Kaydetmeden önce (SAVEALL, kapatırken kaydet): denetim bitti ve yanıt bekleyen "dosya diskte değişti" sorusu yok mu */
registry.fileReady = async () => { await checking; return !queue.has('change') && prompting !== 'change'; };
const sameStat = (a, b) => !!b && Math.abs(a.mtimeMs - b.mtimeMs) < 1 && a.size === b.size;
registerDocState({
  key: 'checkout',
  save: () => {
    const D = desktop();
    if (!D) return null;
    // art arda açılan dosyalar: kilit daha alınmadan / alınırken başka sekmeye geçildi → arka planda alınır (claimParked)
    const real = docPathOf(getHost()?.app), late = !!real && (S.busy || !samePath(real, S.path) || S.loadTick !== S.seenTick);
    const st = { path: late ? real : S.busy ? null : S.path, late, mode: S.busy || late ? 'none' : S.mode, ro: S.ro && !late, info: S.info, desc: S.desc, error: S.error, quiet: S.quiet, stat: null };
    if (st.path) { parked.add(st); if (late) claimParked(st); st.ready = Promise.resolve(D.checkFile?.()).then((r) => { if (r && samePath(r.path, st.path)) st.stat = r.known || null; }).catch(() => {}); watchParked(); }
    return st;
  },
  restore: (doc, st) => {
    if (st) parked.delete(st);
    Object.assign(S, { ro: !!st?.ro, path: st?.path || null, mode: st?.mode || 'none', info: st?.info || null, desc: st?.desc || '', error: st?.error || '', quiet: st?.quiet || null });
    S.seenTick = st?.late ? S.loadTick - 1 : S.loadTick; // kilidi alınamamış sekme: sync yeniden dener ve gerekirse sorar
    renderBadge();
    const D = desktop(), path = S.path;
    if (!D || !badge) return;
    // tek dosya izlenir: sekmenin dosyası yeniden izlenir; arka plandayken diskte değiştiyse sorulur
    checking = (async () => {
      await st?.ready;
      if (!samePath(path, S.path)) return;
      const r = await D.watchFile(path && S.prefs.watch ? path : null);
      watchParked();
      if (path && samePath(path, S.path) && S.prefs.watch && st?.stat && r?.ok && !sameStat(st.stat, r?.stat)) enqueue('change', { kind: r?.stat ? 'changed' : 'deleted', path, stat: r?.stat || null, known: st.stat });
    })().catch((err) => console.warn('Dosya izleme:', err));
  },
  forget: (st) => { if (!st) return; st.gone = true; parked.delete(st); watchParked(); if (st.path && st.mode === 'held') desktop()?.releaseLock(st.path)?.catch?.(() => {}); },
});

/** Kilidi alınmadan arka plana geçen sekme: süren iş bitince kilidi alınır. Başkasındaysa sekmeye dönünce sorulur. */
async function claimParked(st) {
  const D = desktop();
  for (let i = 0; S.busy && i < 200; i++) await new Promise((r) => setTimeout(r, 50));
  if (!D || !S.prefs.lock || !parked.has(st)) return;
  try {
    const r = await D.acquireLock(st.path);
    if (r?.status !== 'acquired') return;
    if (st.gone) { D.releaseLock(st.path)?.catch?.(() => {}); return; } // bu arada kapatıldı
    if (parked.has(st)) Object.assign(st, { mode: 'held', late: false, info: r.info, desc: r.desc, ro: r.writable === false });
  } catch (err) { console.warn('Dosya kilidi:', err); }
}
/** Arka plandaki sekmelerin dosyaları da izlenir: değişince haber verilir ve sekmesi işaretlenir; soru sekmeye dönünce sorulur */
function watchParked() { const D = desktop(); if (D && badge) D.watchFile(null, { background: S.prefs.watch ? [...parked].map((x) => x.path).filter(Boolean) : [] })?.catch?.(() => {}); }
registry.changedOnDisk = (p) => !!p && [...parked].some((x) => x.diskChanged && samePath(x.path, p));

// ---------- Ana süreçten gelen olaylar ----------
function onFileEvent(ev) {
  if (ev?.kind === 'unreachable') { toast(t('{name}: dosyaya ulaşılamıyor (ağ bağlantısı kopmuş ya da klasör taşınmış olabilir). Çiziminiz açık; kaydetmeden önce bağlantıyı denetleyin.', { name: baseName(ev.path) }), true); return; }
  if (ev?.kind === 'changed' || ev?.kind === 'deleted') for (const st of parked) if (samePath(ev.path, st.path) && !samePath(ev.path, S.path)) {
    st.diskChanged = true; st.stat ||= ev.known || null; // dönüşte sorulacak karşılaştırma için bilinen durum
    registry.fileTabs?.paint?.();
    toast(ev.kind === 'deleted' ? t('{name} diskten silindi ya da taşındı. Çizim sekmesinde açık.', { name: baseName(ev.path) }) : t('{name} diskte değişti. Ayrıntı için sekmesine geçin.', { name: baseName(ev.path) }));
  }
  if (ev?.kind === 'lock-lost') for (const st of parked) if (samePath(ev.path, st.path)) Object.assign(st, { mode: 'readonly', info: ev.info, desc: ev.desc });
  if (!ev || !samePath(ev.path, S.path)) return;
  if (ev.kind === 'lock-lost') { Object.assign(S, { mode: 'readonly', info: ev.info, desc: ev.desc }); renderBadge(); enqueue('lost', ev); return; }
  if ((ev.kind === 'changed' || ev.kind === 'deleted') && S.prefs.watch) enqueue('change', ev);
}

// Sorular tek tek ve başka bir pencere (diyalog) açık değilken gösterilir; aynı türden bekleyen soru en yenisiyle değişir.
const queue = new Map();
let prompting = false;
function enqueue(kind, data) { queue.set(kind, data); pump(); }
/** Yarıda kalan soruyu (daha yenisi beklemiyorsa) yeniden kuyruğa koyar; pump açık pencere kapanınca gösterir */
function requeue(kind, data) { if (!queue.has(kind)) queue.set(kind, data); }
async function pump() {
  if (prompting || !queue.size) return;
  if (document.getElementById('dlg')?.open || document.getElementById('busy')?.classList.contains('on')) { setTimeout(pump, 400); return; }
  const [kind, data] = queue.entries().next().value;
  queue.delete(kind);
  prompting = kind;
  try { await HANDLERS[kind](data); } catch (err) { console.warn('Dosya kilidi sorusu:', err); } finally { prompting = false; }
  if (queue.size) setTimeout(pump, 50);
}

/** Sorumuz yanıtlanmadan başka bir pencere (#dlg tek öğedir) onun yerini aldı: soru yeniden kuyruğa girer */
const REPLACED = Symbol('pencere değişti');
/**
 * {title, text[], choices[]} → seçilen anahtar (Esc: null; başka pencere yerini aldıysa REPLACED).
 * main.js openDlg her açılışta #dlg içeriğini ve onclose'u değiştirir; önceki söz (promise) hiç çözülmez ve kuyruk
 * kalıcı olarak dururdu. Formumuz belgeden ayrılınca (isConnected=false) söz REPLACED ile çözülür.
 */
function ask(model, extra = []) {
  const H = getHost(), h = H.h;
  let form = null, settle = null;
  const p = H.openDlg((f, resolve, close) => {
    form = f; settle = resolve;
    f.append(h('h2', {}, model.title), ...model.text.map((tv) => h('p', { class: 'muted' }, tv)), ...extra,
      h('div', { class: 'actions' }, ...model.choices.map((c) => h('button', { class: 'btn' + (c.primary ? ' primary' : ''), type: 'button', autofocus: !!c.primary, onclick: () => { resolve(c.key); close(); } }, c.label))));
  });
  const tv = setInterval(() => { if (form && form.isConnected === false) settle(REPLACED); }, 250);
  return Promise.resolve(p).finally(() => clearInterval(tv));
}

const HANDLERS = {
  async lock({ path, res }) {
    if (!samePath(path, S.path) || S.mode !== 'readonly') return;
    const k = await ask(lockPrompt(res, baseName(path)));
    if (k === REPLACED) { requeue('lock', { path, res }); return; }
    if (!samePath(path, S.path)) return;
    if (k === 'takeover') await takeOver(path);
    else toast(t('{path} salt okunur açıldı — bu dosyanın üzerine kaydedilmez (kilit: {v})', { path: baseName(path), v: res.desc || '?' }));
  },
  async lost(ev) {
    if (!samePath(ev.path, S.path)) return;
    const k = await ask({
      title: t('Dosya kilidi kaybedildi'),
      text: [t('{path} kilidi başkası tarafından devralındı: {desc}.', { path: baseName(ev.path), desc: ev.desc || 'bilinmiyor' }), t('Çizim artık salt okunur: bu dosyanın üzerine kaydedilmez, farklı bir ad istenir. Kilidi geri almak öbür kullanıcının çalışmasıyla çakışabilir.')],
      choices: [{ key: 'takeover', label: t('Kilidi geri al') }, { key: 'ok', label: t('Tamam'), primary: true }],
    });
    if (k === REPLACED) { requeue('lost', ev); return; }
    if (k === 'takeover' && samePath(ev.path, S.path)) await takeOver(S.path);
  },
  async change(ev) {
    const H = getHost();
    if (!samePath(ev.path, S.path) || !S.prefs.watch) return;
    const path = S.path;
    let k = await ask(changePrompt(ev, { name: baseName(path), dirty: !!H.modelDoc.dirty, readonly: S.mode === 'readonly', desc: S.desc }));
    if (k === REPLACED) { requeue('change', ev); return; }
    if (!samePath(path, S.path)) return;
    if (k === 'compare') k = await compareFlow(path, true);
    if (k === REPLACED) { requeue('change', ev); return; }
    if (k === 'reload') { await reload(path); return; }
    await desktop().watchFile(path); // "benimkini koru": diskteki durum bilinen sayılır (bir sonraki değişiklikte yine sorulur)
    if (ev.kind === 'changed' && k !== 'select') toast(t('Diskteki sürüm yok sayıldı — kaydederseniz üzerine yazılır. Diskteki sürüme dönmek için: REVERT'));
  },
};

async function reload(path) {
  const D = desktop();
  S.quiet = { path, until: Date.now() + 60000 };
  if (!S.prefs.watch) await D.watchFile(path); // yeniden yükleme yalnız izlenen dosyada çalışır
  registry.fileTabs?.expectReload?.(path); // aynı sekmede yeniden yüklensin (açık dosyaya geçilmesin)
  const ok = await D.reloadFile(path);
  if (!ok) {
    S.quiet = null;
    registry.fileTabs?.expectReload?.(null);
    if (!S.prefs.watch) await D.watchFile(null);
    toast(t('Dosya yeniden yüklenemedi (diskte bulunamadı ya da erişilemiyor)'), true);
  }
}

// ---------- Diskteki sürümle karşılaştırma ----------
function parseInWorker(name, buffer) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../parser.worker.js', import.meta.url), { type: 'module' });
    const done = (fn, v) => { w.terminate(); fn(v); };
    w.onmessage = (ev) => (ev.data?.ok ? done(resolve, ev.data.db) : done(reject, new Error(ev.data?.error ? t(ev.data.error, ev.data.params) : t('Ayrıştırılamadı'))));
    w.onerror = (ev) => done(reject, new Error(ev.message || t('Dosya okunurken beklenmeyen bir hata oluştu.')));
    w.postMessage({ id: 1, name, buffer }, [buffer]);
  });
}
async function loadDiskDoc(name, buffer) {
  const d = new CadDocument();
  if (/\.vcad$/i.test(name)) {
    const o = decodeVcad(buffer).obj; // gömülü resimli proje zip'tir
    if (o?.format !== 'voltcad') throw new Error(t('VoltCAD proje dosyası değil'));
    // geçici belge: eklenti kancaları çalışırsa dosyadaki değişkenler ve makrolar etkin çizime uygulanırdı
    const hooks = registry.nativeHooks;
    registry.nativeHooks = [];
    try { d.loadNative(o, name); } finally { registry.nativeHooks = hooks; }
  } else {
    const db = await parseInWorker(name, buffer);
    await noticeLoss(fileLoss(name, db)); // yarım dosyada eksik nesneler "yalnız sizde" görünür
    d.load(db, name);
  }
  return d;
}
const entitiesOf = (doc) => { const ids = doc.order.filter((id) => doc.items.has(id)); return { ids, list: ids.map((id) => doc.items.get(id).e) }; };

/** Karşılaştırma penceresi. fromPrompt: dış değişiklik sorusundan geldiyse yeniden yükle / koru seçenekleri de vardır. */
async function compareFlow(path, fromPrompt) {
  const H = getHost(), D = desktop(), h = H.h;
  const f = await D.openPath(path);
  if (!f) { toast(t('Diskteki dosya okunamadı (silinmiş ya da erişim yok)'), true); return fromPrompt ? 'keep' : null; }
  toast(t('Diskteki sürüm okunuyor ve karşılaştırılıyor…'));
  const size = f.data?.byteLength ?? NaN; // arabellek işçiye aktarılınca boşalır
  let disk;
  try { disk = await loadDiskDoc(f.name, f.data); } catch (err) { toast(t('Diskteki sürüm çözümlenemedi: {message}', { message: err.message }), true); return fromPrompt ? 'keep' : null; }
  const md = H.modelDoc;
  const A = entitiesOf(md), B = entitiesOf(disk);
  const d = diffEntities(A.list, B.list);
  const layersA = new Set(md.layers.keys()), layersB = new Set(disk.layers.keys());
  const onlyLA = [...layersA].filter((l) => !layersB.has(l)), onlyLB = [...layersB].filter((l) => !layersA.has(l));
  const types = Object.entries(d.byType).sort((a, b) => (b[1].mine + b[1].disk + b[1].changed) - (a[1].mine + a[1].disk + a[1].changed));
  const extra = [];
  if (types.length) extra.push(h('table', { class: 'co-table' }, h('tr', {}, h('th', {}, t('Tür')), h('th', {}, t('Yalnız sizde')), h('th', {}, t('Yalnız diskte')), h('th', {}, t('Değişmiş'))),
    ...types.slice(0, 15).map(([tv, c]) => h('tr', {}, h('td', {}, tv), h('td', { class: 'n' }, String(c.mine)), h('td', { class: 'n' }, String(c.disk)), h('td', { class: 'n' }, String(c.changed))))));
  if (onlyLA.length || onlyLB.length) extra.push(h('p', { class: 'muted' }, [onlyLA.length && t('Yalnız sizde olan katmanlar: {v}{v2}', { v: onlyLA.slice(0, 12).join(', '), v2: onlyLA.length > 12 ? '…' : '' }), onlyLB.length && t('Yalnız diskte olan katmanlar: {v}{v2}', { v: onlyLB.slice(0, 12).join(', '), v2: onlyLB.length > 12 ? '…' : '' })].filter(Boolean).join(' · ')));
  const mineDiff = [...d.onlyMine, ...d.changed.map((c) => c.mine)].map((i) => A.ids[i]);
  const choices = [];
  if (mineDiff.length) choices.push({ key: 'select', label: t('Farklı {mineDiffCount} nesnemi seç', { mineDiffCount: mineDiff.length }) });
  if (fromPrompt) choices.push({ key: 'keep', label: t('Benimkini koru') }, { key: 'reload', label: t('Diskteki sürümü yükle'), primary: true });
  else choices.push({ key: 'reload', label: t('Diskteki sürüme dön') }, { key: 'close', label: t('Kapat'), primary: true });
  const cf = await D.checkFile().catch(() => null);
  const when = cf && samePath(cf.path, path) && cf.disk ? fmtTime(cf.disk.mtimeMs) + ', ' : '';
  const k = await ask({ title: t('Diskteki sürümle karşılaştırma — {path}', { path: baseName(path) }), choices, text: [...diffSummary(d, { mineCount: A.list.length, diskCount: B.list.length }), t('Diskteki dosya: {when}{size}. Yalnız model alanı karşılaştırılır; "yalnız diskte" nesneler çizime eklenmez.', { when, size: fmtBytes(size) })] }, extra);
  if (k === REPLACED) return fromPrompt ? REPLACED : null;
  if (k === 'select') { selectIds(mineDiff); return fromPrompt ? 'select' : null; }
  if (k === 'reload' && !fromPrompt) { await reload(path); return null; }
  return k || (fromPrompt ? 'keep' : null);
}

function selectIds(ids) {
  const H = getHost(), ed = H.editor, md = H.modelDoc;
  if (ed.doc !== md) { toast(t('Farklı nesneleri seçmek için Model sekmesine geçin'), true); return; }
  ed.sel.clear();
  let box = null;
  for (const id of ids) {
    const it = md.items.get(id);
    if (!it) continue;
    ed.sel.add(id);
    const b = it.bbox;
    if (b && b.every(Number.isFinite)) box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : [...b];
  }
  ed.selectionChanged();
  if (box) H.renderer.zoomBox(box, 0.1);
  H.renderer.request?.();
  toast(t('{size} farklı nesne seçildi', { size: ed.sel.size }));
}

// ---------- Komutlar ----------
function lockLine(q) {
  if (!q || q.status !== 'ok') return t('Kilit bilgisi alınamadı.');
  if (q.state === 'mine') return t('Kilit sizde — {desc}', { desc: q.desc });
  if (q.state === 'foreign') return t('Başkası düzenliyor — {desc}', { desc: q.desc });
  if (q.state === 'stale') return t('Eski kilit ({v}) — {desc}', { v: q.reason || t('geçersiz'), desc: q.desc });
  return t('Kilit yok — dosya şu anda kimsede açık görünmüyor.');
}

async function manageDialog() {
  const H = getHost(), D = desktop();
  if (!D) { toast(WEB_MSG); return; }
  const p = S.path, h = H.h;
  const q = p ? await D.queryLock(p) : null;
  const lockChk = h('input', { type: 'checkbox', checked: S.prefs.lock }), watchChk = h('input', { type: 'checkbox', checked: S.prefs.watch });
  const btn = (key, label, primary) => ({ key, label, primary });
  const acts = [];
  if (p && S.mode === 'held') acts.push(btn('release', t('Kilidi bırak')));
  if (p && S.mode !== 'held') acts.push(btn('take', q?.state === 'foreign' || q?.state === 'stale' ? t('Kilidi devral') : t('Kilidi al')));
  if (p) acts.push(btn('compare', t('Diskle karşılaştır…')), btn('revert', t('Diskteki sürüme dön')));
  acts.push(btn('close', t('Kapat'), true));
  const k = await H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('Dosya kilidi ve dış değişiklikler')),
      p ? h('p', {}, h('b', {}, baseName(p)), h('br'), h('small', { class: 'muted co-path' }, p)) : h('p', { class: 'muted' }, t('Açık çizim diskte kayıtlı bir DWG/DXF/VCAD dosyası değil (yeni çizim) — kilit ve izleme yok.')),
      p ? h('p', {}, lockLine(q) + (S.mode === 'error' ? t(' (bu oturumda kilit yazılamadı: {error})', { error: S.error }) : '') + (S.mode === 'readonly' ? t(' — çizim salt okunur.') : '')) : '',
      h('label', { class: 'chk' }, lockChk, t('Açtığım çizimleri kilitle (yanına <ad>.vclock yazılır)')),
      h('label', { class: 'chk' }, watchChk, t('Dosya diskte dışarıdan değişince haber ver')),
      h('p', { class: 'muted' }, t('Kilit dosyası çizimle aynı klasördedir; aynı dosyayı açan diğer VoltCAD kullanıcıları kimin, hangi bilgisayardan, ne zamandan beri çalıştığını görür ve dosyanın üzerine kaydedemez. Program kapanınca kilit silinir; çökme ya da ağ kopmasında 30 dk sonra geçersiz sayılır.')),
      h('div', { class: 'actions' }, ...acts.map((c) => h('button', { class: 'btn' + (c.primary ? ' primary' : ''), type: 'button', autofocus: !!c.primary, onclick: () => { resolve(c.key); close(); } }, c.label))));
  });
  await setPrefs({ lock: lockChk.checked, watch: watchChk.checked });
  if (!p || !samePath(p, S.path)) return;
  if (k === 'release') { await D.releaseLock(p); apply({ status: 'none' }); toast(t('Kilit bırakıldı: {p} (yeniden almak için DOSYAKILIDI)', { p: baseName(p) })); }
  else if (k === 'take') {
    if (q?.state === 'foreign' && !(await H.confirm(t('Kilidi devral'), t('{p} şu anda düzenleniyor: {desc}. Devralırsanız onun kaydedeceği değişikliklerle çakışma olabilir. Devralınsın mı?', { p: baseName(p), desc: q.desc }), t('Devral')))) return;
    await takeOver(p);
  } else if (k === 'compare') await compareFlow(p, false);
  else if (k === 'revert') await revert();
}

async function setPrefs(np) {
  const D = desktop(), old = S.prefs;
  S.prefs = np; savePrefs();
  if (!S.path) return;
  if (old.watch !== np.watch) watchParked();
  if (old.watch !== np.watch) await D.watchFile(np.watch ? S.path : null);
  if (old.lock && !np.lock && S.mode === 'held') { await D.releaseLock(S.path); apply({ status: 'none' }); }
  if (!old.lock && np.lock && S.mode !== 'held') await claim(S.path, true);
}

async function whoHas() {
  const H = getHost(), D = desktop(), h = H.h;
  if (!D) { toast(WEB_MSG); return; }
  let q = S.path ? await D.queryLock(S.path) : await D.whoHas();
  while (q) {
    if (q.status === 'unsupported') { toast(t('Yalnız DWG/DXF/VCAD çizimleri sorgulanabilir'), true); return; }
    const info = q.info && !q.info.corrupt && !q.info.unreadable ? q.info : null;
    const rows = info ? [[t('Kullanıcı'), info.user], [t('Bilgisayar'), info.machine], [t('Açılış'), fmtTime(Date.parse(info.opened))], [t('Son etkinlik'), fmtTime(Date.parse(info.beat))], ['Program', info.app || 'VoltCAD']] : [];
    const k = await H.openDlg((f, resolve, close) => {
      f.append(h('h2', {}, t('Dosya kimde açık? — {path}', { path: baseName(q.path) })), h('p', { class: 'muted co-path' }, q.path), h('p', {}, lockLine(q)),
        rows.length ? h('table', { class: 'co-table' }, ...rows.map(([a, b]) => h('tr', {}, h('th', {}, a), h('td', {}, b || '?')))) : '',
        q.autocad ? h('p', {}, t('AutoCAD (.dwl): {desc}', { desc: q.autocad.desc || '?' })) : '', // Ü2.8: AutoCAD kilidi
        h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve('other'); close(); } }, t('Başka çizim seç…')),
          h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, t('Kapat'))));
    });
    if (k !== 'other') return;
    q = await D.whoHas();
  }
}

async function revert() {
  const D = desktop();
  if (!D) { toast(WEB_MSG); return; }
  if (!S.path) { toast(t('Açık çizim diskte kayıtlı değil — dönülecek sürüm yok'), true); return; }
  await reload(S.path); // kaydedilmemiş değişiklik varsa açılışta onay istenir
}

registerCommand(['DOSYAKILIDI', 'VCKILIT', 'CHECKOUT'], 'checkoutdlg');
registerAction('checkoutdlg', () => { manageDialog(); });
registerCommand(['WHOHAS', 'KIMDE'], 'checkoutwhohas');
registerAction('checkoutwhohas', () => { whoHas(); });
registerCommand(['REVERT', 'YENIDENYUKLE', 'VCRELOAD'], 'checkoutrevert');
registerAction('checkoutrevert', () => { revert(); });
registerCommand(['DISKFARK', 'VCDIFF'], 'checkoutdiff');
registerAction('checkoutdiff', () => {
  if (!desktop()) { toast(WEB_MSG); return; }
  if (!S.path) { toast(t('Açık çizim diskte kayıtlı değil — karşılaştırılacak dosya yok'), true); return; }
  compareFlow(S.path, false);
});
registerMenuItem({ label: t('Dosya kilidi / dış değişiklik…'), kbd: 'DOSYAKILIDI', run: () => getHost().editor.run('DOSYAKILIDI') });
