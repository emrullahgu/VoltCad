// Ü2.7: proxy / varlık grafik metadosyası çözücü (saf modül; DOM ve belge bağımlılığı yok).
// Biçim: Open Design Alliance "Open Design Specification for .dwg files" v5.4.1 bölüm 29 (Proxy Entity Graphics) ve
// samples/example_2000.dxf içindeki AutoCAD akışlarının gözlemi. Akış: RL toplam boy, RL parça sayısı, sonra
// [RL boy (8 baytlık başlık dahil), RL tür, veri] parçaları; her şey 4 bayta hizalı, küçük uçlu.
// Girdi güvenilmez: her boy ve sayı kalan bayta göre denetlenir, toplam parça / nokta / yığın sınırlıdır; hata atılmaz.
import { BitReader } from '../dwg/bits.js';

export const OP = Object.freeze({
  EXTENTS: 1, CIRCLE: 2, CIRCLE3P: 3, ARC: 4, ARC3P: 5, POLYLINE: 6, POLYGON: 7, MESH: 8, SHELL: 9, TEXT: 10, TEXT2: 11, XLINE: 12, RAY: 13,
  COLOR: 14, LAYER: 16, LINETYPE: 18, MARKER: 19, FILL: 20, TRUECOLOR: 22, LINEWEIGHT: 23, LTSCALE: 24, THICKNESS: 25, PLOTSTYLE: 26,
  PUSH_CLIP: 27, POP_CLIP: 28, PUSH_MATRIX: 29, PUSH_MATRIX2: 30, POP_MATRIX: 31, POLYLINE_N: 32, LWPOLYLINE: 33, MATERIAL: 34, MAPPER: 35,
  UTEXT: 36, UTEXT2: 38, ELLIPTIC_ARC: 44,
});
export const PG_LIMITS = Object.freeze({ chunks: 200_000, points: 1_000_000, ops: 100_000, stack: 64, str: 32_768, clip: 256 });

const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** Satır öncelikli 4×4 çarpım: önce b, sonra a uygulanır */
export function mul4(a, b) {
  const r = new Array(16).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) r[i * 4 + j] += a[i * 4 + k] * b[k * 4 + j];
  return r;
}
export const applyM = (m, p) => (m ? [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7], m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11]] : p);
export const applyV = (m, v) => (m ? [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[4] * v[0] + m[5] * v[1] + m[6] * v[2], m[8] * v[0] + m[9] * v[1] + m[10] * v[2]] : v);

class Short extends Error {}
/** [at, end) aralığında denetimli okuyucu */
class Rd {
  constructor(dv, u8, at, end, st) { this.dv = dv; this.u8 = u8; this.at = at; this.end = end; this.st = st; }
  need(n) { if (!(n >= 0) || this.at + n > this.end) throw new Short('kısa'); }
  get left() { return this.end - this.at; }
  rl() { this.need(4); const v = this.dv.getUint32(this.at, true); this.at += 4; return v; }
  sl() { return this.rl() | 0; }
  rd() { this.need(8); const v = this.dv.getFloat64(this.at, true); this.at += 8; if (!Number.isFinite(v) || Math.abs(v) > 1e100) throw new Short('sayı'); return v; }
  v3() { return [this.rd(), this.rd(), this.rd()]; }
  count(size) { const n = this.rl(); if (n * size > this.left) throw new Short('sayı'); return n; }
  pts(n) { if (n * 24 > this.left) throw new Short('nokta'); this.st.spend(n); const a = []; for (let i = 0; i < n; i++) a.push(this.v3()); return a; }
  longs(n) { if (n * 4 > this.left) throw new Short('dizi'); this.st.spend(n / 4); const a = []; for (let i = 0; i < n; i++) a.push(this.sl()); return a; }
  /** Sıfırla biten, 4 bayta tamamlanmış metin (tek baytlı ya da UTF-16LE) */
  str(wide) {
    const s0 = this.at, step = wide ? 2 : 1;
    let e = s0;
    while (e + step <= this.end && (this.u8[e] || (wide && this.u8[e + 1]))) e += step;
    const b = this.u8.subarray(s0, Math.min(e, s0 + PG_LIMITS.str));
    this.at = Math.min(this.end, s0 + ((e - s0 + step + 3) & ~3));
    if (!wide) return this.st.dec(b);
    let s = ''; for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode(b[i] | (b[i + 1] << 8));
    return s;
  }
}

