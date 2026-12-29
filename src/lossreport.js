// Ü2.1 kayıp raporu (saf mantık, DOM yok — arayüz: src/ext/lossreport.js).
//  - Açılış: VoltCAD'in tam çizemediği nesneler (OLE yer tutucu, gösterilemeyen proxy/ACIS/bilinmeyen tür, yalnız çerçevesi çizilen
//    resim, hücre ızgarasından çizilen tablo).
//  - Kayıt (DXF 2004): korunan (ham/özgün veriyle), dönüştürülen (başka nesne türüyle) ve kaybolan nesneler; atılan uzantı
//    sözlükleri ve XDATA. Tahmin, src/dxf2004.js + src/dxfpass.js yazım kurallarının aynısıdır (testlerle eşlenir).
import { canNativize } from './mleader.js';
import { contextsKept, contextsLost } from './dxf/annoctx.js';
import { tess, I } from './geometry.js';
import { registry as EXT } from './ext-api.js';
import { passOptions, rawHasData, passUnmodified, dynInsertKept, isForeignPass, rawBodyOf, mleaderBodyOf, dwgDropped } from './dxfpass.js';
import { nativeKept } from './dxf/nativerec.js'; // Ü2.10b
import { imageWritable, invertedLoss } from './raster/dxfimage.js'; // Ü2.4
import { isPdfUnderlay, underlayLoss } from './raster/pdfunder.js';
import { customInfo } from './proxy/custom.js';
import { proxyEntities } from './proxy/display.js';
import { keepsNative, styleLoss } from './table/dxf.js';
import { defaultTableStyle, normalizeTableStyle } from './table/model.js';
import { UNIT_MM } from './units.js';
import { isOle, oleHasData, oleInfo } from './ole.js';

const ACIS = new Set(['3DSOLID', 'REGION', 'BODY', 'SURFACE', 'EXTRUDEDSURFACE', 'LOFTEDSURFACE', 'REVOLVEDSURFACE', 'SWEPTSURFACE', 'PLANESURFACE', 'NURBSURFACE']);
/** geometry.js tess'in kendi çizdiği türler (diğerleri için tesselasyon denenir) */
const DRAWN = new Set(['LINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'POLYLINE_MESH', 'POLYLINE_PFACE', 'POLYFACE_MESH',
  'SPLINE', 'POINT', 'SOLID', 'TRACE', '3DFACE', 'TEXT', 'ATTDEF', 'ATTRIB', 'MTEXT', 'INSERT', 'MINSERT', 'DIMENSION', 'ARC_DIMENSION',
  'LARGE_RADIAL_DIMENSION', 'HATCH', 'LEADER', 'MULTILEADER', 'MLEADER', 'WIPEOUT', 'MLINE', 'XLINE', 'RAY', 'VSOLID']);
/** dxf2004.js çekirdeğinin aynı türle yazdığı türler */
const SAME = new Set(['LINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'SPLINE', 'POINT', 'SOLID', 'TRACE', '3DFACE',
  'TEXT', 'MTEXT', 'ATTDEF', 'ATTRIB', 'INSERT', 'HATCH', 'XLINE', 'RAY', 'DIMENSION', 'ARC_DIMENSION']);

/** Model + paftalar + blok tanımlarındaki nesneler (her nesne bir kez) */
export function* allEntities(doc) {
  const seen = new Set();
  const one = function* (e) { if (e && typeof e === 'object' && !seen.has(e)) { seen.add(e); yield e; } };
  for (const it of doc?.items?.values?.() || []) yield* one(it?.e);
  for (const L of doc?.layouts || []) for (const e of (L?._doc ? [...L._doc.items.values()].map((x) => x.e) : L?.entities || [])) yield* one(e);
  // uzay bloklarının listesi yükleme anınındır (değişen nesnenin eski hâlini, silineni içerir); güncel içerik yukarıda gezildi
  for (const [n, b] of doc?.blocks || []) if (!/^\*(model|paper)_space/i.test(n)) for (const e of b?.entities || []) yield* one(e);
}

