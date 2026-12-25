// 2B paralel öteleme (OFFSET): yayları koruyan (bulge), kendini kesmeyen polyline ötelemesi. Saf mantık, DOM yok.
//
// Algoritma: CavalierContours "parallel offset" yöntemi — Jedidiah Buck McCready,
//   https://github.com/jbuckmccready/CavalierContours (MIT lisansı), C++ include/cavc/polylineoffset.hpp ve
//   Rust sürümü cavalier_contours src/polyline/internal/pline_offset.rs (MIT OR Apache-2.0).
//   Kod kopyalanmadı; adımlar JavaScript'te yeniden yazıldı, aşağıdaki farklarla:
//   1. Ham öteleme parçaları: her doğru sol normal yönde d kadar kayar; her yayın yarıçapı r ∓ d olur
//      (yarıçap ≤ 0 → "çökmüş yay": uçları birleştiren doğru, sonradan geçersiz dilim olarak atılır).
//   2. Birleştirme: ardışık ham parçalar yalnız GERÇEK kesişimlerinde kırpılır; dışbükey köşe boşluğu özgün köşe
//      merkezli |d| yarıçaplı yayla doldurulur. (CavalierContours'un "yanlış kesişim"de parçayı uzatıp kırpması
//      sınırın parçası olabilecek ham parçayı kesebildiğinden burada parçalar tam bırakılıp kirişle bağlanır.)
//   3. Dilim noktaları: ham ötelemenin kendi kesişimleri ve "uzaklık düzey eğrileri" (her özgün parçanın iki yandaki
//      ötelemesi + her köşenin normal konisindeki |d| yarıçaplı yay) ile kesişimleri — statik R-ağacı ile.
//      CavalierContours'taki ters yön ham ötelemesi ve uç daireleri bu kümenin alt kümesidir.
//   4. Bu noktalar arasında uzaklık − |d| işaret değiştirmez; örnek noktaları özgüne TAM |d| uzakta olmayan ya da
//      özgünü kesen dilim atılır.
//   5. Kalan dilimler uç uca dikilir; kapalı girdide halkalar kapanır (bir girdi birden çok sonuç verebilir).
//   6. OFFSETGAPTYPE: 0 (AutoCAD varsayılanı) kalan köşe yaylarını komşu parçaları uzatarak keskin köşeye,
//      2 pah doğrusuna çevirir (yeni parça özgüne |d|'den yaklaşır ya da sonucu keserse yay kalır); 1 yayları korur.
//   Yay parametreleri her yerde yönlü açıklıkla (0..2π) hesaplanır; böylece 180°'den büyük yaylar da doğru kırpılır.
//
// Polyline gösterimi: { v: [{x, y, b}], closed } — b: köşeden sonraki parçanın bulge değeri (DXF 42).
// İşaretli mesafe: d > 0 → gidiş yönünün SOLU (CCW kapalı polyline'da içe), d < 0 → sağı.
import { isTiltedOcs } from './ocs.js';
import { tameAngle } from './angle.js'; // Ü7
import { normalizeOcs } from './document.js';
import { curveOf, nearestParam } from './curves.js';
import { offsetFree } from './offsetcurve.js';
import { isInf, infEntity, infBase } from './infline.js'; // XLINE / RAY

const TAU = Math.PI * 2;
const norm = (a) => ((a % TAU) + TAU) % TAU;
const hyp = Math.hypot;

/** AutoCAD OFFSETGAPTYPE değerleri */
export const GAP = { EXTEND: 0, ARC: 1, CHAMFER: 2 };
/** Keskin köşe (0) ve pah (2) için yay parçasının en çok uzatılabileceği açı; aşılırsa yuvarlak birleşim kullanılır */
const MAX_EXT = Math.PI / 2;

// ---------------------------------------------------------------- toleranslar
/** Ölçeğe bağlı toleranslar (S: çizim boyutu). Koordinatlar yerel orijine taşınmış olarak kullanılır. */
function tolFor(v, d) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of v) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
  const S = Math.max(x1 - x0, y1 - y0, Math.abs(d), 1e-12);
  return { S, pos: S * 1e-10, same: S * 1e-9, join: S * 1e-7, dist: S * 1e-7 };
}

// ---------------------------------------------------------------- parça geometrisi
/** Bulge'lı parçanın yay verisi: merkez, yarıçap, başlangıç açısı a0, işaretli açıklık sw (CCW > 0) */
export function arcGeom(x0, y0, x1, y1, b) {
  const th = 4 * Math.atan(b), dx = x1 - x0, dy = y1 - y0, ch = hyp(dx, dy);
  if (!(ch > 0) || !b) return null;
  const rs = ch / (2 * Math.sin(th / 2)), h = rs * Math.cos(th / 2);
  const cx = (x0 + x1) / 2 - (h * dy) / ch, cy = (y0 + y1) / 2 + (h * dx) / ch;
  return { cx, cy, r: Math.abs(rs), a0: Math.atan2(y0 - cy, x0 - cx), sw: th };
}

/** Çözümleme parçası: {x0,y0,x1,y1,b, arc, cx,cy,r,a0,sw, box} — çok sığ yaylar (sehim ≤ tolerans) doğru sayılır */
function mkSeg(p, q, E) {
  const b = p.b || 0;
  const s = { x0: p.x, y0: p.y, x1: q.x, y1: q.y, b: 0, arc: false };
  const ch = hyp(q.x - p.x, q.y - p.y);
  if (b && ch > 0 && Math.abs(b) * ch * 0.5 > E.pos) {
    Object.assign(s, arcGeom(p.x, p.y, q.x, q.y, b));
    s.arc = true; s.b = b;
  }
  s.box = segBox(s);
  return s;
}
function segsOf(pl, E) {
  const n = pl.v.length, cnt = pl.closed ? n : n - 1, out = [];
  for (let i = 0; i < cnt; i++) out.push(mkSeg(pl.v[i], pl.v[(i + 1) % n], E));
  return out;
}
/** Yay yönünde a0'dan ang'a açı (0..2π) */
const dirDelta = (s, ang) => (s.sw > 0 ? norm(ang - s.a0) : norm(s.a0 - ang));
function inSweepAng(s, ang, tol = 0) {
  const dl = dirDelta(s, ang);
  return dl <= Math.abs(s.sw) + tol || dl >= TAU - tol;
}
const inSweep = (s, x, y, tol = 0) => inSweepAng(s, Math.atan2(y - s.cy, x - s.cx), tol);
/** Parça üzerindeki (ya da çok yakınındaki) noktanın parametresi 0..1 */
function segT(s, x, y, E) {
  if (!s.arc) {
    const dx = s.x1 - s.x0, dy = s.y1 - s.y0, l2 = dx * dx + dy * dy;
    return l2 ? Math.max(0, Math.min(1, ((x - s.x0) * dx + (y - s.y0) * dy) / l2)) : 0;
  }
  const dl = dirDelta(s, Math.atan2(y - s.cy, x - s.cx)), asw = Math.abs(s.sw);
  if (dl > asw) return dl - asw < TAU - dl ? 1 : 0; // tolerans içinde uçların dışında
  return dl / asw;
}
function pointAt(s, t) {
  if (!s.arc) return [s.x0 + (s.x1 - s.x0) * t, s.y0 + (s.y1 - s.y0) * t];
  if (t <= 0) return [s.x0, s.y0];
  if (t >= 1) return [s.x1, s.y1];
  const a = s.a0 + s.sw * t;
  return [s.cx + s.r * Math.cos(a), s.cy + s.r * Math.sin(a)];
}
function segBox(s) {
  const b = [Math.min(s.x0, s.x1), Math.min(s.y0, s.y1), Math.max(s.x0, s.x1), Math.max(s.y0, s.y1)];
  if (s.arc) for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    if (inSweepAng(s, a)) { const x = s.cx + s.r * Math.cos(a), y = s.cy + s.r * Math.sin(a); if (x < b[0]) b[0] = x; if (x > b[2]) b[2] = x; if (y < b[1]) b[1] = y; if (y > b[3]) b[3] = y; }
  }
  return b;
}
/** Noktaya en yakın parametre, nokta ve uzaklık */
function nearestOnSeg(s, x, y) {
  if (!s.arc) {
    const dx = s.x1 - s.x0, dy = s.y1 - s.y0, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - s.x0) * dx + (y - s.y0) * dy) / l2)) : 0;
    const px = s.x0 + dx * t, py = s.y0 + dy * t;
    return { t, px, py, d: hyp(x - px, y - py) };
  }
  const ang = Math.atan2(y - s.cy, x - s.cx);
  if (inSweepAng(s, ang)) {
    const px = s.cx + s.r * Math.cos(ang), py = s.cy + s.r * Math.sin(ang);
    return { t: Math.min(1, dirDelta(s, ang) / Math.abs(s.sw)), px, py, d: Math.abs(hyp(x - s.cx, y - s.cy) - s.r) };
  }
  const d0 = hyp(x - s.x0, y - s.y0), d1 = hyp(x - s.x1, y - s.y1);
  return d0 <= d1 ? { t: 0, px: s.x0, py: s.y0, d: d0 } : { t: 1, px: s.x1, py: s.y1, d: d1 };
}
/** Parçanın t noktasındaki birim teğet */
function tangentAt(s, t) {
  if (!s.arc) { const dx = s.x1 - s.x0, dy = s.y1 - s.y0, L = hyp(dx, dy) || 1; return [dx / L, dy / L]; }
  const a = s.a0 + s.sw * t;
  return s.sw > 0 ? [-Math.sin(a), Math.cos(a)] : [Math.sin(a), -Math.cos(a)];
}

