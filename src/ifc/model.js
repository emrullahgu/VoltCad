// IFC içe aktarma (Dalga 3, ifcin): anlamsal model (proje birimleri, katlar, mahaller, yapı elemanları, miktarlar), eleman
// üçgen ağları ve kat kesiti. Saf mantık (DOM yok); işçide (src/ifc/worker.js) çalışır, Node testlerinde doğrudan çağrılır.
// Belge: docs/features/ifcin.md
//
// Uzamsal yapı (IFC4 §5.4 IfcProductExtension; IFC2x3'te aynı ilişkiler):
//   IfcRelAggregates (RelatingObject 4, RelatedObjects 5): proje → saha → bina → kat → mahal; bileşik eleman → parçalar
//   IfcRelContainedInSpatialStructure (RelatedElements 4, RelatingStructure 5): eleman → kat (ya da mahal)
//   IfcRelVoidsElement (RelatingBuildingElement 4, RelatedOpeningElement 5): duvar → boşluk (IfcOpeningElement)
//   IfcRelDefinesByProperties (RelatedObjects 4, RelatingPropertyDefinition 5) → IfcElementQuantity (Quantities 5) →
//     IfcQuantityArea / Length / Volume (Name 0, Unit 2, değer 3)
// Birimler: IfcProject.UnitsInContext (8) → IfcUnitAssignment → IfcSIUnit (UnitType 1, Prefix 2, Name 3) ya da
// IfcConversionBasedUnit (UnitType 1, ConversionFactor 3 → IfcMeasureWithUnit). Uzunluk ölçeği geometriye, alan / hacim
// ölçeği miktarlara uygulanır.
//
// Kat kesiti: düzlem z = kat kotu + h (varsayılan 1 m) ile her elemanın kapalı ağı ayrı ayrı kesilir (src/geom/bvh.js
// intersectPlane, ortak BVH çekirdeği); sonuç eleman başına kapalı halkalardır. Boşluk elemanlarının kesitleri ana
// elemanla birlikte döner; 2B fark çizim tarafında (src/ifc/underlay.js) uygulanır.
import { parseStepSteps, isRef, num, str, enumOf } from './step.js';
import { createGeometry } from './geom.js';
import { buildBVH, intersectPlane, ringArea2D } from '../geom/bvh.js';
import { N_ } from '../i18n.js'; // işçide çalışır: etiketler yalnız işaretlenir, arayüz gösterirken t() ile çevirir
/** Ü7 fuzz: STEP değeri liste değilse (sayı, nesne, $) boş liste — bozuk tek örnek tüm içe aktarmayı TypeError ile düşürüyordu */
const arr = (v) => (Array.isArray(v) ? v : []);

