// 2B BÖLGE (REGION) çekirdeği: yaylı (bulge) kapalı halkalardan oluşan bölgeler, 2B boolean işlemleri
// (birleşim / fark / kesişim / ayrık birleşim) ve kütle özellikleri (MASSPROP). Saf mantık, DOM yok.
//
// Boolean algoritması: CavalierContours "combine" yöntemi — Jedidiah Buck McCready,
//   https://github.com/jbuckmccready/CavalierContours (MIT lisansı), C++ include/cavc/polylinecombine.hpp ve
//   Rust sürümü cavalier_contours src/polyline/internal/pline_boolean.rs (MIT OR Apache-2.0).
//   Kod kopyalanmadı; adımlar JavaScript'te yeniden yazıldı ve delikli bölgelere (çok halkalı işlenen) genişletildi:
//   1. İki işlenenin tüm parça çiftlerinin kesişimleri bulunur (doğru–doğru, doğru–yay, yay–yay; çakışık parçalarda
//      örtüşme uçları). Kesişim hesabı src/offset2d.js'nin (Dalga 1) parça çekirdeğidir.
//   2. Her parça kesişim noktalarından bölünür (yay alt parçasının bulge'ı b' = tan(θ'/4)).
//   3. Her alt parçanın orta noktası öteki işlenene göre sınıflanır: içte / dışta (yaylı sarım sayısı ≠ 0) ya da
//      sınır üzerinde aynı yönde / ters yönde (çakışık sınır).
//   4. İşleme göre alt parçalar tutulur (A − B'de B'nin içte kalanları ters çevrilir) ve uç uca dikilir. Bir düğümde
//      birden çok çıkış varsa gelen yönün tersinden saat yönünde ilk çıkış seçilir (iç bölge solda kalacak şekilde
//      en küçük halka); böylece yalnız bir noktada değen halkalar ayrı halka olur.
//   5. Ardışık eş doğrultulu doğrular ve aynı çembere ait yaylar birleştirilir.
//   Sonuç halkalarının yönü kendiliğinden doğrudur: dış sınırlar CCW (alan > 0), delikler CW (alan < 0).
//
// Halka gösterimi: [{x, y, b}] — b: köşeden sonraki parçanın bulge değeri (DXF 42, CCW > 0), son köşe ilkine bağlanır.
// Bölge varlığı (REGION): { type:'REGION', loops: [[{x, y, bulge}]], _xf? } — iç bölge her halkanın solundadır.
//   _xf: TAŞI/DÖNDÜR/ÖLÇEKLE/AYNALA'nın (document.js transformEntity) biriktirdiği afin matris; regionLoops() uygular.
import { isTilted, isTiltedOcs } from './ocs.js';
import { getElevation } from './model3d.js';
import { tameAngle } from './angle.js'; // Ü7
import { _internal as OX, arcGeom } from './offset2d.js';
import { curveOf } from './curves.js';
import { curveArcs } from './exactbound.js';
import { normalizeOcs } from './document.js';
import { t, tc } from './i18n.js';
import { visitRingPairs } from './hatchpat.js';

const { mkSeg, intersectSegs, nearestOnSeg, pointAt } = OX;
const TAU = Math.PI * 2;
const hyp = Math.hypot;
const norm = (a) => ((a % TAU) + TAU) % TAU;

/** Boolean işlem adları */
export const OPS = { UNION: 'union', SUBTRACT: 'subtract', INTERSECT: 'intersect', XOR: 'xor' };

// ---------------------------------------------------------------- toleranslar
function boxOfLoops(loopsList) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const loops of loopsList) for (const lp of loops) for (const p of lp) {
    if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
  }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}
/**
 * Ölçeğe bağlı toleranslar (S: çizim boyutu) — offset2d.js mkSeg/intersectSegs ile aynı alan adları.
 * M: en büyük mutlak koordinat. Köşeler M·ε adımıyla yuvarlanmıştır; harita koordinatındaki küçük bölgede toleranslar bu payın
 * altına inmez (yoksa ortak kenarlar eşleşmez ve sonuç kaybolur).
 */
function tolOf(S, M = 0) {
  S = Math.max(S, 1e-12);
  const Q = Math.max(S, ROUND * M);
  return { S, pos: Q * 1e-9, same: Q * 1e-8, join: Q * 1e-8, dist: Q * 1e-8, on: Q * 1e-7 };
}
const ROUND = 4e9 * Number.EPSILON; // pos ≥ 4·ε·M

// ---------------------------------------------------------------- halka yardımcıları
/** Ardışık çakışık köşeleri temizler (kapalı halka; son = ilk köşe de) */
export function cleanLoop(loop, eps = 0) {
  const v = [];
  for (const p of loop) {
    const q = { x: p.x, y: p.y, b: p.b ?? p.bulge ?? 0 };
    const l = v[v.length - 1];
    if (l && hyp(q.x - l.x, q.y - l.y) <= eps) { l.b = q.b; continue; }
    v.push(q);
  }
  while (v.length > 1 && hyp(v[0].x - v[v.length - 1].x, v[0].y - v[v.length - 1].y) <= eps) v.pop();
  return v;
}

/** Halkanın köşe kutusunun büyük kenarı */
function loopExtent(lp) {
  const b = boxOfLoops([[lp]]);
  return b ? Math.max(b[2] - b[0], b[3] - b[1]) : 0;
}
/** Halkayı kendi boyutuna göre (göreli 10⁻⁸) temizler */
const cleanOwn = (lp) => cleanLoop(lp, tolOf(loopExtent(lp)).same);

/** Halkayı ters çevirir (alan işareti değişir) */
export function reverseLoop(loop) {
  const n = loop.length, out = [];
  for (let k = 0; k < n; k++) {
    const i = (n - k) % n;                     // yeni k. köşe = eski i. köşe
    const prev = loop[(i - 1 + n) % n];         // yeni parça k: eski (i−1 → i) parçasının tersi
    out.push({ x: loop[i].x, y: loop[i].y, b: -(prev.b || 0) });
  }
  return out;
}

/** Bulge'lı parçanın imzalı alan katkısı (ilk köşeye göre ayakkabı bağı + daire kesmesi) ve uzunluğu */
function segAreaLen(p, q, ox, oy) {
  const x0 = p.x - ox, y0 = p.y - oy, x1 = q.x - ox, y1 = q.y - oy;
  let a = (x0 * y1 - x1 * y0) / 2;
  const ch = hyp(q.x - p.x, q.y - p.y), b = p.b || 0;
  if (!b || !(ch > 0)) return { a, L: ch };
  const th = 4 * Math.atan(b), r = ch / (2 * Math.abs(Math.sin(th / 2)));
  a += Math.sign(th) * 0.5 * r * r * (Math.abs(th) - Math.sin(Math.abs(th)));
  return { a, L: r * Math.abs(th) };
}

/** Halkanın imzalı alanı (CCW > 0) — yaylar tam */
export function loopArea(loop) {
  const n = loop.length;
  if (n < 2) return 0;
  const ox = loop[0].x, oy = loop[0].y;
  let A = 0;
  for (let i = 0; i < n; i++) A += segAreaLen(loop[i], loop[(i + 1) % n], ox, oy).a;
  return A;
}

/** Halkanın çevresi (yay uzunluğu r·|θ|) */
export function loopLength(loop) {
  let L = 0;
  for (let i = 0; i < loop.length; i++) L += segAreaLen(loop[i], loop[(i + 1) % loop.length], 0, 0).L;
  return L;
}

function segsOfLoop(loop, E, li = 0) {
  const n = loop.length, out = [];
  for (let i = 0; i < n; i++) {
    const p = loop[i], q = loop[(i + 1) % n];
    if (hyp(q.x - p.x, q.y - p.y) <= E.same && n > 1) continue;
    const s = mkSeg(p, q, E);
    s.li = li;
    out.push(s);
  }
  return out;
}

