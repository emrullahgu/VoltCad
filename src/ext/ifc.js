// IFC içe aktarma (Dalga 3, ifcin): mimari altlık, kat kesiti, IfcSpace → oda. Saf mantık src/ifc/*.js; belge
// docs/features/ifcin.md
//   IFCAL / IFCIMPORT / IFCICEAKTAR   IFC dosyası seç → işçide yükle → kat seç → kat kesiti (kilitli IFC-* katmanları)
//   IFCKAT / IFCSTOREY / IFCKATKESITI  yüklü modelden başka bir katın kesiti (aynı katı yeniden keserse eskisinin yerine)
//   IFCMODELLER / IFCMANAGER           modeller: bilgi, 3B göster/gizle, mahalleri oda olarak ver, alan denetimi, kaldır
//   IFCYENILE / IFCRELOAD              kayıtlı modelin dosyasını yeniden bağla (3B ağ ve kesit için; .vcad'de ağ saklanmaz)
//   IFCKALDIR / IFCREMOVE              modeli ve altlığını kaldır (model kaydı + altlık silme tek geri alma adımı)
//   IFCORNEK / IFCSAMPLE               yerleşik KURGUSAL örnek IFC (tanıtım)
// .ifc dosyası Aç / sürükle-bırak ile de içe aktarılır (registerFileImporter).
// Kalıcılık: model özeti (katlar, mahal ayak izleri, kapı/pencere zarfları, yerleşim) .vcad'de belge verisi 'ifc'
// (registerNativeHook); altlık nesneleri çizimdedir, _ifc etiketi DXF 2004'te VOLTCAD XDATA'sında (registerXdataField).
// 3B referans modeli registerView3dProvider (kernel3d) ile collect3D'ye verilir (seçilemez, düzenlenemez; IFC-3B katmanı
// kapalıysa gizlenir). Mahaller registerRoomProvider ile getRooms'a verilir (src/light/room.js değişmez).
import { newItemId } from '../itemid.js';
import {
  registerCommand, registerAction, registerMenuItem, registerFileImporter, registerNativeHook, registerXdataField, registerSysvar, getSysvar,
  registerView3dProvider, registerRoomProvider, registerIfcSource, getHost,
} from '../ext-api.js';
import { createIfcClient } from '../ifc/loader.js';
import { CATEGORIES } from '../ifc/model.js';
import { underlayEntities, underlayLayers, encodeIfcTag, decodeIfcTag, fmtTr } from '../ifc/underlay.js';
import { roomsFromSummary, areaCheck } from '../ifc/spaces.js';
import { sampleIfc } from '../ifc/sample.js';
import { t, tn, tc, numLocale, numIn } from '../i18n.js';
import { girilen } from '../karar.js';

export const LAYER_3D = 'IFC-3B';
/** Eleman türünün arayüz adı (model.js'teki etiketler yalnız işaretlidir) */
const catLabel = (k) => (k === 'window' ? tc('bina', 'Pencere') : CATEGORIES[k] ? t(CATEGORIES[k].label) : k);
const CUT_CATS_DEFAULT = Object.entries(CATEGORIES).filter(([, c]) => c.cut).map(([k]) => k);

registerSysvar('IFCKESITKOT', {
  type: 'real', init: 1.0, scope: 'registry',
  desc: t('IFC kat kesiti yüksekliği: kat kotunun üstünde, metre (varsayılan 1,0 m)'),
  normalize: (v) => { const n = Number(v); if (!(n > -50 && n < 50)) throw new Error(t('IFCKESITKOT −50 … 50 m olmalı')); return n; },
});
registerSysvar('IFCMOTOR', {
  type: 'int', init: 0, values: [0, 1], scope: 'registry',
  desc: t('IFC geometri motoru: 0 yerleşik (varsayılan), 1 web-ifc (kuruluysa; anlamsal model her durumda yerleşik)'),
});

// ---------------------------------------------------------------- durum

let client = null;
const getClient = () => client || (client = createIfcClient());
/** Oturum ağları: model kimliği → {meshes, origin} (dosyadan yüklenmişse) */
const MESH = new Map();
let idSeq = 0;

