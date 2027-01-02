// Yıldırımdan korunma (IEC 62305-3:2010, dış YKS): yuvarlanan küre (plan ve kesit), ağ (göz) denetimi,
// iniş iletkenleri ve ayırma mesafesi. DOM içermez — arayüz: src/ext/lightning.js, testler: tests/lightning*.test.js
//
// Standart değerleri (IEC 62305-3:2010; kaynaklar ve doğrulama: docs/features/lightning.md):
//   Tablo 2  — yuvarlanan küre yarıçapı r ve göz boyutu w: I 20 m / 5×5 m, II 30 m / 10×10 m, III 45 m / 15×15 m, IV 60 m / 20×20 m
//   Tablo 4  — iniş iletkenleri arası tipik (tercih edilen) uzaklık: I 10 m, II 10 m, III 15 m, IV 20 m
//   5.3.3    — yalıtılmamış YKS'de iniş iletkeni sayısı en az 2
//   6.3, Denk. (4) — ayırma mesafesi s = ki · (kc / km) · l
//   Tablo 10 — ki: I 0,08; II 0,06; III ve IV 0,04
//   Tablo 11 — km: hava 1; beton, tuğla, ahşap 0,5
//   Tablo 12 — kc (yaklaşık): 1 iniş (yalnız yalıtılmış YKS) 1; 2 iniş 0,66; 3 ve daha fazla 0,44
// Geometrik bağıntılar (yuvarlanan küre tanımından, Pisagor):
//   çubuğun referans düzleminde koruduğu yarıçap  r = √(2·R·h − h²)  (h < R; h ≥ R → r = R)
//   iki uç arasında kürenin sehimi (penetrasyon derinliği)  p = R − √(R² − (d/2)²)
import { pathOf, pointAt } from './modify2.js';
import { planarGraph, faceCycles } from './boundtools.js';
import { t, tOut, tnOut, getOutLang, numLocale } from './i18n.js';
import { leadNum } from './leadnum.js';
import { round } from './report-round.js';
import { crossState } from './geo/common.js';

export const LPS = Object.freeze({
  I: Object.freeze({ R: 20, w: 5, d: 10, ki: 0.08 }),
  II: Object.freeze({ R: 30, w: 10, d: 10, ki: 0.06 }),
  III: Object.freeze({ R: 45, w: 15, d: 15, ki: 0.04 }),
  IV: Object.freeze({ R: 60, w: 20, d: 20, ki: 0.04 }),
});
export const LPS_CLASSES = ['I', 'II', 'III', 'IV'];
/** Tablo 11 — km (yalıtım malzemesi) */
export const KM_TABLE = [{ key: 'air', label: t('Hava'), km: 1 }, { key: 'solid', label: t('Beton, tuğla, ahşap'), km: 0.5 }];
/** Tablo 12 — kc yaklaşık değerleri (iniş iletkeni sayısına göre) */
export const KC_TABLE = [{ n: t('1 (yalnız yalıtılmış YKS)'), kc: 1 }, { n: '2', kc: 0.66 }, { n: t('3 ve daha fazla'), kc: 0.44 }];

export const LAYERS = Object.freeze({
  rod: 'YK-CUBUK', prot: 'YK-KORUMA', unprot: 'YK-KORUNMAYAN', cond: 'YK-ILETKEN', down: 'YK-INIS',
  sect: 'YK-KESIT', trace: 'YK-KESIT-IZ', touch: 'YK-KESIT-TEMAS', meshBad: 'YK-AG-HATA', note: 'YK-NOT',
});
export const LAYER_COLORS = Object.freeze({
  'YK-CUBUK': '#ffff00', 'YK-KORUMA': '#00ff00', 'YK-KORUNMAYAN': '#ff0000', 'YK-ILETKEN': '#ff7f00', 'YK-INIS': '#ff7f00',
  'YK-KESIT': '#00ff00', 'YK-KESIT-IZ': '#808080', 'YK-KESIT-TEMAS': '#ff0000', 'YK-AG-HATA': '#ff0000', 'YK-NOT': '#00ffff',
});
export const ROD_BLOCK = 'VC_YK_CUBUK';
export const DOWN_BLOCK = 'VC_YK_INIS';

const TAU = Math.PI * 2;
const num = (v) => (v === '' || v == null ? NaN : +String(v).replace(',', '.'));
/** Türkçe sayı biçimi */
export const fmtN = (v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }));

// ---------------- Tablo değerleri ve temel bağıntılar ----------------
/** LPS sınıfı değerleri (Tablo 2, Tablo 4, Tablo 10) ya da null */
export const lpsClass = (cls) => LPS[String(cls || '').toUpperCase()] || null;

/** Çubuğun (ucun) referans düzleminde koruduğu yarıçap: r = √(2Rh − h²) (h < R), h ≥ R → R */
export function protectedRadius(R, h) {
  if (!(R > 0) || !(h > 0)) return 0;
  if (h >= R) return R;
  return Math.sqrt(h * (2 * R - h));
}

/** İki uç arasında kürenin sehimi p = R − √(R² − (d/2)²); d/2 > R → Infinity (küre referans düzlemine değer) */
export function sphereSag(R, d) {
  const half = d / 2;
  if (!(R > 0) || !(half >= 0)) return NaN;
  if (half > R) return Infinity;
  return R - Math.sqrt(R * R - half * half);
}

/** Eşit yükseklikte iki uç için en büyük aralık: d = 2·√(2Rh − h²) (p = h koşulu) */
export const maxSpacing = (R, h) => 2 * protectedRadius(R, h);

/** Tablo 12 — kc (basit düzen): n = 1 → 1 (yalnız yalıtılmış YKS), 2 → 0,66, ≥ 3 → 0,44 */
export function kcSimple(n) {
  const k = num(n);
  if (!(k >= 1) || !Number.isInteger(k)) return null; // 2,5 iniş 3 sayılıp kc küçültülmez
  return k === 1 ? 1 : k === 2 ? 0.66 : 0.44;
}

/**
 * Ayırma mesafesi (6.3, Denk. 4): s = ki · (kc / km) · l
 * @param {{cls?:string, ki?:number, kc:number, km:number, l:number, dist?:number}} o  l [m], dist: mevcut uzaklık [m] (isteğe bağlı)
 */
export function separationDistance(o) {
  const errors = [];
  const c = lpsClass(o.cls);
  const ki = num(o.ki) > 0 ? num(o.ki) : c?.ki;
  const kc = num(o.kc), km = num(o.km), l = num(o.l);
  if (!(ki > 0)) errors.push(t('YKS sınıfı seçin (ki, Tablo 10)'));
  if (!(kc > 0 && kc <= 1)) errors.push(t('0 < kc ≤ 1 olmalı'));
  if (!(km > 0 && km <= 1)) errors.push(t('0 < km ≤ 1 olmalı'));
  if (!(l >= 0)) errors.push(t('l ≥ 0 olmalı (iletken boyunca en yakın eşpotansiyel bağlantı noktasına uzunluk)'));
  if (!(o.dist === '' || o.dist == null) && !(num(o.dist) >= 0 && num(o.dist) <= 1000)) errors.push(t('Mevcut uzaklık d geçersiz ({v})', { v: String(o.dist) }));
  if (errors.length) return { ok: false, errors };
  const s = ki * (kc / km) * l;
  const dist = num(o.dist);
  return { ok: true, ki, kc, km, l, s, dist: dist >= 0 ? dist : null, pass: dist >= 0 ? dist >= s - 1e-12 : null };
}

