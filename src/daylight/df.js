// Gün ışığı faktörü (DF) — pencere tümlevi ile gök bileşeni (SC), dış yansıyan bileşen (ERC), BRE bölünmüş akı iç
// yansıyan bileşen (IRC) ve ortalama DF (Dalga 4, dl-df-splitflux). Saf, DOM'suz; worker'da da çalışır
// (src/daylight/df.worker.js). Belge: docs/features/daylight-df.md
//
// Tanım (CIE): DF = E_iç / E_dış,yatay × 100 [%], E_dış,yatay engelsiz gökten yatay aydınlık düzeyi, varsayılan gök CIE
// geleneksel kapalı gök (src/daylight/sky.js). DF = SC + ERC + IRC (bölünmüş akı; BRE Digest 309/310, BR 209 — yalnız
// formül YAPISI kullanıldı, BRE çizelgeleri kopyalanmadı).
//
//  • SC  = (k/Eh)·∫_pencere L(ω)·(n·ω) dω. Pencere çokgeni noktadan görülen katı açıya izdüşürülür, referans düzlemi
//          (n·ω ≥ 0) ve ufuk (z ≥ 0) ile kırpılır, küresel üçgenlere bölünür ve her biri 7 noktalı Dunavant (derece 5)
//          kuralıyla tümlenir. k = τ·M·çerçeve (camın dik geliş geçirgenliği, bakım katsayısı, çerçeve/cam alan oranı).
//  • ERC = (k/Eh)·∫_engellenen r·L(ω)·(n·ω) dω. Engeller BVH (src/geom/bvh.js) ile ışın sınamasıyla bulunur; engelin
//          parıltısı örttüğü gök parıltısının r katı alınır (BRE kabulü, varsayılan r = 0,1 — **doğrulanmalı**).
//  • IRC = k·W·(C·R_fw + G·R_cw) / (A·(1 − R)) [%] (BRE bölünmüş akı yapısı). C: pencereye gökten (+ engelden) gelen
//          düşey aydınlık düzeyi, Eh'nin yüzdesi (engelsiz düşey pencerede = düşey gök bileşeni ≈ 39,6); G = 50·ρ_zemin,
//          zeminden yansıyıp pencereye gelen düşey aydınlık düzeyi yüzdesi (ρ_zemin = 0,1 → 5). C ve G burada kapalı gök
//          tümlevinden HESAPLANIR, BRE çizelgesinden alınmaz.
//  • Ortalama DF = k·W·θ / (A·(1 − R²)) [%] (Littlefair 1988; BS 8206-2 / BR 209 yapısı), θ pencere merkezinden görülen
//          gök açısı [°] (engelsiz düşey pencere 90°).
// Birimler: uzunluk m, açı derece, DF %. Eksenler x = doğu, y = kuzey, z = yukarı (sky.js ile aynı).

import { skyModel, normalizeSky, EH_OVER_LZ } from './sky.js';
import { buildBVH, raycast, reviveBVH } from '../geom/bvh.js';
import { t, N_ } from '../i18n.js';

const R2D = 180 / Math.PI;

/** Varsayılanlar. obstructionRatio ve groundReflectance BRE kabulleridir (**doğrulanmalı**). */
export const DF_DEFAULTS = Object.freeze({
  tau: 1, // camsız açıklık; camlı pencerede kullanıcı τ verir
  maintenance: 1,
  frame: 1,
  obstructionRatio: 0.1, // engel parıltısı / örttüğü gök parıltısı (BRE kabulü, doğrulanmalı)
  groundReflectance: 0.1, // IRC'de dış zemin yansıtma katsayısı (BRE kabulü, doğrulanmalı)
  maxAngle: 0.2, // küresel üçgenin en büyük kenar açısı [rad]; bunun üstünde bölünür
  obstructionDepth: 4, // engelli bölgede ek bölme düzeyi (görünürlük karışık üçgenlerde)
});

/**
 * Doğrulama hatası (sky.js skyError ile aynı düzen): .code kararlı kod, .i18nKey çevrilmemiş anahtar (N_ ile işaretli),
 * .i18nParams parametreler. Worker'da t() Türkçe döner; arayüz t(err.i18nKey, err.i18nParams) ile gösterir.
 */
export function dfError(code, key, params) {
  const e = new Error(t(key, params));
  e.code = code; e.i18nKey = key; e.i18nParams = params;
  return e;
}

// ------------------------------------------------------------------ vektör yardımcıları

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const det3 = (a, b, c) => dot(a, cross(b, c));

function vec3(v, name) {
  if (!Array.isArray(v) && !(ArrayBuffer.isView(v))) throw dfError('df/not-vector', N_('Gün ışığı faktörü: {name} üç sayılı bir vektör olmalı'), { name });
  const r = [Number(v[0]), Number(v[1]), Number(v[2])];
  if (!r.every(Number.isFinite)) throw dfError('df/not-vector', N_('Gün ışığı faktörü: {name} üç sayılı bir vektör olmalı'), { name });
  return r;
}

function frac(v, name, def) {
  if (v === undefined || v === null) return def;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) throw dfError('df/range01', N_('Gün ışığı faktörü: {name} 0 ile 1 arasında olmalı: {value}'), { name, value: String(v) });
  return v;
}

// ------------------------------------------------------------------ gök

/**
 * Göğü (x, y, z) birim yönünde göreli parıltı işlevine çevirir; Eh = 1 olacak biçimde ölçeklidir, yani
 * ∫_yarıküre L·cos Z dω = 1. Varsayılan CIE geleneksel kapalı gök (DF tanımı).
 * @param {undefined|string|object} sky 'cie-overcast' | 'uniform' | skyModel tanımı ({model, …}) | skyModel çıktısı
 * @returns {{L:(x:number,y:number,z:number)=>number, model:string}}
 */
