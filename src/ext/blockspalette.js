// Ü5.3 — Bloklar paleti (AutoCAD BLOCKSPALETTE / INSERT): Geçerli çizim, Son kullanılan, Sık kullanılan, Kitaplıklar.
// Kaynaklar ve yerleştirme: contentsrc.js · ızgara: src/ui/content-grid.js · blok düzenleme işlemleri: blocks.js (sekmeyi o kaydeder).
import { registerCommand, registerAction, registerCommitHook, getHost } from '../ext-api.js';
import { userBlocks, blockUsage } from '../block/core.js';
import { searchMatch } from '../layertable.js';
import { createContentGrid, injectContentCss, VIEWS } from '../ui/content-grid.js';
import * as C from './contentsrc.js';
import { beginCanvasDrag, endCanvasDrag, addBlockTools, blockTool } from './palettes.js';
import { showMenu } from './ctxmenu.js';
import { isReviewActive } from './review.js';
import { t, tn, N_, fmtNum, parseNum } from '../i18n.js';

const KEY = 'voltcad.blockspalette';
export const TABS = Object.freeze([['current', N_('Geçerli çizim')], ['recent', N_('Son kullanılan')], ['favs', N_('Sık kullanılan')], ['libs', N_('Kitaplıklar')]]);
const OPT = Object.freeze({ pickPoint: true, x: 0, y: 0, askScale: false, uniform: true, sx: 1, sy: 1, sz: 1, askRot: false, rotDeg: 0, repeat: false, explode: false });
const H = () => getHost();

/** Saklanan ayarları doğrular */
export function normalizeState(o) {
  const v = o && typeof o === 'object' ? o : {}, p = v.opts || {}, opts = {};
  for (const [k, d] of Object.entries(OPT)) opts[k] = typeof d === 'boolean' ? (typeof p[k] === 'boolean' ? p[k] : d) : Number.isFinite(p[k]) && (p[k] !== 0 || d === 0) ? p[k] : d;
  return { tab: TABS.some(([k]) => k === v.tab) ? v.tab : 'current', view: VIEWS[v.view] ? v.view : 'large', lib: typeof v.lib === 'string' ? v.lib : '', open: v.open !== false, opts };
}
function read() { try { return normalizeState(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch { return normalizeState(null); } }
let st = null;
const S = () => (st ||= read());
function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* kota */ } }
let ui = null, hooks = null, query = '', stamp = '', timer = 0;

/** Etkin sekmenin öğeleri: {name, src | null, path, file}. src null: dosya henüz açılmadı */
export function listItems(tab, lib = '') {
  const cur = C.currentSource(), own = (doc) => userBlocks(doc).filter((n) => !n.includes('|'));
  if (tab === 'current') return own(cur.doc).map((name) => ({ name, src: cur }));
  if (tab === 'libs') { const src = C.sourceById(lib); return !lib || !src ? [] : own(src.doc).map((name) => ({ name, src })); }
  return (tab === 'recent' ? C.recentBlocks() : C.favBlocks()).map((r) => ({ name: r.name, path: r.path, file: r.file, src: r.path ? C.sourceById(r.path) : cur }))
    .filter((r) => r.path ? !r.src || r.src.doc.blocks.has(r.name) : cur.doc.blocks.has(r.name));
}
const gridItem = (r, tab) => ({
  key: `${r.path || r.src?.id || ''}\n${r.name}`, name: r.name, r, star: tab !== 'favs' && r.src && C.isFav(r.name, r.src), sub: tab !== 'libs' && r.path ? r.file : '',
  title: r.src ? t('{name} — tıkla: yerleştir · sürükle: çizime ya da araç paletine bırak · sağ tık: işlemler', { name: r.name }) : t('{name} — {file} (dosya tıklayınca açılır)', { name: r.name, file: r.file || r.path }),
  preview: r.src ? () => C.blockSvg(r.src.doc, r.name, ui.grid.size()) : null,
});

