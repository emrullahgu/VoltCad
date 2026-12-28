// Arazi yüzeyi (TIN): kot sorgusu, masa altı zemin, arazi üzerindeki boy, ufuk açısı. Saf, DOM'suz; metre. Belge: docs/features/pvterrain.md
// Tin = {org:[x,y], X, Y, Z: Float64Array, tri: Int32Array(3m), flag: Uint8Array(m), grid}. X ve Y köke (org) göredir; bütün işlevler
// dünya koordinatı (tinToFrame'den sonra (u, v)) alır. Üçgenler saat yönü tersine çevrilmiş tutulur.
// Veri yoksa sayı da yoktur: NaN, −Infinity (ufuk) ya da null (özet) döner; hiçbir yerde arazi dışına uzatma yapılmaz.
import { t } from '../i18n.js';

/** Üçgen işaretleri. flat: üç köşesi aynı eğriden (eğimi ölçüm değildir); long: kenarı sınırdan uzun (kullanılamaz, veri yok sayılır) */
export const FLAG = Object.freeze({ flat: 1, long: 2 });
const KIND_FACE = 5; // src/pv/terrainsrc.js KIND.face
/** Kenara tam değen noktada UTM yuvarlaması (yaklaşık 1e-9 m) üçgeni kaçırmasın */
const EPS = 1e-8;

// ---------------- hücre ızgarası ----------------
/** Kenar hücreleri dışa doğru sonsuzdur: uzaktaki tek bir yanlış yüz hücre boyunu büyütemez */
function makeGrid(X, Y, Z, tri, flag) {
  const m = tri.length / 3;
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  const cx = [], cy = [], step = Math.max(1, Math.floor(m / 2000));
  for (let k = 0; k < m; k++) {
    const a = tri[3 * k], b = tri[3 * k + 1], c = tri[3 * k + 2];
    bx0 = Math.min(bx0, X[a], X[b], X[c]); bx1 = Math.max(bx1, X[a], X[b], X[c]); by0 = Math.min(by0, Y[a], Y[b], Y[c]); by1 = Math.max(by1, Y[a], Y[b], Y[c]);
    if (k % step === 0) { cx.push((X[a] + X[b] + X[c]) / 3); cy.push((Y[a] + Y[b] + Y[c]) / 3); }
  }
  // üçgen ortalarının %2–%98 aralığı, her yandan %10 genişletilmiş
  const range = (v, lo, hi) => { v.sort((p, q) => p - q); const a = v[Math.floor(0.02 * (v.length - 1))], b = v[Math.ceil(0.98 * (v.length - 1))], g = (b - a) * 0.1 || (hi - lo) / 2; return [Math.max(lo, a - g), Math.min(hi, b + g)]; };
  const [x0, x1] = m ? range(cx, bx0, bx1) : [0, 1], [y0, y1] = m ? range(cy, by0, by1) : [0, 1];
  const w = x1 - x0, h = y1 - y0, s = Math.max(Math.sqrt((w * h) / Math.max(1, m / 2)), w / 2000, h / 2000) || 1;
  const nx = Math.max(1, Math.ceil(w / s)), ny = Math.max(1, Math.ceil(h / s));
  const g = { x0, y0, s, nx, ny, start: new Int32Array(nx * ny + 1), items: null, zMax: new Float64Array(nx * ny).fill(-Infinity), mark: new Int32Array(m), tick: 0 };
  let cells = new Int32Array(m * 3 + 16), tris = new Int32Array(m * 3 + 16), n = 0;
  const e = 4 * EPS;
  for (let k = 0; k < m; k++) {
    const a = tri[3 * k], b = tri[3 * k + 1], c = tri[3 * k + 2], xs = [X[a], X[b], X[c]], ys = [Y[a], Y[b], Y[c]];
    if (!(cross(X, Y, a, b, c) > 0)) continue; // alansız üçgen hiçbir noktayı taşımaz
    const i0 = cellX(g, Math.min(...xs) - e), i1 = cellX(g, Math.max(...xs) + e), j0 = cellY(g, Math.min(...ys) - e), j1 = cellY(g, Math.max(...ys) + e);
    const big = (i1 - i0 + 1) * (j1 - j0 + 1) > 4, zm = flag[k] & FLAG.long ? -Infinity : Math.max(Z[a], Z[b], Z[c]);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (big && !touches(g, i, j, xs, ys, e)) continue;
      if (n === cells.length) { const p = new Int32Array(2 * n), q = new Int32Array(2 * n); p.set(cells); q.set(tris); cells = p; tris = q; }
      const q = j * nx + i;
      cells[n] = q; tris[n++] = k; g.start[q + 1]++;
      if (zm > g.zMax[q]) g.zMax[q] = zm;
    }
  }
  for (let q = 0; q < nx * ny; q++) g.start[q + 1] += g.start[q];
  g.items = new Int32Array(n);
  const at = g.start.slice(0, nx * ny);
  for (let i = 0; i < n; i++) g.items[at[cells[i]]++] = tris[i];
  return g;
}
const cellX = (g, x) => { const i = Math.floor((x - g.x0) / g.s); return i < 0 ? 0 : i >= g.nx ? g.nx - 1 : i; };
const cellY = (g, y) => { const j = Math.floor((y - g.y0) / g.s); return j < 0 ? 0 : j >= g.ny ? g.ny - 1 : j; };
/** Hücre (kenarda sonsuz) üçgenin üç kenarından birinin tümüyle dışında mı */
function touches(g, i, j, xs, ys, e) {
  const xa = i === 0 ? -Infinity : g.x0 + i * g.s, xb = i === g.nx - 1 ? Infinity : g.x0 + (i + 1) * g.s, ya = j === 0 ? -Infinity : g.y0 + j * g.s, yb = j === g.ny - 1 ? Infinity : g.y0 + (j + 1) * g.s;
  for (let k = 0; k < 3; k++) {
    const l = (k + 1) % 3, nx = ys[k] - ys[l], ny = xs[l] - xs[k]; // iç normal
    const far = (nx ? nx * ((nx > 0 ? xb : xa) - xs[k]) : 0) + (ny ? ny * ((ny > 0 ? yb : ya) - ys[k]) : 0);
    if (far < -2 * e * (Math.abs(nx) + Math.abs(ny))) return false;
  }
  return true;
}
const cross = (X, Y, a, b, c) => (X[b] - X[a]) * (Y[c] - Y[a]) - (Y[b] - Y[a]) * (X[c] - X[a]);

