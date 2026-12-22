// Ü2.7: proxy / özel sınıflı varlık grafiğinin çizimi (geometry.js tess varsayılan dalından çağrılır; işçide de çalışır).
// PROXYSHOW: 0 gösterme, 1 grafik, 2 yalnız sınır kutusu. Kayıt/PATLAT yolları (pass.full) ayardan bağımsız grafiği kullanır.
import { entityGraphics } from './data.js';
import { metafileEntities } from './entities.js';
import { clipPrims, transformPts } from '../xclip.js';

export const proxyDisplay = { show: 1 };

/** Metindeki yazı tipine uyan çizim stili (Map STANDARD → {name, font, ttfFamily}) */
export function styleFinder(styles) {
  if (!styles?.size) return null;
  const base = (f) => String(f || '').toLowerCase().replace(/^.*[\\/]/, '').replace(/\.(shx|ttf|otf|ttc)$/, '');
  return (font, big, face) => {
    const f = base(font), g = face.toLowerCase();
    let hit = null;
    for (const s of styles.values()) {
      if (s.shape) continue;
      if ((f && base(s.font) === f) || (g && String(s.ttfFamily || '').toLowerCase() === g)) { if (base(s.bigFont) === base(big)) return s.name; hit ||= s.name; }
    }
    return hit;
  };
}

const cache = new WeakMap(); // ham gövde → {key, list}
/** Proxy grafiğinin sıradan varlıkları (e._xf uygulanmamış) ya da null (grafik yok) */
export function proxyEntities(e, styles = null) {
  const meta = entityGraphics(e);
  if (!meta) return null;
  const key = [e.layer, e.colorIndex, e.color, e.lineType, e.lineweight, e.lineTypeScale].join('|');
  const c = cache.get(e._pass.raw);
  if (c && c.key === key && c.styles === styles) return c.list;
  const list = metafileEntities(meta, e, { ...(e._pass.px || {}), style: styleFinder(styles) });
  cache.set(e._pass.raw, { key, styles, list });
  return list;
}

/** Çizilebilir grafiği var mı */
export const hasProxyGraphics = (e) => !!entityGraphics(e)?.ops.length;

/** tess: geometry.js tess (döngüsel içe aktarmayı önlemek için parametre). m: _xf dahil matris */
export function proxyPrims(e, ctx, out, m, tess, pl) {
  const show = ctx.pass?.full ? 1 : proxyDisplay.show;
  if (!show) return;
  const list = proxyEntities(e, ctx.styles || null);
  if (!list?.length) {
    const x = entityGraphics(e)?.extents;
    if (show === 2 && x) pl([x[0][0], x[0][1], x[1][0], x[0][1], x[1][0], x[1][1], x[0][0], x[1][1]], true);
    return;
  }
  const target = show === 2 ? [] : out;
  const sub = { ...ctx, m, depth: ctx.depth || 0 };
  for (const x of list) {
    const n0 = target.length;
    tess(x, sub, target);
    if (x._pclip && target.length > n0) { let ps = target.splice(n0); for (const c of x._pclip) ps = clipPrims(ps, transformPts(m, c)); for (const p of ps) target.push(p); }
  }
  if (show === 2) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (a) => { for (let i = 0; i + 1 < a.length; i += 2) { if (a[i] < x0) x0 = a[i]; if (a[i] > x1) x1 = a[i]; if (a[i + 1] < y0) y0 = a[i + 1]; if (a[i + 1] > y1) y1 = a[i + 1]; } };
    for (const p of target) { if (p.infinite) continue; if (p.pts) add(p.pts); else if (p.rings) p.rings.forEach(add); else if (p.x != null) add([p.x, p.y, p.x + Math.cos(p.rot || 0) * p.h * String(p.str || '').length * 0.6 - Math.sin(p.rot || 0) * p.h, p.y + Math.sin(p.rot || 0) * p.h * String(p.str || '').length * 0.6 + Math.cos(p.rot || 0) * p.h]); }
    if (x1 < x0) return;
    const n0 = out.length; pl([0, 0, 1, 1], true); const q = out[n0]; if (q) q.pts = [x0, y0, x1, y0, x1, y1, x0, y1];
  }
}
