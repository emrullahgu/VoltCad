// Katı çekirdeği (kernel3d) — hazır katılar, düzlemle dilimleme, kesitler arası katı (loft), konik ekstrüzyon ve 3B afin
// dönüşüm. Saf mantık, DOM yok; işçide (manifold-backend.js runOp) ve ana iş parçacığında çalışır.
// Belge: docs/features/kernel3d.md · Testler: tests/uc-boyut-cekirdek.test.js
//   primitive(kind, p)        kutu, kama, silindir, koni, küre, simit, piramit (yerel eksenlerde; taban Z = 0)
//   primitiveProps(kind, p)   eğri yüzeyli katıların analitik hacim / alan / kütle merkezi / ataleti (üçgen ağı yaklaşıktır)
//   sliceMesh(m, n, c)        n·x = c düzlemiyle ikiye bölme; iki parça da kapaklı (su geçirmez)
//   loftRings(sections)       farklı kotlardaki halkalar arasında çizgisel yüzeyli katı
//   taperRings(rings, z0, h, a)  konik ekstrüzyon (AutoCAD: pozitif açı içe daralır)
//   xf3Mesh / xf3Props        3×4 afin [r00 r01 r02 tx · r10 r11 r12 ty · r20 r21 r22 tz] uygulanması
import { ShapeUtils } from 'three/src/extras/ShapeUtils.js'; // yalnız üçgenleyici: three.js'in tamamı ilk yüklemeye girmez
import { Vector2 } from 'three/src/math/Vector2.js';
import { makeMesh, checkClosed, meshBBox, extrudeRings, cylinder, ringArea, ringTol, cleanRing, orientOutward, vertCount, meshVolume } from './mesh.js';
import { groupRings } from './rings.js';
import { separateSheets } from './localcsg.js';
import { csgBoolean, healMesh, toleranceOf } from './csg.js';
import { N_ } from '../i18n.js';

const TAU = Math.PI * 2;
const pos1 = (v) => Number.isFinite(v) && v > 0;
const need = (ok) => { if (!ok) throw new Error(N_('Katı ölçüleri sıfırdan büyük olmalı')); };