/** Parçanın t noktasındaki birim teğeti */
function tangentOf(s, t) {
  if (!s.arc) { const dx = s.x1 - s.x0, dy = s.y1 - s.y0, L = hyp(dx, dy) || 1; return [dx / L, dy / L]; }
  const a = s.a0 + s.sw * t;
  return s.sw > 0 ? [-Math.sin(a), Math.cos(a)] : [Math.sin(a), -Math.cos(a)];
}

/**
 * Yaylı halka(lar)ın (x, y) noktasındaki sarım sayısı. Kiriş çokgeninin sarımına, noktayı içeren her yay kesmesi
 * (yay ile kirişi arasındaki daire parçası) için yayın yönüne göre ±1 eklenir. Nokta bir yayın kirişi üzerindeyse
 * (kiriş gerçek sınır değildir) yay tarafına sonsuz küçük kaydırılmış gibi sayılır.
 */
export function windingNumber(segs, x, y, E, depth = 0) {
  let w = 0;
  for (const s of segs) {
    const { x0, y0, x1, y1 } = s;
    const cx = x1 - x0, cy = y1 - y0;
    const isLeft = cx * (y - y0) - (x - x0) * cy;
    let inSeg = false;
    if (s.arc) {
      const dx = x - s.cx, dy = y - s.cy;
      if (dx * dx + dy * dy < s.r * s.r) {
        // nokta yayın kirişi üzerinde: kiriş gerçek sınır olmadığından sarım orada süreklidir; nokta tüm parçalar için
        // aynı yönde (sınıra uzaklık toleransından çok küçük) kaydırılıp yeniden sayılır
        if (Math.abs(isLeft) <= E.pos * (hyp(cx, cy) || 1) && depth < 3) {
          const k = E.same * (depth + 1);
          return windingNumber(segs, x + k * 0.5403023058681398, y + k * 0.8414709848078965, E, depth + 1);
        }
        const am = s.a0 + s.sw / 2;
        const sm = cx * (s.cy + s.r * Math.sin(am) - y0) - (s.cx + s.r * Math.cos(am) - x0) * cy;
        inSeg = isLeft * sm > 0;
      }
    }
    if (y0 <= y) { if (y1 > y && isLeft > 0) w++; } else if (y1 <= y && isLeft < 0) w--;
    if (inSeg) w += s.sw > 0 ? 1 : -1;
  }
  return w;
}

/** Bölge halkalarının sarım sayısı (iç bölge: ≠ 0) */
export function regionWinding(loops, x, y) {
  const box = boxOfLoops([loops]);
  if (!box) return 0;
  const E = tolOf(Math.max(box[2] - box[0], box[3] - box[1]));
  return windingNumber(loops.flatMap((lp, i) => segsOfLoop(cleanLoop(lp, E.same), E, i)), x, y, E);
}

/** Tarama yollarının iç içeliği ve kesişimleri. Kutu ve sarım hesabı gerçek yayları kullanır. */
export function loopRelations(loops) {
  const boxes = loops.map(loopBox);
  const depth = loops.map(() => 0);
  const scales = boxes.map((b) => Math.max(b[2] - b[0], b[3] - b[1]));
  const segs = loops.map((lp, i) => segsOfLoop(lp, tolOf(scales[i]), i));
  let crossing = false;
  visitRingPairs(boxes, (i, j) => {
    if (!segs[i].length || !segs[j].length) return;
    const E = tolOf(Math.max(scales[i], scales[j]));
    const inside = (k, other) => {
      const a = boxes[k], b = boxes[other];
      if (a[0] < b[0] || a[1] < b[1] || a[2] > b[2] || a[3] > b[3]) return false;
      const [x, y] = pointAt(segs[k][0], 0.5);
      return windingNumber(segs[other], x, y, E) !== 0;
    };
    if (inside(i, j)) depth[i]++;
    if (inside(j, i)) depth[j]++;
    if (crossing) return;
    for (const a of segs[i]) for (const b of segs[j]) {
      const A = a.box, B = b.box;
      if (A[0] > B[2] || B[0] > A[2] || A[1] > B[3] || B[1] > A[3]) continue;
      if (intersectSegs(a, b, E).length) { crossing = true; return; }
    }
  });
  return { depth, crossing };
}

/** Halkanın kendini kesip kesmediği (komşu parçaların ortak köşesi dışında) */
export function loopSelfIntersects(loop0) {
  const box = boxOfLoops([[loop0]]);
  if (!box) return false;
  const E = tolOf(Math.max(box[2] - box[0], box[3] - box[1]));
  const loop = cleanLoop(loop0, E.same);
  const segs = segsOfLoop(loop, E);
  const n = segs.length;
  if (n < 2) return false;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = segs[i], b = segs[j], A = a.box, B = b.box;
    if (A[0] > B[2] + E.same || B[0] > A[2] + E.same || A[1] > B[3] + E.same || B[1] > A[3] + E.same) continue;
    const xs = intersectSegs(a, b, E, []);
    const adjNext = j === i + 1, adjPrev = i === 0 && j === n - 1;
    // komşu parçaların ortak köşesi uzaklıkla tanınır (parametrik t toleransı kısa parçada/teğete yakın kesişimde
    // köşedeki isabeti ≈ 1 − 10⁻⁹'dan küçük verip yanlış "kendini kesiyor" üretiyordu)
    for (const x of xs) {
      if (adjNext && hyp(x.x - a.x1, x.y - a.y1) <= E.same * 10) continue;
      if (adjPrev && hyp(x.x - a.x0, x.y - a.y0) <= E.same * 10) continue;
      if (n === 2 && (hyp(x.x - a.x0, x.y - a.y0) <= E.same * 10 || hyp(x.x - a.x1, x.y - a.y1) <= E.same * 10)) continue;
      return true;
    }
  }
  return false;
}

/** Halka üzerinde, öteki halkaların sınırına değmeyen bir örnek nokta (parça ortası) */
function samplePoint(loop, E, avoid) {
  const segs = segsOfLoop(loop, E);
  let best = null;
  for (const s of segs) {
    const [x, y] = pointAt(s, 0.5);
    let dmin = Infinity;
    for (const o of avoid) { const r = nearestOnSeg(o, x, y); if (r.d < dmin) dmin = r.d; }
    if (dmin > E.on * 10) return [x, y];
    if (!best || dmin > best.d) best = { x, y, d: dmin };
  }
  return best ? [best.x, best.y] : [loop[0].x, loop[0].y];
}

/**
 * Halka yönlerini iç içelik derinliğine göre düzeltir: çift derinlik (dış sınır, adacık) CCW, tek derinlik (delik) CW.
 * Halkaların birbirini kesmediği (geçerli bölge) varsayılır. Alanı ihmal edilebilir halkalar atılır.
 */
export function normalizeLoops(loops0) {
  const box = boxOfLoops([loops0]);
  if (!box) return [];
  const E = tolOf(Math.max(box[2] - box[0], box[3] - box[1]));
  // temizlik ve "alan ihmal edilebilir" sınaması halkanın kendi boyutuna göre (büyük bölgedeki küçük delik korunur)
  const loops = loops0.map(cleanOwn).filter((lp) => { const e = tolOf(loopExtent(lp)); return lp.length >= 2 && Math.abs(loopArea(lp)) > e.same * e.S; });
  const segsBy = loops.map((lp, i) => segsOfLoop(lp, E, i));
  return loops.map((lp, i) => {
    const others = segsBy.filter((_, j) => j !== i).flat();
    const [x, y] = samplePoint(lp, E, others);
    let depth = 0;
    for (let j = 0; j < loops.length; j++) if (j !== i && windingNumber(segsBy[j], x, y, E) !== 0) depth++;
    const ccw = loopArea(lp) > 0;
    return (depth % 2 === 0) === ccw ? lp : reverseLoop(lp);
  });
}

