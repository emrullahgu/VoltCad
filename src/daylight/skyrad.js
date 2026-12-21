// Gök kaynaklı radyozite (Radyozite Aşama B; Dalga 4, dl-skyrad): kutu odada pencerelerden giren gök (+ dış zemin)
// ışığının iç yüzeyler arasındaki karşılıklı yansımasını radyozite ile çözer ve hesap noktalarında gün ışığı faktörünü
// (DF) doğrudan + iç yansıyan bileşen olarak verir. Saf, DOM'suz; worker'da da çalışır (src/daylight/skyrad.worker.js).
// src/light/radiosity.js'e DOKUNULMAZ: yalnız dışa açık analitik biçim çarpanı işlevleri içe aktarılır.
// Belge: docs/features/daylight-radiosity.md
//
// Model (uzunluk m; eksenler x = doğu, y = kuzey, z = yukarı; gök Eh = 1 lx'e ölçekli, yani sonuçlar doğrudan DF/100):
//   • Oda x ∈ [0, W], y ∈ [0, D], z ∈ [0, H] kutusudur. Pencereler dört duvarın herhangi birinde ya da tavanda (çatı
//     penceresi) eksen hizalı dikdörtgenlerdir. Yüzeyler pencere kenarlarına hizalı dikdörtgen yamalara bölünür; pencere
//     yamaları cam yansıtmasıyla (ρ_cam) içeri yansıtır, gerisi dışarı kaçar.
//   • Doğrudan bileşen (alıcı nokta p, normal n): E_dir(p) = Σ_w k_w ∫_{pencere w} L(ω)·max(0, n·ω) dω, k = τ·M·çerçeve.
//     Pencere çokgeni noktadan küresel üçgenlere izdüşürülür, n·ω ≥ 0 ile kırpılır ve ufuk düzleminde ikiye ayrılır
//     (z ≥ 0 gök, z < 0 dış zemin). Her küresel üçgen 7 noktalı Dunavant (derece 5) kuralıyla tümlenir; kenar açısı
//     maxAngle'ı aşan üçgen dörde bölünür (src/daylight/df.js ile aynı yöntem; df.js'in iç işlevi dışa açık olmadığı
//     için burada yeniden yazıldı). Dış engeller (BVH) gök örneklerinde ışınla sınanır; engellenen yön, örttüğü gök
//     parıltısının r katıyla sayılır (BRE ERC kabulü, df.js ile aynı; r varsayılanı 0,1 — doğrulanmalı).
//     Dış zemin düzgün parıltılıdır: L_zemin = ρ_zemin·Eh/π (Lambert zemin, yalnız gökle aydınlanır; güneş yok).
//   • İç yansıma (radyozite): M_i = ρ_i·(E_dir,i + Σ_j F_ij·M_j). F_ij eksen hizalı dikdörtgenler arası analitik biçim
//     çarpanıdır (radiosity.js ffParallel / ffPerpendicular: Howell C-11 / C-14 genel biçimleri). Kapalı kutuda Σ_j F_ij
//     = 1 olmalıdır; satırlar bu kurala ölçeklenir (sapma raporlanır). (I − diag ρ · F)·M = ρ·E_dir sistemi satırca kesin
//     köşegen baskın olduğundan (ρ < 1) pivotsuz LU ile doğrudan çözülür — yinelemeli yöntemin durma hatası yoktur.
//   • Hesap noktası: E_ind(p) = Σ_j F_{p→j}·M_j (nokta–çokgen biçim çarpanı, radiosity.js pointPolygonFF). Kutu dışbükey
//     ve iç engel yok: görünürlük gerekmez. DF = 100·(E_dir + E_ind) / Eh, IRC = 100·E_ind.
//   • Enerji dengesi: Φ_giren = Σ_i A_i·E_dir,i (bütün yamalar, pencereler dahil); Φ_yutulan = Σ_opak A_i(1−ρ_i)E_i;
//     Φ_kaçan = Σ_pencere A_i(1−ρ_cam)E_i (camdan dışarı geçen + camda yutulan). Satırlar Σ F = 1'e ölçeklendiği için
//     Φ_giren = Φ_yutulan + Φ_kaçan yuvarlama düzeyinde tutar. Ayrıca bağımsız denetim: Φ_pencere = Σ_w k_w·A_w·E_dış,w
//     (pencerenin dış yüzüne gök + zeminden gelen aydınlık düzeyi) karşılıklılık gereği Φ_giren'e eşit olmalıdır
//     (fark yama örneklemesinin ayrıklaştırma hatasıdır).
//   • Gök kipleri: 'continuous' (varsayılan) gök işlevi her örnek yönünde doğrudan değerlendirilir; 'patches' gök
//     Reinhart MF n parçalarına bölünür (src/daylight/skypatches.js, + zemin parçası), her örnek düştüğü parçaya
//     biriktirilir ve sonuç S gök vektörüne DOĞRUSALDIR: E(S) = C·S. skyradCoefficients C'yi (nokta × parça) verir;
//     dl-dc (4D) bunu gün ışığı katsayıları matrisi olarak kullanır.
//
// Kaynaklar (yalnız yöntem; veri ve kod kopyalanmadı): Cohen & Wallace (1993) "Radiosity and Realistic Image Synthesis";
// Howell, "A Catalog of Radiation Heat Transfer Configuration Factors" C-11, C-14; Tregenza (1987); Reinhart &
// Walkenhorst (2001); CIE 171:2006 (test durumu kavramları — CIE verisi dağıtılmaz; karşılaştırma dl-validation'da);
// CIE 15 / ISO 15469 gök tipleri (src/daylight/sky.js).

import { skyFunction, triangulatePolygon, prepareObstructions, gridPoints, dfStats, averageDF, DF_DEFAULTS } from './df.js';
import { reinhartPatches, rowHeight, TREGENZA_ROW_COUNTS } from './skypatches.js';
import { skyModel, skyVector } from './sky.js';
import { ffParallel, ffPerpendicular, pointPolygonFF } from '../light/radiosity.js';
import { raycast } from '../geom/bvh.js';
import { t, N_ } from '../i18n.js';

const D2R = Math.PI / 180;

