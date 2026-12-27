// Keyfi kesit düzlemi, kapaklı kesit yüzü ve 2B kesit çıkarma (Dalga 3B, section3d). Saf mantık: DOM yok.
// Görüntüleyici (src/view3d.js) Z kesitini bu modüldeki düzlem modeliyle keyfi düzleme genelleştirir; KESIT2B
// (src/ext/section3d.js) kesit çizgilerini LWPOLYLINE + ANSI31 HATCH olarak VC-KESIT katmanına yazar. Belge:
// docs/features/section3d.md
//
// Düzlem modeli: {n: [nx, ny, nz] (birim), c} — düzlem n·x = c; KORUNAN taraf n·x ≤ c (kesilip atılan taraf n·x > c).
//   Eski yatay Z kesiti bu modelin özel durumudur: n = (0, 0, 1), c = z (z üstü gizlenir) → clipPlaneParams aynı
//   three.js düzlemini (normal (0, 0, −1), sabit z) verir; davranış değişmez.
// Kesit (ağ yüzleri): ortak BVH (src/geom/bvh.js intersectPlane, simgesel pertürbasyonlu kesişim) → kapalı/açık çoklu
//   çizgiler. Kapak (dolgu) yalnız su geçirmez bileşenlerden (her kenarı çift sayıda üçgende kullanılan, kaynaklı bağlı
//   üçgen kümeleri) gelen kapalı halkalara uygulanır: kalınlıklı daire gibi açık yüzeylerin kesiti yalnız çizgidir.
// Kesit (VSOLID): Manifold (manifold-3d, Apache-2.0) yüklüyse Manifold.slice; yoksa aynı BVH yolu (sonuç aynıdır,
//   VSOLID ağları zaten su geçirmezdir).
// Plan belgesi three-edge-projection PlanarIntersectionGenerator (MIT) önerir; bu dal package.json'a dokunamadığından
// (paralel birleştirme kuralı) aynı işi ortak BVH ile kendimiz yaptık (bvhcommon'daki gerekçeyle aynı).
import { Earcut } from 'three/src/extras/Earcut.js'; // yalnız üçgenleyici (three.js'in tamamı yüklenmez)
import { buildBVH, intersectPlane, weldVertices } from './geom/bvh.js';
import { t } from './i18n.js';

export const SECTION_LAYER = 'VC-KESIT';
const EPS = 1e-12;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > EPS ? [a[0] / l, a[1] / l, a[2] / l] : null; };
const P3 = (p) => (Array.isArray(p) ? [+p[0] || 0, +p[1] || 0, +p[2] || 0] : [+p?.x || 0, +p?.y || 0, +p?.z || 0]);

// ------------------------------------------------------------------ düzlem tanımları

/** Düzlemi doğrular / normalleştirir: {n, c} | {normal, point} | {normal, constant} → {n (birim), c} ya da null */
export function makePlane(p) {
  if (!p) return null;
  const n0 = p.n || p.normal;
  if (!n0) return null;
  const v = P3(n0), l = len(v);
  if (!(l > EPS)) return null;
  const n = [v[0] / l, v[1] / l, v[2] / l];
  const c = p.point || p.p ? dot(n, P3(p.point || p.p)) : (+(p.c ?? p.constant) || 0) / l; // n·x = c, |n| = 1 olacak biçimde
  return Number.isFinite(c) ? { n, c } : null;
}

/** Yatay Z kesiti (eski görüntüleyici davranışı): z üstü atılır */
export const zPlane = (z) => ({ n: [0, 0, 1], c: +z || 0 });

/** Düzlemi ters çevirir (korunan taraf değişir) */
export const flipPlane = (pl) => ({ n: [-pl.n[0], -pl.n[1], -pl.n[2]], c: -pl.c });

/** Düzlemi normal yönünde öteler */
export const offsetPlane = (pl, d) => ({ n: pl.n.slice(), c: pl.c + (+d || 0) });

/**
 * Üç noktadan düzlem. toward verilirse normal o noktaya bakacak biçimde yönlenir (ör. kamera: göze yakın yarı atılır).
 * @returns {{n, c}|null} noktalar doğrusal ya da çakışıksa null
 */
