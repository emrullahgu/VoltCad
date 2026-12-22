// DWG bit akışı (R13–R2000 bit kodları) — yazıcı + okuyucu + CRC-16.
// Bit kodları: B (1 bit), BB (2 bit), BS/BL/BD (2 bitlik önek + değer), RC/RS/RL/RD (ham), MC/MS (modüler),
// H (tutamaç: 4 bit kod + 4 bit bayt sayısı + büyük uçlu bayt dizisi), DD (varsayılanlı çift), BT (kalınlık), BE (ekstrüzyon).
// Bit sırası: her baytta en anlamlı bit önce (DWG "MSB first" düzeni). Çok baytlı ham değerler küçük uçludur.
// Kaynak: Open Design Alliance "Open Design Specification for .dwg files" v5.4.1, bölüm 2 (bit kodları) ve 2.14 (CRC).
// Saf modül (DOM yok); tests/dwgwrite-bits.test.js.
import { N_ } from '../i18n.js';

const F64 = new Float64Array(1);
const F64B = new Uint8Array(F64.buffer);

/** CRC-16 tablosu (çok terimli 0xA001 yansıtılmış = CRC-16/ARC; DWG bölüm/nesne CRC'si bunu kullanır). */
export const CRC_TABLE = (() => {
  const t = new Uint16Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? ((c >>> 1) ^ 0xA001) : (c >>> 1);
    t[i] = c;
  }
  return t;
})();

/** DWG CRC-16: tohum (0 veya 0xC0C1) ile [from, to) aralığı. */
export function crc16(bytes, seed = 0xC0C1, from = 0, to = bytes.length) {
  let crc = seed & 0xFFFF;
  if (to > bytes.length) to = bytes.length; // Ü7 fuzz: bozuk boy alanı (ör. 4 GB) arabelleğin ötesinde milyarlarca tur dönüyordu
  for (let i = from; i < to; i++) crc = ((crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xFF]) & 0xFFFF;
  return crc;
}

