// Kırpılan / koparılan nesne aynı nesnedir: tutamaç, çizim sırası, grup ve ilişkili ölçü sürer (src/replaced.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, snap, check } from './senaryo/surucu.mjs';
import { createGroup, liveIds } from '../src/groups.js';
import { hatchEdit } from '../src/ext/hatch2.js';
import { dropAt } from '../src/ext/clipboard.js';
import { setHost } from '../src/ext-api.js';
import { ENT } from './senaryo/nesneler.mjs';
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

test('KOPAR ve KIRP: iki parça da grupta, büyük koordinatta ölçü doğru parçaya bağlı', () => {
  for (const cmd of ['BREAK', 'TRIM']) {
    const { doc, ed } = rig({ view: [1e7, 1e7] });
    const x = 1e7, y = 1e7;
    const [a, b, c] = doc.addEntities('ekle', [line(x, y, x + 20, y), line(x + 8, y - 5, x + 8, y + 5), line(x + 12, y - 5, x + 12, y + 5)]);
    const g = createGroup(doc, { name: 'G', ids: [a, b] });
    const dim = dimOf(x, x + 20);
    for (const key of ['definitionPoint', 'subDefinitionPoint1', 'subDefinitionPoint2', 'textPoint']) dim[key].y += y;
    const [d] = doc.addEntities('ölçü', [dim]);
    const before = snap(doc);
    ed.input(cmd);
    if (cmd === 'BREAK') { ed.tool.onPoint([x + 9, y]); ed.tool.onPoint([x + 11, y]); }
    else { ed.tool.onPoint([x + 10, y]); ed.input(''); }
    const pieces = doc.order.filter((id) => ![b, c, d].includes(id));
    assert.equal(pieces.length, 2, cmd);
    assert.deepEqual(new Set(liveIds(doc, g)), new Set([b, ...pieces]), cmd);
    const D = doc.items.get(d).e;
    assert.equal(D.subDefinitionPoint2.x, x + 20, cmd);
    assert.equal(D._dassoc.r[1].u, doc.items.get(pieces[1]).e.uid, cmd);
    const after = snap(doc);
    ed.input('U'); assert.equal(snap(doc), before);
    ed.input('REDO'); assert.equal(snap(doc), after);
  }
});

test('UNDO Control None: SİL sonrası OOPS çalışır, yeni çizime eski nesne gelmez', () => {
  const { doc, ed } = rig();
  const [a] = doc.addEntities('ekle', [line(0, 0, 10, 0)]);
  const s0 = snap(doc);
  ed.input('UNDO'); ed.input('C'); ed.input('N');
  try {
    ed.sel.add(a); ed.input('ERASE');
    assert.equal(doc.undoStack.length, 0);
    ed.input('OOPS'); assert.equal(snap(doc), s0);
    ed.sel.add(a); ed.input('ERASE');
    doc.loadNative(structuredClone(doc.toNative()), 'yeni');
    const loaded = snap(doc);
    ed.input('OOPS'); assert.equal(snap(doc), loaded);
  } finally {
    ed.input('UNDO'); ed.input('C'); ed.input('A');
  }
});

test('TARAMA DÜZENLE: kilitli ve donuk katmanlar ile istem açıkken kilitlenen tarama korunur', async () => {
  const { doc, ed } = rig();
  doc.addLayer('K', '#ff0000', { locked: true });
  doc.addLayer('D', '#00ff00', { frozen: true });
  const ids = doc.addEntities('ekle', ['K', 'D', '0'].map((layer, i) => ({ ...ENT.hatch(i * 30, 0), layer })));
  const before = snap(doc);
  let opened = 0;
  setHost({ app: ed.app, doc, modelDoc: doc, editor: ed, openDlg: async () => {
    opened++;
    doc.layers.get('0').locked = true;
    return { kind: 'solid', patternName: 'SOLID', assoc: false, style: 0 };
  } });
  await hatchEdit(ed, ids.slice(0, 2));
  assert.equal(opened, 0);
  await hatchEdit(ed, ids);
  assert.equal(opened, 1);
  doc.layers.get('0').locked = false;
  assert.equal(snap(doc), before);
  assert.equal(doc.undoStack.length, 1);
});