export function planeFrom3Points(a, b, c, toward = null) {
  const A = P3(a), B = P3(b), C = P3(c);
  const ab = sub(B, A), ac = sub(C, A);
  const scale = Math.max(len(ab), len(ac), EPS);
  const nn = cross(ab, ac);
  if (!(len(nn) > 1e-9 * scale * scale)) return null;
  let n = unit(nn);
  if (toward && dot(n, sub(P3(toward), A)) < 0) n = [-n[0], -n[1], -n[2]];
  return { n, c: dot(n, A) };
}

/** Görünüşe dik düzlem: viewDir (gözden sahneye) ve düzlemin geçtiği nokta; göze yakın yarı atılır (n = −viewDir) */
export function planeFromView(viewDir, point) {
  const d = unit(P3(viewDir));
  if (!d) return null;
  const n = [-d[0], -d[1], -d[2]];
  return { n, c: dot(n, P3(point)) };
}

/** Yüzeye çakışık düzlem: yüz normali ve yüzdeki nokta; toward verilirse normal ona bakar */
export function planeFromFace(normal, point, toward = null) {
  let n = unit(P3(normal));
  if (!n) return null;
  const p = P3(point);
  if (toward && dot(n, sub(P3(toward), p)) < 0) n = [-n[0], -n[1], -n[2]];
  return { n, c: dot(n, p) };
}

/**
 * Plan görünüşündeki iki noktadan düşey düzlem (KESIT2B / KESITDUZLEM "Çizgi"): düzlem p0→p1 doğrusunu içerir ve
 * düşeydir; normal çizgi yönünün sağına bakar → sağ yarı atılır, kesit sağ taraftan (atılan yandan) bakılarak görülür.
 */
export function planeFromLine2D(p0, p1) {
  const dx = (+p1[0] || 0) - (+p0[0] || 0), dy = (+p1[1] || 0) - (+p0[1] || 0);
  const l = Math.hypot(dx, dy);
  if (!(l > EPS)) return null;
  const n = [dy / l, -dx / l, 0];
  return { n, c: n[0] * p0[0] + n[1] * p0[1] };
}

/** three.js kırpma düzlemi parametreleri (görüntüleyici): {normal, constant}; Z modunda eski değerlerin aynısı */
export function clipPlaneParams(clip) {
  const pl = clip?.plane ? makePlane(clip.plane) : zPlane(clip?.z || 0);
  return { normal: [-pl.n[0], -pl.n[1], -pl.n[2]], constant: pl.c };
}

/** Görüntüleyici kesit durumu → etkin düzlem {n, c} */
export const activePlane = (clip) => (clip?.plane ? makePlane(clip.plane) : zPlane(clip?.z || 0));

/** Nokta korunan tarafta mı (n·x ≤ c + tol) */
export const keepsPoint = (pl, p, tol = 0) => dot(pl.n, P3(p)) <= pl.c + tol;

/**
 * Görünüş tabanı: w = gözlemciye doğru (çizim düzleminin normali), v = yukarı (up'ın w'ye dik bileşeni), u = v × w (sağ).
 * up w'ye paralelse sırayla +Y, +X denenir. Kesit 2B'si için w = n (atılan taraftan korunan tarafa bakılır);
 * HLR için w = −bakış yönü.
 */
export function viewBasis(w0, up = [0, 0, 1]) {
  const w = unit(P3(w0)) || [0, 0, 1];
  let v = null;
  for (const cand of [P3(up), [0, 1, 0], [1, 0, 0]]) {
    const d = dot(cand, w);
    const vv = [cand[0] - d * w[0], cand[1] - d * w[1], cand[2] - d * w[2]];
    if (len(vv) > 1e-6 * Math.max(1, len(cand))) { v = unit(vv); break; }
  }
  const u = cross(v, w);
  return { u, v, w };
}

/** Kesit düzlemi için 2B taban (yatay düzlemde u = +X, v = +Y; düşey düzlemde v = +Z) */
export function sectionBasis(pl) {
  const up = Math.abs(pl.n[2]) > 0.9 ? [0, Math.sign(pl.n[2]) || 1, 0] : [0, 0, 1];
  return viewBasis(pl.n, up);
}

/** 3B noktaları tabana izdüşürür → [[x, y]…] */
export const projectPoints = (pts, B) => pts.map((p) => [dot(p, B.u), dot(p, B.v)]);
/** 2B → 3B (düzlem üzerinde) */
export const liftPoint = (q, B, pl) => [B.u[0] * q[0] + B.v[0] * q[1] + pl.n[0] * pl.c, B.u[1] * q[0] + B.v[1] * q[1] + pl.n[1] * pl.c, B.u[2] * q[0] + B.v[2] * q[1] + pl.n[2] * pl.c];

