// PDFIMPORT (Dalga 2): vektörel PDF → CAD nesneleri, AutoCAD PDFIMPORT'a yakın davranış.
//  - PDF isteğe bağlı içerik grupları (OCG, "PDF katmanları") → çizim katmanları (pdf.js getOptionalContentConfig +
//    işaretli içerik "OC" operatörleri, beginMarkedContentProps)
//  - Bezier eğrilerinden yay / daire / elips tanıma (toleranslı uydurma) → ARC / CIRCLE / ELLIPSE, karma yollarda
//    LWPOLYLINE bulge'ı; ayrıca çokgenle yaklaşık çizilmiş (tesselasyonlu) daire/yay tanıma
//  - çizgi kalınlığı → lineweight, renk → ACI / gerçek renk, kesik çizgi deseni → çizgi tipi (LTYPE)
//  - uç uca değen parçaların polyline olarak birleştirilmesi (yalnız iki ucun buluştuğu düğümlerde)
//  - yazılar: boyut, dönme, genişlik oranı, renk ve OCG katmanı; düz dolgular → HATCH SOLID
//  - sayfa aralığı (çok sayfa yan yana), ölçek 1:N, ekleme noktası ve dönme
// Saf modül (DOM yok). pdf.js dışarıdan verilir (tarayıcıda pdfimport.js/loadPdfjs, testte legacy derleme).
// Algoritmalar ders kitabı yöntemleridir (yeniden yazıldı, kod kopyalanmadı):
//   daire: üç nokta çevrel çemberi + Gauss–Newton geometrik en küçük kareler (Kåsa 1976; Chernov 2010, "Circular and
//          Linear Regression", bölüm 4); elips: A + C = 1 kısıtlı cebirsel konik uydurma (Bookstein 1979 / Fitzgibbon 1999
//          ailesi) + radyal sapma denetimi; kübik Bezier: PDF 32000-1:2008 §8.5.2.2; işaretli içerik: §14.6, OCG: §8.11.
import { tameAngle } from './angle.js'; // Ü7
import { unitToMeter } from './calc.js';
import { LW_TABLE } from './geometry.js';
import { ACI } from './colors.js';
import { t, tOut } from './i18n.js';
import { meet, relate, boxOf, clipStroke, clipFill } from './pdfclip.js'; // r6

const TAU = Math.PI * 2;
const PT_MM = 25.4 / 72; // 1 punto = 0,3528 mm

// ---------------------------------------------------------------- matris yardımcıları
export const mulM = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const detM = (m) => m[0] * m[3] - m[1] * m[2];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const normA = (a) => { a %= TAU; return a < 0 ? a + TAU : a; };
const wrapPi = (v) => { let a = tameAngle(v); while (a > Math.PI) a -= TAU; while (a <= -Math.PI) a += TAU; return a; };

// ---------------------------------------------------------------- seçenekler
/**
 * PDFIMPORTFILTER bitleri — AutoCAD ile aynı DIŞLAMA anlamı (bit 1 ise o içerik ALINMAZ): 1 vektörel geometri,
 * 2 TrueType/yazı, 4 düz dolgular, 8 raster resimler (VoltCAD raster almaz; AutoCAD ilk değeri 8). VoltCAD ek bitleri
 * (yine "1 = kapalı"): 16 çizgi kalınlığı uygulanmaz, 32 doğru/yay birleştirilmez, 64 düz dolgu taramaya çevrilmez
 * (kapalı çizgi olur), 128 Bezier yay/daire/elips tanınmaz, 256 kesik çizgi → çizgi tipi yapılmaz, 512 çokgenle
 * çizilmiş daire/yay tanınmaz. Varsayılan 8: raster dışında her şey açık.
 */
export const FILTER = { NO_GEOMETRY: 1, NO_TEXT: 2, NO_FILLS: 4, NO_RASTER: 8, NO_LINEWEIGHT: 16, NO_JOIN: 32, NO_HATCH: 64, NO_ARCS: 128, NO_LINETYPES: 256, NO_TESS: 512 };
export const DEFAULT_FILTER = FILTER.NO_RASTER;
export const FILTER_MAX = 1023;
/** PDFIMPORTLAYERS: 0 PDF katmanları (OCG, AutoCAD gibi "PDF_" önekli), 1 nesne türü katmanları, 2 geçerli katman
 *  (AutoCAD), 3 renge göre (VoltCAD), 4 adı verilen tek katman (VoltCAD) */
export const LAYER_MODES = ['ocg', 'type', 'current', 'color', 'single'];

/** PDFIMPORTFILTER değerini seçeneklere çevirir */
export function filterToOptions(f) {
  f = f | 0;
  const on = (b) => !(f & b);
  return { vectors: on(FILTER.NO_GEOMETRY), text: on(FILTER.NO_TEXT), solidFills: on(FILTER.NO_FILLS), fills: on(FILTER.NO_HATCH), lineweights: on(FILTER.NO_LINEWEIGHT), join: on(FILTER.NO_JOIN), arcs: on(FILTER.NO_ARCS), linetypes: on(FILTER.NO_LINETYPES), tessArcs: on(FILTER.NO_TESS) };
}
/** Seçeneklerden PDFIMPORTFILTER değeri (raster her zaman dışlanır: bit 8) */
export function optionsToFilter(o) {
  let f = FILTER.NO_RASTER;
  if (o.vectors === false) f |= FILTER.NO_GEOMETRY;
  if (o.text === false) f |= FILTER.NO_TEXT;
  if (o.solidFills === false) f |= FILTER.NO_FILLS;
  if (o.fills === false) f |= FILTER.NO_HATCH;
  if (o.lineweights === false) f |= FILTER.NO_LINEWEIGHT;
  if (o.join === false) f |= FILTER.NO_JOIN;
  if (o.arcs === false) f |= FILTER.NO_ARCS;
  if (o.linetypes === false) f |= FILTER.NO_LINETYPES;
  if (o.tessArcs === false) f |= FILTER.NO_TESS;
  return f;
}

/** "1-3, 5, 8-" / "*" / "tümü" biçimli sayfa aralığı → artan, tekrarsız sayfa numaraları (1..n) */
export function parsePageRange(s, n, limit = Infinity, strict = false) { // strict: aralıkta sayfa yoksa [] (yoksa 1. sayfa)
  if (Array.isArray(s)) return [...new Set(s.map((v) => v | 0).filter((v) => v >= 1 && v <= n))].sort((a, b) => a - b);
  if (typeof s === 'number') return [Math.min(Math.max(1, s | 0), n)];
  const str = String(s ?? '').trim().toLowerCase();
  if (!str) return [1];
  if (str === '*' || str === 'all' || str === 'tümü' || str === 'tumu' || str === 'hepsi') return Array.from({ length: Math.min(n, limit + 1) }, (_, i) => i + 1);
  const out = new Set();
  for (const part of pageParts(str)) {
    const m = part.match(/^(\d*)-(\d*)$/);
    if (m && part !== '-') {
      let a = m[1] ? +m[1] : 1, b = m[2] ? +m[2] : n;
      if (a > b) [a, b] = [b, a];
      for (let i = Math.max(1, a); i <= Math.min(n, b) && out.size <= limit; i++) out.add(i);
    } else if (/^\d+$/.test(part)) { const v = +part; if (v >= 1 && v <= n) out.add(v); }
    if (out.size > limit) break;
  }
  const arr = [...out].sort((a, b) => a - b);
  return arr.length || strict ? arr : [1];
}
const pageParts = (s) => s.replace(/\s*[-–—]\s*/g, '-').split(/[,;\s]+/).filter(Boolean); // "1 - 2" tek parçadır
/** Sayfa alanı denetimi (PDFATTACH, PDFIMPORT, görüntüleyici): boş alan, PDF'te olmayan ya da anlaşılmayan parça → ileti | null */
export function pageError(s, n) {
  const str = String(s ?? '').trim().toLowerCase();
  if (!str) return t('Sayfa numarası girin (ör. 1-3 ya da *)');
  if (['*', 'all', 'tümü', 'tumu', 'hepsi'].includes(str)) return null;
  const parts = pageParts(str), bad = parts.filter((p) => { const m = p !== '-' && /^(\d*)(-?)(\d*)$/.exec(p); return !m || [m[1] || 1, m[2] ? m[3] || n : 1].some((v) => +v < 1 || +v > n); });
  return bad.length || !parts.length ? t('Bu aralıkta sayfa yok: {pages}', { pages: bad.join(', ') || str }) : null;
}

