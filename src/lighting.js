// Aydınlatma hesabı: lümen (ortalama aydınlık düzeyi) yöntemi ve ızgara yerleşimi
//   N = E · A / (Φ · UF · MF)          Ē = N · Φ · UF · MF / A
//   Oda indeksi k = 2A / (hm·P) (dikdörtgende L·W / (hm·(L+W)))    hm = tavan yüksekliği − çalışma düzlemi − sarkma
// UF (kullanım faktörü) armatür üreticisinin UF tablosundan k ve yansıtma katsayılarına göre alınmalıdır.

import { t } from './i18n.js';
import { pozitif, sayi } from './karar.js';

/** Tipik bakım edilmiş aydınlık düzeyleri (lx). Proje standardına (TS EN 12464-1) göre doğrulanmalıdır. */
export const LUX_PRESETS = [
  [t('Ofis — yazma, okuma, bilgisayar'), 500], [t('Toplantı odası'), 500], [t('Koridor / dolaşım alanı'), 100], [t('Depo / ardiye'), 100],
  [t('WC / lavabo'), 200], [t('Kapalı otopark (araç yolu)'), 75], [t('Endüstriyel mutfak'), 500], [t('Elektrik / pano odası'), 200], [t('Özel değer'), 0],
];

/** Mahal türü listesinde seçili satır: son seçilen tür (hedefi değiştirilmediyse; "Özel değer" her hedefe uyar), yoksa o hedefin ilk satırı, o da yoksa 0'lı (elle) satır. Aynı lx'te birçok tür vardır */
export function luxPresetIndex(E, room) {
  const at = LUX_PRESETS.findIndex(([l, v]) => l === room && (v === E || !v)), hit = at >= 0 ? at : LUX_PRESETS.findIndex(([, v]) => v === E);
  return hit >= 0 ? hit : Math.max(0, LUX_PRESETS.findIndex(([, v]) => !v));
}

/** Tek odada hesaplanacak en çok armatür: üstü yarım yazılmış Φ ya da yanlış birim demektir (diyalog her tuşta hesaplar) */
export const MAX_LUM = 20000;
/** UF için üst sınır: üstü yüzde girilmiş demektir (program ölçütü, standart değeri değildir) */
const UF_MAX = 2;

function polyArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i += 2) { const j = (i + 2) % ring.length; a += (ring[i] - ring[0]) * (ring[j + 1] - ring[1]) - (ring[j] - ring[0]) * (ring[i + 1] - ring[1]); } // ilk köşeye göre (harita koordinatı)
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
 * @returns {object} errors: hesabı olanaksız kılan girdiler (boş: geçerli). Hata varken N, Ē ve yerleşim verilmez (null / boş);
 *   armatür gücü girilmemişse yalnız Ptot ve W/m² null olur.
 */
