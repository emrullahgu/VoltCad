// r6 ikinci denetim: ek açıklama kırpması, XDATA'ya sığmayan katman listesi, içe aktarmada açılan gizli katman, dış referanstaki altlık.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from './raster-fixture.js';
import { underlayDxf, makePdf } from './pdf-fixture.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { forkWrite, writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { makePdfUnderlay, isPdfUnderlay, packLay, unpackLay } from '../src/raster/pdfunder.js';
import { adoptXrefUnderlays } from '../src/raster/pdfxref.js';
import { cornerRing } from '../src/raster/image.js';
import { buildXrefContent, attachXref } from '../src/xref.js';
import '../src/ext/xref.js'; // referans içeriğini yazımda boşaltan kanca
import { saveReport } from '../src/lossreport.js';
import { importPdf2 } from '../src/pdfimport2.js';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
const unders = (d) => [...d.items.values()].map((i) => i.e).filter(isPdfUnderlay);
const dwg = (d) => { const w = X.quiet(() => writeDwgFromDxf(X.quiet(() => writeDxf2004(d, DWG_DXF_OPTS)), { lib: X.lib })); assert.ok(w.check.ok); return w.bytes; };

test('içe aktarma: sayfa içeriğinin kapatılmamış kırpması ek açıklamayı (işaretleme) silmez', async () => {
  const s = Buffer.from(makePdf({ pages: [{ w: 200, h: 100, content: '0 0 50 50 re W n 0 25 m 200 25 l S' }] })).toString('latin1');
  const ap = '90 0 obj\n<< /Type /XObject /Subtype /Form /BBox [0 0 50 30] /Length 20 >>\nstream\n1 w 5 5 40 20 re S \nendstream\nendobj\n';
  const t = s.replace('/MediaBox', '/Annots [<< /Type /Annot /Subtype /Square /Rect [100 60 150 90] /F 4 /AP << /N 90 0 R >> >>] /MediaBox').replace('xref\n', () => ap + 'xref\n').replace(/startxref\n\d+/, 'startxref\n1');
  const r = await importPdf2(new Uint8Array(Buffer.from(t, 'latin1')), { units: 4, scale: 72 / 25.4 }, pdfjs), p = r.entities.find((e) => e.type === 'LWPOLYLINE'), l = r.entities.find((e) => e.type === 'LINE');
  assert.ok(p, 'işaretleme dikdörtgeni'); assert.deepEqual(p.vertices.map((v) => Math.round(v.x)).sort((a, b) => a - b), [105, 105, 145, 145]);
  assert.ok(Math.abs(Math.abs(l.startPoint.x - l.endPoint.x) - 50) < 0.1, 'sayfa çizgisi yine kırpılır');
});

test('içe aktarma: altlıkta açılmış (PDF\'te gizli) katman çizimde de açık gelir', async () => {
  const pdf = makePdf({ pages: [{ content: '/OC /oc1 BDC 0 0 m 50 50 l S EMC' }], ocgs: [{ name: 'Tavan', off: true }] }), off = async (o) => (await importPdf2(pdf, { units: 4, layerMode: 'ocg', ...o }, pdfjs)).layers.find((l) => /Tavan/.test(l.name)).off;
  assert.equal(await off({}), true); assert.equal(await off({ ocgShow: ['Tavan'] }), false);
});

