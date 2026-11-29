// .vcad dosya kapsayıcısı — saf mantık, DOM yok.
// Bir .vcad dosyası iki biçimden biridir; açarken ilk baytlara (magic) bakılarak ayırt edilir:
//   (a) düz JSON (UTF-8) — gömülü resim yoksa (v1 dosyaları dahil);
//   (b) zip (PK\x03\x04) — gömülü resim (altlık IMAGE, _src) varsa: "project.json" + "media/<n>.<uzantı>".
//       JSON'daki data URL'ler "vcad-media:media/1.png#image/png" başvurusuyla değiştirilir; resimler ikili ve
//       sıkıştırmasız saklanır (PNG/JPEG zaten sıkıştırılmış; base64'ün %33 şişmesi ortadan kalkar), aynı resim bir kez yazılır.
// Zip okuma/yazma: fflate 0.8 (MIT, three/examples/jsm/libs/fflate.module.js — three.js ile gelir, ek bağımlılık yok).
import { zipSync, unzipSync, strToU8, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';

export const VCAD_ZIP_JSON = 'project.json';
export const MEDIA_PREFIX = 'vcad-media:';
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/svg+xml': 'svg', 'image/tiff': 'tif' };
const MIME = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));
const DATA_RE = /^data:([^;,]*)((?:;[^;,]*)*);base64,/i;

/** Baytlar zip mi? (yerel dosya başlığı PK\x03\x04 ya da boş arşiv PK\x05\x06) */
export function isZip(bytes) {
  const b = toBytes(bytes);
  return !!b && b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && ((b[2] === 3 && b[3] === 4) || (b[2] === 5 && b[3] === 6));
}

function toBytes(x) {
  if (x instanceof Uint8Array) return x;
  if (x instanceof ArrayBuffer) return new Uint8Array(x);
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  return null;
}

// ---- base64 (tarayıcı ve Node'da ortak: atob/btoa) ----
export function base64ToBytes(s) {
  const bin = atob(s.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function bytesToBase64(b) {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** data URL → {mime, bytes} (yalnız base64 data URL; değilse null) */
export function parseDataUrl(s) {
  if (typeof s !== 'string') return null;
  const m = DATA_RE.exec(s);
  if (!m) return null;
  try { return { mime: (m[1] || 'application/octet-stream').toLowerCase(), bytes: base64ToBytes(s.slice(m[0].length)) }; } catch { return null; }
}

/**
 * Proje nesnesi → dosya içeriği.
 * @param {object} obj   doc.toNative(...) çıktısı (değiştirilmez)
 * @param {{zip?: 'auto'|boolean}} opt  'auto' (varsayılan): gömülü resim varsa zip, yoksa JSON
 * @returns {{data: string|Uint8Array, zip: boolean, media: number, mime: string}}
 */
export function encodeVcad(obj, { zip = 'auto' } = {}) {
  if (zip === false) return { data: JSON.stringify(obj), zip: false, media: 0, mime: 'application/json' };
  const byUrl = new Map(), files = {};
  let n = 0;
  const json = JSON.stringify(obj, (k, v) => {
    if (k !== '_src' || typeof v !== 'string' || !v.startsWith('data:')) return v;
    let ref = byUrl.get(v);
    if (!ref) {
      const d = parseDataUrl(v);
      if (!d) return v; // base64 olmayan data URL olduğu gibi kalır
      const path = `media/${++n}.${EXT[d.mime] || 'bin'}`;
      files[path] = [d.bytes, { level: 0 }];
      ref = `${MEDIA_PREFIX}${path}#${d.mime}`;
      byUrl.set(v, ref);
    }
    return ref;
  });
  if (!n && zip !== true) return { data: json, zip: false, media: 0, mime: 'application/json' }; // resim yok: çıktı düz JSON ile aynı
  files[VCAD_ZIP_JSON] = [strToU8(json), { level: 6 }];
  // project.json ilk girdi olsun (zip okuyucuların içeriği hızlı tanıması için)
  const ordered = { [VCAD_ZIP_JSON]: files[VCAD_ZIP_JSON] };
  for (const [p, f] of Object.entries(files)) if (p !== VCAD_ZIP_JSON) ordered[p] = f;
  return { data: zipSync(ordered), zip: true, media: n, mime: 'application/zip' };
}

/**
 * Dosya içeriği (ArrayBuffer / Uint8Array / string) → proje nesnesi. Göç yapılmaz (bkz. vcad-migrate.js).
 * @returns {{obj: object, zip: boolean, media: number, warnings: string[]}}
 */
export function decodeVcad(input) {
  const warnings = [];
  if (typeof input === 'string') return { obj: parseJson(input), zip: false, media: 0, warnings };
  const bytes = toBytes(input);
  if (!bytes) throw new Error('Proje dosyası okunamadı');
  if (!isZip(bytes)) return { obj: parseJson(decodeUtf8(bytes)), zip: false, media: 0, warnings };
  let files;
  try { files = unzipSync(bytes); } catch (err) { throw new Error('Proje arşivi (zip) bozuk: ' + (err?.message || err)); }
  const main = files[VCAD_ZIP_JSON] ? VCAD_ZIP_JSON : Object.keys(files).find((p) => !p.includes('/') && /\.json$/i.test(p));
  if (!main) throw new Error(`Proje arşivinde ${VCAD_ZIP_JSON} yok`);
  const cache = new Map();
  let media = 0;
  const obj = parseJson(strFromU8(files[main]), (k, v) => {
    if (k !== '_src' || typeof v !== 'string' || !v.startsWith(MEDIA_PREFIX)) return v;
    if (cache.has(v)) return cache.get(v);
    const body = v.slice(MEDIA_PREFIX.length), hash = body.indexOf('#');
    const path = hash >= 0 ? body.slice(0, hash) : body;
    const mime = (hash >= 0 ? body.slice(hash + 1) : '') || MIME[path.split('.').pop().toLowerCase()] || 'application/octet-stream';
    const f = files[path];
    let url;
    if (f) { url = `data:${mime};base64,${bytesToBase64(f)}`; media++; } else warnings.push(`Gömülü resim bulunamadı: ${path}`);
    cache.set(v, url);
    return url;
  });
  return { obj, zip: true, media, warnings };
}

function decodeUtf8(bytes) {
  let s = new TextDecoder('utf-8').decode(bytes);
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  return s;
}
function parseJson(s, reviver) {
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  try { return JSON.parse(s, reviver); } catch (err) { throw new Error('Proje dosyası JSON değil ya da bozuk: ' + (err?.message || err)); }
}
