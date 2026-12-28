// İlişkisel ölçü (DIMASSOC = 2) — saf mantık, DOM yok.
// Kayıt/komutlar: src/ext/annot.js (DIMREASSOCIATE, DIMDISASSOCIATE) · belge: docs/features/annot.md · testler: tests/dimassoc.test.js
//
// Ölçünün tanım noktaları kalıcı UID'lerle (src/uid.js) geometriye bağlanır. İlişki kaydı e._dassoc:
//   { v:1, r:[ref|null, …] }   r[i] → dimSlots(e)[i] (ölçü türüne göre tanım noktası yuvası)
//   ref = { u:uid, s:'end'|'mid'|'cen'|'qua'|'nod'|'ins'|'int'|'nea', i?:sayı, t?:sayı, u2?:uid, k?:1 }
//     s 'end' i: uç / köşe sırası · 'mid' i: parça sırası · 'cen' daire/yay merkezi · 'qua' i: çeyrek (0…3)
//     'nod' nokta · 'ins' ekleme noktası · 'int' u ile u2'nin kesişimi (önceki konuma en yakın kök)
//     'nea' t: nesne üzerinde parametre (çizgi: 0…1 oranı, yay/daire: açı [rad], polyline: parça + oran)
//     k = 1 → "kopuk": başvurulan nesne silindi ya da nokta artık çözülemiyor (ölçü olduğu yerde kalır)
// Akış (src/hatchassoc.js deseni): document.commit → registerTxHook.after → dimAssocAfterCommit. Değişen / silinen
// nesneye bağlı ölçüler yeniden hesaplanır; değişiklikler AYNI geri alma adımına eklenir (tek geri al).
import { isTiltedOcs, ocsMatrix, ocsInverse, ocsApply, planeCopy } from './ocs.js';
import { validUid } from './uid.js';
import { replacedPairs } from './replaced.js';
import { entityShapes, extIntersectionsAll, onShape } from './snaps.js';
import { polyReindexed, reindexed } from './polyremap.js';
import { t, tc } from './i18n.js';

const clone = (o) => (o == null ? o : structuredClone(o));
const TAU = Math.PI * 2;
const P3 = (p) => ({ x: p[0], y: p[1], z: 0 });
const xy = (p) => (p && Number.isFinite(p.x) && Number.isFinite(p.y) ? [p.x, p.y] : null);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
// Çizim birimindeki toleransa yalnız kayan nokta yuvarlama payını ekle.
const pointTol = (p, base = 1e-6) => base + 32 * Number.EPSILON * Math.max(Math.abs(p[0]), Math.abs(p[1]));
const normA = (a) => { a %= TAU; return a < 0 ? a + TAU : a; };

