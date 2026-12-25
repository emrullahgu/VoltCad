// Linye güzergâh etiketi: boşluklu pano adı; etiketler çizimde bir kez taranır
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { routeLengths, circuitOfRoute, labelKey, syncPanel, ensureAttdefs, setAttr, LINYE_LAYER } from '../src/electrical.js';
import { routeIndex, auditInstallation } from '../src/autocircuit.js';
import { buildNetGraph } from '../src/netgraph.js';
import { newPanel, computeProject, rowStatus } from '../src/panel.js';

const sembol = (doc, id, pano, devre, W = '300') => {
  const name = 'VC_PRIZ_TOPRAKLI'; ensureSymbolBlock(doc, name); ensureAttdefs(doc, name);
  const e = { type: 'INSERT', layer: '0', name, insertionPoint: { x: 0, y: -9000, z: 0 }, xScale: 1, yScale: 1, rotation: 0 };
  setAttr(doc, e, 'PANO', pano); setAttr(doc, e, 'DEVRE', devre); setAttr(doc, e, 'GUC', W);
  return { id, before: null, after: e };
};
const yazi = (id, x, y, text) => ({ id, before: null, after: { type: 'TEXT', layer: LINYE_LAYER, text, startPoint: { x, y }, textHeight: 200 } });
const cizgi = (id, L) => ({ id, before: null, after: { type: 'LWPOLYLINE', layer: LINYE_LAYER, vertices: [{ x: 0, y: 0 }, { x: L, y: 0 }] } });
const pano = (name) => ({ ...newPanel(), name, ks: 1, Ze: 0.2, Ik3: 4, feeder: { cable: 'NYY 5x16', L: 5, S: 16, mat: 'Cu' }, circuits: [{ no: '1', desc: '', kind: 'priz', phase: 'L1', P: 3, L: 5, cos: 0.9, S: 2.5, In: 16, curve: 'B', cable: 'NYM 3x2,5', rcd: true, rcdIdn: 30, rcdType: 'A' }] });

test('pano adında boşluk: güzergâh etiketi tanınır, etiketler çizimde bir kez taranır', () => {
  for (const [s, k] of [['Zemin Kat/3  NYM 3x2,5', 'Zemin Kat/3'], ['B/C Blok/3  NYM 3x2,5', 'B/C Blok/3'], ['TP-1/3 NYM 3x1,5', 'TP-1/3'], ['TP-1/3  NYY 4x50/25', 'TP-1/3'], ['Zemin Kat/3', 'Zemin Kat/3'], ['açıklama', null], ['', null]]) assert.equal(labelKey(s), k, s);
  const doc = new CadDocument(), ch = [], N = 300;
  for (let i = 0; i < N; i++) {
    const p = { x: 900, y: i * 500 + 40 };
    ch.push({ id: `r${i}`, before: null, after: { type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, vertices: [{ x: 0, y: i * 500 }, { x: 3000 + i, y: i * 500 }] } });
    ch.push({ id: `t${i}`, before: null, after: { type: 'TEXT', layer: LINYE_LAYER, text: `Zemin Kat/${i}  NYM 3x2,5`, startPoint: p, endPoint: p, textHeight: 100, rotation: 0 } });
  }
  ch.push(sembol(doc, 's', 'Zemin Kat', '7')); // pano çizimde gerçekten var
  doc.commit('x', ch);
  let okuma = 0; const items = doc.items, get = items.get; items.get = function (k) { okuma++; return get.call(this, k); };
  const L = routeLengths(doc); items.get = get;
  assert.equal(L.size, N); assert.equal(L.get('Zemin Kat/7'), 3007); assert.equal(circuitOfRoute(doc, doc.items.get('r7').e), 'Zemin Kat/7');
  assert.ok(okuma <= 5 * ch.length, `her güzergâh bütün çizimi taramaz (${okuma})`);
  assert.deepEqual(routeIndex(doc).get('Zemin Kat/7'), { routes: ['r7'], labels: ['t7'] });
  const G = buildNetGraph(doc, { list: [{ ...newPanel(), name: 'Zemin Kat', circuits: [{ no: '1', P: 1 }] }] });
  assert.ok([...G.nodes.values()].some((n) => n.kind === 'route' && n.tag === 'Zemin Kat/1'), 'bağlantı modeli aynı etiketi okur');
});

test('kablo yazısı ve notlar devre etiketi sayılmaz: güzergâh asıl etiketinde kalır, boy cetvele geçer', () => {
  for (const not of ['NYY 3x25/16', 'NYM 3x2,5/2,5', 'YVV 3x35/16', 'NYM 3x2,5  L1/N', 'kesit 3/4', 'bkz. pafta E-01/2', '3x25/16', 'Boru 3/4  NYM 3x2,5']) {
    const doc = new CadDocument(), pn = pano('D1');
    doc.commit('x', [sembol(doc, 'a', 'D1', '1', '3000'), cizgi('r', 100000), yazi('t1', 30000, 120, 'D1/1'), yazi('t2', 60000, 100, not)]);
    syncPanel(pn, doc, 0.001);
    assert.equal(pn.circuits[0].L, 100, not);
    assert.equal(rowStatus(pn, computeProject([pn]).get('D1').rows[0]), 'bad', `${not}: 100 m'de gerilim düşümü sınırı aşılır`);
    const A = auditInstallation(doc, { list: [pn] }, { unitM: 0.001 });
    assert.deepEqual([A.noRoute, A.orphanRoutes, A.unsynced], [[], [], []], not);
    assert.ok(!buildNetGraph(doc, { list: [pn] }).issues.some((i) => i.kind === 'orphanRoute'), not);
  }
});

test('boşluklu pano adı: pano yalnız çizimde ya da yalnız projede olsa da etiketi tanınır', () => {
  for (const ad of ['Zemin Kat', 'B/C Blok', 'D 1']) for (const kuyruk of ['', ' NYM 3x2,5', '  NYM 3x2,5']) {
    // yalnız projede: çizimde bu panonun sembolü yok
    const doc = new CadDocument(), pn = pano(ad), d1 = pano('D1');
    doc.commit('x', [cizgi('r', 40000), yazi('t', 20000, 100, `${ad}/1${kuyruk}`), yazi('u', 30000, 150, 'D1/1')]);
    assert.equal(routeLengths(doc, [ad]).get(`${ad}/1`), 40000);
    assert.deepEqual(routeIndex(doc, [ad]).get(`${ad}/1`), { routes: ['r'], labels: ['t'] });
    // başka pano eşitlenirken güzergâh ona yazılmaz (proje panoları verilir)
    doc.commit('s', [sembol(doc, 'b', 'D1', '1')]); syncPanel(d1, doc, 0.001, { panels: ['D1', ad] }); assert.equal(d1.circuits[0].L, 5);
    // yalnız çizimde: projede pano yok
    doc.commit('y', [sembol(doc, 'a', ad, '1')]);
    assert.equal(routeLengths(doc).get(`${ad}/1`), 40000);
    syncPanel(pn, doc, 0.001); assert.equal(pn.circuits[0].L, 40);
  }
  assert.equal(labelKey('Kat/3', new Set(['Zemin Kat'])), 'Kat/3'); assert.equal(labelKey('Zemin Kat/3', new Set(['Kat'])), null);
  assert.equal(labelKey('Ana Pano B/3 NYM', new Set(['Ana Pano', 'Ana Pano B'])), 'Ana Pano B/3'); assert.equal(labelKey('2x1/3', new Set(['2x1'])), '2x1/3');
});
