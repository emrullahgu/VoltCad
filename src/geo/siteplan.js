// Vaziyet planı geometrisi (rc.9): harita koordinatlarının çizime yerleşimi, koordinat ağı, ölçek çubuğu, kuzey yönleri, parsel
// yazıları, köşe tablosu, yapı yaklaşma alanı ve sınıra uzaklıklar. Saf modül: DOM yok, ağ yok, komut yok; düz geometri ve metin döner.
//
// Birimler: girdi ve ölçüler GRID METRESİ (TM düzlemi). Grid uzunluğu arazi uzunluğu değildir: aradaki oran izdüşümün nokta
//   ölçeğidir (crs.js factors); elipsoit uzunluğu parcel.js'tedir. Noktalar [x, y] = [sağa, yukarı].
// "Kâğıt mm": 1:S ölçekli çizimde 1 mm = S/1000 m.
// Yaklaşma mesafeleri ve en küçük uzaklıklar PROJE GİRDİSİDİR (imar durumu, çap, kurum yazısı): burada hiçbir varsayılan değer ya
//   da yönetmelik değeri yoktur; boş girdi "kontrol edilemedi" sonucunu verir.
//
// Formüller (düzlem geometrisi; kaynaklar yalnız izdüşüm için crs.js'te):
//   Yerleşim: çizim = at + k R(θ) (grid − origin); k = birim / metre; R saat yönünün tersine. Tersi: R'nin devriği.
//   Kuzey: yaklaşım açısı γ, coğrafi kuzeyden saat yönüne grid kuzeyinin açısı (crs.js); çizimde grid kuzeyi 90° + θ, coğrafi
//     kuzey 90° + θ + γ yönündedir (x ekseninden saat yönünün tersine).
//   Noktanın doğru parçasına uzaklığı: dik ayak parametresi [0, 1] aralığına sınırlanır.
import { t, localeNum, numLocale } from '../i18n.js';
import { crsOf, projectionOf, toGeodetic } from './crs.js';
import { boxOf, crossState, findCrossings, pointInRing, ringInfo, ringInside, ringsNested, signedArea } from './common.js';
import { measureParcel, numberVertices } from './parcel.js';
import { curvedArea, curvedSetback, curvedSides, isCurved, ringSegs, segDistance, TOL, toLoop } from './arcs.js';
import { regionWinding } from '../region.js';

const D = Math.PI / 180;
const fail = (code, problem) => ({ ok: false, code, problem });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isPt = (p) => Array.isArray(p) && isNum(p[0]) && isNum(p[1]);
const plus = (p, v, k) => [p[0] + k * v[0], p[1] + k * v[1]], minus = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1], cross = (a, b) => a[0] * b[1] - a[1] * b[0], len = (v) => Math.hypot(v[0], v[1]);
/** Ölçü metni: büyük sayı da üslü yazılmaz, ondalık basamak sayısı sabittir */
function num(v, digits = 2, group = false) {
  const loc = numLocale(), s = localeNum(+v.toFixed(digits) || 0, loc, digits, group);
  if (!digits) return s;
  const sep = localeNum(1.5, loc, 1, false).replace(/\p{Nd}/gu, '')[0] || '.', i = s.lastIndexOf(sep), have = i < 0 ? 0 : s.length - i - 1;
  return (i < 0 ? s + sep : s) + localeNum(0, loc, 0, false).repeat(Math.max(0, digits - have));
}
const unchecked = () => t('kontrol edilemedi');

// ------------------------------------------------------------------ yerleşim

/** Çizim birimi → metre başına birim */
export const DRAWING_UNITS = Object.freeze({ mm: 1000, cm: 100, m: 1 });
const unitOk = (u) => typeof u === 'string' && Object.hasOwn(DRAWING_UNITS, u);

/** Dönüklüğün [cos, sin]'i; 90°'nin katlarında tam değer */
function turn(deg) {
  const q = ((deg % 360) + 360) % 360;
  return q % 90 === 0 ? [[1, 0], [0, 1], [-1, 0], [0, -1]][(q / 90) % 4] : [Math.cos(q * D), Math.sin(q * D)];
}

/**
 * Yerleşim kaydı: çizimle birlikte saklanacak düz, JSON'a yazılabilir tek nesne.
 * @param {{crs?: string|null, origin: [number, number], at?: [number, number], unit: 'mm'|'cm'|'m', rotation?: number}} o
 *   crs: düzlem (TM) sistemi ya da null (bilinmiyor: coğrafi kuzey verilemez);  origin: grid noktası (m);  at: origin'in çizimdeki
 *   yeri (çizim birimi);  rotation: grid'in çizimde saat yönünün tersine dönüklüğü (°)
 * @returns {{ok: true, placement} | {ok: false, code, problem}}
 */
export function makePlacement({ crs = null, origin, at = [0, 0], unit, rotation = 0 } = {}) {
  const s = crs === null ? null : crsOf(crs);
  if (crs !== null && s?.kind !== 'tm') return fail('crs', t('Yerleşim için bir düzlem (TM) sistemi seçilmeli'));
  if (!isPt(origin) || !isPt(at)) return fail('origin', t('Yerleşim noktasının koordinatı eksik ya da geçersiz'));
  if (!unitOk(unit)) return fail('unit', t('Çizim birimi mm, cm ya da m olmalı'));
  if (!isNum(rotation)) return fail('rotation', t('Dönüklük açısı geçersiz'));
  return { ok: true, placement: Object.freeze({ kind: 'geo-placement', version: 1, crs: s?.id ?? null, origin: Object.freeze([origin[0], origin[1]]), at: Object.freeze([at[0], at[1]]), unit, rotation }) };
}
/** Saklanmış kaydı denetleyip geri kurar; bilinmeyen sürüm okunmaz (tahmin edilmez) */
export function readPlacement(rec) {
  if (rec?.kind !== 'geo-placement' || rec.version !== 1) return fail('record', t('Yerleşim kaydı tanınmıyor'));
  return makePlacement(rec);
}
/** Noktaların kutusunun ortası, step metreye yuvarlı: büyük koordinatlar çizimde duyarlık yitirmesin diye; nokta yoksa null */
export function suggestOrigin(points, step = 100) {
  const b = boxOf((points || []).filter(isPt));
  return b[0] <= b[2] ? [Math.round((b[0] + b[2]) / 2 / step) * step, Math.round((b[1] + b[3]) / 2 / step) * step] : null;
}
/** Grid (m) → çizim birimi. Üçüncü değerin (yükseklik, m) yalnız birimi değişir */
export function toDrawing(pl, p) {
  const k = DRAWING_UNITS[pl.unit], [c, s] = turn(pl.rotation), u = p[0] - pl.origin[0], v = p[1] - pl.origin[1];
  const q = [pl.at[0] + k * (c * u - s * v), pl.at[1] + k * (s * u + c * v)];
  if (isNum(p[2])) q.push(p[2] * k);
  return q;
}
/** Çizim birimi → grid (m) */
export function toGrid(pl, q) {
  const k = DRAWING_UNITS[pl.unit], [c, s] = turn(pl.rotation), u = (q[0] - pl.at[0]) / k, v = (q[1] - pl.at[1]) / k;
  const p = [pl.origin[0] + (c * u + s * v), pl.origin[1] + (c * v - s * u)];
  if (isNum(q[2])) p.push(q[2] / k);
  return p;
}
/** Halkalar çizim koordinatında (öteki alanlar aynı) */
export const placeRings = (pl, rings) => rings.map((r) => ({ ...r, points: r.points.map((p) => toDrawing(pl, p)) }));

