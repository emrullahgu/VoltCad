// Boşluk toleranslı iç nokta sınırı (AutoCAD HPGAPTOL) — DOM yok.
//
// Yöntem (kenar grafı): ezdxf `edgeminer.py` / `edgesmith.py` (Manfred Moitzi, MIT lisansı) fikrinden JS'te yeniden yazıldı;
// kod kopyalanmadı. edgeminer gevşek kenarları uç noktalarından tolerans içinde eşleyip kapalı halkaları arar; burada
// aynı fikir VoltCAD'in düzlemsel graf çözücüsüne (src/boundtools.js) uyarlanır:
//   1) görünür ilkellerden doğru parçaları toplanır (yaylar çizim parçalamasından),
//   2) "serbest uç" = başka hiçbir parçaya (ucuna ya da içine) değmeyen parça ucu (kesişimden bölünmemiş grafta derece 1),
//   3) her serbest uç, tolerans içindeki serbest uçlara (yakından uzağa en çok 6) ve EN YAKIN parça noktasına
//      (T-boşluğu: duvara varmayan çizgi) düz köprü parçasıyla bağlanır,
//   4) köprülerle birlikte düzlemsel graf kurulur, sarkan kenarlar budanır ve noktayı içeren en küçük çevrim (dış sınır)
//      ile adalar bulunur (regionFromSegments).
// Köprü boyu ≤ tolerans olduğundan yalnız tolerans ölçeğindeki açıklıkları kapatır; tolerans 0 iken köprü yoktur
// (eski davranış). Bölge ekranda tam görünmüyorsa arama dikdörtgeni bulunan sınırı (ve toleransı) kapsayana dek büyütülür.
import { collectSegments, regionFromSegments, ringArea } from './boundtools.js';
import { findBoundary } from './boundary.js';
import { infPrim } from './infline.js';
import { gridFrame } from './segpairs.js';
import { t } from './i18n.js';

/** Bir serbest ucun bağlanacağı en çok serbest uç sayısı (yoğun uç kümelerinde köprü patlamasını önler) */
const MAX_PAIRS = 6;

/** AutoCAD HPGAPTOL geçerli aralığı (çizim birimi) */
export const HPGAPTOL_MAX = 5000;

/** HPGAPTOL değerini doğrular: sayı/dize (virgül ondalık kabul) → 0…5000; geçersizse Error */
export function normalizeGapTol(v) {
  const n = typeof v === 'bigint' ? Number(v) : typeof v === 'string' ? Number(v.trim().replace(',', '.')) : Number(v);
  if (!Number.isFinite(n) || (typeof v === 'string' && !v.trim())) throw new Error(t('HPGAPTOL bir sayı olmalı'));
  if (n < 0 || n > HPGAPTOL_MAX) throw new Error(t('HPGAPTOL 0 ile {max} arasında olmalı', { max: HPGAPTOL_MAX }));
  return n;
}

/**
 * Araç seçeneği girişi: "T" / "TOL" / "HPGAPTOL" / "BOSLUK" (değer sorulur) ya da "T0,5" / "T 0.5" (doğrudan değer).
 * @returns {null | {ask: true} | {value: number} | {error: string}}
 */
export function parseGapTolOption(s) {
  const v = String(s).trim().toLocaleUpperCase('tr-TR').replace(/Ş/g, 'S').replace(/İ/g, 'I');
  if (/^(T|TOL|TOLERANS|HPGAPTOL|BOSLUK|GAP)$/.test(v)) return { ask: true };
  const m = v.match(/^(?:T|TOL|HPGAPTOL|BOSLUK)\s*=?\s*([-+]?[\d.,]+)$/);
  if (!m) return null;
  try { return { value: normalizeGapTol(m[1]) }; } catch (err) { return { error: err.message }; }
}

