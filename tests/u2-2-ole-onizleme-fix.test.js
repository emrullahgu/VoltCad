// Ü2.2 OLE önizleme — inceleme düzeltmeleri: kötü niyetli metadosya/CFB'ye karşı süre ve bellek sınırları, DIBSTRETCHBLT alanları,
// siyah-beyaz PDF resimleri, önizleme içeriğinin kesici kenar/tarama sınırı olmaması. Örnekler tests/ole-fixtures.js ile üretilir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDib } from '../src/ole/dib.js';
import { parseWmf } from '../src/ole/wmf.js';
import { parseEmf } from '../src/ole/emf.js';
import { findPreview } from '../src/ole/preview.js';
import { pdfImageOf } from '../src/ole/pdfimage.js';
import { DEFAULT_LIMITS } from '../src/ole/gdi.js';
import { CadDocument } from '../src/document.js';
import { findBoundary } from '../src/boundary.js';
import { collectEdges } from '../src/trimmodes.js';
import { plotPdf } from '../src/pdf.js';
import { W, buildCfb, presStream, buildWmf, colorRef, buildEmf, buildDib24, acadOle, hex } from './ole-fixtures.js';

const ms = (f) => { const t = performance.now(); const v = f(); return [v, performance.now() - t]; };

/** Kayıtları doğrudan birleştirerek büyük EMF (buildEmf'in dizi kopyaları yavaş) */
function rawEmf(recBytes, count) {
  const head = buildEmf([]); // başlık + EOF
  const hdrLen = new DataView(head.buffer).getUint32(4, true);
  const eof = head.subarray(hdrLen);
  const out = new Uint8Array(hdrLen + recBytes.length * count + eof.length);
  out.set(head.subarray(0, hdrLen));
  for (let i = 0; i < count; i++) out.set(recBytes, hdrLen + i * recBytes.length);
  out.set(eof, hdrLen + recBytes.length * count);
  new DataView(out.buffer).setUint32(48, out.length, true);
  return out;
}
const rec = (type, body) => { const b = body.out(); return new W().u32(type).u32(8 + b.length).bytes(b).out(); };

test('EMF: kayıt kendi sonunu aşan nokta sayısı iddiası okunmaz (POLYLINE16 / POLYPOLYLINE16); süre sınırlı', () => {
  // 32 baytlık POLYLINE16: sınır 16 + cpts=400000 + 1 nokta
  const poly = rec(87, new W().pad(16).u32(400000).i16(1).i16(2));
  assert.equal(poly.length, 32);
  const [r1, t1] = ms(() => parseEmf(rawEmf(poly, 5000)));
  assert.ok(t1 < 1000, `POLYLINE16 süre ${t1.toFixed(0)} ms`);
  assert.ok(r1 && r1.items.length === 0, 'tek noktalı çizgi öğe üretmez');
  // POLYPOLYLINE16: np=10000, tot=400000 iddiası, 40 baytlık kayıt
  const pp = rec(90, new W().pad(16).u32(10000).u32(400000).u32(2).i16(0).i16(0).i16(10).i16(10));
  const [r2, t2] = ms(() => parseEmf(rawEmf(pp, 5000)));
  assert.ok(t2 < 1000, `POLYPOLYLINE16 süre ${t2.toFixed(0)} ms`);
  assert.ok(r2);
  // geçerli kayıt hâlâ çizilir: 2 noktalı POLYLINE16
  const ok = parseEmf(buildEmf([[87, new W().pad(16).u32(2).i16(0).i16(0).i16(100).i16(50)]]));
  assert.equal(ok.items.length, 1);
  assert.equal(ok.items[0].pts.length, 4);
  // sınır dolunca döngü durur
  const two = rec(87, new W().pad(16).u32(2).i16(0).i16(0).i16(100).i16(50));
  const [r3, t3] = ms(() => parseEmf(rawEmf(two, 20000), { maxItems: 100 }));
  assert.equal(r3.items.length, 100); assert.ok(r3.truncated); assert.ok(t3 < 1000);
});