/** Varsayılanlar. groundReflectance ve obstructionRatio BRE kabulleridir (**doğrulanmalı**). */
export const SKYRAD_DEFAULTS = Object.freeze({
  maxPatches: 600, // iç yüzey yaması üst sınırı (otomatik yama boyu)
  maxSize: 0, // yama kenarı [m]; 0 → otomatik
  sub: 2, // yama başına k×k alt nokta (doğrudan bileşen yama ortalaması)
  maxAngle: 0.2, // küresel üçgenin en büyük kenar açısı [rad] ('continuous')
  obstructionDepth: 4, // engel kenarında ek bölme düzeyi
  groundReflectance: DF_DEFAULTS.groundReflectance, // dış zemin ρ (0,1; BRE kabulü, doğrulanmalı)
  obstructionRatio: DF_DEFAULTS.obstructionRatio, // engel parıltısı / örttüğü gök parıltısı (0,1; doğrulanmalı)
  mf: 1, // 'patches' kipinde Reinhart bölütleme katsayısı
  rho: Object.freeze({ floor: 0.2, wall: 0.5, ceiling: 0.7, glass: 0.1 }), // df.js boxRoom ile aynı
  z: 0.85, // çalışma düzlemi yüksekliği [m] (df.js gridPoints ile aynı; EN 17037 referans düzlemi — doğrulanmalı)
});

/** Kararlı kodlu doğrulama hatası (df.js dfError düzeni): .code, .i18nKey (N_ ile işaretli), .i18nParams */
export function skyradError(code, key, params) {
  const e = new Error(t(key, params));
  e.code = code; e.i18nKey = key; e.i18nParams = params;
  return e;
}

// ------------------------------------------------------------------ vektör yardımcıları

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const det3 = (a, b, c) => dot(a, cross(b, c));
const angleOf = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
const mid = (a, b) => unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);

function frac(v, name, def, { open = false } = {}) {
  if (v === undefined || v === null) return def;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || (open ? v >= 1 : v > 1)) {
    throw skyradError('skyrad/range01', open ? N_('Gök radyozitesi: {name} 0 ile 1 arasında (1 hariç) olmalı: {value}') : N_('Gök radyozitesi: {name} 0 ile 1 arasında olmalı: {value}'), { name, value: String(v) });
  }
  return v;
}

// ------------------------------------------------------------------ oda geometrisi

/** Yüzey tanımları: normal ekseni, düzlem konumu (W/D/H çarpanı), içe bakan normal işareti, (u, v) eksenleri */
const SURF = Object.freeze({
  floor: { axis: 2, at: 0, sign: 1, u: 0, v: 1, kind: 'floor' },
  ceiling: { axis: 2, at: 1, sign: -1, u: 0, v: 1, kind: 'ceiling' },
  south: { axis: 1, at: 0, sign: 1, u: 0, v: 2, kind: 'wall' },
  north: { axis: 1, at: 1, sign: -1, u: 0, v: 2, kind: 'wall' },
  west: { axis: 0, at: 0, sign: 1, u: 1, v: 2, kind: 'wall' },
  east: { axis: 0, at: 1, sign: -1, u: 1, v: 2, kind: 'wall' },
});
/** Yüzey sırası (yama dizisinde de bu sıra) */
export const SKYRAD_SURFACES = Object.freeze(['floor', 'ceiling', 'south', 'north', 'west', 'east']);

/**
 * Kutu odayı doğrular ve yüzey/pencere geometrisini kurar.
 * @param {{width:number, depth:number, height:number,
 *   rho?:{floor?:number, wall?:number, ceiling?:number, glass?:number, south?:number, north?:number, west?:number, east?:number},
 *   windows:Array<{wall:'south'|'north'|'west'|'east'|'ceiling', u0:number, u1:number, z0?:number, z1?:number,
 *   v0?:number, v1?:number, tau?:number, maintenance?:number, frame?:number}>}} room
 *   Duvarda u duvar boyunca konum (güney/kuzeyde x, batı/doğuda y), z0…z1 yükseklik (df.js boxRoom ile aynı);
 *   tavanda u0…u1 = x, v0…v1 = y. Pencereler aynı yüzeyde çakışamaz. Yansıtmalar ρ < 1.
 * @returns {{width:number, depth:number, height:number, surfaces:object[], windows:object[], rho:object,
 *   totalArea:number, windowArea:number, meanReflectance:number}}
 */
export function skyradGeometry(room = {}) {
  const W = Number(room.width), D = Number(room.depth), H = Number(room.height);
  if (!(W > 0 && D > 0 && H > 0)) throw skyradError('skyrad/room', N_('Gök radyozitesi: oda boyutları pozitif olmalı'));
  const rho = { ...SKYRAD_DEFAULTS.rho, ...(room.rho || {}) };
  for (const k of ['floor', 'wall', 'ceiling', 'glass']) rho[k] = frac(rho[k], `rho.${k}`, SKYRAD_DEFAULTS.rho[k], { open: true });
  for (const k of ['south', 'north', 'west', 'east']) if (rho[k] !== undefined) rho[k] = frac(rho[k], `rho.${k}`, rho.wall, { open: true });
  const dims = [W, D, H];
  const surfaces = SKYRAD_SURFACES.map((name) => {
    const s = SURF[name];
    const r = s.kind === 'floor' ? rho.floor : s.kind === 'ceiling' ? rho.ceiling : (rho[name] ?? rho.wall);
    return { name, kind: s.kind, axis: s.axis, pos: s.at * dims[s.axis], sign: s.sign, u: s.u, v: s.v,
      u0: 0, u1: dims[s.u], v0: 0, v1: dims[s.v], rho: r, windows: [] };
  });
  const wins = Array.isArray(room.windows) ? room.windows : null;
  if (!wins || !wins.length) throw skyradError('skyrad/windows', N_('Gök radyozitesi: en az bir pencere gerekli'));
  const windows = wins.map((w, i) => {
    const si = SKYRAD_SURFACES.indexOf(w?.wall);
    if (si < 0 || w.wall === 'floor') throw skyradError('skyrad/window-wall', N_('Gök radyozitesi: {i}. pencerenin yüzeyi geçersiz (south, north, west, east ya da ceiling)'), { i: i + 1 });
    const S = surfaces[si];
    const u0 = Number(w.u0), u1 = Number(w.u1);
    const v0 = Number(S.kind === 'ceiling' ? w.v0 : w.z0), v1 = Number(S.kind === 'ceiling' ? w.v1 : w.z1);
    const tol = 1e-9;
    if (!(u1 > u0 && v1 > v0 && u0 >= -tol && v0 >= -tol && u1 <= S.u1 + tol && v1 <= S.v1 + tol)) throw skyradError('skyrad/window-rect', N_('Gök radyozitesi: {i}. pencere yüzeyin dışına taşıyor'), { i: i + 1 });
    for (const o of S.windows) {
      if (u0 < o.u1 - tol && o.u0 < u1 - tol && v0 < o.v1 - tol && o.v0 < v1 - tol) throw skyradError('skyrad/window-overlap', N_('Gök radyozitesi: {i}. pencere başka bir pencereyle çakışıyor'), { i: i + 1 });
    }
    const k = frac(w.tau, 'tau', 1) * frac(w.maintenance, 'maintenance', 1) * frac(w.frame, 'frame', 1);
    const rec = { index: i, surface: si, wall: w.wall, u0: Math.max(0, u0), u1: Math.min(S.u1, u1), v0: Math.max(0, v0), v1: Math.min(S.v1, v1), k };
    rec.area = (rec.u1 - rec.u0) * (rec.v1 - rec.v0);
    rec.polygon = rectCorners(S, rec.u0, rec.u1, rec.v0, rec.v1);
    rec.normal = surfNormal(S); // içe bakan
    S.windows.push(rec);
    return rec;
  });
  let totalArea = 0, rA = 0, windowArea = 0;
  for (const S of surfaces) {
    const a = (S.u1 - S.u0) * (S.v1 - S.v0);
    const aw = S.windows.reduce((s, w) => s + w.area, 0);
    totalArea += a; windowArea += aw; rA += (a - aw) * S.rho + aw * rho.glass;
  }
  return { width: W, depth: D, height: H, surfaces, windows, rho, totalArea, windowArea, meanReflectance: rA / totalArea };
}

