// Salt okunur inceleme modu: katman görünürlüğü, ölçüm, pafta seçimi, 3B gezinme; çizim değiştirilemez.
// Ayrıntı: docs/features/review-mode.md. Saf mantık src/review/mode.js'te (tests/review-mode.test.js).
//
// Komut: INCELE / İNCELE / INCELEME / REVIEW (aç / kapat).
// Değişkenler: VCREVIEW (0/1, oturum: mod durumu; touchpalette bunu okur. Mod açıkken SETVAR yasaktır; değişken adı
//              yazılarak (VCREVIEW → 0) moddan çıkılabilir: sv_vcreview izin listesinde),
//              VCREVIEWAUTO (0 hiçbir zaman, 1 telefonda dosya açılınca (varsayılan), 2 her açılan dosyada; tercih).
//
// Güvence iki katmanlıdır: (1) komut süzgeci (editor.run sarılır; yasak ya da sınıflanmamış komut çalışmaz, ileti
// verilir); (2) belge koruması (CadDocument.prototype commit / undo / redo sarılır): mod açıkken yerel hiçbir
// değişiklik belgeye uygulanmaz, commit'ten önce uygulanmış yan değişiklik (hooks.undo) hemen geri alınır.
// commit'ten geçmeyen arayüz yolları ayrıca kapatılır: katman panelinde yalnız göz / geçerli katman / arama /
// Tümünü aç / İzole et çalışır; pafta penceresi diyaloğu (çift tık) açılmaz; kaydetme (Ctrl+S, Kaydet, DXF / VCAD
// kaydet menüsü, QSAVE) ve Ctrl+P kapalıdır; katman adı değişikliği kancaları çalışmaz.
// Katman görünürlüğü (off / frozen) inceleme sırasında serbesttir ve moddan çıkınca eski hâline döner.
// Ağa hiçbir şey gönderilmez.
import {
  registerCommand, registerAction, registerSysvar, getSysvar, setSysvar, registerInit, getHost, registry, onActiveDoc, registerDocState,
} from '../ext-api.js';
import { resolveCommand } from '../editor.js';
import { CadDocument } from '../document.js';
import { t, tc } from '../i18n.js';
import { isMod } from '../platform.js';
import {
  REVIEW_ALLOW, isAllowedInReview, resolveForReview, decideRun, installCommitGuard, snapshotLayers, restoreLayers,
  detectDevice, shouldAutoStart, createThrottle, layerPanelDecision, keepDocClean,
} from '../review/mode.js';
import { setPaletteReviewPolicy } from './touchpalette.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';

// locked: ücretsiz web görüntüleyici (Ü6.6, src/viewer/app.js) modu kalıcı açar; çıkış reddedilir.
// Kilitliyken belge "temiz" tutulur (keepDocClean): çizim, main.js otomatik kurtarma deposuna yazılmaz.
const state = { active: false, layerSnap: null, syncing: false, locked: false };
const throttle = createThrottle(1500);

/** Mod açık mı (diğer modüller için). */
export function isReviewActive() { return state.active; }

/** Kilitli moddaki (ücretsiz web görüntüleyici) ret iletisi: "moddan çıkın" demez. */
const lockedNotice = () => t('Bu ücretsiz görüntüleyicide düzenleme ve kaydetme yok. Düzenlemek için VoltCAD Pro kullanın.');

/** Mod kilitli mi (ücretsiz web görüntüleyici). */
export function isReviewLocked() { return state.locked; }

/**
 * Ü6.6 web görüntüleyici: inceleme modunu kalıcı açar. Kilitliyken moddan çıkış (Çık düğmesi, INCELE, VCREVIEW → 0)
 * reddedilir ve "Çık" düğmesi gizlenir. Kilit yalnız aynı sayfa ömrü içindir (kalıcı ayar değildir).
 * @param {boolean} [on]
 */
export function lockReview(on = true) {
  state.locked = !!on;
  if (state.locked) keepDocClean(modelDoc(), isReviewLocked);
  if (state.locked && !state.active) setActive(true, { source: 'load', quiet: true });
  else applyUi(); // araç çubuğu uygulama kurulduktan sonra oluşur: yeniden çağrı gizlemeyi tazeler
  if (HAS_DOM) document.body?.classList.toggle('review-locked', state.locked);
  return state.locked;
}

