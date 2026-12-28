// Ü5.4 — Menü çubuğu, şerit, bağlamsal şerit, zengin ipucu ve uygulama menüsü. Ayrıntı: docs/features/menuler.md
// Tanımlar src/ui/menu/spec.js, çözümleme src/ui/menu/model.js, DOM src/ui/menu/chrome.js | appmenu.js | tooltip.js.
//
// Komutlar (AutoCAD adı / Türkçe):
//   KEYTIPS (TUSIPUCLARI) · RIBBON (SERIT) · RIBBONCLOSE (SERITKAPAT) · RIBBONMINIMIZE (SERITKUCULT) · MENUCUBUGU (MENUBARTOGGLE) · TOOLBAR (ARACCUBUGU)
//   VCADOUT · VCADIN · COORDIN · PNGOUT · PNGVIEW · SVGOUT · DXFR12OUT · QPRINT · DWGINFO · AI_SELALL · GERILIMDUSUMU
//   PALET_<AD>: her palet için bir komut (ör. PALET_LOADFLOW)
// Değişkenler: MENUBAR, TOOLTIPS, TOOLTIPDELAY, RIBBONCONTEXTSELECT, RIBBONCONTEXTSELLIM; salt okunur RIBBONSTATE.
import { registerCommand, registerAction, registerSysvar, registerInit, getSysvar, setSysvar, registry, getHost, onActiveDoc } from '../ext-api.js';
import { runButton } from '../cmdundo.js';
import { shownCommand } from '../cmdnames.js';
import { t, tn } from '../i18n.js';
import { resolveCommand, isKnownCommand } from '../editor.js';
import { isTransparentName, runTransparent } from '../cmdline/transparent.js';
import { isAllowedInReview } from '../review/mode.js';
import { propsModel, applyField } from '../props/model.js';
import { editorCtx } from '../props/registry.js';
import { fieldControl } from '../props/ui.js';
import { isArrayInsert } from '../arrays.js';
import { isXrefBlock } from '../xref.js';
import { isTableInsert } from '../text/findreplace.js';
import { showMenu, closeMenus, menuOpen } from './ctxmenu.js';
import { gearMenu } from './workspace.js';
import { beditSession } from './blocks.js';
import { pickStyleOn } from './gripsqp.js';
import { currentEntries, runEntry, isReviewMode, openPalette } from './touchpalette.js';
import { searchEntries } from '../touch/palette.js';
import { showCalcKind } from '../ui/calc-panel.js';
import { createModel, contextFor, AUTO_ACTIVATE, paletteCommand, paletteMenu, PALETTE_IDS, normalizeState } from '../ui/menu/model.js';
import { createBar, createRibbon, el, refreshHeld } from '../ui/menu/chrome.js';
import { createAppMenu } from '../ui/menu/appmenu.js';
import { installTooltips } from '../ui/menu/tooltip.js';
import { installKeyTips } from '../ui/menu/keytips.js';
import { arrowGroup, installRegionKeys, installTopMenus, installTabs, installDialogKeys, installPressed, installPaletteEscape } from '../ui/focus.js';
import { setMainIcons, cmdIcon } from '../ui/menu/icons.js';
import { layerMenu } from '../ui/menu/layermenu.js';
import { hintFirst } from '../cmdline/wordhints.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';
export const MENUS_KEY = 'voltcad.menus';
const H = () => getHost();
const app = () => H()?.app;
const toast = (m, err) => H()?.toast?.(m, err);

let CSS = '';
try { CSS = Object.values(import.meta.glob('../ui/menu/menu.css', { query: '?inline', import: 'default', eager: true }))[0] || ''; } catch { CSS = ''; }

