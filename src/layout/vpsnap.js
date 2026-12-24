// Kâğıt alanından pafta penceresindeki MODEL noktalarına yakalama. DOM yok. Belge: docs/features/pafta.md
//
// Editor.findSnap kâğıt adaylarını topladıktan sonra çağırır. İmlecin altındaki açık pencerede aynı yakalama hesabı model
// belgesinde (aynı ekran açıklığıyla) çalıştırılır; bulunan noktalar kâğıda çevrilir. Pencerede donuk katman ve pencerenin
// dışında kalan (görünmeyen) nokta yakalanmaz. Türler: uç, orta, merkez, çeyrek, nokta, ekleme, kesişim, geometrik merkez.
// Dik, teğet, en yakın, uzantı, paralel: model şekilleri kâğıda çevrilir (vpSnapShapes), hesap kâğıtta yapılır.
import { vpMap, vpOff, vpValid, inVp } from './vp.js';
import { withVpLayers } from '../vplayers.js';
import { transformShape } from '../snaps.js';

/** İmlecin altındaki açık pencere: {pd, model, vp, m, mx, my, probe} ya da null. probe: aynı düzenleyici, model belgesiyle */
function under(ed, x, y) {
  const L = ed.r?.layout, pd = L?.paperDoc, model = pd?._model;
  if (!model || L.active || ed.doc !== pd) return null;
  const vp = ed.viewportAt(x, y);
  if (!vp || vpOff(vp) || !vpValid(vp)) return null;
  const m = vpMap(vp), [mx, my] = m.toModel(x, y);
  // aynı hesap, model belgesiyle: araç noktaları ve eklenti durumu (uzantı, paralel…) kâğıda aittir, burada kullanılmaz
  const probe = Object.create(ed, { doc: { value: model }, tool: { value: null }, snapExtra: { value: null }, snapCycle: { value: null, writable: true }, snapCands: { value: [], writable: true }, _shq: { value: null, writable: true } });
  return { pd, model, vp, m, mx, my, probe };
}

/** Penceredeki model şekilleri kâğıt koordinatında: dik, teğet, en yakın, uzantı, paralel, görünür kesişim (src/ext/osnap.js) */
export function vpSnapShapes(ed, x, y, tol) {
  const u = under(ed, x, y);
  if (!u) return [];
  const M = u.m.matrix();
  return withVpLayers(u.model, u.vp, () => u.probe.snapShapes(u.mx, u.my, tol / u.m.k))
    .map((n) => ({ ...n, sh: transformShape(n.sh, M), d: n.d * u.m.k, id: 'v' + n.id, sid: 'v' + n.sid })).filter((n) => n.sh);
}

/** @returns {{x, y, k, d, vp}[]} kâğıt koordinatında adaylar */
export function vpSnapCands(ed, x, y, tol) {
  const u = under(ed, x, y);
  if (!u) return [];
  const { pd, model, vp, m, mx, my, probe } = u;
  withVpLayers(model, vp, () => probe.findSnap(mx, my, tol / m.k));
  const out = [];
  for (const c of probe.snapCands) { const [px, py] = m.toPaper(c.x, c.y); if (inVp(pd, vp, px, py)) out.push({ x: px, y: py, k: c.k, d: c.d * m.k, vp }); }
  return out;
}