// ---- belge koruması: modül yüklenince bir kez (CadDocument bütün belgeler için ortak) ----
installCommitGuard(CadDocument.prototype, {
  isActive: () => state.active,
  onBlocked: ({ method }) => {
    if (method === 'commit') { try { getHost()?.renderer?.request?.(); } catch { /* yok say */ } } // geri alınan yan değişiklik çizilsin
    if (!throttle('blocked')) return;
    const H = getHost();
    const msg = state.locked ? lockedNotice() : method === 'commit'
      ? t('İnceleme modu: çizim salt okunur, değişiklik uygulanmadı (çıkmak için INCELE)')
      : t('İnceleme modu: geri al / yinele kullanılamaz');
    (H?.app?.message || H?.toast)?.call(H?.app || H, msg, true);
  },
});

// ---- palet: inceleme modunda paletin göstereceği komutlar ----
setPaletteReviewPolicy({ allow: REVIEW_ALLOW });

// ---- değişkenler ----
registerSysvar('VCREVIEW', {
  type: 'int', init: 0, values: [0, 1], scope: 'session',
  desc: t('İnceleme modu (salt okunur): 0 kapalı, 1 açık'),
  onChange: (v) => { if (!state.syncing) setActive(Number(v) === 1, { source: 'sysvar' }); },
});
registerSysvar('VCREVIEWAUTO', {
  type: 'int', init: 1, values: [0, 1, 2], scope: 'registry',
  desc: t('İnceleme modu kendiliğinden: 0 hiçbir zaman, 1 telefonda dosya açılınca, 2 her açılan dosyada'),
});

// ---- komut ----
registerCommand(['INCELE', 'İNCELE', 'INCELEME', 'İNCELEME', 'REVIEW', 'REVIEWMODE'], 'reviewmode');
registerAction('reviewmode', () => setActive(!state.active, { source: 'user' }));

// Ü5.9: katman görünürlüğünün anlık görüntüsü her sekmenindir; mod başka sekmede kapatıldıysa dönüşte geri yüklenir
registerDocState({
  key: 'review',
  save: () => ({ snap: state.layerSnap }),
  restore: (doc, st) => {
    if (state.active) { state.layerSnap = st?.snap || snapshotLayers(doc?.layers); if (HAS_DOM) setTimeout(refreshLayouts, 0); return; }
    if (st?.snap) restoreLayers(doc?.layers, st.snap);
    state.layerSnap = null;
  },
});

function modelDoc() { const H = getHost(); return H?.modelDoc || H?.doc || null; }

function syncSysvar(on) {
  state.syncing = true;
  try { if (Number(getSysvar('VCREVIEW', 0)) !== (on ? 1 : 0)) setSysvar('VCREVIEW', on ? 1 : 0); } catch { /* yok say */ } finally { state.syncing = false; }
}

/**
 * Modu açar / kapatır.
 * @param {boolean} on
 * @param {{source?: 'user'|'auto'|'sysvar'|'load', quiet?: boolean}} [o]
 */
export function setActive(on, { source = 'user', quiet = false } = {}) {
  on = !!on;
  if (!on && state.locked) {
    // ücretsiz web görüntüleyici: düzenleme yok, moddan çıkılamaz
    syncSysvar(true);
    if (!quiet) readOnlyNotice(lockedNotice());
    return false;
  }
  if (on === state.active) { syncSysvar(on); return false; }
  const H = getHost();
  const doc = modelDoc();
  if (on) {
    try { H?.editor?.cancel?.(true); } catch { /* yok say */ }
    state.layerSnap = snapshotLayers(doc?.layers);
    state.active = true;
  } else {
    state.active = false;
    const n = state.layerSnap ? restoreLayers(doc?.layers, state.layerSnap) : 0;
    state.layerSnap = null;
    if (n) { try { H?.renderLayers?.(); } catch { /* yok say */ } }
  }
  syncSysvar(on);
  applyUi();
  try { H?.renderer?.request?.(); } catch { /* yok say */ }
  if (!quiet) {
    const msg = on
      ? (source === 'auto' ? t('İnceleme modu kendiliğinden açıldı (salt okunur). Düzenlemek için: Çık') : t('İnceleme modu açık: çizim salt okunur'))
      : t('İnceleme modu kapandı: düzenleme açık');
    (H?.app?.message || H?.toast)?.call(H?.app || H, msg);
  }
  return true;
}

