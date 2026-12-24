// Resim dosyası yükleyicisi (Ü2.4): eşzamansız, boyut sınırlı. Dosya erişimi `io` ile verilir (masaüstü: electron/ipc/images.cjs,
// web: kullanıcının seçtiği dosyalar); burada ağ erişimi yoktur. Belge: docs/features/resimler.md
//   io.read({paths, host, name}) → {path, bytes} | {path?, why: 'blocked' | 'big' | 'bad'} | null
import { rasterState, resetState, release, setWantHandler, BLOBS } from './state.js';
import { imageCandidates } from './paths.js';
import { adjustLut, rasterEntities, isSpaceBlock } from './image.js';
import { tiffInfo, decodeTiff } from './tiff.js';
import { imageCut } from './cut.js';
import { decodePng, jpegSize } from '../plot/publish.js';
import { rebuildRefs } from '../xref.js';

export const MAX_FILE = 64 << 20;       // tek dosya
export const MAX_TOTAL = 768 << 20;     // bir çizimin resimleri (dosya baytı)
export const MAX_PIXELS = 120e6;        // tarayıcının açacağı piksel (çözülmüş ≈ 480 MB)
const PARALLEL = 3;

/** İçerikten tür ve piksel boyutu: {type, mime, w, h} | null. Uzantıya güvenilmez. */
export function sniffImage(b) {
  if (!(b?.length > 16)) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), s4 = (p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
  let r = null;
  if (b[0] === 0x89 && s4(1).startsWith('PNG') && b.length > 24) r = { type: 'png', mime: 'image/png', w: v.getUint32(16), h: v.getUint32(20) };
  else if (b[0] === 0xff && b[1] === 0xd8) { const z = jpegDims(b); if (z) r = { type: 'jpg', mime: 'image/jpeg', ...z }; }
  else if (s4(0) === 'GIF8') r = { type: 'gif', mime: 'image/gif', w: v.getUint16(6, true), h: v.getUint16(8, true) };
  else if (b[0] === 0x42 && b[1] === 0x4d && b.length > 26) { const core = v.getUint32(14, true) === 12; r = { type: 'bmp', mime: 'image/bmp', w: core ? v.getUint16(18, true) : v.getInt32(18, true), h: core ? v.getUint16(20, true) : Math.abs(v.getInt32(22, true)) }; }
  else if (s4(0) === 'RIFF' && s4(8) === 'WEBP' && b.length > 30) {
    const k = s4(12);
    if (k === 'VP8X') r = { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    else if (k === 'VP8 ') r = { w: v.getUint16(26, true) & 0x3fff, h: v.getUint16(28, true) & 0x3fff };
    else if (k === 'VP8L') { const n = v.getUint32(21, true); r = { w: (n & 0x3fff) + 1, h: ((n >>> 14) & 0x3fff) + 1 }; }
    if (r) Object.assign(r, { type: 'webp', mime: 'image/webp' });
  } else { const z = tiffInfo(b); if (z) r = { type: 'tif', mime: 'image/tiff', ...z }; }
  return r && r.w > 0 && r.h > 0 ? r : null;
}
/** Her bileşen sayısında JPEG boyutu (publish.js jpegSize yalnız 3 bileşenlileri verir) */
function jpegDims(b) {
  for (let p = 2; p + 9 < b.length;) {
    if (b[p] !== 0xff) { p++; continue; }
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: (b[p + 7] << 8) | b[p + 8], h: (b[p + 5] << 8) | b[p + 6] };
    if (m === 0xda || m === 0xd9) return null;
    p += 2 + ((b[p + 2] << 8) | b[p + 3]);
  }
  return null;
}
/** JPEG EXIF yönünü 1 yapar (yeni kopya): IMAGEDEF piksel boyutu ham başlığa göredir, tarayıcı ise EXIF'e göre döndürür */
export function neutralJpeg(b) {
  for (let p = 2; p + 4 <= b.length && b[p] === 0xff;) {
    const m = b[p + 1], len = (b[p + 2] << 8) | b[p + 3], s = p + 4, end = Math.min(b.length, p + 2 + len);
    if (m === 0xff) { p++; continue; }
    if (m === 0xda || m === 0xd9 || len < 2) break;
    if (m === 0xe1 && end - s >= 14 && b[s] === 0x45 && b[s + 1] === 0x78 && b[s + 2] === 0x69 && b[s + 3] === 0x66) {
      const o = b.slice(), v = new DataView(o.buffer, s + 6, end - s - 6), le = v.getUint16(0) === 0x4949, ifd = v.getUint32(4, le);
      if (ifd + 2 > v.byteLength) return b;
      for (let i = 0, n = v.getUint16(ifd, le); i < n && ifd + 14 + i * 12 <= v.byteLength; i++) if (v.getUint16(ifd + 2 + i * 12, le) === 0x0112) { v.setUint16(ifd + 10 + i * 12, 1, le); return o; }
      return b;
    }
    p += 2 + len;
  }
  return b;
}

