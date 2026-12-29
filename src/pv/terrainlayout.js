// Eğimli arazide FV yerleşimi: masayı zemine oturtma, sıra içine dizme, sıradan sıraya değişen adım, masa denetimleri. Saf, DOM'suz; metre, derece.
// Belge: docs/features/pvterrain.md. Düz arazinin hesabı src/pv/layout.js'tedir ve değişmez; dönen yapı onunkinin üst kümesidir.
//
// Yerel çerçeve arrayFrame ile aynıdır: u sıra boyunca, v arkaya, z yukarı. gt: tinToFrame(tin, F), yani (u, v) koordinatındaki arazi.
// Masa bir düzlemdir (src/pv/tableplane.js): alt kenar başı (u0, v0, z0), eğik genişlik W, eğim β sabit, sıra ekseninin eğimi τ masadan masaya değişir.
// τ ≠ 0 iken plan izi bir paralelkenardır: genişliği W·cos τ, üst kenarı `shear` kadar yana kaymış.
// Arazi dışına uzatma yoktur: altında arazi olmayan yer masa almaz, `holes` listesine girer.
import { arrayFrame, cleanRing, freeIntervals, ringArea, rowPitch, LAYOUT_DEFAULTS } from './layout.js';
import { shadingPitch, tableDims, gcr as gcrOf } from './rowshade.js';
import { tablePlane, planePoint, planeAngles, slopeRun } from './tableplane.js';
import { FLAG, tinToFrame, tinStats, RIM, zAt, triAt, groundUnder, drape, horizonTan } from './terrain.js';
import { sayi, sinir, birlesik, alanDenetimi } from '../karar.js';
import { t, N_, fmtNum } from '../i18n.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const EPS = 1e-9;
const fin = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : +v);
/** Gölge payında yuvarlama hoşgörüsü [m] */
const PAY = 1e-6;
/** Bu kadar masadan büyük yerleşimde sıra başlangıcı 8 yerine 2 konumda denenir */
const BUYUK = 2000;

// ---------------- girdi ----------------
/** Arazi ayarlarının (L.terrain) sayıları; boş alan null'dur, varsayılan konmaz */
function limitsOf(G = {}, env = {}) {
  const o = { follow: G.follow === 'step' ? 'step' : 'row', cont: G.cont !== false, skipBad: G.skipBad === true, zErr: sayi(env.zErr) };
  for (const k of ['tauMax', 'guMax', 'gvMax', 'cMin', 'footF', 'footR', 'legMin', 'legMax', 'pitchMax', 'stepMax', 'kinkMax', 'legClass', 'drive', 'pad', 'compact']) o[k] = sayi(G[k]);
  return o;
}
/** Olanaksız sınırlar: yerleşim yapılmaz. Üst uçlar olabilirlik sınırıdır (birim / yazım hatası yakalar), standart değeri değildir */
function limitErrors(G = {}, env = {}, dp, minPitch) {
  const B = { bos: true }, A = { bos: true, acik: true }, g = limitsOf(G, env);
  const foot = t('Ön / arka ayak yeri, alt kenardan yatay [m]'), leg = t('Ayak üst boyu en az / en çok [m]');
  const out = alanDenetimi([
    [G.tauMax, t('Sıra ekseni eğimi en çok [°]'), 0, 60, B], [G.guMax, t('Sıra boyunca zemin eğimi en çok [%]'), 0, 200, B], [G.gvMax, t('Arkaya doğru zemin eğimi en çok [%]'), 0, 200, B],
    [G.cMin, t('Alt kenar açıklığı en az [m]'), 0, 20, B], [G.footF, foot, 0, dp, B], [G.footR, foot, 0, dp + EPS, B], [G.legMin, leg, 0, 30, B], [G.legMax, leg, 0, 30, A],
    [G.pitchMax, t('Sıra adımı en çok [m]'), 0, 1000, A], [G.stepMax, t('Masalar arası basamak en çok [m]'), 0, 20, B], [G.kinkMax, t('Masalar arası kırılma en çok [°]'), 0, 90, B],
    [G.legClass, t('Ayak boyu sınıfı [m]'), 0, 10, A], [G.drive, t('Çakma derinliği [m]'), 0, 30, B], [G.pad, t('Ayak çevresinde düzeltilecek alan [m²]'), 0, 1000, A],
    [G.compact, t('Kazının sıkışma çarpanı'), 0, 3, A], [env.zErr, t('Kot belirsizliği ± [m]'), 0, 20, B],
  ]);
  if (g.legMin != null && g.legMax != null && g.legMin > g.legMax) out.push(t('Ayak üst boyu olanaksız: en az {a} m, en çok {b} m', { a: fmtNum(g.legMin, 2), b: fmtNum(g.legMax, 2) }));
  const eF = g.footF ?? 0, eR = g.footR ?? dp; // boş ayak yeri: masanın alt / üst kenarı
  if (eF >= eR) out.push(t('Ayak yeri olanaksız: ön ayak {a} m, arka ayak {b} m (ön ayak alt kenara daha yakın olmalı)', { a: fmtNum(eF, 2), b: fmtNum(eR, 2) }));
  if (g.pitchMax > 0 && g.pitchMax < minPitch - EPS) out.push(t('Sıra adımı en çok {a} m olamaz: masa izdüşümü ve en dar geçiş {b} m', { a: fmtNum(g.pitchMax, 2), b: fmtNum(minPitch, 2) }));
  return [...new Set(out)];
}

/**
 * Oturtmanın ortak sabitleri.
 * @param {object} prm layoutArray girdisi @param {object} G L.terrain @param {{zErr, state, supportSpacing}} env
 */
export function makeCtx(prm0 = {}, G = {}, env = {}) {
  const prm = { ...LAYOUT_DEFAULTS, ...prm0 }, mod = prm.module || {}, g = limitsOf(G, env);
  const gx = Math.max(0, +prm.gapX || 0), gy = Math.max(0, +prm.gapY || 0), T = tableDims({ length: +mod.length, width: +mod.width }, prm.orient, prm.nCols, prm.nRows, gx, gy);
  const beta = Math.max(0, Math.min(89, fin(prm.tilt) ?? 0)), b = beta * D2R, dp = T.depth * Math.cos(b);
  return {
    T, gx, gy, beta, tb: Math.tan(b), sb: Math.sin(b), L: T.depth, dp, azimuth: fin(prm.azimuth) ?? 180, northDeg: fin(prm.northDeg) ?? 90, tg: Math.max(0, fin(prm.tableGap) ?? 0),
    ...g, eF: g.footF ?? 0, eR: g.footR ?? dp, dz: g.zErr ?? 0, tanMax: g.follow === 'step' ? 0 : g.tauMax == null ? Infinity : Math.tan(g.tauMax * D2R), clipped: false,
    spacing: Math.max(0.1, fin(env.supportSpacing) ?? 2.5), fu: new Float64Array(16), fz: new Float64Array(16),
  };
}
const widthOf = (C, cols) => cols * C.T.along + (cols - 1) * C.gx;

// ---------------- oturtma ----------------
/** Noktalara en büyük sapması en küçük olan doğru (Chebyshev). u artan. @returns {{slope: number, range: number}} range: en büyük − en küçük sapma */
export function chebyshev(u, z, n = u.length) {
  // en küçük düşey bant, dışbükey zarfın bir kenarına yaslanır: yalnız zarf kenarlarının eğimleri denenir
  let slope = 0, range = n > 1 ? Infinity : 0;
  for (const sg of [1, -1]) {
    let i = 0;
    while (i < n - 1) { // zarfın sıradaki kenarı: en dik eğim, eşitse en uzak nokta
      let j = i + 1, m = (z[j] - z[i]) / (u[j] - u[i]);
      for (let k = i + 2; k < n; k++) { const q = (z[k] - z[i]) / (u[k] - u[i]); if (sg * (q - m) >= 0) { m = q; j = k; } }
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < n; k++) { const r = z[k] - z[0] - m * (u[k] - u[0]); if (r < lo) lo = r; if (r > hi) hi = r; }
      if (hi - lo < range - 1e-12) { range = hi - lo; slope = m; }
      i = j;
    }
  }
  return { slope, range };
}
/** Masanın ayak çerçevesi sayısı: structureBoq ile aynı bağıntı */
const frames = (C, W) => Math.ceil(W / C.spacing) + 1;
/** Ayaklarının bir bölümü arazi dışında kalan masanın sıra ekseni eğimi tahmini: ön ve arka ayak hizasının ikisi de arazide olan yerlerden; ikiden az yerde null */
function partAxis(gt, u0, v0, W, C) {
  const n = Math.max(5, frames(C, W)), u = [], z = []; // iki çerçeveli kısa masada da eğim çıksın
  for (let i = 0; i < n; i++) { const x = (i * W) / (n - 1), q = zAt(gt, u0 + x, v0 + C.eF) + zAt(gt, u0 + x, v0 + C.eR); if (q === q) { u.push(x); z.push(q / 2); } }
  if (u.length < 2) return null;
  const m = chebyshev(u, z).slope;
  return Math.sign(m) * Math.min(Math.abs(m), C.tanMax);
}
/** (u0, v0) alt kenar başındaki masanın sıra ekseni eğimi (tan τ); bir ayağın altında arazi yoksa NaN. C.clipped: sınıra kısıldı.
 *  C.guess: NaN dönünce eğimin tahmini. Yeri değil eğimi söyler: masa izi yana kaydığından ayak, yer düzeltilince araziye girebilir (spot).
 *  m0, passes: hemen yanındaki yerin eğimi biliniyorsa ondan başlayan tek geçiş yeter */