export class BitWriter {
  constructor(cap = 256) { this.buf = new Uint8Array(cap); this.pos = 0; /* bit konumu */ }
  _grow(bits) {
    const need = ((this.pos + bits + 7) >>> 3) + 1;
    if (need <= this.buf.length) return;
    let n = this.buf.length * 2; while (n < need) n *= 2;
    const b = new Uint8Array(n); b.set(this.buf); this.buf = b;
  }
  get bitLength() { return this.pos; }
  get byteLength() { return (this.pos + 7) >>> 3; }
  /** n bitlik tamsayı (n ≤ 32), en anlamlı bit önce */
  bits(v, n) {
    this._grow(n);
    for (let i = n - 1; i >= 0; i--) {
      const bit = (v >>> i) & 1;
      const byte = this.pos >>> 3, off = 7 - (this.pos & 7);
      if (bit) this.buf[byte] |= (1 << off); else this.buf[byte] &= ~(1 << off);
      this.pos++;
    }
  }
  B(v) { this.bits(v ? 1 : 0, 1); }
  BB(v) { this.bits(v & 3, 2); }
  /** 3B (R2007+ için; burada kullanılmaz ama eksiksizlik için) */
  RC(v) { this.bits(v & 0xFF, 8); }
  RS(v) { v &= 0xFFFF; this.RC(v & 0xFF); this.RC(v >>> 8); }
  RL(v) { v >>>= 0; this.RS(v & 0xFFFF); this.RS(v >>> 16); }
  RD(v) { F64[0] = +v || 0; for (let i = 0; i < 8; i++) this.RC(F64B[i]); }
  bytes(arr) { for (let i = 0; i < arr.length; i++) this.RC(arr[i]); }
  BS(v) {
    v = (v | 0) & 0xFFFF;
    if (v === 0) this.BB(2);
    else if (v === 256) this.BB(3);
    else if (v < 256) { this.BB(1); this.RC(v); }
    else { this.BB(0); this.RS(v); }
  }
  BL(v) {
    v = v | 0;
    if (v === 0) this.BB(2);
    else if (v > 0 && v < 256) { this.BB(1); this.RC(v); }
    else { this.BB(0); this.RL(v >>> 0); }
  }
  BD(v) {
    v = +v || 0;
    if (v === 0 && !Object.is(v, -0)) this.BB(2);
    else if (v === 1) this.BB(1);
    else { this.BB(0); this.RD(v); }
  }
  /** DD: varsayılan değere göre çift (00 = varsayılan, 11 = tam RD) */
  DD(v, def) { v = +v || 0; if (v === def) this.BB(0); else { this.BB(3); this.RD(v); } }
  /** BT: kalınlık (R2000+): 1 → 0.0 */
  BT(v) { v = +v || 0; if (v === 0) this.B(1); else { this.B(0); this.BD(v); } }
  /** BE: ekstrüzyon (R2000+): 1 → (0,0,1) */
  BE(p) {
    const x = +p?.x || 0, y = +p?.y || 0, z = p?.z == null ? 1 : +p.z;
    if (x === 0 && y === 0 && z === 1) this.B(1); else { this.B(0); this.BD(x); this.BD(y); this.BD(z); }
  }
  P2RD(p) { this.RD(p?.x || 0); this.RD(p?.y || 0); }
  P2BD(p) { this.BD(p?.x || 0); this.BD(p?.y || 0); }
  P3BD(p) { this.BD(p?.x || 0); this.BD(p?.y || 0); this.BD(p?.z || 0); }
  /** H: tutamaç başvurusu (kod 2 yumuşak sahip, 3 sert sahip, 4 yumuşak işaretçi, 5 sert işaretçi) */
  H(code, value) {
    let v = BigInt(value || 0);
    const out = [];
    while (v > 0n) { out.unshift(Number(v & 0xFFn)); v >>= 8n; }
    this.bits(code & 0xF, 4); this.bits(out.length, 4);
    for (const b of out) this.RC(b);
  }
  /** TV (R13–R2000): BS uzunluk (sonlandırıcı sıfır dahil) + kod sayfası baytları. Boş dize uzunluk 0. */
  TV(s) {
    const b = encodeTv(s);
    if (!b.length) { this.BS(0); return; }
    this.BS(b.length + 1); this.bytes(b); this.RC(0);
  }
  /** CMC (R13–R2000): yalnız ACI renk numarası (BS) */
  CMC(aci) { this.BS(aci == null ? 256 : aci); }
  /** Bayt sınırına hizala (doldurma bitleri 0) */
  align() { const r = this.pos & 7; if (r) this.bits(0, 8 - r); }
  /** Yazılan baytlar (son bayt sıfırla tamamlanmış) */
  toBytes() { return this.buf.slice(0, this.byteLength); }
}

/** TV için bayt dizisi: ASCII doğrudan, diğer karakterler \U+XXXX kaçışı (AutoCAD/LibreDWG R2000 kuralı). */
export function encodeTv(s) {
  const str = String(s ?? '');
  const out = [];
  for (const ch of str) {
    const c = ch.codePointAt(0);
    if (c >= 0x20 && c < 0x7F || c === 9) out.push(c);
    else if (c === 10 || c === 13) out.push(c);
    else if (c > 0xFFFF) for (const u of '\\U+' + 'FFFD') out.push(u.charCodeAt(0));
    else for (const u of '\\U+' + c.toString(16).toUpperCase().padStart(4, '0')) out.push(u.charCodeAt(0));
  }
  return out;
}

/** MC: modüler karakter (işaretli). Her bayt 7 bit; 0x80 devam, son baytta 0x40 eksi işareti. */
export function modularChar(v) {
  let neg = v < 0; let n = Math.abs(Math.trunc(v));
  const out = [];
  for (;;) {
    let b = n & 0x7F; n = Math.floor(n / 128);
    if (n === 0 && (b & 0x40) === 0) { if (neg) b |= 0x40; out.push(b); break; }
    out.push(b | 0x80);
    if (n === 0) { out.push(neg ? 0x40 : 0x00); break; }
  }
  return out;
}