/** Bağlanabilir hedef türleri (ölçü, yazı vb. değil) */
export const ASSOC_TARGETS = new Set(['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'POINT', 'INSERT', 'ELLIPSE']);
/** Yakalama türü önceliği (aynı uzaklıkta önce gelen seçilir). Merkez ortadan öncedir: deliğin eksen çizgisi uzatılınca ölçü kaymaz */
export const SNAP_ORDER = ['end', 'cen', 'mid', 'qua', 'nod', 'ins', 'int', 'nea'];
export const SNAP_TR = { end: t('uç'), mid: t('orta'), cen: t('merkez'), qua: t('çeyrek'), nod: tc('yakalama', 'nokta'), ins: t('ekleme'), int: t('kesişim'), nea: t('yakın') };

// ============================================================ ölçü yuvaları
/** Alanlar arası ölçü (kâğıtta ölçü, pencerede model noktası): src/layout/transdim.js doldurur */
export const TRANS = { find: null, resolve: null, scale: null };

/** Ölçünün tür anahtarı; null: desteklenmez */
export function dimKind(e) {
  if (e?.type !== 'DIMENSION' || !e._native || e._xf) return null;
  if (e._kind) return ['rad', 'dia', 'jog', 'ang', 'arclen', 'ord'].includes(e._kind) ? e._kind : null;
  return e.subDefinitionPoint1 && e.subDefinitionPoint2 && ((e.dimensionType ?? 0) & 15) <= 1 ? 'lin' : null;
}

/**
 * Tanım noktası yuvaları: [{key, obj?}] — obj: nokta değil nesne (yarıçap/çap ölçüsünde daire/yay merkezi + yarıçap)
 * @returns {{key:string, obj?:boolean, label:string}[]}
 */
export function dimSlots(e) {
  switch (dimKind(e)) {
    case 'lin': return [{ key: 'subDefinitionPoint1', label: t('1. uzatma çizgisi başlangıcı') }, { key: 'subDefinitionPoint2', label: t('2. uzatma çizgisi başlangıcı') }];
    case 'rad': case 'dia': case 'jog': return [{ key: 'centerPoint', obj: true, label: t('daire / yay') }];
    case 'ang': case 'arclen': return [{ key: 'centerPoint', label: t('açı köşesi') }, { key: 'firstPoint', label: t('1. kol noktası') }, { key: 'arcPoint', label: t('2. kol noktası') }];
    case 'ord': return [{ key: 'firstPoint', label: tc('ölçü', 'nokta') }];
    default: return [];
  }
}
export const isAssocCapable = (e) => dimSlots(e).length > 0;

/** İlişki kaydının etkin başvuruları (kopuk dahil) */
export const assocRefs = (a) => (a?.r || []).filter(Boolean);
/** İlişkinin başvurduğu tüm UID'ler */
export function assocUids(a) {
  const out = [];
  for (const r of assocRefs(a)) { if (r.u) out.push(r.u); if (r.u2) out.push(r.u2); }
  return out;
}
/** Kopuk yuva sayısı */
export const brokenCount = (a) => assocRefs(a).filter((r) => r.k).length;
/** İlişkili mi (en az bir yuva bağlı, kopuk olmayan) */
export const isAssociated = (e) => assocRefs(e?._dassoc).some((r) => !r.k);

// ============================================================ nesne yakalama noktaları
function arcPt(c, r, a) { return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]; }
const flipX = (e) => (e.extrusionDirection?.z < -0.5 ? -1 : 1);
function polyVerts(e) {
  const f = flipX(e);
  return (e.vertices || []).filter((v) => !(v.flag & 16)).map((v) => ({ x: (v.vertex || v).x * f, y: (v.vertex || v).y, b: e.type === 'POLYLINE3D' ? 0 : (+v.bulge || 0) * f }));
}
function bulgeMid(a, b, bulge) {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  if (Math.abs(bulge) < 1e-9) return [mx, my];
  return [mx + (bulge * (b.y - a.y)) / 2, my - (bulge * (b.x - a.x)) / 2];
}

/**
 * Nesnenin bağlanabilir noktaları (dünya koordinatı).
 * @returns {{s:string, i:number, x:number, y:number, r?:number}[]}
 */
export function refPoints(e) {
  if (!e || e._xf || !ASSOC_TARGETS.has(e.type)) return [];
  if (e.type !== 'INSERT' && isTiltedOcs(e)) { const M = ocsMatrix(e); return refPoints(planeCopy(e)).map((q) => { const [x, y] = ocsApply(M, [q.x, q.y]); return { ...q, x, y }; }); } // eğik düzlem: izdüşüm yerinde
  const out = [];
  const add = (s, i, p, extra) => { if (p && Number.isFinite(p[0]) && Number.isFinite(p[1])) out.push({ s, i, x: p[0], y: p[1], ...extra }); };
  switch (e.type) {
    case 'LINE': {
      const a = xy(e.startPoint), b = xy(e.endPoint);
      if (!a || !b) break;
      add('end', 0, a); add('end', 1, b); add('mid', 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      break;
    }
    case 'CIRCLE': case 'ARC': {
      const sh = entityShapes(e)?.[0];
      if (!sh) break;
      add('cen', 0, sh.c, { r: sh.r });
      if (e.type === 'ARC') { add('end', 0, arcPt(sh.c, sh.r, sh.a0)); add('end', 1, arcPt(sh.c, sh.r, sh.a1)); add('mid', 0, arcPt(sh.c, sh.r, (sh.a0 + sh.a1) / 2)); }
      for (let q = 0; q < 4; q++) { const a = (q * Math.PI) / 2; if (e.type === 'CIRCLE' || inArc(sh, a)) add('qua', q, arcPt(sh.c, sh.r, a)); }
      break;
    }
    case 'LWPOLYLINE': case 'POLYLINE2D': case 'POLYLINE3D': {
      const v = polyVerts(e);
      const closed = (e.flag & 1) === 1;
      v.forEach((q, i) => add('end', i, [q.x, q.y]));
      const n = v.length, segs = closed ? n : n - 1;
      for (let i = 0; i < segs && n >= 2; i++) {
        const a = v[i], b = v[(i + 1) % n];
        add('mid', i, bulgeMid(a, b, a.b));
        if (Math.abs(a.b) > 1e-9 && dist([a.x, a.y], [b.x, b.y]) > 0) { // yay parçasının merkezi
          const k = (1 - a.b * a.b) / (4 * a.b), c = [(a.x + b.x) / 2 - k * (b.y - a.y), (a.y + b.y) / 2 + k * (b.x - a.x)];
          add('cen', i, c, { r: dist(c, [a.x, a.y]) });
        }
      }
      break;
    }
    case 'POINT': add('nod', 0, xy(e.position)); break;
    case 'INSERT': add('ins', 0, e.insertionPoint && ocsApply(ocsMatrix(e), xy(e.insertionPoint))); break;
    case 'ELLIPSE': add('cen', 0, xy(e.center)); break;
    default: break;
  }
  return out;
}
function inArc(sh, a) { if (sh.full) return true; const d = normA(a - sh.a0); return d <= sh.a1 - sh.a0 + 1e-9; }

// ---------------------------------------------------------------- 'nea' parametresi
/** Noktanın nesne üzerindeki parametresi (ve uzaklığı); desteklenmeyen türde null */
export function paramOf(e, p) {
  if (!e || e._xf) return null;
  if (isTiltedOcs(e)) { // parametre düzlemde, uzaklık üstten görünüşte
    const V = ocsInverse(ocsMatrix(e)), r = V && paramOf(planeCopy(e), ocsApply(V, p)), q = r && pointAtParam(e, r.t);
    return q ? { t: r.t, d: dist(p, q) } : null;
  }
  if (e.type === 'LINE') {
    const a = xy(e.startPoint), b = xy(e.endPoint);
    if (!a || !b) return null;
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    if (!(L2 > 0)) return null;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
    return { t, d: dist(p, [a[0] + dx * t, a[1] + dy * t]) };
  }
  if (e.type === 'CIRCLE' || e.type === 'ARC') {
    const sh = entityShapes(e)?.[0];
    if (!sh) return null;
    const ang = Math.atan2(p[1] - sh.c[1], p[0] - sh.c[0]);
    if (!inArc(sh, ang)) return null;
    return { t: normA(ang), d: Math.abs(dist(p, sh.c) - sh.r) };
  }
  if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') {
    const v = polyVerts(e), n = v.length, closed = (e.flag & 1) === 1, segs = closed ? n : n - 1;
    let best = null;
    for (let i = 0; i < segs; i++) {
      const a = v[i], b = v[(i + 1) % n];
      if (Math.abs(a.b) > 1e-9) continue; // yay parçalarında 'nea' desteklenmez (uç / orta kullanılır)
      const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
      if (!(L2 > 0)) continue;
      const u = Math.max(0, Math.min(1, ((p[0] - a.x) * dx + (p[1] - a.y) * dy) / L2));
      const d = dist(p, [a.x + dx * u, a.y + dy * u]);
      if (!best || d < best.d) best = { t: i + u, d };
    }
    return best;
  }
  return null;
}
function pointAtParam(e, t) {
  if (isTiltedOcs(e)) { const q = pointAtParam(planeCopy(e), t); return q && ocsApply(ocsMatrix(e), q); }
  if (e.type === 'LINE') {
    const a = xy(e.startPoint), b = xy(e.endPoint);
    return a && b ? [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] : null;
  }
  if (e.type === 'CIRCLE' || e.type === 'ARC') {
    const sh = entityShapes(e)?.[0];
    if (!sh || (e.type === 'ARC' && !inArc(sh, t))) return null;
    return arcPt(sh.c, sh.r, t);
  }
  if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') {
    const v = polyVerts(e), n = v.length, closed = (e.flag & 1) === 1, segs = closed ? n : n - 1;
    const i = Math.min(Math.floor(t), segs - 1), u = t - i;
    if (!(i >= 0) || i >= segs || Math.abs(v[i].b) > 1e-9) return null;
    const a = v[i], b = v[(i + 1) % n];
    return [a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u];
  }
  return null;
}

