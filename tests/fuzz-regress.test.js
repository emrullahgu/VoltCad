// Ü7 ayrıştırıcı fuzzing: bulunan her çökme / askı / sınırsız ayırma için en küçük yeniden üretici (regresyon).
// Fikstürler burada üretilir ya da depodaki samples/ dosyalarından türetilir. Fuzz sürücüsü: tests/fuzz.test.js, tools/fuzz.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { transformRawOle, bytesToHex } from '../src/ole.js';
import { decodeStepString, parseStep } from '../src/ifc/step.js';
import { loadModelSteps } from '../src/ifc/model.js';
import { sampleIfc } from '../src/ifc/sample.js';
import { unzipLimited } from '../src/zipsafe.js';
import { decodeVcad } from '../src/vcadfile.js';
import { parseR2000 } from '../src/dwg/inplace/r2000file.js';
import { decompress2004, parseR2004, R2004_MAX_BYTES } from '../src/dwg/inplace/r2004file.js';
import { crc16 } from '../src/dwg/bits.js';
import { writeXlsx, readWorkbook } from '../src/xlsx.js';
import { parseXml, readBmecat } from '../src/catalog-import.js';
import { read, LispError, READ_MAX_DEPTH } from '../src/lisp.js';
import { TESS_LIMITS } from '../src/geometry.js';
import { CadDocument } from '../src/document.js';
import { protoNames, lyingZip } from './fuzz/targets.mjs';

const sample = (n) => new Uint8Array(fs.readFileSync(new URL(`../samples/${n}`, import.meta.url)));
const quick = (ms, fn) => { const t = performance.now(); const r = fn(); const dt = performance.now() - t; assert.ok(dt < ms, `${dt.toFixed(0)} ms ≥ ${ms} ms`); return r; };
const loadIfc = (text) => { const it = loadModelSteps(text, { name: 'r.ifc' }); for (;;) { const r = it.next(); if (r.done) return r.value; } };

// ---------------------------------------------------------------- OLE

test('OLE: dönüşüm sonrası köşe sınır dışına çıkarsa transformRawOle null döner (TypeError değil)', () => {
  const hdr = new Uint8Array(98), dv = new DataView(hdr.buffer);
  // köşeler geçerli (|x| < 1e15) ama öteleme sonrası x → 1e15 sınırını aşar
  [[9.9e14, 10], [9.9e14 + 10, 10], [9.9e14 + 10, 0], [9.9e14, 0]].forEach(([x, y], i) => { dv.setFloat64(2 + i * 24, x, true); dv.setFloat64(10 + i * 24, y, true); });
  const body = [[100, 'AcDbOle2Frame'], [10, '0'], [20, '0'], [11, '1'], [21, '1'], [310, bytesToHex(hdr)]];
  assert.equal(transformRawOle(body, [1, 0, 0, 1, 2e13, 0]), null);
});

// ---------------------------------------------------------------- IFC / STEP

test('STEP: \\X4\\ / \\X2\\ aralık dışı ya da eksi kod noktası RangeError atmaz, örneğin bağımsız değişkenleri korunur', () => {
  assert.equal(decodeStepString('a\\X4\\FFFFFFFF\\X0\\b'), 'a\uFFFDb');
  assert.equal(decodeStepString('\\X2\\-001\\X0\\'), '\uFFFD');
  assert.equal(decodeStepString('\\X4\\0001F600\\X0\\'), '\u{1F600}');
  const m = parseStep("ISO-10303-21;\nHEADER;ENDSEC;\nDATA;\n#1=IFCWALL('g',$,'Duvar \\X4\\7FFFFFFF\\X0\\',3.5);\nENDSEC;\n");
  assert.deepEqual(m.get(1).args.slice(2), ['Duvar \uFFFD', 3.5]);
});

test('STEP: 65 536\'dan çok tür adında tür dizini taşmaz (Uint16 → Uint32)', () => {
  let s = 'ISO-10303-21;\nHEADER;ENDSEC;\nDATA;\n';
  for (let i = 1; i <= 66000; i++) s += `#${i}=T${i}();\n`;
  s += '#70001=IFCWALL();\nENDSEC;\n';
  const m = parseStep(s);
  assert.equal(m.typeOf(70001), 'IFCWALL');
  assert.equal(m.typeOf(1), 'T1');
});