// ---------------------------------------------------------------- boolean (CavalierContours combine, genelleştirilmiş)
/** Düğüm kümesi: tolerans içindeki noktalar tek düğüm (ızgara karması) */
function nodeSet(eps) {
  const nodes = [], cell = eps * 4, grid = new Map();
  const key = (i, j) => i * 73856093 ^ j * 19349663;
  return {
    nodes,
    get(x, y) {
      const i = Math.floor(x / cell), j = Math.floor(y / cell);
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        for (const k of grid.get(key(i + di, j + dj)) || []) { const n = nodes[k]; if (hyp(n.x - x, n.y - y) <= eps) return k; }
      }
      const k = nodes.length;
      nodes.push({ x, y });
      const kk = key(i, j);
      if (!grid.has(kk)) grid.set(kk, []);
      grid.get(kk).push(k);
      return k;
    },
  };
}

/** Basit ızgara dizini (parça kutuları) */
function segIndex(segs, S) {
  const cell = Math.max(S / 64, 1e-12), grid = new Map();
  const key = (i, j) => `${i},${j}`;
  segs.forEach((s, k) => {
    const b = s.box;
    const i0 = Math.floor(b[0] / cell), i1 = Math.floor(b[2] / cell), j0 = Math.floor(b[1] / cell), j1 = Math.floor(b[3] / cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const kk = key(i, j); if (!grid.has(kk)) grid.set(kk, []); grid.get(kk).push(k); }
  });
  return {
    query(x0, y0, x1, y1) {
      const out = new Set();
      const i0 = Math.floor(x0 / cell), i1 = Math.floor(x1 / cell), j0 = Math.floor(y0 / cell), j1 = Math.floor(y1 / cell);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) return segs.map((_, k) => k);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const k of grid.get(key(i, j)) || []) out.add(k);
      return [...out];
    },
  };
}

function shiftLoops(loops, dx, dy) { return loops.map((lp) => lp.map((p) => ({ x: p.x + dx, y: p.y + dy, b: p.b ?? p.bulge ?? 0 }))); }

/** Alt parçanın uç teğetleri ve eğriliği (dikiş için) */
function pieceDirs(P, nodes) {
  const a = nodes[P.n0], c = nodes[P.n1];
  if (!P.b) { const dx = c.x - a.x, dy = c.y - a.y, L = hyp(dx, dy) || 1; P.t0 = [dx / L, dy / L]; P.t1 = P.t0; P.k = 0; return; }
  const g = arcGeom(a.x, a.y, c.x, c.y, P.b);
  if (!g) { P.b = 0; pieceDirs(P, nodes); return; }
  const tg = (ang) => (g.sw > 0 ? [-Math.sin(ang), Math.cos(ang)] : [Math.sin(ang), -Math.cos(ang)]);
  P.t0 = tg(g.a0); P.t1 = tg(g.a0 + g.sw); P.k = (g.sw > 0 ? 1 : -1) / g.r;
}

/**
 * İki bölgenin (halka listeleri) boolean işlemi. A − B için op = 'subtract'.
 * @returns {Array<Array<{x,y,b}>>} sonuç halkaları (dış CCW, delik CW)
 */
export function combineLoops(A0, B0, op, info) {
  const out = combineRaw(A0, B0, op, info);
  if (info?.check && !areaHolds(A0, B0, op, out)) info.bad = true;
  return out;
}

const netArea = (loops) => Math.abs(loops.reduce((s, lp) => s + loopArea(lp), 0));
/** Sonucun alan denetimi, tamamlayıcı işlemle: |A∪B| + |A∩B| = |A| + |B| ve |A−B| + |A∩B| = |A| */
function areaHolds(A, B, op, out) {
  const box = boxOfLoops([A, B]);
  if (!box) return true;
  const E = tolOf(Math.max(box[2] - box[0], box[3] - box[1]), Math.max(...box.map(Math.abs)));
  const a = netArea(A), b = netArea(B), rest = netArea(combineRaw(A, B, op === OPS.INTERSECT ? OPS.UNION : OPS.INTERSECT));
  const len = [...A, ...B].reduce((s, lp) => s + loopLength(lp), 0);
  return Math.abs(netArea(out) + rest - (op === OPS.SUBTRACT ? a : a + b)) <= 1e-6 * (a + b) + 2 * E.on * len;
}

