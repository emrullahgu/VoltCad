// DXF kayıpsızlığı: VoltCAD'in yorumlamadığı veriyi koruma (passthrough) — saf mantık, DOM yok.
// Kayıt / arayüz: src/ext/dxfpass.js · Okuma: src/parser.worker.js · Yazma: src/dxf2004.js eklenti arayüzü (w).
//
// Model: ezdxf DXFTagStorage / XData / ExtensionDict yaklaşımı (ezdxf, src/ezdxf/entities/dxfgfx.py,
// entities/xdata.py, entities/xdict.py — MIT lisansı, © Manfred Moitzi). Kod kopyalanmadı; aynı fikir JS'te yeniden yazıldı:
// bilinmeyen varlık "ham grup çiftleri" (tags) olarak saklanır, yazımda ortak özellikler (katman, renk…) güncel değerlerden,
// geri kalan alt sınıf verisi aynen yazılır.
//
// Korunanlar (DXF girişinde ham grup çiftlerinden, DWG girişinde libredwg-web'in verdiği kadarıyla):
//  1) Başka uygulamaların XDATA'sı (1001 <APPID> …): değişen nesnede de korunur (tek istisna: değişen ölçü/kılavuzda
//     'ACAD' DSTYLE geçersiz kılmaları — yeni ölçü stilini ezmesin diye atılır). APPID tablo kaydı yazımda eklenir.
//  2) Uzantı sözlüğü (102 {ACAD_XDICTIONARY 360 …}) ve ona bağlı DICTIONARY / XRECORD / diğer nesne ağacı:
//     yalnız nesne DEĞİŞMEDİYSE (yüklemedeki normalleştirilmiş içerik özeti aynıysa) yazılır; tutamaçlar yeniden eşlenir.
//  3) VoltCAD'in çizemediği / yazamadığı varlıklar: 3DSOLID, REGION, BODY, yüzeyler (ACIS), ACAD_PROXY_ENTITY, MESH, HELIX,
//     LIGHT, OLE2FRAME ve libredwg-web'in hiç okumadığı (ör. özel sınıf) varlıklar: ham grup çiftleriyle; gereken CLASS kaydıyla.
//     Taşınan / döndürülen ham varlık (e._xf) anonim blok (*U) + INSERT olarak yazılır (ACIS verisi değiştirilmez).
//     DWG girişinde yalnız 3DSOLID'in SAT (ACIS sürüm 1) metni okunabiliyor: AutoCAD'in DXF şifrelemesiyle (159 − c) yazılır.
// Sınırlar: docs/features/dxfpass.md.
import { satFromSabHex } from './acis/sabsat.js'; // Ü2.10b
import { contentHash } from './dxfident.js';
import { newUid } from './uid.js';
import { dropStaleAssoc } from './dxf/patchlinks.js';
import { tableObjects } from './table/scan.js';
import { NATIVE_TYPES, isNativeDim, nativeFields, attachNative, sealNative, natFromScan, dimStyleBody, dimStyleValues, symbolHandle, scaleHandles } from './dxf/nativerec.js'; // Ü2.10b: yerel ölçü / LEADER / MLINE kaydı
import { rebuildContexts, annoRemoved } from './dxf/annoctx.js';
import { annoKind } from './annoscale.js';
import { acdsRecord } from './acis/decrypt.js'; // d3c/acis3d: R2013+ DXF ACIS (SAB) verisi
import { X2Collector, repBlockHandle } from './dxf/x2scan.js'; // u2-10a: pencere katmanları, çizim sırası, dinamik blok verisi
import { moveRaw, mleaderBody, mleaderSnap, mleaderText } from './dxf/rawmove.js'; // dosya uyumu: ham nesne kendi türüyle taşınır
import { scanStyleDicts, writeStyleDicts } from './dxf/styledicts.js';
import { OLE_TYPES, transformRawOle } from './ole.js'; // u2-1-ole: taşınan OLE2FRAME bloğa sarılmadan yazılır
import { isProxyType, proxyClassId, classKey, graphicsBytes, graphicNames, ltypeOrder, recodeBody } from './proxy/data.js'; // Ü2.7
import { decodeMetafile } from './proxy/metafile.js';
import { proxyEntities } from './proxy/display.js';
import { customInfo } from './proxy/custom.js';
import { scanExtra, ExtraSeq } from './dxf/entextra.js';
import { NeedCollector } from './dxf/completedxf.js';
import { decodeU, nameKey } from './dxf/sourcedoc.js';
import { RawTypes, DWG_RAW } from './dxf/stripunknown.js'; // dosya uyumu
import { OrderScan, placeRaw } from './dxf/raworder.js'; // dosya uyumu: ham varlığın dosyadaki sırası
import { isOldMesh, markMesh, markMeshSub } from './dxf/r12poly.js'; // dosya uyumu: R12 ağları
import { codepageLabel, decodeDxfBytes } from './dxf/codepage.js';
export { codepageLabel };
import { restorePdfFrames } from './raster/pdfdwg.js';
import { adoptPdfUnderlays, link as pdfLink } from './raster/pdfunder.js';

export const PASS_VERSION = 1;
export const passOptions = { enabled: true, mleader: () => true }; // mleader: MLEADERDXF = 1 (src/ext/dxfpass.js)

// Her zaman ham saklanan türler (VoltCAD yazıcısı bunları yazamaz ya da kayıplı yazar)
const ACIS_TYPES = new Set(['3DSOLID', 'REGION', 'BODY', 'SURFACE', 'EXTRUDEDSURFACE', 'LOFTEDSURFACE', 'REVOLVEDSURFACE', 'SWEPTSURFACE', 'PLANESURFACE', 'NURBSURFACE']);
const RAW_ALWAYS = new Set([...ACIS_TYPES, 'ACAD_PROXY_ENTITY', 'MESH', 'HELIX', 'LIGHT', 'OLE2FRAME', 'OLEFRAME', 'SUN']);
// VoltCAD'in (libredwg-web + dxf2004.js) kendi yorumladığı türler: ham saklanmaz (XDATA / uzantı sözlüğü yine korunur)
// u2-1-ole: TOLERANCE, SHAPE, SECTION ve *UNDERLAY çıkarıldı — dxf2004.js bunları yazamıyor (patlatılıyor ya da hiç
// yazılmıyordu), artık ham gövdeleriyle korunur; tanım nesneleri (UNDERLAYDEFINITION…) kök sözlük girdisiyle taşınır.
const HANDLED = new Set(['LINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'LWPOLYLINE', 'POLYLINE', 'VERTEX', 'SEQEND', 'SPLINE', 'POINT', 'SOLID', 'TRACE',
  '3DFACE', 'TEXT', 'MTEXT', 'ATTDEF', 'ATTRIB', 'INSERT', 'HATCH', 'XLINE', 'RAY', 'DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION',
  'MULTILEADER', 'MLEADER', 'ACAD_TABLE', 'LEADER', 'MLINE', 'WIPEOUT', 'IMAGE', 'VIEWPORT', 'BLOCK', 'ENDBLK']);
// u2-1-ole: kök sözlükte (NOD) VoltCAD'in kendi kurduğu (şablon / eklenti) girdiler — kaynaktakiler taşınmaz, diğerleri korunur
const NOD_OWN = new Set(['ACAD_COLOR', 'ACAD_GROUP', 'ACAD_LAYOUT', 'ACAD_MATERIAL', 'ACAD_MLEADERSTYLE', 'ACAD_MLINESTYLE', 'ACAD_PLOTSETTINGS',
  'ACAD_PLOTSTYLENAME', 'ACAD_SCALELIST', 'ACAD_TABLESTYLE', 'ACAD_VISUALSTYLE', 'ACAD_WIPEOUT_VARS']);
/** Kaynağın kök sözlük girdisi korunur mu (VoltCAD'in yeniden ürettiği girdiler hariç) */
export const nodKeep = (key) => { const k = up(key); return !!k && !NOD_OWN.has(k) && !/^(VOLTCAD|EZDXF)/.test(k); };
const SUB_TYPES = new Set(['VERTEX', 'SEQEND', 'ATTRIB']);
const DIM_TYPES = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'LEADER', 'TOLERANCE', 'MULTILEADER', 'MLEADER']);
// AcDbEntity bölümünde VoltCAD'in kendi değerinden yeniden ürettiği kodlar (katman, çizgi tipi, renk, kalınlık, ölçek, kâğıt alanı)
const COMMON_CODES = new Set([5, 6, 8, 48, 62, 67, 100, 330, 370, 420, 430, 440]);
const MAX_SUBTREE = 20000;

/** Bilinmeyen / yazılamayan tür mü (ham saklanır) */
export const isRawType = (t) => RAW_ALWAYS.has(t) || !HANDLED.has(t);
/** Ham türün DWG R2000 karşılığı yok (kayıp raporu ve src/dwg/forkprep.js) */
export const dwgDropped = (t) => isRawType(t) && !DWG_RAW.has(t);
/** Tutamaç (işaretçi) grup kodu mu: 320–369, 390–399, 480–481, 1005 (DXF başvurusu "Group code value types") */
export const isPointerCode = (c) => (c >= 320 && c <= 369) || (c >= 390 && c <= 399) || c === 480 || c === 481 || c === 1005;

const up = (s) => String(s ?? '').trim().toUpperCase();
const normH = (h) => { const s = up(h).replace(/^0+/, ''); return /^[0-9A-F]{1,16}$/.test(s) ? s : null; };

// ---------------------------------------------------------------- DXF metni

function latin1(u8) { // 2K dilim: apply argümanları yığına konur; küçük işçi yığınında taşmasın (src/sysvars.js latin1)
  let s = '';
  for (let i = 0; i < u8.length; i += 2048) s += String.fromCharCode.apply(null, u8.subarray(i, i + 2048));
  return s;
}

/** DXF baytları → metin ($ACADVER ≥ AC1021: UTF-8, öncesi $DWGCODEPAGE). İkili DXF / boş → null */
export function readDxfText(buf, info = null) {
  const u8 = buf instanceof Uint8Array ? buf : ArrayBuffer.isView(buf) ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : new Uint8Array(buf);
  if (u8.length < 8) return null;
  const head = latin1(u8.subarray(0, Math.min(u8.length, 65536)));
  if (head.startsWith('AutoCAD Binary DXF')) return null;
  const ver = /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d{4})/.exec(head)?.[1] || '';
  const cp = /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*(\S+)/.exec(head)?.[1] || '';
  const r = decodeDxfBytes(u8, ver, cp);
  if (info) { info.ver = ver; info.label = r.label; info.cp = cp; info.odd = r.odd; info.bad = !!r.bad; }
  return r.text;
}
/** DXF baytlarının metin kodlaması (TextDecoder etiketi) */
export function dxfLabel(u8) { const info = {}; readDxfText(u8, info); return info.label || 'windows-1252'; }

// ---------------------------------------------------------------- tarama (ezdxf DXFTagStorage benzeri)

const val = (rec, code) => { for (let i = 1; i < rec.length; i++) if (rec[i][0] === code) return rec[i][1]; return undefined; };

/**
 * Kaydın üst bilgisi: tutamaç (5), sahip (ilk 330, uygulama grupları dışında), uzantı sözlüğü (102 {ACAD_XDICTIONARY 360),
 * gövde (0 + 5/330/102 grupları ve XDATA hariç), XDATA (1001'den sonrası).
 */
export function splitRecord(rec) {
  const out = { type: rec[0][1], handle: null, own: null, xdict: null, body: [rec[0]], xdata: [] };
  let i = 1, inGroup = null, sawSub = false;
  for (; i < rec.length; i++) {
    const [c, v] = rec[i];
    if (c === 1001) break;
    if (c === 100) sawSub = true;
    if (!sawSub && c === 102) {
      const s = String(v).trim();
      if (s.startsWith('{')) { inGroup = s; continue; }
      if (s === '}') { inGroup = null; continue; }
    }
    if (inGroup) { if (inGroup === '{ACAD_XDICTIONARY' && c === 360 && !out.xdict) out.xdict = normH(v); continue; }
    if ((c === 5 || c === 105) && out.handle == null && !sawSub) { out.handle = normH(v); continue; }
    if (c === 330 && out.own == null && !sawSub) { out.own = normH(v); continue; }
    out.body.push([c, v]);
  }
  for (; i < rec.length; i++) out.xdata.push(rec[i]);
  return out;
}

/** XDATA çiftlerini uygulamalara böl: [[ [1001, ad], … ], …] */
export function xdataGroups(tags) {
  const g = [];
  for (const t of tags || []) { if (t[0] === 1001) g.push([t]); else if (g.length) g[g.length - 1].push(t); }
  return g;
}

/**
 * u2-9-shx-font: STYLE kaydındaki TrueType aile adı — XDATA 1001 'ACAD' ardından 1000 (aile) ve 1071 (bayraklar:
 * 0x1000000 italik, 0x2000000 kalın). libredwg-web tablo kayıtlarının XDATA'sını aktarmadığı için buradan okunur.
 * Dönüş: {family, flags} ya da null
 */
export function styleFamilyX(rec) {
  for (let i = 1; i < rec.length; i++) {
    if (rec[i][0] !== 1001 || up(rec[i][1]) !== 'ACAD') continue;
    let family = null, flags = 0;
    for (let k = i + 1; k < rec.length && rec[k][0] !== 1001; k++) {
      if (rec[k][0] === 1000 && family == null) family = String(rec[k][1]).trim();
      else if (rec[k][0] === 1071) flags = parseInt(rec[k][1], 10) || 0;
    }
    return family ? { family: family.slice(0, 120), flags } : null;
  }
  return null;
}

