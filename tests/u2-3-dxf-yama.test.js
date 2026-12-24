// Ü2.3 DXF "kaynak belge + yama": aç → değiştirmeden kaydet → aynı çıktı; tek nesne düzenle → yalnız o kayıt değişir;
// bilinmeyen nesneler (özel sınıf varlık/nesne, kök sözlük girdisi, uzantı sözlüğü, XDATA, başlık değişkeni) korunur.
// Fikstürler: samples/ (depoda) ve VoltCAD'in kendi yazdığı DXF'e metinle eklenen bilinmeyen kayıtlar (indirme yok).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing, sourceDxf } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseSource, sourceTables, sourceBlocks, groupEntities, sectionOf, dictEntries, nodIndex, sourceLayouts, asciiEscape, sourceRejectReason, recVal, nameKey } from '../src/dxf/sourcedoc.js';
import * as PW from '../src/dxf/patchwriter.js';
import { saveReport } from '../src/lossreport.js';
import { passOptions } from '../src/dxfpass.js';
import { normHandle } from '../src/dxfident.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import { patchMessage } from '../src/ext/dxfpatch.js';
import { captureState, saveState, listStates, fold } from '../src/layerstates.js';
import { createGroup, removeGroups, renameGroup } from '../src/groups.js';
import '../src/ext/layerstates.js';
import '../src/ext/gripsqp.js';
import '../src/ext/constraints2.js';
import '../src/ext/xref.js';
import '../src/ext/vcad2.js'; // main.js ile aynı sıra: dxfcompat < dxfpass < dxfpatch < vcad2

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const SAMPLE = (f) => fileURLToPath(new URL(`../samples/${f}`, import.meta.url));

/** DXF metni → CadDocument (parser.worker.js ile aynı yol: parseDrawing + yükleme kancaları + 'load' olayı) */
function openDxf(txt, name = 'kaynak.dxf') {
  const buf = Buffer.from(txt, 'latin1');
  const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  const doc = new CadDocument();
  doc.load(db, name);
  return doc;
}
const readSample = (f) => fs.readFileSync(SAMPLE(f), 'latin1');
/** Satır sonu ve \U+XXXX kaçışı normalleştirilmiş metin (R2007 öncesi kaynakta ASCII dışı karakter kaçışla yazılır) */
const norm = (s) => s.replace(/\r\n/g, '\n').replace(/\n+$/, '').replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
/** Kayıtlar: tutamaç → kayıt metni (normalleştirilmiş) */
function recText(txt) {
  const S = parseSource(txt);
  const m = new Map();
  for (const r of S.recs) {
    if (!r.h) continue;
    const L = [];
    for (let k = r.s; k < r.e; k++) L.push(S.code[k] + '=' + S.vl[k]);
    m.set(r.h, norm(L.join('\n')));
  }
  return { S, m };
}
const itemByHandle = (doc, h) => [...doc.items.values()].find((it) => normHandle(it.e.handle) === h);
const moved = (e, dx = 7) => {
  const a = structuredClone(e);
  for (const k of ['startPoint', 'endPoint', 'center', 'insertionPoint']) if (a[k]) a[k].x += dx;
  for (const v of a.vertices || []) v.x += dx;
  return a;
};
/** Çıktı denetimi: yinelenen tutamaç yok, işaretçiler tanımlı, $HANDSEED en büyük tutamacın üstünde */
function audit(txt) {
  const S = parseSource(txt);
  const defs = new Set(), dup = [];
  let max = 0;
  for (const r of S.recs) if (r.h) { if (defs.has(r.h)) dup.push(r.h); defs.add(r.h); max = Math.max(max, parseInt(r.h, 16)); }
  const dangling = [];
  for (const r of S.recs) for (let k = r.s + 1; k < r.e; k++) {
    const c = S.code[k];
    if (!((c >= 320 && c <= 369) || (c >= 390 && c <= 399))) continue;
    const h = normHandle(S.vl[k]);
    if (h && !defs.has(h)) dangling.push(`${r.type}:${c}:${h}`);
  }
  return { dup, dangling, seedOk: S.handseed > max, S };
}

// ---------------------------------------------------------------- kaynak belge ayrıştırıcısı

test('parseSource: kayıtlar, tutamaç/sahip, tablolar, bloklar, paftalar, kök sözlük', () => {
  const S = parseSource(readSample('example_2000.dxf'));
  assert.ok(S);
  assert.equal(S.acadver, 'AC1015');
  assert.equal(S.handseed, 0xCEC);
  assert.ok(S.maxHandle < S.handseed, 'başlıktaki $HANDSEED tutamaç sayılmaz');
  assert.deepEqual(S.sections.map((x) => x.name), ['HEADER', 'CLASSES', 'TABLES', 'BLOCKS', 'ENTITIES', 'OBJECTS']);
  const T = new Map(sourceTables(S).map((t) => [t.name, t]));
  assert.ok(T.get('LAYER').byName.has('0'));
  assert.equal(T.get('BLOCK_RECORD').recs.length, 16);
  const B = sourceBlocks(S);
  assert.equal(B.length, 16);
  assert.ok(B.every((b) => b.br && S.recs[b.end].type === 'ENDBLK'));
  assert.deepEqual([...sourceLayouts(S).keys()].sort(), ['LAYOUT1', 'LAYOUT2', 'MODEL']);
  const nod = nodIndex(S);
  assert.ok(dictEntries(S, S.recs[nod]).some((e) => e.key === 'ACAD_LAYOUT'));
  // POLYLINE + VERTEX + SEQEND tek grup
  const es = sectionOf(S, 'ENTITIES');
  const g = groupEntities(S, es.a + 1, es.b).find((x) => S.recs[x[0]].type === 'POLYLINE');
  assert.ok(g && g.length > 2 && S.recs[g[g.length - 1]].type === 'SEQEND');
  // DIMSTYLE tutamacı 105'te
  const ds = T.get('DIMSTYLE').recs.map((i) => S.recs[i]);
  assert.ok(ds.every((r) => r.h));
});

