// Harita altlığı aritmetiği (rc.9): kullanıcının yazdığı adresten (XYZ, TMS, WMTS KVP, WMS 1.1.1 / 1.3.0) hangi karoların isteneceği,
// dünya dosyası (jgw / pgw / tfw) ve görüntünün koordinata oturtulması. Saf modül: DOM yok, AĞ YOK; istekler yalnız VERİ olarak döner.
//
// AĞ KURALI: burada üretilen adresleri çağıran hiçbir yer fetch / img.src / XHR ile doğrudan açamaz. Her istek dışa veri kapısından
//   (src/privacy/egress.js, createEgressGate) ve kullanıcının açık onayıyla (opt-in) geçmek zorundadır; hedef tanımı için gereken kökenler
//   source.origins'tedir. Karo adresi, parselin yerini sunucuya bildirir: onay metni bunu söylemelidir.
// Adresin içindeki anahtar istek için `url`de kalır ama metinlere ve günlüğe YALNIZ `shown` yazılır (displayUrl).
//
// Kaynaklar:
//   [T] OGC 07-057r7 (WMTS 1.0.0): KVP GetTile, 0,28 mm standart piksel, Ek E.4 GoogleMapsCompatible, 6.1 karo sıra / sütun formülleri.
//   [M] OGC 01-068r3 (WMS 1.1.1): SRS, BBOX her zaman x,y;  OGC 06-042 (WMS 1.3.0): CRS, BBOX sistemin EPSG eksen sırasıyla.
//   [O] OSGeo TMS: satırlar güneyden kuzeye sayılır: y_tms = 2^z − 1 − y_xyz.
//   [W] ESRI dünya dosyası: satırlar A, D, B, E, C, F;  x = A·sütun + B·satır + C, y = D·sütun + E·satır + F;  C, F sol üst pikselin MERKEZİ.
import { t, localeNum, numLocale } from '../i18n.js';
import { WEB_HALF, crsOf, toGeodetic } from './crs.js';
import { transformPoints } from './datum.js';
import { parseUrl } from '../privacy/egress.js';

const fail = (code, problem) => ({ ok: false, code, problem });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const isPt = (p) => Array.isArray(p) && isNum(p[0]) && isNum(p[1]);
const show = (v, digits = 2) => localeNum(+v.toFixed(digits), numLocale(), digits, false);

// ------------------------------------------------------------------ adres

export const MAX_URL = 2000;
const MASK = '•••', HOLDERS = '{z} {x} {y} {-y} {s}';
/** Değeri gizli olamayacak sorgu alanları; listede olmayan her alanın değeri metinlerde örtülür */
const OPEN_KEYS = new Set(['service', 'request', 'version', 'layer', 'layers', 'style', 'styles', 'format', 'tilematrixset', 'tilematrix', 'tilerow', 'tilecol', 'srs', 'crs', 'bbox', 'width', 'height', 'transparent', 'x', 'y', 'z']);
/** Açık değerde yeni bir alan başlatan ya da anahtara benzeyen parça varsa o da örtülür (LAYERS=a;key=…) */
const hideValue = (s) => (/[;?&=]|%(3b|26|3d|3f)/i.test(s) ? MASK : hideSegment(s));
/** Kendisinden sonraki yol parçası anahtar olan sözcükler */
const KEY_WORD = /^(api|access|map|user|subscription)?[-_]?(key|token|auth|secret|sig|signature|pass|password|pwd|anahtar|jeton|parola|sifre|session|id)$/i;
/** Açıkça genel olan yol parçaları: yer tutucu, sözcükler, sürüm ve karo sayıları, uzantı. Ötekiler (kısa anahtar da) örtülür */
function hidePath(s, before = '') {
  if (hideSegment(s) === MASK) return MASK;
  const rest = s.replace(/\{-?[xyzs]\}/g, '').replace(/\.[a-z][a-z0-9]{1,4}$/i, '');
  if (!rest) return s;
  if (KEY_WORD.test(before)) return MASK;
  let text; try { text = decodeURIComponent(rest); } catch { return MASK; }
  const parts = text.split(/[-_. ,:+]/), mixed = parts.filter((p) => p && !/^(\p{L}{1,24}|\d{1,9})$/u.test(p));
  return !mixed.length || (mixed.length === 1 && /^([a-z]{1,2}\d{1,3}|epsg\d{4,5})$/i.test(mixed[0])) ? s : MASK;
}
const hideSegment = (s) => (s.includes('@') || (/^[\w.~%=+-]{20,}$/.test(s) && /\d/.test(s) && /[a-z]/i.test(s)) || /^[\w~%=+-]{32,}$/.test(s) ? MASK : s);
/** Metinlerde gösterilecek adres: kullanıcı bilgisi atılır; tanınmayan sorgu değerleri ve yol parçaları örtülür */
export function displayUrl(url) {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#\\]+)([^?#]*)(\?[^#]*)?/i.exec(String(url ?? ''));
  if (!m) return MASK;
  const host = m[2].slice(m[2].lastIndexOf('@') + 1);
  if (!/^(\[[0-9a-f:.]+\]|[^:[\]]+)(:\d*)?$/i.test(host)) return MASK;
  const query = (m[4] || '').slice(1).split('&').filter(Boolean).map((p) => { const i = p.indexOf('='), k = i < 0 ? '' : p.slice(0, i); return i < 0 ? MASK : `${hideSegment(k)}=${OPEN_KEYS.has(k.toLowerCase()) ? hideValue(p.slice(i + 1)) : MASK}`; }).join('&');
  return `${m[1]}://${host}${m[3].split('/').map((s, i, l) => hidePath(s, l[i - 1])).join('/')}${query ? `?${query}` : ''}`;
}

