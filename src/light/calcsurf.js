// Hesap yüzeyleri (yatay, düşey, eğik düzlemsel çokgenler) + EN 12464-1 ızgarası + görev alanı / yakın çevre / arka plan.
// Saf mantık, DOM yok. Aydınlık düzeyi src/light/illum.js (3B doğrudan bileşen) ile hesaplanır; UI: src/ext/lightcalc.js.
//
// Yüzey modeli (birim: metre, dünya koordinatı):
//   CalcSurface { id, name, role:'free'|'task'|'room'|'surround'|'background', orient:'h'|'v'|'i',
//                 O:[x,y,z] (yerel orijin), U, V (düzlemde birim eksenler), N = U × V (yüzeyin baktığı yön),
//                 loops: yerel (u, v) halkaları [[u0,v0,u1,v1,…]] (çift-tek kuralı: delikler desteklenir),
//                 edgeBand [m], spacing [m] ya da 0 (otomatik, EN 12464-1), measure, az (Esz yüz yönü °), rho (L için) }
//   Yerel → dünya: P = O + u·U + v·V. Izgara yerel (u, v) çerçevesinde kurulur; böylece düşey ve eğik yüzeylerde de gerçek
//   uzunluklarla çalışılır.
//
// EN 12464-1 ızgara kuralı (2021 baskısı §5.4, 2011 baskısı §4.4 — madde numarası src/rules/en12464-1.json'da, doğrulanmalı):
//   p = 0,2 · 5^log10(d)   (d: hesap alanının uzun kenarı [m], p ≤ 10 m; p hücre boyutunun ÜST sınırıdır)
//   Kontrol: d = 5 → 0,617; 10 → 1,000; 25 → 1,902; 50 → 3,084; 100 → 5,000 m.
//   Her yönde hücre sayısı n = ⌈L/p⌉, hücre boyutu L/n (≤ p); hücre en/boy oranı ≤ 2 olacak şekilde büyük hücreli yönde
//   n artırılır (hücre küçülür, p sınırı korunur). Hesap noktaları hücre merkezleridir. Duvar dibindeki kenar bandı
//   (varsayılan 0,5 m; görev alanında 0) hesap alanından çıkarılır: nokta hem çokgen içinde hem sınıra ≥ bant uzakta olmalıdır.
//   Armatürler ızgara noktalarının tam üstüne denk gelirse (her iki yönde armatürlerin ≥ %50'si nokta doğrusunda) ilgili yönde
//   hücre sayısı bir artırılır (en fazla 3 kez): Emax / Uo'nun armatür altı noktalarla çarpıtılması önlenir.
//
// İstatistikler (nokta değerlerinin aritmetik ortalaması, TS EN 12464-1 tanımları):
//   Em = Σ E / n, Uo = Emin / Em, g2 = Emin / Emax; yansıtma katsayısı ρ verilirse Lambert yüzeyde L = ρ · E / π [cd/m²].
//
// Görev alanı çevresi (2021 §5.3 — doğrulanmalı; 2011 §4.3.2–4.3.3):
//   yakın çevre = (görev ⊕ 0,5 m) ∩ mahal − görev;  arka plan = (görev ⊕ 3,5 m) ∩ mahal − (görev ⊕ 0,5 m)
//   (⊕: dışa paralel öteleme — köşeler yaylı, Minkowski toplamı; src/offset2d.js; boolean: src/region.js)
//   Gereksinimler: yakın çevre Em tablodan (görev Em'ine göre), Uo ≥ 0,40; arka plan Em ≥ yakın çevre gereksiniminin 1/3'ü,
//   Uo ≥ 0,10. Sayılar src/rules/en12464-1.json'dadır (kullanıcı doğrulamalı).
import { illuminanceAt, measureSpec } from './illum.js';
import { combineLoops, normalizeLoops, unionAll, loopArea, loopLength, OPS } from '../region.js';
import { offsetPline } from '../offset2d.js';
import RULES_JSON from '../rules/en12464-1.json' with { type: 'json' };
import { N_, t } from '../i18n.js';
/** Parametreli hata: ileti kimliği (msgId) ve params taşınır — radyozite işçisinden gelen hata ana iş parçacığında yeniden çevrilir */
const tErr = (msg, params) => Object.assign(new Error(t(msg, params)), { msgId: msg, params });

const D2R = Math.PI / 180;

// ------------------------------------------------------------------ kurallar

const num = (v, d) => (Number.isFinite(+v) && v !== '' && v != null ? +v : d);

/**
 * Kural JSON'unu doğrular ve eksikleri varsayılanla doldurur.
 * @returns {{rules: object, errors: string[]}} errors boşsa kurallar geçerli
 */
