// ACIS SAT (metin) ve SAB (ikili) ayrıştırıcı + B-rep topoloji modeli — saf mantık, DOM yok.
//
// Uyarlama kaynağı: ezdxf src/ezdxf/acis/{sat.py, sab.py, entities.py, const.py} (MIT lisansı,
// © 2022-2024 Manfred Moitzi). Kayıt düzeni (ad, öznitelik işaretçisi, sürüm ≥ 700'de kimlik, sürüm ≥ 700'de "pattern"
// işaretçisi, varlık verisi), SAB etiket kodları ve topoloji alan sıraları oradan alınıp JS'te yeniden yazıldı.
// ezdxf yalnız düzlemsel yüzleri okur; analitik yüzey alanları (cone/sphere/torus/ellipse) ACIS SAT biçiminin yayımlanmış
// alan sırasına göre burada eklendi (docs/features/acis3d.md "Model").
//
// Çıktı modeli (tess.js girdisi):
//   {version, units, bodies: [{transform: [12 + scale] | null, faces: [Face]}], counts: {kayıt adı → sayı}}
//   Face = {idx, surface: Surface | null, surfaceName, reversed, double, loops: [[{edge: Edge, reversed}]]}
//   Edge = {idx, sv: [x,y,z] | null, ev: [x,y,z] | null, curve: Curve | null, reversed}
//   Surface = {kind: 'plane'|'cone'|'sphere'|'torus'|'spline'|<başka>, …parametreler}
//   Curve = {kind: 'straight'|'ellipse'|'intcurve'|<başka>, …}
import { readBs3 } from './bs3.js';
import { t } from '../i18n.js';

// ---------------------------------------------------------------- belirteçler
// Normalleştirilmiş belirteçler: sayı (number), dizgi (string; anahtar sözcükler 'forward', 'I', 'F' …),
// işaretçi {p: n}, ikili mantık {b: true|false} (SAB), vektör [x, y, z] (SAB), alt tür ayraçları '{' / '}'.

const END_MARKERS = new Set(['End-of-ACIS-data', 'End-of-ASM-data', 'Begin-of-ACIS-History-data', 'End-of-ACIS-History-data']);
const NUM_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;
const isPtr = (t) => t !== null && typeof t === 'object' && !Array.isArray(t) && 'p' in t;
const isBool = (t) => t !== null && typeof t === 'object' && !Array.isArray(t) && 'b' in t;

/** SAT metnini kayıtlara ayırır: {version, nRecords, nEntities, flags, units, records: [{name, attr, id, data}]} */
export function parseSat(text) {
  const s = String(text ?? '').replace(/\r\n?/g, '\n');
  let pos = 0;
  const nextLine = () => { if (pos >= s.length) return null; let e = s.indexOf('\n', pos); if (e < 0) e = s.length; const L = s.slice(pos, e); pos = e + 1; return L; };
  let l1 = nextLine();
  while (l1 !== null && !l1.trim()) l1 = nextLine();
  if (l1 === null) throw new Error(t('SAT: boş veri'));
  const h = l1.trim().split(/\s+/).map(Number);
  if (!Number.isFinite(h[0])) throw new Error(t('SAT: sürüm satırı okunamadı'));
  const version = h[0];
  nextLine(); // ürün kimliği / ACIS sürümü / tarih (gerekmez)
  const l3 = nextLine();
  const units = l3 ? parseFloat(l3.trim().split(/\s+/)[0]) : 1;
  const records = [];
  let cur = null;
  const tokens = [];
  const flush = () => {
    if (!tokens.length) return true;
    let k = 0;
    if (typeof tokens[0] === 'number' && tokens[0] <= 0 && Number.isInteger(tokens[0]) && typeof tokens[1] === 'string') k = 1; // "-N" sıra numarası
    const name = String(tokens[k] ?? '');
    if (END_MARKERS.has(name)) { tokens.length = 0; return false; }
    cur = makeRecord(name, tokens.slice(k + 1), version);
    records.push(cur);
    tokens.length = 0;
    return true;
  };
  const n = s.length;
  let go = true;
  while (go && pos < n) {
    const c = s.charCodeAt(pos);
    if (c === 32 || c === 9 || c === 10 || c === 13) { pos++; continue; }
    if (c === 35) { pos++; go = flush(); continue; } // '#': kayıt sonu
    if (c === 64) { // @<uzunluk> <dizgi>
      let q = pos + 1; while (q < n && s.charCodeAt(q) >= 48 && s.charCodeAt(q) <= 57) q++;
      const len = parseInt(s.slice(pos + 1, q), 10);
      if (Number.isFinite(len)) { const st = q + 1; tokens.push(s.slice(st, st + len)); pos = st + len; continue; }
    }
    let q = pos; while (q < n) { const d = s.charCodeAt(q); if (d === 32 || d === 9 || d === 10 || d === 13) break; q++; }
    let tok = s.slice(pos, q); pos = q;
    let endRec = false;
    if (tok.length > 1 && tok.endsWith('#')) { tok = tok.slice(0, -1); endRec = true; }
    if (tok.startsWith('$') && /^\$-?\d+$/.test(tok)) tokens.push({ p: parseInt(tok.slice(1), 10) });
    else if (NUM_RE.test(tok)) tokens.push(parseFloat(tok));
    else tokens.push(tok);
    if (endRec) go = flush();
  }
  if (go) flush();
  return { version, units: Number.isFinite(units) ? units : 1, nRecords: h[1] | 0, nEntities: h[2] | 0, flags: h[3] | 0, records, format: 'sat' };
}