/** Adresin genel denetimi → { problem } ya da { holders }: yer tutucular */
function checkAddress(url, allowHttp) {
  if (typeof url !== 'string' || !url) return { problem: t('Harita adresi boş') };
  if (url.length > MAX_URL) return { problem: t('Harita adresi çok uzun (sınır {max} karakter)', { max: MAX_URL }) };
  if (/[\u0000- \u007f- \\"<>^`|#]/.test(url)) return { problem: t('Harita adresinde boşluk, ters bölü, # ya da izin verilmeyen bir karakter var') };
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?]+)/i.exec(url);
  if (!m) return { problem: t('Harita adresi geçersiz') };
  const scheme = m[1].toLowerCase();
  if (scheme !== 'https' && !(scheme === 'http' && allowHttp)) return { problem: t('Harita adresi https:// ile başlamalı') };
  if (m[2].includes('@')) return { problem: t('Adreste kullanıcı adı ya da parola olamaz') };
  const holders = url.match(/\{[^{}]*\}/g) || [], known = HOLDERS.split(' ');
  if (holders.some((h) => !known.includes(h)) || /[{}]/.test(url.replace(/\{[^{}]*\}/g, ''))) return { problem: t('Adreste tanınmayan yer tutucu var; izin verilenler: {list}', { list: HOLDERS }) };
  if (/[{}]/.test(m[2].replaceAll('{s}', ''))) return { problem: t('Sunucu adında yalnız {name} yer tutucusu olabilir', { name: '{s}' }) };
  return { holders };
}
const fill = (url, v) => url.replace(/\{(-?[xyzs])\}/g, (_, k) => v[k]);

/** WMTS / WMS taban adresi + kendi alanlarımız: tabandaki aynı adlı alan (büyük-küçük harf ayrımsız) atılır, ötekiler kalır */
function withParams(base, params) {
  const i = base.indexOf('?'), own = new Set(params.map(([k]) => k.toLowerCase()).concat('srs', 'crs'));
  const name = (p) => { const k = p.split('=')[0]; try { return decodeURIComponent(k).toLowerCase(); } catch { return k.toLowerCase(); } };
  const kept = i < 0 ? [] : base.slice(i + 1).split('&').filter((p) => p && !own.has(name(p)));
  return `${i < 0 ? base : base.slice(0, i)}?${[...kept, ...params.map(([k, v]) => `${k}=${v}`)].join('&')}`;
}
/** Sorgu değeri; virgül ve iki nokta (EPSG:…, katman listesi) okunur kalır */
const enc = (v) => encodeURIComponent(v).replace(/%2C/gi, ',').replace(/%3A/gi, ':');

// ------------------------------------------------------------------ kaynak tanımı

const RAD = Math.PI / 180, PIXEL = 0.00028; // m [T]
/** Sistem biriminin metre karşılığı; derece için [T] 6.1: WGS84 ekvator yarıçapı × π / 180 */
const metresPerUnit = (s) => (s.kind === 'geographic' ? 6378137 * RAD : 1);
/**
 * WMS 1.3.0'da BBOX'ın eksen sırası: 'yx' = önce yukarı (enlem / kuzey).
 * Coğrafi sistemler enlem, boylam; TUREF ve ED50 3° dilimleri kuzey, doğu; UTM ve Web Mercator doğu, kuzey.
 * DİKKAT: 3° dilimlerin sırası EPSG kaydıyla karşılaştırılmadı (bellekten yazıldı); sunucuya uymuyorsa source.axis ile değiştirilir.
 */
export const epsgAxis = (crs) => { const s = crsOf(crs); return s && (s.kind === 'geographic' || (s.kind === 'tm' && s.width === 3)) ? 'yx' : 'xy'; };

const nameOk = (v, empty = false) => typeof v === 'string' && v.length <= 300 && (empty || v.trim() !== '') && !/\p{Cc}/u.test(v);
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;

