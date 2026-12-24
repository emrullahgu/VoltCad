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
import { TESS_LIMITS, tess, newTessPass, I } from '../src/geometry.js';
import { CadDocument } from '../src/document.js';
import { arcSweep } from '../src/qprops.js';
import { protoNames, lyingZip, nestedMappedIfc } from './fuzz/targets.mjs';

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
  const bad = [], onBadCrc = (n) => bad.push(n); // boyutu yalan girdinin sağlaması da tutmaz: varsayılan olarak hata (r6)
  assert.equal(unzipLimited(lyingZip('a.bin', 1 << 20, 10), { onBadCrc })['a.bin'].length, 10);
  assert.equal(unzipLimited(lyingZip('a.bin', 1 << 20, 0), { onBadCrc })['a.bin'].length, 0);
  assert.deepEqual(bad, ['a.bin', 'a.bin']);
  assert.throws(() => unzipLimited(lyingZip('a.bin', 1 << 20, 10)), /bozuk/);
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
  Object.assign(TESS_LIMITS, { ref: 20000 });
  try {
    const blocks = [];
    for (let b = 0; b < 16; b++) blocks.push({ name: `B${b}`, basePoint: { x: 0, y: 0 }, entities: b === 15 ? [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } }] : Array.from({ length: 10 }, (_, k) => ({ type: 'INSERT', layer: '0', name: `B${b + 1}`, insertionPoint: { x: k, y: 0 } })) });
    const entities = [{ type: 'INSERT', layer: '0', name: 'B0', insertionPoint: { x: 0, y: 0 } },
      { type: 'INSERT', layer: '0', name: 'B15', insertionPoint: { x: 0, y: 0 }, columnCount: 32767, rowCount: 32767, columnSpacing: 1, rowSpacing: 1 },
      { type: 'INSERT', layer: '0', name: 'B14', insertionPoint: { x: 0, y: 0 } }]; // normal: 10 ilkel
    const doc = new CadDocument();
    quick(5000, () => doc.loadNative({ format: 'voltcad', version: 2, uid: 'u', units: 4, layers: [], blocks, entities }, 'b.vcad'));
    const items = [...doc.items.values()];
    assert.equal(doc.truncated.has(items[0]), true);
    assert.ok(items[0].prims.length <= 20000);
    assert.equal(doc.truncated.has(items[1]), true);
    assert.ok(items[1].prims.length <= 20000);
    assert.equal(items[2].prims.length, 10);
    assert.equal(doc.truncated.has(items[2]), false);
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
  assert.deepEqual(a, { db: { entities: [1, 2, 4] }, skipped: 1, damaged: 0 });
  const cyc = convertHardened(mk({ get_next_owned_entity: () => 2 }), 1); // 1 → 2 → 2 → 2 …
  assert.ok(cyc.db.entities.length <= 6 && cyc.skipped === 1);
  const big = convertHardened(mk({ convert() { return { a: this.dwg_ptr_to_point4d_array(0, 1744969730), b: this.dwg_ptr_to_point4d_array(8, 1744969730), c: this.dwg_ptr_to_point4d_array(8, 2).length }; } }), 1);
  assert.deepEqual(big.db, { a: [], b: [], c: 2 });
  assert.equal(big.skipped, 0);
  assert.equal(big.damaged, 1); // varlık dışında okunan dizi: okuyucu başına bir
  // iki varlığın dizisi okunamadı (dev boy / boş işaretçi) → ikisi de bildirilir; n = 0 ve gradyan / kırpma matrisi hasar değildir
  const dmg = convertHardened(mk({ dwg_ptr_to_double_array: () => [1], dwg_ptr_to_hatch_gradient_color_array: () => [], convert() {
    this.dwg_object_to_entity(1); this.dwg_ptr_to_point4d_array(8, 1744969730);
    this.dwg_object_to_entity(2); this.dwg_ptr_to_double_array(0, 7);
    this.dwg_object_to_entity(3); this.dwg_ptr_to_double_array(0, 0); this.dwg_ptr_to_double_array(0, 12); this.dwg_ptr_to_hatch_gradient_color_array(0, 2);
    return {};
  } }), 1);
  assert.deepEqual([dmg.skipped, dmg.damaged], [0, 2]);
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
  const { tess, newTessPass, fullTessPass, I } = await import('../src/geometry.js');
  const { openGuardMessages, showOpenGuard } = await import('../src/ext/openguard.js');
  const { truncationInfo } = await import('../src/drawlimit.js');
  const { writeDxf } = await import('../src/dxfwriter.js');
  const saved = { ...TESS_LIMITS };
  const line = (k) => ({ type: 'LINE', layer: '0', startPoint: { x: k, y: 0 }, endPoint: { x: k + 1, y: 1 } });
  const ins = (o = {}) => ({ type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 0, y: 0 }, ...o });
  try {
    Object.assign(TESS_LIMITS, { ref: 1000, doc: 250, rest: 20, explode: 1000 });
    const doc = new CadDocument();
    doc.loadNative({ format: 'voltcad', version: 2, uid: 'u', units: 4, layers: [], blocks: [{ name: 'B', basePoint: { x: 0, y: 0 }, entities: Array.from({ length: 100 }, (_, k) => line(k)) }, { name: 'C', basePoint: { x: 0, y: 0 }, entities: [ins()] }], entities: [ins(), ins(), ins({ name: 'C' }), line(0), ins({ columnCount: 1, rowCount: 1 }), ins({ columnCount: 100, rowCount: 100, columnSpacing: 1 })] }, 'x.vcad');
    const its = [...doc.items.values()];
    assert.equal(its[1].prims.length, 100);
    assert.equal(its[3].prims.length, 1); // blok olmayan nesne hiç kısaltılmaz
    assert.equal(doc.truncated.has(its[5]), true);
    assert.ok(its[5].prims.length > 0 && its[5].prims.length <= 120);
    assert.ok(doc.tessUsed <= 250);
    assert.equal(doc.toNative().entities.length, 6); // nesneler tam
    // tek uyarı: kesilen başvurular yalnız tesslimit şeridinde, okuma kaybı yalnız openguard'da bildirilir
    assert.equal(truncationInfo([doc]).n, doc.truncated.size);
    assert.deepEqual(openGuardMessages({ warnings: [] }), []);
    const msgs = openGuardMessages({ warnings: [{ code: 'badEntity', n: 3 }, { code: 'badArray', n: 2 }] });
    assert.equal(msgs.length, 2);
    // ileti kutusu tek yuvalı: bütün iletiler tek bildirimde, veri kaybı başta
    let slot = null, n = 0;
    showOpenGuard(msgs, { toast: (m) => { slot = m; n++; } });
    assert.equal(n, 1);
    assert.ok(slot.startsWith(msgs[0]) && slot.endsWith(msgs[1]));
    // diyalog varsa veri kaybı diyalogda (kapatılana kadar durur)
    const shown = [];
    const H = { toast: (m) => shown.push(['toast', m]), h: (tag, a, ...c) => ({ tag, c }), openDlg: (b) => { const els = []; b({ append: (...x) => els.push(...x) }, () => {}, () => {}); shown.push(['dlg', els]); } };
    showOpenGuard(msgs, H);
    showOpenGuard([], H);
    assert.deepEqual(shown.map((x) => x[0]), ['dlg']);
    assert.deepEqual(shown[0][1].filter((x) => x.tag === 'p').map((x) => x.c[0]), msgs);
    assert.equal(explodeEntity(doc, its[5].e), null);
    assert.equal(explodeEntity(doc, { ...its[5].e, yScale: 2 }), null);
    assert.equal(explodeEntity(doc, its[0].e).length, 100);
    const all = [], full = fullTessPass();
    tess(its[5].e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, pass: full }, all);
    assert.equal(all.length, 1e6);
    assert.equal(full.truncated, false);
    const cut = newTessPass(), few = [];
    tess(its[5].e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, pass: cut }, few);
    assert.equal(cut.truncated, true);
    // yazım: bloğu patlatılarak yazılan ölçü görünüm bütçesinden bağımsız tam yazılır
    const w = new CadDocument();
    w.blocks.set('*D1', { name: '*D1', basePoint: { x: 0, y: 0 }, entities: Array.from({ length: 3000 }, (_, k) => line(k)) });
    const [did] = w.addEntities('ölçü', [{ type: 'DIMENSION', layer: '0', name: '*D1', definitionPoint: { x: 0, y: 0 } }]);
    assert.equal(w.truncated.has(w.items.get(did)), true);
    assert.ok((writeDxf(w).match(/\nLINE\r?\n/g) || []).length >= 3000);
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