function fitAxis(gt, u0, v0, W, C, m0 = 0, passes = 2) {
  C.clipped = false; C.guess = null;
  if (C.follow === 'step') return 0;
  const n = frames(C, W), { eF, eR } = C;
  if (C.fu.length < n) { C.fu = new Float64Array(n); C.fz = new Float64Array(n); }
  let m = m0;
  for (let pass = 0; pass < passes; pass++) { // plan yeri s·cos τ olduğundan ikinci geçiş ilk eğimle yapılır
    const ct = 1 / Math.sqrt(1 + m * m), k = -m * ct * C.tb;
    for (let i = 0; i < n; i++) {
      const x = ((i * W) / (n - 1)) * ct, z = zAt(gt, u0 + x + eF * k, v0 + eF) + zAt(gt, u0 + x + eR * k, v0 + eR);
      if (z !== z) { C.guess = pass || m0 ? m : partAxis(gt, u0, v0, W, C); return NaN; }
      C.fu[i] = x; C.fz[i] = z / 2;
    }
    const q = chebyshev(C.fu, C.fz, n).slope;
    C.clipped = Math.abs(q) > C.tanMax + 1e-12;
    const s = C.clipped ? Math.sign(q) * C.tanMax : q;
    if (Math.abs(s - m) < 1e-12) { m = s; break; }
    m = s;
  }
  return m;
}
/**
 * Hafif oturtma: düzlem kotu, alt ve üst kenar, arkaya zemin eğimi. Sıra ararken binlerce kez çağrılır, ayak listesi kurmaz.
 * @returns {object|null} null: masanın altı tümüyle arazi değil
 */
function sit(gt, u0, v0, cols, m, clipped, C) {
  const W = widthOf(C, cols), ct = 1 / Math.sqrt(1 + m * m), st = m * ct, pv = C.tb / ct, k = -st * C.tb, sh = k * C.dp, pw = W * ct, v1 = v0 + C.dp;
  const g = groundUnder(gt, [[u0, v0], [u0 + pw, v0], [u0 + pw + sh, v1], [u0 + sh, v1]], m, pv);
  if (!(g.cover >= 1 - Math.max(1e-6, (2 * RIM * (pw + C.dp)) / (pw * C.dp)))) return null; // verinin tam kenarındaki masa: çevresi boyunca 0,2 mm
  const n = frames(C, W), leg = (C.legMin ?? 0) + C.dz, free = g.max + (C.cMin ?? 0) + C.dz;
  let z0 = free, su = 0, sz = 0, sf = 0, sr = 0, suu = 0, suz = 0;
  for (let i = 0; i < n; i++) {
    const x = ((i * W) / (n - 1)) * ct;
    const uf = x + C.eF * k, ur = x + C.eR * k, zf = zAt(gt, u0 + uf, v0 + C.eF), zr = zAt(gt, u0 + ur, v0 + C.eR);
    if (zf !== zf || zr !== zr) return null;
    z0 = Math.max(z0, zf - m * uf - pv * C.eF + leg, zr - m * ur - pv * C.eR + leg);
    su += x; sz += zf + zr; sf += zf; sr += zr; suu += x * x; suz += x * (zf + zr);
  }
  // ayak tabanlarının en küçük kareler düzlemi: iki satır aynı x'lerde olduğundan yönler ayrışır (satırların yana kayması gu ile düzeltilir)
  const gu = (suz - (su * sz) / n) / (2 * (suu - (su * su) / n)), gv = (sr - sf) / n / (C.eR - C.eF) - gu * k;
  const top = z0 + m * sh + pv * C.dp;
  return { u0, v0, z0, cols, W, m, pw, sh, gu, gv, gMax: g.gMax, flat: (g.flags & FLAG.flat) !== 0, clear: z0 - g.max, low: z0 - free, clipped, gap: C.tg,
    // alt ve üst kenar: [u, z] başta ve sonda
    lu1: u0 + pw, lz1: z0 + m * pw, vt: v1, tu0: u0 + sh, tz0: top, tu1: u0 + sh + pw, tz1: top + m * pw, zt: Math.max(top, top + m * pw), zl: Math.min(z0, z0 + m * pw) };
}
/** Hafif oturtmanın tamamı: düzlem, ayaklar, köşe kotları */
function detail(gt, q, C) {
  const tau = Math.atan(q.m) * R2D, plane = tablePlane({ u0: q.u0, v0: q.v0, z0: q.z0, W: q.W, L: C.L, beta: C.beta, tau }), n = frames(C, q.W), legs = [];
  for (const [e, y] of [['f', C.eF], ['r', C.eR]]) for (let i = 0; i < n; i++) {
    const s = (i * q.W) / (n - 1), u = q.u0 + s * plane.A[0] + (y * plane.D[0]) / plane.D[1], v = q.v0 + y, zg = zAt(gt, u, v), k = triAt(gt, u, v);
    legs.push({ s, e, u, v, zg, len: q.z0 + plane.pu * (u - q.u0) + plane.pv * y - zg, ok: null, flat: k >= 0 && (gt.flag[k] & FLAG.flat) !== 0 });
  }
  const cornersZ = [[0, 0], [q.W, 0], [q.W, C.L], [0, C.L]].map(([s, d]) => planePoint(plane, s, d)[2]);
  return { ...q, plane, tau, legs, cornersZ };
}
/**
 * Masayı zemine oturtur: en alçak uygun düzlem.
 * @param {object} gt tinToFrame sonucu @param {{u0: number, v0: number, cols: number}} yer alt kenar başı @param {object} C makeCtx
 * @returns {object|null} {u0, v0, z0, W, cols, pw, sh, tau, plane, legs, cornersZ, gu, gv (tanjant), gMax, clear, flat, clipped, …}; masanın ya da
 *   bir ayağın altında arazi yoksa null
 */
export function seatTable(gt, { u0, v0, cols: cols0 }, C) {
  const cols = cols0 ?? C.T.nCols, m = fitAxis(gt, u0, v0, widthOf(C, cols), C), q = m === m ? sit(gt, u0, v0, cols, m, C.clipped, C) : null;
  return q && detail(gt, q, C);
}

// ---------------- gölge ölçütü ----------------
/**
 * Ölçüt güneşleri: shadingPitch örnekleri (güneş ufkun üstünde ve dizinin önünde). ta: profil açısının tanjantı, sh: birim geri gidişte gölgenin yana kayması.
 * @returns {{suns: {ta: number, sh: number}[]|null, shade: object}} suns null: ölçüt kurulamadı (nedeni shade.errors)
 */
export function criterionSuns(prm = {}, L = 1, beta = fin(prm.tilt) ?? 0) {
  const lat = fin(prm.lat), azimuth = fin(prm.azimuth) ?? (lat < 0 ? 0 : 180);
  const shade = shadingPitch({ L, tilt: beta, azimuth, lat, lon: fin(prm.lon), tz: fin(prm.tz), from: prm.from, to: prm.to, time: prm.time, date: prm.date });
  if (!shade.ok) return { suns: null, shade };
  const suns = [];
  for (const s of shade.samples) {
    if (!(s.elevation > 0)) continue;
    const g = (s.azimuth - azimuth) * D2R, c = Math.cos(g);
    if (c > 1e-9) suns.push({ ta: Math.tan(s.elevation * D2R) / c, sh: -Math.tan(g) });
  }
  return { suns, shade };
}
/**
 * B masasının, öndeki bütün sıralara göre ölçüt güneşlerindeki payı. Alt kenara bakılır; yandan gelen gölge üst köşeye önce değebildiğinden üst kenara da.
 * @param {object} B oturmuş masa @param {{vt: number, zt: number, tables: object[]}[]} rows öndeki sıralar (masalar u sırasında)
 * @returns {{need: number, margin: number, slack: number}} margin: en küçük düşey pay (gölge varsa eksi; ölçüte yaklaşan masa yoksa Infinity); need: gölgenin
 *   kalkması için tahmini geri gitme [m], Infinity: zemin arkaya güneş açısından dik alçalıyor; slack: gölge yokken tahmini öne gelme payı [m].
 *   first: yalnız gölge var mı sorulur, ilk gölgede dönülür (need sonsuz, margin en küçük değildir)
 */
