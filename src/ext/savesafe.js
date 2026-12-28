// Kayıt güvenliği (Ü2.8) — arayüz. Mantık: src/savesafe.js · ana süreç: electron/savesafe.cjs, electron/ipc/savesafe.cjs
// AutoCAD gibi:
//   SAVETIME      otomatik kayıt aralığı (dakika; 0 kapalı; varsayılan 10). Masaüstünde .sv$ dosyası yazılır (userData/autosave).
//                 Tarayıcıdaki IndexedDB otomatik kurtarması (main.js) değişmeden sürer.
//   ISAVEBAK      1: kaydetmeden önce eski sürüm .bak olarak yedeklenir (pano.dwg → pano.bak, pano.dxf → pano.dxf.bak)
//   SAVEFILEPATH  otomatik kayıt klasörü (salt okunur)   ·   SAVEFILE  geçerli .sv$ dosyası (salt okunur)
//   DRAWINGRECOVERY (ÇİZİMKURTARMA, CIZIMKURTARMA)  Çizim Kurtarma Yöneticisi: önceki oturumdan kalan .sv$ dosyaları.
//                 Açılışta kalıntı varsa kendiliğinden açılır.   DRAWINGRECOVERYHIDE  yöneticiyi kapatır.
// Kayıt her zaman atomiktir (geçici dosya + fsync + yeniden adlandırma) ve AutoCAD'in .dwl/.dwl2 kilitleri okunup yazılır
// (bkz. src/ext/checkout.js, electron/main.cjs). Ağ erişimi yok.
import { hasWork } from '../tabs/emptydoc.js';
import { registerCommand, registerAction, registerSysvar, registerInit, getSysvar, getHost, onActiveDoc, registerDocState, registry } from '../ext-api.js';
import { encodeVcadIdle } from '../vcadfile.js';
import { newSessionKey, autosaveDue, recoveryRows, recoveredName, fmtSize, SAVETIME_DEFAULT, SAVETIME_MAX, shouldAutoOpen, seenAfterShow, parseSeen } from '../savesafe.js';
import { ipcMessage } from '../ipcmsg.js';
import { storageState } from '../storageready.js';
import { t } from '../i18n.js';

const NS = 'savesafe';
const desktop = () => (typeof window !== 'undefined' && window.desktop && typeof window.desktop.call === 'function' ? window.desktop : null);
const S = { dir: '', writing: false, shownAtStart: false, failed: false };
// Ü5.9: her sekmenin kendi .sv$ oturumu vardır (anahtar, sayaç, dosya)
const fresh = () => ({ key: newSessionKey(), dirtySince: null, lastWrite: 0, file: '', sig: null }); // sig: arka plandaki çizimin yazılan hâli
let cur = fresh();
// açılışta gösterilmiş .sv$ listesi (dosya|zaman): yönetici yalnız yeni bir çökme kalıntısı varsa kendiliğinden açılır
const SEEN_KEY = 'voltcad.drm.seen';
function loadSeen() { try { return parseSeen(localStorage.getItem(SEEN_KEY)); } catch { return []; } }
function saveSeen(rows) { try { localStorage.setItem(SEEN_KEY, JSON.stringify(seenAfterShow(rows))); } catch { /* depolama kapalı */ } }

registerSysvar('SAVETIME', { type: 'int', init: SAVETIME_DEFAULT, min: 0, max: SAVETIME_MAX, scope: 'registry',
  desc: t('Otomatik kayıt aralığı (dakika; 0 kapalı). Masaüstünde .sv$ dosyasına yazılır') });
registerSysvar('ISAVEBAK', { type: 'int', init: 1, values: [0, 1], scope: 'registry',
  desc: t('Kaydederken yedek (.bak) dosyası oluştur (1 açık)') });
