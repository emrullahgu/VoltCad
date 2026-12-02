// FV yerleşimi (Dalga 2e-8): GESYERLES penceresi, sıra aralığı / GCR hesabı, güneş konumu, string kablolama ve metraj.
// Saf mantık: src/pv/sun.js, src/pv/rowshade.js, src/pv/layout.js, src/pv/cabling.js. Belge: docs/features/pvlayout.md
//   GESYERLES, FVYERLES, PVLAYOUT       seçili kapalı sınır (+ engeller, yangın/bakım yolları) içine modül masaları yerleştirir
//   GESSIRA, SIRAARALIGI, PVPITCH       kış gündönümü gölge ölçütüyle sıra adımı, GCR, sınır açısı (hesap penceresi)
//   GUNESKONUM, GÜNEŞKONUM, SUNPOS      tarih/saat/yer için güneş yükselti ve azimutu
// Kalıcılık: yerleşim kayıtları pano projesinin eklenti verisinde (extData('pvlayout') → .vcad); çizime işlenen modül
// INSERT'leri, masa sınırları ve kablo hatları VOLTCAD XDATA'sında yerleşim kimliği (pvLayout) ve string adı (pvString) taşır.
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerCalc, registerReportSection, registerBoqSection, registerXdataField, extData, getHost,
} from '../ext-api.js';
import { layoutArray, LAYOUT_DEFAULTS, ringArea, cleanRing } from '../pv/layout.js';
import { shadingPitch } from '../pv/rowshade.js';
import { assignStrings, structureBoq, boqRows, CABLING_DEFAULTS, STRUCT_DEFAULTS, PATTERNS, PATTERN_LABEL } from '../pv/cabling.js';
import { sunPosition, equationOfTime } from '../pv/sun.js';
import { pathOf } from '../modify2.js';
import { newId } from '../editor.js';
import { S as CAT } from './catalog.js';

const KEY = 'pvlayout';
export const MOD_BLOCK = 'VC_FV_MODUL';
export const LAYERS = { mod: 'FV-MODUL', table: 'FV-MASA', cable: 'FV-KABLO', string: 'FV-STRING' };
const LAYER_COLORS = { [LAYERS.mod]: '#3399ff', [LAYERS.table]: '#8080ff', [LAYERS.cable]: '#ff8000', [LAYERS.string]: '#ffff00' };
const INV_COLORS = [1, 3, 5, 6, 4, 2, 30, 140, 210];
/** Örnek modül ölçüleri (kurgusal, tipik büyüklük): gerçek değer katalog kaydının mech alanından ya da elle */
export const SAMPLE_MODULE = Object.freeze({ length: 1.722, width: 1.134, Pmax_W: 400 });

let fallback = null;
let curId = null;
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
const fin = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : +v);

/** Proje kapsamlı durum: {v:1, layouts:[], cur, site:{lat, lon, tz}} */
export function pvlStore() {
  const H = getHost();
  if (!H?.project?.()) return (fallback ||= { v: 1, layouts: [], cur: null, site: { lat: LAYOUT_DEFAULTS.lat, lon: null, tz: 3 } });
  const s = extData(KEY, { v: 1, layouts: [], cur: null, site: { lat: LAYOUT_DEFAULTS.lat, lon: null, tz: 3 } });
  if (!Array.isArray(s.layouts)) s.layouts = [];
  s.site ||= { lat: LAYOUT_DEFAULTS.lat, lon: null, tz: 3 };
  return s;
}
let saveTimer = null;
function persist() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); }
const toM = () => { const u = +getHost()?.unitMm?.(); return u > 0 ? u / 1000 : 1; };

/** Yarıküreye göre ekvatora bakan varsayılan dizi azimutu: kuzey yarıküre 180° (güney), güney yarıküre 0° (kuzey) */
export const defaultAzimuth = (lat) => (+lat < 0 ? 0 : 180);

/**
 * Sıradaki yerleşim numarası — hiçbir zaman yeniden kullanılmaz: kalıcı sayaç (s.seq), canlı kayıtlar ve çizimde
 * hâlâ pvLayout etiketi taşıyan nesneler (silinmiş kaydın artığı) dikkate alınır. Aksi hâlde yeni kayıt eski kimliği alır ve
 * placeLayout() o kimlikli eski çıktıyı (başka yerleşimin geometrisini) siler.
 */
function nextLayoutNo(s) {
  const used = new Set(s.layouts.map((l) => l.id));
  const H = getHost();
  for (const doc of new Set([H?.modelDoc, H?.doc].filter(Boolean))) {
    try { for (const id of doc.order || []) { const t = doc.items.get(id)?.e?.pvLayout; if (t) used.add(t); } } catch { /* belge yok */ }
  }
  let n = Math.max(+s.seq || 0, 0) + 1;
  for (const id of used) { const m = /^gy-(\d+)$/.exec(id); if (m && +m[1] >= n) n = +m[1] + 1; }
  s.seq = n;
  return n;
}

/** Yeni yerleşim kaydı (geometri çizim biriminde) */
export function newLayout(geom, name = null) {
  const s = pvlStore();
  const n = nextLayoutNo(s);
  const p = clone(LAYOUT_DEFAULTS);
  for (const k of ['boundary', 'obstacles', 'paths', 'module']) delete p[k];
  p.lat = s.site?.lat ?? p.lat; p.lon = s.site?.lon ?? null; p.tz = s.site?.tz ?? 3;
  p.azimuth = defaultAzimuth(p.lat);
  const L = {
    id: `gy-${n}`, name: name || `GES yerleşimi ${n}`, geom: clone(geom), prm: p,
    module: { ...SAMPLE_MODULE, sample: true, label: 'Örnek modül (kurgusal ölçüler)' },
    strings: { source: 'manual', designId: null, ns: 20, stringsPerMppt: 2, mppts: 2, nInv: 1 },
    cab: { ...CABLING_DEFAULTS }, struct: { ...STRUCT_DEFAULTS }, targets: [], report: false, placed: false, last: null,
  };
  // STRING tasarımı varsa modülü ve düzeni ondan al
  const d = pvDesigns()[0];
  if (d) linkDesign(L, d);
  s.layouts.push(L);
  s.cur = curId = L.id;
  persist();
  return L;
}