function makeRecord(name, tk, version) {
  // ad, öznitelik işaretçisi, (sürüm ≥ 700) kimlik tamsayısı, veri
  let k = 0;
  const attr = isPtr(tk[0]) ? tk[k++].p : -1;
  let id = -1;
  if (version >= 700 && typeof tk[k] === 'number' && name !== 'asmheader') id = tk[k++];
  return { name, attr, id, data: tk.slice(k) };
}

// SAB etiketleri (ezdxf acis/const.py Tags)
const T = { CHAR: 0x02, SHORT: 0x03, INT: 0x04, FLOAT: 0x05, DOUBLE: 0x06, STR: 0x07, STR2: 0x08, STR3: 0x09, TRUE: 0x0a, FALSE: 0x0b,
  PTR: 0x0c, ETYPE: 0x0d, ETYPE_EX: 0x0e, SUB_START: 0x0f, SUB_END: 0x10, REC_END: 0x11, LSTR: 0x12, LOC: 0x13, DIR: 0x14, ENUM: 0x15, U17: 0x17 };
const SAB_SIGS = ['ACIS BinaryFile', 'ASM BinaryFile4'];

/** SAB baytları SAB imzasıyla mı başlıyor */
export function isSab(bytes) {
  if (!bytes || bytes.length < 16) return false;
  return SAB_SIGS.some((sig) => { for (let i = 0; i < sig.length; i++) if (bytes[i] !== sig.charCodeAt(i)) return false; return true; });
}