test('DIB: BI_BITFIELDS maskesi 0xFFFFFFFF / 0x80000000 sonsuz döngüye girmez', () => {
  for (const m of [0xffffffff, 0x80000000]) {
    const w = new W().u32(40).i32(2).i32(2).u16(1).u16(32).u32(3).u32(16).u32(0).u32(0).u32(0).u32(0)
      .u32(m).u32(0x0000ff00).u32(0x000000ff);
    for (let i = 0; i < 4; i++) w.u32(0xffffffff);
    const [img, t] = ms(() => parseDib(w.out()));
    assert.ok(img && img.w === 2 && img.h === 2, `maske ${m.toString(16)}`);
    assert.ok(t < 200);
    assert.equal(img.rgb[0], 255, 'kırmızı kanal en üst 8 bit');
  }
});

test('DIB/EMF/WMF: başlıktaki dev boyut bitler olmadan bellek ayırmaz; metadosya başına piksel bütçesi', () => {
  const hdr = new W().u32(40).i32(4096).i32(4096).u16(1).u16(24).u32(0).u32(0).u32(0).u32(0).u32(0).u32(0).out();
  assert.equal(parseDib(hdr), null, 'bitsiz DIB null');
  const short = parseDib(hdr, { bits: new Uint8Array(12) });
  assert.ok(short && short.w * short.h <= 1 << 16, 'kısa bitler: eldeki veriyle orantılı çıktı');
  assert.ok(Math.abs(short.w / short.h - 1) < 0.01, 'en-boy oranı korunur');
  // RLE8: tam boy w×h indeks tamponu yok; çıktı yine seyreltilmiş
  const rleHdr = new W().u32(40).i32(8000).i32(8000).u16(1).u16(8).u32(1).u32(0).u32(0).u32(0).u32(2).u32(0).u32(0).u32(0xffffff).out();
  const rl = parseDib(Uint8Array.from([...rleHdr, 255, 1, 0, 1]));
  assert.ok(rl && rl.w * rl.h <= 1 << 16);
  // tam veri: davranış aynı (çözünürlük düşmez)
  const full = parseDib(buildDib24(300, 300, () => [1, 2, 3]));
  assert.equal(full.w, 300); assert.equal(full.h, 300);

  // EMF: 4096×4096 başlıklı, 4 bayt bitli STRETCHDIBITS × 2000
  const body = new W().pad(16).i32(0).i32(0).i32(0).i32(0).i32(4096).i32(4096)
    .u32(80).u32(40).u32(120).u32(4).u32(0).u32(0x00cc0020).i32(100).i32(100).bytes(hdr).u32(0x00ff00ff);
  const emf = rawEmf(rec(81, body), 2000);
  const [r, t] = ms(() => parseEmf(emf));
  const px = r.items.reduce((n, it) => n + it.img.w * it.img.h, 0);
  assert.ok(px <= DEFAULT_LIMITS.maxImagePixels, `toplam piksel ${px}`);
  assert.ok(r.truncated, 'bütçe dolunca kesildi');
  assert.ok(t < 3000, `süre ${t.toFixed(0)} ms`);

  // WMF STRETCHDIB: dev başlık, bitsiz → resim yok
  const wmf = parseWmf(buildWmf([[0x020c, [100, 100]], [0x0f43, Uint8Array.from([...new W().u32(0x00cc0020).u16(0).i16(4096).i16(4096).i16(0).i16(0).i16(100).i16(100).i16(0).i16(0).out(), ...hdr])]]));
  assert.ok(!wmf || !wmf.items.some((it) => it.k === 'img'));
});

test('WMF: nesne tablosu en küçük boş yuvayı verir; dolu tabloda çok sayıda CREATE kaydı karesel yavaşlamaz', () => {
  const pen = (r, g, b) => [0x02fa, [0, 1, 0, ...colorRef(r, g, b)]];
  const recs = [[0x020c, [100, 100]], pen(255, 0, 0), pen(0, 255, 0), pen(0, 0, 255), [0x01f0, [1]], pen(9, 9, 9), [0x012d, [1]],
    [0x0214, [0, 0]], [0x0213, [50, 50]], [0x012d, [2]], [0x0213, [90, 10]]];
  const r = parseWmf(buildWmf(recs));
  assert.deepEqual(r.items.map((it) => it.c), ['#090909', '#0000ff'], 'silinen 1. yuvaya yeni kalem; 2. yuva mavi');
  // 200 000 CREATEBRUSHINDIRECT (tablo 65535'te dolar)
  const one = new W().u32(7).u16(0x02fc).u16(0).u32(0).u16(0).out();
  const head = buildWmf([[0x020c, [100, 100]]]);
  const n = 200000, body = new Uint8Array(head.length + one.length * n);
  body.set(head.subarray(0, head.length - 6));
  for (let i = 0; i < n; i++) body.set(one, head.length - 6 + i * one.length);
  body.set(head.subarray(head.length - 6), head.length - 6 + one.length * n);
  const [, t] = ms(() => parseWmf(body));
  assert.ok(t < 1500, `süre ${t.toFixed(0)} ms`);
});