// ---------------- kurma ----------------
/** Hazır üçgenlerden yüzey. X, Y: org'a göre; tri: köşe üçlüleri (yönü önemsiz) */
export function makeTin(X0, Y0, Z0, tri0, { org = [0, 0], flag: flag0 = null } = {}) {
  const X = Float64Array.from(X0), Y = Float64Array.from(Y0), Z = Float64Array.from(Z0), tri = Int32Array.from(tri0), flag = flag0 ? Uint8Array.from(flag0) : new Uint8Array(tri.length / 3);
  for (let i = 0; i < tri.length; i += 3) if (cross(X, Y, tri[i], tri[i + 1], tri[i + 2]) < 0) { const q = tri[i + 1]; tri[i + 1] = tri[i + 2]; tri[i + 2] = q; }
  return { org: [org[0], org[1]], X, Y, Z, tri, flag, grid: makeGrid(X, Y, Z, tri, flag) };
}
/** Aynı üçgenler dizi çerçevesinde (F: arrayFrame): x yerine u, y yerine v */
export function tinToFrame(tin, F) {
  const n = tin.X.length, U = new Float64Array(n), V = new Float64Array(n);
  for (let i = 0; i < n; i++) { const p = F.toLocal([tin.X[i], tin.Y[i]]); U[i] = p[0]; V[i] = p[1]; }
  return makeTin(U, V, tin.Z, tin.tri, { org: F.toLocal(tin.org), flag: tin.flag });
}

/**
 * Aynı yerdeki noktaları birleştirir. Yatay uzaklık ≤ tol ve kot farkı ≤ tol: tek nokta. Kot farkı büyükse çelişki; rule ('mean' | 'max' | 'min')
 * varsa tek kota indirilir, yoksa her kot ayrı köşe kalır. Noktalar (x, y, z) sırasında işlenir: sonuç veriliş sırasına bağlı değildir.
 * @returns {{X, Y, Z, map: Int32Array, dup: number, conflicts: object[]}} dup: konumu ya da kotu değişen nokta sayısı
 */
