// Yol aydınlatması modeli: en kesit (şeritler, refüj, kaldırım…) ve armatür düzeni (tek taraflı, karşılıklı, kaydırılmış,
// refüjde çift konsol, serbest sıra). DOM kullanmaz; doğrudan `node --test` ile sınanır (tests/road-model.test.js).
// Ayrıntı: docs/features/road-model.md
//
// Koordinat çerçevesi (metre):
//   x  yol ekseni boyunca (boyuna), y  yolun enine (en kesit), z  yukarı; yol yüzeyi z = 0.
//   En kesit y = 0'dan başlar ve şeritler (strip) art arda dizilir: ilk şeridin alt kenarı y = 0.
//   A kenarı: ilk taşıt yolunun alt (küçük y) bordürü; B kenarı: son taşıt yolunun üst (büyük y) bordürü.
// Armatür duruşu src/light/illum.js çerçevesine çevrilir (prepareScene ile hazırlanır):
//   yerel +X = C0, +Y = C90, γ = 0 nadir. Yol armatüründe C0 yol boyunca, C90 yolun içine doğrudur:
//   +y'ye bakan sıra rotZ = 0, −y'ye bakan sıra rotZ = π. Uygulama eğimi (ışık eksenini yolun içine doğru kaldıran,
//   yol eksenine paralel eksen çevresinde dönüş) illum.js'te `roll`'dur (roll > 0: eksen C90 yönüne kalkar).
// Sarkma (overhang): armatürün fotometrik merkezi ile en yakın taşıt yolu kenarı (bordür) arasındaki yatay uzaklık,
//   yolun içine doğru pozitif; bordürün gerisindeki armatürde negatif.
// Kaynaklar: EN 13201-3:2015 / prEN 13201-3:2026 §6.2–6.4 (yol ve armatür düzeni tanımları), TEDAŞ Yol Aydınlatması
// Usul ve Esaslar 2022 md. 12 ve Ek-2 (direk/konsol geometrisi). Standart ve şartname metni kopyalanmamıştır; tanımlar
// ilk ilkelerden kurulmuştur. Çoğaltma için varsayılan önce/sonra sayıları DOĞRULANMALI (bkz. docs/features/road-model.md).

import { N_, t } from '../i18n.js';
import { prepareScene, localAngles } from '../light/illum.js';

const D2R = Math.PI / 180;

/** Model biçim kimliği (`.vcad` içinde saklanır) */
export const ROAD_SCHEMA = 'vcroad/1';
/** Hedef standart baskısı (§6 K-Y3: ikisi birden, sürüm alanıyla) */
export const EDITIONS = Object.freeze(['2015', 'prEN2026']);
/** En kesit şerit türleri */
export const STRIP_KINDS = Object.freeze(['carriageway', 'median', 'footway', 'cycleway', 'verge', 'shoulder']);
/** Armatür düzenleri */
export const ARRANGEMENTS = Object.freeze(['single', 'opposite', 'staggered', 'median-twin', 'median-twin-opposite', 'custom']);
/** Düzen adları (arayüz/rapor için işaretli; çeviri çağıran tarafta t()/tOut() ile yapılır) */
export const ARRANGEMENT_LABELS = Object.freeze({
  single: N_('Tek taraflı'),
  opposite: N_('Karşılıklı'),
  staggered: N_('Kaydırılmış (zikzak)'),
  'median-twin': N_('Refüjde çift konsol'),
  'median-twin-opposite': N_('Refüjde çift konsol + karşılıklı'),
  custom: N_('Serbest sıralar'),
});
/** Şerit türü adları */
export const STRIP_LABELS = Object.freeze({
  carriageway: N_('Taşıt yolu'),
  median: N_('Refüj'),
  footway: N_('Kaldırım'),
  cycleway: N_('Bisiklet yolu'),
  verge: N_('Yeşil alan'),
  shoulder: N_('Banket'),
});

/**
 * Geometri bilinmediğinde (yalnız replicateIndices() çağrısı) kullanılan yedek çoğaltma sayıları.
 * Yol yerleşiminde (layoutRoad) `replicate` boşsa sayılar geometriden türetilir: hesap alanının her noktasından
 * 5·H uzaklığa kadar olan armatürler sayılır (bkz. autoReplicate). EN 13201-3'te bölge tanımı baskıya göre değişebilir;
 * çağıran taraf (road-luminance) gerekirse `replicate` ile açıkça verir.
 */