/**
 * Kullanıcının yazdığı harita kaynağını denetler. Hiçbir şey sessizce düzeltilmez.
 * @param {object} input
 *   ortak: { kind: 'xyz'|'tms'|'wmts'|'wms', url, name? }
 *   xyz / tms: url kalıbı {z} {x} {y} ya da {-y} (alttan sayılan satır) ve sunucu adında {s};  subdomains: ['a', …] ya da 'abc';
 *     tileSize 256;  minZoom 0;  maxZoom 19
 *   wmts: layer, style 'default', format 'image/png', matrixSet 'GoogleMapsCompatible';  matrices yoksa Web Mercator düzeni ve
 *     matrixPrefix + z kimliği (minZoom, maxZoom, tileSize);  varsa crs ve matrices: [{id, scaleDenominator, topLeft: [x, y], tileWidth,
 *     tileHeight, matrixWidth, matrixHeight}]. topLeft burada [sağa, yukarı]'dır: yetenek belgesinde eksen sırası ters yazılmış olabilir.
 *   wms: version '1.1.1'|'1.3.0', layers, styles '', format 'image/png', crs, transparent true, axis 'xy'|'yx' (yoksa epsgAxis; 1.1.1'de 'xy'),
 *     maxSide 2048 (bir görüntünün en büyük kenarı, piksel)
 * @returns {{ok: boolean, source: object|null, problems: string[], shown: string}} shown: metinlerde gösterilecek adres
 */
export function checkSource(input, { allowHttp = false } = {}) {
  const o = input || {}, problems = [], shown = displayUrl(o.url), bad = (m) => { problems.push(m); };
  const done = (source) => (problems.length ? { ok: false, source: null, problems, shown } : { ok: true, source: Object.freeze({ ...source, kind: o.kind, name: nameOk(o.name) ? o.name : shown, url: o.url, shown }), problems, shown });
  if (!['xyz', 'tms', 'wmts', 'wms'].includes(o.kind)) { bad(t('Harita kaynağının türü bilinmiyor')); return done(); }
  const a = checkAddress(o.url, allowHttp);
  if (a.problem) { bad(a.problem); return done(); }
  const { tileSize = 256, minZoom = 0, maxZoom = 19 } = o, has = (h) => a.holders.includes(h);
  const originsOf = (urls) => { const l = urls.map((u) => parseUrl(u)?.origin); if (l.some((x) => !x)) bad(t('Harita adresi geçersiz')); return Object.freeze([...new Set(l)]); };
  const zooms = () => {
    if (!isInt(tileSize, 64, 4096)) bad(t('Karo boyu geçersiz'));
    if (!isInt(minZoom, 0, 30) || !isInt(maxZoom, 0, 30) || minZoom > maxZoom) bad(t('Yakınlaştırma aralığı geçersiz (0-30)'));
    return { crs: 'WEBMERC', tileSize, minZoom, maxZoom };
  };
  if (o.kind === 'xyz' || o.kind === 'tms') {
    const list = o.subdomains === undefined || o.subdomains === null ? [] : typeof o.subdomains === 'string' ? (o.subdomains.includes(',') ? o.subdomains.split(',').map((s) => s.trim()) : [...o.subdomains]) : o.subdomains;
    if (!has('{z}') || !has('{x}') || has('{y}') === has('{-y}')) bad(t('Karo adresinde {list} yer tutucuları olmalı', { list: '{z} {x} {y}' }));
    else if (o.kind === 'tms' && has('{-y}')) bad(t('TMS kaynağında satır zaten alttan sayılır; adreste {name} kullanın', { name: '{y}' }));
    if (!Array.isArray(list) || list.length > 36 || !list.every((s) => typeof s === 'string' && LABEL.test(s))) { bad(t('Alt alan adları geçersiz')); return done(); }
    if (has('{s}') !== list.length > 0) bad(t('Adresteki {name} ile alt alan adları birlikte verilmeli', { name: '{s}' }));
    const origins = originsOf((has('{s}') && list.length ? list : ['']).map((s) => fill(o.url, { s, x: 0, y: 0, '-y': 0, z: 0 })));
    return done({ ...zooms(), subdomains: Object.freeze([...list]), flip: o.kind === 'tms', origins });
  }
  if (a.holders.length) bad(t('WMTS ve WMS adresinde yer tutucu olamaz'));
  const origins = originsOf([o.url]), format = o.format ?? 'image/png';
  if (typeof format !== 'string' || !/^image\/[\w.+-]+(;\s?[\w.=+-]+)*$/.test(format)) bad(t('Görüntü biçimi geçersiz'));
  if (o.kind === 'wmts') {
    const { layer, style = 'default', matrixSet = 'GoogleMapsCompatible', matrixPrefix = '', matrices = null } = o;
    if (!nameOk(layer)) bad(t('Katman adı girilmeli'));
    if (!nameOk(style, true) || !nameOk(matrixSet) || !nameOk(matrixPrefix, true)) bad(t('Biçem ya da karo düzeni adı geçersiz'));
    const base = { layer, style, format, matrixSet, origins };
    if (matrices === null) return done({ ...base, ...zooms(), matrixPrefix, matrices: null });
    const s = crsOf(o.crs), good = (m) => m && nameOk(m.id) && isNum(m.scaleDenominator) && m.scaleDenominator > 0 && isPt(m.topLeft) && isInt(m.tileWidth, 1, 4096) && isInt(m.tileHeight, 1, 4096) && isInt(m.matrixWidth, 1, 2 ** 31) && isInt(m.matrixHeight, 1, 2 ** 31);
    if (!s) bad(t('Koordinat sistemi bilinmiyor'));
    if (!Array.isArray(matrices) || !matrices.length || matrices.length > 60 || !matrices.every(good)) { bad(t('Karo düzeni geçersiz')); return done(); }
    const rows = matrices.map(({ id, scaleDenominator, topLeft, tileWidth, tileHeight, matrixWidth, matrixHeight }) => Object.freeze({ id, scaleDenominator, topLeft: Object.freeze([topLeft[0], topLeft[1]]), tileWidth, tileHeight, matrixWidth, matrixHeight }));
    return done({ ...base, crs: s?.id, matrices: Object.freeze(rows.sort((p, q) => q.scaleDenominator - p.scaleDenominator)) });
  }
  const { version, layers, styles = '', transparent = true, maxSide = 2048 } = o, s = crsOf(o.crs);
  if (version !== '1.1.1' && version !== '1.3.0') bad(t('WMS sürümü 1.1.1 ya da 1.3.0 olmalı'));
  if (!nameOk(layers)) bad(t('Katman adı girilmeli'));
  if (!nameOk(styles, true)) bad(t('Biçem ya da karo düzeni adı geçersiz'));
  if (!s) bad(t('Koordinat sistemi bilinmiyor')); else if (!s.epsg) bad(t('Bu sistemin EPSG kodu yok; WMS isteği yazılamaz'));
  if (o.axis !== undefined && o.axis !== null && o.axis !== 'xy' && o.axis !== 'yx') bad(t('Eksen sırası xy ya da yx olmalı'));
  if (!isInt(maxSide, 64, 8192)) bad(t('Görüntü boyu sınırı geçersiz'));
  return done({ version, layers, styles, format, crs: s?.id, transparent: transparent !== false, axis: o.axis ?? (version === '1.3.0' ? epsgAxis(s) : 'xy'), maxSide, origins });
}