/** Bir kutunun (ya da noktaların) düzlem normali üzerindeki aralığı [min, max] (kaydırıcı sınırları) */
export function planeRange(n, box) {
  if (!box) return [0, 0];
  const [x0, y0, z0, x1, y1, z1] = box;
  let lo = Infinity, hi = -Infinity;
  for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) { const d = n[0] * x + n[1] * y + n[2] * z; if (d < lo) lo = d; if (d > hi) hi = d; }
  return [lo, hi];
}

// ------------------------------------------------------------------ ağ yardımcıları

/**
 * Bağlı bileşenler ve su geçirmezlik: kaynaklı köşelerle bağlı üçgen kümeleri. Bileşen, her kenarı ÇİFT sayıda üçgende
 * kullanılıyorsa su geçirmez sayılır (mod 2 kapalı yüzey; sarım yönünden bağımsız, tutarsız sarımlı 3DFACE kutuları da
 * kapalıdır). Tek kapalı gövdede her kenar 2 üçgendedir; ortak yüzü ya da ortak kenarı olan üst üste / yan yana kapalı
 * gövdelerde (pano, duvar, kabin) ortak kenarlar 4 (6…) üçgendedir — eski "tam iki üçgen" kuralı bunları açık sayıp
 * kapaksız bırakıyordu. Açık yüzeyin sınır kenarı tek sayıda (1) üçgendedir. Mod 2 kapalı yüzeyin düzlem kesiti her
 * düğümü çift dereceli bir çizgi kümesidir; çift-tek dolgu bu yüzden iyi tanımlıdır.
 * @param {Float64Array|number[]} tris üçgen çorbası (9·m)
 * @param {Int32Array|null} bodies üçgen başına katı numarası (0: yok; bkz. bodiesOf). Aynı katının kabukları (dış yüzey, kapalı boşluk) tek
 *   bileşendir: boşluk delik sayılır; ayrı katıların çakışan köşeleri kaynaklanmaz
 * @returns {{comp: Int32Array, mask: Uint8Array, vid: Int32Array}} comp: üçgen başına bileşen anahtarı (dejenere: −1; katı: < −1); mask: su geçirmez 1/0
 */
export function triangleComponents(tris, tol = 0, bodies = null) {
  const m = Math.floor(tris.length / 9);
  const mask = new Uint8Array(m), comp = new Int32Array(m).fill(-1);
  if (!m) return { comp, mask };
  const { vid } = weldVertices(tris instanceof Float64Array ? tris : Float64Array.from(tris), tol);
  if (bodies) {
    const ids = new Map(), n = vid.length;
    for (let i = 0; i < n; i++) { const k = vid[i] * n + bodies[Math.floor(i / 3)]; let v = ids.get(k); if (v === undefined) ids.set(k, (v = ids.size)); vid[i] = v; }
  }
  const parent = new Int32Array(m);
  for (let i = 0; i < m; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const edges = new Map(); // "a,b" (a < b) → [sayı, ilk üçgen]
  const degenerate = new Uint8Array(m);
  for (let t = 0; t < m; t++) {
    const a = vid[3 * t], b = vid[3 * t + 1], c = vid[3 * t + 2];
    if (a === b || b === c || a === c) { degenerate[t] = 1; continue; }
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const key = p < q ? `${p},${q}` : `${q},${p}`;
      const e = edges.get(key);
      if (!e) edges.set(key, [1, t]);
      else { e[0]++; const r1 = find(t), r2 = find(e[1]); if (r1 !== r2) parent[r1] = r2; }
    }
  }
  const bad = new Set();
  for (const [, [cnt, t]] of edges) if (cnt % 2 !== 0) bad.add(find(t));
  for (let t = 0; t < m; t++) {
    if (degenerate[t]) continue; // dejenere üçgen kesişim üretmez → bileşensiz, dolgusuz
    const r = find(t);
    comp[t] = bodies?.[t] ? -1 - bodies[t] : r; mask[t] = bad.has(r) ? 0 : 1;
  }
  return { comp, mask, vid };
}

/** collect3D dizilerinin (art arda) üçgen başına katı numarası; hiç katı yoksa null */
export function bodiesOf(arrs, total) {
  if (!arrs.some((a) => a._b?.length)) return null;
  const out = new Int32Array(total / 9);
  let o = 0;
  for (const a of arrs) { for (const [from, to, no] of a._b || []) out.fill(no, (o + from) / 9, (o + to) / 9); o += a.length; }
  return out;
}

