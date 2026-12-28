// Oda modeli (Dalga 2d-L8): planda kapalı sınır + yükseklik, yansıtma katsayıları (tavan / duvar / döşeme, duvar başına
// özel ρ), açıklıklar (pencere / kapı / boşluk), engeller (mobilya, kolon: yükseltilmiş çokgen prizmalar) ve çalışma düzlemi.
// Saf mantık, DOM ve three.js bağımlılığı yok (toThree THREE nesnesini parametre olarak alır). UI: src/ext/room.js.
// Belge: docs/features/room.md
//
// Model (birim: metre, dünya koordinatı; plan halkaları düz dizi [x0, y0, x1, y1, …], saat yönünün tersine — CCW):
//   Room { id, name, ring, zF (döşeme kotu), H (döşemeden tavana net yükseklik), wp (çalışma düzlemi, döşemeden),
//          susp (armatür sarkması, tavandan), MF, rho {ceil, wall, floor}, wallRho[i] (i. duvar = ring'in i. kenarı),
//          wallNo[i] (i. iç duvarın kullanıcı numarası − 1 = çizim sırası; def.wr anahtarları bu numaradır),
//          openings [{wall, offset, w, sill, head, kind:'window'|'door'|'opening', tau, rho, name}],
//          obstacles [{ring, z0, h, rho, name}], profile }
//   Açıklık konumu: i. duvarın başlangıç köşesinden duvar boyunca offset [m], genişlik w, döşemeden denizlik (sill) ve
//   lento (head) kotları. Engel: döşemeden z0 kotundan h yüksekliğe yükseltilmiş plan çokgeni.
//
// Formüller:
//   Oda indeksi (lümen yöntemi; dikdörtgende k = L·W / (hm·(L+W)) ile aynı): k = 2·A / (hm·P),
//     hm = H − wp − susp (armatür düzleminin çalışma düzleminden yüksekliği). CIE 52 / CIE 40 lümen yöntemi tanımı.
//   Kullanım faktörü yaklaşığı (UF; L9 radyozite gelene kadar): doğrudan akı paylaşımı (fotometrinin akı kutuları; aşağı
//     akının çalışma düzlemi kotunda oda izine düşen kısmı → çalışma düzlemi, yukarı akı → tavan, kalan → duvarlar) +
//     eşdeğer dikdörtgen kutuda (aynı A ve P) üç yüzeyli karşılıklı yansıma (src/light/glare.js interreflect; Howell
//     C-11 paralel dikdörtgen biçim çarpanı ve karşılıklılık). UF = Φ_wp / Φ_lamba, Φ_wp = Φ_doğrudan + E_dolaylı · A.
//     Çalışma düzleminin altındaki boşluk döşeme yansıtması ρ_döşeme ile temsil edilir (boşluk eşdeğer yansıtması
//     hesaplanmaz); engeller UF'de yok sayılır. Bu bir YAKLAŞIKTIR; üretici UF tablosu ya da radyozite önceliklidir.
//   Etkin duvar yansıtması: alan ağırlıklı ρ̄_duvar = Σ ρ_i·A_i / Σ A_i (net duvar parçaları + açıklıklar kendi ρ'larıyla).
//
// Çıktılar: toPatches(room, maxSize) radyozite yamaları, toMeshData / toThree 3B görünüm, calcSurfaces otomatik hesap
// yüzeyleri (src/light/calcsurf.js), roomIndex / lumenFromRoom (src/lighting.js), utilisationFactor, windowsOf (gün ışığı
// modülünün ortak pencere nesnesi), occluder (illum.js doğrudan bileşen için görünürlük işlevi).
import { horizontalSurface, surfaceFromLoops3D, DEFAULT_RULES } from './calcsurf.js';
import { interreflect, fluxBins, fluxSplit } from './glare.js';
import { lampSets } from './illum.js';
import { lumenCalc } from '../lighting.js';
import { decimalSep, N_, t, tc } from '../i18n.js';
/** Parametreli hata: ileti kimliği (msgId) ve params taşınır — radyozite işçisinden gelen hata ana iş parçacığında yeniden çevrilir */
const tErr = (msg, params) => Object.assign(new Error(t(msg, params)), { msgId: msg, params });

const EPS = 1e-9;

/** Varsayılan yansıtma katsayıları — PROJE KABULÜDÜR (DIALux/Relux'ta da yaygın başlangıç: tavan 0,7, duvar 0,5, döşeme 0,2) */
export const DEFAULT_RHO = Object.freeze({ ceil: 0.7, wall: 0.5, floor: 0.2 });
/** Varsayılan oda değerleri (proje kabulü) */
export const ROOM_DEFAULTS = Object.freeze({ H: 3, wp: 0.85, zF: 0, susp: 0, MF: 0.8 });
export const OPENING_KINDS = Object.freeze({ window: tc('bina', 'Pencere'), door: t('Kapı'), opening: t('Boşluk (açık geçiş)') });
/** Açıklık türü varsayılanları (proje kabulü): denizlik / lento [m], ışık geçirgenliği τ, yansıtma ρ (camın / kapı kanadının) */
export const OPENING_DEFAULTS = Object.freeze({
  window: Object.freeze({ sill: 0.9, head: 2.1, tau: 0.7, rho: 0.1 }),
  door: Object.freeze({ sill: 0, head: 2.1, tau: 0, rho: 0.4 }),
  opening: Object.freeze({ sill: 0, head: 2.1, tau: 1, rho: 0 }),
});
const KIND_SHORT = { w: 'window', d: 'door', o: 'opening' };
const KIND_CODE = { window: 'w', door: 'd', opening: 'o' };

// ------------------------------------------------------------------ halka yardımcıları

/** İşaretli alan (CCW > 0); ilk köşeye göre — harita koordinatında basamak yitirmez */
export function signedArea(r) {
  let a = 0;
  for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; a += (r[i] - r[0]) * (r[j + 1] - r[1]) - (r[j] - r[0]) * (r[i + 1] - r[1]); }
  return a / 2;
}
export function perimeter(r) {
  let p = 0;
  for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; p += Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]); }
  return p;
}
/** Çift-tek kuralı ile nokta halka içinde mi */
export function pointInRing(r, x, y) {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
/** Halkanın alan ağırlık merkezi (ilk köşeye göre toplanır: harita koordinatında basamak yitirmez) */
export function ringCentroid(r) {
  let a = 0, cx = 0, cy = 0;
  const ox = r[0], oy = r[1];
  for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length;
    const xi = r[i] - ox, yi = r[i + 1] - oy, xj = r[j] - ox, yj = r[j + 1] - oy;
    const k = xi * yj - xj * yi;
    a += k; cx += (xi + xj) * k; cy += (yi + yj) * k;
  }
  if (Math.abs(a) < 1e-18) {
    let sx = 0, sy = 0; const n = r.length / 2;
    for (let i = 0; i < r.length; i += 2) { sx += r[i]; sy += r[i + 1]; }
    return [sx / n, sy / n];
  }
  return [ox + cx / (3 * a), oy + cy / (3 * a)];
}

/**
 * Halkayı temizler: sayı dışı değerleri reddeder, ardışık çakışık köşeleri ve kapanış tekrarını atar, CCW yapar.
 * @param {number[]|{x,y}[]|number[][]} ring  @returns {number[]} düz CCW halka
 */
