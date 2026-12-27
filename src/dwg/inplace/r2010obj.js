// DWG yerinde kayıt (Ü2.6 üretim) — R2010+ (AC1024, AC1027, AC1032) nesne ve bölüm düzeyi yardımcıları.
// Yalnız örnek dosyayla (samples/example_2018.dwg, AC1032) doğrulanmış düzenler kullanılır; doğrulanamayan her durumda işlev
// HATA verir ve çağıran (src/dwg/inplace/save.js) yerinde kaydı bırakıp yedek yazıcıya düşer. Sessiz tahmin yok.
//
// R2007+ bölüm düzeni (AcDb:Header, AcDb:Classes): 16 bayt nöbetçi, RL boy, [R2010+ bakım > 3 ya da R2018+: RL üst boy],
//   "veri" = RL bit boyu + ana bit akışı; dize akışı ana akışın sonundadır (bit boyu alanının konumundan + bit boyu), tutamaç akışı
//   onu izler; ardından RS CRC (tohum 0xC0C1, boy alanından verinin sonuna dek) ve 16 bayt kapanış nöbetçisi.
// R2007+ dize akışı: son bit "dize var" bayrağı; varsa önündeki RS boy (üst bit 1 ise bir RS daha: boy = alt15 | üst << 15),
//   dizeler boydan önce; her dize TU = BS karakter sayısı + RS (UTF-16LE) karakterler.
// R2010+ nesne kaydı: MS boy + UMC tutamaç akışı bit boyu (hsize) + gövde + RS CRC. Gövdenin son hsize biti tutamaç akışıdır;
//   önceki bitler veri (ana akış + dize akışı + bayrak). AutoCAD dolguyu tutamaç akışının sonuna koyar (hsize dolguyu içerir).
// Saf modül (DOM yok). Testler: tests/dwg-inplace-prod.test.js
import { BitReader, BitWriter, crc16, readModularShort, readModularChar, modularShort, modularCharU } from '../bits.js';
import { absRef, copyBits, CanonBitWriter, hex } from './r2000file.js';
import { SPECS, Enc, T } from '../r2000spec.js';
import { N_, interpolate } from '../../i18n.js';

const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const w32 = (b, o, v) => { v >>>= 0; b[o] = v & 0xFF; b[o + 1] = (v >>> 8) & 0xFF; b[o + 2] = (v >>> 16) & 0xFF; b[o + 3] = v >>> 24; };
const err = (tpl, p) => new Error(p ? interpolate(tpl, p) : tpl);

/** Bölümde "üst boy" RL alanı var mı (LibreDWG kuralı: R2010+ bakım sürümü > 3 ya da R2018+) */
export const hasHiSize = (version, maint) => version >= 'AC1032' || (version >= 'AC1024' && (maint | 0) > 3);

/** Dosyanın bakım sürümü (düz başlık 0x0B) */
export const maintOf = (bytes) => bytes[0x0B] | 0;

// ---------------------------------------------------------------- dize akışı

/** Dize akışını konumla: endBit = verinin (bayrak dahil) bittiği bit. Bayrak 0 ise null. → {r: BitReader, start, sizeAt} */
export function stringStream(buf, endBit) {
  const r = new BitReader(buf, endBit - 1);
  if (!r.B()) return null;
  let p = endBit - 1 - 16; r.pos = p; let size = r.RS();
  if (size & 0x8000) { p -= 16; r.pos = p; const hi = r.RS(); size = (size & 0x7FFF) | (hi << 15); }
  const start = p - size;
  if (start < 0) throw err(N_('R2007+ dize akışı bozuk'));
  return { r: new BitReader(buf, start), start, sizeAt: p };
}

/** TU (R2007+): BS karakter sayısı + UTF-16LE */
export function readTU(r) {
  const n = r.BS(); let s = '';
  for (let i = 0; i < n; i++) { const c = r.RS(); if (c) s += String.fromCharCode(c); }
  return s;
}

// ---------------------------------------------------------------- bölüm düzeni (AcDb:Header, AcDb:Classes)