export function skyFunction(sky) {
  const m = sky === undefined || sky === null ? 'cie-overcast' : typeof sky === 'string' ? sky : (sky.model || 'cie-overcast');
  if (m === 'cie-overcast' && (typeof sky !== 'object' || sky === null || typeof sky.L !== 'function')) {
    const k = 1 / EH_OVER_LZ['cie-overcast'];
    return { model: m, L: (x, y, z) => (z < 0 ? 0 : (k * (1 + 2 * Math.min(z, 1))) / 3) };
  }
  if (m === 'uniform' && (typeof sky !== 'object' || sky === null || typeof sky.L !== 'function')) {
    const k = 1 / Math.PI;
    return { model: m, L: (x, y, z) => (z < 0 ? 0 : k) };
  }
  const rel = typeof sky === 'object' && typeof sky.L === 'function' ? sky : skyModel(typeof sky === 'string' ? { model: sky } : sky);
  const ns = normalizeSky(rel, { Eh: 1 });
  if (rel.dark || ns.degenerate || !(ns.scale > 0)) throw dfError('df/dark-sky', N_('Gün ışığı faktörü: gök karanlık, DF tanımsız'));
  const L = ns.L;
  return {
    model: rel.model || m,
    L: (x, y, z) => (z < 0 ? 0 : L(Math.asin(Math.min(1, z)) * R2D, ((Math.atan2(x, y) * R2D) + 360) % 360)),
  };
}

// ------------------------------------------------------------------ çokgen → küresel üçgenler

/** Düzlemsel 3B çokgeni kulak kırpma ile üçgenlere böler (içbükey çokgen de olur); [[i, j, k]…] */
export function triangulatePolygon(poly) {
  const n = poly.length;
  if (n < 3) return [];
  // Newell normali → baskın eksen düşürülerek 2B izdüşüm
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  const [u, v, s] = az >= ax && az >= ay ? [0, 1, Math.sign(nz)] : ax >= ay ? [1, 2, Math.sign(nx)] : [2, 0, Math.sign(ny)];
  if (s === 0) return [];
  const P = poly.map((p) => [p[u] * s, p[v]]); // s ile yön saat tersine çevrilir
  const cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const idx = [...Array(n).keys()];
  const out = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < 10 * n) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const i0 = idx[(i + idx.length - 1) % idx.length], i1 = idx[i], i2 = idx[(i + 1) % idx.length];
      const a = P[i0], b = P[i1], c = P[i2];
      if (cr(a, b, c) <= 0) continue; // dışbükey köşe değil
      let inside = false;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        const p = P[j];
        if (cr(a, b, p) >= 0 && cr(b, c, p) >= 0 && cr(c, a, p) >= 0) { inside = true; break; }
      }
      if (inside) continue;
      out.push([i0, i1, i2]); idx.splice(i, 1); cut = true; break;
    }
    if (!cut) break; // kendini kesen çokgen: kalanı yelpaze ile böl
  }
  for (let i = 1; i + 1 < idx.length; i++) out.push([idx[0], idx[i], idx[i + 1]]);
  return out;
}

/** Göreli köşe vektörlerinden oluşan dışbükey çokgeni orijinden geçen yarı-uzayla (h·v ≥ 0) kırpar */
function clipHalf(poly, h) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = dot(h, a), db = dot(h, b);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const s = da / (da - db);
      out.push([a[0] + s * (b[0] - a[0]), a[1] + s * (b[1] - a[1]), a[2] + s * (b[2] - a[2])]);
    }
  }
  return out;
}

/**
 * Noktadan (P) görülen pencere çokgeninin, n·ω ≥ 0 ve (sky ise) z ≥ 0 bölgesindeki küresel üçgenleri.
 * Sonsuz/çok geniş açıklık için çok büyük çokgen verilebilir (yönler doğru kalır).
 * @returns {number[][][]} [[a, b, c]…] birim vektörler
 */
export function sphericalTriangles(P, n, poly, { horizon = true } = {}) {
  const rel = poly.map((p) => sub(p, P));
  const out = [];
  for (const [i, j, k] of triangulatePolygon(poly)) {
    let c = [rel[i], rel[j], rel[k]];
    c = clipHalf(c, n);
    if (horizon && c.length >= 3) c = clipHalf(c, [0, 0, 1]);
    if (c.length < 3) continue;
    const U = c.map(unit);
    for (let q = 1; q + 1 < U.length; q++) {
      if (Math.abs(det3(U[0], U[q], U[q + 1])) > 1e-15) out.push([U[0], U[q], U[q + 1]]);
    }
  }
  return out;
}

/** Engelsiz gök yarıküresinin (z ≥ 0) n·ω ≥ 0 bölümü: dört sekizlik üçgeni kırpılarak */
export function hemisphereTriangles(n, { horizon = true } = {}) {
  const ex = [1, 0, 0], ey = [0, 1, 0], ez = [0, 0, 1], mx = [-1, 0, 0], my = [0, -1, 0], mz = [0, 0, -1];
  const oct = [[ex, ey, ez], [ey, mx, ez], [mx, my, ez], [my, ex, ez]];
  if (!horizon) oct.push([ey, ex, mz], [mx, ey, mz], [my, mx, mz], [ex, my, mz]);
  const out = [];
  for (const tri of oct) {
    const c = clipHalf(tri, n);
    if (c.length < 3) continue;
    const U = c.map(unit);
    for (let q = 1; q + 1 < U.length; q++) if (Math.abs(det3(U[0], U[q], U[q + 1])) > 1e-15) out.push([U[0], U[q], U[q + 1]]);
  }
  return out;
}

// ------------------------------------------------------------------ küresel üçgen tümlevi

// Dunavant (1985) derece 5, 7 nokta: barisentrik koordinatlar ve ağırlıklar (toplam 1)
const A1 = 0.059715871789770, B1 = 0.470142064105115, W1 = 0.132394152788506;
const A2 = 0.797426985353087, B2 = 0.101286507323456, W2 = 0.125939180544827;
const QP = [
  [1 / 3, 1 / 3, 1 / 3, 0.225],
  [A1, B1, B1, W1], [B1, A1, B1, W1], [B1, B1, A1, W1],
  [A2, B2, B2, W2], [B2, A2, B2, W2], [B2, B2, A2, W2],
];

const angleOf = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
const mid = (a, b) => unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);

// ------------------------------------------------------------------ engeller

/**
 * Engel kümesi hazırlar. obstructions: BVH (buildBVH çıktısı) | {positions, index?, ids?} | null.
 * @returns {object|null} BVH
 */