async function toRecord(bytes) {
  const s = sniffImage(bytes);
  if (!s) return { st: 'bad' };
  const out = { w: s.w, h: s.h, type: s.type, size: bytes.length };
  let blob;
  if (s.type === 'tif') {
    const d = await decodeTiff(bytes);
    if (!d) return { ...out, st: 'bad', why: 'tif' };
    if (d.lost) out.cut = true;
    blob = new Blob([bmpOf(d)], { type: 'image/bmp' });
  } else {
    if (s.w * s.h > MAX_PIXELS) return { ...out, st: 'big' };
    if (imageCut(bytes)) out.cut = true; // tarayıcı yarım resmi hatasız açar
    blob = new Blob([s.type === 'jpg' ? neutralJpeg(bytes) : bytes], { type: s.mime });
  }
  const src = URL.createObjectURL(blob);
  BLOBS.set(src, blob);
  return { ...out, st: 'ok', src };
}
/** RGBA → 32 bit BMP (BITMAPV4, alfa maskeli): TIFF sonucu tarayıcıya tuvalsiz, eşzamanlı ve kayıpsız verilir */
export function bmpOf({ w, h, rgba }) {
  const n = w * h * 4, o = new Uint8Array(122 + n), v = new DataView(o.buffer);
  o[0] = 0x42; o[1] = 0x4d; v.setUint32(2, 122 + n, true); v.setUint32(10, 122, true); v.setUint32(14, 108, true); v.setInt32(18, w, true); v.setInt32(22, -h, true);
  v.setUint16(26, 1, true); v.setUint16(28, 32, true); v.setUint32(30, 3, true); v.setUint32(34, n, true);
  v.setUint32(54, 0xff, true); v.setUint32(58, 0xff00, true); v.setUint32(62, 0xff0000, true); v.setUint32(66, 0xff000000, true); v.setUint32(70, 0x73524742, true);
  o.set(rgba.subarray(0, n), 122);
  return o;
}
const fromBmpOf = (b) => { const v = new DataView(b.buffer, b.byteOffset); const w = v.getInt32(18, true), h = -v.getInt32(22, true); return b[10] === 122 && h > 0 ? { w, h, rgba: b.slice(122, 122 + w * h * 4) } : null; };

/** Çizimdeki resimlerin ilkellerini yeniden kurar (değişti işareti konmaz) */
export function rebuildImages(doc, extra = []) {
  if (!doc) return 0;
  const dirty = doc.dirty, names = new Set(extra);
  let n = 0;
  for (const [k, b] of doc.blocks || []) if (!isSpaceBlock(k) && (b?.entities || []).some((e) => e?.type === 'IMAGE' && !e._src)) names.add(k);
  const run = (d) => { let k = 0; for (const it of d.items.values()) if (it.e?.type === 'IMAGE' && !it.e._src) { d._build(it); k++; } if (k) d.emit?.('change'); n += k; };
  run(doc);
  for (const L of doc.layouts || []) if (L?._doc) run(L._doc);
  if (names.size) n += rebuildRefs(doc, names);
  doc.dirty = dirty;
  return n;
}

