// İnceleme bulguları: blok parçalamada Z / zScale, Z ölçekli blokta katı, 3B spline, kapanan POLYSOLID yolu, kapanmayan kesit ve
// kısa değme çizgisi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { explodeEntity } from '../src/modify.js';
import { explodePlan } from '../src/commands/explode.js';
import { collect3D } from '../src/view3d.js';
import { gather3D } from '../src/export3d.js';
import { pathOfEntity } from '../src/model3d.js';
import '../src/ext/solid3d.js';
import '../src/ext/acis3d.js';
import { primitiveEntity } from '../src/ext/solid3dcmds.js';
import { polysolidCommand } from '../src/ext/solid3dmore.js';
import { solidInfo } from '../src/kernel3d/api.js';
import { csgBoolean } from '../src/kernel3d/csg.js';
import { primitive, sliceMesh, xf3Mesh } from '../src/kernel3d/solids.js';
import { checkClosed, meshVolume } from '../src/kernel3d/mesh.js';
import { flatshotCommand } from '../src/ext/section3d.js';
import { NAMED_VIEWS } from '../src/hlr.js';
import * as F from './acis3d-fixtures.js';

const B = { layer: '0', colorIndex: 256 };
const near = (a, b, e = 1e-9, m = '') => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${m} ${a} ≈ ${b}`);
function bbox(d) {
  const c = collect3D(d, () => 'k'), b = [1 / 0, 1 / 0, 1 / 0, -1 / 0, -1 / 0, -1 / 0];
  for (const M of [c.lines, c.edges, c.faces]) for (const a of M.values()) a.forEach((v, i) => { b[i % 3] = Math.min(b[i % 3], v); b[i % 3 + 3] = Math.max(b[i % 3 + 3], v); });
  return b;
}
const P3 = (x, y, z) => ({ x, y, z });
const line = () => ({ type: 'LINE', ...B, startPoint: P3(1, 0, 1), endPoint: P3(3, 1, 2) });
const content = {
  line,
  polyline: () => ({ type: 'LWPOLYLINE', ...B, flag: 1, elevation: 2, thickness: 1, vertices: [[1, 0], [3, 0], [3, 1]].map(([x, y]) => ({ x, y, bulge: 0 })) }),
  daire: () => ({ type: 'CIRCLE', ...B, center: P3(2, 0, 1), radius: 1 }),
  tersDaire: () => ({ type: 'CIRCLE', ...B, center: P3(-2, 0, 1), radius: 1, thickness: 2, extrusionDirection: P3(0, 0, -1) }),
  spline: () => ({ type: 'SPLINE', ...B, degree: 1, knots: [0, 0, 1, 1], controlPoints: [P3(1, 0, 1), P3(2, 1, 3)] }),
  poly3: () => ({ type: 'POLYLINE3D', ...B, flag: 8, vertices: [P3(1, 0, 0), P3(2, 2, 2)] }),
  yüz: () => ({ type: '3DFACE', ...B, corner1: P3(1, 0, 0), corner2: P3(2, 0, 1), corner3: P3(2, 2, 1), corner4: P3(1, 2, 0) }),
  katı: () => primitiveEntity('box', { dx: 1, dy: 2, dz: 3 }, [1, 0, 1], { props: B }),
  acis: () => ({ type: '3DSOLID', ...B, _acisSat: F.cube().B.sat() }),
  içBlok: () => ({ type: 'INSERT', ...B, name: 'N', insertionPoint: P3(1, 1, 1), xScale: 1, yScale: 1, zScale: 2 }),
};
const inserts = {
  z: { insertionPoint: P3(10, 0, 5) },
  ölçek: { insertionPoint: P3(10, 0, 5), xScale: 2, yScale: 2, zScale: 2 },
  zÖlçek: { insertionPoint: P3(10, 0, 0), zScale: 3 },
  ayna: { insertionPoint: P3(10, 0, 5), xScale: -1, rotation: 0.3 },
  zAyna: { insertionPoint: P3(10, 0, 5), zScale: -1 },
  tersOcs: { insertionPoint: P3(10, 0, 5), rotation: 0.3, extrusionDirection: P3(0, 0, -1) },
  eşitDeğil: { insertionPoint: P3(10, 0, 5), xScale: 2, yScale: 1, zScale: 3 },
};

test('EXPLODE: blok içeriği 3B konumunu, Z ölçeğini ve ters OCS yönünü korur', () => {
  for (const [n, o] of Object.entries(inserts)) for (const [k, mk] of Object.entries(content)) {
    if (n === 'eşitDeğil' && k === 'tersDaire') continue; // elipsin kalınlığı yoktur (belgeli sınır)
    const d = new CadDocument();
    d.blocks.set('N', { name: 'N', basePoint: P3(0, 0, 0), entities: [line()] });
    d.blocks.set('B', { name: 'B', basePoint: P3(1, 0, 1), entities: [mk()] });
    const ins = { type: 'INSERT', ...B, name: 'B', xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o };
    d.addEntities('x', [ins]);
    const parts = explodeEntity(d, ins), q = new CadDocument();
    assert.ok(parts?.length, `${n} ${k}: parça yok`);
    if (k === 'katı') assert.deepEqual(parts.map((p) => p.type), ['VSOLID'], `${n}: katı katı kalır`);
    q.blocks = d.blocks; q.addEntities('x', parts);
    const a = bbox(d), b = bbox(q);
    a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 2e-3, `${n} ${k}: ${a.map((x) => x.toFixed(3))} ≠ ${b.map((x) => x.toFixed(3))}`));
  }
});

test('EXPLODE: Z = 0, zScale = 1 blokta parçalar eskisi gibi (gereksiz alan eklenmez)', () => {
  const d = new CadDocument();
  const c = { type: 'CIRCLE', ...B, center: { x: 1, y: 2 }, radius: 1 }, h = { type: 'HATCH', ...B, boundaryPaths: [] };
  d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0 }, entities: [c, h] });
  const [x, y] = explodeEntity(d, { type: 'INSERT', ...B, name: 'B', insertionPoint: { x: 0, y: 0 }, xScale: 1, yScale: 1 });
  assert.deepEqual(x, c); assert.deepEqual(y, h);
});

test('Z ölçekli / aynalı blokta VSOLID: 3B görünüm ve dışa aktarma hacmi', () => {
  const d = new CadDocument();
  d.blocks.set('B', { name: 'B', basePoint: P3(0, 0, 0), entities: [content.katı()] });
  for (const [xs, ys, zs] of [[-1, 1, 2], [2, 2, 1], [1, 1, -3], [2, 1, 3]]) {
    d.addEntities('x', [{ type: 'INSERT', ...B, name: 'B', insertionPoint: P3(10, 0, 5), xScale: xs, yScale: ys, zScale: zs, rotation: 0.3 }]);
    let v = 0;
    for (const { faces: f } of gather3D(d).groups) for (let i = 0; i < f.length; i += 9) v += (f[i] * (f[i + 4] * f[i + 8] - f[i + 5] * f[i + 7]) - f[i + 1] * (f[i + 3] * f[i + 8] - f[i + 5] * f[i + 6]) + f[i + 2] * (f[i + 3] * f[i + 7] - f[i + 4] * f[i + 6])) / 6;
    near(v, 6 * Math.abs(xs * ys * zs), 1e-6, `${xs},${ys},${zs}`); // artı: yüzler dışa bakar
    d.undo();
  }
});

test('3B spline: süpürme yolu kontrol noktası Z\'sini kullanır', () => {
  const p = pathOfEntity({ type: 'SPLINE', degree: 2, controlPoints: [P3(0, 0, 5), P3(5, 0, 5), P3(10, 0, 15)] }).pts;
  near(p[0][2], 5); near(p.at(-1)[2], 15, 1e-6); near(p[p.length >> 1][2], 7.5, 1e-6);
  assert.ok(pathOfEntity({ type: 'SPLINE', degree: 1, controlPoints: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }).pts.every((q) => q[2] === 0));
});

test('POLYSOLID: başlangıç noktasına dönen yol kapalı duvar verir', () => {
  const d = new CadDocument(), at = [512345.678, 4456789.123];
  for (const o of [[0, 0], at]) {
    const r = polysolidCommand(d, [[0, 0], [10, 0], [10, 6], [0, 6], [0, 0]].map(([x, y]) => [x + o[0], y + o[1], 0]), { width: 1, height: 3, justify: 'center' });
    assert.ok(r.ok, r.msg);
    const i = solidInfo(d.items.get(r.ids[0]).e);
    assert.ok(i.closed); near(i.volume, (11 * 7 - 9 * 5) * 3, 1e-6);
  }
});

// Rastgele aramada kapanmayan sonuç veren gerçek durumlar (UTM koordinatı; 1. satır: a, b; M: 3×4)
const at = (k, p, seg, M) => xf3Mesh(primitive(k, p, seg), M);

test('dilimleme: delik köprüsüne denk gelen köşe ve boolean kıymıkları kesit yüzünü açmaz', () => {
  const X = 512348.678, Y = 4456790.123;
  const cases = [
    [at('torus', { R: 3, r: 1 }, 12, [1, 0, 0, X, 0, 1, 0, Y, 0, 0, 1, 850.5]), at('wedge', { dx: 2, dy: 4, dz: 2.5 }, 12, [-1, 0, 0, X, 0, 1, 0, Y + 1.5, 0, 0, -1, 852]), 850.6049143757348],
    [at('torus', { R: 3, r: 1 }, 32, [0, 0, -1, 512346.178, 0, 1, 0, 4456791.623, 1, 0, 0, 850.5]), at('box', { dx: 3.5, dy: 5, dz: 5 }, 8, [0.08969399669095601, 0, -0.9959693704916848, 512348.178, 0, 1, 0, 4456790.623, 0.9959693704916848, 0, 0.08969399669095601, 850]), 851.5867347048763],
    [at('wedge', { dx: 4, dy: 2.5, dz: 3.5 }, 12, [0, 0, -1, 512347.178, 0, 1, 0, 4456791.623, 1, 0, 0, 850]), at('torus', { R: 3, r: 1 }, 8, [0, -1, 0, 512347.178, 1, 0, 0, 4456791.623, 0, 0, 1, 850.5]), 850.7346478562457],
  ];
  for (const [a, b, c] of cases) {
    const u = csgBoolean('union', [a, b]).mesh, r = sliceMesh(u, [0, 0, 1], c);
    for (const m of [r.pos, r.neg]) assert.ok(checkClosed(m).closed, `${c}: ${JSON.stringify(checkClosed(m))}`);
    near((meshVolume(r.pos) + meshVolume(r.neg)) / meshVolume(u), 1, 1e-9);
  }
});

test('fark: uçları zaten bağlı kısa çizgide değen oyuklar kapalı ağ verir', () => {
  const a = at('cylinder', { r: 2.25, h: 4 }, 32, [-1, 0, 0, 512348.178, 0, -1, 0, 4456791.623, 0, 0, 1, 850.5]);
  const b = at('torus', { R: 3, r: 1 }, 24, [1, 0, 0, 512345.678, 0, -1, 0, 4456791.123, 0, 0, -1, 851.5]);
  const s = csgBoolean('subtract', [a, b]).mesh, i = csgBoolean('intersect', [a, b]).mesh;
  assert.ok(checkClosed(s).closed, JSON.stringify(checkClosed(s)));
  near((meshVolume(s) + meshVolume(i)) / meshVolume(a), 1, 1e-9);
});

test('FLATSHOT: UTM koordinatında üst üste gizli çizgi kalmaz (orijindekiyle aynı uzunluk)', async () => {
  const len = async (o) => {
    const d = new CadDocument(), box = (s, p) => primitiveEntity('box', { dx: s[0], dy: s[1], dz: s[2] }, p.map((v, i) => v + o[i]), { props: B });
    d.addEntities('x', [box([10, 10, 4], [0, 0, 0]), box([2, 2, 2], [4, 4, 4]), box([1, 1, 1], [4, 4, -5])]);
    const r = await flatshotCommand(d, NAMED_VIEWS.iso, { hidden: true });
    return [r.res.visible, r.res.hidden].map((L) => L.reduce((s, q) => s + Math.hypot(q[2] - q[0], q[3] - q[1]), 0));
  };
  const a = await len([0, 0, 0]), b = await len([512345.678, 4456789.123, 850]);
  near(b[0], a[0], 1e-6, 'görünür'); near(b[1], a[1], 1e-6, 'gizli');
});

test('EXPLODE: çevrilemeyen ACIS katısı Z kayacaksa blok olduğu gibi kalır; Z aynıysa ham katı korunur', () => {
  const d = new CadDocument(), raw = { type: '3DSOLID', ...B, _acisSat: 'bozuk' };
  d.blocks.set('B', { name: 'B', basePoint: P3(0, 0, 0), entities: [raw] });
  const ins = (z) => ({ type: 'INSERT', ...B, name: 'B', insertionPoint: P3(3, 0, z), xScale: 1, yScale: 1, zScale: 1 });
  const [a, b] = d.addEntities('x', [ins(0), ins(5)]), p = explodePlan(d, [a, b]);
  assert.deepEqual(p.done.map((q) => [q.id, q.parts[0]._acisSat]), [[a, 'bozuk']]);
  assert.deepEqual(p.fail, { solid: 1 });
});
