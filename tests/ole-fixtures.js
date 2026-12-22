// Ü2.2 OLE önizleme testleri için kendi ürettiğimiz örnekler (üçüncü taraf dosya yok):
// CFB (v3, 512 bayt sektör, mini akış), OLE sunum akışı, WMF, EMF, DIB ve AutoCAD OLE2FRAME başlığı.

const FREESECT = 0xffffffff, ENDOFCHAIN = 0xfffffffe, FATSECT = 0xfffffffd;

/** Bayt yazıcı */
export class W {
  constructor() { this.a = []; }
  u8(v) { this.a.push(v & 255); return this; }
  u16(v) { this.a.push(v & 255, (v >>> 8) & 255); return this; }
  i16(v) { return this.u16(v & 0xffff); }
  u32(v) { this.a.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); return this; }
  i32(v) { return this.u32(v >>> 0); }
  f32(v) { const b = new Uint8Array(new Float32Array([v]).buffer); for (const x of b) this.a.push(x); return this; }
  bytes(u8) { for (const x of u8) this.a.push(x); return this; }
  pad(n, v = 0) { for (let i = 0; i < n; i++) this.a.push(v); return this; }
  align(k) { while (this.a.length % k) this.a.push(0); return this; }
  get length() { return this.a.length; }
  out() { return Uint8Array.from(this.a); }
}

/**
 * CFB v3 üretir. streams: [{name, data, parent?}] — parent verilirse alt depolama adı (storages listesinde olmalı).
 * storages: [{name}] kökün altında depolamalar. 4096 bayttan küçük akışlar mini akışa konur.
 */
