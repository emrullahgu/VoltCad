// Dalların birleşiminde birbirine değen değişiklikler: dinamik blok WBLOCK'u ile nesneler arası bağların taşınması (src/block/wblock.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { wblockNative } from '../src/block/wblock.js';
import { newUid } from '../src/uid.js';

test('dinamik blok WBLOCK ile yazılınca durumlar ve içindeki ilişkili taramanın sınır bağı birlikte korunur', () => {
  const doc = new CadDocument(), u = newUid(), P = (x, y) => ({ x, y, z: 0 });
  doc.blocks.set('KAPI', { name: 'KAPI', basePoint: P(0, 0), _vis: { states: [{ name: 'A', idx: [0, 1] }, { name: 'B', idx: [2] }] }, entities: [
    { type: 'CIRCLE', uid: u, layer: '0', colorIndex: 256, center: P(0, 0), radius: 5 },
    { type: 'LINE', uid: newUid(), layer: '0', colorIndex: 256, startPoint: P(0, 0), endPoint: P(1, 0), _hassoc: { v: 1, r: [{ u }] } },
    { type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(0, 0), endPoint: P(9, 0) },
  ] });
  const { native, stats } = wblockNative(doc, { source: 'block', name: 'KAPI' });
  assert.equal(stats.entities, 1);
  const json = JSON.parse(JSON.stringify(native)), all = [];
  (function walk(o) { if (!o || typeof o !== 'object') return; if (o._vis?.states) all.push(o); for (const v of Object.values(o)) walk(v); })(json);
  assert.equal(all.length, 1, 'dinamik tanım bir kez yazılır');
  const [b] = all;
  assert.deepEqual(b._vis.states.map((s) => [s.name, s.idx]), [['A', [0, 1]], ['B', [2]]]);
  assert.ok(b.entities[0].uid && b.entities[0].uid !== u, 'bağ kurulan nesne yeni kimlik alır');
  assert.equal(b.entities[1]._hassoc.r[0].u, b.entities[0].uid);
  assert.equal(b.entities[2].uid, undefined);
});