/** STRING (pvstrings) tasarımları */
export function pvDesigns() { return getHost()?.project?.()?.ext?.pvstrings?.designs || []; }

/** Katalog kaydının mekanik ölçüleri (mm → m) */
function catalogDims(id) {
  let rec = null;
  try { rec = CAT.store.get(id); } catch { /* katalog yok */ }
  const m = rec?.mech;
  return m?.W > 0 && m?.H > 0 ? { length: Math.max(m.W, m.H) / 1000, width: Math.min(m.W, m.H) / 1000 } : null;
}
/** Yerleşimi STRING tasarımına bağlar: Pmax ve (varsa) ölçüler modülden, Ns/Np/MPPT/evirici düzeni tasarımdan */
export function linkDesign(L, d, dims = null) {
  L.strings = { ...L.strings, source: 'design', designId: d.id };
  if (d.module?.Pmax_W) L.module = { ...L.module, Pmax_W: d.module.Pmax_W, label: d.moduleLabel || d.moduleId || 'Tasarım modülü', catId: d.moduleId || null, sample: false };
  const dm = dims || (d.moduleId ? catalogDims(d.moduleId) : null);
  if (dm) Object.assign(L.module, dm, { dimsFrom: 'catalog' });
  return L;
}

/** Yerleşim kaydının string düzeni (tasarım bağlıysa tasarımın config'i) */
export function stringPlan(L) {
  if (L.strings?.source === 'design') {
    const d = pvDesigns().find((x) => x.id === L.strings.designId);
    if (d?.config) {
      const c = d.config;
      if (Array.isArray(c.mppts)) return { config: { mppts: c.mppts, nInv: c.nInv || 1 } };
      const nM = Math.max(1, Math.min(d.inverter?.nMppt || 1, Math.round(+c.mpptsUsed || d.inverter?.nMppt || 1)));
      return { ns: c.ns, stringsPerMppt: Array.isArray(c.np) ? c.np[0] : c.np, mppts: nM, nInv: c.nInv || 1 };
    }
  }
  return { ns: L.strings?.ns, stringsPerMppt: L.strings?.stringsPerMppt, mppts: L.strings?.mppts, nInv: L.strings?.nInv };
}

/**
 * Hesap: kayıt → yerleşim + string + taşıyıcı (metre). Saf değil (tasarım arar) ama DOM'suz; testlerde doğrudan çağrılır.
 * @param {object} L yerleşim kaydı; @param {number} [k] çizim birimi → m
 */
export function computeLayout(L, k = toM()) {
  const sc = (r) => (r || []).map((p) => [p[0] * k, p[1] * k]);
  const g = L.geom || {};
  const layout = layoutArray({
    ...L.prm,
    boundary: sc(g.boundary), obstacles: (g.obstacles || []).map(sc), paths: (g.paths || []).map((p) => ({ pts: sc(p.pts), width: p.width })),
    module: L.module,
  });
  if (!layout.ok) return { layout, cabling: null, structure: null };
  const cabling = assignStrings(layout, stringPlan(L), { ...L.cab, targets: sc(L.targets) });
  const structure = structureBoq(layout, L.prm.mount, L.struct);
  return { layout, cabling, structure };
}

// ---------------- çizime işleme ----------------
function ensureBlock(doc) {
  if (doc.blocks.has(MOD_BLOCK)) return;
  const v = (pts) => pts.map(([x, y]) => ({ x, y, bulge: 0 }));
  doc.blocks.set(MOD_BLOCK, {
    name: MOD_BLOCK, basePoint: { x: 0, y: 0, z: 0 },
    entities: [
      { type: 'LWPOLYLINE', layer: '0', colorIndex: 0, flag: 1, constantWidth: 0, vertices: v([[0, 0], [1, 0], [1, 1], [0, 1]]) },
      { type: 'LINE', layer: '0', colorIndex: 0, startPoint: { x: 0, y: 0.85, z: 0 }, endPoint: { x: 1, y: 0.85, z: 0 } }, // üst (arka) kenar işareti
    ],
  });
}
const ensureLayers = (doc) => { for (const n of Object.values(LAYERS)) if (!doc.layers.has(n)) doc.addLayer(n, LAYER_COLORS[n]); };

/**
 * Yerleşim çizim nesneleri (çizim birimi). Modül = birim kare blok, xScale/yScale = plan ölçüleri, dönüş = sıra ekseni.
 * @returns {object[]} nesneler
 */
