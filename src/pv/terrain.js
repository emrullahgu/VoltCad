// Arazi yüzeyi (TIN): kot sorgusu, masa altı zemin, arazi üzerindeki boy, ufuk açısı. Saf, DOM'suz; metre. Belge: docs/features/pvterrain.md
// Tin = {org:[x,y], X, Y, Z: Float64Array, tri: Int32Array(3m), flag: Uint8Array(m), grid, kind, map, thin, over}. over: birbirine binen yüzler (overlapCount), yoksa null. thin: verinin kenarında, neredeyse tek doğrudaki noktalar arasında kalan ince üçgenler (kotu
// kullanılır, eğimi ölçüm değildir) 1, yalnız yuvarlamadan doğanlar 2; yoksa null. kind: köşe türü, map: kaynak nokta → köşe (yoksa null). X ve Y köke (org) göredir; bütün işlevler
// dünya koordinatı (tinToFrame'den sonra (u, v)) alır. Üçgenler saat yönü tersine çevrilmiş tutulur.
// Veri yoksa sayı da yoktur: NaN, −Infinity (ufuk) ya da null (özet) döner; hiçbir yerde arazi dışına uzatma yapılmaz.
import { t, localeNum, numLocale } from '../i18n.js';

/** Üçgen işaretleri. flat: üç köşesi aynı eğriden (eğimi ölçüm değildir); long: kenarı sınırdan uzun (kullanılamaz, veri yok sayılır) */
export const FLAG = Object.freeze({ flat: 1, long: 2 });
const KIND_POINT = 1, KIND_CONTOUR = 2, KIND_BRK = 3, KIND_FACE = 5; // src/pv/terrainsrc.js KIND
/** Kenara tam değen noktada UTM yuvarlaması (yaklaşık 1e-9 m) üçgeni kaçırmasın */
const EPS = 1e-8;
/** Üçgenleme köşeleri 0,1 mm ızgaraya oturtur: verinin tam kenarındaki nokta ve çizgi, iki uç birlikte, en çok bu kadar [m] dışarıda kalır; arazi dışı sayılmaz */
export const RIM = 2e-4;
/** Kenarına göre yüksekliği bu orandan az olan kenar üçgeni incedir: ölçü saçılması eğimini belirler */
const THIN = 0.02;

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
    const big = i1 - i0 > 0 && j1 - j0 > 0 && (i1 - i0 + 1) * (j1 - j0 + 1) > 4, zm = flag[k] & FLAG.long ? -Infinity : Math.max(Z[a], Z[b], Z[c]);
    for (let j = j0; j <= j1; j++) for (let [i, l] = big ? span(g, j, xs, ys, e) : [i0, i1]; i <= l; i++) {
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
/** Üçgenin (her yandan e genişletilmiş) j satırında değdiği hücreler [ilk, son]: ince uzun üçgende kutusunun bütün hücrelerine bakılmaz */
function span(g, j, xs, ys, e) {
  const ya = j === 0 ? -Infinity : g.y0 + j * g.s - e, yb = j === g.ny - 1 ? Infinity : g.y0 + (j + 1) * g.s + e;
  let lo = Infinity, hi = -Infinity;
  for (let k = 0; k < 3; k++) {
    const l = (k + 1) % 3, up = ys[l] >= ys[k], p = up ? k : l, q = up ? l : k, dy = ys[q] - ys[p]; // p altta
    if (ys[p] > yb || ys[q] < ya) continue;
    const a = ys[p] >= ya ? xs[p] : xs[p] + ((ya - ys[p]) / dy) * (xs[q] - xs[p]), b = ys[q] <= yb ? xs[q] : xs[p] + ((yb - ys[p]) / dy) * (xs[q] - xs[p]);
    lo = Math.min(lo, a, b); hi = Math.max(hi, a, b);
  }
  return lo > hi ? [0, -1] : [cellX(g, lo - e), cellX(g, hi + e)];
}
const cross = (X, Y, a, b, c) => (X[b] - X[a]) * (Y[c] - Y[a]) - (Y[b] - Y[a]) * (X[c] - X[a]);

// ---------------- kurma ----------------
/** Hazır üçgenlerden yüzey. X, Y: org'a göre; tri: köşe üçlüleri (yönü önemsiz) */
export function makeTin(X0, Y0, Z0, tri0, { org = [0, 0], flag: flag0 = null, kind = null, map = null, thin = null, over = null } = {}) {
  const X = Float64Array.from(X0), Y = Float64Array.from(Y0), Z = Float64Array.from(Z0), tri = Int32Array.from(tri0), flag = flag0 ? Uint8Array.from(flag0) : new Uint8Array(tri.length / 3);
  for (let i = 0; i < tri.length; i += 3) if (cross(X, Y, tri[i], tri[i + 1], tri[i + 2]) < 0) { const q = tri[i + 1]; tri[i + 1] = tri[i + 2]; tri[i + 2] = q; }
  return { org: [org[0], org[1]], X, Y, Z, tri, flag, grid: makeGrid(X, Y, Z, tri, flag), kind, map, thin, over };
}
/** Aynı üçgenler dizi çerçevesinde (F: arrayFrame): x yerine u, y yerine v */
export function tinToFrame(tin, F) {
  const n = tin.X.length, U = new Float64Array(n), V = new Float64Array(n);
  for (let i = 0; i < n; i++) { const p = F.toLocal([tin.X[i], tin.Y[i]]); U[i] = p[0]; V[i] = p[1]; }
  return makeTin(U, V, tin.Z, tin.tri, { org: F.toLocal(tin.org), flag: tin.flag, kind: tin.kind, map: tin.map, thin: tin.thin, over: tin.over });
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

// ---------------- kısıtlı Delaunay ----------------
// Koordinatlar 0,1 mm ızgarada tamsayıdır. Yöntem: Lawson'ın artımlı eklemesi ve kenar çevirmesi, kabuk dışı için hayalet köşe; noktalar BRIO (Amenta,
// Choi, Rote) sırasıyla girer. Hatlar önce kesişme noktalarında bölünür (Hobby), sonra kestikleri köşegenler çevrilerek yerleşir (Sloan). Yüklemlerin hata payı Shewchuk'un kayan nokta sınırlarıdır.
const UNIT = 1e4, SAFE = 2 ** 53, REACH = 1e8; // REACH [m]: bundan geniş yayılan koordinat dünyada olamaz
/** (a, b, c) saat yönü tersine dönüyorsa artı. Girdi tamsayıysa işareti kesindir */
export function orient2d(ax, ay, bx, by, cx, cy) {
  const l = (bx - ax) * (cy - ay), r = (by - ay) * (cx - ax), d = l - r, s = Math.abs(l) + Math.abs(r);
  if (s < SAFE || Math.abs(d) > 3.4e-16 * s) return d;
  const B = BigInt;
  return Number(B(bx - ax) * B(cy - ay) - B(by - ay) * B(cx - ax));
}
/** d, saat yönü tersine sıralı (a, b, c) çemberinin içindeyse artı. Girdi tamsayıysa işareti kesindir */
export function incircle(ax, ay, bx, by, cx, cy, dx, dy) {
  ax -= dx; ay -= dy; bx -= dx; by -= dy; cx -= dx; cy -= dy;
  const p = bx * cy, q = cx * by, r = cx * ay, s = ax * cy, u = ax * by, v = bx * ay, al = ax * ax + ay * ay, bl = bx * bx + by * by, cl = cx * cx + cy * cy;
  const det = al * (p - q) + bl * (r - s) + cl * (u - v), sum = al * (Math.abs(p) + Math.abs(q)) + bl * (Math.abs(r) + Math.abs(s)) + cl * (Math.abs(u) + Math.abs(v)), err = 1.2e-15 * sum;
  if (sum < SAFE || Math.abs(det) > err) return det;
  const m = Math.imul;
  // kesin değer 2·err'den küçüktür: 2^31'e sığıyorsa 2^32'ye göre kalanı değerin kendisidir (düzgün ızgarada BigInt'ten çok daha hızlı)
  if (err < 2 ** 30) return (m(m(ax, ax) + m(ay, ay), m(bx, cy) - m(cx, by)) + m(m(bx, bx) + m(by, by), m(cx, ay) - m(ax, cy)) + m(m(cx, cx) + m(cy, cy), m(ax, by) - m(bx, ay))) | 0;
  const B = BigInt, X = B(ax), Y = B(ay), P = B(bx), Q = B(by), R = B(cx), S = B(cy);
  return Number((X * X + Y * Y) * (P * S - R * Q) + (P * P + Q * Q) * (R * Y - X * S) + (R * R + S * S) * (X * Q - P * Y));
}
/** Ekleme sırası: rastgele turlar (her turda nokta sayısı ikiye katlanır), tur içinde sıra numarasına göre Hilbert eğrisi. X artan sırada gelir */
function insertionOrder(Y, n) {
  const ys = Float64Array.from(Y).sort(), key = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let lo = 0, hi = 4096;
    while (hi - lo > 1) { const c = (lo + hi) >> 1; if (ys[Math.floor((c * n) / 4096)] <= Y[i]) lo = c; else hi = c; }
    let x = Math.floor((i * 4096) / n), y = lo, h = 0, q = Math.imul(i + 1, 0x9e3779b1);
    for (let s = 2048; s; s >>= 1) { const a = x & s ? 1 : 0, b = y & s ? 1 : 0; h = h * 4 + ((3 * a) ^ b); if (!b) { if (a) { x = 4095 - x; y = 4095 - y; } const w = x; x = y; y = w; } }
    q = Math.imul(q ^ (q >>> 15), 0x85ebca6b); q ^= q >>> 13;
    key[i] = ((31 - Math.min(31, Math.clz32(q))) * 2 ** 24 + h) * n + i; // baştaki sıfırı çok olan (az nokta) önce
  }
  key.sort();
  return key.map((v) => v % n);
}

const STOP = {};
/**
 * @param X0,Y0 tamsayı, (x, y) sırasında, hepsi ayrı; Z0; K0: köşe türü; segs: [{a, b, contour}] köşe numaraları, sıralı ve tekrarsız
 * @returns {{line}: hepsi tek doğruda | {stuck: [x, y]}: kısıtlar yerleşmedi | {X, Y, Z, K, n, V, O, C, nt, crossings}}
 *   V: yarım kenarın başlangıç köşesi (−1 hayalet), O: karşı yarım kenar, C: kısıt numarası + 1
 */
function triangulate(X0, Y0, Z0, K0, segs, tol) {
  const n0 = X0.length, S = segs.length, order = insertionOrder(Y0, n0), side0 = (a, b, c) => orient2d(X0[a], Y0[a], X0[b], Y0[b], X0[c], Y0[c]);
  let first = 2;
  while (first < n0 && side0(order[0], order[1], order[first]) === 0) first++;
  if (first >= n0) return { line: true };
  const third = order[first]; order[first] = order[2]; order[2] = third;
  let X = X0, Y = Y0, Z = Z0, K = K0, nv = n0, nt = 0, cap = 2 * n0 + 64, V = new Int32Array(3 * cap), O = new Int32Array(3 * cap), C = new Int32Array(3 * cap), at = new Int32Array(n0);
  let work = 0, limit = Infinity, here = 0;
  const stack = [], crossings = [];
  const more = (A, l) => { const B = new A.constructor(l); B.set(A); return B; };
  const nx = (e) => (e % 3 === 2 ? e - 2 : e + 1), pv = (e) => (e % 3 === 0 ? e + 2 : e - 1);
  const side = (a, b, c) => orient2d(X[a], Y[a], X[b], Y[b], X[c], Y[c]);
  const tick = () => { if (++work > limit) throw STOP; };
  const tri = (a, b, c) => {
    if (nt === cap) { cap *= 2; V = more(V, 3 * cap); O = more(O, 3 * cap); C = more(C, 3 * cap); }
    const e = 3 * nt++; V[e] = a; V[e + 1] = b; V[e + 2] = c;
    if (a >= 0) at[a] = e; if (b >= 0) at[b] = e + 1; if (c >= 0) at[c] = e + 2;
    return e;
  };
  const link = (e, f) => { O[e] = f; O[f] = e; };
  const move = (from, to) => { O[to] = O[from]; O[O[from]] = to; C[to] = C[from]; };
  const before = (a, b) => X[a] < X[b] || (X[a] === X[b] && Y[a] < Y[b]);
  /** e: a→b, karşı köşeler c ve d; kenar c–d olur. Yeni üçgenler: (c, a, d) → e2, e, e1 ve (d, b, c) → f2, f, f1 */
  const flip = (e) => {
    const f = O[e], e1 = nx(e), f1 = nx(f), c = V[pv(e)], d = V[pv(f)], a = V[e], b = V[f];
    const oa = O[f1], ca = C[f1], ob = O[e1], cb = C[e1];
    link(e, oa); C[e] = ca; link(f, ob); C[f] = cb;
    V[e1] = d; V[f1] = c; link(e1, f1); C[e1] = C[f1] = 0;
    if (a >= 0) at[a] = e; if (b >= 0) at[b] = f; if (c >= 0) at[c] = f1; if (d >= 0) at[d] = e1;
  };
  const bad = (e) => {
    if (C[e]) return false;
    const f = O[e], a = V[e], b = V[f], c = V[pv(e)], d = V[pv(f)];
    if (c < 0 || d < 0) return false;
    if (a < 0) return side(d, b, c) > 0; // kabuk kenarları d→b→c içbükey: arası üçgen olur
    if (b < 0) return side(c, a, d) > 0;
    const s = incircle(X[a], Y[a], X[b], Y[b], X[c], Y[c], X[d], Y[d]);
    return s > 0 || (s === 0 && before(before(c, d) ? c : d, before(a, b) ? a : b));
  };
  const legalize = () => {
    while (stack.length) {
      const e = stack.pop(); tick();
      if (!bad(e)) continue;
      const f = O[e]; flip(e); stack.push(e, pv(e), f, pv(f));
    }
  };
  /** t üçgeninden başlayıp noktaya yürür: kind 0 içinde, 1 kenarında (e), 2 köşesinde (V[e]) */
  let foundKind = 0;
  const locate = (x, y, t) => {
    let e = 3 * t, r = 0;
    for (let k = 0; k < 3; k++) if (V[e + k] < 0) { e = O[nx(e + k)]; break; }
    for (;;) {
      tick();
      const b = e - (e % 3), z = []; let go = -1;
      if (V[b] < 0 || V[b + 1] < 0 || V[b + 2] < 0) { foundKind = 0; return b; }
      r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff; // başlangıç kenarı değişir: Delaunay olmayan ağda da döngüye girmez
      for (let i = 0; i < 3; i++) {
        const k = b + ((i + (r >> 16)) % 3), p = V[k], q = V[nx(k)], s = orient2d(X[p], Y[p], X[q], Y[q], x, y);
        if (s < 0) { go = k; break; }
        if (s === 0) z.push(k);
      }
      if (go >= 0) { e = O[go]; continue; }
      foundKind = z.length;
      return z.length === 2 ? (nx(z[0]) === z[1] ? z[1] : z[0]) : z.length ? z[0] : b;
    }
  };
  /** v köşesini locate'in bulduğu yere koyar */
  const put = (v, e) => {
    if (foundKind === 0) {
      const a = V[e], b = V[e + 1], c = V[e + 2], p = tri(b, c, v), q = tri(c, a, v);
      move(e + 1, p); move(e + 2, q);
      V[e + 2] = v; at[v] = e + 2; if (a >= 0) at[a] = e; if (b >= 0) at[b] = e + 1; if (c >= 0) at[c] = q;
      link(e + 1, p + 2); link(p + 1, q + 2); link(q + 1, e + 2); C[e + 1] = C[p + 2] = C[p + 1] = C[q + 2] = C[q + 1] = C[e + 2] = 0;
      stack.push(e, p, q);
    } else {
      const f = O[e], e1 = nx(e), e2 = pv(e), f1 = nx(f), f2 = pv(f), a = V[e], b = V[f], c = V[e2], d = V[f2], k = C[e], p = tri(v, b, c), q = tri(v, a, d);
      move(e1, p + 1); move(f1, q + 1);
      V[e1] = v; V[f1] = v; at[v] = e1; if (a >= 0) at[a] = e; if (b >= 0) at[b] = f;
      link(e, q); link(p, f); link(e1, p + 2); link(f1, q + 2); C[e] = C[q] = C[p] = C[f] = k; C[e1] = C[p + 2] = C[f1] = C[q + 2] = 0;
      stack.push(e2, p + 1, f2, q + 1);
    }
    legalize();
  };

  { // ilk üçgen ve üç hayaleti
    let [a, b, c] = order;
    if (side(a, b, c) < 0) { const w = b; b = c; c = w; }
    const e = tri(a, b, c), g = [tri(b, a, -1), tri(c, b, -1), tri(a, c, -1)];
    for (let k = 0; k < 3; k++) { link(e + k, g[k]); link(g[k] + 1, g[(k + 2) % 3] + 2); }
    for (let i = 3; i < n0; i++) { const v = order[i], h = locate(X[v], Y[v], Math.floor(at[order[i - 1]] / 3)); put(v, h); }
  }

  // ---- kısıtlar ----
  limit = work + 2e7 + 300 * (n0 + S);
  const zLine = (id, x, y) => { const { a, b } = segs[id], dx = X[b] - X[a], dy = Y[b] - Y[a], s = ((x - X[a]) * dx + (y - Y[a]) * dy) / (dx * dx + dy * dy); return Z[a] + Math.min(1, Math.max(0, s)) * (Z[b] - Z[a]); };
  /** Hat bu köşeden geçiyor: kot uyuşmazlığı yazılır, köşe hattın türünü alır */
  const pass = (v, id) => {
    const z = zLine(id, X[v], Y[v]);
    if (Math.abs(z - Z[v]) > tol) crossings.push({ x: X[v], y: Y[v], z1: z, z2: Z[v] });
    if (segs[id].contour) K[v] = KIND_CONTOUR; else if (K[v] !== KIND_CONTOUR) K[v] = KIND_BRK;
  };
  const mark = (e, id) => { if (!C[e]) C[e] = C[O[e]] = id + 1; };
  let A = 0, B = 0, onEdge = false;
  /** A→B yönündeki ilk kenar (onEdge) ya da B→A'nınki; iki uçta birlikte döner: çok kenarlı köşede uzun arama olmaz. Bulunan uç A olur */
  const aim = () => {
    let h = at[A], g = at[B];
    for (;;) {
      tick();
      if (ahead(h, A, B)) return h;
      if (ahead(g, B, A)) { const w = A; A = B; B = w; return g; }
      h = O[pv(h)]; g = O[pv(g)];
    }
  };
  const ahead = (h, a, b) => {
    const p = V[nx(h)], q = V[pv(h)];
    onEdge = true;
    if (p === b) return true;
    if (p < 0) return false;
    const s = side(a, b, p);
    if (s === 0) return (X[b] - X[a]) * (X[p] - X[a]) + (Y[b] - Y[a]) * (Y[p] - Y[a]) > 0;
    onEdge = false;
    return s < 0 && q >= 0 && q !== b && side(a, b, q) > 0;
  };
  const todo = [], touched = [], wait = [];
  /** Hattın geçtiği üçgenler (kenar boyunca giderken iki yandakiler) */
  const walk = (id, see) => {
    A = segs[id].a; B = segs[id].b;
    while (A !== B) {
      here = A;
      const h = aim();
      see(Math.floor(h / 3));
      if (onEdge) { see(Math.floor(O[h] / 3)); A = V[nx(h)]; continue; }
      for (let e = nx(h); ;) {
        tick();
        const f = O[e], d = V[pv(f)], s = d === B ? 0 : side(A, B, d);
        see(Math.floor(f / 3));
        if (s === 0) { A = d; break; }
        e = s < 0 ? pv(f) : nx(f);
      }
    }
  };
  const real = (k) => V[3 * k] >= 0 && V[3 * k + 1] >= 0 && V[3 * k + 2] >= 0;
  /** Üçgen başına oradan geçen hatlar: list[start[k]…start[k + 1]] */
  const through = () => {
    const T = [], I = [];
    for (let id = 0; id < S; id++) walk(id, (k) => { if (real(k)) { if (T.length > 1e7) throw STOP; T.push(k); I.push(id); } });
    const start = new Int32Array(nt + 1), list = new Int32Array(T.length);
    for (const k of T) start[k + 1]++;
    for (let k = 0; k < nt; k++) start[k + 1] += start[k];
    const fill = start.slice();
    for (let i = 0; i < T.length; i++) list[fill[T[i]]++] = I[i];
    return [start, list];
  };
  /** Kesişme noktaları, ızgaraya yuvarlanmış: aynı üçgenden geçen hatlar ikişer ikişer sınanır */
  const meet = () => {
    const [start, list] = through(), P = [], SA = Int32Array.from(segs, (q) => q.a), SB = Int32Array.from(segs, (q) => q.b);
    // ana uç: çok hattın birleştiği uç. Ana ucu aynı olan hatlar kesişmez; art arda dizilince birlikte atlanır (çok kollu köşe)
    const deg = new Int32Array(nv);
    for (let i = 0; i < S; i++) { deg[SA[i]]++; deg[SB[i]]++; }
    const hub = SA.map((a, i) => (deg[a] >= deg[SB[i]] ? a : SB[i]));
    for (let k = 0; k < nt; k++) if (start[k + 1] - start[k] > 32) list.subarray(start[k], start[k + 1]).sort((p, q) => hub[p] - hub[q] || p - q);
    for (let k = 0, g = 0; k < nt; k++) for (let i = start[k]; i < start[k + 1]; i++) {
      if (i === start[k] || hub[list[i]] !== hub[list[i - 1]]) g = i;
      for (let j = start[k]; j < g; j++) {
        tick();
        const p1 = Math.min(list[i], list[j]), p2 = Math.max(list[i], list[j]), a = SA[p1], b = SB[p1], c = SA[p2], d = SB[p2];
        if (a === c || a === d || b === c || b === d) continue;
        const s = side(a, b, c), r = side(a, b, d);
        if (!(s < 0 ? r > 0 : s > 0 && r < 0)) continue;
        const u = side(c, d, a), v = side(c, d, b);
        if (!(u < 0 ? v > 0 : u > 0 && v < 0)) continue;
        const w = s / (s - r), x = X[c] + w * (X[d] - X[c]), y = Y[c] + w * (Y[d] - Y[c]);
        // yalnız kesişmenin olduğu üçgende (2 birim payla) yazılır: birlikte giden iki hat her üçgende yeniden yazılmasın
        let own = true;
        for (let e = 3 * k; e < 3 * k + 3 && own; e++) { const p = V[e], q = V[nx(e)], ex = X[q] - X[p], ey = Y[q] - Y[p]; own = ex * (y - Y[p]) - ey * (x - X[p]) >= -2 * (Math.abs(ex) + Math.abs(ey)); }
        if (own) { if (P.length > 1.2e6) { here = a; throw STOP; } P.push([Math.round(x), Math.round(y)]); }
      }
    }
    P.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    return P.filter((p, i) => !i || p[0] !== P[i - 1][0] || p[1] !== P[i - 1][1]);
  };
  /**
   * Hat başına üstünden geçtiği köşeler, sırayla: yuvarlama karesinden (köşe ± yarım birim; sol ve alt kenar içeride) geçtiği her köşe. Bütün
   * hatlar böyle bölününce parçalar yalnız köşelerde buluşur (Hobby'nin yuvarlama yöntemi): yuvarlama yeni kesişme doğurmaz.
   */
  const paths = () => {
    const [start, list] = through(), L = segs.map(() => []), triSeen = new Int32Array(nt).fill(-1), segSeen = new Int32Array(S).fill(-1);
    /** p–q doğru parçası v'nin karesine değiyor mu; open: sağ ve üst kenar dışarıda */
    const hit = (p, q, v, open) => {
      if (X[q] < X[p] || (X[q] === X[p] && Y[q] < Y[p])) { const w = p; p = q; q = w; }
      if (X[v] < X[p] || X[v] > X[q] || Y[v] < Math.min(Y[p], Y[q]) || Y[v] > Math.max(Y[p], Y[q])) return false;
      const dx = X[q] - X[p], dy = Y[q] - Y[p], h = dx + Math.abs(dy), f = 2 * side(p, q, v);
      return Math.abs(f) < h || (f === h && (!open || dy <= 0)) || (f === -h && (!open || dx === 0));
    };
    for (let v = 0; v < nv; v++) {
      // karesine değen üçgenler: v'nin çevresi ve kareye değen kenarların ötesi
      const h0 = at[v]; let h = h0;
      do { todo.push(Math.floor(h / 3)); h = O[pv(h)]; } while (h !== h0);
      while (todo.length) {
        const k = todo.pop();
        if (triSeen[k] === v || !real(k)) continue;
        triSeen[k] = v; tick();
        for (let i = start[k]; i < start[k + 1]; i++) { const id = list[i], { a, b } = segs[id]; if (segSeen[id] !== v) { segSeen[id] = v; if (v !== a && v !== b && hit(a, b, v, true)) L[id].push(v); } }
        for (let e = 3 * k; e < 3 * k + 3; e++) if (V[e] !== v && V[nx(e)] !== v && hit(V[e], V[nx(e)], v, false)) todo.push(Math.floor(O[e] / 3));
      }
    }
    return L.map((l, id) => { const { a, b } = segs[id], s = (v) => (X[v] - X[a]) * (X[b] - X[a]) + (Y[v] - Y[a]) * (Y[b] - Y[a]); if (l.length > 1) l.sort((v, w) => s(v) - s(w)); return [a, ...l, b]; });
  };
  /** Kesişme noktaları köşe olur, hatlar köşelerinde bölünür: [köşe, köşe, hat]… */
  const split = () => {
    const P = meet(), H = P.length, out = [];
    if (nv + H - n0 > 300000) throw STOP;
    if (H) {
      const l = nv + H; X = more(X, l); Y = more(Y, l); Z = more(Z, l); K = more(K, l); at = more(at, l);
      let from = 0;
      for (const i of insertionOrder(P.map((p) => p[1]), H)) {
        const h = locate(P[i][0], P[i][1], from);
        if (foundKind === 2) { from = Math.floor(h / 3); continue; }
        X[nv] = P[i][0]; Y[nv] = P[i][1]; put(nv, h); from = Math.floor(at[nv++] / 3);
      }
    }
    const on = Array.from({ length: nv - n0 }, () => []);
    paths().forEach((L, id) => {
      for (let i = 1; i < L.length; i++) { out.push(L[i - 1], L[i], id); if (i < L.length - 1) { if (L[i] < n0) pass(L[i], id); else on[L[i] - n0].push(id); } }
    });
    // yeni köşenin kotu: üstünden geçen eğrilerin, eğri yoksa bütün hatların ortalaması
    on.forEach((ids, i) => {
      const v = n0 + i, z = ids.map((id) => zLine(id, X[v], Y[v])), c = z.filter((_, q) => segs[ids[q]].contour), use = c.length ? c : z, lo = z.reduce((p, q) => Math.min(p, q)), hi = z.reduce((p, q) => Math.max(p, q));
      Z[v] = use.reduce((p, q) => p + q, 0) / use.length; K[v] = c.length ? KIND_CONTOUR : KIND_BRK;
      if (hi - lo > tol) crossings.push({ x: X[v], y: Y[v], z1: lo, z2: hi });
    });
    return out;
  };
  /** p–q parçası üçgen kenarı (ya da ardışık kenarlar) olur */
  const place = (p, q, k) => {
    A = p; B = q;
    while (A !== B) {
      here = A;
      const h = aim();
      if (onEdge) { const w = V[nx(h)]; mark(h, k); if (w !== B) pass(w, k); A = w; continue; }
      // önce yalnız bakılır: hat hangi köşede biter
      let e = nx(h), w = -1;
      for (;;) {
        tick();
        if (C[e]) throw STOP; // bölünmüş hatlar kesişmez; yine de olursa yüzey yerine hata
        const f = O[e], d = V[pv(f)], s = d === B ? 0 : side(A, B, d);
        if (s === 0) { w = d; break; }
        e = s < 0 ? pv(f) : nx(f);
      }
      // A–w arasını kesen köşegenler: dışbükey dörtgende çevrilir. Kesen sayısı azalınca bir geri dönülür (öncekinin dörtgeni değişti);
      // kalanlar (wait) sonraki turda
      let start = nx(h);
      do {
        wait.length = 0; e = start;
        for (;;) {
          tick();
          const f = O[e], a = V[e], b = V[f], c = V[pv(e)], d = V[pv(f)], s = d === w ? 0 : side(A, w, d);
          let to, back = false;
          if (side(c, a, d) > 0 && side(d, b, c) > 0) {
            flip(e); touched.push(e, f); to = s < 0 ? pv(f) : e;
            if (c === A) start = to; else if (s !== 0 && s < 0 !== side(A, w, c) < 0) wait.push(s < 0 ? nx(e) : nx(f)); else back = wait.length > 0;
          } else { wait.push(e); to = s < 0 ? pv(f) : nx(f); }
          if (back) e = wait.pop(); else if (s === 0) break; else e = to;
        }
      } while (wait.length);
      const b = B; B = w;
      mark(aim(), k); // A ile w yer değişmiş olabilir
      for (const g of touched) stack.push(g, nx(g), pv(g));
      touched.length = 0; legalize();
      B = b; A = w;
      if (w !== b) pass(w, k);
    }
  };
  /** Kısıt kenarına tol'den yakın olup üstüne tam düşmeyen köşe de aynı yerdir (kesişmede bölünen hat 0,1 mm kayar): kotu hattınkinden farklıysa yazılır */
  const beside = () => {
    const w = Math.max(tol * UNIT, 2), key = (x, y) => `${x} ${y}`, seen = new Set(crossings.map((c) => key(c.x, c.y))), last = new Int32Array(nt).fill(-1);
    for (let h = 0; h < 3 * nt; h++) if (C[h]) {
      const a = V[h], b = V[nx(h)], id = C[h] - 1, dx = X[b] - X[a], dy = Y[b] - Y[a], l = dx * dx + dy * dy;
      todo.push(h);
      while (todo.length) {
        const e = todo.pop(), v = V[pv(e)], f = Math.floor(e / 3); tick();
        if (v < 0 || last[f] === h) continue;
        last[f] = h;
        const x = X[v] - X[a], y = Y[v] - Y[a], s = x * dx + y * dy;
        if (!(s > 0 && s < l) || Math.abs(x * dy - y * dx) > w * Math.sqrt(l)) continue;
        const z = zLine(id, X[v], Y[v]), k = key(X[v], Y[v]);
        if (Math.abs(z - Z[v]) > tol && !seen.has(k)) { seen.add(k); crossings.push({ x: X[v], y: Y[v], z1: z, z2: Z[v] }); }
        for (const g of [nx(e), pv(e)]) if (!C[g]) todo.push(O[g]);
      }
    }
  };
  try { if (S) { const L = split(); for (let i = 0; i < L.length; i += 3) place(L[i], L[i + 1], L[i + 2]); beside(); } } catch (x) { if (x !== STOP) throw x; return { stuck: [X[here], Y[here]] }; }
  return { X, Y, Z, K, n: nv, V, O, C, nt, crossings };
}

const metre = (v) => localeNum(v, numLocale(), 2, false); // fmtNum bir milyondan büyük koordinatı üslü yazar
/** Nokta, eğri ve kırık hattan yüzey (buildTin) */
function fromPoints(pts, kind, segs, n, { maxEdge, tol, dupRule }, issues, bad) {
  let broken = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = pts[3 * i], y = pts[3 * i + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(pts[3 * i + 2])) { broken++; continue; }
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (!broken && !(Math.max(x1 - x0, y1 - y0) < REACH)) broken = n;
  if (broken || !Number.isInteger(n)) return bad(t('Arazi noktasının koordinatı geçersiz ({n} nokta): yüzey kurulmadı', { n: broken || 1 }));
  for (const p of segs) if (!(p >= 0 && p < n)) broken++;
  if (broken || segs.length % 2) return bad(t('Kırık hattın ucu geçersiz ({n} uç): yüzey kurulmadı', { n: broken || 1 }));
  const org = [Math.floor(x0), Math.floor(y0)], snap = (v) => Math.round(v * UNIT) / UNIT;
  const M = mergePoints(Float64Array.from({ length: n }, (_, i) => snap(pts[3 * i] - org[0])), Float64Array.from({ length: n }, (_, i) => snap(pts[3 * i + 1] - org[1])), Float64Array.from({ length: n }, (_, i) => pts[3 * i + 2]), tol, dupRule || 'mean', org);
  issues.dup = M.dup; issues.conflicts = M.conflicts;
  const N = M.X.length, K = new Uint8Array(N).fill(KIND_POINT);
  if (kind) for (let i = 0; i < n; i++) { const v = M.map[i]; if (kind[i] === KIND_CONTOUR) K[v] = KIND_CONTOUR; else if (kind[i] === KIND_BRK && K[v] !== KIND_CONTOUR) K[v] = KIND_BRK; }
  // aynı iki köşe arasındaki kısıt bir kez; eğri olan önce gelir
  const S = [];
  for (let i = 0; i < segs.length; i += 2) { const p = M.map[segs[i]], q = M.map[segs[i + 1]]; if (p !== q) S.push({ a: Math.min(p, q), b: Math.max(p, q), contour: kind?.[segs[i]] === KIND_CONTOUR && kind[segs[i + 1]] === KIND_CONTOUR }); }
  S.sort((p, q) => p.a - q.a || p.b - q.b || q.contour - p.contour);
  const int = (v) => Float64Array.from(v, (q) => Math.round(q * UNIT));
  const R = triangulate(int(M.X), int(M.Y), Float64Array.from(M.Z), K, S.filter((s, i) => !i || s.a !== S[i - 1].a || s.b !== S[i - 1].b), tol);
  if (R.line) return bad(t('Arazi noktaları tek doğru üzerinde ya da üçten az: yüzey kurulamadı'));
  if (R.stuck) return bad(t('Kırık hatlar üçgenlenemedi: {x}; {y} çevresini düzeltin', { x: metre(R.stuck[0] / UNIT + org[0]), y: metre(R.stuck[1] / UNIT + org[1]) }));
  issues.crossings = R.crossings.map((c) => ({ ...c, x: c.x / UNIT + org[0], y: c.y / UNIT + org[1] }));
  const m = R.nt, X = R.X.slice(0, R.n).map((v) => v / UNIT), Y = R.Y.slice(0, R.n).map((v) => v / UNIT), Z = R.Z.slice(0, R.n), tri = new Int32Array(3 * m), flag = new Uint8Array(m), { V, C } = R;
  // kenar üçgenleri: kabuktan başlanır, elenenin ötesindeki de elenebilir; çizilmiş hat aşılmaz. 2: yüksekliği
  // ızgara yuvarlaması kadar (noktalar gerçekte aynı doğrudadır; kot komşusundan okunur), 1: öteki inceler
  const side = new Uint8Array(m), { O } = R, real = (e) => { const b = e - (e % 3); return V[b] >= 0 && V[b + 1] >= 0 && V[b + 2] >= 0; }, rim = [];
  for (let e = 0; e < 3 * m; e++) if (!real(e) && real(O[e])) rim.push(O[e]);
  for (const [mark, few] of [[2, (h) => h < RIM], [1, (h, l) => h < THIN * l]]) for (let i = 0; i < rim.length; i++) {
    const e = rim[i], b = e - (e % 3), p = V[e], q = V[b + ((e + 1) % 3)], l = Math.hypot(X[q] - X[p], Y[q] - Y[p]);
    if (C[e] || !real(e) || side[b / 3] || !few(cross(X, Y, p, q, V[b + ((e + 2) % 3)]) / l, l)) continue;
    side[b / 3] = mark; rim.push(O[b + ((e + 1) % 3)], O[b + ((e + 2) % 3)]);
  }
  const thin = new Uint8Array(m);
  let k = 0;
  for (let e = 0; e < 3 * m; e += 3) {
    const v = [V[e], V[e + 1], V[e + 2]];
    if (v[0] < 0 || v[1] < 0 || v[2] < 0) continue;
    tri.set(v, 3 * k); thin[k] = side[e / 3];
    if (v.every((q) => R.K[q] === KIND_CONTOUR) && Math.max(Z[v[0]], Z[v[1]], Z[v[2]]) - Math.min(Z[v[0]], Z[v[1]], Z[v[2]]) <= tol) flag[k] |= FLAG.flat;
    if (maxEdge > 0) for (let i = 0; i < 3; i++) { const p = v[i], q = v[(i + 1) % 3]; if (!C[e + i] && Math.hypot(X[q] - X[p], Y[q] - Y[p]) > maxEdge) flag[k] |= FLAG.long; }
    k++;
  }
  return { ok: true, errors: [], tin: makeTin(X, Y, Z, tri.slice(0, 3 * k), { org, flag: flag.slice(0, k), kind: R.K.slice(0, R.n), map: M.map, thin: thin.slice(0, k) }), issues };
}

/** Yuvarlamadan doğan örtüşme sayılmaz [m] */
const LAP = 1e-6;
/**
 * Kendinden önceki bir yüzle planda tol'den derin örtüşen yüz sayısı. Yüzler dörde bölünen kutulara dağıtılır: sık ve seyrek bölgesi olan ağda da hızlıdır.
 * tol'den sığ örtüşme yüzeyi geçersiz kılmaz ama ortak alan iki kez sayılamaz: tin.over, yüz → örtüştüğü önceki yüzler (hiç yoksa null).
 * Derin örtüşmesi bulunan yüzün listesi 32 yüzde biter (üst üste yığılmış yüzler): o yüzey zaten onaylı sayılmaz
 */
function overlapCount(tin, tol) {
  const { X, Y, tri } = tin, m = tri.length / 3, hit = new Uint8Array(m), bx0 = new Float64Array(m), bx1 = new Float64Array(m), by0 = new Float64Array(m), by1 = new Float64Array(m);
  const over = new Map();
  let n = 0;
  for (let k = 0; k < m; k++) {
    const a = tri[3 * k], b = tri[3 * k + 1], c = tri[3 * k + 2];
    bx0[k] = Math.min(X[a], X[b], X[c]); bx1[k] = Math.max(X[a], X[b], X[c]); by0[k] = Math.min(Y[a], Y[b], Y[c]); by1[k] = Math.max(Y[a], Y[b], Y[c]);
  }
  const apart = (a, b, d) => {
    for (let k = 0; k < 3; k++) {
      const p = tri[3 * a + k], q = tri[3 * a + ((k + 1) % 3)], L = d * Math.hypot(X[q] - X[p], Y[q] - Y[p]);
      if (cross(X, Y, p, q, tri[3 * b]) <= L && cross(X, Y, p, q, tri[3 * b + 1]) <= L && cross(X, Y, p, q, tri[3 * b + 2]) <= L) return true;
    }
    return false;
  };
  /** Yüz kutuya değiyor mu: kutunun kenara göre en içteki köşesi de dışarıdaysa değmez */
  const touches = (k, x0, y0, x1, y1) => {
    if (bx0[k] > x1 || bx1[k] < x0 || by0[k] > y1 || by1[k] < y0) return false;
    for (let e = 0; e < 3; e++) {
      const p = tri[3 * k + e], q = tri[3 * k + ((e + 1) % 3)], dx = X[q] - X[p], dy = Y[q] - Y[p];
      if (dx * ((dx > 0 ? y1 : y0) - Y[p]) - dy * ((dy > 0 ? x0 : x1) - X[p]) < -EPS * (Math.abs(dx) + Math.abs(dy))) return false;
    }
    return true;
  };
  /** list: kutuya değen yüzler, artan sırada */
  const look = (list, x0, y0, x1, y1, depth) => {
    if (list.length > 24 && depth < 24) {
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, part = [[x0, y0, cx, cy], [cx, y0, x1, cy], [x0, cy, cx, y1], [cx, cy, x1, y1]].map((b) => [list.filter((k) => touches(k, ...b)), b]);
      if (part.reduce((s, [l]) => s + l.length, 0) < 3 * list.length) { for (const [l, b] of part) look(l, ...b, depth + 1); return; }
    }
    for (let i = 1; i < list.length; i++) for (let a = list[i], j = 0; j < i && !(hit[a] && over.get(a).length >= 32); j++) {
      const b = list[j];
      if (bx0[a] < bx1[b] && bx1[a] > bx0[b] && by0[a] < by1[b] && by1[a] > by0[b] && !apart(a, b, LAP) && !apart(b, a, LAP)) {
        const l = over.get(a);
        if (!l) over.set(a, [b]); else if (!l.includes(b)) l.push(b);
        if (!hit[a] && (tol <= LAP || (!apart(a, b, tol) && !apart(b, a, tol)))) { hit[a] = 1; n++; }
      }
    }
  };
  const low = (v) => v.reduce((p, q) => Math.min(p, q), Infinity), high = (v) => v.reduce((p, q) => Math.max(p, q), -Infinity);
  look(Array.from({ length: m }, (_, k) => k).filter((k) => cross(X, Y, tri[3 * k], tri[3 * k + 1], tri[3 * k + 2]) > 0), low(bx0), low(by0), high(bx1), high(by1), 0);
  if (over.size) tin.over = over;
  return n;
}

/**
 * Toplanan kaynaktan yüzey (src/pv/terrainsrc.js collectTerrain).
 * Yüz varsa üçgenler aynen alınır; yoksa noktalar kısıtlı Delaunay ile üçgenlenir: segs (eğri ve kırık hat kenarları) üçgen kenarı olur.
 * @param {{pts: Float64Array, kind?: Uint8Array, segs?: Int32Array, faces?: Int32Array}} src pts: x, y, z (m); segs: nokta ikilileri; faces: nokta üçlüleri
 * @param {{maxEdge?: number|null, tol?: number, dupRule?: string}} [o] maxEdge: kısıt olmayan kenarı bundan uzun üçgen long olur (yalnız nokta kaynağında)
 * @returns {{ok, errors: string[], tin: object|null, issues: {dup, conflicts, crossings, vertical, overlap}}} vertical: planda alanı olmayan yüz;
 *   crossings: aynı yerde iki kot isteyen kısıtlar (kesişen iki hat ya da başka kottaki köşenin üstünden, tol'den yakınından geçen hat). dupRule boşken çelişen nokta
 *   ortalama kotla gösterilir; conflicts dolu olduğu için yüzey onaylı sayılmaz
 */
export function buildTin({ pts, kind = null, segs = null, faces = null }, { maxEdge = null, tol = 0.01, dupRule = '' } = {}) {
  const issues = { dup: 0, conflicts: [], crossings: [], vertical: 0, overlap: 0 }, n = (pts?.length || 0) / 3, bad = (e) => ({ ok: false, errors: [e], tin: null, issues });
  if (!n) return bad(t('Arazi kaynağında kotlu nokta yok'));
  tol = tol >= 0 && tol < Infinity ? tol : 0.01;
  // yüzü kalmamış yüz köşeleri ölçüm noktası sayılmaz
  if (!faces?.length && kind?.some((k) => k === KIND_FACE)) return bad(kind.every((k) => k === KIND_FACE) ? t('Yüzlerin hepsi düşey ya da alansız: yüzey kurulamadı') : t('Aynı kayıtta hem yüzey hem nokta / eğri var: birini seçin'));
  if (!faces?.length) return fromPoints(pts, kind, segs || [], n, { maxEdge, tol, dupRule }, issues, bad);
  if (segs?.length || kind?.some((k) => k !== KIND_FACE)) return bad(t('Aynı kayıtta hem yüzey hem nokta / eğri var: birini seçin'));
  let broken = 0;
  for (let i = 0; i < faces.length; i += 3) for (let k = 0; k < 3; k++) { const p = faces[i + k]; if (!(p >= 0 && p < n) || !Number.isFinite(pts[3 * p]) || !Number.isFinite(pts[3 * p + 1]) || !Number.isFinite(pts[3 * p + 2])) { broken++; break; } }
  if (broken || faces.length % 3) return bad(t('Arazi yüzünün köşesi geçersiz ({n} yüz): yüzey kurulmadı', { n: broken || 1 }));
  // düşey yüz (plan genişliği 0,1 mm'den az) alınmaz; yalnız ona ait köşeler çelişen kot da sayılmaz
  const flat = [], len2 = (a, b) => (pts[3 * b] - pts[3 * a]) ** 2 + (pts[3 * b + 1] - pts[3 * a + 1]) ** 2;
  const upright = (a, b, c) => !(Math.abs((pts[3 * b] - pts[3 * a]) * (pts[3 * c + 1] - pts[3 * a + 1]) - (pts[3 * b + 1] - pts[3 * a + 1]) * (pts[3 * c] - pts[3 * a])) > 1e-4 * Math.sqrt(Math.max(len2(a, b), len2(b, c), len2(c, a))));
  for (let i = 0; i < faces.length; i += 3) if (upright(faces[i], faces[i + 1], faces[i + 2])) issues.vertical++; else flat.push(faces[i], faces[i + 1], faces[i + 2]);
  if (!flat.length) return bad(t('Yüzlerin hepsi düşey ya da alansız: yüzey kurulamadı'));
  faces = flat;
  // yalnız alınan yüzlerin köşeleri, kökü en küçük x, y'nin tam metresi
  const at = new Int32Array(n).fill(-1), used = [];
  let x0 = Infinity, y0 = Infinity;
  for (const p of faces) if (at[p] < 0) { at[p] = used.length; used.push(p); x0 = Math.min(x0, pts[3 * p]); y0 = Math.min(y0, pts[3 * p + 1]); }
  const org = [Math.floor(x0), Math.floor(y0)], X = Float64Array.from(used, (p) => pts[3 * p] - org[0]), Y = Float64Array.from(used, (p) => pts[3 * p + 1] - org[1]), Z = Float64Array.from(used, (p) => pts[3 * p + 2]);
  const M = mergePoints(X, Y, Z, tol, dupRule, org), tri = [];
  issues.dup = M.dup;
  issues.conflicts = M.conflicts.map((c) => ({ ...c, i: c.i.map((i) => used[i]) }));
  for (let i = 0; i < faces.length; i += 3) {
    const A = M.map[at[faces[i]]], B = M.map[at[faces[i + 1]]], C = M.map[at[faces[i + 2]]];
    if (A !== B && B !== C && C !== A) tri.push(A, B, C); // tol'den ince yüz: köşeleri birleşti, yerini komşuları kapatır (dup'ta sayılı)
  }
  if (!tri.length) return bad(t('Yüzlerin hepsi düşey ya da alansız: yüzey kurulamadı'));
  const tin = makeTin(M.X, M.Y, M.Z, tri, { org, map: at.map((q) => (q < 0 ? -1 : M.map[q])) });
  issues.overlap = overlapCount(tin, tol);
  return { ok: true, errors: [], tin, issues };
}

// ---------------- sorgular ----------------
/** (px, py) köke göre; üçgen içindeki kot. Nokta yuvarlamayla dışarıdaysa en yakın kenardaki kot: sonuç üç köşe kotunun arasında kalır */
function zIn(tin, k, px, py) {
  const { X, Y, Z, tri } = tin, a = tri[3 * k], b = tri[3 * k + 1], c = tri[3 * k + 2];
  const wa = (X[b] - px) * (Y[c] - py) - (Y[b] - py) * (X[c] - px), wb = (X[c] - px) * (Y[a] - py) - (Y[c] - py) * (X[a] - px), wc = (X[a] - px) * (Y[b] - py) - (Y[a] - py) * (X[b] - px);
  if (wa < 0) return zEdge(tin, b, c, px, py);
  if (wb < 0) return zEdge(tin, c, a, px, py);
  if (wc < 0) return zEdge(tin, a, b, px, py);
  return Z[a] + (wb * (Z[b] - Z[a]) + wc * (Z[c] - Z[a])) / (wa + wb + wc);
}
function zEdge({ X, Y, Z }, a, b, px, py) {
  const dx = X[b] - X[a], dy = Y[b] - Y[a], s = ((px - X[a]) * dx + (py - Y[a]) * dy) / (dx * dx + dy * dy);
  return Z[a] + Math.min(1, Math.max(0, s)) * (Z[b] - Z[a]);
}
/** Üçgenin eğimi (tanjant) */
function slopeOf(tin, k) {
  const { X, Y, Z, tri } = tin, a = tri[3 * k], b = tri[3 * k + 1], c = tri[3 * k + 2], d = cross(X, Y, a, b, c), p = Z[b] - Z[a], q = Z[c] - Z[a];
  return Math.hypot(p * (Y[c] - Y[a]) - q * (Y[b] - Y[a]), q * (X[b] - X[a]) - p * (X[c] - X[a])) / d;
}
/** Noktayı taşıyan üçgen; ortak kenarda kullanılabilir olan, onların içinde de düz (temkinli) olan */
function locate(tin, px, py) {
  if (!Number.isFinite(px) || !Number.isFinite(py)) return -1;
  const { X, Y, tri, flag, thin, grid: g } = tin, q = cellY(g, py) * g.nx + cellX(g, px);
  let best = -1, rank = 0;
  for (let i = g.start[q]; i < g.start[q + 1]; i++) {
    const k = g.items[i], a = tri[3 * k], b = tri[3 * k + 1], c = tri[3 * k + 2];
    const e0 = (X[b] - X[a]) * (py - Y[a]) - (Y[b] - Y[a]) * (px - X[a]); if (e0 < 0 && e0 < -RIM * (Math.abs(X[b] - X[a]) + Math.abs(Y[b] - Y[a]))) continue;
    const e1 = (X[c] - X[b]) * (py - Y[b]) - (Y[c] - Y[b]) * (px - X[b]); if (e1 < 0 && e1 < -RIM * (Math.abs(X[c] - X[b]) + Math.abs(Y[c] - Y[b]))) continue;
    const e2 = (X[a] - X[c]) * (py - Y[c]) - (Y[a] - Y[c]) * (px - X[c]); if (e2 < 0 && e2 < -RIM * (Math.abs(X[a] - X[c]) + Math.abs(Y[a] - Y[c]))) continue;
    const r = flag[k] & FLAG.long ? 1 : thin?.[k] === 2 ? 2 : flag[k] & FLAG.flat ? 4 : 3;
    if (r > 2 && e0 > 0 && e1 > 0 && e2 > 0) return k;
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
 *   (x₀, y₀) = quad[0]; flags: değilen üçgenlerin işaretleri (long dahil); gMax: en dik üçgenin eğimi (tanjant; ince kenar üçgenleri dışında). Zemin yoksa max ve gMax NaN
 */
export function groundUnder(tin, quad, a, b) {
  const none = { cover: 0, max: NaN, flags: 0, gMax: NaN }, n = quad?.length || 0;
  if (n < 3) return none;
  const { X, Y, tri, flag, thin, grid: g } = tin, ox = quad[0][0] - tin.org[0], oy = quad[0][1] - tin.org[1];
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
      const s = areaOf(Q);
      if (!(s > 1e-10 * area)) continue; // yalnız kenarına değen komşu
      flags |= flag[k];
      if (flag[k] & FLAG.long) continue;
      sum += tin.over?.has(k) ? fresh(tin, k, Q, ox, oy).reduce((a, p) => a + areaOf(p), 0) : s; if (!thin?.[k]) gMax = Math.max(gMax, slopeOf(tin, k));
      for (let r = 0; r < Q.length; r += 2) max = Math.max(max, zIn(tin, k, Q[r] + ox, Q[r + 1] + oy) - a * Q[r] - b * Q[r + 1]);
    }
  }
  return sum > 0 ? { cover: sum / area, max, flags, gMax: gMax === -Infinity ? NaN : gMax } : { ...none, flags };
}
const areaOf = (Q) => { let s = 0; for (let r = 0, l = Q.length - 2; r < Q.length; l = r, r += 2) s += Q[l] * Q[r + 1] - Q[l + 1] * Q[r]; return Math.abs(s) / 2; };
/**
 * k üçgeni içindeki dışbükey Q çokgeninin, k ile örtüşen önceki yüzlerin dışında kalan ayrık parçaları (köke göre koordinat = Q + (ox, oy)).
 * Örtüşen iki yüzün ortak alanı böylece bir kez, önceki yüzde sayılır
 */
function fresh(tin, k, Q, ox = 0, oy = 0) {
  const { X, Y, tri } = tin;
  let list = [Q];
  for (const b of tin.over?.get(k) || []) {
    const out = [];
    for (let P of list) for (let e = 0; e < 3 && P.length > 4; e++) { // her kenarın dışındaki parça ayrılır, içeride kalan ortak alandır
      const p = tri[3 * b + e], q = tri[3 * b + ((e + 1) % 3)], dx = X[q] - X[p], dy = Y[q] - Y[p], R = clip(P, X[q] - ox, Y[q] - oy, -dx, -dy);
      if (R.length > 4 && areaOf(R) > 0) out.push(R);
      P = clip(P, X[p] - ox, Y[p] - oy, dx, dy);
    }
    list = out;
  }
  return list;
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
      if (!(tin.flag[k] & FLAG.long) && tin.thin?.[k] !== 2 && rayIn(tin, k, px, py, dx, dy, 0, L, eps)) list.push([S0, S1, k]);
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
    if (r.gap > 1e-3) { const q = drapeLine(tin, A, B, L, RIM); if (q.gap < r.gap - 1e-3) r = q; } // verinin kenarındaki noktalara çizilmiş hat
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
 * %0'ı ölçüm değildir, payları flatPct'tedir. İnce kenar üçgenlerinin (thin) eğimi de girmez. Ölçülmüş alan yoksa ilgili değer null.
 */
export function tinStats(tin) {
  const { X, Y, Z, tri, flag, thin } = tin, m = tri.length / 3, n = X.length, A = new Float64Array(m), G = new Float64Array(m), idx = [];
  let area = 0, flat = 0, long = 0, longN = 0, zMin = Infinity, zMax = -Infinity;
  for (let k = 0; k < m; k++) {
    A[k] = cross(X, Y, tri[3 * k], tri[3 * k + 1], tri[3 * k + 2]) / 2;
    if (flag[k] & FLAG.long) { longN++; long += A[k]; continue; }
    area += A[k];
    for (let e = 0; e < 3; e++) { const z = Z[tri[3 * k + e]]; if (z < zMin) zMin = z; if (z > zMax) zMax = z; }
    if (flag[k] & FLAG.flat) flat += A[k]; else if (A[k] > 0 && !thin?.[k]) { G[k] = 100 * slopeOf(tin, k); idx.push(k); }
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

// ---------------- aykırı nokta ----------------
/**
 * Komşularına uymayan noktalar: iç köşenin kotu ile üçgen komşularının en küçük kareler düzlemi arasındaki fark r; |r − ortanca| > k·1,4826·MAD ve
 * |r| > 0,5 m. Beşten az köşede istatistik kurulamaz: yalnız 0,5 m sınırına bakılır. Eğri ve kırık hat köşesine, kabuktaki (ve ondan yalnız ince üçgenle ayrılan) köşeye ve bütün
 * üçgenleri kullanılamaz (long) olana bakılmaz. Arama aracıdır, karar değildir: hatalı noktanın komşusu da listeye girebilir.
 * @returns {{i: number, r: number}[]} i: kaynaktaki nokta numarası (map yoksa köşe numarası), r [m]; |r| büyükten küçüğe
 */
export function outliers(tin, k) {
  const { X, Y, Z, tri, flag, thin, kind, map } = tin, n = X.length, S = new Float64Array(10 * n), ring = new Float64Array(2 * n), usable = new Uint8Array(n), edge = new Uint8Array(n);
  for (let e = 0; e < tri.length; e++) {
    const v = tri[e], b = e - (e % 3), p = tri[b + ((e + 1) % 3)], q = tri[b + ((e + 2) % 3)], x = X[p] - X[v], y = Y[p] - Y[v], z = Z[p] - Z[v], s = 10 * v;
    // üçgen yelpazesi kapalıysa her komşu bir kez p, bir kez q olur
    ring[2 * v] += p - q; ring[2 * v + 1] += p * p - q * q;
    if (thin?.[b / 3]) edge[v] = 1;
    if (!(flag[b / 3] & FLAG.long)) usable[v] = 1;
    S[s]++; S[s + 1] += x; S[s + 2] += y; S[s + 3] += z; S[s + 4] += x * x; S[s + 5] += x * y; S[s + 6] += y * y; S[s + 7] += x * z; S[s + 8] += y * z;
  }
  const at = [], R = [];
  for (let v = 0; v < n; v++) {
    const s = 10 * v, m = S[s];
    if (m < 3 || ring[2 * v] || ring[2 * v + 1] || !usable[v] || edge[v] || (kind && (kind[v] === KIND_CONTOUR || kind[v] === KIND_BRK))) continue;
    const x = S[s + 1] / m, y = S[s + 2] / m, z = S[s + 3] / m, xx = S[s + 4] / m - x * x, xy = S[s + 5] / m - x * y, yy = S[s + 6] / m - y * y, xz = S[s + 7] / m - x * z, yz = S[s + 8] / m - y * z, det = xx * yy - xy * xy, sum = xx + yy;
    // komşular neredeyse tek doğrudaysa eğim yalnız o doğrultuda belirlidir
    const [a, b] = det > 1e-9 * sum * sum ? [(xz * yy - yz * xy) / det, (yz * xx - xz * xy) / det] : [xz / sum, yz / sum];
    at.push(v); R.push(a * x + b * y - z);
  }
  const median = (l) => { const s = Float64Array.from(l).sort(), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
  const few = R.length < 5, mid = few ? 0 : median(R), lim = few || !(k > 0) ? 0 : k * 1.4826 * median(R.map((r) => Math.abs(r - mid)));
  const hit = new Map();
  R.forEach((r, i) => { if (Math.abs(r - mid) > lim && Math.abs(r) > 0.5) hit.set(at[i], r); });
  const out = [];
  if (map) map.forEach((v, i) => { if (hit.has(v)) out.push({ i, r: hit.get(v) }); }); else for (const [i, r] of hit) out.push({ i, r });
  return out.sort((a, b) => Math.abs(b.r) - Math.abs(a.r) || a.i - b.i);
}

// ---------------- iki yüzey arası hacim ----------------
/** Sınır çokgeninin içi, ayrık üçgenlere bölünmüş (tek-çift kuralı: kendini kesen sınırda da tanımlı); kurulamazsa null */
function ringTin(ring) {
  const n = ring?.length || 0;
  if (n < 3 || ring.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return null;
  const low = (i) => Math.floor(ring.reduce((m, p) => Math.min(m, p[i]), Infinity)), org = [low(0), low(1)], P = ring.map((p) => [p[0] - org[0], p[1] - org[1]]);
  if (!P.every((p) => Math.max(p[0], p[1]) < REACH)) return null;
  const col = (i) => Float64Array.from(P, (p) => Math.round(p[i] * UNIT) / UNIT), M = mergePoints(col(0), col(1), new Float64Array(n), 0, '', org), int = (v) => Float64Array.from(v, (q) => Math.round(q * UNIT));
  const segs = [];
  for (let i = 0; i < n; i++) { const a = M.map[i], b = M.map[(i + 1) % n]; if (a !== b) segs.push({ a: Math.min(a, b), b: Math.max(a, b), contour: false }); }
  segs.sort((p, q) => p.a - q.a || p.b - q.b);
  const R = M.X.length < 3 ? { line: true } : triangulate(int(M.X), int(M.Y), new Float64Array(M.X.length), new Uint8Array(M.X.length), segs.filter((s, i) => !i || s.a !== segs[i - 1].a || s.b !== segs[i - 1].b), 0);
  if (R.line || R.stuck) return null;
  // köşeler ızgaraya oturtulmamış yerine döner: arazi kenarına tam oturan sınır dışarı taşmış sayılmasın
  const X = R.X.slice(0, R.n).map((v) => v / UNIT), Y = R.Y.slice(0, R.n).map((v) => v / UNIT);
  P.forEach((p, i) => { X[M.map[i]] = p[0]; Y[M.map[i]] = p[1]; });
  const { V, O, C, nt } = R, seen = new Uint8Array(nt), tri = [], ghost = (k) => V[3 * k] < 0 || V[3 * k + 1] < 0 || V[3 * k + 2] < 0;
  for (let s = 0; s < nt; s++) if (!seen[s] && !ghost(s)) {
    // kısıt aşmadan ulaşılan bölge bütünüyle içeride ya da dışarıdadır: en büyük üçgeninin ortasına bakılır
    const part = [s]; let best = s, top = -1; seen[s] = 1;
    for (let i = 0; i < part.length; i++) {
      const k = part[i], a = cross(X, Y, V[3 * k], V[3 * k + 1], V[3 * k + 2]);
      if (a > top) { top = a; best = k; }
      for (let e = 3 * k; e < 3 * k + 3; e++) { const q = Math.floor(O[e] / 3); if (!C[e] && !seen[q] && !ghost(q)) { seen[q] = 1; part.push(q); } }
    }
    const px = (X[V[3 * best]] + X[V[3 * best + 1]] + X[V[3 * best + 2]]) / 3, py = (Y[V[3 * best]] + Y[V[3 * best + 1]] + Y[V[3 * best + 2]]) / 3;
    let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) { const [ax, ay] = P[i], [bx, by] = P[j]; if (ay > py !== by > py && px < ax + ((py - ay) * (bx - ax)) / (by - ay)) inside = !inside; }
    if (inside) for (const k of part) tri.push(V[3 * k], V[3 * k + 1], V[3 * k + 2]);
  }
  return tri.length ? makeTin(X, Y, new Float64Array(R.n), tri, { org }) : null;
}
/** fn(k): kutuya değen kullanılabilir üçgenler, her biri bir kez */
function eachIn(tin, x0, y0, x1, y1, fn) {
  const { X, Y, tri, flag, grid: g } = tin, tick = ++g.tick, i1 = cellX(g, x1), j1 = cellY(g, y1);
  for (let j = cellY(g, y0); j <= j1; j++) for (let i = cellX(g, x0); i <= i1; i++) {
    const c = j * g.nx + i;
    for (let q = g.start[c]; q < g.start[c + 1]; q++) {
      const k = g.items[q];
      if (g.mark[k] === tick) continue;
      g.mark[k] = tick;
      if (flag[k] & FLAG.long) continue;
      const a = tri[3 * k], b = tri[3 * k + 1], d = tri[3 * k + 2];
      if (Math.min(X[a], X[b], X[d]) < x1 && Math.max(X[a], X[b], X[d]) > x0 && Math.min(Y[a], Y[b], Y[d]) < y1 && Math.max(Y[a], Y[b], Y[d]) > y0) fn(k);
    }
  }
}
/** P çokgeninin (tin köküne göre) k üçgeni içindeki parçası */
function clipTri(tin, k, P) {
  const { X, Y, tri } = tin;
  for (let e = 0; e < 3 && P.length; e++) { const p = tri[3 * k + e], q = tri[3 * k + ((e + 1) % 3)]; P = clip(P, X[p], Y[p], X[q] - X[p], Y[q] - Y[p]); }
  return P;
}
const triPoly = ({ X, Y, tri }, k) => { const a = tri[3 * k], b = tri[3 * k + 1], c = tri[3 * k + 2]; return [X[a], Y[a], X[b], Y[b], X[c], Y[c]]; };
const usableArea = (tin) => { let s = 0; for (let k = 0; k < tin.flag.length; k++) if (!(tin.flag[k] & FLAG.long)) s += tin.over?.has(k) ? fresh(tin, k, triPoly(tin, k)).reduce((a, p) => a + areaOf(p), 0) : cross(tin.X, tin.Y, tin.tri[3 * k], tin.tri[3 * k + 1], tin.tri[3 * k + 2]) / 2; return s; };
/**
 * A yüzeyinden B yüzeyine kazı ve dolgu [m³]: δ = z_B − z_A, artı dolgu, eksi kazı. Üçgen çiftleri kesiştirilir; δ her parçada doğrusaldır, sonuç kesindir.
 * @param {number[][]|null} [ring] sınır [[x, y]…]: yalnız içi hesaplanır
 * @returns {{cut, fill, net, area, uncovered}} net = fill − cut; area: karşılaştırılan plan alanı; uncovered: sınır içinde (sınır yoksa yüzeylerden en az
 *   birinde) olup iki yüzeyin birlikte bulunmadığı alan. Hiç örtüşme yoksa hacimler NaN; sınır geçersizse hepsi NaN
 */
export function volumeBetween(tinA, tinB, ring = null) {
  const lim = ring ? ringTin(ring) : null;
  if (ring && !lim) return { cut: NaN, fill: NaN, net: NaN, area: NaN, uncovered: NaN };
  const { flag } = tinA, bx = tinA.org[0] - tinB.org[0], by = tinA.org[1] - tinB.org[1];
  let cut = 0, fill = 0, area = 0;
  /** Parça: A köküne göre çokgen, A'nın ka üçgeni içinde */
  const piece = (ka, P) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const Q = new Array(P.length);
    for (let i = 0; i < P.length; i += 2) { const x = P[i] + bx, y = P[i + 1] + by; Q[i] = x; Q[i + 1] = y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    eachIn(tinB, x0, y0, x1, y1, (kb) => {
      const R0 = clipTri(tinB, kb, Q);
      for (const R of R0.length < 6 ? [] : tinB.over?.has(kb) ? fresh(tinB, kb, R0) : [R0]) prism(ka, kb, R);
    });
  };
  /** R: B köküne göre, iki üçgenin ortak parçası */
  const prism = (ka, kb, R) => {
    const m = R.length;
    const d = (i) => zIn(tinB, kb, R[i], R[i + 1]) - zIn(tinA, ka, R[i] - bx, R[i + 1] - by), d0 = d(0);
    let d1 = d(2);
    for (let i = 4; i < m; i += 2) {
      const d2 = d(i), s = Math.abs((R[i - 2] - R[0]) * (R[i + 1] - R[1]) - (R[i - 1] - R[1]) * (R[i] - R[0])) / 2, net = (s * (d0 + d1 + d2)) / 3;
      area += s;
      if (d0 >= 0 && d1 >= 0 && d2 >= 0) fill += net; else if (d0 <= 0 && d1 <= 0 && d2 <= 0) cut -= net; else {
        // işareti tek olan köşe p; öteki ikisi q ve r
        const up = (d0 > 0) + (d1 > 0) + (d2 > 0) === 1, own = (v) => (up ? v > 0 : v < 0), [p, q, r] = own(d0) ? [d0, d1, d2] : own(d1) ? [d1, d0, d2] : [d2, d0, d1], a = Math.abs(p), v = (s * a * a * a) / (3 * (a + Math.abs(q)) * (a + Math.abs(r)));
        if (up) { fill += v; cut += v - net; } else { cut += v; fill += v + net; }
      }
      d1 = d2;
    }
  };
  for (let k = 0; k < flag.length; k++) {
    if (flag[k] & FLAG.long) continue;
    const T0 = triPoly(tinA, k);
    for (const P of tinA.over?.has(k) ? fresh(tinA, k, T0) : [T0]) {
      if (!lim) { piece(k, P); continue; }
      const cx = tinA.org[0] - lim.org[0], cy = tinA.org[1] - lim.org[1], Q = P.map((v, i) => v + (i % 2 ? cy : cx)), qx = Q.filter((_, i) => !(i % 2)), qy = Q.filter((_, i) => i % 2);
      eachIn(lim, Math.min(...qx), Math.min(...qy), Math.max(...qx), Math.max(...qy), (r) => { const R = clipTri(lim, r, Q); if (R.length > 5) piece(k, R.map((v, i) => v - (i % 2 ? cy : cx))); });
    }
  }
  const whole = lim ? usableArea(lim) : usableArea(tinA) + usableArea(tinB) - area, rest = whole - area;
  // kenarları aynı olan yüzeylerde kalan yalnız yuvarlamadır: verinin kenarına çizilmiş sınırda çevre boyunca RIM
  const around = lim ? RIM * ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0) : 0;
  const uncovered = rest > Math.max(around, 1e-8 * (whole + Math.sqrt(Math.abs(whole)))) ? rest : 0;
  return area > 0 ? { cut, fill, net: fill - cut, area, uncovered } : { cut: NaN, fill: NaN, net: NaN, area: 0, uncovered };
}