/**
 * @param {{io: {read: Function}, docOf: (blocks) => object|null, hostOf: () => string|null, dirs: () => string[]|Promise<string[]>, onSettled?: (doc, sum) => void}} o
 */
export function createImageLoader({ io, docOf, hostOf, dirs = () => [], onSettled = null }) {
  const busy = new Map(); // blocks → çalışan iş
  const kick = (blocks) => {
    if (busy.has(blocks)) return busy.get(blocks);
    const job = new Promise((r) => { setTimeout(r, 0); }).then(() => run(blocks)).catch((err) => { console.warn('Resim yükleme', err); }).finally(() => { busy.delete(blocks); });
    busy.set(blocks, job);
    return job;
  };
  /** Dış referans bloğundaki resimler o dosyanın klasöründe de aranır */
  const xrefDirs = (blocks, path) => {
    const out = [];
    for (const b of blocks.values()) if (b?._xref?.found && (b.entities || []).some((e) => e?._idef?.path === path)) out.push(b._xref.found.replace(/[\\/][^\\/]*$/, ''));
    return out;
  };
  async function run(blocks) {
    const doc = docOf(blocks);
    if (!doc) return;
    const sup = (await dirs()) || [];
    if (docOf(blocks) !== doc) return; // başka sekmeye geçildi: resume() dönüşte sürdürür
    const host = hostOf(), sum = { ok: 0, fail: 0, first: false };
    for (let round = 0; round < 8; round++) {
      const st = rasterState(blocks), gen = st.gen, todo = [...st.files.values()].filter((r) => r.st === 'want');
      if (!todo.length) break;
      let total = 0; for (const r of st.files.values()) if (r.st === 'ok') total += r.size || 0;
      const one = async (rec) => {
        const c = imageCandidates(rec.path, { host, dirs: [...xrefDirs(blocks, rec.path), ...sup] });
        let res = null, got = null;
        try { got = await io.read({ paths: c.paths, host, name: rec.path }); } catch (err) { got = { why: 'bad' }; console.warn('Resim okunamadı', err?.message || err); }
        if (got?.bytes) {
          const b = got.bytes instanceof Uint8Array ? got.bytes : new Uint8Array(got.bytes);
          if (b.length > MAX_FILE || total + b.length > MAX_TOTAL) res = { st: 'big' };
          else { total += b.length; try { res = await toRecord(b); } catch { res = { st: 'bad' }; } }
          res.found = got.path || null;
        } else res = { st: got?.why === 'big' ? 'big' : got?.why === 'bad' ? 'bad' : got?.why === 'blocked' || c.blocked ? 'blocked' : 'missing', why: c.blocked || got?.why || null, found: got?.path || null };
        if (st.gen !== gen) { release(res); return; } // bu arada başka çizim açıldı
        release(rec);
        delete rec.src; delete rec.cut; Object.assign(rec, res);
        sum[res.st === 'ok' ? 'ok' : 'fail']++;
      };
      let i = 0;
      await Promise.all(Array.from({ length: PARALLEL }, async () => { while (i < todo.length && st.gen === gen) await one(todo[i++]); }));
      rebuildImages(doc);
    }
    if (sum.ok || sum.fail) onSettled?.(doc, sum);
  }
  setWantHandler(kick);
  return {
    kick,
    /** Kayıtları yeniden iste: paths verilmezse hepsi */
    reload(blocks, paths = null) {
      const st = rasterState(blocks);
      for (const [p, r] of st.files) if (!paths || paths.includes(p)) r.st = 'want';
      for (const p of paths || []) if (!st.files.has(p)) st.files.set(p, { path: p, st: 'want' });
      return kick(blocks);
    },
    /** Sekmeye dönüldü (Ü5.9): bakılamamış kayıtlar aranır */
    resume(doc) { return [...rasterState(doc.blocks).files.values()].some((r) => r.st === 'want') ? kick(doc.blocks) : null; },
    /** Sekme kapandı: çözülmüş kopyalar bırakılır */
    forget(doc) { resetState(doc.blocks); },
    /** Yeni çizim açıldı */
    reset(doc) { resetState(doc.blocks); rebuildImages(doc); return busy.get(doc.blocks) || null; },
    idle: (blocks) => busy.get(blocks) || Promise.resolve(),
    dispose() { setWantHandler(null); },
  };
}

