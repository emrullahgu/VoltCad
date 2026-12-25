// Güvenlik gerileme sınamaları: açma sınırları (docs/features/guvenlik-sertlestirme.md § Kötü niyetli dosya)
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { zipSync, deflateSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { decodeVcad } from '../src/vcadfile.js';
import { InflateLimitError } from '../src/inflatesafe.js';

const MB = 1024 * 1024;
const bomb = (mb) => zlib.deflateRawSync(Buffer.alloc(mb * MB), { level: 9 }).toString('base64');
test('Sınırlı deflate: sınırın üstü açılırken kesilir, altı aynen açılır', async () => {
  const { inflateLimited, unzlibLimited } = await import('../src/inflatesafe.js');
  assert.throws(() => inflateLimited(deflateSync(new Uint8Array(40 * MB)), MB), InflateLimitError);
  const src = new Uint8Array(3e6).map((_, i) => (i * 31) ^ (i >> 7)), z = deflateSync(src);
  assert.equal(Buffer.compare(Buffer.from(inflateLimited(z, src.length)), Buffer.from(src)), 0);
  assert.throws(() => inflateLimited(z, src.length - 1), InflateLimitError);
  assert.throws(() => inflateLimited(z.subarray(0, z.length >> 1), src.length), 'yarım veri sessizce kabul edilmez');
  const zz = zlib.deflateSync(src);
  assert.equal(Buffer.compare(Buffer.from(unzlibLimited(zz, src.length)), Buffer.from(src)), 0);
  assert.throws(() => unzlibLimited(new Uint8Array(20), 100), /zlib/);
});
test('Proje alanları: 1 MB\'lık sıkıştırılmış ağ / hesap alanı / fotometri / senaryo / PNG sınırsız açılmaz', async () => {
  const { decodeMesh } = await import('../src/kernel3d/mesh.js'), { unpackText } = await import('../src/light/phfile.js'), { unpackField } = await import('../src/light/falsecolor.js');
  const { decodeF32, decodeU8, encodeF32 } = await import('../src/light/scenes.js'), { decodePng } = await import('../src/plot/publish.js');
  const big = bomb(600), limit = /\(> \d+ MB\)/;
  assert.throws(() => decodeMesh('vcm1:' + big), limit);
  assert.throws(() => unpackText({ enc: 'deflate', data: bomb(80) }), limit);
  assert.throws(() => unpackField({ nx: 2, ny: 2, v: bomb(20) }), (e) => /tutarsız/.test(e.message) && e.cause instanceof InflateLimitError); // ızgaranın gerektirdiğinden fazlası açılmadan reddedilir
  assert.equal(decodeU8(bomb(300)), null, 'uzunluğu bildirilmeyen alan da sınırlı');
  assert.deepEqual([...decodeF32(encodeF32([1, 2.5, -3]), 3)], [1, 2.5, -3]);
  const chunk = (type, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(type, 4, 'latin1'); Buffer.from(d).copy(b, 8); return b; };
  const png = (idat) => { const h = Buffer.alloc(13); h.writeUInt32BE(1, 0); h.writeUInt32BE(1, 4); h[8] = 8; h[9] = 6; return new Uint8Array(Buffer.concat([Buffer.from([0x89, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))])); };
  assert.deepEqual([...decodePng(png(zlib.deflateSync(Buffer.from([0, 1, 2, 3, 4])))).rgba], [1, 2, 3, 4]);
  assert.equal(decodePng(png(zlib.deflateSync(Buffer.alloc(20 * MB)))), null);
});
test('.vcad: aynı görüntüye farklı MIME ile binlerce başvuru belleği çoğaltmaz', () => {
  const N = 2000, one = 512 * 1024; // çoğalsaydı ~1,3 GB dizgi
  const zip = zipSync({ 'project.json': strToU8(JSON.stringify({ format: 'voltcad', version: 2, entities: Array.from({ length: N }, (_, i) => ({ type: 'IMAGE', _src: `vcad-media:media/1.png#image/x${i}` })) })), 'media/1.png': new Uint8Array(one).fill(7) });
  const h0 = process.memoryUsage().heapUsed;
  const { obj, media } = decodeVcad(zip);
  assert.equal(media, N); assert.ok(obj.entities[N - 1]._src.startsWith(`data:image/x${N - 1};base64,Bwc`));
  assert.ok(process.memoryUsage().heapUsed - h0 < 200 * MB);
});
test('gzip akışı sınırlı: sürüm geçmişi, bulut zarfı ve OCCT paketi', async () => {
  const { decompressLimited, STREAM_LIMITS, InflateLimitError } = await import('../src/inflatesafe.js');
  const z = zlib.gzipSync(Buffer.alloc(8 * MB, 65));
  assert.equal((await decompressLimited(z, 'gzip', 8 * MB)).length, 8 * MB);
  await assert.rejects(decompressLimited(z, 'gzip', 8 * MB - 1), InflateLimitError);
  await assert.rejects(decompressLimited(z.subarray(0, z.length - 20), 'gzip'));
  assert.ok(STREAM_LIMITS.data >= 1536 * MB, 'en büyük proje JSON\'u bulut zarfından açılabilmeli');
  const { gunzip } = await import('../src/brep/fetcher.js');
  await assert.rejects(gunzip(zlib.gzipSync(Buffer.alloc(300 * MB))), InflateLimitError);
});