/** AutoCAD katman adında yasak karakterler: < > / \ " : ; ? * | = ` ve virgül */
export function sanitizeLayerName(s, fallback = 'PDF-KATMAN') {
  const t = String(s ?? '').replace(/[<>/\\":;?*|=`,]/g, '_').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 255);
  return t || fallback;
}

/** PDF çizgi kalınlığı (mm) → DWG lineweight indeksi (LW_TABLE, 0..23); 0 / geçersiz → null (ByLayer) */
export function lwIndexFromMm(mm) {
  if (!(mm > 0) || !isFinite(mm)) return null;
  const v = mm * 100;
  let best = 0;
  for (let i = 0; i < LW_TABLE.length; i++) if (Math.abs(LW_TABLE[i] - v) < Math.abs(LW_TABLE[best] - v)) best = i;
  return best;
}

/** 0xRRGGBB → nesne renk özellikleri. Siyah: ByLayer (eski davranış), tam ACI eşleşmesi: colorIndex, aksi: gerçek renk */
export function colorProps(c) {
  if (c == null || c === 0) return { colorIndex: 256 };
  const hex = '#' + (c & 0xffffff).toString(16).padStart(6, '0');
  if (hex === '#ffffff') return { colorIndex: 7 };
  for (let i = 1; i < 10; i++) if (ACI[i] === hex) return { colorIndex: i };
  return { colorIndex: 257, color: c & 0xffffff };
}
const hex6 = (c) => (c & 0xffffff).toString(16).padStart(6, '0').toUpperCase();

/**
 * PDF kesik çizgi dizisi (setDash, kullanıcı uzayı) → çizgi tipi deseni (çizim birimi; + çizgi, − boşluk, 0 nokta).
 * f: kullanıcı uzayı birimi → çizim birimi. Tek sayıda öğe PDF'te iki kez tekrarlanır (§8.4.3.6). Basit değilse null.
 */
export function dashToPattern(arr, f) {
  if (!Array.isArray(arr) && !ArrayBuffer.isView(arr)) return null;
  let a = [...arr].map(Number).filter((v) => isFinite(v) && v >= 0);
  if (!a.length || a.every((v) => v === 0)) return null;
  if (a.length % 2) a = a.concat(a);
  if (a.length > 12) return null;
  const pat = a.map((v, i) => (i % 2 ? -v * f : v * f)).map((v) => +v.toPrecision(6));
  if (!(pat.reduce((s, v) => s + Math.abs(v), 0) > 0)) return null;
  return pat.map((v, i) => (i % 2 && v === 0 ? -0 : v));
}

// ---------------------------------------------------------------- Bezier ve uydurma
/** Kübik Bezier noktası */
export function bez(p0, p1, p2, p3, t) {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
}
const segDeviation = (s) => { // kontrol noktalarının kiriş doğrusuna uzaklığı (düzlük ölçüsü)
  const L = dist(s.p0, s.p3);
  if (L < 1e-12) return Math.max(dist(s.p0, s.c1), dist(s.p0, s.c2));
  const ux = (s.p3[0] - s.p0[0]) / L, uy = (s.p3[1] - s.p0[1]) / L;
  const d = (q) => Math.abs((q[0] - s.p0[0]) * uy - (q[1] - s.p0[1]) * ux);
  const along = (q) => (q[0] - s.p0[0]) * ux + (q[1] - s.p0[1]) * uy;
  // kontrol noktası kirişin dışına taşıyorsa (geri dönüş) düz sayılmaz
  const out = Math.max(0, -along(s.c1), -along(s.c2), along(s.c1) - L, along(s.c2) - L);
  return Math.max(d(s.c1), d(s.c2), out);
};
/** Bezier'i toleransla doğru parçalarına böler (uç nokta hariç noktalar + uç) */
export function flattenCubic(s, tol) {
  const dev = segDeviation(s);
  const n = Math.min(64, Math.max(2, Math.ceil(Math.sqrt(Math.max(dev, 0) / Math.max(tol, 1e-6)) * 1.5)));
  const out = [];
  for (let i = 1; i <= n; i++) out.push(bez(s.p0, s.c1, s.c2, s.p3, i / n));
  return out;
}

function circum(a, b, c) {
  const bx = b[0] - a[0], by = b[1] - a[1], cx = c[0] - a[0], cy = c[1] - a[1];
  const d = 2 * (bx * cy - by * cx);
  if (Math.abs(d) < 1e-14 * (bx * bx + by * by + cx * cx + cy * cy + 1e-300)) return null;
  const b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
  const ux = (cy * b2 - by * c2) / d, uy = (bx * c2 - cx * b2) / d;
  return { cx: a[0] + ux, cy: a[1] + uy, r: Math.hypot(ux, uy) };
}

/**
 * Noktalara daire uydurma: üç noktalı başlangıç + Gauss–Newton (geometrik uzaklık en küçük kareler).
 * @returns {{cx, cy, r, maxDev}|null}
 */
export function fitCircle(pts, init = null) {
  const n = pts.length;
  if (n < 3) return null;
  let c = init || circum(pts[0], pts[Math.floor(n / 2)], pts[n - 1]);
  if (!c || (dist(pts[0], pts[n - 1]) < 1e-9 * (1 + Math.abs(pts[0][0]) + Math.abs(pts[0][1])))) {
    c = circum(pts[0], pts[Math.floor(n / 3)], pts[Math.floor((2 * n) / 3)]) || c;
  }
  if (!c || !isFinite(c.r)) return null;
  let { cx, cy, r } = c;
  for (let it = 0; it < 8; it++) {
    // J^T J δ = −J^T f ; f_i = |p_i − c| − r ; ∂f/∂cx = −(x−cx)/d, ∂f/∂cy = −(y−cy)/d, ∂f/∂r = −1
    let a11 = 0, a12 = 0, a13 = 0, a22 = 0, a23 = 0, a33 = 0, b1 = 0, b2 = 0, b3 = 0;
    for (const p of pts) {
      const dx = p[0] - cx, dy = p[1] - cy, d = Math.hypot(dx, dy) || 1e-300;
      const j1 = -dx / d, j2 = -dy / d, j3 = -1, f = d - r;
      a11 += j1 * j1; a12 += j1 * j2; a13 += j1 * j3; a22 += j2 * j2; a23 += j2 * j3; a33 += j3 * j3;
      b1 -= j1 * f; b2 -= j2 * f; b3 -= j3 * f;
    }
    const s = solve3([[a11, a12, a13], [a12, a22, a23], [a13, a23, a33]], [b1, b2, b3]);
    if (!s) break;
    cx += s[0]; cy += s[1]; r += s[2];
    if (Math.abs(s[0]) + Math.abs(s[1]) + Math.abs(s[2]) < 1e-12 * (1 + Math.abs(r))) break;
  }
  if (!(r > 0) || !isFinite(r)) return null;
  let maxDev = 0;
  for (const p of pts) maxDev = Math.max(maxDev, Math.abs(Math.hypot(p[0] - cx, p[1] - cy) - r));
  return { cx, cy, r, maxDev };
}
function solve3(A, b) { return solveN(A.map((r) => r.slice()), b.slice()); }
function solveN(A, b) { // kısmi pivotlu Gauss eleme
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
    if (Math.abs(A[p][i]) < 1e-300) return null;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let k = i + 1; k < n; k++) {
      const f = A[k][i] / A[i][i];
      if (!f) continue;
      for (let j = i; j < n; j++) A[k][j] -= f * A[i][j];
      b[k] -= f * b[i];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j]; x[i] = s / A[i][i]; }
  return x.every(isFinite) ? x : null;
}

/** Merkez etrafında açısal ilerleme: {sweep (işaretli, rad), mono (tek yönlü mü), maxStep, minStep} */
export function angularSweep(pts, cx, cy) {
  let sweep = 0, pos = 0, neg = 0, maxStep = 0, minStep = Infinity;
  let a0 = Math.atan2(pts[0][1] - cy, pts[0][0] - cx);
  for (let i = 1; i < pts.length; i++) {
    const a1 = Math.atan2(pts[i][1] - cy, pts[i][0] - cx);
    const d = wrapPi(a1 - a0);
    sweep += d;
    if (d > 1e-12) pos++; else if (d < -1e-12) neg++;
    maxStep = Math.max(maxStep, Math.abs(d)); minStep = Math.min(minStep, Math.abs(d));
    a0 = a1;
  }
  return { sweep, mono: !(pos && neg), maxStep, minStep };
}

/**
 * Noktalara elips uydurma (A·x² + B·xy + C·y² + D·x + E·y + F = 0, A + C = 1 kısıtı, normalize koordinatlarda).
 * @returns {{cx, cy, a, b, rot, maxDev}|null} a ≥ b yarı eksenler, rot büyük eksen açısı
 */
