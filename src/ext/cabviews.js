// Pano 2B/3B görünüşleri (P9/P10) + NC delik/kesim DXF'i (P8) — arayüz ve kayıtlar (Dalga 3D "cabviews").
// Hesap: src/cabinet/views.js, src/cabinet/ncdxf.js (DOM'suz, tests/cabviews.test.js) · Pano yerleşimi: src/cabinet.js (salt okuma)
// Belge: docs/features/cabviews.md
//
// Komutlar (PANOGORUNUS adı ön görünüş bloğu için src/ext/cabinet.js'te kullanıldığından çoklu görünüş ayrı addadır):
//   CABINETVIEWS, PANOGORUNUSLER, PANOGÖRÜNÜŞLER, PGV   ön + yan + üst + kapı görünüşleri, ölçülü (ISO 5456-2 1./3. açı)
//   CABINET3D, PANO3B, PANO3D                          VSOLID kutularla 3B pano (kernel3d) ya da 3B önizleme (registerView3dProvider)
//   NCDXF, DELIKDXF, PANONC                            plaka ve kapı delik / kesim DXF'i (NC-KESIM, NC-DELIK-Ø); G-code ÜRETİLMEZ
// Kalıcılık: ayarlar, elle delikler ve 3B önizleme listesi proje eklenti verisinde (extData('cabviews') → .vcad).
// Çizime eklenen nesnelerde panonun adı: görünüşler e.cabview, katılar e.cab3b ("pano|tür|anahtar"), NC çizimi e.cabnc —
// .vcad'de nesnenin içinde, DXF'te VOLTCAD XDATA alanlarında (cabview, cab3b, cabnc); yeniden yerleştirmede eskiler
// aynı geri alma adımında silinir.
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerXdataField, registerView3dProvider, extData, extPart, getHost,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { LAYER_COLORS } from '../cabinet.js';
import {
  CABVIEWS_SCHEMA, VIEW_LAYERS, VIEW_LAYER_COLORS, normalizeViewSettings, cabinetViews, viewModel, cabinet3dBoxes, boxMesh,
  boxTriangles, boxSummary, viewSummary,
} from '../cabinet/views.js';
import { NC_LAYERS, NC_REFS, normalizeNcSettings, ncModel, ncEntities, ncLayers, writeNcDxf, drillLayer } from '../cabinet/ncdxf.js';
import { analyzeFor } from './cabinet.js';
import { lookup as catLookup } from './catalog.js';
import { makeSolidEntity } from '../kernel3d/api.js';
import { linePath, newId } from '../editor.js';
import { t, tOut, tc, numLocale } from '../i18n.js';
import { dict } from '../safeobj.js'; // Ü7 O-1

const KEY = 'cabviews';
let fallback = null;
let curName = null;
let pending = null; // yerleştirme aracı için {kind, pn, opts}

// ---------------- durum ----------------
/** Normalleştirilmiş değerleri var olan nesneye yazar (kimlik korunur); nesne yoksa yenisini döndürür */
function inPlace(cur, norm) {
  if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return norm;
  for (const k of Object.keys(cur)) if (!(k in norm)) delete cur[k];
  return Object.assign(cur, norm);
}
function store() {
  const H = getHost();
  const init = () => ({ schema: CABVIEWS_SCHEMA, view: {}, nc: {}, solid: {}, panels: dict(), preview: [] });
  const s = H?.project?.() ? extData(KEY, init()) : (fallback ||= init());
  s.panels = dict(s.panels && typeof s.panels === 'object' ? s.panels : null); // Ü7 O-1: pano adı anahtarları prototipsiz
  if (!Array.isArray(s.preview)) s.preview = [];
  // Yerinde normalleştir: iletişim kutusu denetimleri s.view / s.nc nesnesine bağlıdır; nesneyi değiştirmek düzenlemeleri koparır
  s.view = inPlace(s.view, normalizeViewSettings(s.view));
  s.nc = inPlace(s.nc, normalizeNcSettings(s.nc));
  if (!s.solid || typeof s.solid !== 'object') s.solid = {};
  return s;
}
registerExtBlank(KEY, store);
/** Panonun elle delik / kesim durumu {holes:[{face,x,y,d}], cuts:[{face,x,y,w,h,r}]} */
export function panelState(pn, create = true) {
  if (!pn?.name) return null;
  const s = store();
  let st = s.panels[pn.name];
  if (!st) { if (!create) return null; st = s.panels[pn.name] = extPart({ holes: [], cuts: [] }); }
  if (!Array.isArray(st.holes)) st.holes = [];
  if (!Array.isArray(st.cuts)) st.cuts = [];
  return st;
}
const panelList = () => getHost()?.project?.()?.list || [];
const modelDoc = () => getHost()?.modelDoc || getHost()?.doc || null;
const lookup = (id) => { try { return catLookup(id) || null; } catch { return null; } };
const kOf = () => { const u = +getHost()?.unitMm?.(); return u > 0 ? 1 / u : 1; };
function curPanel() {
  const list = panelList();
  let pn = list.find((p) => p.name === curName) || null;
  if (!pn && list.length) { const cur = getHost().project().cur; pn = list[cur] || list[0]; }
  curName = pn?.name || null;
  return pn;
}
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };
const fmt = (v, d = 1) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));