/** Gerekli iniş iletkeni sayısı: n = max(2, ⌈P / d⌉) — P çevre [m], d Tablo 4 tipik aralık [m] */
export function downConductorCount(P, d) {
  P = num(P); d = num(d);
  if (!(P > 0) || !(d > 0)) return null;
  const raw = P / d;
  const byPerimeter = Math.ceil(raw - 1e-9);
  const n = Math.max(2, byPerimeter);
  return { n, raw, byPerimeter, minRule: n > byPerimeter, spacing: P / n };
}

// ---------------- Halka yardımcıları ----------------
/** [[x,y],…] → yinelenen/kapanış noktası temizlenmiş, CCW halka */
export function normRing(pts, eps = 0) {
  const out = [];
  for (const p of pts || []) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > eps || Math.abs(q[1] - p[1]) > eps) out.push([+p[0], +p[1]]);
  }
  if (out.length > 1) { const a = out[0], b = out[out.length - 1]; if (Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps) out.pop(); }
  if (out.length >= 3 && signedArea(out) < 0) out.reverse();
  return out;
}
export function signedArea(r) {
  let a = 0;
  const x0 = r[0][0], y0 = r[0][1];
  for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += (p[0] - x0) * (q[1] - y0) - (q[0] - x0) * (p[1] - y0); }
  return a / 2;
}
export function pointInRing(x, y, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function perimeter(r) { let s = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; s += Math.hypot(q[0] - p[0], q[1] - p[1]); } return s; }
/** Noktanın halka kenarlarına en kısa uzaklığı */
export function distToRing(x, y, r) {
  let best = Infinity;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2)) : 0;
    best = Math.min(best, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
  }
  return best;
}
const bboxDiag = (pts) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return Math.hypot(x1 - x0, y1 - y0) || 1;
};

// ---------------- (1) Plan: referans düzleminde korunmayan alan ----------------
/** Doğru parçası a→b ile daire kesişim parametreleri (0..1) */
function segCircleT(a, b, c, r) {
  const dx = b[0] - a[0], dy = b[1] - a[1], fx = a[0] - c[0], fy = a[1] - c[1];
  const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - r * r;
  const D = B * B - 4 * A * C;
  if (!(A > 0) || D <= 0) return [];
  const s = Math.sqrt(D);
  return [(-B - s) / (2 * A), (-B + s) / (2 * A)];
}
const normAng = (a) => ((a % TAU) + TAU) % TAU;

/**
 * Çatı halkası − daireler birleşimi: alan (Green teoremi, kesin) ve sınır döngüleri (yay parçaları bulge ile kesin).
 * @param {number[][]} ring  [[x,y],…] (yön önemsiz)
 * @param {{x:number,y:number,r:number}[]} disks
 * @returns {{roofArea:number, area:number, loops:{x:number,y:number,bulge:number}[][], chainOk:boolean}}
 */
export function uncoveredRegion(ring, disks) {
  const R0 = normRing(ring);
  if (R0.length < 3) return { roofArea: 0, area: 0, loops: [], chainOk: true };
  const ox = R0[0][0], oy = R0[0][1]; // yerel orijin (büyük koordinatlarda yuvarlama hatasını azaltır)
  const rg = R0.map(([x, y]) => [x - ox, y - oy]);
  const L = bboxDiag(rg), eps = L * 1e-9;
  // eş ve başka dairenin içinde kalan daireler elenir (alan ve sınıra katkıları yoktur)
  const D0 = (disks || []).filter((d) => d.r > eps).map((d) => ({ x: d.x - ox, y: d.y - oy, r: d.r }));
  const D = D0.filter((d, i) => !D0.some((e, j) => j !== i && Math.hypot(d.x - e.x, d.y - e.y) + d.r <= e.r + eps && (e.r > d.r + eps || j < i)));
  const inDisk = (x, y, skip = -1) => D.some((d, j) => j !== skip && (x - d.x) ** 2 + (y - d.y) ** 2 < (d.r - eps) ** 2);
  const pieces = [];
  let area = 0;
  // çatı kenarları (CCW): dairelerin dışında kalan parçalar
  for (let i = 0; i < rg.length; i++) {
    const a = rg[i], b = rg[(i + 1) % rg.length];
    const ts = [0, 1];
    for (const d of D) for (const t of segCircleT(a, b, [d.x, d.y], d.r)) if (t > 1e-12 && t < 1 - 1e-12) ts.push(t);
    ts.sort((p, q) => p - q);
    for (let k = 0; k + 1 < ts.length; k++) {
      if (ts[k + 1] - ts[k] < 1e-12) continue;
      const tm = (ts[k] + ts[k + 1]) / 2;
      if (inDisk(a[0] + (b[0] - a[0]) * tm, a[1] + (b[1] - a[1]) * tm)) continue;
      const p = [a[0] + (b[0] - a[0]) * ts[k], a[1] + (b[1] - a[1]) * ts[k]], q = [a[0] + (b[0] - a[0]) * ts[k + 1], a[1] + (b[1] - a[1]) * ts[k + 1]];
      pieces.push({ t: 'seg', S: p, E: q });
      area += (p[0] * q[1] - q[0] * p[1]) / 2;
    }
  }
  // daire yayları: çatının içinde ve diğer dairelerin dışında kalanlar, saat yönünde (bölge solda kalır)
  D.forEach((d, i) => {
    const angs = [];
    D.forEach((e, j) => {
      if (j === i) return;
      const dx = e.x - d.x, dy = e.y - d.y, dd = Math.hypot(dx, dy);
      if (dd >= d.r + e.r || dd <= Math.abs(d.r - e.r) || dd < eps) return;
      const a = (d.r * d.r - e.r * e.r + dd * dd) / (2 * dd), hh = Math.sqrt(Math.max(0, d.r * d.r - a * a));
      const mx = d.x + (a * dx) / dd, my = d.y + (a * dy) / dd;
      angs.push(Math.atan2(my + (hh * dx) / dd - d.y, mx - (hh * dy) / dd - d.x), Math.atan2(my - (hh * dx) / dd - d.y, mx + (hh * dy) / dd - d.x));
    });
    for (let k = 0; k < rg.length; k++) {
      const a = rg[k], b = rg[(k + 1) % rg.length];
      for (const t of segCircleT(a, b, [d.x, d.y], d.r)) if (t >= -1e-12 && t <= 1 + 1e-12) angs.push(Math.atan2(a[1] + (b[1] - a[1]) * t - d.y, a[0] + (b[0] - a[0]) * t - d.x));
    }
    const at = (th) => [d.x + d.r * Math.cos(th), d.y + d.r * Math.sin(th)];
    const keep = (th) => { const [x, y] = at(th); return pointInRing(x, y, rg) && !inDisk(x, y, i); };
    const addArc = (a0, a1) => { // CCW aralık [a0, a1] saat yönünde (a1 → a0) izlenir
      pieces.push({ t: 'arc', c: [d.x, d.y], r: d.r, a0, a1, S: at(a1), E: at(a0) });
      area -= (d.r * d.r * (a1 - a0) + d.r * d.x * (Math.sin(a1) - Math.sin(a0)) - d.r * d.y * (Math.cos(a1) - Math.cos(a0))) / 2;
    };
    if (!angs.length) { if (keep(0)) addArc(0, TAU); return; }
    const s = [...new Set(angs.map((x) => normAng(x)))].sort((p, q) => p - q);
    const u = s.filter((x, k) => k === 0 || x - s[k - 1] > 1e-12);
    for (let k = 0; k < u.length; k++) {
      const a0 = u[k], a1 = k + 1 < u.length ? u[k + 1] : u[0] + TAU;
      if (a1 - a0 < 1e-12) continue;
      if (keep((a0 + a1) / 2)) addArc(a0, a1);
    }
  });
  const roofArea = signedArea(rg);
  area = Math.max(0, Math.min(roofArea, area));
  // döngüler (parçalar uç uca eklenir)
  const tol = L * 1e-7;
  const used = new Array(pieces.length).fill(false);
  const loops = [];
  let chainOk = true;
  const close = (p, q) => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol;
  for (let s0 = 0; s0 < pieces.length; s0++) {
    if (used[s0]) continue;
    const loop = [s0]; used[s0] = true;
    let cur = pieces[s0], guard = 0;
    while (!close(cur.E, pieces[s0].S) && guard++ < pieces.length) {
      const k = pieces.findIndex((p, j) => !used[j] && close(p.S, cur.E));
      if (k < 0) break;
      used[k] = true; loop.push(k); cur = pieces[k];
    }
    if (!close(cur.E, pieces[s0].S)) { chainOk = false; continue; }
    const verts = [];
    for (const k of loop) {
      const p = pieces[k];
      if (p.t === 'seg') { verts.push({ x: p.S[0] + ox, y: p.S[1] + oy, bulge: 0 }); continue; }
      const sw = p.a1 - p.a0, n = sw > Math.PI + 1e-9 ? 2 : 1, step = sw / n, bul = -Math.tan(step / 4);
      for (let m = 0; m < n; m++) { const th = p.a1 - m * step; verts.push({ x: p.c[0] + p.r * Math.cos(th) + ox, y: p.c[1] + p.r * Math.sin(th) + oy, bulge: bul }); }
    }
    if (verts.length >= 2) loops.push(verts);
  }
  return { roofArea, area, loops, chainOk };
}

