// Ü1.9 — Durum çubuğu AutoCAD düzeninde: çizim yardımcısı düğmeleri üst çubuktan alttaki durum çubuğuna (komut
// satırının altına) taşınır, AutoCAD sırasıyla dizilir; sağ tıkta ayarları (OSNAP türleri, DYN), en sağdaki ☰
// özelleştirme menüsüyle hangi düğmelerin görüneceği seçilir (kalıcı: localStorage 'voltcad.statusbar').
// Saf mantık: src/cmdline/statusbar.js. Menü: src/ext/ctxmenu.js showMenu. Ayrıntı: docs/features/context-menus.md.
// POLAR / SNAP / GRID / OTRACK sağ tık menüleri main.js'tedir (Ü1.8); düğmeler taşınınca da çalışır.
import { getHost } from '../ext-api.js';
import { t } from '../i18n.js';
import { showMenu } from './ctxmenu.js';
import { STATUS_ITEMS, orderStatus, loadStatusPrefs, saveStatusPrefs, isVisible, setVisible, osnapMenuModel, toggleOsnapBit } from '../cmdline/statusbar.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';
let prefs = { hidden: [] };
let bar = null;

function injectStyle() {
  if (document.getElementById('vc-sb-css')) return;
  const css = `
/* dar/dokunmatik ekranda çubuk küçülür ve yatay kayar; ☰ hep görünür (yapışkan, sağda) */
.bottom.vc-sb-on { grid-template-columns: minmax(0, 1fr); gap: 3px; }
.bottom.vc-sb-on .status { align-items: center; min-width: 0; overflow: hidden; }
.vc-sb { display: flex; align-items: center; gap: 2px; margin-left: auto; flex: 0 1 auto; min-width: 0; overflow-x: auto; scrollbar-width: none; }
.vc-sb::-webkit-scrollbar { display: none; }
.vc-sb > * { flex: none; }
.vc-sb .vc-sb-cfg { position: sticky; right: 0; z-index: 1; }
.vc-sb .toggle { padding: 2px 7px; font-size: 10.5px; border-radius: 4px; }
.vc-sb .vc-sb-co { padding: 0 8px; color: var(--fg); }
.vc-sb .vc-sb-cfg { padding: 1px 8px; font-size: 14px; line-height: 1; color: var(--muted); background: var(--bg2); border: 1px solid transparent; border-radius: 4px; cursor: pointer; }
.vc-sb .vc-sb-cfg:hover { border-color: var(--line); color: var(--fg); }
.vc-sb [hidden] { display: none !important; }
@media (max-width: 900px) { .bottom.vc-sb-on .status { gap: 8px; } .bottom.vc-sb-on .status #stSel { display: none; } }
`;
  document.head.append(Object.assign(document.createElement('style'), { id: 'vc-sb-css', textContent: css }));
}

/** Çubuktaki öğeler: [{id, el}] (koordinat + data-toggle düğmeleri) */
function items() {
  if (!bar) return [];
  return [...bar.children].filter((e) => e.dataset.sb).map((e) => ({ id: e.dataset.sb, el: e }));
}
function labelOf(id, el) {
  const s = STATUS_ITEMS.find((x) => x.id === id);
  return s ? t(s.label) : (el?.title || el?.textContent || id);
}
/** Ü5.2: çalışma alanı kaydeder / geri yükler */
export const statusPrefs = {
  get: () => ({ hidden: [...(bar ? prefs : loadStatusPrefs()).hidden] }),
  set(p) { prefs = { hidden: [...(p?.hidden || [])] }; saveStatusPrefs(prefs); applyVisibility(); },
};
function applyVisibility() { for (const { id, el } of items()) el.hidden = !isVisible(prefs, id); }

/** Üst çubuktaki (ve sonradan eklenen) data-toggle düğmelerini çubuğa AutoCAD sırasıyla dizer */
function arrange() {
  if (!bar) return;
  const btns = [...document.querySelectorAll('[data-toggle], [data-xtoggle]')]; // xtoggle: eklenti düğmeleri (H.ÖZ, GRUP)
  for (const b of btns) b.dataset.sb = b.dataset.toggle || b.dataset.xtoggle;
  const co = bar.querySelector('[data-sb="coords"]');
  const all = new Map(btns.map((b) => [b.dataset.sb, b]));
  if (co) all.set('coords', co);
  const cfg = bar.querySelector('.vc-sb-cfg');
  for (const k of orderStatus([...all.keys()])) bar.insertBefore(all.get(k), cfg);
  applyVisibility();
}

