// Diziler: dikdörtgen dizi (ARRAYRECT), ilişkili dizi (tek MINSERT eşdeğeri INSERT), yol dizisi (ARRAYPATH).
// Saf geometri + belge işlemleri; DOM yok (testler node:test ile çalıştırır).
//
// İlişkili dikdörtgen dizi = VC_ARRAY_n bloğu + columnCount/rowCount/columnSpacing/rowSpacing/rotation alanlı TEK INSERT.
// Öğe (satır r, sütun c) dünya konumu geometry.js ile aynı bağıntıyı izler (DXF INSERT 70/71/44/45, MINSERT):
//   P = ip + R(rot) · ( (c·columnSpacing, r·rowSpacing) + S · (b − bp) )      S = diag(xScale, yScale)
// "Dizi açısı" satır/sütun eksenlerini döndürür; öğeler kendi yönünü korur (VoltCAD kabulü; tüm diziyi döndürmek
// için ROTATE). Bu yüzden blok içeriği −açı kadar ters döndürülerek saklanır: ilişkili ve ilişkisiz sonuç aynı geometriyi verir.
import { isTiltedOcs } from './ocs.js';
import { tameAngle } from './angle.js'; // Ü7
import { mul, translate, rotate, apply, splinePts, tess, newTessPass, primsBBox, I } from './geometry.js';
import { transformEntity, normalizeOcs } from './document.js';
import { newItemId } from './itemid.js';
import { freshIdentity } from './dxfident.js';
import { estimateBytes } from './undomem.js';
import { t, fmtNum } from './i18n.js';

const TAU = Math.PI * 2;
const clone = (o) => structuredClone(o);
const normA = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Tek komutta üretilebilecek en çok nesne (öğe × kaynak nesne) — VoltCAD başarım sınırı */
export const MAX_ARRAY_ENTITIES = 100000;
export const ARRAY_BLOCK_RE = /^VC_ARRAY_(\d+)$/i;
export const PATH_TYPES = ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'ELLIPSE', 'SPLINE'];

// ---------------------------------------------------------------- Dikdörtgen dizi
/**
 * Parametreleri doğrular. rows/cols ≥ 1 tamsayı; aralıklar sonlu; açı radyan.
 * Dönüş: {rows, cols, rowSpacing, colSpacing, angle} ya da {error}
 */
export function rectParams({ rows = 1, cols = 1, rowSpacing = 0, colSpacing = 0, angle = 0 } = {}) {
  const R = Math.round(+rows), C = Math.round(+cols);
  if (!(R >= 1) || !(C >= 1)) return { error: t('Satır ve sütun sayısı en az 1 olmalı') };
  if (R * C < 2) return { error: t('Dizi en az 2 öğe içermeli (satır × sütun ≥ 2)') };
  const rs = +rowSpacing, cs = +colSpacing, a = +angle;
  if (!Number.isFinite(rs) || !Number.isFinite(cs) || !Number.isFinite(a)) return { error: t('Aralık ve açı sayı olmalı') };
  if (R > 1 && rs === 0) return { error: t('Birden çok satırda satır aralığı 0 olamaz (öğeler üst üste biner)') };
  if (C > 1 && cs === 0) return { error: t('Birden çok sütunda sütun aralığı 0 olamaz (öğeler üst üste biner)') };
  return { rows: R, cols: C, rowSpacing: rs, colSpacing: cs, angle: a };
}

/** Döndürülmeyen polar dizide nesnenin baz noktası (AutoCAD): merkez, ilk köşe / başlangıç, ekleme noktası; bilinmeyen türde null */
export function refPoint(e) {
  const p = e?.center || (e?.type === 'TEXT' && (e.halign || e.valign) && ![3, 5].includes(e.halign) ? e.endPoint : null) || e?.insertionPoint || e?.startPoint || e?.vertices?.[0] || e?.firstPoint || e?.fitPoints?.[0] || e?.controlPoints?.[0];
  const ocs = ['CIRCLE', 'ARC', 'INSERT', 'TEXT', 'LWPOLYLINE'].includes(e?.type) && e.extrusionDirection?.z < -0.5;
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? [ocs ? -p.x : p.x, p.y] : null;
}

