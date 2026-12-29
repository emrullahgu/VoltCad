// FV yerleşimi (Dalga 2e-8): GESYERLES penceresi, sıra aralığı / GCR hesabı, güneş konumu, string kablolama ve metraj.
// Saf mantık: src/pv/sun.js, src/pv/rowshade.js, src/pv/layout.js, src/pv/cabling.js. Belge: docs/features/pvlayout.md
//   GESYERLES, FVYERLES, PVLAYOUT       seçili kapalı sınır (+ engeller, yangın/bakım yolları) içine modül masaları yerleştirir
//   GESSIRA, SIRAARALIGI, PVPITCH       kış gündönümü gölge ölçütüyle sıra adımı, GCR, sınır açısı (hesap penceresi)
//   GUNESKONUM, GÜNEŞKONUM, SUNPOS      tarih/saat/yer için güneş yükselti ve azimutu
// Arazi üzerinde yerleşim (L.terrain varken): src/pv/terrainlayout.js, yüzeyler src/ext/pvterrain.js. Belge: docs/features/pvterrain.md
// Kalıcılık: yerleşim kayıtları pano projesinin eklenti verisinde (extData('pvlayout') → .vcad); çizime işlenen modül
// INSERT'leri, masa sınırları ve kablo hatları VOLTCAD XDATA'sında yerleşim kimliği (pvLayout) ve string adı (pvString) taşır.
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerCalc, registerReportSection, registerBoqSection, registerXdataField, extData, getHost, registry,
} from '../ext-api.js';
import { layoutArray, LAYOUT_DEFAULTS, arrayFrame, ringArea, cleanRing, pointInRing } from '../pv/layout.js';
import { shadingPitch } from '../pv/rowshade.js';
import { assignStrings, stringSlots, slotId, structureBoq, boqRows, CABLING_DEFAULTS, STRUCT_DEFAULTS, PATTERNS, PATTERN_LABEL } from '../pv/cabling.js';
import { setRunStale, setLayoutDiff } from '../pv/elecdesign.js';
import { registerPack } from '../rules.js';
import { layoutTerrain, terrainRoute, terrainSummary, whyText, whyKey } from '../pv/terrainlayout.js';
import { moduleInsert } from '../pv/tableplane.js';
import { volumeBetween } from '../pv/terrain.js';
import { terrainState, terrainList, isTerrainEntity, unitless } from './pvterrain.js';
import { ocsAxes } from '../ocs.js';
import { sunPosition, equationOfTime, takvimdeVar } from '../pv/sun.js';
import { normalizeDesign } from '../pv/strings.js';
import { pathOf } from '../modify2.js';
import { newId } from '../editor.js';
import { S as CAT } from './catalog.js';
import { sectionVerdict } from '../rules/calcfind.js';
import { t, tOut, tn, N_, numLocale, getLang, getOutLang, localeNum, fmtNum, tcOut } from '../i18n.js';
import { girilen, sayi, pozitif, alanDenetimi, kararMetni } from '../karar.js';
import { todayIso, savedOut, nameOut } from '../i18nout.js';
import { hashStr } from '../light/scenes.js';

const KEY = 'pvlayout';
export const MOD_BLOCK = 'VC_FV_MODUL';
export const LAYERS = { mod: 'FV-MODUL', table: 'FV-MASA', cable: 'FV-KABLO', string: 'FV-STRING' };
/** Arazili yerleşimde boş bırakılan masa yerleri; katman yalnız gerektiğinde açılır. ground: altında arazi verisi yok, other: gölge ya da sınır dışı */
export const HOLE_LAYERS = { ground: 'FV-MASA-ARAZIYOK', other: 'FV-MASA-BOS' };
const LAYER_COLORS = { [LAYERS.mod]: '#3399ff', [LAYERS.table]: '#8080ff', [LAYERS.cable]: '#ff8000', [LAYERS.string]: '#ffff00' };
const INV_COLORS = [1, 3, 5, 6, 4, 2, 30, 140, 210];
/** Arazide kırmızı "uygun değil", turuncu "kontrol edilemedi" demektir: evirici rengi olarak kullanılmaz */
const INV_COLORS_T = INV_COLORS.filter((c) => c !== 1 && c !== 30);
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
    try { for (const id of doc.order || []) { const tt = doc.items.get(id)?.e?.pvLayout; if (tt) used.add(tt); } } catch { /* belge yok */ }
  }
  let n = Math.max(+s.seq || 0, 0) + 1;
  for (const id of used) { const m = /^gy-(\d+)$/.exec(id); if (m && +m[1] >= n) n = +m[1] + 1; }
  s.seq = n;
  return n;
}

const sameRing = (a, b) => a?.length === b?.length && a.every((p, i) => Math.abs(p[0] - b[i][0]) <= 1e-6 * Math.max(1, Math.abs(p[0])) && Math.abs(p[1] - b[i][1]) <= 1e-6 * Math.max(1, Math.abs(p[1])));
let scanNow = null;
/** Aynı işte (bir hesap, bir kural denetimi, bir pencere yenilemesi) çizim bir kez taranır; iş bitince sonuç bırakılır, arada işlenen adım da yeniden taratır */
function once(doc, k, fn) {
  const iz = [doc, doc.undoStack?.at(-1), doc.redoStack?.length, doc.items.size, doc.grid?.ver];
  if (!scanNow || iz.some((v, i) => v !== scanNow.iz[i])) { scanNow = { iz, m: new Map() }; queueMicrotask(() => { scanNow = null; }); }
  if (!scanNow.m.has(k)) scanNow.m.set(k, fn());
  return scanNow.m.get(k);
}
/** Kalıcı kimlik → nesne */
const byUid = (doc) => once(doc, 'uid', () => { const m = new Map(); for (const it of doc.items.values()) if (it.e?.uid) m.set(it.e.uid, it.e); return m; });
/** Aynı noktalar mı: DXF 15 anlamlı hane yazar; kaydedip açmanın bu yuvarlaması sınırı (ve hesabın izini) değiştirmez. Pay 4 400 000 m'de 0,0004 mm */
const samePts = (a, b) => Array.isArray(b) && a.length === b.length && a.every((p, i) => p.length === b[i].length && p.every((v, k) => v === b[i][k] || Math.abs(v - b[i][k]) <= 1e-13 * Math.max(Math.abs(p[0]), Math.abs(p[1]))));
/** Kaydın geometrisi, kaynak nesnelerin (geom.src UID'leri) şimdiki biçimiyle: taşınan sınır / engel izlenir, silinen engel ve yol düşer */
export function liveGeom(L, doc = getHost()?.modelDoc || getHost()?.doc) {
  const g = L.geom || {}, src = g.src;
  if (!src || !doc?.items) return g;
  const by = byUid(doc);
  const closedNow = (uid) => !!uid && !!curveOf(by.get(uid), doc.blocks)?.closed;
  const now = (uid, old) => { if (!uid) return old; const e = by.get(uid); if (!e) return null; const x = curveOf(e, doc.blocks); return x ? (samePts(x.pts, old) ? old : x.pts) : old; };
  const keep = (list, uids, get, put) => {
    const out = [], ids = [];
    (list || []).forEach((v, i) => { const r = now(uids?.[i], get(v)); if (r) { out.push(put(v, r)); ids.push(uids?.[i] || null); } });
    return [out, ids];
  };
  const [obstacles, o] = keep(g.obstacles, src.o, (v) => v, (v, r) => r), [paths0, p0] = keep(g.paths, src.p, (v) => v.pts, (v, r) => ({ ...v, pts: r }));
  // eski kayıtta yol sayılmış kapalı nesne (elips, uçları birleşen çizgi) engeldir
  const paths = [], p = [];
  paths0.forEach((v, i) => { if (closedNow(p0[i])) { obstacles.push(v.pts); o.push(p0[i]); } else { paths.push(v); p.push(p0[i]); } });
  return { ...g, boundary: now(src.b, g.boundary) || g.boundary, obstacles, paths, src: { b: src.b, o, p } };
}
/** Yerleşimin izlenen sınır nesnesi çizimden silinmiş mi (kayıttaki eski biçimle yerleştirme yapılmaz) */
export function boundaryGone(L, doc = getHost()?.modelDoc || getHost()?.doc) {
  const uid = L?.geom?.src?.b;
  if (!uid || !doc?.items) return false;
  return !byUid(doc).has(uid);
}
/** Çizimdeki FV modülleri: yerleşim kimliği ('' = kimliksiz) → {n, str: string adı → modül sayısı}; metraj, verim ve string ataması aynı sayımı kullanır */
export function drawnModules(doc = getHost()?.modelDoc || getHost()?.doc) {
  const m = new Map();
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e;
    if (e?.type !== 'INSERT' || e.name !== MOD_BLOCK) continue;
    const k = Math.max(1, e.columnCount || 1) * Math.max(1, e.rowCount || 1), key = e.pvLayout || ''; // MINSERT
    if (!m.has(key)) m.set(key, { n: 0, str: new Map() });
    const q = m.get(key);
    q.n += k;
    if (e.pvString) q.str.set(e.pvString, (q.str.get(e.pvString) || 0) + k);
  }
  return m;
}
/** STRING tasarımına bağlı yerleşim kayıtları */
const linkedLayouts = (designId) => pvlStore().layouts.filter((L) => L.strings?.source === 'design' && L.strings.designId === designId);
/** Aynı tasarımın öteki yerleşimlerinde çizili string adları (bir string iki çatıda birden kurulmaz) */
function takenStrings(L, doc) {
  if (L.strings?.source !== 'design') return null;
  const other = linkedLayouts(L.strings.designId).filter((x) => x.id !== L.id);
  if (!other.length) return null;
  const drawn = drawnModules(doc);
  return new Set(other.flatMap((x) => [...(drawn.get(x.id)?.str.keys() || [])]));
}
/** Aynı çatı / arazi sınırının mevcut kaydı (sınır nesnesi ya da biçimi aynı): engel eklenince ikinci yerleşim açılıp modüller iki kez sayılmasın */
function layoutOnRoof(geom) {
  const s = pvlStore(), hit = s.layouts.filter((L) => (geom.src?.b && L.geom?.src?.b === geom.src.b) || sameRing(L.geom?.boundary, geom.boundary));
  return hit.find((L) => L.id === (curId || s.cur)) || hit.find((L) => L.placed) || hit[0] || null;
}
/** Mevcut kaydın geometrisini seçimle yeniler; seçilmeyen ama çizimde duran eski engel ve yollar korunur.
 *  Sonradan arazi kaynağı olan eğri engel ya da yol olarak kalmaz: UID'si gone listesine yazılır. @returns {number} korunan sayısı */
export function updateGeom(L, geom, doc = getHost()?.doc, gone = []) {
  const old = liveGeom(L, doc), g = clone(geom), land = new Set();
  g.src ||= { b: null, o: [], p: [] };
  if (terrainList().length) for (const it of doc?.items?.values() || []) if (it.e?.uid && !it.e.pvLayout && isTerrainEntity(it.e)) land.add(it.e.uid);
  const isLand = (u) => !!u && land.has(u) && !!gone.push(u);
  let kept = 0;
  (old.obstacles || []).forEach((r, i) => { const u = old.src?.o?.[i] || null; if (isLand(u)) return; if ((u && g.src.o.includes(u)) || g.obstacles.some((x) => sameRing(x, r))) return; g.obstacles.push(r); g.src.o.push(u); kept++; });
  (old.paths || []).forEach((r, i) => { const u = old.src?.p?.[i] || null; if (isLand(u)) return; if ((u && g.src.p.includes(u)) || g.paths.some((x) => sameRing(x.pts, r.pts)) || (u && g.src.o.includes(u))) return; g.paths.push(r); g.src.p.push(u); kept++; });
  L.geom = g;
  persist();
  return kept;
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
    id: `gy-${n}`, name: name || tOut('GES yerleşimi {no}', { no: n }), geom: clone(geom), prm: p,
    module: { ...SAMPLE_MODULE, sample: true, label: tOut('Örnek modül (kurgusal ölçüler)') },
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
  const newModule = (L.module?.catId || null) !== (d.moduleId || null) && (L.strings?.source === 'design' || L.module?.dimsFrom === 'catalog');
  L.strings = { ...L.strings, source: 'design', designId: d.id };
  L.strings.sync = designKey(d);
  if (d.module?.Pmax_W) Object.assign(L.module ||= {}, { Pmax_W: d.module.Pmax_W, label: d.moduleLabel || d.moduleId || t('Tasarım modülü'), catId: d.moduleId || null });
  const dm = dims || (d.moduleId ? catalogDims(d.moduleId) : null);
  // katalogda mekanik ölçü yoksa örnek ölçüler kurgusal kalır (uyarı sürer); kullanıcı ölçü girince kalkar
  if (dm) Object.assign(L.module, dm, { dimsFrom: 'catalog', sample: false });
  // başka modül, katalogda ölçüsü yok: eski modülün ölçüleri yeni modülünmüş gibi sessizce kullanılmasın
  else if (newModule) Object.assign(L.module, { sample: true, dimsFrom: null });
  return L;
}
const designKey = (d) => `${d.moduleId || ''}|${d.module?.Pmax_W ?? ''}`;
const CONFLICT = N_('Yerleşimdeki modül ({a}, {pa}) bağlı STRING tasarımındakinden ({b}, {pb}) farklı; kWp yerleşimdeki güçle hesaplandı — GESYERLES penceresinde geçerli olanı seçin');
const CONFLICT_NOP = N_('Yerleşimdeki modülün ({a}) gücü yazılı değil, bağlı STRING tasarımındaki {b}, {pb}; kWp hesaplanamadı — GESYERLES penceresinde geçerli olanı seçin');
const KEPT = N_('Modül iki kayıtta farklı bırakıldı: yerleşim (GESYERLES) {a}, {pa}; STRING {b}, {pb}. Yerleşimin kWp değeri birincisiyle, STRING, GESDC ve GESVERIM ikincisiyle hesaplanır');
const DIMS = N_('Yerleşimdeki modül ölçüleri ({a} m) STRING tasarımındaki modülün katalog ölçülerinden ({b} m) farklı; masalar yerleşimdeki ölçülerle kuruldu — GESYERLES penceresinde geçerli olanı seçin');
const DIMS_KEPT = N_('Modül ölçüleri iki kayıtta farklı bırakıldı: yerleşim (GESYERLES) {a} m, katalog {b} m; masalar birincisiyle kuruldu');
/** "Yerleşimdekini koru" kararının izi: iki kayıttan biri sonradan değişirse karar düşer */
const keepKey = (L, d) => JSON.stringify([designKey(d), fin(L.module?.Pmax_W), L.module?.catId || null, fin(L.module?.length), fin(L.module?.width)]);
/**
 * Yerleşimin modülü (güç, kayıt, ölçü) bağlı tasarımınkinden farklıysa hangisinin geçerli olduğu bilinemez (güç elle yazılmış da
 * olabilir, eski de kalmış olabilir): değer değiştirilmez, iki değer gösterilir ve kullanıcı seçer. Eşleme izi (sync) karşılaştırmayı
 * atlatmaz; yalnız tasarım sonradan değiştiyse (iz eski) yerleşim zaten onu izleyecektir (syncDesign).
 * @param {Function} [tr] t (arayüz dili) ya da tOut (çıktı dili)
 * @returns {{d:object, text:string, kept:boolean, elec:boolean}|null} kept: kullanıcı farkı bilerek bıraktı (yazılmaya devam eder); elec: güç ya da modül farklı
 */