/** Kaynak kapalıysa önce açar */
async function srcOf(r) {
  if (r.src) return r.src;
  try { const s = await C.openPath(r.path, r.file || undefined); refresh(); return s; } catch (err) { C.say(err.message, true); return null; }
}
const placeOpts = (extra = {}) => { const o = S().opts; return { ...o, ...(o.askScale ? { sx: 1, sy: 1, sz: 1, uniform: true } : {}), ...extra }; };
async function insert(r, extra) {
  const src = await srcOf(r);
  if (!src) return;
  if (C.placeBlock(src, r.name, placeOpts(extra))) { try { H().renderer.canvas.focus(); } catch { /* yok say */ } }
  later();
}
function menu(items, x, y, focus) {
  const it = items[0].r, ed = H().editor, cur = !!it.src?.current, ro = isReviewActive();
  const has = it.src && !cur && C.modelDoc().blocks.has(it.name), fav = it.src && C.isFav(it.name, it.src);
  showMenu(x, y, [
    { label: t('Ekle'), disabled: ro, run: () => insert(it) },
    cur ? { label: t('Seçenekleri sorarak ekle…'), kbd: 'INSERTDLG', disabled: ro, run: () => hooks?.dialog(it.name) } : { label: t('Çizimdeki tanımı bununla değiştir'), disabled: ro || !has, run: () => redefine(it) },
    cur ? null : { label: t('Yalnız tanımı çizime al'), disabled: ro || !it.src || has, run: () => { C.importInto(it.src, 'blocks', [it.name]); later(); } },
    '-',
    cur ? { label: t('Bloğu düzenle'), kbd: 'BEDIT', disabled: ro, run: () => hooks?.edit(it.name) } : null,
    cur ? { label: t('Blok özellikleri…'), disabled: ro, run: () => hooks?.props(it.name) } : null,
    cur ? { label: t('Çizimdeki eklemelerini seç'), run: () => selectAll(ed, it.name) } : null,
    cur ? '-' : null,
    { label: fav ? t('Sık kullanılanlardan çıkar') : t('Sık kullanılanlara ekle'), disabled: !it.src, run: () => { C.toggleFav(it.name, it.src); refresh(); } },
    { label: t('Araç paletine ekle'), disabled: !it.src, run: () => addBlockTools(it.src.doc, [it.name]) },
  ].filter(Boolean), { title: it.name, focus });
}
async function redefine(it) {
  const ok = await H().confirm(t('Bloğu yeniden tanımla'), t('"{name}" bloğunun çizimdeki bütün eklemeleri {file} dosyasındaki tanımla değişecek. (Geri alınabilir.)', { name: it.name, file: it.src.name }), t('Değiştir'));
  if (ok) { C.importInto(it.src, 'blocks', [it.name], { redefine: true }); later(); }
}
function selectAll(ed, name) {
  ed.sel.clear();
  for (const [id, x] of ed.doc.items) { if (x.e.type !== 'INSERT' || x.e.name !== name) continue; const L = ed.doc.layers.get(x.e.layer); if (!L || !(L.off || L.frozen || L.locked)) ed.sel.add(id); }
  ed.selectionChanged?.(); H().renderer?.request?.();
  const u = blockUsage(C.modelDoc()).get(name);
  C.say(tn('{n} ekleme seçildi', ed.sel.size) + (u ? ` · ${t('çizimde toplam {n}', { n: u.model + u.layouts + u.nested })}` : ''));
}

