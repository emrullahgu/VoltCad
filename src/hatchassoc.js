// İlişkili tarama (associative hatch) ve yol boyunca tarama — saf mantık, DOM yok.
// Kayıt/komutlar: src/ext/hatch2.js · desenler: src/hatchpat.js · belge: docs/features/hatch2.md
//
// Taramanın ilişki kaydı e._hassoc (kalıcı UID'lerle, src/uid.js):
//   { v:1, o:[uid…]            nesne sınırları (her biri bir sınır yolu; yol sırası = o sırası, ardından tohum bölgeleri)
//          s:[[x,y]…]          iç nokta (tohum) — her biri bir bölge (dış halka + adalar)
//          n:[sayı…]           her tohum bölgesinin yol sayısı (dış + ada)
//          b:[uid…]            tohum bölgelerinin sınırını oluşturan nesneler (değişince bölge yeniden aranır)
//          g:HPGAPTOL, i:adalar (bool), t:[uid…] yazı adaları, x:0 yazılar ada sayılmaz (AutoCAD taraması) }
//   { v:1, p:uid, w:genişlik, j:'C'|'L'|'R' }   yol boyunca tarama (şerit)
// Sınır nesnesi değişince (taşı, uzat, tutamaç, döndür…) tarama aynı geri alma adımında yeniden kurulur
// (document.commit → registerTxHook). Sınır nesnesi silinirse ya da bölge artık bulunamazsa ilişki kaldırılır
// (tarama olduğu gibi kalır) — AutoCAD'deki gibi.
import { isTiltedOcs } from './ocs.js';
import { tess, I, primsBBox, bulgePts } from './geometry.js';
import { offsetPline, plineFromEntity } from './offset2d.js';
import { interiorPoint, pointInRing, ringArea } from './hatchpat.js';
import { pickRegion } from './gaptol.js';
import { curveArcs } from './exactbound.js';
import { textIslands, pathVertices } from './hatchgeom.js';
import { loopArea } from './region.js';
import { curveOf } from './curves.js';
import { sourceView, bestFace, sameFace, mapPoint, scatter, joinBox, commonTransform } from './hatchregen.js';
import { newUid, validUid } from './uid.js';
import { infDist } from './infline.js'; // XLINE / RAY
import { t } from './i18n.js';
import { assocUids, dropAssoc } from './hatchrefs.js';
export { assocUids, dropAssoc };

const clone = (o) => (o == null ? o : structuredClone(o));
const TAU = Math.PI * 2;

// ============================================================ sınır yolları
/** Kapalı sınır olabilecek nesne mi (HATCH "nesne seç") */
export function isClosedBoundary(e) {
  if (!e) return false;
  switch (e.type) {
    case 'CIRCLE': return e.radius > 0;
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const v = (e.vertices || []).filter((q) => !(q.flag & 16));
      if (v.length < 2) return false;
      if (e.flag & 1) return v.length >= 3 || v.some((q) => q.bulge);
      const a = v[0], b = v[v.length - 1];
      return v.length >= 4 && Math.hypot(a.x - b.x, a.y - b.y) <= 1e-9 * (1 + Math.abs(a.x) + Math.abs(a.y));
    }
    case 'ELLIPSE': { const sw = Math.abs((e.endAngle ?? TAU) - (e.startAngle ?? 0)); return Math.abs(sw - TAU) < 1e-6 || sw < 1e-12; }
    case 'SPLINE': return !!(e.flag & 1) || (() => { const p = e.controlPoints?.length ? e.controlPoints : e.fitPoints || []; if (p.length < 3) return false; const a = p[0], b = p[p.length - 1]; return Math.hypot(a.x - b.x, a.y - b.y) < 1e-9 * (1 + Math.abs(a.x)); })();
    default: return false;
  }
}

/** Polyline yolu (bulge'lı köşeler) */
const polyPath = (v) => ({ boundaryPathTypeFlag: 3, hasBulge: v.some((q) => q.bulge), isClosed: true, numberOfVertices: v.length, vertices: v });
/** Halka → sınır yolu: iç nokta aramasının kesin (yaylı) köşeleri varsa onlar (r.bv, src/exactbound.js), yoksa düz kenarlar */
export const ringPath = (r) => { if (r.bv?.length >= 2) return polyPath(r.bv.map((q) => ({ x: q.x, y: q.y, bulge: q.bulge || 0 }))); const v = []; for (let i = 0; i < r.length; i += 2) v.push({ x: r[i], y: r[i + 1], bulge: 0 }); return polyPath(v); };

/**
 * Nesneden tarama sınır yolu (DXF 92 = 3: dış + polyline). editor.js boundaryPath ile aynı sonuç (daire, kapalı polyline)
 * ve ek olarak tam ELLIPSE ile kapalı SPLINE (çokgenleştirilmiş). OCS (z = −1) aynası dünya koordinatına çevrilir.
 */
export function boundaryPathOf(e0) {
  if (!isClosedBoundary(e0)) return null;
  const e = clone(e0);
  if (e.type === 'ELLIPSE' || e.type === 'SPLINE' || isTiltedOcs(e)) { // eğik düzlem: izdüşümü
    let C = null;
    try { C = curveOf(e); } catch { C = null; }
    if (C) { // yay parçalarıyla (sapma ≤ 10⁻⁶ · boy)
      let S = 0;
      const p0 = C.ev(C.t0);
      for (let k = 1; k < 32; k++) { const p = C.ev(C.t0 + ((C.t1 - C.t0) * k) / 32); S = Math.max(S, Math.hypot(p[0] - p0[0], p[1] - p0[1])); }
      const v = curveArcs(C.ev, C.t0, C.t1, 1e-6 * S);
      if (S > 0 && v.length >= 2 && v.every((q) => Number.isFinite(q.x + q.y + q.bulge))) return polyPath(v);
    }
    const prims = [];
    tess(e, { m: I, layer: null, color: null, depth: 0 }, prims);
    const pl = prims.find((p) => p.t === 'pl' && p.pts.length >= 6);
    if (!pl) return null;
    const r = pl.pts.slice();
    const n = r.length;
    if (n >= 4 && Math.hypot(r[0] - r[n - 2], r[1] - r[n - 1]) < 1e-12 * (1 + Math.abs(r[0]))) r.length = n - 2;
    return ringPath(r);
  }
  if (e.extrusionDirection?.z < -0.5) {
    if (e.type === 'CIRCLE') e.center.x = -e.center.x;
    else for (const v of e.vertices || []) { v.x = -v.x; v.bulge = -(v.bulge || 0); }
  }
  if (e.type === 'CIRCLE') {
    const { x, y } = e.center, r = e.radius;
    return { boundaryPathTypeFlag: 3, hasBulge: true, isClosed: true, numberOfVertices: 2, vertices: [{ x: x + r, y, bulge: 1 }, { x: x - r, y, bulge: 1 }] };
  }
  let v = (e.vertices || []).filter((q) => !(q.flag & 16)).map((q) => ({ x: q.x, y: q.y, bulge: q.bulge || 0 }));
  if (!(e.flag & 1) && v.length >= 2) v = v.slice(0, -1); // ucu başına değen açık polyline: son (yinelenen) köşe atılır
  return polyPath(v);
}

