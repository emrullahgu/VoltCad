// Ü4.6 PUBLISH: TrueType okuma/alt küme (src/ttf.js), PDF katmanları / saydamlık / görüntü / gömülü font / üst bilgi
// (src/pdf.js) ve yayın listesi mantığı (src/plot/publish.js). Fixture'lar testin kendisinde üretilir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { CadDocument } from '../src/document.js';
import { plotPdf, plotPdfMulti, buildPdf, needsUnicodeFont, primAlpha, pdfImageRecord, pdfDate } from '../src/pdf.js';
import { parseTTF, EmbeddedFont, writeSfnt } from '../src/ttf.js';
import {
  sheetsForDoc, moveSheet, pageSpec, publishJob, toDsd, parseDsd, normalizeSetup, normalizeOptions, serializeList, restoreList,
  decodePng, jpegSize, imageFromDataUrl, paperFor,
} from '../src/plot/publish.js';
import { registry, registerPdfImageResolver, registerPdfPrimEmitter } from '../src/ext-api.js';
import { makeTestFont } from './_ttf-fixture.js';

const latin = (u8) => Buffer.from(u8).toString('latin1');
/** PDF içindeki bütün akışların açılmış (inflate) içerikleri */
function streams(bytes) {
  const s = latin(bytes), out = [];
  const re = />>\nstream\n/g;
  let m;
  while ((m = re.exec(s))) {
    const a = m.index + m[0].length, b = s.indexOf('\nendstream', a);
    const head = s.slice(Math.max(0, s.lastIndexOf('obj', m.index)), m.index);
    const raw = Buffer.from(s.slice(a, b), 'latin1');
    out.push({ head, data: /FlateDecode/.test(head) ? zlib.inflateSync(raw) : raw });
    re.lastIndex = b;
  }
  return out;
}
const pageText = (bytes) => streams(bytes).filter((x) => !/Length1|XObject|CMap/.test(x.head)).map((x) => x.data.toString('latin1')).filter((t) => /\bBT\b|\bre\b| S\b/.test(t)).join('\n');

function sampleDoc() {
  const doc = new CadDocument();
  doc.name = 'Pano.dxf';
  doc.addLayer('DUVAR', '#ff0000');
  doc.addLayer('YAZI', '#00ff00', { transparency: 50 });
  doc.addLayer('YARDIM', '#0000ff', { plot: false });
  doc.addEntities('örnek', [
    { type: 'LINE', layer: 'DUVAR', startPoint: { x: 0, y: 0 }, endPoint: { x: 1000, y: 0 } },
    { type: 'LINE', layer: 'DUVAR', startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 700 }, transparency: 0x02000000 | 64 },
    { type: 'TEXT', layer: 'YAZI', text: 'Şalter İç Ж中', startPoint: { x: 100, y: 100 }, endPoint: { x: 0, y: 0 }, textHeight: 50, rotation: 0 },
    { type: 'LINE', layer: 'YARDIM', startPoint: { x: 0, y: 0 }, endPoint: { x: 500, y: 500 } },
    { type: 'LINE', layer: 'DEFPOINTS', startPoint: { x: 10, y: 10 }, endPoint: { x: 600, y: 20 } },
  ]);
  doc.layouts.push({ name: 'E-01', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [{ type: 'TEXT', layer: 'YAZI', text: 'Pafta E-01', startPoint: { x: 10, y: 10 }, endPoint: { x: 0, y: 0 }, textHeight: 3, rotation: 0 }],
    viewports: [{ viewportCenter: { x: 200, y: 150 }, width: 300, height: 200, displayCenter: { x: 500, y: 350 }, viewHeight: 1000, layer: '0' }] });
  doc.layouts.push({ name: 'E-02', tab: 2, min: { x: 0, y: 0 }, max: { x: 297, y: 210 }, entities: [{ type: 'LINE', layer: 'DUVAR', startPoint: { x: 10, y: 10 }, endPoint: { x: 200, y: 10 } }], viewports: [] });
  return doc;
}