/** (r, c) öğesinin (0,0) öğesine göre kayması: R(açı)·(c·sütunAralığı, r·satırAralığı) */
export function rectOffset(p, r, c) {
  const x = c * p.colSpacing, y = r * p.rowSpacing, ca = Math.cos(p.angle || 0), sa = Math.sin(p.angle || 0);
  return [x * ca - y * sa, x * sa + y * ca];
}

/** Tüm öğe kaymaları (satır öncelikli; ilk öğe [0,0]) */
export function rectOffsets(p) {
  const out = [];
  for (let r = 0; r < p.rows; r++) for (let c = 0; c < p.cols; c++) out.push({ r, c, d: rectOffset(p, r, c) });
  return out;
}

/** İlişkisiz dizi: (0,0) dışındaki öğeler için kaynakların kopyaları (öteleme) */
export function rectArrayCopies(ents, p) {
  const out = [];
  for (const { r, c, d } of rectOffsets(p)) {
    if (!r && !c) continue;
    const m = translate(d[0], d[1]);
    for (const e of ents) { const x = clone(e); delete x.handle; transformEntity(x, m); out.push(x); }
  }
  return out;
}

/** Kullanılmayan ilk VC_ARRAY_n adı */
export function nextArrayBlockName(blocks) {
  let n = 0;
  for (const k of blocks.keys()) { const m = String(k).match(ARRAY_BLOCK_RE); if (m) n = Math.max(n, +m[1]); }
  let name;
  do { name = `VC_ARRAY_${++n}`; } while (blocks.has(name));
  return name;
}

/** İlişkili dizi mi: VC_ARRAY_n bloğu ya da satır/sütun sayısı > 1 olan INSERT (MINSERT) */
export function isArrayInsert(e) {
  return e?.type === 'INSERT' && (ARRAY_BLOCK_RE.test(e.name || '') || (e.columnCount || 1) > 1 || (e.rowCount || 1) > 1);
}

/**
 * Tek blok eklemesi (INSERT; kendisi dizi değil, OCS ters değil) ve açısı dizi açısına eşitse VC_ARRAY bloğuna
 * sarmadan doğrudan MINSERT'e çevrilebilir: öğe (r,c) = ip + R(ρ)·(c·Δs, r·Δr) + R(ρ)·S·(b − bp) ve ρ = α olduğundan
 * ilişkisiz kopyalarla aynı geometri. Blok adı, öznitelikler (PANO/DEVRE/GUC) ve dinamik durum korunur; metraj, devre
 * ve fotometri sayımları MINSERT'i sütun × satır sembol olarak görür (iç içe bloğa girmeden).
 */
export function canDirectMinsert(ents, p) {
  if (!ents || ents.length !== 1) return false;
  const e = ents[0];
  if (e?.type !== 'INSERT' || !e.name || e.name.startsWith('*') || ARRAY_BLOCK_RE.test(e.name)) return false;
  if ((e.columnCount || 1) > 1 || (e.rowCount || 1) > 1) return false;
  if (e.extrusionDirection && e.extrusionDirection.z < -0.5) return false;
  return Math.abs(normA((e.rotation || 0) - (p.angle || 0))) < 1e-9;
}

/** INSERT alanlarından dizi parametreleri */
export function arrayParamsOf(ins) {
  return { rows: Math.max(1, ins.rowCount || 1), cols: Math.max(1, ins.columnCount || 1), rowSpacing: ins.rowSpacing || 0, colSpacing: ins.columnSpacing || 0, angle: ins.rotation || 0 };
}

