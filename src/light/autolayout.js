// Otomatik genel armatür yerleşimi (ARMYERLES) — saf mantık, DOM yok. Arayüz: src/ext/lightauto.js
// Belge: docs/features/lightauto.md · Testler: tests/lightauto*.test.js
//
// Hesap çekirdekleri YENİDEN YAZILMAZ, çağrılır:
//   - lümen yöntemi ve ızgara: src/lighting.js lumenCalc / gridLayout (src/light/room.js lumenFromRoom üzerinden)
//       N = Ēm · A / (Φ · UF · MF)                      (CIE 40 / CIE 52 lümen yöntemi tanımı)
//   - UF yaklaşığı: src/light/room.js utilisationFactor (akı paylaşımı + eşdeğer kutuda karşılıklı yansıma)
//   - doğrudan bileşen: src/light/illum.js (3B nokta / alan kaynak, I(C, γ))
//   - çalışma düzlemi ızgarası: src/light/calcsurf.js (EN 12464-1:2021 ızgara kuralı ve kenar bandı, madde 5 / Ek)
//
// Bu modülün eklediği yalnız şunlardır:
//   1) SHR sınırı: armatür aralığı s ≤ SHR_max · hm (hm = H − wp − sarkma). Kenar payı yarım aralıktır: n armatürlü
//      sırada aralık s = L / n, ilk ve son armatür kenara s/2 uzaklıkta (gridLayout ile aynı yerleşim kuralı).
//      SHR_max ÜRETİCİ DEĞERİDİR (armatürün ışık dağılımına bağlı); varsayılan 1,5 PROJE KABULÜDÜR.
//   2) Doğrulama: çalışma düzlemi ızgarasında E(p) = E_doğrudan(p) + E_dolaylı. E_dolaylı, UF yaklaşığının eşdeğer kutu
//      karşılıklı yansıma çözümünden gelen çalışma düzlemi dolaylı aydınlık düzeyidir (düzgün kabul edilir).
//      Em = ortalama, U0 = Emin / Em (EN 12464-1:2021 madde 4.3 tanımı). Ölçüt: Em ≥ Ē_hedef ve U0 ≥ U0_min.
//   3) Düzeltme: ölçüt sağlanmazsa bir sıra ya da bir sütun eklenir (her adımda ikisinden uygun olan, en az armatürle);
//      ölçüt ilk denemede sağlanıyorsa bir sıra / sütun eksiltmesi denenir (SHR ve ölçüt korunuyorsa kabul edilir).
// Bağıntılar VoltCAD'in kendi ifadesidir; standart metni ve tabloları kopyalanmamıştır.

import { gridLayout } from '../lighting.js';
import { lumenFromRoom, utilisationFactor, calcSurfaces, pointInRing, signedArea, ringCentroid } from './room.js';
import { prepareScene, lampSets } from './illum.js';
import { evalSurface } from './calcsurf.js';
import { decimalSep, t, fmtNum } from '../i18n.js';

const D2R = Math.PI / 180;
export const SAMPLE_LABEL = t('Kurgusal örnek — gerçek ürün verisi değildir');

/** Varsayılanlar — PROJE KABULÜDÜR (standart değeri değildir; SHR_max üreticiden alınmalıdır) */
export const AUTO_DEFAULTS = Object.freeze({
  E: 500, U0min: 0.6, MF: 0.8, shrMax: 1.5, maxIter: 8, indirect: true, reduce: true, maxLum: 2000,
});

const num = (v, d) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);

/**
 * Kurgusal örnek genel armatür (Lambert dağılımı I(γ) = Φ/π · cos γ, γ < 90°; mutlak fotometri). Gerçek ürün değildir:
 * fotometri dosyası yüklenmemiş projelerde ön tasarım içindir; raporda "örnek" olarak işaretlenir.
 * @param {number} flux armatür akısı [lm] @param {string} id
 */
