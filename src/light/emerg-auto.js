// Otomatik acil (güvenlik) aydınlatması yerleşimi (ACILYERLES) — saf mantık, DOM yok. Arayüz: src/ext/lightauto.js
// Belge: docs/features/lightauto.md · Testler: tests/lightauto*.test.js
//
// Denetim çekirdeği YENİDEN YAZILMAZ: src/light/emergency.js (EN 1838 kaçış yolu evalRoute, anti-panik antiPanic, vurgu
// noktası emphasisCheck, bulgular toFindings) ve src/light/illum.js (doğrudan bileşen; yansıma 0) çağrılır.
//
// Açgözlü yerleştirme (VoltCAD'in kendi yordamı; EN 1838 bir yerleşim yöntemi tanımlamaz):
//   1) Zorunlu noktalar (EN 1838:2013 madde 4.1 vurgu noktaları): çıkış kapıları, yön değişimleri (kaçış yolunun iç
//      köşelerinde dönüş açısı ≥ açı eşiği), koridor kesişimleri, merdiven / kot farkı, yangın söndürme ekipmanı, ilk yardım,
//      alarm butonu. Her noktaya yatayda ≤ mesafe_max_m (2 m) uzaklıkta armatür yoksa bir armatür konur: nokta kaçış yolu
//      merkez hattına yakınsa (≤ mesafe_max_m) merkez hattındaki izdüşümüne, değilse noktanın kendisine.
//   2) Aralık tablosu: düz bir kaçış yolunda (aynı genişlik, aynı montaj yüksekliği, aynı tip) armatürler arası en büyük
//      aralık S ve yol ucundan ilk armatüre en büyük uzaklık Se ikili aramayla bulunur; ölçüt evalRoute'un tüm denetimleri
//      (merkez hattında Emin, orta bantta Emin, Emax/Emin — madde 4.2).
//   3) Aralık doldurma: her kaçış yolunda mevcut + konmuş armatürlerin merkez hattı izdüşümleri sıralanır; S'den büyük
//      boşluklar eşit bölünür, uçlarda Se aşılıyorsa armatür eklenir. Anti-panik alanlarında kare ızgara (aralık ikili
//      aramayla, madde 4.3 ölçütü) yarım aralık kenar payıyla kurulur.
//   4) Doğrulama döngüsü: tüm denetimler emergency.js ile yeniden yapılır; hata / uyarı bulgusu kaldıkça başarısız
//      denetimin en kötü noktasına (kaçış yolunda merkez hattı izdüşümü, diğerlerinde noktanın kendisi) armatür eklenir.
//      Bulgu kalmayınca (ya da yineleme sınırında) durur.
// Bağıntılar ve kabuller VoltCAD'in kendi ifadesidir; standart metni ve tabloları kopyalanmamıştır.

import { prepareScene } from './illum.js';
import {
  DEFAULT_RULES, evalRoute, antiPanic, emphasisCheck, toFindings, toPts, polylineLength, segDist, ringEdgeDist, autoSpacing,
} from './emergency.js';
import { birlesik } from '../karar.js';
import { insideRing } from '../photometry.js';
import { decimalSep, N_, t, tOut } from '../i18n.js';

export const AUTO_EM_DEFAULTS = Object.freeze({
  h: 2.8, MF: 0.8, step: 0.5, turnDeg: 30, maxIter: 80, sMin: 0.5, sMax: 60, ends: false, maxLum: 2000,
});
/** Zorunlu nokta türlerinin etiketi (emergency.js EMPHASIS_KINDS ile aynı anahtarlar) + yerleşim gerekçeleri.
 *  Türkçe ileti kimlikleri (N_): çizime yazılan etikette tOut(), arayüzde t() ile çevrilir. */
export const REASONS = {
  cikis: N_('Çıkış kapısı'), merdiven: N_('Merdiven'), kot: N_('Kot farkı'), yon: N_('Yön değişimi'), kesisim: N_('Koridor kesişimi'), son_cikis: N_('Son çıkış'),
  yangin: N_('Yangın söndürme ekipmanı'), ilkyardim: N_('İlk yardım noktası'), alarm: N_('Yangın alarm butonu'), isaret: N_('Güvenlik işareti'),
  aralik: N_('Aralık (S)'), uc: N_('Yol ucu (Se)'), alan: N_('Anti-panik ızgarası'), duzeltme: N_('Doğrulama düzeltmesi'),
};
/** Doğrulama düzeltmesinde nokta doluysa denenecek ofset yarıçapları [m] */
const OFFSET_RADII = [0.5, 1];
const num = (v, d) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);