export function fitEllipse(pts) {
  const n = pts.length;
  if (n < 6) return null;
  let mx = 0, my = 0;
  for (const p of pts) { mx += p[0]; my += p[1]; }
  mx /= n; my /= n;
  let sc = 0;
  for (const p of pts) sc = Math.max(sc, Math.abs(p[0] - mx), Math.abs(p[1] - my));
  if (!(sc > 0)) return null;
  // C = 1 − A: A(x² − y²) + Bxy + Dx + Ey + F = −y²
  const N = Array.from({ length: 5 }, () => new Array(5).fill(0)), rhs = new Array(5).fill(0);
  for (const p of pts) {
    const x = (p[0] - mx) / sc, y = (p[1] - my) / sc;
    const row = [x * x - y * y, x * y, x, y, 1], t = -y * y;
    for (let i = 0; i < 5; i++) { rhs[i] += row[i] * t; for (let j = 0; j < 5; j++) N[i][j] += row[i] * row[j]; }
  }
  const s = solveN(N, rhs);
  if (!s) return null;
  const [A, B, D, E, F] = s, C = 1 - A;
  const disc = B * B - 4 * A * C;
  if (!(disc < 0)) return null;
  // merkez: [2A B; B 2C] [x;y] = [−D; −E]
  const det = 4 * A * C - B * B;
  const x0 = (-2 * C * D + B * E) / det, y0 = (B * D - 2 * A * E) / det;
  const F0 = A * x0 * x0 + B * x0 * y0 + C * y0 * y0 + D * x0 + E * y0 + F;
  // [[A, B/2],[B/2, C]] özdeğerleri
  const tr = A + C, dd = Math.sqrt(Math.max(0, ((A - C) / 2) ** 2 + (B / 2) ** 2));
  const l1 = tr / 2 - dd, l2 = tr / 2 + dd; // l1 ≤ l2 → l1 büyük eksene karşılık gelir
  if (!(-F0 / l1 > 0) || !(-F0 / l2 > 0)) return null;
  const a = Math.sqrt(-F0 / l1) * sc, b = Math.sqrt(-F0 / l2) * sc;
  // l1 özvektörü
  let vx, vy;
  if (Math.abs(B) > 1e-14) { vx = B / 2; vy = l1 - A; } else if (A <= C) { vx = 1; vy = 0; } else { vx = 0; vy = 1; }
  const rot = Math.atan2(vy, vx);
  const cx = x0 * sc + mx, cy = y0 * sc + my;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  let maxDev = 0;
  for (const p of pts) {
    const dx = p[0] - cx, dy = p[1] - cy;
    const u = dx * cr + dy * sr, v = -dx * sr + dy * cr;
    const rr = Math.hypot(u / a, v / b);
    maxDev = Math.max(maxDev, Math.abs(1 - 1 / (rr || 1e-300)) * Math.hypot(dx, dy)); // ışın boyunca uzaklık (üst sınır)
  }
  if (!isFinite(a + b + cx + cy + maxDev)) return null;
  return { cx, cy, a, b, rot, maxDev };
}
/** Elips üzerindeki noktanın parametresi (DXF ELLIPSE başlangıç/bitiş açısı, eksantrik anomali) */
export function ellipseParam(e, p) {
  const dx = p[0] - e.cx, dy = p[1] - e.cy, cr = Math.cos(e.rot), sr = Math.sin(e.rot);
  return Math.atan2((-dx * sr + dy * cr) / e.b, (dx * cr + dy * sr) / e.a);
}

const tolFor = (r, tolPt) => Math.min(tolPt, Math.max(r * 0.01, 1e-3));
const SAMPLES = 8;
function sampleRun(segs) {
  const pts = [segs[0].p0];
  for (const s of segs) for (let i = 1; i <= SAMPLES; i++) pts.push(bez(s.p0, s.c1, s.c2, s.p3, i / SAMPLES));
  return pts;
}

/** Ardışık kübik parçalar tek bir daire yayı mı? → {cx, cy, r, sweep} | null */
export function fitArcRun(segs, tolPt) {
  const pts = sampleRun(segs);
  const f = fitCircle(pts);
  if (!f) return null;
  const chordMax = pts.reduce((m, p) => Math.max(m, dist(p, pts[0])), 0);
  if (f.r > 1e4 * Math.max(chordMax, 1e-9) || f.r > 1e7) return null; // doğruya yakın: yay değil
  if (f.maxDev > tolFor(f.r, tolPt)) return null;
  const sw = angularSweep(pts, f.cx, f.cy);
  if (!sw.mono || Math.abs(sw.sweep) > TAU + 1e-6 || Math.abs(sw.sweep) < 1e-9) return null;
  // her parçanın kontrol noktaları da yay tarafında olmalı (S biçimli eğri dışlanır — örnekler zaten denetler)
  return { cx: f.cx, cy: f.cy, r: f.r, sweep: sw.sweep };
}

/** Bütün eğri parçaları tek elips (yay) mı? → {cx, cy, a, b, rot, t0, t1, full} | null */
export function fitEllipseRun(segs, tolPt) {
  const pts = sampleRun(segs);
  const e = fitEllipse(pts);
  if (!e || e.b / e.a > 0.999 || e.b < 1e-6) return null;
  if (e.maxDev > tolFor(e.b, tolPt)) return null;
  // parametre ilerlemesi tek yönlü olmalı
  let sweep = 0, pos = 0, neg = 0, t0 = ellipseParam(e, pts[0]), prev = t0;
  for (let i = 1; i < pts.length; i++) {
    const t = ellipseParam(e, pts[i]), d = wrapPi(t - prev);
    sweep += d; if (d > 1e-12) pos++; else if (d < -1e-12) neg++;
    prev = t;
  }
  if (pos && neg) return null;
  if (Math.abs(sweep) > TAU + 1e-6) return null;
  const full = Math.abs(Math.abs(sweep) - TAU) < 1e-3 && dist(pts[0], pts[pts.length - 1]) <= tolFor(e.b, tolPt);
  const t1 = ellipseParam(e, pts[pts.length - 1]);
  return { ...e, full, t0: sweep > 0 ? t0 : t1, t1: sweep > 0 ? t1 : t0, sweep };
}

// ---------------------------------------------------------------- yol parçalama
/**
 * Alt yol (PDF sayfa uzayında, punto) → parça: {kind:'circle'|'ellipse'|'path', ...}
 * sub: {start:[x,y], segs:[{t:'L', p0, p3} | {t:'C', p0, c1, c2, p3}], closed}
 * Parça 'path': verts [{x, y, b}] (b: bir sonraki köşeye bulge), closed.
 */