// ------------------------------------------------------------------ kuzey

const norm = (a) => { const v = ((a % 360) + 360) % 360; return v > 180 ? v - 360 : v; };
const direction = (angle) => ({ angle: norm(angle), dir: turn(angle) });
/** Yaklaşım açısı (°) ya da null */
function convergenceAt(crs, at) {
  const s = crsOf(crs);
  if (s?.kind !== 'tm' || !isPt(at)) return null;
  const [lat, lon] = toGeodetic(s, at[0], at[1]), g = projectionOf(s).factors(lat, lon).convergence;
  return Number.isFinite(g) ? g : null;
}
/**
 * Çizimde grid kuzeyi ve coğrafi kuzey. Manyetik kuzey verilmez (sapma modeli yok).
 * @param {number[]} at grid noktası (m): yaklaşım açısı yere göre değişir
 * @returns {{grid: {angle, dir}, true: {angle, dir}|null, convergence: number|null, texts: string[]}}
 *   angle: x ekseninden saat yönünün tersine (°);  dir: birim vektör
 */
export function northArrow(pl, at = pl.origin) {
  const g = convergenceAt(pl.crs, at);
  return {
    grid: direction(90 + pl.rotation), true: g === null ? null : direction(90 + pl.rotation + g), convergence: g,
    texts: [t('Grid kuzeyi'), g === null ? t('Coğrafi kuzey: {why}', { why: unchecked() }) : t('Coğrafi kuzey; yaklaşım açısı {v}°', { v: num(g, 4) })],
  };
}
/** Coğrafi kuzeyin çizimde yukarı bakması için gereken rotation (°); hesaplanamazsa null */
export function rotationForTrueNorth(crs, at) { const g = convergenceAt(crs, at); return g === null ? null : -g; }

// ------------------------------------------------------------------ koordinat ağı ve ölçek çubuğu

const pow10 = (n) => (n < 0 ? 1 / 10 ** -n : 10 ** n);
/** v'ye oranca en yakın yuvarlak değer: 1, 2, 5 × 10ⁿ ve 25, 250, … */
export function roundStep(v) {
  if (!(v > 0 && Number.isFinite(v))) return NaN;
  const e = Math.floor(Math.log10(v)), list = [1, 2, 5, 10].map((m) => m * pow10(e));
  if (e >= 1) list.push(25 * pow10(e - 1));
  return list.reduce((a, b) => (Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a));
}
const windowOk = (w) => Array.isArray(w) && w.length === 4 && w.every(isNum) && w[0] < w[2] && w[1] < w[3];
/** p noktasından d yönündeki doğrunun kutu içindeki parçası (Liang-Barsky) ya da null */
function clipLine(p, d, w) {
  let a = -Infinity, b = Infinity;
  for (let i = 0; i < 2; i++) {
    if (Math.abs(d[i]) < 1e-15) { if (p[i] < w[i] || p[i] > w[i + 2]) return null; continue; }
    const u = (w[i] - p[i]) / d[i], v = (w[i + 2] - p[i]) / d[i];
    a = Math.max(a, Math.min(u, v)); b = Math.min(b, Math.max(u, v));
  }
  return a < b ? [plus(p, d, a), plus(p, d, b)] : null;
}
/** Okunur yazı açısı: (−90, 90] */
const readable = (a) => { const v = norm(a); return v > 90 ? v - 180 : v <= -90 ? v + 180 : v; };

/**
 * Yuvarlak değerlerde koordinat ağı.
 * @param {{placement, scale: number, window: [minX, minY, maxX, maxY], style?: 'cross'|'line', spacingMm?: number, step?: number, crossMm?: number, max?: number}} o
 *   scale: 1:scale;  window: paftanın çizimdeki penceresi (çizim birimi);  spacingMm: istenen aralık (kâğıt mm; adım en yakın yuvarlak
 *   değere çekilir);  step: adımı (m) doğrudan verir;  max: çarpı ve çizgi sayısının sınırı
 * @returns {{ok: true, step, lines: {axis: 'x'|'y', value, from, to}[], crosses: {x, y, at, segments}[], labels: {axis, value, text, at, angle}[]} | {ok: false, code, problem}}
 *   axis 'x': sağa değeri sabit olan çizgi. Yerler çizim biriminde; x, y, value grid metresi. Yazı yeri, çizginin pencereye girdiği uçtur.
 */
export function coordinateGrid({ placement: pl, scale, window: w, style = 'cross', spacingMm = 100, step = null, crossMm = 5, max = 5000 } = {}) {
  if (!(isNum(scale) && scale > 0) || !windowOk(w)) return fail('window', t('Ölçek ya da pafta penceresi geçersiz'));
  const h = step === null ? roundStep(spacingMm * scale / 1000) : step;
  if (!(isNum(h) && h > 0)) return fail('step', t('Ağ aralığı geçersiz'));
  const b = boxOf([[w[0], w[1]], [w[2], w[1]], [w[2], w[3]], [w[0], w[3]]].map((q) => toGrid(pl, q)));
  const range = (lo, hi) => [Math.ceil(lo / h - 1e-9), Math.floor(hi / h + 1e-9)], [i0, i1] = range(b[0], b[2]), [j0, j1] = range(b[1], b[3]);
  const nx = Math.max(0, i1 - i0 + 1), ny = Math.max(0, j1 - j0 + 1), n = nx + ny + (style === 'cross' ? nx * ny : 0);
  if (!(n <= max)) return fail('count', t('Koordinat ağı çok sık: {n} öğe çıkıyor (sınır {max}); aralığı büyütün', { n, max }));
  // Bu büyüklükte sıra numarasına 1 eklemek ya da değeri yazmak bir sonrakini vermez: döngü ilerlemezdi
  if (![i0, i1, j0, j1].every((i) => Math.abs(i) < 1e14)) return fail('range', t('Koordinatlar bu ağ aralığı için çok büyük; yerleşimi ve birimi denetleyin'));
  const k = DRAWING_UNITS[pl.unit], [c, s] = turn(pl.rotation), ex = [c, s], ey = [-s, c], arm = crossMm * scale / 1000 * k / 2;
  const lines = [], crosses = [], labels = [], digits = Number.isInteger(h) ? 0 : 3, at = (i) => +(i * h).toPrecision(15);
  const add = (axis, value) => {
    const seg = clipLine(toDrawing(pl, axis === 'x' ? [value, pl.origin[1]] : [pl.origin[0], value]), axis === 'x' ? ey : ex, w);
    if (!seg) return;
    if (style === 'line') lines.push({ axis, value, from: seg[0], to: seg[1] });
    // Türk paftasında sağa değer Y, yukarı değer X harfiyle yazılır; çeviriler o dildeki haritacılık harfini kullanır
    labels.push({ axis, value, text: axis === 'x' ? t('Y={v}', { v: num(value, digits) }) : t('X={v}', { v: num(value, digits) }), at: seg[0], angle: readable((axis === 'x' ? 90 : 0) + pl.rotation) });
  };
  for (let i = i0; i <= i1; i++) add('x', at(i));
  for (let j = j0; j <= j1; j++) add('y', at(j));
  const e = 1e-9 * Math.max(1, ...w.map(Math.abs));
  if (style === 'cross') for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const x = at(i), y = at(j), q = toDrawing(pl, [x, y]);
    if (q[0] < w[0] - e || q[1] < w[1] - e || q[0] > w[2] + e || q[1] > w[3] + e) continue;
    crosses.push({ x, y, at: q, segments: [ex, ey].map((d) => [plus(q, d, -arm), plus(q, d, arm)]) });
  }
  return { ok: true, step: h, lines, crosses, labels };
}