export function prepareObstructions(obstructions) {
  if (!obstructions) return null;
  if (obstructions.kind === 'vcbvh') return obstructions.m > 0 ? reviveBVH(obstructions) : null;
  if (obstructions.tris && obstructions.bounds) return obstructions;
  if (obstructions.positions) {
    const B = buildBVH(obstructions.positions, { index: obstructions.index || null, ids: obstructions.ids || null });
    return B.m > 0 ? B : null;
  }
  throw dfError('df/obstructions', N_('Gün ışığı faktörü: engel verisi tanınmadı (BVH ya da konum dizisi bekleniyor)'));
}

// ------------------------------------------------------------------ gök bileşeni (SC) ve ERC

function windowFactor(w) {
  return frac(w.tau, 'tau', DF_DEFAULTS.tau) * frac(w.maintenance, 'maintenance', DF_DEFAULTS.maintenance) * frac(w.frame, 'frame', DF_DEFAULTS.frame);
}

function normWindows(windows) {
  if (windows === null || windows === undefined) return null;
  if (!Array.isArray(windows)) throw dfError('df/windows', N_('Gün ışığı faktörü: pencere listesi bekleniyor'));
  return windows.map((w, i) => {
    const poly = Array.isArray(w) ? w : w?.polygon;
    if (!Array.isArray(poly) || poly.length < 3) throw dfError('df/window-polygon', N_('Gün ışığı faktörü: {i}. pencerenin çokgeni en az üç köşe içermeli'), { i: i + 1 });
    return { polygon: poly.map((p, j) => vec3(p, `windows[${i}].polygon[${j}]`)), k: Array.isArray(w) ? 1 : windowFactor(w) };
  });
}

/**
 * Bir noktada gök bileşeni ve dış yansıyan bileşen.
 * @param {number[]} point referans noktası [m]
 * @param {number[]} normal referans düzleminin normali (yatay çalışma düzlemi [0,0,1]; düşey gök bileşeni için cephe
 *   dışa bakan normali)
 * @param {Array<{polygon:number[][], tau?:number, maintenance?:number, frame?:number}>|null} windows pencereler; null →
 *   engelsiz gök (dış mekân noktası ya da düşey gök bileşeni)
 * @param {{sky?:any, obstructions?:object, obstructionRatio?:number|((id:number)=>number), maxAngle?:number,
 *   obstructionDepth?:number, angular?:(cosInc:number)=>number}} [opts] angular: pencere düzlemine geliş açısının
 *   kosinüsünden göreli geçirgenlik (varsayılan 1; worker'a işlev geçirilemez)
 * @returns {{sc:number, erc:number, skyAngle:number, obstructedAngle:number}} sc, erc % (Eh'ye göre);
 *   skyAngle/obstructedAngle: görülen ve engellenen katı açı [sr]
 */
export function skyComponent(point, normal, windows, opts = {}) {
  const P = vec3(point, 'point');
  const n = unit(vec3(normal, 'normal'));
  if (len(n) === 0) throw dfError('df/not-vector', N_('Gün ışığı faktörü: {name} üç sayılı bir vektör olmalı'), { name: 'normal' });
  const sky = opts._skyFn || skyFunction(opts.sky);
  const B = opts._bvh !== undefined ? opts._bvh : prepareObstructions(opts.obstructions);
  const ratioOpt = opts.obstructionRatio ?? DF_DEFAULTS.obstructionRatio;
  const ratioFn = typeof ratioOpt === 'function' ? ratioOpt : null;
  const ratio = ratioFn ? 0 : frac(ratioOpt, 'obstructionRatio', DF_DEFAULTS.obstructionRatio);
  const o = {
    maxAngle: Number.isFinite(opts.maxAngle) && opts.maxAngle > 0 ? opts.maxAngle : DF_DEFAULTS.maxAngle,
    obstructionDepth: Number.isInteger(opts.obstructionDepth) ? opts.obstructionDepth : DF_DEFAULTS.obstructionDepth,
    mixedSplit: !!B,
  };
  const L = sky.L;
  const origin = [P[0], P[1], P[2]];
  const dir = [0, 0, 0];
  const W = opts._windows !== undefined ? opts._windows : normWindows(windows);
  let sc = 0, erc = 0, skyAngle = 0, obstructedAngle = 0;
  let angular = null, nw = null;
  const f = (x, y, z) => {
    const cosN = n[0] * x + n[1] * y + n[2] * z;
    let v = L(x, y, z) * (cosN > 0 ? cosN : 0);
    if (angular) v *= angular(Math.abs(nw[0] * x + nw[1] * y + nw[2] * z));
    if (!B) return [v, 0, 0];
    dir[0] = x; dir[1] = y; dir[2] = z;
    const hit = raycast(B, origin, dir, { tmin: 1e-6, anyHit: !ratioFn });
    if (!hit) return [v, 0, 0];
    return [0, v * (ratioFn ? Math.max(0, Number(ratioFn(hit.id)) || 0) : ratio), 1];
  };
  const run = (tris, k, windowNormal) => {
    nw = windowNormal;
    angular = typeof opts.angular === 'function' && nw ? opts.angular : null;
    for (const [a, b, c] of tris) {
      const acc = [0, 0, 0, 0];
      integrateTri(a, b, c, f, acc, o, 0, 0);
      sc += k * acc[0]; erc += k * acc[1]; skyAngle += acc[2] - acc[3]; obstructedAngle += acc[3];
    }
  };
  if (W === null) run(hemisphereTriangles(n), 1, null);
  else for (const w of W) run(sphericalTriangles(P, n, w.polygon), w.k, planeNormal(w.polygon));
  return { sc: 100 * sc, erc: 100 * erc, skyAngle, obstructedAngle };
}

/**
 * ∫ f(ω) dω, küresel üçgen (a, b, c) üzerinde. Düz üçgenden küreye izdüşüm: x = a·λ1 + b·λ2 + c·λ3,
 * ω = x/|x|, dω = |det(a, b, c)| / |x|³ · dλ (başvuru üçgeni alanı ½). Kenar açısı maxAngle'ı aşan üçgen dörde bölünür.
 * f(x, y, z) → [gök değeri, engel değeri, engellendi mi (0/1)]. Görünürlük örnekleri karışıksa (engel kenarı) en çok
 * obstructionDepth ek düzey bölünür.
 * @param {number[]} acc [gök, engel, katı açı, engellenen katı açı] birikimi
 */