test('sourceDxf / sourceRejectReason: R12, ikili, boyut', () => {
  assert.equal(sourceRejectReason('  0\nSECTION\n  2\nHEADER\n  9\n$ACADVER\n  1\nAC1009\n  0\nENDSEC\n  0\nEOF\n'), 'version');
  assert.equal(sourceRejectReason('AutoCAD Binary DXF\r\n\x1a\x00'), 'binary');
  assert.equal(sourceRejectReason(''), 'empty');
  const ok = sourceDxf(readSample('layout_test.dxf'));
  assert.equal(ok.acadver, 'AC1032');
  assert.equal(ok.handseed, '9B');
  assert.ok(ok.text.length > 1000);
  assert.equal(asciiEscape('108°'), '108\\U+00B0');
});

// ---------------------------------------------------------------- değişmeden kaydet

for (const f of ['example_2000.dxf', 'layout_test.dxf', 'test3d.dxf']) {
  test(`aç → değiştirmeden kaydet: ${f} aynen yazılır (satır sonu normalleştirilmiş)`, () => {
    const src = readSample(f);
    const doc = openDxf(src, f);
    assert.ok(doc._srcDxf && doc._srcSnap, 'kaynak belge bağlandı');
    const out = writeDxf2004(doc);
    assert.equal(PW.lastPatchReport.mode, 'patch');
    assert.equal(PW.lastPatchReport.changed + PW.lastPatchReport.added + PW.lastPatchReport.deleted, 0);
    assert.ok(norm(out) === norm(src), 'çıktı kaynakla aynı');
    // ikinci kayıt da aynı
    assert.ok(writeDxf2004(doc) === out);
  });
}

test('R2007 öncesi kaynakta ASCII dışı karakter \\U+XXXX ile yazılır (çıktı her kodlamada aynı baytlar)', () => {
  const out = writeDxf2004(openDxf(readSample('example_2000.dxf')));
  assert.ok(/^[\x00-\x7f]*$/.test(out));
  assert.ok(out.includes('108\\U+00B0'));
});

// ---------------------------------------------------------------- tek nesne düzenleme

test('tek nesne taşı → yalnız o kayıt yeniden kodlanır; tutamaç korunur; diğer kayıtlar bayt bayt aynı', () => {
  const src = readSample('example_2000.dxf');
  const doc = openDxf(src);
  const it = itemByHandle(doc, '8B');
  assert.equal(it.e.type, 'LINE');
  doc.commit('taşı', [{ id: it.id, before: structuredClone(it.e), after: moved(it.e, 10) }]);
  const out = writeDxf2004(doc);
  const r = PW.lastPatchReport;
  assert.equal(r.mode, 'patch');
  assert.equal(r.changed, 1);
  assert.equal(r.added + r.deleted, 0);
  const a = recText(src), b = recText(out);
  const diff = [...a.m.keys()].filter((h) => a.m.get(h) !== b.m.get(h));
  // taşınan çizgi + VoltCAD verisinin eklendiği APPID tablo başı (kayıt sayısı) ve kök sözlük (VOLTCAD_UID girdisi)
  const nodH = a.S.recs[nodIndex(a.S)].h, appidH = a.S.recs[sourceTables(a.S).find((x) => x.name === 'APPID').head].h;
  assert.deepEqual(diff.sort(), ['8B', appidH, nodH].sort(), 'yalnız taşınan çizgi değişti');
  assert.match(b.m.get(nodH), /3=VOLTCAD_UID\n350=[0-9A-F]+$/, 'kök sözlüğe yalnız girdi eklendi');
  const newRecs = [...b.m.keys()].filter((h) => !a.m.has(h));
  // yeni kayıtlar yalnız VoltCAD'in kendi verisi: APPID VOLTCAD ve UID tablosu
  assert.deepEqual(newRecs.map((h) => b.S.recs[b.S.byHandle.get(h)].type).sort(), ['APPID', 'XRECORD']);
  assert.ok(newRecs.every((h) => parseInt(h, 16) >= 0xCEC), 'yeni tutamaçlar $HANDSEED üstünden');
  assert.match(b.m.get('8B'), /10=380\.858611653431/);
  const au = audit(out);
  assert.deepEqual(au.dup, []);
  assert.deepEqual(au.dangling, []);
  assert.ok(au.seedOk);
  // yeniden aç: taşınan çizgi yeni konumda, nesne sayısı aynı
  const d2 = openDxf(out);
  assert.equal(d2.items.size, doc.items.size);
  assert.ok(Math.abs(itemByHandle(d2, '8B').e.startPoint.x - 380.858611653431) < 1e-9);
});

test('sil + ekle: silinen kayıt ve reaktörü temizlenir, yeni nesne kaynak tutamaçlarıyla çakışmaz', () => {
  const src = readSample('example_2000.dxf');
  const doc = openDxf(src);
  const hatch = itemByHandle(doc, '24F'), solid = itemByHandle(doc, '2E1');
  assert.equal(hatch.e.type, 'HATCH');
  doc.commit('sil', [{ id: hatch.id, before: structuredClone(hatch.e), after: null }, { id: solid.id, before: structuredClone(solid.e), after: null }]);
  const [nid] = doc.addEntities('çiz', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5, y: 5, z: 0 } }]);
  const nh = normHandle(doc.items.get(nid).e.handle);
  assert.ok(parseInt(nh, 16) >= 0xCEC, 'yeni tutamaç kaynağın $HANDSEED değerinden başlar');
  const out = writeDxf2004(doc);
  const r = PW.lastPatchReport;
  assert.equal(r.deleted, 2);
  assert.equal(r.added, 1);
  const { m } = recText(out);
  assert.ok(!m.has('24F') && !m.has('2E1'));
  assert.ok(m.has(nh), 'yeni çizgi kendi tutamacıyla');
  const au = audit(out);
  assert.deepEqual(au.dup, []);
  assert.deepEqual(au.dangling, [], 'ilişkili taramanın sınırındaki reaktör de silindi');
  assert.ok(au.seedOk);
  // ACDSDATA / sahip nesneler: kaynakta 3DSOLID'e bağlı kalan kayıt yok
  assert.ok(!/\n320\n2E1\n/.test(out.replace(/\r\n/g, '\n')));
  const d2 = openDxf(out);
  assert.equal(d2.items.size, doc.items.size);
});

