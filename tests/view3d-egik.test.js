// 3B görünüm: normali eğik (210/220/230 ≠ 0,0,±1) nesneler ve bloklar kendi düzlemlerinde çizilir (src/view3d.js collect3D)
import test from 'node:test';
import assert from 'node:assert/strict';
import { collect3D } from '../src/view3d.js';
import { CadDocument } from '../src/document.js';
import { ocsPoint } from '../src/ocs.js';

const P = (x, y, z = 0) => ({ x, y, z }), TAU = Math.PI * 2;
function pts(ents, blocks = {}) {
  const d = new CadDocument();
  for (const [name, entities] of Object.entries(blocks)) d.blocks.set(name, { name, basePoint: P(1, 0, 2), entities });
  ents.forEach((e, i) => d._insert({ layer: '0', ...e }, i + 1));
  const r = collect3D(d, () => 'k'), o = [];
  for (const m of [r.lines, r.edges, r.faces]) for (const a of m.values()) for (let i = 0; i < a.length; i += 3) o.push([a[i], a[i + 1], a[i + 2]]);
  return { r, o };
}
const has = (o, p, m) => assert.ok(o.some((q) => Math.hypot(q[0] - p.x, q[1] - p.y, q[2] - p.z) < 1e-6), `${m}: ${JSON.stringify(p)} yok`);
const NS = [P(0, -1, 0), P(1, 0, 0), P(0, 0.6, 0.8), P(0.48, 0.6, -0.64)];

test('3B: eğik düzlemdeki çember, yay, çoklu çizgi, SOLID ve kalınlık', () => {
  for (const n of NS) {
    const nm = JSON.stringify(n), x = { extrusionDirection: n };
    const c = pts([{ type: 'CIRCLE', center: P(5, 7, 3), radius: 2, ...x }]).o, C = ocsPoint(n, 5, 7, 3);
    for (const q of c) {
      const d = [q[0] - C.x, q[1] - C.y, q[2] - C.z];
      assert.ok(Math.abs(Math.hypot(...d) - 2) < 1e-9, 'yarıçap ' + nm); assert.ok(Math.abs(d[0] * n.x + d[1] * n.y + d[2] * n.z) < 1e-9, 'düzlem ' + nm);
    }
    const a = pts([{ type: 'ARC', center: P(5, 7, 3), radius: 2, startAngle: 0, endAngle: 1, ...x }]).o;
    has(a, ocsPoint(n, 7, 7, 3), 'yay başı'); has(a, ocsPoint(n, 5 + 2 * Math.cos(1), 7 + 2 * Math.sin(1), 3), 'yay sonu');
    const l = pts([{ type: 'LWPOLYLINE', flag: 1, elevation: 3, thickness: 4, vertices: [P(0, 0), P(9, 0), P(9, 5)], ...x }]);
    for (const h of [3, 7]) for (const [u, v] of [[0, 0], [9, 0], [9, 5]]) has(l.o, ocsPoint(n, u, v, h), 'duvar');
    assert.equal(l.r.stats.faces, 6);
    has(pts([{ type: 'SOLID', corner1: P(1, 1, 3), corner2: P(2, 1, 3), corner3: P(1, 2, 3), corner4: P(2, 2, 3), ...x }]).o, ocsPoint(n, 2, 2, 3), 'SOLID');
    const g = pts([{ type: 'LINE', startPoint: P(1, 2, 3), endPoint: P(4, 5, 6), thickness: 2, ...x }]).o; // noktalar WCS, kalınlık normal yönünde
    has(g, P(1, 2, 3), 'çizgi'); has(g, P(4 + 2 * n.x, 5 + 2 * n.y, 6 + 2 * n.z), 'çizgi kalınlığı');
  }
  const e = pts([{ type: 'ELLIPSE', center: P(1, 2, 3), majorAxisEndPoint: P(0, 0, 4), axisRatio: 0.5, startAngle: 0, endAngle: TAU, extrusionDirection: P(1, 0, 0) }]).o;
  for (const p of [P(1, 2, 7), P(1, 0, 3), P(1, 4, 3), P(1, 2, -1)]) has(e, p, 'elips');
});

test('3B: eğik blok, iç içe eğik nesne ve Z ölçeği', () => {
  const n = NS[2], k = NS[0], ins = (o) => ({ type: 'INSERT', name: 'B', insertionPoint: P(10, 20, 5), rotation: 0, xScale: 1, yScale: 1, zScale: 1, layer: '0', ...o });
  const line = { type: 'LINE', layer: '0', startPoint: P(1, 0, 2), endPoint: P(4, 1, 6) }, circ = { type: 'CIRCLE', layer: '0', center: P(5, 7, 3), radius: 2, extrusionDirection: k };
  // blok noktası (x, y, z) → OCS: ip + S·(p − taban)
  const at = (p, z = 1) => ocsPoint(n, 10 + p.x - 1, 20 + p.y, 5 + (p.z - 2) * z);
  for (const z of [1, 3, -1]) {
    const o = pts([ins({ extrusionDirection: n, zScale: z })], { B: [line, circ] }).o, c = ocsPoint(k, 7, 7, 3);
    has(o, at(P(1, 0, 2), z), 'blok çizgisi'); has(o, at(P(4, 1, 6), z), 'blok çizgisi ' + z); has(o, at(c, z), 'iç eğik çember ' + z);
    const f = pts([ins({ zScale: z })], { B: [circ] }).o; // düz blokta eğik çember
    has(f, P(10 + c.x - 1, 20 + c.y, 5 + (c.z - 2) * z), 'düz blokta eğik çember ' + z);
    const m = pts([ins({ zScale: z, extrusionDirection: P(0, 0, -1) })], { B: [circ] }).o; // aynalı blokta
    has(m, P(-(10 + c.x - 1), 20 + c.y, -(5 + (c.z - 2) * z)), 'aynalı blokta eğik çember ' + z);
  }
  const g = pts([ins({ zScale: 3 })], { B: [{ ...line, thickness: 2, extrusionDirection: n }] }).o;
  has(g, P(10 + 1.2 * 0, 20 + 1.2, 5 + 1.6 * 3), 'ölçekli blokta çizgi kalınlığı');
});
