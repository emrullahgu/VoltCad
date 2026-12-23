// DXF metnini (VoltCAD DXF 2004 çıktısı veya herhangi bir ASCII DXF) DWG yazıcısının kullanacağı yapıya ayırır.
// Grup kodları değiştirilmeden saklanır; alt varlıklar (POLYLINE→VERTEX…SEQEND, INSERT→ATTRIB…SEQEND) üst varlığa bağlanır.
// Saf modül (DOM yok).

/** DXF kayıt nesnesi: tür + [kod, değer] çiftleri + yardımcılar */
export class Rec {
  constructor(type) { this.type = type; this.pairs = []; this.children = null; this.seqend = null; }
  /** ilk eşleşen grup kodunun değeri (dize) */
  s(code, def = undefined) { for (const [c, v] of this.pairs) if (c === code) return v; return def; }
  /** sayısal değer */
  n(code, def = 0) { const v = this.s(code); if (v === undefined) return def; const x = Number(v); return Number.isFinite(x) ? x : def; }
  i(code, def = 0) { return Math.trunc(this.n(code, def)); }
  has(code) { return this.pairs.some((p) => p[0] === code); }
  all(code) { const out = []; for (const [c, v] of this.pairs) if (c === code) out.push(v); return out; }
  /** nokta: (c, c+10, c+20) */
  pt(code, def = null) {
    if (!this.has(code) && def) return def;
    return { x: this.n(code), y: this.n(code + 10), z: this.n(code + 20) };
  }
  get handle() { return this.s(5) ?? this.s(105); }
  get owner() { return this.s(330); }
  /** 100 alt sınıf işaretinden sonraki çiftler (aynı kodun farklı alt sınıflarda farklı anlamı olduğunda) */
  after(marker) {
    const i = this.pairs.findIndex((p) => p[0] === 100 && p[1] === marker);
    const r = new Rec(this.type); r.pairs = i < 0 ? [] : this.pairs.slice(i + 1); return r;
  }
  /** 1001 XDATA bloklarını çıkar: [{app, items:[[kod, değer]]}] */
  xdata() {
    const out = []; let cur = null;
    for (const [c, v] of this.pairs) {
      if (c === 1001) { cur = { app: v, items: [] }; out.push(cur); } else if (c >= 1000 && cur) cur.items.push([c, v]);
    }
    return out;
  }
  /** XDATA ve uzantı sözlüğü ({ACAD_XDICTIONARY …}) dışındaki çiftler */
  get body() {
    const out = []; let depth = 0, x = false;
    for (const p of this.pairs) {
      if (p[0] >= 1000) break;
      if (p[0] === 100 && p[1] === 'AcDbXrecord') x = true; // u2-10a: XRECORD verisindeki 102 grupları (ör. ADSK_LYR_*_OVERRIDE) veridir
      if (p[0] === 102 && !x) { depth += p[1].startsWith('{') ? 1 : -1; continue; }
      if (depth > 0) continue;
      out.push(p);
    }
    return out;
  }
  /** {ACAD_REACTORS 330 …} içindeki tutamaçlar (Ü2.4) */
  get reactors() {
    const out = []; let on = false;
    for (const [c, v] of this.pairs) { if (c === 102) on = v === '{ACAD_REACTORS'; else if (on && c === 330) out.push(v); }
    return out;
  }
  /** {ACAD_XDICTIONARY 360 …} içindeki sözlük tutamacı */
  get xdic() {
    let inX = false;
    for (const [c, v] of this.pairs) {
      if (c === 102) { inX = v === '{ACAD_XDICTIONARY'; continue; }
      if (inX && c === 360) return v;
    }
    return null;
  }
}

/** Metin değerli grup kodu mu (boşlukları korunur) */
export const isTextCode = (c) => (c >= 1 && c <= 9) || c === 100 || c === 102 || (c >= 300 && c <= 309) || (c >= 410 && c <= 419)
  || (c >= 430 && c <= 439) || (c >= 470 && c <= 479) || c === 999 || (c >= 1000 && c <= 1003);

