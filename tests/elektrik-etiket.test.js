// Linye güzergâh etiketi: boşluklu pano adı; etiketler çizimde bir kez taranır
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { routeLengths, circuitOfRoute, labelKey, LINYE_LAYER } from '../src/electrical.js';
import { routeIndex } from '../src/autocircuit.js';
import { buildNetGraph } from '../src/netgraph.js';
import { newPanel } from '../src/panel.js';

test('pano adında boşluk: güzergâh etiketi tanınır, etiketler çizimde bir kez taranır', () => {
  for (const [s, k] of [['Zemin Kat/3  NYM 3x2,5', 'Zemin Kat/3'], ['B/C Blok/3  NYM 3x2,5', 'B/C Blok/3'], ['TP-1/3 NYM 3x1,5', 'TP-1/3'], ['TP-1/3  NYY 4x50/25', 'TP-1/3'], ['Zemin Kat/3', 'Zemin Kat/3'], ['açıklama', null], ['', null]]) assert.equal(labelKey(s), k, s);
  const doc = new CadDocument(), ch = [], N = 300;
  for (let i = 0; i < N; i++) {
    const p = { x: 900, y: i * 500 + 40 };
    ch.push({ id: `r${i}`, before: null, after: { type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, vertices: [{ x: 0, y: i * 500 }, { x: 3000 + i, y: i * 500 }] } });
    ch.push({ id: `t${i}`, before: null, after: { type: 'TEXT', layer: LINYE_LAYER, text: `Zemin Kat/${i}  NYM 3x2,5`, startPoint: p, endPoint: p, textHeight: 100, rotation: 0 } });
  }
  doc.commit('x', ch);
  let okuma = 0; const items = doc.items, get = items.get; items.get = function (k) { okuma++; return get.call(this, k); };
  const L = routeLengths(doc); items.get = get;
  assert.equal(L.size, N); assert.equal(L.get('Zemin Kat/7'), 3007); assert.equal(circuitOfRoute(doc, doc.items.get('r7').e), 'Zemin Kat/7');
  assert.ok(okuma <= 5 * ch.length, `her güzergâh bütün çizimi taramaz (${okuma})`);
  assert.deepEqual(routeIndex(doc).get('Zemin Kat/7'), { routes: ['r7'], labels: ['t7'] });
  const G = buildNetGraph(doc, { list: [{ ...newPanel(), name: 'Zemin Kat', circuits: [{ no: '1', P: 1 }] }] });
  assert.ok([...G.nodes.values()].some((n) => n.kind === 'route' && n.tag === 'Zemin Kat/1'), 'bağlantı modeli aynı etiketi okur');
});