// ---------------------------------------------------------------- kesişim
/** Nesnelerin gerçek (uzatılmamış) kesişimleri. prev: her parça ikilisinde önceki konuma yakın kök izlenir; o kök kalktıysa ötekine sıçranmaz */
function intersections(e1, e2, prev = null) {
  const s1 = entityShapes(e1), s2 = entityShapes(e2);
  if (!s1?.length || !s2?.length) return [];
  const out = [];
  for (const a of s1) for (const b of s2) {
    let r = extIntersectionsAll(a, b);
    if (prev && r.length > 1) r = [r.reduce((p, q) => (dist(q, prev) < dist(p, prev) ? q : p))];
    for (const p of r) if (onShape(a, p) && onShape(b, p)) out.push(p);
  }
  return out;
}

// ============================================================ başvuru çözümü
/** UID → öğe dizini */
export function uidIndex(doc) {
  const m = new Map();
  for (const it of doc.items.values()) if (it.e?.uid) m.set(it.e.uid, it);
  m.doc = doc;
  return m;
}

/**
 * Başvurunun şimdiki konumu.
 * @param {object} ref
 * @param {Map} byUid uid → {e}
 * @param {number[]|null} prev önceki konum ('int' kökü seçimi için)
 * @returns {{p:number[], r?:number}|null}
 */
export function resolveRef(ref, byUid, prev = null) {
  if (!ref?.u) return null;
  if (ref.v) return TRANS.resolve?.(ref, byUid?.doc, prev) || null;
  const it = byUid.get(ref.u);
  if (!it?.e) return null;
  const e = it.e;
  if (ref.s === 'int') {
    const o = byUid.get(ref.u2);
    if (!o?.e) return null;
    const pts = intersections(e, o.e, prev);
    if (!pts.length) return null;
    if (!prev) return { p: pts[0] };
    let best = pts[0];
    for (const p of pts) if (dist(p, prev) < dist(best, prev)) best = p;
    return { p: best };
  }
  if (ref.s === 'nea') { const p = pointAtParam(e, +ref.t || 0); return p ? { p } : null; }
  const q = refPoints(e).find((x) => x.s === ref.s && x.i === (ref.i || 0));
  return q ? { p: [q.x, q.y], ...(q.r != null ? { r: q.r } : {}) } : null;
}

/** Merkezi kendi kutusunun dışında kalan yaylar (kısa yay, polyline'ın yay parçası): kutu sorgusu bunları merkezden bulamaz */
function farCenters(doc) {
  const out = [];
  for (const it of doc.items.values()) {
    const e = it.e;
    if (!['ARC', 'LWPOLYLINE', 'POLYLINE2D', 'ELLIPSE'].includes(e?.type) || e._xf || !validUid(e.uid) || !it.bbox) continue;
    if (/POLYLINE/.test(e.type) && !e.vertices?.some((v) => v.bulge)) continue;
    const b = it.bbox;
    if (refPoints(e).some((q) => q.s === 'cen' && (q.x < b[0] || q.x > b[2] || q.y < b[1] || q.y > b[3]))) out.push(it.id);
  }
  return out;
}

/**
 * Noktadaki bağlantı adayı: önce nesne noktaları (uç, orta, merkez…), sonra iki nesnenin kesişimi, sonra nesne üzerinde
 * en yakın nokta (parametreli). obj: yalnız daire/yay merkezi (yarıçap/çap ölçüsü).
 * @returns {object|null} ref (u, s, i?, t?, u2?) + {d}: bulunan noktaya uzaklık
 */
export function findRefAt(doc, p, { tol = null, exclude = null, obj = false, byUid = null, radius = null, cache = {} } = {}) {
  const T = tol ?? pointTol(p);
  const cand = [];
  const ids = doc.query ? doc.query(p[0] - T, p[1] - T, p[0] + T, p[1] + T) : [...doc.items.keys()];
  const near = [];
  const scan = (ids, cenOnly) => { for (const id of ids) {
    if (exclude?.has(id)) continue;
    const it = doc.items.get(id);
    const e = it?.e;
    if (!e || !validUid(e.uid) || !ASSOC_TARGETS.has(e.type) || e._xf) continue;
    if (doc.isVisible && it.prims && !doc.isVisible(it)) continue;
    if (!cenOnly) near.push(it);
    for (const q of refPoints(e)) {
      if ((obj || cenOnly) && q.s !== 'cen') continue;
      if (obj && !(q.r > 0)) continue; // elipsin yarıçapı yok
      if (obj && radius > 0 && Math.abs(q.r - radius) > 1e-6 * radius) continue;
      const d = Math.hypot(q.x - p[0], q.y - p[1]);
      if (d <= T) cand.push({ u: e.uid, s: q.s, i: q.i, d, o: SNAP_ORDER.indexOf(q.s) });
    }
  } };
  scan(ids);
  if (!cand.length && doc.query) scan(cache.far ||= farCenters(doc), true);
  if (obj) {
    // yarıçap/çap ölçüsü: tanım noktası merkezde olmayabilir (ölçünün kendi merkezi); daire üzerinde de olabilir
    if (!cand.length && radius == null) {
      for (const it of near) {
        const e = it.e;
        if (e.type !== 'CIRCLE' && e.type !== 'ARC') continue;
        const sh = entityShapes(e)?.[0];
        if (sh?.t === 'arc' && Math.abs(dist(p, sh.c) - sh.r) <= T) cand.push({ u: e.uid, s: 'cen', i: 0, d: Math.abs(dist(p, sh.c) - sh.r), o: 2 });
      }
    }
  } else if (!cand.length) {
    for (let a = 0; a < near.length; a++) for (let b = a + 1; b < near.length; b++) {
      for (const q of intersections(near[a].e, near[b].e)) {
        const d = dist(q, p);
        if (d <= T) cand.push({ u: near[a].e.uid, u2: near[b].e.uid, s: 'int', d, o: 6 });
      }
    }
    if (!cand.length) {
      for (const it of near) {
        const r = paramOf(it.e, p);
        if (r && r.d <= T) cand.push({ u: it.e.uid, s: 'nea', t: r.t, d: r.d, o: 7 });
      }
    }
  }
  if (!cand.length) return null;
  cand.sort((x, y) => (Math.abs(x.d - y.d) <= T * 1e-3 ? x.o - y.o : x.d - y.d));
  const best = cand[0];
  const ref = { u: best.u, s: best.s };
  if (best.i) ref.i = best.i;
  if (best.s === 'nea') ref.t = best.t;
  if (best.u2) ref.u2 = best.u2;
  void byUid;
  return { ...ref, d: best.d };
}
/**
 * Bağlı polyline'ın köşe sırası değişti (YUVARLA, PAH, köşe ekle / sil, ters çevir, KIRP): başvuru eski yerindeki noktaya geçer.
 * Noktanın aynı türden karşılığı yoksa polyline üzerindeki yerine ('nea') bağlanır; nokta artık polyline'da değilse null (kopuk).
 */
