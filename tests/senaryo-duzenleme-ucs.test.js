// Döndürülmüş KKS'de yazılan girdiyle düzenleme, dünya KKS'sindeki sonucun dönmüş hâlidir; ÖTELE seçenekleri; UNDO seçenekleri.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, check, snap, feed } from './senaryo/surucu.mjs';
import { ENT, segments, shapeDiff } from './senaryo/nesneler.mjs';
import { transformEntity } from '../src/document.js';

console.warn = () => {};
const A = 0.5236, O = [1000, 2000], M = [Math.cos(A), Math.sin(A), -Math.sin(A), Math.cos(A), ...O];
const ap = (x, y) => [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]];
const CASES = {
  'TAŞI yazılı': ['MOVE', '2,3', '12,3'], 'TAŞI @': ['MOVE', '0,0', '@10<45'], 'TAŞI yer değiştirme': ['MOVE', '5,7', ''], KOPYALA: ['COPY', '0,0', '10,0', '20,5', ''],
  'DÖNDÜR': ['ROTATE', '0,0', '30'], 'DÖNDÜR Referans': ['ROTATE', '0,0', 'Reference', '0,0', '10,0', '90'], 'DÖNDÜR Kopya': ['ROTATE', '0,0', 'Copy', '45'],
  'ÖLÇEKLE': ['SCALE', '0,0', '2'], 'ÖLÇEKLE Referans': ['SCALE', '0,0', 'Reference', '5', '8'], AYNALA: ['MIRROR', '0,0', '10,0', ''], 'AYNALA sil': ['MIRROR', '20,0', '20,5', 'Yes'],
  HİZALA: ['ALIGN', '0,0', '5,5', '10,0', '5,15', '', 'Yes'],
};

test('döndürülmüş KKS: yazılan nokta, açı ve yer değiştirme KKS eksenlerine göredir', () => {
  const bad = [];
  for (const [nm, [cmd, ...inp]] of Object.entries(CASES)) for (const T of ['line', 'arc', 'plineArc', 'ellipse', 'splineFit', 'text', 'mtext', 'insert', 'hatch']) {
    const run = (ucs) => {
      const { doc, ed } = rig({ view: ucs ? O : [0, 0] }), e = ENT[T](3, 2);
      if (ucs) { transformEntity(e, M); ed.setUcs({ o: O, a: A }); }
      ed.sel.add(doc.addEntities('x', [e])[0]); ed.input(cmd);
      for (const v of inp) if (ed.tool) ed.input(v);
      for (let k = 0; ed.tool && k < 6; k++) ed.input('');
      assert.equal(check(doc), null); assert.ok(doc.undoStack.length > 1, `${nm} ${T}: komut iş yapmadı`);
      return doc.order.flatMap((i) => segments(doc.items.get(i).prims));
    };
    const W = run(false).map((q) => [...ap(q[0], q[1]), ...ap(q[2], q[3]), ...q.slice(4)]), d = shapeDiff(W, run(true));
    if (d > 0.05) bad.push(`${nm} ${T}: ${d}`);
  }
  assert.deepEqual(bad, []);
});

test('ÖTELE: Noktadan geçen, Sil, Katman, Çoklu', async () => {
  const run = async (...k) => {
    const R = rig(), { doc, ed } = R; doc.addLayer('L2', '#ff0000', {});
    doc.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } }]); ed.currentLayer = 'L2'; ed.input('OFFSET');
    for (const v of k) await feed(R, v);
    return doc.order.map((i) => doc.items.get(i).e).map((e) => `${e.layer}:${+e.startPoint.y.toFixed(6)}`).join(' ');
  };
  assert.equal(await run('Through', [5, 0], [5, 3]), '0:0 0:3');
  assert.equal(await run('Erase', 'Yes', '2', [5, 0], [5, 3]), '0:2');
  assert.equal(await run('Erase', 'No', 'Layer', 'Current', '2', [5, 0], [5, 3]), '0:0 L2:2');
  assert.equal(await run('Erase', 'No', 'Layer', 'Source', '2', [5, 0], 'Multiple', [5, 3], [5, 3], [5, 9]), '0:0 0:2 0:4 0:6');
});

test('UNDO: İşaret / Geri, Başla / Bitir, sayı, Denetim; YİNELE', () => {
  const { doc, ed } = rig(), add = () => doc.addEntities('x', [ENT.line(0, doc.items.size)]), undo = (...a) => { ed.input('UNDO'); for (const v of a) ed.input(v); };
  add(); const s0 = snap(doc); undo('M'); add(); add(); const s1 = snap(doc);
  undo('B'); assert.equal(snap(doc), s0); ed.input('REDO'); ed.input('REDO'); assert.equal(snap(doc), s1);
  undo('BE'); add(); add(); add(); undo('E'); const s2 = snap(doc);
  ed.input('U'); assert.equal(snap(doc), s1); ed.input('REDO'); assert.equal(snap(doc), s2);
  undo('2'); assert.equal(doc.items.size, 2);
  undo('C', 'O'); add(); add(); assert.equal(doc.undoStack.length, 1); ed.input('U'); ed.input('U'); assert.equal(doc.items.size, 3);
  undo('C', 'N'); add(); ed.input('U'); assert.equal(doc.items.size, 4);
  undo('C', 'A'); add(); ed.input('U'); assert.equal(doc.items.size, 4); assert.equal(check(doc), null);
});
