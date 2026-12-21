// Teknik resim görünüşleri (VIEWBASE-lite): görünüş tanımı, izdüşüm yerleşimi (1. / 3. açı), ilişkililik (kaynak katı UID'si),
// GORUNUSGUNCELLE farkı, "kopuk" işaretleme. Saf mantık, DOM yok; OCCT yalnız verilen çalışma zamanı (rt) üzerinden.
// Belge: docs/features/brep-views.md
//
// Görünüş tanımı (her görünüş varlığının `vcView` alanında aynen taşınır — geri al / yinele ve .vcad'e kendiliğinden girer):
//   { v: 1, id, kind: 'base'|'proj'|'iso'|'section', parent?: id, rel?: 'top'|'bottom'|'left'|'right'|'back'|'iso',
//     src: [uid…] (kaynak VSOLID'ler), dir: [x,y,z] (gözden sahneye), up: [x,y,z], c: [x,y,z] (model referans noktası),
//     at: [x,y] (referans noktasının çizimdeki yeri), scale, hidden: bool, smooth: bool, exact: bool (kesin istendi mi),
//     engine: 'brep'|'mesh' (kullanılan), angle: 'first'|'third', section?: {n, c}, sig, ext: [x0,y0,x1,y1], n, detached? }
//
// Yerleşim (ISO 5456-2:1996 — 1. açı ve 3. açı izdüşüm yöntemleri; madde numaraları **doğrulanmalı**):
//   1. açı (varsayılan, karar K-B7): üstten görünüş önün ALTINA, alttan görünüş ÜSTÜNE, soldan görünüş SAĞINA, sağdan
//      görünüş SOLUNA konur. 3. açı: tersi. Görünüşlerin kendisi iki yöntemde aynıdır, yalnız yerleri değişir.
// Çizgi türleri (ISO 128-2; tür numaraları ve kalınlık oranı **doğrulanmalı**): görünür kenar sürekli kalın çizgi (01.2),
//   gizli kenar kesik ince çizgi (02.1, HIDDEN), kesit taraması sürekli ince çizgi (01.1, ISO 128-50 / -3 taraması).
import { hasBrep, loadShape } from './entity.js';
import { projectExact, sectionExact, cutAway, viewBasisFor, meshHlrItems, cleanupItems, itemsExtents, hatchRegions, chainLoops } from './hlr.js';
import { computeHLR } from '../hlr.js';
import { solidWorldMesh, isSolid } from '../kernel3d/api.js';
import { meshBBox } from '../kernel3d/mesh.js';
import { sectionMesh } from '../section3d.js';