// ---------------------------------------------------------------- 3B afin (3×4, satır düzeni)
export const ID3 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
export function mul3(A, B) { // A ∘ B (önce B)
  const R = new Array(12);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) {
    R[i * 4 + j] = A[i * 4] * B[j] + A[i * 4 + 1] * B[4 + j] + A[i * 4 + 2] * B[8 + j] + (j === 3 ? A[i * 4 + 3] : 0);
  }
  return R;
}
export const det3 = (M) => M[0] * (M[5] * M[10] - M[6] * M[9]) - M[1] * (M[4] * M[10] - M[6] * M[8]) + M[2] * (M[4] * M[9] - M[5] * M[8]);
export const apply3 = (M, x, y, z) => [M[0] * x + M[1] * y + M[2] * z + M[3], M[4] * x + M[5] * y + M[6] * z + M[7], M[8] * x + M[9] * y + M[10] * z + M[11]];
export const applyVec3 = (M, x, y, z) => [M[0] * x + M[1] * y + M[2] * z, M[4] * x + M[5] * y + M[6] * z, M[8] * x + M[9] * y + M[10] * z];
export const translate3 = (dx, dy, dz) => [1, 0, 0, dx, 0, 1, 0, dy, 0, 0, 1, dz];
const about = (L, p) => { // doğrusal kısım L, sabit nokta p
  const M = [L[0], L[1], L[2], 0, L[3], L[4], L[5], 0, L[6], L[7], L[8], 0], q = apply3(M, ...p);
  M[3] = p[0] - q[0]; M[7] = p[1] - q[1]; M[11] = p[2] - q[2];
  return M;
};
export const scale3 = (p, s) => about([s, 0, 0, 0, s, 0, 0, 0, s], p);
const unit = (v) => { const l = Math.hypot(...v); return l > 0 ? v.map((c) => c / l) : null; };
/** p noktasından geçen d eksenli, ang radyan dönme (sağ el kuralı). 90° katlarında kosinüs/sinüs tam alınır. */
export function rotate3(p, d, ang) {
  const u = unit(d);
  if (!u) throw new Error(N_('Dönme ekseni geçersiz'));
  const q = ang / (Math.PI / 2), k = Math.round(q);
  let c = Math.cos(ang), s = Math.sin(ang);
  if (Math.abs(q - k) < 1e-12) { const m = ((k % 4) + 4) % 4; c = [1, 0, -1, 0][m]; s = [0, 1, 0, -1][m]; }
  const [x, y, z] = u, t = 1 - c;
  return about([t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c], p);
}
/** p noktasından geçen, n normalli düzleme göre ayna */
export function mirror3(p, n) {
  const u = unit(n);
  if (!u) throw new Error(N_('Düzlem tanımlanamadı'));
  const [x, y, z] = u;
  return about([1 - 2 * x * x, -2 * x * y, -2 * x * z, -2 * x * y, 1 - 2 * y * y, -2 * y * z, -2 * x * z, -2 * y * z, 1 - 2 * z * z], p);
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export { cross as cross3, sub as sub3, dot as dot3, unit as unit3 };
/** Üç noktadan sağ el çerçevesi (x: p0→p1, z: düzlem normali); doğrusalsa null */
function frame3(p) {
  const x = unit(sub(p[1], p[0]));
  if (!x) return null;
  const w = sub(p[2], p[0]), n = cross(x, w);
  if (Math.hypot(...n) <= 1e-9 * Math.hypot(...w)) return null;
  const z = unit(n);
  return [x, cross(z, x), z];
}
/** 3DALIGN / ALIGN: kaynak noktaları (1–3) hedef noktalara taşıyan katı dönüşüm (ölçeksiz). Geçersizse null. */
export function align3(src, dst) {
  const n = Math.min(src.length, dst.length);
  if (!n) return null;
  if (n === 1) return translate3(...sub(dst[0], src[0]));
  let L;
  if (n === 2) { // en kısa dönme
    const a = unit(sub(src[1], src[0])), b = unit(sub(dst[1], dst[0]));
    if (!a || !b) return null;
    const ax = cross(a, b), s = Math.hypot(...ax), c = dot(a, b);
    if (s < 1e-12) {
      if (c > 0) L = ID3;
      else { const h = Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]; L = rotate3([0, 0, 0], sub(h, a.map((v) => v * dot(h, a))), Math.PI); }
    } else L = rotate3([0, 0, 0], ax, Math.atan2(s, c));
  } else {
    const A = frame3(src), B = frame3(dst);
    if (!A || !B) return null;
    L = new Array(12).fill(0);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) L[i * 4 + j] = B[0][i] * A[0][j] + B[1][i] * A[1][j] + B[2][i] * A[2][j];
  }
  return mul3(translate3(...dst[0]), mul3(L, translate3(-src[0][0], -src[0][1], -src[0][2])));
}
/** Z ekseni korunuyor mu (düzlemsel dönüşüm: x,y kendi içinde; z' = c·z + tz) */
export function isPlanar3(M) {
  const s = Math.max(1e-300, ...[0, 1, 2, 4, 5, 6, 8, 9, 10].map((i) => Math.abs(M[i]))) * 1e-12;
  return Math.abs(M[2]) <= s && Math.abs(M[6]) <= s && Math.abs(M[8]) <= s && Math.abs(M[9]) <= s;
}
/** Benzerlik oranı (dik + eşit ölçek); değilse null */
export function similarity3(M) {
  const r = [[M[0], M[1], M[2]], [M[4], M[5], M[6]], [M[8], M[9], M[10]]];
  const k2 = dot(r[0], r[0]), e = 1e-9 * k2;
  if (!(k2 > 0) || Math.abs(dot(r[1], r[1]) - k2) > e || Math.abs(dot(r[2], r[2]) - k2) > e) return null;
  if (Math.abs(dot(r[0], r[1])) > e || Math.abs(dot(r[0], r[2])) > e || Math.abs(dot(r[1], r[2])) > e) return null;
  return Math.sqrt(k2);
}
export function xf3Mesh(m, M) {
  const P = m.pos, Q = new Float64Array(P.length);
  for (let i = 0; i < P.length; i += 3) { const q = apply3(M, P[i], P[i + 1], P[i + 2]); Q[i] = q[0]; Q[i + 1] = q[1]; Q[i + 2] = q[2]; }
  const T = Uint32Array.from(m.tri);
  if (det3(M) < 0) for (let i = 0; i < T.length; i += 3) { const x = T[i + 1]; T[i + 1] = T[i + 2]; T[i + 2] = x; }
  return { pos: Q, tri: T };
}
/** Kesin özellikleri taşır (hacim ve merkez her afinde; alan ve atalet yalnız benzerlikte; kutu yalnız ötelemede) */
export function xf3Props(p, M) {
  if (!p) return null;
  const k = similarity3(M), d = Math.abs(det3(M));
  const out = { volume: p.volume * d, centroid: p.centroid ? apply3(M, ...p.centroid) : null, area: null, inertia: null, bbox: null };
  if (k != null) {
    if (p.area != null) out.area = p.area * k * k;
    if (p.inertia) {
      const R = [M[0], M[1], M[2], M[4], M[5], M[6], M[8], M[9], M[10]].map((v) => v / k), I = p.inertia, o = new Array(9).fill(0);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let v = 0; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) v += R[i * 3 + a] * I[a * 3 + b] * R[j * 3 + b]; o[i * 3 + j] = v * k ** 5; }
      out.inertia = o;
    }
  }
  if (p.bbox && M.every((v, i) => i % 4 === 3 || v === ID3[i])) out.bbox = p.bbox.map((v, i) => v + M[(i % 3) * 4 + 3]);
  return out;
}

// ---------------------------------------------------------------- hazır katılar
const circle = (r, seg) => Array.from({ length: seg }, (_, i) => [r * Math.cos((TAU * i) / seg), r * Math.sin((TAU * i) / seg)]);