/**
 * Komşu uç çiftleri (Gabriel grafı: çapı çift olan dairenin İÇİNDE başka uç yok; karede köşegenler de dahil olur)
 * ve küre sehimi kontrolü p ≤ min(h1, h2).
 */
export function rodPairs(rods, R) {
  const out = [];
  const n = rods.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = rods[i], b = rods[j];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (!(d > 0)) continue;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, r2 = (d / 2) ** 2 * (1 - 1e-9);
      let gab = true;
      for (let k = 0; k < n && gab; k++) if (k !== i && k !== j && (rods[k].x - mx) ** 2 + (rods[k].y - my) ** 2 < r2) gab = false;
      if (!gab) continue;
      const p = sphereSag(R, d), h = Math.min(a.h, b.h);
      out.push({ i, j, d, p, h, ok: p <= h * (1 + 1e-12) + 1e-12 });
    }
  }
  return out;
}

/**
 * Plan analizi (tüm uzunluklar aynı birimde): çatı halkası, uçlar {x, y, h}, küre yarıçapı R.
 */
export function planAnalysis(roof, rods, R) {
  const ring = normRing(roof);
  const warnings = [];
  if (ring.length < 3) return { ok: false, errors: [t('Çatı sınırı en az 3 köşeli kapalı bir çokgen olmalı')] };
  if (crossState([{ points: ring }])) return { ok: false, errors: [t('Çatı sınırı kendini kesiyor: korunan alan hesaplanamadı')] }; // ters yönlü ilmekler alanı siler, çatı "korunuyor" çıkardı
  if (!(R > 0)) return { ok: false, errors: [t('Küre yarıçapı R > 0 olmalı')] };
  const L = bboxDiag(ring);
  const disks = rods.map((r) => ({ x: r.x, y: r.y, h: r.h, r: protectedRadius(R, r.h) }));
  const tall = rods.filter((r) => r.h >= R).length;
  if (tall) warnings.push(t('{n} ucun yüksekliği h ≥ R: koruma yarıçapı R ile sınırlandı (yan darbe/uç yan yüzeyi ayrıca değerlendirilmeli)', { n: tall }));
  const bad = rods.filter((r) => !(r.h > 0)).length;
  if (bad) warnings.push(t('{n} ucun yüksekliği tanımsız veya ≤ 0 (koruma yarıçapı 0 alındı)', { n: bad }));
  const outside = rods.filter((r) => !pointInRing(r.x, r.y, ring) && distToRing(r.x, r.y, ring) > L * 1e-6).length;
  if (outside) warnings.push(t('{n} uç çatı sınırının dışında (aynı referans düzleminde kabul edildi)', { n: outside }));
  const reg = uncoveredRegion(ring, disks);
  if (!reg.chainOk) warnings.push(t('Korunmayan bölgenin sınırı tam izlenemedi (taramada eksik olabilir; alan hesabı etkilenmez)'));
  const pairs = rodPairs(rods, R);
  const ratio = reg.roofArea > 0 ? reg.area / reg.roofArea : 0;
  return {
    ok: true, ring, R, rods, disks, pairs, warnings,
    roofArea: reg.roofArea, area: reg.area, ratio, loops: reg.loops,
    pairsBad: pairs.filter((p) => !p.ok).length, protected: reg.area <= reg.roofArea * 1e-9,
  };
}

// ---------------- (2) Kesit: yuvarlanan küre (üst zarf) ----------------
/** En alttaki yatay parçalar bütün profil boyunca kesintisiz uzanıyor, iki ucundan yapı yükseliyor ve üstü açık yeri var: parapetli çatıdır, zemin değil */
function parapetRoof(low, high, gy, eps) {
  if (!low.length) return false;
  const X = (l) => l.map((s) => [Math.min(s.a[0], s.b[0]), Math.max(s.a[0], s.b[0])]).sort((p, q) => p[0] - q[0]), L = X(low), H = X(high);
  const x0 = L[0][0], x1 = Math.max(...L.map((q) => q[1]));
  if (H.some((q) => q[0] < x0 - eps || q[1] > x1 + eps)) return false;
  for (let i = 1, end = L[0][1]; i < L.length; i++) { if (L[i][0] > end + eps) return false; end = Math.max(end, L[i][1]); }
  if (![x0, x1].every((x) => high.some((s) => [s.a, s.b].some((p) => Math.abs(p[0] - x) <= eps && Math.abs(p[1] - gy) <= eps)))) return false;
  let end = x0;
  for (const q of H) { if (q[0] > end + eps) return true; end = Math.max(end, q[1]); }
  return end < x1 - eps;
}
/**
 * Kesitte kürenin yuvarlanması. segs: [{a:[x,y], b:[x,y], lps?:boolean}] (x yatay, y kot; tek birim).
 * Küre merkezinin izi, her x için engellerden R uzaklıktaki en yüksek merkezdir (parçaların R ötelemesinin ve uç noktaların
 * R yarıçaplı yaylarının üst zarfı). Zarfın kırık (vadi) noktalarında küre iki engele birden değer → korunan bölge sınırı yayı.
 * Düşey kenar boyunca kayma (sıçrama) noktalarında küre düşey yüzeye değer.
 * @param {{ground?:boolean}} opts ground: profilin en alt kotunda yatay zemin eklenir ve o kottaki yatay parçalar zemin sayılır
 *   (varsayılan: evet). Kapalıyken ya da profil yalnız düz çatıdan (iki ucunda parapet olabilir) oluşuyorsa bu parçalar yapıdır, çatı kotuna zemin eklenmez.
 */
