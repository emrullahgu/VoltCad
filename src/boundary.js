// İç noktadan kapalı sınır bulma (AutoCAD BHATCH "iç nokta seç" benzeri).
// Görünür çizgi parçaları kesişimlerinden bölünür, düzlemsel graf kurulur ve noktayı içeren yüz izlenir.
import { clipInfs, infRegion } from './infline.js'; // XLINE / RAY

/**
 * @returns {number[]|null} düz halka [x0,y0,x1,y1,...] (CCW) veya bulunamazsa null
 */
export function findBoundary(doc, px, py, region, maxSegs = 40000) {
  // 1) parçaları topla
  const segs = [];
  const wide = infRegion(region);
  const ids = doc.query(region[0], region[1], region[2], region[3]);
  for (const id of ids) {
    const it = doc.items.get(id);
    if (!(it?.bbox || it?.inf) || !doc.isVisible(it)) continue;
    for (const p of clipInfs(it.prims, wide)) {
      if (!doc.primVisible(p) || (p.ph && p.tc)) continue; // u2-2-ole-onizleme-fix: OLE önizleme içeriği sınır değil (yalnız çerçeve)
      const rings = p.t === 'pl' && !p.point ? [[p.pts, p.closed]] : p.t === 'fill' && !p.hatch ? p.rings.map((r) => [r, true]) : [];
      for (const [r, closed] of rings) {
        const n = r.length;
        for (let i = 0; i + 3 < n; i += 2) segs.push([r[i], r[i + 1], r[i + 2], r[i + 3]]);
        if (closed && n >= 6) segs.push([r[n - 2], r[n - 1], r[0], r[1]]);
      }
      if (segs.length > maxSegs) return null;
    }
  }
  if (segs.length < 3) return null;
  const diag = Math.hypot(region[2] - region[0], region[3] - region[1]) || 1;
  const eps = diag * 1e-9;

  // 2) kesişimler (ızgara kovaları)
  const N = segs.length;
  const cell = diag / Math.max(8, Math.sqrt(N));
  const grid = new Map();
  segs.forEach((s, i) => {
    const i0 = Math.floor(Math.min(s[0], s[2]) / cell), i1 = Math.floor(Math.max(s[0], s[2]) / cell);
    const j0 = Math.floor(Math.min(s[1], s[3]) / cell), j1 = Math.floor(Math.max(s[1], s[3]) / cell);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) { (grid.get('big') || grid.set('big', []).get('big')).push(i); return; }
    for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) { const k = a + ',' + b; (grid.get(k) || grid.set(k, []).get(k)).push(i); }
  });
  const params = segs.map(() => [0, 1]);
  const done = new Set();
  const big = grid.get('big') || [];
  const testPair = (i, j) => {
    if (i === j) return;
    const key = i < j ? i * N + j : j * N + i;
    if (done.has(key)) return; done.add(key);
    const a = segs[i], b = segs[j];
    const d1x = a[2] - a[0], d1y = a[3] - a[1], d2x = b[2] - b[0], d2y = b[3] - b[1];
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) < 1e-18) return;
    const u = ((b[0] - a[0]) * d2y - (b[1] - a[1]) * d2x) / den, v = ((b[0] - a[0]) * d1y - (b[1] - a[1]) * d1x) / den;
    const tu = 1e-9;
    if (u < -tu || u > 1 + tu || v < -tu || v > 1 + tu) return;
    params[i].push(Math.min(1, Math.max(0, u))); params[j].push(Math.min(1, Math.max(0, v)));
  };
  for (const [k, list] of grid) {
    if (k === 'big') continue;
    for (let x = 0; x < list.length; x++) { for (let y = x + 1; y < list.length; y++) testPair(list[x], list[y]); for (const b of big) testPair(list[x], b); }
  }
  for (let x = 0; x < big.length; x++) for (let y = x + 1; y < big.length; y++) testPair(big[x], big[y]);

  // 3) graf
  const vid = new Map(), V = [];
  const vertex = (x, y) => {
    const k = Math.round(x / eps) + ',' + Math.round(y / eps);
    let id = vid.get(k);
    if (id === undefined) { id = V.length; vid.set(k, id); V.push([x, y]); }
    return id;
  };
  const adj = new Map();
  const edgeSet = new Set();
  const addEdge = (a, b) => {
    if (a === b) return;
    const k = a < b ? a + '_' + b : b + '_' + a;
    if (edgeSet.has(k)) return; edgeSet.add(k);
    (adj.get(a) || adj.set(a, []).get(a)).push(b);
    (adj.get(b) || adj.set(b, []).get(b)).push(a);
  };
  segs.forEach((s, i) => {
    const ts = [...new Set(params[i].map((t) => +t.toFixed(12)))].sort((p, q) => p - q);
    let prev = vertex(s[0] + (s[2] - s[0]) * ts[0], s[1] + (s[3] - s[1]) * ts[0]);
    for (let k = 1; k < ts.length; k++) {
      const cur = vertex(s[0] + (s[2] - s[0]) * ts[k], s[1] + (s[3] - s[1]) * ts[k]);
      addEdge(prev, cur); prev = cur;
    }
  });
  // açıya göre sırala
  const sorted = new Map();
  for (const [v, list] of adj) {
    const [vx, vy] = V[v];
    sorted.set(v, list.map((w) => ({ w, a: Math.atan2(V[w][1] - vy, V[w][0] - vx) })).sort((p, q) => p.a - q.a).map((o) => o.w));
  }

  // 4) sağa ışın: en yakın kenar
  let best = null, bx = Infinity;
  for (const [a, list] of adj) for (const b of list) {
    if (b < a) continue;
    const [x1, y1] = V[a], [x2, y2] = V[b];
    if ((y1 <= py) === (y2 <= py)) continue;
    const x = x1 + ((py - y1) * (x2 - x1)) / (y2 - y1);
    if (x > px && x < bx) { bx = x; best = [a, b]; }
  }
  if (!best) return null;
  let [u, v] = best;
  // P kenarın solunda olmalı
  const cross = (V[v][0] - V[u][0]) * (py - V[u][1]) - (V[v][1] - V[u][1]) * (px - V[u][0]);
  if (cross < 0) [u, v] = [v, u];

  // 5) yüz izleme (her köşede en sola dönüş)
  const start = [u, v];
  const ring = [];
  let steps = 0;
  do {
    ring.push(V[u][0], V[u][1]);
    const list = sorted.get(v);
    const idx = list.indexOf(u);
    const next = list[(idx - 1 + list.length) % list.length];
    u = v; v = next;
    if (++steps > 200000) return null;
  } while (!(u === start[0] && v === start[1]));

  // 6) doğrula: CCW ve nokta içeride
  let area = 0;
  for (let i = 0; i < ring.length; i += 2) { const j = (i + 2) % ring.length; area += ring[i] * ring[j + 1] - ring[j] * ring[i + 1]; }
  if (area <= 0) return null;
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside ? simplify(ring) : null;
}

/** Ardışık doğrusal köşeleri ve sıfır uzunluklu parçaları temizler */
function simplify(r) {
  const pts = [];
  for (let i = 0; i < r.length; i += 2) pts.push([r[i], r[i + 1]]);
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = out.length ? out[out.length - 1] : pts[pts.length - 1], b = pts[i], c = pts[(i + 1) % pts.length];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const L = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    if (Math.abs(cr) / L < 1e-9 * L && ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) >= 0) continue;
    out.push(b);
  }
  return out.flat();
}
