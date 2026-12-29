// Ü3.6 — Özellikler paleti (PROPERTIES, Ctrl+1): AutoCAD kategorileri, tür listesi, *FARKLI*, düzenlenebilir geometri.
// Saf mantık: src/props/{common,registry,model}.js · denetimler: src/props/ui.js · belge: docs/features/ozellikler.md
import { registerSysvar, registerPropsPalette, registerXdataField, registerDxfFinalizer, registerDxfHeaderHook, registry, propsSections, getHost } from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { propsModel, applyField } from '../props/model.js';
import { editorCtx } from '../props/registry.js';
import { fieldControl, numText, unitText, VARIES } from '../props/ui.js';
import { unitsOf, areaText, UNIT_NAMES } from '../units.js';
import { colorText, colorOk, currentVar, parseTrans, transOk, lwFromCel, celFromLw, LW_OPTIONS, BYLAYER, BYBLOCK, CURRENT_DEFAULTS } from '../props/common.js';
import '../props/annotprops.js'; // R6: çoklu kılavuz, kılavuz, çoklu çizgi, maske alanları
import { celFinalize, currentHeaderVars } from '../props/dxfcel.js';
import { pickCurrent } from '../props/current.js';
import { SYSVARS, toNumber } from '../sysvars.js';
import { LW_TABLE } from '../geometry.js';

// ------------------------------------------------------------------ geçerli özellikler: CELTYPE, CELTSCALE, CELWEIGHT, CETRANSPARENCY
const cel = (k, spec) => registerSysvar(k, {
  scope: 'drawing', perDoc: true, default: CURRENT_DEFAULTS[k], ...spec,
  get: (c) => { const d = c?.doc; return d && typeof d === 'object' ? currentVar(d, k) : undefined; },
  set: (v, c) => { const d = c?.doc; if (d && typeof d === 'object') { d.header = d.header || {}; d.header[k] = v; } },
});
cel('CELTYPE', { type: 'string', desc: t('Yeni nesnelerin çizgi tipi'), normalize: (v) => {
  const s = String(v ?? '').trim().toUpperCase(), d = getHost()?.modelDoc;
  if (!s || (d && ![BYLAYER, BYBLOCK, 'CONTINUOUS'].includes(s) && !d.ltypes.has(s))) throw new Error(t('Çizgi tipi yüklü değil: {lt}', { lt: s }));
  if (s.includes('|')) throw new Error(t('Dış referansın çizgi tipi geçerli yapılamaz: {lt}', { lt: s }));
  return s;
} });
cel('CELTSCALE', { type: 'real', desc: t('Yeni nesnelerin çizgi tipi ölçeği'), normalize: (v) => { const n = toNumber(v); if (!(n > 0 && Number.isFinite(n))) throw new Error(t('CELTSCALE sıfırdan büyük olmalı')); return n; } });
cel('CELWEIGHT', { type: 'int', desc: t('Yeni nesnelerin çizgi kalınlığı (mm/100; -1 ByLayer, -2 ByBlock, -3 varsayılan)'), normalize: (v) => { const n = toNumber(v); if (![-1, -2, -3, ...LW_TABLE].includes(n)) throw new Error(t('CELWEIGHT: -1, -2, -3 ya da {list}', { list: LW_TABLE.join(', ') })); return n; } });
cel('CETRANSPARENCY', { type: 'string', desc: t('Yeni nesnelerin saydamlığı (ByLayer, ByBlock ya da 0–90)'), normalize: (v) => { const p = parseTrans(v); if (p == null) throw new Error(t('CETRANSPARENCY: ByLayer, ByBlock ya da 0–90')); return String(p); } });
registerDxfFinalizer(celFinalize);
registerDxfHeaderHook(currentHeaderVars);
// Nesne saydamlığı DXF'te VOLTCAD XDATA'sıyla gidip gelir (440'a ek olarak: eski VoltCAD dosyaları)
registerXdataField({
  key: 'transp', label: t('Saydamlık'),
  get: (e) => (e.transparencyType === 3 && e.transparency < 255 ? String(e.transparency) : e.transparencyType === 1 ? 'B' : ''),
  set: (e, v) => {
    if (e.transparencyType) return; // r6: kaydın kendi 440 değeri günceldir; XDATA yalnız 440 yazılmamış eski dosya için
    if (v === 'B') { e.transparencyType = 1; e.transparency = 0; return; }
    const n = Number(v);
    if (Number.isInteger(n) && n >= 0 && n <= 255) { e.transparencyType = 3; e.transparency = n; }
  },
});