function ensureLayers(doc, list) {
  for (const [name, color] of list) if (name && !doc.layers.has(name)) doc.addLayer(name, color || '#ffffff');
}
const viewLayerList = () => Object.entries(VIEW_LAYERS).map(([k, n]) => [n, LAYER_COLORS[k] || VIEW_LAYER_COLORS[k] || '#ffffff']);
const NC_HEX = { [NC_LAYERS.part]: '#808080', [NC_LAYERS.cut]: '#ff0000', [NC_LAYERS.info]: '#00ff00' };

/** Belgedeki nesne kimlikleri (alan = değer) */
function idsWhere(doc, field, test) {
  const out = [];
  for (const id of doc?.order || []) { const e = doc.items.get(id)?.e; if (e && typeof e[field] === 'string' && test(e[field])) out.push(id); }
  return out;
}
/** Eskileri silip yenileri ekleyen tek geri alma adımı */
function replaceIn(doc, label, oldIds, ents) {
  const changes = [
    ...oldIds.map((id) => ({ id, before: structuredClone(doc.items.get(id).e), after: null })),
    ...ents.map((e) => ({ id: newId(), before: null, after: e })),
  ];
  const ids = changes.filter((c) => c.after).map((c) => c.id);
  if (changes.length) doc.commit(label, changes);
  return ids;
}

// ---------------- hesaplar (test edilebilir) ----------------
/** Panonun görünüşleri (çizim birimi k, nokta at) */
export function viewsFor(pn, { at = [0, 0], k = kOf(), settings = store().view } = {}) {
  const A = analyzeFor(pn);
  return { A, ...cabinetViews(A, { k, at, lookup, settings, panel: pn.name }) };
}
/** Görünüşleri çizime yerleştirir (aynı panonun eski görünüşleri silinir; tek geri alma adımı) */
export function placeViews(doc, pn, at = [0, 0], opts = {}) {
  const V = viewsFor(pn, { at, ...opts });
  ensureLayers(doc, viewLayerList());
  const old = idsWhere(doc, 'cabview', (v) => v === pn.name);
  const ids = replaceIn(doc, t('Pano görünüşleri: {name}', { name: pn.name }), old, V.entities);
  return { ids, removed: old.length, V };
}

/** 3B kutular (çizim birimi; origin [x, y, z]) */
export function boxesFor(pn, { origin = [0, 0, 0], k = kOf(), settings = store().view } = {}) {
  const s = normalizeViewSettings(settings);
  const A = analyzeFor(pn);
  const VM = viewModel(A, { lookup, plateT: s.plateT });
  return { A, VM, boxes: cabinet3dBoxes(VM, { k, origin, shell: s.shell, shellT: s.shellT, door3d: s.door3d }) };
}
/** VSOLID kutularını çizime ekler (aynı panonun eski katıları silinir; tek geri alma adımı) */
export function placeSolids(doc, pn, at = [0, 0], opts = {}) {
  const R = boxesFor(pn, { origin: [at[0], at[1], at[2] || 0], ...opts });
  ensureLayers(doc, viewLayerList());
  const ents = R.boxes.map((b) => {
    const e = makeSolidEntity(boxMesh(b), { layer: b.layer, colorIndex: 256 }, { op: 'import', operands: [], params: { source: 'cabviews', kind: b.kind } });
    e.cab3b = `${pn.name}|${b.kind}|${b.key}`;
    return e;
  });
  const old = idsWhere(doc, 'cab3b', (v) => v.split('|')[0] === pn.name);
  const ids = replaceIn(doc, t('Pano 3B: {name}', { name: pn.name }), old, ents);
  return { ids, removed: old.length, ...R };
}