/** R2007+ bölüm düzeni → {dataFrom (bayt: bit boyu RL'si), mainStart (bit), strEnd (bit), size, bitsize, crcAt, crcOk} */
export function sectionLayout(data, version, maint) {
  const hi = hasHiSize(version, maint);
  const dataFrom = hi ? 24 : 20;
  const size = u32(data, 16);
  if (hi && u32(data, 20)) throw err(N_('4 GB üstü bölüm desteklenmiyor'));
  const bitsize = u32(data, dataFrom);
  const crcAt = dataFrom + size;
  if (crcAt + 2 > data.length || bitsize > size * 8) throw err(N_('R2007+ bölüm boyu tutarsız'));
  const crcOk = (data[crcAt] | (data[crcAt + 1] << 8)) === crc16(data, 0xC0C1, 16, crcAt);
  return { hi, dataFrom, mainStart: (dataFrom + 4) * 8, strEnd: dataFrom * 8 + bitsize, size, bitsize, crcAt, crcOk };
}

/**
 * AcDb:Classes (R2007+) → {byNum: {num: {num, dxf, cpp, app, proxyFlags, entity}}, max}. Sınıf adları dize akışından okunur.
 * Numaralar 500'den ardışık olmalı (doğrulama); değilse hata.
 */
export function parseClasses2010(data, version, maint) {
  const L = sectionLayout(data, version, maint);
  if (!L.crcOk) throw err(N_('AcDb:Classes CRC hatalı'));
  const ss = stringStream(data, L.strEnd);
  if (!ss) throw err(N_('AcDb:Classes dize akışı yok'));
  const r = new BitReader(data, L.mainStart);
  const max = r.BS(); r.RC(); r.RC(); r.B();
  const byNum = {};
  for (let i = 500; i <= max; i++) {
    const num = r.BS(); const proxyFlags = r.BS();
    const app = readTU(ss.r), cpp = readTU(ss.r), dxf = readTU(ss.r);
    r.B(); const itemClassId = r.BS();
    r.BL(); r.BL(); r.BL(); r.BL(); r.BL(); // örnek sayısı, dwg sürümü, bakım sürümü, 2 bilinmeyen
    if (num !== i || r.pos > L.strEnd) throw err(N_('AcDb:Classes çözülemedi (beklenmeyen sınıf numarası)'));
    byNum[num] = { num, proxyFlags, app, cpp, dxf, entity: itemClassId === 0x1F2 };
  }
  return { byNum, max };
}

// ---------------------------------------------------------------- başlık değişkenleri: HANDSEED

/**
 * AcDb:Header (R2007+) içinde HANDSEED alanını bul. Alan sırası ODA Open Design Specification v5.4.1 §9 (R2004+ dalı; R2007+'ta
 * dizeler dize akışında, tutamaçlar tutamaç akışında, HANDSEED ise ana akıştadır) — AC1032 örnek dosyasıyla doğrulandı.
 * @returns {{start, end, value, code, layout}}  start/end: bit konumları (bölüm verisi içinde)
 */
export function locateHandseed2010(data, version, maint) {
  const L = sectionLayout(data, version, maint);
  if (!L.crcOk) throw err(N_('AcDb:Header CRC hatalı'));
  const r = new BitReader(data, L.mainStart);
  if (version >= 'AC1027') { const n = r.bits(3); r.pos += n * 8; } // REQUIREDVERSIONS (BLL)
  for (let i = 0; i < 4; i++) r.BD();
  r.BL(); r.BL();
  for (let i = 0; i < 21; i++) r.B();
  for (let i = 0; i < 8; i++) r.BS();
  for (let i = 0; i < 3; i++) r.BL();
  for (let i = 0; i < 19; i++) r.BS();
  let textSize = null;
  for (let i = 0; i < 21; i++) { const at = r.pos, v = r.BD(); if (i === 1) textSize = { start: at, end: r.pos, value: v }; } // LTSCALE, TEXTSIZE, …
  for (let i = 0; i < 4; i++) r.BL(); // TDCREATE, TDUPDATE
  for (let i = 0; i < 3; i++) r.BL();
  for (let i = 0; i < 4; i++) r.BL(); // TDINDWG, TDUSRTIMER
  r.BS(); r.BL(); r.RC(); // CECOLOR (R2004+ CMC; ad/kitap dizeleri dize akışında)
  const start = r.pos; const h = r.H();
  if (h.code !== 0 || r.pos > L.strEnd) throw err(N_('AcDb:Header içinde HANDSEED bulunamadı'));
  return { start, end: r.pos, value: h.value, code: h.code, textSize, layout: L };
}