// ------------------------------------------------------------------ palet durumu
const PREF_KEY = 'voltcad.props';
const pal = { type: null, vi: 0, key: '', closed: new Set(), focus: undefined, doc: null };
try { const o = JSON.parse(globalThis.localStorage?.getItem(PREF_KEY) || '{}'); for (const k of Array.isArray(o.closed) ? o.closed : []) pal.closed.add(String(k)); } catch { /* yok say */ }
const savePrefs = () => { try { globalThis.localStorage?.setItem(PREF_KEY, JSON.stringify({ closed: [...pal.closed] })); } catch { /* yok say */ } };
const selKey = (ids) => `${ids.length}:${ids.slice(0, 50).join(',')}:${ids.at(-1) ?? ''}`;

/** Salt okunur değerin metni (alanda birim) */
function roText(H, def, f) {
  if (f.varies) return VARIES();
  if (f.none) return '—';
  const v = f.value;
  if (def.kind === 'bool') return v ? t('Evet') : t('Hayır');
  if (def.kind === 'color') return colorText(v);
  if (def.kind === 'enum' || def.kind === 'lw') return (def.opts?.(null, null) || []).find(([k]) => k === v)?.[1] ?? String(v);
  if (typeof v !== 'number') return String(v ?? '');
  if (def.unit === 'V') { const u = H.editor.unitName(); return numText(v) + (u ? ` ${u}³` : ''); }
  return def.unit === 'A' ? areaText(H.editor.doc, v) : unitText(def, v, H.editor.doc);
}
const labelOf = (def) => (def.unit === 'deg' && unitsOf(getHost()?.editor?.doc).aunits === 0 ? `${def.label} (°)` : def.label);

function category(h, key, title, rows) {
  const d = h('details', { class: 'props-cat', open: !pal.closed.has(key) }, h('summary', { class: 'section-title' }, title), h('div', { class: 'prop-grid' }, ...rows.flat()));
  d.addEventListener('toggle', () => { if (d.open) pal.closed.delete(key); else pal.closed.add(key); savePrefs(); });
  return d;
}
const row = (h, label, el) => [h('label', { title: label }, label), el];

/** Köşe gezgini: ◀ [n] ▶ / toplam */
function navControl(H, def, f, ent, redraw) {
  const { h } = H, n = def.count(ent);
  const go = (i) => { pal.vi = ((i % n) + n) % n; redraw(); };
  const inp = h('input', { type: 'text', inputmode: 'numeric', 'data-key': def.key, 'aria-label': def.label, value: String(f.value), onchange: () => { const v = parseInt(inp.value, 10); if (v >= 1 && v <= n) go(v - 1); else redraw(); } });
  const step = (d, sign, label) => h('button', { type: 'button', class: 'btn small', 'aria-label': label, onclick: () => go(pal.vi + d) }, sign);
  return h('div', { class: 'row props-nav' }, step(-1, '◀', t('Önceki köşe')), inp, step(1, '▶', t('Sonraki köşe')), h('span', { class: 'muted' }, `/ ${n}`));
}

/**
 * Çizim boyutu metni. Büyük çizimde sınır hesabı (200 bin nesnede ~200 ms) her düzenlemede ve her Esc'te yapılmaz:
 * çizim değişmediyse son sonuç, değiştiyse o an eski değer görünür ve düzenleme durunca (400 ms) yenilenir.
 */