export const VIEW_VERSION = 1;
/** Katmanlar: görünür / gizli (acceptance: delik kenarları HIDDEN katmanında) / kesit taraması */
export const VIEW_LAYERS = Object.freeze({ visible: 'VISIBLE', hidden: 'HIDDEN', section: 'VC-KESIT' });
/** HIDDEN çizgi tipinin bir periyodu (src/document.js DEFAULT_LTYPES.HIDDEN: 6,35 + 3,175) */
const HIDDEN_PERIOD = 9.525;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const neg = (a) => [-a[0], -a[1], -a[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 0 ? scl(a, 1 / l) : null; };
const r12 = (x) => +(+x).toPrecision(12);

// ------------------------------------------------------------------ yönler ve yerleşim

/** Hazır ana görünüşler (src/hlr.js NAMED_VIEWS ile aynı yönler) */
export const BASE_VIEWS = Object.freeze({
  front: { dir: [0, 1, 0], up: [0, 0, 1] }, back: { dir: [0, -1, 0], up: [0, 0, 1] },
  left: { dir: [1, 0, 0], up: [0, 0, 1] }, right: { dir: [-1, 0, 0], up: [0, 0, 1] },
  top: { dir: [0, 0, -1], up: [0, 1, 0] }, bottom: { dir: [0, 0, 1], up: [0, -1, 0] },
  iso: { dir: [-1, 1, -1], up: [0, 0, 1] },
});

/**
 * Ana görünüşe göre izdüşüm görünüşünün yönü. B: ana görünüş tabanı (u sağ, v yukarı, w göze doğru).
 *   top: yukarıdan (−v yönünde bakılır), bottom: aşağıdan, left: soldan (+u yönünde), right: sağdan, back: arkadan,
 *   iso: ana görünüşe göre çeyrek (sx, sy) yönünden izometrik.
 */
export function relationView(B, rel, { sx = 1, sy = 1 } = {}) {
  switch (rel) {
    case 'top': return { dir: neg(B.v), up: neg(B.w) };
    case 'bottom': return { dir: B.v.slice(), up: B.w.slice() };
    case 'left': return { dir: B.u.slice(), up: B.v.slice() };
    case 'right': return { dir: neg(B.u), up: B.v.slice() };
    case 'back': return { dir: B.w.slice(), up: B.v.slice() };
    case 'iso': return { dir: neg(unit(add(add(B.w, scl(B.u, sx)), scl(B.v, sy)))), up: B.v.slice() };
    default: return null;
  }
}

/**
 * Yerleştirme noktasının ana görünüşe göre konumundan ilişki (AutoCAD VIEWPROJ benzeri sürükleme):
 * yatay / düşey baskınsa ana izdüşüm, çapraz bölgede izometrik. angle: 'first' (ISO E, 1. açı) | 'third'.
 * @returns {{rel: string, sx?: number, sy?: number}|null}
 */
export function relationFromOffset(dx, dy, angle = 'first') {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (!(ax > 0 || ay > 0)) return null;
  const f = angle === 'third' ? 1 : -1; // 1. açıda yerleşim, bakılan tarafın tersidir
  if (ax > 0 && ay > 0 && ax / ay > 0.4 && ax / ay < 2.5) return { rel: 'iso', sx: Math.sign(dx) * f, sy: Math.sign(dy) * f };
  if (ax >= ay) return { rel: dx * f > 0 ? 'right' : 'left' };
  return { rel: dy * f > 0 ? 'top' : 'bottom' };
}

/** İlişki için hizalı yerleşim: yatay ilişkide y, düşeyde x ana görünüşle aynıdır */
export function alignedAt(base, rel, pick) {
  if (rel === 'left' || rel === 'right' || rel === 'back') return [pick[0], base.at[1]];
  if (rel === 'top' || rel === 'bottom') return [base.at[0], pick[1]];
  return [pick[0], pick[1]];
}

let seq = 0;
/** Görünüş kimliği (çizim içinde tekil; zaman + sayaç, base36) */
export const newViewId = () => 'gv' + Date.now().toString(36) + (++seq).toString(36);

/**
 * Ana görünüş tanımı.
 * @param {{src: string[], view: {dir, up}, c: number[], at: number[], scale?: number, hidden?: boolean, smooth?: boolean,
 *          exact?: boolean, angle?: 'first'|'third'}} o
 */
export function baseDef({ src, view, c, at, scale = 1, hidden = true, smooth = false, exact = true, angle = 'first', id = newViewId() }) {
  return { v: VIEW_VERSION, id, kind: 'base', src: [...src], dir: view.dir.map(Number), up: view.up.map(Number), c: c.map(Number), at: at.map(Number), scale: +scale || 1, hidden: !!hidden, smooth: !!smooth, exact: !!exact, angle };
}

/** İzdüşüm görünüşü tanımı (ana görünüşten; pick: yerleştirme noktası) */
export function projectedDef(base, pick, { angle = base.angle || 'first', id = newViewId(), hidden = null } = {}) {
  const r = relationFromOffset(pick[0] - base.at[0], pick[1] - base.at[1], angle);
  if (!r) return null;
  const B = viewBasisFor(base.dir, base.up);
  const vw = relationView(B, r.rel, r);
  const iso = r.rel === 'iso';
  return {
    v: VIEW_VERSION, id, kind: iso ? 'iso' : 'proj', parent: base.id, rel: r.rel, src: [...base.src], dir: vw.dir, up: vw.up, c: base.c.slice(),
    at: alignedAt(base, r.rel, pick), scale: base.scale, hidden: hidden ?? (iso ? false : base.hidden), smooth: base.smooth, exact: base.exact, angle,
  };
}

/**
 * Kesit görünüşü: ana görünüşte çizilen kesit çizgisi (p1, p2; çizim koordinatı) ve yerleştirme noktası.
 * Kesit düzlemi çizgiyi ve ana görünüşün bakış yönünü içerir; normali kesit görünüşüne bakan göze doğrudur (atılan taraf).
 * Bakış yönü, izdüşüm görünüşleriyle aynı kuralla yerleşimden seçilir (1. açıda çizginin altına konan kesit yukarıdan bakar).
 */
export function sectionDef(base, p1, p2, pick, { angle = base.angle || 'first', id = newViewId() } = {}) {
  const B = viewBasisFor(base.dir, base.up);
  const toModel = (q) => add(add(base.c, scl(B.u, (q[0] - base.at[0]) / base.scale)), scl(B.v, (q[1] - base.at[1]) / base.scale));
  const P1 = toModel(p1), P2 = toModel(p2);
  const d = [P2[0] - P1[0], P2[1] - P1[1], P2[2] - P1[2]];
  let n = unit(cross(d, B.w));
  if (!n) return null;
  const r = relationFromOffset(pick[0] - base.at[0], pick[1] - base.at[1], angle);
  const rel = r && r.rel !== 'iso' ? r.rel : (Math.abs(dot(n, B.v)) > Math.abs(dot(n, B.u)) ? 'top' : 'left');
  const rv = relationView(B, rel);
  const wv = neg(rv.dir); // kesit görünüşünde göze doğru
  if (dot(n, wv) < 0) n = neg(n);
  const plane = { n: n.map(r12), c: r12(dot(n, P1)) };
  // çizgi ilişkiye dik değilse (eğik kesit) görünüş doğrudan düzlem normalinden kurulur
  const view = Math.abs(dot(n, wv)) > 1 - 1e-9 ? rv : { dir: neg(n), up: rv.up };
  return {
    v: VIEW_VERSION, id, kind: 'section', parent: base.id, rel, src: [...base.src], dir: view.dir.map(r12), up: view.up.map(r12), c: base.c.slice(),
    at: alignedAt(base, rel, pick), scale: base.scale, hidden: false, smooth: base.smooth, exact: base.exact, angle, section: plane,
  };
}

// ------------------------------------------------------------------ kaynaklar, imza, durum

/** FNV-1a 64 (iki 32 bit) — kriptografik değil, yalnız değişiklik algılama */
export function fnv(str) {
  let h1 = 0x811c9dc5, h2 = 0x9747b28c;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ ch, 0x01000193) ^ (h2 >>> 15);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0') + ':' + str.length.toString(36);
}

