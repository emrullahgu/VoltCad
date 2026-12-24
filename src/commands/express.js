// Express araçları: BREAKLINE (kesme çizgisi), TCIRCLE (yazıyı çerçevele), ARCTEXT (yaya hizalı yazı) — AutoCAD istem sırasıyla.
// Geometri işlevleri saftır. Belge: docs/features/komut-denetimi.md
import { t, tn } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { linePath, previewEntity, newId, fmt } from '../editor.js';
import { SYSVARS } from '../sysvars.js';
import { gv, sv } from '../cmdvars.js';
import { dist, mid, norm } from '../cmdgeom.js';
import { textWidth, cleanMText } from '../geometry.js';
import { askObjects, distOpts, msg, pickType, XY } from './util.js';

export const XP = {
  size: { key: 'Size', tr: 'Boyut' }, extension: { key: 'Extension', tr: 'Uzantı' },
  circles: { key: 'Circles', tr: 'Daire' }, slots: { key: 'Slots', tr: 'Yuva' }, rectangles: { key: 'Rectangles', tr: 'dikdörtGen' },
  constant: { key: 'Constant', tr: 'sAbit' }, variable: { key: 'Variable', tr: 'değİşken' },
  convex: { key: 'Convex', tr: 'Dış' }, concave: { key: 'Inside', tr: 'İç', id: 'inside' },
};
export const XP_SETS = [[XP.size, XP.extension], [XP.circles, XP.slots, XP.rectangles], [XP.constant, XP.variable], [XP.convex, XP.concave]];
const real = (n, init, desc, min = 0) => SYSVARS.define(n, { type: 'real', scope: 'session', init, min, desc });
real('BRKLINESIZE', 0.5, t('Kesme çizgisi simgesinin boyu'));
real('BRKLINEEXT', 0.125, t('Kesme çizgisinin uçlardan taşması'));
real('TCIRCLEOFFSET', 0.35, t('Yazı çerçevesinin yazıya uzaklığı (yazı yüksekliği katı)'));

/** Kesme çizgisi noktaları: a → b, simge ortada (at), boy size, uçlardan ext taşar */
export function breaklinePts(a, b, at, size, ext) {
  const L = dist(a, b);
  if (!(L > 0) || !(size > 0)) return null;
  const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = [-u[1], u[0]], P = (s, h) => [a[0] + u[0] * s + n[0] * h, a[1] + u[1] * s + n[1] * h];
  const s = Math.max(size / 2, Math.min(L - size / 2, (at[0] - a[0]) * u[0] + (at[1] - a[1]) * u[1]));
  if (size >= L) return null;
  return [P(-ext, 0), P(s - size / 2, 0), P(s - size / 4, size), P(s + size / 4, -size), P(s + size / 2, 0), P(L + ext, 0)];
}

export function breaklineTool(ed) {
  const title = t('KESME ÇİZGİSİ');
  let tl, a = null, b = null;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const pts = (at) => breaklinePts(a, b, at, gv(ed, 'BRKLINESIZE'), gv(ed, 'BRKLINEEXT'));
  const ent = (p) => ({ type: 'LWPOLYLINE', ...ed.newEntityProps(), flag: 0, constantWidth: 0, vertices: p.map((q) => ({ x: q[0], y: q[1], bulge: 0 })) });
  const make = (at) => {
    const p = pts(at);
    if (!p) { msg(ed, t('Simge boyu çizgiden uzun; Boyut seçeneğiyle küçültün'), true); return; }
    ed.doc.addEntities(t('Kesme çizgisi'), [ent(p)]); ed.finishTool();
  };
  function first() {
    msg(ed, t('Simge boyu = {a}   Uzantı = {b}', { a: fmt(gv(ed, 'BRKLINESIZE')), b: fmt(gv(ed, 'BRKLINEEXT')) }));
    ask(t('Kesme çizgisinin ilk noktasını belirtin'), {
      keywords: XP_SETS[0],
      onKeyword: (id) => { const n = id === 'size' ? 'BRKLINESIZE' : 'BRKLINEEXT'; ask(id === 'size' ? t('Simge boyunu belirtin') : t('Uzantıyı belirtin'), distOpts(ed, tl, { title, positive: id === 'size', default: gv(ed, n), onValue: (v) => { if (v < 0) { msg(ed, t('Değer negatif olamaz.'), true); return true; } sv(ed, n, v); first(); return true; } })); },
      onPoint: (p) => { a = p; ask(t('İkinci noktayı belirtin'), { onPoint: (q) => {
        if (!(dist(a, q) > 0)) return;
        b = q; ask(t('Simgenin yerini belirtin'), { defaultText: t('orta nokta'), onPoint: make, onEnter: () => make(mid(a, b)) });
      } }); },
    });
  }
  return promptTool(ed, {
    base: () => (b ? null : a), start(tt) { tl = tt; first(); },
    preview(ctx, r, c) { if (b) { const p = pts(c); linePath(ctx, r, p || [a, b]); } else if (a) linePath(ctx, r, [a, c]); },
  });
}