const hasTraits = (f) => (f & 0xFFFF) !== 0;
function edgeTraits(r, n) {
  const f = r.rl(), o = {};
  if (!hasTraits(f)) return o;
  if (f & 1) o.colors = r.longs(n);
  if (f & 2) o.layers = r.longs(n);
  if (f & 4) o.ltypes = r.longs(n);
  if (f & 0x20) o.markers = r.longs(n);
  if (f & 0x40) o.vis = r.longs(n);
  return o;
}
function faceTraits(r, n) {
  const f = r.rl(), o = {};
  if (!hasTraits(f)) return o;
  if (f & 1) o.colors = r.longs(n);
  if (f & 2) o.layers = r.longs(n);
  if (f & 0x20) o.markers = r.longs(n);
  if (f & 0x80) o.normals = r.pts(n);
  if (f & 0x40) o.vis = r.longs(n);
  return o;
}
function vertexTraits(r, n) {
  const f = r.rl(), o = {};
  if (!hasTraits(f)) return o;
  if (f & 0x80) o.normals = r.pts(n);
  if (f & 0x400) o.orientation = r.sl();
  return o;
}
/** Köşe/kenar/yüz özellikleri sonda ve isteğe bağlıdır: kısa kalırsa geometri korunur */
function traits(r, op, ne, nf, nv) {
  op.edges = {}; op.faces = {}; op.verts = {};
  try { if (r.left >= 4) op.edges = edgeTraits(r, ne); if (r.left >= 4) op.faces = faceTraits(r, nf); if (r.left >= 4) op.verts = vertexTraits(r, nv); } catch (e) { if (!(e instanceof Short)) throw e; op.partial = true; }
}

/** LWPOLYLINE kaydı (bit kodlu; DWG LWPOLYLINE'ın varlığa özgü verisi). R2010+ : köşe kimlikleri (1024) */
export function decodeLwpolyBits(bytes, st = null) {
  const r = new BitReader(bytes), total = bytes.length * 8;
  const o = { flag: r.BS(), width: 0, elevation: 0, thickness: 0, extrusion: [0, 0, 1], pts: [], bulges: null, widths: null };
  const f = o.flag;
  if (f & 4) o.width = r.BD();
  if (f & 8) o.elevation = r.BD();
  if (f & 2) o.thickness = r.BD();
  if (f & 1) o.extrusion = [r.BD(), r.BD(), r.BD()];
  const cnt = (min) => { const n = r.BL(); if (n < 0 || n * min > total - r.pos) throw new Short('sayı'); return n; };
  const n = cnt(4);
  const nb = f & 16 ? cnt(2) : 0, ni = f & 1024 ? cnt(2) : 0, nw = f & 32 ? cnt(4) : 0;
  st?.spend(n + nb / 2 + nw);
  let x = 0, y = 0;
  for (let i = 0; i < n; i++) { if (i) { x = r.DD(x); y = r.DD(y); } else { x = r.RD(); y = r.RD(); } o.pts.push([x, y]); }
  if (nb) { o.bulges = []; for (let i = 0; i < nb; i++) o.bulges.push(r.BD()); }
  for (let i = 0; i < ni; i++) r.BL();
  if (nw) { o.widths = []; for (let i = 0; i < nw; i++) o.widths.push([r.BD(), r.BD()]); }
  for (const v of [o.width, o.elevation, o.thickness, ...o.extrusion, ...o.pts.flat(), ...(o.bulges || []), ...(o.widths || []).flat()]) if (!Number.isFinite(v) || Math.abs(v) > 1e100) throw new Short('sayı');
  o.closed = !!(f & 512);
  return o;
}