function combineRaw(A0, B0, op, info) {
  if (op === OPS.XOR) return combineLoops(combineLoops(A0, B0, OPS.SUBTRACT, info), combineLoops(B0, A0, OPS.SUBTRACT, info), OPS.UNION, info);
  const box = boxOfLoops([A0, B0]);
  if (!box) return [];
  const E = tolOf(Math.max(box[2] - box[0], box[3] - box[1]), Math.max(...box.map(Math.abs)));
  // yerel orijin: büyük mutlak koordinatlarda (UTM) çarpım sadeleşme hatasını önler
  const ox = box[0], oy = box[1];
  // halkalar kendi boyutlarına göre temizlenir (büyük bölgedeki küçük delik çizim toleransıyla çökmesin)
  const A1 = shiftLoops(A0, -ox, -oy).map(cleanOwn).filter((lp) => lp.length >= 2);
  const B1 = shiftLoops(B0, -ox, -oy).map(cleanOwn).filter((lp) => lp.length >= 2);
  if (!A1.length) return op === OPS.UNION ? shiftLoops(B1, ox, oy) : [];
  if (!B1.length) return op === OPS.INTERSECT ? [] : shiftLoops(A1, ox, oy);
  // Yalıtık halkalar (sınır kutusu öteki işlenenin hiçbir parçasına değmeyen): kesişim yok, bütün olarak sınıflanır ve
  // düğüm birleştirmeye (E.same·10) girmeden sonuca geçer. Böylece çok küçük delikler/adacıklar kaybolmaz.
  const rawA = A1.flatMap((lp, i) => segsOfLoop(lp, E, i)), rawB = B1.flatMap((lp, i) => segsOfLoop(lp, E, i));
  const iso = [];
  const isolate = (loops, otherSegs, otherLoops, isA) => {
    const ix = segIndex(otherSegs, E.S), m = E.on * 10, rest = [];
    let all = null; // öteki halkaların parçaları (kendi toleranslarıyla) bir kez hazırlanır: yüzlerce halkada donmasın
    for (const lp of loops) {
      const b = loopBox(lp);
      const hit = ix.query(b[0] - m, b[1] - m, b[2] + m, b[3] + m).some((k) => {
        const s = otherSegs[k].box;
        return !(b[0] - m > s[2] || s[0] > b[2] + m || b[1] - m > s[3] || s[1] > b[3] + m);
      });
      if (hit) { rest.push(lp); continue; }
      const E1 = tolOf(Math.max(b[2] - b[0], b[3] - b[1]));
      const [x, y] = pointAt(segsOfLoop(lp, E1)[0], 0.5);
      const inside = windingNumber(all ||= otherLoops.flatMap((l) => segsOfLoop(l, tolOf(loopExtent(l)))), x, y, E1) !== 0;
      if (op === OPS.UNION ? !inside : op === OPS.INTERSECT ? inside : isA ? !inside : inside) iso.push(!isA && op === OPS.SUBTRACT ? reverseLoop(lp) : lp);
    }
    return rest;
  };
  const A = isolate(A1, rawB, B1, true), B = isolate(B1, rawA, A1, false);
  // çizim toleransından küçük olup yalıtık olmayan halkalar düğüm birleştirmede bozulur: kullanıcıya bildirilir
  if (info) info.tiny = (info.tiny || 0) + [...A, ...B].filter((lp) => loopExtent(lp) <= E.same * 100).length;
  const isoOut = () => shiftLoops(iso, ox, oy).map((lp) => lp.map((p) => ({ x: p.x, y: p.y, b: p.b })));
  if (!A.length && !B.length) return isoOut();
  if (!A.length) return [...(op === OPS.UNION ? shiftLoops(B, ox, oy) : []), ...isoOut()];
  if (!B.length) return [...(op === OPS.INTERSECT ? [] : shiftLoops(A, ox, oy)), ...isoOut()];
  const SA = A.flatMap((lp, i) => segsOfLoop(lp, E, i)), SB = B.flatMap((lp, i) => segsOfLoop(lp, E, i));
  for (const s of SA) s.sp = [];
  for (const s of SB) s.sp = [];
  const N = nodeSet(E.same * 10);
  // 1. kesişimler
  const ixB = segIndex(SB, E.S), m = E.same;
  for (const a of SA) {
    const b0 = a.box;
    for (const k of ixB.query(b0[0] - m, b0[1] - m, b0[2] + m, b0[3] + m)) {
      const b = SB[k], bb = b.box;
      if (b0[0] > bb[2] + m || bb[0] > b0[2] + m || b0[1] > bb[3] + m || bb[1] > b0[3] + m) continue;
      for (const x of intersectSegs(a, b, E, [])) { a.sp.push(x.ta); b.sp.push(x.tb); N.get(x.x, x.y); }
    }
  }
  // 2. alt parçalar
  const pieces = [];
  const split = (s, op2) => {
    const len = s.arc ? s.r * Math.abs(s.sw) : hyp(s.x1 - s.x0, s.y1 - s.y0);
    const te = len > 0 ? E.same / len : 1;
    const ts = [0, ...s.sp.filter((t) => t > te && t < 1 - te).sort((p, q) => p - q), 1];
    const tt = [0];
    for (const t of ts.slice(1)) if (t - tt[tt.length - 1] > te || t === 1) { if (t === 1 && tt.length > 1 && 1 - tt[tt.length - 1] <= te) tt.pop(); tt.push(t); }
    for (let i = 0; i + 1 < tt.length; i++) {
      const t1 = tt[i], t2 = tt[i + 1];
      const p = pointAt(s, t1), q = pointAt(s, t2);
      const n0 = N.get(p[0], p[1]), n1 = N.get(q[0], q[1]);
      if (n0 === n1) continue;
      const tm = (t1 + t2) / 2, mid = pointAt(s, tm);
      pieces.push({ op: op2, n0, n1, b: s.arc ? Math.tan((s.sw * (t2 - t1)) / 4) : 0, mx: mid[0], my: mid[1], tan: tangentOf(s, tm) });
    }
  };
  for (const s of SA) split(s, 'A');
  for (const s of SB) split(s, 'B');
  // 3. sınıflama
  const ixA = segIndex(SA, E.S);
  const classify = (P, segs, ix) => {
    let best = null;
    for (const k of ix.query(P.mx - E.on, P.my - E.on, P.mx + E.on, P.my + E.on)) {
      const r = nearestOnSeg(segs[k], P.mx, P.my);
      if (r.d <= E.on && (!best || r.d < best.r.d)) best = { s: segs[k], r };
    }
    if (best) { const t = tangentOf(best.s, best.r.t); return t[0] * P.tan[0] + t[1] * P.tan[1] > 0 ? 'same' : 'opp'; }
    return windingNumber(segs, P.mx, P.my, E) !== 0 ? 'in' : 'out';
  };
  const keep = [];
  for (const P of pieces) {
    const c = P.op === 'A' ? classify(P, SB, ixB) : classify(P, SA, ixA);
    let k = false, rev = false;
    if (P.op === 'A') {
      if (op === OPS.UNION) k = c === 'out' || c === 'same';
      else if (op === OPS.INTERSECT) k = c === 'in' || c === 'same';
      else k = c === 'out' || c === 'opp'; // fark
    } else if (c === 'in' || c === 'out') {
      if (op === OPS.UNION) k = c === 'out';
      else if (op === OPS.INTERSECT) k = c === 'in';
      else { k = c === 'in'; rev = true; }
    }
    if (!k) continue;
    if (rev) { const t = P.n0; P.n0 = P.n1; P.n1 = t; P.b = -P.b; }
    keep.push(P);
  }
  // 4. dikiş
  const out = stitch(keep, N.nodes, E);
  return [...shiftLoops(out, ox, oy).map((lp) => lp.map((p) => ({ x: p.x, y: p.y, b: p.b }))), ...isoOut()];
}

function stitch(keep, nodes, E) {
  for (const P of keep) pieceDirs(P, nodes);
  const outs = new Map();
  keep.forEach((P, i) => { if (!outs.has(P.n0)) outs.set(P.n0, []); outs.get(P.n0).push(i); });
  const used = new Array(keep.length).fill(false);
  const loops = [];
  for (let s = 0; s < keep.length; s++) {
    if (used[s]) continue;
    const chain = [s];
    used[s] = true;
    let cur = keep[s], ok = false;
    for (let guard = 0; guard <= keep.length; guard++) {
      if (cur.n1 === keep[s].n0) { ok = true; break; }
      const cand = (outs.get(cur.n1) || []).filter((i) => !used[i]);
      if (!cand.length) break;
      // gelen yönün tersinden saat yönünde ilk çıkış (eşitlikte sağa daha çok kıvrılan)
      const rho = Math.atan2(-cur.t1[1], -cur.t1[0]);
      let bi = -1, bcw = Infinity, bk = Infinity;
      for (const i of cand) {
        const Q = keep[i];
        let cw = norm(rho - Math.atan2(Q.t0[1], Q.t0[0]));
        if (cw < 1e-9) cw = TAU;
        if (cw < bcw - 1e-9 || (Math.abs(cw - bcw) <= 1e-9 && Q.k < bk)) { bi = i; bcw = cw; bk = Q.k; }
      }
      used[bi] = true; chain.push(bi); cur = keep[bi];
    }
    if (!ok) continue; // kapanmayan zincir (sayısal tutarsızlık): atılır
    const lp = chain.map((i) => ({ x: nodes[keep[i].n0].x, y: nodes[keep[i].n0].y, b: keep[i].b }));
    const sl = simplifyLoop(lp, E);
    if (sl.length >= 2 && Math.abs(loopArea(sl)) > E.same * E.S) loops.push(sl);
  }
  return loops;
}

/** Ardışık eş doğrultulu doğruları ve aynı çemberdeki aynı yönlü yayları birleştirir */
export function simplifyLoop(loop0, E) {
  let lp = loop0.map((p) => ({ ...p }));
  if (!E) { const b = boxOfLoops([[lp]]); E = tolOf(b ? Math.max(b[2] - b[0], b[3] - b[1]) : 1); }
  const geomOf = (p, q) => (p.b ? arcGeom(p.x, p.y, q.x, q.y, p.b) : null);
  let changed = true;
  while (changed && lp.length > 2) {
    changed = false;
    for (let i = 0; i < lp.length && lp.length > 2;) {
      const L = lp.length, a = lp[i % L], b = lp[(i + 1) % L], c = lp[(i + 2) % L];
      let merge = false;
      if (!a.b && !b.b) {
        const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
        const lu = hyp(ux, uy), lv = hyp(vx, vy);
        merge = lu > 0 && lv > 0 && Math.abs(ux * vy - uy * vx) / lv <= E.same && ux * vx + uy * vy > 0;
      } else if (a.b && b.b && Math.sign(a.b) === Math.sign(b.b)) {
        const g1 = geomOf(a, b), g2 = geomOf(b, c);
        if (g1 && g2 && hyp(g1.cx - g2.cx, g1.cy - g2.cy) <= E.same * 10 && Math.abs(g1.r - g2.r) <= E.same * 10) {
          const sw = g1.sw + g2.sw;
          if (Math.abs(sw) <= Math.PI * 1.5 && hyp(c.x - a.x, c.y - a.y) > E.same * 10) { a.b = Math.tan(sw / 4); merge = true; }
        }
      }
      if (merge) { const k = (i + 1) % L; lp.splice(k, 1); if (k < i) i--; changed = true; } else i++;
    }
  }
  return lp;
}