// ---------------------------------------------------------------- inceleme bulguları (p2/u7-fuzz-fix)

test('SpatialGrid: UTM / ITRF koordinatlı küçük saha dizinli kalır (metre ve mm; "big" boş, sorgu az aday döndürür)', () => {
  for (const [k, w] of [[1, 100], [1, 300], [1000, 300]]) {
    const doc = new CadDocument();
    const N = 3000, entities = [];
    for (let i = 0; i < N; i++) { const x = (500000 + ((i * 7919) % 1000) / 1000 * w) * k, y = (4500000 + ((i * 104729) % 997) / 997 * w) * k; entities.push({ type: 'LINE', layer: '0', startPoint: { x, y }, endPoint: { x: x + 0.5 * k, y: y + 0.5 * k } }); }
    doc.loadNative({ format: 'voltcad', version: 2, uid: 'u', units: 6, layers: [], blocks: [], entities }, 'utm.vcad');
    assert.equal(doc.grid.big.size, 0);
    const p = entities[1234].startPoint, r = 0.2 * k;
    const got = doc.query(p.x - r, p.y - r, p.x + r, p.y + r);
    assert.ok(got.has(doc.order[1234]));
    assert.ok(got.size < 60, `${got.size} aday`);
  }
});

/** düzey × fan iç içe blok; en içteki blok leaf nesnelerini taşır */
const nested = (levels, fan, leaf) => Array.from({ length: levels + 1 }, (_, b) => ({ name: `B${b}`, basePoint: { x: 0, y: 0 }, entities: b === levels ? leaf : Array.from({ length: fan }, (_, k) => ({ type: 'INSERT', layer: '0', name: `B${b + 1}`, insertionPoint: { x: k, y: 0 } })) }));
const LINE = { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } };

