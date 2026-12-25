// Komut denetimi, ikinci inceleme: dönük yazı çerçevesi, paftada süre değişkenleri, ADDSELECTED tablo / yazı stili, FASTSEL yazıdan,
// kilitli ve gizli nesne koruması, ters normalli bulut, FLATTEN sonsuz doğru. Belge: docs/features/komut-denetimi.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { gv } from '../src/cmdvars.js';
import { textWidth } from '../src/geometry.js';
import { textBox, textFrame } from '../src/commands/express.js';
import { timeOf, julian } from '../src/ext/cmdparity.js';
import { flattenEntity } from '../src/ext/cmdparity2.js';
import { touching } from '../src/ext/cmdparity4.js';
import '../src/ext/cmdparity3.js';
import '../src/ext/textedit.js';
import '../src/ext/editcmds.js';
import { buildTable } from '../src/ext/table.js';
import { setHost } from '../src/ext-api.js';

const B = { layer: '0', colorIndex: 256 };
const line = (a, b, c, d, o = {}) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 }, ...o });
const text = (s, x, y, o = {}) => ({ type: 'TEXT', ...B, text: s, startPoint: { x, y }, textHeight: 2.5, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'STANDARD', ...o });
const mtext = (o = {}) => ({ type: 'MTEXT', ...B, insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5, rectWidth: 0, attachmentPoint: 1, text: 'ABCDEFGHIJ', rotation: 0, styleName: 'Standard', lineSpacing: 1, ...o });
const poly = (pts, o = {}) => ({ type: 'LWPOLYLINE', ...B, flag: 1, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...o });
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);
function rig(ents = []) {
  const doc = new CadDocument(), ids = ents.length ? doc.addEntities('x', ents) : [], msgs = [];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {} };
  const ed = new Editor({ renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt() {}, onTool() {} });
  const R = { ed, doc, ids, msgs, go(...q) { for (const s of q) { if (typeof s === 'string') ed.input(s); else ed.tool?.onPoint(s); } return R; }, sel(...l) { ed.sel.clear(); for (const i of l) ed.sel.add(i); return R; }, all: () => doc.order.map((id) => doc.items.get(id).e) };
  return R;
}

test('TCIRCLE: çerçeve boyu yazının açısından bağımsızdır (45° dahil) ve yazıyı sarar', () => {
  const w = textWidth('ABCDEFGHIJ', 2.5);
  for (const deg of [0, 30, 43, 45, 47, 90, 200]) {
    const a = (deg * Math.PI) / 180, R = rig([text('ABCDEFGHIJ', 3, 4, { rotation: a })]), b = textBox(R.doc.items.get(R.ids[0]));
    near(b.w, w); near(b.h, 2.5 * 1.3); near(Math.cos(b.a - a), 1);
    // merkez: başlangıç noktasından yazı boyunca w/2, dik doğrultuda (1 − 0,3)·h/2
    near(b.c[0], 3 + (w / 2) * Math.cos(a) - 0.875 * Math.sin(a)); near(b.c[1], 4 + (w / 2) * Math.sin(a) + 0.875 * Math.cos(a));
  }
});

test('TCIRCLE: MTEXT yön vektörü ve çok satır', () => {
  const s = Math.SQRT1_2, it = (o) => { const R = rig([mtext(o)]); return textBox(R.doc.items.get(R.ids[0])); };
  const flat = it({ text: 'ABCDEFGHIJ\\PKL' }), b = it({ text: 'ABCDEFGHIJ\\PKL', direction: { x: s, y: s, z: 0 } });
  near(b.a, Math.PI / 4); near(b.w, flat.w); near(b.h, flat.h); assert.ok(b.h > 5);
  near(b.c[0], (flat.c[0] - flat.c[1]) * s); near(b.c[1], (flat.c[0] + flat.c[1]) * s);
  const v = textFrame(b, 'rectangles', 0, B).vertices; near(Math.hypot(v[1].x - v[0].x, v[1].y - v[0].y), flat.w);
});

