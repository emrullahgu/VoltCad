// DWG yerinde düzenleme PoC (Ü2.6) — R2010+ (AC1024, AC1027, AC1032) nesne düzeyinde düzenleme (yalnız DEĞİŞTİRME).
// AcDb:AcDbObjects bölümü: RL 0x0DCA + nesne kayıtları; her kayıt: MS boy + UMC tutamaç akışı bit boyu + gövde + RS CRC.
// Gövde: BOT tür, H tutamaç, EED, ortak varlık verisi, türe özgü veri, [R2007+ dize akışı bayrağı], tutamaç akışı (gövdenin son
// "hsize" biti). AcDb:Handles bölümü R2000 nesne haritasıyla aynı biçimdedir (konumlar bölüm başına görelidir).
// Bu PoC'de: LINE uç noktalarının yeniden kodlanması (veri boyu değişebilir) + bölümün yeniden dizilmesi + haritanın yeniden üretimi.
// Ekleme/silme R2004+'ta blok kaydının sahip olunan varlık listesi (BLOCK_HEADER R2004+ biçimi) gerektirir; bu PoC'de YOK.
// Saf modül. Testler: tests/dwg-inplace.test.js
import { BitReader, BitWriter, crc16, readModularShort, readModularChar, modularShort, modularCharU } from '../bits.js';
import { SPECS, Enc, Dec, T } from '../r2000spec.js';
import { parseR2004, writeR2004 } from './r2004file.js';
import { readObjectMap, encodeObjectMap, copyBits, hex, CanonBitWriter } from './r2000file.js';
import { N_, interpolate } from '../../i18n.js';

export const R2010_VERSIONS = ['AC1024', 'AC1027', 'AC1032'];

/** Kayıt başlığı (R2010+) */
export function parseRecord2010(b, at) {
  const ms = readModularShort(b, at); const mc = readModularChar(b, ms.next, false);
  const body = mc.next; const size = ms.value; const end = body + size;
  const r = new BitReader(b, body * 8);
  const bot = r.BB(); const type = bot === 0 ? r.RC() : bot === 1 ? r.RC() + 0x1F0 : r.RS();
  const handle = r.H().value;
  return { at, body, size, hsize: mc.value, end, len: end + 2 - at, type, handle, afterHandleBit: r.pos, crcOk: (b[end] | (b[end + 1] << 8)) === crc16(b, 0xC0C1, at, end) };
}

/** R2010+ ortak varlık verisi: yalnız konum için okunur (ODA §20.4.1; R2013+ ds ikili veri biti dahil) */
export function skipEntityCommon2010(r, version) {
  for (;;) { const n = r.BS(); if (!n) break; r.H(); r.pos += n * 8; } // EED
  if (r.B()) { // önizleme (proxy grafiği): R2010+ BLL boy
    const nb = r.bits(3); let size = 0; for (let i = 0; i < nb; i++) size += r.RC() * 2 ** (8 * i);
    r.pos += size * 8;
  }
  r.BB(); // entmode
  r.BL(); // tepki sayısı
  r.B(); // xdic yok bayrağı
  if (version >= 'AC1027') r.B(); // ds ikili veri var
  const ci = r.BS(); const flags = ci >> 8; // ENC renk
  if (flags & 0x80) r.BL();
  if (flags & 0x20) r.BL();
  r.BD(); r.BB(); r.BB(); r.BB(); r.RC(); // ltscale, ltype, plotstyle, malzeme bayrakları, gölge
  r.B(); r.B(); r.B(); // görsel stil bayrakları (R2010+)
  r.BS(); r.RC(); // görünmez, çizgi kalınlığı
  return r.pos;
}

/**
 * Yerinde düzenleme oturumu (R2010+): kap + nesne dizini. Değişiklikler kayıt düzeyinde birikir.
 */