export function cleanRing(ring, tol = 1e-7) { return cleanRingInfo(ring, tol).ring; }
/** cleanRing + yön bilgisi: reversed = girdi saat yönündeydi (CW) ve çevrildi */
export function cleanRingInfo(ring, tol = 1e-7) {
  let f = [];
  if (!Array.isArray(ring)) throw new Error(t('Halka bir dizi olmalı'));
  if (ring.length && typeof ring[0] === 'number') f = ring.slice();
  else for (const p of ring) { if (Array.isArray(p)) f.push(+p[0], +p[1]); else if (p && typeof p === 'object') f.push(+p.x, +p.y); }
  if (f.length % 2 || f.some((v) => !Number.isFinite(v))) throw new Error(t('Halka koordinatları geçersiz'));
  const out = [];
  for (let i = 0; i < f.length; i += 2) {
    const n = out.length;
    if (n && Math.hypot(f[i] - out[n - 2], f[i + 1] - out[n - 1]) <= tol) continue;
    out.push(f[i], f[i + 1]);
  }
  while (out.length >= 4 && Math.hypot(out[0] - out[out.length - 2], out[1] - out[out.length - 1]) <= tol) out.splice(-2, 2);
  if (out.length < 6) throw new Error(t('Halka en az 3 farklı köşe içermeli'));
  const a = signedArea(out);
  if (!(Math.abs(a) > 1e-12)) throw new Error(t('Halka alanı sıfır'));
  return a < 0 ? { ring: reverseRing(out), reversed: true } : { ring: out, reversed: false };
}
/** Yön çevirme (ilk köşe yerinde kalır: p0, pn−1, …, p1) */
export function reverseRing(r) {
  const o = [r[0], r[1]];
  for (let i = r.length - 2; i >= 2; i -= 2) o.push(r[i], r[i + 1]);
  return o;
}

/**
 * Köşe sayısı değişen sınırda duvar başına ρ: her yeni duvar, orta noktasına en yakın eski duvarın değerini alır.
 * was / now: çizim sırasındaki düz halkalar  @returns {object|undefined} yeni wr
 */
export function remapWallRho(wr, was, now) {
  const edges = (r) => { const R = cleanRingInfo(r), n = R.ring.length / 2; return Array.from({ length: n }, (_, i) => ({ no: R.reversed ? n - 1 - i : i, ...edgeOf(R.ring, i) })); };
  const old = edges(was), out = {};
  for (const w of edges(now)) {
    const x = (w.x0 + w.x1) / 2, y = (w.y0 + w.y1) / 2;
    let best = null, bd = Infinity;
    for (const o of old) {
      const u = Math.max(0, Math.min(o.L, (x - o.x0) * o.ux + (y - o.y0) * o.uy)), d = Math.hypot(o.x0 + o.ux * u - x, o.y0 + o.uy * u - y);
      if (d < bd - 1e-9) { bd = d; best = o; }
    }
    if (wr[best.no] != null) out[w.no] = wr[best.no];
  }
  return Object.keys(out).length ? out : undefined;
}

// ------------------------------------------------------------------ çizim nesnesi tanımları (XDATA ≤ 250 karakter)

const fin = (o, k, lo, hi, r, out = k) => { const v = +o?.[k]; if (o?.[k] !== '' && o?.[k] != null && Number.isFinite(v) && v >= lo && v <= hi) r[out] = v; };
const cleanName = (s, n = 40) => (typeof s === 'string' && s.trim() ? s.trim().replace(/[{}\\|]/g, '').slice(0, n) : null);
/** DXF 2004'e kaçışlı yazılmış uzunluk (yazdırılabilir ASCII dışı her UTF-16 birimi \U+XXXX = 7 karakter) */
export const dxfLength = (t) => String(t).length + 6 * (String(t).match(/[^\x20-\x7e]/g)?.length || 0);
const DEF_MAX = 250;
function fitDef(s, trimKeys) {
  let t = JSON.stringify(s);
  for (const k of trimKeys) {
    if (k === 'wr') {
      while (dxfLength(t) > DEF_MAX && s.wr && Object.keys(s.wr).length) {
        const ks = Object.keys(s.wr); delete s.wr[ks[ks.length - 1]];
        if (!Object.keys(s.wr).length) delete s.wr;
        t = JSON.stringify(s);
      }
      continue;
    }
    while (dxfLength(t) > DEF_MAX && s[k]) { s[k] = s[k].slice(0, -1).trim(); if (!s[k]) delete s[k]; t = JSON.stringify(s); }
  }
  return dxfLength(t) > DEF_MAX ? '' : t;
}

/**
 * Oda tanımı (kapalı polyline'ın _room alanı). Kısa alan adları: n ad, H yükseklik [m], wp çalışma düzlemi [m],
 * zf döşeme kotu [m], su sarkma [m], mf bakım faktörü, rc / rw / rf tavan / duvar / döşeme ρ, wr duvar başına ρ
 * ({"kenar no": ρ}), ao blok adından açıklık tanıma (0: kapalı), p profil başvurusu. Geçersizse null.
 */
export function sanitizeRoomDef(o) {
  if (!o || typeof o !== 'object') return null;
  const r = {};
  const n = cleanName(o.n); if (n) r.n = n;
  fin(o, 'H', 0.1, 1000, r); fin(o, 'wp', 0, 1000, r); fin(o, 'zf', -1e4, 1e4, r); fin(o, 'su', 0, 1000, r); fin(o, 'mf', 0.01, 1, r);
  fin(o, 'rc', 0, 0.99, r); fin(o, 'rw', 0, 0.99, r); fin(o, 'rf', 0, 0.99, r);
  if (r.H != null && r.wp != null && r.wp >= r.H) delete r.wp;
  if (o.wr && typeof o.wr === 'object' && !Array.isArray(o.wr)) {
    const wr = {};
    for (const [k, v] of Object.entries(o.wr).slice(0, 64)) if (/^\d{1,3}$/.test(k) && Number.isFinite(+v) && +v >= 0 && +v < 1 && v !== '' && v != null) wr[String(+k)] = +v;
    if (Object.keys(wr).length) r.wr = wr;
  }
  if (o.ao === 0 || o.ao === '0' || o.ao === false) r.ao = 0;
  const p = cleanName(o.p, 24); if (p) r.p = p;
  return r;
}
export function encodeRoomDef(o) { const s = sanitizeRoomDef(o); return s ? fitDef(s, ['n', 'p', 'wr']) : ''; }
export function decodeRoomDef(t) { try { return sanitizeRoomDef(JSON.parse(t)); } catch { return null; } }

/** Açıklık tanımı (_roomop): k tür (w/d/o), s denizlik, t lento [m, döşemeden], tau geçirgenlik, rho yansıtma, n ad */
export function sanitizeOpeningDef(o) {
  if (!o || typeof o !== 'object') return null;
  const k = KIND_SHORT[o.k] ? o.k : KIND_CODE[o.k] || 'w';
  const r = { k };
  fin(o, 's', 0, 1000, r); fin(o, 't', 0.01, 1000, r); fin(o, 'tau', 0, 1, r); fin(o, 'rho', 0, 0.99, r);
  if (r.s != null && r.t != null && r.t <= r.s) delete r.t;
  const n = cleanName(o.n); if (n) r.n = n;
  return r;
}
export function encodeOpeningDef(o) { const s = sanitizeOpeningDef(o); return s ? fitDef(s, ['n']) : ''; }
export function decodeOpeningDef(t) { try { return sanitizeOpeningDef(JSON.parse(t)); } catch { return null; } }

/** Engel tanımı (_roomob): z alt kot [m, döşemeden], h yükseklik [m], rho yansıtma, n ad */
export function sanitizeObstacleDef(o) {
  if (!o || typeof o !== 'object') return null;
  const r = {};
  fin(o, 'z', 0, 1000, r); fin(o, 'h', 0.001, 1000, r); fin(o, 'rho', 0, 0.99, r);
  if (!(r.h > 0)) r.h = 0.75;
  const n = cleanName(o.n); if (n) r.n = n;
  return r;
}
export function encodeObstacleDef(o) { const s = sanitizeObstacleDef(o); return s ? fitDef(s, ['n']) : ''; }
export function decodeObstacleDef(t) { try { return sanitizeObstacleDef(JSON.parse(t)); } catch { return null; } }

