// Raster resmin çizim ilkelleri (Ü2.4) — geometry.js tess içinden çağrılır.
// {t:'img', src, o, u, v, W, H, alpha: 1, raster: true, clips?: [halkalar, …] (her biri tek–çift; kesişimleri görünür), adj: {b,c,f}}
// Dosya bulunamazsa AutoCAD gibi çerçeve + kayıtlı yol yazılır; yazı ilkeli ph: true (dosyaya yazılmaz).
import { imgOrigin, imgU, imgV, validImage, visibleRegion, adjustOf, IMG_SHOW } from './image.js';
import { fileRecord, frameMode, recKey } from './state.js';
import { isPdfUnderlay, underKey, pageOf, layOf, fitPage } from './pdfunder.js';

/** h: {m, apply, pl, text, out, layer, color, blocks, full} */
export function tessRaster(e, h) {
  if (!validImage(e)) return;
  const pdf = isPdfUnderlay(e), rec = h.full ? null : pdf ? fileRecord(h.blocks, e._idef?.path, underKey(e), { page: pageOf(e), lay: layOf(e) }, e._idef?.own) : fileRecord(h.blocks, e._idef?.path, recKey(e._idef), null, e._idef?.own);
  if (pdf && rec?.st === 'ok') fitPage(e, rec.w, rec.h); // r6: sayfa boyu PDF'ten öğrenilir (içerik özeti değişmez)
  const { m, apply, out } = h, o = imgOrigin(e), u = imgU(e), v = imgV(e), { x: W, y: H } = e.imageSize;
  const reg = visibleRegion(e), shown = e.flags == null || (e.flags & IMG_SHOW) !== 0;
  const ok = rec?.st === 'ok' && shown;
  if (ok) {
    const lin = (p) => [m[0] * p.x + m[2] * p.y, m[1] * p.x + m[3] * p.y];
    const q = { t: 'img', src: rec.src, o: apply(m, o.x, o.y), u: lin(u), v: lin(v), W, H, alpha: 1, raster: true, adj: adjustOf(e), layer: h.layer, color: h.color };
    if (reg.clip) q.clips = [reg.clip.map((r) => { const t = []; for (let i = 0; i < r.length; i += 2) t.push(...apply(m, r[i], r[i + 1])); return t; })];
    out.push(q);
  }
  const fm = frameMode(h.blocks, pdf);
  if (!ok || fm !== 0) {
    const n0 = out.length;
    for (const r of reg.frame) h.pl(r, true);
    if (ok && fm === 2) for (let i = n0; i < out.length; i++) out[i].noplot = true; // IMAGEFRAME 2: ekranda var, çıktıda yok
  }
  if (!ok && shown && rec && rec.st !== 'want') {
    const s = (String(e._idef?.path || '') + (pdf && pageOf(e) > 1 ? ` (${pageOf(e)})` : '')).slice(0, 200), w = Math.hypot(u.x, u.y) * W, k = Math.hypot(v.x, v.y) * H;
    const th = Math.min(k * 0.12, (w * 0.95) / Math.max(1, s.length * 0.75));
    const c = [o.x + (u.x * W + v.x * H) / 2, o.y + (u.y * W + v.y * H) / 2], n0 = out.length;
    h.text(c[0], c[1], th, Math.atan2(u.y, u.x), s, 'center', 'middle');
    for (let i = n0; i < out.length; i++) out[i].ph = true;
  }
}

/** Kırpma dahil görünen kutu [x0,y0,x1,y1] */
export function imgBox(p) {
  const { o, u, v, W, H } = p;
  const box = (r) => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (let i = 0; i < r.length; i += 2) { a = Math.min(a, r[i]); b = Math.min(b, r[i + 1]); c = Math.max(c, r[i]); d = Math.max(d, r[i + 1]); } return [a, b, c, d]; };
  let bb = box([o[0], o[1], o[0] + u[0] * W, o[1] + u[1] * W, o[0] + u[0] * W + v[0] * H, o[1] + u[1] * W + v[1] * H, o[0] + v[0] * H, o[1] + v[1] * H]);
  for (const c of p.clips || []) {
    const q = box(c.flat()), r = [Math.max(bb[0], q[0]), Math.max(bb[1], q[1]), Math.min(bb[2], q[2]), Math.min(bb[3], q[3])];
    if (r[0] <= r[2] && r[1] <= r[3]) bb = r;
  }
  return bb;
}