export const DEFAULT_REPLICATE = Object.freeze({ before: 3, after: 3 });
/** Hesap alanından itibaren hesaba katılan armatür bölgesi, H'nin katı olarak */
export const REPLICATE_REACH_H = 5;
/** Parıltıda gözlemcinin baktığı yöndeki bölge: r-tablosunun son satırı tanγ = 12 (rtable.js CIE_TANG); karşıdan parlayan armatürler 5·H'de kesilmez */
export const LUMINANCE_REACH_H = 12;

/**
 * Girdi sınırları. `.vcad` dosyası güvenilmeyen girdidir; aşırı değerler bellek tüketimini ya da bozuk yerleşimi önlemek
 * için reddedilir.
 */
export const LIMITS = Object.freeze({
  strips: 50,        // en kesitteki şerit sayısı
  lanes: 20,         // taşıt yolu başına trafik şeridi
  stripWidth: 200,   // m
  H: 100,            // m
  overhang: 100,     // |m|
  spacingMin: 0.5,   // m
  spacingMax: 1000,  // m
  rows: 50,          // serbest düzende sıra sayısı
  phase: 10,         // |S kesri|
  x0: 1e6,           // |m|
});

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const clone = (o) => JSON.parse(JSON.stringify(o));
const err = (msgId, params = {}, path = '') => ({ msgId, params, path, message: t(msgId, params) });

/** Varsayılan yol: 7 m iki şeritli taşıt yolu, tek taraflı düzen, H = 10 m, S = 35 m */
export function defaultRoad() {
  return {
    schema: ROAD_SCHEMA,
    edition: '2015',
    name: '',
    profile: [{ kind: 'carriageway', width: 7, lanes: 2 }],
    arrangement: { type: 'single', side: 'A' },
    geometry: { H: 10, overhang: 1, tilt: 0, spacing: 35, x0: 0 },
    replicate: {}, // boş: sayılar geometriden türetilir (autoReplicate)
    typeId: null,
  };
}

// ------------------------------------------------------------------ doğrulama ve normalleştirme

/**
 * Modeli doğrular. Hata ve uyarılar ileti kimliği (msgId, Türkçe kaynak metin) + params taşır.
 * @returns {{ok:boolean, errors:object[], warnings:object[]}}
 */