// ---------------------------------------------------------------- TrueType

test('TTF: tablo okuma, cmap (BMP + CJK), genişlik, ad, OS/2 (cap height, fsType)', () => {
  const f = parseTTF(makeTestFont());
  assert.equal(f.unitsPerEm, 1000);
  assert.equal(f.numGlyphs, 10);
  assert.equal(f.psName, 'VoltTest-Regular');
  assert.equal(f.family, 'VoltTest');
  assert.equal(f.capHeight, 700);
  assert.deepEqual([f.gid('A'), f.gid('Ж'), f.gid('ş'), f.gid('İ'), f.gid('中'), f.gid('Ä'), f.gid('Z')], [2, 3, 4, 5, 6, 8, 0]);
  assert.equal(f.width('AЖ'), 1400);
  assert.equal(f.covers('A Ж'), true);
  assert.equal(f.covers('AZ'), false);
  assert.equal(f.embeddable, true);
  assert.equal(parseTTF(makeTestFont({ fsType: 0x0002 })).embeddable, false); // restricted license
  assert.equal(parseTTF(makeTestFont({ fsType: 0x0004 })).embeddable, true); // preview & print
  assert.equal(parseTTF(makeTestFont({ fsType: 0x0200 })).embeddable, false); // bitmap only
  assert.throws(() => parseTTF(new Uint8Array([0x4f, 0x54, 0x54, 0x4f, 0, 0, 0, 0, 0, 0, 0, 0])), /CFF/);
  assert.throws(() => parseTTF(new Uint8Array(4)), /geçersiz/);
});

test('TTF: alt küme glif numaralarını korur, bileşik glifin parçasını ekler, kullanılmayanları boşaltır; .ttc yüzü', () => {
  const raw = makeTestFont();
  const f = parseTTF(raw);
  assert.deepEqual([...f.closure(new Set([8]))].sort((a, b) => a - b), [0, 2, 7, 8]); // Ä = A + nokta
  const sub = f.subset(new Set([8]));
  const g = parseTTF(sub);
  assert.equal(g.numGlyphs, 10);
  assert.equal(g.locFormat, 1);
  const len = (font, gid) => { const [a, z] = font._glyphRange(gid); return z - a; };
  assert.ok(len(g, 8) > 0 && len(g, 2) > 0 && len(g, 7) > 0 && len(g, 0) > 0);
  assert.equal(len(g, 3), 0); // Ж kullanılmadı → boş
  assert.equal(len(g, 6), 0);
  // head.checkSumAdjustment: bütün dosyanın sağlaması 0xB1B0AFBA
  let s = 0; const v = new DataView(sub.buffer, sub.byteOffset, sub.byteLength);
  for (let i = 0; i < sub.length; i += 4) s = (s + v.getUint32(i)) >>> 0;
  assert.equal(s, 0xb1b0afba);
  // no-subsetting fsType: bütün glifler kalır
  const ns = parseTTF(parseTTF(makeTestFont({ fsType: 0x0100 })).subset(new Set([2])));
  assert.ok(len(ns, 3) > 0 && len(ns, 6) > 0);
  // TrueType koleksiyonu (.ttc): başlık + iki yüz
  const ttc = new Uint8Array(20 + raw.length * 2);
  const tv = new DataView(ttc.buffer);
  ttc.set([0x74, 0x74, 0x63, 0x66]); tv.setUint32(4, 0x00010000); tv.setUint32(8, 2); tv.setUint32(12, 20); tv.setUint32(16, 20 + raw.length);
  // ikinci yüzün tablo ofsetleri dosya başına göredir → ikinci kopya ofsetleri kaydırılmış bir sfnt ister; basit sınama için yüz 0
  ttc.set(raw, 20);
  const shifted = raw.slice(); const sv = new DataView(shifted.buffer);
  for (let i = 0; i < sv.getUint16(4); i++) sv.setUint32(12 + i * 16 + 8, sv.getUint32(12 + i * 16 + 8) + 20);
  ttc.set(shifted, 20); // yüz 0, 20. bayttan başlar; tablo ofsetleri dosya başına göre
  const f0 = parseTTF(ttc, { face: 0 });
  assert.equal(f0.gid('Ж'), 3);
  assert.throws(() => parseTTF(ttc, { face: 5 }), /yüz yok/);
});

