// Ü5.3 — Tasarım Merkezi (ADCENTER, Ctrl+2): başka bir çizimin blok, katman, pafta, çizgi tipi, yazı ve ölçü stillerine göz
// atma; çift tık / düğme / sürükleyerek geçerli çizime alma. Kaynak ve kopyalama: contentsrc.js, src/content.js.
import { registerTab, registerCommand, registerAction, registerCommitHook, getHost } from '../ext-api.js';
import { KINDS, contentOf, isDrawingFile, kindNoun } from '../content.js';
import { searchMatch } from '../layertable.js';
import { UNIT_NAMES } from '../palettes.js';
import { createContentGrid, injectContentCss } from '../ui/content-grid.js';
import * as C from './contentsrc.js';
import { beginCanvasDrag, endCanvasDrag, addBlockTools, blockTool } from './palettes.js';
import { showMenu } from './ctxmenu.js';
import { isReviewActive } from './review.js';
import { pickCurrent } from '../props/current.js';
import { t, tn, fmtNum } from '../i18n.js';

const KEY = 'voltcad.designcenter';
const H = () => getHost();
export const SHOWN = KINDS.filter((k) => k.id !== 'xrefs');
let ui = null, src = null, query = '', content = null, folder = [], kind = null, timer = 0, stamp = '';
const readKind = () => { try { const k = JSON.parse(localStorage.getItem(KEY) || 'null')?.kind; return SHOWN.some((x) => x.id === k) ? k : 'blocks'; } catch { return 'blocks'; } };
const saveKind = () => { try { localStorage.setItem(KEY, JSON.stringify({ kind })); } catch { /* kota */ } };
const isCur = () => !!src?.current;

/** Seçilen tanımın kısa açıklaması (durum satırı) */
export function describe(doc, k, name) {
  if (k === 'blocks') { const b = doc.blocks.get(name); return [tn('{n} nesne', b?.entities?.length || 0), b?.units ? t('birim: {u}', { u: UNIT_NAMES[b.units] ?? b.units }) : '', b?.description || ''].filter(Boolean).join(' · '); }
  if (k === 'layers') { const L = doc.layers.get(name); return [String(L?.color || '').toUpperCase(), L?.lt || 'Continuous', L?.lw != null ? `${fmtNum(L.lw / 100, 2)} mm` : '', L?.off ? t('kapalı') : '', L?.frozen ? t('dondurulmuş') : '', L?.locked ? t('kilitli') : ''].filter(Boolean).join(' · '); }
  if (k === 'textStyles') { const s = [...doc.textStyles.values()].find((x) => x.name === name); return [s?.font || s?.fontFile || s?.family || '', s?.fixedHeight || s?.height ? t('yükseklik {h}', { h: fmtNum(s.fixedHeight || s.height, 4) }) : ''].filter(Boolean).join(' · '); }
  if (k === 'ltypes') { const d = doc.ltypes.get(String(name).toUpperCase()) || doc.ltypes.get(name); return String(d?.description || d?.desc || ''); }
  if (k === 'dimStyles') { const s = doc._dimStyles?.tbl?.[name]; return s ? [s.DIMTXT != null ? t('yazı {h}', { h: fmtNum(s.DIMTXT, 4) }) : '', s.DIMSCALE != null ? t('ölçek {v}', { v: fmtNum(s.DIMSCALE, 4) }) : ''].filter(Boolean).join(' · ') : ''; }
  if (k === 'layouts') { const L = (doc.layouts || []).find((x) => x.name === name); return tn('{n} görünüm penceresi', L?.viewports?.length || 0); }
  return '';
}
const LINE = '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5">';
const ICONS = { layouts: `${LINE}<rect x="4" y="2.500" width="12" height="15"/><rect x="6.500" y="5" width="7" height="5"/></svg>`, ltypes: `${LINE}<path d="M1 10h6M9.500 10h1.500M13.500 10h6"/></svg>`, textStyles: `${LINE}<path d="M4 16l6-13 6 13M6.300 11.500h7.400"/></svg>`, dimStyles: `${LINE}<path d="M3 5v10M17 5v10M3 10h14M6 8l-3 2 3 2M14 8l3 2-3 2"/></svg>` };
function previewOf(name) {
  if (kind === 'blocks') return () => C.blockSvg(src.doc, name, ui.grid.size());
  if (kind === 'layers') { const c = src.doc.layers.get(name)?.color; return () => `<svg viewBox="0 0 20 20" width="18" height="18"><rect x="3" y="3" width="14" height="14" rx="2" fill="${/^#[0-9a-f]{6}$/i.test(c) ? c : '#ffffff'}" stroke="currentColor" stroke-opacity=".5"/></svg>`; }
  return () => ICONS[kind] || '';
}

