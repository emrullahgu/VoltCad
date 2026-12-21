// Topoloji farkında 3B seçim (brep-pick, Dalga 4C): yüz (ışın), kenar ve köşe (ekran mesafesi), teğet zinciri.
// Saf mantık, DOM ve three.js yok. Harita: src/brep/topomap.js. Belge: docs/features/brep-pick.md
//
// Görünüm (view): { M: 16 sayı (izdüşüm × görünüm, sütun öncelikli — three.js Matrix4.elements), W, H (piksel) }.
// Ekran koordinatı: sol üst (0, 0), y aşağı (DOM olay koordinatı, kanvasa göre).
import { buildBVH, raycast } from '../geom/bvh.js';

/** Varsayılan yakalama yarıçapı (piksel) */
export const PICK_PX = 8;
/** Teğet zinciri açı toleransı (derece) */
export const TANGENT_ANGLE = 1;
export const KINDS = ['face', 'edge', 'vertex'];

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// ---------------------------------------------------------------- izdüşüm
/** Dünya noktası → {x, y (piksel), z (NDC derinlik), w}; kameranın arkasındaysa null */
export function project(view, p) {
  const m = view.M;
  const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  if (!(w > 1e-12)) return null;
  const nx = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w;
  const ny = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w;
  const nz = (m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]) / w;
  return { x: ((nx + 1) / 2) * view.W, y: ((1 - ny) / 2) * view.H, z: nz, w };
}

/** 4×4 matris tersi (sütun öncelikli); tekilse null */
export function invert4(m) {
  const a = m, inv = new Array(16);
  inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
  inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
  inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
  inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
  inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
  inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
  inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
  inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
  inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
  inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
  inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
  inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
  inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
  inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
  inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
  inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
  const det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
  if (!det || !Number.isFinite(det)) return null;
  for (let i = 0; i < 16; i++) inv[i] /= det;
  return inv;
}
const unproj = (inv, x, y, z) => {
  const w = inv[3] * x + inv[7] * y + inv[11] * z + inv[15];
  return [(inv[0] * x + inv[4] * y + inv[8] * z + inv[12]) / w, (inv[1] * x + inv[5] * y + inv[9] * z + inv[13]) / w, (inv[2] * x + inv[6] * y + inv[10] * z + inv[14]) / w];
};
/** Ekran noktasından ışın {o (yakın düzlemde), d (uzak düzleme; birim değil)}; perspektif ve dik kamerada çalışır */
export function screenRay(view, sx, sy) {
  const inv = view.inv || invert4(view.M);
  if (!inv) return null;
  const nx = (sx / view.W) * 2 - 1, ny = 1 - (sy / view.H) * 2;
  const a = unproj(inv, nx, ny, -1), b = unproj(inv, nx, ny, 1);
  return { o: a, d: sub(b, a) };
}

// ---------------------------------------------------------------- yüz (ışın)
const bvhCache = new WeakMap();
/** Haritanın yüz BVH'si (önbellekli; üçgen sahibi = yüz konumu) */
export function faceBVH(map) {
  let B = bvhCache.get(map);
  if (!B) { B = buildBVH(map.pos, { index: map.tri, ids: map.triFace }); bvhCache.set(map, B); }
  return B;
}
/**
 * Işının ilk çarptığı yüz.
 * @param {object} map @param {number[]} o @param {number[]} d
 * @param {{keep?: (p:number[])=>boolean}} [opt] keep: kesit düzlemi gibi gizlenen bölgeyi eler (false → atla, sonraki çarpma)
 * @returns {{face:number, t:number, point:number[], tri:number, normal:number[]}|null}
 */
export function rayFace(map, o, d, { keep = null } = {}) {
  const B = faceBVH(map);
  let tmin = 1e-9;
  for (let guard = 0; guard < 64; guard++) {
    const h = raycast(B, o, d, { tmin });
    if (!h) return null;
    if (!keep || keep(h.point)) return h.id >= 0 ? { face: h.id, t: h.t, point: h.point, tri: h.tri, normal: h.normal } : null;
    tmin = h.t * (1 + 1e-9) + 1e-12;
  }
  return null;
}

// ---------------------------------------------------------------- kenar / köşe (ekran mesafesi)
/** Ekranda p'nin a–b parçasına uzaklığı ve parça üzerindeki oran */
function segDist2D(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
  let k = L2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0;
  k = Math.max(0, Math.min(1, k));
  return { d: Math.hypot(px - (ax + dx * k), py - (ay + dy * k)), k };
}

/**
 * İmlece en yakın kenar (izdüşümü tolPx içinde). Dikiş kenarları (silindir dikişi) varsayılan olarak atlanır.
 * @returns {{edge:number, d:number, point:number[], depth:number}|null}
 */