registerSysvar('SAVEFILEPATH', { type: 'string', readOnly: true, desc: t('Otomatik kayıt (.sv$) klasörü'), get: () => S.dir });
registerSysvar('SAVEFILE', { type: 'string', readOnly: true, desc: t('Geçerli otomatik kayıt dosyasının adı'), get: () => cur.file });

registerCommand(['DRAWINGRECOVERY', 'ÇİZİMKURTARMA', 'CIZIMKURTARMA', 'DRM'], 'drawingrecovery');
registerCommand(['DRAWINGRECOVERYHIDE', 'ÇİZİMKURTARMAGİZLE', 'CIZIMKURTARMAGIZLE'], 'drawingrecoveryhide');
registerAction('drawingrecovery', () => { openManager(true); });
registerAction('drawingrecoveryhide', () => { const d = document.getElementById('dlg'); if (d?.open && d.querySelector('.drm')) d.close(); });

function toast(msg, err = false) { getHost()?.toast?.(msg, err); }

// ---------- Otomatik kayıt (.sv$) ----------
async function removeCurrent(st = cur) {
  const D = desktop();
  if (!D || !st.file) return;
  st.file = '';
  try { await D.call(NS, 'remove', { key: st.key }); } catch { /* yok */ }
}
/** Açık çizimler: {tab, doc, st}. Arka plandakinin sayacı sekmesiyle saklanan durumdadır */
function drawings() {
  const F = registry.fileTabs, H = getHost();
  if (!F?.tabs) return H?.modelDoc ? [{ tab: null, doc: H.modelDoc, st: cur }] : [];
  return F.tabs.map((tab) => ({ tab, doc: tab.doc, st: tab === F.active ? cur : tab.modules?.get('savesafe') })).filter((x) => x.st);
}
/** Bir çizimin .sv$ dosyasını yazar (verilmezse etkin çizim) */
async function writeNow({ tab = null, st = cur } = {}) {
  const H = getHost(), D = desktop(), F = registry.fileTabs, back = !!tab && tab !== F?.active;
  if (!H || !D || S.writing || typeof H.vcadData !== 'function') return false;
  S.writing = true;
  const a = back ? F.info(tab) : { fileName: H.app?.fileName, filePath: H.app?.filePath }; // yazım sürerken sekme değişebilir
  const sig = tab ? F.sigOf(tab) : null;
  try {
    const pack = await encodeVcadIdle(back ? F.snapshot(tab) : H.vcadData());
    const bytes = typeof pack.data === 'string' ? new TextEncoder().encode(pack.data) : pack.data; // JSON ya da zip (Uint8Array)
    // yazılırken sekme değişebilir: ad ve yol kaydın başındaki çizimindir
    const r = await D.call(NS, 'write', { key: st.key, name: String(a.fileName || 'Drawing1.dwg').slice(0, 260), path: typeof a.filePath === 'string' ? a.filePath.slice(0, 4096) : null, bytes });
    st.file = r?.file || st.file; st.lastWrite = Date.now(); st.sig = sig; S.failed = false;
    if (st.closed) await removeCurrent(st); // yazarken sekme kapandı
    return true;
  } catch (err) {
    console.warn('Otomatik kayıt (.sv$) yazılamadı', err);
    st.lastWrite = Date.now(); // her 15 sn'de değil, SAVETIME aralığında yeniden denenir
    if (!S.failed) { S.failed = true; toast(t('Otomatik kayıt yapılamıyor: {msg} Çalışmanızı elle kaydedin.', { msg: ipcMessage(err) }), true); } // r6: sessiz kalırsa kullanıcı korunduğunu sanır
    return false;
  } finally { S.writing = false; }
}
function tick() {
  const F = registry.fileTabs, due = [];
  for (const x of drawings()) {
    const { tab, doc, st } = x;
    if (!doc.dirty) { st.dirtySince = null; if (st.file) removeCurrent(st); continue; } // kaydedildi / yeni çizim: .sv$ gereksiz
    if (st.dirtySince == null) st.dirtySince = Date.now();
    if (tab && tab !== F.active && st.file && st.sig === F.sigOf(tab)) continue; // arka planda, yazıldığından beri değişmedi
    if (!st.file && !tab?.projDirty && !hasWork(doc)) continue; // yeni, dokunulmamış çizim. Boşaltılmış model de yazılır
    if (autosaveDue({ dirty: true, dirtySince: st.dirtySince, lastWrite: st.lastWrite, minutes: getSysvar('SAVETIME', SAVETIME_DEFAULT) })) due.push(x);
  }
  // her turda en çok bir çizim yazılır: en uzun bekleyen
  const x = due.sort((a, b) => Math.max(a.st.dirtySince, a.st.lastWrite) - Math.max(b.st.dirtySince, b.st.lastWrite))[0];
  if (x) writeNow(x);
}
/** İşletim sistemi kapanıyor: kaydedilmemiş bütün çizimler sırayla yazılır */
async function flushAll() {
  for (const x of drawings()) {
    while (S.writing) await new Promise((r) => setTimeout(r, 20));
    if (x.doc.dirty && !x.tab?.dropped && (x.tab?.projDirty || hasWork(x.doc))) await writeNow(x);
  }
}