function integrateTri(a, b, c, f, acc, o, depth, extra) {
  const big = Math.max(angleOf(a, b), angleOf(b, c), angleOf(c, a));
  const split = (ex) => {
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
    integrateTri(a, ab, ca, f, acc, o, depth + 1, ex); integrateTri(ab, b, bc, f, acc, o, depth + 1, ex);
    integrateTri(ca, bc, c, f, acc, o, depth + 1, ex); integrateTri(ab, bc, ca, f, acc, o, depth + 1, ex);
  };
  if (big > o.maxAngle && depth < 14) { split(extra); return; }
  const D = Math.abs(det3(a, b, c));
  if (!(D > 0)) return;
  let s0 = 0, s1 = 0, sw = 0, sb = 0, nb = 0;
  for (let i = 0; i < 7; i++) {
    const [l1, l2, l3, w] = QP[i];
    const x = a[0] * l1 + b[0] * l2 + c[0] * l3, y = a[1] * l1 + b[1] * l2 + c[1] * l3, z = a[2] * l1 + b[2] * l2 + c[2] * l3;
    const r = Math.hypot(x, y, z);
    const jw = (0.5 * w * D) / (r * r * r);
    const v = f(x / r, y / r, z / r);
    s0 += jw * v[0]; s1 += jw * v[1]; sw += jw;
    if (v[2]) { sb += jw; nb++; }
  }
  if (o.mixedSplit && nb > 0 && nb < 7 && extra < o.obstructionDepth) { split(extra + 1); return; }
  acc[0] += s0; acc[1] += s1; acc[2] += sw; acc[3] += sb;
}

/** Çokgen düzleminin birim normali (Newell) */
export function planeNormal(poly) {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return unit([nx, ny, nz]);
}

/** Çokgen alanı [m²] */
export function polygonArea(poly) {
  let s = [0, 0, 0];
  for (let i = 1; i + 1 < poly.length; i++) {
    const c = cross(sub(poly[i], poly[0]), sub(poly[i + 1], poly[0]));
    s = [s[0] + c[0], s[1] + c[1], s[2] + c[2]];
  }
  return len(s) / 2;
}

// ------------------------------------------------------------------ analitik denetim bağıntıları

function rectArgs(W, H, D) {
  const w = Number(W), h = Number(H), d = Number(D);
  if (!(w >= 0 && h >= 0 && d > 0) || !Number.isFinite(w + h)) throw dfError('df/rect', N_('Gün ışığı faktörü: dikdörtgen boyutları geçersiz (genişlik ve yükseklik ≥ 0, uzaklık > 0)'));
  return [w, h, d];
}

/**
 * Düşey dikdörtgen pencerenin CIE geleneksel kapalı gökte yatay düzlemdeki gök bileşeni [%], kapalı biçim. Nokta,
 * pencere düzleminden D uzakta, denizlik kotunda ve pencerenin bir alt köşesinin karşısındadır; pencere W geniş, H
 * yüksek. Genel konumlar köşe kurallarıyla (toplama/çıkarma) elde edilir. Türetme: E = ∫∫ L·cosθ_n·cosθ_p/r² dA,
 * L = Lz(1 + 2 sin h)/3; Eh = (7π/9)·Lz.
 *   SC = (900/(7π))·{ (D/6)·[atan(W/D)/D − atan(W/c)/c] + (2/9)·[atan(W·H/(D·s)) − D·H·W/(c²·s)] },
 *   c = √(D² + H²), s = √(W² + D² + H²).
 * W, H → ∞ iken %25 (çeyrek gök). BRE gök bileşeni çizelgeleri (BRE Digest 309/310, BR 209) aynı tanımı kullanır;
 * çizelgeyle karşılaştırma kullanıcının nüshasıyla yapılmalıdır (çizelge değerleri **doğrulanmalı**, dağıtılmaz).
 */
export function rectSkyComponentCIE(W, H, D) {
  const [w, h, d] = rectArgs(W, H, D);
  if (w === 0 || h === 0) return 0;
  const c = Math.hypot(d, h), s = Math.hypot(w, d, h);
  const t1 = (d / 6) * (Math.atan(w / d) / d - Math.atan(w / c) / c);
  const t2 = (2 / 9) * (Math.atan((w * h) / (d * s)) - (d * h * w) / (c * c * s));
  return (100 * (t1 + t2)) / ((7 * Math.PI) / 9);
}

/**
 * Düzgün gökte (L sabit) yatay düzlemdeki gök bileşeni [%] = 100·biçim çarpanı, kapalı biçim.
 *  • 'vertical': düşey pencere, konum rectSkyComponentCIE ile aynı: F = (1/2π)·[atan(W/D) − (D/c)·atan(W/c)].
 *  • 'horizontal': yatay tavan açıklığı, nokta bir köşenin H altında; pencere W × D (burada D ikinci kenar):
 *    F = (1/2π)·[X/√(1+X²)·atan(Y/√(1+X²)) + Y/√(1+Y²)·atan(X/√(1+Y²))], X = W/H, Y = D/H.
 */
export function rectSkyComponentUniform(W, H, D, orientation = 'vertical') {
  if (orientation === 'horizontal') {
    const [a, b, h] = rectArgs(W, D, H);
    const X = a / h, Y = b / h, sx = Math.sqrt(1 + X * X), sy = Math.sqrt(1 + Y * Y);
    return (100 / (2 * Math.PI)) * ((X / sx) * Math.atan(Y / sx) + (Y / sy) * Math.atan(X / sy));
  }
  const [w, h, d] = rectArgs(W, H, D);
  if (w === 0 || h === 0) return 0;
  const c = Math.hypot(d, h);
  return (100 / (2 * Math.PI)) * (Math.atan(w / d) - (d / c) * Math.atan(w / c));
}

// ------------------------------------------------------------------ BRE bölünmüş akı: C, G, IRC

/**
 * Kapalı gökte düşey yüzeyin gök bileşeni [%] (VSC), önünde engel varken.
 *  • profile 'parallel' (varsayılan): pencereye paralel, sonsuz uzun düz engel (BRE C katsayısının tanımı); engelin
 *    pencere normali düzlemindeki açısı α, φ azimutundaki görünür yüksekliği e(φ) = atan(tan α · cos φ).
 *  • profile 'constant': her azimutta aynı yükseklik α (ufuk profili gibi).
 * VSC = (100/(7π/9))·(1/3)·∫_{−π/2}^{π/2} cos φ·[F(π/2) − F(e(φ))] dφ, F(h) = h/2 + sin 2h/4 − (2/3)·cos³ h
 * (∫ (1 + 2 sin h)·cos² h dh). 'constant'de φ tümlevi kapalı biçimdedir (∫cos φ = 2), 'parallel'de Simpson (256 aralık).
 */
