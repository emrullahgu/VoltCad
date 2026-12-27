// Platform dosya katmanı — arayüz (Dalga 4C pwa-dosya). Saf mantık: src/platform/files.js (tests/pwa-dosya.test.js).
// Belge: docs/features/pwa-dosya.md
//
// YALNIZ web sürümünde etkindir. Electron'da dosya platformu kurulmaz; src/main.js masaüstü yolu (desktop.openFile /
// desktop.saveFile, dosya ilişkilendirme ve 'renderer-ready' sinyali) olduğu gibi çalışır.
//
// - Aç: Chromium'da File System Access seçicisi; yoksa mevcut <input type=file>.
// - Kaydet: Chromium'da kaydetme seçicisi; "Kaydet" (DXF) aynı dosyaya diyalogsuz yazar, "Farklı kaydet" yeniden sorar.
//   iOS'ta Paylaş sayfası (Dosyalar'a kaydet, AirDrop…); diğerlerinde indirme.
// - Paylaşım hedefi: yüklü uygulamaya başka uygulamadan paylaşılan DWG/DXF/VCAD (service worker POST alıcısı) açılır.
// - Son dosyalar: yerel kopya YALNIZ açık rızayla (varsayılan kapalı; KVKK, plan §6 K-M8). Kopyalar bu cihazda (OPFS)
//   kalır; rıza kapatılınca hepsi silinir. Hiçbir veri ağa gönderilmez (çıkış kapısına kayıt gerekmez).
//
// Komutlar (adlar çevrilmez): DOSYAPLATFORM / FILEPLATFORM, SONDOSYALAR / RECENTFILES, PAYLAS / PAYLAŞ / SHAREFILE
import { registerCommand, registerAction, registerMenuItem, registerInit, getHost, setFilePlatform, onActiveDoc, registerDocState, registry } from '../ext-api.js';
import { t, numLocale } from '../i18n.js';
import { platform } from '../platform.js';
import { showRecentDesktop } from '../ui/recentdlg.js';
import {
  detectFileCaps, createFileService, createRecentStore, createFileIds, opfsBlobs, capabilityRows, shareTargetCount, stripShareParam,
  sharedFileName, sniffDrawingExt, extOfName, OPEN_EXTS, SHARE_CACHE, RECENT_MAX_FILE, fileStamp, diskState,
} from '../platform/files.js';

const HAS_DOM = typeof window !== 'undefined' && typeof document !== 'undefined' && typeof navigator !== 'undefined';
const DESKTOP = HAS_DOM && !!window.desktop;
const WEB = HAS_DOM && !DESKTOP;
const KEY_RECENT = 'voltcad.files.recent';
const H = () => getHost();
const toast = (m, err = false) => H()?.toast?.(m, err);

function standalone() {
  try { return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true; } catch { return false; }
}

let caps = null, svc = null, recent = null, attached = null;
// Ü5.7: etkin çizimin açıldığı dosya {name, handle, stamp} (Chromium). İlk Kaydet'te sorulur; "Üzerine kaydet" denirse sonraki
// kayıtlar aynı dosyaya gider. Her çizim sekmesinin kendi kaydı vardır (registerDocState aşağıda).
let origin = null, opening = null, stamp = null;
// Etkin çizimin dosya kimliği: aynı adlı iki dosyanın pano verisi ve yerel kopyası karışmasın (yalnız web; masaüstünde yol vardır)
let fileId = null, ids = null;
const IDS_KEY = 'file-ids';
const waiting = new WeakMap(); // dosya tamponu → {name, handle, stamp, id, others, ready}: üst üste gelen açılışlar karışmaz
/** Sırası gelince açılacak dosya; id verilirse (yerel kopya) o kimlik sürer */
function expectFile({ name, data, handle = null, file = null, id = null }) {
  const o = { name: String(name).normalize('NFC'), handle, stamp: fileStamp(file), id: null, others: [] };
  o.ready = id ? Promise.resolve({ id, others: [] }) : ids.open({ name: o.name, handle, data });
  o.ready = o.ready.then((r) => Object.assign(o, r), (err) => { console.warn('Dosya kimliği', err); return o; });
  waiting.set(data, o);
  return o;
}

