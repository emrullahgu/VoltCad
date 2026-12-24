// Varlık parmak izi (src/dxf/fingerprint.js): "değişti mi" kararı dizgi özetiyle aynı kurallarda verilmeli — sessiz kayıp olmamalı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprint, strictPrint } from '../src/dxf/fingerprint.js';
import { contentHash } from '../src/dxfident.js';

let a = 7; const R = () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; };
const P = () => ({ x: R() * 1e6, y: -R() * 1e3, z: 0 });
const mk = (i) => ({ type: ['LINE', 'TEXT', 'LWPOLYLINE', 'INSERT'][i % 4], layer: 'E-0' + (i % 9), handle: i.toString(16), uid: 'u' + i, id: i, colorIndex: i % 257, startPoint: P(), text: 'S' + i, vertices: Array.from({ length: i % 6 }, P), closed: i % 2 === 0, big: BigInt(i), none: null, _wire: { no: i, tag: 'W' }, xdata: [i] });
/** Her yapraktaki tek değişiklik: [yol, yeni varlık] */
function* edits(e) {
  const leaf = (v) => (typeof v === 'number' ? v + (Math.abs(v) || 1) * 1e-9 : typeof v === 'string' ? v + 'x' : typeof v === 'boolean' ? !v : typeof v === 'bigint' ? v + 1n : 'dolu');
  function* go(v, path) { if (v && typeof v === 'object') for (const k of Object.keys(v)) yield* go(v[k], [...path, k]); else yield path; }
  for (const path of go(e, [])) { const c = structuredClone(e); let o = c; for (const k of path.slice(0, -1)) o = o[k]; o[path.at(-1)] = leaf(o[path.at(-1)]); yield [path, c]; }
}

test('fingerprint: contentHash ile aynı eşitlik kararı (tek tek bütün alanlar, sıra, kimlik, yuvarlama)', () => {
  let n = 0;
  for (let i = 0; i < 60; i++) {
    const e = mk(i), f = fingerprint(e), h = contentHash(e);
    assert.ok(Number.isSafeInteger(f) && f > 0);
    assert.equal(fingerprint(structuredClone(e)), f);
    assert.equal(fingerprint(Object.fromEntries(Object.entries(e).reverse())), f, 'alan sırası önemsiz');
    assert.equal(fingerprint({ ...e, yok: undefined, islev() {} }), f);
    for (const [path, c] of edits(e)) { n++; assert.equal(fingerprint(c) === f, contentHash(c) === h, path.join('.')); }
  }
  assert.ok(n > 1000);
  for (const [x, y] of [[{ a: [1, 2] }, { a: [2, 1] }], [{ a: { x: 1, y: 2 } }, { a: { x: 2, y: 1 } }], [{ a: '1' }, { a: 1 }], [{ a: [] }, { a: {} }], [{ a: [[1], 2] }, { a: [1, [2]] }], [{ p: { b: 1 }, q: {} }, { p: {}, q: { b: 1 } }], [{ a: 'ab', b: '' }, { a: 'a', b: 'b' }], [{ a: NaN }, { a: Infinity }], [{ a: null }, {}]]) assert.notEqual(fingerprint(x), fingerprint(y), JSON.stringify([x, y]));
  assert.equal(fingerprint({ a: 0.1 + 0.2, b: -0 }), fingerprint({ a: 0.3, b: 0 }), 'yuvarlama artığı değişiklik sayılmaz');
  assert.equal(new Set(Array.from({ length: 50000 }, (_, i) => fingerprint({ type: 'LINE', x: i, y: i % 7 }))).size, 50000);
});

test('strictPrint: tam duyarlık, null = alan yok, özel türler, atlanan alanlar, döngü', () => {
  const p = strictPrint(new Set(['_srcUid']), { key: '_pass', skip: new Set(['sig']) }), S = new Set(['handle', 'uid']);
  const e = { type: 'LINE', handle: '1', startPoint: { x: 1, y: 2 }, _wno: 5, _pass: { sig: 'a', nid: 3 } };
  assert.equal(p(e, S), p({ ...e, handle: '2', uid: 'q', _srcUid: 'z', bos: null, _pass: { sig: 'b', nid: 3 } }, S));
  for (const c of [{ ...e, _wno: 6 }, { ...e, sig: 'a' }, { ...e, _pass: { sig: 'a', nid: 4 } }, { ...e, startPoint: { x: 1 + 2 ** -52, y: 2 } }, { ...e, startPoint: { x: 1, y: 2, handle: 'iç' } }]) assert.notEqual(p(c, S), p(e, S), JSON.stringify(c));
  const kinds = [[1, 2], new Uint8Array([1, 2]), new Set([1, 2]), new Date(1), new Date(2), new Map([[1, 2]]), { 1: 2 }, new Uint8Array([1, 3]).buffer];
  assert.equal(new Set(kinds.map((x) => p({ x }))).size, kinds.length);
  const o = {}; o.o = o;
  assert.throws(() => p(o));
  assert.equal(p(e, S), p(structuredClone(e), S), 'hatadan sonra durum bozulmaz');
});
