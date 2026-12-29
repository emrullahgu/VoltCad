// Arazi yüzeyi: GESARAZI penceresi, dosyadan arazi alma, arazi üzerindeki boy. Belge: docs/features/pvterrain.md
//   GESARAZI, ARAZIMODEL, PVTERRAIN   çizimdeki nokta, eğri, kırık hat ve yüzlerden arazi yüzeyi tanımı ve durumu
//   ARAZIOKU, TERRAININ               NCN / XYZ / CSV / TXT / LandXML dosyasından arazi (.ncn, .xyz, .xml bırakılınca da)
//   ARAZIBOY, TERRAINLEN              seçili çizgilerin plandaki ve arazi üzerindeki boyu
// Saf mantık: src/pv/terrainsrc.js (toplama), terrain.js (TIN), terrainio.js (dosya). Kayıtta (extData('pvterrain')) yalnız kural ve ayar vardır;
// noktalar ve üçgenler çizimdedir, TIN bellekte tutulur. Kayıt yalnız kullanıcı yüzey oluşturunca yazılır.
import { registry, registerCommand, registerAction, registerMenuItem, registerXdataField, registerFileImporter, registerLayerRename, extData, getHost } from '../ext-api.js';
import { collectTerrain, layerCensus, isSourceEntity, terrainKind, heightText } from '../pv/terrainsrc.js';
import { buildTin, tinStats, suggestMaxEdge, outliers, volumeBetween, drape, FLAG } from '../pv/terrain.js';
import { decodeTerrainText, sniffPoints, readPoints, readLandXml, pointEntities, faceEntities } from '../pv/terrainio.js';
import { ringArea, cleanRing } from '../pv/layout.js';
import { isProxyType } from '../proxy/data.js';
import { mtextPlain } from '../text/mtext.js';
import { hashStr } from '../light/scenes.js';
import { UNIT_METERS, UNIT_NAMES } from '../units.js';
import { pathOf } from '../modify2.js';
import { newId } from '../editor.js';
import { todayIso } from '../i18nout.js';
import { sayi, kararMetni } from '../karar.js';
import { t, tOut, N_, localeNum, numLocale } from '../i18n.js';

const KEY = 'pvterrain';
/** Daha çok nokta üçgenlenmez; sessiz seyreltme yoktur */
export const MAX_POINTS = 300000;
export const MESH_LAYER = 'ARAZI-UCGEN';
const LAYER_COLORS = { 'ARAZI-NOKTA': '#c8a26a', 'ARAZI-YUZEY': '#9a8f7a', [MESH_LAYER]: '#8a8a8a' };
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
const upper = (s) => String(s ?? '0').replace(/ı/g, '\uE001').replace(/İ/g, '\uE002').toUpperCase(); // src/layerstates.js ile aynı kural
const toM = () => { const u = +getHost()?.unitMm?.(); return u > 0 ? u / 1000 : 1; };
const modelDoc = () => getHost()?.modelDoc || getHost()?.doc;
export const unitless = (doc) => !(UNIT_METERS[doc?.units] > 0);

// ---------------- kayıt ----------------
let fallback = null; // proje yokken (sınama)
const empty = () => ({ v: 1, seq: 0, cur: null, terrains: [] });
/** Arazi kayıtları {v, seq, cur, terrains}; kayıt yoksa null. write: yoksa oluşturur (yalnız kullanıcı yüzey oluştururken) */
export function terrainStore({ write = false } = {}) {
  const p = getHost()?.project?.();
  if (!p) return write ? (fallback ||= empty()) : fallback;
  if (!write) return Array.isArray(p.ext?.[KEY]?.terrains) ? p.ext[KEY] : null;
  const s = extData(KEY, empty());
  if (!Array.isArray(s.terrains)) s.terrains = [];
  return s;
}
export const terrainList = () => terrainStore()?.terrains || [];
const findTerrain = (id) => terrainList().find((x) => x.id === id) || null;

let saveTimer = null;
const saveNow = () => { clearTimeout(saveTimer); try { getHost()?.saveProject?.(); } catch { /* yer yok: main.js bildirir */ } };
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 250); saveTimer?.unref?.(); };

/** Yüzeyi kullanan yerleşim kayıtları */
const usersOf = (id) => (getHost()?.project?.()?.ext?.pvlayout?.layouts || []).filter((L) => L?.terrain?.id === id || L?.terrain?.baseId === id);
/** Yeni kimlik; silinen ya da geri alınan kaydınki yeniden kullanılmaz (yerleşimler ve çizimdeki ağ onu adıyla arar) */
function nextNo(s) {
  const used = [...s.terrains.map((x) => x.id), ...(getHost()?.project?.()?.ext?.pvlayout?.layouts || []).flatMap((L) => [L?.terrain?.id, L?.terrain?.baseId])];
  const doc = modelDoc();
  for (const id of doc?.order || []) { const m = doc.items.get(id)?.e?.pvTerrain; if (m) used.push(m.split('|')[0]); }
  return used.reduce((n, id) => { const m = /^ar-(\d+)$/.exec(id || ''); return m ? Math.max(n, +m[1]) : n; }, Math.max(0, +s.seq || 0)) + 1;
}
/** Kaydedilmemiş yeni kayıt */
const blank = (id, no, { name = null, rule = {}, file = null } = {}) => ({
  id, name: name || tOut('Arazi yüzeyi {no}', { no }), rule: { layers: [], kinds: [], textLayer: null, textDist: null, ...clone(rule) },
  zUnit: 'dwg', maxEdge: null, zErr: null, zeroZ: '', dupRule: '', outK: 8, accept: null, tol: 0.01, file,
});
/** Yeni yüzey kaydı oluşturur ve geçerli yapar */
export function newTerrain(o = {}) {
  const s = terrainStore({ write: true }), no = nextNo(s), T = blank(`ar-${no}`, no, o);
  s.seq = no; s.terrains.push(T); s.cur = T.id;
  saveNow();
  return T;
}

/** Seçilen nesnelerden kaynak kuralı: katmanlar ve türler; kotu 0 olanlar ancak başka kotlu nesne yoksa. Kaynak nesne yoksa null */
export function ruleFromEntities(ents) {
  const src = (ents || []).map((e) => [e, terrainKind(e)]).filter(([, q]) => q), solid = src.filter(([, q]) => q.kind !== 'text' && !q.zero);
  const flat = src.filter(([, q]) => q.kind !== 'text' && q.zero), num = src.filter(([e, q]) => q.kind === 'text' && Number.isFinite(heightText(plainText(e))));
  const byText = num.length > 0 && flat.some(([, q]) => q.kind === 'point' || q.kind === 'insert') && !solid.length; // kotsuz nokta + sayı yazısı
  const use = solid.length ? solid : flat;
  if (!use.length) return null;
  const uniq = (l) => { const m = new Map(); for (const x of l) if (!m.has(upper(x))) m.set(upper(x), String(x ?? '0')); return [...m.values()]; };
  return { layers: uniq(use.map(([e]) => e.layer)), kinds: [...new Set([...use.map(([, q]) => (q.kind === 'brk' ? 'break' : q.kind)), ...(byText ? ['text'] : [])])], textLayer: byText ? num[0][0].layer : null, textDist: null };
}
const plainText = (e) => (e.type === 'MTEXT' ? mtextPlain(e.text) : String(e.text ?? '')).trim();

/** Nesne herhangi bir arazi kaydının kaynağı mı (sınır, engel ya da yol sayılmaz) */
export const isTerrainEntity = (e) => terrainList().some((T) => isSourceEntity(e, T));

// ---------------- durum ----------------
const cache = new WeakMap(); // belge → Map(yüzey kimliği → {key, k, …}); üçgenleme yalnız iz değişince
const pos = (v) => { const n = sayi(v); return n != null && n > 0 ? n : null; };

function built(doc, T, k, S) {
  let m = cache.get(doc);
  if (!m) cache.set(doc, m = new Map());
  const old = m.get(T.id);
  if (old && old.key === S.key && old.k === k) return old;
  const b = { key: S.key, k, tin: null, errors: [], issues: null, stats: null, out: [] };
  try {
    const r = buildTin(S, { maxEdge: pos(T.maxEdge), tol: T.tol ?? 0.01, dupRule: T.dupRule || '' });
    Object.assign(b, { errors: r.errors, issues: r.issues, tin: r.ok ? r.tin : null });
    if (b.tin) {
      b.stats = tinStats(b.tin);
      if (!S.faces.length) b.out = outliers(b.tin, sayi(T.outK)).map(({ i, r: d }) => ({ x: S.pts[3 * i], y: S.pts[3 * i + 1], z: S.pts[3 * i + 2], r: d }));
    }
  } catch (err) { b.errors = [String(err?.message || err)]; }
  m.set(T.id, b);
  return b;
}
/** Aykırı noktaların izi: onay yalnız bu noktalar ve bu farklar içindir (yeni aykırı nokta ya da değişen komşu onayı düşürür) */
const outKey = (list) => hashStr(list.map((o) => [o.x, o.y, o.z, o.r].map((v) => v.toFixed(3)).join(',')).sort().join(';'));

/** Kuraldaki, çizimde hiç bulunmayan katmanlar */
function lostLayers(T, doc) {
  const have = new Set([...(doc.layers?.keys?.() || [])].map(upper)), miss = [...(T.rule?.layers || []), ...(T.rule?.kinds?.includes('text') && T.rule.textLayer ? [T.rule.textLayer] : [])].filter((l) => !have.has(upper(l)));
  if (!miss.length) return miss;
  const used = usedLayers(doc);
  return miss.filter((l) => !used.has(upper(l)));
}
function usedLayers(doc) { const s = new Set(), raw = new Set(); for (const id of doc?.order || []) raw.add(doc.items.get(id)?.e?.layer); for (const l of raw) s.add(upper(l)); return s; }