test('blok bütçesi: hiç ilkel üretmeyen iç içe bloklar da belge genelinde sınırlanır (ana yol, işçi paketleyici, tek işlem)', async () => {
  const { packGeometry, attachPrebuilt, releasePrebuilt } = await import('../src/perfworker.js');
  const saved = { ...TESS_LIMITS };
  Object.assign(TESS_LIMITS, { ref: 40000, doc: 120000 });
  try {
    for (const leaf of [[], [{ ...LINE, isVisible: false }]]) {
      const blocks = nested(11, 10, leaf);
      const entities = Array.from({ length: 3000 }, () => ({ type: 'INSERT', layer: '0', name: 'B0', insertionPoint: { x: 0, y: 0 } }));
      entities.push({ ...LINE });
      const doc = new CadDocument();
      quick(5000, () => doc.loadNative({ format: 'voltcad', version: 2, uid: 'u', units: 4, layers: [], blocks, entities }, 'e.vcad')); // sınırsız: 3000 × 40 000 ziyaret
      const its = [...doc.items.values()];
      assert.ok(its.slice(0, 3000).every((it) => doc.truncated.has(it)));
      assert.ok(doc.tessUsed <= 120000, `${doc.tessUsed} ziyaret`);
      assert.equal(its[3000].prims.length, 1);
      assert.equal(doc.toNative().entities.length, 3001);
      quick(5000, () => doc.commit('taşı', its.slice(0, 3000).map((it) => ({ id: it.id, before: it.e, after: structuredClone(it.e) }))));
      assert.ok(doc.tessUsed <= 120000);
      const db = () => ({ header: {}, layers: [], blocks, entities: entities.map((e) => ({ ...e })) });
      const { g } = quick(5000, () => packGeometry(db()));
      assert.equal(g.failed, 0);
      // işçi ve ana iş parçacığı aynı sonucu verir: ilkel, harcama, kesilme işareti
      const a = new CadDocument(), b = new CadDocument(), d = db();
      a.load(db(), 'e.dxf');
      assert.ok(attachPrebuilt(d, g));
      try { b.load(d, 'e.dxf'); } finally { releasePrebuilt(); }
      const sum = (x) => [...x.items.values()].map((it) => [it.prims.length, it.cost || 0, x.truncated.has(it)]);
      assert.deepEqual(sum(b), sum(a));
      assert.equal(b.tessUsed, a.tessUsed);
      assert.equal(b.truncated.size, 3000);
    }
  } finally { Object.assign(TESS_LIMITS, saved); }
});