test('EmbeddedFont: Identity-H kodlama, /W dizisi, ToUnicode, alt küme adı ve PDF parçaları', async () => {
  const ef = new EmbeddedFont(parseTTF(makeTestFont()), 'FU');
  assert.equal(ef.encode('AЖ'), '<00020003>');
  ef.encode('中');
  assert.equal(ef.widthsArray(), '[2 [600 800] 6 [1000]]');
  const cm = ef.toUnicodeCMap();
  assert.match(cm, /<0003> <0416>/);
  assert.match(cm, /<0006> <4E2D>/);
  assert.match(ef.tag(), /^[A-Z]{6}$/);
  assert.equal(ef.tag(), ef.tag());
  const parts = await ef.pdfParts(async (b) => ({ data: b, filter: '' }));
  assert.match(parts.baseFont, /^[A-Z]{6}\+VoltTest-Regular$/);
  assert.match(parts.descriptor, /\/CapHeight 700/);
  assert.ok(parts.fontFile.length1 > 100);
  assert.equal(parseTTF(parts.fontFile.data).gid('Ж'), 3);
});

// ---------------------------------------------------------------- PDF

test('needsUnicodeFont / primAlpha: yerleşik glif sınırı ve saydamlık kaynakları', () => {
  assert.equal(needsUnicodeFont('Şalter İç ğüöç €'), false);
  assert.equal(needsUnicodeFont('Ω ≤ 5'), false); // Symbol
  assert.equal(needsUnicodeFont('Жилой'), true);
  assert.equal(needsUnicodeFont('中'), true);
  assert.equal(primAlpha({}, { transparency: 50 }), 0.5);
  assert.equal(primAlpha({ transparency: 0x02000000 | 255 }, { transparency: 50 }), 1);
  assert.equal(+primAlpha({ transparency: 0x02000000 | 64 }, null).toFixed(3), 0.251);
  assert.equal(+primAlpha({ transparency: 0 }, { transparency: 95 }).toFixed(6), 0.1); // en çok %90
  assert.equal(primAlpha({}, {}), 1);
});