/**
 * Yüzeyin durumu. Her çağrı kaynağı yeniden toplar; üçgenleme yalnız kaynak ya da ayar değişince yapılır.
 * state: true hazır · null onay bekliyor (tin gösterim ve taslak içindir; kotu 0 nesnelerin kararı verilmeden hiç nokta yoksa null olabilir) · false kullanılamaz (tin null)
 * @returns {{state: true|null|false, reasons: string[], warnings: string[], T: object, tin: object|null, key: string, stats: object|null, issues: object|null,
 *   outliers: {x, y, z, r}[], accepted: boolean, src: {n: number, faces: number, count: object, zero: number, inBlock: number, badText: number, farText: number}}|null}
 *   kayıt yoksa null
 */
export function terrainState(id, doc = modelDoc(), k = toM()) {
  const T = findTerrain(id);
  if (!T) return null;
  const no = [], wait = [], warnings = [], R = T.rule || {}, kinds = R.kinds || [];
  const done = (o) => ({ state: no.length ? false : wait.length ? null : true, reasons: no.length ? no : wait, warnings, T, tin: null, key: '', stats: null, issues: null, outliers: [], accepted: false, src: null, ...o, ...(no.length ? { tin: null } : {}) });
  if (!doc?.items) { no.push(t('açık çizim yok')); return done({}); }
  const S = collectTerrain(doc, T, k), n = S.kind.length, C = S.count, src = { n, faces: S.faces.length / 3, count: C, zero: S.zero, inBlock: S.inBlock, badText: S.badText, farText: S.farText };
  const text = kinds.includes('text');
  if (!R.layers?.length) no.push(t('kaynak katmanı seçilmedi'));
  else if (!kinds.length) no.push(t('kaynak türü seçilmedi'));
  if (S.zero && !['use', 'skip'].includes(T.zeroZ)) wait.push(C.zeroContour ? t('kotu 0 olan {n} nesne ({c} çizgi) için karar verilmedi', { n: S.zero, c: C.zeroContour }) : t('kotu 0 olan {n} nesne için karar verilmedi', { n: S.zero }));
  if (text && !R.textLayer) wait.push(t('kot yazısı katmanı seçilmedi'));
  if (text && !pos(R.textDist)) wait.push(t('yazı ile nokta arası uzaklık girilmedi'));
  if (unitless(doc)) wait.push(t('çizimin birimi tanımsız'));
  const lost = lostLayers(T, doc);
  if (lost.length) wait.push(t('kaynak katmanı çizimde yok: {list}', { list: lost.join(', ') }));
  // uyarılar: durumu değiştirmez
  const w = (on, s) => { if (on) warnings.push(s); };
  w(C.zeroContour && T.zeroZ !== 'use', t('{n} eşyükselti eğrisinin kotu yok: eğrilere kot verin ya da noktalı kaynak kullanın', { n: C.zeroContour }));
  w(C.zeroVertex, t('{n} nesnenin yalnız bazı köşelerinin kotu 0: bu köşeler 0 kotuyla alındı', { n: C.zeroVertex }));
  w(S.inBlock, t('{n} blok içinde arazi nesnesi var, okunmadı: EXPLODE ile açın', { n: S.inBlock }));
  w(C.proxy, t('{n} özel nesne (Civil 3D, Netcad) okunamadı: yüzeyi LandXML ya da 3DFACE olarak alın', { n: C.proxy }));
  w(C.other, t('{n} kotlu nesne (yay, daire, katı…) arazi kaynağı olarak okunmaz', { n: C.other }));
  w(C.badGeom, t('{n} nesnenin koordinatı okunamadı, alınmadı', { n: C.badGeom }));
  w(C.zeroFace, t('{n} alansız yüz alınmadı', { n: C.zeroFace }));
  if (text) {
    w(S.badText, t('{n} yazı kot olarak okunamadı', { n: S.badText }));
    w(S.farText, t('{n} kot yazısı kullanılmadı (yakınında kotsuz nokta yok ya da hangi noktanın olduğu belirsiz)', { n: S.farText }));
    w(C.textInt, t('{n} kot yazısı tam sayı: nokta numarası olmadığını denetleyin', { n: C.textInt }));
    w(T.zUnit !== 'm' && Math.abs(k - 1) > 1e-9, t('Kot yazıları çizim biriminde ({b}) okunuyor: yazılar metre ise kot birimini metre seçin', { b: UNIT_NAMES[doc.units] || '?' }));
  }
  w(T.zUnit === 'm' && Math.abs(k - 1) > 1e-9, t('Kaynak kotları metre, çizim birimi {b}: 3B görünümde noktalar ile masalar ayrı kotta görünür; üçgen ağını çizime yazın', { b: UNIT_NAMES[doc.units] || '?' }));
  if (no.length) return done({ key: S.key, src });
  if (n > MAX_POINTS) { no.push(t('{n} nokta: en çok {max}. Kaynak katmanlarını azaltın', { n: num(n, 0), max: num(MAX_POINTS, 0) })); return done({ key: S.key, src }); }
  if (!n) { if (!S.zero || T.zeroZ) no.push(t('seçili katman ve türlerde kotlu nesne yok')); return done({ key: S.key, src }); }
  const b = built(doc, T, k, S), I = b.issues, st = b.stats, points = !S.faces.length;
  if (!b.tin) { no.push(...b.errors); return done({ key: S.key, src, issues: I }); }
  if (st.zMin == null) no.push(t('bütün üçgenler en uzun kenar sınırından büyük: kullanılabilir yüzey yok'));
  if (S.allZero) wait.push(t('Bütün kotlar 0: bu bir düzlem mi, kotsuz çizim mi ayırt edilemedi'));
  if (points && !pos(T.maxEdge)) wait.push(sayi(T.maxEdge) == null ? t('en uzun üçgen kenarı girilmedi') : t('en uzun üçgen kenarı sıfırdan büyük olmalı'));
  if (T.zErr != null && T.zErr !== '' && !(sayi(T.zErr) >= 0)) wait.push(t('kot belirsizliği geçersiz'));
  if (I.conflicts.length && !['mean', 'max', 'min'].includes(T.dupRule)) wait.push(t('aynı yerde farklı kot: {n} nokta için karar verilmedi', { n: I.conflicts.length }));
  if (I.crossings.length) wait.push(t('{n} yerde hatlar farklı kotla kesişiyor ya da başka kottaki noktadan geçiyor: çizimi düzeltin', { n: I.crossings.length }));
  if (I.overlap) wait.push(t('{n} yüz üst üste biniyor: kaynağı düzeltin', { n: I.overlap }));
  if (points && !pos(T.outK)) wait.push(t('aykırı nokta arama katsayısı girilmedi'));
  const accepted = b.out.length > 0 && T.accept === outKey(b.out);
  if (b.out.length && !accepted) wait.push(t('{n} aykırı nokta onaylanmadı', { n: b.out.length }));
  w(I.vertical, t('{n} düşey yüz alınmadı', { n: I.vertical }));
  w(st.p50 != null && (st.p50 > 100 || st.p50 < 0.1), t('Eğim olağandışı: kot ve yatay birimleri denetleyin'));
  w(st.flatPct > 5, t('Yalnız eğriden üretilmiş düz üçgenlerin alan payı %{v}: oradaki eğim ölçüm değildir, kontrol edilemez', { v: num(st.flatPct, 1) }));
  w(T.zErr == null || T.zErr === '', t('Kot belirsizliği girilmedi: ayak boyu denetimi kontrol edilemedi yazılır'));
  return done({ tin: b.tin, key: S.key, stats: st, issues: I, outliers: b.out, accepted, src });
}
/** Durumdaki aykırı noktaları doğru sayar */
export function acceptOutliers(st) { st.T.accept = outKey(st.outliers); persist(); }

/** Ondalık sayısı sabit, binlik ayraçlı */
const num = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : localeNum(+v.toFixed(d) + 0, numLocale(), d, true)); // + 0: "-0" yazılmaz

// ---------------- çizim: tek geri alma adımı ----------------
/** Katmanın çizimdeki adı; yoksa açar. Büyük/küçük harfi farklı yazılmış ad aynı katmandır: ikincisi açılırsa DXF / DWG'de ad yinelenir */
function ensureLayer(doc, name) {
  const have = [...doc.layers.keys()].find((l) => upper(l) === upper(name));
  if (have == null) doc.addLayer(name, LAYER_COLORS[name] || LAYER_COLORS[name.replace(/-(NO|\d+)$/, '')] || '#c8a26a');
  return have ?? name;
}
/** Kayıt listesindeki değişikliğin geri alma kancaları; yalnız bu kayıtlara dokunur */
function recordHooks(added, removed) {
  const flip = (put, drop, cur) => {
    const s = terrainStore({ write: true });
    s.terrains = s.terrains.filter((x) => !drop.some((d) => d.T.id === x.id));
    for (const { T, i } of put) if (!s.terrains.some((x) => x.id === T.id)) s.terrains.splice(i, 0, clone(T));
    s.cur = s.terrains.some((x) => x.id === cur.cur) ? cur.cur : s.terrains[0]?.id || null;
    s.seq = cur.seq;
    const p = getHost()?.project?.();
    if (cur.none && !s.terrains.length) { if (p?.ext) delete p.ext[KEY]; else fallback = null; }
    saveNow();
  };
  return (before, after) => ({ undo: () => flip(removed, added, before), redo: () => flip(added, removed, after), ownProject: true });
}
/** Pencerede az önce değişen ayar kendi adımında kalır, açılacak adıma karışmaz (src/sidestate.js) */
const settle = (doc) => registry.sideState?.settle?.(doc);
const mark = () => { const s = terrainStore(); return { none: !s, seq: s?.seq || 0, cur: s?.cur || null }; };