test('blok bütçesi: çok ilkelli / çok noktalı yaprak da birim harcar; harcama silinince geri verilir; bütçe sonrası başvuru boş kalmaz', async () => {
  const saved = { ...TESS_LIMITS };
  Object.assign(TESS_LIMITS, { ref: 50000, doc: 200000 });
  try {
    const poly = { type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: Array.from({ length: 6400 }, (_, k) => ({ x: k, y: k % 7 })) }; // ~533 birim, 1 ilkel
    const blocks = [{ name: 'P', basePoint: { x: 0, y: 0 }, entities: [poly] }];
    const g = { columnCount: 1000, rowCount: 1000, columnSpacing: 1, rowSpacing: 1 };
    const doc = new CadDocument();
    quick(8000, () => doc.load({ header: {}, layers: [], blocks, entities: Array.from({ length: 20 }, () => ({ type: 'INSERT', layer: '0', name: 'P', insertionPoint: { x: 0, y: 0 }, ...g })) }, 'p.dxf'));
    const its = [...doc.items.values()];
    const pts = its.reduce((s, it) => s + it.prims.reduce((a, p) => a + p.pts.length / 2, 0), 0);
    assert.ok(pts <= 200000 * 12 + 20 * 6400, `${pts} nokta`); // sınırsız: 1,3e11; her başvuru en çok bir ilkel taşar
    assert.equal(doc.truncated.size, 20);
    assert.ok(its.every((it) => it.prims.length > 0), 'yedek pay: görünüm tümden boş kalmaz');
    assert.ok(doc.tessUsed <= 200000);
    // tek tek düzenleme ortak bütçeyi şişirmez, silme tamamını geri verir
    for (let k = 0; k < 3; k++) doc.commit('taşı', its.map((it) => ({ id: it.id, before: it.e, after: structuredClone(it.e) })));
    assert.ok(doc.tessUsed <= 200000);
    doc.commit('sil', its.map((it) => ({ id: it.id, before: it.e, after: null })));
    assert.equal(doc.tessUsed, 0);
    assert.equal(doc.truncated.size, 0);
    doc.undo();
    assert.ok(doc.tessUsed > 0 && doc.tessUsed <= 200000);
    assert.equal(doc.truncated.size, 20);
  } finally { Object.assign(TESS_LIMITS, saved); }
});

test('3B: dev MINSERT, iç içe ve boş bloklar collect3D belleğini / süresini tüketmez; olağan nesneler tam kalır', async () => {
  const { collect3D, VIEW3D_LIMITS } = await import('../src/view3d.js');
  const { cutNote3D } = await import('../src/model3d.js');
  const mk = (blocks, entities) => { const d = new CadDocument(); for (const b of blocks) d.blocks.set(b.name, b); entities.forEach((e, i) => { d.items.set(i + 1, { id: i + 1, e, prims: [], bbox: null }); d.order.push(i + 1); }); return d; };
  const ins = (name, o = {}) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x: 0, y: 0, z: 0 }, ...o });
  const col = () => 'k';
  const saved = { ...VIEW3D_LIMITS };
  Object.assign(VIEW3D_LIMITS, { visits: 50000, parts: 100000, docVisits: 200000, docParts: 300000 });
  try {
    const dim = { type: 'DIMENSION', layer: '0', name: 'B0', definitionPoint: { x: 0, y: 0 } };
    const big = { columnCount: 32767, rowCount: 32767, columnSpacing: 1, rowSpacing: 1 };
    for (const [blocks, e] of [[nested(0, 1, [LINE]), ins('B0', big)], [nested(0, 1, []), ins('B0', big)], [nested(11, 10, [LINE]), ins('B0')], [nested(11, 10, []), ins('B0', { zScale: 2 })], [nested(11, 10, [LINE]), dim]]) {
      const d = mk(blocks, [e, LINE, ins('N')]);
      d.blocks.set('N', { name: 'N', basePoint: { x: 0, y: 0 }, entities: [LINE, LINE, LINE] });
      const r = quick(5000, () => collect3D(d, col));
      assert.equal(r.stats.truncated, 1);
      assert.ok(r.stats.segs >= 4 && r.stats.segs <= 100000 + 10, String(r.stats.segs));
      assert.match(cutNote3D(r.stats), /1/);
    }
    // binlerce ekleme: belge toplamı da sınırlı
    const many = quick(8000, () => collect3D(mk(nested(11, 10, []), Array.from({ length: 2000 }, () => ins('B0'))), col));
    assert.equal(many.stats.truncated, 2000);
  } finally { Object.assign(VIEW3D_LIMITS, saved); }
  const ok = collect3D(mk(nested(2, 10, [LINE]), [ins('B0')]), col);
  assert.equal(ok.stats.segs, 100);
  assert.equal(ok.stats.truncated, 0);
  assert.equal(cutNote3D(ok.stats), '');
});