export function designConflict(L, tr = t) {
  if (L?.strings?.source !== 'design') return null;
  const d = pvDesigns().find((x) => x.id === L.strings.designId), m = L.module || {};
  if (!d?.module || (L.strings.sync != null && L.strings.sync !== designKey(d))) return null;
  const power = d.module.Pmax_W > 0 && +m.Pmax_W !== +d.module.Pmax_W, other = !!m.catId && !!d.moduleId && m.catId !== d.moduleId, kept = L.strings.keep === keepKey(L, d);
  if (!power && !other) {
    const c = d.moduleId && !m.sample ? catalogDims(d.moduleId) : null, far = (k) => fin(m[k]) != null && Math.abs(m[k] - c[k]) > 5e-4, S = (x) => `${fmtNum(+x.length, 3)} × ${fmtNum(+x.width, 3)}`;
    return c && (far('length') || far('width')) ? { d, kept, elec: false, text: tr(kept ? DIMS_KEPT : DIMS, { a: S(m), b: S(c) }) } : null;
  }
  const W = (v) => (v > 0 ? `${fmtNum(+v, 1)} W` : '?'), name = (id, label) => label || id || '?';
  return { d, kept, elec: true, text: tr(kept && m.Pmax_W > 0 ? KEPT : m.Pmax_W > 0 ? CONFLICT : CONFLICT_NOP, { a: name(m.catId, m.label), pa: W(m.Pmax_W), b: name(d.moduleId, d.moduleLabel), pb: W(d.module.Pmax_W) }) };
}
/** designConflict kararı: tasarımın modülü alınır (true) ya da yerleşimdeki değer korunur (false) */
export function resolveDesign(L, take) {
  const c = designConflict(L);
  if (c && take) linkDesign(L, c.d); else if (c) Object.assign(L.strings, { sync: designKey(c.d), keep: keepKey(L, c.d) });
  return L;
}
/** STRING tasarımında modül sonradan değiştiyse yerleşimin modül gücü / ölçüleri de güncellenir (kWp eski modülde kalmasın) */
export function syncDesign(L) {
  if (L?.strings?.source !== 'design') return L;
  const d = pvDesigns().find((x) => x.id === L.strings.designId);
  if (!d?.module) return L;
  if (L.strings.sync == null) { if (designConflict(L)?.elec) return L; L.strings.sync = designKey(d); }
  if (L.strings.sync === designKey(d)) return L;
  return linkDesign(L, d);
}

/** Bağlı STRING tasarımı projeden silinmiş mi */
const designGone = (L) => L?.strings?.source === 'design' && !pvDesigns().some((x) => x.id === L.strings.designId);
/** Yerleşim kaydının string düzeni (tasarım bağlıysa tasarımın config'i) */
export function stringPlan(L) {
  if (designGone(L)) return { ns: 0, stringsPerMppt: 0, mppts: 1, nInv: 1 }; // pencerede görünmeyen elle değerlerle string kurulmaz
  if (L.strings?.source === 'design') {
    const d = pvDesigns().find((x) => x.id === L.strings.designId);
    if (d?.config) { // STRING ve GESDC ile aynı yorum (boş Np, MPPT başına düzen, kullanılan MPPT)
      const { mppts, nInv } = normalizeDesign(d).config, m = mppts[0];
      return mppts.every((x) => x.ns === m.ns && x.np === m.np) ? { ns: m.ns, stringsPerMppt: m.np, mppts: mppts.length, nInv } : { config: { mppts, nInv } };
    }
  }
  return { ns: L.strings?.ns, stringsPerMppt: L.strings?.stringsPerMppt, mppts: L.strings?.mppts, nInv: L.strings?.nInv };
}

/** Yerleşim yapılan en büyük sınır alanı [km²]. Bundan büyüğü pratikte yanlış çizim birimidir ve milyonlarca masa programı kilitler */
const MAX_KM2 = 10;
/**
 * Hesap: kayıt → yerleşim + string + taşıyıcı (metre). Saf değil (tasarım arar) ama DOM'suz; testlerde doğrudan çağrılır.
 * @param {object} L yerleşim kaydı; @param {number} [k] çizim birimi → m
 */
export function computeLayout(L, k = toM(), doc = getHost()?.modelDoc || getHost()?.doc) {
  syncDesign(L);
  if (boundaryGone(L, doc)) return { layout: { ok: false, errors: [t('Yerleşimin çatı / arazi sınırı çizimden silinmiş: silmeyi geri alın ya da yeni sınırı seçip GESYERLES komutunu çalıştırın')], notes: [], tables: [], modules: [], rows: [], totals: null }, cabling: null, structure: null };
  const sc = (r) => (r || []).map((p) => [p[0] * k, p[1] * k]);
  const g = liveGeom(L, doc); // yerleşim izi (placeKey) de bu biçimden: taşınan sınırın sonucu eski yerin olmasın
  const input = {
    ...L.prm,
    boundary: sc(g.boundary), obstacles: (g.obstacles || []).map(sc), paths: (g.paths || []).map((p) => ({ pts: sc(p.pts), width: p.width })),
    module: L.module,
  };
  const km2 = Math.abs(ringArea(input.boundary)) / 1e6;
  if (km2 > MAX_KM2) return { layout: { ok: false, errors: [t('Yerleşim sınırı {a} km²: en çok {max} km² hesaplanır. Çizim birimini ve sınırı denetleyin', { a: numIn(getLang())(km2, km2 < 100 ? 1 : 0), max: MAX_KM2 })], notes: [], tables: [], modules: [], rows: [], totals: null }, cabling: null, structure: null };
  const ground = L.terrain ? onTerrain(L, input, k, doc) : null, layout = ground ? ground.layout : layoutArray(input);
  if (L.module?.sample) layout.notes.unshift(t('Modül ölçüleri ({length} × {width} m) örnek değerdir, seçilen modüle ait değildir — veri sayfasındaki ölçüleri girin', { length: fmtNum(L.module.length, 3), width: fmtNum(L.module.width, 3) }));
  const conflict = designConflict(L);
  if (conflict) layout.notes.unshift(conflict.text);
  if (designGone(L)) layout.notes.unshift(t('Bağlı STRING tasarımı projede yok: string ve DC kablo hesaplanmadı — GESYERLES penceresinde tasarım seçin ya da düzeni elle girin'));
  if (!layout.ok) return { layout, cabling: null, structure: null };
  const cabling = assignStrings(layout, stringPlan(L), { ...L.cab, targets: sc(L.targets), taken: takenStrings(L, doc), ...(ground ? { route: terrainRoute(ground.st.tin, layout) } : {}) });
  const structure = structureBoq(ground ? { tables: layout.tables.map((q) => ({ ...q, w: q.W })) } : layout, L.prm.mount, L.struct); // ray ve ayak, masanın eğik genişliğinden
  if (!ground) return { layout, cabling, structure };
  const { st, base, volume } = ground;
  return { layout, cabling, structure, terrain: { st, base, sum: { ...terrainSummary(layout, st.tin, { name: st.T.name, key: st.key, kinds: st.T.rule?.kinds, zErr: st.T.zErr, G: L.terrain, volume, stats: st.stats }), clear: layout.terrain.stats.clear } } };
}