export function rowMargin(B, rows, suns, first = false) {
  let need = 0, margin = Infinity, slack = Infinity, tMin = Infinity, sMax = 0;
  for (const s of suns) { if (s.ta < tMin) tMin = s.ta; const a = Math.abs(s.sh); if (a > sMax) sMax = a; }
  for (let e = 0; e < 2; e++) {
    const v = e ? B.vt : B.v0, ua = e ? B.tu0 : B.u0, ub = e ? B.tu1 : B.lu1, za = e ? B.tz0 : B.z0, zb = e ? B.tz1 : B.lz1, zl = Math.min(za, zb), kz = (zb - za) / (ub - ua);
    for (let r = rows.length - 1; r >= 0; r--) {
      const R = rows[r], dv = v - R.vt;
      if (R.zt - zl <= dv * tMin - 0.01) continue; // 1 cm: payı sınırda olan çift elenmez
      const win = (v - R.v0) * sMax + B.gap + EPS, T = R.tables;
      let i = 0;
      for (let hi = T.length; i < hi;) { const c = (i + hi) >> 1; if (Math.max(T[c].tu1, T[c].lu1) < ua - win) i = c + 1; else hi = c; }
      for (; i < T.length; i++) {
        const A = T[i];
        if (Math.min(A.tu0, A.u0) > ub + win) break;
        if (A.zt - zl <= dv * tMin - 0.01) continue;
        const a0 = A.tu0, a1 = A.tu1, ka = (A.tz1 - A.tz0) / (a1 - a0), dp = A.vt - A.v0;
        for (let q = 0; q < suns.length; q++) {
          // x: B kenarındaki noktadan güneşe giden ışının A'nın üst kenarı hizasındaki u'su; h: ışının oradaki kotu
          const { ta, sh } = suns[q], x0 = ua + dv * sh, x1 = ub + dv * sh, h0 = za + dv * ta;
          let m = Infinity, lo = Math.max(x0, a0 - B.gap), hi = Math.min(x1, a1 + B.gap);
          if (lo <= hi) { // üst kenar; masa boşluğu kadar iki yana sabit uzatılır (temkinli: boşluktan geçen ışık sayılmaz)
            m = Math.min(h0 + kz * (lo - x0) - A.tz0 - ka * Math.min(Math.max(lo - a0, 0), a1 - a0), h0 + kz * (hi - x0) - A.tz0 - ka * Math.min(Math.max(hi - a0, 0), a1 - a0));
            if (a0 > lo && a0 < hi) m = Math.min(m, h0 + kz * (a0 - x0) - A.tz0);
            if (a1 > lo && a1 < hi) m = Math.min(m, h0 + kz * (a1 - x0) - A.tz1);
          }
          // yan kenar: ışın üst kenarın yanından geçip masaya yandan girebilir. İzi üst köşeden (xt) alt köşeye (xb) iner
          const xl = A.u0 - dp * sh, xr = A.lu1 - dp * sh, left = xl < a0, xb = left ? xl : xr, xt = left ? a0 : a1;
          if (left || xr > a1) {
            lo = Math.max(x0, Math.min(xb, xt)); hi = Math.min(x1, Math.max(xb, xt));
            if (lo <= hi) {
              const zt = left ? A.tz0 : A.tz1, ks = ((left ? A.z0 : A.lz1) - dp * ta - zt) / (xb - xt);
              m = Math.min(m, h0 + kz * (lo - x0) - zt - ks * (lo - xt), h0 + kz * (hi - x0) - zt - ks * (hi - xt));
            }
          }
          if (m === Infinity) continue;
          if (m < margin) margin = m;
          if (first && m < -PAY) return { need: Infinity, margin, slack };
          const rate = ta + B.gv;
          if (m < -PAY) need = Math.max(need, rate > 0.005 ? -m / rate : Infinity); else if (rate > 0.005 && m / rate < slack) slack = m / rate;
        }
      }
    }
  }
  return { need, margin, slack };
}

/**
 * Ölçüt saatlerinde güneşi yakın arazi kapatan masalar. Kesin soru horizonTan'dadır; önce iki temkinli süzgeç geçilir: masanın hemen önünde
 * tek düzlem denetimi, ötesinde kaba kot ızgarası. İkisinde de araziyi güneş yolunun altında bulan masaya horizonTan sorulmaz.
 */
function hillTest(gt, seats, suns) {
  if (!suns.length || !seats.length) return () => false;
  const { X, Y, Z, tri, flag, org } = gt;
  let tMin = Infinity, s0 = 0, s1 = 0, top = -Infinity, zl = Infinity, u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const s of suns) { tMin = Math.min(tMin, s.ta); s0 = Math.min(s0, s.sh); s1 = Math.max(s1, s.sh); }
  for (let k = 0; k < flag.length; k++) if (!(flag[k] & FLAG.long)) top = Math.max(top, Z[tri[3 * k]], Z[tri[3 * k + 1]], Z[tri[3 * k + 2]]);
  for (const q of seats) { zl = Math.min(zl, q.zl); u0 = Math.min(u0, q.u0); u1 = Math.max(u1, q.lu1); v0 = Math.min(v0, q.v0); v1 = Math.max(v1, q.v0); }
  let xa = Infinity, xb = -Infinity, ya = Infinity;
  for (let i = 0; i < X.length; i++) { xa = Math.min(xa, X[i]); xb = Math.max(xb, X[i]); ya = Math.min(ya, Y[i]); }
  const far = Math.max(0, (top - zl) / tMin) + 1; // bundan uzaktaki en yüksek nokta bile güneşin altında kalır
  const U0 = Math.max(u0 + far * s0, xa + org[0]), U1 = Math.min(u1 + far * s1, xb + org[0]), V0 = Math.max(v0 - far, ya + org[1]);
  const g = Math.max(5, Math.sqrt((Math.max(1, U1 - U0) * Math.max(1, v1 - V0)) / 250000)), nx = Math.max(1, Math.ceil((U1 - U0) / g)), ny = Math.max(1, Math.ceil((v1 - V0) / g)), H = new Float64Array(nx * ny).fill(-Infinity);
  for (let k = 0; k < flag.length; k++) {
    if (flag[k] & FLAG.long) continue;
    const a = tri[3 * k], b = tri[3 * k + 1], c = tri[3 * k + 2], d = (X[b] - X[a]) * (Y[c] - Y[a]) - (Y[b] - Y[a]) * (X[c] - X[a]);
    if (!(d > 0)) continue;
    const col = (x) => Math.floor((x + org[0] - U0) / g), rw = (y) => Math.floor((y + org[1] - V0) / g);
    const i0 = Math.max(0, col(Math.min(X[a], X[b], X[c]) - 1e-6)), i1 = Math.min(nx - 1, col(Math.max(X[a], X[b], X[c]) + 1e-6)), j0 = Math.max(0, rw(Math.min(Y[a], Y[b], Y[c]) - 1e-6)), j1 = Math.min(ny - 1, rw(Math.max(Y[a], Y[b], Y[c]) + 1e-6));
    if (i0 > i1 || j0 > j1) continue;
    const zm = Math.max(Z[a], Z[b], Z[c]), p = Z[b] - Z[a], q = Z[c] - Z[a], gx = (p * (Y[c] - Y[a]) - q * (Y[b] - Y[a])) / d, gy = (q * (X[b] - X[a]) - p * (X[c] - X[a])) / d, half = ((Math.abs(gx) + Math.abs(gy)) * g) / 2;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const z = Math.min(zm, Z[a] + gx * (U0 + (i + 0.5) * g - org[0] - X[a]) + gy * (V0 + (j + 0.5) * g - org[1] - Y[a]) + half);
      if (z > H[j * nx + i]) H[j * nx + i] = z;
    }
  }
  const near = 2 * g;
  const maybe = (q) => {
    let rise = Infinity;
    for (const s of suns) rise = Math.min(rise, s.ta - q.m * s.sh);
    const G = groundUnder(gt, [[q.u0, q.v0], [q.u0 + near * s0, q.v0 - near], [q.lu1 + near * s1, q.v0 - near], [q.lu1, q.v0]], q.m, -rise);
    if (G.max > q.z0) return true;
    for (let j = Math.min(ny - 1, Math.floor((q.v0 - near - V0) / g)); j >= 0; j--) {
      const d0 = Math.max(0, q.v0 - (V0 + (j + 1) * g)), d1 = d0 + g, zs = q.zl + d0 * tMin;
      if (zs > top) break;
      const i0 = Math.max(0, Math.floor((q.u0 + d1 * s0 - U0) / g)), i1 = Math.min(nx - 1, Math.floor((q.lu1 + d1 * s1 - U0) / g));
      for (let i = i0; i <= i1; i++) if (H[j * nx + i] > zs) return true;
    }
    return false;
  };
  const S = suns.map((s) => ({ sh: s.sh, tan: s.ta / Math.hypot(1, s.sh) }));
  return (q) => maybe(q) && [0, 0.5, 1].some((f) => S.some((s) => horizonTan(gt, q.u0 + f * q.pw, q.v0, q.z0 + f * q.m * q.pw, s.sh, -1) > s.tan + 1e-9));
}