/**
 * Ölçek çubuğu: maxMm'yi aşmayan, 4 ya da 5 eşit yuvarlak bölmeli en uzun çubuk; sol alt köşesi [0, 0].
 * @returns {{ok: true, step, length, boxes: {box: [minX, minY, maxX, maxY], filled}[], labels: {at, text}[], width} | {ok: false, code, problem}}
 *   step, length: m;  yerler ve width çizim biriminde
 */
export function scaleBar({ scale, unit, maxMm = 100, heightMm = 2 } = {}) {
  if (!(isNum(scale) && scale > 0 && isNum(maxMm) && maxMm > 0 && isNum(heightMm) && heightMm > 0)) return fail('scale', t('Ölçek geçersiz'));
  if (!unitOk(unit)) return fail('unit', t('Çizim birimi mm, cm ya da m olmalı'));
  const k = DRAWING_UNITS[unit], limit = maxMm * scale / 1000 * (1 + 1e-12), e0 = Math.floor(Math.log10(limit));
  let step = 0, n = 0;
  for (const parts of [5, 4]) for (let e = e0 - 1; e <= e0; e++) for (const m of [1, 2, 5]) {
    const v = m * pow10(e);
    if (v * parts <= limit && v * parts > step * n * (1 + 1e-12)) { step = v; n = parts; }
  }
  const km = step >= 1000, shown = km ? step / 1000 : step, digits = Math.max(0, -Math.floor(Math.log10(shown) + 1e-9)), h = heightMm * scale / 1000 * k, boxes = [], labels = [];
  for (let i = 0; i <= n; i++) {
    const v = num(shown * i, i ? digits : 0);
    if (i < n) boxes.push({ box: [step * i * k, 0, step * (i + 1) * k, h], filled: i % 2 === 0 });
    labels.push({ at: [step * i * k, h], text: i < n ? v : `${v} ${km ? 'km' : 'm'}` });
  }
  return { ok: true, step, length: step * n, boxes, labels, width: step * n * k };
}

// ------------------------------------------------------------------ parsel yazıları

/** Noktanın halkalara işaretli uzaklığı: içeride artı (tek-çift kuralı; delikler dışarıdır) */
function signedDistance(x, y, rings) {
  let inside = false, d2 = Infinity;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[j], b = r[i], dx = b[0] - a[0], dy = b[1] - a[1], px = x - a[0], py = y - a[1];
    if ((a[1] > y) !== (b[1] > y) && px < dx * py / dy) inside = !inside;
    const l2 = dx * dx + dy * dy, u = l2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / l2)) : 0, ex = px - u * dx, ey = py - u * dy;
    d2 = Math.min(d2, ex * ex + ey * ey);
  }
  return inside ? Math.sqrt(d2) : -Math.sqrt(d2);
}
/**
 * Yazı yeri: sınıra en uzak iç nokta (kutu boyunun binde biri duyarlıkla). Kareler dörde bölünerek aranır; merkezin uzaklığı + yarı
 * köşegen eldeki en iyiyi geçemiyorsa kare atılır. Çok parçalı parselde en büyük parça.
 * @returns {{at: number[], radius: number}|null} radius: o noktanın sınıra uzaklığı (m)
 */
export function labelPoint(rings) {
  const outer = rings.filter((r) => !r.hole && r.points.length > 2).map((r) => ({ r, a: Math.abs(signedArea(r.points)) })).sort((a, b) => b.a - a.a)[0];
  if (!(outer?.a > 0)) return null;
  const [ox, oy] = outer.r.points[0], pts = [outer.r, ...rings.filter((r) => r.hole && r.part === outer.r.part)].map((r) => r.points.map((p) => [p[0] - ox, p[1] - oy]));
  const b = boxOf(pts[0]), W = b[2] - b[0], H = b[3] - b[1], h0 = Math.max(Math.min(W, H), Math.max(W, H) / 50) / 2, goal = Math.max(W, H) / 1000, n = pts.reduce((s, r) => s + r.length, 0);
  const cell = (x, y, h) => { const d = signedDistance(x, y, pts); return { x, y, h, d, top: d + h * Math.SQRT2 }; };
  let list = [], best = null, work = 5e7;
  for (let x = b[0] + h0; x < b[2] + h0; x += 2 * h0) for (let y = b[1] + h0; y < b[3] + h0; y += 2 * h0) list.push(cell(x, y, h0));
  while (list.length) {
    for (const c of list) if (!best || c.d > best.d) best = c;
    if (work <= 0) break;
    const next = [];
    for (const c of list) if (c.h > 1e-6 * goal && (best.d <= 0 || c.top > best.d + goal)) for (const i of [-0.5, 0.5]) for (const j of [-0.5, 0.5]) next.push(cell(c.x + i * c.h, c.y + j * c.h, c.h / 2));
    work -= next.length * n;
    list = next.length > 5000 ? next.sort((p, q) => q.top - p.top).slice(0, 5000) : next;
  }
  return best.d > 0 ? { at: [best.x + ox, best.y + oy], radius: best.d } : null;
}

const sizeOk = (v) => isNum(v) && v > 0;
/**
 * Parsel yazısı. Tapu alanı yalnız kullanıcının yazdığı değerdir; hesaplanan alanla karşılaştırılır, biri yoksa yargı verilmez.
 * @param {{ada?, parsel?, deedArea?: number|null, area?: number|null, areaKind?: 'plane'|'ellipsoid', tolerance?: number|null}} o
 *   area: hesaplanan alan (measureParcel: planeArea ya da ellipsoidArea);  tolerance: kabul edilen fark (m²), proje girdisi
 * @returns {{title: string|null, lines: {kind, text}[], deed, area, difference, percent, status: 'within'|'over'|'unchecked'}}
 *   difference = hesaplanan − tapu (m²);  percent: tapu alanının yüzdesi
 */
