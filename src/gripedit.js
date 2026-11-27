// Polyline çok işlevli tutamaç mantığı (DOM'suz, saf geometri) — LWPOLYLINE / POLYLINE2D.
// Köşe tutamacı: Esnet / Köşe ekle / Köşe sil. Parça orta tutamacı: Esnet / Köşe ekle / Yaya dönüştür / Doğruya dönüştür.
//
// Koordinatlar varlığın kendi düzlemindedir (OCS); extrusion z<0 (aynalı) varlıkta çağıran x'i -1 ile çarpar.
// Bulge (DXF grup kodu 42): b = tan(θ/4); θ, i. köşeden (i+1). köşeye giden parçanın işaretli kapsam açısıdır
// (+: saat yönü tersi). Kiriş c, sehim (sagitta) s = b·c/2, yarıçap r = c / (2·sin(θ/2)).

const TAU = Math.PI * 2;
const TINY = 1e-12;
const wrapPi = (a) => { while (a <= -Math.PI) a += TAU; while (a > Math.PI) a -= TAU; return a; };

export const POLY_TYPES = new Set(['LWPOLYLINE', 'POLYLINE2D']);

/** Çok işlevli tutamaçla düzenlenebilir mi: 2B polyline, en az 2 köşe, eğri/spline uydurmalı değil */
export function isEditablePoly(e) {
  return !!e && POLY_TYPES.has(e.type) && Array.isArray(e.vertices) && e.vertices.length >= 2
    && !e.vertices.some((v) => v.flag & 16) && !(e.flag & 6);
}
export const isClosed = (e) => (e.flag & 1) === 1;
/** Parça sayısı: kapalıda n, açıkta n−1 */
export const segCount = (e) => { const n = e.vertices?.length || 0; return n < 2 ? 0 : isClosed(e) ? n : n - 1; };
const nextIdx = (e, i) => (i + 1) % e.vertices.length;

/** i. parça: başlangıç/bitiş köşesi ve bulge */
export function segment(e, i) {
  const a = e.vertices[i], b = e.vertices[nextIdx(e, i)];
  return { a, b, bulge: +a.bulge || 0 };
}
export const isArcSeg = (e, i) => Math.abs(+e.vertices[i]?.bulge || 0) > 1e-9;

/** Parçanın orta noktası (yay parçasında yay üzerindeki orta nokta: kiriş ortası + sehim·sağ normal) */
export function segMid(e, i) {
  const { a, b, bulge } = segment(e, i);
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  if (Math.abs(bulge) < 1e-9) return [mx, my];
  return [mx + (bulge * (b.y - a.y)) / 2, my - (bulge * (b.x - a.x)) / 2];
}

/** A'dan B'ye P'den geçen yayın bulge değeri. P kiriş üzerinde (A–B arasında) ise 0, geçersizse null.
 *  |b| = cot(∠APB/2) = (|u||v| + u·v) / |u×v|  (u = A−P, v = B−P); P, A→B yönünün sağındaysa b > 0. */
export function bulgeThrough(a, p, b) {
  const ux = a[0] - p[0], uy = a[1] - p[1], vx = b[0] - p[0], vy = b[1] - p[1];
  const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy), c = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (lu < TINY || lv < TINY || c < TINY) return null;
  const cross = ux * vy - uy * vx, dot = ux * vx + uy * vy;
  if (Math.abs(cross) <= 1e-12 * lu * lv) return dot < 0 ? 0 : null;
  const mag = (lu * lv + dot) / Math.abs(cross);
  if (!Number.isFinite(mag) || mag > 1e8) return null;
  const side = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  return side < 0 ? mag : -mag;
}

/** Yay parçasının geometrisi: merkez, yarıçap, işaretli kapsam açısı (düz parçada null) */
export function arcOf(a, b, bulge) {
  if (Math.abs(bulge) < 1e-9) return null;
  const th = 4 * Math.atan(bulge);
  const dx = b.x - a.x, dy = b.y - a.y, c = Math.hypot(dx, dy);
  if (c < TINY) return null;
  const r = c / (2 * Math.sin(th / 2)); // işaretli
  const h = r * Math.cos(th / 2);
  return { cx: (a.x + b.x) / 2 - (h * dy) / c, cy: (a.y + b.y) / 2 + (h * dx) / c, r: Math.abs(r), theta: th };
}