test('blok tanımı ve katman düzenleme: blok içeriği yamalanır, katman kaydı yerinde güncellenir, yeni katman eklenir', () => {
  const src = readSample('example_2000.dxf');
  const doc = openDxf(src);
  const bname = [...doc.blocks.keys()].find((n) => !n.startsWith('*') && doc.blocks.get(n).entities?.length > 1);
  const b = doc.blocks.get(bname);
  const gone = normHandle(b.entities[0].handle);
  b.entities = b.entities.slice(1);
  const L = doc.layers.get('Tavolo 2');
  L.color = '#ff0000';
  doc.addLayer('YENI_KATMAN', '#00ff00');
  doc.addEntities('ç', [{ type: 'CIRCLE', layer: 'YENI_KATMAN', center: { x: 1, y: 2, z: 0 }, radius: 3 }]);
  const out = writeDxf2004(doc);
  const r = PW.lastPatchReport;
  assert.equal(r.mode, 'patch');
  assert.equal(r.layersPatched, 1);
  assert.equal(r.layersAdded, 1);
  assert.ok(!recText(out).m.has(gone), 'blok içinden silinen varlık yok');
  const d2 = openDxf(out);
  assert.equal(d2.layers.get('Tavolo 2').color, '#ff0000');
  assert.equal(d2.layers.get('YENI_KATMAN').color, '#00ff00');
  assert.equal(d2.blocks.get(bname).entities.length, b.entities.length);
  assert.deepEqual(audit(out).dangling, []);
  // yeniden açılan dosya değiştirmeden kaydedilince aynen kalır
  assert.ok(writeDxf2004(d2) === out, 'ikinci kayıt aynen');
});

test('ölçü değişince yazıcının ürettiği *D bloğu kaynaktaki adla çakışırsa yeni ad alır', () => {
  const src = readSample('example_2000.dxf');
  const doc = openDxf(src);
  const dim = itemByHandle(doc, '37E');
  assert.equal(dim.e.type, 'DIMENSION');
  const a = structuredClone(dim.e);
  for (const k of ['definitionPoint', 'textPoint', 'subDefinitionPoint1', 'subDefinitionPoint2']) if (a[k]) a[k].x += 5;
  doc.commit('ölçü', [{ id: dim.id, before: structuredClone(dim.e), after: a }]);
  const out = writeDxf2004(doc);
  const S = parseSource(out);
  const names = sourceBlocks(S).map((x) => x.name.toUpperCase());
  assert.equal(new Set(names).size, names.length, 'blok adları benzersiz');
  const rec = S.recs[S.byHandle.get('37E')];
  let blk = null; for (let k = rec.s; k < rec.e; k++) if (S.code[k] === 2) blk = S.vl[k];
  assert.ok(names.includes(blk.toUpperCase()), 'ölçünün bloğu yazıldı');
  assert.deepEqual(audit(out).dup, []);
});

// ---------------------------------------------------------------- bilinmeyen nesneler