/** Üslü yazılmayan ondalık sayı */
const plain = (v, digits) => { const s = v.toFixed(digits); return s.includes('.') ? s.replace(/\.?0+$/, '').replace(/^-0$/, '0') : s; };

/** Tek karonun adresi. source: checkSource sonucu;  tile: { z, x, y } (y her zaman üstten sayılır) ya da özel WMTS düzeninde { matrix, x, y } */
export function tileUrl(source, { z, x, y, matrix = null }) {
  if (source.kind === 'xyz' || source.kind === 'tms') {
    const low = 2 ** z - 1 - y; // [O]
    return fill(source.url, { z, x, y: source.flip ? low : y, '-y': low, s: source.subdomains.length ? source.subdomains[(x + y) % source.subdomains.length] : '' });
  }
  return withParams(source.url, [['SERVICE', 'WMTS'], ['REQUEST', 'GetTile'], ['VERSION', '1.0.0'], ['LAYER', enc(source.layer)], ['STYLE', enc(source.style)], ['FORMAT', encodeURIComponent(source.format)],
    ['TILEMATRIXSET', enc(source.matrixSet)], ['TILEMATRIX', enc(matrix ?? `${source.matrixPrefix}${z}`)], ['TILEROW', y], ['TILECOL', x]]);
}
/** WMS GetMap adresi. bbox: [minX, minY, maxX, maxY] = [sağa, yukarı] sırasıyla; adresteki sırayı source.axis belirler */
export function wmsUrl(source, { bbox, width, height }) {
  const s = crsOf(source.crs), d = s.kind === 'geographic' ? 10 : 4, b = bbox.map((v) => plain(v, d)), v13 = source.version === '1.3.0';
  return withParams(source.url, [['SERVICE', 'WMS'], ['REQUEST', 'GetMap'], ['VERSION', source.version], ['LAYERS', enc(source.layers)], ['STYLES', enc(source.styles)], [v13 ? 'CRS' : 'SRS', `EPSG:${s.epsg}`],
    ['BBOX', (source.axis === 'yx' ? [b[1], b[0], b[3], b[2]] : b).join(',')], ['WIDTH', width], ['HEIGHT', height], ['FORMAT', encodeURIComponent(source.format)], ['TRANSPARENT', source.transparent ? 'TRUE' : 'FALSE']]);
}

// ------------------------------------------------------------------ karo planı