// ------------------------------------------------------------------ açıklıkların duvara bağlanması

/** i. kenar: başlangıç, birim yön, uzunluk */
export function edgeOf(ring, i) {
  const n = ring.length / 2, j = (i + 1) % n;
  const x0 = ring[2 * i], y0 = ring[2 * i + 1], x1 = ring[2 * j], y1 = ring[2 * j + 1];
  const L = Math.hypot(x1 - x0, y1 - y0);
  return { i, x0, y0, x1, y1, L, ux: (x1 - x0) / L, uy: (y1 - y0) / L };
}

/**
 * Plan noktalarını en yakın duvara bağlar: ağırlık merkezinin duvara uzaklığı ≤ tol olan en yakın kenar seçilir, noktaların
 * duvar doğrultusundaki izdüşümü [tmin, tmax] duvar boyuyla kırpılır.
 * @param {number[]} ring CCW halka [m] @param {number[][]} pts [[x, y], …] @returns {{wall, offset, w, dist}|null}
 */
export function attachToWall(ring, pts, { tol = 0.3, near = false } = {}) {
  if (!pts?.length) return null;
  let cx = 0, cy = 0;
  for (const p of pts) { cx += p[0]; cy += p[1]; }
  cx /= pts.length; cy /= pts.length;
  const n = ring.length / 2;
  let best = null;
  for (let i = 0; i < n; i++) {
    const E = edgeOf(ring, i);
    if (!(E.L > EPS)) continue;
    const t = (cx - E.x0) * E.ux + (cy - E.y0) * E.uy;
    const tc = Math.max(0, Math.min(E.L, t));
    const d = Math.hypot(E.x0 + E.ux * tc - cx, E.y0 + E.uy * tc - cy);
    if (d > tol + EPS) continue;
    let t0 = Infinity, t1 = -Infinity;
    for (const p of pts) { const s = (p[0] - E.x0) * E.ux + (p[1] - E.y0) * E.uy; t0 = Math.min(t0, s); t1 = Math.max(t1, s); }
    t0 = Math.max(0, t0); t1 = Math.min(E.L, t1);
    if (!(t1 - t0 > 1e-6)) continue;
    if (!best || d < best.dist - 1e-12) best = { wall: i, offset: t0, w: t1 - t0, dist: d };
  }
  return best || !near ? best : attachNear(ring, pts, tol);
}

/**
 * Blok eklemesi için yedek bağlama (near): ağırlık merkezi duvardan uzak olabilir (kapı kanadı + açılma yayı odanın içine
 * taşar). Her duvar için yalnızca duvara dik uzaklığı ≤ tol ve izdüşümü duvar boyunca [−tol, L + tol] içinde kalan noktalar
 * alınır; en az iki nokta ve sıfırdan büyük izdüşüm genişliği gerekir. En çok yakın noktası olan duvar, eşitlikte ortalama
 * uzaklığı en küçük olan seçilir.
 */
function attachNear(ring, pts, tol) {
  const n = ring.length / 2;
  let best = null;
  for (let i = 0; i < n; i++) {
    const E = edgeOf(ring, i);
    if (!(E.L > EPS)) continue;
    let t0 = Infinity, t1 = -Infinity, m = 0, ds = 0;
    for (const p of pts) {
      const dx = p[0] - E.x0, dy = p[1] - E.y0;
      const s = dx * E.ux + dy * E.uy;
      if (s < -tol - EPS || s > E.L + tol + EPS) continue;
      const d = Math.abs(dx * E.uy - dy * E.ux);
      if (d > tol + EPS) continue;
      t0 = Math.min(t0, s); t1 = Math.max(t1, s); m++; ds += d;
    }
    t0 = Math.max(0, t0); t1 = Math.min(E.L, t1);
    if (m < 2 || !(t1 - t0 > 1e-6)) continue;
    const dist = ds / m;
    if (!best || m > best.m || (m === best.m && dist < best.dist - 1e-12)) best = { wall: i, offset: t0, w: t1 - t0, dist, m };
  }
  return best && { wall: best.wall, offset: best.offset, w: best.w, dist: best.dist };
}

// ------------------------------------------------------------------ oda kurulumu

const clamp01 = (v, d) => (Number.isFinite(+v) && v !== '' && v != null && +v >= 0 && +v < 1 ? +v : d);

/**
 * Oda modeli kurar ve doğrular. Girdi metre cinsindendir.
 * @param {{ring, def?, id?, openings?: ({p0, p1, def}|{pts, def}|{wall, offset, w, ...})[], obstacles?: {ring, def}[]}} input
 * @returns {{room: object, warnings: string[]}}
 */
export function buildRoom(input = {}) {
  const def = sanitizeRoomDef(input.def || {}) || {};
  const warnings = [];
  const RI = cleanRingInfo(input.ring);
  const ring = RI.ring;
  const H = def.H ?? ROOM_DEFAULTS.H;
  let wp = def.wp ?? ROOM_DEFAULTS.wp;
  if (!(wp < H)) { warnings.push(t('Çalışma düzlemi ({wp} m) oda yüksekliğinden ({H} m) küçük olmalı — 0 alındı', { wp, H })); wp = 0; }
  const susp = def.su ?? ROOM_DEFAULTS.susp;
  const rho = { ceil: def.rc ?? DEFAULT_RHO.ceil, wall: def.rw ?? DEFAULT_RHO.wall, floor: def.rf ?? DEFAULT_RHO.floor };
  const nW = ring.length / 2;
  // Kullanıcı duvar numarası çizim sırasını izler (1. köşe → 2. köşe = 1. duvar). Saat yönünde çizilmiş sınır iç halkada
  // çevrildiğinden (p0, pn−1, …, p1) çizimdeki j. kenar iç halkanın n−1−j. kenarıdır. input.cw: halka çağıran tarafından
  // önceden çevrildi (çizim saat yönündeydi).
  const reversed = RI.reversed !== !!input.cw;
  const wallNo = Array.from({ length: nW }, (_, i) => (reversed ? nW - 1 - i : i));
  const wallRho = Array.from({ length: nW }, (_, i) => clamp01(def.wr?.[wallNo[i]], rho.wall));
  if (def.wr) for (const k of Object.keys(def.wr)) if (+k >= nW) warnings.push(t('Duvar {wall} yok (oda {n} duvarlı) — özel ρ yok sayıldı', { wall: +k + 1, n: nW }));
  const room = {
    id: input.id != null ? String(input.id) : '', name: def.n || input.name || t('Oda'), ring, zF: def.zf ?? ROOM_DEFAULTS.zF, H, wp, susp,
    MF: def.mf ?? ROOM_DEFAULTS.MF, rho, wallRho, wallNo, openings: [], obstacles: [], profile: def.p || null, autoOpenings: def.ao !== 0,
  };
  // açıklıklar
  const tol = input.tol ?? 0.3;
  for (const op of input.openings || []) {
    try { const o = normalizeOpening(room, op, { tol, warnings }); if (o) addOpening(room, o, warnings); else warnings.push(op?.def?.n ? t('Açıklık "{name}" hiçbir duvara bağlanamadı (duvara uzaklık > {tol} m)', { name: op.def.n, tol }) : t('Açıklık hiçbir duvara bağlanamadı (duvara uzaklık > {tol} m)', { tol })); } catch (err) { warnings.push(t('Açıklık: {message}', { message: err.message })); }
  }
  // engeller
  for (const ob of input.obstacles || []) {
    try {
      const d = sanitizeObstacleDef(ob.def || ob) || { h: 0.75 };
      const r = cleanRing(ob.ring);
      const [cx, cy] = ringCentroid(r);
      if (!pointInRing(ring, cx, cy)) { warnings.push(d.n ? t('Engel "{name}" oda dışında — atlandı', { name: d.n }) : t('Engel oda dışında — atlandı')); continue; }
      let z0 = d.z ?? 0, h = d.h;
      if (z0 >= H) { warnings.push(d.n ? t('Engel "{name}" tavanın üstünde — atlandı', { name: d.n }) : t('Engel tavanın üstünde — atlandı')); continue; }
      if (z0 + h > H + 1e-9) { warnings.push(d.n ? t('Engel "{name}" tavana kırpıldı', { name: d.n }) : t('Engel tavana kırpıldı')); h = H - z0; }
      room.obstacles.push({ ring: r, z0, h, rho: clamp01(d.rho, 0.5), name: d.n || t('Engel {n}', { n: room.obstacles.length + 1 }), src: ob.src ?? null });
    } catch (err) { warnings.push(t('Engel: {message}', { message: err.message })); }
  }
  return { room, warnings };
}

