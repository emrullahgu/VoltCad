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
import { decompress2004, parseR2004, pageChecksum, R2004_MAX_BYTES } from '../src/dwg/inplace/r2004file.js';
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
  assert.equal(quick(200, () => pageChecksum(0, new Uint8Array(64), 0, 4e9)), pageChecksum(0, new Uint8Array(64))); // bozuk csize dosya sonunda durur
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

// ---------------------------------------------------------------- dev açı (bozuk DWG: dwg-wasm:101:205)

test('açı: −3,3e22 bitiş açılı yay / elips hiçbir geometri yolunda sonsuz döngüye girmez; normal açı bit bit aynı', async () => {
  const { tameAngle } = await import('../src/angle.js');
  for (const a of [0, -1, 6.283185307179586, -999.5, 1000]) assert.equal(tameAngle(a), a);
  assert.equal(tameAngle(-Infinity), 0);
  assert.ok(Number.isNaN(tameAngle(NaN)));
  assert.ok(Math.abs(tameAngle(-3.3e22)) < 7);
  const arc = (endAngle, startAngle = 1) => ({ type: 'ARC', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 1, startAngle, endAngle });
  const { curveOf } = await import('../src/curves.js');
  const { arcSweep } = await import('../src/qprops.js');
  const { piecesOf } = await import('../src/modify.js');
  const { pathOfEntity } = await import('../src/model3d.js');
  const { arcGeomOf } = await import('../src/offset2d.js').then((m) => ({ arcGeomOf: m._internal.arcGeom || m.arcGeom }));
  for (const end of [-3.3059524784948504e22, 3.3e22, -Infinity, -1e300]) {
    quick(1000, () => {
      const doc = new CadDocument();
      doc.loadNative({ format: 'voltcad', version: 2, uid: 'u', units: 4, layers: [], blocks: [], entities: [arc(end), { ...arc(1, end) }, { type: 'ELLIPSE', layer: '0', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 2, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: end }] }, 'a.vcad');
      for (const it of doc.items.values()) assert.ok(it.prims.length >= 1);
      assert.ok(arcSweep(arc(end)) > 0);
      piecesOf(arc(end)); arcGeomOf?.(arc(end));
      assert.ok((pathOfEntity(arc(end))?.pts.length ?? 0) < 1000);
      curveOf({ type: 'ELLIPSE', center: { x: 0, y: 0 }, majorAxisEndPoint: { x: 2, y: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: end });
    });
  }
});

test('ızgara çizimi: 1e20 merkezli görünümde sonsuz döngü yok', async () => {
  const { Renderer } = await import('../src/renderer.js');
  let n = 0;
  const ctx = new Proxy({}, { get: () => () => { if (++n > 5000) throw new Error('çok fazla çizgi'); }, set: () => true });
  quick(1000, () => Renderer.prototype.drawGrid.call({}, ctx, 800, 600, { cx: 1e20, cy: 1e20, s: 10 }, true));
  assert.equal(n, 0);
  Renderer.prototype.drawGrid.call({}, ctx, 800, 600, { cx: 0, cy: 0, s: 1 }, true);
  assert.ok(n > 10); // normal görünümde ızgara çizilir
});

// ---------------------------------------------------------------- LibreDWG sarmalayıcısı

test('DWG sarmalayıcı: tek bozuk varlık açılışı düşürmez; döngüsel sahiplik zinciri ve dev dizi boyu sınırlanır', async () => {
  const { convertHardened } = await import('../src/dwg/hardened.js');
  const mk = (over = {}) => ({
    dwg_get_num_objects: () => 5,
    dwg_object_to_entity: (p) => p,
    get_first_owned_entity: () => 1,
    get_next_owned_entity: (o, p) => (p < 4 ? p + 1 : 0),
    dwg_ptr_to_point4d_array: (p, n) => { assert.ok(n < 100, 'dev dizi WASM\'a iletilmemeli'); return Array.from({ length: n }, () => ({})); },
    convert() {
      const out = [];
      for (let p = this.get_first_owned_entity(9); p; p = this.get_next_owned_entity(9, p)) { const e = this.dwg_object_to_entity(p); if (!e) continue; if (e === 3) undefined.map(); out.push(e); } // eslint-disable-line no-undef
      return { entities: out };
    },
    ...over,
  });
  const a = convertHardened(mk(), 1);
  assert.deepEqual(a, { db: { entities: [1, 2, 4] }, skipped: 1 });
  const cyc = convertHardened(mk({ get_next_owned_entity: () => 2 }), 1); // 1 → 2 → 2 → 2 …
  assert.ok(cyc.db.entities.length <= 6 && cyc.skipped === 1);
  const big = convertHardened(mk({ convert() { return { a: this.dwg_ptr_to_point4d_array(0, 1744969730), b: this.dwg_ptr_to_point4d_array(8, 1744969730), c: this.dwg_ptr_to_point4d_array(8, 2).length }; } }), 1);
  assert.deepEqual(big.db, { a: [], b: [], c: 2 });
  assert.throws(() => convertHardened(mk({ convert() { throw new TypeError('x'); } }), 1), /okunamadı/); // varlık dışı hata: anlaşılır ileti
});

test('ayrıştırma işçisi bekçisi: yanıtsız işçi sonlandırılır, istek hata alır, sonraki açılış yeni işçiyle yürür', async () => {
  const { createParserWorkerProxy, parseTimeoutSec } = await import('../src/mobile/parserguard.js');
  assert.ok(parseTimeoutSec(0) >= 180 && parseTimeoutSec(100 * 1048576) >= 1800);
  const workers = [];
  const spawn = () => { const w = { sent: [], dead: false, postMessage(m) { this.sent.push(m); }, terminate() { this.dead = true; } }; workers.push(w); return w; };
  const got = [];
  const p = createParserWorkerProxy({ spawn, timeoutSec: () => 0.03, tickMs: 10, timeoutError: () => 'süre' });
  p.onmessage = (ev) => got.push(ev.data);
  const wait = async (f) => { for (let i = 0; i < 300 && !f(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(f()); };
  p.postMessage({ id: 1, name: 'a.dxf', buffer: new ArrayBuffer(4) });
  p.postMessage({ id: 2, name: 'b.dxf', buffer: new ArrayBuffer(4) });
  await wait(() => got.length === 2);
  assert.deepEqual(got, [{ id: 1, ok: false, error: 'süre' }, { id: 2, ok: false, error: 'süre' }]);
  assert.equal(workers[0].dead, true);
  p.postMessage({ id: 3, name: 'c.dxf', buffer: new ArrayBuffer(4) });
  await wait(() => workers.length === 2 && workers[1].sent.length === 1);
  workers[1].onmessage({ data: { id: 3, ok: true, db: {} } });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(workers[1].dead, false); // yanıt verildi: bekçi durdu
  assert.equal(got.at(-1).ok, true);
  p.terminate();
});

// ---------------------------------------------------------------- blok bütçesi: veri kaybı yok

test('blok bütçesi: belge toplamı aşılınca yalnız görünüm kısalır; EXPLODE dev diziyi olduğu gibi bırakır; DXF yazımı kesilmez', async () => {
  const { explodeEntity } = await import('../src/modify.js');
  const { tess, tessLimit, I } = await import('../src/geometry.js');
  const { openGuardMessages } = await import('../src/ext/openguard.js');
  const saved = { ...TESS_LIMITS };
  const line = (k) => ({ type: 'LINE', layer: '0', startPoint: { x: k, y: 0 }, endPoint: { x: k + 1, y: 1 } });
  const ins = (o = {}) => ({ type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 0, y: 0 }, ...o });
  try {
    Object.assign(TESS_LIMITS, { prims: 1000, visits: 4000, doc: 150, rest: 20 });
    const doc = new CadDocument();
    doc.loadNative({ format: 'voltcad', version: 2, uid: 'u', units: 4, layers: [], blocks: [{ name: 'B', basePoint: { x: 0, y: 0 }, entities: Array.from({ length: 100 }, (_, k) => line(k)) }, { name: 'C', basePoint: { x: 0, y: 0 }, entities: [ins()] }], entities: [ins(), ins(), ins({ name: 'C' }), line(0), ins({ columnCount: 1, rowCount: 1 }), ins({ columnCount: 100, rowCount: 100, columnSpacing: 1 })] }, 'x.vcad');
    const its = [...doc.items.values()];
    assert.equal(its[1].prims.length, 100);
    assert.equal(its[3].prims.length, 1); // blok olmayan nesne hiç kısaltılmaz
    assert.equal(its[5].prims.truncated, true);
    assert.ok(its[5].prims.length <= 120);
    assert.equal(doc.toNative().entities.length, 6); // nesneler tam
    assert.equal(openGuardMessages({ warnings: [{ code: 'badEntity', n: 3 }] }, doc).length, 2);
    assert.equal(explodeEntity(doc, its[5].e), null);
    assert.equal(explodeEntity(doc, { ...its[5].e, yScale: 2 }), null);
    assert.equal(explodeEntity(doc, its[0].e).length, 100);
    const all = tessLimit([], Infinity);
    tess(its[5].e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0 }, all);
    assert.equal(all.length, 1e6);
    assert.equal(all.truncated, undefined);
  } finally { Object.assign(TESS_LIMITS, saved); }
});

// ---------------------------------------------------------------- karesel süre / seyrek ayırma / ilerlemeyen döngü

test('XLSX: her satırda yalnız XFD hücresi olan seyrek sayfa sütun dolgusuyla gigabaytlar ayırmaz', async () => {
  const z = await xlsxWithSheet((s) => s.replace(/<sheetData>[\s\S]*<\/sheetData>/, '<sheetData>' + Array.from({ length: 20000 }, (_, i) => `<row r="${i + 1}"><c r="XFD${i + 1}"><v>1</v></c></row>`).join('') + '</sheetData>'));
  assert.ok(z.length < 200000);
  assert.throws(() => quick(8000, () => readWorkbook(z)), /çok büyük/);
  const ok = await xlsxWithSheet((s) => s.replace('r="B2"', 'r="XFD2"'));
  assert.equal(readWorkbook(ok).sheets[0].rows[1].length, 16384); // tek geniş satır geçerli
});

test('karesel süre: kapanmamış XML yorumu / CDATA / DOCTYPE, bozuk STEP satırı, tırnaklı CSV, boş satırlı fotometri', async () => {
  const { parseStep: ps } = await import('../src/ifc/step.js');
  const prices = await import('../src/prices.js');
  const { parsePhotometry } = await import('../src/photometry.js');
  for (const tok of ['<!--', '<![CDATA[', '<?', '<!DOCTYPE', '<!DOCTYPE [']) quick(3000, () => parseXml(tok.repeat(100000)));
  quick(3000, () => ps("ISO-10303-21;\nHEADER;ENDSEC;\nDATA;\n" + '1;2;3\n'.repeat(60000)));
  quick(3000, () => ps('ISO-10303-21;\n' + ' DATA('.repeat(60000)));
  quick(3000, () => prices.parseCsv('<a b="'.repeat(60000)));
  quick(3000, () => { try { parsePhotometry('\r'.repeat(200000)); } catch (e) { assert.match(e.message, /EULUMDAT/); } });
  // davranış aynı kaldı
  const x = parseXml('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY b "c">]><a k="1"><!-- y --><b><![CDATA[<z>&]]></b>m&amp;n</a>');
  assert.deepEqual([x.children[0].attrs.k, x.children[0].children[0].text, x.children[0].text], ['1', '<z>&', 'm&n']);
  assert.deepEqual(prices.parseCsv('a; "x;y" ;"q""z"\n" ";b', ';'), [['a', 'x;y ', 'q"z'], [' ', 'b']]);
});

test('LISP: uzun tırnak zinciri yığını taşırmaz', () => {
  assert.throws(() => read("'".repeat(100000) + 'a'), (e) => e instanceof LispError);
  assert.equal(read("''a").length, 1);
});

test('IDS XML: "<a/b>" etiketi sonsuz döngü değil hata; aralık dışı karakter başvurusu RangeError atmaz', async () => {
  const ids = await import('../src/ifc/ids.js');
  assert.throws(() => ids.parseXml('<a><b/ue>x</b></a>'), /etiket/);
  assert.equal(ids.parseXml('<a>&#x110000;&#65;</a>').children[0].text, '&#x110000;A');
});

test('L3D: faceIndexEnd = 2147483647 milyarlarca tur dönmez', async () => {
  const { structureXml, boxObj } = await import('./gldf-fixtures.js');
  const { readL3d, buildMesh } = await import('../src/light/l3d.js');
  const xml = structureXml().replace('<FaceAssignment faceIndex="0"/>', '<FaceRangeAssignment faceIndexBegin="0" faceIndexEnd="2147483647"/>');
  assert.match(xml, /2147483647/);
  const id = /GeometryFileDefinition id="([^"]+)" filename="([^"]+)"/.exec(xml) || /id="([^"]+)"[^>]*filename="([^"]+)"/.exec(xml);
  const z = zipSync({ 'structure.xml': strToU8(xml), [`${id[1]}/${id[2]}`]: strToU8(boxObj({ mtl: false })) });
  quick(3000, () => buildMesh(readL3d(z)));
});