/** Eleman kategorileri: çizim katmanı, 3B rengi, Türkçe etiket (ileti kimliği; gösterimde t(label)) */
export const CATEGORIES = Object.freeze({
  wall: { label: N_('Duvar'), layer: 'IFC-DUVAR', color: '#cfc8b8', aci: 8, cut: true },
  column: { label: N_('Kolon'), layer: 'IFC-KOLON', color: '#9aa4b0', aci: 9, cut: true },
  slab: { label: N_('Döşeme plağı'), layer: 'IFC-DOSEME', color: '#b8b8b8', aci: 253, cut: true },
  roof: { label: N_('Çatı'), layer: 'IFC-CATI', color: '#a0665a', aci: 22, cut: false },
  beam: { label: N_('Kiriş'), layer: 'IFC-KIRIS', color: '#8f9aa6', aci: 251, cut: false },
  door: { label: N_('Kapı'), layer: 'IFC-KAPI', color: '#a87b4f', aci: 32, cut: true },
  window: { label: N_('Pencere'), layer: 'IFC-PENCERE', color: '#8cc4e8', aci: 4, cut: true },
  stair: { label: N_('Merdiven / rampa'), layer: 'IFC-MERDIVEN', color: '#b5a48a', aci: 42, cut: true },
  railing: { label: N_('Korkuluk'), layer: 'IFC-KORKULUK', color: '#7a7a7a', aci: 250, cut: true },
  furniture: { label: N_('Mobilya / donatı'), layer: 'IFC-MOBILYA', color: '#c9a66b', aci: 40, cut: false },
  covering: { label: N_('Kaplama'), layer: 'IFC-KAPLAMA', color: '#d8d0c0', aci: 254, cut: false },
  other: { label: N_('Diğer'), layer: 'IFC-DIGER', color: '#b0b0b0', aci: 8, cut: true },
  space: { label: N_('Mahal'), layer: 'IFC-MAHAL', color: '#7fbf7f', aci: 3, cut: false },
  opening: { label: N_('Boşluk'), layer: null, color: null, aci: 0, cut: false },
});
const TYPE_CAT = [
  [/^IFCWALL|^IFCCURTAINWALL/, 'wall'], [/^IFCCOLUMN/, 'column'], [/^IFCSLAB|^IFCFOOTING|^IFCPILE/, 'slab'], [/^IFCROOF/, 'roof'],
  [/^IFCBEAM|^IFCMEMBER/, 'beam'], [/^IFCDOOR/, 'door'], [/^IFCWINDOW/, 'window'], [/^IFCSTAIR|^IFCRAMP/, 'stair'], [/^IFCRAILING/, 'railing'],
  [/^IFCFURNISHING|^IFCFURNITURE|^IFCSYSTEMFURNITURE/, 'furniture'], [/^IFCCOVERING/, 'covering'], [/^IFCOPENINGELEMENT|^IFCOPENINGSTANDARDCASE|^IFCVOIDINGFEATURE/, 'opening'],
  [/^IFCSPACE$/, 'space'],
];
export function categoryOf(type) { for (const [re, c] of TYPE_CAT) if (re.test(type)) return c; return 'other'; }

const SPATIAL = new Set(['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY', 'IFCSPACE', 'IFCSPATIALZONE', 'IFCZONE', 'IFCFACILITY', 'IFCFACILITYPART', 'IFCBRIDGE', 'IFCROAD', 'IFCRAILWAY', 'IFCEXTERNALSPATIALELEMENT']);
// bilinen eleman türleri (uzamsal yapıya bağlanmamış elemanları da yakalamak için)
const ELEMENT_TYPES = ['IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCWALLELEMENTEDCASE', 'IFCCURTAINWALL', 'IFCCOLUMN', 'IFCCOLUMNSTANDARDCASE', 'IFCBEAM', 'IFCBEAMSTANDARDCASE',
  'IFCSLAB', 'IFCSLABSTANDARDCASE', 'IFCSLABELEMENTEDCASE', 'IFCROOF', 'IFCDOOR', 'IFCDOORSTANDARDCASE', 'IFCWINDOW', 'IFCWINDOWSTANDARDCASE', 'IFCSTAIR', 'IFCSTAIRFLIGHT',
  'IFCRAMP', 'IFCRAMPFLIGHT', 'IFCRAILING', 'IFCMEMBER', 'IFCMEMBERSTANDARDCASE', 'IFCPLATE', 'IFCPLATESTANDARDCASE', 'IFCCOVERING', 'IFCFOOTING', 'IFCPILE',
  'IFCBUILDINGELEMENTPROXY', 'IFCFURNISHINGELEMENT', 'IFCFURNITURE', 'IFCOPENINGELEMENT', 'IFCOPENINGSTANDARDCASE'];

const SI_PREFIX = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 1e1, DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9, PICO: 1e-12 };