/** Birden çok bölgenin birleşimi */
// info (isteğe bağlı): { tiny } — çizim toleransından küçük olduğu için bozulmuş olabilecek halka sayısı (combineLoops);
//   check: true verilirse her adımın alanı denetlenir, tutmazsa bad: true olur (sonuç kullanılmaz)
export function unionAll(list, info) {
  let acc = null;
  for (const loops of list) acc = acc ? combineLoops(acc, loops, OPS.UNION, info) : normalizeLoops(loops);
  return acc || [];
}
/** Kesişim (hepsinin ortak bölgesi) */
export function intersectAll(list, info) {
  let acc = null;
  for (const loops of list) { acc = acc ? combineLoops(acc, loops, OPS.INTERSECT, info) : normalizeLoops(loops); if (!acc.length) return []; }
  return acc || [];
}
/** Fark: (A₁ ∪ A₂ …) − (B₁ ∪ B₂ …) (AutoCAD SUBTRACT: ilk küme önce birleştirilir) */
export function subtractAll(fromList, subList, info) {
  let acc = unionAll(fromList, info);
  for (const loops of subList) { if (!acc.length) break; acc = combineLoops(acc, normalizeLoops(loops), OPS.SUBTRACT, info); }
  return acc;
}

// ---------------------------------------------------------------- kütle özellikleri (MASSPROP)
/**
 * Alan integralleri (Green teoremi). Doğru parçası P0→P1: orijin–P0–P1 üçgeninin integralleri
 * (c = x0·y1 − x1·y0): A = c/2, ∫x = (x0+x1)c/6, ∫y = (y0+y1)c/6, ∫x² = (x0²+x0x1+x1²)c/12,
 * ∫y² = (y0²+y0y1+y1²)c/12, ∫xy = (2x0y0 + x0y1 + x1y0 + 2x1y1)c/24.
 * Yay parçası: kirişin katkısı + bulge işaretiyle daire kesmesi (yarım açı α = |θ|/2, yerel u ekseni açıortay):
 * A = r²(α − sinα·cosα), ∫u = ⅔r³sin³α, ∫u² = r⁴/8·(2α + sin2α) − ½r⁴cos³α·sinα,
 * ∫v² = r⁴/8·(2α − sin2α) − ⅙r⁴sin³α·cosα, ∫uv = ∫v = 0; sonra dönme + ötelemeyle genel eksenlere.
 * Düze yakın yayda r çok büyüktür ve r⁴'lü terimlerin farkı bütün basamakları yitirir: |bulge| < FLAT_B ise flatSegment kullanılır.
 * @returns {{A, Sx, Sy, Ixx, Iyy, Ixy, L}} Sx = ∫y dA, Sy = ∫x dA, Ixx = ∫y² dA, Iyy = ∫x² dA, Ixy = ∫xy dA (ox, oy'ye göre)
 */
export function loopIntegrals(loop, ox = 0, oy = 0) {
  const r = { A: 0, Sx: 0, Sy: 0, Ixx: 0, Iyy: 0, Ixy: 0, L: 0 };
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const p = loop[i], q = loop[(i + 1) % n];
    const x0 = p.x - ox, y0 = p.y - oy, x1 = q.x - ox, y1 = q.y - oy;
    const c = x0 * y1 - x1 * y0;
    r.A += c / 2; r.Sy += (x0 + x1) * c / 6; r.Sx += (y0 + y1) * c / 6;
    r.Iyy += (x0 * x0 + x0 * x1 + x1 * x1) * c / 12; r.Ixx += (y0 * y0 + y0 * y1 + y1 * y1) * c / 12;
    r.Ixy += (2 * x0 * y0 + x0 * y1 + x1 * y0 + 2 * x1 * y1) * c / 24;
    const ch = hyp(x1 - x0, y1 - y0), b = p.b || 0;
    if (!b || !(ch > 0)) { r.L += ch; continue; }
    if (Math.abs(b) < FLAT_B) {
      const s = flatSegment(ch, Math.abs(b)), sg = Math.sign(b);
      const nx = (sg * (y1 - y0)) / ch, ny = (-sg * (x1 - x0)) / ch, mx = (x0 + x1) / 2, my = (y0 + y1) / 2; // kiriş ortası ve yaya bakan birim normal
      r.L += s.L; r.A += sg * s.A;
      r.Sy += sg * (mx * s.A + nx * s.Q);
      r.Sx += sg * (my * s.A + ny * s.Q);
      r.Iyy += sg * (mx * mx * s.A + 2 * mx * nx * s.Q + nx * nx * s.Iuu + ny * ny * s.Ivv);
      r.Ixx += sg * (my * my * s.A + 2 * my * ny * s.Q + ny * ny * s.Iuu + nx * nx * s.Ivv);
      r.Ixy += sg * (mx * my * s.A + (mx * ny + my * nx) * s.Q + nx * ny * (s.Iuu - s.Ivv));
      continue;
    }
    const g = arcGeom(x0, y0, x1, y1, b);
    const al = Math.abs(g.sw) / 2, R = g.r, sg = Math.sign(g.sw);
    r.L += R * Math.abs(g.sw);
    const sa = Math.sin(al), ca = Math.cos(al), s2 = Math.sin(2 * al);
    const As = R * R * (al - sa * ca);
    const Qu = (2 / 3) * R ** 3 * sa ** 3;
    const Iuu = (R ** 4 / 8) * (2 * al + s2) - 0.5 * R ** 4 * ca ** 3 * sa;
    const Ivv = (R ** 4 / 8) * (2 * al - s2) - (R ** 4 / 6) * sa ** 3 * ca;
    const phi = g.a0 + g.sw / 2, cp = Math.cos(phi), sp = Math.sin(phi), cx = g.cx, cy = g.cy;
    r.A += sg * As;
    r.Sy += sg * (cx * As + cp * Qu);
    r.Sx += sg * (cy * As + sp * Qu);
    r.Iyy += sg * (cx * cx * As + 2 * cx * cp * Qu + cp * cp * Iuu + sp * sp * Ivv);
    r.Ixx += sg * (cy * cy * As + 2 * cy * sp * Qu + sp * sp * Iuu + cp * cp * Ivv);
    r.Ixy += sg * (cx * cy * As + (cx * sp + cy * cp) * Qu + cp * sp * (Iuu - Ivv));
  }
  return r;
}

/** Bu bulge'ın altındaki yay "düze yakın" sayılır (merkez açısı ≈ 4,6°; r ≈ 12,5 kiriş) */
const FLAT_B = 0.02;
/** Gauss–Legendre, 5 düğüm (−1…1) */
const GL5 = [[0, 128 / 225], ...[[Math.sqrt(5 - 2 * Math.sqrt(10 / 7)) / 3, (322 + 13 * Math.sqrt(70)) / 900], [Math.sqrt(5 + 2 * Math.sqrt(10 / 7)) / 3, (322 - 13 * Math.sqrt(70)) / 900]].flatMap(([x, w]) => [[x, w], [-x, w]])];
/**
 * Düze yakın daire kesmesinin integralleri; orijin kiriş ortası, u yaya doğru, v kiriş boyunca (a = c/2):
 * h(v) = √(r² − v²) − d = (a² − v²)/(√(r² − v²) + d) — fark alınmadığından basamak yitirmez.
 * A = ∫h dv, Q = ∫u dA = ½∫h² dv, Iuu = ⅓∫h³ dv, Ivv = ∫v²h dv.
 */