/**
 * Su geçirmez bileşen maskesi (bkz. triangleComponents): üçgen başına 1/0.
 * @param {Float64Array|number[]} tris üçgen çorbası (9·m)
 * @returns {Uint8Array}
 */
export function closedTriangleMask(tris, tol = 0) {
  return triangleComponents(tris, tol).mask;
}

/** Düz 2B halkanın işaretli alanı ([[x,y]…]; CCW pozitif) */
export function ringArea(r) {
  let s = 0;
  const [ox, oy] = r[0] || [0, 0]; // ilk köşeye göre: harita koordinatında çarpımların farkı yuvarlamada kaybolmasın
  for (let i = 0, n = r.length; i < n; i++) { const a = r[i], b = r[(i + 1) % n]; s += (a[0] - ox) * (b[1] - oy) - (b[0] - ox) * (a[1] - oy); }
  return s / 2;
}

/** Nokta halkanın içinde mi (çift-tek kuralı) */
export function pointInRing(p, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Halkanın içinde kalan güvenli bir deneme noktası (ilk kenarın ortasından içe doğru küçük adım) */
function probePoint(r) {
  const a = r[0], b = r[1 % r.length];
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  const s = Math.sign(ringArea(r)) || 1; // CCW: iç taraf sol
  const k = l * 1e-4;
  return [mx - (s * dy * k) / l, my + (s * dx * k) / l];
}

/**
 * Kapalı halkaları bölgelere ayırır (çift-tek iç içelik): [{outer: i, holes: [j…], area}] ve toplam alan.
 * Derinliği çift halka dış sınır, tek halka deliktir; delik, kendisini içeren en küçük dış halkaya bağlanır.
 */
export function buildRegions(rings) {
  const n = rings.length;
  const area = rings.map((r) => Math.abs(ringArea(r)));
  const parents = rings.map(() => []);
  for (let i = 0; i < n; i++) {
    if (rings[i].length < 3) continue;
    const p = probePoint(rings[i]);
    for (let j = 0; j < n; j++) if (j !== i && rings[j].length >= 3 && area[j] > area[i] && pointInRing(p, rings[j])) parents[i].push(j);
  }
  const depth = parents.map((p) => p.length);
  const regions = [];
  const byOuter = new Map();
  for (let i = 0; i < n; i++) if (rings[i].length >= 3 && depth[i] % 2 === 0) { const R = { outer: i, holes: [], area: area[i] }; regions.push(R); byOuter.set(i, R); }
  for (let i = 0; i < n; i++) {
    if (rings[i].length < 3 || depth[i] % 2 === 0) continue;
    // en küçük, derinliği bir eksik olan kapsayan halka
    let best = -1;
    for (const j of parents[i]) if (depth[j] === depth[i] - 1 && (best < 0 || area[j] < area[best])) best = j;
    const R = byOuter.get(best);
    if (R) { R.holes.push(i); R.area -= area[i]; }
  }
  return { regions, area: regions.reduce((s, R) => s + R.area, 0) };
}

/**
 * Gövde başına iç içelik: halkalar gövde anahtarına göre gruplanır, çift-tek kuralı her grupta ayrı uygulanır. Böylece
 * ayrı bir gövdenin içindeki gövde (ör. yalıtım içinde iletken) delik sayılmaz; örtüşen ayrı gövdeler birbirini
 * delmez. Alan gövde alanlarının toplamıdır (örtüşen ayrı gövdelerin ortak kısmı her gövdede sayılır).
 * @param {number[][][]} rings  @param {Array<string|number|undefined>} bodies halka başına gövde anahtarı
 * @returns {{regions: {outer, holes, area}[], area: number}} indisler rings dizisine göredir
 */
export function buildRegionsByBody(rings, bodies = []) {
  const groups = new Map();
  rings.forEach((r, i) => { const k = bodies[i] ?? ''; let g = groups.get(k); if (!g) groups.set(k, (g = [])); g.push(i); });
  const regions = [];
  let area = 0;
  for (const idx of groups.values()) {
    const R = buildRegions(idx.map((i) => rings[i]));
    for (const g of R.regions) regions.push({ outer: idx[g.outer], holes: g.holes.map((h) => idx[h]), area: g.area });
    area += R.area;
  }
  return { regions, area };
}

/** Bölge (dış + delikler) üçgenlemesi → [[x,y]×3…] (Earcut; three.js ile gelir) */
export function triangulateRegion(outer, holes = []) {
  const clean = (r) => { const o = r.filter((p, k) => k === 0 || p[0] !== r[k - 1][0] || p[1] !== r[k - 1][1]); if (o.length > 1 && o[0][0] === o[o.length - 1][0] && o[0][1] === o[o.length - 1][1]) o.pop(); return o; };
  const C = clean(outer), H = holes.map(clean).filter((h) => h.length >= 3);
  if (C.length < 3) return [];
  const all = [...C, ...H.flat()];
  const data = new Array(all.length * 2), holeIdx = [];
  all.forEach((p, k) => { data[2 * k] = p[0] - C[0][0]; data[2 * k + 1] = p[1] - C[0][1]; });
  let k = C.length;
  for (const h of H) { holeIdx.push(k); k += h.length; }
  let idx;
  try { idx = Earcut.triangulate(data, holeIdx.length ? holeIdx : null, 2); } catch { return []; }
  const out = [];
  for (let i = 0; i + 2 < idx.length; i += 3) out.push([all[idx[i]], all[idx[i + 1]], all[idx[i + 2]]]);
  return out;
}

// ------------------------------------------------------------------ ağ kesiti (BVH yolu)

/**
 * Üçgen çorbasının düzlem kesiti.
 * Düzlem bir yüzle çakışıyorsa: intersectPlane düzlemdeki köşeleri "pozitif" (atılan) tarafa sayar; düzlem bir gövdenin
 * alt (normalin tersine bakan) yüzündeyse gövde tamamen pozitif tarafta kalır ve kesit boş çıkardı (üst yüzde ise tam
 * kapak). Simetri için düzleme değen köşe varsa ters çevrilmiş düzlemle de kesilir ve birinci geçişte hiç halkası olmayan
 * bileşenlerin halkaları eklenir (aynı bileşen iki kez sayılmaz).
 * @param {Float64Array|number[]} tris üçgen çorbası
 * @param {{n,c}} plane
 * @param {{closedMask?: Uint8Array, components?: {comp, mask, vid}, B?: object, basis?: object, body?: string, bodies?: Int32Array}} o
 *   components (triangleComponents) ya da closedMask verilmezse hesaplanır; B: hazır BVH; body: gövde anahtarı öneki; bodies: bkz. triangleComponents
 * @returns {{loops: {pts3: number[][], pts2: number[][], closed: boolean, fill: boolean, tri: number, body: string}[], basis, plane}}
 */
export function sectionMesh(tris, plane, { closedMask = null, components = null, B = null, basis = null, body = '', bodies = null } = {}) {
  const pl = makePlane(plane);
  if (!pl) throw new Error(t('Geçersiz kesit düzlemi'));
  const Bs = basis || sectionBasis(pl);
  const soup = tris instanceof Float64Array ? tris : Float64Array.from(tris || []);
  if (soup.length < 9) return { loops: [], basis: Bs, plane: pl };
  const bvh = B || buildBVH(soup);
  const C = components || (closedMask ? { mask: closedMask, comp: null } : triangleComponents(soup, 0, bodies));
  if (C.vid) bvh._weld = C; // kesişim de aynı kaynağı kullanır
  const mask = C.mask, comp = C.comp;
  const compOf = (t) => (comp ? comp[t] : 0);
  const r = intersectPlane(bvh, { normal: pl.n, constant: pl.c });
  const polys = r.polylines.filter((L) => L.points.length >= 2);
  // düzleme değen köşe var mı (intersectPlane ile aynı tolerans)
  const E = Math.max(1e-12, (bvh.pad || 0) * 1e-3);
  let touches = false;
  for (let i = 0; i < soup.length && !touches; i += 3) touches = Math.abs(pl.n[0] * soup[i] + pl.n[1] * soup[i + 1] + pl.n[2] * soup[i + 2] - pl.c) <= E;
  if (touches) {
    const seen = new Set(polys.map((L) => compOf(L.ids[0] ?? -1)));
    const r2 = intersectPlane(bvh, { normal: [-pl.n[0], -pl.n[1], -pl.n[2]], constant: -pl.c });
    for (const L of r2.polylines) if (L.points.length >= 2 && !seen.has(compOf(L.ids[0] ?? -1))) polys.push(L);
  }
  const loops = [];
  for (const L of polys) {
    const fill = L.closed && L.points.length >= 3 && L.ids.every((t) => mask[t]);
    const tri = L.ids[0] ?? -1;
    loops.push({ pts3: L.points, pts2: projectPoints(L.points, Bs), closed: L.closed, fill, tri, body: `${body}${compOf(tri)}` });
  }
  return { loops, basis: Bs, plane: pl };
}

/**
 * Görüntüleyici kapakları: kesit çizgileri (segment çiftleri) ve dolu bölgelerin üçgenleri (3B, düzlem üzerinde).
 * @returns {{segments: number[], caps: {tri: number, pos: number[]}[], area: number}} tri: kapağın sahip üçgeni (renk için)
 */
export function sectionCaps(tris, plane, o = {}) {
  const r = sectionMesh(tris, plane, o);
  const segments = [];
  for (const L of r.loops) {
    const P = L.pts3, n = P.length;
    for (let i = 0; i + 1 < n; i++) segments.push(...P[i], ...P[i + 1]);
    if (L.closed && n > 2) segments.push(...P[n - 1], ...P[0]);
  }
  const fills = [];
  r.loops.forEach((L, i) => { if (L.fill) fills.push(i); });
  const R = buildRegionsByBody(fills.map((i) => r.loops[i].pts2), fills.map((i) => r.loops[i].body));
  const caps = R.regions.map((g) => {
    const t2 = triangulateRegion(r.loops[fills[g.outer]].pts2, g.holes.map((h) => r.loops[fills[h]].pts2));
    const pos = [];
    for (const t of t2) for (const q of t) pos.push(...liftPoint(q, r.basis, r.plane));
    return { tri: r.loops[fills[g.outer]].tri, pos };
  });
  return { segments, caps, area: R.area };
}

/** Doğrudaş ara köşeleri atar (2B; tol: uzunluğa göre göreli sapma) */
export function simplifyCollinear(pts, closed, tol = 1e-9) {
  if (pts.length < 3) return pts.slice();
  const out = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) { out.push(pts[i]); continue; }
    const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
    const ux = c[0] - a[0], uy = c[1] - a[1], l = Math.hypot(ux, uy);
    const d = l > 0 ? Math.abs(ux * (b[1] - a[1]) - uy * (b[0] - a[0])) / l : Math.hypot(b[0] - a[0], b[1] - a[1]);
    const between = l > 0 && (b[0] - a[0]) * ux + (b[1] - a[1]) * uy >= 0 && (c[0] - b[0]) * ux + (c[1] - b[1]) * uy >= 0;
    if (!(d <= tol * Math.max(l, 1e-300) && between)) out.push(b);
  }
  return out.length >= (closed ? 3 : 2) ? out : pts.slice();
}

