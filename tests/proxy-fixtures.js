// Ü2.7 test fikstürleri: elle kurulan metadosya akışları, proxy'li DXF metni ve proxy kaydı eklenmiş DWG (örnek dosyadan türetilir).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BitReader, BitWriter, crc16 } from '../src/dwg/bits.js';
import { InplaceR2000 } from '../src/dwg/inplace/edit.js';
import { InplaceR2010 } from '../src/dwg/inplace/r2010edit.js';
import { parseRecord, copyBits, finishRecord } from '../src/dwg/inplace/r2000file.js';
import { parseRecord2010, assembleRecord2010, entityCommon2010, encodeLine2010 } from '../src/dwg/inplace/r2010obj.js';
import { bytesToChunks } from '../src/proxy/data.js';

export const SAMPLE = (f) => fileURLToPath(new URL(`../samples/${f}`, import.meta.url));

/** Metadosya kurucu: mf().op(tür, w => w.rl(…).rd(…)).bytes() */
class W {
  constructor() { this.b = []; }
  rl(...v) { for (const x of v) { const u = x >>> 0; this.b.push(u & 255, (u >>> 8) & 255, (u >>> 16) & 255, u >>> 24); } return this; }
  rd(...v) { for (const x of v) this.b.push(...new Uint8Array(new Float64Array([x]).buffer)); return this; }
  raw(b) { for (const x of b) this.b.push(x); return this; }
  pad() { while (this.b.length & 3) this.b.push(0); return this; }
  ps(s) { for (const c of s) this.b.push(c.charCodeAt(0) & 255); this.b.push(0); return this.pad(); }
  us(s) { for (const c of s) { const u = c.charCodeAt(0); this.b.push(u & 255, u >> 8); } this.b.push(0, 0); return this.pad(); }
}
export function mf() {
  const ops = [];
  return {
    op(type, fn = () => {}) { const w = new W(); fn(w); w.pad(); ops.push([type, w.b]); return this; },
    bytes() { const w = new W(); w.rl(8 + ops.reduce((s, o) => s + 8 + o[1].length, 0), ops.length); for (const [t, b] of ops) w.rl(8 + b.length, t).raw(b); return Uint8Array.from(w.b); },
  };
}
/** Pompa simgesi: kırmızı daire + katman 1'de çizgi + metin */
export const pumpGraphics = () => mf().op(1, (w) => w.rd(0, 0, 0, 20, 20, 0)).op(14, (w) => w.rl(1)).op(2, (w) => w.rd(10, 10, 0, 5, 0, 0, 1))
  .op(14, (w) => w.rl(256)).op(16, (w) => w.rl(1)).op(6, (w) => w.rl(2).rd(0, 0, 0, 20, 20, 0)).op(10, (w) => w.rd(2, 1, 0, 0, 0, 1, 1, 0, 0, 2.5, 1, 0).ps('POMPA')).bytes();
export const PUMP_DATA = Uint8Array.from({ length: 300 }, (_, i) => (i * 37 + 11) & 255);