export function validateRules(json, base = RULES_JSON) {
  const errors = [];
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { rules: normalizeRules(base), errors: [t('Kural verisi bir JSON nesnesi olmalı')] };
  const g = json.izgara || {}, yc = json.yakin_cevre || {}, ap = json.arka_plan || {};
  const pos = (v, k) => { if (v != null && !(Number.isFinite(+v) && +v > 0)) errors.push(t('{k} > 0 olmalı', { k })); };
  const frac = (v, k) => { if (v != null && !(Number.isFinite(+v) && +v >= 0 && +v <= 1)) errors.push(t('{k} 0…1 aralığında olmalı', { k })); };
  pos(g.katsayi, 'izgara.katsayi'); pos(g.taban, 'izgara.taban'); pos(g.p_ust_sinir_m, 'izgara.p_ust_sinir_m');
  if (g.en_boy_orani_ust != null && !(+g.en_boy_orani_ust >= 1)) errors.push(t('izgara.en_boy_orani_ust ≥ 1 olmalı'));
  if (g.kenar_bandi_m != null && !(+g.kenar_bandi_m >= 0)) errors.push(t('izgara.kenar_bandi_m ≥ 0 olmalı'));
  if (yc.bant_m != null && !(+yc.bant_m >= 0)) errors.push(t('yakin_cevre.bant_m ≥ 0 olmalı'));
  if (ap.bant_m != null && !(+ap.bant_m >= 0)) errors.push(t('arka_plan.bant_m ≥ 0 olmalı'));
  frac(yc.Uo_alt, 'yakin_cevre.Uo_alt'); frac(ap.Uo_alt, 'arka_plan.Uo_alt'); frac(ap.Em_orani, 'arka_plan.Em_orani');
  if (yc.tablo != null) {
    if (!Array.isArray(yc.tablo) || !yc.tablo.length) errors.push(t('yakin_cevre.tablo boş olmayan bir dizi olmalı'));
    else yc.tablo.forEach((r, i) => {
      if (!(Number.isFinite(+r?.gorev_Em_alt) && +r.gorev_Em_alt >= 0)) errors.push(t('yakin_cevre.tablo[{i}].gorev_Em_alt ≥ 0 olmalı', { i }));
      if (r?.Em !== 'gorev' && !(Number.isFinite(+r?.Em) && +r.Em >= 0)) errors.push(t('yakin_cevre.tablo[{i}].Em sayı ya da "gorev" olmalı', { i }));
    });
  }
  if (json.profiller != null) {
    if (!Array.isArray(json.profiller)) errors.push(t('profiller bir dizi olmalı'));
    else json.profiller.forEach((p, i) => {
      if (!p || typeof p.ref !== 'string' || !p.ref.trim()) errors.push(t('profiller[{i}].ref gerekli', { i }));
      if (!(Number.isFinite(+p?.Em) && +p.Em > 0)) errors.push(t('profiller[{i}].Em > 0 olmalı', { i }));
      if (p?.Uo != null && !(+p.Uo >= 0 && +p.Uo <= 1)) errors.push(t('profiller[{i}].Uo 0…1 aralığında olmalı', { i }));
    });
  }
  return { rules: normalizeRules(json, base), errors };
}

/** Kural nesnesini hesapta kullanılan düz biçime çevirir (eksik alanlar base'den) */
export function normalizeRules(json, base = RULES_JSON) {
  const j = json && typeof json === 'object' ? json : {};
  const B = base || {};
  const g = { ...(B.izgara || {}), ...(j.izgara || {}) };
  const yc = { ...(B.yakin_cevre || {}), ...(j.yakin_cevre || {}) };
  const ap = { ...(B.arka_plan || {}), ...(j.arka_plan || {}) };
  const table = (Array.isArray(yc.tablo) && yc.tablo.length ? yc.tablo : B.yakin_cevre?.tablo || [])
    .filter((r) => Number.isFinite(+r?.gorev_Em_alt))
    .map((r) => ({ min: +r.gorev_Em_alt, Em: r.Em === 'gorev' ? 'gorev' : num(r.Em, 0) }))
    .sort((a, b) => b.min - a.min);
  const profiles = (Array.isArray(j.profiller) ? j.profiller : B.profiller || [])
    .filter((p) => p && typeof p.ref === 'string' && Number.isFinite(+p.Em))
    .map((p) => ({ ref: p.ref.trim(), name: String(p.ad ?? p.name ?? p.ref), Em: +p.Em, Uo: num(p.Uo, null), sample: !!p.ornek }));
  return {
    label: String(j.etiket ?? B.etiket ?? ''),
    verified: j.dogrulandi === true,
    grid: {
      k: num(g.katsayi, 0.2), base: num(g.taban, 5), pMax: num(g.p_ust_sinir_m, 10),
      maxRatio: Math.max(1, num(g.en_boy_orani_ust, 2)), edgeBand: Math.max(0, num(g.kenar_bandi_m, 0.5)), clause: String(g.madde ?? ''),
    },
    surround: { band: Math.max(0, num(yc.bant_m, 0.5)), Uo: num(yc.Uo_alt, 0.4), table, clause: String(yc.madde ?? '') },
    background: { band: Math.max(0, num(ap.bant_m, 3)), ratio: num(ap.Em_orani, 1 / 3), Uo: num(ap.Uo_alt, 0.1), clause: String(ap.madde ?? '') },
    profiles,
  };
}

/** Programla gelen (örnek, doğrulanmamış) kurallar */
export const DEFAULT_RULES_JSON = RULES_JSON;
export const DEFAULT_RULES = normalizeRules(RULES_JSON);

// ------------------------------------------------------------------ ızgara kuralı

/**
 * EN 12464-1 en büyük ızgara aralığı p [m] = k · base^log10(d), p ≤ pMax.
 * @param {number} d hesap alanının uzun kenarı [m]
 */
export function gridSpacingEN12464(d, rules = DEFAULT_RULES) {
  if (!(d > 0) || !Number.isFinite(d)) throw new Error(t('Izgara için alan boyutu d > 0 olmalı'));
  const G = rules.grid || rules;
  const p = G.k * G.base ** Math.log10(d);
  return Math.min(G.pMax, p);
}

/**
 * Hücre sayıları: n = ⌈L/p⌉ (her yönde hücre ≤ p), sonra hücre en/boy oranı ≤ maxRatio olana dek büyük hücreli yönde n artar.
 * @returns {{nu:number, nv:number, su:number, sv:number, ratio:number}}
 */