/** Çokgenin f ≥ 0 yanı (f doğrusal) */
function half(P, f) {
  const out = [];
  for (let i = 0; i < P.length; i++) {
    const p = P[i], q = P[(i + 1) % P.length], a = f(p), b = f(q);
    if (a >= 0) out.push(p);
    if (a >= 0 !== b >= 0) { const s = a / (a - b); out.push([p[0] + s * (q[0] - p[0]), p[1] + s * (q[1] - p[1])]); }
  }
  return out;
}
/**
 * Aynı sıradaki daha yüksek bir masa, yandan gelen güneşte B'yi gölgeliyor mu (basamaklı kip, kırılan zemin). Sırayı geri almak bunu gidermez:
 * sıra yerine etkisi yoktur, yalnız ölçüt sonucuna girer. A'nın B düzleminin üstünde kalan parçası güneş doğrultusunda B'ye izdüşürülür.
 */
function sideShaded(B, list, suns, C) {
  const pv = C.tb * Math.hypot(1, B.m), k = B.sh / C.dp, rate = (s) => s.ta - B.m * s.sh + pv; // B düzleminden birim ilerlemede yükselme
  const best = (dir) => suns.reduce((x, s) => (rate(s) > EPS ? Math.max(x, (dir * s.sh) / rate(s)) : x), 0), R = best(1), L = best(-1);
  for (const A of list) {
    if (A === B) continue;
    const dir = A.u0 > B.u0 ? 1 : -1, reach = dir > 0 ? R : L, h = (p) => p[2] - B.z0 - B.m * (p[0] - B.u0) - pv * (p[1] - B.v0);
    const P = [[A.u0, A.v0, A.z0], [A.lu1, A.v0, A.lz1], [A.tu1, A.vt, A.tz1], [A.tu0, A.vt, A.tz0]], H = P.map(h), away = dir > 0 ? Math.min(A.u0 - B.lu1, A.tu0 - B.tu1) : Math.min(B.u0 - A.lu1, B.tu0 - A.tu1);
    if (!(Math.max(...H) * reach > away)) continue; // en yüksek köşenin gölgesi bile aradaki boşluğu geçmez
    const hu = (H[1] - H[0]) / (A.lu1 - A.u0), hv = (H[3] - H[0] - hu * (A.tu0 - A.u0)) / (A.vt - A.v0), at = (p) => H[0] + hu * (p[0] - A.u0) + hv * (p[1] - A.v0), up = half(P, at);
    for (const s of suns) {
      const r = rate(s);
      if (!(r > EPS && dir * s.sh > 0)) continue;
      let Q = up.map((p) => { const d = at(p) / r; return [p[0] - d * s.sh, p[1] + d]; });
      for (const f of [(p) => p[1] - B.v0, (p) => B.vt - p[1], (p) => p[0] - B.u0 - k * (p[1] - B.v0), (p) => B.lu1 + k * (p[1] - B.v0) - p[0]]) Q = half(Q, f);
      if (Q.length > 2 && Math.abs(ringArea(Q)) > 1e-4) return true; // 1 cm²
    }
  }
  return false;
}

// ---------------- masa denetimleri ----------------
const AD = {
  GU: N_('sıra boyunca zemin eğimi'), GV: N_('arkaya zemin eğimi'), TAU: N_('sıra ekseni eğimi'), LEG: N_('ayak boyu'), CLR: N_('alt kenar açıklığı'), STEP: N_('yan masayla basamak'), KINK: N_('yan masayla kırılma'),
};
const ASTI = {
  GU: N_('sıra boyunca zemin eğimi sınırı aşıyor'), GV: N_('arkaya zemin eğimi sınırı aşıyor'), LEG: N_('ayak boyu sınır dışında'), STEP: N_('yan masayla basamak sınırı aşıyor'), KINK: N_('yan masayla kırılma sınırı aşıyor'),
};
const NEDEN = {
  limit: N_('{denetim}: sınır girilmedi'), zErr: N_('{denetim}: kot belirsizliği girilmedi'), foot: N_('{denetim}: ayak yeri girilmedi'),
  flat: N_('ayak altında yalnız eğriden üretilmiş düz üçgen var: kot ve eğim kontrol edilemedi'), clrFlat: N_('masanın altında yalnız eğriden üretilmiş düz üçgen var: alt kenar açıklığı kontrol edilemedi'),
  near: N_('ayak boyu sınıra kot belirsizliğinden yakın'), surf: N_('arazi yüzeyi onay bekliyor'),
};
/** Nedenin sayım anahtarı: uygun değilse denetim kodu ('GU'), kontrol edilemediyse kod ve neden ('GU:limit') */
export const whyKey = (w) => (w.state === false ? w.code : `${w.code}:${w.cause}`);
/** Neden metni; key: whyKey sonucu, T: t ya da tOut */
export function whyText(key, T = t) {
  const [code, cause] = String(key).split(':');
  return cause ? T(NEDEN[cause] || NEDEN.limit, { denetim: T(AD[code] || code) }) : T(ASTI[code] || code);
}
/**
 * Bir masanın denetimleri.
 * @param {object} tab oturmuş masa; tab.nb: yan masalar [{step: bakan kenarların en büyük kot farkı [m], kink: eksen kırılması [°]}]
 * @param {object} G L.terrain @param {{zErr, state}} env
 * @returns {{state: true|false|null, why: {code, state, value, limit, cause?}[], legs: (true|false|null)[]}} why: yalnız uygun olmayan ve
 *   kontrol edilemeyen satırlar; cause (kontrol edilemedi): limit | zErr | foot | flat | clrFlat | near | surf
 */
export function tableChecks(tab, G = {}, env = {}) {
  const g = limitsOf(G, env), all = [], why = [], flat = tab.legs.some((l) => l.flat);
  const row = (code, state, value, limit, cause) => { all.push(state); if (state !== true) why.push({ code, state, value, limit, ...(state === null ? { cause } : {}) }); };
  for (const [code, x, lim] of [['GU', tab.gu, g.guMax], ['GV', tab.gv, g.gvMax]]) {
    const v = 100 * Math.abs(x), s = sinir(v, '≤', lim);
    row(code, s === true && flat ? null : s, v, lim, lim == null ? 'limit' : 'flat');
  }
  if (g.follow === 'row') row('TAU', sinir(Math.abs(tab.tau), '≤', g.tauMax), Math.abs(tab.tau), g.tauMax, 'limit'); else all.push(true);
  // ayak: belirsizlik bandının içi kontrol edilemedi. Bilinen bir sınır kesin aşılıyorsa öteki boş olsa da uygun değildir
  const d = g.zErr, legs = [];
  let bad = null, cause = null;
  for (const l of tab.legs) {
    let ok = null, c = 'limit';
    if (g.footF == null || g.footR == null) c = 'foot'; else if (d == null) c = 'zErr'; else if (l.flat) c = 'flat';
    else if ((g.legMax != null && l.len > g.legMax + d + EPS) || (g.legMin != null && l.len < g.legMin - d - EPS)) ok = false;
    else if (g.legMin != null && g.legMax != null) { if (l.len >= g.legMin + d - EPS && l.len <= g.legMax - d + EPS) ok = true; else c = 'near'; }
    legs.push(ok);
    if (ok === false) { const over = Math.max(g.legMax == null ? -Infinity : l.len - g.legMax, g.legMin == null ? -Infinity : g.legMin - l.len); if (!bad || over > bad.over) bad = { over, len: l.len, lim: g.legMax != null && l.len > g.legMax ? g.legMax : g.legMin }; }
    else if (ok === null && (cause === null || c === 'limit')) cause = c;
  }
  const lens = tab.legs.map((l) => l.len);
  row('LEG', birlesik(legs), bad ? bad.len : Math.max(...lens), bad ? bad.lim : g.legMax, cause);
  row('CLR', g.cMin == null || d == null || tab.flat ? null : true, tab.clear, g.cMin, g.cMin == null ? 'limit' : d == null ? 'zErr' : 'clrFlat');
  if (g.cont) for (const [code, k, lim] of [['STEP', 'step', g.stepMax], ['KINK', 'kink', g.kinkMax]]) { // yan masası olmayan masada da boş sınır uygun sayılmaz
    const v = tab.nb?.length ? Math.max(...tab.nb.map((x) => x[k])) : null;
    row(code, v == null ? (lim == null ? null : true) : sinir(v, '≤', lim), v, lim, 'limit');
  }
  if (env.state !== true) row('SURF', null, null, null, 'surf');
  return { state: birlesik(all), why, legs };
}
/** Bitişik (arada yalnız masa boşluğu olan) iki masanın bakan kenarları; bitişik değilse null. Uzaklığa bakılmaz: eğik masada boşluk birkaç mm büyüyebilir */
function facing(A, B) {
  if (B.seq !== A.seq + 1) return null;
  return { step: Math.max(Math.abs(B.z0 - A.lz1), Math.abs(B.tz0 - A.tz1)), kink: Math.abs(Math.atan(B.m) - Math.atan(A.m)) * R2D };
}