function refresh() {
  if (!ui) return;
  const s = S(), rows = listItems(s.tab, s.lib).filter((r) => searchMatch(r.name, query));
  ui.libs.hidden = s.tab !== 'libs';
  if (s.tab === 'libs') fillLibs();
  const e = hooks?.session?.();
  ui.edit.hidden = !e;
  if (e) ui.edit.firstElementChild.textContent = `${t('Düzenleniyor: {name}', { name: e.name })} · ${tn('{n} nesne', e.n)}`;
  for (const b of ui.tabs.children) b.setAttribute('aria-selected', String(b.dataset.tab === s.tab));
  ui.grid.set(rows.map((r) => gridItem(r, s.tab)));
  ui.status.textContent = tn('{n} blok', rows.length);
  stamp = sign();
}
function fillLibs() {
  const { h } = H(), s = S(), opened = C.openSources(), rec = C.libs().filter((l) => !opened.some((o) => o.id === l.path));
  if (!s.lib && opened.length) s.lib = opened.at(-1).id;
  ui.lib.replaceChildren(h('option', { value: '' }, t('— kitaplık çizimi seçin —')), ...opened.map((o) => h('option', { value: o.id }, o.name)), ...(rec.length ? [h('optgroup', { label: t('Son açılanlar') }, ...rec.map((l) => h('option', { value: l.path, title: l.path }, l.name)))] : []));
  ui.lib.value = C.sourceById(s.lib) && s.lib ? s.lib : '';
}
async function openLib(fn) {
  try { const src = await fn(); if (!src) { fillLibs(); return; } S().lib = src.id; S().tab = 'libs'; save(); } catch (err) { C.say(err.message, true); }
  refresh();
}
const EMPTY = { current: N_('Çizimde blok tanımı yok. BLOCK (B) ile tanımlayın ya da Kitaplıklar sekmesinden alın.'), recent: N_('Yerleştirdiğiniz bloklar burada görünür.'), favs: N_('Bir bloğa sağ tıklayıp "Sık kullanılanlara ekle" deyin.'), libs: N_('Blok kitaplığı olan bir DWG, DXF ya da VCAD çizimi açın; bloklarını doğrudan yerleştirin.') };