/** Seçilenleri çizime alır (tek geri alma adımı); tek blok yerleştirilir */
export function take(names, { place = kind === 'blocks' && names.length === 1 } = {}) {
  if (!names.length || !src) return 0;
  if (place) { const ok = C.placeBlock(src, names[0]); if (ok) try { H().renderer.canvas.focus(); } catch { /* yok say */ } return ok ? 1 : 0; }
  const n = C.importInto(src, kind, names);
  later();
  return n;
}
function menu(items, x, y, focus) {
  const names = items.map((i) => i.name), one = names.length === 1, ro = isReviewActive(), blocks = kind === 'blocks';
  showMenu(x, y, [
    blocks ? { label: t('Yerleştir'), disabled: ro || !one, run: () => take(names, { place: true }) } : null,
    { label: blocks ? t('Yalnız tanımı çizime al') : t('Çizime ekle'), disabled: ro || (isCur() && kind !== 'layouts'), run: () => take(names, { place: false }) },
    blocks ? { label: t('Çizimdeki tanımı bununla değiştir'), disabled: ro || isCur() || !names.some((n) => C.modelDoc().blocks.has(n)), run: () => redefine(names.filter((n) => C.modelDoc().blocks.has(n))) } : null,
    blocks ? '-' : null,
    blocks ? { label: t('Araç paletine ekle'), run: () => addBlockTools(src.doc, names) } : null,
    blocks ? { label: one && C.isFav(names[0], src) ? t('Sık kullanılanlardan çıkar') : t('Sık kullanılanlara ekle'), run: () => { for (const n of names) if (one || !C.isFav(n, src)) C.toggleFav(n, src); refresh(); } } : null,
    kind === 'layers' && isCur() && one ? { label: t('Geçerli yap'), run: () => { const L = C.modelDoc().layers.get(names[0]); if (L?.frozen) { C.say(t('Dondurulmuş katman geçerli yapılamaz: {name}', { name: names[0] }), true); return; } pickCurrent(H().editor, 'currentLayer', names[0]); H().renderLayers?.(); } } : null,
  ].filter(Boolean), { title: one ? names[0] : tn('{n} tanım', names.length), focus });
}
async function redefine(names) {
  const ok = await H().confirm(t('Bloğu yeniden tanımla'), tn('{n} bloğun çizimdeki bütün eklemeleri {file} dosyasındaki tanımla değişecek. (Geri alınabilir.)', names.length, { file: src.name }), t('Değiştir'));
  if (ok) { C.importInto(src, 'blocks', names, { redefine: true }); later(); }
}