export function remapRef(ref, before, after, { radius = 0, ends = false } = {}) {
  if (ref.u2 || !['end', 'mid', 'cen', 'nea'].includes(ref.s) || !polyReindexed(before, after)) return ref;
  const pts = refPoints(before), old = ref.s === 'nea' ? pointAtParam(before, +ref.t || 0) : pts.filter((q) => q.s === ref.s && q.i === (ref.i || 0)).map((q) => [q.x, q.y])[0];
  if (!old) return null;
  const hit = refOnPoly(ref, after, old, radius), { i, ...head } = ref;
  if ((!hit || hit.s !== ref.s) && ends && ref.s === 'end' && !(before.flag & 1) && !(after.flag & 1)) { // kırpılan uç: ölçü yeni ucu izler
    if (!i) return head;
    if (i === polyVerts(before).length - 1) return { ...head, i: polyVerts(after).length - 1 };
  }
  return hit;
}
/** Başvurunun polyline e üzerinde p noktasındaki hâli: aynı türden nokta, yoksa 'nea'; nokta polyline'da değilse null */
export function refOnPoly(ref, e, p, radius = 0) {
  const { i: i0, t: t0, ...head } = ref, T = pointTol(p);
  void i0; void t0;
  const q = ref.s === 'nea' ? null : refPoints(e).find((x) => x.s === ref.s && dist([x.x, x.y], p) <= T && (!(radius > 0) || Math.abs(x.r - radius) <= 1e-6 * radius));
  if (q) return { ...head, ...(q.i ? { i: q.i } : {}) };
  if (ref.s === 'cen') return null;
  const w = paramOf(e, p);
  return w && w.d <= T ? { ...head, s: 'nea', t: w.t } : null;
}
/** Silinen nesnedeki noktayı (aynı türden, yarıçapta aynı yarıçapla) taşıyan nesneye başvuru; yoksa null. ents: aynı adımda eklenen / değişen nesneler */
export function heirRef(ents, ref, p, radius = 0) {
  const T = pointTol(p);
  for (const e of ents) for (const q of refPoints(e)) if (q.s === ref.s && dist([q.x, q.y], p) <= T && (!(radius > 0) || Math.abs(q.r - radius) <= 1e-6 * radius)) return { u: e.uid, s: q.s, ...(q.i ? { i: q.i } : {}) };
  return null;
}
const stripD = (r) => { if (!r) return null; const { d, ...ref } = r; void d; return ref; };

/**
 * Ölçünün tanım noktalarını (geçerli konumlarından) geometriye bağlar.
 * @param {object} doc
 * @param {object} e DIMENSION
 * @param {{exclude?:Set<number>, tol?:number, points?:(number[]|null)[]}} o points[i]: i. yuva için kullanıcının seçtiği nokta
 * @returns {{v:1, r:(object|null)[]}|null}
 */
export function associateDim(doc, e, o = {}) {
  const slots = dimSlots(e);
  if (!slots.length) return null;
  const r = slots.map((sl, i) => {
    const pt = o.points?.[i] || xy(e[sl.key]);
    if (!pt) return null;
    return stripD(findRefAt(doc, pt, { tol: o.tol, exclude: o.exclude, cache: o.cache, obj: !!sl.obj, radius: sl.obj && !o.points?.[i] ? e.radius : null }));
  });
  const x = r.every(Boolean) ? null : TRANS.find?.(doc, e, slots.map((sl, i) => o.points?.[i] || xy(e[sl.key])), o.tol);
  if (x) return { v: 1, r: x };
  return r.some(Boolean) ? { v: 1, r } : null;
}

// ============================================================ yeniden hesaplama
const sameVec = (a, b, tol) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol;
const addV = (p, d) => ({ ...p, x: p.x + d[0], y: p.y + d[1] });

/**
 * İlişkili ölçünün tanım noktalarını başvurularından yeniden hesaplar.
 * @param {object} e DIMENSION (_dassoc'lu)
 * @param {Map} byUid
 * @param {{deleted?:Set<string>}} o deleted: bu adımda silinen UID'ler (o yuvalar kopuk olur)
 * @returns {{after:object, broken:number, changed:boolean}|null} null: ilişki yok / desteklenmez
 */