/** 63 köşeli açık polyline */
const poly63 = { type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: Array.from({ length: 63 }, (_, k) => ({ x: k + 0.5, y: k % 7 })) };
const grid1000 = { columnCount: 1000, rowCount: 1000, columnSpacing: 1, rowSpacing: 1 };
const ptsOf = (prims) => prims.reduce((s, p) => s + (p.pts ? p.pts.length / 2 : 0), 0);

test('blok bütçesi: gerçek sınırlarla kısa polyline dizisi de nokta belleğini sınırlar; olağan diziler tam kalır', () => {
  const ref = (e, blocks) => { const pass = newTessPass(), out = []; tess({ type: 'INSERT', layer: '0', name: 'P', insertionPoint: { x: 0, y: 0 }, ...e }, { m: I, layer: null, color: null, blocks: new Map([['P', { name: 'P', basePoint: { x: 0, y: 0 }, entities: blocks }]]), depth: 0, pass }, out); return { pass, out }; };
  const a = ref(grid1000, [poly63]); // önceden 63 M nokta (1 GB) ve kesilme bildirimi yok
  assert.equal(a.pass.truncated, true);
  assert.ok(ptsOf(a.out) <= TESS_LIMITS.ref * 12, `${ptsOf(a.out)} nokta`);
  // yazı da veri yüküdür
  const long = ref({ columnCount: 1000, rowCount: 100 }, [{ type: 'TEXT', layer: '0', text: 'x'.repeat(16000), textHeight: 1, startPoint: { x: 0, y: 0 } }]);
  assert.equal(long.pass.truncated, true);
  // 1 M çizgi ya da dikdörtgen, 200 bin çember: tam
  const rect = { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => ({ x, y })) };
  for (const [g, ents, n] of [[grid1000, [LINE], 1e6], [grid1000, [rect], 1e6], [{ ...grid1000, columnCount: 400, rowCount: 500 }, [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 1 }], 200000]]) {
    const r = ref(g, ents);
    assert.equal(r.out.length, n);
    assert.equal(r.pass.truncated, false);
  }
});

