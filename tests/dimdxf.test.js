import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ezdxfPython, tmpFile } from './_env.js';

const EZPY = ezdxfPython(); const ez = !!EZPY;
const props = { _dimTxt: 50, _dimAsz: 40, _prec: 0, _dsep: ',', styleName: 'VOLTCAD' };

test('DXF: ölçüler gerçek DIMENSION olarak yazılır (doğrusal, hizalı, yarıçap, çap, açı, koordinat)', { skip: !ez && 'ezdxf yok' }, () => {
  const doc = new CadDocument();
  doc.addEntities('d', [
    { type: 'DIMENSION', _native: true, layer: '0', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: { x: 0, y: 0 }, subDefinitionPoint2: { x: 3000, y: 500 }, definitionPoint: { x: 3000, y: -400 }, text: '', ...props },
    { type: 'DIMENSION', _native: true, layer: '0', dimensionType: 1, subDefinitionPoint1: { x: 0, y: 1000 }, subDefinitionPoint2: { x: 3000, y: 5000 }, definitionPoint: { x: 2800, y: 5200 }, text: '', ...props },
    { type: 'DIMENSION', _native: true, _kind: 'rad', layer: '0', centerPoint: { x: 6000, y: 0 }, arcPoint: { x: 7000, y: 0 }, radius: 800, text: '', ...props },
    { type: 'DIMENSION', _native: true, _kind: 'dia', layer: '0', centerPoint: { x: 9000, y: 0 }, arcPoint: { x: 9000, y: 900 }, radius: 800, text: '', ...props },
    { type: 'DIMENSION', _native: true, _kind: 'ang', layer: '0', centerPoint: { x: 0, y: 8000 }, firstPoint: { x: 2000, y: 8000 }, arcPoint: { x: 0, y: 10000 }, textPoint: { x: 1200, y: 9200 }, text: '', ...props },
    { type: 'DIMENSION', _native: true, _kind: 'ord', _axis: 'X', layer: '0', basePoint: { x: 0, y: 0 }, firstPoint: { x: 2500, y: 3000 }, textPoint: { x: 2500, y: 4000 }, text: '', ...props },
  ]);
  const file = tmpFile('vc_dims.dxf');
  fs.writeFileSync(file, writeDxf2004(doc));
  const py = `import ezdxf,json,math,sys
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
out=[]
for e in d.modelspace().query('DIMENSION'):
  b=d.blocks.get(e.dxf.geometry)
  m=e.get_measurement()
  if hasattr(m,'x'): m = m.x if (e.dxf.dimtype & 64) else m.y
  out.append({"t":e.dxf.dimtype & 15,"x":bool(e.dxf.dimtype & 64),"style":e.dxf.dimstyle,"m":round(m,3),"blk":len(list(b)) if b else 0})
ds=d.dimstyles.get('VOLTCAD')
print(json.dumps({"err":[x.message for x in a.errors],"dims":out,"txt":ds.dxf.dimtxt,"asz":ds.dxf.dimasz,"dec":ds.dxf.dimdec}))`;
  const r = JSON.parse(execFileSync(EZPY, ['-c', py, file]).toString());
  assert.deepEqual(r.err, []);
  assert.equal(r.dims.length, 6);
  const by = (t) => r.dims.find((x) => x.t === t);
  assert.equal(by(0).m, 3000);            // yatay: x farkı
  assert.equal(by(1).m, 5000);            // hizalı: √(3000²+4000²)
  assert.equal(by(4).m, 800);             // yarıçap
  assert.equal(by(3).m, 1600);            // çap
  assert.equal(by(5).m, 90);              // açı
  assert.ok(by(6).x && by(6).m === 2500); // X koordinat ölçüsü
  assert.ok(r.dims.every((x) => x.blk > 0 && x.style === 'VOLTCAD'));
  assert.equal(r.txt, 50); assert.equal(r.asz, 40); assert.equal(r.dec, 0);
});

test('DXF ölçüleri LibreDWG ile geri okunur ve bloklarıyla çizilir', async () => {
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const { normalizeLibredwg } = await import('../src/normalize.js');
  const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const doc = new CadDocument();
  doc.addEntities('d', [{ type: 'DIMENSION', _native: true, layer: '0', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: { x: 0, y: 0 }, subDefinitionPoint2: { x: 3000, y: 0 }, definitionPoint: { x: 3000, y: -400 }, text: '', ...props }]);
  const buf = Buffer.from(writeDxf2004(doc));
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const back = new CadDocument();
  back.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities }, 'y');
  const dims = [...back.items.values()].filter((i) => i.e.type === 'DIMENSION');
  assert.equal(dims.length, 1);
  assert.ok(back.blocks.has(dims[0].e.name), dims[0].e.name);
  assert.ok(dims[0].prims.some((p) => p.t === 'text' && /3000/.test(p.str || p.text || '')), 'ölçü yazısı bloktan çizilir');
});

test('DXF: MLEADER → LEADER + MTEXT (düzenlenebilir)', { skip: !ez && 'ezdxf yok' }, () => {
  const doc = new CadDocument();
  doc.addEntities('m', [{ type: 'MULTILEADER', layer: '0', textHeight: 100, arrowheadSize: 80, textContent: 'KABLO TAVASI\\P300x60', textAnchor: { x: 1200, y: 900 },
    leaderSections: [{ leaderLines: [{ vertices: [{ x: 0, y: 0 }] }], lastLeaderLinePoint: { x: 1000, y: 800 }, doglegVector: { x: 1, y: 0 }, doglegLength: 150 }] }]);
  const file = tmpFile('vc_ml.dxf');
  fs.writeFileSync(file, writeDxf2004(doc));
  const r = JSON.parse(execFileSync(EZPY, ['-c', `import ezdxf,json,sys
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
m=d.modelspace()
l=m.query('LEADER')[0]; t=m.query('MTEXT')[0]
print(json.dumps({"err":[x.message for x in a.errors],"v":[[round(p[0]),round(p[1])] for p in l.vertices],"arrow":l.dxf.has_arrowhead,"txt":t.plain_text(),"asz":d.dimstyles.get(l.dxf.dimstyle).dxf.dimasz}))`, file]).toString());
  assert.deepEqual(r.err, []);
  assert.deepEqual(r.v, [[0, 0], [1000, 800], [1150, 800]]);
  assert.equal(r.arrow, 1);
  assert.equal(r.asz, 80);
  assert.ok(r.txt.includes('KABLO TAVASI') && r.txt.includes('300x60'));
});