/** Kullanıcıya gösterilen 1'den başlayan duvar numarası (çizim sırası) */
export const wallLabel = (room, i) => (room.wallNo?.[i] ?? i) + 1;

function normalizeOpening(room, op, { tol, warnings = [] }) {
  const src = op.def || op;
  // saf API biçimi {wall, offset, w, kind: 'door'}: k yoksa kind tür olarak okunur
  const kRaw = src.k ?? src.kind ?? op.kind;
  if (kRaw != null && !KIND_SHORT[kRaw] && !KIND_CODE[kRaw]) warnings.push(t('Açıklık türü "{kind}" tanınmadı — pencere alındı', { kind: kRaw }));
  const d = sanitizeOpeningDef(src.k == null && kRaw != null ? { ...src, k: kRaw } : src) || { k: 'w' };
  const kind = KIND_SHORT[d.k];
  const D = OPENING_DEFAULTS[kind];
  let at;
  if (Number.isInteger(op.wall)) {
    const E = edgeOf(room.ring, op.wall);
    if (op.wall < 0 || op.wall >= room.ring.length / 2) throw new Error(t('duvar {wall} yok', { wall: op.wall + 1 }));
    const off = Math.max(0, +op.offset || 0), w = Math.min(E.L - off, +op.w || 0);
    if (!(w > 1e-6)) throw new Error(t('genişlik sıfır'));
    at = { wall: op.wall, offset: off, w };
  } else {
    const pts = op.pts || (op.p0 && op.p1 ? [op.p0, op.p1] : null);
    if (!pts) throw new Error(t('konum yok'));
    at = attachToWall(room.ring, pts, { tol });
    if (!at) return null;
  }
  let sill = d.s ?? op.sill ?? D.sill, head = d.t ?? op.head ?? D.head;
  const nm = d.n || op.name || OPENING_KINDS[kind];
  if (sill >= room.H) throw new Error(t('"{name}" denizliği ({sill} m) oda yüksekliğinde ya da üstünde (H {H} m) — atlandı', { name: nm, sill, H: room.H }));
  if (head > room.H) { warnings.push(t('"{name}" lentosu ({head} m) tavana ({H} m) kırpıldı', { name: nm, head, H: room.H })); head = room.H; }
  if (sill >= head) { warnings.push(t('"{name}" denizliği ({sill} m) lentodan ({head} m) yüksek — lento tavana ({H} m) alındı', { name: nm, sill, head, H: room.H })); head = room.H; }
  const tv = d.tau ?? op.tau;
  const tau = Number.isFinite(+tv) && tv !== '' && tv != null && +tv >= 0 && +tv <= 1 ? +tv : D.tau;
  return { ...at, sill, head, kind, tau, rho: clamp01(d.rho ?? op.rho, D.rho), name: d.n || op.name || OPENING_KINDS[kind], src: op.src ?? null };
}
function addOpening(room, o, warnings) {
  for (const q of room.openings) {
    if (q.wall !== o.wall) continue;
    const ou = Math.min(q.offset + q.w, o.offset + o.w) - Math.max(q.offset, o.offset);
    const ov = Math.min(q.head, o.head) - Math.max(q.sill, o.sill);
    if (ou > 1e-6 && ov > 1e-6) { warnings.push(t('"{name}" duvar {wall}\'de "{other}" ile çakışıyor — atlandı', { name: o.name, wall: wallLabel(room, o.wall), other: q.name })); return; }
  }
  room.openings.push(o);
}

// ------------------------------------------------------------------ ölçüler

/** Duvar listesi: plan uçları, uzunluk, içe bakan normal, ρ ve üzerindeki açıklıklar */
export function walls(room) {
  const n = room.ring.length / 2;
  const out = [];
  for (let i = 0; i < n; i++) {
    const E = edgeOf(room.ring, i);
    out.push({ i, no: wallLabel(room, i), p0: [E.x0, E.y0], p1: [E.x1, E.y1], L: E.L, dir: [E.ux, E.uy], nIn: [-E.uy, E.ux, 0], rho: room.wallRho[i], openings: room.openings.filter((o) => o.wall === i) });
  }
  return out;
}

/** Duvar dikdörtgeninden açıklıklar çıkarılmış parçalar (yerel u: duvar boyunca, v: döşemeden yukarı) */
export function wallPieces(L, H, openings = []) {
  const us = new Set([0, L]);
  for (const o of openings) { us.add(Math.max(0, Math.min(L, o.offset))); us.add(Math.max(0, Math.min(L, o.offset + o.w))); }
  const U = [...us].sort((a, b) => a - b);
  const cols = [];
  for (let k = 0; k + 1 < U.length; k++) {
    const ua = U[k], ub = U[k + 1];
    if (!(ub - ua > 1e-9)) continue;
    const um = (ua + ub) / 2;
    const cov = openings.filter((o) => o.offset < um && o.offset + o.w > um).map((o) => [Math.max(0, o.sill), Math.min(H, o.head)]).sort((a, b) => a[0] - b[0]);
    let v = 0;
    const vs = [];
    for (const [a, b] of cov) { if (a > v + 1e-9) vs.push([v, a]); v = Math.max(v, b); }
    if (H > v + 1e-9) vs.push([v, H]);
    cols.push({ ua, ub, vs });
  }
  // aynı v aralıklı bitişik sütunlar birleştirilir
  const rects = [];
  const open = new Map();
  for (const c of cols) {
    const keys = new Set();
    for (const [va, vb] of c.vs) {
      const key = `${va.toFixed(9)}:${vb.toFixed(9)}`;
      keys.add(key);
      const r = open.get(key);
      if (r && Math.abs(r.u1 - c.ua) < 1e-9) r.u1 = c.ub;
      else { const nr = { u0: c.ua, u1: c.ub, v0: va, v1: vb }; rects.push(nr); open.set(key, nr); }
    }
    for (const k of [...open.keys()]) if (!keys.has(k)) open.delete(k);
  }
  return rects;
}

/** Oda indeksi k = 2A / (hm·P) (dikdörtgende L·W / (hm·(L+W))); hm = H − wp − susp */
export function roomIndex(room, { hm = null } = {}) {
  const A = Math.abs(signedArea(room.ring)), P = perimeter(room.ring);
  const h = hm != null ? hm : room.H - room.wp - (room.susp || 0);
  if (!(h > 0)) throw new Error(t('Armatür düzlemi çalışma düzleminin üstünde olmalı (hm = H − wp − sarkma > 0)'));
  return (2 * A) / (h * P);
}

