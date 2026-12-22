// Ü2.2 OLE önizleme (docs/arastirma/2026-12-21-urunlesme-plani.md §4.1 madde 2): OLE2FRAME içindeki CFB'den sunum akışı
// (EMF / WMF / DIB) okunur ve çerçevenin içine çizilir. Örneklerin tamamı tests/ole-fixtures.js ile burada üretilir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCfb, findCfb, CfbError } from '../src/ole/cfb.js';
import { parseDib, rgbToBmp } from '../src/ole/dib.js';
import { parseWmf } from '../src/ole/wmf.js';
import { parseEmf } from '../src/ole/emf.js';
import { findPreview, parsePresStream, olePreview, hexDecode, sniff, jpegInfo } from '../src/ole/preview.js';
import { pdfImageOf, grayOf } from '../src/ole/pdfimage.js';
import { tess, I, translate } from '../src/geometry.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { rawOleHex, oleInfo } from '../src/ole.js';
import { plotPdf } from '../src/pdf.js';
import { W, buildCfb, presStream, buildWmf, colorRef, strWords, buildEmf, buildDib24, buildDib8, acadOle, hex } from './ole-fixtures.js';

const prims = (e, m = I) => { const out = []; tess(e, { m, layer: null, color: null, blocks: new Map(), depth: 0 }, out); return out; };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------------------------------------------------------------- örnek önizlemeler

/** Excel tablosunu andıran WMF: 2×2 hücre, ızgara çizgileri, opak zeminli başlık, dx dizili yazılar */
function excelWmf() {
  const recs = [
    [0x020b, [0, 0]], // SETWINDOWORG y, x
    [0x020c, [500, 1000]], // SETWINDOWEXT h, w
    [0x02fa, [0, 1, 0, ...colorRef(0, 0, 0)]], // pen 0: siyah, 1
    [0x02fc, [0, ...colorRef(255, 255, 0), 0]], // brush 1: sarı
    [0x02fb, Uint8Array.from([...new W().i16(-100).i16(0).i16(0).i16(0).i16(400).u8(0).u8(0).u8(0).u8(162).u8(0).u8(0).u8(0).u8(0).bytes([...'Arial'].map((c) => c.charCodeAt(0))).pad(27).out()])], // font 2
    [0x012d, [0]], [0x012d, [1]], [0x012d, [2]],
    [0x041b, [250, 500, 0, 0]], // RECTANGLE b, r, t, l (sarı başlık hücresi)
    [0x0214, [250, 0]], [0x0213, [250, 1000]], // yatay ızgara (y=250)
    [0x0214, [0, 500]], [0x0213, [500, 500]], // dikey ızgara (x=500)
    [0x0209, colorRef(255, 0, 0)], // yazı rengi kırmızı
    [0x012e, [24]], // TA_BASELINE | TA_LEFT
    [0x0201, colorRef(0, 128, 255)], // arka plan rengi
    // EXTTEXTOUT y, x, len, opts=ETO_OPAQUE, rect(l,t,r,b), "Güç", dx
    [0x0a32, Uint8Array.from([...new W().i16(200).i16(20).i16(3).u16(2).i16(500).i16(0).i16(1000).i16(250).bytes([0x47, 0xfc, 0xe7]).pad(1).i16(60).i16(60).i16(60).out()])],
    [0x0521, [4, ...strWords('D1-A'), 400, 20]], // TEXTOUT len, str, y, x
    [0x0325, [3, 0, 0, 1000, 0, 1000, 500]], // POLYLINE
  ];
  return buildWmf(recs, { placeable: [0, 0, 1000, 500] });
}

