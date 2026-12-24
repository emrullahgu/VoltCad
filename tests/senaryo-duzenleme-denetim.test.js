// Düzenleme senaryoları — bağımsız denetimde bulunan hatalar: kaydet/aç sonrası biçim, tutamaç, ESNET ve uzun polyline kırpma.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { offsetEntities } from '../src/offset2d.js';
import { stretchEntity } from '../src/stretch.js';
import { collectEdges, trimAt } from '../src/trimmodes.js';
import { ENT, rig } from './senaryo/surucu.mjs';
import { segments, shapeDiff } from './senaryo/nesneler.mjs';

const lib = await LibreDwg.create();
const quiet = (fn) => { const k = ['log', 'warn', 'error'], s = k.map((x) => console[x]); for (const x of k) console[x] = () => {}; try { return fn(); } finally { k.forEach((x, i) => { console[x] = s[i]; }); } };
const read = (name, bytes) => quiet(() => { const d = new CadDocument(); d.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, new Uint8Array(bytes).slice().buffer), name); return d; });
const viaDxf = (doc) => read('a.dxf', new TextEncoder().encode(quiet(() => writeDxf2004(doc))));
const viaDwg = (doc) => read('a.dwg', quiet(() => writeDwgFromDxf(writeDxf2004(doc, DWG_DXF_OPTS), { lib, fork: null, backend: 'js', dwgType: Dwg_File_Type.DWG })).bytes);
const only = (doc) => { assert.equal(doc.order.length, 1); return doc.items.get(doc.order[0]); };
const drawn = (it) => segments(it.prims);
const one = (e) => { const R = rig(); R.doc.addEntities('ekle', [e]); return R.doc; };

test('kaydet/aç: açık −Z polyline açık kalır, kapalı kapalı kalır; çizgi tipi üretimi yitmez', () => {
  for (const make of [ENT.pline, ENT.plineArc, ENT.plineTaper]) for (const z of [1, -1]) for (const closed of [0, 1]) for (const gen of [0, 128]) {
    const doc = one({ ...make(5, 7), flag: closed | gen, extrusionDirection: { x: 0, y: 0, z } });
    for (const back of [viaDxf, viaDwg]) {
      const it = only(back(doc));
      assert.equal(it.e.flag, closed | gen, `${back.name} z ${z}`);
      assert.ok(shapeDiff(drawn(only(doc)), drawn(it)) < 1e-6);
    }
  }
});

test('kaydet/aç: normal −Z ve kenar tipli sınırlı tarama taşınınca aynalı yere yazılmaz', () => {
  const R = rig(), { doc, ed } = R, [id] = doc.addEntities('ekle', [ENT.hatchDown(40, 20)]);
  ed.sel.add(id); ed.input('MOVE'); ed.input('0,0'); ed.input('@10,3');
  for (const back of [viaDxf, viaDwg]) {
    const A = only(doc).bbox, B = only(back(doc)).bbox;
    A.forEach((v, i) => assert.ok(Math.abs(v - B[i]) < 1e-3, `${back.name}: ${A} / ${B}`));
  }
});

test('DWG: uydurma noktalı açık spline kapanmaz, kapalı olan (elips ötelemesi) açılmaz', () => {
  const E = { ...ENT.ellipse(0, 0) }, off = offsetEntities(E, 2, 60, 60);
  assert.equal(off.length, 1); assert.equal(off[0].flag & 1, 1);
  for (const [e, tol] of [[ENT.splineFit(0, 0), 1e-6], [{ ...ENT.splineFit(0, 0), flag: 9 }, 0.1], [off[0], 0.01]]) {
    const doc = one(e), it = only(viaDwg(doc));
    assert.equal(it.e.flag & 1, e.flag & 1);
    assert.ok(shapeDiff(drawn(only(doc)), drawn(it)) < tol);
  }
  // AutoCAD'in yazdığı örnek dosyalar: iki eğri de açıktır
  for (const f of ['example_2000.dwg', 'example_2018.dwg']) {
    const S = [...read(f, fs.readFileSync(new URL('../samples/' + f, import.meta.url))).items.values()].filter((it) => it.e.type === 'SPLINE');
    assert.equal(S.length, 2); for (const it of S) assert.equal(it.e.flag & 1, 0, f);
  }
});