// ---------------------------------------------------------------- kesişimler (sınırlı parçalar)
/** İki parçanın kesişimleri: [{ta, tb, x, y}] — çakışık parçalarda örtüşme uçları döner (noOverlap: hiç dönmez) */
function intersectSegs(a, b, E, out = [], noOverlap = false) {
  if (!a.arc && !b.arc) llx(a, b, E, out, noOverlap);
  else if (!a.arc) lax(a, b, E, out, false);
  else if (!b.arc) lax(b, a, E, out, true);
  else aax(a, b, E, out, noOverlap);
  return out;
}
function llx(a, b, E, out, noOverlap) {
  const d1x = a.x1 - a.x0, d1y = a.y1 - a.y0, d2x = b.x1 - b.x0, d2y = b.y1 - b.y0;
  const L1 = hyp(d1x, d1y), L2 = hyp(d2x, d2y);
  if (L1 <= E.pos || L2 <= E.pos) return;
  const den = d1x * d2y - d1y * d2x, wx = b.x0 - a.x0, wy = b.y0 - a.y0;
  // b'nin iki ucu da a'nın doğrusuna E.pos'tan yakınsa (neredeyse çakışık doğrular) kesişim kötü koşulludur: paralel say
  const nearCol = Math.abs(wx * d1y - wy * d1x) / L1 <= E.pos && Math.abs((b.x1 - a.x0) * d1y - (b.y1 - a.y0) * d1x) / L1 <= E.pos;
  if (Math.abs(den) <= 1e-12 * L1 * L2 || nearCol) {
    if (Math.abs(wx * d1y - wy * d1x) / L1 > E.pos || noOverlap) return; // paralel, ayrı doğrular
    const L2a = L1 * L1;
    const u0 = (wx * d1x + wy * d1y) / L2a, u1 = ((b.x1 - a.x0) * d1x + (b.y1 - a.y0) * d1y) / L2a;
    const lo = Math.max(0, Math.min(u0, u1)), hi = Math.min(1, Math.max(u0, u1)), e = E.pos / L1;
    if (hi < lo - e) return;
    const ts = hi - lo <= e ? [(lo + hi) / 2] : [lo, hi];
    for (const t of ts) { const x = a.x0 + d1x * t, y = a.y0 + d1y * t; out.push({ ta: t, tb: segT(b, x, y, E), x, y }); }
    return;
  }
  const ta = (wx * d2y - wy * d2x) / den, tb = (wx * d1y - wy * d1x) / den;
  const ea = E.pos / L1, eb = E.pos / L2;
  if (ta < -ea || ta > 1 + ea || tb < -eb || tb > 1 + eb) return;
  const t = Math.max(0, Math.min(1, ta));
  out.push({ ta: t, tb: Math.max(0, Math.min(1, tb)), x: a.x0 + d1x * t, y: a.y0 + d1y * t });
}
/** Sonsuz doğru (p0 + t·D) ile çember: [{t, x, y}] (teğet: tek nokta) */
function lineCircle(x0, y0, x1, y1, cx, cy, r, E) {
  const dx = x1 - x0, dy = y1 - y0, L = hyp(dx, dy);
  if (!(L > 0)) return [];
  const ux = dx / L, uy = dy / L;
  const tm = (cx - x0) * ux + (cy - y0) * uy; // merkezin izdüşümü (uzunluk)
  const h = (cx - x0) * uy - (cy - y0) * ux;   // işaretli dik uzaklık
  const ah = Math.abs(h);
  if (ah > r + E.pos) return [];
  const mk = (s) => ({ t: s / L, x: x0 + ux * s, y: y0 + uy * s });
  if (r - ah <= E.pos) return [mk(tm)]; // teğet (uzaklık toleransı içinde)
  const k = Math.sqrt(r * r - h * h);
  return [mk(tm - k), mk(tm + k)];
}
function lax(l, c, E, out, swap) {
  const L = hyp(l.x1 - l.x0, l.y1 - l.y0);
  if (L <= E.pos) return;
  const e = E.pos / L, at = E.pos / c.r;
  for (const p of lineCircle(l.x0, l.y0, l.x1, l.y1, c.cx, c.cy, c.r, E)) {
    if (p.t < -e || p.t > 1 + e || !inSweep(c, p.x, p.y, at)) continue;
    const tl = Math.max(0, Math.min(1, p.t)), tc = segT(c, p.x, p.y, E);
    out.push(swap ? { ta: tc, tb: tl, x: p.x, y: p.y } : { ta: tl, tb: tc, x: p.x, y: p.y });
  }
}
/** İki çemberin kesişimleri: null = çakışık çember */
function circleCircle(ax, ay, ar, bx, by, br, E) {
  const dx = bx - ax, dy = by - ay, D = hyp(dx, dy);
  // (neredeyse) aynı çember: iki çember her yerde E.join'den yakın; kesişim hesabı burada kötü koşulludur ve
  // çemberlerin hiçbirinde olmayan noktalar üretir (yuvarlanmış bulge/koordinatlarda ham yay ile düzey eğrisi)
  if (D + Math.abs(ar - br) <= E.join) return null;
  if (D <= E.pos) return [];
  if (D > ar + br + E.pos || D < Math.abs(ar - br) - E.pos) return [];
  const x = (D * D + ar * ar - br * br) / (2 * D), h2 = ar * ar - x * x, h = h2 > 0 ? Math.sqrt(h2) : 0;
  const ux = dx / D, uy = dy / D, mx = ax + ux * x, my = ay + uy * x;
  if (Math.abs(D - (ar + br)) <= E.pos || Math.abs(D - Math.abs(ar - br)) <= E.pos || h <= E.pos) return [{ x: mx, y: my }]; // teğet
  return [{ x: mx - uy * h, y: my + ux * h }, { x: mx + uy * h, y: my - ux * h }];
}
function aax(a, b, E, out, noOverlap) {
  const ta = E.pos / a.r, tb = E.pos / b.r;
  const pts = circleCircle(a.cx, a.cy, a.r, b.cx, b.cy, b.r, E);
  if (pts === null) { // aynı çember: örtüşme uçları
    if (noOverlap) return;
    for (const [x, y] of [[a.x0, a.y0], [a.x1, a.y1], [b.x0, b.y0], [b.x1, b.y1]]) {
      if (!inSweep(a, x, y, ta) || !inSweep(b, x, y, tb)) continue;
      if (out.some((o) => hyp(o.x - x, o.y - y) <= E.same)) continue;
      out.push({ ta: segT(a, x, y, E), tb: segT(b, x, y, E), x, y });
    }
    return;
  }
  for (const p of pts) {
    if (!inSweep(a, p.x, p.y, ta) || !inSweep(b, p.x, p.y, tb)) continue;
    out.push({ ta: segT(a, p.x, p.y, E), tb: segT(b, p.x, p.y, E), x: p.x, y: p.y });
  }
}

// ---------------------------------------------------------------- statik uzamsal dizin (paketli R-ağacı, STR)
function buildIndex(boxes) {
  const n = boxes.length, M = 16;
  if (!n) return null;
  const ids = Array.from({ length: n }, (_, i) => i);
  const cx = (i) => boxes[i][0] + boxes[i][2], cy = (i) => boxes[i][1] + boxes[i][3];
  ids.sort((a, b) => cx(a) - cx(b));
  const strip = Math.ceil(Math.sqrt(Math.ceil(n / M))) * M;
  const sorted = [];
  for (let i = 0; i < n; i += strip) sorted.push(...ids.slice(i, i + strip).sort((a, b) => cy(a) - cy(b)));
  const union = (bs) => bs.reduce((u, b) => [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])], [Infinity, Infinity, -Infinity, -Infinity]);
  let nodes = [];
  for (let i = 0; i < n; i += M) { const items = sorted.slice(i, i + M); nodes.push({ box: union(items.map((k) => boxes[k])), items }); }
  while (nodes.length > 1) {
    const up = [];
    for (let i = 0; i < nodes.length; i += M) { const kids = nodes.slice(i, i + M); up.push({ box: union(kids.map((k) => k.box)), kids }); }
    nodes = up;
  }
  return { root: nodes[0], boxes };
}
function queryIndex(ix, x0, y0, x1, y1, cb) {
  if (!ix) return;
  const st = [ix.root];
  while (st.length) {
    const nd = st.pop(), b = nd.box;
    if (b[0] > x1 || b[2] < x0 || b[1] > y1 || b[3] < y0) continue;
    if (nd.kids) { for (const k of nd.kids) st.push(k); continue; }
    for (const i of nd.items) { const c = ix.boxes[i]; if (c[0] <= x1 && c[2] >= x0 && c[1] <= y1 && c[3] >= y0) cb(i); }
  }
}

// ---------------------------------------------------------------- polyline temizliği
/** Ardışık çakışık köşeleri birleştirir (kapalıda son = ilk köşe de) */
function cleanPline(pl, E) {
  const v = [];
  for (const p of pl.v) {
    const q = { x: p.x, y: p.y, b: p.b || 0 };
    if (p.s) q.s = true;
    if (p.u) q.u = p.u;
    if (p.c) q.c = p.c;
    const l = v[v.length - 1];
    if (l && hyp(q.x - l.x, q.y - l.y) <= E.same) {
      l.b = q.b;
      if (q.s) l.s = true;
      for (const k of ['u', 'c']) if (q[k]) l[k] = q[k]; else delete l[k];
      continue;
    }
    v.push(q);
  }
  if (pl.closed) while (v.length > 1 && hyp(v[0].x - v[v.length - 1].x, v[0].y - v[v.length - 1].y) <= E.same) { const l = v.pop(); if (l.s) v[0].s = true; }
  return { v, closed: pl.closed };
}

