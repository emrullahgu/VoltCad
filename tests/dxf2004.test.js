import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ensureSymbolBlock } from '../src/symbols.js';

const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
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

test('DXF 2004: paftalar (kâğıt alanı + görünüm pencereleri) yazılır ve geri okunur', { skip: !hasEzdxf && 'ezdxf yok' }, () => {
  const parseL = (buf) => {
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
    const ptr = lib.dwg_read_data(ab, Dwg_File_Type.DXF);
    const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
    return { header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ ...b, handle: b.handle })), entities: db.entities,
      layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })) };
  };
  const doc = new CadDocument();
  doc.load(parseL(fs.readFileSync('samples/layout_test.dxf')), 'x');
  assert.ok(doc.layouts.length >= 1);
  const n0 = doc.layouts[0].entities.length, v0 = doc.layouts[0].viewports.length;
  doc.layouts.push({ name: 'PAFTA-02', tab: 2, min: { x: 0, y: 0 }, max: { x: 297, y: 210 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 10, y: 10, z: 0 }, endPoint: { x: 287, y: 10, z: 0 } }],
    viewports: [{ viewportCenter: { x: 148.5, y: 110 }, width: 250, height: 150, displayCenter: { x: 500, y: 300 }, viewHeight: 15000, targetPoint: { x: 0, y: 0, z: 0 } }] });
  const out = '/tmp/vc_layout_rt.dxf';
  fs.writeFileSync(out, writeDxf2004(doc));
  const py = `import ezdxf,sys,json
from ezdxf import recover
doc, a = recover.readfile(sys.argv[1])
r = {"errors": [str(x.message) for x in a.errors], "layouts": {}}
for name in doc.layouts.names():
  if name == "Model": continue
  l = doc.layouts.get(name)
  r["layouts"][name] = {"types": [e.dxftype() for e in l], "vp": [round(e.dxf.view_height) for e in l.viewports()]}
print(json.dumps(r))`;
  const r = JSON.parse(execFileSync('python3', ['-c', py, out]).toString());
  assert.deepEqual(r.errors, []);
  assert.ok(r.layouts['PAFTA-02'], JSON.stringify(r));
  assert.ok(r.layouts['PAFTA-02'].vp.includes(15000));
  assert.ok(r.layouts['PAFTA-02'].types.includes('LINE'));
  const first = r.layouts[doc.layouts[0].name];
  assert.equal(first.types.filter((t) => t !== 'VIEWPORT').length, n0);
  // libredwg ile geri okuma
  const back = new CadDocument();
  back.load(parseL(fs.readFileSync(out)), 'y');
  const names = back.layouts.map((l) => l.name);
  assert.ok(names.includes('PAFTA-02'), names.join(','));
  const l0 = back.layouts.find((l) => l.name === doc.layouts[0].name);
  assert.equal(l0.entities.length, n0);
  assert.equal(l0.viewports.length, v0);
  assert.equal(back.layouts.find((l) => l.name === 'PAFTA-02').viewports.length, 1);
});
