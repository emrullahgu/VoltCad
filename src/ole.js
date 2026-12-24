// OLE2FRAME (AutoCAD'e gömülü Excel/Word/resim nesnesi) — saf mantık, DOM yok. Ü2.1 (docs/arastirma/2026-12-21-urunlesme-plani.md §4.1).
//
// Veri: DXF'te AcDbOle2Frame alt sınıfı (70 sürüm, 3 program adı, 10/11 köşeler, 71 tür, 72 alan, 90 bayt sayısı,
// 310 ikili parçalar, 1 "OLE"); DWG'de libredwg-web convertOle2Frame (binaryData onaltılık, leftUpPoint/rightDownPoint…).
// İkili verinin başı AutoCAD OLE başlığıdır: 2 bayt, ardından dört köşe (sol üst, sağ üst, sağ alt, sol alt; her biri
// 3 × float64, küçük sonlu) — libredwg-web decodeOle2FrameCornersFromData ile aynı yerleşim (ilk ve üçüncü köşe).
// VoltCAD içeriği (Excel hücreleri) çizemez: çerçeve + etiketli yer tutucu çizilir (geometry.js, ilkel 'ph' işaretli;
// DXF'e yazılmaz, EXPLODE'da düşer). Kayıtta OLE2FRAME kaydı aynen (ya da köşeleri dönüştürülerek) yazılır.
import { tOut } from './i18n.js';

export const OLE_TYPES = new Set(['OLE2FRAME', 'OLEFRAME']);
export const isOle = (e) => !!e && OLE_TYPES.has(e.type);

const HEADER_CORNERS = [2, 26, 50, 74]; // sol üst, sağ üst, sağ alt, sol alt
const HEADER_LEN = 98;
/** DXF 310 satırı en çok 127 bayt (254 onaltılık karakter) */
export const CHUNK_HEX = 254;

const isHex = (s) => typeof s === 'string' && s.length % 2 === 0 && /^[0-9A-Fa-f]*$/.test(s);

/** Onaltılık → bayt dizisi (geçersizse null) */
export function hexToBytes(hex) {
  const s = String(hex ?? '').replace(/\s+/g, '');
  if (!isHex(s)) return null;
  const u8 = new Uint8Array(s.length / 2);
  for (let i = 0; i < u8.length; i++) u8[i] = parseInt(s.substr(i * 2, 2), 16);
  return u8;
}
/** Bayt dizisi → büyük harfli onaltılık */
export function bytesToHex(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16);
  return s.toUpperCase();
}

/** OLE başlığındaki dört köşe [{x,y,z}×4] (veri kısa ya da değerler sayı değilse null) */
export function headerCorners(u8) {
  if (!u8 || u8.length < HEADER_LEN) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const pts = HEADER_CORNERS.map((o) => ({ x: dv.getFloat64(o, true), y: dv.getFloat64(o + 8, true), z: dv.getFloat64(o + 16, true) }));
  for (const p of pts) if (![p.x, p.y, p.z].every((v) => Number.isFinite(v) && Math.abs(v) < 1e15)) return null;
  // dört köşe dejenere değilse (en az iki farklı nokta) geçerli sayılır
  const span = Math.hypot(pts[2].x - pts[0].x, pts[2].y - pts[0].y);
  return span > 0 ? pts : null;
}

/** Başlıktaki köşeleri 2B afin dönüşümle (m = [a,b,c,d,e,f]) değiştirilmiş kopya; başlık okunamazsa null */
export function transformHeader(u8, m) {
  if (!headerCorners(u8)) return null;
  const out = new Uint8Array(u8);
  const dv = new DataView(out.buffer);
  for (const o of HEADER_CORNERS) {
    const x = dv.getFloat64(o, true), y = dv.getFloat64(o + 8, true);
    dv.setFloat64(o, m[0] * x + m[2] * y + m[4], true);
    dv.setFloat64(o + 8, m[1] * x + m[3] * y + m[5], true);
  }
  return out;
}