/** SAB baytlarını kayıtlara ayırır (parseSat ile aynı biçim) */
export function parseSab(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const sig = SAB_SIGS.find((g) => { for (let i = 0; i < g.length; i++) if (u8[i] !== g.charCodeAt(i)) return false; return true; });
  if (!sig) throw new Error(t('SAB: imza yok'));
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let pos = sig.length;
  const i32 = () => { const v = dv.getInt32(pos, true); pos += 4; return v; };
  const f64 = () => { const v = dv.getFloat64(pos, true); pos += 8; return v; };
  const str = (len) => { let o = ''; for (let i = 0; i < len && pos < u8.length; i++) o += String.fromCharCode(u8[pos++]); return o; };
  const version = i32(), nRecords = i32(), nEntities = i32(), flags = i32();
  // üst bilgi: ürün kimliği, ACIS sürümü, tarih (dizgi etiketleri), birim (double), iki tolerans (double)
  const tag = () => {
    const t = u8[pos++];
    switch (t) {
      case T.CHAR: return u8[pos++];
      case T.SHORT: { const v = dv.getInt16(pos, true); pos += 2; return v; }
      case T.INT: case T.ENUM: return i32();
      case T.FLOAT: { const v = dv.getFloat32(pos, true); pos += 4; return v; }
      case T.DOUBLE: case T.U17: return f64();
      case T.STR: case T.ETYPE: case T.ETYPE_EX: { const len = u8[pos++]; return { t, s: str(len) }; }
      case T.STR2: { const len = dv.getUint16(pos, true); pos += 2; return str(len); }
      case T.STR3: case T.LSTR: { const len = i32(); return str(len); }
      case T.TRUE: return { b: true };
      case T.FALSE: return { b: false };
      case T.PTR: return { p: i32() };
      case T.SUB_START: return '{';
      case T.SUB_END: return '}';
      case T.REC_END: return { end: true };
      case T.LOC: case T.DIR: return [f64(), f64(), f64()];
      default: throw new Error(`SAB: bilinmeyen etiket 0x${(t ?? 0).toString(16)} (konum ${pos - 1})`);
    }
  };
  const hdr = [];
  for (let i = 0; i < 6 && pos < u8.length; i++) hdr.push(tag());
  const units = typeof hdr[3] === 'number' ? hdr[3] : 1;
  const records = [];
  let tokens = [], parts = [], name = null;
  try {
    while (pos < u8.length) {
      const v = tag();
      if (v && typeof v === 'object' && v.end) {
        if (name !== null) {
          if (END_MARKERS.has(name)) break;
          records.push(makeRecord(name, tokens, version));
        }
        tokens = []; parts = []; name = null;
        continue;
      }
      if (v && typeof v === 'object' && (v.t === T.ETYPE_EX || v.t === T.ETYPE)) {
        parts.push(v.s);
        if (v.t === T.ETYPE) {
          const nm = parts.join('-'); parts = [];
          if (name === null) name = nm; else tokens.push(nm); // alt tür içindeki ad
          if (END_MARKERS.has(name)) break;
        }
        continue;
      }
      if (v && typeof v === 'object' && v.t === T.STR) { tokens.push(v.s); continue; }
      if (name === null && typeof v === 'string' && END_MARKERS.has(v)) break;
      tokens.push(v);
    }
  } catch (err) {
    if (!records.length) throw err; // kısmen okunan veri: o ana kadarki kayıtlar
  }
  return { version, units, nRecords, nEntities, flags, records, format: 'sab' };
}

/** SAT/SAB kaynağı ({kind, text|bytes} ya da doğrudan metin/bayt) → kayıtlar */
export function parseAcis(src) {
  if (typeof src === 'string') return parseSat(src);
  if (src instanceof Uint8Array || src instanceof ArrayBuffer) return parseSab(src);
  if (src?.kind === 'sat') return parseSat(src.text);
  if (src?.kind === 'sab') return parseSab(src.bytes);
  throw new Error(t('ACIS: tanınmayan kaynak'));
}

// ---------------------------------------------------------------- alan okuyucu

class Reader {
  constructor(rec, version) { this.d = rec ? rec.data : []; this.i = 0; this.v = version; }
  get peek() { return this.d[this.i]; }
  /** sürüm ≥ 700: "pattern" işaretçisi (ezdxf Features.PATTERN) */
  pattern() { if (this.v >= 700 && isPtr(this.peek)) this.i++; return this; }
  /** sonraki işaretçi (araya giren sayılar — ör. yalnız SAB'de bulunan tamsayılar, edge parametreleri — atlanır) */
  ptr() {
    while (this.i < this.d.length && typeof this.d[this.i] === 'number') this.i++;
    const t = this.d[this.i];
    if (isPtr(t)) { this.i++; return t.p; }
    return -1;
  }
  /** iki anahtar sözcüklü mantık değeri ('reversed'/'forward' …); SAB'de {b} */
  bool(yes, no) {
    while (this.i < this.d.length && (typeof this.d[this.i] === 'number' || isPtr(this.d[this.i]))) this.i++;
    const t = this.d[this.i];
    if (t === yes) { this.i++; return true; }
    if (t === no) { this.i++; return false; }
    if (isBool(t)) { this.i++; return t.b; }
    return null;
  }
  num() {
    const t = this.d[this.i];
    if (typeof t === 'number') { this.i++; return t; }
    return NaN;
  }
  vec() {
    const t = this.d[this.i];
    if (Array.isArray(t)) { this.i++; return t.slice(0, 3); }
    return [this.num(), this.num(), this.num()];
  }
  intervalNext() { const t = this.peek; return t === 'I' || t === 'F' || isBool(t); }
  /** aralık sınırı: 'I' / {b:false} sonsuz (null), 'F' / {b:true} + sayı */
  interval() {
    const t = this.peek;
    if (t === 'I' || (isBool(t) && !t.b)) { this.i++; return null; }
    if (t === 'F' || (isBool(t) && t.b)) { this.i++; return this.num(); }
    return null;
  }
}