// ------------------------------------------------------------------ VSOLID kesiti (Manifold yolu)

/**
 * Manifold ile kesit: ağ düzlem tabanına dönüştürülür (z' = n·x − c), Manifold.slice(0) → CrossSection.toPolygons().
 * @param {{pos, tri}} mesh dünya ağı
 * @param {object} W yüklenmiş manifold-3d modülü (Manifold, Mesh)
 * @returns {{pts2: number[][], pts3: number[][], closed: true, fill: true}[]|null} desteklenmiyorsa null
 */
export function sliceWithManifold(mesh, plane, W, basis = null) {
  if (!W?.Manifold || !W?.Mesh) return null;
  const pl = makePlane(plane), Bs = basis || sectionBasis(pl);
  const P = mesh.pos, n = P.length / 3;
  let cx = 0, cy = 0;
  for (let i = 0; i < n; i++) { cx += P[3 * i] * Bs.u[0] + P[3 * i + 1] * Bs.u[1] + P[3 * i + 2] * Bs.u[2]; cy += P[3 * i] * Bs.v[0] + P[3 * i + 1] * Bs.v[1] + P[3 * i + 2] * Bs.v[2]; }
  cx /= n || 1; cy /= n || 1; // Float32 hassasiyeti için ortak merkeze ötele
  const vp = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const p = [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
    vp[3 * i] = dot(p, Bs.u) - cx; vp[3 * i + 1] = dot(p, Bs.v) - cy; vp[3 * i + 2] = dot(p, pl.n) - pl.c;
  }
  const live = [];
  try {
    const M = new W.Mesh({ numProp: 3, vertProperties: vp, triVerts: Uint32Array.from(mesh.tri) });
    M.merge?.();
    const man = new W.Manifold(M); live.push(man);
    if (typeof man.slice !== 'function') return null;
    const cs = man.slice(0); live.push(cs);
    const polys = typeof cs.toPolygons === 'function' ? cs.toPolygons() : null;
    if (!Array.isArray(polys)) return null;
    return polys.filter((r) => r.length >= 3).map((r) => {
      const pts2 = r.map((q) => [(Array.isArray(q) ? q[0] : q.x) + cx, (Array.isArray(q) ? q[1] : q.y) + cy]);
      return { pts2, pts3: pts2.map((q) => liftPoint(q, Bs, pl)), closed: true, fill: true, tri: -1 };
    });
  } catch { return null; } finally { for (const o of live) { try { o.delete?.(); } catch { /* yok say */ } } }
}