export class InplaceR2010 {
  constructor(bytes) {
    this.doc = parseR2004(bytes);
    if (!R2010_VERSIONS.includes(this.doc.version)) throw new Error(N_('R2010+ nesne düzenleyicisi yalnız AC1024 / AC1027 / AC1032 dosyalarını açar'));
    this.objSec = this.doc.section('AcDb:AcDbObjects'); this.hSec = this.doc.section('AcDb:Handles');
    if (!this.objSec || !this.hSec) throw new Error(N_('AcDb:AcDbObjects / AcDb:Handles bölümü yok'));
    const m = readObjectMap(this.hSec.data, 0);
    this.mapCrcOk = m.crcOk;
    this.loc = m.map;
    this.replace = new Map();
  }
  record(h) {
    const at = this.loc.get(h); if (at == null) throw new Error(interpolate(N_('Tutamaç bulunamadı: {h}'), { h: hex(h) }));
    return parseRecord2010(this.objSec.data, at);
  }
  /** LINE uç noktalarını değiştir: veri yeniden kodlanır, tutamaç akışı ve dize bayrağı ham kopyalanır */
  modifyLine(h, mutate) {
    const ob = this.objSec.data; const p = this.record(h);
    if (p.type !== T.LINE) throw new Error(interpolate(N_('{h} bir LINE değil'), { h: hex(h) }));
    const r = new BitReader(ob, p.afterHandleBit);
    const lineStart = skipEntityCommon2010(r, this.doc.version);
    const o = {}; const io = new Dec(r, null); SPECS[T.LINE].data(io, o);
    const lineEnd = r.pos;
    const dataEnd = (p.body + p.size) * 8 - p.hsize;
    // güvenlik kapısı: değiştirmeden yeniden kodlama ham bitlerle aynı olmalı
    const same = encodeLine(o);
    if (same.pos !== lineEnd - lineStart || !bitsEqual(same, ob, lineStart)) throw new Error(interpolate(N_('{h}: LINE verisi birebir yeniden kodlanamıyor; düzenleme reddedildi'), { h: hex(h) }));
    const n = structuredClone(o); mutate(n);
    const nw = encodeLine(n);
    // gövde: [tür..ortak] + yeni LINE + [LINE sonu..dataEnd-1) + dolgu + [dize bayrağı biti] + tutamaç akışı
    const w = new BitWriter(p.size + 32);
    copyBits(w, ob, p.body * 8, lineStart);
    copyBits(w, nw.buf, 0, nw.pos);
    copyBits(w, ob, lineEnd, dataEnd - 1);
    const pad = (8 - ((w.pos + 1 + p.hsize) % 8)) % 8;
    for (let i = 0; i < pad; i++) w.B(0);
    copyBits(w, ob, dataEnd - 1, dataEnd);
    copyBits(w, ob, dataEnd, dataEnd + p.hsize);
    const body = w.toBytes();
    const ms = modularShort(body.length); const mc = modularCharU(p.hsize);
    const rec = new Uint8Array(ms.length + mc.length + body.length + 2);
    rec.set(ms, 0); rec.set(mc, ms.length); rec.set(body, ms.length + mc.length);
    const crc = crc16(rec, 0xC0C1, 0, rec.length - 2); rec[rec.length - 2] = crc & 0xFF; rec[rec.length - 1] = crc >> 8;
    this.replace.set(h, rec);
    return { before: o, after: n };
  }
  /** AcDb:AcDbObjects ve AcDb:Handles bölümlerini yeniden kur; değişmeyen kayıtlar ve aradaki baytlar aynen */
  buildSections() {
    const ob = this.objSec.data;
    const order = [...this.loc.entries()].sort((a, b) => a[1] - b[1]);
    const parts = []; let pos = 0; const newLoc = [];
    const first = order.length ? order[0][1] : ob.length;
    parts.push(ob.subarray(0, first)); pos = first;
    for (let i = 0; i < order.length; i++) {
      const [h, at] = order[i]; const p = parseRecord2010(ob, at);
      const rec = this.replace.get(h) || ob.subarray(at, at + p.len);
      newLoc.push([h, pos]); parts.push(rec); pos += rec.length;
      const nextAt = i + 1 < order.length ? order[i + 1][1] : ob.length;
      if (nextAt > at + p.len) { parts.push(ob.subarray(at + p.len, nextAt)); pos += nextAt - at - p.len; }
    }
    const out = new Uint8Array(pos); let k = 0; for (const x of parts) { out.set(x, k); k += x.length; }
    newLoc.sort((a, b) => a[0] - b[0]);
    return { 'AcDb:AcDbObjects': out, 'AcDb:Handles': encodeObjectMap(newLoc) };
  }
  save({ level = 1 } = {}) {
    const t0 = Date.now();
    const secs = this.buildSections();
    const res = writeR2004(this.doc, secs, { level });
    return { ...res, ms: Date.now() - t0 };
  }
}

function encodeLine(o) { const io = new Enc(); io.w = new CanonBitWriter(64); SPECS[T.LINE].data(io, o); return io.w; }
function bitsEqual(w, bytes, from) {
  const r1 = new BitReader(w.buf, 0), r2 = new BitReader(bytes, from);
  for (let i = 0; i < w.pos; i++) if (r1.bits(1) !== r2.bits(1)) return false;
  return true;
}