/** Sınır yollarının düz halkaları (geometry.js HATCH çizimiyle aynı çokgenleştirme) */
export function pathRings(paths) {
  const prims = [];
  tess({ type: 'HATCH', layer: '0', patternName: 'SOLID', solidFill: 1, boundaryPaths: paths || [] }, { m: I, layer: null, color: null, depth: 0 }, prims);
  return prims.find((p) => p.t === 'fill')?.rings || [];
}

/**
 * Seçilen nesnelerden, iç noktayla bulunmuş bir bölgenin dış ya da ada halkasıyla aynı sınırı verenleri ayıklar: aynı halka iki
 * kez yazılırsa çift-tek dolgu birbirini götürür (alan 0 olur). Bölge kalır; adaları ve iç noktası ilişki kaydına girer.
 * Üst üste duran eş nesnelerden de ilki kalır.
 * @param {object[]} objs [{id, path}]  @param {number[][]} rings bölge halkaları (bv: yaylı köşeler)
 */
export function dropPickedTwice(objs, rings) {
  const sig = (path, exact) => {
    const v = pathVertices(path), pts = pathRings([path])[0] || [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
    return { pts, b: [x0, y0, x1, y1], A: Math.abs(loopArea(v.map((q) => ({ x: q.x, y: q.y, b: q.bulge || 0 })))), exact };
  };
  // kutu ve alan eşitliği yetmez (köşegenle bölünmüş dikdörtgenin iki üçgeni): bölge köşeleri nesnenin kenarı üstünde olmalı
  const onRing = (p, q, tol) => {
    for (let i = 0; i < p.length; i += 2) {
      let near = false;
      for (let j = 0, k = q.length - 2; j < q.length && !near; k = j, j += 2) {
        const dx = q[j] - q[k], dy = q[j + 1] - q[k + 1], L = dx * dx + dy * dy, u = L > 0 ? Math.max(0, Math.min(1, ((p[i] - q[k]) * dx + (p[i + 1] - q[k + 1]) * dy) / L)) : 0;
        near = Math.hypot(p[i] - q[k] - u * dx, p[i + 1] - q[k + 1] - u * dy) <= tol;
      }
      if (!near) return false;
    }
    return true;
  };
  if (objs.length + rings.length < 2) return objs;
  const R = rings.map((r) => sig(ringPath(r), r.bv?.length >= 2));
  return objs.filter((o) => {
    const s = sig(o.path, true), S = Math.max(s.b[2] - s.b[0], s.b[3] - s.b[1]);
    if (R.some((r) => r.b.every((x, i) => Math.abs(x - s.b[i]) <= (r.obj ? 1e-6 : 2e-3) * S) && Math.abs(r.A - s.A) <= (r.exact ? 1e-6 : 5e-3) * s.A && onRing(r.pts, s.pts, (r.obj ? 1e-3 : 5e-3) * S))) return false;
    s.obj = true; R.push(s);
    return true;
  });
}

// ============================================================ yol boyunca tarama (şerit)
const revPline = (v) => {
  const n = v.length, out = [];
  for (let j = 0; j < n; j++) { const src = v[n - 1 - j]; const prev = n - 2 - j >= 0 ? v[n - 2 - j] : null; out.push({ x: src.x, y: src.y, b: prev ? -(prev.b || 0) : 0 }); }
  return out;
};

/** Yay parçalarını çokgenleştirip köşe başına açıortay (gönye) ötelemesi — offsetPline başarısız olursa yedek */
function miterStrip(P, dl, dr) {
  const pts = bulgePts(P.v.map((q) => ({ x: q.x, y: q.y, bulge: q.b || 0 })), P.closed);
  const V = [];
  for (let i = 0; i < pts.length; i += 2) { const p = [pts[i], pts[i + 1]], q = V[V.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-12) V.push(p); }
  if (P.closed && V.length > 2) { const a = V[0], b = V[V.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-12) V.pop(); }
  const n = V.length;
  if (n < 2) return null;
  const side = (d) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      const hasPrev = P.closed || i > 0, hasNext = P.closed || i < n - 1;
      const a = V[(i - 1 + n) % n], b = V[i], c = V[(i + 1) % n];
      const n1 = hasPrev ? unitN(a, b) : null, n2 = hasNext ? unitN(b, c) : null;
      let nx, ny, k = 1;
      if (n1 && n2) {
        nx = n1[0] + n2[0]; ny = n1[1] + n2[1];
        const L = Math.hypot(nx, ny);
        if (L < 1e-9) { nx = n2[0]; ny = n2[1]; } else { nx /= L; ny /= L; const cos = nx * n2[0] + ny * n2[1]; k = Math.min(4, 1 / Math.max(cos, 0.25)); }
      } else [nx, ny] = n1 || n2;
      out.push([b[0] + nx * d * k, b[1] + ny * d * k]);
    }
    return out;
  };
  const L = side(dl), R = side(dr);
  if (P.closed) return [L.flat(), R.flat()];
  return [[...L.flat(), ...R.reverse().flat()]];
}
function unitN(a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1; return [-dy / L, dx / L]; }

/** Nesneden yol (polyline gösterimi); desteklenmeyen eğriler (ELLIPSE, SPLINE) çokgenleştirilir */
export function pathPline(e) {
  const P = plineFromEntity(e);
  if (P && P.v.length >= 2) return P;
  if (!e || !['ELLIPSE', 'SPLINE', 'POLYLINE3D'].includes(e.type)) return null;
  const prims = [];
  tess(e, { m: I, layer: null, color: null, depth: 0 }, prims);
  const pl = prims.find((p) => p.t === 'pl' && p.pts.length >= 4);
  if (!pl) return null;
  const v = [];
  for (let i = 0; i < pl.pts.length; i += 2) v.push({ x: pl.pts[i], y: pl.pts[i + 1], b: 0 });
  return { v, closed: !!pl.closed };
}