/** EMF: ANISOTROPIC eşleme, kalem/fırça/yazı tipi, dikdörtgen, 16 bit çoklu çizgi, ExtTextOutW, Bezier yolu, StretchDIBits */
function excelEmf() {
  const dib = buildDib24(2, 2, (x, y) => (x === y ? [255, 0, 0] : [0, 0, 255]));
  const bmiLen = 40, bitsLen = dib.length - 40;
  const text = 'Toplam';
  const exttext = new W().i32(0).i32(0).i32(0).i32(0).u32(1).f32(1).f32(1) // bounds, graphicsMode, scales
    .i32(100).i32(300).u32(text.length).u32(8 + 28 + 40 + text.length * 4 /* offString (kayıt başından) */).u32(0).i32(0).i32(0).i32(0).i32(0).u32(8 + 28 + 40 /* offDx */);
  for (let i = 0; i < text.length; i++) exttext.i32(50);
  for (const ch of text) exttext.u16(ch.charCodeAt(0));
  const font = new W().u32(3).i32(-80).i32(0).i32(0).i32(0).i32(700).u8(1).u8(0).u8(0).u8(0).u8(0).u8(0).u8(0).u8(0);
  for (const ch of 'Calibri') font.u16(ch.charCodeAt(0));
  font.pad(64 - 14);
  const stretch = new W().i32(0).i32(0).i32(0).i32(0).i32(800).i32(50).i32(0).i32(0).i32(2).i32(2)
    .u32(8 + 72).u32(bmiLen).u32(8 + 72 + bmiLen).u32(bitsLen).u32(0).u32(0x00cc0020).i32(100).i32(100).bytes(dib);
  return buildEmf([
    [17, new W().u32(8)], // MM_ANISOTROPIC
    [9, new W().i32(1000).i32(500)], [10, new W().i32(0).i32(0)], // pencere
    [11, new W().i32(400).i32(200)], [12, new W().i32(0).i32(0)], // görüntü alanı (aygıt 400×200 px = çerçeve 100×50 mm, 4 px/mm)
    [38, new W().u32(1).u32(0).i32(10).i32(0).u32(0x00ff0000)], // pen 1: mavi, 10 birim
    [39, new W().u32(2).u32(0).u32(0x0000ff00).u32(0)], // brush 2: yeşil
    [82, font],
    [37, new W().u32(1)], [37, new W().u32(2)], [37, new W().u32(3)],
    [43, new W().i32(0).i32(0).i32(500).i32(250)], // RECTANGLE
    [87, new W().i32(0).i32(0).i32(0).i32(0).u32(2).i16(0).i16(250).i16(1000).i16(250)], // POLYLINE16
    [24, new W().u32(0x000000ff)], [22, new W().u32(24)],
    [84, exttext],
    [37, new W().u32(0x80000005)], // NULL_BRUSH
    [59, new W()], [27, new W().i32(600).i32(400)], [88, new W().i32(0).i32(0).i32(0).i32(0).u32(3).i16(700).i16(300).i16(800).i16(500).i16(900).i16(400)], [61, new W()], [60, new W()], [64, new W()],
    [81, stretch],
  ]);
}

// ---------------------------------------------------------------- CFB

test('CFB: mini akış ve normal akış okunur, depolama ağacı gezilir', () => {
  const small = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) & 255);
  const large = Uint8Array.from({ length: 9000 }, (_, i) => (i * 13 + 5) & 255);
  const inner = Uint8Array.from([1, 2, 3, 4, 5]);
  const f = buildCfb([{ name: 'Küçük', data: small }, { name: 'Büyük', data: large }, { name: 'İç', data: inner, parent: 'Alt' }, { name: 'Boş', data: new Uint8Array(0) }], { storages: [{ name: 'Alt' }] });
  const c = readCfb(f);
  assert.deepEqual(c.children(c.root).map((e) => e.name).sort(), ['Alt', 'Boş', 'Büyük', 'Küçük'].sort());
  assert.deepEqual([...c.read(c.find('Küçük'))], [...small]);
  assert.deepEqual([...c.read(c.find('Büyük'))], [...large]);
  assert.equal(c.read(c.find('Boş')).length, 0);
  assert.deepEqual([...c.read(c.find('İç', c.find('Alt')))], [...inner]);
  // önekli veri içinde imza bulunur
  const pre = new Uint8Array(150 + f.length); pre.set(f, 150);
  assert.equal(findCfb(pre), 150);
});