export function pickEdge(map, view, sx, sy, { tolPx = PICK_PX, seams = false, keep = null } = {}) {
  let best = null;
  for (const e of map.edges) {
    if (e.seam && !seams) continue;
    const pts = e.pts, n = Math.floor(pts.length / 3);
    let prev = null, prevP = null;
    for (let i = 0; i < n; i++) {
      const p = [pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]];
      const q = project(view, p);
      if (q && prev) {
        const r = segDist2D(sx, sy, prev.x, prev.y, q.x, q.y);
        const depth = prev.z + (q.z - prev.z) * r.k;
        // eşit uzaklıkta (±0,5 px) öndeki kazanır: dik görünüşte üst üste düşen kenarlar
        if (r.d <= tolPx && (!best || r.d < best.d - 0.5 || (Math.abs(r.d - best.d) <= 0.5 && depth < best.depth))) {
          const P3 = [prevP[0] + (p[0] - prevP[0]) * r.k, prevP[1] + (p[1] - prevP[1]) * r.k, prevP[2] + (p[2] - prevP[2]) * r.k];
          if (!keep || keep(P3)) best = { edge: e.i, d: r.d, point: P3, depth };
        }
      }
      prev = q; prevP = p;
    }
  }
  return best;
}

/** İmlece en yakın köşe (tolPx içinde) */
export function pickVertex(map, view, sx, sy, { tolPx = PICK_PX, keep = null } = {}) {
  let best = null;
  for (const v of map.verts) {
    if (!v.p) continue;
    const q = project(view, v.p);
    if (!q || q.z < -1 || q.z > 1) continue;
    const d = Math.hypot(q.x - sx, q.y - sy);
    if (d <= tolPx && (!best || d < best.d - 0.5 || (Math.abs(d - best.d) <= 0.5 && q.z < best.depth)) && (!keep || keep(v.p))) best = { vertex: v.i, d, point: v.p, depth: q.z };
  }
  return best;
}

/** Işın boyunca p'nin parametresi (rayFace t ile aynı ölçek) */
const rayParam = (ray, p) => dot(sub(p, ray.o), ray.d) / Math.max(1e-300, dot(ray.d, ray.d));

/**
 * Bir ya da birçok haritada topoloji seçimi. Öncelik: köşe > kenar > yüz (süzgeç verilmediyse). Kenar / köşe, imleç ışınının
 * önünde başka bir yüz varsa (ve o yüz kenarın komşusu değilse) gizli sayılır ve seçilmez.
 * @param {{key:any, map:object}[]} items
 * @param {object} view  {M, W, H}
 * @param {number} sx @param {number} sy
 * @param {{filter?: 'auto'|'face'|'edge'|'vertex', tolPx?: number, keep?: Function, seams?: boolean}} [o]
 * @returns {{key, kind:'face'|'edge'|'vertex', index:number, point:number[], d?:number}|null}
 */
export function pickTopo(items, view, sx, sy, { filter = 'auto', tolPx = PICK_PX, keep = null, seams = false } = {}) {
  const ray = screenRay(view, sx, sy);
  if (!ray) return null;
  let hit = null; // en yakın yüz (bütün haritalarda)
  for (const it of items) {
    const h = rayFace(it.map, ray.o, ray.d, { keep });
    if (h && (!hit || h.t < hit.t)) hit = { ...h, key: it.key, map: it.map };
  }
  const visible = (it, point, faces) => {
    if (!hit) return true;
    const tp = rayParam(ray, point);
    const eps = 1e-4 * (it.map.diag || 1) / Math.max(1e-300, Math.sqrt(dot(ray.d, ray.d)));
    if (tp <= hit.t + eps) return true;
    return hit.key === it.key && faces.includes(hit.face);
  };
  const want = (k) => filter === 'auto' || filter === k;
  if (want('vertex')) {
    let best = null;
    for (const it of items) {
      const v = pickVertex(it.map, view, sx, sy, { tolPx, keep });
      if (!v) continue;
      const faces = new Set();
      for (const e of it.map.verts[v.vertex].edges) for (const f of it.map.edges[e]?.faces || []) faces.add(f);
      if (visible(it, v.point, [...faces]) && (!best || v.d < best.d)) best = { key: it.key, kind: 'vertex', index: v.vertex, point: v.point, d: v.d };
    }
    if (best) return best;
  }
  if (want('edge')) {
    let best = null;
    for (const it of items) {
      const e = pickEdge(it.map, view, sx, sy, { tolPx, keep, seams });
      if (!e) continue;
      if (visible(it, e.point, it.map.edges[e.edge].faces) && (!best || e.d < best.d)) best = { key: it.key, kind: 'edge', index: e.edge, point: e.point, d: e.d };
    }
    if (best) return best;
  }
  if (want('face') && hit) return { key: hit.key, kind: 'face', index: hit.face, point: hit.point };
  return null;
}