// ---------------------------------------------------------------- ham öteleme
// Ham köşe nesneleri: {x, y, b, u?} — u: bu köşeden başlayan parçanın kaynağı bir doğruysa onun birim yönü
// (ters dönmüş ham parçaları ayıklamak için); c: köşe (bağlantı) yayının merkezi = özgün köşe. Ara kirişte ikisi de yoktur.
function rawSegs(pl, d, E) {
  const n = pl.v.length, cnt = pl.closed ? n : n - 1, out = [];
  for (let i = 0; i < cnt; i++) {
    const p = pl.v[i], q = pl.v[(i + 1) % n];
    const ch = hyp(q.x - p.x, q.y - p.y);
    const g = p.b && Math.abs(p.b) * ch * 0.5 > E.pos ? arcGeom(p.x, p.y, q.x, q.y, p.b) : null;
    if (!g) {
      const ux = (q.x - p.x) / ch, uy = (q.y - p.y) / ch, nx = -uy * d, ny = ux * d;
      out.push({ v1: { x: p.x + nx, y: p.y + ny, b: 0, u: [ux, uy] }, v2: { x: q.x + nx, y: q.y + ny, b: 0 }, o: { x: q.x, y: q.y }, col: false });
      continue;
    }
    const offs = p.b < 0 ? d : -d, R = g.r + offs;
    const u1x = (p.x - g.cx) / g.r, u1y = (p.y - g.cy) / g.r, u2x = (q.x - g.cx) / g.r, u2y = (q.y - g.cy) / g.r;
    const v1 = { x: p.x + u1x * offs, y: p.y + u1y * offs, b: 0 }, v2 = { x: q.x + u2x * offs, y: q.y + u2y * offs, b: 0 };
    const col = R < E.pos;
    if (!col) v1.b = p.b;
    out.push({ v1, v2, o: { x: q.x, y: q.y }, col, g: col ? null : { cx: g.cx, cy: g.cy, r: R } });
  }
  return out;
}
const isLineSeg = (s) => !s.v1.b;
const same = (a, b, eps) => hyp(a.x - b.x, a.y - b.y) <= eps;
/** Köşe ekle; son köşeyle aynı konumdaysa onun yerine geçer (bulge ve kaynak yönü yenilenir) */
function addV(res, v, E) {
  const last = res[res.length - 1];
  if (last && same(last, v, E.same)) {
    last.b = v.b;
    for (const k of ['u', 'c']) if (v[k]) last[k] = v[k]; else delete last[k];
    return;
  }
  const q = { x: v.x, y: v.y, b: v.b };
  if (v.u) q.u = v.u;
  if (v.c) q.c = v.c;
  res.push(q);
}
/** Merkez c etrafında sgn yönünde p'den q'ya açı (0..2π) */
function dirSweep(c, p, q, sgn) {
  const a1 = Math.atan2(p.y - c.cy, p.x - c.cx), a2 = Math.atan2(q.y - c.cy, q.x - c.cx);
  return sgn > 0 ? norm(a2 - a1) : norm(a1 - a2);
}
/** from'dan to'ya (aynı çember üzerinde) yönlü açıklık; from yay sonunu sayısal olarak geçmişse 0 */
function sweepFromTo(c, from, to, sgn, refSw) {
  let sw = dirSweep(c, from, to, sgn);
  if (sw > refSw + (TAU - refSw) / 2) sw = 0;
  return sw;
}

/** Bağlantı yayı: özgün köşe merkezli, |d| yarıçaplı; s1 sonundan s2 başına (c: merkez — OFFSETGAPTYPE 0/2'de sonradan keskin köşe/pah olur) */
function connectArc(s1, s2, ccw, res, E) {
  const c = s1.o, sp = s1.v2, ep = s2.v1;
  // yönlü açıklık (CavalierContours |Δaçı| ≤ π alır; yaylı köşelerde dönüş π'yi aşabilir ve yay merkezi köşeden kayardı)
  let sw = dirSweep({ cx: c.x, cy: c.y }, sp, ep, ccw ? 1 : -1);
  if (sw > TAU - 1e-9) sw = 0;
  addV(res, { x: sp.x, y: sp.y, b: Math.tan(sw / 4) * (ccw ? 1 : -1), c: { x: c.x, y: c.y } }, E);
  addV(res, s2.v1, E);
}

/** Noktalardan s1.o'ya (özgün köşe) en yakın olanı */
const closestTo = (pts, o) => pts.reduce((a, b) => (hyp(a.x - o.x, a.y - o.y) <= hyp(b.x - o.x, b.y - o.y) ? a : b));
const pseg = (s) => ({ arc: true, cx: s.g.cx, cy: s.g.cy, r: s.g.r, a0: Math.atan2(s.v1.y - s.g.cy, s.v1.x - s.g.cx), sw: 4 * Math.atan(s.v1.b) });

function joinLL(s1, s2, ccw, res, E) {
  if (s1.col || s2.col) return connectArc(s1, s2, ccw, res, E);
  const v1 = s1.v1, v2 = s1.v2, u1 = s2.v1, u2 = s2.v2;
  const d1x = v2.x - v1.x, d1y = v2.y - v1.y, d2x = u2.x - u1.x, d2y = u2.y - u1.y;
  const L1 = hyp(d1x, d1y), L2 = hyp(d2x, d2y);
  if (!(L1 > 0) || !(L2 > 0)) return connectArc(s1, s2, ccw, res, E);
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) <= 1e-12 * L1 * L2) {
    // paralel: aynı doğru üzerindeyse doğrudan devam, değilse (180° geri dönüş) yuvarlak bağlantı
    if (Math.abs((u1.x - v1.x) * d1y - (u1.y - v1.y) * d1x) / L1 <= E.pos) { addV(res, { x: v2.x, y: v2.y, b: 0, u: u1.u }, E); return; }
    return connectArc(s1, s2, ccw, res, E);
  }
  const wx = u1.x - v1.x, wy = u1.y - v1.y;
  const t0 = (wx * d2y - wy * d2x) / den, t1 = (wx * d1y - wy * d1x) / den;
  const e0 = E.pos / L1, e1 = E.pos / L2;
  if (t0 >= -e0 && t0 <= 1 + e0 && t1 >= -e1 && t1 <= 1 + e1) { addV(res, { x: v1.x + d1x * t0, y: v1.y + d1y * t0, b: 0, u: u1.u }, E); return; }
  // iki parça da birbirine ulaşmıyor: dışbükey köşe boşluğu → köşe yayı
  if (t0 > 1 && t1 < 0) return connectArc(s1, s2, ccw, res, E);
  // "yanlış kesişim" (kesişim parçalardan birinin dışında): CavalierContours burada parçayı uzatıp kırpar; bu, gerçek
  // sınırın parçası olabilecek ham parçayı keser. Bunun yerine iki parça tam bırakılıp kirişle bağlanır — kiriş
  // köşe dairesinin içinde kaldığından geçersiz dilim olarak atılır, geçerli parçalar diğer kesişimlerde birleşir.
  addV(res, { x: v2.x, y: v2.y, b: 0 }, E);
  addV(res, u1, E);
}

function joinLA(s1, s2, ccw, res, E) {
  const v1 = s1.v1, v2 = s1.v2, u1 = s2.v1, u2 = s2.v2;
  if (same(v1, v2, E.same)) return connectArc(s1, s2, ccw, res, E);
  const g = s2.g, sgn = u1.b > 0 ? 1 : -1, A = pseg(s2);
  const xs = lineCircle(v1.x, v1.y, v2.x, v2.y, g.cx, g.cy, g.r, E);
  if (!xs.length) return connectArc(s1, s2, ccw, res, E);
  const X = closestTo(xs, s1.o), e = E.pos / hyp(v2.x - v1.x, v2.y - v1.y);
  const trueSeg = X.t >= -e && X.t <= 1 + e;
  const trueArc = inSweep(A, X.x, X.y, E.pos / g.r);
  if (trueSeg && trueArc) {
    const sw = sweepFromTo(g, X, u2, sgn, Math.abs(A.sw));
    addV(res, { x: X.x, y: X.y, b: sgn * Math.tan(sw / 4) }, E);
  } else if (X.t > 1 && !trueArc) connectArc(s1, s2, ccw, res, E);
  else if (s1.col) connectArc(s1, s2, ccw, res, E);
  else { addV(res, { x: v2.x, y: v2.y, b: 0 }, E); addV(res, u1, E); }
}

/** Kırpılan yayın (res sonundaki başlangıç köşesi) bulge'ını X'e kadar günceller */
function trimPrevArc(s1, X, res, E) {
  const prev = res[res.length - 1];
  if (!prev || !prev.b || same(prev, s1.v2, E.same)) return;
  const sgn = s1.v1.b > 0 ? 1 : -1, g = s1.g;
  const sw = sweepFromTo(g, prev, X, sgn, dirSweep(g, prev, s1.v2, sgn));
  if (sw > 0) prev.b = sgn * Math.tan(sw / 4);
}