export function gridCounts(Lu, Lv, p, { maxRatio = 2 } = {}) {
  if (!(Lu > 0 && Lv > 0)) throw new Error(t('Izgara alanı geçersiz (sıfır boyut)'));
  if (!(p > 0)) throw new Error(t('Izgara aralığı > 0 olmalı'));
  let nu = Math.max(1, Math.ceil(Lu / p - 1e-9)), nv = Math.max(1, Math.ceil(Lv / p - 1e-9));
  const fix = () => {
    for (let k = 0; k < 64; k++) {
      const su = Lu / nu, sv = Lv / nv;
      if (su > maxRatio * sv * (1 + 1e-12)) nu = Math.max(nu + 1, Math.ceil(Lu / (maxRatio * sv) - 1e-9));
      else if (sv > maxRatio * su * (1 + 1e-12)) nv = Math.max(nv + 1, Math.ceil(Lv / (maxRatio * su) - 1e-9));
      else break;
    }
  };
  fix();
  const su = Lu / nu, sv = Lv / nv;
  return { nu, nv, su, sv, ratio: Math.max(su / sv, sv / su) };
}

// ------------------------------------------------------------------ halka yardımcıları

/** Kiriş–yay sapması sınırı: 2A/P'nin katı. 10°'lik parçalı dairedeki sapma (0,0038·r) sınırın altındadır → daire değişmez; alan kaybı ≲ %0,5 */
const SAG_TOL = 0.004;
const SAG_SPLIT = 24;
function sagTol(loop) {
  const P = loopLength(loop.map((p) => ({ x: p.x, y: p.y, b: +(p.b ?? p.bulge ?? 0) || 0 })));
  const A = Math.abs(loopArea(loop.map((p) => ({ x: p.x, y: p.y, b: +(p.b ?? p.bulge ?? 0) || 0 }))));
  return P > 0 ? (SAG_TOL * 2 * A) / P : 0;
}

/**
 * Bulge'lı halkayı ({x, y, b|bulge}) düz köşe dizisine çevirir: [x0, y0, x1, y1, …] (yaylar ≤ maxStep açılı parçalara bölünür).
 * dev: kiriş–yay sapması da sınırlanır (≤ SAG_TOL · 2A/P): az eğik ama uzun yay tek kirişe inmez, alan ve hesap noktası yitirmez.
 */
export function flattenLoop(loop, maxStep = 10 * D2R, { dev = false } = {}) {
  const out = [];
  const n = loop.length;
  const tol = dev ? sagTol(loop) : 0;
  for (let i = 0; i < n; i++) {
    const p = loop[i], q = loop[(i + 1) % n];
    const b = +(p.b ?? p.bulge ?? 0) || 0;
    out.push(p.x, p.y);
    if (!b || n < 2) continue;
    const dx = q.x - p.x, dy = q.y - p.y, c = Math.hypot(dx, dy);
    if (!(c > 1e-12)) continue;
    const th = 4 * Math.atan(b);
    const h = c / (2 * Math.tan(th / 2));
    const cx = (p.x + q.x) / 2 - (dy / c) * h, cy = (p.y + q.y) / 2 + (dx / c) * h;
    const r = Math.hypot(p.x - cx, p.y - cy), a0 = Math.atan2(p.y - cy, p.x - cx);
    let k = Math.max(1, Math.ceil(Math.abs(th) / maxStep));
    if (dev) { const s = r * (1 - Math.cos(th / k / 2)); if (s > tol) k *= Math.min(SAG_SPLIT, Math.ceil(Math.sqrt(s / tol))); }
    for (let j = 1; j < k; j++) { const a = a0 + (th * j) / k; out.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
  }
  return out;
}

/** Düz halkanın imzalı alanı (CCW > 0) */
export function flatArea(r) {
  let a = 0;
  for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; a += (r[i] - r[0]) * (r[j + 1] - r[1]) - (r[j] - r[0]) * (r[i + 1] - r[1]); } // ilk köşeye göre (harita koordinatı)
  return a / 2;
}

/** Nokta halkaların içinde mi (çift-tek kuralı: delikler ve adacıklar) */
export function pointInLoops(x, y, loops) {
  let c = false;
  for (const r of loops) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
  }
  return c;
}

/** Noktanın halka sınırlarına en kısa uzaklığı */
export function distToLoops(x, y, loops) {
  let best = Infinity;
  for (const r of loops) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const ax = r[j], ay = r[j + 1], bx = r[i], by = r[i + 1];
      const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
      let t = L2 > 0 ? ((x - ax) * vx + (y - ay) * vy) / L2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - ax - t * vx, y - ay - t * vy);
      if (d < best) best = d;
    }
  }
  return best;
}

/** Halka listesinin (düz) alanı — çift-tek kuralına uygun, yönden bağımsız: başka halkaların içinde tek sayıda kalan halka delik sayılır */
export function loopsArea(loops) {
  let A = 0;
  loops.forEach((r, i) => {
    const a = Math.abs(flatArea(r));
    let depth = 0;
    for (let j = 0; j < loops.length; j++) if (j !== i && pointInLoops(r[0], r[1], [loops[j]])) depth++;
    A += depth % 2 ? -a : a;
  });
  return Math.abs(A);
}

// ------------------------------------------------------------------ vektör yardımcıları

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); if (!(l > 1e-15)) throw new Error(t('Sıfır vektör')); return [a[0] / l, a[1] / l, a[2] / l]; };