/** VoltCAD'in yazdığı küçük çizime bilinmeyen kayıtlar eklenir (özel sınıf varlık/nesne, NOD girdisi, uzantı sözlüğü, XDATA, başlık) */
function unknownFixture() {
  const d0 = new CadDocument();
  d0.addLayer('ELEK', '#ff0000');
  d0.blocks.set('LAMBA', { name: 'LAMBA', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 1 }] });
  d0.addEntities('x', [
    { type: 'LINE', layer: 'ELEK', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } },
    { type: 'CIRCLE', layer: '0', center: { x: 5, y: 5, z: 0 }, radius: 2 },
    { type: 'TEXT', layer: '0', startPoint: { x: 1, y: 1, z: 0 }, textHeight: 2.5, text: 'Merhaba' },
    { type: 'INSERT', layer: 'ELEK', name: 'LAMBA', insertionPoint: { x: 20, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
  ]);
  let t = writeDxf2004(d0);
  const S = parseSource(t);
  const hOf = (type) => S.recs.find((r) => r.type === type && r.sec === 'ENTITIES').h;
  const H = { line: hOf('LINE'), circle: hOf('CIRCLE') };
  const P = (...a) => a.map(([c, v]) => `${String(c).padStart(3, ' ')}\r\n${v}`).join('\r\n') + '\r\n';
  const at = (needle, ins, after = false) => { const i = t.indexOf(needle); assert.ok(i >= 0, needle); const j = after ? i + needle.length : i; t = t.slice(0, j) + ins + t.slice(j); };
  // CLASSES: özel sınıflar
  at('  0\r\nENDSEC\r\n  0\r\nSECTION\r\n  2\r\nTABLES', P([0, 'CLASS'], [1, 'ACME_WIDGET'], [2, 'AcmeWidget'], [3, 'AcmeApp'], [90, 1153], [91, 1], [280, 0], [281, 1])
    + P([0, 'CLASS'], [1, 'ACME_DATA'], [2, 'AcmeData'], [3, 'AcmeApp'], [90, 1153], [91, 1], [280, 0], [281, 0]));
  // APPID ACME_APP
  at('  0\r\nENDTAB\r\n  0\r\nTABLE\r\n  2\r\nDIMSTYLE', P([0, 'APPID'], [5, 'F06'], [330, '9'], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbRegAppTableRecord'], [2, 'ACME_APP'], [70, 0]));
  // çizgiye uzantı sözlüğü, daireye yabancı XDATA
  at(`  0\r\nLINE\r\n  5\r\n${H.line}\r\n`, P([102, '{ACAD_XDICTIONARY'], [360, 'F04'], [102, '}']), true);
  at(`  0\r\nCIRCLE\r\n  5\r\n${H.circle}\r\n`, '', true);
  { const i = t.indexOf(`  0\r\nCIRCLE\r\n  5\r\n${H.circle}\r\n`); const j = t.indexOf('1001\r\nVOLTCAD', i); t = t.slice(0, j) + P([1001, 'ACME_APP'], [1000, 'deger'], [1070, 42]) + t.slice(j); }
  // bilinmeyen varlık (ENTITIES sonu)
  const es = t.indexOf('  0\r\nENDSEC', t.indexOf('  2\r\nENTITIES'));
  t = t.slice(0, es) + P([0, 'ACME_WIDGET'], [5, 'F00'], [330, '17'], [100, 'AcDbEntity'], [8, 'ELEK'], [100, 'AcmeWidget'], [10, '1.0'], [20, '2.0'], [30, '0.0'], [1, 'gizli veri'], [90, 7]) + t.slice(es);
  // NOD girdisi + nesneler
  const nodEnd = (() => { const i = t.indexOf('  2\r\nOBJECTS'); return t.indexOf('  0\r\n', t.indexOf('AcDbDictionary', i)); })();
  t = t.slice(0, nodEnd) + P([3, 'ACME_DICT'], [350, 'F01']) + t.slice(nodEnd);
  const oe = t.indexOf('  0\r\nENDSEC', t.indexOf('  2\r\nOBJECTS'));
  t = t.slice(0, oe)
    + P([0, 'DICTIONARY'], [5, 'F01'], [330, 'A'], [100, 'AcDbDictionary'], [281, 1], [3, 'veri'], [350, 'F02'])
    + P([0, 'ACME_DATA'], [5, 'F02'], [330, 'F01'], [100, 'AcmeData'], [1, 'çok önemli'], [40, '3.25'])
    + P([0, 'DICTIONARY'], [5, 'F04'], [330, H.line], [100, 'AcDbDictionary'], [281, 1], [3, 'ACME_X'], [360, 'F05'])
    + P([0, 'XRECORD'], [5, 'F05'], [330, 'F04'], [100, 'AcDbXrecord'], [280, 1], [1, 'uzanti verisi'], [70, 5])
    + t.slice(oe);
  // başlık: bilinmeyen değişken + tohum
  t = t.replace(/(\$HANDSEED\r\n  5\r\n)[0-9A-F]+/, '$1F10');
  at('  0\r\nENDSEC\r\n  0\r\nSECTION\r\n  2\r\nCLASSES', P([9, '$ACMEVAR'], [1, 'acme']));
  return { t, H };
}

test('bilinmeyen nesneler: değiştirmeden kaydet aynen; düzenlemede özel varlık/nesne, NOD girdisi, uzantı sözlüğü, XDATA korunur', () => {
  const { t: src, H } = unknownFixture();
  const doc = openDxf(src);
  assert.ok(doc._srcDxf, 'fikstür LibreDWG ile açıldı');
  assert.ok(norm(writeDxf2004(doc)) === norm(src), 'değiştirmeden kayıt aynen');
  // daireyi taşı (yabancı XDATA'lı), çizgiyi değiştir (uzantı sözlüklü), metni sil
  const circ = itemByHandle(doc, H.circle), line = itemByHandle(doc, H.line);
  const text = [...doc.items.values()].find((x) => x.e.type === 'TEXT');
  doc.commit('düzenle', [
    { id: circ.id, before: structuredClone(circ.e), after: moved(circ.e, 3) },
    { id: line.id, before: structuredClone(line.e), after: { ...structuredClone(line.e), endPoint: { x: 20, y: 0, z: 0 } } },
    { id: text.id, before: structuredClone(text.e), after: null },
  ]);
  const out = writeDxf2004(doc);
  const r = PW.lastPatchReport;
  assert.equal(r.mode, 'patch');
  assert.equal(r.changed, 2);
  assert.equal(r.deleted, 1);
  const a = recText(src), b = recText(out);
  for (const h of ['F00', 'F01', 'F02', 'F04', 'F05', 'F06']) assert.equal(b.m.get(h), a.m.get(h), `${h} aynen korundu`);
  assert.match(b.m.get(H.circle), /1001=ACME_APP\n1000=deger\n1070=42/, 'yabancı XDATA değişen dairede');
  assert.match(b.m.get(H.circle), /10=8\.0/);
  assert.match(b.m.get(H.line), /102=\{ACAD_XDICTIONARY\n360=F04\n102=\}/, 'uzantı sözlüğü değişen çizgide');
  assert.match(b.m.get(H.line), /11=20\.0/);
  assert.ok(/\$ACMEVAR\r?\n {2}1\r?\nacme/.test(out), 'bilinmeyen başlık değişkeni');
  assert.ok(out.includes('ACME_WIDGET') && out.includes('AcmeWidget'), 'CLASS ve özel varlık');
  assert.deepEqual(audit(out).dangling, []);
  // çizgiyi sil → uzantı sözlüğü ağacı da gider, kalan bilinmeyenler durur
  const d2 = openDxf(out);
  const l2 = itemByHandle(d2, H.line);
  d2.commit('sil', [{ id: l2.id, before: structuredClone(l2.e), after: null }]);
  const out2 = writeDxf2004(d2);
  const c = recText(out2);
  assert.ok(!c.m.has(H.line) && !c.m.has('F04') && !c.m.has('F05'), 'silinen çizginin sözlük ağacı temizlendi');
  for (const h of ['F00', 'F01', 'F02', 'F06']) assert.equal(c.m.get(h), a.m.get(h));
  assert.deepEqual(audit(out2).dangling, []);
});

// ---------------------------------------------------------------- eski yol (geri dönüş)

test('geri dönüş: DXFPATCH=0, DXFPASS=0, kaynaksız belge, pafta değişikliği ve DWG yolu tam yeniden yazar', () => {
  const src = readSample('layout_test.dxf');
  const doc = openDxf(src);
  try {
    PW.patchOptions.enabled = false;
    assert.ok(norm(writeDxf2004(doc)) !== norm(src));
  } finally { PW.patchOptions.enabled = true; }
  try {
    passOptions.enabled = false;
    assert.ok(!PW.patchActive(doc));
  } finally { passOptions.enabled = true; }
  assert.ok(!PW.patchActive(doc, { patch: false }), 'DWG yolu (patch: false) yama kullanmaz');
  assert.ok(!PW.patchActive(new CadDocument()));
  // pafta adı değişti → neden kaydedilir, tam yeniden yazım
  doc.layouts[0].name = 'YENI-PAFTA';
  const out = writeDxf2004(doc);
  assert.equal(PW.lastPatchReport.mode, 'fallback');
  assert.equal(PW.lastPatchReport.reason, 'layouts');
  assert.ok(out.includes('YENI-PAFTA'));
});

test('.vcad açılışı ve yeni çizim önceki DXF kaynağını bırakır', () => {
  const doc = openDxf(readSample('layout_test.dxf'));
  assert.ok(doc._srcDxf);
  doc.loadNative(doc.toNative ? doc.toNative() : { layers: [], blocks: [], entities: [] }, 'p.vcad');
  assert.equal(doc._srcDxf, null);
  const d2 = openDxf(readSample('layout_test.dxf'));
  d2.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [], header: { INSUNITS: 4 } }, 'Yeni.dxf');
  assert.equal(d2._srcDxf, null);
  assert.ok(!PW.patchActive(d2));
});