test('3B: blok içerikli MLEADER belge toplamına girer; ölçü bloğundaki dev polyline dizisi parça sınırında durur', async () => {
  const { collect3D, VIEW3D_LIMITS } = await import('../src/view3d.js');
  const mk = (blocks, entities) => { const d = new CadDocument(); for (const b of blocks) d.blocks.set(b.name, b); entities.forEach((e, i) => { d.items.set(i + 1, { id: i + 1, e, prims: [], bbox: null }); d.order.push(i + 1); }); return d; };
  const col = () => 'k';
  const lead = { type: 'MULTILEADER', layer: '0', leaderSections: [{ leaderLines: [{ vertices: [{ x: 0, y: 0 }] }], lastLeaderLinePoint: { x: 5, y: 5 } }] };
  const ml = (name) => ({ ...lead, _ml: { ins: { name, insertionPoint: { x: 0, y: 0 } } } });
  // gerçek sınırlar: DIMENSION → 1000 × 1000 MINSERT → 63 köşeli polyline (önceden RangeError: Invalid array length)
  const D = [{ name: 'D', basePoint: { x: 0, y: 0 }, entities: [{ type: 'INSERT', layer: '0', name: 'P', insertionPoint: { x: 0, y: 0 }, ...grid1000 }] }, { name: 'P', basePoint: { x: 0, y: 0 }, entities: [poly63] }];
  const dim = { type: 'DIMENSION', layer: '0', name: 'D', definitionPoint: { x: 0, y: 0 } };
  for (const e of [dim, ml('D')]) {
    const r = quick(20000, () => collect3D(mk(D, [e, LINE]), col));
    assert.equal(r.stats.truncated, 1);
    assert.ok(r.stats.segs > 1e6 && r.stats.segs <= VIEW3D_LIMITS.parts + 64, String(r.stats.segs));
  }
  const saved = { ...VIEW3D_LIMITS };
  Object.assign(VIEW3D_LIMITS, { visits: 50000, parts: 40000, docVisits: 200000, docParts: 100000 });
  try {
    const r = quick(8000, () => collect3D(mk(nested(11, 8, [LINE]), Array.from({ length: 200 }, () => ml('B0'))), col));
    assert.equal(r.stats.truncated, 200);
    assert.ok(r.stats.segs <= 100000 + 200, String(r.stats.segs)); // önceden gösterge sayısıyla doğrusal: 200 × 50000
    // bütçe bittikten sonra kendi verisinden çizilen nesneler (bloksuz gösterge, yerel ölçü) tam kalır
    const nat = { type: 'DIMENSION', layer: '0', _native: true, subDefinitionPoint1: { x: 0, y: 0 }, subDefinitionPoint2: { x: 10, y: 0 }, definitionPoint: { x: 10, y: 5 }, textPoint: { x: 5, y: 5 }, measurement: 10 };
    const one = collect3D(mk([], [lead, nat]), col).stats.segs;
    assert.ok(one > 4);
    const bombs = Array.from({ length: 200 }, () => ({ type: 'INSERT', layer: '0', name: 'B0', insertionPoint: { x: 0, y: 0 } }));
    const b0 = collect3D(mk(nested(11, 8, [LINE]), bombs), col), b1 = collect3D(mk(nested(11, 8, [LINE]), [...bombs, lead, nat]), col);
    assert.equal(b1.stats.segs - b0.stats.segs, one);
    assert.equal(b1.stats.truncated, 200);
  } finally { Object.assign(VIEW3D_LIMITS, saved); }
});

test('IFC: iç içe IfcMappedItem / UNION / bileşik profil bombası sınırlı sürede kesilir ve bildirilir; olağan eleman tam kalır', async () => {
  const { GEOM_LIMITS } = await import('../src/ifc/geom.js');
  const saved = { ...GEOM_LIMITS };
  Object.assign(GEOM_LIMITS, { work: 400000, modelWork: 2000000, perEntity: 0 });
  try {
    for (const kind of ['map', 'union', 'profile', 'derived', 'curve']) {
      const W = quick(6000, () => loadIfc(nestedMappedIfc({ kind, levels: 15, fan: 10, products: 30 })));
      assert.equal(W.summary.stats.truncated, 30, kind);
      const last = W.elements.at(-1); // tek IfcBlock taşıyan olağan eleman
      assert.equal(last.n, 12, kind);
    }
  } finally { Object.assign(GEOM_LIMITS, saved); }
  const W = quick(8000, () => loadIfc(nestedMappedIfc({ levels: 16, fan: 10 }))); // gerçek sınırlarla
  assert.equal(W.summary.stats.truncated, 1);
  const ok = loadIfc(nestedMappedIfc({ levels: 2, fan: 5 }));
  assert.equal(ok.elements[0].n, 25 * 12);
  assert.equal(ok.summary.stats.truncated, undefined);
});