function mergePoints(X, Y, Z, tol0, rule, org) {
  const n = X.length, tol = Math.max(tol0, 1e-6), order = Int32Array.from({ length: n }, (_, i) => i).sort((a, b) => X[a] - X[b] || Y[a] - Y[b] || Z[a] - Z[b] || a - b);
  let size = 16;
  while (size < 2 * n) size *= 2;
  const table = new Int32Array(size).fill(-1), next = new Int32Array(n).fill(-1), tail = new Int32Array(n), heads = [];
  const cell = (v) => Math.floor(v / tol), hash = (i, j) => { let h = Math.imul(i | 0, 73856093) ^ Math.imul(j | 0, 19349663); h ^= h >>> 15; return h & (size - 1); };
  for (const p of order) {
    const ci = cell(X[p]), cj = cell(Y[p]);
    let hit = -1;
    for (let i = ci - 1; i <= ci + 1 && hit < 0; i++) for (let j = cj - 1; j <= cj + 1 && hit < 0; j++) {
      for (let q = hash(i, j); table[q] >= 0; q = (q + 1) & (size - 1)) { const r = table[q]; if (cell(X[r]) === i && cell(Y[r]) === j && Math.hypot(X[r] - X[p], Y[r] - Y[p]) <= tol) { hit = r; break; } }
    }
    if (hit >= 0) { next[tail[hit]] = p; tail[hit] = p; continue; }
    let q = hash(ci, cj);
    while (table[q] >= 0) q = (q + 1) & (size - 1);
    table[q] = p; tail[p] = p; heads.push(p);
  }
  const map = new Int32Array(n), xs = [], ys = [], zs = [], conflicts = [];
  let dup = 0;
  for (const r of heads) {
    const list = [];
    for (let p = r; p >= 0; p = next[p]) list.push(p);
    if (list.length > 1) list.sort((a, b) => Z[a] - Z[b] || a - b);
    const groups = [];
    for (const p of list) { const g = groups[groups.length - 1]; if (g && Z[p] - g.z <= tol0) g.list.push(p); else groups.push({ z: Z[p], list: [p] }); }
    if (groups.length > 1) conflicts.push({ x: X[r] + org[0], y: Y[r] + org[1], z: groups.map((g) => g.z), i: groups.map((g) => g.list[0]) });
    const one = groups.length > 1 && !!rule;
    const z1 = rule === 'max' ? groups[groups.length - 1].z : rule === 'min' ? groups[0].z : groups.reduce((s, g) => s + g.z, 0) / groups.length;
    for (const g of groups) {
      if (!one || g === groups[0]) { xs.push(X[r]); ys.push(Y[r]); zs.push(one ? z1 : g.z); }
      for (const p of g.list) { map[p] = xs.length - 1; if (X[p] !== X[r] || Y[p] !== Y[r] || Z[p] !== g.z) dup++; }
    }
  }
  return { X: xs, Y: ys, Z: zs, map, dup, conflicts };
}

/** Kendinden önceki bir yüzle planda tol'den derin örtüşen yüz sayısı */
function overlapCount(tin, tol) {
  const { X, Y, tri, grid: g } = tin, m = tri.length / 3;
  const apart = (a, b) => {
    for (let k = 0; k < 3; k++) {
      const p = tri[3 * a + k], q = tri[3 * a + ((k + 1) % 3)], L = tol * Math.hypot(X[q] - X[p], Y[q] - Y[p]);
      if (cross(X, Y, p, q, tri[3 * b]) <= L && cross(X, Y, p, q, tri[3 * b + 1]) <= L && cross(X, Y, p, q, tri[3 * b + 2]) <= L) return true;
    }
    return false;
  };
  const hit = new Uint8Array(m);
  let n = 0;
  for (let c = 0; c < g.nx * g.ny; c++) for (let i = g.start[c] + 1; i < g.start[c + 1]; i++) {
    const a = g.items[i]; // hücre içi sıra artandır
    for (let j = g.start[c]; j < i && !hit[a]; j++) if (!apart(a, g.items[j]) && !apart(g.items[j], a)) { hit[a] = 1; n++; }
  }
  return n;
}

/**
 * Toplanan kaynaktan yüzey (src/pv/terrainsrc.js collectTerrain).
 * @param {{pts: Float64Array, kind?: Uint8Array, segs?: Int32Array, faces?: Int32Array}} src pts: x, y, z (m); faces: nokta üçlüleri
 * @returns {{ok, errors: string[], tin: object|null, issues: {dup, conflicts, crossings, vertical, overlap}}} vertical: planda alanı olmayan yüz
 */