/** Alt ve üst halkası aynı köşe sayılı prizma/kesik piramit; üst null: tepe noktası [x,y] */
function frustum(lo, hi, h, apex = [0, 0]) {
  const n = lo.length, pos = lo.flatMap((p) => [p[0], p[1], 0]), tri = [];
  if (hi) for (const p of hi) pos.push(p[0], p[1], h); else pos.push(apex[0], apex[1], h);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (hi) tri.push(i, j, n + j, i, n + j, n + i); else tri.push(i, j, n);
  }
  for (let i = 1; i + 1 < n; i++) { tri.push(0, i + 1, i); if (hi) tri.push(n, n + i, n + i + 1); } // dışbükey tabanlar
  return makeMesh(pos, tri);
}
/** h < 0: tabandan aşağı (ayna + yön) */
const downward = (m, h) => (h < 0 ? xf3Mesh(m, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0]) : m);

/**
 * Hazır katı ağı, yerel eksenlerde: taban merkezi (kutu ve kamada ilk köşe) orijinde, yükseklik +Z.
 *   box {dx, dy, dz} · wedge {dx, dy, dz} (yükseklik x = 0 kenarında, x = dx'te sıfır) · cylinder {r, h}
 *   cone {r, r2, h} (r2: üst yarıçap, 0 = sivri) · sphere {r} (merkez orijinde) · torus {R, r} (merkez orijinde)
 *   pyramid {n, r, r2, h, a} (r: köşelere kadar yarıçap; a: ilk köşe açısı). seg: tam tur bölümü
 */
export function primitive(kind, p, seg = 64) {
  seg = Math.max(8, Math.round(seg));
  switch (kind) {
    case 'box': {
      need([p.dx, p.dy, p.dz].every((v) => Number.isFinite(v) && v !== 0));
      const x = [Math.min(0, p.dx), Math.max(0, p.dx)], y = [Math.min(0, p.dy), Math.max(0, p.dy)];
      return extrudeRings([[[x[0], y[0]], [x[1], y[0]], [x[1], y[1]], [x[0], y[1]]]], 0, p.dz);
    }
    case 'wedge': {
      const { dx, dy, dz } = p;
      need([dx, dy, dz].every((v) => Number.isFinite(v) && v !== 0));
      return orientOutward(makeMesh([0, 0, 0, dx, 0, 0, 0, 0, dz, 0, dy, 0, dx, dy, 0, 0, dy, dz],
        [0, 1, 2, 3, 5, 4, 0, 3, 4, 0, 4, 1, 1, 4, 5, 1, 5, 2, 0, 2, 5, 0, 5, 3]));
    }
    case 'cylinder': need(pos1(p.r) && Number.isFinite(p.h) && p.h !== 0); return cylinder(0, 0, 0, p.r, p.h, seg);
    case 'cone': case 'pyramid': {
      const r1 = +p.r || 0, r2 = +p.r2 || 0, h = Math.abs(p.h);
      need(r1 >= 0 && r2 >= 0 && r1 + r2 > 0 && pos1(h));
      const n = kind === 'cone' ? seg : Math.round(p.n || 4), a = kind === 'cone' ? 0 : +p.a || 0;
      if (!(n >= 3 && n <= 512)) throw new Error(N_('Piramit kenar sayısı 3…512 olmalı'));
      const ring = (r) => Array.from({ length: n }, (_, i) => [r * Math.cos(a + (TAU * i) / n), r * Math.sin(a + (TAU * i) / n)]);
      if (r1 === 0) { // tepe aşağıda: ters koni
        const m = xf3Mesh(frustum(ring(r2), null, h), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, h]);
        return downward(m, p.h);
      }
      return downward(frustum(ring(r1), r2 > 0 ? ring(r2) : null, h), p.h);
    }
    case 'sphere': {
      need(pos1(p.r));
      const nl = Math.max(4, Math.round(seg / 2)), pos = [0, 0, -p.r], tri = [], c = circle(1, seg);
      for (let k = 1; k < nl; k++) { const a = -Math.PI / 2 + (Math.PI * k) / nl, rr = p.r * Math.cos(a), z = 2 * k === nl ? 0 : p.r * Math.sin(a); for (const q of c) pos.push(q[0] * rr, q[1] * rr, z); }
      const top = pos.length / 3; pos.push(0, 0, p.r);
      const id = (k, i) => 1 + (k - 1) * seg + (i % seg);
      for (let i = 0; i < seg; i++) {
        tri.push(0, id(1, i + 1), id(1, i), top, id(nl - 1, i), id(nl - 1, i + 1));
        for (let k = 1; k < nl - 1; k++) tri.push(id(k, i), id(k, i + 1), id(k + 1, i + 1), id(k, i), id(k + 1, i + 1), id(k + 1, i));
      }
      return makeMesh(pos, tri);
    }
    case 'torus': {
      need(pos1(p.R) && pos1(p.r));
      if (!(p.R > p.r)) throw new Error(N_('Simit yarıçapı boru yarıçapından büyük olmalı'));
      const m = Math.max(8, Math.round(seg / 2)), pos = [], tri = [], A = circle(1, seg), B = circle(p.r, m);
      for (const a of A) for (const b of B) pos.push(a[0] * (p.R + b[0]), a[1] * (p.R + b[0]), b[1]);
      const id = (i, j) => (i % seg) * m + (j % m);
      for (let i = 0; i < seg; i++) for (let j = 0; j < m; j++) tri.push(id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j), id(i + 1, j + 1), id(i, j + 1));
      return makeMesh(pos, tri);
    }
    default: throw new Error('Bilinmeyen hazır katı: ' + kind);
  }
}

