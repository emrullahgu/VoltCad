// Parsel ölçüleri ve kimliği (rc.9): düzlem ve elipsoit alanı, kenar uzunlukları, köşe numaraları, öznitelik adlarından
// ada / parsel / il / ilçe / mahalle. Saf modül. Hesaplanan alan tapu alanı DEĞİLDİR: tapu alanı tescil belgesindedir.
//
// Kaynaklar:
//   Düzlem alanı: köşe koordinatlarıyla (Gauss / çapraz çarpım) alan.
//   Elipsoit alanı: Green teoremi, A = −∮ S(φ) dλ; S(φ) = ∫ M N cosφ dφ
//     = (b²/2)[ sinφ/(1 − e² sin²φ) + (1/2e) ln((1 + e sinφ)/(1 − e sinφ)) ]  (Snyder, USGS PP 1395, denklem 3-12 ile aynı büyüklük).
//     Kenar, verinin kendi sistemindeki doğru parçasıdır: düzlem sistemde grid doğrusu (kadastro sınırı), coğrafi sistemde
//     boylam-enlem doğrusu (RFC 7946 §3.1.1). Çizgi integrali 3 noktalı Gauss-Legendre.
//   Elipsoit uzunluğu: ∫ ds / k (k: izdüşümün nokta ölçeği); coğrafi sistemde kenarın ortasından geçen yerel TM ile.
import { t } from '../i18n.js';
import { crsOf, projectionOf, transverseMercator, toGeodetic, PROBE } from './crs.js';
import { transformPoints } from './datum.js';
import { crossState, ringsNested, signedArea } from './common.js';

const D = Math.PI / 180;
const GAUSS = [[0.5 - Math.sqrt(0.15), 5 / 18], [0.5, 8 / 18], [0.5 + Math.sqrt(0.15), 5 / 18]];

/** Ekvatordan φ enlemine kadar, 1 radyan boylam genişliğindeki elipsoit alanı (m²) */
function zoneArea(el, latRad) { return zoneAreaSin(el, Math.sin(latRad)); }
function zoneAreaSin(el, s) {
  const e = el.e;
  return el.b * el.b / 2 * (s / (1 - el.e2 * s * s) + Math.atanh(e * s) / e);
}

const { SIN, INV_SCALE, LX, LY } = PROBE, at = new Float64Array(4);
/**
 * TM halkasının elipsoit alanı (işaretli) ve istenirse kenar uzunlukları (lengths: Float64Array). İki integral aynı noktalardan
 * geçer: her nokta bir kez hesaplanır, köşe başına nesne üretilmez (100 000 köşeli parsel).
 */
function tmRing(s, p, lengths = null) {
  const el = s.ellipsoid, tm = projectionOf(s), n = p.length;
  tm.probe(p[0][0], p[0][1], at);
  const S0 = zoneAreaSin(el, at[SIN]);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[i + 1 < n ? i + 1 : 0], ax = a[0], ay = a[1], dx = b[0] - ax, dy = b[1] - ay;
    const L = Math.hypot(dx, dy), parts = Math.min(1000, Math.max(1, Math.ceil(L / 10000)));
    let len = 0;
    for (let k = 0; k < parts; k++) for (let j = 0; j < 3; j++) {
      const u = (k + GAUSS[j][0]) / parts, w = GAUSS[j][1] / parts;
      tm.probe(ax + u * dx, ay + u * dy, at);
      len += w * at[INV_SCALE];
      sum += (zoneAreaSin(el, at[SIN]) - S0) * (dx * at[LX] + dy * at[LY]) * w;
    }
    if (lengths) lengths[i] = L === 0 ? 0 : L * len;
  }
  return n < 3 ? NaN : -sum;
}

/**
 * Halkanın elipsoit üzerindeki işaretli alanı (m²; saat yönünün tersi artı). Hesaplanamazsa NaN.
 * @param {number[][]} p köşeler (kapanış köşesi yok)
 */
