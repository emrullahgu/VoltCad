// Ü2.2 OLE önizleme — OLE2FRAME ikili verisinden önizleme resmini bulup çerçeveye yerleştirilmiş çizim öğelerine çevirir.
// Saf mantık, DOM yok (geometri işçisinde de çalışır). Kaynak baytlar yalnız okunur; gidiş-dönüş için özgün veri değişmez.
//
// Yol: AutoCAD OLE başlığı (98+ bayt) → gömülü CFB (D0CF11E0…) → "\x02OlePresNNN" sunum akışı ([MS-OLEDS] 2.3.4:
// pano biçimi + hedef aygıt + boyut + veri) → CF_ENHMETAFILE (EMF) / CF_METAFILEPICT (WMF) / CF_DIB. Sunum akışı yoksa
// "\x01Ole10Native" ve "CONTENTS" akışlarında, CFB yoksa ham veride EMF/WMF/BMP/PNG/JPEG imzası aranır.
// Tasarım kararı (plan §4.1 madde 2'den sapma): WMF/EMF canvas'a rasterleştirilmez, vektör ilkellere (çizgi/dolgu/yazı)
// çevrilir — ekran, PDF ve baskı aynı ilkelleri kullanır, yakınlaştırmada keskin kalır, Node testlerinde doğrulanabilir.
// Yalnız bit eşlemler (DIB, PNG/JPEG) 'img' ilkeli olur.
import { findCfb, readCfb } from './cfb.js';
import { parseWmf, looksLikeWmf, WMF_PLACEABLE_KEY } from './wmf.js';
import { parseEmf, looksLikeEmf } from './emf.js';
import { parseDib, looksLikeDib, rgbToBmp, toBase64 } from './dib.js';

/** Önizleme için işlenecek en büyük OLE verisi (bayt). Daha büyüğünde yer tutucu kalır. */
export const MAX_OLE_BYTES = 48 << 20;
const CF = { BITMAP: 2, METAFILEPICT: 3, DIB: 8, ENHMETAFILE: 14 };

/** Hızlı onaltılık çözüm (geçersiz karakterde null) */
export function hexDecode(hex, from = 0) {
  const s = String(hex ?? '');
  const n = (s.length - from) >> 1;
  if (n <= 0) return new Uint8Array(0);
  const out = new Uint8Array(n);
  for (let i = 0, j = from; i < n; i++, j += 2) {
    const a = s.charCodeAt(j), b = s.charCodeAt(j + 1);
    const hi = a <= 57 ? a - 48 : (a | 32) - 87, lo = b <= 57 ? b - 48 : (b | 32) - 87;
    if (hi < 0 || hi > 15 || lo < 0 || lo > 15) return null;
    out[i] = (hi << 4) | lo;
  }
  return out;
}

/** Veri türü sezgisi */
export function sniff(u8, off = 0) {
  if (!u8 || off >= u8.length) return null;
  if (looksLikeEmf(u8, off)) return 'emf';
  if (looksLikeWmf(u8, off)) return 'wmf';
  if (u8[off] === 0x42 && u8[off + 1] === 0x4d && looksLikeDib(u8, off + 14)) return 'bmp';
  if (u8[off] === 0x89 && u8[off + 1] === 0x50 && u8[off + 2] === 0x4e && u8[off + 3] === 0x47) return 'png';
  if (u8[off] === 0xff && u8[off + 1] === 0xd8 && u8[off + 2] === 0xff) return 'jpeg';
  if (looksLikeDib(u8, off)) return 'dib';
  return null;
}

/**
 * [MS-OLEDS] OLEPresentationStream ayrıştırma.
 * @returns {{format:number|string, width:number, height:number, data:Uint8Array}|null}
 */