// ---------------------------------------------------------------- durum
let S = null, M = null, bar = null, rib = null, tips = null, appMenu = null, keyTips = null, timer = 0;
function state() {
  if (S) return S;
  let raw = null;
  try { raw = JSON.parse(globalThis.localStorage?.getItem(MENUS_KEY) || 'null'); } catch { /* bozuk kayıt: varsayılan */ }
  return (S = normalizeState(raw, { height: HAS_DOM ? window.innerHeight : 900 }));
}
const save = () => { try { globalThis.localStorage?.setItem(MENUS_KEY, JSON.stringify(state())); } catch { /* depolama kapalı */ } };
/** Menü modeli (kayıtlı komutlar değişebileceği için ilk kullanımda kurulur) */
export function menuModel() {
  return (M ||= createModel({ menu: registry.menu, exports: registry.exportItems, resolve: (c) => resolveCommand(c), known: isKnownCommand, web: HAS_DOM && !window.desktop }));
}

// ---------------------------------------------------------------- çalıştırma: her öğe komut motorundan geçer
const busy = (ed) => !!(ed?.tool || ed?.pendingCommand || ed?.lispSelect);
export function runCommand(cmd) {
  const ed = H()?.editor;
  if (!ed) return;
  const name = resolveCommand(cmd);
  // kullanıcının kısaltması (acad.pgp: ör. "ZE" → LINE) menüdeki komut adını örterse menü yine etiketindeki işi yapar
  const alias = ed.app?.aliases?.[String(cmd).toUpperCase()];
  if (alias && resolveCommand(alias) !== name) cmd = '.' + cmd;
  tips?.hide();
  toCanvas(false); // komuttan önce: açılan pencere kapanınca odak şerit düğmesine değil çizime döner
  if (busy(ed) && name === 'selall') ed.selectAll(); // "Nesneleri seçin" isteminde Ctrl+A gibi
  else if (busy(ed) && isTransparentName(name)) { runTransparent(ed, "'" + cmd, (w) => ed.resolveTyped(w)); ed.r?.request?.(); } // süren komutu kesmez; ed.input değil: LISP metin istemine yanıt sayılırdı
  else runButton(ed, cmd);
  toCanvas(false);
}
/** Odağı çizime verir; komutun açtığı pencere ya da palet odağı aldıysa dokunmaz (force: her durumda) */
function toCanvas(force = true) {
  if (!HAS_DOM) return;
  const a = document.activeElement;
  if (force || !a || a === document.body || a.closest?.('.vc-chrome, .vc-cm, .toolbar')) H()?.editor?.canvas?.focus?.();
}

// ---------------------------------------------------------------- komutlar
const def = (names, id, fn) => { registerCommand(names, id); registerAction(id, fn); };
const file = (k, ...a) => () => { const f = app()?.fileOps?.[k]; if (f) f(...a); else toast(t('Bu ortamda dosya işlemi yok.'), true); };
def(['VCADOUT', 'VCADKAYDET'], 'vcadout', file('saveVcad'));
def(['VCADIN', 'VCADAC', 'VCADAÇ'], 'vcadin', () => file('importDialog', '.vcad', [{ name: t('VoltCAD projesi'), extensions: ['vcad'] }])());
def(['COORDIN', 'KOORDINATAL', 'KOORDİNATAL'], 'coordin', () => file('importDialog', '.csv,.txt', [{ name: t('Koordinat'), extensions: ['csv', 'txt'] }])());
def(['PNGOUT', 'PNGVER'], 'pngout', file('png', false));
def(['PNGVIEW', 'PNGGORUNUM', 'PNGGÖRÜNÜM'], 'pngview', file('png', true));
def(['SVGOUT', 'SVGVER'], 'svgout', file('svg'));
def(['DXFR12OUT', 'DXFR12'], 'dxfr12out', file('saveR12'));
def(['QPRINT', 'HIZLIYAZDIR'], 'qprint', file('print'));
def(['DWGINFO', 'CIZIMBILGISI', 'ÇİZİMBİLGİSİ'], 'dwginfo', file('info'));
def(['AI_SELALL', 'TUMUNUSEC', 'TÜMÜNÜSEÇ'], 'selall', (ed) => (ed || H()?.editor)?.selectAll());
def(['GERILIMDUSUMU', 'GERİLİMDÜŞÜMÜ', 'VOLTAGEDROP'], 'voltagedrop', () => { app()?.showTab?.('calc'); showCalcKind('vd'); });

