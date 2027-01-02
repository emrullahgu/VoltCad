// Çizim ve sürüm karşılaştırma (KARŞILAŞTIR / DWGCOMPARE) — saf mantık, DOM yok.
// Kayıt / arayüz: src/ext/compare.js · rapor (PDF): src/comparereport.js · belge: docs/features/compare.md
//
// İki çizimin MODEL ALANI nesneleri karşılaştırılır: A = geçerli çizim, B = karşı çizim (başka DWG/DXF/.vcad dosyası ya da
// adlandırılmış sürüm). Varsayılan yön "B eski, A yeni"dir: yalnız A'da olan "eklendi", yalnız B'de olan "silindi" sayılır
// (reverse: true ile adlar ve önce/sonra değerleri yer değiştirir; eşleme aynı kalır).
//
// Eşleme sırası (her adım yalnız önceki adımlarda eşleşmeyen nesnelere bakar):
//   1. UID      — kalıcı VoltCAD kimliği (src/uid.js; .vcad, sürüm, VoltCAD DXF XDATA'sı). Her iki tarafta da tekil olmalı.
//   2. Tutamaç  — DWG/DXF handle (src/dxfident.js normHandle), aynı nesne tipi şartıyla. İki ilgisiz dosyada tutamaçlar
//                 tesadüfen çakışır: aday çiftlerin %20'sinden azı "ilişkili" (aynı içerik / aynı geometri / yakın konum)
//                 ise tutamaç adımı tümüyle atlanır (handlesUnrelated).
//   3. İçerik özeti — dxfident contentHash (kimlik alanları atılmış, 12 anlamlı haneye yuvarlanmış normal içerik).
//   4. Toleranslı içerik — sayılar tol ızgarasına yuvarlanmış tam içerik; ardından yalnız geometri (özellikler hariç):
//                 aynı geometri + farklı renk/katman → "yalnız özellik".
//   5. Taşıma    — öteleme bağımsız şekil anahtarı (temsilci nokta orijine taşınır); en yakın aday, moveMax içinde.
//   6. Yakınlık  — aynı tip, sınır kutusu merkezleri arası uzaklık ≤ max(proxAbs, proxFactor · nesne boyu); küresel
//                 açgözlü atama (en kısa uzaklık önce).
// Speckle DiffExtension'ın iki anahtarlı (kalıcı kimlik + içerik özeti) eşleme fikri ve IfcDiff'in tolerans / özellik
// filtresi fikri esas alındı; kod alınmadı.
//
// Sınıflandırma (eşleşen çift): kimlik ve dosya düzeni alanları (handle, uid, xdata, sahiplik…) yok sayılır; eksik alan
// varsayılan değerine (0, false, '', []) eşit sayılır — renk ve çizgi kalınlığında 0 anlamlıdır (BYBLOCK / 0,00 mm), eksiğe
// eşit sayılmaz; sayılar |a − b| ≤ tol ile karşılaştırılır.
//   - fark yok                       → aynı (rapora girmez)
//   - geometri aynı, özellik farklı  → props ("Özellik")
//   - geometri yalnız ötelenmiş      → moved ("Taşındı"; özellik farkı da varsa alanlarda listelenir)
//   - diğer                          → modified ("Değişti"); INSERT öznitelik değer farkları attribs listesinde
// Katman tablosu, blok tanımları ve pano cetvelleri (autocircuit.js panelDiff) ayrıca karşılaştırılır.
import { contentHash, normHandle } from './dxfident.js';
import { transformEntity, translate, CadDocument } from './document.js';
import { validUid } from './uid.js';
import { panelDiff } from './autocircuit.js';
import { parseStyles } from './textltype.js';
import { migrateVcad } from './vcad-migrate.js';
import { t, tOut, numLocale, getOutLang, tn, tnOut, tc, tcOut } from './i18n.js';
import { csvCell, csvSep } from './csvout.js';
import { fieldLabelOut } from './panelfields.js';

export const COMPARE_VERSION = 1;
export const KIND = Object.freeze({ ADDED: 'added', DELETED: 'deleted', MODIFIED: 'modified', MOVED: 'moved', PROPS: 'props' });
export const KINDS = ['added', 'deleted', 'modified', 'moved', 'props'];
// Etiket tabloları: xxxIn(t) — t parametresi çeviricidir (t: arayüz; tOut: rapor / CSV — belgenin çıktı dili)
const kindLabelsIn = (t) => ({ added: t('Eklendi'), deleted: t('Silindi'), modified: t('Değişti'), moved: t('Taşındı'), props: t('Özellik') });
export const KIND_LABEL = kindLabelsIn(t);
/** Rapora / CSV'ye yazılan değişiklik türü adları (çıktı dili) */
export const kindLabelOut = () => kindLabelsIn(tOut);
/** Kaplama renkleri (koyu ve açık arka planda okunur) */
export const KIND_COLOR = { added: '#34c759', deleted: '#ff453a', modified: '#ffcc00', moved: '#2f9bff', props: '#d26bff' };
const matchLabelsIn = (t) => ({ uid: 'UID', handle: t('Tanıtıcı'), hash: t('İçerik özeti'), tol: t('Toleranslı içerik'), geom: t('Geometri'), move: t('Taşıma'), prox: t('Yakınlık') });
export const MATCH_LABEL = matchLabelsIn(t);
/** Rapora / CSV'ye yazılan eşleme adımı adları (çıktı dili) */
export const matchLabelOut = () => matchLabelsIn(tOut);

/** Özellik (geometri dışı) alanları — overkill.js propKey ile aynı küme + görünürlük */
const propLabelsIn = (t) => ({
  layer: t('Katman'), color: t('Renk'), linetype: t('Çizgi tipi'), ltscale: t('Çizgi tipi ölçeği'), lineweight: t('Çizgi kalınlığı'),
  transparency: t('Saydamlık'), plotstyle: t('Çizim stili'), material: t('Malzeme'), visibility: t('Görünürlük'),
});
const PROP_LABEL = propLabelsIn(t);
export const PROP_GROUPS = [
  { key: 'layer', label: PROP_LABEL.layer, keys: ['layer'] },
  { key: 'color', label: PROP_LABEL.color, keys: ['colorIndex', 'color', '_hex', 'colorName', 'trueColor'] },
  { key: 'linetype', label: PROP_LABEL.linetype, keys: ['lineType'] },
  { key: 'ltscale', label: PROP_LABEL.ltscale, keys: ['lineTypeScale'] },
  { key: 'lineweight', label: PROP_LABEL.lineweight, keys: ['lineweight'] },
  { key: 'transparency', label: PROP_LABEL.transparency, keys: ['transparency'] },
  { key: 'plotstyle', label: PROP_LABEL.plotstyle, keys: ['plotStyleName', 'plotStyle', 'plotStyleHandle'] },
  { key: 'material', label: PROP_LABEL.material, keys: ['materialName', 'material', 'materialHandle'] },
  { key: 'visibility', label: PROP_LABEL.visibility, keys: ['isVisible', 'invisible'] },
];
const PROP_KEY_GROUP = new Map(PROP_GROUPS.flatMap((g) => g.keys.map((k) => [k, g])));
export const isPropKey = (k) => PROP_KEY_GROUP.has(k);

export const COMPARE_DEFAULTS = Object.freeze({
  tol: 0,          // mutlak sayısal tolerans (çizim birimi); 0 = otomatik: max(1e-6, köşegen · 1e-8)
  handles: true,   // 2. adım (tutamaç)
  proximity: true, // 5–6. adımlar (taşıma + yakınlık)
  proxFactor: 0.5, // yakınlık yarıçapı = proxFactor · nesne boyu (en az proxAbs)
  proxAbs: 0,      // 0 = otomatik: köşegen · 0,001
  moveMax: 0,      // 0 = otomatik: köşegen · 0,1 (UID/tutamaç ile eşleşen nesnede taşıma uzaklığı sınırsızdır)
  ignore: [],      // yok sayılan özellik grupları (PROP_GROUPS key): ör. ['color', 'lineweight']
  reverse: false,  // true: B yeni, A eski (eklendi ↔ silindi, önce ↔ sonra)
  layers: true, blocks: true, panels: true,
});

// ---------------------------------------------------------------- normalleştirme

// Kimlik / dosya düzeni alanları (her düzeyde): dxfident.js VOLATILE kümesi + kopya kaynağı + LibreDWG köşe sıra no'su (id)
const IDENT = new Set(['handle', 'uid', 'xdata', '_pass', '_vcx', '_dwgRaw', '_srcUid', '_flds', '_fldp', 'ownerBlockRecordSoftId', 'ownerBlockRecordHardId', 'ownerDictionaryHardId',
  'ownerDictionarySoftId', 'ownerHandle', 'ownerSoftId', 'ownerHardId', 'reactors', 'softPointers', 'hardPointers', 'isInPaperSpace', 'extensionDictionary', 'id',
  'secondaryAttrsHardId', 'styleHandle', 'layerHandle', 'lineTypeHandle', 'subclassMarker', '_seq']);