export function parsePresStream(u8) {
  if (!u8 || u8.length < 40) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let o = 0;
  const marker = dv.getUint32(o, true); o += 4;
  let format = 0;
  if (marker === 0xffffffff || marker === 0xfffffffe) { format = dv.getUint32(o, true); o += 4; }
  else if (marker > 0) { if (marker > 256 || o + marker > u8.length) return null; format = String.fromCharCode(...u8.subarray(o, o + marker)).replace(/\0+$/, ''); o += marker; }
  if (o + 4 > u8.length) return null;
  const td = dv.getUint32(o, true); o += 4;
  if (td > 4) { if (td > 65536 || o + td - 4 > u8.length) return null; o += td - 4; }
  if (o + 28 > u8.length) return null;
  const width = dv.getUint32(o + 16, true), height = dv.getUint32(o + 20, true), size = dv.getUint32(o + 24, true);
  o += 28;
  if (size > u8.length - o) return null;
  return { format, width, height, data: u8.subarray(o, o + size) };
}

/** Sunum verisini çözülebilir biçime indirger: {kind, data} (kind: emf|wmf|dib|bmp|png|jpeg) */
function presPayload(p) {
  const d = p.data;
  const s0 = sniff(d);
  if (s0) return { kind: s0, data: d };
  if (p.format === CF.METAFILEPICT && d.length > 8 && looksLikeWmf(d, 8)) return { kind: 'wmf', data: d.subarray(8) }; // METAFILEPICT16 öneki
  return null;
}
const RANK = { emf: 5, wmf: 4, dib: 3, bmp: 3, png: 2, jpeg: 2 };

/** Akış içinde ilk tanınan imza (Ole10Native paketlenmiş dosya gibi) */
function scanPayload(u8, from = 0, limit = 1 << 20) {
  const end = Math.min(u8.length - 4, from + limit);
  for (let i = from; i < end; i++) {
    const b = u8[i];
    if (b !== 0x01 && b !== 0xd7 && b !== 0x42 && b !== 0x89 && b !== 0xff) continue;
    if (b === 0xd7 && new DataView(u8.buffer, u8.byteOffset + i, 4).getUint32(0, true) !== WMF_PLACEABLE_KEY) continue;
    const k = sniff(u8, i);
    if (k && k !== 'dib') return { kind: k, data: u8.subarray(i) };
  }
  return null;
}

/**
 * OLE2FRAME baytlarından önizleme verisi.
 * @param {Uint8Array} u8 OLE2FRAME ikili verisi (AutoCAD başlığı dahil) ya da doğrudan CFB
 * @returns {{kind:string, data:Uint8Array, from:string}|null}
 */
export function findPreview(u8) {
  if (!u8 || u8.length < 16 || u8.length > MAX_OLE_BYTES) return null;
  const at = findCfb(u8, 1 << 20);
  if (at >= 0) {
    try {
      const cfb = readCfb(u8.subarray(at));
      // u2-2-ole-onizleme-fix: önce aday girdiler okunmadan toplanır (depolama ve girdi kimliği tekil; aynı (başlangıç, boy)
      // akışına işaret eden girdiler bir kez), sunum akışları önce olmak üzere sırayla okunur; yalnız en iyi aday tutulur ve
      // toplam okunan bayt MAX_OLE_BYTES ile sınırlıdır (aynı akışa işaret eden binlerce girdi bellek şişirmesin).
      const list = [], seenSt = new Set([cfb.root.id]), seenEnt = new Set(), seenData = new Set();
      const visit = (st, depth) => {
        for (const e of cfb.children(st)) {
          if (e.type === 1) { if (depth < 2 && !seenSt.has(e.id)) { seenSt.add(e.id); visit(e, depth + 1); } continue; }
          if (e.type !== 2 || seenEnt.has(e.id)) continue;
          const pres = /^\x02OlePres\d{3}$/.test(e.name);
          if (!pres && e.name !== '\x01Ole10Native' && e.name !== 'CONTENTS' && e.name !== '\x03EPRINT') continue;
          seenEnt.add(e.id);
          const dk = e.start + ':' + e.size;
          if (seenData.has(dk)) continue;
          seenData.add(dk);
          list.push({ e, depth, pres });
        }
      };
      visit(cfb.root, 0);
      list.sort((a, b) => (b.pres - a.pres) || (a.depth - b.depth) || (a.e.id - b.e.id));
      let best = null, budget = MAX_OLE_BYTES;
      const TOP = RANK.emf * 10; // derinlik 0'da EMF sunumu: daha iyisi olamaz
      for (const { e, depth, pres } of list) {
        if (best && best.rank >= (pres ? TOP - depth : TOP - depth - 5)) break; // kalanlar (derinlik artan) geçemez
        if (!(e.size <= budget)) continue;
        budget -= e.size;
        const d = cfb.read(e);
        let c = null;
        if (pres) {
          const p = parsePresStream(d);
          const pl = p && presPayload(p);
          if (pl) c = { ...pl, from: e.name.slice(1), rank: RANK[pl.kind] * 10 - depth };
        } else {
          const pl = sniff(d) ? { kind: sniff(d), data: d } : scanPayload(d);
          if (pl) c = { ...pl, from: e.name.replace(/^[\x01-\x05]/, ''), rank: RANK[pl.kind] * 10 - depth - 5 };
        }
        if (c && (!best || c.rank > best.rank)) best = c; // eşitlikte ilk (dizin sırası) kalır
      }
      if (best) { const { kind, data, from } = best; return { kind, data, from }; }
    } catch { /* bozuk CFB: ham taramaya düş */ }
  }
  const raw = scanPayload(u8, 2, MAX_OLE_BYTES);
  return raw ? { ...raw, from: 'raw' } : null;
}

