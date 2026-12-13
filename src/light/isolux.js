// Eş aydınlık (izolüks) eğrisi iyileştirmeleri: Chaikin köşe kesme yumuşatması, eğri üstünde (eğriye teğet döndürülmüş)
// etiketler ve etiket boşlukları, otomatik düzeyler (yuvarlak adımlar + Ē + 0,6·Ē), düzeye göre renk/çizgi kalınlığı.
// Eğrilerin kendisi src/photometry.js isolines (marching squares) çıktısıdır; bu modül yalnız sunumu iyileştirir. DOM yok.
//
// Chaikin (1974): her [P_i, P_i+1] kenarı Q = ¾P_i + ¼P_i+1 ve R = ¼P_i + ¾P_i+1 noktalarıyla değiştirilir; k tekrar
// sonunda eğri ikinci derece B-spline'a yakınsar. Açık eğrinin uç noktaları (alan sınırındaki uçlar) korunur. Yumuşatma
// eğriyi en çok yarım ızgara aralığı mertebesinde kaydırır; değerler değişmez, yalnız çizim görünümü iyileşir.
// 0,6·Ē düzeyi: TS EN 12464-1:2021 tablolarındaki düzgünlük sütununda sık görülen U0 = 0,60 sınırına karşılık gelir
// (U0 = Emin/Ē; çizgi, bu sınırın altına düşen bölgeleri gösterir). Madde/tablo numarası standardın yürürlükteki
// sürümünden doğrulanmalıdır; düzey oranı kullanıcı tarafından değiştirilebilir.
import { niceLevels } from '../photometry.js';
import { fmtVal } from './falsecolor.js';

/**
 * Chaikin yumuşatması. @param {number[][]} pts @param {boolean} closed @param {number} iter tekrar sayısı (0…6)
 * @returns {number[][]}
 */
export function chaikin(pts, closed = false, iter = 2) {
  let P = pts.map((p) => [p[0], p[1]]);
  iter = Math.max(0, Math.min(6, Math.round(iter)));
  for (let k = 0; k < iter; k++) {
    const n = P.length;
    if (n < 3) return P;
    const out = [];
    if (!closed) out.push(P[0]);
    const m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const a = P[i], b = P[(i + 1) % n];
      out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    if (!closed) out.push(P[n - 1]);
    P = out;
  }
  return P;
}

/** Ardışık yinelenen (ya da tol'den yakın) noktaları atar */
export function dedupe(pts, tol = 1e-12) {
  const out = [];
  for (const p of pts) { const q = out[out.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > tol) out.push(p); }
  return out;
}

/** Çoklu çizgi uzunluğu (kapalıysa kapanış kenarı dahil) */
export function polyLength(pts, closed = false) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  if (closed && pts.length > 2) L += Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
  return L;
}

/** Yay uzunluğu s'deki nokta ve teğet açısı (radyan) */
export function pointAt(pts, s, closed = false) {
  const P = closed ? [...pts, pts[0]] : pts;
  let acc = 0;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + l >= s || i === P.length - 1) {
      const t = l > 0 ? Math.min(1, Math.max(0, (s - acc) / l)) : 0;
      return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, ang: Math.atan2(b[1] - a[1], b[0] - a[0]), i };
    }
    acc += l;
  }
  return { x: P[0][0], y: P[0][1], ang: 0, i: 0 };
}

/** Yazının okunur kalması için açı (−90°, 90°] aralığına getirilir */
export function readableAngle(a) {
  let r = Math.atan2(Math.sin(a), Math.cos(a));
  if (r > Math.PI / 2 + 1e-9) r -= Math.PI;
  else if (r <= -Math.PI / 2 + 1e-9) r += Math.PI;
  return r;
}

/**
 * Etiket yerleri: uzunluk boyunca eşit aralıklı (spacing), en az bir; çizgi etiket boşluğunun 2 katından kısaysa yok.
 * @returns {{s:number, x:number, y:number, rot:number}[]}
 */
export function labelSpots(pts, closed, { spacing = 10, gap = 1, maxPerLine = 50 } = {}) {
  const L = polyLength(pts, closed);
  if (!(L > 2 * gap) || pts.length < 2) return [];
  const n = Math.max(1, Math.min(maxPerLine, Math.floor(L / Math.max(spacing, 1e-12))));
  const out = [];
  for (let k = 0; k < n; k++) {
    const s = ((k + 0.5) * L) / n;
    const p = pointAt(pts, s, closed);
    out.push({ s, x: p.x, y: p.y, rot: readableAngle(p.ang) });
  }
  return out;
}

/** [s0, s1] yay aralığındaki alt çoklu çizgi (açık) */
function subPath(P, cum, s0, s1) {
  const out = [];
  const at = (s) => {
    let i = 1; while (i < cum.length - 1 && cum[i] < s) i++;
    const l = cum[i] - cum[i - 1], t = l > 0 ? (s - cum[i - 1]) / l : 0;
    return [P[i - 1][0] + (P[i][0] - P[i - 1][0]) * t, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t];
  };
  out.push(at(s0));
  for (let i = 1; i < P.length - 1; i++) if (cum[i] > s0 && cum[i] < s1) out.push(P[i]);
  out.push(at(s1));
  return dedupe(out);
}