const TOP_SKIP = new Set(['data', 'id']);
// türetilmiş sayaçlar (numberOfVertices, numberOfBoundaryPaths…): her düzeyde atlanır — dizinin kendisi karşılaştırılır
const isDerived = (k) => k.length > 8 && k.startsWith('numberOf');
const skipKey = (k) => IDENT.has(k) || isDerived(k);
const TEXT_LIKE = new Set(['TEXT', 'ATTRIB', 'ATTDEF']);
// anonim bloğa başvuran alanlar: ölçü / tablo bloğu dosyadan dosyaya farklı adlanır (*D12 ↔ *D3)
const DIM_TYPES = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'ACAD_TABLE']);
const isAnon = (s) => typeof s === 'string' && s.startsWith('*');
// boş nesne ya da tüm alanları tanımsız nesne (LibreDWG'nin boş "mtext: {text: undefined}" alanları) de varsayılandır
const isDefault = (v, d = 0) => v == null || v === 0 || v === false || v === '' || (Array.isArray(v) && v.length === 0)
  || (d < 2 && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v) && Object.values(v).every((x) => x === undefined || (typeof x === 'object' && isDefault(x, d + 1))));
const isObj = (o) => o != null && typeof o === 'object';
const clone = (o) => (o == null ? o : structuredClone(o));
const isVec = (v, x, y, z) => isObj(v) && Math.abs((v.x ?? 0) - x) < 1e-12 && Math.abs((v.y ?? 0) - y) < 1e-12 && Math.abs((v.z ?? 0) - z) < 1e-12;
const upStr = (v) => String(v ?? '').toUpperCase();
/**
 * DXF/DWG varsayılan değerleri (grup kodu yazılmadığında okuyucunun varsaydığı değer): bellekteki nesnede alan hiç
 * olmayabilir, dosyadan okunanda açıkça bulunur. Varsayılan değerli alan "yok" sayılır (IfcDiff gürültü dersi).
 * Grup kodu varsayılanları (DXF başvurusu, ortak varlık grup kodları ve ilgili varlık bölümleri): 62 → 256 (BYLAYER),
 * 370 → −1 (BYLAYER; LibreDWG'de 29), 48 → 1, 60 → 0 (görünür), 210 → (0, 0, 1), INSERT 41/42/43 → 1, 70/71 → 1 (sütun/satır),
 * 7 → STANDARD, MTEXT 71 → 1 (sol üst), 72 → 1 (soldan sağa), 44 → 1, 73 → 1, 11 → (1, 0, 0); TEXT 11 → (0, 0) (hizasız).
 */
const tiny = (v, e) => e.type === 'SPLINE' && v >= 0 && v <= 1e-6; // SPLINE 42/43/44: yazıcının varsayılan toleransları
const zeroDir = (v, e) => e.type === 'SPLINE' && isVec(v, 0, 0, 0);
const DEFAULTS = {
  controlTolerance: tiny, fitTolerance: tiny, knotTolerance: tiny, startTangent: zeroDir, endTangent: zeroDir,
  textLineSpacingFactor: (v) => v === 1,
  insertionPoint: (v, e) => DIM_TYPES.has(e.type) && e.type !== 'ACAD_TABLE' && isVec(v, 0, 0, 0), // ölçüde grup 12: baseline kopya kayması
  patternType: (v, e) => e.type === 'HATCH' && v === 1,
  colorIndex: (v) => v === 256,
  isVisible: (v) => v === true,
  invisible: (v) => v === 0 || v === false,
  lineTypeScale: (v) => v === 1,
  lineweight: (v) => v === -1 || v === 29,
  lineType: (v) => upStr(v) === 'BYLAYER' || v === '',
  extrusionDirection: (v) => isVec(v, 0, 0, 1),
  xScale: (v) => v === 1, yScale: (v) => v === 1, zScale: (v) => v === 1,
  columnCount: (v) => v === 1, rowCount: (v) => v === 1,
  styleName: (v) => upStr(v) === 'STANDARD',
  attachmentPoint: (v, e) => e.type === 'MTEXT' && v === 1,
  drawingDirection: (v, e) => e.type === 'MTEXT' && v === 1,
  lineSpacing: (v, e) => e.type === 'MTEXT' && v === 1,
  lineSpacingStyle: (v, e) => e.type === 'MTEXT' && v === 1,
  direction: (v, e) => e.type === 'MTEXT' && isVec(v, 1, 0, 0),
  endPoint: (v, e) => TEXT_LIKE.has(e.type) && isVec(v, 0, 0, 0),
  alignmentPoint: (v, e) => TEXT_LIKE.has(e.type) && isVec(v, 0, 0, 0),
  annotationScale: (v) => v === 1,
};
const SUB_ENTITY_KEYS = new Set(['attribs']);
// 0'ın anlamlı olduğu alanlar: renk 0 = BYBLOCK (eksik / 256 = BYLAYER), kalınlık 0 = 0,00 mm (eksik / −1 / 29 = BYLAYER).
// Bu alanlarda yalnız eksik ya da DEFAULTS'taki değer varsayılandır; genel "0 ≡ eksik" kuralı uygulanmaz.
const ZERO_KEYS = new Set(['colorIndex', 'lineweight']);
const keyDefault = (k, v, owner) => (ZERO_KEYS.has(k) ? v == null || DEFAULTS[k](v, owner || {}) : isDefault(v));
/** k alanının iki değeri (toleranslı); ZERO_KEYS'te 0 ile eksik farklıdır */
function keyEq(k, x, y, tol, depth, ox, oy) {
  if (ZERO_KEYS.has(k)) {
    const dx = keyDefault(k, x, ox), dy = keyDefault(k, y, oy);
    if (dx || dy) return dx && dy;
  }
  return eqTol(x, y, tol, null, depth);
}

/** Blok tanımının içerik özeti (anonim blok adı yerine; varsayılanlar normalleştirilmiş) — belge başına önbellek */
const blockHashCache = new WeakMap();
const hashing = new Set();
export function blockContentHash(doc, name) {
  const b = doc?.blocks?.get?.(name);
  if (!b) return '#yok:' + name;
  let m = blockHashCache.get(doc);
  if (!m) { m = new Map(); blockHashCache.set(doc, m); }
  const k = m.get(name);
  if (k && k.b === b) return k.h;
  if (hashing.has(b)) return '#döngü:' + name; // kendine başvuran blok (bozuk dosya)
  hashing.add(b);
  let h;
  // varsayılan değerler (z: 0, BYLAYER renk…) atılmış kanonik dizginin özeti; 1e-9 ızgarası yazım yuvarlamasını yutar
  try { h = '#' + contentHash(canonQ({ basePoint: b.basePoint || null, entities: (b.entities || []).map((e) => normView(e, doc)) }, 1e-9, null, 0)); } finally { hashing.delete(b); }
  m.set(name, { b, h });
  return h;
}
/** Belgenin blok özeti önbelleğini boşaltır (blok yerinde değiştirildiyse) */
export function resetBlockHashes(doc) { if (doc) blockHashCache.delete(doc); }

/**
 * Karşılaştırma görünümü: üst düzey kimlik alanları ve varsayılan değerli alanlar atılmış, anonim blok başvuruları içerik
 * özetine çevrilmiş sığ kopya (INSERT öznitelikleri de aynı biçimde normalleştirilir).
 */
export function normView(e, doc = null) {
  const o = {};
  if (!isObj(e)) return o;
  // LibreDWG ATTRIB/ATTDEF yazı alanlarını iç içe "text" nesnesinde verir; VoltCAD düz tutar → düzleştirilir
  const src = TEXT_LIKE.has(e.type) && isObj(e.text) && !Array.isArray(e.text) ? { ...e.text, ...e, text: e.text.text } : e;
  for (const k of Object.keys(src)) {
    if (skipKey(k) || TOP_SKIP.has(k)) continue;
    const v = src[k];
    if (v === undefined || typeof v === 'function') continue;
    if (DEFAULTS[k] && DEFAULTS[k](v, e)) continue;
    if (e.type === 'DIMENSION') {
      if (k === 'measurement') continue; // 42: ölçü noktalarından türetilir, bellekteki ölçüde yoktur
      if (k === 'dimensionType' && typeof v === 'number') { o[k] = v & (e._kind ? 128 : ~32); continue; } // 32: bloğa yalnız bu ölçü başvurur; _kind ölçüsünde tür ayrıca tutulur
    }
    if ((k === 'name' || k === 'blockName' || k === 'block') && isAnon(v)) {
      if (DIM_TYPES.has(e.type)) continue; // ölçü bloğu ölçü geometrisinden türetilir
      o[k] = doc ? blockContentHash(doc, v) : '#anon';
      continue;
    }
    if (SUB_ENTITY_KEYS.has(k) && Array.isArray(v)) { o[k] = v.map((x) => (isObj(x) ? normView(x, doc) : x)); continue; }
    o[k] = v;
  }
  return o;
}