/**
 * Yol boyunca şerit sınırı: yolun iki yanına ötelenmiş eğriler (CavalierContours yöntemi, src/offset2d.js) uçlardan
 * kapatılır. Hizalama j: 'C' ortada (±w/2), 'L' yolun solunda (0…+w), 'R' sağında (−w…0). Kapalı yol → halka (iki sınır).
 * @returns {object[]|null} boundaryPaths
 */
export function stripPaths(e, width, just = 'C') {
  const P = pathPline(e);
  const w = Math.abs(+width);
  if (!P || !(w > 0)) return null;
  const J = String(just || 'C').toUpperCase();
  const [dl, dr] = J === 'L' ? [w, 0] : J === 'R' ? [0, -w] : [w / 2, -w / 2];
  const side = (d) => (d === 0 ? [{ v: P.v.map((q) => ({ x: q.x, y: q.y, b: q.b || 0 })), closed: P.closed }] : offsetPline(P, d));
  const A = side(dl), B = side(dr);
  const toPath = (pl) => polyPath(pl.v.map((q) => ({ x: q.x, y: q.y, bulge: q.b || 0 })));
  if (P.closed) {
    if (A.length === 1 && B.length === 1 && A[0].closed && B[0].closed) return [toPath(A[0]), toPath(B[0])];
  } else if (A.length === 1 && B.length === 1 && !A[0].closed && !B[0].closed) {
    const av = A[0].v.map((q) => ({ ...q })), bv = revPline(B[0].v);
    av[av.length - 1].b = 0; bv[bv.length - 1].b = 0;
    return [toPath({ v: [...av, ...bv] })];
  }
  const rings = miterStrip(P, dl, dr);
  return rings ? rings.filter((r) => r.length >= 6).map(ringPath) : null;
}

// ============================================================ sınır nesneleri (tohum bölgesi)
/**
 * Halkaların üzerinde kalan (sınırı oluşturan) nesnelerin UID'leri: nesnenin çizim parçalarından birinin orta noktası
 * bir halka kenarına tol'dan yakınsa. exclude: hariç tutulacak öğe kimlikleri (taramanın kendisi).
 */
export function objectsOnRings(doc, rings, { exclude = new Set(), tol = null, limit = 4000 } = {}) {
  if (!rings?.length) return [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const edges = [];
  for (const r of rings) for (let i = 0, n = r.length; i < n; i += 2) {
    const j = (i + 2) % n;
    edges.push([r[i], r[i + 1], r[j], r[j + 1]]);
    x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]);
  }
  const diag = Math.hypot(x1 - x0, y1 - y0) || 1;
  const T = tol ?? Math.max(diag * 1e-6, 1e-9 * (Math.abs(x0) + Math.abs(y0) + 1));
  const near = (x, y) => {
    for (const [ax, ay, bx, by] of edges) {
      if (x < Math.min(ax, bx) - T || x > Math.max(ax, bx) + T || y < Math.min(ay, by) - T || y > Math.max(ay, by) + T) continue;
      const ex = bx - ax, ey = by - ay, L2 = ex * ex + ey * ey;
      const t = L2 ? Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / L2)) : 0;
      if (Math.hypot(ax + ex * t - x, ay + ey * t - y) <= T) return true;
    }
    return false;
  };
  /** Bir halka kenarının ortası bu parçanın üstünde mi (sınır, uzun çizginin yalnız bir bölümünü kullanıyor) */
  const covers = (px, py, dx, dy) => {
    const L2 = dx * dx + dy * dy, ax = Math.min(px, px + dx) - T, bx = Math.max(px, px + dx) + T, ay = Math.min(py, py + dy) - T, by = Math.max(py, py + dy) + T;
    if (!L2 || ax > x1 || bx < x0 || ay > y1 || by < y0) return false;
    for (const e of edges) {
      const mx = (e[0] + e[2]) / 2, my = (e[1] + e[3]) / 2;
      if (mx < ax || mx > bx || my < ay || my > by || Math.hypot(e[2] - e[0], e[3] - e[1]) <= 4 * T) continue;
      const s = ((mx - px) * dx + (my - py) * dy) / L2;
      if (s >= 0 && s <= 1 && Math.abs((mx - px) * dy - (my - py) * dx) <= T * Math.sqrt(L2) && Math.abs((e[2] - e[0]) * dy - (e[3] - e[1]) * dx) <= 2 * T * Math.sqrt(L2)) return true;
    }
    return false;
  };
  const out = [];
  let n = 0;
  for (const id of doc.query(x0 - T, y0 - T, x1 + T, y1 + T)) {
    if (exclude.has(id)) continue;
    const it = doc.items.get(id);
    if (!it?.prims || doc.isVisible?.(it) === false) continue;
    if (++n > limit) break;
    let hit = false;
    for (const p of it.prims) {
      if (p.infinite) { if (edges.some(([ax, ay, bx, by]) => infDist(p, ax, ay) <= T && infDist(p, bx, by) <= T)) { hit = true; break; } continue; } // XLINE / RAY: sınırın bir kenarı üzerinde mi
      const lists = p.t === 'pl' && !p.point ? [[p.pts, p.closed]] : p.t === 'fill' && !p.hatch ? p.rings.map((r) => [r, true]) : [];
      for (const [pts, closed] of lists) {
        const m = pts.length;
        for (let i = 0; i + 3 < m + (closed ? 2 : 0) && !hit; i += 2) {
          const j = (i + 2) % m;
          const px = pts[i], py = pts[i + 1], dx = pts[j] - px, dy = pts[j + 1] - py;
          // nesne parçası sınırın üstünde (iki nokta: yalnız kesen çizgi sayılmaz) ya da sınır kenarı parçanın bir kısmında
          if ((near(px + dx * 0.5, py + dy * 0.5) && near(px + dx * 0.6, py + dy * 0.6)) || covers(px, py, dx, dy)) hit = true;
        }
        if (hit) break;
      }
      if (hit) break;
    }
    if (hit && validUid(it.e.uid)) out.push(it.e.uid);
  }
  return out;
}

