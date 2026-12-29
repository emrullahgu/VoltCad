// Resim dosyası yükleyicisi (Ü2.4): eşzamansız, boyut sınırlı. Dosya erişimi `io` ile verilir (masaüstü: electron/ipc/images.cjs,
// web: kullanıcının seçtiği dosyalar); burada ağ erişimi yoktur. Belge: docs/features/resimler.md
//   io.read({paths, host, name}) → {path, bytes} | {path?, why: 'blocked' | 'big' | 'bad'} | null
import { rasterState, resetState, release, setWantHandler, setReleaseHandler, BLOBS, recKey } from './state.js';
import { imageCandidates } from './paths.js';
import { isAbsPath, dirName, joinPath } from '../xref.js';
import { adjustPixels, needsAdjust, rasterEntities, isRaster, isSpaceBlock, printedRasters } from './image.js';
import { isPdfUnderlay, underKey, pageOf } from './pdfunder.js';
import { env, BASE_MAX, PLOT_MAX, fitK, withPdf, dropPdfs, pageInfo, pdfLayers, renderPart, registerTiles, dropTiles, underRec } from './pdfrender.js';
import { tiffInfo, decodeTiff } from './tiff.js';
import { imageCut } from './cut.js';
import { decodePng, jpegSize } from '../plot/publish.js';
import { rebuildRefs } from '../xref.js';

export const MAX_FILE = 64 << 20;       // tek dosya
export const MAX_TOTAL = 768 << 20;     // bir çizimin resimleri (dosya baytı)
export const MAX_PIXELS = 120e6;        // tarayıcının açacağı piksel (çözülmüş ≈ 480 MB)
const PARALLEL = 3;
let idSeq = 0;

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

setReleaseHandler(dropTiles);
/** PDF altlığı sayfası → kayıt (w × h: punto; k: punto başına piksel). read: baytları yeniden getirir (yakınlaşınca, çıktı alırken) */
async function pdfRecord(bytes, want, id, read) {
  if (!isPdfBytes(bytes)) return { st: 'bad' };
  let first = bytes;
  const run = (fn) => withPdf(id, async () => { const b = first || await read(); first = null; return b; }, fn);
  return run(async (pdf) => {
    first = null;
    const s = await pageInfo(pdf, want.page);
    if (!s) return { st: 'bad', why: 'page', type: 'pdf', size: bytes.length };
    const k = fitK(s.w, s.h, 200 / 72, BASE_MAX), blob = await env.blob(await renderPart(pdf, want, k)), src = URL.createObjectURL(blob);
    BLOBS.set(src, blob);
    return { st: 'ok', type: 'pdf', w: s.w, h: s.h, size: bytes.length, pages: s.pages, layers: await pdfLayers(pdf), k, src, with: run };
  }).catch((err) => ({ st: 'bad', why: err?.name === 'PasswordException' ? 'password' : 'pdf' }));
}
export const isPdfBytes = (b) => { for (let i = 0; i < Math.min(1024, (b?.length || 0) - 5); i++) if (b[i] === 0x25 && b[i + 1] === 0x50 && b[i + 2] === 0x44 && b[i + 3] === 0x46 && b[i + 4] === 0x2d) return true; return false; };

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
/** bmpOf'un tersi; başka biçimdeki BMP (24 bit, BGRA …) null — tuvalden okunur */
export const fromBmpOf = (b) => {
  if (b.length < 122) return null;
  const v = new DataView(b.buffer, b.byteOffset), w = v.getInt32(18, true), h = -v.getInt32(22, true), n = 122 + w * h * 4;
  return [[10, 122], [14, 108], [26, 0x200001], [30, 3], [54, 0xff], [58, 0xff00], [62, 0xff0000], [66, 0xff000000]].every(([i, x]) => v.getUint32(i, true) === x) && w > 0 && h > 0 && b.length >= n ? { w, h, rgba: b.slice(122, n) } : null;
};