/** Toleranslı derin eşitlik: kimlik alanları her düzeyde, skip yalnız üst düzeyde atlanır; eksik ≡ varsayılan */
export function eqTol(a, b, tol, skip = null, depth = 0) {
  if (a === b) return true;
  if (depth > 64) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= tol || (Number.isNaN(a) && Number.isNaN(b));
  if ((typeof a === 'boolean' && typeof b === 'number') || (typeof a === 'number' && typeof b === 'boolean')) return Number(a) === Number(b); // DXF bayrağı 1 ≡ true
  if (a == null || b == null) return isDefault(a) && isDefault(b);
  if (typeof a !== 'object' || typeof b !== 'object') {
    if (isDefault(a) && isDefault(b)) return true;
    return false;
  }
  if (ArrayBuffer.isView(a)) a = Array.from(a);
  if (ArrayBuffer.isView(b)) b = Array.from(b);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!eqTol(a[i], b[i], tol, null, depth + 1)) return false;
    return true;
  }
  const ks = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of ks) {
    if (skipKey(k) || (skip && skip.has(k))) continue;
    if (!keyEq(k, a[k], b[k], tol, depth + 1, a, b)) return false;
  }
  return true;
}

/** Üst düzeyde farklı anahtarlar (toleranslı) */
export function diffKeys(a, b, tol, skip = null) {
  const out = [];
  for (const k of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) {
    if (skipKey(k) || TOP_SKIP.has(k) || (skip && skip.has(k))) continue;
    if (!keyEq(k, a?.[k], b?.[k], tol, 1, a, b)) out.push(k);
  }
  return out.sort();
}

/** Sayıları q ızgarasına yuvarlayan kanonik dizgi (özet anahtarı); varsayılan değerli alanlar atlanır */
function canonQ(v, q, skip, depth) {
  if (depth > 64) return '…';
  if (v == null) return 'n';
  switch (typeof v) {
    case 'number': { if (!Number.isFinite(v)) return String(v); const r = Math.round(v / q); return Object.is(r, -0) ? '0' : String(r); }
    case 'string': return JSON.stringify(v);
    case 'boolean': return v ? String(Math.round(1 / q)) : '0'; // true ≡ 1 (DXF bayrağı)
    case 'bigint': return 'b' + v;
    case 'object': break;
    default: return 'n';
  }
  if (ArrayBuffer.isView(v)) v = Array.from(v);
  if (Array.isArray(v)) return '[' + v.map((x) => canonQ(x, q, null, depth + 1)).join(',') + ']';
  const ks = Object.keys(v).filter((k) => !skipKey(k) && !(skip && skip.has(k)) && !keyDefault(k, v[k], v) && typeof v[k] !== 'function').sort();
  return '{' + ks.map((k) => k + ':' + canonQ(v[k], q, null, depth + 1)).join(',') + '}';
}

// ---------------------------------------------------------------- temsilci nokta, sınır kutusu

const REP_KEYS = ['insertionPoint', 'center', 'startPoint', 'position', 'definitionPoint', 'firstPoint', 'corner1', 'basePoint', 'location', 'textPoint', 'alignmentPoint'];
const finPt = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
/** Nesnenin temsilci noktası (taşıma farkı için): bilinen nokta alanı, ilk köşe ya da null */
export function repPoint(e) {
  if (!isObj(e)) return null;
  if (e.type === 'TEXT' || e.type === 'ATTRIB' || e.type === 'ATTDEF') { const t = isObj(e.text) ? e.text : e; if (finPt(t.startPoint)) return [t.startPoint.x, t.startPoint.y]; }
  for (const k of REP_KEYS) if (finPt(e[k])) return [e[k].x, e[k].y];
  for (const k of ['vertices', 'controlPoints', 'fitPoints']) { const v = e[k]?.[0]; const p = v?.vertex || v; if (finPt(p)) return [p.x, p.y]; }
  if (Array.isArray(e.boundaryPaths)) {
    for (const bp of e.boundaryPaths) {
      const v = bp?.vertices?.[0]; if (finPt(v)) return [v.x, v.y];
      const ed = bp?.edges?.[0]; const p = ed?.start || ed?.center || ed?.controlPoints?.[0]; if (finPt(p)) return [p.x, p.y];
    }
  }
  return null;
}
/** Nokta alanlarından kaba sınır kutusu (ilkeli olmayan düz nesne listesi için) */
export function roughBBox(e) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const walk = (o, d) => {
    if (!isObj(o) || d > 8) return;
    if (finPt(o) && !Array.isArray(o)) { x0 = Math.min(x0, o.x); y0 = Math.min(y0, o.y); x1 = Math.max(x1, o.x); y1 = Math.max(y1, o.y); }
    for (const k of Object.keys(o)) { if (IDENT.has(k) || k === 'majorAxisEndPoint' || k === 'direction' || k === 'unitDirection' || k === 'extrusionDirection' || k === 'normal') continue; walk(o[k], d + 1); }
  };
  walk(e, 0);
  if (!(x0 <= x1)) return null;
  const r = Number.isFinite(e?.radius) ? e.radius : 0;
  return [x0 - r, y0 - r, x1 + r, y1 + r];
}
const bcenter = (b) => (b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : null);
const bsize = (b) => (b ? Math.hypot(b[2] - b[0], b[3] - b[1]) : 0);
export const unionBox = (a, b) => (!a ? (b ? b.slice() : null) : !b ? a.slice() : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);

// ---------------------------------------------------------------- girdiler

/**
 * Belgenin (ya da düz nesne listesinin) model alanı kayıtları.
 * doc: CadDocument benzeri ({order, items: Map(id → {e, bbox})}) ya da [entity…]
 */
export function entriesOf(src) {
  const out = [];
  if (Array.isArray(src)) { src.forEach((e, i) => { if (isObj(e)) out.push({ id: null, i, e, bbox: roughBBox(e) }); }); return out; }
  if (!src?.items) return out;
  const order = src.order && src.order.length ? src.order : [...src.items.keys()];
  order.forEach((id, i) => { const it = src.items.get(id); if (it?.e) out.push({ id, i, e: it.e, bbox: it.bbox || roughBBox(it.e) }); });
  return out;
}

class Rec {
  constructor(en, side, ctx) {
    this.side = side; this.id = en.id; this.i = en.i; this.e = en.e; this.bbox = en.bbox || null;
    this.type = String(en.e.type || '');
    this.uid = validUid(en.e.uid) ? en.e.uid : null;
    this.handle = normHandle(en.e.handle);
    this.c = bcenter(this.bbox);
    this.size = bsize(this.bbox);
    this.ctx = ctx; this.doc = side === 'a' ? ctx.docA : ctx.docB;
  }
  get n() { return this._n ??= normView(this.e, this.doc); }
  get hash() { return this._h ??= contentHash(this.n); }
  get tolKey() { return this._tk ??= this.type + '|' + canonQ(this.n, this.ctx.q, this.ctx.ignoreSkip, 0); }
  get geoKey() { return this._gk ??= this.type + '|' + canonQ(this.n, this.ctx.q, this.ctx.propSkip, 0); }
  get rep() { if (this._rp === undefined) this._rp = repPoint(this.e) || this.c || null; return this._rp; }
  /** öteleme bağımsız şekil anahtarı: temsilci nokta orijine taşınır */
  get shapeKey() {
    if (this._sk !== undefined) return this._sk;
    const p = this.rep;
    if (!p) return (this._sk = null);
    let e;
    try { e = clone(this.e); transformEntity(e, translate(-p[0], -p[1])); } catch { return (this._sk = null); }
    if (e?._xf) return (this._sk = null); // blok tabanlı geometri (taşıma matrisi): şekil anahtarı yok
    return (this._sk = this.type + '|' + canonQ(normView(e, this.doc), this.ctx.q, this.ctx.propSkip, 0));
  }
}

// ---------------------------------------------------------------- eşleme

function uniqueIndex(list, key) {
  const m = new Map(), dup = new Set();
  for (const r of list) { const k = key(r); if (k == null) continue; if (m.has(k)) dup.add(k); else m.set(k, r); }
  for (const k of dup) m.delete(k);
  return m;
}
function groupBy(list, key) {
  const m = new Map();
  for (const r of list) { const k = key(r); if (k == null) continue; let g = m.get(k); if (!g) m.set(k, (g = [])); g.push(r); }
  return m;
}
const dist = (a, b) => (a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : Infinity);

/** Bağlam: tolerans ve yok sayılan alanlar (belge köşegenine göre otomatik değerler) */
export function makeContext(docA, docB, opts = {}, listA = null, listB = null) {
  const o = { ...COMPARE_DEFAULTS, ...opts };
  let box = null;
  for (const en of [...(listA || []), ...(listB || [])]) if (en.bbox && en.bbox.every(Number.isFinite)) box = unionBox(box, en.bbox);
  const diag = box ? Math.max(bsize(box), 1e-9) : 1;
  const tol = o.tol > 0 ? o.tol : Math.max(1e-6, diag * 1e-8);
  const ignore = new Set((o.ignore || []).map((x) => String(x).toLowerCase()));
  const ignoreKeys = new Set(PROP_GROUPS.filter((g) => ignore.has(g.key)).flatMap((g) => g.keys));
  const propSkip = new Set(PROP_GROUPS.flatMap((g) => g.keys));
  return {
    o, docA, docB, diag, tol, q: tol * 4, ignore, ignoreKeys,
    ignoreSkip: ignoreKeys.size ? ignoreKeys : null, propSkip,
    proxAbs: o.proxAbs > 0 ? o.proxAbs : Math.max(tol * 10, diag * 1e-3),
    moveMax: o.moveMax > 0 ? o.moveMax : Math.max(tol * 10, diag * 0.1),
  };
}

