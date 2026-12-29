// Deneysel DWG R2000 yazma: fikstür seti yeniden okumada nesne sayıları eşit; değer doğruluğu (DXF okuma ↔ DWG okuma);
// VoltCAD belgesine yeniden açma; katman bayrakları, XDATA, tutamaç çakışması; çatal WASM sözleşmesi ve geri dönüş.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { dxfToDwgR2000, lwIndex } from '../src/dwg/r2000.js';
import { writeDwgFromDxf, forkWrite, adaptFork } from '../src/dwg/pipeline.js';
import { expectedFromDxf, compareInventories, checkText, dxfNameOf } from '../src/dwg/selfcheck.js';
import { scanDxf } from '../src/dwg/dxfscan.js';
import { fixtureDoc } from './dwgwrite-fixture.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const read = (bytes, type) => {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const ptr = lib.dwg_read_data(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), type);
  assert.ok(ptr, 'LibreDWG okuyabilmeli');
  let ver = ''; try { ver = String(lib.dwg_get_version_type(ptr)?.hdr ?? ''); } catch { /* yok */ }
  const db = lib.convert(ptr); lib.dwg_free(ptr);
  return { db, ver };
};
const dxfBytes = (s) => new TextEncoder().encode(s);
const allEnts = (db) => { const m = new Map(); for (const e of db.entities) m.set(e.handle, e); for (const b of db.tables.BLOCK_RECORD.entries) for (const e of b.entities || []) m.set(e.handle, e); return m; };
const near = (a, b, msg, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(a)), `${msg}: ${a} ≠ ${b}`);
const nearPt = (a, b, msg) => { near(a.x, b.x, msg + '.x'); near(a.y, b.y, msg + '.y'); if (a.z != null || b.z != null) near(a.z || 0, b.z || 0, msg + '.z'); };

const DXF = writeDxf2004(fixtureDoc());
const RES = writeDwgFromDxf(DXF, { lib, dwgType: Dwg_File_Type.DWG });

test('fikstür seti: yeniden okumada tür sayıları, katmanlar, bloklar ve tutamaçlar eşit', () => {
  const c = RES.check;
  assert.equal(RES.writer, 'js-r2000');
  assert.ok(c.ok, checkText(RES));
  const types = Object.fromEntries(c.rows.map((r) => [r.type, r]));
  // istenen kapsam: çizgi, yay, polyline, blok+ATTRIB, MTEXT, patlatılmış ölçü (INSERT), HATCH, patlatılmış MLEADER (LEADER+MTEXT), VSOLID çokyüzlü (POLYLINE+VERTEX)
  for (const t of ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE', 'VERTEX', 'SEQEND', 'INSERT', 'ATTRIB', 'ATTDEF', 'MTEXT', 'TEXT', 'HATCH', 'LEADER', 'SOLID', 'POINT', 'ELLIPSE', 'SPLINE', '3DFACE', 'XLINE']) {
    assert.ok(types[t], `${t} fikstürde var`);
    assert.equal(types[t].actual, types[t].expected, `${t} sayısı`);
    assert.ok(types[t].actual > 0, `${t} yazıldı`);
  }
  assert.equal(types.HATCH.actual, 2); assert.equal(types.MTEXT.actual, 2); assert.equal(types.ATTRIB.actual, 1);
  assert.equal(c.layers.missing.length, 0); assert.ok(c.layers.actual >= 6);
  assert.equal(c.blocks.missing.length, 0);
  assert.equal(c.handles.kept, c.handles.expected); assert.ok(c.handles.expected > 50);
  assert.equal(RES.report.dimAsInsert, 1, 'ölçü blok eklemesi olarak (patlatılmış) yazıldı');
  assert.match(checkText(RES), /Öz denetim: GEÇTİ/);
});

