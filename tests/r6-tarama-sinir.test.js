// r6 tarama/sınır: kesin (yaylı) sınır çözücü, kalabalık çizim, yazı ve iç içe adalar, ilişki, budama, alanlar, DXF kenar yolları
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument, transformEntity } from '../src/document.js';
import { pickRegion } from '../src/gaptol.js';
import { findRegionAt, regenHatch, boundaryPathOf, ringPath, makeAssoc, assocAfterCommit } from '../src/hatchassoc.js';
import { hatchNetArea, pathVertices } from '../src/hatchgeom.js';
import { trimHatchAt } from '../src/hatchtrim.js';
import { entityAreaInfo } from '../src/measuregeom.js';
import { buildRegions, combineLoops, loopArea } from '../src/region.js';
import { familySegments } from '../src/hatchpat.js';
import { applyHatchEdits, buildHatches, currentHatchSettings } from '../src/ext/hatch2.js';
import { registry } from '../src/ext-api.js';
import { areaTool } from '../src/commands/inquiry.js';
import { measureGeomTool } from '../src/ext/geomtools.js';
import { addHatchesOrdered, hatchTool } from '../src/ext/hatch3.js';
import { boundaryEntities, hatchWithOrigin } from '../src/ext/hatch4.js';
import { writeDxf2004 } from '../src/dxf2004.js';

const near = (a, b, rel = 1e-9) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const L = (a, b, c, d) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a, y: b }, endPoint: { x: c, y: d } });
const C = (x, y, r) => ({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x, y }, radius: r });
const R = (a, b, c, d) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, vertices: [{ x: a, y: b }, { x: c, y: b }, { x: c, y: d }, { x: a, y: d }] });
const T = (x, y, h, s) => ({ type: 'TEXT', layer: '0', colorIndex: 256, startPoint: { x, y }, textHeight: h, text: s, rotation: 0 });
const mk = (es) => { const d = new CadDocument(); d.addEntities('x', es); return d; };
const V = [-500, -500, 1500, 1500];
const find = (d, x, y, o = {}) => findRegionAt(d, x, y, { view: V, ...o });
const hatchOf = (reg, st = 0) => ({ type: 'HATCH', layer: '0', colorIndex: 256, patternName: 'SOLID', solidFill: 1, hatchStyle: st, boundaryPaths: [reg.outer, ...reg.islands].map(ringPath) });
const PI = Math.PI;

function editor(doc) {
  return {
    doc, sel: new Set(), app: { message() {} }, r: { viewRect: () => V, view: { s: 1 } },
    tol: () => 1, unitName: () => 'mm', hitTest: () => null, setPrompt() {}, selectionChanged() {},
    finishTool() {}, newEntityProps: () => ({ layer: '0', colorIndex: 256 }),
  };
}

test('daire kirişle bölünür: tarama alanı dilimin tam alanıdır, sınır yay olarak saklanır', () => {
  const r = find(mk([C(0, 0, 100), L(-120, 30, 120, 30)]), 0, 60);
  const h = Math.acos(0.3), A = 10000 * (h - 0.3 * Math.sin(h));
  near(r.area, A);
  const e = hatchOf(r);
  assert.equal(e.boundaryPaths[0].vertices.length, 2);
  near(entityAreaInfo(e).area, A);
});

test('dışarıdan yayın üstünde biten çizgiler: sınır bulunur (kirişe değmeyen uç)', () => {
  // 30° ve 60° arasındaki halka dilimi: r = 100 ile R = 200 (açılar 3,75° adımına denk değil)
  for (const [a0, a1] of [[0.1234, 1.3], [2.01, 3.33]]) {
    const p = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
    const d = mk([C(0, 0, 100), C(0, 0, 200), L(...p(100, a0), ...p(200, a0)), L(...p(100, a1), ...p(200, a1))]);
    const m = p(150, (a0 + a1) / 2);
    near(find(d, ...m).area, ((a1 - a0) / 2) * 30000, 1e-9);
    near(pickRegion(d, ...m, V, {}).area, ((a1 - a0) / 2) * 30000, 1e-9);
  }
});

