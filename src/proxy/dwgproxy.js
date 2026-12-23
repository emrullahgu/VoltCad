// Ü2.7: DWG'deki proxy (tür 498) ve sınıfı tanınmayan varlıkları özgün baytlardan okur. libredwg-web bunları dönüştürmez:
// çizimde hiç görünmüyor ve DXF / R2000 dönüşümünde sessizce kayboluyorlardı. Her biri ACAD_PROXY_ENTITY ham gövdesine çevrilir
// (AutoCAD'in uygulaması yüklü olmayan nesneyi DXF'e yazdığı biçim); grafik ve veri bitleri aynen taşınır.
// Desteklenen sürümler: AC1015, AC1024, AC1027, AC1032 (yerinde kayıt okuyucularının sürümleri).
// Kaynak: ODA Open Design Specification v5.4.1 §20.4.90 (PROXY), §20.4.1 (ortak varlık verisi), §28 (EED). Saf modül.
import { BitReader, BitWriter } from '../dwg/bits.js';
import { parseR2000, parseRecord, copyBits, absRef } from '../dwg/inplace/r2000file.js';
import { InplaceR2010, R2010_VERSIONS } from '../dwg/inplace/r2010edit.js';
import { parseRecord2010, maintOf, stringStream, readTU } from '../dwg/inplace/r2010obj.js';
import { bytesToChunks, graphicNames, ltypeOrder } from './data.js';
import { decodeMetafile } from './metafile.js';
import { isCore } from './custom.js';
import { entityFromRaw, codepageLabel } from '../dxfpass.js';

export const DWG_PROXY_VERSIONS = ['AC1015', ...R2010_VERSIONS];
/** AcDb::AcDbDwgVersion değerleri (proxy "nesne çizim biçimi", grup 95) */
const DWG_VER = { AC1015: 23, AC1018: 25, AC1021: 27, AC1024: 29, AC1027: 31, AC1032: 33 };
const PROXY_ENT = 498, PROXY_OBJ = 499, MAX_REFS = 100_000;
const LW = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
const hexH = (n) => n.toString(16).toUpperCase();
const PTR = { 2: 350, 3: 360, 5: 340 };

/** [from, from + bits) bit aralığı → baytlar (son bayt 0 ile tamamlanır) */
function bitBytes(b, from, bits) { const w = new BitWriter(Math.max(16, (bits >> 3) + 2)); copyBits(w, b, from, from + bits); return w.toBytes(); }

function readEed(r) { const out = []; for (;;) { const n = r.BS(); if (!n) return out; const app = r.H().value; const d = new Uint8Array(n); for (let i = 0; i < n; i++) d[i] = r.RC(); out.push({ app, d }); } }

/** Ortak varlık verisi + ortak tutamaçlar; dataStart: varlığa özgü verinin başı */
function common(b, p, ver, endBit, hdlBit, limBit) {
  const old = ver === 'AC1015', r = new BitReader(b, p.afterHandleBit);
  const c = { eed: readEed(r), picture: null };
  if (r.B()) {
    let n = 0; if (old) n = r.RL(); else { const nb = r.bits(3); for (let i = 0; i < nb; i++) n += r.RC() * 2 ** (8 * i); }
    if (n * 8 > endBit - r.pos) throw new RangeError('grafik boyu');
    c.picture = new Uint8Array(n); if (r.pos & 7) for (let i = 0; i < n; i++) c.picture[i] = r.RC(); else { c.picture.set(b.subarray(r.pos >> 3, (r.pos >> 3) + n)); r.pos += n * 8; }
  }
  c.entmode = r.BB(); const nr = r.BL(); let links = false, xdic = true;
  if (old) links = !r.B(); else { xdic = !r.B(); if (ver >= 'AC1027') r.B(); }
  let cf = 0;
  if (old) c.aci = r.BS(); else { const ci = r.BS(); cf = ci >> 8; c.aci = ci & 0x1FF; if (cf & 0x80) c.rgb = r.BL() & 0xFFFFFF; if (cf & 0x20) c.transp = r.BL(); }
  c.lts = r.BD(); const lt = r.BB(), ps = r.BB(); let mf = 0, vs = 0;
  if (!old) { mf = r.BB(); r.RC(); vs = r.B() + r.B() + r.B(); }
  c.invisible = r.BS(); c.lw = r.RC(); c.ltflags = lt;
  c.dataStart = r.pos;
  if (nr < 0 || nr * 8 > limBit - hdlBit) throw new RangeError('tepki sayısı');
  const h = new BitReader(b, hdlBit);
  const ref = () => { const x = h.H(); if (h.pos > limBit) throw new RangeError('tutamaç akışı'); return { code: x.code, abs: absRef(x.code, x.value, p.handle) }; };
  if (c.entmode === 0) c.owner = ref().abs;
  for (let i = 0; i < nr; i++) ref();
  if (xdic) c.xdic = ref().abs;
  if (links) { ref(); ref(); }
  if (cf & 0x40) ref(); // renk kitabı (DBCOLOR)
  c.layer = ref().abs;
  if (lt === 3) c.ltype = ref().abs;
  if (mf === 3) ref();
  if (ps === 3) ref();
  for (let i = 0; i < vs; i++) ref();
  c.ids = []; while (h.pos + 8 <= limBit && c.ids.length < MAX_REFS) c.ids.push(ref());
  return c;
}