export function lumenCalc(o) {
  const r = o.ring;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
  const A = polyArea(r) * o.toM * o.toM;
  const Lm = (x1 - x0) * o.toM, Wm = (y1 - y0) * o.toM;
  const errors = [];
  const H = sayi(o.H), wp = sayi(o.wp), MF = sayi(o.MF);
  const h0 = H == null || wp == null ? null : H - wp - (sayi(o.susp) ?? 0);
  const hm = h0 > 0 ? h0 : null;
  if (H == null || wp == null) errors.push(t('Tavan yüksekliği ve çalışma düzlemi girilmeli'));
  else if (hm == null) errors.push(t('Armatür düzlemi çalışma düzleminin üstünde olmalı (hm = H − wp − sarkma > 0)'));
  if (!(A > 0)) errors.push(t('Alan A tanımlı değil'));
  if (pozitif(o.E) == null) errors.push(t('Hedef Ē > 0 olmalı'));
  if (pozitif(o.phi) == null) errors.push(t('Armatür akısı Φ girilmedi (> 0 olmalı)'));
  if (pozitif(o.UF) == null) errors.push(t('Kullanım faktörü UF girilmedi (> 0 olmalı)'));
  else if (sayi(o.UF) > UF_MAX) errors.push(t('Kullanım faktörü UF = {v} olanaksız: yüzde değil oran girin (ör. 0,6)', { v: String(o.UF) }));
  if (sayi(o.susp) < 0) errors.push(t('Sarkma eksi olamaz'));
  if (!(MF > 0 && MF <= 1)) errors.push(t('Bakım faktörü 0 < MF ≤ 1 olmalı'));
  // yerleşim noktası adet kadar üretilir: olanaksız adet (E ya da Φ birimi yanlış) hesaplanmaz
  if (!errors.length && !((sayi(o.E) * A) / (sayi(o.phi) * sayi(o.UF) * MF) <= MAX_LUM)) errors.push(t('{v} olanaksız büyük — değeri ve birimini denetleyin', { v: 'N = E·A / (Φ·UF·MF)' }));
  let per = 0;
  for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; per += Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]); }
  per *= o.toM;
  // genel oda indeksi 2A/(hm·P): dikdörtgende L·W/(hm·(L+W)) ile aynı, L biçimli odada da doğru; kBox: dış ölçülerden
  const k = hm != null && per > 0 ? (2 * A) / (hm * per) : null, kBox = hm != null && Lm + Wm > 0 ? (Lm * Wm) / (hm * (Lm + Wm)) : null;
  if (errors.length) return { errors, A, Lm, Wm, hm, k, kBox, Nreq: null, N: null, n: 0, Eavg: null, Ptot: null, wpm2: null, wpm2_100lx: null, points: [], nx: 0, ny: 0, sx: 0, sy: 0, sxm: null, sym: null };
  const eff = sayi(o.phi) * sayi(o.UF) * MF;
  const Nreq = (sayi(o.E) * A) / eff;
  const N = Math.max(1, Math.ceil(Nreq - 1e-9));
  const layout = gridLayout(r, [x0, y0, x1, y1], N);
  const n = layout.points.length;
  const Eavg = (n * eff) / A;
  const P = pozitif(o.P), Ptot = P != null ? n * P : null;
  return { errors, A, Lm, Wm, hm, k, kBox, Nreq, N, n, Eavg, Ptot, wpm2: Ptot != null ? Ptot / A : null, wpm2_100lx: Ptot != null && Eavg ? (Ptot / A / Eavg) * 100 : null, ...layout, sxm: layout.sx * o.toM, sym: layout.sy * o.toM };
}