/**
 * HANDSEED'i yeni değerle değiştir. Değer bayt sayısı değişirse sonraki tüm bitler tam bayt kayar (dize ve tutamaç akışı bütün
 * kalır); boy, bit boyu ve CRC yeniden yazılır. Dönen bölüm yeniden çözülüp değer doğrulanır.
 */
export function spliceHandseed2010(data, version, maint, value) {
  const span = locateHandseed2010(data, version, maint);
  const out = splice2010(data, span.layout, span, (w) => w.H(0, value));
  if (locateHandseed2010(out, version, maint).value !== value) throw err(N_('HANDSEED yazımı doğrulanamadı'));
  return out;
}
/** Başlıktaki TEXTSIZE. BD ya 2 ya 66 bittir: kayma her zaman tam bayttır */
export function spliceTextSize2010(data, version, maint, value) {
  const at = locateHandseed2010(data, version, maint), was = at.textSize;
  if (!(was?.value > 0)) throw err(N_('DWG başlığında $TEXTSIZE bulunamadı'));
  const out = splice2010(data, at.layout, was, (w) => w.BD(value)), now = locateHandseed2010(out, version, maint);
  if (now.textSize.value !== value || now.value !== at.value) throw err(N_('DWG başlığında $TEXTSIZE bulunamadı'));
  return out;
}
function splice2010(data, L, span, put) {
  const w = new BitWriter(data.length + 16);
  copyBits(w, data, 0, span.start);
  put(w);
  const delta = w.pos - span.end; // 8'in katı
  copyBits(w, data, span.end, (L.crcAt) * 8);
  if (delta % 8) throw err(N_('HANDSEED kayması bayt katı değil'));
  const body = w.toBytes(); // crcAt + delta/8 bayt
  const nb = delta / 8;
  const out = new Uint8Array(data.length + nb);
  out.set(body.subarray(0, L.crcAt + nb), 0);
  w32(out, 16, L.size + nb);
  w32(out, L.dataFrom, L.bitsize + delta);
  const crcAt = L.crcAt + nb;
  const crc = crc16(out, 0xC0C1, 16, crcAt);
  out[crcAt] = crc & 0xFF; out[crcAt + 1] = crc >> 8;
  out.set(data.subarray(L.crcAt + 2), crcAt + 2);
  return out;
}

/** AuxHeader'daki HANDSEED kopyası (RL): bilinen konumlardan (R2018: 85, R2000 düzeni: 79) eski değere eşit olan güncellenir */
export function patchAuxHandseed(aux, oldValue, value, offsets = [85, 79]) {
  for (const o of offsets) {
    if (o + 4 <= aux.length && u32(aux, o) === oldValue) { const out = aux.slice(); w32(out, o, value); return { data: out, offset: o }; }
  }
  return { data: aux, offset: -1 };
}

// ---------------------------------------------------------------- nesne kaydı

/** Kayıt başlığı (R2010+). crcOk yalnız okununca hesaplanır (her ayrıştırmada kaydın tamamını taramak ölçeklemeyi bozar). */
export function parseRecord2010(b, at) {
  const ms = readModularShort(b, at); const mc = readModularChar(b, ms.next, false);
  const body = mc.next; const size = ms.value; const end = body + size;
  const r = new BitReader(b, body * 8);
  const bot = r.BB(); const type = bot === 0 ? r.RC() : bot === 1 ? r.RC() + 0x1F0 : r.RS();
  const handle = r.H().value;
  return { at, body, size, hsize: mc.value, end, len: end + 2 - at, type, handle, afterHandleBit: r.pos,
    dataEnd: end * 8 - mc.value, get crcOk() { return (b[end] | (b[end + 1] << 8)) === crc16(b, 0xC0C1, at, end); } };
}

