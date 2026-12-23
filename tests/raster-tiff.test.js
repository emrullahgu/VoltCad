// Ü2.4: TIFF okuyucu. Örnekler Pillow / libtiff ile üretildi (tools/make-tiff-fixtures.py): kendi kodlayıcımızla değil, bağımsız.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { decodeTiff, tiffInfo } from '../src/raster/tiff.js';

const cases = JSON.parse(fs.readFileSync(new URL('./fixtures/tiff-ornekleri.json', import.meta.url), 'utf8'));
const bytes = (c) => new Uint8Array(Buffer.from(c.tif, 'base64'));
for (const c of cases) test(`TIFF ${c.name}: pikseller libtiff ile aynı`, async () => {
  const b = bytes(c);
  assert.deepEqual(tiffInfo(b), { w: c.w, h: c.h });
  const r = await decodeTiff(b);
  assert.ok(r); assert.equal(r.w, c.w); assert.equal(r.h, c.h);
  assert.equal(crypto.createHash('sha256').update(r.rgba).digest('hex'), c.rgbaSha256);
});
test('TIFF: büyük tarama tamsayı oranla küçültülür', async () => {
  const r = await decodeTiff(bytes(cases.find((c) => c.name === 'g4-uzun')), { maxOut: 50000 });
  assert.equal(r.srcW, 3100); assert.equal(r.w, 1550); assert.equal(r.h, 30);
  assert.equal(r.rgba[(10 * 1550 + 700) * 4], 0); assert.equal(r.rgba[(25 * 1550 + 700) * 4], 255);
});
test('TIFF: bozuk ve kötü niyetli girdiler hata fırlatmaz, sınırsız bellek istemez', async () => {
  const g = bytes(cases.find((c) => c.name === 'g4')), l = bytes(cases.find((c) => c.name === 'lzw-rgb'));
  for (const src of [g, l]) for (let i = 0; i < 300; i++) {
    const b = src.slice(0, i % 3 ? src.length : 20 + i * 3);
    for (let k = 0; k < 4; k++) b[(i * 7919 + k * 104729) % b.length] ^= 1 << (i + k) % 8;
    const r = await decodeTiff(b);
    if (r) assert.ok(r.w * r.h <= 25e6);
  }
  const huge = g.slice(), v = new DataView(huge.buffer), le = huge[0] === 0x49, ifd = v.getUint32(4, le);
  for (let i = 0, n = v.getUint16(ifd, le); i < n; i++) { const p = ifd + 2 + i * 12, tag = v.getUint16(p, le); if (tag === 256 || tag === 257) { v.setUint16(p + 2, 4, le); v.setUint32(p + 8, 0xfffffff0, le); } }
  assert.equal(await decodeTiff(huge), null);
});