export function sectionAnalysis(segs0, R, { ground = true, maxPrims = 1500 } = {}) {
  const errors = [], warnings = [];
  if (!(R > 0)) return { ok: false, errors: [t('Küre yarıçapı R > 0 olmalı')] };
  const segs = (segs0 || []).filter((s) => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) > 0).map((s) => ({ a: [...s.a], b: [...s.b], lps: !!s.lps, ground: !!s.ground }));
  if (!segs.length) return { ok: false, errors: [t('Kesit profili için çizgi/polyline seçin')] };
  if (segs.every((s) => s.lps)) return { ok: false, errors: [t('Seçimde yapı profili yok: yalnız yakalama ucu/iletkeni seçildi, korunma kontrol edilemedi')] };
  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  for (const s of segs) for (const p of [s.a, s.b]) { xmin = Math.min(xmin, p[0]); xmax = Math.max(xmax, p[0]); ymin = Math.min(ymin, p[1]); ymax = Math.max(ymax, p[1]); }
  const ext = Math.max(xmax - xmin, ymax - ymin, R);
  const eps = ext * 1e-9;
  const gy = ymin;
  const low = segs.filter((s) => Math.abs(s.a[1] - gy) <= eps && Math.abs(s.b[1] - gy) <= eps); // en alt kottaki yatay parçalar
  const high = segs.filter((s) => !s.lps && !low.includes(s));
  const asGround = ground && high.length > 0 && !parapetRoof(low.filter((s) => !s.lps), high, gy, eps);
  if (asGround) for (const s of low) s.ground = true;
  if (segs.every((s) => s.lps || s.ground)) return { ok: false, errors: [t('Seçimde yapı profili yok: yalnız yakalama ucu/iletkeni seçildi, korunma kontrol edilemedi')] };
  const nLow = low.filter((s) => !s.lps).length;
  if (asGround || (ground && !nLow)) segs.push({ a: [xmin - 1.5 * R, gy], b: [xmax + 1.5 * R, gy], lps: false, ground: true, synthetic: true });
  // uç noktalar (birleştirilmiş): tüm komşu parçalar LPS ise LPS, tümü zeminse zemin
  const pts = [];
  const ptOf = (p, s) => {
    let q = pts.find((o) => Math.abs(o.x - p[0]) <= eps && Math.abs(o.y - p[1]) <= eps);
    if (!q) { q = { x: p[0], y: p[1], lps: true, ground: true }; pts.push(q); }
    q.lps = q.lps && s.lps; q.ground = q.ground && s.ground;
    return q;
  };
  for (const s of segs) { ptOf(s.a, s); ptOf(s.b, s); }
  const pieces = [];
  for (const q of pts) pieces.push({ k: 'pt', x0: q.x - R, x1: q.x + R, q });
  for (const s of segs) {
    let a = s.a, b = s.b;
    if (Math.abs(b[0] - a[0]) <= eps) continue; // düşey: yalnız uçları zarfa katkı verir
    if (b[0] < a[0]) [a, b] = [b, a];
    const Ls = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / Ls, uy = (b[1] - a[1]) / Ls;
    const nx = -uy, ny = ux;
    pieces.push({ k: 'ln', s, a, b, nx, ny, m: uy / ux, x0: a[0] + R * nx, x1: b[0] + R * nx, y0: a[1] + R * ny });
  }
  if (pieces.length > maxPrims) return { ok: false, errors: [t('Profil çok karmaşık ({n} ilkel > {max}); seçimi sadeleştirin', { n: pieces.length, max: maxPrims })] };
  const f = (P, x) => (P.k === 'pt' ? P.q.y + Math.sqrt(Math.max(0, R * R - (x - P.q.x) ** 2)) : P.y0 + P.m * (x - P.x0));
  const X0 = xmin - 1.25 * R, X1 = xmax + 1.25 * R; // uçların yay tanım aralığının (±R) biraz dışına kadar
  // aday kırılma noktaları: tanım aralığı uçları ve parça çiftlerinin kesişimleri (fazlası zararsızdır)
  const cand = [X0, X1];
  for (const P of pieces) cand.push(P.x0, P.x1);
  for (let i = 0; i < pieces.length; i++) {
    const A = pieces[i];
    for (let j = i + 1; j < pieces.length; j++) {
      const B = pieces[j];
      if (A.x1 < B.x0 || B.x1 < A.x0) continue;
      if (A.k === 'ln' && B.k === 'ln') {
        if (Math.abs(A.m - B.m) > 1e-12) cand.push((B.y0 - A.y0 + A.m * A.x0 - B.m * B.x0) / (A.m - B.m));
      } else if (A.k === 'pt' && B.k === 'pt') {
        const dx = B.q.x - A.q.x, dy = B.q.y - A.q.y, d = Math.hypot(dx, dy);
        if (d < eps || d > 2 * R) continue;
        const hh = Math.sqrt(Math.max(0, R * R - (d / 2) ** 2)), mx = (A.q.x + B.q.x) / 2;
        cand.push(mx - (hh * dy) / d, mx + (hh * dy) / d);
      } else {
        const Lp = A.k === 'ln' ? A : B, Pp = A.k === 'pt' ? A : B;
        const c0 = Lp.y0 - Lp.m * Lp.x0 - Pp.q.y, px = Pp.q.x;
        const qa = 1 + Lp.m * Lp.m, qb = 2 * Lp.m * c0 - 2 * px, qc = px * px + c0 * c0 - R * R, D = qb * qb - 4 * qa * qc;
        if (D >= 0) { const sq = Math.sqrt(D); cand.push((-qb - sq) / (2 * qa), (-qb + sq) / (2 * qa)); }
      }
    }
  }
  const xs = [...new Set(cand.filter((x) => x >= X0 - eps && x <= X1 + eps).map((x) => Math.min(X1, Math.max(X0, x))))].sort((p, q) => p - q);
  const xu = xs.filter((x, k) => k === 0 || x - xs[k - 1] > eps);
  // aralıklar: orta noktada en yüksek merkez
  const iv = [];
  for (let k = 0; k + 1 < xu.length; k++) {
    const xm = (xu[k] + xu[k + 1]) / 2;
    let best = null, bv = -Infinity;
    for (const P of pieces) {
      if (xm < P.x0 - eps || xm > P.x1 + eps) continue;
      const v = f(P, xm);
      if (v > bv + eps) { bv = v; best = P; }
    }
    const last = iv[iv.length - 1];
    if (last && last.P === best) last.x1 = xu[k + 1];
    else iv.push({ x0: xu[k], x1: xu[k + 1], P: best });
  }
  // merkez izi (yaylar örneklenir)
  const trace = [];
  const runs = [];
  let run = null;
  for (const I of iv) {
    if (!I.P) { run = null; continue; }
    if (!run) { run = []; runs.push(run); }
    if (I.P.k === 'ln') { run.push([I.x0, f(I.P, I.x0)], [I.x1, f(I.P, I.x1)]); continue; }
    const q = I.P.q;
    const t0 = Math.acos(Math.max(-1, Math.min(1, (I.x0 - q.x) / R))), t1 = Math.acos(Math.max(-1, Math.min(1, (I.x1 - q.x) / R)));
    const n = Math.max(1, Math.ceil(Math.abs(t0 - t1) / (Math.PI / 90)));
    for (let m = 0; m <= n; m++) { const t = t0 + ((t1 - t0) * m) / n; run.push([q.x + R * Math.cos(t), q.y + R * Math.sin(t)]); }
  }
  for (const r of runs) { const c = []; for (const p of r) { const l = c[c.length - 1]; if (!l || Math.abs(l[0] - p[0]) > eps || Math.abs(l[1] - p[1]) > eps) c.push(p); } if (c.length >= 2) trace.push(c); }

  const touchOf = (P, cx, cy) => (P.k === 'pt' ? [P.q.x, P.q.y] : [cx - R * P.nx, cy - R * P.ny]);
  const clsOf = (lps, gr) => (lps ? 'lps' : gr ? 'ground' : 'struct');
  const touches = []; // {k:'pt'|'seg', p | a,b, cls}
  const bridges = [];
  const addBridge = (cx, cy, T1, T2) => {
    if (Math.hypot(T1[0] - T2[0], T1[1] - T2[1]) <= ext * 1e-7) return;
    const an = (T) => { let a = Math.atan2(T[1] - cy, T[0] - cx); if (a > Math.PI / 2) a -= TAU; return a; };
    const a1 = an(T1), a2 = an(T2);
    bridges.push({ c: [cx, cy], r: R, a0: Math.min(a1, a2), a1: Math.max(a1, a2), t1: a1 <= a2 ? T1 : T2, t2: a1 <= a2 ? T2 : T1 });
  };
  for (const I of iv) {
    if (!I.P || I.x1 - I.x0 <= eps) continue;
    if (I.P.k === 'pt') { touches.push({ k: 'pt', p: [I.P.q.x, I.P.q.y], cls: clsOf(I.P.q.lps, I.P.q.ground) }); continue; }
    const A = touchOf(I.P, I.x0, f(I.P, I.x0)), B = touchOf(I.P, I.x1, f(I.P, I.x1));
    touches.push({ k: 'seg', a: A, b: B, cls: clsOf(I.P.s.lps, I.P.s.ground) });
  }
  const verticals = segs.filter((s) => Math.abs(s.a[0] - s.b[0]) <= eps);
  for (let k = 0; k + 1 < iv.length; k++) {
    const A = iv[k].P, B = iv[k + 1].P, xb = iv[k].x1;
    if (!A || !B) continue;
    const yA = f(A, xb), yB = f(B, xb);
    if (Math.abs(yA - yB) <= ext * 1e-7) { // sürekli: vadi kırığı → köprü yayı
      if (A !== B) addBridge(xb, (yA + yB) / 2, touchOf(A, xb, yA), touchOf(B, xb, yB));
      continue;
    }
    // sıçrama: küre düşey bir yüzey boyunca kayar (merkez x = xb, kot hi → lo)
    const hi = Math.max(yA, yB), lo = Math.min(yA, yB), low = yA < yB ? A : B;
    for (const w of verticals) {
      const wx = w.a[0];
      if (Math.abs(Math.abs(wx - xb) - R) > ext * 1e-7) continue;
      const w0 = Math.min(w.a[1], w.b[1]), w1 = Math.max(w.a[1], w.b[1]);
      const y0 = Math.max(lo, w0), y1 = Math.min(hi, w1);
      if (y1 - y0 > eps) touches.push({ k: 'seg', a: [wx, y0], b: [wx, y1], cls: clsOf(w.lps, w.ground) });
      if (lo >= w0 - eps && lo <= w1 + eps) addBridge(xb, lo, [wx, lo], touchOf(low, xb, lo));
    }
  }
  const struct = touches.filter((t) => t.cls === 'struct');
  if (!segs.some((s) => s.lps)) warnings.push(t('Seçimde YK- katmanında yakalama ucu/iletkeni yok: tüm değme noktaları yapı üzerinde sayıldı'));
  return {
    ok: true, errors, warnings, R, groundY: gy, nLow, lowIs: asGround ? 'ground' : 'struct', xmin, xmax, trace, bridges, touches,
    structTouches: struct, lpsTouches: touches.filter((t) => t.cls === 'lps'), protected: struct.length === 0,
  };
}