/** Liste: [{path, key, count, w, h, st, found, why, fw, fh}] — bulunamayanlar önde */
export function imageList(doc) {
  const m = new Map(), st = rasterState(doc.blocks), foreign = new Set();
  for (const b of doc.blocks.values()) if (b?._xref || b?._xdep) for (const e of b.entities || []) foreign.add(e);
  for (const e of rasterEntities(doc)) {
    const d = e._idef;
    if (!d) continue;
    const id = `${String(d.key || '').toUpperCase()}\n${d.path}`;
    let r = m.get(id);
    if (!r) { const f = st.files.get(d.path) || {}; m.set(id, (r = { id, key: d.key || '', path: d.path || '', w: d.w, h: d.h, count: 0, st: f.st || 'want', found: f.found || null, why: f.why || null, cut: !!f.cut, fw: f.w || 0, fh: f.h || 0, type: f.type || '', size: f.size || 0 })); }
    r.count++;
    r.xref = r.xref !== false && foreign.has(e);
  }
  const rank = { missing: 0, blocked: 0, bad: 1, big: 1, want: 2, ok: 3 };
  return [...m.values()].sort((a, b) => rank[a.st] - rank[b.st] || a.path.localeCompare(b.path));
}

/** PDF çözümleyicisi: blob → {w,h,jpeg|rgb|rgba}; parlaklık / karşıtlık / soldurma burada uygulanır */
export async function resolveRasterPdf(src, prim) {
  if (!prim?.raster || !/^blob:/.test(src)) return null;
  const rec = BLOBS.get(src);
  if (!rec) return null;
  const bytes = new Uint8Array(await rec.arrayBuffer()), lut = adjustLut(prim.adj?.b, prim.adj?.c), f = (prim.adj?.f || 0) / 100;
  if (rec.type === 'image/jpeg' && !lut && !f) { const s = jpegSize(bytes); if (s) return { ...s, jpeg: bytes }; }
  let img = rec.type === 'image/bmp' ? fromBmpOf(bytes) : rec.type === 'image/png' ? decodePng(bytes) : null;
  if (!img) img = await canvasPixels(src);
  if (!img || (!lut && !f)) return img;
  const a = img.rgba;
  for (let i = 0; i < a.length; i += 4) for (let k = 0; k < 3; k++) { const x = lut ? lut[a[i + k]] : a[i + k]; a[i + k] = Math.round(x + (255 - x) * f); } // kâğıt beyazına soldurma
  return img;
}
async function canvasPixels(src) {
  if (typeof Image === 'undefined' || typeof document === 'undefined') return null;
  const im = await new Promise((res) => { const q = new Image(); q.onload = () => res(q); q.onerror = () => res(null); q.src = src; });
  if (!im?.naturalWidth) return null;
  const k = Math.min(1, Math.sqrt(24e6 / (im.naturalWidth * im.naturalHeight))), w = Math.max(1, Math.round(im.naturalWidth * k)), h = Math.max(1, Math.round(im.naturalHeight * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.drawImage(im, 0, 0, w, h);
  return { w, h, rgba: new Uint8Array(g.getImageData(0, 0, w, h).data.buffer) };
}
