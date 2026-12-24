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
import { extrudeCommand, revolveCommand } from '../src/ext/solid3d.js';
import { sweepCommand, sweepEntities } from '../src/ext/sweeptray.js';
import { convToSolidCommand } from '../src/ext/solidface.js';
import { solidInfo } from '../src/kernel3d/api.js';
import { csgBoolean } from '../src/kernel3d/csg.js';
import { primitive, sliceMesh, xf3Mesh, mul3, translate3, rotate3 } from '../src/kernel3d/solids.js';
import { checkClosed, meshVolume } from '../src/kernel3d/mesh.js';
import { flatshotCommand } from '../src/ext/section3d.js';
import { NAMED_VIEWS, computeHLR } from '../src/hlr.js';
import * as THREE from 'three';
import { registry, getHost, setHost } from '../src/ext-api.js';
import { keepsCamera } from '../src/view3d.js';
import { transform3Command } from '../src/xform3d.js';
import '../src/ext/view3dcmds.js';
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

test('HLR: UTM gürültüsü düşey kenarı −π/2 yanında bıraksa da arkadaki kenar gizli olarak ikinci kez yazılmaz', () => {
  for (const o of [500000, 4400000]) {
    const d = new CadDocument(), [b] = d.addEntities('x', [primitiveEntity('box', { dx: 4, dy: 3, dz: 2 }, [o, o, 0], { props: B })]);
    for (const [ax, a] of [[[0, 0, 1], 0.7], [[1, 1, 0], 0.3], [[1, 1, 0], -0.3], [[0, 0, 1], -0.7]]) transform3Command(d, 'r', [b], rotate3([o + 1, o + 1, 0], ax, a));
    const tris = [...collect3D(d, () => 'k').faces.values()].flat();
    for (const k of ['top', 'front', 'right']) {
      const r = computeHLR({ tris, ...NAMED_VIEWS[k] });
      assert.deepEqual([r.visible.length, r.hidden.length], [4, 0], `${o} ${k}`);
    }
  }
});

test('3B yenileme: tek nesne kutusundan uzağa taşınınca kamera korunur, başka çizimde korunmaz', () => {
  const box = (x) => new THREE.Box3(new THREE.Vector3(x, 0, 0), new THREE.Vector3(x + 1, 1, 1)), items = new Map([[7, {}]]);
  assert.equal(keepsCamera(box(0), box(50), [7], items), true);
  assert.equal(keepsCamera(box(0), box(50), [3], items), false);
  assert.equal(keepsCamera(box(0), box(0.5), [3], items), true);
  assert.equal(keepsCamera(null, box(0), [7], items), false);
  assert.equal(keepsCamera(box(0), new THREE.Box3(), [7], items), false);
});

test('3B yenileme: yavaş kurulan modelden sonra küçük çizimde kendiliğinden yenileme geri gelir', async () => {
  const old = getHost(), msgs = [], d = new CadDocument();
  let n = 0;
  const v = { doc: d, buildMs: 5000, refresh() { n++; } };
  const add = registry.view3dAddons.find((fn) => String(fn).includes('viewer = v; return {}'));
  add(v);
  setHost({ editor: { app: { in3D: true, message: (m) => msgs.push(m) } } });
  try {
    const put = (x) => d.addEntities('x', [{ type: 'POINT', ...B, position: P3(x, 0, 0) }]);
    put(0); put(1);
    assert.equal(msgs.length, 1, 'bir kez bildirilir');
    v.buildMs = 10; put(2);
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(n, 1);
  } finally { setHost(old); }
});

test('HLR: eğri katıda UTM koordinatı görünür / gizli çizgi boylarını değiştirmez', () => {
  const soup = (o) => {
    const T = (at, ax, a) => xf3Mesh(primitive('torus', { R: 3, r: 1.5 }, 24), mul3(translate3(o[0] + at[0], o[1] + at[1], o[2] + at[2]), rotate3([0, 0, 0], ax, a)));
    const m = csgBoolean('union', [T([0, 0, 0], [1, 2, 3], 0.7), T([1.3, 0.4, 1.1], [3, 1, 1], 2.1)]).mesh;
    return Array.from(m.tri).flatMap((i) => [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]]);
  };
  const a = soup([0, 0, 0]), b = soup([500000.25, 4000002, 10]);
  for (const k of ['iso', 'front', 'top']) {
    const [p, q] = [a, b].map((tris) => { const r = computeHLR({ tris, ...NAMED_VIEWS[k] }); return [r.visible, r.hidden].map((L) => L.reduce((s, z) => s + Math.hypot(z[2] - z[0], z[3] - z[1]), 0)); });
    near(q[0], p[0], 1e-5, k + ' görünür'); near(q[1], p[1], 1e-5, k + ' gizli');
  }
});