function surfNormal(S) {
  const n = [0, 0, 0]; n[S.axis] = S.sign; return n;
}

function pointOn(S, u, v) {
  const p = [0, 0, 0]; p[S.axis] = S.pos; p[S.u] = u; p[S.v] = v; return p;
}

function rectCorners(S, u0, u1, v0, v1) {
  return [pointOn(S, u0, v0), pointOn(S, u1, v0), pointOn(S, u1, v1), pointOn(S, u0, v1)];
}

// ------------------------------------------------------------------ yamalar

function breaks(lo, hi, cuts, size) {
  const xs = [...new Set([lo, hi, ...cuts.filter((c) => c > lo + 1e-9 && c < hi - 1e-9)])].sort((a, b) => a - b);
  const out = [xs[0]];
  for (let i = 1; i < xs.length; i++) {
    const a = xs[i - 1], b = xs[i];
    const n = Math.max(1, Math.ceil((b - a) / size - 1e-9));
    for (let k = 1; k <= n; k++) out.push(k === n ? b : a + ((b - a) * k) / n);
  }
  return out;
}

function surfaceGrid(S, size) {
  const uc = [], vc = [];
  for (const w of S.windows) { uc.push(w.u0, w.u1); vc.push(w.v0, w.v1); }
  return { us: breaks(S.u0, S.u1, uc, size), vs: breaks(S.v0, S.v1, vc, size) };
}

/** Yama boyu: maxSize verilmişse o; yoksa yama sayısı maxPatches'i aşmayacak en küçük boy (en çok 0,5 m'den başlar) */
export function skyradPatchSize(geom, { maxPatches = SKYRAD_DEFAULTS.maxPatches, maxSize = 0 } = {}) {
  if (Number(maxSize) > 0) return Number(maxSize);
  const count = (s) => geom.surfaces.reduce((n, S) => { const g = surfaceGrid(S, s); return n + (g.us.length - 1) * (g.vs.length - 1); }, 0);
  let s = Math.max(Math.sqrt(geom.totalArea / Math.max(24, maxPatches)), 0.05);
  s = Math.min(s, 0.5 * Math.min(geom.width, geom.depth, geom.height) + 1e-9) || s;
  let guard = 0;
  while (count(s) > maxPatches && guard++ < 200) s *= 1.08;
  return s;
}

/**
 * Yüzeyleri pencere kenarlarına hizalı dikdörtgen yamalara böler.
 * @returns {{count:number, size:number, surface:Int16Array, win:Int32Array, area:Float64Array, rho:Float64Array,
 *   center:Float64Array, normal:Float64Array, rect:Float64Array, list:object[]}} rect: [u0, u1, v0, v1] × count
 */
export function skyradPatches(geom, opts = {}) {
  const size = skyradPatchSize(geom, opts);
  const list = [];
  geom.surfaces.forEach((S, si) => {
    const { us, vs } = surfaceGrid(S, size);
    for (let j = 0; j + 1 < vs.length; j++) for (let i = 0; i + 1 < us.length; i++) {
      const u0 = us[i], u1 = us[i + 1], v0 = vs[j], v1 = vs[j + 1];
      const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2;
      const w = S.windows.find((q) => uc > q.u0 && uc < q.u1 && vc > q.v0 && vc < q.v1);
      list.push({ si, S, u0, u1, v0, v1, win: w ? w.index : -1, rho: w ? geom.rho.glass : S.rho });
    }
  });
  const n = list.length;
  const P = { count: n, size, surface: new Int16Array(n), win: new Int32Array(n), area: new Float64Array(n), rho: new Float64Array(n),
    center: new Float64Array(3 * n), normal: new Float64Array(3 * n), rect: new Float64Array(4 * n), list };
  list.forEach((q, i) => {
    P.surface[i] = q.si; P.win[i] = q.win; P.rho[i] = q.rho;
    P.area[i] = (q.u1 - q.u0) * (q.v1 - q.v0);
    const c = pointOn(q.S, (q.u0 + q.u1) / 2, (q.v0 + q.v1) / 2), nn = surfNormal(q.S);
    P.center.set(c, 3 * i); P.normal.set(nn, 3 * i); P.rect.set([q.u0, q.u1, q.v0, q.v1], 4 * i);
  });
  return P;
}

// ------------------------------------------------------------------ biçim çarpanları

function axisRange(q, axis) {
  if (axis === q.S.u) return [q.u0, q.u1];
  if (axis === q.S.v) return [q.v0, q.v1];
  return [q.S.pos, q.S.pos];
}

/** İki eksen hizalı yama arası analitik biçim çarpanı F_pq (p'den q'ya) */
export function rectFF(p, q) {
  const A = p.S, B = q.S;
  if (A.axis === B.axis) {
    if (A.sign === B.sign) return 0;
    const c = (B.pos - A.pos) * A.sign;
    if (!(c > 1e-12)) return 0;
    return ffParallel(p.u0, p.u1, p.v0, p.v1, q.u0, q.u1, q.v0, q.v1, c);
  }
  const a = A.axis, b = B.axis, cAx = 3 - a - b;
  const [pb0, pb1] = axisRange(p, b).map((x) => B.sign * (x - B.pos));
  const [qa0, qa1] = axisRange(q, a).map((x) => A.sign * (x - A.pos));
  const x1 = Math.min(pb0, pb1), x2 = Math.max(pb0, pb1), xi1 = Math.min(qa0, qa1), xi2 = Math.max(qa0, qa1);
  const tol = 1e-12;
  if (x2 <= tol || xi2 <= tol) return 0;
  const [y1, y2] = axisRange(p, cAx), [e1, e2] = axisRange(q, cAx);
  return ffPerpendicular(Math.max(0, x1), x2, y1, y2, Math.max(0, xi1), xi2, e1, e2);
}