test('yüzlerce kapalı PDF katmanı: XDATA 16 KB\'ı aşmaz, DXF ve DWG kaydında hiçbiri kaybolmaz; sığmayan raporlanır', () => {
  const lay = Array.from({ length: 500 }, (_, i) => `${i % 7 ? '-' : '+'}A-MİMARİ|Kapı ve pencere ${i}${i % 100 ? "" : "😀"}`), d = X.open(underlayDxf()), it = [...d.items.values()].find((i) => isPdfUnderlay(i.e));
  assert.deepEqual(unpackLay(packLay(lay)).sort(), [...lay].sort()); assert.equal(packLay(['-B', '+A']).join(), '-B,+A');
  d.modifyIds('x', [it.id], (e) => { e._und = { ...e._und, lay }; });
  for (const patch of [true, false]) {
    const o = writeDxf2004(d, { patch }), xd = X.recsOf(o).find((r) => r.type === 'PDFUNDERLAY').P.filter((p) => p[0] === 1000);
    assert.ok(xd.reduce((n, p) => n + p[1].length + 3, 0) < 16383); assert.deepEqual([...unders(X.open(o))[0]._und.lay].sort(), [...lay].sort());
  }
  assert.deepEqual([...unders(X.open(dwg(d), 'a.dwg'))[0]._und.lay].sort(), [...lay].sort());
  assert.equal(saveReport(d).kept.PDFUNDERLAY, 2);
  d.modifyIds('x', [it.id], (e) => { e._und = { ...e._und, lay: Array.from({ length: 900 }, (_, i) => `-${(i * 7919).toString(36)} ${'şğı'.repeat(8)}`) }; });
  assert.equal(saveReport(d).converted.PDFUNDERLAY, 1);
});

test('dış referanstaki PDF altlığı görünür: DXF, DWG ve VoltCAD\'in R2000 çerçevesi; blok içi de', async () => {
  const f = await (await import('../public/wasm/libredwg-write.mjs')).default({ locateFile: () => new URL('../public/wasm/libredwg-write.wasm', import.meta.url).href, print() {}, printErr() {} });
  const src = X.open(underlayDxf()); src.blocks.set('ALT', { name: 'ALT', basePoint: { x: 0, y: 0, z: 0 }, entities: [makePdfUnderlay({ path: 'b.pdf', key: 'b - 1', wpt: 10, hpt: 10, x: 0, y: 0, scale: 1 })] });
  src.addEntities('e', [{ type: 'INSERT', layer: '0', name: 'ALT', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const want = unders(src).map((e) => cornerRing(e).slice(0, 2));
  for (const [name, data, blk] of [['a.dxf', writeDxf2004(src), 1], ['a.dwg', dwg(src), 1], ['b.dwg', X.quiet(() => forkWrite(f, underlayDxf({ ver: 'AC1015' }), { keep: ['PDFUNDERLAY'] })).bytes, 0]]) {
    const db = X.parse(data, name); assert.equal(adoptXrefUnderlays(db), 2 + blk, name); assert.equal(adoptXrefUnderlays(db), 0, 'ikinci çağrı yinelemez');
    const host = new CadDocument(), c = buildXrefContent(db, 'REF', { doc: host }), us = c.entities.filter(isPdfUnderlay);
    assert.deepEqual(us.map((e) => cornerRing(e).slice(0, 2)), want, name); assert.deepEqual(us.map((e) => [e._idef.path, e._idef.page, e._idef.h0, e.layer]), [['.\\pdf\\plan.pdf', '1', undefined, '0'], ['.\\pdf\\plan.pdf', '2', undefined, '0']]);
    if (blk) assert.equal(c.blocks.find((b) => b.name === 'REF|ALT').entities[0]._idef.path, 'b.pdf');
    attachXref(host, 'REF', c, { path: name });
    const o = writeDxf2004(host); assert.equal(X.recsOf(o).filter((r) => r.type === 'PDFUNDERLAY').length, 0, 'referans içeriği ana dosyaya yazılmaz');
  }
});
test('eğilmiş altlık DXF\'te aynen gösterilemez: kayıt raporu "dönüştürülür" der', () => {
  const d = new CadDocument(), e = makePdfUnderlay({ path: 'a.pdf', key: 'a - 1', wpt: 100, hpt: 50, x: 0, y: 0, scale: 72, rotation: 0.5 });
  const [id] = d.addEntities('x', [e]); assert.equal(saveReport(d).kept.PDFUNDERLAY, 1);
  d.transformIds('x', [id], [2, 0, 0, 1, 0, 0]); assert.equal(saveReport(d).converted.PDFUNDERLAY, 1);
});