const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };
/** Uzantı sözlüğü yazılacak mı (src/dxfpass.js writePass ile aynı kural) */
const xdictKept = (e, doc) => !isForeignPass(e, doc) && (passUnmodified(e) || (dynInsertKept(e) ? !contextsLost(e, doc) : contextsKept(e, doc)));
const hasRaw = (e) => !!(e?._pass?.raw && rawHasData(e.type, e._pass.raw) && !e._pass.noData);
const tableDrawable = (e) => Array.isArray(e.columnWidthArr) && e.columnWidthArr.length > 0 && Array.isArray(e.rowHeightArr) && e.rowHeightArr.length > 0;

/** Tesselasyonun ürettiği ilkeller: {real, ph} sayıları (hata → 0) */
export function drawCount(e, doc) {
  const out = [];
  try { tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles }, out); } catch { /* çizilemedi */ }
  let ph = 0;
  for (const p of out) if (p.ph) ph++;
  return { real: out.length - ph, ph };
}

/**
 * Açılış raporu: {total, items: {tür: {placeholder, hidden, frame, grid}}}.
 * placeholder: yer tutucu çizildi (OLE); hidden: hiç çizilmedi; frame: yalnız çerçeve (dış resim); grid: tablo hücrelerden çizildi.
 */
export function openReport(doc) {
  const items = {};
  let total = 0;
  const add = (type, how) => { (items[type] ||= {}); bump(items[type], how); total++; };
  for (const e of allEntities(doc)) {
    const t = e.type;
    if (!t) continue;
    if (isOle(e)) { add(t, oleInfo(e) ? 'placeholder' : 'hidden'); continue; }
    if (isPdfUnderlay(e)) continue; // r6: yerel PDF altlığı (dosyası bulunamayanlar Dış referanslar paletinde)
    if (t === 'IMAGE') { if (!e._src && !imageWritable(e)) add(t, 'frame'); continue; } // Ü2.4: dosyası bulunamayan resimler ayrı listelenir (src/ext/images.js)
    if (t === 'ACAD_TABLE') { add(t, tableDrawable(e) ? 'grid' : 'hidden'); continue; } // bloğu çözülemeyen tablo (çözülen INSERT olur)
    if (DRAWN.has(t) || t === 'VIEWPORT') continue;
    const n = drawCount(e, doc);
    if (!n.real) add(t, n.ph ? 'placeholder' : 'hidden');
  }
  return { total, items };
}

/** u2-10a: src/dxf/x2write.js x2Full kurallarıyla aynı: dinamik blok verisi yama yolunda ve DXF kaynağında korunur; DWG'den okunamaz, R2000'e yazılamaz */
function dynLoss(doc, { pass, dwg, patch }) {
  const x = doc?._x2, z = { dyn: 0, dynInst: 0, tblLost: 0 };
  if (!x || patch) return z;
  const lost = !pass || dwg || x.dwg;
  if (lost) { z.dyn = x.dyn?.length || (x.dynObjs > 0 ? 1 : 0); z.dynInst = z.dyn ? Object.keys(x.eff || {}).length : 0; }
  z.tblLost = x.dwgLost || 0;
  return z;
}

/**
 * Kaybolan stiller arasında programın kendi kurduğu "Standard" mı var: kullanıcı eklemedi, yalnız çizim birimi sonradan değiştiği için
 * şimdiki varsayılandan farklı görünür. Değiştirilen ya da dosyadan gelen Standard, tabloda kullanılan stil sayılmaz
 */