// ---------------- geometri yardımcıları ----------------
/** Noktanın parçaya uzaklığı ve en yakın nokta */
function nearestOnSeg(x, y, s) {
  const dx = s[2] - s[0], dy = s[3] - s[1], L2 = dx * dx + dy * dy;
  let t = L2 ? ((x - s[0]) * dx + (y - s[1]) * dy) / L2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = s[0] + t * dx, qy = s[1] + t * dy;
  return { d: Math.hypot(qx - x, qy - y), x: qx, y: qy, t };
}

function bboxOf(rings) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
  return [x0, y0, x1, y1];
}

/** Parçalar için köşe birleştirme toleransı (boundtools.planarGraph ile aynı ölçüt) */
function mergeEps(segs) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of segs) { x0 = Math.min(x0, s[0], s[2]); y0 = Math.min(y0, s[1], s[3]); x1 = Math.max(x1, s[0], s[2]); y1 = Math.max(y1, s[1], s[3]); }
  const diag = Math.hypot(x1 - x0, y1 - y0) || 1;
  const M = Math.max(Math.abs(x0), Math.abs(y0), Math.abs(x1), Math.abs(y1));
  return { eps: Math.max(diag * 1e-9, M * 64 * Number.EPSILON), box: [x0, y0, x1, y1], diag };
}

/**
 * Boşluk köprüleri: serbest uçları tolerans içindeki en yakın serbest uca ve en yakın parça noktasına bağlayan parçalar.
 * @param {number[][]} segs [x1,y1,x2,y2] parçaları
 * @param {number} tol boşluk toleransı (çizim birimi); ≤ 0 → []
 * @returns {number[][]} köprü parçaları (her biri ≤ tol uzunlukta, tekrarsız)
 */
export function bridgeSegments(segs, tol) {
  if (!(tol > 0) || !segs?.length) return [];
  const S = segs.filter((s) => s.every(Number.isFinite) && Math.abs(s[2] - s[0]) + Math.abs(s[3] - s[1]) > 0);
  const N = S.length;
  if (!N) return [];
  const { eps } = mergeEps(S), { x0: gx, y0: gy, diag } = gridFrame(S);
  const touch = eps * 4; // planarGraph'ın "parça üzerinde" ölçütü
  // ızgara: hücre ≥ tol → tolerans çevresi en çok 3×3 hücre
  const cell = Math.max(tol, diag / Math.max(8, Math.sqrt(N)));
  const cx = (x) => Math.floor((x - gx) / cell), cy = (y) => Math.floor((y - gy) / cell);
  const grid = new Map(), big = [];
  S.forEach((s, i) => {
    if (s.art) { big.push(i); return; } // kırpılmış XLINE / RAY
    const i0 = cx(Math.min(s[0], s[2])), i1 = cx(Math.max(s[0], s[2])), j0 = cy(Math.min(s[1], s[3])), j1 = cy(Math.max(s[1], s[3]));
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) { big.push(i); return; }
    for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) { const k = a * 1e7 + b; (grid.get(k) || grid.set(k, []).get(k)).push(i); }
  });
  const stamp = new Int32Array(N).fill(-1);
  let tick = 0;
  /** r yarıçaplı kare içindeki hücrelerdeki parçalar (tekrarsız) */
  const segsNear = (x, y, r, fn) => {
    tick++;
    const i0 = cx(x - r), i1 = cx(x + r), j0 = cy(y - r), j1 = cy(y + r);
    const visit = (j) => { if (stamp[j] !== tick) { stamp[j] = tick; fn(j); } };
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) { for (let j = 0; j < N; j++) visit(j); return; }
    for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) { const l = grid.get(a * 1e7 + b); if (l) for (const j of l) visit(j); }
    for (const j of big) visit(j);
  };

  // 1) serbest uçlar
  const free = []; // {x, y, seg}
  for (let i = 0; i < N; i++) {
    const s = S[i];
    for (const [x, y, bit] of [[s[0], s[1], 1], [s[2], s[3], 2]]) {
      if (s.art & bit) continue; // XLINE / RAY'in arama bölgesindeki kırpma ucu gerçek uç değildir
      let touched = false;
      segsNear(x, y, touch, (j) => { if (!touched && j !== i && nearestOnSeg(x, y, S[j]).d <= touch) touched = true; });
      if (!touched) free.push({ x, y, seg: i });
    }
  }
  if (!free.length) return [];
  const fgrid = new Map();
  free.forEach((f, k) => { const key = cx(f.x) * 1e7 + cy(f.y); (fgrid.get(key) || fgrid.set(key, []).get(key)).push(k); });

  // 2) köprüler
  const out = [], seen = new Set();
  const q = (v) => Math.round(v / eps);
  const add = (x1, y1, x2, y2) => {
    if (Math.hypot(x2 - x1, y2 - y1) <= touch) return;
    const a = q(x1) + ',' + q(y1), b = q(x2) + ',' + q(y2);
    const key = a < b ? a + '|' + b : b + '|' + a;
    if (seen.has(key)) return;
    seen.add(key); out.push([x1, y1, x2, y2]);
  };
  for (const f of free) {
    // tolerans içindeki serbest uçlar (aynı parçanın öbür ucu hariç), yakından uzağa en çok MAX_PAIRS tane:
    // çift çizgili duvarda kapı açıklığı — duvar ucu kapağı (kalınlık) ve karşı söve (açıklık) birlikte köprülenir
    const cand = [];
    const i0 = cx(f.x - tol), i1 = cx(f.x + tol), j0 = cy(f.y - tol), j1 = cy(f.y + tol);
    for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) {
      const l = fgrid.get(a * 1e7 + b);
      if (l) for (const k of l) { const g = free[k]; if (g === f || g.seg === f.seg) continue; const d = Math.hypot(g.x - f.x, g.y - f.y); if (d <= tol) cand.push([d, g]); }
    }
    cand.sort((p, r) => p[0] - r[0]);
    for (const [, g] of cand.slice(0, MAX_PAIRS)) add(f.x, f.y, g.x, g.y);
    // en yakın parça noktası (T-boşluğu: duvara varmayan çizgi)
    let bs = null, bsd = tol;
    segsNear(f.x, f.y, tol, (j) => { if (j === f.seg) return; const n = nearestOnSeg(f.x, f.y, S[j]); if (n.d <= bsd) { bsd = n.d; bs = n; } });
    if (bs && !cand.some(([, g]) => Math.hypot(bs.x - g.x, bs.y - g.y) <= touch)) add(f.x, f.y, bs.x, bs.y);
  }
  return out;
}