function joinAL(s1, s2, ccw, res, E) {
  const u1 = s2.v1, u2 = s2.v2;
  if (same(u1, u2, E.same)) return connectArc(s1, s2, ccw, res, E);
  const g = s1.g, A = pseg(s1);
  const xs = lineCircle(u1.x, u1.y, u2.x, u2.y, g.cx, g.cy, g.r, E);
  if (!xs.length) return connectArc(s1, s2, ccw, res, E);
  const X = closestTo(xs, s1.o), e = E.pos / hyp(u2.x - u1.x, u2.y - u1.y);
  const trueSeg = X.t >= -e && X.t <= 1 + e;
  const trueArc = inSweep(A, X.x, X.y, E.pos / g.r);
  if (trueSeg && trueArc) {
    trimPrevArc(s1, X, res, E);
    addV(res, { x: X.x, y: X.y, b: 0, u: u1.u }, E);
  } else connectArc(s1, s2, ccw, res, E);
}

function joinAA(s1, s2, ccw, res, E) {
  const u1 = s2.v1, u2 = s2.v2, g1 = s1.g, g2 = s2.g, A1 = pseg(s1), A2 = pseg(s2);
  const xs = circleCircle(g1.cx, g1.cy, g1.r, g2.cx, g2.cy, g2.r, E);
  if (xs === null) { // aynı çember
    if (same(s1.v2, u1, E.join)) { addV(res, u1, E); return; }
    return connectArc(s1, s2, ccw, res, E);
  }
  if (!xs.length) return connectArc(s1, s2, ccw, res, E);
  const X = closestTo(xs, s1.o);
  const in1 = inSweep(A1, X.x, X.y, E.pos / g1.r), in2 = inSweep(A2, X.x, X.y, E.pos / g2.r);
  if (in1 && in2) {
    trimPrevArc(s1, X, res, E);
    const sgn = u1.b > 0 ? 1 : -1;
    const sw = sweepFromTo(g2, X, u2, sgn, Math.abs(A2.sw));
    addV(res, { x: X.x, y: X.y, b: sgn * Math.tan(sw / 4) }, E);
  } else connectArc(s1, s2, ccw, res, E);
}

/**
 * Neredeyse teğet köşe (yuvarlanmış bulge/koordinatlar: kırılma ~1e-7..1e-3 rad): iki ham parçanın uçları özgün köşe
 * merkezli |d| yarıçaplı daire üzerinde birbirine çok yakındır; aradaki kesişim/köşe yayı hesabı toleranslarla aynı
 * büyüklükte kalıp kötü koşullu olur (boş sonuç, geri adım, kırıntı parça). Uçlar açıortaydaki tek noktada (P, köşeye
 * tam |d| uzakta) birleştirilir. Kırılma θ ≤ √(2·E.dist/|d|) seçilir: P'nin gerçek ötelemeden sapması |d|·θ²/8 ≤ E.dist/4.
 * Döner: birleştirildiyse true.
 */
function joinNearTangent(s1, s2, res, E) {
  if (s1.col || s2.col) return false;
  if (isLineSeg(s1) && isLineSeg(s2)) return false; // iki doğru: kesişim iyi koşullu (joinLL)
  const o = s1.o, ax = s1.v2.x - o.x, ay = s1.v2.y - o.y, bx = s2.v1.x - o.x, by = s2.v1.y - o.y;
  const ad = hyp(ax, ay);
  if (!(ad > 0)) return false;
  const th = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
  if (!(th <= Math.min(1e-3, Math.sqrt((2 * E.dist) / ad)))) return false;
  const mx = ax + bx, my = ay + by, m = hyp(mx, my);
  if (!(m > 0)) return false;
  const P = { x: o.x + (mx / m) * ad, y: o.y + (my / m) * ad };
  const gap = hyp(s1.v2.x - s2.v1.x, s1.v2.y - s2.v1.y), prev = res[res.length - 1];
  // iki parça da boşluğa göre uzun olmalı; yaylarda P'nin çemberden sapması ((gap/2)²/2R) toleransın altında kalmalı
  if (!prev || hyp(prev.x - s1.v2.x, prev.y - s1.v2.y) <= 4 * gap || hyp(s2.v2.x - s2.v1.x, s2.v2.y - s2.v1.y) <= 4 * gap) return false;
  for (const s of [s1, s2]) if (!isLineSeg(s) && gap * gap > 2 * s.g.r * E.dist) return false;
  if (!isLineSeg(s1)) trimPrevArc(s1, P, res, E);
  if (isLineSeg(s2)) { addV(res, { x: P.x, y: P.y, b: 0, u: s2.v1.u }, E); return true; }
  const sgn = s2.v1.b > 0 ? 1 : -1;
  const sw = sweepFromTo(s2.g, P, s2.v2, sgn, Math.abs(pseg(s2).sw));
  addV(res, { x: P.x, y: P.y, b: sgn * Math.tan(sw / 4) }, E);
  return true;
}

function joinSegs(s1, s2, ccw, res, E) {
  // teğet sürekli (ya da aynı noktada buluşan) parçalar: kesişim aramadan devam
  if (!s1.col && !s2.col && same(s1.v2, s2.v1, E.same)) { addV(res, s2.v1, E); return; }
  if (joinNearTangent(s1, s2, res, E)) return;
  const l1 = isLineSeg(s1), l2 = isLineSeg(s2);
  if (l1 && l2) joinLL(s1, s2, ccw, res, E);
  else if (l1) joinLA(s1, s2, ccw, res, E);
  else if (l2) joinAL(s1, s2, ccw, res, E);
  else joinAA(s1, s2, ccw, res, E);
}

/** Ham öteleme polyline'ı (kendini kesebilir); CavalierContours createRawOffsetPline adımına karşılık gelir */
function rawOffset(pl, d, E) {
  const segs = rawSegs(pl, d, E);
  if (!segs.length) return { v: [], closed: pl.closed };
  const ccw = d < 0;
  const res = [];
  addV(res, segs[0].v1, E);
  for (let i = 1; i < segs.length; i++) joinSegs(segs[i - 1], segs[i], ccw, res, E);
  if (pl.closed && res.length > 1) {
    // (n−1, 0) birleşimi ayrı bir dizide yapılır; sonra ilk köşe yeni konumuna taşınır
    const part = [{ ...res[res.length - 1] }];
    joinSegs(segs[segs.length - 1], segs[0], ccw, part, E);
    res[res.length - 1] = part[0];
    for (let k = 1; k < part.length; k++) res.push(part[k]);
    const nf = res.pop();
    if (!res[0].b) { res[0].x = nf.x; res[0].y = nf.y; }
    else if (res.length > 1) {
      const g = arcGeom(res[0].x, res[0].y, res[1].x, res[1].y, res[0].b);
      if (g) {
        const sgn = res[0].b > 0 ? 1 : -1;
        const sw = sweepFromTo({ cx: g.cx, cy: g.cy }, nf, res[1], sgn, Math.abs(g.sw));
        res[0].b = sw > 0 ? sgn * Math.tan(sw / 4) : 0;
      }
      res[0].x = nf.x; res[0].y = nf.y;
    }
    if (res.length > 1 && same(res[0], res[1], E.same)) res.shift();
  } else if (!pl.closed) addV(res, segs[segs.length - 1].v2, E);
  if (res.length < 2) return { v: [], closed: pl.closed };
  return cleanPline({ v: res, closed: pl.closed }, E);
}

// ---------------------------------------------------------------- dilimleme ve dikiş
function selfX(segs, closed, ix, E, cb) {
  const n = segs.length;
  for (let i = 0; i < n; i++) {
    const b = segs[i].box;
    queryIndex(ix, b[0] - E.pos, b[1] - E.pos, b[2] + E.pos, b[3] + E.pos, (j) => {
      if (j <= i) return;
      const pts = intersectSegs(segs[i], segs[j], E);
      if (!pts.length) return;
      const shared = [];
      if (j === i + 1) shared.push([segs[i].x1, segs[i].y1]);
      if (closed && i === 0 && j === n - 1) shared.push([segs[i].x0, segs[i].y0]);
      for (const p of pts) {
        if (shared.some(([x, y]) => hyp(p.x - x, p.y - y) <= E.join)) continue;
        cb(i, p.ta, j, p.tb, p);
      }
    });
  }
}

/**
 * Uzaklık düzey eğrileri: özgün polyline'a uzaklığın |d|'ye eşit olabildiği tüm eğriler — her parçanın iki yandaki
 * kırpılmamış ötelemesi ve her köşenin normal konisindeki |d| yarıçaplı yay. Ham öteleme bunlarla kesiştiği noktalarda
 * dilimlenirse her dilim boyunca uzaklık − |d| işaret değiştirmez; örnek noktalarla doğrulama kesinleşir.
 * (CavalierContours'taki ters yön ham ötelemesi ve uç daireleri bu kümenin alt kümesidir.)
 */
