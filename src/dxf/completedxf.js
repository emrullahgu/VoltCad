// Eksik tablolu DXF'i LibreDWG okumadan önce tamamlama (dosya uyumu). Saf modül, işçide çalışır.
// AutoCAD tabloda tanımı olmayan katmanı (8) varsayılan özelliklerle kurar; yalnız ENTITIES bölümü olan dosyayı da açar. LibreDWG ise
// tanımsız adı yitirir (bütün nesneler "0" katmanına düşer) ve HEADER'sız dosyayı boş açar. Ölçüm, CNC ve çevirici programların
// çıktılarında ikisi de sıktır. Eksik kayıtlar LibreDWG'ye verilen kopyaya eklenir; kaynak metin (yama) olduğu gibi kalır.
import { nameKey } from './sourcedoc.js';
import { BlockOwners, giveOwners } from './blockowners.js';
import { inPaper } from './paperspace.js';

const VIRTUAL_LT = new Set(['', 'BYLAYER', 'BYBLOCK', 'CONTINUOUS']);

/** Taramada (src/dxfpass.js scanDxfPass) kullanılan ve tanımlı adları toplar */
export class NeedCollector {
  constructor() { this.used = new Map(); this.usedLt = new Map(); this.usedSt = new Map(); this.have = { LAYER: new Set(), LTYPE: new Set(), STYLE: new Set() }; this.secs = new Set(); this.sub = false; this.ents = 0; this.seed = 0; this.top = 0; this.model = false; this.paper = 0; this.own = new BlockOwners(); }
  section(n) { this.secs.add(n); this.own.cur = null; }
  /** BLOCKS bölümündeki blok adı */
  block(n, r) { this.own.block(n, r); if (/^[*$]MODEL_SPACE$/i.test(n)) this.model = true; else if (/^[*$]PAPER_SPACE$/i.test(n)) this.paper = 2; }
  /** Başlıktaki $HANDSEED (onaltılık) */
  handseed(v) { this.seed = parseInt(v, 16) || 0; }
  table(t, r) { if (t === 'BLOCK_RECORD') this.own.record(r); const h = r.find((p) => p[0] === 5 || p[0] === 105); if (h) this.top = Math.max(this.top, parseInt(h[1], 16) || 0); const s = this.have[t], v = s && r.find((p, i) => i && p[0] === 2)?.[1]; if (v != null) s.add(nameKey(v)); }
  entity(r) {
    this.ents++; if (r[0][1] !== 'BLOCK') this.own.entity(r); if (!this.paper && inPaper(r)) this.paper = 1;
    let st = false;
    for (let i = 1; i < r.length; i++) {
      const [c, v] = r[i];
      if (c >= 1000) break;
      if (c === 5) { const h = parseInt(v, 16); if (h > this.top && h < 2 ** 52) this.top = h; }
      if (c === 8) { if (!this.used.has(v)) this.used.set(v, nameKey(v)); } else if (c === 6) { if (!this.usedLt.has(v)) this.usedLt.set(v, nameKey(v)); } else if (c === 7 && !st && /TEXT|ATT/i.test(r[0][1])) { st = true; if (!this.usedSt.has(v)) this.usedSt.set(v, nameKey(v)); } else if (c === 100) this.sub = true;
    }
  }
  /** Eksik yoksa null */
  finish(ver = '') {
    const miss = (m, have, skip = () => false) => { const seen = new Set(), o = []; for (const [v, k] of m) if (k && !have.has(k) && !seen.has(k) && !skip(k)) { seen.add(k); o.push(String(v).trim()); } return o; };
    const layers = miss(this.used, this.have.LAYER, (k) => k === '0' && !this.have.LAYER.size), ltypes = miss(this.usedLt, this.have.LTYPE, (k) => VIRTUAL_LT.has(k)), styles = miss(this.usedSt, this.have.STYLE, (k) => k === 'STANDARD');
    const header = !this.secs.has('HEADER') && this.ents > 0;
    // tohum yok ya da küçük: LibreDWG blok başlığına sonraki bir varlığın tutamacını veriyor, blok eklemesi adsız kalıyordu
    const own = (ver || (this.sub ? 'AC1015' : '')) >= 'AC1012' ? this.own.finish(Math.max(this.top, this.seed - 1)) : null; // blok üyelerinin sahibi yok (330)
    const seed = own?.next ? own.next.toString(16).toUpperCase() : this.top >= this.seed && this.top > 0 ? (this.top + 1).toString(16).toUpperCase() : null;
    // *Model_Space bloğu yok (yalnız ENTITIES bölümlü dosya): LibreDWG nesnelerin hiçbirini vermiyor ya da ilk bloğu model uzayı sayıyordu
    const model = !this.model && this.ents > 0;
    const paper = !model && this.paper === 1; // kâğıt nesnesi var, *Paper_Space bloğu yok
    return model || paper || layers.length || ltypes.length || styles.length || header || seed || own ? { layers, ltypes, styles, header, seed, model, own, paper, sub: this.sub } : null;
  }
}