/**
 * İki kayıt listesini eşler. Dönüş: {pairs:[{a, b, by}], onlyA:[Rec], onlyB:[Rec], handlesUnrelated}
 */
export function matchRecords(A, B, ctx) {
  const o = ctx.o;
  const pairs = [];
  const usedA = new Set(), usedB = new Set();
  const pair = (a, b, by) => { pairs.push({ a, b, by }); usedA.add(a); usedB.add(b); };
  const freeA = () => A.filter((r) => !usedA.has(r));
  const freeB = () => B.filter((r) => !usedB.has(r));

  // 1. UID
  const aU = uniqueIndex(A, (r) => r.uid), bU = uniqueIndex(B, (r) => r.uid);
  for (const [u, a] of aU) { const b = bU.get(u); if (b) pair(a, b, 'uid'); }

  // 2. tutamaç (aynı tip) + ilişki denetimi
  let handlesUnrelated = false;
  if (o.handles !== false) {
    const fa = freeA(), fb = freeB();
    const aH = uniqueIndex(fa, (r) => r.handle), bH = uniqueIndex(fb, (r) => r.handle);
    const cand = [];
    for (const [h, a] of aH) { const b = bH.get(h); if (b && b.type === a.type) cand.push([a, b]); }
    // ilişkili çift: aynı içerik, aynı geometri, aynı şekil (taşınmış) ya da yakın konum. Aynı kökten ayrılmış iki dosyada
    // yeni nesneler aynı "sonraki tutamacı" alabilir: ilişkisiz çift tutamaçla eşlenmez, sonraki adımlara kalır.
    const near = (a, b) => dist(a.c, b.c) <= Math.max(ctx.proxAbs, o.proxFactor * Math.max(a.size, b.size));
    const related = ([a, b]) => a.hash === b.hash || a.geoKey === b.geoKey || near(a, b) || (dist(a.rep, b.rep) <= ctx.moveMax && a.shapeKey != null && a.shapeKey === b.shapeKey);
    const rel = cand.filter(related);
    if (cand.length >= 8 && rel.length / cand.length < 0.2) handlesUnrelated = true;
    if (!handlesUnrelated) for (const [a, b] of rel) pair(a, b, 'handle');
  }

  // 3–4. içerik özeti, toleranslı içerik, yalnız geometri (en yakın aday)
  const byKey = (key, by) => {
    const g = groupBy(freeB(), key);
    if (!g.size) return;
    for (const a of freeA()) {
      const list = g.get(key(a));
      if (!list) continue;
      let best = -1, bd = Infinity;
      for (let i = 0; i < list.length; i++) { if (usedB.has(list[i])) continue; const d = dist(a.c, list[i].c); if (best < 0 || d < bd) { best = i; bd = d; } }
      if (best >= 0) { pair(a, list[best], by); list.splice(best, 1); }
    }
  };
  byKey((r) => r.type + '|' + r.hash, 'hash');
  byKey((r) => r.tolKey, 'tol');
  byKey((r) => r.geoKey, 'geom');

  if (o.proximity !== false) {
    // 5. taşıma: aynı şekil, en yakın aday (moveMax içinde); küresel açgözlü
    greedy(freeA(), freeB(), (a, b) => (a.shapeKey && a.shapeKey === b.shapeKey ? dist(a.rep, b.rep) : Infinity), ctx.moveMax, (a, b) => pair(a, b, 'move'));
    // 6. yakınlık: aynı tip, merkezler yakın
    greedy(freeA(), freeB(), (a, b) => {
      if (a.type !== b.type) return Infinity;
      const d = dist(a.c, b.c);
      return d <= Math.max(ctx.proxAbs, o.proxFactor * Math.max(a.size, b.size)) ? d : Infinity;
    }, Infinity, (a, b) => pair(a, b, 'prox'), ctx);
  }
  return { pairs, onlyA: freeA(), onlyB: freeB(), handlesUnrelated };
}

/**
 * Küresel açgözlü atama: tüm aday kenarlar uzaklığa göre sıralanır, iki ucu da boşsa eşlenir.
 * Aday araması tip gruplarında x'e göre sıralı pencereyle yapılır (O(n log n + aday)).
 */
function greedy(fa, fb, cost, maxD, take, ctx = null) {
  if (!fa.length || !fb.length) return;
  const edges = [];
  const byType = groupBy(fb, (r) => r.type);
  for (const [, list] of byType) list.sort((p, q) => (p.c?.[0] ?? 0) - (q.c?.[0] ?? 0));
  const maxSize = new Map([...byType].map(([t, l]) => [t, l.reduce((m, r) => Math.max(m, r.size), 0)]));
  for (const a of fa) {
    const list = byType.get(a.type);
    if (!list || !a.c) continue;
    const win = Number.isFinite(maxD) ? maxD + a.size + (maxSize.get(a.type) || 0) : Math.max(ctx?.proxAbs || 0, (ctx?.o.proxFactor ?? 0.5) * Math.max(a.size, maxSize.get(a.type) || 0));
    let lo = 0, hi = list.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if ((list[m].c?.[0] ?? 0) < a.c[0] - win) lo = m + 1; else hi = m; }
    for (let i = lo; i < list.length && (list[i].c?.[0] ?? 0) <= a.c[0] + win; i++) {
      const d = cost(a, list[i]);
      if (d <= maxD && Number.isFinite(d)) edges.push([d, a, list[i]]);
    }
    if (edges.length > 2e6) break; // aşırı yoğun çizim: kalan adaylar eklendi/silindi sayılır
  }
  edges.sort((x, y) => x[0] - y[0] || x[1].i - y[1].i || x[2].i - y[2].i);
  const ua = new Set(), ub = new Set();
  for (const [, a, b] of edges) { if (ua.has(a) || ub.has(b)) continue; ua.add(a); ub.add(b); take(a, b); }
}

// ---------------------------------------------------------------- sınıflandırma

const attrText = (a) => String((isObj(a?.text) ? a.text?.text : a?.text) ?? '');
const upTag = (s) => String(s ?? '').trim().toLocaleUpperCase('tr-TR');
const stripVal = (a) => (isObj(a?.text) ? { ...a, text: { ...a.text, text: '' } } : { ...a, text: '' });

/** INSERT öznitelik değer farkları: [{tag, from (B), to (A)}] (etiket büyük/küçük harf duyarsız) */
export function attribDiff(ea, eb) {
  const ma = new Map(), mb = new Map();
  for (const x of ea?.attribs || []) if (x) ma.set(upTag(x.tag), attrText(x));
  for (const x of eb?.attribs || []) if (x) mb.set(upTag(x.tag), attrText(x));
  const out = [];
  for (const t of new Set([...mb.keys(), ...ma.keys()])) {
    const from = mb.has(t) ? mb.get(t) : null, to = ma.has(t) ? ma.get(t) : null;
    if (from !== to) out.push({ tag: t, from, to });
  }
  return out;
}

/**
 * Eşleşen çiftin farkı. Dönüş null (aynı) ya da {kind, fields:[{key, group, label, from, to}], attribs, delta}
 * from = B (karşı) değeri, to = A (geçerli) değeri.
 */