// ---------------- arazi üzerinde yerleşim ----------------
/** Arazi seçilince kayda yazılan ayarlar; düz kayıtta alanın kendisi yoktur. Boş sınır null'dur: değer önerilmez, denetimi kontrol edilemedi yazılır */
export const TERRAIN_DEFAULTS = Object.freeze({
  id: null, follow: 'row', tauMax: null, guMax: null, gvMax: null, cMin: null, footF: null, footR: null, legMin: null, legMax: null, pitchMax: null,
  cont: true, stepMax: null, kinkMax: null, skipBad: false, legClass: null, drive: null, baseId: null, pad: null, compact: null,
});
/** Yerleşimi yüzeye oturtur; id boşsa düz zemine döner (alan silinir) */
export function setTerrain(L, id) {
  if (id) L.terrain = { ...TERRAIN_DEFAULTS, ...L.terrain, id }; else delete L.terrain;
  return L;
}
const terrainName = (id, L) => terrainList().find((x) => x.id === id)?.name || (L?.last?.terrain?.id === id && L.last.terrain.name) || id;
/** Hesaba giren arazi ayarları: pencerede görünmeyen alan (seçili kipte kullanılmayan sınır) hesabı durdurmaz */
const usedTerrain = (L) => ({ ...L.terrain, ...(['gcr', 'manual'].includes(L.prm?.pitchMode) ? { pitchMax: null } : {}), ...(L.terrain.follow === 'step' ? { tauMax: null } : {}) });
/** Son iki arazili hesap (pencere, çizim ve özet aynı sonucu kullanır) ve son iki hacim (sınır alanları değişince yeniden hesaplanmaz) */
const layouts2 = [], volumes2 = [];
function last2(list, sig, make) {
  let hit = list.find((x) => x.sig === sig);
  if (!hit) { hit = { sig, v: make() }; list.unshift(hit); list.length = Math.min(list.length, 2); }
  return hit.v;
}
/** @returns {{layout: object, st: object|null, base: object|null, volume: object|null}} arazi kullanılamıyorsa layout.ok false: düz zemin hesabına düşülmez */
function onTerrain(L, input, k, doc) {
  const G = usedTerrain(L), st = terrainState(G.id, doc, k), base = G.baseId ? terrainState(G.baseId, doc, k) : null, fail = (e) => ({ st, base, volume: null, layout: { ok: false, errors: [e], notes: [], tables: [], modules: [], rows: [], holes: [], totals: null, terrain: null } });
  if (!st) return fail(t('Arazi yüzeyi bulunamadı: {ad}. GESARAZI ile yeniden seçin; düz zemin hesabı yapılmadı', { ad: terrainName(G.id, L) }));
  if (st.state === false || !st.tin) return fail(t('Arazi yüzeyi kullanılamıyor: {ad} — {liste}. GESARAZI ile düzeltin; düz zemin hesabı yapılmadı', { ad: st.T.name, liste: st.reasons.join('; ') }));
  const env = { zErr: st.T.zErr, state: st.state, supportSpacing: L.struct?.supportSpacing };
  const layout = last2(layouts2, JSON.stringify([getLang(), k, input, G, env, st.key]), () => layoutTerrain(input, st.tin, G, env));
  const volume = layout.ok && G.baseId ? { name: terrainName(G.baseId), ...last2(volumes2, JSON.stringify([getLang(), k, input.boundary, G.id, G.baseId, st.key, st.state, base && [base.key, base.state, base.reasons]]), () => earthwork(G, st, base, input.boundary)) } : null;
  if (volume) { const b = volume.state ? earthBalance(volume.cut, volume.fill, G.compact) : null; volume.balance = b == null ? null : +b.toFixed(4); }
  const notes = [...layout.notes, ...st.warnings.map((uyari) => t('Arazi yüzeyi: {uyari}', { uyari }))];
  if (st.state === null) notes.unshift(t('Arazi yüzeyi onay bekliyor: {liste}. Yerleşim taslaktır', { liste: st.reasons.join('; ') }));
  return { st, base, volume, layout: { ...layout, notes } };
}
/** Kazı-dolgu dengesi [m³]: kazı × sıkışma çarpanı − dolgu; artı: artan toprak. Çarpan ya da hacim bilinmiyorsa null */
export const earthBalance = (cut, fill, compact) => { const c = pozitif(compact); return c == null || !Number.isFinite(cut) || !Number.isFinite(fill) ? null : cut * c - fill; };
/** Mevcut zeminden yerleşimin oturduğu yüzeye, yerleşim sınırı içinde. state true: iki yüzey de onaylı ve sınırın tamamı karşılaştırıldı */
function earthwork(G, st, base, ring) {
  const none = (why) => ({ state: null, why, cut: null, fill: null, net: null, area: null, uncovered: null });
  if (G.baseId === G.id) return none(t('mevcut zemin ile yerleşim yüzeyi aynı kayıt'));
  if (!base) return none(t('mevcut zemin yüzeyi bulunamadı'));
  if (base.state === false || !base.tin) return none(base.reasons.join('; '));
  const v = volumeBetween(base.tin, st.tin, ring), r = (x) => (Number.isFinite(x) ? +x.toFixed(4) : null);
  if (!Number.isFinite(v.net)) return none(t('iki yüzey yerleşim sınırının içinde örtüşmüyor'));
  const state = base.state === true && st.state === true && !(v.uncovered > 0) ? true : null;
  return { state, why: base.state === true && st.state === true ? null : t('yüzey onaylı değil'), cut: r(v.cut), fill: r(v.fill), net: r(v.net), area: r(v.area), uncovered: r(v.uncovered) };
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
const ensureHoleLayers = (doc, holes = []) => { for (const [n, c, on] of [[HOLE_LAYERS.ground, '#808080', (h) => h.why === 'ground'], [HOLE_LAYERS.other, '#a0a0a0', (h) => h.why !== 'ground']]) if (holes.some(on) && !doc.layers.has(n)) doc.addLayer(n, c); };
const ensureLayers = (doc) => { for (const n of Object.values(LAYERS)) if (!doc.layers.has(n)) doc.addLayer(n, LAYER_COLORS[n]); };

/**
 * Yerleşim çizim nesneleri (çizim birimi). Modül = birim kare blok, xScale/yScale = plan ölçüleri, dönüş = sıra ekseni.
 * @returns {object[]} nesneler
 */
export function layoutEntities(L, res, k = toM()) {
  const { layout, cabling } = res;
  const E = [];
  if (!layout?.ok) return E;
  if (layout.terrain) return terrainEntities(L, res, k);
  const inv = 1 / k, rot = layout.frame.thetaU;
  const strOf = new Map();
  for (const s of cabling?.strings || []) for (const m of s.modules) strOf.set(m, s);
  for (const m of layout.modules) {
    const [x, y] = m.corners[0];
    const s = strOf.get(m.id);
    E.push({ type: 'INSERT', layer: LAYERS.mod, colorIndex: s ? INV_COLORS[s.inv % INV_COLORS.length] : 256, name: MOD_BLOCK, insertionPoint: { x: x * inv, y: y * inv, z: 0 }, xScale: m.w * inv, yScale: m.d * inv, zScale: 1, rotation: rot, columnCount: 1, rowCount: 1, pvLayout: L.id, pvString: s ? s.id : '' });
  }
  for (const tt of layout.tables) E.push({ type: 'LWPOLYLINE', layer: LAYERS.table, colorIndex: 256, flag: 1, constantWidth: 0, vertices: tt.corners.map(([x, y]) => ({ x: x * inv, y: y * inv, bulge: 0 })), pvLayout: L.id });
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

/** Masa sonucunun rengi: uygun katman renginde, uygun değil kırmızı, kontrol edilemedi turuncu */
const TABLE_COLOR = (state) => (state === true ? 256 : state === false ? 1 : 30);
/** Kablo noktalarında arazi verisi olmayan köşe (z NaN) komşu iki bilinen kot arasında doğru üzerinde çizilir; uçta son bilinen kot. Yalnız gösterimdir: boyu planda sayılır */
function drawnZ(pts) {
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const known = pts.map((p, i) => i).filter((i) => Number.isFinite(pts[i][2]));
  return pts.map(([x, y, z], i) => {
    if (Number.isFinite(z)) return [x, y, z];
    const a = known.filter((j) => j < i).pop(), b = known.find((j) => j > i);
    if (a == null || b == null) return [x, y, a == null && b == null ? 0 : pts[a ?? b][2]];
    return [x, y, pts[a][2] + ((pts[b][2] - pts[a][2]) * (s[i] - s[a])) / (s[b] - s[a] || 1)];
  });
}
/** Ana hattın çizim noktaları. Hedef modülün tam altındaysa planda boy yoktur: hat zeminden modüle düşey çizilir */
const homePts = (pts, c) => (pts.length === 1 ? [[c[0], c[1], Number.isFinite(pts[0][2]) ? pts[0][2] : c[2]], c] : drawnZ(pts));
/** Arazili yerleşimin çizim nesneleri: modül, masa, string ve kablo gerçek kotlarındadır */
function terrainEntities(L, { layout, cabling, terrain }, k) {
  const E = [], inv = 1 / k, F = arrayFrame(layout.frame.azimuth, layout.frame.northDeg), strOf = new Map(), P = ([x, y, z]) => ({ x: x * inv, y: y * inv, z: z * inv });
  const line = (layer, colorIndex, pts, closed, o = {}) => ({ type: 'POLYLINE3D', layer, colorIndex, flag: closed ? 9 : 8, vertices: pts.map(P), pvLayout: L.id, ...o });
  for (const s of cabling?.strings || []) for (const m of s.modules) strOf.set(m, s);
  for (const m of layout.modules) {
    const s = strOf.get(m.id), q = moduleInsert(layout.tables[m.table].plane, m.s0, m.t0, m.W, m.D, F.toWorld, ocsAxes), o = q.insertionPoint;
    E.push({ type: 'INSERT', layer: LAYERS.mod, colorIndex: layout.tables[m.table].state === false ? 1 : s ? INV_COLORS_T[s.inv % INV_COLORS_T.length] : 256, name: MOD_BLOCK, ...q, insertionPoint: P([o.x, o.y, o.z]), xScale: q.xScale * inv, yScale: q.yScale * inv, columnCount: 1, rowCount: 1, pvLayout: L.id, pvString: s ? s.id : '' });
  }
  for (const q of layout.tables) E.push(line(LAYERS.table, TABLE_COLOR(q.state), q.corners.map(([x, y], i) => [x, y, q.cornersZ[i]]), true));
  for (const q of layout.holes) E.push({ type: 'LWPOLYLINE', layer: q.why === 'ground' ? HOLE_LAYERS.ground : HOLE_LAYERS.other, colorIndex: 8, flag: 1, constantWidth: 0, vertices: q.corners.map(([x, y]) => ({ x: x * inv, y: y * inv, bulge: 0 })), pvLayout: L.id });
  if (!cabling?.ok) return E;
  const th = Math.max(0.05, layout.table.along * 0.22) * inv, route = terrainRoute(terrain.st.tin, layout);
  for (const s of cabling.strings) {
    const T = cabling.targets[Math.min(s.inv, cabling.targets.length - 1)], col = INV_COLORS_T[s.inv % INV_COLORS_T.length], ms = s.modules.map((id) => layout.modules[id]), c0 = ms[0].center3;
    E.push(line(LAYERS.string, col, ms.map((m) => m.center3), false, { pvString: s.id }));
    [ms[0], ms[ms.length - 1]].forEach((m, i) => { const pts = homePts(route(m, T, 'home').pts, m.center3); if (pts.length > 1) E.push(line(LAYERS.cable, col, pts, false, { pvString: `${s.id}${i ? '−' : '+'}` })); });
    E.push({ type: 'TEXT', layer: LAYERS.string, colorIndex: col, text: s.id, startPoint: { x: c0[0] * inv, y: c0[1] * inv }, endPoint: { x: c0[0] * inv, y: c0[1] * inv }, elevation: c0[2] * inv, textHeight: th, rotation: layout.frame.thetaU, xScale: 1, halign: 1, valign: 2, pvLayout: L.id, pvString: s.id });
  }
  return E;
}

// ---------------- yerleştirme izi ----------------
const SIG_PARTS = { g: N_('çatı sınırı ya da engel'), m: N_('modül'), s: N_('string düzeni'), l: N_('yerleşim ayarları'), t: N_('evirici / toplama noktası'), c: N_('kablo ve taşıyıcı ayarları'), a: N_('arazi yüzeyi ya da sınırları') /* yalnız arazili kayıtta */ };
/**
 * Yerleştirme sonucunu belirleyen girdilerin izi, parça parça ("parça:özet" listesi): sınır ve engel nesnelerinin şimdiki biçimi,
 * modül, bağlı STRING tasarımının düzeni, ayarlar; arazili kayıtta yüzeylerin izi, durumu ve arazi ayarları. Kayıt değişmez.
 */
function placeKey(L0, doc = getHost()?.modelDoc || getHost()?.doc, k = toM()) {
  const L = syncDesign(clone({ ...L0, last: null })), m = L.module || {}, { src, ...g } = liveGeom(L, doc);
  const parts = { g: [+k.toPrecision(9), g, ...(boundaryGone(L, doc) ? ['silindi'] : [])], m: modPart(m), s: stringSlots(stringPlan(L)).slots, l: L.prm, t: L.targets || [], c: [L.cab, L.struct] };
  if (L.terrain) { const iz = (id) => { const st = terrainState(id, doc, k); return st ? [st.key || 'yok', st.state] : ['yok']; }; parts.a = [...iz(L.terrain.id), L.terrain.baseId ? iz(L.terrain.baseId) : null, L.terrain]; }
  return Object.keys(SIG_PARTS).filter((p) => p in parts).map((p) => `${p}:${hashStr(JSON.stringify(parts[p]))}`).join('.');
}
export { placeKey as layoutKey };
const modPart = (m) => [fin(m.length), fin(m.width), fin(m.Pmax_W), m.label || ''];
/** Çizimdeki yerleşim, kaydın (ve bağlı tasarımın) şimdikinden başka bir modülle mi kuruldu; gücü aynı olan başka modül de yakalanır */
const otherModule = (L) => hasKey(L.last) && L.last.key.split('.')[1] !== `m:${hashStr(JSON.stringify(modPart(syncDesign(clone({ ...L, last: null })).module || {})))}`;
/** Çizilen çıktının türleri: modül, masa, string ve kablo hattı. Yazılar ve boş yer işaretleri sayılmaz (hiçbir sayıya girmezler) */
const OUT_PARTS = { m: N_('modül'), t: N_('masa'), s: N_('string hattı'), c: N_('kablo hattı') };
const outPart = (e, terrain) => (e.type === 'INSERT' ? (e.name === MOD_BLOCK ? 'm' : null)
  : !e.vertices ? null : e.pvString ? (/[+−]$/.test(e.pvString) ? 'c' : 's') : (e.type === 'POLYLINE3D') === terrain ? 't' : null); // arazide LWPOLYLINE boş bırakılan yerdir
/**
 * Yerleşim nesnelerinin özeti: tür → [adet, Σx, Σy, Σz, Σx², Σy², Σxy, Σboy (modülde boyut ve dönüş), köşe sayısı], o noktasına göre. Adlar, katman, renk ve
 * sıra girmez; toplamlar payla karşılaştırıldığından dosyaya yazıp okumanın yuvarlaması "değişti" saydırmaz (kesme özeti saydırırdı).
 */
function outSums(ents, id, terrain, o) {
  const S = {};
  for (const e of ents) {
    if (e?.pvLayout !== id) continue;
    const p = outPart(e, terrain);
    if (!p) continue;
    const q = (S[p] ||= [0, 0, 0, 0, 0, 0, 0, 0, 0]), add = (v, z) => { const x = v.x - o[0], y = v.y - o[1]; q[8]++; q[1] += x; q[2] += y; q[3] += z || 0; q[4] += x * x; q[5] += y * y; q[6] += x * y; };
    if (p === 'm') {
      const X = e.extrusionDirection, r = e.rotation || 0;
      q[0] += Math.max(1, e.columnCount || 1) * Math.max(1, e.rowCount || 1); add(e.insertionPoint, e.insertionPoint.z);
      q[7] += (e.xScale ?? 1) * (Math.cos(r) + 2 * Math.sin(r)) + 3 * (e.yScale ?? 1) + (X ? X.x + 2 * X.y : 0);
      continue;
    }
    const V = e.vertices, n = V.length;
    q[0]++;
    for (let i = 0; i < n; i++) { add(V[i], V[i].z ?? e.elevation); const b = V[i + 1] || (e.flag & 1 ? V[0] : null); if (b) q[7] += Math.hypot(b.x - V[i].x, b.y - V[i].y, (b.z || 0) - (V[i].z || 0)); }
  }
  return S;
}
/** Yerleştirme anındaki özet, kaydın yanında ayrı durur (last'ın biçimi ve metraj satırları değişmez); başka bir yerleştirmenin özeti kullanılmaz */
const outOf = (L) => { const O = pvlStore().out?.[L.id]; return O && O.key === L.last.key ? O : null; };
/** v büyüklüğündeki koordinatın DXF'e 15 anlamlı haneyle yazılınca alabileceği en büyük yuvarlama (UTM'de mm çiziminde 0,000005 mm; binlerce köşede birikir) */
const roundErr = (v) => (v > 0 ? 0.5 * 10 ** (Math.floor(Math.log10(v)) - 14) : 0);
const drawnSums = (L, doc, o) => once(doc, JSON.stringify([L.id, !!L.last.terrain, o]), () => outSums(docEnts(doc), L.id, !!L.last.terrain, o));
function* docEnts(doc) { for (const id of doc.order) yield doc.items.get(id)?.e; }
/**
 * Yerleştirilen çıktı sonradan silinmiş, taşınmış ya da çoğaltılmışsa {text, run}, yoksa null; run — kablo boyları artık bu çizimin değil. Karşılaştırma
 * çizimin kendisiyledir: Geri Al / Yinele ayrıca izlenmez. Özeti (pvlStore().out) olmayan eski kayıtta yalnız kesin bilinen aranır: eksik ya da
 * fazla modül, eksik kablo, sınırın büsbütün dışında duran modül.
 */
export function outputDiff(L, doc = getHost()?.modelDoc || getHost()?.doc, tr = tOut) {
  const S0 = L?.last;
  if (!L?.placed || !S0?.modules || !doc?.order) return null;
  const O = outOf(L), now = drawnSums(L, doc, O?.o || [0, 0]), list = [], Z = [0, 0, 0, 0, 0, 0, 0, 0];
  let more = false, run = false;
  const say = (p, text) => { list.push(text); if (p !== 't') run = true; };
  const count = (p, n, n0) => { if (n > n0) more = true; say(p, tr(N_('{v}: çizimde {a}, yerleştirmede {b}'), { v: tr(OUT_PARTS[p]), a: n, b: n0 })); };
  const moved = (p) => say(p, tr(N_('{v}: yeri ya da biçimi değişmiş'), { v: tr(OUT_PARTS[p]) }));
  if (O) for (const p of Object.keys(OUT_PARTS)) {
    const a = O[p] || Z, b = now[p] || Z, n = b[8] || 1, S2 = a[4] + a[5], q = roundErr(Math.max(Math.abs(O.o[0]), Math.abs(O.o[1])) + 3 * Math.sqrt(S2 / n)), e1 = (O.tol || 1e-3) + n * q, e2 = e1 + 1e-11 * S2 + 2 * q * Math.sqrt(2 * n * S2);
    if (a[0] !== b[0]) count(p, b[0], a[0]);
    else if (a.some((v, i) => i < 8 && !(Math.abs(v - b[i]) <= (i > 3 && i < 7 ? e2 : e1)))) moved(p);
  } else {
    const n = now.m?.[0] || 0, need = 2 * (S0.strings?.strings || 0), c = now.c?.[0] || 0;
    if (n !== S0.modules) count('m', n, S0.modules);
    else if (awayFrom(L, doc)) moved('m');
    if (c < need) count('c', c, need);
  }
  if (!list.length) return null;
  return { run, text: tr(more ? N_('{name}: çizimdeki yerleşim yerleştirmeden sonra değişti ({list}); fazlası kopya olabilir. Kayıttaki sayı, boy ve sonuçlar yalnız ilk yerleştirmenindir — GESYERLES ile yeniden yerleştirin (kopya da silinir) ya da değişikliği geri alın')
    : N_('{name}: çizimdeki yerleşim yerleştirmeden sonra değişti ({list}). Kayıttaki sayı, boy ve sonuçlar eski çizime aittir — değişikliği geri alın ya da GESYERLES ile yeniden yerleştirin'), { name: L.name, list: list.join('; ') }) };
}
/** Sınırın çevreleyen dikdörtgeninin dışında (bir modül boyu payla) duran modül var mı: böylesini program hiç yerleştirmez */
function awayFrom(L, doc) {
  const ring = liveGeom(L, doc).boundary || [];
  if (ring.length < 3) return false;
  const g = 2 * Math.max(fin(L.module?.length) || 0, fin(L.module?.width) || 0, 1) / toM(), lim = [0, 1].map((i) => { let a = Infinity, b = -Infinity; for (const p of ring) { a = Math.min(a, p[i]); b = Math.max(b, p[i]); } return [a - g, b + g]; });
  for (const e of docEnts(doc)) if (e?.type === 'INSERT' && e.name === MOD_BLOCK && e.pvLayout === L.id && !lim.every(([a, b], i) => { const v = worldXY(e)[i]; return v >= a && v <= b; })) return true;
  return false;
}
/** Modülün eklenme noktası planda (arazideki eğik modül kendi düzleminde yazılıdır) */
const worldXY = (e) => { const p = e.insertionPoint, X = e.extrusionDirection, A = X && ocsAxes(X); return A ? ['x', 'y'].map((q) => p.x * A.x[q] + p.y * A.y[q] + (p.z || 0) * A.n[q]) : [p.x, p.y]; };
const hasKey = (last) => typeof last?.key === 'string' && last.key.startsWith('g:');
/**
 * Yerleştirilmiş çıktı şimdiki girdilere mi ait: '' | değişen girdileri adıyla yazan uyarı. İzi olmayan eski kayıt yeniden hesaplanıp
 * özetiyle karşılaştırılır. Çizimdeki çıktının kendisi silinmiş, taşınmış ya da çoğaltılmışsa o da yazılır (outputDiff).
 */
export function layoutStale(L, doc = getHost()?.modelDoc || getHost()?.doc, tr = tOut) {
  const out = L?.last && outputDiff(L, doc, tr)?.text;
  return [inputStale(L, doc, tr), out].filter(Boolean).join(' · ');
}
function inputStale(L, doc, tr) {
  if (!L?.last) return '';
  let list;
  if (hasKey(L.last)) { const old = L.last.key.split('.'), now = placeKey(L, doc).split('.'); list = Object.keys(SIG_PARTS).filter((p, i) => now[i] !== old[i]).map((p) => tr(SIG_PARTS[p])); }
  else {
    const c = clone(L), r = computeLayout(c, undefined, doc), T = r.layout.totals, S = r.cabling?.ok ? r.cabling.totals : null, eq = (a, b) => a == null || Math.abs(a - (b ?? 0)) <= 1e-6 * Math.max(1, Math.abs(a));
    list = boundaryGone(c, doc) ? [tr(SIG_PARTS.g)] : r.layout.ok && !(eq(L.last.modules, T.modules) && eq(L.last.pitch, r.layout.pitch.pitch) && eq(L.last.strings?.strings, S?.strings) && eq(L.last.strings?.homeRun, S?.homeRun)) ? [tr(SIG_PARTS.l)] : [];
  }
  return list.length ? tr(N_('{name}: yerleştirmeden sonra değişti ({list}). Çizim, metraj ve rapor eski yerleşimi gösterir — GESYERLES ile yeniden yerleştirin'), { name: L.name, list: list.join(', ') }) : '';
}
/**
 * STRING tasarımına bağlı yerleşimlerin çizimde duran modülleri tasarımla eşleşmiyorsa {have, need, dup, miss}: modül sayıları,
 * birden çok kez kurulmuş ve hiç kurulmamış string adları
 */
export function layoutGap(designId, doc = getHost()?.modelDoc || getHost()?.doc) {
  const s = linkedLayouts(designId).filter((L) => L.last?.modules != null);
  if (!s.length) return null;
  const drawn = drawnModules(doc), { slots } = stringSlots(stringPlan(s[0])), str = new Map();
  for (const L of s) for (const [id, n] of drawn.get(L.id)?.str || []) str.set(id, (str.get(id) || 0) + n);
  const have = s.reduce((a, L) => a + (drawn.get(L.id)?.n || 0), 0), need = slots.reduce((a, x) => a + x.ns, 0);
  const dup = slots.filter((x) => str.get(slotId(x)) > x.ns).map(slotId), miss = slots.filter((x) => !str.has(slotId(x))).map(slotId);
  return have !== need || dup.length || miss.length ? { have, need, dup, miss } : null;
}

/**
 * STRING tasarımı ile ona bağlı yerleşimler arasındaki bütün farklar (modül, ölçü, sayı, string): penceresi, raporu, metrajı ya da verimi
 * tasarımı veya yerleşimi gösteren her yer bunu yazar. open: hangi modülün geçerli olduğu seçilmemiş, elektrik sonucu kesin değildir
 * @returns {{kind:'c'|'k'|'p'|'g'|'o', text:string, open:boolean, gap?:boolean}[]} kind: seçilmemiş, bilerek bırakılmış, eski modülle yerleştirilmiş, sayı / string, çizimdeki çıktı değişmiş (layoutStale de yazar)
 */
export function designDiffs(designId, tr = t, doc = getHost()?.modelDoc || getHost()?.doc) {
  const d = pvDesigns().find((x) => x.id === designId), out = [], list = d ? linkedLayouts(designId) : [];
  if (!list.length) return out;
  const drawn = drawnModules(doc);
  for (const L of list) {
    const o = outputDiff(L, doc, tr);
    if (o) out.push({ kind: 'o', open: false, text: o.text });
    const c = designConflict(L, tr), S = L.last, W0 = S?.kWp > 0 && S.modules > 0 ? (S.kWp * 1000) / S.modules : null, W1 = d.module?.Pmax_W;
    if (c) out.push({ kind: c.kept ? 'k' : 'c', text: `${L.name}: ${c.text}`, open: c.elec && !c.kept });
    // tasarım yerleştirmeden sonra değişti: çizimdeki yerleşim eski modülün
    else if (drawn.get(L.id)?.n && W0 != null && W1 > 0 && Math.abs(W0 - W1) >= 0.01) out.push({ kind: 'p', id: L.id, open: false, text: tr(N_('{name}: çizimdeki yerleşim {a} W modülle kuruldu, STRING tasarımında modül gücü {b} W — GESYERLES ile yeniden yerleştirin'), { name: L.name, a: fmtNum(W0, 1), b: fmtNum(+W1, 1) }) });
    else if (drawn.get(L.id)?.n && otherModule(L)) out.push({ kind: 'p', id: L.id, open: false, text: tr(N_('{name}: çizimdeki yerleşim eski modül kaydıyla kuruldu, STRING tasarımındaki modül {b} — GESYERLES ile yeniden yerleştirin'), { name: L.name, b: d.moduleLabel || d.moduleId || '?' }) });
  }
  const g = layoutGap(designId, doc), names = (a) => (a.length ? a.slice(0, 8).join(', ') + (a.length > 8 ? ' …' : '') : '—');
  if (g) out.push({ kind: 'g', open: false, gap: true, text: tr(g.have !== g.need ? N_('{name}: çizimdeki yerleşimde {have} modül var, STRING tasarımı {need} modüldür — tasarımı ya da yerleşimi düzeltin') : N_('{name}: çizimdeki stringler tasarımla eşleşmiyor — yinelenen: {dup}; eksik: {miss}. GESYERLES ile yeniden yerleştirin'), { name: d.name || d.id, have: g.have, need: g.need, dup: names(g.dup), miss: names(g.miss) }) });
  return out;
}
setLayoutDiff((designId, project) => (project && project === getHost()?.project?.() ? designDiffs(designId) : []));
registerPack({
  id: 'gesyerles-fark', name: t('FV yerleşimi ile STRING tasarımının uyumu'), version: '1', source: 'pvlayout', desc: t('Yerleşim (GESYERLES) ile bağlı STRING tasarımının modülü, modül sayısı ya da stringleri farklı'),
  rules: [{
    code: 'GESY.FARK', scope: 'project', severity: 'warning', title: t('Yerleşim ile STRING tasarımı farklı'), fix: t('GESYERLES penceresinde geçerli modülü seçin, tasarımı ya da yerleşimi düzeltip yeniden yerleştirin'), fixCmd: 'GESYERLES',
    check: (_, ctx) => (ctx.project && ctx.project === getHost()?.project?.() ? pvDesigns().flatMap((d) => designDiffs(d.id, t, ctx.doc).filter((x) => x.kind !== 'o').map((x, i) => ({ severity: x.open ? 'unchecked' : 'warning', key: `${d.id}|${i}`, message: x.text }))) : null),
  }, {
    code: 'GESY.BAYAT', scope: 'project', severity: 'warning', title: t('Yerleşim yerleştirmeden sonra değişti'), fix: t('Değişikliği geri alın ya da GESYERLES ile yeniden yerleştirin'), fixCmd: 'GESYERLES',
    check: (_, ctx) => (ctx.project && ctx.project === getHost()?.project?.() ? pvlStore().layouts.filter((L) => L.placed).map((L) => ({ key: L.id, message: layoutStale(L, ctx.doc, t) })).filter((x) => x.message) : null),
  }, {
    code: 'GESY.ARAZI', scope: 'project', severity: 'error', title: t('Arazili yerleşim uygun değil ya da kontrol edilemedi'), fix: t('GESYERLES penceresinde eksik değerleri girin ya da yerleşimi değiştirip yeniden yerleştirin; nedenin yanındaki “Çizimde göster” o masaları seçer'), fixCmd: 'GESYERLES',
    check: (_, ctx) => (ctx.project && ctx.project === getHost()?.project?.() ? pvlStore().layouts.flatMap((L) => terrainFindings(L, ctx.doc)) : null),
  }, {
    code: 'GESY.EKSIK', scope: 'project', severity: 'unchecked', title: t('Yerleşim eksik veriyle yapıldı'), fix: t('GESYERLES penceresinde eksik değerleri girip yeniden yerleştirin'), fixCmd: 'GESYERLES',
    check: (_, ctx) => (ctx.project && ctx.project === getHost()?.project?.() ? pvlStore().layouts.flatMap((L) => layoutGaps(L, t).map((x, i) => ({ key: `${L.id}|${i}`, message: `${L.name}: ${x}` }))) : null),
  }],
});
/** Yerleştirilmiş kaydın (düz ya da arazili) kesin sayılmasını engelleyen eksikleri: örnek modül ölçüsü, kurulamamış string. MESAJLAR ve rapor aynı metni yazar */
function layoutGaps(L, tr) {
  if (!L?.placed || !L.last?.modules) return [];
  return [L.module?.sample && tr(N_('modül ölçüleri örnek değerdir; seçilen modülün veri sayfasındaki ölçüleri girilmedi')), L.last.boqSrc && !L.last.strings && tr(N_('string kurulmadan yerleştirildi, DC kablo hesaplanmadı'))].filter(Boolean);
}
/** Yerleştirilmiş arazili kaydın bulguları: karar, sayı ve nedenler penceredeki ve rapordakiyle aynıdır (L.last.terrain); masalar çizimdeki renginden bulunur (TABLE_COLOR) */
function terrainFindings(L, doc) {
  const S = L.placed && L.last?.terrain;
  if (!S || S.state === true) return [];
  const X = terrainTexts(S, t), why = (bad) => X.why.filter((w) => w.bad === bad).map((w) => w.text), hole = S.holes?.ground ? X.holes.slice(0, 1) : [], by = new Map([[1, []], [30, []], ['g', []]]), out = [];
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e;
    if (e?.pvLayout === L.id && e.vertices) by.get(e.layer === HOLE_LAYERS.ground ? 'g' : e.layer === LAYERS.table && e.type === 'POLYLINE3D' ? e.colorIndex : null)?.push({ sheet: 'Model', id, uid: e.uid });
  }
  const refs = (ents) => ({ uids: ents.map((x) => x.uid).filter(Boolean), panel: null, circuit: null, ents }), open = [...why(false), ...hole];
  if (S.state === false) out.push({ severity: 'error', key: `${L.id}|bad`, message: `${L.name}: ${[X.result, ...why(true)].join('; ')}`, refs: refs(by.get(1)) });
  if (S.state !== false || open.length) out.push({ severity: 'unchecked', key: `${L.id}|open`, message: `${L.name}: ${[S.state === false ? t(RESULT.null) : X.result, ...open].join('; ')}`, refs: refs([...(by.get(30).length || hole.length ? by.get(30) : by.get(1)), ...by.get('g')]) });
  return out;
}

// GESDC ve ona bağlı bütün çıktılar: girdileri yerleştirmeden sonra değişen yerleşimin ve onay bekleyen arazinin kablo boyları kullanılmaz
setRunStale((L, project) => project === getHost()?.project?.() && (!!inputStale(L, undefined, tOut) || (outputDiff(L)?.run && 'drawn') || (!!L.terrain && terrainState(L.terrain.id)?.state === null && 'wait')));

/** Hiç masa sığmayınca önce birim söylenir: birimsiz metre çiziminde parsel milimetre sayılır */
const unitHint = (doc) => (unitless(doc) ? `${t('Çizimin birimi tanımsız: program milimetre sayar. Haritacı dosyası çoğunlukla metredir; birimi seçin')} (UNITS). ` : '');
/** Sınırın içinde kaydı bu projede olmayan modüller (DXF / DWG yerleşim kaydını taşımaz; kayıt silinmiş de olabilir): {n: modül, ids: silinecek nesneler}.
 *  Kaydın modüllerinden dışarıda kalan varsa (COPY ile çoğaltılmış parsel aynı kimliği taşır) yalnız tamamı sınırın içinde duran nesneler alınır: sorulmayan modül silinmez */
export function strayModules(doc, L) {
  const known = new Set(pvlStore().layouts.map((x) => x.id)), ring = L.geom?.boundary || [], keys = new Map(), ids = []; // keys: kimlik → sınırın içindeki modülleri
  const out = new Set(), at2 = (e, p) => { const X = e.extrusionDirection, A = X && ocsAxes(X); return A ? ['x', 'y'].map((q) => p.x * A.x[q] + p.y * A.y[q] + (p.z || 0) * A.n[q]) : [p.x, p.y]; }; // arazideki eğik modül kendi düzleminde yazılıdır
  let n = 0;
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (e?.type !== 'INSERT' || e.name !== MOD_BLOCK || known.has(e.pvLayout)) continue;
    if (!pointInRing(at2(e, e.insertionPoint), ring)) { out.add(e.pvLayout); continue; }
    n += Math.max(1, e.columnCount || 1) * Math.max(1, e.rowCount || 1);
    if (e.pvLayout) keys.set(e.pvLayout, (keys.get(e.pvLayout) || new Set()).add(id)); else ids.push(id);
  }
  if (keys.size) for (const id of doc.order) {
    const e = doc.items.get(id)?.e, mine = keys.get(e?.pvLayout);
    if (!mine) continue;
    const pts = e.vertices || [e.insertionPoint || e.startPoint].filter(Boolean);
    if (mine.has(id) || !out.has(e.pvLayout) || (e.name !== MOD_BLOCK && pts.length && pts.every((p) => pointInRing(at2(e, p), ring)))) ids.push(id);
  }
  return { n, ids };
}

