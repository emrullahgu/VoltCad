// Blok üyelerinin sahibi (dosya uyumu). Saf modül, işçide çalışır.
// Blok tanımındaki nesnenin sahibi (330: BLOCK_RECORD tutamacı) R13/R14 dosyalarında ve basit dışa aktarıcıların R2000+ dosyalarında
// yazılmaz; AutoCAD nesneyi içinde bulunduğu BLOCK'a verir. LibreDWG ise sahibi yazılmayanı model uzayına koyuyor, blok boş kalıyordu;
// BLOCK_RECORD tablosu da yoksa blok hiç oluşmuyordu. BLOCK kaydının kendi sahibi yoksa da INSERT'ler blok adını bulamıyordu. Eksik sahip ve kayıtlar LibreDWG'ye verilen kopyaya eklenir.
// ENTITIES'teki nesnenin sahibi hiçbir BLOCK_RECORD'u göstermiyorsa (tablo yok, sahip yine de "1F") LibreDWG nesneyi düşürüyor, model boş açılıyordu: o sahip silinir.
import { nameKey } from './sourcedoc.js';

/** Sahibi blok kaydı değil, üst nesne (POLYLINE, INSERT) olan alt kayıtlar */
const SUB = new Set(['VERTEX', 'SEQEND', 'ATTRIB']);
const hex = (v) => { const n = parseInt(v, 16); return n > 0 ? n.toString(16).toUpperCase() : ''; };

/** Tarama sırasında (NeedCollector) blokları ve sahipsiz üyelerini izler */
export class BlockOwners {
  constructor() { this.recs = []; this.handles = new Set(); this.blocks = []; this.cur = null; this.top = 0xff; this.stray = false; this.good = 0; this.lost = new Map(); }
  record(r) { const h = hex(r.find((p) => p[0] === 5)?.[1]); this.recs.push({ key: nameKey(r.find((p, i) => i && p[0] === 2)?.[1] ?? ''), h }); if (h) this.handles.add(h); }
  block(name, r) { this.blocks.push((this.cur = { name, miss: false, h: hex(r.find((p) => p[0] === 5)?.[1]) })); this.entity(r); }
  seen(h) { this.top = Math.max(this.top, parseInt(h, 16) || 0); }
  /** Tutamaç bir BLOCK_RECORD'un mu */
  knows(h) { return this.handles.has(hex(h)); }
  entity(r) {
    if (SUB.has(r[0][1].toUpperCase())) return;
    let grp = false;
    for (let i = 1; i < r.length && r[i][0] !== 100; i++) {
      if (r[i][0] === 102) grp = r[i][1].trim().startsWith('{');
      else if (r[i][0] === 330 && !grp) { if (this.knows(r[i][1])) { this.good++; return; } const h = hex(r[i][1]); if (h) this.lost.set(h, (this.lost.get(h) || 0) + 1); if (!this.cur) this.stray = true; break; }
    }
    if (this.cur) this.cur.miss = true;
  }
  /** Sahibi dosyada hiç tanımlı olmayan nesne sayısı (yerine konur ama bildirilir). Tablo yoksa ya da çoğu sahip boşsa hasar değil, dışa aktarıcının yazımıdır */
  orphans(text) {
    if (!this.lost.size || !this.recs.length) return 0;
    for (const m of text.matchAll(/(?:^|\n)[ \t]*(?:5|105)[ \t]*\r?\n[ \t]*([0-9A-Fa-f]{1,16})(?=\s)/g)) this.lost.delete(hex(m[1]));
    let n = 0; for (const k of this.lost.values()) n += k;
    return n <= this.good ? n : 0;
  }
  /** top: dosyadaki en büyük tutamaç → {own: BLOCK sırası → sahip, defs: BLOCK sırası → tutamaç, recs: kayıt sırası → tutamaç, add: [[ad, tutamaç]], next, stray: ENTITIES'te boşa giden sahip var} ya da null */
  finish(top) {
    if (!this.stray && !this.blocks.some((b) => b.miss)) return null;
    let next = Math.max(this.top, top) + 1;
    const fresh = () => (next++).toString(16).toUpperCase(), recs = this.recs.map((x) => (x.h ? '' : (x.h = fresh()))), add = [], by = new Map();
    for (const x of this.recs) if (!by.has(x.key)) by.set(x.key, x.h);
    const own = this.blocks.map((b) => {
      const k = nameKey(b.name);
      if (!by.has(k)) { const h = fresh(); by.set(k, h); add.push([b.name, h]); }
      return b.miss ? by.get(k) : '';
    }), defs = this.blocks.map((b) => (b.h ? '' : fresh())); // BLOCK'un tutamacı: INSERT'in blok adı bununla bulunur
    return { own, defs, recs, add, next, known: this.handles, stray: this.stray };
  }
}

/** Üyelere sahip (330), tutamaçsız BLOCK ve BLOCK_RECORD'lara tutamaç (5) yazılmış bayt kopyası. o: BlockOwners.finish() */
export function giveOwners(u8, o) {
  const cut = []; // [baş, son, metin]
  let pos = u8[0] === 0xef && u8[1] === 0xbb ? 3 : 0, sec = '', type = '', ib = -1, ir = 0, own = '', at = -1, grp = false, sub = false;
  const line = () => { if (pos >= u8.length) return null; let e = u8.indexOf(10, pos); if (e < 0) e = u8.length; let s = ''; for (let i = pos; i < e && i - pos < 80; i++) s += String.fromCharCode(u8[i]); pos = e + 1; return s.trim(); };
  const put = () => { if (at >= 0 && !sub && own) cut.push([at, at, `330\r\n${own}\r\n`]); at = -1; };
  for (;;) {
    const from = pos, c = line(), v = c === null ? null : line();
    if (v === null) break;
    if (c === '0') {
      put();
      type = v.toUpperCase(); grp = false;
      if (type === 'ENDSEC') { if (sec === (o.stray ? 'ENTITIES' : 'BLOCKS')) break; sec = ''; }
      if (type === 'BLOCK_RECORD' && sec === 'TABLES') { const h = o.recs[ir++]; if (h) cut.push([pos, pos, `5\r\n${h}\r\n`]); }
      if (sec !== 'BLOCKS' && sec !== 'ENTITIES') continue;
      if (type === 'BLOCK') { own = o.own[++ib] || ''; if (o.defs[ib]) cut.push([pos, pos, `5\r\n${o.defs[ib]}\r\n`]); }
      sub = SUB.has(type);
      if (sec === 'ENTITIES') own = '';
      if (own || sec === 'ENTITIES') at = pos;
    } else if (type === 'SECTION' && c === '2') { sec = v.toUpperCase(); type = ''; } else if (at >= 0) {
      if (c === '5') at = pos; // sahip, tutamacın ardına
      else if (c === '102') grp = v.startsWith('{');
      else if (c === '100') put();
      else if (c === '330' && !grp) { if (sub ? !hex(v) : !o.known.has(hex(v))) cut.push([from, pos, sub || !own ? '' : `330\r\n${own}\r\n`]); at = -1; } // alt kayıtta 0 sahip silinir: okuyucu köşeyi yitiriyor
    }
  }
  const te = new TextEncoder(), parts = cut.map((x) => te.encode(x[2]));
  const out = new Uint8Array(cut.reduce((s, x, i) => s + parts[i].length - (x[1] - x[0]), u8.length));
  let n = 0, from = 0;
  cut.forEach(([a, b], i) => { out.set(u8.subarray(from, a), n); n += a - from; out.set(parts[i], n); n += parts[i].length; from = b; });
  out.set(u8.subarray(from), n);
  return out;
}