const narrow = () => HAS_DOM && !!window.matchMedia?.('(max-width: 900px)').matches; // menu.css ile aynı sınır
/** Dokunmatik kabuk: dar düzende menü çubuğu ve şerit gösterilmez. Fareli dar pencerede (yüksek ölçekleme, yarım ekran) gösterilir */
const touchNarrow = () => narrow() && document.body.classList.contains('touch-ui');
const COMPACT_HEIGHT = 500; // %200 ölçekte 1080 satırlık ekran: tam şerit çizimin üçte birini kaplardı
const wide = (fn) => () => { if (rib && !touchNarrow()) fn(rib); else toast(t('Şerit dar ekranda gösterilmez; komut aramayı (KOMUTARA) kullanın.')); };
def(['RIBBON', 'SERIT', 'ŞERİT'], 'ribbon', wide((r) => r.setState(state().last === 'closed' ? 'full' : r.state === 'closed' ? state().last : 'full')));
def(['RIBBONCLOSE', 'SERITKAPAT', 'ŞERİTKAPAT'], 'ribbonclose', wide((r) => { r.setState('closed'); toast(t('Şerit kapatıldı. Açmak için RIBBON yazın ya da Görünüm menüsünü kullanın.')); }));
def(['RIBBONMINIMIZE', 'SERITKUCULT', 'ŞERİTKÜÇÜLT'], 'ribbonminimize', wide((r) => (r.compact ? toast(t('Bu pencere boyutunda şerit yalnız sekmelerle gösterilir; pencere büyüyünce önceki durumuna döner.')) : r.setState({ full: 'panels', panels: 'tabs' }[r.state] || 'full'))));
def(['KEYTIPS', 'TUSIPUCLARI', 'TUŞİPUÇLARI'], 'keytips', () => { setTimeout(() => keyTips?.start(), 0); }); // komut satırı odağı geri aldıktan sonra
def(['MENUCUBUGU', 'MENÜÇUBUĞU', 'MENUBARTOGGLE'], 'menubartoggle', () => setSysvar('MENUBAR', getSysvar('MENUBAR', 1) ? 0 : 1));
def(['TOOLBAR', 'ARACCUBUGU', 'ARAÇÇUBUĞU'], 'toolbar', () => { state().toolbar = !state().toolbar; save(); applyChrome(); });

/** Her palet bir komuttur: menü, geçmiş, tekrar ve makro aynı yoldan çalışır */
function definePalette(id) {
  const name = 'palet:' + id;
  if (id === 'symbols') registerCommand(['SEMBOLLER', 'SYMBOLS'], name);
  if (registry.actions[name]) return;
  registerCommand(paletteCommand(id), name);
  registerAction(name, () => {
    if (id === 'x-modules') { app()?.showTab?.(id); return; }
    const d = app()?.dock;
    if (d?.on && d.manager?.isOpen(id) && fromMenu) { d.manager.close(id); return; } // menüde işaretli palet kapanır
    app()?.showTab?.(id);
  });
}
let fromMenu = false;
const togglePalette = (cmd) => { fromMenu = true; try { runCommand(cmd); } finally { fromMenu = false; } };
for (const id of PALETTE_IDS) definePalette(id);