/** Gövdeden kayıt kur: veri bitleri (tür, tutamaç, … dize akışı, bayrak) + tutamaç bitleri → MS + UMC + gövde + CRC */
export function assembleRecord2010(dataW, handleW) {
  const D = dataW.pos; const total = D + handleW.pos;
  const size = (total + 7) >>> 3; const hsize = size * 8 - D;
  const w = new BitWriter(size + 8);
  copyBits(w, dataW.buf, 0, D); copyBits(w, handleW.buf, 0, handleW.pos);
  while (w.pos & 7) w.B(1); // AutoCAD tutamaç akışı dolgusunu 1 bitleriyle yazar (örnek dosyadaki LINE kayıtları)
  const body = w.toBytes();
  const ms = modularShort(size); const mc = modularCharU(hsize);
  const rec = new Uint8Array(ms.length + mc.length + size + 2);
  rec.set(ms, 0); rec.set(mc, ms.length); rec.set(body, ms.length + mc.length);
  const crc = crc16(rec, 0xC0C1, 0, rec.length - 2); rec[rec.length - 2] = crc & 0xFF; rec[rec.length - 1] = crc >> 8;
  return rec;
}

/** Ortak nesne verisi (R2010+): EED, tepki sayısı, uzantı sözlüğü yok bayrağı, [R2013+ ds bayrağı] */
export function objectCommon2010(r, version) {
  let eed = 0;
  for (;;) { const n = r.BS(); if (!n) break; r.H(); r.pos += n * 8; eed++; }
  const numReactors = r.BL(); const noXdic = r.B(); const ds = version >= 'AC1027' ? r.B() : 0;
  return { eed, numReactors, noXdic, ds };
}

/** Ortak varlık verisi (R2010+; ODA §20.4.1, R2013 ds biti dahil) — değerleriyle */
export function entityCommon2010(r, version) {
  let eed = 0;
  for (;;) { const n = r.BS(); if (!n) break; r.H(); r.pos += n * 8; eed++; }
  const picture = r.B();
  if (picture) { const nb = r.bits(3); let size = 0; for (let i = 0; i < nb; i++) size += r.RC() * 2 ** (8 * i); r.pos += size * 8; }
  const entmode = r.BB(); const numReactors = r.BL(); const noXdic = r.B(); const ds = version >= 'AC1027' ? r.B() : 0;
  const ci = r.BS(); const cflags = ci >> 8; let rgb = 0, transp = 0;
  if (cflags & 0x80) rgb = r.BL();
  if (cflags & 0x20) transp = r.BL();
  const ltscale = r.BD(); const ltflags = r.BB(); const psflags = r.BB(); const mflags = r.BB(); const shadow = r.RC();
  const fullVs = r.B(), faceVs = r.B(), edgeVs = r.B();
  const invisible = r.BS(); const lw = r.RC();
  return { eed, picture, entmode, numReactors, noXdic, ds, ci, cflags, rgb, transp, ltscale, ltflags, psflags, mflags, shadow, fullVs, faceVs, edgeVs, invisible, lw, end: r.pos };
}

/** Tutamaç akışından n başvuru oku → [{code, value, abs, bits: [s, e]}] */
export function readRefs(b, fromBit, n, own, limitBit) {
  const r = new BitReader(b, fromBit); const out = [];
  for (let i = 0; i < n; i++) {
    const s = r.pos; const h = r.H();
    if (r.pos > limitBit) throw err(N_('Nesne kimliği (handle) akışı taştı'));
    out.push({ code: h.code, value: h.value, abs: absRef(h.code, h.value, own), bits: [s, r.pos] });
  }
  return { refs: out, pos: r.pos };
}