// ---------------------------------------------------------------- DXF ham gövdesi (dxfpass.js info.raw)

const subIndex = (body) => (Array.isArray(body) ? body.findIndex((t) => t[0] === 100 && String(t[1]).trim() === 'AcDbOle2Frame') : -1);

/** Ham gövdeden ikili veri (310 satırları birleştirilmiş onaltılık; yoksa '') */
export function rawOleHex(body) {
  const i = subIndex(body);
  if (i < 0) return '';
  let s = '';
  for (let k = i + 1; k < body.length; k++) if (body[k][0] === 310) s += String(body[k][1]).trim();
  return isHex(s) ? s : '';
}
/** Ham gövdeden alan değeri (AcDbOle2Frame altında) */
function rawVal(body, code) {
  const i = subIndex(body);
  if (i < 0) return undefined;
  for (let k = i + 1; k < body.length; k++) if (body[k][0] === code) return body[k][1];
  return undefined;
}
const rawPt = (body, c) => { const x = parseFloat(rawVal(body, c)), y = parseFloat(rawVal(body, c + 10)), z = parseFloat(rawVal(body, c + 20)); return Number.isFinite(x) && Number.isFinite(y) ? { x, y, z: Number.isFinite(z) ? z : 0 } : null; };

/**
 * Taşınan/döndürülen DXF OLE2FRAME gövdesi: 10/11 ve ikili başlıktaki dört köşe dönüştürülür (bloğa sarılmadan).
 * Başlık okunamazsa null (çağıran anonim blok + INSERT yoluna döner).
 */
export function transformRawOle(body, m) {
  const i = subIndex(body);
  if (i < 0) return null;
  const u8 = hexToBytes(rawOleHex(body));
  const moved = u8 && transformHeader(u8, m);
  if (!moved) return null;
  const c = headerCorners(moved);
  if (!c) return null; // Ü7 fuzz: dönüşüm sonrası köşe sınır dışı (≥ 1e15) ya da sonlu değil → blok + INSERT yolu
  const hex = bytesToHex(moved);
  const out = body.slice(0, i + 1);
  let wroteData = false;
  const f = (v) => { const n = +v; return Number.isInteger(n) ? n.toFixed(1) : String(+n.toPrecision(15)); };
  for (let k = i + 1; k < body.length; k++) {
    const [code, v] = body[k];
    if (code === 10) out.push([10, f(c[0].x)]); else if (code === 20) out.push([20, f(c[0].y)]);
    else if (code === 11) out.push([11, f(c[2].x)]); else if (code === 21) out.push([21, f(c[2].y)]);
    else if (code === 310) { if (!wroteData) { for (let p = 0; p < hex.length; p += CHUNK_HEX) out.push([310, hex.slice(p, p + CHUNK_HEX)]); wroteData = true; } }
    else out.push([code, v]);
  }
  return out;
}

// ---------------------------------------------------------------- DWG (libredwg-web) → DXF

/**
 * libredwg-web OLE2FRAME nesnesinden AcDbOle2Frame çiftleri (AcDbEntity ortak kodlarından SONRA yazılır).
 * m: isteğe bağlı 2B dönüşüm (taşınan nesne, e._xf). paper: kâğıt alanında mı (72). Veri yoksa null.
 * Kodlar AutoCAD DXF başvurusu OLE2FRAME: 70, 3, 10/20/30, 11/21/31, 71, 72, 90, 310…, 1 "OLE".
 */