export function buildTin({ pts, kind = null, segs = null, faces = null }, { maxEdge = null, tol = 0.01, dupRule = '' } = {}) {
  const issues = { dup: 0, conflicts: [], crossings: [], vertical: 0, overlap: 0 }, n = (pts?.length || 0) / 3, bad = (e) => ({ ok: false, errors: [e], tin: null, issues });
  if (!n) return bad(t('Arazi kaynağında kotlu nokta yok'));
  if (!faces?.length) throw new Error('buildTin: nokta ve eğriden üçgenleme henüz yok'); // paket 1, ikinci bölüm (maxEdge orada kullanılır)
  if (segs?.length || kind?.some((k) => k !== KIND_FACE)) return bad(t('Aynı kayıtta hem yüzey hem nokta / eğri var: birini seçin'));
  let broken = 0;
  for (let i = 0; i < faces.length; i += 3) for (let k = 0; k < 3; k++) { const p = faces[i + k]; if (!(p >= 0 && p < n) || !Number.isFinite(pts[3 * p]) || !Number.isFinite(pts[3 * p + 1]) || !Number.isFinite(pts[3 * p + 2])) { broken++; break; } }
  if (broken || faces.length % 3) return bad(t('Arazi yüzünün köşesi geçersiz ({n} yüz): yüzey kurulmadı', { n: broken || 1 }));
  // yalnız yüzlerin köşeleri, kökü en küçük x, y'nin tam metresi
  const at = new Int32Array(n).fill(-1), used = [];
  let x0 = Infinity, y0 = Infinity;
  for (const p of faces) if (at[p] < 0) { at[p] = used.length; used.push(p); x0 = Math.min(x0, pts[3 * p]); y0 = Math.min(y0, pts[3 * p + 1]); }
  const org = [Math.floor(x0), Math.floor(y0)], X = Float64Array.from(used, (p) => pts[3 * p] - org[0]), Y = Float64Array.from(used, (p) => pts[3 * p + 1] - org[1]), Z = Float64Array.from(used, (p) => pts[3 * p + 2]);
  const M = mergePoints(X, Y, Z, tol, dupRule, org), tri = [];
  issues.dup = M.dup;
  issues.conflicts = M.conflicts.map((c) => ({ ...c, i: c.i.map((i) => used[i]) }));
  for (let i = 0; i < faces.length; i += 3) {
    const a = at[faces[i]], b = at[faces[i + 1]], c = at[faces[i + 2]], L = Math.max(Math.hypot(X[b] - X[a], Y[b] - Y[a]), Math.hypot(X[c] - X[b], Y[c] - Y[b]), Math.hypot(X[a] - X[c], Y[a] - Y[c]));
    if (!(Math.abs(cross(X, Y, a, b, c)) > 1e-4 * L)) { issues.vertical++; continue; } // plan genişliği 0,1 mm'den az
    const A = M.map[a], B = M.map[b], C = M.map[c];
    if (A !== B && B !== C && C !== A) tri.push(A, B, C); // tol'den ince yüz: köşeleri birleşti, yerini komşuları kapatır (dup'ta sayılı)
  }
  if (!tri.length) return bad(t('Yüzlerin hepsi düşey ya da alansız: yüzey kurulamadı'));
  const tin = makeTin(M.X, M.Y, M.Z, tri, { org });
  issues.overlap = overlapCount(tin, tol);
  return { ok: true, errors: [], tin, issues };
}

// ---------------- sorgular ----------------
/** (px, py) köke göre; üçgen içindeki kot. Ağırlıklar kısılır: sonuç üç köşe kotunun arasında kalır */
function zIn(tin, k, px, py) {
  const { X, Y, Z, tri } = tin, a = tri[3 * k], b = tri[3 * k + 1], c = tri[3 * k + 2];
  const wa = Math.max(0, (X[b] - px) * (Y[c] - py) - (Y[b] - py) * (X[c] - px)), wb = Math.max(0, (X[c] - px) * (Y[a] - py) - (Y[c] - py) * (X[a] - px)), wc = Math.max(0, (X[a] - px) * (Y[b] - py) - (Y[a] - py) * (X[b] - px));
  return Z[a] + (wb * (Z[b] - Z[a]) + wc * (Z[c] - Z[a])) / (wa + wb + wc);
}
/** Üçgenin eğimi (tanjant) */
function slopeOf(tin, k) {
  const { X, Y, Z, tri } = tin, a = tri[3 * k], b = tri[3 * k + 1], c = tri[3 * k + 2], d = cross(X, Y, a, b, c), p = Z[b] - Z[a], q = Z[c] - Z[a];
  return Math.hypot(p * (Y[c] - Y[a]) - q * (Y[b] - Y[a]), q * (X[b] - X[a]) - p * (X[c] - X[a])) / d;
}
/** Noktayı taşıyan üçgen; ortak kenarda kullanılabilir olan, onların içinde de düz (temkinli) olan */
function locate(tin, px, py) {
  if (!Number.isFinite(px) || !Number.isFinite(py)) return -1;
  const { X, Y, tri, flag, grid: g } = tin, q = cellY(g, py) * g.nx + cellX(g, px);
  let best = -1, rank = 0;
  for (let i = g.start[q]; i < g.start[q + 1]; i++) {
    const k = g.items[i], a = tri[3 * k], b = tri[3 * k + 1], c = tri[3 * k + 2];
    const e0 = (X[b] - X[a]) * (py - Y[a]) - (Y[b] - Y[a]) * (px - X[a]); if (e0 < 0 && e0 < -EPS * (Math.abs(X[b] - X[a]) + Math.abs(Y[b] - Y[a]))) continue;
    const e1 = (X[c] - X[b]) * (py - Y[b]) - (Y[c] - Y[b]) * (px - X[b]); if (e1 < 0 && e1 < -EPS * (Math.abs(X[c] - X[b]) + Math.abs(Y[c] - Y[b]))) continue;
    const e2 = (X[a] - X[c]) * (py - Y[c]) - (Y[a] - Y[c]) * (px - X[c]); if (e2 < 0 && e2 < -EPS * (Math.abs(X[a] - X[c]) + Math.abs(Y[a] - Y[c]))) continue;
    const r = flag[k] & FLAG.long ? 1 : flag[k] & FLAG.flat ? 3 : 2;
    if (r > 1 && e0 > 0 && e1 > 0 && e2 > 0) return k;
    if (r > rank) { rank = r; best = k; }
  }
  return best;
}
/** Üçgen numarası; arazi dışında −1. Kullanılamaz (long) üçgenin numarası da döner: neden flag'den okunur */
export const triAt = (tin, x, y) => locate(tin, x - tin.org[0], y - tin.org[1]);
/** Arazi kotu; dışarıda ya da kullanılamaz üçgende NaN */
export function zAt(tin, x, y) {
  const px = x - tin.org[0], py = y - tin.org[1], k = locate(tin, px, py);
  return k < 0 || tin.flag[k] & FLAG.long ? NaN : zIn(tin, k, px, py);
}

