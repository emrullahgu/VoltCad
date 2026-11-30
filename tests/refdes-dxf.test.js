// Proje yapısı + sayfa üst verisi + cihaz etiketleri: .vcad (docExt) ve DXF 2004 (XRECORD + ATTRIB + VOLTCAD XDATA) gidiş-dönüş
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { registry } from '../src/ext-api.js';
import { ensureData, upsertNode, setSheet, MODEL_SHEET } from '../src/projstruct.js';
import { applyDeviceTag, getTag, collectDevices, DT_TAG, FN_TAG, LOC_TAG } from '../src/devtag.js';
import { refdesRecordPairs, parseRefdesRecord, refdesFromLibredwg, asciiJson, REFDES_XRECORD } from '../src/refdesdxf.js';
import '../src/ext/dxfcompat.js'; // VOLTCAD XDATA yazıcısı + geri yükleme
import '../src/ext/refdes.js'; // YAPI / SAYFA / DTNUM kayıtları + kalıcılık kancaları

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const ins = (name, x, y) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });

/** LibreDWG ile oku → CadDocument (parser.worker.js ile aynı veri alanları) */
function reload(txt) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const doc = new CadDocument();
  doc.load({ header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries,
    blocks: raw.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: raw.entities,
    layouts: (raw.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    refdes: refdesFromLibredwg(raw.objects) }, 'geri.dxf');
  return doc;
}
function sampleDoc() {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_MCB');
  ensureSymbolBlock(doc, 'VC_KONTAKTOR');
  const [a, b] = doc.addEntities('x', [ins('VC_MCB', 10, 10), ins('VC_KONTAKTOR', 30, 10)]);
  const ea = doc.items.get(a).e, eb = doc.items.get(b).e;
  applyDeviceTag(ea, { dt: '-F1', fn: '=AYD', loc: '+TP1', lock: true }, { block: doc.blocks.get('VC_MCB') });
  applyDeviceTag(eb, { dt: '-Q1', cls: 'QA' }, { block: doc.blocks.get('VC_KONTAKTOR') });
  doc.layouts.push({ name: 'Şema 1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [],
    entities: [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 10, z: 0 } }] });
  const d = ensureData(doc);
  upsertNode(d, '=', 'AYD', 'Aydınlatma — çağrı ışığı');
  upsertNode(d, '+', 'TP1', 'Tali pano 1');
  d.classMap.BENIM = 'K';
  d.classes.push({ kod: 'KX', ust: 'K', ad: 'Özel röle' });
  setSheet(d, 'Şema 1', { pageNo: '3', fn: '=AYD', loc: '+TP1', desc: 'Güç devresi', type: 'multi', grid: { cols: 10, rows: 6, margin: 5 } });
  setSheet(d, MODEL_SHEET, { pageNo: '0', grid: { cols: 4, rows: 3, rect: [0, 0, 100, 60] } });
  return { doc, a, b };
}

test('komut ve sekme kayıtları', () => {
  for (const c of ['PROJECTSTRUCTURE', 'YAPI', 'YAPIAGACI', 'SHEETPROPS', 'SAYFA', 'SAYFAOZELLIK', 'DEVICETAGNUM', 'DTNUM', 'DTNUMARALA', 'DEVICETAG', 'DTATA', 'CIHAZKODU', 'DEVICETAGCHECK', 'DTDENETIM']) assert.ok(registry.commands[c], c);
  for (const a of ['refdesTree', 'refdesSheet', 'refdesNumber', 'refdesTag', 'refdesCheck']) assert.ok(registry.actions[a], a);
  assert.ok(registry.needsSel.has('refdesTag'));
  assert.ok(registry.tabs.some((t) => t.key === 'refdes'));
  assert.ok(registry.nativeHooks.some((k) => k.key === 'refdes'));
  assert.ok(registry.xdataFields.some((f) => f.key === 'dtLock') && registry.xdataFields.some((f) => f.key === 'dtClass'));
});

