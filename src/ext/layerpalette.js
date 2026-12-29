// Ü5.3 — Katman Özellikleri Yöneticisi (LAYER / LA) paleti: sütunlar, sıralama, süzgeç ağacı, durumlar, satır içi
// düzenleme, çoklu seçim, yeni / sil / geçerli yap. Saf mantık: src/layertable.js. Ayrıntı: docs/features/paletler-cekirdek.md
//
// Her değişiklik tek geri alma adımıdır. İnceleme modunda commit engellendiği için görünürlük doğrudan değişir; öteki
// denetimler data-lprole ile sınıflanır (src/ext/review.js layerPanelRole).
import { registry, registerLayersPalette, getHost } from '../ext-api.js';
import {
  COLUMNS, normalizePrefs, visibleColumns, columnTemplate, tableWidth, listLayers, aciOf, layerColorText, usedLayerNames,
  deleteBlocker, nextLayerName, newNameError, layerFrom, patchLayers, applyLayerEdits,
} from '../layertable.js';
import { countByLayer, layerRenamable, renameLayer, removeLayers } from '../laytools.js';
import { filtersOf, saveFilter, BUILTIN_FILTERS } from '../layerstates.js';
import { layerFilterKey, setLayerFilter } from './layerstates.js';
import { tableTx } from '../tabletx.js';
import { createVirtList, moveIndex, pickKeys } from '../ui/virtlist.js';
import { pickColor } from '../props/ui.js';
import { pickCurrent } from '../props/current.js';
import { LW_TABLE } from '../geometry.js';
import { isReviewActive } from './review.js';
import { showMenu } from './ctxmenu.js';
import { isMod } from '../platform.js';
import { t, tn, tc, fmtNum } from '../i18n.js';

const KEY = 'voltcad.layerpalette';
const ROW = 24, DRAG = 'application/x-voltcad-layers';
const H = () => getHost();
const mdoc = () => H().modelDoc || H().doc;
const say = (s, err = false) => (H().app?.message ? H().app.message(s, err) : H().toast?.(s, err));

let prefs = readPrefs();
let search = '';
let sel = new Set(), anchor = null, focusName = null;
let names = [], counts = new Map(), shownDoc = null;
let ui = null; // {box, list, vl, tree, ext, draft, status, search, treeBtn}
let edit = null; // {name} satır içi ad | {draft} yeni katman | {cell} açık hücre denetimi
let stale = false, countTimer = 0;

