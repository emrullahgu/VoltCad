// Tarama ilkelinin (geometry.js 'fill' + hatch/gradient) Canvas 2D çizimi — renderer.js drawFill'den çağrılır.
// Yalnız verilen ctx'i kullanır (DOM'a dokunmaz); desen parçaları ilkel başına önbelleklenir (ilkel değişince yeniden kurulur).
import { familySegments, gradientPaint, rgbArrToHex } from './hatchpat.js';

const MIN_PX = 2.5;      // bu aralıktan (piksel) sık aile çizilmez (eski renderer ile aynı eşik)
const DASH_MIN_PX = 3;   // kesik deseni periyodu bundan kısa görünüyorsa sürekli çizilir (kesikler ayırt edilemez)
const MAX_LINES = 20000; // aile başına en çok çizgi (ezdxf hatching.py yoğunluk koruması benzeri)
const MAX_SEGS = 400000; // ilkel başına en çok parça

/** Ailenin parçaları (önbellekli): dashed = kesik deseni uygulanmış */
function famSegs(p, i, dashed) {
  const c = (p._hpc ||= []);
  const e = (c[i] ||= {});
  const key = dashed ? 'd' : 'f';
  if (!e[key]) {
    const r = familySegments(p.rings, p.lines[i], { dashed, maxLines: MAX_LINES, maxSegs: MAX_SEGS });
    e[key] = r.skipped || r.truncated ? { segs: null, step: r.step, period: r.period } : { segs: r.segs, step: r.step, period: r.period };
    if (e[key].segs) {
      // aile kutusu (görünüm dışı ailede döngüye girmemek için)
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const s of e[key].segs) { x0 = Math.min(x0, s[0], s[2]); x1 = Math.max(x1, s[0], s[2]); y0 = Math.min(y0, s[1], s[3]); y1 = Math.max(y1, s[1], s[3]); }
      e[key].box = [x0, y0, x1, y1];
    }
  }
  return e[key];
}

/** Çizginin tamamı bütçeye sığmıyorsa (çok büyük taramada sık desen): yalnız pencerenin çevresi; pencere içinde kaldıkça önbellekten */
function viewSegs(p, i, dashed, v) {
  const e = (p._hpc[i].view ||= {});
  const c = e.clip;
  if (e.dashed === dashed && c && c[0] <= v[0] && c[1] <= v[1] && c[2] >= v[2] && c[3] >= v[3] && c[2] - c[0] <= 4 * (v[2] - v[0])) return e.segs;
  const mx = (v[2] - v[0]) * 0.5, my = (v[3] - v[1]) * 0.5, clip = [v[0] - mx, v[1] - my, v[2] + mx, v[3] + my];
  const r = familySegments(p.rings, p.lines[i], { dashed, maxLines: MAX_LINES, maxSegs: MAX_SEGS, clip });
  Object.assign(e, { dashed, clip, segs: r.skipped || r.truncated ? null : r.segs });
  return e.segs;
}

/** Ailenin dik adımı ve kesik periyodu (parça üretmeden) */
function famInfo(L) {
  const a = L.angle || 0, ox = L.offset?.x || 0, oy = L.offset?.y || 0;
  const step = Math.abs(-Math.sin(a) * ox + Math.cos(a) * oy);
  const d = L.dashes || [];
  return { step, period: d.reduce((s, v) => s + Math.abs(v), 0), dashed: d.some((v) => v < 0) };
}

/**
 * Desen çizgilerini çizer. Çok sık aileler atlanır; hiçbir aile çizilemezse false döner (çağıran saydam dolguya düşer).
 * X, Y: dünya → ekran dönüşümü (doğrusal); s: piksel / birim.
 */
export function drawHatchSegments(ctx, p, col, X, Y, s, cull = null) {
  // görünür dünya dikdörtgeni (X/Y doğrusal: ters çevrilir; tuval boyutu cihaz pikseli olduğundan üst küme)
  const ax = X(1) - X(0), bx = X(0), ay = Y(1) - Y(0), by = Y(0);
  const W = ctx.canvas?.width || 1e6, H = ctx.canvas?.height || 1e6;
  let vx0 = -Infinity, vx1 = Infinity, vy0 = -Infinity, vy1 = Infinity;
  if (cull) [vx0, vy0, vx1, vy1] = cull; // döndürülmüş tuval (burulmuş pencere): model kutusu
  else if (ax && ay) {
    const xa = (0 - bx) / ax, xb = (W - bx) / ax, ya = (0 - by) / ay, yb = (H - by) / ay;
    vx0 = Math.min(xa, xb); vx1 = Math.max(xa, xb); vy0 = Math.min(ya, yb); vy1 = Math.max(ya, yb);
    const m = (vx1 - vx0) * 0.02; vx0 -= m; vx1 += m; vy0 -= m; vy1 += m;
  }
  const path = typeof Path2D === 'function' ? new Path2D() : null;
  const tgt = path || ctx;
  if (!path) ctx.beginPath();
  let count = 0, any = false;
  for (let i = 0; i < p.lines.length; i++) {
    const inf = famInfo(p.lines[i]);
    if (!(inf.step * s >= MIN_PX)) continue;
    const dashed = inf.dashed && inf.period * s >= DASH_MIN_PX;
    let f = famSegs(p, i, dashed);
    if (!f.segs && Number.isFinite(vx0)) f = { segs: viewSegs(p, i, dashed, [vx0, vy0, vx1, vy1]) };
    if (!f.segs) continue;
    any = true;
    const b = f.box;
    if (b && (b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1)) continue;
    for (const g of f.segs) {
      if ((g[0] < vx0 && g[2] < vx0) || (g[0] > vx1 && g[2] > vx1) || (g[1] < vy0 && g[3] < vy0) || (g[1] > vy1 && g[3] > vy1)) continue;
      const x0 = X(g[0]), y0 = Y(g[1]);
      tgt.moveTo(x0, y0);
      if (g[0] === g[2] && g[1] === g[3]) tgt.lineTo(x0 + 0.7, y0); // nokta (0 uzunluklu kesik)
      else tgt.lineTo(X(g[2]), Y(g[3]));
      count++;
    }
  }
  if (!any) return false;
  if (count) {
    ctx.save();
    ctx.strokeStyle = col; ctx.lineWidth = 0.8; ctx.setLineDash?.([]);
    if (path) ctx.stroke(path); else ctx.stroke();
    ctx.restore();
  }
  return true;
}

/** Gradyan dolgu boyası (CanvasGradient) ya da null */
export function hatchGradientStyle(ctx, p, X, Y, s) {
  const gp = (p._gpc ||= gradientPaint(p.rings, p.gradient) || false);
  if (!gp) return null;
  let g;
  if (gp.type === 'linear') g = ctx.createLinearGradient(X(gp.x0), Y(gp.y0), X(gp.x1), Y(gp.y1));
  else g = ctx.createRadialGradient(X(gp.cx), Y(gp.cy), 0, X(gp.cx), Y(gp.cy), Math.max(1e-6, gp.r * s));
  for (const [t, c] of gp.stops) g.addColorStop(Math.min(1, Math.max(0, t)), rgbArrToHex(c));
  return g;
}