/** Yazının kendi eksenlerindeki kutusu: {c: merkez, w, h, a: açı} (prims: doc.items kaydının ilkelleri) */
export function textBox(it) {
  const e = it.e.type === 'ATTRIB' && it.e.text?.text != null ? it.e.text : it.e;
  const a = it.e.rotation || e.rotation || 0, ca = Math.cos(a), sa = Math.sin(a);
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  const add = (x, y) => { const u = x * ca + y * sa, v = -x * sa + y * ca; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); };
  for (const p of it.prims || []) if (p.t === 'text' && p.box) for (let i = 0; i < p.box.length; i += 2) add(p.box[i], p.box[i + 1]);
  if (!(u1 > u0)) {
    const b = it.bbox; if (!b) return null;
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, W = b[2] - b[0], H = b[3] - b[1], c = Math.abs(ca), s = Math.abs(sa), k = c * c - s * s;
    const w = Math.abs(k) > 0.1 ? Math.max(0, (W * c - H * s) / k) : Math.max(W, H), h = Math.abs(k) > 0.1 ? Math.max(0, (H * c - W * s) / k) : Math.min(W, H);
    return { c: [cx, cy], w: w || W, h: h || H, a };
  }
  const u = (u0 + u1) / 2, v = (v0 + v1) / 2;
  return { c: [u * ca - v * sa, u * sa + v * ca], w: u1 - u0, h: v1 - v0, a };
}

/** Yazı çerçevesi: kind 'circles' | 'slots' | 'rectangles'; off: boşluk; size: sabit boyut {w, h} (yoksa yazıya göre) */
export function textFrame(box, kind, off, props, size = null) {
  const w = (size?.w ?? box.w) + 2 * off, h = (size?.h ?? box.h) + 2 * off, [x, y] = box.c;
  if (kind === 'circles') return { type: 'CIRCLE', ...props, center: XY(box.c), radius: Math.hypot(w, h) / 2 };
  const ca = Math.cos(box.a), sa = Math.sin(box.a), P = (u, v, bulge = 0) => ({ x: x + u * ca - v * sa, y: y + u * sa + v * ca, bulge });
  const W = w / 2, H = h / 2;
  return { type: 'LWPOLYLINE', ...props, flag: 1, constantWidth: 0, vertices: kind === 'slots' ? [P(-W, -H), P(W, -H, 1), P(W, H), P(-W, H, 1)] : [P(-W, -H), P(W, -H), P(W, H), P(-W, H)] };
}

export function tcircleTool(ed) {
  const title = t('YAZI ÇERÇEVESİ');
  let tl, ids = [], kind = 'circles';
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const isText = (it) => ['TEXT', 'MTEXT', 'ATTDEF'].includes(it?.e.type);
  const run = (constant) => {
    const boxes = ids.map((id) => ({ it: ed.doc.items.get(id) })).map((x) => ({ ...x, b: textBox(x.it) })).filter((x) => x.b);
    const size = constant ? { w: Math.max(...boxes.map((x) => x.b.w)), h: Math.max(...boxes.map((x) => x.b.h)) } : null, k = gv(ed, 'TCIRCLEOFFSET');
    const out = boxes.map((x) => textFrame(x.b, kind, k * (x.it.e.textHeight || x.it.e.text?.textHeight || x.b.h), { ...ed.newEntityProps(), layer: x.it.e.layer }, size));
    if (out.length) ed.doc.addEntities(t('Yazı çerçevesi'), out);
    ed.finishTool(tn('{n} yazı çerçevelendi', out.length));
  };
  const offset = () => ask(t('Uzaklık katsayısını girin'), { inputKind: 'real', default: gv(ed, 'TCIRCLEOFFSET'), onValue: (v) => { if (v < 0) { msg(ed, t('Değer negatif olamaz.'), true); return true; } sv(ed, 'TCIRCLEOFFSET', v); shape(); return true; } });
  const shape = () => ask(t('Yazının çevresine çizilecek şekli seçin'), { inputKind: 'keyword', keywords: XP_SETS[1], default: 'circles', onKeyword: (id) => {
    kind = id; if (ids.length < 2) { run(false); return; }
    ask(t('Boyut sabit mi, yazıya göre değişken mi olsun?'), { inputKind: 'keyword', keywords: XP_SETS[2], default: 'variable', onKeyword: (c) => run(c === 'constant') });
  } });
  const got = (l) => { ids = l; if (!ids.length) { ed.finishTool(t('Yazı seçilmedi')); return; } offset(); };
  return promptTool(ed, { start(tt) { tl = tt; const pre = [...ed.sel].filter((id) => isText(ed.doc.items.get(id))); if (pre.length) got(pre); else askObjects(ed, tl, { title, filter: isText, onDone: got }); } });
}

