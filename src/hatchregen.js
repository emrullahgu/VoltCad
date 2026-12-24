// İç noktalı ilişkili taramanın bölgelerini yalnız KENDİ sınır nesnelerinden yeniden bulma — DOM yok.
// Belge: docs/features/tarama-sinir.md · çağıran: src/hatchassoc.js regenHatch
// AutoCAD gibi: sonradan çizilen çizgi ya da odaya taşınan başka nesne ilişkili taramayı bölmez; sınır nesnesinin katmanı
// kapalı olsa da ilişki sürer. Ayrıca arama tüm çizimde değil birkaç nesnede yapılır (kat planı taşınırken donmaz).
import { pointInRing, ringArea } from './hatchpat.js';

const hits = (b, x0, y0, x1, y1) => b && b[0] <= x1 && b[2] >= x0 && b[1] <= y1 && b[3] >= y0;
const join = (a, b) => (!b ? a : !a ? b.slice(0, 4) : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);

/** Yalnız verilen öğeleri gösteren belge görünümü (pickRegion / textIslands için yeterli arayüz) */
export function sourceView(items) {
  const m = new Map(items.map((it) => [it.id, it]));
  return {
    items: m,
    query: (x0, y0, x1, y1) => { const r = []; for (const it of m.values()) if (hits(it.bbox, x0, y0, x1, y1)) r.push(it.id); return r; },
    isVisible: () => true,
    primVisible: () => true,
    extents: () => { let b = null; for (const it of m.values()) b = join(b, it.bbox); return b; },
  };
}

/** (x, y) bölgenin taranan yüzünde mi (adaların içi değil) */
const inFace = (reg, x, y) => pointInRing(x, y, reg.outer) && !(reg.islands || []).some((r) => r.sources && (r.depth || 1) === 1 && pointInRing(x, y, r));

/** İki sonuç aynı yüz mü */
export const sameFace = (p, q) => inFace(p.reg, q.seed[0], q.seed[1]) && inFace(q.reg, p.seed[0], p.seed[1]);

/** A halkasının B halkasıyla aynı yönde üst üste gelen kenar uzunluğu (ikisi de CCW'ye çevrilir) */
export function sharedLength(A, B) {
  const sa = Math.sign(ringArea(A)), sb = Math.sign(ringArea(B));
  let S = 0, sum = 0;
  for (let i = 0; i < A.length; i += 2) S = Math.max(S, Math.abs(A[i] - A[0]), Math.abs(A[i + 1] - A[1]));
  const tol = 1e-6 * S;
  for (let i = 0; i < A.length; i += 2) {
    const i2 = (i + 2) % A.length, ax = A[i], ay = A[i + 1], L = Math.hypot(A[i2] - ax, A[i2 + 1] - ay);
    if (!(L > tol)) continue;
    const ux = (A[i2] - ax) / L, uy = (A[i2 + 1] - ay) / L;
    for (let j = 0; j < B.length; j += 2) {
      const j2 = (j + 2) % B.length, px = B[j] - ax, py = B[j + 1] - ay, qx = B[j2] - ax, qy = B[j2 + 1] - ay;
      if (Math.abs(px * uy - py * ux) > tol || Math.abs(qx * uy - qy * ux) > tol) continue;
      const u0 = px * ux + py * uy, u1 = qx * ux + qy * uy;
      if ((u1 - u0) * sa * sb > 0) sum += Math.max(0, Math.min(L, Math.max(u0, u1)) - Math.max(0, Math.min(u0, u1)));
    }
  }
  return sum;
}

/**
 * Aday noktalardan bölge. İlk adayın yüzü eskisine benziyorsa odur; değilse öteki yüzler de aranır ve eski dış sınırın en
 * uzun bölümünü koruyan yüz (eşitlikte alanı en yakın olan) seçilir: seçim noktasının üstüne ada taşınınca adanın içi,
 * bölme duvarı noktanın öbür yanına geçince komşu oda taranmaz.
 * @param {(x:number,y:number)=>object|null} find
 * @param {number[][]} cands
 * @param {number[][]} olds eski dış sınır (ve kaynak kutusuna göre taşınmış hâli)
 * @param {()=>number[][]} more alan farkı > %1 ise denenecek ek noktalar
 * @returns {{reg:object, seed:number[]}|null}
 */
export function bestFace(find, cands, olds = [], more = () => []) {
  const found = [], area0 = olds[0] ? Math.abs(ringArea(olds[0])) : 0;
  const far = (f) => Math.abs(Math.log(Math.abs(ringArea(f.reg.outer)) / area0));
  const tryAll = (list) => {
    for (const c of list) {
      if (!c || !Number.isFinite(c[0] + c[1]) || found.some((f) => inFace(f.reg, c[0], c[1]))) continue;
      const reg = find(c[0], c[1]);
      if (reg?.outer) found.push({ reg, seed: [c[0], c[1]] });
    }
  };
  tryAll(cands);
  if (area0 > 0 && !found.some((f) => far(f) < 0.01)) tryAll(more());
  if (found.length < 2 || !(area0 > 0)) return found[0] || null;
  for (const old of olds) {
    const keep = found.map((f) => sharedLength(old, f.reg.outer)), m = Math.max(...keep);
    if (m > 0) return found.filter((_, i) => keep[i] >= m * (1 - 1e-6)).reduce((p, q) => (far(q) < far(p) ? q : p));
  }
  return found.reduce((p, q) => (far(q) < far(p) ? q : p));
}

/** Noktanın eski kaynak kutusundan yenisine oransal taşınması (duvar uzatılınca/kısaltılınca nokta odada kalsın) */
export function mapPoint(p, b0, b1) {
  if (!p || !b0 || !b1) return null;
  const f = (v, a0, a1, c0, c1) => (a1 > a0 ? c0 + ((v - a0) * (c1 - c0)) / (a1 - a0) : v + c0 - a0);
  return [f(p[0], b0[0], b0[2], b1[0], b1[2]), f(p[1], b0[1], b0[3], b1[1], b1[3])];
}

/** Eski bölgenin içinden dağılmış noktalar (kutusunda 6 × 6; adaların içi hariç) */
export function scatter(rings) {
  const r = rings[0], out = [];
  if (!r?.length) return out;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
    const x = x0 + ((x1 - x0) * (i + 0.47)) / 6, y = y0 + ((y1 - y0) * (j + 0.53)) / 6;
    if (rings.reduce((c, q) => c !== pointInRing(x, y, q), false)) out.push([x, y]);
  }
  return out;
}
export { join as joinBox };