export function ellipsoidRingArea(crs, p) {
  const s = crsOf(crs);
  if (!s || p.length < 3) return NaN;
  if (s.kind === 'tm') return tmRing(s, p);
  const el = s.ellipsoid;
  const pts = s.kind === 'webmercator' ? p.map((q) => toGeodetic(s, q[0], q[1]).reverse()) : p;
  if (!pts.every((q) => Number.isFinite(toGeodetic(s.datum, q[0], q[1])[0]))) return NaN; // derece olamayacak değer
  const first = toGeodetic(s.datum, pts[0][0], pts[0][1]), S0 = zoneArea(el, first[0] * D);
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], dx = b[0] - a[0], dy = b[1] - a[1];
    if (Math.abs(dx) > 180) return NaN; // ±180° boylamını kesen kenar desteklenmez
    const parts = Math.min(1000, Math.max(1, Math.ceil(Math.hypot(dx, dy) / 0.1)));
    for (let k = 0; k < parts; k++) for (const [g, w] of GAUSS) {
      const y = a[1] + (k + g) / parts * dy;
      sum += (zoneArea(el, y * D) - S0) * dx * D * w / parts;
    }
  }
  return -sum;
}

const localTm = new Map(); // elipsoit → orta meridyeni 0 olan TM
/** İki köşe arasının elipsoit uzunluğu (m); crs bilinmiyorsa NaN */
export function ellipsoidLength(crs, a, b) {
  const s = crsOf(crs);
  if (!s) return NaN;
  let P = projectionOf(s), p = a, q = b;
  if (s.kind !== 'tm') { // yerel TM: ölçek kenar boyunca 1'e çok yakın
    const g = toGeodetic(s, a[0], a[1]), h = toGeodetic(s, b[0], b[1]);
    if (Math.abs(g[1] - h[1]) > 60) return NaN;
    P = localTm.get(s.ellipsoid);
    if (!P) localTm.set(s.ellipsoid, P = transverseMercator(s.ellipsoid, { cm: 0 }));
    const half = (h[1] - g[1]) / 2; // orta meridyen kenarın ortasındadır
    p = P.forward(g[0], -half); q = P.forward(h[0], half);
  }
  const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy), parts = Math.min(1000, Math.max(1, Math.ceil(L / 10000)));
  if (L === 0) return 0;
  let sum = 0;
  for (let k = 0; k < parts; k++) for (const [g, w] of GAUSS) {
    const u = (k + g) / parts;
    P.probe(p[0] + u * dx, p[1] + u * dy, at);
    sum += w / parts * at[INV_SCALE];
  }
  return L * sum;
}

/**
 * Çokgenin ölçüleri. Hesaplanamayan büyüklük null'dur ve nedeni notes içindedir.
 * @param {{rings: {points, hole, part}[]}} feature
 * @param {{crs?: string|null, planeCrs?: string|null, shift?: object}} o
 *   crs: verinin sistemi (null: bilinmiyor; düzlem ölçüleri dosya biriminde verilir, units null)
 *   planeCrs: düzlem ölçülerinin istendiği TM sistemi (coğrafi veride zorunlu); datum değişiyorsa shift gerekir
 * @returns {{units: 'm'|null, planeCrs, planeArea, planePerimeter, ellipsoidArea, ellipsoidPerimeter,
 *   sides: {ring, from, to, plane, ellipsoid}[], notes: string[]}}  ring / from / to: 1'den; alanlarda delikler düşülür.
 *   sides ilk okunduğunda kurulur. Kendini ya da birbirini kesen sınırda, dış sınırın dışında kalan delikte ve aynı türden iç içe halkalarda alan belirsizdir: iki alan da null
 */