export function recomputeDim(e, byUid, o = {}) {
  const a = e?._dassoc;
  const slots = dimSlots(e);
  if (!a?.r?.length || !slots.length) return null;
  const after = clone(e);
  const na = clone(a);
  let broken = 0;
  const oldP = slots.map((sl) => xy(e[sl.key]));
  const newP = oldP.slice();
  let radius = null;
  slots.forEach((sl, i) => {
    const ref = na.r[i];
    if (!ref) return;
    if (ref.k) { broken++; return; }
    const gone = o.deleted && (o.deleted.has(ref.u) || (ref.u2 && o.deleted.has(ref.u2)));
    const res = gone ? null : (o.resolve || resolveRef)(ref, byUid, oldP[i]);
    if (!res) { ref.k = 1; broken++; return; }
    newP[i] = res.p;
    if (sl.obj && res.r != null) radius = res.r;
  });
  if (broken && dimKind(e) === 'arclen') oldP.forEach((p, i) => { newP[i] = p; }); // üç nokta tek yayı tanımlar: biri kopunca son geçerli uzunluk kalır
  after._dassoc = na;
  const tol = Math.max(1e-9, ...oldP.filter(Boolean).map((p) => pointTol(p, 1e-9)));
  const kind = dimKind(e);
  const d = newP.map((p, i) => (p && oldP[i] ? [p[0] - oldP[i][0], p[1] - oldP[i][1]] : [0, 0]));
  slots.forEach((sl, i) => { if (newP[i]) after[sl.key] = { ...(e[sl.key] || {}), ...P3(newP[i]), z: e[sl.key]?.z || 0 }; });
  if (kind === 'lin') {
    const dl = e.definitionPoint;
    if (dl) {
      if (sameVec(d[0], d[1], tol)) {
        after.definitionPoint = addV(dl, d[0]);
        if (e.textPoint) after.textPoint = addV(e.textPoint, d[0]);
      } else if (((e.dimensionType ?? 0) & 15) === 1) {
        // hizalı: ölçü çizgisinin ölçülen doğruya dik uzaklığı korunur
        const [p1, p2] = oldP, [q1, q2] = newP;
        const L0 = dist(p1, p2), L1 = dist(q1, q2);
        if (L0 > 0 && L1 > 0) {
          const n0 = [-(p2[1] - p1[1]) / L0, (p2[0] - p1[0]) / L0], n1 = [-(q2[1] - q1[1]) / L1, (q2[0] - q1[0]) / L1];
          const off = (dl.x - p2[0]) * n0[0] + (dl.y - p2[1]) * n0[1];
          const along = (dl.x - p2[0]) * -n0[1] + (dl.y - p2[1]) * n0[0];
          after.definitionPoint = { ...dl, x: q2[0] + n1[0] * off - n1[1] * along, y: q2[1] + n1[1] * off + n1[0] * along };
          if (e.textPoint) { const t = after.definitionPoint; after.textPoint = addV(e.textPoint, [t.x - dl.x, t.y - dl.y]); }
        }
      }
      // döndürülmüş (yatay/düşey) ölçü: uçlar farklı taşınınca ölçü çizgisi yerinde kalır (AutoCAD gibi)
    }
  } else if (kind === 'rad' || kind === 'dia' || kind === 'jog') {
    const c0 = oldP[0], c1 = newP[0];
    if (c0 && c1 && e.arcPoint) {
      const v = [e.arcPoint.x - c0[0], e.arcPoint.y - c0[1]], L = Math.hypot(v[0], v[1]);
      const r0 = e.radius || 0, r1 = radius ?? r0;
      if (L > 0) {
        const nL = Math.max(L - r0 + r1, r1 * 0.2);
        after.arcPoint = { ...e.arcPoint, x: c1[0] + (v[0] / L) * nL, y: c1[1] + (v[1] / L) * nL };
      }
      after.radius = r1;
      for (const key of ['textPoint', '_txtPt', '_ovr', '_jogPt']) if (e[key]) after[key] = addV(e[key], d[0]);
    }
  } else if (kind === 'ang' || kind === 'arclen') {
    if (e.textPoint) after.textPoint = addV(e.textPoint, d[0]);
    if (e._txtPt) after._txtPt = addV(e._txtPt, d[0]);
  }
  const changed = JSON.stringify(after) !== JSON.stringify(e);
  return { after, broken, changed };
}

/** İlişkiyi kaldırılmış kopya */
export function disassociate(e) {
  const x = clone(e);
  delete x._dassoc;
  return x;
}

/** Başvurular ölçünün şimdiki noktalarıyla tutarlı mı (kopyalanmış ölçünün eski ilişkisi geçerli mi) */
export function consistentAssoc(doc, e, byUid = uidIndex(doc)) {
  const a = e?._dassoc, slots = dimSlots(e);
  if (!a?.r?.length || !slots.length) return false;
  let any = false;
  for (let i = 0; i < slots.length; i++) {
    const ref = a.r[i];
    if (!ref) continue;
    if (ref.k) return false;
    const p = xy(e[slots[i].key]);
    const res = resolveRef(ref, byUid, p);
    if (!res || !p || dist(res.p, p) > pointTol(p, 1e-7)) return false;
    any = true;
  }
  return any;
}

/** Adımdan sonra da yaşayan nesnelerin önceki ve sonraki hâli (kırpılan nesne sil + ekledir, UID'si aynıdır): [{key: uid, before, after}] */
export const sameEntities = (changes) => [
  ...changes.filter((c) => c?.before && c.after).map((c) => ({ key: c.after.uid, before: c.before, after: c.after })),
  ...replacedPairs(changes).map(({ del, add }) => ({ key: add.after.uid, before: del.before, after: add.after }))];

// ============================================================ geri alma adımı kancası
/**
 * commit() sonunda (registerTxHook.after): yeni ölçüleri bağlar, değişen/silinen geometriye bağlı ölçüleri yeniden
 * hesaplar, tek başına taşınan/düzenlenen ölçünün değişen yuvalarının ilişkisini kaldırır (AutoCAD gibi).
 * Eklenen ölçünün kaydı yerinde güncellenir (geri alma kaydı + canlı nesne); diğerleri dönen değişikliklerle aynı adıma girer.
 * @param {{mode?:number, onBroken?:(n:number)=>void, onRegen?:(n:number)=>void, onDropped?:(n:number)=>void}} ctx
 *   mode: DIMASSOC (2: yeni ölçüler bağlanır; 0/1: bağlanmaz)
 * @returns {{id:number, before:object, after:object}[]}
 */