export function classifyPair(a, b, ctx) {
  const tol = ctx.tol;
  const na = a.n, nb = b.n;
  const skip = new Set([...ctx.ignoreKeys]);
  const isIns = a.type === 'INSERT' && b.type === 'INSERT';
  if (isIns) skip.add('attribs');
  const keys = diffKeys(na, nb, tol, skip);
  const attribs = isIns ? attribDiff(a.e, b.e) : [];
  // öznitelikler: değer dışı fark (konum, yükseklik…) geometri farkıdır
  let attrGeo = false;
  const attrShape = (n) => (n.attribs || []).map(stripVal);
  if (isIns && !eqTol(attrShape(na), attrShape(nb), tol, null, 1)) attrGeo = true;
  if (!keys.length && !attribs.length && !attrGeo && a.type === b.type) return null;
  const propKeys = keys.filter((k) => isPropKey(k));
  const geoKeys = keys.filter((k) => !isPropKey(k));
  if (attrGeo) geoKeys.push('attribs');
  const fields = [
    ...propKeys.map((k) => ({ key: k, group: 'prop', label: PROP_KEY_GROUP.get(k)?.label || k, from: nb[k], to: na[k] })),
    ...geoKeys.map((k) => ({ key: k, group: 'geom', label: GEO_LABEL[k] || k, from: k === 'attribs' ? undefined : nb[k], to: k === 'attribs' ? undefined : na[k] })),
  ];
  if (a.type !== b.type) fields.unshift({ key: 'type', group: 'geom', label: t('Nesne tipi'), from: b.type, to: a.type });
  let kind, delta = null;
  if (a.type !== b.type) kind = KIND.MODIFIED;
  else if (geoKeys.length) {
    // yalnız öteleme mi? B, temsilci nokta farkı kadar taşınır ve A ile karşılaştırılır
    const pa = a.rep, pb = b.rep;
    if (pa && pb) {
      const dx = pa[0] - pb[0], dy = pa[1] - pb[1];
      if (Math.hypot(dx, dy) > tol) {
        let moved = false;
        try {
          const t = clone(b.e); transformEntity(t, translate(dx, dy));
          if (!t._xf) {
            const nt = normView(t, ctx.docB);
            const tolM = tol + Math.hypot(dx, dy) * 1e-12;
            const skipG = new Set([...ctx.propSkip]);
            if (isIns) skipG.add('attribs');
            moved = eqTol(na, nt, tolM, skipG) && (!isIns || eqTol(attrShape(na), attrShape(nt), tolM, null, 1));
          }
        } catch { moved = false; }
        if (moved) { kind = KIND.MOVED; delta = [dx, dy]; }
      }
    }
    kind ||= KIND.MODIFIED;
  } else if (propKeys.length) kind = KIND.PROPS;
  else kind = KIND.MODIFIED; // yalnız öznitelik değerleri
  return { kind, fields, attribs, delta };
}
const geoLabelsIn = (t) => ({
  type: t('Nesne tipi'), startPoint: t('Başlangıç noktası'), endPoint: t('Bitiş noktası'), center: t('Merkez'), radius: t('Yarıçap'), startAngle: t('Başlangıç açısı'),
  endAngle: t('Bitiş açısı'), vertices: t('Köşeler'), insertionPoint: t('Yerleştirme noktası'), rotation: t('Dönme'), xScale: t('X ölçeği'), yScale: t('Y ölçeği'),
  zScale: t('Z ölçeği'), name: t('Blok'), text: t('Yazı'), textHeight: t('Yazı yüksekliği'), attribs: t('Öznitelik konumu / biçimi'), flag: t('Bayrak'),
  constantWidth: t('Sabit genişlik'), majorAxisEndPoint: t('Büyük eksen'), axisRatio: t('Eksen oranı'), boundaryPaths: tc('çevre', 'Sınır'), patternName: t('Desen'),
  patternScale: t('Desen ölçeği'), patternAngle: t('Desen açısı'), styleName: t('Yazı stili'), controlPoints: t('Kontrol noktaları'), fitPoints: t('Uydurma noktaları'),
});
const GEO_LABEL = geoLabelsIn(t);

// ---------------------------------------------------------------- katman / blok / pano

const LAYER_FIELDS = ['color', 'off', 'frozen', 'locked', 'lt', 'lw', 'plot', 'transparency'];
const layerLabelsIn = (t, tc) => ({ color: t('Renk'), off: tc('ayar', 'Kapalı'), frozen: t('Dondurulmuş'), locked: tc('katman', 'Kilitli'), lt: t('Çizgi tipi'), lw: t('Çizgi kalınlığı'), plot: t('Çizdirilir'), transparency: t('Saydamlık') });
const LAYER_LABEL = layerLabelsIn(t, tc);
/** Katman tablosu farkı: [{name, kind, fields:[{key,label,from,to}]}] (from = B, to = A) */
export function compareLayers(docA, docB) {
  const out = [];
  const LA = docA?.layers || new Map(), LB = docB?.layers || new Map();
  const norm = (k, v) => (k === 'lt' ? String(v ?? '').toUpperCase().replace(/^BYLAYER$|^$/, 'CONTINUOUS') : k === 'color' ? String(v ?? '').toLowerCase() : v);
  for (const name of new Set([...LB.keys(), ...LA.keys()])) {
    const a = LA.get(name), b = LB.get(name);
    if ((!a || !b) && /^defpoints$/i.test(name)) continue; // ölçü yazımında kendiliğinden oluşan katman
    if (!a) { out.push({ name, kind: KIND.DELETED, fields: [] }); continue; }
    if (!b) { out.push({ name, kind: KIND.ADDED, fields: [] }); continue; }
    const fields = [];
    for (const k of LAYER_FIELDS) {
      const x = norm(k, b[k]), y = norm(k, a[k]);
      if (!(x === y || (isDefault(x) && isDefault(y)) || (k === 'plot' && (x ?? true) === (y ?? true)))) fields.push({ key: k, label: LAYER_LABEL[k], from: b[k], to: a[k] });
    }
    if (fields.length) out.push({ name, kind: KIND.MODIFIED, fields });
  }
  return out.sort((p, q) => p.name.localeCompare(q.name, 'tr'));
}

/** Adlı blok tanımları farkı (anonim ve model/kâğıt alanı blokları hariç): [{name, kind, countA, countB}] */
export function compareBlocks(docA, docB) {
  const out = [];
  const BA = docA?.blocks || new Map(), BB = docB?.blocks || new Map();
  const ok = (n) => typeof n === 'string' && !isAnon(n);
  for (const name of new Set([...BB.keys(), ...BA.keys()])) {
    if (!ok(name)) continue;
    const a = BA.get(name), b = BB.get(name);
    const nA = a?.entities?.length ?? 0, nB = b?.entities?.length ?? 0;
    if (!a) { out.push({ name, kind: KIND.DELETED, countA: 0, countB: nB }); continue; }
    if (!b) { out.push({ name, kind: KIND.ADDED, countA: nA, countB: 0 }); continue; }
    if (blockContentHash(docA, name) !== blockContentHash(docB, name)) out.push({ name, kind: KIND.MODIFIED, countA: nA, countB: nB });
  }
  return out.sort((p, q) => p.name.localeCompare(q.name, 'tr'));
}

/** Pano projesi → pano listesi ({list}, tek pano ya da dizi) */
export function panelList(p) {
  if (!p) return [];
  if (Array.isArray(p)) return p.filter(isObj);
  if (Array.isArray(p.list)) return p.list.filter(isObj);
  if (Array.isArray(p.circuits)) return [p];
  return [];
}
const PANEL_SKIP = new Set(['circuits', 'name', '_id', 'id', 'uid', 'read']); // read: çizimden okuma notu (src/readmark.js)
/**
 * Pano cetveli farkı (ada göre eşleme). Satırlar autocircuit.js panelDiff ile (eklenen satır + alan farkı), silinen satırlar ters
 * yöndeki panelDiff'in "eklenen"leriyle bulunur. Dönüş: [{name, kind, props:[{key,from,to}], rows:{added, deleted, changed}}]
 */
export function comparePanels(projA, projB) {
  const LA = panelList(projA), LB = panelList(projB);
  // aynı adlı ikinci pano "P (2)" olur: ada göre eşlemede ilkinin yerine geçip farkını gizlemesin
  const byName = (L) => {
    const m = new Map();
    L.forEach((p, i) => { const n = String(p.name ?? `#${i + 1}`); let k = n; for (let j = 2; m.has(k) || (k !== n && L.some((q) => q.name === k)); j++) k = `${n} (${j})`; m.set(k, p); });
    return m;
  };
  const mA = byName(LA), mB = byName(LB);
  const out = [];
  const rowsOf = (p) => ({ circuits: (p.circuits || []).filter(isObj) });
  for (const name of new Set([...mB.keys(), ...mA.keys()])) {
    const a = mA.get(name), b = mB.get(name);
    if (!a) { out.push({ name, kind: KIND.DELETED, props: [], rows: { added: [], deleted: clone(rowsOf(b).circuits), changed: [] } }); continue; }
    if (!b) { out.push({ name, kind: KIND.ADDED, props: [], rows: { added: clone(rowsOf(a).circuits), deleted: [], changed: [] } }); continue; }
    const fwd = panelDiff(rowsOf(b), rowsOf(a)); // B → A: A'da eklenen satırlar + değişen alanlar
    const back = panelDiff(rowsOf(a), rowsOf(b)); // A → B: "eklenen" = A'da olmayan (silinmiş) satırlar
    const props = [];
    for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
      if (PANEL_SKIP.has(k) || k.startsWith('_')) continue; // "_": iç kayıt alanı, cetvel verisi değildir
      if (JSON.stringify(b[k] ?? null) !== JSON.stringify(a[k] ?? null)) props.push({ key: k, from: clone(b[k]), to: clone(a[k]) });
    }
    const rows = { added: fwd.added, deleted: back.added, changed: fwd.changed.filter((c) => !c.field.startsWith('_') && c.field !== 'read') };
    if (props.length || rows.added.length || rows.deleted.length || rows.changed.length) out.push({ name, kind: KIND.MODIFIED, props, rows });
  }
  return out;
}

// ---------------------------------------------------------------- ana işlev

const side = (r) => (r ? { id: r.id, uid: r.uid, handle: r.handle, type: r.type, layer: r.e.layer ?? '0', bbox: r.bbox, e: r.e } : null);