test('MIRRTEXT 1: aynalanan MTEXT yönünü vektörle taşır (normal −Z iken DXF 50 açısı OCS’ye göredir)', () => {
  const R = rig(), { doc, ed } = R, [id] = doc.addEntities('ekle', [ENT.mtext(5, 5)]);
  doc.header.MIRRTEXT = 1;
  ed.sel.add(id); ed.input('MIRROR'); ed.input('0,0'); ed.input('0,10'); ed.input('Yes');
  const e = only(doc).e;
  assert.equal(e.extrusionDirection.z, -1);
  assert.ok(Math.abs(e.direction.x + 1) < 1e-12 && Math.abs(e.direction.y) < 1e-12);
  assert.match(quiet(() => writeDxf2004(doc)).replace(/\r/g, ''), /AcDbMText[\s\S]*?\n *11\n-1(\.0*)?\n/);
});

test('BİRLEŞTİR: yay daireye dönünce tutamaçsız kalmaz; geri alınca eski tutamaç döner', () => {
  const R = rig(), { doc, ed } = R, arc = (a, b) => ({ ...ENT.arc(0, 0), startAngle: a, endAngle: b });
  const ids = doc.addEntities('ekle', [arc(0, Math.PI), arc(Math.PI, 2 * Math.PI)]), h = doc.items.get(ids[0]).e.handle;
  for (const id of ids) ed.sel.add(id);
  ed.input('JOIN');
  const it = only(doc);
  assert.equal(it.e.type, 'CIRCLE');
  assert.ok(it.e.handle, 'daire tutamaç alır');
  assert.equal(only(viaDxf(doc)).e.handle, it.e.handle);
  ed.input('U'); assert.equal(doc.items.get(ids[0]).e.handle, h);
});

test('ESNET: MLINE’ın yalnız penceredeki köşesi kayar; tanım noktası dışarıda kalan XLINE yerinde kalır', () => {
  const R = rig(), { doc, ed } = R;
  const ml = { type: 'MLINE', layer: '0', scale: 1, justification: 1, flags: 1, startPoint: { x: 0, y: 0, z: 0 }, vertices: [0, 10, 20].map((x) => ({ vertex: { x, y: 0, z: 0 }, vertexDirection: { x: 1, y: 0, z: 0 }, miterDirection: { x: 0, y: 1, z: 0 }, lines: [] })) };
  const line = (x, y) => ({ ...ENT.xline(x, y), unitDirection: { x: 1, y: 0, z: 0 } });
  const [m] = doc.addEntities('ekle', [ml]);
  ed.input('STRETCH');
  for (const x of ['C', '25,5', '8,-5', '', '0,0', '@5,3']) ed.input(x);
  assert.deepEqual(doc.items.get(m).e.vertices.map((v) => [v.vertex.x, v.vertex.y]), [[0, 0], [15, 3], [25, 3]]);
  for (const [e, to] of [[line(-50, 1), [-50, 1]], [line(12, 2), [17, 5]]]) {
    stretchEntity(e, [8, -5, 25, 5], 5, 3); // sonsuz çizginin kutusu yoktur
    assert.deepEqual([e.firstPoint.x, e.firstPoint.y], to);
  }
});

test('KIRP: çok köşeli polyline’da her kesişim için bütün boy yeniden toplanmaz', () => {
  const { doc } = rig(), N = 20000, vertices = Array.from({ length: N }, (_, i) => ({ x: i, y: (i % 2) * 10, bulge: 0 }));
  const [id] = doc.addEntities('ekle', [{ ...ENT.pline(0, 0), vertices }, { ...ENT.line(0, 0), startPoint: { x: -5, y: 5, z: 0 }, endPoint: { x: N, y: 5, z: 0 } }]);
  const it = doc.items.get(id), edges = collectEdges(doc, { exclude: id, bbox: it.bbox }), t = performance.now();
  const r = trimAt(it.e, 100.3, 3, edges);
  assert.equal(r.add.length, 2);
  assert.ok(performance.now() - t < 1500, `${performance.now() - t} ms`);
});