test('WMF: META_DIBSTRETCHBLT alanları [MS-WMF] 2.3.1.3 sırasıyla (hedef x/y/genişlik/yükseklik)', () => {
  const dib = buildDib24(2, 1, () => [10, 20, 30]);
  // rop (2 sözcük), sh, sw, sy, sx, dh=100, dw=300, dy=50, dx=100, DIB
  const p = new W().u32(0x00cc0020).i16(1).i16(2).i16(0).i16(0).i16(100).i16(300).i16(50).i16(100).bytes(dib).out();
  const r = parseWmf(buildWmf([[0x020b, [0, 0]], [0x020c, [1000, 1000]], [0x0b41, p]]));
  const img = r.items.find((it) => it.k === 'img');
  assert.ok(img, 'resim');
  assert.deepEqual(img.o, [100, 50]);
  assert.deepEqual(img.u, [300, 0]);
  assert.deepEqual(img.v, [0, 100]);
});

test('CFB: aynı akışa işaret eden binlerce dizin girdisi bir kez okunur (süre/bellek sınırlı)', () => {
  const big = new Uint8Array(256 << 10); // 256 KB EMF sunumu
  const emf = buildEmf([[43, new W().i32(0).i32(0).i32(500).i32(250)]]);
  big.set(emf);
  const streams = [{ name: '\x02OlePres000', data: presStream(14, big) }];
  for (let i = 1; i < 900; i++) streams.push({ name: `\x02OlePres${String(i).padStart(3, '0')}`, data: new Uint8Array(8) });
  const cfb = buildCfb(streams);
  // dizin (ilk veri sektörü, 512'den) — 2..900. girdiler 1. girdinin akışını gösterir
  const dv = new DataView(cfb.buffer);
  const s1 = dv.getUint32(512 + 128 + 116, true), z1 = dv.getUint32(512 + 128 + 120, true);
  for (let i = 2; i <= 900; i++) { dv.setUint32(512 + i * 128 + 116, s1, true); dv.setUint32(512 + i * 128 + 120, z1, true); }
  const [pv, t] = ms(() => findPreview(cfb));
  assert.equal(pv?.kind, 'emf');
  assert.ok(t < 400, `süre ${t.toFixed(0)} ms`);
  // tercih sırası korunur: WMF'li sunum varken sonraki EMF seçilir
  const both = buildCfb([{ name: '\x02OlePres000', data: presStream(3, buildWmf([[0x020c, [10, 10]], [0x041b, [5, 5, 0, 0]]])) },
    { name: '\x02OlePres001', data: presStream(14, emf) }]);
  assert.equal(findPreview(both).kind, 'emf');
});

// ---------------------------------------------------------------- belge düzeyi

const UL = { x: 10, y: 50 }, LR = { x: 60, y: 20 };
function excelWmf() {
  return buildWmf([
    [0x020b, [0, 0]], [0x020c, [500, 1000]],
    [0x02fc, [0, ...colorRef(255, 255, 0), 0]], [0x012d, [0]],
    [0x041b, [250, 500, 0, 0]],
    [0x0214, [250, 0]], [0x0213, [250, 1000]], [0x0214, [0, 500]], [0x0213, [500, 500]],
  ], { placeable: [0, 0, 1000, 500] });
}
const oleEnt = (payload) => ({ type: 'OLE2FRAME', handle: 'C1', layer: '0', colorIndex: 256, oleVersion: 2, oleClient: 'Excel.Sheet.12', oleObjectType: 2,
  leftUpPoint: { x: UL.x, y: UL.y, z: 0 }, rightDownPoint: { x: LR.x, y: LR.y, z: 0 }, binaryData: hex(acadOle(UL, LR, payload)) });