/** İlk yerinde kayıt sorusu → 'over' | 'as' | null (vazgeç) */
function askOverwrite(name, changed) {
  const { h, openDlg } = H();
  return openDlg((f, resolve, close) => {
    const b = (k, label, cls = '') => h('button', { class: 'btn' + cls, type: 'button', autofocus: k === 'over' && !changed, onclick: () => { resolve(k); close(); } }, label);
    f.append(h('h2', {}, changed ? t('Dosya diskte değişmiş') : t('Açılan dosyanın üzerine kaydet')),
      h('p', {}, changed ? t('{name} siz açtıktan sonra başka bir program ya da kullanıcı tarafından değiştirilmiş. Üzerine kaydederseniz o değişiklikler kaybolur.', { name })
        : t('{name} dosyasının üzerine yazılsın mı? Bu çizim için bir kez sorulur; tarayıcı ayrıca yazma izni isteyebilir.', { name })),
      changed ? '' : h('p', { class: 'muted' }, t('Tarayıcıda yedek (.bak) tutulmaz. Özgün dosyayı korumak için "Farklı kaydet" seçin.')),
      h('div', { class: 'actions' }, b(null, t('Vazgeç')), b('as', t('Farklı kaydet…'), changed ? ' primary' : ''), b('over', t('Üzerine kaydet'), changed ? ' danger' : ' primary')));
  });
}

/** Ctrl+S: açılan dosyaya ya da son kaydedilen dosyaya yazmadan önceki sorular → save seçenekleri | null */
async function inPlace(o) {
  if (!o.key || !o.reuse || svc.saveBackend(o) !== 'fsa') return o;
  let handle = svc.handleFor(o.key), known = o.key === 'dxf' ? stamp : origin?.handle === handle ? origin?.stamp : null; // .vcad: son yazılan dosyanın damgası
  const first = o.key === 'dxf' && !handle && origin && extOfName(origin.name) === 'dxf';
  if (first) { handle = origin.handle; known = origin.stamp; }
  if (!handle) return o;
  const changed = await diskState(handle, known);
  if (first || changed === 'changed') {
    const k = await askOverwrite(handle.name || origin?.name || '', changed === 'changed');
    if (!k) return null;
    if (k === 'as') return { ...o, reuse: false };
    svc.setHandle(o.key, handle);
  }
  return o;
}

function jsonStore(key) {
  return {
    get() { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } },
    set(v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* depolama kapalı / dolu */ } },
  };
}
const fmtSize = (b) => (b >= 1048576 ? (b / 1048576).toLocaleString(numLocale(), { maximumFractionDigits: 1 }) + ' MB' : Math.max(1, Math.round(b / 1024)).toLocaleString(numLocale()) + ' kB');
let copyWarned = false;

/**
 * Rızalı son dosya kopyası. recent.remember baytları EŞZAMANLI kopyalar (snapshotBytes): çağıran tamponu hemen ardından
 * çözümleme işçisine aktarsa (openAny → postMessage transfer) bile kopya sağlam kalır. Beklenmesi gerekmez.
 */
async function rememberCopy(name, data, id = null) {
  if (registry.viewerOpen || !recent || recent.consent() !== true) return; // rıza yoksa hiçbir şey yazılmaz (kopya bile alınmaz)
  try { await recent.remember(name, data, id); } catch (err) {
    console.warn('Son dosya kopyası', err);
    if (!copyWarned) { copyWarned = true; toast(t('Son dosya kopyası tutulamadı: {msg}', { msg: err?.message || String(err) }), true); }
  }
}