/** Özet ölçüler */
export function roomStats(room) {
  const A = Math.abs(signedArea(room.ring)), P = perimeter(room.ring);
  const hm = room.H - room.wp - (room.susp || 0);
  let Aop = 0, Awin = 0, Adoor = 0;
  for (const o of room.openings) { const a = o.w * (o.head - o.sill); Aop += a; if (o.kind === 'window') Awin += a; else if (o.kind === 'door') Adoor += a; }
  let Afoot = 0, Vob = 0;
  for (const b of room.obstacles) { const a = Math.abs(signedArea(b.ring)); Afoot += a; Vob += a * b.h; }
  const W = walls(room);
  let rhoWallEff = 0, Awall = 0;
  for (const w of W) {
    const ap = w.openings.reduce((s, o) => s + o.w * (o.head - o.sill), 0);
    rhoWallEff += w.rho * (w.L * room.H - ap); Awall += w.L * room.H;
    for (const o of w.openings) rhoWallEff += o.rho * o.w * (o.head - o.sill);
  }
  return {
    A, P, V: A * room.H, H: room.H, wp: room.wp, hm, k: hm > 0 ? (2 * A) / (hm * P) : null, nWalls: W.length,
    wallGross: Awall, wallNet: Awall - Aop, openingArea: Aop, windowArea: Awin, doorArea: Adoor, glazingRatio: A > 0 ? Awin / A : 0,
    obstacleFootprint: Afoot, obstacleVolume: Vob, rhoWallEff: Awall > 0 ? rhoWallEff / Awall : room.rho.wall,
  };
}

// ------------------------------------------------------------------ çokgen kırpma ve üçgenleme

/** Sutherland–Hodgman: halkayı eksene hizalı dikdörtgene kırpar (konkav konu halkasında alan / ağırlık merkezi doğrudur) */
export function clipRingRect(r, x0, y0, x1, y1) {
  let pts = [];
  for (let i = 0; i < r.length; i += 2) pts.push([r[i], r[i + 1]]);
  const edge = (inside, inter) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ia = inside(a), ib = inside(b);
      if (ia) { out.push(a); if (!ib) out.push(inter(a, b)); } else if (ib) out.push(inter(a, b));
    }
    pts = out;
  };
  const ix = (x) => (a, b) => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  const iy = (y) => (a, b) => [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y];
  edge((p) => p[0] >= x0, ix(x0)); if (!pts.length) return [];
  edge((p) => p[0] <= x1, ix(x1)); if (!pts.length) return [];
  edge((p) => p[1] >= y0, iy(y0)); if (!pts.length) return [];
  edge((p) => p[1] <= y1, iy(y1));
  return pts.length >= 3 ? pts.flat() : [];
}

/** Kulak kesme üçgenlemesi (basit çokgen, düz halka); üçlü indeks dizisi döner */
export function triangulate(ring) {
  const n = ring.length / 2;
  if (n < 3) return [];
  const ccw = signedArea(ring) > 0;
  const idx = Array.from({ length: n }, (_, i) => (ccw ? i : n - 1 - i));
  const X = (i) => ring[2 * i], Y = (i) => ring[2 * i + 1];
  const cross = (a, b, c) => (X(b) - X(a)) * (Y(c) - Y(a)) - (Y(b) - Y(a)) * (X(c) - X(a));
  const inTri = (p, a, b, c) => {
    const d1 = cross(a, b, p), d2 = cross(b, c, p), d3 = cross(c, a, p);
    return d1 >= -1e-12 && d2 >= -1e-12 && d3 >= -1e-12;
  };
  const tris = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n + 10) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const a = idx[(k + idx.length - 1) % idx.length], b = idx[k], c = idx[(k + 1) % idx.length];
      if (cross(a, b, c) <= 1e-14) continue; // içbükey ya da doğrusal
      let ok = true;
      for (const p of idx) { if (p === a || p === b || p === c) continue; if (inTri(p, a, b, c) && !(X(p) === X(a) && Y(p) === Y(a)) && !(X(p) === X(c) && Y(p) === Y(c))) { ok = false; break; } }
      if (!ok) continue;
      tris.push(a, b, c); idx.splice(k, 1); cut = true; break;
    }
    if (!cut) { // doğrusal köşe kaldı: kaldır ya da yelpaze ile bitir
      const k = idx.findIndex((b, j) => Math.abs(cross(idx[(j + idx.length - 1) % idx.length], b, idx[(j + 1) % idx.length])) <= 1e-14);
      if (k >= 0) { idx.splice(k, 1); continue; }
      for (let j = 1; j + 1 < idx.length; j++) tris.push(idx[0], idx[j], idx[j + 1]);
      return tris;
    }
  }
  if (idx.length === 3 && cross(idx[0], idx[1], idx[2]) > 1e-14) tris.push(idx[0], idx[1], idx[2]);
  return tris;
}

// ------------------------------------------------------------------ radyozite yamaları

const norm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };

/** Plandaki çokgen (delikli) yatay yamalara: ızgara hücresi ≤ maxSize, kırpılmış parça alanı ve ağırlık merkezi */
function planPatches(ring, holes, z, normalZ, maxSize, base, out) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); y0 = Math.min(y0, ring[i + 1]); y1 = Math.max(y1, ring[i + 1]); }
  const nx = Math.max(1, Math.ceil((x1 - x0) / maxSize - 1e-9)), ny = Math.max(1, Math.ceil((y1 - y0) / maxSize - 1e-9));
  const sx = (x1 - x0) / nx, sy = (y1 - y0) / ny;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const cx0 = x0 + i * sx, cy0 = y0 + j * sy, cx1 = i === nx - 1 ? x1 : cx0 + sx, cy1 = j === ny - 1 ? y1 : cy0 + sy;
    const piece = clipRingRect(ring, cx0, cy0, cx1, cy1);
    if (!piece.length) continue;
    let a = Math.abs(signedArea(piece));
    if (!(a > 1e-10)) continue;
    let [mx, my] = ringCentroid(piece);
    mx *= a; my *= a;
    for (const hr of holes) {
      const hp = clipRingRect(hr, cx0, cy0, cx1, cy1);
      if (!hp.length) continue;
      const ha = Math.abs(signedArea(hp));
      if (!(ha > 1e-12)) continue;
      const [hx, hy] = ringCentroid(hp);
      a -= ha; mx -= hx * ha; my -= hy * ha;
    }
    if (!(a > 1e-8)) continue;
    const verts = [];
    for (let k = 0; k < piece.length; k += 2) verts.push([piece[k], piece[k + 1], z]);
    if (normalZ < 0) verts.reverse();
    out.push({ ...base, id: `${base.surf}#${out.length}`, center: [mx / a, my / a, z], normal: [0, 0, normalZ], area: a, verts });
  }
}

/** Düşey dikdörtgen (plan p0→p1 doğrultusu, u0..u1 × v0..v1) yamalara */
function rectPatches(p0, dir, n, u0, u1, v0, v1, zBase, maxSize, base, out) {
  const nu = Math.max(1, Math.ceil((u1 - u0) / maxSize - 1e-9)), nv = Math.max(1, Math.ceil((v1 - v0) / maxSize - 1e-9));
  const su = (u1 - u0) / nu, sv = (v1 - v0) / nv;
  const P = (u, v) => [p0[0] + dir[0] * u, p0[1] + dir[1] * u, zBase + v];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = u0 + i * su, b = a + su, c = v0 + j * sv, d = c + sv;
    const verts = [P(a, c), P(b, c), P(b, d), P(a, d)];
    // köşe sırası normal yönünde saat tersine olacak şekilde
    const e1 = [verts[1][0] - verts[0][0], verts[1][1] - verts[0][1], 0], e2 = [0, 0, 1];
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], 0];
    if (cr[0] * n[0] + cr[1] * n[1] < 0) verts.reverse();
    const cu = (a + b) / 2, cv = (c + d) / 2;
    out.push({ ...base, id: `${base.surf}#${out.length}`, center: P(cu, cv), normal: n.slice(), area: su * sv, verts, uv: [a, c, b, d] });
  }
}