test('TDCREATE, TDUPDATE, TDUSRTIMER paftada da çizimin değeridir', () => {
  const R = rig([line(0, 0, 1, 1)]), q = timeOf(R.doc), pd = R.doc.paperDoc({ name: 'P', entities: [] });
  q.created = 1e12; q.updated = 1.1e12; q.on = false; q.tAcc = 43200000; q.acc = 864e5;
  R.ed.app.doc = pd; assert.equal(R.ed.doc, pd);
  assert.equal(gv(R.ed, 'TDCREATE'), julian(1e12)); assert.equal(gv(R.ed, 'TDUPDATE'), julian(1.1e12)); assert.equal(gv(R.ed, 'TDUSRTIMER'), 0.5); assert.ok(gv(R.ed, 'TDINDWG') >= 1);
});

test('ADDSELECTED: tablo penceresine kaynağın özellikleri verilir; sonraki nesneye sızmaz', () => {
  const R = rig([{ type: 'ACAD_TABLE', ...B, layer: 'TABLOLAR', colorIndex: 1 }]); let got = null;
  R.ed.app.tableDialog = (p) => { got = p; };
  R.sel(R.ids[0]).go('ADDSELECTED');
  assert.deepEqual([got?.layer, got?.colorIndex], ['TABLOLAR', 1]); assert.equal(R.ed.newEntityProps().layer, '0');
  // pencere (DOM) özellikleri yerleştirme aracına taşır; araç onları kullanır, kendisi verilmezse geçerli özellikleri
  const src = fs.readFileSync(new URL('../src/ext/table.js', import.meta.url), 'utf8');
  assert.match(src, /function tableDialog\(props = null\)/); assert.match(src, /app\.pendingTable = \{.*\bprops \};/);
  const T = () => ({ T: buildTable(R.doc, { style: 'Standard', rows: 1, cols: 2, h: 2.5 }), edit: false });
  setHost({ app: R.ed.app, editor: R.ed });
  R.ed.app.pendingTable = { ...T(), props: got }; R.ed.run('tableplace'); R.ed.tool.onPoint([5, 5]);
  R.ed.app.pendingTable = T(); R.ed.run('tableplace'); R.ed.tool.onPoint([50, 5]);
  assert.deepEqual(R.all('INSERT').slice(-2).map((e) => [e.layer, e.colorIndex]), [['TABLOLAR', 1], ['0', 256]]);
});

test('ADDSELECTED: adında i geçen yazı stili TEXT ve MTEXT için bulunur; DTEXT Stil seçeneği de', () => {
  const R = rig([text('A', 0, 0, { styleName: 'Title' }), mtext({ styleName: 'Title' })]);
  R.doc.textStyles.set('TITLE', { name: 'Title', fixedHeight: 7 });
  R.sel(R.ids[0]).go('ADDSELECTED'); assert.equal(R.ed.tool.name, 'dtext'); assert.match(R.ed.tool.prompt, /Başlangıç noktası/); assert.ok(!R.msgs.some(([, e]) => e)); R.ed.cancel(true);
  R.sel(R.ids[1]).go('ADDSELECTED'); assert.equal(R.ed.tool.name, 'mtextnew'); assert.equal(R.ed.tool.styleName, 'Title'); R.ed.cancel(true);
  R.go('DTEXT', 'S', 'title'); assert.match(R.ed.tool.prompt, /Başlangıç noktası/); R.ed.cancel(true);
  R.go('MTEXT'); assert.equal(R.ed.tool.styleName, 'Standard'); R.ed.cancel(true);
});

test('FASTSEL: yazıdan başlar ve zincir yazı üzerinden sürer', () => {
  const R = rig([line(1, -5, 1, 5), text('ABCDEFG', 0, 0), line(8, -5, 8, 5), line(50, 0, 60, 0)]), [a, b, c] = R.ids;
  assert.deepEqual(touching(R.doc, b).sort(), [a, b, c].sort()); assert.deepEqual(touching(R.doc, a).sort(), [a, b].sort()); assert.deepEqual(touching(R.doc, a, true).sort(), [a, b, c].sort());
});