const docOf = (H = getHost()) => H?.modelDoc || H?.doc;
/** Ü5.9: işçi / pencere beklerken başka çizim sekmesine geçildiyse kesit o çizime eklenmesin */
const sameDoc = (H, doc) => { if (docOf(H) !== doc) throw new Error(t('Başka çizime geçildi; içe aktarma durduruldu.')); };
/** Kesit yalnız modelin yüklü olduğu çizime eklenir */
const ownDoc = (doc, m) => { if (!ifcState(doc).models.includes(m)) throw new Error(t('Başka çizime geçildi; içe aktarma durduruldu.')); };
/** Belge IFC durumu (models: kalıcı model kayıtları) */
export function ifcState(doc) {
  if (!doc) return { models: [] };
  if (!doc._ifc || !Array.isArray(doc._ifc.models)) doc._ifc = { models: [] };
  return doc._ifc;
}
const mmPerUnit = (H = getHost()) => { const u = +H?.unitMm?.(); return u > 0 ? u : 1; };
const say = (m, bad = false) => { const H = getHost(); if (H?.app?.message) H.app.message(m, bad); else H?.toast?.(m, bad); };

registerNativeHook({
  key: 'ifc',
  save: (doc) => {
    const S = doc?._ifc;
    if (!S?.models?.length) return undefined;
    return { v: 1, models: S.models.map((m) => ({ ...m, version: undefined })) };
  },
  load: (doc, data) => {
    if (!doc) return;
    if (!data || !Array.isArray(data.models)) { doc._ifc = null; return; }
    doc._ifc = { models: data.models.filter((m) => m && typeof m.id === 'string' && m.summary).map((m) => ({ rooms: true, show3d: true, imported: [], ...m, version: 1 })) };
  },
});
registerXdataField({
  key: '_ifc', label: t('IFC altlık'),
  get: (e) => (e?._ifc ? encodeIfcTag(e._ifc) || undefined : undefined),
  set: (e, v) => { const tt = decodeIfcTag(v); if (tt) e._ifc = tt; },
});

// ---------------------------------------------------------------- 3B referans modeli

export function view3dScene(api) {
  const doc = api.doc;
  if (!doc) return;
  const L = doc.layers?.get?.(LAYER_3D);
  if (L && (L.off || L.frozen)) return;
  for (const m of ifcState(doc).models) {
    if (m.show3d === false) continue;
    const S = MESH.get(m.id);
    if (!S) continue;
    const k = m.place?.k || 1000, ox = m.place?.ox || 0, oy = m.place?.oy || 0;
    const [gx, gy, gz] = S.origin;
    for (const g of S.meshes) {
      const col = api.colorOf ? api.colorOf({ layer: LAYER_3D, color: g.color, e: null }) : g.color;
      const P = g.positions;
      const arr = new Array(P.length);
      for (let i = 0; i < P.length; i += 3) { arr[i] = (P[i] + gx) * k + ox; arr[i + 1] = (P[i + 1] + gy) * k + oy; arr[i + 2] = (P[i + 2] + gz) * k; }
      api.triArray(col, arr);
    }
  }
}
registerView3dProvider({ scene: view3dScene });

// ---------------------------------------------------------------- odalar

const roomCache = new WeakMap();
/** Belgedeki IFC odaları (yalnız kesiti alınmış katlar, "oda olarak ver" açık modeller) */
export function ifcRooms(doc) {
  const out = [];
  for (const m of ifcState(doc).models) {
    if (m.rooms === false || !m.imported?.length) continue;
    const key = `${m.version || 0}|${m.imported.map((x) => x.storey).join(',')}|${m.place?.k}|${m.place?.ox}|${m.place?.oy}`;
    let c = roomCache.get(m);
    if (!c || c.key !== key) {
      const k = m.place?.k || 1000;
      const list = roomsFromSummary(m.summary, { model: m.id, storeys: m.imported.map((x) => x.storey), dx: (m.place?.ox || 0) / k, dy: (m.place?.oy || 0) / k });
      c = { key, list };
      roomCache.set(m, c);
    }
    for (const r of c.list) out.push({ ...r, model: m.id });
  }
  return out;
}
registerRoomProvider((ctx) => ifcRooms(ctx?.doc || docOf()).map((r) => r.room).filter(Boolean));
// sonraki birimler (IFC4 dışa aktarma, çakışma) için model kaynağı (ext-api d3b/ifcin)
registerIfcSource((ctx) => ifcState(ctx?.doc || docOf()).models.map((m) => ({ id: m.id, name: m.name, summary: m.summary, place: { ...m.place }, imported: m.imported.slice(), mesh: MESH.get(m.id) || null })));