test('sürüm R2000 (AC1015); başlık değerleri (INSUNITS, LTSCALE, EXTMIN/EXTMAX) korunur', () => {
  const { db, ver } = read(RES.bytes, Dwg_File_Type.DWG);
  assert.equal(ver, 'AC1015');
  assert.equal(RES.check.readError, 0, 'LibreDWG yeniden okumada hiçbir (kritik olmayan dahil) hata kodu vermez');
  assert.equal(RES.check.version, 'AC1015');
  const src = read(dxfBytes(DXF), Dwg_File_Type.DXF).db;
  assert.equal(db.header.INSUNITS, src.header.INSUNITS);
  near(db.header.LTSCALE, src.header.LTSCALE, 'LTSCALE');
  nearPt(db.header.EXTMIN, src.header.EXTMIN, 'EXTMIN'); nearPt(db.header.EXTMAX, src.header.EXTMAX, 'EXTMAX');
  assert.deepEqual((db.objects?.LAYOUT || []).map((l) => l.layoutName).sort(), (src.objects?.LAYOUT || []).map((l) => l.layoutName).sort());
});

test('değer doğruluğu: aynı DXF\'in LibreDWG DXF okuması ile yazılan DWG okuması varlık varlık eşleşir', () => {
  const A = allEnts(read(dxfBytes(DXF), Dwg_File_Type.DXF).db);
  const B = allEnts(read(RES.bytes, Dwg_File_Type.DWG).db);
  let checked = 0;
  for (const [h, a] of A) {
    const b = B.get(h);
    assert.ok(b, `${a.type} ${h} DWG'de var`);
    if (a.type === 'DIMENSION') { assert.equal(b.type, 'INSERT'); assert.equal(b.name, a.name); continue; }
    assert.equal(b.type, a.type, h);
    assert.equal(b.layer, a.layer, `${h} katman`);
    assert.equal(b.colorIndex, a.colorIndex, `${h} renk`);
    switch (a.type) {
      case 'LINE': nearPt(b.startPoint, a.startPoint, 'LINE başlangıç'); nearPt(b.endPoint, a.endPoint, 'LINE bitiş'); break;
      case 'ARC': near(b.radius, a.radius, 'yarıçap'); near(b.startAngle, a.startAngle, 'başlangıç açısı'); near(b.endAngle, a.endAngle, 'bitiş açısı'); nearPt(b.center, a.center, 'merkez'); break;
      case 'CIRCLE': near(b.radius, a.radius, 'yarıçap'); nearPt(b.center, a.center, 'merkez'); break;
      case 'LWPOLYLINE': assert.equal(b.vertices.length, a.vertices.length); a.vertices.forEach((v, i) => { nearPt(b.vertices[i], v, 'köşe'); near(b.vertices[i].bulge || 0, v.bulge || 0, 'bombe'); }); break;
      case 'MTEXT': assert.equal(b.text, a.text); near(b.textHeight, a.textHeight, 'yükseklik'); nearPt(b.insertionPoint, a.insertionPoint, 'konum'); break;
      case 'TEXT': assert.equal(b.text, a.text); near(b.textHeight, a.textHeight, 'yükseklik'); break;
      case 'INSERT': assert.equal(b.name, a.name); near(b.xScale, a.xScale, 'ölçek'); near(b.rotation, a.rotation, 'dönme'); nearPt(b.insertionPoint, a.insertionPoint, 'ekleme'); break;
      case 'HATCH': assert.equal(b.patternName, a.patternName); assert.equal(b.solidFill, a.solidFill); assert.equal(b.boundaryPaths.length, a.boundaryPaths.length); break;
      case 'ELLIPSE': near(b.axisRatio, a.axisRatio, 'oran'); nearPt(b.majorAxisEndPoint, a.majorAxisEndPoint, 'büyük eksen'); break;
      case 'SPLINE': assert.equal(b.numberOfControlPoints, a.numberOfControlPoints); assert.equal(b.degree, a.degree); break;
      case 'LEADER': assert.equal(b.vertices.length, a.vertices.length); b.vertices.forEach((v, i) => nearPt(v, a.vertices[i], 'öncü köşe')); assert.equal(b.styleName, a.styleName); break;
      case '3DFACE': for (const k of ['corner1', 'corner2', 'corner3', 'corner4']) nearPt(b[k], a[k], k); break;
      default: break;
    }
    checked++;
  }
  assert.ok(checked >= 25, `${checked} varlık karşılaştırıldı`);
  // ATTRIB metni Türkçe karakterleriyle
  const att = [...B.values()].find((e) => e.type === 'ATTRIB');
  assert.equal(att.text.text, 'S-12 ğüşİ'); assert.equal(att.tag, 'DEVRE');
  assert.equal([...B.values()].find((e) => e.type === 'MTEXT').text, 'ŞALT PANOSU\\PNYY 4x16 — ğüşıöç İ');
});