/**
 * Dosyadan okunan nesneler + arazi kayıtları, tek geri alma adımı.
 * @param {{name: string, layer: string, kinds: string[], ents: object[]}[]} parts her parça kendi katmanında bir yüzey kaydı olur
 * @returns {object[]} yeni kayıtlar; işlem çizime uygulanmadıysa (salt okunur) boş
 */
export function importTerrain(doc, label, parts, file = null) {
  settle(doc);
  const before = mark(), made = [], had = new Set(doc.layers.keys()), as = new Map([...new Set(parts.flatMap((p) => [p.layer, ...p.ents.map((e) => e.layer)]))].map((l) => [l, ensureLayer(doc, l)]));
  parts = parts.map((p) => ({ ...p, layer: as.get(p.layer), ents: p.ents.map((e) => (as.get(e.layer) === e.layer ? e : { ...e, layer: as.get(e.layer) })) }));
  const s = terrainStore({ write: true });
  for (const p of parts) { const no = nextNo(s), T = blank(`ar-${no}`, no, { name: p.name, rule: { layers: [p.layer], kinds: p.kinds }, file }); s.seq = no; s.terrains.push(T); made.push(T); }
  s.cur = made[0].id;
  const recs = made.map((T) => ({ T: clone(T), i: s.terrains.indexOf(T) }));
  doc.commit(label, parts.flatMap((p) => p.ents.map((e) => ({ id: newId(), before: null, after: e }))), recordHooks(recs, [])(before, mark()));
  if (!terrainList().some((x) => x.id === made[0].id)) { // salt okunur çizim: işlem geri çevrildi, kayıt kancayla gitti
    for (const l of [...doc.layers.keys()]) if (!had.has(l)) doc.layers.delete(l);
    return [];
  }
  saveNow();
  return made;
}
const meshIds = (doc, id) => (doc?.order || []).filter((x) => doc.items.get(x)?.e?.pvTerrain?.split('|')[0] === id);
/** Yüzeyi siler: kayıt ve çizimdeki renkli ağı. Kaynak nesneler çizimde kalır */
export function deleteTerrain(doc, id) {
  settle(doc);
  const before = mark(), s = terrainStore(), i = s?.terrains.findIndex((x) => x.id === id) ?? -1;
  if (i < 0) return false;
  const [T] = s.terrains.splice(i, 1);
  if (s.cur === id) s.cur = s.terrains[Math.min(i, s.terrains.length - 1)]?.id || null;
  doc.commit(t('Arazi yüzeyini sil: {name}', { name: T.name }), meshIds(doc, id).map((x) => ({ id: x, before: structuredClone(doc.items.get(x).e), after: null })), recordHooks([], [{ T: clone(T), i }])(before, mark()));
  saveNow();
  return true;
}

// ---------------- eğim renkli üçgen ağı ----------------
/** Eğim sınıfları [%]: alt sınır ve renk (ACI). Düz (yalnız eğriden) ve ince kenar üçgeninin eğimi ölçüm değildir: gri */
export const SLOPE_CLASSES = Object.freeze([[0, 3], [5, 70], [10, 2], [15, 40], [20, 30], [25, 1]].map(([from, color], i, l) => Object.freeze({ from, to: l[i + 1]?.[0] ?? null, color })));
const FLAT_COLOR = 8;
const SWATCH = { 3: '#00ff00', 70: '#7fff00', 2: '#ffff00', 40: '#ffbf00', 30: '#ff7f00', 1: '#ff0000', 8: '#808080' };
/** Üçgen → sınıf no; −1 düz, −2 kullanılamaz (uzun kenarlı) */
function classesOf(tin) {
  const { X, Y, Z, tri, flag, thin } = tin, m = flag.length, cls = new Int8Array(m), area = new Float64Array(SLOPE_CLASSES.length + 2), count = new Int32Array(SLOPE_CLASSES.length + 2);
  for (let q = 0; q < m; q++) {
    const a = tri[3 * q], b = tri[3 * q + 1], c = tri[3 * q + 2], ux = X[b] - X[a], uy = Y[b] - Y[a], vx = X[c] - X[a], vy = Y[c] - Y[a], p = Z[b] - Z[a], r = Z[c] - Z[a], d = ux * vy - uy * vx;
    const g = (100 * Math.hypot(p * vy - r * uy, r * ux - p * vx)) / d;
    let k = flag[q] & FLAG.long ? -2 : flag[q] & FLAG.flat || thin?.[q] ? -1 : SLOPE_CLASSES.length - 1;
    if (k >= 0) while (k > 0 && g < SLOPE_CLASSES[k].from - 1e-9) k--;
    cls[q] = k; area[k < 0 ? SLOPE_CLASSES.length - 1 - k : k] += d / 2; count[k < 0 ? SLOPE_CLASSES.length - 1 - k : k]++;
  }
  return { cls, area, count };
}
/** Eğim sınıflarının plan alanı [m²] ve üçgen sayısı: {classes: [{from, to, color, area, n}], flat: {area, n}, long: {area, n}} */
export function slopeClasses(tin) {
  const { area, count } = classesOf(tin), K = SLOPE_CLASSES.length;
  return { classes: SLOPE_CLASSES.map((c, i) => ({ ...c, area: area[i], n: count[i] })), flat: { area: area[K], n: count[K] }, long: { area: area[K + 1], n: count[K + 1] } };
}
const hashes = new WeakMap();
/** Üçgenlerin özeti: çizimdeki ağ bu yüzeyden mi */
function tinHash(tin) {
  let h = hashes.get(tin);
  if (h) return h;
  let a = 0x811c9dc5, b = 0x9747b28c;
  const eat = (arr, k) => { const u = k ? Int32Array.from(arr, (v) => Math.round(v * k)) : arr; for (let i = 0; i < u.length; i++) { a = Math.imul(a ^ u[i], 0x01000193); b = Math.imul(b ^ (u[i] + i), 0x5bd1e995); b ^= b >>> 13; } };
  eat(tin.org, 1000); eat(tin.X, 1000); eat(tin.Y, 1000); eat(tin.Z, 1000); eat(tin.tri); eat(tin.flag);
  hashes.set(tin, h = `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`);
  return h;
}
/** Üçgen ağının nesneleri (3DFACE, çizim birimi). Kullanılamaz (uzun kenarlı) üçgen yazılmaz: orada arazi verisi yoktur */
export function meshEntities(T, tin, k = toM()) {
  const { X, Y, Z, tri, org } = tin, { cls } = classesOf(tin), tag = `${T.id}|${tinHash(tin)}`, out = [];
  const P = (i) => ({ x: (X[i] + org[0]) / k, y: (Y[i] + org[1]) / k, z: Z[i] / k });
  for (let q = 0; q < cls.length; q++) if (cls[q] > -2) out.push({ type: '3DFACE', layer: MESH_LAYER, colorIndex: cls[q] < 0 ? FLAT_COLOR : SLOPE_CLASSES[cls[q]].color, corner1: P(tri[3 * q]), corner2: P(tri[3 * q + 1]), corner3: P(tri[3 * q + 2]), corner4: P(tri[3 * q + 2]), pvTerrain: tag });
  return out;
}
/** Renkli ağı çizime yazar; öncekinin yerine geçer, tek geri alma adımı. @returns {{added, removed}} */
export function writeMesh(doc, st, k = toM()) {
  settle(doc);
  const old = meshIds(doc, st.T.id), layer = ensureLayer(doc, MESH_LAYER), ents = meshEntities(st.T, st.tin, k);
  for (const e of ents) e.layer = layer;
  const op = doc.commit(t('Arazi üçgen ağı: {name}', { name: st.T.name }), [...old.map((id) => ({ id, before: structuredClone(doc.items.get(id).e), after: null })), ...ents.map((e) => ({ id: newId(), before: null, after: e }))]);
  return op ? { added: ents.length, removed: old.length } : { added: 0, removed: 0 }; // salt okunur çizim: yazılmadı
}
/** Üçgen köşelerinin toplamı [x, y, z] (m) ve üçgen sayısı: eksilen, çoğalan ya da taşınan ağ için */
function meshSum(faces) { const s = [0, 0, 0, 0]; for (const f of faces) { s[3]++; for (const p of f) for (let i = 0; i < 3; i++) s[i] += p[i]; } return s; }
/** Çizimdeki ağ: '' yok · 'ok' yüzeyle aynı · 'old' kaynak ya da ayar değişti, ağın üçgenleri silindi, çoğaltıldı ya da taşındı */
export function meshStatus(doc, st, k = toM()) {
  const ids = meshIds(doc, st.T.id);
  if (!ids.length) return '';
  const tag = st.tin ? `${st.T.id}|${tinHash(st.tin)}` : null;
  if (!tag || !ids.every((id) => { const e = doc.items.get(id).e; return e.type === '3DFACE' && e.corner1 && e.corner2 && e.corner3 && e.pvTerrain === tag; })) return 'old'; // patlatılmış ağın çizgileri etiketi taşıyabilir
  const { X, Y, Z, tri, flag, org } = st.tin, used = [];
  for (let q = 0; q < flag.length; q++) if (!(flag[q] & FLAG.long)) used.push([0, 1, 2].map((i) => [X[tri[3 * q + i]], Y[tri[3 * q + i]], Z[tri[3 * q + i]]]));
  const a = meshSum(used), b = meshSum(ids.map((id) => { const e = doc.items.get(id).e; return [e.corner1, e.corner2, e.corner3].map((p) => [p.x * k - org[0], p.y * k - org[1], (p.z || 0) * k]); }));
  return a[3] === b[3] && [0, 1, 2].every((i) => Math.abs(a[i] - b[i]) <= 1e-3 + 1e-6 * a[3]) ? 'ok' : 'old';
}