function levelCurves(pl, oSegs, ad, E) {
  const out = [];
  for (const s of oSegs) {
    if (!s.arc) {
      const dx = s.x1 - s.x0, dy = s.y1 - s.y0, L = hyp(dx, dy);
      if (!(L > 0)) continue;
      for (const k of [ad, -ad]) {
        const nx = (-dy / L) * k, ny = (dx / L) * k;
        const c = { x0: s.x0 + nx, y0: s.y0 + ny, x1: s.x1 + nx, y1: s.y1 + ny, arc: false };
        c.box = segBox(c); out.push(c);
      }
      continue;
    }
    for (const R of [s.r + ad, s.r - ad]) {
      if (!(R > E.pos)) continue;
      const a1 = s.a0 + s.sw;
      const c = { arc: true, cx: s.cx, cy: s.cy, r: R, a0: s.a0, sw: s.sw, x0: s.cx + R * Math.cos(s.a0), y0: s.cy + R * Math.sin(s.a0), x1: s.cx + R * Math.cos(a1), y1: s.cy + R * Math.sin(a1) };
      c.box = segBox(c); out.push(c);
    }
  }
  // köşe daireleri yalnız köşenin normal konisinde (iki komşu parçanın normalleri arasında) gerekir: koni dışındaki
  // daire noktasına komşu parçalardan biri daha yakındır, uzaklık < |d| olur ve sınırda yer alamaz
  const n = pl.v.length, cnt = oSegs.length, PAD = 1e-6;
  const nAng = (t, left) => (left ? Math.atan2(t[0], -t[1]) : Math.atan2(-t[0], t[1]));
  const sector = (V, a0, sw) => {
    const sg = sw >= 0 ? 1 : -1, b0 = a0 - sg * PAD, w = sw + sg * 2 * PAD, a1 = b0 + w;
    const c = { arc: true, cx: V.x, cy: V.y, r: ad, a0: b0, sw: w, x0: V.x + ad * Math.cos(b0), y0: V.y + ad * Math.sin(b0), x1: V.x + ad * Math.cos(a1), y1: V.y + ad * Math.sin(a1) };
    c.box = segBox(c); out.push(c);
  };
  for (let i = 0; i < n; i++) {
    const V = pl.v[i];
    const inS = i > 0 ? oSegs[i - 1] : pl.closed ? oSegs[cnt - 1] : null;
    const outS = i < cnt ? oSegs[i] : null;
    if (!inS && !outS) continue;
    if (!inS) { sector(V, nAng(tangentAt(outS, 0), true), Math.PI); continue; } // açık başlangıç: arkadaki yarım düzlem
    if (!outS) { sector(V, nAng(tangentAt(inS, 1), false), Math.PI); continue; } // açık bitiş: öndeki yarım düzlem
    const t1 = tangentAt(inS, 1), t2 = tangentAt(outS, 0);
    const th = Math.atan2(t1[0] * t2[1] - t1[1] * t2[0], t1[0] * t2[0] + t1[1] * t2[1]);
    if (Math.abs(th) < 1e-9) continue; // teğet sürekli köşe
    sector(V, nAng(t1, th < 0), th);
  }
  return out;
}

/** Dilim: ham ötelemenin A→B arası (A, B: {k, t, x, y}); köşe yayı parçaları c işaretini korur */
function sliceBetween(segs, rv, A, B) {
  const n = segs.length, out = [];
  const V = (x, y, k, ta, tb, s) => {
    const sg = segs[k], q = { x, y, b: sg.arc ? Math.tan((sg.sw * (tb - ta)) / 4) : 0 };
    if (s) q.s = true;
    if (rv[k].c && sg.arc) q.c = rv[k].c;
    return q;
  };
  if (A.k === B.k && B.t > A.t) {
    out.push(V(A.x, A.y, A.k, A.t, B.t, true), { x: B.x, y: B.y, b: 0, s: true });
    return out;
  }
  out.push(V(A.x, A.y, A.k, A.t, 1, true));
  for (let m = (A.k + 1) % n; m !== B.k; m = (m + 1) % n) out.push(V(rv[m].x, rv[m].y, m, 0, 1, false));
  if (B.t > 0) out.push(V(rv[B.k].x, rv[B.k].y, B.k, 0, B.t, false));
  out.push({ x: B.x, y: B.y, b: 0, s: true });
  return out;
}

/** Noktanın parçalara en kısa uzaklığı (lim'den büyükse lim'den büyük bir değer); R-ağacında en yakın-önce arama */
function minDistTo(segs, ix, x, y, lim) {
  if (!ix) return Infinity;
  let best = lim;
  const bd = (b) => hyp(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3]));
  const visit = (nd) => {
    if (nd.kids) {
      const ks = nd.kids.map((k) => [bd(k.box), k]).filter((k) => k[0] < best).sort((a, b) => a[0] - b[0]);
      for (const [dd, k] of ks) if (dd < best) visit(k);
      return;
    }
    for (const i of nd.items) if (bd(ix.boxes[i]) < best) { const d = nearestOnSeg(segs[i], x, y).d; if (d < best) best = d; }
  };
  if (bd(ix.root.box) < best) visit(ix.root);
  return best === lim ? lim * 2 + 1 : best;
}

/**
 * Dilim geçerli mi: yuvarlak birleşimli ham ötelemede geçerli her nokta özgün polyline'a TAM |d| uzaktadır.
 * |d|'den yakın (iç döngü) ya da uzak (taşan uzantı) örnek noktası olan ya da özgünü kesen dilim atılır.
 */
function sliceValid(v, oSegs, oIx, ad, E) {
  const lim = ad * 1.01 + E.dist * 2;
  const bad = (x, y) => Math.abs(minDistTo(oSegs, oIx, x, y, lim) - ad) > E.dist;
  for (let i = 0; i + 1 < v.length; i++) {
    const s = mkSeg(v[i], v[i + 1], E);
    if (i > 0 && bad(v[i].x, v[i].y)) return false;
    for (const t of [0.25, 0.5, 0.75]) { const p = pointAt(s, t); if (bad(p[0], p[1])) return false; }
    let hit = false;
    queryIndex(oIx, s.box[0], s.box[1], s.box[2], s.box[3], (j) => { if (!hit && intersectSegs(s, oSegs[j], E).length) hit = true; });
    if (hit) return false;
  }
  return true;
}

function stitch(slices, closed, n, E) {
  const m = slices.length, used = new Array(m).fill(false), out = [];
  const ix = buildIndex(slices.map((s) => { const p = s.v[0]; return [p.x - E.join, p.y - E.join, p.x + E.join, p.y + E.join]; }));
  const gOf = (sp) => sp.k + sp.t;
  const fwd = (from, to) => { const d = gOf(to) - gOf(from); return closed ? ((d % n) + n) % n : d >= -1e-12 ? d : d + 2 * n; };
  for (let i = 0; i < m; i++) {
    if (used[i]) continue;
    used[i] = true;
    const cur = slices[i].v.map((p) => ({ ...p }));
    let end = slices[i].B, isClosed = false;
    for (let guard = 0; guard <= m; guard++) {
      const last = cur[cur.length - 1];
      if (closed && cur.length > 2 && same(last, cur[0], E.join)) { isClosed = true; break; }
      let best = -1, bd = Infinity;
      queryIndex(ix, last.x, last.y, last.x, last.y, (j) => {
        if (used[j] || !same(slices[j].v[0], last, E.join)) return;
        const f = fwd(end, slices[j].A);
        if (f < bd) { bd = f; best = j; }
      });
      if (best < 0) break;
      used[best] = true;
      const nv = slices[best].v;
      cur[cur.length - 1] = { ...nv[0], s: true };
      for (let k = 1; k < nv.length; k++) cur.push({ ...nv[k] });
      end = slices[best].B;
    }
    if (isClosed) cur.pop();
    out.push({ v: cur, closed: isClosed });
  }
  return out;
}

/** Dilim noktalarında (s işaretli) aynı doğru/çember üzerindeki ardışık parçaları birleştirir, tekrarları atar */
function finalize(pl, E) {
  let { v } = cleanPline(pl, E);
  const closed = pl.closed;
  const segAt = (i) => mkSeg(v[i], v[(i + 1) % v.length], E);
  let changed = true;
  while (changed && v.length > 2) {
    changed = false;
    for (let i = closed ? 0 : 1; i < (closed ? v.length : v.length - 1); i++) {
      if (!v[i].s || v.length <= 2) continue;
      const ip = (i - 1 + v.length) % v.length;
      const a = segAt(ip), b = segAt(i);
      let nb = null;
      if (!a.arc && !b.arc) {
        const ax = a.x1 - a.x0, ay = a.y1 - a.y0, bx = b.x1 - b.x0, by = b.y1 - b.y0, La = hyp(ax, ay), Lb = hyp(bx, by);
        if (La > 0 && Lb > 0 && Math.abs(ax * by - ay * bx) <= E.pos * Math.max(La, Lb) && ax * bx + ay * by > 0) nb = 0;
      } else if (a.arc && b.arc && Math.sign(a.sw) === Math.sign(b.sw) && hyp(a.cx - b.cx, a.cy - b.cy) <= E.same && Math.abs(a.r - b.r) <= E.same) {
        const sw = a.sw + b.sw;
        if (Math.abs(sw) < TAU - 1e-6) nb = Math.tan(sw / 4);
      }
      if (nb === null && (a.arc || b.arc)) {
        // neredeyse teğet köşede düzey eğrisinin yayı başında/sonunda kestiği kırıntı parça: kısa parçanın merkezi kötü
        // koşullu (ya da sehimi tolerans altında, doğru sayılmış) — birleşik yay bölme noktasından ve iki parçanın
        // ortasından E.same içinde geçiyorsa birleştir
        const sw = 4 * Math.atan(v[ip].b) + 4 * Math.atan(v[i].b), q = v[(i + 1) % v.length];
        const g = Math.abs(sw) < TAU - 1e-6 && sw ? arcGeom(v[ip].x, v[ip].y, q.x, q.y, Math.tan(sw / 4)) : null;
        if (g) {
          const m = mkSeg({ x: v[ip].x, y: v[ip].y, b: Math.tan(sw / 4) }, q, E);
          const on = (x, y) => m.arc && Math.abs(hyp(x - g.cx, y - g.cy) - g.r) <= E.same && inSweep(m, x, y, E.same / g.r);
          const ma = pointAt(a, 0.5), mb = pointAt(b, 0.5);
          if (on(v[i].x, v[i].y) && on(ma[0], ma[1]) && on(mb[0], mb[1])) nb = Math.tan(sw / 4);
        }
      }
      if (nb === null) continue;
      v[ip].b = nb;
      if (!(v[i].c && v[ip].c)) delete v[ip].c;
      v.splice(i, 1);
      changed = true;
      break;
    }
  }
  return { v, closed };
}