/**
 * Varsayılan bölge bulucu (iç nokta): gaptol.pickRegion halka kipi (dış sınır; açık oda koruması) + aynı dış sınırı
 * veren bölge kipinden adalar. exclude: aramada yok sayılacak öğe (taramanın kendisi — dolu tarama sınır sayılır).
 * @returns {{outer:number[], islands:number[][]}|null}
 */
export function findRegionAt(doc, x, y, { gapTol = 0, islands = true, nested = false, texts = true, view = null, exclude = null, maxSegs = undefined, info = null } = {}) { // info.tooMany: sınır yok değil, bölge çözülemeyecek kadar kalabalık
  const hidden = [];
  for (const id of exclude || []) { const it = doc.items.get(id); if (it) { hidden.push([it, it.prims]); it.prims = []; } }
  try {
    const rect = view || doc.extents?.(false) || [x - 1, y - 1, x + 1, y + 1];
    const reg = pickRegion(doc, x, y, rect, { gapTol, maxSegs, islands, nested, mode: 'hatch' });
    if (reg?.tooMany && info) info.tooMany = true;
    if (!reg || reg.tooMany) return null;
    if (texts && islands) { // yazılar da ada (AutoCAD): kutuları boş kalır, taşınınca tarama güncellenir
      const T = textIslands(doc, reg.outer, reg.islands);
      if (T.rings.length) { reg.islands = [...reg.islands, ...(nested ? T.rings : T.rings.filter((r) => r.depth === 1))]; reg.texts = T.uids; }
    }
    return reg;
  } finally {
    for (const [it, p] of hidden) it.prims = p;
  }
}

/** Bulunan bölge → tarama kurucusunun (registry.hatchBuilder) halka biçimi: yaylar (bv), kaynak nesneler, adalar ve yazılar korunur */
export const builderRing = (reg, seed = reg.seed) => Object.assign(Array.from(reg.outer), { seed, bv: reg.outer.bv, sources: reg.outer.sources, islands: reg.islands, texts: reg.texts });

// ============================================================ yeniden kurma
/** Yeni çözülen yüzlerde grafın kaynakları kullanılır. Eski/haricî halkalarda geometrik eşleme gerekir. */
function regionSources(doc, reg, exclude) {
  const rings = [reg.outer, ...(reg.islands || [])];
  if (!reg.outer.sources?.size) return objectsOnRings(doc, rings, { exclude });
  const uids = new Set(), fills = new Set(); // komşu odanın dolu taraması duvarla aynı kenardadır: kaynak duvardır, tarama değil
  for (const ring of rings) for (const id of ring.sources || []) {
    const e = doc.items.get(id)?.e;
    if (validUid(e?.uid) && !exclude?.has(id)) (e.type === 'HATCH' ? fills : uids).add(e.uid);
  }
  return [...(uids.size ? uids : fills)];
}

function uidIndex(doc) {
  const m = new Map();
  for (const it of doc.items.values()) if (it.e?.uid) m.set(it.e.uid, it);
  return m;
}

const bboxOfEnt = (e, doc) => { const prims = []; try { tess(e, { m: I, layer: null, color: null, blocks: doc?.blocks, depth: 0, styles: doc?.textStyles }, prims); } catch { return null; } return primsBBox(prims); };

/** Değişiklik saf öteleme ise mv {dx, dy}, değilse null; b0: önceki kutu */
function shiftOf(c, doc) {
  const b0 = bboxOfEnt(c.before, doc), b1 = bboxOfEnt(c.after, doc);
  assocStats.boxes++;
  if (!b0 || !b1) return { mv: null, b0 };
  const dx = b1[0] - b0[0], dy = b1[1] - b0[1], tol = 1e-9 * (1 + Math.abs(b0[0]) + Math.abs(b0[1]) + (b0[2] - b0[0]) + (b0[3] - b0[1]));
  return { mv: Math.abs(b1[2] - b0[2] - dx) <= tol && Math.abs(b1[3] - b0[3] - dy) <= tol ? { dx, dy } : null, b0 };
}
/**
 * Taramanın iç noktaları. Kopya, dizi ve aynada tarama kaynağın noktalarıyla gelir: kendi bölgesinin dışında kalan nokta yerine bölgenin içinden nokta alınır
 * (yoksa kopyadaki tarama komşu odaya yayılır ya da ilişkisini yitirir).
 */
function ownSeeds(e, k) {
  const a = e._hassoc, paths = e.boundaryPaths || [];
  return a.s.map((s, i) => {
    const n = a.n?.[i] ?? 1, rings = pathRings(paths.slice(k, k + n));
    k += n;
    return rings.reduce((c, r) => c !== pointInRing(s[0], s[1], r), false) ? s : interiorPoint(rings) || s;
  });
}
/** Testler: süre yerine iş sayılır */
export const assocStats = { boxes: 0 };

/**
 * İlişkili taramayı sınır nesnelerinin şimdiki geometrisinden yeniden kurar.
 * @param {object} doc
 * @param {{id:number, e:object}} it tarama öğesi
 * İç nokta bölgeleri önce yalnız taramanın kendi sınır nesnelerinden (ve aynı adımda eklenen parçalardan) aranır; kapanmazsa
 * bütün çizimde (src/hatchregen.js). a.f = 1 ya da ctx.full: doğrudan bütün çizim.
 * @param {{byUid?:Map, find?:Function, moved?:Map<string,{dx:number,dy:number}|null>, selfChanged?:boolean, selfMove?:{dx:number,dy:number}|null,
 *   prev?:Map<string,number[]>, pairs?:Map<string,{before:object, after:object}>, added?:object[], full?:boolean, view?:number[], selfBefore?:object}} ctx prev: değişen kaynakların eski kutuları · selfBefore: taramanın bu adımdan önceki hâli
 * @returns {{after:object}|{lost:true, reason:string}|null} null: değişiklik yok
 */
