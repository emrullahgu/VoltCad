// Çatal LibreDWG'nin (0.14) R2000 yazımında kaybolan renk / katman alanlarının DWG baytlarında düzeltilmesi — saf mantık.
// Ölçülen kayıplar (tests/dosya-tablo-alanlari.test.js): LAYER 290 = 0 yok sayılıyor (çizdirilmeyen katman çizdirilir oluyor);
// kapalı katmanın eksi renk indeksi 256'ya dönüşüyor; ikiz ACI indeksleri (10, 50, … 255) RGB'den aranırken 1, 2, … 7 oluyor;
// gerçek renkli (420) nesne, öznitelik ve ölçü en yakın ACI (62) yerine ByLayer oluyor.
// Dış referans bloğunun bayrağı (BLOCK 70: 4 / 8) ve yolu (BLOCK 1) hiç yazılmıyor: her referans boş sıradan bloğa dönüşüyor; referansa bağımlı
// katmanın ("AD|KATMAN") bağımlılık biti de. A–Z, 0–9, _ ve - dışında karakter taşıyan öznitelik etiketi ("AÇIKLAMA", "GÜÇ", "A B") boş yazılıyor.
// Yalnız bu alanları farklı olan nesneler Ü2.6 yerinde düzenleyicisiyle (src/dwg/inplace/edit.js) düzeltilir: katman kaydı yeniden
// kodlanır (tanımın ham bitleri birebir üretmediğine dokunulmaz), varlıkta yalnız renk bitleri değişir.
import { InplaceR2000 } from './inplace/edit.js';
import { writeR2000 } from './inplace/r2000file.js';
import { encodeXrecord } from './r2000.js';
import { ACI_TWIN } from '../colors.js';
import { decodeDxfText } from './selfcheck.js';

/** Varlığın ortak verisindeki (ilk alt sınıf) 62 ve 420; tablo hücresi, tarama gibi türe özgü aynı kodlar karışmaz */
function entityColor(e) {
  let aci = null, rgb = false, n = 0;
  for (const [c, v] of e.pairs) {
    if (c >= 1000 || (c === 100 && n++)) break;
    if (c === 62) aci = Math.trunc(Number(v)); else if (c === 420) rgb = true;
  }
  return { aci: aci >= 0 && aci <= 256 ? aci : null, rgb };
}

/**
 * @param {Uint8Array} bytes çatal çıktısı
 * @param {object} scan scanDxf(ön-işlenmiş DXF): tutamaçlar DWG'dekilerle aynıdır
 * @returns {{bytes: Uint8Array, fixed: number, left: number, rgbLeft: number, tagLeft: number}} left: düzeltilemeyen nesne sayısı; rgbLeft: bunlardan gerçek renkli olanlar
 */
export function fixForkColors(bytes, scan) {
  const S = new InplaceR2000(bytes);
  let fixed = 0, left = 0, rgbLeft = 0, tagLeft = 0;
  const edit = (hex, mutate) => {
    const h = parseInt(hex, 16);
    if (!(h > 0) || !S.rec(h)) return;
    try {
      const o = S.open(h).o, was = `${o?.flags}|${o?.color}`;
      const t = { flags: o.flags, color: o.color };
      mutate(t);
      if (`${t.flags}|${t.color}` === was) return;
      S.modify(h, mutate); fixed++;
    } catch { left++; }
  };
  for (const r of scan.tables.get('LAYER')?.records || []) {
    if (r.type !== 'LAYER') continue;
    const c = r.i(62, 7) || 7, plot = r.has(290) ? r.i(290) !== 0 : true;
    const dep = (r.i(70, 0) & 16) && S.rec(parseInt(r.handle, 16));
    if (dep) { try { if (!S.open(parseInt(r.handle, 16)).o.xdep) { S.modify(parseInt(r.handle, 16), (o) => { o.xdep = 1; }); fixed++; } } catch { left++; } }
    // R2000 katman bayrakları: 2 kapalı, 16 çizdirilir (src/dwg/r2000.js buildTables)
    edit(r.handle, (o) => { o.flags = (o.flags & ~(2 | 16)) | (c < 0 ? 2 : 0) | (plot ? 16 : 0); o.color = Math.abs(c); });
  }
  const heads = new Map((scan.tables.get('BLOCK_RECORD')?.records || []).filter((r) => r.type === 'BLOCK_RECORD').map((r) => [String(r.s(2)).toUpperCase(), parseInt(r.handle, 16)]));
  for (const b of scan.blocks) {
    const f = b.block.i(70, 0), h = heads.get(String(b.block.s(2)).toUpperCase());
    if (!(f & 4) || !(h > 0) || !S.rec(h)) continue;
    try { // dış referans kaydında ilk / son varlık başvurusu yoktur (r2000spec.js BLOCK_HEADER)
      const o = S.open(h).o;
      if (!o.isXref) { S.modify(h, (x) => { x.isXref = 1; x.overlaid = f & 8 ? 1 : 0; x.xrefPath = decodeDxfText(b.block.s(1, '')); }, ['firstEnt', 'lastEnt']); fixed++; }
    } catch { left++; }
  }
  const retag = (e) => {
    const h = parseInt(e.handle, 16), tag = decodeDxfText((e.type === 'ATTDEF' ? e.after('AcDbAttributeDefinition') : e.after('AcDbAttribute')).s(2, e.s(2, '')));
    if (!tag || !(h > 0) || !S.rec(h)) return;
    try { if (S.open(h).o?.tag !== tag) { S.modify(h, (o) => { o.tag = tag; }); fixed++; } } catch { tagLeft++; }
  };
  const recolor = (e) => {
    e.children?.forEach(recolor); // INSERT öznitelikleri
    if (e.type === 'ATTRIB' || e.type === 'ATTDEF') retag(e);
    const { aci, rgb } = entityColor(e);
    if (aci == null || !(rgb || ACI_TWIN.has(aci))) return;
    const h = parseInt(e.handle, 16);
    if (!(h > 0) || !S.rec(h)) return;
    try {
      if (S.open(h).o?.color === aci) return;
      S.setColor(h, aci); fixed++;
    } catch { left++; if (rgb) rgbLeft++; }
  };
  for (const b of scan.blocks) b.ents.forEach(recolor);
  scan.entities.forEach(recolor);
  // u2-10a: LibreDWG'nin DXF okuyucusu XRECORD verisindeki 330 ve kapanış "102 }" gruplarını atar (pencere katman geçersiz kılmaları eksik kalır)
  for (const r of scan.objects) {
    if (r.type !== 'XRECORD' || !r.pairs.some((p) => p[0] === 330 || (p[0] === 102 && p[1].trim() === '}'))) continue;
    const h = parseInt(r.handle, 16);
    if (!(h > 0) || !S.rec(h)) continue;
    try {
      const old = S.open(h).o.data || [], data = encodeXrecord(r);
      if (data.length <= old.length || data.length > 0xFFFF) continue;
      S.modify(h, (o) => { o.data = data; o.numBytes = data.length; }); fixed++;
    } catch { left++; }
  }
  if (!fixed) return { bytes, fixed, left, rgbLeft, tagLeft };
  return { bytes: writeR2000(S.doc, { replace: S.replace }).bytes, fixed, left, rgbLeft, tagLeft };
}