/** Nesnelerin ortak katmanı (hepsi aynıysa) */
export function commonLayer(ents) {
  const L = ents[0]?.layer;
  return ents.every((e) => e.layer === L) ? L : null;
}

/** Nesnelerin sınır kutusu [x0,y0,x1,y1] (blok eklemeleri dahil) */
export function entsBBox(ents, blocks = new Map()) {
  const prims = [], pass = newTessPass();
  for (const e of ents) { try { tess(e, { m: I, layer: null, color: null, blocks, depth: 0, pass }, prims); } catch { /* çizilemeyen nesne */ } }
  return primsBBox(prims);
}

/**
 * İlişkili dikdörtgen dizi: blok tanımı + tek INSERT.
 * base: blok baz noktası = INSERT ekleme noktası (dünya). Blok içeriği T(−base) ve R(−açı) ile saklanır.
 */
export function assocRectArray(ents, p, { name, base, layer = '0', colorIndex = 256 }) {
  const m = mul(rotate(-(p.angle || 0)), translate(-base[0], -base[1]));
  const entities = ents.map((e) => { const x = clone(e); delete x.handle; transformEntity(x, m); return x; });
  const block = { name, basePoint: { x: 0, y: 0, z: 0 }, entities };
  const insert = {
    type: 'INSERT', layer, colorIndex, lineType: '', isVisible: true, name,
    insertionPoint: { x: base[0], y: base[1], z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: p.angle || 0,
    columnCount: p.cols, rowCount: p.rows, columnSpacing: p.colSpacing, rowSpacing: p.rowSpacing,
    extrusionDirection: { x: 0, y: 0, z: 1 },
  };
  return { block, insert };
}

/**
 * İlişkili diziyi yeni parametrelere göre düzenler (saf). Açı değişirse öğelerin dünyadaki yönü korunur:
 * blok içeriği bp etrafında R(sgn·(eskiAçı − yeniAçı)) ile döndürülür (sgn = işaret(xScale·yScale), aynalı eklemede ters).
 * Dönüş: {insert, block|null (yeni blok içeriği; null: blok değişmez)} ya da {error}
 */
export function editAssocRect(ins, block, p, blockName = ins.name) {
  const after = clone(ins);
  const old = ins.rotation || 0;
  after.rowCount = p.rows; after.columnCount = p.cols; after.rowSpacing = p.rowSpacing; after.columnSpacing = p.colSpacing;
  const dA = normA(old - p.angle);
  if (Math.abs(dA) < 1e-9) { after.rotation = old; return { insert: after, block: null }; }
  if (!block) return { error: t('"{name}" blok tanımı bulunamadı', { name: ins.name }) };
  const xs = ins.xScale ?? 1, ys = ins.yScale ?? 1;
  if (Math.abs(Math.abs(xs) - Math.abs(ys)) > 1e-9 * Math.max(1, Math.abs(xs))) return { error: t('Eşit olmayan X/Y ölçekli dizide açı değiştirilemez (öğe yönü korunamaz)') };
  const sgn = xs * ys < 0 ? -1 : 1;
  const bp = block.basePoint || { x: 0, y: 0 };
  const m = mul(translate(bp.x, bp.y), mul(rotate(sgn * dA), translate(-bp.x, -bp.y)));
  // nesne sırası korunduğu için dinamik bloğun görünürlük durumları (_vis: nesne sıra numaraları) geçerli kalır
  const nb = { ...block, name: blockName, basePoint: { x: bp.x, y: bp.y, z: bp.z || 0 }, entities: (block.entities || []).map((e) => { const x = clone(e); transformEntity(x, m); return x; }) };
  if (block._vis) nb._vis = clone(block._vis);
  after.rotation = p.angle;
  after.name = blockName;
  return { insert: after, block: nb };
}

// ---------------------------------------------------------------- Yol modeli (ARRAYPATH)
function lineSeg(x0, y0, x1, y1) { const len = Math.hypot(x1 - x0, y1 - y0); return len > 1e-12 ? { k: 'L', x0, y0, x1, y1, len } : null; }
function arcSeg(cx, cy, r, a0, sw) { const len = Math.abs(r * sw); return len > 1e-12 ? { k: 'A', cx, cy, r: Math.abs(r), a0, sw, len } : null; }

/** LWPOLYLINE bulge parçası: p→q, θ = 4·atan(bulge) (işaretli; + saat yönü tersi) — geometry.js bulgePts ile aynı merkez bağıntısı */
function bulgeSeg(p, q, b) {
  if (Math.abs(b) < 1e-12) return lineSeg(p.x, p.y, q.x, q.y);
  const theta = 4 * Math.atan(b);
  const dx = q.x - p.x, dy = q.y - p.y, chord = Math.hypot(dx, dy);
  if (chord < 1e-12) return null;
  const r = chord / (2 * Math.sin(theta / 2));
  const h = r * Math.cos(theta / 2);
  const cx = (p.x + q.x) / 2 - (h * dy) / chord, cy = (p.y + q.y) / 2 + (h * dx) / chord;
  return arcSeg(cx, cy, Math.abs(r), Math.atan2(p.y - cy, p.x - cx), theta);
}

function polySegs(pts, closed) {
  const segs = [];
  const n = pts.length;
  for (let i = 0; i + 1 < n; i++) { const s = lineSeg(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]); if (s) segs.push(s); }
  if (closed && n > 2) { const s = lineSeg(pts[n - 1][0], pts[n - 1][1], pts[0][0], pts[0][1]); if (s) segs.push(s); }
  return segs;
}