test('kilitli katmandaki ön seçim TCOUNT, MOCORO, FLATTEN ve SPLINEDIT ile değişmez', () => {
  const spline = { type: 'SPLINE', ...B, layer: 'K', degree: 3, flag: 8, controlPoints: [[0, 0], [1, 3], [4, 3], [6, 0]].map(([x, y]) => ({ x, y, z: 0 })), knots: [0, 0, 0, 0, 1, 1, 1, 1], weights: [], fitPoints: [] };
  for (const q of [['TCOUNT', 'X', '1,1', 'O'], ['MOCORO', '0,0', 'M', '5,5', 'X'], ['FLATTEN'], ['SPLINEDIT', 'E', 'M', '9,9', 'X']]) {
    const R = rig([text('A', 0, 0, { layer: 'K' }), line(0, 0, 9, 0, { layer: 'K', startPoint: { x: 0, y: 0, z: 4 } }), spline]); R.doc.layers.get('K').locked = true;
    const was = JSON.stringify(R.all()); R.sel(...(q[0] === 'SPLINEDIT' ? [R.ids[2]] : R.ids)).go(q[0]); assert.equal(R.ed.sel.size, 0, q[0]);
    if (R.ed.tool) R.go(...q.slice(1)); R.ed.cancel(true); assert.equal(JSON.stringify(R.all()), was, q[0]);
  }
});

test('ERASE Tümü: HIDEOBJECTS ile gizlenen nesneyi silmez', () => {
  const R = rig([line(0, 0, 1, 1), line(3, 3, 4, 4)]); R.sel(R.ids[1]).go('HIDEOBJECTS'); R.go('ERASE', 'ALL', '');
  assert.deepEqual(R.doc.order, [R.ids[1]]);
});

test('REVCLOUD Düzenle: ters normalli (aynalı) polyline düz olanla aynı sonucu verir', () => {
  const run = (e) => { const R = rig([e]); R.go('REVCLOUD', 'A', '2', 'M', [20, 0], [25, -5], [30, 0], '', [25, 0], 'N'); assert.equal(R.doc.undoStack.length, 2); return R.doc.items.get(R.ids[0]).bbox; };
  const a = run(poly([[20, 0], [30, 0], [30, 10], [20, 10]])), b = run(poly([[-20, 0], [-30, 0], [-30, 10], [-20, 10]], { extrusionDirection: { x: 0, y: 0, z: -1 } }));
  a.forEach((v, i) => near(b[i], v)); assert.ok(a[1] < -4);
});

test('FLATTEN: XLINE / RAY yönü düzleme iner ve birim kalır; düşey doğru atlanır', () => {
  const x = (d) => flattenEntity({ type: 'XLINE', firstPoint: { x: 0, y: 0, z: 0 }, unitDirection: d });
  assert.deepEqual(x({ x: 0.6, y: 0, z: 0.8 }).unitDirection, { x: 1, y: 0, z: 0 }); assert.equal(x({ x: 0, y: 0, z: 1 }), undefined); assert.equal(x({ x: 1, y: 0, z: 0 }), null);
});

test('birleşim: geçerli yazı stili (TEXTSTYLE) MTEXT aracına geçer; ADDSELECTED Standard kaynağı da izler', () => {
  const R = rig([text('A', 0, 0, { styleName: 'Standard' }), mtext({ styleName: 'Standard' })]);
  R.doc.textStyles.set('TITLE', { name: 'Title' }); R.doc.header = { ...R.doc.header, TEXTSTYLE: 'Title' };
  R.go('MTEXT'); assert.equal(R.ed.tool.styleName, 'Title'); R.ed.cancel(true);
  R.sel(R.ids[1]).go('ADDSELECTED'); assert.equal(R.ed.tool.styleName, 'Standard'); R.ed.cancel(true);
  R.sel(R.ids[0]).go('ADDSELECTED'); assert.equal(R.ed.tool.name, 'dtext'); assert.match(R.ed.tool.prompt, /Başlangıç noktası/); assert.ok(!R.msgs.some(([, e]) => e)); R.ed.cancel(true);
});