test('CFB: bozuk dosya güvenli biçimde reddedilir (döngü, kesik veri, yanlış imza, aşırı boy)', () => {
  const f = buildCfb([{ name: 'A', data: new Uint8Array(5000).fill(9) }]);
  assert.throws(() => readCfb(f.slice(0, 400)), CfbError);
  const bad = f.slice(); bad[0] = 0;
  assert.throws(() => readCfb(bad), CfbError);
  // FAT'te döngü: akışın ikinci sektörü birinciye geri dönsün
  const c = readCfb(f);
  const e = c.find('A');
  const fatSect = new DataView(f.buffer).getUint32(76, true);
  const loop = f.slice();
  new DataView(loop.buffer).setUint32(512 + fatSect * 512 + (e.start + 1) * 4, e.start, true);
  assert.throws(() => readCfb(loop).read(readCfb(loop).find('A')), CfbError);
  // dizinde dev boy: okunmaz
  assert.throws(() => readCfb(f, { maxStream: 1000 }).read(c.find('A')), CfbError);
  // dizin zincirinde döngü
  const dloop = f.slice(); const dv = new DataView(dloop.buffer);
  const dir = dv.getUint32(48, true);
  dv.setUint32(512 + fatSect * 512 + dir * 4, dir, true);
  assert.throws(() => readCfb(dloop), CfbError);
});

// ---------------------------------------------------------------- DIB

test('DIB: 24/8/1/32 bit ve RLE8 çözülür; BMP gidiş-dönüşü; bozuk başlık null', () => {
  const d24 = parseDib(buildDib24(3, 2, (x, y) => [x * 10, y * 20, 7]));
  assert.equal(d24.w, 3); assert.equal(d24.h, 2);
  assert.deepEqual([...d24.rgb.subarray(0, 6)], [0, 0, 7, 10, 0, 7]); // üst satır y = 0
  assert.deepEqual([...d24.rgb.subarray(9, 12)], [0, 20, 7]);
  const d8 = parseDib(buildDib8(2, 2, [[255, 0, 0], [0, 255, 0]], (x, y) => (x + y) & 1));
  assert.deepEqual([...d8.rgb], [255, 0, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0]);
  // 1 bit: 8×1, desen 10100000
  const d1 = parseDib(new W().u32(40).i32(8).i32(1).u16(1).u16(1).u32(0).u32(4).i32(0).i32(0).u32(0).u32(0).u32(0).u32(0x00ffffff).u8(0xa0).pad(3).out());
  assert.deepEqual([...d1.rgb.subarray(0, 9)], [255, 255, 255, 0, 0, 0, 255, 255, 255]);
  // 32 bit BITFIELDS
  const d32 = parseDib(new W().u32(40).i32(1).i32(1).u16(1).u16(32).u32(3).u32(4).i32(0).i32(0).u32(0).u32(0).u32(0x00ff0000).u32(0x0000ff00).u32(0x000000ff).u32(0x00112233).out());
  assert.deepEqual([...d32.rgb], [0x11, 0x22, 0x33]);
  // RLE8: 4×1, "3 × renk1, 1 × renk0", satır sonu, dosya sonu
  const rle = parseDib(new W().u32(40).i32(4).i32(1).u16(1).u16(8).u32(1).u32(0).i32(0).i32(0).u32(2).u32(0).u32(0).u32(0x00ff0000).u8(3).u8(1).u8(1).u8(0).u8(0).u8(0).u8(0).u8(1).out());
  assert.deepEqual([...rle.rgb], [255, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0, 0]);
  const back = parseDib(rgbToBmp(d24).subarray(14));
  assert.deepEqual([...back.rgb], [...d24.rgb]);
  assert.equal(parseDib(new Uint8Array([40, 0, 0, 0, 1])), null);
  assert.equal(parseDib(new W().u32(40).i32(1 << 20).i32(1 << 20).u16(1).u16(24).u32(0).pad(20).out()), null, 'aşırı boy');
  // çok büyük resim seyreltilir (maxPixels)
  const big = parseDib(buildDib24(64, 64, () => [1, 2, 3]), { maxPixels: 256 });
  assert.ok(big.w * big.h <= 256 && big.w >= 16);
});