/**
 * Radyozite için yüzey yamaları (kenar ≤ maxSize [m]). Yüzeyler: döşeme (yukarı; zeminde duran engel izleri çıkarılır),
 * tavan (aşağı; tavana değen engel izleri çıkarılır), duvar parçaları (içe), açıklıklar (içe; tau ile), engel yüzeyleri
 * (üst, yanlar dışa, havada duranın altı).
 * @returns {{patches: Patch[], surfaces: {surf, kind, area, rho}[]}}
 *   Patch {id, surf, kind:'floor'|'ceiling'|'wall'|'opening'|'obstacle', center, normal, area, rho, tau?, verts, wall?, opening?, obstacle?}
 */
export function toPatches(room, maxSize = 0.5, { maxPatches = 200000 } = {}) {
  if (!(maxSize > 0) || !Number.isFinite(maxSize)) throw new Error(t('Yama boyutu > 0 olmalı'));
  const A = Math.abs(signedArea(room.ring)), P = perimeter(room.ring);
  const est = (A * 2) / (maxSize * maxSize) + (P * room.H) / (maxSize * maxSize);
  if (est > maxPatches) throw tErr(N_('Çok fazla yama (~{n}; en çok {max}) — yama boyutunu büyütün'), { n: Math.round(est), max: maxPatches });
  const out = [];
  const zF = room.zF, zC = room.zF + room.H;
  const onFloor = room.obstacles.filter((b) => b.z0 <= 1e-6).map((b) => b.ring);
  const toCeil = room.obstacles.filter((b) => b.z0 + b.h >= room.H - 1e-6).map((b) => b.ring);
  planPatches(room.ring, onFloor, zF, 1, maxSize, { surf: 'floor', kind: 'floor', rho: room.rho.floor }, out);
  planPatches(room.ring, toCeil, zC, -1, maxSize, { surf: 'ceiling', kind: 'ceiling', rho: room.rho.ceil }, out);
  for (const w of walls(room)) {
    for (const r of wallPieces(w.L, room.H, w.openings)) rectPatches(w.p0, w.dir, w.nIn, r.u0, r.u1, r.v0, r.v1, zF, maxSize, { surf: `wall:${w.i}`, kind: 'wall', rho: w.rho, wall: w.i }, out);
    w.openings.forEach((o) => {
      const k = room.openings.indexOf(o);
      rectPatches(w.p0, w.dir, w.nIn, o.offset, o.offset + o.w, o.sill, o.head, zF, maxSize, { surf: `opening:${k}`, kind: 'opening', rho: o.rho, tau: o.tau, openingKind: o.kind, wall: w.i, opening: k }, out);
    });
  }
  room.obstacles.forEach((b, k) => {
    const zb = zF + b.z0, zt = zF + b.z0 + b.h;
    if (b.z0 + b.h < room.H - 1e-6) planPatches(b.ring, [], zt, 1, maxSize, { surf: `obstacle:${k}:top`, kind: 'obstacle', rho: b.rho, obstacle: k }, out);
    if (b.z0 > 1e-6) planPatches(b.ring, [], zb, -1, maxSize, { surf: `obstacle:${k}:bottom`, kind: 'obstacle', rho: b.rho, obstacle: k }, out);
    const n = b.ring.length / 2;
    for (let i = 0; i < n; i++) {
      const E = edgeOf(b.ring, i);
      if (!(E.L > EPS)) continue;
      rectPatches([E.x0, E.y0], [E.ux, E.uy], [E.uy, -E.ux, 0], 0, E.L, 0, b.h, zb, maxSize, { surf: `obstacle:${k}:side${i}`, kind: 'obstacle', rho: b.rho, obstacle: k }, out);
    }
  });
  const surfaces = new Map();
  for (const p of out) {
    const s = surfaces.get(p.surf) || { surf: p.surf, kind: p.kind, area: 0, rho: p.rho, n: 0 };
    s.area += p.area; s.n++;
    surfaces.set(p.surf, s);
  }
  return { patches: out, surfaces: [...surfaces.values()] };
}

// ------------------------------------------------------------------ 3B görünüm

const greyOf = (rho) => { const g = 0.25 + 0.7 * Math.max(0, Math.min(1, rho)); return [g, g, g]; };
export const MESH_COLORS = { window: [0.55, 0.75, 0.95], door: [0.62, 0.45, 0.3], opening: [0.9, 0.9, 0.6], obstacle: [0.75, 0.62, 0.45] };

/**
 * Üçgen ağı verisi (three.js'siz): parçalar {key, color [r,g,b], opacity, positions: Float32Array (xyz × 3 / üçgen)}.
 * scale: metre → hedef birim (3B görünüm çizim biriminde: 1 / toM).
 */
export function toMeshData(room, { scale = 1, ceiling = true, openingsOpacity = 0.45 } = {}) {
  const parts = [];
  const put = (key, color, opacity, arr) => { if (arr.length) parts.push({ key, color, opacity, positions: Float32Array.from(arr, (v) => v * scale) }); };
  const zF = room.zF, zC = room.zF + room.H;
  const plan = (ring, z, up) => {
    const t = triangulate(ring), a = [];
    for (let k = 0; k < t.length; k += 3) {
      const ids = up ? [t[k], t[k + 1], t[k + 2]] : [t[k], t[k + 2], t[k + 1]];
      for (const i of ids) a.push(ring[2 * i], ring[2 * i + 1], z);
    }
    return a;
  };
  const quad = (a, P0, dir, u0, u1, z0, z1) => {
    const p = (u, z) => [P0[0] + dir[0] * u, P0[1] + dir[1] * u, z];
    const A = p(u0, z0), B = p(u1, z0), C = p(u1, z1), D = p(u0, z1);
    a.push(...A, ...B, ...C, ...A, ...C, ...D);
  };
  put('floor', greyOf(room.rho.floor), 1, plan(room.ring, zF, true));
  if (ceiling) put('ceiling', greyOf(room.rho.ceil), 0.35, plan(room.ring, zC, false));
  const byKind = { window: [], door: [], opening: [] };
  for (const w of walls(room)) {
    const a = [];
    for (const r of wallPieces(w.L, room.H, w.openings)) quad(a, w.p0, w.dir, r.u0, r.u1, zF + r.v0, zF + r.v1);
    put(`wall:${w.i}`, greyOf(w.rho), 1, a);
    for (const o of w.openings) quad(byKind[o.kind] || byKind.window, w.p0, w.dir, o.offset, o.offset + o.w, zF + o.sill, zF + o.head);
  }
  for (const [k, a] of Object.entries(byKind)) put(k, MESH_COLORS[k], k === 'door' ? 1 : openingsOpacity, a);
  room.obstacles.forEach((b, k) => {
    const zb = zF + b.z0, zt = zb + b.h;
    const a = plan(b.ring, zt, true);
    if (b.z0 > 1e-6) a.push(...plan(b.ring, zb, false));
    const n = b.ring.length / 2;
    for (let i = 0; i < n; i++) {
      const E = edgeOf(b.ring, i);
      if (E.L > EPS) quad(a, [E.x0, E.y0], [E.ux, E.uy], 0, E.L, zb, zt);
    }
    put(`obstacle:${k}`, MESH_COLORS.obstacle, 1, a);
  });
  return { parts };
}