export function layoutEntities(L, res, k = toM()) {
  const { layout, cabling } = res;
  const E = [];
  if (!layout?.ok) return E;
  const inv = 1 / k, rot = layout.frame.thetaU;
  const strOf = new Map();
  for (const s of cabling?.strings || []) for (const m of s.modules) strOf.set(m, s);
  for (const m of layout.modules) {
    const [x, y] = m.corners[0];
    const s = strOf.get(m.id);
    E.push({ type: 'INSERT', layer: LAYERS.mod, colorIndex: s ? INV_COLORS[s.inv % INV_COLORS.length] : 256, name: MOD_BLOCK, insertionPoint: { x: x * inv, y: y * inv, z: 0 }, xScale: m.w * inv, yScale: m.d * inv, zScale: 1, rotation: rot, columnCount: 1, rowCount: 1, pvLayout: L.id, pvString: s ? s.id : '' });
  }
  for (const t of layout.tables) E.push({ type: 'LWPOLYLINE', layer: LAYERS.table, colorIndex: 256, flag: 1, constantWidth: 0, vertices: t.corners.map(([x, y]) => ({ x: x * inv, y: y * inv, bulge: 0 })), pvLayout: L.id });
  if (cabling?.ok) {
    const F = layout.frame, cu = Math.cos(F.thetaU), su = Math.sin(F.thetaU);
    const W = (u, v) => [(u * cu - v * su) * inv, (u * su + v * cu) * inv];
    const L2 = (p) => ({ u: p[0] * cu + p[1] * su, v: -p[0] * su + p[1] * cu });
    const th = Math.max(0.05, layout.table.along * 0.22) * inv;
    for (const s of cabling.strings) {
      const T = cabling.targets[Math.min(s.inv, cabling.targets.length - 1)];
      const col = INV_COLORS[s.inv % INV_COLORS.length];
      // modül bağlantı sırası (ince hat) ve iki uçtan toplama noktasına dik açılı güzergâh
      E.push({ type: 'LWPOLYLINE', layer: LAYERS.string, colorIndex: col, flag: 0, constantWidth: 0, vertices: s.modules.map((id) => { const c = layout.modules[id].center; return { x: c[0] * inv, y: c[1] * inv, bulge: 0 }; }), pvLayout: L.id, pvString: s.id });
      s.ends.forEach((c, i) => {
        const a = L2(c);
        const pts = [W(a.u, a.v), W(T.u, a.v), W(T.u, T.v)];
        E.push({ type: 'LWPOLYLINE', layer: LAYERS.cable, colorIndex: col, flag: 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), pvLayout: L.id, pvString: `${s.id}${i ? '−' : '+'}` });
      });
      const c0 = layout.modules[s.modules[0]].center;
      E.push({ type: 'TEXT', layer: LAYERS.string, colorIndex: col, text: s.id, startPoint: { x: c0[0] * inv, y: c0[1] * inv }, endPoint: { x: c0[0] * inv, y: c0[1] * inv }, textHeight: th, rotation: rot, xScale: 1, halign: 1, valign: 2, pvLayout: L.id, pvString: s.id });
    }
  }
  return E;
}

/** Yerleşimi çizime işler (önceki çıktısı silinir; tek geri alma adımı) */
export function placeLayout(doc, L, k = toM()) {
  const res = computeLayout(L, k);
  if (!res.layout.ok) return { ok: false, errors: res.layout.errors, res };
  ensureBlock(doc); ensureLayers(doc);
  const old = doc.order.filter((id) => doc.items.get(id)?.e?.pvLayout === L.id);
  const ents = layoutEntities(L, res, k);
  doc.commit(`FV yerleşimi: ${L.name}`, [
    ...old.map((id) => ({ id, before: structuredClone(doc.items.get(id).e), after: null })),
    ...ents.map((e) => ({ id: newId(), before: null, after: e })),
  ]);
  L.placed = true;
  L.last = summary(L, res);
  persist();
  return { ok: true, res, removed: old.length, added: ents.length };
}

/** Kalıcı özet (metraj ve rapor için) */
export function summary(L, res) {
  const { layout, cabling, structure } = res;
  if (!layout?.ok) return null;
  return {
    date: new Date().toISOString().slice(0, 10),
    modules: layout.totals.modules, tables: layout.totals.tables, rows: layout.totals.rows, kWp: layout.totals.kWp,
    pitch: layout.pitch.pitch, gcr: layout.pitch.gcr, limitAngle: layout.pitch.limitAngle, mode: layout.pitch.mode,
    worst: layout.pitch.shade?.worst ? { hour: layout.pitch.shade.worst.hour, elevation: layout.pitch.shade.worst.elevation, azimuth: layout.pitch.shade.worst.azimuth } : null,
    tableSizes: layout.totals.tableSizes, boundaryArea: layout.totals.boundaryArea, planCoverage: layout.totals.planCoverage,
    strings: cabling?.ok ? cabling.totals : null, pattern: cabling?.pattern || null,
    boq: boqRows({ name: L.name, layout, cabling, structure, mount: L.prm.mount, moduleLabel: `FV modülü — ${L.module?.label || 'modül'}` }),
    notes: [...layout.notes, ...(cabling?.notes || [])],
  };
}

// ---------------- seçimden geometri ----------------
const PATHS = new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE', 'ARC', 'CIRCLE', 'ELLIPSE', 'SPLINE']);
/** Seçili nesnelerden sınır (en büyük kapalı), engeller (diğer kapalılar) ve yollar (açık çizgiler) */
export function geomFromEntities(ents, blocks = new Map()) {
  const closed = [], open = [];
  for (const e of ents) {
    if (!e || !PATHS.has(e.type) || e.pvLayout) continue;
    const P = pathOf(e, blocks);
    if (!P?.pts?.length) continue;
    const r = cleanRing(P.pts.map((p) => [p[0], p[1]]));
    if (P.closed && r.length >= 3) closed.push(r); else if (r.length >= 2) open.push(r);
  }
  if (!closed.length) return null;
  closed.sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)));
  return { boundary: closed[0], obstacles: closed.slice(1), paths: open.map((pts) => ({ pts, width: null })) };
}

