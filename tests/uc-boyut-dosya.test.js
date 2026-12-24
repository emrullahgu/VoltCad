// 3B komut çıktılarının DXF 2004 gidiş-dönüşü ve STL / OBJ / GLB dışa aktarma hacimleri
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { uidTableFromLibredwg } from '../src/uiddxf.js';
import { scanDxfPass } from '../src/dxfpass.js';
import { export3D } from '../src/export3d.js';
import { solidInfo, solidWorldMesh, createKernel } from '../src/kernel3d/api.js';
import { meshVolume } from '../src/kernel3d/mesh.js';
import { rotate3 } from '../src/kernel3d/solids.js';
import { transform3Command } from '../src/xform3d.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/region.js';
import { primitiveEntity, sliceCommand } from '../src/ext/solid3dcmds.js';
import '../src/ext/vcad2.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
const kernel = createKernel({ worker: false });
const nr = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${m} ${a} ≈ ${b}`);
function reload(txt) {
  const buf = Buffer.from(txt, 'latin1'), into = new CadDocument();
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  into.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    uids: uidTableFromLibredwg(db.objects), pass: scanDxfPass(txt) }, 'geri.dxf');
  return into;
}
const ents = (d, type) => d.order.map((id) => d.items.get(id).e).filter((e) => e.type === type);
const P = { layer: '0', colorIndex: 256 };
async function model() {
  const d = new CadDocument();
  const [s, b] = d.addEntities('k', [primitiveEntity('sphere', { r: 3 }, [10, 20, 5], { props: P }), primitiveEntity('box', { dx: 10, dy: 6, dz: 4 }, [30, 0, 0], { props: P })]);
  transform3Command(d, '3DROTATE', [b], rotate3([30, 0, 0], [1, 1, 0], 0.6));
  await sliceCommand(d, [b], { n: [0, 0, 1], c: 1 }, { kernel });
  d.addEntities('p', [{ type: 'POLYLINE3D', ...P, flag: 9, vertices: [{ x: 0, y: 0, z: 0 }, { x: 5, y: 0, z: 2 }, { x: 5, y: 5, z: 7 }] }]);
  return { d, s };
}

test('DXF 2004: hazır katı, döndürülmüş ve dilimlenmiş katı, 3DPOLY yeniden açılır', async () => {
  const { d } = await model(), back = reload(writeDxf2004(d));
  const A = ents(d, 'VSOLID'), B = ents(back, 'VSOLID');
  assert.equal(A.length, 3); assert.equal(B.length, 3);
  for (const a of A) {
    const b = B.find((x) => x.uid === a.uid), i = solidInfo(b); assert.ok(b && i.closed, 'kapalı');
    nr(meshVolume(solidWorldMesh(b)), meshVolume(solidWorldMesh(a)), 1e-9, a.history.op); assert.equal(b.history.op, a.history.op);
  }
  const p = ents(back, 'POLYLINE3D'); assert.equal(p.length, 1); assert.equal(p[0].flag & 1, 1);
  assert.deepEqual(p[0].vertices.map((v) => [v.x, v.y, v.z]), [[0, 0, 0], [5, 0, 2], [5, 5, 7]]);
});

test('STL dışa aktarma: üçgen hacmi katı ağının hacmi', async () => {
  const { d } = await model(), V = ents(d, 'VSOLID').reduce((s, e) => s + meshVolume(solidWorldMesh(e)), 0);
  const r = export3D(d, 'stl', { lines: false }), data = r.files?.[0]?.data ?? r.data;
  const g = new STLLoader().parse(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)), a = g.attributes.position.array;
  let v = 0; for (let i = 0; i < a.length; i += 9) v += (a[i] * (a[i + 4] * a[i + 8] - a[i + 5] * a[i + 7]) + a[i + 1] * (a[i + 5] * a[i + 6] - a[i + 3] * a[i + 8]) + a[i + 2] * (a[i + 3] * a[i + 7] - a[i + 4] * a[i + 6])) / 6;
  nr(v, V, 1e-5, 'STL hacmi (mm)');
});