/** three.js grubu (THREE dışarıdan verilir; ana pakete statik three girmesin). Malzeme: Lambert, iki yüzlü. */
export function toThree(room, THREE, opts = {}) {
  if (!THREE?.Group) throw new Error('toThree: THREE modülü gerekli');
  const g = new THREE.Group();
  g.name = `oda:${room.id || room.name}`;
  for (const p of toMeshData(room, opts).parts) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p.positions, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(p.color[0], p.color[1], p.color[2]), side: THREE.DoubleSide, transparent: p.opacity < 1, opacity: p.opacity, depthWrite: p.opacity >= 1 });
    const m = new THREE.Mesh(geo, mat);
    m.name = p.key;
    m.userData.roomPart = p.key;
    g.add(m);
  }
  return g;
}

// ------------------------------------------------------------------ hesap yüzeyleri (calcsurf.js)

/**
 * Oda için otomatik hesap yüzeyleri (CalcSurface, metre): çalışma düzlemi (rol 'room', kenar bandı EN 12464-1 kuralından;
 * çalışma düzlemini kesen engellerin izleri delik), tavan (aşağı bakan, ρ_tavan) ve her duvar (içe bakan, açıklıklar delik,
 * duvar ρ'su). Duvar / tavan ölçüsü 'auto' (yüzeye dik).
 */
export function calcSurfaces(room, { rules = DEFAULT_RULES, workplane = true, ceiling = true, wallSurfaces = true, holes = true } = {}) {
  const out = [];
  const zF = room.zF;
  const nm = room.name || t('Oda');
  const id = room.id || 'oda';
  if (workplane) {
    const cut = holes ? room.obstacles.filter((b) => b.z0 <= room.wp + 1e-9 && b.z0 + b.h > room.wp + 1e-9).map((b) => b.ring) : [];
    out.push(horizontalSurface({ loops: [room.ring, ...cut], z: zF + room.wp, id: `${id}:wp`, name: t('{name} — çalışma düzlemi', { name: nm }), role: 'room', edgeBand: rules.grid.edgeBand }));
  }
  if (ceiling) out.push(horizontalSurface({ loops: [room.ring], z: zF + room.H, facing: 'down', id: `${id}:tavan`, name: t('{name} — tavan', { name: nm }), role: 'free', rho: room.rho.ceil }));
  if (wallSurfaces) for (const w of walls(room)) {
    const P = (u, v) => [w.p0[0] + w.dir[0] * u, w.p0[1] + w.dir[1] * u, zF + v];
    const loops = [[P(0, 0), P(w.L, 0), P(w.L, room.H), P(0, room.H)]];
    if (holes) for (const o of w.openings) loops.push([P(o.offset, o.sill), P(o.offset + o.w, o.sill), P(o.offset + o.w, o.head), P(o.offset, o.head)]);
    out.push(surfaceFromLoops3D(loops, { normal: w.nIn, uHint: [w.dir[0], w.dir[1], 0], id: `${id}:duvar${w.no}`, name: t('{name} — duvar {wall}', { name: nm, wall: w.no }), role: 'free', orient: 'v', rho: w.rho }));
  }
  return out;
}

// ------------------------------------------------------------------ lümen yöntemi ve UF

/** src/lighting.js lumenCalc girdisi (halka metre, toM = 1) */
export function lumenParams(room) { return { ring: room.ring.slice(), toM: 1, H: room.H, wp: room.wp, susp: room.susp || 0 }; }

/**
 * Lümen yöntemi (lighting.js lumenCalc) + genel oda indeksi. k: genel oda indeksi 2A/(hm·P); kBox: sınır kutusundan
 * (dikdörtgen olmayan odada büyük çıkar, yalnız bilgi).
 * @param {{E, phi, P?, UF, MF?}} o
 */
export function lumenFromRoom(room, o) {
  const r = lumenCalc({ ...lumenParams(room), E: o.E, phi: o.phi, P: o.P || 0, UF: o.UF, MF: o.MF ?? room.MF });
  return { ...r, k: roomIndex(room) };
}

/** Aynı alan ve çevreli eşdeğer dikdörtgen (P² < 16A ise — daireye yakın oda — aynı alanlı kare) */
export function equivalentRect(A, P) {
  const s = P / 2, disc = s * s - 4 * A;
  if (disc < 0) { const a = Math.sqrt(A); return { X: a, Y: a, exact: false }; }
  const X = (s + Math.sqrt(disc)) / 2, Y = A / X;
  return { X, Y, exact: true };
}

/**
 * Kullanım faktörü yaklaşığı (bkz. dosya başı). scene: illum.prepareScene çıktısı, odanın armatürleri, MF = 1 ile hazırlanmış.
 * @returns {{UF, utilance, LOR, flux: {wp, ceil, wall}, direct, indirectWp, lampFlux, lumFlux, rhoEff, rect, k}}
 */
export function utilisationFactor(room, scene, { dC = 5, dG = 5, lampFlux = null } = {}) {
  if (!scene?.length) throw new Error(t('UF için odada armatür yok'));
  const A = Math.abs(signedArea(room.ring)), P = perimeter(room.ring);
  const zW = room.zF + room.wp;
  const Hh = room.H - room.wp;
  if (!(Hh > 0)) throw new Error(t('Oda yüksekliği çalışma düzleminden büyük olmalı'));
  const split = fluxSplit(scene, { ring: room.ring, zF: zW }, { dC, dG });
  // armatür ve lamba akıları
  const unit = new Map();
  let lum = 0, lamp = 0;
  for (const L of scene) {
    let u = unit.get(L.ph);
    if (u == null) { u = fluxBins({ ph: L.ph, k: 1 }, { dC, dG }).reduce((s, b) => s + b.w, 0); unit.set(L.ph, u); }
    const fl = u * L.k * (L.w ?? 1);
    lum += fl;
    const f0 = lampSets(L.ph)[0]?.flux;
    lamp += L.ph.absolute || !(f0 > 0) ? fl : L.k * f0 * (L.w ?? 1);
  }
  if (lampFlux > 0) lamp = lampFlux;
  if (!(lamp > 0)) throw new Error(t('Lamba akısı sıfır'));
  const st = roomStats(room);
  const rhoEff = { f: room.rho.floor, w: Math.min(0.99, st.rhoWallEff), c: room.rho.ceil };
  const rect = equivalentRect(A, P);
  const ir = interreflect({ X: rect.X, Y: rect.Y, Hh, rho: rhoEff, flux: split.flux });
  const Awp = rect.X * rect.Y;
  const indirectWp = ir.Eind[0] * Awp;
  const wpFlux = split.flux[0] + indirectWp;
  return {
    UF: wpFlux / lamp, utilance: lum > 0 ? wpFlux / lum : 0, LOR: lum / lamp, flux: { wp: split.flux[0], wall: split.flux[1], ceil: split.flux[2] },
    direct: split.flux[0], indirectWp, lampFlux: lamp, lumFlux: lum, rhoEff, rect, k: roomIndex(room), Eind: ir.Eind, approx: true,
  };
}

// ------------------------------------------------------------------ pencere nesnesi (gün ışığı ile ortak)

/**
 * Pencereler (ve isteğe bağlı diğer açıklıklar) 3B nesne olarak: {wall, name, kind, p0, p1 (plan), sill, head, w, area, tau,
 * nIn (içe normal), nOut, corners [[x,y,z]×4], zBottom, zTop}. Gün ışığı modülü (DF, FD bölgesi) bu nesneyi kullanır.
 */