/** Ayak boyları sipariş sınıfına yukarı yuvarlanır. @param {(number|{len})[]} legs üst boylar @returns {{len: number, n: number}[]} sınıf boş ise [] */
export function legClasses(legs, step, drive = null) {
  const s = sayi(step), d = sayi(drive) ?? 0, m = new Map();
  if (!(s > 0)) return [];
  for (const l of legs) { const v = typeof l === 'object' ? l.len : l, k = Math.ceil((v + d) / s - 1e-9); m.set(k, (m.get(k) || 0) + 1); }
  return [...m].sort((a, b) => a[0] - b[0]).map(([k, n]) => ({ len: +(k * s).toFixed(6), n }));
}
/**
 * Kazı-dolgu ipucu: ayak boyu sınır dışında olan masada, ayak altı zeminini banda sokmak için gereken en küçük toplam düzeltme. Masa yüksekliği de
 * kaydırılır (dz); alt kenar açıklığı girilmişse masa onun altına indirilmez. Hiçbir masayı uygun yapmaz.
 * @returns {{dz: number, cut: number[], fill: number[], cutSum: number, fillSum: number}|null} cut / fill: ayak sırasıyla derinlik [m]; null: gerekmiyor ya da sınır eksik
 */
export function gradeHint(tab, G = {}) {
  const g = limitsOf(G), lo = g.legMin, hi = g.legMax;
  if (lo == null || hi == null || g.footF == null || g.footR == null || !(tab.why || []).some((w) => w.code === 'LEG' && w.state === false)) return null;
  const L = tab.legs.map((l) => l.len), least = g.cMin == null ? -Infinity : -Math.max(0, tab.low), cost = (d) => L.reduce((s, l) => s + Math.max(0, l + d - hi) + Math.max(0, lo - l - d), 0);
  const at = [...(least > -Infinity ? [least] : []), ...L.flatMap((l) => [hi - l, lo - l])].filter((d) => d >= least), c = at.map(cost), best = Math.min(...c), ok = at.filter((_, i) => c[i] <= best + 1e-9);
  const dz = (Math.min(...ok) + Math.max(...ok)) / 2, fill = L.map((l) => Math.max(0, l + dz - hi)), cut = L.map((l) => Math.max(0, lo - l - dz)), sum = (a) => a.reduce((s, v) => s + v, 0);
  return { dz, cut, fill, cutSum: sum(cut), fillSum: sum(fill) };
}

// ---------------- yerleşim ----------------
/**
 * Arazi üzerinde yerleşim.
 * @param {object} prm layoutArray girdisi (sınır, engel, yol, modül: metre, dünya) @param {object} tin src/pv/terrain.js yüzeyi (dünya, metre)
 * @param {object} G L.terrain @param {{zErr: number|null, state: true|null, supportSpacing?: number}} env
 * @returns {object} layoutArray sonucu + holes, terrain; masa, modül ve sıra alanları için docs/features/pvterrain.md
 */