export function olePairsFromDwg(e, { m = null, paper = false } = {}) {
  if (e?.type !== 'OLE2FRAME') return null; // u2-1-ole-fix: OLEFRAME (R13) verisinde AutoCAD OLE2 başlığı/köşeleri yok — yazılmaz (kayıp raporunda)
  let u8 = hexToBytes(e?.binaryData);
  if (!u8 || !u8.length) return null;
  if (m) { const t2 = transformHeader(u8, m); if (t2) u8 = t2; }
  const c = headerCorners(u8);
  let ul = c ? c[0] : e.leftUpPoint, lr = c ? c[2] : e.rightDownPoint;
  if (!ul || !lr) return null;
  if (!c && m) { // başlık okunamadı: yalnız 10/11 dönüştürülür (veri aynen)
    const ap = (p) => ({ x: m[0] * (+p.x || 0) + m[2] * (+p.y || 0) + m[4], y: m[1] * (+p.x || 0) + m[3] * (+p.y || 0) + m[5], z: +p.z || 0 });
    ul = ap(ul); lr = ap(lr);
  }
  const hex = bytesToHex(u8);
  const ver = Number.isInteger(e.oleVersion) && e.oleVersion > 0 ? e.oleVersion : 2;
  const kind = [1, 2, 3].includes(e.oleObjectType) ? e.oleObjectType : 2;
  const prog = typeof e.oleClient === 'string' ? e.oleClient.replace(/[\r\n]+/g, ' ').trim() : '';
  const pairs = [[100, 'AcDbOle2Frame'], [70, String(ver)]];
  if (prog) pairs.push([3, prog]);
  const f = (v) => { const n = +v || 0; return Number.isInteger(n) ? n.toFixed(1) : String(+n.toPrecision(15)); };
  pairs.push([10, f(ul.x)], [20, f(ul.y)], [30, f(ul.z)], [11, f(lr.x)], [21, f(lr.y)], [31, f(lr.z)]);
  pairs.push([71, String(kind)], [72, paper || e.tileModeDescriptor === 1 ? '1' : '0'], [90, String(u8.length)]);
  for (let p = 0; p < hex.length; p += CHUNK_HEX) pairs.push([310, hex.slice(p, p + CHUNK_HEX)]);
  pairs.push([1, 'OLE']);
  return pairs;
}

/** Nesnede yazılabilir OLE verisi var mı (DXF ham gövdesi ya da DWG OLE2FRAME binaryData; DWG OLEFRAME: hayır) */
export function oleHasData(e) {
  if (!isOle(e)) return false;
  if (e._pass?.raw && rawOleHex(e._pass.raw)) return true;
  if (e.type !== 'OLE2FRAME') return false; // u2-1-ole-fix: DWG OLEFRAME yazılamaz (olePairsFromDwg) → korunur sayılmaz
  return isHex(String(e.binaryData ?? '')) && String(e.binaryData).length >= 2;
}

// ---------------------------------------------------------------- görüntü (yer tutucu)