// ---------------- (3) Ağ (göz) denetimi ----------------
/** Dışbükey zarf (monoton zincir), [[x,y]…] */
function hull(pts) {
  const P = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (P.length < 3) return P;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
/** En küçük alanlı çevreleyen dikdörtgen (dönen kumpas): {a ≤ b, angle} */
export function minAreaRect(pts) {
  const H = hull(pts);
  if (H.length < 3) { const d = H.length === 2 ? Math.hypot(H[1][0] - H[0][0], H[1][1] - H[0][1]) : 0; return { a: 0, b: d, angle: 0 }; }
  let best = null;
  for (let i = 0; i < H.length; i++) {
    const p = H[i], q = H[(i + 1) % H.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (!(L > 0)) continue;
    const ux = (q[0] - p[0]) / L, uy = (q[1] - p[1]) / L;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const r of H) { const u = r[0] * ux + r[1] * uy, v = -r[0] * uy + r[1] * ux; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const w = u1 - u0, h = v1 - v0;
    if (!best || w * h < best.area - 1e-12 * (w * h)) best = { area: w * h, a: Math.min(w, h), b: Math.max(w, h), angle: Math.atan2(uy, ux) };
  }
  return best;
}
const flatToPts = (r) => { const o = []; for (let i = 0; i < r.length; i += 2) o.push([r[i], r[i + 1]]); return o; };
/** Basit (CCW) çokgenin içinde kalan bir nokta: dışbükey kulak üçgeninin ağırlık merkezi */
export function interiorPoint(pts) {
  const n = pts.length;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const inTri = (p, a, b, c) => cr(a, b, p) >= 0 && cr(b, c, p) >= 0 && cr(c, a, p) >= 0;
  let bestTri = null, bestA = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
    const A = cr(a, b, c);
    if (!(A > 0)) continue;
    if (pts.some((p, k) => k !== i && k !== (i - 1 + n) % n && k !== (i + 1) % n && inTri(p, a, b, c) && !(p[0] === a[0] && p[1] === a[1]) && !(p[0] === c[0] && p[1] === c[1]))) continue;
    if (A > bestA) { bestA = A; bestTri = [a, b, c]; }
  }
  if (bestTri) return [(bestTri[0][0] + bestTri[1][0] + bestTri[2][0]) / 3, (bestTri[0][1] + bestTri[1][1] + bestTri[2][1]) / 3];
  const c = pts.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n], [0, 0]);
  return c;
}