/** NC modeli (panonun elle delikleriyle) */
export function ncFor(pn, { settings = store().nc } = {}) {
  const A = analyzeFor(pn);
  const VM = viewModel(A, { lookup, plateT: store().view.plateT });
  const st = panelState(pn, false);
  return { A, VM, N: ncModel(VM, { settings, lookup, extra: st ? { holes: st.holes, cuts: st.cuts } : null }) };
}
/** NC geometrisini çizime ekler (aynı panonun eski NC çizimi silinir) */
export function placeNc(doc, pn, at = [0, 0], { k = kOf() } = {}) {
  const R = ncFor(pn);
  const ents = ncEntities(R.N, { k, at });
  for (const e of ents) e.cabnc = pn.name;
  ensureLayers(doc, [...ncLayers(R.N).keys()].map((n) => [n, NC_HEX[n] || '#4080ff']));
  const old = idsWhere(doc, 'cabnc', (v) => v === pn.name);
  const ids = replaceIn(doc, t('Pano NC delik/kesim: {name}', { name: pn.name }), old, ents);
  return { ids, removed: old.length, ...R };
}
/** DXF metni ve dosya adı */
export function ncDxfFor(pn) {
  const R = ncFor(pn);
  const safe = String(pn.name || 'pano').replace(/[^\w.-]+/g, '_');
  return { ...R, name: `${safe}-nc.dxf`, text: writeNcDxf(R.N, { title: tOut('VoltCAD pano NC verisi: {name}', { name: pn.name }) }) };
}

/** Elle delik satırları: "yüz x y Ø" (yüz: plaka | kapi); kesim: "yüz x y G Y [r]" — boş / # satırlar atlanır */
export function parseExtra(text) {
  const holes = [], cuts = [], errors = [];
  String(text || '').split(/\r\n|\r|\n/).forEach((ln, i) => {
    const tv = ln.trim();
    if (!tv || tv.startsWith('#')) return;
    const p = tv.split(/[\s;]+/);
    const face = /^k/i.test(p[0]) ? 'door' : /^p/i.test(p[0]) ? 'plate' : null;
    const v = p.slice(1).map((x) => +String(x).replace(',', '.'));
    if (!face || v.some((x) => !isFinite(x))) { errors.push(t('{v}. satır anlaşılamadı: {tv}', { v: i + 1, tv })); return; }
    if (v.length === 3 && v[2] > 0) holes.push({ face, x: v[0], y: v[1], d: v[2] });
    else if ((v.length === 4 || v.length === 5) && v[2] > 0 && v[3] > 0) cuts.push({ face, x: v[0], y: v[1], w: v[2], h: v[3], r: v[4] || 0 });
    else errors.push(t('{v}. satır: delik "yüz x y Ø", kesim "yüz x y G Y [r]"', { v: i + 1 }));
  });
  return { holes, cuts, errors };
}
export function extraText(st) {
  const f = (x) => (x === 'door' ? 'kapi' : 'plaka');
  const n = (v) => String(v).replace('.', ',');
  return [...(st?.holes || []).map((h) => `${f(h.face)} ${n(h.x)} ${n(h.y)} ${n(h.d)}`), ...(st?.cuts || []).map((c) => `${f(c.face)} ${n(c.x)} ${n(c.y)} ${n(c.w)} ${n(c.h)}${c.r ? ' ' + n(c.r) : ''}`)].join('\n');
}