export function regenHatch(doc, it, ctx = {}) {
  const e = it.e, a = e?._hassoc;
  if (!a) return null;
  const byUid = ctx.byUid || uidIndex(doc);
  const lost = (reason) => ({ lost: true, reason });
  const after = clone(e);
  if (a.p) {
    const pe = byUid.get(a.p);
    if (!pe) return lost('yol silindi');
    // a.m: şerit aynalandı. Çizgi/polyline/spline köşe sırasını korur → sol ile sağ yer değiştirir; daire, yay ve elips yine saat yönünün tersine döner
    const j = a.m && !['CIRCLE', 'ARC', 'ELLIPSE'].includes(pe.e.type) ? ({ L: 'R', R: 'L' }[a.j] || a.j) : a.j;
    const paths = stripPaths(pe.e, a.w, j);
    if (!paths?.length) return lost(t('şerit kurulamadı'));
    after.boundaryPaths = paths;
    if (a.m) { after._hassoc = { ...a, j }; delete after._hassoc.m; }
  } else {
    const paths = [];
    for (const u of a.o || []) {
      const x = byUid.get(u);
      if (!x) return lost(t('sınır nesnesi silindi'));
      const bp = boundaryPathOf(x.e);
      if (!bp) return lost(t('sınır artık kapalı değil'));
      paths.push(bp);
    }
    if (a.s?.length) {
      const was = ctx.selfBefore?._hassoc, same = was && JSON.stringify([was.o, was.s, was.n]) === JSON.stringify([a.o, a.s, a.n]);
      const seeds = ownSeeds(same ? ctx.selfBefore : e, (a.o || []).length); // tarama da taşındıysa noktalar önceki halkalarına göredir
      const find = ctx.find || ((d, x, y, o) => findRegionAt(d, x, y, o));
      const oldPaths = e.boundaryPaths || [];
      let k = (a.o || []).length;
      const newSeeds = [], counts = [], bset = new Set(a.b || []), texts = new Set(), sources = new Set(), done = [];
      const src0 = [...bset].map((u) => byUid.get(u)).filter(Boolean), walls = src0.filter((x) => x.e.type !== 'HATCH'), src = walls.length ? walls : src0; // eski kayıttaki komşu taramanın güncellenmemiş kenarı bölgeyi bölmesin
      const txt = (a.t || []).map((u) => byUid.get(u)).filter(Boolean);
      const allMoved = ctx.moved && bset.size && [...bset].every((u) => ctx.moved.has(u));
      let tr = null;
      if (allMoved) {
        const ds = [...bset].map((u) => ctx.moved.get(u));
        if (ds.every((d) => d && Math.abs(d.dx - ds[0].dx) <= 1e-9 * (1 + Math.abs(ds[0].dx)) && Math.abs(d.dy - ds[0].dy) <= 1e-9 * (1 + Math.abs(ds[0].dy)))) tr = ds[0];
      }
      const sameMove = (d) => !!d && Math.abs(d.dx - tr.dx) <= 1e-9 * (1 + Math.abs(tr.dx)) && Math.abs(d.dy - tr.dy) <= 1e-9 * (1 + Math.abs(tr.dy));
      // sınırlar, yazılar ve tarama birlikte aynı kadar taşındı: bölge aynıdır, yeniden aranmaz
      const rigid = tr && ctx.selfMove && sameMove(ctx.selfMove) && (a.t || []).every((u) => sameMove(ctx.moved.get(u)));
      if (rigid) {
        after._hassoc = { ...a, s: seeds.map((s) => [s[0] + tr.dx, s[1] + tr.dy]) };
        after.boundaryPaths = [...paths, ...clone(oldPaths.slice(k))];
        return { after };
      }
      // sınırın tümü birlikte döndürüldü / ölçeklendi / aynalandı: yüzün yeni yeri kesin bellidir
      const xf = allMoved && !tr && !ctx.selfChanged && ctx.pairs ? commonTransform([...bset].map((u) => ctx.pairs.get(u))) : null;
      const box = (list, prev) => { let b = null; for (const x of list) b = joinBox(b, (prev && ctx.prev?.get(x.e.uid)) || x.bbox); return b; };
      const b0 = box(src, true), b1 = box(src, false);
      // aynı adımda eklenen parçalar (KIRP / BÖL / YUVARLAT) da kaynak sayılır
      const own = !ctx.full && !a.f && src.length ? sourceView([...src, ...txt, ...(ctx.added || [])].filter((x) => x.id !== it.id && x.prims)) : null;
      let local = !!own;
      const objIds = (a.o || []).filter((u) => !bset.has(u)).map((u) => byUid.get(u).id); // ayrı yolu olan nesne bölgede ada sayılmasın
      for (let si = 0; si < seeds.length; si++) {
        const cnt = a.n?.[si] ?? 1;
        const regionRings = pathRings(oldPaths.slice(k, k + cnt));
        k += cnt;
        const ip = interiorPoint(regionRings);
        const s = seeds[si];
        const cands = [];
        if (ctx.selfChanged && ip) cands.push(ip);
        if (tr) cands.push([s[0] + tr.dx, s[1] + tr.dy]);
        cands.push(s);
        if (!ctx.selfChanged && ip) cands.push(ip);
        const opts = { gapTol: a.g || 0, islands: a.i !== false, nested: !(+e.hatchStyle), ...(a.x === 0 ? { texts: false } : {}) };
        let got = null;
        if (own) {
          const more = ctx.selfChanged ? [] : [mapPoint(s, b0, b1), mapPoint(ip, b0, b1)];
          const r0 = regionRings[0], r1 = r0 && !ctx.selfChanged && b0 && b1 ? r0.reduce((o, v, i) => { if (i % 2) o.push(...mapPoint([r0[i - 1], v], b0, b1)); return o; }, []) : null;
          if (xf && ip) {
            const q = xf.map(ip), reg = find(own, q[0], q[1], opts), A = Math.abs(ringArea(r0)) * xf.scale;
            if (reg?.outer && Math.abs(Math.abs(ringArea(reg.outer)) - A) <= 1e-2 * A) got = { reg, seed: q };
          }
          if (!got) got = bestFace((x, y) => find(own, x, y, opts), [...cands, ...more], [r0, r1].filter(Boolean),
            () => { const p = scatter(regionRings); return ctx.selfChanged ? p : [...p.map((q) => mapPoint(q, b0, b1)), ...p]; });
          if (got) got.on = regionSources(own, got.reg);
        }
        if (!got && !ctx.ownOnly) for (const c of cands) {
          const reg = find(doc, c[0], c[1], { ...opts, exclude: [it.id, ...objIds, ...(ctx.siblings || [])], view: ctx.view || null });
          if (!reg?.outer) continue;
          // geçerlilik: yeni sınır eski sınır nesnelerinden en az birine dayanmalı (başka odaya atlamasın)
          const on = regionSources(doc, reg, new Set([it.id]));
          if (bset.size && !on.some((u) => bset.has(u))) continue;
          got = { reg, seed: c, on }; local = false;
          break;
        }
        if (!got) return lost(t('bölge bulunamadı'));
        // aradaki duvar kalkınca iki seçim aynı bölgeye düşer: iki kez eklenirse çift-tek kuralda birbirini götürür
        if (done.some((q) => sameFace(q, got))) continue;
        done.push(got);
        paths.push(ringPath(got.reg.outer), ...(got.reg.islands || []).map(ringPath));
        counts.push(1 + (got.reg.islands?.length || 0));
        newSeeds.push([got.seed[0], got.seed[1]]);
        for (const u of got.on) sources.add(u);
        for (const u of got.reg.texts || []) texts.add(u);
      }
      // kendi nesnelerinden kurulan taramada kaynak listesi korunur: odadan çıkarılan ada geri gelince yine boş kalır
      if (local) { for (const u of bset) if (byUid.has(u)) sources.add(u); for (const x of txt) texts.add(x.e.uid); }
      after._hassoc = { ...a, s: newSeeds, n: counts, b: [...sources] };
      if (texts.size) after._hassoc.t = [...texts].filter((u) => !sources.has(u)); else delete after._hassoc.t;
    }
    after.boundaryPaths = paths;
  }
  after.numberOfBoundaryPaths = after.boundaryPaths.length;
  if (JSON.stringify(after.boundaryPaths) === JSON.stringify(e.boundaryPaths) && JSON.stringify(after._hassoc) === JSON.stringify(e._hassoc)) return null;
  return { after };
}