test('UTM metre çiziminde milimetrik profiller: ekstrüzyon, döndürme, süpürme, kalınlıktan katı', async () => {
  const [x, y] = [512345.678, 4456789.123], pl = (v, o = {}) => ({ type: 'LWPOLYLINE', ...B, flag: 1, elevation: 0, vertices: v.map(([a, b, c = 0]) => ({ x: a, y: b, bulge: c })), ...o });
  const run = async (ents, fn) => {
    const d = new CadDocument(), r = await fn(d, d.addEntities('x', ents));
    assert.ok(r.ok, r.msg);
    const i = solidInfo(d.items.get(r.ids[0]).e);
    assert.ok(i.closed); return i;
  };
  for (const k of [0.005, 0.001]) {
    const slot = (dx) => [[x + dx, y], [x + dx + 4 * k, y, 1], [x + dx + 4 * k, y + 2 * k], [x + dx, y + 2 * k]], A = (8 + Math.PI / 2) * k * k;
    const near2 = (a, b, m) => near(a / b, 1, 2e-3, m);
    near2((await run([{ type: 'CIRCLE', ...B, center: { x, y, z: 0 }, radius: k }], (d, i) => extrudeCommand(d, i, 3 * k))).mesh.volume, 3 * Math.PI * k ** 3, 'daire');
    near2((await run([pl(slot(0))], (d, i) => extrudeCommand(d, i, 3 * k))).mesh.volume, 3 * k * A, 'yaylı profil');
    near2((await run([pl(slot(0), { thickness: 3 * k })], (d, i) => convToSolidCommand(d, i))).mesh.volume, 3 * k * A, 'kalınlık');
    // Pappus: 200° · ∫x dA (dikdörtgen + yarım daire)
    const M = 8 * k * k * 5 * k + (Math.PI / 2) * k * k * (7 * k + (4 * k) / (3 * Math.PI));
    near2((await run([pl(slot(3 * k))], (d, i) => revolveCommand(d, i, [x, y], [x, y + 1], 200))).mesh.volume, ((200 * Math.PI) / 180) * M, 'döndürme');
    near2((await run([pl(slot(0)), { type: 'LINE', ...B, startPoint: P3(x, y, 0), endPoint: P3(x, y + 1, 0) }], (d, i) => sweepCommand(d, [i[0]], i[1]))).mesh.volume, A, 'süpürme');
  }
});

test('SUPUR: delikli bölgenin ağırlık merkezi delik yönünden bağımsız, UTM koordinatında da yola oturur; sıfır ölçek bildirilir', () => {
  const line = { type: 'LINE', ...B, startPoint: P3(0, 0, 0), endPoint: P3(0, 100, 0) }, c = (100 * 5 - 16 * 3) / 84;
  const sq = (x, y, w, rev) => { const p = [[x, y], [x + w, y], [x + w, y + w], [x, y + w]].map(([a, b]) => ({ x: a, y: b, bulge: 0 })); return rev ? p.reverse() : p; };
  for (const [o, k] of [[[0, 0], 1], [[500000, 4400000], 0.01]]) for (const a of [0, 1]) for (const b of [0, 1]) {
    const m = sweepEntities({ type: 'REGION', layer: '0', loops: [sq(o[0], o[1], 10 * k, a), sq(o[0] + k, o[1] + k, 4 * k, b)] }, line).mesh.pos;
    let x0 = Infinity, z0 = Infinity; for (let i = 0; i < m.length; i += 3) { x0 = Math.min(x0, m[i]); z0 = Math.min(z0, m[i + 2]); }
    near(x0 / k, -c, 1e-6); near(z0 / k, -c, 1e-6);
  }
  assert.equal(sweepEntities({ type: 'CIRCLE', ...B, center: P3(0, 0, 0), radius: 1 }, line, { scale: 0 }).warnings.length, 1);
});