function* formFactorSteps(P, out) {
  const n = P.count, F = out.F, L = P.list;
  let maxDev = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    const row = i * n;
    for (let j = 0; j < n; j++) {
      const f = i === j ? 0 : rectFF(L[i], L[j]);
      F[row + j] = f; s += f;
    }
    maxDev = Math.max(maxDev, Math.abs(s - 1));
    if (s > 0) for (let j = 0; j < n; j++) F[row + j] /= s;
    if ((i & 15) === 15) yield { stage: 'formfactors', done: i + 1, total: n };
  }
  out.enclosureError = maxDev;
}

/**
 * Yama biçim çarpanı matrisi (N × N, satır i: i'den çıkan akının j'ye düşen kesri), satırlar Σ = 1'e ölçekli.
 * @returns {{F:Float64Array, enclosureError:number}} enclosureError: ölçeklemeden önceki en büyük |Σ_j F_ij − 1|
 */
export function skyradFormFactors(P) {
  const out = { F: new Float64Array(P.count * P.count), enclosureError: 0 };
  const it = formFactorSteps(P, out);
  while (!it.next().done) { /* adım */ }
  return out;
}

// ------------------------------------------------------------------ doğrudan bileşen (pencere tümlevi)

// Dunavant (1985) derece 5, 7 nokta (df.js ile aynı kural)
const A1 = 0.059715871789770, B1 = 0.470142064105115, W1 = 0.132394152788506;
const A2 = 0.797426985353087, B2 = 0.101286507323456, W2 = 0.125939180544827;
const QP = [
  [1 / 3, 1 / 3, 1 / 3, 0.225],
  [A1, B1, B1, W1], [B1, A1, B1, W1], [B1, B1, A1, W1],
  [A2, B2, B2, W2], [B2, A2, B2, W2], [B2, B2, A2, W2],
];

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

/** Noktadan görülen çokgenin n·ω ≥ 0 bölümünü gök (z ≥ 0) ve zemin (z < 0) küresel üçgenlerine böler */
function splitTriangles(P, n, poly, tris) {
  const rel = poly.map((p) => [p[0] - P[0], p[1] - P[1], p[2] - P[2]]);
  const sky = [], ground = [];
  for (const [i, j, k] of tris) {
    const c = clipHalf([rel[i], rel[j], rel[k]], n);
    if (c.length < 3) continue;
    for (const [h, bin] of [[[0, 0, 1], sky], [[0, 0, -1], ground]]) {
      const d = clipHalf(c, h);
      if (d.length < 3) continue;
      const U = d.map(unit);
      for (let q = 1; q + 1 < U.length; q++) if (Math.abs(det3(U[0], U[q], U[q + 1])) > 1e-15) bin.push([U[0], U[q], U[q + 1]]);
    }
  }
  return { sky, ground };
}

/**
 * Küresel üçgen tümlevi; her örnek yönü için emit(x, y, z, ağırlık, engelOranı) çağrılır. ağırlık = Jacobian·kural
 * ağırlığı (katı açı); engelOranı = 1 (açık gök) ya da r (engel) ya da 1 (zemin, sınanmaz). Engel kenarında (karışık
 * görünürlük) en çok o.obstructionDepth ek düzey bölünür.
 */
function integrateTri(a, b, c, o, emit, depth, extra) {
  const big = Math.max(angleOf(a, b), angleOf(b, c), angleOf(c, a));
  const split = (ex) => {
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
    integrateTri(a, ab, ca, o, emit, depth + 1, ex); integrateTri(ab, b, bc, o, emit, depth + 1, ex);
    integrateTri(ca, bc, c, o, emit, depth + 1, ex); integrateTri(ab, bc, ca, o, emit, depth + 1, ex);
  };
  if (big > o.maxAngle && depth < 14) { split(extra); return; }
  const Dt = Math.abs(det3(a, b, c));
  if (!(Dt > 0)) return;
  const S = o.scratch;
  let nb = 0;
  for (let i = 0; i < 7; i++) {
    const [l1, l2, l3, w] = QP[i];
    const x = a[0] * l1 + b[0] * l2 + c[0] * l3, y = a[1] * l1 + b[1] * l2 + c[1] * l3, z = a[2] * l1 + b[2] * l2 + c[2] * l3;
    const r = Math.hypot(x, y, z);
    const ux = x / r, uy = y / r, uz = z / r;
    let vis = 1;
    if (o.bvh && o.testHit) {
      o.dir[0] = ux; o.dir[1] = uy; o.dir[2] = uz;
      if (raycast(o.bvh, o.origin, o.dir, { tmin: 1e-6, anyHit: true })) { vis = o.ratio; nb++; }
    }
    const q = 5 * i;
    S[q] = ux; S[q + 1] = uy; S[q + 2] = uz; S[q + 3] = (0.5 * w * Dt) / (r * r * r); S[q + 4] = vis;
  }
  if (o.bvh && o.testHit && nb > 0 && nb < 7 && extra < o.obstructionDepth) { split(extra + 1); return; }
  for (let i = 0; i < 7; i++) { const q = 5 * i; emit(S[q], S[q + 1], S[q + 2], S[q + 3], S[q + 4]); }
}

/**
 * Hızlı gök parçası sırası (skypatches.js patchIndex ile aynı kural; birim yön vektöründen).
 * @returns {(x:number, y:number, z:number) => number} z < 0 → groundIndex
 */
export function patchLocator(patches) {
  const mf = patches.mf, h = rowHeight(mf), nRows = 7 * mf;
  const starts = new Int32Array(nRows + 1), counts = new Int32Array(nRows);
  let s = 0;
  for (let r = 0; r < nRows; r++) { starts[r] = s; counts[r] = mf * TREGENZA_ROW_COUNTS[Math.floor(r / mf)]; s += counts[r]; }
  starts[nRows] = s;
  const zenith = 144 * mf * mf, gi = patches.groundIndex ?? -1;
  const R2D = 180 / Math.PI;
  return (x, y, z) => {
    if (z < 0) return gi;
    const alt = Math.asin(Math.min(1, z)) * R2D;
    const r = Math.floor(Math.min(alt, 90) / h);
    if (r >= nRows) return zenith;
    const n = counts[r];
    let az = Math.atan2(x, y) * R2D;
    if (az < 0) az += 360;
    return starts[r] + (Math.round(az / (360 / n)) % n);
  };
}

/**
 * Doğrudan bileşen örnekleyicisi: bir alıcıda (p, n) bütün pencerelerin tümlevini yürütür.
 * @param {number[]} p @param {number[]} n birim normal @param {object[]} W pencereler (skyradGeometry .windows)
 * @param {object} ctx {maxAngle, obstructionDepth, bvh, ratio, ground:boolean}
 * @param {(x:number,y:number,z:number,w:number,vis:number,ground:boolean)=>void} visit w = k·cos·dω
 */