// ---------------------------------------------------------------- WMF

test('WMF: pencere, kalem/fırça, dikdörtgen, çizgiler, opak zeminli ExtTextOut (dx), TextOut, Polyline', () => {
  const d = parseWmf(excelWmf());
  assert.ok(d);
  assert.deepEqual(d.frame, [0, 0, 1000, 500]);
  const fills = d.items.filter((i) => i.k === 'fill');
  assert.equal(fills[0].c, '#ffff00'); // sarı hücre
  assert.deepEqual(fills[0].rings[0], [0, 0, 500, 0, 500, 250, 0, 250]);
  assert.equal(fills[1].c, '#0080ff', 'ETO_OPAQUE zemini arka plan renginde');
  const texts = d.items.filter((i) => i.k === 'text');
  assert.deepEqual(texts.map((t) => t.s), ['Güç', 'D1-A'], 'cp1254 (charset 162) çözülür');
  assert.equal(texts[0].c, '#ff0000');
  assert.equal(texts[0].adv, 180);
  assert.equal(texts[0].vOff, 0, 'TA_BASELINE');
  assert.equal(texts[0].ff, 'Arial');
  assert.ok(near(texts[0].em, 100));
  const lines = d.items.filter((i) => i.k === 'pl');
  assert.ok(lines.some((l) => l.pts.join() === '0,250,1000,250'));
  assert.ok(lines.some((l) => l.pts.length === 6 && !l.closed));
  // bozuk: kayıt boyu dosyayı aşıyor → o noktada durur, öncekiler kalır
  const w = excelWmf(); const cut = w.slice(0, w.length - 30);
  const d2 = parseWmf(cut);
  assert.ok(d2 && d2.items.length > 0 && d2.items.length < d.items.length);
  assert.equal(parseWmf(new Uint8Array(10)), null);
});

test('WMF: öğe/kayıt sınırı (çok büyük metadosya kesilir, sonsuz döngü yok)', () => {
  const recs = [[0x020c, [100, 100]]];
  for (let i = 0; i < 3000; i++) recs.push([0x0213, [i % 100, (i * 7) % 100]]);
  const d = parseWmf(buildWmf(recs), { maxItems: 500 });
  assert.equal(d.items.length, 500);
  assert.equal(d.truncated, true);
});

// ---------------------------------------------------------------- EMF

test('EMF: eşleme kipi, dikdörtgen, çoklu çizgi, yazı, Bezier yolu ve StretchDIBits çerçeveye göre doğru', () => {
  const d = parseEmf(excelEmf());
  assert.ok(d);
  assert.deepEqual(d.frame.map((v) => Math.round(v)), [0, 0, 400, 200]);
  const fill = d.items.find((i) => i.k === 'fill');
  assert.equal(fill.c, '#00ff00');
  assert.deepEqual(fill.rings[0].map((v) => Math.round(v)), [0, 0, 200, 0, 200, 100, 0, 100]);
  const rectLine = d.items.find((i) => i.k === 'pl' && i.closed);
  assert.equal(rectLine.c, '#0000ff');
  assert.ok(near(rectLine.w, 4), 'kalem kalınlığı aygıt birimine ölçeklenir');
  const t = d.items.find((i) => i.k === 'text');
  assert.equal(t.s, 'Toplam'); assert.equal(t.c, '#ff0000'); assert.equal(t.ff, 'Calibri'); assert.equal(t.it, true);
  assert.ok(near(t.x, 40) && near(t.y, 120));
  assert.ok(near(t.em, 32), 'yazı yüksekliği 80 birim → 32 px');
  assert.ok(near(t.adv, 120));
  const curve = d.items.find((i) => i.k === 'pl' && i.pts.length > 20);
  assert.ok(curve, 'Bezier düzleştirildi');
  assert.ok(near(curve.pts[0], 240) && near(curve.pts[1], 160));
  assert.ok(near(curve.pts.at(-2), 360) && near(curve.pts.at(-1), 160));
  const img = d.items.find((i) => i.k === 'img');
  assert.ok(img);
  assert.deepEqual([img.o, img.u, img.v].map((p) => p.map((v) => Math.round(v))), [[320, 20], [40, 0], [0, 40]]);
  assert.deepEqual([...img.img.rgb], [255, 0, 0, 0, 0, 255, 0, 0, 255, 255, 0, 0]);
  assert.equal(parseEmf(excelEmf().slice(0, 80)), null);
});