// ---------------------------------------------------------------- yükleme

/**
 * IFC baytlarını yükler ve model kaydı oluşturur (ya da reuse kimlikli kaydı günceller).
 * @returns {Promise<object>} model kaydı
 */
export async function loadIfc(name, bytes, { reuse = null, onProgress = null, H = getHost() } = {}) {
  const doc = docOf(H);
  const S = ifcState(doc);
  const id = reuse?.id || `ifc${Date.now().toString(36)}${(++idSeq).toString(36)}`;
  const size = bytes?.byteLength ?? bytes?.length ?? 0;
  const C = getClient();
  const engine = +getSysvar('IFCMOTOR', 0) === 1 ? 'web-ifc' : 'builtin';
  // kopya işçiye devredilir (çağıranın tamponu boşalmaz)
  const data = typeof bytes === 'string' ? bytes : bytes instanceof ArrayBuffer ? bytes.slice(0) : ArrayBuffer.isView(bytes) ? bytes.slice().buffer : new Uint8Array(bytes).buffer;
  const res = await C.load(id, data, { name, engine, onProgress });
  sameDoc(H, doc);
  MESH.set(id, { meshes: res.meshes, origin: res.summary.origin });
  const k = 1000 / mmPerUnit(H);
  let m = reuse ? S.models.find((x) => x.id === reuse.id) : null;
  if (m) {
    Object.assign(m, { name, file: name, size, summary: res.summary, engine: res.engine, version: (m.version || 0) + 1 });
  } else {
    m = { id, name, file: name, size, summary: res.summary, engine: res.engine, place: { k, ox: 0, oy: 0 }, imported: [], rooms: true, show3d: true, at: new Date().toISOString(), version: 1 };
    const { attach, detach } = modelHooks(doc, m, S.models.length), noLayer = !doc.layers?.has?.(LAYER_3D);
    attach();
    if (noLayer) doc.addLayer?.(LAYER_3D, '#b0b0b0', { locked: true });
    doc.commit?.(`${t('IFC modeli')}: ${name}`, [], { undo: detach, redo: attach });
  }
  if (!doc.layers?.has?.(LAYER_3D)) doc.addLayer?.(LAYER_3D, '#b0b0b0', { locked: true });
  doc.dirty = true; // model kaydı çizimle saklanır: kat kesiti alınmasa da kapatırken sorulur
  H?.updateTitle?.();
  for (const w of res.warnings || []) say(`IFC: ${w}`, true);
  return m;
}

/** Model kaydını çizime koyan / çizimden alan geri alma kancaları (at: listedeki yeri) */
function modelHooks(doc, m, at) {
  const detach = () => { const S = ifcState(doc); S.models = S.models.filter((x) => x !== m && x.id !== m.id); m.version = (m.version || 0) + 1; };
  const attach = () => {
    const S = ifcState(doc);
    if (!S.models.some((x) => x.id === m.id)) S.models.splice(at >= 0 ? Math.min(at, S.models.length) : S.models.length, 0, m);
    m.version = (m.version || 0) + 1;
  };
  return { attach, detach };
}

/**
 * Kat kesitini çizer: aynı model + kat için önceki altlık silinir, yenisi eklenir (tek geri alma adımı). Model kaydının
 * imported listesi geri al / yinele ile birlikte güncellenir.
 * @param {object} m model kaydı
 * @param {{storey: string, z?: number, cats?: string[], labels?: boolean, onlyStorey?: boolean}} o
 */