/** Çizimdeki resimlerin ilkellerini yeniden kurar (değişti işareti konmaz) */
export function rebuildImages(doc, extra = []) {
  if (!doc) return 0;
  const dirty = doc.dirty, names = new Set(extra);
  let n = 0;
  for (const [k, b] of doc.blocks || []) if (!isSpaceBlock(k) && (b?.entities || []).some(isRaster)) names.add(k);
  const run = (d) => { let k = 0; for (const it of d.items.values()) if (isRaster(it.e)) { d._build(it); k++; } if (k) d.emit?.('change'); n += k; };
  run(doc);
  for (const L of doc.layouts || []) if (L?._doc) run(L._doc);
  if (names.size) n += rebuildRefs(doc, names);
  doc.dirty = dirty;
  return n;
}

/**
 * @param {{io: {read: Function}, docOf: (blocks) => object|null, hostOf: () => string|null, dirs: () => string[]|Promise<string[]>, onSettled?: (doc, sum) => void}} o
 */
export function createImageLoader({ io, docOf: activeDoc, hostOf, dirs = () => [], onSettled = null }) {
  const aside = new WeakMap(); // blocks → {doc, host}: açık sekme olmayan çizim (PUBLISH'e eklenen); resimleri kendi klasöründe aranır
  const docOf = (blocks) => aside.get(blocks)?.doc || activeDoc(blocks);
  const busy = new Map(); // blocks → çalışan iş
  const kick = (blocks) => {
    if (busy.has(blocks)) return busy.get(blocks);
    const job = new Promise((r) => { setTimeout(r, 0); }).then(() => run(blocks)).catch((err) => { console.warn('Resim yükleme', err); }).finally(() => { busy.delete(blocks); });
    busy.set(blocks, job);
    return job;
  };
  /** Dış referans bloğundaki resimler o dosyanın klasöründe de aranır */
  const ids = new WeakMap(), docId = (b) => { if (!ids.has(b)) ids.set(b, ++idSeq); return ids.get(b); };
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
    const host = aside.has(blocks) ? aside.get(blocks).host : hostOf(), sum = { ok: 0, fail: 0, first: false };
    for (let round = 0; round < 8; round++) {
      const st = rasterState(blocks), gen = st.gen, todo = [...st.files.values()].filter((r) => r.st === 'want');
      if (!todo.length) break;
      const seen = new Set(), sizeOf = (p, n) => (seen.has(p) ? 0 : (seen.add(p), n || 0)); // aynı PDF'in sayfaları bir kez sayılır
      let total = 0; for (const r of st.files.values()) if (r.st === 'ok') total += sizeOf(recKey(r), r.size);
      const reads = new Map(), left = new Map(); // çok sayfalı PDF diskten bir kez okunur
      for (const r of todo) if (r.pdf) left.set(recKey(r), (left.get(recKey(r)) || 0) + 1);
      const readFor = (rec, q) => { if (!rec.pdf) return io.read(q); const k = recKey(rec); if (!reads.has(k)) reads.set(k, Promise.resolve().then(() => io.read(q))); return reads.get(k); };
      const done = (rec) => { if (!rec.pdf) return; const k = recKey(rec), n = left.get(k) - 1; left.set(k, n); if (!n) reads.delete(k); };
      const one = async (rec) => {
        // dış referanstaki göreli yol önce o dosyanın klasöründe aranır; ana çizimin klasöründeki aynı adlı resim öne geçmez
        const c = rec.own ? imageCandidates(rec.path, { host: joinPath(rec.own, 'x'), dirs: [...(host && isAbsPath(host) ? [dirName(host)] : []), ...sup] }) : imageCandidates(rec.path, { host, dirs: [...xrefDirs(blocks, rec.path), ...sup] });
        let res = null, got = null;
        try { got = await readFor(rec, { paths: c.paths, host, name: rec.path }); } catch (err) { got = { why: 'bad' }; console.warn('Resim okunamadı', err?.message || err); }
        if (got?.bytes) {
          const b = got.bytes instanceof Uint8Array ? got.bytes : new Uint8Array(got.bytes);
          if (b.length > MAX_FILE || total + (seen.has(recKey(rec)) ? 0 : b.length) > MAX_TOTAL) res = { st: 'big' };
          else {
            total += sizeOf(recKey(rec), b.length);
            const read = async () => { const g = await io.read({ paths: got.path ? [got.path, ...c.paths] : c.paths, host, name: rec.path }).catch(() => null); return g?.bytes ? new Uint8Array(g.bytes) : null; };
            try { res = rec.pdf ? await pdfRecord(b, rec.pdf, `${docId(blocks)}|${gen}|${got.path || rec.path}`, read) : await toRecord(b); } catch { res = { st: 'bad' }; }
          }
          res.found = got.path || null;
        } else res = { st: got?.why === 'big' ? 'big' : got?.why === 'bad' ? 'bad' : got?.why === 'blocked' || c.blocked ? 'blocked' : 'missing', why: c.blocked || got?.why || null, found: got?.path || null };
        if (st.gen !== gen) { release(res); return; } // bu arada başka çizim açıldı
        release(rec);
        delete rec.src; delete rec.cut; Object.assign(rec, res);
        if (rec.with && rec.src) registerTiles(rec.src, rec);
        sum[res.st === 'ok' ? 'ok' : 'fail']++;
      };
      let i = 0;
      await Promise.all(Array.from({ length: PARALLEL }, async () => { while (i < todo.length && st.gen === gen) { const rec = todo[i++]; await one(rec); done(rec); } }));
      rebuildImages(doc);
    }
    if ((sum.ok || sum.fail) && !aside.has(blocks)) onSettled?.(doc, sum);
  }
  setWantHandler(kick);
  return {
    kick,
    /** Kayıtları yeniden iste: paths verilmezse hepsi */
    reload(blocks, paths = null) {
      const st = rasterState(blocks);
      dropPdfs((k) => k.startsWith(`${docId(blocks)}|`)); // değişmiş PDF yeniden okunsun
      const known = new Set();
      for (const r of st.files.values()) if (!paths || paths.includes(r.path)) { r.st = 'want'; known.add(r.path); }
      for (const p of paths || []) if (!known.has(p) && !/\.pdf$/i.test(p)) st.files.set(p, { path: p, st: 'want' });
      return kick(blocks);
    },
    /** Çıktıdan önce: açılmamış paftalardakiler de istenir, hepsi bitene dek beklenir. host verilirse çizim açık sekme değildir (null: yolu bilinmiyor). sheets: basılan paftalar (null öğe: model); verilmezse bütün çizim. Dönüş: bunlarda gösterilemeyenler */
    async settle(doc, host, sheets) {
      if (host !== undefined) aside.set(doc.blocks, { doc, host });
      if (rasterEntities(doc).next().done) return [];
      for (const L of doc.layouts || []) doc.paperDoc?.(L);
      if (imageList(doc).some((r) => r.idle)) rebuildImages(doc);
      for (let i = 0; i < 8 && [...rasterState(doc.blocks).files.values()].some((r) => r.st === 'want'); i++) await kick(doc.blocks);
      return imageList(doc, sheets && printedRasters(doc, sheets)).filter((r) => r.st !== 'ok' && !r.idle);
    },
    /** Sekmeye dönüldü (Ü5.9): bakılamamış kayıtlar aranır */
    resume(doc) { return [...rasterState(doc.blocks).files.values()].some((r) => r.st === 'want') ? kick(doc.blocks) : null; },
    /** Sekme kapandı: çözülmüş kopyalar bırakılır */
    forget(doc) { resetState(doc.blocks); dropPdfs((k) => k.startsWith(`${docId(doc.blocks)}|`)); },
    /** Yeni çizim açıldı */
    reset(doc) { resetState(doc.blocks); dropPdfs((k) => k.startsWith(`${docId(doc.blocks)}|`)); rebuildImages(doc); return busy.get(doc.blocks) || null; },
    idle: (blocks) => busy.get(blocks) || Promise.resolve(),
    dispose() { setWantHandler(null); },
  };
}