function ownStandard(doc) {
  const main = doc._model || doc, T = main.tableStyles, S = T?.tbl?.Standard, sig = (x) => JSON.stringify(normalizeTableStyle(x, 'Standard'));
  if (!S || Object.keys(main._tblSrc || {}).some((n) => n.trim().toUpperCase() === 'STANDARD')) return false;
  const now = sig(S), { Standard: _, ...tbl } = T.tbl;
  if (![1, ...Object.values(UNIT_MM).map((mm) => 1 / mm)].some((k) => sig(defaultTableStyle('Standard', k)) === now)) return false;
  return styleLoss(Object.create(main, { tableStyles: { value: { ...T, tbl }, writable: true } })).unused < styleLoss(main).unused;
}
/**
 * Kayıt raporu (DXF 2004): {kept, converted, lost: {tür: adet}, xdict, xdata, nod}.
 * pass: DXFPASS (bilinmeyen veri yazılsın mı). mleaderNative: MLEADERDXF = 1.
 * dwg: DWG R2000 dönüştürmesi (MLINE patlar, yay uzunluğu / kırıklı yarıçap ölçüsü blok olur); patch: kaynak yaması.
 * proxyBlock: özel nesneler grafiklerinin bloğu olarak yazılır. acds: R2013+ kaynağa yamada ACDSDATA'da kalan SAB'ler (doc._acdsSab).
 * dyn: hareketli verisi yazılamayan dinamik blok sayısı, dynInst: bağlı örnekler,
 * tblLost: DWG'den okunamadığı için yazılamayan katman / blok / pafta eklenti verisi (sözlük girdisi ya da XDATA).
 * keep: kaynak yamasında aynen yazılacak nesneler (Set; src/dxf/patchwriter.js patchUnchanged) — korunmuş sayılır.
 */
