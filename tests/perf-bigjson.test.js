// Büyük proje JSON'u (src/bigjson.js, vcadfile.js): parça parça yazılan metin JSON.stringify ile aynı; dizgiye sığmayan dosya
// geri okunur; otomatik kayıt aralarda ana iş parçacığını bırakır. Sınırlar küçültülerek sınanır (yarım GB veri üretilmez).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonParts, packParts, bytesOfParts, stringifyIdle, parseBigJson, recordBytes } from '../src/bigjson.js';
import { encodeVcad, encodeVcadIdle, decodeVcad, vcadInput } from '../src/vcadfile.js';

const ent = (i) => ({ type: i % 7 ? 'LINE' : 'TEXT', layer: 'Kat "ğ" \\ [x],{y}', text: `a,b]}"${i}\u2028😀`, p: { x: i / 3, y: -i, z: 0 }, u: undefined, f() {}, a: [1, [2, { k: ',' }], undefined, NaN] });
const obj = (n) => ({ format: 'voltcad', version: 3, bos: [], yok: undefined, islev() {}, nul: null, 'tırnak"lı': 'ş\n', layers: [{ name: '0' }], entities: Array.from({ length: n }, (_, i) => ent(i)), idMap: Array.from({ length: n }, (_, i) => i), son: { a: 1 } });

test('parçalar: metin JSON.stringify ile aynı (dilim sınırları, dönüştürücü, tarih)', () => {
  for (const n of [0, 1, 9, 10, 11, 20, 57]) {
    const o = { ...obj(n), saat: new Date(0) };
    assert.equal([...jsonParts(o, undefined, { slice: 10 })].join(''), JSON.stringify(o));
    const rep = (k, v) => (k === 'layer' ? 'L:' + v : k === 'z' ? undefined : v);
    assert.equal([...jsonParts(o, rep, { slice: 10 })].join(''), JSON.stringify(o, rep));
  }
  assert.equal([...jsonParts({})].join(''), '{}');
});

test('sınırı aşan metin UTF-8 bayt olur; dizgi ile aynı içerik', () => {
  const o = obj(40), parts = [...jsonParts(o, undefined, { slice: 7 })], s = JSON.stringify(o);
  assert.equal(packParts(parts), s);
  const b = packParts(parts, 100);
  assert.ok(b instanceof Uint8Array); assert.equal(new TextDecoder().decode(b), s);
  assert.deepEqual(Buffer.from(recordBytes(s)), Buffer.from(b)); assert.ok(recordBytes(b.subarray(1)) instanceof ArrayBuffer);
});

test('büyük okuma: JSON.parse ile aynı; bozuk dosya hata verir; __proto__ atılır', () => {
  const o = obj(300), parse = (s) => JSON.parse(s);
  for (const text of [JSON.stringify(o), JSON.stringify(o, null, 2), '\ufeff' + JSON.stringify(o), '{}', ' { "a" : [ ] } '])
    for (const maxText of [400, 5000, 1e9]) assert.deepEqual(parseBigJson(new TextEncoder().encode(text), parse, { maxText }), JSON.parse(text.replace(/^\ufeff/, '')));
  const full = JSON.stringify(o);
  for (const cut of [1, 50, full.length >> 1, full.length - 1]) assert.throws(() => parseBigJson(new TextEncoder().encode(full.slice(0, cut)), parse, { maxText: 400 }), SyntaxError);
  assert.throws(() => parseBigJson(new TextEncoder().encode(full + 'x'), parse, { maxText: 400 }), SyntaxError);
  const evil = parseBigJson(new TextEncoder().encode('{"__proto__":{"kirli":1},"a":1}'), parse);
  assert.equal(evil.kirli, undefined); assert.deepEqual(Object.keys(evil), ['a']);
});

test('boşta yazım: çıktı aynı, iş dilimlere bölünür; arada değişen katman ve sıra kayda girmez', async () => {
  const o = obj(1000), want = JSON.stringify(o);
  let pauses = 0;
  const got = await stringifyIdle(o, { slice: 50, budget: 0, pause: async () => { if (!pauses++) { o.layers[0].name = 'SONRA'; o.entities.length = 3; o.idMap.push(-1); } } });
  assert.equal(got, want);
  assert.ok(pauses >= 40, `ara sayısı ${pauses}`);
});

test('.vcad: boşta ve eşzamanlı yazım aynı; bayt olarak yazılan proje açılır; gömülü resimde zip yolu', async () => {
  const o = { ...obj(3000), saved: 'x' };
  const a = encodeVcad(o), b = await encodeVcadIdle(o), c = await encodeVcadIdle(o, { maxText: 1000 });
  assert.equal(a.data, JSON.stringify(o)); assert.equal(b.data, a.data); assert.ok(c.data instanceof Uint8Array);
  assert.deepEqual(decodeVcad(c.data).obj, JSON.parse(a.data));
  const im = { format: 'voltcad', entities: [{ type: 'IMAGE', _src: 'data:image/png;base64,iVBORw0KGgoAAAAA' }] };
  const z = await encodeVcadIdle(im);
  assert.equal(z.zip, true); assert.equal(z.media, 1);
  assert.equal(decodeVcad(z.data).obj.entities[0]._src, im.entities[0]._src);
  assert.equal(vcadInput(z.data, () => 'metin'), z.data); assert.equal(vcadInput(bytesOfParts(['{}']), () => 'metin'), 'metin');
});

test('büyük project.json ayrıcalığı: yalnız bu ad, yalnız olağan sıkıştırma oranı; öteki sınırlar aynı', async () => {
  const { unzipLimited, ZIP_LIMITS } = await import('../src/zipsafe.js');
  const { zipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  assert.equal(ZIP_LIMITS.maxEntryBytes, 512 * 1024 * 1024);
  const rnd = new Uint8Array(4000).map((_, i) => (i * 7919 + (i >> 3) * 31) & 255), z = zipSync({ 'project.json': [rnd, { level: 0 }], 'media/a.png': [rnd, { level: 0 }] });
  const big = { name: 'project.json', maxBytes: 5000, maxRatio: 100 };
  assert.throws(() => unzipLimited(z, { maxEntryBytes: 3000, big }), /a\.png/);                                   // resim: olağan sınır
  const one = zipSync({ 'project.json': [rnd, { level: 0 }] });
  assert.equal(unzipLimited(one, { maxEntryBytes: 3000, big })['project.json'].length, 4000);
  assert.throws(() => unzipLimited(one, { maxEntryBytes: 3000, big: { ...big, maxBytes: 3500 } }), /project\.json/); // üst sınır
  const bomb = zipSync({ 'project.json': new Uint8Array(200000) });                                              // ~1000 kat
  assert.throws(() => unzipLimited(bomb, { maxEntryBytes: 3000, big: { ...big, maxBytes: 1e6 } }), /project\.json/);
});