function finishPath(segs, closed) {
  if (!segs.length) return null;
  const cum = []; let L = 0;
  for (const s of segs) { cum.push(L); L += s.len; }
  return L > 1e-12 ? { segs, cum, length: L, closed } : null;
}

/**
 * Yol modeli: LINE, ARC, CIRCLE, LWPOLYLINE/POLYLINE2D (bulge yayları analitik), POLYLINE3D (XY izdüşümü),
 * ELLIPSE (yoğun örnekleme), SPLINE (geometry.js splinePts). Dönüş: {segs, cum, length, closed} | null
 */
export function pathModel(e0) {
  if (!e0 || !PATH_TYPES.includes(e0.type) || isTiltedOcs(e0)) return null;
  const e = clone(e0);
  normalizeOcs(e);
  switch (e.type) {
    case 'LINE': return finishPath([lineSeg(e.startPoint.x, e.startPoint.y, e.endPoint.x, e.endPoint.y)].filter(Boolean), false);
    case 'ARC': {
      let sw = tameAngle(e.endAngle - e.startAngle); while (sw <= 1e-12) sw += TAU; if (sw > TAU) sw = TAU;
      return finishPath([arcSeg(e.center.x, e.center.y, e.radius, e.startAngle, sw)].filter(Boolean), false);
    }
    case 'CIRCLE': return finishPath([arcSeg(e.center.x, e.center.y, e.radius, 0, TAU)].filter(Boolean), true);
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const v = (e.vertices || []).filter((x) => !(x.flag & 16));
      const closed = (e.flag & 1) === 1;
      const segs = [];
      for (let i = 0; i < (closed ? v.length : v.length - 1); i++) { const s = bulgeSeg(v[i], v[(i + 1) % v.length], v[i].bulge || 0); if (s) segs.push(s); }
      return finishPath(segs, closed && segs.length > 0);
    }
    case 'POLYLINE3D': return finishPath(polySegs((e.vertices || []).map((p) => [p.x, p.y]), (e.flag & 1) === 1), (e.flag & 1) === 1);
    case 'ELLIPSE': {
      // geometry.js ellipsePts ile aynı parametrizasyon: P(t) = c + M·cos t + N·sin t, N = oran·(−My, Mx)
      const ccw = !(e.extrusionDirection && e.extrusionDirection.z < -0.5);
      const t0 = e.startAngle ?? 0, t1 = e.endAngle ?? TAU;
      let sw = tameAngle(ccw ? t1 - t0 : t0 - t1); while (sw <= 1e-9) sw += TAU; if (sw > TAU + 1e-9) sw = TAU;
      const full = Math.abs(sw - TAU) < 1e-9;
      const mx = e.majorAxisEndPoint.x, my = e.majorAxisEndPoint.y, nx = -my * e.axisRatio, ny = mx * e.axisRatio;
      const n = Math.max(32, Math.ceil((sw / TAU) * 1440));
      const pts = [];
      for (let i = 0; i <= (full ? n - 1 : n); i++) { const t = ccw ? t0 + (sw * i) / n : t0 - (sw * i) / n; pts.push([e.center.x + mx * Math.cos(t) + nx * Math.sin(t), e.center.y + my * Math.cos(t) + ny * Math.sin(t)]); }
      return finishPath(polySegs(pts, full), full);
    }
    case 'SPLINE': {
      const f = splinePts(e);
      const pts = []; for (let i = 0; i + 1 < f.length; i += 2) pts.push([f[i], f[i + 1]]);
      if (pts.length < 2) return null;
      const a = pts[0], b = pts[pts.length - 1];
      const closed = ((e.flag & 1) === 1) || Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;
      if (closed && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) pts.pop();
      return finishPath(polySegs(pts, closed), closed);
    }
    default: return null;
  }
}