function walkDirect(p, n, W, ctx, visit) {
  const o = { maxAngle: ctx.maxAngle, obstructionDepth: ctx.obstructionDepth, bvh: ctx.bvh, ratio: ctx.ratio,
    origin: p, dir: [0, 0, 0], scratch: ctx.scratch, testHit: true };
  for (const w of W) {
    const cosW = dot(n, w.normal);
    if (cosW > 1 - 1e-12) continue; // aynı yüzeydeki pencereyi göremez (eş düzlem)
    const { sky, ground } = splitTriangles(p, n, w.polygon, w.tris);
    const k = w.k;
    let isGround = false;
    const emit = (x, y, z, dw, vis) => {
      const c = n[0] * x + n[1] * y + n[2] * z;
      if (c > 0) visit(x, y, z, k * c * dw, vis, isGround);
    };
    o.testHit = !!ctx.bvh;
    for (const [a, b, c] of sky) integrateTri(a, b, c, o, emit, 0, 0);
    if (ctx.ground) {
      isGround = true; o.testHit = false;
      for (const [a, b, c] of ground) integrateTri(a, b, c, o, emit, 0, 0);
      isGround = false;
    }
  }
}

function subPointsOf(P, i, k, geom) {
  const q = P.list[i];
  const out = [];
  for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) {
    const u = q.u0 + ((q.u1 - q.u0) * (a + 0.5)) / k, v = q.v0 + ((q.v1 - q.v0) * (b + 0.5)) / k;
    const pt = pointOn(q.S, u, v);
    // yüzeyden çok az içeri (eş düzlem pencereyle kırpma kararlılığı)
    pt[q.S.axis] += q.S.sign * 1e-9 * Math.max(geom.width, geom.depth, geom.height);
    out.push(pt);
  }
  return out;
}

// ------------------------------------------------------------------ doğrusal cebir (pivotsuz LU; satırca köşegen baskın)

function luFactor(A, n) {
  for (let k = 0; k < n; k++) {
    const pk = A[k * n + k];
    for (let i = k + 1; i < n; i++) {
      const ri = i * n;
      const f = A[ri + k] / pk;
      if (f === 0) continue;
      A[ri + k] = f;
      const rk = k * n;
      for (let j = k + 1; j < n; j++) A[ri + j] -= f * A[rk + j];
    }
  }
}

function luSolve(LU, n, b) {
  for (let i = 1; i < n; i++) { let s = b[i]; const ri = i * n; for (let j = 0; j < i; j++) s -= LU[ri + j] * b[j]; b[i] = s; }
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; const ri = i * n; for (let j = i + 1; j < n; j++) s -= LU[ri + j] * b[j]; b[i] = s / LU[ri + i]; }
  return b;
}

function* luFactorSteps(A, n) {
  for (let k = 0; k < n; k++) {
    const pk = A[k * n + k];
    const rk = k * n;
    for (let i = k + 1; i < n; i++) {
      const ri = i * n;
      const f = A[ri + k] / pk;
      if (f === 0) continue;
      A[ri + k] = f;
      for (let j = k + 1; j < n; j++) A[ri + j] -= f * A[rk + j];
    }
    if ((k & 15) === 15) yield { stage: 'solve', done: k + 1, total: n };
  }
}

// ------------------------------------------------------------------ hazırlık

function prepare(room, opts = {}) {
  const geom = room && room.surfaces && room.windows && room.width ? room : skyradGeometry(room);
  const mode = opts.mode || 'continuous';
  if (mode !== 'continuous' && mode !== 'patches') throw skyradError('skyrad/mode', N_('Gök radyozitesi: bilinmeyen gök kipi: {mode}'), { mode: String(mode) });
  const groundReflectance = frac(opts.groundReflectance, 'groundReflectance', SKYRAD_DEFAULTS.groundReflectance);
  const ratio = frac(opts.obstructionRatio, 'obstructionRatio', SKYRAD_DEFAULTS.obstructionRatio);
  const sub = Number.isInteger(opts.sub) && opts.sub >= 1 && opts.sub <= 6 ? opts.sub : SKYRAD_DEFAULTS.sub;
  let patches = null, locate = null, mf = null;
  if (mode === 'patches') {
    mf = opts.mf ?? SKYRAD_DEFAULTS.mf;
    patches = reinhartPatches(mf, { ground: true });
    locate = patchLocator(patches);
  }
  const defAngle = mode === 'patches' ? Math.min(SKYRAD_DEFAULTS.maxAngle, 0.5 * rowHeight(mf) * D2R) : SKYRAD_DEFAULTS.maxAngle;
  const maxAngle = Number.isFinite(opts.maxAngle) && opts.maxAngle > 0 ? opts.maxAngle : defAngle;
  for (const w of geom.windows) if (!w.tris) w.tris = triangulatePolygon(w.polygon);
  const ctx = { maxAngle, obstructionDepth: Number.isInteger(opts.obstructionDepth) ? opts.obstructionDepth : SKYRAD_DEFAULTS.obstructionDepth,
    bvh: prepareObstructions(opts.obstructions || null), ratio, ground: groundReflectance > 0 || mode === 'patches', scratch: new Float64Array(35) };
  const P = skyradPatches(geom, opts);
  const normal = opts.normal ? unit(opts.normal.map(Number)) : [0, 0, 1];
  if (!normal.every(Number.isFinite) || len(normal) === 0) throw skyradError('skyrad/not-vector', N_('Gök radyozitesi: {name} üç sayılı bir vektör olmalı'), { name: 'normal' });
  let pts;
  if (opts.points) {
    pts = opts.points instanceof Float64Array ? opts.points : Float64Array.from(opts.points);
    if (pts.length % 3 !== 0 || !pts.every(Number.isFinite)) throw skyradError('skyrad/points', N_('Gök radyozitesi: hesap noktaları 3·k sayı olmalı'));
  } else {
    pts = gridPoints({ x0: 0, y0: 0, x1: geom.width, y1: geom.depth, z: Number.isFinite(opts.z) ? opts.z : SKYRAD_DEFAULTS.z, spacing: opts.spacing, border: opts.border }).points;
  }
  const tol = 1e-9;
  for (let i = 0; i < pts.length; i += 3) {
    if (!(pts[i] > tol && pts[i] < geom.width - tol && pts[i + 1] > tol && pts[i + 1] < geom.depth - tol && pts[i + 2] > tol && pts[i + 2] < geom.height - tol)) {
      throw skyradError('skyrad/point-outside', N_('Gök radyozitesi: {i}. hesap noktası odanın içinde değil'), { i: i / 3 + 1 });
    }
  }
  return { geom, mode, mf, patches, locate, ctx, P, pts, normal, groundReflectance, sub };
}

/** Sürekli kipte gök işlevi (Eh = 1) ve zemin parıltısı */
function continuousSky(opts, groundReflectance) {
  const sky = skyFunction(opts.sky);
  return { L: sky.L, model: sky.model, Lg: groundReflectance / Math.PI };
}