// ---------------- pencere ----------------
const SEV = { bad: 'color:#c0392b', warn: 'color:#c98a00', ok: 'color:#2e9d57' };

function view(L0 = null, { onPlace = null } = {}) {
  const H = getHost(), { h, fmt } = H;
  const wrap = h('div', { 'data-pvl': 'root' });
  const build = () => {
    const s = pvlStore();
    if (!s.layouts.length) { wrap.replaceChildren(h('p', { class: 'muted' }, 'Henüz yerleşim yok: çatı/arazi sınırını (kapalı polyline) ve varsa engelleri seçip GESYERLES komutunu çalıştırın.'), pitchView()); return; }
    const L = L0 || s.layouts.find((x) => x.id === (curId || s.cur)) || s.layouts[0];
    curId = s.cur = L.id;
    const out = h('div', { 'data-pvl': 'result' });
    const update = () => { persist(); render(); };
    const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const sec = (t) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, t));
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const full = (el) => g.append(h('div', { style: 'grid-column:1/-1' }, el));
    const num = (o, kk, a = {}, title = null) => h('input', { type: 'number', step: 'any', value: o[kk] == null ? '' : String(o[kk]), 'data-k': kk, title, ...a, oninput: (e) => { o[kk] = e.target.value === '' ? null : +e.target.value; update(); } });
    const sel = (o, kk, opts, after = update) => h('select', { 'data-k': kk, onchange: (e) => { o[kk] = e.target.value; after(); } }, ...opts.map(([v, t]) => h('option', { value: v, selected: String(o[kk]) === String(v) }, t)));
    const chk = (o, kk, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[kk], 'data-k': kk, onchange: (e) => { o[kk] = e.target.checked; update(); } }), label);
    const P = L.prm;

    sec('Yerleşim');
    if (!L0) add('Kayıt', h('select', { 'data-k': 'layout', onchange: (e) => { curId = s.cur = e.target.value; build(); } }, ...s.layouts.map((x) => h('option', { value: x.id, selected: x.id === L.id }, x.name))));
    add('Ad', h('input', { value: L.name, 'data-k': 'name', onchange: (e) => { L.name = e.target.value || L.id; persist(); } }));
    full(h('div', { class: 'muted', style: 'font-size:11px' }, `Sınır ${L.geom.boundary.length} köşe · ${L.geom.obstacles?.length || 0} engel · ${L.geom.paths?.length || 0} yol çizgisi (çizim birimi → m: ${fmt(toM(), 4)})`));

    sec('Modül ve masa');
    const ds = pvDesigns();
    add('String tasarımı (STRING)', h('select', { 'data-k': 'design', onchange: (e) => { const d = ds.find((x) => x.id === e.target.value); if (d) linkDesign(L, d); else L.strings.source = 'manual'; update(); build(); } },
      h('option', { value: '', selected: L.strings.source !== 'design' }, '— elle —'), ...ds.map((d) => h('option', { value: d.id, selected: L.strings.source === 'design' && L.strings.designId === d.id }, d.name))));
    add('Modül uzun kenar [m]', num(L.module, 'length', { min: '0.1' }));
    add('Modül kısa kenar [m]', num(L.module, 'width', { min: '0.1' }));
    add('Modül gücü Pmax [W]', num(L.module, 'Pmax_W', { min: '0' }));
    if (L.module.sample) full(h('div', { class: 'muted', style: 'font-size:11px;' + SEV.warn }, 'Örnek modül ölçüleri kurgusaldır — veri sayfasındaki değerleri girin ya da STRING tasarımına bağlayın.'));
    add('Yerleşim', sel(P, 'orient', [['portrait', 'Dikey (uzun kenar eğim yönünde)'], ['landscape', 'Yatay']]));
    add('Masa: sütun × şerit', h('span', { class: 'row', style: 'gap:4px' }, num(P, 'nCols', { min: '1', step: '1', style: 'width:64px' }), num(P, 'nRows', { min: '1', step: '1', style: 'width:64px' })));
    add('Modül arası boşluk x / y [m]', h('span', { class: 'row', style: 'gap:4px' }, num(P, 'gapX', { style: 'width:64px' }), num(P, 'gapY', { style: 'width:64px' })));
    add('Masa arası boşluk [m]', num(P, 'tableGap', { min: '0' }));
    full(chk(P, 'fillPartial', 'Sıra sonlarını eksik sütunlu masalarla doldur'));
    add('Eksik masada en az sütun', num(P, 'minCols', { min: '1', step: '1' }));

    sec('Montaj ve yönlenme');
    add('Montaj', sel(P, 'mount', [['flat', 'Düz çatı / arazi — eğimli sehpa'], ['inplane', 'Eğik çatı — çatı düzleminde']], () => { update(); build(); }));
    add(P.mount === 'inplane' ? 'Çatı eğimi [°]' : 'Modül eğimi [°]', num(P, 'tilt', { min: '0', max: '89' }));
    add('Azimut [°] (K=0, D=90, G=180)', num(P, 'azimuth'), 'Modül yüzeyinin baktığı yön; eğik çatıda çatı yüzünün baktığı yön');
    add('Kuzeyin çizim açısı [°]', num(P, 'northDeg'), '+X ekseninden saat yönünün tersine; çizimde kuzey yukarıysa 90');
    if (P.mount === 'inplane') add('Sıra arası boşluk (eğik) [m]', num(P, 'rowGap', { min: '0' }));
    else {
      add('Sıra adımı ölçütü', sel(P, 'pitchMode', [['shade', 'Kış gündönümü gölgesiz (saat aralığı)'], ['gcr', 'GCR (zemin kaplama oranı)'], ['manual', 'Elle adım']], () => { update(); build(); }));
      if (P.pitchMode === 'gcr') add('GCR', num(P, 'gcr', { min: '0.05', max: '1', step: '0.01' }));
      else if (P.pitchMode === 'manual') add('Sıra adımı (önden öne) [m]', num(P, 'pitch', { min: '0' }));
      else {
        add('Enlem / boylam [°]', h('span', { class: 'row', style: 'gap:4px' }, num(P, 'lat', { style: 'width:80px' }), num(P, 'lon', { style: 'width:80px', placeholder: 'güneş saati' })));
        add('Saat aralığı', h('span', { class: 'row', style: 'gap:4px' }, num(P, 'from', { style: 'width:56px' }), num(P, 'to', { style: 'width:56px' }), sel(P, 'time', [['solar', 'gerçek güneş saati'], ['clock', 'yerel saat (boylam + dilim)']])));
        if (P.time === 'clock') add('Saat dilimi (UTC+) [h]', num(P, 'tz'));
      }
      add('En dar sıra arası geçiş [m]', num(P, 'minAisle', { min: '0' }));
    }

    sec('Paylar, engeller ve yollar');
    add('Sınır kenar payı [m]', num(P, 'setback', { min: '0' }), 'Çatı kenarı / parsel sınırı ile modül arasındaki en az uzaklık (yerel yönetmelik ve itfaiye şartına göre proje girdisi)');
    add('Engel payı [m]', num(P, 'clearance', { min: '0' }));
    add('Yol çizgisi genişliği [m]', num(P, 'pathWidth', { min: '0' }), 'Seçimdeki açık çizgiler yangın/bakım yolu ekseni sayılır');
    add('Kesintisiz blok en çok [m]', num(P, 'fireRun', { min: '0', placeholder: 'sınırsız' }), 'Bu uzunluğu aşan blokta yangın/bakım geçidi bırakılır (her iki yönde)');
    add('Geçit genişliği [m]', num(P, 'fireWidth', { min: '0' }));
    add('Hizalama', sel(P, 'align', [['center', 'Ortala'], ['start', 'Baştan']]));
    full(chk(P, 'optimize', 'Sıra başlangıcını en çok modül için kaydır'));

    sec('String ve kablo');
    if (L.strings.source !== 'design') {
      add('Seri modül Ns', num(L.strings, 'ns', { min: '1', step: '1' }));
      add('MPPT başına string', num(L.strings, 'stringsPerMppt', { min: '1', step: '1' }));
      add('MPPT / evirici sayısı', h('span', { class: 'row', style: 'gap:4px' }, num(L.strings, 'mppts', { min: '1', step: '1', style: 'width:64px' }), num(L.strings, 'nInv', { min: '1', step: '1', style: 'width:64px' })));
    }
    add('Bağlantı deseni', sel(L.cab, 'pattern', PATTERNS.map((p) => [p, PATTERN_LABEL[p]])));
    add('Modül kablosu erişimi [m]', num(L.cab, 'leadReach', { min: '0' }), 'Ardışık iki modül merkezi arasında ek kablo gerektirmeyen en büyük uzaklık (≈ iki modül kablosu boyu)');
    add('Uç başına iniş payı [m] / pay [%]', h('span', { class: 'row', style: 'gap:4px' }, num(L.cab, 'riser', { style: 'width:64px' }),
      h('input', { type: 'number', step: 'any', style: 'width:64px', value: String(+(L.cab.slack * 100).toFixed(2)), 'data-k': 'slack', oninput: (e) => { L.cab.slack = (+e.target.value || 0) / 100; update(); } })));
    full(h('div', { class: 'muted', style: 'font-size:11px' }, L.targets?.length ? `Evirici / toplama noktası: ${L.targets.length} nokta` : 'Evirici / toplama noktası: yerleşimin ağırlık merkezi (çizimde göstermek için "Noktayı göster")'));
    sec('Taşıyıcı');
    add(P.mount === 'inplane' ? 'Kanca aralığı [m]' : 'Ayak aralığı [m]', P.mount === 'inplane' ? num(L.struct, 'hookSpacing', { min: '0.1' }) : num(L.struct, 'supportSpacing', { min: '0.1' }));
    full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!L.report, 'data-k': 'report', onchange: (e) => { L.report = e.target.checked; persist(); } }), 'Elektrik hesap raporuna ekle'));

    const render = () => { out.replaceChildren(...resultNodes(L)); };
    const buttons = h('div', { class: 'row', style: 'gap:6px;margin-top:8px' },
      h('button', { class: 'btn primary', type: 'button', 'data-pvl': 'place', onclick: () => { onPlace ? onPlace(L, false) : doPlace(L); render(); } }, 'Çizime yerleştir'),
      h('button', { class: 'btn', type: 'button', 'data-pvl': 'pick', onclick: () => { onPlace ? onPlace(L, true) : startPick(L); } }, 'Noktayı göster ve yerleştir'),
      h('button', { class: 'btn', type: 'button', onclick: () => { L.targets = []; update(); build(); } }, 'Noktayı sıfırla'),
      h('button', { class: 'btn', type: 'button', disabled: s.layouts.length < 1, onclick: () => { s.layouts.splice(s.layouts.indexOf(L), 1); curId = s.cur = s.layouts[0]?.id || null; persist(); build(); } }, 'Kaydı sil'));
    wrap.replaceChildren(g, out, buttons, h('p', { class: 'note' }, NOTE));
    render();
  };
  build();
  return wrap;
}