export function buildCfb(streams, { storages = [] } = {}) {
  const SS = 512;
  const ents = [{ name: 'Root Entry', type: 5, kids: [] }];
  const stIdx = new Map();
  for (const s of storages) { stIdx.set(s.name, ents.length); ents.push({ name: s.name, type: 1, kids: [] }); ents[0].kids.push(ents.length - 1); }
  for (const s of streams) { const id = ents.length; ents.push({ name: s.name, type: 2, data: s.data, kids: [] }); ents[s.parent ? stIdx.get(s.parent) : 0].kids.push(id); }
  // mini akış
  const mini = new W(); const miniFat = [];
  for (const e of ents) {
    if (e.type !== 2 || e.data.length >= 4096) continue;
    if (!e.data.length) { e.start = ENDOFCHAIN; continue; }
    const n = Math.ceil(e.data.length / 64), s0 = miniFat.length;
    for (let k = 0; k < n; k++) miniFat.push(k === n - 1 ? ENDOFCHAIN : s0 + k + 1);
    e.start = s0; mini.bytes(e.data).align(64);
  }
  const miniBytes = mini.out();
  // sektör yerleşimi
  const nDir = Math.ceil((ents.length * 128) / SS);
  const nMiniFat = Math.ceil((miniFat.length * 4) / SS);
  const nMiniStream = Math.ceil(miniBytes.length / SS);
  const big = ents.filter((e) => e.type === 2 && e.data.length >= 4096);
  const bigSects = big.map((e) => Math.ceil(e.data.length / SS));
  const dataSects = nDir + nMiniFat + nMiniStream + bigSects.reduce((a, b) => a + b, 0);
  let nFat = 1; while (nFat * 128 < dataSects + nFat) nFat++;
  const total = dataSects + nFat;
  const fat = new Array(nFat * 128).fill(FREESECT);
  let cur = 0;
  const run = (n) => { const s0 = cur; for (let k = 0; k < n; k++) fat[cur + k] = k === n - 1 ? ENDOFCHAIN : cur + k + 1; cur += n; return n ? s0 : ENDOFCHAIN; };
  const dirStart = run(nDir), miniFatStart = run(nMiniFat), miniStreamStart = run(nMiniStream);
  big.forEach((e, i) => { e.start = run(bigSects[i]); });
  const fatStart = cur; for (let k = 0; k < nFat; k++) fat[cur++] = FATSECT;
  // kardeş zinciri: her depolamanın çocukları sağ işaretçiyle bağlı
  for (const e of ents) { e.child = e.kids.length ? e.kids[0] : FREESECT; e.kids.forEach((id, k) => { ents[id].right = k + 1 < e.kids.length ? e.kids[k + 1] : FREESECT; }); }
  ents[0].start = miniStreamStart; ents[0].size = miniBytes.length;
  const w = new W();
  w.bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).pad(16).u16(0x3e).u16(3).u16(0xfffe).u16(9).u16(6).pad(6).u32(0).u32(nFat).u32(dirStart).u32(0).u32(4096)
    .u32(nMiniFat ? miniFatStart : ENDOFCHAIN).u32(nMiniFat).u32(ENDOFCHAIN).u32(0);
  for (let k = 0; k < 109; k++) w.u32(k < nFat ? fatStart + k : FREESECT);
  const sect = (u8) => { w.bytes(u8); w.pad((SS - (u8.length % SS)) % SS); };
  // dizin
  const dir = new W();
  for (const e of ents) {
    const nm = [...e.name].slice(0, 31);
    for (const ch of nm) dir.u16(ch.charCodeAt(0));
    dir.pad(64 - nm.length * 2).u16((nm.length + 1) * 2).u8(e.type).u8(1).u32(e.left ?? FREESECT).u32(e.right ?? FREESECT).u32(e.child ?? FREESECT)
      .pad(16).u32(0).pad(16).u32(e.type === 1 ? 0 : e.start ?? ENDOFCHAIN).u32(e.type === 1 ? 0 : e.size ?? e.data?.length ?? 0).u32(0);
  }
  while (dir.length < nDir * SS) dir.pad(64).u16(0).u8(0).u8(0).u32(FREESECT).u32(FREESECT).u32(FREESECT).pad(16).u32(0).pad(16).u32(0).u32(0).u32(0);
  sect(dir.out());
  if (nMiniFat) { const m = new W(); for (const v of miniFat) m.u32(v); while (m.length < nMiniFat * SS) m.u32(FREESECT); sect(m.out()); }
  if (nMiniStream) sect(miniBytes);
  for (const e of big) sect(e.data);
  const f = new W(); for (const v of fat) f.u32(v); sect(f.out());
  const out = w.out();
  if (out.length !== 512 + total * SS) throw new Error('CFB boyu tutarsız');
  return out;
}

/** [MS-OLEDS] OLEPresentationStream */
export function presStream(format, data, { width = 10000, height = 5000 } = {}) {
  return new W().u32(0xffffffff).u32(format).u32(4).u32(1).u32(0xffffffff).u32(2).u32(0).u32(width).u32(height).u32(data.length).bytes(data).out();
}

/** WMF üretici: rec(fn, i16 sözcükleri | W) */
export function buildWmf(records, { placeable = null } = {}) {
  const body = new W();
  let maxRec = 0;
  for (const [fn, params] of records) {
    const p = params instanceof Uint8Array ? params : Uint8Array.from(params.flatMap((v) => [v & 255, (v >> 8) & 255]));
    const words = 3 + Math.ceil(p.length / 2);
    maxRec = Math.max(maxRec, words);
    body.u32(words).u16(fn).bytes(p).align(2);
  }
  body.u32(3).u16(0);
  const w = new W();
  if (placeable) {
    const [l, t, r, b] = placeable;
    w.u32(0x9ac6cdd7).u16(0).i16(l).i16(t).i16(r).i16(b).u16(1440).u32(0).u16(0);
  }
  w.u16(1).u16(9).u16(0x0300).u32(9 + body.length / 2).u16(8).u32(maxRec).u16(0);
  return w.bytes(body.out()).out();
}
export const colorRef = (r, g, b) => [((g << 8) | r), b]; // COLORREF iki i16 sözcüğü
/** ANSI metin → i16 sözcükleri (çift uzunluğa doldurulmuş) */
export const strWords = (s) => { const b = [...s].map((c) => c.charCodeAt(0)); if (b.length & 1) b.push(0); const out = []; for (let i = 0; i < b.length; i += 2) out.push(b[i] | (b[i + 1] << 8)); return out; };