// ---------------------------------------------------------------- zincirler
/** Kenarın v köşesindeki, köşeden kenara doğru teğeti ve tahmin hatası (rad) */
function outDir(e, v) {
  if (e.v[0] === v) return { d: e.t0, err: e.err?.[0] || 0 };
  if (e.v[1] === v) return { d: e.t1.map((x) => -x), err: e.err?.[1] || 0 };
  return null;
}
/**
 * Teğet zinciri: kenardan başlayıp ortak köşelerde teğet devam eden (G1) kenarlar. Köşede birden çok teğet aday varsa hepsi
 * alınır. Dikiş kenarları dahil edilmez.
 * @returns {number[]} kenar konumları (başlangıç dahil, BFS sırası)
 */
export function tangentChain(map, start, { angle = TANGENT_ANGLE } = {}) {
  const tol = (angle * Math.PI) / 180;
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const ei = queue.shift();
    const e = map.edges[ei];
    if (!e) continue;
    for (const v of new Set(e.v)) {
      if (v < 0) continue;
      const da = outDir(e, v);
      if (!da) continue;
      for (const oj of map.verts[v]?.edges || []) {
        if (seen.has(oj)) continue;
        const o = map.edges[oj];
        if (!o || o.seam) continue;
        const db = outDir(o, v);
        // pürüzsüz devam: iki kenar köşeden zıt yönlere çıkar (teğetler zıt). Çoklu çizgiden tahmin edilen teğetlerde
        // (ağ kaynağı) tolerans tahmin hatası kadar genişler; kesin teğetlerde hata 0
        if (db && dot(da.d, db.d) <= -Math.cos(Math.min(Math.PI / 4, tol + da.err + db.err))) { seen.add(oj); queue.push(oj); }
      }
    }
  }
  return [...seen];
}
/**
 * Teğet yüz zinciri: yüzden başlayıp teğet (smooth) kenarlar üzerinden komşu yüzler (ör. pah/fillet şeridi).
 * @returns {number[]} yüz konumları
 */
export function smoothFaceChain(map, start) {
  const adj = new Map();
  for (const e of map.edges) {
    if (!e.smooth || e.faces.length !== 2) continue;
    const [a, b] = e.faces;
    if (a === b) continue;
    for (const [x, y] of [[a, b], [b, a]]) { let l = adj.get(x); if (!l) adj.set(x, (l = [])); l.push(y); }
  }
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) for (const n of adj.get(queue.shift()) || []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  return [...seen];
}

// ---------------------------------------------------------------- açıklama ve seçim kümesi
/** Seçilen öğenin düz açıklaması (arayüz metne çevirir) */
export function describe(map, kind, index) {
  if (kind === 'face') {
    const f = map.faces[index];
    if (!f) return null;
    const edges = map.edges.filter((e) => e.faces.includes(index) && !e.seam).length;
    return { kind, index, type: f.kind, area: f.area, center: f.center, normal: f.normal, edges, hash: f.hash, source: map.source };
  }
  if (kind === 'edge') {
    const e = map.edges[index];
    if (!e) return null;
    const ends = e.v.filter((v) => v >= 0).map((v) => map.verts[v]?.p).filter(Boolean);
    return { kind, index, type: e.kind, length: e.length, faces: e.faces.slice(), closed: e.closed, smooth: e.smooth, mid: e.mid, ends, hash: e.hash, source: map.source };
  }
  const v = map.verts[index];
  if (!v) return null;
  return { kind, index, point: v.p, edges: v.edges.slice(), source: map.source };
}

/** Seçim anahtarı */
export const selKey = (it) => `${it.key}|${it.kind}|${it.index}`;

/** Basit seçim kümesi: ekle / çıkar / değiştir / temizle (sıra korunur) */
export function createSelection() {
  const items = new Map();
  return {
    get size() { return items.size; },
    list() { return [...items.values()]; },
    has(it) { return items.has(selKey(it)); },
    add(it) { items.set(selKey(it), { key: it.key, kind: it.kind, index: it.index }); },
    remove(it) { items.delete(selKey(it)); },
    toggle(it) { const k = selKey(it); if (items.has(k)) { items.delete(k); return false; } items.set(k, { key: it.key, kind: it.kind, index: it.index }); return true; },
    clear() { items.clear(); },
    replace(list) { items.clear(); for (const it of list) items.set(selKey(it), { key: it.key, kind: it.kind, index: it.index }); },
  };
}
