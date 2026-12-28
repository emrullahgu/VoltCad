// Raster resim (IMAGE) modeli — saf mantık, DOM yok (Ü2.4). Belge: docs/features/resimler.md
// Varlık alanları libredwg-web ile aynıdır: position (sol alt köşe), uPixel / vPixel (bir pikselin dünya vektörleri), imageSize (piksel),
// flags (DXF 70: 1 göster, 2 ekrana hizasızken göster, 4 kırpma sınırını kullan, 8 saydamlık), clipping (280), brightness / contrast /
// fade (281–283), clippingBoundaryType (1 dikdörtgen, 2 çokgen), clippingBoundaryPath, clipMode (290: 1 = ters; R2010+).
// Tanım (IMAGEDEF) varlığın üstünde taşınır: e._idef = {key, path, w, h, px, py, loaded, units, h0}
//   key: ACAD_IMAGE_DICT anahtarı, path: kaydedilen dosya yolu, w × h: piksel, px/py: bir pikselin varsayılan boyu (11/21), h0: özgün tutamaç.
// Böylece kopyalama, geri alma, pano ve .vcad ayrı bir tabloya gerek duymadan çalışır; aynı key'li resimler dosyada tek IMAGEDEF olur.
// Kırpma sınırı piksel koordinatındadır: orijin SOL ÜST pikselin merkezi, y aşağı. Dünya: W = position + u·(px + 0,5) + v·(H − py − 0,5)
import { isPlotLayer } from '../plot/noplot.js';

export const IMG_SHOW = 1, IMG_SHOW_ROTATED = 2, IMG_CLIP = 4, IMG_TRANSPARENT = 8;
/** Boyutu saçma olan (bozuk / kötü niyetli) dosyalar için piksel boyutu üst sınırı: yalnız geçerlilik, bellek ayrılmaz */
export const MAX_DIM = 1e7;

const fin = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
export const imgOrigin = (e) => e.position || e.insertionPoint;
export const imgU = (e) => e.uPixel || e.uVector;
export const imgV = (e) => e.vPixel || e.vVector;
/** Dosyadan (referansla) gelen resim mi (gömülü altlık _src değil) */
export const isRaster = (e) => (e?.type === 'IMAGE' && !e._src) || (e?.type === 'PDFUNDERLAY' && !!e.uPixel); // r6: PDF altlığı aynı alanları taşır (pdfunder.js)
export const isImageRef = (e) => e?.type === 'IMAGE' && !e._src;
/** Geometrisi çizilip yazılabilir mi */
export function validImage(e) {
  const s = e?.imageSize;
  return !!(fin(imgOrigin(e)) && fin(imgU(e)) && fin(imgV(e)) && s && s.x > 0 && s.y > 0 && s.x <= MAX_DIM && s.y <= MAX_DIM);
}
/** Kırpma açık mı (280 = 1 ve 70 bit 4) */
export const clipOn = (e) => !!e.clipping && (e.flags == null || (e.flags & IMG_CLIP) !== 0);
export const clipInverted = (e) => clipOn(e) && (e.clipMode === 1 || e.clipMode === true);