export function verticalSkyComponent(obstructionAngle = 0, { profile = 'parallel' } = {}) {
  const th = Number(obstructionAngle);
  if (!Number.isFinite(th) || th < 0 || th > 90) throw dfError('df/angle', N_('Gün ışığı faktörü: engel açısı 0–90° arasında olmalı: {value}'), { value: String(obstructionAngle) });
  const F = (h) => h / 2 + Math.sin(2 * h) / 4 - (2 / 3) * Math.cos(h) ** 3;
  const FT = F(Math.PI / 2);
  const norm = 100 / ((7 * Math.PI) / 9) / 3;
  const a = th * Math.PI / 180;
  if (profile === 'constant' || th === 0) return norm * 2 * (FT - F(a));
  if (th === 90) return 0;
  const ta = Math.tan(a);
  const g = (phi) => Math.cos(phi) * (FT - F(Math.atan(ta * Math.cos(phi))));
  const n = 256, hh = (Math.PI / 2) / n;
  let s = g(0) + g(Math.PI / 2);
  for (let i = 1; i < n; i++) s += (i % 2 ? 4 : 2) * g(i * hh);
  return norm * 2 * (s * hh / 3); // simetri: [0, π/2] × 2
}

/**
 * C katsayısı (BRE bölünmüş akı): düşey pencereye gökten ve engelden gelen aydınlık düzeyi, Eh'nin yüzdesi.
 * C = VSC(α) + r·(VSC(0) − VSC(α)); r engel parıltı oranı (engelin parıltısı = örttüğü gök parıltısı × r). Engelsiz
 * kapalı gökte C ≈ 39,6. C bu bağıntıyla HESAPLANIR; BRE'nin çizelgelediği C değerlerinden farklı olabilir
 * (çizelge **doğrulanmalı**, kullanıcı splitFluxIRC'ye C'yi elle verebilir).
 * @param {number} [obstructionAngle=0] derece, 0…90 @param {{obstructionRatio?:number, profile?:'parallel'|'constant'}} [opts]
 */
export function obstructionC(obstructionAngle = 0, opts = {}) {
  const r = frac(opts.obstructionRatio, 'obstructionRatio', DF_DEFAULTS.obstructionRatio);
  const v = verticalSkyComponent(obstructionAngle, opts);
  const v0 = verticalSkyComponent(0);
  return v + r * (v0 - v);
}

/** G katsayısı: zeminden yansıyıp düşey pencereye gelen aydınlık düzeyi, Eh'nin yüzdesi = 50·ρ_zemin */
export function groundG(groundReflectance = DF_DEFAULTS.groundReflectance) {
  return 50 * frac(groundReflectance, 'groundReflectance', DF_DEFAULTS.groundReflectance);
}

/**
 * BRE bölünmüş akı iç yansıyan bileşen (oda boyunca düzgün kabul edilir).
 * IRC = k·W·(C·R_fw + G·R_cw) / (A·(1 − R)) [%]
 * @param {{windowArea:number, totalArea:number, meanReflectance:number, rfw:number, rcw:number, tau?:number,
 *   maintenance?:number, frame?:number, C?:number, obstructionAngle?:number, obstructionRatio?:number,
 *   groundReflectance?:number}} p windowArea W: pencere (açıklık) alanı; frame ile cam alanına indirgenir.
 *   totalArea A: tavan + taban + duvarlar (pencereler dahil). meanReflectance R: alan ağırlıklı ortalama.
 *   rfw: pencere orta yüksekliği düzleminin altındaki taban ve duvarların (pencere duvarı hariç) ortalaması;
 *   rcw: üstündeki tavan ve duvarların (pencere duvarı hariç) ortalaması.
 * @returns {{irc:number, C:number, G:number, k:number}}
 */
export function splitFluxIRC(p = {}) {
  const W = Number(p.windowArea), A = Number(p.totalArea);
  if (!(W >= 0) || !(A > 0) || W > A) throw dfError('df/areas', N_('Gün ışığı faktörü: alanlar geçersiz (pencere {W} m², toplam {A} m²)'), { W: String(p.windowArea), A: String(p.totalArea) });
  const R = frac(p.meanReflectance, 'meanReflectance', NaN);
  const rfw = frac(p.rfw, 'rfw', NaN), rcw = frac(p.rcw, 'rcw', NaN);
  if (![R, rfw, rcw].every(Number.isFinite)) throw dfError('df/reflectance', N_('Gün ışığı faktörü: R, R_fw ve R_cw yansıtma katsayıları gerekli'));
  if (R >= 1) throw dfError('df/range01', N_('Gün ışığı faktörü: {name} 0 ile 1 arasında olmalı: {value}'), { name: 'meanReflectance', value: String(R) });
  const k = windowFactor(p);
  const C = Number.isFinite(p.C) ? p.C : obstructionC(p.obstructionAngle ?? 0, p);
  const G = groundG(p.groundReflectance ?? DF_DEFAULTS.groundReflectance);
  const irc = (k * W * (C * rfw + G * rcw)) / (A * (1 - R));
  return { irc, C, G, k };
}

/**
 * Ortalama DF (Littlefair; BRE BR 209 / BS 8206-2 formül yapısı): DF̄ = k·W·θ / (A·(1 − R²)) [%].
 * @param {{windowArea:number, totalArea:number, meanReflectance:number, theta?:number, obstructionAngle?:number,
 *   tau?:number, maintenance?:number, frame?:number}} p theta: pencere merkezinden düşey düzlemde görülen gök açısı
 *   [°]; verilmezse 90 − obstructionAngle.
 */
