// fastClone: structuredClone ile aynı sonuç (düz olmayan değerlerde de)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fastClone } from '../src/fastclone.js';

test('düz varlıklar: aynı içerik, aynı alan sırası, bağımsız kopya', () => {
  const e = { type: 'LWPOLYLINE', layer: '0', vertices: Array.from({ length: 60 }, (_, i) => ({ x: i, y: -0, bulge: NaN })), flag: true, big: 12n, none: null, un: undefined, xdata: { A: [[1000, 'x'], [1040, 1.5]] } };
  const c = fastClone(e);
  assert.deepStrictEqual(c, structuredClone(e));
  assert.deepEqual(Object.keys(c), Object.keys(e));
  c.vertices[0].x = 99; assert.equal(e.vertices[0].x, 0);
  assert.equal(fastClone(null), null); assert.equal(fastClone(undefined), undefined); assert.equal(fastClone('a'), 'a');
});

test('özel değerler structuredClone gibi kopyalanır', () => {
  const shared = { x: 1 }, cyc = { a: 1 }; cyc.me = cyc;
  class P { constructor() { this.x = 1; } }
  const named = [1, 2]; named.poly = [3];
  const holes = [1, , 3]; // eslint-disable-line no-sparse-arrays
  const proto = JSON.parse('{"__proto__": {"z": 1}, "a": 2}');
  for (const v of [{ m: new Map([[1, { a: 1 }]]) }, { s: new Set([1]) }, { d: new Date(5) }, { u: new Uint8Array([1, 2]) }, { p: new P() }, named, holes, { deep: [named] }, proto]) assert.deepStrictEqual(fastClone(v), structuredClone(v));
  const s = fastClone({ a: shared, b: shared }); assert.equal(s.a, s.b); assert.notEqual(s.a, shared);
  const c = fastClone(cyc); assert.equal(c.me, c); assert.notEqual(c, cyc);
  assert.throws(() => fastClone({ f() {} }), { name: 'DataCloneError' });
  assert.deepStrictEqual(fastClone({ a: 1 }), { a: 1 }); // hatadan sonra durum temiz
});

test('hem boşluğu hem adlı alanı olan dizi (alan sayısı = uzunluk) structuredClone gibi kopyalanır', () => {
  const a = [1, , 3]; a.ad = 'x'; // eslint-disable-line no-sparse-arrays
  assert.deepStrictEqual(fastClone({ a }), structuredClone({ a }));
});