export function segmentSubpath(sub, o = {}) {
  const tolPt = o.tolPt ?? 0.15;
  const arcs = o.arcs !== false;
  const eps = Math.max(1e-6, tolPt * 1e-3);
  let segs = sub.segs.filter((s) => !(s.t === 'L' && dist(s.p0, s.p3) < eps));
  if (!segs.length) return null;
  const closed = !!sub.closed || dist(segs[0].p0, segs[segs.length - 1].p3) < eps;
  // kapalı yolun sonundaki kapanış doğrusu (başlangıca dönüş) ayrı tutulur
  const curves = segs.filter((s) => s.t === 'C');
  if (arcs && curves.length === segs.length) {
    const end = segs[segs.length - 1].p3;
    const a = fitArcRun(segs, tolPt);
    if (a && Math.abs(Math.abs(a.sweep) - TAU) < 1e-3 && dist(segs[0].p0, end) <= tolFor(a.r, tolPt)) return { kind: 'circle', cx: a.cx, cy: a.cy, r: a.r };
    if (a && !sub.closed) {
      return { kind: 'path', closed: false, verts: arcVerts(segs[0].p0, end, a) };
    }
    if (!a) {
      const e = fitEllipseRun(segs, tolPt);
      if (e && (e.full || !sub.closed)) return { kind: 'ellipse', ...e };
    }
  }
  // çokgenle yaklaşık çizilmiş daire / yay (tesselasyon)
  if (arcs && o.tessArcs !== false && curves.length === 0) {
    const t = fitTessellated(segs, closed, tolPt);
    if (t) return t;
  }
  const verts = [{ x: segs[0].p0[0], y: segs[0].p0[1], b: 0 }];
  const push = (p) => verts.push({ x: p[0], y: p[1], b: 0 });
  for (let i = 0; i < segs.length;) {
    const s = segs[i];
    if (s.t === 'L') { push(s.p3); i++; continue; }
    if (segDeviation(s) <= Math.min(tolPt, Math.max(dist(s.p0, s.p3) * 1e-3, 1e-4))) { push(s.p3); i++; continue; } // düz Bezier
    if (arcs) {
      let best = null;
      for (let j = i; j < segs.length && segs[j].t === 'C' && j - i < 64; j++) {
        const f = fitArcRun(segs.slice(i, j + 1), tolPt);
        if (!f) break;
        best = { f, j };
      }
      if (best) {
        const av = arcVerts(segs[i].p0, segs[best.j].p3, best.f);
        verts[verts.length - 1].b = av[0].b;
        for (let k = 1; k < av.length; k++) verts.push(av[k]);
        i = best.j + 1;
        continue;
      }
    }
    for (const p of flattenCubic(s, tolPt)) push(p);
    i++;
  }
  if (closed && verts.length > 1 && Math.hypot(verts[0].x - verts[verts.length - 1].x, verts[0].y - verts[verts.length - 1].y) < eps * 10) verts.pop();
  if (verts.length < 2) return null;
  return { kind: 'path', closed, verts };
}
/** p0 → p1 yayı (daire c, işaretli açıklık) için bulge'lı köşeler; |açıklık| > π ise ortadan bölünür */
function arcVerts(p0, p1, a) {
  const sw = a.sweep;
  if (Math.abs(sw) <= Math.PI + 1e-9) return [{ x: p0[0], y: p0[1], b: Math.tan(sw / 4) }, { x: p1[0], y: p1[1], b: 0 }];
  const a0 = Math.atan2(p0[1] - a.cy, p0[0] - a.cx), am = a0 + sw / 2;
  const b = Math.tan(sw / 8);
  return [{ x: p0[0], y: p0[1], b }, { x: a.cx + a.r * Math.cos(am), y: a.cy + a.r * Math.sin(am), b }, { x: p1[0], y: p1[1], b: 0 }];
}
/** Doğru parçalarından oluşan alt yol tek bir daire ya da yay üzerinde mi (CAD tesselasyonu)? */
function fitTessellated(segs, closed, tolPt) {
  const pts = [segs[0].p0, ...segs.map((s) => s.p3)];
  if (closed && dist(pts[0], pts[pts.length - 1]) > 1e-6) pts.push(pts[0]);
  const nSeg = pts.length - 1;
  if (closed ? nSeg < 16 : nSeg < 8) return null;
  const f = fitCircle(closed ? pts.slice(0, -1) : pts);
  if (!f || f.maxDev > tolFor(f.r, tolPt)) return null;
  const sw = angularSweep(pts, f.cx, f.cy);
  if (!sw.mono || sw.minStep < 1e-6 || sw.maxStep > sw.minStep * 2.05 + 1e-9) return null;
  if (sw.maxStep > (closed ? 25 : 12) * Math.PI / 180) return null;
  // kiriş sehimi (sagitta) s = R·(1 − cos(Δθ/2)): köşeler daire üzerinde olsa da en uzun kirişin ortası daireden
  // toleranstan fazla sapmamalı (aksi hâlde düzgün çokgen daireye dönüşür)
  if (f.r * (1 - Math.cos(sw.maxStep / 2)) > tolFor(f.r, tolPt)) return null;
  if (closed) return Math.abs(Math.abs(sw.sweep) - TAU) < 1e-3 ? { kind: 'circle', cx: f.cx, cy: f.cy, r: f.r } : null;
  if (Math.abs(sw.sweep) >= TAU - 1e-3) return null;
  return { kind: 'path', closed: false, verts: arcVerts(pts[0], pts[pts.length - 1], { ...f, sweep: sw.sweep }) };
}

/** Parçayı tarama sınırı köşelerine çevirir ([{x, y, bulge}]) */
export function pieceRing(pc, tolPt = 0.15) {
  if (pc.kind === 'circle') return [{ x: pc.cx + pc.r, y: pc.cy, bulge: 1 }, { x: pc.cx - pc.r, y: pc.cy, bulge: 1 }];
  if (pc.kind === 'ellipse') {
    const n = Math.max(24, Math.min(256, Math.ceil(Math.sqrt(pc.a / Math.max(tolPt, 1e-4)) * 6)));
    const t0 = pc.full ? 0 : pc.t0; let t1 = pc.full ? TAU : pc.t1;
    if (t1 <= t0) t1 += TAU;
    const out = [], cr = Math.cos(pc.rot), sr = Math.sin(pc.rot);
    for (let i = 0; i < (pc.full ? n : n + 1); i++) {
      const t = t0 + (t1 - t0) * i / n, u = pc.a * Math.cos(t), v = pc.b * Math.sin(t);
      out.push({ x: pc.cx + u * cr - v * sr, y: pc.cy + u * sr + v * cr, bulge: 0 });
    }
    return out;
  }
  return pc.verts.map((v) => ({ x: v.x, y: v.y, bulge: v.b || 0 }));
}

// ---------------------------------------------------------------- birleştirme
const revVerts = (v) => { const n = v.length; return v.map((_, i) => ({ x: v[n - 1 - i].x, y: v[n - 1 - i].y, b: i < n - 1 ? -(v[n - 2 - i].b || 0) : 0 })); };

/**
 * Açık 'path' parçalarını uç uca birleştirir. Yalnız tam iki parça ucunun buluştuğu düğümlerde birleşir (T / X
 * kavşaklarında bölünür); aynı anahtar (katman, renk, kalınlık, çizgi tipi) gereklidir.
 * @param {Array<{key:string, piece}>} items
 * @returns {Array<{key, piece}>}
 */
export function joinPieces(items, tol) {
  const open = [], out = [];
  for (const it of items) (it.piece.kind === 'path' && !it.piece.closed ? open : out).push(it);
  const groups = new Map();
  for (const it of open) { if (!groups.has(it.key)) groups.set(it.key, []); groups.get(it.key).push(it); }
  const cell = Math.max(tol, 1e-9);
  const kOf = (x, y) => `${Math.round(x / cell)},${Math.round(y / cell)}`;
  for (const [key, arr] of groups) {
    // düğüm dizini
    const grid = new Map();
    const ends = (it, w) => (w ? it.piece.verts[it.piece.verts.length - 1] : it.piece.verts[0]);
    arr.forEach((it, i) => { for (const w of [0, 1]) { const p = ends(it, w); const k = kOf(p.x, p.y); if (!grid.has(k)) grid.set(k, []); grid.get(k).push({ i, w }); } });
    const near = (p) => {
      const cx = Math.round(p.x / cell), cy = Math.round(p.y / cell), res = [];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const r of grid.get(`${cx + dx},${cy + dy}`) || []) {
        const q = ends(arr[r.i], r.w);
        if (Math.hypot(q.x - p.x, q.y - p.y) <= tol) res.push(r);
      }
      return res;
    };
    const used = new Array(arr.length).fill(false);
    const nextFrom = (p, self) => { // p düğümünde self dışında tek uç varsa onu döndür
      const r = near(p).filter((x) => !(x.i === self.i && x.w === self.w));
      if (r.length !== 1) return null;
      return used[r[0].i] ? null : r[0];
    };
    for (let i = 0; i < arr.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      let verts = arr[i].piece.verts.map((v) => ({ ...v }));
      // ileri
      let tail = { i, w: 1 };
      for (let g = 0; g < arr.length; g++) {
        const nx = nextFrom(verts[verts.length - 1], tail);
        if (!nx) break;
        used[nx.i] = true;
        let v2 = arr[nx.i].piece.verts.map((v) => ({ ...v }));
        if (nx.w === 1) v2 = revVerts(v2);
        verts = verts.slice(0, -1).concat(v2);
        tail = { i: nx.i, w: nx.w === 1 ? 0 : 1 };
      }
      // geri
      let head = { i, w: 0 };
      for (let g = 0; g < arr.length; g++) {
        const nx = nextFrom(verts[0], head);
        if (!nx) break;
        used[nx.i] = true;
        let v2 = arr[nx.i].piece.verts.map((v) => ({ ...v }));
        if (nx.w === 0) v2 = revVerts(v2);
        // v2'nin son köşesi verts[0] ile çakışır: atılır, son parçanın bulge'ı önceki köşede kalır
        verts = v2.slice(0, -1).concat(verts);
        head = { i: nx.i, w: nx.w === 0 ? 1 : 0 };
      }
      let closed = false;
      if (verts.length > 2 && Math.hypot(verts[0].x - verts[verts.length - 1].x, verts[0].y - verts[verts.length - 1].y) <= tol) { verts.pop(); closed = true; }
      out.push({ key, piece: { kind: 'path', closed, verts } });
    }
  }
  return out;
}