/** Kırpma halkası, piksel koordinatında [[x,y],…] (kapanış noktası tekrarlanmaz); geçersizse null */
export function clipPixels(e) {
  let path = (Array.isArray(e.clippingBoundaryPath) ? e.clippingBoundaryPath : []).filter(fin).map((p) => [p.x, p.y]);
  if (path.length < 2) return null;
  if (path.length === 2 || e.clippingBoundaryType === 1) {
    const [a, b] = path;
    if (a[0] === b[0] || a[1] === b[1]) return null;
    return [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
  }
  const l = path[path.length - 1];
  if (l[0] === path[0][0] && l[1] === path[0][1]) path = path.slice(0, -1);
  return path.length >= 3 ? path : null;
}
export const isPdfUnderlay = (e) => e?.type === 'PDFUNDERLAY' && !!e.uPixel && !!e.imageSize; // ayrıntı: pdfunder.js
/** Sınır sayfanın tamamından farklı mı (kapalı kırpma da saklanır) */
export function hasClip(e) {
  const r = clipPixels(e), { x: W, y: H } = e.imageSize || {};
  if (!r) return false;
  if (e.clipping) return true;
  return !(r.length === 4 && r.every(([x, y]) => (Math.abs(x + 0.5) < 1e-6 || Math.abs(x - W + 0.5) < 1e-6) && (Math.abs(y + 0.5) < 1e-6 || Math.abs(y - H + 0.5) < 1e-6)));
}
const r6 = (v) => Math.round(v * 1e6) / 1e6; // sayfa boyu öğrenilince kaydırılan kırpmanın yuvarlama farkı değişiklik sayılmasın
/** İçerik özeti için sayfa boyundan bağımsız görünüm (src/dxfident.js): PDF'in bulunması nesneyi "değişmiş" yapmasın */
export function underlayIdentity(e) {
  if (!isPdfUnderlay(e)) return e;
  const { imageSize, clippingBoundaryPath, countBoundaryPoints: _n, _und, ...r } = e, { sz: _s, ...u } = _und || {};
  const clip = hasClip(e) ? clippingBoundaryPath.map((p) => ({ x: r6(p.x), y: r6(imageSize.y - p.y) })) : null;
  return { ...r, _und: u, clip };
}
/** Piksel → dünya (varlığın kendi düzleminde) */
export function pixelToWorld(e, px, py) {
  const o = imgOrigin(e), u = imgU(e), v = imgV(e), a = px + 0.5, b = e.imageSize.y - py - 0.5;
  return [o.x + u.x * a + v.x * b, o.y + u.y * a + v.y * b];
}
/** Dünya → piksel; tekil resimde null */
export function worldToPixel(e, x, y) {
  const o = imgOrigin(e), u = imgU(e), v = imgV(e), det = u.x * v.y - u.y * v.x;
  if (!(Math.abs(det) > 0)) return null;
  const dx = x - o.x, dy = y - o.y;
  return [(dx * v.y - dy * v.x) / det - 0.5, e.imageSize.y - (u.x * dy - u.y * dx) / det - 0.5];
}
const worldRing = (e, r) => r.flatMap(([x, y]) => pixelToWorld(e, x, y));
/** Resmin dış köşeleri [x,y,…] (sol alttan başlayarak) */
export function cornerRing(e) {
  const o = imgOrigin(e), u = imgU(e), v = imgV(e), { x: W, y: H } = e.imageSize;
  return [o.x, o.y, o.x + u.x * W, o.y + u.y * W, o.x + u.x * W + v.x * H, o.y + u.y * W + v.y * H, o.x + v.x * H, o.y + v.y * H];
}
/** Görünen bölge: {clip: halkalar | null (tek–çift kuralı), frame: çizilecek çerçeve halkaları} */
export function visibleRegion(e) {
  const full = cornerRing(e), px = clipOn(e) ? clipPixels(e) : null;
  if (!px) return { clip: null, frame: [full] };
  const ring = worldRing(e, px);
  if (clipInverted(e)) return { clip: [full, ring], frame: [full, ring] };
  return { clip: [ring], frame: [ring] };
}

/** Ters kırpma (290 = 1) R2010'dan önce yok: dış çerçeve + iç halka tek "anahtar deliği" çokgeninde birleştirilir (aynı görünüm) */
export function keyholePath(W, H, hole) {
  const out = [[-0.5, -0.5], [W - 0.5, -0.5], [W - 0.5, H - 0.5], [-0.5, H - 0.5]];
  let a = 0; for (let i = 0; i < hole.length; i++) if (hole[i][0] + hole[i][1] < hole[a][0] + hole[a][1]) a = i;
  let s = 0; for (let i = 0; i < hole.length; i++) { const p = hole[i], q = hole[(i + 1) % hole.length]; s += p[0] * q[1] - q[0] * p[1]; }
  const h = [...hole.slice(a), ...hole.slice(0, a)];
  if (s > 0) h.splice(1, h.length - 1, ...h.slice(1).reverse()); // delik, dış halkanın tersi yönde
  return [out[0], out[1], out[2], out[3], out[0], ...h, h[0], out[0]];
}

const clampPct = (v, d) => (Number.isFinite(+v) && v != null ? Math.min(100, Math.max(0, Math.round(+v))) : d);
/** Parlaklık / karşıtlık / soldurma (varsayılan 50 / 50 / 0) */
export const adjustOf = (e) => (e.type === 'PDFUNDERLAY' // PDF altlığında karşıtlık 100 = değişiklik yok (AutoCAD)
  ? { b: 50, c: clampPct(e.contrast, 100) / 2, f: clampPct(e.fade, 0), mono: e._und?.mono ? 1 : 0, bg: e._und?.bg ? 1 : 0 }
  : { b: clampPct(e.brightness, 50), c: clampPct(e.contrast, 50), f: clampPct(e.fade, 0) });
/** 256 girişli renk tablosu; değişiklik yoksa null. AutoCAD'in kesin formülü yayımlanmadı: doğrusal yaklaşım */
export function adjustLut(b = 50, c = 50) {
  if (b === 50 && c === 50) return null;
  const k = c <= 50 ? c / 50 : 50 / Math.max(1, 100 - c), add = ((b - 50) / 50) * 255;
  const t = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) t[i] = Math.round((i - 127.5) * k + 127.5 + add);
  return t;
}

