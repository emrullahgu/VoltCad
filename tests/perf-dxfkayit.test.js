// Büyük çizimde DXF kaydı: değişmeyen varlığın kaydı baştan üretilmez (src/dxf/keepstub.js); çıktı tam üretimle bayt bayt aynıdır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import * as PW from '../src/dxf/patchwriter.js';
import { stubOptions, stubStats, stubbable, writeStub } from '../src/dxf/keepstub.js';
import { createGroup } from '../src/groups.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dxfpatch.js';
import '../src/ext/layerstates.js';
import '../src/ext/gripsqp.js';
import '../src/ext/constraints2.js';
import '../src/ext/xref.js';
import '../src/ext/fields.js';
import '../src/ext/annot.js';
import '../src/ext/region.js';
import '../src/ext/vcad2.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function openDxf(txt) {
  const buf = Buffer.from(txt, 'latin1');
  const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  const doc = new CadDocument();
  doc.load(db, 'k.dxf');
  return doc;
}
/** Aynı belge: başlıkla ve tam üretimle → [metin, metin, başlık sayısı, yeniden yazım] */
function both(doc) {
  const min = stubOptions.min;
  stubOptions.min = 0;
  try {
    Object.assign(stubStats, { stub: 0, full: 0, redo: 0 });
    const a = writeDxf2004(doc), n = stubStats.stub, redo = stubStats.redo, ra = PW.lastPatchReport;
    stubOptions.enabled = false;
    return { a, b: writeDxf2004(doc), n, redo, ra, rb: PW.lastPatchReport };
  } finally { stubOptions.enabled = true; stubOptions.min = min; }
}
const P = (x, y) => ({ x, y, z: 0 });
/** Karma çizim: her yalın tür, öznitelikli ekleme, ölçü, blok */
function mixed(n = 60) {
  const d = new CadDocument();
  d.addLayer('E-01', '#ff0000'); d.addLayer('Ölçü', '#00ff00');
  d.blocks.set('SYM', { name: 'SYM', basePoint: P(0, 0), entities: [{ type: 'CIRCLE', layer: '0', center: P(0, 0), radius: 5 }, { type: 'ATTDEF', layer: '0', tag: 'ETIKET', text: '', textHeight: 3, startPoint: P(6, 0) }] });
  const L = [];
  for (let i = 0; i < n; i++) {
    const x = i * 50, layer = i % 2 ? 'E-01' : 'Ölçü';
    L.push({ type: 'LINE', layer, startPoint: P(x, 0), endPoint: P(x + 10.123456, 7) }, { type: 'CIRCLE', layer, center: P(x, 20), radius: 4 },
      { type: 'ARC', layer, center: P(x, 40), radius: 4, startAngle: 0.3, endAngle: 2 }, { type: 'LWPOLYLINE', layer, flag: 1, vertices: [{ x, y: 60 }, { x: x + 9, y: 60, bulge: 0.4 }, { x, y: 70 }] },
      { type: 'TEXT', layer, text: 'Şalter ' + i, textHeight: 3, startPoint: P(x, 80) }, { type: 'MTEXT', layer, text: 'Not\\P' + i, textHeight: 3, insertionPoint: P(x, 90), rectWidth: 20, attachmentPoint: 1 },
      { type: 'INSERT', layer, name: 'SYM', insertionPoint: P(x, 100), xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [{ type: 'ATTRIB', layer, tag: 'ETIKET', text: { text: 'S' + i, textHeight: 3, startPoint: P(x + 6, 100) } }] },
      { type: 'HATCH', layer, patternName: 'SOLID', solidFill: 1, boundaryPaths: [{ boundaryPathTypeFlag: 2, vertices: [{ x, y: 120 }, { x: x + 8, y: 120 }, { x, y: 128 }] }] },
      { type: 'POINT', layer, position: P(x, 140) }, { type: 'DIMENSION', layer, subType: 0, dimensionType: 0, subDefinitionPoint1: P(x, 150), subDefinitionPoint2: P(x + 20, 150), definitionPoint: P(x + 20, 160), textPoint: P(x + 10, 160) });
  }
  d.addEntities('x', L);
  return writeDxf2004(d);
}
const move = (e) => { for (const k of ['startPoint', 'endPoint', 'center', 'insertionPoint', 'position']) if (e[k]?.x != null) e[k].x += 3; for (const v of e.vertices || []) v.x += 3; };
const same = (r) => { assert.equal(r.a === r.b, true, 'çıktı farklı'); assert.deepEqual(r.ra, r.rb); assert.equal(r.redo, 0); };