// ---------------- 3B önizleme (registerView3dProvider) ----------------
/** collect3D sahne sağlayıcısı: önizleme listesindeki panoların kutuları (nesne eklenmez) */
export function view3dScene(api) {
  const s = store();
  if (!s.preview.length) return;
  const L = api.doc?.layers?.get?.(VIEW_LAYERS.solid);
  if (L && (L.off || L.frozen)) return;
  for (const pv of s.preview) {
    const pn = panelList().find((p) => p.name === pv.panel);
    if (!pn) continue;
    let boxes;
    try { boxes = boxesFor(pn, { origin: [+pv.at?.[0] || 0, +pv.at?.[1] || 0, 0] }).boxes; } catch (err) { console.warn('Pano 3B önizleme', err); continue; }
    const groups = new Map();
    for (const b of boxes) { const g = groups.get(b.layer) || []; g.push(b); groups.set(b.layer, g); }
    for (const [layer, list] of groups) {
      const col = api.colorOf ? api.colorOf({ layer, color: null, e: null }) : '#c0c0c0';
      api.triArray(col, boxTriangles(list));
      if (api.edge) for (const b of list) boxEdges(b, (p, q) => api.edge(col, p, q));
    }
  }
}
function boxEdges(b, fn) {
  const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
  const c = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  for (const [i, j] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) fn(c[i], c[j]);
}
registerView3dProvider({ scene: view3dScene });
/** 3B görünümün yeniden kurulması için belge değişikliği bildirimi (önizleme nesne eklemez) */
function refresh3d() { try { getHost()?.refresh3d?.(); modelDoc()?.emit?.('change'); } catch { /* yok say */ } }
/** Önizlemeyi aç / kapat (at: çizim noktası) → açık mı */
export function togglePreview(pn, at = [0, 0]) {
  const s = store();
  const i = s.preview.findIndex((p) => p.panel === pn.name);
  if (i >= 0) { s.preview.splice(i, 1); persist(); return false; }
  s.preview.push({ panel: pn.name, at: [+at[0] || 0, +at[1] || 0] });
  persist();
  return true;
}

// ---------------- DXF XDATA alanları ----------------
for (const [key, label] of [['cabview', t('Pano görünüşü')], ['cab3b', t('Pano 3B katısı')], ['cabnc', t('Pano NC çizimi')]]) {
  registerXdataField({
    key, label,
    get: (e) => (typeof e?.[key] === 'string' && e[key] ? e[key] : ''),
    set: (e, v) => { if (typeof v === 'string' && v.trim()) e[key] = v.trim(); },
  });
}

// ---------------- komutlar ----------------
registerCommand(['CABINETVIEWS', 'PANOGORUNUSLER', 'PANOGÖRÜNÜŞLER', 'PGV'], 'cabviews');
registerCommand(['CABINET3D', 'PANO3B', 'PANO3D'], 'cab3d');
registerCommand(['NCDXF', 'DELIKDXF', 'DELİKDXF', 'PANONC'], 'cabnc');
registerAction('cabviews', () => guard(() => openDialog('views'), 'PANOGORUNUSLER'));
registerAction('cab3d', () => guard(() => openDialog('3d'), 'PANO3B'));
registerAction('cabnc', () => guard(() => openDialog('nc'), 'DELIKDXF'));
registerMenuItem({ label: t('Pano görünüşleri (ön / yan / üst / kapı, ölçülü) — PANOGORUNUSLER'), kbd: 'PANOGORUNUSLER', run: () => getHost().editor.run('cabviews') });
registerMenuItem({ label: t('Pano 3B (katı kutular / önizleme) — PANO3B'), kbd: 'PANO3B', run: () => getHost().editor.run('cab3d') });
registerMenuItem({ label: t('Pano NC delik / kesim DXF — DELIKDXF'), kbd: 'DELIKDXF', run: () => getHost().editor.run('cabnc') });

function guard(fn, name) {
  const H = getHost();
  return Promise.resolve().then(fn).catch((err) => { console.error(err); H?.toast?.(`${name}: ${err.message}`, true); });
}
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
function canPlace(name) {
  const H = getHost();
  if (H.app?.inLayout) { H.app.message?.(t('{name}: paftada yerleştirilemez — Model sekmesine geçin', { name }), true); return false; }
  if (!drawingOpen()) { H.toast?.(t('Önce bir çizim açın ya da "Boş çizim" oluşturun'), true); return false; }
  return true;
}
/** Yerleştirme aracını başlatır (kind: 'views' | '3d' | 'preview' | 'nc') */
export function startPlace(kind, pn = curPanel()) {
  const H = getHost();
  if (!pn) { H.toast?.(t('Önce bir pano oluşturun (Pano sekmesi) ve PANOYERLESIM ile yerleşimi kurun'), true); return false; }
  if (!canPlace(kind === 'nc' ? 'DELIKDXF' : kind === 'views' ? 'PANOGORUNUSLER' : 'PANO3B')) return false;
  pending = { kind, pn };
  H.editor.run('cabviewsplace');
  return true;
}

