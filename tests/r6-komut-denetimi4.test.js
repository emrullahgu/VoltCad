// Komut denetimi 4. bölüm: ADDSELECTED, FILL, QTEXT, FASTSEL, NUDGE, REVCLOUD Düzenle, kısa adlar, uyumluluk değişkenleri
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { keywordConflicts, matchKeyword, normKw } from '../src/prompt.js';
import { gv, sv } from '../src/cmdvars.js';
import { SYSVARS } from '../src/sysvars.js';
import { displayModes, displayPrims, widthOutline } from '../src/dispmode.js';
import { exportSvg } from '../src/exporters.js';
import { plotPage } from '../src/pdf.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { RC_SETS, spliceCloud, cloudFromPath } from '../src/commands/revcloud.js';
import { commandFor, generalProps } from '../src/commands/addselected.js';
import { CP4_SETS, VALUE_ONLY, touching, nudge } from '../src/ext/cmdparity4.js';
import '../src/ext/cmdparity.js';
import '../src/ext/actrec.js';
import '../src/ext/hatch2.js';
import '../src/ext/hatch3.js';

const B = { layer: '0', colorIndex: 256 };
const line = (a, b, c, d, o = {}) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 }, ...o });
const poly = (pts, closed = true, o = {}) => ({ type: 'LWPOLYLINE', ...B, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...o });
const solidHatch = { type: 'HATCH', ...B, patternName: 'SOLID', solidFill: 1, hatchStyle: 0, boundaryPaths: [{ boundaryPathTypeFlag: 3, isClosed: true, vertices: [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }] }] };
const text = { type: 'TEXT', ...B, text: 'ABC', startPoint: { x: 10, y: 10 }, textHeight: 2, rotation: 0, xScale: 1, styleName: 'STANDARD' };
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);

function rig(ents = []) {
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [], msgs = [];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {} };
  const ed = new Editor({ renderer, doc, message: (m) => msgs.push(m), prompt() {}, onTool() {} });
  const R = { ed, doc, ids, msgs, go(...q) { for (const s of q) { if (typeof s === 'string') ed.input(s); else ed.tool.onPoint(s); } return R; }, sel(...l) { ed.sel.clear(); for (const i of l) ed.sel.add(i); return R; }, last: () => doc.items.get(doc.order.at(-1)).e };
  return R;
}

test('seçenek kümeleri çakışmaz', () => {
  for (const set of [...RC_SETS, ...CP4_SETS]) { assert.deepEqual(keywordConflicts(set), []); for (const k of set) for (const lang of ['tr', 'en']) assert.equal(matchKeyword(normKw(k).enA, set, { lang })?.id, normKw(k).id, `${lang} ${k.key}`); }
});

test('ADDSELECTED: tür ve özellikler kaynaktan gelir, geçerli ayarlar değişmez', () => {
  const R = rig([line(0, 0, 10, 0, { layer: 'PANO', colorIndex: 3, lineType: 'DASHED', lineTypeScale: 2, lineweight: 50 })]);
  R.doc.addLayer('PANO', '#00ff00');
  R.sel(R.ids[0]).go('ADDSELECTED', [0, 5], [10, 5], [20, 5], '');
  const L = R.doc.order.slice(1).map((id) => R.doc.items.get(id).e);
  assert.equal(L.length, 2);
  for (const e of L) assert.deepEqual([e.type, e.layer, e.colorIndex, e.lineType, e.lineTypeScale, e.lineweight], ['LINE', 'PANO', 3, 'DASHED', 2, 50]);
  assert.equal(R.ed.currentLayer, '0');
  R.go('LINE', [0, 9], [5, 9], ''); assert.equal(R.last().layer, '0'); assert.equal(R.last().colorIndex, 256); assert.notEqual(R.last().lineType, 'DASHED');
  assert.ok(!Object.hasOwn(R.ed, 'newEntityProps'), 'geçici yöntem geri kondu');
});

test('ADDSELECTED: iptal sonrası özellik sızmaz; daire, polyline, yazı stili; INSERT; desteklenmeyen tür', () => {
  const R = rig([{ type: 'CIRCLE', ...B, layer: 'X', center: { x: 0, y: 0, z: 0 }, radius: 3 }, poly([[0, 0], [5, 0], [5, 5]], true, { layer: 'X' })]);
  R.doc.addLayer('X', '#ff0000');
  R.sel(R.ids[0]).go('ADDSELECTED', [50, 50], '4'); assert.deepEqual([R.last().type, R.last().layer, R.last().radius], ['CIRCLE', 'X', 4]);
  R.sel(R.ids[1]).go('ADDSELECTED', [0, 0]); R.ed.cancel(); R.go('CIRCLE', [0, 0], '1'); assert.equal(R.last().layer, '0');
  R.sel(R.ids[1]).go('ADDSELECTED', [0, 0], [4, 0], [4, 4], ''); assert.deepEqual([R.last().type, R.last().layer, R.last().vertices.length], ['LWPOLYLINE', 'X', 3]);
  R.doc.blocks.set('PRIZ', { name: 'PRIZ', basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 1, 0)] });
  const [b] = R.doc.addEntities('b', [{ type: 'INSERT', ...B, layer: 'X', name: 'PRIZ', insertionPoint: { x: 1, y: 1, z: 0 }, xScale: 2, yScale: -2, zScale: 1, rotation: 0.5 }]);
  R.sel(b).go('ADDSELECTED', [30, 30], [40, 40], '');
  const I = R.doc.order.map((i) => R.doc.items.get(i).e).filter((e) => e.type === 'INSERT');
  assert.equal(I.length, 3); assert.deepEqual([I[2].insertionPoint.x, I[2].xScale, I[2].yScale, I[2].rotation, I[2].layer], [40, 2, -2, 0.5, 'X']); assert.equal(R.ed.tool, null);
  const [o] = R.doc.addEntities('o', [{ type: 'IMAGE', ...B, position: { x: 0, y: 0 } }]); const n = R.doc.order.length;
  R.sel(o).go('ADDSELECTED'); assert.equal(R.ed.tool, null); assert.equal(R.doc.order.length, n); assert.match(R.msgs.at(-1), /IMAGE/);
});