/**
 * DXF metninden geçiş verisi: {v, acadver, ms, ents: {tutamaç → bilgi}, objs: {tutamaç → çiftler}, classes: {AD → çiftler}, apps}
 * bilgi: {t: tür, own, blk?, ps?, xd? (yabancı XDATA), vx? (VOLTCAD XDATA, yalnız ham varlıkta), xdict?, raw?, sub?}
 * Yalnız işe yarar kayıtlar saklanır (ham tür, yabancı XDATA ya da uzantı sözlüğü olan varlıklar ve o sözlüklerin nesne ağacı).
 */
const SYM_TABLES = new Set(['BLOCK_RECORD', 'STYLE', 'LTYPE', 'LAYER', 'DIMSTYLE']);
const decodeDxfU = (s) => s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
// Grup kodu türleri (DXF başvurusu): 0 = tanımsız aralık, 1 = metin / tutamaç, 2 = gerçek, 3 = tamsayı
const CODE_KIND = (() => {
  const k = new Uint8Array(1072), set = (a, b, v) => k.fill(v, a, b + 1);
  set(0, 9, 1); set(10, 59, 2); set(60, 79, 3); set(90, 99, 3); set(100, 105, 1); set(110, 149, 2); set(160, 179, 3); set(210, 239, 2); set(270, 299, 3); set(300, 369, 1);
  set(370, 389, 3); set(390, 399, 1); set(400, 409, 3); set(410, 419, 1); set(420, 429, 3); set(430, 439, 1); set(440, 459, 3); set(460, 469, 2); set(470, 481, 1);
  set(1000, 1009, 1); set(1010, 1059, 2); set(1060, 1071, 3);
  return k;
})();
const isDigit = (c) => c >= 48 && c <= 57;
/** Sayısal grubun değeri: geçerliyse aynen (baştaki / sondaki boşluk serbest), değilse en yakın geçerli sayı */
function numeric(s, int) {
  let i = 0, c = s.charCodeAt(0);
  while (c === 32 || c === 9) c = s.charCodeAt(++i);
  if (c === 43 || c === 45) c = s.charCodeAt(++i);
  const i0 = i;
  while (isDigit(c)) c = s.charCodeAt(++i);
  if (i > i0 && i - i0 < 19 && (i === s.length || c === 32 || c === 9)) return s;
  const v = Number(s);
  if (!Number.isFinite(v) || !s.trim()) return '0';
  return int ? (Number.isSafeInteger(Math.trunc(v)) ? String(Math.trunc(v) + 0) : '0') : s;
}

export function scanDxfPass(text) {
  if (typeof text !== 'string' || !text) return null;
  const n = text.length;
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const line = () => {
    if (pos >= n) return null;
    let e = text.indexOf('\n', pos); if (e < 0) e = n;
    let s = text.slice(pos, e); pos = e + 1;
    if (s.charCodeAt(s.length - 1) === 13) s = s.slice(0, -1);
    return s;
  };
  const out = { v: PASS_VERSION, acadver: '', ms: null, ents: {}, objs: {}, classes: {}, apps: {}, ext: {} };
  const classIds = [], layNames = [], ltNames = []; // Ü2.7: sınıf sırası (91 = 500 + sıra), grafik dizinlerinin adları
  let cpName = '';
  const allObjs = new Map();
  const acds = new Map(); // d3c/acis3d: ACDSDATA tutamaç → SAB onaltılık
  let section = null, rec = null, blk = null, parent = null, any = false, nodH = null;
  const syms = {}, dstyles = {}; // Ü2.10b: tablo kaydı tutamaçları, DIMSTYLE değişkenleri
  const need = new NeedCollector(); // tanımı olmayan katman / çizgi tipi / yazı stili
  const x2 = new X2Collector(splitRecord, xdataGroups, objectSubtree), x2ins = [], tabRecs = [];

  const ord = new OrderScan(), rawT = new RawTypes(), seq = new ExtraSeq();
  const closeParent = () => { parent = null; };
  /** Özniteliğin kendi uzantı sözlüğü ve yabancı XDATA'sı */
  const attrib = (r) => {
    { const h = normH(val(r, 5)), x = h && scanExtra('ATTRIB', r); if (x) out.ext[h] = x; }
    const s = splitRecord(r), xd = s.xdata.length ? xdataGroups(s.xdata).filter((g) => up(g[0][1]) !== 'VOLTCAD').flat() : [];
    if (s.handle && (xd.length || s.xdict)) { out.ents[s.handle] = { t: 'ATTRIB', ...(xd.length ? { xd } : {}), ...(s.xdict ? { xdict: s.xdict } : {}) }; any = true; }
  };
  /** 2B / 3B POLYLINE köşesi: tutamacı, yabancı XDATA'sı, uzantı sözlüğü */
  const vertex = (r, t) => {
    const h = normH(val(r, 5)), x = parent.x;
    if (t !== 'SEQEND' && t !== 'VERTEX') return;
    const q = { h };
    if (r.some((p) => p[0] === 1001 || p[0] === 102)) {
      const s = splitRecord(r), xd = xdataGroups(s.xdata).filter((g) => up(g[0][1]) !== 'VOLTCAD').flat();
      if (xd.length) q.xd = xd;
      if (s.xdict) q.xdict = s.xdict;
    }
    if (t === 'VERTEX') (x.v ||= []).push(q); else if (h) x.se = q;
  };
  const entity = (r) => {
    const t = up(r[0][1]);
    rawT.embedded(r);
    need.entity(r);
    if (parent && SUB_TYPES.has(t)) { if (parent.sub) parent.sub.push(parent.old ? markMeshSub(r, parent.old) : r); else if (t === 'ATTRIB') attrib(r); else if (parent.x) vertex(r, t); if (t === 'SEQEND') closeParent(); return; }
    closeParent();
    const old = isOldMesh(t, r) ? parseInt(val(r, 70), 10) : 0;
    if (old) r = markMesh(r);
    const s = splitRecord(r), ex = scanExtra(t, r, !blk && !(s.own && need.own.knows(s.own))); // dosya uyumu: dönüştürücünün vermediği alanlar
    if (ex && s.handle) out.ext[s.handle] = ex;
    seq.step(blk, t, s.handle, ex);
    // d3a/kernel3d: POLYFACE (70 & 64) ve çokgen ağı (70 & 16) POLYLINE'ları libredwg-web hiç okumuyor → ham saklanır
    // (VERTEX/SEQEND alt kayıtlarıyla); VoltCAD katıları (VSOLID) src/ext/solid3d.js yükleme kancasında geri kurulur.
    const raw = isRawType(t) || (t === 'POLYLINE' && (parseInt(val(r, 70), 10) & 80) !== 0);
    rawT.step(t, raw);
    const xd = [], vx = [];
    for (const g of xdataGroups(s.xdata)) (up(g[0][1]) === 'VOLTCAD' ? vx : xd).push(...g);
    let info = null;
    if (t === 'ACAD_TABLE' && s.handle) (out.tbl ||= {})[s.handle] = s.body; // r5/tablo: src/table/dxf.js
    const nat = NATIVE_TYPES.has(t), ml = t === 'MULTILEADER' || t === 'MLEADER';
    if ((s.handle || old) && (raw || nat || ml || xd.length || s.xdict)) {
      info = { t };
      if (s.own) info.own = s.own;
      if (blk) info.blk = blk;
      if (val(r, 67) != null && String(val(r, 67)).trim() === '1') info.ps = 1;
      if (xd.length) info.xd = xd;
      if (s.xdict) { info.xdict = s.xdict; if (t === 'INSERT') x2ins.push([String(val(r, 2) ?? ''), s.xdict]); }
      if (ml) info.ml = s.body; // dosya uyumu
      if (raw) { info.raw = s.body; if (vx.length) info.vx = vx; } else if (nat) { info.rec = s.body; if (vx.length && t !== 'DIMENSION' && isNativeDim(t)) info.vx = vx; } // (libredwg-web'in vermediği ölçünün UID'si)
      if (old) (out.old ||= []).push({ blk, info }); else out.ents[s.handle] = info; // R12 ağı: parsecore varlığına bağlar (tutamaç olmayabilir)
      any = true;
    }
    const att = t === 'ATTDEF' && s.handle && out.acadver <= 'AC1015' ? ((out.att ||= {})[s.handle] = {}) : null; // R2000 ve öncesi: dosyadaki yerine alınır (applyPassthrough)
    if (att) any = true;
    ord.step(blk || s.own || (String(val(r, 67) ?? '').trim() === '1' ? 'P' : ''), t === 'ATTDEF' ? null : s.handle, info && (raw || nat) && !old ? info : att); // dönüştürücü ATTDEF'leri listenin sonuna koyar: ardından gelen ham nesne onu izlemez
    const follows = t === 'POLYLINE' || String(val(r, 66) ?? '').trim() === '1';
    if (follows) parent = { old, sub: info?.raw ? (info.sub = []) : null, x: (t === 'POLYLINE' || t === 'INSERT') && s.handle && !info?.raw ? (out.ext[s.handle] ||= {}) : null };
  };
  const flush = () => {
    if (!rec) return;
    const r = rec; rec = null;
    const t = up(r[0][1]);
    if (t === 'SECTION' && r[1]?.[0] === 2) {
      section = up(r[1][1]); need.section(section);
      if (section === 'HEADER') for (let i = 1; i + 1 < r.length; i++) if (r[i][0] === 9 && r[i][1].trim() === '$ACADVER') out.acadver = String(r[i + 1][1]).trim(); else if (r[i][0] === 9 && r[i][1].trim() === '$HANDSEED') need.handseed(r[i + 1][1]); else if (r[i][0] === 9 && r[i][1].trim() === '$DWGCODEPAGE') cpName = String(r[i + 1][1]).trim();
      return;
    }
    if (t === 'ENDSEC') { closeParent(); section = null; blk = null; return; }
    if (t === 'EOF') return;
    x2.rec(section, t, r); // u2-10a
    switch (section) {
      case 'CLASSES': if (t === 'CLASS') { const nm = up(val(r, 1)); classIds.push(r); if (nm) out.classes[nm] = r; } break;
      case 'TABLES':
        need.table(t, r); if (t === 'VIEW' || t === 'UCS') tabRecs.push(r);
        if (SYM_TABLES.has(t)) { const h = normH(val(r, t === 'DIMSTYLE' ? 105 : 5)), nm = decodeDxfU(String(val(r, 2) ?? '').trim()); if (h && nm) syms[h] = [t, nm]; if (nm && t === 'DIMSTYLE') dstyles[up(nm)] = dimStyleBody(r); }
        if (t === 'APPID') { const nm = String(val(r, 2) ?? '').trim(); if (nm) out.apps[up(nm)] = { name: nm, flags: parseInt(val(r, 70), 10) || 0 }; }
        else if (t === 'BLOCK_RECORD' && /^\*model_space$/i.test(String(val(r, 2) ?? '').trim())) out.ms = normH(val(r, 5));
        else if (t === 'LAYER') layNames.push(decodeU(val(r, 2))); // Ü2.7
        else if (t === 'LTYPE') ltNames.push(decodeU(val(r, 2)));
        else if (t === 'STYLE') { const nm = String(val(r, 2) ?? '').trim(), f = styleFamilyX(r); if (nm && f) (out.styleFonts ||= {})[up(nm)] = f; } // u2-9-shx-font
        break;
      case 'BLOCKS':
        if (t === 'BLOCK') { need.entity(r); closeParent(); blk = String(val(r, 2) ?? '').trim(); need.block(blk, r); }
        else if (t === 'ENDBLK') { closeParent(); blk = null; }
        else entity(r);
        break;
      case 'ENTITIES': entity(r); break;
      case 'OBJECTS': { const h = normH(val(r, 5)); if (h) { need.own.seen(h); allObjs.set(h, r); if (!nodH && t === 'DICTIONARY') nodH = h; } break; } // ilk nesne kök sözlüktür
      case 'ACDSDATA': if (t === 'ACDSRECORD') { const a = acdsRecord(r); const h = a && normH(a.handle); if (h) acds.set(h, a.hex); } break; // d3c/acis3d
      default: break;
    }
  };
  let inXd = false;
  for (;;) {
    const cl = line(); if (cl === null) break;
    const vl = line(); if (vl === null) break;
    const code = parseInt(cl, 10);
    if (!Number.isFinite(code)) break; // bozuk dosya: o ana kadarki veri kullanılır
    if (code === 999) continue;
    if (code === 0) { flush(); rec = [[0, vl.trim()]]; inXd = false; } else if (rec) {
      // bozuk grup saklanıp yeniden yazılırsa okuyucular (LibreDWG, AutoCAD) dosyanın kalanını atar: tanımsız kod alınmaz, sayı olmayan sayı 0 olur
      const kind = code > 0 && code < 1072 ? CODE_KIND[code] : 0;
      if (code === 1001) inXd = true;
      if (kind && (code < 1000 || inXd)) rec.push([code, kind === 1 ? vl : numeric(vl, kind === 3)]); // 1001'siz XDATA da okumayı keser
    }
  }
  flush();
  for (const [h, hex] of acds) if (out.ents[h]?.raw) out.ents[h].sab = hex; // d3c/acis3d: R2013+ 3DSOLID/REGION/BODY SAB verisi
  // uzantı sözlüklerinin nesne ağaçları (yalnız erişilebilir nesneler saklanır)
  for (const info of Object.values(out.ents)) {
    if (!info.xdict) continue;
    const sub = objectSubtree(allObjs, info.xdict);
    if (sub) for (const [h, r] of Object.entries(sub)) out.objs[h] = r;
    else delete info.xdict;
  }
  for (const x of Object.values(out.ext)) for (const q of [...(x.v || []), ...(x.se ? [x.se] : [])]) if (q.xdict) { const sub = objectSubtree(allObjs, q.xdict); if (sub) q.objs = sub; else delete q.xdict; }
  // u2-1-ole: ham varlığın sahip olduğu (360) nesneler — ör. SECTION'ın geometri ayarları; varlıkla birlikte yazılır
  for (const info of Object.values(out.ents)) {
    if (!info.raw) continue;
    const roots = [];
    for (const [c, v] of info.raw) {
      if (c !== 360) continue;
      const h = normH(v);
      const sub = h && objectSubtree(allObjs, h);
      if (!sub) continue;
      roots.push(h);
      for (const [k, r] of Object.entries(sub)) out.objs[k] = r;
    }
    if (roots.length) info.own360 = roots;
  }
  // u2-1-ole: kök sözlük (NOD) girdileri — başka uygulamaların sözlükleri, DATALINK, alt kayıt tanımları (PDF/DWF/DGN, IMAGEDEF)…
  if (nodH && allObjs.has(nodH)) {
    const nod = {};
    const rec0 = allObjs.get(nodH);
    let key = null;
    for (let i = 1; i < rec0.length; i++) {
      const [c, v] = rec0[i];
      if (c === 100) { key = null; continue; }
      if (c === 3) { key = String(v); continue; }
      if ((c === 350 || c === 360) && key != null) {
        const h = normH(v);
        if (h && nodKeep(key) && !nod[key]) {
          const sub = objectSubtree(allObjs, h);
          if (sub && splitRecord(allObjs.get(h)).own === nodH) { nod[key] = h; for (const [k, r] of Object.entries(sub)) out.objs[k] = r; }
        }
        key = null;
      }
    }
    if (Object.keys(nod).length) { out.nod = nod; any = true; }
  }
  out.nat = natFromScan(allObjs, syms, dstyles, nodH);
  out.tblObj = tableObjects(allObjs, out.tbl); // r5/tablo: TABLESTYLE'lar, hücre alan formülleri
  out.x2 = x2.finish(allObjs, out.classes); // u2-10a
  for (const [n, x] of x2ins) if (n.startsWith('*')) x2.insert(n, repBlockHandle(allObjs, x));
  { const kept = new Set([...Object.keys(out.objs), ...Object.keys(out.x2?.objs || {})]);
    for (const x of Object.values(out.ext)) for (const q of [...(x.v || []), x.se]) for (const h in q?.objs) kept.add(h); // köşe / SEQEND sözlüğü (kaybı xdict'te sayılır)
    { const r = allObjs.get(nodH) || []; for (let i = 1; i + 1 < r.length; i++) if (r[i][0] === 3 && /^VOLTCAD/i.test(r[i][1])) for (const h in objectSubtree(allObjs, normH(r[i + 1][1]))) kept.add(h); } // VoltCAD'in kendi verisi: yazıcı yeniden kurar
    const z = scanStyleDicts(allObjs, { nodH, ver: out.acadver, subtree: objectSubtree, kept, classes: out.classes, dec: decodeDxfU, syms, tabs: tabRecs }); if (z.sty) out.nat.sty = z.sty; if (z.lost) out.nat.lostObj = z.lost; }
  out.need = need.finish(out.acadver);
  out.rawT = rawT.finish(); out.rawT.lay = 0; for (const r of allObjs.values()) if (up(r[0][1]) === 'LAYOUT') out.rawT.lay++;
  if (seq.any) out.extSeq = seq;
  if (!any) return { ...out, ents: {}, objs: {} };
  attachProxyMeta(out, classIds, layNames, ltypeOrder(ltNames), cpName); // Ü2.7
  return out;
}