const SIZE_LAZY = 20000, sizes = new WeakMap(); // belge → {key, text, timer}
const textOf = (ext, fmt) => (ext ? `${fmt(ext[2] - ext[0], 1)} × ${fmt(ext[3] - ext[1], 1)}` : null);
function sizeKey(doc) {
  let s = `${doc.grid?.ver}|${doc.items.size}|${doc.layers.walk ? [...doc.layers.walk].join() : ''}|${JSON.stringify(doc.annoscale ?? null)}|`;
  for (const [n, L] of doc.layers) if (L.off || L.frozen) s += `${n}\u0001`;
  return s;
}
export function sizeText(doc, fmt) {
  if (doc.items.size < SIZE_LAZY) return textOf(doc.extents(), fmt);
  const key = sizeKey(doc), c = sizes.get(doc);
  if (c && c.grid === doc.grid && c.key === key) return c.text;
  if (!c || c.grid !== doc.grid) { sizes.set(doc, { grid: doc.grid, key, text: textOf(doc.extents(), fmt), timer: 0 }); return sizes.get(doc).text; } // yeni açılan çizim
  clearTimeout(c.timer);
  c.timer = setTimeout(() => {
    const was = c.text;
    Object.assign(c, { key: sizeKey(doc), text: textOf(doc.extents(), fmt) });
    const H = getHost();
    if (c.text === was || H?.editor.doc !== doc || H.editor.sel.size) return;
    const el = H.$('#tab-props')?.querySelector('[data-size]');
    if (el && c.text != null) el.textContent = c.text; else renderPalette(H.$('#tab-props'));
  }, 400);
  return c.text;
}

const UNITS = [[4, 'mm'], [5, 'cm'], [6, 'm'], [1, t('inç')], [0, t('birimsiz')]];
/** Seçim yokken: yeni nesnelerin özellikleri + görünüm + çizim bilgisi (AutoCAD: "Seçim yok") */
function emptyPanel(H, redraw) {
  const { h, editor: ed, app, renderer: r } = H, doc = ed.doc, model = H.modelDoc;
  const bad = (label) => { H.toast(t('Geçersiz değer: {label}', { label }), true); redraw(); };
  const ctl = (def, value, set) => row(h, def.label, fieldControl(H, def, { value }, { doc, onBad: (quiet) => (quiet === true ? redraw() : bad(def.label)), onChange: (v) => {
    if (def.valid && !def.valid(v)) { bad(def.label); return; }
    try { set(v); } catch (err) { H.toast(err.message, true); }
    redraw();
  } }));
  const sv = (k) => (v) => { SYSVARS.set(k, v, { ctx: { doc: model, editor: ed, app }, source: k === 'INSUNITS' ? 'units' : 'setvar' }); model.dirty = true; };
  const general = [
    ctl({ key: 'c-color', label: t('Renk'), kind: 'color', valid: colorOk }, ed.currentColor, (v) => { pickCurrent(ed, 'currentColor', v); }),
    ctl({ key: 'c-layer', label: t('Katman'), kind: 'layer' }, ed.currentLayer, (v) => { if (doc.layers.get(v)?.frozen) throw new Error(t('Dondurulmuş katman geçerli yapılamaz.')); pickCurrent(ed, 'currentLayer', v); H.renderLayers?.(); }),
    ctl({ key: 'c-ltype', label: t('Çizgi tipi'), kind: 'ltype' }, String(currentVar(model, 'CELTYPE')).toUpperCase(), sv('CELTYPE')),
    ctl({ key: 'c-ltscale', label: t('Çizgi tipi ölçeği'), kind: 'num', valid: (v) => v > 0 }, +currentVar(model, 'CELTSCALE'), sv('CELTSCALE')),
    ctl({ key: 'c-lw', label: t('Çizgi kalınlığı'), kind: 'lw', opts: LW_OPTIONS }, lwFromCel(+currentVar(model, 'CELWEIGHT')), (v) => sv('CELWEIGHT')(celFromLw(v))),
    ctl({ key: 'c-transp', label: t('Saydamlık'), kind: 'transp', valid: transOk }, parseTrans(currentVar(model, 'CETRANSPARENCY')) ?? BYLAYER, sv('CETRANSPARENCY')),
    ctl({ key: 'c-height', label: t('Yazı yüksekliği'), kind: 'num', valid: (v) => v > 0 }, app.textHeight || ed.defaultTextHeight(), (v) => { const d = app.doc || doc; if (app.textHeight !== v && d) d.dirty = true; app.textHeight = v; }),
  ];
  const ro = (label, v) => row(h, label, h('div', { class: 'ro' }, v));
  const v = r.view, c = ed.ucs ? ed.toU([v.cx, v.cy]) : [v.cx, v.cy];
  const view = [ro(t('Merkez X'), numText(c[0])), ro(t('Merkez Y'), numText(c[1])), ro(t('Yükseklik'), numText(r.H / v.s)), ro(t('Genişlik'), numText(r.W / v.s))];
  const units = UNITS.some(([k]) => k === doc.units) ? UNITS : [...UNITS, [doc.units, UNIT_NAMES[doc.units] || String(doc.units)]];
  const unit = h('select', { 'data-key': 'c-unit', 'aria-label': t('Birim'), onchange: () => { sv('INSUNITS')(units[unit.selectedIndex][0]); H.toast(t('Ölçüm birimi: {unit}', { unit: UNIT_NAMES[doc.units] ?? '' })); redraw(); } },
    ...units.map(([k, l]) => h('option', { selected: doc.units === k }, l)));
  const drawing = [row(h, t('Dosya'), h('div', { class: 'ro', 'data-file': '1' }, app.fileName || '—')), ro(t('Nesne'), H.fmt(doc.items.size, 0)), row(h, t('Birim'), unit)];
  const size = sizeText(doc, H.fmt);
  if (size != null) drawing.push(row(h, t('Boyut'), h('div', { class: 'ro', 'data-size': '1' }, size)));
  return [category(h, 'general', t('Genel'), general), category(h, 'view', t('Görünüm'), view), category(h, 'drawing', t('Çizim'), drawing), ...propsSections({ doc, ids: [], ents: [], h, refresh: redraw })];
}

