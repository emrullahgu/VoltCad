// TrueType yazı tipi okuma, alt küme (subset) ve PDF gömme yardımcıları (Ü4.6 PUBLISH — Unicode yazı tipi gömme).
// Harici kütüphane kullanmaz; DOM'suz (testler tests/ttf.test.js, kendi ürettiği küçük TTF ile).
//
//   parseTTF(bytes, {face})   → TrueTypeFont  (glyf tabanlı .ttf / .ttc; CFF tabanlı .otf desteklenmez → hata)
//   font.gid(ch)              karakterin glif numarası (0 = yok)
//   font.covers(str)          bütün karakterler fontta var mı
//   font.advance(gid)         ilerleme genişliği (font birimi)
//   font.embeddable           OS/2 fsType izin veriyor mu ("restricted" / "bitmap only" → false)
//   new EmbeddedFont(font)    PDF'te kullanılacak gömülü font: encode(str) glifleri kaydeder ve onaltılık dizgi döndürür;
//                             pdfParts() alt kümeyi (CIDFontType2 / Identity-H) ve ToUnicode CMap'ini hazırlar.
//
// Alt küme yöntemi: glif numaraları KORUNUR (CIDToGIDMap /Identity); kullanılmayan glifler glyf tablosunda boşaltılır,
// bileşik glifin parçaları alt kümeye eklenir. fsType "no subsetting" (0x0100) ise font olduğu gibi gömülür.

const u8 = (b) => (b instanceof Uint8Array ? b : b instanceof ArrayBuffer ? new Uint8Array(b) : ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : null);

class Reader {
  constructor(bytes) { this.b = bytes; this.v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
  u8(o) { return this.v.getUint8(o); }
  u16(o) { return this.v.getUint16(o); }
  i16(o) { return this.v.getInt16(o); }
  u32(o) { return this.v.getUint32(o); }
  tag(o) { return String.fromCharCode(this.b[o], this.b[o + 1], this.b[o + 2], this.b[o + 3]); }
}

export class TrueTypeFont {
  constructor(bytes, face = 0) {
    const b = u8(bytes);
    if (!b || b.length < 12) throw new Error('TTF: geçersiz veri');
    const r = new Reader(b);
    this.bytes = b; this.r = r;
    let off = 0;
    if (r.tag(0) === 'ttcf') {
      const n = r.u32(8);
      if (!(face >= 0 && face < n)) throw new Error('TTF: koleksiyonda yüz yok');
      off = r.u32(12 + face * 4);
    }
    const ver = r.u32(off);
    if (ver === 0x4f54544f) throw new Error('TTF: CFF tabanlı OpenType (.otf) desteklenmiyor');
    if (ver !== 0x00010000 && ver !== 0x74727565) throw new Error('TTF: TrueType imzası yok');
    const nt = r.u16(off + 4);
    this.tables = {};
    for (let i = 0; i < nt; i++) {
      const p = off + 12 + i * 16;
      const t = { tag: r.tag(p), offset: r.u32(p + 8), length: r.u32(p + 12) };
      if (t.offset + t.length > b.length) throw new Error(`TTF: ${t.tag} tablosu dosya dışında`);
      this.tables[t.tag] = t;
    }
    for (const need of ['head', 'hhea', 'maxp', 'hmtx', 'cmap', 'loca', 'glyf']) if (!this.tables[need]) throw new Error(`TTF: ${need} tablosu yok`);
    for (const [k, n] of [['head', 54], ['hhea', 36], ['maxp', 6]]) if (this.tables[k].length < n) throw new Error(`TTF: ${k} tablosu kısa`); // Ü7 fuzz
    const head = this.tables.head.offset;
    this.unitsPerEm = r.u16(head + 18) || 1000;
    this.bbox = [r.i16(head + 36), r.i16(head + 38), r.i16(head + 40), r.i16(head + 42)];
    this.locFormat = r.i16(head + 50);
    const hh = this.tables.hhea.offset;
    this.ascent = r.i16(hh + 4); this.descent = r.i16(hh + 6);
    this.numHMetrics = r.u16(hh + 34);
    this.numGlyphs = r.u16(this.tables.maxp.offset + 4);
    this.capHeight = Math.round(this.ascent * 0.7);
    this.fsType = 0; this.weight = 400;
    const os2 = this.tables['OS/2'];
    if (os2 && os2.length >= 10) {
      const o = os2.offset;
      this.weight = r.u16(o + 4); this.fsType = r.u16(o + 8);
      if (os2.length >= 72) { this.ascent = r.i16(o + 68) || this.ascent; this.descent = r.i16(o + 70) || this.descent; }
      if (r.u16(o) >= 2 && os2.length >= 90) this.capHeight = r.i16(o + 88) || this.capHeight;
    }
    this.italicAngle = 0; this.fixedPitch = false;
    const post = this.tables.post;
    if (post && post.length >= 16) { this.italicAngle = r.u32(post.offset + 4) / 65536; if (this.italicAngle >= 32768) this.italicAngle -= 65536; this.fixedPitch = r.u32(post.offset + 12) !== 0; }
    this.psName = this._name(6) || this._name(4) || 'VoltCADFont';
    this.psName = this.psName.replace(/[^A-Za-z0-9\-_.]/g, '').slice(0, 60) || 'VoltCADFont';
    this.family = this._name(1) || this.psName;
    this.cmap = this._cmap();
  }

