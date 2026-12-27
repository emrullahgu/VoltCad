// Örnek çizim listesi. Üreticiler tembel yüklenir: başlangıç paketi büyümez. Betik: tools/ornek-cizimler.mjs
import { N_, getOutLang, withOutLang } from '../i18n.js';

/** o.lang: örneğin yazıları ve çıktı dili (verilmezse açık çizimin çıktı dili) */
const inLang = (o, build) => withOutLang(o.lang || getOutLang(), () => build(o));
export const SAMPLES = Object.freeze([
  { id: 'konut', title: N_('Konut elektrik planı'), desc: N_('İki yatak odalı daire: priz, aydınlatma, linyeler, pano cetveli, iki pafta'), build: (o) => import('./house.js').then((m) => inLang(o, m.houseSample)) },
  { id: 'pano', title: N_('Pano tek hat şeması'), desc: N_('Trafodan beslenen atölye: ana pano, iki tali pano, kolon şeması, dört pafta'), build: (o) => import('./panel.js').then((m) => inLang(o, m.panelSample)) },
  { id: 'ges', title: N_('Güneş enerjisi santrali'), desc: N_('246 kWp arazi santrali: masa yerleşimi, string kabloları, DC/AC tek hat, iki pafta'), build: (o) => import('./pvplant.js').then((m) => inLang(o, m.pvSample)) },
]);

/** @returns {Promise<{name: string, native: object}>} */
export async function buildSample(id, o = {}) {
  const s = SAMPLES.find((x) => x.id === id);
  if (!s) throw new Error(`Örnek yok: ${id}`);
  const r = await s.build(o);
  if (o.lang && o.lang !== 'tr') r.native.docExt = { ...r.native.docExt, i18n: { out: o.lang } }; // rapor dili: yalnız örnekte arayüz dili, açılan başka çizim değişmez
  return { name: r.doc.name, native: r.native };
}