function selectionPanel(H, ids, redraw) {
  const { h, editor: ed } = H, doc = ed.doc, ctx = editorCtx(ed, pal.vi);
  const ents = ids.map((id) => doc.items.get(id).e);
  const m = propsModel(ents, ctx, pal.type), sample = m.ents[0];
  pal.type = m.type;
  const apply = (def, v) => {
    const r = applyField(doc, ids, def, v, ctx, m.type);
    if (r.error) H.toast(r.error, true);
    else if (r.locked) H.toast(tn('{n} nesne kilitli katmanda: değiştirilmedi', r.locked), true);
    redraw();
  };
  const cats = m.cats.map((c) => category(h, c.key, c.label, c.fields.map((f) => {
    const d = f.def;
    if (d.kind === 'nav') return row(h, d.label, navControl(H, d, f, sample, redraw));
    if (f.ro) return row(h, labelOf(d), h('div', { class: 'ro', 'data-key': d.key }, roText(H, d, f)));
    return row(h, labelOf(d), fieldControl(H, d, f, { doc, sample, ctx, onChange: (v) => apply(d, v), onBad: (quiet) => { if (quiet !== true) H.toast(t('Geçersiz değer: {label}', { label: d.label }), true); redraw(); } }));
  })));
  cats.splice(1, 0, ...propsSections({ doc, ids, ents, h, refresh: redraw })); // ör. "Ek açıklama" — Genel'den hemen sonra
  const isArray = ents.length === 1 && sample.type === 'INSERT' && ((sample.rowCount || 1) > 1 || (sample.columnCount || 1) > 1);
  const btn = (label, run, title = null, cls = '') => h('button', { type: 'button', class: 'btn small ' + cls, title, onclick: run }, label);
  const foot = h('div', { class: 'row', style: 'margin-top:14px;flex-wrap:wrap' },
    btn(t('Seçime yakınlaş'), () => { const b = H.app.selBox?.(); if (b) H.renderer.zoomBox(b, 0.3); }),
    isArray && registry.commands.ARRAYEDIT ? btn(t('Diziyi düzenle…'), () => ed.run('ARRAYEDIT')) : null,
    btn(t('Alta'), () => H.app.drawOrder('back'), t('Çizim sırası: en alta gönder')), btn(t('Üste'), () => H.app.drawOrder('front'), t('Çizim sırası: en üste getir')),
    btn(t('Sil'), () => ed.run('erase'), null, 'danger'));
  return { m, nodes: [...cats, foot] };
}

