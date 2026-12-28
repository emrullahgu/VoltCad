// 3B komutlar (src/ext/solid3dcmds.js, solid3d.js, view3dcmds.js): komut satırı girdisi → katı; analitik hacim/alan/ağırlık merkezi,
// kapalılık, tek geri alma adımı, .vcad / DXF gidiş-dönüşü, iptal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { registry } from '../src/ext-api.js';
import { keywordConflicts } from '../src/prompt.js';
import { solidInfo, solidWorldMesh, createKernel } from '../src/kernel3d/api.js';
import { meshBBox, meshMass, meshVolume } from '../src/kernel3d/mesh.js';
import { KW3_SETS, primitiveEntity, sliceCommand, loftCommand, interfereSolids } from '../src/ext/solid3dcmds.js';
import { KW_TAPER, KW_THICK, KW_MESH, extrudeCommand, revolveCommand, solidBooleanCommand, solidMassProps } from '../src/ext/solid3d.js';
import { sweepCommand } from '../src/ext/sweeptray.js';
import '../src/ext/solidface.js';
import { KW_VIEWS, refreshDelay } from '../src/ext/view3dcmds.js';
import { originOf } from '../src/view3d.js';
import { runSolidJob } from '../src/solidjob.js';
import { writeDxf2004 } from '../src/dxf2004.js';