/** Eğri yüzeyli hazır katının analitik özellikleri (yerel eksenler); düz yüzeylide null (ağ zaten kesindir) */
export function primitiveProps(kind, p) {
  const diag = (x, z) => [x, 0, 0, 0, x, 0, 0, 0, z];
  if (kind === 'sphere') {
    const r = p.r, V = (4 / 3) * Math.PI * r ** 3, I = (2 / 5) * V * r * r;
    return { volume: V, area: 4 * Math.PI * r * r, centroid: [0, 0, 0], inertia: diag(I, I), bbox: [-r, -r, -r, r, r, r] };
  }
  if (kind === 'torus') {
    const { R, r } = p, V = 2 * Math.PI ** 2 * R * r * r;
    return { volume: V, area: 4 * Math.PI ** 2 * R * r, centroid: [0, 0, 0], inertia: diag(V * (R * R / 2 + (5 / 8) * r * r), V * (R * R + (3 / 4) * r * r)), bbox: [-R - r, -R - r, -r, R + r, R + r, r] };
  }
  if (kind === 'cylinder' || kind === 'cone') {
    const a = p.r, b = kind === 'cylinder' ? p.r : +p.r2 || 0, h = Math.abs(p.h), s = p.h < 0 ? -1 : 1;
    const S2 = a * a + a * b + b * b, V = (Math.PI * h * S2) / 3;
    const zc = (h * (a * a + 2 * a * b + 3 * b * b)) / (4 * S2);
    // ∫r⁴ dz = h·(a⁴+a³b+a²b²+ab³+b⁴)/5;  ∫z² r² dz = h³·(a² + 3ab + 6b²)/30
    const S4 = a ** 4 + a ** 3 * b + a * a * b * b + a * b ** 3 + b ** 4;
    const Iz = (Math.PI * h * S4) / 10, Ix = Iz / 2 + (Math.PI * h ** 3 * (a * a + 3 * a * b + 6 * b * b)) / 30 - V * zc * zc;
    const R = Math.max(a, b);
    return { volume: V, area: Math.PI * (a * a + b * b + (a + b) * Math.hypot(h, a - b)), centroid: [0, 0, s * zc], inertia: diag(Ix, Iz), bbox: [-R, -R, Math.min(0, s * h), R, R, Math.max(0, s * h)] };
  }
  return null;
}

// ---------------------------------------------------------------- halka kapağı (köşe numaralarıyla)
/**
 * Düzlemsel kapak: loops köşe numarası halkaları (iç bölge solda ya da sağda fark etmez), uv: numara → [u, v].
 * Doğrusal köşeler üçgenlemeden önce atılır, ardından kenarları bölerek geri konur: komşu yüzle ortak köşeler korunur
 * (T-kavşağı oluşmaz). tol: doğrudan bu kadar sapan köşe de doğrusal sayılır (yuvarlama gürültüsü). Dönüş: (u,v) düzleminde CCW üçgenler [a,b,c,…]
 */