/** faceCycles çıktısından delikli yüzler: her CW çevrim (bileşen dış konturu), onu içeren en küçük başka bileşen yüzünün deliğidir */
function facesWithHoles(cycles, tiny) {
  const ccw = cycles.filter((c) => c.area > tiny).map((c) => ({ area: c.area, comp: c.comp, P: flatToPts(c.ring), holes: [] }));
  for (const H of cycles) {
    if (!(H.area < -tiny)) continue;
    let best = null;
    for (const C of ccw) if (C.comp !== H.comp && (!best || C.area < best.area) && pointInRing(H.ring[0], H.ring[1], C.P)) best = C;
    if (best) best.holes.push(flatToPts(H.ring));
  }
  return ccw;
}
/** Delikli yüzün içinde (deliklerin dışında) bir nokta: kulak ağırlık merkezleri, sonra kenar ortalarından içe küçük ötelemeler */
function facePoint(F) {
  const ok = ([x, y]) => pointInRing(x, y, F.P) && !F.holes.some((H) => pointInRing(x, y, H));
  const c0 = interiorPoint(F.P);
  if (ok(c0)) return c0;
  const n = F.P.length;
  for (const f of [1e-2, 1e-4, 1e-6]) {
    for (let i = 0; i < n; i++) {
      const a = F.P[i], b = F.P[(i + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], Le = Math.hypot(dx, dy);
      if (!(Le > 0)) continue;
      const p = [(a[0] + b[0]) / 2 - (dy / Le) * Le * f, (a[1] + b[1]) / 2 + (dx / Le) * Le * f]; // CCW: iç taraf soldadır
      if (ok(p)) return p;
    }
  }
  return null;
}

/**
 * Ağ denetimi: çatı halkası + iletken parçaları [[x0,y0,x1,y1]…], izin verilen göz boyutu w (Tablo 2; aynı birim).
 * Gözler yalnız iletkenlerin oluşturduğu kapalı yüzlerdir; çatının hiçbir göz içinde kalmayan kısmı "ağ dışı" sayılır.
 */
export function meshAnalysis(roof, conductors, w) {
  const ring = normRing(roof);
  if (ring.length < 3) return { ok: false, errors: [t('Çatı sınırı en az 3 köşeli kapalı bir çokgen olmalı')] };
  if (crossState([{ points: ring }])) return { ok: false, errors: [t('Çatı sınırı kendini kesiyor: korunan alan hesaplanamadı')] }; // ters yönlü ilmekler alanı siler, çatı "korunuyor" çıkardı
  if (!(w > 0)) return { ok: false, errors: [t('Göz boyutu w > 0 olmalı')] };
  const segs = (conductors || []).filter((s) => Math.hypot(s[2] - s[0], s[3] - s[1]) > 0);
  const L = bboxDiag(ring), tiny = (L * 1e-6) ** 2;
  const roofArea = signedArea(ring);
  const cells = [], allCells = [];
  if (segs.length >= 3) {
    const G = planarGraph(segs);
    for (const c of faceCycles(G)) {
      if (!(c.area > tiny)) continue;
      const P = flatToPts(c.ring), ip = interiorPoint(P);
      allCells.push(P);
      // çatıyla örtüşen gözler değerlendirilir
      const overlaps = pointInRing(ip[0], ip[1], ring) || P.some(([x, y]) => pointInRing(x, y, ring)) || ring.some(([x, y]) => pointInRing(x, y, P));
      if (!overlaps) continue;
      const rect = minAreaRect(P);
      cells.push({ ring: P, area: c.area, a: rect.a, b: rect.b, angle: rect.angle, ip, ok: rect.b <= w * (1 + 1e-9) });
    }
  }
  // çatının ağ dışında kalan kısımları: çatı kenarları + iletkenler düzlemsel grafının çatı içindeki yüzlerinden
  // (ayrı bileşenler yüzün delikleri sayılır) hiçbir gözün içinde olmayanlar
  const uncovered = [];
  let uncoveredArea = 0;
  const roofSegs = ring.map((p, i) => [p[0], p[1], ring[(i + 1) % ring.length][0], ring[(i + 1) % ring.length][1]]);
  for (const F of facesWithHoles(faceCycles(planarGraph([...roofSegs, ...segs])), tiny)) {
    const ip = facePoint(F);
    if (!ip || !pointInRing(ip[0], ip[1], ring)) continue;
    if (allCells.some((cl) => pointInRing(ip[0], ip[1], cl))) continue;
    uncovered.push([F.P, ...F.holes]);
    uncoveredArea += F.area - F.holes.reduce((s, H) => s + Math.abs(signedArea(H)), 0);
  }
  // çatı kenarının iletkenle örtülen oranı (aynı doğru üzerinde, geometrik tolerans)
  const tolE = L * 1e-6;
  let covered = 0;
  const per = perimeter(ring);
  for (const [x0, y0, x1, y1] of roofSegs) {
    const dx = x1 - x0, dy = y1 - y0, El = Math.hypot(dx, dy);
    if (!(El > 0)) continue;
    const iv = [];
    for (const s of segs) {
      const d0 = Math.abs((s[0] - x0) * dy - (s[1] - y0) * dx) / El, d1 = Math.abs((s[2] - x0) * dy - (s[3] - y0) * dx) / El;
      if (d0 > tolE || d1 > tolE) continue;
      let t0 = ((s[0] - x0) * dx + (s[1] - y0) * dy) / (El * El), t1 = ((s[2] - x0) * dx + (s[3] - y0) * dy) / (El * El);
      if (t0 > t1) [t0, t1] = [t1, t0];
      t0 = Math.max(0, t0); t1 = Math.min(1, t1);
      if (t1 > t0) iv.push([t0, t1]);
    }
    iv.sort((p, q) => p[0] - q[0]);
    let c0 = -1, c1 = -1, sum = 0;
    for (const [a, b] of iv) { if (a > c1) { if (c1 > c0) sum += c1 - c0; c0 = a; c1 = b; } else c1 = Math.max(c1, b); }
    if (c1 > c0) sum += c1 - c0;
    covered += sum * El;
  }
  const worst = cells.reduce((m, c) => (!m || c.b > m.b ? c : m), null);
  const badCells = cells.filter((c) => !c.ok);
  return {
    ok: true, ring, w, cells, badCells, worst, maxB: worst?.b ?? null, maxA: worst?.a ?? null,
    roofArea, uncovered, uncoveredArea, uncoveredRatio: roofArea > 0 ? uncoveredArea / roofArea : 0,
    edgeCovered: covered, perimeter: per, edgeRatio: per > 0 ? Math.min(1, covered / per) : 0,
    pass: cells.length > 0 && !badCells.length && uncoveredArea <= roofArea * 1e-9,
  };
}

// ---------------- (4) İniş iletkenleri ----------------
/** Kapalı halka üzerinde başlangıç köşesinden (s0 kaydırmalı) eşit aralıklı n nokta */
export function equalPositions(ring, n, s0 = 0) {
  const r = normRing(ring);
  const pts = [...r, r[0]];
  const P = perimeter(r);
  const out = [];
  for (let k = 0; k < n; k++) {
    const s = (((s0 + (k * P) / n) % P) + P) % P;
    const q = pointAt(pts, s);
    if (q) out.push({ x: q.x, y: q.y, s });
  }
  return { pts: out, P, spacing: n ? P / n : 0 };
}
/**
 * Köşelerden başlayan yerleşim: dışbükey köşelerin (yön değişimi ≥ minTurnDeg) tümüne iniş, köşeler arası kenar
 * boyunca aralık ≤ d olacak şekilde ara inişler (her kenar ⌈Lk/d⌉ eşit parçaya bölünür).
 */
export function cornerPositions(ring, d, minTurnDeg = 20) {
  const r = normRing(ring);
  const n = r.length, P = perimeter(r);
  const cum = [0];
  for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + Math.hypot(r[i % n][0] - r[i - 1][0], r[i % n][1] - r[i - 1][1]));
  const corners = [];
  for (let i = 0; i < n; i++) {
    const a = r[(i - 1 + n) % n], b = r[i], c = r[(i + 1) % n];
    const t1 = Math.atan2(b[1] - a[1], b[0] - a[0]), t2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let turn = t2 - t1; while (turn > Math.PI) turn -= TAU; while (turn < -Math.PI) turn += TAU;
    if (turn * 180 / Math.PI >= minTurnDeg) corners.push(cum[i]); // CCW halkada sola dönüş = dışbükey köşe
  }
  if (corners.length < 2) return { ...equalPositions(r, Math.max(2, Math.ceil(P / d - 1e-9))), corners: corners.length };
  const pts = [...r, r[0]];
  const ss = [];
  for (let k = 0; k < corners.length; k++) {
    const a = corners[k], b = k + 1 < corners.length ? corners[k + 1] : corners[0] + P;
    const m = Math.max(1, Math.ceil((b - a) / d - 1e-9));
    for (let j = 0; j < m; j++) ss.push(a + ((b - a) * j) / m);
  }
  const out = ss.map((s) => { const q = pointAt(pts, ((s % P) + P) % P); return { x: q.x, y: q.y, s: ((s % P) + P) % P }; });
  let maxGap = 0;
  for (let k = 0; k < ss.length; k++) maxGap = Math.max(maxGap, (k + 1 < ss.length ? ss[k + 1] : ss[0] + P) - ss[k]);
  return { pts: out, P, spacing: maxGap, corners: corners.length };
}