export function dimAssocAfterCommit(doc, changes, ctx = {}) {
  if (!Array.isArray(changes) || !changes.length) return [];
  const mode = ctx.mode ?? 2;
  let byUid = null;
  const idx = () => (byUid ||= uidIndex(doc));
  const added = new Set(), cache = {};
  // (1) eklenen ölçüler: yeni çizilen (DIMASSOC=2) bağlanır; kopyalanan ölçünün ilişkisi tutarlı değilse yeniden aranır
  for (const c of changes) {
    if (!c || c.before != null || c.after == null || c.after.type !== 'DIMENSION') continue;
    const it = doc.items.get(c.id);
    if (!it?.e) continue;
    added.add(c.id);
    const had = !!c.after._dassoc;
    if (!isAssocCapable(it.e)) { if (had) { delete c.after._dassoc; delete it.e._dassoc; } continue; }
    if (had && consistentAssoc(doc, it.e, idx())) continue;
    const a = mode >= 2 ? associateDim(doc, it.e, { exclude: new Set([c.id]), cache }) : null;
    if (a) {
      const was = c.after._dassoc;
      c.after._dassoc = clone(a); it.e._dassoc = a;
      if (a.r[0]?.v) { TRANS.scale(c.after, was); if (it.e !== c.after) { it.e._lfac = c.after._lfac; it.e._dassoc = clone(c.after._dassoc); } doc._build?.(it); } // gösterilen değer model uzunluğu
    } else if (had) { delete c.after._dassoc; delete it.e._dassoc; }
  }
  // (2) dokunulan nesneler
  const touched = new Map(); // uid → silindi mi
  const selfDims = new Map(); // id → değişiklik (ölçünün kendisi düzenlendi)
  for (const c of changes) {
    if (!c || c.before == null) continue;
    const e = c.after || c.before;
    if (e?.type === 'DIMENSION') { if (c.after && c.before) selfDims.set(c.id, c); continue; }
    const u = c.after?.uid ?? c.before?.uid;
    if (u) touched.set(u, !c.after);
  }
  // kırpılan / koparılan nesne yaşıyor: ölçü yeni ucu izler; ölçülen nokta aynı adımda doğan öteki parçada kaldıysa oraya bağlanır
  const sources = new Map();
  for (const { del, add } of replacedPairs(changes)) if (add.after.type !== 'DIMENSION') {
    touched.set(add.after.uid, false);
    sources.set(add.after.uid, del.id);
  }
  const born = sources.size ? changes.filter((c) => c && c.before == null && c.after && !sources.has(c.after.uid)) : [];
  // silinen nesnenin ölçülen noktası aynı adımda eklenen ya da değişen bir nesnede aynı yerdeyse (BİRLEŞTİR, PEDIT Birleştir, yeniden kurulan nesne) ölçü ona geçer
  const deleted = new Set([...touched].filter(([, del]) => del).map(([u]) => u));
  let fresh = null;
  const heir = (ref, p, radius) => heirRef(fresh ||= changes.filter((c) => c?.after && c.after.type !== 'DIMENSION').map((c) => doc.items.get(c.id)?.e).filter((e) => e && validUid(e.uid)), ref, p, radius);
  const was = new Map(); // köşe sırası değişen polyline'lar: uid → önceki hâli
  for (const [u, [b]] of reindexed(sameEntities(changes))) was.set(u, b);
  const moved = (ref, slot, e, ends) => (was.has(ref.u) ? remapRef(ref, was.get(ref.u), idx().get(ref.u)?.e, { radius: slot.obj ? e.radius : 0, ends }) || { ...ref, k: 1 } : ref);
  const rebind = (e) => {
    const slots = dimSlots(e), old = e._dassoc.r, r = old.map((ref, i) => {
      const p = ref && !ref.k && (sources.has(ref.u) || deleted.has(ref.u)) && xy(e[slots[i]?.key]);
      if (!p) return ref && !ref.k && slots[i] ? moved(ref, slots[i], e, false) : ref;
      const T = pointTol(p);
      if (deleted.has(ref.u)) return heir(ref, p, slots[i].obj ? e.radius : 0) || ref;
      const now = resolveRef(ref, idx(), p);
      if (now && dist(now.p, p) <= T) return ref;
      for (const c of born) {
        if (c.splitFrom != null && c.splitFrom !== sources.get(ref.u)) continue;
        const x = doc.items.get(c.id)?.e;
        if (!x) continue;
        for (const q of refPoints(x)) if (q.s === ref.s && dist([q.x, q.y], p) <= T && (!slots[i].obj || !(e.radius > 0) || Math.abs(q.r - e.radius) <= 1e-6 * e.radius)) return { u: x.uid, s: q.s, ...(q.i ? { i: q.i } : {}) };
      }
      return moved(ref, slots[i], e, true);
    });
    return r.some((ref, i) => ref !== old[i]) ? { ...e, _dassoc: { ...e._dassoc, r } } : e; // hiçbiri öteki parçaya geçmedi: kayıt yok
  };
  /**
   * Ölçü nesnesiyle birlikte dönüştü (DÖNDÜR, AYNALA): dairenin çeyrekleri dünya eksenlerine göredir, aynalanan yayın uçları yer
   * değiştirir; aynı sıra numarası başka noktayı gösterir. Ölçünün kendi noktası nesnenin üzerindeyse başvuru oraya geçer.
   */
  const settle = (e) => {
    const slots = dimSlots(e), old = e._dassoc.r, r = old.map((ref, i) => {
      const p = ref && !ref.k && !ref.v && !ref.u2 && !slots[i]?.obj && xy(e[slots[i]?.key]), x = p && idx().get(ref.u)?.e;
      if (!x) return ref;
      const T = pointTol(p), pts = refPoints(x).filter((q) => q.s === ref.s), now = resolveRef(ref, idx(), p);
      if (now ? dist(now.p, p) <= T : ref.s !== 'nea') return ref; // 'nea' açısı aynalanan yayın dışında kalabilir
      const q = pts.find((w) => dist([w.x, w.y], p) <= T);
      if (q) return { u: ref.u, s: q.s, ...(q.i ? { i: q.i } : {}) };
      const w = ref.s === 'qua' || (ref.s === 'nea' && /^(CIRCLE|ARC)$/.test(x.type)) ? paramOf(x, p) : null;
      return w && w.d <= T ? { u: ref.u, s: 'nea', t: w.t } : ref;
    });
    return r.some((ref, i) => ref !== old[i]) ? { ...e, _dassoc: { ...e._dassoc, r } } : e;
  };
  if (!touched.size && !selfDims.size) return [];
  // dönen yay (açıklığı aynı): üzerindeki 'nea' noktası dünya açısında değil yayla birlikte kalır
  const spun = new Map(); // uid → dönme açısı
  const arcOf = (e) => entityShapes(isTiltedOcs(e) ? planeCopy(e) : e)?.[0];
  for (const c of changes) if (c?.before?.type === 'ARC' && c.after?.type === 'ARC') {
    const a = arcOf(c.before), b = arcOf(c.after);
    if (a && b && Math.abs(a.a1 - a.a0 - b.a1 + b.a0) < 1e-9 && Math.abs(Math.sin((b.a0 - a.a0) / 2)) > 1e-12) spun.set(c.after.uid, b.a0 - a.a0);
  }
  const spin = (e, self) => {
    const slots = dimSlots(e), r = e._dassoc.r.map((ref, i) => {
      if (ref?.s !== 'nea' || ref.k || ref.v || !spun.has(ref.u)) return ref;
      const p = self && xy(e[slots[i]?.key]), now = p && resolveRef(ref, idx());
      return now && dist(now.p, p) <= pointTol(p) ? ref : { ...ref, t: normA(ref.t + spun.get(ref.u)) }; // ölçü de döndü ve zaten yerinde
    });
    return { ...e, _dassoc: { ...e._dassoc, r } };
  };
  const out = [];
  let brokenN = 0, regenN = 0, droppedN = 0;
  const visit = (it) => {
    const a = it.e?.type === 'DIMENSION' && it.e._dassoc;
    if (!a || added.has(it.id)) return;
    const refs = assocUids(a);
    const hit = refs.some((u) => touched.has(u));
    const self = selfDims.get(it.id);
    if (!hit && !self) return;
    if (!isAssocCapable(it.e)) { out.push({ id: it.id, before: clone(it.e), after: disassociate(it.e) }); droppedN++; return; }
    let base = it.e;
    if (self && !hit && JSON.stringify(self.before._dassoc ?? null) !== JSON.stringify(base._dassoc ?? null)) return; // ilişki bu adımda açıkça değişti (DIMREASSOCIATE)
    if (self && !hit) {
      if (a.r.some((r) => r?.v) && consistentAssoc(doc, base, idx())) return; // penceresiyle birlikte taşındı
      // ölçü geometrisinden bağımsız düzenlendi: konumu değişen yuvaların ilişkisi kalkar (yazı/çizgi konumu serbest)
      const slots = dimSlots(base), na = clone(a);
      let n = 0;
      slots.forEach((sl, i) => {
        const p0 = xy(self.before[sl.key]), p1 = xy(base[sl.key]);
        if (na.r[i] && p0 && p1 && dist(p0, p1) > pointTol(p0, 1e-9)) { na.r[i] = null; n++; }
      });
      if (!n) return;
      if (a.r.some((r) => r?.v)) na.r = [];
      const after = clone(base);
      if (na.r.some(Boolean)) after._dassoc = na; else delete after._dassoc;
      out.push({ id: it.id, before: clone(base), after });
      droppedN++;
      return;
    }
    if (born.length || deleted.size || was.size) base = rebind(base);
    if (self) base = settle(base); // spin'den önce: aynalanan yayda başvuru ölçünün kendi noktasına oturur
    if (spun.size) base = spin(base, !!self);
    const r = recomputeDim(base, idx(), { deleted });
    if (!r) return;
    const newly = r.broken - brokenCount(a);
    if (!r.changed && (base === it.e || JSON.stringify(r.after) === JSON.stringify(it.e))) return;
    out.push({ id: it.id, before: clone(it.e), after: r.after });
    if (newly > 0) brokenN++; else regenN++;
  };
  for (const it of doc.items.values()) visit(it);
  if (brokenN) ctx.onBroken?.(brokenN);
  if (regenN) ctx.onRegen?.(regenN);
  if (droppedN) ctx.onDropped?.(droppedN);
  return out;
}

