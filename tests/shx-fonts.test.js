// Ü2.9 SHX yazı tipleri: ayrıştırıcı, şekil yorumlayıcı, yerleşik çizgi yazı tipi, çözümleme (FONTALT / eşleme),
// TrueType aile adı XDATA gidiş-dönüşü ve SHX klasörü IPC deposu. Bütün SHX baytları bu testte üretilir: çoğu
// src/shx/encode.js ile, biri kılavuz örneklerinden elle bayt bayt (derleyiciden bağımsız); üçüncü taraf SHX dosyası
// kullanılmaz. Büyük yazı tipi dizin düzeni ve saat yönündeki kesirli yay gerçek bir dosyayla doğrulanmadı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseShx, decodeShape, shxSignature, ShxError } from '../src/shx/parse.js';
import { encodeShx, pathsToSpec } from '../src/shx/encode.js';
import { BUILTIN_FONT, builtinGlyph, builtinChars } from '../src/shx/builtin.js';
import {
  registerShx, resolveShx, resolveBigfont, setFontAlt, setFontMap, getFontMap, layoutWith, layoutShx, shapeCodeFor, fontReport, missingFonts,
  mappedTtf, _resetShx, BUILTIN_KEY, shxKey, onShxChange,
} from '../src/shx/registry.js';
import { memoryShxStore, createShxLoader, validShxName } from '../src/shx/store.js';
import { parseStyles, textProps, ttfFamilyGuess } from '../src/textltype.js';
import { scanDxfPass, styleFamilyX } from '../src/dxfpass.js';
import { tess } from '../src/geometry.js';