export function averageDF(p = {}) {
  const W = Number(p.windowArea), A = Number(p.totalArea);
  if (!(W >= 0) || !(A > 0) || W > A) throw dfError('df/areas', N_('Gün ışığı faktörü: alanlar geçersiz (pencere {W} m², toplam {A} m²)'), { W: String(p.windowArea), A: String(p.totalArea) });
  const R = frac(p.meanReflectance, 'meanReflectance', NaN);
  if (!Number.isFinite(R) || R >= 1) throw dfError('df/reflectance', N_('Gün ışığı faktörü: R, R_fw ve R_cw yansıtma katsayıları gerekli'));
  const theta = Number.isFinite(p.theta) ? p.theta : 90 - (Number(p.obstructionAngle) || 0);
  if (!(theta >= 0 && theta <= 180)) throw dfError('df/angle', N_('Gün ışığı faktörü: görünen gök açısı θ 0–180° arasında olmalı: {value}'), { value: String(theta) });
  return (windowFactor(p) * W * theta) / (A * (1 - R * R));
}

// ------------------------------------------------------------------ dikdörtgen oda

const WALLS = ['south', 'north', 'west', 'east'];

/**
 * Dikdörtgen (kutu) oda: yüzey alanları, yansıtma ortalamaları ve pencere çokgenleri.
 * Oda x ∈ [0, width], y ∈ [0, depth], z ∈ [0, height]. Pencereler tek duvarda olmalıdır (BRE R_fw/R_cw tanımı);
 * birden çok duvarlı odalarda splitFluxIRC'ye değerler elle verilir.
 * @param {{width:number, depth:number, height:number, rho?:{floor?:number, wall?:number, ceiling?:number, glass?:number},
 *   windows:Array<{wall:'south'|'north'|'west'|'east', u0:number, u1:number, z0:number, z1:number, tau?:number,
 *   maintenance?:number, frame?:number}>}} room u: duvar boyunca konum (güney/kuzey duvarında x, batı/doğu duvarında y)
 * @returns {{windows:object[], windowArea:number, totalArea:number, meanReflectance:number, rfw:number, rcw:number,
 *   midHeight:number, floorArea:number, wall:string, k:number}} k: pencerelerin alan ağırlıklı τ·M·çerçeve katsayısı
 */
export function boxRoom(room = {}) {
  const Wd = Number(room.width), Dp = Number(room.depth), H = Number(room.height);
  if (!(Wd > 0 && Dp > 0 && H > 0)) throw dfError('df/room', N_('Gün ışığı faktörü: oda boyutları pozitif olmalı'));
  const rho = { floor: 0.2, wall: 0.5, ceiling: 0.7, glass: 0.1, ...(room.rho || {}) };
  for (const key of ['floor', 'wall', 'ceiling', 'glass']) frac(rho[key], `rho.${key}`, 0);
  const wins = Array.isArray(room.windows) ? room.windows : [];
  if (!wins.length) throw dfError('df/windows', N_('Gün ışığı faktörü: pencere listesi bekleniyor'));
  const wall = wins[0].wall;
  if (!WALLS.includes(wall) || wins.some((w) => w.wall !== wall)) throw dfError('df/one-wall', N_('Gün ışığı faktörü: kutu odada bütün pencereler aynı duvarda olmalı'));
  const wallLen = wall === 'south' || wall === 'north' ? Wd : Dp;
  const polys = [];
  let Aw = 0, kSum = 0, zm = 0;
  for (const w of wins) {
    const u0 = Number(w.u0), u1 = Number(w.u1), z0 = Number(w.z0), z1 = Number(w.z1);
    if (!(u1 > u0 && z1 > z0 && u0 >= 0 && u1 <= wallLen + 1e-9 && z0 >= 0 && z1 <= H + 1e-9)) throw dfError('df/window-rect', N_('Gün ışığı faktörü: pencere duvarın dışına taşıyor'));
    let poly;
    if (wall === 'south') poly = [[u0, 0, z0], [u1, 0, z0], [u1, 0, z1], [u0, 0, z1]];
    else if (wall === 'north') poly = [[u1, Dp, z0], [u0, Dp, z0], [u0, Dp, z1], [u1, Dp, z1]];
    else if (wall === 'west') poly = [[0, u1, z0], [0, u0, z0], [0, u0, z1], [0, u1, z1]];
    else poly = [[Wd, u0, z0], [Wd, u1, z0], [Wd, u1, z1], [Wd, u0, z1]];
    const a = (u1 - u0) * (z1 - z0);
    const k = windowFactor(w);
    Aw += a; kSum += k * a; zm += a * (z0 + z1) / 2;
    polys.push({ polygon: poly, tau: frac(w.tau, 'tau', DF_DEFAULTS.tau), maintenance: frac(w.maintenance, 'maintenance', 1), frame: frac(w.frame, 'frame', 1) });
  }
  zm /= Aw;
  const otherLen = wall === 'south' || wall === 'north' ? Dp : Wd; // yan duvarların yatay boyu
  const floorA = Wd * Dp;
  const winWallA = wallLen * H;
  const totalArea = 2 * floorA + 2 * (Wd + Dp) * H;
  const meanReflectance = (floorA * rho.floor + floorA * rho.ceiling + (2 * (Wd + Dp) * H - Aw) * rho.wall + Aw * rho.glass) / totalArea;
  // pencere duvarı hariç: karşı duvar (wallLen) + iki yan duvar (otherLen)
  const perim = wallLen + 2 * otherLen;
  const lowWall = perim * zm, highWall = perim * (H - zm);
  const rfw = (floorA * rho.floor + lowWall * rho.wall) / (floorA + lowWall);
  const rcw = (floorA * rho.ceiling + highWall * rho.wall) / (floorA + highWall);
  return { windows: polys, windowArea: Aw, totalArea, meanReflectance, rfw, rcw, midHeight: zm, floorArea: floorA, wall, k: kSum / Aw, width: Wd, depth: Dp, height: H, winWallArea: winWallA };
}

// ------------------------------------------------------------------ ızgara ve istatistik

/**
 * Izgara aralığı p = 0,2·5^log10(d) [m] (EN 12464-1 ızgara bağıntısı; madde no. ve EN 17037'deki karşılığı
 * **doğrulanmalı**), d alanın uzun kenarı [m]. En çok 10 m.
 */
export function gridSpacing(d) {
  const v = Number(d);
  if (!(v > 0)) throw dfError('df/room', N_('Gün ışığı faktörü: oda boyutları pozitif olmalı'));
  return Math.min(10, 0.2 * 5 ** Math.log10(v));
}