/** Parça uzunluğu: düzde kiriş, yayda r·|θ| */
export function segLength(e, i) {
  const { a, b, bulge } = segment(e, i);
  const c = Math.hypot(b.x - a.x, b.y - a.y);
  const g = arcOf(a, b, bulge);
  return g ? g.r * Math.abs(g.theta) : c;
}
export function polyLength(e) { let L = 0; for (let i = 0; i < segCount(e); i++) L += segLength(e, i); return L; }

/** İşaretli alan (kapalı kabul edilir): Gauss (ayakkabı bağı) + yay parçaları için daire kesmesi r²/2·(θ − sin θ) */
export function polyArea(e) {
  const v = e.vertices || [], n = v.length;
  if (n < 2) return 0;
  let A = 0;
  for (let i = 0; i < n; i++) {
    const p = v[i], q = v[(i + 1) % n];
    A += (p.x * q.y - q.x * p.y) / 2;
    const g = arcOf(p, q, +p.bulge || 0);
    if (g) A += (g.r * g.r / 2) * (g.theta - Math.sin(g.theta));
  }
  return A;
}

/** Tutamaçlar: köşe ('v'+i) ve (düzenlenebilir polyline'da) parça orta ('m'+i) — dünya koordinatında */
export function polyGrips(id, e, flip = 1, max = 500) {
  const g = [];
  const v = e.vertices || [];
  v.slice(0, max).forEach((p, i) => g.push({ id, k: 'v' + i, x: p.x * flip, y: p.y }));
  if (isEditablePoly(e) && v.length <= max) {
    for (let i = 0; i < segCount(e); i++) { const [x, y] = segMid(e, i); g.push({ id, k: 'm' + i, x: x * flip, y, mid: true }); }
  }
  return g;
}

/** Yeni köşe nesnesi: komşudan ek alanları (z, bayrak…) alır, tutamaç kimliğini almaz */
function newVertex(base, x, y, bulge) {
  const nv = { ...base, x, y, bulge };
  delete nv.handle; delete nv.id;
  return nv;
}

/**
 * i. parçaya p noktasında köşe ekler (açık polyline'da i = son köşe ise sona ekler). Yeni köşenin indeksini döner.
 * Düz parça iki düz parçaya bölünür. Yay parçada ilk alt yay başlangıç teğetini, ikinci alt yay bitiş teğetini korur
 * (p özgün yay üzerindeyse geometri aynen bölünür): b = tan(α/2), α = teğet ile alt kiriş arasındaki işaretli açı.
 */
export function insertVertex(e, i, p) {
  const v = e.vertices, n = v.length;
  if (!(i >= 0 && i < n)) return -1;
  const [x, y] = p;
  if (!isClosed(e) && i === n - 1) { // açık uçtan uzatma
    if (Math.hypot(x - v[i].x, y - v[i].y) < TINY) return -1;
    v[i].bulge = 0;
    const nv = newVertex(v[i], x, y, 0);
    delete nv.startWidth; delete nv.endWidth;
    v.push(nv);
    return n;
  }
  const a = v[i], b = v[(i + 1) % n], bulge = +a.bulge || 0;
  if (Math.hypot(x - a.x, y - a.y) < TINY || Math.hypot(x - b.x, y - b.y) < TINY) return -1;
  let b1 = 0, b2 = 0;
  if (Math.abs(bulge) > 1e-9) {
    const th = 4 * Math.atan(bulge), phi = Math.atan2(b.y - a.y, b.x - a.x);
    const t0 = phi - th / 2, t1 = phi + th / 2; // başlangıç / bitiş teğet açısı
    const a1 = wrapPi(Math.atan2(y - a.y, x - a.x) - t0), a2 = wrapPi(t1 - Math.atan2(b.y - y, b.x - x));
    b1 = Math.tan(a1 / 2); b2 = Math.tan(a2 / 2);
    if (!Number.isFinite(b1) || Math.abs(b1) > 1e8) b1 = 0;
    if (!Number.isFinite(b2) || Math.abs(b2) > 1e8) b2 = 0;
  }
  const nv = newVertex(a, x, y, b2);
  if (a.startWidth != null || a.endWidth != null) { // köşe genişlikleri kiriş oranıyla paylaştırılır
    const d1 = Math.hypot(x - a.x, y - a.y), d2 = Math.hypot(b.x - x, b.y - y), t = d1 / (d1 + d2 || 1);
    const w0 = +a.startWidth || 0, w1 = +a.endWidth || 0, wm = w0 + (w1 - w0) * t;
    a.endWidth = wm; nv.startWidth = wm; nv.endWidth = w1;
  }
  a.bulge = b1;
  v.splice(i + 1, 0, nv);
  return i + 1;
}