/** Varlığın ortak tutamaçlarının başı: [sahip (entmode 0)], tepkiler, [uzantı sözlüğü], katman → {owner, layer, refs} */
export function entityHandles2010(b, p, c) {
  const lim = p.end * 8;
  const n = (c.entmode === 0 ? 1 : 0) + c.numReactors + (c.noXdic ? 0 : 1) + 1;
  const { refs } = readRefs(b, p.dataEnd, n, p.handle, lim);
  return { owner: c.entmode === 0 ? refs[0].abs : 0, layer: refs[refs.length - 1].abs, refs };
}

// ---------------------------------------------------------------- BLOCK_HEADER (R2007+)

/**
 * BLOCK_HEADER kaydını çöz (R2007+ düzeni, AC1032 ile doğrulandı): ad (dize akışı), bayraklar, sahip olunan varlık sayısı (BL) ve
 * tutamaç akışındaki sahiplik listesi. Doğrulama: liste öncesi BLOCK, sonrası ENDBLK nesnesi olmalı (typeOf ile denetlenir).
 * @param {(h:number)=>number} typeOf tutamaç → nesne türü (yoksa -1)
 */
export function parseBlockHeader2010(b, at, version, typeOf) {
  const p = parseRecord2010(b, at);
  if (p.type !== T.BLOCK_HEADER) throw err(N_('{h} bir BLOCK_HEADER değil'), { h: hex(p.handle) });
  const r = new BitReader(b, p.afterHandleBit);
  const c = objectCommon2010(r, version);
  const flagsAt = r.pos;
  const xrefRef = r.B(), xdep = r.B(), anonymous = r.B(), hasAttribs = r.B(), isXref = r.B(), overlaid = r.B(); r.B(); // loaded
  const countAt = r.pos;
  const owned = (!isXref && !overlaid) ? r.BL() : 0;
  const countEnd = r.pos;
  let name = '';
  try { const ss = stringStream(b, p.dataEnd); if (ss) name = readTU(ss.r); } catch { /* ad okunamadı */ }
  const lim = p.end * 8;
  const pre = readRefs(b, p.dataEnd, 1 + c.numReactors + (c.noXdic ? 0 : 1) + 2, p.handle, lim); // sahip, tepkiler, xdic, xref (boş), BLOCK
  const blockRef = pre.refs[pre.refs.length - 1];
  const list = readRefs(b, pre.pos, Math.max(0, owned), p.handle, lim);
  const endRef = readRefs(b, list.pos, 1, p.handle, lim).refs[0];
  if (owned < 0 || typeOf(blockRef.abs) !== T.BLOCK || typeOf(endRef.abs) !== T.ENDBLK) {
    throw err(N_('{h} blok kaydı R2007+ düzenine uymuyor (BLOCK/ENDBLK doğrulanamadı); yerinde düzenleme reddedildi'), { h: hex(p.handle) });
  }
  return { p, common: c, flagsAt, xrefRef, xdep, anonymous, hasAttribs, isXref, overlaid, countAt, countEnd, owned, name,
    xdic: c.noXdic ? 0 : pre.refs[1 + c.numReactors].abs, listStart: pre.pos, listEnd: list.pos, entities: list.refs, endblk: endRef.abs };
}

/** Sahiplik listesini değiştir (ekle/çıkar) → yeni kayıt. Veri: yalnız BL sayısı yeniden yazılır; tutamaçlar: değişmeyenler ham */
export function rewriteBlockOwned2010(b, bh, { add = [], remove = new Set() } = {}) {
  const p = bh.p;
  if (bh.isXref || bh.overlaid) throw err(N_('Dış referans bloğunda sahiplik listesi yok'));
  const kept = bh.entities.filter((e) => !remove.has(e.abs));
  if (kept.length + remove.size !== bh.entities.length && remove.size) {
    const miss = [...remove].filter((h) => !bh.entities.some((e) => e.abs === h));
    if (miss.length) throw err(N_('{h} varlığı blok kaydının sahiplik listesinde yok'), { h: hex(miss[0]) });
  }
  const n = kept.length + add.length;
  const dw = new BitWriter(p.size + 16);
  copyBits(dw, b, p.body * 8, bh.countAt);
  dw.BL(n);
  copyBits(dw, b, bh.countEnd, p.dataEnd);
  const hw = new BitWriter(64);
  copyBits(hw, b, p.dataEnd, bh.listStart);
  for (const e of kept) copyBits(hw, b, e.bits[0], e.bits[1]);
  for (const h of add) hw.H(3, h);
  copyBits(hw, b, bh.listEnd, p.end * 8);
  return assembleRecord2010(dw, hw);
}