// ---------------------------------------------------------------- OFFSETGAPTYPE 0/2: köşe yaylarını keskin köşe / pah yap
/** p'den q'ya (p.b bulge'lı) parçanın taşıyıcısı: doğru ya da çember */
function carrier(p, q) {
  const g = p.b ? arcGeom(p.x, p.y, q.x, q.y, p.b) : null;
  return g ? { line: false, p, q, cx: g.cx, cy: g.cy, r: g.r, sgn: p.b > 0 ? 1 : -1 } : { line: true, p, q };
}
/** Sonsuz doğru (P + u·T) ile taşıyıcının kesişimleri */
function lineCarrierX(P, T, C, E) {
  if (!C.line) return lineCircle(P.x, P.y, P.x + T[0], P.y + T[1], C.cx, C.cy, C.r, E);
  const dx = C.q.x - C.p.x, dy = C.q.y - C.p.y, den = T[0] * dy - T[1] * dx;
  if (Math.abs(den) <= 1e-12 * hyp(dx, dy) * hyp(T[0], T[1])) return [];
  const u = ((C.p.x - P.x) * dy - (C.p.y - P.y) * dx) / den;
  return [{ x: P.x + T[0] * u, y: P.y + T[1] * u }];
}
function carrierX(A, B, E) {
  if (A.line) return lineCarrierX(A.p, [A.q.x - A.p.x, A.q.y - A.p.y], B, E);
  if (B.line) return lineCarrierX(B.p, [B.q.x - B.p.x, B.q.y - B.p.y], A, E);
  return circleCircle(A.cx, A.cy, A.r, B.cx, B.cy, B.r, E) || [];
}
/** A parçasının sonu (A.q) ileriye X'e uzatılabiliyor mu → A.p'nin yeni bulge'ı */
function extFwd(A, X, E) {
  if (A.line) {
    const dx = A.q.x - A.p.x, dy = A.q.y - A.p.y, L2 = dx * dx + dy * dy;
    return L2 > 0 && ((X.x - A.p.x) * dx + (X.y - A.p.y) * dy) / L2 >= 1 - E.pos / Math.sqrt(L2) ? { b: 0 } : null;
  }
  const ext = dirSweep(A, A.q, X, A.sgn);
  if (ext > MAX_EXT && ext < TAU - E.pos / A.r) return null;
  const sw = dirSweep(A, A.p, X, A.sgn);
  return sw > 0 && sw < TAU - 1e-6 ? { b: A.sgn * Math.tan(sw / 4) } : null;
}
/** B parçasının başı (B.p) geriye X'e uzatılabiliyor mu → X köşesinin bulge'ı */
function extBack(B, X, E) {
  if (B.line) {
    const dx = B.q.x - B.p.x, dy = B.q.y - B.p.y, L2 = dx * dx + dy * dy;
    return L2 > 0 && ((X.x - B.p.x) * dx + (X.y - B.p.y) * dy) / L2 <= E.pos / Math.sqrt(L2) ? { b: 0 } : null;
  }
  const ext = dirSweep(B, X, B.p, B.sgn);
  if (ext > MAX_EXT && ext < TAU - E.pos / B.r) return null;
  const sw = dirSweep(B, X, B.q, B.sgn);
  return sw > 0 && sw < TAU - 1e-6 ? { b: B.sgn * Math.tan(sw / 4) } : null;
}
function pickExt(cands, ref, A, B, E) {
  let best = null;
  for (const X of cands) {
    const fa = A ? extFwd(A, X, E) : true; if (!fa) continue;
    const fb = B ? extBack(B, X, E) : true; if (!fb) continue;
    const dd = hyp(X.x - ref.x, X.y - ref.y);
    if (!best || dd < best.dd) best = { X, fa, fb, dd };
  }
  return best;
}
/** İki doğru parçası aynı doğru üzerinde ve aynı yönde mi */
function collinearSameDir(A, B, E) {
  if (!A.line || !B.line) return false;
  const ax = A.q.x - A.p.x, ay = A.q.y - A.p.y, bx = B.q.x - B.p.x, by = B.q.y - B.p.y, La = hyp(ax, ay), Lb = hyp(bx, by);
  if (!(La > 0) || !(Lb > 0) || ax * bx + ay * by <= 0) return false;
  return Math.abs(ax * (B.p.y - A.p.y) - ay * (B.p.x - A.p.x)) / La <= E.join && Math.abs(ax * by - ay * bx) / (La * Lb) <= 1e-9;
}

/**
 * Yuvarlak birleşimli sonuçta köşe (bağlantı) yaylarını OFFSETGAPTYPE'a göre değiştirir. Ardışık bağlantı yayı
 * parçaları (c işaretli; dilimlenmiş yaylar sivri uçta buluşabilir) bir "koşu" oluşturur; koşunun önündeki A ve
 * arkasındaki B gerçek parçalardır.
 * 0 → A ileriye, B geriye kendi doğrultusunda/çemberinde uzatılıp kesiştirilir (keskin köşe; AutoCAD varsayılanı).
 *     A ve B aynı doğru üzerindeyse koşu düz doğruyla kapanır. Kesişim yoksa ya da yay π/2'den fazla uzaması
 *     gerekiyorsa yay kalır (ör. 180° geri dönüş).
 * 2 → tek yaylı koşuda yayın orta noktasındaki teğet doğruyla pah (köşeye uzaklığı tam |d|); çok parçalı koşuda yay kalır.
 */
function applyGap(pl, gap, E, chk) {
  if (gap === GAP.ARC) return pl;
  // yeni (uzatma/pah) parçalar özgüne |d|'den yaklaşmamalı ve onu kesmemeli; aksi hâlde o köşede yay kalır
  const piece = (P, Q, C) => [{ x: P.x, y: P.y, b: C && !C.line ? C.sgn * Math.tan(dirSweep(C, P, Q, C.sgn) / 4) : 0 }, { x: Q.x, y: Q.y, b: 0 }];
  // parça uzaklık düzey eğrileriyle kesildiği noktalarda bölünür; her alt parçanın ortası |d|'den yakın olmamalı
  const clear = (...ps) => ps.every(([p, q]) => {
    if (same(p, q, E.same)) return true;
    const s = mkSeg(p, q, E), ts = [0, 1];
    queryIndex(chk.cIx, s.box[0] - E.pos, s.box[1] - E.pos, s.box[2] + E.pos, s.box[3] + E.pos, (j) => { for (const x of intersectSegs(s, chk.curves[j], E, [], true)) ts.push(x.ta); });
    ts.sort((a, b) => a - b);
    for (let k = 0; k + 1 < ts.length; k++) {
      if (ts[k + 1] - ts[k] <= 1e-9) continue;
      const m = pointAt(s, (ts[k] + ts[k + 1]) / 2);
      if (minDistTo(chk.oSegs, chk.oIx, m[0], m[1], chk.ad * 1.01 + E.dist * 2) < chk.ad - E.dist) return false;
    }
    let hit = false;
    queryIndex(chk.oIx, s.box[0], s.box[1], s.box[2], s.box[3], (j) => { if (!hit && intersectSegs(s, chk.oSegs[j], E).length) hit = true; });
    return !hit;
  });
  let v = pl.v;
  const closed = pl.closed;
  if (closed) { // hiçbir koşu dizinin sonundan başına taşmasın
    const k = v.findIndex((p) => !p.c);
    if (k < 0) return pl;
    if (k > 0) v = v.slice(k).concat(v.slice(0, k));
  }
  const n = v.length, segCount = closed ? n : n - 1;
  const runs = [];
  for (let i = 1; i < segCount; i++) {
    if (!v[i].c || v[i - 1].c) continue;
    let j = i;
    while (j < segCount && v[j].c) j++;
    if (!closed && j >= segCount) continue; // açık sonun ucunda: B yok
    runs.push([i, j]);
  }
  if (!runs.length) return pl;
  // yeni parçalar sonucun diğer parçalarını kesmemeli (komşu köşelerin uzantıları üst üste binerse yay kalır)
  const rs = [];
  for (let k = 0; k < segCount; k++) rs.push(mkSeg(v[k], v[(k + 1) % n], E));
  const rIx = buildIndex(rs.map((s) => s.box)), removed = new Set();
  // uygulanmış yeni parçalar için basit ızgara
  const G = Math.max(chk.ad * 2, E.S / 4096), grid = new Map(), big = [];
  const cellsOf = (b, f) => {
    const x0 = Math.floor(b[0] / G), x1 = Math.floor(b[2] / G), y0 = Math.floor(b[1] / G), y1 = Math.floor(b[3] / G);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 256) return false;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) f(x + ',' + y);
    return true;
  };
  const addApplied = (sg) => { if (!cellsOf(sg.box, (k) => { const a = grid.get(k); if (a) a.push(sg); else grid.set(k, [sg]); })) big.push(sg); };
  const hitApplied = (sg) => {
    const b = sg.box, cand = new Set(big);
    if (!cellsOf([b[0] - E.pos, b[1] - E.pos, b[2] + E.pos, b[3] + E.pos], (k) => { for (const a of grid.get(k) || []) cand.add(a); })) for (const a of grid.values()) for (const x of a) cand.add(x);
    for (const a of cand) if (a.box[0] <= b[2] + E.pos && a.box[2] >= b[0] - E.pos && a.box[1] <= b[3] + E.pos && a.box[3] >= b[1] - E.pos && intersectSegs(sg, a, E).length) return true;
    return false;
  };
  const noCross = (excl, ps) => ps.every(([p, q]) => {
    if (same(p, q, E.same)) return true;
    const s = mkSeg(p, q, E);
    let hit = false;
    queryIndex(rIx, s.box[0] - E.pos, s.box[1] - E.pos, s.box[2] + E.pos, s.box[3] + E.pos, (k) => {
      if (!hit && !excl.has(k) && !removed.has(k) && intersectSegs(s, rs[k], E).length) hit = true;
    });
    return !hit && !hitApplied(s);
  });
  const accept = (i0, j0, ps) => {
    const excl = new Set([i0 - 1, j0 % n]);
    for (let k = i0; k < j0; k++) excl.add(k);
    if (!clear(...ps) || !noCross(excl, ps)) return false;
    for (let k = i0; k < j0; k++) removed.add(k);
    for (const [p, q] of ps) if (!same(p, q, E.same)) addApplied(mkSeg(p, q, E));
    return true;
  };
  let off = 0; // dizinin başından köşe silinince (yalnız ilk işlenen, sona sarılan koşuda) önceki koşular kayar
  for (let r = runs.length - 1; r >= 0; r--) {
    const [i0, j0] = runs[r];
    const i = i0 - off, j = j0 - off, m = v.length, jj = j % m;
    const A = carrier(v[i - 1], v[i]), B = carrier(v[jj], v[(jj + 1) % m]);
    const ref = { x: (v[i].x + v[jj].x) / 2, y: (v[i].y + v[jj].y) / 2 };
    if (gap === GAP.EXTEND) {
      if (collinearSameDir(A, B, E)) { // koşu düz doğruyla kapanır; B'nin başı da artık ara köşe
        if (!accept(i0, j0, [piece(A.q, B.p, null)])) continue;
        if (jj === 0) { v.splice(i); v.shift(); off = 1; } else v.splice(i, j - i + 1);
        continue;
      }
      const best = pickExt(carrierX(A, B, E), ref, A, B, E);
      if (!best || !accept(i0, j0, [piece(A.q, best.X, A), piece(best.X, B.p, B)])) continue;
      v[i - 1].b = best.fa.b;
      v[jj] = { x: best.X.x, y: best.X.y, b: best.fb.b };
      v.splice(i, j - i);
    } else {
      if (j - i !== 1) continue;
      const c = v[i].c, R = hyp(v[i].x - c.x, v[i].y - c.y), sw = 4 * Math.atan(v[i].b);
      const am = Math.atan2(v[i].y - c.y, v[i].x - c.x) + sw / 2, T = [-Math.sin(am), Math.cos(am)];
      const M = { x: c.x + R * Math.cos(am), y: c.y + R * Math.sin(am) };
      const P1 = pickExt(lineCarrierX(M, T, A, E), v[i], A, null, E);
      const P2 = pickExt(lineCarrierX(M, T, B, E), v[jj], null, B, E);
      if (!P1 || !P2 || !accept(i0, j0, [piece(A.q, P1.X, A), piece(P1.X, P2.X, null), piece(P2.X, B.p, B)])) continue;
      v[i - 1].b = P1.fa.b;
      v[i] = { x: P1.X.x, y: P1.X.y, b: 0 };
      v[jj] = { x: P2.X.x, y: P2.X.y, b: P2.fb.b };
    }
  }
  return cleanPline({ v, closed }, E);
}