/**
 * Ü2.7: proxy sınıf kayıtları (info.pcls / out.pcls: {91 → CLASS çiftleri}) ve grafik akışının katman/çizgi tipi dizin adları (info.px).
 * Sınıf numarası dosyadaki CLASSES sırasına bağlıdır; yazımda çıktı sırasına yeniden eşlenir.
 */
function attachProxyMeta(out, classIds, layNames, ltNames, cpName) {
  const cls = (o, r) => { const id = isProxyType(up(r?.[0]?.[1])) ? proxyClassId(r) : 0; if (id && classIds[id - 500]) (o.pcls ||= {})[id] = classIds[id - 500]; };
  for (const r of Object.values(out.objs)) cls(out, r);
  for (const info of Object.values(out.ents)) {
    if (!info.raw) continue;
    cls(info, info.raw);
    const g = graphicsBytes(info.t, info.raw);
    if (!g) continue;
    const px = graphicNames(decodeMetafile(g.bytes), layNames, ltNames);
    if (px) info.px = px;
    info.pcp = out.acadver >= 'AC1021' ? 'utf-8' : codepageLabel(cpName);
  }
}

/**
 * Kök nesneden (ör. uzantı sözlüğü) sahiplik ağacı: alt nesne, işaretçisi (350/360) üst nesnede bulunan ve
 * sahibi (330) o üst nesne olan nesnedir. objs: Map | düz nesne (tutamaç → çiftler). Kök yoksa null.
 */
export function objectSubtree(objs, root) {
  const get = (h) => (objs instanceof Map ? objs.get(h) : objs?.[h]);
  const r0 = normH(root);
  if (!r0 || !get(r0)) return null;
  const out = {};
  const q = [r0];
  let count = 0;
  while (q.length && count < MAX_SUBTREE) {
    const h = q.shift();
    if (out[h]) continue;
    const rec = get(h);
    if (!rec) continue;
    out[h] = rec; count++;
    for (let i = 1; i < rec.length; i++) {
      const [c, v] = rec[i];
      if (c !== 350 && c !== 360) continue;
      const ch = normH(v);
      if (!ch || out[ch]) continue;
      const cr = get(ch);
      if (cr && splitRecord(cr).own === h) q.push(ch);
    }
  }
  return out;
}

/** Çalışan işçide: DXF tamponundan geçiş verisi (hata → null, yükleme engellenmez) */
export function dxfPassFromBuffer(buffer) {
  try { const t = readDxfText(buffer); return t ? scanDxfPass(t) : null; } catch { return null; }
}

/**
 * DWG (libredwg-web): 3DSOLID'in ACIS verisi convert() çıktısında yalnız WASM işaretçisidir (e.data); dwg_free'den ÖNCE
 * SAT metni (ACIS sürüm 1, R13–R2010) okunup e.acisSat'a konur. SAB (sürüm 2, R2013+) okunmaz. İşaretçi her durumda silinir.
 */
export function extractDwgAcis(lib, db) {
  const W = lib?.wasmInstance || lib;
  const toStr = typeof W?.UTF8ToString === 'function' ? (p) => W.UTF8ToString(p) : null;
  let n = 0;
  const visit = (list) => {
    for (const e of list || []) {
      if (!e || !ACIS_TYPES.has(e.type) || typeof e.data !== 'number') continue;
      const ptr = e.data; delete e.data;
      if (!toStr || !(ptr > 0) || (e.version != null && e.version !== 1)) continue;
      try { const s = toStr(ptr); if (/^\s*\d+\s+\d+\s+\d+\s+\d+/.test(s)) { e.acisSat = s; n++; } } catch { /* okunamadı */ }
    }
  };
  visit(db?.entities);
  for (const b of db?.tables?.BLOCK_RECORD?.entries || []) visit(b?.entities);
  return n;
}

// ---------------------------------------------------------------- ACIS (SAT) DXF şifrelemesi

/**
 * AutoCAD DXF ACIS satır şifrelemesi: boşluk aynen, diğer karakter c → 159 − c (yalnız yazdırılabilir ASCII).
 * Sonuçtaki '^' DXF dizgi kuralıyla "^ " yazılır (DXF'te ^ denetim karakteri öneki; 'A' → '^' → "^ ").
 */
export function acisEncrypt(s) {
  let o = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 32) { o += ' '; continue; }
    const x = String.fromCharCode(159 - c);
    o += x === '^' ? '^ ' : x;
  }
  return o;
}
/** acisEncrypt'in tersi ("^ " → '^', sonra 159 − c) */
export function acisDecrypt(s) {
  let o = '';
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c === 94 && s.charCodeAt(i + 1) === 32) { i++; c = 94; } else if (c === 32) { o += ' '; continue; }
    o += String.fromCharCode(159 - c);
  }
  return o;
}

/** SAT metni → AcDbModelerGeometry gövdesi (yazdırılamayan karakter varsa null) */
export function satBody(type, sat) {
  const lines = String(sat ?? '').split(/\r\n|\r|\n/);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return null;
  const body = [[0, type], [100, 'AcDbEntity'], [100, 'AcDbModelerGeometry'], [70, '1']];
  for (const L of lines) {
    if (/[^\x20-\x7e]/.test(L)) return null;
    const s = acisEncrypt(L);
    // 255 karakterlik parçalar (1, ardından 3 grupları); "^ " çifti iki parçaya bölünmez
    let k = 0, code = 1;
    do {
      let e = Math.min(s.length, k + 255);
      if (e < s.length && s[e - 1] === '^' && s[e] === ' ') e--;
      body.push([code, s.slice(k, e)]);
      k = e; code = 3;
    } while (k < s.length);
  }
  if (type === '3DSOLID') body.push([100, 'AcDb3dSolid']);
  return body;
}

/** Ham gövdede yazılabilir veri var mı (AcDbEntity işareti; ACIS türlerinde en az bir 1 grubu) */
export function rawHasData(type, body) {
  if (!Array.isArray(body)) return false;
  const ai = body.findIndex((t) => t[0] === 100 && String(t[1]).trim() === 'AcDbEntity');
  if (ai < 0) return false;
  if (!ACIS_TYPES.has(type)) return true;
  const mi = body.findIndex((t) => t[0] === 100 && String(t[1]).trim() === 'AcDbModelerGeometry');
  return mi >= 0 && body.slice(mi).some((t) => t[0] === 1 && String(t[1]).length > 0);
}

// ---------------------------------------------------------------- DWG XDATA (libredwg-web)

/**
 * libredwg-web 0.9.x R2004 ve öncesi dosyalarda uygulama adını UTF-16 olarak okur ('VOLTCAD' → '佖呌…'); ad yazdırılabilir
 * ASCII ise olduğu gibi, değilse ilk sıfır bayta kadar çözülür (dxfcompat.decodeAppName ile aynı kural).
 */
export function decodeAppName(s) {
  s = String(s ?? '');
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  let o = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i), lo = c & 0xff, hi = c >> 8;
    if (!lo) break;
    o += String.fromCharCode(lo);
    if (!hi) break;
    o += String.fromCharCode(hi);
  }
  return o;
}
const APP_RE = /^[A-Za-z0-9_$\-]{1,255}$/;
const hexOf = (v) => {
  if (v == null) return null;
  if (typeof v === 'bigint') return v.toString(16).toUpperCase();
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 ? v.toString(16).toUpperCase() : null;
  if (typeof v === 'object' && 'value' in v) return hexOf(v.value);
  return normH(v);
};
const numStr = (v) => { const x = Number(v); return Number.isFinite(x) ? (Number.isInteger(x) ? x.toFixed(1) : String(+x.toPrecision(15))) : null; };

/**
 * DWG LAYOUT / PLOTSETTINGS nesnesinin VOLTCAD XDATA'sındaki '_pagesetup' JSON'u ('' yoksa; src/dxf/tableprops.js pageXItems).
 * Kayıt VoltCAD'in ama metni okunamıyorsa (R2007+) VoltCAD'in varsayılan kalınlığı kalır.
 */
export function pageXFromLibredwg(xdata) {
  const x = (Array.isArray(xdata) ? xdata : []).find((q) => up(decodeAppName(q?.appName)) === 'VOLTCAD');
  if (!x) return '';
  const v = (Array.isArray(x.value) ? x.value : []).filter((q) => q?.code === 1000).map((q) => String(q.value ?? ''));
  const js = v[0] === '_pagesetup' ? v.slice(1).join('') : '';
  try { if (JSON.parse(js)) return js; } catch { /* okunamadı */ }
  return '{"p":0,"w":0.18}';
}