/**
 * 'patches' kipinde gök vektörü (parça parıltıları, son eleman zemin). opts.skyVector verilmişse o kullanılır.
 * Varsayılan normalizasyon 'continuous' (sürekli modelin Eh'si 1; sky.js skyVector).
 */
export function skyradSkyVector(patches, opts = {}) {
  if (opts.skyVector) {
    const S = Float64Array.from(opts.skyVector);
    if (S.length !== patches.count) throw skyradError('skyrad/sky-vector', N_('Gök radyozitesi: gök vektörü {n} parça içermeli (zemin dahil): {m}'), { n: patches.count, m: S.length });
    return S;
  }
  const spec = opts.sky === undefined || opts.sky === null ? { model: 'cie-overcast' } : typeof opts.sky === 'string' ? { model: opts.sky } : opts.sky;
  const rel = typeof spec.L === 'function' ? spec : skyModel(spec);
  const v = skyVector(rel, patches, { Eh: 1, normalize: opts.normalize || 'continuous', groundReflectance: frac(opts.groundReflectance, 'groundReflectance', SKYRAD_DEFAULTS.groundReflectance) });
  if (v.degenerate) throw skyradError('skyrad/dark-sky', N_('Gök radyozitesi: gök karanlık, DF tanımsız'));
  return v.L;
}

// ------------------------------------------------------------------ çözüm (adım adım)

function receiverDirect(prep, p, n, sky, S, rowOut) {
  // sky: continuous → {L, Lg}; patches → S (gök vektörü) ya da rowOut (katsayı satırı) doldurulur
  let e = 0;
  if (prep.mode === 'continuous') {
    walkDirect(p, n, prep.geom.windows, prep.ctx, (x, y, z, w, vis, g) => { e += w * (g ? sky.Lg : vis * sky.L(x, y, z)); });
    return e;
  }
  const loc = prep.locate;
  if (rowOut) {
    walkDirect(p, n, prep.geom.windows, prep.ctx, (x, y, z, w, vis) => { rowOut[loc(x, y, z)] += w * vis; });
    return 0;
  }
  walkDirect(p, n, prep.geom.windows, prep.ctx, (x, y, z, w, vis) => { e += w * vis * S[loc(x, y, z)]; });
  return e;
}

function patchDirect(prep, i, sky, S, rowOut) {
  const P = prep.P;
  const n = [P.normal[3 * i], P.normal[3 * i + 1], P.normal[3 * i + 2]];
  const pts = subPointsOf(P, i, prep.sub, prep.geom);
  let s = 0;
  for (const p of pts) s += receiverDirect(prep, p, n, sky, S, rowOut);
  if (rowOut) { const m = pts.length; for (let k = 0; k < rowOut.length; k++) rowOut[k] /= m; return 0; }
  return s / pts.length;
}

/** Nokta → yama biçim çarpanı matrisi (G × N) */
function* gatherMatrixSteps(prep, out) {
  const { P, pts, normal } = prep;
  const G = pts.length / 3, N = P.count;
  const M = out.G;
  for (let g = 0; g < G; g++) {
    const p = [pts[3 * g], pts[3 * g + 1], pts[3 * g + 2]];
    for (let j = 0; j < N; j++) {
      const q = P.list[j];
      M[g * N + j] = pointPolygonFF(p, normal, rectCorners(q.S, q.u0, q.u1, q.v0, q.v1));
    }
    if ((g & 7) === 7) yield { stage: 'gather', done: g + 1, total: G };
  }
}

function buildSystem(prep, F) {
  const N = prep.P.count, rho = prep.P.rho;
  const A = new Float64Array(N * N);
  for (let i = 0; i < N; i++) {
    const r = i * N, ri = rho[i];
    for (let j = 0; j < N; j++) A[r + j] = -ri * F[r + j];
    A[r + i] += 1;
  }
  return A;
}

/** Dışa pencere akısı: Σ_w k_w·A_w·E_dış,w (engelsiz varsayım; pencere merkezinde dış yarıküre tümlevi) */
function windowFlux(prep, sky, S) {
  let phi = 0;
  const saved = prep.ctx.bvh;
  prep.ctx.bvh = null; // dış yüzde engel yok sayılır (yalnız engelsiz denetim anlamlıdır)
  try {
    for (const w of prep.geom.windows) {
      const nOut = w.normal.map((x) => -x);
      // dış yarıküre = çok büyük "pencere": pencere merkezinden uzağa taşınmış dev bir kare yerine sekizlik üçgenler
      const e = hemiIntegral(prep, nOut, sky, S);
      phi += w.k * w.area * e;
    }
  } finally { prep.ctx.bvh = saved; }
  return phi;
}

function hemiIntegral(prep, n, sky, S) {
  const ex = [1, 0, 0], ey = [0, 1, 0], ez = [0, 0, 1], mx = [-1, 0, 0], my = [0, -1, 0], mz = [0, 0, -1];
  const oct = [[ex, ey, ez], [ey, mx, ez], [mx, my, ez], [my, ex, ez], [ey, ex, mz], [mx, ey, mz], [my, mx, mz], [ex, my, mz]];
  const o = { maxAngle: prep.ctx.maxAngle, obstructionDepth: 0, bvh: null, ratio: 1, origin: [0, 0, 0], dir: [0, 0, 0], scratch: new Float64Array(35), testHit: false };
  let e = 0;
  oct.forEach((tri, idx) => {
    const g = idx >= 4;
    if (g && !prep.ctx.ground) return;
    const c = clipHalf(tri, n);
    if (c.length < 3) return;
    const U = c.map(unit);
    const emit = (x, y, z, dw) => {
      const cs = n[0] * x + n[1] * y + n[2] * z;
      if (!(cs > 0)) return;
      if (prep.mode === 'continuous') e += cs * dw * (g ? sky.Lg : sky.L(x, y, z));
      else e += cs * dw * S[g ? prep.patches.groundIndex : prep.locate(x, y, Math.max(0, z))];
    };
    for (let q = 1; q + 1 < U.length; q++) if (Math.abs(det3(U[0], U[q], U[q + 1])) > 1e-15) integrateTri(U[0], U[q], U[q + 1], o, emit, 0, 0);
  });
  return e;
}