/** Bir EED öbeği → XDATA çiftleri; çözülemezse null */
export function eedToXdata(app, d, wide, cp = 'windows-1252', layerName = () => null) {
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength), out = [[1001, app]];
  const num = (v) => String(Number.isInteger(v) ? v.toFixed(1) : v);
  let i = 0;
  try {
    while (i < d.length) {
      const c = d[i++];
      if (c === 0) {
        let s = '';
        if (wide) { const n = dv.getUint16(i, true); i += 2; for (let k = 0; k < n; k++, i += 2) { const u = dv.getUint16(i, true); if (u) s += String.fromCharCode(u); } } else { const n = dv.getUint8(i); i += 3; if (i + n > d.length) return null; s = new TextDecoder(cp).decode(d.subarray(i, i + n)); i += n; }
        out.push([1000, s.replace(/[\r\n]/g, ' ')]);
      } else if (c === 2) out.push([1002, d[i++] ? '}' : '{']);
      else if (c === 3 || c === 5) { let h = ''; for (let k = 0; k < 8; k++) h += dv.getUint8(i++).toString(16).padStart(2, '0'); h = h.replace(/^0+/, '').toUpperCase() || '0'; if (c === 3) { const n = layerName(parseInt(h, 16)); if (n == null) return null; out.push([1003, n]); } else out.push([1005, h]); } else if (c === 4) { const n = dv.getUint8(i++); if (i + n > d.length) return null; out.push(...bytesToChunks(d.subarray(i, i + n), 1004)); i += n; }
      else if (c >= 10 && c <= 13) { for (let k = 0; k < 3; k++, i += 8) out.push([1000 + c + 10 * k, num(dv.getFloat64(i, true))]); }
      else if (c >= 40 && c <= 42) { out.push([1000 + c, num(dv.getFloat64(i, true))]); i += 8; }
      else if (c === 70) { out.push([1070, String(dv.getInt16(i, true))]); i += 2; }
      else if (c === 71) { out.push([1071, String(dv.getInt32(i, true))]); i += 4; }
      else return null;
    }
  } catch { return null; }
  return out;
}

/** Sınıf → DXF CLASS çiftleri (uygulaması yüklü olmayan sınıf: 280 = 1) */
const classRec = (c) => [[0, 'CLASS'], [1, c.dxf], [2, c.cpp], [3, c.app], [90, String(c.proxyFlags >>> 0)], [91, '1'], [280, '1'], [281, c.entity ? '1' : '0']];