/** Odakta yazılmış ama uygulanmamış metin var mı */
const dirty = (el) => (el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA') && el.value !== el.defaultValue;
const byKey = (box, key) => [...box.querySelectorAll('[data-key]')].find((x) => x.dataset.key === key) || null;

export function renderPalette(box, force = false) {
  const H = getHost();
  if (!H || !box) return;
  const { h, editor: ed } = H, ids = [...ed.sel].filter((id) => ed.doc.items.has(id));
  const key = selKey(ids), act = document.activeElement, inside = box.contains(act);
  if (key !== pal.key || pal.doc !== ed.doc) { pal.key = key; pal.doc = ed.doc; pal.type = null; pal.vi = 0; } else if (!force && inside && dirty(act)) return; // kullanıcı yazarken yeniden kurma
  const focusKey = pal.focus ?? (inside ? act.dataset?.key : null), top = box.scrollTop;
  pal.focus = undefined;
  const redraw = () => renderPalette(box, true);
  bindKeys(box);
  let nodes, options = [[null, t('Seçim yok')]];
  if (!ids.length) nodes = emptyPanel(H, redraw);
  else {
    const r = selectionPanel(H, ids, redraw), T = r.m.types;
    nodes = r.nodes;
    options = T.length === 1 ? [[null, ids.length === 1 ? r.m.title : `${T[0].label} (${ids.length})`]] : [[null, r.m.title], ...T.map((x) => [x.type, `${x.label} (${x.count})`])];
  }
  const sel = h('select', { 'data-key': '_type', 'aria-label': t('Nesne türü'), disabled: options.length < 2, onchange: () => { pal.type = options[sel.selectedIndex][0]; pal.vi = 0; redraw(); } }, ...options.map(([k, l]) => h('option', { selected: k === pal.type }, l)));
  const tool = (label, cmd, title) => h('button', { type: 'button', class: 'btn small', title, onclick: () => ed.run(cmd) }, label);
  box.replaceChildren(h('div', { class: 'layer-tools props-head' }, sel, tool(t('Hızlı seç'), 'QSELECT', t('Hızlı seçim (QSELECT)')), ids.length ? tool(t('Benzer'), 'SELECTSIMILAR', t('Benzerini seç (SELECTSIMILAR)')) : null), ...nodes);
  box.scrollTop = top;
  if (focusKey) { const el = byKey(box, focusKey); el?.focus?.({ preventScroll: true }); el?.select?.(); }
}
registerPropsPalette((box) => renderPalette(box));

let bound = null;
/** Enter uygular ve alanda kalır; Tab uygular ve sıradaki alana geçer (yeniden çizim odağı bozmaz); Esc yazılanı bırakır */
function bindKeys(box) {
  if (bound === box) return;
  bound = box;
  const FIELD = /^(INPUT|SELECT|TEXTAREA)$/;
  box.addEventListener('keydown', (e) => {
    const el = e.target;
    if (!FIELD.test(el.tagName) || !el.dataset.key) return;
    if (e.key === 'Escape') { if (dirty(el)) el.value = el.defaultValue; e.preventDefault(); e.stopPropagation(); getHost()?.editor.canvas.focus(); return; }
    const enter = e.key === 'Enter' && el.tagName === 'INPUT', tab = e.key === 'Tab' && !e.ctrlKey && !e.altKey;
    if (!enter && !tab) return;
    let next = el.dataset.key;
    if (tab) {
      const list = [...box.querySelectorAll('[data-key]')].filter((x) => FIELD.test(x.tagName) && !x.disabled && x.offsetParent), n = list[list.indexOf(el) + (e.shiftKey ? -1 : 1)];
      if (!n) return; // paletten çıkış: tarayıcının kendi sırası
      next = n.dataset.key;
    }
    e.preventDefault();
    if (dirty(el)) { pal.focus = next; el.blur(); if (pal.focus === undefined) return; } // blur → change → yeniden çizim odağı verdi
    pal.focus = undefined;
    const to = byKey(box, next);
    to?.focus(); to?.select?.();
  });
}

// PROPERTIES: cmdwrap.js · PROPERTIESCLOSE, Ctrl+1 ve OPMSTATE: dock.js (palet görünürlüğünün tek sahibi pencere yöneticisi)