/** Yolu ters çevirir (başlangıç ↔ bitiş) */
export function reversePath(P) {
  const segs = [...P.segs].reverse().map((s) => (s.k === 'L' ? { ...s, x0: s.x1, y0: s.y1, x1: s.x0, y1: s.y0 } : { ...s, a0: s.a0 + s.sw, sw: -s.sw }));
  return finishPath(segs, P.closed);
}

/** Yol üzerinde s yay uzunluğundaki nokta ve teğet açısı (radyan, yol yönünde). Kapalı yolda s çevrimseldir. */
export function pathPoint(P, s) {
  const L = P.length;
  s = P.closed ? ((s % L) + L) % L : Math.max(0, Math.min(L, s));
  let lo = 0, hi = P.segs.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (P.cum[mid] <= s + 1e-12) lo = mid; else hi = mid - 1; }
  const g = P.segs[lo];
  const d = Math.max(0, Math.min(g.len, s - P.cum[lo]));
  if (g.k === 'L') {
    const u = d / g.len;
    return { x: g.x0 + (g.x1 - g.x0) * u, y: g.y0 + (g.y1 - g.y0) * u, angle: Math.atan2(g.y1 - g.y0, g.x1 - g.x0) };
  }
  const dir = g.sw >= 0 ? 1 : -1, a = g.a0 + dir * (d / g.r);
  return { x: g.cx + g.r * Math.cos(a), y: g.cy + g.r * Math.sin(a), angle: normA(a + dir * Math.PI / 2) };
}

/**
 * Yol dizisi öğe yerleşimleri.
 *  method 'divide' (eşit böl): açık yolda s_k = L·k/(n−1) (ilk öğe başta, son öğe sonda), kapalı yolda s_k = L·k/n
 *  method 'measure' (aralıkla): s_k = k·d; sığan en çok öğe açıkta ⌊L/d⌋+1, kapalıda ⌈L/d⌉; count > 0 ise üst sınır
 *  base: kaynak nesnelerdeki baz noktası (yok: yolun başlangıç noktası → ilk öğe yerinde kalır)
 *  align: öğeler yol teğetine göre döndürülür; açı = θ(s_k) − ref (ref yok: θ(0) → ilk öğe döndürülmez)
 * Her öğe matrisi: M_k = T(P(s_k)) · R(dönüş_k) · T(−baz)
 */