// ------------------------------------------------------------------ merkez hattı geometrisi

/** Polyline çerçevesi: köşeler ve kümülatif uzunluklar */
export function routeFrame(pts) {
  const P = toPts(pts);
  if (P.length < 2) throw new Error(t('Kaçış yolu en az iki noktalı merkez hattı olmalı'));
  const cum = [0];
  for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  return { P, cum, L: cum[cum.length - 1] };
}
/** Yay uzunluğu s'deki nokta */
export function pointAt(F, s) {
  const { P, cum, L } = F;
  const t = Math.max(0, Math.min(L, s));
  let i = 1;
  while (i < P.length - 1 && cum[i] < t) i++;
  const sl = cum[i] - cum[i - 1];
  const u = sl > 0 ? (t - cum[i - 1]) / sl : 0;
  return [P[i - 1][0] + (P[i][0] - P[i - 1][0]) * u, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * u];
}
/** Noktanın merkez hattına izdüşümü: {s, d, x, y} */
export function project(F, x, y) {
  const { P, cum } = F;
  let best = { s: 0, d: Infinity, x: P[0][0], y: P[0][1] };
  for (let i = 1; i < P.length; i++) {
    const [ax, ay] = P[i - 1], [bx, by] = P[i];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0;
    const px = ax + dx * t, py = ay + dy * t;
    const d = Math.hypot(x - px, y - py);
    if (d < best.d) best = { s: cum[i - 1] + Math.sqrt(L2) * t, d, x: px, y: py };
  }
  return best;
}
/** Yön değişimi köşeleri: dönüş açısı ≥ turnDeg olan iç köşeler → [{x, y, s, angle}] */
export function directionChanges(pts, turnDeg = AUTO_EM_DEFAULTS.turnDeg) {
  const F = routeFrame(pts);
  const out = [];
  for (let i = 1; i < F.P.length - 1; i++) {
    const [ax, ay] = F.P[i - 1], [bx, by] = F.P[i], [cx, cy] = F.P[i + 1];
    const a1 = Math.atan2(by - ay, bx - ax), a2 = Math.atan2(cy - by, cx - bx);
    let d = Math.abs(a2 - a1) * (180 / Math.PI);
    if (d > 180) d = 360 - d;
    if (d >= turnDeg - 1e-9) out.push({ x: bx, y: by, s: F.cum[i], angle: d });
  }
  return out;
}

// ------------------------------------------------------------------ aralık tablosu