/** Paylaşım hedefi önbelleğini (SW'nin koyduğu geçici dosyalar) tümüyle siler */
async function dropShareCache() {
  try { if (caps?.caches) await caches.delete(SHARE_CACHE); } catch { /* yok say */ }
}

/** Paylaşım hedefi dönüşü: SW'nin önbelleğe koyduğu dosyaları al, ilk çizimi aç, önbelleği boşalt */
async function consumeShareTarget() {
  const n = shareTargetCount(location.search);
  if (n < 0) { await dropShareCache(); return; } // yarım kalmış paylaşım (sayfa açılmadan kapandı): rızasız veri kalmasın
  try { history.replaceState(history.state, '', location.pathname + stripShareParam(location.search) + location.hash); } catch { /* yok say */ }
  const exts = registry.viewerOpen?.exts || OPEN_EXTS; // web görüntüleyici: DWG / DXF / PDF
  const files = [];
  try {
    const c = await caches.open(SHARE_CACHE);
    const keys = (await c.keys()).sort((a, b) => Number(a.url.split('/').pop()) - Number(b.url.split('/').pop()));
    for (const [i, k] of keys.entries()) {
      const r = await c.match(k);
      if (r) {
        const f = { name: sharedFileName(r.headers.get('x-voltcad-name'), i), data: await r.arrayBuffer() };
        const x = exts.includes(extOfName(f.name)) ? null : sniffDrawingExt(f.data);
        if (x) f.name += '.' + x;
        files.push(f);
      }
      await c.delete(k);
    }
  } catch (err) { console.warn('Paylaşılan dosyalar', err); }
  await dropShareCache();
  const open = files.filter((f) => exts.includes(extOfName(f.name)));
  if (!open.length) { toast(n ? (registry.viewerOpen ? t('Paylaşılan dosya açılamadı: DWG, DXF ya da PDF bekleniyordu') : t('Paylaşılan dosya açılamadı: DWG, DXF ya da VCAD bekleniyordu')) : t('Paylaşılan dosya alınamadı'), true); return; }
  const f = open[0];
  // Başka bir site de uygulamaya form POST'u gönderebilir: paylaşılan dosya kullanıcı onaylamadan açılmaz/kopyalanmaz
  const ok = H()?.confirm ? await H().confirm(t('Paylaşılan dosya'), t('Paylaşılan dosya açılsın mı: {name}', { name: f.name }), t('Aç')) : false;
  if (!ok) return;
  await rememberCopy(f.name, f.data, expectFile(f).ready.then((o) => o.id));
  await attached?.openAny?.(f.name, f.data);
  if (open.length > 1) toast(t('{n} dosya paylaşıldı; yalnız ilki açıldı: {name}', { n: open.length, name: f.name }));
}