// ---------------- arazi üzerindeki boy ----------------
const LINES = new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'ARC', 'CIRCLE', 'ELLIPSE', 'SPLINE']);
const ARC_STEP = 0.01; // rad: kirişle yay arasındaki boy farkı 4·10⁻⁶ (ekran kırıklığında 1,8·10⁻⁴)
/** Çizginin plan yolu {pts, closed} (çizim birimi); daire ve yaylar ekrandakinden ince kırılır. Çizgi değilse null */
function planPath(e, blocks) {
  const at = (cx, cy, r, a0, sw, ends) => { const n = Math.min(4096, Math.max(1, Math.ceil(Math.abs(sw) / ARC_STEP))); return Array.from({ length: n + (ends ? 1 : 0) }, (_, i) => { const a = a0 + (sw * i) / n; return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), bulge: 0 }; }); };
  const flat = (vertices, flag) => ({ type: 'LWPOLYLINE', layer: e.layer, flag, elevation: e.center.z || 0, extrusionDirection: e.extrusionDirection, vertices });
  if (e.type === 'CIRCLE' && e.radius > 0) return pathOf(flat(at(e.center.x, e.center.y, e.radius, 0, 2 * Math.PI, false), 1), blocks);
  if (e.type === 'ARC' && e.radius > 0) { const sw = (((e.endAngle - e.startAngle) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI; return pathOf(flat(at(e.center.x, e.center.y, e.radius, e.startAngle, sw, true), 0), blocks); }
  const V = e.vertices;
  if ((e.type !== 'LWPOLYLINE' && e.type !== 'POLYLINE2D') || !V?.some((v) => v.bulge)) return pathOf(e, blocks);
  const v = V.filter((q) => !(q.flag & 16)), out = [], closed = (e.flag & 1) === 1;
  v.forEach((p, i) => {
    const q = v[i + 1] || (closed ? v[0] : null), b = p.bulge || 0, c = q ? Math.hypot(q.x - p.x, q.y - p.y) : 0;
    out.push({ ...p, bulge: 0 });
    if (!b || !(c > 0)) return;
    const sw = 4 * Math.atan(b), h = (1 / b - b) / 4, cx = (p.x + q.x) / 2 - h * (q.y - p.y), cy = (p.y + q.y) / 2 + h * (q.x - p.x); // merkez, kirişin ortasından dik
    out.push(...at(cx, cy, Math.hypot(p.x - cx, p.y - cy), Math.atan2(p.y - cy, p.x - cx), sw, false).slice(1));
  });
  return pathOf({ ...e, vertices: out }, blocks);
}
/** Çizgilerin plandaki ve arazi üzerindeki boyu [m]. @returns {{rows: {type, layer, plan, len, gap}[], skipped: number, total: {plan, len, gap}}} gap: arazi verisi olmayan plan boyu (len içinde planda sayılır) */
export function terrainLengths(ents, tin, k = toM(), blocks = new Map()) {
  const rows = [], total = { plan: 0, len: 0, gap: 0 };
  let skipped = 0;
  for (const e of ents) {
    const p = LINES.has(e?.type) ? planPath(e, blocks) : null;
    if (!p) { skipped++; continue; }
    const r = drape(tin, p.pts.map(([x, y]) => [x * k, y * k]));
    rows.push({ type: e.type, layer: e.layer, plan: r.plan, len: r.len, gap: r.gap });
    for (const f of ['plan', 'len', 'gap']) total[f] += r[f];
  }
  return { rows, skipped, total };
}
const TYPE_NAME = { LINE: N_('Çizgi'), LWPOLYLINE: N_('Polyline'), POLYLINE2D: N_('Polyline'), POLYLINE3D: N_('3B polyline'), ARC: N_('Yay'), CIRCLE: N_('Daire'), ELLIPSE: N_('Elips'), SPLINE: N_('Spline') };

// ---------------- pencere ortak ----------------
const SEV = { true: 'color:var(--ok)', false: 'color:var(--danger)', null: 'color:var(--unchecked)' }, WARN = 'color:var(--warn)', SMALL = 'font-size:11px', TABLE = 'border-collapse:collapse;font-size:12px;width:100%';
const say = (m, bad = false) => { const H = getHost(); (H?.app?.message ? H.app.message.bind(H.app) : H?.toast)?.(m, bad); };
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
const stateText = (st) => (st.state === true ? t('ARAZİ HAZIR') : st.state === null ? t('ONAY BEKLİYOR — {liste}', { liste: st.reasons.join('; ') }) : t('KULLANILAMAZ — {liste}', { liste: st.reasons.join('; ') }));
const unitNote = (h, act) => h('div', { style: WARN, 'data-ar': 'unit' }, t('Çizimin birimi tanımsız: program milimetre sayar. Haritacı dosyası çoğunlukla metredir; birimi seçin'), ' ', h('button', { class: 'btn small', type: 'button', 'data-ar': 'units', onclick: act }, t('Birimler…')));
const surfaceOption = (h, T, cur) => h('option', { value: T.id, selected: T.id === cur }, T.name);

/** Verilen yerlere (m) düşen kaynak noktaların ve oradan geçen hatların nesne kimlikleri */
export function entitiesAt(doc, T, places, k = toM()) {
  const S = collectTerrain(doc, T, k), tol = Math.max(T.tol ?? 0.01, 0.001) * 1.5, cell = new Map(), hit = new Set();
  const key = (i, j) => `${i},${j}`, near = (x, y) => { const i = Math.floor(x), j = Math.floor(y); for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const p of cell.get(key(i + a, j + b)) || []) if (Math.hypot(p.x - x, p.y - y) <= tol) return true; return false; };
  for (const p of places) { const q = key(Math.floor(p.x), Math.floor(p.y)); if (cell.has(q)) cell.get(q).push(p); else cell.set(q, [p]); }
  for (let i = 0; i < S.kind.length; i++) if (near(S.pts[3 * i], S.pts[3 * i + 1])) hit.add(S.ids[i]);
  const lines = places.filter((p) => p.z1 != null); // kesişme noktası köşe olmayabilir
  for (let s = 0; lines.length && s < S.segs.length; s += 2) {
    const a = 3 * S.segs[s], b = 3 * S.segs[s + 1], ax = S.pts[a], ay = S.pts[a + 1], dx = S.pts[b] - ax, dy = S.pts[b + 1] - ay, L2 = dx * dx + dy * dy;
    for (const p of lines) { const u = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / L2)); if (Math.abs(ax + u * dx - p.x) <= tol && Math.abs(ay + u * dy - p.y) <= tol) { hit.add(S.ids[S.segs[s]]); break; } }
  }
  return [...hit].map((i) => doc.order[i]).filter((id) => id != null);
}
function selectAt(T, places) {
  const H = getHost(), ed = H.editor, doc = modelDoc(), ids = entitiesAt(doc, T, places);
  ed.sel.clear(); for (const id of ids) ed.sel.add(id);
  ed.selectionChanged?.();
  if (ids.length) {
    const k = toM(), X = places.map((p) => p.x / k), Y = places.map((p) => p.y / k), lim = (l, f) => l.reduce((a, b) => f(a, b)), pad = 10 / k;
    H.renderer?.zoomBox?.([lim(X, Math.min) - pad, lim(Y, Math.min) - pad, lim(X, Math.max) + pad, lim(Y, Math.max) + pad]);
  }
  H.renderer?.request?.();
  say(ids.length ? t('{n} kaynak nesne seçildi', { n: ids.length }) : t('Kaynak nesne bulunamadı'), !ids.length);
}

// ---------------- GESARAZI ----------------
const KINDS = [['point', N_('Nokta (POINT)')], ['insert', N_('Nokta bloğu (ekleme kotu)')], ['contour', N_('Eşyükselti eğrisi')], ['break', N_('3B çizgi / kırık hat')], ['face', N_('3B yüzey ve ağ')], ['text', N_('Kot yazısı')]];
const CENSUS = [['point', N_('{n} nokta')], ['insert', N_('{n} blok')], ['contour', N_('{n} eğri')], ['brk', N_('{n} kırık hat')], ['face', N_('{n} yüz')], ['text', N_('{n} sayı yazısı')], ['zero', N_('kotu 0: {n}')], ['inBlock', N_('içinde arazi olan blok: {n}')], ['custom', N_('okunamayan özel nesne: {n}')]];
/** layerCensus + yalnız okunamayan özel nesne (Civil 3D, proxy) taşıyan katmanlar */
function census(doc) {
  const m = new Map(layerCensus(doc).map((r) => [upper(r.layer), r]));
  for (const id of doc.order || []) {
    const e = doc.items.get(id)?.e;
    if (!e || !(isProxyType(e.type) || /^AEC/i.test(e.type || ''))) continue;
    const q = upper(e.layer), r = m.get(q) || { layer: String(e.layer ?? '0') };
    r.custom = (r.custom || 0) + 1; m.set(q, r);
  }
  return [...m.values()];
}
const MAX_LIST = 20;