export function measureParcel(feature, { crs = null, planeCrs = null, shift = null } = {}) {
  const s = crsOf(crs), notes = [], rings = feature.rings || [];
  let plane = rings.map((r) => r.points), target = s;
  if (!s) { notes.push(t('Koordinat sistemi bilinmiyor')); target = null; }
  else {
    target = planeCrs ? crsOf(planeCrs) : s;
    if (target?.kind !== 'tm') { plane = null; notes.push(t('Düzlem alanı için bir düzlem (TM) sistemi seçilmeli')); target = null; }
    else if (target !== s) {
      const r = plane.map((p) => transformPoints(p, s, target, { shift })), bad = r.find((q) => !q.ok);
      if (bad) { plane = null; target = null; notes.push(bad.problem); }
      else { plane = r.map((q) => q.points); for (const q of r) for (const n of q.notes) if (!notes.includes(n)) notes.push(n); }
    }
  }
  const nested = ringsNested(rings), crossed = nested && rings.length ? crossState(rings) : null, lengths = [], val = (v) => (Number.isFinite(v) ? v : null);
  let pa = 0, pp = 0, ea = 0, ep = 0;
  rings.forEach((r, k) => {
    const sg = r.hole ? -1 : 1, p = r.points;
    if (plane) pa += sg * Math.abs(signedArea(plane[k]));
    const n = p.length, q = plane?.[k], pl = new Float64Array(n).fill(NaN), el = new Float64Array(n).fill(NaN), tm = s?.kind === 'tm' && n > 0;
    ea += s ? sg * Math.abs(tm ? tmRing(s, p, el) : ellipsoidRingArea(s, p)) : NaN;
    for (let i = 0; i < n; i++) {
      const j = i + 1 < n ? i + 1 : 0;
      if (q) pl[i] = Math.hypot(q[j][0] - q[i][0], q[j][1] - q[i][1]);
      if (s && !tm) el[i] = ellipsoidLength(s, p[i], p[j]);
      pp += pl[i]; ep += el[i];
    }
    lengths.push([pl, el]);
  });
  if (!nested) { pa = ea = NaN; notes.push(t('Bir delik dış sınırın içinde değil ya da aynı türden iki sınır iç içe: alan hesaplanamadı')); }
  else if (crossed) { pa = ea = NaN; notes.push(crossed === 'cross' ? t('Sınır kendini ya da başka bir sınırı kesiyor: alan hesaplanamadı') : t('Kesişme denetimi bitirilemedi: alan hesaplanamadı')); }
  else if (s && !Number.isFinite(ea)) notes.push(t('Elipsoit alanı hesaplanamadı: koordinat bu sistemin sınırları dışında'));
  let sides = null;
  return {
    units: s ? 'm' : null, planeCrs: target?.id ?? null, planeArea: plane ? val(pa) : null, planePerimeter: val(pp), ellipsoidArea: val(ea), ellipsoidPerimeter: val(ep),
    get sides() { return sides ||= lengths.flatMap(([pl, el], k) => Array.from(pl, (v, i) => ({ ring: k + 1, from: i + 1, to: (i + 1) % pl.length + 1, plane: val(v), ellipsoid: val(el[i]) }))); },
    notes,
  };
}

/**
 * Köşe numaraları. Kural bu programın seçimidir (yönetmelik hükmü olarak alınmadı): kuzeybatıdaki köşeden (y − x en büyük)
 * başlayıp saat yönünde. start 'first': dosyadaki ilk köşe; direction 'file': dosyadaki sıra.
 * @returns {{no: string, x: number, y: number, index: number}[]} index: köşenin halkadaki asıl sırası (0'dan)
 */