/** Yerleşimi çizime işler (önceki çıktısı ve drop'taki nesneler silinir; tek geri alma adımı) */
export function placeLayout(doc, L, k = toM(), drop = []) {
  registry.sideState?.settle?.(doc); // pencerede az önce değişen ayar kendi adımında kalır (pvterrain.js settle)
  L.geom = liveGeom(L, doc);
  const res = computeLayout(L, k, doc);
  if (!res.layout.ok) return { ok: false, errors: res.layout.errors, res };
  // eski çıktı ancak yerine konacak bir yerleşim varsa silinir
  if (!res.layout.totals.modules) return { ok: false, errors: [res.layout.holes?.length ? t('Masa yeri var ama hepsi boş bırakıldı ({n} yer): nedenleri boş bırakılan yerlerde yazılıdır', { n: res.layout.holes.length }) : unitHint(doc) + t('Sınır içine hiç masa sığmadı — kenar payını, masa boyutunu ya da sıra adımını küçültün')], res };
  if (res.cabling?.missing) return { ok: false, errors: res.cabling.errors, res };
  const defs = [doc.blocks, doc.layers].map((m) => [m, new Set(m.keys())]);
  ensureBlock(doc); ensureLayers(doc); ensureHoleLayers(doc, res.layout.holes);
  const old = doc.order.filter((id) => doc.items.get(id)?.e?.pvLayout === L.id).concat(drop.filter((id) => doc.items.has(id)));
  const ents = layoutEntities(L, res, k);
  // özet (metraj, rapor) çizimle birlikte geri alınır: geri alınan yerleşimin sayıları kalmasın
  const was = { placed: !!L.placed, last: L.last ?? null, out: pvlStore().out?.[L.id] }, now = { placed: true, last: { ...summary(L, res), key: placeKey(L, doc, k) } };
  const o = (L.geom.boundary?.[0] || [0, 0]).map((v) => +v);
  now.out = { key: now.last.key, o, tol: 1e-3 / k, ...outSums(ents, L.id, !!L.terrain, o) };
  const set = ({ out, ...x }) => {
    const s = pvlStore(); Object.assign(s.layouts.find((q) => q.id === L.id) || L, x);
    s.out = Object.fromEntries([...Object.entries(s.out || {}).filter(([id]) => id !== L.id && s.layouts.some((q) => q.id === id)), ...(out ? [[L.id, out]] : [])]);
    persist();
  };
  const add = ents.map((e) => ({ id: newId(), before: null, after: e }));
  const op = doc.commit(t('FV yerleşimi: {name}', { name: L.name }), [
    ...old.map((id) => ({ id, before: structuredClone(doc.items.get(id).e), after: null })),
    ...add,
  ], { undo: () => set(was), redo: () => set(now), ownProject: true }); // çizilen engeller ve ayarlar kalır: "yeniden yerleştirin" uyarısı onlara bakar
  if (!op || !add.some((c) => doc.items.has(c.id))) { // salt okunur çizim ya da kanca reddi: çizimde olmayan yerleşim yerleştirilmiş sayılmaz
    if (!op) for (const [m, had] of defs) for (const x of [...m.keys()]) if (!had.has(x)) m.delete(x);
    return { ok: false, errors: [t('Çizim değiştirilemedi (salt okunur ya da işlem reddedildi): yerleşim çizime işlenmedi')], res };
  }
  set(now);
  return { ok: true, res, removed: old.length, added: ents.length };
}