test('R12 kaynak yama yolunu kullanmaz (srcDxf reddedilir)', () => {
  const d0 = new CadDocument();
  d0.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 1, z: 0 } }]);
  const r12 = writeDxf2004(d0).replace(/AC1018/, 'AC1009');
  assert.equal(sourceDxf(r12).reject, 'version');
});

test('kayıp raporu: yama yolunda değişmeyen nesne korunmuş sayılır (ör. ACAD_TABLE, MLINE)', () => {
  const doc = openDxf(readSample('example_2000.dxf'));
  const keep = PW.patchUnchanged(doc);
  assert.ok(keep.size > 50);
  const withKeep = saveReport(doc, { keep });
  const without = saveReport(doc);
  const sum = (o) => Object.values(o).reduce((s, n) => s + n, 0);
  assert.ok(sum(without.converted) > 0);
  assert.equal(sum(withKeep.converted) + sum(withKeep.lost), 0, 'değişmeyen dosyada dönüştürülen/kaybolan yok');
  assert.ok(withKeep.kept.ACAD_TABLE >= 1 || withKeep.kept.MLINE >= 1);
});

test('yazılamayan değişiklik kaynağı korur ve raporlanır (notWritten)', () => {
  const doc = openDxf(readSample('example_2000.dxf').replace(/(AcDbBlockReference\r?\n\s*2\r?\n\*T)13/, '$199')); // grafik bloğu olmayan tablo
  const tbl = itemByHandle(doc, '4F2');
  assert.equal(tbl.e.type, 'ACAD_TABLE');
  const a = structuredClone(tbl.e); a.startPoint.x += 5;
  doc.commit('taşı', [{ id: tbl.id, before: structuredClone(tbl.e), after: a }]);
  const out = writeDxf2004(doc);
  assert.equal(PW.lastPatchReport.notWritten, 1);
  assert.ok(recText(out).m.has('4F2'), 'tablo kaynaktaki haliyle korundu (sessiz silme yok)');
});

// ---------------------------------------------------------------- inceleme bulguları: tablolar, sözlükler, silme güvenliği

const DASH = { name: 'DASHED', pattern: [0.5, -0.25], total: 0.75 };
const tableOf = (S, name) => sourceTables(S).find((t) => t.name === name);
/** Ad başvurusu denetimi: katman (8), çizgi tipi (6), yazı stili (7), blok (INSERT/DIMENSION 2) tanımlı mı; tabloda yinelenen ad yok mu */
function undefNames(txt) {
  const S = parseSource(txt), T = new Map(sourceTables(S).map((t) => [t.name, t])), bad = [];
  const has = (t, v) => T.get(t).byName.has(nameKey(v));
  for (const t of T.values()) {
    if (t.byName.size !== t.recs.filter((i) => recVal(S, S.recs[i], 2)).length) bad.push(`${t.name} yinelenen ad`);
  }
  for (const r of S.recs) {
    const ent = r.sec === 'ENTITIES' || r.sec === 'BLOCKS';
    if (!ent && r.type !== 'LAYER') continue;
    for (let k = r.s + 1; k < r.e; k++) {
      const c = S.code[k], v = S.vl[k];
      if (c === 8 && ent && !has('LAYER', v)) bad.push(`${r.type} 8=${v}`);
      if (c === 6 && r.type !== 'BLOCK' && !/^by(layer|block)$/i.test(v.trim()) && !has('LTYPE', v)) bad.push(`${r.type} 6=${v}`);
      if (c === 7 && /^(TEXT|MTEXT|ATTRIB|ATTDEF)$/.test(r.type) && !has('STYLE', v)) bad.push(`${r.type} 7=${v}`);
      if (c === 2 && /^(INSERT|DIMENSION)$/.test(r.type) && !has('BLOCK_RECORD', v)) bad.push(`${r.type} 2=${v}`);
    }
  }
  return bad;
}
function clean(out) {
  assert.equal(PW.lastPatchReport.mode, 'patch', JSON.stringify(PW.lastPatchReport));
  const au = audit(out);
  assert.deepEqual(au.dup, []); assert.deepEqual(au.dangling, []); assert.ok(au.seedOk);
  assert.deepEqual(undefNames(out), []);
}
const recOf = (txt, table, name) => { const S = parseSource(txt), i = tableOf(S, table).byName.get(nameKey(name)); return i == null ? null : recText(txt).m.get(S.recs[i].h); };
const line = (layer, y = 0, x = {}) => ({ type: 'LINE', layer, startPoint: { x: 0, y, z: 0 }, endPoint: { x: 10, y, z: 0 }, ...x });
/** Küçük kaynak DXF: belge kurulur, tam yazımla üretilir, metin olarak düzenlenir */
function fixture(build, edit = (t) => t) { const d = new CadDocument(); build(d); return edit(writeDxf2004(d)); }
const insBefore = (t, i, s) => t.slice(0, i) + s + t.slice(i);
const pairsTxt = (...a) => a.map(([c, v]) => `${String(c).padStart(3, ' ')}\r\n${v}`).join('\r\n') + '\r\n';
/** ENTITIES sonuna VoltCAD'in tanımadığı varlık ekler */
const addForeign = (t, h, layer, ...more) => insBefore(t, t.indexOf('  0\r\nENDSEC', t.indexOf('  2\r\nENTITIES')), pairsTxt([0, 'ACME_WIDGET'], [5, h], [330, '17'], [100, 'AcDbEntity'], [8, layer], [100, 'AcmeWidget'], ...more))
  .replace(/(\$HANDSEED\r\n  5\r\n)[0-9A-F]+/, '$1FFF1');