function resultNodes(L) {
  const { h, fmt } = getHost();
  let res;
  try { res = computeLayout(L); } catch (err) { return [h('div', { class: 'bad' }, String(err?.message || err))]; }
  const { layout, cabling, structure } = res;
  if (!layout.ok) return layout.errors.map((e) => h('div', { class: 'bad' }, e));
  const T = layout.totals, P = layout.pitch, out = [];
  out.push(h('div', { style: 'margin-top:8px;font-weight:700' }, `${T.modules} modül · ${T.tables} masa · ${T.rows} sıra${T.kWp != null ? ` · ${fmt(T.kWp, 2)} kWp` : ''}`));
  const w = P.shade?.worst;
  out.push(h('div', {}, `Masa ${fmt(layout.table.width, 2)} × ${fmt(layout.table.depth, 2)} m (eğik) · sıra adımı ${fmt(P.pitch, 2)} m · GCR ${fmt(P.gcr, 3)} · sınır açısı ${fmt(P.limitAngle, 1)}°`
    + (w ? ` · ölçüt anı ${fmt(w.hour, 2)} h, güneş ${fmt(w.elevation, 1)}° / az. ${fmt(w.azimuth, 1)}°` : '')));
  out.push(h('div', { class: 'muted', style: 'font-size:11px' }, `Sınır alanı ${fmt(T.boundaryArea, 1)} m² · modül plan kaplaması %${fmt((T.planCoverage || 0) * 100, 1)} · masa türleri: ${Object.entries(T.tableSizes).map(([k, v]) => `${k} × ${v}`).join(', ') || '—'}`));
  if (cabling?.ok) {
    const C = cabling.totals;
    out.push(h('div', {}, `${C.strings} string (${PATTERN_LABEL[cabling.pattern]}) · DC ana hat ${fmt(C.homeRun, 1)} m (+ ${fmt(C.plus, 1)} / − ${fmt(C.minus, 1)}) · köprü ${fmt(C.jumper, 1)} m · konnektör ${C.connectors} · en uzun uç ${fmt(C.longest, 1)} m`));
  } else if (cabling) out.push(...cabling.errors.map((e) => h('div', { style: SEV.warn }, e)));
  if (structure) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, `Ray ${fmt(structure.railLength, 1)} m · uç kelepçe ${structure.endClamps} · ara kelepçe ${structure.midClamps}${structure.supports ? ` · ayak ${structure.supports}` : ''}${structure.hooks ? ` · kanca ${structure.hooks}` : ''}`));
  for (const n of [...layout.notes, ...(cabling?.notes || [])]) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, '• ' + n));
  return out;
}