registerDocState({
  key: 'savesafe',
  save: () => cur,
  restore: (doc, st) => { cur = st || fresh(); },
  forget: (st) => { if (st) { st.closed = true; removeCurrent(st); } },
});
registerInit((H) => {
  const D = desktop();
  if (!D || typeof window === 'undefined') return; // tarayıcı: IndexedDB kurtarması (main.js) yeterli
  D.call(NS, 'info', null).then((r) => { S.dir = r?.dir || ''; }).catch(() => {});
  if (H.modelDoc?.on) onActiveDoc((k, info) => { if (k === 'load' && !info?.switch) { cur.closed = true; removeCurrent(); cur = fresh(); } }, H);
  // kayıtta .bak yedeği alınamadı (salt okunur / başka programda açık .bak): çizim kaydedildi, kullanıcı uyarılır
  try {
    D.onExternalChange?.((ev) => {
      // işletim sistemi kapanıyor: kurtarma deposu kapalıysa filetabs.js yazamaz, son iş .sv$'a yazılır
      if (ev?.kind === 'flush' && storageState() !== 'ready') flushAll();
      if (ev?.kind !== 'backup-failed') return;
      setTimeout(() => toast(t('.bak yedeği alınamadı ({error}): {bak} — çizim yine de kaydedildi.', { error: ev.error || '?', bak: ev.bak || '?' }), true), 1500);
    });
  } catch { /* yok */ }
  const tv = setInterval(tick, 15000);
  tv?.unref?.();
  // açılışta önceki oturumdan kalan .sv$ varsa yönetici açılır (IndexedDB kurtarma sorusundan sonra)
  setTimeout(() => openManager(false), 2500);
});

