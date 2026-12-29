// ACIS katıları (3DSOLID / BODY) ve MESH nesnesi katı komutlarında: hacim, kapalılık, geri al, DXF gidiş-dönüşü
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { uidTableFromLibredwg } from '../src/uiddxf.js';
import { scanDxfPass, acisEncrypt, satBody } from '../src/dxfpass.js';
import { collect3D } from '../src/view3d.js';
import { solidInfo, createKernel, makeSolidEntity, solidWorldMesh } from '../src/kernel3d/api.js';
import { checkClosed } from '../src/kernel3d/mesh.js';
import { translate3, rotate3 } from '../src/kernel3d/solids.js';
import { transform3Command } from '../src/xform3d.js';
import { acisSolidMesh, acisProps, solidOf } from '../src/acis/solid.js';
import { readBs3, evalBs3, sampleBs3 } from '../src/acis/bs3.js';
import { readSubd, subdivide, subdMeshFromRaw } from '../src/acis/subdmesh.js';
import { loadAcis } from '../src/acis/sat.js';
import { polyMeshWorld } from '../src/acis/doc.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/region.js';
import '../src/ext/acis3d.js';
import { solidBooleanCommand, solidMassProps } from '../src/ext/solid3d.js';
import { primitiveEntity, sliceCommand, interfereSolids } from '../src/ext/solid3dcmds.js';
import { convToSolidCommand, findFace, presspullCommand } from '../src/ext/solidface.js';
import { collectExport } from '../src/ifc/collect.js';
import { export3D } from '../src/export3d.js';
import * as F from './acis3d-fixtures.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
const kernel = createKernel({ worker: false }), P = { layer: '0', colorIndex: 256 };
const nr = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${m} ${a} ≈ ${b}`);
const ac = (x, type = '3DSOLID') => ({ type, ...P, _acisSat: x.B.sat() });
const box = (d, at) => primitiveEntity('box', { dx: d[0], dy: d[1], dz: d[2] }, at, { props: P });
const vol = (doc, id) => { const i = solidInfo(doc.items.get(id).e); assert.ok(i.closed, 'kapalı'); return i.volume; };
const of = (doc, type) => doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === type);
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

test('ACIS katısı → kapalı ağ: analitik hacim, UTM ötelemesi ve dönme', () => {
  const L = { küp: [F.cube(), 1e-12], silindir: [F.cylinder(), 4e-3], küre: [F.sphere(), 4e-3], yarımküre: [F.hemisphere(), 4e-3], delikli: [F.plateWithHole(), 1e-3], koni: [F.cone(), 4e-3], balıkağzı: [F.fishmouth(), 4e-3], 'balıkağzı eş çap': [F.fishmouth(4, 4.2, 3), 4e-3] };
  for (const [k, [x, tol]] of Object.entries(L)) for (const T of [null, [0.6, 0.8, 0, -0.8, 0.6, 0, 0, 0, 1, 500000, 4400000, 12]]) {
    x.B.transform = T;
    const r = acisSolidMesh(ac(x), { angle: 5 });
    assert.ok(!r.error, `${k}: ${r.error}`); assert.ok(checkClosed(r.mesh).closed, k); assert.equal(r.approx, 0, k);
    nr(r.volume, x.VOLUME, tol, k);
  }
  assert.match(acisSolidMesh(ac(F.withSpline())).error || '', /./, 'çözülemeyen yüz: katı üretilmez');
  assert.throws(() => solidOf(ac(F.withSpline())));
});

test('MASSPROP: ACIS katısı 1e-4 bağıl hatanın altında; atalet ve merkez', () => {
  for (const [x, e] of [[F.cube(), 1e-12], [F.cylinder(), 1e-5], [F.sphere(), 5e-5], [F.fishmouth(), 3e-4]]) { const p = acisProps(ac(x)); nr(p.volume, x.VOLUME, e); if (x.AREA) nr(p.area, x.AREA, e); }
  const c = acisProps(ac(F.cylinder(5, 10))), m = c.volume; nr(c.centroid[2], 5, 1e-6); nr(c.inertia[8], (m * 25) / 2, 1e-4, 'Izz'); nr(c.inertia[0], m * (3 * 25 + 100) / 12, 1e-4, 'Ixx');
  const d = new CadDocument(), ids = d.addEntities('x', [ac(F.cube()), box([2, 3, 4], [50, 0, 0])]), n = d.undoStack.length;
  const s = solidMassProps(d, ids);
  assert.match(typeof s === 'string' ? s : s.text ?? JSON.stringify(s), /3DSOLID/); assert.equal(d.undoStack.length, n, 'salt okunur');
});

test('CONVTOSOLID, boolean, SLICE, INTERFERE, PRESSPULL ACIS katısını alır; geri al özgün veriyi getirir', async () => {
  const d = new CadDocument(), [a, b] = d.addEntities('x', [ac(F.cube()), box([10, 10, 10], [5, 0, 0])]), sat = d.items.get(a).e._acisSat;
  let r = await solidBooleanCommand(d, 'subtract', [a], [b], { kernel }); assert.ok(r.ok, r.msg); assert.match(r.msg, /ACIS/); nr(vol(d, r.id), 500, 1e-9);
  d.undo(); assert.equal(d.items.get(a).e._acisSat, sat); assert.equal(d.items.get(a).e.type, '3DSOLID');
  r = await solidBooleanCommand(d, 'union', [a, b], [], { kernel }); nr(vol(d, r.id), 1500, 1e-9); d.undo();
  r = await interfereSolids(d, [a, b], { kernel }); assert.equal(r.pairs.length, 1);
  r = await sliceCommand(d, [a], { n: [0, 0, 1], c: 4 }, { kernel }); assert.ok(r.ok, r.msg); assert.deepEqual(r.ids.map((i) => Math.round(vol(d, i))).sort((x, y) => x - y), [400, 600]);
  d.undo(); assert.equal(d.items.get(a).e._acisSat, sat);
  r = await presspullCommand(d, findFace(d, [2, 2, 10]), 2, { kernel }); assert.ok(r.ok, r.msg); nr(vol(d, a), 1200, 1e-9); d.undo(); assert.equal(d.items.get(a).e._acisSat, sat);
  r = await convToSolidCommand(d, [a], { kernel, delobj: 3 }); assert.ok(r.ok, r.msg); assert.match(r.msg, /ACIS/); nr(vol(d, r.ids[0]), 1000, 1e-12); assert.equal(d.items.get(a), undefined);
  d.undo(); assert.equal(d.items.get(a).e._acisSat, sat); assert.equal(of(d, 'VSOLID').length, 1);
  const [s] = d.addEntities('x', [ac(F.withSpline())]), n = d.undoStack.length;
  r = await convToSolidCommand(d, [s], { kernel }); assert.equal(r.ok, false); r = await solidBooleanCommand(d, 'union', [s, b], [], { kernel }); assert.equal(r.ok, false); assert.equal(d.undoStack.length, n, 'başarısız komut çizimi değiştirmez');
});

test('3B dönüşüm: ACIS katısı XY\'de taşınır; Z ve eğik dönüşümde yarım uygulanmaz', () => {
  const d = new CadDocument(), [a] = d.addEntities('x', [ac(F.cube())]);
  assert.ok(transform3Command(d, 'M', [a], translate3(100, 0, 0)).ok); nr(acisProps(d.items.get(a).e).centroid[0], 105, 1e-9);
  for (const M of [translate3(1, 0, 5), rotate3([0, 0, 0], [1, 0, 0], 0.5)]) { const n = d.undoStack.length, r = transform3Command(d, 'M', [a], M); assert.equal(r.ok, false); assert.match(r.note, /CONVTOSOLID/); assert.equal(d.undoStack.length, n); }
});

test('bs3: düğüm / kontrol noktası okuma, kendini denetleme, ters yön', () => {
  const c = readBs3(['forward', '{', 'exactcur', 'full', 'nubs', 2, 'open', 2, 0, 2, 1, 2, 0, 0, 0, 1, 2, 0, 2, 0, 0, 0, '}']);
  assert.deepEqual(evalBs3(c, 0.5), [1, 1, 0]); assert.equal(readBs3(['forward', '{', 'ref', 3, '}']), null);
  assert.deepEqual(sampleBs3(c, [0, 0, 0], [2, 0, 0]).at(-1), [2, 0, 0]);
  assert.equal(sampleBs3(c, [0, 5, 0], [2, 0, 0]), null, 'köşeden geçmeyen eğri kullanılmaz');
  const E = loadAcis(F.fishmouth().B.sat()).bodies[0].faces.flatMap((f) => f.loops.flat()).map((q) => q.edge.curve).find((q) => q?.kind === 'intcurve'); assert.ok(E.bs3);
});

const mesh = (level, crease = 0) => { // birim küp ×10
  const V = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]], Q = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const E = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  return [[100, 'AcDbSubDMesh'], [71, 2], [72, 1], [91, level], [92, 8], ...V.flatMap(([x, y, z]) => [[10, x], [20, y], [30, z]]), [93, 30], ...Q.flatMap((f) => [[90, 4], ...f.map((i) => [90, i])]),
    [94, 12], ...E.flatMap((e) => e.map((i) => [90, i])), [95, 12], ...E.map(() => [140, crease]), [90, 0]];
};
test('MESH: denetim ağı, Catmull–Clark, kıvrım; hacim ve kapalılık', () => {
  const V = (m) => { let s = 0; for (let i = 0; i < m.tri.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => m.pos.slice(m.tri[i + k] * 3, m.tri[i + k] * 3 + 3)); s += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; } return s; };
  nr(V(subdMeshFromRaw(mesh(0))), 1000, 1e-12); nr(V(subdMeshFromRaw(mesh(3, -1))), 1000, 1e-12, 'tam kıvrımlı küp keskin kalır');
  const one = subdivide(readSubd(mesh(1))); assert.equal(one.F.length, 24); assert.equal(one.V.length, 26);
 nr(one.V[0][0], 20 / 9, 1e-12, 'köşe kuralı: (Q + 2R + (n−3)P)/n');
  const s = subdMeshFromRaw(mesh(3)); assert.equal(s.faces, 6 * 64); 
  let q = readSubd(mesh(6)); for (let i = 0; i < 6; i++) q = subdivide(q);
  for (const v of q.V[0]) nr(v, 2.5, 1e-3, 'köşenin limit yeri: (n²P + 4ΣE + ΣF) / (n(n + 5)) = 2,5');
});

test('DXF: 3DSOLID ve MESH okunur, 3B görünümde çizilir, katıya çevrilir, yeniden yazılır', async () => {
  const src = new CadDocument(); src.addEntities('x', [{ type: 'LINE', ...P, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }]);
  const body = [...mesh(0)].flatMap(([c, v]) => [String(c), String(v)]);
  let txt = writeDxf2004(src);
  const nl = txt.includes('\r\n') ? '\r\n' : '\n', L = txt.split(nl), i0 = L.findIndex((v, i) => v.trim() === 'ENTITIES' && L[i - 1].trim() === '2');
  const own = L[L.findIndex((v, i) => i > i0 && L[i - 1]?.trim() === '330' )];
  const sat = satBody('3DSOLID', F.cylinder().B.sat()).flatMap(([c, v]) => [String(c), String(v)]);
  L.splice(i0 + 1, 0, '0', 'MESH', '5', 'FFFF01', '330', own, '100', 'AcDbEntity', '8', '0', ...body, '0', '3DSOLID', '5', 'FFFF02', '330', own, '100', 'AcDbEntity', '8', '0', ...sat.slice(sat.findIndex((v, i) => i % 2 === 1 && v === 'AcDbModelerGeometry') - 1));
  const d = reload(L.join(nl));
  const m = of(d, 'MESH')[0], s = of(d, '3DSOLID')[0]; assert.ok(m, 'MESH okundu'); assert.ok(s, '3DSOLID okundu');
  assert.ok(checkClosed(polyMeshWorld(m)).closed); assert.ok(collect3D(d, () => '#fff').stats.polyfaces >= 1, '3B görünümde'); assert.ok([...d.items.values()].find((it) => it.e === m).prims.length, 'planda');
  const again = reload(writeDxf2004(d)); assert.equal(of(again, 'MESH').length, 1); assert.equal(of(again, '3DSOLID').length, 1); nr(acisProps(of(again, '3DSOLID')[0]).volume, 250 * Math.PI, 1e-5);
  const r = await convToSolidCommand(d, [...d.order], { kernel, delobj: 3 }); assert.ok(r.ok, r.msg); assert.equal(r.ids.length, 2); nr(r.ids.reduce((q, i) => q + vol(d, i), 0), 1000 + 250 * Math.PI, 2e-3);
  const b = reload(writeDxf2004(d)); assert.equal(of(b, 'VSOLID').length, 2); assert.ok(of(b, 'VSOLID').every((e) => solidInfo(e).closed));
  assert.ok(acisEncrypt('x'));
});

test('açık ağ: MASSPROP toplamına girmez, IFC yüzeyleri korur ve hacim yazmaz', () => {
  const doc = new CadDocument();
  const full = box([2, 3, 4], [10, 10, 10]);
  const m = solidWorldMesh(full);
  const open = makeSolidEntity({ pos: m.pos, tri: m.tri.slice(3) }, P);
  const ids = doc.addEntities('x', [full, open]);
  const text = solidMassProps(doc, ids);
  assert.match(text, /Hacmi hesaplanan katılar: 1\/2/);
  assert.match(text, /Toplam \(1 katı.*\nHacim: 24/);
  assert.match(text, /kapalı hacim değil/);
  assert.doesNotMatch(solidMassProps(doc, [ids[1]]), /Hacim:|Kütle merkezi/);
  const result = collectExport(doc);
  const surface = result.items.find((it) => it.body?.closed === false);
  assert.ok(surface);
  assert.equal(surface.body.tri.length, m.tri.length - 3);
  assert.equal(surface.p.volume, null);
  assert.ok(result.warnings.some((w) => /Açık ağ/.test(w)));
});

test('dışa aktarma: IFC kapalı ACIS katısı ve hacmi; çözülemeyen katı / yüz uyarıyla bildirilir', () => {
  const d = new CadDocument(); d.units = 4;
  d.addEntities('x', [ac(F.cylinder()), box([2, 3, 4], [50, 0, 0])]);
  const r = collectExport(d), S = r.items.filter((i) => /solid/i.test(i.name)); assert.equal(S.length, 2); assert.ok(S.every((i) => i.body.closed));
  const A = S.find((i) => i.name === '3DSOLID'), B = S.find((i) => i !== A); nr(A.p.volume / B.p.volume, (250 * Math.PI) / 24, 4e-3);
  assert.deepEqual(export3D(d, 'stl', {}).warnings.filter((w) => /ACIS/.test(w)), []);
  d.addEntities('x', [ac(F.withSpline())]);
  assert.ok(collectExport(d).warnings.some((w) => /3DSOLID/.test(w))); assert.ok(export3D(d, 'stl', {}).warnings.some((w) => /ACIS/.test(w)));
});