test('IDS: üstel geri izlemeli desen askıda kalmaz; bütçe aşılırsa belirtim "değerlendirilemedi" olur', async () => {
  const ids = await import('../src/ifc/ids.js');
  const { compilePattern, PatternBudgetError } = await import('../src/ifc/xsdpattern.js');
  quick(500, () => {
    assert.equal(ids.matchValue({ pattern: ['(a+)+b'] }, 'a'.repeat(5000)), false);
    assert.equal(ids.matchValue({ pattern: ['(a+)+b'] }, 'a'.repeat(5000) + 'b'), true);
    assert.equal(ids.matchValue({ pattern: ['(a|a)*(a|aa)+c'] }, 'a'.repeat(2000)), false);
  });
  assert.throws(() => compilePattern('(a?){900}b').test('a'.repeat(5000), { steps: 100000 }), PatternBudgetError);
  for (const p of ['((a{1000}){1000}){1000}', '((){1000}){1000}', '('.repeat(5000), 'a{2,1}', '[z-a]', '(?=a)b', '(a)\\1', 'a**', '[a', '\\', 'a)', '\\p{Yok}']) assert.equal(quick(500, () => compilePattern(p)), null, p.slice(0, 20));
  const xml = (p) => `<ids xmlns:xs="http://www.w3.org/2001/XMLSchema"><info><title>t</title></info><specifications><specification name="a" ifcVersion="IFC4"><applicability minOccurs="1"><entity><name><simpleValue>IFCBUILDINGSTOREY</simpleValue></name></entity></applicability><requirements><attribute><name><simpleValue>Name</simpleValue></name><value><xs:restriction base="xs:string"><xs:pattern value="${p}"/></xs:restriction></value></attribute></requirements></specification></specifications></ids>`;
  const { text } = sampleIfc();
  assert.equal(ids.validateIds(xml('.*'), text).specs[0].status, 'pass');
  assert.equal(ids.validateIds(xml('.{1,20}Q'), text).specs[0].status, 'fail');
  assert.equal(ids.validateIds(xml('.{1,21}Q'), text, { patternBudget: 3 }).specs[0].status, 'skip'); // yarım sonuç verilmez
  assert.equal(ids.validateIds(xml('(?=x)x'), text).specs[0].status, 'skip');
});

test('XSD deseni: JavaScript RegExp ile aynı sonuç (rastgele desen × metin); XSD\'ye özgü \\i \\c ve sınıf çıkarma', async () => {
  const { compilePattern } = await import('../src/ifc/xsdpattern.js');
  const { rng } = await import('./fuzz/lib.mjs');
  const r = rng(20261223);
  const atom = (d) => { const k = r.int(d > 2 ? 7 : 9); return k < 3 ? r.pick(['a', 'b', '1', '-', 'ç', '/']) : k === 3 ? '.' : k === 4 ? r.pick(['[ab]', '[^a]', '[a-c1]', '[-a]', '[a-]', '[\\]\\-b]', '[\\d_]', '[^\\s\\d]', '[.]']) : k === 5 ? r.pick(['\\d', '\\w', '\\D', '\\s', '\\.', '\\p{Lu}', '\\P{L}']) : k === 6 ? r.pick(['^', '$', 'A']) : `(${expr(d + 1)})`; };
  const expr = (d) => Array.from({ length: 1 + r.int(2) }, () => Array.from({ length: r.int(4) }, () => { const a = atom(d); return a === '^' || a === '$' ? a : a + (r.chance(0.4) ? r.pick(['?', '*', '+', '{2}', '{1,}', '{0,2}', '+?']) : ''); }).join('')).join('|');
  let n = 0;
  for (let i = 0; i < 3000; i++) {
    const p = expr(0);
    let re = null;
    try { re = new RegExp(`^(?:${p})$`, 'u'); } catch { /* geçersiz */ }
    const c = compilePattern(p);
    assert.equal(!!c, !!re, p);
    if (!re) continue;
    for (let j = 0; j < 6; j++) { const s = Array.from({ length: r.int(6) }, () => r.pick(['a', 'b', '1', '-', 'ç', '/', 'A', ' ', '.', '\n', '😀'])).join(''); assert.equal(c.test(s), re.test(s), `${p} × ${JSON.stringify(s)}`); n++; }
  }
  assert.ok(n > 10000);
  const m = (p, s) => compilePattern(p).test(s);
  assert.ok(m('\\i\\c*', 'Pset_a-1') && !m('\\i\\c*', '1a') && m('\\I', '1') && m('[\\i\\d]+', 'a1') && m('[\\C]', ' ') && !m('[\\C]', 'a'));
  assert.ok(m('[a-z-[aeiou]]+', 'xyz') && !m('[a-z-[aeiou]]+', 'xaz') && m('TP\\-\\d+', 'TP-12'));
});