export async function cutStorey(m, { storey, z = null, cats = CUT_CATS_DEFAULT, labels = true, onlyStorey = false, H = getHost() } = {}) {
  const doc = docOf(H);
  const st = m.summary.storeys.find((s) => s.gid === storey);
  if (!st) throw new Error(t('Kat bulunamadı'));
  if (!MESH.has(m.id)) throw new Error(t('Model ağı bellekte yok — önce IFCYENILE ile dosyayı yeniden bağlayın'));
  const zc = z ?? st.elevation + (+getSysvar('IFCKESITKOT', 1.0) || 1.0);
  ownDoc(doc, m); // kat seçimi penceresi açıkken sekme değişmiş olabilir
  const cut = await getClient().cut(m.id, { z: zc, cats, storey, onlyStorey });
  sameDoc(H, doc);
  const spaces = m.summary.spaces.filter((sp) => sp.storey === storey);
  const { k, ox, oy } = m.place;
  const { ents, counts, warnings } = underlayEntities(cut, { model: m.id, storey, k, ox, oy, spaces, labels });
  // katmanlar (kilitli)
  const LS = underlayLayers();
  for (const e of ents) {
    if (!doc.layers.has(e.layer)) doc.addLayer(e.layer, LS.get(e.layer) || '#b0b0b0', { locked: true });
    else doc.layers.get(e.layer).locked = true;
  }
  const old = [];
  for (const [id, it] of doc.items) if (it.e?._ifc?.m === m.id && it.e._ifc.s === storey) old.push([id, it.e]);
  const changes = [...old.map(([id, e]) => ({ id, before: structuredClone(e), after: null })), ...ents.map((e) => ({ id: allocId(doc), before: null, after: e }))];
  const prev = m.imported.slice();
  const next = [...m.imported.filter((x) => x.storey !== storey), { storey, z: zc, at: new Date().toISOString() }];
  const apply = (list) => { m.imported = list.slice(); m.version = (m.version || 0) + 1; };
  apply(next);
  if (changes.length) doc.commit(t('IFC kat kesiti: {name} ({n})', { name: st.name, n: ents.length }), changes, { undo: () => apply(prev), redo: () => apply(next) });
  H?.renderLayers?.();
  return { ents: ents.length, counts, warnings, z: zc, open: cut.open, storey: st };
}

function allocId(doc) { let id; do id = newItemId(); while (doc.items.has(id)); return id; }

/**
 * Modeli ve altlığını kaldırır: altlık silme ve model kaydı tek geri alma adımıdır (commit kancaları kaydı geri koyar /
 * yeniden kaldırır). 3B ağ ve işçi önbelleği bırakılır; geri alınan modelin 3B görünümü ve yeni kesiti için IFCYENILE gerekir.
 */
export function removeModel(m, { H = getHost() } = {}) {
  const doc = docOf(H);
  const ids = [];
  for (const [id, it] of doc.items) if (it.e?._ifc?.m === m.id) ids.push(id);
  const { attach, detach } = modelHooks(doc, m, ifcState(doc).models.indexOf(m));
  doc.commit(t('IFC modeli kaldırıldı: {name}', { name: m.name }), ids.map((id) => ({ id, before: structuredClone(doc.items.get(id).e), after: null })), { undo: attach, redo: detach });
  detach();
  MESH.delete(m.id);
  try { getClient().drop(m.id).catch(() => {}); } catch { /* yok say */ }
  return ids.length;
}

// ---------------------------------------------------------------- arayüz

const fmtN = (v, d = 0) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));
function pickFile() {
  const desk = typeof window !== 'undefined' ? window.desktop : null;
  if (desk?.openFile) return desk.openFile([{ name: t('IFC modeli'), extensions: ['ifc'] }]).then((f) => (f ? { name: f.name, data: new Uint8Array(f.data) } : null));
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.ifc';
    inp.onchange = async () => { const f = inp.files?.[0]; resolve(f ? { name: f.name, data: new Uint8Array(await f.arrayBuffer()) } : null); };
    inp.click();
  });
}

