// Pafta çerçevesi ve antet. Çerçeve: ISO 5457 kenar boşlukları (sol 20 mm dosyalama payı, diğer kenarlar 10 mm).
// Antet: 180 mm genişlik (ISO 7200 üst sınırı), sağ alt köşede. Alanlar ATTDEF/ATTRIB: özellik panelinden düzenlenir, DWG/DXF ile taşınır.
import { setAttr } from './electrical.js';

export const TB_NAME = 'VC_ANTET';
export const TB_W = 180, TB_H = 56;
export const TB_LAYER = 'PAFTA-CERCEVE';
// [etiket, öznitelik, x0, y0, x1, y1, değer yazı yüksekliği]
const CELLS = [
  ['PROJE', 'PROJE', 0, 42, 180, 56, 4.5],
  ['YER / ADA-PARSEL', 'YER', 0, 32, 120, 42, 3],
  ['PAFTA NO', 'PAFTA_NO', 120, 32, 180, 42, 4],
  ['PAFTA ADI', 'PAFTA_ADI', 0, 22, 120, 32, 3.2],
  ['ÖLÇEK', 'OLCEK', 120, 22, 150, 32, 3],
  ['REV.', 'REV', 150, 22, 180, 32, 3],
  ['MÜELLİF (ELK. MÜH.)', 'MUELLIF', 0, 11, 90, 22, 2.8],
  ['ÇİZEN', 'CIZEN', 90, 11, 135, 22, 2.8],
  ['KONTROL', 'KONTROL', 135, 11, 180, 22, 2.8],
  ['YAPI SAHİBİ', 'YAPI_SAHIBI', 0, 0, 90, 11, 2.8],
  ['TARİH', 'TARIH', 90, 0, 135, 11, 2.8],
  ['KÂĞIT', 'KAGIT', 135, 0, 180, 11, 2.8],
];
export const TB_TAGS = CELLS.map((c) => c[1]);

