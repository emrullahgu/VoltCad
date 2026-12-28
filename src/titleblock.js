// Pafta çerçevesi ve antet. Çerçeve: ISO 5457 kenar boşlukları (sol 20 mm dosyalama payı, diğer kenarlar 10 mm).
// Antet: 180 mm genişlik (ISO 7200 üst sınırı), sağ alt köşede. Alanlar ATTDEF/ATTRIB: özellik panelinden düzenlenir, DWG/DXF ile taşınır.
import { setAttr } from './electrical.js';
import { formatN } from './scalelist.js';
import { tOut, N_ } from './i18n.js';
import { sheetMeta } from './projstruct.js';

export const TB_NAME = 'VC_ANTET';
export const TB_W = 180, TB_H = 56;
export const TB_LAYER = 'PAFTA-CERCEVE';
// [etiket, öznitelik, x0, y0, x1, y1, değer yazı yüksekliği]
const CELLS = [
  [N_('PROJE'), 'PROJE', 0, 42, 180, 56, 4.5],
  [N_('YER / ADA-PARSEL'), 'YER', 0, 32, 120, 42, 3],
  [N_('PAFTA NO'), 'PAFTA_NO', 120, 32, 180, 42, 4],
  [N_('PAFTA ADI'), 'PAFTA_ADI', 0, 22, 120, 32, 3.2],
  [N_('ÖLÇEK'), 'OLCEK', 120, 22, 150, 32, 3],
  [N_('REV.'), 'REV', 150, 22, 180, 32, 3],
  [N_('MÜELLİF (ELK. MÜH.)'), 'MUELLIF', 0, 11, 90, 22, 2.8],
  [N_('ÇİZEN'), 'CIZEN', 90, 11, 135, 22, 2.8],
  [N_('KONTROL'), 'KONTROL', 135, 11, 180, 22, 2.8],
  [N_('YAPI SAHİBİ'), 'YAPI_SAHIBI', 0, 0, 90, 11, 2.8],
  [N_('TARİH'), 'TARIH', 90, 0, 135, 11, 2.8],
  [N_('KÂĞIT'), 'KAGIT', 135, 0, 180, 11, 2.8],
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
    ents.push({ type: 'TEXT', ...P, text: tOut(label), startPoint: { x: x0 + 1.2, y: y1 - 2.6 }, endPoint: { x: 0, y: 0 }, textHeight: 1.8, rotation: 0, xScale: 1 });
    const vy = y0 + Math.max(1.4, (y1 - y0 - 2.8 - th) / 2);
    ents.push({ type: 'ATTDEF', ...P, tag, prompt: tOut(label), text: '', startPoint: { x: x0 + 1.5, y: vy }, endPoint: { x: x0 + 1.5, y: vy }, textHeight: th, rotation: 0, xScale: 1, halign: 0, valign: 0, flags: 0 });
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
  if (live && 'meta' in live) markFileName(ins, live.meta);
  return [frame, ins];
}

/** Proje adı yoksa PROJE yazısı dosya adıdır: dosya adını izler (src/fields.js PROJECT önbelleği) */
const markFileName = (ins, meta) => { const a = ins.attribs.find((x) => x.tag === 'PROJE'); if (a?._fld && !meta?.project) a._fldc = [0]; };