/** Görünüşün girdisinin imzası: kaynak katıların geometrisi (B-rep ya da ağ) + dönüşüm + görünüş parametreleri */
export function viewSig(def, solids) {
  const parts = [JSON.stringify([def.dir, def.up, def.c, def.scale, !!def.hidden, !!def.smooth, !!def.exact, def.section || null])];
  for (const e of solids) parts.push(e.uid || '', hasBrep(e) ? fnv(e.brep) : fnv(e.mesh || ''), JSON.stringify(e._xf || null));
  return fnv(parts.join('|'));
}

/** Çizimdeki görünüşler: Map(id → {def, ids: number[]}) (çizim sırasıyla) */
export function collectViews(doc) {
  const out = new Map();
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    const d = e?.vcView;
    if (!d || typeof d.id !== 'string') continue;
    let r = out.get(d.id);
    if (!r) { r = { def: d, ids: [] }; out.set(d.id, r); }
    r.ids.push(id);
  }
  return out;
}

/** UID → VSOLID varlığı (model) */
export function solidsByUid(doc) {
  const m = new Map();
  for (const id of doc.order) { const e = doc.items.get(id)?.e; if (isSolid(e) && e.uid) m.set(e.uid, e); }
  return m;
}

/**
 * Görünüş durumu: 'detached' (kaynak katılardan biri yok), 'stale' (kaynak değişmiş), 'ok'.
 * @returns {{state: string, missing: string[], solids: object[]}}
 */
export function viewStatus(doc, def, byUid = solidsByUid(doc)) {
  const solids = [], missing = [];
  for (const u of def.src || []) { const e = byUid.get(u); if (e) solids.push(e); else missing.push(u); }
  if (missing.length || !solids.length) return { state: 'detached', missing, solids };
  return { state: viewSig(def, solids) === def.sig ? 'ok' : 'stale', missing, solids };
}

/**
 * document.commit sonrası kanca (registerTxHook after): bu adımda silinen bir VSOLID bir görünüşün kaynağıysa o görünüşün
 * varlıkları aynı geri alma adımında "kopuk" (vcView.detached = true) işaretlenir. Geri al işareti de kaldırır.
 * @returns {{id, before, after}[]|undefined}
 */
export function detachChanges(doc, changes) {
  let gone = null;
  for (const c of changes) {
    if (c.after == null && c.before?.type === 'VSOLID' && c.before.uid) (gone ||= new Set()).add(c.before.uid);
  }
  if (!gone) return undefined;
  const extra = [];
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    const d = e?.vcView;
    if (!d || d.detached || !(d.src || []).some((u) => gone.has(u))) continue;
    const after = JSON.parse(JSON.stringify(e));
    after.vcView.detached = true;
    extra.push({ id, before: JSON.parse(JSON.stringify(e)), after });
  }
  return extra.length ? extra : undefined;
}

