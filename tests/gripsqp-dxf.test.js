// GROUP → DXF 2004 (OBJECTS/ACAD_GROUP): ezdxf recover denetimi + doc.groups geri okuma, libredwg ile geri yükleme
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { createGroup, groupsFromLibredwg } from '../src/groups.js';
import '../src/ext/gripsqp.js'; // DXF gözlemcisi + sonlandırıcı + yükleme kancası kaydı

let hasEzdxf = true;
try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { hasEzdxf = false; }

const PY = `import ezdxf, sys, json
from ezdxf import recover
doc, aud = recover.readfile(sys.argv[1])
out = {"errors": [str(x.message) for x in aud.errors], "fixes": [str(x.message) for x in aud.fixes], "groups": {}}
for name, g in doc.groups:
    ents = list(g)
    out["groups"][name] = {"desc": g.dxf.description, "selectable": g.dxf.selectable, "unnamed": g.dxf.unnamed,
        "types": sorted(e.dxftype() for e in ents), "reactors": all(g.dxf.handle in e.get_reactors() for e in ents)}
print(json.dumps(out, ensure_ascii=False))`;

function sampleDoc() {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI');
  const [ln, ci, pl, ins, mt, other] = doc.addEntities('ekle', [
    { type: 'LINE', layer: 'E-AYD', colorIndex: 256, startPoint: { x: 0, y: 0 }, endPoint: { x: 1000, y: 0 } },
    { type: 'CIRCLE', layer: 'E-AYD', colorIndex: 256, center: { x: 500, y: 500 }, radius: 150 },
    { type: 'LWPOLYLINE', layer: 'E-PRIZ', colorIndex: 256, flag: 1, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 400, y: 0, bulge: 1 }, { x: 400, y: 400, bulge: 0 }] },
    { type: 'INSERT', layer: 'E-PRIZ', colorIndex: 256, name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: 200, y: 200 }, xScale: 100, yScale: 100, zScale: 100, rotation: 0 },
    { type: 'MTEXT', layer: 'E-PRIZ', colorIndex: 256, insertionPoint: { x: 0, y: -200 }, textHeight: 50, rectWidth: 0, attachmentPoint: 1, text: 'PRİZ HATTI', rotation: 0 },
    { type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 900 }, endPoint: { x: 100, y: 900 } },
  ]);
  // MLEADER birden çok varlık olarak yazılır (LEADER + MTEXT): ikisi de grup üyesi olmalı
  const [ml] = doc.addEntities('m', [{ type: 'MULTILEADER', layer: '0', textHeight: 100, arrowheadSize: 80, textContent: 'KABLO TAVASI', textAnchor: { x: 1200, y: 900 },
    leaderSections: [{ leaderLines: [{ vertices: [{ x: 0, y: 0 }] }], lastLeaderLinePoint: { x: 1000, y: 800 }, doglegVector: { x: 1, y: 0 }, doglegLength: 150 }] }]);
  createGroup(doc, { name: 'NOT-1', ids: [ml] });
  createGroup(doc, { name: 'AYDINLATMA-Ş', desc: 'Salon armatürleri', ids: [ln, ci] });
  createGroup(doc, { name: 'PRIZ-1', desc: 'Priz linyesi', selectable: false, ids: [pl, ins, mt] });
  createGroup(doc, { unnamed: true, ids: [ln, pl] }); // bir nesne iki grupta
  return { doc, ids: { ln, ci, pl, ins, mt, other } };
}

test('GROUP: DXF 2004 → ezdxf recover 0 hata / 0 düzeltme, doc.groups üyeleri ve reaktörler', { skip: !hasEzdxf && 'ezdxf yok' }, () => {
  const { doc } = sampleDoc();
  const txt = writeDxf2004(doc);
  const file = path.join(os.tmpdir(), `voltcad-groups-${process.pid}.dxf`);
  fs.writeFileSync(file, txt);
  const r = JSON.parse(execFileSync('python3', ['-c', PY, file]).toString());
  console.log('ezdxf:', JSON.stringify(r));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.fixes, []); // eksik kalıcı reaktör vb. düzeltme gerekmedi
  assert.deepEqual(Object.keys(r.groups).sort(), ['*A1', 'AYDINLATMA-Ş', 'NOT-1', 'PRIZ-1']);
  assert.deepEqual(r.groups['NOT-1'].types, ['LEADER', 'MTEXT']);
  assert.equal(r.groups['NOT-1'].reactors, true);
  assert.deepEqual(r.groups['AYDINLATMA-Ş'], { desc: 'Salon armatürleri', selectable: 1, unnamed: 0, types: ['CIRCLE', 'LINE'], reactors: true });
  assert.deepEqual(r.groups['PRIZ-1'], { desc: 'Priz linyesi', selectable: 0, unnamed: 0, types: ['INSERT', 'LWPOLYLINE', 'MTEXT'], reactors: true });
  assert.deepEqual(r.groups['*A1'], { desc: '', selectable: 1, unnamed: 1, types: ['LINE', 'LWPOLYLINE'], reactors: true });
  fs.rmSync(file, { force: true });
});

test('GROUP: DXF 2004 → libredwg geri okuma → yükleme kancası doc.groups kurar', async () => {
  const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const { doc } = sampleDoc();
  const buf = Buffer.from(writeDxf2004(doc), 'latin1');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  const ptr = lib.dwg_read_data(ab, Dwg_File_Type.DXF);
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const db = { header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries, blocks: raw.tables.BLOCK_RECORD.entries, entities: raw.entities, groups: groupsFromLibredwg(raw.objects) };
  assert.equal(db.groups.length, 4);
  const d2 = new CadDocument();
  d2.load(db, 'geri.dxf');
  const byName = Object.fromEntries([...d2.groups.values()].map((g) => [g.unnamed ? '*A' : g.name, g]));
  const types = (g) => g.ids.map((id) => d2.items.get(id).e.type).sort();
  assert.deepEqual(Object.keys(byName).sort(), ['*A', 'AYDINLATMA-Ş', 'NOT-1', 'PRIZ-1']); // \U+015E kaçışı çözülür
  assert.equal(byName['AYDINLATMA-Ş'].desc, 'Salon armatürleri');
  assert.deepEqual(types(byName['AYDINLATMA-Ş']), ['CIRCLE', 'LINE']);
  assert.equal(byName['PRIZ-1'].selectable, false);
  assert.deepEqual(types(byName['PRIZ-1']), ['INSERT', 'LWPOLYLINE', 'MTEXT']);
  assert.deepEqual(types(byName['*A']), ['LINE', 'LWPOLYLINE']);
  // grup olmayan yeni belge: kanca grupları sıfırlar
  d2.load({ layers: [], blocks: [], entities: [], header: {} }, 'bos.dxf');
  assert.equal(d2.groups.size, 0);
});

test('GROUP yokken DXF çıktısı değişmez (GROUP nesnesi yazılmaz)', () => {
  const doc = new CadDocument();
  doc.addEntities('ekle', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } }]);
  const txt = writeDxf2004(doc);
  assert.ok(!txt.includes('AcDbGroup'));
  assert.ok(!/\r\nLINE\r\n\s*5\r\n[0-9A-F]+\r\n102\r\n/.test(txt)); // varlığa reaktör eklenmedi
});