function flatSegment(ch, b) {
  const a = ch / 2, r = (1 + b * b) / (2 * b), d = (1 - b * b) / (2 * b); // r ve d, a cinsinden
  let A = 0, Q = 0, Iuu = 0, Ivv = 0;
  for (const [s, w] of GL5) {
    const h = (1 - s * s) / (Math.sqrt(r * r - s * s) + d);
    A += w * h; Q += (w * h * h) / 2; Iuu += (w * h ** 3) / 3; Ivv += w * s * s * h;
  }
  return { A: A * a * a, Q: Q * a ** 3, Iuu: Iuu * a ** 4, Ivv: Ivv * a ** 4, L: a * r * 4 * Math.atan(b) };
}

function loopBox(loop) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const E = tolOf(1);
  for (let i = 0; i < loop.length; i++) {
    const s = mkSeg(loop[i], loop[(i + 1) % loop.length], { ...E, pos: 0 });
    const b = s.box;
    if (b[0] < box[0]) box[0] = b[0]; if (b[1] < box[1]) box[1] = b[1]; if (b[2] > box[2]) box[2] = b[2]; if (b[3] > box[3]) box[3] = b[3];
  }
  return box;
}

/**
 * MASSPROP (bölge): alan, çevre, sınır kutusu, ağırlık merkezi, WCS orijinine göre atalet momentleri
 * (AutoCAD gibi: "X" = ∫y² dA, "Y" = ∫x² dA), çarpım ataleti ∫xy dA, eylemsizlik yarıçapları √(I/A),
 * ağırlık merkezinden geçen asal momentler ve yönleri. Birden çok halka listesi verilirse integraller toplanır.
 * @param {Array<Array<{x,y,b}>>} loops
 */
export function massProps(loops) {
  const all = loops.filter((lp) => lp.length >= 2);
  if (!all.length) return null;
  const bx = boxOfLoops([all]);
  const ox = (bx[0] + bx[2]) / 2, oy = (bx[1] + bx[3]) / 2; // yerel orijin (sayısal doğruluk)
  const T = { A: 0, Sx: 0, Sy: 0, Ixx: 0, Iyy: 0, Ixy: 0, L: 0 };
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const lp of all) {
    const r = loopIntegrals(lp, ox, oy);
    for (const k in T) T[k] += r[k];
    const b = loopBox(lp);
    box[0] = Math.min(box[0], b[0]); box[1] = Math.min(box[1], b[1]); box[2] = Math.max(box[2], b[2]); box[3] = Math.max(box[3], b[3]);
  }
  const A = T.A;
  if (!(Math.abs(A) > 0)) return { area: 0, perimeter: T.L, bbox: box, centroid: null };
  const xl = T.Sy / A, yl = T.Sx / A; // yerel ağırlık merkezi
  // ağırlık merkezine göre (paralel eksen): Ic = I_o − A·d²
  const Ixc = T.Ixx - A * yl * yl, Iyc = T.Iyy - A * xl * xl, Ixyc = T.Ixy - A * xl * yl;
  const cx = ox + xl, cy = oy + yl;
  // WCS orijinine göre
  const Ix = Ixc + A * cy * cy, Iy = Iyc + A * cx * cx, Ixy = Ixyc + A * cx * cy;
  // asal momentler: I(θ) = (Ixc+Iyc)/2 + (Ixc−Iyc)/2·cos2θ − Ixyc·sin2θ, θ: eksen yönü
  const mean = (Ixc + Iyc) / 2, R = Math.hypot((Ixc - Iyc) / 2, Ixyc);
  const th = 0.5 * Math.atan2(-2 * Ixyc, Ixc - Iyc);
  const I1 = mean + R, I2 = mean - R;
  const d1 = [Math.cos(th), Math.sin(th)], d2 = [-Math.sin(th), Math.cos(th)];
  return {
    area: A, perimeter: T.L, bbox: box, centroid: [cx, cy],
    Ix, Iy, Ixy, kx: Math.sqrt(Math.max(0, Ix / A)), ky: Math.sqrt(Math.max(0, Iy / A)),
    Ixc, Iyc, Ixyc,
    principal: I1 >= I2 ? [{ I: I1, dir: d1 }, { I: I2, dir: d2 }] : [{ I: I2, dir: d2 }, { I: I1, dir: d1 }],
  };
}

/**
 * MASSPROP metin raporu (AutoCAD "BÖLGELER" çıktısının Türkçe karşılığı; .mpr dosyasına da yazılır).
 * @param {object} mp massProps() sonucu
 * @param {(v:number)=>string} [fmt] sayı biçimi
 */
export function massPropsReport(mp, fmt = (v) => String(+(+v).toFixed(4))) {
  if (!mp) return '';
  const f = (v) => fmt(Math.abs(v) < 1e-12 ? 0 : v);
  const L = ['----------------   ' + t('BÖLGELER') + '   ----------------', ''];
  const row = (k, v) => L.push(`${k.padEnd(34)}${v}`);
  row(t('Alan:'), f(mp.area));
  row(t('Çevre:'), f(mp.perimeter));
  row(t('Sınır kutusu:'), `X: ${f(mp.bbox[0])} -- ${f(mp.bbox[2])}`);
  row('', `Y: ${f(mp.bbox[1])} -- ${f(mp.bbox[3])}`);
  if (!mp.centroid) return L.join('\n');
  row(t('Ağırlık merkezi:'), `X: ${f(mp.centroid[0])}`);
  row('', `Y: ${f(mp.centroid[1])}`);
  row(t('Atalet momentleri (orijine göre):'), `X: ${f(mp.Ix)}`);
  row('', `Y: ${f(mp.Iy)}`);
  row(t('Çarpım ataleti:'), `XY: ${f(mp.Ixy)}`);
  row(t('Eylemsizlik yarıçapları:'), `X: ${f(mp.kx)}`);
  row('', `Y: ${f(mp.ky)}`);
  row(t('Ağırlık merkezine göre asal momentler ve X-Y yönleri:'), '');
  const [p, q] = mp.principal;
  row('', t('I: {i} yönü [{x} {y}]', { i: f(p.I), x: f(p.dir[0]), y: f(p.dir[1]) }));
  row('', t('J: {i} yönü [{x} {y}]', { i: f(q.I), x: f(q.dir[0]), y: f(q.dir[1]) }));
  return L.join('\n');
}

// ---------------------------------------------------------------- REGION varlığı
/** REGION varlığı bu modülün yerel (halkalı) bölgesi mi (DWG'den gelen ACIS bölgeleri değil) */
export const isNativeRegion = (e) => e?.type === 'REGION' && Array.isArray(e.loops);

const STYLE_KEYS = ['layer', 'colorIndex', 'color', 'colorName', 'trueColor', 'lineType', 'lineweight', 'lineTypeScale', 'isVisible', 'transparency', 'transparencyType'];
/** Kaynak varlığın görünüm özellikleri (katman, renk, çizgi tipi/kalınlığı) */
export function styleOf(e) {
  const o = {};
  for (const k of STYLE_KEYS) if (e?.[k] !== undefined) o[k] = structuredClone(e[k]);
  if (!o.layer) o.layer = '0';
  return o;
}

/** Bölgenin ya da kaynak nesnenin WCS yüksekliği */
const levelOf = (e) => (isNativeRegion(e) ? +e.elevation || 0 : getElevation(e) || 0);
/** Bölgeler aynı yükseklikte mi (boolean yalnız aynı düzlemde anlamlıdır) */
export const sameLevel = (regions) => {
  const z = regions.map(levelOf), size = Math.max(...regions.flatMap((e) => regionLoops(e).map(loopLength)));
  return Math.max(...z) - Math.min(...z) <= 1e-6 * size;
};