export function numberVertices(points, { from = 1, prefix = '', start = 'northwest', direction = 'cw' } = {}) {
  const n = points.length;
  let i0 = 0;
  if (start === 'northwest') for (let i = 1; i < n; i++) {
    const a = points[i], b = points[i0], d = (a[1] - b[1]) - (a[0] - b[0]);
    if (d > 0 || (d === 0 && a[0] < b[0])) i0 = i;
  }
  const area = signedArea(points), step = direction !== 'file' && area !== 0 && (area < 0) !== (direction === 'cw') ? -1 : 1;
  return points.map((_, k) => { const index = (((i0 + step * k) % n) + n) % n; return { no: `${prefix}${from + k}`, x: points[index][0], y: points[index][1], index }; });
}

/** Ardışık yinelenen köşeleri çıkarır; kaç köşe çıktığı bildirilir. Özgün dizi değişmez. */
export function removeDuplicateVertices(points) {
  const out = points.filter((p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return { points: out, removed: points.length - out.length };
}

// ------------------------------------------------------------------ öznitelik adlarından parsel kimliği

/** Tanınan öznitelik adları (sadeleştirilmiş: küçük harf, Türkçe harf işaretsiz, yalnız harf ve rakam) */
export const PARCEL_KEYS = Object.freeze({
  ada: ['ada', 'adano', 'adanumarasi'],
  parsel: ['parsel', 'parselno', 'parselnumarasi'],
  il: ['il', 'iladi', 'ilad'],
  ilce: ['ilce', 'ilceadi', 'ilcead'],
  mahalle: ['mahalle', 'mahalleadi', 'mahallead', 'mahallekoy', 'mahallekoyadi'],
});
const PAIR_KEYS = ['adaparsel', 'adaparselno'];
const MAP = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
export const plainKey = (k) => String(k).replaceAll('İ', 'i').replaceAll('I', 'i').toLowerCase().replace(/[çğıöşüâîû]/g, (c) => MAP[c]).replace(/[^a-z0-9]/g, '');

/**
 * Öznitelik ADINA göre ada / parsel / il / ilçe / mahalle. Değere ya da nesne adına bakarak tahmin yapılmaz; tanınmayan null kalır.
 * @param {object} props
 * @returns {{ada, parsel, il, ilce, mahalle: {value: string, key: string, rule: string} | null, conflicts: string[]}}
 *   Aynı alan için farklı değerler varsa alan null kalır ve conflicts'te bildirilir.
 */
export function recogniseParcel(props) {
  const out = { ada: null, parsel: null, il: null, ilce: null, mahalle: null, conflicts: [] };
  const hits = { ada: [], parsel: [], il: [], ilce: [], mahalle: [] };
  for (const key of Object.keys(props || {})) {
    const raw = props[key];
    if (typeof raw !== 'string' && !Number.isFinite(raw)) continue;
    const value = String(raw).trim(), k = plainKey(key);
    if (!value) continue;
    if (PAIR_KEYS.includes(k)) {
      const m = /^(\d+)\s*[/-]\s*(\d+)$/.exec(value);
      if (m) for (const [f, v] of [['ada', m[1]], ['parsel', m[2]]]) hits[f].push({ value: v, key, rule: t('"{key}" alanı ada/parsel biçiminde', { key }) });
      continue;
    }
    for (const f of Object.keys(PARCEL_KEYS)) {
      if (PARCEL_KEYS[f].includes(k)) hits[f].push({ value, key, rule: t('alan adı "{key}"', { key }) });
      // DBF alan adları 10 harfte kesilir (ör. PARSELNUMA)
      else if (key.length === 10 && k.length >= 8 && PARCEL_KEYS[f].some((n) => n.length > k.length && n.startsWith(k))) hits[f].push({ value, key, rule: t('alan adı "{key}" (10 harfte kesilmiş)', { key }) });
    }
  }
  for (const f of Object.keys(hits)) {
    const h = hits[f];
    if (!h.length) continue;
    if (h.every((q) => q.value === h[0].value)) out[f] = h[0];
    else out.conflicts.push(t('Aynı bilgi için farklı değerler: {list}', { list: h.map((q) => `${q.key} = ${q.value}`).join('; ') }));
  }
  return out;
}