test('katmana kaynakta olmayan çizgi tipi verilince LTYPE kaydı eklenir', () => {
  const src = readSample('example_2000.dxf');
  assert.equal(recOf(src, 'LTYPE', 'DASHED'), null);
  const doc = openDxf(src);
  doc.layers.get('Tavolo 2').lt = 'DASHED';
  const out = writeDxf2004(doc);
  clean(out);
  assert.equal(PW.lastPatchReport.layersPatched, 1);
  assert.match(recOf(out, 'LTYPE', 'DASHED'), /49=/);
  const d2 = openDxf(out);
  assert.equal(d2.layers.get('Tavolo 2').lt, 'DASHED');
});

test('yazı stili: düzenlenen kayıt yerinde yenilenir, kullanılmayan yeni stil eklenir, silinen çıkarılır', () => {
  const src = readSample('example_2000.dxf');
  const doc = openDxf(src);
  const st = doc.textStyles.get('STANDARD');
  doc.textStyles.set('STANDARD', { ...st, widthFactor: 0.73, font: 'romans.shx' });
  doc.textStyles.set('YENISTIL', { ...st, name: 'YENISTIL', font: 'simplex.shx' });
  const out = writeDxf2004(doc);
  clean(out);
  const S0 = parseSource(src), S1 = parseSource(out);
  assert.equal(S1.recs[tableOf(S1, 'STYLE').byName.get('STANDARD')].h, S0.recs[tableOf(S0, 'STYLE').byName.get('STANDARD')].h, 'tutamaç aynı');
  const d2 = openDxf(out);
  assert.equal(d2.textStyles.get('STANDARD').widthFactor, 0.73);
  assert.match(d2.textStyles.get('STANDARD').font, /romans/);
  assert.ok(d2.textStyles.has('YENISTIL'));
  d2.textStyles.delete('YENISTIL');
  const o3 = writeDxf2004(d2);
  clean(o3);
  assert.equal(PW.lastPatchReport.tabDropped, 1);
  assert.ok(!openDxf(o3).textStyles.has('YENISTIL'));
});

test('çizgi tipi: düzenlenen tanım yazılır; kullanılmayanın değişikliği raporlanır', () => {
  const src = fixture((d) => { d.ltypes.set('DASHED', { ...DASH }); d.addEntities('x', [line('0', 0, { lineType: 'DASHED' })]); });
  const doc = openDxf(src);
  doc.ltypes.set('DASHED', { ...doc.ltypes.get('DASHED'), pattern: [2, -1], total: 3 });
  const out = writeDxf2004(doc);
  clean(out);
  assert.equal(PW.lastPatchReport.tabPatched, 1);
  assert.deepEqual(openDxf(out).ltypes.get('DASHED').pattern.map(Number), [2, -1]);
  const d3 = openDxf(src);
  d3.ltypes.set('OZELTIP', { name: 'OZELTIP', pattern: [1, -1], total: 2 });
  const o3 = writeDxf2004(d3); // kullanılmayan yeni tip de yazılır
  clean(o3);
  assert.equal(PW.lastPatchReport.tabNotWritten, 0);
  assert.deepEqual(openDxf(o3).ltypes.get('OZELTIP').pattern.map(Number), [1, -1]);
  d3.ltypes.set('DESENSIZ', { name: 'DESENSIZ', total: 2 }); // yazılamayan tanım raporlanır
  writeDxf2004(d3);
  assert.equal(PW.lastPatchReport.tabNotWritten, 1);
  assert.match(patchMessage(), /1 tanımın/);
});

test('katman durumları: ekleme, ikinci durum, düzenleme, katman silme ve son durumu silme kalıcı', () => {
  const doc = openDxf(readSample('example_2000.dxf'));
  saveState(doc, captureState(doc, 'DURUM1'));
  const o1 = writeDxf2004(doc);
  clean(o1);
  const d2 = openDxf(o1);
  assert.deepEqual(listStates(d2).map((s) => s.name), ['DURUM1']);
  assert.ok(writeDxf2004(d2) === o1, 'değişmeden kayıt aynen');
  const h1 = parseSource(o1).recs.length;
  saveState(d2, captureState(d2, 'DURUM İKİ'));
  d2.layerStates.get(fold('DURUM1')).desc = 'yeni';
  const o2 = writeDxf2004(d2);
  clean(o2);
  assert.ok(parseSource(o2).recs.length > h1);
  const d3 = openDxf(o2);
  assert.deepEqual(listStates(d3).map((s) => s.name).sort(), ['DURUM İKİ', 'DURUM1'].sort());
  assert.equal(d3.layerStates.get(fold('DURUM1')).desc, 'yeni');
  // durumda geçen, kullanılmayan bir katman silinir: durumlar kaybolmaz, boşta işaretçi kalmaz
  d3.addLayer('GECICI', '#ff0000');
  saveState(d3, captureState(d3, 'DURUM3'));
  const d4 = openDxf(writeDxf2004(d3));
  assert.ok(d4.layers.has('GECICI'));
  d4.layers.delete('GECICI');
  const o4 = writeDxf2004(d4);
  clean(o4);
  assert.equal(PW.lastPatchReport.layersDropped, 1);
  const S4 = parseSource(o4);
  for (const r of S4.recs) if (r.type === 'XRECORD') for (let k = r.s; k < r.e; k++) if (S4.code[k] === 330) assert.ok(S4.byHandle.has(normHandle(S4.vl[k])), 'durum kaydı tanımlı katmana bağlı');
  const d5 = openDxf(o4);
  assert.equal(listStates(d5).length, 3);
  d5.layerStates.clear();
  const o5 = writeDxf2004(d5);
  clean(o5);
  assert.equal(listStates(openDxf(o5)).length, 0, 'silinen durumlar geri gelmez');
  assert.ok(!o5.includes('VOLTCAD_LAYERSTATES'));
});