export function saveReport(doc, { pass = passOptions.enabled, mleaderNative = true, keep = null, proxyBlock = false, dwg = false, patch = false, acds = null } = {}) {
  const r = { kept: {}, converted: {}, lost: {}, xdict: 0, xdata: 0, nod: 0, ...dynLoss(doc, { pass, dwg, patch }) };
  const inDef = new Set(); // blok tanımının içindekiler: göstergesi ve yay uzunluğu ölçüsü orada patlatılarak yazılır (mleader.js, dxfcompat.js)
  for (const [n, b] of doc?.blocks || []) if (!/^[*](model|paper)_space/i.test(n)) for (const e of b?.entities || []) inDef.add(e);
  for (const e of allEntities(doc)) {
    const t = e.type, p = e._pass;
    if (!t || t === 'VIEWPORT' || e._src) continue; // altlık resim .vcad ile saklanır (DXF'e gömülemez — ayrı uyarı)
    if (!keep?.has(e) && !patch) for (const a of [...(Array.isArray(e.attribs) ? e.attribs : []), ...(/^POLYLINE[23]D$/.test(t) ? e.vertices || [] : []), e._seq]) { // özniteliğin, köşenin ve SEQEND'in kendi sözlüğü / XDATA'sı (dxfpass.js writePassAttrib)
      if (a?._pass?.objs && (!pass || isForeignPass(a, doc) || !passUnmodified(a))) r.xdict++;
      if (a?._pass?.xd?.length && !pass) r.xdata++;
    }
    if (keep?.has(e)) { if (!SAME.has(t)) bump(r.kept, t); continue; } // u2-3-dxf-yama: değişmeyen nesne kaynaktan aynen yazılır
    if (p && typeof p === 'object') {
      if (p.objs && (!pass || !xdictKept(e, doc) || (e._xf && (p.raw || p.sat)))) if (!(patch && pass && p.sig && !isForeignPass(e, doc)) || contextsLost(e, doc)) r.xdict++; // yamada değişen özgünün sözlüğü kaynakta kalır; yalnız geçersizleşen ölçek bağlamı düşer
      if (p.xd?.length && !pass) r.xdata++;
    }
    if (isOle(e)) { (p?.raw ? pass && hasRaw(e) : oleHasData(e)) ? bump(r.kept, t) : bump(r.lost, t); continue; } // ham: dxfpass, değilse DWG verisi
    if (ACIS.has(t)) { pass && rawBodyOf(e, { acdsSrc: acds }) ? bump(r.kept, t) : bump(r.lost, t); continue; }
    if (p?.raw && (proxyBlock || p.vis) && customInfo(e)) { proxyEntities(e)?.length ? bump(r.converted, t) : bump(r.lost, t); continue; } // Ü2.7: DWG R2000 — grafiği anonim blok olur
    if (dwg && p?.raw && dwgDropped(t)) { bump(r.lost, t); continue; } // dosya uyumu: R2000'de karşılığı yok (src/dwg/forkprep.js)
    if (p?.raw) { // proxy, özel sınıf, TOLERANCE/SHAPE/SECTION/UNDERLAY…
      if (pass) { hasRaw(e) ? bump(r.kept, t) : bump(r.lost, t); continue; }
      // u2-1-ole-fix: DXFPASS = 0 → ham gövde yazılmaz, dxf2004.js varsayılan yolu (writeExploded) çizilebileni patlatarak yazar
      drawCount(e, doc).real ? bump(r.converted, t) : bump(r.lost, t); continue;
    }
    if (t === 'ACAD_PROXY_ENTITY') { bump(r.lost, t); continue; } // ham verisi olmayan proxy (okunamayan DWG kaydı)
    if (t === 'ACAD_TABLE') { tableDrawable(e) ? bump(r.converted, t) : bump(r.lost, t); continue; }
    if (!dwg && mleaderNative && pass && p?.ml && mleaderBodyOf(e, doc)) { bump(r.kept, t); continue; } // dosya uyumu: kendi kaydıyla
    if ((t === 'MULTILEADER' || t === 'MLEADER') && !(mleaderNative && !inDef.has(e) && ((e._ml && !e._xf) || canNativize(e)))) { bump(r.converted, t); continue; }
    if (p?.rec && nativeKept(e, dwg)) { if (!SAME.has(t)) bump(r.kept, t); continue; } // Ü2.10b: LEADER, MLINE, ölçüler kendi kaydıyla
    if (t === 'DIMENSION' && e._kind === 'arclen' && e._native && inDef.has(e)) { bump(r.converted, t); continue; }
    if (dwg && t === 'ARC_DIMENSION') { bump(r.converted, t); continue; }
    if (isPdfUnderlay(e)) { bump(dwg || underlayLoss(e) ? r.converted : r.kept, t); continue; } // r6: DWG R2000'de çerçeve + geri kurma verisi (src/raster/pdfdwg.js)
    if (t === 'IMAGE' && imageWritable(e)) { bump(invertedLoss(e) ? r.converted : r.kept, t); continue; } // Ü2.4: ters kırpma R2010 öncesinde eşdeğer çokgen olur
    if (t === 'IMAGE' || t === 'WIPEOUT' || t === 'MLINE' || t === 'LEADER' || t === 'LARGE_RADIAL_DIMENSION') { bump(r.converted, t); continue; }
    if (t === 'INSERT' && (e._tbl || e._tlost)) { bump(keepsNative(e, doc, patch) ? r.kept : r.converted, 'ACAD_TABLE'); continue; } // r5/tablo: düzenlenen / yeni tablo blok olarak yazılır
    if (t === 'INSERT' && !doc.blocks?.has?.(e.name)) { bump(drawCount(e, doc).real ? r.converted : r.lost, t); continue; } // tanımı okunamayan blok (dxf2004.js patlatır)
    for (const a of [...(Array.isArray(e.attribs) ? e.attribs : []), ...(t === 'ATTDEF' ? [e] : [])]) if (a?.mtextFlag > 1) bump(r.converted, a === e ? t : 'ATTRIB'); // çok satırlı öznitelik tek satır olur
    if (t === 'MTEXT' && e.columnType) { bump(r.converted, t); continue; } // dosya uyumu: sütunlu MTEXT tek sütun olur
    if (SAME.has(t) || t === 'VSOLID' || (t === 'MULTILEADER' || t === 'MLEADER')) continue;
    if (EXT.entityTess?.[t] || DRAWN.has(t)) { bump(r.converted, t); continue; }
    if (drawCount(e, doc).real) bump(r.converted, t); else bump(r.lost, t);
  }
  const ts = styleLoss(doc); // r5/tablo: yeni / değişen tablo stili TABLESTYLE olarak yazılmaz
  if (ts.used) r.converted.TABLESTYLE = ts.used;
  const lostSt = ts.unused && ownStandard(doc) ? ts.unused - 1 : ts.unused;
  if (lostSt) r.lost.TABLESTYLE = lostSt;
  if (doc?.proxyLoss?.ent) r.lost.ACAD_PROXY_ENTITY = (r.lost.ACAD_PROXY_ENTITY || 0) + doc.proxyLoss.ent; // Ü2.7: DWG'den hiç okunamayanlar
  if (doc?.proxyLoss?.obj) r.lost.ACAD_PROXY_OBJECT = doc.proxyLoss.obj;
  for (const [k, n] of Object.entries(doc?._nat?.lostEnt || {})) r.lost[k] = (r.lost[k] || 0) + n; // DWG'de var, okunamadı: adıyla bildirilir
  if (proxyBlock) { // R2000 DWG: proxy nesneleri (sözlüklerdeki, varlığa bağlı) yazılmaz
    const seen = new Set(), add = (objs) => { for (const [h, rec] of Object.entries(objs || {})) if (/^ACAD_PROXY_OBJECT$/i.test(String(rec?.[0]?.[1]).trim())) seen.add(h); };
    add(doc?._passNod?.objs); for (const e of allEntities(doc)) { add(e._pass?.objs); add(e._pass?.own?.objs); }
    if (seen.size) r.lost.ACAD_PROXY_OBJECT = (r.lost.ACAD_PROXY_OBJECT || 0) + seen.size;
  }
  if (!patch) r.objs = objectLoss(doc, { pass, dwg });
  if (pass && doc?._passNod?.keys) r.nod = Object.keys(doc._passNod.keys).length;
  return r;
}