/** libredwg-web e.xdata ([{appName, value:[{code, value}]}]) → DXF XDATA çiftleri; çözülemeyen uygulama atlanır, VOLTCAD hariç */
export function xdataTagsFromLibredwg(xdata) {
  const out = [];
  for (const x of Array.isArray(xdata) ? xdata : []) {
    const app = decodeAppName(x?.appName);
    if (!APP_RE.test(app) || up(app) === 'VOLTCAD') continue;
    const tags = [[1001, app]];
    let ok = true;
    for (const it of Array.isArray(x?.value) ? x.value : []) {
      const c = it?.code, v = it?.value;
      if (c === 1000 || c === 1003) tags.push([c, String(v ?? '')]);
      else if (c === 1002) tags.push([1002, String(v ?? '').includes('}') ? '}' : '{']);
      else if (c === 1004) {
        const hex = typeof v === 'string' ? v.replace(/\s+/g, '') : (v && typeof v === 'object' ? Array.from(v.length != null ? v : Object.values(v)).map((b) => (b & 255).toString(16).padStart(2, '0')).join('') : '');
        if (!/^[0-9A-Fa-f]*$/.test(hex)) { ok = false; break; }
        tags.push([1004, hex.toUpperCase()]);
      } else if (c === 1005) { const h = hexOf(v); if (!h) { ok = false; break; } tags.push([1005, h]); }
      else if (c >= 1010 && c <= 1013) {
        const p = v || {};
        const xs = numStr(p.x ?? 0), ys = numStr(p.y ?? 0), zs = numStr(p.z ?? 0);
        if (xs == null || ys == null || zs == null) { ok = false; break; }
        tags.push([c, xs], [c + 10, ys], [c + 20, zs]);
      } else if (c >= 1040 && c <= 1042) { const s = numStr(v); if (s == null) { ok = false; break; } tags.push([c, s]); }
      else if (c === 1070 || c === 1071) { const x2 = Number(v); if (!Number.isInteger(x2)) { ok = false; break; } tags.push([c, String(x2)]); }
      else { ok = false; break; }
    }
    if (ok) out.push(...tags);
  }
  return out;
}

/** XDATA çiftleri → libredwg biçimi değerler ([{code, value}]; 1010/1020/1030 noktaları birleştirilir) */
export function tagsToXdataValues(tags) {
  const out = [];
  for (let i = 0; i < (tags || []).length; i++) {
    const [c, v] = tags[i];
    if (c === 1001) continue;
    if (c >= 1010 && c <= 1013) {
      const p = { x: +v || 0, y: 0, z: 0 };
      if (tags[i + 1]?.[0] === c + 10) { p.y = +tags[i + 1][1] || 0; i++; }
      if (tags[i + 1]?.[0] === c + 20) { p.z = +tags[i + 1][1] || 0; i++; }
      out.push({ code: c, value: p });
    } else if (c >= 1040 && c <= 1042) out.push({ code: c, value: +v });
    else if (c === 1070 || c === 1071) out.push({ code: c, value: parseInt(v, 10) || 0 });
    else out.push({ code: c, value: String(v) });
  }
  return out;
}

// ---------------------------------------------------------------- yükleme

const LW_IDX = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
/** DXF 370 (mm×100; −1 ByLayer, −2 ByBlock, −3 varsayılan) → libredwg dizin kuralı (29/30/31 ya da LW tablosu dizini) */
function lwIndex(v) {
  const x = parseInt(v, 10);
  if (x === -1 || !Number.isFinite(x)) return 29;
  if (x === -2) return 30;
  if (x === -3) return 31;
  const i = LW_IDX.indexOf(x);
  return i >= 0 ? i : x > 31 ? x : 29;
}

/** Ham çiftlerden (libredwg-web'in vermediği varlık için) ortak özellikli VoltCAD nesnesi */
export function entityFromRaw(type, handle, body) {
  const e = { type, handle, layer: '0', colorIndex: 256, lineType: '', lineweight: 29, lineTypeScale: 1, isVisible: true };
  const ai = body.findIndex((t) => t[0] === 100 && String(t[1]).trim() === 'AcDbEntity');
  let k = ai < 0 ? 1 : ai + 1;
  for (; k < body.length && body[k][0] !== 100; k++) {
    const [c, v] = body[k];
    if (c === 8) e.layer = decodeU(v);
    else if (c === 62) { const x = parseInt(v, 10); if (Number.isFinite(x)) e.colorIndex = Math.abs(x) <= 256 ? Math.abs(x) : 256; }
    else if (c === 420) { const x = parseInt(v, 10); if (Number.isFinite(x)) { e.color = x & 0xffffff; e.colorIndex = 257; } }
    else if (c === 6) e.lineType = decodeU(v).trim();
    else if (c === 430) e.colorName = decodeU(v);
    else if (c === 440) { const x = parseInt(v, 10) >>> 0; if (x & 0x02000000) { e.transparency = x; e.transparencyType = 3; } else if (x & 0x01000000) { e.transparency = 0; e.transparencyType = 1; } } // plot/layerprops.js ile aynı
    else if (c === 370) e.lineweight = lwIndex(v);
    else if (c === 48) { const x = parseFloat(v); if (x > 0) e.lineTypeScale = x; }
    else if (c === 60) e.isVisible = String(v).trim() !== '1';
  }
  return e;
}

/** Belgedeki varlıklar: tutamaç → {e} (model, paftalar, blok tanımları) */
function handleIndex(doc) {
  const m = new Map();
  const one = (e) => { const h = normH(e?.handle); if (h && !m.has(h)) m.set(h, e); };
  const add = (e) => { one(e); if (Array.isArray(e?.attribs)) for (const a of e.attribs) one(a); };
  for (const it of doc.items.values()) add(it.e);
  for (const L of doc.layouts || []) for (const e of (L._doc ? [...L._doc.items.values()].map((x) => x.e) : L.entities || [])) add(e);
  for (const b of doc.blocks.values()) for (const e of b?.entities || []) add(e);
  return m;
}

/** Geçiş verisi taşıyan tüm nesneler (model + paftalar + bloklar) */
export function passEntities(doc) {
  const out = [], seen = new Set();
  const add = (e) => { if (e?._pass && typeof e._pass === 'object' && !seen.has(e)) { seen.add(e); out.push(e); } };
  for (const it of doc.items.values()) add(it.e);
  for (const L of doc.layouts || []) for (const e of (L._doc ? [...L._doc.items.values()].map((x) => x.e) : L.entities || [])) add(e);
  for (const b of doc.blocks.values()) for (const e of b?.entities || []) add(e);
  return out;
}

/**
 * Yükleme kancası (document.load sonunda): db.pass (DXF) ya da libredwg verisinden (DWG) e._pass kurar;
 * libredwg-web'in okumadığı ham varlıkları belgeye ekler. opts.voltcad(e, tags): ham varlığın VOLTCAD XDATA'sını uygular.
 * İçerik özeti (değişiklik algısı) belgenin 'load' olayında, tüm yükleme kancalarından SONRA alınır.
 */
export function applyPassthrough(db, doc, opts = {}) {
  const rep = { entities: 0, xdata: 0, xdict: 0, raw: 0, created: 0, sat: 0, noData: 0, apps: new Set(), types: {} };
  const pass = db?.pass && typeof db.pass === 'object' && db.pass.ents ? db.pass : null;
  const touched = [];
  const nat = pass?.nat || db?.nat || null; // Ü2.10b
  if (nat) doc._nat = { syms: nat.syms, ds: nat.ds || {}, ml: nat.ml, scales: nat.scales, canno: nat.canno, id: newUid(), ...(nat.sty && { sty: nat.sty }), ...(nat.lostObj && { lostObj: nat.lostObj }), ...(nat.lostEnt && { lostEnt: nat.lostEnt }) };
  else delete doc._nat;
  { const L = nat && (db.layouts || []).filter((l) => l.br && l.br !== normH(pass?.ms) && !doc.layouts.some((d) => d.name === l.name) && !/^model$/i.test(l.name)).map((l) => l.name); if (L?.length) doc._nat.emptyLays = L; } // boş pafta: arayüzde görünmez
  const natCtx = nat && { nat, styles: new Map((db.dimstyles || []).filter((d) => d?.name).map((d) => [up(d.name), d])) };
  doc._acdsSab = null; // Ü2.10b: kaynağın ACDSDATA bölümündeki SAB'ler (R2013+ yaması)
  if (pass) for (const x of Object.values(pass.ents)) if (typeof x?.sab === 'string') (doc._acdsSab ||= new Set()).add(x.sab);
  if (nat?.pdf?.length) doc._pdfDefs = nat.pdf; else delete doc._pdfDefs; // r6: DWG'deki PDF altlığı tanımları
  doc._passNod = null; // u2-1-ole: kök sözlük girdileri (yalnız DXF kaynağı)
  if (pass?.nod && pass.objs) {
    const keys = {}, objs = {}, cls = {};
    for (const [k, h] of Object.entries(pass.nod)) {
      const sub = objectSubtree(pass.objs, h);
      if (!sub) continue;
      keys[k] = normH(h);
      Object.assign(objs, sub);
    }
    for (const r of Object.values(objs)) { const t = up(r?.[0]?.[1]); if (pass.classes?.[t]) cls[t] = pass.classes[t]; }
    const pcls = proxyClassesOf(objs, pass.pcls); // Ü2.7
    if (Object.keys(keys).length) { doc._passNod = { keys, objs, cls, ...(pcls ? { pcls } : {}) }; rep.nod = Object.keys(keys).length; rep.nodKeys = Object.keys(keys); }
  }
  if (pass) {
    const idx = handleIndex(doc);
    const ms = pass.ms || normH((db.blocks || []).find((b) => /^\*model_space$/i.test(b?.name))?.handle);
    const layoutByBr = new Map();
    for (const l of db.layouts || []) { const h = normH(l?.br); if (h && l?.name) layoutByBr.set(h, l); }
    const layoutFor = (own, ps) => {
      const raw = own && layoutByBr.get(own);
      let L = raw ? doc.layouts.find((l) => l.name === raw.name) : null;
      if (!L && raw) { L = { name: raw.name, tab: raw.tab ?? 0, min: raw.min, max: raw.max, entities: [], viewports: [] }; doc.layouts.push(L); doc.layouts.sort((a, b) => a.tab - b.tab); }
      if (!L && ps && !raw) L = doc.layouts[0] || null;
      return L;
    };
    const made = new Map(), lists = new Set(); // ham kayıttan kurulanlar → dosyadaki sıra
    for (const [h, info] of Object.entries(pass.ents)) {
      if (!info || typeof info !== 'object') continue;
      let e = idx.get(h);
      if (!e) {
        const nf = info.rec && nativeFields(info.t, info.rec, doc.blocks); // Ü2.10b: libredwg-web'in vermediği yay uzunluğu / kırıklı yarıçap ölçüsü
        if (!info.raw && !nf) continue;
        e = entityFromRaw(info.t, h, info.raw || info.rec);
        if (nf) Object.assign(e, nf);
        const inBlock = info.blk && !/^\*(model|paper)_space/i.test(info.blk);
        if (inBlock) {
          const b = doc.blocks.get(info.blk);
          if (!b) continue;
          if (!Array.isArray(b.entities)) b.entities = [];
          b.entities.push(e); made.set(e, info); lists.add(b);
        } else if ((!info.own || info.own === ms) && !info.ps && !/^\*paper_space/i.test(info.blk || '')) made.set(doc._insert(e).id, info);
        else { const L = layoutFor(info.own, info.ps); if (!L) continue; L.entities.push(e); made.set(e, info); lists.add(L); }
        try { if (info.vx && opts.voltcad) opts.voltcad(e, info.vx, inBlock); } catch { /* bozuk VOLTCAD XDATA */ }
        rep.created++;
      }
      const p = {};
      if (info.xd?.length) { p.xd = info.xd; for (const g of xdataGroups(info.xd)) rep.apps.add(String(g[0][1])); }
      if (info.xdict && pass.objs) {
        const sub = objectSubtree(pass.objs, info.xdict);
        if (sub) { p.xdict = info.xdict; p.objs = sub; if (e.type === 'INSERT' && repBlockHandle(sub, normH(info.xdict))) p.dynName = e.name; }
      }
      if (info.raw) {
        p.raw = info.raw;
        if (Array.isArray(info.own360) && pass.objs) { // u2-1-ole: varlığın sahip olduğu (360) nesne ağaçları
          const roots = [], objs = {};
          for (const r of info.own360) { const sub = objectSubtree(pass.objs, r); if (sub) { roots.push(normH(r)); Object.assign(objs, sub); } }
          if (roots.length) p.own = { roots, objs };
        }
        if (info.sub?.length) p.sub = info.sub;
        if (!rawHasData(info.t, info.raw)) p.noData = true;
        if (typeof info.sab === 'string') p.sab = info.sab; // d3c/acis3d; yazım: SAT'a çevrilir ya da ACDSDATA'da kalır (Ü2.10b)
        if (typeof e.data === 'number') delete e.data; // libredwg-web WASM işaretçisi (anlamsız)
      }
      const pcls = { ...(info.raw && info.pcls), ...proxyClassesOf(p.objs, pass.pcls), ...proxyClassesOf(p.own?.objs, pass.pcls) }; // Ü2.7
      if (Object.keys(pcls).length) p.pcls = pcls;
      if (info.raw && info.px) p.px = info.px;
      if (info.raw && info.pcp) p.pcp = info.pcp;
      const cls = {};
      const need = [info.t, ...Object.values(p.objs || {}).map((r) => up(r?.[0]?.[1])), ...Object.values(p.own?.objs || {}).map((r) => up(r?.[0]?.[1]))];
      for (const t of need) if (pass.classes?.[t]) cls[t] = pass.classes[t];
      if (Object.keys(cls).length) p.cls = cls;
      if (info.ml && !e._ml) { p.ml = info.ml; const x = mleaderText(info.ml); if (x != null) e.textContent = decodeDxfU(x); } // libredwg-web eski sürümde yazıyı UTF-16 sanıp bozuyor
      if (!p.xd && !p.objs && !p.raw && !p.ml && !info.rec) continue;
      e._pass = p;
      if (info.rec && !attachNative(e, info.rec, natCtx) && !p.xd && !p.objs) { delete e._pass; continue; }
      touched.push(e);
    }
    if (pass.att) {
      const at = (e) => (e?.type === 'ATTDEF' ? pass.att[normH(e.handle)] : null);
      for (const [id, it] of doc.items) { const i = at(it.e); if (i) made.set(id, i); }
      for (const l of [...doc.layouts, ...[...doc.blocks].filter(([n]) => !/^\*(model|paper)_space/i.test(n)).map(([, b]) => b)]) for (const e of l.entities || []) { const i = at(e); if (i) { made.set(e, i); lists.add(l); } }
    }
    if (made.size) {
      const hOf = (e) => normH(e?.handle);
      for (const l of lists) l.entities = placeRaw(l.entities, made, hOf);
      doc.order = placeRaw(doc.order, made, (id) => hOf(doc.items.get(id)?.e));
    }
  } else {
    const natRaw = new Set(addDwgNative(db, doc, nat));
    for (const e of natRaw) touched.push(e);
    // DWG: libredwg-web'in verdiği XDATA ve 3DSOLID SAT metni
    const done = new Set(); // *Model_Space blok kaydı aynı nesneleri yeniden listeler
    const visit = (e) => {
      if (!e || typeof e !== 'object' || done.has(e)) return;
      done.add(e);
      const p = e._pass || {}; // addDwgNative'in ya da proxy okuyucusunun kurduğu ham gövde kalır
      if (Array.isArray(e.xdata) && e.xdata.length) {
        const xd = xdataTagsFromLibredwg(e.xdata);
        if (xd.length && !p.xd) { p.xd = xd; for (const g of xdataGroups(xd)) rep.apps.add(String(g[0][1])); }
      }
      if (ACIS_TYPES.has(e.type) && typeof e.acisSat === 'string') {
        if (satBody(e.type, e.acisSat)) { p.sat = e.acisSat; rep.sat++; }
        delete e.acisSat;
      }
      if (typeof e.data === 'number') delete e.data;
      const nr = NATIVE_TYPES.has(e.type) ? nat?.ents?.[normH(e.handle)] : null; // Ü2.10b (src/dwg/nativeread.js)
      if (natRaw.has(e)) return; // addDwgNative kurdu ve listeye ekledi
      if (Array.isArray(e.attribs)) for (const a of e.attribs) visit(a);
      if (p.xd || p.sat || p.raw || nr) { e._pass = p; if (!nr || attachNative(e, nr.rec, natCtx) || p.xd || p.sat || p.raw) touched.push(e); else delete e._pass; } // p.raw: Ü2.7 DWG proxy'si (src/proxy/dwgproxy.js) ham gövdeyle gelir
    };
    for (const it of doc.items.values()) visit(it.e);
    for (const L of doc.layouts || []) for (const e of L.entities || []) visit(e);
    for (const b of doc.blocks.values()) for (const e of b?.entities || []) visit(e);
  }
  // 2B / 3B POLYLINE köşelerinin kendi verisi (src/dxf/entextra.js): sınıf kayıtları ve içerik özeti
  for (const e of handleIndex(doc).values()) if (e._seq || e.type === 'POLYLINE3D' || e.type === 'POLYLINE2D') for (const v of [...(/^POLYLINE[23]D$/.test(e.type) ? e.vertices || [] : []), e._seq]) {
    const p = v?._pass;
    if (!p) continue;
    if (p.xd) for (const g of xdataGroups(p.xd)) rep.apps.add(String(g[0][1]));
    for (const r of Object.values(p.objs || {})) { const t = up(r?.[0]?.[1]); if (pass?.classes?.[t]) (p.cls ||= {})[t] = pass.classes[t]; }
    touched.push(v);
  }
  restorePdfFrames(touched); // r6: DWG R2000'e çerçeve olarak yazılmış altlık geri kurulur (src/raster/pdfdwg.js)
  adoptPdfUnderlays(doc, touched); // r6: PDF altlıkları yerel nesne olur (src/raster/pdfunder.js)
  for (const e of touched) {
    const p = e._pass;
    if (p.rec && !p.xd && !p.objs) continue; // yalnız yerel kayıt: VoltCAD'in kendi okuduğu nesne
    rep.entities++;
    if (p.xd) rep.xdata++;
    if (p.objs) rep.xdict++;
    if (p.raw || p.sat) { rep.raw++; rep.types[e.type] = (rep.types[e.type] || 0) + 1; }
    if (p.noData && !p.sab) rep.noData++;
  }
  // içerik özeti: tüm yükleme kancaları bittikten sonra ('load' olayı)
  if (touched.length || doc._nat) {
    const seal = () => { for (const e of touched) if (e._pass) { if (doc._nat && Object.keys(e._pass).length) e._pass.nid = doc._nat.id; sealNative(e); if (e._pass.ml) { if (e._ml) delete e._pass.ml; else e._pass.mls = [mleaderSnap(e), e.textContent ?? null]; } if (!Object.keys(e._pass).length) { delete e._pass; continue; } e._pass.sig = contentHash(e); } if (doc._nat) doc._nat.dsRec = dimStyleValues(doc); };
    if (typeof doc.on === 'function') { const off = doc.on((k) => { if (k === 'load') { off(); seal(); } }); }
    else seal();
  }
  rep.apps = [...rep.apps];
  return rep;
}

