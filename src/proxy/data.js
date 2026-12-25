// Ü2.7: proxy ve özel sınıflı varlıkların ham verisi (DXF çiftleri): grafik baytları, sınıf bilgisi, proxy bayrakları, sürüm
// kodları (R2010+ 160/161/162 ↔ 92/93/96; R2018 71/97 ↔ 95) ve sınıf numarası (91). Saf modül; yalnız metafile.js'e bağlı.
import { decodeMetafile } from './metafile.js';

const up = (s) => String(s ?? '').trim().toUpperCase();
export const PROXY_TYPES = new Set(['ACAD_PROXY_ENTITY', 'ACAD_PROXY_OBJECT']);
export const isProxyType = (t) => PROXY_TYPES.has(t);

/** Proxy bayrakları (CLASS grup 90; ObjectARX AcDbProxyEntity ortak değerleri) */
export const PF = Object.freeze({ ERASE: 1, TRANSFORM: 2, COLOR: 4, LAYER: 8, LINETYPE: 16, LTSCALE: 32, VISIBILITY: 64, CLONING: 128, LINEWEIGHT: 256, PLOTSTYLE: 512, NO_WARNING: 1024, R13: 32768 });

const val = (rec, code) => { for (let i = 1; i < (rec?.length || 0); i++) if (rec[i][0] === code) return rec[i][1]; return undefined; };
/** CLASS kaydının kimliği (ad + C++ adı + uygulama): aynı DXF adlı iki sınıf ayrışır. ASCII dışı harf \U+XXXX yazımıyla eşittir */
const plain = (s) => up(String(s ?? '').replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
export const classKey = (rec) => `${plain(val(rec, 1))}|${plain(val(rec, 2))}|${plain(val(rec, 3))}`;
/** CLASS kaydı → {dxf, cpp, app, flags} */
export const classInfo = (rec) => (rec ? { dxf: String(val(rec, 1) ?? '').trim(), cpp: String(val(rec, 2) ?? '').trim(), app: String(val(rec, 3) ?? '').trim(), flags: parseInt(val(rec, 90), 10) || 0 } : null);
/** Uygulama alanı "Ad|Açıklama|Yayıncı|web" biçimindedir: okunur kısa ad */
export function appLabel(app) {
  const s = String(app || '').replace(/^"|"$/g, '');
  const name = s.split('|')[0].replace(/\s*(Desc|Company|WWW|Product)\s*:.*$/i, '').replace(/^Product\s*:?/i, '').trim();
  return (name || s.trim()).slice(0, 80);
}

/** Ham gövdedeki proxy sınıf numarası (91; AcDbProxyEntity / AcDbProxyObject alt sınıfında), yoksa 0 */
export function proxyClassId(body) {
  let inP = false;
  for (let i = 1; i < (body?.length || 0); i++) {
    const [c, v] = body[i];
    if (c === 100) { inP = /^AcDbProxy(Entity|Object)$/i.test(String(v).trim()); continue; }
    if (inP && c === 91) return parseInt(v, 10) || 0;
  }
  return 0;
}

const hexVal = (c) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);
/** 310 parçaları → baytlar (bozuk onaltılıkta o ana kadarki veri); max: bayt üst sınırı */
export function chunkBytes(parts, max = Infinity) {
  let n = 0; for (const s of parts) n += s.length >> 1;
  const out = new Uint8Array(Math.min(n, max));
  let k = 0;
  for (const s of parts) for (let i = 0; i + 1 < s.length && k < out.length; i += 2) { const a = hexVal(s.charCodeAt(i)), b = hexVal(s.charCodeAt(i + 1)); if (a < 0 || b < 0) return out.subarray(0, k); out[k++] = (a << 4) | b; }
  return out.subarray(0, k);
}
export function bytesToChunks(b, code = 310) {
  const out = [];
  for (let i = 0; i < b.length; i += 127) { let s = ''; for (const x of b.subarray(i, i + 127)) s += (x < 16 ? '0' : '') + x.toString(16).toUpperCase(); out.push([code, s]); }
  return out;
}

/** Varlık grafiği: {at, bytes} — proxy'de AcDbProxyEntity, diğer varlıkta AcDbEntity altındaki 92/160 + 310 dizisi. Yoksa null */
export function graphicsBytes(type, body) {
  let sub = '';
  for (let i = 1; i < (body?.length || 0); i++) {
    const [c, v] = body[i];
    if (c === 100) { sub = String(v).trim(); continue; }
    if (c !== 92 && c !== 160) continue;
    if (sub !== 'AcDbEntity' && !(type === 'ACAD_PROXY_ENTITY' && sub === 'AcDbProxyEntity')) continue;
    const len = parseInt(v, 10) || 0;
    const parts = []; let k = i + 1;
    while (k < body.length && body[k][0] === 310) parts.push(String(body[k++][1]).trim());
    if (len < 8 || !parts.length) continue;
    return { at: i, bytes: chunkBytes(parts, len) };
  }
  return null;
}