test('VoltCAD belgesine yeniden açma: DXF yoluyla aynı nesne/katman sayısı (ölçü → blok eklemesi)', () => {
  const load = (bytes, type) => {
    const u8 = bytes; const ptr = lib.dwg_read_data(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), type);
    const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
    const d = new CadDocument();
    d.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, styles: db.tables.STYLE?.entries || [], blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities }, 'x');
    return d;
  };
  const a = load(dxfBytes(DXF), Dwg_File_Type.DXF), b = load(RES.bytes, Dwg_File_Type.DWG);
  assert.equal(b.items.size, a.items.size);
  assert.deepEqual([...b.layers.keys()].sort(), [...a.layers.keys()].sort());
  const lw = [...b.items.values()].map((x) => x.e).find((e) => e.type === 'LWPOLYLINE');
  assert.equal(lw.flag & 1, 1, 'kapalı LWPOLYLINE kapalı kalır (DWG 512 → DXF 1)');
});

test('gerçek örnekler: DWG 2018 / DXF örnekleri → DXF 2004 → DWG R2000 öz denetimi geçer', () => {
  for (const f of ['samples/example_2018.dwg', 'samples/example_2000.dxf', 'samples/layout_test.dxf', 'samples/test3d.dxf']) {
    const buf = fs.readFileSync(f); const isDxf = /dxf$/i.test(f);
    const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), isDxf ? Dwg_File_Type.DXF : Dwg_File_Type.DWG);
    const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
    const doc = new CadDocument();
    doc.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, styles: db.tables.STYLE?.entries || [], blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities,
      layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })) }, 'x');
    const r = writeDwgFromDxf(writeDxf2004(doc), { lib });
    assert.ok(r.check.ok, `${f}\n${checkText(r)}`);
  }
});

test('katman bayrakları, çizgi kalınlığı ve XDATA; çakışan tutamaç yeniden numaralanır', () => {
  const L = (a) => a.join('\n');
  const dxf = L(['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '5', '2', '70', '3',
    '0', 'LAYER', '5', '10', '2', '0', '70', '0', '62', '7', '6', 'Continuous',
    '0', 'LAYER', '5', '11', '2', 'KAPALI', '70', '0', '62', '-3', '6', 'Continuous',
    '0', 'LAYER', '5', '12', '2', 'DONUK', '70', '1', '62', '4', '6', 'Continuous',
    '0', 'LAYER', '5', '13', '2', 'KILITLI', '70', '4', '62', '5', '6', 'Continuous', '370', '50',
    '0', 'ENDTAB', '0', 'TABLE', '2', 'APPID', '5', '3', '70', '1', '0', 'APPID', '5', '14', '2', 'VOLTCAD', '70', '0', '0', 'ENDTAB', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LINE', '5', '20', '8', 'KAPALI', '370', '35', '10', '0', '20', '0', '30', '0', '11', '1', '21', '1', '31', '0',
    '1001', 'VOLTCAD', '1000', 'DEVRE-1', '1070', '12', '1040', '2.5', '1010', '1', '1020', '2', '1030', '3', '1002', '{', '1071', '70000', '1002', '}',
    '0', 'LINE', '5', '20', '8', 'DONUK', '10', '0', '20', '0', '30', '0', '11', '5', '21', '1', '31', '0',
    '0', 'ENDSEC', '0', 'EOF', '']);
  const r = writeDwgFromDxf(dxf, { lib });
  assert.equal(r.report.remapped, 1);
  assert.ok(r.check.ok, checkText(r)); // tutamaç farkı uyarıdır (yeniden numaralandı), hata değil
  assert.ok(r.report.notes.some((w) => /yeniden numaralandı/.test(w)));
  const { db } = read(r.bytes, Dwg_File_Type.DWG);
  const lay = Object.fromEntries(db.tables.LAYER.entries.map((l) => [l.name, l]));
  assert.equal(lay.KAPALI.off, true); assert.equal(lay.KAPALI.colorIndex, 3);
  assert.equal(lay.DONUK.frozen, true); assert.equal(lay.KILITLI.locked, true); assert.equal(lay.KILITLI.lineweight, lwIndex(50));
  const ln = db.entities.find((e) => e.handle === '20');
  assert.equal(ln.lineweight, lwIndex(35));
  const xd = ln.xdata[0].value;
  assert.deepEqual(xd.map((x) => x.code), [1000, 1070, 1040, 1010, 1002, 1071, 1002]);
  assert.equal(xd[0].value, 'DEVRE-1'); assert.equal(xd[1].value, 12); assert.equal(xd[2].value, 2.5); assert.deepEqual(xd[3].value, { x: 1, y: 2, z: 3 }); assert.equal(xd[5].value, 70000);
  assert.equal(db.entities.length, 2, 'çakışan tutamaçlı ikinci çizgi de yazıldı');
});