// ------------------------------------------------------------------ belge kesiti

/**
 * Belgenin kesiti: üst düzey VSOLID'ler (Manifold varsa slice, yoksa BVH) + diğer tüm 3B yüzler (collect3D, BVH).
 * @param {object} doc CadDocument
 * @param {{n,c}} plane
 * @param {{collect3D: Function, solidWorldMesh?: Function, isSolid?: Function, manifold?: object|null}} deps
 *   collect3D: src/view3d.js collect3D (bağımlılık enjekte edilir: bu modül görüntüleyiciyi içe aktarmaz)
 * @returns {{loops, regions, area, basis, plane, stats: {solids, manifold, faces}}}
 */
export function computeSection(doc, plane, { collect3D, solidWorldMesh = null, isSolid = null, manifold = null } = {}) {
  const pl = makePlane(plane);
  if (!pl) throw new Error(t('Geçersiz kesit düzlemi'));
  const Bs = sectionBasis(pl);
  const loops = [];
  const stats = { solids: 0, manifold: 0, faces: 0 };
  const solidIds = new Set();
  if (solidWorldMesh && isSolid) {
    for (const id of doc.order) {
      const e = doc.items.get(id)?.e;
      if (!e || !isSolid(e) || e.isVisible === false || doc._isoHidden?.has(id)) continue;
      const L = doc.layers.get(e.layer || '0');
      if (L && (L.off || L.frozen)) { solidIds.add(id); continue; }
      solidIds.add(id);
      let mesh;
      try { mesh = solidWorldMesh(e); } catch { continue; }
      stats.solids++;
      const viaM = manifold ? sliceWithManifold(mesh, pl, manifold, Bs) : null;
      if (viaM) { stats.manifold++; for (const L of viaM) L.body = `s${id}`; loops.push(...viaM); continue; }
      const soup = new Float64Array(mesh.tri.length * 3);
      for (let i = 0; i < mesh.tri.length; i++) { const v = mesh.tri[i] * 3; soup[3 * i] = mesh.pos[v]; soup[3 * i + 1] = mesh.pos[v + 1]; soup[3 * i + 2] = mesh.pos[v + 2]; }
      loops.push(...sectionMesh(soup, pl, { basis: Bs, body: `s${id}:`, bodies: new Int32Array(soup.length / 9).fill(1) }).loops);
    }
  }
  if (collect3D) {
    const view = Object.create(doc);
    view.order = doc.order.filter((id) => !solidIds.has(id));
    const data = collect3D(view, () => 'k');
    const arrs = [...data.faces.values()];
    const total = arrs.reduce((s, a) => s + a.length, 0);
    if (total >= 9) {
      const soup = new Float64Array(total);
      let o = 0;
      for (const a of arrs) { soup.set(a, o); o += a.length; }
      stats.faces = total / 9;
      if (data.stats?.truncated) stats.truncated = data.stats.truncated;
      loops.push(...sectionMesh(soup, pl, { basis: Bs, body: 'f:', bodies: bodiesOf(arrs, total) }).loops);
    }
  }
  const fillIdx = [];
  loops.forEach((L, i) => { if (L.fill) fillIdx.push(i); });
  const R = buildRegionsByBody(fillIdx.map((i) => loops[i].pts2), fillIdx.map((i) => loops[i].body));
  const regions = R.regions.map((g) => ({ outer: fillIdx[g.outer], holes: g.holes.map((h) => fillIdx[h]), area: g.area }));
  return { loops, regions, area: R.area, basis: Bs, plane: pl, stats };
}