/**
 * İki belgeyi karşılaştırır. docA: geçerli, docB: karşı (CadDocument benzeri ya da düz nesne listesi).
 * opts: COMPARE_DEFAULTS + {panelsA, panelsB (pano projeleri), filterA(e), filterB(e) (false dönen nesne karşılaştırılmaz)}. Dönüş: karşılaştırma sonucu (bkz. docs/features/compare.md).
 */
export function compareDocs(docA, docB, opts = {}) {
  const t0 = Date.now();
  let listA = entriesOf(docA), listB = entriesOf(docB);
  if (typeof opts.filterA === 'function') listA = listA.filter((en) => opts.filterA(en.e));
  if (typeof opts.filterB === 'function') listB = listB.filter((en) => opts.filterB(en.e));
  const dA = Array.isArray(docA) ? null : docA, dB = Array.isArray(docB) ? null : docB;
  resetBlockHashes(dA); resetBlockHashes(dB); // bloklar yerinde değişmiş olabilir
  const ctx = makeContext(dA, dB, opts, listA, listB);
  const A = listA.map((en) => new Rec(en, 'a', ctx)), B = listB.map((en) => new Rec(en, 'b', ctx));
  const m = matchRecords(A, B, ctx);
  const items = [];
  const byMatch = {};
  let same = 0;
  for (const p of m.pairs) {
    byMatch[p.by] = (byMatch[p.by] || 0) + 1;
    const d = classifyPair(p.a, p.b, ctx);
    if (!d) { same++; continue; }
    items.push({ kind: d.kind, by: p.by, a: side(p.a), b: side(p.b), fields: d.fields, attribs: d.attribs, delta: d.delta });
  }
  for (const r of m.onlyA) items.push({ kind: KIND.ADDED, by: null, a: side(r), b: null, fields: [], attribs: [], delta: null });
  for (const r of m.onlyB) items.push({ kind: KIND.DELETED, by: null, a: null, b: side(r), fields: [], attribs: [], delta: null });
  for (const it of items) {
    const s = it.a || it.b;
    it.type = s.type; it.layer = s.layer;
    it.bbox = unionBox(it.a?.bbox || null, it.b?.bbox || null);
  }
  // kararlı sıra: konum (soldan sağa, aşağıdan yukarı), sonra tip
  items.sort((p, q) => KINDS.indexOf(p.kind) - KINDS.indexOf(q.kind) || (p.bbox?.[0] ?? 0) - (q.bbox?.[0] ?? 0) || (p.bbox?.[1] ?? 0) - (q.bbox?.[1] ?? 0) || p.type.localeCompare(q.type));
  items.forEach((it, i) => { it.n = i + 1; });
  const res = {
    format: 'voltcad-compare', version: COMPARE_VERSION,
    items, tol: ctx.tol, diag: ctx.diag, handlesUnrelated: m.handlesUnrelated,
    counts: { a: A.length, b: B.length, same },
    byMatch,
    layers: ctx.o.layers !== false && dA && dB ? compareLayers(dA, dB) : [],
    blocks: ctx.o.blocks !== false && dA && dB ? compareBlocks(dA, dB) : [],
    panels: ctx.o.panels !== false && (opts.panelsA || opts.panelsB) ? comparePanels(opts.panelsA, opts.panelsB) : [],
    reverse: !!ctx.o.reverse, ignore: [...ctx.ignore],
    ms: 0,
  };
  if (res.reverse) reverseResult(res);
  res.stats = statsOf(res);
  res.ms = Date.now() - t0;
  return res;
}

const SWAP = { added: 'deleted', deleted: 'added' };
/** Yönü çevirir (B yeni, A eski): eklendi ↔ silindi, önce ↔ sonra (eşleme ve a/b başvuruları aynı kalır) */
export function reverseResult(res) {
  const sw = (f) => { const t = f.from; f.from = f.to; f.to = t; };
  for (const it of res.items) { it.kind = SWAP[it.kind] || it.kind; it.fields.forEach(sw); it.attribs.forEach(sw); if (it.delta) it.delta = [-it.delta[0], -it.delta[1]]; }
  for (const L of res.layers) { L.kind = SWAP[L.kind] || L.kind; L.fields.forEach(sw); }
  for (const b of res.blocks) b.kind = SWAP[b.kind] || b.kind;
  for (const p of res.panels) {
    p.kind = SWAP[p.kind] || p.kind; p.props.forEach(sw);
    const r = p.rows; [r.added, r.deleted] = [r.deleted, r.added]; r.changed.forEach(sw);
  }
  return res;
}

/** Sayımlar: {added, deleted, modified, moved, props, total, attribs, layers, blocks, panels, panelRows} */
export function statsOf(res) {
  const s = { added: 0, deleted: 0, modified: 0, moved: 0, props: 0, total: res.items.length, attribs: 0 };
  for (const it of res.items) { s[it.kind]++; if (it.attribs?.length) s.attribs++; }
  s.layers = res.layers.length; s.blocks = res.blocks.length; s.panels = res.panels.length;
  s.panelRows = res.panels.reduce((n, p) => n + p.rows.added.length + p.rows.deleted.length + p.rows.changed.length, 0);
  s.panelProps = res.panels.reduce((n, p) => n + (p.props?.length || 0), 0);
  return s;
}