// ---------------------------------------------------------------- sunum akışı ve arama

test('Sunum akışı: biçim başlığı okunur; CFB içinde EMF > WMF > DIB tercih edilir; Ole10Native ve ham veri yedekleri', () => {
  const wmf = excelWmf(), emf = excelEmf();
  const ps = parsePresStream(presStream(3, wmf));
  assert.equal(ps.format, 3); assert.equal(ps.width, 10000); assert.equal(ps.data.length, wmf.length);
  const cfb = buildCfb([{ name: '\x01CompObj', data: new Uint8Array(40) }, { name: '\x02OlePres000', data: presStream(3, wmf) }, { name: '\x02OlePres001', data: presStream(14, emf) },
    { name: 'Workbook', data: new Uint8Array(5000).fill(1) }]);
  assert.equal(findPreview(cfb).kind, 'emf');
  assert.equal(findPreview(cfb).from, 'OlePres001');
  // METAFILEPICT16 önekli WMF
  const pref = new Uint8Array(8 + wmf.length); pref.set(wmf, 8); new DataView(pref.buffer).setUint16(0, 8, true);
  const p2 = findPreview(buildCfb([{ name: '\x02OlePres000', data: presStream(3, pref.subarray(0)) }]));
  assert.equal(p2.kind, 'wmf');
  // DIB sunumu
  assert.equal(findPreview(buildCfb([{ name: '\x02OlePres000', data: presStream(8, buildDib24(4, 4, () => [9, 9, 9])) }])).kind, 'dib');
  // Ole10Native içinde paketlenmiş BMP
  const bmp = rgbToBmp({ w: 2, h: 1, rgb: Uint8Array.from([1, 2, 3, 4, 5, 6]) });
  const native = new W().u32(bmp.length + 20).u16(2).bytes([...'a.bmp'].map((c) => c.charCodeAt(0))).u8(0).pad(13).bytes(bmp).out();
  const p3 = findPreview(buildCfb([{ name: '\x01Ole10Native', data: native }]));
  assert.equal(p3.kind, 'bmp'); assert.equal(p3.from, 'Ole10Native');
  // CFB yok: ham EMF
  const raw = new Uint8Array(200 + emf.length); raw.set(emf, 200);
  assert.equal(findPreview(raw).kind, 'emf');
  assert.equal(findPreview(new Uint8Array(500)), null);
  assert.equal(sniff(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'jpeg');
});

test('Bozuk/rastgele veri: atma yok, null ya da sınırlı çıktı; süre sınırlı', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed & 255; };
  const t0 = Date.now();
  const cfb = buildCfb([{ name: '\x02OlePres000', data: presStream(14, excelEmf()) }]);
  for (let k = 0; k < 150; k++) {
    const u = cfb.slice();
    for (let j = 0; j < 40; j++) u[(rnd() << 8 | rnd()) % u.length] = rnd();
    assert.doesNotThrow(() => findPreview(u));
    const r = Uint8Array.from({ length: 2000 }, rnd);
    assert.doesNotThrow(() => { parseWmf(r); parseEmf(r); parseDib(r); findPreview(r); });
    const e = excelEmf(); for (let j = 0; j < 20; j++) e[88 + ((rnd() << 8 | rnd()) % (e.length - 88))] = rnd();
    assert.doesNotThrow(() => parseEmf(e));
    const w = excelWmf(); for (let j = 0; j < 20; j++) w[40 + ((rnd() << 8 | rnd()) % (w.length - 40))] = rnd();
    assert.doesNotThrow(() => parseWmf(w));
  }
  assert.ok(Date.now() - t0 < 15000, 'bulanık deneme makul sürede biter');
  assert.equal(olePreview('ZZ'.repeat(100)), null);
  assert.equal(hexDecode('0G'), null);
});