export function pathArrayItems(P, { method = 'divide', count = 5, spacing = 0, align = true, base = null, refAngle = null } = {}) {
  if (!P) return null;
  const L = P.length;
  let n, d, fit = null, clipped = false;
  if (method === 'measure') {
    if (!(spacing > 0)) return null;
    fit = P.closed ? Math.max(1, Math.ceil(L / spacing - 1e-9)) : Math.floor(L / spacing + 1e-9) + 1;
    const want = Math.round(+count) || 0;
    n = want > 0 ? Math.min(want, fit) : fit;
    clipped = want > fit;
    d = spacing;
  } else {
    n = Math.max(1, Math.round(+count) || 1);
    d = n === 1 ? 0 : P.closed ? L / n : L / (n - 1);
  }
  const p0 = pathPoint(P, 0);
  const B = base || [p0.x, p0.y];
  const ref = refAngle ?? p0.angle;
  const items = [];
  for (let k = 0; k < n; k++) {
    const s = Math.min(k * d, P.closed ? k * d : L);
    const q = pathPoint(P, s);
    const rot = align ? normA(q.angle - ref) : 0;
    items.push({ s, x: q.x, y: q.y, angle: q.angle, rot, m: mul(translate(q.x, q.y), mul(rotate(rot), translate(-B[0], -B[1]))) });
  }
  return { items, count: n, spacing: d, length: L, fit, clipped };
}

export function isIdentity(m, tol = 1e-9) {
  return Math.abs(m[0] - 1) < 1e-12 && Math.abs(m[1]) < 1e-12 && Math.abs(m[2]) < 1e-12 && Math.abs(m[3] - 1) < 1e-12 && Math.abs(m[4]) < tol && Math.abs(m[5]) < tol;
}

/** Bir noktanın öğe matrisiyle dönüşümü (test/önizleme yardımcısı) */
export const applyM = (m, x, y) => apply(m, x, y);

// ---------------------------------------------------------------- Belge işlemleri (geri alınabilir)
/** names bloklarına (iç içe dahil) bağlı tüm blok adları */
export function dependentBlocks(blocks, names) {
  const dep = new Set(names);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [bn, b] of blocks) {
      if (dep.has(bn)) continue;
      if ((b.entities || []).some((x) => (x.type === 'INSERT' || x.type === 'DIMENSION') && dep.has(x.name))) { dep.add(bn); grew = true; }
    }
  }
  return dep;
}

/** Blok tanımı değişince ona (dolaylı) başvuran nesnelerin çizim ilkellerini yeniden üret */
export function rebuildBlockRefs(doc, names) {
  const dep = dependentBlocks(doc.blocks, names);
  for (const it of doc.items.values()) if ((it.e.type === 'INSERT' || it.e.type === 'DIMENSION') && dep.has(it.e.name)) doc._build(it);
}

/** name bloğuna exceptId dışında başvuru var mı (belgeler + diğer bloklar + paftalar) */
export function blockInUse(docs, blocks, name, exceptId = null) {
  for (const d of docs) {
    if (!d) continue;
    for (const [id, it] of d.items) if (id !== exceptId && it.e.type === 'INSERT' && it.e.name === name) return true;
    for (const l of d.layouts || []) {
      const ents = l._doc ? [...l._doc.items.entries()].filter(([id]) => id !== exceptId).map(([, it]) => it.e) : l.entities || [];
      if (ents.some((x) => x.type === 'INSERT' && x.name === name)) return true;
    }
  }
  for (const [bn, b] of blocks) if (bn !== name && (b.entities || []).some((x) => x.type === 'INSERT' && x.name === name)) return true;
  return false;
}

const defaultId = newItemId;