/** ANTET / LAYOUTNEW: SAYFA'daki numara, yoksa sekme sırası. Alfasayısal numara aynen korunur. */
export function layoutFrame(doc, W, H, fields, { meta, fileBase }) {
  const index = doc.layouts.findIndex((L) => L.name === fields.PAFTA_ADI);
  const no = sheetMeta(doc.vcRefdes, fields.PAFTA_ADI, index < 0 ? doc.layouts.length : index).pageNo;
  const values = { ...fields, PAFTA_NO: /^\d+$/.test(no) ? no.padStart(2, '0') : no };
  const codes = titleFieldCodes(values, meta, fileBase);
  codes.PAFTA_NO = '%<SAYFANO|00>%';
  const out = frameEntities(doc, W, H, values, codes);
  markFileName(out[1], meta);
  return out;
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
  return ns.length ? ns.map((n) => (n > 0 && n < 1 ? formatN(n, '/') : `1/${n}`)).join(', ') : '';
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

// ---- d3c/eplanrules: revizyon tablosu (REVIZYON) ----
// Antetin hemen üstünde başlık satırı (VC_REV_BASLIK) ve her revizyon için bir satır (VC_REV_SATIR); satırlar yukarı doğru
// eklenir (en yeni en üstte). Antetle aynı genişlik (180 mm) ve taban noktası (sağ alt köşe): antet INSERT'inin ölçeği ve
// dönüşü aynen uygulanır. Satır öznitelikleri canlı alandır (FIELD, src/fields.js): %<OZEL:Rev3.Tarih>% gibi özel çizim
// özelliklerine bağlıdır; değerler proje özel özelliklerinde (DWGPROPS) tutulur, satır yeniden yazılmadan güncellenebilir.
// Antetin REV özniteliği %<OZEL:Revizyon>% alanı olur (en yüksek revizyon indeksi).
export const REV_ROW_BLOCK = 'VC_REV_SATIR';
export const REV_HEAD_BLOCK = 'VC_REV_BASLIK';
export const REV_ROW_H = 6;
// [başlık, öznitelik, x0, x1]
const REV_COLS = [
  [N_('REV.'), 'REV_NO', 0, 14], [N_('TARİH'), 'REV_TARIH', 14, 40], [N_('AÇIKLAMA'), 'REV_ACIKLAMA', 40, 130],
  [N_('HAZIRLAYAN'), 'REV_HAZIRLAYAN', 130, 155], [N_('KONTROL'), 'REV_KONTROL', 155, 180],
];
export const REV_ROW_TAGS = REV_COLS.map((c) => c[1]);
/** Satır özniteliği → özel özellik adı son eki */
export const REV_FIELD_KEYS = { REV_NO: 'No', REV_TARIH: 'Tarih', REV_ACIKLAMA: 'Aciklama', REV_HAZIRLAYAN: 'Hazirlayan', REV_KONTROL: 'Kontrol' };
/** i. revizyonun özel özellik adı: ('REV_TARIH', 3) → 'Rev3.Tarih' */
export const revCustomName = (i, tag) => `Rev${i}.${REV_FIELD_KEYS[tag] || tag}`;
/** i. revizyon satırının alan kodu: %<OZEL:Rev3.Tarih>% */
export const revFieldCode = (i, tag) => `%<OZEL:${revCustomName(i, tag)}>%`;
export const REV_CURRENT_PROP = 'Revizyon';
export const REV_CURRENT_CODE = '%<OZEL:Revizyon>%';

/** Revizyon satırı ve başlık bloklarını oluşturur (yoksa) */
export function ensureRevBlocks(doc) {
  const P = { layer: '0', colorIndex: 0 };
  const mk = (name, head) => {
    if (doc.blocks.has(name)) return;
    const ents = [];
    const line = (x1, y1, x2, y2) => ents.push({ type: 'LINE', ...P, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
    ents.push({ type: 'LWPOLYLINE', ...P, flag: 1, constantWidth: head ? 0.35 : 0, vertices: [[0, 0], [TB_W, 0], [TB_W, REV_ROW_H], [0, REV_ROW_H]].map(([x, y]) => ({ x, y, bulge: 0 })) });
    for (const [, , x0] of REV_COLS) if (x0 > 0) line(x0, 0, x0, REV_ROW_H);
    for (const [label, tag, x0] of REV_COLS) {
      if (head) ents.push({ type: 'TEXT', ...P, text: tOut(label), startPoint: { x: x0 + 1.2, y: 2 }, endPoint: { x: 0, y: 0 }, textHeight: 1.8, rotation: 0, xScale: 1 });
      else ents.push({ type: 'ATTDEF', ...P, tag, prompt: tOut(label), text: '', startPoint: { x: x0 + 1.2, y: 1.8 }, endPoint: { x: x0 + 1.2, y: 1.8 }, textHeight: 2.2, rotation: 0, xScale: 1, halign: 0, valign: 0, flags: 0 });
    }
    doc.blocks.set(name, { name, basePoint: { x: TB_W, y: 0, z: 0 }, entities: ents });
  };
  mk(REV_HEAD_BLOCK, true);
  mk(REV_ROW_BLOCK, false);
}

/** Antet yerel (blok) konumunu dünyaya çevirir: taban noktası sağ alt köşe (TB_W, 0) */
function antetPoint(antet, lx, ly) {
  const sx = antet.xScale ?? 1, sy = antet.yScale ?? 1, r = antet.rotation || 0;
  const dx = (lx - TB_W) * sx, dy = ly * sy;
  const ip = antet.insertionPoint || { x: 0, y: 0 };
  return { x: ip.x + dx * Math.cos(r) - dy * Math.sin(r), y: ip.y + dx * Math.sin(r) + dy * Math.cos(r), z: 0 };
}
const rowInsert = (antet, name, slot) => ({
  type: 'INSERT', layer: antet.layer || TB_LAYER, colorIndex: 256, name, insertionPoint: antetPoint(antet, TB_W, TB_H + slot * REV_ROW_H),
  xScale: antet.xScale ?? 1, yScale: antet.yScale ?? 1, zScale: 1, rotation: antet.rotation || 0,
});

/** Başlık satırı (antetin hemen üstü) */
export function revisionHeaderEntity(doc, antet) {
  ensureRevBlocks(doc);
  return rowInsert(antet, REV_HEAD_BLOCK, 0);
}

/**
 * i. revizyonun satırı (slot: başlığın üstünden itibaren 1, 2, …). values: {REV_NO, REV_TARIH, …} ilk değerler; her öznitelik
 * revFieldCode(i, etiket) canlı alanını taşır (_fld / _fldv).
 */
export function revisionRowEntity(doc, antet, i, values = {}, slot = 1) {
  ensureRevBlocks(doc);
  const ins = rowInsert(antet, REV_ROW_BLOCK, slot);
  for (const t of REV_ROW_TAGS) setAttr(doc, ins, t, values[t] ?? '');
  for (const a of ins.attribs || []) { a._fld = revFieldCode(i, a.tag); a._fldv = String(values[a.tag] ?? ''); }
  return ins;
}

/** Pafta belgesindeki antetler ve revizyon satırları: {antets: [{id, e}], heads: [{id, e}], rows: [{id, e}]} */
export function titleBlocksOf(pd) {
  const out = { antets: [], heads: [], rows: [] };
  for (const id of pd?.order || []) {
    const e = pd.items.get(id)?.e;
    if (e?.type !== 'INSERT') continue;
    if (e.name === TB_NAME) out.antets.push({ id, e });
    else if (e.name === REV_HEAD_BLOCK) out.heads.push({ id, e });
    else if (e.name === REV_ROW_BLOCK) out.rows.push({ id, e });
  }
  return out;
}

/** Antet kopyasının REV özniteliğini revizyon alanına bağlar (değer: geçerli indeks); öznitelik yoksa false */
export function bindRevAttr(doc, antet, value) {
  if (!antet.attribs?.some((a) => a.tag === 'REV') && !setAttr(doc, antet, 'REV', value)) return false;
  const a = antet.attribs.find((x) => x.tag === 'REV');
  if (typeof a.text === 'object') a.text.text = String(value); else a.text = String(value);
  if (a._fld !== REV_CURRENT_CODE) delete a._flds;
  a._fld = REV_CURRENT_CODE; a._fldv = String(value);
  return true;
}