test('silinen katmanı korunan bilinmeyen nesne kullanıyorsa kayıt kalır ve bildirilir; kullanılmayan katman silinir', () => {
  const src = fixture((d) => { d.addLayer('FOREIGN_L', '#ff0000'); d.addLayer('BOS', '#00ff00'); d.addEntities('x', [line('0')]); }, (t) => addForeign(t, 'FFF0', 'FOREIGN_L'));
  const doc = openDxf(src);
  doc.layers.delete('FOREIGN_L'); doc.layers.delete('BOS');
  const out = writeDxf2004(doc);
  clean(out);
  assert.equal(recOf(out, 'LAYER', 'FOREIGN_L'), recOf(src, 'LAYER', 'FOREIGN_L'));
  assert.equal(recOf(out, 'LAYER', 'BOS'), null);
  assert.deepEqual(PW.lastPatchReport.keptSymbols, ['LAYER:FOREIGN_L']);
  assert.match(patchMessage(), /LAYER:FOREIGN_L/);
});

test('katman adı değişince kaynak kaydı (tutamaç, XDATA, çizim bayrağı) kalır; bilinmeyen nesne yeni adı izler', () => {
  const src = fixture((d) => { d.addLayer('Eski', '#ff0000'); d.addEntities('x', [line('Eski')]); }, (t) => {
    const i = t.indexOf('  2\r\nEski\r\n'), e = t.indexOf('  0\r\n', i);
    return addForeign(insBefore(t, e, pairsTxt([290, 0], [1001, 'ACAD'], [1000, 'katman verisi'])), 'FFF0', 'Eski');
  });
  const doc = openDxf(src);
  const L = doc.layers.get('Eski'), h0 = /(?:^|\n)5=(\w+)/.exec(recOf(src, 'LAYER', 'Eski'))[1];
  doc.layers.delete('Eski'); L.name = 'YENİ Şema'; doc.layers.set(L.name, L);
  for (const it of doc.items.values()) if (it.e.layer === 'Eski') it.e.layer = L.name;
  const out = writeDxf2004(doc);
  clean(out);
  const r = recOf(out, 'LAYER', 'YENİ Şema');
  assert.match(r, new RegExp(`5=${h0}\\n`)); assert.match(r, /290=\s*0/); assert.match(r, /1000=katman verisi/);
  assert.equal(recOf(out, 'LAYER', 'Eski'), null);
  assert.match(recText(out).m.get('FFF0'), /8=YENİ Şema/);
  assert.equal(PW.lastPatchReport.layersRenamed, 1);
  // yalnız harf büyüklüğü
  const d2 = openDxf(out), M = d2.layers.get('YENİ Şema');
  d2.layers.delete(M.name); M.name = 'YENİ ŞEMA'; d2.layers.set(M.name, M);
  for (const it of d2.items.values()) it.e.layer = M.name;
  const o2 = writeDxf2004(d2);
  clean(o2);
  assert.ok(openDxf(o2).layers.has('YENİ ŞEMA'));
});

test('Türkçe katman adı kaçışlı (\\U+XXXX) ya da kod sayfası baytıyla yazılmış kaynakta aynı kayıtla eşleşir', () => {
  const esc = fixture((d) => { d.addLayer('ŞEMA İÇ', '#ff0000'); d.addEntities('x', [line('ŞEMA İÇ'), line('ŞEMA İÇ', 5)]); });
  const raw = esc.replace(/\\U\+([0-9A-F]{4})/g, (_, h) => ({ '015E': '\xde', '0130': '\xdd', '00C7': '\xc7' })[h]);
  for (const src of [esc, raw]) {
    const doc = openDxf(src);
    doc.layers.get('ŞEMA İÇ').color = '#00ff00';
    doc.addLayer('ÖZEL Ğ', '#0000ff'); // kullanılmayan yeni katman
    const it = [...doc.items.values()][0];
    doc.commit('t', [{ id: it.id, before: structuredClone(it.e), after: moved(it.e, 3) }]);
    const out = writeDxf2004(doc);
    clean(out);
    const d2 = openDxf(out);
    assert.equal(d2.layers.get('ŞEMA İÇ').color, '#00ff00');
    assert.ok(d2.layers.has('ÖZEL Ğ'));
  }
});

test('silinen blok: korunan nesne kullanıyorsa (iç içe dahil) kalır, yalnız birbirini kullananlar silinir', () => {
  const blk = (name, entities) => ({ name, basePoint: { x: 0, y: 0, z: 0 }, entities });
  const ins = (name) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
  let bh = null;
  const src = fixture((d) => {
    d.blocks.set('IC', blk('IC', [line('0')])); d.blocks.set('DIS', blk('DIS', [ins('IC')]));
    d.blocks.set('IC2', blk('IC2', [line('0')])); d.blocks.set('DIS2', blk('DIS2', [ins('IC2')]));
    d.addEntities('x', [ins('DIS'), ins('DIS2')]);
  }, (t) => { const S = parseSource(t); bh = S.recs[tableOf(S, 'BLOCK_RECORD').byName.get('DIS')].h; return addForeign(t, 'FFF0', '0', [340, bh]); });
  const doc = openDxf(src);
  doc.commit('sil', [...doc.items.values()].filter((it) => it.e.type === 'INSERT').map((it) => ({ id: it.id, before: structuredClone(it.e), after: null })));
  for (const n of ['IC', 'DIS', 'IC2', 'DIS2']) doc.blocks.delete(n);
  const out = writeDxf2004(doc);
  clean(out);
  const names = sourceBlocks(parseSource(out)).map((b) => b.name);
  assert.ok(names.includes('DIS') && names.includes('IC'));
  assert.ok(!names.includes('DIS2') && !names.includes('IC2'));
  assert.deepEqual([...PW.lastPatchReport.keptSymbols].sort(), ['BLOCK:DIS', 'BLOCK:IC']);
});