  /** OS/2 fsType: yalnız "restricted license" (0x0002, düzenleme/önizleme bitleri yok) ve "bitmap only" (0x0200) gömmeyi engeller */
  get embeddable() { return (this.fsType & 0x000f) !== 0x0002 && !(this.fsType & 0x0200); }
  get noSubset() { return !!(this.fsType & 0x0100); }

  _name(id) {
    const t = this.tables.name;
    if (!t) return '';
    const r = this.r, o = t.offset;
    const count = r.u16(o + 2), strOff = o + r.u16(o + 4);
    let mac = '';
    for (let i = 0; i < count; i++) {
      const p = o + 6 + i * 12;
      const pid = r.u16(p), eid = r.u16(p + 2), nid = r.u16(p + 6), len = r.u16(p + 8), so = strOff + r.u16(p + 10);
      if (nid !== id || so + len > this.bytes.length) continue;
      if (pid === 3 || pid === 0) {
        let s = '';
        for (let k = 0; k + 1 < len; k += 2) s += String.fromCharCode(r.u16(so + k));
        if (s) return s;
      } else if (pid === 1 && eid === 0 && !mac) { for (let k = 0; k < len; k++) mac += String.fromCharCode(this.bytes[so + k]); }
    }
    return mac;
  }

  _cmap() {
    const r = this.r, o = this.tables.cmap.offset;
    const n = r.u16(o + 2);
    let best = null, score = -1;
    for (let i = 0; i < n; i++) {
      const p = o + 4 + i * 8;
      const pid = r.u16(p), eid = r.u16(p + 2), so = o + r.u32(p + 4);
      const fmt = r.u16(so);
      const sc = fmt === 12 && (pid === 3 && eid === 10 || pid === 0) ? 3 : fmt === 4 && (pid === 3 && eid === 1 || pid === 0) ? 2 : fmt === 4 && pid === 3 && eid === 0 ? 1 : -1;
      if (sc > score) { score = sc; best = so; }
    }
    const map = new Map();
    let work = 0x120000; // Ü7 fuzz: geçerli cmap'te aralıklar ayrıktır (≤ U+10FFFF); çakışan aralıklar milyarlarca tur dönüyordu
    if (best == null) return map;
    const fmt = r.u16(best);
    if (fmt === 4) {
      const segX2 = r.u16(best + 6), ends = best + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
      for (let s = 0; s < segX2; s += 2) {
        const end = r.u16(ends + s), start = r.u16(starts + s), delta = r.i16(deltas + s), ro = r.u16(ranges + s);
        for (let c = start; c <= end && c !== 0xffff && work-- > 0; c++) {
          let g;
          if (!ro) g = (c + delta) & 0xffff;
          else { const gp = ranges + s + ro + (c - start) * 2; if (gp + 2 > this.bytes.length) break; g = r.u16(gp); if (g) g = (g + delta) & 0xffff; }
          if (g && g < this.numGlyphs) map.set(c, g);
        }
      }
    } else if (fmt === 12) {
      const ng = r.u32(best + 12);
      for (let i = 0; i < ng && work > 0; i++) {
        const p = best + 16 + i * 12;
        const a = r.u32(p), z = Math.min(r.u32(p + 4), a + 0x20000), g0 = r.u32(p + 8);
        for (let c = a; c <= z && work-- > 0; c++) { const g = g0 + (c - a); if (g && g < this.numGlyphs) map.set(c, g); }
      }
    }
    return map;
  }