function* solveSteps(room, opts = {}) {
  const prep = prepare(room, opts);
  const { P, pts, geom } = prep;
  const N = P.count, G = pts.length / 3;
  let sky = null, S = null;
  if (prep.mode === 'continuous') sky = continuousSky(opts, prep.groundReflectance);
  else S = skyradSkyVector(prep.patches, opts);
  // 1) doğrudan bileşen: yamalar ve noktalar
  const Edir = new Float64Array(N), direct = new Float64Array(G);
  const totalDirect = N + G;
  for (let i = 0; i < N; i++) {
    Edir[i] = patchDirect(prep, i, sky, S, null);
    if ((i & 7) === 7) yield { stage: 'direct', done: i + 1, total: totalDirect };
  }
  for (let g = 0; g < G; g++) {
    direct[g] = receiverDirect(prep, [pts[3 * g], pts[3 * g + 1], pts[3 * g + 2]], prep.normal, sky, S, null);
    if ((g & 7) === 7) yield { stage: 'direct', done: N + g + 1, total: totalDirect };
  }
  // 2) biçim çarpanları
  const ff = { F: new Float64Array(N * N), enclosureError: 0 };
  yield* formFactorSteps(P, ff);
  // 3) çözüm
  const A = buildSystem(prep, ff.F);
  yield* luFactorSteps(A, N);
  const M = new Float64Array(N);
  for (let i = 0; i < N; i++) M[i] = P.rho[i] * Edir[i];
  luSolve(A, N, M);
  const E = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let s = 0; const r = i * N;
    for (let j = 0; j < N; j++) s += ff.F[r + j] * M[j];
    E[i] = Edir[i] + s;
  }
  // 4) noktalarda toplama
  const gm = { G: new Float64Array(G * N) };
  yield* gatherMatrixSteps(prep, gm);
  const irc = new Float64Array(G), df = new Float64Array(G), dir = new Float64Array(G);
  for (let g = 0; g < G; g++) {
    let s = 0; const r = g * N;
    for (let j = 0; j < N; j++) s += gm.G[r + j] * M[j];
    irc[g] = 100 * s; dir[g] = 100 * direct[g]; df[g] = dir[g] + irc[g];
  }
  const balance = energyBalance(P, Edir, E);
  const phiW = windowFlux(prep, sky, S);
  return {
    mode: prep.mode, mf: prep.mf, count: G, points: pts, normal: prep.normal,
    direct: dir, irc, df, stats: dfStats(df, { thresholds: opts.thresholds || [] }),
    patches: { count: N, size: P.size, surface: P.surface, win: P.win, area: P.area, rho: P.rho, center: P.center, normal: P.normal, rect: P.rect, Edir, E, M },
    balance, windowFlux: phiW, windowFluxError: phiW > 0 ? (balance.in - phiW) / phiW : 0,
    enclosureError: ff.enclosureError,
    breAverageDF: breAverageDF(geom, opts),
    meanReflectance: geom.meanReflectance, totalArea: geom.totalArea, windowArea: geom.windowArea,
  };
}

/**
 * Enerji dengesi: giren = yutulan + kaçan.
 * @returns {{in:number, absorbed:number, escaped:number, error:number, rel:number}} akılar Eh = 1 lx'e göre [lm]
 */
export function energyBalance(P, Edir, E) {
  let fin = 0, abs = 0, esc = 0;
  for (let i = 0; i < P.count; i++) {
    fin += P.area[i] * Edir[i];
    const out = P.area[i] * (1 - P.rho[i]) * E[i];
    if (P.win[i] >= 0) esc += out; else abs += out;
  }
  const error = fin - abs - esc;
  return { in: fin, absorbed: abs, escaped: esc, error, rel: fin > 0 ? error / fin : 0 };
}

/**
 * Karşılaştırma için BRE/Littlefair ortalama DF (df.js averageDF): düşey pencerede θ = 90° − engel açısı, tavan
 * penceresinde θ = 180° (Littlefair'in yatay çatı ışığı kabulü — doğrulanmalı).
 */
export function breAverageDF(geom, opts = {}) {
  let s = 0;
  const obs = Number(opts.obstructionAngle) || 0;
  for (const w of geom.windows) {
    const theta = w.wall === 'ceiling' ? 180 : 90 - obs;
    s += averageDF({ windowArea: w.area, totalArea: geom.totalArea, meanReflectance: geom.meanReflectance, theta, maintenance: w.k });
  }
  return s;
}

/** Zaman uyumlu çözüm (worker'sız; sınama ve küçük odalar) */
export function skyradSolve(room, opts = {}) {
  const it = solveSteps(room, opts);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}

// ------------------------------------------------------------------ gün ışığı katsayıları (nokta × gök parçası)

function* coefficientSteps(room, opts = {}) {
  const prep = prepare(room, { ...opts, mode: 'patches' });
  const { P, pts, patches } = prep;
  const N = P.count, G = pts.length / 3, K = patches.count;
  // doğrudan katsayılar: yamalar (N × K) ve noktalar (G × K)
  const Dp = new Float64Array(N * K), Dg = new Float64Array(G * K);
  const row = new Float64Array(K);
  for (let i = 0; i < N; i++) {
    row.fill(0); patchDirect(prep, i, null, null, row); Dp.set(row, i * K);
    if ((i & 7) === 7) yield { stage: 'direct', done: i + 1, total: N + G };
  }
  for (let g = 0; g < G; g++) {
    row.fill(0); receiverDirect(prep, [pts[3 * g], pts[3 * g + 1], pts[3 * g + 2]], prep.normal, null, null, row); Dg.set(row, g * K);
    if ((g & 7) === 7) yield { stage: 'direct', done: N + g + 1, total: N + G };
  }
  const ff = { F: new Float64Array(N * N), enclosureError: 0 };
  yield* formFactorSteps(P, ff);
  const A = buildSystem(prep, ff.F);
  yield* luFactorSteps(A, N);
  const gm = { G: new Float64Array(G * N) };
  yield* gatherMatrixSteps(prep, gm);
  // C = Dg + Gm · X, X = (I − ρF)⁻¹ · ρ·Dp  (sütun sütun)
  const coef = Float64Array.from(Dg);
  const col = new Float64Array(N);
  for (let k = 0; k < K; k++) {
    for (let i = 0; i < N; i++) col[i] = P.rho[i] * Dp[i * K + k];
    luSolve(A, N, col);
    for (let g = 0; g < G; g++) {
      let s = 0; const r = g * N;
      for (let j = 0; j < N; j++) s += gm.G[r + j] * col[j];
      coef[g * K + k] += s;
    }
    if ((k & 15) === 15) yield { stage: 'coefficients', done: k + 1, total: K };
  }
  return { mf: prep.mf, count: G, patchCount: K, groundIndex: patches.groundIndex, points: pts, normal: prep.normal, direct: Dg, coef, enclosureError: ff.enclosureError, surfacePatches: N };
}

/**
 * Gün ışığı katsayıları: C[g·K + k] = g noktasında k gök parçasının birim parıltısından gelen aydınlık düzeyi
 * (doğrudan + iç yansıyan) [lx/(cd/m²)]. Son parça (groundIndex) dış zemindir. direct: yalnız doğrudan katsayılar.
 * @returns {{mf:number, count:number, patchCount:number, groundIndex:number, points:Float64Array, coef:Float64Array,
 *   direct:Float64Array, enclosureError:number, surfacePatches:number}}
 */
