// r6 tarama ikinci bağımsız inceleme: özellik birleşimleri
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { migrateVcad } from '../src/vcad-migrate.js';
import { ringArea } from '../src/boundtools.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { trimHatchAt } from '../src/hatchtrim.js';
import { dxfToDwgR2000 } from '../src/dwg/r2000.js';
import { CadDocument } from '../src/document.js';
import { findRegionAt } from '../src/hatchassoc.js';
import { hatchNetArea } from '../src/hatchgeom.js';
import { boundaryPathOf } from '../src/hatchassoc.js';
import { plotHatchSegments } from '../src/hatchplot.js';
import { buildHatches, currentHatchSettings, editedHatch, fieldsFor, hatchEditInit } from '../src/ext/hatch2.js';

const near = (a, b, rel = 1e-9) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const L = (a, b, c, d) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a, y: b }, endPoint: { x: c, y: d } });
const R = (a, b, c, d) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, vertices: [{ x: a, y: b }, { x: c, y: b }, { x: c, y: d }, { x: a, y: d }] });
const mk = (es) => { const d = new CadDocument(); d.addEntities('x', es); return d; };
const V = [-500, -500, 1500, 1500];
const ids = (d, f) => [...d.items.values()].filter((q) => f(q.e)).map((q) => q.id);
const area = (d, h) => hatchNetArea(d.items.get(h).e);
function hatch(doc, [x, y], kind = 'solid') {
  const ed = { doc, r: { viewRect: () => V }, newEntityProps: () => ({ layer: '0', colorIndex: 256 }) };
  const r = findRegionAt(doc, x, y, { view: V, nested: true });
  const ring = Object.assign(Array.from(r.outer), { seed: [x, y], bv: r.outer.bv, sources: r.outer.sources, islands: r.islands, texts: r.texts });
  return doc.addEntities('h', buildHatches(ed, { rings: [ring], res: { ...currentHatchSettings(), kind, style: 0, assoc: true }, keep: true }))[0];
}

test('bitişik odalarda dolu taramalar: ortak duvar taşınınca iki tarama da güncellenir', () => {
  for (const full of [false, true]) {
    const d = mk([L(-10, 0, 210, 0), L(-10, 100, 210, 100), L(0, -10, 0, 110), L(100, -10, 100, 110), L(200, -10, 200, 110)]);
    const a = hatch(d, [50, 50]), b = hatch(d, [150, 50]), c = hatch(d, [160, 50]);
    const wall = ids(d, (e) => e.startPoint?.x === 100), uid = d.items.get(wall[0]).e.uid;
    for (const h of [a, b, c]) {
      const l = d.items.get(h).e._hassoc.b;
      assert.ok(l.includes(uid)); assert.equal(l.length, 4);
      assert.ok(l.every((u) => ![a, b, c].some((x) => d.items.get(x).e.uid === u)));
      if (full) d.items.get(h).e._hassoc.f = 1; // bütün çizimden arama: komşunun eski dolgu kenarı bölgeyi bölmez
    }
    d.transformIds('m', wall, [1, 0, 0, 1, -30, 0]);
    near(area(d, a), 7000); near(area(d, b), 13000); near(area(d, c), 13000);
    d.undo(); near(area(d, a), 1e4); near(area(d, b), 1e4);
    d.redo(); near(area(d, b), 13000);
  }
});

test('ortak kenarı üst üste çizilmiş kapalı odalar: her odanın kendi polyline\'ı kaynaktır', () => {
  const d = mk([R(0, 0, 100, 100), R(100, 0, 200, 100), R(0, 100, 100, 200), R(-100, 0, 0, 100), R(0, -100, 100, 0)]);
  const h = hatch(d, [50, 50]), own = d.items.get(ids(d, (e) => e.vertices?.[0].x === 0 && e.vertices[0].y === 0 && e.type === 'LWPOLYLINE')[0]);
  assert.ok(d.items.get(h).e._hassoc.b.includes(own.e.uid));
  // çevredeki odalar uzaklaşınca tarama kendi odasında ve ilişkili kalır
  d.transformIds('m', ids(d, (e) => e.type === 'LWPOLYLINE' && e !== own.e), [1, 0, 0, 1, 1000, 0]);
  near(area(d, h), 1e4); assert.ok(d.items.get(h).e._hassoc);
  // komşu odanın sınırı silinince de: ortak kenarda kendi duvarı duruyor; kendi sınırı silinince ilişki kalkar
  d.undo(); d.deleteIds('s', ids(d, (e) => e.type === 'LWPOLYLINE' && e.uid !== own.e.uid));
  near(area(d, h), 1e4); assert.ok(d.items.get(h).e._hassoc); assert.equal(d.items.get(h).e._hassoc.b.length, 1);
  d.undo(); d.deleteIds('s', [own.id]); assert.ok(d.items.get(h).e._hassoc); // dört komşu kenar odayı kapalı tutar
  d.deleteIds('s', ids(d, (e) => e.vertices?.[0].x === 100)); assert.equal(d.items.get(h).e._hassoc, undefined);
  assert.deepEqual(d.items.get(h).bbox.slice(0, 2), [0, 0]);
});

