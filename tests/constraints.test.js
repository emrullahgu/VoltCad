import { test } from 'node:test';
import assert from 'node:assert';
import { CadDocument } from '../src/document.js';
import { translate } from '../src/geometry.js';

const L = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });
const near = (a, b, t = 1e-6) => Math.abs(a - b) < t;

test('kısıtlama: yatay + uzunluk + dik + çakışık', () => {
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('x', [L(0, 0, 100, 7), L(100, 7, 103, 60)]);
  doc.addConstraint({ type: 'HOR', a: { id: a } });
  let ea = doc.items.get(a).e;
  assert.ok(near(ea.endPoint.y, 0));
  doc.addConstraint({ type: 'COIN', a: { id: a, k: 'p1' }, b: { id: b, k: 'p0' } });
  doc.addConstraint({ type: 'PERP', a: { id: a }, b: { id: b } });
  doc.addConstraint({ type: 'LEN', a: { id: b }, value: 50 });
  const eb = doc.items.get(b).e; ea = doc.items.get(a).e;
  assert.ok(near(eb.startPoint.x, ea.endPoint.x) && near(eb.startPoint.y, ea.endPoint.y), 'çakışık');
  assert.ok(near(eb.endPoint.x, eb.startPoint.x), 'dik');
  assert.ok(near(Math.hypot(eb.endPoint.x - eb.startPoint.x, eb.endPoint.y - eb.startPoint.y), 50), 'uzunluk');
  // a'yı taşı -> b takip etmeli
  doc.transformIds('taşı', [a], translate(10, 20));
  const ea2 = doc.items.get(a).e, eb2 = doc.items.get(b).e;
  assert.ok(near(eb2.startPoint.x, ea2.endPoint.x) && near(eb2.startPoint.y, ea2.endPoint.y), 'taşımada çakışıklık korunur');
  // geri al tek adımda ikisini de geri almalı
  doc.undo();
  assert.ok(near(doc.items.get(a).e.startPoint.x, 0) && near(doc.items.get(b).e.startPoint.x, 100));
});

test('kısıtlama: paralel, eşit, sabit, eşmerkezli', () => {
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('x', [L(0, 0, 100, 0), L(0, 20, 30, 50)]);
  doc.addConstraint({ type: 'FIX', a: { id: a }, value: { p0: { x: 0, y: 0 }, p1: { x: 100, y: 0 } } });
  doc.addConstraint({ type: 'PAR', a: { id: a }, b: { id: b } });
  doc.addConstraint({ type: 'EQ', a: { id: a }, b: { id: b } });
  const eb = doc.items.get(b).e;
  assert.ok(near(eb.endPoint.y, 20) && near(eb.endPoint.x - eb.startPoint.x, 100));
  const [c1, c2] = doc.addEntities('x', [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 5 }, { type: 'CIRCLE', layer: '0', center: { x: 3, y: 4 }, radius: 9 }]);
  doc.addConstraint({ type: 'CONC', a: { id: c1 }, b: { id: c2 } });
  assert.ok(near(doc.items.get(c2).e.center.x, 0));
  // sabit çizgiyi taşımaya çalış -> geri sabitlenir
  doc.transformIds('taşı', [a], translate(5, 5));
  assert.ok(near(doc.items.get(a).e.startPoint.x, 0));
});

test('dinamik blok: görünürlük durumları ve DXF statik bloğu', async () => {
  const { ensureDynamicSymbol, staticBlockFor } = await import('../src/symbols.js');
  const { writeDxf2004 } = await import('../src/dxf2004.js');
  const doc = new CadDocument();
  ensureDynamicSymbol(doc, 'VC_DIN_PRIZ');
  const [i1, i2] = doc.addEntities('x', [
    { type: 'INSERT', layer: '0', name: 'VC_DIN_PRIZ', insertionPoint: { x: 0, y: 0 }, xScale: 1, yScale: 1, rotation: 0 },
    { type: 'INSERT', layer: '0', name: 'VC_DIN_PRIZ', insertionPoint: { x: 5, y: 0 }, xScale: 1, yScale: 1, rotation: 0, _state: 'Çift' }]);
  const n1 = doc.items.get(i1).prims.length, n2 = doc.items.get(i2).prims.length;
  assert.ok(n1 > 0 && n2 > n1, `durumlar farklı nesne sayısı vermeli (${n1}, ${n2})`);
  assert.equal(staticBlockFor(doc, doc.items.get(i2).e), 'VC_DIN_PRIZ_Çift');
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes('VC_DIN_PRIZ_Topraklı'.replace(/[^\x20-\x7e]/g, (c) => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'))));
});

test('kısıtlama ekleme/silme geri alınır', () => {
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('x', [L(0, 0, 100, 7), L(100, 7, 103, 60)]);
  doc.addConstraint({ type: 'HOR', a: { id: a } });
  assert.equal(doc.constraints.length, 1);
  assert.ok(near(doc.items.get(a).e.endPoint.y, 0));
  doc.undo();
  assert.equal(doc.constraints.length, 0);
  assert.ok(near(doc.items.get(a).e.endPoint.y, 7), 'geometri de geri gelir');
  doc.redo();
  assert.equal(doc.constraints.length, 1);
  assert.ok(near(doc.items.get(a).e.endPoint.y, 0));
  // nesne silinince kısıtlaması gider, geri alınca döner
  doc.addConstraint({ type: 'COIN', a: { id: a, k: 'p1' }, b: { id: b, k: 'p0' } });
  doc.deleteIds ? doc.deleteIds('sil', [b]) : doc.commit('sil', [{ id: b, before: structuredClone(doc.items.get(b).e), after: null }]);
  assert.equal(doc.constraints.length, 1);
  doc.undo();
  assert.equal(doc.constraints.length, 2);
});