// ---------------- Çizim nesneleri ----------------
const ln = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', colorIndex: 0, startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
const ci = (x, y, r) => ({ type: 'CIRCLE', layer: '0', colorIndex: 0, center: { x, y, z: 0 }, radius: r });
const attdef = (tag, x, y, h, flags = 0) => ({ type: 'ATTDEF', layer: '0', colorIndex: 0, tag, prompt: tag, text: '', startPoint: { x, y }, endPoint: { x, y }, textHeight: h, rotation: 0, xScale: 1, halign: 0, valign: 0, flags });
/** Blok tanımları (birim boy ~1; ekleme ölçeği sembol boyudur) */
export const BLOCK_DEFS = Object.freeze({
  [ROD_BLOCK]: [ci(0, 0, 0.3), ci(0, 0, 0.08), ln(0, 0.3, 0, 0.7), ln(-0.12, 0.52, 0, 0.7), ln(0.12, 0.52, 0, 0.7), attdef('YK_H', 0.42, -0.1, 0.28)],
  [DOWN_BLOCK]: [ci(0, 0, 0.3), ln(0, 0.3, 0, -0.3), ln(-0.14, -0.12, 0, -0.3), ln(0.14, -0.12, 0, -0.3), attdef('YK_NO', 0.42, 0.05, 0.28), attdef('YK_L', 0.42, -0.35, 0.22)],
});
/** Blok tanımını belgeye ekler (yoksa) */
export function ensureLpsBlock(doc, name) {
  if (doc.blocks.has(name)) return doc.blocks.get(name);
  const ents = BLOCK_DEFS[name];
  if (!ents) return null;
  const blk = { name, basePoint: { x: 0, y: 0, z: 0 }, entities: structuredClone(ents) };
  doc.blocks.set(name, blk);
  return blk;
}
/** INSERT + ATTRIB'ler (öznitelikler blok tanımındaki ATTDEF konumlarından) */
export function makeInsert(name, x, y, s, layer, attrs = {}, rot = 0) {
  const e = { type: 'INSERT', layer, colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: s, yScale: s, zScale: s, rotation: rot, columnCount: 1, rowCount: 1 };
  const c = Math.cos(rot), sn = Math.sin(rot);
  const atts = [];
  for (const d of BLOCK_DEFS[name] || []) {
    if (d.type !== 'ATTDEF' || !(d.tag in attrs)) continue;
    const px = x + s * (c * d.startPoint.x - sn * d.startPoint.y), py = y + s * (sn * d.startPoint.x + c * d.startPoint.y);
    atts.push({ type: 'ATTRIB', layer, colorIndex: 256, tag: d.tag, text: String(attrs[d.tag]), startPoint: { x: px, y: py }, endPoint: { x: px, y: py }, textHeight: d.textHeight * s, rotation: rot, xScale: 1, halign: 0, valign: 0, flags: d.flags });
  }
  if (atts.length) e.attribs = atts;
  return e;
}
const attrText = (a) => (typeof a?.text === 'object' ? a.text?.text : a?.text) ?? '';
export function getAttrText(e, tag) { const a = (e?.attribs || []).find((x) => String(x.tag).toUpperCase() === tag); return a ? String(attrText(a)) : null; }
/** "h=2,5 m" → 2.5, "L=1.250,5 m" → 1250.5 */
export const parseNum = (s) => leadNum(s);
/** INSERT ekleme noktası (OCS −Z: x ters) */
export { insXY as insertXY } from './ocs.js';

const hatchOf = (loops, layer, size) => {
  const sc = Math.max(1e-6, size / (60 * 3.175)), d = 3.175 * sc, a = Math.PI / 4;
  return {
    type: 'HATCH', layer, colorIndex: 256, patternName: 'ANSI31', solidFill: 0, associativity: 0, hatchStyle: 0, patternType: 1, patternAngle: 0, patternScale: sc,
    numberOfBoundaryPaths: loops.length,
    boundaryPaths: loops.map((v) => ({ boundaryPathTypeFlag: 2, hasBulge: v.some((q) => q.bulge), isClosed: true, numberOfVertices: v.length, vertices: v.map((q) => ({ x: q.x, y: q.y, bulge: q.bulge || 0 })) })),
    numberOfDefinitionLines: 1, definitionLines: [{ angle: a, base: { x: 0, y: 0 }, offset: { x: -Math.sin(a) * d, y: Math.cos(a) * d }, numberOfDashLengths: 0, dashLengths: [] }],
    extrusionDirection: { x: 0, y: 0, z: 1 },
  };
};
const mtext = (x, y, th, lines, layer = LAYERS.note) => ({ type: 'MTEXT', layer, colorIndex: 256, insertionPoint: { x, y, z: 0 }, textHeight: th, rectWidth: 0, attachmentPoint: 1, rotation: 0, lineSpacing: 1, text: lines.join('\\P') });
const textE = (x, y, th, s, layer) => ({ type: 'TEXT', layer, colorIndex: 256, text: s, startPoint: { x, y }, endPoint: { x, y }, textHeight: th, rotation: 0, xScale: 1, halign: 1, valign: 2 });

/** Plan analizi çizimi: koruma daireleri, korunmayan bölge taraması, sağlamayan çiftler, not (birim: çizim; toM: çizim → m) */
export function planEntities(res, { toM = 1, cls = '', th = 1, refZ = null, note = true } = {}) {
  const ents = [];
  for (const d of res.disks) if (d.r > 0) ents.push({ type: 'CIRCLE', layer: LAYERS.prot, colorIndex: 256, center: { x: d.x, y: d.y, z: 0 }, radius: d.r });
  if (res.loops.length && res.area > 0) ents.push(hatchOf(res.loops, LAYERS.unprot, bboxDiag(res.ring)));
  for (const p of res.pairs) {
    if (p.ok) continue;
    const a = res.rods[p.i], b = res.rods[p.j];
    ents.push({ type: 'LINE', layer: LAYERS.unprot, colorIndex: 256, startPoint: { x: a.x, y: a.y, z: 0 }, endPoint: { x: b.x, y: b.y, z: 0 } });
    ents.push(textE((a.x + b.x) / 2, (a.y + b.y) / 2, th * 0.8, `p=${isFinite(p.p) ? fmtN(p.p * toM, 2) : '∞'} m > h=${fmtN(p.h * toM, 2)} m`, LAYERS.unprot));
  }
  if (note) {
    let x0 = Infinity, y0 = Infinity;
    for (const [x, y] of res.ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); }
    const A = (v) => fmtN(v * toM * toM, 2);
    ents.push(mtext(x0, y0 - th * 1.5, th, [
      refZ != null && isFinite(refZ) ? tOut('YILDIRIMDAN KORUNMA — YUVARLANAN KÜRE (PLAN), referans düzlemi +{z} m', { z: fmtN(refZ, 2) }) : tOut('YILDIRIMDAN KORUNMA — YUVARLANAN KÜRE (PLAN)'),
      tOut('YKS {cls}: R = {R} m; {n} uç; r = √(2Rh − h²)', { cls, R: fmtN(res.R * toM, 0), n: res.rods.length }),
      tOut('Çatı {roof} m², korunmayan {area} m² (%{pct})', { roof: A(res.roofArea), area: A(res.area), pct: fmtN(res.ratio * 100, 1) }) + (res.pairsBad ? '; ' + tOut('{n} uç çiftinde p > h', { n: res.pairsBad }) : ''),
    ]));
  }
  return ents;
}