/** Proje birimleri → {length (m), area (m²), volume (m³), angle (rad), lengthName} */
export function unitsOf(M) {
  const U = { length: 1, area: 1, volume: 1, angle: 1, lengthName: 'METRE', found: false };
  const proj = M.byType('IFCPROJECT')[0];
  const pe = proj ? M.get(proj) : null;
  const ua = pe && isRef(pe.args[8]) ? M.get(pe.args[8].ref) : null;
  const factor = (u, depth = 0) => {
    if (!u || depth > 4) return { f: 1, type: null };
    if (u.type === 'IFCSIUNIT') {
      const type = enumOf(u.args[1]);
      const pre = enumOf(u.args[2]);
      const name = enumOf(u.args[3]);
      const p = pre ? SI_PREFIX[pre] ?? 1 : 1;
      const pow = name === 'SQUARE_METRE' ? 2 : name === 'CUBIC_METRE' ? 3 : 1;
      return { f: p ** pow, type, name: `${pre ? pre + ' ' : ''}${name}` };
    }
    if (u.type === 'IFCCONVERSIONBASEDUNIT' || u.type === 'IFCCONVERSIONBASEDUNITWITHOFFSET') {
      const type = enumOf(u.args[1]);
      const mw = isRef(u.args[3]) ? M.get(u.args[3].ref) : null;
      const v = num(mw?.args?.[0], 1) ?? 1;
      const base = isRef(mw?.args?.[1]) ? factor(M.get(mw.args[1].ref), depth + 1).f : 1;
      return { f: v * base, type, name: str(u.args[2]) };
    }
    return { f: 1, type: null };
  };
  for (const r of arr(ua?.args?.[0])) {
    if (!isRef(r)) continue;
    const { f, type, name } = factor(M.get(r.ref));
    if (type === 'LENGTHUNIT') { U.length = f; U.lengthName = name || ''; U.found = true; }
    else if (type === 'AREAUNIT') U.area = f;
    else if (type === 'VOLUMEUNIT') U.volume = f;
    else if (type === 'PLANEANGLEUNIT') U.angle = f;
  }
  return U;
}

/** 2B dışbükey zarf (monoton zincir); giriş [[x,y]…], çıkış düz CCW [x0,y0,…] */
export function convexHull2(pts) {
  const P = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (P.length < 3) return P.flat();
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  return [...lo.slice(0, -1), ...hi.slice(0, -1)].flat();
}

/** Üçgen çorbasının sınır kutusu [minx, miny, minz, maxx, maxy, maxz] */
function bboxOf(t) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3) {
    const x = t[i], y = t[i + 1], z = t[i + 2];
    if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (z < b[2]) b[2] = z;
    if (x > b[3]) b[3] = x; if (y > b[4]) b[4] = y; if (z > b[5]) b[5] = z;
  }
  return b;
}

/**
 * Kapalı ağın yatay kesitinden ayak izi: z düzleminde (varsayılan yükseklik ortası) kesilir, en büyük kapalı halka dış
 * sınır, onun içindekiler delik sayılır. tris: mutlak metre (Float64Array / dizi).
 * @returns {{ring: number[], holes: number[][], zmin, zmax, height, open}|null}
 */
