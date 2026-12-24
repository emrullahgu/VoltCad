// Kırpılan / koparılan nesne aynı nesnedir: tutamaç, çizim sırası, grup ve ilişkili ölçü sürer (src/replaced.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, snap, check } from './senaryo/surucu.mjs';
import { createGroup } from '../src/groups.js';
import { newId } from '../src/editor.js';

const line = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
const dimOf = (x0, x1) => ({ type: 'DIMENSION', layer: '0', _native: true, dimensionType: 1, definitionPoint: { x: x1, y: 5, z: 0 }, subDefinitionPoint1: { x: x0, y: 0, z: 0 }, subDefinitionPoint2: { x: x1, y: 0, z: 0 }, textPoint: { x: (x0 + x1) / 2, y: 5, z: 0 }, text: '', _dimTxt: 2.5 });
function setup() {
  const R = rig(), { doc } = R, add = (e) => { const id = newId(); doc.commit('ekle', [{ id, before: null, after: e }]); return id; };
  const a = add(line(0, 0, 100, 0)), top = add(line(40, -10, 40, 10));
  const g = createGroup(doc, { name: 'G', ids: [a, top] }), d = add(dimOf(0, 100));
  return { ...R, a, top, d, g, h: doc.items.get(a).e.handle, s0: snap(doc), add };
}
function split(S, x0, x1, keepFirst = true) {
  const { doc, a } = S, e = doc.items.get(a).e, ids = [];
  const part = (p, q) => { const n = structuredClone(e); delete n.handle; n.startPoint.x = p; n.endPoint.x = q; const id = newId(); ids.push(id); return { id, before: null, after: n }; };
  doc.commit('böl', [{ id: a, before: structuredClone(e), after: null }, ...(keepFirst ? [part(0, x0)] : []), part(x1, 100)]);
  return ids;
}

test('kopar: ilk parça asıl nesnenin tutamacını, sırasını ve grubunu alır; ölçü olduğu yerde iki parçaya bağlı kalır; geri al tam', () => {
  const S = setup(), { doc, g, d, h, s0, top } = S, [p, q] = split(S, 30, 50);
  assert.equal(doc.items.get(p).e.handle, h);
  assert.notEqual(doc.items.get(q).e.handle, h);
  assert.ok(doc.order.indexOf(p) < doc.order.indexOf(top));
  assert.ok(g.ids.includes(p));
  const D = doc.items.get(d).e;
  assert.equal(D.subDefinitionPoint2.x, 100);
  assert.deepEqual(D._dassoc.r.map((r) => [r.u, !!r.k]), [[doc.items.get(p).e.uid, false], [doc.items.get(q).e.uid, false]]);
  assert.equal(check(doc), null);
  const s1 = snap(doc);
  doc.undo(); assert.equal(snap(doc), s0);
  doc.redo(); assert.equal(snap(doc), s1);
});

test('kırp: tek parça kalırsa ölçü yeni ucu izler', () => {
  const S = setup(), { doc, d } = S;
  split(S, 0, 60, false);
  const D = doc.items.get(d).e;
  assert.deepEqual([D.subDefinitionPoint1.x, D.subDefinitionPoint2.x], [60, 100]);
  assert.ok(D._dassoc.r.every((r) => !r.k));
});

test('grup kopyası: KOPYALA ve pano, bütün üyeleri kopyalanan grubun kopyasını adsız grup yapar; geri al / yinele tam', async () => {
  const S = setup(), { doc, ed, a, top, s0 } = S, names = (D) => [...D.groups.values()].map((g) => [g.name, g.ids.filter((i) => D.items.has(i)).length]);
  const sel = (...ids) => { ed.sel.clear(); for (const i of ids) ed.sel.add(i); };
  sel(a, top); ed.input('COPY'); ed.tool.onPoint([0, 0]); ed.tool.onPoint([0, 50]); ed.tool.onPoint([0, 90]); ed.input('');
  assert.deepEqual(names(doc), [['G', 2], ['*A1', 2], ['*A2', 2]]);
  const s1 = snap(doc); while (snap(doc) !== s0 && doc.undoStack.length) doc.undo();
  assert.equal(snap(doc), s0); while (doc.redoStack.length) doc.redo(); assert.equal(snap(doc), s1);
  sel(a); ed.input('COPY'); ed.tool.onPoint([0, 0]); ed.tool.onPoint([0, 50]); ed.input(''); assert.equal(doc.groups.size, 3, 'tek üye: grup oluşmaz');
  sel(a, top); ed.input('COPYCLIP');
  const B = rig(), b0 = snap(B.doc); B.ed.input('PASTEORIG'); await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(names(B.doc), [['*A1', 2]]); assert.equal(check(B.doc), null);
  B.doc.undo(); assert.equal(snap(B.doc), b0);
});