// Çözülen akış ham gövdeye bağlı önbellektedir (gövde değişmez veri sayılır)
const metaCache = new WeakMap();
/** Varlığın çözülmüş grafiği ya da null */
export function entityGraphics(e) {
  const raw = e?._pass?.raw;
  if (!raw) return null;
  let m = metaCache.get(raw);
  if (m === undefined) {
    const g = graphicsBytes(e.type, raw);
    let dec; try { const td = new TextDecoder(e._pass.pcp || 'windows-1252'); dec = (b) => td.decode(b).replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))); } catch { dec = undefined; }
    m = g ? decodeMetafile(g.bytes, { decode: dec }) : null;
    metaCache.set(raw, m);
  }
  return m;
}

/** Proxy nesnesinin sınıf bilgisi {dxf, cpp, app, flags} ya da null (sınıf kaydı yok) */
export function proxyInfo(e) {
  const p = e?._pass;
  if (e?.type !== 'ACAD_PROXY_ENTITY' || !p?.raw) return null;
  return classInfo(p.pcls?.[proxyClassId(p.raw)]) || { dxf: '', cpp: '', app: '', flags: 0, unknown: true };
}

/**
 * Ham gövdeyi hedef sürümün grup kodlarına çevirir (değerler aynen). R2010+ (AC1024): 160 grafik boyu, 161 veri boyu, 162 dize
 * boyu; öncesi 92 / 93 / 96. R2018+ (AC1032): 71 sürüm + 97 bakım sürümü; öncesi 95 (alt 16 bit sürüm, üst 16 bit bakım).
 * Proxy olmayan varlıkta yalnız AcDbEntity grafiği (160 ↔ 92) çevrilir. Değişiklik yoksa aynı dizi döner.
 */
export function recodeBody(type, body, ver) {
  const r2010 = ver >= 'AC1024', r2018 = ver >= 'AC1032';
  const map = r2010 ? { 92: 160, 93: 161, 96: 162 } : { 160: 92, 161: 93, 162: 96 };
  const proxy = isProxyType(type);
  let sub = '', out = null;
  const push = (i, ...x) => { if (!out) out = body.slice(0, i); out.push(...x); };
  for (let i = 0; i < body.length; i++) {
    const [c, v] = body[i];
    if (c === 100) sub = String(v).trim();
    if (c === 280 && !r2010 && sub === 'AcDbDimension' && body[i - 1][0] === 100) { push(i); continue; } // ölçünün sürüm numarası yalnız R2010+ (geri koyan: src/dxf/upgrade.js)
    const inP = proxy && /^AcDbProxy/i.test(sub), next = body[i + 1]?.[0];
    if (i && map[c] && ((inP) || (sub === 'AcDbEntity' && (c === 92 || c === 160) && (next === 310)))) { push(i, [map[c], v]); continue; }
    if (inP && r2018 && c === 95) { const x = parseInt(v, 10) >>> 0; push(i, [71, String(x & 0xFFFF)], [97, String(x >>> 16)]); continue; }
    if (inP && !r2018 && c === 71) { let m = 0; if (next === 97) m = parseInt(body[i + 1][1], 10) || 0; push(i, [95, String((((m & 0xFFFF) << 16) | (parseInt(v, 10) & 0xFFFF)) >>> 0)]); if (next === 97) i++; continue; }
    if (out) out.push(body[i]);
  }
  return out || body;
}

/** Grafikteki katman / çizgi tipi dizinlerinin adları (yalnız kullanılanlar): {lay, lt} ya da null */
export function graphicNames(meta, layers, ltypes) {
  const lay = {}, lt = {}; let n = 0;
  const L = (i) => { if (i != null && lay[i] === undefined && layers[i] != null) { lay[i] = layers[i]; n++; } };
  const T = (i) => { if (typeof i === 'number' && lt[i] === undefined && ltypes[i] != null) { lt[i] = ltypes[i]; n++; } };
  for (const op of meta?.ops || []) {
    L(op.t.layer); T(op.t.lt);
    for (const x of [op.edges, op.faces]) { for (const i of x?.layers || []) L(i); for (const i of x?.ltypes || []) T(i); }
  }
  return n ? { lay, lt } : null;
}
/** Çizgi tipi tablosu adları → grafik dizini sırası (ByLayer / ByBlock tabloda ayrı tutulur, dizine girmez) */
export const ltypeOrder = (names) => names.filter((n) => !/^by(layer|block)$/i.test(n));
