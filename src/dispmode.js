// Gösterim kipleri: FILLMODE (FILL) ve QTEXTMODE (QTEXT). Nesneler değişmez; yalnız ekrana ve kâğıda giden ilkeller dönüştürülür.
// Belge: docs/features/komut-denetimi.md
import { apply, primsBBox } from './geometry.js';

/** Kipler varsayılandaysa null (ek maliyet yok) */
export function displayModes(doc) {
  const h = doc?.header, fill = +(h?.FILLMODE ?? 1) !== 0, qtext = +(h?.QTEXTMODE ?? 0) === 1;
  return fill && !qtext ? null : { fill, qtext, key: (fill ? 1 : 0) + (qtext ? 2 : 0) };
}

const outline = (p, pts, closed = true) => ({ t: 'pl', pts, closed, curve: false, layer: p.layer, color: p.color, lt: 'CONTINUOUS', lw: p.lw, lts: 1, plotStyle: p.plotStyle, noplot: p.noplot });

/** Genişlikli çizginin iki kenarı (gönye birleşimli); kapalıda iki halka, açıkta tek halka */
export function widthOutline(pts, w, closed) {
  const P = [];
  for (let i = 0; i < pts.length; i += 2) { const l = P.at(-1); if (!l || Math.hypot(pts[i] - l[0], pts[i + 1] - l[1]) > 1e-12) P.push([pts[i], pts[i + 1]]); }
  if (closed && P.length > 1 && Math.hypot(P[0][0] - P.at(-1)[0], P[0][1] - P.at(-1)[1]) <= 1e-12) P.pop();
  const n = P.length, h = w / 2;
  if (n < 2) return [];
  const dir = (a, b) => { const x = b[0] - a[0], y = b[1] - a[1], L = Math.hypot(x, y); return [x / L, y / L]; };
  const L = [], R = [];
  for (let i = 0; i < n; i++) {
    const d0 = i || closed ? dir(P[(i - 1 + n) % n], P[i]) : null, d1 = i < n - 1 || closed ? dir(P[i], P[(i + 1) % n]) : null;
    const a = d0 || d1, b = d1 || d0; // normal: gönye doğrultusu, en çok 4 kat (sivri köşe taşmasın)
    let nx = -(a[1] + b[1]), ny = a[0] + b[0]; const q = Math.hypot(nx, ny);
    if (q < 1e-9) { nx = -a[1]; ny = a[0]; } else { const k = Math.min(4, 2 / q); nx = (nx / q) * k; ny = (ny / q) * k; }
    L.push(P[i][0] + nx * h, P[i][1] + ny * h); R.push(P[i][0] - nx * h, P[i][1] - ny * h);
  }
  if (closed) return [L, R];
  const back = []; for (let i = R.length - 2; i >= 0; i -= 2) back.push(R[i], R[i + 1]);
  return [[...L, ...back]];
}

const memo = new WeakMap(); // ilkel dizisi → {key, out}
/**
 * Kipe göre gösterilecek ilkeller. FILL kapalı: taramalar gizlenir, dolu alanlar ve geniş polyline'lar yalnız kenar çizgisiyle görünür.
 * QTEXT açık: yazı yerine çerçevesi çizilir. WIPEOUT ve resimler değişmez.
 */
export function displayPrims(prims, M, type) {
  if (!M || !prims?.length) return prims;
  const c = memo.get(prims);
  if (c && c.key === M.key && c.n === prims.length) return c.out;
  const out = [];
  for (const p of prims) {
    if (p.t === 'fill' && !M.fill) {
      if (type === 'HATCH' || p.hatch !== undefined || p.gradient) continue; // hatch alanı yalnız tarama ilkelinde vardır (blok içindekiler de)
      for (const r of p.rings) out.push(outline(p, r));
    } else if (p.t === 'pl' && p.width > 0 && !M.fill) {
      for (const r of widthOutline(p.pts, p.width, p.closed)) out.push(outline(p, r));
    } else if (p.t === 'text' && M.qtext) {
      const b = primsBBox([{ ...p, x: 0, y: 0, rot: 0 }]); // yazının kendi eksenindeki sınırı, sonra yerine döndürülür
      if (!b) continue;
      const k = Math.cos(p.rot || 0), s = Math.sin(p.rot || 0), m = [k, s, -s, k, p.x, p.y];
      out.push(outline(p, [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].flatMap(([x, y]) => apply(m, x, y))));
    } else out.push(p);
  }
  memo.set(prims, { key: M.key, n: prims.length, out });
  return out;
}