// ---------------------------------------------------------------- tesselasyon (ekran) ve gidiş-dönüş

const UL = { x: 10, y: 50 }, LR = { x: 60, y: 20 };
const oleEnt = (payload, over = {}) => ({ type: 'OLE2FRAME', handle: 'C1', layer: '0', colorIndex: 256, oleVersion: 2, oleClient: 'Excel.Sheet.12', oleObjectType: 2,
  leftUpPoint: { x: UL.x, y: UL.y, z: 0 }, rightDownPoint: { x: LR.x, y: LR.y, z: 0 }, binaryData: hex(acadOle(UL, LR, payload)), ...over });
const excelCfb = () => buildCfb([{ name: '\x02OlePres000', data: presStream(3, excelWmf()) }, { name: 'Workbook', data: new Uint8Array(4500).fill(3) }]);

test('OLE2FRAME: önizleme çerçevenin içine çizilir (gerçek renk, sürekli çizgi, ph); çerçeve oleFrame', () => {
  const ps = prims(oleEnt(excelCfb()));
  assert.ok(ps.length > 5);
  assert.ok(ps.every((p) => p.ph), 'tüm ilkeller DXF\'e yazılmaz (ph)');
  const frame = ps.filter((p) => p.oleFrame);
  assert.equal(frame.length, 1);
  assert.deepEqual(frame[0].pts, [10, 50, 60, 50, 60, 20, 10, 20]);
  const fill = ps.find((p) => p.t === 'fill' && p.tc === '#ffff00');
  assert.ok(fill, 'sarı hücre');
  assert.ok(ps.find((p) => p.oleBg && p.t === 'fill' && p.tc === '#ffffff'), 'beyaz zemin');
  assert.deepEqual(fill.rings[0].map((v) => +v.toFixed(6)), [10, 50, 35, 50, 35, 35, 10, 35], 'WMF (0..1000, 0..500) → çerçeve (10..60, 50..20)');
  const texts = ps.filter((p) => p.t === 'text');
  assert.deepEqual(texts.map((p) => p.str), ['Güç', 'D1-A']);
  const g = texts[0];
  assert.equal(g.tc, '#ff0000'); assert.equal(g.va, 'alphabetic'); assert.equal(g.ff, 'Arial');
  assert.ok(near(g.x, 11) && near(g.y, 38), 'taban çizgisi noktası');
  assert.ok(near(g.h, 0.716 * 6), 'yazı yüksekliği (em 100 birim; dikey ölçek 30/500)');
  assert.ok(near(g.rot, 0));
  assert.ok(g.wf >= 0.3 && g.wf <= 3);
  const pl = ps.find((p) => p.t === 'pl' && !p.oleFrame);
  assert.equal(pl.lt, 'CONTINUOUS');
  assert.ok(!ps.some((p) => p.t === 'text' && /OLE nesnesi/.test(p.str)), 'yer tutucu etiketi yok');
  // taşınan nesne (_xf / ekleme dönüşümü): ilkeller birlikte taşınır
  const moved = prims(oleEnt(excelCfb()), translate(100, 0));
  assert.deepEqual(moved.find((p) => p.oleFrame).pts, [110, 50, 160, 50, 160, 20, 110, 20]);
});