test('grup: çözülen grup geri gelmez; yüklenmeyen üye korunur; adı değişen grup tek kalır', () => {
  let ch = null;
  const src = fixture((d) => {
    const ids = d.addEntities('x', [line('0'), line('0', 2), line('0', 4)]);
    createGroup(d, { name: 'G1', ids: ids.slice(0, 2) }); createGroup(d, { name: 'G2', ids: ids.slice(1) });
  }, (t) => { const i = t.indexOf('AcDbGroup'), e = t.indexOf('  0\r\n', i); ch = 'FFF0'; // üye pafta alanında: VoltCAD grubu yalnız model üyeleriyle yükler
    const S = parseSource(t), ps = S.recs[tableOf(S, 'BLOCK_RECORD').byName.get('*PAPER_SPACE')].h;
    const u = insBefore(t, e, pairsTxt([340, ch]));
    return insBefore(u, u.indexOf('  0\r\nENDSEC', u.indexOf('  2\r\nENTITIES')), pairsTxt([0, 'LINE'], [5, ch], [330, ps], [100, 'AcDbEntity'], [67, 1], [8, '0'], [100, 'AcDbLine'], [10, 0], [20, 0], [30, 0], [11, 5], [21, 5], [31, 0]))
      .replace(/(\$HANDSEED\r\n  5\r\n)[0-9A-F]+/, '$1FFF1');
  });
  const doc = openDxf(src);
  assert.equal(doc.groups.size, 2);
  assert.ok(norm(writeDxf2004(doc)) === norm(src), 'yüklenmeyen üye değişiklik sayılmaz');
  doc.groups.get('G1').desc = 'açıklama';
  removeGroups(doc, ['G2']);
  const out = writeDxf2004(doc);
  clean(out);
  const S = parseSource(out), G = S.recs.filter((r) => r.type === 'GROUP');
  assert.equal(G.length, 1);
  assert.match(recText(out).m.get(G[0].h), /340=FFF0/);
  const d2 = openDxf(out);
  assert.deepEqual([...d2.groups.keys()], ['G1']);
  assert.equal(d2.groups.get('G1').ids.length, 2);
  createGroup(d2, { name: 'EK', ids: [[...d2.items.keys()][2]] });
  renameGroup(d2, 'G1', 'YENI');
  const o2 = writeDxf2004(d2);
  clean(o2);
  assert.deepEqual([...openDxf(o2).groups.keys()].sort(), ['EK', 'YENI']);
});

test('son kısıt / parametre silinince VOLTCAD_GC kaydı kaynaktan da çıkarılır', () => {
  const src = fixture((d) => { d.vcParams = [{ name: 'A', expr: '5', unit: 'none', desc: '' }]; d.addEntities('x', [line('0')]); });
  assert.ok(src.includes('VOLTCAD_GC'));
  const doc = openDxf(src);
  assert.equal(doc.vcParams.length, 1);
  doc.vcParams = [];
  const out = writeDxf2004(doc);
  clean(out);
  assert.ok(!out.includes('VOLTCAD_GC'));
});

test('dış referans yolu değişince BLOCK kaydı güncellenir', () => {
  const src = fixture((d) => {
    d.blocks.set('ALTLIK', { name: 'ALTLIK', basePoint: { x: 0, y: 0, z: 0 }, entities: [], _xref: { path: 'eski.dwg', status: 'notfound' } });
    d.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'ALTLIK', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  });
  const doc = openDxf(src), b = doc.blocks.get('ALTLIK');
  assert.ok(b._xref);
  assert.ok(norm(writeDxf2004(doc)) === norm(src));
  doc.blocks.set('ALTLIK', { ...b, _xref: { ...b._xref, path: 'yeni.dwg', overlay: true } });
  const out = writeDxf2004(doc);
  clean(out);
  const S = parseSource(out), r = S.recs[sourceBlocks(S).find((x) => x.name === 'ALTLIK').begin];
  assert.equal(recVal(S, r, 1), 'yeni.dwg'); assert.equal(recVal(S, r, 70), '12');
});

test('silinen nesnenin uzun ve ters sıralı sahiplik zinciri doğrusal sürede temizlenir', () => {
  const N = 30000;
  let root = null;
  const src = fixture((d) => { d.addEntities('x', [line('0'), line('0', 2)]); }, (t) => {
    const S = parseSource(t);
    root = S.recs.find((r) => r.type === 'LINE').h;
    const h = (i) => (0x100000 + i).toString(16).toUpperCase(), rows = [];
    for (let i = N - 1; i >= 0; i--) rows.push(`  0\r\nXRECORD\r\n  5\r\n${h(i)}\r\n330\r\n${i ? h(i - 1) : root}\r\n100\r\nAcDbXrecord\r\n280\r\n1\r\n`);
    return insBefore(t, t.indexOf('  0\r\nENDSEC', t.indexOf('  2\r\nOBJECTS')), rows.join('')).replace(/(\$HANDSEED\r\n  5\r\n)[0-9A-F]+/, '$1200000');
  });
  const doc = openDxf(src), it = itemByHandle(doc, root);
  doc.commit('sil', [{ id: it.id, before: structuredClone(it.e), after: null }]);
  const t0 = performance.now();
  const out = writeDxf2004(doc);
  const ms = performance.now() - t0;
  clean(out);
  assert.equal(PW.lastPatchReport.objDropped, N);
  assert.ok(ms < 8000, `${ms} ms`);
});