// ------------------------------------------------------------------ hesap (kesin ya da ağ)

/** Kaynak katıların dünya sınır kutusu merkezi (görünüşler arası ortak referans noktası) */
export function refPoint(solids) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const e of solids) {
    const bb = meshBBox(solidWorldMesh(e));
    if (!bb) continue;
    for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], bb[k]); b[k + 3] = Math.max(b[k + 3], bb[k + 3]); }
  }
  if (!Number.isFinite(b[0])) return [0, 0, 0];
  return [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2].map(r12);
}

function meshSoup(solids) {
  const parts = solids.map((e) => {
    const m = solidWorldMesh(e), P = m.pos, T = m.tri, out = new Float64Array(T.length * 3);
    for (let i = 0; i < T.length; i++) { const k = T[i] * 3; out[i * 3] = P[k]; out[i * 3 + 1] = P[k + 1]; out[i * 3 + 2] = P[k + 2]; }
    return out;
  });
  const all = new Float64Array(parts.reduce((s, a) => s + a.length, 0));
  let o = 0; for (const a of parts) { all.set(a, o); o += a.length; }
  return all;
}

/** Kesin yol kullanılabilir mi: her kaynakta geçerli B-rep var ve çalışma zamanı verilmiş */
export const canExact = (solids, rt) => !!rt && solids.length > 0 && solids.every(hasBrep);

/**
 * Görünüş öğeleri (model birimi, ölçeksiz, referans noktasına göre). Yalnız-ağ katılarda (ya da rt yoksa) src/hlr.js.
 * @param {object} def görünüş tanımı
 * @param {object[]} solids kaynak VSOLID'ler
 * @param {{rt?: object, hlr?: (input) => Promise<object>|object}} o hlr: ağ HLR çalıştırıcısı (varsayılan computeHLR satır içi)
 * @returns {Promise<{items, regions, engine: 'brep'|'mesh', stats}>}
 */
export async function computeViewItems(def, solids, { rt = null, hlr = null } = {}) {
  const B = viewBasisFor(def.dir, def.up);
  const exact = def.exact !== false && canExact(solids, rt);
  if (exact) {
    return rt.withScope(async (s) => {
      const hs = [];
      for (const e of solids) hs.push(await loadShape(s, e));
      let h = hs.length === 1 ? hs[0] : await s.call('makeCompound', hs);
      let regions = [];
      if (def.section) {
        const sec = await sectionExact(s, h, { plane: def.section, basis: B, origin: def.c });
        regions = sec.regions;
        h = await cutAway(s, h, def.section);
      }
      const r = await projectExact(s, h, { basis: B, origin: def.c, hidden: !!def.hidden && !def.section, smooth: !!def.smooth });
      return { items: r.items, regions, engine: 'brep', stats: r.stats };
    });
  }
  const soup = meshSoup(solids);
  if (def.section) {
    const sec = sectionMesh(soup, def.section, { basis: B });
    const ox = dot(def.c, B.u), oy = dot(def.c, B.v);
    const prims = sec.loops.map((L) => ({ t: 'poly', pts: L.pts2.map(([x, y]) => [x - ox, y - oy]), closed: !!L.closed }));
    const items = cleanupItems(prims.map((g) => ({ vis: true, kind: 'sharp', g })), 1e-9);
    return { items, regions: hatchRegions(chainLoops(prims, 1e-9)), engine: 'mesh', stats: { loops: sec.loops.length } };
  }
  const input = { tris: soup, dir: def.dir, up: def.up, featureAngle: 30, hidden: !!def.hidden };
  const res = await (hlr ? hlr(input) : computeHLR(input));
  return { items: meshHlrItems(res, B, def.c), regions: [], engine: 'mesh', stats: res.stats };
}

// ------------------------------------------------------------------ varlıklar

/**
 * Görünüş öğeleri → 2B varlıklar: LINE / CIRCLE / ARC / ELLIPSE / SPLINE / LWPOLYLINE; görünür VISIBLE, gizli HIDDEN
 * katmanında; kesit bölgeleri ANSI31 HATCH (VC-KESIT; sınır bulge'lı, alan kesin). Her varlık vcView taşır.
 * Yerleşim: çizim noktası = at + scale · (x, y).
 */
