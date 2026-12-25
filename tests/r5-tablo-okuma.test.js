// Tablo işinin okuma denetiminde bulunan kusurun gerileme testleri: hücredeki bloğun öznitelik değerleri düzenlemede kaybolmaz
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseSource } from '../src/dxf/sourcedoc.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import { toTable } from '../src/table/hooks.js';
import '../src/ext/dxfpatch.js';
import '../src/ext/vcad2.js';
import { setText, cellAt, copyCells, pasteCells, sanitizeTable } from '../src/table/model.js';
import { tableEntities, styleFor } from '../src/table/geom.js';
import { editTable } from '../src/ext/table.js';
import { findInDoc, buildReplacePatch } from '../src/text/findreplace.js';
import { saveReport } from '../src/lossreport.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function open(txt) {
  const b = Buffer.from(txt, 'latin1'), doc = new CadDocument();
  doc.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 't.dxf', b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), 't.dxf');
  return doc;
}
const save = (doc) => { const r = writeDxf2004(doc, { patch: true }); return typeof r === 'string' ? r : r.text; };
const P = (x, y) => ({ x, y, z: 0 });
const tableOf = (doc) => [...doc.items.values()].find((it) => it.e._tbl);
const G = (...a) => a.map(([c, v]) => `${c}\n${v}`).join('\n') + '\n';
const attdef = (tag, text, y, o = {}) => ({ type: 'ATTDEF', layer: '0', colorIndex: 256, tag, prompt: tag, text, startPoint: P(1, y), endPoint: P(1, y), textHeight: 1, rotation: 0, halign: 0, valign: 0, flags: 0, ...o });
const VALS = [['KOD', 'PANO-A1'], ['GUC', '12 kW'], ['KOD', 'ikinci']];

/** 1 × 2 tablo: PANO bloklu hücre (iki kez aynı etiketli üç öznitelik, biri de sabit) + metin; bad: ATTDEF tutamaçları tanınmaz; lost: hücrenin blok tutamacı tanınmaz; loose: *T bloğunda ekleme yerine dağınık çizim; ord: öznitelik kayıtlarının dosyadaki sırası */
function fixture({ bad = false, only = false, lost = false, loose = false, ord = [0, 1, 2] } = {}) {
  const d0 = new CadDocument();
  const defs = [attdef('SABIT', 'S', 5, { flags: 2 }), attdef('KOD', '?', 1), attdef('GUC', '0', 3), attdef('KOD', '-', 4)];
  d0.blocks.set('PANO', { name: 'PANO', basePoint: P(0, 0), entities: [...(only ? [] : [{ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(8, 6) }]), ...defs] });
  const ln = (a, b) => ({ type: 'LINE', layer: '0', startPoint: a, endPoint: b });
  const pano = { type: 'INSERT', layer: '0', name: 'PANO', insertionPoint: P(6, -8), xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: VALS.map(([tag, text], i) => ({ ...attdef(tag, text, i), type: 'ATTRIB', startPoint: P(7, -7 + i), endPoint: P(7, -7 + i) })) };
  d0.blocks.set('*T1', { name: '*T1', basePoint: P(0, 0), entities: [ln(P(0, 0), P(40, 0)), ln(P(0, -10), P(40, -10)), ln(P(0, 0), P(0, -10)), ln(P(20, 0), P(20, -10)), ln(P(40, 0), P(40, -10)), ...(loose ? [ln(P(6, -8), P(14, -2))] : [pano]), { type: 'MTEXT', layer: '0', text: 'Ad', textHeight: 3, attachmentPoint: 5, insertionPoint: P(30, -5), rectWidth: 18 }] });
  d0.addEntities('x', [{ type: 'INSERT', layer: '0', name: '*T1', insertionPoint: P(100, 200), xScale: 1, yScale: 1, zScale: 1, rotation: 0 }, ...(loose ? [{ ...pano, insertionPoint: P(500, 0) }] : [])]);
  const s = save(d0).replace(/\r\n/g, '\n'), S = parseSource(s), has = (r, v) => S.vl.slice(r.s, r.e).some((x) => x.trim() === v), hOf = (r) => S.vl[[...Array(r.e - r.s).keys()].map((i) => i + r.s).find((i) => +S.code[i] === 5)].trim();
  const ins = S.recs.find((r) => r.type === 'INSERT' && r.sec === 'ENTITIES'), br = (n) => hOf(S.recs.find((r) => r.type === 'BLOCK_RECORD' && has(r, n)));
  const ad = S.recs.filter((r) => r.type === 'ATTDEF' && !has(r, 'SABIT')).map(hOf);
  assert.equal(ad.length, 3);
  const head = (type, t) => [[171, type], [172, 0], [173, 0], [174, 0], [175, 1], [176, 1], [177, 0], [178, 0], [145, '0.0'], ...t];
  const rec = G([0, 'ACAD_TABLE'], [5, hOf(ins)], [330, ins.own], [100, 'AcDbEntity'], [8, 0], [100, 'AcDbBlockReference'], [2, '*T1'], [10, '100.0'], [20, '200.0'], [30, '0.0'],
    [100, 'AcDbTable'], [342, 0], [343, br('*T1')], [11, '1.0'], [21, '0.0'], [31, '0.0'], [90, 22], [91, 1], [92, 2], [93, 0], [94, 0], [95, 0], [96, 0], [141, '10.0'], [142, '20.0'], [142, '20.0'], [280, 1], [281, 1],
    ...head(2, [[340, lost ? 'FFFE' : br('PANO')], [144, '1.0'], [179, ord.length], ...ord.flatMap((i) => [[331, bad ? 'FFFF' : ad[i]], [300, VALS[i][1]]])]), ...head(1, [[344, 0], [1, 'Ad']]));
  const L = s.split('\n');
  L.splice(ins.s * 2, (ins.e - ins.s) * 2, ...rec.trimEnd().split('\n'));
  return L.join('\n').replace(/\n/g, '\r\n');
}
const attrs = (doc, it) => (doc.blocks.get(it.e.name).entities.find((e) => e.type === 'INSERT')?.attribs || []).map((a) => [a.tag, typeof a.text === 'object' ? a.text.text : a.text]);