/** Dosya uyumu: tam yeniden yazımda taşınamayan OBJECTS / tablo kayıtları, tür tür {TÜR: adet} (varlığa bağlı olanlar xdict'te sayılır) */
export function objectLoss(doc, { pass = true, dwg = false } = {}) {
  const nat = doc?._nat, o = { ...(nat?.lostObj || {}) };
  if ((!pass || dwg) && nat?.sty) for (const r of Object.values(nat.sty.objs)) { const t = String(r[0][1]).trim(); if (!/^DICTIONARY$/i.test(t)) bump(o, t); }
  const gone = (nat?.emptyLays || []).filter((n) => !(doc.layouts || []).some((l) => l.name === n)).length - ((doc?.layouts || []).length ? 0 : 1); // paftasız çizime yazıcı bir boş pafta koyar
  if (gone > 0) o.LAYOUT = gone;
  return o;
}

/** Yalnız görünüşü etkileyen stil kayıtları ve arayüzde görünmeyen boş paftalar: kayıt iletisinde anılmaz, DOSYARAPORU'nda listelenir */
const QUIET = /^(VISUALSTYLE|MATERIAL|TABLESTYLE|CELLSTYLEMAP|MLEADERSTYLE|ACDB(DETAIL|SECTION)VIEWSTYLE|DBCOLOR|SUN|LAYOUT|UNKNOWN_OBJ|TABLEGEOMETRY|ACSH_HISTORY_CLASS|ACDB(ASSOC)?PERSSUBENTMANAGER|VIEW)$/;
export const loudObjs = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !QUIET.test(k)));

const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
/** Raporda kullanıcıya gösterilecek bir şey var mı */
export const openHasIssues = (r) => r?.total > 0;
export const saveHasIssues = (r) => !!r && (sum(r.lost) + sum(r.converted) + r.xdict + r.xdata + (r.dyn || 0) + (r.tblLost || 0) + sum(loudObjs(r.objs))) > 0;
export const totalOf = sum;
