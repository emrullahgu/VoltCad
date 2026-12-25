// İkinci inceleme bulguları: BSP ağacının sonsuz büyümesi, köşede değen yüzün çekilmesi, düz eğri normali, 3B dizi, DXF.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csgBoolean } from '../src/kernel3d/csg.js';
import { faceAt, faceRegion, facePrism } from '../src/kernel3d/face.js';
import { sliceMesh, taperRings, primitive, xf3Mesh, mul3, translate3, rotate3 } from '../src/kernel3d/solids.js';
import { checkClosed, meshVolume, extrudeRings } from '../src/kernel3d/mesh.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { stretchEntity } from '../src/stretch.js';
import { entityGrips } from '../src/grips.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { middle, arrayPolar3, array3Command } from '../src/ext/solid3dmore.js';

const near = (a, b, e = 1e-9, m = '') => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${m} ${a} ≈ ${b}`);
const at = (k, p, seg, [x, y, z], ax = [0, 0, 1], a = 0) => xf3Mesh(primitive(k, p, seg), mul3(translate3(x, y, z), rotate3([0, 0, 0], ax, a)));

test('boolean: kendi düzleminden sapan şerit çokgen BSP ağacını sonsuz büyütmez (eskiden bellek bitiyordu)', () => {
  const [x, y, z] = [512345.678, 4456789.123, 850];
  const a = csgBoolean('union', [at('sphere', { r: 3 }, 16, [x + 2, y, z - 0.5]), at('box', { dx: 0.5, dy: 2, dz: 2 }, 8, [x + 0.5, y + 1, z + 0.5], [1, 1, 0], Math.PI / 4)]).mesh;
  const P = facePrism(a, faceRegion(a, 277), -1), s = csgBoolean('subtract', [a, P]), i = csgBoolean('intersect', [a, P]);
  assert.ok(s.closed, JSON.stringify(s.check));
  near(meshVolume(s.mesh) + meshVolume(i.mesh), meshVolume(a), 1e-6);
});

test('PRESSPULL: köşede değen iki parçalı yüzün prizması kapalıdır', () => {
  // kum saati profil: iki kare (1, 1) köşesinde değer
  const m = extrudeRings([[[0, 0], [1, 0], [1, 1], [2, 1], [2, 2], [1, 2], [1, 1], [0, 1]]], 0, 1);
  const f = { n: [0, 0, 1], tris: [] };
  for (let t = 0; t < m.tri.length / 3; t++) if ([0, 1, 2].every((k) => m.pos[m.tri[t * 3 + k] * 3 + 2] === 1)) f.tris.push(t);
  const p = facePrism(m, f, 0.5);
  assert.ok(checkClosed(p).closed, JSON.stringify(checkClosed(p)));
  near(meshVolume(p), 1);
  assert.ok(faceAt(m, [0.3, 0.4, 1], 1e-9));
});

const P3 = (x, y, z = 0) => ({ x, y, z }), B = { layer: '0', colorIndex: 256 };
const flat = (d, id) => d.items.get(id).prims.flatMap((q) => {
  const out = [], walk = (v) => { if (!v) return; if (typeof v[0] === 'number') { for (let i = 0; i + 1 < v.length; i += 2) out.push([v[i], v[i + 1]]); } else if (Array.isArray(v)) v.forEach(walk); };
  walk(q.pts); walk(q.rings); if (q.x != null) out.push([q.x, q.y]);
  return out;
});
const far = (a, b) => Math.max(...[[a, b], [b, a]].map(([p, q]) => Math.max(...p.map((u) => Math.min(...q.map((v) => Math.hypot(u[0] - v[0], u[1] - v[1])))))));

test('ters normalli (0,0,−1) nesneler: taşıma, döndürme, aynalama ve ölçek çizilen geometriyi izler', () => {
  const line = { type: 'LINE', ...B, startPoint: P3(1, 0), endPoint: P3(3, 1) };
  const kinds = {
    line, point: { type: 'POINT', position: P3(1, 2) }, ellipse: { type: 'ELLIPSE', center: P3(2, 1), majorAxisEndPoint: P3(2, 1), axisRatio: 0.4, startAngle: 0.2, endAngle: 2.5 },
    spline: { type: 'SPLINE', degree: 2, knots: [0, 0, 0, 1, 1, 1], controlPoints: [P3(1, 0), P3(2, 1), P3(4, 0)] }, text: { type: 'TEXT', text: 'A', startPoint: P3(3, 1), textHeight: 1, rotation: 0.3 },
    solid: { type: 'SOLID', corner1: P3(1, 0), corner2: P3(2, 0), corner3: P3(1, 1), corner4: P3(2, 3) }, insert: { type: 'INSERT', name: 'K', insertionPoint: P3(5, 1), xScale: 2, yScale: -1, zScale: 1, rotation: 0.4 },
    face: { type: '3DFACE', corner1: P3(1, 0), corner2: P3(2, 0, 1), corner3: P3(2, 2, 1), corner4: P3(1, 2) }, mtext: { type: 'MTEXT', text: 'A', insertionPoint: P3(3, 1), textHeight: 1, attachmentPoint: 1 },
    hatchArc: { type: 'HATCH', solidFill: 1, patternName: 'SOLID', boundaryPaths: [{ edges: [{ type: 2, center: P3(3, 2), radius: 1, startAngle: 0.5, endAngle: 3, isCCW: true }] }] },
    hatchEllipse: { type: 'HATCH', solidFill: 1, patternName: 'SOLID', boundaryPaths: [{ edges: [{ type: 3, center: P3(3, 2), end: P3(2, 1), lengthOfMinorAxis: 0.5, startAngle: 0.5, endAngle: 3, isCCW: true }] }] },
  };
  const c = Math.cos(0.6), s = Math.sin(0.6), maps = { taşı: [1, 0, 0, 1, 1, 0.5], döndür: [c, s, -s, c, 1, 0], aynala: [Math.cos(1), Math.sin(1), Math.sin(1), -Math.cos(1), 0, 2], ölçekle: [2, 0, 0, 2, 0, 0] };
  for (const [k, e] of Object.entries(kinds)) for (const z of [1, -1]) for (const [n, m] of Object.entries(maps)) {
    if (['text', 'mtext'].includes(k) && n === 'aynala') continue; // MIRRTEXT 0: yazı okunur kalır, ekleme noktası kayar
    const d = new CadDocument();
    d.blocks.set('K', { name: 'K', basePoint: P3(1, 0), entities: [line] });
    const [id] = d.addEntities('x', [{ ...B, ...structuredClone(e), extrusionDirection: P3(0, 0, z) }]), want = flat(d, id).map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    d.transformIds('t', [id], m);
    assert.ok(far(want, flat(d, id)) < 0.05, `${k} ${z} ${n}: ${far(want, flat(d, id))}`);
  }
});

test('STRETCH: ters normalli blok ve daire çizildiği yerdeki pencereyle yakalanır', () => {
  for (const e of [{ type: 'INSERT', name: 'K', insertionPoint: P3(5, 1) }, { type: 'CIRCLE', center: P3(5, 1), radius: 1 }]) {
    const go = (win) => { const x = { ...B, ...structuredClone(e), extrusionDirection: P3(0, 0, -1) }; stretchEntity(x, win, 2, 0); const p = x.insertionPoint || x.center; return p.x * (x.extrusionDirection.z < 0 ? -1 : 1); };
    near(go([-6, 0, -4, 2]), -3, 1e-9, e.type); near(go([4, 0, 6, 2]), -5, 1e-9, e.type);
  }
});

test('3DARRAY: döndürülmeyen dairesel dizide eleman, kendi kotundaki orta noktadan taşınır', () => {
  const d = new CadDocument(), ids = d.addEntities('x', [{ type: 'LINE', ...B, startPoint: P3(0, 0, 10), endPoint: P3(4, 0, 10) }]);
  assert.deepEqual(middle(d, ids), [2, 0, 10]);
  const r = array3Command(d, ids, arrayPolar3(2, Math.PI * 2, [0, 0, 0], [1, 0, 0], { rotate: false, mid: middle(d, ids) })), e = d.items.get(r.ids[0]).e;
  near(e.startPoint.z, -10); near(e.endPoint.z, -10); near(e.startPoint.y, 0);
});

test('DXF: uzay spline\'ı düzlemsel işaretlenmez, düzlemdeki eğri işaretlenir', () => {
  const run = (z) => { const d = new CadDocument(); d.addEntities('x', [{ type: 'SPLINE', ...B, degree: 2, knots: [0, 0, 0, 1, 1, 1], controlPoints: [P3(0, 0, 3), P3(1, 1, z), P3(2, 0, 3)] }]); const t = writeDxf2004(d); return t.slice(t.indexOf('AcDbSpline')).split(/\r?\n/).slice(1, 9).map((x) => x.trim()); };
  assert.deepEqual(run(5).slice(0, 2), ['70', '0']);
  const p = run(3); assert.equal(p[0], '210'); assert.deepEqual(p.slice(6, 8), ['70', '8']);
});

test('tutamaç: ters normalli yazının tutamacı çizildiği yerdedir ve taşıma o yönde olur', () => {
  const e = { type: 'TEXT', ...B, text: 'A', startPoint: P3(-3, 1), textHeight: 1, extrusionDirection: P3(0, 0, -1) }, g = entityGrips(e);
  assert.deepEqual([g[0].x, g[0].y], [3, 1]);
  transformEntity(e, [1, 0, 0, 1, 2, 0]);
  assert.equal(entityGrips(e)[0].x, 5);
});

test('konik ekstrüzyon: kenarları aynı doğruda olan U profil (hacim analitik); kollar tükenince reddedilir', () => {
  const U = [[1, 0], [8, 0], [8, 6], [6, 6], [6, 2], [3, 2], [3, 6], [1, 6]], a = (5 * Math.PI) / 180;
  for (const s of [1, -1]) for (const o of [[0, 0], [512345.678, 4456789.123]]) {
    const m = taperRings([U.map(([x, y]) => [x + o[0], y + o[1]])], 0, 3, s * a), k = s * Math.tan(a);
    assert.ok(checkClosed(m).closed);
    // kesit alanı A(d) = (7 − 2d)(6 − 2d) − (3 + 2d)·4, d = k·z
    const A = (z) => (7 - 2 * k * z) * (6 - 2 * k * z) - (3 + 2 * k * z) * 4;
    near(meshVolume(m), (A(0) + 4 * A(1.5) + A(3)) / 2, 1e-5);
  }
  assert.throws(() => taperRings([U], 0, 3, (20 * Math.PI) / 180));
});

test('SLICE: düzlem boolean kıymıklarının yanından geçince de iki parça kapalıdır ve hacim korunur', () => {
  const [x, y, z] = [512345.678, 4456789.123, 850];
  const cases = [
    [at('box', { dx: 4, dy: 1, dz: 2 }, 8, [-2, 0.5, 0.5], [1, 0, 0], -Math.PI / 2), at('torus', { R: 3, r: 1 }, 8, [0.5, 0.5, 0.5]), [-0.224401886574924, -0.31418315251357853, -0.47586969146505], 0],
    [at('wedge', { dx: 3, dy: 1, dz: 1 }, 8, [x - 2, y + 0.5, z - 1]), at('cylinder', { r: 4, h: 4 }, 8, [x + 2, y + 1, z + 1], [1, 1, 0], Math.PI), [-0.28876061900518835, -0.03328163828700781, 0.11709829117171466], -296174.4650895737],
  ];
  for (const [a, b, n, c] of cases) for (const k of ['union', 'subtract']) {
    const m = csgBoolean(k, [a, b]).mesh, r = sliceMesh(m, n, c), P = [r.pos, r.neg].filter(Boolean);
    for (const p of P) assert.ok(checkClosed(p).closed, `${k} ${JSON.stringify(checkClosed(p))}`);
    near(P.reduce((s, p) => s + meshVolume(p), 0) / meshVolume(m), 1, 1e-6);
  }
});
