// OCCT WASM indirme ve doğrulama: akışlı indirme (ilerleme), SRI sha512 (npm tarball), SHA-256 (WASM), gzip açma,
// tar içinden dosya çıkarma. Saf: fetch / crypto / DecompressionStream dışarıdan verilebilir (Node testleri, tarayıcı, Electron).
// Ağ ÇIKIŞI YALNIZ runtime.js acquire() akışında, açık kullanıcı onayı ve çıkış kapısı izniyle çağrılır.
// Belge: docs/features/brep-runtime.md
import { BrepRuntimeError, BREP_ERR } from './errors.js';
import { OCCT_WASM, OCCT_SOURCES } from './manifest.js';
import { decompressLimited, STREAM_LIMITS } from '../streamlimit.js';

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new BrepRuntimeError(BREP_ERR.LOAD_FAILED, { detail: 'WebCrypto' });
  return s;
};
const u8 = (b) => (b instanceof Uint8Array ? b : new Uint8Array(b));

export async function sha256Hex(bytes) {
  const d = new Uint8Array(await subtle().digest('SHA-256', u8(bytes)));
  let s = '';
  for (const x of d) s += x.toString(16).padStart(2, '0');
  return s;
}

function b64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Alt kaynak bütünlüğü (SRI) denetimi: 'sha512-<base64>' | 'sha256-<base64>' */
export async function sriMatches(bytes, integrity) {
  const m = /^(sha256|sha384|sha512)-([A-Za-z0-9+/=]+)$/.exec(String(integrity || '').trim());
  if (!m) return false;
  const algo = { sha256: 'SHA-256', sha384: 'SHA-384', sha512: 'SHA-512' }[m[1]];
  const d = new Uint8Array(await subtle().digest(algo, u8(bytes)));
  return b64(d) === m[2];
}

/** gzip açma (DecompressionStream: tarayıcı, Electron ve Node ≥ 18) */
export async function gunzip(bytes, DS = globalThis.DecompressionStream) {
  if (!DS) throw new BrepRuntimeError(BREP_ERR.LOAD_FAILED, { detail: 'DecompressionStream' });
  try { return await decompressLimited(u8(bytes), 'gzip', STREAM_LIMITS.runtime, DS); } catch (err) {
    if (err?.message === 'inflate-limit') throw new BrepRuntimeError(BREP_ERR.BAD_FILE);
    throw err;
  }
}

const dec = new TextDecoder();
function cstr(buf, off, len) {
  let end = off;
  while (end < off + len && buf[end] !== 0) end++;
  return dec.decode(buf.subarray(off, end));
}
function octal(buf, off, len) {
  const s = cstr(buf, off, len).trim();
  return s ? parseInt(s, 8) : 0;
}
/** PAX genişletilmiş başlığından 'path' kaydı */
function paxPath(buf) {
  const s = dec.decode(buf);
  let i = 0;
  while (i < s.length) {
    const sp = s.indexOf(' ', i);
    if (sp < 0) break;
    const n = parseInt(s.slice(i, sp), 10);
    if (!(n > 0)) break;
    const rec = s.slice(sp + 1, i + n - 1);
    const eq = rec.indexOf('=');
    if (eq > 0 && rec.slice(0, eq) === 'path') return rec.slice(eq + 1);
    i += n;
  }
  return null;
}

/**
 * ustar/pax tar arşivinden tek dosya çıkar (npm tarball düzeni). Bulunamazsa null.
 * @param {Uint8Array} tar
 * @param {string} member ör. 'package/dist/occt-wasm.wasm'
 */
export function untarFind(tar, member) {
  tar = u8(tar);
  let off = 0, nextName = null;
  while (off + 512 <= tar.length) {
    const h = tar.subarray(off, off + 512);
    if (h.every((x) => x === 0)) break; // arşiv sonu
    let name = cstr(h, 0, 100);
    const size = octal(h, 124, 12);
    const type = String.fromCharCode(h[156] || 48);
    const magic = cstr(h, 257, 6);
    if (magic.startsWith('ustar')) { const prefix = cstr(h, 345, 155); if (prefix) name = prefix + '/' + name; }
    const dataOff = off + 512;
    if (dataOff + size > tar.length) return null; // kesik arşiv
    if (type === 'x') { nextName = paxPath(tar.subarray(dataOff, dataOff + size)); }
    else if (type === 'L') { nextName = cstr(tar, dataOff, size); }
    else {
      const eff = nextName || name;
      nextName = null;
      if ((type === '0' || type === '\0' || type === '7') && eff === member) return tar.slice(dataOff, dataOff + size);
    }
    off = dataOff + Math.ceil(size / 512) * 512;
  }
  return null;
}

/**
 * Akışlı indirme, ilerleme bildirimiyle. Beklenen boyutun 1,5 katını aşan yanıt kesilir (sınırsız indirme yok).
 * @param {string} url
 * @param {{fetchImpl?: Function, onProgress?: (done:number, total:number)=>void, signal?: AbortSignal, expectedSize?: number}} o
 */