function readPrefs() { try { return normalizePrefs(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch { return normalizePrefs(null); } }
function savePrefs() { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* kota */ } }

const svg = (d) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const BULB = '<path d="M5.2 9.6a4 4 0 1 1 5.6 0c-.6.6-.8 1.1-.8 1.9H6c0-.8-.2-1.3-.8-1.9z"/><path d="M6.5 14h3"/>';
const PRINTER = '<path d="M4.5 6V2.5h7V6M4.5 11.5h-2V6h11v5.5h-2"/><rect x="4.5" y="9.5" width="7" height="4"/>';
const SHEET = '<path d="M2.5 5.5l5.5-3 5.5 3-5.5 3z"/><path d="M2.5 9l4 2.2"/>';
const PADLOCK = '<rect x="3.5" y="7" width="9" height="6.5" rx="1"/>';
const FRAME = '<rect x="2" y="3" width="12" height="10" rx="1"/>';
const SLASH = '<path d="M2.5 2.5l11 11"/>';
const ICON = {
  on: svg(BULB), off: svg(BULB + SLASH),
  thaw: svg('<circle cx="8" cy="8" r="2.8"/><path d="M8 1.5v1.7M8 12.8v1.7M1.5 8h1.7M12.8 8h1.7M3.4 3.4l1.2 1.2M11.4 11.4l1.2 1.2M3.4 12.6l1.2-1.2M11.4 4.6l1.2-1.2"/>'),
  freeze: svg('<path d="M8 1.5v13M2.4 4.7l11.2 6.6M13.6 4.7L2.4 11.3M6.2 2.6L8 4.2l1.8-1.6M6.2 13.4L8 11.8l1.8 1.6"/>'),
  unlock: svg(PADLOCK + '<path d="M5.5 7V5a2.5 2.5 0 0 1 4.8-1"/>'), lock: svg(PADLOCK + '<path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>'),
  plot: svg(PRINTER), noplot: svg(PRINTER + SLASH),
  vpfrz: svg(FRAME + '<path d="M8 5v6M5.4 6.5l5.2 3M10.6 6.5l-5.2 3"/>'), vpthaw: svg(FRAME),
  add: svg(SHEET + '<path d="M11.5 10v4M9.5 12h4"/>'), del: svg(SHEET + '<path d="M9.8 10.5l3.4 3.4M13.2 10.5l-3.4 3.4"/>'),
  cur: svg('<path d="M3 8.5l3.3 3.3L13 4.8"/>'), tree: svg('<path d="M2.5 3h4M4.5 3v10h2M4.5 8h2M9 3h4.5M9 8h4.5M9 13h4.5"/>'),
};
const CSS = `
#tab-layers.lp { display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
#tab-layers.lp.hidden { display: none; }
.lp-bar { display: flex; gap: 4px; margin-bottom: 6px; align-items: center; flex: none; }
.lp-bar input { flex: 1; min-width: 40px; }
.lp-bar input[type=search] { background: var(--bg); color: var(--fg); border: 1px solid var(--control); border-radius: 5px; height: 26px; padding: 0 7px; }
.lp-ib { width: 26px; height: 26px; flex: none; display: grid; place-items: center; padding: 0; border: 1px solid var(--line); background: var(--bg3); color: var(--fg); border-radius: 5px; cursor: pointer; }
.lp-ib svg, .lp-c svg { width: 15px; height: 15px; }
.lp-ib:hover, .lp-ib[aria-pressed="true"] { border-color: var(--accent); }
.lp-ext { flex: none; }
.lp-ext .layer-tools { margin-bottom: 6px; }
.lp-tree { max-height: 132px; overflow: auto; border: 1px solid var(--line); border-radius: 5px; margin-bottom: 6px; flex: none; }
.lp-tree button { display: block; width: 100%; text-align: start; border: 0; background: none; color: inherit; font: inherit; font-size: 12px; padding: 3px 8px; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lp-tree button[aria-pressed="true"] { background: var(--sel); }
.lp-tree button:hover, .lp-tree button.drop { background: var(--bg3); }
.lp-tree button.drop { outline: 1px dashed var(--accent); outline-offset: -2px; }
.lp-list { flex: 1; min-height: 120px; overflow: auto; border: 1px solid var(--line); border-radius: 5px; outline: none; position: relative; }
.lp-list:focus-visible { border-color: var(--accent); }
.lp-row, .lp-head { display: grid; grid-template-columns: var(--lp-cols); min-width: var(--lp-w); align-items: center; box-sizing: border-box; font-size: 12px; }
.lp-head { position: sticky; top: 0; z-index: 3; height: ${ROW}px; background: var(--bg2); border-bottom: 1px solid var(--line); user-select: none; }
.lp-head > button { position: relative; height: 100%; border: 0; background: none; color: var(--muted); font: inherit; font-size: 11px; padding: 0 4px; text-align: start; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.lp-head > button svg { width: 13px; height: 13px; vertical-align: middle; }
.lp-head .rz { position: absolute; top: 0; right: 0; width: 7px; height: 100%; cursor: col-resize; touch-action: none; }
.lp-head .rz:hover { background: var(--accent); opacity: .5; }
.lp-row:hover { background: var(--bg3); }
.lp-row.sel { background: var(--sel); }
.lp-row.focus { box-shadow: inset 0 0 0 1px var(--accent); }
.lp-row.cur .lp-n { font-weight: 700; }
.lp-c { height: 100%; min-width: 0; display: flex; align-items: center; gap: 4px; padding: 0 4px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; border: 0; background: none; color: inherit; font: inherit; text-align: start; }
button.lp-c { cursor: pointer; }
.lp-c.ic { justify-content: center; padding: 0; color: var(--fg); }
.lp-c.dim { color: var(--muted); }
.lp-c.num { justify-content: flex-end; color: var(--muted); font-variant-numeric: tabular-nums; }
.lp-n > span { overflow: hidden; text-overflow: ellipsis; }
.lp-row.off .lp-n { color: var(--muted); }
.lp-row input, .lp-row select { width: 100%; height: 20px; padding: 0 3px; font: inherit; font-size: 12px; min-width: 0; }
.lp-row.lp-draft { display: block; padding: 2px 4px; }
.lp-sw { width: 12px; height: 12px; flex: none; border: 1px solid var(--muted); border-radius: 2px; }
.lp-dot { width: 7px; height: 7px; border-radius: 50%; border: 1px solid var(--muted); }
.lp-dot.used { background: var(--accent); border-color: var(--accent); }
.lp-c.lp-cur { color: var(--ok); }
.lp-st { font-size: 11px; color: var(--muted); padding: 4px 2px 0; flex: none; }
@media (pointer: coarse) { .lp-ib { width: 38px; height: 38px; } }
`;
function injectCss() { if (!document.getElementById('lp-css')) document.head.append(Object.assign(document.createElement('style'), { id: 'lp-css', textContent: CSS })); }

// ---------------- Değişiklikler ----------------
/** İnceleme modunda düzenleme yok */
const ro = () => { if (!isReviewActive()) return false; say(t('İnceleme modunda katmanlar düzenlenemez'), true); return true; };
function refreshAll() {
  const h = H(), ed = h.editor, layers = mdoc().layers;
  // kapatılan / dondurulan / kilitlenen katmandaki seçili nesneler bırakılır
  let ch = false;
  for (const id of [...(ed.sel || [])]) { const L = layers.get(ed.doc.items.get(id)?.e.layer); if (L && (L.off || L.frozen || L.locked)) { ed.sel.delete(id); ch = true; } }
  if (ch) ed.selectionChanged?.();
  h.renderLayers?.(); h.renderer?.request?.(); h.updateTitle?.();
}
/** Özellik değişikliği, tek geri alma adımı. Yalnız görünürlük (off / frozen) inceleme modunda da, kayıtsız uygulanır */
export function setProps(list, patch, label) {
  const doc = mdoc(), ed = H().editor, view = isReviewActive();
  if (view && (typeof patch === 'function' || Object.keys(patch).some((k) => k !== 'off' && k !== 'frozen'))) { ro(); return 0; }
  const { edits, notes } = patchLayers(doc, list, patch, { current: ed.currentLayer });
  for (const n of notes) say(n, true);
  if (edits.length && !view) {
    const run = (side) => { applyLayerEdits(doc, edits, side); refreshAll(); };
    ed.doc.commit(label, [], { undo: () => run('before'), redo: () => run('after') });
    if (ed.doc !== doc) doc.dirty = true;
  }
  refreshAll();
  return edits.length;
}
const tx = (label, fn) => tableTx({ doc: mdoc(), ed: H().editor, lead: H().editor.doc, refresh: () => refreshAll() }, label, fn);

export function setCurrent(name) {
  const h = H(), L = mdoc().layers.get(name);
  if (!L) return false;
  if (L.frozen) { say(t('Dondurulmuş katman geçerli yapılamaz: {name}', { name }), true); return false; }
  if (name.includes('|')) { say(t('Dış referans katmanı geçerli yapılamaz: {name}', { name }), true); return false; }
  if (isReviewActive()) h.editor.currentLayer = name; else pickCurrent(h.editor, 'currentLayer', name); // inceleme modunda kayıt kapalı: görüntüleme seçimi kapanışta sorulmaz
  h.renderLayers?.(); say(t('Geçerli katman: {name}', { name }));
  if (L.off) say(t('Geçerli katman kapalı: çizdikleriniz görünmez.'), true);
  return true;
}
export function createLayer(name, from = null) {
  if (ro()) return false;
  const doc = mdoc(), err = newNameError(doc, name);
  if (err) { say(err, true); return false; }
  tx(t('Yeni katman: {name}', { name }), () => { doc.addLayer(name, '#ffffff', layerFrom(from)); });
  return true;
}
export function deleteLayers(list) {
  if (ro() || !list.length) return 0;
  const h = H(), doc = mdoc(), used = usedLayerNames(doc, countByLayer(doc));
  const ok = [], bad = [];
  for (const n of list) { const e = deleteBlocker(doc, n, { current: h.editor.currentLayer, used }); if (e) bad.push(e); else ok.push(n); }
  if (ok.length) {
    removeLayers({ model: doc, active: h.editor.doc, ed: h.editor, refresh: refreshAll }, ok, null, tn('{n} katmanı sil', ok.length));
    sel = new Set();
    say(tn('{n} katman silindi', ok.length));
    refreshAll();
  }
  if (bad.length) say(bad.length === 1 ? bad[0] : tn('{n} katman silinemedi: {why}', bad.length, { why: bad[0] }), true);
  return ok.length;
}
/** Katmanı yeniden adlandırır (palet ve -LAYER ortak). Süzgeç, durum ve malzeme kuralları da adı izler */
export function rename(name, to, ed = H().editor) {
  if (ro()) return false;
  const doc = H()?.editor === ed ? mdoc() : ed.doc, nn = String(to || '').trim();
  if (!nn || nn === name) return false;
  const err = layerRenamable(doc, name, nn) || newNameError(doc, nn, name);
  if (err) { say(err, true); return false; }
  const hooks = (a, b) => { for (const fn of registry.layerRename || []) { try { fn(doc, a, b); } catch (e) { console.warn('Eklenti katman adı kancası hatası', e); } } };
  if (sel.has(name)) { sel.delete(name); sel.add(nn); }
  if (focusName === name) focusName = nn;
  if (anchor === name) anchor = nn;
  renameLayer({ model: doc, active: ed.doc, ed, refresh: refreshAll }, name, nn, t('Katman adı: {name} → {nn}', { name, nn }), (_, a, b) => hooks(a, b));
  return true;
}

// ---------------- Seçim ----------------
/** İşlem hedefi: satır seçimdeyse bütün seçim, değilse yalnız o satır; null: seçim */
const targets = (name) => (name != null && !sel.has(name) ? [name] : [...sel].filter((n) => mdoc().layers.has(n)));
function pick(name, e) {
  ({ sel, anchor } = pickKeys(names, sel, anchor, name, { ctrl: isMod(e), shift: !!e.shiftKey }));
  focusName = name;
  paint();
}
function paint() {
  if (!ui) return;
  ui.vl.each((el, i) => {
    const n = names[i];
    el.classList.toggle('sel', sel.has(n)); el.classList.toggle('focus', n === focusName); el.setAttribute('aria-selected', String(sel.has(n)));
  });
  ui.status.textContent = [tn('{shown}/{n} katman', mdoc().layers.size, { shown: names.length }), sel.size > 1 ? tn('{n} seçili', sel.size) : '', t('Geçerli: {name}', { name: H().editor.currentLayer })].filter(Boolean).join(' · ');
}

// ---------------- Satır ----------------
const colLabel = (key) => t(COLUMNS.find((x) => x.key === key).label);
const lwText = (L) => (L.lw == null ? t('Varsayılan') : fmtNum(L.lw / 100, 2));
function cell(L, c) {
  const { h } = H(), name = L.name;
  const flip = (role, key, label, html, dim, patch) => h('button', { class: 'lp-c ic' + (dim ? ' dim' : ''), type: 'button', tabindex: '-1', 'data-lprole': role, 'data-cell': key, 'aria-label': `${name}: ${label}`, title: label, html,
    onclick: (e) => { e.stopPropagation(); setProps(targets(name), patch, `${colLabel(key)}: ${name}`); } });
  const text = (txt, title, fn, pre = null) => h('button', { class: 'lp-c', type: 'button', tabindex: '-1', 'data-lprole': 'edit', 'data-cell': c.key, title, onclick: (e) => { e.stopPropagation(); if (!ro()) fn(e.currentTarget); } }, pre, txt);
  switch (c.key) {
    case 'status': return name === H().editor.currentLayer ? h('span', { class: 'lp-c ic lp-cur', title: t('Geçerli katman'), html: ICON.cur })
      : h('span', { class: 'lp-c ic', title: counts.get(name) ? tc('katman', 'Kullanılıyor') : tc('katman', 'Boş') }, h('i', { class: 'lp-dot' + (counts.get(name) ? ' used' : '') }));
    case 'name': {
      if (edit?.name === name) return nameInput(name, (v) => { edit = null; if (v == null || v === name || !rename(name, v)) redraw(); ui.list.focus(); });
      return h('span', { class: 'lp-c lp-n', title: name }, h('span', {}, name));
    }
    case 'on': return flip('eye', 'on', L.off ? t('Kapalı: aç') : t('Açık: kapat'), L.off ? ICON.off : ICON.on, L.off, { off: !L.off });
    case 'frozen': return flip('eye', 'frozen', L.frozen ? t('Dondurulmuş: çöz') : t('Çözük: dondur'), L.frozen ? ICON.freeze : ICON.thaw, L.frozen, { frozen: !L.frozen });
    case 'locked': return flip('edit', 'locked', L.locked ? t('Kilitli: kilidi aç') : t('Kilitsiz: kilitle'), L.locked ? ICON.lock : ICON.unlock, !L.locked, { locked: !L.locked });
    case 'plot': return flip('edit', 'plot', L.plot === false ? t('Çizdirilmez: çizdir') : t('Çizdirilir: çizdirme'), L.plot === false ? ICON.noplot : ICON.plot, L.plot === false, { plot: L.plot === false });
    case 'color': return text(layerColorText(L), t('Katman rengi'), () => editColor(name), h('i', { class: 'lp-sw', style: `background:${L.color || '#ffffff'}` }));
    case 'lt': return text(L.lt || 'Continuous', t('Çizgi tipi'), (b) => inline(b, ltSelect(L), (v) => setLt(targets(name), v)));
    case 'lw': return text(lwText(L), t('Çizgi kalınlığı (mm)'), (b) => inline(b, lwSelect(L), (v) => setProps(targets(name), { lw: v === '' ? null : +v }, t('Çizgi kalınlığı: {name}', { name }))));
    case 'tr': return text(String(+L.transparency || 0), t('Saydamlık (%0–90)'), (b) => inline(b, h('input', { type: 'number', min: '0', max: '90', value: String(+L.transparency || 0) }), (v) => { if (String(v).trim() !== '') setProps(targets(name), { transparency: v }, t('Saydamlık: {name}', { name })); }));
    case 'vpnew': return flip('edit', 'vpnew', L.vpFrozenNew ? t('Yeni pencerelerde dondurulmuş: çöz') : t('Yeni pencerelerde görünür: dondur'), L.vpFrozenNew ? ICON.vpfrz : ICON.vpthaw, !L.vpFrozenNew, { vpFrozenNew: !L.vpFrozenNew });
    case 'desc': return text(L.desc || '', L.desc || t('Açıklama'), (b) => inline(b, h('input', { value: L.desc || '', maxlength: '255' }), (v) => setProps(targets(name), { desc: v }, t('Açıklama: {name}', { name }))));
    default: return h('span', { class: 'lp-c num' }, counts.get(name) ? fmtNum(counts.get(name), 0) : '');
  }
}
function row(i) {
  const { h } = H(), name = names[i], L = mdoc().layers.get(name);
  if (!L) return h('div', { class: 'lp-row' });
  const cls = ['lp-row', sel.has(name) && 'sel', name === focusName && 'focus', name === H().editor.currentLayer && 'cur', (L.off || L.frozen) && 'off'].filter(Boolean).join(' ');
  return h('div', { class: cls, role: 'row', 'aria-selected': String(sel.has(name)), 'data-name': name, 'data-lprole': 'select', draggable: 'true',
    onclick: (e) => { if (!e.target.closest('input, select')) pick(name, e); },
    ondblclick: (e) => { if (!e.target.closest('input, select, button')) setCurrent(name); },
    oncontextmenu: (e) => { e.preventDefault(); if (!sel.has(name)) pick(name, {}); else { focusName = name; paint(); } rowMenu(e.clientX, e.clientY); },
    ondragstart: (e) => { if (edit) { e.preventDefault(); return; } const l = targets(name); e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData(DRAG, JSON.stringify(l)); e.dataTransfer.setData('text/plain', l.join('\n')); },
  }, ...visibleColumns(prefs).map((c) => cell(L, c)));
}
/** Hücrede geçici denetim: Enter / odak kaybı uygular, Esc vazgeçer */
function inline(btn, ctl, apply) {
  const doc = mdoc();
  let done = false;
  edit = { cell: true };
  const isSel = ctl.tagName === 'SELECT', was = ctl.value;
  const end = (ok) => { if (done) return; done = true; if (doc !== mdoc()) return; /* Ü5.9: başka sekmeye geçildi */ edit = null; if (ok && ctl.value !== was) apply(ctl.value); redraw(); ui.list.focus(); };
  ctl.setAttribute('data-lprole', 'edit');
  ctl.addEventListener('click', (e) => e.stopPropagation());
  ctl.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); end(true); } else if (e.key === 'Escape') { e.preventDefault(); end(false); } });
  if (isSel) ctl.addEventListener('change', () => end(true));
  ctl.addEventListener('blur', () => end(true));
  btn.replaceChildren(ctl);
  ctl.focus(); ctl.select?.();
  if (isSel) try { ctl.showPicker?.(); } catch { /* kullanıcı hareketi gerekir */ }
}
const LOAD = '#load';
function ltypeNames() { return ['CONTINUOUS', ...[...mdoc().ltypes.keys()].filter((k) => !k.includes('|') && !['CONTINUOUS', 'BYLAYER', 'BYBLOCK'].includes(k)).sort()]; }
function ltSelect(L) {
  const { h } = H(), cur = L.lt || 'CONTINUOUS', all = ltypeNames();
  if (!all.includes(cur)) all.push(cur);
  const s = h('select', {}, ...all.map((k) => h('option', { value: k }, k === 'CONTINUOUS' ? 'Continuous' : k)), h('option', { value: LOAD }, t('Çizgi tipi yükle…')));
  s.value = cur;
  return s;
}
function setLt(list, v) { if (v === LOAD) { H().editor.run?.('LINETYPE'); return; } setProps(list, { lt: v }, t('Çizgi tipi: {name}', { name: v })); }
function lwSelect(L) {
  const { h } = H();
  const s = h('select', {}, h('option', { value: '' }, t('Varsayılan')), ...LW_TABLE.map((v) => h('option', { value: String(v) }, `${fmtNum(v / 100, 2)} mm`)));
  s.value = L.lw == null ? '' : String(L.lw);
  return s;
}
async function editColor(name) {
  const doc = mdoc(), L = doc.layers.get(name), list = targets(name);
  const v = await pickColor(H(), aciOf(L) || L.color, { special: false });
  if (v == null || doc !== mdoc()) return; // bu arada başka çizime geçildi
  setProps(list, { color: v }, t('Katman rengi: {name}', { name }));
  ui?.list.focus();
}
function nameInput(value, done) {
  const { h } = H(), doc = mdoc();
  let closed = false;
  const end = (v) => { if (closed) return; closed = true; if (doc === mdoc()) done(v); }; // Ü5.9: sekme değiştiyse yazılan ad başka çizime uygulanmaz
  const inp = h('input', { value, 'data-lprole': 'edit', 'aria-label': t('Katman adı'), maxlength: '255', onclick: (e) => e.stopPropagation(), onblur: () => end(inp.value.trim()),
    onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); end(inp.value.trim()); } else if (e.key === 'Escape') { e.preventDefault(); end(null); } } });
  inp._end = end;
  setTimeout(() => { if (inp.isConnected && !closed) { inp.focus(); inp.select?.(); } }, 0);
  return inp;
}
export function startRename(name = focusName) {
  if (name == null || edit || ro()) return;
  const no = layerRenamable(mdoc(), name, name);
  if (no) { say(no, true); return; }
  const i = names.indexOf(name);
  if (i < 0) return;
  ui.vl.scrollTo(i);
  edit = { name };
  ui.vl.refreshRow(i);
}
/** Yeni katman satırı: Enter oluşturur, virgül oluşturup yenisini açar, Esc vazgeçer (AutoCAD) */
export function startNew() {
  if (!ui || edit || ro()) return;
  const layers = mdoc().layers, src = layers.get(focusName) || layers.get(H().editor.currentLayer), { h } = H();
  edit = { draft: true };
  let again = false;
  const inp = nameInput(nextLayerName(mdoc()), (v) => {
    edit = null; ui.draft.replaceChildren();
    if (v && createLayer(v, src)) {
      sel = new Set([v]); anchor = focusName = v; search = ''; ui.search.value = '';
      redraw();
      if (names.includes(v)) ui.vl.scrollTo(names.indexOf(v)); else say(t('Yeni katman seçili filtreye uymadığı için listede görünmüyor: {name}. Görmek için filtre ağacında "Tüm katmanlar" seçin.', { name: v }));
      if (again) { startNew(); return; }
    }
    redraw(); ui.list.focus();
  });
  inp.addEventListener('input', () => {
    const i = inp.value.indexOf(',');
    if (i < 0) return;
    const v = inp.value.slice(0, i).trim();
    inp.value = v;
    if (v && !newNameError(mdoc(), v)) { again = true; inp._end(v); }
  });
  ui.draft.replaceChildren(h('div', { class: 'lp-row lp-draft' }, inp));
}