/**
 * Dikdörtgen dizi oluşturur (tek geri al adımı).
 *  assoc=false: kaynaklar (0,0) öğesi olarak kalır, diğer öğeler kopya.
 *  assoc=true : kaynak tek blok eklemesi ve açısı dizi açısına eşitse (canDirectMinsert) o INSERT doğrudan MINSERT olur
 *               (blok adı/öznitelikler korunur); aksi halde kaynaklar silinir, VC_ARRAY_n bloğu + tek INSERT eklenir
 *               (geri alındığında blok tanımı da kalkar).
 * Dönüş: {ids (yeni nesneler), insertId?, name?, direct?} ya da {error}
 */
export function createRectArray(doc, ids, p, { assoc = false, base = null, layer = null, colorIndex = 256, newId = defaultId } = {}) {
  const src = ids.map((id) => doc.items.get(id)?.e).filter(Boolean);
  if (!src.length) return { error: t('Dizilecek nesne yok') };
  if (p.rows * p.cols * src.length > MAX_ARRAY_ENTITIES) return { error: t('Çok büyük dizi: {items} öğe × {n} nesne > {max}', { items: p.rows * p.cols, n: src.length, max: fmtNum(MAX_ARRAY_ENTITIES, 0, { group: true }) }) };
  if (assoc && canDirectMinsert(src, p)) {
    const id = ids.find((x) => doc.items.get(x)?.e === src[0]);
    const after = clone(src[0]);
    Object.assign(after, { columnCount: p.cols, rowCount: p.rows, columnSpacing: p.colSpacing, rowSpacing: p.rowSpacing });
    doc.commit(t('İlişkili dizi {rows}×{cols} ({name})', { rows: p.rows, cols: p.cols, name: after.name }), [{ id, before: clone(src[0]), after }]);
    return { ids: [id], insertId: id, name: after.name, direct: true };
  }
  if (!assoc) {
    const ents = rectArrayCopies(src, p);
    const changes = ents.map((e) => ({ id: newId(), before: null, after: freshIdentity(doc, e) })); // KOPYALA gibi: öznitelikler de yeni kimlik alır
    doc.commit(t('Dikdörtgen dizi {rows}×{cols}', { rows: p.rows, cols: p.cols }), changes);
    return { ids: changes.map((c) => c.id) };
  }
  let b = base;
  if (!b) {
    let bb = null;
    for (const id of ids) { const x = doc.items.get(id)?.bbox; if (x) bb = bb ? [Math.min(bb[0], x[0]), Math.min(bb[1], x[1]), Math.max(bb[2], x[2]), Math.max(bb[3], x[3])] : [...x]; }
    b = bb ? [bb[0], bb[1]] : [0, 0];
  }
  const name = nextArrayBlockName(doc.blocks);
  const { block, insert } = assocRectArray(src, p, { name, base: b, layer: layer ?? commonLayer(src) ?? '0', colorIndex });
  const insId = newId();
  doc.blocks.set(name, block);
  const hooks = {
    undo: () => { doc.blocks.delete(name); },
    redo: () => { doc.blocks.set(name, block); rebuildBlockRefs(doc, [name]); },
  };
  doc.commit(t('İlişkili dizi {rows}×{cols} ({name})', { rows: p.rows, cols: p.cols, name }),
    [...ids.filter((id) => doc.items.has(id)).map((id) => ({ id, before: clone(doc.items.get(id).e), after: null })), { id: insId, before: null, after: insert }], hooks);
  return { ids: [insId], insertId: insId, name };
}

/**
 * İlişkili diziyi düzenler (ARRAYEDIT; tek geri al adımı).
 * Blok içeriği değişmesi gerekirse: blok VC_ARRAY_n ve başka başvurusu yoksa yerinde güncellenir, değilse yeni VC_ARRAY_n oluşturulur.
 * docs: başvuru denetimi için tüm belgeler (model + kâğıt alanı)
 */