async function openDialog(mode) {
  const H = getHost(), { h } = H;
  if (!panelList().length) { H.toast(t('Önce bir pano oluşturun (Pano sekmesi) ve PANOYERLESIM ile yerleşimi kurun'), true); return; }
  const s = store();
  let action = null;
  const TITLE = { views: t('Pano görünüşleri — ön, yan, üst, kapı (ölçülü)'), '3d': t('Pano 3B — katı kutular ve önizleme'), nc: t('Pano NC delik / kesim DXF (G-code üretilmez)') };
  await H.openDlg((f, resolve, close) => {
    const body = h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px' });
    const finish = (a) => { action = a; resolve(true); close(); };
    const build = () => {
      const pn = curPanel();
      const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
      const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
      const chk = (o, k, label, after = build) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[k], 'data-k': k, onchange: (e) => { o[k] = e.target.checked; persist(); after(); } }), label);
      const numIn = (o, k, title) => h('input', { type: 'number', step: 'any', min: '0', value: String(o[k]), 'data-k': k, title, onchange: (e) => { o[k] = e.target.value === '' ? o[k] : +e.target.value; persist(); build(); } });
      add(t('Pano'), h('select', { 'data-k': 'panel', onchange: (e) => { curName = e.target.value; build(); } }, ...panelList().map((p) => h('option', { value: p.name, selected: p.name === pn.name }, p.name))));
      const res = h('div', { class: 'result', 'data-cv': 'result' });
      const btns = h('div', { class: 'actions', style: 'justify-content:flex-start;flex-wrap:wrap;gap:6px;margin-top:8px' });
      let note = '';
      try {
        if (mode === 'views') {
          add(t('İzdüşüm'), h('select', { 'data-k': 'angle', onchange: (e) => { s.view.angle = +e.target.value; persist(); build(); } },
            h('option', { value: '1', selected: s.view.angle !== 3 }, t('ISO 5456-2 1. açı (yöntem E)')), h('option', { value: '3', selected: s.view.angle === 3 }, t('ISO 5456-2 3. açı (yöntem A)'))));
          add(t('Görünüşler'), h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, chk(s.view, 'side', t('Yan')), chk(s.view, 'top', t('Üst')), chk(s.view, 'door', t('Kapı'))));
          add(t('Yazı yüksekliği (mm)'), numIn(s.view, 'th', t('Model ölçüsünde yazı ve ölçü metni yüksekliği')));
          add(t('Görünüş aralığı (mm)'), numIn(s.view, 'gap'));
          const V = viewsFor(pn, { k: 1 });
          for (const tv of viewSummary(V.VM)) res.append(h('div', {}, tv));
          const tb = h('table', { class: 'tbl', style: 'font-size:11px;margin-top:6px' }, h('tr', {}, h('th', {}, t('Görünüş')), h('th', {}, tc('boyut', 'Ölçü')), h('th', {}, 'mm')));
          const VN = { front: t('Ön'), side: t('Yan'), top: t('Üst'), door: t('Kapı') };
          for (const d of V.dims) tb.append(h('tr', {}, h('td', {}, VN[d.view] || d.view), h('td', {}, d.label), h('td', { style: 'text-align:right' }, fmt(d.measured, 1))));
          res.append(tb);
          btns.append(h('button', { class: 'btn small primary', type: 'button', 'data-cv': 'place', onclick: () => finish({ kind: 'views', pn }) }, t('Çizime yerleştir')));
          const n = idsWhere(modelDoc(), 'cabview', (v) => v === pn.name).length;
          if (n) btns.append(h('button', { class: 'btn small', type: 'button', onclick: () => finish({ kind: 'clear', field: 'cabview', pn }) }, t('Görünüşleri sil ({n})', { n })));
          note = t('Ölçüler yerel ölçü (DIMENSION) nesneleridir ve geometriden okunur; yan/üst görünüşler kontur görünüşüdür (gizli kenarlar kaldırılmaz). Kapı görünüşü kapı cihazı varsa çizilir (PANODENETIM / pano kapı listesi).');
        } else if (mode === '3d') {
          add(t('Gövde'), h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, chk(s.view, 'shell', t('Gövde duvarları')), chk(s.view, 'door3d', t('Kapı levhası'))));
          add(t('Sac kalınlığı (mm)'), numIn(s.view, 'shellT'));
          const R = boxesFor(pn, { k: 1 });
          const sm = boxSummary(R.boxes);
          for (const tv of viewSummary(R.VM)) res.append(h('div', {}, tv));
          res.append(h('div', { 'data-cv': 'boxes' }, t('3B kutular: {length} (cihaz {device}, kapı cihazı {door}, ray {rail}, kanal {duct}, gövde {shell})', { length: R.boxes.length, device: sm.device || 0, door: sm.door || 0, rail: sm.rail || 0, duct: sm.duct || 0, shell: sm.shell || 0 })));
          const on = s.preview.some((p) => p.panel === pn.name);
          btns.append(h('button', { class: 'btn small primary', type: 'button', 'data-cv': 'solid', onclick: () => finish({ kind: '3d', pn }) }, t('Katı (VSOLID) olarak ekle')));
          btns.append(h('button', { class: 'btn small', type: 'button', 'data-cv': 'preview', onclick: () => (on ? finish({ kind: 'preview-off', pn }) : finish({ kind: 'preview', pn })) }, on ? t('3B önizlemeyi kapat') : t('3B önizleme (nesne eklemeden)')));
          const n = idsWhere(modelDoc(), 'cab3b', (v) => v.split('|')[0] === pn.name).length;
          if (n) btns.append(h('button', { class: 'btn small', type: 'button', onclick: () => finish({ kind: 'clear', field: 'cab3b', pn }) }, t('Katıları sil ({n})', { n })));
          note = t('Koordinatlar: X genişlik, Y derinlik (kapı önde, Y = 0), Z yükseklik; nokta muhafaza ön sol alt köşesidir. Katılar DXF\'e çok yüzlü ağ (POLYFACE) olarak yazılır; 3B görünümde (3BGORUNUM) ve 3B dışa aktarmada görünür.');
        } else {
          const n = s.nc;
          add(t('Parçalar'), h('select', { 'data-k': 'parts', onchange: (e) => { n.parts = e.target.value; persist(); build(); } }, ...[['both', t('Plaka + kapı')], ['plate', t('Yalnız plaka')], ['door', t('Yalnız kapı')]].map(([v, l]) => h('option', { value: v, selected: n.parts === v }, l))));
          add(t('Ray delikleri'), h('div', { class: 'row', style: 'gap:6px' }, chk(n, 'rails', t('Var')), numIn(n, 'railHoleD', t('Delik çapı (mm)')), numIn(n, 'railPitch', t('En büyük aralık (mm)')), numIn(n, 'railEnd', t('Uçtan mesafe (mm)'))), t('Ø, aralık, uç payı'));
          add(t('Kanal delikleri'), h('div', { class: 'row', style: 'gap:6px' }, chk(n, 'ducts', t('Var')), numIn(n, 'ductHoleD', t('Delik çapı (mm)')), numIn(n, 'ductPitch', t('En büyük aralık (mm)')), numIn(n, 'ductEnd', t('Uçtan mesafe (mm)'))), t('Ø, aralık, uç payı'));
          add(t('Plaka cihazları'), chk(n, 'plateDevDefault', t('Şablonu olmayanlara köşe delikleri varsay')));
          add(t('Kapı kesimleri'), h('div', { class: 'row', style: 'gap:6px' }, chk(n, 'doorCuts', t('Var')), numIn(n, 'pushHole', t('22 mm seri düğme deliği Ø (mm)')), numIn(n, 'cutRadius', t('Kesim köşe yarıçapı (mm)'))));
          add(t('Yazılar (NC-BILGI)'), chk(n, 'labels', t('Parça adı')));
          const st = panelState(pn);
          const ta = h('textarea', { rows: '4', style: 'width:100%;font-family:monospace', 'data-k': 'extra', placeholder: 'plaka 100 50 6,5\nkapi 300 400 92 92 2', value: extraText(st) });
          ta.onchange = (e) => { const r = parseExtra(e.target.value); st.holes = r.holes; st.cuts = r.cuts; persist(); if (r.errors.length) H.toast(r.errors.join('; '), true); build(); };
          g.append(h('label', { title: t('Delik: yüz x y Ø · Kesim (merkez): yüz x y G Y [r] — yüz: plaka | kapi; plaka koordinatı plaka sol alt köşesinden, kapı koordinatı dıştan sol alt köşeden (mm)') }, t('Ek delik / kesim')), ta);
          const R = ncFor(pn);
          const N = R.N;
          res.append(h('div', { 'data-cv': 'ncsum' }, t('{holes} delik ({v}), {cuts} kesim', { holes: N.summary.holes, v: Object.entries(N.summary.byD).map(([d, c]) => `Ø${d.replace('.', ',')} × ${c}`).join(', ') || '—', cuts: N.summary.cuts })));
          for (const p of N.parts) res.append(h('div', {}, t('{name} {W} × {H} mm: {length} delik, {length2} kesim', { name: p.name, W: fmt(p.W, 0), H: fmt(p.H, 0), length: p.holes.length, length2: p.cuts.length })));
          if (N.warnings.length) {
            const ul = h('ul', { style: 'margin:6px 0;padding-left:18px;font-size:12px' });
            for (const w of N.warnings.slice(0, 40)) ul.append(h('li', { style: 'color:var(--warn)' }, `${w.code}: ${w.message}`));
            if (N.warnings.length > 40) ul.append(h('li', {}, t('… {v} uyarı daha', { v: N.warnings.length - 40 })));
            res.append(ul);
          }
          btns.append(h('button', { class: 'btn small primary', type: 'button', 'data-cv': 'save', onclick: () => guard(() => saveNcDxf(pn), 'DELIKDXF') }, t('DXF kaydet')));
          btns.append(h('button', { class: 'btn small', type: 'button', 'data-cv': 'placeNc', onclick: () => finish({ kind: 'nc', pn }) }, t('Çizime yerleştir')));
          const m = idsWhere(modelDoc(), 'cabnc', (v) => v === pn.name).length;
          if (m) btns.append(h('button', { class: 'btn small', type: 'button', onclick: () => finish({ kind: 'clear', field: 'cabnc', pn }) }, t('NC çizimini sil ({m})', { m })));
          note = t('{safety} Katmanlar: {cut} (kesim), {v} … (delik Ø), {part} (parça konturu), {info} (yazı). Kapı kesimleri: katalog; yoksa {iec61554} ve {push}. Tespit deliği: {tap}. Delik aralıkları proje kabulüdür.', { safety: NC_REFS.safety, cut: NC_LAYERS.cut, v: drillLayer(4.2), part: NC_LAYERS.part, info: NC_LAYERS.info, iec61554: NC_REFS.iec61554, push: NC_REFS.push, tap: NC_REFS.tap });
        }
      } catch (err) { res.append(h('p', { class: 'note', style: 'color:var(--danger)' }, t('Hesap yapılamadı: {message}', { message: err.message }))); }
      body.replaceChildren(g, res, btns, h('p', { class: 'note' }, note));
    };
    build();
    f.append(h('h2', {}, TITLE[mode]), body, h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
  if (!action) return;
  const md = modelDoc();
  if (action.kind === 'clear') {
    const ids = action.field === 'cab3b' ? idsWhere(md, 'cab3b', (v) => v.split('|')[0] === action.pn.name) : idsWhere(md, action.field, (v) => v === action.pn.name);
    if (ids.length) md.deleteIds(t('Pano çizimi silindi: {name}', { name: action.pn.name }), ids);
    getHost().renderLayers?.();
    H.toast(t('{idsCount} nesne silindi', { idsCount: ids.length }));
    return;
  }
  if (action.kind === 'preview-off') { togglePreview(action.pn); refresh3d(); H.toast(t('3B önizleme kapatıldı')); return; }
  startPlace(action.kind, action.pn);
}