/** @param {{sel?: object[], notes?: string[]}} o sel: pencere açılırken seçili nesneler; notes: dosyadan alma sonucu @param {(act: Function) => void} leave pencereyi kapatıp işi yapar */
function view({ sel = [], notes = [] }, leave) {
  const H = getHost(), { h } = H, doc = modelDoc(), wrap = h('div', { 'data-ar': 'root' }), out = h('div', { 'data-ar': 'result' }), extra = h('div', { 'data-ar': 'volume' });
  const rule = ruleFromEntities(sel), k = toM(), cen = census(doc), btn = (id, label, onclick, o = {}) => h('button', { class: 'btn small', type: 'button', 'data-ar': id, onclick, ...o }, label);
  const ring = ringOf(sel, doc, k);
  let timer = null;
  const build = () => {
    clearTimeout(timer); extra.replaceChildren();
    const s = terrainStore(), T = s && (s.terrains.find((x) => x.id === s.cur) || s.terrains[0]), g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const full = (...el) => g.append(h('div', { style: 'grid-column:1/-1' }, ...el)), sec = (x) => full(h('b', { style: 'font-size:12px' }, x)), add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const head = h('div', { class: 'actions', style: 'justify-content:flex-start' }, h('button', { class: 'btn', type: 'button', 'data-ar': 'new', onclick: () => { newTerrain({ rule: rule || {} }); notes = []; build(); } }, t('Yeni yüzey')), h('button', { class: 'btn', type: 'button', 'data-ar': 'file', onclick: () => leave(() => importFlow()) }, t('Dosyadan al…')));
    const noteEl = notes.length ? h('div', { 'data-ar': 'notes', style: 'max-height:120px;overflow:auto;margin-top:6px' }, ...notes.map((x) => h('div', {}, x))) : '';
    const tip = rule ? t('Seçimden önerilen kaynak: {list}', { list: `${rule.layers.join(', ')} (${rule.kinds.map((x) => t(KINDS.find((q) => q[0] === x)[1])).join(', ')})` }) : '';
    if (!T) {
      wrap.replaceChildren(noteEl, h('p', {}, t('Henüz arazi yüzeyi yok. Kotlu nokta, eğri, kırık hat ya da yüzleri seçip "Yeni yüzey" ile başlayın ya da dosyadan alın.')), tip ? h('p', { 'data-ar': 'tip' }, tip) : '', unitless(doc) ? unitNote(h, () => leave(units)) : '', head);
      return;
    }
    T.rule ||= {}; const R = T.rule; R.layers ||= []; R.kinds ||= [];
    const render = () => { clearTimeout(timer); timer = null; if (!findTerrain(T.id)) return; extra.replaceChildren(); out.replaceChildren(...result(T, render)); }; // pencere kapanıp başka çizime geçildiyse gecikmeli hesap yapılmaz
    const later = () => { persist(); clearTimeout(timer); if (doc.items.size > 5000) out.replaceChildren(h('div', { class: 'muted' }, t('Hesaplanıyor…'))); timer = setTimeout(render, 300); timer?.unref?.(); };
    const now = () => { persist(); render(); };
    const field = (o, f, a = {}) => h('input', { type: 'number', step: 'any', min: '0', value: o[f] == null ? '' : String(o[f]), 'data-k': f, oninput: (e) => { o[f] = sayi(e.target.value); later(); }, onchange: (e) => { o[f] = sayi(e.target.value); now(); }, ...a });
    const sel2 = (o, f, opts, after = now) => h('select', { 'data-k': f, onchange: (e) => { o[f] = e.target.value || (f === 'textLayer' ? null : ''); after(); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: (o[f] ?? '') === v }, l)));
    const tick = (on, label, set, key, v) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: on, [key]: v, onchange: (e) => { set(e.target.checked); persist(); build(); } }), label);
    const toggle = (list, v, on) => { const i = list.findIndex((x) => upper(x) === upper(v)); if (on && i < 0) list.push(v); else if (!on && i >= 0) list.splice(i, 1); };

    if (s.terrains.length > 1) add(t('Kayıt'), h('select', { 'data-k': 'terrain', onchange: (e) => { s.cur = e.target.value; persist(); notes = []; build(); } }, ...s.terrains.map((x) => surfaceOption(h, x, T.id))));
    add(t('Ad'), h('input', { type: 'text', value: T.name, 'data-k': 'name', onchange: (e) => { T.name = e.target.value.trim() || T.name; e.target.value = T.name; persist(); } }));
    if (T.file) full(h('span', { class: 'muted', style: SMALL }, t('Dosya: {name} ({date})', { name: T.file.name, date: T.file.date || '—' })));
    sec(t('Kaynak nesneler'));
    if (tip) full(h('span', { 'data-ar': 'tip', style: SMALL }, tip), ' ', btn('take', t('Kaynağı seçimden al'), () => { Object.assign(R, clone(rule), { textDist: R.textDist ?? null }); persist(); build(); }));
    const known = new Set(cen.map((r) => upper(r.layer))), layers = [...cen, ...R.layers.filter((l) => !known.has(upper(l))).map((layer) => ({ layer }))];
    full(h('div', { style: 'max-height:150px;overflow:auto', 'data-ar': 'layers' }, ...(layers.length ? layers.map((r) => h('div', {}, tick(R.layers.some((l) => upper(l) === upper(r.layer)), `${r.layer}: ${CENSUS.filter(([f]) => r[f]).map(([f, x]) => t(x, { n: r[f] })).join(' · ') || t('kaynak nesne yok')}`, (on) => toggle(R.layers, r.layer, on), 'data-layer', r.layer))) : [h('span', { class: 'muted' }, t('Çizimde kotlu nesne yok'))])));
    full(h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:2px 12px' }, ...KINDS.map(([v, l]) => tick(R.kinds.includes(v), t(l), (on) => toggle(R.kinds, v, on), 'data-kind', v))));
    if (R.kinds.includes('text')) {
      const tl = cen.filter((r) => r.text).map((r) => r.layer);
      if (R.textLayer && !tl.includes(R.textLayer)) tl.push(R.textLayer);
      add(t('Kot yazısı katmanı'), sel2(R, 'textLayer', [['', t('— seçin —')], ...tl.map((l) => [l, l])]));
      add(t('Yazı ile nokta arası en çok [m]'), field(R, 'textDist'));
    }
    add(t('Kot birimi'), sel2(T, 'zUnit', [['dwg', t('çizim birimiyle aynı')], ['m', t('metre')]]));
    const edge = field(T, 'maxEdge'), offer = h('span', { 'data-ar': 'offer' });
    add(t('En uzun üçgen kenarı [m]'), h('span', { class: 'row', style: 'gap:6px' }, edge, offer), t('Kenarı bundan uzun üçgen arazi verisi sayılmaz (çizili eğri ve kırık hat kenarları sınırlanmaz)'));
    add(t('Kot belirsizliği ± [m]'), field(T, 'zErr'), t('Ölçüm noktasında ölçü hatası; eğriden okunan kotta daha büyüktür. Büyük Ölçekli Harita ve Harita Bilgileri Üretim Yönetmeliği (RG 26.06.2018, 30460 mük.) md. 91 ve 93\'e göre hata sınırı 1/1000 haritada 29 cm, 1/5000 haritada 89 cm'));
    add(t('Aykırı nokta arama katsayısı'), field(T, 'outK'), t('Komşularından farkı, farkların ortanca sapmasının bu katını ve 0,5 m\'yi aşan nokta listelenir. Arama aracıdır; arazinin kenarındaki noktalara bakılmaz'));

    const result = (T0, again) => {
      const st = terrainState(T0.id, doc, k), el = [], line = (x, o = {}) => el.push(h('div', o, x)), S = st.src, I = st.issues, q = st.stats;
      offer.replaceChildren();
      if (st.stats && !S.faces) { const v = suggestMaxEdge(null, st.stats.medEdge); if (v) /* sınır bütün üçgenleri dışladıysa da gerekir */ offer.append(btn('suggest', t('Öneriyi al ({v} m)', { v: num(v, 2) }), () => { T0.maxEdge = v; edge.value = String(v); persist(); again(); }, { title: t('Ortanca üçgen kenarının 5 katı; girinti ve boşluklarda üçgen kalmadığını denetleyin') })); }
      el.push(h('div', { style: `margin-top:8px;font-weight:700;${SEV[st.state]}`, 'data-ar': 'state' }, stateText(st)));
      if (unitless(doc)) el.push(unitNote(h, () => leave(units)));
      const pick = (label, f, opts) => el.push(h('div', { class: 'row', style: 'gap:6px' }, h('span', {}, label), sel2(T0, f, opts, () => { persist(); again(); })));
      if (S?.zero) pick(t('Kotu 0 olan {n} nesne', { n: S.zero }), 'zeroZ', [['', t('karar verilmedi')], ['use', t('kotu gerçekten 0, kullan')], ['skip', t('kotu bilinmiyor, alma')]]);
      const place = (o) => t('sağa {x}, yukarı {y}', { x: num(o.x, 2), y: num(o.y, 2) });
      const list = (id, items, text, ...act) => el.push(h('div', { 'data-ar': id, style: 'margin:4px 0' }, h('div', { style: `max-height:110px;overflow:auto;${SMALL}` }, ...items.slice(0, MAX_LIST).map((o) => h('div', {}, text(o))), items.length > MAX_LIST ? h('div', {}, t('… {n} yer daha', { n: items.length - MAX_LIST })) : ''), h('div', { class: 'row', style: 'gap:6px' }, btn(`${id}-sel`, t('Çizimde seç'), () => leave(() => selectAt(T0, items))), ...act)));
      if (I?.conflicts.length) {
        pick(t('Aynı yerde farklı kot: {n} nokta', { n: I.conflicts.length }), 'dupRule', [['', t('karar verilmedi')], ['mean', t('ortalama')], ['max', t('en yüksek')], ['min', t('en alçak')]]);
        list('dup', I.conflicts, (o) => `${place(o)}: ${o.z.map((z) => num(z, 2)).join(' / ')} m`);
      }
      if (I?.crossings.length) { line(t('Farklı kotla kesişen hatlar: {n} yer', { n: I.crossings.length })); list('cross', I.crossings, (o) => `${place(o)}: ${num(o.z1, 2)} / ${num(o.z2, 2)} m`); }
      if (st.outliers.length) {
        line(st.accepted ? t('Aykırı nokta: {n} (doğru olduğu onaylandı)', { n: st.outliers.length }) : t('Aykırı nokta: {n}', { n: st.outliers.length }));
        list('out', st.outliers, (o) => t('{yer}: kot {z} m, komşularından fark {r} m', { yer: place(o), z: num(o.z, 2), r: num(o.r, 2) }), st.accepted ? '' : btn('accept', t('Doğru, koru'), () => { acceptOutliers(st); again(); }));
      }
      if (q && q.zMin != null) {
        const wait = st.state === true ? '' : t(' (taslak: yüzey onaylı değil)');
        line(t('{n} nokta · {m} üçgen · {a} m² · kot {z1} … {z2} m', { n: num(q.n, 0), m: num(q.m, 0), a: num(q.area, 0), z1: num(q.zMin, 2), z2: num(q.zMax, 2) }) + wait, { 'data-ar': 'stats' });
        line(q.p50 == null ? t('Eğim: ölçülebilen üçgen yok') : t('Eğim: ortanca %{p50}, %95\'i %{p95} altında, en çok %{max}', { p50: num(q.p50, 1), p95: num(q.p95, 1), max: num(q.max, 1) }));
        if (q.flatPct > 0) line(t('Düz üçgen (yalnız eğriden), alan payı: %{v}', { v: num(q.flatPct, 1) }));
        if (q.longN) line(t('Uzun kenarlı üçgen: {n}', { n: q.longN }) + t(' (arazi verisi sayılmaz)'));
        if (I.dup) line(t('Birleştirilen yinelenen nokta: {n}', { n: I.dup }), { class: 'muted', style: SMALL });
      }
      if (S) line(t('Alınan nesneler: {list}', { list: [...CENSUS.slice(0, 6).filter(([f]) => S.count[f]).map(([f, x]) => t(x, { n: S.count[f] }))].join(' · ') || '—' }), { class: 'muted', style: SMALL });
      for (const x of st.warnings) line('• ' + x, { style: `${WARN};${SMALL}`, 'data-ar': 'warn' });
      if (st.tin && q.zMin != null) {
        const C = slopeClasses(st.tin), m = meshStatus(doc, st, k), row = (color, name, a) => h('span', { style: 'white-space:nowrap;margin-right:10px' }, h('span', { style: `display:inline-block;width:10px;height:10px;border:1px solid var(--line);margin-right:4px;background:${SWATCH[color]}` }), `${name}: ${num(a, 0)} m²`);
        el.push(h('div', { style: `margin-top:6px;${SMALL}`, 'data-ar': 'classes' }, ...C.classes.filter((c) => c.n).map((c) => row(c.color, c.to == null ? t('eğim %{a} ve üstü', { a: c.from }) : t('eğim %{a}–{b}', { a: c.from, b: c.to }), c.area)), ...(C.flat.area >= 0.5 ? [row(FLAT_COLOR, t('düz (eğimi ölçülmedi)'), C.flat.area)] : [])));
        if (m === 'old') line(t('Çizimdeki üçgen ağı bu yüzeyle aynı değil (kaynak, ayar ya da ağın kendisi sonradan değişti): yeniden yazın'), { style: WARN, 'data-ar': 'mesh-old' });
        const others = terrainList().filter((x) => x.id !== T0.id);
        el.push(h('div', { class: 'row', style: 'gap:6px;margin-top:6px;flex-wrap:wrap' }, btn('mesh', t('Üçgen ağını çizime yaz (eğim renkli)'), () => {
          const r = writeMesh(doc, st, k); H.renderLayers?.(); H.renderer?.request?.();
          say(t('{n} üçgen {layer} katmanına yazıldı', { n: r.added, layer: MESH_LAYER }) + (r.removed ? t(' (önceki ağ silindi)') : '')); again();
        }), btn('volume-open', t('Hacim karşılaştır…'), () => volume(T0, st, others), { disabled: !others.length, title: others.length ? null : t('Karşılaştırmak için ikinci bir arazi yüzeyi gerekir') })));
      }
      return el;
    };
    const volume = (T0, st, others) => {
      const s2 = h('select', { 'data-k': 'other' }, ...others.map((x) => surfaceOption(h, x, others[0].id))), area = h('select', { 'data-k': 'ring' }, h('option', { value: '' }, t('iki yüzeyin tümü')), ...(ring ? [h('option', { value: 'ring', selected: true }, t('seçili kapalı çizginin içi'))] : [])), res = h('div', { 'data-ar': 'volume-result' });
      const run = () => {
        const B = terrainState(s2.value || others[0].id, doc, k);
        if (!B?.tin) { res.replaceChildren(h('div', { style: SEV.null }, `${kararMetni(null)}: ${B ? `${B.T.name}: ${stateText(B)}` : ''}`)); return; }
        const r = volumeBetween(st.tin, B.tin, area.value === 'ring' && ring ? ring : null);
        res.replaceChildren(...volumeLines(st, B, r).map(([x, o]) => h('div', o, x)));
      };
      extra.replaceChildren(h('div', { style: 'margin-top:8px;font-weight:700' }, t('Hacim: "{name}" yüzeyinden seçilen yüzeye', { name: T0.name })), h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, h('label', {}, t('İkinci yüzey')), s2, h('label', {}, t('Alan')), area, btn('volume-run', t('Hesapla'), run)), res);
    };
    const del = h('button', { class: 'btn', type: 'button', 'data-ar': 'delete', onclick: (e) => {
      const b = e.currentTarget || e.target || {}, users = usersOf(T.id).map((L) => L.name || L.id);
      if (del._armed !== T.id) { del._armed = T.id; b.textContent = t('Silmeyi onayla'); if (users.length) out.append(h('div', { style: SEV.false, 'data-ar': 'users' }, t('Bu yüzeyi kullanan yerleşim: {list}. Yüzey silinirse bu yerleşimler hesaplanamaz', { list: users.join(', ') }))); return; }
      deleteTerrain(doc, T.id); notes = []; H.renderer?.request?.(); build();
    } }, t('Yüzeyi sil'));
    head.append(del);
    wrap.replaceChildren(noteEl, head, g, out, extra, h('p', { class: 'note' }, t(NOTE)));
    render();
  };
  build();
  return wrap;
}
/** Hacim sonucunun satırları: [metin, öznitelik] */
function volumeLines(A, B, r) {
  if (!Number.isFinite(r.cut) || !Number.isFinite(r.fill)) return [[`${kararMetni(null)}: ${Number.isFinite(r.area) ? t('iki yüzey bu alanda üst üste gelmiyor') : t('sınır çizgisi kullanılamadı')}`, { style: SEV.null }]];
  const L = [[t('Kazı {k} m³ · dolgu {d} m³ · fark {n} m³ · karşılaştırılamayan alan {a} m²', { k: num(r.cut, 1), d: num(r.fill, 1), n: num(r.net, 1), a: num(r.uncovered, r.uncovered > 0 && r.uncovered < 1 ? 2 : 1) }), { style: 'font-weight:700' }],
    [t('Fark = dolgu − kazı. Karşılaştırılan plan alanı {a} m². Sıkışma çarpanı uygulanmadı', { a: num(r.area, 1) }), { class: 'muted', style: SMALL }]];
  if (r.uncovered > 0) L.push([t('Hacim kısmidir: karşılaştırılamayan alan hesaba girmedi'), { style: WARN }]);
  for (const s of [A, B]) if (s.state !== true) L.push([`${kararMetni(null)}: ${s.T.name}: ${stateText(s)}`, { style: SEV.null }]);
  return L;
}
/** Seçimdeki en büyük kapalı çizgi (m); arazi kaynağı ve yerleşim çıktısı sayılmaz */
function ringOf(ents, doc, k) {
  let best = null;
  for (const e of ents) {
    if (!LINES.has(e?.type) || e.pvLayout || isTerrainEntity(e)) continue;
    const p = planPath(e, doc.blocks);
    if (!p?.closed) continue;
    const r = cleanRing(p.pts.map(([x, y]) => [x * k, y * k]));
    if (r.length >= 3 && (!best || Math.abs(ringArea(r)) > Math.abs(ringArea(best)))) best = r;
  }
  return best;
}
const NOTE = N_('Yüzey, çizimdeki kotlardan üçgenlenir; doğruluğu ve güncelliği haritaya bağlıdır, uygulamadan önce sahada ölçülmelidir. Yüzeyin dışına uzatma yapılmaz. Uzaktan değerlendirme saha ölçümünün yerine geçmez.');
const units = () => getHost().editor.run('UNITS');

