// .vcad dosya kapsayıcısı — saf mantık, DOM yok.
// Bir .vcad dosyası iki biçimden biridir; açarken ilk baytlara (magic) bakılarak ayırt edilir:
//   (a) düz JSON (UTF-8) — gömülü resim yoksa (v1 dosyaları dahil);
//   (b) zip (PK\x03\x04) — gömülü resim (altlık IMAGE, _src) varsa: "project.json" + "media/<n>.<uzantı>".
//       JSON'daki data URL'ler "vcad-media:media/1.png#image/png" başvurusuyla değiştirilir; resimler ikili ve
//       sıkıştırmasız saklanır (PNG/JPEG zaten sıkıştırılmış; base64'ün %33 şişmesi ortadan kalkar), aynı resim bir kez yazılır.
// Zip okuma/yazma: fflate 0.8 (MIT, three/examples/jsm/libs/fflate.module.js — three.js ile gelir, ek bağımlılık yok).
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { unzipLimited, ZipLimitError } from './zipsafe.js';
import { t } from './i18n.js';
import { jsonParts, packParts, bytesOfParts, parseBigJson, stringifyIdle, MAX_TEXT } from './bigjson.js'; // dizgi sınırını aşan proje
import { protoSafeReviver, mayHoldProtoKey } from './safeobj.js'; // Ü7 O-1: .vcad JSON'unda "__proto__" anahtarı atılır

// d3a/kernel3d: katı (VSOLID) ağları varlıkta "mesh": "vcm1:<base64(deflate)>" olarak durur (kernel3d/mesh.js). Toplam ağ
//   verisi meshZipMin'i (varsayılan 256 KiB base64) aşarsa dosya zip olur ve her ağ "mesh/<n>.vcm" girdisinde İKİLİ
//   (zaten sıkıştırılmış; level 0) saklanır, JSON'da "vcad-mesh:mesh/<n>.vcm" başvurusu kalır (base64'ün %33 şişmesi yok).
export const VCAD_ZIP_JSON = 'project.json';
export const MEDIA_PREFIX = 'vcad-media:';
export const MESH_REF_PREFIX = 'vcad-mesh:';
const MESH_DATA_PREFIX = 'vcm1:';
export const MESH_ZIP_MIN = 256 * 1024;
// brep-solid-model (Dalga 4B): VSOLID'in kesin B-rep alanı "brep": "ocb1:<base64>" (OCCT ikili BRep) ya da "oct1:<base64>"
//   (OCCT metin BRep, UTF-8) — src/brep/entity.js. Zip yazılırken her B-rep "brep/<n>.brep" girdisinde ham baytlarla (BRep
//   sıkıştırılmamış bir biçim: level 6) saklanır, JSON'da "vcad-brep:brep/<n>.brep#bin|txt" başvurusu kalır. Ağ + B-rep verisi
//   meshZipMin'i aşarsa dosya zip olur. Okurken girdi yoksa uyarı verilir ve başvuru dizgisi kalır: katı ağıyla (B-rep'siz)
//   açılır. Eski sürümler bilinmeyen "brep" alanını olduğu gibi taşır; B-rep'siz dosyaların çıktısı değişmez.
export const BREP_REF_PREFIX = 'vcad-brep:';
const BREP_DATA = { 'ocb1:': 'bin', 'oct1:': 'txt' };
const BREP_PREFIX_OF = { bin: 'ocb1:', txt: 'oct1:' };
const brepKind = (v) => (typeof v === 'string' ? BREP_DATA[v.slice(0, 5)] || null : null);
/** Proje nesnesindeki VSOLID ağ (ve B-rep) verisinin toplam uzunluğu (model, bloklar, paftalar; yüzeysel tarama) */
function meshPayload(obj) {
  let s = 0;
  const scan = (list) => {
    if (!Array.isArray(list)) return;
    for (const e of list) {
      if (e?.type !== 'VSOLID') continue;
      if (typeof e.mesh === 'string' && e.mesh.startsWith(MESH_DATA_PREFIX)) s += e.mesh.length;
      if (brepKind(e.brep)) s += e.brep.length;
    }
  };
  scan(obj?.entities);
  for (const b of obj?.blocks || []) scan(b?.entities);
  for (const l of obj?.layouts || []) scan(l?.entities);
  return s;
}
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
export function encodeVcad(obj, { zip = 'auto', meshZipMin = MESH_ZIP_MIN } = {}) {
  if (zip === false) return { data: packParts([...jsonParts(obj)]), zip: false, media: 0, mime: 'application/json' };
  const byUrl = new Map(), files = {};
  let n = 0, nm = 0, nb = 0;
  const meshZip = zip === true || meshPayload(obj) >= meshZipMin; // d3a/kernel3d
  // Ayıklanacak veri (gömülü resim, ağ, B-rep) yoksa dönüştürücüsüz yazılır: her alan için JS çağrısı yapılmaz (aynı metin)
  if (!meshZip) {
    const plain = [...jsonParts(obj)];
    if (!plain.some((s) => s.includes('"_src":"data:'))) return { data: packParts(plain), zip: false, media: 0, mime: 'application/json' };
  }
  const parts = [...jsonParts(obj, (k, v) => {
    if (meshZip && k === 'mesh' && typeof v === 'string' && v.startsWith(MESH_DATA_PREFIX)) { // d3a/kernel3d: ikili ağ girdisi
      let bytes;
      try { bytes = base64ToBytes(v.slice(MESH_DATA_PREFIX.length)); } catch { return v; }
      const path = `mesh/${++nm}.vcm`;
      files[path] = [bytes, { level: 0 }];
      return `${MESH_REF_PREFIX}${path}`;
    }
    if (meshZip && k === 'brep' && brepKind(v)) { // brep-solid-model: ham B-rep girdisi
      const kind = brepKind(v);
      let bytes;
      try { bytes = base64ToBytes(v.slice(5)); } catch { return v; }
      const path = `brep/${++nb}.brep`;
      files[path] = [bytes, { level: 6 }];
      return `${BREP_REF_PREFIX}${path}#${kind}`;
    }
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
  })];
  if (!n && !nm && !nb && zip !== true) return { data: packParts(parts), zip: false, media: 0, mime: 'application/json' }; // resim yok: çıktı düz JSON ile aynı
  files[VCAD_ZIP_JSON] = [bytesOfParts(parts), { level: 6 }];
  // project.json ilk girdi olsun (zip okuyucuların içeriği hızlı tanıması için)
  const ordered = { [VCAD_ZIP_JSON]: files[VCAD_ZIP_JSON] };
  for (const [p, f] of Object.entries(files)) if (p !== VCAD_ZIP_JSON) ordered[p] = f;
  return { data: zipSync(ordered), zip: true, media: n, meshes: nm, breps: nb, mime: 'application/zip' };
}