/** Kalıcı özet (metraj ve rapor için) */
export function summary(L, res) {
  const { layout, cabling, structure } = res, conflict = designConflict(L)?.text;
  if (!layout?.ok) return null;
  const { modules, kWp, tableSizes } = layout.totals;
  const G = res.terrain?.sum && { ...res.terrain.sum, id: L.terrain.id }, gap = cabling?.ok ? cabling.totals.gap : 0;
  const boqSrc = { name: L.name, label: L.module?.label || null, mount: L.prm.mount, structure, layout: { ok: true, totals: { modules, kWp, tableSizes } }, cabling: cabling?.ok ? { ok: true, pattern: cabling.pattern, totals: cabling.totals } : null, ...(G ? { terrain: { legs: G.legs, legN: G.legN, legSum: G.legSum, drive: G.limits.drive, lack: ['footF', 'footR', 'cMin', 'legMin'].some((x) => G.limits[x] == null), hint: G.hint, volume: G.volume, gap } } : {}) };
  return {
    date: todayIso(), key: placeKey(L), prm: clone(L.prm), module: { label: L.module?.label || null, length: L.module?.length, width: L.module?.width },
    modules: layout.totals.modules, tables: layout.totals.tables, rows: layout.totals.rows, kWp: layout.totals.kWp,
    pitch: layout.pitch.pitch, gcr: layout.pitch.gcr, limitAngle: layout.pitch.limitAngle, mode: layout.pitch.mode,
    worst: layout.pitch.shade?.worst ? { hour: layout.pitch.shade.worst.hour, elevation: layout.pitch.shade.worst.elevation, azimuth: layout.pitch.shade.worst.azimuth } : null,
    tableSizes: layout.totals.tableSizes, boundaryArea: layout.totals.boundaryArea, planCoverage: layout.totals.planCoverage,
    strings: cabling?.ok ? cabling.totals : null, pattern: cabling?.pattern || null,
    boq: boqRows(boqArgs(boqSrc)), boqSrc,
    notes: [...layout.notes.filter((n) => n !== conflict), ...(cabling?.notes || [])], // modül farkı saklanmaz: karardan sonra eskimesin, rapor günceline bakar
    ...(G ? { terrain: G } : {}),
  };
}

// ---------------- seçimden geometri ----------------
const PATHS = new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'POLYLINE', 'ARC', 'CIRCLE', 'ELLIPSE', 'SPLINE']);
/** Nesnenin yerleşimde kullanılan noktaları: {pts, closed} | null. Kapalı 3B çoklu çizgi planıyla sınır ya da engeldir; açığı (kırık hat) yol sayılmaz */
function curveOf(e, blocks) {
  if (!e || !PATHS.has(e.type)) return null;
  const P = pathOf(e, blocks);
  if (!P?.pts?.length) return null;
  const pts = cleanRing(P.pts.map((p) => [p[0], p[1]]));
  const a = P.pts[0], b = P.pts[P.pts.length - 1], joined = P.pts.length > 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9; // "Kapalı" işareti olmasa da uçları birleşen çizgi alan çevirir
  return (P.closed || joined) && pts.length >= 3 ? { pts, closed: true } : pts.length >= 2 && e.type !== 'POLYLINE3D' ? { pts, closed: false } : null;
}
/** Seçili nesnelerden sınır (en büyük kapalı), engeller (diğer kapalılar) ve yollar (açık çizgiler); src: kaynak nesnelerin UID'leri.
 *  skip(e): sınır, engel ya da yol sayılmayacak nesne (arazi kaynağı: kapalı eşyükselti eğrisi engel olmasın) */
export function geomFromEntities(ents, blocks = new Map(), skip = null) {
  const closed = [], open = [];
  for (const e of ents) {
    const c = e?.pvLayout || (e && skip?.(e)) ? null : curveOf(e, blocks);
    if (c) (c.closed ? closed : open).push([c.pts, e.uid || null]);
  }
  if (!closed.length) return null;
  closed.sort((a, b) => Math.abs(ringArea(b[0])) - Math.abs(ringArea(a[0])));
  return { boundary: closed[0][0], obstacles: closed.slice(1).map((c) => c[0]), paths: open.map(([pts]) => ({ pts, width: null })), src: { b: closed[0][1], o: closed.slice(1).map((c) => c[1]), p: open.map((c) => c[1]) } };
}

// ---------------- pencere ----------------
const SEV = { bad: 'color:var(--danger)', warn: 'color:var(--warn)', ok: 'color:var(--ok)' };

function view(L0 = null, { onPlace = null, onShow = (fn) => fn() } = {}) {
  const H = getHost(), { h, fmt } = H;
  const wrap = h('div', { 'data-pvl': 'root' });
  let timer = null; // arazili kayıtta gecikmeli hesap
  wrap.addEventListener?.('focusin', (e) => setTimeout(() => clearOfButtons(wrap, e.target), 0)); // tarayıcının kendi kaydırmasından sonra
  const build = () => {
    clearTimeout(timer);
    const s = pvlStore();
    if (!s.layouts.length) { wrap.replaceChildren(h('p', { class: 'muted' }, t('Henüz yerleşim yok: çatı/arazi sınırını (kapalı polyline) ve varsa engelleri seçip GESYERLES komutunu çalıştırın.')), pitchView()); return; }
    const L = L0 || s.layouts.find((x) => x.id === (curId || s.cur)) || s.layouts[0];
    curId = s.cur = L.id;
    syncDesign(L); // alanlar güncel modülle dolsun
    L.geom = liveGeom(L); // taşınan / silinen sınır ve engel nesneleri izlenir
    const out = h('div', { 'data-pvl': 'result' });
    const update = () => { persist(); render(); };
    const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const sec = (tt) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, tt));
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const full = (el) => g.append(h('div', { style: 'grid-column:1/-1' }, el));
    const num = (o, kk, a = {}, title = null) => h('input', { type: 'number', step: 'any', value: o[kk] == null ? '' : String(o[kk]), 'data-k': kk, title, ...a, oninput: (e) => { o[kk] = e.target.value === '' ? null : +e.target.value; update(); } });
    const sel = (o, kk, opts, after = update) => h('select', { 'data-k': kk, onchange: (e) => { o[kk] = e.target.value; after(); } }, ...opts.map(([v, tt]) => h('option', { value: v, selected: String(o[kk]) === String(v) }, tt)));
    const chk = (o, kk, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[kk], 'data-k': kk, onchange: (e) => { o[kk] = e.target.checked; update(); } }), label);
    const P = L.prm;

    sec(t('Yerleşim'));
    if (!L0) add(t('Kayıt'), h('select', { 'data-k': 'layout', onchange: (e) => { curId = s.cur = e.target.value; build(); } }, ...s.layouts.map((x) => h('option', { value: x.id, selected: x.id === L.id }, x.name))));
    add(t('Ad'), h('input', { value: L.name, 'data-k': 'name', onchange: (e) => { L.name = e.target.value || L.id; persist(); } }));
    full(h('div', { class: 'muted', style: 'font-size:11px' }, tn('Sınır {n} köşe · {n2} engel · {n3} yol çizgisi (çizim birimi → m: {v})', L.geom.boundary.length, { n2: L.geom.obstacles?.length || 0, n3: L.geom.paths?.length || 0, v: fmt(toM(), 4) })));

    sec(t('Modül ve masa'));
    const ds = pvDesigns();
    add(t('String tasarımı (STRING)'), h('select', { 'data-k': 'design', onchange: (e) => { const d = ds.find((x) => x.id === e.target.value); if (d) linkDesign(L, d); else L.strings.source = 'manual'; update(); build(); } },
      h('option', { value: '', selected: L.strings.source !== 'design' }, t('— elle —')), ...(designGone(L) ? [h('option', { value: '?', selected: true }, t('{v} (projede yok)', { v: L.strings.designId || '?' }))] : []), ...ds.map((d) => h('option', { value: d.id, selected: L.strings.source === 'design' && L.strings.designId === d.id }, d.name))));
    const conflict = designConflict(L);
    if (conflict) {
      const pick = (label, take) => h('button', { class: 'btn', type: 'button', 'data-pvl': take ? 'design-take' : 'design-keep', onclick: () => { resolveDesign(L, take); update(); build(); } }, label);
      full(h('div', { style: SEV.warn, 'data-pvl': 'design-conflict' }, conflict.text, h('div', { class: 'row', style: 'gap:6px;margin-top:4px' }, pick(t('Tasarımın modülünü al'), true), ...(conflict.kept ? [] : [pick(t('Yerleşimdekini koru'), false)]))));
    }
    const dimsEdited = () => { L.module.sample = false; L.module.dimsFrom = 'user'; persist(); build(); };
    add(t('Modül uzun kenar [m]'), num(L.module, 'length', { min: '0.1', onchange: dimsEdited }));
    add(t('Modül kısa kenar [m]'), num(L.module, 'width', { min: '0.1', onchange: dimsEdited }));
    add(t('Modül gücü Pmax [W]'), num(L.module, 'Pmax_W', { min: '0' }));
    if (L.module.sample) full(h('div', { class: 'muted', style: 'font-size:11px;' + SEV.warn }, t('Örnek modül ölçüleri kurgusaldır — veri sayfasındaki değerleri girin ya da STRING tasarımına bağlayın.')));
    add(t('Yerleşim'), sel(P, 'orient', [['portrait', t('Dikey (uzun kenar eğim yönünde)')], ['landscape', t('Yatay')]]));
    add(t('Masa: sütun × şerit'), h('span', { class: 'row', style: 'gap:4px' }, num(P, 'nCols', { min: '1', step: '1', style: 'width:64px' }), num(P, 'nRows', { min: '1', step: '1', style: 'width:64px' })));
    add(t('Modül arası boşluk x / y [m]'), h('span', { class: 'row', style: 'gap:4px' }, num(P, 'gapX', { style: 'width:64px' }), num(P, 'gapY', { style: 'width:64px' })));
    add(t('Masa arası boşluk [m]'), num(P, 'tableGap', { min: '0' }));
    full(chk(P, 'fillPartial', t('Sıra sonlarını eksik sütunlu masalarla doldur')));
    add(t('Eksik masada en az sütun'), num(P, 'minCols', { min: '1', step: '1' }));

    sec(t('Montaj ve yönlenme'));
    add(t('Montaj'), sel(P, 'mount', [['flat', t('Düz çatı / arazi — eğimli sehpa')], ['inplane', t('Eğik çatı — çatı düzleminde')]], () => { update(); build(); }));
    add(P.mount === 'inplane' ? t('Çatı eğimi [°]') : t('Modül eğimi [°]'), num(P, 'tilt', { min: '0', max: '89' }));
    add(t('Azimut [°] (K=0, D=90, G=180)'), num(P, 'azimuth'), t('Modül yüzeyinin baktığı yön; eğik çatıda çatı yüzünün baktığı yön'));
    add(t('Kuzeyin çizim açısı [°]'), num(P, 'northDeg'), t('+X ekseninden saat yönünün tersine; çizimde kuzey yukarıysa 90'));
    if (P.mount === 'inplane') add(t('Sıra arası boşluk (eğik) [m]'), num(P, 'rowGap', { min: '0' }));
    else {
      add(t('Sıra adımı ölçütü'), sel(P, 'pitchMode', [['shade', t('Kış gündönümü gölgesiz (saat aralığı)')], ['gcr', t('GCR (zemin kaplama oranı)')], ['manual', t('Elle adım')]], () => { update(); build(); }));
      if (P.pitchMode === 'gcr') add('GCR', num(P, 'gcr', { min: '0.05', max: '1', step: '0.01' }));
      else if (P.pitchMode === 'manual') add(t('Sıra adımı (önden öne) [m]'), num(P, 'pitch', { min: '0' }));
      else {
        add(t('Enlem / boylam [°]'), h('span', { class: 'row', style: 'gap:4px' }, num(P, 'lat', { style: 'width:80px' }), num(P, 'lon', { style: 'width:80px', placeholder: t('güneş saati') })));
        add(t('Saat aralığı'), h('span', { class: 'row', style: 'gap:4px' }, num(P, 'from', { style: 'width:56px' }), num(P, 'to', { style: 'width:56px' }), sel(P, 'time', [['solar', t('gerçek güneş saati')], ['clock', t('yerel saat (boylam + dilim)')]])));
        if (P.time === 'clock') add(t('Saat dilimi (UTC+) [h]'), num(P, 'tz'));
      }
      add(t('En dar sıra arası geçiş [m]'), num(P, 'minAisle', { min: '0' }));
    }

    terrainFields(L, { sec, add, full, num, sel, chk, update, build });

    sec(t('Paylar, engeller ve yollar'));
    add(t('Sınır kenar payı [m]'), num(P, 'setback', { min: '0' }), t('Çatı kenarı / parsel sınırı ile modül arasındaki en az uzaklık (yerel yönetmelik ve itfaiye şartına göre proje girdisi)'));
    add(t('Engel payı [m]'), num(P, 'clearance', { min: '0' }));
    add(t('Yol çizgisi genişliği [m]'), num(P, 'pathWidth', { min: '0' }), t('Seçimdeki açık çizgiler yangın/bakım yolu ekseni sayılır'));
    add(t('Kesintisiz blok en çok [m]'), num(P, 'fireRun', { min: '0', placeholder: t('sınırsız') }), t('Bu uzunluğu aşan blokta yangın/bakım geçidi bırakılır (her iki yönde)'));
    add(t('Geçit genişliği [m]'), num(P, 'fireWidth', { min: '0' }));
    add(t('Hizalama'), sel(P, 'align', [['center', t('Ortala')], ['start', t('Baştan')]]));
    full(chk(P, 'optimize', t('Sıra başlangıcını en çok modül için kaydır')));

    sec(t('String ve kablo'));
    if (L.strings.source !== 'design') {
      add(t('Seri modül Ns'), num(L.strings, 'ns', { min: '1', step: '1' }));
      add(t('MPPT başına string'), num(L.strings, 'stringsPerMppt', { min: '1', step: '1' }));
      add(t('MPPT / evirici sayısı'), h('span', { class: 'row', style: 'gap:4px' }, num(L.strings, 'mppts', { min: '1', step: '1', style: 'width:64px' }), num(L.strings, 'nInv', { min: '1', step: '1', style: 'width:64px' })));
    }
    add(t('Bağlantı deseni'), sel(L.cab, 'pattern', PATTERNS.map((p) => [p, PATTERN_LABEL[p]])));
    add(t('Modül kablosu erişimi [m]'), num(L.cab, 'leadReach', { min: '0' }), t('Ardışık iki modül merkezi arasında ek kablo gerektirmeyen en büyük uzaklık (≈ iki modül kablosu boyu)'));
    add(t('Uç başına iniş payı [m] / pay [%]'), h('span', { class: 'row', style: 'gap:4px' }, num(L.cab, 'riser', { style: 'width:64px' }),
      h('input', { type: 'number', step: 'any', style: 'width:64px', value: String(+(L.cab.slack * 100).toFixed(2)), 'data-k': 'slack', oninput: (e) => { const v = sayi(e.target.value); if (v != null) { L.cab.slack = v / 100; update(); } }, onchange: (e) => girilen(e.target, +(L.cab.slack * 100).toFixed(2), getHost().toast) })));
    full(h('div', { class: 'muted', style: 'font-size:11px' }, L.targets?.length ? tn('Evirici / toplama noktası: {n} nokta', L.targets.length) : t('Evirici / toplama noktası: yerleşimin ağırlık merkezi (çizimde göstermek için "Noktayı göster")')));
    sec(t('Taşıyıcı'));
    add(P.mount === 'inplane' ? t('Kanca aralığı [m]') : t('Ayak aralığı [m]'), P.mount === 'inplane' ? num(L.struct, 'hookSpacing', { min: '0.1' }) : num(L.struct, 'supportSpacing', { min: '0.1' }));
    full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!L.report, 'data-k': 'report', onchange: (e) => { L.report = e.target.checked; persist(); } }), t('Elektrik hesap raporuna ekle')));

    /** wait: ms; arazili hesap yazarken bekletilir. Pencere kapanıp kayıt silindiyse ya da başka projeye geçildiyse gecikmeli hesap yapılmaz */
    const render = (wait = 300) => {
      clearTimeout(timer);
      if (!L.terrain) { out.replaceChildren(...resultNodes(L)); return; }
      const run = () => { timer = null; if (pvlStore().layouts.includes(L)) out.replaceChildren(...resultNodes(L, onShow)); };
      if (!wait) { run(); return; }
      out.replaceChildren(h('div', { class: 'muted', 'data-pvl': 'busy' }, t('Hesaplanıyor…')));
      timer = setTimeout(run, wait); timer?.unref?.();
    };
    const buttons = h('div', { class: 'row', 'data-pvl': 'buttons', style: 'gap:6px;padding:8px 0;position:sticky;bottom:0;background:var(--panel)' }, // sonuç uzayıp kısalınca düğmeler yerinden oynamaz
      h('button', { class: 'btn primary', type: 'button', 'data-pvl': 'place', onclick: () => { onPlace ? onPlace(L, false) : doPlace(L)?.then?.(() => render(0)); render(0); } }, t('Çizime yerleştir')),
      h('button', { class: 'btn', type: 'button', 'data-pvl': 'pick', onclick: () => { onPlace ? onPlace(L, true) : startPick(L); } }, t('Noktayı göster ve yerleştir')),
      h('button', { class: 'btn', type: 'button', onclick: () => { L.targets = []; update(); build(); } }, t('Noktayı sıfırla')),
      h('button', { class: 'btn', type: 'button', disabled: s.layouts.length < 1, onclick: () => { s.layouts.splice(s.layouts.indexOf(L), 1); curId = s.cur = s.layouts[0]?.id || null; persist(); build(); } }, t('Kaydı sil')));
    wrap.replaceChildren(g, out, h('p', { class: 'note' }, t(L.terrain ? NOTE_T : NOTE)), buttons);
    render(30); // önce pencere, sonra hesap
  };
  build();
  return wrap;
}