test('değişmeyen varlıkta yalnız başlık üretilir; kayıt tam üretimle bayt bayt aynı', () => {
  const doc = openDxf(mixed()), items = [...doc.items.values()], ids = items.map((x) => x.id);
  let r = both(doc);
  same(r);
  assert.ok(r.n > items.length * 0.85, `${r.n} / ${items.length}`);
  doc.modifyIds('taşı', ids.filter((_, i) => i % 7 === 0), move);
  doc.deleteIds('sil', ids.filter((_, i) => i % 7 === 1).slice(0, 30));
  doc.addEntities('ekle', [{ type: 'LINE', layer: 'Yeni', startPoint: P(0, 0), endPoint: P(5, 5) }, { type: 'TEXT', layer: '0', text: 'Yeni', textHeight: 3, startPoint: P(1, 1) }]);
  doc.addLayer('Yeni', '#0000ff');
  r = both(doc);
  same(r);
  assert.equal(r.ra.changed > 0 && r.ra.deleted === 30 && r.ra.added === 2, true);
  assert.ok(r.n < items.length && r.n > items.length * 0.6);
});

test('grup üyeliği ve UID başvurusu (kısıt) değişmeyen varlıkta da yazılır', () => {
  // başka programın dosyası gibi: varlıklarda VOLTCAD XDATA'sı (UID) yok
  const doc = openDxf(mixed().replace(/1001\r\nVOLTCAD\r\n(1000\r\n.*\r\n)+/g, '')), lines = [...doc.items.values()].filter((x) => x.e.type === 'LINE').map((x) => x.id);
  createGroup(doc, { name: 'G1', ids: lines.slice(0, 5) });
  same(both(doc));
  doc.constraints.push({ id: 1, type: 'parallel', a: { id: lines[2] }, b: { id: lines[3] } });
  const r = both(doc);
  same(r);
  assert.ok(r.n > 0 && r.ra.uidAdded > 0, JSON.stringify(r.ra));
});

for (const f of ['example_2000.dxf', 'layout_test.dxf', 'test3d.dxf']) {
  test(`örnek çizimde rastgele düzenleme sonrası aynı çıktı: ${f}`, () => {
    const doc = openDxf(fs.readFileSync(fileURLToPath(new URL(`../samples/${f}`, import.meta.url)), 'latin1'));
    same(both(doc));
    let s = 7;
    const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
    for (let k = 0; k < 6; k++) {
      const ids = [...doc.items.keys()].filter(() => rnd() < 0.15);
      if (k % 3 === 2) doc.deleteIds('sil', ids.slice(0, 2)); else doc.modifyIds('d', ids, move);
      const r = both(doc);
      assert.equal(r.a === r.b, true, `${k}. adım farklı`);
    }
  });
}

test('yama yolu bırakılırsa çizim eksiksiz baştan yazılır', () => {
  const doc = openDxf(mixed(10));
  doc._srcDxf.text = doc._srcDxf.text.replace('AC1018', 'AC1009'); // kaynak kullanılamaz
  const min = stubOptions.min; stubOptions.min = 0; stubStats.redo = 0;
  let out;
  try { out = writeDxf2004(doc); } finally { stubOptions.min = min; }
  assert.equal(stubStats.redo, 1);
  assert.equal(out, writeDxf2004(doc, { patch: false }));
  assert.equal(openDxf(out).items.size, doc.items.size);
});