// ---------- Çizim Kurtarma Yöneticisi ----------
async function openManager(manual) {
  const H = getHost(), D = desktop();
  if (!H) return;
  if (!D) { if (manual) toast(t('Çizim kurtarma (.sv$) yalnız masaüstü sürümünde; tarayıcıda otomatik kurtarma açılışta sorulur.')); return; }
  let list = [];
  try { list = await D.call(NS, 'list', null); } catch (err) { if (manual) toast(t('Otomatik kayıt klasörü okunamadı: {msg}', { msg: err?.message || err }), true); return; }
  const rows = recoveryRows(list);
  if (!manual) {
    if (S.shownAtStart || !rows.length || !shouldAutoOpen(rows, loadSeen())) return;
    // başka bir pencere (ör. IndexedDB kurtarma sorusu) açıksa kapanmasını bekle
    if (document.getElementById('dlg')?.open || document.getElementById('busy')?.classList.contains('on')) { setTimeout(() => openManager(false), 800); return; }
    S.shownAtStart = true;
    saveSeen(rows); // bir sonraki açılışta aynı dosyalar için yeniden açılmaz (DRAWINGRECOVERY ile her zaman açılır)
  }
  if (manual && !rows.length) { toast(t('Kurtarılacak çizim yok (otomatik kayıt klasörü: {dir})', { dir: S.dir || '?' })); return; }
  const h = H.h;
  await H.openDlg((f, resolve, close) => {
    const body = h('tbody');
    const render = (items) => {
      body.replaceChildren(...items.map((r) => h('tr', {},
        h('td', {}, h('b', {}, r.name), r.path ? h('div', { class: 'muted', style: 'font-size:11px;word-break:break-all' }, r.path) : ''),
        h('td', {}, r.when), h('td', { style: 'text-align:right' }, fmtSize(r.size)),
        h('td', {},
          h('button', { class: 'btn small primary', type: 'button', onclick: async () => { close(); resolve(null); await recover(r); } }, t('Aç')),
          ' ',
          h('button', { class: 'btn small danger', type: 'button', onclick: async () => {
            if (!(await H.confirm(t('Otomatik kaydı sil'), t('"{name}" ({when}) otomatik kaydı kalıcı olarak silinsin mi? Geri alınamaz.', { name: r.name, when: r.when }), t('Sil')))) { openManager(true); return; }
            try { await D.call(NS, 'discard', { file: r.file }); toast(t('Silindi: {file}', { file: r.file })); } catch (err) { toast(String(err?.message || err), true); }
            openManager(true);
          } }, t('Sil'))))));
    };
    render(rows);
    f.append(h('div', { class: 'drm' },
      h('h2', {}, t('Çizim Kurtarma Yöneticisi')),
      h('p', { class: 'muted' }, t('Program beklenmedik biçimde kapandığında kaydedilmemiş çalışmanız otomatik kayıt (.sv$) dosyalarında kalır. Birini açıp Farklı kaydet ile saklayın; gerekmeyenleri silin.')),
      h('table', { class: 'co-table', style: 'width:100%' }, h('thead', {}, h('tr', {}, h('th', {}, t('Çizim')), h('th', {}, t('Otomatik kayıt zamanı')), h('th', {}, t('Boyut')), h('th', {}, ''))), body),
      h('p', { class: 'muted', style: 'font-size:11px' }, t('Klasör: {dir} · .sv$ dosyası uzantısı .vcad yapılarak da açılabilir. Kaydederken önceki sürüm .bak olarak yedeklenir (ISAVEBAK).', { dir: S.dir || '?' })),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, t('Kapat')))));
  });
}

async function recover(r) {
  const H = getHost(), D = desktop();
  try {
    const got = await D.call(NS, 'read', { file: r.file });
    if (!got?.bytes) { toast(t('Otomatik kayıt okunamadı: {file}', { file: r.file }), true); return; }
    const u8 = got.bytes instanceof Uint8Array ? got.bytes : new Uint8Array(got.bytes);
    const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    const name = recoveredName(got.name || r.name);
    if (!(await H.openVcad(name, buf, null))) return;
    const doc = H.modelDoc;
    if (doc && (!registry.fileTabs || H.app.fileName === name)) { // boş modelde de pafta / pano olabilir
      doc.dirty = true; // kaydedilmemiş sayılır: kapatırken sorulur, yeni .sv$ oturumu başlar
      try { H.app.savePath = null; } catch { /* yok */ }
      toast(t('Kurtarıldı: {name} ({when}). Farklı kaydet ile saklayın{p}.', { name: r.name, when: r.when, p: r.path ? t(' — asıl dosya: {path}', { path: r.path }) : '' }));
    }
  } catch (err) { toast(t('Kurtarılamadı: {msg}', { msg: err?.message || err }), true); }
}

export const _test = { S, get cur() { return cur; }, tick, writeNow, flushAll, removeCurrent };
