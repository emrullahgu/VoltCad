// DWG yerinde düzenleme PoC (Ü2.6) — R2000 nesne düzeyinde düzenleme: değiştir / ekle / sil.
// İlke: bir nesne yalnız GEREKTİĞİ KADAR yeniden kodlanır.
//   - Veri alanı değişikliği (ör. LINE uç noktası): nesne önce mevcut tanımla (src/dwg/r2000spec.js) çözülür ve DEĞİŞTİRMEDEN yeniden
//     kodlanır; ham bitlerle birebir aynı değilse (tanımın bilmediği alan, önizleme/proxy grafiği, farklı kodlama tercihi) düzenleme
//     REDDEDİLİR. Böylece tanımın kaybettiği bir bit sessizce gitmez.
//   - Tutamaç değişikliği (zincir bağları, blok kaydının ilk/son varlığı): veri bitleri ham kopyalanır, yalnız tutamaç akışı yeniden
//     yazılır; değişmeyen başvurular özgün (göreli 6/8/A/C dahil) kodlarıyla aynen kalır.
//   - Yeni varlık: tanımla kodlanır, tutamaç $HANDSEED'den alınır, model/kâğıt uzayı zincirinin sonuna bağlanır.
// Saf modül. Testler: tests/dwg-inplace.test.js
import { BitReader, BitWriter } from '../bits.js';
import { SPECS, Enc, Dec, T, entityCommon, entityHandles, objectCommon } from '../r2000spec.js';
import { parseR2000, writeR2000, parseRecord, typeKey, absRef, copyBits, finishRecord, hex, CanonBitWriter } from './r2000file.js';
import { N_, interpolate } from '../../i18n.js';

const msg = (tpl, p) => interpolate(tpl, p);

/** Tutamaç başvurularını sırayla kaydeden okuma bağdaştırıcısı */
class RefDec extends Dec {
  constructor(r, hr, own) { super(r, hr); this.own = own; this.refs = []; this.nolinksPos = -1; this.colorBits = null; }
  B(o, k) { if (k === 'nolinks') this.nolinksPos = this.r.pos; return super.B(o, k); }
  CMC(o, k) { const s = this.r.pos, v = super.CMC(o, k); if (k === 'color' && !this.colorBits) this.colorBits = [s, this.r.pos]; return v; }
  H(code, o, k) {
    const start = this.hr.pos; const h = this.hr.H();
    const abs = absRef(h.code, h.value, this.own);
    this.refs.push({ key: k, specCode: code, code: h.code, value: h.value, abs, bits: [start, this.hr.pos], target: o });
    o[k] = abs;
    return abs;
  }
}

/** R2000 sabit tür numaralarından varlık olanlar (ODA §20; 500+ sınıflarda sınıf kaydındaki bayrak belirler) */
export const ENTITY_TYPES = new Set([...Array.from({ length: 41 }, (_, i) => i + 1), 43, 44, 45, 46, 47, 74, 77, 78]);

/**
 * Kayıttan nesneyi çöz: alanlar + başvurular + bit sınırları.
 * Tanımı olan türde tüm alanlar; tanımı olmayan türde (DIMENSION, OLE2FRAME, proxy, tanınmayan sınıflar) yalnız ORTAK veri ve ortak
 * tutamaçlar (sahip, tepkiler, uzantı sözlüğü, önceki/sonraki bağ, katman…) çözülür, kalan tutamaç bitleri ham kalır (partial).
 */