/** Sekme tuşuyla gelinen alan alttaki sabit düğmelerin arkasında kaldıysa kaydırma alanı o kadar ilerler */
export function clearOfButtons(wrap, el) {
  const b = wrap.querySelector('[data-pvl="buttons"]');
  if (!b || !el?.getBoundingClientRect || el === b || b.contains(el) || !el.matches?.(':focus-visible')) return; // fareyle açılan liste kaydırılınca kapanır
  const over = el.getBoundingClientRect().bottom + 6 - b.getBoundingClientRect().top;
  let s = wrap.parentElement;
  while (s && !(s.scrollHeight > s.clientHeight && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
  if (over > 0 && s) s.scrollTop += over;
}

function resultNodes(L, onShow = (fn) => fn()) {
  const { h, fmt } = getHost();
  let res;
  try { res = computeLayout(L); } catch (err) { return [h('div', { class: 'bad' }, String(err?.message || err))]; }
  const { layout, cabling, structure } = res;
  if (!layout.ok) return layout.errors.map((e) => h('div', { class: 'bad' }, e));
  const T = layout.totals, P = layout.pitch, out = [];
  out.push(h('div', { style: 'margin-top:8px;font-weight:700' }, t('{modules} modül · {tables} masa · {rows} sıra{v}', { modules: T.modules, tables: T.tables, rows: T.rows, v: T.kWp != null ? ` · ${fmt(T.kWp, 2)} kWp` : '' })));
  const w = P.shade?.worst, stale = L.placed && layoutStale(L, undefined, t);
  if (res.terrain) out.push(...terrainNodes(L, res, !!L.placed && !stale, onShow)); else out.push(h('div', {}, t('Masa {width} × {depth} m (eğik) · sıra adımı {pitch} m · GCR {gcr} · sınır açısı {limitAngle}°', { width: fmt(layout.table.width, 2), depth: fmt(layout.table.depth, 2), pitch: fmt(P.pitch, 2), gcr: fmt(P.gcr, 3), limitAngle: fmt(P.limitAngle, 1) })
    + (w ? t(' · ölçüt anı {hour} h, güneş {elevation}° / az. {azimuth}°', { hour: fmt(w.hour, 2), elevation: fmt(w.elevation, 1), azimuth: fmt(w.azimuth, 1) }) : '')));
  out.push(h('div', { class: 'muted', style: 'font-size:11px' }, t('Sınır alanı {boundaryArea} m² · modül plan kaplaması %{v} · masa türleri: {v2}', { boundaryArea: fmt(T.boundaryArea, 1), v: fmt((T.planCoverage || 0) * 100, 1), v2: Object.entries(T.tableSizes).map(([k, v]) => `${k} × ${v}`).join(', ') || '—' })));
  if (cabling?.ok) {
    const C = cabling.totals;
    out.push(h('div', {}, t('{strings} string ({v}) · DC ana hat {homeRun} m (+ {plus} / − {minus}) · köprü {jumper} m · konnektör {connectors} · en uzun uç {longest} m', { strings: C.strings, v: PATTERN_LABEL[cabling.pattern], homeRun: fmt(C.homeRun, 1), plus: fmt(C.plus, 1), minus: fmt(C.minus, 1), jumper: fmt(C.jumper, 1), connectors: C.connectors, longest: fmt(C.longest, 1) })));
  } else if (cabling) out.push(...cabling.errors.map((e) => h('div', { style: SEV.warn }, e)));
  if (structure) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, t('Ray {railLength} m · uç kelepçe {endClamps} · ara kelepçe {midClamps}{v}{v2}', { railLength: fmt(structure.railLength, 1), endClamps: structure.endClamps, midClamps: structure.midClamps, v: structure.supports ? t(' · ayak {supports}', { supports: structure.supports }) : '', v2: structure.hooks ? t(' · kanca {hooks}', { hooks: structure.hooks }) : '' })));
  const hint = T.modules ? '' : unitHint(getHost().modelDoc || getHost().doc);
  if (hint) out.push(h('div', { style: SEV.warn, 'data-pvl': 'unit' }, hint));
  if (stale) out.push(h('div', { style: SEV.warn, 'data-pvl': 'stale' }, stale));
  if (L.placed && L.strings?.source === 'design') for (const x of designDiffs(L.strings.designId)) if (x.kind !== 'o' && !layout.notes.some((n) => x.text.endsWith(n))) out.push(h('div', { style: SEV.warn, 'data-pvl': 'diff' }, x.text));
  for (const n of [...layout.notes, ...(cabling?.notes || [])]) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, '• ' + n));
  return out;
}

const NOTE = N_('Ön tasarım: sıra adımı sonsuz uzun sıralar ve düz, aynı kotta zemin varsayımıyla 2B profil geometrisinden (kış gündönümü, seçilen saatler) hesaplanır; eğimli arazi, engel gölgesi (3B yakın gölge) ve yıllık gölge kaybı bu hesabın dışındadır. Kenar payı, yangın/bakım geçitleri ve itfaiye erişimi yerel yönetmelik ve idarenin şartına göre proje girdisidir; VoltCAD bir değer dayatmaz. Kablo boyları dik açılı güzergâh tahminidir; kesit ve gerilim düşümü DC kablo hesabında yapılır. Örnek modül ölçüleri kurgusaldır.');