test('yazım sırasında değişen varlık: başlık bırakılır, güncel hali yazılır', async () => {
  const { registry } = await import('../src/ext-api.js');
  const doc = openDxf(mixed(10)), it = [...doc.items.values()].find((x) => x.e.type === 'CIRCLE');
  const fn = () => { it.e.radius = 77.5; };
  registry.dxfFinalizers.push(fn);
  const min = stubOptions.min; stubOptions.min = 0; stubStats.redo = 0;
  try { assert.match(writeDxf2004(doc), /\r\n 40\r\n77\.5\r\n/); } finally { stubOptions.min = min; registry.dxfFinalizers.splice(registry.dxfFinalizers.indexOf(fn), 1); }
  assert.equal(stubStats.redo, 1);
});

test('eklenti verisi taşıyan ya da yalın olmayan varlık başlıkla geçiştirilmez', () => {
  const blocks = new Map([['A', {}]]);
  assert.equal(stubbable({ type: 'LINE' }, blocks), true);
  for (const e of [{ type: 'LINE', _pass: {} }, { type: 'TEXT', _field: 'x' }, { type: 'DIMENSION' }, { type: 'POLYLINE3D' }, { type: 'INSERT', name: 'YOK' }, { type: 'INSERT', name: 'A', attribs: [{ type: 'ATTRIB', _pass: {} }] }]) assert.equal(stubbable(e, blocks), false, JSON.stringify(e));
  const a = []; let n = 0;
  writeStub(a, { type: 'INSERT', name: 'A', attribs: [{ type: 'ATTRIB' }] }, '1F', () => 'H' + n++);
  assert.deepEqual(a.filter((p) => p[0] === 0).map((p) => p[1]), ['INSERT', 'ATTRIB', 'SEQEND']);
});

// alan başka programda düz metin olarak yazılmış: VOLTCAD_FIELD XDATA'sı, dolayısıyla INSERT'te _pass yok
test('kayıt anı alanı yalnız değişmemiş antet özniteliğindeyse de güncellenir (bütün varlıklar başlıkla yazılabilirken)', async () => {
  const { fieldEnv } = await import('../src/fields.js');
  const was = fieldEnv.base, min = stubOptions.min;
  try {
    const d = new CadDocument();
    d.blocks.set('ANTET', { name: 'ANTET', basePoint: P(0, 0), entities: [{ type: 'CIRCLE', layer: '0', center: P(0, 0), radius: 5 }, { type: 'ATTDEF', layer: '0', tag: 'AD', text: '', textHeight: 3, startPoint: P(6, 0) }] });
    d.addEntities('x', [...Array.from({ length: 20 }, (_, i) => ({ type: 'LINE', layer: '0', startPoint: P(i, 0), endPoint: P(i, 9) })),
      { type: 'INSERT', layer: '0', name: 'ANTET', insertionPoint: P(0, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [{ type: 'ATTRIB', layer: '0', tag: 'AD', text: { text: 'XALANX', textHeight: 3, startPoint: P(6, 0) } }] }]);
    const doc = openDxf(writeDxf2004(d).replace('XALANX', '%<DOSYA>%')), ins = [...doc.items.values()].find((x) => x.e.type === 'INSERT').e;
    assert.deepEqual([ins._pass, ins.attribs[0].text.text], [undefined, '%<DOSYA>%']);
    fieldEnv.base = () => ({ file: { name: 'Yeni.dxf', path: null }, project: {}, custom: {} });
    stubOptions.min = 0; Object.assign(stubStats, { stub: 0, full: 0, redo: 0 });
    const out = writeDxf2004(doc);
    assert.match(out, /\r\nYeni[^\r]*\r\n/);
    assert.equal(PW.lastPatchReport.changed, 1);
    assert.deepEqual([stubStats.stub, stubStats.redo], [20, 0]);
    assert.equal(stubbable(ins, doc.blocks), false, 'alanlı öznitelik');
  } finally { stubOptions.min = min; fieldEnv.base = was; }
});