for (const o of [{}, { bad: true }, { only: true }]) test(`bloklu hücrenin öznitelikleri düzenleme ve gidiş dönüşte korunur ${JSON.stringify(o)}`, () => {
  const doc = open(fixture(o)), it = tableOf(doc);
  assert.deepEqual(cellAt(it.e._tbl, 0, 0).blk.att, VALS);
  doc.modifyIds('düzenle', [it.id], (e) => { setText(e._tbl, 0, 1, 'Yeni'); });
  assert.deepEqual(attrs(doc, tableOf(doc)), VALS);
  assert.ok(tableOf(doc).prims.some((p) => p.t === 'text' && p.str === 'PANO-A1'), 'çizimde görünür');
  const d2 = open(save(doc)), t2 = tableOf(d2);
  assert.ok(t2, 'tablo olarak açılır');
  assert.deepEqual(attrs(d2, t2), VALS);
  d2.modifyIds('yine', [t2.id], (e) => { setText(e._tbl, 0, 1, 'Üçüncü'); });
  assert.deepEqual(attrs(d2, tableOf(d2)), VALS);
});

test('öznitelik değeri başka programda değişirse eski model kullanılmaz', () => {
  const doc = open(fixture()), it = tableOf(doc);
  doc.modifyIds('düzenle', [it.id], (e) => { setText(e._tbl, 0, 1, 'Yeni'); });
  const d2 = open(save(doc).replaceAll('PANO-A1', 'PANO-B7'));
  assert.equal(tableOf(d2), undefined);
  const e = [...d2.items.values()].find((x) => x.e.type === 'INSERT').e;
  assert.deepEqual(toTable(d2, e)._tbl.cells[0][0].blk.att, [['KOD', 'PANO-B7'], ...VALS.slice(1)]);
});

