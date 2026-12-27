// Canvas 2D çizim motoru
import { isDarkColor } from './options/sysvars.js'; // Ü5.5
import { needsAdjust, adjustPixels } from './raster/image.js'; // Ü2.4
import { mipFor } from './raster/mip.js';
import { tileFor } from './raster/pdfrender.js'; // r6
import { displayColor } from './colors.js';
import { CAP } from './geometry.js';
import { displayModes, displayPrims } from './dispmode.js'; // FILL / QTEXT
import { ltypeTextsFor, DEFAULT_FONT } from './textltype.js';
import { withFallbacks } from './fontstack.js';
import { orderedCandidates } from './perf.js';
import { hatchGradientStyle, drawHatchSegments } from './hatchdraw.js';
import { annoViewOf } from './annoscale.js'; // anno/annoscale
import { otherReps, REP_ALPHA } from './anno/seldisplay.js'; // SELECTIONANNODISPLAY
import { withVpLayers } from './vplayers.js'; // u2-10a
import { vpView, vpClipRings } from './plot/vpview.js'; // r5-plot: hedef, burulma, kırpma sınırı
import { viaSome } from './plot/noplot.js';
import { layoutUnitMm } from './plot/pagesetup.js'; // r5-plot: inç kâğıtlı pafta
import { clipInf, clipInfs } from './infline.js'; // XLINE / RAY
import { vpOff, vpValid } from './layout/vp.js'; // r6-pafta
import { viewportGen, drawVpFrames, msPaperView, msZoomBox, drawMaxView } from './layout/vpdraw.js';
import { tilesOf, tileRect, regionOf, regionBox, centerView, activeRot, rotFwd, rotInv } from './layout/region.js';
import { drawTiles, drawTileFrames, syncTiles } from './layout/tiles.js';
import { gridSpacing } from './tracking.js'; // Ü1.8: GRIDUNIT
import { gridLines } from './draftframe.js';
import { shxEnabled, layoutShx, mappedTtf } from './shx/registry.js'; // u2-9-shx-font: tek çizgili SHX yazısı
import { Surface, HEAVY_ITEMS } from './render/surface.js'; // büyük çizim: dilimli çizim, seçim katmanı

/**
 * u2-9-shx-font: SHX stilindeki yazıyı tek çizgili glif çizgileriyle çizer (src/shx/registry.js layoutShx).
 * Tuval durumu çağırandan: konum, dönüş, genişlik faktörü ve eğiklik dönüşümü uygulanmış; px = büyük harf yüksekliği (piksel).
 */
function drawShxText(ctx, p, px, color) {
  const L = layoutShx(p.sx, p.bx, p.str);
  if (!L.paths.length) return;
  const k = px / L.above;
  const w = L.width * k;
  const dx = p.ha === 'center' ? -w / 2 : p.ha === 'right' ? -w : 0;
  // taban çizgisinin ekran kayması (y aşağı): bottom = alt uzantı, middle = yüksekliğin yarısı, top = tam yükseklik
  const dy = p.va === 'top' || p.va === 'hanging' ? px : p.va === 'middle' ? px / 2 : p.va === 'bottom' || p.va === 'ideographic' ? -L.below * k : 0;
  if (!L._p2d) {
    const path = new Path2D();
    for (const q of L.paths) { path.moveTo(q[0], q[1]); for (let i = 2; i < q.length; i += 2) path.lineTo(q[i], q[i + 1]); }
    L._p2d = path;
  }
  ctx.translate(dx, dy);
  ctx.scale(k, -k);
  ctx.lineWidth = Math.min(1 / k, L.above); // ekranda ≈ 1 piksel
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.stroke(L._p2d);
}

/** POINT işareti: PDMODE 0 nokta (küçük artı), 1 yok, 2 +, 3 ×, 4 yukarı çizgi; +32 daire, +64 kare. r: yarı boy (px) */
export function pointMark(path, x, y, mode = 0, r = 10) {
  const k = mode & 31, seg = (a, b, c, d) => { path.moveTo(x + a, y + b); path.lineTo(x + c, y + d); };
  if (k === 0) { seg(-2, 0, 2, 0); seg(0, -2, 0, 2); }
  else if (k === 2) { seg(-r, 0, r, 0); seg(0, -r, 0, r); }
  else if (k === 3) { seg(-r, -r, r, r); seg(-r, r, r, -r); }
  else if (k === 4) seg(0, 0, 0, -r / 2);
  if (mode & 32) { path.moveTo(x + r / 2, y); path.arc(x, y, r / 2, 0, Math.PI * 2); }
  if (mode & 64) path.rect(x - r / 2, y - r / 2, r, r);
}

/** Çoklu çizginin ekran yolunu kuran işlev: addPl(path, p) */
function plAdder(X, Y, pdm, pdr) {
  return (path, p) => {
    const pts = p.pts;
    if (p.point) { pointMark(path, X(pts[0]), Y(pts[1]), pdm, pdr); return; }
    path.moveTo(X(pts[0]), Y(pts[1]));
    let lx = X(pts[0]), ly = Y(pts[1]);
    for (let i = 2; i < pts.length; i += 2) {
      const x = X(pts[i]), y = Y(pts[i + 1]);
      if (Math.abs(x - lx) < 0.5 && Math.abs(y - ly) < 0.5 && i < pts.length - 2) continue;
      path.lineTo(x, y); lx = x; ly = y;
    }
    if (p.closed) path.closePath();
  };
}
/** Üretecin tamamını tek seferde çalıştırır */
const runAll = (g) => { g.next(); while (!g.next(Infinity).done); };

