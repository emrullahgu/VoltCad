// r6: sonu eksik resim / PDF / TIFF tanıma (src/raster/cut.js, tiff.js lost)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageCut, pdfCut } from '../src/raster/cut.js';
import { decodeTiff } from '../src/raster/tiff.js';

const cat = (...a) => { const o = []; for (const x of a) o.push(...(typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : x)); return new Uint8Array(o); };
const u32b = (v) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255], u32l = (v) => u32b(v).reverse();
const chunk = (t, d) => cat(u32b(d.length), t, d, [0, 0, 0, 0]);
const PNG = cat([0x89], 'PNG\r\n\x1a\n', chunk('IHDR', new Array(13).fill(1)), chunk('IDAT', new Array(200).fill(7)), chunk('IEND', []));
const JPG = cat([0xFF, 0xD8, 0xFF, 0xE1, 0, 8, 1, 2, 0xFF, 0xD9, 3, 4], [0xFF, 0xDA, 0, 4, 0, 0], new Array(100).fill(5), [0xFF, 0, 9, 0xFF, 0xD9]);
const GIF = cat('GIF89a', [4, 0, 4, 0, 0x80, 0, 0], new Array(6).fill(0), [0x21, 0xF9, 4, 0, 0, 0, 0, 0], [0x2C, 0, 0, 0, 0, 4, 0, 4, 0, 0, 2, 5, 1, 2, 3, 4, 5, 0], [0x3B]);
const BMP = cat('BM', u32l(54 + 64), [0, 0, 0, 0], u32l(54), u32l(40), u32l(4), u32l(4), [1, 0, 32, 0], new Array(24).fill(0), new Array(64).fill(9));
const WEBP = cat('RIFF', u32l(4 + 40), 'WEBP', new Array(40).fill(1));

test('sağlam resim eksik sayılmaz; kesilen ya da sonuna fazlalık eklenen dosya doğru ayırt edilir', () => {
  for (const [k, b, end] of [['png', PNG, 13], ['jpg', JPG, 2], ['gif', GIF, 1], ['bmp', BMP, 1], ['webp', WEBP, 1]]) {
    assert.equal(imageCut(b), false, k);
    assert.equal(imageCut(cat(b, [0, 0, 1, 2])), false, k + ' + fazlalık');
    assert.equal(imageCut(b.slice(0, b.length - end)), true, k + ' kesik');
    assert.equal(imageCut(b.slice(0, Math.floor(b.length * 0.6))), true, k + ' yarım');
    for (let i = 0; i < b.length; i++) imageCut(b.slice(0, i)); // hiçbir boyda takılmaz / fırlatmaz
  }
  assert.equal(imageCut(new Uint8Array(100)), false);
});

test('PDF: %%EOF yoksa eksik', () => {
  assert.equal(pdfCut(cat('%PDF-1.4\n', new Array(9000).fill(65), 'startxref\n12\n%%EOF\n')), false);
  assert.equal(pdfCut(cat('%PDF-1.4\n', new Array(9000).fill(65)).buffer), true);
  assert.equal(pdfCut(cat('merhaba dünya')), false);
});

test('TIFF: dosya dışında kalan şerit sayılır (lost), sağlamda 0', async () => {
  const tags = [[256, 4], [257, 4], [258, 8], [259, 1], [262, 1], [273, 0, 2], [277, 1], [278, 2], [279, 0, 2]];
  const at = 8 + 2 + tags.length * 12 + 4, b = new Uint8Array(at + 16 + 16), v = new DataView(b.buffer);
  b.set([0x49, 0x49, 42, 0, 8]); v.setUint16(8, tags.length, true);
  tags.forEach(([t, x, n = 1], i) => { const p = 10 + i * 12; v.setUint16(p, t, true); v.setUint16(p + 2, 4, true); v.setUint32(p + 4, n, true); v.setUint32(p + 8, t === 273 ? at : t === 279 ? at + 8 : x, true); });
  v.setUint32(at, at + 16, true); v.setUint32(at + 4, at + 24, true); v.setUint32(at + 8, 8, true); v.setUint32(at + 12, 8, true);
  assert.equal((await decodeTiff(b)).lost, 0);
  assert.equal((await decodeTiff(b.slice(0, b.length - 3))).lost, 1);
  assert.equal((await decodeTiff(b.slice(0, b.length - 8))).lost, 1);
});