/** Desen çizgilerinin toplam boyu ve ağırlık merkezi */
function ink(e) {
  const d = mk([e]), it = d.items.get(d.order[0]), l = plotHatchSegments(it.prims.find((q) => q.t === 'fill'), { minStep: 0, minPeriod: 0, maxSegs: 200000 }).segs;
  let S = 0, x = 0, y = 0;
  for (const [a, b, c, f] of l) { const w = Math.hypot(c - a, f - b); S += w; x += w * (a + c) / 2; y += w * (b + f) / 2; }
  return [l.length, S, x / S, y / S];
}
test('taramanın ölçeklenmesi, döndürülmesi, aynalanması: kesik boyları ve açı birlikte dönüşür, HATCHEDIT deseni eski yönüne çevirmez', () => {
  const S = { ...currentHatchSettings(), assoc: false, style: 0, originMode: 'xy', origin: { x: 13, y: 7.3 } }, path = boundaryPathOf(R(3.1, 2.3, 90.7, 61.9));
  const about = (a, b, c, d) => [a, b, c, d, 50 - 50 * a - 30 * c, 30 - 50 * b - 30 * d], cs = Math.cos(0.4), sn = Math.sin(0.4);
  for (const o of [{ kind: 'pattern', patternName: 'VC_ISO_KESIK', scale: 0.7, angle: 20 }, { kind: 'pattern', patternName: 'VC_TUGLA', scale: 0.4, angle: 0 }, { kind: 'user', scale: 3.3, angle: 25, double: false }, { kind: 'user', scale: 3.3, angle: 25, double: true }])
    for (const z of [1, -1]) for (const [m, k] of [[about(1.5, 0, 0, 1.5), 1.5], [about(cs, sn, -sn, cs), 1], [about(-1, 0, 0, 1), 1], [about(cs, sn, sn, -cs), 1]]) {
      const e = { type: 'HATCH', layer: '0', colorIndex: 256, ...fieldsFor({ ...S, ...o }, [path]), ...(z < 0 ? { extrusionDirection: { x: 0, y: 0, z } } : {}) };
      const a = ink(e), d = mk([e]);
      d.transformIds('m', [...d.order], m);
      const x = d.items.get(d.order[0]).e, b = ink(x), want = [a[0], a[1] * k, m[0] * a[2] + m[2] * a[3] + m[4], m[1] * a[2] + m[3] * a[3] + m[5]];
      want.forEach((v, i) => near(b[i], v, 1e-6));
      ink(editedHatch(x, hatchEditInit(x))).forEach((v, i) => near(v, b[i], 1e-5)); // değişiklik yapmadan Uygula
      // _hatchOrigin'i olmayan (AutoCAD'den gelen) aynı tarama
      const y = structuredClone(x); delete y._hatchOrigin; delete y.patternDouble;
      ink(editedHatch(y, hatchEditInit(y))).forEach((v, i) => near(v, b[i], 1e-5));
    }
});

test('gradyan tarama nesneyle birlikte döner', () => {
  const S = { ...currentHatchSettings({ kind: 'gradient' }), assoc: false }, e = { type: 'HATCH', layer: '0', colorIndex: 256, ...fieldsFor({ ...S, gradient: { ...S.gradient, name: 'LINEAR', angle: 30 } }, [boundaryPathOf(R(0, 0, 10, 10))]) };
  const d = mk([e]), id = d.order[0];
  d.transformIds('m', [id], [0, 1, -1, 0, 0, 0]); near(hatchEditInit(d.items.get(id).e).gradient.angle, 120);
  d.transformIds('m', [id], [-1, 0, 0, 1, 0, 0]); near(hatchEditInit(d.items.get(id).e).gradient.angle, 60);
  d.undo(); d.undo(); near(hatchEditInit(d.items.get(id).e).gradient.angle, 30);
});

