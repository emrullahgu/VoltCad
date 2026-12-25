// Ü3.2 — Çokgen, çit ve kement seçiminin geometrisi (DOM yok). Ayrıntı: docs/features/secim.md
//
//   polySelect(doc, pts, kip)   kip: 'window' tümü içeride · 'crossing' içeride ya da değen · 'fence' açık çizgiyi kesen
//   pts: [[x, y], …] dünya. Dikdörtgen pencere için Editor.boxSelect kullanılır.

import { clipInf, infPrim, infSpan, itemMiss } from './infline.js'; // XLINE / RAY

const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
const onSeg = (ax, ay, bx, by, px, py) => Math.min(ax, bx) <= px && px <= Math.max(ax, bx) && Math.min(ay, by) <= py && py <= Math.max(ay, by);
/** İki doğru parçası kesişiyor ya da değiyor mu */
export function segsMeet(ax, ay, bx, by, cx, cy, dx, dy) {
  if (Math.max(ax, bx) < Math.min(cx, dx) || Math.max(cx, dx) < Math.min(ax, bx) || Math.max(ay, by) < Math.min(cy, dy) || Math.max(cy, dy) < Math.min(ay, by)) return false;
  const d1 = cross(cx, cy, dx, dy, ax, ay), d2 = cross(cx, cy, dx, dy, bx, by), d3 = cross(ax, ay, bx, by, cx, cy), d4 = cross(ax, ay, bx, by, dx, dy);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return (d1 === 0 && onSeg(cx, cy, dx, dy, ax, ay)) || (d2 === 0 && onSeg(cx, cy, dx, dy, bx, by)) || (d3 === 0 && onSeg(ax, ay, bx, by, cx, cy)) || (d4 === 0 && onSeg(ax, ay, bx, by, dx, dy));
}
/** Nokta kapalı çokgenin içinde mi (tek-çift kuralı) */
export function inPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function ptsBox(pts) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
  return b;
}

/** Yazı ilkelinin dört köşesi (editor.js textHit ile aynı kutu) */
export function textRing(p) {
  const w = p.str.length * p.h * 0.85 * (p.wf || 1);
  const u0 = p.ha === 'center' ? -w / 2 : p.ha === 'right' ? -w : 0; // w < 0: ters yazı
  const v0 = p.va === 'middle' ? -p.h / 2 : p.va === 'top' ? -p.h : -p.h * 0.25;
  const c = Math.cos(p.rot), s = Math.sin(p.rot), out = [];
  for (const [u, v] of [[u0, v0], [u0 + w, v0], [u0 + w, v0 + p.h * 1.25], [u0, v0 + p.h * 1.25]]) out.push(p.x + u * c - v * s, p.y + u * s + v * c);
  return out;
}
/** İlkelin çizgileri: [{r: [x0, y0, x1, y1…], closed, solid}]. solid: içi de nesneden sayılır (yazı) */
export function rings(p) {
  if (p.t === 'pl') return [{ r: p.pts, closed: !!p.closed }];
  if (p.t === 'fill') return p.rings.map((r) => ({ r, closed: true }));
  if (p.t === 'text') return [{ r: textRing(p), closed: true, solid: true }];
  if (p.t === 'img') return [{ r: [[0, 0], [p.W, 0], [p.W, p.H], [0, p.H]].flatMap(([i, j]) => [p.o[0] + i * p.u[0] + j * p.v[0], p.o[1] + i * p.u[1] + j * p.v[1]]), closed: true }];
  return [];
}

/** Halka bir seçim kenarını kesiyor mu (edges: [[ax, ay, bx, by], …], box: kenarların kutusu) */
function crossesEdges({ r, closed }, edges, box) {
  const n = r.length;
  if (edges.length > 8) { // r6: çok köşeli kement/çokgen — önce halkanın kutusuna değen kenarlar ayıklanır (büyük çizimde hız)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i += 2) { if (r[i] < x0) x0 = r[i]; if (r[i] > x1) x1 = r[i]; if (r[i + 1] < y0) y0 = r[i + 1]; if (r[i + 1] > y1) y1 = r[i + 1]; }
    edges = edges.filter((e) => !((e[0] < x0 && e[2] < x0) || (e[0] > x1 && e[2] > x1) || (e[1] < y0 && e[3] < y0) || (e[1] > y1 && e[3] > y1)));
    if (!edges.length) return false;
  }
  if (n === 2) return edges.some((e) => segsMeet(r[0], r[1], r[0], r[1], ...e));
  for (let i = 0; i < n - (closed ? 0 : 2); i += 2) {
    const j = (i + 2) % n, ax = r[i], ay = r[i + 1], bx = r[j], by = r[j + 1];
    if (Math.max(ax, bx) < box[0] || Math.min(ax, bx) > box[2] || Math.max(ay, by) < box[1] || Math.min(ay, by) > box[3]) continue;
    for (const e of edges) if (segsMeet(ax, ay, bx, by, e[0], e[1], e[2], e[3])) return true;
  }
  return false;
}