/** Renk ayarı gerekli mi: LUT, tek renk (PDF altlığı) ya da koyu zemine uydurma */
export const needsAdjust = (a, dark = false) => !!a && (!!adjustLut(a.b, a.c) || !!a.mono || (!!a.bg && dark));
/** RGBA dizisini yerinde değiştirir. bg + koyu zemin: açıklık ters çevrilir, renk tonu korunur (siyah çizgi beyaz görünür) */
export function adjustPixels(a, adj, dark = false) {
  const lut = adjustLut(adj.b, adj.c), inv = !!adj.bg && dark;
  for (let i = 0; i < a.length; i += 4) {
    if (!a[i + 3]) continue;
    let r = a[i], g = a[i + 1], b = a[i + 2];
    if (lut) { r = lut[r]; g = lut[g]; b = lut[b]; }
    if (adj.mono) r = g = b = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    if (inv) { const d = 255 - Math.max(r, g, b) - Math.min(r, g, b); r += d; g += d; b += d; }
    a[i] = r; a[i + 1] = g; a[i + 2] = b;
  }
  return a;
}

/** Yolun dosya adı (iki ayırıcı da) */
export const fileOf = (p) => String(p || '').split(/[\\/]/).pop() || '';
export const stemOf = (p) => fileOf(p).replace(/\.[^.]*$/, '');
const up = (s) => String(s ?? '').trim().toUpperCase();

/** Model / kâğıt uzayı blok kayıtları açılıştaki varlık listesini tutar; canlı varlıklar doc.items ve paftalardadır */
export const isSpaceBlock = (name) => /^\*(model|paper)_space\d*$/i.test(String(name));
/** Belgedeki bütün IMAGE varlıkları: model, paftalar, bloklar (paylaşılan nesne bir kez) */
export function* rasterEntities(doc) {
  const seen = new Set();
  const one = function* (e) { if (isRaster(e) && !seen.has(e)) { seen.add(e); yield e; } };
  for (const it of doc?.items?.values?.() || []) yield* one(it?.e);
  for (const L of doc?.layouts || []) { if (L?._doc) { for (const it of L._doc.items.values()) yield* one(it?.e); } else for (const e of L?.entities || []) yield* one(e); }
  for (const [name, b] of doc?.blocks || []) if (!isSpaceBlock(name)) for (const e of b?.entities || []) yield* one(e);
}
/**
 * Basılan sayfalarda görünen IMAGE / PDFUNDERLAY varlıkları. sheets: pafta adları (null: model alanı). Pafta, penceresi varsa modeli de basar; kapalı,
 * donuk ya da yazdırılmayan katmandaki sayılmaz (blok başvurusunun kendi katmanı yalnız donuksa gizler). Bloklar yalnız kullanıldıkları yerde sayılır.
 */