test('IFC: liste beklenen yerde sayı / nesne olan ilişki tüm içe aktarmayı düşürmez', () => {
  const { text } = sampleIfc();
  // ilk IFCRELAGGREGATES'in RelatedObjects listesi → sayı; bir yerleşim temsili listesi → türlenmiş değer
  const bad = text.replace(/(IFCRELAGGREGATES\('[^']*',#\d+,\$,\$,#\d+,)\(#\d+\)/, '$13').replace(/IFCPRODUCTDEFINITIONSHAPE\(\$,\$,\(/, 'IFCPRODUCTDEFINITIONSHAPE($,$,IFCLABEL(');
  assert.notEqual(bad, text);
  const W = loadIfc(bad);
  assert.ok(W && typeof W === 'object');
});

// ---------------------------------------------------------------- zip / vcad

test('zip: "__proto__" adlı girdi sonuç nesnesinin prototipini değiştirmez; "constructor" kendi girdisi değilse yoktur', () => {
  const z = protoNames(zipSync({ 'project.json': strToU8('{}'), XXPROTOXX: strToU8('abc') }));
  const f = unzipLimited(z);
  assert.equal(Object.getPrototypeOf(f), null);
  assert.deepEqual(Object.keys(f), ['project.json']);
  assert.equal(f.constructor, undefined);
  assert.equal(f.length, undefined);
});

test('vcad: zip içinde "__proto__" girdisi ve "vcad-media:constructor" başvurusu çökme değil, uyarı', () => {
  const json = JSON.stringify({ format: 'voltcad', version: 2, entities: [{ type: 'IMAGE', _src: 'vcad-media:constructor#image/png' }, { type: 'IMAGE', _src: 'vcad-media:length' }] });
  const z = protoNames(zipSync({ 'project.json': strToU8(json), XXPROTOXX: strToU8('abc') }));
  const r = decodeVcad(z);
  assert.equal(r.media, 0);
  assert.equal(r.warnings.length, 2);
  assert.equal(r.obj.entities[0]._src, undefined);
});

test('zip: bildirilen boyutu yalan söyleyen girdi (bomba) bildirilen boyutla sınırlı açılır', () => {
  assert.equal(unzipLimited(lyingZip('a.bin', 1 << 20, 10))['a.bin'].length, 10);
  assert.equal(unzipLimited(lyingZip('a.bin', 1 << 20, 0))['a.bin'].length, 0);
  assert.throws(() => unzipLimited(lyingZip('a.bin', 16, 0xffffffff), { maxEntryBytes: 1 << 20 }), /büyük/);
});

// ---------------------------------------------------------------- DWG kap okuyucuları (yerinde düzenleme PoC)

test('DWG R2000: sınıf bölümü boyu 4 GB gösterse de okuma askıda kalmaz', () => {
  const b = sample('example_2000.dwg');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  dv.setUint32(25181 + 16, 0xFFFFFFF0, true); // classes konumlayıcısı (nr 1) + 16: RL boy
  quick(5000, () => { try { parseR2000(b); } catch (err) { assert.ok(err instanceof Error); } });
});

test('DWG R2000: nesne kaydının MS boyu dev olsa da CRC denetimi dosya sonunda durur', () => {
  const b = sample('example_2000.dwg');
  b.set([0xFF, 0xFF, 0xFF, 0x7F], 27675); // ilk nesne kaydının MS boyu ≈ 2^30
  const d = quick(5000, () => parseR2000(b));
  assert.ok(d.objectCrcBad >= 1);
  assert.equal(crc16(new Uint8Array(4), 0xC0C1, 0, 1e12), crc16(new Uint8Array(4), 0xC0C1, 0, 4));
});

test('DWG R2004: açılmış boy alanı sınırı aşarsa decompress2004 ayırmadan önce hata verir', () => {
  assert.throws(() => decompress2004(new Uint8Array(8), 0xFFFFFFFF), /boy sınırı/);
  assert.throws(() => decompress2004(new Uint8Array(8), R2004_MAX_BYTES + 1), /boy sınırı/);
  assert.equal(parseR2004(sample('example_2018.dwg')).sections.length > 0, true); // gerçek dosya etkilenmez
});

// ---------------------------------------------------------------- XLSX / XML

function xlsxWithSheet(edit) {
  const x = writeXlsx([{ name: 'S', rows: [['a', 1], ['b', 2]] }]);
  return import('three/examples/jsm/libs/fflate.module.js').then(({ unzipSync, strFromU8 }) => {
    const f = unzipSync(x instanceof Uint8Array ? x : new Uint8Array(x));
    const k = Object.keys(f).find((n) => /sheet1\.xml$/.test(n));
    f[k] = strToU8(edit(strFromU8(f[k])));
    return zipSync(f);
  });
}

test('XLSX: r="1e9" satırı ve "XFDXFDXFD1" hücre başvurusu belleği tüketmez (Excel sınırı dışında yok sayılır)', async () => {
  const z1 = await xlsxWithSheet((s) => s.replace('<row r="1"', '<row r="1000000000"'));
  const r1 = quick(2000, () => readWorkbook(z1));
  assert.deepEqual(r1.sheets[0].rows, [['b', 2]]);
  const z2 = await xlsxWithSheet((s) => s.replace('r="B2"', 'r="XFDXFDXFD2"'));
  const r2 = quick(2000, () => readWorkbook(z2));
  assert.deepEqual(r2.sheets[0].rows, [['a', 1], ['b']]);
  const z3 = await xlsxWithSheet((s) => s.replace('<row r="2"', '<row r="1048576"')); // Excel'in son satırı: geçerli
  assert.deepEqual(quick(2000, () => readWorkbook(z3)).sheets[0].rows, [['a', 1], ['b', 2]]);
});

test('XML: kapanmamış DOCTYPE iç alt kümesi karesel geri izleme yapmaz', () => {
  quick(500, () => parseXml('<!DOCTYPE x [' + ']'.repeat(50000)));
  assert.equal(parseXml('<!DOCTYPE BMECAT [<!ENTITY a "b">]><BMECAT/>').children[0].name, 'BMECAT');
});

test('XML: derin iç içe belge metin toplama / arama yığını taşırmaz', () => {
  const deep = '<BMECAT><T_NEW_CATALOG><PRODUCT><SUPPLIER_PID>' + '<x>'.repeat(100000) + 'P1' + '</x>'.repeat(100000) + '</SUPPLIER_PID></PRODUCT></T_NEW_CATALOG></BMECAT>';
  const r = readBmecat(deep);
  assert.equal(r.records.length + r.errors.length >= 1, true);
});

// ---------------------------------------------------------------- LISP

test('LISP: çok derin iç içe ifade RangeError yerine LispError verir; noktalı çift derinliği doğru sayılır', () => {
  assert.throws(() => read('('.repeat(100000) + ')'.repeat(100000)), (e) => e instanceof LispError && /derin/.test(e.message));
  assert.doesNotThrow(() => read('('.repeat(READ_MAX_DEPTH) + ')'.repeat(READ_MAX_DEPTH)));
  const src = Array.from({ length: READ_MAX_DEPTH + 5 }, () => "(setq a '(1 . 2))").join(' ');
  assert.equal(read(src).length, READ_MAX_DEPTH + 5);
});

// ---------------------------------------------------------------- blok açılım bütçesi (O-2)

test('tess bütçesi: 10^15 ilkel üreten iç içe blok ve 32767 × 32767 MINSERT sınırlı sürede kesilir', () => {
  const saved = { ...TESS_LIMITS };
  Object.assign(TESS_LIMITS, { prims: 20000, visits: 80000 });
  try {
    const blocks = [];
    for (let b = 0; b < 16; b++) blocks.push({ name: `B${b}`, basePoint: { x: 0, y: 0 }, entities: b === 15 ? [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } }] : Array.from({ length: 10 }, (_, k) => ({ type: 'INSERT', layer: '0', name: `B${b + 1}`, insertionPoint: { x: k, y: 0 } })) });
    const entities = [{ type: 'INSERT', layer: '0', name: 'B0', insertionPoint: { x: 0, y: 0 } },
      { type: 'INSERT', layer: '0', name: 'B15', insertionPoint: { x: 0, y: 0 }, columnCount: 32767, rowCount: 32767, columnSpacing: 1, rowSpacing: 1 },
      { type: 'INSERT', layer: '0', name: 'B14', insertionPoint: { x: 0, y: 0 } }]; // normal: 10 ilkel
    const doc = new CadDocument();
    quick(5000, () => doc.loadNative({ format: 'voltcad', version: 2, uid: 'u', units: 4, layers: [], blocks, entities }, 'b.vcad'));
    const items = [...doc.items.values()];
    assert.equal(items[0].prims.truncated, true);
    assert.ok(items[0].prims.length <= 20000);
    assert.equal(items[1].prims.truncated, true);
    assert.equal(items[2].prims.length, 10);
    assert.equal(items[2].prims.truncated, undefined);
  } finally { Object.assign(TESS_LIMITS, saved); }
});

// ---------------------------------------------------------------- uzamsal ızgara (bozuk DWG: dwg-wasm:9:79)

test('SpatialGrid: 1e20 mertebesinde koordinatlı nesne sonsuz döngü / bellek taşması yapmaz ("big" kümesine gider)', async () => {
  const { SpatialGrid } = await import('../src/document.js');
  const g = new SpatialGrid(100);
  const it = { id: 1, bbox: [1e20, 1e20, 1e20 + 1, 1e20 + 1] };
  quick(500, () => g.add(it));
  assert.equal(it.cells, 'big');
  const items = new Map([[1, it], [2, { id: 2 }]]);
  assert.equal(quick(500, () => g.query(1e20, 1e20, 1e20 + 10, 1e20 + 10, items)).size, 2);
  const doc = new CadDocument();
  quick(3000, () => doc.loadNative({ format: 'voltcad', version: 2, uid: 'u', units: 4, layers: [], blocks: [], entities: [{ type: 'LINE', layer: '0', startPoint: { x: 1e20, y: -3e21 }, endPoint: { x: 1e20 + 5, y: -3e21 } }] }, 'g.vcad'));
  assert.equal(doc.items.size, 1);
});