/** Ü2.10b: DWG'de libredwg-web dönüştürücüsünün hiç vermediği ölçü türleri (yay uzunluğu, kırıklı yarıçap) belgeye eklenir */
function addDwgNative(db, doc, nat) {
  const miss = Object.entries(nat?.ents || {}).filter(([, x]) => x?.common && isNativeDim(x.t));
  const added = [], raws = Object.entries(nat?.ents || {}).filter(([, x]) => x?.common && !isNativeDim(x.t));
  if (!miss.length && !raws.length) return added;
  const idx = handleIndex(doc), made = new Map(); // kapsayıcı (belge / pafta / blok) → {own, items}: listenin sonuna eklenenler
  const note = (c, own, item, h) => { if (!made.has(c)) made.set(c, { own, items: new Map() }); made.get(c).items.set(item, h); };
  for (const [h, x] of [...miss, ...raws]) {
    const old = idx.get(h);
    if (old && x.t === 'TOLERANCE' && old.type === x.t && !old._pass) { old._pass = { raw: x.raw }; added.push(old); continue; } // dönüştürücü yazılamayan bir özet verir
    if (old) { if (x.sab && ACIS_TYPES.has(old.type) && !old.acisSat) { old._pass = { sab: x.sab, noData: true }; added.push(old); } continue; }
    let e;
    if (x.rec) {
      const nf = nativeFields(x.t, x.rec, doc.blocks);
      if (!nf) continue;
      e = { type: x.t, ...x.common, ...nf, handle: h };
    } else { // ağ POLYLINE'ı, TOLERANCE, ACIS: DXF'ten gelmiş gibi ham gövdeyle (Ü2.10b)
      const p = x.raw ? { raw: x.raw } : x.sat && satBody(x.t, x.sat) ? { sat: x.sat } : { noData: true };
      if (x.sub) p.sub = x.sub;
      if (x.sab) p.sab = x.sab;
      e = entityFromRaw(x.t, h, x.raw || [[0, x.t]]);
      Object.assign(e, x.common, { handle: h, _pass: p });
    }
    const own = nat.syms?.[x.own], br = own?.[0] === 'BLOCK_RECORD' ? own[1] : null;
    if (x.mode === 2 || /^\*model_space$/i.test(br || '')) { note(doc, '', doc._insert(e).id, h); if (e._pass) added.push(e); continue; }
    const L = (db.layouts || []).find((l) => normH(l?.br) === x.own), dl = L && doc.layouts.find((l) => l.name === L.name);
    if (dl || x.mode === 1) { const t = dl || doc.layouts[0]; if (t) { t.entities.push(e); note(t, x.own, e, h); if (e._pass) added.push(e); } continue; }
    const b = br && doc.blocks.get(br);
    if (b) { (b.entities ||= []).push(e); note(b, x.own, e, h); if (e._pass) added.push(e); }
  }
  // çizim sırası: her nesne dosyadaki yerine, listede bulunan önceki varlığın ardına (öncesinde hepsi en üste çıkıyordu)
  for (const [c, { own, items }] of made) {
    const seq = nat.order?.[own];
    if (!seq?.length) continue;
    const list = c === doc ? doc.order : c.entities, hOf = c === doc ? (id) => normH(doc.items.get(id)?.e?.handle) : (e) => normH(e?.handle);
    const have = new Set(list.map(hOf)), info = new Map();
    let prev = null;
    seq.forEach((q, n) => { info.set(q, { n, prev }); if (have.has(q)) prev = q; });
    const at = new Map([...items].filter(([, h]) => info.has(h)).map(([it, h]) => [it, info.get(h)]));
    if (c === doc) doc.order = placeRaw(list, at, hOf); else c.entities = placeRaw(list, at, hOf);
  }
  return added;
}

/** u2-10a: taşınan / döndürülen dinamik blok örneğinin temsil verisi (AcDbBlockRepresentation) blok adı değişmedikçe geçerlidir */
export const dynInsertKept = (e) => !!(e?.type === 'INSERT' && !e._xf && e._pass?.dynName && e._pass.dynName === e.name);

/** Yükleme sonrası değişmedi mi (özet yoksa: değişmiş sayılır — güvenli taraf) */
export const passUnmodified = (e) => !!(e?._pass?.sig && contentHash(e) === e._pass.sig);

// ---------------------------------------------------------------- yazma (dxf2004.js eklenti arayüzü)

const states = new WeakMap();
function stateOf(w) {
  let s = states.get(w);
  if (!s) {
    s = { busy: new Set(), apps: new Map(), classes: new Map(), pcls: new Map(), prox: [], x2Late: [], pending: [], own: [], nodMap: null, anonN: 0, docH: null,
      stats: { entities: 0, raw: 0, xdata: 0, xdict: 0, wrapped: 0, skipped: 0, objects: 0, oleMoved: 0, nod: 0, skippedTypes: {} } };
    states.set(w, s);
  }
  return s;
}
/** Son yazımın istatistikleri (rapor için) */
export let lastWriteStats = null;

/** Belgedeki tüm tutamaçlar (bir yazım boyunca bir kez) */
function docHandleSet(w, st) {
  if (st.docH) return st.docH;
  st.docH = new Set();
  const one = (h) => { const n = normH(h); if (n) st.docH.add(n); };
  const add = (e) => { one(e?.handle); if (Array.isArray(e?.attribs)) for (const a of e.attribs) one(a?.handle); };
  const doc = w.doc;
  for (const it of doc.items.values()) add(it.e);
  for (const L of doc.layouts || []) for (const e of (L._doc ? [...L._doc.items.values()].map((x) => x.e) : L.entities || [])) add(e);
  for (const [n, b] of doc.blocks) if (!/^\*(model|paper)_space/i.test(n)) for (const e of b?.entities || []) add(e); // uzay bloklarının listesi yükleme anınındır (silineni içerir)
  return st.docH;
}

/** Nesne ağacındaki her tutamaca yazılacak tutamaç (özgün korunur, çakışırsa yeni); işaretçiler written() ile çözülür */
/** Ü2.7: R2000 DWG yazıcıları ACAD_PROXY_OBJECT'i yazamaz (yerleşik atlar, LibreDWG bozuk kayıt üretir): nesne ve sözlük girdisi hiç verilmez */
const dropObj = (w, rec) => !!w.opts?.proxyBlock && up(rec?.[0]?.[1]) === 'ACAD_PROXY_OBJECT';
function planTree(objs, w, map = new Map()) {
  for (const h of Object.keys(objs || {})) {
    if (map.has(h) || dropObj(w, objs[h])) continue;
    const n = w.handles?.keep?.(h) || w.H();
    map.set(h, n);
    w.handles?.note?.(h, n);
  }
  return map;
}
/** u2-1-ole: kök sözlük girdilerinin tutamaçları yazımın başında ayrılır (ham varlıkların 340/360 işaretçileri onlara çözülür) */
function planNod(w, st) {
  if (st.nodMap) return st.nodMap;
  st.nodMap = new Map();
  const nod = w.doc?._passNod;
  if (nod?.objs && passOptions.enabled) planTree(nod.objs, w, st.nodMap);
  return st.nodMap;
}

/** r6: kök sözlük ağacındaki özgün nesnenin bu yazımdaki tutamacı (ham varlıkların işaretçileriyle aynı); yoksa null */
pdfLink.nod = (w, h) => (w.doc?._passNod && passOptions.enabled ? planNod(w, stateOf(w)).get(h) || null : null);

/** Varlık düzeyi işaretçi: yazılmış nesnenin tutamacı, ya da korunacak (belgede var, şablonla çakışmayan) tutamaç */
function resolveEntityPtr(v, w, st) {
  if (st.foreign) return null;
  planNod(w, st);
  const h = normH(v);
  if (!h) return null;
  const sy = symbolHandle(h, w); // Ü2.10b: kaynağın tablo kaydı (stil, blok, çizgi tipi …) yazılan aynı adlı kayda bağlanır
  const hp = w.handles, x2 = w.doc?._x2;
  if (sy !== undefined) { const wr = hp?.written?.(h); return x2?.lh?.[h] || x2?.bh?.[h] ? wr || sy : sy || wr || null; } // u2-10a: katman / blok adı değiştiyse yazıcının bildirdiği tutamaç (x2Note)
  if (st.final && hp?.unwritten?.(h)) return null; // varlıklar yazıldı: bu nesne dosyada yok
  const wr = hp?.written?.(h);
  if (wr) return wr;
  if (docHandleSet(w, st).has(h) && !hp?.isTemplate?.(h)) return h;
  return null;
}