// ---------------------------------------------------------------- resimler

/** JPEG boyutu ve bileşen sayısı (SOFn) */
export function jpegInfo(u8) {
  let i = 2;
  while (i + 9 < u8.length) {
    if (u8[i] !== 0xff) return null;
    const m = u8[i + 1];
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
    const len = (u8[i + 2] << 8) | u8[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (u8[i + 5] << 8) | u8[i + 6], w: (u8[i + 7] << 8) | u8[i + 8], comps: u8[i + 9] };
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}
const pngInfo = (u8) => (u8.length >= 24 ? { w: new DataView(u8.buffer, u8.byteOffset + 16, 8).getUint32(0, false), h: new DataView(u8.buffer, u8.byteOffset + 20, 4).getUint32(0, false) } : null);

/** Bit eşlem önizlemesini tek resim öğesine çevirir (çerçeveyi kaplar) */
function bitmapDrawing(kind, data) {
  let img = null, src = null;
  if (kind === 'dib' || kind === 'bmp') {
    img = parseDib(kind === 'bmp' ? data.subarray(14) : data);
    if (!img) return null;
  } else if (kind === 'png') {
    const i = pngInfo(data); if (!i || !(i.w > 0 && i.h > 0)) return null;
    img = { w: i.w, h: i.h }; src = 'data:image/png;base64,' + toBase64(data);
  } else if (kind === 'jpeg') {
    const i = jpegInfo(data); if (!i || !(i.w > 0 && i.h > 0)) return null;
    img = { w: i.w, h: i.h }; src = 'data:image/jpeg;base64,' + toBase64(data);
  }
  if (!img) return null;
  return { items: [{ k: 'img', o: [0, 0], u: [img.w, 0], v: [0, img.h], img, src }], frame: [0, 0, img.w, img.h], truncated: false };
}

/** Resim öğesinin veri URL'si (DIB → 24 bit BMP; tarayıcı doğrudan çözer, PDF yolu da aynı BMP'yi okur) */
export function imageSrc(it) {
  if (it.src) return it.src;
  if (!it.img?.rgb) return null;
  it.src = 'data:image/bmp;base64,' + toBase64(rgbToBmp(it.img));
  return it.src;
}

// ---------------------------------------------------------------- önbellek + çerçeveye yerleştirme

const cache = new Map(); // anahtar: OLE verisi (başlıktan sonrası) → çizim | null
const CACHE_MAX = 24;

/**
 * OLE önizleme çizimi (önbellekli). hex: OLE2FRAME ikili verisi (onaltılık; başlık dahil).
 * @returns {{kind:string, from:string, items:object[], frame:number[], truncated:boolean}|null}
 */
export function olePreview(hex, { headerLen = 98 } = {}) {
  const s = String(hex ?? '');
  if (s.length < 32 || s.length > MAX_OLE_BYTES * 2) return null;
  const key = s.length > headerLen * 2 ? s.slice(headerLen * 2) : s; // köşeler (taşıma) değişince yeniden ayrıştırılmaz
  if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return v; }
  let v = null;
  try {
    const u8 = hexDecode(s);
    const pv = u8 && findPreview(u8);
    if (pv) {
      const d = pv.kind === 'emf' ? parseEmf(pv.data) : pv.kind === 'wmf' ? parseWmf(pv.data) : bitmapDrawing(pv.kind, pv.data);
      const okFrame = d && d.frame.every(Number.isFinite) && d.frame[0] !== d.frame[2] && d.frame[1] !== d.frame[3];
      if (okFrame && d.items.length) v = { kind: pv.kind, from: pv.from, ...d };
    }
  } catch { v = null; }
  cache.set(key, v);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return v;
}