/** idle: dosyası daha istenmedi (açılmamış paftadaki resim). Liste: [{path, key, count, w, h, st, found, why, fw, fh}] — bulunamayanlar önde */
export function imageList(doc, ents = null) {
  const m = new Map(), st = rasterState(doc.blocks), foreign = new Set();
  for (const b of doc.blocks.values()) if (b?._xref || b?._xdep) for (const e of b.entities || []) foreign.add(e);
  for (const e of ents || rasterEntities(doc)) {
    const d = e._idef;
    if (!d) continue;
    const pdf = isPdfUnderlay(e), id = `${String(d.key || '').toUpperCase()}\n${recKey(d)}`;
    let r = m.get(id);
    if (!r) { const known = st.files.get(pdf ? underKey(e) : recKey(d)), f = known || {}; m.set(id, (r = { id, ...(known ? {} : { idle: true }), key: d.key || '', path: d.path || '', ...(d.own ? { own: d.own } : {}), w: pdf ? e.imageSize.x : d.w, h: pdf ? e.imageSize.y : d.h, ...(pdf ? { pdf: true, page: pageOf(e), pages: f.pages || 0, sized: !!e._und?.sz } : {}), count: 0, st: f.st || 'want', found: f.found || null, why: f.why || null, cut: !!f.cut, fw: f.w || 0, fh: f.h || 0, type: f.type || '', size: f.size || 0 })); }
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
  const und = underRec(src);
  if (und) { // r6: PDF altlığı çıktıda daha keskin yeniden çizilir (≤ 300 dpi, ≤ PLOT_MAX piksel); koyu zemin uydurması yapılmaz
    try {
      const k = fitK(und.w, und.h, 300 / 72, PLOT_MAX), c = await und.with((pdf) => renderPart(pdf, und.pdf, Math.max(k, und.k)));
      return finish({ w: c.width, h: c.height, rgba: new Uint8Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer) }, prim.adj);
    } catch (err) { console.warn('PDF altlığı çıktısı', err?.message || err); }
  }
  const bytes = new Uint8Array(await rec.arrayBuffer()), f = (prim.adj?.f || 0) / 100;
  if (rec.type === 'image/jpeg' && !needsAdjust(prim.adj) && !f) { const s = jpegSize(bytes); if (s) return { ...s, jpeg: bytes }; }
  let img = rec.type === 'image/bmp' ? fromBmpOf(bytes) : rec.type === 'image/png' ? decodePng(bytes) : null;
  if (!img) img = await canvasPixels(src);
  return finish(img, prim.adj);
}
function finish(img, adj) {
  const f = (adj?.f || 0) / 100;
  if (!img || (!needsAdjust(adj) && !f)) return img;
  const a = img.rgba;
  if (needsAdjust(adj)) adjustPixels(a, adj);
  if (f) for (let i = 0; i < a.length; i += 4) for (let k = 0; k < 3; k++) a[i + k] = Math.round(a[i + k] + (255 - a[i + k]) * f); // kâğıt beyazına soldurma
  return img;
}
export async function canvasPixels(src) {
  if (typeof Image === 'undefined' || typeof document === 'undefined') return null;
  const im = await new Promise((res) => { const q = new Image(); q.onload = () => res(q); q.onerror = () => res(null); q.src = src; });
  if (!im?.naturalWidth) return null;
  const k = Math.min(1, Math.sqrt(24e6 / (im.naturalWidth * im.naturalHeight))), w = Math.max(1, Math.round(im.naturalWidth * k)), h = Math.max(1, Math.round(im.naturalHeight * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.drawImage(im, 0, 0, w, h);
  return { w, h, rgba: new Uint8Array(g.getImageData(0, 0, w, h).data.buffer) };
}