test('AutoCAD kenar tipli sınırlar: saat yönünde yay, elips (40 = eksen oranı; 50/51 parametre ya da açı) ve rasyonel spline — DXF, DWG, yeniden kayıt', async () => {
  const lib = await LibreDwg.create();
  const load = (name, bytes) => { const u = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : new Uint8Array(bytes), d = new CadDocument(); d.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength)), name); return d; };
  const l0 = writeDxf2004(mk([{ type: 'HATCH', layer: '0', colorIndex: 256, patternName: 'SOLID', solidFill: 1, hatchStyle: 0, boundaryPaths: [boundaryPathOf(R(0, 0, 1, 1))] }])).split(/\r?\n/);
  /** Yazılmış DXF'te taramanın sınırını verilen kenarlarla değiştirir */
  const dxf = (edges) => {
    const at = (c, v, from) => { for (let i = from; i + 1 < l0.length; i += 2) if (+l0[i] === c && (v == null || l0[i + 1] === v)) return i; return -1; };
    const h = at(0, 'HATCH', 0), a = at(91, null, h), b = at(75, null, a);
    return [...l0.slice(0, a), 91, 1, 92, 1, 93, edges.length, ...edges.flat(), 97, 0, ...l0.slice(b)].join('\n');
  };
  const ln = (a, b, c, d) => [72, 1, 10, a, 20, b, 11, c, 21, d], arc = (ccw, a, b) => [72, 2, 10, 5, 20, 6, 40, 4, 50, a, 51, b, 73, ccw];
  const el = (ccw, a, b) => [72, 3, 10, 5, 20, 6, 11, 10, 21, 0, 40, 0.4, 50, a, 51, b, 73, ccw]; // yarı eksenler 10 ve 4
  const PI = Math.PI, c = Math.SQRT1_2, D = 180 / PI, s60 = Math.sin(PI / 3);
  const P60 = [10, 6 + 4 * s60], tri = 0.5 * (10 * 4 * s60), sector = 0.5 * 10 * 4 * (PI / 3) - tri; // parametre 0 → 60° elips kesmesi
  const ang60 = Math.atan2(4 * s60, 5) * D;
  const circ = [[5, 0], [5, 5], [0, 5], [-5, 5], [-5, 0], [-5, -5], [0, -5], [5, -5], [5, 0]], kn = [0, 0, 0, 0.25, 0.25, 0.5, 0.5, 0.75, 0.75, 1, 1, 1];
  const nurbs = [72, 4, 94, 2, 73, 1, 74, 0, 95, 12, 96, 9, ...kn.flatMap((k) => [40, k]), ...circ.flatMap(([x, y], i) => [10, x, 20, y, 42, i % 2 ? c : 1])];
  const cases = {
    yay: [[arc(1, 0, 90), ln(5, 10, 9, 6)], 4 * PI - 8], yayTers: [[arc(0, 270, 360), ln(9, 6, 5, 10)], 4 * PI - 8],
    elips: [[el(1, 0, 360)], 40 * PI], elipsTers: [[el(0, 0, 360)], 40 * PI],
    elipsParametre: [[el(1, 0, 60), ln(...P60, 15, 6)], sector], elipsAci: [[el(1, 0, ang60), ln(...P60, 15, 6)], sector], elipsAciTers: [[el(0, 360 - ang60, 360), ln(15, 6, ...P60)], sector],
    rasyonel: [[nurbs], 25 * PI],
  };
  for (const [name, [edges, A]] of Object.entries(cases)) {
    const txt = dxf(edges);
    for (const d of [load('a.dxf', txt), load('a.dwg', dxfToDwgR2000(txt).bytes)]) {
      const it = d.items.get(ids(d, (e) => e.type === 'HATCH')[0]), ring = it.prims.find((p) => p.t === 'fill').rings[0];
      assert.ok(Math.abs(hatchNetArea(it.e) - A) <= 2e-5 * A, name + ' ' + hatchNetArea(it.e) + ' ' + A);
      assert.ok(Math.abs(Math.abs(ringArea(ring)) - A) <= 5e-3 * A, name + ' çizim ' + ringArea(ring)); // kirişli çizim
      const back = load('b.dxf', writeDxf2004(d)), h = back.items.get(ids(back, (e) => e.type === 'HATCH')[0]);
      assert.ok(Math.abs(hatchNetArea(h.e) - A) <= 1e-5 * A, name + ' yeniden kayıt');
    }
  }
  // eski .vcad: ham okunmuş kenarlar açılışta düzelir, ikinci açılışta değişmez
  const raw = { type: 'HATCH', boundaryPaths: [{ edges: [{ type: 3, center: { x: 0, y: 0 }, end: { x: 10, y: 0 }, lengthOfMinorAxis: 0.4, startAngle: 0, endAngle: 2 * PI, isCCW: 0 }] }] };
  const o = migrateVcad({ format: 'voltcad', version: 2, layers: [], blocks: [], layouts: [], entities: [raw] });
  near(hatchNetArea(o.entities[0]), 40 * PI, 1e-5); near(hatchNetArea(migrateVcad(structuredClone(o)).entities[0]), 40 * PI, 1e-5);
});

test('KIRP: çözülemeyecek kadar kalabalık taramada "kesici yok" denmez', () => {
  const es = [R(0, 0, 3000, 3000)];
  for (let i = 0; i < 28; i++) for (let j = 0; j < 28; j++) es.push({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x: i * 100 + 80, y: j * 100 + 80 }, radius: 30 });
  const d = mk(es), paths = d.order.map((id) => boundaryPathOf(d.items.get(id).e));
  const [h] = d.addEntities('h', [{ type: 'HATCH', layer: '0', colorIndex: 256, patternName: 'SOLID', solidFill: 1, hatchStyle: 0, boundaryPaths: paths }]);
  const [cut] = d.addEntities('c', [L(-10, 130, 3010, 130)]);
  assert.equal(trimHatchAt(d, d.items.get(h), 20, 20).none, 'many');
  near(trimHatchAt(d, d.items.get(h), 20, 20, { ids: new Set([cut]) }).removed, 3000 * 130 - 28 * 900 * Math.PI, 1e-6);
});