// ============================================================ komut işlemleri (DIMREASSOCIATE / DIMDISASSOCIATE)
/**
 * Seçili ölçüleri yeniden bağlar. picks: id → (nokta|null|'skip')[] (yuva başına); verilmezse ölçünün şimdiki noktaları
 * kullanılır (otomatik). Bağlanamayan yuvanın eski başvurusu (kopuk değilse) korunur.
 * @returns {{changes:{id,before,after}[], linked:number, failed:number, skipped:number}}
 */
export function reassociateIds(doc, ids, { picks = null, tol = null } = {}) {
  const changes = [];
  let linked = 0, failed = 0, skipped = 0;
  for (const id of ids) {
    const it = doc.items.get(id);
    if (!it?.e || !isAssocCapable(it.e)) { skipped++; continue; }
    const e = it.e, slots = dimSlots(e);
    const old = e._dassoc?.r || [];
    const pk = picks?.get?.(id) || picks?.[id] || null;
    const r = slots.map((sl, i) => {
      const choice = pk ? pk[i] : undefined;
      if (choice === 'skip') return old[i] && !old[i].k ? old[i] : null;
      const pt = Array.isArray(choice) ? choice : xy(e[sl.key]);
      const ref = pt ? stripD(findRefAt(doc, pt, { tol: Array.isArray(choice) ? tol : null, exclude: new Set([id]), obj: !!sl.obj })) : null;
      if (ref) { linked++; return ref; }
      failed++;
      return old[i] && !old[i].k ? old[i] : null;
    });
    const x = r.every(Boolean) || pk?.includes?.('skip') ? null : TRANS.find?.(doc, e, slots.map((sl, i) => (Array.isArray(pk?.[i]) ? pk[i] : xy(e[sl.key]))), pk ? tol : null);
    if (x) { linked += x.length - r.filter(Boolean).length; failed -= x.length - r.filter(Boolean).length; r.splice(0, r.length, ...x); }
    const after = clone(e);
    if (r.some(Boolean)) after._dassoc = { v: 1, r }; else delete after._dassoc;
    // seçilen nokta ölçünün noktasından farklıysa ölçü yeni noktaya taşınır (AutoCAD DIMREASSOCIATE gibi)
    if (after._dassoc) {
      if (x) TRANS.scale(after, e._dassoc);
      const byUid = uidIndex(doc);
      const rc = recomputeDim(after, byUid);
      if (rc) Object.assign(after, rc.after);
    }
    if (JSON.stringify(after) !== JSON.stringify(e)) changes.push({ id, before: clone(e), after });
  }
  return { changes, linked, failed, skipped };
}

/** İlişkiyi kaldırma değişiklikleri */
export function disassociateIds(doc, ids) {
  const changes = [];
  for (const id of ids) {
    const it = doc.items.get(id);
    if (it?.e?.type === 'DIMENSION' && it.e._dassoc) changes.push({ id, before: clone(it.e), after: disassociate(it.e) });
  }
  return changes;
}

/** Kopuk yuvaların konumları (turuncu işaret için) */
export function brokenMarks(doc) {
  const out = [];
  for (const it of doc.items.values()) {
    const e = it.e, a = e?.type === 'DIMENSION' && e._dassoc;
    if (!a) continue;
    const slots = dimSlots(e);
    slots.forEach((sl, i) => { const r = a.r?.[i]; const p = xy(e[sl.key]); if (r?.k && p) out.push({ id: it.id, slot: i, x: p[0], y: p[1] }); });
  }
  return out;
}

/** İlişki özeti (LIST / Özellikler için) */
export function assocSummary(e) {
  const a = e?._dassoc;
  if (!a?.r?.length) return t('ilişkisiz');
  const slots = dimSlots(e);
  return a.r.map((r, i) => `${slots[i]?.label || i + 1}: ${!r ? '—' : r.k ? t('KOPUK') : SNAP_TR[r.s] || r.s}`).join(' · ');
}