export function validateRoad(road) {
  const errors = [], warnings = [];
  if (!road || typeof road !== 'object') return { ok: false, errors: [err(N_('Yol modeli bir nesne olmalı'))], warnings };
  if (road.schema != null && road.schema !== ROAD_SCHEMA) errors.push(err(N_('Desteklenmeyen yol modeli sürümü: {v}'), { v: String(road.schema) }, 'schema'));
  if (road.edition != null && !EDITIONS.includes(road.edition)) errors.push(err(N_('Bilinmeyen standart baskısı: {v}'), { v: String(road.edition) }, 'edition'));
  if (road.typeId != null && typeof road.typeId !== 'string') errors.push(err(N_('Armatür tipi kimliği metin olmalı'), {}, 'typeId'));
  const P = road.profile;
  if (!Array.isArray(P) || !P.length) errors.push(err(N_('En kesitte en az bir şerit olmalı'), {}, 'profile'));
  else if (P.length > LIMITS.strips) errors.push(err(N_('En kesitte en fazla {max} şerit olabilir'), { max: LIMITS.strips }, 'profile'));
  else {
    P.forEach((s, i) => {
      const n = i + 1;
      if (!s || !STRIP_KINDS.includes(s.kind)) errors.push(err(N_('{n}. şeridin türü geçersiz: {v}'), { n, v: String(s?.kind) }, `profile.${i}.kind`));
      if (!fin(s?.width) || s.width <= 0) errors.push(err(N_('{n}. şeridin genişliği pozitif olmalı'), { n }, `profile.${i}.width`));
      else if (s.width > LIMITS.stripWidth) errors.push(err(N_('{n}. şeridin genişliği en fazla {max} m olabilir'), { n, max: LIMITS.stripWidth }, `profile.${i}.width`));
      if (s?.kind === 'carriageway' && s.lanes != null && !(Number.isInteger(s.lanes) && s.lanes >= 1 && s.lanes <= LIMITS.lanes)) {
        errors.push(err(N_('{n}. şeridin trafik şeridi sayısı 1–{max} arasında tam sayı olmalı'), { n, max: LIMITS.lanes }, `profile.${i}.lanes`));
      }
    });
    if (!P.some((s) => s?.kind === 'carriageway')) errors.push(err(N_('En kesitte en az bir taşıt yolu olmalı'), {}, 'profile'));
  }
  const A = road.arrangement || {};
  if (!ARRANGEMENTS.includes(A.type)) errors.push(err(N_('Bilinmeyen armatür düzeni: {v}'), { v: String(A.type) }, 'arrangement.type'));
  if (A.type === 'single' && A.side != null && A.side !== 'A' && A.side !== 'B') errors.push(err(N_('Tek taraflı düzende taraf A veya B olmalı'), {}, 'arrangement.side'));
  if ((A.type === 'median-twin' || A.type === 'median-twin-opposite') && Array.isArray(P)) {
    const meds = medianIndices(P);
    const k = A.median ?? 0;
    if (!meds.length) errors.push(err(N_('Refüj düzeni için en kesitte refüj olmalı'), {}, 'arrangement.type'));
    else if (!Number.isInteger(k) || k < 0 || k >= meds.length) errors.push(err(N_('Refüj sırası geçersiz: {v}'), { v: String(k) }, 'arrangement.median'));
    else if (P.length <= LIMITS.strips) {
      const m = meds[k];
      if (!hasCarriageway(P, 0, m) || !hasCarriageway(P, m + 1, P.length)) {
        errors.push(err(N_('Refüjün iki yanında taşıt yolu olmalı'), {}, 'arrangement.median'));
      }
    }
  }
  if (A.type === 'custom') {
    if (!Array.isArray(A.rows) || !A.rows.length) errors.push(err(N_('Serbest düzende en az bir sıra olmalı'), {}, 'arrangement.rows'));
    else if (A.rows.length > LIMITS.rows) errors.push(err(N_('Serbest düzende en fazla {max} sıra olabilir'), { max: LIMITS.rows }, 'arrangement.rows'));
    else A.rows.forEach((r, i) => validateRow(r, i, errors, warnings));
  }
  const G = road.geometry || {};
  checkGeom(G, '', errors);
  if (!fin(G.spacing) || G.spacing <= 0) errors.push(err(N_('Direk aralığı S pozitif olmalı'), {}, 'geometry.spacing'));
  else if (G.spacing < LIMITS.spacingMin || G.spacing > LIMITS.spacingMax) {
    errors.push(err(N_('Direk aralığı S {min}–{max} m arasında olmalı'), { min: LIMITS.spacingMin, max: LIMITS.spacingMax }, 'geometry.spacing'));
  }
  if (G.x0 != null && (!fin(G.x0) || Math.abs(G.x0) > LIMITS.x0)) errors.push(err(N_('İlk armatür konumu sayı olmalı'), {}, 'geometry.x0'));
  const R = road.replicate;
  if (R != null) {
    const okInt = (v) => v == null || (Number.isInteger(v) && v >= 0 && v <= 1000);
    if (R.count != null && !(Number.isInteger(R.count) && R.count >= 1 && R.count <= 2000)) errors.push(err(N_('Sıra başına armatür sayısı 1–2000 arasında tam sayı olmalı'), {}, 'replicate.count'));
    if (!okInt(R.before) || !okInt(R.after)) errors.push(err(N_('Çoğaltma sayıları 0–1000 arasında tam sayı olmalı'), {}, 'replicate'));
  }
  if (!errors.length) {
    // uyarılar: armatür taşıt yolunun dışına/karşı kenarın ötesine düşüyor mu
    const cs = crossSection(P);
    const rows = arrangementRows(road, cs);
    for (const row of rows) {
      if (row.y < cs.y0 - 1e-9 || row.y > cs.y1 + 1e-9) warnings.push(err(N_('{row} sırasındaki armatür en kesitin dışında (y = {y} m)'), { row: row.id, y: +row.y.toFixed(3) }, 'geometry.overhang'));
      else if (row.overhang > row.cwWidth + 1e-9) warnings.push(err(N_('{row} sırasında sarkma taşıt yolu genişliğini aşıyor'), { row: row.id }, 'geometry.overhang'));
    }
    // açık verilen önce/sonra sayıları 5H bölgesini kapsıyor mu
    if (R && !Number.isInteger(R.count) && (R.before != null || R.after != null)) {
      const need = autoReplicate(rows, G.spacing);
      if ((R.before != null && R.before < need.before - 1) || (R.after != null && R.after < need.after - 1)) {
        warnings.push(err(N_('Çoğaltma, hesap alanından 5H uzaklığa kadar olan armatürleri kapsamıyor (önce {before}, sonra {after} gerekli)'),
          { before: need.before, after: need.after }, 'replicate'));
      }
    }
  }
  return { ok: !errors.length, errors, warnings };
}
function checkGeom(G, path, errors) {
  const needH = !path || G.H != null; // satır düzeyinde H isteğe bağlıdır (yol geometrisinden alınır)
  if (needH && (!fin(G.H) || G.H <= 0)) errors.push(err(N_('Montaj yüksekliği H pozitif olmalı'), {}, path + 'geometry.H'));
  else if (G.H != null && G.H > LIMITS.H) errors.push(err(N_('Montaj yüksekliği H en fazla {max} m olabilir'), { max: LIMITS.H }, path + 'geometry.H'));
  if (G.overhang != null && !fin(G.overhang)) errors.push(err(N_('Sarkma sayı olmalı'), {}, path + 'geometry.overhang'));
  else if (G.overhang != null && Math.abs(G.overhang) > LIMITS.overhang) errors.push(err(N_('Sarkma en fazla ±{max} m olabilir'), { max: LIMITS.overhang }, path + 'geometry.overhang'));
  if (G.tilt != null && (!fin(G.tilt) || G.tilt < 0 || G.tilt >= 90)) errors.push(err(N_('Eğim 0° ile 90° arasında olmalı'), {}, path + 'geometry.tilt'));
}
function validateRow(r, i, errors, warnings) {
  const p = `arrangement.rows.${i}.`;
  if (!r || typeof r !== 'object') { errors.push(err(N_('{n}. sıra geçersiz'), { n: i + 1 }, p)); return; }
  if (r.facing !== 1 && r.facing !== -1) errors.push(err(N_('{n}. sıranın bakış yönü +1 veya −1 olmalı'), { n: i + 1 }, p + 'facing'));
  if (r.y != null && !fin(r.y)) errors.push(err(N_('{n}. sıranın y konumu sayı olmalı'), { n: i + 1 }, p + 'y'));
  if (r.y == null && r.ref !== 'A' && r.ref !== 'B') errors.push(err(N_('{n}. sırada y konumu ya da A/B kenarı verilmeli'), { n: i + 1 }, p + 'ref'));
  if (r.phase != null && (!fin(r.phase) || Math.abs(r.phase) > LIMITS.phase)) errors.push(err(N_('{n}. sıranın faz kayması sayı olmalı'), { n: i + 1 }, p + 'phase'));
  if (r.y != null && r.overhang != null) warnings.push(err(N_('{n}. sırada y konumu verildiği için sarkma yok sayıldı'), { n: i + 1 }, p + 'overhang'));
  const g = {};
  for (const k of ['H', 'overhang', 'tilt']) if (r[k] != null) g[k] = r[k];
  checkGeom(g, p, errors);
}
const medianIndices = (P) => P.map((s, i) => (s?.kind === 'median' ? i : -1)).filter((i) => i >= 0);
const hasCarriageway = (P, a, b) => P.slice(a, b).some((s) => s?.kind === 'carriageway');