/**
 * Dışbükey dörtgenin (masanın plan izi) altındaki zemin; üçgenler kırpılır, örnekleme yoktur.
 * @returns {{cover: number, max: number, flags: number, gMax: number}} cover: kaplanan pay 0…1; max: z − a·(x − x₀) − b·(y − y₀) en büyüğü,
 *   (x₀, y₀) = quad[0]; flags: değilen üçgenlerin işaretleri (long dahil); gMax: en dik üçgenin eğimi (tanjant). Zemin yoksa max ve gMax NaN
 */
export function groundUnder(tin, quad, a, b) {
  const none = { cover: 0, max: NaN, flags: 0, gMax: NaN }, n = quad?.length || 0;
  if (n < 3) return none;
  const { X, Y, tri, flag, grid: g } = tin, ox = quad[0][0] - tin.org[0], oy = quad[0][1] - tin.org[1];
  let P = [], area = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = quad[i], q = quad[(i + 1) % n], x = p[0] - quad[0][0], y = p[1] - quad[0][1];
    P.push(x, y); area += x * (q[1] - quad[0][1]) - y * (q[0] - quad[0][0]);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  area = Math.abs(area) / 2;
  if (!(area > 1e-9) || !Number.isFinite(area)) return none;
  let sum = 0, max = -Infinity, flags = 0, gMax = -Infinity;
  const tick = ++g.tick, i1 = cellX(g, ox + x1), j1 = cellY(g, oy + y1);
  for (let j = cellY(g, oy + y0); j <= j1; j++) for (let i = cellX(g, ox + x0); i <= i1; i++) {
    const c = j * g.nx + i;
    for (let it = g.start[c]; it < g.start[c + 1]; it++) {
      const k = g.items[it];
      if (g.mark[k] === tick) continue;
      g.mark[k] = tick;
      const t0 = tri[3 * k], t1 = tri[3 * k + 1], t2 = tri[3 * k + 2];
      if (Math.min(X[t0], X[t1], X[t2]) >= ox + x1 || Math.max(X[t0], X[t1], X[t2]) <= ox + x0 || Math.min(Y[t0], Y[t1], Y[t2]) >= oy + y1 || Math.max(Y[t0], Y[t1], Y[t2]) <= oy + y0) continue;
      let Q = P;
      for (let e = 0; e < 3 && Q.length; e++) {
        const p = tri[3 * k + e], q = tri[3 * k + ((e + 1) % 3)];
        Q = clip(Q, X[p] - ox, Y[p] - oy, X[q] - X[p], Y[q] - Y[p]);
      }
      let s = 0;
      for (let r = 0, l = Q.length - 2; r < Q.length; l = r, r += 2) s += Q[l] * Q[r + 1] - Q[l + 1] * Q[r];
      s = Math.abs(s) / 2;
      if (!(s > 1e-10 * area)) continue; // yalnız kenarına değen komşu
      flags |= flag[k];
      if (flag[k] & FLAG.long) continue;
      sum += s; gMax = Math.max(gMax, slopeOf(tin, k));
      for (let r = 0; r < Q.length; r += 2) max = Math.max(max, zIn(tin, k, Q[r] + ox, Q[r + 1] + oy) - a * Q[r] - b * Q[r + 1]);
    }
  }
  return sum > 0 ? { cover: sum / area, max, flags, gMax } : { ...none, flags };
}
/** Çokgenin (x, y, x, y…) yarı düzlemle kesişimi: (px, py) noktasından (dx, dy) yönündeki doğrunun solu */
function clip(P, px, py, dx, dy) {
  const n = P.length;
  let pos = 0;
  for (let i = 0; i < n; i += 2) if (dx * (P[i + 1] - py) - dy * (P[i] - px) >= 0) pos += 2;
  if (pos === n) return P;
  const out = [];
  if (!pos) return out;
  let ax = P[n - 2], ay = P[n - 1], fa = dx * (ay - py) - dy * (ax - px);
  for (let i = 0; i < n; i += 2) {
    const bx = P[i], by = P[i + 1], fb = dx * (by - py) - dy * (bx - px);
    if (fa >= 0 !== fb >= 0) { const s = fa / (fa - fb); out.push(ax + s * (bx - ax), ay + s * (by - ay)); }
    if (fb >= 0) out.push(bx, by);
    ax = bx; ay = by; fa = fb;
  }
  return out;
}