const infoCache = new WeakMap();
const ASCII = (s) => [...s].map((ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase();
const UTF16 = (s) => [...s].map((ch) => ch.charCodeAt(0).toString(16).padStart(2, '0') + '00').join('').toUpperCase();
/** Onaltılık veride bayt hizalı alt dizi */
function hexHas(hex, needle) {
  let i = hex.indexOf(needle);
  while (i >= 0) { if (i % 2 === 0) return true; i = hex.indexOf(needle, i + 1); }
  return false;
}
/** Program adı / veriden OLE içerik türü: 'excel' | 'word' | 'image' | '' */
export function oleKind(client, hex) {
  const c = String(client ?? '');
  if (/excel/i.test(c)) return 'excel';
  if (/word/i.test(c)) return 'word';
  if (/paint|bitmap|picture|image/i.test(c)) return 'image';
  const h = String(hex ?? '').toUpperCase();
  if (!h) return '';
  for (const w of ['Excel', 'EXCEL', 'Workbook']) if (hexHas(h, ASCII(w)) || hexHas(h, UTF16(w))) return 'excel';
  for (const w of ['Word.Document', 'WordDocument']) if (hexHas(h, ASCII(w)) || hexHas(h, UTF16(w))) return 'word';
  return '';
}

/** OLE2FRAME ikili verisi (onaltılık): DXF ham gövdesi (310 satırları) ya da DWG binaryData; yoksa '' */
export function oleHex(e) {
  const raw = e?._pass?.raw;
  if (raw) return rawOleHex(raw);
  const b = String(e?.binaryData ?? '');
  return isHex(b) ? b : '';
}

/**
 * Görüntü bilgisi: {corners: [4 nokta] (sol üst, sağ üst, sağ alt, sol alt), client, kind, bytes, hex}; köşe yoksa null.
 * hex: ikili veri (u2-2-ole-onizleme önizlemesi için; src/ole/preview.js).
 * Sonuç nesne başına önbelleğe alınır (nesne değiştirildiğinde yeniden hesaplanır: anahtar = veri + köşeler).
 */
export function oleInfo(e) {
  if (e?.type !== 'OLE2FRAME') return null; // u2-1-ole-fix: OLEFRAME (R13) başlığı OLE2 köşesi taşımaz — çöp koordinatta yer tutucu çizilmez
  const raw = e._pass?.raw;
  const hex = oleHex(e);
  const key = `${hex.length}:${hex.slice(0, 200)}:${JSON.stringify(e.leftUpPoint || null)}:${JSON.stringify(e.rightDownPoint || null)}`;
  const hit = infoCache.get(e);
  if (hit && hit.key === key) return hit.v;
  let corners = headerCorners(hexToBytes(hex.slice(0, HEADER_LEN * 2)));
  if (!corners) {
    const ul = raw ? rawPt(raw, 10) : e.leftUpPoint, lr = raw ? rawPt(raw, 11) : e.rightDownPoint;
    if (ul && lr && Number.isFinite(+ul.x) && Number.isFinite(+lr.x) && (ul.x !== lr.x || ul.y !== lr.y)) {
      corners = [{ x: +ul.x, y: +ul.y, z: 0 }, { x: +lr.x, y: +ul.y, z: 0 }, { x: +lr.x, y: +lr.y, z: 0 }, { x: +ul.x, y: +lr.y, z: 0 }];
    }
  }
  const client = raw ? String(rawVal(raw, 3) ?? '').trim() : String(e.oleClient ?? '').trim();
  const v = corners ? { corners, client, kind: oleKind(client, hex), bytes: hex.length / 2, hex } : null;
  infoCache.set(e, { key, v });
  return v;
}

/** Yer tutucu etiketi (çizime / PDF'e giden metin: tOut) */
export function oleLabel(info) {
  switch (info?.kind) {
    case 'excel': return tOut('OLE nesnesi: Excel tablosu');
    case 'word': return tOut('OLE nesnesi: Word belgesi');
    case 'image': return tOut('OLE nesnesi: resim');
    default: return info?.client && /^[\x20-\x7e]{1,60}$/.test(info.client) && info.client.toUpperCase() !== 'OLE'
      ? tOut('OLE nesnesi: {client}', { client: info.client }) : tOut('OLE nesnesi');
  }
}

/**
 * Yer tutucu ilkelleri (geometry.js tess): kapalı çerçeve + iki köşegen + orta etiket. Çizgiler kesik değil, ilkeller ph: true.
 * pl(pts, closed), text(x, y, h, rot, str, ha, va) geometry.js iç yardımcılarıdır; m dönüşümü onlarda uygulanır.
 */
export function olePlaceholder(info, pl, text) {
  const c = info.corners;
  const flat = c.flatMap((p) => [p.x, p.y]);
  pl(flat, true);
  pl([c[0].x, c[0].y, c[2].x, c[2].y]);
  pl([c[1].x, c[1].y, c[3].x, c[3].y]);
  const w = Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y), hgt = Math.hypot(c[3].x - c[0].x, c[3].y - c[0].y);
  const label = oleLabel(info);
  const th = Math.min(hgt * 0.12, w / Math.max(4, label.length * 0.75));
  if (!(th > 0)) return;
  const cx = (c[0].x + c[2].x) / 2, cy = (c[0].y + c[2].y) / 2;
  text(cx, cy, th, Math.atan2(c[1].y - c[0].y, c[1].x - c[0].x), label, 'center', 'middle');
}
