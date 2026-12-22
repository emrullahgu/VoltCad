// DWG yerinde kayıt (Ü2.6) — R2010+ (AC1024, AC1027, AC1032) nesne düzeyinde düzenleme: değiştir (LINE), ekle (LINE), sil.
// AcDb:AcDbObjects bölümü: RL 0x0DCA + nesne kayıtları; her kayıt: MS boy + UMC tutamaç akışı bit boyu + gövde + RS CRC.
// Gövde: BOT tür, H tutamaç, EED, ortak varlık verisi, türe özgü veri, [R2007+ dize akışı bayrağı], tutamaç akışı (gövdenin son
// "hsize" biti). AcDb:Handles bölümü R2000 nesne haritasıyla aynı biçimdedir (konumlar bölüm başına görelidir).
// Ekleme/silme (üretim adımı): R2004+'ta varlık zinciri yoktur; blok kaydı (BLOCK_HEADER) sahip olduğu varlıkları BL sayı + tutamaç
// listesiyle tutar (r2010obj.js parseBlockHeader2010). Yeni tutamaç AcDb:Header'daki $HANDSEED'den alınır; $HANDSEED ve AuxHeader
// kopyası güncellenir. Değişmeyen her nesne kaydı ve diğer bütün bölümler bayt bayt aynı kalır.
// Saf modül. Testler: tests/dwg-inplace.test.js, tests/dwg-inplace-prod.test.js
import { BitReader, BitWriter, crc16, modularShort, modularCharU } from '../bits.js';
import { SPECS, Enc, Dec, T } from '../r2000spec.js';
import { parseR2004, writeR2004 } from './r2004file.js';
import { readObjectMap, encodeObjectMap, copyBits, hex, CanonBitWriter } from './r2000file.js';
import {
  parseRecord2010, maintOf, locateHandseed2010, spliceHandseed2010, patchAuxHandseed, parseClasses2010, entityCommon2010,
  entityHandles2010, parseBlockHeader2010, rewriteBlockOwned2010, encodeLine2010, readRefs,
} from './r2010obj.js';
import { N_, interpolate } from '../../i18n.js';

export { parseRecord2010 };
export const R2010_VERSIONS = ['AC1024', 'AC1027', 'AC1032'];
/** R2010+'ta silinebilen basit varlık türleri (alt varlığı, bağlı bloğu ya da gömülü nesnesi olmayanlar) */
export const R2010_DELETABLE = new Set([T.TEXT, T.ARC, T.CIRCLE, T.LINE, T.POINT, T['3DFACE'], T.SOLID, T.TRACE, T.ELLIPSE, T.SPLINE, T.RAY, T.XLINE, T.MTEXT, T.LWPOLYLINE]);
const msg = (tpl, p) => interpolate(tpl, p);

/** R2010+ ortak varlık verisi: yalnız konum için okunur (ODA §20.4.1; R2013+ ds ikili veri biti dahil) */
export function skipEntityCommon2010(r, version) { return entityCommon2010(r, version).end; }

/**
 * Yerinde düzenleme oturumu (R2010+): kap + nesne dizini. Değişiklikler kayıt düzeyinde birikir; save() kabı yeniden yazar.
 */