const allUids = (a) => (a?.t?.length ? [...assocUids(a), ...a.t] : assocUids(a)); // a.t: yazı adaları — sınır değildir, yalnız güncelleme tetikler

/**
 * commit() başında (UID damgasından önce): kopyalanan ilişkili taramalar.
 * AutoCAD gibi: tarama sınır nesneleriyle birlikte kopyalanırsa kopya, sınırların KOPYALARINA bağlanır; yalnız tarama
 * kopyalanırsa kopya ilişkisiz olur. Yeni çizilen (UID'si canlı olmayan) taramalara dokunulmaz.
 * changes yerinde güncellenir (after nesneleri kopyalanarak değiştirilir).
 */
export function assocBeforeCommit(doc, changes) {
  if (!Array.isArray(changes) || !changes.length) return;
  const adds = changes.filter((c) => c && c.before == null && c.after != null && !doc.items.has(c.id));
  if (!adds.some((c) => c.after.type === 'HATCH' && c.after._hassoc)) return;
  const deleted = new Set();
  for (const c of changes) if (c && c.after == null) { const u = doc.items.get(c.id)?.e?.uid ?? c.before?.uid; if (u) deleted.add(u); }
  let live = null;
  const isLive = (u) => { live ||= uidIndex(doc); return !!u && live.has(u) && !deleted.has(u); };
  // kopyalanmış nesneler: eski UID → ekleme kayıtları (DİZİ/ARRAY tek commit'te aynı nesnenin birden çok kopyasını ekler)
  const copies = new Map();
  for (const c of adds) { const u = c.after.uid ?? c.after._srcUid; if (u && c.after.type !== 'HATCH' && isLive(u)) { if (!copies.has(u)) copies.set(u, []); copies.get(u).push(c); } }
  // kopyanın kesin UID'si damgada (uid.js stampChanges) verilir: burada yer tutucu konur, commit sonunda
  // (resolveCopyRefs) yer tutucu → kopya nesnenin damgalanmış UID'si ile değiştirilir
  const fresh = new Map(); // kopya ekleme kaydı → yer tutucu
  let pending = PENDING.get(doc);
  if (!pending) { pending = new Map(); PENDING.set(doc, pending); }
  const renew = (cc) => {
    if (fresh.has(cc)) return fresh.get(cc);
    const nu = 'p' + newUid();
    fresh.set(cc, nu);
    pending.set(nu, cc);
    return nu;
  };
  // Aynı kaynak sınırın birden çok kopyası varsa tarama kopyası, kendisiyle birlikte dönüşmüş sınır yollarına en yakın
  // düşen sınır kopyasına bağlanır (kopyanın örnek noktalarının tarama halkalarına ortalama uzaklığı en küçük olan).
  const samples = new Map();
  const sampleOf = (cc) => {
    if (samples.has(cc)) return samples.get(cc);
    const prims = [], pts = [];
    try { tess(cc.after, { m: I, layer: null, color: null, blocks: doc?.blocks, depth: 0, styles: doc?.textStyles }, prims); } catch { /* örneksiz */ }
    for (const p of prims) {
      if (p.t === 'pl') for (let i = 0; i < p.pts.length; i += 2) pts.push(p.pts[i], p.pts[i + 1]);
      else if (p.t === 'fill') for (const r of p.rings) for (let i = 0; i < r.length; i += 2) pts.push(r[i], r[i + 1]);
    }
    const n = pts.length / 2, st = Math.max(1, Math.ceil(n / 32)), out = [];
    for (let i = 0; i < n; i += st) out.push(pts[2 * i], pts[2 * i + 1]);
    samples.set(cc, out);
    return out;
  };
  const pick = (u, rings) => {
    const list = copies.get(u);
    if (list.length === 1 || !rings.length) return list[0];
    let best = list[0], bs = Infinity;
    for (const cc of list) {
      const s = sampleOf(cc);
      if (!s.length) continue;
      let sum = 0;
      for (let i = 0; i < s.length; i += 2) sum += ringsDist(rings, s[i], s[i + 1]);
      const sc = sum / (s.length / 2);
      if (sc < bs) { bs = sc; best = cc; }
    }
    return best;
  };
  const multi = [...copies.values()].some((l) => l.length > 1);
  for (const c of adds) {
    const e = c.after;
    if (e.type !== 'HATCH' || !e._hassoc || !isLive(e.uid ?? e._srcUid)) continue; // yeni tarama ya da yer değiştirme (kopya: kaynak UID'si _srcUid'de)
    const a = e._hassoc, refs = assocUids(a);
    if (refs.length && refs.every((u) => copies.has(u))) {
      const rings = multi ? pathRings(e.boundaryPaths) : [];
      const m = (u) => renew(pick(u, rings));
      const na = { ...a };
      if (a.p) na.p = m(a.p);
      if (a.o) na.o = a.o.map(m);
      if (a.b) na.b = a.b.map(m);
      if (a.t) na.t = a.t.filter((u) => copies.has(u)).map(m); // yazı kopyalanmadıysa kopyada boşluğu bir sonraki güncellemeye dek kalır
      c.after = { ...e, _hassoc: na };
    } else {
      c.after = dropAssoc(e);
    }
  }
}