export function openRecord(rec, key, handle, { isEntity } = {}) {
  const p = parseRecord(rec, 0);
  const spec = SPECS[key];
  const base = p.body * 8;
  const info = { key, type: p.type, handle: p.handle, bitsize: p.bitsize, size: p.size, base, spec: spec || null, rec };
  const kind = spec ? spec.kind : (isEntity ? 'entity' : 'object');
  info.kind = kind;
  const r = new BitReader(rec, base + p.headerBits);
  const hr = new BitReader(rec, base + p.bitsize);
  const io = new RefDec(r, hr, handle ?? p.handle);
  const o = {};
  try {
    if (kind === 'entity') entityCommon(io, o); else objectCommon(io, o);
    if (spec) spec.data(io, o);
    info.dataEnd = r.pos - base;
    if (kind === 'entity') entityHandles(io, o); else if (!spec) { io.H(4, o, 'owner'); io.arr(o, 'reactors', o.numReactors | 0, (it) => io.H(4, it, 'h')); io.H(3, o, 'xdic'); }
    if (spec) spec.handles(io, o);
  } catch (err) { return { ...info, spec: null, error: String(err?.message || err) }; }
  info.o = o; info.refs = io.refs; info.handleEnd = hr.pos - base;
  if (io.nolinksPos >= 0) info.nolinksBit = io.nolinksPos - base;
  if (io.colorBits) info.colorBits = io.colorBits.map((b) => b - base);
  if (!spec) { info.partial = true; info.complete = false; return info; }
  // tanım tüm veri bitlerini ve tutamaç akışını (son bayt dolgusu hariç) tüketmeli
  info.complete = info.dataEnd === p.bitsize && info.handleEnd <= p.size * 8 && info.handleEnd > p.size * 8 - 8;
  return info;
}

/** Veri bölümünü (tür + bit boyu + tutamaç + ortak + özel) tanımla yeniden kodla → {w, rlPos} */
function encodeData(info, o) {
  const io = new Enc(); io.w = new CanonBitWriter(512); const w = io.w;
  w.BS(info.type);
  const rlPos = w.pos; w.RL(0);
  w.H(0, info.handle);
  if (info.spec.kind === 'entity') entityCommon(io, o); else objectCommon(io, o);
  info.spec.data(io, o);
  return { w, rlPos };
}

/** Veri bitleri ham kayıttakiyle birebir mi? (düzenleme güvenliği kapısı) */
export function dataRoundTrips(info) {
  if (!info.spec || !info.complete) return false;
  const { w, rlPos } = encodeData(info, structuredClone(info.o));
  if (w.pos !== info.bitsize) return false;
  const save = w.pos; w.pos = rlPos; w.RL(save); w.pos = save;
  const a = w.toBytes(); const r = new BitReader(info.rec, info.base);
  for (let i = 0; i < info.bitsize; i += 8) {
    const n = Math.min(8, info.bitsize - i);
    const x = r.bits(n); const y = (a[i >>> 3] >>> (8 - n)) & ((1 << n) - 1);
    if (x !== y) return false;
  }
  return true;
}

/** Tutamaç akışını başvuru listesinden yaz: değişmeyen başvuru özgün bitleriyle, değişen mutlak kodla (tanım kodu) */
function encodeRefs(info, refs) {
  const hw = new BitWriter(64);
  for (const ref of refs) {
    if (ref.changed) hw.H(ref.specCode, ref.abs);
    else copyBits(hw, info.rec, ref.bits[0], ref.bits[1]); // bits: kayıt içindeki mutlak bit konumları
  }
  // kısmi çözümde kalan (türe özgü) tutamaç bitleri ham kopyalanır (son bayt dolgusu dahil; kayıt en çok 1 bayt büyüyebilir)
  if (info.partial) copyBits(hw, info.rec, info.base + info.handleEnd, info.base + info.size * 8);
  return hw;
}

/** Ham veri bitleri (flips: ters çevrilecek bit konumları) + yeni tutamaç akışı */
function rebuildHandlesOnly(info, refs, flips = []) {
  const w = new BitWriter(info.size + 16);
  copyBits(w, info.rec, info.base, info.base + info.bitsize);
  for (const f of flips) { const byte = f >>> 3, off = 7 - (f & 7); w.buf[byte] ^= (1 << off); }
  // RL bit boyu değişmez (veri bitleri aynı); tür BS'den sonraki RL konumu
  const r = new BitReader(info.rec, info.base); r.BS();
  const rlPos = r.pos - info.base;
  return finishRecord(w, rlPos, encodeRefs(info, refs));
}

/**
 * Yerinde düzenleme oturumu (R13–R2000). Değişiklikler bellekte birikir; save() kabı yeniden yazar.
 */