/** EMF üretici: recs = [[type, W | Uint8Array (kayıt gövdesi, tür/boy hariç)]] */
export function buildEmf(recs, { frame = [0, 0, 10000, 5000], device = [1000, 1000], mm = [250, 250] } = {}) {
  const bodies = recs.map(([t, b]) => { const u = b instanceof Uint8Array ? b : b.out(); const pad = (4 - (u.length % 4)) % 4; return new W().u32(t).u32(8 + u.length + pad).bytes(u).pad(pad).out(); });
  const eof = new W().u32(14).u32(20).u32(0).u32(0).u32(20).out();
  const hdr = new W();
  const pxX = device[0] / mm[0] / 100, pxY = device[1] / mm[1] / 100;
  hdr.u32(1).u32(108).i32(Math.round(frame[0] * pxX)).i32(Math.round(frame[1] * pxY)).i32(Math.round(frame[2] * pxX)).i32(Math.round(frame[3] * pxY))
    .i32(frame[0]).i32(frame[1]).i32(frame[2]).i32(frame[3]).u32(0x464d4520).u32(0x10000);
  const total = 108 + bodies.reduce((a, b) => a + b.length, 0) + eof.length;
  hdr.u32(total).u32(recs.length + 2).u16(8).u16(0).u32(0).u32(0).u32(0).i32(device[0]).i32(device[1]).i32(mm[0]).i32(mm[1]).u32(0).u32(0).u32(0).i32(mm[0] * 1000).i32(mm[1] * 1000);
  const w = new W().bytes(hdr.out());
  for (const b of bodies) w.bytes(b);
  return w.bytes(eof).out();
}

/** 24 bit alttan üste DIB (BITMAPINFOHEADER + bitler); px(x, y) → [r,g,b] (y üstten) */
export function buildDib24(wd, ht, px) {
  const stride = (wd * 3 + 3) & ~3;
  const w = new W().u32(40).i32(wd).i32(ht).u16(1).u16(24).u32(0).u32(stride * ht).i32(2835).i32(2835).u32(0).u32(0);
  for (let y = ht - 1; y >= 0; y--) { for (let x = 0; x < wd; x++) { const [r, g, b] = px(x, y); w.u8(b).u8(g).u8(r); } w.pad(stride - wd * 3); }
  return w.out();
}
/** 8 bit paletli DIB (üstten alta: yükseklik negatif) */
export function buildDib8(wd, ht, pal, idx) {
  const stride = (wd + 3) & ~3;
  const w = new W().u32(40).i32(wd).i32(-ht).u16(1).u16(8).u32(0).u32(stride * ht).i32(0).i32(0).u32(pal.length).u32(0);
  for (const [r, g, b] of pal) w.u8(b).u8(g).u8(r).u8(0);
  for (let y = 0; y < ht; y++) { for (let x = 0; x < wd; x++) w.u8(idx(x, y)); w.pad(stride - wd); }
  return w.out();
}

/** AutoCAD OLE2FRAME ikili verisi: 2 bayt + 4 köşe (98 bayt başlık) + isteğe bağlı önek + yük */
export function acadOle(ul, lr, payload, { prefix = 8 } = {}) {
  const w = new W().u16(0x0080);
  const pts = [[ul.x, ul.y], [lr.x, ul.y], [lr.x, lr.y], [ul.x, lr.y]];
  const f64 = (v) => new Uint8Array(new Float64Array([v]).buffer);
  for (const [x, y] of pts) w.bytes(f64(x)).bytes(f64(y)).bytes(f64(0));
  w.u32(payload.length).pad(prefix - 4 > 0 ? prefix - 4 : 0);
  return w.bytes(payload).out();
}
export const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