/** Doğrusal (bulge'sız) ardışık parçalar arasındaki ara köşeleri kaldırır */
export function simplifyCollinear(pc, tol) {
  if (pc.kind !== 'path' || pc.verts.length < 3) return pc;
  const v = pc.verts.slice();
  const n0 = v.length;
  const keep = (a, b, c) => {
    if (a.b || b.b) return true;
    const L = Math.hypot(c.x - a.x, c.y - a.y);
    if (L < 1e-12) return true;
    const d = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / L;
    const t = ((b.x - a.x) * (c.x - a.x) + (b.y - a.y) * (c.y - a.y)) / (L * L);
    return d > tol || t <= 0 || t >= 1;
  };
  // tek geçiş: her köşe, son tutulan köşe ile sonraki köşe arasındaki doğruya göre sınanır
  const out = [v[0]];
  for (let i = 1; i < n0 - 1; i++) if (keep(out[out.length - 1], v[i], v[i + 1])) out.push(v[i]);
  out.push(v[n0 - 1]);
  if (pc.closed) {
    // kapanış köşesi (son → ilk) ve başlangıç köşesi
    while (out.length > 3 && !keep(out[out.length - 2], out[out.length - 1], out[0])) out.splice(out.length - 1, 1);
    while (out.length > 3 && !keep(out[out.length - 1], out[0], out[1])) out.shift();
  }
  v.length = 0; v.push(...out);
  return v.length === n0 ? pc : { ...pc, verts: v };
}

// ---------------------------------------------------------------- nesne üretimi (çizim koordinatı)
/** bulge'lı kirişten yay: {cx, cy, r, a0, a1} (CCW) */
export function bulgeArc(p1, p2, b) {
  const dx = p2.x - p1.x, dy = p2.y - p1.y, d = Math.hypot(dx, dy);
  const f = (1 - b * b) / (4 * b);
  const cx = (p1.x + p2.x) / 2 - dy * f, cy = (p1.y + p2.y) / 2 + dx * f;
  const r = d * (1 + b * b) / (4 * Math.abs(b));
  let a0 = Math.atan2(p1.y - cy, p1.x - cx), a1 = Math.atan2(p2.y - cy, p2.x - cx);
  if (b < 0) [a0, a1] = [a1, a0];
  return { cx, cy, r, a0: normA(a0), a1: normA(a1) };
}

function pieceToEntity(pc, props, X) {
  const Z = { x: 0, y: 0, z: 1 };
  if (pc.kind === 'circle') { const c = X.pt(pc.cx, pc.cy); return { type: 'CIRCLE', ...props, center: { x: c[0], y: c[1], z: 0 }, radius: pc.r * X.k, extrusionDirection: Z }; }
  if (pc.kind === 'ellipse') {
    const c = X.pt(pc.cx, pc.cy), mv = X.vec(Math.cos(pc.rot) * pc.a, Math.sin(pc.rot) * pc.a);
    return { type: 'ELLIPSE', ...props, center: { x: c[0], y: c[1], z: 0 }, majorAxisEndPoint: { x: mv[0], y: mv[1], z: 0 }, axisRatio: pc.b / pc.a,
      startAngle: pc.full ? 0 : normA(pc.t0), endAngle: pc.full ? TAU : normA(pc.t1), extrusionDirection: Z };
  }
  const vs = pc.verts.map((v) => { const p = X.pt(v.x, v.y); return { x: p[0], y: p[1], b: v.b || 0 }; });
  if (!pc.closed && vs.length === 2) {
    if (!vs[0].b) return { type: 'LINE', ...props, startPoint: { x: vs[0].x, y: vs[0].y, z: 0 }, endPoint: { x: vs[1].x, y: vs[1].y, z: 0 } };
    const a = bulgeArc(vs[0], vs[1], vs[0].b);
    return { type: 'ARC', ...props, center: { x: a.cx, y: a.cy, z: 0 }, radius: a.r, startAngle: a.a0, endAngle: a.a1, extrusionDirection: Z };
  }
  if (pc.closed && vs.length >= 2 && vs.every((v) => v.b && Math.sign(v.b) === Math.sign(vs[0].b))) {
    // yalnız aynı daireye ait yaylardan oluşan kapalı yol → CIRCLE
    const arcs = vs.map((v, i) => bulgeArc(v, vs[(i + 1) % vs.length], v.b));
    const r0 = arcs[0].r, tol = Math.max(1e-9, r0 * 1e-4);
    if (arcs.every((a) => Math.abs(a.r - r0) <= tol && Math.hypot(a.cx - arcs[0].cx, a.cy - arcs[0].cy) <= tol)) {
      return { type: 'CIRCLE', ...props, center: { x: arcs[0].cx, y: arcs[0].cy, z: 0 }, radius: r0, extrusionDirection: Z };
    }
  }
  return { type: 'LWPOLYLINE', ...props, flag: pc.closed ? 1 : 0, constantWidth: 0, vertices: vs.map((v) => ({ x: v.x, y: v.y, bulge: v.b })) };
}

// ---------------------------------------------------------------- pdf.js okuma
function colorArg(args) {
  if (typeof args[0] === 'string' && /^#?[0-9a-f]{6}$/i.test(args[0])) return parseInt(args[0].replace('#', ''), 16);
  if (args.length >= 3 && args.slice(0, 3).every((v) => typeof v === 'number')) {
    const [r, g, b] = args.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v <= 1 ? v * 255 : v))));
    return (r << 16) | (g << 8) | b;
  }
  if (args[0] instanceof Uint8ClampedArray || Array.isArray(args[0])) { const [r, g, b] = args[0]; return (r << 16) | (g << 8) | b; }
  return null;
}
const ocIds = (oc) => {
  if (!oc) return [];
  if (oc.type === 'OCG' && oc.id) return [oc.id];
  if (oc.ids) return oc.ids;
  if (oc.id) return [oc.id];
  if (oc.expression) { const out = []; const walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (typeof x === 'string' && !['And', 'Or', 'Not'].includes(x)) out.push(x); }; walk(oc.expression); return out; }
  return [];
};

/** pdf.js belgesini kapatır (sürüme göre loadingTask.destroy / destroy) */
export async function closePdf(pdf) {
  try { if (pdf?.loadingTask?.destroy) await pdf.loadingTask.destroy(); else await pdf?.destroy?.(); } catch { /* yok say */ }
}
/** Varsayılan olarak kaynağı koru. Görüntüleyici tek kullanımlık tamponu doğrudan işçiye aktarır. */
export async function openPdf(data, pdfjs, extra = {}, { transfer = false, onPassword = null } = {}) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const task = pdfjs.getDocument({ data: transfer ? bytes : bytes.slice(), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, ...extra, onPassword: undefined });
  // onPassword(yanlışMı) → parola | null (vazgeç: PasswordException ile biter)
  if (onPassword) task.onPassword = (update, reason) => { Promise.resolve(onPassword(reason === 2)).then((p) => update(p ?? new Error('cancelled')), update); };
  try {
    return await task.promise;
  } catch (err) {
    await closePdf(task);
    throw err;
  }
}

/** İletişim kutusu için ön bilgi: sayfa sayısı, ilk sayfa boyutu (mm), OCG listesi */
export async function inspectPdf(pdf) {
  const page = await pdf.getPage(1);
  const vp = page.getViewport({ scale: 1 });
  const ocgs = [];
  try {
    const cfg = await pdf.getOptionalContentConfig();
    if (cfg) {
      const order = cfg.getOrder?.() || [];
      const flat = []; const walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (typeof x === 'string') flat.push(x); else if (x?.order) walk(x.order); }; walk(order);
      const seen = new Set();
      for (const id of flat) { const g = cfg.getGroup(id); if (g && !seen.has(id)) { seen.add(id); ocgs.push({ id, name: g.name || id, visible: g.visible !== false }); } }
      for (const [id, g] of cfg) if (!seen.has(id)) { seen.add(id); ocgs.push({ id, name: g.name || id, visible: g.visible !== false }); }
    }
  } catch { /* OCG yok */ }
  return { pages: pdf.numPages, width: vp.width * PT_MM, height: vp.height * PT_MM, ocgs };
}

/**
 * Açık pdf.js belgesinden içe aktarma.
 * @param {object} pdf pdf.js PDFDocumentProxy
 * @param {object} o seçenekler:
 *   pages ('1-3,5' | [..] | sayı) ya da page (eski), scale (1:N için N), units (INSUNITS), origin {x,y}, rotation (derece),
 *   layers ('ocg'|'type'|'current'|'color'|'single'), layer (önek / tek katman adı), currentLayer ('current' kipinde
 *   hedef katman), ocgPrefix (OCG katman adı öneki, varsayılan 'PDF_'), vectors, text, solidFills (false: düz dolgular
 *   hiç alınmaz), fills (false: dolgu → kapalı çizgi), lineweights, linetypes,
 *   arcs, tessArcs, join, arcTol (kâğıtta mm, varsayılan 0,05), joinTol (kâğıtta mm, 0,02), ocgSkip [id], ocgShow [ad] (PDF'te gizli olsa da açık katman),
 *   clip (true: W kırpma yolları, form ve sayfa kutusu uygulanır), clipBox [x0,y0,x1,y1] (sayfa puntosu, sol alttan: yalnız bu bölge),
 *   annotations (true), skipPageBackground (true), ltscale (çizim LTSCALE), maxEntities
 * @param {object} pdfjs pdf.js modülü (OPS için)
 */