/**
 * Önizleme öğelerini dört köşeli çerçeveye (sol üst, sağ üst, sağ alt, sol alt; nesne koordinatı) yerleştirir ve api ile basar.
 * api: { pl(pts, closed, color, width), fill(rings, color), text({x, y, h, rot, str, ha, color, ff, it, adv}),
 *        img({o, u, v, W, H, src}) } — tümü nesne koordinatında (geometry.js m dönüşümünü uygular).
 */
export function emitPreview(pv, corners, api) {
  const [c0, c1, , c3] = corners;
  const [fx0, fy0, fx1, fy1] = pv.frame;
  const fw = fx1 - fx0, fh = fy1 - fy0;
  const ax = [(c1.x - c0.x) / fw, (c1.y - c0.y) / fw], ay = [(c3.x - c0.x) / fh, (c3.y - c0.y) / fh];
  const M = (x, y) => [c0.x + (x - fx0) * ax[0] + (y - fy0) * ay[0], c0.y + (x - fx0) * ax[1] + (y - fy0) * ay[1]];
  const mapPts = (pts) => { const o = new Array(pts.length); for (let i = 0; i < pts.length; i += 2) { const p = M(pts[i], pts[i + 1]); o[i] = p[0]; o[i + 1] = p[1]; } return o; };
  const sx = Math.hypot(ax[0], ax[1]), sy = Math.hypot(ay[0], ay[1]);
  const xRot = Math.atan2(c1.y - c0.y, c1.x - c0.x) + (fw < 0 ? Math.PI : 0);
  for (const it of pv.items) {
    if (it.k === 'pl') api.pl(mapPts(it.pts), it.closed, it.c, it.w * sx);
    else if (it.k === 'fill') api.fill(it.rings.map(mapPts), it.c);
    else if (it.k === 'text') {
      const em = it.em * sy, rot = xRot + it.a;
      const p = M(it.x, it.y);
      const d = it.vOff * em; // taban çizgisine aşağı kaydırma (yazı yönüne dik)
      api.text({ x: p[0] + Math.sin(rot) * d, y: p[1] - Math.cos(rot) * d, h: em * 0.716, rot, str: it.s, ha: it.ha, color: it.c, ff: it.ff, it: it.it, adv: it.adv * sx });
    } else if (it.k === 'img') {
      const src = imageSrc(it);
      if (!src) continue;
      const tl = M(it.o[0], it.o[1]), tr = M(it.o[0] + it.u[0], it.o[1] + it.u[1]), bl = M(it.o[0] + it.v[0], it.o[1] + it.v[1]);
      const W = it.img.w, H = it.img.h;
      api.img({ o: bl, u: [(tr[0] - tl[0]) / W, (tr[1] - tl[1]) / W], v: [(tl[0] - bl[0]) / H, (tl[1] - bl[1]) / H], W, H, src });
    }
  }
}