export function printedRasters(doc, sheets) {
  const out = new Set(), done = new Set(), L = doc.layers, prints = (e) => { const y = L?.get?.(e.layer); return !y?.frozen && (e.type === 'INSERT' || (!y?.off && isPlotLayer(e.layer, y))); };
  const walk = (list) => { for (const e of list) { if (!e || !prints(e)) continue; if (isRaster(e)) out.add(e); else if (e.type === 'INSERT' && !done.has(e.name)) { done.add(e.name); walk(doc.blocks?.get(e.name)?.entities || []); } } };
  const space = (d) => walk([...d.items.values()].map((it) => it.e));
  for (const n of sheets) {
    const S = n == null ? null : (doc.layouts || []).find((x) => x.name === n);
    if (S) { if (S._doc) space(S._doc); else walk(S.entities || []); }
    if (n == null || S?.viewports?.length) space(doc);
  }
  return out;
}
/** Çizimdeki resim tanımları: [{key, path, w, h, count, ents}] (key'e göre) */
export function rasterDefs(doc) {
  const m = new Map();
  for (const e of rasterEntities(doc)) {
    const d = e._idef, k = d ? up(d.key || stemOf(d.path)) : '';
    let r = m.get(k);
    if (!r) m.set(k, (r = { key: d?.key || '', path: d?.path || '', w: d?.w || e.imageSize?.x || 0, h: d?.h || e.imageSize?.y || 0, count: 0, ents: [] }));
    r.count++; r.ents.push(e);
  }
  return [...m.values()];
}
/** Çizimde kullanılmayan tanım adı (AutoCAD gibi dosya adı; çakışırsa _2, _3…) */
export function freeDefKey(doc, path) {
  const used = new Map(rasterDefs(doc).map((d) => [up(d.key), d]));
  const base = (stemOf(path) || 'IMAGE').slice(0, 200);
  let k = base;
  for (let n = 2; used.has(up(k)) && up(used.get(up(k)).path) !== up(path); n++) k = `${base}_${n}`;
  return k;
}

/** Yeni IMAGE: genişlik (dünya) ve dönme verilir; en–boy oranı korunur */
export function makeImage({ path, key, w, h, x, y, width, rotation = 0, props = {} }) {
  if (!(w > 0 && h > 0 && w <= MAX_DIM && h <= MAX_DIM && width > 0 && Number.isFinite(x) && Number.isFinite(y))) return null;
  const s = width / w, c = Math.cos(rotation), n = Math.sin(rotation);
  return {
    type: 'IMAGE', ...props, version: 0, position: { x, y, z: 0 }, uPixel: { x: s * c, y: s * n, z: 0 }, vPixel: { x: -s * n, y: s * c, z: 0 }, imageSize: { x: w, y: h },
    flags: IMG_SHOW | IMG_SHOW_ROTATED | IMG_CLIP, clipping: 0, brightness: 50, contrast: 50, fade: 0, clipMode: 0,
    clippingBoundaryType: 1, countBoundaryPoints: 2, clippingBoundaryPath: [{ x: -0.5, y: -0.5 }, { x: w - 0.5, y: h - 0.5 }],
    _idef: { key, path, w, h, px: 1 / w, py: 1 / w, loaded: 1, units: 0 },
  };
}
/** Kırpma alanlarını kur (yeni kopya değil, yama): pts dünya noktaları [[x,y],…]; 2 nokta = dikdörtgen */
export function clipPatch(e, pts, { invert = false } = {}) {
  const px = pts.map(([x, y]) => worldToPixel(e, x, y));
  if (px.some((p) => !p || !p.every(Number.isFinite)) || px.length < 2) return null;
  let path;
  if (px.length === 2) {
    // dünya eksenlerine paralel dikdörtgen: dönük resimde çokgen olur
    const u = imgU(e), v = imgV(e), eps = 1e-9 * (Math.hypot(u.x, u.y) + Math.hypot(v.x, v.y));
    if (Math.abs(u.y) > eps || Math.abs(v.x) > eps) {
      const [[x0, y0], [x1, y1]] = pts;
      return clipPatch(e, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], { invert });
    }
    const [a, b] = px;
    if (a[0] === b[0] || a[1] === b[1]) return null;
    path = [{ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]) }, { x: Math.max(a[0], b[0]), y: Math.max(a[1], b[1]) }];
  } else {
    let s = 0; for (let i = 0; i < px.length; i++) { const p = px[i], q = px[(i + 1) % px.length]; s += p[0] * q[1] - q[0] * p[1]; }
    if (Math.abs(s) < 1e-9) return null;
    path = px.map(([x, y]) => ({ x, y }));
    path.push({ ...path[0] });
  }
  return { clipping: 1, flags: (e.flags ?? 3) | IMG_CLIP, clippingBoundaryType: path.length === 2 ? 1 : 2, countBoundaryPoints: path.length, clippingBoundaryPath: path, clipMode: invert ? 1 : 0 };
}