  gid(ch) { return this.cmap.get(typeof ch === 'number' ? ch : ch.codePointAt(0)) || 0; }
  covers(str) { for (const ch of String(str)) if (!this.gid(ch) && !/\s/.test(ch)) return false; return true; }
  advance(gid) {
    const r = this.r, o = this.tables.hmtx.offset, n = this.numHMetrics;
    if (!n) return this.unitsPerEm / 2;
    return r.u16(o + Math.min(gid, n - 1) * 4);
  }
  /** Dizginin genişliği (font birimi) */
  width(str) { let w = 0; for (const ch of String(str)) w += this.advance(this.gid(ch)); return w; }

  _glyphRange(gid) {
    const r = this.r, lo = this.tables.loca.offset;
    const a = this.locFormat ? r.u32(lo + gid * 4) : r.u16(lo + gid * 2) * 2;
    // Ü7 fuzz: aralık tabloya kırpılır (bazı yazı tipleri son glifin dolgusunu tablo boyuna katmaz); ters aralık boş sayılır
    const z = Math.min(this.locFormat ? r.u32(lo + gid * 4 + 4) : r.u16(lo + gid * 2 + 2) * 2, this.tables.glyf.length);
    return z > a ? [a, z] : [0, 0];
  }

  /** Bileşik gliflerin parçaları dahil alt küme glif kümesi */
  closure(gids) {
    const out = new Set([0]), stack = [...gids].filter((g) => g >= 0 && g < this.numGlyphs);
    const r = this.r, go = this.tables.glyf.offset;
    while (stack.length) {
      const g = stack.pop();
      if (out.has(g) && g !== 0) continue;
      out.add(g);
      const [a, z] = this._glyphRange(g);
      if (z - a < 10 || r.i16(go + a) >= 0) continue;
      let p = go + a + 10, flags, guard = 0;
      do {
        if (p + 4 > go + z || ++guard > 256) break;
        flags = r.u16(p); const comp = r.u16(p + 2); p += 4;
        p += flags & 1 ? 4 : 2;
        p += flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0;
        if (comp < this.numGlyphs && !out.has(comp)) stack.push(comp);
      } while (flags & 0x20);
    }
    return out;
  }