function summaryLines(m) {
  const S = m.summary;
  const c = S.counts;
  const cats = Object.entries(c.byCat || {}).map(([k, n]) => `${catLabel(k)} ${n}`).join(', ');
  const un = Object.entries(S.stats?.unsupported || {}).slice(0, 6).map(([k, n]) => `${k} ×${n}`).join(', ');
  const ap = Object.entries(S.stats?.approx || {}).slice(0, 6).map(([k, n]) => `${k} ×${n}`).join(', ');
  return [
    `${S.schema} · ${S.project || t('(adsız proje)')}${S.building ? ` · ${S.building}` : ''} · ` + t('uzunluk birimi {unit}', { unit: S.units.lengthName || 'METRE' }) + (S.units.found ? '' : t(' (varsayılan)')),
    t('{v} örnek · {v2} eleman ({cats}) · {v3} mahal · {v4} üçgen · motor: {v5}', { v: fmtN(c.entities), v2: fmtN(c.elements), cats: cats || '—', v3: fmtN(c.spaces), v4: fmtN(c.triangles), v5: m.engine === 'web-ifc' ? 'web-ifc' : t('yerleşik') }),
    un ? t('Desteklenmeyen geometri (atlandı): {un}', { un }) : '',
    ap ? t('Yaklaşık geometri: {ap}', { ap }) : '',
    S.stats?.truncated ? tn('Dosya bozuk ya da aşırı karmaşık: {v} elemanın geometrisi kısaltıldı', S.stats.truncated, { v: fmtN(S.stats.truncated) }) : '',
    c.noGeom ? tn('{v} elemanın gövde geometrisi yok', c.noGeom, { v: fmtN(c.noGeom) }) : '',
  ].filter(Boolean);
}

/** Kat seçim diyaloğu → seçilen ayarlarla kesit */
export function storeyDialog(m, H = getHost()) {
  const { h } = H;
  const S = m.summary;
  if (!S.storeys.length) { say(t('IFC modelinde kat (IfcBuildingStorey) yok'), true); return Promise.resolve(null); }
  const k0 = m.place.k;
  return H.openDlg((f, resolve, close) => {
    const done = new Set(m.imported.map((x) => x.storey));
    const sel = h('select', {}, ...S.storeys.map((s, i) => h('option', { value: s.gid, selected: i === 0 }, t('{name} — kot {elev} m · {nElements} eleman · {nSpaces} mahal', { name: s.name + (s.longName ? ` (${s.longName})` : ''), elev: fmtTr(s.elevation, 2), nElements: s.nElements, nSpaces: s.nSpaces }) + (done.has(s.gid) ? t(' · kesit var') : ''))));
    const zIn = h('input', { type: 'number', step: '0.05', value: String(+getSysvar('IFCKESITKOT', 1.0)) });
    const checks = Object.entries(CATEGORIES).filter(([, c]) => c.layer && c.layer !== CATEGORIES.space.layer).map(([key, c]) => ({ key, cb: h('input', { type: 'checkbox', checked: !!c.cut }) , c }));
    const only = h('input', { type: 'checkbox', checked: false });
    const labels = h('input', { type: 'checkbox', checked: true });
    const rooms = h('input', { type: 'checkbox', checked: m.rooms !== false });
    const show3d = h('input', { type: 'checkbox', checked: m.show3d !== false });
    const first = !m.imported.length;
    const place = h('select', { disabled: !first }, h('option', { value: 'keep', selected: true }, t('IFC koordinatlarını koru')), h('option', { value: 'origin' }, t('Model sınır kutusunun köşesini orijine taşı')));
    f.append(h('h2', {}, t('IFC kat kesiti — {name}', { name: m.name })),
      ...summaryLines(m).map((tt) => h('p', { class: 'muted' }, tt)),
      h('label', {}, t('Kat'), sel),
      h('div', { class: 'row' }, h('label', {}, t('Kesit yüksekliği (kat kotunun üstü, m)'), zIn), h('label', {}, t('Yerleşim'), place)),
      h('div', { class: 'row', style: 'flex-wrap:wrap' }, ...checks.map(({ key, cb, c }) => h('label', { class: 'chk' }, cb, `${catLabel(key)} (${c.layer})`))),
      h('label', { class: 'chk' }, only, t('Yalnız bu kata bağlı elemanlar (kesiti geçen diğer katların elemanları hariç)')),
      h('label', { class: 'chk' }, labels, t('Mahal adı ve alanı yazılsın (IFC-MAHAL)')),
      h('label', { class: 'chk' }, rooms, t('Mahaller oda modeli olarak verilsin (RADYOZITE, ARMYERLES … görür; ODAUF / ODAYUZEY çizimde ODA yoksa)')),
      h('label', { class: 'chk' }, show3d, t('3B görünümde referans model gösterilsin (IFC-3B katmanı)')),
      h('p', { class: 'note' }, tn('Altlık kilitli IFC-* katmanlarına yazılır; aynı katın kesiti yeniden alınırsa eskisinin yerine geçer. Ölçek: 1 m = {v} çizim birimi.', k0, { v: fmtN(k0, 3) })),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          const z = girilen(zIn, getSysvar('IFCKESITKOT', 1.0), H.toast);
          if (z == null) return;
          resolve({ storey: sel.value, h: z, cats: checks.filter((x) => x.cb.checked).map((x) => x.key), onlyStorey: only.checked, labels: labels.checked, rooms: rooms.checked, show3d: show3d.checked, place: place.value });
          close();
        } }, t('Kesiti çiz'))));
  });
}

