// İçerik özeti (dxfident canonicalContent) hızlandırıldı; dizgi eski tanımla birebir aynı kalmalı (özetler dosyada saklanır).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalContent, contentHash } from '../src/dxfident.js';

const ref = (v) => (!Number.isFinite(v) ? String(v) : Math.abs(v) < 1e-12 ? '0' : String(Number(v.toPrecision(12))));

test('sayılar: 12 anlamlı haneye yuvarlama kesin tanımla aynı', () => {
  let a = 11; const R = () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; };
  const f = new Float64Array(1), u = new Uint32Array(f.buffer), list = [0, -0, 1, -1, 1e21, 1e-7, 123456789012, 9247856962629, 0.1 + 0.2, 999999999999.5, 99999.99999995, 1.23456789012549, 1.234567890125, NaN, Infinity, -Infinity, 5e-324];
  for (let i = 0; i < 120000; i++) {
    const m = i % 5;
    if (m === 0) { u[0] = R() * 2 ** 32; u[1] = R() * 2 ** 32; list.push(f[0]); } else if (m === 1) list.push((R() - 0.5) * 10 ** (Math.floor(R() * 30) - 10));
    else if (m === 2) list.push(Math.round(R() * 1e13) / 10 ** (i % 14)); else if (m === 3) list.push(+(R() * 10 ** (i % 9)).toPrecision(1 + (i % 16)));
    else list.push(+((R() * 1000).toFixed(9) + ['5', '49999', '50001', '4999', '95', '9999'][i % 6]));
  }
  for (const v of list) if (canonicalContent({ a: v }) !== `{"a":${ref(v)}}`) assert.fail(`${v} → ${canonicalContent({ a: v })}`);
});

test('alanlar: sıralı, kimlik alanları atılır; özet değeri sabittir', () => {
  assert.equal(canonicalContent({ b: 1, a: [1, null, 3], c: undefined, d() {}, id: 5, q: { id: 5, handle: 'A' }, handle: '1F' }), '{"a":[1,n,3],"b":1,"q":{"id":5}}');
  assert.equal(canonicalContent({ m: new Map([['z', true], ['a', new Uint8Array([1, 2])]]), k: 5n }), '{"k":b5,"m":{"a":[1,2],"z":t}}');
  assert.equal(contentHash({ type: 'LINE', layer: '0', startPoint: { x: 1.5, y: 2, z: 0 } }), '473dd017efd1bfc9');
});

test('adı boş dizgi olan alan yutulmaz ({} ile karışmaz)', () => {
  assert.equal(canonicalContent({ q: {} }), '{"q":{}}');
  assert.equal(canonicalContent({ q: { '': 1 } }), '{"q":{"":1}}');
  assert.equal(canonicalContent({ q: {} }), '{"q":{}}');
  assert.notEqual(contentHash({ q: {} }), contentHash({ q: { '': 1 } }));
});