export function capLoops(loops, uv, tol = 0) {
  const out = [], rings = [], idsOf = new Map();
  for (const L of loops) if (L.length >= 3) { const r = L.map(uv); rings.push(r); idsOf.set(r, L); }
  for (const g of groupRings(rings)) {
    const split = new Map(), all = [], simple = [], border = new Set();
    g.forEach((r, k) => {
      let L = idsOf.get(r), R = r;
      if ((ringArea(R) > 0) !== (k === 0)) { L = L.slice().reverse(); R = R.slice().reverse(); }
      const n = L.length;
      let sc = 0; for (const p of R) sc = Math.max(sc, Math.abs(p[0] - R[0][0]), Math.abs(p[1] - R[0][1]));
      const keep = [];
      for (let i = 0; i < n; i++) {
        const a = R[keep.length ? keep[keep.length - 1] : (i + n - 1) % n], b = R[i], c = R[(i + 1) % n];
        const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
        const cr = ux * vy - uy * vx, l = Math.hypot(ux, uy) * Math.hypot(vx, vy);
        const dev = Math.abs(cr) / (Math.hypot(ux + vx, uy + vy) || 1);
        if (tol > 0 && Math.min(Math.hypot(ux, uy), Math.hypot(vx, vy)) <= tol) continue; // şerit üçgenin bıraktığı geri dönen kısa kenar
        if (ux * vx + uy * vy > 0 && ((Math.abs(cr) <= 1e-10 * l && dev <= 1e-10 * sc) || dev <= tol)) continue;
        keep.push(i);
      }
      if (keep.length < 3) return;
      keep.forEach((s, q) => {
        const e = keep[(q + 1) % keep.length], mid = [];
        border.add(`${L[s]},${L[e]}`);
        for (let i = (s + 1) % n; i !== e; i = (i + 1) % n) mid.push(L[i]);
        if (mid.length) split.set(`${L[s]},${L[e]}`, mid);
      });
      simple.push(keep.map((i) => new Vector2(R[i][0] - g[0][0][0], R[i][1] - g[0][0][1]))); // yerel: earcut UTM koordinatında yuvarlanır
      for (const i of keep) all.push(L[i]);
    });
    if (!simple.length) continue;
    const put = (a, b, c) => {
      for (const [x, y, z] of [[a, b, c], [b, c, a], [c, a, b]]) {
        const mid = split.get(`${x},${y}`);
        if (!mid) continue;
        const ch = [x, ...mid, y];
        split.delete(`${x},${y}`);
        for (let i = 0; i + 1 < ch.length; i++) put(ch[i], ch[i + 1], z);
        return;
      }
      out.push(a, b, c);
    };
    const F = ShapeUtils.triangulateShape(simple[0], simple.slice(1)).map(([a, b, c]) => {
      const A = uv(all[a]), B = uv(all[b]), C = uv(all[c]);
      return (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]) >= 0 ? [all[a], all[b], all[c]] : [all[a], all[c], all[b]];
    });
    // üçgenleyici, delik köprüsüyle aynı doğrudaki köşeyi atlayabilir: eşi olmayan iç kenar üzerindeki köşelerden bölünür
    const half = new Set(F.flatMap(([a, b, c]) => [`${a},${b}`, `${b},${c}`, `${c},${a}`]));
    for (const k of half) {
      const [a, b] = k.split(',').map(Number);
      if (border.has(k) || half.has(`${b},${a}`)) continue;
      const A = uv(a), B = uv(b), d = [B[0] - A[0], B[1] - A[1]], l2 = d[0] * d[0] + d[1] * d[1], on = [];
      for (const v of all) {
        if (v === a || v === b) continue;
        const p = uv(v), x = p[0] - A[0], y = p[1] - A[1], t = (x * d[0] + y * d[1]) / l2;
        if (t > 0 && t < 1 && Math.abs(x * d[1] - y * d[0]) <= Math.max(tol, 1e-10 * Math.sqrt(l2)) * Math.sqrt(l2)) on.push([t, v]);
      }
      if (on.length) split.set(k, on.sort((x, y) => x[0] - y[0]).map((x) => x[1]));
    }
    for (const f of F) put(...f);
  }
  return out;
}

/** Yönlü kenarlar [a,b,…] → basit halkalar; ortak köşede en sola dönülür (iç bölge solda → bölgeler ayrılır) */
function loopsOf(edges, uv) {
  const next = new Map();
  for (let i = 0; i < edges.length; i += 2) { const L = next.get(edges[i]); if (L) L.push(edges[i + 1]); else next.set(edges[i], [edges[i + 1]]); }
  const out = [];
  for (const [s, L0] of next) while (L0.length) {
    const loop = [s];
    let prev = s, cur = L0.pop();
    while (cur !== s) {
      loop.push(cur);
      const L = next.get(cur);
      if (!L?.length) return null; // zincir kapanmıyor (açık ağ)
      let k = 0;
      if (L.length > 1) {
        const p = uv(prev), c = uv(cur), back = Math.atan2(p[1] - c[1], p[0] - c[0]);
        let best = Infinity;
        L.forEach((v, i) => { const q = uv(v); const a = (((back - Math.atan2(q[1] - c[1], q[0] - c[0])) % TAU) + TAU) % TAU || TAU; if (a < best) { best = a; k = i; } });
      }
      prev = cur; cur = L.splice(k, 1)[0];
    }
    out.push(loop);
  }
  return out;
}

/** Düzlem tabanı: u × v = n */
export function planeBasis(n) {
  const h = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
  const u = unit(cross(h, n));
  return { u, v: cross(n, u) };
}

function compact(P, tri) {
  const map = new Map(), pos = [];
  const T = tri.map((v) => { let k = map.get(v); if (k === undefined) { k = pos.length / 3; map.set(v, k); pos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); } return k; });
  return makeMesh(pos, T);
}

/**
 * Kapalı ağı n·x = c düzlemiyle böler. pos: n yönündeki parça, neg: karşı parça (parça yoksa null).
 * Düzlemin üzerindeki köşeler (göreli 1e−9) tam düzlemde sayılır; düzleme yapışık yüz kapak olarak yeniden kurulur.
 */