// ---------------- arazi: pencere, özet ve rapor metni ----------------
const NOTE_T = N_('Ön tasarım: arazi yüzeyi çizimdeki kotlardan üçgenlenir; kotların doğruluğu ve güncelliği haritaya bağlıdır, uygulamadan önce sahada ölçülmelidir. Masa düz bir düzlemdir; ayak boyu zeminden modül düzlemine düşey uzaklıktır. Kapsam dışı: statik, rüzgâr ve kar yükü, zemin emniyeti ve kazık çekme deneyi, şev duyarlılığı, drenaj ve taşkın, tesviye projesi, güneş izleyici, doğu-batı sırt sırta masa, çift yüzlü modül, tek sıra ayaklı taşıyıcı, bina ve ağaç gölgesi, arazi verisi dışındaki yükseltiler. Eğim ve ayak sınırları proje girdisidir; VoltCAD bir değer dayatmaz. Kablo boyları dik açılı güzergâh tahminidir.');
const RESULT = { true: N_('UYGUN'), false: N_('UYGUN DEĞİL'), null: N_('KONTROL EDİLEMEDİ') };
const FOLLOW = { row: N_('Sıra boyunca eğilir'), step: N_('Basamaklı (sıra ekseni yatay)') };
const KIND_NAME = { point: N_('Nokta (POINT)'), insert: N_('Nokta bloğu (ekleme kotu)'), contour: N_('Eşyükselti eğrisi'), break: N_('3B çizgi / kırık hat'), face: N_('3B yüzey ve ağ'), text: N_('Kot yazısı') };
/** Sabit ondalıklı, binlik ayraçlı sayı (hacim ve alan 10⁶'yı geçer; fmt üslü yazar) */
const numIn = (lang) => (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : localeNum(+v.toFixed(d) + 0, numLocale(lang), d, true));
/** Özetten (L.last.terrain biçimi) metinler; pencere t, rapor tOut ile kurar: rapor pencereden fazlasını söylemez */
function terrainTexts(S, T) {
  const f = numIn(T === tOut ? getOutLang() : getLang()), g = S.limits, H = S.holes, V = S.volume, C = S.crit, r = (a, d) => ({ a: f(a?.[0], d), b: f(a?.[1], d) }), lim = (v, d) => (v == null ? T(N_('girilmedi')) : f(v, d));
  const none = !(S.ok + S.bad + S.unknown);
  const o = {
    result: T(N_('{sonuc} — {ok} masa uygun, {bad} uygun değil, {unk} kontrol edilemedi'), { sonuc: T(RESULT[S.state]), ok: S.ok, bad: S.bad, unk: S.unknown }),
    why: Object.entries(S.why).filter(([, n]) => n > 0).map(([key, n]) => ({ key, bad: !key.includes(':'), text: T(N_('{n} masa: {neden}'), { n, neden: whyText(key, T) }) })),
    holes: [
      H.ground && T(N_('Arazi verisi olmayan {n} masa yeri boş bırakıldı ({katman} katmanı)'), { n: H.ground, katman: HOLE_LAYERS.ground }),
      H.shade && T(N_('Sıra adımı üst sınırında gölgede kalan {n} masa yeri boş bırakıldı ({katman} katmanı)'), { n: H.shade, katman: HOLE_LAYERS.other }),
      H.bad && T(N_('Sınırlara uymayan {n} masa yeri boş bırakıldı ({katman} katmanı)'), { n: H.bad, katman: HOLE_LAYERS.other }),
    ].filter(Boolean),
    pitch: none ? '—' : S.pitch.mean == null ? T(N_('tek sıra')) : T(N_('{min} … {max} m, ortalama {ort} m · GCR {gmin} … {gmax}'), { min: f(S.pitch.min), max: f(S.pitch.max), ort: f(S.pitch.mean), gmin: f(S.gcr?.[0], 3), gmax: f(S.gcr?.[1], 3) }),
    plane: none ? '—' : T(N_('{b1} … {b2}°, azimut {a1} … {a2}°'), { b1: f(S.tilt?.[0], 1), b2: f(S.tilt?.[1], 1), a1: f(S.az?.[0], 1), a2: f(S.az?.[1], 1) }),
    ground: none ? '—' : T(N_('sıra boyunca %{u1} … %{u2}, arkaya %{v1} … %{v2}'), { u1: f(S.gu?.[0], 1), u2: f(S.gu?.[1], 1), v1: f(S.gv?.[0], 1), v2: f(S.gv?.[1], 1) }),
    legs: none ? '—' : T(N_('ön {f1} … {f2} m, arka {r1} … {r2} m'), { f1: f(S.legF?.[0]), f2: f(S.legF?.[1]), r1: f(S.legR?.[0]), r2: f(S.legR?.[1]) }),
    clear: none ? '—' : T(N_('{a} … {b} m'), r(S.clear)),
    cont: none ? '—' : !g.cont ? T(N_('denetim yapılmadı (kullanıcı kapattı)')) : !S.step ? T(N_('yan yana masa yok')) : T(N_('basamak {s1} … {s2} m, kırılma {k1} … {k2}°'), { s1: f(S.step[0]), s2: f(S.step[1]), k1: f(S.kink?.[0], 1), k2: f(S.kink?.[1], 1) }),
    crit: none ? '—' : !C ? T(kontrolsuz) : T(N_('{n} (öndeki masadan {a}, yandaki masadan {c}, yakın araziden {b})'), { n: C.n, a: C.table, b: C.hill, c: C.side }),
    hint: !S.hint ? null : S.hint.cut == null
      ? T(N_('Kazı-dolgu ipucu (kaba, tesviye projesi değildir): {n} masada ayak bandı için en çok {d} m düzeltme; düzeltilecek alan girilmediğinden hacim hesaplanmadı'), { n: S.hint.n, d: f(S.hint.max) })
      : T(N_('Kazı-dolgu ipucu (kaba, tesviye projesi değildir): {n} masada ayak bandı için en çok {d} m düzeltme; kazı ≈ {k} m³, dolgu ≈ {f} m³'), { n: S.hint.n, d: f(S.hint.max), k: f(S.hint.cut, 1), f: f(S.hint.fill, 1) }),
    volume: [],
    limits: {
      gu: T(N_('sınır: sıra boyunca %{u}, arkaya %{v}'), { u: lim(g.guMax, 1), v: lim(g.gvMax, 1) }), tau: S.follow === 'step' ? '' : T(N_('sıra ekseni sınırı [°]: {v}'), { v: lim(g.tauMax, 1) }),
      leg: T(N_('sınır [m]: en az {a}, en çok {b}; ayak yeri [m]: ön {c}, arka {d}'), { a: lim(g.legMin), b: lim(g.legMax), c: lim(g.footF), d: lim(g.footR) }), clear: T(N_('sınır [m]: en az {a}'), { a: lim(g.cMin) }),
      cont: g.cont ? T(N_('sınır: basamak [m] {a}, kırılma [°] {b}'), { a: lim(g.stepMax), b: lim(g.kinkMax, 1) }) : '', pitch: T(N_('en çok [m]: {v}'), { v: g.pitchMax == null ? T(N_('sınırsız')) : f(g.pitchMax) }),
    },
  };
  if (V) {
    const say = T === tOut ? savedOut : (s) => s;
    if (V.cut == null) o.volume.push(T(N_('Kazı-dolgu ("{name}" → yerleşim yüzeyi) kontrol edilemedi: {neden}'), { name: V.name, neden: say(V.why) }));
    else {
      o.volume.push(T(N_('"{name}" → yerleşim yüzeyi, sınır içinde: kazı {k} m³ · dolgu {d} m³ · net {n} m³'), { name: V.name, k: f(V.cut, 1), d: f(V.fill, 1), n: f(V.net, 1) }));
      if (V.uncovered > 0) o.volume.push(T(N_('Hacim kısmidir: sınır içinde {a} m² karşılaştırılamadı'), { a: f(V.uncovered, V.uncovered < 1 ? 2 : 1) }));
      if (V.why) o.volume.push(T(N_('Hacim taslaktır: {neden}'), { neden: say(V.why) }));
      o.volume.push(V.balance != null ? T(N_('Denge (kazı × {c} − dolgu): {v} m³'), { c: f(g.compact), v: f(V.balance, 1) }) : g.compact == null ? T(N_('Denge kontrol edilemedi: kazının sıkışma çarpanı girilmedi')) : T(N_('Denge kontrol edilemedi: hacim tam ve onaylı yüzeylerden değil')));
    }
  }
  return o;
}
const kontrolsuz = N_('kontrol edilemedi');
/** Pencerenin arazi sonuç satırları */
function terrainNodes(L, res, shown, onShow) {
  const { h } = getHost(), S = res.terrain.sum, X = terrainTexts(S, t), small = 'font-size:11px', sev = (s) => (s === true ? SEV.ok : s === false ? SEV.bad : 'color:var(--unchecked)'), row = (text, o = {}) => h('div', o, text);
  return [
    row(t('Arazi sonucu: {v}', { v: X.result }), { style: `font-weight:700;${sev(S.state)}`, 'data-pvl': 'terrain-state' }),
    ...X.why.map((w) => h('div', { style: `${small};${sev(w.bad ? false : null)}`, 'data-why': w.key }, w.text, ...(shown ? [' ', h('button', { class: 'btn small', type: 'button', 'data-pvl': 'show', onclick: () => onShow(() => showTables(L, w.key)) }, t('Çizimde göster'))] : []))),
    ...X.holes.map((s) => row(s, { style: SEV.warn, 'data-pvl': 'holes' })),
    row(t('Sıra adımı {v}', { v: X.pitch })), row(t('Masa eğimi {v}', { v: X.plane })), row(t('Zemin eğimi {v}', { v: X.ground })), row(t('Ayak üst boyu {v}', { v: X.legs })),
    row(t('Alt kenar açıklığı {v}', { v: X.clear })), row(t('Masalar arası: {v}', { v: X.cont })),
    row(t('Ölçüt saatlerinde gölge alan masa: {v}', { v: X.crit }), { 'data-pvl': 'crit', style: S.crit?.n ? SEV.warn : null }),
    ...(X.hint ? [row(X.hint, { 'data-pvl': 'hint' })] : []), ...X.volume.map((s) => row(s, { 'data-pvl': 'earthwork' })),
  ];
}
/** Nedeni verilen masaları çizimde seçer */
function showTables(L, key) {
  const H = getHost(), ed = H.editor, doc = H.modelDoc || H.doc, k = toM(), say = H.app?.message ? H.app.message.bind(H.app) : H.toast, at = new Map(), cell = (v) => Math.round(v * 20); // 5 cm; masalar birbirinden uzaktır
  for (const id of doc.order) { const e = doc.items.get(id)?.e; if (e?.type === 'POLYLINE3D' && e.pvLayout === L.id && e.layer === LAYERS.table && e.vertices?.[0]) at.set(`${cell(e.vertices[0].x * k)}|${cell(e.vertices[0].y * k)}`, id); }
  if (H.app?.inLayout) { say?.(t('GESYERLES paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const old = layoutStale(L, doc, t); // pencere açıkken girdi değiştiyse çizimdeki masalar bu nedenlerin masaları değildir
  if (old) { say?.(old, true); return; }
  const ids = [], X = [], Y = [];
  for (const q of computeLayout(L).layout.tables) {
    if (!q.why.some((w) => whyKey(w) === key)) continue;
    const [x, y] = q.corners[0], i = cell(x), j = cell(y), hit = [0, -1, 1].flatMap((a) => [0, -1, 1].map((b) => at.get(`${i + a}|${j + b}`))).find((v) => v != null);
    if (hit != null) { ids.push(hit); for (const p of q.corners) { X.push(p[0] / k); Y.push(p[1] / k); } }
  }
  if (ids.length) {
    const lim = (l, f) => l.reduce((a, b) => f(a, b)), pad = 5 / k;
    ed.sel.clear(); for (const id of ids) ed.sel.add(id);
    ed.selectionChanged?.();
    H.renderer?.zoomBox?.([lim(X, Math.min) - pad, lim(Y, Math.min) - pad, lim(X, Math.max) + pad, lim(Y, Math.max) + pad]);
    H.renderer?.request?.();
  }
  say?.(ids.length ? tn('{n} masa seçildi', ids.length) : t('Masalar çizimde bulunamadı: yerleşimi yeniden yerleştirin'), !ids.length);
}
/** "Arazi" bölümü. Kayıt, yüzey seçilene kadar değişmez */
function terrainFields(L, { sec, add, full, num, sel, chk, update, build }) {
  const { h } = getHost(), all = terrainList(), G = L.terrain, small = { class: 'muted', style: 'font-size:11px', 'data-pvl': 'terrain-none' };
  sec(t('Arazi'));
  if (!all.length && !G) { full(h('div', small, t('Arazi yüzeyi yok: hesap düz zemin kabulüyledir (GESARAZI ile yüzey tanımlayın)'))); return; }
  const list = (id, first) => [h('option', { value: '', selected: !id }, first), ...(id && !all.some((x) => x.id === id) ? [h('option', { value: id, selected: true }, t('{v} (projede yok)', { v: terrainName(id, L) }))] : []), ...all.map((x) => h('option', { value: x.id, selected: x.id === id }, x.name))];
  add(t('Arazi yüzeyi'), h('select', { 'data-k': 'terrainId', onchange: (e) => { setTerrain(L, e.target.value); persist(); build(); } }, ...list(G?.id, t('— düz zemin —'))));
  if (!G) return;
  const tip = t('Taşıyıcı üreticisinin kılavuzundan ya da statik projeden alın; boş bırakılırsa bu denetim kontrol edilemedi yazılır'), n = (k, o = {}, title = tip) => num(G, k, { min: '0', ...o }, title), pair = (a, b, title = tip) => h('span', { class: 'row', style: 'gap:4px' }, n(a, { style: 'width:64px' }, title), n(b, { style: 'width:64px' }, title));
  add(t('Masa zemini nasıl izlesin'), sel(G, 'follow', Object.entries(FOLLOW).map(([v, s]) => [v, t(s)]), () => { update(); build(); }));
  if (G.follow !== 'step') add(t('Sıra ekseni eğimi en çok [°]'), n('tauMax'), tip);
  add(t('Sıra boyunca zemin eğimi en çok [%]'), n('guMax'), tip);
  add(t('Arkaya doğru zemin eğimi en çok [%]'), n('gvMax'), tip);
  add(t('Alt kenar açıklığı en az [m]'), n('cMin'), tip);
  add(t('Ön / arka ayak yeri, alt kenardan yatay [m]'), pair('footF', 'footR'), tip);
  add(t('Ayak üst boyu en az / en çok [m]'), pair('legMin', 'legMax'), tip);
  if (L.prm.pitchMode === 'shade') add(t('Sıra adımı en çok [m]'), n('pitchMax', { placeholder: t('sınırsız') }, null));
  full(chk(G, 'cont', t('Masalar arası basamak ve kırılmayı denetle')));
  add(t('Masalar arası basamak en çok [m]'), n('stepMax'), tip);
  add(t('Masalar arası kırılma en çok [°]'), n('kinkMax'), tip);
  full(chk(G, 'skipBad', t('Uygun olmayan masaları yerleştirme')));
  add(t('Ayak boyu sınıfı [m] / çakma derinliği [m] (boş: metrajda üst boy)'), pair('legClass', 'drive', null));
  add(t('Mevcut zemin (kazı-dolgu için)'), h('select', { 'data-k': 'baseId', onchange: (e) => { G.baseId = e.target.value || null; update(); } }, ...list(G.baseId, t('— yok —'))));
  add(t('Ayak çevresinde düzeltilecek alan [m²]'), n('pad', {}, null));
  add(t('Kazının sıkışma çarpanı'), n('compact', {}, null));
}

const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
function doPlace(L) {
  const H = getHost();
  if (H.app?.inLayout) { H.app.message?.(t('FV yerleşimi paftada yapılamaz — Model sekmesine geçin'), true); return null; }
  if (!drawingOpen()) { H.toast?.(t('Önce bir çizim açın'), true); return null; }
  const doc = H.doc, old = strayModules(doc, L);
  if (!old.n || !H.confirm) return putLayout(L);
  return H.confirm(t('Bu sınırın içinde önceki modüller var'), t('Kaydı bu projede bulunmayan {n} modül çizimde duruyor (DXF ve DWG yerleşim kaydını taşımaz). İkisi de kalırsa modüller üst üste biner ve metraj ikisini de sayar.', { n: old.n }), t('Eskileri sil ve yerleştir'), t('İkisini de sakla'))
    .then((a) => (a && getHost().doc === doc ? putLayout(L, a === true ? old.ids : []) : null));
}
function putLayout(L, drop = []) {
  const H = getHost(), r = placeLayout(H.doc, L, undefined, drop);
  if (!r.ok) { H.toast?.(r.errors.join('; '), true); return r; }
  H.renderLayers?.(); H.renderer?.request?.();
  const tt = r.res.layout.totals;
  H.toast?.(t('{name}: {modules} modül, {tables} masa{v} yerleştirildi{v2}', { name: L.name, modules: tt.modules, tables: tt.tables, v: r.res.cabling?.ok ? `, ${r.res.cabling.totals.strings} string` : '', v2: r.removed ? t(' (önceki çıktı silindi)') : '' }) + (r.res.terrain ? ` — ${t('Arazi sonucu: {v}', { v: t(RESULT[r.res.layout.terrain.state]) })}` : ''), !!r.res.terrain && r.res.layout.terrain.state === false);
  return r;
}
let pickFor = null;
function startPick(L) { pickFor = L; getHost().editor.run('pvlayout_target'); }
registerTool('pvlayout_target', (ed) => {
  const L = pickFor;
  const pts = [];
  return {
    prompt: t('GESYERLES — Evirici / toplama noktası(ları)nı gösterin (evirici sırasıyla); Enter: yerleştir, Esc: iptal'),
    onPoint(p) { pts.push([p[0], p[1]]); ed.app?.prompt?.(tn('{n}. nokta alındı — sonraki evirici noktası ya da Enter', pts.length)); },
    finish() {
      if (L && pts.length) { L.targets = pts; persist(); }
      const r = L ? doPlace(L) : null;
      if (r?.then) ed.finishTool(); else ed.finishTool(r?.ok ? t('FV yerleşimi çizime işlendi') : t('FV yerleşimi yapılmadı'));
    },
  };
});

function openLayoutDlg(L = null) {
  const H = getHost(), { h } = H;
  let after = null;
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('GES yerleşimi — modül masaları, sıra aralığı, string kablolama')),
      h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px' }, view(L, { onPlace: (LL, pick) => { after = () => (pick ? startPick(LL) : doPlace(LL)); resolve(true); close(); }, onShow: (fn) => { after = fn; resolve(true); close(); } })),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  }).then((v) => { after?.(); return v; });
}

// ---------------- sıra aralığı hesabı (bağımsız) ----------------
function pitchView() {
  const H = getHost(), { h, fmt } = H;
  const s = pvlStore();
  const st = s.pitchCalc || { L: 3.46, tilt: 25, azimuth: 180, lat: s.site?.lat ?? 39, from: 10, to: 14 }; // projeye ilk değişiklikte yazılır
  const out = h('div', { 'data-pvl': 'pitch' });
  const render = () => {
    const r = shadingPitch(st);
    if (!r.ok) { out.replaceChildren(...r.errors.map((e) => h('div', { class: 'bad' }, e))); return; }
    out.replaceChildren(
      h('div', { style: 'font-weight:700;margin-top:6px' }, t('Sıra adımı d = {pitch} m · GCR = {gcr} · sınır açısı {limitAngle}°', { pitch: fmt(r.pitch, 3), gcr: fmt(r.gcr, 3), limitAngle: fmt(r.limitAngle, 2) })),
      h('div', {}, t('Ölçüt günü {day}.{month} (δ = {declination}°); en kötü an {hour} h: güneş {elevation}°, azimut {azimuth}°, profil açısı {profile}°', { day: r.date.day, month: r.date.month, declination: fmt(r.declination, 2), hour: fmt(r.worst.hour, 2), elevation: fmt(r.worst.elevation, 2), azimuth: fmt(r.worst.azimuth, 2), profile: fmt(r.worst.profile, 2) })),
      h('div', { class: 'muted', style: 'font-size:11px' }, 'd = L·cosβ + L·sinβ·cos(γs − γ)/tan αs ; GCR = L/d ; tan α_lim = L·sinβ/(d − L·cosβ)'),
      ...r.notes.map((n) => h('div', { class: 'muted', style: 'font-size:11px' }, '• ' + n)));
  };
  const num = (k, l) => [h('label', {}, l), h('input', { type: 'number', step: 'any', value: String(st[k] ?? ''), 'data-k': k, oninput: (e) => { st[k] = e.target.value === '' ? null : +e.target.value; s.pitchCalc = st; persist(); render(); } })];
  const g = h('div', { class: 'prop-grid' }, ...num('L', t('Masa eğik derinliği L [m]')), ...num('tilt', t('Eğim β [°]')), ...num('azimuth', t('Azimut γ [°]')), ...num('lat', t('Enlem [°]')), ...num('from', t('Başlangıç (güneş saati)')), ...num('to', t('Bitiş (güneş saati)')));
  render();
  return h('div', {}, h('div', { style: 'font-weight:700;margin-top:8px' }, t('Sıra aralığı / GCR (kış gündönümü gölge ölçütü)')), g, out);
}

const SUN_KEYS = ['lat', 'lon', 'tz', 'year', 'month', 'day', 'hour', 'minute'];
function sunView() {
  const H = getHost(), { h, fmt } = H;
  const s = pvlStore();
  const now = new Date();
  const st = s.sunCalc || { lat: s.site?.lat ?? 39.93, lon: s.site?.lon ?? 32.86, tz: s.site?.tz ?? 3, year: now.getFullYear(), month: 12, day: 21, hour: 12, minute: 0 };
  const out = h('div', { 'data-pvl': 'sun' });
  const render = () => {
    if (SUN_KEYS.some((k) => sayi(st[k]) == null)) { out.replaceChildren(h('div', { style: 'color:var(--unchecked)' }, t('KONTROL EDİLEMEDİ — boş alanlara değer girin (0 yazılabilir)'))); return; }
    const bad = alanDenetimi([[st.lat, t('Enlem [°]'), -90, 90], [st.lon, t('Boylam [°] (doğu +)'), -180, 180], [st.tz, t('Saat dilimi (UTC+)'), -12, 14], [st.year, t('Yıl'), 1900, 2200], [st.month, t('Ay'), 1, 12], [st.day, t('Gün'), 1, 31], [st.hour, t('Saat'), 0, 24], [st.minute, t('Dakika'), 0, +st.hour >= 24 ? 0 : 59]]);
    if (!bad.length && !takvimdeVar(+st.year, +st.month, +st.day)) bad.push(t('{gun}.{ay}.{yil} takvimde olmayan bir tarih', { gun: String(st.day), ay: String(st.month), yil: String(st.year) }));
    if (bad.length) { out.replaceChildren(...bad.map((m) => h('div', { style: 'color:var(--unchecked)' }, `${kararMetni(null)}: ${m}`))); return; }
    try {
      const p = sunPosition({ ...st, second: 0 }, +st.lat, +st.lon);
      const eot = equationOfTime({ ...st, second: 0 });
      out.replaceChildren(h('div', { style: 'font-weight:700;margin-top:6px' }, t('Yükselti {elevation}° · azimut {azimuth}° · zenit {zenith}°', { elevation: fmt(p.elevation, 3), azimuth: fmt(p.azimuth, 3), zenith: fmt(p.zenith, 3) })),
        h('div', {}, t('Deklinasyon {declination}° · saat açısı {hourAngle}° · zaman denklemi {eot} dk', { declination: fmt(p.declination, 3), hourAngle: fmt(p.hourAngle, 3), eot: fmt(eot, 2) })),
        h('div', { class: 'muted', style: 'font-size:11px' }, t('Meeus (Astronomical Algorithms böl. 25) düşük doğruluk + kırılma düzeltmesi (1010 mbar, 10 °C); azimut kuzeyden saat yönünde.')));
    } catch (err) { out.replaceChildren(h('div', { class: 'bad' }, String(err?.message || err))); }
  };
  const num = (k, l) => [h('label', {}, l), h('input', { type: 'number', step: 'any', value: String(st[k] ?? ''), 'data-k': k, oninput: (e) => { st[k] = sayi(e.target.value) ?? ''; s.sunCalc = st; persist(); render(); } })];
  render();
  return h('div', {}, h('div', { class: 'prop-grid' }, ...num('lat', t('Enlem [°]')), ...num('lon', t('Boylam [°] (doğu +)')), ...num('tz', t('Saat dilimi (UTC+)')), ...num('year', t('Yıl')), ...num('month', t('Ay')), ...num('day', t('Gün')), ...num('hour', t('Saat')), ...num('minute', t('Dakika'))), out);
}

// ---------------- komutlar, menü, hesap sekmesi ----------------
registerCommand(['GESYERLES', 'FVYERLES', 'PVLAYOUT', 'GESYERLEŞ'], 'pvlayout');
registerAction('pvlayout', (ed, app) => {
  const H = getHost();
  if ((app || H.app)?.inLayout) { (app || H.app).message?.(t('GESYERLES paftada kullanılamaz — Model sekmesine geçin'), true); return null; }
  const doc = ed.doc;
  const ents = [...ed.sel].map((id) => doc.items.get(id)?.e), geom = geomFromEntities(ents, doc.blocks, isTerrainEntity);
  const land = ents.filter((e) => e && !e.pvLayout && isTerrainEntity(e)).map((e) => curveOf(e, doc.blocks)).filter(Boolean); // çizgi olarak da okunabilen arazi nesneleri
  if (!geom && land.some((c) => c.closed)) { (app || H.app)?.message?.(t('Seçimdeki kapalı çizgilerin hepsi arazi kaynağı: yerleşim sınırını ayrı katmana alın'), true); return null; }
  if (!geom) {
    if (pvlStore().layouts.length) return openLayoutDlg();
    (app || H.app)?.message?.(t('GESYERLES: çatı/arazi sınırını (kapalı polyline) ve varsa engelleri / yol çizgilerini seçip komutu çalıştırın'), true);
    return null;
  }
  const cur = layoutOnRoof(geom);
  if (cur) {
    const gone = [], kept = updateGeom(cur, geom, doc, gone);
    pvlStore().cur = curId = cur.id;
    (app || H.app)?.message?.(t('Bu sınırın mevcut yerleşimi güncellendi: {name}{kept} — "Çizime yerleştir" önceki modüllerin yerine yenilerini koyar', { name: cur.name, kept: kept ? tn(' ({n} önceki engel / yol korundu)', kept) : '' }));
    if (gone.length) (app || H.app)?.message?.(tn('Önceki {n} engel / yol arazi kaynağı olduğundan yerleşimden çıkarıldı', gone.length));
  }
  if (land.length) (app || H.app)?.message?.(tn('Seçimdeki {n} arazi nesnesi sınır ya da engel sayılmadı', land.length));
  return openLayoutDlg(cur || newLayout(geom));
}, { needsSel: true, emptySel: true });
registerCommand(['GESSIRA', 'SIRAARALIGI', 'SIRAARALIĞI', 'PVPITCH'], 'pvpitch');
registerAction('pvpitch', () => {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => { f.append(h('h2', {}, t('FV sıra aralığı ve GCR')), pitchView(), h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat')))); });
});
registerCommand(['GUNESKONUM', 'GÜNEŞKONUM', 'SUNPOS'], 'pvsun');
registerAction('pvsun', () => {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => { f.append(h('h2', {}, t('Güneş konumu')), sunView(), h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat')))); });
});
registerMenuItem({ label: t('GES yerleşimi (modül masaları, string)…'), kbd: 'GESYERLES', run: () => getHost().editor.run('GESYERLES') });
registerMenuItem({ label: t('FV sıra aralığı / GCR…'), kbd: 'GESSIRA', run: () => getHost().editor.run('GESSIRA') });
registerMenuItem({ label: t('Güneş konumu…'), kbd: 'GUNESKONUM', run: () => getHost().editor.run('GUNESKONUM') });
registerCalc({ key: 'pvlayout', label: t('GES yerleşimi, sıra aralığı ve güneş konumu'), render: () => { const { h } = getHost(); return h('div', {}, view(), sunView()); } });

// VOLTCAD XDATA: yerleşim kimliği ve string adı (DXF'te korunur)
registerXdataField({ key: 'pvLayout', label: t('FV yerleşimi'), get: (e) => (typeof e?.pvLayout === 'string' ? e.pvLayout : ''), set: (e, v) => { if (typeof v === 'string' && v.trim()) e.pvLayout = v.trim(); } });
registerXdataField({ key: 'pvString', label: t('FV string'), get: (e) => (typeof e?.pvString === 'string' ? e.pvString : ''), set: (e, v) => { if (typeof v === 'string' && v.trim()) e.pvString = v.trim(); } });
// GESSLD yazısının tasarımı ve çizim biçimi (src/pv/sld.js sldDrift; web görüntüleyici pvelec.js'i yüklemez, alan burada kayıtlı)
registerXdataField({ key: 'pvSld', label: t('FV tek hat şeması'), get: (e) => (typeof e?.pvSld === 'string' ? e.pvSld : ''), set: (e, v) => { if (typeof v === 'string' && v.trim()) e.pvSld = v.trim(); } });

// ---------------- metraj ----------------
/** Metraj özeti (JSON) → boqRows girdisi; ad ve modül etiketi veri, geri kalan metin çıktı dilinde */
const boqArgs = (s) => ({ ...s, moduleLabel: tOut('FV modülü — {label}', { label: nameOut(s.label) || tOut('modül') }) });
/** Metraj bölümü: çizimde çıktısı bulunan yerleşimler; modül adedi çizimdeki INSERT'lerden, diğerleri yerleştirme özetinden */
export function pvBoq(doc, layouts = getHost()?.project?.()?.ext?.[KEY]?.layouts || []) {
  const cat = 'FV yerleşimi'; // MALIYET kategorisi (src/boqcost.js CATS)
  const rows = [], notes = [];
  const count = drawnModules(doc), free = { n: 0 };
  // kaydı silinmiş / başka projeden (ör. DXF) gelen yerleşimin modülleri metrajdan sessizce düşmesin
  const known = new Set(layouts.filter((L) => L.last?.boq).map((L) => L.id));
  for (const [id, q] of count) if (!known.has(id)) free.n += q.n;
  for (const L of layouts) {
    const n = count.get(L.id)?.n || 0;
    if (!n || !L.last?.boq) continue;
    // metin saklanmaz, özetten çıktı dilinde yeniden kurulur (dil yerleştirmeden sonra değişse de); eski kayıtta saklı satırlar
    for (const r of L.last.boqSrc ? boqRows(boqArgs(L.last.boqSrc)) : L.last.boq) {
      // kind alanı olmayan eski kayıtlarda modül satırı adından tanınır
      const { kind, ...row } = { ...r, cat };
      if (kind === 'count' || (kind == null && r.item === 'String sayısı')) row.info = true; // bilgi satırı: malzeme değildir, maliyete girmez
      rows.push(kind === 'module' || (kind == null && r.unit === 'adet' && /^FV modülü/.test(r.item)) ? { ...row, qty: n } : row);
    }
    const old = layoutStale(L, doc);
    if (old) notes.push(old);
    if (L.last.boqSrc && !L.last.strings) notes.push(tOut('{name}: string kurulmadan yerleştirildi — DC kablo ve konnektör metrajda yok', { name: L.name }));
    if (L.last.terrain && L.last.terrain.state !== true) notes.push(tOut('{name}: arazi sonucu {sonuc}; dikme ve taşıyıcı metrajı bu hâliyle kesin değildir', { name: L.name, sonuc: tOut(RESULT[L.last.terrain.state]) }));
    if (n !== L.last.modules) notes.push(tOut('{name}: çizimde {n} modül var, yerleştirmede {modules} idi — taşıyıcı ve kablo metrajı için GESYERLES ile yeniden yerleştirin', { name: L.name, n, modules: L.last.modules }));
  }
  if (rows.length && layouts === getHost()?.project?.()?.ext?.[KEY]?.layouts) for (const d of pvDesigns()) notes.push(...designDiffs(d.id, tOut, doc).filter((x) => x.kind !== 'o').map((x) => x.text));
  if (free.n) rows.push({ cat, grp: tOut('FV yerleşimi'), item: tOut('FV modülü (yerleşim kaydı olmayan)'), qty: free.n, unit: tOut('adet') });
  if (rows.length) notes.push(tOut('FV yerleşimi: ray, kelepçe, ayak/kanca adetleri tipik masa kabulleriyle; DC kablo boyları dik açılı güzergâh tahmini (uç iniş payı ve yüzde pay dahil); konnektörler alan kablosu uçları başına bir parça sayılmıştır.'));
  return { rows, notes, skipBlocks: [MOD_BLOCK] };
}
registerBoqSection((doc, ctx) => (ctx?.project ? pvBoq(doc, ctx.project.ext?.[KEY]?.layouts || []) : pvBoq(doc)));

// ---------------- elektrik hesap raporu ----------------
export function reportSection(D, ctx = {}) {
  const layouts = ctx.layouts || getHost()?.project?.()?.ext?.[KEY]?.layouts || [];
  const f = ctx.f || ((v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })));
  const diffs = new Map(layouts === getHost()?.project?.()?.ext?.[KEY]?.layouts ? pvDesigns().map((d) => [d.id, designDiffs(d.id, tOut)]) : []); // bu kaydın modül farkı aşağıda kendisinden
  for (const L of layouts) {
    if (!L?.report || !L.last) continue;
    const S = L.last, P = S.prm || L.prm, M = S.module || L.module; // bütün satırlar aynı yerleştirmeden
    const X = S.terrain ? terrainTexts(S.terrain, tOut) : null;
    D.heading(tOut('FV yerleşimi — {name}', { name: L.name }), 2);
    D.kv([
      [tOut('Modül / masa'), tOut('{label} {length} × {width} m; masa {cols} × {rows} ({orient})', { label: nameOut(M?.label) || tOut('modül'), length: f(M?.length, 3), width: f(M?.width, 3), cols: P.nCols, rows: P.nRows, orient: P.orient === 'landscape' ? tcOut('kâğıt', 'yatay') : tcOut('kâğıt', 'dikey') })],
      ...(X ? terrainReport(S.terrain, X, P, f) : [
        [tOut('Montaj'), tOut('{v}, eğim {tilt}°, azimut {azimuth}°', { v: P.mount === 'inplane' ? tOut('çatı düzleminde') : tOut('eğimli sehpa'), tilt: f(P.tilt, 1), azimuth: f(P.azimuth, 1) })],
        [tOut('Sıra adımı'), tOut('{pitch} m ({v}); GCR {gcr}; sınır açısı {limitAngle}°', { pitch: f(S.pitch, 3), v: S.mode === 'shade' ? tOut('kış gündönümü {from}–{to} h gölgesiz', { from: f(P.from, 1), to: f(P.to, 1) }) : S.mode === 'gcr' ? tOut('GCR girdisi') : S.mode === 'inplane' ? tOut('çatı düzlemi') : tOut('elle'), gcr: f(S.gcr, 3), limitAngle: f(S.limitAngle, 2) })],
      ]),
      [tOut('Sonuç'), tOut('{modules} modül, {tables} masa, {rows} sıra{v}', { modules: S.modules, tables: S.tables, rows: S.rows, v: S.kWp != null ? `, ${f(S.kWp, 2)} kWp` : '' })],
      ...(S.strings ? [[tOut('String / DC kablo'), tOut('{strings} string; ana hat {homeRun} m, köprü {jumper} m, konnektör {connectors}', { strings: S.strings.strings, homeRun: f(S.strings.homeRun, 1), jumper: f(S.strings.jumper, 1), connectors: S.strings.connectors })]] : []),
    ], 8.5, 34);
    const live = [designConflict(L, tOut)?.text, ...((L.strings?.source === 'design' && diffs.get(L.strings.designId)) || []).filter((x) => x.gap || (x.id === L.id && !(Math.abs((S.kWp * 1000) / S.modules - (fin(L.module?.Pmax_W) ?? 0)) >= 0.01))).map((x) => x.text)], old = layoutStale(L), W0 = S.kWp > 0 && S.modules > 0 ? (S.kWp * 1000) / S.modules : null, W1 = fin(L.module?.Pmax_W);
    if (W0 != null && !(Math.abs(W0 - (W1 ?? 0)) < 0.01)) live.push(tOut('kWp yerleştirme anındaki {a} W modül gücüyledir; güncel modül gücü {b} — GESYERLES ile yeniden yerleştirin', { a: f(W0, 1), b: W1 > 0 ? `${f(W1, 1)} W` : '?' }));
    if (!hasKey(S)) live.unshift(tOut('Eski sürümle yapılmış yerleştirme: eğim, azimut, masa ve modül bilgisi güncel ayardan yazıldı, yerleştirmeyle aynı olduğu kontrol edilemedi — GESYERLES ile yeniden yerleştirin'));
    const st = S.terrain ? S.terrain.state : true, arazi = tOut('arazi ve taşıyıcı denetimleri');
    sectionVerdict(ctx, tOut('FV yerleşimi — {name}', { name: L.name }), { bad: [st === false && arazi], unk: [st !== false && st !== true && arazi], stale: [old], notes: [...live, ...layoutGaps(L, tOut)] });
    if (old) live.unshift(tOut('GÜNCEL DEĞİL: {note}', { note: old }));
    for (const n of [...live.filter(Boolean), ...(S.notes || []).map((n) => savedOut(n))]) D.para(tOut('Not: {note}', { note: n }), 7.6, { color: '0.55 0.4 0.05', gap: 0.3 });
    D.para(tOut(X ? NOTE_T : NOTE), 7.4, { color: '0.3 0.3 0.35' });
  }
}
registerReportSection(reportSection);
/** Arazili kayıtta "Montaj" ve "Sıra adımı" satırlarının yerine */
function terrainReport(S, X, P, f) {
  const join = (...a) => a.filter(Boolean).join('; ');
  return [
    [tOut('Arazi yüzeyi'), tOut('{name}: {n} nokta, {m} üçgen; kaynak: {list}; kot {z1} … {z2} m; kot belirsizliği ± [m]: {d}', { name: S.name, n: f(S.src.n, 0), m: f(S.src.m, 0), list: (S.src.kinds || []).map((x) => tOut(KIND_NAME[x] || x)).join(', ') || '—', z1: f(S.zMin, 2), z2: f(S.zMax, 2), d: S.zErr == null ? tOut('girilmedi') : f(S.zErr, 2) })],
    [tOut('Sonuç (arazi)'), join(X.result, ...X.why.map((w) => w.text))],
    [tOut('Masa düzlemi'), join(tOut('eğimli sehpa, girilen eğim {tilt}°, azimut {azimuth}°', { tilt: f(P.tilt, 1), azimuth: f(P.azimuth, 1) }), tOut('arazide eğim {v}', { v: X.plane }), tOut(FOLLOW[S.follow]), X.limits.tau)],
    [tOut('Sıra adımı'), join(X.pitch, P.pitchMode === 'gcr' ? tOut('GCR girdisi') : P.pitchMode === 'manual' ? tOut('elle') : join(tOut('ölçüt: kış gündönümü {from}–{to} h', { from: f(P.from, 1), to: f(P.to, 1) }), X.limits.pitch), tOut('Ölçüt saatlerinde gölge alan masa: {v}', { v: X.crit }))],
    [tOut('Zemin eğimi'), join(X.ground, X.limits.gu)],
    [tOut('Ayak üst boyu'), join(X.legs, X.limits.leg)],
    [tOut('Alt kenar açıklığı'), join(X.clear, X.limits.clear)],
    [tOut('Boş bırakılan yerler'), X.holes.join('; ') || tOut('yok')],
    [tOut('Masalar arası basamak / kırılma'), join(X.cont, X.limits.cont)],
    ...(X.hint || X.volume.length ? [[tOut('Kazı-dolgu'), join(...X.volume, X.hint)]] : []),
  ];
}
