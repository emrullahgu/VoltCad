// DWG yerinde düzenleme PoC (Ü2.6) — R13–R2000 (AC1012–AC1015) dosya kabı: oku → nesneleri HAM kayıt olarak tut → yeniden yaz.
// Amaç: değişmeyen her nesne (OLE2FRAME, proxy, XDATA, sözlükler, tablolar, tanınmayan sınıflar) bayt bayt AYNEN kalır; yalnız
// değiştirilen / eklenen / silinen nesneler yeniden kodlanır. AutoCAD'in eski "artımlı kayıt" (ISAVEPERCENT) yaklaşımına yakındır,
// ama boşluk bırakmaz: dosya baştan dizilir, nesne haritası, dosya başlığı konumlayıcıları ve ikinci başlık yeniden hesaplanır.
// Düzen (ODA Open Design Specification v5.4.1 §3, örnek dosya samples/example_2000.dwg ile doğrulandı):
//   dosya başlığı (0x00, konumlayıcılar + CRC + nöbetçi) → AuxHeader (kayıt 5) → önizleme → başlık değişkenleri (0) → sınıflar (1)
//   → [dolgu] → nesneler → nesne haritası (2) → ikinci başlık → şablon/ölçü (4)
// Saf modül (DOM yok). Özellik bayrağı arkasında: src/dwg/inplace/index.js. Testler: tests/dwg-inplace.test.js
import { BitReader, BitWriter, crc16, readModularChar, readModularShort, modularShort, modularChar, modularCharU } from '../bits.js';
import { HEADER_R2000 } from '../r2000header.js';
import { N_ } from '../../i18n.js';

const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const hex = (n) => Number(n).toString(16).toUpperCase();
/** Bölüm konumlayıcı sayısına göre dosya başlığı CRC'sinin XOR değeri (ODA §3.2.6) */
export const LOCATOR_XOR = { 3: 0xA598, 4: 0x8101, 5: 0x3CC4, 6: 0x8461 };
export const SECOND_HEADER_BEGIN = [0xD4, 0x7B, 0x21, 0xCE, 0x28, 0x93, 0x9F, 0xBF, 0x53, 0x24, 0x40, 0x09, 0x12, 0x3C, 0xAA, 0x01];
export const SECOND_HEADER_END = SECOND_HEADER_BEGIN.map((x) => (~x) & 0xFF);
export const R2000_VERSIONS = ['AC1012', 'AC1014', 'AC1015'];