const near = (a, b, eps = 1e-6, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} ${a} ≈ ${b}`);
const I = [1, 0, 0, 1, 0, 0];

/** Küçük sınama yazı tipi: L (vektörler), O (sekizlik yay), B (kesirli yay), C (şişkinlik), P (konum yığını), ölçek, alt şekil, 14 */
function testFont(extra = []) {
  return encodeShx({
    kind: 'shapes', name: 'sinama', above: 6, below: 2, shapes: [
      { code: 76, name: 'L', spec: [2, 0x64, 1, 0x6c, 0x40, 2, 0x20] },
      { code: 79, name: 'O', spec: [2, 8, 3, 0, 1, 10, 3, 0x60, 2, 8, 4, 0] },
      { code: 66, name: 'B', spec: [1, 11, 0, 0, 0, 5, 0x02] },
      { code: 67, name: 'C', spec: [1, 12, 10, 0, 127] },
      { code: 80, name: 'P', spec: [5, 1, 0x30, 6, 2, 0x44, 1, 0x40] },
      { code: 83, name: 'S', spec: [1, 4, 2, 0x10, 3, 4, 0x40] },
      { code: 85, name: 'U', spec: [7, 76, 2, 0x10] },
      { code: 86, name: 'V', spec: [14, 8, 5, 5, 0x10] },
      { code: 87, name: 'W', spec: [1, 9, 2, 0, 0, 3, 0, 0, 0x10] },
      { code: 88, name: 'X', spec: [1, 13, 4, 0, 0, 4, 0, -127, 0, 0] },
      ...extra,
    ],
  });
}

test('imza: shapes / unifont / bigfont tanınır, başka dosya reddedilir', () => {
  assert.equal(shxSignature(testFont()).kind, 'shapes');
  assert.equal(shxSignature(encodeShx({ kind: 'unifont', above: 10, shapes: [] })).kind, 'unifont');
  assert.equal(shxSignature(encodeShx({ kind: 'bigfont', above: 10, shapes: [] })).kind, 'bigfont');
  assert.equal(shxSignature(encodeShx({ kind: 'shapes', version: '1.1', above: 1, shapes: [] })).version, '1.1');
  assert.equal(shxSignature(new TextEncoder().encode('AC1018 bir DWG değil')), null);
  assert.throws(() => parseShx(new Uint8Array([1, 2, 3])), (e) => e instanceof ShxError && e.code === 'NOT_SHX');
});

test('shapes 1.0: yazı tipi bilgisi, adlar ve vektör baytları', () => {
  const f = parseShx(testFont());
  assert.equal(f.name, 'sinama'); assert.equal(f.above, 6); assert.equal(f.below, 2); assert.equal(f.isFont, true);
  assert.equal(f.names.get(76), 'L');
  // L: kalem kaldır + yukarı 6, kalem indir + aşağı 6, sağa 4, kalem kaldır + sağa 2 (ilerleme 6)
  assert.deepEqual(decodeShape(f, 76), { paths: [[0, 6, 0, 0, 4, 0]], adv: [6, 0] });
  assert.equal(decodeShape(f, 999), null);
});

test('yaylar: sekizlik (10), kesirli (11) ve şişkinlik (12, 13)', () => {
  const f = parseShx(testFont());
  const o = decodeShape(f, 79).paths[0];
  near(o[0], 3); near(o[1], 0);
  near(o.at(-2), 3, 1e-9); near(o.at(-1), 0, 1e-9); // tam çember başlangıca döner
  for (let i = 0; i < o.length; i += 2) near(Math.hypot(o[i] - 3, o[i + 1] - 3), 3, 1e-9, 'yarıçap');
  const b = decodeShape(f, 66).paths[0]; // r=5, 0°'den 90°'ye: merkez (−5, 0), bitiş (−5, 5)
  near(b.at(-2), -5, 1e-9); near(b.at(-1), 5, 1e-9);
  for (let i = 0; i < b.length; i += 2) near(Math.hypot(b[i] + 5, b[i + 1]), 5, 1e-9);
  const c = decodeShape(f, 67).paths[0]; // yarım çember (0,0)→(10,0), şişkinlik +127: saat yönünün tersi → alttan geçer
  near(Math.min(...c.filter((_, i) => i % 2)), -5, 1e-9); near(c.at(-2), 10, 1e-9); near(c.at(-1), 0, 1e-9);
  const x = decodeShape(f, 88); // 13: düz parça + ters yönlü yarım çember, (0,0) ile biter
  near(x.adv[0], 8, 1e-9);
  assert.ok(Math.max(...x.paths[0].filter((_, i) => i % 2)) > 1.9, 'negatif şişkinlik üstten geçer');
});

test('konum yığını (5/6), ölçek (3/4), alt şekil (7), çoklu öteleme (9) ve 14 (yalnız dikey)', () => {
  const f = parseShx(testFont());
  const p = decodeShape(f, 80); // sakla, sağa 3 çiz, geri al (çizgisiz), kaldır + yukarı 4, indir + sağa 4
  assert.deepEqual(p.paths, [[0, 0, 3, 0], [0, 4, 4, 4]]);
  const s = decodeShape(f, 83); // ×2: 1 birim → 2; ÷4: 4 birim → 2
  assert.deepEqual(s.paths, [[0, 0, 2, 0, 4, 0]]);
  const u = decodeShape(f, 85); // L alt şekli + 1 birim
  assert.deepEqual(u.paths, [[0, 6, 0, 0, 4, 0]]); assert.deepEqual(u.adv, [7, 0]);
  assert.deepEqual(decodeShape(f, 86).adv, [1, 0]); // yatayda 8,(5,5) atlanır
  assert.deepEqual(decodeShape(f, 86, { vertical: true }).adv, [6, 5]);
  assert.deepEqual(decodeShape(f, 87).paths, [[0, 0, 2, 0, 2, 3, 3, 3]]);
});

test('güvenlik: kendine başvuran alt şekil, kesik dosya ve aşırı büyük tanım sınırlanır', () => {
  const loop = parseShx(encodeShx({ kind: 'shapes', above: 1, shapes: [{ code: 65, spec: [1, 0x10, 7, 65] }, { code: 66, spec: [1, 9, ...Array(5000).fill([1, 1]).flat(), 0, 0] }] }));
  const g = decodeShape(loop, 65);
  assert.ok(g.paths.length >= 1 && g.adv[0] <= 12, 'derinlik sınırında durur');
  const g2 = decodeShape(loop, 66, { limits: { maxPoints: 100 } });
  assert.ok(g2.paths[0].length <= 202, 'nokta sınırı');
  const bytes = testFont();
  assert.throws(() => parseShx(bytes.subarray(0, bytes.length - 20)), (e) => e.code === 'TRUNCATED');
  assert.throws(() => parseShx(bytes, { maxBytes: 10 }), (e) => e.code === 'TOO_LARGE');
  // rastgele bayt yığını: sonsuz döngü / yakalanmamış hata yok
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) & 255;
  const junk = parseShx(encodeShx({ kind: 'shapes', above: 9, shapes: Array.from({ length: 40 }, (_, i) => ({ code: 33 + i, spec: Array.from({ length: 64 }, rnd).map((v) => v || 1) })) }));
  for (const code of junk.defs.keys()) { const r = decodeShape(junk, code); assert.ok(r && Array.isArray(r.paths)); }
});

/** Örtüşen dizinli hasım büyük yazı tipi: n girdi, hepsi aynı uzun (sıfır baytsız) tanıma işaret eder */
function overlappingBigfont(n, len) {
  const sig = Array.from('AutoCAD-86 bigfont 1.0\r\n\x1a', (c) => c.charCodeAt(0));
  const head = sig.length + 6 + n * 8;
  const buf = new Uint8Array(head + len); // düz Uint8Array (tarayıcı yolu: File.arrayBuffer / IndexedDB / IPC)
  buf.set(sig);
  const dv = new DataView(buf.buffer);
  let p = sig.length;
  dv.setUint16(p, 8, true); dv.setUint16(p + 2, n, true); dv.setUint16(p + 4, 0, true); p += 6;
  for (let i = 0; i < n; i++) { dv.setUint16(p, i + 1, true); dv.setUint16(p + 2, len, true); dv.setUint32(p + 4, head, true); p += 8; }
  buf.fill(0x41, head);
  return buf;
}

test('güvenlik: örtüşen büyük yazı tipi dizini belleği dosya boyutunun üstüne çıkaramaz (tanımlar görünüm, kopya değil)', () => {
  const bytes = overlappingBigfont(4000, 8000); // eski kodla ≈ 32 MB kopya; dosya ≈ 40 KB
  const t0 = Date.now();
  const f = parseShx(bytes);
  assert.equal(f.defs.size, 4000);
  const buffers = new Set();
  let viewBytes = 0;
  for (const spec of f.defs.values()) { buffers.add(spec.buffer); viewBytes += spec.byteLength; }
  assert.equal(buffers.size, 1, 'bütün tanımlar tek bir kopyanın görünümü');
  const [own] = buffers;
  assert.ok(own.byteLength <= bytes.length, `tutulan bayt ${own.byteLength} ≤ dosya ${bytes.length}`);
  assert.notEqual(own, bytes.buffer, 'çağıranın tamponu tutulmaz (gerçek kopya)');
  assert.ok(viewBytes > 30e6, 'görünümlerin toplam boyu büyük — ama paylaşılan bellek');
  // ad dizesi sınırlı (sıfırsız 8000 baytlık tanım adı ≤ 255 karakter) ve aynı tanım bir kez ayrıştırılır
  assert.ok([...f.names.values()].every((nm) => nm.length <= 255));
  assert.ok(Date.now() - t0 < 2000, 'hızlı');
  // çağıranın tamponunu sonradan değiştirmek yazı tipini etkilemez
  const before = f.defs.get(1)[0];
  bytes.fill(0x42);
  assert.equal(f.defs.get(1)[0], before);
  // Node Buffer girdisi de kopyalanır (Buffer.slice görünüm döndürür)
  const b2 = Buffer.from(overlappingBigfont(10, 100));
  const f2 = parseShx(b2);
  assert.notEqual(f2.defs.get(1).buffer, b2.buffer);
});

test('güvenlik: glif önbelleği toplam nokta bütçesiyle sınırlı', async () => {
  const { SHX_CACHE_POINTS } = await import('../src/shx/parse.js');
  const f = parseShx(encodeShx({ kind: 'shapes', above: 1, shapes: [{ code: 65, spec: [1, 9, ...Array(5000).fill([1, 1]).flat(), 0, 0] }] }));
  f.cachePts = SHX_CACHE_POINTS - 10; // bütçe neredeyse dolu
  const g = decodeShape(f, 65);
  assert.ok(g.paths[0].length > 100);
  assert.equal(f.cache.has(65), false, 'bütçeyi aşan glif önbelleğe girmez');
  assert.deepEqual(decodeShape(f, 65), g, 'yine de doğru çizilir');
});

test('elle dizilmiş baytlar (encodeShx kullanılmadan): AutoCAD Customization Guide belirtim örnekleri', () => {
  // Yalnız ayrıştırıcıyı sınar; derleyiciyle ortak bir varsayım hatasını yakalamak için baytlar tek tek yazıldı.
  // Belirtimler kılavuzdaki örneklerdir: DBOX "014,010,01C,018,012,0", sekizlik yay "10,(1,-032)",
  // kesirli yay "11,(56,28,0,3,012)" (kılavuz: başlangıç ≈ 54,84°, bitiş ≈ 94,92°, r = 3).
  const sig = [0x41, 0x75, 0x74, 0x6f, 0x43, 0x41, 0x44, 0x2d, 0x38, 0x36, 0x20, 0x73, 0x68, 0x61, 0x70, 0x65, 0x73, 0x20, 0x31, 0x2e, 0x30, 0x0d, 0x0a, 0x1a]; // "AutoCAD-86 shapes 1.0\r\n" + 0x1A
  const bytes = Uint8Array.from([
    ...sig,
    0xe6, 0x00, 0xe8, 0x00, 0x03, 0x00, // ilk no 230, son no 232, adet 3 (u16 küçük-endian)
    0xe6, 0x00, 0x0b, 0x00, // 230: 11 bayt
    0xe7, 0x00, 0x08, 0x00, // 231: 8 bayt
    0xe8, 0x00, 0x0b, 0x00, // 232: 11 bayt
    0x44, 0x42, 0x4f, 0x58, 0x00, 0x14, 0x10, 0x1c, 0x18, 0x12, 0x00, // "DBOX\0" 014,010,01C,018,012,0
    0x4f, 0x43, 0x00, 0x01, 0x0a, 0x01, 0xce, 0x00, // "OC\0" 1, 10,(1,-032), 0   (kılavuzda 0 ile başlayan sayı onaltılık: −0x32 = 0xCE)
    0x46, 0x52, 0x00, 0x01, 0x0b, 0x38, 0x1c, 0x00, 0x03, 0x12, 0x00, // "FR\0" 1, 11,(56,28,0,3,012), 0
  ]);
  const f = parseShx(bytes);
  assert.equal(f.kind, 'shapes');
  assert.deepEqual([...f.names.entries()], [[230, 'DBOX'], [231, 'OC'], [232, 'FR']]);
  assert.equal(f.isFont, false, 'yazı tipi bilgisi (kod 0) yok: şekil dosyası');
  // DBOX: yukarı, sağa, aşağı, sola, çapraz (yön 2 = 45°, kutu köşesine)
  assert.deepEqual(decodeShape(f, 230), { paths: [[0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 1, 1]], adv: [1, 1] });
  // sekizlik yay: r 1, saat yönünde, 3. sekizlikten (135°) başlayıp 2 sekizlik (→ 45°)
  const oc = decodeShape(f, 231);
  const ocx = -Math.cos(135 * Math.PI / 180), ocy = -Math.sin(135 * Math.PI / 180);
  near(oc.adv[0], ocx + Math.cos(Math.PI / 4), 1e-9, 'yay sonu x'); near(oc.adv[1], ocy + Math.sin(Math.PI / 4), 1e-9, 'yay sonu y');
  for (let k = 0; k < oc.paths[0].length; k += 2) near(Math.hypot(oc.paths[0][k] - ocx, oc.paths[0][k + 1] - ocy), 1, 1e-9, 'yarıçap');
  // kesirli yay: merkez çıkarılır, uç açıları kılavuzdaki değerlerle karşılaştırılır
  const fr = decodeShape(f, 232).paths[0];
  const a0 = (45 + (56 * 45) / 256) * Math.PI / 180;
  const cx = -3 * Math.cos(a0), cy = -3 * Math.sin(a0);
  const ang = (x, y) => (Math.atan2(y - cy, x - cx) * 180) / Math.PI;
  near(ang(fr[0], fr[1]), 54.84, 0.01, 'başlangıç açısı');
  near(ang(fr[fr.length - 2], fr[fr.length - 1]), 94.92, 0.01, 'bitiş açısı');
  for (let k = 0; k < fr.length; k += 2) near(Math.hypot(fr[k] - cx, fr[k + 1] - cy), 3, 1e-9, 'yarıçap 3');
});

test('unifont: Unicode kodlar, iki baytlı alt şekil ve karakter eşlemesi', () => {
  const f = parseShx(encodeShx({ kind: 'unifont', name: 'uni', above: 8, below: 2, shapes: [
    { code: 0x67, name: 'g', spec: [1, 0x40, 2, 0x10] },
    { code: 0x011f, name: 'gbreve', spec: [7, 0x00, 0x67, 2, 8, -5, 8, 1, 0x20, 2, 8, 3, -8] },
  ] }));
  assert.equal(f.kind, 'unifont'); assert.equal(f.above, 8); assert.equal(f.name, 'uni');
  assert.equal(shapeCodeFor(f, 'ğ'), 0x011f);
  assert.equal(shapeCodeFor(f, 'ş'), -1);
  const g = decodeShape(f, 0x011f);
  assert.deepEqual(g.paths, [[0, 0, 4, 0], [0, 8, 2, 8]]);
  assert.deepEqual(g.adv, [5, 0]);
});

test('shapes kod sayfası: %%d/%%p/%%c (127–129) ve windows-1254 Türkçe baytlar', () => {
  const f = parseShx(testFont([{ code: 127, spec: [1, 0x10] }, { code: 128, spec: [1, 0x20] }, { code: 129, spec: [1, 0x30] }, { code: 0xf0, name: 'gbreve', spec: [1, 0x40] }, { code: 0x015f, spec: [1, 0x50] }]));
  assert.equal(shapeCodeFor(f, '°'), 127); assert.equal(shapeCodeFor(f, '±'), 128); assert.equal(shapeCodeFor(f, '⌀'), 129);
  assert.equal(shapeCodeFor(f, 'ğ'), 0xf0); // cp1254: ğ = 0xF0
  assert.equal(shapeCodeFor(f, 'ş'), 0x015f); // 1.1 dosyada doğrudan Unicode numarası
  assert.equal(shapeCodeFor(f, 'L'), 76);
});

test('bigfont: aralık tablosu, boş dizin girdileri, çift baytlı kod ↔ Unicode ve genişletilmiş alt şekil', () => {
  const big = parseShx(encodeShx({ kind: 'bigfont', name: 'cjk', above: 16, width: 16, ranges: [[0x81, 0xfe]], emptySlots: 3, shapes: [
    { code: 0xb0a1, spec: [1, 0x80, 0x84, 2, 0x80] }, // GBK '啊'
    { code: 0xb0a2, spec: [7, 0, 0xb0, 0xa1, 0, 0, 16, 8, 2, 0x10] }, // genişletilmiş alt şekil (yükseklik 8 → yarı ölçek)
  ] }));
  assert.equal(big.kind, 'bigfont'); assert.equal(big.above, 16);
  assert.deepEqual(big.ranges, [[0x81, 0xfe]]);
  assert.equal(big.defs.size, 2);
  assert.equal(shapeCodeFor(big, '啊'), 0xb0a1);
  const sub = decodeShape(big, 0xb0a2);
  near(Math.max(...sub.paths[0].filter((_, i) => i % 2 === 0)), 4, 1e-9, 'yarı ölçek');
  // ana yazı tipiyle dizilim: Latin ana yazı tipinden, CJK büyük yazı tipinden (ana yüksekliğe ölçekli)
  const main = parseShx(testFont());
  const L = layoutWith(main, big, 'L啊');
  near(L.width, 6 + 16 * (6 / 16), 1e-9);
  assert.equal(L.missing, 0);
});

test('yerleşik çizgi yazı tipi: ASCII, Türkçe ve birleşik işaretli harfler; tanımsız → ?', () => {
  for (let c = 32; c < 127; c++) assert.ok(builtinGlyph(c), `ASCII ${c}`);
  for (const ch of 'çğıİöşüÇĞÖŞÜâîûÂÎÛéèñåčž°±⌀Øµ²³×€Ω') { const g = builtinGlyph(ch.codePointAt(0)); assert.ok(g && g.adv[0] > 0, ch); }
  assert.ok(builtinGlyph('İ'.codePointAt(0)).paths.length === builtinGlyph('I'.codePointAt(0)).paths.length + 1, 'İ = I + nokta');
  assert.equal(builtinGlyph('ı'.codePointAt(0)).paths.length, 1, 'ı noktasız');
  assert.equal(builtinGlyph(0x4e00), null);
  assert.ok(builtinChars().length >= 95);
  const L = layoutWith(BUILTIN_FONT, null, 'Aİ一');
  assert.equal(L.missing, 1);
  assert.ok(L.width > 20);
  // her glif ızgara içinde kalır (üst sınır büyük harf + işaret, alt sınır alt uzantı)
  for (let c = 33; c < 127; c++) for (const p of builtinGlyph(c).paths) for (let i = 1; i < p.length; i += 2) assert.ok(p[i] >= -4.01 && p[i] <= 13.6, String.fromCharCode(c));
});

test('pathsToSpec + encodeShx: yerleşik glifler SHX baytlarına derlenip geri okunur', () => {
  const shapes = [];
  for (const ch of 'AHOgş') {
    const g = builtinGlyph(ch.codePointAt(0));
    shapes.push({ code: ch.codePointAt(0), spec: pathsToSpec(g.paths.map((p) => p.map((v) => v * 4)), [g.adv[0] * 4, 0]) });
  }
  const f = parseShx(encodeShx({ kind: 'unifont', name: 'vc', above: 48, below: 16, shapes }));
  for (const ch of 'AHOgş') {
    const g = decodeShape(f, ch.codePointAt(0)), b = builtinGlyph(ch.codePointAt(0));
    assert.equal(g.paths.length, b.paths.length, ch);
    near(g.adv[0], Math.round(b.adv[0] * 4), 1e-9, ch);
    for (let k = 0; k < b.paths.length; k++) for (let i = 0; i < b.paths[k].length; i++) near(g.paths[k][i], b.paths[k][i] * 4, 0.51, ch);
  }
});

test('çözümleme: yüklü dosya → eşleme → FONTALT → yerleşik; büyük yazı tipi; değişiklik olayı', () => {
  _resetShx();
  let events = 0;
  const off = onShxChange(() => events++);
  assert.equal(resolveShx('romans.shx').via, 'builtin');
  registerShx('C:\\Fonts\\SIMPLEX.SHX', testFont());
  assert.equal(shxKey('C:\\Fonts\\SIMPLEX.SHX'), 'simplex');
  const r1 = resolveShx('romans'); assert.equal(r1.via, 'alt'); assert.equal(r1.key, 'simplex');
  setFontAlt('yok.shx');
  assert.equal(resolveShx('romans').via, 'builtin');
  setFontMap({ shx: { 'romans.shx': 'simplex.shx', txt: BUILTIN_KEY }, ttf: { 'OpenSans-Light.ttf': 'Open Sans' } });
  assert.deepEqual(getFontMap(), { shx: { romans: 'simplex', txt: BUILTIN_KEY }, ttf: { 'opensans-light.ttf': 'Open Sans' } });
  assert.equal(resolveShx('romans').via, 'map');
  assert.equal(resolveShx('txt').font, BUILTIN_FONT);
  assert.equal(resolveShx('simplex').via, 'file');
  assert.equal(mappedTtf('C:/x/OPENSANS-LIGHT.TTF'), 'Open Sans');
  assert.equal(resolveBigfont('gbcbig.shx'), null);
  registerShx('gbcbig.shx', encodeShx({ kind: 'bigfont', above: 10, shapes: [{ code: 0xb0a1, spec: [1, 0x10] }] }));
  assert.equal(resolveBigfont('GBCBIG').kind, 'bigfont');
  // önbellekli dizilim sürüm değişince yenilenir
  const a = layoutShx('romans', '', 'LL');
  near(a.width, 12, 1e-9);
  setFontMap({ shx: {} }); setFontAlt('');
  near(layoutShx('romans', '', 'LL').width, 2 * builtinGlyph(76).adv[0], 1e-9);
  assert.ok(events >= 6);
  off(); _resetShx();
});

test('fontReport / missingFonts: SHX, büyük yazı tipi ve TrueType durumları', () => {
  _resetShx();
  const styles = parseStyles([
    { name: 'Standard', font: 'txt', bigFont: '' },
    { name: 'ROMANS', font: 'romans.shx', bigFont: 'gbcbig.shx' },
    { name: 'OS', font: 'OpenSans-Light.ttf' },
    { name: 'AR', font: 'arial.ttf' },
    { name: 'SEKIL', font: 'ltypeshp.shx', standardFlag: 1 },
  ]);
  registerShx('txt.shx', testFont());
  const avail = (fam) => fam === 'Arial';
  const famOf = (k) => (k === 'arial.ttf' ? 'Arial' : 'Open Sans Light');
  const rep = fontReport(styles, { isTtfAvailable: avail, familyOf: famOf });
  const by = Object.fromEntries(rep.map((r) => [`${r.kind}:${r.key}`, r]));
  assert.equal(by['shx:txt'].via, 'file');
  assert.equal(by['shx:romans'].via, 'builtin');
  assert.deepEqual(by['shx:romans'].styles, ['ROMANS']);
  assert.equal(by['bigfont:gbcbig'].via, 'none');
  assert.equal(by['ttf:opensans-light.ttf'].via, 'none');
  assert.equal(by['ttf:arial.ttf'].via, 'file');
  assert.equal(by['shx:ltypeshp'], undefined, 'şekil dosyası stilleri raporlanmaz');
  assert.deepEqual(missingFonts(styles, { isTtfAvailable: avail, familyOf: famOf }).map((r) => r.key).sort(), ['gbcbig', 'opensans-light.ttf', 'romans']);
  setFontMap({ ttf: { 'opensans-light.ttf': 'Arial' }, shx: { romans: 'txt' } });
  assert.deepEqual(missingFonts(styles, { isTtfAvailable: avail, familyOf: famOf }).map((r) => r.key), ['gbcbig']);
  _resetShx();
});

test('textProps: SHX stillerinde sx/bx, TrueType stillerinde tf ve XDATA aile adı (italik/kalın)', () => {
  const S = parseStyles([
    { name: 'R', font: 'RomanS.shx', bigFont: 'C:\\F\\GBCBIG.SHX' },
    { name: 'U', font: 'benimfont.shx' },
    { name: 'T', font: 'OpenSans-Light.ttf', ttfFamily: 'Open Sans Light', ttfFlags: 0x3000000 },
    { name: 'A', font: 'arial.ttf' },
  ]);
  const r = textProps({ styleName: 'r', textHeight: 2 }, S, true);
  assert.equal(r.sx, 'romans'); assert.equal(r.bx, 'gbcbig');
  assert.equal(textProps({ styleName: 'U', textHeight: 2 }, S, true).sx, 'benimfont');
  const tt = textProps({ styleName: 'T', textHeight: 2 }, S, true);
  assert.equal(tt.tf, 'opensans-light.ttf'); assert.match(tt.ff, /^"Open Sans Light", /); assert.equal(tt.fi, true); assert.equal(tt.fb, true);
  assert.equal(tt.sx, undefined);
  assert.equal(textProps({ styleName: 'A', textHeight: 2 }, S, true).tf, 'arial.ttf');
  // tesselasyon: yazı ilkeline taşınır; bloksuz ölçü yazısı STANDARD stilinin yazı tipini alır
  const styles = parseStyles([{ name: 'Standard', font: 'isocp.shx' }, { name: 'R', font: 'romans.shx', bigFont: 'big.shx' }]);
  const ctx = { m: I, layer: null, color: null, blocks: new Map(), depth: 0, styles };
  const out = [];
  tess({ type: 'TEXT', layer: '0', text: 'AB', startPoint: { x: 0, y: 0 }, textHeight: 2, styleName: 'R' }, ctx, out);
  tess({ type: 'DIMENSION', layer: '0', _native: true, subDefinitionPoint1: { x: 0, y: 0 }, subDefinitionPoint2: { x: 10, y: 0 }, definitionPoint: { x: 0, y: 5 }, dimensionType: 1 }, ctx, out);
  const texts = out.filter((p) => p.t === 'text');
  assert.equal(texts[0].sx, 'romans'); assert.equal(texts[0].bx, 'big');
  assert.equal(texts[1].sx, 'isocp');
});

test('DXF: STYLE XDATA aile adı okunur, belgeye taşınır ve DXF 2004 yazımında geri yazılır', async () => {
  const rec = [[0, 'STYLE'], [5, '41'], [2, 'OS'], [3, 'OpenSans-Light.ttf'], [1001, 'ACAD'], [1000, 'Open Sans Light'], [1071, '33554432']];
  assert.deepEqual(styleFamilyX(rec), { family: 'Open Sans Light', flags: 0x2000000 });
  assert.equal(styleFamilyX([[0, 'STYLE'], [2, 'X'], [1001, 'BASKA'], [1000, 'y']]), null);
  const dxf = ['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'STYLE', '0', 'STYLE', '5', '41', '2', 'OS', '70', '0', '3', 'OpenSans-Light.ttf', '4', '',
    '1001', 'ACAD', '1000', 'Open Sans Light', '1071', '16777216', '0', 'ENDTAB', '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
  const pass = scanDxfPass(dxf);
  assert.deepEqual(pass.styleFonts, { OS: { family: 'Open Sans Light', flags: 0x1000000 } });
  // yazım: belge stili XDATA'yı DXF'e geri yazar (AutoCAD aileyi buradan okur)
  const { CadDocument } = await import('../src/document.js');
  const { writeDxf2004 } = await import('../src/dxf2004.js');
  const doc = new CadDocument();
  doc.load({ header: {}, layers: [], ltypes: [], styles: [{ name: 'Standard', font: 'txt' }, { name: 'OS', font: 'OpenSans-Light.ttf', ttfFamily: 'Open Sans Light', ttfFlags: 0x1000000 }], blocks: [], entities: [] }, 'a.dxf');
  assert.equal(doc.textStyles.get('OS').ttfFamily, 'Open Sans Light');
  const out = writeDxf2004(doc);
  const text = typeof out === 'string' ? out : new TextDecoder().decode(out);
  const lines = text.split(/\r?\n/).map((s) => s.trim());
  const i = lines.indexOf('OpenSans-Light.ttf');
  assert.ok(i > 0);
  const tail = lines.slice(i, i + 12);
  assert.ok(tail.includes('Open Sans Light') && tail.includes('16777216') && tail.includes('ACAD'), tail.join('|'));
  const again = scanDxfPass(text);
  assert.deepEqual(again.styleFonts?.OS, { family: 'Open Sans Light', flags: 0x1000000 });
});

test('TrueType aile adı yazı tipi dosyasına bağlı: yazı tipi değişince eski aile ne ekranda ne DXF\'te kalır', async () => {
  const { ttfFamilyOf, withFont } = await import('../src/textltype.js');
  const S = parseStyles([{ name: 'Standard', font: 'txt' }, { name: 'A', font: 'arial.ttf', ttfFamily: 'Arial', ttfFlags: 0 }]);
  const a = S.get('A');
  assert.equal(a.ttfFor, 'arial.ttf');
  assert.equal(ttfFamilyOf(a), 'Arial');
  // (a) STYLE diyaloğu eskiden {...st, font} yapıyordu: ttfFamily kalsa bile artık kullanılmaz
  const stale = { ...a, font: 'times.ttf' };
  assert.equal(ttfFamilyOf(stale), null);
  S.set('A', stale);
  const tp = textProps({ styleName: 'A', textHeight: 2 }, S, true);
  assert.doesNotMatch(tp.ff || '', /^"Arial"/, tp.ff);
  assert.match(tp.ff || '', /Times New Roman/);
  // (b) SHX'e geçiş: aile adı yok sayılır, SHX çizilir
  const shx = { ...a, font: 'romans.shx' };
  assert.equal(ttfFamilyOf(shx), null);
  S.set('A', shx);
  assert.equal(textProps({ styleName: 'A', textHeight: 2 }, S, true).sx, 'romans');
  // withFont aileyi atar; aynı dosya (büyük/küçük harf, yol farkı) korur
  assert.equal(withFont(a, 'times.ttf').ttfFamily, undefined);
  assert.equal(withFont(a, 'C:\\Fonts\\ARIAL.TTF').ttfFamily, 'Arial');
  // ttfFor alanı olmayan eski kayıt: TrueType dosyasında geçerli, SHX dosyasında değil
  assert.equal(ttfFamilyOf({ font: 'x.ttf', ttfFamily: 'X' }), 'X');
  assert.equal(ttfFamilyOf({ font: 'x.shx', ttfFamily: 'X' }), null);
  // DXF 2004 yazımı: eski "Arial" XDATA'sı ne times.ttf ne romans.shx stiline yazılır
  const { CadDocument } = await import('../src/document.js');
  const { writeDxf2004 } = await import('../src/dxf2004.js');
  for (const font of ['times.ttf', 'romans.shx']) {
    const doc = new CadDocument();
    doc.load({ header: {}, layers: [], ltypes: [], styles: [{ name: 'Standard', font: 'txt' }, { name: 'AR', font: 'arial.ttf', ttfFamily: 'Arial', ttfFlags: 0 }], blocks: [], entities: [] }, 'a.dxf');
    doc.textStyles.set('AR', { ...doc.textStyles.get('AR'), font });
    const out = writeDxf2004(doc);
    const lines = (typeof out === 'string' ? out : new TextDecoder().decode(out)).split(/\r?\n/).map((x) => x.trim());
    const i = lines.indexOf(font);
    assert.ok(i > 0, font);
    const rec = [];
    for (let k = i; k < lines.length && !(lines[k] === '0' && k > i && k % 2 !== i % 2); k++) rec.push(lines[k]);
    assert.ok(!rec.includes('Arial'), `${font}: ${rec.join('|')}`);
    // değişmemiş arial.ttf stilinde XDATA yazılmaya devam eder
    const doc2 = new CadDocument();
    doc2.load({ header: {}, layers: [], ltypes: [], styles: [{ name: 'AR', font: 'arial.ttf', ttfFamily: 'Arial', ttfFlags: 0 }], blocks: [], entities: [] }, 'a.dxf');
    const l2 = new TextDecoder().decode(typeof writeDxf2004(doc2) === 'string' ? new TextEncoder().encode(writeDxf2004(doc2)) : writeDxf2004(doc2)).split(/\r?\n/).map((x) => x.trim());
    const j = l2.lastIndexOf('arial.ttf'); // AR kaydı (ilk 'arial.ttf' Standard stilinin)
    assert.ok(l2.slice(j, j + 10).includes('Arial'));
  }
});

test('tembel yükleyici: yalnız gereken yazı tipleri yüklenir; bozuk dosya atlanır', async () => {
  _resetShx();
  const st = memoryShxStore();
  await st.put('romans.shx', testFont());
  await st.put('bozuk.shx', new Uint8Array([1, 2, 3]));
  await st.put('kullanilmayan.shx', testFont());
  assert.equal(validShxName('../x.shx'), false); assert.equal(validShxName('a.ttf'), false); assert.equal(validShxName('Romans.SHX'), true);
  const loaded = [];
  const L = createShxLoader({ stores: [st], register: (n, b) => { registerShx(n, b); loaded.push(n); }, isLoaded: (k) => loaded.some((n) => shxKey(n) === k) });
  assert.deepEqual((await L.available()).map((f) => f.name).sort(), ['bozuk.shx', 'kullanilmayan.shx', 'romans.shx']);
  assert.deepEqual(await L.ensure(['ROMANS.SHX', 'bozuk', 'yok.shx']), ['romans.shx']);
  assert.ok(L.failed.has('bozuk'));
  assert.equal(resolveShx('romans').via, 'file');
  assert.deepEqual(await L.ensure(['romans']), []);
  _resetShx();
});

test('Electron SHX klasörü deposu: yalnız seçili klasördeki .shx dosyaları, yol kaçışı yok; hub kaydı', async () => {
  const req = createRequire(import.meta.url);
  const mod = req('../electron/ipc/shxfonts.cjs');
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-shx-ud-'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-shx-dir-'));
  try {
    fs.writeFileSync(path.join(dir, 'romans.shx'), testFont());
    fs.writeFileSync(path.join(dir, 'notlar.txt'), 'x');
    fs.writeFileSync(path.join(ud, 'gizli.shx'), testFont());
    const store = mod.createShxFolderStore({ userData: ud });
    assert.deepEqual(store.list(), []);
    store.setFolder(dir);
    assert.deepEqual(store.folder(), { dir });
    assert.deepEqual(store.list().map((f) => f.name), ['romans.shx']);
    assert.ok(parseShx(store.read({ name: 'romans.shx' })).defs.size > 0);
    assert.equal(store.read({ name: '../' + path.basename(ud) + '/gizli.shx' }), null);
    assert.equal(store.read({ name: 'notlar.txt' }), null);
    assert.equal(store.read({ name: 'yok.shx' }), null);
    store.clearFolder();
    assert.deepEqual(store.list(), []);
    const { createHub } = req('../electron/ipc/_hub.cjs');
    const hub = createHub({ handle() {} }, { app: { getPath: () => ud }, userData: () => ud, dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [dir] }) }, getWin: () => null }, { isTrustedSender: () => true, log() {} });
    hub.use(mod, 'shxfonts.cjs');
    assert.deepEqual(hub.methods('shxfonts').sort(), ['clearFolder', 'folder', 'list', 'pickFolder', 'read']);
    const picked = await hub.call({}, 'shxfonts', 'pickFolder', null);
    assert.equal(picked.ok, true, picked.error); assert.equal(picked.value.dir, dir);
    const rd = await hub.call({}, 'shxfonts', 'read', { name: 'romans.shx' });
    assert.equal(rd.ok, true); assert.ok(rd.value.length > 20);
    const bad = await hub.call({}, 'shxfonts', 'read', { name: 5 });
    assert.equal(bad.ok, false);
  } finally { fs.rmSync(ud, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('TrueType aile adı tahmini: biçem son ekleri ve deve hörgücü; bilinmeyen dosyada CSS yığınının başına', () => {
  assert.deepEqual(ttfFamilyGuess('C:\\Fonts\\OpenSans-SemiBoldItalic.ttf'), { family: 'Open Sans', bold: true, italic: true });
  assert.deepEqual(ttfFamilyGuess('LiberationMono-Bold.ttf'), { family: 'Liberation Mono', bold: true, italic: false });
  assert.equal(ttfFamilyGuess('DejaVuSans.ttf').family, 'DejaVu Sans');
  assert.equal(ttfFamilyGuess('Roboto_Regular.otf').family, 'Roboto');
  assert.equal(ttfFamilyGuess('OpenSansCondensed-Light.ttf').family, 'Open Sans Condensed');
  assert.equal(ttfFamilyGuess(''), null);
  const S = parseStyles([{ name: 'a', font: 'OpenSans-SemiBoldItalic.ttf' }, { name: 'b', font: 'arial.ttf' }, { name: 'c', font: 'Bahnschrift.ttf' }]);
  const a = textProps({ styleName: 'a', textHeight: 1 }, S, true);
  assert.match(a.ff, /^"Open Sans", "opensans-semibolditalic", /); assert.equal(a.fb, true); assert.equal(a.fi, true);
  assert.equal(textProps({ styleName: 'b', textHeight: 1 }, S, true).ff, undefined, 'bilinen Arial değişmez');
  assert.match(textProps({ styleName: 'c', textHeight: 1 }, S, true).ff, /^"bahnschrift", /, 'tek sözcük: eski davranış');
});