// ---------------------------------------------------------------- ikinci hedef kümesi (tests/fuzz/targets2.mjs)

test('SHX: ardışık 14 (dikey koşul) dizisi yığını taşırmaz; çok noktalı glif × uzun yazı bellek tüketmez', async () => {
  const { encodeShx } = await import('../src/shx/encode.js');
  const { parseShx, decodeShape } = await import('../src/shx/parse.js');
  const { layoutWith, LAYOUT_MAX_POINTS } = await import('../src/shx/registry.js');
  const f = parseShx(encodeShx({ kind: 'shapes', name: 'F', above: 6, shapes: [
    { code: 65, spec: new Array(65000).fill(14) },
    { code: 66, spec: [14, 14, 8, 5, 5, 0x20] }, // iki 14 + (8 dx dy) atlanır, sonra 2 birim sağa
    { code: 67, spec: new Array(50000).fill(0x10) }] }));
  assert.deepEqual(quick(2000, () => decodeShape(f, 65)).paths, []);
  assert.deepEqual(decodeShape(f, 66).adv, [2, 0]);
  const L = quick(5000, () => layoutWith(f, null, 'C'.repeat(20000)));
  assert.ok(L.paths.reduce((s, p) => s + p.length / 2, 0) <= LAYOUT_MAX_POINTS);
  assert.equal(L.width, 20000 * decodeShape(f, 67).adv[0]); // ilerleme (hizalama) doğru kalır
});

test('TTF: çakışan cmap aralıkları askıda kalmaz; aynı baytları gösteren glifler gigabayt ayırmaz', async () => {
  const { parseTTF, writeSfnt } = await import('../src/ttf.js');
  const { makeTestFont } = await import('./_ttf-fixture.js');
  const src = parseTTF(makeTestFont());
  const T = Object.fromEntries(Object.entries(src.tables).map(([k, t]) => [k, src.bytes.slice(t.offset, t.offset + t.length)]));
  const cmap = (fmt, n) => { // n adet tam aralıklı grup
    const b = new Uint8Array(fmt === 12 ? 28 + n * 12 : 12 + 16 + n * 8), v = new DataView(b.buffer);
    v.setUint16(2, 1); v.setUint16(4, 3); v.setUint16(6, fmt === 12 ? 10 : 1); v.setUint32(8, 12); v.setUint16(12, fmt);
    if (fmt === 12) { v.setUint32(24, n); for (let i = 0; i < n; i++) { v.setUint32(28 + i * 12, 0); v.setUint32(32 + i * 12, 0xffffffff); v.setUint32(36 + i * 12, 1); } } else { v.setUint16(18, n * 2); for (let i = 0; i < n; i++) v.setUint16(26 + i * 2, 0xfffe); }
    return b;
  };
  for (const [fmt, n] of [[12, 20000], [4, 20000]]) quick(3000, () => parseTTF(writeSfnt({ ...T, cmap: cmap(fmt, n) })));
  const N = 65000, big = new Uint8Array(1 << 20), loca = new Uint8Array((N + 1) * 4), lv = new DataView(loca.buffer), head = T.head.slice(), maxp = T.maxp.slice();
  for (let i = 1; i <= N; i += 2) lv.setUint32(i * 4, big.length); // 0, 1 MB, 0, 1 MB … → her ikinci glif tüm tablo
  new DataView(head.buffer).setInt16(50, 1); new DataView(maxp.buffer).setUint16(4, N);
  const f = parseTTF(writeSfnt({ ...T, head, maxp, loca, glyf: big }));
  assert.throws(() => quick(3000, () => f.subset(new Set(Array.from({ length: N }, (_, i) => i)))), /tutarsız/);
});

test('Yay özellikleri: dosyadan gelen dev açı arcSweep döngüsünü kilitlemez', () => {
  for (const [startAngle, endAngle] of [[0, -3.3e22], [3.3e22, 0], [0, 1e300], [0, Infinity]]) {
    const s = quick(200, () => arcSweep({ startAngle, endAngle }));
    assert.ok(s > 0 && s <= Math.PI * 2 + 1e-9, `${startAngle}..${endAngle}: ${s}`);
  }
  assert.equal(arcSweep({ startAngle: 0, endAngle: 1 }), 1);
});