/** Bir plandaki istek ve piksel sayısının kendi sınırları; çağıran daha büyüğünü isteyemez */
export const TILE_LIMITS = Object.freeze({ maxTiles: 1000, maxPixels: 2e8 });
/** Kaynağın düzeyleri, kabadan inceye: { id, z, res (birim / piksel), x0, y0 (sol üst), tw, th, nx, ny } */
function levelsOf(source) {
  if (source.matrices) {
    const u = metresPerUnit(crsOf(source.crs));
    return source.matrices.map((m, z) => ({ id: m.id, z, res: m.scaleDenominator * PIXEL / u, x0: m.topLeft[0], y0: m.topLeft[1], tw: m.tileWidth, th: m.tileHeight, nx: m.matrixWidth, ny: m.matrixHeight })); // [T]
  }
  const out = [];
  for (let z = source.minZoom; z <= source.maxZoom; z++) out.push({ id: null, z, res: 2 * WEB_HALF / source.tileSize / 2 ** z, x0: -WEB_HALF, y0: WEB_HALF, tw: source.tileSize, th: source.tileSize, nx: 2 ** z, ny: 2 ** z });
  return out;
}
/** [lo, hi] aralığının değdiği karo sırası, 0 … n − 1'e kırpılmış; yalnız kenara değen karo alınmaz */
const span = (lo, hi, size, n) => { const a = Math.floor(lo / size + 1e-9), b = Math.max(a, Math.ceil(hi / size - 1e-9) - 1); return [Math.max(0, a), Math.min(n - 1, b)]; };

/**
 * Pafta penceresi ve ölçek için istek listesi. Hiçbir şey indirilmez.
 * @param {object} source checkSource(...).source
 * @param {{window: [minX, minY, maxX, maxY], crs: string, scale: number, pixelMm?: number, maxTiles?: number, maxPixels?: number, shift?: object}} o
 *   window: grid metresi, crs (TM) sisteminde;  scale: 1:scale;  pixelMm: kâğıttaki piksel boyu;  shift: ED50 ile ötekiler arasında dönüşüm
 * @returns {{ok: true, requests: {url, shown, matrix, z, x, y, bbox, quad, width, height}[], level, resolution, warp, origins, notes: string[]} | {ok: false, code, problem}}
 *   bbox: kaynağın sisteminde [minX, minY, maxX, maxY];  quad: görüntünün sol üst, sağ üst, sağ alt, sol alt köşeleri window sisteminde (m);
 *   resolution: bir pikselin yerdeki boyu (window metresi);  warp: görüntü dört köşesinden yerleştirilince içinde kalan en büyük kayma (m)
 */