// ---------------------------------------------------------------- yeni LINE (R2010+)

const byteLen = (v) => { let n = 0; while (v > 0) { n++; v = Math.floor(v / 256); } return n; };
/**
 * Başvuruyu AutoCAD gibi en kısa biçimde yaz: mutlak kod (code) ya da göreli 6 (+1), 8 (−1), A (+n), C (−n) — göreli biçim
 * yalnız daha kısaysa (örnek dosyada blok içi LINE'ların sahip başvurusu C koduyla yazılmış).
 */
export function writeRefShort(hw, code, target, own) {
  if (!target) { hw.H(code, 0); return; }
  const abs = byteLen(target);
  if (target === own + 1) { hw.H(6, 0); return; }
  if (target === own - 1) { hw.H(8, 0); return; }
  const d = Math.abs(target - own);
  if (byteLen(d) < abs) { hw.H(target > own ? 0xA : 0xC, d); return; }
  hw.H(code, target);
}

/**
 * LINE kaydı kodla (R2010+). Ortak veri AutoCAD'in örnek dosyadaki varsayılanlarıyla: EED yok, önizleme yok, tepki yok, uzantı
 * sözlüğü yok, renk ByLayer (256) ya da ACI, çizgi tipi/çizim stili/malzeme ByLayer, ölçek 1, gölge 0, görsel stil yok, görünür,
 * kalınlık ByLayer (29). entmode 2 model uzayı (sahip yazılmaz), 0 diğer bloklar (sahip H4).
 */
export function encodeLine2010({ handle, version, entmode = 2, owner = 0, layer, color = 256, p1, p2, thickness = 0, extrusion = { x: 0, y: 0, z: 1 } }) {
  if (!layer) throw err(N_('Katman tanıtıcısı belirlenemedi'));
  if (!(color === 256 || color === 0 || (color >= 1 && color <= 255))) throw err(N_('Desteklenmeyen renk: {c}'), { c: color });
  const io = new Enc(); io.w = new CanonBitWriter(128); const w = io.w;
  w.BB(0); w.RC(T.LINE); w.H(0, handle);
  w.BS(0); // EED yok
  w.B(0); // önizleme yok
  w.BB(entmode); w.BL(0); w.B(1); if (version >= 'AC1027') w.B(0);
  w.BS(color); w.BD(1); w.BB(0); w.BB(0); w.BB(0); w.RC(0);
  w.B(0); w.B(0); w.B(0); w.BS(0); w.RC(29);
  SPECS[T.LINE].data(io, { p1, p2, thickness, extrusion });
  w.B(0); // R2007+ dize akışı yok
  const hw = new BitWriter(32);
  if (entmode === 0) writeRefShort(hw, 4, owner, handle);
  hw.H(5, layer);
  return assembleRecord2010(w, hw);
}

/** LINE uç noktalarını oku (R2010+) — doğrulama ve kendi kendini sınama için */
export function readLine2010(b, at, version) {
  const p = parseRecord2010(b, at);
  if (p.type !== T.LINE) return null;
  const r = new BitReader(b, p.afterHandleBit);
  const c = entityCommon2010(r, version);
  const zz = r.B(); const x1 = r.RD(); const x2 = r.DD(x1); const y1 = r.RD(); const y2 = r.DD(y1);
  let z1 = 0, z2 = 0; if (!zz) { z1 = r.RD(); z2 = r.DD(z1); }
  const thickness = r.BT(); const extrusion = r.BE();
  return { p, c, p1: { x: x1, y: y1, z: z1 }, p2: { x: x2, y: y2, z: z2 }, thickness, extrusion };
}