/** Düzlem çerçevesi: N (normal) ve U ipucundan U ⟂ N, V = N × U (sağ el: U × V = N) */
export function planeFrame(N0, uHint = null) {
  const N = unit(N0);
  let h = uHint && len(uHint) > 1e-12 ? uHint : Math.abs(N[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let U = sub(h, N.map((c) => c * dot(h, N)));
  if (!(len(U) > 1e-9)) { h = Math.abs(N[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; U = sub(h, N.map((c) => c * dot(h, N))); }
  U = unit(U);
  return { U, V: cross(N, U), N };
}

/** Newell yöntemiyle halka normali (alan ağırlıklı) */
export function newellNormal(pts) {
  const n = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return n;
}

// ------------------------------------------------------------------ yüzey kurucuları

/**
 * 3B düzlemsel halkalardan yüzey. loops3D: [[[x,y,z], …], …] (ilk halka dış sınır).
 * normal verilmezse ilk halkanın Newell normali kullanılır; uHint verilmezse ilk halkanın en uzun kenarı (ızgara hizası).
 */
export function surfaceFromLoops3D(loops3D, { normal = null, uHint = null, ...meta } = {}) {
  const L = (loops3D || []).filter((l) => Array.isArray(l) && l.length >= 2);
  if (!L.length) throw new Error(t('Yüzey halkası yok'));
  const outer = L[0];
  let N = normal || newellNormal(outer);
  if (!(len(N) > 1e-12)) throw new Error(t('Yüzey alanı sıfır (köşeler doğrusal)'));
  let hint = uHint;
  if (!hint) {
    let best = -1;
    for (let i = 0; i < outer.length; i++) {
      const e = sub(outer[(i + 1) % outer.length], outer[i]);
      const nn = unit(N);
      const ep = sub(e, nn.map((c) => c * dot(e, nn)));
      const l = len(ep);
      if (l > best + 1e-12) { best = l; hint = ep; }
    }
  }
  const { U, V, N: Nu } = planeFrame(N, hint);
  const O = outer[0].slice(0, 3);
  let size = 0;
  for (const l of L) for (const p of l) size = Math.max(size, len(sub(p, O)));
  const loops = L.map((l) => {
    const out = [];
    for (const p of l) {
      const w = sub(p, O);
      if (Math.abs(dot(w, Nu)) > Math.max(1e-6, size * 1e-6)) throw new Error(t('Yüzey düzlemsel değil (köşeler aynı düzlemde olmalı)'));
      out.push(dot(w, U), dot(w, V));
    }
    return out;
  });
  if (!(Math.abs(flatArea(loops[0])) > 1e-12)) throw new Error(t('Yüzey alanı sıfır'));
  return { id: meta.id ?? '', name: meta.name ?? '', role: meta.role || 'free', orient: meta.orient || 'i', O, U, V, N: Nu, loops,
    edgeBand: Math.max(0, +meta.edgeBand || 0), spacing: +meta.spacing > 0 ? +meta.spacing : 0, measure: meta.measure || 'auto', az: +meta.az || 0,
    rho: Number.isFinite(+meta.rho) && meta.rho !== '' && meta.rho != null ? +meta.rho : null, req: meta.req || null };
}

/** Planda halka listesi (bulge'lı {x,y,b} ya da düz [x,y,…]) → düz halkalar */
const flatLoops = (loops, dev = true) => (loops || []).map((l) => (Array.isArray(l) && typeof l[0] === 'number' ? l.slice() : flattenLoop(l, undefined, { dev }))).filter((l) => l.length >= 6);
/** Izgara hizası: dış halkanın en uzun kenarı. Az eğik yay kirişiyle temsil edilir (ince bölünmüş parçalar hizayı bozmasın) */
function longestEdge(loops, zf = () => 0) {
  const r = flatLoops(loops, false)[0] || flatLoops(loops)[0];
  let best = -1, hint = null;
  for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; const e = [r[j] - r[i], r[j + 1] - r[i + 1], zf(r[j], r[j + 1]) - zf(r[i], r[i + 1])], l = Math.hypot(...e); if (l > best + 1e-12) { best = l; hint = e; } }
  return hint;
}

/**
 * Yatay yüzey (çalışma düzlemi, döşeme, tavan). loops: planda halkalar [m]; z: yükseklik [m];
 * facing: 'up' (Eh) | 'down' (tavan, Eh↓); align: ızgara ekseninin plandaki açısı [rad] ya da 'auto' (dış halkanın en uzun kenarı).
 */
export function horizontalSurface({ loops, z = 0, facing = 'up', align = 'auto', ...meta }) {
  const F = flatLoops(loops);
  if (!F.length) throw new Error(t('Yatay yüzey için en az 3 köşeli kapalı halka gerekli'));
  const L3 = F.map((r) => { const o = []; for (let i = 0; i < r.length; i += 2) o.push([r[i], r[i + 1], z]); return o; });
  const uHint = Number.isFinite(align) ? [Math.cos(align), Math.sin(align), 0] : null;
  return surfaceFromLoops3D(L3, { ...meta, normal: [0, 0, facing === 'down' ? -1 : 1], uHint: uHint || longestEdge(loops), orient: 'h' });
}

/**
 * Düşey yüzey (duvar şeridi): planda p0 → p1 doğrusu, z0…z1 arası. Yüzey doğrunun SAĞ tarafına bakar (flip: sol).
 */
export function verticalSurface({ p0, p1, z0 = 0, z1 = 3, flip = false, ...meta }) {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
  const L = Math.hypot(dx, dy);
  if (!(L > 1e-9)) throw new Error(t('Düşey yüzeyin plan uzunluğu sıfır'));
  if (!(z1 > z0)) throw new Error(t('Düşey yüzeyde üst kot alt kottan büyük olmalı'));
  const N = flip ? [-dy / L, dx / L, 0] : [dy / L, -dx / L, 0];
  const loop = [[p0[0], p0[1], z0], [p1[0], p1[1], z0], [p1[0], p1[1], z1], [p0[0], p0[1], z1]];
  return surfaceFromLoops3D([loop], { ...meta, normal: N, uHint: [dx, dy, 0], orient: 'v' });
}

/**
 * Eğik yüzey: plandaki halkalar z = z0 + tan(eğim)·((x − ref.x)·cos az + (y − ref.y)·sin az) düzlemine kaldırılır.
 * slope: eğim [°] (0…89), az: yükselen yönün plandaki açısı [°]; ref: z0'ın geçerli olduğu plan noktası (varsayılan ilk köşe).
 * facing 'up' (varsayılan): normal yukarı bileşenli; 'down': ters.
 */
export function inclinedSurface({ loops, z0 = 0, slope = 0, az = 0, ref = null, facing = 'up', ...meta }) {
  const F = flatLoops(loops);
  if (!F.length) throw new Error(t('Eğik yüzey için en az 3 köşeli kapalı halka gerekli'));
  if (!(Math.abs(slope) < 89.9)) throw new Error(t('Eğim 89,9°\'den küçük olmalı (düşey yüzey için düşey türü kullanın)'));
  const g = Math.tan(slope * D2R), ca = Math.cos(az * D2R), sa = Math.sin(az * D2R);
  const rx = ref ? ref[0] : F[0][0], ry = ref ? ref[1] : F[0][1];
  const zf = (x, y) => z0 + g * ((x - rx) * ca + (y - ry) * sa);
  const L3 = F.map((r) => { const o = []; for (let i = 0; i < r.length; i += 2) o.push([r[i], r[i + 1], zf(r[i], r[i + 1])]); return o; });
  const N = [-g * ca, -g * sa, 1];
  if (facing === 'down') { N[0] = -N[0]; N[1] = -N[1]; N[2] = -N[2]; }
  const split = F[0].length !== flatLoops(loops, false)[0]?.length; // yay ek parçalara bölündüyse hiza kirişlerden alınır
  return surfaceFromLoops3D(L3, { ...meta, normal: N, uHint: split ? longestEdge(loops, zf) : null, orient: 'i' });
}

/** Yerel (u, v) → dünya [x, y, z] */
export function toWorld(s, u, v) {
  return [s.O[0] + s.U[0] * u + s.V[0] * v, s.O[1] + s.U[1] * u + s.V[1] * v, s.O[2] + s.U[2] * u + s.V[2] * v];
}
/** Dünya noktasının yüzey düzlemindeki yerel (u, v) izdüşümü */
export function toLocal(s, p) {
  const w = [p[0] - s.O[0], p[1] - s.O[1], (p[2] ?? 0) - s.O[2]];
  return [dot(w, s.U), dot(w, s.V)];
}

// ------------------------------------------------------------------ ızgara

/** Koordinatların ızgara doğrularına (hücre merkezleri) çakışma oranı (tolerans: hücrenin %5'i) */
function alignedFraction(coords, start, step, n) {
  let k = 0, tot = 0;
  for (const c of coords) {
    const t = (c - start) / step - 0.5;
    if (t < -0.5 || t > n - 0.5) continue;
    tot++;
    if (Math.abs(t - Math.round(t)) < 0.05) k++;
  }
  return tot >= 2 ? k / tot : 0;
}

/**
 * Yüzeyde EN 12464-1 ızgarası.
 * @param {object} s CalcSurface
 * @param {{spacing?:number, edgeBand?:number, rules?:object, lumPts?:number[][], avoidLum?:boolean, maxNodes?:number}} [o]
 *   spacing > 0: kullanıcı aralığı (p'den büyükse exceeds = true); lumPts: armatür dünya konumları (hizalama denetimi)
 * @returns {{pts:{u,v,x,y,z}[], nu, nv, su, sv, p, pEN, d, Lu, Lv, band, auto, exceeds, shifted, ratio, u0, v0}}
 */
export function surfaceGrid(s, o = {}) {
  const R = o.rules || DEFAULT_RULES;
  const band = Math.max(0, num(o.edgeBand, s.edgeBand || 0));
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const r of s.loops) for (let i = 0; i < r.length; i += 2) {
    if (r[i] < u0) u0 = r[i]; if (r[i] > u1) u1 = r[i]; if (r[i + 1] < v0) v0 = r[i + 1]; if (r[i + 1] > v1) v1 = r[i + 1];
  }
  const Lu = u1 - u0 - 2 * band, Lv = v1 - v0 - 2 * band;
  if (!(Lu > 1e-9 && Lv > 1e-9)) throw new Error(band > 0 ? t('Kenar bandı ({band} m) yüzeyden geniş: hesap alanı kalmıyor', { band }) : t('Yüzey boyutu sıfır'));
  const d = Math.max(Lu, Lv);
  const pEN = gridSpacingEN12464(d, R);
  const sp = num(o.spacing, s.spacing || 0);
  const auto = !(sp > 0);
  const p = auto ? pEN : sp;
  const maxRatio = R.grid?.maxRatio ?? 2;
  let { nu, nv } = gridCounts(Lu, Lv, p, { maxRatio });
  const bu = u0 + band, bv = v0 + band;
  let shifted = false;
  const lumUV = (o.lumPts || []).map((P) => toLocal(s, P));
  if (o.avoidLum !== false && lumUV.length >= 2) {
    for (let k = 0; k < 3; k++) {
      const fu = alignedFraction(lumUV.map((q) => q[0]), bu, Lu / nu, nu), fv = alignedFraction(lumUV.map((q) => q[1]), bv, Lv / nv, nv);
      if (!(fu >= 0.5 && fv >= 0.5)) break;
      nu++; nv++;
      ({ nu, nv } = fixRatio(Lu, Lv, nu, nv, maxRatio));
      shifted = true;
    }
  }
  const maxNodes = o.maxNodes || 40000;
  const pts = [];
  for (let refine = 0; refine < 4; refine++) {
    if (nu * nv > maxNodes) throw tErr(N_('Izgara çok sık: {nu}×{nv} nokta (en çok {maxNodes}); aralığı büyütün'), { nu, nv, maxNodes });
    const su = Lu / nu, sv = Lv / nv;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const u = bu + su * (i + 0.5), v = bv + sv * (j + 0.5);
      if (!pointInLoops(u, v, s.loops)) continue;
      if (band > 0 && distToLoops(u, v, s.loops) < band - 1e-9) continue;
      const [x, y, z] = toWorld(s, u, v);
      pts.push({ u, v, x, y, z, i, j });
    }
    if (pts.length) break;
    nu *= 2; nv *= 2; // çok ince / girintili çokgen: hücre merkezi düşmedi, ızgara sıklaştırılır
  }
  if (!pts.length) throw new Error(t('Yüzeyde ızgara noktası yok (alan çok dar)'));
  const su = Lu / nu, sv = Lv / nv;
  return { pts, nu, nv, su, sv, p, pEN, d, Lu, Lv, band, auto, exceeds: !auto && sp > pEN * (1 + 1e-9), shifted, ratio: Math.max(su / sv, sv / su), u0: bu, v0: bv };
}
function fixRatio(Lu, Lv, nu, nv, maxRatio) {
  for (let k = 0; k < 64; k++) {
    const su = Lu / nu, sv = Lv / nv;
    if (su > maxRatio * sv * (1 + 1e-12)) nu++;
    else if (sv > maxRatio * su * (1 + 1e-12)) nv++;
    else break;
  }
  return { nu, nv };
}

// ------------------------------------------------------------------ hesap

/** Yüzeyin ölçü tanımı: 'auto' → yatay yukarı Eh, yatay aşağı Eh↓, diğerleri yüzeye dik (Eperp = En, n = N) */
export function surfaceMeasure(s, measure = s.measure || 'auto') {
  const m = measure || 'auto';
  if (m === 'auto') {
    if (s.orient === 'h') return measureSpec(s.N[2] < 0 ? 'Eh_down' : 'Eh');
    return { ...measureSpec('En', { n: s.N }), label: 'Eperp' };
  }
  if (m === 'Eperp' || m === 'En') return { ...measureSpec('En', { n: s.N }), label: 'Eperp' };
  if (m === 'Ev' || m === 'Esz') return measureSpec(m, { az: s.az || 0 });
  return measureSpec(m);
}
export const SURF_MEASURES = { auto: t('otomatik (yatay: Eh, düşey/eğik: yüzeye dik)'), Eperp: t('Eperp — yüzeye dik'), Eh: t('Eh — yatay'), Ez: t('Ez — silindirik'), Esz: t('Esz — yarı silindirik (yön)'), Ehs: t('Ehs — yarı küresel') };

/** Değer dizisinin istatistikleri: Em (aritmetik ortalama), Emin, Emax, Uo = Emin/Em, g2 = Emin/Emax, (ρ verilirse) Lm = ρ·Em/π */
export function surfaceStats(values, { rho = null } = {}) {
  let mn = Infinity, mx = -Infinity, sum = 0, n = 0;
  for (const E of values) { if (!Number.isFinite(E)) continue; n++; sum += E; if (E < mn) mn = E; if (E > mx) mx = E; }
  if (!n) throw new Error(t('İstatistik için değer yok'));
  const Em = sum / n;
  const out = { n, Em, Emin: mn, Emax: mx, Uo: Em > 0 ? mn / Em : 0, g2: mx > 0 ? mn / mx : 0 };
  if (Number.isFinite(rho) && rho != null && rho >= 0) { out.rho = rho; out.Lm = (rho * Em) / Math.PI; out.Lmin = (rho * mn) / Math.PI; out.Lmax = (rho * mx) / Math.PI; }
  return out;
}

/**
 * Yüzeyi hesaplar: ızgara + noktalarda E (illum.js) + istatistik.
 * @param {object} s CalcSurface @param {object[]} scene illum.prepareScene çıktısı
 * @returns {{grid, values: Float64Array, stats, measure: string, area: number}}
 */
export function evalSurface(s, scene, o = {}) {
  const grid = o.grid || surfaceGrid(s, { ...o, lumPts: o.lumPts ?? scene.map((L) => [L.x, L.y, L.z]) });
  const m = surfaceMeasure(s, o.measure);
  const values = new Float64Array(grid.pts.length);
  grid.pts.forEach((p, k) => { values[k] = illuminanceAt(scene, [p.x, p.y, p.z], m, { visible: o.visible || null }); });
  return { grid, values, stats: surfaceStats(values, { rho: s.rho }), measure: m.label, area: loopsArea(s.loops) };
}

// ------------------------------------------------------------------ görev alanı / yakın çevre / arka plan

const toB = (l) => (Array.isArray(l) && typeof l[0] === 'number'
  ? Array.from({ length: l.length / 2 }, (_, i) => ({ x: l[2 * i], y: l[2 * i + 1], b: 0 }))
  : l.map((p) => ({ x: p.x, y: p.y, b: +(p.b ?? p.bulge ?? 0) || 0 })));

/** Bölgenin dışa paralel ötelemesi (köşeler yaylı → bölge ⊕ d diski). Delikler atlanır (yalnız dış halkalar ötelenir). */
export function growLoops(loops, d) {
  const N = normalizeLoops(loops.map(toB));
  if (!(d > 0)) return N;
  const parts = [];
  for (const lp of N) {
    if (loopArea(lp) <= 0) continue; // delik
    for (const pl of offsetPline({ v: lp, closed: true }, -d, { gapType: 1 })) if (pl.closed && pl.v.length >= 2) parts.push(normalizeLoops([pl.v]));
  }
  return unionAll(parts);
}

/**
 * Görev alanından yakın çevre ve arka plan bölgeleri (planda, m; bulge'lı halkalar {x, y, b}).
 * @param {Array} task görev alanı halkaları @param {Array|null} room mahal sınırı halkaları (null: kırpılmaz)
 * @returns {{task, surround, background, outer1, outer2}}
 */
export function deriveSurroundings(task, room = null, { band = 0.5, bg = 3 } = {}) {
  const T = normalizeLoops((task || []).map(toB));
  if (!T.length) throw new Error(t('Görev alanı halkası yok'));
  const Rm = room && room.length ? normalizeLoops(room.map(toB)) : null;
  const clip = (L) => (Rm ? combineLoops(L, Rm, OPS.INTERSECT) : L);
  const T0 = Rm ? combineLoops(T, Rm, OPS.INTERSECT) : T;
  if (!T0.length) throw new Error(t('Görev alanı mahal sınırının dışında'));
  const outer1 = band > 0 ? clip(growLoops(T, band)) : T0;
  const surround = band > 0 ? combineLoops(outer1, T0, OPS.SUBTRACT) : [];
  const outer2 = bg > 0 ? clip(growLoops(T, band + bg)) : outer1;
  const background = bg > 0 ? combineLoops(outer2, outer1, OPS.SUBTRACT) : [];
  return { task: T0, surround, background, outer1, outer2 };
}

/** Yakın çevre Em gereksinimi (görev alanı Em gereksinimine göre tablodan) */
export function surroundRequirement(EmTask, rules = DEFAULT_RULES) {
  const S = rules.surround;
  if (!(EmTask >= 0)) return { Em: null, Uo: S.Uo };
  const row = S.table.find((r) => EmTask >= r.min - 1e-9);
  const Em = !row ? EmTask : row.Em === 'gorev' ? EmTask : Math.min(row.Em, EmTask);
  return { Em, Uo: S.Uo };
}

/** Görev / yakın çevre / arka plan gereksinimleri. task: {Em, Uo} (etkinlik profili ya da kullanıcı) */
export function taskRequirements(task, rules = DEFAULT_RULES) {
  const Em = num(task?.Em, null), Uo = num(task?.Uo, null);
  const sur = surroundRequirement(Em, rules);
  return {
    task: { Em, Uo },
    surround: sur,
    background: { Em: sur.Em != null ? sur.Em * rules.background.ratio : null, Uo: rules.background.Uo },
  };
}

/**
 * Sonucu gereksinimle karşılaştırır. stats: surfaceStats; req: {Em, Uo}. Yalnız Uo girilmişse Em denetimi ok null döner:
 * düzgünlük tek başına uygunluk değildir (karanlık ama düzgün alan). İkisi de boşsa denetim yoktur.
 * @returns {{key, label, value, req, ok: boolean|null}[]}
 */
export function checkStats(stats, req) {
  const out = [];
  if (!stats || !req) return out;
  const tol = 1e-9;
  if (Number.isFinite(req.Em) && req.Em != null) out.push({ key: 'Em', label: 'Em ≥', value: stats.Em, req: req.Em, ok: stats.Em >= req.Em * (1 - tol) });
  else if (Number.isFinite(req.Uo) && req.Uo != null) out.push({ key: 'Em', label: 'Em ≥', value: stats.Em, req: null, ok: null });
  if (Number.isFinite(req.Uo) && req.Uo != null) out.push({ key: 'Uo', label: 'Uo ≥', value: stats.Uo, req: req.Uo, ok: stats.Uo >= req.Uo - tol });
  return out;
}

// ------------------------------------------------------------------ çizim nesnesindeki tanım (_calcsurf)

export const ROLES = { free: t('Genel hesap yüzeyi'), room: t('Mahal / çalışma alanı (kenar bandı)'), task: t('Görev alanı'), surround: t('Yakın çevre'), background: t('Arka plan') };
export const ORIENTS = { h: t('Yatay'), v: t('Düşey'), i: t('Eğik') };
const MEAS_OK = new Set(['auto', 'Eperp', 'Eh', 'Ez', 'Esz', 'Ehs']);

/**
 * Nesneye yazılan kısa tanım ({r, o, z, …}) temizlenir; geçersizse null. DXF XDATA dizgisi ≤ 255 karakter kalacak şekilde kısa
 * alan adları kullanılır: r rol, o yön, z kot [m] (yatay: düzlem, düşey: alt, eğik: ilk köşe), h düşey yükseklik [m], f yüz yönü
 * (1 / −1), sl eğim [°], az eğim yönü [°], m ölçü, ma Esz yönü [°], b kenar bandı [m], s aralık [m] (0: otomatik), n ad,
 * rho yansıtma, E / U görev gereksinimi, p profil ref., sb yakın çevre bandı, bg arka plan bandı, rm mahal sınırı UID'si.
 */
export function sanitizeSurfDef(o) {
  if (!o || typeof o !== 'object') return null;
  const r = {};
  r.r = ROLES[o.r] && o.r !== 'surround' && o.r !== 'background' ? o.r : 'free';
  r.o = ORIENTS[o.o] ? o.o : 'h';
  const fin = (k, lo = -Infinity, hi = Infinity) => { const v = +o[k]; if (o[k] !== '' && o[k] != null && Number.isFinite(v) && v >= lo && v <= hi) r[k] = v; };
  fin('z', -1e4, 1e4); fin('h', 1e-6, 1e4); fin('sl', -89.9, 89.9); fin('az', -720, 720); fin('ma', -720, 720);
  fin('b', 0, 100); fin('s', 0, 1000); fin('rho', 0, 1); fin('E', 0, 1e6); fin('U', 0, 1); fin('sb', 0, 100); fin('bg', 0, 1000);
  if (+o.f === -1) r.f = -1;
  if (typeof o.m === 'string' && MEAS_OK.has(o.m) && o.m !== 'auto') r.m = o.m;
  if (typeof o.n === 'string' && o.n.trim()) r.n = o.n.trim().replace(/[{}\\|]/g, '').slice(0, 40);
  if (typeof o.p === 'string' && o.p.trim()) r.p = o.p.trim().replace(/[{}\\|]/g, '').slice(0, 24);
  if (typeof o.rm === 'string' && /^[0-9A-Za-z_-]{1,64}$/.test(o.rm)) r.rm = o.rm;
  if (r.o === 'v' && !(r.h > 0)) r.h = 3;
  return r;
}
/**
 * Dizginin DXF 2004'e yazılmış uzunluğu: yazdırılabilir ASCII dışındaki her UTF-16 birimi \U+XXXX (7 karakter) olur
 * (src/dxf2004.js enc). XDATA 1000 dizgisi 255 karakteri aşarsa yazılmaz (src/dxfcompat.js MAX_XSTR).
 */
export const surfDefDxfLength = (t) => String(t).length + 6 * (String(t).match(/[^\x20-\x7e]/g)?.length || 0);
const SURF_DEF_MAX = 250;
/** XDATA dizgisi (DXF'e kaçışlı yazılmış hâli ≤ 250 karakter: sığmazsa önce ad, sonra profil kısaltılır, en son ikisi atılır) */
export function encodeSurfDef(o) {
  const s = sanitizeSurfDef(o);
  if (!s) return '';
  let t = JSON.stringify(s);
  for (const k of ['n', 'p']) {
    while (surfDefDxfLength(t) > SURF_DEF_MAX && s[k]) {
      s[k] = s[k].slice(0, -1).trim();
      if (!s[k]) delete s[k];
      t = JSON.stringify(s);
    }
  }
  if (surfDefDxfLength(t) > SURF_DEF_MAX) { delete s.n; delete s.p; t = JSON.stringify(s); }
  return t;
}
export function decodeSurfDef(t) { try { return sanitizeSurfDef(JSON.parse(t)); } catch { return null; } }

/** Kotu boş bırakılmış yatay / eğik yüzeyin çalışma düzlemi [m]: pencerelerde alan içi yazıyla gösterilen değer (0 değildir) */
const DEFAULT_Z = 0.85;
/**
 * Çizim nesnesi geometrisi + tanım → CalcSurface (metre). geom: {loops: plan halkaları ({x,y,b}, çizim birimi)} ya da
 * {line: [[x0,y0],[x1,y1]]} (düşey). toM: çizim birimi → m.
 */
export function surfaceFromDef(def0, geom, { toM = 1, rules = DEFAULT_RULES, id = '', align = 'auto' } = {}) {
  const def = sanitizeSurfDef(def0);
  if (!def) throw new Error(t('Hesap yüzeyi tanımı geçersiz'));
  const sc = (l) => l.map((p) => ({ x: p.x * toM, y: p.y * toM, b: +(p.b ?? p.bulge ?? 0) || 0 }));
  const band = def.b != null ? def.b : def.r === 'room' ? rules.grid.edgeBand : 0;
  const meta = { id, name: def.n || '', role: def.r, edgeBand: band, spacing: def.s || 0, measure: def.m || 'auto', az: def.ma || 0, rho: def.rho ?? null,
    req: def.r === 'task' ? { Em: def.E ?? null, Uo: def.U ?? null } : null };
  if (def.o === 'v') {
    const ln = geom.line || (geom.loops?.[0] && geom.loops[0].length >= 2 ? [[geom.loops[0][0].x, geom.loops[0][0].y], [geom.loops[0][1].x, geom.loops[0][1].y]] : null);
    if (!ln) throw new Error(t('Düşey yüzey için iki noktalı doğru gerekli'));
    const z0 = def.z ?? 0;
    return verticalSurface({ ...meta, p0: [ln[0][0] * toM, ln[0][1] * toM], p1: [ln[1][0] * toM, ln[1][1] * toM], z0, z1: z0 + (def.h || 3), flip: def.f === -1 });
  }
  const loops = (geom.loops || []).map(sc);
  if (def.o === 'i') return inclinedSurface({ ...meta, loops, z0: def.z ?? DEFAULT_Z, slope: def.sl || 0, az: def.az || 0, facing: def.f === -1 ? 'down' : 'up' });
  return horizontalSurface({ ...meta, loops, z: def.z ?? DEFAULT_Z, facing: def.f === -1 ? 'down' : 'up', align });
}

/**
 * Görev alanı tanımından görev + yakın çevre + arka plan yüzeyleri (yatay, aynı kotta, görev ızgara hizasında).
 * room: mahal sınırı halkaları (çizim birimi) ya da null.
 * @returns {{surfaces: object[], req: object, regions: object}}
 */
export function taskSurfaces(def0, geom, room, { toM = 1, rules = DEFAULT_RULES, id = '' } = {}) {
  const def = sanitizeSurfDef(def0);
  if (!def || def.r !== 'task') throw new Error(t('Görev alanı tanımı değil'));
  if (def.o !== 'h') throw new Error(t('Yakın çevre / arka plan yalnız yatay görev alanında türetilir'));
  const sc = (l) => l.map((p) => ({ x: p.x * toM, y: p.y * toM, b: +(p.b ?? p.bulge ?? 0) || 0 }));
  const task = surfaceFromDef(def, geom, { toM, rules, id });
  const align = Math.atan2(task.U[1], task.U[0]);
  const req = taskRequirements({ Em: def.E, Uo: def.U }, rules);
  const band = def.sb ?? rules.surround.band, bg = def.bg ?? rules.background.band;
  const reg = deriveSurroundings((geom.loops || []).map(sc), room ? room.map(sc) : null, { band, bg });
  const mk = (loops, role, suffix) => (loops.length ? horizontalSurface({ loops, z: def.z ?? DEFAULT_Z, align, id: `${id}:${role}`, name: `${def.n || t('Görev')} — ${suffix}`, role, measure: def.m || 'auto', az: def.ma || 0, facing: def.f === -1 ? 'down' : 'up', rho: def.rho ?? null }) : null);
  task.req = req.task;
  const out = [task];
  const s1 = mk(reg.surround, 'surround', t('yakın çevre')); if (s1) { s1.req = req.surround; out.push(s1); }
  const s2 = mk(reg.background, 'background', t('arka plan')); if (s2) { s2.req = req.background; out.push(s2); }
  return { surfaces: out, req, regions: reg };
}