/** src/dxf/nativerec.js yazıcısı için: kaynak tutamaç → yazılan tutamaç ya da null */
export const resolvePtr = (v, w) => resolveEntityPtr(v, w, stateOf(w));

const enc = (w, v) => (w.enc ? w.enc(v) : String(v ?? ''));

/** XDATA çıktısı: uygulama başına; çözülemeyen 1005 tutamacı olan uygulama atlanır (geçersiz başvuru yazılmaz) */
function xdataOut(xd, e, w, st, modified) {
  const out = [];
  for (const g of xdataGroups(xd)) {
    const app = String(g[0][1]).trim();
    if (!app || up(app) === 'VOLTCAD') continue;
    if (((modified && !w.dimKept?.has(e)) || w.dstyled?.has(e)) && up(app) === 'ACAD' && DIM_TYPES.has(e.type)) continue; // (yerel ölçü DSTYLE'ı kendisi yazar) DSTYLE geçersiz kılmaları yeni ölçü stilini ezmesin
    const pairs = [[1001, enc(w, app)]];
    let ok = true;
    for (let i = 1; i < g.length; i++) {
      const [c, v] = g[i];
      if (c === 1005) {
        const r = resolveEntityPtr(v, w, st);
        if (r) { pairs.push([1005, r]); continue; }
        // Ü2.10b: ölçü geçersiz kılmasında 0 = varsayılan ok; çözülemeyen blok yalnız kendi değişkenini düşürür
        if (up(app) === 'ACAD' && DIM_TYPES.has(e.type) && pairs[pairs.length - 1][0] === 1070) { if (!normH(v)) pairs.push([1005, '0']); else pairs.pop(); continue; }
        ok = false; break;
      }
      else pairs.push([c, enc(w, v)]);
    }
    if (!ok) continue;
    out.push(...pairs);
    st.apps.set(up(app), app);
  }
  return out;
}

/** Yazılacak ham gövde. Ü2.10b: verisi yalnız SAB olan ACIS varlığı (R2013+) SAT 400'e çevrilir (src/acis/sabsat.js); çevrilemezse null */
export function rawBodyOf(e, w = null) {
  const p = e?._pass;
  if (!p) return null;
  if (w?.acdsSrc && p.sab && p.raw && w.acdsSrc.has(p.sab)) return p.raw; // R2013+ kaynağa yama: gövde özgün, veri ACDSDATA'da kalır
  if (p.raw && !p.noData) return rawHasData(e.type, p.raw) ? p.raw : null;
  if (p.sat) return satBody(e.type, p.sat);
  if (typeof p.sab === 'string' && ACIS_TYPES.has(e.type) && /^(3DSOLID|REGION|BODY)$/.test(e.type)) { const s = satFromSabHex(p.sab); return s ? satBody(e.type, s) : null; }
  return p.raw && rawHasData(e.type, p.raw) ? p.raw : null;
}

const hasLayer = (w, n) => { const k = nameKey(n); if (!w.layKeys) w.layKeys = new Set([...(w.doc?.layers?.keys?.() || [])].map(nameKey)); return w.layKeys.has(k); };
/** Ham varlık gövdesini yaz (ortak özellikler w.common ile güncel değerlerden; geri kalanı aynen). over: dönüştürülmüş gövde */
function writeRaw(e, owner, w, st, over = null, sub = null) {
  const p = e._pass;
  // sahip olunan nesnelerin tutamaçları (ownMap): written() aynı nesnenin başka kopyasını gösterebilir
  let inProxy = false, ownMap = p.innerMap;
  const src = over || rawBodyOf(e, w);
  const ds = !!src && src === p.raw && !!w.acdsSrc?.has(p.sab);
  const body = src && recodeBody(e.type, src, 'AC1018'); // Ü2.7: R2010+ grup kodları (yama freshPairs'te kaynağın sürümüne geri çevirir)
  if (!body || (!ds && !rawHasData(e.type, body))) return false;
  const ai = body.findIndex((t) => t[0] === 100 && String(t[1]).trim() === 'AcDbEntity');
  let ae = ai + 1; while (ae < body.length && body[ae][0] !== 100) ae++;
  const a = w.out.a, start = a.length;
  w.common(e.type, e, owner, null);
  let wh = null;
  for (let k = start + 1; k < a.length && a[k][0] !== 0; k++) if (a[k][0] === 5) { if (p.innerH) a[k][1] = p.innerH; wh = a[k][1]; break; }
  if (ds && wh) (w.acds ||= []).push({ h: wh, sab: p.sab });
  const put = (c, v) => {
    if (isPointerCode(c)) { const r = ownMap?.get(normH(v)) || resolveEntityPtr(v, w, st); if (r) a.push([c, r]); else if (inProxy) a.push([c, '0']); return; } // malzeme, çizim stili… çözülemezse atlanır; proxy verisinde başvuru sırası korunur (0)
    if (c === 100) inProxy = isProxyType(e.type) && /^AcDbProxy/i.test(String(v).trim());
    if (inProxy && c === 91) { a.push(proxyClassPair(v, p.pcls, w, st)); return; } // Ü2.7
    a.push([c, enc(w, v)]);
  };
  // u2-1-ole: varlığın sahip olduğu (360) nesneler: tutamaçlar gövdeden önce ayrılır, nesneler OBJECTS'e sonlandırıcıda yazılır
  if (!p.innerH && p.own?.objs && p.own.roots?.length) st.own.push({ objs: p.own.objs, roots: p.own.roots, map: (ownMap = planTree(p.own.objs, w)), owner: wh || owner, cls: p.cls, pcls: p.pcls });
  for (let k = ai + 1; k < ae; k++) if (!COMMON_CODES.has(body[k][0])) put(body[k][0], body[k][1]);
  for (let k = ae; k < body.length; k++) put(body[k][0], body[k][1]);
  // alt varlıklar (VERTEX / ATTRIB / SEQEND)
  const ownL = p.sub && nameKey(p.raw?.find((t) => t[0] === 8)?.[1] ?? e.layer); // katmanı değişen / yeniden adlandırılan ağın köşeleri onu izler
  for (const s of sub || p.sub || []) {
    const r = splitRecord(s);
    const sh = w.handles?.keep?.(r.handle) || w.H();
    if (r.handle) w.handles?.note?.(r.handle, sh);
    a.push([0, enc(w, up(r.type))], [5, sh], [330, wh || owner]);
    const noLayer = !r.body.some((x) => x[0] === 8); // DWG'den kurulan VERTEX / SEQEND: katman (8) her varlıkta zorunludur
    for (let k = 1; k < r.body.length; k++) {
      const [c, v] = r.body[k]; put(c, c === 8 && (nameKey(v) === ownL || !hasLayer(w, v)) ? e.layer || '0' : v);
      if (noLayer && c === 100 && String(v).trim() === 'AcDbEntity') put(8, e.layer || '0');
    }

  }
  for (const [t, c] of Object.entries(p.cls || {})) if (t === e.type) st.classes.set(t, c);
  if (e.type === 'LIGHT' && !st.classes.has('LIGHT')) st.classes.set('LIGHT', LIGHT_CLASS);
  return true;
}

/** Benzerlik dönüşümü → INSERT parametreleri (dxfcompat.matrixToInsert ile aynı) */
function matrixToInsert(m) {
  const sx = Math.hypot(m[0], m[1]) || 1, det = m[0] * m[3] - m[1] * m[2];
  return { insertionPoint: { x: m[4], y: m[5], z: 0 }, rotation: Math.atan2(m[1], m[0]), xScale: sx, yScale: det / sx, zScale: sx };
}
function anonName(w, st) {
  let max = 0;
  for (const k of w.doc.blocks.keys()) { const m = /^\*U(\d+)$/i.exec(k); if (m) max = Math.max(max, +m[1]); }
  let name;
  do name = `*U${max + 100000 + ++st.anonN}`; while (w.doc.blocks.has(name));
  return name;
}

/** Taşınmış/döndürülmüş ham varlık: anonim blok + INSERT (ACIS verisi dönüştürülemez, AutoCAD bloğu dönüştürür) */
function writeWrapped(e, owner, w, st) {
  const p = e._pass;
  const inner = { ...e };
  delete inner._xf; delete inner.uid;
  inner._pass = { ...p };
  delete inner._pass.objs; delete inner._pass.xdict; // blok sonlandırıcıdan sonra yazılır: nesne ağacı eklenemez
  // blok içeriği sonlandırıcılardan SONRA yazılır: APPID / CLASS kayıtları şimdiden ayrılır
  for (const g of xdataGroups(p.xd)) { const app = String(g[0][1]).trim(); if (app && up(app) !== 'VOLTCAD') st.apps.set(up(app), app); }
  for (const [t, c] of Object.entries(p.cls || {})) if (t === e.type) st.classes.set(t, c);
  if (e.type === 'LIGHT' && !st.classes.has('LIGHT')) st.classes.set('LIGHT', LIGHT_CLASS);
  reserveProxyClasses(p.pcls, st);
  // aynı nedenle sahip olunan (360) nesneler: varlığın bloktaki tutamacı şimdiden ayrılır, yoksa nesneler yazılmaz ve 360 boşa düşerdi
  if (p.own?.objs && p.own.roots?.length) {
    const h = inner._pass.innerH = w.H(), map = inner._pass.innerMap = planTree(p.own.objs, w); // map: gövde geç yazılır, written() o sırada başka kopyayı gösterebilir
    st.own.push({ objs: p.own.objs, roots: p.own.roots, map, owner: h, cls: p.cls, pcls: p.pcls });
  }
  writeBlockRef(e, owner, w, st, [inner], e._xf);
  st.stats.wrapped++;
  return true;
}
/** Anonim blok + INSERT (m: benzerlik matrisi) */
function writeBlockRef(e, owner, w, st, ents, m) {
  const name = anonName(w, st);
  w.addBlock(name, ents);
  const ins = matrixToInsert(m);
  const o = w.out, R2D = 180 / Math.PI;
  w.common('INSERT', e, owner, 'AcDbBlockReference');
  o.s(2, name); o.pt(10, ins.insertionPoint);
  if (Math.abs(ins.xScale - 1) > 1e-12) o.f(41, ins.xScale);
  if (Math.abs(ins.yScale - 1) > 1e-12) o.f(42, ins.yScale);
  if (Math.abs(ins.zScale - 1) > 1e-12) o.f(43, ins.zScale);
  if (Math.abs(ins.rotation) > 1e-12) o.f(50, ins.rotation * R2D);
}

/**
 * registerDxfWriter: geçiş verili nesne. Bilinen türde çekirdek/diğer yazıcılar yazar (iç içe çağrı), ardından
 * yabancı XDATA nesnenin kendi kodlarının sonuna, uzantı sözlüğü (değişmediyse) tutamaçtan hemen sonra eklenir.
 * Ham türde gövde aynen yazılır.
 */
/** XDATA'dan bir uygulamanın grubunu çıkarır */
function dropApp(xd, app) { let on = true; return (xd || []).filter(([c, v]) => { if (c === 1001) on = up(v) !== app; return on; }); }
/** Başka belgeden yapıştırılan nesne: _pass'teki tutamaçlar o belgenindir, bu belgede başka nesneyi gösterir → hiçbiri çözülmez */
export const isForeignPass = (e, doc) => !!(e?._pass?.nid && e._pass.nid !== doc?._nat?.id);
/** Uzantı sözlüğü, bir girdisi ve alt ağacı çıkarılarak; geriye boş sözlük kalırsa null */
function withoutEntry(p, key) {
  const objs = { ...p.objs }, rh = normH(p.xdict), root = objs[rh]; if (!root) return p;
  const i = root.findIndex((q) => q[0] === 3 && up(q[1]) === key); if (i < 0) return p;
  for (const h of Object.keys(objectSubtree(objs, root[i + 1]?.[1]) || {})) delete objs[h];
  objs[rh] = root.filter((_, k) => k !== i && k !== i + 1);
  return Object.keys(objs).length > 1 ? { ...p, objs } : null;
}
/** Ü2.10b: konumu eskiyen açıklamalı bağlam verisi olmadan */
const withoutContexts = (p) => withoutEntry(p, 'ACDBCONTEXTDATAMANAGER');
/** u2-10a: DWG R2000 yazıcıları dinamik blok nesnelerini bilmez: INSERT'in temsil verisi çıkarılır, sözlüğün kalanı yazılır */
const withoutRep = (p) => withoutEntry(p, 'ACDBBLOCKREPRESENTATION');
/** Yazım DWG R2000 hattı için mi (src/dwg/pipeline.js DWG_DXF_OPTS) — tek ölçüt opts.dwg'dir */
export const dwgTarget = (opts) => !!opts?.dwg;