export function sampleGeneralType(flux = 4000, id = 'GENEL-ORNEK', { P = 36, emitL = 0.6, emitW = 0.6 } = {}) {
  const F = num(flux, 0) > 0 ? +flux : 4000;
  const g = Array.from({ length: 181 }, (_, i) => i);
  const v = g.map((x) => (x < 90 ? (F / Math.PI) * Math.cos(x * D2R) : 0));
  const ph = { format: 'ÖRNEK', sym: 'rot', planes: [{ a: 0, v }], pa: [0], gAngles: g, absolute: true, Imax: F / Math.PI, info: { lumName: SAMPLE_LABEL, sets: [{ flux: F, watt: P }] }, warnings: [], tilt: null };
  return { id, name: `${SAMPLE_LABEL} (${Math.round(F)} lm, Lambert)`, file: t('(örnek)'), ph, fluxScale: 1, lampSet: 0, sample: true, emitL, emitW, P, _fluxDist: F };
}

/** Sınır kutusu [x0, y0, x1, y1] (düz dizi halka) */
export function bbox(ring) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); y0 = Math.min(y0, ring[i + 1]); y1 = Math.max(y1, ring[i + 1]); }
  return [x0, y0, x1, y1];
}

/**
 * nx × ny ızgara, yarım aralık kenar payı (gridLayout'un yerleşim kuralı): x_i = x0 + (i + ½)·L/nx. Halka dışındaki noktalar atılır.
 * @returns {{points:number[][], nx, ny, sx, sy}}
 */
export function gridPoints(ring, [x0, y0, x1, y1], nx, ny) {
  const sx = (x1 - x0) / nx, sy = (y1 - y0) / ny, points = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const x = x0 + sx * (i + 0.5), y = y0 + sy * (j + 0.5);
    if (pointInRing(ring, x, y)) points.push([x, y]);
  }
  return { points, nx, ny, sx, sy };
}

/** SHR denetimi için en az sıra / sütun sayıları: n ≥ ⌈L / (SHR_max · hm)⌉ */
export function shrMinCounts(L, W, hm, shrMax) {
  const smax = shrMax * hm;
  if (!(smax > 0)) return { nx: 1, ny: 1, smax: Infinity };
  return { nx: Math.max(1, Math.ceil(L / smax - 1e-9)), ny: Math.max(1, Math.ceil(W / smax - 1e-9)), smax };
}

/**
 * En az N armatürlü ızgara (lighting.js gridLayout) + SHR sınırı: aralık SHR_max·hm'yi aşarsa sıra / sütun eklenir.
 * @returns {{points, nx, ny, sx, sy, shr, shrLimited:boolean}}
 */
export function shrGrid(ring, N, { hm, shrMax = AUTO_DEFAULTS.shrMax } = {}) {
  const B = bbox(ring);
  const L = B[2] - B[0], W = B[3] - B[1];
  if (!(L > 0 && W > 0)) throw new Error(t('Oda sınırı geçersiz (sıfır boyut)'));
  const g = gridLayout(ring, B, Math.max(1, N | 0));
  const m = shrMinCounts(L, W, hm, shrMax);
  let nx = Math.max(g.nx || 1, m.nx), ny = Math.max(g.ny || 1, m.ny);
  const limited = nx !== g.nx || ny !== g.ny;
  let G = limited ? gridPoints(ring, B, nx, ny) : g;
  // dikdörtgen olmayan odada süzme sonrası N'nin altına düşülmesin
  for (let k = 0; k < 64 && G.points.length < N; k++) {
    if (G.sx >= G.sy) nx++; else ny++;
    G = gridPoints(ring, B, nx, ny);
  }
  return { ...G, shr: hm > 0 ? Math.max(G.sx, G.sy) / hm : Infinity, shrLimited: limited };
}

/** Odanın armatür düzlemi kotu [m] (mutlak): zF + H − sarkma */
export const mountZ = (room) => room.zF + room.H - (room.susp || 0);
/** hm = H − wp − sarkma */
export const hmOf = (room) => room.H - room.wp - (room.susp || 0);