export function layoutTerrain(prm0 = {}, tin = null, G = {}, env = {}) {
  const prm = { ...LAYOUT_DEFAULTS, ...prm0 }, errors = [], notes = [];
  const fail = (e, more = {}) => ({ ok: false, errors: Array.isArray(e) ? e : [e], notes, tables: [], modules: [], rows: [], holes: [], totals: null, terrain: null, ...more });
  if (!tin || env.state === false) return fail(t('Arazi yüzeyi kullanılamıyor; düz zemin hesabı yapılmadı'));
  if (prm.mount === 'inplane') return fail(t('Çatı düzleminde montaj arazi yüzeyiyle kullanılamaz: montajı eğimli sehpa yapın'));
  // girdi denetimi: layoutArray'in ilk bölümüyle aynı iletiler
  const boundary = cleanRing(prm.boundary), mod = prm.module || {};
  if (boundary.length < 3) errors.push(t('Yerleşim sınırı en az 3 köşeli kapalı bir çokgen olmalı'));
  if (!(+mod.length > 0 && +mod.width > 0)) errors.push(t('Modül boyutları (uzun ve kısa kenar, m) gerekli'));
  const bos = [['setback', t('Sınır kenar payı [m]')], (prm.obstacles || []).length && ['clearance', t('Engel payı [m]')], (prm.paths || []).some((p) => fin(p?.width) == null) && ['pathWidth', t('Yol çizgisi genişliği [m]')],
    ['minAisle', t('En dar sıra arası geçiş [m]')], fin(prm.fireRun) > 0 && ['fireWidth', t('Geçit genişliği [m]')], ['tilt', t('Eğim β [°]')], ['azimuth', t('Azimut γ [°]')]].filter((x) => x && fin(prm[x[0]]) == null).map((x) => x[1]);
  if (bos.length) errors.push(t('Yerleşim yapılamaz, girilmemiş: {list} (pay yoksa 0 yazın)', { list: bos.join(', ') }));
  const B = { bos: true };
  errors.push(...alanDenetimi([[prm.setback, t('Sınır kenar payı [m]'), 0, 1e4, B], [prm.clearance, t('Engel payı [m]'), 0, 1e4, B], [prm.pathWidth, t('Yol çizgisi genişliği [m]'), 0, 1e4, B], [prm.tilt, t('Eğim β [°]'), 0, 89, B],
    [prm.fireRun, t('Kesintisiz blok en çok [m]'), 0, 1e6, B], ...(fin(prm.fireRun) > 0 ? [[prm.fireWidth, t('Geçit genişliği [m]'), 0, 1e4, B]] : []), [prm.tableGap, t('Masa arası boşluk [m]'), 0, 1e4],
    [prm.gapX, t('Modül arası boşluk x / y [m]'), 0, 100], [prm.gapY, t('Modül arası boşluk x / y [m]'), 0, 100], [prm.nCols, t('Masa: sütun × şerit'), 1, 1e4], [prm.nRows, t('Masa: sütun × şerit'), 1, 100], [prm.minAisle, t('En dar sıra arası geçiş [m]'), 0, 1e4, B]]));
  if (errors.length) return fail(errors);
  const C = makeCtx(prm, G, env), { T, dp, tg, L } = C, P0 = rowPitch(prm, T), minPitch = dp + Math.max(0, fin(prm.minAisle) ?? 0);
  const pitch = { mode: P0.mode, pitch: null, gcr: null, limitAngle: null, min: null, mean: null, max: null, gcrMin: null, gcrMax: null, shade: P0.shade, notes: P0.notes, errors: P0.errors, footDepth: dp, tilt: C.beta };
  notes.push(...P0.notes);
  const base = { pitch, table: T };
  errors.push(...limitErrors(G, env, dp, minPitch));
  if (errors.length) return fail(errors, base);
  const fireRun = fin(prm.fireRun) > 0 ? +prm.fireRun : null, fireW = Math.max(0, fin(prm.fireWidth) ?? 0);
  if (fireRun && Math.max(T.width, dp) > fireRun + EPS) return fail(t('Tek masa ({w} × {d} m, planda) kesintisiz blok sınırını ({run} m) aşıyor: masanın sütun ya da şerit sayısını azaltın', { w: fmtNum(T.width, 2), d: fmtNum(dp, 2), run: fmtNum(fireRun, 2) }), base);
  if (P0.errors.length || !(P0.pitch > 0)) return fail(P0.errors.length ? P0.errors : t('Sıra adımı belirlenemedi'), base);
  const crit = criterionSuns(prm, L, C.beta), suns = crit.suns, shadeMode = P0.mode === 'shade';
  if (!suns) notes.push(t('Masaların gölgesi seçilen saatlerde kontrol edilemedi: {list}', { list: crit.shade.errors.join('; ') }));
  else if (!shadeMode && suns.length < crit.shade.samples.length) notes.push(...crit.shade.notes); // ölçüt dışında kalan anlar söylenir

  const F = arrayFrame(C.azimuth, C.northDeg), gt = tinToFrame(tin, F), loc = (r) => r.map(F.toLocal), bl = loc(boundary), clr = Math.max(0, fin(prm.clearance) ?? 0), setback = Math.max(0, fin(prm.setback) ?? 0);
  const geo = {
    boundary: { pts: bl, margin: setback, closed: true },
    obstacles: (prm.obstacles || []).map(cleanRing).filter((r) => r.length >= 3).map((r) => ({ pts: loc(r), margin: clr, closed: true })),
    paths: (prm.paths || []).map((p) => ({ pts: loc(cleanRing(p.pts || p)), margin: Math.max(0, (fin(p.width) ?? fin(prm.pathWidth) ?? 0) / 2), closed: false })).filter((g) => g.pts.length >= 1),
  };
  const us = bl.map((p) => p[0]), vs = bl.map((p) => p[1]), vmin = Math.min(...vs) + setback, vEnd = Math.max(...vs) - setback + EPS;
  geo.uRange = [Math.min(...us) - 1, Math.max(...us) + 1];
  const nCols = T.nCols, minCols = Math.max(1, Math.min(nCols, Math.round(fin(prm.minCols) ?? 1))), unit = T.along + C.gx;

  /** Alt kenarı lo'dan, üst kenarı hi'den önce başlamayan en soldaki masa yeri (kot aranmaz). Arazi yoksa yer eksene paralel dikdörtgendir. rough: tek oturtma */
  const spot = (v, lo, hi, cols, rough) => {
    // fw, fs: eğim tahminiyle masanın izi. Boş yer eksene paralel çizilir ama aralığa sığıp sığmadığına eğik izle bakılır
    const W = widthOf(C, cols), hole = (u, q) => ({ u0: u, cols, m: NaN, pw: W, sh: 0, clipped: false, ...(q == null ? {} : { fw: W / Math.hypot(1, q), fs: (-q / Math.hypot(1, q)) * C.tb * dp }) });
    let u = Math.max(lo, hi), m = NaN, ct = 1, sh = 0, retry = true;
    for (let k = 0; k < 6; k++) {
      m = fitAxis(gt, u, v, W, C, k ? m : 0, k || rough ? 1 : 2);
      if (m !== m) {
        const q = C.guess;
        if (q == null || !retry) return hole(Math.max(lo, hi), q);
        retry = false; // tahmin edilen eğimle bir kez daha: iz iki kenarda da aralığın içine alınır
        m = q; u = Math.max(lo, hi + (q / Math.hypot(1, q)) * C.tb * dp);
        m = fitAxis(gt, u, v, W, C, q, 1);
        if (m !== m) return hole(Math.max(lo, hi), q);
      }
      ct = 1 / Math.sqrt(1 + m * m); sh = -m * ct * C.tb * dp;
      const w = Math.max(lo, hi - sh);
      if (k === 0 ? Math.abs(w - u) < EPS : u + sh >= hi - EPS) break; // ilk geçişte yer iki yana da düzelir, sonra yalnız aralık yetmiyorsa
      u = w;
      if (rough) break;
    }
    return { u0: u, cols, m, pw: W * ct, sh, clipped: C.clipped };
  };
  const end = (q) => q.u0 + Math.max(0, q.fs ?? q.sh) + (q.fw ?? q.pw);
  /** [a, b] serbest aralığına soldan dizer (layoutArray'deki pack ile aynı kurallar) */
  const fill = (v, a, b, rough = false) => {
    const out = [];
    let lo = a, hi = a, run = null, apart = true; // apart: soldaki masayla arasında geçit ya da engel var
    for (;;) {
      let q = spot(v, lo, hi, nCols, rough);
      if (fireRun && run && Math.max(q.u0 - run.u0, q.u0 + q.sh - run.u0 - run.sh) + q.pw > fireRun + EPS) { const g = Math.max(tg, fireW) - tg; q = spot(v, lo + g, hi + g, nCols, rough); lo += g; hi += g; run = null; apart ||= g > EPS; }
      if (end(q) > b + EPS) {
        if (!prm.fillPartial) break;
        let c = Math.min(nCols - 1, Math.floor((b - Math.max(lo, hi) + C.gx + EPS) / (q.m === q.m ? unit / Math.hypot(1, q.m) : q.fw ? (unit * q.fw) / q.pw : unit)) + 1); // eğik masanın plan izi kısadır
        for (q = null; c >= minCols; c--) { const p = spot(v, lo, hi, c, rough); if (end(p) <= b + EPS) { q = p; break; } }
        if (!q) break;
      }
      q.apart = apart; apart = false;
      out.push(q);
      run ||= q;
      lo = q.u0 + q.pw + tg; hi = lo + q.sh;
      if (q.cols < nCols) break;
    }
    return out;
  };
  const colsOf = (list) => list.reduce((s, q) => s + q.cols, 0);
  /** v'deki sıranın yerleri: {tables: oturan masalar (u sırasında), holes} */
  const rowAt = (v) => {
    const tables = [], holes = [];
    let seq = 0;
    for (const [a, b] of freeIntervals(geo, v, dp)) {
      let list = null;
      if (prm.align === 'center') { // artığı kaba diziliş verir; ortalanmış diziliş onun kadar modül almazsa soldan diziliş kalır
        const kaba = fill(v, a, b, true), rest = kaba.length ? (b - Math.max(...kaba.map(end))) / 2 : 0;
        list = fill(v, a + (rest > EPS ? rest : 0), b);
        if (colsOf(list) < colsOf(kaba)) list = null;
      }
      list ||= fill(v, a, b);
      for (const p of list) {
        const q = p.m === p.m ? sit(gt, p.u0, v, p.cols, p.m, p.clipped, C) : null;
        seq += p.apart ? 2 : 1;
        if (q) { q.seq = seq; tables.push(q); } else holes.push({ ...p, v0: v, why: 'ground' });
      }
    }
    tables.sort((p, q) => p.u0 - q.u0);
    return C.skipBad ? dropBad(tables, holes) : { tables, holes };
  };
  /** Uygun olmayan masalar yerleştirilmez. Basamak ve kırılmada soldaki masa kalır, sağdaki çıkar */
  const dropBad = (list, holes) => {
    const tables = [];
    for (const q of list) {
      const d = detail(gt, q, C), prev = tables[tables.length - 1], side = prev && facing(prev, q);
      if (tableChecks({ ...d, nb: side ? [side] : [] }, G, env).state === false) holes.push({ ...q, why: 'bad' }); else tables.push(q);
    }
    return { tables, holes };
  };
  const place = (R, v, tables, holes) => { R.holes.push(...holes); R.rows.push({ v0: v, vt: v + dp, zt: tables.reduce((m, q) => Math.max(m, q.zt), -Infinity), tables }); };
  /** Sabit adım (GCR ya da elle): sıra yerleri layoutArray'deki gibi */
  const runFixed = (phase) => {
    const R = { rows: [], holes: [], lost: 0, capped: 0 };
    let v = vmin + phase, block = v, prev = null;
    for (; v + dp <= vEnd; v += P0.pitch) {
      if (fireRun && prev != null && v + dp - block > fireRun + EPS) { v = Math.max(v, prev + fireW); block = v; if (v + dp > vEnd) break; }
      const { tables, holes } = rowAt(v);
      if (tables.length) { place(R, v, tables, holes); prev = v + dp; } else R.holes.push(...holes);
    }
    return R;
  };
  /** Gölgesiz adım: her sıra, öndeki bütün sıralara göre gölgesiz olan en yakın yere konur */
  const runShade = (phase) => {
    const R = { rows: [], holes: [], lost: 0, capped: 0 };
    let from = vmin + phase, block = null;
    const last = () => R.rows[R.rows.length - 1];
    const newBlock = (v) => !!fireRun && block != null && v + dp - block > fireRun + EPS;
    /** v'deki sıra ve payı; masa yoksa need NaN. atCap: adım üst sınırında yalnız hangi masanın gölgeli olduğu gerekir */
    const look = (v, atCap = false) => {
      const q = rowAt(v);
      q.v = v; q.need = q.tables.length ? 0 : NaN; q.slack = Infinity;
      for (const B of q.tables) { const m = rowMargin(B, R.rows, suns, atCap); B.shaded = m.need > 0; if (m.need > q.need) q.need = m.need; if (m.slack < q.slack) q.slack = m.slack; if (q.need === Infinity && !atCap) break; }
      return q;
    };
    search: while (from + dp <= vEnd) {
      let v = from, bad = null, cap = C.pitchMax > 0 && last() ? last().v0 + C.pitchMax : Infinity, q = null, gaps = null, seen = null;
      for (let k = 0; ; k++) {
        if (newBlock(v)) { const w = last().vt + fireW; if (v < w) v = w; cap = Math.max(cap, w); }
        if (v + dp > vEnd) { if (gaps) R.holes.push(...gaps); break search; }
        q = look(v, v >= cap - EPS);
        if (!q.tables.length) {
          const near = last() ? Math.min(last().v0 + P0.pitch, cap) : v; // düz zemindeki gölgesiz yerden önce: ön sıranın gölgesinde olabilir, sıra yeri sayılmaz
          if (q.holes.length && v < near - EPS) { gaps ||= q.holes; bad = v; v = Math.min(v + 0.25, near); continue; }
          if (q.holes.length) { // yer var, arazi (ya da uygun masa) yok: adım başına bir kez sayılır, sıra boşluğun hemen arkasına konur
            if (seen == null || v >= seen - EPS) {
              const next = v + P0.pitch;
              R.holes.push(...q.holes); gaps = null; seen = next;
              if (next + dp <= vEnd && !rowAt(next).tables.length) { from = next; continue search; } // geniş boşluk: sık aranmaz
            }
            bad = v; v = Math.min(v + 0.25, seen); if (v > cap) cap = v;
            continue;
          }
          bad = v; v += 0.25; if (v > cap) cap = v; // yol, engel ya da girinti: sıra sayılmaz
          continue;
        }
        if (q.need === 0) break;
        gaps = null; // daha arkada bile gölge var: atlanan boşluk zaten sıra yeri değildi
        if (v >= cap - EPS) { // adım üst sınırında hâlâ gölge var: gölge alan masalar konmaz
          const keep = q.tables.filter((B) => !B.shaded);
          if (keep.length) { q.holes.push(...q.tables.filter((B) => B.shaded).map((B) => ({ ...B, why: 'shade' }))); q.tables = keep; break; }
          bad = v; v += 1; R.capped += 1;
          continue;
        }
        bad = v;
        const step = q.need === Infinity ? 1 : Math.max(k > 40 ? 0.1 : 1e-3, q.need); // çok yineleyen yerde kaba adım; aşağıda geri bölünür
        if (q.need === Infinity) R.lost += Math.min(step, vEnd - dp - v);
        v = Math.min(v + step, Math.max(cap, v));
      }
      // atlanan yerde daha yakın bir konum: son gölgeli yer ile bulunan yer arası 2 mm'ye kadar daraltılır (önce doğrusal tahmin, tutmazsa ikiye bölme)
      if (bad != null && q.need === 0) for (let a = bad, b = q.v, c = b - q.slack + 1e-3, k = 0; b - a > 2e-3 && q.slack > 2e-3; k++) {
        if (k > 6 || !(c > a + 5e-4 && c < b - 5e-4)) c = (a + b) / 2;
        const p = newBlock(c) && c < last().vt + fireW ? null : look(c);
        if (p?.need === 0) { b = c; q = p; c = b - q.slack + 1e-3; } else { a = c; c = p ? a + p.need + 1e-3 : NaN; }
      }
      if (gaps && q.slack > 2e-3) R.holes.push(...gaps); // gölge daha önce izin veriyordu: yeri veri boşluğu belirledi
      if (block == null || newBlock(q.v)) block = q.v;
      place(R, q.v, q.tables, q.holes);
      from = q.v + minPitch;
    }
    return R;
  };
  const run = shadeMode ? runShade : runFixed, count = (R) => R.rows.reduce((s, r) => s + colsOf(r.tables), 0), nTab = (R) => R.rows.reduce((s, r) => s + r.tables.length, 0);
  let best = run(0), bestPhase = 0;
  if (prm.optimize) {
    const n = best.rows.length, mean = shadeMode && n > 1 ? (best.rows[n - 1].v0 - best.rows[0].v0) / (n - 1) : P0.pitch, big = nTab(best) > BUYUK;
    for (const f of big ? [0.5] : [1, 2, 3, 4, 5, 6, 7].map((k) => k / 8)) { const R = run(mean * f); if (count(R) > count(best)) { best = R; bestPhase = mean * f; } }
    if (big) notes.push(t('Büyük yerleşim: sıra başlangıcı 8 yerine 2 konumda denendi'));
  }
  const noShade = best.lost > 0 ? t('{n} m boyunca seçilen saatlerde gölgesiz konum yok (arkaya doğru alçalan yamaç)', { n: fmtNum(best.lost, 0) }) : null;
  const corner = (q) => [[q.u0, q.v0], [q.u0 + q.pw, q.v0], [q.u0 + q.pw + q.sh, q.v0 + dp], [q.u0 + q.sh, q.v0 + dp]].map((p) => F.toWorld(p[0], p[1]));
  const holes = best.holes.map((q) => ({ u0: q.u0, v0: q.v0, w: q.pw, d: dp, cols: q.cols, corners: corner(q), why: q.why })), nHole = (w) => holes.filter((h) => h.why === w).length;
  if (!best.rows.length) {
    if (nHole('ground') && nHole('ground') === holes.length) return fail(t('Yerleşim sınırının içinde arazi verisi yok'), { ...base, holes });
    if (noShade) return fail(noShade, { ...base, holes });
  }
  if (fireRun && !(fireW > 0)) {
    const over = (list) => { let a = null, son = null; return list.some(([x, w]) => { if (a == null || x - son > EPS) a = x; son = x + w; return son - a > fireRun + EPS; }); };
    if (over(best.rows.map((r) => [r.v0, dp])) || best.rows.some((r) => over(r.tables.map((q) => [q.u0, q.pw])) || over(r.tables.map((q) => [q.tu0, q.pw])))) return fail(t('Geçit genişliği 0 m ve masa ya da sıra arasında boşluk yok: masalar bitişik kalır, kesintisiz blok sınırı ({run} m) uygulanamaz. Geçit genişliğine 0\'dan büyük değer girin', { run: fmtNum(fireRun, 2) }), base);
    notes.push(t('Geçit genişliği 0 m: bloklar arasında geçit bırakılmadı, yalnız masa ve sıra aralığı var'));
  }

  // çıktı
  const tables = [], modules = [], rowsOut = [], hill = suns ? hillTest(gt, best.rows.flatMap((r) => r.tables), suns) : null, cb = Math.cos(C.beta * D2R), nc = { n: 0, table: 0, hill: 0, side: 0 };
  let clipped = 0, plan = 0;
  best.rows.forEach((r, ri) => {
    const row = { index: ri, v0: r.v0, tables: [], pitch: ri ? r.v0 - best.rows[ri - 1].v0 : null }, side = r.tables.slice(1).map((q, i) => facing(r.tables[i], q));
    r.tables.forEach((q, ti) => {
      const id = tables.length, d = detail(gt, q, C), pl = d.plane, ang = planeAngles(C.beta, d.tau, C.azimuth), nb = [side[ti - 1], side[ti]].filter(Boolean), K = tableChecks({ ...d, nb }, G, env);
      const m = suns ? rowMargin(q, best.rows.slice(0, ri), suns).margin : null, byTable = suns ? m < -PAY : null, critBy = byTable ? 'table' : !suns ? null : hill(q) ? 'hill' : sideShaded(q, r.tables, suns, C) ? 'side' : null;
      if (critBy) { nc.n++; nc[critBy]++; }
      if (q.clipped) clipped++;
      // bu masanın önündeki ilk masa
      let front = null;
      for (let i = ri - 1; i >= 0 && !front; i--) if (best.rows[i].tables.some((A) => A.tu1 > q.u0 && A.tu0 < q.lu1)) front = best.rows[i];
      const tab = {
        id, row: ri, col: ti, u0: q.u0, v0: q.v0, w: q.pw, d: dp, W: q.W, cols: q.cols, lanes: T.nRows, corners: corner(q), modules: [],
        plane: pl, cornersZ: d.cornersZ, tau: d.tau, tilt: ang.tilt, az: ang.az, gu: q.gu, gv: q.gv, gMax: q.gMax, legs: d.legs.map((l, i) => ({ ...l, ok: K.legs[i] })), clear: q.clear, low: q.low, flat: q.flat, nb,
        pitchV: front ? r.v0 - front.v0 : null, crit: suns ? !critBy : null, critBy /* 'table' öndeki masa, 'hill' yakın arazi, 'side' aynı sıradaki yüksek masa */, critMargin: Number.isFinite(m) ? m : null, state: K.state, why: K.why,
      };
      const w = T.along * pl.A[0], md = T.slope * cb;
      for (let j = 0; j < T.nRows; j++) for (let i = 0; i < q.cols; i++) {
        const s0 = i * unit, t0 = j * (T.slope + C.gy), at = (s, y) => { const p = planePoint(pl, s0 + s, t0 + y); return [...F.toWorld(p[0], p[1]), p[2]]; }, o = planePoint(pl, s0, t0), c = planePoint(pl, s0 + T.along / 2, t0 + T.slope / 2), c3 = at(T.along / 2, T.slope / 2);
        const mdl = { id: modules.length, table: id, row: ri, lane: j, col: i, u: c[0], v: c[1], u0: o[0], v0: o[1], w, d: md, corners: [[0, 0], [T.along, 0], [T.along, T.slope], [0, T.slope]].map(([s, y]) => at(s, y).slice(0, 2)), center: [c3[0], c3[1]], s0, t0, W: T.along, D: T.slope, center3: c3 };
        modules.push(mdl); tab.modules.push(mdl.id);
      }
      plan += T.nRows * q.cols * w * md;
      tables.push(tab); row.tables.push(id);
    });
    rowsOut.push(row);
  });
  if (!tables.length && holes.length) notes.push(t('Masa yeri var ama hepsi boş bırakıldı ({n} yer): nedenleri boş bırakılan yerlerde yazılıdır', { n: holes.length }));
  else if (!tables.length) notes.push(t('Sınır içine hiç masa sığmadı — kenar payını, masa boyutunu ya da sıra adımını küçültün'));
  if (noShade) notes.push(noShade);
  if (best.capped) notes.push(t('Sıra adımı üst sınırında ({p} m) gölgesiz masa kalmadı: {n} m boyunca sıra konmadı', { p: fmtNum(C.pitchMax, 2), n: fmtNum(best.capped, 0) }));
  if (clipped) notes.push(t('{n} masada sıra ekseni {v}° sınırında tutuldu; kalan zemin farkını ayaklar alıyor', { n: clipped, v: fmtNum(C.tauMax, 1) }));
  if (!C.cont) notes.push(t('Masalar arası basamak ve kırılma denetimi yapılmadı (kullanıcı kapattı)'));
  const gaps = rowsOut.slice(1).map((r) => r.pitch);
  if (gaps.length) {
    pitch.min = Math.min(...gaps); pitch.max = Math.max(...gaps); pitch.mean = gaps.reduce((s, p) => s + p, 0) / gaps.length;
    pitch.gcrMin = gcrOf(L, pitch.max); pitch.gcrMax = gcrOf(L, pitch.min);
  }
  const nMod = modules.length, areaB = Math.abs(ringArea(boundary)), Pmax = fin(mod.Pmax_W), sizes = new Map(), of = (s) => tables.filter((q) => q.state === s).length;
  for (const q of tables) { const k = `${q.cols}×${q.lanes}`; sizes.set(k, (sizes.get(k) || 0) + 1); }
  const H = { ground: nHole('ground'), shade: nHole('shade'), bad: nHole('bad') }, bad = of(false), unknown = of(null);
  return {
    ok: true, errors, notes, frame: { thetaU: F.thetaU, face: F.face, azimuth: C.azimuth, northDeg: C.northDeg }, pitch, table: T, phase: bestPhase, rows: rowsOut, tables, modules, holes,
    totals: {
      modules: nMod, tables: tables.length, rows: rowsOut.length, tableSizes: Object.fromEntries(sizes), kWp: Pmax > 0 ? (nMod * Pmax) / 1000 : null, boundaryArea: areaB, moduleArea: nMod * +mod.length * +mod.width,
      planCoverage: areaB > 0 ? plan / areaB : null, gcr: null, pitch: null,
    },
    terrain: { state: bad ? false : unknown || H.ground || !tables.length ? null : true, ok: of(true), bad, unknown, holes: H, stats: statsOf(tables, C.azimuth, suns ? nc : null, clipped) },
  };
}