/** Pencere açar; pencereden çıkıp iş yapan düğmenin işi pencere kapandıktan sonra çalışır */
function dialog(title, body, actions = null) {
  const H = getHost(), { h } = H;
  let after = null;
  return Promise.resolve(H.openDlg((f, resolve, close) => {
    const leave = (fn) => { after = fn; resolve(true); close(); };
    f.append(h('h2', {}, title), h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px' }, body(leave)), h('div', { class: 'actions' }, ...(actions ? actions(leave, () => { resolve(null); close(); }) : [h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))])));
  })).then((v) => (after ? after() : v));
}
const openTerrainDlg = (o = {}) => dialog(t('Arazi yüzeyi'), (leave) => view(o, leave));

/** Modelde ve açık çizimde miyiz; değilse nedeni bildirilir */
function ready(cmd) {
  const H = getHost();
  if (H.app?.inLayout) { say(t('{cmd} paftada kullanılamaz — Model sekmesine geçin', { cmd }), true); return false; }
  if (!drawingOpen()) { (H.toast || say)(t('Önce bir çizim açın'), true); return false; }
  return true;
}

// ---------------- ARAZIOKU ----------------
const POINT_EXT = ['ncn', 'xyz', 'csv', 'txt'];
function pickFile() {
  const exts = [...POINT_EXT, 'xml'], desk = globalThis.window?.desktop;
  if (desk?.openFile) return desk.openFile([{ name: t('Arazi noktaları / LandXML'), extensions: exts }]).then((f) => (f ? { name: f.name, data: f.data } : null));
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = exts.map((e) => '.' + e).join(',');
    inp.onchange = async () => { const f = inp.files?.[0]; resolve(f ? { name: f.name, data: await f.arrayBuffer() } : null); };
    inp.oncancel = () => resolve(null);
    inp.click();
  });
}
async function importFlow() {
  if (!ready('ARAZIOKU')) return null;
  let f = null;
  try { f = await pickFile(); } catch (err) { say(t('Dosya okunamadı: {msg}', { msg: err.message }), true); }
  return f ? importFile(f.name, f.data) : null;
}
const FILE_UNITS = [['1', N_('metre')], ['0.001', N_('milimetre')], ['0.01', N_('santimetre')]];
/** Boş katman adı: çizimde nesnesi olan katmana yazılırsa oradaki nesneler de yüzeyin kaynağı olurdu */
function freeLayer(base, used) { let n = base; for (let i = 2; used.has(upper(n)); i++) n = `${base}-${i}`; return n; }
const badLayer = (n) => !n.trim() || n.length > 250 || /[<>/\\":;?*|,=`]/.test(n);
const base = (name) => String(name).replace(/\.[^.]*$/, '') || String(name);

/** Dosyayı okur, onay penceresini açar, alınca çizime ekler. ctx: main.js openAny ({ensureDrawing, busy}) */
export async function importFile(name, buffer, ctx = {}) {
  const H = getHost();
  if (H.app?.inLayout) { say(t('{cmd} paftada kullanılamaz — Model sekmesine geçin', { cmd: 'ARAZIOKU' }), true); return null; }
  if (registry.reviewActive?.()) { say(t('İnceleme modu: çizim salt okunur, değişiklik uygulanmadı (çıkmak için INCELE)'), true); return null; }
  const text = decodeTerrainText(buffer), xml = /^\uFEFF?\s*</.test(text);
  const open = drawingOpen(), used = open ? usedLayers(modelDoc()) : new Set(), noUnit = open && unitless(modelDoc());
  const got = xml ? await askXml(name, text, used, noUnit) : await askPoints(name, text, used, noUnit);
  if (typeof got?.parts !== 'function') return null; // iptal ya da birim penceresine geçildi
  ctx.ensureDrawing?.();
  const doc = modelDoc(), k = toM();
  if (unitless(doc)) { say(t('Çizimin birimi tanımsız: program milimetre sayar. Haritacı dosyası çoğunlukla metredir; birimi seçin'), true); return null; }
  const made = importTerrain(doc, t('Arazi al: {name}', { name }), got.parts(k), { name, date: todayIso() });
  if (!made.length) { say(t('Dosyadan arazi alınmadı: çizim değiştirilemiyor'), true); return null; }
  H.renderLayers?.(); H.renderer?.zoomExtents?.();
  H.toast?.(got.notes[0]);
  await openTerrainDlg({ notes: got.notes });
  return made;
}

/** Al / İptal düğmeli pencere; ok(): alınacak iş ya da null (düğme kapalı) */
function ask(title, build, noUnit) {
  const { h } = getHost();
  let take = null, leaveDlg = null;
  const go = h('button', { class: 'btn primary', type: 'button', 'data-ar': 'take', disabled: true, onclick: () => { if (take) { const r = take(); leaveDlg(() => r); } } }, t('Al'));
  const set = (fn) => { take = noUnit ? null : fn; go.disabled = !take; go.style.opacity = take ? '' : '.45'; };
  return dialog(title, (leave) => { leaveDlg = leave; return h('div', {}, noUnit ? unitNote(h, () => leave(units)) : '', build(set)); },
    (_, cancel) => [h('button', { class: 'btn', type: 'button', onclick: cancel }, t('İptal')), go]);
}
/** Katman kutusu; nesnesi olan katman seçilince uyarır */
function layerBox(st, used, changed) {
  const { h } = getHost(), warn = h('div', { style: `${WARN};${SMALL}`, 'data-ar': 'layer-warn' });
  const show = () => warn.replaceChildren(badLayer(st.layer) ? t('Katman adı geçersiz') : used.has(upper(st.layer.trim())) ? t('Bu katmanda nesne var: oradaki aynı türden nesneler de bu yüzeyin kaynağı olur') : '');
  show();
  return [h('input', { type: 'text', value: st.layer, 'data-k': 'layer', oninput: (e) => { st.layer = e.target.value; show(); changed(); } }), warn];
}

function askPoints(name, text, used, noUnit) {
  const { h } = getHost(), sn = sniffPoints(text), st = { role: Array.from({ length: sn.cols }, (_, c) => Object.keys(sn.map).find((f) => sn.map[f] === c) || ''), unit: '1', layer: freeLayer('ARAZI-NOKTA', used), labels: false, ok: false };
  const ROLES = [['no', t('Nokta no')], ['x', t('Sağa (Y)')], ['y', t('Yukarı (X)')], ['z', t('Kot (Z)')], ['desc', t('Açıklama')], ['', t('alma')]];
  return ask(t('Araziyi dosyadan al — {name}', { name }), (set) => {
    const table = h('div', { style: 'overflow:auto;max-width:100%' }), info = h('div', { 'data-ar': 'info', style: 'margin:6px 0' }), check = h('input', { type: 'checkbox', 'data-k': 'checked', onchange: (e) => { st.ok = e.target.checked; gate(); } });
    let res = null;
    const read = () => {
      const map = {}; st.role.forEach((r, c) => { if (r) map[r] = c; });
      res = readPoints(text, map, { sep: sn.sep, header: sn.header, k: +st.unit });
      const n = res.pts.length - res.noZ, L = res.errors.map((x) => h('div', { style: SEV.false }, x));
      if (!res.errors.length) {
        L.push(h('div', {}, t('{n} kotlu nokta okundu; {b} satır okunamadı, {k} noktanın kotu yok (alınmaz)', { n: num(n, 0), b: res.bad.length, k: res.noZ })));
        if (res.note) L.push(h('div', { style: `${WARN};${SMALL}` }, res.note));
        if (res.head) L.push(h('div', { class: 'muted', style: SMALL }, t('Başlık sayılan satır: {n}', { n: res.head })));
        if (n > MAX_POINTS) L.push(h('div', { style: SEV.false }, t('{n} nokta: en çok {max}. Dosyayı bölün', { n: num(n, 0), max: num(MAX_POINTS, 0) })));
        L.push(...badList(res.bad).map((x) => h('div', { style: SMALL }, x)));
      }
      info.replaceChildren(...L);
      gate();
    };
    const gate = () => {
      const n = res && !res.errors.length ? res.pts.length - res.noZ : 0;
      set(st.ok && n > 0 && n <= MAX_POINTS && !badLayer(st.layer) ? () => {
        const layer = st.layer.trim(), R = res;
        return { parts: (k) => [{ name: base(name), layer, kinds: ['point'], ents: pointEntities(R.pts, { k, layer, labels: st.labels }) }],
          notes: [t('{n} nokta alındı; {b} satır okunamadı, {k} noktanın kotu yok (alınmadı)', { n, b: R.bad.length, k: R.noZ }), ...(R.note ? [R.note] : []), ...badList(R.bad)] };
      } : null);
    };
    // sütun ya da birim değişince onay düşer: kullanıcı yeni önizlemeyi görmeden alınmaz
    const changed = () => { st.ok = false; check.checked = false; read(); };
    const draw = () => table.replaceChildren(h('table', { style: TABLE, 'data-ar': 'preview' }, h('tr', {}, ...st.role.map((r, c) => h('th', {}, h('select', { 'data-col': String(c), onchange: (e) => { const v = e.target.value; st.role = st.role.map((x, i) => (i === c ? v : v && x === v ? '' : x)); draw(); changed(); } }, ...ROLES.map(([v, l]) => h('option', { value: v, selected: v === r }, l)))))), ...sn.sample.map((row) => h('tr', {}, ...st.role.map((_, c) => h('td', {}, row[c] ?? ''))))));
    draw(); read();
    return h('div', {}, table, h('div', { style: `margin:6px 0;${sn.sure ? '' : WARN}`, 'data-ar': 'guess' }, t('Tahmin: {neden}. Sıra dosyada yazılı değildir; önizlemeden doğrulayın', { neden: sn.why })), info,
      h('div', { class: 'prop-grid' }, h('label', {}, t('Dosyadaki birim')), h('select', { 'data-k': 'unit', onchange: (e) => { st.unit = e.target.value; changed(); } }, ...FILE_UNITS.map(([v, l]) => h('option', { value: v, selected: v === st.unit }, t(l)))),
        h('label', {}, t('Katman')), h('div', {}, ...layerBox(st, used, gate)),
        h('label', { class: 'chk', style: 'grid-column:1/-1' }, h('input', { type: 'checkbox', 'data-k': 'labels', onchange: (e) => { st.labels = e.target.checked; } }), t('Nokta numaralarını yaz')),
        h('label', { class: 'chk', style: 'grid-column:1/-1;font-weight:700' }, check, t('Sütunları denetledim'))));
  }, noUnit);
}
const badList = (bad) => [...bad.slice(0, MAX_LIST).map((b) => t('{line}. satır: {why} — "{text}"', { line: b.line, why: b.why, text: b.text.slice(0, 80) })), ...(bad.length > MAX_LIST ? [t('… {n} satır daha', { n: bad.length - MAX_LIST })] : [])];

function askXml(name, text, used, noUnit) {
  const { h } = getHost(), first = readLandXml(text);
  if (!first.ok) { (getHost().toast || say)(`${name}: ${first.errors.join('; ')}`, true); return Promise.resolve(null); }
  const st = { unit: '', off: new Set(), layer: freeLayer(first.surfaces.length ? 'ARAZI-YUZEY' : 'ARAZI-NOKTA', used) };
  return ask(t('Araziyi dosyadan al — {name}', { name }), (set) => {
    let r = first;
    const list = h('div', { 'data-ar': 'info', style: 'margin:6px 0' });
    const gate = () => {
      const S = r.surfaces.filter((_, i) => !st.off.has(i)), pts = r.surfaces.length ? [] : r.points, withZ = pts.filter((p) => p.z != null);
      const over = withZ.length > MAX_POINTS || S.some((s) => s.pts.length / 3 > MAX_POINTS);
      set(r.k > 0 && (S.length || withZ.length) && !over && !badLayer(st.layer) ? () => {
        const layer = st.layer.trim(), taken = new Set(used), left = r.surfaces.length && r.points.length ? [t('Dosyadaki {n} ayrı nokta alınmadı: yüzey zaten üçgenlenmiş', { n: r.points.length })] : [];
        if (!S.length) return { parts: (k) => [{ name: base(name), layer, kinds: ['point'], ents: pointEntities(withZ, { k, layer }) }], notes: [t('{n} nokta alındı; {k} noktanın kotu yok (alınmadı)', { n: withZ.length, k: pts.length - withZ.length }), ...r.notes] };
        // üst üste iki yüzey aynı katmanda tek kaynak olurdu: her yüzey kendi katmanında
        const at = S.map((s, i) => { const l = i ? freeLayer(layer, taken) : layer; taken.add(upper(l)); return [s, l]; });
        return { parts: (k) => at.map(([s, l]) => ({ name: s.name, layer: l, kinds: ['face'], ents: faceEntities(s, { k, layer: l }) })), notes: [t('{s} yüzey, {n} üçgen alındı', { s: S.length, n: S.reduce((a, s) => a + s.tri.length / 3, 0) }), ...S.filter((s) => s.hidden).map((s) => t('"{name}": {n} gizli yüz alınmadı', { name: s.name, n: s.hidden })), ...left, ...r.notes] };
      } : null);
    };
    const draw = () => {
      const L = r.surfaces.map((s, i) => h('div', {}, h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !st.off.has(i), 'data-surface': String(i), onchange: (e) => { if (e.target.checked) st.off.delete(i); else st.off.add(i); gate(); } }), t('{name}: {n} nokta, {m} üçgen, {g} gizli yüz', { name: s.name, n: num(s.pts.length / 3, 0), m: num(s.tri.length / 3, 0), g: s.hidden }))));
      if (!r.surfaces.length) L.push(h('div', {}, t('Üçgen yok; {n} nokta, {k} tanesinin kotu yok (alınmaz)', { n: num(r.points.length, 0), k: r.points.filter((p) => p.z == null).length })));
      if (!r.surfaces.length && r.points.filter((p) => p.z != null).length > MAX_POINTS) L.push(h('div', { style: SEV.false }, t('{n} nokta: en çok {max}. Dosyayı bölün', { n: num(r.points.length, 0), max: num(MAX_POINTS, 0) })));
      if (r.surfaces.some((s) => s.pts.length / 3 > MAX_POINTS)) L.push(h('div', { style: SEV.false }, t('Bir yüzeyde en çok {max} nokta alınabilir', { max: num(MAX_POINTS, 0) })));
      list.replaceChildren(...L, ...r.notes.map((x) => h('div', { style: `${WARN};${SMALL}` }, '• ' + x)));
      gate();
    };
    draw();
    return h('div', {}, list, h('div', { class: 'prop-grid' }, h('label', {}, t('Dosyadaki birim')), first.k > 0 ? h('span', { 'data-ar': 'unit-file' }, FILE_UNITS.some(([v]) => +v === first.k) ? t(FILE_UNITS.find(([v]) => +v === first.k)[1]) : first.unit)
      : h('select', { 'data-k': 'unit', onchange: (e) => { st.unit = e.target.value; r = st.unit ? readLandXml(text, { k: +st.unit }) : first; draw(); } }, h('option', { value: '', selected: true }, t('— seçin —')), ...FILE_UNITS.map(([v, l]) => h('option', { value: v }, t(l)))),
    h('label', {}, t('Katman')), h('div', {}, ...layerBox(st, used, gate))));
  }, noUnit);
}

