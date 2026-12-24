// Düzenleme senaryoları — KIRP kenarları, PARÇALA tarama ve düzenleme sonrası korunan özellikler (gerçek komutlarla).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, feed, check, snap } from './senaryo/surucu.mjs';
import { trimAt } from '../src/trimmodes.js';
import { allGrips, toggleHot } from '../src/griptool.js';

const P = (x, y, z = 0) => ({ x, y, z });
const line = (a, b, c, d, o) => ({ type: 'LINE', layer: '0', startPoint: P(a, b), endPoint: P(c, d), ...o });
const pline = (v, flag = 0, o) => ({ type: 'LWPOLYLINE', layer: '0', flag, vertices: v.map(([x, y, bulge = 0]) => ({ x, y, bulge })), ...o });
const circle = (x, y, radius, o) => ({ type: 'CIRCLE', layer: '0', center: P(x, y), radius, ...o });
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, `${m || ''} ${a} ≠ ${b}`);
/** Komutu çalıştırır; geri alınca belge birebir döner */
async function run(ents, sel, cmd, ...inputs) {
  const R = rig(), { doc, ed } = R, ids = doc.addEntities('ekle', ents), before = snap(doc);
  for (const i of sel) ed.sel.add(ids[i]);
  const v = ed.run(cmd); if (v?.then) await v;
  for (const x of inputs) await feed(R, x);
  for (let i = 0; i < 4 && ed.tool; i++) ed.input('');
  assert.equal(check(doc), null, cmd);
  const out = doc.order.map((id) => structuredClone(doc.items.get(id).e)), n = doc.undoStack.length - 1;
  assert.ok(n > 0, `${cmd}: işlem yapılmadı`);
  for (let i = 0; i < n; i++) doc.undo();
  assert.equal(snap(doc), before, `${cmd} geri al`);
  return out;
}

test('KIRP: polyline kendini kestiği yerden kırpılır', async () => {
  const [e, ...rest] = await run([pline([[0, 0], [20, 0], [20, 10], [10, 10], [10, -5]])], [], 'TRIM', [10, -4]);
  assert.equal(rest.length, 0);
  near(e.vertices.at(-1).x, 10); near(e.vertices.at(-1).y, 0); assert.equal(e.vertices.length, 5);
  // ortak köşeler ve kapanış kesişim sayılmaz: kenarsız kapalı dikdörtgen tümden silinir
  const r = trimAt(pline([[0, 0], [10, 0], [10, 10], [0, 10]], 1), 5, 0, []);
  assert.deepEqual(r.add, []);
  // kenarlar seçiliyse ve kendisi aralarında değilse kendi kesişimi sayılmaz
  assert.equal(trimAt(pline([[0, 0], [20, 0], [20, 10], [10, 10], [10, -5]]), 10, -4, [], { deleteIsolated: false }), null);
});

test('KIRP: yazı, dönmüş kutusuyla kesici kenardır', async () => {
  for (const rotation of [0, Math.PI / 2]) {
    const text = { type: 'TEXT', layer: '0', text: 'III', textHeight: 2, rotation, startPoint: P(0, 0) };
    const l = rotation ? line(-1, -10, -1, 30) : line(-10, 1, 30, 1);
    const out = (await run([l, text], [], 'TRIM', rotation ? [-1, 0.5] : [0.5, 1])).filter((e) => e.type === 'LINE');
    assert.equal(out.length, 2, `açı ${rotation}`);
    const k = rotation ? 'y' : 'x', q = out.flatMap((e) => [e.startPoint[k], e.endPoint[k]]).sort((a, b) => a - b);
    near(q[0], -10); near(q[1], 0); assert.ok(q[2] > 1 && q[2] < 10); near(q[3], 30);
  }
});