export function sliceMesh(m, n, c) {
  const nl = Math.hypot(...n);
  if (!(nl > 0)) throw new Error(N_('Düzlem tanımlanamadı'));
  n = n.map((v) => v / nl); c /= nl;
  if (!checkClosed(m).closed) { // T-kavşaklı (ör. dışarıdan gelen) ağ önce onarılır; gerçekten açık yüzey bölünemez
    m = healMesh(m);
    if (!checkClosed(m).closed) throw new Error(N_('Katı kapalı hacim değil (açık yüzey); işlem yapılamadı'));
  }
  const bb = meshBBox(m);
  if (!bb) return { pos: null, neg: null };
  const o = [(bb[0] + bb[3]) / 2, (bb[1] + bb[4]) / 2, (bb[2] + bb[5]) / 2]; // yerel orijin (UTM duyarlığı)
  const c0 = c - dot(n, o), eps = toleranceOf(bb);
  const P = Array.from(m.pos, (v, i) => v - o[i % 3]), T = m.tri, nV = vertCount(m);
  const D = new Array(nV);
  for (let i = 0; i < nV; i++) { const d = n[0] * P[i * 3] + n[1] * P[i * 3 + 1] + n[2] * P[i * 3 + 2] - c0; D[i] = Math.abs(d) <= eps ? 0 : d; }
  const cut = new Map();
  const hit = (a, b) => {
    const k = a < b ? a * nV + b : b * nV + a;
    let id = cut.get(k);
    if (id === undefined) {
      const [p, q] = a < b ? [a, b] : [b, a], t = D[p] / (D[p] - D[q]);
      id = D.length; D.push(0);
      for (let i = 0; i < 3; i++) P.push(P[p * 3 + i] + (P[q * 3 + i] - P[p * 3 + i]) * t);
      cut.set(k, id);
    }
    return id;
  };
  const { u, v } = planeBasis(n);
  const uv = (i) => [u[0] * P[i * 3] + u[1] * P[i * 3 + 1] + u[2] * P[i * 3 + 2], v[0] * P[i * 3] + v[1] * P[i * 3 + 1] + v[2] * P[i * 3 + 2]];
  const side = (s) => {
    const tri = [], E = new Map();
    for (let i = 0; i < T.length; i += 3) {
      const t = [T[i], T[i + 1], T[i + 2]], d = t.map((x) => D[x] * s);
      if (!(d[0] > 0 || d[1] > 0 || d[2] > 0)) continue; // öteki taraf ya da düzleme yapışık
      const poly = [];
      for (let k = 0; k < 3; k++) {
        const a = t[k], b = t[(k + 1) % 3], da = d[k], db = d[(k + 1) % 3];
        if (da >= 0) poly.push(a);
        if ((da > 0 && db < 0) || (da < 0 && db > 0)) poly.push(hit(a, b));
      }
      for (let k = 1; k + 1 < poly.length; k++) tri.push(poly[0], poly[k], poly[k + 1]);
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k], b = poly[(k + 1) % poly.length];
        if (D[a] !== 0 || D[b] !== 0) continue;
        const r = `${b},${a}`;
        if (E.has(r)) { const q = E.get(r) - 1; if (q) E.set(r, q); else E.delete(r); } else E.set(`${a},${b}`, (E.get(`${a},${b}`) || 0) + 1);
      }
    }
    if (!tri.length) return null;
    // kapağın dış normali −s·n: kapak kenarı komşu kenarın tersidir (b→a); s < 0 iken (u,v)'de CCW, s > 0 iken CW
    const edges = [];
    for (const [k, q] of E) { const [a, b] = k.split(',').map(Number); for (let i = 0; i < q; i++) if (s < 0) edges.push(b, a); else edges.push(a, b); }
    const loops = loopsOf(edges, uv);
    const close = (tol) => {
      const all = tri.slice(), cap = loops ? capLoops(loops, uv, tol) : [];
      for (let i = 0; i < cap.length; i += 3) if (s < 0) all.push(cap[i], cap[i + 1], cap[i + 2]); else all.push(cap[i], cap[i + 2], cap[i + 1]);
      return compact(P, all);
    };
    let r = close(0);
    // boolean sonucundaki şerit üçgenler kapak kenarında neredeyse doğrusal köşeler bırakır; üçgenleyici bunları atlayabilir
    for (const k of [1, 10]) if (!checkClosed(r).closed) { const q = close(eps * k); if (checkClosed(q).closed) r = q; }
    if (!checkClosed(r).closed) r = separateSheets(healMesh(r, eps));
    for (let i = 0; i < r.pos.length; i++) r.pos[i] += o[i % 3];
    return r;
  };
  const r = { pos: side(1), neg: side(-1) }, V = meshVolume(m), sum = (q) => (q.pos ? meshVolume(q.pos) : 0) + (q.neg ? meshVolume(q.neg) : 0);
  const good = (q) => [q.pos, q.neg].every((x) => !x || checkClosed(x).closed) && Math.abs(sum(q) - V) <= 1e-6 * V;
  if (good(r) || !r.pos || !r.neg) return r;
  // kesit kapanmadı (düzlem, boolean kıymıklarına çok yakın geçiyor): parçalar yarım uzay kutusuyla kesişimden alınır
  const L = 2 * Math.hypot(bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]), q = {};
  try {
    for (const s of [1, -1]) {
      const at = (i) => o[i] + n[i] * c0 - L * (u[i] + v[i]) - (s < 0 ? L * n[i] : 0);
      const box = xf3Mesh(primitive('box', { dx: 2 * L, dy: 2 * L, dz: L }), [u[0], v[0], n[0], at(0), u[1], v[1], n[1], at(1), u[2], v[2], n[2], at(2)]);
      q[s > 0 ? 'pos' : 'neg'] = csgBoolean('intersect', [m, box]).mesh;
    }
  } catch { return r; }
  return good(q) && q.pos.tri.length && q.neg.tri.length ? q : r;
}