test('PDF katmanları: katman başına OCG, /OC BDC…EMC dengeli, katalogda OCProperties, PDF 1.5', async () => {
  const doc = sampleDoc();
  const win = doc.extents(true);
  const { bytes } = await plotPdf(doc, { window: win, paper: 'A3', landscape: true, scaleN: null, mono: false, lineMm: 0.2, useLw: false, ocg: true, ocgGroup: 'Pano' });
  const s = latin(bytes);
  assert.ok(s.startsWith('%PDF-1.5'));
  assert.match(s, /\/OCProperties << \/OCGs \[/);
  assert.match(s, /\/PageMode \/UseOC/);
  const names = [...s.matchAll(/\/Type \/OCG \/Name <FEFF([0-9A-F]+)>/g)].map((m) => Buffer.from(m[1], 'hex').swap16().toString('utf16le'));
  assert.ok(names.includes('Pano / DUVAR') && names.includes('Pano / YAZI'), names.join(','));
  const c = pageText(bytes);
  const bdc = (c.match(/BDC/g) || []).length, emc = (c.match(/\bEMC\b/g) || []).length;
  assert.ok(bdc >= 2 && bdc === emc, `${bdc}/${emc}`);
  assert.match(s, /\/Properties << \/OC0 \d+ 0 R/);
  // OCG kapalıyken eski çıktı (1.4, OCG yok)
  const { bytes: b2 } = await plotPdf(doc, { window: win, paper: 'A3', landscape: true, scaleN: null, mono: false, lineMm: 0.2, useLw: false });
  assert.ok(latin(b2).startsWith('%PDF-1.4'));
  assert.doesNotMatch(latin(b2), /OCG|ExtGState/);
});

test('saydamlık: katman %50 ve nesne alfa → ExtGState /CA /ca; kapalıyken yazılmaz', async () => {
  const doc = sampleDoc();
  const { bytes } = await plotPdf(doc, { window: doc.extents(true), paper: 'A3', landscape: true, scaleN: null, mono: false, lineMm: 0.2, useLw: false, transparency: true });
  const s = latin(bytes);
  assert.match(s, /\/ExtGState << [^]*\/GA50 << \/Type \/ExtGState \/CA 0\.5 \/ca 0\.5 >>/);
  assert.match(s, /\/GA25 << /);
  const c = pageText(bytes);
  assert.match(c, /\/GA50 gs/);
  assert.match(c, /\/GA25 gs/);
});

test('gömülü Unicode font: Kiril/Çince yazı FU ile (hex glif), Türkçe yazı Helvetica ile kalır; Type0 + FontFile2 + ToUnicode', async () => {
  const doc = sampleDoc();
  doc.addEntities('örnek', [{ type: 'TEXT', layer: '0', text: 'Ağ şebekesi', startPoint: { x: 100, y: 300 }, endPoint: { x: 0, y: 0 }, textHeight: 40, rotation: 0 }]);
  const font = new EmbeddedFont(parseTTF(makeTestFont()), 'FU');
  const { bytes } = await plotPdf(doc, { window: doc.extents(true), paper: 'A3', landscape: true, scaleN: null, mono: true, lineMm: 0.2, useLw: false, font, fontMode: 'auto' });
  const s = latin(bytes);
  assert.match(s, /\/Subtype \/Type0 \/BaseFont \/[A-Z]{6}\+VoltTest-Regular \/Encoding \/Identity-H/);
  assert.match(s, /\/CIDFontType2/);
  assert.match(s, /\/FontFile2 \d+ 0 R/);
  assert.match(s, /\/ToUnicode \d+ 0 R/);
  assert.match(s, /\/Font << \/F1 3 0 R \/F2 5 0 R \/F3 6 0 R \/FU \d+ 0 R >>/);
  const c = pageText(bytes);
  assert.match(c, /\/FU [\d.]+ Tf <[0-9A-F]*00030006[0-9A-F]*> Tj/); // "Ж中"
  assert.match(c, /\(A\\360 \\376ebekesi\) Tj/); // Türkçe: cp1254 Helvetica
  const tu = streams(bytes).map((x) => x.data.toString('latin1')).find((t) => /beginbfchar/.test(t));
  assert.match(tu, /<0003> <0416>/);
  // fontta olmayan karakter Helvetica'ya düşer ('l' fontta yok) ve "always" kipinde Türkçe de gömülü fonttan
  const font2 = new EmbeddedFont(parseTTF(makeTestFont()), 'FU');
  const { bytes: b2 } = await plotPdf(doc, { window: doc.extents(true), paper: 'A3', landscape: true, scaleN: null, mono: true, lineMm: 0.2, useLw: false, font: font2, fontMode: 'always' });
  assert.ok(font2.used.has(4) && font2.used.has(5), 'ş ve İ gömülü fonttan'); // ş, İ
  assert.match(pageText(b2), /\/F1 [\d.]+ Tf \(\\336alter\) Tj \/FU [\d.]+ Tf <00010005> Tj/); // 'Ş' fontta yok → Helvetica; ' İ' gömülü
});

test('IMAGE çıktısı: çözümleyici + eklenti çözümleyicisi, aynı kaynak tek XObject, cm dönüşümü, alfa → SMask; çözülemezse işlem yok', async () => {
  const doc = new CadDocument();
  doc.addEntities('örnek', [
    { type: 'IMAGE', layer: '0', position: { x: 0, y: 0 }, uPixel: { x: 1, y: 0 }, vPixel: { x: 0, y: 1 }, imageSize: { x: 100, y: 50 }, _src: 'mem:a', _opacity: 1 },
    { type: 'IMAGE', layer: '0', position: { x: 200, y: 0 }, uPixel: { x: 1, y: 0 }, vPixel: { x: 0, y: 1 }, imageSize: { x: 100, y: 50 }, _src: 'mem:a', _opacity: 1 },
    { type: 'IMAGE', layer: '0', position: { x: 0, y: 100 }, uPixel: { x: 1, y: 0 }, vPixel: { x: 0, y: 1 }, imageSize: { x: 100, y: 50 }, _src: 'mem:b', _opacity: 1 },
    { type: 'IMAGE', layer: '0', position: { x: 200, y: 100 }, uPixel: { x: 1, y: 0 }, vPixel: { x: 0, y: 1 }, imageSize: { x: 10, y: 10 }, _src: 'mem:yok', _opacity: 1 },
  ]);
  const rgba = new Uint8Array(2 * 2 * 4).fill(200); rgba[3] = 0;
  const before = registry.pdfImageResolvers.length;
  registerPdfImageResolver(async (src) => (src === 'mem:b' ? { w: 1, h: 1, rgb: new Uint8Array([1, 2, 3]) } : null));
  try {
    const { bytes } = await plotPdf(doc, { window: [0, 0, 300, 150], paper: 'A4', landscape: true, scaleN: null, mono: true, lineMm: 0.2, useLw: false, images: true,
      resolveImage: async (src) => (src === 'mem:a' ? { w: 2, h: 2, rgba } : null) });
    const s = latin(bytes);
    assert.equal((s.match(/\/Subtype \/Image \/Width 2 \/Height 2 \/ColorSpace \/DeviceRGB/g) || []).length, 1); // mem:a bir kez
    assert.equal((s.match(/\/Subtype \/Image \/Width 1/g) || []).length, 1); // eklenti çözümleyicisi
    assert.match(s, /\/SMask \d+ 0 R/);
    const c = pageText(bytes);
    assert.equal((c.match(/\/Pi0 Do/g) || []).length, 2);
    assert.equal((c.match(/\/Pi1 Do/g) || []).length, 1);
    assert.doesNotMatch(c, /\/Px\d+ Do/); // çözülemeyen yer tutucu kalmaz
  } finally { registry.pdfImageResolvers.length = before; }
  assert.equal(await pdfImageRecord('X', { w: 2, h: 2, rgb: new Uint8Array(3) }), null);
});

test('eklenti ilkel türü (ör. OLE): registerPdfPrimEmitter işleçleri içerik akışına girer', async () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('örnek', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 10, y: 10 } }]);
  doc.items.get(id).prims.push({ t: 'olebox', layer: '0', x0: 0, y0: 0, x1: 10, y1: 10 });
  registerPdfPrimEmitter('olebox', (p, { X, Y, n }) => `${n(X(p.x0))} ${n(Y(p.y0))} ${n(X(p.x1) - X(p.x0))} ${n(Y(p.y1) - Y(p.y0))} re S % OLE`);
  try {
    const { bytes } = await plotPdf(doc, { window: [0, 0, 10, 10], paper: 'A4', landscape: true, scaleN: null, mono: true, lineMm: 0.2, useLw: false });
    assert.match(pageText(bytes), /re S % OLE/);
  } finally { delete registry.pdfPrimEmitters.olebox; }
});