/**
 * Eksik alanları varsayılanla doldurur, sayıları ve dizileri temizler; geçersizse ileti kimlikli hata fırlatır.
 * `.vcad` gidiş-dönüşünde aynı nesneyi verir (normalizeRoad(normalizeRoad(x)) ≡ normalizeRoad(x)).
 */
export function normalizeRoad(json) {
  const d = defaultRoad();
  const src = json && typeof json === 'object' ? json : {};
  const road = {
    schema: ROAD_SCHEMA,
    edition: src.edition ?? d.edition,
    name: typeof src.name === 'string' ? src.name : '',
    profile: Array.isArray(src.profile) ? src.profile.map((s) => {
      const o = { kind: s?.kind, width: num(s?.width) };
      if (s?.kind === 'carriageway') o.lanes = s.lanes == null ? 1 : num(s.lanes);
      if (typeof s?.name === 'string' && s.name) o.name = s.name;
      return o;
    }) : d.profile,
    arrangement: pick({ ...d.arrangement, ...obj(src.arrangement) }, ARRANGEMENT_KEYS),
    geometry: pick({ ...d.geometry, ...obj(src.geometry) }, GEOMETRY_KEYS),
    replicate: src.replicate && typeof src.replicate === 'object' ? pick(src.replicate, REPLICATE_KEYS) : { ...d.replicate },
    typeId: src.typeId ?? null,
  };
  if (src.schema != null) road.schema = src.schema;
  const A = road.arrangement;
  if (A.type !== 'single') delete A.side;
  if (A.type !== 'median-twin' && A.type !== 'median-twin-opposite') delete A.median;
  if (A.type !== 'custom') delete A.rows;
  else if (Array.isArray(A.rows)) A.rows = A.rows.map((r) => (r && typeof r === 'object' ? pick(r, ROW_KEYS) : r));
  for (const k of ['H', 'overhang', 'tilt', 'spacing', 'x0']) road.geometry[k] = num(road.geometry[k]);
  const v = validateRoad(road);
  if (!v.ok) {
    const e = v.errors[0];
    throw Object.assign(new Error(e.message), { msgId: e.msgId, params: e.params, errors: v.errors });
  }
  return clone(road);
}
const num = (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v.replace(',', '.')) : v);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
/** Yalnız bilinen anahtarları (undefined olmayan) bırakır; `.vcad`a yabancı veri yazılmaz */
const pick = (o, keys) => { const r = {}; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; };
const ARRANGEMENT_KEYS = ['type', 'side', 'median', 'rows'];
const GEOMETRY_KEYS = ['H', 'overhang', 'tilt', 'spacing', 'x0'];
const REPLICATE_KEYS = ['count', 'before', 'after'];
const ROW_KEYS = ['id', 'y', 'ref', 'facing', 'phase', 'H', 'overhang', 'tilt'];

