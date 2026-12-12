// SEMAURET: DXF 2004 gidiş-dönüşü — sayfa / devre işaretleri (VOLTCAD XDATA "schemgen") ve sayfa ızgarası korunur,
// sayfalar kayıtsız yüklemede işaretlerden tanınır, çapraz referans güncel kalır, yeniden üretim yinelemez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { refdesFromLibredwg } from '../src/refdesdxf.js';
import { crossrefFindings } from '../src/crossref.js';
import { generate, scanGenerated, breakPairs } from '../src/schemgen.js';
import '../src/ext/dxfcompat.js'; // VOLTCAD XDATA yazıcısı + geri yükleme
import '../src/ext/refdes.js'; // VOLTCAD_REFDES XRECORD (sayfa no, ızgara)
import '../src/ext/devices.js'; // _cref / _fnKind XDATA alanları
import '../src/ext/vcad2.js'; // kalıcı UID
import '../src/ext/schemgen.js'; // _sg XDATA alanı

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
const SIX = [
  { panel: 'MCC-1', no: '1', name: 'Pompa 1', load: 'motor', pKw: 5.5 },
  { panel: 'MCC-1', no: '2', name: 'Pompa 2', load: 'motor', pKw: 7.5 },
  { panel: 'MCC-1', no: '3', name: 'Fan', load: 'motor', pKw: 11 },
  { panel: 'MCC-1', no: '4', name: 'Kompresör', load: 'motor', pKw: 15 },
  { panel: 'MCC-1', no: '5', name: 'Karıştırıcı', load: 'motor', pKw: 2.2 },
  { panel: 'MCC-1', no: '6', name: 'Besleme pompası', load: 'motor', pKw: 30, vfd: true },
];

test('DXF 2004: SEMAURET sayfaları işaretlerden tanınır; çapraz referans güncel; yeniden üretim yinelemez', () => {
  const md = new CadDocument();
  generate(md, { circuits: SIX });
  const back = reload(writeDxf2004(md));
  const names = back.layouts.map((L) => L.name);
  for (const n of ['SEMA-1', 'SEMA-2', 'SEMA-3']) assert.ok(names.includes(n), n);
  const sc = scanGenerated(back);
  assert.equal(sc.length, 3);
  assert.deepEqual(sc.map((p) => p.circuits.length), [2, 3, 1]);
  assert.deepEqual(sc.map((p) => p.locked), [false, false, false]);
  assert.deepEqual(crossrefFindings(back).filter((f) => f.severity !== 'info').map((f) => `${f.code} ${f.message}`), []);
  assert.ok(breakPairs(back, sc.map((p) => p.L)).every((p) => p.ok));
  const r = generate(back, { circuits: SIX });
  assert.equal(r.pages.length, 3);
  assert.deepEqual(r.kept, []);
  assert.equal(scanGenerated(back).length, 3, 'eski sayfalar yerini yenilerine bıraktı');
  assert.deepEqual(crossrefFindings(back).map((f) => f.code), []);
});