// ---------------------------------------------------------------- kesitler arası katı (LOFT, çizgisel)
/**
 * sections: [{rings: [[dış]…], z} | {point: [x,y], z}] — kotlar kesin artan ya da azalan; nokta yalnız ilk/son.
 * Komşu halkalar çevre parametresiyle eşlenir (başlangıç köşesi merkeze göre aynı yöne getirilir), özgün köşeler korunur.
 */
export function loftRings(sections) {
  const S = sections.map((s) => ({ ...s }));
  if (S.length < 2) throw new Error(N_('Loft için en az iki kesit gerekir'));
  const up = S[1].z > S[0].z;
  for (let i = 1; i < S.length; i++) if (!(up ? S[i].z > S[i - 1].z : S[i].z < S[i - 1].z)) throw new Error(N_('Loft kesitleri sırayla artan ya da azalan kotlarda olmalı'));
  if (S.slice(1, -1).some((s) => s.point) || S.every((s) => s.point)) throw new Error(N_('Loft: nokta yalnız ilk ya da son kesit olabilir'));
  if (S.some((s) => s.rings && s.rings.length > 1)) throw new Error(N_('Loft: delikli kesit desteklenmiyor'));
  if (!up) S.reverse();
  const pos = [], tri = [];
  const add = (x, y, z) => { pos.push(x, y, z); return pos.length / 3 - 1; };
  let ref = null;
  const sec = S.map((s) => {
    if (s.point) return { ids: [add(s.point[0], s.point[1], s.z)], t: [0] };
    let r = cleanRing(s.rings[0], ringTol(s.rings).tol);
    if (r.length < 3 || !(Math.abs(ringArea(r)) > 0)) throw new Error(N_('Profil geçersiz (alan sıfır)'));
    if (ringArea(r) < 0) r = r.slice().reverse();
    const c = [r.reduce((q, p) => q + p[0], 0) / r.length, r.reduce((q, p) => q + p[1], 0) / r.length];
    const dirs = r.map((p) => Math.atan2(p[1] - c[1], p[0] - c[0]));
    if (ref == null) {
      // başvuru: ilk halkanın +X'e en yakın köşesi (dörtgen ↔ daire geçişinde köşe dairenin kendi köşesine düşer)
      ref = dirs.reduce((b, a) => (Math.abs(a) < Math.abs(b) - 1e-9 ? a : b), Math.PI);
    }
    let k = 0, best = Infinity;
    dirs.forEach((a, i) => { const q = Math.abs(Math.atan2(Math.sin(a - ref), Math.cos(a - ref))); if (q < best - 1e-9) { best = q; k = i; } });
    r = [...r.slice(k), ...r.slice(0, k)];
    const L = [0];
    r.forEach((p, i) => { const q = r[(i + 1) % r.length]; L.push(L[i] + Math.hypot(q[0] - p[0], q[1] - p[1])); });
    return { ids: r.map((p) => add(p[0], p[1], s.z)), t: L.map((x) => x / L[r.length]), ring: r };
  });
  for (let i = 0; i + 1 < sec.length; i++) {
    const A = sec[i], B = sec[i + 1], na = A.ring ? A.ids.length : 0, nb = B.ring ? B.ids.length : 0;
    let a = 0, b = 0;
    while (a < na || b < nb) {
      const a0 = A.ids[a % A.ids.length], b0 = B.ids[b % B.ids.length];
      // kenar ortası önce gelen ilerler: dörtgenin kenarı dairenin karşı noktasına, köşesi çeyrek yaya bağlanır (bakışımlı geçiş)
      const ta = a < na ? A.t[a] + A.t[a + 1] : Infinity, tb = b < nb ? B.t[b] + B.t[b + 1] : Infinity;
      if (ta <= tb + 1e-12) { a++; tri.push(a0, A.ids[a % na], b0); } else { b++; tri.push(a0, B.ids[b % nb], b0); }
    }
  }
  const cap = (s, flip) => {
    if (!s.ring) return;
    const at = new Map(s.ids.map((id, i) => [id, s.ring[i]]));
    const c = capLoops([s.ids], (i) => at.get(i));
    for (let i = 0; i < c.length; i += 3) if (flip) tri.push(c[i], c[i + 2], c[i + 1]); else tri.push(c[i], c[i + 1], c[i + 2]);
  };
  cap(sec[0], true); cap(sec[sec.length - 1], false);
  let m = makeMesh(pos, tri);
  if (!checkClosed(m).closed) m = healMesh(m);
  return m;
}