/**
 * Yaya hizalı yazı: her harf ayrı TEXT. inside: harfler yayın içinde (tabanı yaya bakar, ters yönde okunur).
 * Yazı yayın ortasına ortalanır. Sığmıyorsa harf aralığı değişmez, yayın iki yanından taşar.
 */
export function arcTextEntities(arc, str, h, { inside = false, gap = 0, widthFactor = 1, props = {}, width = (s, k) => textWidth(s, k) } = {}) {
  const chars = [...str], r = arc.radius + (inside ? -gap : gap);
  if (!chars.length || !(r > 0) || !(h > 0)) return [];
  const w = chars.map((c) => Math.max(0, width(c, h)) * widthFactor), total = w.reduce((a, b) => a + b, 0);
  const sweep = arc.full ? 2 * Math.PI : norm(arc.endAngle - arc.startAngle) || 2 * Math.PI, m = arc.full ? (inside ? 1.5 : 0.5) * Math.PI : arc.startAngle + sweep / 2;
  // dışta: soldan sağa okunur (saat yönü), harf tabanı yayda; içte: saat yönünün tersi, harf tabanı yayın h içinde
  const sg = inside ? 1 : -1, out = [];
  let s = -total / 2;
  chars.forEach((c, i) => {
    const a = m + (sg * (s + w[i] / 2)) / r; s += w[i];
    if (c.trim() === '') return;
    const rot = inside ? a + Math.PI / 2 : a - Math.PI / 2, x = arc.center.x + r * Math.cos(a), y = arc.center.y + r * Math.sin(a);
    const st = [x - (w[i] / 2) * Math.cos(rot), y - (w[i] / 2) * Math.sin(rot)];
    out.push({ type: 'TEXT', ...props, text: c, startPoint: { x: st[0], y: st[1] }, endPoint: { x, y }, textHeight: h, rotation: norm(rot), xScale: widthFactor, halign: 1, valign: 0 });
  });
  return out;
}

export function arctextTool(ed) {
  const title = t('YAYA HİZALI YAZI');
  const S = { arc: null, str: '', inside: false, h: gv(ed, 'TEXTSIZE') };
  let tl;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const make = () => arcTextEntities(S.arc, S.str, S.h, { inside: S.inside, gap: S.h * 0.25, props: { ...ed.newEntityProps(), styleName: ed.app.textStyle || 'STANDARD' } });
  function done() {
    const out = make();
    if (!out.length) { ed.finishTool(t('Yazı oluşturulamadı')); return; }
    const changes = out.map((e) => ({ id: newId(), before: null, after: e }));
    ed.doc.commit(t('Yaya hizalı yazı'), changes);
    ed.finishTool(tn('{n} harf yaya yerleştirildi', out.length));
  }
  return promptTool(ed, {
    start(tt) {
      tl = tt;
      ask(t('Bir yay ya da daire seçin'), { inputKind: 'pick', onPoint: (p) => {
        const id = pickType(ed, p, ['ARC', 'CIRCLE']);
        if (id == null) { msg(ed, t('Yay ya da daire seçin'), true); return; }
        const e = ed.doc.items.get(id).e, f = e.extrusionDirection?.z < -0.5;
        S.arc = { center: { x: f ? -e.center.x : e.center.x, y: e.center.y }, radius: e.radius, full: e.type === 'CIRCLE', startAngle: f ? Math.PI - e.endAngle : e.startAngle, endAngle: f ? Math.PI - e.startAngle : e.endAngle };
        ask(t('Yazıyı girin'), { inputKind: 'string', spaces: true, onEnter: () => ed.finishTool(), onValue: (s) => {
          S.str = cleanMText(s);
          ask(t('Yazı yüksekliğini belirtin'), distOpts(ed, tl, { title, positive: true, default: S.h, onValue: (h) => {
            S.h = h;
            ask(t('Yazı yayın hangi yanında olsun?'), { inputKind: 'keyword', keywords: XP_SETS[3], default: 'convex', onKeyword: (k) => { S.inside = k === 'inside'; done(); } });
            return true;
          } }));
          return true;
        } });
      } });
    },
    preview(ctx, r) { if (S.str) for (const e of make().slice(0, 200)) previewEntity(ctx, r, ed, e); },
  });
}