test('OLE2FRAME: önizleme çözülemezse Ü2.1 yer tutucusu kalır; EMF ve DIB önizlemeleri; resim ilkeli', () => {
  const ph = prims(oleEnt(new Uint8Array(600).fill(0x41)));
  assert.ok(ph.some((p) => p.t === 'text' && /OLE nesnesi/.test(p.str)));
  const emfPs = prims(oleEnt(buildCfb([{ name: '\x02OlePres000', data: presStream(14, excelEmf()) }])));
  assert.ok(emfPs.some((p) => p.t === 'text' && p.str === 'Toplam'));
  const img = emfPs.find((p) => p.t === 'img');
  assert.ok(img && img.ole && img.src.startsWith('data:image/bmp;base64,'));
  assert.equal(img.W, 2); assert.equal(img.H, 2);
  // EMF görüntüsü: aygıt (320,20) sol üst, 40×40 px; çerçeve 400×200 px → 50×30 birim (x 1/8, y 0,15)
  // alt sol köşe: x 10 + 320/8 = 50, y 50 − 60 × 0,15 = 41; piksel başına u 2,5, v 3
  assert.ok(near(img.o[0], 50) && near(img.o[1], 41));
  assert.ok(near(img.u[0], 2.5) && near(img.v[1], 3));
  const dibPs = prims(oleEnt(buildCfb([{ name: '\x02OlePres000', data: presStream(8, buildDib24(4, 2, () => [200, 100, 50])) }])));
  const di = dibPs.find((p) => p.t === 'img');
  assert.ok(near(di.o[0], 10) && near(di.o[1], 20) && near(di.u[0], 12.5) && near(di.v[1], 15), 'DIB çerçeveyi kaplar');
  const pim = pdfImageOf(di.src, 'Im0');
  assert.equal(pim.w, 4); assert.equal(pim.h, 2);
  assert.deepEqual([...pim.data.subarray(0, 3)], [200, 100, 50]);
  assert.equal(pdfImageOf('data:image/png;base64,AAAA', 'Im1'), null);
  assert.equal(grayOf('#ffffff'), '#ffffff'); assert.equal(grayOf('#000000'), '#000000');
});

test('Gidiş-dönüş: önizleme çizilse de OLE baytları aynen yazılır; R12 çıktısına önizleme geometrisi girmez', () => {
  const e = oleEnt(excelCfb());
  const original = e.binaryData;
  const doc = new CadDocument();
  doc.addEntities('dwg', [e]);
  const it = [...doc.items.values()][0];
  assert.ok(it.prims.some((p) => p.t === 'text' && p.str === 'Güç'), 'belge ilkelleri önizlemeyi içerir');
  const out = writeDxf2004(doc);
  const L = out.split(/\r?\n/); const P = []; for (let i = 0; i + 1 < L.length; i += 2) P.push([parseInt(L[i], 10), L[i + 1]]);
  const s = P.findIndex((t) => t[0] === 0 && t[1] === 'OLE2FRAME');
  let j = s + 1; while (P[j][0] !== 0) j++;
  assert.equal(rawOleHex(P.slice(s, j)), original, 'OLE verisi bayt bayt korunur');
  assert.equal(it.e.binaryData, original, 'varlık verisi değişmedi');
  const r12 = writeDxf(doc);
  assert.ok(!r12.includes('D1-A'), 'önizleme yazısı R12\'ye yazılmaz');
  assert.ok(oleInfo(e).hex === original);
});

test('PDF: önizleme yazı/dolgu olarak çizilir, resim XObject eklenir, çerçeve çizdirilmez, siyah-beyazda gri', async () => {
  const doc = new CadDocument();
  doc.addEntities('dwg', [oleEnt(buildCfb([{ name: '\x02OlePres000', data: presStream(14, excelEmf()) }]))]);
  const { bytes } = await plotPdf(doc, { window: [0, 0, 70, 60], paper: 'A4', landscape: true, scaleN: null, margin: 10, mono: false, lineMm: 0.2, useLw: false, title: null });
  const txt = Buffer.from(bytes).toString('latin1');
  assert.ok(txt.includes('/Subtype /Image /Width 2 /Height 2'), 'görüntü XObject');
  assert.ok(/\/XObject << \/Im0 \d+ 0 R >>/.test(txt));
  const { bytes: mono } = await plotPdf(doc, { window: [0, 0, 70, 60], paper: 'A4', landscape: true, scaleN: null, margin: 10, mono: true, lineMm: 0.2, useLw: false, title: null });
  assert.ok(mono.length > 500);
  assert.ok(jpegInfo(Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 10, 0, 20, 3])).w === 20);
});