// ---------------------------------------------------------------- konik ekstrüzyon
/** Halkayı d kadar içe (d > 0) öteler: köşe başına gönyeli; topoloji bozulursa null */
function insetRing(r, d) {
  const n = r.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = r[(i + n - 1) % n], b = r[i], c = r[(i + 1) % n];
    const u = unit([b[0] - a[0], b[1] - a[1]]), v = unit([c[0] - b[0], c[1] - b[1]]);
    if (!u || !v) return null;
    const k = 1 + u[0] * v[0] + u[1] * v[1];
    if (k < 1e-6) return null;
    out.push([b[0] + (d * (-u[1] - v[1])) / k, b[1] + (d * (u[0] + v[0])) / k]); // sol normal (CCW'de iç)
  }
  for (let i = 0; i < n; i++) { // her kenar yönünü korumalı
    const j = (i + 1) % n;
    if (!((out[j][0] - out[i][0]) * (r[j][0] - r[i][0]) + (out[j][1] - out[i][1]) * (r[j][1] - r[i][1]) > 0)) return null;
  }
  return out;
}
const segHit = (p, q, a, b) => {
  // kutuları ayrık parçalar kesişmez (aynı doğru üzerindeki ayrık kenarlar, ör. U profilin iki ucu, yön sınamasından geçerdi)
  for (const k of [0, 1]) if (Math.max(p[k], q[k]) < Math.min(a[k], b[k]) || Math.max(a[k], b[k]) < Math.min(p[k], q[k])) return false;
  const o = (x, y, z) => (y[0] - x[0]) * (z[1] - x[1]) - (y[1] - x[1]) * (z[0] - x[0]);
  return o(p, q, a) * o(p, q, b) <= 0 && o(a, b, p) * o(a, b, q) <= 0;
};
/** rings[0] dış, sonrakiler delik. angle radyan: pozitif → üst uç daralır (delik genişler). */
export function taperRings(rings, z0, h, angle) {
  if (!angle) return extrudeRings(rings, z0, h);
  if (!(Math.abs(h) > 0)) throw new Error(N_('Yükseklik sıfır olamaz'));
  if (!(Math.abs(angle) < Math.PI / 2 - 1e-6)) throw new Error(N_('Koniklik açısı −90° ile 90° arasında olmalı'));
  const bad = () => new Error(N_('Koniklik açısı bu profil ve yükseklik için çok büyük'));
  const { tol } = ringTol(rings);
  const lo = rings.map((r, i) => { const q = cleanRing(r, tol); return (ringArea(q) > 0) === (i === 0) ? q : q.reverse(); });
  if (lo.some((r) => r.length < 3)) throw new Error(N_('Profil geçersiz (alan sıfır)'));
  const d = Math.abs(h) * Math.tan(angle);
  const hi = lo.map((r) => insetRing(r, d));
  if (hi.some((r, i) => !r || (ringArea(r) > 0) !== (i === 0))) throw bad();
  const seg = hi.flatMap((r, k) => r.map((p, i) => ({ p, q: r[(i + 1) % r.length], k, i, n: r.length })));
  if (seg.length <= 4000) for (let a = 0; a < seg.length; a++) for (let b = a + 1; b < seg.length; b++) {
    const A = seg[a], B = seg[b];
    if (A.k === B.k && (B.i - A.i === 1 || (A.i === 0 && B.i === A.n - 1))) continue;
    if (segHit(A.p, A.q, B.p, B.q)) throw bad();
  }
  if (hi.length > 1 && groupRings(hi).length !== 1) throw bad();
  const pos = [], tri = [], base = [];
  let n = 0;
  for (const r of lo) { base.push(n); n += r.length; for (const p of r) pos.push(p[0], p[1], z0); }
  for (const r of hi) for (const p of r) pos.push(p[0], p[1], z0 + h);
  lo.forEach((r, k) => r.forEach((_, i) => { const a = base[k] + i, b = base[k] + ((i + 1) % r.length); tri.push(a, b, b + n, a, b + n, a + n); }));
  for (const off of [0, n]) {
    const c = capLoops(lo.map((r, k) => r.map((_, i) => base[k] + i + off)), (i) => [pos[i * 3], pos[i * 3 + 1]]);
    for (let i = 0; i < c.length; i += 3) if (off) tri.push(c[i], c[i + 1], c[i + 2]); else tri.push(c[i], c[i + 2], c[i + 1]);
  }
  let m = makeMesh(pos, tri);
  if (h < 0) m = orientOutward(m);
  if (!checkClosed(m).closed) m = healMesh(m);
  return m;
}