// satırı da özelliği de olmayan pano farkı: boş pano eklendi / silindi
const panelParts = (s, tn) => [s.panelRows && tn('{n} pano satırı', s.panelRows), s.panelProps && tn('{n} pano özelliği', s.panelProps), s.panels && !s.panelRows && !s.panelProps && tn('{n} pano', s.panels)];
/** Kısa özet metni; out: true → rapor / CSV için belgenin çıktı dilinde */
export function summaryText(res, { out = false } = {}) {
  const s = res.stats || statsOf(res);
  const L = out ? kindLabelOut() : KIND_LABEL, loc = out ? numLocale(getOutLang()) : numLocale();
  const parts = KINDS.filter((k) => s[k]).map((k) => `${L[k].toLocaleLowerCase(loc)} ${s[k]}`);
  const extra = out
    ? [s.attribs && tnOut('{n} öznitelik farkı', s.attribs), s.layers && tnOut('{n} katman', s.layers), s.blocks && tnOut('{n} blok tanımı', s.blocks), ...panelParts(s, tnOut)].filter(Boolean)
    : [s.attribs && tn('{n} öznitelik farkı', s.attribs), s.layers && tn('{n} katman', s.layers), s.blocks && tn('{n} blok tanımı', s.blocks), ...panelParts(s, tn)].filter(Boolean);
  if (!parts.length && !extra.length) return out ? tOut('Fark yok — iki çizimin model alanı aynı') : t('Fark yok — iki çizimin model alanı aynı');
  return [parts.join(', '), extra.join(', ')].filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------- biçimleme

const numAt = (loc) => (v) => (Math.abs(v) < 1e-9 ? '0' : (+v.toFixed(4)).toLocaleString(loc, { maximumFractionDigits: 4 }));
const num = (v) => numAt(numLocale())(v);
/** Rapora / CSV'ye yazılan sayı (belgenin çıktı dili) */
const numOut = (v) => numAt(numLocale(getOutLang()))(v);
/** Alan değerinin kısa metni (liste: arayüz dili; out: true → rapor / CSV, çıktı dili) */
export function fmtValue(v, max = 60, { out = false } = {}) {
  if (v === undefined || v === null) return '—';
  const N = out ? numOut : num;
  if (typeof v === 'number') return N(v);
  if (typeof v === 'boolean') return out ? (v ? tOut('evet') : tOut('hayır')) : (v ? t('evet') : t('hayır'));
  if (typeof v === 'string') return v.length > max ? v.slice(0, max - 1) + '…' : v;
  if (finPt(v)) return `(${N(v.x)}; ${N(v.y)})`;
  if (Array.isArray(v)) return out ? tnOut('{n} öğe', v.length) : tn('{n} öğe', v.length);
  if (isObj(v) && typeof v.text === 'string') return fmtValue(v.text, max, { out });
  let s; try { s = JSON.stringify(v); } catch { s = String(v); }
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

/**
 * Alan etiketi: liste arayüz dilinde f.label'ı kullanır; out: true → rapor / CSV için çıktı dilinde yeniden çözülür.
 * layer: true → katman tablosu alanı (compareLayers).
 */
export function fieldLabel(f, { out = false, layer = false } = {}) {
  if (!out) return f.label;
  const L = layer ? layerLabelsIn(tOut, tcOut) : f.group === 'prop' ? propLabelsIn(tOut) : geoLabelsIn(tOut);
  const k = !layer && f.group === 'prop' ? PROP_KEY_GROUP.get(f.key)?.key : f.key;
  return (k != null && L[k]) || f.label;
}

/** Değişikliğin tek satırlık açıklaması (liste: arayüz dili; out: true → rapor / CSV, çıktı dili) */
export function describeChange(it, { out = false } = {}) {
  const parts = [];
  const N = out ? numOut : num, o = { out };
  const moved = it.kind === KIND.MOVED;
  if (moved && it.delta) parts.push(`Δ (${N(it.delta[0])}; ${N(it.delta[1])})`);
  const fields = moved ? it.fields.filter((f) => f.group === 'prop') : it.fields; // taşımada konum alanları Δ ile anlatılır
  for (const f of fields.slice(0, 4)) {
    const label = fieldLabel(f, o);
    if (f.key === 'attribs') { parts.push(label); continue; }
    const simple = (v) => v == null || typeof v !== 'object' || finPt(v);
    parts.push(simple(f.from) && simple(f.to) ? `${label}: ${fmtValue(f.from, 24, o)} → ${fmtValue(f.to, 24, o)}` : label);
  }
  if (fields.length > 4) parts.push('+' + (out ? tnOut('{n} alan', fields.length - 4) : tn('{n} alan', fields.length - 4)));
  for (const at of it.attribs.slice(0, 3)) parts.push(`${at.tag}: ${at.from ?? '—'} → ${at.to ?? '—'}`);
  if (it.attribs.length > 3) parts.push('+' + (out ? tnOut('{n} öznitelik', it.attribs.length - 3) : tn('{n} öznitelik', it.attribs.length - 3)));
  return parts.join(' · ');
}
/** Nesnenin görünen adı: tip (+ blok adı) */
export const entityLabel = (it) => {
  const e = it.a?.e || it.b?.e;
  return e?.type === 'INSERT' && e.name && !isAnon(e.name) ? `INSERT ${e.name}` : it.type;
};

// ---------------------------------------------------------------- CSV

/** Karşılaştırma raporu CSV (Türkçe Excel: ';' ayırıcı, ondalık virgül, UTF-8 BOM) */
export function compareCsv(res, { sep = csvSep(), meta = {} } = {}) {
  const rows = [];
  const KL = kindLabelOut(), ML = matchLabelOut(), O = { out: true };
  const fv = (v) => fmtValue(v, 60, O);
  const P = (...c) => rows.push(c.map((x) => csvCell(x, sep)).join(sep));
  const xy = (b) => (b ? [numOut((b[0] + b[2]) / 2), numOut((b[1] + b[3]) / 2)] : ['', '']);
  P('# ' + tOut('VoltCAD çizim karşılaştırma raporu'));
  if (meta.a) P('# ' + tOut('Geçerli çizim (A)'), meta.a);
  if (meta.b) P('# ' + tOut('Karşı çizim (B)'), meta.b);
  P('# ' + tcOut('doğrultu', 'Yön'), res.reverse ? tOut('B yeni, A eski') : tOut('B eski, A yeni'));
  P('# ' + tOut('Tolerans'), numOut(res.tol));
  P('# ' + tOut('Özet'), summaryText(res, O));
  P(tOut('Bölüm'), tOut('No'), tOut('Değişiklik'), tOut('Eşleme'), tOut('Nesne'), tOut('Katman'), 'UID (A)', tOut('Tanıtıcı (A)'), 'UID (B)', tOut('Tanıtıcı (B)'), 'X', 'Y', tOut('Ayrıntı'));
  for (const it of res.items) {
    P(tOut('Nesne'), it.n, KL[it.kind], it.by ? ML[it.by] : '', entityLabel(it), it.layer, it.a?.uid || '', it.a?.handle || '', it.b?.uid || '', it.b?.handle || '', ...xy(it.bbox), describeChange(it, O));
  }
  for (const it of res.items) for (const at of it.attribs) P(tOut('Öznitelik'), it.n, KL[it.kind], '', entityLabel(it), it.layer, it.a?.uid || '', it.a?.handle || '', it.b?.uid || '', it.b?.handle || '', ...xy(it.bbox), `${at.tag}: ${at.from ?? '—'} → ${at.to ?? '—'}`);
  for (const L of res.layers) P(tOut('Katman'), '', KL[L.kind], '', L.name, L.name, '', '', '', '', '', '', L.fields.map((f) => `${fieldLabel(f, { out: true, layer: true })}: ${fv(f.from)} → ${fv(f.to)}`).join(' · '));
  for (const b of res.blocks) P(tOut('Blok tanımı'), '', KL[b.kind], '', b.name, '', '', '', '', '', '', '', tOut('nesne sayısı {from} → {to}', { from: res.reverse ? b.countA : b.countB, to: res.reverse ? b.countB : b.countA }));
  for (const p of res.panels) {
    if (p.kind !== KIND.MODIFIED) P(tOut('Pano'), '', KL[p.kind], '', p.name, '', '', '', '', '', '', '', tnOut('{n} satır', p.rows.added.length || p.rows.deleted.length));
    for (const f of p.props) P(tOut('Pano'), '', KL.modified, '', p.name, '', '', '', '', '', '', '', `${fieldLabelOut(f.key)}: ${fv(f.from)} → ${fv(f.to)}`);
    for (const r of p.rows.added) P(tOut('Pano satırı'), r.no, KL.added, '', p.name, '', '', '', '', '', '', '', `${r.no} ${r.desc ?? ''}`.trim());
    for (const r of p.rows.deleted) P(tOut('Pano satırı'), r.no, KL.deleted, '', p.name, '', '', '', '', '', '', '', `${r.no} ${r.desc ?? ''}`.trim());
    for (const c of p.rows.changed) P(tOut('Pano satırı'), c.no, KL.modified, '', p.name, '', '', '', '', '', '', '', `${fieldLabelOut(c.field)}: ${fv(c.from)} → ${fv(c.to)}`);
  }
  return '﻿' + rows.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- revizyon bulutları

/**
 * Değişiklik kutularını kümeler: aralarındaki boşluk ≤ gap olan kutular birleşir (birleşim-bul, x'e göre süpürme).
 * Dönüş: [{bbox, members:[indeks]}] — kutusuz öğeler atlanır.
 */
export function clusterBoxes(boxes, gap = 0) {
  const idx = boxes.map((b, i) => (b && b.every(Number.isFinite) ? i : -1)).filter((i) => i >= 0).sort((p, q) => boxes[p][0] - boxes[q][0]);
  const parent = new Map(idx.map((i) => [i, i]));
  const find = (i) => { while (parent.get(i) !== i) { parent.set(i, parent.get(parent.get(i))); i = parent.get(i); } return i; };
  for (let s = 0; s < idx.length; s++) {
    const i = idx[s], a = boxes[i];
    for (let t = s + 1; t < idx.length; t++) {
      const j = idx[t], b = boxes[j];
      if (b[0] > a[2] + gap) break;
      if (b[1] <= a[3] + gap && a[1] <= b[3] + gap) { const ri = find(i), rj = find(j); if (ri !== rj) parent.set(ri, rj); }
    }
  }
  const groups = new Map();
  for (const i of idx) { const r = find(i); let g = groups.get(r); if (!g) groups.set(r, (g = { bbox: null, members: [] })); g.members.push(i); g.bbox = unionBox(g.bbox, boxes[i]); }
  // birleşen kümelerin kutuları artık çakışabilir: kararlı olana kadar yinele
  let out = [...groups.values()];
  for (let pass = 0; pass < 8; pass++) {
    let merged = false;
    const next = [];
    for (const g of out) {
      const h = next.find((x) => g.bbox[0] <= x.bbox[2] + gap && x.bbox[0] <= g.bbox[2] + gap && g.bbox[1] <= x.bbox[3] + gap && x.bbox[1] <= g.bbox[3] + gap);
      if (h) { h.bbox = unionBox(h.bbox, g.bbox); h.members.push(...g.members); merged = true; } else next.push(g);
    }
    out = next;
    if (!merged) break;
  }
  for (const g of out) g.members.sort((p, q) => p - q);
  return out.sort((p, q) => p.bbox[0] - q.bbox[0] || p.bbox[1] - q.bbox[1]);
}

/** Dikdörtgen revizyon bulutu köşeleri (saat yönü tersi, dışa bakan yaylar: bulge 0,55 — REVCLOUD aracıyla aynı biçim) */
export function cloudVertices(b, arc) {
  const [x0, y0, x1, y1] = b;
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const v = [];
  for (let i = 0; i < 4; i++) {
    const p = corners[i], q = corners[(i + 1) % 4];
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = Math.max(1, Math.round(L / arc));
    for (let k = 0; k < n; k++) v.push({ x: p[0] + ((q[0] - p[0]) * k) / n, y: p[1] + ((q[1] - p[1]) * k) / n, bulge: 0.55 });
  }
  return v;
}

/**
 * Değişiklik kümeleri çevresine revizyon bulutu nesneleri (LWPOLYLINE, kapalı).
 * opts: {gap (küme birleştirme), margin (kutu payı), arc (yay boyu), layer, minSize, maxArcs}
 */
export function revcloudEntities(items, opts = {}) {
  const boxes = items.map((it) => it.bbox || null);
  const all = boxes.reduce((u, b) => (b ? unionBox(u, b) : u), null);
  const diag = all ? Math.max(bsize(all), 1e-9) : 1;
  const gap = opts.gap > 0 ? opts.gap : diag * 0.02;
  const margin = opts.margin > 0 ? opts.margin : diag * 0.01;
  const minSize = opts.minSize > 0 ? opts.minSize : margin * 2;
  const maxArcs = opts.maxArcs || 400;
  const out = [];
  for (const g of clusterBoxes(boxes, gap)) {
    let [x0, y0, x1, y1] = g.bbox;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const w = Math.max(x1 - x0 + 2 * margin, minSize), h = Math.max(y1 - y0 + 2 * margin, minSize);
    x0 = cx - w / 2; x1 = cx + w / 2; y0 = cy - h / 2; y1 = cy + h / 2;
    let arc = opts.arc > 0 ? opts.arc : Math.max(Math.min(w, h) / 4, Math.max(w, h) / 16);
    arc = Math.max(arc, (2 * (w + h)) / maxArcs);
    out.push({
      type: 'LWPOLYLINE', layer: opts.layer || 'REVİZYON', colorIndex: 256, isVisible: true, flag: 1, constantWidth: 0,
      vertices: cloudVertices([x0, y0, x1, y1], arc),
    });
  }
  return out;
}

// ---------------------------------------------------------------- "bu değişikliği al"

const LAYER_OK_KEYS = ['color', 'off', 'frozen', 'locked', 'plot', 'lt', 'lw', 'transparency', 'desc'];
function layerProps(L) {
  const p = {};
  for (const k of LAYER_OK_KEYS) {
    const v = L?.[k];
    if (v === undefined) continue;
    if (k === 'color' && !(typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v))) continue;
    if (['off', 'frozen', 'locked', 'plot'].includes(k) && typeof v !== 'boolean') continue;
    p[k] = clone(v);
  }
  return p;
}
const BLOCK_REF_TYPES = new Set(['INSERT', 'MINSERT', 'DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'ACAD_TABLE']);
/** Geçerli belgede ve bu toplu işlemde kullanılmayan anonim blok adı (*U7, *D3…; aynı harf önekiyle) */
function freshAnonName(n, docA, need) {
  const L = (/^\*([A-Za-z])/.exec(n)?.[1] || 'U').toUpperCase();
  const used = (x) => docA.blocks.has(x) || need.blocks.has(x);
  let i = 1;
  while (used(`*${L}${i}`)) i++;
  return `*${L}${i}`;
}

/**
 * Karşı belgedeki nesnenin geçerli belgede eksik olan katman ve blok gereksinimleri (iç içe bloklar dahil); nesne ve kopyalanan
 * tanımlar yerinde yeniden adlandırılır. Anonim blok adları (*U dinamik blok durumu, *D ölçü, *T tablo…) dosyaya yereldir: iki
 * sürüm aynı *D1 adını farklı içerik için kullanabilir. Bu yüzden anonim blok A'da aynı adla varsa yalnız içerik özeti
 * (blockContentHash) aynıysa A'nınki kullanılır; değilse B'nin tanımı yeni bir anonim adla kopyalanır ve başvuru yeniden yazılır.
 * Adlı bloklarda A'nın tanımı kullanılır (tanım farkı compareBlocks ile ayrıca raporlanır; ad kullanıcıya aittir).
 * need: {layers: Map, blocks: Map(ad → B tanımı kopyası), rename: Map(B adı → A'daki ad)} — seçilen tüm öğelerde ortaktır.
 */
function requirements(e, docA, docB, need) {
  const resolve = (n) => {
    if (need.rename.has(n)) return need.rename.get(n);
    const bB = docB?.blocks?.get(n);
    if (!bB) { need.rename.set(n, n); return n; }
    let target = n;
    if (docA.blocks.has(n)) {
      if (!isAnon(n) || blockContentHash(docA, n) === blockContentHash(docB, n)) { need.rename.set(n, n); return n; }
      target = freshAnonName(n, docA, need);
    }
    need.rename.set(n, target); // önce kaydedilir: kendine / döngüsel başvuran blokta sonsuz yineleme olmaz
    const def = clone(bB);
    need.blocks.set(target, def);
    for (const be of def.entities || []) fix(be);
    return target;
  };
  const fix = (x) => {
    if (!isObj(x)) return;
    const L = x.layer ?? '0';
    if (L && !docA.layers.has(L) && !need.layers.has(L)) need.layers.set(L, docB?.layers?.get(L) || null);
    for (const a of x.attribs || []) fix(a);
    if (!BLOCK_REF_TYPES.has(x.type)) return;
    for (const k of ['name', 'blockName', ...(x.type === 'DIMENSION' ? ['block'] : [])]) {
      const n = x[k];
      if (typeof n !== 'string' || !n) continue;
      const t = resolve(n);
      if (t !== n) x[k] = t;
    }
  };
  fix(e);
}

/**
 * Seçilen değişiklikleri "karşıdakini al" İşlem API işlemlerine çevirir (applyOps ile tek geri alma adımı).
 *   - yalnız A'da (eklendi)   → sil
 *   - yalnız B'de (silindi)   → B'deki nesneyi ekle (eksik katman / blok tanımı aynı adımda)
 *   - eşleşen (değişti/taşındı/özellik) → A'daki nesne B'deki içerikle değişir (A'nın UID'si ve tutamacı korunur)
 * Ters yön (reverse) etkisizdir: "al" her zaman karşı çizimin hâlini geçerli çizime getirir.
 */
export function acceptOps(items, docA, docB) {
  const list = Array.isArray(items) ? items : [items];
  const need = { layers: new Map(), blocks: new Map(), rename: new Map() };
  const ents = [];
  const uidsA = new Set();
  for (const it of docA.items?.values?.() || []) if (it.e?.uid) uidsA.add(it.e.uid);
  const taken = new Set();
  const fresh = (e) => {
    const c = clone(e);
    if (c._pass && typeof c._pass === 'object') { c._pass = { ...c._pass }; delete c._pass.sig; } // karşı dosyanın yükleme özeti geçersizdir
    delete c._srcUid;
    return c;
  };
  for (const it of list) {
    if (!it) continue;
    if (it.a && !it.b) { if (it.a.uid) ents.push({ op: 'del', uid: it.a.uid }); continue; }
    if (it.b && !it.a) {
      const c = fresh(it.b.e);
      if (!validUid(c.uid) || uidsA.has(c.uid) || taken.has(c.uid)) delete c.uid;
      if (c.uid) taken.add(c.uid);
      requirements(c, docA, docB, need);
      ents.push({ op: 'add', entity: c });
      continue;
    }
    if (it.a && it.b && it.a.uid) {
      const c = fresh(it.b.e);
      c.uid = it.a.uid;
      if (it.a.e?.handle != null) c.handle = it.a.e.handle; else delete c.handle;
      requirements(c, docA, docB, need);
      ents.push({ op: 'mod', uid: it.a.uid, entity: c });
    }
  }
  const ops = [];
  for (const [name, L] of need.layers) ops.push({ op: 'layer', name, props: layerProps(L) });
  // bloklar: iç içe başvurulardan önce tanımlanmaları gerekmez (applyOps sonda denetler); kararlı sıra için ada göre
  for (const [name, b] of [...need.blocks].sort((p, q) => p[0].localeCompare(q[0]))) {
    const def = clone(b);
    delete def._pass; delete def.handle; delete def.data;
    ops.push({ op: 'block', name, def });
  }
  ops.push(...ents);
  return ops;
}

// ---------------------------------------------------------------- karşı belge kurma

/** .vcad / sürüm anlık görüntüsünden salt okunur karşılaştırma belgesi (eklenti yükleme kancaları çalışmaz) */
export function docFromNative(native, name = '') {
  if (native?.format !== 'voltcad') throw new Error(t('VoltCAD proje / sürüm verisi değil'));
  native = migrateVcad(native); // v1 → v2: kalıcı UID'ler
  const d = new CadDocument();
  d.name = name || native.name || '';
  d.uid = native.uid;
  d.units = native.units ?? 4; d.ltscale = native.ltscale || 1; d.psltscale = native.psltscale === 0 ? 0 : 1;
  d.layers = new Map((native.layers || []).filter((L) => L?.name != null).map((L) => [L.name, { off: false, frozen: false, locked: false, ...L }]));
  if (!d.layers.has('0')) d.addLayer('0', '#ffffff');
  d.blocks = new Map((native.blocks || []).filter((b) => b?.name).map((b) => [b.name, b]));
  d.textStyles = new Map((native.textStyles || []).filter((s) => s?.name).map((s) => [String(s.name).toUpperCase(), s]));
  if (!d.textStyles.size) d.textStyles = parseStyles([]);
  for (const lt of native.ltypes || []) if (lt?.key) d.ltypes.set(lt.key, lt.def);
  d.grid = null;
  for (const e of native.entities || []) if (isObj(e)) d._insert(clone(e));
  d.reindex();
  return d;
}

/** .vcad / sürüm verisindeki pano projesi */
export function panelsOfNative(native) {
  if (native?.panels?.list?.length) return native.panels;
  if (native?.panel) return { list: [native.panel], cur: 0 };
  return null;
}