/** encodeVcad'in ana iş parçacığını kilitlemeyen hali (otomatik kayıt): gömülü resim ya da büyük katı ağı varsa eşzamanlı yola düşer */
export async function encodeVcadIdle(obj, opt = {}) {
  if (meshPayload(obj) < MESH_ZIP_MIN) {
    const data = await stringifyIdle(obj, opt);
    if (typeof data !== 'string' || !data.includes('"_src":"data:')) return { data, zip: false, media: 0, mime: 'application/json' };
  }
  return encodeVcad(obj);
}

/**
 * Dosya içeriği (ArrayBuffer / Uint8Array / string) → proje nesnesi. Göç yapılmaz (bkz. vcad-migrate.js).
 * @returns {{obj: object, zip: boolean, media: number, warnings: string[]}}
 */
export function decodeVcad(input, { onBadCrc } = {}) {
  const warnings = [];
  if (typeof input === 'string') return { obj: parseJson(input), zip: false, media: 0, warnings };
  const bytes = toBytes(input);
  if (!bytes) throw new Error(t('Proje dosyası okunamadı'));
  if (!isZip(bytes)) return { obj: parseBytes(bytes), zip: false, media: 0, warnings };
  let files;
  try { files = unzipLimited(bytes, { what: t('Proje arşivi'), onBadCrc, big: BIG_JSON }); } catch (err) { throw err instanceof ZipLimitError ? err : new Error(t('Proje arşivi (zip) bozuk: {err}', { err: err?.message || err })); } // zip bombasına karşı sınırlı (zipsafe.js)
  return decodeVcadEntries(files);
}