export function parcelLabel({ ada = null, parsel = null, deedArea = null, area = null, areaKind = 'plane', tolerance = null } = {}) {
  const text = (v) => (v === null || v === undefined ? '' : String(v).trim()), a = text(ada), p = text(parsel), lines = [];
  const title = a && p ? `${a}/${p}` : p ? t('Parsel {no}', { no: p }) : a ? t('Ada {no}', { no: a }) : null;
  const deed = sizeOk(deedArea) ? deedArea : null, calc = sizeOk(area) ? area : null, m2 = (v) => `${num(v, 2, true)} m²`;
  if (title) lines.push({ kind: 'title', text: title });
  lines.push({ kind: 'deed', text: t('Tapu alanı (girilen): {v}', { v: deed === null ? '—' : m2(deed) }) });
  const shown = calc === null ? '—' : m2(calc);
  lines.push({ kind: 'area', text: areaKind === 'ellipsoid' ? t('Hesaplanan alan (elipsoit): {v}', { v: shown }) : t('Hesaplanan alan (düzlem): {v}', { v: shown }) });
  if (deed === null || calc === null) {
    lines.push({ kind: 'difference', text: t('Alan farkı: {v}', { v: unchecked() }) });
    return { title, lines, deed, area: calc, difference: null, percent: null, status: 'unchecked' };
  }
  const difference = calc - deed, percent = 100 * difference / deed, sign = difference > 0 ? '+' : '';
  lines.push({ kind: 'difference', text: t('Alan farkı: {v}', { v: `${sign}${m2(difference)} (${sign}${num(percent)} %)` }) });
  // 1 mm²: ikili sayıların çıkarma artığı, sınıra tam eşit farkı aşmış göstermesin
  const known = isNum(tolerance) && tolerance >= 0, status = !known ? 'unchecked' : Math.abs(difference) <= tolerance + 1e-6 ? 'within' : 'over';
  lines.push({ kind: 'status', text: !known ? t('Kabul edilen fark girilmedi: {v}', { v: unchecked() }) : status === 'within' ? t('Fark, girilen sınırın içinde ({v} m²)', { v: num(tolerance) }) : t('Fark, girilen sınırı aşıyor ({v} m²)', { v: num(tolerance) }) });
  return { title, lines, deed, area: calc, difference, percent, status };
}

/** Halkanın yazıldığı yönde iç taraf solda mı: dış sınır saat yönünün tersi, delik saat yönü */
const leftInside = (r) => (signedArea(r.points) > 0) !== !!r.hole;

/**
 * Kenar uzunluğu yazıları (yerler çizim koordinatında).
 * @param {{placement, scale, kind?: 'plane'|'ellipsoid', gapMm?: number, inside?: boolean, digits?: number}} o
 *   gapMm: yazının kenara uzaklığı (kâğıt mm);  inside: yazı parselin içinde
 * @returns {{ring, from, to, length: number|null, text, at, angle, out: number[]}[]} ring / from / to 1'den;  out: kenardan yazıya doğru birim vektör
 */
export function sideLabels(rings, { placement: pl, scale, kind = 'plane', gapMm = 2, inside = false, digits = 2 }) {
  const gap = gapMm * scale / 1000 * DRAWING_UNITS[pl.unit], left = rings.map(leftInside), out = [];
  if (isCurved(rings)) { // yay boyu ve yarıçapı; yazı yayın ortasında
    rings.forEach((r, k) => curvedSides(r).forEach((s, i) => {
      if (!(s.length > 0)) return;
      const c = turn(pl.rotation), w = inside ? -1 : 1, n = [w * (s.out[0] * c[0] - s.out[1] * c[1]), w * (s.out[0] * c[1] + s.out[1] * c[0])], m = toDrawing(pl, s.mid);
      out.push({ ring: k + 1, from: i + 1, to: (i + 1) % r.points.length + 1, length: s.length, text: num(s.length, digits) + (s.radius ? ` R=${num(s.radius, digits)}` : ''), at: plus(m, n, gap), angle: readable(Math.atan2(n[0], -n[1]) / D), out: n });
    }));
    return out;
  }
  for (const s of measureParcel({ rings }, { crs: pl.crs }).sides) {
    const p = rings[s.ring - 1].points, a = toDrawing(pl, p[s.from - 1]), b = toDrawing(pl, p[s.to - 1]), d = minus(b, a), L = len(d);
    if (!(L > 0)) continue; // yinelenen köşe
    const sg = left[s.ring - 1] === inside ? 1 : -1, n = [-d[1] / L * sg, d[0] / L * sg], v = kind === 'ellipsoid' ? s.ellipsoid : s.plane;
    out.push({ ring: s.ring, from: s.from, to: s.to, length: v, text: v === null ? unchecked() : num(v, digits), at: [(a[0] + b[0]) / 2 + gap * n[0], (a[1] + b[1]) / 2 + gap * n[1]], angle: readable(Math.atan2(d[1], d[0]) / D), out: n });
  }
  return out;
}
/**
 * Köşe tablosu; numaralar halkadan halkaya sürer. o: numberVertices seçenekleri (from, prefix, start, direction) ve digits
 * @returns {{columns: string[], rows: {no, ring, index, x, y, side, cells: string[]}[]}} side: tablodaki sonraki köşeye uzaklık (grid m);  index 0'dan
 */
export function vertexTable(rings, { digits = 2, from = 1, ...o } = {}) {
  const rows = [];
  let first = from;
  rings.forEach((r, k) => {
    const v = numberVertices(r.points, { ...o, from: first }), arcs = r.bulges && curvedSides(r);
    first += v.length;
    v.forEach((q, i) => {
      const e = v[(i + 1) % v.length], side = arcs ? arcs[e.index === (q.index + 1) % v.length ? q.index : e.index].length : Math.hypot(e.x - q.x, e.y - q.y);
      rows.push({ no: q.no, ring: k + 1, index: q.index, x: q.x, y: q.y, side, cells: [q.no, num(q.x, digits), num(q.y, digits), `${q.no}-${e.no}`, num(side, digits)] });
    });
  });
  return { columns: [t('Köşe no'), t('Y (sağa)'), t('X (yukarı)'), t('Kenar'), t('Uzunluk (m)')], rows };
}

// ------------------------------------------------------------------ yapı yaklaşma alanı