const NO_BOX = [Infinity, Infinity, -Infinity, -Infinity]; // kutusuz öğe (yalnız XLINE / RAY)
export class Renderer {
  constructor(canvas, doc) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.doc = doc;
    this.view = { cx: 0, cy: 0, s: 1 };
    this.themeDark = true; // arayüz teması; darkBg çizilen arka planın koyuluğudur
    this.colors = {};      // Ü5.5: kullanıcı renkleri {model, paper, sheet, grid, cursor, sel, track}; boş: temaya göre
    this.lwDefault = 25; this.lwScale = 1; // Ü5.5: LWDEFAULT, VCLWSCALE
    this.selection = new Set();
    this.hover = null;
    this.overlay = null; // (ctx, r) => void
    this.showGrid = false;
    this.showLw = false;
    this._raf = 0;
    this._full = true;
    this.cache = document.createElement('canvas');
    this.cacheView = null;
    this.lastFullMs = 0;
    this._interactUntil = 0;
    this._idleTimer = 0;
    this.dpr = window.devicePixelRatio || 1;
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
  }

  /** Etkin alanın (model ya da kâğıt) arka planı koyu mu: beyaz/siyah çizgi rengi buna göre seçilir */
  get darkBg() { const c = this.layout ? this.colors.paper : this.colors.model; return c ? isDarkColor(c) : this.themeDark; }
  set darkBg(v) { this.themeDark = !!v; }
  /** Etkin alanın arka plan rengi. dark verilirse (dışa aktarım) temanın düz rengi */
  backColor(dark = null) { return (dark == null && (this.layout ? this.colors.paper : this.colors.model)) || ((dark ?? this.darkBg) ? '#1b1f24' : '#ffffff'); }

  get W() { return this.canvas.width / this.dpr; }
  get H() { return this.canvas.height / this.dpr; }

  resize() {
    const r = this.canvas.parentElement.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(r.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * this.dpr));
    this.canvas.style.width = r.width + 'px';
    this.canvas.style.height = r.height + 'px';
    this.draw();
  }

  // R: dönük pencerenin içindeyken (MSPACE) model ekranda döner (src/layout/region.js)
  toScreen(x, y) { const v = this.view, R = activeRot(this), d = R ? rotFwd(R, x - v.cx, y - v.cy) : [x - v.cx, y - v.cy]; return [d[0] * v.s + this.W / 2, this.H / 2 - d[1] * v.s]; }
  toWorld(sx, sy) { const v = this.view, R = activeRot(this), u = (sx - this.W / 2) / v.s, w = (this.H / 2 - sy) / v.s; if (!R) return [u + v.cx, w + v.cy]; const d = rotInv(R, u, w); return [d[0] + v.cx, d[1] + v.cy]; }

  /** Pafta görünümü: kâğıt, kâğıt alanı nesneleri ve kırpılmış ölçekli model pencereleri */
  drawLayout(ctx, W, H, v, opts = {}) { runAll(this.layoutGen(ctx, W, H, v, opts)); }
  /** drawLayout'un bölünebilir hali (drawGen gibi) */
  *layoutGen(ctx, W, H, v, opts = {}) {
    let dl = yield;
    const L = this.layout;
    const dark = opts.darkBg ?? this.darkBg;
    ctx.fillStyle = opts.printLayout ? '#ffffff' : (opts.darkBg == null && this.colors.sheet) || (dark ? '#121418' : '#d9dde3'); ctx.fillRect(0, 0, W, H);
    const X = (x) => (x - v.cx) * v.s + W / 2, Y = (y) => H / 2 - (y - v.cy) * v.s;
    const [lx0, ly0, lx1, ly1] = L.limits;
    ctx.fillStyle = this.backColor(opts.darkBg);
    ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = opts.printLayout ? 0 : 12;
    ctx.fillRect(X(lx0), Y(ly1), (lx1 - lx0) * v.s, (ly1 - ly0) * v.s);
    ctx.shadowBlur = 0;
    for (const vp of L.viewports) if (!vpOff(vp) && vpValid(vp)) yield* viewportGen(this, ctx, W, H, v, vp, dark, opts); // r6-pafta: src/layout/vpdraw.js
    yield* this.drawGen(ctx, W, H, v, { ...opts, doc: L.paperDoc, noClear: true, noGrid: true, darkBg: dark });
    if (!opts.noSelection && !opts.printLayout) drawVpFrames(this, ctx, W, H, v, dark);
  }

  zoomExtents() {
    if (this.layout && !this.layout.active) { const [a, b, c, d] = this.layout.limits; this.zoomBox([a, b, c, d], 0.04); return; }
    const ext = this.doc.extents();
    if (!ext) { for (const it of this.doc.items.values()) if (it.inf) return; this.view = tilesOf(this) ? centerView(this, [0, 0], 1) : { cx: 0, cy: 0, s: 1 }; this.request(); return; } // yalnız XLINE/RAY: kapsam yok, görünüm kalır
    this.zoomBox(ext);
  }

  zoomBox([x0, y0, x1, y1], pad = 0.05) {
    const w = Math.max(x1 - x0, 1e-6), h = Math.max(y1 - y0, 1e-6);
    if (this.layout?.active) { this.view = msZoomBox(this, x0, y0, w, h, pad); this.request(); return; } // r6-pafta: MSPACE — pencereye sığdır
    const g = regionOf(this), R = activeRot(this);
    const bw = R ? Math.abs(R.c) * w + Math.abs(R.n) * h : w, bh = R ? Math.abs(R.n) * w + Math.abs(R.c) * h : h;
    const s = Math.min(g[2] / (bw * (1 + 2 * pad)), g[3] / (bh * (1 + 2 * pad)));
    this.view = centerView(this, [(x0 + x1) / 2, (y0 + y1) / 2], isFinite(s) && s > 0 ? s : 1, g);
    this.request();
  }

  /** Kâğıt görünümü {cx, cy, s}; MSPACE'te (layout.active) this.view modeldir, kâğıt görünümü ondan türetilir */
  paperView() { return this.layout?.active ? msPaperView(this) : this.view; }

  /** Etkileşim (kaydır/yakınlaştır): büyük çizimlerde önbellek görüntüsü dönüştürülür, durunca tam çizilir */
  interact() {
    this._interactUntil = performance.now() + 140;
    clearTimeout(this._idleTimer);
    this._idleTimer = setTimeout(() => this.request(), 150);
  }

  zoomAt(sx, sy, factor) {
    this.interact();
    const [wx, wy] = this.toWorld(sx, sy);
    const v = this.view;
    v.s = Math.min(1e9, Math.max(1e-9, v.s * factor));
    const [dx, dy] = rotInv(activeRot(this), (sx - this.W / 2) / v.s, (this.H / 2 - sy) / v.s);
    v.cx = wx - dx;
    v.cy = wy - dy;
    this.request();
  }

  panBy(dx, dy) { this.interact(); const [x, y] = rotInv(activeRot(this), dx / this.view.s, -dy / this.view.s); this.view.cx -= x; this.view.cy -= y; this.request(); }

  /** Tam yeniden çizim iste (görünüm, çizim, seçim veya katman değişti) */
  request() {
    this._full = true;
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(); });
  }

  /** Seçim (ve kaplama) değişti; çizim aynı. Büyük çizimde bütün çizim yeniden çizilmez (src/render/surface.js) */
  requestSelection() { this._selReq = true; this.schedule(); }

  /** Yalnızca kaplama (imleç, önizleme, vurgu) yenilensin */
  requestOverlay() { this._busyAt = performance.now(); this.schedule(); }
  /** İmleç son 100 ms içinde oynadı mı (arka plandaki çizim dilimi kısalır) */
  pointerBusy() { return performance.now() - (this._busyAt ?? -1e9) < 100; }
  schedule() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(); });
  }

  /** Çizgi tipi deseni → ekran pikseli cinsinden kesik dizisi (ltK: pafta penceresi PSLTSCALE katsayısı) */
  dashFor(p, s, ltK = 1) {
    const L = this.doc.layers.get(p.tl ?? p.layer);
    const name = p.lt ?? L?.lt;
    if (!name || name === 'CONTINUOUS' || name === 'BYLAYER' || name === 'BYBLOCK') return null;
    const def = this.doc.ltypes.get(name);
    if (!def || !def.total) return null;
    const k = (this.doc.ltscale || 1) * (p.lts || 1) * s * ltK;
    if (def.total * k < 4 || def.total * k > 5000) return null;
    const arr = [];
    for (const v of def.pattern) {
      const want = v >= 0 ? 'd' : 'g';
      const len = v > 0 ? v * k : v === 0 ? 0.8 : -v * k;
      if (arr.length && arr[arr.length - 1].k === want) arr[arr.length - 1].v += len; else arr.push({ k: want, v: len });
    }
    if (arr[0]?.k === 'g') { arr.push(arr.shift()); if (arr.length > 1 && arr.at(-2).k === 'g') arr.at(-2).v += arr.pop().v; } // boşlukla başlayan desen: sona taşınan boşluk öncekiyle birleşir
    if (arr.length % 2) arr.push({ k: 'g', v: 0 });
    return arr.map((a) => a.v);
  }

  /** Sonsuz doğru: görünüm dikdörtgenine kırpılır; kesikli desen bazdan tam kat uzaklıkta başlar (kaydırmada yerinde durur) */
  clipInfinite(p, s, ltK, rect) {
    const pad = 24 / s, r = [rect[0] - pad, rect[1] - pad, rect[2] + pad, rect[3] + pad], dash = this.dashFor(p, s, ltK);
    if (!dash) return clipInf(p, r);
    const def = this.doc.ltypes.get(p.lt ?? this.doc.layers.get(p.tl ?? p.layer)?.lt);
    return clipInf(p, r, def.elems ? def.total * (this.doc.ltscale || 1) * (p.lts || 1) * ltK : dash.reduce((a, v) => a + +v.toFixed(1), 0) / s);
  }

  /** Karmaşık çizgi tipinin gömülü yazıları (GAS vb.) yazı kuyruğuna eklenir; vb: görünüm sınırı [x0,y0,x1,y1] (dışındakiler atlanır) */
  ltypeTexts(p, s, ltK, col, isSel, texts, vb = null) {
    const name = p.lt ?? this.doc.layers.get(p.tl ?? p.layer)?.lt;
    const def = name && this.doc.ltypes.get(name);
    if (!def?.elems) return;
    for (const q of ltypeTextsFor(p, def, (this.doc.ltscale || 1) * (p.lts || 1) * ltK, this.doc.textStyles)) {
      const px = q.h * s;
      if (px < 1.2) continue;
      if (vb) { const r = q.h * ((q.str.length + 2) * Math.max(1, q.wf || 1) + Math.abs(Math.tan(q.obl || 0))); if (q.x + r < vb[0] || q.x - r > vb[2] || q.y + r < vb[1] || q.y - r > vb[3]) continue; }
      texts.push({ p: { ...q, ha: 'left', va: 'alphabetic' }, col, px, isSel });
    }
  }

  lineWidthFor(p) {
    if (!this.showLw) return 1;
    const L = this.doc.layers.get(p.wl ?? p.layer);
    let v = p.lw ?? L?.lw ?? this.lwDefault;
    if (v < 0) v = this.lwDefault; // -3: Varsayılan
    return Math.max(1, Math.min(12 * Math.max(1, this.lwScale), (v / 100 / 25.4) * 96 * this.lwScale));
  }

  layerColor(name) { return this.doc.layers.get(name)?.color || '#ffffff'; }
  colorOf(p, dark = this.darkBg) { // dark: çizilen zemin (dışa aktarım / baskı ekrandakinden farklı olabilir)
    const hex = p.tc || displayColor(p.color || this.layerColor(p.cl ?? p.layer), dark); // u2-2-ole-onizleme: tc = OLE önizlemesinin gerçek rengi
    const L = this.doc.layers.get(p.layer);
    const a = (this._entAlpha ?? 1 - Math.min(90, L?.transparency || 0) / 100) * (L?.locked ? this._lockAlpha ?? 1 : 1); // Ü3.6: nesne saydamlığı katmanınkini ezer; LAYLOCKFADECTL
    if (a >= 1) return hex;
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a.toFixed(2)})`;
  }

  /** Görünen dünya kutusu (bölünmüş model alanında etkin bölmeninki) */
  viewRect() { return regionBox(this); }

  /** İlkelin (nesnenin ya da katmanının) çizgi tipinde gömülü yazı var mı */
  hasLtypeText(p) { const n = p.lt ?? this.doc.layers.get(p.layer)?.lt; return !!(n && this.doc.ltypes.get(n)?.elems); }

  // ---- büyük çizim yüzeyi (src/render/surface.js) için parçalar
  /** Seçim çizgisi olmadan çizim; q: yalnız bu ekran dikdörtgenine değenler */
  bodyGen(ctx, v, { sel = new Set(this.selection), q = null } = {}) {
    const o = { noSelStroke: true, sel, q };
    return this.layout ? this.layoutGen(ctx, v.W, v.H, v, o) : this.drawGen(ctx, v.W, v.H, v, o);
  }
  /** Çizgi kalınlığı ve nokta işaretinin kutu dışına taşma payı (piksel) */
  patchPad() {
    const pdz = +this.doc.header?.PDSIZE || 0;
    return (this.showLw ? 12 * Math.max(1, this.lwScale) : 1) + (pdz > 0 ? pdz * this.view.s : ((pdz < 0 ? -pdz : 5) / 100) * this.H) / 2;
  }
  /** Ekran dikdörtgenine düşen aday sayısı */
  countIn(q, v) {
    const m = this.patchPad(), x0 = (q[0] - m - v.W / 2) / v.s + v.cx, x1 = (q[2] + m - v.W / 2) / v.s + v.cx;
    const y0 = (v.H / 2 - q[3] - m) / v.s + v.cy, y1 = (v.H / 2 - q[1] + m) / v.s + v.cy;
    return orderedCandidates(this.doc, x0, y0, x1, y1).length;
  }
  /** Yalnız seçim çizgisi (drawGen'in sonundaki selPath ile aynı kurallar); chunk ilkelde bir basılır */
  *selectionGen(ctx, v, chunk = 4000) {
    let dl = yield;
    const { cx, cy, s, W, H } = v, X = (x) => (x - cx) * s + W / 2, Y = (y) => H / 2 - (y - cy) * s;
    const doc = this.layout ? this.layout.paperDoc : this.doc, annoView = annoViewOf(doc);
    const vx0 = -W / 2 / s + cx, vx1 = W / 2 / s + cx, vy0 = -H / 2 / s + cy, vy1 = H / 2 / s + cy;
    const pdz = +doc.header?.PDSIZE || 0;
    const addPl = plAdder(X, Y, +doc.header?.PDMODE || 0, (pdz > 0 ? pdz * s : ((pdz < 0 ? -pdz : 5) / 100) * (this.H || 600)) / 2);
    let path = new Path2D(), n = 0, k = 0;
    const flush = () => {
      if (!n) return;
      ctx.save(); ctx.strokeStyle = this.colors.sel || '#4da3ff'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.stroke(path); ctx.restore();
      path = new Path2D(); n = 0;
    };
    for (const id of [...this.selection]) {
      if ((++k & 127) === 0 && performance.now() >= dl) dl = yield;
      let it = doc.items.get(id);
      if (!it || !(it.bbox || it.inf)) continue;
      if (annoView && it.e._anno) { const v = annoView(it); if (!v || !(v.bbox || it.inf)) continue; if (v !== it) it = { id, e: it.e, prims: v.prims, bbox: v.bbox, inf: it.inf }; }
      const b = it.bbox || NO_BOX;
      const out = b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1;
      if (out && !it.inf) continue;
      const px = Math.max(b[2] - b[0], b[3] - b[1]) * s;
      for (let p of it.prims) {
        const inf = p.infinite;
        if ((out && !inf) || !this.doc.primVisible(p)) continue;
        if (inf && !(p = clipInf(p, [vx0, vy0, vx1, vy1]))) continue;
        if (p.t === 'pl') {
          if ((px < 0.6 && !p.point && !inf) || (p.curve && p.closed && px < 4)) continue;
          addPl(path, p); n++;
        } else if (p.t === 'fill') for (const r of p.rings) { addPl(path, { pts: r, closed: true }); n++; }
      }
      if (n >= chunk) flush();
    }
    flush();
  }

  /** Belirli bir bağlama (ekran veya dışa aktarım) çizer */
  drawTo(ctx, W, H, view, opts = {}) { runAll(this.drawGen(ctx, W, H, view, opts)); }

  /**
   * drawTo'nun bölünebilir hali: ilk next() hazırlar, sonraki next(son) performance.now() ≥ son olana dek çizer.
   * opts.q: ekran dikdörtgeni [x0, y0, x1, y1] — yalnız ona değen nesneler; opts.sel: seçim kümesi (yoksa this.selection);
   * opts.noSelStroke: seçili yazılar seçim renginde, seçim çizgisi yok.
   */
  *drawGen(ctx, W, H, view, opts = {}) {
    let dl = yield;
    const { cx, cy, s } = view;
    const X = (x) => (x - cx) * s + W / 2, Y = (y) => H / 2 - (y - cy) * s;
    let [vx0, vy1] = [(0 - W / 2) / s + cx, (H / 2) / s + cy];
    let [vx1, vy0] = [(W / 2) / s + cx, (H / 2 - H) / s + cy];
    this._cull = opts.cull || null; // r5-plot: burulmuş pencere — görünen alan tuval dikdörtgeni değil, pencerenin model kutusu
    if (opts.cull) [vx0, vy0, vx1, vy1] = opts.cull;
    else if (opts.q) {
      const q = opts.q, m = this.patchPad();
      vx0 = (q[0] - m - W / 2) / s + cx; vx1 = (q[2] + m - W / 2) / s + cx;
      vy0 = (H / 2 - q[3] - m) / s + cy; vy1 = (H / 2 - q[1] + m) / s + cy;
    }
    const dark = opts.darkBg ?? this.darkBg;
    const doc = opts.doc || this.doc;
    const ltK = opts.ltK || 1;
    const annoView = opts.annoView !== undefined ? opts.annoView : annoViewOf(doc); // anno/annoscale: görünürlük / pencere ölçeği
    if (!opts.noClear) { ctx.fillStyle = opts.bg ?? this.backColor(opts.darkBg); ctx.fillRect(0, 0, W, H); }
    if (this.showGrid && !opts.noGrid) this.drawGrid(ctx, W, H, view, dark);

    // kilitli katman soldurması yalnız ekranda (dışa aktarım noSelection ile çizer; pafta pencereleri opts.lockFade taşır)
    const lockA = (this._lockAlpha = opts.noSelection && !opts.lockFade ? 1 : this.lockAlpha ?? 1);
    const strokes = new Map();
    const texts = [];
    const sel = opts.noSelection ? null : opts.sel || this.selection;
    const selPath = opts.noSelStroke ? null : new Path2D();
    // Her anahtar için yol parçaları: tek dev Path2D yerine ~4000 segmentlik parçalar (Skia kontur maliyeti)
    const pathFor = (key) => {
      let g = strokes.get(key);
      if (!g) { g = { list: [new Path2D()], n: 0 }; strokes.set(key, g); }
      if (g.n > 4000) { g.list.push(new Path2D()); g.n = 0; }
      g.n += 8;
      return g.list[g.list.length - 1];
    };
    const pdm = +doc.header?.PDMODE || 0, pdz = +doc.header?.PDSIZE || 0; // Ü1.10: nokta görünümü (AutoCAD)
    const pdr = (pdz > 0 ? pdz * s : ((pdz < 0 ? -pdz : 5) / 100) * (this.H || 600)) / 2;
    const addPl = plAdder(X, Y, pdm, pdr);

    let tick = 0;
    // yakın görünümde yalnız ızgara adayları (çizim sırası korunur); uzakta doc.order
    // anno/annoscale: pencerede büyüyen ek açıklamalı nesneler için ızgara sorgusu payı (kayıtlı sınır CANNOSCALE boyutunda)
    const dMode = displayModes(doc);
    const aPad = annoView?.pad && doc.order.length >= 4096 ? annoView.pad() : 0;
    for (const id of orderedCandidates(doc, vx0 - aPad, vy0 - aPad, vx1 + aPad, vy1 + aPad)) {
      if ((++tick & 127) === 0 && performance.now() >= dl) { dl = yield; this._lockAlpha = lockA; this._cull = opts.cull || null; }
      let it = doc.items.get(id);
      if (!it || !(it.bbox || it.inf) || doc._isoHidden?.has(id)) continue; // ISOLATEOBJECTS / HIDEOBJECTS
      if (annoView && it.e._anno) { const v = annoView(it); if (!v || !(v.bbox || it.inf)) continue; if (v !== it) it = { id, e: it.e, prims: v.prims, bbox: v.bbox, inf: it.inf }; }
      const b = it.bbox || NO_BOX;
      const out = b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1;
      if ((out && !it.inf) || opts.noPlot?.has(it.e.layer)) continue; // yazdırılmayan katmandaki blok başvurusu içindekilerle birlikte (pdf.js)
      const isSel = sel?.has(id);
      this._entAlpha = it.e.transparencyType === 3 ? Math.max(0.1, ((it.e.transparency ?? 255) & 255) / 255) : null;
      // çok küçük varlıklar tek nokta olarak
      const pxSize = Math.max(b[2] - b[0], b[3] - b[1]) * s;
      for (let p of dMode ? displayPrims(it.prims, dMode, it.e.type) : it.prims) {
        if (out && !p.infinite) continue;
        if (!this.doc.primVisible(p) || (opts.noPlot && (p.noplot || p.oleFrame || opts.noPlot.has(p.layer) || viaSome(p, (l) => opts.noPlot.has(l))))) continue; // noPlot: baskıda çizilmeyen katmanlar
        const inf = p.infinite;
        if (inf && !(p = this.clipInfinite(p, s, ltK, [vx0, vy0, vx1, vy1]))) continue;
        const col = it.e._paper ? opts.bg ?? this.backColor(opts.darkBg) : this.colorOf(p, dark); // _paper: PDF'in kâğıt beyazı (src/viewer/pdfopen.js)
        if (p.t === 'pl') {
          if (pxSize < 0.6 && !p.point && !inf) { const path = pathFor(col); path.moveTo(X(b[0]), Y(b[1])); path.lineTo(X(b[0]) + 0.6, Y(b[1])); continue; }
          if (p.curve && p.closed && pxSize < 4) {
            // çok küçük daire/eğri: kutu ile temsil (ayrıntı seviyesi)
            const path = pathFor(col); const x0 = X(b[0]), y0 = Y(b[3]);
            path.rect(x0, y0, Math.max(0.6, (b[2] - b[0]) * s), Math.max(0.6, (b[3] - b[1]) * s));
            continue;
          }
          if (p.width && p.width * s > 1.5) { texts.push({ wide: true, p, col }); }
          const dash = p.point ? null : this.dashFor(p, s, ltK);
          if (dash) this.ltypeTexts(p, s, ltK, col, isSel, texts, [vx0, vy0, vx1, vy1]);
          const lwp = this.lineWidthFor(p);
          addPl(pathFor(dash || lwp !== 1 ? `${col}|${lwp}|${dash ? dash.map((v) => v.toFixed(1)).join(',') : ''}` : col), p);
          if (isSel && selPath) addPl(selPath, p);
        } else if (p.t === 'fill') {
          this.drawFill(ctx, p, col, X, Y, s, dark);
          if (isSel && selPath) for (const r of p.rings) addPl(selPath, { pts: r, closed: true });
        } else if (p.t === 'text') {
          const px = p.h * s;
          if (px < 1.2) continue;
          texts.push({ p, col, px, isSel });
        } else if (p.t === 'img') {
          if (p.raster) yield* flushMid.call(this); // Ü2.4: çizim sırası — resmin altında kalan çizgiler resimle örtülür
          this.drawImage(ctx, p, X, Y, s, opts);
        } else if (p.t === 'wipe') {
          // WIPEOUT (src/wipeout.js): altında kalanların bekleyen toplu çizimleri basılır, maske zemin rengiyle doldurulur
          yield* flushMid.call(this);
          this.drawFill(ctx, p, opts.bg ?? this.backColor(opts.darkBg), X, Y, s, dark);
        }
      }
    }
    yield* flushBatched.call(this);
    /** Döngü ortasında basım: ara verilirken başka çizim (dışa aktarım, yama) ortak saydamlık durumunu değiştirmiş olabilir */
    function* flushMid() { const a = this._entAlpha; yield* flushBatched.call(this); this._entAlpha = a; this._lockAlpha = lockA; }
    /** Toplu çizgi ve yazı çizimlerini basar (çizim sonunda ve her WIPEOUT maskesinden önce) */
    function* flushBatched() {
      ctx.lineWidth = opts.lineWidth || 1;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
      for (const [key, g] of strokes) {
        const [col, lw, dash] = key.split('|'); // renk rgba(...) olabilir; içinde '|' yok
        ctx.strokeStyle = col;
        ctx.lineWidth = lw ? +lw * (opts.lineWidth || 1) : (opts.lineWidth || 1);
        ctx.setLineDash(dash ? dash.split(',').map(Number) : []);
        for (const path of g.list) { ctx.stroke(path); if (performance.now() >= dl) dl = yield; }
      }
      ctx.setLineDash([]); ctx.lineWidth = opts.lineWidth || 1;
      for (const t of texts) {
        if ((++tick & 63) === 0 && performance.now() >= dl) dl = yield;
        if (t.wide) {
          const path = new Path2D(); addPl(path, t.p);
          ctx.save(); ctx.lineWidth = t.p.width * s; ctx.strokeStyle = t.col; ctx.lineCap = 'butt'; ctx.stroke(path); ctx.restore();
          continue;
        }
        const { p, col, px } = t;
        ctx.save();
        ctx.translate(X(p.x), Y(p.y));
        ctx.rotate(-p.rot);
        // genişlik faktörü ve eğiklik (eğim açısı genişlikten bağımsız: x' = wf·x + tan(obl)·y)
        if ((p.wf && p.wf !== 1) || p.obl) ctx.transform(p.wf || 1, 0, -Math.tan(p.obl || 0), 1, 0, 0);
        if (px < 3) {
          // okunamayacak kadar küçük yazılar: gri çubuk
          ctx.fillStyle = col; ctx.globalAlpha = 0.35;
          const w = p.str.length * px * 0.75;
          ctx.fillRect(p.ha === 'center' ? -w / 2 : p.ha === 'right' ? -w : 0, -px, w, px);
        } else if (p.sx && shxEnabled()) {
          drawShxText(ctx, p, px, t.isSel ? '#4da3ff' : col);
        } else {
          const fam = (p.tf && mappedTtf(p.tf)) || p.ff || DEFAULT_FONT; // u2-9-shx-font: TrueType aile eşlemesi
          ctx.font = `${p.fi ? 'italic ' : ''}${p.fb ? 'bold ' : ''}${(px / CAP).toFixed(1)}px ${withFallbacks(fam)}`; // macOS/Linux yedekleri (Linux: Arial → Liberation Sans)
          ctx.textAlign = p.ha; ctx.textBaseline = p.va;
          ctx.fillStyle = t.isSel ? this.colors.sel || '#4da3ff' : col;
          ctx.fillText(p.str, 0, 0);
        }
        ctx.restore();
      }
      strokes.clear(); texts.length = 0;
    }
    if (sel && sel.size && selPath) {
      ctx.save();
      ctx.strokeStyle = this.colors.sel || '#4da3ff'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
      ctx.stroke(selPath);
      ctx.restore();
      const reps = otherReps(doc, sel);
      if (reps) { ctx.save(); ctx.globalAlpha = REP_ALPHA; this.drawTo(ctx, W, H, view, { ...opts, doc: reps, noClear: true, noGrid: true, noSelection: true, annoView: null }); ctx.restore(); }
    }
  }

  /** Altlık resim (dataURL); yüklenince yeniden çizim istenir */
  drawImage(ctx, p, X, Y, s, opts) {
    this.imgCache ??= new Map();
    let img = this.imgCache.get(p.src);
    if (!img) { img = new Image(); img.onload = () => this.request(); img.src = p.src; this.imgCache.set(p.src, img); }
    if (!img.complete || !img.naturalWidth) return;
    const { o, u, v, W, H } = p, iw = img.naturalWidth, ih = img.naturalHeight;
    const dark = opts.darkBg ?? this.darkBg, tile = p.raster && p.adj?.bg != null ? this.pdfTile(ctx, p, X, Y, s) : null; // r6: PDF altlığı
    if (p.adj) img = this.adjustedImage(img, p, dark); // Ü2.4: parlaklık / karşıtlık
    const ox = X(o[0] + v[0] * H), oy = Y(o[1] + v[1] * H); // sol-üst köşe
    ctx.save();
    for (const rings of p.clips || []) { // kırpma bölgeleri kesiştirilir
      const path = new Path2D();
      for (const r of rings) { for (let i = 0; i < r.length; i += 2) path[i ? 'lineTo' : 'moveTo'](X(r[i]), Y(r[i + 1])); path.closePath(); }
      ctx.clip(path, 'evenodd');
    }
    ctx.globalAlpha = p.raster ? 1 - (p.adj?.f || 0) / 100 : opts.imageAlpha ?? p.alpha; // soldurma: zemine karışır
    ctx.transform(u[0] * s * (W / iw), -u[1] * s * (W / iw), -v[0] * s * (H / ih), v[1] * s * (H / ih), ox, oy);
    ctx.imageSmoothingQuality = 'high';
    if (tile) { // keskin parça tabanın yerine geçer (üst üste binen yarı saydam kenarlar koyulaşmasın)
      const [a, b, c, d] = tile.box, x0 = a * iw / W, y0 = ih - d * ih / H, w = (c - a) * iw / W, h = (d - b) * ih / H, q = new Path2D();
      q.rect(0, 0, iw, ih); q.rect(x0, y0, w, h);
      ctx.drawImage(p.adj ? this.adjustedImage(tile.img, p, dark, tile) : tile.img, x0, y0, w, h);
      ctx.clip(q, 'evenodd');
    }
    if (typeof document !== 'undefined') { // r6: büyük resim uzaktan küçültülmüş kopyasıyla çizilir (src/raster/mip.js)
      const t = ctx.getTransform?.(), k = t ? Math.max(Math.hypot(t.a, t.b), Math.hypot(t.c, t.d)) * iw / (img.naturalWidth || img.width) : 0;
      img = mipFor(img, img.naturalWidth || img.width, img.naturalHeight || img.height, k, (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }));
    }
    ctx.drawImage(img, 0, 0, iw, ih);
    ctx.restore();
  }
  /** r6: PDF altlığının görünen bölgesi için yüksek çözünürlüklü parça (src/raster/pdfrender.js); gerekmiyorsa null */
  pdfTile(ctx, p, X, Y, s) {
    const c = ctx.canvas, t = ctx.getTransform?.(), k = t ? Math.hypot(t.a, t.b) : 1;
    if (!c || !(k > 0) || t.b || t.c) return null;
    const x = (px) => ((px - t.e) / t.a - X(0)) / s, y = (py) => (Y(0) - (py - t.f) / t.d) / s;
    return tileFor(p, [x(0), y(c.height), x(c.width), y(0)], s * k, () => this.request());
  }
  /** Ü2.4: parlaklık / karşıtlık uygulanmış kopya (en çok 16 MP, son 12 sonuç saklanır); değişiklik yoksa resmin kendisi */
  adjustedImage(img, p, dark = false, tile = null) {
    if (!needsAdjust(p.adj, dark) || typeof document === 'undefined') return img;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, tag = `${p.adj.c}${p.adj.mono ? 'm' : ''}${p.adj.bg && dark ? 'd' : ''}`;
    const key = `${p.adj.b}|${tag}|${p.src}`, m = tile ? (tile.adj ??= new Map()) : (this.adjCache ??= new Map());
    let c = m.get(key);
    if (!c) {
      const k = Math.min(1, Math.sqrt(16e6 / (iw * ih)));
      c = document.createElement('canvas'); c.width = Math.max(1, Math.round(iw * k)); c.height = Math.max(1, Math.round(ih * k));
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
      const d = g.getImageData(0, 0, c.width, c.height);
      adjustPixels(d.data, p.adj, dark);
      g.putImageData(d, 0, 0);
      m.set(key, c);
      let px = 0; for (const q of m.values()) px += q.width * q.height; // r6: bellek üst sınırı (≈ 320 MB), en eski önce
      for (const [o, q] of m) { if (m.size <= 1 || (m.size <= 12 && px <= 80e6)) break; px -= q.width * q.height; m.delete(o); }
    }
    return c;
  }

  drawFill(ctx, p, col, X, Y, s, dark) {
    const path = new Path2D();
    for (const r of p.rings) {
      path.moveTo(X(r[0]), Y(r[1]));
      for (let i = 2; i < r.length; i += 2) path.lineTo(X(r[i]), Y(r[i + 1]));
      path.closePath();
    }
    if (p.gradient) { const g = hatchGradientStyle(ctx, p, X, Y, s); if (g) { ctx.fillStyle = g; ctx.fill(path, 'evenodd'); return; } } // gradyan dolgu (src/hatchpat.js)
    if (!p.hatch) { ctx.fillStyle = col; ctx.fill(path, 'evenodd'); return; }
    // desenli tarama: kesikli desen çizgileri önceden kırpılmış parçalar olarak (src/hatchpat.js, ilkel başına önbellek)
    if (p.lines?.length && drawHatchSegments(ctx, p, col, X, Y, s, this._cull)) return;
    ctx.save();
    ctx.clip(path, 'evenodd');
    let drawn = false;
    if (p.lines?.length) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const r of p.rings) for (let i = 0; i < r.length; i += 2) { minX = Math.min(minX, r[i]); maxX = Math.max(maxX, r[i]); minY = Math.min(minY, r[i + 1]); maxY = Math.max(maxY, r[i + 1]); }
      const diag = Math.hypot(maxX - minX, maxY - minY), mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
      const hp = new Path2D();
      let count = 0;
      for (const L of p.lines) {
        const dx = Math.cos(L.angle), dy = Math.sin(L.angle);
        const nx = -dy, ny = dx;
        const off = L.offset.x * nx + L.offset.y * ny; // çizgiler arası dik mesafe
        if (!(Math.abs(off) * s >= 2.5)) continue;
        const step = Math.abs(off);
        const d0 = (mx - L.base.x) * nx + (my - L.base.y) * ny;
        const k0 = Math.floor((d0 - diag / 2) / step), k1 = Math.ceil((d0 + diag / 2) / step);
        if (k1 - k0 > 3000) continue;
        for (let k = k0; k <= k1; k++) {
          const d = k * step;
          const px = L.base.x + nx * d, py = L.base.y + ny * d;
          const t = (mx - px) * dx + (my - py) * dy;
          const cx = px + dx * t, cy = py + dy * t;
          hp.moveTo(X(cx - dx * diag), Y(cy - dy * diag)); hp.lineTo(X(cx + dx * diag), Y(cy + dy * diag));
          count++;
        }
      }
      if (count) { ctx.strokeStyle = col; ctx.lineWidth = 0.8; ctx.stroke(hp); drawn = true; }
    }
    if (!drawn) { ctx.globalAlpha = dark ? 0.18 : 0.12; ctx.fillStyle = col; ctx.fill(path, 'evenodd'); }
    ctx.restore();
  }

  drawGrid(ctx, W, H, view, dark) {
    const { cx, cy, s } = view;
    let step = Math.pow(10, Math.ceil(Math.log10(25 / s)));
    if (step * s > 100) step /= 2;
    let stepY = step;
    // Ü1.8: GRIDUNIT (0,0 → SNAPUNIT); sıkışınca 5 katına çıkan uyarlamalı ızgara. gridUnit yoksa eski otomatik aralık
    const gu = this.gridUnit;
    if (gu) {
      const u = gu[0] > 0 ? gu : this.gridSnapUnit?.() || null;
      const gx = u ? gridSpacing(u[0], s, { minPx: 12 }) : null, gy = u ? gridSpacing(u[1] > 0 ? u[1] : u[0], s, { minPx: 12 }) : null;
      if (gx && gy) { step = gx; stepY = gy; }
    }
    const x0 = Math.floor(((0 - W / 2) / s + cx) / step) * step, x1 = (W / 2) / s + cx;
    const y0 = Math.floor(((-H / 2) / s + cy) / stepY) * stepY, y1 = (H / 2) / s + cy;
    if ((x1 - x0) / step > 400 || (y1 - y0) / stepY > 400) return;
    // Ü7 fuzz: 1e20 mertebesinde koordinatta x += step sayıyı değiştirmez (sonsuz döngü): ızgara çizilmez
    if (!(x0 + step > x0 && x1 + step > x1 && y0 + stepY > y0 && y1 + stepY > y1)) return;
    ctx.save(); ctx.strokeStyle = this.colors?.grid || (dark ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.07)'); ctx.lineWidth = 1;
    ctx.beginPath();
    const fr = this.gridFrame?.(); // r6: izometrik / SNAPANG / SNAPBASE
    if (fr) {
      for (const [xa, ya, xb, yb] of gridLines(fr, step, stepY, [cx - W / 2 / s, cy - H / 2 / s, x1, y1])) { ctx.moveTo((xa - cx) * s + W / 2, H / 2 - (ya - cy) * s); ctx.lineTo((xb - cx) * s + W / 2, H / 2 - (yb - cy) * s); }
      ctx.stroke(); ctx.restore(); return;
    }
    const u = this.ucs;
    if (u && Math.abs(Math.sin(u.a)) > 1e-9) {
      // UCS'ye hizalı ızgara: görünüm köşelerinin UCS karşılıklarından aralık
      const ca = Math.cos(u.a), sa = Math.sin(u.a);
      const toU = (x, y) => [(x - u.o[0]) * ca + (y - u.o[1]) * sa, -(x - u.o[0]) * sa + (y - u.o[1]) * ca];
      const toS = (a, b) => { const x = u.o[0] + a * ca - b * sa, y = u.o[1] + a * sa + b * ca; return [(x - cx) * s + W / 2, H / 2 - (y - cy) * s]; };
      const cs = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => toU(x, y));
      const ua0 = Math.floor(Math.min(...cs.map((c) => c[0])) / step) * step, ua1 = Math.max(...cs.map((c) => c[0]));
      const ub0 = Math.floor(Math.min(...cs.map((c) => c[1])) / stepY) * stepY, ub1 = Math.max(...cs.map((c) => c[1]));
      if ((ua1 - ua0) / step > 600 || (ub1 - ub0) / stepY > 600 || !(ua0 + step > ua0 && ua1 + step > ua1 && ub0 + stepY > ub0 && ub1 + stepY > ub1)) { ctx.restore(); return; }
      for (let a = ua0; a <= ua1; a += step) { const p = toS(a, ub0), q = toS(a, ub1); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); }
      for (let b = ub0; b <= ub1; b += stepY) { const p = toS(ua0, b), q = toS(ua1, b); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); }
      ctx.stroke(); ctx.restore(); return;
    }
    for (let x = x0; x <= x1; x += step) { const sx = Math.round((x - cx) * s + W / 2) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, H); }
    for (let y = y0; y <= y1; y += stepY) { const sy = Math.round(H / 2 - (y - cy) * s) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(W, sy); }
    ctx.stroke(); ctx.restore();
  }

  draw() {
    const ctx = this.ctx;
    syncTiles(this);
    const tiles = tilesOf(this), act = tiles ? tileRect(tiles.list[tiles.act].box, this.W, this.H) : null; // VPORTS: src/layout/tiles.js
    const W = this.W, H = this.H, dpr = this.dpr;
    if (this.drawHeavy()) { this.drawOver(ctx); return; }
    const now = performance.now();
    const v = this.view, cv = this.cacheView;
    const sameView = cv && cv.cx === v.cx && cv.cy === v.cy && cv.s === v.s && cv.W === W && cv.H === H && cv.dpr === dpr;
    const fast = !sameView && !this.layout?.active && !this.maxView && cv && now < this._interactUntil && this.lastFullMs > 25 && this.cache.width === this.canvas.width;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (fast) {
      // önbellek görüntüsünü yeni görünüme dönüştür (anlık kaydırma/yakınlaştırma)
      const k = v.s / cv.s;
      const ox = (W / 2) * (1 - k) + (cv.cx - v.cx) * v.s, oy = (H / 2) * (1 - k) - (cv.cy - v.cy) * v.s;
      ctx.save();
      if (act) { ctx.drawImage(this.cache, 0, 0); ctx.beginPath(); ctx.rect(...act.map((q) => q * dpr)); ctx.clip(); } // öteki bölmeler yerinde kalır
      ctx.fillStyle = this.backColor();
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.setTransform(k, 0, 0, k, ox * dpr, oy * dpr);
      ctx.drawImage(this.cache, 0, 0);
      ctx.restore();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    } else {
      if (this._full || this._selReq || !sameView || this.cache.width !== this.canvas.width || this.cache.height !== this.canvas.height) {
        const t0 = performance.now();
        if (this.cache.width !== this.canvas.width || this.cache.height !== this.canvas.height) { this.cache.width = this.canvas.width; this.cache.height = this.canvas.height; }
        const cctx = this.cache.getContext('2d');
        cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (this.layout) this.drawLayout(cctx, W, H, this.paperView());
        else if (this.maxView) drawMaxView(this, cctx, W, H);
        else if (tiles) drawTiles(this, cctx, W, H);
        else this.drawTo(cctx, W, H, v);
        this.cacheView = { cx: v.cx, cy: v.cy, s: v.s, W, H, dpr };
        this._full = this._selReq = false;
        this.lastFullMs = performance.now() - t0;
      }
      ctx.drawImage(this.cache, 0, 0);
    }
    this.drawOver(ctx);
  }

  /** Büyük çizim: çizim dilimlere bölünür, seçim ayrı katmandadır (src/render/surface.js). false: olağan yol çizer */
  drawHeavy() {
    const n = (this.layout?.paperDoc?.order?.length || 0) + (this.doc?.order?.length || 0);
    // MSPACE, VPMAX ve VPORTS: görüntü tek bir görünüm dönüşümü değildir; olağan yol çizer
    if (!(n >= HEAVY_ITEMS) || this.layout?.active || this.maxView || tilesOf(this)) { if (this.surface) { this.surface.drop(); this.surface = null; this._full = true; } return false; }
    if (!this.surface) { this.surface = new Surface(this, () => document.createElement('canvas')); this.cache.width = this.cache.height = 1; this._full = true; }
    const v = this.view, cv = this.surface.shown?.view;
    const moved = cv && !(cv.cx === v.cx && cv.cy === v.cy && cv.s === v.s && cv.W === this.W && cv.H === this.H && cv.dpr === this.dpr);
    const fast = !!moved && performance.now() < this._interactUntil && this.lastFullMs > 25;
    const full = this._full || !this.cacheView; // cacheView = null: dışarıdan geçersiz kılındı (UCS, sekme)
    const sel = !!this._selReq;
    this._full = this._selReq = false;
    this.surface.frame({ full, sel, fast });
    return true;
  }

  /** Vurgu ve kaplama (her karede) */
  drawOver(ctx) {
    const dpr = this.dpr, W = this.W, H = this.H, tiles = tilesOf(this), act = tiles ? tileRect(tiles.list[tiles.act].box, W, H) : null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (tiles) { drawTileFrames(this, ctx, W, H); ctx.save(); ctx.beginPath(); ctx.rect(...act); ctx.clip(); } // imleç ve önizleme yalnız etkin bölmede
    if (this.hover != null && !this.selection.has(this.hover)) {
      const more = this.hoverMore?.includes(this.hover) ? this.hoverMore : [this.hover]; // r6: grup seçimi açıksa grubun tümü
      for (const hid of more) {
        const it = ((!this.layout?.active && this.layout?.paperDoc) || this.doc).items.get(hid);
        if (!it) continue;
        ctx.save(); ctx.strokeStyle = 'rgba(77,163,255,.9)'; ctx.lineWidth = 2.5;
        const path = new Path2D();
        for (const p of clipInfs(it.prims, this.viewRect())) {
          const rings = p.t === 'pl' ? [p.pts] : p.t === 'fill' ? p.rings : [];
          for (const r of rings) { const [a, b] = this.toScreen(r[0], r[1]); path.moveTo(a, b); for (let i = 2; i < r.length; i += 2) { const [x, y] = this.toScreen(r[i], r[i + 1]); path.lineTo(x, y); } }
          if (p.t === 'text') { const b = it.bbox; [[b[0], b[3]], [b[2], b[3]], [b[2], b[1]], [b[0], b[1]]].forEach(([x, y], i) => path[i ? 'lineTo' : 'moveTo'](...this.toScreen(x, y))); path.closePath(); }
        }
        ctx.stroke(path); ctx.restore();
      }
    }
    if (this.overlay) { ctx.save(); this.overlay(ctx, this); ctx.restore(); }
    if (tiles) ctx.restore();
  }
}