/** Açılmış girdiler: yarım arşiv kurtarılırken ikinci kez sıkıştırıp açmaya gerek yok. */
export function decodeVcadEntries(files) {
  const warnings = [];
  const main = files[VCAD_ZIP_JSON] ? VCAD_ZIP_JSON : Object.keys(files).find((p) => !p.includes('/') && /\.json$/i.test(p));
  if (!main) throw new Error(t('Proje arşivinde {name} yok', { name: VCAD_ZIP_JSON }));
  // girdi başına tek base64 dizgisi: aynı girdiye farklı MIME / tür ekiyle binlerce başvuru belleği çoğaltmaz
  const cache = new Map(), b64s = new Map();
  const b64Of = (path) => { let s = b64s.get(path); if (s === undefined) { s = bytesToBase64(files[path]); b64s.set(path, s); } return s; };
  let media = 0;
  const obj = parseBytes(files[main], (k, v) => {
    if (k === 'mesh' && typeof v === 'string' && v.startsWith(MESH_REF_PREFIX)) { // d3a/kernel3d: ikili ağ girdisi → 'vcm1:' dizgisi
      const path = v.slice(MESH_REF_PREFIX.length), f = files[path];
      if (cache.has(v)) return cache.get(v);
      if (f) { const mesh = MESH_DATA_PREFIX + b64Of(path); cache.set(v, mesh); return mesh; }
      warnings.push(t('Katı ağı bulunamadı: {path}', { path }));
      return v;
    }
    if (k === 'brep' && typeof v === 'string' && v.startsWith(BREP_REF_PREFIX)) { // brep-solid-model: ham girdi → 'ocb1:'/'oct1:'
      const body = v.slice(BREP_REF_PREFIX.length), hash = body.indexOf('#');
      const path = hash >= 0 ? body.slice(0, hash) : body, kind = hash >= 0 ? body.slice(hash + 1) : 'bin';
      const f = files[path];
      if (cache.has(v)) return cache.get(v);
      if (f && BREP_PREFIX_OF[kind]) { const brep = BREP_PREFIX_OF[kind] + b64Of(path); cache.set(v, brep); return brep; }
      warnings.push(t('Katının B-rep verisi bulunamadı (ağıyla açıldı): {path}', { path }));
      return v;
    }
    if (k !== '_src' || typeof v !== 'string' || !v.startsWith(MEDIA_PREFIX)) return v;
    if (cache.has(v)) return cache.get(v);
    const body = v.slice(MEDIA_PREFIX.length), hash = body.indexOf('#');
    const path = hash >= 0 ? body.slice(0, hash) : body;
    const mime = (hash >= 0 ? body.slice(hash + 1) : '') || MIME[path.split('.').pop().toLowerCase()] || 'application/octet-stream';
    const f = files[path];
    let url;
    if (f) { url = `data:${mime};base64,${b64Of(path)}`; media++; } else warnings.push(t('Gömülü resim bulunamadı: {path}', { path }));
    cache.set(v, url);
    return url;
  });
  return { obj, zip: true, media, warnings };
}

// çok büyük çizimin project.json'u olağan girdi sınırını (512 MB) aşabilir (parseBigJson okur); öteki girdilerin sınırları değişmez.
// Gerçek proje JSON'u 5–20 kat sıkışır; zip bombası ~1000 kat
const BIG_JSON = { name: VCAD_ZIP_JSON, maxBytes: 1536 * 1024 * 1024, maxRatio: 100 };
/** Çağıranın elindeki dosya içeriği → decodeVcad girdisi: zip ve dizgiye sığmayan JSON bayt olarak, ötekiler decodeText ile dizgi */
export function vcadInput(buf, decodeText) { return isZip(buf) || buf.byteLength > MAX_TEXT ? buf : decodeText(buf); }
const parseBytes = (bytes, reviver) => (bytes.length <= MAX_TEXT ? parseJson(decodeUtf8(bytes), reviver) : bigObject(bytes, reviver));
function bigObject(bytes, reviver) {
  try { return parseBigJson(bytes, (s) => JSON.parse(s, mayHoldProtoKey(s) ? protoSafeReviver(reviver) : reviver)); } catch (err) { throw new Error(t('Proje dosyasının içeriği bozuk ya da eksik: {err}', { err: err?.message || err })); }
}
function decodeUtf8(bytes) {
  let s = new TextDecoder('utf-8').decode(bytes);
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  return s;
}
function parseJson(s, reviver) {
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  // Canlandırıcı her anahtar için JS çağrısıdır (büyük projede ≈ 9 kat yavaş): yalnız "__proto__" düz ya da kaçışlı
  // (\u005f, \u0070 …) yazılmış OLABİLİRSE eklenir; olağan dosya yerel ayrıştırıcıyla okunur.
  try { return JSON.parse(s, mayHoldProtoKey(s) ? protoSafeReviver(reviver) : reviver); } catch (err) { throw new Error(t('Proje dosyasının içeriği bozuk ya da eksik: {err}', { err: err?.message || err })); }
}