const LIGHT_CLASS = [[0, 'CLASS'], [1, 'LIGHT'], [2, 'AcDbLight'], [3, 'SCENEOE'], [90, '1025'], [280, '0'], [281, '1']]; // DWG'den gelen ışıkta CLASS kaydı taşınmaz
const ML_CLASS = [[0, 'CLASS'], [1, 'MULTILEADER'], [2, 'AcDbMLeader'], [3, 'ACDB_MLEADER_CLASS'], [90, '1025'], [280, '0'], [281, '1']];
/** Dosya uyumu: dosyadan okunan MULTILEADER kendi kaydıyla yazılabilir mi (değilse null → LEADER + MTEXT) */
function mleaderKept(e, doc) {
  const p = e?._pass;
  if (!p?.ml || !p.mls || e._ml || isForeignPass(e, doc) || mleaderSnap(e) !== p.mls[0]) return null;
  return { m: e._xf || null, text: (e.textContent ?? null) !== p.mls[1] ? String(e.textContent ?? '') : null };
}
export function mleaderBodyOf(e, doc, ver2004 = false) {
  const k = mleaderKept(e, doc);
  return k && mleaderBody(e._pass.ml, k.m, { text: k.text, ver2004 });
}
const mleaderOf = (e, w) => (dwgTarget(w.opts) || !(w.opts?.mleaderNative ?? passOptions.mleader()) ? null : mleaderBodyOf(e, w.doc, !w.srcPtr));

export function writePassEntity(e, owner, w) {
  if (!e?._pass || typeof e._pass !== 'object' || !passOptions.enabled) return false;
  const st = stateOf(w), was = st.foreign;
  st.foreign = isForeignPass(e, w.doc);
  try { return writePass(e, owner, w, st); } finally { st.foreign = was; }
}
function writePass(e, owner, w, st) {
  const p = e._pass;
  if (st.busy.has(e)) return false;
  const isRaw = !!(p.raw || p.sat || p.sab || p.noData);
  const arr = w.out.a, start = arr.length;
  if (p.vis && !proxyEntities(e)?.length) { st.stats.skipped++; st.stats.skippedTypes[e.type] = (st.stats.skippedTypes[e.type] || 0) + 1; return true; } // Ü2.7: R2004/R2007 DWG proxy'si, grafiksiz
  if (isRaw && !p.vis && !rawBodyOf(e, w)) { st.stats.skipped++; st.stats.skippedTypes[e.type] = (st.stats.skippedTypes[e.type] || 0) + 1; return true; }
  let ml = null, asBlock = false; // yabancı XDATA ve uzantı sözlüğü aşağıda INSERT'e eklenir
  if (p.raw && (p.vis || w.opts?.proxyBlock) && customInfo(e)) { // Ü2.7: DWG R2000 — özel nesne yerine grafiği (grafik yoksa ham kayıt: yazıcı atlar, rapora geçer)
    const list = proxyEntities(e, w.doc?.textStyles || null);
    if (list?.length) { writeBlockRef(e, owner, w, st, list.map((x) => structuredClone(x)), e._xf || [1, 0, 0, 1, 0, 0]); st.stats.proxyBlocks = (st.stats.proxyBlocks || 0) + 1; asBlock = true; }
  }
  // u2-1-ole: taşınan OLE2FRAME bloğa sarılmaz: 10/11 ve ikili başlıktaki köşeler dönüştürülür (AutoCAD'de doğrudan OLE kalır)
  const moved = !asBlock && isRaw && e._xf && p.raw && OLE_TYPES.has(e.type) ? transformRawOle(p.raw, e._xf) : null;
  const rm = !asBlock && !moved && e._xf && p.raw && !p.vis ? moveRaw(e.type, p.raw, p.sub, e._xf) : null; // dosya uyumu: TOLERANCE, ağ, ışık…
  const wrapped = !asBlock && isRaw && e._xf && !moved && !rm;
  if (wrapped) writeWrapped(e, owner, w, st);
  else if (!asBlock && !isRaw && p.ml && (ml = mleaderOf(e, w))) {
    if (!writeRaw(e, owner, w, st, ml)) return false;
    (w.dimKept ||= new WeakSet()).add(e); st.classes.set('MULTILEADER', p.cls?.MULTILEADER || ML_CLASS); st.stats.raw++;
    if (!w.inBlockDef) (w.tail ||= new WeakSet()).add(arr[start]);
  } else if (!asBlock) {
    st.busy.add(e);
    try { w.writeEnt(e, owner); } finally { st.busy.delete(e); }
    if (w.out.a !== arr) return true;
    if (isRaw) {
      arr.length = start; // çekirdek ham türü yazamaz; gözlemciler (ör. gruplar) konumu yine kaydetti
      if (!writeRaw(e, owner, w, st, moved || rm?.raw, rm?.sub)) { st.stats.skipped++; st.stats.skippedTypes[e.type] = (st.stats.skippedTypes[e.type] || 0) + 1; return true; }
      st.stats.raw++;
      if (moved) st.stats.oleMoved++;
      if (rm) (w.dimKept ||= new WeakSet()).add(e);
      // libredwg-web ENTITIES'te tanımadığı (özel sınıflı / bilinmeyen) varlıkta okumayı keser: sonraki varlıklar kaybolur.
      // Ham kayıtlar (alt varlıklarıyla) dxf2004.js'te ENTITIES sonuna taşınır (bloklarda okuma kesilmez — taşınmaz).
      if (!w.inBlockDef) { const tl = (w.tail ||= new WeakSet()); for (let k = start; k < arr.length; k++) if (arr[k][0] === 0) tl.add(arr[k]); }
    }
  }
  if (arr.length <= start || arr[start][0] !== 0) return true;
  let j = start + 1; while (j < arr.length && arr[j][0] !== 0) j++;
  let hi = -1;
  for (let k = start + 1; k < j; k++) if (arr[k][0] === 5) { hi = k; break; }
  const wh = hi >= 0 ? arr[hi][1] : null;
  if (wh && e.handle != null) w.handles?.note?.(e.handle, wh);
  st.stats.entities++;
  const modified = !passUnmodified(e);
  const xdSrc = w.dimXd?.get(e) || p.xd; // Ü2.10b: ölçeklenen ölçünün DIMSCALE geçersiz kılması
  const xdUse = annoRemoved(e) ? dropApp(xdSrc, 'ACADANNOTATIVE') : xdSrc;
  if (xdUse?.length && !wrapped) {
    const xd = xdataOut(xdUse, e, w, st, modified);
    if (xd.length) { arr.splice(j, 0, ...xd); st.stats.xdata++; }
  }
  const dyn = modified && !st.foreign && dynInsertKept(e); // u2-10a: taşınan dinamik örneğin sözlüğü (temsil verisi) kalır
  // Ü2.10b: değişen açıklamalı nesnenin bağlam verisi (ölçek listesi, ölçek başına konum) güncellenerek yazılır
  const ctx = modified && !wrapped && !st.foreign && p.objs && p.xdict ? rebuildContexts(e, w.doc, { scaleH: (n) => scaleHandles(w).get(up(n)) || null, newH: () => w.H() }) : undefined;
  if (ctx === null) { (w.annoDrop ||= new Set()).add(normH(p.xdict)); if (e._anno || p.ctx?.na || p.ctx?.ins || !annoKind(e)) st.stats.annoLost = (st.stats.annoLost || 0) + 1; }
  const keep = !modified ? p : ctx ? { ...p, objs: dyn ? { ...ctx.objs, [normH(p.xdict)]: p.objs[normH(p.xdict)] } : ctx.objs } : dyn ? (ctx === null ? withoutContexts(p) : p) : null;
  if (p.objs && p.xdict && !wrapped && !st.foreign && keep && hi >= 0) {
    let has = false;
    for (let k = start + 1; k < j; k++) if (arr[k][0] === 102 && String(arr[k][1]) === '{ACAD_XDICTIONARY') has = true;
    const pw = p.dynName && dwgTarget(w.opts) ? withoutRep(keep) : keep;
    if (!has && pw) {
      const root = w.handles?.keep?.(p.xdict) || w.H();
      arr.splice(hi + 1, 0, [102, '{ACAD_XDICTIONARY'], [360, root], [102, '}']);
      st.pending.push({ e, p: pw, root, owner: wh, map: ctx?.map });
      st.stats.xdict++;
    }
  }
  return true;
}

/**
 * Yazılan ATTRIB kaydına (w.out.a[start…]) kendi yabancı XDATA'sı ve uzantı sözlüğü. Sözlük, varlıklardaki gibi yalnız değişmeyen özgünle yazılır.
 * Kaynak yamasında özgünün verisi kaynaktan taşınır (patchwriter.js alt kayıt eşlemesi) — burada yazılmaz.
 */
export function writePassAttrib(a, start, w) {
  const p = a?._pass, arr = w.out.a;
  if (!p || typeof p !== 'object' || !passOptions.enabled) return;
  if (w.srcPtr && p.sig) { w.attrSrc = true; return; }
  const st = stateOf(w), was = st.foreign;
  st.foreign = isForeignPass(a, w.doc);
  try {
    let hi = -1; for (let k = start + 1; k < arr.length; k++) if (arr[k][0] === 5) { hi = k; break; }
    if (p.xd?.length) { const xd = xdataOut(p.xd, a, w, st, false); if (xd.length) { arr.push(...xd); st.stats.xdata++; } }
    if (hi < 0) return;
    if (a.handle != null) w.handles?.note?.(a.handle, arr[hi][1]);
    if (!p.objs || !p.xdict || st.foreign || !passUnmodified(a)) return;
    const root = w.handles?.keep?.(p.xdict) || w.H();
    st.pending.push({ e: a, p, root, owner: arr[hi][1] });
    arr.splice(hi + 1, 0, [102, '{ACAD_XDICTIONARY'], [360, root], [102, '}']);
    st.stats.xdict++;
  } finally { st.foreign = was; }
}

/** Nesne kaydını yeniden eşlenmiş tutamaçlarla yaz */
function emitObject(rec, newH, ownerH, map, w, st, out) {
  const r = splitRecord(rec);
  out.push([0, enc(w, up(r.type))], [5, newH]);
  const res = (v) => { const h = normH(v); if (!h) return null; return map.get(h) || resolveEntityPtr(h, w, st); };
  // tepki listesi (reactors): sahip ve çözülebilen diğerleri
  const reac = [];
  let inR = false;
  for (let i = 1; i < rec.length; i++) {
    const [c, v] = rec[i];
    if (c === 100) break;
    if (c === 102) { const s = String(v).trim(); if (s === '{ACAD_REACTORS') { inR = true; continue; } if (s === '}') { inR = false; continue; } }
    if (inR && c === 330) { const x = res(v); if (x && !reac.includes(x)) reac.push(x); }
  }
  if (ownerH && !reac.includes(ownerH) && rec.some((t) => t[0] === 102 && String(t[1]).trim() === '{ACAD_REACTORS')) reac.unshift(ownerH);
  if (reac.length) out.push([102, '{ACAD_REACTORS'], ...reac.map((x) => [330, x]), [102, '}']);
  if (r.xdict) { const x = map.get(r.xdict); if (x) out.push([102, '{ACAD_XDICTIONARY'], [360, x], [102, '}']); }
  out.push([330, ownerH || '0']);
  const prox = isProxyType(up(r.type));
  const b = prox ? recodeBody(up(r.type), r.body, 'AC1018') : r.body;
  let inP = false;
  for (let k = 1; k < b.length; k++) {
    const [c, v] = b[k];
    if (prox && c === 100) inP = /^AcDbProxy/i.test(String(v).trim());
    if (inP && c === 91) { out.push(proxyClassPair(v, st.pclsAll, w, st)); continue; } // Ü2.7
    if (isPointerCode(c)) {
      const x = res(v);
      if (x) { out.push([c, x]); continue; }
      // sözlük girdisi (3 ad + 350/360): çözülemeyen girdi tümüyle atlanır; diğer işaretçi boş tutamaç (0) olur
      if ((c === 350 || c === 360) && out.length && out[out.length - 1][0] === 3) { out.pop(); continue; }
      const pair = [c, '0'];
      if (w.doc?._x2?.objs?.[normH(v)]) { // tablo sözlüğünün nesnesi: tutamacı x2Full'da belli olur; yamada kaynaktaki kayıttır (srcPtr: geçici → kaynak tutamaç)
        st.x2Late.push([pair, normH(v)]);
        if (w.srcPtr) { pair[1] = w.H(); w.srcPtr.set(pair[1], normH(v)); }
      }
      out.push(pair);
      continue;
    }
    out.push([c, enc(w, v)]);
  }
  for (const g of xdataGroups(r.xdata)) {
    const app = String(g[0][1]).trim();
    if (!app || up(app) === 'VOLTCAD') continue;
    out.push([1001, enc(w, app)], ...g.slice(1).map(([c, v]) => [c, c === 1005 ? (res(v) || enc(w, v)) : enc(w, v)]));
    st.apps.set(up(app), app);
  }
}

/** Nesne ağacını (kökten BFS) yeniden eşlenmiş tutamaçlarla yaz; ownerOf(kök) → kökün yazılan sahibi */
function emitTree(objs, roots, map, ownerOf, cls, w, st, out) {
  const order = [];
  const q = roots.map(normH).filter(Boolean);
  const seen = new Set();
  while (q.length) {
    const h = q.shift();
    if (seen.has(h) || !objs[h] || dropObj(w, objs[h])) continue;
    seen.add(h); order.push(h);
    for (const [c, v] of objs[h]) if (c === 350 || c === 360) { const ch = normH(v); if (ch && objs[ch] && !seen.has(ch)) q.push(ch); }
  }
  const rootSet = new Set(roots.map(normH));
  for (const h of order) if (!map.has(h)) map.set(h, w.handles?.keep?.(h) || w.H());
  const first = map.get(normH(roots[0]));
  for (const h of order) {
    const rec = objs[h];
    const own = splitRecord(rec).own;
    const ownerH = rootSet.has(h) ? ownerOf(h) : (map.get(own) || resolveEntityPtr(own, w, st) || first);
    emitObject(rec, map.get(h), ownerH, map, w, st, out);
    const t = up(rec[0][1]);
    if (cls?.[t]) st.classes.set(t, cls[t]);
    st.stats.objects++;
  }
}