/** Diyalog seçimini uygular */
export async function applyStoreyChoice(m, r, H = getHost()) {
  if (!r) return null;
  m.rooms = !!r.rooms; m.show3d = r.show3d !== false; m.version = (m.version || 0) + 1;
  if (r.place === 'origin' && !m.imported.length && m.summary.bbox) { m.place.ox = -m.summary.bbox[0] * m.place.k; m.place.oy = -m.summary.bbox[1] * m.place.k; }
  const st = m.summary.storeys.find((s) => s.gid === r.storey);
  const z = Number.isFinite(r.h) ? st.elevation + r.h : null;
  const res = await cutStorey(m, { storey: r.storey, z, cats: r.cats, labels: r.labels, onlyStorey: r.onlyStorey, H });
  const parts = Object.entries(res.counts).map(([k2, n]) => `${catLabel(k2)} ${n}`).join(', ');
  const nRooms = m.rooms ? ifcRooms(docOf(H)).filter((x) => x.model === m.id && x.storey === r.storey && x.room).length : 0;
  say(tn('IFC kat kesiti ({name}, z = {v} m): {ents} nesne — {v2}{v3}{v4}{v5}', res.ents, { name: res.storey.name, v: fmtTr(res.z, 2), ents: res.ents, v2: parts || t('kesişen eleman yok'), v3: m.rooms ? tn(' · {nRooms} oda', nRooms, { nRooms }) : '', v4: res.open ? tn(' · {open} açık kesit (açık ağ)', res.open, { open: res.open }) : '', v5: res.warnings.length ? ' · ' + res.warnings.join('; ') : '' }));
  return res;
}

/** Dosya baytlarından içe aktarma akışı */
export async function importBytes(name, bytes, { reuse = null, H = getHost() } = {}) {
  const t0 = Date.now(), doc = docOf(H);
  H?.toast?.(t('{name} yükleniyor (arka planda)…', { name }));
  let lastPct = -1;
  const m = await loadIfc(name, bytes, { reuse, H, onProgress: (p) => { const pct = Math.round((p.frac || 0) * 100); if (pct >= lastPct + 25) { lastPct = pct; H?.toast?.(`IFC ${p.phase === 'parse' ? 'okunuyor' : 'geometri'}: %${pct}`); } } });
  const c = m.summary.counts;
  say(t('IFC yüklendi: {name} — {schema}, {n} kat, {elements} eleman, {spaces} mahal ({v} sn)', { name, schema: m.summary.schema, n: m.summary.storeys.length, elements: c.elements, spaces: c.spaces, v: numIn(t, (Date.now() - t0) / 1000, 1) }));
  if (reuse) return m;
  const r = await storeyDialog(m, H);
  if (r) { sameDoc(H, doc); await applyStoreyChoice(m, r, H); }
  return m;
}