const NOTE = 'Ön tasarım: sıra adımı sonsuz uzun sıralar ve düz, aynı kotta zemin varsayımıyla 2B profil geometrisinden (kış gündönümü, seçilen saatler) hesaplanır; '
  + 'eğimli arazi, engel gölgesi (3B yakın gölge) ve yıllık gölge kaybı bu hesabın dışındadır. Kenar payı, yangın/bakım geçitleri ve itfaiye erişimi '
  + 'yerel yönetmelik ve idarenin şartına göre proje girdisidir; VoltCAD bir değer dayatmaz. Kablo boyları dik açılı güzergâh tahminidir; kesit ve gerilim düşümü '
  + 'DC kablo hesabında (Dalga 2e-7) yapılır. Örnek modül ölçüleri kurgusaldır.';

const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
function doPlace(L) {
  const H = getHost();
  if (H.app?.inLayout) { H.app.message?.('FV yerleşimi paftada yapılamaz — Model sekmesine geçin', true); return null; }
  if (!drawingOpen()) { H.toast?.('Önce bir çizim açın', true); return null; }
  const r = placeLayout(H.doc, L);
  if (!r.ok) { H.toast?.(r.errors.join('; '), true); return r; }
  H.renderLayers?.(); H.renderer?.request?.();
  const t = r.res.layout.totals;
  H.toast?.(`${L.name}: ${t.modules} modül, ${t.tables} masa${r.res.cabling?.ok ? `, ${r.res.cabling.totals.strings} string` : ''} yerleştirildi${r.removed ? ' (önceki çıktı silindi)' : ''}`);
  return r;
}
let pickFor = null;
function startPick(L) { pickFor = L; getHost().editor.run('pvlayout_target'); }
registerTool('pvlayout_target', (ed) => {
  const L = pickFor;
  const pts = [];
  return {
    prompt: 'GESYERLES — Evirici / toplama noktası(ları)nı gösterin (evirici sırasıyla); Enter: yerleştir, Esc: iptal',
    onPoint(p) { pts.push([p[0], p[1]]); ed.app?.prompt?.(`${pts.length}. nokta alındı — sonraki evirici noktası ya da Enter`); },
    finish() {
      if (L && pts.length) { L.targets = pts; persist(); }
      const r = L ? doPlace(L) : null;
      ed.finishTool(r?.ok ? 'FV yerleşimi çizime işlendi' : 'FV yerleşimi yapılmadı');
    },
  };
});

function openLayoutDlg(L = null) {
  const H = getHost(), { h } = H;
  let after = null;
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, 'GES yerleşimi — modül masaları, sıra aralığı, string kablolama'),
      h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px' }, view(L, { onPlace: (LL, pick) => { after = [LL, pick]; resolve(true); close(); } })),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
  }).then((v) => { if (after) { const [LL, pick] = after; if (pick) startPick(LL); else doPlace(LL); } return v; });
}