  /** Alt küme TTF baytları (glif numaraları korunur). keep: Set<gid> */
  subset(keep) {
    // fsType "no subsetting": bütün glifler korunur (yine de yalnız PDF'in gerektirdiği tablolar yazılır; .ttc yüzü ayrılır)
    const all = this.noSubset ? { has: () => true } : this.closure(keep);
    const go = this.tables.glyf.offset;
    const parts = [], loca = new Uint32Array(this.numGlyphs + 1);
    let len = 0;
    for (let g = 0; g < this.numGlyphs; g++) {
      loca[g] = len;
      if (!all.has(g)) continue;
      const [a, z] = this._glyphRange(g);
      if (z <= a) continue;
      const pad = (4 - ((z - a) & 3)) & 3;
      parts.push(this.bytes.subarray(go + a, go + z));
      if (pad) parts.push(new Uint8Array(pad));
      len += z - a + pad;
      // Ü7 fuzz: glifler glyf tablosunu paylaşmaz; aynı büyük aralığı gösteren binlerce glif gigabaytlar ayırıyordu
      if (len > 2 * this.tables.glyf.length + 4 * this.numGlyphs) throw new Error('TTF: glif dizini tutarsız');
    }
    loca[this.numGlyphs] = len;
    const glyf = new Uint8Array(len);
    let q = 0;
    for (const p of parts) { glyf.set(p, q); q += p.length; }
    const locaB = new Uint8Array((this.numGlyphs + 1) * 4);
    const lv = new DataView(locaB.buffer);
    for (let i = 0; i <= this.numGlyphs; i++) lv.setUint32(i * 4, loca[i]);
    const tbl = (t) => (this.tables[t] ? this.bytes.slice(this.tables[t].offset, this.tables[t].offset + this.tables[t].length) : null);
    const head = tbl('head');
    const hv = new DataView(head.buffer);
    hv.setUint32(8, 0); // checkSumAdjustment (sonra hesaplanır)
    hv.setInt16(50, 1); // indexToLocFormat: uzun
    const out = { head, hhea: tbl('hhea'), hmtx: tbl('hmtx'), maxp: tbl('maxp'), glyf, loca: locaB };
    // cmap / OS/2 / post: PDF için zorunlu değil ama sembolik olmayan TrueType'ta görüntüleyiciler cmap (3,1) bekler
    for (const t of ['cvt ', 'fpgm', 'prep', 'cmap', 'OS/2', 'post']) { const x = tbl(t); if (x) out[t] = x; }
    return writeSfnt(out);
  }
}

const checksum = (b) => {
  let s = 0;
  const n = b.length, v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 0; i < n; i += 4) {
    const w = i + 4 <= n ? v.getUint32(i) : ((b[i] << 24) | ((b[i + 1] || 0) << 16) | ((b[i + 2] || 0) << 8) | (b[i + 3] || 0)) >>> 0;
    s = (s + w) >>> 0;
  }
  return s;
};

/** Tablo sözlüğünden sfnt (TrueType) dosyası yazar; head.checkSumAdjustment hesaplanır */
export function writeSfnt(tables) {
  const tags = Object.keys(tables).sort();
  const nt = tags.length;
  let es = 0; while ((1 << (es + 1)) <= nt) es++;
  const sr = (1 << es) * 16;
  let off = 12 + nt * 16;
  const recs = tags.map((t) => { const b = tables[t]; const r = { t, b, off, len: b.length }; off += (b.length + 3) & ~3; return r; });
  const out = new Uint8Array(off);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x00010000); v.setUint16(4, nt); v.setUint16(6, sr); v.setUint16(8, es); v.setUint16(10, nt * 16 - sr);
  recs.forEach((r, i) => {
    const p = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[p + k] = r.t.charCodeAt(k);
    v.setUint32(p + 4, checksum(r.b)); v.setUint32(p + 8, r.off); v.setUint32(p + 12, r.len);
    out.set(r.b, r.off);
  });
  const h = recs.find((r) => r.t === 'head');
  if (h) v.setUint32(h.off + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return out;
}

export function parseTTF(bytes, { face = 0 } = {}) { return new TrueTypeFont(bytes, face); }

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const utf16hex = (cp) => (typeof cp === 'string' ? [...cp].map((c) => utf16hex(c.codePointAt(0))).join('') : cp > 0xffff ? hex4(0xd800 + ((cp - 0x10000) >> 10)) + hex4(0xdc00 + ((cp - 0x10000) & 0x3ff)) : hex4(cp));