const finite3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

/** Yüzey kaydı → yüzey tanımı */
export function readSurface(rec, version) {
  const parts = rec.name.split('-');
  const kind = parts.length >= 2 ? parts[parts.length - 2] : rec.name;
  const r = new Reader(rec, version).pattern();
  switch (kind) {
    case 'plane': {
      const origin = r.vec(), normal = r.vec(), uDir = r.vec();
      const reverseV = r.bool('reverse_v', 'forward_v') === true;
      if (!finite3(origin) || !finite3(normal)) return { kind: 'bad', name: rec.name };
      return { kind, origin, normal, uDir: finite3(uDir) ? uDir : null, reverseV };
    }
    case 'cone': {
      const center = r.vec(), normal = r.vec(), major = r.vec(), ratio = r.num();
      if (r.intervalNext()) { r.interval(); r.interval(); }
      const sin = r.num(), cos = r.num();
      const scale = typeof r.peek === 'number' ? r.num() : null;
      if (!finite3(center) || !finite3(normal) || !finite3(major) || !Number.isFinite(sin) || !Number.isFinite(cos)) return { kind: 'bad', name: rec.name };
      return { kind, center, normal, major, ratio: Number.isFinite(ratio) && ratio > 0 ? ratio : 1, sin, cos, scale };
    }
    case 'sphere': {
      const center = r.vec(), radius = r.num(), uDir = r.vec(), pole = r.vec();
      if (!finite3(center) || !Number.isFinite(radius) || radius === 0) return { kind: 'bad', name: rec.name };
      return { kind, center, radius, uDir: finite3(uDir) ? uDir : [1, 0, 0], pole: finite3(pole) ? pole : [0, 0, 1] };
    }
    case 'torus': {
      const center = r.vec(), normal = r.vec(), major = r.num(), minor = r.num(), uDir = r.vec();
      if (!finite3(center) || !finite3(normal) || !Number.isFinite(major) || !Number.isFinite(minor) || minor === 0) return { kind: 'bad', name: rec.name };
      return { kind, center, normal, major, minor, uDir: finite3(uDir) ? uDir : null };
    }
    default: return { kind, name: rec.name }; // spline, meshsurf, … : desteklenmez (sayılır)
  }
}

/** Eğri kaydı → eğri tanımı */
export function readCurve(rec, version) {
  const parts = rec.name.split('-');
  const kind = parts.length >= 2 ? parts[parts.length - 2] : rec.name;
  const r = new Reader(rec, version).pattern();
  switch (kind) {
    case 'straight': {
      const origin = r.vec(), dir = r.vec();
      return finite3(origin) && finite3(dir) ? { kind, origin, dir } : { kind: 'bad', name: rec.name };
    }
    case 'ellipse': {
      const center = r.vec(), normal = r.vec(), major = r.vec(), ratio = r.num();
      if (!finite3(center) || !finite3(normal) || !finite3(major)) return { kind: 'bad', name: rec.name };
      return { kind, center, normal, major, ratio: Number.isFinite(ratio) && ratio > 0 ? ratio : 1 };
    }
    default: return { kind, name: rec.name, bs3: readBs3(rec.data) }; // intcurve (spline kesişim eğrisi) vb.
  }
}

