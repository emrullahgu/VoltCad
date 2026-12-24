// Aydınlatma hesabı: lümen (ortalama aydınlık düzeyi) yöntemi ve ızgara yerleşimi
//   N = E · A / (Φ · UF · MF)          Ē = N · Φ · UF · MF / A
//   Oda indeksi k = 2A / (hm·P) (dikdörtgende L·W / (hm·(L+W)))    hm = tavan yüksekliği − çalışma düzlemi − sarkma
// UF (kullanım faktörü) armatür üreticisinin UF tablosundan k ve yansıtma katsayılarına göre alınmalıdır.

import { t } from './i18n.js';

/** Tipik bakım edilmiş aydınlık düzeyleri (lx). Proje standardına (TS EN 12464-1) göre doğrulanmalıdır. */
export const LUX_PRESETS = [
  [t('Ofis — yazma, okuma, bilgisayar'), 500], [t('Toplantı odası'), 500], [t('Koridor / dolaşım alanı'), 100], [t('Depo / ardiye'), 100],
  [t('WC / lavabo'), 200], [t('Kapalı otopark (araç yolu)'), 75], [t('Endüstriyel mutfak'), 500], [t('Elektrik / pano odası'), 200], [t('Özel değer'), 0],
];

function polyArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i += 2) { const j = (i + 2) % ring.length; a += ring[i] * ring[j + 1] - ring[j] * ring[i + 1]; }
  return Math.abs(a) / 2;
}
function inside(x, y, r) {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/**
 * @param {object} o
 * @param {number[]} o.ring oda sınırı (çizim birimi, düz dizi)
 * @param {number} o.toM çizim birimi -> metre
 * @param {number} o.H tavan yüksekliği (m)  @param {number} o.wp çalışma düzlemi (m)  @param {number} o.susp sarkma (m)
 * @param {number} o.E hedef Ē (lx)  @param {number} o.phi armatür akısı (lm)  @param {number} o.P armatür gücü (W)
 * @param {number} o.UF  @param {number} o.MF
 */
export function lumenCalc(o) {
  const r = o.ring;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
  const A = polyArea(r) * o.toM * o.toM;
  const Lm = (x1 - x0) * o.toM, Wm = (y1 - y0) * o.toM;
  const hm = Math.max(0.1, o.H - o.wp - (o.susp || 0));
  let per = 0;
  for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; per += Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]); }
  per *= o.toM;
  // genel oda indeksi 2A/(hm·P): dikdörtgende L·W/(hm·(L+W)) ile aynı, L biçimli odada da doğru; kBox: dış ölçülerden
  const k = per > 0 ? (2 * A) / (hm * per) : 0, kBox = (Lm * Wm) / (hm * (Lm + Wm));
  const eff = o.phi * o.UF * o.MF;
  // geçersiz girdi: 'hm' armatür çalışma düzleminin altında / üzerinde değil, 'akı' Φ·UF·MF ya da Ē sıfır (sonuç kullanılmaz)
  const bad = !(o.H - o.wp - (o.susp || 0) > 0) ? 'hm' : !(eff > 0) || !(o.E > 0) ? 'akı' : null;
  const Nreq = eff > 0 ? (o.E * A) / eff : 0;
  const N = Math.max(1, Math.ceil(Nreq - 1e-9));
  const layout = gridLayout(r, [x0, y0, x1, y1], N);
  const n = layout.points.length;
  const Eavg = (n * eff) / A;
  const Ptot = n * (o.P || 0);
  return { bad, A, Lm, Wm, hm, k, kBox, Nreq, N, n, Eavg, Ptot, wpm2: A ? Ptot / A : 0, wpm2_100lx: A && Eavg ? (Ptot / A / Eavg) * 100 : 0, ...layout, sxm: layout.sx * o.toM, sym: layout.sy * o.toM };
}

/** En az N noktalı, odaya oranlı ızgara; dikdörtgen olmayan odada iç noktalar süzülür */
export function gridLayout(ring, [x0, y0, x1, y1], N) {
  const L = x1 - x0, W = y1 - y0;
  const build = (nx, ny) => {
    const sx = L / nx, sy = W / ny, pts = [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { const x = x0 + sx * (i + 0.5), y = y0 + sy * (j + 0.5); if (inside(x, y, ring)) pts.push([x, y]); }
    return { points: pts, nx, ny, sx, sy };
  };
  let best = null, bestScore = Infinity;
  const maxN = Math.max(4, N * 3 + 4);
  for (let nx = 1; nx <= maxN; nx++) {
    for (let ny = 1; ny <= maxN; ny++) {
      if (nx * ny > maxN * 2) break;
      const g = build(nx, ny);
      if (g.points.length < N) continue;
      const ratio = Math.max(g.sx / g.sy, g.sy / g.sx);
      // en az armatür; aralık oranı 1,67'yi aşarsa ceza
      const score = g.points.length + (ratio > 1.67 ? 1000 : 0) + (ratio - 1) * 0.1;
      if (score < bestScore) { bestScore = score; best = g; }
      break; // aynı nx için daha büyük ny gereksiz
    }
  }
  return best || { points: [], nx: 0, ny: 0, sx: 0, sy: 0 };
}