/** Kullanıcının mesafe yazacağı kenarlar. ring / side 0'dan; uzunluğu sıfır olan kenar (yinelenen köşe) verilmez */
export function setbackSides(rings) {
  return rings.flatMap((r, ring) => r.points.map((from, side) => { const to = r.points[(side + 1) % r.points.length]; return { ring, side, from, to, length: Math.hypot(to[0] - from[0], to[1] - from[1]) }; })).filter((s) => s.length > 0);
}
/** Kenar sayısı sınırı: kurulan bütün çizgiler birbiriyle karşılaştırılır */
export const SETBACK_MAX_SIDES = 600;
const SNAP = 1e-5, PROBE = 1e-6; // m: tek düğüm sayılan aralık (0,01 mm) ve bir çizginin iki yanına bakılan uzaklık

/**
 * Yapı yaklaşma alanı: parselden, her kenarın iç tarafında o kenarın mesafesi kadar çekilince kalan bölüm.
 *
 * Yasak bölge kenar kenar kurulup parselden çıkarılır (tek çizgi ötelemenin kendini kesme sorunu olmaz):
 *   1) kenarın iç tarafında d genişliğinde şerit;  2) kenarın ucunda d yarıçaplı daire dilimi (uçtan ölçülen gerçek uzaklık);
 *   3) corners 'sharp' ise köşe dolgusu: paralel çizgiler birbirine ya da parsel sınırına kadar uzatılır. Uzatma köşeden miter × d'den
 *      uzağa gidiyorsa yapılmaz, daire dilimi kalır.
 * Böylece iki biçimde de sonuçtaki her nokta, en yakın yerine parselden çıkmadan düz gidilebilen her kenara en az o kenarın mesafesi
 * kadar uzaktır. Aradan komşu arazi geçiyorsa (dar girintinin arkası) o kenarın mesafesi aranmaz; girintinin kendi kenarlarınınki
 * geçerlidir. Şerit ise düz ölçülür: araya giren girintinin ötesine de uzanır. Daire, dışına çizilen çokgenle
 * değiştirilir (en çok 1° adım): yaklaşıklık güvenli yandadır. Sayısal yuvarlama 0,01 mm düzeyindedir.
 * Yaylı parselde (rings[i].bulges) yasak bölge kenara d'den yakın yerin tamamıdır ve köşeler hep yuvarlaktır (arcs.js).
 * @param {{points, hole, bulges?}[]} rings grid metresi
 * @param {(number|null)[][]} distances distances[halka][kenar] (m);  0 geçerlidir (bitişik), boş (null) değer sonucu "kontrol edilemedi" yapar
 * @param {{corners?: 'sharp'|'round', miter?: number}} o
 * @returns {{status: 'ok'|'none'|'unchecked'|'error', pieces: {rings: {points, hole, part}[], area}[], area: number|null, message: string, missing: {ring, side}[]}}
 *   pieces büyükten küçüğe;  status 'none': yapı alanı kalmıyor
 */
export function setbackArea(rings, distances, { corners = 'sharp', miter = 4 } = {}) {
  const res = (status, message, extra = {}) => ({ status, pieces: [], area: status === 'none' ? 0 : null, message, missing: [], ...extra });
  const found = (pieces) => {
    if (!pieces.length) return res('none', t('Bu yaklaşma mesafeleriyle yapı alanı kalmıyor'));
    const area = pieces.reduce((s, p) => s + p.area, 0), v = num(area, 2, true);
    return res('ok', pieces.length > 1 ? t('Yapı yaklaşma alanı {n} parça, toplam {v} m²', { n: pieces.length, v }) : t('Yapı yaklaşma alanı {v} m²', { v }), { pieces, area });
  };
  const pts = rings.map((r) => r.points);
  if (!pts.length || pts.some((p) => p.length < 3 || !p.every(isPt) || !signedArea(p))) return res('error', t('Parsel sınırı alan oluşturmuyor'));
  const sides = setbackSides(rings), missing = [];
  for (const { ring, side } of sides) {
    const d = distances?.[ring]?.[side];
    if (d === null || d === undefined || d === '') missing.push({ ring, side });
    else if (!isNum(d) || d < 0) return res('error', t('{ring}. halkanın {side}. kenarında yaklaşma mesafesi geçersiz', { ring: ring + 1, side: side + 1 }));
  }
  if (missing.length) return res('unchecked', t('{n} kenarın yapı yaklaşma mesafesi girilmedi: {v}', { n: missing.length, v: unchecked() }), { missing });
  if (sides.length > SETBACK_MAX_SIDES) return res('error', t('Parselde çok fazla kenar var ({n}); sınır {max}', { n: sides.length, max: SETBACK_MAX_SIDES }));
  if (isCurved(rings)) {
    const pieces = curvedSetback(rings, distances)?.map((p) => ({ area: curvedArea(p), rings: p.map((r) => ({ ...r, part: 0 })) }));
    return pieces ? found(pieces) : res('unchecked', t('Yapı alanı hesaplanamadı: çizgiler çok sık ya da üst üste'));
  }
  const x = findCrossings(pts);
  if (!x.finished || x.hits.some((h) => h.kind !== 'touch')) return res('error', t('Parsel sınırı kendini kesiyor ya da üst üste biniyor: yapı alanı hesaplanamaz'));
  // Tek-çift kuralı dışarıdaki deliği arsa, delikteki deliği ada sayardı
  if (!ringsNested(rings)) return res('error', t('Bir delik dış sınırın içinde değil ya da aynı türden iki sınır iç içe: yapı alanı hesaplanamaz'));
  if (x.hits.length && crossState(rings, x)) return res('error', t('Parsel sınırı kendini kesiyor ya da üst üste biniyor: yapı alanı hesaplanamaz'));

  // İç taraf solda kalacak yönde, ilk köşeye indirgenmiş kenarlar: a → b, u yön, n iç dikme
  const [ox, oy] = pts[0][0], loops = rings.map((r, ri) => {
    const e = sides.filter((s) => s.ring === ri).map((s) => ({ a: [s.from[0] - ox, s.from[1] - oy], b: [s.to[0] - ox, s.to[1] - oy], L: s.length, d: distances[ri][s.side] }));
    if (!leftInside(r)) e.reverse().forEach((s) => { [s.a, s.b] = [s.b, s.a]; });
    for (const s of e) { s.u = [(s.b[0] - s.a[0]) / s.L, (s.b[1] - s.a[1]) / s.L]; s.n = [-s.u[1], s.u[0]]; }
    return e;
  });
  const bans = [];
  for (const e of loops) e.forEach((s, i) => {
    if (!(s.d > 0)) return;
    bans.push([s.a, s.b, plus(s.b, s.n, s.d), plus(s.a, s.n, s.d)]);
    for (const w of [1, -1]) endBans(e, i, w, corners === 'sharp', miter, bans);
  });
  const traced = subtract(loops.map((e) => e.map((s) => s.a)), bans), broken = () => res('error', t('Yapı alanı hesaplanamadı: çizgiler çok sık ya da üst üste'));
  if (!traced) return broken();
  const outer = traced.filter((p) => signedArea(p) > 0).map((p) => ({ info: ringInfo(p), holes: [] }));
  for (const h of traced.filter((p) => signedArea(p) < 0).map(ringInfo)) {
    const home = outer.filter((o) => ringInside(h, o.info)).sort((a, b) => a.info.area - b.info.area)[0];
    if (!home) return broken();
    home.holes.push(h);
  }
  const back = (p) => p.map(([a, b]) => [a + ox, b + oy]);
  const pieces = outer.map((o) => ({ area: o.info.area - o.holes.reduce((s, h) => s + h.area, 0), rings: [o.info, ...o.holes].map((q, i) => ({ points: back(q.points), hole: i > 0, part: 0 })) })).sort((a, b) => b.area - a.area);
  return found(pieces);
}