/** Kapak üçgenleri (3B, düzlem üzerinde) — görüntüleyici: [{tri: [[x,y,z]×3…], loop}] */
export function capTriangles(res) {
  const out = [];
  for (const g of res.regions) {
    const t2 = triangulateRegion(res.loops[g.outer].pts2, g.holes.map((h) => res.loops[h].pts2));
    out.push({ loop: g.outer, tris: t2.map((t) => t.map((q) => liftPoint(q, res.basis, res.plane))) });
  }
  return out;
}

// ------------------------------------------------------------------ 2B çıktı (KESIT2B)

/** Kesit 2B sınırları (yerleştirmeden önce): [minx, miny, maxx, maxy] ya da null */
export function sectionExtents(res) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const L of res.loops) for (const [x, y] of L.pts2) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}

/**
 * ANSI31 tarama varlığı (desen: 45° çizgi, 3,175 aralık; ölçek = aralık / 3,175)
 * @param {number[][][]} loops [[x,y]…] halkalar (ilk dış, sonrakiler delik; çift-tek tarama stili)
 */
export function ansi31Hatch(loops, { layer = SECTION_LAYER, spacing = 3.175 } = {}) {
  const sc = Math.max(1e-9, spacing / 3.175), d = 3.175 * sc, a = Math.PI / 4;
  return {
    type: 'HATCH', layer, colorIndex: 256, patternName: 'ANSI31', solidFill: 0, associativity: 0, hatchStyle: 0, patternType: 1, patternAngle: 0, patternScale: sc,
    numberOfBoundaryPaths: loops.length,
    boundaryPaths: loops.map((v, i) => ({ boundaryPathTypeFlag: i === 0 ? 3 : 2, hasBulge: false, isClosed: true, numberOfVertices: v.length, vertices: v.map((q) => ({ x: q[0], y: q[1], bulge: 0 })) })),
    numberOfDefinitionLines: 1, definitionLines: [{ angle: a, base: { x: 0, y: 0 }, offset: { x: -Math.sin(a) * d, y: Math.cos(a) * d }, numberOfDashLengths: 0, dashLengths: [] }],
    extrusionDirection: { x: 0, y: 0, z: 1 },
  };
}