/** İşaretsiz MC (nesne haritasında tutamaç farkı) */
export function modularCharU(v) {
  let n = Math.trunc(v); const out = [];
  do { let b = n & 0x7F; n = Math.floor(n / 128); if (n) b |= 0x80; out.push(b); } while (n);
  return out;
}

/** MS: modüler kısa (nesne boyutu). 15 bitlik sözcükler, küçük uçlu, 0x8000 devam. */
export function modularShort(v) {
  let n = Math.trunc(v); const out = [];
  do { let w = n & 0x7FFF; n = Math.floor(n / 32768); if (n) w |= 0x8000; out.push(w & 0xFF, w >>> 8); } while (n);
  return out;
}

export class BitReader {
  constructor(bytes, bitPos = 0) { this.buf = bytes; this.pos = bitPos; }
  bits(n) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.buf[this.pos >>> 3];
      if (byte === undefined) throw new RangeError(N_('DWG bit akışı taştı'));
      v = (v << 1) | ((byte >>> (7 - (this.pos & 7))) & 1);
      this.pos++;
    }
    return v >>> 0;
  }
  B() { return this.bits(1); }
  BB() { return this.bits(2); }
  RC() { return this.bits(8); }
  RS() { const a = this.RC(); return a | (this.RC() << 8); }
  RL() { const a = this.RS(); return (a | (this.RS() << 16)) >>> 0; }
  RD() { for (let i = 0; i < 8; i++) F64B[i] = this.RC(); return F64[0]; }
  BS() { const p = this.BB(); return p === 0 ? this.RS() : p === 1 ? this.RC() : p === 2 ? 0 : 256; }
  BL() { const p = this.BB(); return p === 0 ? (this.RL() | 0) : p === 1 ? this.RC() : 0; }
  BD() { const p = this.BB(); return p === 0 ? this.RD() : p === 1 ? 1 : 0; }
  DD(def) {
    const p = this.BB();
    if (p === 0) return def;
    F64[0] = def;
    if (p === 1) { for (let i = 0; i < 4; i++) F64B[i] = this.RC(); return F64[0]; }
    if (p === 2) { F64B[4] = this.RC(); F64B[5] = this.RC(); for (let i = 0; i < 4; i++) F64B[i] = this.RC(); return F64[0]; }
    return this.RD();
  }
  BT() { return this.B() ? 0 : this.BD(); }
  BE() { return this.B() ? { x: 0, y: 0, z: 1 } : { x: this.BD(), y: this.BD(), z: this.BD() }; }
  H() {
    const code = this.bits(4), n = this.bits(4);
    let v = 0n; for (let i = 0; i < n; i++) v = (v << 8n) | BigInt(this.RC());
    return { code, value: Number(v) };
  }
  TV() {
    const n = this.BS(); let s = '';
    for (let i = 0; i < n; i++) { const c = this.RC(); if (c) s += String.fromCharCode(c); }
    return s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  }
  CMC() { return this.BS(); }
}

/** MS okuma (bayt dizisinden, konum güncellenir) */
export function readModularShort(bytes, at) {
  let v = 0, shift = 0, i = at;
  for (;;) { const w = bytes[i] | (bytes[i + 1] << 8); i += 2; v += (w & 0x7FFF) * 2 ** shift; shift += 15; if (!(w & 0x8000)) break; }
  return { value: v, next: i };
}

/** MC okuma (işaretli=true ise son bayt 0x40 eksi işareti) */
export function readModularChar(bytes, at, signed = true) {
  let v = 0, shift = 0, i = at;
  for (;;) {
    const b = bytes[i++];
    if (b & 0x80) { v += (b & 0x7F) * 2 ** shift; shift += 7; continue; }
    if (signed) { v += (b & 0x3F) * 2 ** shift; if (b & 0x40) v = -v; } else v += (b & 0x7F) * 2 ** shift;
    break;
  }
  return { value: v, next: i };
}