test('ADDSELECTED: ölçü stili ve tarama deseni; seçimsiz başlarsa nesne sorar', () => {
  const dim = { type: 'DIMENSION', _native: true, ...B, dimensionType: 0, rotationAngle: 0, text: '', subDefinitionPoint1: { x: 0, y: 0, z: 0 }, subDefinitionPoint2: { x: 10, y: 0, z: 0 }, definitionPoint: { x: 10, y: 5, z: 0 }, styleName: 'BUYUK', _dimTxt: 7, _dimAsz: 6, _prec: 1 };
  const R = rig([dim, { ...structuredClone(solidHatch) }]);
  R.sel(R.ids[0]).go('ADDSELECTED', [0, 20], [30, 20], [30, 25]);
  assert.deepEqual([R.last().type, R.last()._dimTxt, R.last()._dimAsz, R.last()._prec, R.last().styleName], ['DIMENSION', 7, 6, 1, 'BUYUK']);
  R.ed.cancel(true); assert.notEqual(R.ed.dimProps().styleName, 'BUYUK'); assert.notEqual(R.ed.dimProps()._dimAsz, 6); assert.equal(R.ed.dimProps()._prec, 0); // _dimTxt: stil yoksa ilk ölçünün yüksekliği sürer
  SYSVARS.set('HPNAME', 'ANSI31'); R.sel(R.ids[1]).go('ADDSELECTED'); assert.equal(SYSVARS.get('HPNAME'), 'SOLID'); assert.equal(R.ed.tool.name, 'hatch'); R.ed.cancel(true);
  R.sel().go('ADDSELECTED'); assert.equal(R.ed.tool.name, 'addselected'); R.ed.cancel(true);
  assert.equal(commandFor({ type: 'DIMENSION', dimensionType: 1 }), 'DIMALIGNED'); assert.equal(commandFor({ type: 'DIMENSION', _kind: 'ang' }), 'DIMANGULAR');
  assert.equal(generalProps({ type: 'LINE', layer: 'A', uid: 'q', handle: 'F' }).uid, undefined);
});

test('FILL / QTEXT: ekran, SVG ve PDF aynı kipi kullanır; nesne değişmez; DXF başlığına yazılır', async () => {
  const wide = poly([[0, 0], [10, 0], [10, 10]], false, { constantWidth: 2 });
  const solid = { type: 'SOLID', ...B, corner1: { x: 0, y: 0 }, corner2: { x: 4, y: 0 }, corner3: { x: 0, y: 4 }, corner4: { x: 4, y: 4 } };
  const R = rig([wide, solid, structuredClone(solidHatch), text]), snap = JSON.stringify(R.doc.order.map((i) => R.doc.items.get(i).e));
  const show = (i) => { const it = R.doc.items.get(R.ids[i]); return displayPrims(it.prims, displayModes(R.doc), it.e.type); };
  assert.equal(displayModes(R.doc), null); assert.equal(show(0), R.doc.items.get(R.ids[0]).prims);
  R.go('FILL', 'OFF'); assert.equal(gv(R.ed, 'FILLMODE'), 0); assert.equal(R.ed.tool, null);
  assert.ok(show(0).every((p) => !p.width) && show(0).length === 1 && show(0)[0].closed);
  assert.deepEqual(show(1).map((p) => p.t), ['pl']); assert.equal(show(2).length, 0); assert.equal(show(3)[0].t, 'text');
  assert.ok(!/fill-rule/.test(exportSvg(R.doc)));
  R.go('QTEXT', 'ON'); assert.deepEqual(show(3).map((p) => p.t), ['pl']); assert.ok(!/<text/.test(exportSvg(R.doc)));
  const q = show(3)[0].pts; assert.ok(Math.min(q[0], q[2]) >= 9 && Math.max(q[0], q[2]) > 11);
  const dxf = writeDxf2004(R.doc); const s = typeof dxf === 'string' ? dxf : new TextDecoder().decode(dxf);
  assert.match(s, /\$FILLMODE\r?\n\s*70\r?\n\s*0/); assert.match(s, /\$QTEXTMODE\r?\n\s*70\r?\n\s*1/);
  assert.equal((s.match(/\$FILLMODE/g) || []).length, 1);
  assert.equal(JSON.stringify(R.doc.order.map((i) => R.doc.items.get(i).e)), snap);
  const page = async () => { const p = await plotPage(R.doc, { window: [-5, -5, 50, 50], paper: 'A4', landscape: true, scaleN: 1, noFrame: true, title: null }); return JSON.stringify(p, (k, v) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v)); };
  const off = await page(); R.go('FILL', 'ON', 'QTEXT', 'OFF'); assert.equal(displayModes(R.doc), null);
  const on = await page(); assert.ok(!/ f\*| Tj/.test(off), 'kapalıyken dolgu ve yazı yok'); assert.ok(/ f\*/.test(on) && / Tj/.test(on));
  assert.throws(() => sv(R.ed, 'FILLMODE', 2));
  const [o] = widthOutline([0, 0, 10, 0, 10, 10], 2, false); assert.deepEqual(o.map((v) => +v.toFixed(9)), [0, 1, 9, 1, 9, 10, 11, 10, 11, -1, 0, -1]);
  assert.equal(widthOutline([0, 0, 10, 0, 10, 10, 0, 10], 2, true).length, 2);
});