/** En az N noktalı, odaya oranlı ızgara; dikdörtgen olmayan odada iç noktalar süzülür */
export function gridLayout(ring, [x0, y0, x1, y1], N) {
  const L = x1 - x0, W = y1 - y0;
  const build = (nx, ny) => {
    const sx = L / nx, sy = W / ny, pts = [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { const x = x0 + sx * (i + 0.5), y = y0 + sy * (j + 0.5); if (inside(x, y, ring)) pts.push([x, y]); }
    return { points: pts, nx, ny, sx, sy };
  };
  // build(nx, ny).points.length — nokta nokta değil satır satır sayılır (büyük alanda diyalog her tuşta donmasın)
  const count = (nx, ny) => {
    const sx = L / nx, sy = W / ny, rows = Array.from({ length: ny }, () => []);
    const yOf = (j) => y0 + sy * (j + 0.5);
    // kenar → kestiği satırlar (inside ile aynı kural: alt uç dahil, üst uç hariç)
    for (let i = 0, p = ring.length - 2; i < ring.length; p = i, i += 2) {
      const xi = ring[i], yi = ring[i + 1], xj = ring[p], yj = ring[p + 1];
      if (yi === yj) continue;
      const a = Math.min(yi, yj), b = Math.max(yi, yj);
      for (let j = Math.max(0, Math.floor((a - y0) / sy) - 1); j < ny && yOf(j) < b; j++) if (yOf(j) >= a) rows[j].push(((xj - xi) * (yOf(j) - yi)) / (yj - yi) + xi);
    }
    let n = 0;
    for (const c of rows) {
      if (c.length > 1) c.sort((u, v) => v - u);
      for (let k = 0; k < c.length; k++) {
        let m = Math.min(nx, Math.max(0, Math.round((c[k] - x0) / sx))); // x < c olan sütun sayısı
        while (m > 0 && !(x0 + sx * (m - 0.5) < c[k])) m--;
        while (m < nx && x0 + sx * (m + 0.5) < c[k]) m++;
        n += k % 2 ? -m : m;
      }
    }
    return n;
  };
  const maxN = Math.max(4, N * 3 + 4), fill = L > 0 && W > 0 ? polyArea(ring) / (L * W) : 0; // fill: odanın dış ölçülerini doldurma oranı
  const score = (n, nx, ny) => { const r = Math.max((L / nx) / (W / ny), (W / ny) / (L / nx)); return n + (r > 1.67 ? 1000 : 0) + (r - 1) * 0.1; };
  // içerideki nokta ≤ alan / göz alanı + kenarların geçtiği göz sayısı: bu sınırla N'ye ulaşamayacak satır sayıları sayılmadan geçilir
  let Dx = 0, Dy = 0;
  for (let i = 0, p = ring.length - 2; i < ring.length; p = i, i += 2) { Dx += Math.abs(ring[i] - ring[p]); Dy += Math.abs(ring[i + 1] - ring[p + 1]); }
  const slack = ring.length * 1.5 + 2; // köşe başına 3
  const search = (limit) => {
    let best = null, bestScore = Infinity, bound = Infinity;
    const tryNx = (nx) => {
      const lo = Math.max(Math.ceil(N / nx), Math.floor((N - (Dx * nx) / L - slack) / (nx * fill + Dy / W))), hi = Math.min(maxN, Math.floor(limit / nx));
      if (lo > hi) return null;
      // alt sınır: en az N nokta ve [lo, hi] içindeki en iyi aralık oranı; eldeki en iyiyi geçemeyecek sütun sayısı atlanır
      const low = score(N, nx, Math.min(hi, Math.max(lo, (nx * W) / L)));
      if (low >= bestScore || low > bound) return null;
      for (let ny = lo; ny <= hi; ny++) {
        const n = count(nx, ny);
        if (n >= N) return { ny, s: score(n, nx, ny) }; // aynı nx için daha büyük ny gereksiz
      }
      return null;
    };
    // önce kareye yakın aralıklı bir aday: iyi bir üst sınır, uç oranların sayılmasını önler (sonucu değiştirmez)
    // (L, U biçimli odada ızgaranın yalnız fill kadarı içeridedir: sütun sayısı ona göre de denenir)
    const near = (k) => Math.min(maxN, Math.max(1, Math.round(Math.sqrt((N * k * L) / W) || 1))), full = near(1), part = near(1 / fill);
    for (const nx of new Set([full, Math.min(maxN, full + 1), part, Math.min(maxN, part + 1), Math.min(maxN, Math.ceil(part * 1.1))])) bound = Math.min(bound, tryNx(nx)?.s ?? Infinity);
    for (let nx = 1; nx <= maxN; nx++) {
      const r = tryNx(nx);
      if (r && r.s < bestScore) { bestScore = r.s; best = [nx, r.ny]; }
    }
    return best;
  };
  // dış ölçülerinin küçük bölümünü dolduran odada (eğik ya da ince L biçimli koridor) nx·ny ≈ N aranması sonuç vermez:
  // eşit aralığa yakın ızgara, içeride N nokta kalana kadar sıklaştırılır
  // (az armatürde tam arama hızlıdır; önce o denenir)
  let best = fill > 0.18 || N <= 200 ? search(maxN * 2) : null;
  if (!best && fill > 1e-4) {
    const n0 = Math.sqrt(((N / fill) * L) / W);
    let bestScore = Infinity;
    for (let k = 0; k <= 40; k++) {
      const nx = Math.max(1, Math.round(n0 * (0.6 + k * 0.04))), nyEq = Math.max(1, Math.round((nx * W) / L)), hi = Math.max(nyEq + 2, Math.floor(nyEq * 1.6));
      for (let ny = Math.max(1, Math.ceil(nyEq * 0.6)); ny <= hi; ny += Math.max(1, Math.floor(nyEq / 50))) {
        const n = count(nx, ny);
        if (n < N) continue;
        const s = score(n, nx, ny);
        if (s < bestScore) { bestScore = s; best = [nx, ny]; }
        break;
      }
    }
  }
  return best ? build(best[0], best[1]) : { points: [], nx: 0, ny: 0, sx: 0, sy: 0 };
}