export function planTiles(source, { window: w, crs, scale, pixelMm = 0.28, maxTiles = 200, maxPixels = 5e7, shift = null } = {}) {
  if (!source?.origins) return fail('source', t('Harita kaynağı kontrol edilmedi'));
  if (!Array.isArray(w) || w.length !== 4 || !w.every(isNum) || !(w[0] < w[2] && w[1] < w[3]) || !(isNum(scale) && scale > 0 && isNum(pixelMm) && pixelMm > 0)) return fail('window', t('Ölçek ya da pafta penceresi geçersiz'));
  if (crsOf(crs)?.kind !== 'tm') return fail('crs', t('Harita penceresi bir düzlem (TM) sisteminde verilmeli'));
  if (!(maxTiles >= 1) || !(maxPixels >= 1)) return fail('limit', t('Karo sınırı geçersiz'));
  const cap = Math.min(maxTiles, TILE_LIMITS.maxTiles), pxCap = Math.min(maxPixels, TILE_LIMITS.maxPixels), notes = new Set();
  const move = (points, from, to) => { const r = transformPoints(points, from, to, { shift }); if (!r.ok) return r; r.notes.forEach((n) => notes.add(n)); return r.points.every(isPt) ? r : fail('range', t('Harita penceresi koordinat sisteminin sınırları dışında')); };

  // Pencerenin kaynak sistemindeki kutusu: kenarlar eğrilebilir: 16'şar parçaya bölünür, iki örnek arasında kalan tepe parabolle bulunur
  const W = w[2] - w[0], H = w[3] - w[1], c = [(w[0] + w[2]) / 2, (w[1] + w[3]) / 2], h = Math.min(W, H) / 100, border = [];
  for (let i = 0; i <= 16; i++) { const u = w[0] + W * i / 16, v = w[1] + H * i / 16; border.push([u, w[1]], [u, w[3]], [w[0], v], [w[2], v]); }
  const m = move([...border, c, [c[0] + h, c[1]], [c[0], c[1] + h]], crs, source.crs);
  if (!m.ok) return fail(m.code || 'transform', m.problem);
  const [o, ex, ey] = m.points.splice(-3), B = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of m.points) { B[0] = Math.min(B[0], x); B[1] = Math.min(B[1], y); B[2] = Math.max(B[2], x); B[3] = Math.max(B[3], y); }
  for (let e = 0; e < 4; e++) for (const j of [0, 1]) for (let i = 1; i < 16; i++) { // border: her adımda dört kenardan birer nokta
    const [a, b, d] = [i - 1, i, i + 1].map((q) => m.points[4 * q + e][j]), bend = a - 2 * b + d, slope = (d - a) / 2;
    if (!bend || Math.abs(slope) > Math.abs(bend)) continue; // tepe bu üç örneğin arasında değil
    const rise = -slope * slope / (2 * bend), v = b + rise * 1.01; // %1 pay: eğri tam parabol değildir
    if (v < B[j]) B[j] = v; else if (v > B[j + 2]) B[j + 2] = v;
  }
  // k: kaynak birimi / pencere metresi (alan ölçeğinin karekökü): Web Mercator'da 39° enlemde ≈ 1,29
  const k = Math.sqrt(Math.abs((ex[0] - o[0]) * (ey[1] - o[1]) - (ex[1] - o[1]) * (ey[0] - o[0]))) / h, want = scale * pixelMm / 1000 * k;
  if (!(k > 0 && want > 0)) return fail('range', t('Harita penceresi koordinat sisteminin sınırları dışında'));
  const tooMany = (n) => fail('count', t('Harita penceresi çok büyük: {n} karo gerekiyor (sınır {max})', { n, max: cap }));
  const lowered = () => notes.add(t('Karo sınırı aşılmasın diye daha kaba bir düzey seçildi'));

  let level, cells = [];
  if (source.kind === 'wms') {
    let res = want, nx, ny, px, py; // pikselin binde biri kadar taşma için yeni sütun açılmaz (büyük koordinatta yuvarlama)
    for (let i = 0; ; i++) {
      px = Math.max(1, Math.ceil((B[2] - B[0]) / res - 1e-3)); py = Math.max(1, Math.ceil((B[3] - B[1]) / res - 1e-3)); nx = Math.ceil(px / source.maxSide); ny = Math.ceil(py / source.maxSide);
      if (nx * ny <= cap && px * py <= pxCap) break;
      if (i > 60) return tooMany(nx * ny);
      res *= Math.max(1.05, Math.sqrt(Math.max(nx * ny / cap, px * py / pxCap))); lowered();
    }
    level = { id: null, z: null, res };
    const cut = (n, parts, i) => Math.round(n * i / parts);
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const x0 = cut(px, nx, x), x1 = cut(px, nx, x + 1), y0 = cut(py, ny, y), y1 = cut(py, ny, y + 1);
      cells.push({ x, y, width: x1 - x0, height: y1 - y0, bbox: [B[0] + x0 * res, B[3] - y1 * res, B[0] + x1 * res, B[3] - y0 * res] });
    }
  } else {
    const levels = levelsOf(source), off = (l) => Math.abs(Math.log(l.res / want));
    let i = levels.reduce((b, l, j) => (off(l) < off(levels[b]) - 1e-12 ? j : b), 0);
    if (i === levels.length - 1 && levels[i].res > want * 1.5) notes.add(t('Kaynağın en ayrıntılı düzeyi bu ölçek için kaba kalıyor'));
    for (; ; i--, lowered()) {
      const l = levels[i], [x0, x1] = span(B[0] - l.x0, B[2] - l.x0, l.tw * l.res, l.nx), [y0, y1] = span(l.y0 - B[3], l.y0 - B[1], l.th * l.res, l.ny);
      if (x0 > x1 || y0 > y1) return fail('outside', t('Harita penceresi kaynağın kapsadığı alanın dışında'));
      const n = (x1 - x0 + 1) * (y1 - y0 + 1);
      if (n > cap || n * l.tw * l.th > pxCap) { if (!i) return tooMany(n); continue; }
      const e = 1e-6 * l.res * l.tw;
      if (B[0] < l.x0 - e || B[3] > l.y0 + e || B[2] > l.x0 + l.nx * l.tw * l.res + e || B[1] < l.y0 - l.ny * l.th * l.res - e) notes.add(t('Pencerenin bir bölümü kaynağın kapsadığı alanın dışında'));
      level = l;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells.push({ x, y, width: l.tw, height: l.th, bbox: [l.x0 + x * l.tw * l.res, l.y0 - (y + 1) * l.th * l.res, l.x0 + (x + 1) * l.tw * l.res, l.y0 - y * l.th * l.res] });
      break;
    }
  }
  // Görüntünün köşeleri ve (kayma için) kenar ortaları ile merkezi, pencere sisteminde
  const back = move(cells.flatMap(({ bbox: [a, b, d, e] }) => [[a, e], [d, e], [d, b], [a, b], [(a + d) / 2, e], [d, (b + e) / 2], [(a + d) / 2, b], [a, (b + e) / 2], [(a + d) / 2, (b + e) / 2]]), source.crs, crs);
  if (!back.ok) return fail(back.code || 'transform', back.problem);
  let warp = 0;
  const requests = cells.map(({ x, y, bbox, width, height }, i) => {
    const p = back.points.slice(9 * i, 9 * i + 9), quad = p.slice(0, 4), mean = (l) => [0, 1].map((j) => l.reduce((s, q) => s + q[j], 0) / l.length);
    for (const [q, l] of [[p[4], [quad[0], quad[1]]], [p[5], [quad[1], quad[2]]], [p[6], [quad[2], quad[3]]], [p[7], [quad[3], quad[0]]], [p[8], quad]]) { const v = mean(l); warp = Math.max(warp, Math.hypot(q[0] - v[0], q[1] - v[1])); }
    const url = source.kind === 'wms' ? wmsUrl(source, { bbox, width, height }) : tileUrl(source, { z: level.z, x, y, matrix: level.id });
    return { url, shown: displayUrl(url), matrix: level.id, z: level.z, x, y, bbox, quad, width, height };
  });
  const resolution = level.res / k;
  if (warp > resolution) notes.add(t('Görüntü köşelerinden yerleştirilince içinde {v} m kadar kayma kalır', { v: show(warp) }));
  return { ok: true, requests, level: level.id ?? level.z, resolution, warp, origins: source.origins, notes: [...notes] };
}