/** Salt okunur iletisi (seyreltilmiş). */
function readOnlyNotice(msg = t('İnceleme modu: çizim salt okunur, değişiklik uygulanmadı (çıkmak için INCELE)')) {
  if (!throttle('ro:' + msg)) return;
  const H = getHost();
  (H?.app?.message || H?.toast)?.call(H?.app || H, msg, true);
}

/**
 * app[key] işlevini inceleme modunda engeller. İşlev henüz tanımlı değilse (main.js setHost'u diyalog işlevlerinden
 * önce çağırır) erişimci kurulur: sonradan atanan işlev de sarılır.
 */
function guardAppFn(app, key, blockedResult, msg) {
  if (!app || typeof app !== 'object') return;
  const wrap = (fn) => {
    if (typeof fn !== 'function' || fn.__reviewGuard) return fn;
    const g = function reviewGuarded(...a) {
      if (state.active) { readOnlyNotice(msg?.()); return blockedResult; }
      return fn.apply(this, a);
    };
    g.__reviewGuard = true;
    return g;
  };
  const d = Object.getOwnPropertyDescriptor(app, key);
  if (d && !d.configurable) return;
  if (d && 'value' in d) { app[key] = wrap(d.value); return; }
  if (d && d.get?.__reviewAccessor) return;
  let cur = wrap(d?.get ? d.get.call(app) : undefined);
  const get = () => cur;
  get.__reviewAccessor = true;
  Object.defineProperty(app, key, { configurable: true, enumerable: true, get, set: (v) => { cur = wrap(v); } });
}

/** Katman adı değişikliği kancaları (katman durumu, malzeme kuralları) inceleme modunda çalışmaz. */
function guardLayerRenameHooks() {
  const list = registry.layerRename;
  if (!Array.isArray(list)) return;
  for (let i = 0; i < list.length; i++) {
    const fn = list[i];
    if (typeof fn !== 'function' || fn.__reviewGuard) continue;
    const g = function reviewLayerRename(...a) { if (state.active) return undefined; return fn.apply(this, a); };
    g.__reviewGuard = true;
    list[i] = g;
  }
}

/**
 * Katman paneli denetiminin rolü (layerPanelDecision için): palet her denetimi data-lprole ile işaretler
 * (src/ext/layerpalette.js). İşaretsiz etkileşimli öğe 'other' (yasak), etkileşimsiz alan 'none'.
 */
function layerPanelRole(target) {
  const el = target?.closest?.('[data-lprole], button, input, select, textarea, option, optgroup, label, [contenteditable]');
  if (!el) return 'none';
  return el.getAttribute('data-lprole') || el.closest('label[data-lprole], select[data-lprole]')?.getAttribute('data-lprole') || 'other';
}

const LAYER_EVENTS = ['click', 'dblclick', 'input', 'change', 'mousedown', 'pointerdown', 'keydown'];
function onLayerPanelEvent(e) {
  if (!state.active) return;
  const target = e.target;
  if (!target?.closest?.('#tab-layers')) return;
  if (e.type === 'keydown' && (e.key === 'Tab' || e.key === 'Escape')) return;
  if (layerPanelDecision({ role: layerPanelRole(target), type: e.type })) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.type === 'click' || e.type === 'dblclick' || e.type === 'change') readOnlyNotice(state.locked ? t('Görüntüleyicide katmanlar yalnız gösterilip gizlenir') : t('İnceleme modunda katmanlar yalnız gösterilip gizlenir; ayarlar için moddan çıkın (INCELE)'));
}

/**
 * Commit'ten geçmeden belgeye yazan diğer denetimler: durum çubuğundaki ek açıklama ölçeği (#stAnno: ölçek, GÖR, OTO —
 * karşılık gelen CANNOSCALE / ANNOALLVISIBLE / ANNOAUTOSCALE komutları da yasaktır) ve kilitli görüntüleyicide
 * Özellikler sekmesinin alanları (klavyeyle de ulaşılabilir).
 */