export async function saveNcDxf(pn) {
  const H = getHost();
  const R = ncDxfFor(pn);
  if (await H.saveBlob(R.name, R.text, 'application/dxf', [{ name: 'DXF', extensions: ['dxf'] }]) === null) return R;
  H.toast?.(t('NC DXF: {holes} delik, {cuts} kesim{v} (G-code değildir)', { holes: R.N.summary.holes, cuts: R.N.summary.cuts, v: R.N.warnings.length ? t(' — {length} uyarı', { length: R.N.warnings.length }) : '' }));
  return R;
}

registerTool('cabviewsplace', (ed) => {
  const job = pending || { kind: 'views', pn: curPanel() };
  const { kind, pn } = job;
  const k = kOf();
  let box = null;
  try {
    if (pn && kind === 'views') box = viewsFor(pn, { k }).bbox;
    else if (pn && kind === 'nc') { const N = ncFor(pn).N; const w = N.parts.reduce((a, p) => Math.max(a, p.origin[0] + p.W), 0), hh = N.parts.reduce((a, p) => Math.max(a, p.H), 0); box = [0, 0, w * k, hh * k]; }
    else if (pn) { const R = boxesFor(pn, { k }); box = [0, 0, R.VM.enc.W * k, R.VM.enc.D * k]; }
  } catch { box = null; }
  const PROMPT = {
    views: t('PANOGÖRÜNÜŞLER — Ön görünüşün (muhafaza sol alt köşesi) noktasını gösterin (Esc: iptal)'),
    '3d': t('PANO3B — Muhafazanın ön sol alt köşesinin noktasını gösterin (Esc: iptal)'),
    preview: t('PANO3B önizleme — Muhafazanın ön sol alt köşesinin noktasını gösterin (Esc: iptal)'),
    nc: t('DELIKDXF — Plaka parçasının sol alt köşesinin noktasını gösterin (Esc: iptal)'),
  };
  return {
    prompt: PROMPT[kind] || PROMPT.views,
    onPoint(p) {
      pending = null;
      if (!pn) { ed.finishTool(t('Pano yok')); return; }
      const H = getHost();
      try {
        if (kind === 'views') {
          const r = placeViews(ed.doc, pn, [p[0], p[1]]);
          ed.finishTool(t('{name}: {v} görünüş, {length} ölçü yerleştirildi{v2}', { name: pn.name, v: Object.keys(r.V.views).length, length: r.V.dims.length, v2: r.removed ? t(' ({removed} eski nesne kaldırıldı)', { removed: r.removed }) : '' }));
        } else if (kind === '3d') {
          const r = placeSolids(ed.doc, pn, [p[0], p[1], 0]);
          const sm = boxSummary(r.boxes);
          ed.finishTool(t('{name}: {length} katı kutu (cihaz {v}) eklendi{v2}', { name: pn.name, length: r.boxes.length, v: (sm.device || 0) + (sm.door || 0), v2: r.removed ? t(' ({removed} eski katı kaldırıldı)', { removed: r.removed }) : '' }));
        } else if (kind === 'preview') {
          const s = store();
          s.preview = s.preview.filter((x) => x.panel !== pn.name);
          togglePreview(pn, [p[0], p[1]]);
          refresh3d();
          ed.finishTool(t('{name}: 3B önizleme açıldı (3B görünümde görünür; nesne eklenmedi)', { name: pn.name }));
        } else if (kind === 'nc') {
          const r = placeNc(ed.doc, pn, [p[0], p[1]]);
          ed.finishTool(t('{name}: NC çizimi — {holes} delik, {cuts} kesim{v}', { name: pn.name, holes: r.N.summary.holes, cuts: r.N.summary.cuts, v: r.N.warnings.length ? t(', {length} uyarı', { length: r.N.warnings.length }) : '' }));
        }
        H.renderLayers?.();
      } catch (err) { console.error(err); ed.finishTool(t('Hata: {message}', { message: err.message })); }
    },
    finish() { pending = null; ed.finishTool(t('Pano görünüşü yerleştirme iptal edildi')); },
    preview(ctx, rr, c) {
      if (!box) return;
      const q = [[c[0] + box[0], c[1] + box[1]], [c[0] + box[2], c[1] + box[1]], [c[0] + box[2], c[1] + box[3]], [c[0] + box[0], c[1] + box[3]]];
      linePath(ctx, rr, [...q, q[0]]);
    },
  };
});

/** Testler için */
export const _test = { store, curPanel, setCur: (n) => { curName = n; }, setPending: (p) => { pending = p; }, reset: () => { fallback = null; } };
