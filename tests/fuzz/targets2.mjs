// Ü7 fuzz hedefleri, ikinci küme: ilk fuzz biriminden sonra birleşen okuyucular — DXF kaynak yaması (src/dxf), DWG yerinde
// kayıt (src/dwg/inplace), OLE önizleme (src/ole), SHX / TrueType (src/shx, src/ttf.js), çizdirme dosyaları (src/plotstyle,
// src/plot). Sözleşme targets.mjs ile aynıdır. Fikstürler burada ya da test üreticilerinde kurulur; üçüncü taraf dosya yok.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { mutateBytes, mutateText, rng } from './lib.mjs';
import { W, buildCfb, presStream, buildWmf, buildEmf, buildDib24, buildDib8, acadOle, hex } from '../ole-fixtures.js';
import { makeTestFont } from '../_ttf-fixture.js';

const file = (p) => new Uint8Array(fs.readFileSync(new URL('../../' + p, import.meta.url)));
const latin1 = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('latin1');
const ab = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
/** Bilerek atılan anlamlı hata mı (kod hatası TypeError / RangeError değil) */
const okErr = (err) => err instanceof Error && !(err instanceof TypeError) && !(err instanceof RangeError);
/** Yutulan iç hatayı bulguya çevir (hata sınıfı yalnız iletide kalan yerler) */
const INTERNAL = /Cannot (read|set|convert)|is not (a function|iterable|defined|an object)|undefined|call stack|Invalid (typed )?array|allocation|outside the bounds/i;
const fail = (m) => { throw new TypeError('FUZZ: ' + m); };

// ---------------------------------------------------------------- OLE üreticileri

const I16 = [0, 1, -1, 2, 100, -100, 1000, 32767, -32768, 255];
const i16 = (r) => (r.chance(0.3) ? r.pick(I16) : r.int(2000) - 500);
const i32 = (r) => (r.chance(0.15) ? r.pick([0, -1, 0x7fffffff, -0x80000000, 65536, 1000000]) : r.int(3000) - 500);
const count = (r) => (r.chance(0.1) ? r.pick([0, 0xffff, 0x7fff, 5000]) : r.int(8));

/** Rastgele WMF: tanınan işlevler, çoğu geçerli parametre sayısıyla */
export function generateWmf(r) {
  const FN = [0x020b, 0x020c, 0x020d, 0x020e, 0x02fa, 0x02fc, 0x02fb, 0x012d, 0x01f0, 0x041b, 0x0418, 0x0214, 0x0213, 0x0209, 0x0201, 0x012e, 0x0a32, 0x0521, 0x0325, 0x0324, 0x0538, 0x0817, 0x081a, 0x0830, 0x061c, 0x0103, 0x0104, 0x001e, 0x0127, 0x0410, 0x0412, 0x0416, 0x0f43, 0x0b41, 0x0940, 0x061d];
  const recs = Array.from({ length: r.int(r.chance(0.05) ? 400 : 30) }, () => {
    const fn = r.pick(FN), a = Array.from({ length: fn & 0xff00 ? r.int(16) : 2 }, () => i16(r));
    if (fn === 0x0325 || fn === 0x0324) a.unshift(count(r));
    if (fn === 0x0538) { const n = count(r); a.unshift(n, ...Array.from({ length: Math.min(n & 0xffff, 8) }, () => count(r))); }
    if (r.chance(0.1)) return [fn, buildDib24(3, 2, () => [1, 2, 3])];
    return [fn, a];
  });
  return buildWmf(recs, { placeable: r.chance(0.6) ? [i16(r), i16(r), i16(r), i16(r)] : null });
}
/** Rastgele EMF */
export function generateEmf(r) {
  const TY = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 17, 18, 19, 20, 21, 22, 24, 25, 27, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 54, 55, 57, 58, 59, 60, 61, 62, 63, 64, 67, 75, 76, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 95, 96];
  const recs = Array.from({ length: r.int(r.chance(0.05) ? 400 : 30) }, () => {
    const t = r.pick(TY), w = new W();
    if (t >= 85 && t <= 91) { w.i32(0).i32(0).i32(9).i32(9); if (t >= 89) w.u32(count(r)); w.u32(count(r)); for (let k = r.int(16); k > 0; k--) w.i16(i16(r)); } else if (t >= 2 && t <= 8) { w.i32(0).i32(0).i32(9).i32(9).u32(count(r)); for (let k = r.int(16); k > 0; k--) w.i32(i32(r)); } else if (t === 81 || t === 76) { for (let k = 0; k < 18; k++) w.i32(r.chance(0.3) ? i32(r) : r.pick([80, 40, 120, 2, 0, 88])); w.bytes(buildDib24(2, 2, () => [9, 9, 9])); } else for (let k = r.int(r.chance(0.2) ? 40 : 8); k > 0; k--) w.i32(r.chance(0.3) ? r.int(6) : i32(r));
    return [t, w];
  });
  return buildEmf(recs, { frame: r.chance(0.8) ? [0, 0, 10000, 5000] : [i32(r), i32(r), i32(r), i32(r)], device: r.chance(0.9) ? [1000, 1000] : [r.int(3), r.int(3)], mm: r.chance(0.9) ? [250, 250] : [r.int(3), r.int(3)] });
}

