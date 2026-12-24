// Büyük .vcad: parçalı yazım JSON.stringify ile aynı metni verir; dizgi sınırını aşan dosya bayt olarak yazılıp okunur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonParts, packParts, stringifyIdle, parseBigJson, recordBytes } from '../src/bigjson.js';
import { encodeVcad, encodeVcadIdle, decodeVcad } from '../src/vcadfile.js';

const obj = (n = 7001) => ({
  format: 'voltcad', version: 2, bos: undefined, f() {}, tarih: new Date(0), ad: 'Çizim "1"\\ \u2028 😀, ]}', header: { a: [1, [2, { b: ']' }]], '': 1 },
  entities: Array.from({ length: n }, (_, i) => (i === 5 ? undefined : { type: 'TEXT', text: `K${i}, "]" \\`, p: { x: i / 7, y: -i }, k: i % 3 ? null : [] })), idMap: Array.from({ length: n }, (_, i) => i), son: [], x: null,
});
const parse = (s) => JSON.parse(s);

test('parçalar birleşince JSON.stringify ile aynı metin (dönüştürücülü ve dönüştürücüsüz)', () => {
  const o = obj(), rep = (k, v) => (k === 'text' ? v + '!' : v);
  assert.equal([...jsonParts(o)].join(''), JSON.stringify(o));
  assert.equal([...jsonParts(o, rep)].join(''), JSON.stringify(o, rep));
  assert.equal([...jsonParts({})].join(''), '{}');
  assert.ok([...jsonParts(o)].length > 8, 'büyük diziler dilimlenir');
});

test('sınırı aşan metin bayt olur; parça parça okununca aynı nesne', () => {
  const o = obj(), want = JSON.parse(JSON.stringify(o));
  const b = packParts([...jsonParts(o)], 1000);
  assert.ok(b instanceof Uint8Array);
  assert.equal(new TextDecoder().decode(b), JSON.stringify(o));
  let calls = 0;
  for (const maxText of [300, 5000, 1e9]) assert.deepEqual(parseBigJson(b, (s) => { calls++; assert.ok(s.length < Math.max(2000, maxText * 2.2)); return parse(s); }, { maxText }), want);
  assert.ok(calls > 100);
  const pretty = new TextEncoder().encode('\ufeff' + JSON.stringify(o, null, 2) + '\n');
  assert.deepEqual(parseBigJson(pretty, parse, { maxText: 400 }), want);
  assert.deepEqual(parseBigJson(new TextEncoder().encode(' { } '), parse), {});
});

test('bozuk ya da yarım metin hata verir; __proto__ alanı atılır', () => {
  const s = JSON.stringify(obj(50)), enc = (x) => new TextEncoder().encode(x);
  for (const x of [s.slice(0, -1), s.slice(0, 400), s + 'x', '[1]', '{"a"}', '{"a":1,}', '{"a":}', '']) assert.throws(() => parseBigJson(enc(x), parse, { maxText: 100 }), undefined, x.slice(-20));
  const r = parseBigJson(enc('{"__proto__":{"z":1},"a":2}'), parse);
  assert.deepEqual(Object.keys(r), ['a']); assert.equal(r.z, undefined);
});

test('boşta yazım: ara verir, arada değişen katman kaydı kayıt anındaki haliyle yazılır', async () => {
  const o = { layers: [{ name: 'A', off: false }], entities: Array.from({ length: 3000 }, (_, i) => ({ i })) }, want = JSON.stringify(o);
  let pauses = 0;
  const s = await stringifyIdle(o, { budget: 0, pause: async () => { pauses++; o.layers[0].off = true; o.entities[2999] = { i: 'yeni' }; } });
  assert.ok(pauses >= 10); assert.equal(s, want);
  assert.equal(new TextDecoder().decode(recordBytes(s)), s);
  assert.equal(new TextDecoder().decode(recordBytes(new TextEncoder().encode('xab').subarray(1))), 'ab');
});

test('encodeVcad: düz proje JSON.stringify ile aynı, gömülü resimli proje zip olur', async () => {
  const o = obj(3000);
  assert.equal(encodeVcad(o).data, JSON.stringify(o));
  assert.equal((await encodeVcadIdle(o)).data, JSON.stringify(o));
  o.entities[7]._src = 'data:image/png;base64,AAECAw==';
  const z = encodeVcad(o), z2 = await encodeVcadIdle(o);
  assert.equal(z.zip, true); assert.equal(z2.zip, true); assert.equal(z.media, 1);
  assert.deepEqual(decodeVcad(z.data).obj, JSON.parse(JSON.stringify(o)));
});

test('dilimlenen dizide ayraç ve virgül bozukluğu JSON.parse gibi hata verir (veri sessizce atlanmaz)', () => {
  const pad = 'x'.repeat(30), enc = (x) => new TextEncoder().encode(x);
  for (const x of [`{"a":["${pad}","${pad}"},"b":1}`, `{"a":[,"${pad}","${pad}"]}`, `{"a":["${pad}","${pad}",]}`, `{"a":["${pad}",,"${pad}"]}`]) {
    assert.throws(() => JSON.parse(x)); assert.throws(() => parseBigJson(enc(x), parse, { maxText: 20 }), SyntaxError, x);
  }
});

test('boşta yazım: uzun katman ve blok listesi de kayıt anındaki haliyle yazılır (yerinde değişebilir)', async () => {
  const o = { layers: Array.from({ length: 900 }, (_, i) => ({ name: 'K' + i, off: false })), blocks: Array.from({ length: 700 }, (_, i) => ({ name: 'B' + i })), entities: Array.from({ length: 900 }, (_, i) => ({ i })) }, want = JSON.stringify(o);
  const s = await stringifyIdle(o, { budget: 0, slice: 50, pause: async () => { for (const L of o.layers) L.off = true; for (const b of o.blocks) b.name = 'yeni'; } });
  assert.equal(s, want);
});