test('PDF üst bilgisi: yazar/konu/anahtar sözcük UTF-16, tarih biçimi; meta yoksa eski bilgi sözlüğü', () => {
  const pg = { W: 100, H: 100, stream: { data: new Uint8Array(0), filter: '' } };
  const d = new Date(2026, 11, 22, 9, 5, 7);
  const s = latin(buildPdf([pg], 'Proje', { meta: { author: 'Ayşe Öz', subject: 'Elektrik', keywords: 'pano, ışık', created: d } }));
  const hex = (t) => '<FEFF' + Buffer.from(t, 'utf16le').swap16().toString('hex').toUpperCase() + '>';
  assert.ok(s.includes(`/Author ${hex('Ayşe Öz')}`));
  assert.ok(s.includes(`/Keywords ${hex('pano, ışık')}`));
  assert.match(s, /\/CreationDate \(D:20261222090507[+-]\d\d'\d\d'\)/);
  assert.match(pdfDate(d), /^\(D:20261222090507/);
  const old = latin(buildPdf([pg], 'Proje'));
  assert.match(old, /\/Title <FEFF[0-9A-F]+> \/Creator \(VoltCAD\) \/Producer \(VoltCAD\) >>/);
});

// ---------------------------------------------------------------- yayın listesi

test('sayfa listesi: Model + pafta sırası, includeModel, sıra değiştirme, ayar doğrulama', () => {
  const doc = sampleDoc();
  const a = sheetsForDoc(doc);
  assert.deepEqual(a.map((s) => s.label), ['Pano-E-01', 'Pano-E-02']);
  const b = sheetsForDoc(doc, { includeModel: true });
  assert.deepEqual(b.map((s) => s.layout), [null, 'E-01', 'E-02']);
  const empty = new CadDocument(); empty.name = 'Bos.dwg';
  assert.deepEqual(sheetsForDoc(empty).map((s) => s.label), ['Bos-Model']); // pafta yoksa Model
  assert.deepEqual(moveSheet(b, 2, -1).map((s) => s.layout), [null, 'E-02', 'E-01']);
  assert.deepEqual(moveSheet(b, 0, -1).map((s) => s.layout), [null, 'E-01', 'E-02']);
  assert.deepEqual(normalizeSetup({ paper: 'B5', scale: -3, lineMm: 9, orient: 'portrait', mono: false }), { paper: 'auto', orient: 'portrait', scale: 'auto', mono: false, lineMm: 2, useLw: true });
  assert.equal(normalizeSetup({ scale: '50' }).scale, 50);
  assert.equal(normalizeOptions({ output: 'zip', fontMode: 'always' }).output, 'single');
  assert.equal(normalizeOptions({ fontMode: 'always' }).fontMode, 'always');
  assert.deepEqual(paperFor(420, 297), { paper: 'A3', landscape: true });
});

test('pageSpec: pafta kâğıdı otomatik (A3 / A4), 1:1 ölçek, çizdirilmeyen katman süzgeci; Model çerçeveli', () => {
  const doc = sampleDoc();
  const [s1, s2] = sheetsForDoc(doc);
  const p1 = pageSpec(s1, doc, { group: 'Pano' });
  assert.equal(p1.opts.paper, 'A3'); assert.equal(p1.opts.landscape, true); assert.equal(p1.opts.scaleN, 1);
  assert.equal(p1.opts.layout.modelDoc, doc); assert.equal(p1.opts.ocgGroup, 'Pano');
  assert.equal(p1.opts.skipLayer('YARDIM'), true);
  assert.equal(p1.opts.skipLayer('defpoints'), true);
  assert.equal(p1.opts.skipLayer('DUVAR'), false);
  const p2 = pageSpec(s2, doc);
  assert.equal(p2.opts.paper, 'A4');
  const p3 = pageSpec({ ...s2, setup: { paper: 'A1', orient: 'portrait', scale: 'fit' } }, doc);
  assert.deepEqual([p3.opts.paper, p3.opts.landscape, p3.opts.scaleN], ['A1', false, null]);
  const pm = pageSpec({ layout: null, setup: { scale: 100 } }, doc, { options: { skipNoPlot: false, fontMode: 'off' }, font: {} });
  assert.equal(pm.opts.margin, 10); assert.equal(pm.opts.scaleN, 100); assert.equal(pm.opts.skipLayer, null); assert.equal(pm.opts.font, null);
  assert.equal(pageSpec({ layout: 'YOK', setup: {} }, doc), null);
});

test('publishJob + plotPdfMulti: çok sayfalı PDF, sıra, yer imleri (çizim → sayfa), dosya adları, dışarıda bırakılan sayfa', async () => {
  const doc = sampleDoc();
  const other = sampleDoc(); other.name = 'Aydınlatma.dxf';
  const list = [...sheetsForDoc(doc, { includeModel: true }), ...sheetsForDoc(other, { src: 'file', file: 'Aydınlatma.dxf' })];
  list[1].include = false; // E-01 basılmaz
  list.push({ ...list[2], id: 'x', layout: 'SILINMIS', label: 'Pano-SILINMIS' });
  const entries = list.map((s) => ({ sheet: s, doc: s.src === 'file' ? other : doc, group: s.src === 'file' ? 'Aydınlatma' : 'Pano' }));
  const font = new EmbeddedFont(parseTTF(makeTestFont()), 'FU');
  const job = publishJob(entries, { font, meta: { author: 'VoltCAD Test' }, now: new Date(2026, 0, 1) });
  assert.equal(job.pages.length, 4); // Model, E-02, Aydınlatma E-01, E-02
  assert.deepEqual(job.skipped, ['Pano-SILINMIS']);
  assert.deepEqual(job.files, ['Pano-Model.pdf', 'Pano-E-02.pdf', 'Aydınlatma-E-01.pdf', 'Aydınlatma-E-02.pdf']);
  assert.deepEqual(job.outline.map((o) => [o.title, o.page, o.children.map((c) => c.title)]), [['Pano', 0, ['Model', 'E-02']], ['Aydınlatma', 2, ['E-01', 'E-02']]]);
  const bytes = await plotPdfMulti(job.pages, 'Yayın', { outline: job.outline, meta: job.meta });
  const s = latin(bytes);
  assert.match(s, /\/Count 4 >>/);
  assert.match(s, /\/Outlines \d+ 0 R \/PageMode \/UseOutlines/);
  assert.match(s, /\/Author <FEFF/);
  assert.match(s, /\/FU \d+ 0 R/); // Model sayfasındaki Kiril/Çince yazı
  // OCG grupları: iki çizim ayrı etiketli alt dizi
  assert.match(s, /\/Order \[\[<FEFF[0-9A-F]+> [\d 0R]+\] \[<FEFF/);
  // çizdirilmeyen katman (YARDIM) içeriği yok: OCG adı olarak da geçmez
  const names = [...s.matchAll(/\/Type \/OCG \/Name <FEFF([0-9A-F]+)>/g)].map((m) => Buffer.from(m[1], 'hex').swap16().toString('utf16le'));
  assert.ok(!names.some((x) => /YARDIM|DEFPOINTS/.test(x)), names.join(','));
  assert.ok(names.includes('Aydınlatma / DUVAR'));
  const noBm = publishJob(entries, { options: { bookmarks: false } });
  assert.deepEqual(noBm.outline, []);
});

test('DSD: dışa/içe aktarma gidiş-dönüşü (sıra, pafta, Model, dahil, ayar, başka çizim)', () => {
  const doc = sampleDoc();
  const list = [...sheetsForDoc(doc, { includeModel: true }), ...sheetsForDoc(doc, { src: 'file', file: 'C:\\Proje\\Diger.dwg', name: 'Diger.dwg' })];
  list[0].include = false; list[1].setup = { paper: 'A2', orient: 'landscape', scale: 50 };
  const txt = toDsd(list, { path: 'C:\\Proje\\Pano.dwg' });
  assert.match(txt, /^\[DWF6Version\]\r\nVer=1/);
  assert.match(txt, /\[DWF6Sheet:Pano-E-01\]\r\nDWG=C:\\Proje\\Pano\.dwg\r\nLayout=E-01/);
  assert.match(txt, /Layout=Model/);
  const back = parseDsd(txt, { currentPath: 'Pano.dwg' });
  assert.deepEqual(back.map((s) => [s.label, s.src, s.layout, s.include]), list.map((s) => [s.label, s.src, s.layout, s.include]));
  assert.equal(back[1].setup.paper, 'A2'); assert.equal(back[1].setup.scale, 50);
  assert.equal(back[3].file, 'C:\\Proje\\Diger.dwg');
  // AutoCAD'in yazdığı (VoltCAD alanları olmayan) DSD
  const ac = parseDsd('[DWF6Version]\nVer=1\n[DWF6Sheet:A-Model]\nDWG=D:\\x\\A.dwg\nLayout=Model\n[Target]\nType=6\n', { currentPath: 'B.dxf' });
  assert.deepEqual(ac.map((s) => [s.label, s.src, s.file, s.layout, s.include]), [['A-Model', 'file', 'D:\\x\\A.dwg', null, true]]);
  const ser = serializeList(list);
  assert.equal(JSON.stringify(ser).includes('"id"'), false);
  assert.deepEqual(restoreList(ser).map((s) => s.label), list.map((s) => s.label));
  assert.deepEqual(restoreList([{ src: 'evil' }, null, { src: 'file' }]), []);
});

// ---------------------------------------------------------------- görüntü çözücüler

function crc32(b) { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; }
function makePng(w, h, ct, rows, extra = []) {
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'latin1'), Buffer.from(data)]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = ct;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), ...extra.map(([t, d]) => chunk(t, d)), chunk('IDAT', zlib.deflateSync(Buffer.from(rows))), chunk('IEND', [])]));
}