// ---------------- ARAZIBOY ----------------
function openLengthDlg(ents) {
  const { h } = getHost(), doc = modelDoc(), k = toM(), body = h('div', { 'data-ar': 'length' });
  let id = terrainStore()?.cur;
  if (!findTerrain(id)) id = terrainList()[0]?.id;
  const render = () => {
    const st = terrainState(id, doc, k), el = [h('div', { class: 'prop-grid' }, h('label', {}, t('Arazi yüzeyi')), h('select', { 'data-k': 'terrain', onchange: (e) => { id = e.target.value; render(); } }, ...terrainList().map((T) => surfaceOption(h, T, id)))), h('div', { style: `font-weight:700;${SEV[st.state]}`, 'data-ar': 'state' }, stateText(st))];
    if (st.tin) {
      const r = terrainLengths(ents, st.tin, k, doc.blocks), n = (v) => num(v, 2), cells = (a, tag = 'td') => h('tr', {}, ...a.map((x) => h(tag, {}, x)));
      if (r.rows.length) {
        el.push(h('table', { style: TABLE, 'data-ar': 'lengths' }, cells([t('Nesne'), t('Katman'), t('Planda [m]'), t('Arazide [m]'), t('Fark [m]')], 'th'), ...r.rows.slice(0, 200).map((q) => cells([t(TYPE_NAME[q.type]), q.layer, n(q.plan), n(q.len), n(q.len - q.plan)])), cells([t('Toplam ({n} çizgi)', { n: r.rows.length }), '', n(r.total.plan), n(r.total.len), n(r.total.len - r.total.plan)], 'th')));
        if (r.rows.length > 200) el.push(h('div', { class: 'muted' }, t('İlk 200 çizgi listelendi; toplam hepsini içerir')));
        if (!Number.isFinite(r.total.len)) el.push(h('div', { style: SEV.null }, `${kararMetni(null)}: ${t('koordinatı okunamayan çizgi var')}`));
        if (r.total.gap > 0) el.push(h('div', { style: WARN, 'data-ar': 'gap' }, t('{m} m\'si arazi verisi dışında, planda ölçüldü', { m: n(r.total.gap) })));
        if (st.state !== true) el.push(h('div', { style: SEV.null, 'data-ar': 'draft' }, `${kararMetni(null)}: ${t('yüzey onaylı değil, boylar taslaktır')}`));
        if (st.stats.flatPct > 0) el.push(h('div', { style: SMALL }, t('Yalnız eğriden üretilmiş düz üçgenlerde kot farkı görünmez: gerçek boy daha uzun olabilir')));
      }
      if (r.skipped) el.push(h('div', { style: WARN }, t('Seçimdeki {n} nesne çizgi değil, ölçülmedi', { n: r.skipped })));
      el.push(h('p', { class: 'note' }, t('Boy, çizginin plandaki yolunun arazi yüzeyine izdüşümüdür; sarkma, kesişim payı ve iniş payı içermez.')));
    }
    body.replaceChildren(...el);
  };
  render();
  return dialog(t('Arazi üzerinde boy'), () => body);
}

