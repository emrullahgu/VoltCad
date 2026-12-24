// Dosya uyumu: aynalı (−Z) ve eğik düzlemdeki semboller hesaplarda da çizildikleri yerde okunur; −Z elips yayı DXF'e göre çizilir
import test from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { tess, I } from '../src/geometry.js';
import { insXY, ocsMatrix, ocsApply } from '../src/ocs.js';
import { entityShapes, endpointsOf } from '../src/snaps.js';
import { entityGrips } from '../src/grips.js';
import { breakEntity, trimEntity } from '../src/modify.js';
import { lengthenEntity } from '../src/modify2.js';
import { entityAreaInfo } from '../src/measuregeom.js';
import { pathOfEntity, profileOf } from '../src/model3d.js';
import { curveFor } from '../src/vlisp.js';
import { collectCircuits, panelLocation, setAttr, circuitOfRoute, ensureAttdefs, LINYE_LAYER } from '../src/electrical.js';
import { panelPoint } from '../src/tray3d.js';
import { insertMatrix } from '../src/devices.js';
import { luminairesFromInserts } from '../src/photometry.js';
import { entityFeatures } from '../src/count.js';
import { wirePoints } from '../src/schemnet.js';
import { applyXclip, makeClip } from '../src/xclip.js';
import { SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';

const NZ = { x: 0, y: 0, z: -1 }, NE = { x: 0.6, y: 0, z: 0.8 };
const drawn = (e, blocks = new Map()) => { const o = []; tess(e, { m: I, layer: null, color: null, depth: 0, blocks, styles: new Map() }, o); return o; };
const near = (a, b, eps = 1e-6) => { assert.equal(a.length, b.length); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= eps, `${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`)); };
const ends = (e) => { const p = drawn(e)[0].pts; return [[p[0], p[1]], p.slice(-2)]; };
const onPath = (e, q) => { const p = drawn(e)[0].pts; let d = Infinity; for (let i = 0; i < p.length; i += 2) d = Math.min(d, Math.hypot(p[i] - q[0], p[i + 1] - q[1])); return d; };

test('−Z normalli elips yayı: küçük eksen = normal × büyük eksen; çizim, tutamaç ve yakalama aynı yerde', () => {
  const e = { type: 'ELLIPSE', layer: '0', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 8, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 1, endAngle: 2.5, extrusionDirection: NZ };
  const [a, b] = ends(e);
  near(a, [8 * Math.cos(1), -4 * Math.sin(1)]); near(b, [8 * Math.cos(2.5), -4 * Math.sin(2.5)]);
  assert.ok(onPath(e, [0, -4]) < 0.1 && onPath(e, [0, 4]) > 4);
  const g = Object.fromEntries(entityGrips(e).map((x) => [x.k, [x.x, x.y]])); near(g.start, a); near(g.end, b);
  near(endpointsOf(entityShapes(e)[0]).sort((p, q) => p[0] - q[0]).flat(), [b, a].flat());
});

test('−Z daire: koparma ve kırpma çizilen yerdeki yayı bırakır', () => {
  const c = { type: 'CIRCLE', layer: '0', center: { x: 100, y: 0, z: 0 }, radius: 10, extrusionDirection: NZ }; // çizim merkezi (−100, 0)
  const [r] = breakEntity(c, [-90, 0], [-100, 10]); // sağ üst çeyrek silinir
  assert.ok(onPath(r, [-100 + 10 * Math.SQRT1_2, 10 * Math.SQRT1_2]) > 5); assert.ok(onPath(r, [-110, 0]) < 0.3);
  const d = new CadDocument(); d.addEntities('x', [c, { type: 'LINE', layer: '0', startPoint: { x: -95, y: -50 }, endPoint: { x: -95, y: 50 } }]);
  const [k] = trimEntity(d, [...d.items.keys()][0], -90, 0).add;
  assert.ok(onPath(k, [-110, 0]) < 0.3); assert.ok(onPath(k, [-90, 0]) > 4);
});

