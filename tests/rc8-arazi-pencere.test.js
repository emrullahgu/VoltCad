// rc.8 eğimli arazide GES, pencere paketi: yerleşim izi, arazi güzergâhlı kablo boyu, bilinmeyen en uzun hat
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import * as Y from '../src/ext/pvlayout.js';

function kur() {
  const doc = new CadDocument(), project = { list: [], ext: {} };
  setHost({ doc, modelDoc: doc, project: () => project, saveProject() {}, unitMm: () => 1000, renderer: { request() {} }, toast() {} });
  const [id] = doc.addEntities('x', [{ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, constantWidth: 0, vertices: [[0, 0], [30, 0], [30, 20], [0, 20]].map(([x, y]) => ({ x, y, bulge: 0 })) }]);
  const L = Y.newLayout(Y.geomFromEntities([doc.items.get(id).e], doc.blocks));
  return { doc, project, L };
}

test('layoutKey: dışa verilen iz, yerleştirmede saklanan izdir; kaydı değiştirmez, girdi değişince değişir', () => {
  const { doc, L } = kur();
  const once = JSON.stringify(L), key = Y.layoutKey(L, doc);
  assert.equal(JSON.stringify(L), once);
  assert.match(key, /^g:[^.]+\.m:[^.]+\.s:[^.]+\.l:[^.]+\.t:[^.]+\.c:[^.]+$/, 'düz kayıtta altı parça');
  assert.ok(Y.placeLayout(doc, L).ok);
  assert.equal(L.last.key, Y.layoutKey(L, doc)); assert.equal(Y.layoutStale(L, doc), '');
  const son = Y.layoutKey(L, doc); L.prm.tilt = +L.prm.tilt + 1;
  const a = son.split('.'), b = Y.layoutKey(L, doc).split('.');
  assert.deepEqual(a.map((x, i) => x === b[i]), [true, true, true, false, true, true]); assert.notEqual(Y.layoutStale(L, doc), '');
});