function plLength(pl, E) {
  let L = 0;
  for (const s of segsOf(pl, E)) L += s.arc ? s.r * Math.abs(s.sw) : hyp(s.x1 - s.x0, s.y1 - s.y0);
  return L;
}

/**
 * Polyline paralel ötelemesi.
 * @param {{v:{x:number,y:number,b?:number}[], closed:boolean}} pl0
 * @param {number} d işaretli mesafe (> 0: sol taraf)
 * @param {{gapType?:0|1|2}} [opts]
 * @returns {{v:{x:number,y:number,b:number}[], closed:boolean}[]} sonuç polyline'ları (boş: öteleme yok)
 */
export function offsetPline(pl0, d, opts = {}) {
  const gap = opts.gapType === 1 || opts.gapType === 2 ? opts.gapType : 0;
  if (!pl0 || !pl0.v || pl0.v.length < 2 || !Number.isFinite(d) || d === 0) return [];
  const ox = pl0.v[0].x, oy = pl0.v[0].y; // yerel orijin (büyük koordinatlarda duyarlılık)
  const loc = { v: pl0.v.map((p) => ({ x: p.x - ox, y: p.y - oy, b: Number.isFinite(p.b) ? p.b : 0 })), closed: !!pl0.closed };
  const E = tolFor(loc.v, d);
  const pl = cleanPline(loc, E);
  if (pl.v.length < 2 || (pl.closed && pl.v.length === 2 && !pl.v[0].b && !pl.v[1].b)) return [];
  if (Math.abs(d) <= E.S * 1e-9) return [];
  const ad = Math.abs(d);
  const oSegs = segsOf(pl, E), oIx = buildIndex(oSegs.map((s) => s.box));

  const raw = rawOffset(pl, d, E);
  if (raw.v.length < 2) return [];
  const rSegs = segsOf(raw, E), n = rSegs.length, rIx = buildIndex(rSegs.map((s) => s.box));
  // kaynağına göre ters yönde ilerleyen ham doğru parçaları (CavalierContours'un "yanlış kesişim" uzantıları)
  const rev = rSegs.map((s, k) => {
    const u = raw.v[k].u;
    if (!u || s.arc) return false;
    const dx = s.x1 - s.x0, dy = s.y1 - s.y0, L = hyp(dx, dy);
    return L > E.same && (dx * u[0] + dy * u[1]) / L < 0;
  });

  // dilim noktaları
  const splits = [];
  const addSplit = (k, t, x, y) => {
    const s = rSegs[k], L = s.arc ? s.r * Math.abs(s.sw) : hyp(s.x1 - s.x0, s.y1 - s.y0);
    const tt = L > 0 ? E.same / L : 1;
    if (t <= tt) t = 0;
    else if (t >= 1 - tt) { t = 0; k += 1; if (k >= n) { if (raw.closed) k = 0; else return; } }
    if (!raw.closed && k === 0 && t === 0) return;
    const p = t === 0 ? { x: raw.v[k].x, y: raw.v[k].y } : { x, y };
    splits.push({ k, t, x: p.x, y: p.y });
  };
  // kendi kesişimleri (dikişte iki dalın aynı noktada buluşması için) ve uzaklık düzey eğrileriyle kesişimler
  selfX(rSegs, raw.closed, rIx, E, (i, ti, j, tj, p) => { addSplit(i, ti, p.x, p.y); addSplit(j, tj, p.x, p.y); });
  const curves = levelCurves(pl, oSegs, ad, E), cIx = buildIndex(curves.map((c) => c.box));
  rSegs.forEach((s, i) => queryIndex(cIx, s.box[0] - E.pos, s.box[1] - E.pos, s.box[2] + E.pos, s.box[3] + E.pos, (j) => {
    for (const p of intersectSegs(s, curves[j], E, [], true)) addSplit(i, p.ta, p.x, p.y);
  }));
  splits.sort((a, b) => a.k - b.k || a.t - b.t);
  const sp = [];
  for (const s of splits) { const l = sp[sp.length - 1]; if (l && l.k === s.k && (s.t - l.t <= 1e-12 || same(l, s, E.same))) continue; sp.push(s); }

  // dilimler
  const slices = [];
  const coversRev = (A, B) => {
    if (A.k === B.k && B.t > A.t) return rev[A.k];
    if (rev[A.k]) return true;
    for (let m = (A.k + 1) % n; m !== B.k; m = (m + 1) % n) if (rev[m]) return true;
    return B.t > 0 && rev[B.k];
  };
  const pushSlice = (A, B) => {
    if (coversRev(A, B)) return;
    const v = sliceBetween(rSegs, raw.v, A, B);
    if (sliceValid(v, oSegs, oIx, ad, E)) slices.push({ v, A, B });
  };
  let results;
  if (!sp.length) {
    // ham öteleme kendini kesmiyor: tamamı ya geçerli ya geçersiz
    const v = raw.v.map((p) => ({ ...p }));
    const test = raw.closed ? [...v, { ...v[0], b: 0 }] : v;
    results = !rev.some(Boolean) && sliceValid(test, oSegs, oIx, ad, E) ? [{ v, closed: raw.closed }] : [];
  } else {
    if (raw.closed) for (let i = 0; i < sp.length; i++) pushSlice(sp[i], sp[(i + 1) % sp.length]);
    else {
      const bounds = [{ k: 0, t: 0, x: raw.v[0].x, y: raw.v[0].y }, ...sp, { k: n - 1, t: 1, x: raw.v[n].x, y: raw.v[n].y }];
      for (let i = 0; i + 1 < bounds.length; i++) pushSlice(bounds[i], bounds[i + 1]);
    }
    results = stitch(slices, raw.closed, n, E);
  }
  const fin = [];
  for (const r of results) {
    if (pl.closed && !r.closed) continue; // kapalı girdinin geçerli ötelemesi her zaman kapalı halkadır
    const f = applyGap(finalize(r, E), gap, E, { oSegs, oIx, ad, curves, cIx });
    if (f.v.length < 2) continue;
    if (f.closed && f.v.length === 2 && !f.v[0].b && !f.v[1].b) continue;
    if (plLength(f, E) <= E.join * 10) continue;
    fin.push(f);
  }
  // başka bir sonucun üzerine tümüyle binen açık parçalar (keskin köşe uzantılarının çakışık kopyaları) atılır
  const fSegs = fin.map((f) => segsOf(f, E));
  const covered = (i) => fin[i].closed ? false : fSegs[i].every((s) => [0, 0.5, 1].every((t) => {
    const p = pointAt(s, t);
    return fin.some((g, j) => j !== i && !dropped.has(j) && fSegs[j].some((q) => nearestOnSeg(q, p[0], p[1]).d <= E.join));
  }));
  const dropped = new Set();
  for (let i = 0; i < fin.length; i++) if (covered(i)) dropped.add(i);
  const out = [];
  for (let i = 0; i < fin.length; i++) {
    if (dropped.has(i)) continue;
    const f = fin[i];
    out.push({ v: f.v.map((p) => ({ x: p.x + ox, y: p.y + oy, b: Math.abs(p.b) < 1e-14 ? 0 : p.b })), closed: f.closed });
  }
  return out;
}