export function viewEntities(items, regions, def, { layers = VIEW_LAYERS } = {}) {
  const k = def.scale || 1, [ax, ay] = def.at;
  const P = (p) => ({ x: r12(ax + k * p[0]), y: r12(ay + k * p[1]), z: 0 });
  const ext = itemsExtents(items);
  const diag = ext ? Math.hypot(ext[2] - ext[0], ext[3] - ext[1]) * k : 1;
  const lts = +Math.max(1e-6, (diag / (150 * HIDDEN_PERIOD)) * 1.5).toPrecision(4);
  const tag = () => ({ vcView: JSON.parse(JSON.stringify(def)) });
  const out = [];
  for (const it of items) {
    const g = it.g;
    const base = { layer: it.vis ? layers.visible : layers.hidden, colorIndex: 256, ...(it.vis ? {} : { lineTypeScale: lts }) };
    let e = null;
    switch (g.t) {
      case 'line': e = { type: 'LINE', startPoint: P(g.a), endPoint: P(g.b) }; break;
      case 'circle': e = { type: 'CIRCLE', center: P(g.c), radius: r12(g.r * k), extrusionDirection: { x: 0, y: 0, z: 1 } }; break;
      case 'arc': e = { type: 'ARC', center: P(g.c), radius: r12(g.r * k), startAngle: g.a0, endAngle: g.a1, extrusionDirection: { x: 0, y: 0, z: 1 } }; break;
      case 'ellipse': e = { type: 'ELLIPSE', center: P(g.c), majorAxisEndPoint: { x: r12(g.m[0] * k), y: r12(g.m[1] * k), z: 0 }, axisRatio: g.ratio, startAngle: g.a0, endAngle: g.a1, extrusionDirection: { x: 0, y: 0, z: 1 } }; break;
      case 'spline': e = { type: 'SPLINE', flag: 8 | (g.weights ? 4 : 0), degree: g.degree, knots: g.knots.slice(), controlPoints: g.poles.map(P), ...(g.weights ? { weights: g.weights.slice() } : {}) }; break;
      case 'poly': e = { type: 'LWPOLYLINE', flag: g.closed ? 1 : 0, elevation: 0, vertices: g.pts.map((p) => { const q = P(p); return { x: q.x, y: q.y, bulge: 0 }; }) }; break;
      default: break;
    }
    if (e) out.push({ ...e, ...base, ...tag() });
  }
  for (const R of regions || []) {
    const V = (v) => v.map((q) => ({ x: r12(ax + k * q.x), y: r12(ay + k * q.y), bulge: q.bulge || 0 }));
    out.push({ ...ansi31(([R.outer, ...R.holes]).map(V), diag), layer: layers.section, ...tag() });
  }
  return out;
}

/** ANSI31 tarama (45°, aralık köşegen/40; bulge'lı sınır: hasBulge) */
function ansi31(loops, diag) {
  const sp = Math.max(1e-6, diag / 40), sc = sp / 3.175, d = 3.175 * sc, a = Math.PI / 4;
  return {
    type: 'HATCH', colorIndex: 256, patternName: 'ANSI31', solidFill: 0, associativity: 0, hatchStyle: 0, patternType: 1, patternAngle: 0, patternScale: +sc.toPrecision(6),
    numberOfBoundaryPaths: loops.length,
    boundaryPaths: loops.map((v, i) => ({ boundaryPathTypeFlag: i === 0 ? 3 : 2, hasBulge: v.some((q) => q.bulge), isClosed: true, numberOfVertices: v.length, vertices: v })),
    numberOfDefinitionLines: 1, definitionLines: [{ angle: a, base: { x: 0, y: 0 }, offset: { x: -Math.sin(a) * d, y: Math.cos(a) * d }, numberOfDashLengths: 0, dashLengths: [] }],
    extrusionDirection: { x: 0, y: 0, z: 1 },
  };
}

/** Varlıkların sınırları (vcView'siz düz geometriden; uçlar ve merkez±yarıçap) */
export function entitiesExtents(ents) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const g = (x, y) => { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; };
  for (const e of ents) {
    if (e.type === 'LINE') { g(e.startPoint.x, e.startPoint.y); g(e.endPoint.x, e.endPoint.y); }
    else if (e.type === 'CIRCLE' || e.type === 'ARC') { g(e.center.x - e.radius, e.center.y - e.radius); g(e.center.x + e.radius, e.center.y + e.radius); }
    else if (e.type === 'ELLIPSE') { const r = Math.hypot(e.majorAxisEndPoint.x, e.majorAxisEndPoint.y); g(e.center.x - r, e.center.y - r); g(e.center.x + r, e.center.y + r); }
    else if (e.type === 'SPLINE') for (const p of e.controlPoints) g(p.x, p.y);
    else if (e.vertices) for (const v of e.vertices) g(v.x, v.y);
    else if (e.boundaryPaths) for (const b of e.boundaryPaths) for (const v of b.vertices) g(v.x, v.y);
  }
  return x0 <= x1 ? [x0, y0, x1, y1].map(r12) : null;
}