/** Aynı daireye ait iki ardışık yay tek yaya birleşir; aksi halde parça düz olur */
function mergedBulge(p, q, r, b1, b2) {
  const g1 = arcOf(p, q, b1), g2 = arcOf(q, r, b2);
  if (!g1 || !g2) return 0;
  const tol = 1e-7 * Math.max(1, g1.r);
  if (Math.sign(g1.theta) !== Math.sign(g2.theta) || Math.abs(g1.r - g2.r) > tol || Math.hypot(g1.cx - g2.cx, g1.cy - g2.cy) > tol) return 0;
  const th = g1.theta + g2.theta;
  return Math.abs(th) < TAU - 1e-9 ? Math.tan(th / 4) : 0;
}

/** i. köşeyi siler; en az 2 köşe kalmalı. Komşu iki parça birleşir (kurallar: mergedBulge). */
export function removeVertex(e, i) {
  const v = e.vertices, n = v.length;
  if (n <= 2 || !(i >= 0 && i < n)) return false;
  const closed = isClosed(e);
  if (!closed && i === 0) { v.splice(0, 1); return true; }
  if (!closed && i === n - 1) { v.splice(i, 1); v[i - 1].bulge = 0; return true; }
  const pi = (i - 1 + n) % n, ni = (i + 1) % n;
  const p = v[pi], q = v[i], r = v[ni];
  p.bulge = mergedBulge(p, q, r, +p.bulge || 0, +q.bulge || 0);
  if (q.endWidth != null) p.endWidth = q.endWidth;
  v.splice(i, 1);
  return true;
}

/** i. parçayı p'den geçen yaya çevirir */
export function segmentToArc(e, i, p) {
  if (!(i >= 0 && i < segCount(e))) return false;
  const { a, b } = segment(e, i);
  const bl = bulgeThrough([a.x, a.y], p, [b.x, b.y]);
  if (bl == null) return false;
  a.bulge = bl;
  return true;
}

/** i. parçayı düz çizgiye çevirir */
export function segmentToLine(e, i) {
  if (!(i >= 0 && i < segCount(e))) return false;
  e.vertices[i].bulge = 0;
  return true;
}

/** Köşe tutamacını esnet */
export function stretchVertex(e, i, p) {
  const q = e.vertices[i];
  if (!q) return false;
  q.x = p[0]; q.y = p[1];
  return true;
}

/** Parça orta tutamacını esnet: düz parça ötelenir (iki uç birlikte), yay parça p'den geçecek biçimde bükülür */
export function stretchSegment(e, i, p) {
  if (!(i >= 0 && i < segCount(e))) return false;
  if (isArcSeg(e, i)) return segmentToArc(e, i, p);
  const [mx, my] = segMid(e, i);
  const dx = p[0] - mx, dy = p[1] - my;
  const a = e.vertices[i], b = e.vertices[nextIdx(e, i)];
  a.x += dx; a.y += dy;
  if (b !== a) { b.x += dx; b.y += dy; }
  return true;
}

/** Editörün tutamaç anahtarına göre esnetme ('v'+i köşe, 'm'+i parça ortası); p OCS'de */
export function stretchPolyGrip(e, k, p) {
  const m = /^([vm])(\d+)$/.exec(k);
  if (!m) return false;
  return m[1] === 'v' ? stretchVertex(e, +m[2], p) : stretchSegment(e, +m[2], p);
}