/**
 * Çizgiyi etiket boşluklarından keser (her etiket merkezinin iki yanında gap/2). Kapalı çizgide başlangıçtan geçen parça
 * birleştirilir. @returns {number[][][]} açık parçalar
 */
export function cutGaps(pts, closed, spots, gap) {
  if (!spots.length) return [closed ? [...pts, pts[0]] : pts];
  const P = closed ? [...pts, pts[0]] : pts;
  const cum = [0];
  for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const L = cum[cum.length - 1];
  const holes = spots.map((sp) => [Math.max(0, sp.s - gap / 2), Math.min(L, sp.s + gap / 2)]).sort((a, b) => a[0] - b[0]);
  const pieces = [];
  let s = 0;
  for (const [a, b] of holes) { if (a > s + 1e-12) pieces.push([s, a]); s = Math.max(s, b); }
  if (L > s + 1e-12) pieces.push([s, L]);
  const out = pieces.map(([a, b]) => subPath(P, cum, a, b)).filter((q) => q.length >= 2);
  // kapalı çizgide ilk ve son parça başlangıç noktasında birleşir (boşluk yoksa)
  if (closed && out.length > 1 && pieces[0][0] === 0 && pieces[pieces.length - 1][1] === L) {
    const last = out.pop();
    out[0] = dedupe([...last, ...out[0]]);
  }
  return out;
}

/**
 * Otomatik düzeyler: 1–2–5 adımlı yuvarlak düzeyler + Ē (ortalama) + oran·Ē (varsayılan 0,6). Emin < düzey < Emax olanlar.
 * Özel düzeylere aralığın %3'ünden yakın yuvarlak düzeyler atılır.
 * @returns {{level:number, kind:'nice'|'avg'|'uni'}[]}
 */
export function autoLevels({ Emin, Emax, Eavg }, { count = 5, withAvg = true, ratio = 0.6 } = {}) {
  if (!(Emax > Emin)) return [];
  const special = [];
  if (withAvg && Eavg > Emin && Eavg < Emax) special.push({ level: Eavg, kind: 'avg' });
  if (withAvg && ratio > 0 && ratio * Eavg > Emin && ratio * Eavg < Emax) special.push({ level: ratio * Eavg, kind: 'uni' });
  const tol = (Emax - Emin) * 0.03;
  const nice = niceLevels(Emin, Emax, count).filter((v) => !special.some((s) => Math.abs(s.level - v) < tol)).map((level) => ({ level, kind: 'nice' }));
  return [...nice, ...special].sort((a, b) => a.level - b.level);
}

/** Etiket metni genişliği tahmini (çizim birimi): ortalama karakter genişliği ≈ 0,7·h */
export const textWidth = (s, h) => String(s).length * 0.7 * h;

/**
 * İyileştirilmiş eş aydınlık eğrisi nesneleri: yumuşatılmış LWPOLYLINE parçaları, eğri üstü döndürülmüş TEXT etiketleri
 * (etiket boşluklu), düzeye göre renk (colorOf(level) → [r,g,b] | null: katman rengi) ve kalınlık (Ē 0,50 mm, 0,6·Ē 0,35 mm).
 * @param {{level:number, kind?:string, lines:{pts:number[][], closed:boolean}[]}[]} contours
 * @param {{layer?:string, textHeight?:number, smooth?:number, labels?:boolean, spacing?:number, unit?:string, colorOf?:Function, breakLines?:boolean}} o
 */
export function contourEntities(contours, { layer = 'E-AYD-IZOLUKS', textHeight = 0.1, smooth = 2, labels = true, spacing = null, unit = '', colorOf = null, breakLines = true } = {}) {
  const ents = [];
  const th = textHeight;
  const sp = spacing > 0 ? spacing : th * 40;
  for (const c of contours) {
    const txt = `${fmtVal(c.level)}${unit ? ' ' + unit : ''}`;
    const gap = textWidth(txt, th) + th * 0.8;
    const rgb = colorOf ? colorOf(c.level) : null;
    const col = rgb ? { colorIndex: 257, color: ((rgb[0] & 255) << 16) | ((rgb[1] & 255) << 8) | (rgb[2] & 255) } : { colorIndex: 256 };
    const lw = c.kind === 'avg' ? { lineweight: 50 } : c.kind === 'uni' ? { lineweight: 35 } : {};
    for (const ln of c.lines) {
      if (!ln.pts || ln.pts.length < 2) continue;
      const pts = dedupe(chaikin(ln.pts, ln.closed, smooth));
      const spots = labels ? labelSpots(pts, ln.closed, { spacing: sp, gap }) : [];
      if (breakLines && spots.length) {
        for (const piece of cutGaps(pts, ln.closed, spots, gap)) ents.push({ type: 'LWPOLYLINE', layer, ...col, ...lw, flag: 0, constantWidth: 0, vertices: piece.map(([x, y]) => ({ x, y, bulge: 0 })) });
      } else {
        ents.push({ type: 'LWPOLYLINE', layer, ...col, ...lw, flag: ln.closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
      }
      for (const s of spots) {
        ents.push({ type: 'TEXT', layer, ...col, text: txt, startPoint: { x: s.x, y: s.y, z: 0 }, endPoint: { x: s.x, y: s.y, z: 0 }, textHeight: th, rotation: s.rot, xScale: 1, halign: 1, valign: 2, styleName: 'Standard' });
      }
    }
  }
  return ents;
}