/** Dönüşüm kaydı → [a b c d e f g h i tx ty tz] (satır vektörü: p' = p·R + t) + ölçek; okunamazsa null */
export function readTransform(rec) {
  const nums = [];
  for (const t of rec.data) {
    if (typeof t === 'number') nums.push(t);
    else if (Array.isArray(t)) nums.push(...t.slice(0, 3)); // yeni SAB sürümleri satırları vektör olarak yazabilir
    else if (typeof t === 'string' && /\d/.test(t) && t.includes(' ')) for (const x of t.trim().split(/\s+/)) { const v = parseFloat(x); if (Number.isFinite(v)) nums.push(v); }
  }
  if (nums.length < 12) return null;
  const m = nums.slice(0, 12);
  const sc = nums.length > 12 && nums[12] > 0 ? nums[12] : 1;
  if (sc !== 1) for (let i = 0; i < 9; i++) m[i] *= sc;
  return m;
}

const kindOf = (name) => { const p = String(name).split('-'); return p[p.length - 1]; };

/**
 * Kayıtlardan B-rep modeli. Gövde → topak → kabuk → yüz → halka → yarı kenar → kenar → köşe → nokta.
 * Alt kabuk (subshell) altındaki yüzler de toplanır: kabuğu bu gövdeye ait her yüz kaydı.
 */