/** Halkalardan REGION varlığı (halkalar yönlendirilmiş kabul edilir; yükseklik kaynağınkidir) */
export function makeRegion(props, loops) {
  const z = levelOf(props);
  return { type: 'REGION', ...styleOf(props), ...(z ? { elevation: z } : {}), loops: loops.map((lp) => lp.map((p) => ({ x: p.x, y: p.y, bulge: p.b ?? p.bulge ?? 0 }))) };
}

/** Afin matrisin (eşit ölçek + dönme + ayna + öteleme) halkaya uygulanması */
function xfLoop(loop, m) {
  const det = m[0] * m[3] - m[1] * m[2];
  const out = loop.map((p) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5], b: det < 0 ? -(p.b || 0) : p.b || 0 }));
  return det < 0 ? reverseLoop(out) : out; // aynada yön döner: iç bölge yeniden sola alınır
}

/** REGION varlığının WCS halkaları ({x,y,b}; _xf uygulanmış) */
export function regionLoops(e) {
  if (!isNativeRegion(e)) return [];
  const loops = e.loops.map((lp) => (lp || []).map((p) => ({ x: +p.x, y: +p.y, b: +(p.bulge ?? p.b ?? 0) || 0 }))).filter((lp) => lp.length >= 2 && lp.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  return e._xf ? loops.map((lp) => xfLoop(lp, e._xf)) : loops;
}

/** _xf'i halkalara işler (yeni varlık; boolean sonucu ve dosya yazımı için) */
export function bakeRegion(e) {
  const { _xf, loops, ...rest } = e;
  return { ...rest, loops: regionLoops(e).map((lp) => lp.map((p) => ({ x: p.x, y: p.y, bulge: p.b }))) };
}

/** REGION → kapalı LWPOLYLINE'lar (EXPLODE ve DXF yazımı) */
export function regionToPolylines(e) {
  return regionLoops(e).map((lp) => ({ type: 'LWPOLYLINE', ...styleOf(e), ...(e.elevation ? { elevation: e.elevation } : {}), flag: 1, constantWidth: 0, vertices: lp.map((p) => ({ x: p.x, y: p.y, bulge: p.b })) }));
}

/** Bölge alanı/çevresi (AREA/MEASUREGEOM "Nesne" ve alan alanı için) */
export function regionAreaInfo(e) {
  const loops = regionLoops(e);
  if (!loops.length) return null;
  let A = 0, L = 0;
  for (const lp of loops) { A += loopArea(lp); L += loopLength(lp); }
  return { area: Math.abs(A), perimeter: L, kind: tc('geometri', 'Bölge'), exact: true, closed: true };
}

// ---------------------------------------------------------------- REGION oluşturma (kapalı nesnelerden)
/** Serbest eğriyi kiriş sapması ≤ tol olacak şekilde uyarlamalı örnekler (uç noktalar dahil) */
function sampleCurve(ev, t0, t1, tol) {
  const n0 = 16, pts = [ev(t0)];
  const dev = (a, b, p) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = hyp(dx, dy); return L > 0 ? Math.abs(dx * (p[1] - a[1]) - dy * (p[0] - a[0])) / L : hyp(p[0] - a[0], p[1] - a[1]); };
  const rec = (ta, pa, tb, pb, d) => {
    const tm = (ta + tb) / 2, pm = ev(tm);
    const q1 = ev((3 * ta + tb) / 4), q3 = ev((ta + 3 * tb) / 4);
    if (d < 16 && Math.max(dev(pa, pb, pm), dev(pa, pb, q1), dev(pa, pb, q3)) > tol) { rec(ta, pa, tm, pm, d + 1); rec(tm, pm, tb, pb, d + 1); } else pts.push(pb);
  };
  let pa = pts[0];
  for (let i = 1; i <= n0; i++) { const t = t0 + ((t1 - t0) * i) / n0, pb = ev(t); rec(t0 + ((t1 - t0) * (i - 1)) / n0, pa, t, pb, 0); pa = pb; }
  return pts;
}

/** Nesnenin bölge sınırı olarak gösterimi: {v:[{x,y,b}], closed, approx} ya da null */
export function curveLoopOf(e0, tol) {
  if (isTiltedOcs(e0)) return null; // eğik düzlemdeki nesneden düz bölge kurulmaz
  const e = structuredClone(e0);
  normalizeOcs(e);
  switch (e.type) {
    case 'CIRCLE': { const c = e.center, r = e.radius; if (!(r > 0)) return null; return { v: [{ x: c.x + r, y: c.y, b: 1 }, { x: c.x - r, y: c.y, b: 1 }], closed: true }; }
    case 'ARC': {
      let sw = tameAngle(e.endAngle - e.startAngle); while (sw <= 0) sw += TAU; while (sw > TAU) sw -= TAU;
      const c = e.center, r = e.radius;
      if (!(r > 0)) return null;
      if (sw > Math.PI) { // bulge'ı sınırlı tutmak için iki parça
        const am = e.startAngle + sw / 2;
        return { v: [{ x: c.x + r * Math.cos(e.startAngle), y: c.y + r * Math.sin(e.startAngle), b: Math.tan(sw / 8) }, { x: c.x + r * Math.cos(am), y: c.y + r * Math.sin(am), b: Math.tan(sw / 8) }, { x: c.x + r * Math.cos(e.endAngle), y: c.y + r * Math.sin(e.endAngle), b: 0 }], closed: false };
      }
      return { v: [{ x: c.x + r * Math.cos(e.startAngle), y: c.y + r * Math.sin(e.startAngle), b: Math.tan(sw / 4) }, { x: c.x + r * Math.cos(e.endAngle), y: c.y + r * Math.sin(e.endAngle), b: 0 }], closed: false };
    }
    case 'LINE': return { v: [{ x: e.startPoint.x, y: e.startPoint.y, b: 0 }, { x: e.endPoint.x, y: e.endPoint.y, b: 0 }], closed: false };
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const v = (e.vertices || []).filter((p) => !(p.flag & 16)).map((p) => ({ x: p.x, y: p.y, b: p.bulge || 0 }));
      if (v.length < 2) return null;
      const closed = (e.flag & 1) === 1;
      if (!closed) v[v.length - 1].b = 0;
      return { v, closed };
    }
    case 'ELLIPSE': case 'SPLINE': {
      const C = curveOf(e);
      if (!C) return null;
      // yay parçaları (kiriş değil): aynı parça sayısında sapma ~100 kat küçük, alan ≤ 10⁻⁶ bağıl
      const v = curveArcs(C.ev, C.t0, C.t1, tol * 1e-2).map((p) => ({ x: p.x, y: p.y, b: p.bulge }));
      const [ex, ey] = C.ev(C.t1);
      const ends = hyp(v[0].x - ex, v[0].y - ey) <= Math.max(tol * 1e-3, 1e-9);
      const closed = !!(C.closed || ends || (e.type === 'SPLINE' && (e.flag & 1)));
      if (!ends) v.push({ x: ex, y: ey, b: 0 });
      return { v, closed, approx: true };
    }
    default: return null;
  }
}

/** REGION'a kaynak olabilecek türler */
export const REGION_SOURCE_TYPES = ['LWPOLYLINE', 'POLYLINE2D', 'CIRCLE', 'ELLIPSE', 'SPLINE', 'LINE', 'ARC'];