export function windowsOf(room, { kinds = ['window'] } = {}) {
  const W = walls(room);
  return room.openings.filter((o) => kinds.includes(o.kind)).map((o) => {
    const w = W[o.wall];
    const a = [w.p0[0] + w.dir[0] * o.offset, w.p0[1] + w.dir[1] * o.offset];
    const b = [a[0] + w.dir[0] * o.w, a[1] + w.dir[1] * o.w];
    const z0 = room.zF + o.sill, z1 = room.zF + o.head;
    return {
      wall: o.wall, name: o.name, kind: o.kind, p0: a, p1: b, sill: o.sill, head: o.head, w: o.w, area: o.w * (o.head - o.sill), tau: o.tau, rho: o.rho,
      nIn: w.nIn.slice(), nOut: [-w.nIn[0], -w.nIn[1], 0], zBottom: z0, zTop: z1, corners: [[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]],
    };
  });
}

// ------------------------------------------------------------------ görünürlük (engeller, içbükey oda duvarları)

/** a→b doğru parçası ile c→d kesişiyor mu (uçlar hariç, iç kesişim) */
function segHit(ax, ay, bx, by, cx, cy, dx, dy) {
  const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-15) return false;
  const t = ((cx - ax) * sy - (cy - ay) * sx) / den, u = ((cx - ax) * ry - (cy - ay) * rx) / den;
  return t > 1e-7 && t < 1 - 1e-7 && u > -1e-9 && u < 1 + 1e-9;
}
function segCrossesRing(ax, ay, bx, by, r) {
  for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; if (segHit(ax, ay, bx, by, r[i], r[i + 1], r[j], r[j + 1])) return true; }
  return false;
}

/**
 * illum.js doğrudan bileşen görünürlük işlevi: (prep, x, y, z) → boolean. Armatür → nokta doğru parçası bir engel prizmasından
 * geçiyorsa ya da (içbükey odada) oda sınırını kesiyorsa ışık engellenir. Yüzeydeki noktalar kendi engellerine engellenmez.
 */
export function occluder(room, { walls: useWalls = true } = {}) {
  const obs = room.obstacles.map((b) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < b.ring.length; i += 2) { x0 = Math.min(x0, b.ring[i]); x1 = Math.max(x1, b.ring[i]); y0 = Math.min(y0, b.ring[i + 1]); y1 = Math.max(y1, b.ring[i + 1]); }
    return { ring: b.ring, zb: room.zF + b.z0, zt: room.zF + b.z0 + b.h, x0, y0, x1, y1 };
  });
  const convex = isConvex(room.ring);
  return (prep, px, py, pz) => {
    const ax = prep.x, ay = prep.y, az = prep.z;
    if (useWalls && !convex && segCrossesRing(ax, ay, px, py, room.ring)) return false;
    for (const o of obs) {
      // z aralığına düşen parametre aralığı
      let t0 = 1e-6, t1 = 1 - 1e-6;
      const dz = pz - az;
      if (Math.abs(dz) < 1e-12) { if (az <= o.zb || az >= o.zt) continue; } else {
        let ta = (o.zb - az) / dz, tb = (o.zt - az) / dz;
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (!(t1 > t0)) continue;
      }
      const sx = ax + (px - ax) * t0, sy = ay + (py - ay) * t0, ex = ax + (px - ax) * t1, ey = ay + (py - ay) * t1;
      if (Math.max(sx, ex) < o.x0 || Math.min(sx, ex) > o.x1 || Math.max(sy, ey) < o.y0 || Math.min(sy, ey) > o.y1) continue;
      const mx = (sx + ex) / 2, my = (sy + ey) / 2;
      if (pointInRing(o.ring, sx, sy) || pointInRing(o.ring, ex, ey) || pointInRing(o.ring, mx, my) || segCrossesRing(sx, sy, ex, ey, o.ring)) return false;
    }
    return true;
  };
}
export function isConvex(r) {
  const n = r.length / 2;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const a = i, b = (i + 1) % n, c = (i + 2) % n;
    const cr = (r[2 * b] - r[2 * a]) * (r[2 * c + 1] - r[2 * a + 1]) - (r[2 * b + 1] - r[2 * a + 1]) * (r[2 * c] - r[2 * a]);
    if (Math.abs(cr) < 1e-12) continue;
    const s = Math.sign(cr);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

// ------------------------------------------------------------------ blok adından açıklık tanıma

/** Kapı / pencere blok adı desenleri (Türkçe + İngilizce yaygın adlar; kullanıcı ayarıyla genişletilebilir) */
export const OPENING_BLOCK_PATTERNS = Object.freeze({
  window: /(PENCERE|WINDOW|FENSTER|\bPNC|\bWIN(?![A-Z])|VITRIN|VİTRİN)/i,
  door: /(KAPI|KAPİ|DOOR|\bTUR(?![A-Z])|\bDR\d|\bKP\d)/i,
  // kapı / pencereyle ilgili ELEKTRİK sembolleri (zil, diyafon, kontak, kilit, buton, sensör …) açıklık değildir
  exclude: /(ZIL|ZİL|BELL|D[IİY]{1,2}AFON|INTERCOM|INTERKOM|CONTACT|KONTAK|SENS|ALARM|K[Iİ]L[Iİ][TD]|(?<!B)LOCK|BUTON|BUTTON|SWITCH|ANAHTAR|OPENER|ACMA|AÇMA|OKUYUCU|READER|ACCESS|GECIS|GEÇİŞ|MAGNET|MANYET|MOTOR|DETECT|DEDEKT|KAMERA|CAMERA|PRIZ|PRİZ|SOCKET)/i,
});
/** Blok adı → 'window' | 'door' | null (özel desenler önce denenir: {window: RegExp|string, door: …}; yerleşik desenlerde
 *  elektrik sembolü dışlaması — KAPI_ZILI, DOOR_CONTACT … — uygulanır, özel desen dışlamayı aşar) */
export function classifyOpeningBlock(name, custom = null) {
  if (!name || typeof name !== 'string' || name.startsWith('*')) return null;
  for (const kind of ['window', 'door']) {
    const c = custom?.[kind];
    if (c) { try { if ((c instanceof RegExp ? c : new RegExp(c, 'i')).test(name)) return kind; } catch { /* geçersiz desen */ } }
  }
  if (OPENING_BLOCK_PATTERNS.exclude.test(name)) return null;
  if (OPENING_BLOCK_PATTERNS.window.test(name)) return 'window';
  if (OPENING_BLOCK_PATTERNS.door.test(name)) return 'door';
  return null;
}

/** Nokta kümesinin verilen açıdaki yönlü sınır dikdörtgeni (engel izi: blok eklemesi) → düz halka */
export function orientedFootprint(pts, angle = 0) {
  const c = Math.cos(angle), s = Math.sin(angle);
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const [x, y] of pts) { const u = x * c + y * s, v = -x * s + y * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  if (!(u1 - u0 > 1e-9 && v1 - v0 > 1e-9)) return null;
  const W = (u, v) => [u * c - v * s, u * s + v * c];
  return [...W(u0, v0), ...W(u1, v0), ...W(u1, v1), ...W(u0, v1)];
}

/** Kısa metin özeti (palet / rapor). area: yaylı sınırın tam alanı (yoksa duvar kirişlerinin alanı) */
export function describeRoom(room, fmt = (v, d = 2) => (+v).toFixed(d).replace('.', decimalSep()), area = null) {
  const s = roomStats(room);
  return t('{name}: A {A} m², H {H} m, k {k}, ρ {rc}/{rw}/{rf}, {nOpen} açıklık, {nObs} engel', { name: room.name, A: fmt(area ?? s.A), H: fmt(room.H), k: s.k != null ? fmt(s.k) : '—', rc: fmt(room.rho.ceil, 2), rw: fmt(room.rho.wall, 2), rf: fmt(room.rho.floor, 2), nOpen: room.openings.length, nObs: room.obstacles.length });
}