export function skyradCoefficients(room, opts = {}) {
  const it = coefficientSteps(room, opts);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}

/**
 * Katsayı matrisini gök vektörüne uygular: E = C·S [lx], DF = 100·E/Eh.
 * @param {{coef:Float64Array, count:number, patchCount:number}} C @param {ArrayLike<number>} S parça parıltıları
 * @param {{Eh?:number}} [o] Eh: DF paydası (varsayılan 1 — skyradSkyVector Eh = 1'e ölçekler)
 */
export function applyCoefficients(C, S, { Eh = 1 } = {}) {
  const K = C.patchCount, G = C.count;
  if (!S || S.length !== K) throw skyradError('skyrad/sky-vector', N_('Gök radyozitesi: gök vektörü {n} parça içermeli (zemin dahil): {m}'), { n: K, m: S ? S.length : 0 });
  const E = new Float64Array(G), df = new Float64Array(G);
  for (let g = 0; g < G; g++) {
    let s = 0; const r = g * K;
    for (let k = 0; k < K; k++) s += C.coef[r + k] * S[k];
    E[g] = s; df[g] = (100 * s) / Eh;
  }
  return { E, df };
}

// ------------------------------------------------------------------ işçi protokolü ve istemci

function cancelError() {
  const key = N_('Gök radyozitesi hesabı iptal edildi');
  const e = new Error(t(key)); e.name = 'AbortError'; e.code = 'skyrad/cancelled'; e.i18nKey = key; return e;
}
function closedError() {
  const key = N_('Gök radyozitesi hesabı kapatıldı');
  const e = new Error(t(key)); e.name = 'AbortError'; e.code = 'skyrad/closed'; e.i18nKey = key; return e;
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

function stepsFor(msg) {
  if (msg.cmd === 'solve') return solveSteps(msg.room, msg.opts || {});
  if (msg.cmd === 'coefficients') return coefficientSteps(msg.room, msg.opts || {});
  throw skyradError('skyrad/command', N_('Gök radyozitesi: bilinmeyen komut: {cmd}'), { cmd: String(msg.cmd) });
}

/** Sonuçtaki aktarılabilir tipli dizi tamponları (yinelenmeden) */
export function skyradTransferables(res) {
  const seen = new Set();
  const walk = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 2) return;
    for (const v of Object.values(o)) {
      if (ArrayBuffer.isView(v)) seen.add(v.buffer);
      else if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, depth + 1);
    }
  };
  walk(res, 0);
  return [...seen];
}

/**
 * İşçi ileti işleyicisi (src/daylight/skyrad.worker.js).
 * Protokol: gelen {id, cmd:'solve'|'coefficients', room, opts?} | {id, cmd:'cancel'}; opts içinde işlev olmaz
 *   (sky: model tanımı ya da skyVector dizisi; obstructions: {positions, ids?}). Giden {id, type:'progress', stage, done,
 *   total} … {id, type:'done', result} | {id, type:'error', error:{name, message, code, i18nKey, i18nParams}}.
 */
export function createSkyradHandler(post) {
  const cancelled = new Set();
  return async function onmessage(e) {
    const msg = e?.data ?? e ?? {};
    const { id, cmd } = msg;
    if (cmd === 'cancel') { cancelled.add(id); return; }
    try {
      let last = 0;
      const result = await runSteps(stepsFor(msg), {
        onProgress: (p) => { const now = Date.now(); if (now - last > 100) { last = now; post({ id, type: 'progress', ...p }); } },
        isCancelled: () => cancelled.has(id),
      });
      post({ id, type: 'done', result }, skyradTransferables(result));
    } catch (err) {
      post({ id, type: 'error', error: { name: err?.name || 'Error', message: String(err?.message || err), code: err?.code, i18nKey: typeof err?.i18nKey === 'string' ? err.i18nKey : undefined, i18nParams: err?.i18nParams && typeof err.i18nParams === 'object' ? { ...err.i18nParams } : undefined } });
    } finally { cancelled.delete(id); }
  };
}

/**
 * Gök radyozitesi istemcisi: modül işçisi, yoksa (Node, işçi kurulamadı) ana iş parçacığında zaman dilimli yedek.
 *   const C = createSkyradClient(); const job = C.solve(room, opts, {onProgress}); await job.promise;
 *   C.coefficients(room, {mf: 4}) → katsayı matrisi.
 * @param {{worker?: boolean|'auto', WorkerImpl?: Function}} [o]
 */
export function createSkyradClient({ worker = 'auto', WorkerImpl = null } = {}) {
  let w = null, seq = 0, dead = false;
  const jobs = new Map();
  const inlineJobs = new Set();
  const Impl = WorkerImpl || (typeof Worker !== 'undefined' ? Worker : null);
  if (worker !== false && Impl) {
    try {
      w = WorkerImpl ? new WorkerImpl('skyrad.worker.js', { type: 'module', name: 'voltcad-daylight-skyrad' })
        : new Worker(new URL('./skyrad.worker.js', import.meta.url), { type: 'module', name: 'voltcad-daylight-skyrad' });
    } catch { w = null; }
  }
  const toError = (m) => {
    const err = new Error(m?.i18nKey ? t(m.i18nKey, m.i18nParams) : m?.message ? String(m.message) : t('Gök radyozitesi hesabı başarısız'));
    err.name = m?.name || 'Error'; err.code = m?.code; err.i18nKey = m?.i18nKey; err.i18nParams = m?.i18nParams;
    return err;
  };
  const inline = (job) => {
    inlineJobs.add(job);
    const done = (fn) => (v) => { inlineJobs.delete(job); fn(v); };
    setTimeout(() => {
      if (job.cancelled) { done(job.reject)(cancelError()); return; }
      let it;
      try { it = stepsFor(job.msg); } catch (e) { done(job.reject)(e); return; }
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
  const start = (cmd, room, opts, onProgress) => {
    const id = ++seq;
    let resolve, reject;
    const promise = new Promise((a, b) => { resolve = a; reject = b; });
    const msg = { id, cmd, room, opts };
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
  };
  return {
    get mode() { return w ? 'worker' : 'inline'; },
    solve(room, opts = {}, { onProgress = null } = {}) { return start('solve', room, opts, onProgress); },
    coefficients(room, opts = {}, { onProgress = null } = {}) { return start('coefficients', room, opts, onProgress); },
    terminate() {
      dead = true;
      try { w?.terminate?.(); } catch { /* yok say */ }
      w = null;
      for (const j of jobs.values()) j.reject(closedError());
      jobs.clear();
      for (const j of inlineJobs) { j.cancelled = true; j.reject(closedError()); }
      inlineJobs.clear();
    },
  };
}