test('eğik düzlem: LENGTHEN, elips alanı, 3B yol ve LISP eğrisi', () => {
  const a = { type: 'ARC', layer: '0', center: { x: 100, y: 0, z: 5 }, radius: 10, startAngle: 0.3, endAngle: 2, extrusionDirection: NE }, [s, e] = ends(a);
  const r = lengthenEntity(a, 'T', 5, ...e); near(ends(r)[0], s); near([r.radius * (r.endAngle - r.startAngle)], [5]); assert.deepEqual(r.extrusionDirection, NE);
  near(ends(lengthenEntity(a, 'T', 5, ...s))[1], e);
  const C = curveFor(a), P = pathOfEntity(a).pts; near(C.point(C.t0).slice(0, 2), s); near(P[0], C.point(C.t0)); near([C.length], [17]);
  near([C.closest(C.point(1), false).t], [1]);
  assert.equal(profileOf({ ...a, type: 'CIRCLE' }), null);
  // 3B büyük eksen boyu 10 (6, 0, −8): alan = π·10·5
  near([entityAreaInfo({ type: 'ELLIPSE', center: { x: 0, y: 0, z: 0 }, majorAxisEndPoint: { x: 6, y: 0, z: -8 }, axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI, extrusionDirection: { x: 0.8, y: 0, z: 0.6 } }).area], [Math.PI * 50]);
});

test('aynalı ve eğik bloklar: devre, pano, armatür, cihaz ucu ve kırpma çizilen yerde', () => {
  const lamp = SYMBOLS.find((x) => x.cat === 'aydinlatma').name, pano = SYMBOLS.find((x) => x.cat === 'pano').name;
  for (const n of [NZ, NE]) {
    const d = new CadDocument(); for (const s of [lamp, pano]) { ensureSymbolBlock(d, s); ensureAttdefs(d, s); }
    const mk = (name, x) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x, y: 7, z: 3 }, xScale: 1, yScale: 1, rotation: 0.4, extrusionDirection: { ...n } });
    const L = mk(lamp, 100), P = mk(pano, 40), at = (e) => ocsApply(ocsMatrix(e), [e.insertionPoint.x, 7]);
    setAttr(d, L, 'PANO', 'TP-1'); setAttr(d, L, 'DEVRE', '3'); setAttr(d, P, 'PANO', 'TP-1');
    d.addEntities('x', [L, P]);
    near(collectCircuits(d).circuits.get('TP-1/3').pts[0], at(L)); near(panelLocation(d, 'TP-1'), at(P)); near(panelPoint(d, 'TP-1').slice(0, 2), at(P));
    if (n === NZ) assert.equal(panelPoint(d, 'TP-1')[2], -3);
    const [u] = luminairesFromInserts([L]); near([u.x, u.y], at(L));
    near(insertMatrix(L).slice(4), at(L));
    // öznitelik, blok içindeki tanımının çizildiği yerde oluşur
    const def = d.blocks.get(lamp).entities.find((x) => x.tag === 'DEVRE'), probe = { ...L, name: 'Q', attribs: [] };
    const q = drawn(probe, new Map([['Q', { name: 'Q', basePoint: d.blocks.get(lamp).basePoint, entities: [{ type: 'POINT', layer: '0', position: { ...def.startPoint } }] }]]))[0].pts, a = L.attribs.find((x) => x.tag === 'DEVRE').startPoint;
    near([a.x, a.y], [q[0], q[1]]);
    // kırpma çokgeni çizilen içerikle aynı yerde
    const box = { name: 'K', basePoint: { x: 0, y: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: -5, y: 0 }, endPoint: { x: 5, y: 0 } }] }, K = { ...L, name: 'K', attribs: [] }, [x, y] = insXY(K), B = new Map([['K', box]]);
    const clip = makeClip(K, box, [x - 1, y - 1, x + 1, y - 1, x + 1, y + 1, x - 1, y + 1]), out = applyXclip({ ...K, _xclip: clip }, drawn(K, B), B);
    assert.ok(out.length === 1 && out[0].pts.every((v, i) => Math.abs(v - [x, y][i % 2]) <= 1 + 1e-9));
  }
});

test('aynalı / eğik linye ve tel: etiket eşlemesi, uçlar ve sayım çizilen yerde', () => {
  for (const n of [NZ, NE]) {
    const w = { type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, vertices: [{ x: 100, y: 0 }, { x: 110, y: 0 }], extrusionDirection: n }, p = drawn(w)[0].pts;
    near(wirePoints(w).flat(), p);
    const f = entityFeatures(w)[0]; near([...f.a, ...f.b], p);
    const d = new CadDocument(); d.addEntities('x', [w, { type: 'TEXT', layer: LINYE_LAYER, text: 'TP-1/3', startPoint: { x: p[0] + 0.5, y: p[1] + 0.5 }, textHeight: 1 }]);
    assert.equal(circuitOfRoute(d, d.items.get([...d.items.keys()][0]).e), 'TP-1/3');
  }
});