/** Metni dosyanın kod sayfasına çevirir (label: TextDecoder etiketi); karşılığı olmayan karakter \U+XXXX olur */
function encoder(label) {
  if (/^utf-?8$/i.test(label)) { const te = new TextEncoder(); return (s) => te.encode(s); }
  const rev = new Map();
  try { const dec = new TextDecoder(label); for (let b = 128; b < 256; b++) { const c = dec.decode(Uint8Array.of(b)); if (c.length === 1 && c !== '\ufffd') rev.set(c, b); } } catch { /* yalnız ASCII */ }
  return (s) => {
    const o = [];
    for (const c of s) { const k = c.charCodeAt(0); if (k < 128) o.push(k); else if (rev.has(c)) o.push(rev.get(c)); else for (const q of '\\U+' + k.toString(16).toUpperCase().padStart(4, '0')) o.push(q.charCodeAt(0)); }
    return Uint8Array.from(o);
  };
}

/** Tablo bölümünün satır taraması (bayt düzeyinde; BLOCKS / ENTITIES başında durur, varlıklara inilmez) */
function findTables(u8) {
  let pos = u8[0] === 0xef && u8[1] === 0xbb ? 3 : 0;
  const line = () => { if (pos >= u8.length) return null; let e = u8.indexOf(10, pos); if (e < 0) e = u8.length; let s = ''; for (let i = pos; i < e && i - pos < 80; i++) s += String.fromCharCode(u8[i]); pos = e + 1; return s.trim(); };
  const out = { start: pos, entities: -1, headerEnd: -1, tables: -1, tablesEnd: -1, tab: {} };
  let sec = '', cur = null, prev = '';
  for (;;) {
    const at = pos, c = line(); if (c === null) break;
    const v = line(); if (v === null) break;
    if (c === '0') {
      prev = v.toUpperCase();
      if (prev === 'ENDTAB' && cur) { out.tab[cur] = at; cur = null; }
      if (prev === 'ENDSEC') { if (sec === 'HEADER') { out.headerEnd = pos; out.headerAt = at; } if (sec === 'TABLES') out.tablesEnd = at; sec = ''; }
      if (prev === 'SECTION') out.secAt = at;
    } else if (c === '2') {
      if (prev === 'SECTION') { sec = v.toUpperCase(); if (sec === 'TABLES') out.tables = pos; if (sec === 'BLOCKS' || sec === 'ENTITIES') { out.entities = out.secAt; if (sec === 'BLOCKS') out.blocks = pos; return out; } prev = ''; } else if (prev === 'TABLE') { cur = v.toUpperCase(); prev = ''; }
    }
  }
  return out;
}