export async function downloadBytes(url, { fetchImpl = globalThis.fetch, onProgress = null, signal = undefined, expectedSize = 0 } = {}) {
  if (typeof fetchImpl !== 'function') throw new BrepRuntimeError(BREP_ERR.DOWNLOAD_FAILED, { detail: 'fetch' });
  let res;
  try {
    // credentials: 'omit' + referrerPolicy: 'no-referrer' → çerez ve sayfa adresi gönderilmez; yalnız standart HTTP isteği
    res = await fetchImpl(url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'follow', signal });
  } catch (err) {
    if (err?.name === 'AbortError' || err instanceof BrepRuntimeError) throw err; // çıkış kapısı hatası olduğu gibi
    throw new BrepRuntimeError(BREP_ERR.OFFLINE, {}, { cause: err });
  }
  if (!res || !res.ok) throw new BrepRuntimeError(BREP_ERR.DOWNLOAD_FAILED, { detail: `HTTP ${res ? res.status : '?'}` });
  const total = expectedSize || Number(res.headers?.get?.('content-length')) || 0;
  const limit = Math.max(total, 1) * 1.5 + 1024 * 1024;
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > limit) throw new BrepRuntimeError(BREP_ERR.INTEGRITY, {});
    onProgress?.(buf.length, total || buf.length);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let done = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    chunks.push(r.value);
    done += r.value.length;
    if (done > limit) { try { await reader.cancel(); } catch { /* yok say */ } throw new BrepRuntimeError(BREP_ERR.INTEGRITY, {}); }
    onProgress?.(done, total);
  }
  const out = new Uint8Array(done);
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

/** WASM'ın sabit SHA-256 ile eşleşmesi */
export async function isPinnedWasm(bytes, wasm = OCCT_WASM) {
  return (await sha256Hex(bytes)) === wasm.sha256;
}

/**
 * Yerel dosyadan (kullanıcının seçtiği .tgz ya da .wasm) WASM baytlarını çıkar. Ağ yok.
 * @returns {Promise<Uint8Array>}
 */
export async function wasmFromFile(bytes, name = '') {
  bytes = u8(bytes);
  const gz = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const isWasm = bytes[0] === 0 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d;
  if (isWasm) return bytes;
  if (gz || /\.(tgz|tar\.gz|tar)$/i.test(name)) {
    const tar = gz ? await gunzip(bytes) : bytes;
    const w = untarFind(tar, 'package/dist/occt-wasm.wasm');
    if (w) return w;
  }
  throw new BrepRuntimeError(BREP_ERR.BAD_FILE);
}

/**
 * Kaynakları sırayla dene; ilk doğrulanan WASM'ı döndür.
 * @param {{sources?: object[], fetchImpl?: Function, onProgress?: Function, signal?: AbortSignal,
 *          allowSource?: (src) => Promise<boolean>|boolean, wasm?: object}} o
 *   allowSource: çıkış kapısı (her kaynak kökeni için ayrı sorulur; false → kaynak atlanır)
 * @returns {Promise<{bytes: Uint8Array, source: string}>}
 */
export async function fetchPinnedWasm({ sources = OCCT_SOURCES, fetchImpl = globalThis.fetch, onProgress = null, signal = undefined, allowSource = null, wasm = OCCT_WASM } = {}) {
  let lastErr = null, blocked = null;
  for (const src of sources) {
    if (allowSource && !(await allowSource(src))) { blocked = blocked || new URL(src.url).host; continue; }
    try {
      const raw = await downloadBytes(src.url, { fetchImpl, signal, expectedSize: src.size, onProgress: onProgress ? (d, t) => onProgress({ source: src.id, done: d, total: t }) : null });
      let bytes = raw;
      if (src.kind === 'tgz') {
        if (src.integrity && !(await sriMatches(raw, src.integrity))) throw new BrepRuntimeError(BREP_ERR.INTEGRITY);
        bytes = untarFind(await gunzip(raw), src.member);
        if (!bytes) throw new BrepRuntimeError(BREP_ERR.BAD_FILE);
      }
      if (!(await isPinnedWasm(bytes, wasm))) throw new BrepRuntimeError(BREP_ERR.INTEGRITY);
      return { bytes, source: src.id };
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      // kullanıcı çıkış kapısının rıza / önizleme diyaloğunda vazgeçti: başka kaynak denenmez (yeniden sorulmaz)
      if (err instanceof BrepRuntimeError && err.code === BREP_ERR.NO_CONSENT) throw err;
      // kapı bu kökene izin vermedi (ör. web CSP): sıradaki kaynak denenir
      if (err instanceof BrepRuntimeError && err.code === BREP_ERR.EGRESS_BLOCKED) { blocked = blocked || err.params?.host || new URL(src.url).host; continue; }
      lastErr = err;
    }
  }
  if (!lastErr && blocked) throw new BrepRuntimeError(BREP_ERR.EGRESS_BLOCKED, { host: blocked });
  if (lastErr instanceof BrepRuntimeError) {
    if (lastErr.code === BREP_ERR.OFFLINE || lastErr.code === BREP_ERR.INTEGRITY) throw lastErr;
    throw new BrepRuntimeError(BREP_ERR.DOWNLOAD_FAILED, { detail: lastErr.params?.detail || lastErr.code });
  }
  throw new BrepRuntimeError(BREP_ERR.DOWNLOAD_FAILED, { detail: String(lastErr?.message || lastErr || '?') });
}