const EDIT_CONTROL_EVENTS = ['click', 'dblclick', 'input', 'change', 'mousedown', 'pointerdown', 'keydown'];
function onEditControlEvent(e) {
  if (!state.active) return;
  const el = e.target?.closest?.('button, input, select, textarea, label, [contenteditable]');
  if (!el || !(el.closest('#stAnno') || (state.locked && el.closest('#tab-props')))) return;
  if (e.type === 'keydown' && (e.key === 'Tab' || e.key === 'Escape' || isMod(e))) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.type === 'click' || e.type === 'change') readOnlyNotice(state.locked ? lockedNotice() : undefined);
}

/** Kaydetme ve çıktı kısayolları / düğmeleri (main.js işlevleri dışa açık değil: olay yakalama aşamasında durdurulur). */
function isSaveShortcut(e) {
  const mod = isMod(e); // main.js kısayollarıyla aynı ölçüt (macOS: ⌘)
  const k = String(e.key || '').toLowerCase();
  return mod && !e.altKey && (k === 's' || k === 'p');
}
function saveControlLabels() {
  return new Set([
    t('Farklı kaydet (biçim seç)…'), t('DXF 2004 olarak kaydet…'), t('VoltCAD projesi (.vcad) — kayıpsız…'),
    t('DXF R12 (eski yazılımlar için)…'), t('Ölçekli PDF / yazdır…'), t('Tüm paftalar → çok sayfalı PDF'),
  ]);
}
const saveNotice = () => (state.locked ? lockedNotice() : t('İnceleme modunda kaydetme ve yazdırma kapalı: önce moddan çıkın (INCELE)'));
function onSaveKey(e) {
  if (!state.active || !isSaveShortcut(e)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (state.locked && e.key.toLowerCase() === 'p') return runCmd('reviewprint');
  readOnlyNotice(saveNotice());
}
function onSaveClick(e) {
  if (!state.active) return;
  const b = e.target?.closest?.('button');
  if (!b || !b.closest('#fileGroup')) return;
  const labels = saveControlLabels();
  const text = b.querySelector(':scope > span')?.textContent ?? '';
  if (b.dataset?.save !== '1' && !labels.has(b.title) && !labels.has(text)) return; // data-save: Kaydet düğmesi (ipucu hedefe göre değişir)
  e.preventDefault();
  e.stopImmediatePropagation();
  readOnlyNotice(saveNotice());
}

/** Çizimi dosyaya yazan her kayıt işlevi başta sorar (savedrawing.js, dwgout.js, dwginplace.js, cloud.js, pwafiles.js): menü adı değişse de geçici katman görünürlüğü dosyaya yazılmaz */
registry.reviewActive = isReviewActive; // src/sidestate.js: modda katman görünürlüğü çizim değişikliği değildir
registry.saveBlocked = () => { if (!state.active) return false; readOnlyNotice(saveNotice()); return true; };

let domGuards = false;
function installDomGuards() {
  if (!HAS_DOM || domGuards) return;
  domGuards = true;
  for (const ev of LAYER_EVENTS) document.addEventListener(ev, onLayerPanelEvent, true);
  for (const ev of EDIT_CONTROL_EVENTS) document.addEventListener(ev, onEditControlEvent, true);
  window.addEventListener('keydown', onSaveKey, true);
  document.addEventListener('click', onSaveClick, true);
}

// ---- arayüz ----
const CSS = `
.rv-bar { display: none; }
/* #canvasWrap içinde konumlanır: sağ paneli (katman sekmesi) örtmez; sığmayınca alt satıra inmez, yatay kayar.
   z-index: 3B görünümün (6) üstünde, telefonda açılan panelin (20) ve araç çubuğunun (15) altında. */
body.review-mode .rv-bar { display: flex; flex-wrap: nowrap; gap: 6px; align-items: center; position: absolute; z-index: 14;
  left: 50%; transform: translateX(-50%); top: 6px; width: max-content; box-sizing: border-box;
  max-width: calc(100% - 16px); overflow-x: auto; scrollbar-width: thin; touch-action: pan-x; padding: 4px 6px; border: 1px solid var(--accent); border-radius: 12px;
  background: var(--bg2); box-shadow: 0 2px 10px rgba(0,0,0,.25); }
.rv-bar .rv-badge { font-weight: 600; padding: 0 6px; white-space: nowrap; }
.rv-bar button, .rv-bar select { flex: 0 0 auto; min-width: 44px; min-height: 44px; padding: 0 10px; border-radius: 8px; font: inherit; }
.rv-bar select { width: auto; max-width: 160px; }
.rv-bar .rv-exit { border-color: var(--accent); }
.rv-bar button:focus-visible, .rv-bar select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
body.review-mode #toolbar .rv-hide { display: none !important; }
body.review-locked .rv-bar .rv-exit, body.review-locked .rv-bar .rv-badge { display: none; }
body.review-mode .layout-tabs > .ltab:last-child { display: none; }
body.review-mode #tab-layers [data-lprole="edit"], body.review-mode #tab-layers .lp-ext select {
  opacity: .35; pointer-events: none; }
`;

let bar = null;
let layoutSel = null;

function injectCss() {
  if (!HAS_DOM || document.getElementById('review-css')) return;
  const el = document.createElement('style');
  el.id = 'review-css';
  el.textContent = CSS;
  document.head.append(el);
}

function button(label, title, onclick, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn small ' + cls;
  b.textContent = label;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.addEventListener('click', onclick);
  return b;
}

function runCmd(name) { try { getHost()?.editor?.run(name); } catch (err) { getHost()?.toast?.(err.message, true); } }

function buildBar() {
  if (!HAS_DOM || bar) return;
  injectCss();
  bar = document.createElement('div');
  bar.className = 'rv-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', t('İnceleme modu araçları'));
  const badge = document.createElement('span');
  badge.className = 'rv-badge';
  badge.textContent = t('İnceleme (salt okunur)');
  layoutSel = document.createElement('select');
  layoutSel.title = t('Pafta');
  layoutSel.setAttribute('aria-label', t('Pafta'));
  layoutSel.addEventListener('change', () => { const i = Number(layoutSel.value); try { getHost()?.app?.setLayout?.(i); } catch { /* yok say */ } });
  bar.append(
    badge,
    button(t('Katman'), t('Katman görünürlüğü (moddan çıkınca eski hâline döner)'), () => document.querySelector('.tab[data-tab="layers"]')?.click()),
    button(t('Ölç'), t('Mesafe ölç (DI)'), () => runCmd('dist')),
    button(t('Alan'), t('Alan / çevre (AA)'), () => runCmd('area')),
    button(t('Sığdır'), t('Tümünü göster'), () => runCmd('zoomext')),
    layoutSel,
    button(t('3B'), t('3B görünüm: döndür, hazır görünümler'), () => { try { getHost()?.app?.toggle3D?.(); } catch { /* yok say */ } }),
    // Ü6.6: görünümü PDF'e / yazıcıya (src/ext/reviewprint.js; belgeyi değiştirmez)
    ...(registry.actions.reviewpdf && !state.locked ? [button(t('PDF'), t('Görünümü PDF olarak indir (REVIEWPDF)'), () => runCmd('reviewpdf'))] : []),
    ...(registry.actions.reviewprint ? [button(tc('inceleme', 'Yazdır'), t('Görünümü yazdır (REVIEWPRINT)'), () => runCmd('reviewprint'))] : []),
    button(t('Çık'), t('İnceleme modundan çık (düzenlemeye geç)'), () => setActive(false), 'rv-exit'),
  );
  (document.getElementById('canvasWrap') || document.body).append(bar);
}