// ---------------------------------------------------------------- sistem değişkenleri
registerSysvar('MENUBAR', { type: 'int', init: 1, values: [0, 1], scope: 'registry', desc: t('Menü çubuğu (0 gizli, 1 görünür)'), onChange: () => applyChrome() });
registerSysvar('TOOLTIPS', { type: 'int', init: 1, values: [0, 1], scope: 'registry', desc: t('Araç ipuçları (0 kapalı, 1 açık)'), onChange: () => tips?.hide() });
registerSysvar('TOOLTIPDELAY', { type: 'real', init: 0.6, min: 0, max: 10, scope: 'registry', desc: t('Araç ipucunun görünme gecikmesi (saniye, 0–10)') });
registerSysvar('RIBBONCONTEXTSELECT', { type: 'int', init: 1, values: [0, 1], scope: 'registry', desc: t('Seçime göre bağlamsal şerit sekmesi (0 gösterme, 1 göster)'), onChange: () => schedule() });
registerSysvar('RIBBONCONTEXTSELLIM', { type: 'int', init: 2500, min: 0, max: 32767, scope: 'registry', desc: t('Bağlamsal sekme gösterilecek en çok seçili nesne sayısı'), onChange: () => schedule() });
registerSysvar('RIBBONSTATE', { type: 'int', readOnly: true, desc: t('Şerit açık mı (0 kapalı, 1 açık)'), get: () => (rib && rib.state !== 'closed' ? 1 : 0) });

// ---------------------------------------------------------------- bağlamsal şerit
const CTX_TESTS = {
  array: (e) => isArrayInsert(e),
  xref: (e) => isXrefBlock(H().editor.doc.blocks.get(e.name)),
  table: (e) => e.type === 'ACAD_TABLE' || isTableInsert(H().editor.doc, e),
};
/** Seçimdeki nesneler (sınır aşılırsa boş) */
function selected() {
  const ed = H()?.editor;
  if (!ed?.sel?.size || ed.sel.size > getSysvar('RIBBONCONTEXTSELLIM', 2500)) return { ids: [], ents: [] };
  const ids = [...ed.sel], ents = ids.map((id) => ed.doc.items.get(id)?.e).filter(Boolean);
  return { ids, ents };
}
/** Görünmesi gereken bağlamsal sekmeler */
export function currentContext() {
  if (isReviewMode()) return [];
  return contextFor({ ents: getSysvar('RIBBONCONTEXTSELECT', 1) ? selected().ents : [], tests: CTX_TESTS, states: { bedit: !!beditSession(), layout: !!app()?.inLayout } });
}
let shownFor = '', applied = null, pressed = false; // alanların ait olduğu seçim, son yazılan alan, şeritte basılı fare
const selKey = (ids) => (ids.length ? `${docKey(H().editor.doc)}:${ids.join()}` : ''); // nesne numaraları çizimler arasında çakışabilir
const docKeys = new WeakMap();
let docSeq = 0;
const docKey = (doc) => docKeys.get(doc) ?? (docKeys.set(doc, ++docSeq), docSeq);
function schedule() {
  if (!HAS_DOM || timer) return;
  timer = setTimeout(() => {
    timer = 0;
    if (!rib) return;
    // süren alan girişi ve basılı düğme bölünmesin; seçim değiştiyse alanlar her durumda yenilenir (eski nesneye yazılmasın)
    const held = refreshHeld({ active: document.activeElement, applied, pressed, sameSel: selKey(selected().ids) === shownFor });
    if (!held) applied = null;
    rib.setContext(currentContext(), { auto: AUTO_ACTIVATE, refresh: !held });
  }, 30);
}
/** Bağlamsal sekmenin alanları: Özellikler paletiyle aynı tanım ve aynı yazma yolu (tek geri alma adımı, kilitli katman atlanır) */
export function contextFields(tab) {
  const host = H(), ed = host.editor, doc = ed.doc, { ids, ents } = selected();
  shownFor = selKey(ids);
  if (!ents.length) return [];
  const ctx = editorCtx(ed), m = propsModel(ents, ctx), all = new Map(m.cats.flatMap((c) => c.fields).map((f) => [f.def.key, f]));
  const redraw = () => schedule();
  const apply = (d, v) => {
    if (H().editor.doc !== doc) return; // alan başka sekmenin çiziminde kaldı
    applied = d.key;
    const r = applyField(doc, ids, d, v, ctx, m.type);
    if (r.error) toast(r.error, true);
    else if (r.locked) toast(tn('{n} nesne kilitli katmanda: değiştirilmedi', r.locked), true);
    redraw();
  };
  return tab.fields.map((g) => ({
    id: g.id, label: g.label,
    rows: g.keys.map((k) => all.get(k)).filter((f) => f && !f.none).map((f) => {
      const d = f.def;
      const node = fieldControl(host, d, f, { doc: ed.doc, sample: ents[0], ctx, onChange: (v) => { if (!f.ro) apply(d, v); }, onBad: (quiet) => { if (quiet !== true) toast(t('Geçersiz değer: {label}', { label: d.label }), true); redraw(); } });
      if (f.ro) node.setAttribute('disabled', '');
      return { label: d.label, node };
    }),
  })).filter((g) => g.rows.length);
}