/**
 * Dikdörtgen alanda hücre merkezli ızgara noktaları.
 * @param {{x0:number, y0:number, x1:number, y1:number, z?:number, spacing?:number, border?:number}} r z: çalışma
 *   düzlemi yüksekliği (varsayılan 0,85 m — EN 17037 referans düzlemi, **doğrulanmalı**); border: duvardan bırakılan
 *   şerit (varsayılan 0); spacing verilmezse gridSpacing(uzun kenar)
 * @returns {{points:Float64Array, nx:number, ny:number, spacing:[number, number]}}
 */
export function gridPoints(r = {}) {
  const b = Number(r.border) || 0;
  const x0 = Number(r.x0) + b, y0 = Number(r.y0) + b, x1 = Number(r.x1) - b, y1 = Number(r.y1) - b;
  if (!(x1 > x0 && y1 > y0)) throw dfError('df/room', N_('Gün ışığı faktörü: oda boyutları pozitif olmalı'));
  const z = Number.isFinite(r.z) ? r.z : 0.85;
  const sp = Number(r.spacing) > 0 ? Number(r.spacing) : gridSpacing(Math.max(x1 - x0, y1 - y0));
  const nx = Math.max(1, Math.ceil((x1 - x0) / sp - 1e-9)), ny = Math.max(1, Math.ceil((y1 - y0) / sp - 1e-9));
  const dx = (x1 - x0) / nx, dy = (y1 - y0) / ny;
  const points = new Float64Array(3 * nx * ny);
  let q = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    points[q++] = x0 + (i + 0.5) * dx; points[q++] = y0 + (j + 0.5) * dy; points[q++] = z;
  }
  return { points, nx, ny, spacing: [dx, dy] };
}

/**
 * DF istatistikleri: ortalama, ortanca, en küçük/büyük, düzgünlük (min/ortalama) ve eşiklerin sağlandığı alan payları.
 * @param {ArrayLike<number>} values @param {{thresholds?:number[]}} [o]
 */
export function dfStats(values, { thresholds = [] } = {}) {
  const v = Array.from(values).filter(Number.isFinite).sort((a, b) => a - b);
  const n = v.length;
  if (!n) return { count: 0, mean: 0, median: 0, min: 0, max: 0, uniformity: 0, above: {} };
  const mean = v.reduce((s, x) => s + x, 0) / n;
  const median = n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
  const above = {};
  for (const th of thresholds) above[th] = v.filter((x) => x >= th).length / n;
  return { count: n, mean, median, min: v[0], max: v[n - 1], uniformity: mean > 0 ? v[0] / mean : 0, above };
}

// ------------------------------------------------------------------ ızgara hesabı (adım adım; worker ve satır içi)

function* dfGridSteps(job) {
  const pts = job.points instanceof Float64Array ? job.points : Float64Array.from(job.points || []);
  const k = Math.floor(pts.length / 3);
  const normal = job.normal || [0, 0, 1];
  const opts = job.opts || {};
  const sky = skyFunction(opts.sky);
  const bvh = prepareObstructions(job.obstructions || opts.obstructions);
  const W = normWindows(job.windows);
  const irc = Number.isFinite(job.irc) ? job.irc : 0;
  const sc = new Float64Array(k), erc = new Float64Array(k), df = new Float64Array(k);
  const o = { ...opts, _skyFn: sky, _bvh: bvh, _windows: W };
  for (let i = 0; i < k; i++) {
    const r = skyComponent([pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]], normal, null, o);
    sc[i] = r.sc; erc[i] = r.erc; df[i] = r.sc + r.erc + irc;
    if ((i & 7) === 7) yield { done: i + 1, total: k };
  }
  return { sc, erc, df, irc, count: k, stats: dfStats(df, { thresholds: opts.thresholds || [] }) };
}

/** Ölçüm/sınama için zaman uyumlu ızgara hesabı (worker'sız). Sonuç: {sc, erc, df: Float64Array, irc, stats} */
export function dfGrid(job) {
  const it = dfGridSteps(job);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}

function cancelError() {
  const key = N_('Gün ışığı faktörü hesabı iptal edildi');
  const e = new Error(t(key)); e.name = 'AbortError'; e.code = 'df/cancelled'; e.i18nKey = key; return e;
}
function closedError() {
  const key = N_('Gün ışığı faktörü hesabı kapatıldı');
  const e = new Error(t(key)); e.name = 'AbortError'; e.code = 'df/closed'; e.i18nKey = key; return e;
}

async function runSteps(it, { onProgress = null, isCancelled = null, slice = 40 } = {}) {
  let t0 = Date.now();
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
    onProgress?.(r.value);
    if (isCancelled?.()) throw cancelError();
    if (Date.now() - t0 > slice) {
      await new Promise((res) => setTimeout(res, 0));
      if (isCancelled?.()) throw cancelError();
      t0 = Date.now();
    }
  }
}

const transferables = (res) => [res.sc.buffer, res.erc.buffer, res.df.buffer];

/**
 * İşçi ileti işleyicisi (src/daylight/df.worker.js).
 * Protokol: gelen {id, cmd:'grid', points: Float64Array(3k), normal?, windows, irc?, obstructions?: {positions, ids?},
 *   opts?: {sky, obstructionRatio (sayı), maxAngle, obstructionDepth, thresholds}} | {id, cmd:'cancel'};
 *   giden {id, type:'progress', done, total} … {id, type:'done', result} | {id, type:'error', error:{name, message,
 *   code, i18nKey, i18nParams}}. Sonuçtaki tipli diziler aktarılır.
 */
export function createDfHandler(post) {
  const cancelled = new Set();
  return async function onmessage(e) {
    const msg = e?.data ?? e ?? {};
    const { id, cmd } = msg;
    if (cmd === 'cancel') { cancelled.add(id); return; }
    try {
      if (cmd !== 'grid') throw dfError('df/command', N_('Gün ışığı faktörü: bilinmeyen komut: {cmd}'), { cmd: String(cmd) });
      let last = 0;
      const result = await runSteps(dfGridSteps(msg), {
        onProgress: (p) => { const now = Date.now(); if (now - last > 100) { last = now; post({ id, type: 'progress', ...p }); } },
        isCancelled: () => cancelled.has(id),
      });
      post({ id, type: 'done', result }, transferables(result));
    } catch (err) {
      post({ id, type: 'error', error: { name: err?.name || 'Error', message: String(err?.message || err), code: err?.code, i18nKey: typeof err?.i18nKey === 'string' ? err.i18nKey : undefined, i18nParams: err?.i18nParams && typeof err.i18nParams === 'object' ? { ...err.i18nParams } : undefined } });
    } finally { cancelled.delete(id); }
  };
}