if (WEB) {
  caps = detectFileCaps({ desktop: false, win: window, nav: navigator, ios: platform() === 'ios', standalone: standalone() });
  svc = createFileService({ caps, win: window, nav: navigator, download: (...a) => attached?.download?.(...a),
    taken: async (handle) => {
      if (H()?.modelDoc?._damaged && origin?.handle) {
        // Farklı kaydet penceresinde aynı dosya yeniden seçilebilir. Ad değil dosya kimliği karşılaştırılır.
        let same = true;
        try { same = await origin.handle.isSameEntry(handle); } catch { /* kimlik doğrulanamadı */ }
        if (same) {
          toast(t('{name} hasarlı okundu; elinizdeki tek kopya olabileceği için üzerine yazılmaz. Farklı bir ad seçin.', { name: origin.name }), true);
          return true;
        }
      }
      if (!(await registry.fileTabs?.handleElsewhere?.(handle))) return false;
      toast(t('{name} başka bir sekmede açık; farklı bir ad seçin.', { name: handle.name || '' }), true);
      return true;
    } });
  if (caps.opfs) recent = createRecentStore({ meta: jsonStore(KEY_RECENT), blobs: opfsBlobs(() => navigator.storage.getDirectory()) });
  const kv = () => H()?.tabCore?.idb?.();
  ids = createFileIds({ get: async () => kv()?.get(IDS_KEY), put: async (l) => kv()?.put(IDS_KEY, l) });
  setFilePlatform({
    caps,
    openBackend: () => svc.openBackend(),
    saveBackend: (o) => svc.saveBackend(o),
    pickOpen: (o) => svc.pickOpen(o),
    async save(o) {
      const opt = await inPlace(o);
      if (!opt) return null;
      const r = await svc.save(opt);
      if (r?.how === 'retype') return r; // henüz yazılmadı
      if (r?.how === 'fsa' && o.key) { // Çizim artık yazılan dosyadır (kopyada anahtar yoktur)
        const handle = svc.handleFor(o.key); let now = null;
        try { now = fileStamp(await handle?.getFile()); } catch { /* izin yok */ }
        if (o.key === 'dxf') stamp = now;
        if (handle) origin = { name: r.name || o.name, handle, stamp: now };
      }
      if (r && o.key) { try { fileId = await ids.saved({ id: fileId, name: String(r.name || o.name).normalize('NFC'), handle: r.how === 'fsa' ? svc.handleFor(o.key) : null, data: o.data }); } catch (err) { console.warn('Dosya kimliği', err); } }
      if (r) await rememberCopy(r.name || o.name, o.data, o.key ? fileId : null);
      return r;
    },
    /** Açma bitti ya da sürmedi: tutamak aynı adlı sonraki çizime bağlanmasın */
    notOpened() { opening = null; },
    /** Açma sırası bu dosyada. Seçiciden gelmeyen (uzak adres, kurtarma) DWG / DXF'in kimliği içerikten bulunur */
    identify(name, data) { if (!registry.viewerOpen) opening = waiting.get(data) || (/\.(dwg|dxf)$/i.test(name) ? expectFile({ name, data }) : null); },
    /** Yüklenmek üzere olan dosyanın kimliği → {id, others} | null */
    openingId: async () => (opening ? opening.ready : null),
    /** Çizimin dosya kimliği (st: arka plandaki sekmenin durumu) */
    fileId: (st) => (st === undefined ? fileId : st?.fileId) || null,
    /** Etkin çizimin dosya tutamağı (aynı dosya ikinci kez açılınca sekmesine geçmek için) */
    openHandle: (st) => (st === undefined ? origin?.handle || svc.handleFor('dxf') : st?.origin?.handle || st?.handles?.find(([k]) => k === 'dxf')?.[1]) || null,
    opened({ name, data, handle, file }) { const o = expectFile({ name, data, handle, file }); rememberCopy(name, data, o.ready.then((r) => r.id)); }, // kopya eşzamanlı alınır; ardından openAny tamponu işçiye aktarır
    attach(fns) {
      attached = fns || null;
      if (caps.caches) setTimeout(() => { consumeShareTarget(); }, 0);
    },
    forget: (k) => svc.forget(k),
  });
  // Yeni çizim / başka dosya açılınca "Kaydet" tutamağı unutulur (masaüstündeki app.savePath = null ile aynı)
  registerInit((host) => {
    if (host.modelDoc?.on) onActiveDoc((k, info, doc) => {
      if (k !== 'load' || info?.switch) return;
      svc.forget(); stamp = null;
      const o = opening && !registry.fileTabs?.active?.fresh && doc?.name === opening.name ? opening : null; if (o) opening = null; // başka bir yükleme (çizimsiz panolar için yeni çizim) bekleyeni düşürmez
      origin = o?.handle ? o : null; fileId = o?.id || null;
    }, host);
  });
  registerDocState({
    key: 'pwafiles',
    save: () => ({ handles: svc.handles(), origin, stamp, fileId }),
    restore: (doc, st) => { svc.setHandles(st?.handles); origin = st?.origin || null; stamp = st?.stamp || null; fileId = st?.fileId || null; },
  });
}