// ---------------- sıra aralığı hesabı (bağımsız) ----------------
function pitchView() {
  const H = getHost(), { h, fmt } = H;
  const s = pvlStore();
  const st = (s.pitchCalc ||= { L: 3.46, tilt: 25, azimuth: 180, lat: s.site?.lat ?? 39, from: 10, to: 14 });
  const out = h('div', { 'data-pvl': 'pitch' });
  const render = () => {
    const r = shadingPitch(st);
    if (!r.ok) { out.replaceChildren(...r.errors.map((e) => h('div', { class: 'bad' }, e))); return; }
    out.replaceChildren(
      h('div', { style: 'font-weight:700;margin-top:6px' }, `Sıra adımı d = ${fmt(r.pitch, 3)} m · GCR = ${fmt(r.gcr, 3)} · sınır açısı ${fmt(r.limitAngle, 2)}°`),
      h('div', {}, `Ölçüt günü ${r.date.day}.${r.date.month} (δ = ${fmt(r.declination, 2)}°); en kötü an ${fmt(r.worst.hour, 2)} h: güneş ${fmt(r.worst.elevation, 2)}°, azimut ${fmt(r.worst.azimuth, 2)}°, profil açısı ${fmt(r.worst.profile, 2)}°`),
      h('div', { class: 'muted', style: 'font-size:11px' }, 'd = L·cosβ + L·sinβ·cos(γs − γ)/tan αs ; GCR = L/d ; tan α_lim = L·sinβ/(d − L·cosβ)'),
      ...r.notes.map((n) => h('div', { class: 'muted', style: 'font-size:11px' }, '• ' + n)));
  };
  const num = (k, l) => [h('label', {}, l), h('input', { type: 'number', step: 'any', value: String(st[k] ?? ''), 'data-k': k, oninput: (e) => { st[k] = e.target.value === '' ? null : +e.target.value; persist(); render(); } })];
  const g = h('div', { class: 'prop-grid' }, ...num('L', 'Masa eğik derinliği L [m]'), ...num('tilt', 'Eğim β [°]'), ...num('azimuth', 'Azimut γ [°]'), ...num('lat', 'Enlem [°]'), ...num('from', 'Başlangıç (güneş saati)'), ...num('to', 'Bitiş (güneş saati)'));
  render();
  return h('div', {}, h('div', { style: 'font-weight:700;margin-top:8px' }, 'Sıra aralığı / GCR (kış gündönümü gölge ölçütü)'), g, out);
}

function sunView() {
  const H = getHost(), { h, fmt } = H;
  const s = pvlStore();
  const now = new Date();
  const st = (s.sunCalc ||= { lat: s.site?.lat ?? 39.93, lon: s.site?.lon ?? 32.86, tz: s.site?.tz ?? 3, year: now.getFullYear(), month: 12, day: 21, hour: 12, minute: 0 });
  const out = h('div', { 'data-pvl': 'sun' });
  const render = () => {
    try {
      const p = sunPosition({ ...st, second: 0 }, +st.lat, +st.lon);
      const eot = equationOfTime({ ...st, second: 0 });
      out.replaceChildren(h('div', { style: 'font-weight:700;margin-top:6px' }, `Yükselti ${fmt(p.elevation, 3)}° · azimut ${fmt(p.azimuth, 3)}° · zenit ${fmt(p.zenith, 3)}°`),
        h('div', {}, `Deklinasyon ${fmt(p.declination, 3)}° · saat açısı ${fmt(p.hourAngle, 3)}° · zaman denklemi ${fmt(eot, 2)} dk`),
        h('div', { class: 'muted', style: 'font-size:11px' }, 'Meeus (Astronomical Algorithms böl. 25) düşük doğruluk + kırılma düzeltmesi (1010 mbar, 10 °C); azimut kuzeyden saat yönünde.'));
    } catch (err) { out.replaceChildren(h('div', { class: 'bad' }, String(err?.message || err))); }
  };
  const num = (k, l) => [h('label', {}, l), h('input', { type: 'number', step: 'any', value: String(st[k] ?? ''), 'data-k': k, oninput: (e) => { st[k] = +e.target.value; persist(); render(); } })];
  render();
  return h('div', {}, h('div', { class: 'prop-grid' }, ...num('lat', 'Enlem [°]'), ...num('lon', 'Boylam [°] (doğu +)'), ...num('tz', 'Saat dilimi (UTC+)'), ...num('year', 'Yıl'), ...num('month', 'Ay'), ...num('day', 'Gün'), ...num('hour', 'Saat'), ...num('minute', 'Dakika')), out);
}

