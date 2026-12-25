// PNG görüntüler: OLE önizlemesi PDF'e ve önizlemeye girer; RGB tRNS saydam olur; 1–16 bit ve geçişmeli PNG çözülür.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { CadDocument } from '../src/document.js';
import { plotPage, plotPdf, pdfImageRecord } from '../src/pdf.js';
import { decodePng } from '../src/plot/publish.js';
import { pageToSvg } from '../src/plot/svg.js';
import { encodePng, base64 } from '../src/raster/svgimage.js';
import { unzlibSync } from 'three/examples/jsm/libs/fflate.module.js';

/** Elle PNG: raw = süzgeç baytlı satırlar */
function png(w, h, depth, ct, raw, { trns = null, plte = null, inter = 0 } = {}) {
  const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length); o.write(t, 4, 'latin1'); Buffer.from(d).copy(o, 8); return o; };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w); ih.writeUInt32BE(h, 4); ih[8] = depth; ih[9] = ct; ih[12] = inter;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), ...(plte ? [chunk('PLTE', plte)] : []), ...(trns ? [chunk('tRNS', trns)] : []), chunk('IDAT', deflateSync(Buffer.from(raw))), chunk('IEND', [])]));
}
const alpha = (r) => [...r.rgba].filter((_, i) => i % 4 === 3), red = (r) => [...r.rgba].filter((_, i) => i % 4 === 0);

test('8 bit RGB PNG tRNS: eşleşen renk saydam; PDF yumuşak maske alır', async () => {
  const r = decodePng(png(2, 1, 8, 2, [0, 255, 255, 255, 255, 255, 254], { trns: [0, 255, 0, 255, 0, 255] }));
  assert.deepEqual(alpha(r), [0, 255]);
  assert.ok((await pdfImageRecord('Pi0', r)).alpha);
});
test('1, 4 ve 16 bit, geçişmeli (Adam7) PNG', () => {
  assert.deepEqual(red(decodePng(png(3, 1, 1, 0, [0, 0b10100000]))), [255, 0, 255]);
  const p = decodePng(png(2, 1, 4, 3, [0, 0x10], { plte: [1, 2, 3, 9, 8, 7], trns: [0] })); assert.deepEqual([...p.rgba], [9, 8, 7, 255, 1, 2, 3, 0]);
  assert.deepEqual([...decodePng(png(1, 1, 16, 2, [0, 200, 1, 100, 2, 50, 3], { trns: [200, 1, 100, 2, 50, 3] })).rgba], [200, 100, 50, 0]);
  assert.deepEqual([...decodePng(png(1, 1, 16, 2, [0, 200, 1, 100, 2, 50, 3], { trns: [200, 0, 100, 2, 50, 3] })).rgba], [200, 100, 50, 255], '16 bit karşılaştırılır');
  // Adam7 3 × 3 gri: geçiş 1 (0,0) · 4 (2,0) · 5 (0,2) (2,2) · 6 (1,0) (1,2) · 7 satır 1
  const i = decodePng(png(3, 3, 8, 0, [0, 1, 0, 3, 0, 7, 9, 0, 2, 0, 8, 0, 4, 5, 6], { inter: 1 }));
  assert.deepEqual(red(i), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(decodePng(png(2, 2, 8, 2, [0, 1])), null, 'eksik veri');
  assert.equal(decodePng(png(1, 1, 3, 0, [0, 0])), null, 'geçersiz derinlik');
});
const oleDoc = () => {
  const d = new CadDocument(), src = 'data:image/png;base64,' + base64(encodePng(2, 1, new Uint8Array([200, 100, 50, 255, 200, 100, 50, 0]), 4));
  const prim = { t: 'img', ole: true, layer: '0', src, o: [0, 0], u: [10, 0], v: [0, 10], W: 2, H: 1 };
  d.items.set(1, { id: 1, e: { type: 'OLE2FRAME', layer: '0' }, prims: [prim, { t: 'pl', layer: '0', oleFrame: true, pts: [0, 0, 20, 10] }], bbox: [0, 0, 20, 10] }); d.order = [1];
  return d;
};
const O = { window: [0, 0, 20, 10], paper: 'A4', landscape: true, unitMm: 1, scaleN: 1, noFrame: true, lineMm: 0.2 };
test('PNG önizlemeli OLE nesnesi PDF\'te ve önizlemede görünür; siyah-beyazda gridir', async () => {
  const pg = await plotPage(oleDoc(), O);
  assert.equal(pg.images.length, 1); assert.match(pg.content, /\/Im0 Do/); assert.match(pageToSvg(pg), /<image /);
  assert.deepEqual([...unzlibSync(pg.images[0].data)].slice(0, 3), [200, 100, 50]); assert.deepEqual([...unzlibSync(pg.images[0].alpha.data)], [255, 0]);
  assert.match(Buffer.from((await plotPdf(oleDoc(), O)).bytes).toString('latin1'), /\/SMask \d+ 0 R/);
  const g = (await plotPage(oleDoc(), { ...O, mono: true })).images[0]; assert.equal(g.gray, true); assert.equal(unzlibSync(g.data)[0], 124);
});