// ------------------------------------------------------------------ dünya dosyası ve görüntü

const worldOk = (g) => g && [g.a, g.d, g.b, g.e, g.c, g.f].every(isNum) && Math.abs(g.a * g.e - g.b * g.d) > 1e-12 * (g.a * g.a + g.d * g.d + g.b * g.b + g.e * g.e);
/** Görüntü dosyasının dünya dosyası için denenecek adlar: harita.jpg → harita.jgw, harita.jpgw, harita.wld */
export function worldFileNames(name) {
  const m = /^(.+)\.([a-z0-9]{2,5})$/i.exec(String(name ?? ''));
  return m ? [...new Set([`${m[2][0]}${m[2].at(-1)}w`, `${m[2]}w`, 'wld'])].map((x) => `${m[1]}.${x}`) : [];
}
/**
 * Dünya dosyası metni [W] → {ok: true, world: {a, d, b, e, c, f}} | {ok: false, code, problem}
 * x = a·sütun + b·satır + c, y = d·sütun + e·satır + f; (0, 0) sol üst pikselin merkezidir
 */
export function parseWorldFile(text) {
  if (typeof text !== 'string' || text.length > 10000) return fail('text', t('Dünya dosyası okunamıyor'));
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/).map((s) => s.trim()).filter(Boolean);
  if (lines.length !== 6) return fail('lines', t('Dünya dosyasında 6 satır olmalı; {n} satır var', { n: lines.length }));
  const v = lines.map((s) => (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d{1,3})?$/i.test(s) ? Number(s) : NaN)), i = v.findIndex((x) => !Number.isFinite(x));
  if (i >= 0) return fail('number', t('Dünya dosyasının {n}. satırı sayı değil (ondalık ayırıcı nokta olmalı)', { n: i + 1 }));
  const world = { a: v[0], d: v[1], b: v[2], e: v[3], c: v[4], f: v[5] };
  return worldOk(world) ? { ok: true, world } : fail('singular', t('Dünya dosyası görüntüyü bir çizgiye ya da noktaya indiriyor'));
}
/** Dünya dosyası metni; sayılar üslü yazılmaz ve geri okununca aynı kalır. Geçersiz değerde null */
export function writeWorldFile(world) {
  if (!worldOk(world)) return null;
  const text = (v) => { const s = String(v); return /e/i.test(s) ? plain(v, Math.min(100, Math.max(0, 17 - Math.floor(Math.log10(Math.abs(v)))))) : s; };
  return ['a', 'd', 'b', 'e', 'c', 'f'].map((k) => text(world[k])).join('\n') + '\n';
}
/**
 * Görüntünün köşeleri. Köşe, pikselin merkezinden yarım piksel dışarıdadır.
 * @param {{width: number, height: number, world: object, crs?: string|null}} o width / height piksel
 * @returns {{ok: true, corners, pixel: [number, number], rotation, mirrored, crs, notes: string[]} | {ok: false, code, problem}}
 *   corners: sol üst, sağ üst, sağ alt, sol alt;  pixel: sütun ve satır yönünde piksel boyu;  rotation: üst kenarın saat yönünün tersine açısı (°)
 */