// ---------------- komutlar, menü, hesap sekmesi ----------------
registerCommand(['GESYERLES', 'FVYERLES', 'PVLAYOUT', 'GESYERLEŞ'], 'pvlayout');
registerAction('pvlayout', (ed, app) => {
  const H = getHost();
  if ((app || H.app)?.inLayout) { (app || H.app).message?.('GESYERLES paftada kullanılamaz — Model sekmesine geçin', true); return null; }
  const doc = ed.doc;
  const geom = geomFromEntities([...ed.sel].map((id) => doc.items.get(id)?.e), doc.blocks);
  if (!geom) {
    if (pvlStore().layouts.length) return openLayoutDlg();
    (app || H.app)?.message?.('GESYERLES: çatı/arazi sınırını (kapalı polyline) ve varsa engelleri / yol çizgilerini seçip komutu çalıştırın', true);
    return null;
  }
  const L = newLayout(geom);
  return openLayoutDlg(L);
}, { needsSel: true });
registerCommand(['GESSIRA', 'SIRAARALIGI', 'SIRAARALIĞI', 'PVPITCH'], 'pvpitch');
registerAction('pvpitch', () => {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => { f.append(h('h2', {}, 'FV sıra aralığı ve GCR'), pitchView(), h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat'))); });
});
registerCommand(['GUNESKONUM', 'GÜNEŞKONUM', 'SUNPOS'], 'pvsun');
registerAction('pvsun', () => {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => { f.append(h('h2', {}, 'Güneş konumu'), sunView(), h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat'))); });
});
registerMenuItem({ label: 'GES yerleşimi (modül masaları, string)…', kbd: 'GESYERLES', run: () => getHost().editor.run('GESYERLES') });
registerMenuItem({ label: 'FV sıra aralığı / GCR…', kbd: 'GESSIRA', run: () => getHost().editor.run('GESSIRA') });
registerMenuItem({ label: 'Güneş konumu…', kbd: 'GUNESKONUM', run: () => getHost().editor.run('GUNESKONUM') });
registerCalc({ key: 'pvlayout', label: 'GES yerleşimi, sıra aralığı ve güneş konumu', render: () => { const { h } = getHost(); return h('div', {}, view(), sunView()); } });

// VOLTCAD XDATA: yerleşim kimliği ve string adı (DXF'te korunur)
registerXdataField({ key: 'pvLayout', label: 'FV yerleşimi', get: (e) => (typeof e?.pvLayout === 'string' ? e.pvLayout : ''), set: (e, v) => { if (typeof v === 'string' && v.trim()) e.pvLayout = v.trim(); } });
registerXdataField({ key: 'pvString', label: 'FV string', get: (e) => (typeof e?.pvString === 'string' ? e.pvString : ''), set: (e, v) => { if (typeof v === 'string' && v.trim()) e.pvString = v.trim(); } });

// ---------------- metraj ----------------
/** Metraj bölümü: çizimde çıktısı bulunan yerleşimler; modül adedi çizimdeki INSERT'lerden, diğerleri yerleştirme özetinden */
export function pvBoq(doc, layouts = getHost()?.project?.()?.ext?.[KEY]?.layouts || []) {
  const rows = [], notes = [];
  const count = new Map(), free = { n: 0 };
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (e?.type !== 'INSERT' || e.name !== MOD_BLOCK) continue;
    if (e.pvLayout) count.set(e.pvLayout, (count.get(e.pvLayout) || 0) + 1); else free.n++;
  }
  for (const L of layouts) {
    const n = count.get(L.id) || 0;
    if (!n || !L.last?.boq) continue;
    for (const r of L.last.boq) rows.push(r.unit === 'adet' && /^FV modülü/.test(r.item) ? { ...r, qty: n } : r);
    if (n !== L.last.modules) notes.push(`${L.name}: çizimde ${n} modül var, yerleştirmede ${L.last.modules} idi — taşıyıcı ve kablo metrajı için GESYERLES ile yeniden yerleştirin`);
  }
  if (free.n) rows.push({ grp: 'FV yerleşimi', item: 'FV modülü (yerleşim kaydı olmayan)', qty: free.n, unit: 'adet' });
  if (rows.length) notes.push('FV yerleşimi: ray, kelepçe, ayak/kanca adetleri tipik masa kabulleriyle; DC kablo boyları dik açılı güzergâh tahmini (uç iniş payı ve yüzde pay dahil); konnektörler alan kablosu uçları başına bir parça sayılmıştır.');
  return { rows, notes, skipBlocks: [MOD_BLOCK] };
}
registerBoqSection((doc) => pvBoq(doc));

// ---------------- elektrik hesap raporu ----------------
export function reportSection(D, ctx = {}) {
  const layouts = ctx.layouts || getHost()?.project?.()?.ext?.[KEY]?.layouts || [];
  const f = ctx.f || ((v, d = 2) => (v == null || !isFinite(v) ? '—' : (+v).toLocaleString('tr-TR', { maximumFractionDigits: d })));
  for (const L of layouts) {
    if (!L?.report || !L.last) continue;
    const S = L.last, P = L.prm;
    D.heading(`FV yerleşimi — ${L.name}`, 2);
    D.kv([
      ['Modül / masa', `${L.module?.label || 'modül'} ${f(L.module?.length, 3)} × ${f(L.module?.width, 3)} m; masa ${P.nCols} × ${P.nRows} (${P.orient === 'landscape' ? 'yatay' : 'dikey'})`],
      ['Montaj', `${P.mount === 'inplane' ? 'çatı düzleminde' : 'eğimli sehpa'}, eğim ${f(P.tilt, 1)}°, azimut ${f(P.azimuth, 1)}°`],
      ['Sıra adımı', `${f(S.pitch, 3)} m (${S.mode === 'shade' ? `kış gündönümü ${f(P.from, 1)}–${f(P.to, 1)} h gölgesiz` : S.mode === 'gcr' ? 'GCR girdisi' : S.mode === 'inplane' ? 'çatı düzlemi' : 'elle'}); GCR ${f(S.gcr, 3)}; sınır açısı ${f(S.limitAngle, 2)}°`],
      ['Sonuç', `${S.modules} modül, ${S.tables} masa, ${S.rows} sıra${S.kWp != null ? `, ${f(S.kWp, 2)} kWp` : ''}`],
      ...(S.strings ? [['String / DC kablo', `${S.strings.strings} string; ana hat ${f(S.strings.homeRun, 1)} m, köprü ${f(S.strings.jumper, 1)} m, konnektör ${S.strings.connectors}`]] : []),
    ], 8.5, 34);
    for (const n of S.notes || []) D.para('Not: ' + n, 7.6, { color: '0.55 0.4 0.05', gap: 0.3 });
    D.para(NOTE, 7.4, { color: '0.3 0.3 0.35' });
  }
}
registerReportSection(reportSection);