// ---------------- kayıtlar ----------------
registerCommand(['GESARAZI', 'GESARAZİ', 'ARAZIMODEL', 'ARAZİMODEL', 'PVTERRAIN'], 'pvterrain');
registerAction('pvterrain', (ed) => (ready('GESARAZI') ? openTerrainDlg({ sel: [...(ed?.sel || [])].map((id) => ed.doc.items.get(id)?.e).filter(Boolean) }) : null));
registerCommand(['ARAZIOKU', 'ARAZİOKU', 'TERRAININ'], 'pvterrainin');
registerAction('pvterrainin', () => importFlow());
registerCommand(['ARAZIBOY', 'ARAZİBOY', 'TERRAINLEN'], 'pvterrainlen');
registerAction('pvterrainlen', (ed) => {
  if (!ready('ARAZIBOY')) return null;
  if (!terrainList().length) { say(t('Arazi yüzeyi yok: önce GESARAZI ile yüzey tanımlayın'), true); return null; }
  const ents = [...ed.sel].map((id) => ed.doc.items.get(id)?.e).filter(Boolean);
  if (!ents.length) { say(t('ARAZIBOY: boyu ölçülecek çizgileri seçip komutu çalıştırın'), true); return null; }
  return openLengthDlg(ents);
}, { needsSel: true });
registerMenuItem({ label: t('Arazi yüzeyi…'), kbd: 'GESARAZI', run: () => getHost().editor.run('GESARAZI') });
registerMenuItem({ label: t('Araziyi dosyadan al (NCN, XYZ, LandXML)…'), kbd: 'ARAZIOKU', run: () => getHost().editor.run('ARAZIOKU') });
registerMenuItem({ label: t('Arazi üzerinde boy…'), kbd: 'ARAZIBOY', run: () => getHost().editor.run('ARAZIBOY') });
for (const x of ['ncn', 'xyz', 'xml']) registerFileImporter(x, (name, buffer, ctx) => importFile(name, buffer, ctx));
/** Katman yeniden adlandırılınca (geri al ve yinele dahil) kaynak kuralı adı izler */
registerLayerRename((doc, from, to) => {
  if (doc && doc !== modelDoc()) return;
  let hit = false;
  const name = (l) => { if (l == null || upper(l) !== upper(from)) return l; hit = true; return to; };
  for (const { rule: R } of terrainList()) if (R) { if (Array.isArray(R.layers)) R.layers = R.layers.map(name); R.textLayer = name(R.textLayer) ?? null; }
  if (hit) persist();
});
registerXdataField({ key: 'pvTerrain', label: t('Arazi üçgen ağı'), get: (e) => (typeof e?.pvTerrain === 'string' ? e.pvTerrain : ''), set: (e, v) => { if (typeof v === 'string' && v.trim()) e.pvTerrain = v.trim(); } });