/** Noktalar → illum.js örnekleri */
export function instancesAt(points, type, z, { rotZ = 0 } = {}) {
  return points.map(([x, y]) => ({ x, y, z, rotZ, tilt: 0, roll: 0, s: 1, typeId: type.id, type }));
}

/** Tipin lamba akısı [lm] (lümen yöntemi Φ'si): mutlak fotometride armatür akısı, göreli fotometride lamba seti × ölçek */
export function typeLampFlux(type, room) {
  const sc = prepareScene(instancesAt([ringCentroid(room.ring)], type, mountZ(room)), [type], { MF: 1 });
  try { return utilisationFactor(room, sc).lampFlux; } catch {
    const f0 = lampSets(type.ph)[0]?.flux;
    return f0 > 0 ? f0 * (type.fluxScale ?? 1) : 0;
  }
}

/**
 * Yerleşimin doğrudan hesapla doğrulanması (çalışma düzlemi; EN 12464-1 ızgarası ve kenar bandı, calcsurf.js).
 * @returns {{Em, Emin, Emax, U0, g2, Edir, Eind, n, nPts, UF}}
 */
export function verifyLayout(room, type, points, { MF = AUTO_DEFAULTS.MF, indirect = true, extra = [] } = {}) {
  if (!points.length) return { Em: 0, Emin: 0, Emax: 0, U0: 0, g2: 0, Edir: 0, Eind: 0, n: 0, nPts: 0, UF: null };
  const scene = prepareScene([...instancesAt(points, type, mountZ(room)), ...extra], [type], { MF });
  const [wp] = calcSurfaces(room, { workplane: true, ceiling: false, wallSurfaces: false });
  const r = evalSurface(wp, scene);
  let Eind = 0, UF = null;
  if (indirect) {
    try { const u = utilisationFactor(room, scene); Eind = Math.max(0, u.Eind?.[0] || 0); UF = u.UF; } catch { Eind = 0; }
  }
  let mn = Infinity, mx = -Infinity, s = 0;
  for (const v of r.values) { const E = v + Eind; s += E; if (E < mn) mn = E; if (E > mx) mx = E; }
  const n = r.values.length;
  const Em = s / n;
  return { Em, Emin: mn, Emax: mx, U0: Em > 0 ? mn / Em : 0, g2: mx > 0 ? mn / mx : 0, Edir: r.stats.Em, Eind, n: points.length, nPts: n, UF, band: r.grid.band, p: r.grid.p };
}

const passes = (v, E, U0min) => v.Em >= E * (1 - 1e-9) && v.U0 >= U0min - 1e-9;

/**
 * ARMYERLES çekirdeği: lümen yöntemi → SHR sınırlı ızgara → doğrudan hesapla doğrulama → ±1 sıra / sütun.
 * @param {object} room src/light/room.js buildRoom çıktısı (metre)
 * @param {{type, E?, U0min?, MF?, UF?, phi?, P?, shrMax?, maxIter?, indirect?, reduce?}} o
 *   type: illum.js LuminaireType; UF verilmezse room.js utilisationFactor yaklaşığı (yerleşime göre yinelemeli);
 *   phi: lümen yöntemindeki armatür başına lamba akısı (verilmezse tipten)
 * @returns {{points, nx, ny, sx, sy, shr, n, lumen, UF, ufSrc, phi, verify, ok, steps, warnings, hm, z}}
 */
