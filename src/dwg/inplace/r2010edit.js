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
  parseRecord2010, maintOf, locateHandseed2010, spliceHandseed2010, spliceTextSize2010, patchAuxHandseed, parseClasses2010, entityCommon2010,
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
    this.log = []; this.textSize = null; // null: başlıktaki TEXTSIZE aynen
    this._hs = undefined; this._classes = undefined; this._sortOwners = undefined;
    this._journal = []; this._depth = 0;
    this._addIdx = new Map(); // eklenen tutamaç → add girdisi
    this._index = null;       // {blocks: [tutamaç], owner: Map(varlık → blok | -1 birden çok)} — bir kez kurulur, işlemlerle güncellenir
    this._parsed = new Map(); // blok → çözülmüş geçerli kaydı (önbellek)
    this._pend = new Map();   // blok → {add: Set, remove: Set}: sahiplik listesi değişiklikleri toplu yazılır (flush)
  }
  /** $HANDSEED (AcDb:Header); çözülemezse null (ekleme yapılamaz) */
  get handseedInfo() {
    if (this._hs === undefined) {
      try {
        const hdr = this.doc.section('AcDb:Header');
        this._hs = hdr ? locateHandseed2010(hdr.data, this.version, this.maint) : null;
        let max = 0; for (const h of this.loc.keys()) if (h > max) max = h; // (yayma sözdizimi büyük dosyada yığın taşırır)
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
    if (this._pend.has(h)) this.flush(h);
    if (this.remove.has(h)) return null;
    if (this.replace.has(h)) return { b: this.replace.get(h), at: 0 };
    const a = this._addIdx.get(h); if (a) return { b: a.rec, at: 0 };
    const at = this.loc.get(h); return at == null ? null : { b: this.objSec.data, at };
  }
  /** Geçerli kayıt başlığı */
  record(h) {
    const c = this.cur(h);
    if (!c) throw new Error(interpolate(N_('Nesne kimliği (handle) bulunamadı: {h}'), { h: hex(h) }));
    return parseRecord2010(c.b, c.at);
  }
  typeOf(h) { const c = this.cur(h); return c ? parseRecord2010(c.b, c.at).type : -1; }
  /** Geri alma günlüğü: her değişiklik tersini kaydeder; atomic hata alırsa yalnız kendi değişikliklerini geri sarar (tüm durumu kopyalamaz) */
  _do(undo) { if (this._depth) this._journal.push(undo); }
  put(h, rec) {
    const a = this._addIdx.get(h);
    if (a) { const old = a.rec; a.rec = rec; this._do(() => { a.rec = old; this._parsed.delete(h); }); }
    else { const had = this.replace.has(h), old = this.replace.get(h); this.replace.set(h, rec); this._do(() => { if (had) this.replace.set(h, old); else this.replace.delete(h); this._parsed.delete(h); }); }
    this._parsed.delete(h);
  }
  _parseBlock(h) {
    let p = this._parsed.get(h);
    if (!p) { const c = this.cur(h); p = { h, ...parseBlockHeader2010(c.b, c.at, this.version, (x) => this.typeOf(x)) }; this._parsed.set(h, p); }
    return p;
  }
  /** Blok dizini: tüm nesneler BİR kez taranır (blok kaydı eklenmez/silinmez; sahiplik işlemlerle güncellenir) */
  index() {
    if (this._index) return this._index;
    const blocks = []; const owner = new Map();
    for (const h of this.loc.keys()) if (this.typeOf(h) === T.BLOCK_HEADER) blocks.push(h);
    for (const b of blocks) for (const e of this._parseBlock(b).entities) owner.set(e.abs, owner.has(e.abs) ? -1 : b);
    this._index = { blocks, owner };
    return this._index;
  }
  /** Tüm blok kayıtları (geçerli durum): [{h, ...parseBlockHeader2010}] */
  blocks() { const { blocks } = this.index(); this.flush(); return blocks.map((h) => this._parseBlock(h)); }
  block(h) { if (!this.index().blocks.includes(h)) return null; if (this._pend.has(h)) this.flush(h); return this._parseBlock(h); }
  /** Bekleyen sahiplik listesi değişikliklerini blok kaydına tek yazımda uygula (yalnız h, verilmezse hepsi) */
  flush(h) {
    for (const b of h == null ? [...this._pend.keys()] : [h]) {
      const d = this._pend.get(b); if (!d) continue;
      this._pend.delete(b); this._do(() => this._pend.set(b, d));
      if (!d.add.size && !d.remove.size) continue;
      const bh = this._parseBlock(b); const c = this.cur(b);
      this.put(b, rewriteBlockOwned2010(c.b, bh, { add: [...d.add], remove: new Set(d.remove) }));
    }
  }
  _own(block, h, op) {
    let d = this._pend.get(block);
    if (!d) { d = { add: new Set(), remove: new Set() }; this._pend.set(block, d); this._do(() => this._pend.delete(block)); }
    const { owner } = this.index();
    if (op === 'add') { d.add.add(h); owner.set(h, block); this._do(() => { d.add.delete(h); owner.delete(h); }); }
    else {
      const wasPending = d.add.delete(h); if (!wasPending) d.remove.add(h);
      owner.delete(h);
      this._do(() => { if (wasPending) d.add.add(h); else d.remove.delete(h); owner.set(h, block); });
    }
  }
  /** Model uzayı blok kaydı (ada göre, tek olmalı) */
  modelSpace() {
    const ms = this.index().blocks.filter((h) => (this._parsed.get(h) || this._parseBlock(h)).name.toUpperCase() === '*MODEL_SPACE');
    if (ms.length !== 1) throw new Error(N_('Model alanı blok kaydı belirlenemedi'));
    return ms[0];
  }
  /** Varlığın sahibi olan blok kaydının tutamacı: sahiplik listesinde onu taşıyan tek blok kaydı */
  ownerBlock(h) {
    const b = this.index().owner.get(h);
    if (b == null || b < 0) throw new Error(msg(N_('{h} varlığının sahibi olan blok kaydı bulunamadı'), { h: hex(h) }));
    return b;
  }
  /** Çizim sırası tablolarının (SORTENTSTABLE) sahipleri: Set(sözlük tutamacı); çözülemezse null. Bir kez taranır (işlemler tablo eklemez/silmez). */
  sortOwners() {
    if (this._sortOwners !== undefined) return this._sortOwners;
    this._sortOwners = null;
    const cls = this.classes; if (!cls) return null;
    const nums = new Set(Object.values(cls).filter((c) => String(c.dxf).toUpperCase() === 'SORTENTSTABLE').map((c) => c.num));
    const out = new Set(); const ob = this.objSec.data;
    if (nums.size) {
      for (const [h, at] of this.loc) {
        const p = parseRecord2010(ob, at);
        if (!nums.has(p.type)) continue;
        try { out.add(readRefs(ob, p.dataEnd, 1, h, p.end * 8).refs[0].abs); } catch { return null; }
      }
    }
    return (this._sortOwners = out);
  }
  /** Blok kaydının uzantı sözlüğüne bağlı çizim sırası tablosu var mı? Çözülemezse güvenli yanıt: var. */
  hasSortents(bh) {
    if (!bh.xdic) return false;
    const o = this.sortOwners();
    return o ? o.has(bh.xdic) : true;
  }
  /** Değişiklikleri hep-ya-hiç uygula (iç içe çağrılabilir) */
  atomic(fn) {
    this.handseedInfo;
    const mark = this._journal.length, seed = this.handseed, log = this.log.length;
    this._depth++;
    try { return fn(); } catch (err) {
      while (this._journal.length > mark) this._journal.pop()();
      this.handseed = seed; this.log.length = log;
      throw err;
    } finally { if (!--this._depth) this._journal.length = 0; }
  }
  /** LINE uç noktalarını değiştir: veri yeniden kodlanır, ortak veri, tutamaç akışı ve dize bayrağı ham kopyalanır */
  modifyLine(h, mutate) {
    const c = this.cur(h); if (!c) throw new Error(interpolate(N_('Nesne kimliği (handle) bulunamadı: {h}'), { h: hex(h) }));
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
    const bh = this.index().blocks.includes(blk) ? this._parsed.get(blk) || this._parseBlock(blk) : null; // sahiplik listesi bekleyebilir: yalnız ad / bayrak okunur
    if (!bh) throw new Error(msg(N_('{h} bir blok kaydı (BLOCK_HEADER) değil; ekleme yapılamadı'), { h: hex(blk) }));
    if (blk !== ms && /^\*PAPER_SPACE/i.test(bh.name)) throw new Error(N_('Kâğıt alanına ekleme bu sürümde yok'));
    if (bh.isXref || bh.overlaid) throw new Error(N_('Dış referans bloğuna ekleme yapılamaz'));
    let lay = layer;
    if (!lay) {
      const last = this.block(blk).entities.at(-1)?.abs;
      if (last) { const c = this.cur(last); const p = parseRecord2010(c.b, c.at); const cc = entityCommon2010(new BitReader(c.b, p.afterHandleBit), this.version); lay = entityHandles2010(c.b, p, cc).layer; }
    }
    if (!lay || this.typeOf(lay) !== T.LAYER) throw new Error(N_('Katman tanıtıcısı belirlenemedi'));
    this.encoderGate();
    return this.atomic(() => {
      const h = this.handseed++;
      if (this.cur(h) || this.loc.has(h)) throw new Error(msg(N_('Yeni nesne kimliği (handle) {h} zaten kullanılıyor'), { h: hex(h) }));
      const rec = encodeLine2010({ handle: h, version: this.version, entmode: blk === ms ? 2 : 0, owner: blk, layer: lay, color, p1, p2 });
      const a = { h, rec }; this.add.push(a); this._addIdx.set(h, a);
      this._do(() => { this.add.splice(this.add.lastIndexOf(a), 1); this._addIdx.delete(h); });
      this._own(blk, h, 'add');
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
    const c = this.cur(h); if (!c) throw new Error(msg(N_('Nesne kimliği (handle) bulunamadı: {h}'), { h: hex(h) }));
    const p = parseRecord2010(c.b, c.at);
    if (!R2010_DELETABLE.has(p.type)) throw new Error(msg(N_('{h}: bu varlık türünün silinmesi yerinde kayıtta desteklenmiyor'), { h: hex(h) }));
    const cc = entityCommon2010(new BitReader(c.b, p.afterHandleBit), this.version);
    if (cc.numReactors || !cc.noXdic) throw new Error(msg(N_('{h}: tepkileyicisi ya da uzantı sözlüğü olan varlığın silinmesi desteklenmiyor'), { h: hex(h) }));
    const owner = this.ownerBlock(h);
    if (this.hasSortents(this._parsed.get(owner) || this._parseBlock(owner))) throw new Error(msg(N_('{h}: sahip bloğunda çizim sırası tablosu (SORTENTSTABLE) var; silme desteklenmiyor'), { h: hex(h) }));
    this.atomic(() => {
      this._own(owner, h, 'remove');
      const a = this._addIdx.get(h);
      if (a) { const i = this.add.indexOf(a); this.add.splice(i, 1); this._addIdx.delete(h); this._do(() => { this.add.splice(i, 0, a); this._addIdx.set(h, a); }); }
      else {
        const had = this.replace.has(h), old = this.replace.get(h);
        this.remove.add(h); this.replace.delete(h);
        this._do(() => { this.remove.delete(h); if (had) this.replace.set(h, old); });
      }
      this.log.push({ op: 'delete', h });
    });
  }
  /** AcDb:AcDbObjects ve AcDb:Handles bölümlerini yeniden kur; değişmeyen kayıtlar ve aradaki baytlar aynen, eklenenler sonda */
  buildSections() {
    this.flush();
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
    if (this.textSize != null) secs['AcDb:Header'] = spliceTextSize2010(this.doc.section('AcDb:Header').data, this.version, this.maint, this.textSize);
    // $HANDSEED + AuxHeader kopyası
    const hs = this._hs;
    if (hs && this.handseed !== hs.value) {
      secs['AcDb:Header'] = spliceHandseed2010(secs['AcDb:Header'] || this.doc.section('AcDb:Header').data, this.version, this.maint, this.handseed);
      const aux = this.doc.section('AcDb:AuxHeader');
      if (aux) {
        const r = patchAuxHandseed(aux.data, hs.value, this.handseed); this.auxOffset = r.offset;
        // kopya bilinen konumlarda değilse eski değer dosyada kalırdı: bayat $HANDSEED ile yazılmaz
        if (r.offset < 0) throw new Error(N_('Dosyanın iç yapısı tanınmadığı için yeni nesne eklenemiyor. Dosyanız değişmedi; çizimi DWG R2000 kopyası, DXF ya da .vcad olarak kaydedebilirsiniz.'));
        secs['AcDb:AuxHeader'] = r.data;
      }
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