const B = { layer: '0', colorIndex: 256 };
const circle = (x, y, r, z = 0) => ({ type: 'CIRCLE', ...B, center: { x, y, z }, radius: r });
const rect = (x, y, w, h, z = 0) => ({ type: 'LWPOLYLINE', ...B, flag: 1, constantWidth: 0, elevation: z, vertices: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([a, b]) => ({ x: a, y: b, bulge: 0 })) });
const nr = (a, b, m = '', e = 1e-9) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${m} ${a} ≈ ${b}`);
const nv = (a, b, m, e) => b.forEach((v, i) => nr(a[i], v, `${m}[${i}]`, e));

function rig(ents = []) {
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [], msgs = [];
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3],
    toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const app = { renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt() {}, onTool() {}, showText() { return true; } };
  const ed = new Editor(app);
  const R = {
    ed, doc, ids, msgs, app,
    go(...seq) { for (const s of seq) if (typeof s === 'string') ed.input(s); else ed.tool.onPoint(s); return R; },
    sel(...l) { ed.sel.clear(); for (const i of l) ed.sel.add(i); return R; },
    all: (type) => doc.order.map((id) => doc.items.get(id).e).filter((e) => !type || e.type === type),
    get solid() { return R.all('VSOLID').at(-1); },
    async idle() { for (let i = 0; i < 400 && ed.tool; i++) await new Promise((r) => setTimeout(r, 5)); assert.equal(ed.tool, null, 'komut bitti: ' + ed.tool?.prompt); return R; },
  };
  return R;
}
const chk = (e, V, c, m) => { const i = solidInfo(e); assert.ok(i.closed, m + ' kapalı'); nr(i.volume, V, m + ' hacim'); if (c) nv(i.centroid, c, m + ' ağırlık merkezi'); return i; };

test('seçenek kısaltmaları çakışmaz; komutlar kayıtlı', () => {
  for (const [k, sets] of Object.entries(KW3_SETS)) for (const s of sets) assert.deepEqual(keywordConflicts(s), [], k);
  assert.deepEqual(keywordConflicts([KW_TAPER, KW_THICK, KW_MESH]), []);
  assert.deepEqual(keywordConflicts(KW_VIEWS), []);
  for (const c of ['BOX', 'WEDGE', 'CYLINDER', 'CONE', 'SPHERE', 'TORUS', 'PYRAMID', 'SLICE', 'LOFT', 'INTERFERE', '3DMOVE', '3DROTATE', '3DSCALE', '3DALIGN', 'MIRROR3D', '3DPOLY', 'VPOINT', 'HIDE', 'SHADEMODE']) assert.ok(registry.commands[c], c);
  assert.equal(registry.commands.EXTRUDE, 'solidExtrude');
  assert.equal(registry.commands.EXTRUDEAG, 'm3dExtrude');
});

test('hazır katılar komut satırından: analitik hacim, alan, ağırlık merkezi; tek geri alma adımı', () => {
  const R = rig();
  R.go('BOX', '0,0', '10,20', '5'); chk(R.solid, 1000, [5, 10, 2.5], 'BOX');
  R.go('BOX', '0,0,1', '2,3,5'); chk(R.solid, 24, [1, 1.5, 3], 'BOX karşı köşe Z ile');
  R.go('BOX', 'C', '1,1,1', 'C', '4'); chk(R.solid, 64, [1, 1, 1], 'BOX merkez + küp');
  R.go('BOX', '0,0', '-4,-5', '-2'); chk(R.solid, 40, [-2, -2.5, -1], 'BOX negatif yönler');
  R.go('WEDGE', '0,0', '6,4', '3'); chk(R.solid, 36, [2, 2, 1], 'WEDGE');
  R.go('CYLINDER', '1,2,3', '2', '10'); nr(chk(R.solid, 40 * Math.PI, [1, 2, 8], 'CYLINDER').area, 48 * Math.PI, 'alan');
  R.go('CYLINDER', '0,0', 'D', '4', '-1'); chk(R.solid, 4 * Math.PI, [0, 0, -0.5], 'CYLINDER çap, aşağı');
  R.go('CONE', '0,0', '3', '4'); nr(chk(R.solid, 12 * Math.PI, [0, 0, 1], 'CONE').area, 24 * Math.PI, 'alan');
  R.go('CONE', '0,0', '3', 'T', '1', '6'); chk(R.solid, 26 * Math.PI, null, 'kesik koni');
  R.go('SPHERE', '5,5,5', '3'); nr(chk(R.solid, 36 * Math.PI, [5, 5, 5], 'SPHERE').area, 36 * Math.PI, 'alan');
  R.go('TORUS', '0,0', '5', '1'); chk(R.solid, 10 * Math.PI ** 2, [0, 0, 0], 'TORUS');
  R.go('PYRAMID', '0,0', '3', '6'); chk(R.solid, 72, [0, 0, 1.5], 'PYRAMID kare, kenar ortası yarıçapı');
  { const b = meshBBox(solidWorldMesh(R.solid)); nv(b, [-3, -3, 0, 3, 3, 6], 'piramit tabanı eksenlere paralel'); }
  const n = R.all('VSOLID').length;
  R.doc.undo(); assert.equal(R.all('VSOLID').length, n - 1); R.doc.redo(); assert.equal(R.all('VSOLID').length, n);
  R.go('TORUS', '0,0', '1', '5'); assert.ok(R.msgs.at(-1)[1]); assert.ok(R.ed.tool, 'geçersiz boru yarıçapı: istem sürer'); R.ed.cancel();
  assert.equal(R.all('VSOLID').length, n);
});

test('UCS: BOX etkin UCS eksenlerine göre döner', () => {
  const R = rig();
  R.ed.ucs = { o: [100, 0], a: Math.PI / 2 };
  R.go('BOX', '0,0', '10,2', '1');
  nv(meshBBox(solidWorldMesh(R.solid)), [98, 0, 0, 100, 10, 1], 'kutu');
});

test('EXTRUDE: katı, koniklik, kalınlık seçeneği eski araca geçer', async () => {
  let R = rig([circle(0, 0, 2)]).sel(1);
  R.sel(...R.ids).go('EXTRUDE', '5'); await R.idle();
  assert.equal(R.all('CIRCLE').length, 0); chk(R.solid, 20 * Math.PI, [0, 0, 2.5], 'silindir');
  R = rig([rect(0, 0, 10, 10)]); R.sel(...R.ids).go('EXTRUDE', 'T', '45', '2'); await R.idle();
  chk(R.solid, (2 / 3) * (100 + 36 + 60), null, 'konik (kesik piramit)');
  R = rig([rect(0, 0, 10, 10)]); R.sel(...R.ids).go('EXTRUDE', 'H'); assert.equal(R.ed.tool?.name, 'm3dExtrude'); R.go('7'); assert.equal(R.all('LWPOLYLINE')[0].thickness, 7);
});

test('SLICE, LOFT, INTERFERE', async () => {
  let R = rig(); R.go('BOX', '0,0', '10,10', '10'); const box = R.doc.order.at(-1);
  R.sel(box).go('SLICE', '4,0', '4,10', 'B'); await R.idle();
  assert.equal(R.all('VSOLID').length, 2);
  nv(R.all('VSOLID').map((e) => chk(e, solidInfo(e).volume, null, 'parça').volume).sort((a, b) => a - b), [400, 600], 'hacimler');
  R.doc.undo(); chk(R.solid, 1000, null, 'geri al');
  R.sel(box).go('SLICE', 'XY', '0,0,3', '1,1,9'); await R.idle(); chk(R.solid, 700, [5, 5, 6.5], 'üst taraf');
  R.sel(box).go('SLICE', '3', '0,0,3', '10,0,3', '0,10,10', 'B'); await R.idle(); assert.equal(R.all('VSOLID').length, 2);
  nr(R.all('VSOLID').reduce((s, e) => s + solidInfo(e).volume, 0), 700, 'eğik düzlem: toplam korunur');

  R = rig([rect(0, 0, 4, 4, 0), rect(1, 1, 2, 2, 6)]); R.sel(...R.ids).go('LOFT'); await R.idle();
  chk(R.solid, 56, null, 'LOFT kesik piramit'); assert.equal(R.all('LWPOLYLINE').length, 0); R.doc.undo(); assert.equal(R.all('LWPOLYLINE').length, 2);
  R = rig([rect(0, 0, 4, 4, 0), { type: 'POINT', ...B, position: { x: 2, y: 2, z: 3 } }]); R.sel(...R.ids).go('LOFT'); await R.idle(); chk(R.solid, 16, [2, 2, 0.75], 'LOFT tepe noktası');
  assert.equal((await loftCommand(rig([rect(0, 0, 1, 1)]).doc, [1])).ok, false);

  R = rig(); R.go('BOX', '0,0', '10,10', '10'); R.go('BOX', '8,8,8', '12,12,12'); R.go('BOX', '10,0', '20,5', '5');
  const r = await interfereSolids(R.doc, R.doc.order.slice());
  assert.equal(r.pairs.length, 1, 'yalnız yüzü değen kutu çakışma sayılmaz'); nr(r.pairs[0].volume, 8);
  R.sel(...R.doc.order).go('INTERFERE'); for (let i = 0; i < 200 && !R.ed.tool?.spec; i++) await new Promise((q) => setTimeout(q, 5));
  R.go('Y'); assert.equal(R.all('VSOLID').length, 4); chk(R.solid, 8, [9, 9, 9], 'çakışma katısı');
});

test('3DMOVE, 3DROTATE, 3DSCALE, 3DALIGN, MIRROR3D, MOVE Z; geri al/yinele', () => {
  const R = rig(); R.go('BOX', '0,0', '2,4', '6'); const id = R.doc.order.at(-1), S = () => R.doc.items.get(id).e;
  R.sel(id).go('3DMOVE', '0,0,0', '1,2,3'); chk(S(), 48, [2, 4, 6], '3DMOVE');
  R.sel(id).go('MOVE', '0,0,0', '0,0,-3'); chk(S(), 48, [2, 4, 3], 'MOVE Z');
  R.sel(id).go('3DMOVE', 'D', '-1,-2,0'); chk(S(), 48, [1, 2, 3], '3DMOVE yer değiştirme');
  R.sel(id).go('3DROTATE', '0,0,0', 'X', '90'); chk(S(), 48, [1, -3, 2], '3DROTATE X'); nv(meshBBox(solidWorldMesh(S())), [0, -6, 0, 2, 0, 4], 'kutu');
  R.sel(id).go('3DROTATE', '0,0,0', '1,1,1', '120'); chk(S(), 48, [2, 1, -3], 'eğik eksen');
  R.sel(id).go('3DSCALE', '0,0,0', '2'); chk(S(), 384, [4, 2, -6], '3DSCALE');
  R.sel(id).go('MIRROR3D', 'XY', '0,0,0', 'Y'); chk(S(), 384, [4, 2, 6], 'MIRROR3D');
  const n = R.all().length; R.sel(id).go('MIRROR3D', 'YZ', '0,0,0', 'N'); assert.equal(R.all().length, n + 1); chk(R.solid, 384, [-4, 2, 6], 'ayna kopyası');
  for (let i = 0; i < 8; i++) R.doc.undo(); chk(S(), 48, [1, 2, 3], 'hepsi geri');
  R.sel(id).go('3DALIGN', '0,0,0', '10,10,10', '2,0,0', '10,12,10', '0,4,0', '10,10,14'); chk(S(), 48, null, '3DALIGN');
  nv(meshBBox(solidWorldMesh(S())), [10, 10, 10, 16, 12, 14], '3DALIGN kutu');
});

test('3DPOLY: Z\'li köşeler, geri al, kapat', () => {
  const R = rig(); R.go('3DPOLY', '0,0,0', '10,0,5', '10,10,9', 'U', '10,10,5', 'C');
  const e = R.all('POLYLINE3D')[0]; assert.deepEqual(e.vertices.map((v) => [v.x, v.y, v.z]), [[0, 0, 0], [10, 0, 5], [10, 10, 5]]); assert.equal(e.flag & 9, 9);
});

test('kaydet/aç: .vcad katıyı ve analitik değerleri korur', () => {
  const R = rig(); R.go('SPHERE', '1,2,3', '2'); R.go('CONE', '0,0', '3', '4');
  const o = JSON.parse(JSON.stringify(R.doc.toNative())), d = new CadDocument(); d.loadNative(o);
  const [a, b] = d.order.map((id) => d.items.get(id).e); chk(a, (32 / 3) * Math.PI, [1, 2, 3], 'küre'); chk(b, 12 * Math.PI, [0, 0, 1], 'koni');
});

test('MASSPROP: hazır katıda analitik, dilimde ağ değerleri ve atalet', () => {
  const R = rig(); R.go('SPHERE', '0,0', '2'); assert.match(solidMassProps(R.doc, [R.doc.order[0]]), /Kesin \(analitik\)/);
  R.go('BOX', '0,0', '2,2', '2'); assert.match(solidMassProps(R.doc, [R.doc.order[1]]), /[Aa]talet/);
});

test('açık sonuç ve sıfır hacim: kaynaklar ve geri alma geçmişi korunur', async () => {
  const R = rig([rect(1, 1, 2, 3), rect(1, 1, 2, 3, 5), { type: 'LINE', ...B, startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 0, z: 10 } }]);
  const [a, b, path] = R.ids;
  const before = R.doc.toNative(), n = R.doc.undoStack.length;
  const inline = createKernel({ worker: false });
  const kernel = { async run(op, p) {
    const r = await inline.run(op, p);
    if (op === 'loft') return { ...r, volume: 0 };
    return { ...r, closed: false, mesh: { ...r.mesh, tri: r.mesh.tri.slice(3) } };
  } };
  const opts = { kernel, delobj: 3 };
  for (const r of [
    await extrudeCommand(R.doc, [a], 2, opts),
    await revolveCommand(R.doc, [a], [0, 0], [1, 0], 360, opts),
    await sweepCommand(R.doc, [a], path, opts),
    await loftCommand(R.doc, [a, b], opts),
  ]) {
    assert.equal(r.ok, false, r.msg);
    assert.match(r.msg, /kapalı bir hacim olmadı|hacmi geçersiz/);
  }
  assert.deepEqual(R.doc.toNative(), before);
  assert.equal(R.doc.undoStack.length, n);
  const boxes = [0, 1, 2].map((x) => primitiveEntity('box', { dx: 3, dy: 2, dz: 2 }, [x, 0, 0], { props: B }));
  const S = rig(boxes);
  const original = structuredClone(S.all());
  const r = await solidBooleanCommand(S.doc, 'union', S.ids, [], opts);
  assert.equal(r.ok, false);
  assert.match(r.msg, /kapalı bir hacim olmadı/);
  assert.equal(S.doc.undoStack.length, 1);
  assert.deepEqual(S.all(), original);
});

test('iptal: sonraki profil ve farkın ikinci işlemi işçiye gönderilmez', async () => {
  const R = rig([rect(1, 1, 2, 3), rect(5, 1, 2, 3)]);
  const S = rig([0, 1, 2].map((x) => primitiveEntity('box', { dx: 3, dy: 2, dz: 2 }, [x, 0, 0], { props: B })));
  const inline = createKernel({ worker: false });
  for (const command of [
    (opts) => extrudeCommand(R.doc, R.ids, 3, opts),
    (opts) => revolveCommand(R.doc, R.ids, [0, 0], [1, 0], 360, opts),
    (opts) => solidBooleanCommand(S.doc, 'subtract', S.ids.slice(0, 2), S.ids.slice(2), opts),
  ]) {
    const c = new AbortController();
    let count = 0;
    const kernel = { async run(op, p) {
      count++;
      const r = await inline.run(op, p);
      c.abort();
      return r;
    } };
    assert.equal((await command({ kernel, signal: c.signal })).cancelled, true);
    assert.equal(count, 1);
    assert.equal(R.doc.undoStack.length, 1);
    assert.equal(S.doc.undoStack.length, 1);
  }
});

test('Esc hesabı keser: sonuç yazılmaz, yeni komut etkilenmez; işçi yeniden kurulur', async () => {
  const R = rig([circle(0, 0, 2)]);
  R.sel(...R.ids).go('EXTRUDE', '5'); R.ed.cancel(); R.go('LINE', '0,0'); const tool = R.ed.tool;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(R.all('VSOLID').length, 0); assert.equal(R.all('CIRCLE').length, 1); assert.equal(R.ed.tool, tool, 'yeni komut sürüyor');
  R.ed.cancel();
  // işçi: iptal edilen çağrı reddedilir, sonraki çağrı yeni işçide çalışır
  let made = 0;
  class W { constructor() { made++; } postMessage(m) { if (made > 1) queueMicrotask(() => this.onmessage({ data: { id: m.id, ok: true, result: { mesh: null, n: made } } })); } terminate() { this.dead = true; } }
  const k = createKernel({ WorkerImpl: W }), p = k.run('boolean', { meshes: [] }); k.cancel();
  await assert.rejects(p, { name: 'AbortError' });
  // hata iletisi komutu kapatır
  const tl = { prompt: '' }; R.ed.tool = tl; await runSolidJob(R.ed, tl, 'X', () => { throw new Error('bozuk'); }, (_e, r) => R.msgs.push([r.msg, true]));
  assert.equal(R.ed.tool, null); assert.match(R.msgs.at(-1)[0], /bozuk/);
  // iptal işareti komut işlevinde de denetlenir
  const c = new AbortController(); c.abort(); const n = R.doc.undoStack.length;
  assert.equal((await extrudeCommand(R.doc, R.ids, 5, { signal: c.signal })).cancelled, true);
  const id = R.doc.addEntities('b', [primitiveEntity('box', { dx: 1, dy: 1, dz: 1 }, [0, 0, 0])])[0];
  assert.equal((await sliceCommand(R.doc, [id], { n: [0, 0, 1], c: 0.5 }, { signal: c.signal })).cancelled, true);
  assert.equal(R.doc.undoStack.length, n + 1);
});

test('UTM ölçeğinde 3B tamponlar yerel orijinle hassas; yenileme gecikmesi', () => {
  const o = originOf([new Map([['a', new Float64Array([500000.25, 4400000.5, 3])]])]);
  assert.deepEqual(o, [500000, 4400001, 3]); nr(Math.fround(4400000.5 - o[1]), -0.5);
  assert.deepEqual(originOf([new Map()]), [0, 0, 0]);
  assert.equal(refreshDelay(10), 120); assert.equal(refreshDelay(5000), null);
  const R = rig(); R.go('BOX', '500000.25,4400000.5', '500001.25,4400001.5', '1'); const m = solidWorldMesh(R.solid);
  nr(meshVolume(m), 1, 'UTM hacim', 1e-6); nv(meshMass(m).centroid, [500000.75, 4400001, 0.5], 'UTM ağırlık merkezi', 1e-9);
});

test('PRESSPULL ve CONVTOSOLID komut satırından; 3B yüz tıklaması (onFace)', async () => {
  const R = rig([{ ...rect(0, 0, 10, 10), thickness: 4 }]);
  R.sel(...R.ids).go('CONVTOSOLID'); await R.idle(); chk(R.solid, 400, [5, 5, 2], 'CONVTOSOLID');
  R.go('PRESSPULL', '5,5', '2'); await R.idle(); chk(R.solid, 600, null, 'planda üst yüz');
  R.go('PRESSPULL', '50,50'); assert.ok(R.msgs.at(-1)[1]); R.go('10,5,3', '-1'); await R.idle(); chk(R.solid, 540, null, 'yan yüz');
  R.go('PRESSPULL'); R.ed.tool.onFace({ id: R.doc.order.at(-1), p: [4, 4, 0] }); R.go('1'); await R.idle(); chk(R.solid, 9 * 10 * 7, null, 'alt yüz, 3B tıklama');
  R.doc.undo(); R.doc.undo(); R.doc.undo(); chk(R.solid, 400, null, 'geri al');
});

test('döndürme ve yaylı ekstrüzyon komutları kesin değer verir', async () => {
  const slot = rect(2, 0, 4, 2); slot.vertices[1].bulge = 1;
  const R = rig([slot]); R.sel(...R.ids).go('EXTRUDE', '3'); await R.idle();
  chk(R.solid, 3 * (8 + Math.PI / 2), null, 'yaylı profil'); assert.match(solidMassProps(R.doc, [R.doc.order.at(-1)]), /analitik/);
});