/** Dosyanın sürüm dizgisi (ilk 6 bayt) */
export function dwgVersionOf(bytes) {
  let s = '';
  for (let i = 0; i < 6 && i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

/** Ham bir nesne kaydını (MS boyut + gövde + RS CRC) çözümle: tür, bit boyu, tutamaç, CRC */
export function parseRecord(bytes, at) {
  const ms = readModularShort(bytes, at);
  const body = ms.next; const size = ms.value;
  const r = new BitReader(bytes, body * 8);
  const type = r.BS(); const bitsize = r.RL(); const handle = r.H().value;
  const end = body + size;
  const crcOk = (bytes[end] | (bytes[end + 1] << 8)) === crc16(bytes, 0xC0C1, at, end);
  return { at, body, size, len: end + 2 - at, type, bitsize, handle, crcOk, headerBits: r.pos - body * 8 };
}

/** Nesne haritasını (bölümler: BE RS boyut, UMC tutamaç farkı + MC konum farkı çiftleri, BE CRC) oku */
export function readObjectMap(b, at) {
  const map = new Map(); let crcOk = true;
  for (;;) {
    const size = (b[at] << 8) | b[at + 1]; const end = at + size;
    if (((b[end] << 8) | b[end + 1]) !== crc16(b, 0xC0C1, at, end)) crcOk = false;
    if (size <= 2) { at = end + 2; break; }
    let p = at + 2, h = 0, loc = 0;
    while (p < end) { const a = readModularChar(b, p, false); p = a.next; const c = readModularChar(b, p, true); p = c.next; h += a.value; loc += c.value; map.set(h, loc); }
    at = end + 2;
  }
  return { map, crcOk, end: at };
}

/**
 * Nesne haritasını kodla. Bölümleme AutoCAD'in kuralıyla: bölüm (2 baytlık boy dahil) 2032 bayta ulaşmadan çift eklenir
 * (örnek dosyada 2033 baytlık bölüm görülür); son bölüm boş (boy 2). Değişmeyen bir dosya böylece bayt bayt aynı yazılır.
 */
export function encodeObjectMap(locs) {
  const parts = [];
  let i = 0;
  while (i < locs.length) {
    const sec = [0, 0]; let lastH = 0, lastL = 0;
    while (i < locs.length && sec.length < 2032) {
      const [h, l] = locs[i];
      sec.push(...modularCharU(h - lastH), ...modularChar(l - lastL)); lastH = h; lastL = l; i++;
    }
    sec[0] = (sec.length >> 8) & 0xFF; sec[1] = sec.length & 0xFF;
    const b = new Uint8Array(sec.length + 2); b.set(sec);
    const crc = crc16(b, 0xC0C1, 0, sec.length); b[sec.length] = crc >> 8; b[sec.length + 1] = crc & 0xFF;
    parts.push(b);
  }
  const last = new Uint8Array([0, 2, 0, 0]); const crc = crc16(last, 0xC0C1, 0, 2); last[2] = crc >> 8; last[3] = crc & 0xFF; parts.push(last);
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** Sınıf bölümü: {num → {dxf, cpp, app, proxyFlags, entity}} + CRC */
export function readClasses(b, at) {
  const size = u32(b, at + 16); const r = new BitReader(b, (at + 20) * 8); const end = Math.min(at + 20 + size, b.length) * 8; const map = {}; // Ü7 fuzz: boy dosya sonuna kırpılır (askı)
  while (r.pos < end - 8) {
    const num = r.BS(); const proxyFlags = r.BS(); const app = r.TV(); const cpp = r.TV(); const dxf = r.TV(); const wasZombie = r.B(); const itemClassId = r.BS();
    map[num] = { num, proxyFlags, app, cpp, dxf, wasZombie, entity: itemClassId === 0x1F2 };
  }
  return { map, crcOk: (b[at + 20 + size] | (b[at + 21 + size] << 8)) === crc16(b, 0xC0C1, at + 16, at + 20 + size) };
}

/** İkinci başlık (R13–R2000): bölüm adresleri + 14 tutamaç kaydı (0 = HANDSEED) */
export function readSecondHeader(b, at) {
  for (let i = 0; i < 16; i++) if (b[at + i] !== SECOND_HEADER_BEGIN[i]) return null;
  const size = u32(b, at + 16);
  const r = new BitReader(b, (at + 20) * 8);
  const address = r.BL();
  const version = []; for (let i = 0; i < 12; i++) version.push(r.RC());
  const nullBits = []; for (let i = 0; i < 4; i++) nullBits.push(r.B());
  const unk = []; for (let i = 0; i < 5; i++) unk.push(r.RC());
  const nsec = r.RC(); const sections = [];
  for (let i = 0; i < nsec; i++) sections.push({ nr: r.RC(), address: r.BL(), size: r.BL() });
  const nh = r.BS(); const handles = [];
  for (let i = 0; i < nh; i++) { const n = r.RC(); const nr = r.RC(); let v = 0; for (let k = 0; k < n; k++) v = v * 256 + r.RC(); handles.push({ nr, n, value: v }); }
  const dataEnd = (r.pos + 7) >>> 3;
  const crc = b[dataEnd] | (b[dataEnd + 1] << 8);
  const crcOk = crc === crc16(b, 0xC0C1, at + 16, dataEnd);
  const total = 16 + size + 16;
  const junk = b.slice(dataEnd + 2, at + 16 + size);
  return { at, size, total, address, version, nullBits, unk, sections, handles, crcOk, junk };
}

/** İkinci başlığı yeniden kodla (adresler/HANDSEED güncellenmiş) */
export function writeSecondHeader(sh, at) {
  const w = new BitWriter(256);
  w.BL(at);
  for (const x of sh.version) w.RC(x);
  for (const x of sh.nullBits) w.B(x);
  for (const x of sh.unk) w.RC(x);
  w.RC(sh.sections.length);
  for (const s of sh.sections) { w.RC(s.nr); w.BL(s.address); w.BL(s.size); }
  w.BS(sh.handles.length);
  for (const h of sh.handles) {
    const bytes = []; let v = h.value; while (v > 0) { bytes.unshift(v % 256); v = Math.floor(v / 256); }
    if (!bytes.length) bytes.push(0);
    w.RC(bytes.length); w.RC(h.nr); for (const x of bytes) w.RC(x);
  }
  w.align();
  const data = w.toBytes();
  const size = 4 + data.length + 2 + sh.junk.length;
  const out = new Uint8Array(16 + size + 16);
  out.set(SECOND_HEADER_BEGIN, 0);
  new DataView(out.buffer).setUint32(16, size, true);
  out.set(data, 20);
  const crc = crc16(out, 0xC0C1, 16, 20 + data.length);
  out[20 + data.length] = crc & 0xFF; out[21 + data.length] = crc >> 8;
  out.set(sh.junk, 22 + data.length);
  out.set(SECOND_HEADER_END, 16 + size);
  return out;
}

/** Başlık değişkenleri bölümünde HANDSEED'in bit konumunu bul (alan sırası r2000header.js, R2000 dalı); textSize: ondan önceki TEXTSIZE (BD) */
export function handseedSpanWith(fields, b, hdrAt) {
  let textSize = null;
  const r = new BitReader(b, (hdrAt + 20) * 8);
  for (const [t, name] of fields) {
    const start = r.pos;
    switch (t) {
      case 'B': r.B(); break; case 'BS': r.BS(); break; case 'BL': r.BL(); break; case 'BD': { const v = r.BD(); if (name === 'TEXTSIZE') textSize = { start, end: r.pos, value: v }; break; }
      case 'TV': r.TV(); break; case 'CMC': r.CMC(); break;
      case 'BD3': r.BD(); r.BD(); r.BD(); break; case 'RD2': r.RD(); r.RD(); break;
      case 'HS': case 'H5': case 'H3': { const h = r.H(); if (name === 'HANDSEED') return { start, end: r.pos, value: h.value, code: h.code, textSize }; break; }
      default: break;
    }
  }
  return null;
}

/**
 * Başlık değişkenlerindeki tutamaçları oku: {ad: mutlak tutamaç} ('h:' öneki atılır; ör. MODEL_SPACE, PAPER_SPACE).
 * Mutlak olmayan kod (>5) ya da bölüm sonuna taşan okuma → o ad ve sonrası yok (çağıran doğrular / yedek yola düşer).
 */
export function headerHandlesWith(fields, b, hdrAt, hdrEnd = b.length) {
  const out = {};
  try {
    const r = new BitReader(b, (hdrAt + 20) * 8);
    for (const [t, name] of fields) {
      switch (t) {
        case 'B': r.B(); break; case 'BS': r.BS(); break; case 'BL': r.BL(); break; case 'BD': r.BD(); break;
        case 'TV': r.TV(); break; case 'CMC': r.CMC(); break;
        case 'BD3': r.BD(); r.BD(); r.BD(); break; case 'RD2': r.RD(); r.RD(); break;
        case 'HS': case 'H5': case 'H3': { const h = r.H(); if (name.startsWith('h:') && h.code <= 5) out[name.slice(2)] = h.value; break; }
        default: break;
      }
      if (r.pos > hdrEnd * 8) return {};
    }
  } catch { return {}; }
  return out;
}

/**
 * R13–R2000 DWG'yi kaba ayrıştır. Nesneler ham kayıt (Uint8Array dilimi) olarak dosya sırasıyla tutulur.
 * map: hazır nesne haritası (src/dwg/repair.js: dosyadaki harita bozuk / kesik); verilirse dosyadaki harita okunmaz
 * @returns {{version, bytes, locators, objects: Map<number,{h, at, rec, type, ...}>, order: number[], classes, second, handseed, ...}}
 */
export function parseR2000(input, { headerFields = HEADER_R2000, map: givenMap = null } = {}) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  const version = dwgVersionOf(b);
  if (!R2000_VERSIONS.includes(version)) throw new Error(N_('Bu kap okuyucusu yalnız R13–R2000 (AC1012–AC1015) DWG dosyalarını açar'));
  const n = u32(b, 0x15);
  const locators = [];
  for (let i = 0; i < n; i++) { const o = 0x19 + i * 9; locators.push({ nr: b[o], at: u32(b, o + 1), size: u32(b, o + 5) }); }
  const loc = (nr) => locators.find((l) => l.nr === nr);
  const crcAt = 0x19 + n * 9;
  const fileHeaderCrcOk = (crc16(b, 0, 0, crcAt) ^ (LOCATOR_XOR[n] ?? 0)) === (b[crcAt] | (b[crcAt + 1] << 8));
  const hdr = loc(0), cls = loc(1), om = loc(2);
  if (!hdr || !cls || !om) throw new Error(N_('DWG bölüm konumlayıcıları eksik'));
  const classes = readClasses(b, cls.at);
  const omap = givenMap ? { map: givenMap, crcOk: false, end: Math.min(b.length, om.at + om.size) } : readObjectMap(b, om.at);
  const objects = new Map();
  let crcBad = 0, work = 0;
  for (const [h, at] of omap.map) {
    const p = parseRecord(b, at);
    // Ü7 fuzz: geçerli dosyada kayıtlar çakışmaz (toplam boy ≤ dosya boyu); bozuk harita aynı büyük aralığı binlerce kez
    // gösterirse CRC denetimi karesel büyüyordu (askı)
    if ((work += Math.min(p.len, b.length)) > 2 * b.length + 65536) throw new Error(N_('DWG nesne haritası tutarsız (çakışan nesne kayıtları)'));
    if (!p.crcOk) crcBad++;
    objects.set(h, { h, at, len: p.len, type: p.type, bitsize: p.bitsize, crcOk: p.crcOk, rec: b.subarray(at, at + p.len) });
  }
  const order = [...objects.values()].sort((x, y) => x.at - y.at).map((o) => o.h);
  const firstObj = order.length ? objects.get(order[0]).at : Math.min(om.at, b.length);
  const second = readSecondHeader(b, omap.end);
  const handseed = version === 'AC1015' && headerFields ? handseedSpanWith(headerFields, b, hdr.at) : null;
  const headerHandles = version === 'AC1015' && headerFields ? headerHandlesWith(headerFields, b, hdr.at, hdr.at + hdr.size) : {};
  return {
    version, bytes: b, locators, fileHeaderCrcOk, classes: classes.map, classesCrcOk: classes.crcOk,
    objects, order, objectMapCrcOk: omap.crcOk, objectCrcBad: crcBad,
    regions: { headerAt: hdr.at, headerEnd: hdr.at + hdr.size, classesEnd: cls.at + cls.size, firstObj, mapAt: om.at, mapEnd: omap.end },
    second, handseed, headerHandles,
  };
}

/** Tür numarasını ad/anahtar olarak çöz: yerleşik numara ya da sınıf DXF adı */
export function typeKey(doc, type) { return type >= 500 ? (doc.classes[type]?.dxf || `CLASS${type}`) : type; }

/**
 * Kabı yeniden yaz. changes: {replace: Map<h, Uint8Array kayıt>, add: [{h, rec}], remove: Set<h>, handseed?: number, textSize?: number}
 * Değişmeyen nesneler AYNEN (ham kayıt) kopyalanır; dosya başındaki bölümler (önizleme, AuxHeader, sınıflar) bayt bayt korunur.
 * @returns {{bytes: Uint8Array, stats: {copied, replaced, added, removed}}}
 */
export function writeR2000(doc, changes = {}) {
  const b = doc.bytes;
  const replace = changes.replace || new Map(); const add = changes.add || []; const remove = changes.remove || new Set();
  const R = doc.regions;
  // 1) başlık değişkenleri: yalnız HANDSEED (ve istenirse TEXTSIZE) bitleri değiştirilir (bit ekleme/çıkarma), kalan bitler aynen
  let headerSec = b.subarray(R.headerAt, R.headerEnd);
  const edits = [], ts = doc.handseed?.textSize;
  if (changes.textSize != null) {
    if (!(ts?.value > 0)) throw new Error(N_('DWG başlığında $TEXTSIZE bulunamadı'));
    edits.push({ ...ts, put: (w) => w.BD(changes.textSize) });
  }
  if (changes.handseed != null && doc.handseed && changes.handseed !== doc.handseed.value) edits.push({ ...doc.handseed, put: (w) => w.H(doc.handseed.code, changes.handseed) });
  if (edits.length) headerSec = spliceHeader(b, R.headerAt, edits);
  // 2) önek: dosya başlığı + AuxHeader + önizleme (başlık bölümüne kadar), sınıflar + dolgu (nesnelere kadar)
  const pre = b.subarray(0, R.headerAt);
  const clsAndPad = b.subarray(R.headerEnd, R.firstObj);
  const parts = [pre, headerSec, clsAndPad];
  let pos = pre.length + headerSec.length + clsAndPad.length;
  const shift = headerSec.length - (R.headerEnd - R.headerAt);
  const locs = [];
  const stats = { copied: 0, replaced: 0, added: 0, removed: 0 };
  for (const h of doc.order) {
    if (remove.has(h)) { stats.removed++; continue; }
    const rec = replace.get(h) || doc.objects.get(h).rec;
    if (replace.has(h)) stats.replaced++; else stats.copied++;
    locs.push([h, pos]); parts.push(rec); pos += rec.length;
  }
  for (const a of add) { locs.push([a.h, pos]); parts.push(a.rec); pos += a.rec.length; stats.added++; }
  locs.sort((x, y) => x[0] - y[0]);
  const mapAt = pos;
  const mapBytes = encodeObjectMap(locs);
  parts.push(mapBytes); pos += mapBytes.length;
  // 3) ikinci başlık + geri kalan (şablon/ölçü bölümü). Konumlayıcılar bölge bölge kaydırılır.
  const tailFrom = doc.second ? doc.second.at + doc.second.total : R.mapEnd;
  const tail = b.subarray(tailFrom);
  const relocate = (l, tailAt) => {
    if (l.nr === 0) return { ...l, size: headerSec.length };
    if (l.nr === 2) return { ...l, at: mapAt, size: mapBytes.length };
    if (!l.at || l.at < R.headerAt) return { ...l };
    if (l.at >= tailFrom) return { ...l, at: l.at - tailFrom + tailAt };
    return { ...l, at: l.at + shift };
  };
  const secondAt = pos;
  let locators = doc.locators.map((l) => relocate(l, pos));
  if (doc.second) {
    // BL adres değerlerinin bayt boyu değişebilir: ikinci başlık boyu sabitlenene dek iki geçiş
    let secondBytes = new Uint8Array(0);
    for (let pass = 0; pass < 3; pass++) {
      locators = doc.locators.map((l) => relocate(l, secondAt + secondBytes.length));
      const sh = { ...doc.second,
        // ikinci başlıktaki kayıtlar kendi değerleriyle kaydırılır (örnekte kayıt 4 burada 0/0, dosya başlığında dolu)
        sections: doc.second.sections.map((s) => { if (!s.address && !s.size) return s; const l = relocate({ nr: s.nr, at: s.address, size: s.size }, secondAt + secondBytes.length); return { nr: s.nr, address: l.at, size: l.size }; }),
        handles: doc.second.handles.map((h) => (h.nr === 0 && changes.handseed != null ? { ...h, value: changes.handseed } : h)) };
      const next = writeSecondHeader(sh, secondAt);
      const stable = next.length === secondBytes.length;
      secondBytes = next;
      if (stable) break;
    }
    parts.push(secondBytes); pos += secondBytes.length;
  }
  parts.push(tail); pos += tail.length;
  const out = new Uint8Array(pos);
  let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  const dv = new DataView(out.buffer);
  // AuxHeader (kayıt 5) HANDSEED kopyası: ODA düzeninde 79. bayttaki RL (TDCREATE/TDUPDATE'ten sonra); yalnız eski değere eşitse yazılır.
  // LibreDWG (VoltCAD'in kendi DWG yazıcısı) bölümü nesne haritasının ARDINA koyar ve kopyaya başlıktaki değerin bir fazlasını yazar: orada ikisi de kabul
  // edilir, yeni değer başlıkla aynı yazılır. Sonuç yine save.js'in iki denetiminden (bütün nesneler yeniden okunup karşılaştırılır) geçer.
  const aux = doc.locators.find((l) => l.nr === 5);
  if (changes.handseed != null && doc.handseed && changes.handseed !== doc.handseed.value && aux?.size) {
    // kopya beklenen yerde değilse eski değer dosyada kalırdı: bayat $HANDSEED ile yazılmaz
    const before = aux.at < R.headerAt, after = aux.at >= tailFrom && aux.at + aux.size <= b.length, ahead = aux.size < 83 ? -1 : u32(b, aux.at + 79) - doc.handseed.value;
    const known = b[aux.at] === 0xFF && b[aux.at + 1] === 0x77 && b[aux.at + 2] === 0x01;
    if (!(before && ahead === 0) && !(after && known && (ahead === 0 || ahead === 1))) throw new Error(N_('Dosyanın iç yapısı tanınmadığı için yeni nesne eklenemiyor. Dosyanız değişmedi; çizimi DWG R2000 kopyası, DXF ya da .vcad olarak kaydedebilirsiniz.'));
    dv.setUint32(locators.find((l) => l.nr === 5).at + 79, changes.handseed >>> 0, true);
  }
  // 4) dosya başlığı konumlayıcıları + CRC
  locators.forEach((l, i) => { const o = 0x19 + i * 9; out[o] = l.nr; dv.setUint32(o + 1, l.at >>> 0, true); dv.setUint32(o + 5, l.size >>> 0, true); });
  const n = locators.length; const crcAt = 0x19 + n * 9;
  dv.setUint16(crcAt, crc16(out, 0, 0, crcAt) ^ (LOCATOR_XOR[n] ?? 0), true);
  return { bytes: out, stats };
}

/** Başlık bölümünde alanları yeni değerle değiştir (edits: konum sırasıyla {start, end, put(w)}); bölüm boyu ve CRC yeniden hesaplanır */
function spliceHeader(b, at, edits) {
  const size = u32(b, at + 16);
  const dataStart = (at + 20) * 8; const dataEndBits = (at + 20 + size) * 8;
  const w = new BitWriter(size + 16);
  const copy = (from, to) => { const r = new BitReader(b, from); for (let p = from; p < to; p++) w.bits(r.bits(1), 1); };
  let from = dataStart;
  for (const e of edits) { copy(from, e.start); e.put(w); from = e.end; }
  // kalan bitler: son alandan sonra bölüm sonuna dek (son baytın dolgu bitleri dahil)
  copy(from, dataEndBits);
  w.align();
  // dolgu farkı: eklenen/çıkan bit sayısı 8'in katı değilse son bayt dolgusu büyüyebilir/küçülür (bitler sıfır)
  const data = w.toBytes();
  const out = new Uint8Array(16 + 4 + data.length + 2 + 16);
  out.set(b.subarray(at, at + 16), 0);
  new DataView(out.buffer).setUint32(16, data.length, true);
  out.set(data, 20);
  const crc = crc16(out, 0xC0C1, 16, 20 + data.length);
  out[20 + data.length] = crc & 0xFF; out[21 + data.length] = crc >> 8;
  out.set(b.subarray(at + 20 + size + 2, at + 20 + size + 2 + 16), 22 + data.length);
  return out;
}

// ---------------------------------------------------------------- nesne kaydı düzeyinde (bit) işlemler

/** [from, to) bit aralığını yazıcıya kopyala */
export function copyBits(w, bytes, from, to) {
  const r = new BitReader(bytes, from);
  let p = from;
  while (to - p >= 32) { w.bits(r.bits(32), 32); p += 32; }
  if (to > p) w.bits(r.bits(to - p), to - p);
}

/** Tutamaç başvurusunu çöz (R13+: 2–5 mutlak; 6 +1, 8 −1, A +n, C −n göreli) */
export function absRef(code, value, own) {
  switch (code) { case 6: return own + 1; case 8: return own - 1; case 0xA: return own + value; case 0xC: return own - value; default: return value; }
}

/**
 * Gövde bitlerinden yeni kayıt kur: MS boyut + [veri bitleri (RL bit boyu güncellenir)] + [tutamaç bitleri] + RS CRC.
 * dataWriter: BitWriter (tür BS + RL yer tutucu + tutamaç H + veri); rlPos: RL alanının bit konumu.
 */
export function finishRecord(w, rlPos, handleBits) {
  const dataBits = w.pos;
  const save = w.pos; w.pos = rlPos; w.RL(dataBits); w.pos = save;
  if (handleBits) copyBits(w, handleBits.buf, 0, handleBits.pos);
  w.align();
  const body = w.toBytes();
  const ms = modularShort(body.length);
  const out = new Uint8Array(ms.length + body.length + 2);
  out.set(ms, 0); out.set(body, ms.length);
  const crc = crc16(out, 0xC0C1, 0, ms.length + body.length);
  out[ms.length + body.length] = crc & 0xFF; out[ms.length + body.length + 1] = crc >> 8;
  return out;
}

/**
 * AutoCAD'in DD (varsayılanlı çift) seçimini izleyen yazıcı: yalnız alt 4 bayt farklıysa kod 1 (4 bayt), alt 6 bayt farklıysa
 * kod 2 (6 bayt), aksi halde kod 3 (tam RD). Ortak BitWriter yalnız 0/3 kullanır; yerinde düzenlemede birebir yeniden kodlama için
 * bu sınıf kullanılır (örnek dosyalarda LINE/LWPOLYLINE/MTEXT kodlarının çoğu 1/2).
 */
const F64 = new Float64Array(1); const F64B = new Uint8Array(F64.buffer);
const D64 = new Float64Array(1); const D64B = new Uint8Array(D64.buffer);
export class CanonBitWriter extends BitWriter {
  DD(v, def) {
    F64[0] = +v || 0; D64[0] = +def || 0;
    let hi = 8; while (hi > 0 && F64B[hi - 1] === D64B[hi - 1]) hi--;
    if (hi === 0) { this.BB(0); return; }
    if (hi <= 4) { this.BB(1); for (let i = 0; i < 4; i++) this.RC(F64B[i]); return; }
    if (hi <= 6) { this.BB(2); this.RC(F64B[4]); this.RC(F64B[5]); for (let i = 0; i < 4; i++) this.RC(F64B[i]); return; }
    this.BB(3); for (let i = 0; i < 8; i++) this.RC(F64B[i]);
  }
}

export { hex };
