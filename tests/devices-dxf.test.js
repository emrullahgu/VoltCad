// Cihaz işlevleri + çapraz referans: DXF 2004 gidiş-dönüşü (ATTRIB: DT/BN/CREF/KONTAKLAR, VOLTCAD XDATA: _cref / _fnKind)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { SCHEM_SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import { ensureData, setSheet, MODEL_SHEET } from '../src/projstruct.js';
import { refdesFromLibredwg } from '../src/refdesdxf.js';
import { getTag } from '../src/devtag.js';
import { setAttr, projectModel, CREF_TAG } from '../src/devices.js';
import { planCrossref, changeCount, IMG_PREFIX } from '../src/crossref.js';
import '../src/ext/dxfcompat.js'; // VOLTCAD XDATA yazıcısı + geri yükleme
import '../src/ext/refdes.js'; // VOLTCAD_REFDES XRECORD
import '../src/ext/devices.js'; // _cref / _fnKind XDATA alanları
import '../src/ext/vcad2.js'; // kalıcı UID (görüntü sahibi bobin UID'siyle eşleşir)

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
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
const INS = (name, x, y, attrs = {}, extra = {}) => {
  const e = { type: 'INSERT', layer: 'E-KUMANDA', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 10, yScale: 10, zScale: 1, rotation: 0, ...extra };
  for (const [k, v] of Object.entries(attrs)) setAttr(e, k, v);
  return e;
};

test('DXF 2004: işlev öznitelikleri, kontak görüntüsü ve XDATA geri okunur; başvurular güncel kalır', () => {
  const doc = new CadDocument();
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  doc.blocks.set('BENIM', { name: 'BENIM', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 0, y: 1, z: 0 } }] });
  doc.addEntities('ekle', [
    INS('VC_BOBIN', 50, 250, { DT: '-K1', KONTAKLAR: '3P+2NO+2NC', BN: 'A1-A2' }),
    INS('VC_KONTAK_NO', 250, 250, { DT: '-K1', BN: '13-14' }),
    INS('BENIM', 350, 150, { DT: '-K1', BN: '21-22' }, { _fnKind: 'nc' }),
    INS('VC_KESINTI', 380, 60, { KESINTI: 'L1' }), INS('VC_KESINTI', 20, 60, { KESINTI: 'L1' }),
  ]);
  setSheet(ensureData(doc), MODEL_SHEET, { pageNo: '5', grid: { cols: 4, rows: 3, rect: [0, 0, 400, 300] } });
  const p = planCrossref(doc);
  for (const [d, ch] of p.per) d.commit('CAPRAZREF', ch);
  assert.equal(changeCount(planCrossref(doc).per), 0);
  const nImg = [...doc.items.values()].filter((it) => it.e._cref?.startsWith(IMG_PREFIX)).length;
  assert.ok(nImg > 10);

  const back = reload(writeDxf2004(doc));
  const ents = [...back.items.values()].map((it) => it.e);
  const no = ents.find((e) => e.type === 'INSERT' && e.name === 'VC_KONTAK_NO');
  assert.equal(getTag(no, CREF_TAG), '/5.1');
  assert.equal(getTag(no, 'BN'), '13-14');
  const mine = ents.find((e) => e.type === 'INSERT' && e.name === 'BENIM');
  assert.equal(mine._fnKind, 'nc', '_fnKind XDATA');
  assert.equal(getTag(mine, CREF_TAG), '/5.1');
  assert.equal(ents.filter((e) => e._cref?.startsWith(IMG_PREFIX)).length, nImg, 'görüntü nesneleri sahibine bağlı');
  const m = projectModel(back);
  assert.equal(m.byKey.get('-K1').contacts.length, 2);
  assert.equal(m.byKey.get('-K1').capText, '3P+2NO+2NC');
  const again = planCrossref(back);
  assert.equal(changeCount(again.per), 0, `yeniden okunan çizimde güncel: ${JSON.stringify(again.stats)}`);
});