export function buildModel(acis) {
  const { records, version } = acis;
  const N = records.length;
  const at = (i) => (Number.isInteger(i) && i >= 0 && i < N ? records[i] : null);
  const counts = {};
  for (const r of records) counts[r.name] = (counts[r.name] || 0) + 1;
  const pointCache = new Map(), surfCache = new Map(), curveCache = new Map(), edgeCache = new Map();
  const point = (i) => {
    if (pointCache.has(i)) return pointCache.get(i);
    const r = at(i); let p = null;
    if (r && kindOf(r.name) === 'point') { const q = new Reader(r, version).pattern().vec(); if (finite3(q)) p = q; }
    pointCache.set(i, p);
    return p;
  };
  const vertexPoint = (i) => {
    const r = at(i);
    if (!r || kindOf(r.name) !== 'vertex') return null;
    // vertex: [pattern] edge, (SAB: ref_count), point → son işaretçi nokta
    let last = -1;
    for (const t of r.data) if (isPtr(t)) last = t.p;
    return point(last);
  };
  const surface = (i) => {
    if (surfCache.has(i)) return surfCache.get(i);
    const r = at(i); const s = r && kindOf(r.name) === 'surface' ? readSurface(r, version) : null;
    surfCache.set(i, s);
    return s;
  };
  const curve = (i) => {
    if (curveCache.has(i)) return curveCache.get(i);
    const r = at(i); const c = r && kindOf(r.name) === 'curve' ? readCurve(r, version) : null;
    curveCache.set(i, c);
    return c;
  };
  const edge = (i) => {
    if (edgeCache.has(i)) return edgeCache.get(i);
    const r = at(i);
    let e = null;
    if (r && kindOf(r.name) === 'edge') {
      const R = new Reader(r, version).pattern();
      const sv = R.ptr(); // start_vertex [start_param]
      const ev = R.ptr(); // end_vertex [end_param]
      R.ptr(); // coedge
      const cv = R.ptr();
      const rev = R.bool('reversed', 'forward') === true;
      e = { idx: i, sv: vertexPoint(sv), ev: vertexPoint(ev), svIdx: sv, evIdx: ev, curve: cv >= 0 ? curve(cv) : null, reversed: rev };
    }
    edgeCache.set(i, e);
    return e;
  };
  const loopCoedges = (li) => {
    const r = at(li);
    if (!r || kindOf(r.name) !== 'loop') return null;
    const R = new Reader(r, version).pattern();
    R.ptr(); // next_loop
    const first = R.ptr();
    const out = [], seen = new Set();
    let c = first;
    while (c >= 0 && !seen.has(c) && out.length < 200000) {
      seen.add(c);
      const cr = at(c);
      if (!cr || kindOf(cr.name) !== 'coedge') return null;
      const C = new Reader(cr, version).pattern();
      const next = C.ptr(); C.ptr(); /* prev */ C.ptr(); /* partner */
      const ed = C.ptr();
      const rev = C.bool('reversed', 'forward') === true;
      const E = edge(ed);
      if (!E) return null;
      out.push({ edge: E, reversed: rev });
      c = next;
    }
    return out;
  };
  const readFace = (fi) => {
    const r = at(fi);
    const R = new Reader(r, version).pattern();
    const next = R.ptr(), loop = R.ptr(), shell = R.ptr(); R.ptr(); /* subshell */
    const sf = R.ptr();
    const reversed = R.bool('reversed', 'forward') === true;
    const double = R.bool('double', 'single') === true;
    const loops = [];
    let li = loop, guard = 0, bad = false;
    const seen = new Set();
    while (li >= 0 && !seen.has(li) && guard++ < 100000) {
      seen.add(li);
      const lr = at(li);
      if (!lr || kindOf(lr.name) !== 'loop') { bad = true; break; }
      const ce = loopCoedges(li);
      if (!ce) bad = true; else if (ce.length) loops.push(ce);
      li = new Reader(lr, version).pattern().ptr();
    }
    const S = surface(sf);
    return { face: { idx: fi, surface: S, surfaceName: at(sf)?.name || null, reversed, double, loops, bad }, next, shell };
  };

  const bodies = [];
  const faceIdx = [];
  records.forEach((r, i) => { if (kindOf(r.name) === 'face') faceIdx.push(i); });
  const faceInfo = new Map();
  for (const fi of faceIdx) { try { faceInfo.set(fi, readFace(fi)); } catch { faceInfo.set(fi, { face: { idx: fi, surface: null, surfaceName: null, loops: [], bad: true }, next: -1, shell: -1 }); } }
  const used = new Set();
  records.forEach((r, bi) => {
    if (r.name !== 'body') return;
    const R = new Reader(r, version).pattern();
    const lump0 = R.ptr(); R.ptr(); /* wire */
    const tf = R.ptr();
    const tr = at(tf);
    const transform = tr && kindOf(tr.name) === 'transform' ? readTransform(tr) : null;
    const shells = new Set(), faces = [];
    let li = lump0;
    const seenL = new Set();
    while (li >= 0 && !seenL.has(li)) {
      seenL.add(li);
      const lr = at(li);
      if (!lr || kindOf(lr.name) !== 'lump') break;
      const L = new Reader(lr, version).pattern();
      const nextL = L.ptr(); let sh = L.ptr();
      const seenS = new Set();
      while (sh >= 0 && !seenS.has(sh)) {
        seenS.add(sh); shells.add(sh);
        const sr = at(sh);
        if (!sr || kindOf(sr.name) !== 'shell') break;
        const S = new Reader(sr, version).pattern();
        const nextS = S.ptr(); S.ptr(); /* subshell */
        let f = S.ptr();
        const seenF = new Set();
        while (f >= 0 && !seenF.has(f) && faceInfo.has(f)) { seenF.add(f); if (!used.has(f)) { used.add(f); faces.push(faceInfo.get(f).face); } f = faceInfo.get(f).next; }
        sh = nextS;
      }
      li = nextL;
    }
    // alt kabuklardaki yüzler: kabuk işaretçisi bu gövdenin kabuğu olan, henüz toplanmamış yüzler
    for (const fi of faceIdx) { const x = faceInfo.get(fi); if (!used.has(fi) && shells.has(x.shell)) { used.add(fi); faces.push(x.face); } }
    bodies.push({ idx: bi, transform, faces });
  });
  // gövdesiz yüzler (bozuk / kısmi veri): tek gövdede
  const orphan = faceIdx.filter((fi) => !used.has(fi)).map((fi) => faceInfo.get(fi).face);
  if (orphan.length) bodies.push({ idx: -1, transform: null, faces: orphan });
  return { version, units: acis.units, format: acis.format, bodies, counts };
}

/** Kaynak → model (ayrıştırma + topoloji) */
export function loadAcis(src) { return buildModel(parseAcis(src)); }