export function refreshLayouts() {
  if (!layoutSel) return;
  const H = getHost();
  const doc = modelDoc();
  const ls = Array.isArray(doc?.layouts) ? doc.layouts : [];
  const cur = H?.app?.inLayout ? Number(H.app.layoutIndex ?? -1) : -1;
  const opts = [{ v: -1, label: tc('sekme', 'Model') }, ...ls.map((L, i) => ({ v: i, label: String(L?.name ?? i + 1) }))];
  layoutSel.replaceChildren(...opts.map(({ v, label }) => { const o = document.createElement('option'); o.value = String(v); o.textContent = label; o.selected = v === cur; return o; }));
  layoutSel.hidden = !ls.length;
}

function markToolbar() {
  if (!HAS_DOM) return;
  for (const b of document.querySelectorAll('#toolbar .tool[data-cmd]')) {
    const c = b.dataset.cmd;
    const ok = c === 'select' || isAllowedInReview(c);
    b.classList.toggle('rv-hide', !ok);
  }
}

function applyUi() {
  if (!HAS_DOM) return;
  if (state.active) { buildBar(); markToolbar(); refreshLayouts(); }
  document.body.classList.toggle('review-mode', state.active);
}

/** Cihaz bilgisi çağrı anında okunur (pencere yoksa null). */
function deviceEnv() {
  const w = globalThis.window;
  if (!w || typeof w.innerWidth !== 'number') return null;
  let coarse = false;
  try { coarse = !!w.matchMedia?.('(pointer: coarse)')?.matches; } catch { coarse = false; }
  return { width: w.innerWidth, height: w.innerHeight, coarse };
}