function pickModel(H, title) {
  const S = ifcState(docOf(H));
  if (!S.models.length) { say(t('Belgede IFC modeli yok — önce IFCAL'), true); return Promise.resolve(null); }
  if (S.models.length === 1) return Promise.resolve(S.models[0]);
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const sel = h('select', {}, ...S.models.map((m, i) => h('option', { value: m.id, selected: i === 0 }, tn('{name} ({schema}, {n} kat)', m.summary.storeys.length, { name: m.name, schema: m.summary.schema }))));
    f.append(h('h2', {}, title), h('label', {}, t('Model'), sel), h('div', { class: 'actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
      h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(S.models.find((m) => m.id === sel.value) || null); close(); } }, t('Seç'))));
  });
}

function managerDialog(H = getHost()) {
  const { h } = H;
  const doc = docOf(H);
  const S = ifcState(doc);
  if (!S.models.length) { say(t('Belgede IFC modeli yok — IFCAL ile içe aktarın'), true); return; }
  H.openDlg((f, resolve, close) => {
    const box = h('div', { style: 'max-height:460px;overflow:auto' });
    const render = () => {
      box.replaceChildren(...ifcState(doc).models.map((m) => {
        const live = MESH.has(m.id);
        const chk = (key, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: m[key] !== false, onchange: (e) => { const v = e.target.checked, set = (x) => { m[key] = x; m.version = (m.version || 0) + 1; }; set(v); doc.commit(`IFC: ${label}`, [], { undo: () => set(!v), redo: () => set(v) }); } }), label);
        const rows = areaCheck(m.summary);
        const imp = m.imported.map((x) => m.summary.storeys.find((s) => s.gid === x.storey)?.name || x.storey).join(', ');
        return h('div', { class: 'result', style: 'margin:6px 0' },
          h('b', {}, m.name), live ? '' : h('span', { class: 'muted' }, t(' — 3B ağ bellekte yok (IFCYENILE)')),
          ...summaryLines(m).map((tt) => h('div', { class: 'muted' }, tt)),
          h('div', {}, t('Kesiti alınan katlar: {imp}', { imp: imp || '—' })),
          h('div', { class: 'row' }, chk('show3d', t('3B referans')), chk('rooms', t('Mahaller oda olarak'))),
          rows.length ? h('details', {}, h('summary', {}, t('Mahal alanları ({n}) — IfcQuantityArea karşılaştırması', { n: rows.length })),
            h('table', { class: 'grid' }, h('tr', {}, h('th', {}, t('Mahal')), h('th', {}, t('Taban alanı m²')), h('th', {}, t('IFC miktarı m²')), h('th', {}, t('Fark'))),
              ...rows.map((r) => h('tr', {}, h('td', {}, r.name || r.gid), h('td', {}, fmtTr(r.area, 2)), h('td', {}, r.qArea == null ? '—' : fmtTr(r.qArea, 2)), h('td', {}, r.dev == null ? '—' : `%${fmtTr(r.dev * 100, 2)}`))))) : null,
          h('div', { class: 'actions' },
            h('button', { class: 'btn small', type: 'button', disabled: !live, onclick: async () => { close(); resolve(null); try { await applyStoreyChoice(m, await storeyDialog(m, H), H); } catch (err) { say(err.message, true); } } }, t('Kat kesiti…')),
            h('button', { class: 'btn small', type: 'button', onclick: async () => { close(); resolve(null); await relink(m, H); } }, t('Dosyayı yeniden bağla…')),
            h('button', { class: 'btn small', type: 'button', onclick: () => { const n = removeModel(m, { H }); say(tn('IFC modeli kaldırıldı ({n} altlık nesnesi silindi)', n)); H.saveProject?.(); render(); } }, t('Kaldır'))));
      }));
    };
    render();
    f.append(h('h2', {}, t('IFC modelleri')), box,
      h('p', { class: 'note' }, t('IFC salt okunur altlıktır: kat kesiti kilitli IFC-* katmanlarına yazılır, 3B model seçilemez. .vcad dosyasına model özeti (katlar, mahaller) kaydedilir; 3B ağ kaydedilmez, açılışta dosya yeniden bağlanabilir.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}

async function relink(m, H = getHost()) {
  const f = await pickFile();
  if (!f) return;
  try { await importBytes(f.name, f.data, { reuse: m, H }); say(t('IFC modeli yeniden bağlandı: {name}', { name: f.name })); } catch (err) { say(t('IFC yüklenemedi: {message}', { message: err.message }), true); }
}

registerCommand(['IFCAL', 'IFCIMPORT', 'IFCICEAKTAR', 'IFCİÇEAKTAR'], 'ifcImport');
registerCommand(['IFCKAT', 'IFCSTOREY', 'IFCKATKESITI', 'IFCKATKESİTİ'], 'ifcStorey');
registerCommand(['IFCMODELLER', 'IFCMANAGER', 'IFCLISTE', 'IFCLİSTE'], 'ifcManager');
registerCommand(['IFCYENILE', 'IFCYENİLE', 'IFCRELOAD'], 'ifcRelink');
registerCommand(['IFCKALDIR', 'IFCREMOVE'], 'ifcRemove');
registerCommand(['IFCORNEK', 'IFCÖRNEK', 'IFCSAMPLE'], 'ifcSample');

registerAction('ifcImport', async () => {
  const f = await pickFile();
  if (!f) return;
  try { await importBytes(f.name, f.data); } catch (err) { say(t('IFC yüklenemedi: {message}', { message: err.message }), true); }
});
registerAction('ifcStorey', async () => {
  const H = getHost();
  try { const m = await pickModel(H, t('IFC kat kesiti')); if (m) await applyStoreyChoice(m, await storeyDialog(m, H), H); } catch (err) { say(err.message, true); }
});
registerAction('ifcManager', () => managerDialog());
registerAction('ifcRelink', async () => { const H = getHost(); const m = await pickModel(H, t('IFC dosyasını yeniden bağla')); if (m) await relink(m, H); });
registerAction('ifcRemove', async () => {
  const H = getHost();
  const m = await pickModel(H, t('IFC modelini kaldır'));
  if (!m) return;
  const n = removeModel(m, { H });
  say(tn('IFC modeli kaldırıldı: {name} ({n} altlık nesnesi silindi)', n, { name: m.name }));
});
registerAction('ifcSample', async () => {
  try { await importBytes('ornek-ofis.ifc', new TextEncoder().encode(sampleIfc().text)); } catch (err) { say(t('IFC örneği yüklenemedi: {message}', { message: err.message }), true); }
});

registerFileImporter('ifc', async (name, buffer, ctx = {}) => {
  try { ctx.ensureDrawing?.(); await importBytes(name, buffer); } catch (err) { say(t('IFC yüklenemedi: {message}', { message: err.message }), true); }
});

registerMenuItem({ label: t('IFC içe aktar — mimari altlık, kat kesiti, mahaller (IFCAL)…'), kbd: 'IFCAL', run: () => getHost().editor.run('IFCAL') });
registerMenuItem({ label: t('IFC kat kesiti — başka kat (IFCKAT)…'), kbd: 'IFCKAT', run: () => getHost().editor.run('IFCKAT') });
registerMenuItem({ label: t('IFC modelleri — 3B, odalar, alan denetimi (IFCMODELLER)…'), kbd: 'IFCMODELLER', run: () => getHost().editor.run('IFCMODELLER') });

export const _internal = { MESH, getClient, setClient: (c) => { client = c; }, CUT_CATS_DEFAULT, allocId };