/**
 * Kesit sonucunu 2B varlıklara çevirir: her halka/çizgi bir LWPOLYLINE, her dolu bölge bir ANSI31 HATCH (VC-KESIT).
 * @param {{insert?: number[], anchor?: 'min'|'none', hatch?: boolean, spacing?: number, layer?: string}} o
 *   insert: 2B sonucun sol alt köşesinin konacağı nokta (anchor 'min'); anchor 'none': taban koordinatları korunur
 * @returns {object[]} varlıklar
 */
export function sectionEntities(res, { insert = [0, 0], anchor = 'min', hatch = true, spacing = null, layer = SECTION_LAYER } = {}) {
  const ext = sectionExtents(res);
  if (!ext) return [];
  const dx = anchor === 'min' ? insert[0] - ext[0] : 0, dy = anchor === 'min' ? insert[1] - ext[1] : 0;
  const T = (r) => r.map(([x, y]) => [x + dx, y + dy]);
  const out = [];
  for (const L of res.loops) {
    const pts = T(simplifyCollinear(L.pts2, L.closed));
    if (pts.length < 2) continue;
    out.push({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag: L.closed ? 1 : 0, elevation: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
  }
  if (hatch && res.regions.length) {
    const diag = Math.hypot(ext[2] - ext[0], ext[3] - ext[1]) || 1;
    const sp = spacing > 0 ? spacing : diag / 40;
    for (const g of res.regions) {
      if (!(g.area > 0)) continue;
      const ring = (k) => T(simplifyCollinear(res.loops[k].pts2, true));
      out.push(ansi31Hatch([ring(g.outer), ...g.holes.map(ring)], { layer, spacing: sp }));
    }
  }
  return out;
}

// ------------------------------------------------------------------ kalıcılık (.vcad belge verisi)

/** Kayıtlı kesit durumunu doğrular: {on, plane: {n, c}|null, z} */
export function sanitizeState(d) {
  if (!d || typeof d !== 'object') return null;
  const plane = d.plane ? makePlane(d.plane) : null;
  const z = Number.isFinite(+d.z) ? +d.z : 0;
  return { on: !!d.on, plane, z };
}