/** e halkasının i. kenarının ucundaki (w 1: sonu, −1: başı) köşe dolgusu ya da daire dilimi */
function endBans(e, i, w, sharp, miter, bans) {
  const n = e.length, at = (k) => e[(((i + w * k) % n) + n) % n], s = e[i], o = at(1), V = w > 0 ? s.b : s.a, d = s.d;
  const f = [w * s.u[0], w * s.u[1]], g = [w * o.u[0], w * o.u[1]], sin = w * cross(f, g), cos = dot(f, g); // f: uçtan dışarı, g: komşu boyunca; sin > 0: dışbükey köşe
  if (sharp && sin > 1e-9) { // çizgi, yükselen dışbükey sınır zinciri d yüksekliğine varana dek uzatılır
    const chain = [V];
    for (let k = 1, h = 0; k < n; k++) {
      const q = at(k), end = w > 0 ? q.b : q.a, start = chain[chain.length - 1], up = dot(minus(end, V), s.n);
      if (!(up > h) || (k > 1 && w * cross(at(k - 1).u, q.u) < 0)) break;
      if (up >= d) {
        const Q = plus(start, minus(end, start), (d - h) / (up - h));
        if (len(minus(Q, V)) > miter * d) break;
        bans.push([...chain, Q, plus(V, s.n, d)]);
        return;
      }
      chain.push(end); h = up;
    }
  } else if (sharp && sin < -1e-9 && o.d > 0) { // içbükey köşe: iki paralel çizginin kesiştiği M noktası; M·n₁ = d₁, M·n₂ = d₂
    const c = dot(s.n, o.n), M = plus(plus(V, s.n, (d - o.d * c) / (1 - c * c)), o.n, (o.d - d * c) / (1 - c * c)), m = minus(M, V);
    if (dot(m, f) >= 0 && dot(m, g) <= 0 && len(m) <= miter * Math.max(d, o.d)) {
      if (w > 0) bans.push([V, plus(V, s.n, d), M, plus(V, o.n, o.d)]);
      if (d <= o.d && o.L >= d) return; // daire dilimi, dolgu ile komşu şeridin içinde
    }
  }
  // Daire dilimi: dikmeden komşu kenara kadar, en çok yarım daire. Komşunun şeridi ya da dilimi örtüyorsa çizilmez
  const bend = Math.atan2(sin, cos), sweep = Math.min(Math.PI, Math.PI / 2 - bend);
  if (sweep <= 1e-9 || (d <= o.d && o.L >= d && (bend >= -1e-9 || (d === o.d && w < 0 && !sharp)))) return;
  const m = Math.max(1, Math.ceil(sweep / D - 1e-9)), R = d / Math.cos(sweep / m / 2), arc = [V, plus(V, s.n, d)];
  for (let k = 0; k < m; k++) { const q = (k + 0.5) * sweep / m; arc.push(plus(plus(V, s.n, R * Math.cos(q)), f, R * Math.sin(q))); }
  arc.push(plus(plus(V, s.n, d * Math.cos(sweep)), f, d * Math.sin(sweep)));
  bans.push(Object.assign(arc, { V, d }));
}

/**
 * Halkaların içi − yasak çokgenler. Bütün kenarlar kesişme yerlerinde bölünür ve SNAP içindeki noktalar tek düğümde birleştirilir;
 * yuvarlama yeni kesişme doğurabildiği için bölme, değişiklik kalmayana dek yinelenir (neredeyse doğrusal köşelerde SNAP'tan ince
 * şeritler böyle yok olur). Bir yanı serbest öteki yanı yasak olan parçalar sınırdır ve serbest yan solda kalacak yönde halkalara
 * bağlanır. Halkalar kapanmıyorsa null: yanlış alan verilmez.
 * Başka bir yasak çokgenin DEEP'ten derin içinde kalan kenar sınır olamaz: bölünmez, düğümü aranmaz (dead); çokgeni kapsama sınamasında kalır.
 */