/** Yatay düzlemdeki kaynağın WCS yüksekliği; eğik çizgi / spline / elips yatay düzlemde değildir: null */
function flatLevel(e, eps) {
  if (e.type === 'ELLIPSE' && isTilted(e.extrusionDirection)) return null;
  const P = e.type === 'LINE' ? [e.startPoint, e.endPoint] : e.type === 'SPLINE' ? [...(e.controlPoints || []), ...(e.fitPoints || [])] : [];
  const z = P.map((p) => +p.z || 0);
  return z.length && Math.max(...z) - Math.min(...z) > eps ? null : levelOf(e);
}

/**
 * REGION komutu: seçilen nesnelerden kapalı halkalar ve bölgeler. Kapalı nesneler doğrudan; uç uca bağlanan açık
 * nesneler (LINE, ARC, açık polyline/elips yayı/spline) zincirlenerek halka olur. Kendini kesen halkalar reddedilir.
 * Her halka ayrı bir bölgedir (AutoCAD gibi; iç içe halkalar delik olmaz — delik için SUBTRACT).
 * @param {Array<{id, e}>} items
 * @param {{tol?: number}} [opts] tol: elips/spline yaklaşım toleransı (kiriş sapması; 0/yok → çizim boyutu × 10⁻⁴)
 * @returns {{regions: Array<{loop, ids:number[], approx:boolean}>, rejected: Array<{id, why}>, unused: number[]}}
 */
export function buildRegions(items, opts = {}) {
  const rejected = [], unused = [];
  // çizim boyutu (toleranslar için): kaba gösterimlerin köşelerinden
  let bx = null;
  for (const { e } of items) {
    if (!REGION_SOURCE_TYPES.includes(e?.type)) continue;
    let c = null;
    try { c = curveLoopOf(e, Infinity); } catch { c = null; }
    for (const p of c?.v || []) bx = bx ? [Math.min(bx[0], p.x), Math.min(bx[1], p.y), Math.max(bx[2], p.x), Math.max(bx[3], p.y)] : [p.x, p.y, p.x, p.y];
  }
  const S = bx ? Math.max(bx[2] - bx[0], bx[3] - bx[1], 1e-9) : 1;
  const tol = opts.tol > 0 ? opts.tol : S * 1e-4;
  const joinEps = S * 1e-6;
  const regions = [];
  const open = [];
  const accept = (v, ids, approx) => {
    // sıfır alan sınaması halkanın kendi boyutuna göre (büyük çizimlerle birlikte seçilen küçük daire reddedilmesin)
    const ext = loopExtent(v);
    const lp = cleanLoop(v, Math.min(S, ext) * 1e-9);
    if (lp.length < 2 || Math.abs(loopArea(lp)) <= ext * ext * 1e-9) { for (const id of ids) rejected.push({ id, why: t('alanı sıfır') }); return; }
    if (loopSelfIntersects(lp)) { for (const id of ids) rejected.push({ id, why: t('kendini kesiyor') }); return; }
    regions.push({ loop: loopArea(lp) < 0 ? reverseLoop(lp) : lp, ids, approx });
  };
  for (const { id, e } of items) {
    if (!REGION_SOURCE_TYPES.includes(e?.type)) { unused.push(id); continue; }
    let c = null;
    try { c = curveLoopOf(e, tol); } catch { c = null; }
    if (!c) { unused.push(id); continue; }
    const z = flatLevel(e, joinEps);
    if (z == null) { rejected.push({ id, why: t('yatay düzlemde değil') }); continue; }
    if (c.closed) accept(c.v, [id], !!c.approx);
    else { // yalnız aynı yükseklikteki uçlar birleşir
      let g = open.find((q) => Math.abs(q.z - z) <= joinEps);
      if (!g) open.push((g = { z, list: [] }));
      g.list.push({ v: c.v, ids: [id], approx: !!c.approx });
    }
  }
  for (const g of open) for (const cyc of chainCycles(g.list, joinEps, unused)) accept(cyc.v, cyc.ids, cyc.approx);
  return { regions, rejected, unused };
}

/**
 * Açık nesneleri uç uca zincirler: uç noktalar (joinEps içinde) düğüm, nesneler kenar olan çizgede kapalı döngüler.
 * Seçim sırasından bağımsızdır: önce ucu boşta kalan (derecesi 1) kenarlar yinelemeli budanır (sarkan çizgi, köşeye
 * değen duvar çizgisi), kalan çizgede yol üzerinde bir düğüme geri dönülünce o döngü ayrılır (kenar-ayrık döngü
 * ayrıştırması). Döngüye girmeyen nesneler `unused`'a eklenir.
 * @param {Array<{v, ids, approx}>} open açık nesneler (son köşenin bulge'ı kullanılmaz)
 * @returns {Array<{v, ids, approx}>} kapalı halkalar (son = ilk köşe tekrarlanmaz)
 */
function chainCycles(open, joinEps, unused) {
  const N = nodeSet(joinEps);
  const E = open.map((o) => ({ ...o, a: N.get(o.v[0].x, o.v[0].y), b: N.get(o.v[o.v.length - 1].x, o.v[o.v.length - 1].y) }));
  const adj = new Map(), deg = new Map();
  const add = (n, k) => { if (!adj.has(n)) adj.set(n, []); adj.get(n).push(k); deg.set(n, (deg.get(n) || 0) + 1); };
  E.forEach((e, k) => { if (e.a === e.b && e.v.length < 3) return; add(e.a, k); add(e.b, k); });
  const state = new Uint8Array(E.length); // 0 serbest, 1 yolda, 2 döngüde, 3 kullanılmaz
  E.forEach((e, k) => { if (e.a === e.b && e.v.length < 3) state[k] = 3; });
  // 1. sarkan kenarları buda
  const q = [...deg.keys()].filter((n) => deg.get(n) === 1);
  while (q.length) {
    const n = q.pop();
    if (deg.get(n) !== 1) continue;
    const k = adj.get(n).find((i) => state[i] === 0);
    if (k === undefined) continue;
    state[k] = 3;
    for (const m of [E[k].a, E[k].b]) { deg.set(m, deg.get(m) - 1); if (deg.get(m) === 1) q.push(m); }
  }
  // 2. döngü ayrıştırması
  const revOpen = (v) => { const n = v.length; return v.map((_, k) => ({ x: v[n - 1 - k].x, y: v[n - 1 - k].y, b: k < n - 1 ? -(v[n - 2 - k].b || 0) : 0 })); };
  const out = [];
  for (let s = 0; s < E.length; s++) {
    if (state[s] !== 0) continue;
    const pN = [E[s].a], pE = [];
    let first = s;
    for (;;) {
      const u = pN[pN.length - 1];
      const k = first ?? (adj.get(u) || []).find((i) => state[i] === 0);
      first = undefined;
      if (k === undefined) { // çıkmaz: son kenar döngüye giremez
        if (!pE.length) break;
        state[pE.pop().k] = 3; pN.pop();
        continue;
      }
      state[k] = 1;
      const w = E[k].a === u ? E[k].b : E[k].a;
      pE.push({ k, fwd: E[k].a === u });
      const at = pN.indexOf(w);
      if (at < 0) { pN.push(w); continue; }
      const cyc = pE.splice(at);
      pN.length = at + 1;
      const v = [], ids = [];
      let approx = false;
      for (const { k: i, fwd } of cyc) {
        state[i] = 2;
        v.push(...(fwd ? E[i].v : revOpen(E[i].v)).slice(0, -1));
        ids.push(...E[i].ids);
        approx = approx || E[i].approx;
      }
      out.push({ v, ids, approx });
      if (!pE.length) break;
    }
  }
  E.forEach((e, k) => { if (state[k] !== 2) unused.push(...e.ids); });
  return out;
}

/** Testler için iç yardımcılar */
export const _internal = { tolOf, segsOfLoop, stitch, sampleCurve, xfLoop };