/** Monoton ölçütte en büyük değer (ikili arama): ok(lo) doğru varsayılır; ok(hi) doğruysa hi döner */
function maxTrue(ok, lo, hi, iters = 28) {
  if (ok(hi)) return hi;
  for (let k = 0; k < iters; k++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
  return lo;
}
const lumAt = (type, x, y, z) => ({ x, y, z, rotZ: 0, tilt: 0, roll: 0, s: 1, typeId: type.id, type });

/**
 * Düz kaçış yolunda en büyük armatür aralığı S ve yol ucundan ilk armatüre en büyük uzaklık Se [m].
 * type: acil işletme tipi (akı ölçeğine k_acil uygulanmış — emergency.js emergencyTypes). h: montaj yüksekliği (zeminden).
 * @returns {{S:number|null, Se:number|null, h, width, weak:boolean}} weak: en küçük aralıkta bile ölçüt sağlanmıyor
 */
export function spacingTable(type, { h = AUTO_EM_DEFAULTS.h, width = 1, MF = AUTO_EM_DEFAULTS.MF, rules = DEFAULT_RULES, step = AUTO_EM_DEFAULTS.step, sMin = AUTO_EM_DEFAULTS.sMin, sMax = AUTO_EM_DEFAULTS.sMax } = {}) {
  const z = +h;
  if (!(z > 0)) throw new Error(t('Montaj yüksekliği > 0 olmalı'));
  const routeOk = (L, xs) => {
    const sc = prepareScene(xs.map((x) => lumAt(type, x, 0, z)), [type], { MF });
    return evalRoute(sc, { pts: [[0, 0], [L, 0]], width }, { step: Math.min(step, L / 8), rules }).ok;
  };
  // ara aralık: 0, S, 2S, 3S, 4S (iki uçta da armatür; ortadaki açıklıklar belirleyici)
  const okS = (S) => routeOk(4 * S, [0, S, 2 * S, 3 * S, 4 * S]);
  if (!okS(sMin)) return { S: null, Se: null, h: z, width, weak: true };
  const S = maxTrue(okS, sMin, sMax);
  // uç: yalnız uç parçası [0, Se] denetlenir; armatürler Se, Se + S, Se + 2S'de (yol içerisi ara aralık ölçütünde)
  const okE = (Se) => Se < 0.05 || routeOk(Se, [Se, Se + S, Se + 2 * S]);
  const Se = maxTrue(okE, 0, S / 2);
  return { S, Se, h: z, width, weak: false };
}

/**
 * Anti-panik alanı için kare ızgara aralığı Sa [m] (madde 4.3 ölçütü: çekirdekte Emin, Emax/Emin). 3 × 3 armatürün ortadaki
 * hücresinde hesaplanır (en kötü nokta hücre merkezidir, en parlak nokta armatür altıdır).
 */
export function areaSpacing(type, { h = AUTO_EM_DEFAULTS.h, MF = AUTO_EM_DEFAULTS.MF, rules = DEFAULT_RULES, sMin = AUTO_EM_DEFAULTS.sMin, sMax = AUTO_EM_DEFAULTS.sMax } = {}) {
  const A = rules.antipanik;
  const z = +h;
  const ok = (S) => {
    const lums = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) lums.push(lumAt(type, i * S, j * S, z));
    const sc = prepareScene(lums, [type], { MF });
    const ring = [0, 0, S, 0, S, S, 0, S];
    const r = antiPanic(sc, { ring }, { spacing: S / 6, rules: { ...rules, antipanik: { ...A, kenar_bandi_m: 0 } } });
    return r.ok;
  };
  if (!ok(sMin)) return { S: null, weak: true };
  return { S: maxTrue(ok, sMin, sMax), weak: false };
}

// ------------------------------------------------------------------ yerleştirme

/**
 * ACILYERLES çekirdeği.
 * @param {object} o
 * @param {{pts:number[][], width:number, z?:number, label?:string, uid?}[]} o.routes  kaçış yolu merkez hatları [m]
 * @param {{x,y,z?,kind,az?,label?,uid?}[]} [o.points]  vurgu noktaları (çıkış, yön değişimi, yangın ekipmanı …)
 * @param {{ring:number[], z?:number, label?:string, uid?}[]} [o.areas]  anti-panik alanları
 * @param {object} o.type   acil işletme tipi (emergency.js emergencyTypes çıktısı)
 * @param {number} [o.h]    montaj yüksekliği (zeminden) [m]
 * @param {object[]} [o.existing] mevcut acil armatür örnekleri (illum.js; type alanlı) — hesaba katılır, taşınmaz
 * @returns {{placed: {x,y,z,reason,label}[], spacing, results, findings, ok, iterations, log, weak}}
 */