function subtract(rings, bans) {
  const nodes = [], cells = new Map(), covered = coverIndex(bans);
  const node = (p) => { // en yakın düğüm; SNAP içinde yoksa yenisi
    const i = Math.round(p[0] / SNAP), j = Math.round(p[1] / SNAP);
    let best = -1, bd = SNAP;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const l = cells.get((i + a) * 1048583 + j + b); if (l) for (const k of l) { const d = len(minus(nodes[k], p)); if (d <= bd) { bd = d; best = k; } } } // anahtar çakışması zararsız: uzaklık sınanır
    if (best >= 0) return best;
    const key = i * 1048583 + j;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(nodes.length); nodes.push(p); return nodes.length - 1;
  };
  let polys = [...rings, ...bans].map((p) => {
    const dead = p.map((a, i) => covered(a, p[(i + 1) % p.length])), ids = p.map((a, i) => (dead[i] && dead[(i + p.length - 1) % p.length] ? nodes.push(a) - 1 : node(a)));
    return Object.assign(ids, { dead });
  });
  for (let pass = 0, again = true; again && pass < 6; pass++) { again = false; const next = split(polys, nodes, node); if (next.some((p, i) => p.length !== polys[i].length)) again = true; polys = next; }
  const shapes = polys.map((p) => p.map((k) => nodes[k])), snapped = shapes.slice(0, rings.length), blocks = shapes.slice(rings.length).filter((p) => p.length > 2), boxes = blocks.map(boxOf), inRings = ringIndex(snapped), near = boxIndex(boxes);
  const free = (p) => !covered(p, p) && inRings(p) && !near(p).some((i) => p[0] > boxes[i][0] && p[0] < boxes[i][2] && p[1] > boxes[i][1] && p[1] < boxes[i][3] && pointInRing(p, blocks[i]) > 0);
  const out = new Map(), seen = new Set(); // out: düğüm → çıkan kenarların varış düğümleri
  let count = 0;
  for (const path of polys) for (let i = 0; i < path.length; i++) {
    const u = path[i], v = path[(i + 1) % path.length], key = u < v ? u * 1e7 + v : v * 1e7 + u;
    if (path.dead[i] || u === v || seen.has(key)) continue;
    seen.add(key);
    const a = nodes[u], q = minus(nodes[v], a), k = PROBE / len(q), m = plus(a, q, 0.5), side = [-q[1] * k, q[0] * k], left = free(plus(m, side, 1));
    if (left === free(plus(m, side, -1))) continue;
    const [x, y] = left ? [u, v] : [v, u];
    if (!out.has(x)) out.set(x, []);
    out.get(x).push(y); count++;
  }
  const loops = [];
  for (const start of out.keys()) while (out.get(start).length) {
    let at = start, dir = null;
    const path = [];
    do {
      const list = out.get(at);
      if (!list?.length) return null;
      let pick = 0;
      if (dir && list.length > 1) { // en sola dönen: yalnız köşede değen parçalar ayrı halka olur
        const bend = (k) => { const v = minus(nodes[k], nodes[at]); return Math.atan2(cross(dir, v), dot(dir, v)); };
        for (let i = 1; i < list.length; i++) if (bend(list[i]) > bend(list[pick])) pick = i;
      }
      const to = list.splice(pick, 1)[0];
      count--; path.push(nodes[at]); dir = minus(nodes[to], nodes[at]); at = to;
    } while (at !== start);
    const clean = straighten(path);
    if (clean.length > 2 && Math.abs(signedArea(clean)) > 1e-4) loops.push(clean); // 1 cm² altı: yuvarlama artığı
  }
  return count ? null : loops;
}
/** Düğüm yollarının kenarlarını kesiştikleri ve değdikleri yerde böler → yeni düğüm yolları */
function split(polys, nodes, node) {
  const seg = [];
  polys.forEach((p, pi) => p.forEach((u, i) => {
    if (p.dead[i]) return;
    const v = p[(i + 1) % p.length], a = nodes[u], b = nodes[v];
    if (u !== v) seg.push({ pi, i, u, v, a, b, cut: [], lo: Math.min(a[0], b[0]) - SNAP, hi: Math.max(a[0], b[0]) + SNAP, y0: Math.min(a[1], b[1]) - SNAP, y1: Math.max(a[1], b[1]) + SNAP });
  }));
  seg.sort((p, q) => p.lo - q.lo);
  // e düğümü s kenarının üstündeyse (uçları dışında) kenar orada bölünür
  const touch = (k, s, d, l) => {
    if (k === s.u || k === s.v) return;
    const v = minus(nodes[k], s.a), u = dot(v, d) / (l * l);
    if (u > 0 && u < 1 && Math.abs(cross(d, v)) / l <= SNAP / 2) s.cut.push([u, k]);
  };
  for (let i = 0; i < seg.length; i++) {
    const p = seg[i], r = minus(p.b, p.a), rl = len(r);
    for (let j = i + 1; j < seg.length && seg[j].lo <= p.hi; j++) {
      const q = seg[j];
      if (q.y1 < p.y0 || q.y0 > p.y1) continue;
      const s = minus(q.b, q.a), sl = len(s), den = cross(r, s), w = minus(q.a, p.a);
      touch(q.u, p, r, rl); touch(q.v, p, r, rl); touch(p.u, q, s, sl); touch(p.v, q, s, sl);
      if (p.u === q.u || p.u === q.v || p.v === q.u || p.v === q.v || Math.abs(den) <= 1e-12 * rl * sl) continue;
      const u = cross(w, s) / den, v = cross(w, r) / den;
      if (u > 0 && u < 1 && v > 0 && v < 1) { const k = node(plus(p.a, r, u)); p.cut.push([u, k]); q.cut.push([v, k]); }
    }
  }
  const cuts = polys.map(() => new Map());
  for (const s of seg) if (s.cut.length) cuts[s.pi].set(s.i, s.cut.sort((a, b) => a[0] - b[0]));
  return polys.map((p, pi) => {
    if (p.clean && !cuts[pi].size) return p; // yinelenen düğümü yok, bölünmedi
    const out = [], dead = [], push = (k, off) => { if (out[out.length - 1] !== k) { out.push(k); dead.push(off); } else dead[dead.length - 1] = off; };
    p.forEach((u, i) => { if (u === p[(i + 1) % p.length]) return; push(u, p.dead[i]); for (const [, k] of cuts[pi].get(i) || []) push(k, false); });
    while (out.length > 1 && out[0] === out[out.length - 1]) { out.pop(); dead.pop(); }
    return Object.assign(out, { dead, clean: true });
  });
}
const DEEP = 1e-3; // m: düğüm kaymasından (SNAP) yüz kat büyük
/** Kutular → noktanın bulunduğu gözdeki kutuların sıra numaraları (verilen sırayla) */
function boxIndex(boxes) {
  const n = boxes.length;
  if (!n) return () => [];
  const sum = (k) => boxes.reduce((a, b) => a + b[k + 2] - b[k], 0) / n, all = boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
  const [w, h] = [0, 1].map((k) => Math.max(sum(k) / 2, (all[k + 2] - all[k]) / Math.max(1, Math.min(256, 2 * Math.sqrt(n))), 1e-9)), nx = Math.floor((all[2] - all[0]) / w) + 1, ny = Math.floor((all[3] - all[1]) / h) + 1;
  const cells = Array.from({ length: nx * ny }), none = [], X = (x) => Math.floor((x - all[0]) / w), Y = (y) => Math.floor((y - all[1]) / h);
  boxes.forEach((b, i) => { for (let y = Y(b[1]); y <= Y(b[3]); y++) for (let x = X(b[0]); x <= X(b[2]); x++) (cells[y * nx + x] ??= []).push(i); });
  return ([x, y]) => { const i = X(x), j = Y(y); return (i >= 0 && i < nx && j >= 0 && j < ny && cells[j * nx + i]) || none; };
}
/** a-b parçası tek bir dışbükey yasak çokgenin DEEP'ten derin içinde mi: kenarlarının yarı düzlemleri; daire diliminde iki yarıçap ve daire */
function coverIndex(bans) {
  const list = [];
  for (const p of bans) {
    const sg = Math.sign(signedArea(p)), n = p.length, edge = (i) => { const a = p[i], b = p[(i + 1) % n], v = minus(b, a), l = len(v); return [-v[1] * sg / l, v[0] * sg / l, a]; };
    if (!sg || p.some((a, i) => !(len(minus(p[(i + 1) % n], a)) > 0) || (!p.V && !(cross(minus(p[(i + 1) % n], a), minus(p[(i + 2) % n], p[(i + 1) % n])) * sg >= 0)))) continue;
    list.push({ box: boxOf(p), planes: (p.V ? [0, n - 1] : p.map((_, i) => i)).map(edge).map(([x, y, a]) => [x, y, x * a[0] + y * a[1] + DEEP]), V: p.V, r: p.V ? p.d - DEEP : 0 });
  }
  const size = (c) => (c.box[2] - c.box[0]) * (c.box[3] - c.box[1]);
  list.sort((a, b) => size(b) - size(a));
  const near = boxIndex(list.map((c) => c.box)), has = (c, x, y) => {
    if (c.V && !(c.r > 0 && (x - c.V[0]) ** 2 + (y - c.V[1]) ** 2 <= c.r * c.r)) return false;
    for (const q of c.planes) if (q[0] * x + q[1] * y < q[2]) return false;
    return true;
  };
  let last = null; // komşu parçalar çoğunlukla aynı çokgenin içindedir
  return (a, b) => {
    const inside = (c) => has(c, a[0], a[1]) && (a === b || has(c, b[0], b[1]));
    if (last && inside(last)) return true;
    for (const i of near(a)) if (inside(list[i])) { last = list[i]; return true; }
    return false;
  };
}
/** Nokta, halkaların tek-çift kuralına göre içinde mi; yalnız noktanın yüksekliğinden geçen kenarlara bakılır (pointInRing ile aynı işlem) */
function ringIndex(rings) {
  const n = rings.reduce((s, r) => s + r.length, 0), ys = rings.flat().map((p) => p[1]), y0 = ys.reduce((a, b) => Math.min(a, b)), y1 = ys.reduce((a, b) => Math.max(a, b)), m = Math.min(1024, n), at = (y) => Math.min(m - 1, Math.floor((y - y0) / (y1 - y0) * m) || 0), rows = Array.from({ length: m }, () => []);
  for (const r of rings) r.forEach((b, i) => { const a = r[(i + r.length - 1) % r.length]; for (let k = at(Math.min(a[1], b[1])), e = at(Math.max(a[1], b[1])); k <= e; k++) rows[k].push(a, b); });
  return (p) => {
    if (p[1] < y0 || p[1] > y1) return false;
    const l = rows[at(p[1])];
    let inside = false;
    for (let i = 0; i < l.length; i += 2) {
      const ax = l[i][0] - p[0], ay = l[i][1] - p[1], bx = l[i + 1][0] - p[0], by = l[i + 1][1] - p[1], c = ax * by - bx * ay;
      if (c === 0 && ax * bx <= 0 && ay * by <= 0) return rings.reduce((q, r) => (pointInRing(p, r) > 0 ? !q : q), false); // tam kenarın üstünde
      if ((ay > 0) !== (by > 0) && (c > 0) === (by > ay)) inside = !inside;
    }
    return inside;
  };
}
/** Doğrultuyu değiştirmeyen ara köşeleri atar */
function straighten(p) {
  const q = p.slice();
  for (let i = 0, kept = 0; q.length > 3 && kept < q.length;) {
    i %= q.length;
    const a = q[(i + q.length - 1) % q.length], b = q[i], c = q[(i + 1) % q.length], v = minus(c, a), L = len(v);
    if (L > 0 && Math.abs(cross(v, minus(b, a))) / L < SNAP && dot(minus(b, a), minus(c, b)) > 0) { q.splice(i, 1); kept = 0; } else { i++; kept++; }
  }
  return q;
}