test('dayanıklılık: tablosuz en küçük DXF → zorunlu tablolar/kayıtlar üretilir; desteklenmeyen tür raporlanır', () => {
  const dxf = ['0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', 'YENI', '10', '0', '20', '0', '11', '3', '21', '4',
    '0', 'MLINE', '5', 'AA', '8', '0', '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
  const { bytes, report } = dxfToDwgR2000(dxf);
  assert.equal(report.skipped.MLINE, 1);
  assert.ok(report.notes.some((n) => /Kök sözlük/.test(n)));
  const { db } = read(bytes, Dwg_File_Type.DWG);
  assert.equal(db.entities.length, 1);
  assert.equal(db.entities[0].layer, '0', 'tabloda olmayan katman 0\'a düşer');
  const names = db.tables.LTYPE.entries.map((l) => l.name.toUpperCase());
  for (const n of ['BYBLOCK', 'BYLAYER', 'CONTINUOUS']) assert.ok(names.includes(n), n);
  const exp = expectedFromDxf(scanDxf(dxf));
  assert.equal(exp.unsupported.MLINE, 1);
  const r = writeDwgFromDxf(dxf, { lib });
  assert.ok(r.check.ok, checkText(r));
  assert.ok(r.check.rows.find((x) => x.type === 'MLINE').unsupported);
});

test('karşılaştırıcı: sayı farkı, eksik katman/blok ve tür uyuşmazlığı hata olarak yakalanır', () => {
  const exp = { types: { LINE: 2, CIRCLE: 1 }, handles: new Map([['A', 'LINE'], ['B', 'LINE'], ['C', 'CIRCLE']]), layers: new Set(['0', 'E']), blocks: new Set(['*MODEL_SPACE', 'X']), unsupported: {} };
  const got = { types: { LINE: 1, CIRCLE: 1 }, handles: new Map([['A', 'LINE'], ['C', 'ARC']]), layers: new Set(['0']), blocks: new Set(['*MODEL_SPACE']) };
  const c = compareInventories(exp, got, {});
  assert.equal(c.ok, false);
  assert.ok(c.errors.some((e) => /LINE 2→1/.test(e)));
  assert.deepEqual(c.layers.missing, ['E']); assert.deepEqual(c.blocks.missing, ['X']);
  assert.equal(c.handles.mismatched.length, 1); assert.deepEqual(c.handles.missing, ['B']);
  assert.equal(dxfNameOf('POLYLINE_PFACE'), 'POLYLINE'); assert.equal(dxfNameOf('VERTEX_PFACE_FACE'), 'VERTEX'); assert.equal(dxfNameOf('MINSERT'), 'INSERT');
});

test('bozuk çıktı: yeniden okunamayan DWG ölümcül hata olarak raporlanır (kayıt düğmesi gizlenir)', () => {
  const fake = { FS: memFs(), dxf_to_dwg: (i, o) => { fake.FS.writeFile(o, new Uint8Array([1, 2, 3, 4])); return 0; } };
  const r = writeDwgFromDxf(DXF, { lib, fork: fake, backend: 'wasm' });
  assert.equal(r.writer, 'libredwg-wasm');
  assert.equal(r.check.ok, false); assert.equal(r.check.fatal, true);
});

function memFs() {
  const files = new Map();
  return { writeFile: (p, d) => files.set(p, d instanceof Uint8Array ? d : new TextEncoder().encode(d)), readFile: (p) => { if (!files.has(p)) throw new Error('ENOENT'); return files.get(p); },
    analyzePath: (p) => ({ exists: files.has(p) }), unlink: (p) => files.delete(p), files };
}

test('çatal WASM sözleşmesi: dxf_to_dwg + FS; kritik hata → otomatikte JS yazıcıya geçiş, "wasm" kipinde hata', () => {
  // sahte çatal: içeride yerleşik JS yazıcıyı kullanır (sözleşme, ön-işleme ve dosya yolları sınanır). Ölçü içermeyen çizim:
  // çatal yolunda ölçüler ölçü nesnesi olarak beklenir, JS yazıcı ise blok eklemesi yazar.
  const d = fixtureDoc();
  for (const [k, it] of [...d.items]) if (it.e.type === 'DIMENSION') d.items.delete(k);
  const DXF2 = writeDxf2004(d);
  const fs1 = memFs();
  let seen = '';
  const fork = { FS: fs1, dxf_to_dwg: (inP, outP, ver) => { assert.equal(ver, 'R2000'); seen = new TextDecoder().decode(fs1.readFile(inP)); fs1.writeFile(outP, dxfToDwgR2000(seen).bytes); return 0; } };
  const r = writeDwgFromDxf(DXF2, { lib, fork });
  assert.equal(r.writer, 'libredwg-wasm'); assert.ok(r.check.ok, checkText(r));
  assert.equal(fs1.files.size, 0, 'geçici dosyalar silindi');
  assert.match(seen, /AcDbBlockTableRecord/); // ön-işlenmiş DXF verildi
  const bad = { FS: memFs(), dxf_to_dwg: () => 128 };
  assert.throws(() => forkWrite(bad, DXF), /kod 128/);
  const r2 = writeDwgFromDxf(DXF, { lib, fork: bad });
  assert.equal(r2.writer, 'js-r2000'); assert.ok(r2.notes.some((n) => /yerleşik kayıt modülüne geçildi/.test(n))); assert.ok(r2.check.ok);
  assert.throws(() => writeDwgFromDxf(DXF, { lib, fork: bad, backend: 'wasm' }), /kod 128/);
  assert.throws(() => writeDwgFromDxf(DXF, { lib, fork: null, backend: 'wasm' }), /bulunamadı/);
  const crash = { FS: memFs(), dxf_to_dwg: () => { throw new Error('RuntimeError: unreachable'); } };
  const r4 = writeDwgFromDxf(DXF, { lib, fork: crash });
  assert.equal(r4.writer, 'js-r2000'); assert.ok(r4.notes.some((n) => /çöktü/.test(n)));
  const nofile = { FS: memFs(), dxf_to_dwg: () => 0 };
  assert.throws(() => forkWrite(nofile, DXF), /üretmedi/);
  const r3 = writeDwgFromDxf(DXF, { lib, fork, backend: 'js' });
  assert.equal(r3.writer, 'js-r2000');
  // Emscripten C sarmalayıcı biçimi (ccall) uyarlanır
  const fs2 = memFs();
  const M = { FS: fs2, ccall: (name, _r, _t, [i, o]) => { assert.equal(name, 'vc_dxf2dwg'); fs2.writeFile(o, dxfToDwgR2000(new TextDecoder().decode(fs2.readFile(i))).bytes); return 0; },
    _vc_dxf2dwg: () => 0, _vc_last_read_error: () => 0, _vc_last_write_error: () => 0, _vc_libredwg_version: () => 1, UTF8ToString: () => '0.14' };
  const a = adaptFork(M);
  assert.equal(a.version, 'LibreDWG 0.14'); assert.deepEqual(a.lastErrors(), { read: 0, write: 0 });
  assert.equal(adaptFork({ FS: memFs() }), null); assert.equal(adaptFork(null), null);
  const r5 = writeDwgFromDxf(DXF2, { lib, fork: M });
  assert.equal(r5.writer, 'libredwg-wasm'); assert.equal(r5.writerVersion, 'LibreDWG 0.14'); assert.ok(r5.check.ok, checkText(r5));
});

// ---- Gerçek çatal LibreDWG 0.14 WASM (public/wasm/libredwg-write.*) ----
const FORK_JS = new URL('../public/wasm/libredwg-write.mjs', import.meta.url);
const FORK_WASM = new URL('../public/wasm/libredwg-write.wasm', import.meta.url);
const HAVE_FORK = fs.existsSync(FORK_JS) && fs.existsSync(FORK_WASM);
const NO_FORK = !HAVE_FORK && 'public/wasm/libredwg-write.* yok (tools/libredwg-web-build/build.sh ile üretilir)';
let forkFactory = null, forkModule = null;
/** işçideki gibi: modül bir kez derlenir, her dönüşüm temiz örnekte */
async function freshFork() {
  if (!forkFactory) {
    forkFactory = (await import(pathToFileURL(fileURLToPath(FORK_JS)).href)).default;
    forkModule = await WebAssembly.compile(fs.readFileSync(FORK_WASM));
  }
  const M = await forkFactory({ print: () => {}, printErr: () => {}, instantiateWasm(imports, done) { WebAssembly.instantiate(forkModule, imports).then((inst) => done(inst, forkModule)); return {}; } });
  return adaptFork(M);
}

test('gerçek çatal LibreDWG WASM: fikstür seti yeniden okumada tür sayıları, katmanlar, bloklar, tutamaçlar eşit', { skip: NO_FORK }, async () => {
  const r = writeDwgFromDxf(DXF, { lib, fork: await freshFork(), backend: 'wasm', dwgType: Dwg_File_Type.DWG });
  assert.equal(r.writer, 'libredwg-wasm'); assert.match(r.writerVersion, /LibreDWG 0\.14/);
  assert.ok(r.check.ok, checkText(r));
  const c = r.check; const types = Object.fromEntries(c.rows.map((x) => [x.type, x]));
  for (const t of ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE', 'VERTEX', 'INSERT', 'ATTRIB', 'ATTDEF', 'MTEXT', 'TEXT', 'HATCH', 'LEADER', 'SOLID', 'POINT', 'ELLIPSE', 'SPLINE', '3DFACE', 'XLINE', 'DIMENSION']) {
    assert.ok(types[t], `${t} var`); assert.equal(types[t].actual, types[t].expected, `${t} sayısı`); assert.ok(types[t].actual > 0, t);
  }
  assert.equal(c.layers.missing.length, 0); assert.equal(c.blocks.missing.length, 0);
  assert.equal(c.handles.kept, c.handles.expected); assert.equal(c.version, 'AC1015');
  const { db, ver } = read(r.bytes, Dwg_File_Type.DWG);
  assert.equal(ver, 'AC1015');
  const B = allEnts(db);
  const att = [...B.values()].find((e) => e.type === 'ATTRIB');
  assert.equal(att.text.text, 'S-12 ğüşİ');
  const mt = [...B.values()].find((e) => e.type === 'MTEXT' && /ŞALT/.test(e.text));
  near(mt.textHeight, 2.5, 'MTEXT yüksekliği (yama 2)');
  // blok ATTDEF'i model alanına kaçmaz (yama 1)
  assert.equal(db.entities.filter((e) => e.type === 'ATTDEF').length, 0);
});

test('gerçek çatal LibreDWG WASM: örnek çizimler öz denetimi geçer; temiz örnekle ardışık kayıt aynı baytları verir', { skip: NO_FORK }, async () => {
  for (const f of ['samples/example_2018.dwg', 'samples/example_2000.dxf', 'samples/layout_test.dxf', 'samples/test3d.dxf']) {
    const buf = fs.readFileSync(f); const isDxf = /dxf$/i.test(f);
    const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), isDxf ? Dwg_File_Type.DXF : Dwg_File_Type.DWG);
    const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
    const doc = new CadDocument();
    doc.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, styles: db.tables.STYLE?.entries || [], blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities,
      layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })) }, 'x');
    const r = writeDwgFromDxf(writeDxf2004(doc), { lib, fork: await freshFork(), backend: 'wasm' });
    assert.ok(r.check.ok, `${f}\n${checkText(r)}`);
  }
  const a = writeDwgFromDxf(DXF, { lib, fork: await freshFork(), backend: 'wasm' });
  const b = writeDwgFromDxf(DXF, { lib, fork: await freshFork(), backend: 'wasm' });
  assert.deepEqual(Buffer.from(a.bytes), Buffer.from(b.bytes));
});