/** OBJECTS bölümünün sonuna ekle */
function appendObjects(w, list) {
  if (!list.length) return;
  const { P } = w;
  const os = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
  if (os < 0) return;
  const oe = w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', os);
  if (oe >= 0) { const tail = P.splice(oe); for (const x of list) P.push(x); for (const x of tail) P.push(x); }
}

/** APPID kayıtları (yazılmamış olanlar) */
function addApps(w, st) {
  if (!st.apps.size) return;
  const { P } = w;
  const t = w.tableRange('APPID');
  const have = new Set();
  for (let i = t.s; i < t.e; i++) if (P[i][0] === 2) have.add(up(P[i][1]));
  const recs = [];
  for (const [k, name] of st.apps) {
    if (have.has(k)) continue;
    recs.push([[0, 'APPID'], [5, w.H()], [330, t.h], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbRegAppTableRecord'], [2, enc(w, name)], [70, '0']]);
  }
  if (recs.length) w.addRecords('APPID', recs);
}

/** CLASS kayıtları (özel sınıflı varlık/nesne türleri; yazılmamış olanlar) */
function addClasses(w, st) {
  if (!st.classes.size && !st.pcls.size) return;
  const { P } = w;
  const cs = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'CLASSES');
  if (cs < 0) return;
  const ce = w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', cs);
  const have = new Set();
  for (let i = cs; i < ce; i++) if (P[i][0] === 1) have.add(up(P[i][1]));
  const add = [];
  for (const [k, tags] of st.classes) {
    if (have.has(k)) continue;
    add.push([0, 'CLASS'], ...tags.slice(1).map(([c, v]) => [c, enc(w, v)]));
  }
  if (add.length) P.splice(ce, 0, ...add);
  addProxyClasses(w, st);
}

// ---------------------------------------------------------------- Ü2.7: proxy sınıf numaraları

const proxyClassesOf = (objs, pcls) => { let o = null; if (pcls) for (const r of Object.values(objs || {})) { const id = isProxyType(up(r?.[0]?.[1])) ? proxyClassId(r) : 0; if (id && pcls[id]) (o ||= {})[id] = pcls[id]; } return o; };
const reserveProxyClasses = (pcls, st) => { for (const rec of Object.values(pcls || {})) if (!st.pcls.has(classKey(rec))) st.pcls.set(classKey(rec), rec); };
/** 91 çifti: numara CLASSES bölümü kesinleşince (addProxyClasses) yerine yazılır; kaynağı bilinmeyen numara aynen kalır */
function proxyClassPair(v, pcls, w, st) {
  const pair = [91, String(v).trim()], rec = pcls?.[parseInt(v, 10)];
  if (rec) { reserveProxyClasses({ 0: rec }, st); st.prox.push({ pair, key: classKey(rec) }); if (st.clsNum?.has(classKey(rec))) pair[1] = String(st.clsNum.get(classKey(rec))); }
  return pair;
}
/** Proxy sınıflarının CLASS kayıtlarını (yoksa) ekler ve bütün 91 çiftlerini çıktıdaki sıraya göre doldurur */
function addProxyClasses(w, st) {
  if (!st.pcls.size) return;
  const { P } = w;
  const cs = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'CLASSES');
  if (cs < 0) return;
  const ce = w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', cs);
  const num = new Map(); let n = 500;
  for (let i = cs + 1; i < ce; i++) {
    if (P[i][0] !== 0 || P[i][1] !== 'CLASS') continue;
    let j = i + 1; while (j < ce && P[j][0] !== 0) j++;
    const k = classKey(P.slice(i, j)); if (!num.has(k)) num.set(k, n);
    n++; i = j - 1;
  }
  const add = [];
  for (const [k, rec] of st.pcls) {
    const out = rec.slice(1).map(([c, v]) => [c, enc(w, v)]), k2 = classKey([[0, 'CLASS'], ...out]);
    if (!num.has(k2)) { add.push([0, 'CLASS'], ...out); num.set(k2, n++); }
    num.set(k, num.get(k2));
  }
  if (add.length) P.splice(ce, 0, ...add);
  st.clsNum = num;
  for (const { pair, key } of st.prox) if (num.has(key)) pair[1] = String(num.get(key));
}

/**
 * u2-1-ole: kaynağın kök sözlük (NOD) girdileri — VoltCAD'in kendi kurmadığı sözlükler (başka uygulama verisi, DATALINK,
 * PDF/DWF/DGN alt kayıt tanımları, IMAGEDEF…). Tüm sonlandırıcılardan SONRA (extW.late) çalışır: o ana kadar eklenmiş
 * bir girdiyle aynı adlı olan atlanır (yinelenen anahtar yazılmaz).
 */
function writeNod(w, st) {
  const nod = w.doc?._passNod;
  if (!nod?.keys || !passOptions.enabled) return;
  const map = planNod(w, st);
  const { P } = w;
  const os = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
  const ni = os < 0 ? -1 : w.find((p) => p[0] === 0 && p[1] === 'DICTIONARY', os);
  if (ni < 0) return;
  let ne = ni + 1; while (ne < P.length && P[ne][0] !== 0) ne++;
  const rootH = P.slice(ni + 1, ne).find((p) => p[0] === 5)?.[1];
  if (!rootH) return;
  const have = new Set();
  for (let i = ni + 1; i < ne; i++) if (P[i][0] === 3) have.add(up(P[i][1]));
  const entries = [], roots = [], gone = new Set((w.doc?._raster?.removed || []).map(normH));
  let objs = nod.objs;
  for (const [key, h] of Object.entries(nod.keys)) {
    if (have.has(up(key)) || !nod.objs[h] || dropObj(w, nod.objs[h])) continue;
    if (gone?.size && /^ACAD_(IMAGE_DICT|PDFDEFINITIONS)$/.test(up(key))) { // Ü2.4: ayrılan tanım geri gelmesin; öbür tanımlar kalır (r6)
      const rec = nod.objs[h].filter((p, i, a) => !((p[0] === 3 && gone.has(normH(a[i + 1]?.[1]))) || ((p[0] === 350 || p[0] === 360) && a[i - 1]?.[0] === 3 && gone.has(normH(p[1])))));
      if (!rec.some((p) => p[0] === 3)) continue;
      objs = { ...objs, [h]: rec };
    }
    roots.push(h);
    entries.push([3, enc(w, key)], [350, map.get(h) || h]);
  }
  if (!roots.length) return;
  const out = [];
  st.pclsAll = nod.pcls; // Ü2.7
  emitTree(objs, roots, map, () => rootH, nod.cls, w, st, out);
  P.splice(ne, 0, ...entries);
  appendObjects(w, out);
  st.stats.nod = roots.length;
  addApps(w, st);
  addClasses(w, st);
}

/** Ü2.10b: XRECORD verisindeki, yazılmayan nesneyi (ör. bloğa dönen ACAD_TABLE) gösteren işaretçi boş tutamaç (0) olur: sıra bozulmaz, boşta işaretçi kalmaz. Dönen işlev değişikliği geri alır */
function nullDangling(w) {
  const { P } = w, have = new Set(), was = [];
  let t = '', own = false; // kaydın yalnız ilk 5'i kendi tutamacıdır (SORTENTSTABLE, XRECORD verisi de 5 taşır)
  for (const [c, v] of P) { if (c === 0) { t = v; own = false; } else if (!own && ((c === 5 && t !== 'DIMSTYLE') || c === 105)) { own = true; have.add(normH(v)); } }
  let sub = false;
  for (const q of P) {
    if (q[0] === 0) { t = q[1]; sub = false; } else if (t !== 'XRECORD') continue;
    else if (q[0] === 100) sub = true;
    else if (sub && q[0] >= 320 && q[0] <= 369) { const h = normH(q[1]); if (h && !have.has(h) && !w.srcPtr?.has(h)) { was.push([q, q[1]]); q[1] = '0'; } }
  }
  return () => { for (const [q, v] of was) q[1] = v; };
}

/**
 * u2-10a: tablo kayıtlarının (katman, blok kaydı, LAYOUT) ve pencerelerin uzantı sözlüğü ağaçları ile XDATA'sı
 * (src/dxf/x2write.js x2Full çağırır; P'deki tüm kayıtlar yazıldıktan sonra).
 */
export function x2Emitter(w) {
  const st = stateOf(w), map = new Map();
  st.final = true;
  const res = (v) => map.get(normH(v)) || resolveEntityPtr(v, w, st);
  return {
    get on() { return passOptions.enabled; },
    enc: (v) => enc(w, v),
    resolve: (h) => resolveEntityPtr(h, w, st),
    xdata: (xd) => (passOptions.enabled ? xdataOut(xd, {}, w, st, false) : []),
    /** Ağacın alt kümesi ve tutamaç planı (yazımdan önce, ağaçlar birbirine başvurabilsin) */
    plan(root, objs) { const sub = objectSubtree(objs, root); if (sub) planTree(sub, w, map); return sub; },
    known: (h) => !!res(h),
    unplan(sub) { for (const h of Object.keys(sub)) map.delete(h); },
    /** Ağaçta çözülemeyen (dosyada yazılmayan nesneye) işaretçi sayısı */
    lost(sub) {
      let n = 0;
      for (const r of Object.values(sub)) if (!/DICTIONARY/i.test(r[0][1])) for (const [c, v] of splitRecord(r).body) if (isPointerCode(c) && normH(v) && !res(v)) n++; // sözlük: yeniden üretilen girdiler ayıklanmıştır
      return n;
    },
    emit(root, sub, ownerH, cls) { const out = []; emitTree(sub, [root], map, () => ownerH, cls, w, st, out); return { root: map.get(normH(root)), pairs: out }; },
    finish() { for (const [pair, h] of st.x2Late) { pair[1] = map.get(h) || '0'; } addApps(w, st); addClasses(w, st); },
  };
}

/** registerDxfFinalizer: uzantı sözlüğü ve sahip olunan nesneler (OBJECTS), APPID ve CLASS kayıtları; kök sözlük girdileri (geç) */
export function passFinalize(w) {
  const st = states.get(w) || ((w.doc?._passNod || w.doc?._nat?.sty) && passOptions.enabled ? stateOf(w) : null);
  if (!st) { lastWriteStats = null; return; }
  st.final = true;
  const objsOut = [];
  // uzantı sözlüğü ağaçları
  for (const it of st.pending) {
    const root = normH(it.p.xdict);
    st.pclsAll = it.p.pcls; // Ü2.7
    emitTree(dropStaleAssoc(it.p.objs || {}, (h) => !!w.handles?.written?.(h) && !w.handles.unwritten?.(h)), [root], new Map([[root, it.root], ...(it.map || [])]), () => it.owner, it.p.cls, w, st, objsOut);
  }
  // u2-1-ole: ham varlığın sahip olduğu (360) nesneler (tutamaçlar writeRaw'da ayrıldı)
  for (const it of st.own) { st.pclsAll = it.pcls; emitTree(it.objs, it.roots, it.map, () => it.owner, it.cls, w, st, objsOut); }
  appendObjects(w, objsOut);
  addApps(w, st);
  addClasses(w, st);
  const done = () => { lastWriteStats = { ...st.stats, apps: [...st.apps.values()], classes: [...st.classes.keys()], handles: w.handles?.stats ? { ...w.handles.stats } : null }; };
  done();
  w.final = () => nullDangling(w); // bölümler yerleştikten sonra: bütün tutamaçlar P'de
  const late = () => {
    writeNod(w, st);
    if (passOptions.enabled && writeStyleDicts(w, { emit: (objs, roots, map, own, cls) => { const out = []; emitTree(objs, roots, map, () => own, cls, w, st, out); return out; }, append: (list) => appendObjects(w, list) })) { addApps(w, st); addClasses(w, st); }
    done();
  };
  if (Array.isArray(w.late)) w.late.push(late); else late();
}

// ---------------------------------------------------------------- özet (arayüz)

/** Çizimdeki geçiş verisi özeti */
export function passSummary(doc) {
  const s = { entities: 0, xdata: 0, xdict: 0, objects: 0, raw: 0, noData: 0, apps: {}, types: {}, modified: 0 };
  for (const e of passEntities(doc)) {
    const p = e._pass;
    if (p.rec && !p.xd && !p.objs) continue;
    s.entities++;
    if (p.xd?.length) { s.xdata++; for (const g of xdataGroups(p.xd)) { const a = String(g[0][1]); s.apps[a] = (s.apps[a] || 0) + 1; } }
    if (p.objs) { s.xdict++; s.objects += Object.keys(p.objs).length; }
    if (p.raw || p.sat) { s.raw++; s.types[e.type] = (s.types[e.type] || 0) + 1; }
    if (p.noData && !rawBodyOf(e)) s.noData++; // yalnız SAB'si olan (R2013+) varlık SAT'a çevrilebiliyorsa yazılır
    if (!passUnmodified(e)) s.modified++;
  }
  return s;
}