// ------------------------------------------------------------------ komutlar

function capLabel(key) {
  return ({
    fsaOpen: t('Dosya seçici ile açma (File System Access)'),
    fsaSave: t('Aynı dosyaya kaydetme (File System Access)'),
    canShareFiles: t('Dosya paylaşma (Web Share)'),
    launchQueue: t('İşletim sisteminden dosya ile açma'),
    opfs: t('Cihaza özel depolama (son dosyalar için)'),
    caches: t('Paylaşım hedefi alıcısı (service worker önbelleği)'),
  })[key] || key;
}
function backendLabel(b) {
  return ({
    electron: t('masaüstü pencereleri'), fsa: t('File System Access seçicisi'), input: t('tarayıcı dosya seçici'),
    share: t('Paylaş sayfası'), download: t('indirme'),
  })[b] || b;
}

async function showPlatform() {
  const host = H();
  if (!host) return;
  if (DESKTOP) { host.toast(t('Masaüstü sürümü işletim sisteminin aç/kaydet pencerelerini kullanır.')); return; }
  if (!caps) return;
  const h = host.h;
  await host.openDlg((f, resolve, close) => {
    f.append(
      h('h2', {}, t('Dosya platformu')),
      h('p', {}, t('Açma: {open}. Kaydetme: {save}.', { open: backendLabel(svc.openBackend()), save: backendLabel(svc.saveBackend()) })),
      h('ul', {}, ...capabilityRows(caps).map((r) => h('li', {}, (r.ok ? '✓ ' : '✗ ') + capLabel(r.key)))),
      ...(caps.ios ? [h('p', { class: 'muted' }, t('iPhone/iPad: dosyalar her zaman kopya olarak açılır; kaydetme Paylaş sayfasıyla yapılır ("Dosyalar\'a Kaydet").'))] : []),
      h('p', { class: 'muted' }, t('Dosyalarınız bu cihazda kalır; VoltCAD hiçbir dosyayı sunucuya göndermez.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}

async function showRecent() {
  const host = H();
  if (!host) return;
  if (DESKTOP) { await showRecentDesktop(host); return; } // Ü2.5: dosya yolu tutulur, kopya tutulmaz
  if (!recent) { host.toast(t('Bu tarayıcı cihaza özel depolama (OPFS) desteklemiyor; son dosyaların yerel kopyası tutulamaz.'), true); return; }
  const h = host.h;
  await host.openDlg((f, resolve, close) => {
    const box = h('div');
    const cb = h('input', { type: 'checkbox' });
    cb.checked = recent.consent() === true;
    const render = () => {
      const list = recent.list();
      box.replaceChildren(...(!cb.checked
        ? [h('p', { class: 'muted' }, t('Kapalı: hiçbir dosya kopyalanmıyor.'))]
        : !list.length ? [h('p', { class: 'muted' }, t('Henüz kopya yok. Açtığınız ve kaydettiğiniz DWG/DXF/VCAD dosyaları burada görünür.'))]
          : list.map((x) => h('div', { class: 'row', style: 'align-items:center;gap:8px;margin:3px 0' },
            h('button', { class: 'link', type: 'button', title: x.name, onclick: async () => {
              const r = await recent.load(x.key);
              if (!r) { host.toast(t('Kopya bulunamadı (tarayıcı depolamayı temizlemiş olabilir)'), true); await recent.remove(x.key); render(); return; }
              resolve(null); close();
              expectFile(r);
              await attached?.openAny?.(r.name, r.data);
            } }, x.name),
            h('small', { class: 'muted' }, `${fmtSize(x.size)} · ${new Date(x.time).toLocaleString(numLocale())}`),
            h('button', { class: 'btn small', type: 'button', title: t('Kopyayı sil'), onclick: async () => { await recent.remove(x.key); render(); } }, '✕')))));
    };
    // Tek diyalog öğesi (#dlg) olduğu için iç içe onay penceresi açılmaz: silme onayı satır içinde istenir
    const ask = h('div', { class: 'row', style: 'display:none;align-items:center;gap:8px' });
    const confirmInline = (onYes, onNo) => {
      ask.replaceChildren(h('span', {}, t('Bütün yerel kopyalar silinecek. Devam edilsin mi?')),
        h('button', { class: 'btn small', type: 'button', onclick: () => { ask.style.display = 'none'; onNo?.(); } }, t('Vazgeç')),
        h('button', { class: 'btn small primary', type: 'button', onclick: async () => { ask.style.display = 'none'; await onYes(); render(); } }, t('Sil')));
      ask.style.display = 'flex';
    };
    cb.addEventListener('change', async () => {
      if (!cb.checked && recent.list().length) { cb.checked = true; confirmInline(async () => { cb.checked = false; await recent.setConsent(false); await dropShareCache(); }); return; }
      await recent.setConsent(cb.checked);
      if (!cb.checked) await dropShareCache();
      render();
    });
    render();
    f.append(
      h('h2', {}, t('Son dosyalar (yerel kopya)')),
      h('p', { class: 'muted' }, t('Açıkken, açtığınız ve kaydettiğiniz DWG/DXF/VCAD dosyalarının bir kopyası yalnız bu tarayıcının cihaza özel depolamasında tutulur (en çok 8 dosya, dosya başına {max}). Kopyalar hiçbir yere gönderilmez. Kapatınca bütün kopyalar silinir.', { max: fmtSize(RECENT_MAX_FILE) })),
      h('label', { class: 'chk' }, cb, t('Son dosyaların yerel kopyasını tut')),
      box, ask,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { if (recent.list().length) confirmInline(async () => { await recent.clear(); await dropShareCache(); }); } }, t('Tümünü sil')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}

async function shareDrawing() {
  const host = H();
  if (!host) return;
  if (DESKTOP) { host.toast(t('Masaüstü sürümünde dosyayı kaydedip işletim sisteminden paylaşın.')); return; }
  if (!caps?.canShareFiles) { host.toast(t('Bu tarayıcı dosya paylaşmayı desteklemiyor; "Kaydet" ile indirebilirsiniz.'), true); return; }
  if (registry.saveBlocked?.()) return; // inceleme modu
  const doc = host.modelDoc;
  if (!doc?.items?.size) { host.toast(t('Paylaşılacak çizim yok'), true); return; }
  const { writeDxf2004 } = await import('../dxf2004.js');
  const base = String(host.app?.fileName || 'cizim').replace(/\.(dwg|dxf|vcad)$/i, '');
  try {
    const r = await svc.save({ name: base + '.dxf', data: writeDxf2004(doc), type: 'application/dxf', prefer: 'share' });
    if (r) host.toast(t('DXF paylaşıldı: {name}', { name: r.name }));
  } catch (err) { host.toast(t('Paylaşılamadı: {msg}', { msg: err.message }), true); }
}

registerCommand(['DOSYAPLATFORM', 'FILEPLATFORM'], 'fileplatform');
registerAction('fileplatform', () => { showPlatform(); });
registerCommand(['SONDOSYALAR', 'RECENTFILES'], 'recentfiles');
registerAction('recentfiles', () => { showRecent(); });
registerCommand(['PAYLAS', 'PAYLAŞ', 'SHAREFILE'], 'sharefile');
registerAction('sharefile', () => { shareDrawing(); });

if (WEB) {
  if (recent) registerMenuItem({ label: t('Son dosyalar (yerel kopya)…'), kbd: 'SONDOSYALAR', run: () => showRecent() });
  if (caps.canShareFiles) registerMenuItem({ label: t('Çizimi paylaş (DXF)…'), kbd: 'PAYLAS', run: () => shareDrawing() });
}