export class InplaceR2000 {
  constructor(bytes, doc = null) {
    this.doc = doc || parseR2000(bytes);
    if (!this.doc.handseed) throw new Error(N_('Yerinde düzenleme şimdilik yalnız R2000 (AC1015) başlığıyla sınanmıştır'));
    this.replace = new Map(); this.add = []; this.remove = new Set();
    this.handseed = this.doc.handseed.value; this.textSize = null; // null: başlıktaki TEXTSIZE aynen
    this.log = [];
    this._addIdx = new Map(); this._journal = []; this._depth = 0;
  }
  /** Geçerli (değişmiş olabilecek) kayıt */
  rec(h) {
    if (this.remove.has(h)) return null;
    if (this.replace.has(h)) return this.replace.get(h);
    const added = this._addIdx.get(h); if (added) return added.rec;
    return this.doc.objects.get(h)?.rec || null;
  }
  open(h) {
    const rec = this.rec(h);
    if (!rec) throw new Error(msg(N_('Nesne kimliği (handle) bulunamadı: {h}'), { h: hex(h) }));
    const p = parseRecord(rec, 0);
    const isEntity = p.type >= 500 ? !!this.doc.classes[p.type]?.entity : ENTITY_TYPES.has(p.type);
    return openRecord(rec, typeKey(this.doc, p.type), h, { isEntity });
  }
  /** Geri alma günlüğü: her değişiklik tersini kaydeder; atomic hata alırsa yalnız kendi değişikliklerini geri sarar (tüm durumu kopyalamaz) */
  _do(undo) { if (this._depth) this._journal.push(undo); }
  put(h, rec) {
    const a = this._addIdx.get(h);
    if (a) { const old = a.rec; a.rec = rec; this._do(() => { a.rec = old; }); return; }
    const had = this.replace.has(h), old = this.replace.get(h);
    this.replace.set(h, rec); this._do(() => { if (had) this.replace.set(h, old); else this.replace.delete(h); });
  }
  /** Yalnız tutamaç başvurularını değiştir: {anahtar: yeni mutlak tutamaç} (ilk eşleşen anahtar) */
  setRefs(h, changes) {
    const info = this.open(h);
    if (!info.o || (!info.complete && !info.partial)) throw new Error(msg(N_('Nesne türü çözülemedi, başvuruları değiştirilemez: {h}'), { h: hex(h) }));
    let refs = info.refs.map((r) => ({ ...r }));
    const flips = [];
    // bağsız (nolinks=1) varlıkta önceki/sonraki örtük (tutamaç ∓1): bağ açıkça yazılacaksa nolinks biti 0 yapılır,
    // önceki/sonraki başvuruları uzantı sözlüğünden hemen sonra eklenir (veri bitlerinde tek bit değişir, bit boyu aynı kalır)
    if (info.kind === 'entity' && info.o.nolinks && ('prev' in changes || 'next' in changes)) {
      const xi = refs.findIndex((r) => r.key === 'xdic');
      refs.splice(xi + 1, 0, { key: 'prev', specCode: 4, abs: h - 1, changed: true }, { key: 'next', specCode: 4, abs: h + 1, changed: true });
      flips.push(info.nolinksBit);
    }
    for (const [k, v] of Object.entries(changes)) {
      const ref = refs.find((r) => r.key === k);
      if (!ref) throw new Error(msg(N_('Başvuru alanı yok: {key}'), { key: k }));
      if (ref.abs !== v) { ref.abs = v; ref.changed = true; }
    }
    this.put(h, rebuildHandlesOnly(info, refs, flips));
    return info;
  }
  /** Veri alanlarını değiştir (yalnız tanım ham bitleri birebir üretiyorsa); dropRefs: kayıttan çıkarılacak başvuru alanları */
  modify(h, mutate, dropRefs = []) {
    const info = this.open(h);
    if (!dataRoundTrips(info)) throw new Error(msg(N_('{h} kimlikli (handle) nesne güvenle yeniden kodlanamıyor (tanım ham bitleri birebir üretmiyor); düzenleme reddedildi'), { h: hex(h) }));
    const o = structuredClone(info.o);
    mutate(o);
    const { w, rlPos } = encodeData(info, o);
    this.put(h, finishRecord(w, rlPos, encodeRefs(info, info.refs.filter((r) => !dropRefs.includes(r.key)))));
    this.log.push({ op: 'modify', h });
    return o;
  }
  /**
   * Varlığın ACI rengini değiştir: yalnız renk alanının bitleri değişir, öteki veri bitleri ham kopyalanır. Tanımın birebir üretmediği
   * (farklı DD kodlaması) ya da türe özgü tanımı olmayan varlıkta (DIMENSION) da güvenlidir: renk ortak veridedir, tanımdan bağımsızdır.
   */
  setColor(h, color) {
    const info = this.open(h);
    if (info.kind !== 'entity' || !info.colorBits || (!info.complete && !info.partial)) throw new Error(msg(N_('Varlık çözülemedi: {h}'), { h: hex(h) }));
    const [a, b] = info.colorBits, w = new BitWriter(info.size + 16);
    copyBits(w, info.rec, info.base, info.base + a);
    w.CMC(color);
    copyBits(w, info.rec, info.base + b, info.base + info.bitsize);
    const r = new BitReader(info.rec, info.base); r.BS(); // tür BS'den sonraki RL: veri bit boyu
    this.put(h, finishRecord(w, r.pos - info.base, encodeRefs(info, info.refs)));
    this.log.push({ op: 'color', h });
  }
  /** Blok kaydının (model uzayı = $MODEL_SPACE) varlık zinciri: [tutamaç…] */
  chain(blockHeader) {
    const bh = this.open(blockHeader);
    const out = []; let h = bh.o.firstEnt; const seen = new Set();
    while (h && !seen.has(h) && out.length < 1e6) {
      seen.add(h); out.push(h);
      if (h === bh.o.lastEnt) break;
      const e = this.open(h);
      if (!e.o) throw new Error(msg(N_('Zincirde çözülemeyen varlık: {h}'), { h: hex(h) }));
      h = e.o.nolinks ? h + 1 : e.o.next;
    }
    return out;
  }
  /** h bir BLOCK_HEADER mı (name verilirse adı da büyük/küçük harf duyarsız eşleşmeli)? */
  isBlock(h, name) {
    if (!h || !this.rec(h)) return false;
    const i = this.open(h);
    if (i.type !== T.BLOCK_HEADER || !i.o) return false;
    return name == null || String(i.o.name).toUpperCase() === name;
  }
  /** Model uzayı blok kaydı: başlıktaki $MODEL_SPACE (doğrulanmış) → 0x1F (doğrulanmış) → ada göre arama */
  modelSpace() {
    const hh = this.doc.headerHandles?.MODEL_SPACE;
    if (this.isBlock(hh, '*MODEL_SPACE')) return hh;
    if (this.isBlock(0x1F, '*MODEL_SPACE')) return 0x1F;
    return this.findBlock('*MODEL_SPACE');
  }
  /**
   * Etkin kâğıt uzayı blok kaydı: yalnız başlıktaki $PAPER_SPACE (doğrulanmış). Ada göre aranmaz — diğer düzenlerin blokları da
   * '*Paper_Space…' adını taşıyabilir (örnek dosyada 0x50 ve 0x55 ikisi de '*Paper_Space'; etkin olan 0x55). Bulunamazsa 0.
   */
  paperSpace() {
    const hh = this.doc.headerHandles?.PAPER_SPACE;
    return this.isBlock(hh, '*PAPER_SPACE') ? hh : 0;
  }
  findBlock(name) {
    for (const [h, o] of this.doc.objects) if (o.type === T.BLOCK_HEADER) { const i = this.open(h); if (String(i.o?.name).toUpperCase() === name) return h; }
    return 0;
  }
  /** Varlığın sahibi olan blok kaydı (AutoCAD kuralı): entmode 2 → model uzayı, 1 → etkin kâğıt uzayı, 0 → açık sahip tutamacı */
  ownerBlock(info) {
    const m = info.o.entmode | 0;
    const b = m === 2 ? this.modelSpace() : m === 1 ? this.paperSpace() : (info.o.owner | 0);
    if (!this.isBlock(b)) throw new Error(msg(N_('{h} varlığının sahibi olan blok kaydı bulunamadı'), { h: hex(info.handle) }));
    return b;
  }
  /** Blok kaydının uzantı sözlüğünde çizim sırası tablosu (ACAD_SORTENTS) var mı? Sözlük çözülemezse güvenli yanıt: var. */
  hasSortents(block) {
    const x = this.open(block).o.xdic | 0;
    if (!x) return false;
    if (!this.rec(x)) return false;
    const d = this.open(x);
    if (!d.o || !Array.isArray(d.o.items)) return true;
    return d.o.items.some((it) => String(it.name).toUpperCase() === 'ACAD_SORTENTS');
  }
  /** Değişiklikleri hep-ya-hiç uygula: fn hata verirse oturum (replace/add/remove/handseed/log) önceki hâline döner */
  atomic(fn) {
    const mark = this._journal.length, seed = this.handseed, log = this.log.length;
    this._depth++;
    try { return fn(); } catch (err) {
      while (this._journal.length > mark) this._journal.pop()();
      this.handseed = seed; this.log.length = log;
      throw err;
    } finally { if (!--this._depth) this._journal.length = 0; }
  }
  /**
   * Yeni LINE ekle (blok kaydının — varsayılan model uzayı — zincirinin sonuna). layer: katman tutamacı (verilmezse son varlığın katmanı).
   * entmode AutoCAD gibi: model uzayı 2, etkin kâğıt uzayı 1 (ikisinde sahip tutamacı yazılmaz), diğer bloklar 0 + sahip tutamacı.
   */
  addLine(p1, p2, { block = this.modelSpace(), layer = 0, color = 256 } = {}) {
    if (!this.isBlock(block)) throw new Error(msg(N_('{h} bir blok kaydı (BLOCK_HEADER) değil; ekleme yapılamadı'), { h: hex(block) }));
    const ms = this.modelSpace(), ps = this.paperSpace();
    const entmode = block === ms ? 2 : block === ps ? 1 : 0;
    if (entmode === 0 && !ps && /^\*PAPER_SPACE/.test(String(this.open(block).o.name).toUpperCase())) {
      throw new Error(N_('Etkin kâğıt alanı başlıktan belirlenemedi; kâğıt alanına ekleme reddedildi'));
    }
    const bh = this.open(block);
    const last = bh.o.lastEnt | 0;
    const lastInfo = last ? this.open(last) : null;
    if (lastInfo && (!lastInfo.o || !(lastInfo.complete || lastInfo.partial) || (!lastInfo.o.nolinks && !lastInfo.refs.some((r) => r.key === 'next')))) throw new Error(N_('Son varlık çözülemiyor; ekleme yapılamadı'));
    const lay = layer || lastInfo?.o?.layer;
    if (!lay || !this.rec(lay) || parseRecord(this.rec(lay), 0).type !== T.LAYER) throw new Error(N_('Katman tanıtıcısı belirlenemedi'));
    return this.atomic(() => {
      const h = this.handseed++;
      const o = { eed: [], picture: 0, entmode, numReactors: 0, nolinks: 0, color, ltscale: 1, ltflags: 0, psflags: 0, invisible: 0, lw: 29,
        p1, p2, thickness: 0, extrusion: { x: 0, y: 0, z: 1 }, owner: block, reactors: [], xdic: 0, prev: last, next: 0, layer: lay };
      const io = new Enc(); io.w = new CanonBitWriter(512); const w = io.w;
      w.BS(T.LINE); const rlPos = w.pos; w.RL(0); w.H(0, h);
      entityCommon(io, o); SPECS[T.LINE].data(io, o);
      const hw = new BitWriter(32);
      if (entmode === 0) hw.H(4, block);
      hw.H(3, 0); hw.H(4, o.prev); hw.H(4, 0); hw.H(5, lay);
      const a = { h, rec: finishRecord(w, rlPos, hw) }; this.add.push(a); this._addIdx.set(h, a);
      this._do(() => { this.add.splice(this.add.lastIndexOf(a), 1); this._addIdx.delete(h); });
      if (last) this.setRefs(last, { next: h });
      this.setRefs(block, { lastEnt: h, ...(last ? {} : { firstEnt: h }) });
      this.log.push({ op: 'add', h, type: 'LINE' });
      return h;
    });
  }
  /**
   * Basit varlığı sil (sahibi olan blok kaydının zincirinden çıkar). Sahip blok varlıktan çıkarılır (entmode/owner); block verilirse
   * onunla aynı olmalıdır. Tepkisi, uzantı sözlüğü ya da alt varlığı olanlar ve sahip bloğunda çizim sırası tablosu (ACAD_SORTENTS)
   * bulunanlar reddedilir (tablo silinen tutamacı göstermeye devam ederdi).
   */
  deleteEntity(h, { block } = {}) {
    const e = this.open(h);
    if (!e.o || e.spec?.kind !== 'entity') throw new Error(msg(N_('Varlık çözülemedi: {h}'), { h: hex(h) }));
    if (e.o.numReactors || e.o.xdic || e.o.firstVertex || e.o.firstAttrib || e.o.seqend) throw new Error(msg(N_('{h}: tepkileyicisi, uzantı sözlüğü ya da alt varlığı olan nesnelerin silinmesi bu sürümde yok'), { h: hex(h) }));
    const owner = this.ownerBlock(e);
    if (block != null && block !== owner) throw new Error(msg(N_('{h} varlığı {b} blok kaydına ait değil (sahibi {o}); silme reddedildi'), { h: hex(h), b: hex(block), o: hex(owner) }));
    if (this.hasSortents(owner)) throw new Error(msg(N_('{h}: sahip bloğunda çizim sırası tablosu (ACAD_SORTENTS) var; silme bu sürümde yok'), { h: hex(h) }));
    const prev = e.o.nolinks ? h - 1 : e.o.prev; const next = e.o.nolinks ? h + 1 : e.o.next;
    const bh = this.open(owner);
    this.atomic(() => {
      if (prev) this.setRefs(prev, { next }); if (next) this.setRefs(next, { prev });
      const bc = {};
      if (bh.o.firstEnt === h) bc.firstEnt = next || 0;
      if (bh.o.lastEnt === h) bc.lastEnt = prev || 0;
      if (Object.keys(bc).length) this.setRefs(owner, bc);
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
  save() {
    const t0 = Date.now();
    const res = writeR2000(this.doc, { replace: this.replace, add: this.add, remove: this.remove, handseed: this.handseed !== this.doc.handseed.value ? this.handseed : undefined, textSize: this.textSize ?? undefined });
    return { ...res, ms: Date.now() - t0 };
  }
}

/**
 * Koruma denetimi: kaynak ve yeni dosyayı kap düzeyinde karşılaştır. Değişmemesi gereken her nesnenin ham kaydı birebir aynı mı?
 * @returns {{ok, identical, changed, missing, added, crc: {file, classes, map, objectsBad, second}}}
 */
export function comparePreservation(srcBytes, outBytes, { expectChanged = new Set(), expectRemoved = new Set() } = {}) {
  const a = parseR2000(srcBytes); const b = parseR2000(outBytes);
  let identical = 0; const changed = []; const missing = []; const unexpected = [];
  for (const [h, o] of a.objects) {
    const n = b.objects.get(h);
    if (!n) { if (!expectRemoved.has(h)) missing.push(h); continue; }
    if (o.rec.length === n.rec.length && o.rec.every((x, i) => x === n.rec[i])) identical++;
    else { changed.push(h); if (!expectChanged.has(h)) unexpected.push(h); }
  }
  const added = [...b.objects.keys()].filter((h) => !a.objects.has(h));
  const crc = { file: b.fileHeaderCrcOk, classes: b.classesCrcOk, map: b.objectMapCrcOk, objectsBad: b.objectCrcBad, second: b.second ? b.second.crcOk : null };
  const ok = !missing.length && !unexpected.length && crc.file && crc.classes && crc.map && !crc.objectsBad && crc.second !== false;
  return { ok, identical, changed, unexpected, missing, added, crc, total: a.objects.size };
}