/**
 * Görünüşü üretir: öğeler hesaplanır, varlıklar kurulur, tanım güncellenir (engine, sig, ext, n).
 * @returns {Promise<{ents: object[], def: object, engine: string, items, regions}>}
 */
export async function buildView(def0, solids, o = {}) {
  const r = await computeViewItems(def0, solids, o);
  const def = { ...def0, engine: r.engine, sig: viewSig(def0, solids) };
  delete def.detached;
  let ents = viewEntities(r.items, r.regions, def, o);
  def.n = ents.length;
  def.ext = entitiesExtents(ents);
  ents = viewEntities(r.items, r.regions, def, o); // tanımın son hâli her varlıkta
  return { ents, def, engine: r.engine, items: r.items, regions: r.regions };
}

const stripIdent = (e) => { const { uid: _u, handle: _h, ...rest } = e; return rest; };
/** İki varlık listesi kimlik alanları (uid, handle) dışında aynı mı */
export function sameEntities(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (JSON.stringify(stripIdent(a[i])) !== JSON.stringify(stripIdent(b[i]))) return false;
  return true;
}

/**
 * GORUNUSGUNCELLE değişiklikleri. Kaynak silinmişse görünüş kopuk işaretlenir (yeniden üretilmez); kaynak ya da
 * parametre değişmişse yeniden üretilir (kullanıcı görünüşü taşıdıysa yeni konumu korunur). Model değişmemişse hiçbir
 * değişiklik üretilmez.
 * @param {{rt?, hlr?, only?: Set<string>, newId?: () => number}} o  only: yalnız bu görünüş kimlikleri
 * @returns {Promise<{changes: object[], updated: string[], unchanged: string[], detached: string[], engines: object}>}
 */
export async function updateViewChanges(doc, o = {}) {
  const views = collectViews(doc);
  const byUid = solidsByUid(doc);
  const changes = [], updated = [], unchanged = [], detached = [], engines = {};
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const newId = o.newId || (() => { throw new Error('newId'); });
  for (const [vid, { def, ids }] of views) {
    if (o.only && !o.only.has(vid)) continue;
    const st = viewStatus(doc, def, byUid);
    if (st.state === 'detached') {
      detached.push(vid);
      if (!def.detached) for (const id of ids) { const e = doc.items.get(id).e; const after = clone(e); after.vcView.detached = true; changes.push({ id, before: clone(e), after }); }
      continue;
    }
    const intact = ids.length === def.n;
    // kullanıcı görünüşü bütün olarak taşıdıysa (boyut aynı, yer farklı) yeni konum korunur
    let at = def.at;
    if (intact && def.ext) {
      const cur = entitiesExtents(ids.map((id) => doc.items.get(id).e));
      if (cur) {
        const dw = (cur[2] - cur[0]) - (def.ext[2] - def.ext[0]), dh = (cur[3] - cur[1]) - (def.ext[3] - def.ext[1]);
        const tol = 1e-9 * Math.max(1, Math.abs(cur[2]), Math.abs(cur[3]));
        if (Math.abs(dw) <= tol * 10 && Math.abs(dh) <= tol * 10) at = [r12(def.at[0] + cur[0] - def.ext[0]), r12(def.at[1] + cur[1] - def.ext[1])];
      }
    }
    const moved = at[0] !== def.at[0] || at[1] !== def.at[1];
    if (st.state === 'ok' && intact && !moved && !def.detached) { unchanged.push(vid); continue; }
    const built = await buildView({ ...def, at }, st.solids, o);
    engines[vid] = built.engine;
    const curEnts = ids.map((id) => doc.items.get(id).e);
    if (sameEntities(curEnts, built.ents)) { unchanged.push(vid); continue; }
    for (const id of ids) changes.push({ id, before: clone(doc.items.get(id).e), after: null });
    for (const e of built.ents) changes.push({ id: newId(), before: null, after: e });
    updated.push(vid);
  }
  return { changes, updated, unchanged, detached, engines };
}