/** Kayıt → ham ACAD_PROXY_ENTITY gövdesi + ortak bilgiler. names: {layer(h), ltype(h)} */
export function proxyRecordBody(b, at, ver, maint, classes, names) {
  const old = ver === 'AC1015';
  const p0 = old ? parseRecord(b, at) : parseRecord2010(b, at);
  const p = old ? { type: p0.type, handle: p0.handle, afterHandleBit: p0.body * 8 + p0.headerBits } : p0;
  const lim = (p0.body + p0.size) * 8, end = old ? p0.body * 8 + p0.bitsize : p0.dataEnd;
  if (!(end <= lim && end > p.afterHandleBit)) throw new RangeError('kayıt boyu');
  const c = common(b, p, ver, end, end, lim);
  const r = new BitReader(b, c.dataStart);
  let cls = p.type, fmt = ((maint << 16) | (DWG_VER[ver] || 0)) >>> 0, fromDxf = 0;
  if (p.type === PROXY_ENT) {
    cls = r.BL();
    if (ver >= 'AC1032') { const v = r.BL(), m = r.BL(); fmt = (((m & 0xFFFF) << 16) | (v & 0xFFFF)) >>> 0; } else fmt = r.BL() >>> 0;
    fromDxf = r.B();
  }
  const bits = end - r.pos;
  if (bits < 0) throw new RangeError('veri boyu');
  const body = [[0, 'ACAD_PROXY_ENTITY'], [100, 'AcDbEntity'], [8, names.layer(c.layer) ?? '0']];
  const lt = c.ltflags === 1 ? 'ByBlock' : c.ltflags === 2 ? 'Continuous' : c.ltflags === 3 ? names.ltype(c.ltype) : null;
  if (lt) body.push([6, lt]);
  if (c.rgb != null) body.push([62, '7'], [420, String(c.rgb)]); else if (c.aci !== 256) body.push([62, String(c.aci & 0xFF)]);
  if (c.lts !== 1) body.push([48, String(c.lts)]);
  if (c.lw !== 29) body.push([370, String(c.lw === 30 ? -2 : c.lw === 31 ? -3 : LW[c.lw] ?? -1)]);
  if (c.invisible & 1) body.push([60, '1']);
  const g = c.picture || new Uint8Array(0);
  body.push([100, 'AcDbProxyEntity'], [90, '498'], [91, String(cls)], [92, String(g.length)], ...bytesToChunks(g), [93, String(bits)], ...bytesToChunks(bitBytes(b, r.pos, bits)));
  for (const x of c.ids) body.push([PTR[x.code] || 330, x.abs ? hexH(x.abs) : '0']);
  body.push([94, '0'], [95, String(fmt)], [70, String(fromDxf)]);
  return { type: p.type, handle: p.handle, cls, body, picture: c.picture, common: c, classRec: classes[cls] ? classRec(classes[cls]) : null };
}

/** DWG baytlarında tek geçiş: {ver, maint, classes, each(fn(h, type, b, at)), nameOf(h)} */
function openDwg(bytes) {
  let ver = ''; for (let i = 0; i < 6; i++) ver += String.fromCharCode(bytes[i]);
  if (ver === 'AC1015') {
    const d = parseR2000(bytes);
    return { ver, maint: 0, classes: d.classes, each: (fn) => { for (const o of d.objects.values()) fn(o.h, o.type, o.rec, 0); },
      nameOf: (h) => { const o = d.objects.get(h); if (!o) return null; const p = parseRecord(o.rec, 0), r = new BitReader(o.rec, p.body * 8 + p.headerBits); readEed(r); r.BL(); return r.TV(); } };
  }
  if (!R2010_VERSIONS.includes(ver)) return null;
  const s = new InplaceR2010(bytes);
  if (!s.classes) return null;
  return { ver, maint: maintOf(bytes), classes: s.classes, each: (fn) => { for (const [h, at] of s.loc) { let p; try { p = parseRecord2010(s.objSec.data, at); } catch { continue; } fn(h, p.type, s.objSec.data, at); } }, // tek bozuk kayıt diğer proxy'leri düşürmez
    nameOf: (h) => { const c = s.cur(h); if (!c) return null; const ss = stringStream(c.b, parseRecord2010(c.b, c.at).dataEnd); return ss ? readTU(ss.r) : null; } };
}

/** libredwg-web'in onaltılık veri kopyaları (ham gövdede var) */
function slim(e) { for (const k of ['graphicsData', 'graphicsDataSize', 'entityData', 'entityDataSize', 'linkedObjectIds']) delete e[k]; }

/**
 * Ham okuyucusu olmayan sürümler (R2004 / R2007): libredwg-web'in verdiği proxy'lerin yalnız GRAFİĞİ kullanılır (_pass.vis).
 * Veri bitleri ve tutamaç türleri bu yoldan güvenilir alınamaz; kayıtta uydurma proxy yazılmaz, grafik anonim bloğa çevrilir ve rapora geçer.
 */
export function attachGraphicProxies(out, classes) {
  let n = 0;
  const layNames = (out.layers || []).map((l) => l.name), ltNames = ltypeOrder((out.ltypes || []).map((l) => String(l.name)));
  for (const list of [out.entities || [], ...(out.blocks || []).map((b) => b.entities || [])]) for (const e of list) {
    if (e?.type !== 'ACAD_PROXY_ENTITY' || e._pass?.raw) continue;
    const hex = String(e.graphicsData || ''), g = new Uint8Array(hex.length >> 1);
    for (let i = 0; i < g.length; i++) g[i] = parseInt(hex.substr(2 * i, 2), 16);
    const id = e.applicationEntityClassId | 0, c = classes?.[id - 500];
    const p = { vis: true, raw: [[0, 'ACAD_PROXY_ENTITY'], [100, 'AcDbEntity'], [8, String(e.layer || '0')], [100, 'AcDbProxyEntity'], [90, '498'], [91, String(id)], [92, String(g.length)], ...bytesToChunks(g)] };
    if (c) p.pcls = { [id]: classRec({ dxf: c.dxfName || '', cpp: c.cppName || '', app: c.appName || '', proxyFlags: c.capabilitiesFlag | 0, entity: true }) };
    const px = g.length ? graphicNames(decodeMetafile(g), layNames, ltNames) : null; if (px) p.px = px;
    e._pass = p; slim(e); n++;
  }
  return n;
}