// ------------------------------------------------------------------ en kesit

/**
 * En kesit geometrisi: şeritlerin y aralıkları, trafik şeritleri ve bordür çizgileri.
 * @param {{kind:string, width:number, lanes?:number, name?:string}[]} profile
 * @returns {{y0:number, y1:number, width:number, strips:object[], carriageways:number[], medians:number[], kerbA:number, kerbB:number}}
 */
export function crossSection(profile) {
  let y = 0;
  const strips = profile.map((s, index) => {
    const o = { index, kind: s.kind, name: s.name || '', width: s.width, y0: y, y1: y + s.width, yc: y + s.width / 2 };
    if (s.kind === 'carriageway') {
      const n = s.lanes ?? 1, w = s.width / n;
      o.lanes = Array.from({ length: n }, (_, k) => ({ index: k, y0: y + k * w, y1: y + (k + 1) * w, yc: y + (k + 0.5) * w, width: w }));
    }
    y += s.width;
    return o;
  });
  const carriageways = strips.filter((s) => s.kind === 'carriageway').map((s) => s.index);
  const medians = strips.filter((s) => s.kind === 'median').map((s) => s.index);
  return {
    y0: 0, y1: y, width: y, strips, carriageways, medians,
    kerbA: carriageways.length ? strips[carriageways[0]].y0 : 0,
    kerbB: carriageways.length ? strips[carriageways[carriageways.length - 1]].y1 : y,
  };
}

/** y konumundaki şeridi döndürür (kenarda düşük indeksli şerit; dışarıda null) */
export function stripAt(cs, y) {
  for (const s of cs.strips) if (y >= s.y0 - 1e-12 && y <= s.y1 + 1e-12) return s;
  return null;
}