/** need: NeedCollector.finish(); label: dosyanın TextDecoder etiketi; ver: $ACADVER → eksikleri eklenmiş bayt kopyası */
export function completeDxf(u8, need, label = 'windows-1252', ver = '') {
  if (need.own) u8 = giveOwners(u8, need.own);
  const enc = encoder(label), F = findTables(u8), sub = (ver || (need.sub ? 'AC1015' : 'AC1009')) >= 'AC1012';
  const rec = {
    LAYER: need.layers.map((n) => ['0', 'LAYER', ...(sub ? ['100', 'AcDbSymbolTableRecord', '100', 'AcDbLayerTableRecord'] : []), '2', n, '70', '0', '62', '7', '6', 'CONTINUOUS']),
    LTYPE: need.ltypes.map((n) => ['0', 'LTYPE', ...(sub ? ['100', 'AcDbSymbolTableRecord', '100', 'AcDbLinetypeTableRecord'] : []), '2', n, '70', '0', '3', '', '72', '65', '73', '0', '40', '0.0']),
    STYLE: need.styles.map((n) => ['0', 'STYLE', ...(sub ? ['100', 'AcDbSymbolTableRecord', '100', 'AcDbTextStyleTableRecord'] : []), '2', n, '70', '0', '40', '0.0', '41', '1.0', '50', '0.0', '71', '0', '42', '2.5', '3', 'txt', '4', '']),
    BLOCK_RECORD: (need.own?.add || []).map(([n, h]) => ['0', 'BLOCK_RECORD', '5', h, '100', 'AcDbSymbolTableRecord', '100', 'AcDbBlockTableRecord', '2', n]),
  };
  const text = (a) => a.map((r) => r.join('\r\n') + '\r\n').join('');
  const ins = []; // [konum, metin]
  let head = '', whole = '';
  if (need.header) head = text([['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', need.sub ? 'AC1015' : 'AC1009', ...(need.seed ? ['9', '$HANDSEED', '5', need.seed] : []), '0', 'ENDSEC']]);
  else if (need.seed && F.headerAt != null) ins.push([F.headerAt, text([['9', '$HANDSEED', '5', need.seed]])]);
  for (const t of ['LTYPE', 'LAYER', 'STYLE', 'BLOCK_RECORD']) {
    if (!rec[t].length) continue;
    if (F.tab[t] != null) ins.push([F.tab[t], text(rec[t])]);
    else whole += text([['0', 'TABLE', '2', t, ...(sub ? ['100', 'AcDbSymbolTable'] : []), '70', String(rec[t].length)]]) + text(rec[t]) + text([['0', 'ENDTAB']]);
  }
  if (whole && F.tablesEnd >= 0) ins.push([F.tablesEnd, whole]);
  else if (whole) { const at = F.headerEnd >= 0 ? F.headerEnd : F.start; ins.push([at, text([['0', 'SECTION', '2', 'TABLES']]) + whole + text([['0', 'ENDSEC']])]); }
  if ((need.model || need.paper) && F.entities >= 0) {
    const def = (n) => ['0', 'BLOCK', '8', '0', '2', n, '70', '0', '10', '0.0', '20', '0.0', '30', '0.0', '3', n, '1', '', '0', 'ENDBLK', '8', '0'], both = text((need.model ? ['*Model_Space', '*Paper_Space'] : ['*Paper_Space']).map(def));
    ins.push(F.blocks != null ? [F.blocks, both] : [F.entities, text([['0', 'SECTION', '2', 'BLOCKS']]) + both + text([['0', 'ENDSEC']])]);
  }
  if (head) ins.unshift([F.start, head]);
  ins.sort((a, b) => a[0] - b[0]); // aynı konumda sıra korunur
  const parts = ins.map(([at, s]) => [at, enc(s)]), out = new Uint8Array(u8.length + parts.reduce((s, p) => s + p[1].length, 0));
  let o = 0, from = 0;
  for (const [at, b] of parts) { out.set(u8.subarray(from, at), o); o += at - from; out.set(b, o); o += b.length; from = at; }
  out.set(u8.subarray(from), o);
  return out;
}
