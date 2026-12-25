// Pafta penceresinin ekranda çizimi: kırpma sınırı, dönük görünüm, çerçeve ve pencere içinden model düzenleme (MSPACE)
// görünüm bağıntısı. src/renderer.js çağırır. Belge: docs/features/pafta.md
import { annoViewOf, viewportN, unitMmOf } from '../annoscale.js';
import { withVpLayers } from '../vplayers.js';
import { activeRot, rotFwd, rotInv, rotOf } from './region.js';
import { vpTwist, vpBox, vpLocked, vpModelCenter, setVpModelCenter } from './vp.js';
import { vpClipRings } from '../plot/vpview.js';
import { layoutPageUnitMm } from '../plot/layoutpage.js';

/** Ek açıklamaların pencere ölçeği 1:N (inç kâğıtlı paftada kâğıt birimi 25,4 mm'dir) */
const annoOf = (r, vp, name) => annoViewOf(r.doc, { vpN: viewportN(vp, unitMmOf(r.doc) / layoutPageUnitMm(r.doc, name)), vp });
const ringPath = (ctx, rings, X, Y) => { ctx.beginPath(); for (const q of rings) { for (let i = 0; i < q.length; i += 2) ctx[i ? 'lineTo' : 'moveTo'](X(q[i]), Y(q[i + 1])); ctx.closePath(); } };

/** VPMAX: tuvali kaplayan dönük model görünümü. Çizim ile toScreen aynı merkezi ve açıyı kullanır. */
export function drawMaxView(r, ctx, W, H) {
  const { vp, rot } = r.maxView, annoView = annoOf(r, vp, r.maxView.L?.name);
  ctx.save();
  try {
    if (rot) {
      const side = Math.hypot(W, H) + 2;
      ctx.translate(W / 2, H / 2);
      ctx.rotate(-vpTwist(vp));
      ctx.translate(-side / 2, -side / 2);
      W = H = side;
    }
    withVpLayers(r.doc, vp, () => r.drawTo(ctx, W, H, r.view, { annoView }));
  } finally {
    ctx.restore();
  }
}

/** Model penceresinin içeriği (kırpılmış, ölçekli, gerekirse dönük). renderer.js drawGen gibi bölünebilir: next(bitiş anı) */
export function* viewportGen(r, ctx, W, H, v, vp, dark, opts) {
  let dl = yield;
  const vs = vp.height / vp.viewHeight, s = vs * v.s;
  const X = (x) => (x - v.cx) * v.s + W / 2, Y = (y) => H / 2 - (y - v.cy) * v.s;
  const [bx0, by0, bx1, by1] = vpBox(vp), sx0 = X(bx0), sy0 = Y(by1), sw = vp.width * v.s, sh = vp.height * v.s;
  if (sx0 > W || sy0 > H || sx0 + sw < 0 || sy0 + sh < 0 || !(s > 0)) return; // ekran dışında
  void bx1; void by0;
  const [mx, my] = vpModelCenter(vp), scx = sx0 + sw / 2, scy = sy0 + sh / 2, tw = vpTwist(vp);
  ctx.save(); ctx.beginPath(); ctx.rect(sx0, sy0, sw, sh); ctx.clip();
  const rings = vpClipRings(vp, r.layout.paperDoc);
  if (rings) { ringPath(ctx, rings, X, Y); ctx.clip('evenodd'); }
  // PSLTSCALE=1: pencere içindeki çizgi tipi desenleri kâğıt birimiyle (pencere ölçeğinden bağımsız)
  // anno/annoscale: ek açıklamalı nesneler pencere ölçeğinde (görüntü dönüşümü; belge değişmez)
  const annoView = annoOf(r, vp, r.layout.name), active = r.layout.active?.vp === vp && !opts.noSelection;
  const o = { ...opts, noClear: true, noGrid: true, noSelection: !active, lockFade: !opts.noSelection, darkBg: dark, ltK: r.doc.psltscale === 0 ? 1 : 1 / vs, annoView };
  let w = W, h = H, view = { cx: mx - (scx - W / 2) / s, cy: my + (scy - H / 2) / s, s };
  if (Math.abs(Math.sin(tw)) > 1e-12 || Math.cos(tw) < 0) { // dönük: pencerenin görünen parçasını örten kare, ekran merkezinde döndürülür
    const vx0 = Math.max(0, sx0), vy0 = Math.max(0, sy0), vx1 = Math.min(W, sx0 + sw), vy1 = Math.min(H, sy0 + sh);
    const px = (vx0 + vx1) / 2, py = (vy0 + vy1) / 2, D = Math.hypot(vx1 - vx0, vy1 - vy0) + 2;
    const u = (px - scx) / s, q = -(py - scy) / s, c = Math.cos(tw), n = Math.sin(tw);
    ctx.translate(px, py); ctx.rotate(-tw); ctx.translate(-D / 2, -D / 2);
    w = h = D; view = { cx: mx + c * u + n * q, cy: my - n * u + c * q, s };
  }
  const g = r.drawGen(ctx, w, h, view, o);
  while (!withVpLayers(r.doc, vp, () => g.next(dl)).done) dl = yield; // u2-10a: pencerede donuk / geçersiz kılınan katmanlar (ara verilince belgenin katmanları yerindedir)
  ctx.restore();
}