// ---------------------------------------------------------------- taraf, uzaklık, varlık arayüzü
/**
 * Noktanın polyline'a en kısa uzaklığı ve tarafı (+1: sol, −1: sağ). Köşede en yakınsa iki komşu parçanın
 * normallerinin toplamı (açıortay) kullanılır — kapalı basit polyline'da içte/dışta ayrımıyla aynı sonucu verir.
 */
export function plineSide(pl0, x, y) {
  if (!pl0?.v?.length) return { dist: Infinity, side: 1 };
  const ox = pl0.v[0].x, oy = pl0.v[0].y;
  const loc = { v: pl0.v.map((p) => ({ x: p.x - ox, y: p.y - oy, b: p.b || 0 })), closed: !!pl0.closed };
  const E = tolFor(loc.v, 0);
  const pl = cleanPline(loc, E);
  const px = x - ox, py = y - oy;
  if (pl.v.length < 2) return { dist: hyp(px - (pl.v[0]?.x || 0), py - (pl.v[0]?.y || 0)), side: 1 };
  const segs = segsOf(pl, E), n = segs.length;
  let bi = 0, best = null;
  segs.forEach((s, i) => { const r = nearestOnSeg(s, px, py); if (!best || r.d < best.d - E.same) { best = r; bi = i; } });
  const lnorm = (s, t) => { const tg = tangentAt(s, t); return [-tg[1], tg[0]]; };
  let nrm = lnorm(segs[bi], best.t);
  const tt = 1e-9;
  if (best.t >= 1 - tt && (pl.closed || bi < n - 1)) { const a = lnorm(segs[bi], 1), b = lnorm(segs[(bi + 1) % n], 0); nrm = [a[0] + b[0], a[1] + b[1]]; }
  else if (best.t <= tt && (pl.closed || bi > 0)) { const a = lnorm(segs[(bi - 1 + n) % n], 1), b = lnorm(segs[bi], 0); nrm = [a[0] + b[0], a[1] + b[1]]; }
  const dot = (px - best.px) * nrm[0] + (py - best.py) * nrm[1];
  return { dist: best.d, side: dot >= 0 ? 1 : -1 };
}

const POLY = new Set(['LWPOLYLINE', 'POLYLINE2D']);
/** OFFSET'in desteklediği varlık türleri */
export const OFFSET_TYPES = ['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D', 'ELLIPSE', 'SPLINE', 'XLINE', 'RAY'];

/** Varlığı (WCS'de) polyline gösterimine çevirir: LWPOLYLINE/POLYLINE2D, LINE, ARC, CIRCLE */
export function plineFromEntity(e0) {
  const e = structuredClone(e0);
  normalizeOcs(e);
  switch (e.type) {
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const v = (e.vertices || []).filter((p) => !(p.flag & 16)).map((p) => ({ x: p.x, y: p.y, b: p.bulge || 0 }));
      return { v, closed: (e.flag & 1) === 1, src: e };
    }
    case 'LINE': return { v: [{ x: e.startPoint.x, y: e.startPoint.y, b: 0 }, { x: e.endPoint.x, y: e.endPoint.y, b: 0 }], closed: false, src: e };
    case 'ARC': {
      let sw = tameAngle(e.endAngle - e.startAngle); while (sw <= 0) sw += TAU; while (sw > TAU) sw -= TAU;
      const c = e.center, r = e.radius;
      return { v: [{ x: c.x + r * Math.cos(e.startAngle), y: c.y + r * Math.sin(e.startAngle), b: Math.tan(sw / 4) }, { x: c.x + r * Math.cos(e.endAngle), y: c.y + r * Math.sin(e.endAngle), b: 0 }], closed: false, src: e };
    }
    case 'CIRCLE': { const c = e.center, r = e.radius; return { v: [{ x: c.x + r, y: c.y, b: 1 }, { x: c.x - r, y: c.y, b: 1 }], closed: true, src: e }; }
    default: return null;
  }
}

/** Ötelenmiş polyline → LWPOLYLINE varlığı (katman, renk, çizgi tipi, sabit genişlik, yükseklik korunur) */
function plineToEntity(src, r) {
  const { handle, vertices, numberOfVertices, ...base } = src;
  return { ...base, type: 'LWPOLYLINE', flag: (r.closed ? 1 : 0) | ((src.flag || 0) & 128), vertices: r.v.map((p) => ({ x: p.x, y: p.y, bulge: p.b })) };
}

/**
 * OFFSET: varlığı d mesafesinde (sx, sy) tarafına öteler. Sonuç DİZİDİR (polyline birden çok parçaya ayrılabilir;
 * boş dizi: bu mesafede öteleme yok). LINE/ARC/CIRCLE kendi türünde, polyline'lar LWPOLYLINE (yaylar korunur),
 * ELLIPSE/SPLINE uydurma SPLINE olarak döner.
 * @param {{gapType?:0|1|2}} [opts] OFFSETGAPTYPE
 */
export function offsetEntities(e0, d, sx, sy, opts = {}) {
  if (!e0 || !(d > 0)) return [];
  if (e0.type === 'ELLIPSE' || e0.type === 'SPLINE') { const C = curveOf(e0); return C ? offsetFree(structuredClone(e0), C, d, sx, sy) : []; }
  if (isTiltedOcs(e0)) return [];
  const e = structuredClone(e0);
  delete e.handle;
  if (isInf(e)) {
    const g = infEntity(e), b = infBase(e);
    if (!g) return [];
    const s = (sy - g.y) * g.dx - (sx - g.x) * g.dy < 0 ? -d : d;
    b.x -= g.dy * s; b.y += g.dx * s;
    return [e];
  }
  normalizeOcs(e);
  if (e.type === 'LINE') {
    const dx = e.endPoint.x - e.startPoint.x, dy = e.endPoint.y - e.startPoint.y, L = hyp(dx, dy);
    if (!(L > 0)) return [];
    let nx = -dy / L, ny = dx / L;
    if ((sx - e.startPoint.x) * nx + (sy - e.startPoint.y) * ny < 0) { nx = -nx; ny = -ny; }
    e.startPoint = { x: e.startPoint.x + nx * d, y: e.startPoint.y + ny * d, z: e.startPoint.z || 0 };
    e.endPoint = { x: e.endPoint.x + nx * d, y: e.endPoint.y + ny * d, z: e.endPoint.z || 0 };
    return [e];
  }
  if (e.type === 'CIRCLE' || e.type === 'ARC') {
    const out = hyp(sx - e.center.x, sy - e.center.y) > e.radius;
    const r = e.radius + (out ? d : -d);
    if (r <= 1e-9 * Math.max(1, e.radius)) return [];
    e.radius = r;
    return [e];
  }
  if (POLY.has(e.type)) {
    const P = plineFromEntity(e);
    if (!P || P.v.length < 2) return [];
    const { side } = plineSide(P, sx, sy);
    return offsetPline(P, side * d, opts).map((r) => plineToEntity(P.src, r));
  }
  return [];
}

/** "Noktadan geçen" (Through) öteleme mesafesi: LINE için sonsuz doğruya dik uzaklık (AutoCAD), diğerlerinde en kısa uzaklık */
export function entityDistance(e0, x, y) {
  if (!e0) return NaN;
  if (e0.type === 'ELLIPSE' || e0.type === 'SPLINE') { const C = curveOf(e0); return C ? nearestParam(C, x, y).d : NaN; }
  if (isTiltedOcs(e0)) return NaN; // eğik düzlem ötelenmez
  if (isInf(e0)) { const g = infEntity(e0); return g ? Math.abs((x - g.x) * g.dy - (y - g.y) * g.dx) : NaN; }
  const e = structuredClone(e0);
  normalizeOcs(e);
  if (e.type === 'LINE') {
    const dx = e.endPoint.x - e.startPoint.x, dy = e.endPoint.y - e.startPoint.y, L = hyp(dx, dy);
    return L > 0 ? Math.abs((x - e.startPoint.x) * dy - (y - e.startPoint.y) * dx) / L : hyp(x - e.startPoint.x, y - e.startPoint.y);
  }
  if (e.type === 'CIRCLE' || e.type === 'ARC') return Math.abs(hyp(x - e.center.x, y - e.center.y) - e.radius);
  if (POLY.has(e.type)) return plineSide(plineFromEntity(e), x, y).dist;
  return NaN;
}

// Testler için iç yardımcılar
export const _internal = { rawOffset: (pl, d) => rawOffset(pl, d, tolFor(pl.v, d)), segsOf, intersectSegs, nearestOnSeg, tolFor, mkSeg, pointAt };