/**
 * parseDrawing çıktısına (out: {entities, blocks, layers, ltypes}) DWG proxy'lerini ekle. known: dönüştürülen tutamaçlar (Set, HEX).
 * Dönüş: {added, bad, objects} — objects: DXF'e taşınamayan proxy / özel sınıflı OBJECTS kaydı sayısı.
 */
export function attachDwgProxies(out, bytes, { codepage = '' } = {}) {
  const rep = { added: 0, bad: 0, objects: 0 };
  const D = openDwg(bytes);
  if (!D) return rep;
  const vendor = (t, ent) => { const c = D.classes[t]; return !!c && !!c.entity === ent && !isCore(c); };
  const hits = [];
  D.each((h, type, b, at) => {
    if (type === PROXY_ENT || (type >= 500 && vendor(type, true))) hits.push([h, b, at]);
    else if (type === PROXY_OBJ || (type >= 500 && vendor(type, false))) rep.objects++;
  });
  if (!hits.length) return rep;
  const known = new Map(), up = (h) => String(h ?? '').toUpperCase().replace(/^0+/, '');
  const isSpace = (n) => /^\*(model|paper)_space/i.test(n);
  for (const e of out.entities || []) known.set(up(e?.handle), e);
  for (const x of out.blocks || []) for (const e of x.entities || []) known.set(up(e?.handle), e);
  const layByH = new Map((out.layers || []).map((l) => [up(l.handle), l.name])), ltByH = new Map((out.ltypes || []).map((l) => [up(l.handle), l.name]));
  const cached = (m) => (h) => { const k = hexH(h || 0); if (!m.has(k)) { let v = null; try { v = D.nameOf(h); } catch { /* kayıt yok */ } m.set(k, v || null); } return m.get(k); };
  const names = { layer: cached(layByH), ltype: cached(ltByH) }, appName = cached(new Map());
  const blkByH = new Map((out.blocks || []).map((x) => [up(x.handle), x]));
  const space = (re) => (out.blocks || []).find((x) => re.test(x.name));
  const ms = space(/^\*model_space$/i), ps = space(/^\*paper_space$/i);
  const layNames = (out.layers || []).map((l) => l.name), ltNames = ltypeOrder((out.ltypes || []).map((l) => String(l.name)));
  const wide = D.ver >= 'AC1021', cp = wide ? 'utf-8' : codepageLabel(codepage);
  for (const [h, b, at] of hits) {
    const have = known.get(hexH(h)); // tür 498'i libredwg-web de dönüştürür (grafiksiz çizim, ham veri kaybı): ham gövde ona bağlanır
    if (have && (have.type !== 'ACAD_PROXY_ENTITY' || have._pass?.raw)) continue;
    try {
      const R = proxyRecordBody(b, at, D.ver, D.maint, D.classes, names), c = R.common;
      const e = have || entityFromRaw('ACAD_PROXY_ENTITY', hexH(h), R.body);
      const blk = c.entmode === 2 ? ms : c.entmode === 1 ? ps : blkByH.get(hexH(c.owner || 0));
      if (!have && !blk && c.entmode === 0) { rep.bad++; continue; }
      const p = { raw: R.body, dwg: D.ver, pcp: cp };
      if (R.classRec) p.pcls = { [R.cls]: R.classRec };
      if (R.picture) { const px = graphicNames(decodeMetafile(R.picture), layNames, ltNames); if (px) p.px = px; }
      const xd = []; for (const q of c.eed) { const app = appName(q.app); const x = app && eedToXdata(app, q.d, wide, cp, names.layer); if (x && !/^VOLTCAD$/i.test(app)) xd.push(...x); }
      if (xd.length) p.xd = xd;
      e._pass = p;
      if (have) { slim(e); rep.added++; continue; }
      if (!blk || isSpace(blk.name)) {
        if (blk) e.ownerBlockRecordSoftId = blk.handle;
        if (blk && /^\*paper/i.test(blk.name) || c.entmode === 1) e.isInPaperSpace = true;
        out.entities.push(e);
      } else (blk.entities ||= []).push(e);
      rep.added++;
    } catch { rep.bad++; }
  }
  return rep;
}