const rectBox = (b, m) => { const p = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([x, y]) => ap(m, x, y)), X = p.map((q) => q[0]), Y = p.map((q) => q[1]); return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)]; };
/** Açık alt yolu kapatır (closeStroke: kapanış çizgisi de çizilir) */
const shut = (s) => { const a = s.segs[0].p0, z = s.segs[s.segs.length - 1].p3; return s.closed || (a[0] === z[0] && a[1] === z[1]) ? { ...s, closed: true } : { ...s, closed: true, segs: [...s.segs, { t: 'L', p0: z, p3: a }] }; };
export async function importPdfDoc(pdf, o = {}, pdfjs) {
  const OPS = pdfjs.OPS;
  const unitMm = unitToMeter(o.units ?? 4) * 1000;
  const k = PT_MM * (o.scale > 0 ? o.scale : 1) / unitMm; // punto → çizim birimi
  const rot = ((o.rotation || 0) * Math.PI) / 180, cr = Math.cos(rot), sr = Math.sin(rot);
  const org = o.origin || { x: 0, y: 0 };
  const prefix = sanitizeLayerName(o.layer || 'PDF', 'PDF');
  const mode = LAYER_MODES.includes(o.layers) ? o.layers : 'ocg';
  const curLayer = sanitizeLayerName(o.currentLayer || '0', '0');
  const ocgPrefix = o.ocgPrefix == null ? 'PDF_' : String(o.ocgPrefix);
  const opt = {
    vectors: o.vectors !== false, text: o.text !== false, solidFills: o.solidFills !== false, fills: o.fills !== false, lineweights: o.lineweights !== false,
    linetypes: o.linetypes !== false, arcs: o.arcs !== false, tessArcs: o.tessArcs !== false, join: o.join !== false,
  };
  const tolPt = (o.arcTol > 0 ? o.arcTol : 0.05) / PT_MM;
  const joinTolPt = (o.joinTol > 0 ? o.joinTol : 0.02) / PT_MM;
  const skip = new Set(o.ocgSkip || []);
  const maxEnts = o.maxEntities || 300000;

  // OCG yapılandırması
  const ocg = new Map(); // id → {name, visible}
  try {
    const cfg = await pdf.getOptionalContentConfig();
    if (cfg) for (const [id, g] of cfg) ocg.set(id, { name: g.name || id, visible: g.visible !== false });
  } catch { /* yok */ }
  const layerDefs = new Map(); // ad → {name, color, off}
  const useLayer = (name, color = '#ffffff', off = false) => {
    if (!layerDefs.has(name)) layerDefs.set(name, { name, color, off });
    return name;
  };
  const ocLayer = (ids) => {
    for (const id of ids) { const g = ocg.get(id); if (g) return useLayer(sanitizeLayerName(ocgPrefix + g.name), '#ffffff', !g.visible && !o.ocgShow?.includes(g.name)); }
    return null;
  };
  /** kind: 'geom' | 'fill' | 'text' */
  const layerFor = (kind, color, oc) => {
    if (mode === 'single') return useLayer(prefix);
    if (mode === 'current') return useLayer(curLayer);
    if (mode === 'color') {
      const c = color ?? 0;
      return useLayer(`${prefix}-${hex6(c)}`, c === 0 ? '#ffffff' : '#' + hex6(c).toLowerCase());
    }
    if (mode === 'ocg' && oc.length) { const L = ocLayer(oc); if (L) return L; }
    return useLayer(kind === 'fill' ? prefix + '-DOLGU' : kind === 'text' ? prefix + '-YAZI' : prefix);
  };
  const ltDefs = new Map(); // desen anahtarı → {name, pattern}
  const ltName = (pat) => {
    const key = pat.join(',');
    if (!ltDefs.has(key)) ltDefs.set(key, { name: `PDF_KESIK${ltDefs.size + 1}`, pattern: pat, desc: tOut('PDF kesik çizgi deseni') });
    return ltDefs.get(key).name;
  };

  const ents = [];
  const stats = { lines: 0, arcs: 0, circles: 0, ellipses: 0, polylines: 0, hatches: 0, texts: 0, skipped: 0, clipped: 0, images: 0 };
  const total = pdf.numPages;
  const list = o.pages != null ? parsePageRange(o.pages, total) : [Math.min(Math.max(1, o.page || 1), total)];
  let offX = 0;
  const gapPt = 10 / PT_MM; // sayfalar arası 10 mm (kâğıtta)

  for (const pageNo of list) {
    if (ents.length >= maxEnts) { stats.truncated = true; break; }
    const page = await pdf.getPage(pageNo);
    const vp = page.getViewport({ scale: 1 });
    // kullanıcı uzayı → sayfa uzayı (punto, alt-sol orijin, y yukarı; /Rotate ve kırpma kutusu dahil)
    const Dm = mulM([1, 0, 0, -1, 0, vp.height], vp.transform);
    const pageArea = vp.width * vp.height;
    const ox = offX;
    const X = {
      k,
      pt: (x, y) => { const u = (x + ox) * k, v = y * k; return [org.x + u * cr - v * sr, org.y + u * sr + v * cr]; },
      vec: (x, y) => { const u = x * k, v = y * k; return [u * cr - v * sr, u * sr + v * cr]; },
    };
    offX += vp.width + gapPt;

    const strokes = []; // {key, piece, props}
    const ops = await page.getOperatorList();
    let st = { m: [1, 0, 0, 1, 0, 0], stroke: 0, fill: 0, lw: 1, dash: null, fs: 0, cs: 0, ws: 0, hs: 1, lead: 0, rise: 0, mode: 0 };
    const pageClip = o.clip !== false ? meet([0, 0, vp.width, vp.height], o.clipBox || null) : null; // r6: sayfa kutusu ve (altlıktan) istenen bölge
    if (pageClip) st.clip = pageClip;
    let pendClip = false;
    const stack = [];
    const ocStack = [];
    let tm = [1, 0, 0, 1, 0, 0], tlm = [1, 0, 0, 1, 0, 0];
    const textRecs = [];
    const curOc = () => { for (let i = ocStack.length - 1; i >= 0; i--) if (ocStack[i]) return ocIds(ocStack[i]); return []; };
    const skipped = (oc) => oc.some((id) => skip.has(id));

    const toSubpaths = (data, m) => {
      const out = []; let cur = null, cx = 0, cy = 0, sx = 0, sy = 0;
      const P = (x, y) => ap(m, x, y);
      for (let i = 0; i < data.length;) {
        const op = data[i++];
        if (op === 0) { cx = data[i++]; cy = data[i++]; sx = cx; sy = cy; cur = { start: P(cx, cy), segs: [], closed: false }; out.push(cur); }
        else if (op === 1) { const x = data[i++], y = data[i++]; if (cur) cur.segs.push({ t: 'L', p0: P(cx, cy), p3: P(x, y) }); cx = x; cy = y; }
        else if (op === 2) {
          const x1 = data[i++], y1 = data[i++], x2 = data[i++], y2 = data[i++], x3 = data[i++], y3 = data[i++];
          if (cur) cur.segs.push({ t: 'C', p0: P(cx, cy), c1: P(x1, y1), c2: P(x2, y2), p3: P(x3, y3) });
          cx = x3; cy = y3;
        } else if (op === 3) { // ikinci derece → kübik
          const x1 = data[i++], y1 = data[i++], x3 = data[i++], y3 = data[i++];
          if (cur) cur.segs.push({ t: 'C', p0: P(cx, cy), c1: P(cx + (2 / 3) * (x1 - cx), cy + (2 / 3) * (y1 - cy)), c2: P(x3 + (2 / 3) * (x1 - x3), y3 + (2 / 3) * (y1 - y3)), p3: P(x3, y3) });
          cx = x3; cy = y3;
        } else if (op === 4) {
          if (cur) { cur.closed = true; if (cx !== sx || cy !== sy) cur.segs.push({ t: 'L', p0: P(cx, cy), p3: P(sx, sy) }); }
          cx = sx; cy = sy;
          // kapanıştan sonra çizim aynı noktadan yeni alt yolla sürer
          cur = { start: P(sx, sy), segs: [], closed: false }; out.push(cur);
        } else break;
      }
      return out.filter((p) => p.segs.length);
    };
    const strokeProps = (m, oc) => {
      const props = { layer: layerFor('geom', st.stroke, oc), ...(mode === 'color' ? { colorIndex: 256 } : colorProps(st.stroke)) };
      const sc = Math.sqrt(Math.abs(detM(m)));
      if (opt.lineweights) { const lw = lwIndexFromMm(st.lw * sc * PT_MM); if (lw != null) props.lineweight = lw; }
      if (opt.linetypes && st.dash) {
        const pat = dashToPattern(st.dash, sc * k);
        if (pat) { props.lineType = ltName(pat); if (o.ltscale > 0 && o.ltscale !== 1) props.lineTypeScale = 1 / o.ltscale; }
      }
      return props;
    };
    const keyOf = (p) => [p.layer, p.colorIndex, p.color ?? '', p.lineweight ?? '', p.lineType ?? ''].join('|');
    const emitStroke = (subs, m, oc, forceClose = false) => {
      const props = strokeProps(m, oc);
      for (const s of subs) {
        if (forceClose) s.closed = true;
        const pc = segmentSubpath(s, { tolPt, arcs: opt.arcs, tessArcs: opt.tessArcs });
        if (pc) strokes.push({ key: keyOf(props), piece: pc, props });
      }
    };
    const emitFill = (subs, m, oc) => {
      if (!opt.solidFills) { stats.skipped++; return; } // AutoCAD PDFIMPORTFILTER 4: düz dolgular alınmaz
      if (!opt.fills) { emitStroke(subs, m, oc, true); return; }
      const rings = [];
      for (const s of subs) {
        s.closed = true;
        const pc = segmentSubpath(s, { tolPt, arcs: opt.arcs, tessArcs: opt.tessArcs });
        if (!pc) continue;
        const ring = pieceRing(pc, tolPt);
        if (ring.length >= 3 || (ring.length === 2 && ring.some((v) => v.bulge))) rings.push(ring);
      }
      if (!rings.length) return;
      // sayfa arka planı: sayfanın ≥ %90'ını kaplayan beyaz dolgu atlanır
      if (o.skipPageBackground !== false && (st.fill & 0xffffff) === 0xffffff && rings.length === 1) {
        let a = 0; const r = rings[0];
        for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p.x * q.y - q.x * p.y; }
        if (Math.abs(a / 2) >= 0.9 * pageArea) { stats.skipped++; return; }
      }
      const bp = rings.map((r) => ({ boundaryPathTypeFlag: 3, isClosed: true, vertices: r.map((v) => { const p = X.pt(v.x, v.y); return { x: p[0], y: p[1], bulge: v.bulge }; }) }));
      ents.push({ type: 'HATCH', layer: layerFor('fill', st.fill, oc), ...(mode === 'color' ? { colorIndex: 256 } : colorProps(st.fill)), patternName: 'SOLID', solidFill: 1, boundaryPaths: bp, definitionLines: [], extrusionDirection: { x: 0, y: 0, z: 1 } });
      stats.hatches++;
    };
    const textAdvance = (glyphs) => {
      let adv = 0;
      for (const g of glyphs || []) {
        if (typeof g === 'number') { adv -= (g * st.fs) / 1000; continue; }
        if (!g) continue;
        adv += (g.width || 0) * st.fs / 1000 + st.cs + (g.isSpace ? st.ws : 0);
      }
      return adv * st.hs;
    };

    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i], args = ops.argsArray[i] || [];
      switch (fn) {
        case OPS.save: stack.push({ ...st }); break;
        case OPS.restore: st = stack.pop() || st; break;
        case OPS.transform: st.m = mulM(st.m, args); break;
        case OPS.paintFormXObjectBegin: stack.push({ ...st }); if (Array.isArray(args[0]) || ArrayBuffer.isView(args[0])) st.m = mulM(st.m, [...args[0]]);
          if (st.clip && args[1]?.length === 4) st.clip = meet(st.clip, rectBox(args[1], mulM(Dm, st.m)));
          break;
        case OPS.paintFormXObjectEnd: st = stack.pop() || st; break;
        case OPS.beginAnnotation: {
          stack.push({ ...st });
          if (o.annotations === false) { ocStack.push({ type: 'OCG', id: '\u0000annot' }); skip.add('\u0000annot'); break; }
          ocStack.push(null);
          // görünüm akışı sayfa uzayına göre: (pdf.js canvas.js beginAnnotation) taban dönüşüm · transform · matrix, varsayılan durum
          const t = args[2], mm = args[3];
          st = { ...st, m: [1, 0, 0, 1, 0, 0], stroke: 0, fill: 0, lw: 1, dash: null, mode: 0, clip: pageClip }; // sayfa içeriğinin kapatılmamış kırpması ek açıklamayı kesmez
          if (t?.length === 6) st.m = mulM(st.m, [...t]);
          if (mm?.length === 6) st.m = mulM(st.m, [...mm]);
          break;
        }
        case OPS.endAnnotation: st = stack.pop() || st; ocStack.pop(); break;
        case OPS.setLineWidth: if (typeof args[0] === 'number') st.lw = args[0]; break;
        case OPS.setDash: st.dash = args[0]?.length ? [...args[0]] : null; break;
        case OPS.setGState: {
          for (const [key, val] of args[0] || []) {
            if (key === 'LW' && typeof val === 'number') st.lw = val;
            else if (key === 'D' && Array.isArray(val)) st.dash = val[0]?.length ? [...val[0]] : null;
          }
          break;
        }
        case OPS.setStrokeRGBColor: case OPS.setStrokeColor: case OPS.setStrokeColorN: { const c = colorArg(args); if (c != null) st.stroke = c; break; }
        case OPS.setFillRGBColor: case OPS.setFillColor: case OPS.setFillColorN: { const c = colorArg(args); if (c != null) st.fill = c; break; }
        case OPS.setStrokeGray: st.stroke = Math.round((args[0] ?? 0) * 255) * 0x10101; break;
        case OPS.setFillGray: st.fill = Math.round((args[0] ?? 0) * 255) * 0x10101; break;
        case OPS.beginMarkedContentProps: ocStack.push(args[0] === 'OC' ? args[1] || null : null); break;
        case OPS.beginMarkedContent: ocStack.push(null); break;
        case OPS.endMarkedContent: ocStack.pop(); break;
        // yazı durumu (yalnız renk / katman eşlemesi için konum izlenir)
        case OPS.beginText: tm = [1, 0, 0, 1, 0, 0]; tlm = [1, 0, 0, 1, 0, 0]; break;
        case OPS.setTextMatrix: tm = [...(args[0]?.length === 6 ? args[0] : args)]; tlm = tm.slice(); break;
        case OPS.moveText: tlm = mulM(tlm, [1, 0, 0, 1, args[0], args[1]]); tm = tlm.slice(); break;
        case OPS.setLeadingMoveText: st.lead = -args[1]; tlm = mulM(tlm, [1, 0, 0, 1, args[0], args[1]]); tm = tlm.slice(); break;
        case OPS.nextLine: tlm = mulM(tlm, [1, 0, 0, 1, 0, -st.lead]); tm = tlm.slice(); break;
        case OPS.setLeading: st.lead = args[0]; break;
        case OPS.setFont: st.fs = args[1] || 0; break;
        case OPS.setCharSpacing: st.cs = args[0] || 0; break;
        case OPS.setWordSpacing: st.ws = args[0] || 0; break;
        case OPS.setHScale: st.hs = (args[0] ?? 100) / 100; break;
        case OPS.setTextRise: st.rise = args[0] || 0; break;
        case OPS.setTextRenderingMode: st.mode = args[0] | 0; break;
        case OPS.showText: case OPS.showSpacedText: {
          const m = mulM(Dm, mulM(st.m, tm));
          const p = ap(m, 0, st.rise);
          const adv = textAdvance(args[0]), q = ap(m, adv, st.rise), h = ap(m, 0, st.rise + st.fs), r = Math.hypot(h[0] - p[0], h[1] - p[1]);
          const hid = relate([Math.min(p[0], q[0]) - r * 0.3, Math.min(p[1], q[1]) - r * 0.3, Math.max(p[0], q[0]) + r * 0.3, Math.max(p[1], q[1]) + r * 0.3], st.clip) === 'out'; // r6: kırpma dışında
          textRecs.push({ x: p[0], y: p[1], color: st.fill, oc: curOc(), mode: st.mode, hid });
          tm = mulM(tm, [1, 0, 0, 1, adv, 0]);
          break;
        }
        case OPS.paintImageXObject: case OPS.paintInlineImageXObject: case OPS.paintInlineImageXObjectGroup: case OPS.paintImageXObjectRepeat: case OPS.paintImageMaskXObject: case OPS.paintImageMaskXObjectGroup: case OPS.paintImageMaskXObjectRepeat:
          if (!skipped(curOc())) stats.images++; // görüntü nesneye çevrilmez; sonuç iletisinde söylenir
          break;
        case OPS.clip: case OPS.eoClip: pendClip = true; break;
        case OPS.constructPath: {
          const op = args[0], isClip = pendClip;
          pendClip = false;
          if (!opt.vectors && !isClip) break;
          const data = args[1]?.[0] ?? (typeof args[1]?.length === 'number' && typeof args[1][0] === 'number' ? args[1] : null);
          if (!data || typeof data.length !== 'number') break;
          const oc = curOc();
          if (skipped(oc) && !isClip) break;
          const m = mulM(Dm, st.m), box = st.clip;
          let subs = toSubpaths(data, m);
          if (isClip && st.clip) st.clip = meet(st.clip, boxOf(subs, true) || [0, 0, -1, -1]); // boyama önceki bölgeyle, sonrası yenisiyle
          if (!subs.length || !opt.vectors || skipped(oc)) break;
          const rel = relate(boxOf(subs), box);
          if (rel === 'out') { if (op !== OPS.endPath) stats.clipped++; break; }
          const paint = subs;
          if (rel === 'cross') { subs = clipStroke(op === OPS.closeStroke || op === OPS.closeFillStroke || op === OPS.closeEOFillStroke ? subs.map(shut) : subs, box); }
          const cf = rel === 'cross' ? clipFill(paint, box) : paint;
          if (op === OPS.stroke || op === OPS.closeStroke) emitStroke(subs, m, oc, rel === 'in' && op === OPS.closeStroke);
          else if (op === OPS.fill || op === OPS.eoFill) emitFill(cf, m, oc);
          else if (op === OPS.fillStroke || op === OPS.eoFillStroke || op === OPS.closeFillStroke || op === OPS.closeEOFillStroke) {
            emitFill(cf.map((s) => ({ ...s, segs: s.segs.slice() })), m, oc);
            emitStroke(subs, m, oc, rel === 'in' && (op === OPS.closeFillStroke || op === OPS.closeEOFillStroke)); // B / B*: açık yolun kapanış çizgisi çizilmez
          }
          break;
        }
        default: break;
      }
      if (ents.length + strokes.length > maxEnts) { stats.truncated = true; break; }
    }

    // birleştirme → nesneler
    let items = strokes.map((s) => ({ key: s.key, piece: s.piece }));
    const propsOf = new Map(strokes.map((s) => [s.key, s.props]));
    if (opt.join) items = joinPieces(items, joinTolPt);
    for (const it of items) {
      const pc = simplifyCollinear(it.piece, Math.min(joinTolPt, tolPt) * 0.5);
      const e = pieceToEntity(pc, propsOf.get(it.key), X);
      if (!e) continue;
      ents.push(e);
      if (e.type === 'LINE') stats.lines++; else if (e.type === 'ARC') stats.arcs++; else if (e.type === 'CIRCLE') stats.circles++;
      else if (e.type === 'ELLIPSE') stats.ellipses++; else stats.polylines++;
    }

    // yazılar
    if (opt.text) {
      const tc = await page.getTextContent();
      // eşleme ızgarası (kayıt başlangıç noktaları)
      const G = 8, grid = new Map();
      textRecs.forEach((r, idx) => { const key = `${Math.floor(r.x / G)},${Math.floor(r.y / G)}`; if (!grid.has(key)) grid.set(key, []); grid.get(key).push(idx); });
      let last = null; // son doğrudan eşlenen görünür kayıt (eşleşmeyen yazıya yalnız renk/katman ödünç verir)
      for (const it of tc.items) {
        if (o.strictLimit && ents.length >= maxEnts) { stats.truncated = true; break; }
        if (!it.str || !it.str.trim()) continue;
        const t = it.transform; // kullanıcı uzayı (CTM dahil)
        const p = ap(Dm, t[4], t[5]);
        const ux = ap(Dm, t[0], t[1]), o0 = ap(Dm, 0, 0), vy = ap(Dm, t[2], t[3]);
        const dir = [ux[0] - o0[0], ux[1] - o0[1]], up = [vy[0] - o0[0], vy[1] - o0[1]];
        const size = Math.hypot(up[0], up[1]);
        if (!(size > 0)) continue;
        // kayıt eşleme
        const tol = Math.min(G, Math.max(1, size * 0.5));
        let best = null, bd = Infinity;
        const gx = Math.floor(p[0] / G), gy = Math.floor(p[1] / G);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const idx of grid.get(`${gx + dx},${gy + dy}`) || []) {
          const r = textRecs[idx], d = Math.hypot(r.x - p[0], r.y - p[1]);
          if (d < bd) { bd = d; best = r; }
        }
        // Doğrudan eşleşme yoksa önceki kayıttan yalnız renk/katman ödünç alınır; görünmezlik ve katman atlama yalnız
        // doğrudan eşleşen kayda uygulanır (görünür bir yazı, önceki görünmez OCR yazısı yüzünden düşürülmez).
        const direct = best && bd <= tol ? best : null;
        if (direct && (direct.mode === 3 || direct.mode === 7)) continue; // görünmez yazı (OCR katmanı vb.)
        if (direct && (skipped(direct.oc) || direct.hid)) { if (direct.hid) stats.clipped++; continue; }
        if (direct) last = direct;
        const rec = direct || last;
        const oc = rec?.oc || [];
        const color = rec ? rec.color : 0;
        const wlen = Math.hypot(dir[0], dir[1]);
        const xs = wlen / size;
        const q = X.pt(p[0], p[1]);
        const ang = Math.atan2(dir[1], dir[0]) + rot;
        ents.push({ type: 'TEXT', layer: layerFor('text', color, oc), ...(mode === 'color' ? { colorIndex: 256 } : colorProps(color)), text: it.str,
          startPoint: { x: q[0], y: q[1], z: 0 }, endPoint: { x: q[0], y: q[1], z: 0 }, textHeight: size * k * 0.716, rotation: normA(ang),
          xScale: Math.abs(xs - 1) > 0.01 && isFinite(xs) ? +xs.toFixed(4) : 1, halign: 0, valign: 0 });
        stats.texts++;
      }
    }
    if (o.strictLimit && stats.truncated) break;
    if (o.cleanupPages) page.cleanup?.();
  }
  return {
    entities: ents, pages: total, page: list[0], pageList: list, texts: stats.texts, stats,
    layers: [...layerDefs.values()], linetypes: [...ltDefs.values()],
    ocgs: [...ocg.entries()].map(([id, g]) => ({ id, ...g })),
  };
}