/** Pencere çerçeveleri: katman renginde (katman kapalıysa görünmez), seçili ve etkin pencere vurgulu; yalnız ekranda */
export function drawVpFrames(r, ctx, W, H, v, dark) {
  const pd = r.layout.paperDoc, X = (x) => (x - v.cx) * v.s + W / 2, Y = (y) => H / 2 - (y - v.cy) * v.s;
  ctx.save();
  for (const it of pd.items.values()) {
    if (it.e.type !== 'VIEWPORT' || !it.bbox) continue;
    const sel = r.selection.has(it.id), act = r.layout.active?.vp === it.e;
    const b = it.bbox, x = X(b[0]), y = Y(b[3]), w = (b[2] - b[0]) * v.s, h = (b[3] - b[1]) * v.s;
    if (act) { ctx.setLineDash([]); ctx.lineWidth = 3; ctx.strokeStyle = r.colors.sel || '#4da3ff'; ctx.strokeRect(x, y, w, h); continue; }
    if (!pd.isVisible(it)) continue;
    ctx.lineWidth = sel ? 2 : 1; ctx.setLineDash(sel ? [6, 4] : []);
    ctx.strokeStyle = sel ? r.colors.sel || '#4da3ff' : r.colorOf(it.prims[0], dark);
    ctx.strokeRect(x, y, w, h);
  }
  const a = r.layout.active;
  if (a) { // kırpılmış etkin pencerede dikdörtgen çerçeve yoktur
    const rings = vpClipRings(a.vp, pd);
    if (rings) { ctx.setLineDash([]); ctx.lineWidth = 3; ctx.strokeStyle = r.colors.sel || '#4da3ff'; ringPath(ctx, rings, X, Y); ctx.stroke(); }
  }
  ctx.restore();
}

// ---------------------------------------------------------------- MSPACE görünüm bağıntısı
// Etkin pencerede r.view MODEL görünümüdür: toWorld/toScreen, yakalama, tutamaç ve bütün araçlar değişmeden modelde çalışır.
// Kâğıt görünümü (active.P) sabittir; kaydırma ve yakınlaştırma pencerenin görünümünü değiştirir. Kilitli pencerede tersine
// pencere sabit kalır, kâğıt birlikte kayar/yakınlaşır (AutoCAD davranışı). Dönük pencerede ekran dönüşü active.rot'tur (region.js).

/** Pencere görünümünün özeti: dışarıdan değiştiyse (geri al, ortak çalışma) model görünümü yeniden kurulur (mspace.js adoptMspace) */
export const msSeen = (vp) => JSON.stringify([vp.displayCenter, vp.viewHeight, vp.twistAngle || 0, vp.viewportCenter, vp.width, vp.height]);
/** Pencereye giriş: kâğıt görünümünden model görünümü */
export function msModelView(P, vp) {
  const vs = vp.height / vp.viewHeight, [mx, my] = vpModelCenter(vp), c = vp.viewportCenter, s = P.s * vs;
  const [dx, dy] = rotInv(rotOf(vp), ((c.x - P.cx) * P.s) / s, ((c.y - P.cy) * P.s) / s);
  return { cx: mx - dx, cy: my - dy, s };
}
/** r.view ile pencere arasındaki bağıntıyı günceller, kâğıt görünümünü döndürür */
export function msPaperView(r) {
  const { vp, P } = r.layout.active, v = r.view, c = vp.viewportCenter;
  if (!(v.s > 0)) return P;
  const R = (r.layout.active.rot = rotOf(vp));
  if (vpLocked(vp)) {
    const [mx, my] = vpModelCenter(vp), s = (v.s * vp.viewHeight) / vp.height;
    const [u, w] = rotFwd(R, mx - v.cx, my - v.cy);
    P.s = s; P.cx = c.x - (u * v.s) / s; P.cy = c.y - (w * v.s) / s;
    return P;
  }
  const n = msModelView(P, vp), eps = 1e-9;
  if (Math.abs(n.s / v.s - 1) < eps && Math.abs(n.cx - v.cx) * v.s < 1e-6 && Math.abs(n.cy - v.cy) * v.s < 1e-6) return P; // değişmedi: yuvarlama birikmesin
  r.layout.active.onTouch?.();
  vp.viewHeight = (vp.height * P.s) / v.s;
  const [dx, dy] = rotInv(R, ((c.x - P.cx) * P.s) / v.s, ((c.y - P.cy) * P.s) / v.s);
  setVpModelCenter(vp, v.cx + dx, v.cy + dy);
  r.layout.active.seen = msSeen(vp);
  return P;
}
/** msModelView'in tersi: model görünümü v iken pencerenin görünüm alanları (pencere değişmez) */
export function vpOfView(P, vp, v) {
  const n = structuredClone(vp), c = vp.viewportCenter, [dx, dy] = rotInv(rotOf(vp), ((c.x - P.cx) * P.s) / v.s, ((c.y - P.cy) * P.s) / v.s);
  n.viewHeight = (vp.height * P.s) / v.s;
  setVpModelCenter(n, v.cx + dx, v.cy + dy);
  return n;
}
/** ZOOM pencere/kapsam: kutu etkin pencereye sığdırılır */
export function msZoomBox(r, x0, y0, w, h, pad) {
  const { vp } = r.layout.active, P = msPaperView(r), c = vp.viewportCenter;
  const R = activeRot(r), ca = R ? Math.abs(R.c) : 1, sa = R ? Math.abs(R.n) : 0, bw = ca * w + sa * h, bh = sa * w + ca * h; // dönük kutunun ekrandaki boyu
  const s = Math.min((vp.width * P.s) / (bw * (1 + 2 * pad)), (vp.height * P.s) / (bh * (1 + 2 * pad)));
  const [dx, dy] = rotInv(R, ((c.x - P.cx) * P.s) / s, ((c.y - P.cy) * P.s) / s);
  return { cx: x0 + w / 2 - dx, cy: y0 + h / 2 - dy, s };
}