test('çizimden kurulan tablo, kopyalanan hücre ve bozuk girdi', () => {
  const doc = open(fixture()), T = structuredClone(tableOf(doc).e._tbl);
  pasteCells(T, { r1: 0, c1: 1, r2: 0, c2: 1 }, copyCells(T, { r1: 0, c1: 0, r2: 0, c2: 0 }));
  assert.equal(tableEntities(doc, T, styleFor(doc, T)).filter((e) => e.type === 'INSERT' && e.attribs?.[1].text === '12 kW').length, 2);
  T.cells[0][0].blk.att = [['A', 5], 'x', null, ['B', 'b']];
  assert.deepEqual(sanitizeTable(T).cells[0][0].blk.att, [['B', 'b']]);
  doc.blocks.set('YAZI', { name: 'YAZI', basePoint: P(0, 0), entities: [{ type: 'TEXT', layer: '0', text: 'X', startPoint: P(0, 0), textHeight: 2, rotation: 0 }] });
  T.cells[0][0].blk = { name: 'YAZI', k: 1, auto: 0 };
  assert.ok(tableEntities(doc, T, styleFor(doc, T)).some((e) => e.name === 'YAZI'), 'yalnız yazılı blok düşmez');
  T.cells[0][0].blk = { name: 'PANO', k: 1, auto: 0 }; // eski kayıt: öznitelik verisi yok, uydurulmaz
  assert.equal(tableEntities(doc, T, styleFor(doc, T)).find((e) => e.type === 'INSERT').attribs, undefined);
});

test('hücrenin blok tutamacı tanınmazsa blok, tablonun çiziminden bulunur', () => {
  const doc = open(fixture({ lost: true })), it = tableOf(doc);
  assert.deepEqual(cellAt(it.e._tbl, 0, 0).blk, { name: 'PANO', k: 1, auto: 0, att: VALS });
  doc.modifyIds('düzenle', [it.id], (e) => { setText(e._tbl, 0, 1, 'Yeni'); });
  assert.deepEqual(attrs(doc, tableOf(doc)), VALS);
  const d2 = open(save(doc));
  assert.deepEqual(attrs(d2, tableOf(d2)), VALS);
});

test('bloğu hiç bulunamayan hücre: tablo düzenlenmez, çizimi ve kaydı durur', async () => {
  const src = fixture({ lost: true, loose: true }), doc = open(src), it = [...doc.items.values()][0];
  const slanted = (d, e) => d.blocks.get(e.name).entities.some((x) => x.type === 'LINE' && x.startPoint.x === 6 && x.endPoint.x === 14);
  assert.equal(it.e.type, 'INSERT');
  assert.equal(it.e._tbl, undefined);
  assert.equal(toTable(doc, it.e), null);
  assert.ok(slanted(doc, it.e));
  const msg = [];
  assert.equal(await editTable({ editor: { doc }, app: { message: (m, bad) => msg.push([m, bad]) } }, it.id), false);
  assert.match(msg[0][0], /bloğu bulunamadı/);
  assert.equal(msg[0][1], true);
  assert.match(save(doc), /ACAD_TABLE[\s\S]*PANO-A1/, 'dokunulmayan tablo kaynaktaki gibi yazılır');
  doc.modifyIds('taşı', [it.id], (e) => { e.insertionPoint = { ...e.insertionPoint, x: 150 }; });
  const q = { query: 'Ad', matchCase: true }, rp = buildReplacePatch(doc, findInDoc(doc, 'Ad', q), 'Yeni', q);
  assert.deepEqual([rp.count, rp.tables, rp.blocks.size], [0, 1, 0], 'yalnız çizimi değişen tablo kayıtta geri dönerdi');
  const s2 = save(doc), d2 = open(s2), e2 = [...d2.items.values()][0].e;
  assert.match(s2, /\n *0\r\nACAD_TABLE\r\n[\s\S]*PANO-A1/, 'taşınan tablo da ACAD_TABLE kalır');
  assert.equal(saveReport(doc, { patch: true }).kept.ACAD_TABLE, 1);
  assert.equal(e2.insertionPoint.x, 150);
  assert.ok(slanted(d2, e2));
  assert.equal(toTable(d2, e2), null, 'yeniden açılınca da düzenlenmez');
});

for (const ord of [[2, 1, 0], [1, 2, 0], [2]]) test(`aynı etiketli özniteliklerin değerleri dosyadaki sıradan etkilenmez ${ord}`, () => {
  const doc = open(fixture({ ord })), it = tableOf(doc), ok = (d) => { const a = attrs(d, tableOf(d)); if (ord.length === 3) assert.deepEqual(a, VALS); else { assert.deepEqual(a[2], VALS[2]); assert.notEqual(a[0][1], 'ikinci'); } };
  doc.modifyIds('düzenle', [it.id], (e) => { setText(e._tbl, 0, 1, 'Yeni'); });
  ok(doc);
  ok(open(save(doc)));
});