/** ArrayBuffer'dan içe aktarma (belgeyi açar, işler, kapatır) */
export async function importPdf2(data, o, pdfjs) {
  const pdf = await openPdf(data, pdfjs);
  try { return await importPdfDoc(pdf, o, pdfjs); } finally { await closePdf(pdf); }
}

/**
 * Sonucun katman ve çizgi tipi tanımlarını belgeye ekler (nesneler eklenmeden önce çağrılır). Var olan katmanlara
 * dokunulmaz (yalnız gizli OCG katmanı yeni oluşturuluyorsa kapalı açılır). Ad çakışan farklı desenli çizgi tipleri
 * yeniden adlandırılır ve nesnelerdeki başvurular güncellenir.
 */
export function applyPdfImport(doc, r) {
  for (const L of r.layers || []) if (!doc.layers.has(L.name)) doc.addLayer(L.name, L.color || '#ffffff', { off: !!L.off });
  const rename = new Map();
  for (const lt of r.linetypes || []) {
    let name = lt.name.toUpperCase(), n = 1;
    const same = (d) => d && d.pattern?.length === lt.pattern.length && d.pattern.every((v, i) => Math.abs(v - lt.pattern[i]) <= 1e-9 * (1 + Math.abs(v)));
    while (doc.ltypes.has(name) && !same(doc.ltypes.get(name))) name = `${lt.name.toUpperCase()}_${++n}`;
    if (!doc.ltypes.has(name)) doc.ltypes.set(name, { name, pattern: lt.pattern.slice(), total: lt.pattern.reduce((s, v) => s + Math.abs(v), 0), desc: lt.desc });
    if (name !== lt.name) rename.set(lt.name, name);
  }
  if (rename.size) for (const e of r.entities) if (e.lineType && rename.has(e.lineType)) e.lineType = rename.get(e.lineType);
  return r;
}