test('TRIM/EXTEND ve BHATCH iç nokta: OLE önizleme içeriği kenar/sınır değil, yalnız çerçeve', () => {
  const doc = new CadDocument();
  doc.addEntities('dwg', [oleEnt(buildCfb([{ name: '\x02OlePres000', data: presStream(3, excelWmf()) }]))]);
  const id = [...doc.items.keys()][0];
  assert.ok(doc.items.get(id).prims.some((p) => p.t === 'fill' && p.tc === '#ffff00'), 'önizleme çizildi');
  const edges = collectEdges(doc, { ids: [id] });
  assert.equal(edges.length, 4, 'yalnız çerçevenin 4 kenarı');
  const ring = findBoundary(doc, 20, 40, [0, 0, 70, 60]);
  assert.ok(ring, 'sınır bulundu');
  let a = 0; for (let i = 0; i < ring.length; i += 2) { const j = (i + 2) % ring.length; a += ring[i] * ring[j + 1] - ring[j] * ring[i + 1]; }
  assert.ok(Math.abs(Math.abs(a / 2) - 1500) < 1e-6, `çerçeve alanı (hücre değil): ${a / 2}`);
  // yer tutucu (önizlemesiz) eskisi gibi: çerçeve + iki köşegen
  const doc2 = new CadDocument();
  doc2.addEntities('dwg', [oleEnt(new Uint8Array(600).fill(0x41))]);
  assert.equal(collectEdges(doc2, { ids: [[...doc2.items.keys()][0]] }).length, 6);
});

test('PDF siyah-beyaz: BMP önizleme DeviceGray, JPEG önizleme desatüre örtülü; renkli çıktı DeviceRGB', async () => {
  const src = 'data:image/bmp;base64,' + Buffer.from(Uint8Array.from([0x42, 0x4d, ...new Uint8Array(12), ...buildDib24(2, 1, (x) => (x ? [255, 0, 0] : [0, 0, 255]))])).toString('base64');
  const g = pdfImageOf(src, 'Im0', { mono: true });
  assert.ok(g.gray); assert.equal(g.data.length, 2);
  assert.deepEqual([...g.data], [29, 76], 'parlaklık (mavi, kırmızı)');
  assert.ok(!pdfImageOf(src, 'Im0').gray);
  const dib = buildDib24(2, 2, () => [255, 0, 0]);
  const doc = new CadDocument();
  doc.addEntities('dwg', [oleEnt(buildCfb([{ name: '\x02OlePres000', data: presStream(8, dib) }]))]);
  const opts = { window: [0, 0, 70, 60], paper: 'A4', landscape: true, scaleN: null, margin: 10, lineMm: 0.2, useLw: false, title: null };
  const col = Buffer.from((await plotPdf(doc, { ...opts, mono: false })).bytes).toString('latin1');
  const mono = Buffer.from((await plotPdf(doc, { ...opts, mono: true })).bytes).toString('latin1');
  assert.ok(/\/Subtype \/Image \/Width 2 \/Height 2 \/ColorSpace \/DeviceRGB/.test(col));
  assert.ok(/\/Subtype \/Image \/Width 2 \/Height 2 \/ColorSpace \/DeviceGray/.test(mono));
  // JPEG: 3 bileşenli SOF0 olan küçük JPEG başlığı (piksel verisi PDF okuyucusunda çözülür; burada yalnız yapı denetlenir)
  const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 4, 0, 4, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 0xff, 0xd9]);
  const doc2 = new CadDocument();
  doc2.addEntities('dwg', [oleEnt(buildCfb([{ name: 'CONTENTS', data: jpg }]))]);
  const monoJ = Buffer.from((await plotPdf(doc2, { ...opts, mono: true })).bytes).toString('latin1');
  assert.ok(monoJ.includes('/DCTDecode'), 'JPEG olduğu gibi');
  assert.ok(monoJ.includes('/ExtGState << /GSmono << /BM /Saturation >> >>'), 'Saturation grafik durumu');
  const colJ = Buffer.from((await plotPdf(doc2, { ...opts, mono: false })).bytes).toString('latin1');
  assert.ok(!colJ.includes('/GSmono'));
});