/** Özelleştirme menüsünde listelenen öğeler: kabuğun hep gizlediği düğmeler (app.hiddenStatusItems, web görüntüleyici) çıkarılır */
export function customizable(list, hidden) { return hidden?.length ? list.filter(({ id }) => !hidden.includes(id)) : list; }

function customizeMenu(x, y) {
  const list = customizable(items(), getHost()?.app?.hiddenStatusItems).map(({ id, el }) => ({
    id: 'sb:' + id, label: labelOf(id, el), checked: isVisible(prefs, id), keep: true,
    run: () => { const on = !isVisible(prefs, id); prefs = setVisible(prefs, id, on); saveStatusPrefs(prefs); applyVisibility(); return on; },
  }));
  showMenu(x, y, list, { title: t('Durum çubuğunu özelleştir'), above: true });
}

function osnapMenu(H, x, y) {
  const ed = H.editor;
  const btn = document.querySelector('[data-toggle="osnap"]');
  const set = (m) => {
    const turnOn = !ed.osnap && (m & ~(ed.osmode | 0)); // AutoCAD: kapalıyken bir tür seçilince OSNAP açılır
    ed.osmode = m;
    if (turnOn && btn) btn.click(); else H.app.onDraftingChange?.();
  };
  const model = 'osmode' in ed ? osnapMenuModel(ed.osmode) : [];
  showMenu(x, y, [
    ...model.map((m) => ({ id: 'os:' + m.kind, label: m.label, checked: m.on, run: () => set(toggleOsnapBit(ed.osmode, m.kind)) })),
    '-',
    { id: 'os:settings', label: t('Nesne yakalama ayarları…'), run: () => (H.app.openDraftingSettings ? H.app.openDraftingSettings('osnap') : ed.run('OSNAP')) },
  ], { above: true });
}

function init() {
  const H = getHost();
  const status = document.querySelector('.bottom .status');
  if (!H?.editor || !status || !document.querySelector('[data-toggle]')) { if ((init.n = (init.n || 0) + 1) < 400) setTimeout(init, 25); return; }
  if (bar) return;
  injectStyle();
  prefs = loadStatusPrefs();
  document.querySelector('.bottom')?.classList.add('vc-sb-on');
  bar = Object.assign(document.createElement('div'), { className: 'vc-sb', id: 'statusBar' });
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', t('Durum çubuğu'));
  const coords = document.getElementById('stCoords');
  if (coords) { coords.dataset.sb = 'coords'; coords.classList.add('vc-sb-co'); bar.append(coords); }
  const cfg = Object.assign(document.createElement('button'), { type: 'button', className: 'vc-sb-cfg', textContent: '☰', title: t('Özelleştirme: durum çubuğunda görünecek düğmeler') });
  cfg.setAttribute('aria-haspopup', 'menu');
  cfg.addEventListener('click', (e) => { e.stopPropagation(); const r = cfg.getBoundingClientRect(); customizeMenu(r.right, r.top - 2); });
  bar.append(cfg);
  status.append(bar);
  arrange();
  // sonradan eklenen eklenti düğmeleri de çubuğa gelir
  const top = document.getElementById('toggleGroup');
  if (top && typeof MutationObserver === 'function') new MutationObserver(() => { if (top.querySelector('[data-toggle], [data-xtoggle]')) arrange(); }).observe(top, { childList: true });
  // sağ tık: OSNAP türleri, DYN ayarları; ☰ ve koordinat alanı da özelleştirme menüsü (POLAR/SNAP/GRID/OTRACK main.js)
  bar.addEventListener('contextmenu', (e) => {
    const k = e.target.closest?.('[data-sb]')?.dataset.sb;
    if (k === 'osnap') { e.preventDefault(); osnapMenu(H, e.clientX, e.clientY); return; }
    if (k === 'dyn') { e.preventDefault(); showMenu(e.clientX, e.clientY, [{ id: 'dyn:settings', label: t('Dinamik giriş ayarları…'), run: () => (H.app.openDraftingSettings ? H.app.openDraftingSettings('dyn') : H.editor.run('DSETTINGS')) }], { above: true }); return; }
    if (['polar', 'snap', 'grid', 'otrack'].includes(k)) return; // main.js
    e.preventDefault();
    customizeMenu(e.clientX, e.clientY);
  });
  const ob = document.querySelector('[data-toggle="osnap"]');
  if (ob) ob.title = t('Nesne yakalama (F3) — sağ tık: yakalama türleri');
  const db = document.querySelector('[data-toggle="dyn"]');
  if (db) db.title = t('Dinamik giriş (F12) — sağ tık: ayarlar');
}
if (HAS_DOM) setTimeout(init, 0);