let S0 = 0, S1 = 0;
const WAY = []; // ufuk ışınının hücreleri (hücre, giriş, çıkış, üst sınır); her çağrıda baştan yazılır
/** p + s·d ışınının üçgen içindeki [S0, S1] aralığı (lo…hi ile sınırlı); d birim, eps: üçgenin her kenarda genişletilmesi */
function rayIn(tin, k, px, py, dx, dy, lo, hi, eps) {
  const { X, Y, tri } = tin;
  S0 = lo; S1 = hi;
  for (let e = 0; e < 3; e++) {
    const a = tri[3 * k + e], b = tri[3 * k + ((e + 1) % 3)], ex = X[b] - X[a], ey = Y[b] - Y[a];
    const f0 = ex * (py - Y[a]) - ey * (px - X[a]) + eps * (Math.abs(ex) + Math.abs(ey)), f1 = ex * dy - ey * dx;
    if (f1 > 0) { const s = -f0 / f1; if (s > S0) S0 = s; } else if (f1 < 0) { const s = -f0 / f1; if (s < S1) S1 = s; } else if (f0 < 0) return false;
    if (S0 > S1) return false;
  }
  return true;
}
/** Işının geçtiği hücreler: fn(hücre, giriş, çıkış) */
function cellsAlong(g, px, py, dx, dy, lo, hi, fn) {
  let i = cellX(g, px + lo * dx), j = cellY(g, py + lo * dy), s = lo;
  for (;;) {
    const li = dx > 0 ? i + 1 : i, lj = dy > 0 ? j + 1 : j; // sıradaki iç ızgara çizgileri; dış çizgi yoktur
    const sx = dx !== 0 && li > 0 && li < g.nx ? (g.x0 + li * g.s - px) / dx : Infinity, sy = dy !== 0 && lj > 0 && lj < g.ny ? (g.y0 + lj * g.s - py) / dy : Infinity;
    const e = Math.max(s, Math.min(sx, sy));
    fn(j * g.nx + i, s, Math.min(e, hi));
    if (e >= hi) return; // çizgi kalmadıysa e sonsuzdur
    if (sx <= sy) i += dx > 0 ? 1 : -1; else j += dy > 0 ? 1 : -1;
    s = e;
  }
}

