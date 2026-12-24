// Kâğıt alanından pafta penceresindeki MODEL noktalarına yakalama. DOM yok. Belge: docs/features/pafta.md
//
// Editor.findSnap kâğıt adaylarını topladıktan sonra çağırır. İmlecin altındaki açık pencerede aynı yakalama hesabı model
// belgesinde (aynı ekran açıklığıyla) çalıştırılır; bulunan noktalar kâğıda çevrilir. Pencerede donuk katman ve pencerenin
// dışında kalan (görünmeyen) nokta yakalanmaz. Türler: uç, orta, merkez, çeyrek, nokta, ekleme, kesişim, geometrik merkez.
import { vpMap, vpOff, vpValid, inVp } from './vp.js';
import { withVpLayers } from '../vplayers.js';

/** @returns {{x, y, k, d, vp}[]} kâğıt koordinatında adaylar */
export function vpSnapCands(ed, x, y, tol) {
  const L = ed.r?.layout, pd = L?.paperDoc, model = pd?._model;
  if (!model || L.active || ed.doc !== pd) return [];
  const vp = ed.viewportAt(x, y);
  if (!vp || vpOff(vp) || !vpValid(vp)) return [];
  const m = vpMap(vp), [mx, my] = m.toModel(x, y);
  // aynı hesap, model belgesiyle: araç noktaları ve eklenti durumu (uzantı, paralel…) kâğıda aittir, burada kullanılmaz
  const probe = Object.create(ed, { doc: { value: model }, tool: { value: null }, snapExtra: { value: null }, snapCycle: { value: null, writable: true }, snapCands: { value: [], writable: true }, _shq: { value: null, writable: true } });
  withVpLayers(model, vp, () => probe.findSnap(mx, my, tol / m.k));
  const out = [];
  for (const c of probe.snapCands) { const [px, py] = m.toPaper(c.x, c.y); if (inVp(pd, vp, px, py)) out.push({ x: px, y: py, k: c.k, d: c.d * m.k, vp }); }
  return out;
}
