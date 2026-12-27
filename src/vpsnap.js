// r6 — Paftada (kâğıt alanı) nesne yakalama görünüm penceresinin içindeki model geometrisini de görür (AutoCAD): ölçü,
// kılavuz ve notlar kâğıtta çizilirken modeldeki uç, merkez, kesişim… noktaları yakalanır. DOM yok.
//
// Dönüşüm renderer.drawLayout ile aynıdır: k = pencere yüksekliği / görünüm yüksekliği (VPSCALE),
//   kâğıt = pencere merkezi + k·R(burulma)·(model − model merkezi) (src/plot/vpview.js)
// Pencerede donuk katmanlar, kapalı pencerenin içi ve kırpma sınırının dışı yakalanmaz (withVpLayers, vpOff, inVp). Görünüm yönü renderer'da da çizilmez.
import * as S from './snaps.js';
import { withVpLayers } from './vplayers.js';
import { vpView } from './plot/vpview.js';
import { inVp, vpOff } from './layout/vp.js';
import { annoViewOf, viewportN, unitMmOf } from './annoscale.js';

/** Pencerenin dönüşümü: {k, toM(p), toP(p), M (geometry.js matrisi)}; bozuk pencerede null */
export function vpXform(vp) {
  const V = vpView(vp);
  if (!V || !vp.displayCenter) return null;
  const { vs: k, c, m } = V, cs = V.tw ? Math.cos(V.tw) : 1, sn = V.tw ? Math.sin(V.tw) : 0;
  return {
    k,
    toM: (x, y) => { const u = (x - c[0]) / k, v = (y - c[1]) / k; return [m[0] + cs * u + sn * v, m[1] - sn * u + cs * v]; },
    toP: (x, y) => { const u = (x - m[0]) * k, v = (y - m[1]) * k; return [c[0] + cs * u - sn * v, c[1] + sn * u + cs * v]; },
    M: [k * cs, k * sn, -k * sn, k * cs, c[0] - (cs * m[0] - sn * m[1]) * k, c[1] - (sn * m[0] + cs * m[1]) * k],
  };
}
const inside = (vp, x, y, pad = 0) => Math.abs(x - vp.viewportCenter.x) <= vp.width / 2 + pad && Math.abs(y - vp.viewportCenter.y) <= vp.height / 2 + pad;
/** İmlecin üzerinde durduğu pencereler (kâğıt koordinatı) */
export function viewportsAt(layout, x, y, pad = 0) { return (layout?.viewports || []).filter((vp) => vp.viewportCenter && inside(vp, x, y, pad)); }

/** Modeldeki nokta pencereden görünür mü (kırpma sınırı dâhil; pencere kenarındaki noktaya yuvarlama payı) */
const shown = (ed, vp, x, y) => inside(vp, x, y, 1e-9 * vp.width) && (!vp.clipUid || inVp(ed.r.layout.paperDoc, vp, x, y));

/** Pencere çerçevesinin dört kenarı (kâğıt) */
export function vpFrame(vp) {
  const { x, y } = vp.viewportCenter, w = vp.width / 2, h = vp.height / 2;
  const P = [[x - w, y - h], [x + w, y - h], [x + w, y + h], [x - w, y + h]];
  return P.map((a, i) => ({ t: 'seg', a, b: P[(i + 1) % 4], inf: 0 }));
}
const model = (ed) => ed.app.doc;
const pads = new WeakMap(); // belge → {key, pad}: pay hesabı bütün nesneleri gezer, fare her oynadığında yinelenmez
/** Pencerede çizilen ek açıklama temsili (renderer ve pdf.js ile aynı annoViewOf): gizli nesne null, öteki ölçekte pencere boyundaki öğe */
function annoIn(ed, doc, vp) {
  const vpN = viewportN(vp, unitMmOf(doc) / (ed.r.layout.paperDoc?.paperUnits === 1 ? 25.4 : 1)), f = annoViewOf(doc, { vpN, vp });
  if (!f) return null;
  const view = (it) => { const v = f(it); return v && !v.e ? it : v; };
  view.pad = () => {
    const key = [vpN, doc.units, doc.items.size, doc.undoStack?.at(-1), doc.redoStack?.length], hit = pads.get(doc);
    if (hit && hit.key.every((v, i) => v === key[i])) return hit.pad;
    const pad = f.pad?.() || 0;
    pads.set(doc, { key, pad });
    return pad;
  };
  return view;
}

/** Pencere çerçevesi ve pencereden görünen model şekilleri: ed.docShapes biçiminde, kâğıt koordinatında */
export function addShapes(ed, x, y, tol, out) {
  for (const vp of viewportsAt(ed.r.layout, x, y, tol)) {
    const key = 'vp' + (ed.r.layout.viewports.indexOf(vp));
    for (const sh of vpFrame(vp)) { const c = S.closestOn(sh, [x, y]); if (c.d <= tol) out.push({ sh, d: c.d, id: key, sid: key, blk: false }); }
    const T = !vpOff(vp) && inside(vp, x, y) && vpXform(vp);
    if (!T) continue;
    const [mx, my] = T.toM(x, y), doc = model(ed);
    const toP = (s) => { const p = T.toP(s.x, s.y); return { ...s, x: p[0], y: p[1] }; };
    withVpLayers(doc, vp, () => {
      for (const n of ed.docShapes(doc, mx, my, tol / T.k, null, annoIn(ed, doc, vp))) {
        const sh = S.transformShape(n.sh, T.M);
        if (!sh) continue;
        if (n.sh.approx) sh.approx = true;
        if (n.sh.qa != null) sh.qa = n.sh.qa;
        out.push({ ...n, sh, d: n.d * T.k, id: `${key}:${n.id}`, sid: `${key}:${n.sid}`, toP, vis: (p) => shown(ed, vp, p[0], p[1]) });
      }
    });
  }
}
/** Pencere köşeleri/kenar ortaları ve model nokta yakalamaları: ed.docPoints biçiminde, kâğıt koordinatında */
export function addPoints(ed, x, y, tol, cands) {
  const on = ed.snapFilter, ok = (k) => !on || on(k);
  const add = (p, k, d) => { if (d < tol && Number.isFinite(p[0]) && Number.isFinite(p[1])) cands.push({ x: p[0], y: p[1], k, d }); };
  for (const vp of viewportsAt(ed.r.layout, x, y, tol)) {
    for (const s of vpFrame(vp)) {
      if (ok('end')) add(s.a, 'end', Math.hypot(s.a[0] - x, s.a[1] - y));
      if (ok('mid')) { const m = S.midBetween(s.a, s.b); add(m, 'mid', Math.hypot(m[0] - x, m[1] - y) * 1.15); }
    }
    const T = !vpOff(vp) && inside(vp, x, y) && vpXform(vp);
    if (!T) continue;
    const [mx, my] = T.toM(x, y), doc = model(ed), got = [];
    withVpLayers(doc, vp, () => ed.docPoints(doc, mx, my, tol / T.k, got, null, annoIn(ed, doc, vp)));
    for (const c of got) { const p = T.toP(c.x, c.y); if (shown(ed, vp, p[0], p[1])) add(p, c.k, c.d * T.k); }
  }
}