function build(el) {
  const { h } = H(), s = S(), ed = () => H().editor;
  injectContentCss();
  ui = { el };
  const btn = (label, title, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', title, onclick: fn }, label);
  ui.search = h('input', { type: 'search', placeholder: t('Blok ara…'), 'aria-label': t('Blok ara…'), value: query, oninput: (e) => { query = e.target.value; refresh(); }, onkeydown: (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); ui.grid.el.focus(); } } });
  ui.view = h('select', { 'aria-label': t('Görünüm'), title: t('Görünüm'), style: 'flex:0 0 auto;width:auto', onchange: (e) => { S().view = e.target.value; save(); ui.grid.setView(e.target.value); } }, ...[['large', t('Büyük')], ['small', t('Küçük')], ['list', t('Liste')]].map(([v, l]) => h('option', { value: v, selected: v === s.view }, l)));
  ui.tabs = h('div', { class: 'cp-tabs', role: 'tablist' }, ...TABS.map(([k, l]) => h('button', { type: 'button', role: 'tab', 'data-tab': k, onclick: () => { S().tab = k; save(); ui.grid.el.scrollTop = 0; refresh(); } }, t(l))));
  ui.lib = h('select', { 'aria-label': t('Kitaplık çizimi'), onchange: (e) => { const v = e.target.value; if (!v) { S().lib = ''; refresh(); return; } openLib(() => C.sourceById(v) || C.openPath(v, C.libs().find((l) => l.path === v)?.name)); } });
  ui.libs = h('div', { class: 'cp-bar' }, ui.lib, btn(t('Çizim aç…'), t('Blokları listelenecek DWG / DXF / VCAD dosyası'), () => openLib(() => C.pickSource()), 'btn small primary'), btn('×', t('Kitaplığı listeden çıkar'), () => { const id = S().lib; if (!id) return; C.closeSource(id); C.dropLib(id); S().lib = ''; save(); refresh(); }));
  ui.edit = h('div', { class: 'cp-edit' }, h('b', {}, ''), btn(t('Kaydet'), 'BSAVE', () => ed().run('bsave'), 'btn small primary'), btn(t('Kapat'), 'BCLOSE', () => ed().run('bclose')));
  ui.status = h('span', { class: 'cp-st', role: 'status' });
  ui.grid = createContentGrid(h, {
    label: t('Bloklar'), view: s.view, clickActivates: true, empty: () => (query ? t('Eşleşen blok yok') : t(EMPTY[S().tab])),
    onActivate: (it) => insert(it.r), onMenu: menu,
    onDrag: (e, [it]) => {
      const r = it.r;
      if (!r.src) { e.preventDefault(); C.say(t('Önce bloğa tıklayarak dosyasını açın'), true); return; }
      beginCanvasDrag(e, { id: 'blk', label: r.name, begin: () => C.placeBlock(r.src, r.name, placeOpts({ pickPoint: true, askScale: false, askRot: false, repeat: false })), tools: () => [blockTool(r.src.doc, r.name)] });
    }, onDragEnd: endCanvasDrag,
  });
  const more = btn('⋯', t('Blok işlemleri'), (e) => { const r = e.currentTarget.getBoundingClientRect(); showMenu(r.left, r.bottom, [
    ['BLOCKDLG', t('Blok tanımla (diyalog)…')], ['INSERTDLG', t('Blok ekle (önizlemeli)…')], ['ATTDEF', t('Öznitelik tanımla…')], ['BATTMAN', t('Öznitelik yöneticisi…')], ['WBLOCK', t('Bloğu / seçimi dosyaya yaz…')], ['PURGEDLG', t('Kullanılmayanları önizleyerek temizle…')], ['AUDIT', t('Çizimi denetle ve onar…')],
  ].map(([kbd, label]) => ({ label, kbd, run: () => ed().run(kbd) })), { focus: e.detail === 0 }); });
  el.classList.add('cp');
  el.replaceChildren(ui.edit, h('div', { class: 'cp-bar' }, ui.search, ui.view, more), ui.tabs, ui.libs, ui.grid.el, ui.status, options());
}
function options() {
  const { h } = H(), o = S().opts;
  const chk = (k, label, title = '') => h('label', { title }, h('input', { type: 'checkbox', checked: o[k], onchange: (e) => { o[k] = e.target.checked; save(); sync(); } }), label);
  const num = (k, label) => h('input', { type: 'text', inputmode: 'decimal', dir: 'ltr', 'aria-label': label, title: label, 'data-opt': k, value: fmtNum(o[k], 6), onchange: (e) => { const v = parseNum(e.target.value); if (Number.isFinite(v) && (v !== 0 || OPT[k] === 0)) o[k] = v; e.target.value = fmtNum(o[k], 6); save(); } });
  const f = { x: num('x', 'X'), y: num('y', 'Y'), sx: num('sx', t('X ölçeği')), sy: num('sy', t('Y ölçeği')), rotDeg: num('rotDeg', t('Açı (°)')) };
  const sync = () => { f.x.disabled = f.y.disabled = o.pickPoint; f.sx.disabled = o.askScale; f.sy.disabled = o.askScale || o.uniform; f.rotDeg.disabled = o.askRot; };
  sync();
  const d = h('details', { class: 'cp-opt', open: S().open }, h('summary', {}, t('Ekleme seçenekleri')),
    h('div', { class: 'cp-g' },
      chk('pickPoint', t('Nokta ekranda')), f.x, f.y,
      chk('askScale', t('Ölçek ekranda')), f.sx, f.sy,
      chk('askRot', t('Açı ekranda')), f.rotDeg, chk('uniform', t('Eşit ölçek')),
      chk('repeat', t('Yinele'), t('Enter / Esc basılana kadar aynı bloğu tekrar tekrar yerleştir')), chk('explode', t('Parçala'), t('Blok tek tek nesneler olarak eklenir'))));
  d.addEventListener('toggle', () => { S().open = !!d.open; save(); });
  return d;
}
const visible = () => !!ui && !ui.el.classList.contains('hidden') && ui.el.isConnected !== false;
export function renderBlocksPalette(el, hk) {
  hooks = hk || hooks;
  if (!ui || ui.el !== el) build(el);
  refresh();
}
/** Blok tablosu değişti mi (BLOCK, geri alma, içe alma…): palet görünürse ve adlar / tanımlar değiştiyse yenilenir */
const sign = () => { const d = C.modelDoc(); let n = 0; for (const [k, b] of d.blocks) if (k[0] !== '*') n = (n * 31 + k.length + (b.entities?.length || 0) * 7) | 0; return `${d.uid}|${d.blocks.size}|${n}|${C.recentBlocks().length ? C.recentBlocks()[0].name : ''}`; };
export function later() {
  if (timer) return;
  timer = setTimeout(() => { timer = 0; if (visible() && sign() !== stamp) refresh(); }, 200);
  timer.unref?.();
}
registerCommitHook(() => later());
const show = () => { const a = H().app; if (a?.showTab) a.showTab('x-blocks'); };
registerCommand(['BLOCKSPALETTE', 'BLOKPALETI', 'BLOKPALETİ'], 'blockspalette');
registerAction('blockspalette', show);
export const _bp = { get ui() { return ui; }, S, refresh, insert, menu };