export function ensureTitleBlock(doc) {
  if (doc.blocks.has(TB_NAME)) return doc.blocks.get(TB_NAME);
  const P = { layer: '0', colorIndex: 0 };
  const ents = [];
  const line = (x1, y1, x2, y2) => ents.push({ type: 'LINE', ...P, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
  ents.push({ type: 'LWPOLYLINE', ...P, flag: 1, constantWidth: 0.5, vertices: [[0, 0], [TB_W, 0], [TB_W, TB_H], [0, TB_H]].map(([x, y]) => ({ x, y, bulge: 0 })) });
  const hs = new Set(), vs = new Set();
  for (const [, , x0, y0, x1, y1] of CELLS) { if (y0 > 0) hs.add(`${y0}|${x0}|${x1}`); if (x0 > 0) vs.add(`${x0}|${y0}|${y1}`); }
  for (const k of hs) { const [y, a, b] = k.split('|').map(Number); line(a, y, b, y); }
  for (const k of vs) { const [x, a, b] = k.split('|').map(Number); line(x, a, x, b); }
  for (const [label, tag, x0, y0, , y1, th] of CELLS) {
    ents.push({ type: 'TEXT', ...P, text: label, startPoint: { x: x0 + 1.2, y: y1 - 2.6 }, endPoint: { x: 0, y: 0 }, textHeight: 1.8, rotation: 0, xScale: 1 });
    const vy = y0 + Math.max(1.4, (y1 - y0 - 2.8 - th) / 2);
    ents.push({ type: 'ATTDEF', ...P, tag, prompt: label, text: '', startPoint: { x: x0 + 1.5, y: vy }, endPoint: { x: x0 + 1.5, y: vy }, textHeight: th, rotation: 0, xScale: 1, halign: 0, valign: 0, flags: 0 });
  }
  const blk = { name: TB_NAME, basePoint: { x: TB_W, y: 0, z: 0 }, entities: ents };
  doc.blocks.set(TB_NAME, blk);
  return blk;
}

/**
 * Kâğıt (W×H mm) için çerçeve + antet nesneleri.
 * live: {ETİKET: alan kodu} ya da {meta, fileBase} (→ titleFieldCodes) — verilen öznitelikler canlı alan (FIELD, src/fields.js)
 * olur: yazı ilk değer (fields[ETİKET]) ile başlar, şablon _fld'de tutulur ve açılış / kayıt / çizdirme / değişiklikte yeniden hesaplanır.
 */
export function frameEntities(doc, W, H, fields = {}, live = null) {
  const codes = live && 'meta' in live ? titleFieldCodes(fields, live.meta || {}, live.fileBase || '') : live;
  ensureTitleBlock(doc);
  if (!doc.layers.has(TB_LAYER)) doc.addLayer(TB_LAYER, '#ffffff');
  const frame = { type: 'LWPOLYLINE', layer: TB_LAYER, colorIndex: 256, flag: 1, constantWidth: 0.5, vertices: [[20, 10], [W - 10, 10], [W - 10, H - 10], [20, H - 10]].map(([x, y]) => ({ x, y, bulge: 0 })) };
  const ins = { type: 'INSERT', layer: TB_LAYER, colorIndex: 256, name: TB_NAME, insertionPoint: { x: W - 10, y: 10, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 };
  for (const t of TB_TAGS) setAttr(doc, ins, t, fields[t] ?? '');
  for (const a of codes ? ins.attribs : []) if (codes[a.tag]) { a._fld = codes[a.tag]; a._fldv = String(fields[a.tag] ?? ''); }
  return [frame, ins];
}

/** Antet alanlarının canlı alan kodları (src/fields.js VoltCAD sözdizimi) */
export const TB_FIELD_CODES = {
  PROJE: '%<PROJE>%', YER: '%<YER>%', YAPI_SAHIBI: '%<YAPISAHIBI>%', MUELLIF: '%<MUELLIF>%',
  PAFTA_ADI: '%<PAFTA>%', PAFTA_NO: '%<PAFTANO|00>%', OLCEK: '%<OLCEK>%', TARIH: '%<KAYITTARIHI>%',
};

/**
 * frameEntities için alan kodları: pafta adı/no, ölçek ve tarih her zaman canlı; proje bilgileri (proje, yer, yapı sahibi,
 * müellif) yalnız verilen değer proje verisinden geliyorsa (meta ile aynıysa; proje adı boşsa dosya adı) canlı olur —
 * kullanıcının elle yazdığı başlık sabit kalır.
 */
export function titleFieldCodes(fields = {}, meta = {}, fileBase = '') {
  const out = { PAFTA_ADI: TB_FIELD_CODES.PAFTA_ADI, PAFTA_NO: TB_FIELD_CODES.PAFTA_NO, OLCEK: TB_FIELD_CODES.OLCEK, TARIH: TB_FIELD_CODES.TARIH };
  const src = { PROJE: meta.project || fileBase, YER: meta.location, YAPI_SAHIBI: meta.owner, MUELLIF: meta.author };
  for (const [t, v] of Object.entries(src)) if (String(fields[t] ?? '') === String(v ?? '')) out[t] = TB_FIELD_CODES[t];
  return out;
}

/** 1:N metni (görünüm penceresi ölçeğinden) */
export function scaleText(vps, unitMm) {
  const ns = [...new Set((vps || []).map((v) => Math.round((v.viewHeight * unitMm) / v.height * 100) / 100))];
  return ns.length ? ns.map((n) => `1/${n}`).join(', ') : '';
}

/**
 * Pencere ölçeği değişince otomatik yazılacak antet ÖLÇEK özniteliği (main.js updateTitleScale): boş ya da önceden otomatik
 * yazılmış olmalı. Canlı alan (FIELD, `_fld`) taşıyan öznitelik atlanır — değerini alan güncellemesi yazar; üzerine '1/N'
 * yazılırsa '1:N' gibi başka biçimli alan elle değiştirilmiş sayılıp düz metne dönerdi. Uygun değilse null.
 */
export function autoScaleAttrib(e) {
  if (e?.type !== 'INSERT' || e.name !== TB_NAME) return null;
  const a = (e.attribs || []).find((x) => x.tag === 'OLCEK');
  if (!a || typeof a._fld === 'string') return null;
  const cur = typeof a.text === 'object' ? a.text?.text : a.text;
  return cur && cur !== e._autoScale ? null : a;
}