// ---------------- Menüler ----------------
function rowMenu(x, y, focus = false) {
  const doc = mdoc(), list = targets(null), one = list[0];
  if (!list.length) return;
  const L = doc.layers.get(focusName) || doc.layers.get(one), single = list.length === 1;
  const p = (label, patch) => ({ label, run: () => setProps(list, patch, label) });
  const vis = [L.off ? p(tc('katman', 'Aç'), { off: false }) : p(tc('katman', 'Kapat'), { off: true }), L.frozen ? p(tc('katman', 'Çöz'), { frozen: false }) : p(t('Dondur'), { frozen: true })];
  const groups = filtersOf(doc).filter((f) => f.type === 'group');
  const items = isReviewActive() ? [{ label: t('Geçerli yap'), run: () => setCurrent(focusName) }, '-', ...vis, '-', { label: t('Tümünü seç'), run: selectAll }] : [
    { label: t('Geçerli yap'), kbd: 'Alt+C', disabled: !single, run: () => setCurrent(one) },
    { label: t('Yeni katman'), kbd: 'Alt+N', run: startNew },
    { label: t('Yeniden adlandır'), kbd: 'F2', disabled: !single, run: () => startRename(one) },
    { label: t('Katmanı sil'), kbd: 'Alt+D', run: () => deleteLayers(list) },
    '-', ...vis,
    L.locked ? p(t('Kilidi aç'), { locked: false }) : p(t('Kilitle'), { locked: true }), L.plot === false ? p(t('Çizdir'), { plot: true }) : p(t('Çizdirilmesin'), { plot: false }),
    '-',
    { label: t('Renk…'), run: () => editColor(L.name) },
    { label: t('Çizgi tipi'), items: [...ltypeNames().slice(0, 30).map((k) => ({ label: k, checked: k === (L.lt || 'CONTINUOUS'), run: () => setLt(list, k) })), { label: t('Çizgi tipi yükle…'), run: () => setLt(list, LOAD) }] },
    { label: t('Çizgi kalınlığı'), items: [{ label: t('Varsayılan'), checked: L.lw == null, run: () => setProps(list, { lw: null }, t('Çizgi kalınlığı')) }, ...LW_TABLE.map((v) => ({ label: `${fmtNum(v / 100, 2)} mm`, checked: L.lw === v, run: () => setProps(list, { lw: v }, t('Çizgi kalınlığı')) }))] },
    { label: t('Saydamlık'), items: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90].map((v) => ({ label: `%${v}`, checked: (+L.transparency || 0) === v, run: () => setProps(list, { transparency: v }, t('Saydamlık')) })) },
    '-',
    { label: t('Tümünü seç'), kbd: 'Ctrl+A', run: selectAll },
    { label: t('Seçimi ters çevir'), run: () => { sel = new Set(names.filter((n) => !sel.has(n))); paint(); } },
    { label: t('Katmandaki nesneleri seç'), run: () => selectObjects(list) },
    { label: t('Yalnız bunları göster'), run: () => isolate(new Set(list)) },
    { label: t('Grup filtresine ekle'), items: [...groups.map((g) => ({ label: g.name, run: () => addToGroup(g.name, list) })), { label: t('Yeni grup filtresi…'), run: () => newGroup(list) }] },
  ];
  showMenu(x, y, items, { title: single ? one : tn('{n} katman', list.length), focus });
}
function selectAll() { sel = new Set(names); paint(); }
function selectObjects(list) {
  const ed = H().editor, L = mdoc().layers, set = new Set(list.filter((n) => { const l = L.get(n); return l && !l.off && !l.frozen && !l.locked; }));
  ed.sel.clear();
  for (const [id, it] of ed.doc.items) if (set.has(it.e.layer)) ed.sel.add(id);
  ed.selectionChanged?.(); H().renderer?.request?.();
  say(tn('{n} nesne seçildi', ed.sel.size));
}
/** Bütün katmanların görünürlüğü: fn(L) → {off?, frozen?} */
function visAll(fn, label) {
  const doc = mdoc();
  if (!isReviewActive()) { setProps([...doc.layers.keys()], fn, label); return; }
  for (const L of doc.layers.values()) Object.assign(L, fn(L));
  refreshAll();
}
const isolate = (keep) => visAll((L) => (keep.has(L.name) ? { off: false, frozen: false } : { off: true }), t('Katmanları yalıt'));
export function addToGroup(gname, list) {
  if (ro()) return;
  const doc = mdoc(), g = filtersOf(doc).find((f) => f.name === gname && f.type === 'group');
  const have = new Set(g?.layers), add = list.filter((n) => doc.layers.has(n) && !have.has(n));
  if (!g || !add.length) return;
  tx(t('Grup filtresi: {name}', { name: gname }), () => { saveFilter(doc, { ...g, layers: [...g.layers, ...add] }, gname); });
  say(tn('{n} katman "{name}" grubuna eklendi', add.length, { name: gname }));
}
async function newGroup(list) {
  const { h } = H(), doc = mdoc();
  const v = await H().openDlg((f, resolve, close) => {
    const n = h('input', { autofocus: true, placeholder: t('Filtre adı') });
    f.append(h('h2', {}, t('Yeni grup filtresi')), n, h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
      h('button', { class: 'btn primary', type: 'submit', onclick: (e) => { e.preventDefault(); resolve(n.value.trim()); close(); } }, t('Oluştur'))));
  });
  if (!v || ro() || doc !== mdoc()) return;
  try { tx(t('Grup filtresi: {name}', { name: v }), () => { saveFilter(mdoc(), { type: 'group', name: v, layers: list }); }); } catch (e) { say(e.message, true); }
}
function setPrefs(p) { prefs = normalizePrefs({ ...prefs, ...p }); savePrefs(); }
function headMenu(x, y) {
  showMenu(x, y, [...COLUMNS.filter((c) => !c.fixed).map((c) => ({ label: t(c.label), checked: !prefs.hidden.includes(c.key), run: () => {
    setPrefs({ hidden: prefs.hidden.includes(c.key) ? prefs.hidden.filter((k) => k !== c.key) : [...prefs.hidden, c.key] }); build();
  } })), '-', { label: t('Sütunları varsayılana döndür'), run: () => { setPrefs({ w: {}, hidden: [], sort: null }); build(); } }]);
}