/** Tek doğru parçası (boy L > 0): {pts, len, gap}; pts[0] başlangıç noktasıdır */
function drapeLine(tin, A, B, L, eps) {
  const g = tin.grid, px = A[0] - tin.org[0], py = A[1] - tin.org[1], dx = (B[0] - A[0]) / L, dy = (B[1] - A[1]) / L, list = [], tick = ++g.tick;
  cellsAlong(g, px, py, dx, dy, 0, L, (c) => {
    for (let q = g.start[c]; q < g.start[c + 1]; q++) {
      const k = g.items[q];
      if (g.mark[k] === tick) continue;
      g.mark[k] = tick;
      if (!(tin.flag[k] & FLAG.long) && rayIn(tin, k, px, py, dx, dy, 0, L, eps)) list.push([S0, S1, k]);
    }
  });
  list.sort((p, q) => p[0] - q[0] || q[1] - p[1] || p[2] - q[2]);
  const pts = [[A[0], A[1], NaN]];
  let cur = 0, len = 0, gap = 0;
  const put = (s, z) => { pts.push(s >= L ? [B[0], B[1], z] : [A[0] + s * dx, A[1] + s * dy, z]); };
  for (const [s0, s1, k] of list) {
    if (s1 <= cur + 1e-7) continue; // yalnız kenarına değen ya da ortak kenarı ikinci kez veren üçgen
    if (s0 > cur + 1e-6) { gap += s0 - cur; cur = s0; put(cur, NaN); }
    const za = zIn(tin, k, px + cur * dx, py + cur * dy), end = s1 >= L - 1e-6, s = end ? L : s1, zb = zIn(tin, k, px + s * dx, py + s * dy), last = pts[pts.length - 1];
    if (Number.isNaN(last[2])) last[2] = za; // boşluğun bittiği nokta
    else if (Math.abs(za - last[2]) > 1e-4) { len += Math.abs(za - last[2]); put(cur, za); } // duvar: aynı yerde iki kot
    len += Math.hypot(s - cur, zb - za);
    cur = s; put(cur, zb);
    if (end) break;
  }
  if (cur < L) { gap += L - cur; put(L, NaN); }
  return { pts, len: len + gap, gap };
}

/**
 * Güzergâhın arazi üzerindeki boyu: üçgen kenarlarında bölünür.
 * @param {number[][]} pts [[x, y]…]
 * @returns {{pts: number[][], plan: number, len: number, gap: number}} pts: [x, y, z], arazi dışındaki güzergâh köşesinde z NaN'dır; gap: arazi
 *   verisi olmayan plan boyu (len içinde planda sayılır).
 *   Güzergâhta sayı olmayan koordinat varsa üç boy da NaN'dır
 */