/** Köprü, halkanın bir kenarı üzerinde mi (orta noktası kenara çok yakın) */
function bridgeOnRing(b, ring, tolD) {
  const mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2;
  for (let i = 0, n = ring.length; i < n; i += 2) {
    const j = (i + 2) % n;
    if (nearestOnSeg(mx, my, [ring[i], ring[i + 1], ring[j], ring[j + 1]]).d <= tolD) return true;
  }
  return false;
}

/**
 * Parçalardan boşluk toleranslı bölge.
 * @returns {{outer:number[], islands:number[][], area:number, bridges:number[][]}|null}
 *   bridges: sınırın (dış veya ada) parçası olan köprüler
 */
export function regionWithGaps(segs, px, py, { gapTol = 0, islands = true } = {}) {
  if (!segs || segs.length < 1) return null;
  const all = gapTol > 0 ? segs.concat(bridgeSegments(segs, gapTol)) : segs;
  const reg = regionFromSegments(all, px, py, { islands });
  if (!reg) return null;
  const added = all.length > segs.length ? all.slice(segs.length) : [];
  const [x0, y0, x1, y1] = bboxOf([reg.outer]);
  const tolD = Math.max(1e-9 * Math.hypot(x1 - x0, y1 - y0), 1e-12);
  reg.bridges = added.filter((b) => bridgeOnRing(b, reg.outer, Math.max(tolD, 1e-7 * Math.hypot(b[2] - b[0], b[3] - b[1]))) || reg.islands.some((r) => bridgeOnRing(b, r, tolD)));
  return reg;
}