/** Kesit analizi çizimi: köprü yayları, merkez izi, yapı üzerindeki değme noktaları/parçaları, not */
export function sectionEntities(res, { toM = 1, cls = '', th = 1, mark = null, note = true } = {}) {
  const ents = [];
  const mk = mark || th * 0.6;
  for (const b of res.bridges) {
    ents.push({ type: 'ARC', layer: LAYERS.sect, colorIndex: 256, center: { x: b.c[0], y: b.c[1], z: 0 }, radius: b.r, startAngle: normAng(b.a0), endAngle: normAng(b.a1) });
  }
  for (const t of res.trace) ents.push({ type: 'LWPOLYLINE', layer: LAYERS.trace, colorIndex: 256, flag: 0, constantWidth: 0, vertices: t.map(([x, y]) => ({ x, y, bulge: 0 })) });
  for (const t of res.structTouches) {
    if (t.k === 'pt') ents.push({ type: 'CIRCLE', layer: LAYERS.touch, colorIndex: 256, center: { x: t.p[0], y: t.p[1], z: 0 }, radius: mk });
    else if (Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1]) > 1e-9 * res.R) ents.push({ type: 'LWPOLYLINE', layer: LAYERS.touch, colorIndex: 256, flag: 0, constantWidth: mk * 0.5, vertices: [{ x: t.a[0], y: t.a[1], bulge: 0 }, { x: t.b[0], y: t.b[1], bulge: 0 }] });
    else ents.push({ type: 'CIRCLE', layer: LAYERS.touch, colorIndex: 256, center: { x: t.a[0], y: t.a[1], z: 0 }, radius: mk });
  }
  if (note) {
    ents.push(mtext(res.xmin, res.groundY - th * 1.5, th, [
      tOut('YILDIRIMDAN KORUNMA — YUVARLANAN KÜRE (KESİT), YKS {cls}: R = {R} m', { cls, R: fmtN(res.R * toM, 0) }),
      res.protected ? tOut('Küre yapıya değmiyor: yapı korunan bölgede') : tOut('Küre yapıya {n} yerde değiyor (kırmızı işaretli) — korunmasız', { n: res.structTouches.length }),
    ]));
  }
  return ents;
}

/** Ağ denetimi çizimi: sınırı aşan gözler ve ağ dışı çatı bölümleri YK-AG-HATA katmanında taranır, not */
export function meshEntities(res, { toM = 1, cls = '', th = 1, note = true } = {}) {
  const ents = [];
  const size = bboxDiag(res.ring);
  const loop = (P) => P.map(([x, y]) => ({ x, y, bulge: 0 }));
  if (res.badCells.length) ents.push(hatchOf(res.badCells.map((c) => loop(c.ring)), LAYERS.meshBad, size));
  if (res.uncovered.length) ents.push(hatchOf(res.uncovered.flatMap((rings) => rings.map(loop)), LAYERS.meshBad, size)); // ağ dışı çatı
  for (const c of res.badCells) ents.push(textE(c.ip[0], c.ip[1], th * 0.8, `${fmtN(c.a * toM, 2)} × ${fmtN(c.b * toM, 2)} m`, LAYERS.meshBad));
  if (note) {
    let x0 = Infinity, y0 = Infinity;
    for (const [x, y] of res.ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); }
    ents.push(mtext(x0, y0 - th * 8, th, [ // plan notunun (y0 − 1,5·th, 3 satır) altında
      tOut('YILDIRIMDAN KORUNMA — AĞ (GÖZ) DENETİMİ, YKS {cls}: w = {w} × {w} m', { cls, w: fmtN(res.w * toM, 0) }),
      res.cells.length ? (res.badCells.length ? tOut('{n} göz; en büyük {a} × {b} m — {bad} göz sınırı aşıyor', { n: res.cells.length, a: fmtN(res.maxA * toM, 2), b: fmtN(res.maxB * toM, 2), bad: res.badCells.length }) : tOut('{n} göz; en büyük {a} × {b} m — uygun', { n: res.cells.length, a: fmtN(res.maxA * toM, 2), b: fmtN(res.maxB * toM, 2) })) : tOut('Kapalı göz oluşmuyor'),
      tOut('Ağ dışında kalan çatı: {area} m² (%{pct})', { area: fmtN(res.uncoveredArea * toM * toM, 2), pct: fmtN(res.uncoveredRatio * 100, 1) }),
    ]));
  }
  return ents;
}

// ---------------- (6) Metraj ----------------
const PATH_TYPES = new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'ARC', 'CIRCLE', 'SPLINE', 'ELLIPSE']);
/** Yolun uzunluğu (çizim birimi) */
export function entityLength(e, blocks) {
  if (!PATH_TYPES.has(e?.type)) return 0;
  const P = pathOf(e, blocks);
  if (!P) return 0;
  let L = 0;
  for (let i = 1; i < P.pts.length; i++) L += Math.hypot(P.pts[i][0] - P.pts[i - 1][0], P.pts[i][1] - P.pts[i - 1][1]);
  return L;
}
/**
 * Yıldırımdan korunma metrajı (boq.js satır biçiminde): yakalama çubukları (yüksekliğe göre), iniş iletkeni adedi ve boyu,
 * YK-ILETKEN katmanındaki yakalama iletkeni boyu.
 * @returns {{rows:{grp,item,qty,unit,note?}[], notes:string[], skipBlocks:string[], totals:object}}
 */
export function lpsBoq(doc, { toM = 1, defaultL = null } = {}) {
  const GRP = tOut('Yıldırımdan korunma (IEC 62305-3)');
  const rods = new Map();
  let nRod = 0, nDown = 0, Ldown = 0, missingL = 0, Lcond = 0, nCond = 0;
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (!e) continue;
    if (e.type === 'INSERT' && (e.name === ROD_BLOCK || e.name === DOWN_BLOCK)) {
      const k = Math.max(1, e.columnCount || 1) * Math.max(1, e.rowCount || 1);
      if (e.name === ROD_BLOCK) {
        const h = parseNum(getAttrText(e, 'YK_H'));
        const key = h > 0 ? tOut('Yakalama çubuğu, h = {h} m', { h: fmtN(h, 2) }) : tOut('Yakalama çubuğu (yükseklik tanımsız)');
        rods.set(key, (rods.get(key) || 0) + k); nRod += k;
      } else {
        nDown += k;
        const L = parseNum(getAttrText(e, 'YK_L'));
        if (L > 0) Ldown += L * k; else if (num(defaultL) > 0) Ldown += num(defaultL) * k; else missingL += k;
      }
      continue;
    }
    if (String(e.layer || '').toUpperCase() === LAYERS.cond && PATH_TYPES.has(e.type)) { Lcond += entityLength(e, doc.blocks) * toM; nCond++; }
  }
  const rows = [];
  for (const [k, v] of [...rods].sort((a, b) => a[0].localeCompare(b[0], 'tr', { numeric: true }))) rows.push({ grp: GRP, item: k, qty: v, unit: tOut('adet') });
  if (nCond) rows.push({ grp: GRP, item: tOut('Yakalama iletkeni ({layer} katmanı)', { layer: LAYERS.cond }), qty: round(Lcond, 3), unit: 'm', note: tnOut('{n} nesne', '{n} nesne', nCond) });
  if (nDown) {
    rows.push({ grp: GRP, item: tOut('İniş iletkeni'), qty: nDown, unit: tOut('adet') });
    if (Ldown > 0) rows.push({ grp: GRP, item: tOut('İniş iletkeni boyu'), qty: round(Ldown, 3), unit: 'm', note: missingL ? tOut('{n} inişte boy tanımsız (dahil değil)', { n: missingL }) : '' });
  }
  const notes = [];
  if (nRod || nDown || nCond) notes.push(tOut('Yıldırımdan korunma: yakalama iletkeni boyu yalnız YK-ILETKEN katmanındaki çizgi/polyline nesnelerinden, iniş boyu iniş sembollerinin YK_L özniteliğinden toplanmıştır; bağlantı/klemens, tutucu ve büküm payları dahil değildir.'));
  return { rows, notes, skipBlocks: [ROD_BLOCK, DOWN_BLOCK], totals: { nRod, nDown, Ldown, missingL, Lcond, nCond } };
}
