// Ü1.10 + Ü3.2 birleşimi: BİRLEŞTİR ve PEDIT'in nesne istemi seçim motorunu kullanır (W/C/ALL/P, araç seçeneği önce)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';

const B = { layer: '0', colorIndex: 256 };
const line = (a, b, c, d) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 } });
const circle = (x, y, r) => ({ type: 'CIRCLE', ...B, center: { x, y, z: 0 }, radius: r });
function rig(ents) {
  const doc = new CadDocument(), ids = doc.addEntities('x', ents), msgs = [], prompts = [];
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  const ed = new Editor({ renderer, doc, message: (m) => msgs.push(m), prompt: (p) => prompts.push(p), onTool() {} });
  return { ed, doc, ids, msgs, prompts, go(...s) { for (const x of s) ed.input(x); return this; }, types: () => doc.order.map((id) => doc.items.get(id).e.type).sort() };
}
const L = () => [line(0, 0, 10, 0), line(10, 0, 10, 5), line(10, 5, 0, 5), circle(50, 50, 2)];

test('JOIN tek kaynak: C ve W ile seçim; uygun olmayan tür atlanır', () => {
  let r = rig(L()); r.ed.sel.add(r.ids[0]);
  r.go('J', 'C', '60,60', '-5,-5', '');
  assert.equal(r.ed.tool, null); assert.deepEqual(r.types(), ['CIRCLE', 'LWPOLYLINE']);
  assert.ok(r.msgs.some((m) => /1 nesne uygun türde değil/.test(m)));
  r = rig(L()); r.ed.sel.add(r.ids[0]);
  r.go('J', 'ALL', 'U', 'W', '9,-1', '11,6', '');
  assert.deepEqual(r.types(), ['CIRCLE', 'LINE', 'LWPOLYLINE'], 'pencerenin yalnız içinde kalan');
});

test('PEDIT Birleştir: ALL ile seçim', () => {
  const r = rig([{ type: 'LWPOLYLINE', ...B, flag: 0, constantWidth: 0, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 10, y: 0, bulge: 0 }] }, line(10, 0, 10, 5)]);
  r.go('PE', '5,0', 'J', 'ALL', '', '');
  assert.equal(r.ed.tool, null); assert.deepEqual(r.types(), ['LWPOLYLINE']);
  assert.equal(r.doc.items.get(r.doc.order[0]).e.vertices.length, 3);
});

test('araç açmayan komut (SİL, PATLAT, LIST) seçimden sonra istemi Komut: durumuna döndürür', () => {
  for (const c of ['ERASE', 'EXPLODE', 'LIST', 'REVERSE']) {
    const r = rig(L()).go(c, 'ALL', '');
    assert.equal(r.prompts.at(-1), 'Komut:', c); assert.equal(r.ed.pendingCommand, null, c);
  }
});
