// Resim dosyalarının belge başına çözümleme durumu (Ü2.4). Çizim (tess) buradan okur, yükleyici (store.js) buraya yazar.
// Anahtar doc.blocks'tur: model ve bütün paftalar aynı Map'i paylaşır, tess bağlamında hazırdır; kayıt çizime yazılmaz.
//   own: resmin sahibi olan dış referans dosyasının klasörü (yalnız dış referans içeriğindeki göreli yolda, _idef.own); anahtara girer
//   kayıt: {path, own?, st, src, w, h, type, size, found, why, blob}   st: want | ok | missing | blocked | bad | big
const states = new WeakMap();
let onWant = null, onRelease = null;
export function setReleaseHandler(fn) { onRelease = fn; }
/** Yükleyici: tess bilinmeyen bir yol görünce çağrılır (blocks) */
export function setWantHandler(fn) { onWant = typeof fn === 'function' ? fn : null; }
export function rasterState(blocks) {
  let s = states.get(blocks);
  if (!s) states.set(blocks, (s = { files: new Map(), frame: 1, gen: 0 }));
  return s;
}
export const peekState = (blocks) => (blocks && states.get(blocks)) || null;
/** Yeni çizim: önceki çizimin sonuçları unutulur (aynı göreli yol başka dosyayı gösterebilir) */
export function resetState(blocks) {
  const s = rasterState(blocks);
  for (const r of s.files.values()) release(r);
  s.files = new Map(); s.gen++;
  return s;
}
/** blob: URL → Blob (PDF çıktısı özgün baytları buradan alır) */
export const BLOBS = new Map();
export function release(r) { if (r?.src?.startsWith?.('blob:')) { BLOBS.delete(r.src); onRelease?.(r.src); try { URL.revokeObjectURL(r.src); } catch { /* yok say */ } } }
/** Resim tanımının kayıt anahtarı: aynı göreli yol iki dış referansta iki ayrı dosyadır */
export const recKey = (d) => (d?.own ? `${d.path}\n@${d.own}` : d?.path);
/** tess: yolun kaydı; yoksa istek bırakır. Yükleyici yoksa (testler, dışa aktarım) null */
export function fileRecord(blocks, path, key = path, pdf = null, own = null) { // r6: pdf {page, lay}: PDF altlığı (key: pdfunder.js underKey)
  if (!blocks || !path) return null;
  const s = states.get(blocks), r = s?.files.get(key);
  if (r || !onWant) return r || null;
  if (rasterState(blocks).files.size >= MAX_FILES) return null;
  const n = { path, st: 'want', ...(pdf ? { pdf } : {}), ...(own ? { own } : {}) };
  rasterState(blocks).files.set(key, n);
  onWant(blocks);
  return n;
}
/** Bir çizimde izlenen farklı dosya sayısı sınırı */
export const MAX_FILES = 2000;
export const frameMode = (blocks, pdf = false) => peekState(blocks)?.[pdf ? 'pdfFrame' : 'frame'] ?? 1; // r6: PDFFRAME ayrı