test('elips ve spline sınırı: alan 10⁻⁶ içinde; büyük koordinatta (UTM) da', () => {
  for (const [ox, oy] of [[0, 0], [500000, 4500000]]) {
    const el = { type: 'ELLIPSE', layer: '0', colorIndex: 256, center: { x: ox, y: oy }, majorAxisEndPoint: { x: 100, y: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: 2 * PI };
    const d = mk([el, L(ox, oy - 80, ox, oy + 80)]);
    near(findRegionAt(d, ox + 20, oy + 3, { view: [ox - 300, oy - 300, ox + 300, oy + 300] }).area, 2500 * PI, 1e-6);
    near(entityAreaInfo({ ...hatchOf({ outer: [], islands: [] }), boundaryPaths: [boundaryPathOf(el)] }).area, 5000 * PI, 1e-6);
    near(loopArea(buildRegions([{ id: 1, e: el }]).regions[0].loop), 5000 * PI, 1e-6);
  }
  // parabol yayı (2. derece Bezier) + kiriş: A = 2/3 · taban · yükseklik
  const sp = { type: 'SPLINE', layer: '0', colorIndex: 256, flag: 8, degree: 2, controlPoints: [{ x: 0, y: 0 }, { x: 50, y: 80 }, { x: 100, y: 0 }], knots: [0, 0, 0, 1, 1, 1] };
  near(find(mk([sp, L(0, 0, 100, 0)]), 50, 10).area, (2 / 3) * 100 * 40, 1e-6);
  near(entityAreaInfo(sp).area, (2 / 3) * 100 * 40, 1e-6);
});

test('oda içindeki boşta duran çizgiler taramayı engellemez; açıklıklı oda çerçeveyi taramaz', () => {
  near(find(mk([R(0, 0, 100, 100), L(60, 20, 60, 80)]), 30, 50).area, 10000);
  const room = [L(0, 0, 100, 0), L(100, 0, 100, 100), L(100, 100, 0, 100), L(0, 100, 0, 5)];
  assert.equal(find(mk([R(-200, -200, 400, 400), ...room]), 50, 50), null);
  near(find(mk([R(-200, -200, 400, 400), ...room]), 50, 50, { gapTol: 6 }).area, 10000);
});

test('ölçü ve gösterge çizgileri sınır sayılmaz', () => {
  const lead = { type: 'LEADER', layer: '0', colorIndex: 256, vertices: [{ x: -20, y: 50 }, { x: 120, y: 50 }] };
  near(find(mk([R(0, 0, 100, 100), lead]), 50, 30).area, 10000);
});

test('kalabalık çizim (40 000 daire): bölge noktanın çevresinden bulunur, tam alan', () => {
  const n = 200, es = [];
  for (let i = 0; i < n; i++) { es.push(L(i * 10, 0, i * 10, n * 10), L(0, i * 10, n * 10, i * 10)); for (let j = 0; j < n; j++) es.push(C(i * 10 + 5, j * 10 + 5, 2)); }
  es.push(L(n * 10, 0, n * 10, n * 10), L(0, n * 10, n * 10, n * 10));
  const d = mk(es), t0 = performance.now();
  const r = findRegionAt(d, 1001, 1001, { view: [-100, -100, 2100, 2100] });
  assert.ok(performance.now() - t0 < 20000);
  near(r.area, 100 - 4 * PI); assert.equal(r.islands.length, 1);
});

test('ada biçimleri: Normal iç içe adaları sırayla tarar, Dış yalnız ilk halka, Yok say tümü', () => {
  const d = mk([R(0, 0, 100, 100), C(50, 50, 40), C(50, 50, 30), C(50, 50, 10)]);
  const ed = { doc: d, r: { viewRect: () => V }, newEntityProps: () => ({ layer: '0', colorIndex: 256 }) };
  const area = (style) => { const [e] = buildHatches(ed, { rings: [Object.assign([0, 0, 100, 0, 100, 100, 0, 100], { seed: [2, 2] })], res: { ...currentHatchSettings(), kind: 'solid', style }, keep: true }); return [hatchNetArea(e), e.boundaryPaths.length]; };
  const [a0, n0] = area(0), [a1, n1] = area(1), [a2, n2] = area(2);
  near(a0, 10000 - 1600 * PI + 900 * PI - 100 * PI); assert.equal(n0, 4);
  near(a1, 10000 - 1600 * PI); assert.equal(n1, 2);
  near(a2, 10000); assert.equal(n2, 1);
});

test('yazı ada olur; üst üste binen yazılar birleşir; yazı silinince ilişki sürer, taşınınca tarama güncellenir', () => {
  const d = mk([R(0, 0, 100, 60), T(20, 20, 5, 'SALON'), T(22, 23, 5, '24 m2')]);
  const r = find(d, 5, 5);
  assert.equal(r.islands.length, 1); assert.equal(r.texts.length, 2);
  near(find(d, 5, 5, { texts: false }).area, 6000);
  const e = hatchOf(r); e._hassoc = makeAssoc(d, { regions: [{ ...r, seed: [5, 5] }] }); assert.deepEqual([e._hassoc.b.length, e._hassoc.t.length], [1, 2]);
  const [hid] = d.addEntities('h', [e]);
  const txt = [...d.items.values()].find((q) => q.e.text === '24 m2');
  const before = structuredClone(txt.e), after = structuredClone(txt.e); after.startPoint.x += 40; after.startPoint.y += 20;
  d.commit('taşı', [{ id: txt.id, before, after }]);
  const g = regenHatch(d, d.items.get(hid)); // kanca kayıtlıysa tarama zaten güncel
  const paths = (g?.after || d.items.get(hid).e).boundaryPaths;
  assert.equal(paths.length, 3);
  // silme: ilişki korunur
  const b2 = structuredClone(d.items.get(txt.id).e);
  d.commit('sil', [{ id: txt.id, before: b2, after: null }]);
  assert.ok(!assocAfterCommit(d, [{ id: txt.id, before: b2, after: null }]).some((c) => !c.after._hassoc));
  assert.ok(d.items.get(hid).e._hassoc);
  assert.equal(d.items.get(hid).e.boundaryPaths.length, 2, 'silinen yazının boşluğu doldu');
});

test('ilişki: daire adası büyüyünce tam alan güncellenir; sınır nesnesi silinince ilişki kalkar', () => {
  const d = mk([R(0, 0, 100, 60), C(50, 30, 10)]);
  const r = find(d, 5, 5), e = hatchOf(r); e._hassoc = makeAssoc(d, { regions: [{ ...r, seed: [5, 5] }] });
  const [hid] = d.addEntities('h', [e]);
  const c = [...d.items.values()].find((q) => q.e.type === 'CIRCLE');
  const before = structuredClone(c.e);
  d.commit('r', [{ id: c.id, before, after: { ...before, radius: 20 } }]);
  near(hatchNetArea((regenHatch(d, d.items.get(hid))?.after || d.items.get(hid).e)), 6000 - 400 * PI);
  const b2 = structuredClone(d.items.get(c.id).e);
  d.commit('sil', [{ id: c.id, before: b2, after: null }]);
  assert.ok(!d.items.get(hid).e._hassoc);
});

test('ilişki: sınır uzun çizgilerin yalnız bir bölümünü kullanırsa da çizgi taşınınca tarama güncellenir', () => {
  const d = mk([L(0, -500, 0, 100), L(40, -500, 40, 900), L(-300, 0, 900, 0), L(-10, 30, 900, 30), L(20, 10, 20, 90)]);
  const r = find(d, 5, 5); near(r.area, 1200);
  const a = makeAssoc(d, { regions: [{ ...r, seed: [5, 5] }] });
  assert.equal(a.b.length, 4, 'dört duvar; içerideki serbest çizgi değil');
  const e = hatchOf(r); e._hassoc = a;
  const [hid] = d.addEntities('h', [e]);
  const w = [...d.items.values()].find((q) => q.e.startPoint?.x === 40), before = structuredClone(w.e), after = structuredClone(w.e);
  after.startPoint.x = after.endPoint.x = 60;
  d.commit('taşı', [{ id: w.id, before, after }]);
  near(hatchNetArea(regenHatch(d, d.items.get(hid))?.after || d.items.get(hid).e), 1800);
});

test('kesişen iki sınırlı tarama: çift-tek alan (A + B − 2·ortak)', () => {
  const e = { type: 'HATCH', hatchStyle: 0, boundaryPaths: [boundaryPathOf(R(0, 0, 100, 100)), boundaryPathOf(R(50, 50, 150, 150))] };
  near(hatchNetArea(e), 15000);
});

test('kenar tipli yollar (doğru, yay, elips, ters yön): alan ve aynalama', () => {
  const ang = 1.1, sector = (ccw) => [{ type: 3, center: { x: 0, y: 0 }, end: { x: 100, y: 0 }, lengthOfMinorAxis: 50, ...(ccw ? { startAngle: 0, endAngle: ang, isCCW: true } : { startAngle: -ang, endAngle: -0, isCCW: false }) }];
  const P = { x: 100 * Math.cos(ang), y: 50 * Math.sin(ang) }, O = { x: 0, y: 0 }, X = { x: 100, y: 0 };
  const e = { type: 'HATCH', hatchStyle: 0, boundaryPaths: [{ edges: [...sector(true), { type: 1, start: { ...P }, end: { ...O } }, { type: 1, start: { ...O }, end: { ...X } }] }] };
  near(hatchNetArea(e), 2500 * ang, 1e-6);
  const m = structuredClone(e); transformEntity(m, [-1, 0, 0, 1, 0, 0]);
  near(hatchNetArea(m), 2500 * ang, 1e-6);
  const v = pathVertices(m.boundaryPaths[0]);
  assert.ok(v.every((p) => p.x <= 1e-6 && p.y >= -1e-6 && p.y <= 50), 'ayna yalnız sol üst çeyrekte');
  const arc = { type: 'HATCH', boundaryPaths: [{ edges: [{ type: 2, center: { x: 5, y: 5 }, radius: 10, startAngle: 0, endAngle: 2 * PI, isCCW: true }] }] };
  near(hatchNetArea(arc), 100 * PI);
});

test('DXF: kenar tipli yol + yok sayılan ada: her yol kendi köşeleriyle yazılır (eskiden sıra kayıyordu)', () => {
  const sq = (a, b) => { const p = [[a, a], [b, a], [b, b], [a, b]]; return { boundaryPathTypeFlag: 1, edges: p.map((q, i) => ({ type: 1, start: { x: q[0], y: q[1] }, end: { x: p[(i + 1) % 4][0], y: p[(i + 1) % 4][1] } })) }; };
  const e = { type: 'HATCH', layer: '0', colorIndex: 256, patternName: 'SOLID', solidFill: 1, hatchStyle: 2, boundaryPaths: [sq(40, 60), sq(0, 100), { boundaryPathTypeFlag: 1, edges: [{ type: 2, center: { x: 200, y: 0 }, radius: 10, startAngle: 0, endAngle: 2 * PI, isCCW: true }] }] };
  const g = writeDxf2004(mk([e])).split(/\r?\n/), at = g.findIndex((x, i) => x.trim() === 'HATCH' && g[i - 1].trim() === '0' && g[i + 1].trim() === '5');
  assert.ok(at > 0);
  const paths = []; // yol köşeli (92 bit 2) ya da kenarlı yazılabilir: iki biçimde de alan aynı
  let on = false, poly = false;
  for (let i = at + 1; g[i].trim() !== '0'; i += 2) {
    const c = +g[i], v = +g[i + 1];
    if (c === 92) { paths.push([]); on = true; poly = !!(v & 2); } else if (c === 97) on = false;
    else if (on && !poly && c === 72) paths.at(-1).push({ type: v, start: {}, end: {}, center: {}, isCCW: true });
    else if (on && !poly && paths.at(-1).length) {
      const q = paths.at(-1).at(-1);
      if (c === 10) q.start.x = q.center.x = v; else if (c === 20) q.start.y = q.center.y = v; else if (c === 11) q.end.x = v; else if (c === 21) q.end.y = v;
      else if (c === 40) q.radius = v; else if (c === 50) q.startAngle = v * PI / 180; else if (c === 51) q.endAngle = v * PI / 180; else if (c === 73) q.isCCW = !!v;
    } else if (on && c === 10) paths.at(-1).push({ x: v, y: 0, bulge: 0 }); else if (on && c === 20) paths.at(-1).at(-1).y = v; else if (on && c === 42) paths.at(-1).at(-1).bulge = v;
  }
  assert.equal(paths.length, 3);
  const areas = paths.map((p) => hatchNetArea({ type: 'HATCH', boundaryPaths: [p[0].type ? { edges: p } : { vertices: p }] }));
  near(areas[0], 400); near(areas[1], 10000); near(areas[2], 100 * PI);
});

test('TRIM: tarama kesici çizgiyle bölünür, tıklanan parça gider (yaylar tam)', () => {
  const d = mk([C(0, 0, 100), L(-200, 0, 200, 0), L(0, -200, 0, 200)]);
  const [hid] = d.addEntities('h', [{ type: 'HATCH', layer: '0', colorIndex: 256, patternName: 'SOLID', solidFill: 1, hatchStyle: 0, boundaryPaths: [boundaryPathOf(C(0, 0, 100))] }]);
  const it = d.items.get(hid);
  const r = trimHatchAt(d, it, 30, 30);
  near(hatchNetArea(r.after), 7500 * PI, 1e-8); near(r.removed, 2500 * PI, 1e-8);
  // yalnız yatay çizgi kesici
  const hz = [...d.items.values()].find((q) => q.e.type === 'LINE' && q.e.startPoint.y === 0);
  near(hatchNetArea(trimHatchAt(d, it, 30, 30, { ids: new Set([hz.id]) }).after), 5000 * PI, 1e-8);
  assert.equal(trimHatchAt(d, it, 300, 300).none, 'outside');
  assert.equal(trimHatchAt(mk([]), it, 1, 1).none, 'all');
});

test('taramadan sınır üretme ve desen orijini', () => {
  const e = { type: 'HATCH', layer: '0', patternName: 'ANSI31', patternScale: 1, patternAngle: 0, boundaryPaths: [boundaryPathOf(C(3, 4, 5)), boundaryPathOf(R(0, 0, 10, 10))] };
  const [c, p] = boundaryEntities(e);
  assert.equal(c.type, 'CIRCLE'); near(c.center.x, 3); near(c.radius, 5);
  near(entityAreaInfo(p).area, 100);
  const a = hatchWithOrigin(e, [7, 9]), b = hatchWithOrigin(a, [1, 2]);
  assert.deepEqual(a._hatchOrigin, { x: 7, y: 9 });
  near(a.definitionLines[0].base.x, 7); near(b.definitionLines[0].base.x, 1); near(b.definitionLines[0].base.y, 2);
  assert.equal(hatchWithOrigin({ ...e, solidFill: 1 }, [1, 1]), null);
});

test('-HATCH aracı iletişim kutusu açmadan tarar', async () => {
  const d = mk([C(0, 0, 100), L(-120, 0, 120, 0)]);
  const ed = { doc: d, sel: new Set(), app: { message() {}, askHatch() { throw new Error('kutu açıldı'); } }, r: { viewRect: () => V, view: { s: 1 } }, tol: () => 1, hitTest: () => null, setPrompt() {}, selectionChanged() {}, finishTool() {}, newEntityProps: () => ({ layer: '0', colorIndex: 256 }) };
  const tl = ed.tool = hatchTool(ed, { dialog: false });
  tl.onPoint([0, 40]); await tl.finish();
  const h = [...d.items.values()].find((q) => q.e.type === 'HATCH');
  near(hatchNetArea(h.e), 5000 * PI);
  assert.ok(h.e._hassoc);
});

test('aşırı küçük kesik deseni büyük koordinatta donmaz', () => {
  const X = 4.5e6, t0 = performance.now();
  const r = familySegments([[X, X, X + 1e-5, X, X + 1e-5, X + 1e-5, X, X + 1e-5]], { angle: 0, base: { x: 0, y: 0 }, offset: { x: 0, y: 1e-6 }, dashes: [1e-10, -1e-10] });
  assert.ok(performance.now() - t0 < 2000); assert.ok(r.segs.length > 0);
});

test('REGION boolean alanları: daire–kare ve iki daire merceği', () => {
  const c = (x, r) => [{ x: x + r, y: 0, b: 1 }, { x: x - r, y: 0, b: 1 }], A = (l) => l.reduce((s, q) => s + loopArea(q), 0);
  const r = 10, dd = 12, lens = 2 * r * r * Math.acos(dd / (2 * r)) - (dd / 2) * Math.sqrt(4 * r * r - dd * dd);
  near(A(combineLoops([c(0, r)], [c(dd, r)], 'intersect')), lens);
  near(A(combineLoops([c(0, r)], [c(dd, r)], 'union')), 200 * PI - lens);
  near(A(combineLoops([c(0, r)], [c(dd, r)], 'subtract')), 100 * PI - lens);
});

test('aynı yüzü tekrar seçmek taramayı silmez, adanın içi ayrıca seçilebilir', async () => {
  const d = mk([R(0, 0, 100, 100), C(50, 50, 20)]);
  const ed = editor(d);
  ed.app.askHatch = async () => ({ ...currentHatchSettings(), kind: 'solid', style: 0, assoc: true, separate: false });
  const tool = ed.tool = hatchTool(ed);
  tool.onPoint([10, 10]);
  tool.onPoint([80, 80]);
  tool.onPoint([50, 50]);
  await tool.finish();
  const h = [...d.items.values()].find((it) => it.e.type === 'HATCH').e;
  assert.equal(h._hassoc.s.length, 2);
  near(hatchNetArea(h), 10000);
});

test('HATCHEDIT: Yok say → Dış → Normal, ada boyutu değişince ve geri alındığında alan', () => {
  const d = mk([R(0, 0, 100, 100), C(50, 50, 30), C(50, 50, 10)]);
  const ed = editor(d);
  const reg = find(d, 5, 5, { nested: true });
  const args = { ...currentHatchSettings(), kind: 'solid', style: 2, separate: false, assoc: true };
  const ring = Object.assign(reg.outer, { seed: [5, 5], islands: reg.islands });
  const [hid] = d.addEntities('h', buildHatches(ed, { rings: [ring], res: args, keep: true }));
  const h = d.items.get(hid);
  near(hatchNetArea(h.e), 10000);
  applyHatchEdits(ed, [h], { ...args, style: 1 });
  near(hatchNetArea(h.e), 10000 - 900 * PI);
  applyHatchEdits(ed, [h], { ...args, style: 0 });
  near(hatchNetArea(h.e), 10000 - 800 * PI);
  assert.equal(h.e._hassoc.b.length, 3);
  const inner = [...d.items.values()].find((it) => it.e.radius === 10);
  d.modifyIds('r', [inner.id], (e) => { e.radius = 15; });
  near(hatchNetArea(h.e), 10000 - 675 * PI);
  d.undo();
  near(hatchNetArea(h.e), 10000 - 800 * PI);
  d.undo();
  near(hatchNetArea(h.e), 10000 - 900 * PI);
  d.redo();
  near(hatchNetArea(h.e), 10000 - 800 * PI);
});

test('HATCHEDIT ayrı taramalar: Dış/Yok say iç halkayı bağımsız dolgu yapmaz, sıra ve kimlik korunur', () => {
  for (const style of [1, 2]) {
    const d = mk([R(0, 0, 100, 100), C(50, 50, 30), C(50, 50, 10), R(200, 0, 210, 10)]);
    const ed = editor(d);
    const S = { ...currentHatchSettings(), kind: 'solid', style, assoc: true, separate: false };
    const [hid] = d.addEntities('h', buildHatches(ed, { ids: d.order, res: S, keep: true }));
    const [top] = d.addEntities('x', [L(0, 0, 200, 90)]);
    const h = d.items.get(hid), uid = h.e.uid, before = d.order.slice();
    applyHatchEdits(ed, [h], { ...S, separate: true });
    const after = d.order.slice();
    assert.deepEqual(after.slice(-3), [hid, after.at(-2), top]);
    assert.equal(h.e.uid, uid);
    assert.equal(h.e._hassoc.o.length, 3);
    near(hatchNetArea(h.e), style === 1 ? 10000 - 900 * PI : 10000);
    near(hatchNetArea(d.items.get(after.at(-2)).e), 100);
    d.undo();
    assert.deepEqual(d.order, before);
    d.redo();
    assert.deepEqual(d.order, after);
  }
});

test('HPSEPARATE: her tarama kendi sınırının önüne veya arkasına girer, geri al ve yinele', () => {
  for (const mode of [3, 4]) {
    const d = mk([R(0, 0, 10, 10), L(0, 0, 30, 10), R(20, 0, 30, 10)]);
    const [a, middle, b] = d.order;
    const res = { ...currentHatchSettings(), kind: 'solid', assoc: true, separate: true };
    const ents = buildHatches(editor(d), { ids: [b, a], res, keep: true });
    const [hb, ha] = addHatchesOrdered(d, 'h', ents, [a, b], mode);
    const expected = mode === 3 ? [ha, a, middle, hb, b] : [a, ha, middle, b, hb];
    assert.deepEqual(d.order, expected);
    d.undo();
    assert.deepEqual(d.order, [a, middle, b]);
    d.redo();
    assert.deepEqual(d.order, expected);
  }
});

test('HATCHSETBOUNDARY: yeni nesneyle ilişki sonraki sınır düzenlemesinde çalışır', () => {
  const d = mk([C(0, 0, 10), C(50, 0, 5)]);
  const ed = editor(d), [old, next] = d.order;
  const [hid] = d.addEntities('h', buildHatches(ed, { ids: [old], res: { ...currentHatchSettings(), kind: 'solid', assoc: true }, keep: true }));
  ed.sel.add(hid);
  ed.hitTest = () => next;
  const tool = registry.tools.hatchsetboundary(ed);
  tool.onPoint([55, 0]);
  tool.finish();
  const h = d.items.get(hid);
  assert.deepEqual(h.e._hassoc.o, [d.items.get(next).e.uid]);
  d.modifyIds('r', [next], (e) => { e.radius = 7; });
  near(hatchNetArea(h.e), 49 * PI);
  d.undo();
  near(hatchNetArea(h.e), 25 * PI);
  d.undo();
  near(hatchNetArea(h.e), 100 * PI);
});

test('AREA ve MEASUREGEOM: çakışık kenarlı dikdörtgenler, delik ve ayrı taramanın toplamı', () => {
  const a = hatchOf({ outer: [], islands: [] });
  a.boundaryPaths = [R(0, 0, 10, 10), R(5, 0, 15, 10)].map(boundaryPathOf);
  const b = { ...a, boundaryPaths: [C(40, 0, 10), C(40, 0, 5)].map(boundaryPathOf) };
  const d = mk([a, b]), ed = editor(d);
  ed.sel = new Set(d.order);
  areaTool(ed).autoRun();
  near(ed.app.lastArea, 100 + 75 * PI);
  near(ed.app.lastPerimeter, 60 + 30 * PI);
  const tool = measureGeomTool(ed);
  tool.onValue('L'); tool.onValue('E'); tool.onValue('N');
  ed.hitTest = () => d.order[0];
  tool.onPoint([2, 2]);
  ed.hitTest = () => d.order[1];
  tool.onPoint([48, 0]);
  near(tool.total.total, 100 + 75 * PI);
  assert.equal(tool.areaRings[1].islands.length, 1);
  tool.onValue('Ç'); tool.onValue('N'); tool.onPoint([48, 0]);
  near(tool.total.total, 100);
  tool.onValue('G');
  near(tool.total.total, 100 + 75 * PI);
});

test('yayların kirişleri kesişmese bile mercek düşülür, yakın iç ada doğru hesaplanır', () => {
  const r = 10, d = 19.5, angle = PI / 8;
  const lens = 2 * r * r * Math.acos(d / (2 * r)) - d * Math.sqrt(r * r - d * d / 4);
  const paths = [C(0, 0, r), C(d * Math.cos(angle), d * Math.sin(angle), r)].map(boundaryPathOf);
  near(hatchNetArea({ boundaryPaths: paths }), 200 * PI - 2 * lens);
  const inner = boundaryPathOf(C(0, 0, 9.9));
  for (const p of inner.vertices) { p.y = p.x * Math.sin(angle); p.x *= Math.cos(angle); }
  near(hatchNetArea({ boundaryPaths: [paths[0], inner] }), (100 - 9.9 ** 2) * PI);
});

test('6000 sınırını aşan adalarda alan ve kaynak nesneleri eksiksiz', () => {
  const count = 6001, outer = R(0, 0, 300, 300);
  const holes = Array.from({ length: count }, (_, i) => R(3 * (i % 100) + 1, 3 * Math.floor(i / 100) + 1, 3 * (i % 100) + 2, 3 * Math.floor(i / 100) + 2));
  const d = mk([outer, ...holes]);
  const region = find(d, 0.5, 0.5);
  assert.equal(makeAssoc(d, { regions: [{ ...region, seed: [0.5, 0.5] }] }).b.length, count + 1);
  const e = hatchOf(region, 1);
  near(hatchNetArea(e), 90000 - count);
  e.hatchStyle = 2;
  near(hatchNetArea(e), 90000);
  const [hid] = d.addEntities('h', [e]);
  assert.equal(d.items.get(hid).prims[0].rings.length, 1);
});