const GEOM = {
  [OP.CIRCLE]: (r) => ({ k: 'circle', c: r.v3(), r: r.rd(), n: r.v3() }),
  [OP.CIRCLE3P]: (r) => ({ k: 'circle3', p: r.pts(3) }),
  [OP.ARC]: (r) => ({ k: 'arc', c: r.v3(), r: r.rd(), n: r.v3(), s: r.v3(), sweep: r.rd(), at: r.left >= 4 ? r.rl() : 0 }),
  [OP.ARC3P]: (r) => ({ k: 'arc3', p: r.pts(3), at: r.left >= 4 ? r.rl() : 0 }),
  [OP.POLYLINE]: (r) => ({ k: 'pline', p: r.pts(r.count(24)) }),
  [OP.POLYGON]: (r) => ({ k: 'pgon', p: r.pts(r.count(24)) }),
  [OP.POLYLINE_N]: (r) => { const o = { k: 'pline', p: r.pts(r.count(24)) }; if (r.left >= 24) o.n = r.v3(); return o; },
  [OP.MESH]: (r) => {
    const rows = r.rl(), cols = r.rl();
    if (rows * cols * 24 > r.left) throw new Short('ağ');
    const o = { k: 'mesh', rows, cols, p: r.pts(rows * cols) };
    traits(r, o, rows && cols ? (rows - 1) * cols + (cols - 1) * rows : 0, rows && cols ? (rows - 1) * (cols - 1) : 0, rows * cols);
    return o;
  },
  [OP.SHELL]: (r) => {
    const o = { k: 'shell', p: r.pts(r.count(24)), f: [] };
    const list = r.longs(r.count(4));
    let ne = 0, nf = 0;
    for (let i = 0; i < list.length;) {
      const n = Math.abs(list[i]), hole = list[i] < 0; i++;
      if (!n || i + n > list.length) { o.partial = true; break; }
      const v = list.slice(i, i + n); i += n;
      ne += n; if (!hole) nf++;
      if (v.every((x) => x >= 0 && x < o.p.length)) o.f.push({ v, hole, e: ne - n, i: hole ? nf - 1 : nf - 1 }); else o.partial = true;
    }
    if (!o.partial) traits(r, o, ne, nf, o.p.length); else { o.edges = {}; o.faces = {}; o.verts = {}; }
    return o;
  },
  [OP.XLINE]: (r) => ({ k: 'xline', p: r.pts(2) }),
  [OP.RAY]: (r) => ({ k: 'ray', p: r.pts(2) }),
  [OP.TEXT]: (r) => text1(r, false),
  [OP.UTEXT]: (r) => text1(r, true),
  [OP.TEXT2]: (r) => text2(r, false),
  [OP.UTEXT2]: (r) => text2(r, true),
  [OP.LWPOLYLINE]: (r) => { const n = r.count(1); const o = decodeLwpolyBits(r.u8.subarray(r.at, r.at + n), r.st); r.at += n; return { k: 'lwpoly', ...o }; },
  // Belgede yok; libredwg/ezdxf gözlemi: merkez, normal, büyük/küçük yarıçap, başlangıç/bitiş parametresi, büyük eksen açısı
  [OP.ELLIPTIC_ARC]: (r) => ({ k: 'ell', c: r.v3(), n: r.v3(), a: r.rd(), b: r.rd(), t0: r.rd(), t1: r.rd(), rot: r.rd(), at: r.left >= 4 ? r.rl() : 0 }),
};
function text1(r, wide) { return { k: 'text', c: r.v3(), n: r.v3(), d: r.v3(), h: r.rd(), wf: r.rd(), obl: r.rd(), s: r.str(wide) }; }
function text2(r, wide) {
  const o = { k: 'text', c: r.v3(), n: r.v3(), d: r.v3(), s: r.str(wide) };
  const len = r.sl();
  if (len >= 0 && len < o.s.length) o.s = o.s.slice(0, len);
  o.raw = r.rl() === 0; // 0: %% kodları yorumlanmaz
  o.h = r.rd(); o.wf = r.rd(); o.obl = r.rd(); o.track = r.rd();
  const fl = []; for (let i = 0; i < 5; i++) fl.push(r.rl() !== 0);
  [o.back, o.upside, o.vert, o.under, o.over] = fl;
  try { // yazı tipi alanları süs niteliğinde: eksikse metin yine çizilir
    if (wide) { o.bold = r.rl() !== 0; o.italic = r.rl() !== 0; r.rl(); r.rl(); o.face = r.str(true); }
    if (r.left > 0) o.font = r.str(wide);
    if (r.left > 0) o.big = r.str(wide);
  } catch (e) { if (!(e instanceof Short)) throw e; }
  return o;
}

const DEFAULT_TRAITS = Object.freeze({ aci: null, rgb: null, layer: null, lt: null, fill: false, lw: null, lts: null, th: 0, marker: 0 });

/** SUBENT_TRUECOLOR / renk kipi baytı: 0xC0 katmandan, 0xC1 bloktan, 0xC2 RGB, 0xC3 ACI; kip yoksa RGB */
function trueColor(v) {
  switch (v >>> 24) {
    case 0xC0: return { aci: 256, rgb: null };
    case 0xC1: return { aci: 0, rgb: null };
    case 0xC3: return { aci: v & 0xFF, rgb: null };
    default: return { aci: null, rgb: v & 0xFFFFFF };
  }
}
/** Çizgi tipi dizini: ≥0 tablo sırası, 'L' katmandan, 'B' bloktan */
const ltRef = (v) => (v === 0xFFFFFFFF || v === 0x7FFF ? 'L' : v === 0xFFFFFFFE || v === 0x7FFE ? 'B' : v);

/**
 * Metadosyayı çöz. opts: {decode(bytes)→metin (kod sayfası), limits}.
 * Dönüş: {ops: [{k, …geometri (akış koordinatında), t: özellikler, m: 4×4|null, clip|null}], extents, chunks, unknown: {tür: adet},
 *         bad: bozuk parça sayısı, truncated: sınır/bozukluk nedeniyle erken kesildi}
 */