// ---- komut süzgeci ve otomatik başlatma (uygulama hazır olunca) ----
registerInit((H) => {
  installDomGuards();
  guardLayerRenameHooks();
  // pafta penceresi diyaloğu (editor.onDblClick → app.viewportDialog): ölçek / merkez / sil commit'ten önce uygulanır
  guardAppFn(H?.app, 'viewportDialog', Promise.resolve(null));
  // pafta sekmesindeki "+" (app.layoutNew): doc.layouts'a commit'siz ekler → inceleme modunda kapalı (Ü6.6'da bulundu)
  guardAppFn(H?.app, 'layoutNew', Promise.resolve(null));
  // LISP / betik QSAVE (app.save): kaydetme kapalı
  guardAppFn(H?.app, 'save', Promise.resolve(false), saveNotice);
  guardAppFn(H?.app, 'saveAsScript', Promise.resolve(false), saveNotice); // Ü2.5: betikten SAVEAS
  const ed = H?.editor;
  if (ed && !ed.__reviewWrapped) {
    const prev = ed.run.bind(ed);
    ed.run = function reviewRun(cmdRaw) {
      if (state.active) {
        const name = resolveForReview(cmdRaw, { aliases: H.app?.aliases || {}, resolve: resolveCommand });
        const d = decideRun(name, true);
        if (!d.ok) {
          const shown = String(cmdRaw ?? '').trim().toUpperCase() || name;
          const msg = state.locked
            ? t('Ücretsiz görüntüleyicide bu komut yok: {cmd} (düzenleme için VoltCAD Pro)', { cmd: shown })
            : t('İnceleme modunda bu komut kullanılamaz: {cmd}', { cmd: shown });
          (H.app?.message || H.toast)?.call(H.app || H, msg, true);
          return undefined;
        }
      }
      return prev(cmdRaw);
    };
    ed.__reviewWrapped = true;
  }
  const doc = modelDoc();
  if (doc && typeof doc.on === 'function') {
    onActiveDoc((kind, info, doc) => {
      if (kind !== 'load' || info?.switch) return; // sekme değişimi: registerDocState
      if (state.active) {
        // inceleme sırasında başka dosya açıldı: anlık görüntü yeni çizimin katmanlarına geçer
        state.layerSnap = snapshotLayers(doc.layers);
        if (HAS_DOM) setTimeout(refreshLayouts, 0);
        return;
      }
      const env = deviceEnv();
      if (!env) return; // pencere yok (node, işçi): cihaz bilinmiyor
      const go = shouldAutoStart({ policy: getSysvar('VCREVIEWAUTO', 1), device: detectDevice(env), entityCount: doc.order?.length || 0, active: state.active });
      // openFile doc.load'dan sonra dosya adı vb. ayarlar: mod bir sonraki görevde açılır
      if (go) setTimeout(() => { if (!state.active) setActive(true, { source: 'auto' }); }, 0);
    }, H?.modelDoc ? H : { modelDoc: doc });
  }
});