test('.vcad: yapı verisi docExt.refdes ile, cihaz alanları nesneyle korunur; verisiz dosya eskisini taşımaz', () => {
  const { doc, a } = sampleDoc();
  const o = JSON.parse(JSON.stringify(doc.toNative()));
  assert.ok(o.docExt.refdes);
  const d2 = new CadDocument();
  d2.loadNative(o, 'x.vcad');
  assert.deepEqual(d2.vcRefdes, doc.vcRefdes);
  const e = [...d2.items.values()].map((it) => it.e).find((x) => getTag(x, DT_TAG) === '-F1');
  assert.ok(e._dtLock); assert.equal(getTag(e, FN_TAG), '=AYD'); assert.equal(getTag(e, LOC_TAG), '+TP1');
  assert.equal(doc.items.get(a).e._dtLock, true);
  // veri olmayan proje: önceki yapı verisi kalmaz
  const plain = new CadDocument();
  d2.loadNative(JSON.parse(JSON.stringify(plain.toNative())), 'bos.vcad');
  assert.equal(d2.vcRefdes, undefined);
  assert.equal(plain.toNative().docExt.refdes, undefined, 'boş veri yazılmaz');
});

test('DXF 2004: VOLTCAD_REFDES XRECORD, DT/ISLEV/KONUM öznitelikleri ve kilit/sınıf XDATA geri okunur', () => {
  const { doc } = sampleDoc();
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes(REFDES_XRECORD));
  const d2 = reload(txt);
  assert.deepEqual(d2.vcRefdes, doc.vcRefdes, 'yapı, sayfa (Türkçe adlı pafta dahil) ve eşleme verisi');
  assert.equal(d2.layouts[0].name, 'Şema 1');
  const ents = [...d2.items.values()].map((it) => it.e).filter((e) => e.type === 'INSERT');
  const f1 = ents.find((e) => getTag(e, DT_TAG) === '-F1'), q1 = ents.find((e) => getTag(e, DT_TAG) === '-Q1');
  assert.ok(f1 && q1, 'DT öznitelikleri');
  assert.equal(getTag(f1, FN_TAG), '=AYD'); assert.equal(getTag(f1, LOC_TAG), '+TP1');
  assert.equal(f1.attribs.find((x) => x.tag === 'ISLEV').flags & 1, 1, 'yapı öznitelikleri görünmez');
  assert.equal(f1._dtLock, true, 'kilit XDATA');
  assert.equal(q1._dtClass, 'QA', 'sınıf XDATA');
  // geri okunan belgede cihaz toplama ve tam tanım
  const devs = collectDevices(d2, d2.vcRefdes);
  assert.deepEqual(devs.map((x) => x.full).sort(), ['-Q1', '=AYD+TP1-F1']);
  // ikinci yazım: aynı XRECORD bir kez
  const txt2 = writeDxf2004(d2);
  assert.equal(txt2.split(REFDES_XRECORD).length - 1, 1, 'kök sözlükte tek girdi (yinelenmez)');
  assert.deepEqual(reload(txt2).vcRefdes, doc.vcRefdes);
});

test('XRECORD kodlama: ASCII JSON, parça boyu, bozuk veri', () => {
  assert.equal(refdesRecordPairs(null), null);
  assert.equal(refdesRecordPairs({ nodes: [], sheets: {}, classes: [], classMap: {} }), null, 'boş veri yazılmaz');
  const data = { v: 1, nodes: [{ p: '=', code: 'AYD', desc: 'Işık — ğüşiöç'.repeat(40) }], sheets: {}, classes: [], classMap: {} };
  const pairs = refdesRecordPairs(data);
  assert.equal(pairs[0][0], 90);
  for (const [c, v] of pairs.slice(1)) { assert.equal(c, 300); assert.ok(v.length <= 240); assert.ok(/^[\x20-\x7e]*$/.test(v), 'yalnız ASCII'); }
  assert.deepEqual(parseRefdesRecord(pairs.map(([code, value]) => ({ code, value }))), data);
  assert.ok(!/[^\x00-\x7f]/.test(asciiJson({ a: 'çğ' })));
  assert.equal(parseRefdesRecord([{ code: 300, value: '{bozuk' }]), null);
  assert.equal(parseRefdesRecord([{ code: 300, value: '[1,2]' }]), null);
  assert.equal(parseRefdesRecord(null), null);
  assert.equal(refdesFromLibredwg(null), null);
  assert.equal(refdesFromLibredwg({ DICTIONARY: [{ entries: { [REFDES_XRECORD]: 'AB' } }], XRECORD: [] }), null);
});