/** DXF metni → {header, classes, tables, blocks, entities, objects, errors} */
export function scanDxf(text) {
  const lines = String(text).split(/\r\n|\n|\r/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const c = parseInt(lines[i].trim(), 10);
    if (!Number.isFinite(c)) { if (lines[i].trim() === '') { i--; continue; } break; }
    pairs.push([c, lines[i + 1]]);
  }
  const out = { header: new Map(), classes: [], tables: new Map(), blocks: [], entities: [], objects: [], errors: [] };
  let k = 0;
  const nextRec = () => {
    const [c, v] = pairs[k];
    if (c !== 0) { k++; return null; }
    const r = new Rec(v.trim()); k++;
    while (k < pairs.length && pairs[k][0] !== 0) {
      const [cc, vv] = pairs[k];
      // sayısal kodlarda baştaki/sondaki boşluk anlamsız; metin kodlarında (1, 2, 3, 7, 1000 …) korunur
      r.pairs.push([cc, isTextCode(cc) ? vv : vv.trim()]);
      k++;
    }
    return r;
  };
  // varlık akışını alt varlıklarla grupla
  const groupEnts = (list) => {
    const res = [];
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.type === 'POLYLINE' || (e.type === 'INSERT' && e.i(66) === 1)) {
        const sub = e.type === 'POLYLINE' ? 'VERTEX' : 'ATTRIB';
        e.children = [];
        let j = i + 1;
        while (j < list.length && list[j].type === sub) e.children.push(list[j++]);
        if (j < list.length && list[j].type === 'SEQEND') e.seqend = list[j++];
        i = j - 1;
      }
      res.push(e);
    }
    return res;
  };
  while (k < pairs.length) {
    const [c, v] = pairs[k];
    if (c === 0 && v.trim() === 'SECTION') {
      k++;
      const name = pairs[k]?.[0] === 2 ? pairs[k][1].trim() : ''; k++;
      if (name === 'HEADER') {
        let cur = null;
        while (k < pairs.length && !(pairs[k][0] === 0 && pairs[k][1].trim() === 'ENDSEC')) {
          const [cc, vv] = pairs[k++];
          if (cc === 9) { cur = vv.trim().replace(/^\$/, ''); out.header.set(cur, []); } else if (cur) out.header.get(cur).push([cc, isTextCode(cc) ? vv : vv.trim()]);
        }
        k++;
        continue;
      }
      const recs = [];
      while (k < pairs.length && !(pairs[k][0] === 0 && pairs[k][1].trim() === 'ENDSEC')) { const r = nextRec(); if (r) recs.push(r); }
      k++;
      if (name === 'CLASSES') out.classes = recs;
      else if (name === 'TABLES') {
        let t = null;
        for (const r of recs) {
          if (r.type === 'TABLE') { t = { name: r.s(2, '').trim(), head: r, records: [] }; out.tables.set(t.name, t); } else if (r.type === 'ENDTAB') t = null;
          else if (t) t.records.push(r);
        }
      } else if (name === 'BLOCKS') {
        let b = null; let ents = [];
        for (const r of recs) {
          if (r.type === 'BLOCK') { b = { block: r, ents: [], endblk: null }; ents = []; } else if (r.type === 'ENDBLK') { if (b) { b.endblk = r; b.ents = groupEnts(ents); out.blocks.push(b); } b = null; } else if (b) ents.push(r);
        }
      } else if (name === 'ENTITIES') out.entities = groupEnts(recs);
      else if (name === 'OBJECTS') out.objects = recs;
      continue;
    }
    if (c === 0 && v.trim() === 'EOF') break;
    k++;
  }
  return out;
}

/** Başlık değişkeninin ilk değeri (sayı/dize) */
export function hdrVal(header, name, code) {
  const p = header.get(name); if (!p || !p.length) return undefined;
  const q = code == null ? p[0] : p.find((x) => x[0] === code); if (!q) return undefined;
  const n = Number(q[1]); return Number.isFinite(n) && q[0] < 1000 && !(q[0] >= 1 && q[0] <= 9) ? n : q[1];
}
/** Başlık nokta değişkeni */
export function hdrPt(header, name) {
  const p = header.get(name); if (!p) return undefined;
  const g = (c) => { const q = p.find((x) => x[0] === c); return q ? Number(q[1]) || 0 : 0; };
  return { x: g(10), y: g(20), z: g(30) };
}