export function editRectArray(doc, id, p, { docs = [doc] } = {}) {
  const it = doc.items.get(id);
  if (!it || !isArrayInsert(it.e)) return { error: t('Seçili nesne ilişkili dizi değil') };
  const ins = it.e, oldName = ins.name, oldBlock = doc.blocks.get(oldName);
  const nEnt = Math.max(1, oldBlock?.entities?.length || 1);
  if (p.rows * p.cols * nEnt > MAX_ARRAY_ENTITIES) return { error: t('Çok büyük dizi: {items} öğe × {n} blok nesnesi > {max}', { items: p.rows * p.cols, n: nEnt, max: fmtNum(MAX_ARRAY_ENTITIES, 0, { group: true }) }) };
  const nm = Math.abs(normA((ins.rotation || 0) - p.angle)) < 1e-9 ? oldName
    : ARRAY_BLOCK_RE.test(oldName) && !blockInUse(docs, doc.blocks, oldName, id) ? oldName : nextArrayBlockName(doc.blocks);
  const r = editAssocRect(ins, oldBlock, p, nm);
  if (r.error) return r;
  let hooks = null;
  if (r.block) {
    const nb = r.block, inPlace = nm === oldName;
    doc.blocks.set(nm, nb);
    hooks = inPlace
      ? { undo: () => { doc.blocks.set(oldName, oldBlock); rebuildBlockRefs(doc, [oldName]); }, redo: () => { doc.blocks.set(oldName, nb); rebuildBlockRefs(doc, [oldName]); } }
      : { undo: () => { doc.blocks.delete(nm); }, redo: () => { doc.blocks.set(nm, nb); rebuildBlockRefs(doc, [nm]); } };
    // kapanışlarda tutulan blok tanımları geri alma bellek bütçesine (UNDOMEM) sayılsın (undomem.js opBytes)
    hooks.bytes = estimateBytes(nb) + (inPlace && oldBlock ? estimateBytes(oldBlock) : 0);
  }
  doc.commit(t('Dizi düzenle {rows}×{cols}', { rows: p.rows, cols: p.cols }), [{ id, before: clone(ins), after: r.insert }], hooks);
  // renamed: VC_ARRAY olmayan blok (sembol / içe aktarılmış MINSERT) döndürülmüş VC_ARRAY kopyasıyla değişti
  return { ok: true, name: nm, newBlock: !!r.block && nm !== oldName, renamed: nm !== oldName && !ARRAY_BLOCK_RE.test(oldName) ? oldName : null };
}

/**
 * Yol dizisi: ayrı kopyalar (tek geri al adımı). İlk öğenin matrisi birim değilse kaynaklar o konuma dönüştürülür
 * (kaynak nesneler dizinin ilk öğesi olur). Dönüş: {ids (yeni), moved}
 */
export function createPathArray(doc, ids, layout, { newId = defaultId, label = null } = {}) {
  const src = ids.map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => e);
  if (!src.length || !layout?.items?.length) return { error: t('Dizilecek nesne yok') };
  if (layout.items.length * src.length > MAX_ARRAY_ENTITIES) return { error: t('Çok büyük dizi: {items} öğe × {n} nesne > {max}', { items: layout.items.length, n: src.length, max: fmtNum(MAX_ARRAY_ENTITIES, 0, { group: true }) }) };
  const changes = [];
  const m0 = layout.items[0].m, moved = !isIdentity(m0);
  if (moved) for (const [id, e] of src) { const a = clone(e); transformEntity(a, m0); changes.push({ id, before: clone(e), after: a }); }
  const newIds = [];
  for (let k = 1; k < layout.items.length; k++) {
    for (const [, e] of src) { const x = clone(e); transformEntity(x, layout.items[k].m); freshIdentity(doc, x); const nid = newId(); newIds.push(nid); changes.push({ id: nid, before: null, after: x }); }
  }
  doc.commit(label || t('Yol dizisi ({n} öğe)', { n: layout.items.length }), changes);
  return { ids: newIds, moved };
}