test('PNG çözücü: RGB (Sub/Up/Paeth filtreleri), palet + tRNS, gri+alfa; JPEG boyutu; data URL', () => {
  // 2×2 RGB: satır 0 filtre 1 (Sub), satır 1 filtre 4 (Paeth)
  const rgb = makePng(2, 2, 2, [1, 10, 20, 30, 5, 5, 5, 4, 1, 1, 1, 0, 0, 0]);
  const a = decodePng(rgb);
  assert.deepEqual([...a.rgba], [10, 20, 30, 255, 15, 25, 35, 255, 11, 21, 31, 255, 15, 25, 35, 255]);
  const up = decodePng(makePng(1, 2, 2, [0, 1, 2, 3, 2, 1, 1, 1]));
  assert.deepEqual([...up.rgba.slice(4)], [2, 3, 4, 255]);
  const pal = decodePng(makePng(2, 1, 3, [0, 0, 1], [['PLTE', [255, 0, 0, 0, 0, 255]], ['tRNS', [128]]]));
  assert.deepEqual([...pal.rgba], [255, 0, 0, 128, 0, 0, 255, 255]);
  const ga = decodePng(makePng(1, 1, 4, [0, 77, 99]));
  assert.deepEqual([...ga.rgba], [77, 77, 77, 99]);
  assert.equal(decodePng(new Uint8Array(40)), null);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 30, 0, 40, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
  assert.deepEqual(jpegSize(jpg), { w: 40, h: 30 });
  const im = imageFromDataUrl('data:image/jpeg;base64,' + Buffer.from(jpg).toString('base64'));
  assert.deepEqual([im.w, im.h, im.jpeg.length], [40, 30, jpg.length]);
  assert.equal(imageFromDataUrl('data:image/png;base64,' + Buffer.from(rgb).toString('base64')).w, 2);
  assert.equal(imageFromDataUrl('blob:xyz'), null);
});

test('writeSfnt: tablo dizini sıralı, 4 bayt hizalı, arama alanları', () => {
  const out = writeSfnt({ zzzz: new Uint8Array([1, 2, 3]), head: new Uint8Array(54), aaaa: new Uint8Array(4) });
  const v = new DataView(out.buffer);
  assert.equal(v.getUint16(4), 3);
  assert.equal(v.getUint16(6), 32); assert.equal(v.getUint16(8), 1); assert.equal(v.getUint16(10), 16);
  const tags = [0, 1, 2].map((i) => Buffer.from(out.subarray(12 + i * 16, 16 + i * 16)).toString('latin1'));
  assert.deepEqual(tags, ['aaaa', 'head', 'zzzz']);
  for (let i = 0; i < 3; i++) assert.equal(v.getUint32(12 + i * 16 + 8) % 4, 0);
});