export function georeferenceImage({ width, height, world: g, crs = null } = {}) {
  if (!isInt(width, 1, 1e6) || !isInt(height, 1, 1e6)) return fail('size', t('Görüntü boyu geçersiz'));
  if (!worldOk(g)) return fail('world', t('Görüntünün yerleşim değerleri geçersiz'));
  const s = crs === null ? null : crsOf(crs), notes = [];
  if (crs !== null && !s) return fail('crs', t('Koordinat sistemi bilinmiyor'));
  const at = (u, v) => [g.a * u + g.b * v + g.c, g.d * u + g.e * v + g.f], x = width - 0.5, y = height - 0.5, corners = [at(-0.5, -0.5), at(x, -0.5), at(x, y), at(-0.5, y)];
  const pixel = [Math.hypot(g.a, g.d), Math.hypot(g.b, g.e)], mirrored = g.a * g.e - g.b * g.d > 0; // satır aşağı sayıldığı için olağan görüntüde determinant eksidir
  if (!s) notes.push(t('Dünya dosyası koordinat sistemini söylemez; sistemi siz seçin'));
  else if (corners.some((p) => !Number.isFinite(toGeodetic(s, p[0], p[1])[0]))) return fail('range', t('Görüntünün köşeleri seçilen sistemin sınırları dışında'));
  if (mirrored) notes.push(t('Görüntü aynalanmış yerleşiyor: yerleşim değerlerinin işaretini denetleyin'));
  if (Math.abs(g.a * g.b + g.d * g.e) > 1e-3 * pixel[0] * pixel[1] || Math.abs(pixel[0] / pixel[1] - 1) > 1e-3) notes.push(t('Pikseller kare değil: görüntü esnetilmiş ya da yamultulmuş yerleşiyor'));
  return { ok: true, corners, pixel, rotation: Math.atan2(g.d, g.a) / RAD, mirrored, crs: s?.id ?? null, notes };
}
/**
 * Eşlenmiş noktalardan yerleşim değerleri: 2 nokta → benzerlik (dönme, tek ölçek, aynalama yok); 3 ve fazlası → afin, en küçük kareler.
 * @param {{pixel: [number, number], at: [number, number]}[]} pairs pixel: [sütun, satır], (0, 0) sol üst pikselin merkezi;  at: [sağa, yukarı]
 * @returns {{ok: true, world, residuals: number[], rms: number|null, notes: string[]} | {ok: false, code, problem}}
 *   residuals: her noktadaki artık (m);  rms: fazla ölçü yoksa null (artıkların sıfır olması doğruluk göstermez)
 */
export function fitImage(pairs) {
  if (!Array.isArray(pairs) || pairs.length < 2) return fail('count', t('En az 2 nokta eşlenmeli'));
  if (pairs.length > 10000 || !pairs.every((p) => isPt(p?.pixel) && isPt(p?.at))) return fail('point', t('Eşlenen noktalardan birinin koordinatı eksik ya da geçersiz'));
  const n = pairs.length, mean = (f) => pairs.reduce((s, p) => s + f(p), 0) / n, u0 = mean((p) => p.pixel[0]), v0 = mean((p) => p.pixel[1]), x0 = mean((p) => p.at[0]), y0 = mean((p) => p.at[1]);
  const q = pairs.map((p) => [p.pixel[0] - u0, p.pixel[1] - v0, p.at[0] - x0, p.at[1] - y0]), sum = (i, j) => q.reduce((s, r) => s + r[i] * r[j], 0), uu = sum(0, 0), vv = sum(1, 1), uv = sum(0, 1);
  let g;
  if (n === 2) {
    if (!(uu + vv > 0)) return fail('same', t('Eşlenen noktalar aynı yerde'));
    const p = (sum(0, 2) - sum(1, 3)) / (uu + vv), r = (sum(1, 2) + sum(0, 3)) / (uu + vv); // satır aşağı sayılır: x = p·u + r·v, y = r·u − p·v
    g = { a: p, d: r, b: r, e: -p };
  } else {
    const det = uu * vv - uv * uv;
    if (!(det > 1e-6 * (uu + vv) ** 2)) return fail('line', t('Eşlenen noktalar tek doğru üzerinde (ya da çok yakınında)')); // dar yöndeki yayılım, geniş yöndekinin binde birinden az
    const solve = (j) => { const a = sum(0, j), b = sum(1, j); return [(a * vv - b * uv) / det, (b * uu - a * uv) / det]; }, [a, b] = solve(2), [d, e] = solve(3);
    g = { a, d, b, e };
  }
  const world = { ...g, c: x0 - g.a * u0 - g.b * v0, f: y0 - g.d * u0 - g.e * v0 };
  if (!worldOk(world)) return fail('same', t('Eşlenen noktalar aynı yerde'));
  const residuals = q.map(([u, v, x, y]) => Math.hypot(x - g.a * u - g.b * v, y - g.d * u - g.e * v)), free = 2 * n - (n === 2 ? 4 : 6);
  return { ok: true, world, residuals, rms: free ? Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / n) : null, notes: free ? [] : [t('Fazla ölçü yok: eşleşmenin doğruluğu kontrol edilemez; bir nokta daha ekleyin')] };
}