export function decodeMetafile(bytes, opts = {}) {
  const out = { ops: [], extents: null, chunks: 0, unknown: {}, bad: 0, truncated: false };
  if (!(bytes instanceof Uint8Array) || bytes.length < 8) return out;
  const L = { ...PG_LIMITS, ...(opts.limits || {}) };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const st = {
    left: L.points, over: false,
    spend(n) { this.left -= n; if (this.left < 0) { this.over = true; throw new Short('bütçe'); } },
    dec: opts.decode || ((b) => { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return s; }),
  };
  const nChunks = dv.getUint32(4, true);
  let tr = DEFAULT_TRAITS, mat = null, clip = null;
  const mats = [], clips = [];
  const set = (o) => { tr = Object.freeze({ ...tr, ...o }); };
  let at = 8;
  while (at + 8 <= bytes.length && out.chunks < nChunks) {
    if (out.chunks >= L.chunks || out.ops.length >= L.ops) { out.truncated = true; break; }
    const size = dv.getUint32(at, true), type = dv.getUint32(at + 4, true);
    if (size < 8) { out.truncated = size !== 0 || out.chunks < nChunks; break; }
    const end = at + size, cut = end > bytes.length;
    out.chunks++;
    const r = new Rd(dv, bytes, at + 8, Math.min(end, bytes.length), st);
    try {
      const g = GEOM[type];
      if (g) out.ops.push({ ...g(r), t: tr, m: mat, clip });
      else switch (type) {
        case OP.EXTENTS: { const a = r.v3(), b = r.v3(); if (a[0] <= b[0] && a[1] <= b[1]) out.extents = [a, b]; break; }
        case OP.COLOR: { const v = r.sl(); set({ aci: v >= 0 && v <= 256 ? v : 256, rgb: null }); break; }
        case OP.TRUECOLOR: set(trueColor(r.rl())); break;
        case OP.LAYER: set({ layer: r.rl() }); break;
        case OP.LINETYPE: set({ lt: ltRef(r.rl()) }); break;
        case OP.MARKER: set({ marker: r.sl() }); break;
        case OP.FILL: set({ fill: r.rl() === 1 }); break; // AcGi: 1 her zaman dolu, 2 hiç
        case OP.LINEWEIGHT: set({ lw: r.sl() }); break;
        case OP.LTSCALE: { const v = r.rd(); set({ lts: v > 0 ? v : null }); break; }
        case OP.THICKNESS: set({ th: r.rd() }); break;
        case OP.PLOTSTYLE: case OP.MATERIAL: case OP.MAPPER: break; // görüntüye etkisi yok
        case OP.PUSH_MATRIX: case OP.PUSH_MATRIX2: {
          const m = []; for (let i = 0; i < 16; i++) m.push(r.rd());
          if (mats.length >= L.stack) { out.truncated = true; at = bytes.length; break; }
          mats.push(mat); const c = mul4(mat || I4, m);
          mat = c.every((v) => Math.abs(v) < 1e100) ? c : mat;
          break;
        }
        case OP.POP_MATRIX: if (mats.length) mat = mats.pop(); break;
        case OP.PUSH_CLIP: {
          if (clips.length >= L.stack) { out.truncated = true; at = bytes.length; break; }
          clips.push(clip);
          const n = r.v3(), o = r.v3(), cnt = r.count(16); // sayı kalan bayta göre
          let pts = []; st.spend(cnt); for (let i = 0; i < cnt; i++) pts.push([r.rd(), r.rd()]);
          if (cnt > L.clip) { pts = []; out.truncated = true; } // çok köşeli sınır: kırpılmadan çizilir (iş miktarı sınırı)
          const toClip = []; for (let i = 0; i < 16; i++) toClip.push(r.rd());
          clip = { n, o, pts, toClip, up: clip };
          break;
        }
        case OP.POP_CLIP: if (clips.length) clip = clips.pop(); break;
        default: out.unknown[type] = (out.unknown[type] || 0) + 1; // boyuyla atlanır
      }
    } catch (e) {
      if (!(e instanceof Short) && !(e instanceof RangeError)) throw e;
      out.bad++;
      if (st.over) { out.truncated = true; break; }
      // yığın dengesi: bozuk itme de bir düzey sayılır
      if (type === OP.PUSH_MATRIX || type === OP.PUSH_MATRIX2) mats.push(mat);;
    }
    if (cut) { out.truncated = true; break; }
    if (at < bytes.length) at = end; else break;
  }
  if (out.chunks < nChunks && at + 8 > bytes.length) out.truncated = true;
  return out;
}