// ------------------------------------------------------------------ direk / konsol geometrisi (TEDAŞ Ek-2 parametreleri)

/**
 * Direk ve konsoldan montaj geometrisi. Konsol direk tepesinden yukarı doğru `armAngle` açısıyla çıkar; armatür konsol
 * ucuna konsolla aynı eksende takılır (eğim = konsol açısı + ek eğim). Bu bağlantı varsayımdır; üreticinin bağlantı
 * parçası farklıysa `extraTilt` ile düzeltilir. Parametre adları TEDAŞ Ek-2 çizimine karşılık gelir (DOĞRULANMALI).
 * @param {{poleH:number, arm?:number, armAngle?:number, setback?:number, extraTilt?:number}} p  metre, derece
 *   poleH: direk boyu (yol yüzeyinden), arm: konsol boyu, armAngle: konsolun yatayla açısı, setback: direk ekseninin
 *   bordürün gerisindeki uzaklığı.
 * @returns {{H:number, overhang:number, tilt:number}}
 */
export function poleGeometry({ poleH, arm = 0, armAngle = 0, setback = 0, extraTilt = 0 }) {
  const a = armAngle * D2R;
  return { H: poleH + arm * Math.sin(a), overhang: arm * Math.cos(a) - setback, tilt: armAngle + extraTilt };
}

// ------------------------------------------------------------------ düzen

/**
 * Düzenin armatür sıraları. Her sıra: {id, ref, y, facing (+1: +y'ye bakar), phase (S kesri), H, tilt, overhang, cwWidth}.
 * @param {object} road  normalleştirilmiş model  @param {object} [cs]  crossSection(road.profile)
 */
export function arrangementRows(road, cs = crossSection(road.profile)) {
  const G = road.geometry, A = road.arrangement;
  const base = { H: G.H, tilt: G.tilt || 0, overhang: G.overhang || 0 };
  const cwA = cs.strips[cs.carriageways[0]], cwB = cs.strips[cs.carriageways[cs.carriageways.length - 1]];
  const rowA = (g = base, phase = 0, id = 'A') => ({ id, ref: 'A', y: cs.kerbA + g.overhang, facing: 1, phase, ...g, cwWidth: cwA.width });
  const rowB = (g = base, phase = 0, id = 'B') => ({ id, ref: 'B', y: cs.kerbB - g.overhang, facing: -1, phase, ...g, cwWidth: cwB.width });
  const medianRows = () => {
    // sarkma refüjün değil, iki yandaki taşıt yollarının bordüründen ölçülür (aradaki yeşil alan/banket de olabilir)
    const m = cs.strips[cs.medians[A.median ?? 0]];
    const lo = nearestCarriageway(cs, m.index, -1), hi = nearestCarriageway(cs, m.index, 1);
    return [
      { id: 'M-', ref: 'median', y: lo.y1 - base.overhang, facing: -1, phase: 0, ...base, cwWidth: lo.width },
      { id: 'M+', ref: 'median', y: hi.y0 + base.overhang, facing: 1, phase: 0, ...base, cwWidth: hi.width },
    ];
  };
  switch (A.type) {
    case 'single': return [A.side === 'B' ? rowB() : rowA()];
    case 'opposite': return [rowA(), rowB()];
    case 'staggered': return [rowA(), rowB(base, 0.5)];
    case 'median-twin': return medianRows();
    case 'median-twin-opposite': return [...medianRows(), rowA(), rowB()];
    case 'custom': return A.rows.map((r, i) => {
      const g = { H: r.H ?? base.H, tilt: r.tilt ?? base.tilt, overhang: r.overhang ?? base.overhang };
      const id = r.id != null ? String(r.id) : `R${i + 1}`;
      if (r.y != null) {
        const cw = facingCarriageway(cs, r.y, r.facing);
        const kerb = r.facing > 0 ? cw.y0 : cw.y1;
        return { id, ref: 'y', y: r.y, facing: r.facing, phase: r.phase || 0, ...g, overhang: (r.y - kerb) * r.facing, cwWidth: cw.width };
      }
      const row = r.ref === 'B' ? rowB(g, r.phase || 0, id) : rowA(g, r.phase || 0, id);
      row.facing = r.facing;
      return row;
    });
    default: return [];
  }
}
function nearestCarriageway(cs, i, dir) {
  for (let k = i + dir; k >= 0 && k < cs.strips.length; k += dir) if (cs.strips[k].kind === 'carriageway') return cs.strips[k];
  return null;
}
/**
 * Mutlak y'deki, `facing` yönüne bakan armatürün ışıttığı taşıt yolu: +1 için üst kenarı y'nin ötesinde olan ilk taşıt
 * yolu (bordür y0), −1 için alt kenarı y'nin berisinde olan son taşıt yolu (bordür y1). O yönde yoksa en yakını.
 */