// ============================================================ XDATA (DXF) saklama
// JSON en çok 8 parçaya (≤ 240 karakter) bölünerek VOLTCAD XDATA'sına yazılır (registerXdataField, src/ext/annot.js).
// Ölçü özellikleri de saklanır (n): DXF'ten geri okunan ölçü yeniden yerel ölçüye çevrilir.
// JSON yalnız ASCII'dir (ASCII dışı karakter \uXXXX): DXF yazıcısı ASCII dışını \U+XXXX'e (7 karakter) genişletir ve
// 255'i aşan XDATA dizgisini atar (dxfcompat.js xdataPairs); parça uzunluğu ancak böyle yazılan uzunluğa eşit olur.
export const DASSOC_XKEYS = ['_dassoc0', '_dassoc1', '_dassoc2', '_dassoc3', '_dassoc4', '_dassoc5', '_dassoc6', '_dassoc7'];
const NATIVE_KEYS = ['_dimTxt', '_dimAsz', '_dimExo', '_dimExe', '_prec', '_dsep', '_lfac', '_suffix', '_tick', '_aprec', '_dimGap', '_dv', '_obl', '_txtRot', '_insp', '_brk', '_jog', '_ordA'];
const CH = 240;
/** JSON.stringify, ASCII dışı karakterler \uXXXX kaçışıyla (JSON.parse aynen çözer) */
export const asciiJson = (o) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
function xdataJson(e, withNative = true) {
  const a = e._dassoc;
  const o = { v: 1, r: a.r };
  if (withNative && dimKind(e) !== 'arclen') {
    const n = { t: (e.dimensionType ?? 0) & 15, a: +(e.rotationAngle || 0) };
    if (e._kind) n.k = e._kind;
    if (['rad', 'dia', 'jog'].includes(e._kind) && e.centerPoint && e.arcPoint) n.L = Math.hypot(e.centerPoint.x - e.arcPoint.x, e.centerPoint.y - e.arcPoint.y);
    for (const k of NATIVE_KEYS) if (e[k] != null && e[k] !== '') n[k] = e[k];
    o.n = n;
  }
  return asciiJson(o);
}
export function dassocXdataPart(e, k) {
  if (e?.type !== 'DIMENSION' || !e._dassoc?.r?.length || !isAssocCapable(e)) return undefined;
  let s = xdataJson(e);
  if (Math.ceil(s.length / CH) > DASSOC_XKEYS.length) s = xdataJson(e, false); // sığmazsa: ölçü özellikleri bırakılır, ilişki korunur
  const n = Math.ceil(s.length / CH);
  if (n > DASSOC_XKEYS.length || k >= n) return undefined;
  return `${n}|${s.slice(k * CH, (k + 1) * CH)}`;
}
/** XDATA'dan geri okuma; tamamlanınca _dassoc atanır, doğrusal ölçü yerel ölçüye çevrilir */
export function dassocXdataSet(e, k, v) {
  const m = /^(\d+)\|([\s\S]*)$/.exec(String(v || ''));
  if (!m) return;
  const n = +m[1];
  const parts = (e.__dassocParts ||= []);
  parts[k] = m[2];
  for (let i = 0; i < n; i++) if (parts[i] == null) return;
  delete e.__dassocParts;
  let o;
  try { o = JSON.parse(parts.slice(0, n).join('')); } catch { return; }
  if (!o || !Array.isArray(o.r)) return;
  if (e.type !== 'DIMENSION') return;
  if (!e._native && o.n && !o.n.k && e.subDefinitionPoint1 && e.subDefinitionPoint2) restoreNative(e, o.n);
  if (!e._native && o.n?.k) e.__dassocNative = o.n;
  if (isAssocCapable(e) || e.__dassocNative) e._dassoc = { v: 1, r: o.r.map((r) => (r && typeof r === 'object' && validUid(r.u) ? r : null)) };
}
/** DXF noktalarından kurulan ölçüye VoltCAD çizim özelliklerini geri yükler. */
export function restoreNative(e, n) {
  if (n.k) {
    if (e._kind !== n.k && !(n.k === 'jog' && e._kind === 'rad')) return false;
    if (Number.isFinite(n.L) && e.radius > 0) {
      const c = e.centerPoint, p = e.arcPoint, f = n.L / Math.hypot(p.x - c.x, p.y - c.y);
      if (Number.isFinite(f)) e.arcPoint = P3([c.x + (p.x - c.x) * f, c.y + (p.y - c.y) * f]);
      if (!(e.dimensionType & 128)) delete e._txtPt;
    }
  } else {
    const moved = (e.dimensionType & 128) && e.textPoint;
    e.dimensionType = n.t === 1 ? 1 : 0;
    if (moved) e._textMoved = true;
    else delete e.textPoint;
    if (Number.isFinite(n.a)) e.rotationAngle = n.a;
  }
  e._native = true;
  if (n.k) for (const k of NATIVE_KEYS) delete e[k];
  for (const k of NATIVE_KEYS) if (n[k] != null) e[k] = n[k];
  delete e.name; // özgün *D bloğu kullanılmaz (ölçü kendi özelliklerinden çizilir)
  if (typeof e.text !== 'string' || /^<>$/.test(e.text)) e.text = '';
  return true;
}

// ============================================================ kural paketi (MESAJLAR / bulgular)
/** OLCU.KOPUK: ilişkisel ölçünün bir ya da daha çok tanım noktası çözülemiyor (nesne silindi / değişti) */
export const ANNOT_PACK = {
  id: 'annot', name: t('Ölçü ve notlar'), version: '1', source: 'annot',
  desc: t('İlişkisel ölçü denetimi (DIMASSOC): bağlı olduğu nesnesi silinen ya da çözülemeyen ölçüler'),
  rules: [{
    code: 'OLCU.KOPUK', scope: 'entity', severity: 'warning', title: t('İlişkisel ölçü kopuk'),
    applicability: [{ facet: 'entity', value: 'DIMENSION' }],
    fix: t('Ölçüyü seçip DIMREASSOCIATE (ÖLÇÜBAĞLA) ile yeniden bağlayın ya da DIMDISASSOCIATE ile ilişkisini kaldırın'),
    fixCmd: 'DIMREASSOCIATE',
    check: (tg) => {
      const a = tg.get('_dassoc');
      const n = brokenCount(a);
      if (!n) return null;
      const e = { type: 'DIMENSION', _native: true, _kind: tg.get('_kind'), dimensionType: tg.get('dimensionType'), subDefinitionPoint1: tg.get('subDefinitionPoint1'), subDefinitionPoint2: tg.get('subDefinitionPoint2') };
      const total = Math.max(assocRefs(a).length, 1);
      return { message: t('Ölçü ({layer}) ilişkisi kopuk: {n}/{total} tanım noktası çözülemiyor — değeri artık güncellenmez', { layer: tg.get('layer') || '0', n, total }), data: { broken: n, total, kind: dimKind(e) } };
    },
  }],
};