export class InplaceR2010 {
  constructor(bytes) {
    this.doc = parseR2004(bytes);
    if (!R2010_VERSIONS.includes(this.doc.version)) throw new Error(N_('R2010+ nesne düzenleyicisi yalnız AC1024 / AC1027 / AC1032 dosyalarını açar'));
    this.version = this.doc.version; this.maint = maintOf(this.doc.bytes);
    this.objSec = this.doc.section('AcDb:AcDbObjects'); this.hSec = this.doc.section('AcDb:Handles');
    if (!this.objSec || !this.hSec) throw new Error(N_('AcDb:AcDbObjects / AcDb:Handles bölümü yok'));
    const m = readObjectMap(this.hSec.data, 0);
    this.mapCrcOk = m.crcOk;
    this.loc = m.map;
    this.replace = new Map(); this.add = []; this.remove = new Set();
    this.log = [];
    this._hs = undefined; this._classes = undefined; this._blocks = null;
  }
  /** $HANDSEED (AcDb:Header); çözülemezse null (ekleme yapılamaz) */
  get handseedInfo() {
    if (this._hs === undefined) {
      try {
        const hdr = this.doc.section('AcDb:Header');
        this._hs = hdr ? locateHandseed2010(hdr.data, this.version, this.maint) : null;
        const max = Math.max(0, ...this.loc.keys());
        if (this._hs && this._hs.value <= max) this._hs = null; // tutarsız: en büyük tutamaçtan küçük
      } catch { this._hs = null; }
      this.handseed = this._hs ? this._hs.value : 0;
    }
    return this._hs;
  }
  /** Sınıf tablosu (R2007+ AcDb:Classes); çözülemezse null */
  get classes() {
    if (this._classes === undefined) {
      try { this._classes = parseClasses2010(this.doc.section('AcDb:Classes').data, this.version, this.maint).byNum; } catch { this._classes = null; }
    }
    return this._classes;
  }
  /** Geçerli kayıt konumu: {b, at} (değişmiş / eklenmiş kayıt ya da özgün bölüm) */
  cur(h) {
    if (this.remove.has(h)) return null;
    if (this.replace.has(h)) return { b: this.replace.get(h), at: 0 };
    const a = this.add.find((x) => x.h === h); if (a) return { b: a.rec, at: 0 };
    const at = this.loc.get(h); return at == null ? null : { b: this.objSec.data, at };
  }
  /** Geçerli kayıt başlığı */
  record(h) {
    const c = this.cur(h);
    if (!c) throw new Error(interpolate(N_('Tutamaç bulunamadı: {h}'), { h: hex(h) }));
    return parseRecord2010(c.b, c.at);
  }
  typeOf(h) { const c = this.cur(h); return c ? parseRecord2010(c.b, c.at).type : -1; }
  put(h, rec) { const a = this.add.find((x) => x.h === h); if (a) a.rec = rec; else this.replace.set(h, rec); this._blocks = null; }
  /** Tüm blok kayıtları (geçerli durum): [{h, ...parseBlockHeader2010}] */
  blocks() {
    if (this._blocks) return this._blocks;
    const out = []; const typeOf = (x) => this.typeOf(x);
    const hs = [...this.loc.keys(), ...this.add.map((a) => a.h)].filter((h) => !this.remove.has(h));
    for (const h of hs) {
      const c = this.cur(h); if (!c) continue;
      if (parseRecord2010(c.b, c.at).type !== T.BLOCK_HEADER) continue;
      out.push({ h, ...parseBlockHeader2010(c.b, c.at, this.version, typeOf) });
    }
    this._blocks = out;
    return out;
  }
  block(h) { return this.blocks().find((x) => x.h === h) || null; }
  /** Model uzayı blok kaydı (ada göre, tek olmalı) */
  modelSpace() {
    const ms = this.blocks().filter((x) => x.name.toUpperCase() === '*MODEL_SPACE');
    if (ms.length !== 1) throw new Error(N_('Model uzayı blok kaydı belirlenemedi'));
    return ms[0].h;
  }
  /** Varlığın sahibi olan blok: sahiplik listesinde onu taşıyan tek blok kaydı */
  ownerBlock(h) {
    const own = this.blocks().filter((x) => x.entities.some((e) => e.abs === h));
    if (own.length !== 1) throw new Error(msg(N_('{h} varlığının sahibi olan blok kaydı bulunamadı'), { h: hex(h) }));
    return own[0];
  }
  /** Blok kaydının uzantı sözlüğüne bağlı çizim sırası tablosu (SORTENTSTABLE) var mı? Sınıflar çözülemezse güvenli yanıt: var. */
  hasSortents(bh) {
    if (!bh.xdic) return false;
    const cls = this.classes;
    if (!cls) return true;
    const nums = new Set(Object.values(cls).filter((c) => String(c.dxf).toUpperCase() === 'SORTENTSTABLE').map((c) => c.num));
    if (!nums.size) return false;
    for (const h of this.loc.keys()) {
      const c = this.cur(h); if (!c) continue;
      const p = parseRecord2010(c.b, c.at);
      if (!nums.has(p.type)) continue;
      try { const { refs } = readRefs(c.b, p.dataEnd, 1, h, p.end * 8); if (refs[0].abs === bh.xdic) return true; } catch { return true; }
    }
    return false;
  }
  /** Değişiklikleri hep-ya-hiç uygula */
  atomic(fn) {
    this.handseedInfo;
    const snap = { replace: new Map(this.replace), add: this.add.map((a) => ({ ...a })), remove: new Set(this.remove), handseed: this.handseed, log: this.log.length };
    try { return fn(); } catch (err) {
      this.replace = snap.replace; this.add = snap.add; this.remove = snap.remove; this.handseed = snap.handseed; this.log.length = snap.log; this._blocks = null;
      throw err;
    }
  }
  /** LINE uç noktalarını değiştir: veri yeniden kodlanır, ortak veri, tutamaç akışı ve dize bayrağı ham kopyalanır */
  modifyLine(h, mutate) {
    const c = this.cur(h); if (!c) throw new Error(interpolate(N_('Tutamaç bulunamadı: {h}'), { h: hex(h) }));
    const ob = c.b; const p = parseRecord2010(ob, c.at);
    if (p.type !== T.LINE) throw new Error(interpolate(N_('{h} bir LINE değil'), { h: hex(h) }));
    const r = new BitReader(ob, p.afterHandleBit);
    const lineStart = skipEntityCommon2010(r, this.version);
    const o = {}; const io = new Dec(r, null); SPECS[T.LINE].data(io, o);
    const lineEnd = r.pos;
    const dataEnd = p.dataEnd;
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
    this.put(h, rec);
    this.log.push({ op: 'modify', h });
    return { before: o, after: n };
  }
  /**
   * Yeni LINE ekle (varsayılan model uzayı). layer: katman tutamacı (verilmezse bloğun son varlığının katmanı). Kâğıt uzayı
   * düzenlerine (*Paper_Space…) ekleme reddedilir: R2007+ başlığındaki $PAPER_SPACE tutamacı bu sürümde çözülmüyor.
   * Kodlayıcı kapısı: dosyada sade bir LINE varsa önce o, aynı kodlayıcıyla birebir yeniden üretilmelidir.
   */
  addLine(p1, p2, { block = 0, layer = 0, color = 256 } = {}) {
    if (!this.handseedInfo) throw new Error(N_('$HANDSEED çözülemedi; ekleme yapılamaz'));
    const ms = this.modelSpace();
    const blk = block || ms;
    const bh = this.block(blk);
    if (!bh) throw new Error(msg(N_('{h} bir blok kaydı (BLOCK_HEADER) değil; ekleme yapılamadı'), { h: hex(blk) }));
    if (blk !== ms && /^\*PAPER_SPACE/i.test(bh.name)) throw new Error(N_('Kâğıt uzayına ekleme bu sürümde yok'));
    if (bh.isXref || bh.overlaid) throw new Error(N_('Dış başvuru bloğuna ekleme yapılamaz'));
    let lay = layer;
    if (!lay) {
      const last = bh.entities.at(-1)?.abs;
      if (last) { const c = this.cur(last); const p = parseRecord2010(c.b, c.at); const cc = entityCommon2010(new BitReader(c.b, p.afterHandleBit), this.version); lay = entityHandles2010(c.b, p, cc).layer; }
    }
    if (!lay || this.typeOf(lay) !== T.LAYER) throw new Error(N_('Katman tutamacı belirlenemedi'));
    this.encoderGate();
    return this.atomic(() => {
      const h = this.handseed++;
      if (this.cur(h) || this.loc.has(h)) throw new Error(msg(N_('Yeni tutamaç {h} zaten kullanılıyor'), { h: hex(h) }));
      const rec = encodeLine2010({ handle: h, version: this.version, entmode: blk === ms ? 2 : 0, owner: blk, layer: lay, color, p1, p2 });
      this.add.push({ h, rec }); this._blocks = null;
      const cb = this.cur(blk); const cur = parseBlockHeader2010(cb.b, cb.at, this.version, (x) => this.typeOf(x));
      this.put(blk, rewriteBlockOwned2010(cb.b, cur, { add: [h] }));
      this.log.push({ op: 'add', h, type: 'LINE' });
      return h;
    });
  }
  /** Kodlayıcı kapısı: dosyadaki ilk sade LINE kaydı encodeLine2010 ile bayt bayt yeniden üretilebiliyor mu? (yoksa denetim atlanır) */
  encoderGate() {
    if (this._gate !== undefined) { if (this._gate === false) throw new Error(N_('LINE kodlayıcısı bu dosyanın kayıtlarını birebir üretmiyor; ekleme reddedildi')); return; }
    this._gate = true;
    const ob = this.objSec.data;
    for (const [h, at] of this.loc) {
      const p = parseRecord2010(ob, at);
      if (p.type !== T.LINE) continue;
      const r = new BitReader(ob, p.afterHandleBit); const c = entityCommon2010(r, this.version);
      if (c.eed || c.picture || c.numReactors || !c.noXdic || c.ci > 256 || c.ltscale !== 1 || c.ltflags || c.psflags || c.mflags || c.shadow || c.fullVs || c.faceVs || c.edgeVs || c.invisible || c.lw !== 29 || c.ds) continue;
      const o = {}; SPECS[T.LINE].data(new Dec(r, null), o);
      const hh = entityHandles2010(ob, p, c);
      const rec = encodeLine2010({ handle: h, version: this.version, entmode: c.entmode, owner: hh.owner, layer: hh.layer, color: c.ci, p1: o.p1, p2: o.p2, thickness: o.thickness, extrusion: o.extrusion });
      const orig = ob.subarray(at, at + p.len);
      this._gate = rec.length === orig.length && rec.every((x, i) => x === orig[i]);
      break;
    }
    if (!this._gate) throw new Error(N_('LINE kodlayıcısı bu dosyanın kayıtlarını birebir üretmiyor; ekleme reddedildi'));
  }
  /**
   * Basit varlığı sil (R2010_DELETABLE türleri). Tepkisi ya da uzantı sözlüğü olanlar ve sahip bloğunda çizim sırası tablosu
   * (SORTENTSTABLE) bulunanlar reddedilir. Sahip blok kaydının sahiplik listesi güncellenir.
   */
  deleteEntity(h) {
    const c = this.cur(h); if (!c) throw new Error(msg(N_('Tutamaç bulunamadı: {h}'), { h: hex(h) }));
    const p = parseRecord2010(c.b, c.at);
    if (!R2010_DELETABLE.has(p.type)) throw new Error(msg(N_('{h}: bu varlık türünün silinmesi yerinde kayıtta desteklenmiyor'), { h: hex(h) }));
    const cc = entityCommon2010(new BitReader(c.b, p.afterHandleBit), this.version);
    if (cc.numReactors || !cc.noXdic) throw new Error(msg(N_('{h}: tepkisi ya da uzantı sözlüğü olan varlığın silinmesi desteklenmiyor'), { h: hex(h) }));
    const owner = this.ownerBlock(h);
    if (this.hasSortents(owner)) throw new Error(msg(N_('{h}: sahip bloğunda çizim sırası tablosu (SORTENTSTABLE) var; silme desteklenmiyor'), { h: hex(h) }));
    this.atomic(() => {
      const cb = this.cur(owner.h); const cur = parseBlockHeader2010(cb.b, cb.at, this.version, (x) => this.typeOf(x));
      this.put(owner.h, rewriteBlockOwned2010(cb.b, cur, { remove: new Set([h]) }));
      const ai = this.add.findIndex((a) => a.h === h);
      if (ai >= 0) this.add.splice(ai, 1); else { this.remove.add(h); this.replace.delete(h); }
      this._blocks = null;
      this.log.push({ op: 'delete', h });
    });
  }
  /** AcDb:AcDbObjects ve AcDb:Handles bölümlerini yeniden kur; değişmeyen kayıtlar ve aradaki baytlar aynen, eklenenler sonda */
  buildSections() {
    const ob = this.objSec.data;
    const order = [...this.loc.entries()].sort((a, b) => a[1] - b[1]);
    const parts = []; let pos = 0; const newLoc = [];
    const first = order.length ? order[0][1] : ob.length;
    parts.push(ob.subarray(0, first)); pos = first;
    let tailAt = ob.length;
    for (let i = 0; i < order.length; i++) {
      const [h, at] = order[i]; const p = parseRecord2010(ob, at);
      if (!this.remove.has(h)) {
        const rec = this.replace.get(h) || ob.subarray(at, at + p.len);
        newLoc.push([h, pos]); parts.push(rec); pos += rec.length;
      }
      const nextAt = i + 1 < order.length ? order[i + 1][1] : ob.length;
      if (i + 1 === order.length) tailAt = at + p.len;
      else if (nextAt > at + p.len) { parts.push(ob.subarray(at + p.len, nextAt)); pos += nextAt - at - p.len; }
    }
    for (const a of this.add) { newLoc.push([a.h, pos]); parts.push(a.rec); pos += a.rec.length; }
    if (tailAt < ob.length) { parts.push(ob.subarray(tailAt)); pos += ob.length - tailAt; }
    const out = new Uint8Array(pos); let k = 0; for (const x of parts) { out.set(x, k); k += x.length; }
    newLoc.sort((a, b) => a[0] - b[0]);
    const secs = { 'AcDb:AcDbObjects': out, 'AcDb:Handles': encodeObjectMap(newLoc) };
    // $HANDSEED + AuxHeader kopyası
    const hs = this._hs;
    if (hs && this.handseed !== hs.value) {
      secs['AcDb:Header'] = spliceHandseed2010(this.doc.section('AcDb:Header').data, this.version, this.maint, this.handseed);
      const aux = this.doc.section('AcDb:AuxHeader');
      if (aux) { const r = patchAuxHandseed(aux.data, hs.value, this.handseed); if (r.offset >= 0) secs['AcDb:AuxHeader'] = r.data; this.auxOffset = r.offset; }
    }
    return secs;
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