function facingCarriageway(cs, y, facing) {
  const list = cs.carriageways.map((k) => cs.strips[k]);
  const hit = facing > 0 ? list.find((s) => s.y1 > y + 1e-12) : [...list].reverse().find((s) => s.y0 < y - 1e-12);
  return hit || nearestCarriagewayAt(cs, y);
}
function nearestCarriagewayAt(cs, y) {
  let best = null, bd = Infinity;
  for (const k of cs.carriageways) {
    const s = cs.strips[k];
    const d = y < s.y0 ? s.y0 - y : y > s.y1 ? y - s.y1 : 0;
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

/**
 * Geometriden çoğaltma sayıları: hesap alanı (x0 … x0+S) her noktasından 5·H uzaklığa kadar olan armatürler
 * sayılır (H sıraların en büyüğü). x = x0 + (i + faz)·S olduğundan
 *   before = ⌈5H/S + maxFaz⌉ + 1,  after = ⌈1 + 5H/S − minFaz⌉ + 1   (+1 güvenlik payı; 0–1000 ile sınırlı).
 * @param {{H:number, phase?:number}[]} rows  @param {number} S  @param {number} [reachH]  bölge, H'nin katı (parıltıda bakış yönünde LUMINANCE_REACH_H)
 */
export function autoReplicate(rows, S, reachH = REPLICATE_REACH_H) {
  const H = Math.max(0, ...rows.map((r) => r.H || 0));
  const ph = rows.map((r) => r.phase || 0);
  const reach = (reachH * H) / S;
  const clamp = (v) => Math.min(1000, Math.max(0, v));
  return {
    before: clamp(Math.ceil(reach + Math.max(0, ...ph) - 1e-9) + 1),
    after: clamp(Math.ceil(1 + reach - Math.min(0, ...ph) - 1e-9) + 1),
  };
}

/** Modeldeki `replicate` ile otomatik sayıları birleştirir: verilmeyen before/after geometriden türetilir */
export function resolveReplicate(rep, rows, S) {
  if (rep && Number.isInteger(rep.count)) return { count: rep.count };
  const auto = autoReplicate(rows, S);
  return { before: rep?.before ?? auto.before, after: rep?.after ?? auto.after };
}

/** Sıra başına çoğaltma indeksleri: {count} → 0…count−1; aksi halde −before…after (eksik sayı: DEFAULT_REPLICATE) */
export function replicateIndices(rep = DEFAULT_REPLICATE) {
  if (rep && Number.isInteger(rep.count)) return Array.from({ length: rep.count }, (_, i) => i);
  const b = rep?.before ?? DEFAULT_REPLICATE.before, a = rep?.after ?? DEFAULT_REPLICATE.after;
  return Array.from({ length: a + b + 1 }, (_, k) => k - b);
}

/**
 * Armatür yerleşimi: her sıra için x = x0 + (i + phase)·S, y = sıra konumu, z = H. Duruş illum.js çerçevesinde (radyan).
 * Hesap alanı aynı sıradaki iki ardışık armatür arasıdır: x0 … x0 + S (EN 13201-3 tanımı). `fields` her taşıt yolu
 * için ayrı alandır (hesap ızgarası bunlarla kurulur); `field` yalnız kerbA … kerbB zarfıdır ve çift taşıt yolunda
 * refüjü de içerir.
 * @param {object} road  ham ya da normalleştirilmiş model
 * @returns {{road:object, cs:object, rows:object[], replicate:object, luminaires:object[],
 *   field:{x0:number, x1:number, y0:number, y1:number}, fields:{x0:number, x1:number, y0:number, y1:number, index:number}[], warnings:object[]}}
 */
export function layoutRoad(road) {
  const r = normalizeRoad(road);
  const { warnings } = validateRoad(r);
  const cs = crossSection(r.profile);
  const rows = arrangementRows(r, cs);
  const S = r.geometry.spacing, x0 = r.geometry.x0 || 0;
  const replicate = resolveReplicate(r.replicate, rows, S);
  const idx = replicateIndices(replicate);
  const luminaires = [];
  for (const row of rows) {
    for (const i of idx) {
      luminaires.push({
        id: `${row.id}:${i}`, row: row.id, i,
        x: x0 + (i + row.phase) * S, y: row.y, z: row.H,
        rotZ: row.facing > 0 ? 0 : Math.PI, tilt: 0, roll: (row.tilt || 0) * D2R,
        facing: row.facing, typeId: r.typeId ?? null,
      });
    }
  }
  const fields = cs.carriageways.map((k) => ({ x0, x1: x0 + S, y0: cs.strips[k].y0, y1: cs.strips[k].y1, index: k }));
  return { road: r, cs, rows, replicate, luminaires, field: { x0, x1: x0 + S, y0: cs.kerbA, y1: cs.kerbB }, fields, warnings };
}

/** Yerleşimi illum.js armatür örneklerine çevirir ({x,y,z,rotZ,tilt,roll,typeId}) */
export function toInstances(layout, typeId = undefined) {
  return layout.luminaires.map((l) => ({ x: l.x, y: l.y, z: l.z, rotZ: l.rotZ, tilt: l.tilt, roll: l.roll, typeId: typeId ?? l.typeId, roadId: l.id }));
}

/**
 * Yol sahnesini hesaba hazırlar (illum.js prepareScene). types: Map | dizi | nesne (typeId → LuminaireType).
 * @returns {object[]} hazırlanmış örnekler (illuminanceAt / localAngles ile kullanılır)
 */
export function prepareRoadScene(road, types, { MF = 1, typeId } = {}) {
  const L = road?.luminaires ? road : layoutRoad(road);
  // tip belirtilmemişse ve tek tip varsa o kullanılır
  let tid = typeId ?? L.road?.typeId ?? undefined;
  if (tid == null) {
    const list = types instanceof Map ? [...types.keys()] : Array.isArray(types) ? types.map((x) => x.id) : Object.keys(types || {});
    if (list.length === 1) tid = list[0];
  }
  return prepareScene(toInstances(L, tid), types, { MF });
}

/**
 * Hazırlanmış armatürden noktaya bakışın fotometrik açıları (C [°], γ [°]) ve uzaklık.
 * @param {object} prep  prepareInstance çıktısı  @param {{x:number, y:number, z?:number}} p
 */
export function anglesTo(prep, p) {
  const vx = p.x - prep.x, vy = p.y - prep.y, vz = (p.z ?? 0) - prep.z;
  const { C, gamma } = localAngles(prep, vx, vy, vz);
  return { C, gamma, d: Math.hypot(vx, vy, vz) };
}

/** Işık ekseninin (eğimli armatürde) yol yüzeyini kestiği nokta; eksen yüzeye inmiyorsa null */
export function aimPoint(lum) {
  const a = lum.roll || 0;
  if (a >= Math.PI / 2) return null;
  return { x: lum.x, y: lum.y + lum.facing * lum.z * Math.tan(a), z: 0 };
}

/** Yol modeli özeti (rapor/arayüz için düz veri; metinler çağıran tarafta çevrilir) */
export function roadSummary(road) {
  const L = road?.luminaires ? road : layoutRoad(road);
  const r = L.road;
  return {
    edition: r.edition,
    arrangement: r.arrangement.type,
    width: L.cs.width,
    carriageways: L.cs.carriageways.map((k) => ({ width: L.cs.strips[k].width, lanes: L.cs.strips[k].lanes.length })),
    H: r.geometry.H, S: r.geometry.spacing, overhang: r.geometry.overhang, tilt: r.geometry.tilt,
    rows: L.rows.length, perRow: replicateIndices(L.replicate).length, luminaires: L.luminaires.length,
    SperH: r.geometry.spacing / r.geometry.H,
  };
}