export function placeEmergency(o = {}) {
  const type = o.type;
  if (!type?.ph) throw new Error(t('Acil armatür tipi (fotometri) gerekli'));
  const rules = o.rules || DEFAULT_RULES;
  const h = num(o.h, AUTO_EM_DEFAULTS.h), MF = num(o.MF, AUTO_EM_DEFAULTS.MF), step = num(o.step, AUTO_EM_DEFAULTS.step);
  const turnDeg = num(o.turnDeg, AUTO_EM_DEFAULTS.turnDeg), maxIter = Math.max(0, Math.round(num(o.maxIter, AUTO_EM_DEFAULTS.maxIter)));
  const maxLum = num(o.maxLum, AUTO_EM_DEFAULTS.maxLum);
  if (!(h > 0)) throw new Error(t('Montaj yüksekliği > 0 olmalı'));
  const dMax = +rules.vurgu?.mesafe_max_m || 2;
  const kinds = new Set(rules.vurgu?.noktalar || Object.keys(REASONS));
  const routes = (o.routes || []).filter((r) => r && toPts(r.pts).length >= 2 && +r.width > 0).map((r) => ({ ...r, F: routeFrame(r.pts), z0: +r.z || 0 }));
  const areas = (o.areas || []).filter((a) => Array.isArray(a?.ring) && a.ring.length >= 6).map((a) => ({ ...a, z0: +a.z || 0 }));
  const existing = (o.existing || []).filter((L) => L?.type?.ph);
  const placed = [];
  const log = [];
  const zOf = (z0) => z0 + h;
  const allXY = () => [...existing.map((L) => [L.x, L.y]), ...placed.map((p) => [p.x, p.y])];
  const near = (x, y, d) => allXY().some(([a, b]) => Math.hypot(a - x, b - y) <= d + 1e-9);
  const add = (x, y, z0, reason, label = '') => {
    if (placed.length + existing.length >= maxLum) throw new Error(t('Acil armatür sayısı sınırı ({maxLum}) aşıldı', { maxLum }));
    placed.push({ x, y, z: zOf(z0), reason, label: label || (REASONS[reason] ? tOut(REASONS[reason]) : reason) });
  };
  const nearestRoute = (x, y) => {
    let best = null;
    for (const r of routes) { const p = project(r.F, x, y); if (!best || p.d < best.p.d) best = { r, p }; }
    return best;
  };

  // 1) zorunlu noktalar: vurgu noktaları + kaçış yolu yön değişimleri (+ isteğe bağlı yol uçları)
  const mand = [];
  for (const p of o.points || []) if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && kinds.has(p.kind)) mand.push({ ...p, auto: false });
  for (const r of routes) {
    for (const c of directionChanges(r.pts, turnDeg)) mand.push({ x: c.x, y: c.y, z: r.z0, kind: 'yon', label: r.label ? tOut('{label}: yön değişimi {angle}°', { label: r.label, angle: Math.round(c.angle) }) : tOut('yön değişimi {angle}°', { angle: Math.round(c.angle) }), auto: true });
    if (o.ends) for (const s of [0, r.F.L]) { const [x, y] = pointAt(r.F, s); mand.push({ x, y, z: r.z0, kind: 'cikis', label: r.label ? tOut('{label}: yol ucu', { label: r.label }) : tOut('yol ucu'), auto: true }); }
  }
  const autoPoints = mand.filter((m) => m.auto).map(({ auto, ...p }) => p);
  for (const m of mand) {
    if (near(m.x, m.y, dMax)) continue;
    const nr = nearestRoute(m.x, m.y);
    if (nr && nr.p.d <= dMax) add(nr.p.x, nr.p.y, nr.r.z0, m.kind, m.label);
    else add(m.x, m.y, +m.z || 0, m.kind, m.label);
  }

  // 2) aralık tablosu (yol genişliğine göre) + 3) aralık doldurma
  // Aralık, acil akı bilinmeden belirlenemez: anma akısıyla yerleştirmek armatür sayısını sessizce az çıkarır.
  if (type.em?.src === 'yok' && (routes.length || areas.length)) {
    throw new Error(t('Acil armatür tipi {id}: acil akı (Φ_acil) ya da BLF girilmemiş — armatür aralığı hesaplanamaz (ACILTIP ile girin)', { id: type.id }));
  }
  const spacing = [];
  let weak = false;
  const tables = new Map();
  for (const r of routes) {
    const key = (+r.width).toFixed(3);
    let T = tables.get(key);
    if (!T) { T = spacingTable(type, { h, width: +r.width, MF, rules, step }); tables.set(key, T); }
    spacing.push({ label: r.label || '', width: +r.width, S: T.S, Se: T.Se, weak: T.weak });
    if (T.weak) { weak = true; log.push(t('{label}: armatür bu genişlik ve yükseklikte ölçütü en küçük aralıkta ({sMin} m) bile sağlamıyor', { label: r.label || t('Kaçış yolu'), sMin: AUTO_EM_DEFAULTS.sMin })); continue; }
    const S = T.S * 0.98, Se = T.Se * 0.98;
    const reach = +r.width / 2 + 0.5;
    const ss = () => allXY().map(([x, y]) => project(r.F, x, y)).filter((p) => p.d <= reach).map((p) => p.s).sort((a, b) => a - b);
    let s = ss();
    if (!s.length) { add(...pointAt(r.F, Math.min(r.F.L / 2, Se > 0 ? Se : 0)), r.z0, 'uc'); s = ss(); }
    // uçlar: ilk / son armatür uçtan ≤ Se, aradaki eklemeler eşit aralıklı (≤ S); en dıştaki tam Se'de
    if (s[0] > Se + 1e-9) {
      const k = Math.max(1, Math.ceil((s[0] - Se) / S - 1e-9)), g = (s[0] - Se) / k, s0 = s[0];
      // yalnızca en dıştaki (uçtan tam Se'deki) armatür 'uc'; aradakiler S aralıklı dolgu → 'aralik'
      for (let i = 1; i <= k; i++) add(...pointAt(r.F, s0 - i * g), r.z0, i === k ? 'uc' : 'aralik');
    }
    s = ss();
    const last = s[s.length - 1];
    if (r.F.L - last > Se + 1e-9) {
      const k = Math.max(1, Math.ceil((r.F.L - last - Se) / S - 1e-9)), g = (r.F.L - Se - last) / k;
      for (let i = 1; i <= k; i++) add(...pointAt(r.F, last + i * g), r.z0, i === k ? 'uc' : 'aralik');
    }
    s = ss();
    // ara boşluklar
    for (let i = 1; i < s.length; i++) {
      const g = s[i] - s[i - 1];
      if (g <= S + 1e-9) continue;
      const k = Math.ceil(g / S - 1e-9) - 1;
      for (let j = 1; j <= k; j++) add(...pointAt(r.F, s[i - 1] + (g * j) / (k + 1)), r.z0, 'aralik');
    }
  }
  // anti-panik alanları: kare ızgara (yarım aralık kenar payı)
  let Sa = null;
  if (areas.length) {
    const T = areaSpacing(type, { h, MF, rules });
    Sa = T.S;
    if (T.weak) { weak = true; log.push(t('Anti-panik: armatür ölçütü en küçük aralıkta bile sağlamıyor')); }
    else for (const a of areas) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < a.ring.length; i += 2) { x0 = Math.min(x0, a.ring[i]); x1 = Math.max(x1, a.ring[i]); y0 = Math.min(y0, a.ring[i + 1]); y1 = Math.max(y1, a.ring[i + 1]); }
      const S = Sa * 0.98;
      const nx = Math.max(1, Math.ceil((x1 - x0) / S - 1e-9)), ny = Math.max(1, Math.ceil((y1 - y0) / S - 1e-9));
      const sx = (x1 - x0) / nx, sy = (y1 - y0) / ny;
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
        const x = x0 + sx * (i + 0.5), y = y0 + sy * (j + 0.5);
        if (!insideRing(x, y, a.ring) || near(x, y, Math.min(sx, sy) * 0.45)) continue;
        add(x, y, a.z0, 'alan', a.label ? tOut('{label}: ızgara', { label: a.label }) : '');
      }
    }
  }

  // 4) doğrulama döngüsü (emergency.js)
  const check = () => {
    const sc = prepareScene([...existing, ...placed.map((p) => lumAt(type, p.x, p.y, p.z))], [type], { MF });
    const results = [];
    for (const r of routes) results.push({ ...evalRoute(sc, { pts: r.pts, width: +r.width, z: r.z0, label: r.label }, { step, rules }), uid: r.uid });
    for (const a of areas) results.push({ ...antiPanic(sc, { ring: a.ring, z: a.z0, label: a.label }, { rules }), uid: a.uid });
    const pts = [...(o.points || []).filter((p) => p && kinds.has(p.kind)), ...autoPoints];
    if (pts.length && sc.length) results.push(...emphasisCheck(sc, pts, { rules, measure: o.measure || null }));
    const findings = toFindings(results).filter((f) => f.severity === 'error' || f.severity === 'warning');
    // en az bir ölçüt denetlenmiş ve hepsi sağlanmış olmalı; denetlenemeyen (ör. mevcut armatürün acil akısı yok) → null
    const ok = findings.length ? false : birlesik(results);
    return { results, findings, unchecked: toFindings(results).filter((f) => f.severity === 'unchecked'), ok, scene: sc };
  };
  let st = check();
  let it = 0;
  const tried = new Set();
  for (; it < maxIter && st.findings.length; it++) {
    let fixed = false;
    // en kötü değerli bulgudan başla (sınıra göre oran)
    const fs = st.findings.filter((f) => f.data?.at || f.code.startsWith('EM.VURGU')).map((f) => ({ f, at: f.data?.at }));
    for (const { f, at } of fs) {
      let x, y, z0 = 0, why = 'duzeltme';
      if (at) { x = at.x; y = at.y; }
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      // aday konumlar: önce bulgu noktası (dar yolda merkez hattı izdüşümü); orada zaten armatür varsa çevresinde
      // ofsetli konumlar (yolda merkez hattı boyunca ±0,5 / ±1 m; alan ve vurgu noktasında 0,5 / 1 m yarıçaplı 8 yön)
      let cands = null;
      const ring = (cx, cy, ok = () => true) => {
        const out = [[cx, cy]];
        for (const rad of OFFSET_RADII) for (let q = 0; q < 8; q++) {
          const a = (q * Math.PI) / 4, px = cx + rad * Math.cos(a), py = cy + rad * Math.sin(a);
          if (ok(px, py)) out.push([px, py]);
        }
        return out;
      };
      if (f.code.startsWith('EM.KACIS')) {
        const nr = nearestRoute(x, y);
        // geniş (şeritli) yolda nokta şerit merkezindedir: noktanın kendisi; dar yolda merkez hattı izdüşümü
        if (nr) {
          z0 = nr.r.z0;
          if (+nr.r.width <= (+rules.kacis_yolu.genislik_max_m || 2) + 1e-9) {
            cands = [[nr.p.x, nr.p.y]];
            for (const rad of OFFSET_RADII) for (const sg of [1, -1]) {
              const sv = nr.p.s + sg * rad;
              if (sv >= 0 && sv <= nr.r.F.L) cands.push(pointAt(nr.r.F, sv));
            }
          }
        }
      } else if (f.code.startsWith('EM.ANTIPANIK')) {
        const A = areas.find((q) => insideRing(x, y, q.ring));
        z0 = A?.z0 || 0;
        if (A) cands = ring(x, y, (px, py) => insideRing(px, py, A.ring));
      } else if (f.code.startsWith('EM.VURGU')) {
        const p = [...(o.points || []), ...autoPoints].find((q) => q && Math.hypot(q.x - x, q.y - y) < 1e-6);
        z0 = +p?.z || 0;
        cands = ring(x, y, (px, py) => Math.hypot(px - x, py - y) <= dMax + 1e-9);
      }
      if (!cands) cands = ring(x, y);
      for (const [cx, cy] of cands) {
        const key = `${cx.toFixed(2)},${cy.toFixed(2)}`;
        if (tried.has(key) || near(cx, cy, 0.05)) { tried.add(key); continue; }
        tried.add(key);
        add(cx, cy, z0, why, tOut('Doğrulama düzeltmesi: {code}', { code: f.code }));
        fixed = true;
        break;
      }
      if (fixed) break;
    }
    if (!fixed) { log.push(t('Kalan bulgular için yeni armatür konumu bulunamadı (aynı noktaya ve çevresindeki ofsetli konumlara armatür zaten konmuş)')); break; }
    st = check();
  }
  if (st.findings.length && it >= maxIter) log.push(t('Yineleme sınırı ({maxIter}) doldu; {length} bulgu kaldı', { maxIter, length: st.findings.length }));
  return {
    placed, spacing, Sa, results: st.results, findings: st.findings, unchecked: st.unchecked, ok: st.ok, iterations: it, log, weak,
    nExisting: existing.length, autoPoints, h, MF,
  };
}

/** Kaçış yolu toplam uzunluğu ve armatür başına uzunluk (özet) */
export function placementSummary(res, routes = [], fmt = (v, d = 1) => (+v).toFixed(d).replace('.', decimalSep())) {
  const L = routes.reduce((s, r) => s + polylineLength(toPts(r.pts)), 0);
  const by = {};
  for (const p of res.placed) by[p.reason] = (by[p.reason] || 0) + 1;
  const parts = Object.entries(by).map(([k, n]) => `${REASONS[k] ? t(REASONS[k]) : k} ${n}`);
  return t('{n} acil armatür eklendi ({parts}); mevcut {existing}; yol {L} m; {status}', {
    n: res.placed.length, parts: parts.join(', ') || '—', existing: res.nExisting, L: fmt(L),
    status: res.ok ? t('EN 1838 bulgusu yok ✓') : res.ok == null ? t('EN 1838 kontrol edilemedi: {v}', { v: (res.unchecked || []).map((f) => f.message).slice(0, 3).join('; ') || t('denetlenen ölçüt yok') }) : t('{n} bulgu kaldı ✗', { n: res.findings.length }),
  });
}

export { segDist, ringEdgeDist, autoSpacing };