/** [en küçük, en büyük]; boş listede null */
const span = (list) => (list.length ? [list.reduce((m, v) => Math.min(m, v), Infinity), list.reduce((m, v) => Math.max(m, v), -Infinity)] : null);
/** Masaların aralıkları. gu, gv yüzde; az dizinin azimutuna göre en çok sapan iki yön (kuzeye bakan dizide 350 … 10 olabilir) */
function statsOf(tables, azimuth, crit, clipped) {
  const leg = (e) => tables.flatMap((q) => q.legs.filter((l) => l.e === e).map((l) => l.len)), why = {};
  for (const q of tables) for (const w of q.why) { const k = whyKey(w); why[k] = (why[k] || 0) + 1; }
  return {
    tilt: span(tables.map((q) => q.tilt)), az: span(tables.map((q) => ((q.az - azimuth + 540) % 360) - 180))?.map((d) => (((azimuth + d) % 360) + 360) % 360) ?? null,
    tau: span(tables.map((q) => q.tau)), gu: span(tables.map((q) => 100 * q.gu)), gv: span(tables.map((q) => 100 * q.gv)), gMax: tables.length ? Math.max(...span(tables.map((q) => 100 * q.gMax))) : null,
    legF: span(leg('f')), legR: span(leg('r')), clear: span(tables.map((q) => q.clear)), step: span(tables.flatMap((q) => q.nb.map((x) => x.step))), kink: span(tables.flatMap((q) => q.nb.map((x) => x.kink))), crit, clipped, why,
  };
}

