import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ensureSymbolBlock } from '../src/symbols.js';

const lib = await LibreDwg.create(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url).pathname);
const parse = (buf, dxf) => {
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  const ptr = lib.dwg_read_data(ab, dxf ? Dwg_File_Type.DXF : Dwg_File_Type.DWG);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  return { header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities };
};
let hasEzdxf = true;
try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { hasEzdxf = false; }

function audit(file) {
  const py = `import ezdxf,sys,json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
msp = doc.modelspace()
c = {}
for e in msp: c[e.dxftype()] = c.get(e.dxftype(), 0) + 1
print(json.dumps({"ver": doc.dxfversion, "errors": [str(x.message) for x in auditor.errors], "fixes": len(auditor.fixes), "types": c,
  "layers": [l.dxf.name for l in doc.layers], "texts": [e.dxf.text for e in msp.query("TEXT")][:50], "mtext": [e.plain_text() for e in msp.query("MTEXT")][:20]}))`;
  return JSON.parse(execFileSync('python3', ['-c', py, file]).toString());
}

test('DXF 2004: örnek DWG -> ezdxf denetimi + libredwg geri okuma', { skip: !hasEzdxf && 'ezdxf yok' }, () => {
  const doc = new CadDocument();
  doc.load(parse(fs.readFileSync('samples/example_2018.dwg')), 'x');
  ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI');
  doc.addEntities('ekle', [
    { type: 'MTEXT', layer: 'E-PRIZ', colorIndex: 1, insertionPoint: { x: 0, y: 0 }, textHeight: 50, rectWidth: 0, attachmentPoint: 1, text: 'ŞALT PANOSU\\PNYY 4x16 — ğüşıöç İ', rotation: 0 },
    { type: 'INSERT', layer: 'E-PRIZ', colorIndex: 256, name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: 10, y: 10 }, xScale: 100, yScale: 100, zScale: 100, rotation: 0 },
    { type: 'HATCH', layer: '0', patternName: 'ANSI31', solidFill: 0, patternScale: 10, boundaryPaths: [{ boundaryPathTypeFlag: 3, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 100, y: 0, bulge: 0.5 }, { x: 100, y: 100, bulge: 0 }] }],
      definitionLines: [{ angle: Math.PI / 4, base: { x: 0, y: 0 }, offset: { x: -22.4, y: 22.4 } }] },
  ]);
  const txt = writeDxf2004(doc);
  fs.writeFileSync('/tmp/voltcad-2004.dxf', txt);
  const a = audit('/tmp/voltcad-2004.dxf');
  console.log('ezdxf:', JSON.stringify({ ver: a.ver, errors: a.errors, fixes: a.fixes, types: a.types }));
  assert.equal(a.ver, 'AC1018');
  assert.deepStrictEqual(a.errors, []);
  assert.ok(a.types.MTEXT >= 1 && a.types.HATCH >= 1 && a.types.LWPOLYLINE >= 1 && a.types.INSERT >= 1);
  assert.ok(a.mtext.some((t) => t.includes('ŞALT PANOSU') && t.includes('ğüşıöç İ')), JSON.stringify(a.mtext));
  // libredwg ile geri oku
  const db2 = parse(Buffer.from(txt, 'latin1'), true);
  const d2 = new CadDocument(); d2.load(db2, 'rt');
  const types = {}; for (const it of d2.items.values()) types[it.e.type] = (types[it.e.type] || 0) + 1;
  console.log('libredwg:', JSON.stringify(types));
  assert.ok(d2.items.size > 50);
});