// ------------------------------------------------------------------ sınıra uzaklık

/** p noktasının a-b parçasındaki en yakın yeri */
function nearestOn(p, a, b) {
  const d = minus(b, a), l2 = dot(d, d);
  return plus(a, d, l2 ? Math.max(0, Math.min(1, dot(minus(p, a), d) / l2)) : 0);
}
/**
 * Direk, kablo, trafo gibi öğelerin parsel sınırına uzaklığı ve en yakın yeri.
 * @param {{points, hole}[]} rings grid metresi
 * @param {{name?: string, points: number[][], closed?: boolean, required?: number|null}[]} objects tek nokta ya da kırık çizgi (closed: çevre,
 *   ör. trafo binası);  required: istenen en küçük uzaklık (m), proje girdisi
 * @returns {{name, distance: number|null, from, at, ring, side, where: 'inside'|'outside'|'crosses'|null, required, status: 'ok'|'short'|'unchecked', text}[]}
 *   from: öğedeki, at: sınırdaki en yakın yer;  ring / side 0'dan.  where 'crosses': öğe sınıra değiyor ya da onu kesiyor (uzaklık 0).
 *   status yalnız uzaklığı istenenle karşılaştırır (boşsa 'unchecked'); öğenin parselin dışında olduğunu where söyler.
 */
export function borderDistances(rings, objects) {
  const sides = setbackSides(rings), curved = isCurved(rings), segs = curved ? rings.map(ringSegs) : null;
  return objects.map((o) => {
    const pts = o.points, name = o.name ?? null;
    if (!Array.isArray(pts) || !pts.length || !pts.every(isPt) || !sides.length) return { name, distance: null, from: null, at: null, ring: null, side: null, where: null, required: null, status: 'unchecked', text: unchecked() };
    const own = pts.length === 1 ? [[pts[0], pts[0]]] : pts.slice(1).map((p, i) => [pts[i], p]);
    if (o.closed && pts.length > 2) own.push([pts[pts.length - 1], pts[0]]);
    let best = { d: Infinity };
    const offer = (from, at, s) => { const d = len(minus(from, at)); if (d < best.d) best = { d, from, at, ring: s.ring, side: s.side }; };
    for (const s of sides) for (const [a, b] of own) {
      if (curved) { const q = segDistance({ a, b, arc: null }, segs[s.ring][s.side]); offer(q.from, q.at, s); continue; }
      const r = minus(b, a), q = minus(s.to, s.from), w = minus(s.from, a), den = cross(r, q);
      if (den) { const u = cross(w, q) / den, v = cross(w, r) / den; if (u >= 0 && u <= 1 && v >= 0 && v <= 1) { const p = plus(a, r, u); offer(p, p, s); } }
      for (const p of [a, b]) offer(p, nearestOn(p, s.from, s.to), s);
      for (const p of [s.from, s.to]) offer(nearestOn(p, a, b), p, s);
    }
    let inside = false;
    for (const r of rings) if (curved ? regionWinding([toLoop(r, pts[0])], 0, 0) : pointInRing(pts[0], r.points) > 0) inside = !inside;
    const where = best.d <= (curved ? TOL : 1e-9) ? 'crosses' : inside ? 'inside' : 'outside', required = isNum(o.required) && o.required >= 0 ? o.required : null;
    const status = required === null ? 'unchecked' : best.d + 1e-9 >= required ? 'ok' : 'short', v = num(best.d, 2);
    const place = where === 'crosses' ? t('parsel sınırına değiyor ya da sınırı kesiyor') : where === 'inside' ? t('parselin içinde, sınıra {v} m', { v }) : t('parselin dışında, sınıra {v} m', { v });
    const check = status === 'unchecked' ? t('istenen uzaklık girilmedi: {v}', { v: unchecked() }) : status === 'ok' ? t('istenen {v} m sağlanıyor', { v: num(required) }) : t('istenen {v} m sağlanmıyor', { v: num(required) });
    return { name, distance: best.d, from: best.from, at: best.at, ring: best.ring, side: best.side, where, required, status, text: `${place}; ${check}` };
  });
}