export function autoLayout(room, o = {}) {
  const type = o.type;
  if (!type?.ph) throw new Error(t('Armatür tipi (fotometri) gerekli'));
  const E = num(o.E, AUTO_DEFAULTS.E), U0min = num(o.U0min, AUTO_DEFAULTS.U0min), MF = num(o.MF, room.MF ?? AUTO_DEFAULTS.MF);
  const shrMax = num(o.shrMax, AUTO_DEFAULTS.shrMax), maxIter = Math.max(0, Math.round(num(o.maxIter, AUTO_DEFAULTS.maxIter)));
  const indirect = o.indirect !== false, maxLum = num(o.maxLum, AUTO_DEFAULTS.maxLum);
  if (!(E > 0)) throw new Error(t('Hedef Ē > 0 olmalı'));
  if (!(MF > 0 && MF <= 1)) throw new Error(t('Bakım faktörü 0 < MF ≤ 1 olmalı'));
  if (!(shrMax > 0)) throw new Error(t('SHR_max > 0 olmalı'));
  const hm = hmOf(room);
  if (!(hm > 0)) throw new Error(t('Armatür düzlemi çalışma düzleminin üstünde olmalı (hm = H − wp − sarkma > 0)'));
  const A = Math.abs(signedArea(room.ring));
  const warnings = [];
  const phi = num(o.phi, 0) > 0 ? +o.phi : typeLampFlux(type, room);
  if (!(phi > 0)) throw new Error(t('Armatür akısı sıfır'));
  const B = bbox(room.ring), L = B[2] - B[0], W = B[3] - B[1];
  const z = mountZ(room);
  // UF: verilmişse sabit; değilse yerleşime göre yinelemeli yaklaşık (room.js utilisationFactor)
  const ufUser = num(o.UF, 0) > 0;
  let UF = ufUser ? +o.UF : null;
  const ufSrc = UF ? t('kullanıcı') : t('yaklaşık (room.js utilisationFactor)');
  let lumen = null, grid = null;
  const layoutFor = (uf) => {
    if (!(uf > 0)) throw new Error(t('UF sıfır: armatür ışığı çalışma düzlemine ulaşmıyor'));
    lumen = lumenFromRoom(room, { E, phi, P: num(o.P, type.P || 0), UF: uf, MF });
    if (lumen.errors.length) throw new Error(lumen.errors.join('; '));
    if (lumen.N > maxLum) throw new Error(t('Gereken armatür sayısı {N} > {maxLum} — armatür akısını ya da UF\'yi denetleyin', { N: lumen.N, maxLum }));
    grid = shrGrid(room.ring, lumen.N, { hm, shrMax });
  };
  if (UF) layoutFor(UF);
  else {
    const sc1 = prepareScene(instancesAt([ringCentroid(room.ring)], type, z), [type], { MF: 1 });
    UF = utilisationFactor(room, sc1).UF;
    for (let it = 0; it < 4; it++) {
      layoutFor(UF);
      const sc = prepareScene(instancesAt(grid.points, type, z), [type], { MF: 1 });
      const u = utilisationFactor(room, sc).UF;
      const same = Math.abs(u - UF) < 1e-3;
      UF = u;
      if (same) break;
    }
    layoutFor(UF);
  }
  if (!(UF > 0)) throw new Error(t('UF sıfır: armatür ışığı çalışma düzlemine ulaşmıyor'));
  const smax = shrMax * hm;
  const okShr = (nx, ny) => L / nx <= smax * (1 + 1e-9) && W / ny <= smax * (1 + 1e-9);
  const cache = new Map();
  const evalAt = (nx, ny) => {
    const key = `${nx}x${ny}`;
    if (cache.has(key)) return cache.get(key);
    const G = gridPoints(room.ring, B, nx, ny);
    const v = verifyLayout(room, type, G.points, { MF, indirect });
    const r = { ...G, verify: v, ok: passes(v, E, U0min), shrOk: okShr(nx, ny) };
    cache.set(key, r);
    return r;
  };
  let cur = evalAt(grid.nx, grid.ny);
  const steps = [{ nx: cur.nx, ny: cur.ny, n: cur.points.length, Em: cur.verify.Em, U0: cur.verify.U0, ok: cur.ok, why: t('lümen yöntemi + SHR') }];
  const firstOk = cur.ok;
  for (let it = 0; it < maxIter && !cur.ok; it++) {
    const cands = [evalAt(cur.nx + 1, cur.ny), evalAt(cur.nx, cur.ny + 1)].filter((c) => c.points.length <= maxLum);
    if (!cands.length) break;
    // önce ölçütü sağlayan en az armatürlü aday; yoksa ölçüte en çok yaklaşan (Em/E ve U0/U0min'in küçüğü)
    const score = (c) => Math.min(c.verify.Em / E, U0min > 0 ? c.verify.U0 / U0min : Infinity);
    const okC = cands.filter((c) => c.ok).sort((a, b) => a.points.length - b.points.length || score(b) - score(a));
    const next = okC[0] || cands.sort((a, b) => score(b) - score(a) || a.points.length - b.points.length)[0];
    cur = next;
    steps.push({ nx: cur.nx, ny: cur.ny, n: cur.points.length, Em: cur.verify.Em, U0: cur.verify.U0, ok: cur.ok, why: `+1 ${cur.nx > steps[steps.length - 1].nx ? t('sütun (x)') : t('sıra (y)')}` });
  }
  if (firstOk && o.reduce !== false && AUTO_DEFAULTS.reduce) {
    const cands = [cur.nx > 1 ? evalAt(cur.nx - 1, cur.ny) : null, cur.ny > 1 ? evalAt(cur.nx, cur.ny - 1) : null]
      .filter((c) => c && c.ok && c.shrOk && c.points.length && c.points.length < cur.points.length)
      .sort((a, b) => a.points.length - b.points.length);
    if (cands[0]) {
      const prev = cur;
      cur = cands[0];
      steps.push({ nx: cur.nx, ny: cur.ny, n: cur.points.length, Em: cur.verify.Em, U0: cur.verify.U0, ok: cur.ok, why: `−1 ${cur.nx < prev.nx ? t('sütun (x)') : t('sıra (y)')}` });
    }
  }
  if (!cur.ok) warnings.push(t('Ölçüt {maxIter} düzeltme adımında sağlanamadı (Em {Em} lx, U0 {U0}) — armatür tipini, SHR_max\'ı ya da hedefi gözden geçirin', { maxIter, Em: cur.verify.Em.toFixed(0), U0: fmtNum(cur.verify.U0, 2) }));
  if (!cur.shrOk) warnings.push(t('Aralık SHR_max·hm = {smax} m\'yi aşıyor', { smax: fmtNum(smax, 2) }));
  if (type.sample) warnings.push(t('{SAMPLE_LABEL}: gerçek fotometri (FOTOMETRİ) yükleyin', { SAMPLE_LABEL }));
  if (UF && !ufUser) warnings.push(t('UF eşdeğer kutu yaklaşığıdır; üretici UF tablosu ya da radyozite önceliklidir'));
  const P = num(o.P, type.P || 0);
  return {
    points: cur.points, nx: cur.nx, ny: cur.ny, sx: cur.sx, sy: cur.sy, shr: Math.max(cur.sx, cur.sy) / hm, shrMax, n: cur.points.length,
    lumen, UF, ufSrc, phi, MF, E, U0min, A, hm, z, verify: cur.verify, ok: cur.ok, steps, warnings,
    Ptot: P * cur.points.length, LPD: A > 0 ? (P * cur.points.length) / A : 0, typeId: type.id, sample: !!type.sample,
  };
}

/** Komut satırı / rapor özeti */
export function layoutSummary(r, fmt = (v, d = 2) => (+v).toFixed(d).replace('.', decimalSep())) {
  if (!r) return '';
  const v = r.verify;
  return t('{n} armatür ({nx}×{ny}, aralık {sx}×{sy} m, SHR {shr} ≤ {shrMax}) · UF {UF} · Em {Em} lx (hedef {E}) {EmOk} · U0 {U0} (≥ {U0min}) {U0Ok}', {
    n: r.n, nx: r.nx, ny: r.ny, sx: fmt(r.sx), sy: fmt(r.sy), shr: fmt(r.shr), shrMax: fmt(r.shrMax), UF: fmt(r.UF, 3),
    Em: fmt(v.Em, 0), E: fmt(r.E, 0), EmOk: v.Em >= r.E - 1e-9 ? '✓' : '✗', U0: fmt(v.U0), U0min: fmt(r.U0min), U0Ok: v.U0 >= r.U0min - 1e-9 ? '✓' : '✗',
  });
}