/**
 * Halka kipi doğrulaması: noktadan sağa (+x) atılan ışının çarptığı ilk parça, bulunan bölgenin dış halkasında ya da
 * bir adasında olmalı. Değilse ilk engel budanmış sarkan bir kenardır — ör. açıklığı toleranstan büyük bir oda: graf
 * çözücü o odanın çizgilerini budayıp noktayı saran bir sonraki kapalı halkayı (pafta çerçevesi, bina dış hattı)
 * döndürür; HATCH bunu tümüyle tarardı. Eski findBoundary'nin de kullandığı "sağa ışın" ölçütü.
 */
function rayHitsCycle(segs, px, py, reg) {
  let bx = Infinity;
  for (const s of segs) {
    if ((s[1] <= py) === (s[3] <= py)) continue;
    const x = s[0] + ((py - s[1]) * (s[2] - s[0])) / (s[3] - s[1]);
    if (x > px && x < bx) bx = x;
  }
  if (!Number.isFinite(bx)) return false;
  const { eps, diag } = mergeEps(segs);
  const tolD = Math.max(eps * 1e3, diag * 1e-7);
  const onRing = (r) => {
    for (let i = 0, n = r.length; i < n; i += 2) {
      const j = (i + 2) % n;
      if (nearestOnSeg(bx, py, [r[i], r[i + 1], r[j], r[j + 1]]).d <= tolD) return true;
    }
    return false;
  };
  return onRing(reg.outer) || reg.islands.some(onRing);
}

const covers = (a, b) => a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];
const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const grow = (r, m) => [r[0] - m, r[1] - m, r[2] + m, r[3] + m];
const validRect = (r) => Array.isArray(r) && r.length >= 4 && r.slice(0, 4).every(Number.isFinite) && r[2] >= r[0] && r[3] >= r[1];

/**
 * Arama kapsamı: XLINE / RAY kapsamın dışında da birbiriyle kesişebilir ve sınır kapatabilir. Kapsam yalnız bu kesişimleri
 * ve ışın başlangıçlarını (köprülenebilir uç) içerecek kadar, en çok çizimin 500 katına dek büyütülür (kırpma payı
 * infRegion ile önceki 100 katlık aramanın gerçek erişimi); sıradan nesneyle
 * kesişim zaten kapsamın içindedir. Sonsuz doğru yoksa `full` aynen döner.
 */
function infReach(doc, full, rect, tol) {
  const G = [];
  for (const x of doc.items?.values?.() || []) {
    if (!x.inf || !doc.isVisible(x)) continue;
    for (const p of x.prims) { const g = p.infinite && doc.primVisible(p) && infPrim(p); if (g) G.push(g); }
  }
  if (!G.length) return full;
  const u = full ? union(full, rect) : rect, cap = grow(u, 500 * Math.max(u[2] - u[0], u[3] - u[1], 1e-9));
  if (G.length > 2000) return cap; // çift sayısı patlamasın
  let out = full || rect;
  const add = (x, y) => { if (covers(cap, [x, y, x, y])) out = union(out, [x - tol, y - tol, x + tol, y + tol]); };
  for (let i = 0; i < G.length; i++) {
    const a = G[i];
    if (a.ray) add(a.x, a.y);
    for (let j = i + 1; j < G.length; j++) {
      const b = G[j], den = a.dx * b.dy - a.dy * b.dx;
      if (Math.abs(den) < 1e-12) continue;
      const s = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / den, q = ((b.x - a.x) * a.dy - (b.y - a.y) * a.dx) / den;
      if ((a.ray && s < -tol) || (b.ray && q < -tol)) continue;
      add(a.x + a.dx * s, a.y + a.dy * s);
    }
  }
  return out;
}