// ---------------------------------------------------------------- SHX üretici

/** Rastgele şekil belirtimi: yaylar, alt şekiller (döngüsel olabilir), yığın, dikey koşul zinciri */
function shxSpec(r) {
  if (r.chance(0.05)) return new Array(1 + r.int(65000)).fill(r.pick([14, 5, 3, 4, 0x11, 9, 13, 10]));
  const out = [], b = () => r.int(256);
  for (let k = r.int(r.chance(0.05) ? 5000 : 40); k > 0; k--) {
    const op = r.int(18);
    if (op > 14) { out.push(16 + r.int(240)); continue; }
    out.push(op);
    for (let j = [0, 0, 0, 1, 1, 0, 0, 1 + r.int(2), 2, 2 * r.int(6), 2, 5, 3, 3 * r.int(5), 0][op]; j > 0; j--) out.push(op === 7 ? r.int(8) : b());
    if ((op === 9 || op === 13) && r.chance(0.8)) out.push(0, 0);
  }
  return out;
}

export const MORE_TARGETS = [
  {
    name: 'dxf-yama', // DXF kaynak belge + yama yazıcısı: kaynak metin bozuk / belgeyle uyumsuz, belge düzenlenmiş
    async setup() {
      const { fuzzLibreDwg } = await import('./targets.mjs');
      const { lib, consts } = await fuzzLibreDwg();
      const { parseDrawing } = await import('../../src/parsecore.js');
      return { seeds: ['samples/example_2000.dxf', 'samples/layout_test.dxf'].map((p) => { const u = file(p); return { text: latin1(u), db: parseDrawing(lib, consts, 'k.dxf', ab(u)) }; }) };
    },
    make: (r, c) => {
      const s = r.int(c.seeds.length);
      let text = c.seeds[s].text;
      if (r.chance(0.5)) { // tutamaç karıştırma: sahip, sözlük ve blok kaydı zincirlerinde döngü / sallanan başvuru
        const L = text.split('\n');
        const at = []; for (let i = 0; i + 1 < L.length; i += 2) if (/^\s*(5|330|340|350|360|2|3|100|102|70|66|0)\s*$/.test(L[i])) at.push(i + 1);
        for (let k = 1 + r.int(12); k > 0; k--) L[r.pick(at)] = L[r.pick(at)];
        text = L.join('\n');
      }
      return { s, text: r.chance(0.6) ? mutateText(text, r) : text, ops: [r.int(1e6), r.int(1e6), r.int(1e6), r.int(8)] };
    },
    async run({ s, text, ops: [a, b, c0, mode] }, c) {
      const D = await import('../../src/dxf/sourcedoc.js');
      const PW = await import('../../src/dxf/patchwriter.js');
      const { attachSource } = await import('../../src/ext/dxfpatch.js');
      const { CadDocument } = await import('../../src/document.js');
      const { writeDxf2004 } = await import('../../src/dxf2004.js');
      const S = D.parseSource(text);
      if (S) { D.sourceTables(S); D.sourceBlocks(S); D.sourceLayouts(S); const i = D.nodIndex(S); if (i >= 0) D.dictEntries(S, S.recs[i]); }
      const info = D.sourceInfo(text);
      if (D.sourceRejectReason(text, info)) return;
      const db = structuredClone(c.seeds[s].db);
      delete db.srcDxf;
      const doc = new CadDocument();
      doc.load(db, 'k.dxf');
      attachSource(doc, { text, acadver: info.acadver, handseed: info.handseed });
      const ids = doc.order, at = (n) => doc.items.get(ids[n % ids.length]);
      if (mode & 1) { const it = at(a); doc.commit('sil', [{ id: it.id, before: it.e, after: null }]); }
      if (mode & 2 && ids.length) { const it = at(b), e = structuredClone(it.e); e.layer = 'YENI'; doc.commit('değiştir', [{ id: it.id, before: it.e, after: e }]); }
      if (mode & 4) doc.addEntities('ekle', [{ type: 'LINE', layer: '0', startPoint: { x: c0, y: 0 }, endPoint: { x: 1, y: 1 } }]);
      const out = writeDxf2004(doc, {});
      const rep = PW.lastPatchReport;
      if (rep?.reason === 'error' && INTERNAL.test(rep.error)) fail('yama yazıcısı: ' + rep.error);
      if (rep?.mode === 'patch' && !D.parseSource(out)) fail('yama çıktısı okunamıyor');
    },
  },
  {
    name: 'dwg-kayit', // yerinde DWG: sağlaması geçerli ama nesne / bölüm verisi bozuk dosya → damgalama, düzenleme, yazım, kap denetimi
    async setup() {
      const { parseR2004 } = await import('../../src/dwg/inplace/r2004file.js');
      const { parseR2000 } = await import('../../src/dwg/inplace/r2000file.js');
      const a = file('samples/example_2018.dwg'), b = file('samples/example_2000.dwg');
      return { d18: parseR2004(a), b00: b, d00: parseR2000(b) };
    },
    make: (r, c) => ({ k: r.int(2), seed: r.int(2 ** 31), ops: [r.int(1e6), r.int(1e6), r.int(1e6)], add: r.chance(0.5) }),
    async run({ k, seed, ops, add }, c) {
      const r = rng(seed);
      const { writeR2004 } = await import('../../src/dwg/inplace/r2004file.js');
      const { crc16 } = await import('../../src/dwg/bits.js');
      const { buildInplace } = await import('../../src/dwg/inplace/save.js');
      const { verifyContainer } = await import('../../src/dwg/inplace/verify.js');
      const { stampRaw } = await import('../../src/dwg/inplace/audit.js');
      const { InplaceR2010 } = await import('../../src/dwg/inplace/r2010edit.js');
      let u8, handles;
      if (k) {
        const name = r.pick(['AcDb:AcDbObjects', 'AcDb:AcDbObjects', 'AcDb:Handles', 'AcDb:Header', 'AcDb:Classes']);
        u8 = writeR2004(c.d18, { [name]: mutateBytes(c.d18.section(name).data, r, 1 + r.int(4)) }, { level: 0 }).bytes;
        try { handles = [...new InplaceR2010(u8).loc.keys()]; } catch (err) { if (okErr(err)) return; throw err; }
      } else { // kayıt içi baytlar bozulur, kaydın CRC'si düzeltilir
        u8 = c.b00.slice();
        handles = c.d00.order;
        for (let n = 1 + r.int(4); n > 0; n--) {
          const o = c.d00.objects.get(r.pick(handles)), a = o.at + 2, z = o.at + o.len - 2;
          for (let q = 1 + r.int(4); q > 0; q--) u8[a + r.int(z - a)] = r.int(256);
          const crc = crc16(u8, 0xC0C1, o.at, z);
          u8[z] = crc & 255; u8[z + 1] = crc >> 8;
        }
      }
      const h = (n) => handles[n % handles.length];
      const ents = handles.slice(0, 400).map((x) => ({ handle: x.toString(16) }));
      try { stampRaw(u8, [ents]); } catch (err) { if (!okErr(err)) throw err; }
      const p = (n) => ({ x: n, y: 1, z: 0 });
      for (const op of [{ op: 'delete', h: h(ops[0]) }, { op: 'modify', type: 'LINE', h: h(ops[1]), p1: p(1), p2: p(2) }, ...(add ? [{ op: 'add', type: 'LINE', layer: h(ops[2]), p1: p(3), p2: p(4) }] : [])]) {
        let b = null;
        try { b = buildInplace(u8, [op]); } catch (err) { if (!okErr(err)) throw err; }
        if (b) verifyContainer(u8, b.bytes, b.session);
      }
    },
  },
  {
    name: 'ole-onizleme', // OLE2FRAME önizleme: CFB, sunum akışı, WMF / EMF / DIB kayıtları, çerçeveye yerleştirme
    async setup() { return {}; },
    make: (r) => {
      const kind = r.int(5);
      let d = kind === 0 ? generateWmf(r) : kind === 1 ? generateEmf(r) : kind === 2 ? buildDib24(1 + r.int(5), 1 + r.int(5), (x, y) => [x * 40, y * 40, 0])
        : kind === 3 ? buildDib8(3, 3, [[0, 0, 0], [255, 0, 0]], (x) => x & 1) : new Uint8Array(200).fill(7);
      if (r.chance(0.5)) d = mutateBytes(d, r, 1 + r.int(4));
      if (r.chance(0.15)) return { raw: d };
      let pres = presStream([3, 14, 8, 8, 2][kind], d);
      if (r.chance(0.2)) pres = mutateBytes(pres, r, 1);
      let cfb = buildCfb([{ name: r.pick(['\x02OlePres000', '\x02OlePres000', '\x01Ole10Native', 'CONTENTS']), data: pres }, { name: 'Workbook', data: new Uint8Array(r.pick([0, 10, 5000])) }]);
      if (r.chance(0.4)) cfb = mutateBytes(cfb, r, 1 + r.int(4));
      return { raw: acadOle({ x: 0, y: 10 }, { x: 10, y: 0 }, cfb) };
    },
    async run({ raw }) {
      const { findPreview, olePreview, imageSrc, emitPreview, sniff } = await import('../../src/ole/preview.js');
      const { findCfb, readCfb, CfbError } = await import('../../src/ole/cfb.js');
      const { parseWmf } = await import('../../src/ole/wmf.js');
      const { parseEmf } = await import('../../src/ole/emf.js');
      const { parseDib } = await import('../../src/ole/dib.js');
      const { tess, I, newTessPass } = await import('../../src/geometry.js');
      const at = findCfb(raw);
      if (at >= 0) { try { const c = readCfb(raw.subarray(at)); for (const e of c.children(c.root)) if (e.type === 2) c.read(e); } catch (err) { if (!(err instanceof CfbError)) throw err; } }
      const pv = findPreview(raw); // olePreview hataları yutar: çözücüler ayrıca doğrudan çağrılır
      if (pv?.kind === 'wmf') parseWmf(pv.data); else if (pv?.kind === 'emf') parseEmf(pv.data); else if (pv?.kind === 'dib') parseDib(pv.data);
      for (const [f, k] of [[parseWmf, 'wmf'], [parseEmf, 'emf'], [parseDib, 'dib']]) if (sniff(raw) === k) f(raw);
      const h = hex(raw), v = olePreview(h);
      if (v) {
        for (const it of v.items) if (it.k === 'img') imageSrc(it);
        const nop = () => {};
        emitPreview(v, [{ x: 0, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 0 }, { x: 0, y: 0 }], { pl: nop, fill: nop, text: nop, img: nop });
      }
      tess({ type: 'OLE2FRAME', layer: '0', binaryData: h, leftUpPoint: { x: 0, y: 10 }, rightDownPoint: { x: 10, y: 0 } }, { m: I, layer: null, color: null, blocks: new Map(), depth: 0, pass: newTessPass() }, []);
    },
  },
  {
    name: 'yazitipi', // SHX ayrıştırma + şekil yorumlama + dizilim; TrueType okuma, alt küme ve PDF gömme
    async setup() { return { ttf: makeTestFont() }; },
    make: (r, c) => {
      if (r.chance(0.4)) return { ttf: mutateBytes(c.ttf, r, 1 + r.int(6)) };
      return { kind: r.pick(['shapes', 'unifont', 'bigfont']), shapes: Array.from({ length: 1 + r.int(8) }, (_, i) => ({ code: r.chance(0.7) ? 65 + i : r.int(65535) + 1, name: r.pick(['', 'A', 'X'.repeat(300)]), spec: shxSpec(r) })), above: r.int(256), vertical: r.chance(0.5), mut: r.chance(0.5) ? r.int(2 ** 31) : null };
    },
    async run(x) {
      if (x.ttf) {
        const { parseTTF, EmbeddedFont } = await import('../../src/ttf.js');
        try {
          const f = new EmbeddedFont(parseTTF(x.ttf));
          f.encode('ABC çğ 中'); f.widthEm('Aç'); f.covers('A'); f.tag();
          await f.pdfParts(async (d) => ({ data: d, filter: '' }));
        } catch (err) { if (!okErr(err) && !/outside the bounds|^Offset|^Start offset/.test(err.message)) throw err; }
        return;
      }
      const { encodeShx } = await import('../../src/shx/encode.js');
      const { parseShx, decodeShape, ShxError } = await import('../../src/shx/parse.js');
      const { layoutWith } = await import('../../src/shx/registry.js');
      let u8 = encodeShx({ kind: x.kind, name: 'F', above: x.above, ranges: x.kind === 'bigfont' ? [[0x81, 0xfe]] : [], shapes: x.shapes });
      if (x.mut != null) u8 = mutateBytes(u8, rng(x.mut));
      let font;
      try { font = parseShx(u8); } catch (err) { if (err instanceof ShxError) return; throw err; }
      for (const code of [...font.defs.keys()].slice(0, 50)) { decodeShape(font, code); decodeShape(font, code, { vertical: true }); }
      layoutWith(font, font.kind === 'bigfont' ? font : null, 'ABCDEFGH°±中\u0001', { vertical: x.vertical });
      layoutWith(font, null, 'A'.repeat(500));
    },
  },
  {
    name: 'cizdirme', // CTB / STB, PNG / JPEG (IMAGE çıktısı), DSD, DXF çizdirme bayrakları
    async setup() {
      const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, 'latin1'); Buffer.from(d).copy(b, 8); return b; };
      const ihdr = (w, h, ct) => { const b = Buffer.alloc(13); b.writeUInt32BE(w, 0); b.writeUInt32BE(h, 4); b[8] = 8; b[9] = ct; return b; };
      const png = (w, h, ct, ch) => new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', ihdr(w, h, ct)), ...(ct === 3 ? [chunk('PLTE', [0, 0, 0, 255, 0, 0])] : []), chunk('IDAT', zlib.deflateSync(Buffer.alloc((w * ch + 1) * h, 1))), chunk('IEND', [])]));
      const { toDsd } = await import('../../src/plot/publish.js');
      const styles = ['voltcad.ctb', 'voltcad.stb'].map((n) => { const u = file('data/plotstyles/' + n); return { n, u, text: zlib.inflateSync(u.subarray(60)).toString('latin1') }; });
      return { styles, png: [png(4, 3, 2, 3), png(3, 3, 3, 1), png(2, 2, 6, 4)],
        jpg: Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 9, 0, 9, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 0xff, 0xd9),
        dsd: toDsd([{ src: 'file', file: 'a.dwg', layout: 'E-01', label: 'x', include: true, setup: {} }]), dxf: file('samples/layout_test.dxf') };
    },
    make: (r, c) => {
      const k = r.int(6), s = r.pick(c.styles);
      if (k === 0) return ['pia', s.n, mutateBytes(s.u, r)];
      if (k <= 2) return ['text', s.n, mutateText(s.text, r)];
      if (k === 3) return ['png', '', mutateBytes(r.pick(c.png), r)];
      if (k === 4) return ['jpg', '', mutateBytes(c.jpg, r)];
      return r.chance(0.5) ? ['dsd', '', mutateText(c.dsd, r)] : ['dxf', '', mutateBytes(c.dxf, r)];
    },
    async run([k, name, x]) {
      const F = await import('../../src/plotstyle/format.js');
      const M = await import('../../src/plotstyle/model.js');
      const P = await import('../../src/plot/publish.js');
      const inflate = (b) => { try { return new Uint8Array(zlib.inflateSync(b, { maxOutputLength: F.MAX_FILE + 1 })); } catch (e) { throw new Error('zlib: ' + e.message); } };
      const use = (T) => { const st = M.makeStyler(T); for (const o of [{ hex: '#ff0000' }, { hex: '#123456', layer: '0', styleName: 'constructor' }]) { const q = st.resolve(o); st.color(q, o.hex); st.lineweight(q); st.dash(q); st.cap(q); st.join(q); st.fill(q); } for (const s of [T.styles?.[0], T.styles?.[1]]) if (s) { M.styledColor(s, '#ff0000'); M.styledLineweight(T, s); M.styledDash(T, s); M.pdfCap(s); M.styledFill(s); } F.writePlotStyleFileSync(T, { deflate: (b) => new Uint8Array(zlib.deflateSync(b)) }); };
      try {
        if (k === 'pia') use(F.readPlotStyleFileSync(x, { name, inflate }));
        else if (k === 'text') use(F.tableFromTree(F.parsePlotStyleText(x), /stb$/.test(name) ? 'stb' : 'ctb', { name }));
        else if (k === 'png') P.decodePng(x);
        else if (k === 'jpg') { P.jpegOrientation(x); P.jpegSize(x); } else if (k === 'dsd') { P.parseDsd(x); P.parseDsdOptions(x); } else {
          const { applyDxfPlotFlags, dxfNoPlotLayers } = await import('../../src/plot/dxfplot.js');
          const { scanDxfPlotProps } = await import('../../src/plot/layerprops.js');
          dxfNoPlotLayers(x); scanDxfPlotProps(x); applyDxfPlotFlags(x, { layers: [{ name: '0', handle: '10' }] });
        }
      } catch (err) { if (!okErr(err)) throw err; }
    },
  },
  {
    name: 'proxy', // Ü2.7: grafik metadosyası (310), proxy kaydı (R2000 / R2018 DWG), EED; çizim + patlatma
    async setup() {
      const F = await import('../proxy-fixtures.js'), { parseR2000 } = await import('../../src/dwg/inplace/r2000file.js');
      const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      const all = F.mf().op(27, (w) => w.rd(0, 0, 1, 0, 0, 0).rl(2).rd(0, 0, 5, 5).rd(...I).rd(...I).rl(0, 0).rd(0, 0).rl(0)).op(29, (w) => w.rd(...I)).op(20, (w) => w.rl(1))
        .op(8, (w) => w.rl(2, 2).rd(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0).rl(1, 1, 2, 3, 4, 0, 0)).op(9, (w) => w.rl(3).rd(0, 0, 0, 1, 0, 0, 0, 1, 0).rl(4, 3, 0, 1, 2, 0, 0, 0))
        .op(4, (w) => w.rd(0, 0, 0, 2, 0, 0, 1, 1, 0, 0, 1.5).rl(1)).op(5, (w) => w.rd(0, 0, 0, 1, 1, 0, 2, 0, 0).rl(0)).op(44, (w) => w.rd(0, 0, 0, 0, 0, 1, 3, 1, 0, 2, 0.3).rl(0))
        .op(31).op(28).op(38, (w) => w.rd(0, 0, 0, 0, 0, 1, 1, 0, 0).us('Ağ').rl(2, 1).rd(2, 1, 0, 1).rl(0, 0, 0, 0, 0, 0, 0, 0, 0).us('Arial').us('').us('')).bytes();
      const d = F.dwg2000WithProxies(4095), P = parseR2000(d.bytes);
      return { graphics: [F.pumpGraphics(), all], recs: [d.proxy, d.custom].map((h) => P.objects.get(h).rec.slice()), dwg: d.bytes, classes: P.classes };
    },
    make: (r, c) => { const k = r.int(8); return k < 5 ? concatTag(0, mutateBytes(r.pick(c.graphics), r)) : k < 7 ? concatTag(1, mutateBytes(r.pick(c.recs), r)) : concatTag(2, mutateBytes(c.dwg, r, 1 + r.int(6))); },
    async run(u8, c) {
      const { decodeMetafile } = await import('../../src/proxy/metafile.js'), { metafileEntities } = await import('../../src/proxy/entities.js');
      const { bytesToChunks } = await import('../../src/proxy/data.js'), D = await import('../../src/proxy/dwgproxy.js');
      const { tess, newTessPass, I } = await import('../../src/geometry.js');
      const b = u8.subarray(1);
      if (u8[0] === 0) {
        const m = decodeMetafile(b), L = metafileEntities(m, {});
        if (L.length > b.length) fail('varlık sayısı girdiden büyük');
        const e = { type: 'ACAD_PROXY_ENTITY', layer: '0', _pass: { raw: [[0, 'ACAD_PROXY_ENTITY'], [100, 'AcDbEntity'], [100, 'AcDbProxyEntity'], [92, String(b.length)], ...bytesToChunks(b)] } }, out = [];
        tess(e, { m: I, layer: null, color: null, blocks: new Map(), depth: 0, pass: newTessPass(2e6) }, out);
        for (const p of out) if (p.pts && !p.pts.every?.(Number.isFinite)) fail('sonlu olmayan nokta');
        D.eedToXdata('A', b, true); D.eedToXdata('A', b, false);
      } else if (u8[0] === 1) {
        try { D.proxyRecordBody(b, 0, 'AC1015', 0, c.classes, { layer: () => '0', ltype: () => null }); } catch (err) { if (!(err instanceof RangeError) && !okErr(err)) throw err; } // attachDwgProxies kaydı "okunamadı" sayar
      } else {
        const out = { entities: [], blocks: [{ name: '*Model_Space', handle: '1F', entities: [] }], layers: [], ltypes: [] };
        try { D.attachDwgProxies(out, b); } catch (err) { if (!(err instanceof RangeError) && !okErr(err)) throw err; }
      }
    },
  },
];
function concatTag(t, b) { const o = new Uint8Array(b.length + 1); o[0] = t; o.set(b, 1); return o; }