// ---------------------------------------------------------------- menü içerikleri
const tabList = () => (!HAS_DOM ? [] : [...document.querySelectorAll('#panel .tab[data-tab]')].map((b) => ({ id: b.dataset.tab, label: b.textContent.trim() })).concat({ id: 'cmd', label: t('Komut') }));
const dynamic = {
  recent: () => (app()?.fileOps?.recent?.() || []).slice(0, 12).map((p) => ({ label: p.split(/[\\/]/).pop(), kbd: '', run: () => app().fileOps.openRecent(p) })),
  palettes: () => paletteMenu(tabList(), { run: togglePalette, isOpen: app()?.dock?.on ? (id) => app().dock.manager.isOpen(id) : null }),
  workspaces: () => gearMenu().filter((x) => x !== '-' && String(x.id).startsWith('ws:')).map((x) => ({ ...x, id: undefined })),
  exports: () => menuModel().rest(registry.exportItems).map(extra),
  rest: () => menuModel().rest().map(extra),
};
const extra = (it) => ({ label: it.label, kbd: it.kbd || '', run: () => { it.run(); toCanvas(false); } });
const CHECKS = {
  MENUCUBUGU: () => !!getSysvar('MENUBAR', 1), RIBBON: () => !!rib && rib.state !== 'closed', TOOLBAR: () => state().toolbar,
  CLEANSCREENON: () => HAS_DOM && document.body.classList.contains('clean-screen'), PICKSTYLE: () => pickStyleOn(),
  COMMANDLINE: () => !!app()?.dock?.on && app().dock.manager.isOpen('cmd'),
};
export function menuItemsOf(items) {
  const review = isReviewMode();
  return menuModel().menuItems(items, {
    run: runCommand, dynamic, checked: (c) => (CHECKS[c] ? !!CHECKS[c]() : undefined),
    disabled: (c) => review && !isAllowedInReview(resolveCommand(c)),
  });
}
/** Uygulama menüsünün araması: bütün komutlar, menüdeki yeriyle */
export function searchMenu(q) {
  const m = menuModel(), all = currentEntries();
  return hintFirst(all, searchEntries(all, q, { limit: 30 }), q, resolveCommand).map(({ entry }) => {
    const pub = m.publicName(resolveCommand(entry.primary)); // menüdeki kısa etiket ve AutoCAD adı; menüde olmayan komut kendi adıyla
    return { label: pub ? m.label(pub) : entry.label || entry.primary, cmd: shownCommand(pub || entry.primary), path: m.pathOf(entry.primary), run: () => { runEntry(entry); toCanvas(false); } };
  });
}