/** (x,y) noktasının halkaların kenarlarına en küçük uzaklığı */
function ringsDist(rings, x, y) {
  let best = Infinity;
  for (const r of rings) {
    const m = r.length / 2;
    for (let i = 0; i < m; i++) {
      const j = i + 1 === m ? 0 : i + 1;
      const ax = r[2 * i], ay = r[2 * i + 1], ex = r[2 * j] - ax, ey = r[2 * j + 1] - ay, L2 = ex * ex + ey * ey;
      const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / L2)) : 0;
      const d = Math.hypot(ax + ex * t - x, ay + ey * t - y);
      if (d < best) best = d;
    }
  }
  return best;
}

/** assocBeforeCommit yer tutucuları (belge başına; aynı commit'in sonunda çözülür) */
const PENDING = new WeakMap();

/** commit() sonunda (damgadan sonra): kopya taramaların yer tutucu başvuruları kopya sınırların kesin UID'leriyle değişir */
function resolveCopyRefs(doc, changes) {
  const pending = PENDING.get(doc);
  if (!pending?.size) return;
  PENDING.delete(doc);
  const m = (u) => (pending.has(u) ? pending.get(u).after?.uid ?? u : u);
  for (const c of changes) {
    const a = c?.after?.type === 'HATCH' && c.before == null && c.after._hassoc;
    if (!a || !allUids(a).some((u) => pending.has(u))) continue;
    const na = { ...a };
    if (a.p) na.p = m(a.p);
    if (a.o) na.o = a.o.map(m);
    if (a.b) na.b = a.b.map(m);
    if (a.t) na.t = a.t.map(m);
    c.after._hassoc = na; // c.after bu commit'in kendi kopyası (geri alma kaydı)
    const it = doc.items.get(c.id);
    if (it?.e && it.e !== c.after) it.e._hassoc = structuredClone(na);
  }
}

/** Belgedeki taramalar: CadDocument'in tarama kümesinden (yaşayanlar); küme yoksa bütün öğeler */
function hatchItems(doc) {
  const s = doc.hatchItems; if (!s) return doc.items.values();
  for (const it of s) if (doc.items.get(it.id) !== it || it.e?.type !== 'HATCH') s.delete(it);
  return s;
}
/** İki sınır yolu listesi arasındaki tam öteleme ({dx, dy}) ya da null */
function pathsMove(p, q) {
  if (!p?.length || p.length !== q?.length) return null;
  let d = null;
  for (let i = 0; i < p.length; i++) {
    const a = p[i].vertices, b = q[i].vertices;
    if (!a?.length || a.length !== b?.length) return null;
    for (let k = 0; k < a.length; k++) {
      const dx = b[k].x - a[k].x, dy = b[k].y - a[k].y;
      d ||= { dx, dy };
      const tol = 1e-9 * (1 + Math.abs(a[k].x) + Math.abs(a[k].y) + Math.abs(b[k].x) + Math.abs(b[k].y));
      if (Math.abs(dx - d.dx) > tol || Math.abs(dy - d.dy) > tol || (a[k].bulge || 0) !== (b[k].bulge || 0)) return null;
    }
  }
  return d;
}
/** Aynı adımda eklenen nesnelerden taramaya değenler */
const near = (added, it) => { const b = it.bbox; return b ? added.filter((x) => x.bbox && x.bbox[0] <= b[2] && x.bbox[2] >= b[0] && x.bbox[1] <= b[3] && x.bbox[3] >= b[1]) : []; };

/**
 * commit() sonunda: değişen/silinen sınır nesnelerine bağlı ilişkili taramalar yeniden kurulur.
 * @param {{find?:Function, view?:number[], onLost?:(n:number, reasons:string[])=>void, onRegen?:(n:number)=>void}} ctx
 * @returns {{id:number, before:object, after:object}[]} aynı geri alma adımına eklenecek değişiklikler
 */
