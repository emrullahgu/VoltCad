// Taranmış resimden çizgi çıkarma (r6): eşikleme → inceltme (Zhang–Suen) → iskelet izleme → sadeleştirme. Saf mantık, DOM yok.
// Kalın çizginin ORTA HATTI elde edilir. Yazı, tarama ve dolu alan tanınmaz (yazı da kısa çizgilere döner). Belge: docs/features/pdf-altlik.md
export const MAX_VEC_PIXELS = 25e6;

/** RGBA → açıklık (0–255), saydam yer beyaz */
export function toGray({ w, h, rgba }) {
  const g = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) { const a = rgba[j + 3] / 255; g[i] = Math.round((0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]) * a + 255 * (1 - a)); }
  return g;
}
/** Otsu eşiği: bu değerin altı (ve kendisi) çizgi sayılır */
export function otsu(g) {
  const H = new Float64Array(256); for (const v of g) H[v]++;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * H[i];
  let wb = 0, sb = 0, best = -1, t0 = 127, t1 = 127;
  for (let i = 0; i < 256; i++) {
    wb += H[i]; if (!wb) continue;
    const wf = g.length - wb; if (!wf) break;
    sb += i * H[i];
    const d = sb / wb - (sum - sb) / wf, v = wb * wf * d * d;
    if (v > best * (1 + 1e-12)) { best = v; t0 = t1 = i; } else if (Math.abs(v - best) <= best * 1e-12) t1 = i; // iki tepe arası düzlük: ortası
  }
  return Math.round((t0 + t1) / 2);
}
/** Zhang–Suen inceltme, yerinde. b: 1 çizgi; kenar pikselleri 0 olmalı */
export function thin(b, w, h) {
  // yalnız boş komşusu olan pikseller silinebilir: her turda sınır listesi gezilir (dolu alanda alan × yarıçap yerine alan kadar iş)
  const N8 = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1], inq = new Uint8Array(b.length);
  let act = [];
  for (let i = 0; i < b.length; i++) if (b[i] && !(b[i - w] && b[i - w + 1] && b[i + 1] && b[i + w + 1] && b[i + w] && b[i + w - 1] && b[i - 1] && b[i - w - 1])) { act.push(i); inq[i] = 1; }
  for (let on = true; on;) {
    on = false;
    for (let s = 0; s < 2; s++) {
      const del = [];
      for (const i of act) {
        const p2 = b[i - w], p3 = b[i - w + 1], p4 = b[i + 1], p5 = b[i + w + 1], p6 = b[i + w], p7 = b[i + w - 1], p8 = b[i - 1], p9 = b[i - w - 1];
        const n = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (n < 2 || n > 6) continue;
        const a = (!p2 && p3) + (!p3 && p4) + (!p4 && p5) + (!p5 && p6) + (!p6 && p7) + (!p7 && p8) + (!p8 && p9) + (!p9 && p2);
        if (a !== 1) continue;
        if (s ? (p2 && p4 && p8) || (p2 && p6 && p8) : (p2 && p4 && p6) || (p4 && p6 && p8)) continue;
        del.push(i);
      }
      if (del.length) { on = true; for (const i of del) b[i] = 0; act = act.filter((i) => b[i]); for (const i of del) for (const d of N8) { const j = i + d; if (b[j] && !inq[j]) { inq[j] = 1; act.push(j); } } }
    }
  }
  return b;
}
/** Douglas–Peucker */
export function simplify(p, tol) {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length), st = [[0, p.length - 1]]; keep[0] = keep[p.length - 1] = 1;
  while (st.length) {
    const [a, b] = st.pop(), dx = p[b][0] - p[a][0], dy = p[b][1] - p[a][1], L = Math.hypot(dx, dy);
    let m = -1, md = tol;
    for (let i = a + 1; i < b; i++) { const d = L ? Math.abs((p[i][0] - p[a][0]) * dy - (p[i][1] - p[a][1]) * dx) / L : Math.hypot(p[i][0] - p[a][0], p[i][1] - p[a][1]); if (d > md) { md = d; m = i; } }
    if (m > 0) { keep[m] = 1; st.push([a, m], [m, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
/** İskelet → yollar. Kavşak pikselleri kümelenir, her küme tek düğümdür (ortalama konum) */
export function trace(b, w) {
  const N8 = [-w, 1, w, -1, -w + 1, w + 1, w - 1, -w - 1], xy = (i) => [i % w, Math.floor(i / w)];
  const nb = (i) => { // köşegen komşu, dik komşuyla zaten bağlıysa sayılmaz
    const o = []; for (let k = 0; k < 4; k++) if (b[i + N8[k]]) o.push(i + N8[k]);
    for (const [d, p, q] of [[4, 0, 1], [5, 1, 2], [6, 2, 3], [7, 3, 0]]) if (b[i + N8[d]] && !b[i + N8[p]] && !b[i + N8[q]]) o.push(i + N8[d]);
    return o;
  };
  const px = []; for (let i = 0; i < b.length; i++) if (b[i]) px.push(i);
  const node = new Map(), nodes = [];
  for (const i of px) {
    if (node.has(i) || nb(i).length < 3) continue;
    const c = [i]; node.set(i, nodes.length);
    for (let k = 0; k < c.length; k++) for (const j of nb(c[k])) if (!node.has(j) && nb(j).length >= 3) { node.set(j, nodes.length); c.push(j); }
    const s = c.map(xy); nodes.push([s.reduce((a, q) => a + q[0], 0) / s.length, s.reduce((a, q) => a + q[1], 0) / s.length]);
  }
  const seen = new Set(), paths = [];
  const walk = (a, first, n0) => {
    const p = [n0 != null ? nodes[n0] : xy(a)]; let prev = a, i = first, end = null;
    for (;;) {
      if (node.has(i)) { end = node.get(i); p.push(nodes[end]); break; }
      seen.add(i); p.push(xy(i));
      const nx = nb(i).filter((j) => j !== prev && !seen.has(j) && !(n0 != null && p.length === 2 && node.get(j) === n0));
      if (!nx.length) break;
      prev = i; i = nx[0];
    }
    paths.push({ p, a: n0 ?? null, b: end });
  };
  for (const [i, n] of node) for (const j of nb(i)) if (!node.has(j) && !seen.has(j)) walk(i, j, n);
  for (const i of px) if (!node.has(i) && !seen.has(i) && nb(i).length <= 1) { seen.add(i); const j = nb(i)[0]; if (j != null) walk(i, j, null); }
  for (const i of px) if (!node.has(i) && !seen.has(i)) { seen.add(i); const j = nb(i)[0]; if (j == null) continue; walk(i, j, null); const q = paths[paths.length - 1].p; q.push(q[0]); } // kapalı halka
  return { paths, nodes };
}
const len = (p) => { let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return s; };
const dirAt = (p, end) => { const k = Math.min(p.length - 1, 12), a = end ? p[p.length - 1] : p[0], b = end ? p[p.length - 1 - k] : p[k], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
/** Kavşaktan düz geçen kollar tek çizgi olur */
function joinThrough(list) {
  const at = new Map();
  list.forEach((e, i) => { for (const [n, end] of [[e.a, 0], [e.b, 1]]) if (n != null) { if (!at.has(n)) at.set(n, []); at.get(n).push({ i, end, d: dirAt(e.p, end) }); } });
  const link = new Map(), key = (i, e) => i * 2 + e;
  for (const arms of at.values()) {
    const c = [];
    for (let i = 0; i < arms.length; i++) for (let j = i + 1; j < arms.length; j++) if (arms[i].i !== arms[j].i) c.push([arms[i].d[0] * arms[j].d[0] + arms[i].d[1] * arms[j].d[1], arms[i], arms[j]]);
    for (const [v, x, y] of c.sort((p, q) => p[0] - q[0])) if (v < -0.94 && !link.has(key(x.i, x.end)) && !link.has(key(y.i, y.end))) { link.set(key(x.i, x.end), [y.i, y.end]); link.set(key(y.i, y.end), [x.i, x.end]); }
  }
  const used = new Set(), out = [];
  const go = (i, from) => { // from: girilen uç
    let p = [];
    while (!used.has(i)) { used.add(i); const q = from ? [...list[i].p].reverse() : list[i].p; p = p.concat(p.length ? q.slice(1) : q); const nx = link.get(key(i, from ? 0 : 1)); if (!nx) break; [i, from] = nx; }
    out.push(p);
  };
  list.forEach((_, i) => { if (!used.has(i) && !link.has(key(i, 0))) go(i, 0); else if (!used.has(i) && !link.has(key(i, 1))) go(i, 1); });
  list.forEach((_, i) => { if (!used.has(i)) go(i, 0); });
  return out;
}
/**
 * @param img {w, h, rgba}
 * @param o {threshold (0–255; boş: otomatik), tol (piksel, 1), minLen (piksel, 8), mask?: (x, y) => bool}
 * @returns {{lines: [[x, y], …][], threshold, ink}} noktalar piksel merkezinde, y aşağı
 */
export function vectorize(img, o = {}) {
  if (!(img.w > 0 && img.h > 0) || img.w * img.h > MAX_VEC_PIXELS) return null;
  const g = toGray(img), th = o.threshold ?? otsu(g), W = img.w + 2, H = img.h + 2, b = new Uint8Array(W * H), min = o.minLen ?? 8;
  let ink = 0;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (g[y * img.w + x] <= th && (!o.mask || o.mask(x, y))) { b[(y + 1) * W + x + 1] = 1; ink++; }
  thin(b, W, H);
  const { paths } = trace(b, W);
  const kept = paths.filter((e) => !((e.a == null) !== (e.b == null) && len(e.p) < min)); // kavşaktan çıkan kısa çapak
  const lines = joinThrough(kept).filter((p) => len(p) >= min).map((p) => simplify(p, o.tol ?? 1).map(([x, y]) => [x - 1, y - 1]));
  return { lines, threshold: th, ink: ink / (img.w * img.h) };
}