// ---------------------------------------------------------------- görünüm
function applyChrome() {
  if (!HAS_DOM || !bar) return;
  const on = !!getSysvar('MENUBAR', 1);
  bar.root.hidden = !on;
  document.body.classList.toggle('vc-menubar', on);
  document.body.classList.toggle('no-toolbar', !state().toolbar);
  fitChrome();
}
/** Dar ya da basık pencere: menü çubuğu durur, şerit yalnız sekmelere iner; kayıtlı tercih değişmez */
function fitChrome() {
  const small = narrow() && !touchNarrow();
  document.body.classList.toggle('vc-compact', small);
  rib.setCompact(small || (!narrow() && window.innerHeight < COMPACT_HEIGHT));
  rib.fit();
}
/** İpucu içeriği: şerit düğmesi (data-tip-cmd) ya da sol araç çubuğu düğmesi (data-cmd: iç ad) */
function tipFor(a) {
  const m = menuModel(), c = a.getAttribute('data-tip-cmd');
  if (c) return m.tip(c);
  const pub = m.publicName(a.getAttribute('data-cmd'));
  if (pub) return m.tip(pub);
  const name = a.getAttribute('data-title') || a.getAttribute('aria-label');
  return name ? { name, cmd: '', help: '', key: '' } : null;
}
/** Menü ve şerit dışındaki klavye erişimi: sol araç çubuğu, üst çubuk menüleri, F6 bölgeleri, pencereler */
function installAccess(ed) {
  const tools = document.getElementById('toolbar'), dlg = document.getElementById('dlg'), canvas = ed.canvas;
  if (tools) {
    tools.setAttribute('role', 'toolbar'); tools.setAttribute('aria-orientation', 'vertical');
    const g = arrowGroup({ root: tools, items: () => [...tools.querySelectorAll('button')] });
    tools.addEventListener('keydown', (e) => g.key(e));
    installPressed(tools, '.tool', 'active');
  }
  const status = document.querySelector('.bottom .status');
  if (status) { // düğmeler sonradan gelir (statusbar.js): grup her Tab'da yenilenir
    const g = arrowGroup({ root: status, items: () => [...status.querySelectorAll('button')] });
    status.addEventListener('keydown', (e) => g.key(e));
    installPressed(status, '.toggle', 'on');
  }
  for (const id of ['toast', 'cmdPrompt']) document.getElementById(id)?.setAttribute('aria-live', 'polite'); // iletiler ve komut istemi okunur
  installPaletteEscape({ busy: () => busy(ed) || menuOpen(), leave: () => { app()?.dock?.manager?.dismiss?.(); canvas?.focus?.(); } });
  installTopMenus(document.querySelector('.topbar'));
  installTabs(document.querySelector('#panel .tabs'), '.tab');
  if (dlg) installDialogKeys(dlg);
  if (canvas?.setAttribute && !canvas.getAttribute('aria-label')) { canvas.setAttribute('role', 'application'); canvas.setAttribute('aria-label', t('Çizim alanı')); }
  if (window.desktop) installRegionKeys({ canvas, blocked: () => !!document.querySelector('dialog[open], .vc-am') || menuOpen() || document.body.classList.contains('clean-screen') });
}
function mount() {
  const top = HAS_DOM && document.querySelector('.topbar');
  if (!top || bar) return;
  if (CSS && !document.getElementById('menu-css')) document.head.append(Object.assign(document.createElement('style'), { id: 'menu-css', textContent: CSS }));
  const m = menuModel(), A = app(), ed = H().editor;
  setMainIcons(A.icons);
  const winAlt = !!window.desktop && !/mac/i.test(globalThis.navigator?.platform || ''); // tek başına Alt yalnız Windows / Linux masaüstünde bizimdir
  const launcher = el('button', { type: 'button', class: 'vc-mb-tips', 'aria-pressed': 'false', 'data-tip-cmd': 'KEYTIPS', 'aria-label': t('Tuş ipuçlarını göster'), 'aria-keyshortcuts': winAlt ? 'Alt' : 'Alt+M' }, '⌨');
  bar = createBar({ launcher, menus: m.menus(), items: menuItemsOf, showMenu, closeMenus, menuOpen, search: () => openPalette(), toCanvas });
  rib = createRibbon({
    model: m, state: state(), save, run: runCommand, showMenu, fields: contextFields, toCanvas,
    extraMenu: () => [{ label: t('Menü çubuğu'), kbd: 'MENUBAR', checked: !!getSysvar('MENUBAR', 1), run: () => runCommand('MENUCUBUGU') }, { label: t('Sol araç çubuğu'), kbd: 'TOOLBAR', checked: state().toolbar, run: () => runCommand('TOOLBAR') }],
  });
  top.after(el('div', { class: 'vc-chrome' }, bar.root, rib.root));
  document.body.classList.add('vc-menus');
  applyChrome();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { // dar düzende yan çekmece menünün altından başlar
    const r = bar.root.parentNode.getBoundingClientRect();
    if (r.height) document.documentElement.style.setProperty('--vc-panel-top', Math.round(r.bottom) + 'px');
  }).observe(bar.root.parentNode);
  const brand = document.querySelector('.brand');
  if (brand) appMenu = createAppMenu({ anchor: brand, model: m, run: runCommand, search: searchMenu, recent: () => A.fileOps?.recent?.() || [], openRecent: (p) => A.fileOps.openRecent(p), toCanvas });
  tips = installTooltips({ tip: tipFor, enabled: () => !!getSysvar('TOOLTIPS', 1), delay: () => getSysvar('TOOLTIPDELAY', 0.6) });
  keyTips = installKeyTips({ chrome: bar.root.parentNode, bar, ribbon: rib, launcher, alt: winAlt, menuOpen, closeMenus, toCanvas, search: () => openPalette() });
  installAccess(ed);
  window.addEventListener('resize', fitChrome);
  // seçim, komut bitişi, pafta değişimi ve belge değişikliği (geri al dâhil) bağlamsal sekmeyi günceller
  for (const k of ['onSelection', 'onTool', 'prompt']) { const prev = A[k]; A[k] = function (...a) { const r = prev?.apply(this, a); schedule(); return r; }; }
  onActiveDoc((_k, info) => { if (info?.switch) { shownFor = ''; applied = null; pressed = false; } schedule(); }, H()); // sekme değişince alanlar her durumda yeni çizimden kurulur
  if (typeof MutationObserver !== 'undefined') new MutationObserver(() => { schedule(); if (narrow() && document.body.classList.contains('vc-compact') === touchNarrow()) fitChrome(); }).observe(document.body, { attributes: true, attributeFilter: ['class'] }); // inceleme modu açılıp kapanınca
  document.addEventListener('pointerdown', (e) => { pressed = !!e.target?.closest?.('.vc-rbody'); }, true);
  for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, () => { if (pressed) { pressed = false; schedule(); } }, true);
  rib.root.addEventListener('focusout', (e) => { if (e.target?.closest?.('.vc-rf')) schedule(); });
  // Katmanlar paletinde sağ tık
  document.addEventListener('contextmenu', (e) => {
    const row = !e.defaultPrevented && e.target?.closest?.('#tab-layers .layer[data-name]');
    if (!row || e.target.closest('input')) return;
    e.preventDefault();
    showMenu(e.clientX, e.clientY, layerMenu(ed, row.dataset.name, { review: isReviewMode() }), { title: row.dataset.name });
  });
  schedule();
}
registerInit((host) => {
  if (!host?.app) return;
  for (const x of registry.tabs) definePalette('x-' + x.key); // sonradan eklenen eklentilerin paletleri
  host.app.menus = {
    mount, get bar() { return bar; }, get ribbon() { return rib; }, get appMenu() { return appMenu; }, get keyTips() { return keyTips; },
    /** Çalışma alanına giren görünürlükler (src/ext/workspace.js) */
    bars: () => ({ menubar: !!getSysvar('MENUBAR', 1), toolbar: state().toolbar }),
    setBars(b) {
      if (!!getSysvar('MENUBAR', 1) !== b.menubar) setSysvar('MENUBAR', b.menubar ? 1 : 0);
      if (state().toolbar !== b.toolbar) { state().toolbar = b.toolbar; save(); applyChrome(); }
    },
    /** Modüller penceresinin komut modülleri (src/ext/dock.js) */
    modules: () => ({ ...menuModel().modules(), icon: cmdIcon, run: runCommand }),
  };
});