test('Ön seçimden sonra kilitlenen veya dondurulan nesneler kesilmez, taşınmaz, düzenlenmez', () => {
  for (const cmd of ['CUTCLIP', 'MOVE', 'ERASE', 'ARRAYRECT', 'SPLINEDIT', 'sürükle']) {
    const { doc, ed } = rig();
    doc.addLayer('K', '#ff0000');
    doc.addLayer('D', '#00ff00');
    const ids = doc.addEntities('ekle', ['K', 'D', '0'].map((layer, i) => ({ ...ENT.splineFit(i * 30, 0), layer })));
    for (const id of cmd === 'SPLINEDIT' ? [ids[0]] : ids) ed.sel.add(id);
    doc.layers.get('K').locked = true;
    doc.layers.get('D').frozen = true;
    const before = snap(doc);
    if (cmd === 'sürükle') dropAt(ed, ids, [0, 0], [5, 0], 'move');
    else {
      ed.input(cmd);
      if (cmd === 'MOVE') { ed.input('0,0'); ed.input('5,0'); }
      if (cmd === 'ARRAYRECT') ed.input('');
      if (cmd === 'SPLINEDIT') { ed.input('Reverse'); ed.input(''); }
    }
    for (const [id, e] of JSON.parse(before).order.slice(0, 2)) assert.equal(JSON.stringify(doc.items.get(id)?.e), JSON.stringify(e), cmd);
    if (cmd === 'SPLINEDIT') assert.equal(snap(doc), before);
    else {
      const after = snap(doc);
      assert.notEqual(after, before, cmd);
      ed.input('U'); assert.equal(snap(doc), before, cmd);
      ed.input('REDO'); assert.equal(snap(doc), after, cmd);
    }
  }
});

test('OOPS: arada silinen tarama sınırına geçersiz başvuru bırakmaz', () => {
  const { doc, ed } = rig();
  const [a] = doc.addEntities('sınır', [ENT.plineClosed(0, 0)]);
  const h = ENT.hatch(0, 0);
  h._hassoc = { v: 1, o: [doc.items.get(a).e.uid] };
  h.associativity = 1;
  const [b] = doc.addEntities('tarama', [h]);
  ed.sel.add(b); ed.input('ERASE');
  doc.deleteIds('sınırı sil', [a]);
  const before = snap(doc);
  ed.input('OOPS');
  assert.equal(check(doc), null);
  assert.equal(doc.items.get(b).e.associativity, 0);
  assert.deepEqual(doc.items.get(b).e.boundaryPaths, h.boundaryPaths);
  const after = snap(doc);
  ed.input('U'); assert.equal(snap(doc), before);
  ed.input('REDO'); assert.equal(snap(doc), after);
});

test('Büyük koordinatta ölçü kopyası kendi çizgisini izler, yakındaki çizgiye bağlanmaz', () => {
  const { doc, ed } = rig({ view: [1e7, 1e7] });
  const x = 1e7, y = 1e7;
  const dim = dimOf(x, x + 20);
  for (const key of ['definitionPoint', 'subDefinitionPoint1', 'subDefinitionPoint2', 'textPoint']) dim[key].y += y;
  const [a, d] = doc.addEntities('ekle', [line(x, y, x + 20, y), dim]);
  const before = snap(doc);
  ed.sel.add(a); ed.sel.add(d);
  ed.input('COPY'); ed.input('0,0'); ed.input('0,1'); ed.input('');
  const [b, e] = doc.order.slice(2);
  assert.equal(doc.items.get(e).e._dassoc.r[0].u, doc.items.get(b).e.uid);
  const after = snap(doc);
  ed.sel.add(a); ed.input('MOVE'); ed.input('0,0'); ed.input('0,5');
  assert.equal(doc.items.get(e).e.subDefinitionPoint1.y, y + 1);
  ed.input('U'); assert.equal(snap(doc), after);
  ed.input('U'); assert.equal(snap(doc), before);
  ed.input('REDO'); assert.equal(snap(doc), after);
});

test('SİL → U: kısıtların sırası da birebir geri gelir', () => {
  const { doc, ed } = rig();
  const ids = doc.addEntities('ekle', [0, 5, 10].map((y) => line(0, y, 50, y)));
  for (const id of ids) doc.addConstraint({ type: 'HOR', a: { id } });
  const before = snap(doc);
  ed.sel.add(ids[1]); ed.input('ERASE');
  assert.equal(doc.constraints.length, 2);
  const after = snap(doc);
  ed.input('U'); assert.equal(snap(doc), before);
  ed.input('REDO'); assert.equal(snap(doc), after);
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