function refresh({ keepScroll = true } = {}) {
  if (!ui) return;
  if (!src || src.current || !C.sourceById(src.id)) src = src && !src.current && C.sourceById(src.id) ? src : C.currentSource();
  content = contentOf(src.doc);
  fillSources();
  for (const b of ui.kinds.children) {
    const k = b.dataset.kind, l = content[k], n = query ? l.filter((x) => searchMatch(x, query)).length : l.length;
    b.setAttribute('aria-selected', String(k === kind)); b.lastElementChild.textContent = ` ${n}`;
  }
  const names = content[kind].filter((n) => searchMatch(n, query));
  ui.grid.setView(kind === 'blocks' ? 'large' : 'list');
  ui.grid.set(names.map((name) => ({ key: name, name, star: kind === 'blocks' && C.isFav(name, src), title: `${name}\n${describe(src.doc, kind, name)}`, preview: previewOf(name) })), { keepScroll });
  stamp = sign();
}
function fillSources() {
  const { h } = H(), opened = C.openSources(), rec = C.libs().filter((l) => !opened.some((o) => o.id === l.path)), extra = C.extraSources().flatMap((x) => x.items || []);
  const grp = (label, l) => (l.length ? [h('optgroup', { label }, ...l)] : []);
  ui.source.replaceChildren(h('option', { value: '' }, t('Geçerli çizim: {name}', { name: C.currentSource().name })),
    ...grp(t('Açık kaynaklar'), opened.map((o) => h('option', { value: o.id, title: o.path || o.name }, o.name))),
    ...grp(t('Klasör'), folder.map((f, i) => h('option', { value: `dir:${i}`, title: f.rel }, f.rel))),
    ...grp(t('Ağ ve öteki kaynaklar'), extra.map((x, i) => h('option', { value: `ext:${i}` }, x.name))),
    ...grp(t('Geçmiş'), rec.map((l) => h('option', { value: `lib:${l.path}`, title: l.path }, l.name))));
  ui.source.value = src.current ? '' : src.id;
  ui.close.disabled = !!src.current;
}
/** Kaynağı değiştirir; açılamazsa eskisi kalır */
export async function openSource(fn) {
  try { const s = await fn(); if (s) { src = s; refresh({ keepScroll: false }); return s; } } catch (err) { C.say(err.message, true); }
  if (ui) fillSources();
  return null;
}
function choose(v) {
  if (!v) { src = C.currentSource(); refresh({ keepScroll: false }); return; }
  if (v.startsWith('dir:')) { const f = folder[+v.slice(4)]; openSource(async () => C.openData(f.name, await f.file.arrayBuffer())); return; }
  if (v.startsWith('ext:')) { openSource(C.extraSources().flatMap((x) => x.items || [])[+v.slice(4)].open); return; }
  if (v.startsWith('lib:')) { const p = v.slice(4); openSource(() => C.openPath(p, C.libs().find((l) => l.path === p)?.name)); return; }
  openSource(() => C.sourceById(v));
}
async function openFolder() {
  const l = await C.pickFolder();
  if (!l.length) { C.say(t('Klasörde DWG, DXF ya da VCAD çizimi yok'), true); return; }
  folder = l; fillSources();
  C.say(tn('Klasörde {n} çizim bulundu; listeden seçin.', l.length));
  ui.source.focus();
}
function build(el) {
  const { h } = H();
  kind ||= readKind();
  injectContentCss();
  ui = { el };
  const btn = (label, title, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', title, 'aria-label': title, onclick: fn }, label);
  ui.source = h('select', { 'aria-label': t('Kaynak çizim'), onchange: (e) => choose(e.target.value) });
  ui.close = btn('×', t('Kaynağı kapat'), () => { if (!src || src.current) return; C.closeSource(src.id); src = null; refresh({ keepScroll: false }); });
  ui.search = h('input', { type: 'search', placeholder: t('İçerikte ara…'), 'aria-label': t('İçerikte ara…'), value: query, oninput: (e) => { query = e.target.value; refresh(); }, onkeydown: (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); ui.grid.el.focus(); } } });
  ui.kinds = h('div', { class: 'cp-tabs', role: 'tablist', 'aria-label': t('İçerik türü') }, ...SHOWN.map((k) => h('button', { type: 'button', role: 'tab', 'data-kind': k.id, onclick: () => { kind = k.id; saveKind(); refresh({ keepScroll: false }); } }, t(k.label), h('span', { class: 'cg-s' }))));
  ui.status = h('div', { class: 'cp-st', role: 'status' });
  ui.add = btn(t('Çizime ekle'), t('Seçilen tanımları geçerli çizime kopyalar'), () => take(ui.grid.selected().map((i) => i.name), { place: false }), 'btn small primary');
  ui.place = btn(t('Yerleştir'), t('Seçilen bloğu çizime yerleştirir'), () => take(ui.grid.selected().map((i) => i.name), { place: true }));
  ui.grid = createContentGrid(h, {
    label: t('Tasarım Merkezi'), multi: true, empty: () => (query ? t('Eşleşen tanım yok') : t('Bu çizimde {kind} yok', { kind: kindNoun(kind).toLocaleLowerCase(document.documentElement?.lang || 'tr') })),
    onActivate: (it) => take([it.name]), onMenu: menu,
    onSelect: (l) => {
      ui.status.textContent = l.length === 1 ? [l[0].name, describe(src.doc, kind, l[0].name)].filter(Boolean).join(' · ') : l.length ? tn('{n} seçili', l.length) : tn('{n} tanım', content[kind].length);
      ui.add.disabled = !l.length || (isCur() && kind !== 'layouts'); ui.place.disabled = l.length !== 1; ui.place.hidden = kind !== 'blocks';
    },
    onDrag: (e, l) => {
      const names = l.map((x) => x.name), from = src, k = kind, one = k === 'blocks' && names.length === 1;
      beginCanvasDrag(e, { id: 'dc', label: names.length === 1 ? names[0] : tn('{n} tanım', names.length),
        ...(one ? { begin: () => C.placeBlock(from, names[0]) } : { drop: () => { C.importInto(from, k, names); later(); } }),
        ...(k === 'blocks' ? { tools: () => names.map((n) => blockTool(from.doc, n)) } : {}) });
    }, onDragEnd: endCanvasDrag,
  });
  const files = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  if (!el._dcDrop) {
    el._dcDrop = true; // dosya palete bırakılınca geçerli çizim yerine kaynak olarak açılır
    el.addEventListener('dragover', (e) => { if (files(e)) { e.preventDefault(); e.stopPropagation(); el.classList.add('drop'); } });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop'); });
    el.addEventListener('drop', (e) => { if (!files(e)) return; e.preventDefault(); e.stopPropagation(); el.classList.remove('drop'); const f = [...e.dataTransfer.files].find((x) => isDrawingFile(x.name)); if (f) openSource(async () => C.openData(f.name, await f.arrayBuffer())); else C.say(t('DWG, DXF ya da VCAD dosyası bırakın'), true); });
  }
  el.classList.add('cp');
  el.replaceChildren(h('div', { class: 'cp-bar' }, ui.source, ui.close),
    h('div', { class: 'cp-bar' }, btn(t('Çizim aç…'), t('İçeriğine göz atılacak DWG / DXF / VCAD dosyası'), () => openSource(() => C.pickSource()), 'btn small primary'), btn(t('Klasör…'), t('Bir klasördeki çizimleri listeler'), openFolder), ui.search),
    ui.kinds, ui.grid.el, ui.status, h('div', { class: 'cp-bar' }, ui.add, ui.place));
}
function render(el) { if (!ui || ui.el !== el) build(el); refresh(); }
const sign = () => { const d = src.doc; return [d.uid, d.blocks.size, d.layers.size, d.ltypes.size, d.textStyles.size, (d.layouts || []).length].join(); };
function later() {
  if (timer) return;
  timer = setTimeout(() => { timer = 0; if (ui && !ui.el.classList.contains('hidden') && src?.current && (src.doc !== C.modelDoc() || sign() !== stamp)) refresh(); }, 250);
  timer.unref?.();
}
registerTab({ key: 'dc', label: t('Tasarım Merkezi'), render });
registerCommitHook(() => later());
registerCommand(['ADCENTER', 'TASARIMMERKEZI', 'TASARIMMERKEZİ'], 'adcenter');
registerAction('adcenter', () => H()?.app?.showTab?.('x-dc'));
export const _dc = { get ui() { return ui; }, get src() { return src; }, setKind(k) { kind = k; refresh(); }, refresh, menu, choose };