test('PARÇALA: desenli tarama sınır içindeki desen çizgilerine ayrılır, katman ve renk korunur', async () => {
  const hatch = { type: 'HATCH', layer: '0', colorIndex: 3, patternName: 'ANSI31', patternScale: 1, patternAngle: 0, solidFill: 0, hatchStyle: 0, boundaryPaths: [{ vertices: [[0, 0], [30, 0], [30, 20], [0, 20]].map(([x, y]) => ({ x, y, bulge: 0 })) }] };
  const out = await run([hatch], [0], 'EXPLODE');
  assert.ok(out.length > 5);
  for (const e of out) {
    assert.equal(e.type, 'LINE'); assert.equal(e.layer, '0'); assert.equal(e.colorIndex, 3);
    near(Math.abs(e.endPoint.x - e.startPoint.x), Math.abs(e.endPoint.y - e.startPoint.y), '45°');
    for (const p of [e.startPoint, e.endPoint]) assert.ok(p.x > -1e-9 && p.x < 30 + 1e-9 && p.y > -1e-9 && p.y < 20 + 1e-9);
  }
  const solid = await run([{ ...hatch, patternName: 'SOLID', solidFill: 1 }], [0], 'EXPLODE');
  assert.deepEqual(solid.map((e) => e.type), ['LWPOLYLINE']);
});

test('ÖTELE çizginin z\'sini, YUVARLA ve PAH saydamlık ve kalınlığı korur; kırpılan daire ve koparılan yay kalınlığını yitirmez', async () => {
  const q = { colorIndex: 3, thickness: 4, transparency: 30, lineweight: 50 };
  const o = await run([line(0, 0, 10, 0, { startPoint: P(0, 0, 7), endPoint: P(10, 0, 9) })], [], 'OFFSET', '2', [5, 0], [5, 5]);
  assert.deepEqual([o[1].startPoint, o[1].endPoint], [P(0, 2, 7), P(10, 2, 9)]);
  for (const [cmd, ...opt] of [['FILLET', 'Radius', '5'], ['CHAMFER', 'Distance', '3', '5']]) {
    const e = (await run([line(0, 0, 20, 0, q), line(0, 0, 0, 20, q)], [], cmd, ...opt, [10, 0], [0, 10])).at(-1);
    for (const k of Object.keys(q)) assert.equal(e[k], q[k], `${cmd} ${k}`);
  }
  const c = await run([circle(0, 0, 10, q), line(-20, 0, 20, 0)], [], 'TRIM', [0, 10]);
  assert.equal(c.find((e) => e.type === 'ARC').thickness, 4);
  const b = await run([{ type: 'ARC', layer: '0', center: P(0, 0), radius: 10, startAngle: 0, endAngle: Math.PI, thickness: 4 }], [], 'BREAK', [Math.SQRT1_2 * 10, Math.SQRT1_2 * 10], [-Math.SQRT1_2 * 10, Math.SQRT1_2 * 10]);
  assert.deepEqual(b.map((e) => e.thickness), [4, 4]);
});

test('AYNALA MIRRTEXT 1: yatay yazının açısı 360° değil 0 kalır', async () => {
  const R = rig(), { doc, ed } = R; doc.header.MIRRTEXT = 1;
  const [id] = doc.addEntities('ekle', [{ type: 'TEXT', layer: '0', text: 'ABC', textHeight: 2, rotation: 0, startPoint: P(2, 0) }]);
  ed.sel.add(id); ed.run('MIRROR'); for (const x of [[0, 0], [0, 5], 'Yes']) await feed(R, x);
  near(doc.items.get(doc.order.at(-1)).e.rotation, 0);
});

test('tutamaç: 4 mm aralıklı uçlar metre çiziminde ayrıdır, ortak uç birlikte ısınır', () => {
  const { doc, ed } = rig({ view: [4.5e5, 4.42e6] }), x = 450000.123, y = 4420000.456;
  for (const id of doc.addEntities('ekle', [line(x, y, x - 10, y), line(x, y, x + 10, y), line(x + 0.004, y, x, y + 10)])) ed.sel.add(id);
  const g = allGrips(ed).find((q) => q.x === x && q.y === y);
  toggleHot(ed, g);
  assert.equal(ed.hotGrips.size, 2);
});