test('FASTSEL: değenler; FSMODE 1 zincirleme', () => {
  const R = rig([line(0, 0, 10, 0), line(10, 0, 10, 10), line(10, 10, 20, 10), line(50, 50, 60, 60)]);
  assert.deepEqual(touching(R.doc, R.ids[0]).sort(), [R.ids[0], R.ids[1]].sort());
  R.sel(R.ids[0]).go('FS'); assert.equal(R.ed.sel.size, 2);
  sv(R.ed, 'FSMODE', 1); R.sel(R.ids[0]).go('FASTSEL'); assert.equal(R.ed.sel.size, 3); sv(R.ed, 'FSMODE', 0);
});

test('NUDGE: 2 piksel ya da yakalama aralığı; kilitli katman kalır; geri alınır', () => {
  const R = rig([line(0, 0, 10, 0), line(0, 0, 10, 0, { layer: 'K' })]); R.doc.addLayer('K', '#fff'); R.doc.layers.get('K').locked = true;
  const x = (i) => R.doc.items.get(R.ids[i]).e.startPoint.x;
  assert.equal(nudge(R.ed, [1, 0]), false); R.sel(...R.ids); assert.equal(nudge(R.ed, [1, 0]), true); near(x(0), 0.2); near(x(1), 0);
  R.doc.undo(); near(x(0), 0);
  R.sel(R.ids[0]); R.ed.snapMode = true; R.ed.snapUnit = [5, 5]; nudge(R.ed, [1, 0]); near(x(0), 5);
});

test('REVCLOUD Düzenle: bölüm değişir, kalan yaylar ve özellikler korunur, tek geri alma', () => {
  const sq = [[0, 0], [40, 0], [40, 40], [0, 40]], v = cloudFromPath(sq, { arc: 12 }), n = v.length;
  const R = rig([{ ...poly(sq), layer: 'REV', vertices: v }]), id = R.ids[0], l = spliceCloud(R.doc.items.get(id).e, [[40, 0], [60, 20], [40, 40]]);
  assert.equal(l.length, 2); assert.ok(l[0].vertices.every((q) => q.bulge > 0));
  R.ed.hitTest = () => id;
  R.go('REVCLOUD', 'M', [40, 0], [60, 20], [40, 40], '', [40, 20], 'N'); assert.equal(R.ed.tool, null);
  const e = R.doc.items.get(id).e, has = (x, y) => e.vertices.some((q) => Math.hypot(q.x - x, q.y - y) < 1e-6);
  assert.equal(e.layer, 'REV'); assert.ok(has(60, 20) && has(0, 0) && has(0, 40)); assert.ok(!e.vertices.some((q) => Math.abs(q.x - 40) < 1e-6 && q.y > 1 && q.y < 39));
  assert.ok(Math.max(...e.vertices.map((q) => q.x)) <= 60 + 1e-6);
  R.doc.undo(); assert.equal(R.doc.items.get(id).e.vertices.length, n);
  assert.deepEqual(spliceCloud(poly(sq), [[0, 0], [1, 1]]), []);
  const o = spliceCloud(poly([[0, 0], [10, 0], [20, 0], [30, 0]], false), [[20, 0], [15, 8], [10, 0]]); assert.equal(o.length, 1); assert.deepEqual([o[0].vertices[0].x, o[0].vertices.at(-1).x], [0, 30]);
});

test('kısa adlar ve LISP uyumluluk değişkenleri', () => {
  const R = rig(); R.go('RECTANGLE', [0, 0], [5, 5]); assert.equal(R.last().type, 'LWPOLYLINE');
  for (const n of VALUE_ONLY) assert.ok(SYSVARS.has(n), n);
  sv(R.ed, 'PLINETYPE', 0); assert.equal(gv(R.ed, 'PLINETYPE'), 0); assert.throws(() => sv(R.ed, 'PLINETYPE', 9));
});