// Dolgu ve adalar, renderer'daki evenodd kuralını izler.
export function inFill(x, y, paths) {
  let inside = false;
  for (const r of paths) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Blok kutusunun içindeki boşluklar ve gizli ilkeller isabet sayılmaz. */
export function boxHits(doc, it, box, crossing) {
  const [x0, y0, x1, y1] = box, b = it.bbox;
  if (itemMiss(it, x0, y0, x1, y1)) return false;
  if (!it.inf && b[0] >= x0 && b[2] <= x1 && b[1] >= y0 && b[3] <= y1) return it.prims.some((p) => doc.primVisible(p));
  if (!crossing && it.e.type !== 'INSERT') return false;
  let any = false;
  const edges = crossing && [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]];
  for (const p of it.prims) {
    if (!doc.primVisible(p)) continue;
    if (p.infinite) { // XLINE / RAY: pencere onu hiç kapsamaz, kesen kutu değerse seçer
      if (!crossing) return false;
      const g = infPrim(p);
      if (g && infSpan(g, x0, y0, x1, y1)) return true;
      continue;
    }
    for (const o of rings(p)) {
      const r = o.r;
      if (!r.length) continue;
      any = true;
      if (crossing) {
        if ((r[0] >= x0 && r[0] <= x1 && r[1] >= y0 && r[1] <= y1) || crossesEdges(o, edges, box)) return true;
        if (o.solid && inFill(x0, y0, [r])) return true;
      } else {
        for (let i = 0; i < r.length; i += 2) if (r[i] < x0 || r[i] > x1 || r[i + 1] < y0 || r[i + 1] > y1) return false;
      }
    }
    if (crossing && p.t === 'fill' && inFill(x0, y0, p.rings)) return true;
  }
  return !crossing && any;
}

export function polySelect(doc, path, mode, locked = null) {
  const pts = path.map((p) => [p[0], p[1]]); // betik noktaları 3B olabilir
  if (pts.length < (mode === 'window' ? 3 : 2)) return [];
  const box = ptsBox(pts), edges = [];
  for (let i = 0; i + 1 < pts.length; i++) edges.push([...pts[i], ...pts[i + 1]]);
  if (mode !== 'fence' && pts.length > 2) edges.push([...pts.at(-1), ...pts[0]]);
  const pad = Math.max(box[2] - box[0], box[3] - box[1], 1e-6), wide = [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad]; // XLINE / RAY bu dikdörtgene kırpılır
  const hits = (it) => {
    let any = false;
    for (let p of it.prims || []) {
      if (!doc.primVisible(p)) continue;
      if (p.infinite) { if (mode === 'window') return false; if (!(p = clipInf(p, wide))) continue; }
      for (const o of rings(p)) {
        if (o.r.length < 2) continue;
        any = true;
        if (mode === 'window') {
          for (let i = 0; i < o.r.length; i += 2) if (!inPoly(o.r[i], o.r[i + 1], pts)) return false;
          if (crossesEdges(o, edges, box)) return false;
          continue;
        }
        if (crossesEdges(o, edges, box)) return true;
        if (mode === 'crossing' && inPoly(o.r[0], o.r[1], pts)) return true; // kenar kesilmiyorsa bir köşe yeter
        if (o.solid && inFill(...pts[0], [o.r])) return true;
      }
      if (mode !== 'window' && p.t === 'fill' && inFill(...pts[0], p.rings)) return true;
    }
    return mode === 'window' && any;
  };
  const out = [];
  for (const id of doc.query(...box)) {
    const it = doc.items.get(id);
    if (!it || !doc.isVisible(it) || (!locked && doc.isLocked(it)) || itemMiss(it, ...box)) continue;
    const b = it.bbox;
    if (mode === 'window' && it.e.type !== 'INSERT' && !(!it.inf && b[0] >= box[0] && b[2] <= box[2] && b[1] >= box[1] && b[3] <= box[3])) continue;
    if (hits(it)) (locked && doc.isLocked(it) ? locked : out).push(id);
  }
  return out;
}

/** Yeni köşe q çokgenin önceki kenarlarından birini kesiyor mu (AutoCAD: çokgen kenarları kesişemez) */
export function selfCrosses(pts, q, closing = false) {
  const a = pts.at(-1);
  if (!a) return false;
  for (let i = closing ? 1 : 0; i + 2 < pts.length; i++) if (segsMeet(...a, ...q, ...pts[i], ...pts[i + 1])) return true;
  return false;
}

/** Kement yolunu sadeleştirir (Douglas–Peucker) */
export function simplifyPath(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [i, j] = st.pop(), [ax, ay] = pts[i], dx = pts[j][0] - ax, dy = pts[j][1] - ay, L2 = dx * dx + dy * dy;
    let m = -1, md = tol;
    for (let k = i + 1; k < j; k++) {
      const u = L2 ? Math.max(0, Math.min(1, ((pts[k][0] - ax) * dx + (pts[k][1] - ay) * dy) / L2)) : 0;
      const d = Math.hypot(pts[k][0] - ax - u * dx, pts[k][1] - ay - u * dy);
      if (d > md) { md = d; m = k; }
    }
    if (m > 0) { keep[m] = 1; st.push([i, m], [m, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}