/** PDF'e gömülecek yazı tipi: kullanılan glifleri toplar (bütün sayfalar), sonunda alt kümeyi üretir */
export class EmbeddedFont {
  constructor(font, res = 'FU') {
    this.font = font; this.res = res;
    this.used = new Map(); // gid → codepoint ya da kaynak metin (ToUnicode; ör. lam-elif bitişiği iki harf)
  }
  has(ch) { return !!this.font.gid(ch); }
  covers(str) { return this.font.covers(str); }
  /** Büyük harf yüksekliği / em */
  get capRatio() { return Math.max(0.3, Math.min(1, (this.font.capHeight || this.font.ascent * 0.7) / this.font.unitsPerEm)); }
  /** Dizgi genişliği (em cinsinden) */
  widthEm(str) { return this.font.width(str) / this.font.unitsPerEm; }
  /** Dizgiyi glif numaralarına çevirir (onaltılık, Identity-H) ve kullanılanları kaydeder */
  encode(str, uni = null) { // uni: karakter başına kaynak metin (biçimlenmiş Arapça glif → taban harfler; kopyalama ve arama için)
    let h = '', i = 0;
    for (const ch of String(str)) {
      const cp = ch.codePointAt(0), g = this.font.gid(cp), u = uni?.[i++];
      if (g && !this.used.has(g)) this.used.set(g, u && u !== ch ? u : cp);
      h += hex4(g);
    }
    return `<${h}>`;
  }
  /** Alt küme etiketi: kullanılan gliflerden türetilen 6 büyük harf (aynı girdi → aynı ad) */
  tag() {
    let x = 2166136261;
    for (const g of [...this.used.keys()].sort((a, b) => a - b)) { x ^= g; x = Math.imul(x, 16777619) >>> 0; }
    let s = '';
    for (let i = 0; i < 6; i++) { s += String.fromCharCode(65 + (x % 26)); x = Math.floor(x / 26) + i * 7919; }
    return s;
  }
  /** /W dizisi (kullanılan glifler; 1000 birim/em) */
  widthsArray() {
    const k = 1000 / this.font.unitsPerEm;
    const gids = [...this.used.keys()].sort((a, b) => a - b);
    const out = [];
    let i = 0;
    while (i < gids.length) {
      const start = gids[i], ws = [Math.round(this.font.advance(start) * k)];
      while (i + 1 < gids.length && gids[i + 1] === gids[i] + 1) { i++; ws.push(Math.round(this.font.advance(gids[i]) * k)); }
      out.push(`${start} [${ws.join(' ')}]`);
      i++;
    }
    return `[${out.join(' ')}]`;
  }
  toUnicodeCMap() {
    const ent = [...this.used.entries()].sort((a, b) => a[0] - b[0]);
    const blocks = [];
    for (let i = 0; i < ent.length; i += 100) {
      const ch = ent.slice(i, i + 100);
      blocks.push(`${ch.length} beginbfchar\n${ch.map(([g, cp]) => `<${hex4(g)}> <${typeof cp === 'string' ? [...cp].map((c) => utf16hex(c.codePointAt(0))).join('') : utf16hex(cp)}>`).join('\n')}\nendbfchar`);
    }
    return `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${blocks.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
  }
  /**
   * buildPdf girdisi. deflate: async (bytes) => {data, filter}
   * @returns {Promise<{res, baseFont, widths, descriptor, fontFile:{data, filter, length1}, toUnicode:{data, filter}}>}
   */
  async pdfParts(deflate) {
    const f = this.font, k = 1000 / f.unitsPerEm;
    const raw = f.subset(new Set(this.used.keys()));
    const z = await deflate(raw);
    const tu = await deflate(new TextEncoder().encode(this.toUnicodeCMap()));
    const baseFont = `${f.noSubset ? '' : this.tag() + '+'}${f.psName}`;
    let flags = 32; // nonsymbolic
    if (f.fixedPitch) flags |= 1;
    if (f.italicAngle) flags |= 64;
    const r = (v) => Math.round(v * k);
    const descriptor = `/FontName /${baseFont} /Flags ${flags} /FontBBox [${f.bbox.map(r).join(' ')}] /ItalicAngle ${+f.italicAngle.toFixed(2)} /Ascent ${r(f.ascent)} /Descent ${r(f.descent)} /CapHeight ${r(f.capHeight)} /StemV ${f.weight >= 600 ? 120 : 80}`;
    return { res: this.res, baseFont, widths: this.widthsArray(), descriptor, fontFile: { data: z.data, filter: z.filter, length1: raw.length }, toUnicode: { data: tu.data, filter: tu.filter } };
  }
}