/**
 * Belgede iç noktanın bölgesi — boşluk toleranslı ve ekranla sınırlı olmayan arama.
 * İlk arama `view` dikdörtgeninde yapılır (eski davranış); bulunan sınır (toleransla genişletilmiş kutusu) dikdörtgenin
 * dışına taşıyorsa ya da sınır bulunamazsa dikdörtgen büyütülerek (en çok çizim kapsamına dek) yeniden aranır.
 * Sonuç, kutusu arama dikdörtgeni içinde kaldığında kesindir: o kutuya değen her nesne aramaya girmiştir.
 * @param {object} doc CadDocument (query, items, isVisible, primVisible, extents)
 * @param {number[]} view [x0,y0,x1,y1] ilk arama dikdörtgeni (genelde görünür ekran)
 * @param {{gapTol?:number, islands?:boolean, maxSegs?:number, mode?:'region'|'ring'}} opts
 *   mode 'ring': HATCH/ışık/alan — tolerans 0 iken önce boundary.js/findBoundary (eski çözücü) denenir; graf çözücünün
 *   sonucu yalnız sağa ışının ilk çarptığı parça bulunan dış halka ya da bir ada üzerindeyse kabul edilir (açık bir
 *   odada dıştaki çerçeve döndürülmez); sonuçta ada yok
 * @returns {{outer, islands, area, bridges, rect, expanded:boolean}|{tooMany:true}|null}
 */
export function pickRegion(doc, px, py, view, { gapTol = 0, islands = true, maxSegs = 40000, mode = 'region' } = {}) {
  const tol = gapTol > 0 ? gapTol : 0;
  const ext = doc.extents?.(false);
  let full = validRect(ext) ? grow(ext, tol) : null;
  let rect = validRect(view) ? view.slice(0, 4) : full ? full.slice() : [px - 1, py - 1, px + 1, py + 1];
  rect = union(rect, [px, py, px, py]);
  full = infReach(doc, full, rect, tol);
  const ringMode = mode === 'ring';
  const solve = (R) => {
    if (ringMode && !tol) {
      const ring = findBoundary(doc, px, py, R, maxSegs);
      if (ring) return { outer: ring, islands: [], area: ringArea(ring), bridges: [] };
    }
    const segs = collectSegments(doc, R, maxSegs);
    if (!segs) return { tooMany: true };
    if (!ringMode) return regionWithGaps(segs, px, py, { gapTol: tol, islands });
    // halka kipi: adalar yalnız doğrulama için hesaplanır, sonuçta yer almaz (HATCH/ışık/alan tek dış halka bekler)
    const reg = regionWithGaps(segs, px, py, { gapTol: tol, islands: true });
    if (!reg || !rayHitsCycle(segs.concat(reg.bridges), px, py, reg)) return null;
    return { outer: reg.outer, islands: [], area: ringArea(reg.outer), bridges: reg.bridges };
  };
  let best = null;
  for (let it = 0; it < 8; it++) {
    const reg = solve(rect);
    if (reg?.tooMany) return it === 0 ? reg : best;
    let next;
    if (reg) {
      const bb = bboxOf([reg.outer]);
      const need = grow(bb, tol);
      reg.rect = rect; reg.expanded = it > 0;
      if (covers(rect, need)) return reg;
      best = reg;
      const m = Math.max(bb[2] - bb[0], bb[3] - bb[1]) * 0.05;
      next = union(rect, grow(need, m));
    } else {
      if (!full || covers(rect, full)) return best;
      const w = rect[2] - rect[0], h = rect[3] - rect[1], s = Math.max(w, h, 1e-9);
      next = grow(rect, s); // her kenardan bir boy: ~3 kat
      if (full) next = [Math.max(next[0], Math.min(rect[0], full[0])), Math.max(next[1], Math.min(rect[1], full[1])), Math.min(next[2], Math.max(rect[2], full[2])), Math.min(next[3], Math.max(rect[3], full[3]))];
    }
    if (covers(rect, next)) return reg || best;
    rect = next;
  }
  // son çare: tüm çizim
  if (full && !covers(rect, full)) { const reg = solve(union(rect, full)); if (reg && !reg.tooMany) { reg.rect = union(rect, full); reg.expanded = true; return reg; } }
  return best;
}