/**
 * DF ızgara istemcisi: modül işçisi, yoksa (Node, işçi kurulamadı) ana iş parçacığında zaman dilimli yedek.
 *   const C = createDfClient(); const job = C.grid({points, windows, irc, opts}, {onProgress}); await job.promise;
 * @param {{worker?: boolean|'auto', WorkerImpl?: Function}} [o]
 */
export function createDfClient({ worker = 'auto', WorkerImpl = null } = {}) {
  let w = null, seq = 0, dead = false;
  const jobs = new Map();
  const inlineJobs = new Set(); // ana iş parçacığında çalışan (veya oraya düşen) işler; terminate() bunları da durdurur
  const Impl = WorkerImpl || (typeof Worker !== 'undefined' ? Worker : null);
  if (worker !== false && Impl) {
    try {
      w = WorkerImpl ? new WorkerImpl('df.worker.js', { type: 'module', name: 'voltcad-daylight-df' })
        : new Worker(new URL('./df.worker.js', import.meta.url), { type: 'module', name: 'voltcad-daylight-df' });
    } catch { w = null; }
  }
  const toError = (m) => {
    const err = new Error(m?.i18nKey ? t(m.i18nKey, m.i18nParams) : m?.message ? String(m.message) : t('Gün ışığı faktörü hesabı başarısız'));
    err.name = m?.name || 'Error'; err.code = m?.code; err.i18nKey = m?.i18nKey; err.i18nParams = m?.i18nParams;
    return err;
  };
  const inline = (job) => {
    inlineJobs.add(job);
    const done = (fn) => (v) => { inlineJobs.delete(job); fn(v); };
    setTimeout(() => {
      if (job.cancelled) { done(job.reject)(cancelError()); return; }
      let it;
      try { it = dfGridSteps(job.msg); } catch (e) { done(job.reject)(e); return; }
      runSteps(it, { onProgress: job.onProgress, isCancelled: () => job.cancelled }).then(done(job.resolve), done(job.reject));
    }, 0);
  };
  if (w) {
    w.onmessage = (e) => {
      const m = e.data || {};
      const job = jobs.get(m.id);
      if (!job) return;
      if (m.type === 'progress') { try { job.onProgress?.(m); } catch { /* yok say */ } return; }
      jobs.delete(m.id);
      if (m.type === 'done') job.resolve(m.result); else job.reject(toError(m.error));
    };
    w.onerror = (e) => {
      try { e?.preventDefault?.(); } catch { /* yok say */ }
      try { w?.terminate?.(); } catch { /* yok say */ }
      w = null;
      const list = [...jobs.values()];
      jobs.clear();
      for (const j of list) if (j.cancelled) j.reject(cancelError()); else inline(j);
    };
  }
  return {
    get mode() { return w ? 'worker' : 'inline'; },
    grid(job, { onProgress = null } = {}) {
      const id = ++seq;
      let resolve, reject;
      const promise = new Promise((a, b) => { resolve = a; reject = b; });
      const msg = { id, cmd: 'grid', points: job.points, normal: job.normal, windows: job.windows, irc: job.irc, obstructions: job.obstructions, opts: job.opts };
      const J = { id, msg, onProgress, resolve, reject, cancelled: false };
      if (dead) { reject(closedError()); return { id, promise, cancel() {} }; }
      if (w) {
        jobs.set(id, J);
        try { w.postMessage(msg); } catch { jobs.delete(id); inline(J); }
      } else inline(J);
      return {
        id, promise,
        cancel() {
          J.cancelled = true;
          if (w && jobs.has(id)) { try { w.postMessage({ id, cmd: 'cancel' }); } catch { /* yok say */ } }
        },
      };
    },
    terminate() {
      dead = true;
      try { w?.terminate?.(); } catch { /* yok say */ }
      w = null;
      for (const j of jobs.values()) j.reject(closedError());
      jobs.clear();
      // satır içi işler: iptal bayrağı runSteps'i bir sonraki adımda durdurur; söz hemen reddedilir (sonraki ret yok sayılır)
      for (const j of inlineJobs) { j.cancelled = true; j.reject(closedError()); }
      inlineJobs.clear();
    },
  };
}

/**
 * Kutu oda için tam DF: ızgarada SC + ERC, oda geneli IRC ve Littlefair ortalama DF.
 * @param {object} room boxRoom girdisi @param {{spacing?:number, border?:number, z?:number, sky?:any,
 *   obstructions?:object, obstructionRatio?:number|((id:number)=>number), ircObstructionRatio?:number,
 *   obstructionAngle?:number, groundReflectance?:number,
 *   thresholds?:number[]}} [opts]
 */
export function roomDF(room, opts = {}) {
  const R = boxRoom(room);
  const g = gridPoints({ x0: 0, y0: 0, x1: R.width, y1: R.depth, z: opts.z, spacing: opts.spacing, border: opts.border });
  const { irc, C, G } = splitFluxIRC({
    windowArea: R.windowArea, totalArea: R.totalArea, meanReflectance: R.meanReflectance, rfw: R.rfw, rcw: R.rcw,
    tau: 1, frame: 1, maintenance: R.k, // pencerelerin alan ağırlıklı k katsayısı tek çarpan olarak
    obstructionAngle: opts.obstructionAngle ?? 0, groundReflectance: opts.groundReflectance,
    // skyComponent obstructionRatio'yu engel kimliğine göre işlev olarak da kabul eder; IRC'nin C katsayısı tek sayı
    // ister: işlevde varsayılan (veya opts.ircObstructionRatio) kullanılır
    obstructionRatio: typeof opts.obstructionRatio === 'number' ? opts.obstructionRatio : opts.ircObstructionRatio,
  });
  const res = dfGrid({ points: g.points, normal: [0, 0, 1], windows: R.windows, irc, obstructions: opts.obstructions, opts });
  const avg = averageDF({ windowArea: R.windowArea, totalArea: R.totalArea, meanReflectance: R.meanReflectance, maintenance: R.k, obstructionAngle: opts.obstructionAngle ?? 0 });
  return { ...res, C, G, averageDF: avg, room: R, grid: g };
}