export function assocAfterCommit(doc, changes, ctx = {}) {
  if (!Array.isArray(changes) || !changes.length) return [];
  resolveCopyRefs(doc, changes);
  const gone = new Map(); // silinen nesne: uid → önceki hâli
  // silinen nesne taramanın ŞİMDİKİ sınırında mı (yazı adası ya da artık sınırda olmayan nesne silinince ilişki sürer)
  const onBoundary = (e, g) => { const prims = []; try { tess(g, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles }, prims); } catch { return true; } return objectsOnRings({ query: () => [0], items: new Map([[0, { e: g, prims }]]) }, pathRings(e.boundaryPaths)).length > 0; };
  const touched = new Map(); // uid → {deleted, c}
  const selfIds = new Set();
  const pre = [];
  let srcLost = 0; // dosyadaki ilişkisi VoltCAD'de kurulamayan taramalar (src/hatchsource.js)
  const selfMoved = []; // sınırı değişmeden yalnız kendisi taşınan / sınır yolu değişen ilişkili taramalar
  for (const c of changes) {
    if (!c || c.before == null) continue;
    if (c._adopt) { if (c._adopt === 2) srcLost++; continue; }
    const e = c.after || c.before;
    if (e?.type === 'HATCH') {
      if (c.after) { selfIds.add(c.id); if (!c._hatchBoundary && c.after._hassoc && JSON.stringify(c.after.boundaryPaths) !== JSON.stringify(c.before.boundaryPaths)) selfMoved.push(c); }
      continue;
    }
    const u = c.after?.uid ?? c.before?.uid;
    if (!u) continue;
    touched.set(u, { deleted: !c.after, c });
    if (!c.after) gone.set(u, { ...c.before, uid: u });
  }
  // AutoCAD gibi: ilişkili tarama sınır nesneleri olmadan tek başına taşınır/biçimlenirse ilişki kalkar
  const SEP = t('tarama sınırından ayrı düzenlendi');
  for (const c of selfMoved) {
    if (assocUids(c.after._hassoc).some((u) => touched.has(u))) continue;
    const it = doc.items.get(c.id);
    if (it?.e?._hassoc) pre.push({ id: c.id, before: clone(it.e), after: dropAssoc(it.e) });
  }
  const LOST = Array(srcLost).fill(t('bölge bulunamadı'));
  const early = () => { if (pre.length + srcLost) ctx.onLost?.(pre.length + srcLost, [...pre.map(() => SEP), ...LOST]); return pre; };
  if (!touched.size) return early();
  const hits = [];
  for (const it of hatchItems(doc)) {
    const a = it.e?.type === 'HATCH' && it.e._hassoc;
    if (!a) continue;
    if (pre.some((c) => c.id === it.id)) continue;
    if (allUids(a).some((u) => touched.has(u))) hits.push(it);
  }
  if (!hits.length) return early();
  const byUid = uidIndex(doc);
  const moved = new Map(), prev = new Map(), pairs = new Map(), selfMove = new Map(), selfBefore = new Map();
  // kayma yalnız taramalara bağlı nesneler için hesaplanır (binlerce nesne taşınırken hepsinin geometrisi iki kez kurulmaz)
  for (const it of hits) for (const u of allUids(it.e._hassoc)) { const tc = touched.get(u); if (!tc || tc.deleted || moved.has(u)) continue; const s = shiftOf(tc.c, doc); moved.set(u, s.mv); pairs.set(u, tc.c); if (s.b0) prev.set(u, s.b0); }
  for (const c of changes) if (c?.before?.type === 'HATCH' && c.after?._hassoc) { selfMove.set(c.id, pathsMove(c.before.boundaryPaths, c.after.boundaryPaths)); selfBefore.set(c.id, c.before); }
  const added = changes.filter((c) => c && c.before == null && c.after && c.after.type !== 'HATCH').map((c) => doc.items.get(c.id)).filter(Boolean);
  const out = [...pre], reasons = [...pre.map(() => SEP), ...LOST];
  let lostN = pre.length + srcLost, regenN = 0;
  const siblings = hits.map((x) => x.id); // aynı adımda yenilenecek taramaların eski dolgu kenarları sınır değildir
  for (const it of hits) {
    const a = it.e._hassoc;
    let r;
    const cut = assocUids(a).filter((u) => touched.get(u)?.deleted && (a.p === u || a.o?.includes(u) || onBoundary(it.e, gone.get(u))));
    let del = cut.length > 0;
    if (del && !a.p && !cut.some((u) => a.o?.includes(u))) { // silinen kenarın üstünde aynı duvarın eşi (bitişik odanın sınırı) duruyorsa bölge kapalıdır, ilişki sürer
      let q = null;
      try { q = regenHatch(doc, it, { byUid, ownOnly: true }); } catch { /* ilişki kalkar */ }
      const A = pathRings(it.e.boundaryPaths).reduce((s, x) => s + Math.abs(ringArea(x)), 0);
      if (q?.after && q.after.boundaryPaths.length === it.e.boundaryPaths.length && Math.abs(pathRings(q.after.boundaryPaths).reduce((s, x) => s + Math.abs(ringArea(x)), 0) - A) <= 1e-6 * A) del = false;
    }
    if (del) r = { lost: true, reason: t('sınır nesnesi silindi') };
    else {
      try { r = regenHatch(doc, it, { byUid, find: ctx.find, moved, prev, pairs, added: near(added, it), siblings, selfChanged: selfIds.has(it.id), selfMove: selfMove.get(it.id), selfBefore: selfBefore.get(it.id), view: ctx.view }); } catch (err) { r = { lost: true, reason: String(err?.message || err) }; }
    }
    if (!r) continue;
    const before = clone(it.e);
    if (r.lost) { out.push({ id: it.id, before, after: dropAssoc(it.e) }); lostN++; reasons.push(r.reason); continue; }
    out.push({ id: it.id, before, after: r.after });
    regenN++;
  }
  if (lostN) ctx.onLost?.(lostN, reasons);
  if (regenN) ctx.onRegen?.(regenN);
  return out;
}

// ============================================================ yeni tarama için ilişki kaydı
/**
 * Yeni taramanın ilişki kaydı.
 * @param {object} doc
 * @param {{ids?:number[], regions?:{seed:number[], outer:number[], islands:number[][]}[], gapTol?:number, islands?:boolean}} o
 */
export function makeAssoc(doc, { ids = [], regions = [], gapTol = 0, islands = true } = {}) {
  const o = ids.map((id) => doc.items.get(id)?.e?.uid).filter(validUid);
  if (o.length !== ids.length) return null;
  const a = { v: 1, o };
  if (regions.length) {
    a.s = regions.map((r) => [r.seed[0], r.seed[1]]);
    a.n = regions.map((r) => 1 + (r.islands?.length || 0));
    const b = new Set();
    for (const r of regions) for (const u of regionSources(doc, r)) b.add(u);
    a.b = [...b];
    const tx = [...new Set(regions.flatMap((r) => r.texts || []))].filter((u) => !b.has(u));
    if (tx.length) a.t = tx;
    if (gapTol > 0) a.g = gapTol;
    if (!islands) a.i = false;
  }
  return a;
}

// ============================================================ XDATA (DXF) saklama
// JSON en çok 8 parçaya (≤ 240 karakter) bölünerek VOLTCAD XDATA'sına yazılır (registerXdataField, src/ext/hatch2.js).
export const ASSOC_XKEYS = ['_hassoc0', '_hassoc1', '_hassoc2', '_hassoc3', '_hassoc4', '_hassoc5', '_hassoc6', '_hassoc7'];
const CH = 240;
export function assocXdataPart(e, k) {
  if (e?.type !== 'HATCH' || !e._hassoc) return undefined;
  const s = JSON.stringify(e._hassoc);
  const n = Math.ceil(s.length / CH);
  if (n > ASSOC_XKEYS.length) return undefined; // çok büyük: DXF'te ilişki saklanmaz (.vcad'de saklanır)
  if (k >= n) return undefined;
  return `${n}|${s.slice(k * CH, (k + 1) * CH)}`;
}
export function assocXdataSet(e, k, v) {
  const m = /^(\d+)\|([\s\S]*)$/.exec(String(v || ''));
  if (!m) return;
  const n = +m[1];
  const parts = (e.__hassocParts ||= []);
  parts[k] = m[2];
  let full = true;
  for (let i = 0; i < n; i++) if (parts[i] == null) full = false;
  if (!full) return;
  try { const a = JSON.parse(parts.slice(0, n).join('')); if (a && typeof a === 'object') e._hassoc = a; } catch { /* bozuk: yok say */ }
  delete e.__hassocParts;
}