// ---------------- kablo ----------------
/**
 * Arazide kablo boyu (assignStrings'in route seçeneği). a: modül; b: modül ('jumper') ya da {u, v} hedef ('home').
 * @param {object} tin dünya koordinatındaki yüzey @returns {(a: object, b: object, kind: 'jumper'|'home') => {len: number, gap: number, pts?: number[][]}}
 *   gap: arazi verisi olmayan plan boyu (len içinde planda sayılır); pts: ana hattın [x, y, z] noktaları, verisi olmayan yerde z NaN
 */
export function terrainRoute(tin, layout) {
  const F = arrayFrame(layout.frame.azimuth, layout.frame.northDeg);
  const foot = (m) => { const p = layout.tables[m.table].plane; return p.z0 + (m.s0 + m.W / 2) * p.A[2]; };
  return (a, b, kind) => {
    // aynı masada: eksen boyunca + şeritler arası, ikisi de masa düzlemindeki gerçek uzunluk (düzlemde birbirine diktirler; şeritlerin plandaki yana kayması eğik boyun içindedir)
    if (kind === 'jumper' && a.table === b.table) return { len: Math.abs(a.s0 - b.s0) + slopeRun(layout, a, b), gap: 0 };
    if (kind === 'jumper') { const dv = Math.abs(a.v - b.v); return { len: Math.hypot(Math.abs(a.u - b.u) + dv, foot(a) - foot(b)) + slopeRun(layout, a, b) - dv, gap: 0 }; }
    const d = drape(tin, [F.toWorld(a.u, a.v), F.toWorld(b.u, a.v), F.toWorld(b.u, b.v)]);
    return { len: d.len, gap: d.gap, pts: d.pts };
  };
}

// ---------------- özet ----------------
/**
 * Kayda yazılan arazi özeti (L.last.terrain): rapor ve metraj yalnız buradan yazar. Sayılar sonludur ya da null'dur.
 * @param {object} layout layoutTerrain sonucu @param {object} tin yüzey
 * @param {{name?, key?, kinds?, zErr?, G?, volume?, stats?}} extra G: L.terrain; stats: hazır tinStats sonucu; volume: iki yüzey arası hacim
 * @returns {object} gu, gv yüzde; legSum dikmelerin toplam boyu [m] (çakma girilmişse dahil); hint {n, max, cut, fill}: cut, fill [m³], alan girilmemişse null
 */
export function terrainSummary(layout, tin, extra = {}) {
  const G = extra.G || {}, g = limitsOf(G, extra), S = extra.stats || tinStats(tin), R = layout.terrain || {}, st = R.stats || {}, lens = layout.tables.flatMap((q) => q.legs.map((l) => l.len));
  const r = (v) => (Number.isFinite(v) ? +v.toFixed(4) : null), rr = (a) => (a ? a.map(r) : null), sum = (a) => a.reduce((s, v) => s + v, 0);
  const H = layout.tables.map((q) => gradeHint(q, G)).filter(Boolean), dep = H.flatMap((h) => [...h.cut, ...h.fill]), P = layout.pitch;
  const limits = {};
  for (const k of ['tauMax', 'guMax', 'gvMax', 'cMin', 'footF', 'footR', 'legMin', 'legMax', 'pitchMax', 'cont', 'stepMax', 'kinkMax', 'skipBad', 'legClass', 'drive', 'pad', 'compact']) limits[k] = g[k];
  return {
    name: extra.name ?? null, key: extra.key ?? null, src: { n: S.n, m: S.m, kinds: extra.kinds ?? null }, zErr: g.zErr, zMin: r(S.zMin), zMax: r(S.zMax),
    state: R.state ?? null, ok: R.ok ?? 0, bad: R.bad ?? 0, unknown: R.unknown ?? 0, why: { ...st.why }, holes: { ground: 0, shade: 0, bad: 0, ...R.holes },
    pitch: { min: r(P.min), mean: r(P.mean), max: r(P.max) }, gcr: P.gcrMin == null ? null : [r(P.gcrMin), r(P.gcrMax)], tilt: rr(st.tilt), az: rr(st.az), gu: rr(st.gu), gv: rr(st.gv), legF: rr(st.legF), legR: rr(st.legR), step: rr(st.step), kink: rr(st.kink),
    legs: legClasses(lens, g.legClass, g.drive), legN: lens.length, legSum: r(sum(lens) + lens.length * (g.drive ?? 0)), crit: st.crit ? { ...st.crit } : null, clipped: st.clipped ?? 0, follow: g.follow,
    hint: H.length ? { n: H.length, max: r(dep.reduce((m, v) => Math.max(m, v), 0)), cut: g.pad > 0 ? r(g.pad * sum(H.map((h) => h.cutSum))) : null, fill: g.pad > 0 ? r(g.pad * sum(H.map((h) => h.fillSum))) : null } : null,
    volume: extra.volume ?? null, limits,
  };
}