const toPairs = (txt) => { const L = txt.split(/\r?\n/), o = []; for (let i = 0; i + 1 < L.length; i += 2) o.push([parseInt(L[i], 10), L[i + 1]]); return o; };
export const toText = (P) => P.map(([c, v]) => `${String(c).padStart(3, ' ')}\r\n${v}`).join('\r\n') + '\r\n';
export { toPairs };
/** DXF kayıtları [{type, h, pairs, sec}] */
export function records(txt) {
  const P = toPairs(txt), out = []; let sec = null;
  for (let i = 0; i < P.length;) { let j = i + 1; while (j < P.length && P[j][0] !== 0) j++; const pairs = P.slice(i, j); const type = pairs[0][1]; if (type === 'SECTION') sec = pairs[1]?.[1]; out.push({ type, sec, h: pairs.find((p) => p[0] === 5)?.[1], pairs }); i = j; }
  return out;
}
const idx = (P, pred, from = 0) => { for (let i = from; i < P.length; i++) if (pred(P[i], i)) return i; return -1; };
export function insertBefore(P, section, recs) { const s = idx(P, (p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === section); const e = idx(P, (p) => p[0] === 0 && p[1] === 'ENDSEC', s); P.splice(e, 0, ...recs); }
export const cls = (n, cpp, app, flags, ent = true) => [[0, 'CLASS'], [1, n], [2, cpp], [3, app], [90, String(flags)], [91, '1'], [280, '1'], [281, ent ? '1' : '0']];

/**
 * Taban DXF'e (VoltCAD çıktısı ya da örnek) proxy varlığı + proxy nesnesi + sözlük ekler.
 * opt: {flags, ver2010, graphics, count: CLASSES sayısı döndürülür}
 */
export function addProxies(txt, { flags = 4095, r2010 = false, graphics = pumpGraphics(), data = PUMP_DATA, handle = 'BB10' } = {}) {
  const P = toPairs(txt);
  const ms = (() => { const i = idx(P, (p, k) => p[0] === 2 && /^\*model_space$/i.test(p[1]) && (() => { let j = k; while (P[j][0] !== 0) j--; return P[j][1] === 'BLOCK_RECORD'; })()); let k = i; while (P[k][0] !== 5) k--; return P[k][1]; })();
  const clsN = records(txt).filter((r) => r.type === 'CLASS').length;
  const line = records(txt).find((r) => r.sec === 'ENTITIES' && r.type === 'LINE')?.h || '0';
  insertBefore(P, 'CLASSES', [...cls('ACME_DECOY', 'AcmeDecoy', 'ACME', 0), ...cls('ACME_PUMP', 'AcmePump', 'ACME Pompa|ACME A.Ş.|www', flags), ...cls('ACME_RULES', 'AcmeRules', 'ACME Pompa|ACME A.Ş.|www', flags, false)]);
  const g = r2010 ? { g: 160, d: 161 } : { g: 92, d: 93 };
  const fmt = r2010 ? '29' : '23';
  insertBefore(P, 'ENTITIES', [[0, 'ACAD_PROXY_ENTITY'], [5, handle], [330, ms], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbProxyEntity'], [90, '498'], [91, String(500 + clsN + 1)],
    [g.g, String(graphics.length)], ...bytesToChunks(graphics), [g.d, String(data.length * 8)], ...bytesToChunks(data), [330, line], [340, 'DEAD1'], [360, 'BB21'], [94, '0'], [95, fmt], [70, '0']]);
  // kök sözlüğe başka uygulamanın sözlüğü → proxy nesnesi
  const os = idx(P, (p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS'), nod = idx(P, (p) => p[0] === 0 && p[1] === 'DICTIONARY', os);
  const rootH = P[idx(P, (p) => p[0] === 5, nod)][1];
  let ne = nod + 1; while (P[ne][0] !== 0) ne++;
  P.splice(ne, 0, [3, 'ACME_KURAL'], [350, 'BB20']);
  const obj = (h, own, body) => [[0, 'ACAD_PROXY_OBJECT'], [5, h], [330, own], [100, 'AcDbProxyObject'], [90, '499'], [91, String(500 + clsN + 2)], [g.d, '64'], [310, '0102030405060708'], ...body, [94, '0'], [95, fmt], [70, '0']];
  insertBefore(P, 'OBJECTS', [[0, 'DICTIONARY'], [5, 'BB20'], [330, rootH], [100, 'AcDbDictionary'], [281, '1'], [3, 'KURAL1'], [350, 'BB22'], ...obj('BB22', 'BB20', [[330, handle]]), ...obj('BB21', handle, [])]);
  return toText(P);
}
/** Proxy kaydının AcDbProxy* gövdesi (100'den sonrası) */
export const proxyBody = (r) => r.pairs.slice(r.pairs.findIndex((p) => p[0] === 100 && /^AcDbProxy/.test(p[1])));

// ---------------------------------------------------------------- DWG

/** Sınıf bölümünde bir varlık sınıfının adlarını aynı uzunlukta değiştir (R2000) → yeni baytlar */
export function renameClass2000(bytes, fromDxf, { dxf, cpp, app, flags }) {
  const b = bytes.slice(), at = new DataView(b.buffer).getUint32(0x19 + 9 + 1, true), size = new DataView(b.buffer).getUint32(at + 16, true);
  const r = new BitReader(b, (at + 20) * 8), end = (at + 20 + size) * 8;
  const put = (pos, s) => { const w = new BitWriter(8); w.buf = b; w.pos = pos; w._grow = () => {}; for (const c of s) w.RC(c.charCodeAt(0)); };
  const tv = () => { const n = r.BS(), pos = r.pos; let s = ''; for (let i = 0; i < n; i++) { const c = r.RC(); if (c) s += String.fromCharCode(c); } return { n, pos, s }; };
  let num = 0;
  while (r.pos < end - 8) {
    const n = r.BS(), fp = r.pos; const old = r.BS(), fe = r.pos; const a = tv(), c = tv(), d = tv(); r.B(); r.BS();
    if (d.s !== fromDxf) continue;
    num = n;
    const fit = (s, t) => s.slice(0, t.s.length).padEnd(t.s.length, '_');
    put(a.pos, fit(app, a)); put(c.pos, fit(cpp, c)); put(d.pos, fit(dxf, d));
    if (flags != null && fe - fp === 18) { const w = new BitWriter(8); w.buf = b; w.pos = fp; w._grow = () => {}; w.BB(0); w.RS(flags); } else void old;
    break;
  }
  const crc = crc16(b, 0xC0C1, at + 16, at + 20 + size); b[at + 20 + size] = crc & 255; b[at + 21 + size] = crc >> 8;
  return { bytes: b, num };
}
/** LINE kaydından proxy / özel varlık kaydı (ortak veri ve tutamaçlar aynen): payload(w) varlığa özgü bitleri yazar */
export function recordFromLine2000(rec, type, picture, payload, ids = []) {
  const p = parseRecord(rec, 0), base = p.body * 8, r = new BitReader(rec, base + p.headerBits);
  if (r.BS() !== 0 || r.B() !== 0) throw new Error('sade LINE bekleniyordu');
  const from = r.pos; r.BB(); r.BL(); r.B(); r.BS(); r.BD(); r.BB(); r.BB(); r.BS(); r.RC(); const to = r.pos;
  const w = new BitWriter(1024); w.BS(type); const rlPos = w.pos; w.RL(0); w.H(0, p.handle); w.BS(0);
  if (picture) { w.B(1); w.RL(picture.length); w.bytes(picture); } else w.B(0);
  copyBits(w, rec, from, to); payload(w);
  const h = new BitWriter(64), hs = base + p.bitsize; const hr = new BitReader(rec, hs); let last = hs; const lim = (p.body + p.size) * 8; while (lim - hr.pos >= 8) { hr.H(); last = hr.pos; }
  copyBits(h, rec, hs, last); for (const [c, v] of ids) h.H(c, v);
  return finishRecord(w, rlPos, h);
}
export function recordFromLine2010(rec, version, type, picture, payload, ids = []) {
  const p = parseRecord2010(rec, 0), r = new BitReader(rec, p.afterHandleBit);
  if (r.BS() !== 0 || r.B() !== 0) throw new Error('sade LINE bekleniyordu');
  const from = r.pos, to = entityCommon2010(new BitReader(rec, p.afterHandleBit), version).end;
  const w = new BitWriter(1024); if (type >= 0x1F0 && type < 0x2F0) { w.BB(1); w.RC(type - 0x1F0); } else { w.BB(2); w.RS(type); }
  w.H(0, p.handle); w.BS(0);
  if (picture) { w.B(1); let n = 0; while (picture.length >= 2 ** (8 * n)) n++; w.bits(n, 3); for (let i = 0; i < n; i++) w.RC((picture.length >> (8 * i)) & 255); w.bytes(picture); } else w.B(0);
  copyBits(w, rec, from, to); payload(w); w.B(0); // dize akışı yok
  const h = new BitWriter(64), hr = new BitReader(rec, p.dataEnd); let last = p.dataEnd; while (p.end * 8 - hr.pos >= 8) { hr.H(); last = hr.pos; }
  copyBits(h, rec, p.dataEnd, last); for (const [c, v] of ids) h.H(c, v);
  return assembleRecord2010(w, h);
}
/** example_2000.dwg + model uzayında 498 türü proxy ve özel sınıflı varlık → {bytes, proxy, custom, cls} */
export function dwg2000WithProxies(flags = null) {
  const src = new Uint8Array(fs.readFileSync(SAMPLE('example_2000.dwg')));
  const { bytes, num } = renameClass2000(src, 'ARC_DIMENSION', { dxf: 'ACME_PUMP____', cpp: 'AcmePumpEntity', app: 'ACME|Acme A.S.|w', flags });
  return { ...addDwg2000(bytes, num), cls: num };
}
export function addDwg2000(bytes, num) {
  const s = new InplaceR2000(bytes), P0 = { x: 0, y: 0, z: 0 }, P1 = { x: 1, y: 1, z: 0 };
  const g = pumpGraphics();
  const a = s.addLine(P0, P1), b = s.addLine(P0, P1); s.addLine(P0, P1); // sonuncu değil: R2000'de listenin son nesnesinin bağları ekleme sırasında değişir
  const ha = a.handle ?? a, hb = b.handle ?? b;
  const rec = (h) => s.rec(h).slice();
  s.put(ha, recordFromLine2000(rec(ha), 498, g, (w) => { w.BL(num); w.BL(23); w.B(0); w.bytes(PUMP_DATA); }, [[4, 0x10], [3, 0]]));
  s.put(hb, recordFromLine2000(rec(hb), num, g, (w) => { w.BS(3); w.bytes(PUMP_DATA); w.bits(5, 3); }, [[5, 0x10]]));
  return { bytes: s.save().bytes, proxy: ha, custom: hb };
}
export { InplaceR2000, InplaceR2010, encodeLine2010 };