// ---------------- Çizim ----------------
const layerCtx = () => ({ doc: mdoc(), counts, refresh: () => redraw() });
function relist() {
  const ctx = layerCtx(), fs = (registry.layerPanel || []).filter((p) => p.filter);
  names = listLayers(ctx.doc, { filter: fs.length ? (L) => fs.every((p) => p.filter(L, ctx)) : null, search, sort: prefs.sort, counts, current: H().editor.currentLayer });
  const have = new Set(names);
  sel = new Set([...sel].filter((n) => have.has(n))); // görünmeyen satır düzenlemeye girmez
  if (!have.has(focusName)) focusName = null;
}
function redraw() {
  if (!ui) return;
  if (edit) { stale = true; return; } // yazılan ad / açık liste korunur; bitince yenilenir
  stale = false;
  relist(); ui.vl.refresh(names.length); drawTree(); paint();
}
function drawTree() {
  const { h } = H();
  ui.tree.classList.toggle('hidden', !prefs.tree);
  ui.treeBtn.setAttribute('aria-pressed', String(!!prefs.tree));
  if (!prefs.tree) return;
  const cur = layerFilterKey();
  const drop = (group) => ({
    ondragover: (e) => { if ([...e.dataTransfer.types].includes(DRAG)) { e.preventDefault(); e.currentTarget.classList.add('drop'); } },
    ondragleave: (e) => e.currentTarget.classList.remove('drop'),
    ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove('drop'); let l = []; try { l = JSON.parse(e.dataTransfer.getData(DRAG)); } catch { /* yabancı veri */ } if (Array.isArray(l)) addToGroup(group, l); },
  });
  const b = (key, label, group = null) => h('button', { type: 'button', 'data-lprole': 'select', 'aria-pressed': String(cur === key), title: group ? t('Katmanları buraya sürükleyerek gruba ekleyin') : label, onclick: () => setLayerFilter(key), ...(group ? drop(group) : {}) }, label);
  ui.tree.replaceChildren(b('', t('Tüm katmanlar')), ...BUILTIN_FILTERS.map((f) => b(f.key, f.name)), ...filtersOf(mdoc()).map((f) => b('u:' + f.name, `${f.type === 'group' ? '▣' : '⚲'} ${f.name}`, f.type === 'group' ? f.name : null)));
}
function drawExt() {
  const ctx = layerCtx();
  ui.ext.replaceChildren(...(registry.layerPanel || []).map((p) => p.render?.(ctx)).filter(Boolean));
}
function headCell(c) {
  const { h } = H(), on = prefs.sort.key === c.key, mark = on ? (prefs.sort.dir > 0 ? '▲' : '▼') : '';
  const flag = { on: ICON.on, frozen: ICON.freeze, locked: ICON.lock, plot: ICON.plot, vpnew: ICON.vpfrz }[c.key], label = t(c.label);
  const b = h('button', { type: 'button', role: 'columnheader', 'data-lprole': 'select', 'data-col': c.key, title: label, 'aria-label': label, 'aria-sort': !on ? 'none' : prefs.sort.dir > 0 ? 'ascending' : 'descending',
    onclick: () => { setPrefs({ sort: { key: c.key, dir: on ? -prefs.sort.dir : 1 } }); build(); } }, flag ? h('span', { html: flag }) : c.key === 'status' ? '' : label, flag ? '' : ` ${mark}`);
  if (c.min) {
    const rz = h('span', { class: 'rz', 'data-lprole': 'select', onclick: (e) => e.stopPropagation() });
    rz.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation(); rz.setPointerCapture(e.pointerId);
      const x0 = e.clientX, w0 = prefs.w[c.key] || c.w;
      const move = (ev) => { prefs = normalizePrefs({ ...prefs, w: { ...prefs.w, [c.key]: w0 + ev.clientX - x0 } }); sizeCols(); };
      const up = () => { rz.removeEventListener('pointermove', move); savePrefs(); };
      rz.addEventListener('pointermove', move); rz.addEventListener('pointerup', up, { once: true }); rz.addEventListener('pointercancel', up, { once: true });
    });
    b.append(rz);
  }
  return b;
}
function sizeCols() { ui.list.style.setProperty?.('--lp-cols', columnTemplate(prefs)); ui.list.style.setProperty?.('--lp-w', `${tableWidth(prefs)}px`); }
function onKey(e) {
  if (e.target !== ui.list) return;
  const k = e.key, stop = () => { e.preventDefault(); e.stopPropagation(); };
  if (e.altKey && !e.ctrlKey && !e.metaKey) {
    const f = { KeyN: startNew, KeyD: () => deleteLayers(targets(null)), KeyC: () => focusName && setCurrent(focusName) }[e.code];
    if (f) { stop(); f(); }
    return;
  }
  if (isMod(e)) { if (k.toLowerCase() === 'a') { stop(); selectAll(); } return; }
  const i = moveIndex(k, names.indexOf(focusName), { count: names.length, page: ui.vl.page() });
  if (i != null) { stop(); ui.vl.scrollTo(i); pick(names[i], { shiftKey: e.shiftKey }); return; }
  if (k === 'F2') { stop(); startRename(); } else if (k === 'Delete') { stop(); deleteLayers(targets(null)); } else if (k === 'Enter' && focusName) { stop(); setCurrent(focusName); }
  else if ((k === 'ContextMenu' || (k === 'F10' && e.shiftKey)) && focusName) { stop(); const r = (ui.vl.row(names.indexOf(focusName)) || ui.list).getBoundingClientRect(); rowMenu(r.left + 40, r.bottom, true); }
}
function build() {
  const { h } = H(), box = ui.box;
  ui.vl?.destroy(); edit = null;
  const ib = (icon, label, role, fn) => h('button', { class: 'lp-ib', type: 'button', title: label, 'aria-label': label, 'data-lprole': role, html: ICON[icon], onclick: fn });
  ui.search = h('input', { type: 'search', placeholder: t('Katman ara…'), 'aria-label': t('Katman ara…'), value: search, 'data-lprole': 'search', oninput: (e) => { search = e.target.value; redraw(); } });
  ui.treeBtn = ib('tree', t('Filtre ağacı'), 'select', () => { setPrefs({ tree: !prefs.tree }); drawTree(); });
  ui.tree = h('div', { class: 'lp-tree', role: 'group', 'aria-label': t('Filtre ağacı') });
  ui.ext = h('div', { class: 'lp-ext' });
  ui.draft = h('div', {});
  ui.status = h('div', { class: 'lp-st', role: 'status' });
  ui.list = h('div', { class: 'lp-list', tabindex: '0', role: 'grid', 'aria-multiselectable': 'true', 'aria-label': t('Katmanlar'), onkeydown: onKey });
  ui.list.append(h('div', { class: 'lp-head', role: 'row', oncontextmenu: (e) => { e.preventDefault(); headMenu(e.clientX, e.clientY); } }, ...visibleColumns(prefs).map(headCell)), ui.draft);
  ui.vl = createVirtList(ui.list, { rowH: ROW, render: row, head: ROW });
  sizeCols();
  box.classList.add('lp');
  box.replaceChildren(
    h('div', { class: 'lp-bar' }, ui.treeBtn, ui.search, ib('add', t('Yeni katman (Alt+N)'), 'edit', startNew), ib('del', t('Katmanı sil (Alt+D)'), 'edit', () => deleteLayers(targets(null))), ib('cur', t('Geçerli yap (Alt+C)'), 'select', () => focusName && setCurrent(focusName))),
    h('div', { class: 'lp-bar' }, h('button', { class: 'btn small', type: 'button', 'data-lprole': 'showAll', onclick: () => visAll(() => ({ off: false, frozen: false }), t('Tüm katmanları aç')) }, t('Tümünü aç')),
      h('button', { class: 'btn small', type: 'button', 'data-lprole': 'isolate', title: t('Seçili nesnelerin katmanları dışındakileri kapatır'), onclick: () => {
        const ed = H().editor, keep = new Set([...ed.sel].map((id) => ed.doc.items.get(id)?.e.layer).filter(Boolean));
        if (keep.size) isolate(keep); else say(t('Önce nesne seçin'), true);
      } }, t('İzole et'))),
    ui.ext, ui.tree, ui.list, ui.status);
  drawExt(); redraw();
}
const visible = (box) => !!box && !box.classList.contains('hidden');
/** Palet görünürken çizer; gizliyken yalnız işaretler (dock açılınca yeniden çağırır) */
function render(box) {
  if (!box) return;
  injectCss();
  const doc = mdoc();
  if (!visible(box)) {
    stale = true;
    if (ui?.box === box && shownDoc !== doc) { ui.vl?.destroy(); box.replaceChildren(); ui = shownDoc = edit = null; } // gizli paletin öğeleri kapanan çizimi bellekte tutmasın; açılınca yeniden kurulur
    return;
  }
  if (shownDoc !== doc) { shownDoc = doc; sel = new Set(); focusName = anchor = null; edit = null; ui?.draft?.replaceChildren(); }
  if (edit) { stale = true; return; }
  counts = countByLayer(doc);
  if (!ui || ui.box !== box) { ui = { box }; build(); return; }
  drawExt(); redraw();
}
/** Nesne sayıları: her değişiklikte çağrılır; büyük çizimde kareyi tıkamasın diye geciktirilir */
function refreshCounts() {
  if (countTimer) return;
  countTimer = setTimeout(() => {
    countTimer = 0;
    if (!ui || !visible(ui.box)) return;
    const c = countByLayer(mdoc());
    const same = c.size === counts.size && [...c].every(([k, v]) => counts.get(k) === v);
    counts = c;
    if (!same || stale) redraw();
  }, 150);
  countTimer.unref?.();
}
registerLayersPalette({ render, counts: refreshCounts });
/** Testler için iç durum */
export const _state = () => ({ names, sel, focusName, ui, prefs, edit });
