// Komut satırı, tutamaç ve çizimler arası pano: her işlemde U / REDO ile belgeyi karşılaştır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, snap, check, ENT, rng } from './senaryo/surucu.mjs';
import { createGroup, liveIds } from '../src/groups.js';
import { hatchEdit } from '../src/ext/hatch2.js';
import { setHost } from '../src/ext-api.js';

function exact({ doc, ed }, before) {
  const after = snap(doc);
  assert.notEqual(after, before);
  assert.equal(check(doc), null);
  ed.input('U'); assert.equal(snap(doc), before);
  ed.input('REDO'); assert.equal(snap(doc), after);
}

test('DİZİ: döndürülmüş KKS, aynalı ve eşit olmayan ölçekli bloklar, grup ve U', () => {
  for (const cmd of ['ARRAYRECT', 'ARRAYPOLAR', 'ARRAYPATH']) {
    const R = rig({ view: [1e6, 1e7] }), { doc, ed } = R;
    ed.setUcs({ o: [1e6, 1e7], a: 0.6 });
    const ids = doc.addEntities('ekle', [ENT.insertMir(1e6, 1e7), ENT.insertNon(1e6 + 40, 1e7)]);
    createGroup(doc, { name: 'G', ids });
    const path = ENT.line(1e6, 1e7 + 60);
    path.endPoint.x += 150;
    doc.addEntities('yol', [path]);
    const before = snap(doc);
    for (const id of ids) ed.sel.add(id);
    ed.input(cmd);
    if (cmd === 'ARRAYRECT') { ed.input('Associative'); ed.input('No'); }
    if (cmd === 'ARRAYPOLAR') ed.input('0,0');
    if (cmd === 'ARRAYPATH') ed.tool.onPoint([1e6, 1e7 + 60]);
    ed.input('');
    assert.ok(doc.items.size > 3, cmd);
    assert.equal(doc.groups.size, (doc.items.size - 1) / 2, cmd);
    for (const g of doc.groups.values()) assert.equal(liveIds(doc, g).length, 2);
    exact(R, before);
  }
});

test('TARAMA DÜZENLE ve ÖZELLİK EŞLE: hedefin sınırı korunur, kilitli hedef atlanır', async () => {
  const R = rig(), { doc, ed } = R;
  doc.addLayer('K', '#ff0000', { locked: true });
  const [a, b, c] = doc.addEntities('ekle', [ENT.hatch(0, 0), ENT.hatch(40, 0), { ...ENT.hatch(80, 0), layer: 'K' }]);
  const before = snap(doc);
  setHost({ app: ed.app, doc, modelDoc: doc, editor: ed, openDlg: async () => ({
    kind: 'pattern', patternName: 'ANSI31', scale: 2, angle: 0.3, assoc: false, style: 0,
  }) });
  await hatchEdit(ed, [a, c]);
  assert.equal(doc.items.get(a).e.patternName, 'ANSI31');
  assert.equal(doc.items.get(c).e.patternName, 'SOLID');
  exact(R, before);
  const edited = snap(doc), paths = structuredClone(doc.items.get(b).e.boundaryPaths);
  ed.sel.add(a); ed.input('MATCHPROP'); ed.tool.onPoint([30, -5]); ed.tool.onPoint([100, 20]); ed.input('');
  assert.equal(doc.items.get(b).e.patternName, 'ANSI31');
  assert.equal(doc.items.get(c).e.patternName, 'SOLID');
  assert.deepEqual(doc.items.get(b).e.boundaryPaths, paths);
  exact(R, edited);
});

test('TARAMA DÜZENLE: ayrı taramalar grubun ve çizim sırasının içinde kalır', async () => {
  const R = rig(), { doc, ed } = R;
  const h = ENT.hatch(0, 0);
  h.boundaryPaths.push(ENT.hatch(40, 0).boundaryPaths[0]);
  const [a, b] = doc.addEntities('ekle', [h, ENT.line(0, 20)]);
  const g = createGroup(doc, { name: 'G', ids: [a, b] });
  const uid = doc.items.get(a).e.uid;
  const before = snap(doc);
  setHost({ app: ed.app, doc, modelDoc: doc, editor: ed, openDlg: async () => ({
    kind: 'solid', patternName: 'SOLID', assoc: false, style: 0, separate: true,
  }) });
  await hatchEdit(ed, [a]);
  assert.equal(doc.items.size, 3);
  assert.equal(doc.items.get(doc.order[0]).e.uid, uid);
  assert.deepEqual(new Set(liveIds(doc, g)), new Set(doc.order));
  exact(R, before);
});

test('Çizimler arası pano: grup ve tarama bağı yeni kimliklere geçer, kaynak korunur', async () => {
  const A = rig(), { doc, ed } = A;
  const [a] = doc.addEntities('sınır', [ENT.plineClosed(1e6, 1e7)]);
  const h = ENT.hatch(1e6, 1e7);
  h.boundaryPaths[0].vertices = structuredClone(doc.items.get(a).e.vertices);
  h._hassoc = { v: 1, o: [doc.items.get(a).e.uid] };
  h.associativity = 1;
  const [b, c] = doc.addEntities('ekle', [h, ENT.insertMir(1e6 + 100, 1e7)]);
  createGroup(doc, { name: 'G', ids: [a, b, c] });
  const source = snap(doc);
  for (const id of [a, b, c]) ed.sel.add(id);
  ed.input('COPYCLIP');
  const B = rig(), before = snap(B.doc);
  B.ed.input('PASTEORIG');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const [p, q, r] = B.doc.order.map((id) => B.doc.items.get(id).e);
  assert.notEqual(p.uid, doc.items.get(a).e.uid);
  assert.deepEqual(q._hassoc.o, [p.uid]);
  assert.equal(r.xScale, -1);
  assert.deepEqual(B.doc.groups.get('*A1').ids, B.doc.order);
  exact(B, before);
  assert.equal(snap(doc), source);
});

test('Tutamaç: büyük koordinatlarda ortak uçlar birlikte esner, kilitli katman korunur', () => {
  const r = rng(2718);
  for (let i = 0; i < 12; i++) {
    const x = r.int(1e6, 1e7), y = r.int(-1e7, -1e6);
    const R = rig({ view: [x, y] }), { doc, ed, renderer } = R;
    renderer.canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });
    ed.osnap = false;
    doc.addLayer('K', '#ff0000', { locked: true });
    const ids = doc.addEntities('ekle', [ENT.line(x, y), ENT.line(x - 20, y - 7), { ...ENT.line(x, y), layer: 'K' }]);
    for (const id of ids) ed.sel.add(id);
    const before = snap(doc);
    const click = (a, b) => {
      const [clientX, clientY] = renderer.toScreen(a, b);
      const e = { clientX, clientY, button: 0, pointerId: 1, pointerType: 'mouse', preventDefault() {} };
      ed.onMove(e); ed.onDown(e); ed.onUp(e);
    };
    click(x, y);
    assert.equal(ed.tool?.name, 'gripmode');
    const dx = r.int(2, 10), dy = r.int(2, 10);
    click(x + dx, y + dy);
    assert.equal(doc.items.get(ids[0]).e.startPoint.x, x + dx);
    assert.deepEqual(doc.items.get(ids[1]).e.endPoint, { x: x + dx, y: y + dy, z: 0 });
    assert.equal(doc.items.get(ids[2]).e.startPoint.x, x);
    exact(R, before);
  }
});