export function footprintFromMesh(tris, { z = null } = {}) {
  if (!tris || tris.length < 9) return null;
  const b = bboxOf(tris);
  const zc = z ?? (b[2] + b[5]) / 2;
  const B = buildBVH(tris instanceof Float64Array ? tris : Float64Array.from(tris));
  const r = intersectPlane(B, { normal: [0, 0, 1], constant: zc });
  const rings = r.polylines.filter((p) => p.closed && p.points.length >= 3).map((p) => { const f = []; for (const q of p.points) f.push(q[0], q[1]); return f; });
  if (!rings.length) return null;
  rings.sort((a, c) => Math.abs(ringArea2D(c)) - Math.abs(ringArea2D(a)));
  let ring = rings[0];
  if (ringArea2D(ring) < 0) ring = reverseFlat(ring);
  const holes = rings.slice(1).filter((h) => pointInFlat(ring, h[0], h[1])).map((h) => (ringArea2D(h) > 0 ? reverseFlat(h) : h));
  return { ring, holes, zmin: b[2], zmax: b[5], height: b[5] - b[2], open: r.open };
}
const reverseFlat = (f) => { const o = []; for (let i = f.length - 2; i >= 0; i -= 2) o.push(f[i], f[i + 1]); return o; };
function pointInFlat(r, x, y) {
  let c = false;
  for (let i = 0, n = r.length / 2, j = n - 1; i < n; j = i++) {
    const xi = r[2 * i], yi = r[2 * i + 1], xj = r[2 * j], yj = r[2 * j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const perimeterFlat = (r) => { let s = 0; for (let i = 0, n = r.length / 2; i < n; i++) { const j = (i + 1) % n; s += Math.hypot(r[2 * j] - r[2 * i], r[2 * j + 1] - r[2 * i + 1]); } return s; };

/**
 * IFC dosyasını yükler (adım adım; işçi ya da zaman dilimli satır içi sürücü). yield {phase, frac}; dönüş: işçi modeli W
 *   { M, units, origin [x,y,z] (m), elements: [{id, gid, type, cat, name, storey, bbox, tris: Float32Array (origin'e göre), n}],
 *     voids: Map(eleman sırası → boşluk sıraları), summary }
 * @param {string|ArrayBuffer|Uint8Array} input
 * @param {{name?: string, geometry?: Map<number, Float64Array>}} o geometry: dış motor (ör. web-ifc) üçgenleri, ifade kimliği →
 *   mutlak metre üçgen çorbası; verilen elemanlarda yerleşik değerlendirici atlanır
 */
export function* loadModelSteps(input, { name = '', geometry = null, arcSeg = 24 } = {}) {
  const M = yield* parseStepSteps(input);
  const schema = M.schema;
  if (!/^IFC/.test(schema)) throw new Error(`IFC şeması değil: ${schema || '(boş)'}`);
  const units = unitsOf(M);
  const G = createGeometry(M, { scale: units.length, angle: units.angle, arcSeg });
  const get = (r) => (isRef(r) ? M.get(r.ref) : null);
  const gidOf = (e) => str(e?.args?.[0]);

  // ---- ilişkiler
  const parent = new Map(); // nesne → üst (aggregates / nesting)
  const contained = new Map(); // eleman → uzamsal yapı
  const voids = new Map(); // ana eleman → boşluk[]
  const props = new Map(); // mahal → miktar kümesi[]
  const candidates = new Set();
  for (const rid of M.byType('IFCRELAGGREGATES').concat(M.byType('IFCRELNESTS'))) {
    const r = M.get(rid);
    const p = r?.args?.[4];
    for (const c of arr(r?.args?.[5])) if (isRef(c) && isRef(p)) { parent.set(c.ref, p.ref); candidates.add(c.ref); }
  }
  for (const rid of M.byType('IFCRELCONTAINEDINSPATIALSTRUCTURE')) {
    const r = M.get(rid);
    const s = r?.args?.[5];
    for (const c of arr(r?.args?.[4])) if (isRef(c) && isRef(s)) { contained.set(c.ref, s.ref); candidates.add(c.ref); }
  }
  for (const rid of M.byType('IFCRELVOIDSELEMENT')) {
    const r = M.get(rid);
    const h = r?.args?.[4], o = r?.args?.[5];
    if (isRef(h) && isRef(o)) { let a = voids.get(h.ref); if (!a) voids.set(h.ref, (a = [])); a.push(o.ref); candidates.add(o.ref); }
  }
  for (const rid of M.byType('IFCRELDEFINESBYPROPERTIES')) {
    const r = M.get(rid);
    const d = r?.args?.[5];
    if (!isRef(d) || M.typeOf(d.ref) !== 'IFCELEMENTQUANTITY') continue; // yalnız miktar kümeleri (mahal alanı / yüksekliği)
    for (const c of arr(r?.args?.[4])) if (isRef(c) && M.typeOf(c.ref) === 'IFCSPACE') { let a = props.get(c.ref); if (!a) props.set(c.ref, (a = [])); a.push(d.ref); }
  }
  for (const t of ELEMENT_TYPES) for (const id of M.byType(t)) candidates.add(id);
  yield { phase: 'rel', frac: 1 };

  // ---- katlar
  const storeyOf = (id) => {
    let cur = contained.get(id) ?? parent.get(id);
    for (let k = 0; k < 16 && cur != null; k++) {
      const t = M.typeOf(cur);
      if (t === 'IFCBUILDINGSTOREY') return cur;
      cur = contained.get(cur) ?? parent.get(cur);
    }
    return null;
  };
  const storeys = [];
  const storeyGid = new Map();
  for (const sid of M.byType('IFCBUILDINGSTOREY')) {
    const s = M.get(sid);
    const a = s.args;
    const elevAttr = num(a[9], null);
    const hasPl = isRef(a[5]);
    const pz = hasPl ? G.placement(a[5])[11] * units.length : null;
    const elevation = pz != null ? pz : (elevAttr ?? 0) * units.length;
    const gid = gidOf(s) || `#${sid}`;
    storeyGid.set(sid, gid);
    storeys.push({ gid, id: sid, name: str(a[2]) || `Kat ${storeys.length + 1}`, longName: str(a[7]), elevation, elevAttr: elevAttr != null ? elevAttr * units.length : null, nElements: 0, nSpaces: 0 });
  }
  storeys.sort((p, q) => p.elevation - q.elevation);

  // ---- miktarlar
  const quantities = (id) => {
    const q = {};
    for (const pd of props.get(id) || []) {
      const d = M.get(pd);
      if (d?.type !== 'IFCELEMENTQUANTITY') continue;
      for (const qr of arr(d.args[5])) {
        const x = get(qr);
        if (!x) continue;
        const nm = str(x.args[0]);
        const v = num(x.args[3], null);
        if (v == null || !nm) continue;
        const f = x.type === 'IFCQUANTITYAREA' ? units.area : x.type === 'IFCQUANTITYLENGTH' ? units.length : x.type === 'IFCQUANTITYVOLUME' ? units.volume : 1;
        if (!(nm in q)) q[nm] = v * f;
      }
    }
    return q;
  };

  // ---- elemanlar ve geometri
  let origin = null;
  const elements = [];
  const index = new Map(); // ifade kimliği → eleman sırası
  const spaces = [];
  const ids = [...candidates].sort((a, b) => a - b);
  for (const sid of M.byType('IFCSPACE')) if (!candidates.has(sid)) ids.push(sid);
  let noGeom = 0, tri = 0;
  const seen = new Set();
  let k = 0;
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (++k % 250 === 0) yield { phase: 'geom', frac: k / ids.length };
    const type = M.typeOf(id);
    if (!type || (SPATIAL.has(type) && type !== 'IFCSPACE')) continue;
    const e = M.get(id);
    const a = e.args;
    if (!(a.length >= 7 && isRef(a[6]))) { if (a.length >= 7 && type !== 'IFCSPACE' && !SPATIAL.has(type)) noGeom++; if (type !== 'IFCSPACE') continue; }
    const cat = categoryOf(type);
    const st = storeyOf(id);
    let tris = null;
    const ext = geometry?.get?.(id);
    if (ext && ext.length >= 9) tris = ext;
    else if (isRef(a[6])) { const r = G.productShape(a[6], a[5]); tris = r?.tris || null; }
    const rec = { id, gid: gidOf(e) || `#${id}`, type, cat, name: str(a[2]), storey: st != null ? storeyGid.get(st) || '' : '', bbox: null, tris: null, n: 0 };
    if (tris && tris.length >= 9) {
      if (!origin) origin = [Math.round(tris[0]), Math.round(tris[1]), Math.round(tris[2])];
      const f = new Float32Array(tris.length);
      for (let i = 0; i < tris.length; i += 3) { f[i] = tris[i] - origin[0]; f[i + 1] = tris[i + 1] - origin[1]; f[i + 2] = tris[i + 2] - origin[2]; }
      rec.tris = f; rec.n = tris.length / 9; rec.bbox = bboxOf(tris);
      if (cat !== 'opening' && cat !== 'space') tri += rec.n;
    } else if (type !== 'IFCSPACE') { noGeom++; continue; }
    if (type === 'IFCSPACE') {
      // ayak izi: tek düşey ekstrüzyon → profil; değilse ağın yükseklik ortasından kesit
      let fp = null, src = '';
      try { fp = isRef(a[6]) ? G.extrusionFootprint(a[6], a[5]) : null; if (fp) src = 'profile'; } catch { fp = null; }
      if (!fp && tris) { fp = footprintFromMesh(tris); if (fp) src = 'mesh'; }
      const q = quantities(id);
      const sp = {
        gid: rec.gid, id, name: str(a[2]), longName: str(a[7]), storey: rec.storey, q, src,
        ring: fp?.ring || null, holes: fp?.holes || [], zmin: fp?.zmin ?? rec.bbox?.[2] ?? null, zmax: fp?.zmax ?? rec.bbox?.[5] ?? null,
        height: fp?.height ?? (rec.bbox ? rec.bbox[5] - rec.bbox[2] : null), area: 0, perimeter: 0,
      };
      if (sp.ring) {
        if (ringArea2D(sp.ring) < 0) sp.ring = reverseFlat(sp.ring);
        let A = ringArea2D(sp.ring);
        for (const h of sp.holes) A -= Math.abs(ringArea2D(h));
        sp.area = A; sp.perimeter = perimeterFlat(sp.ring);
      }
      spaces.push(sp);
    }
    index.set(id, elements.length);
    elements.push(rec);
  }
  // boşluk eşlemesi (sıra no'larıyla)
  const voidIdx = new Map();
  for (const [h, os] of voids) {
    const hi = index.get(h);
    if (hi == null) continue;
    const list = os.map((o) => index.get(o)).filter((x) => x != null);
    if (list.length) voidIdx.set(hi, list);
  }
  for (const el of elements) {
    const s = storeys.find((x) => x.gid === el.storey);
    if (!s) continue;
    if (el.cat === 'space') s.nSpaces++; else if (el.cat !== 'opening') s.nElements++;
  }
  const W = { M, units, origin: origin || [0, 0, 0], elements, voids: voidIdx, storeys, spaces, name, schema, stats: G.stats, noGeom, triangles: tri };
  W.summary = summarize(W);
  M.clearCache();
  yield { phase: 'done', frac: 1 };
  return W;
}

/** Yüklenen modelin aktarılabilir özeti (üçgensiz) */
export function summarize(W) {
  const byCat = {};
  const bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const apertures = [];
  for (const el of W.elements) {
    if (el.cat !== 'opening' && el.cat !== 'space') byCat[el.cat] = (byCat[el.cat] || 0) + 1;
    if (el.bbox && el.cat !== 'opening') for (let a = 0; a < 3; a++) { bb[a] = Math.min(bb[a], el.bbox[a]); bb[a + 3] = Math.max(bb[a + 3], el.bbox[a + 3]); }
    if ((el.cat === 'door' || el.cat === 'window') && el.tris) {
      const pts = [];
      const step = Math.max(1, Math.floor(el.tris.length / 3 / 4000));
      for (let i = 0; i < el.tris.length; i += 3 * step) pts.push([el.tris[i] + W.origin[0], el.tris[i + 1] + W.origin[1]]);
      apertures.push({ gid: el.gid, cat: el.cat, type: el.type, name: el.name, storey: el.storey, hull: convexHull2(pts), zmin: el.bbox[2], zmax: el.bbox[5] });
    }
  }
  const M = W.M;
  const nameOf = (t) => { const id = M.byType(t)[0]; return id ? str(M.get(id).args[2]) : ''; };
  const obj = (m) => Object.fromEntries([...m].sort((a, b) => b[1] - a[1]));
  return {
    name: W.name, schema: W.schema, header: { name: M.header.name, app: M.header.app, timeStamp: M.header.timeStamp },
    project: nameOf('IFCPROJECT'), site: nameOf('IFCSITE'), building: nameOf('IFCBUILDING'),
    units: { length: W.units.length, area: W.units.area, angle: W.units.angle, lengthName: W.units.lengthName, found: W.units.found },
    origin: W.origin.slice(), bbox: bb[0] <= bb[3] ? bb : null,
    storeys: W.storeys.map(({ id, ...s }) => s),
    spaces: W.spaces.map(({ id, ...s }) => s),
    apertures,
    counts: { entities: M.count, elements: W.elements.filter((e) => e.cat !== 'opening' && e.cat !== 'space').length, spaces: W.spaces.length, openings: W.elements.filter((e) => e.cat === 'opening').length, triangles: W.triangles, byCat, noGeom: W.noGeom },
    stats: { items: W.stats.items, unsupported: obj(W.stats.unsupported), approx: obj(W.stats.approx), failed: W.stats.failed, ...(W.stats.truncated ? { truncated: W.stats.truncated } : {}) },
  };
}

/**
 * 3B gösterim ağları: kategori başına birleştirilmiş Float32Array (origin'e göre, metre). Boşluk ve mahaller hariç
 * (spaces: true ile mahaller ayrı grup).
 */
export function meshGroups(W, { spaces = false } = {}) {
  const acc = new Map();
  for (const el of W.elements) {
    if (!el.tris || el.cat === 'opening' || (el.cat === 'space' && !spaces)) continue;
    let g = acc.get(el.cat);
    if (!g) acc.set(el.cat, (g = { cat: el.cat, parts: [], n: 0 }));
    g.parts.push(el.tris); g.n += el.tris.length;
  }
  const out = [];
  for (const g of acc.values()) {
    const f = new Float32Array(g.n);
    let o = 0;
    for (const p of g.parts) { f.set(p, o); o += p.length; }
    out.push({ cat: g.cat, color: CATEGORIES[g.cat]?.color || '#b0b0b0', positions: f });
  }
  return out;
}

/**
 * Kat kesiti: z düzlemi (mutlak metre) ile kesilen elemanların kapalı halkaları.
 * @param {object} W loadModelSteps çıktısı
 * @param {{z: number, cats?: string[], storey?: string, onlyStorey?: boolean}} o onlyStorey: yalnız o kata bağlı elemanlar
 * @returns {{z, items: [{gid, type, cat, name, storey, rings: {pts: number[], closed: boolean}[], voids: number[][]}], counts, open}}
 *   (pts: düz [x0, y0, …] mutlak metre; voids: ana elemanı delen boşlukların aynı kottaki kapalı kesitleri)
 */
export function storeyCut(W, { z, cats = null, storey = '', onlyStorey = false } = {}) {
  if (!Number.isFinite(z)) throw new Error('Kesit kotu gerekli');
  const want = cats ? new Set(cats) : null;
  const zr = z - W.origin[2];
  const ox = W.origin[0], oy = W.origin[1];
  const items = [];
  let open = 0;
  const cut = (el) => {
    const B = buildBVH(el.tris);
    const r = intersectPlane(B, { normal: [0, 0, 1], constant: zr });
    const rings = [];
    for (const p of r.polylines) {
      if (p.points.length < 2) continue;
      const f = [];
      for (const q of p.points) f.push(q[0] + ox, q[1] + oy);
      if (p.closed && p.points.length >= 3) rings.push(f); else { open++; rings.push(Object.assign(f, { open: true })); }
    }
    return rings;
  };
  W.elements.forEach((el, i) => {
    if (!el.tris || !el.bbox || el.cat === 'opening' || el.cat === 'space') return;
    if (want && !want.has(el.cat)) return;
    if (onlyStorey && storey && el.storey !== storey) return;
    if (!(el.bbox[2] < z && el.bbox[5] > z)) return;
    const rings = cut(el);
    if (!rings.length) return;
    const vs = [];
    for (const oi of W.voids.get(i) || []) {
      const o = W.elements[oi];
      if (!o?.tris || !o.bbox || !(o.bbox[2] < z && o.bbox[5] > z)) continue;
      for (const r of cut(o)) if (!r.open) vs.push(r);
    }
    items.push({ gid: el.gid, type: el.type, cat: el.cat, name: el.name, storey: el.storey, rings: rings.map((r) => ({ pts: Array.from(r), closed: !r.open })), voids: vs.map((r) => Array.from(r)) });
  });
  const counts = {};
  for (const it of items) counts[it.cat] = (counts[it.cat] || 0) + 1;
  return { z, items, counts, open };
}