export function drape(tin, pts) {
  const out = [];
  if (pts.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return { pts: pts.map((p) => [p[0], p[1], NaN]), plan: NaN, len: NaN, gap: NaN };
  if (pts.length) out.push([pts[0][0], pts[0][1], zAt(tin, pts[0][0], pts[0][1])]);
  let plan = 0, len = 0, gap = 0;
  for (let i = 1; i < pts.length; i++) {
    const A = pts[i - 1], B = pts[i], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (!(L > 0)) continue;
    plan += L;
    // önce kesin kırpma; boşluk kalırsa arazi kenarı boyunca yuvarlamayla dışarı düşen parça için genişletilmiş üçgenlerle yeniden
    let r = drapeLine(tin, A, B, L, 0);
    if (r.gap > 0) { const q = drapeLine(tin, A, B, L, EPS); if (q.gap < r.gap - 1e-6) r = q; }
    len += r.len; gap += r.gap;
    const last = out[out.length - 1], first = r.pts[0];
    if (Number.isNaN(last[2])) last[2] = first[2]; else if (Math.abs(first[2] - last[2]) > 1e-4) { len += Math.abs(first[2] - last[2]); out.push(first); }
    for (let q = 1; q < r.pts.length; q++) out.push(r.pts[q]);
  }
  return { pts: out, plan, len, gap };
}

/** Işının c hücresindeki üçgenlerde en büyük (zemin − z) / uzaklık; best'i geçemeyecek üçgene bakılmaz */
function horizonCell(tin, c, a, b, px, py, z, ux, uy, near, best) {
  const { Z, tri, flag, grid: g } = tin, tick = g.tick;
  for (let i = g.start[c]; i < g.start[c + 1]; i++) {
    const k = g.items[i];
    if (g.mark[k] === tick || flag[k] & FLAG.long) continue;
    const h = Math.max(Z[tri[3 * k]], Z[tri[3 * k + 1]], Z[tri[3 * k + 2]]) - z;
    if (!((h > 0 ? h / a : h / b) > best)) continue; // hücre dışında kalan parçası kendi hücresinde sınanır
    g.mark[k] = tick;
    if (!rayIn(tin, k, px, py, ux, uy, near, Infinity, EPS)) continue;
    const s0 = S0, s1 = S1, h1 = zIn(tin, k, px + s1 * ux, py + s1 * uy) - z, h0 = zIn(tin, k, px + s0 * ux, py + s0 * uy) - z;
    if (s1 > 1e-6 && h1 / s1 > best) best = h1 / s1;
    if (s0 > 1e-6) { if (h0 / s0 > best) best = h0 / s0; } else if (h0 > 1e-6) best = Infinity;
  }
  return best;
}
/**
 * Bir noktadan bakınca arazinin en büyük yükselti tanjantı: (zemin − z) / yatay uzaklık. Üçgen içinde bu oran uçlarda en büyüktür, sonuç kesindir.
 * @param {number} dx,dy bakış yönü; @param {{from?: number}} [o] from: bu uzaklıktan yakını sayılmaz
 * @returns {number} o yönde veri yoksa −Infinity; nokta zeminin altındaysa Infinity; girdi sayı değilse NaN
 */
export function horizonTan(tin, x, y, z, dx, dy, { from = 0 } = {}) {
  const l = Math.hypot(dx, dy), g = tin.grid, px = x - tin.org[0], py = y - tin.org[1], ux = dx / l, uy = dy / l, near = Math.max(0, from);
  if (!(l > 0) || !Number.isFinite(l + px + py + z + from)) return NaN;
  g.tick++;
  // hücrelerin üst sınırı en yüksek köşeden; önce orta uzaklığına göre en umutlu hücre, sonra yalnız onu geçebilecek olanlar
  let m = 0, top = -1, score = -Infinity;
  cellsAlong(g, px, py, ux, uy, near, Infinity, (c, a, b) => {
    const h = g.zMax[c] - z;
    if (h === -Infinity) return;
    const q = b === Infinity ? h / (a + g.s) : (2 * h) / (a + b);
    if (q > score) { score = q; top = m; }
    WAY[m++] = c; WAY[m++] = a; WAY[m++] = b; WAY[m++] = h > 0 ? h / a : h / b;
  });
  if (top < 0) return -Infinity;
  let best = horizonCell(tin, WAY[top], WAY[top + 1], WAY[top + 2], px, py, z, ux, uy, near, -Infinity);
  for (let i = 0; i < m; i += 4) if (WAY[i + 3] > best) best = horizonCell(tin, WAY[i], WAY[i + 1], WAY[i + 2], px, py, z, ux, uy, near, best);
  return best;
}

// ---------------- özet ----------------
/**
 * Yüzey özeti. Alan (plan, m²), kot ve eğim yalnız kullanılabilir üçgenlerden; eğim [%] alan ağırlıklıdır ve düz (flat) üçgenler girmez: onların
 * %0'ı ölçüm değildir, payları flatPct'tedir. Ölçülmüş alan yoksa ilgili değer null.
 */
export function tinStats(tin) {
  const { X, Y, Z, tri, flag } = tin, m = tri.length / 3, n = X.length, A = new Float64Array(m), G = new Float64Array(m), idx = [];
  let area = 0, flat = 0, long = 0, longN = 0, zMin = Infinity, zMax = -Infinity;
  for (let k = 0; k < m; k++) {
    A[k] = cross(X, Y, tri[3 * k], tri[3 * k + 1], tri[3 * k + 2]) / 2;
    if (flag[k] & FLAG.long) { longN++; long += A[k]; continue; }
    area += A[k];
    for (let e = 0; e < 3; e++) { const z = Z[tri[3 * k + e]]; if (z < zMin) zMin = z; if (z > zMax) zMax = z; }
    if (flag[k] & FLAG.flat) flat += A[k]; else if (A[k] > 0) { G[k] = 100 * slopeOf(tin, k); idx.push(k); }
  }
  idx.sort((a, b) => G[a] - G[b]);
  const meas = idx.reduce((s, k) => s + A[k], 0), pct = (p) => { let s = 0; for (const k of idx) { s += A[k]; if (s >= p * meas * (1 - 1e-12)) return G[k]; } return null; };
  // her kenar bir kez: anahtar (küçük köşe, büyük köşe)
  const keys = new Float64Array(3 * m), len = [];
  for (let i = 0; i < 3 * m; i++) { const a = tri[i], b = tri[i % 3 === 2 ? i - 2 : i + 1]; keys[i] = Math.min(a, b) * n + Math.max(a, b); }
  keys.sort();
  for (let i = 0; i < keys.length; i++) if (!i || keys[i] !== keys[i - 1]) { const a = Math.floor(keys[i] / n), b = keys[i] - a * n; len.push(Math.hypot(X[a] - X[b], Y[a] - Y[b])); }
  const L = Float64Array.from(len).sort(), ok = m > longN;
  return { n, m, area, zMin: ok ? zMin : null, zMax: ok ? zMax : null, p50: pct(0.5), p95: pct(0.95), max: idx.length ? G[idx[idx.length - 1]] : null,
    flatPct: area > 0 ? (100 * flat) / area : 0, longN, longPct: area + long > 0 ? (100 * long) / (area + long) : 0, medEdge: L.length ? L[L.length >> 1] : null };
}
/** En uzun üçgen kenarı önerisi [m]: ortanca kenarın 5 katı, iki anlamlı basamak */
export const suggestMaxEdge = (tin) => { const e = tinStats(tin).medEdge; return e > 0 ? +(5 * e).toPrecision(2) : null; };
