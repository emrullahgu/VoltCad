// r6: PDF içe aktarmada kırpma yolları (W n), sayfa kutusu ve istenen bölge
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePdf } from './pdf-fixture.js';
import { importPdf2 } from '../src/pdfimport2.js';
import { clipStroke, clipFill, boxOf } from '../src/pdfclip.js';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
const K = 25.4 / 72;
const run = (content, o = {}, page = {}) => importPdf2(makePdf({ pages: [{ w: 200, h: 100, content, ...page }] }), { units: 4, ...o }, pdfjs);
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.03, `${m ?? ''} ${a} ≠ ${b}`);

test('dikdörtgen kırpma: dışarıdaki atılır, kesen kısaltılır, geri yüklemede kalkar', async () => {
  const r = await run('q 50 20 100 60 re W n 0 50 m 200 50 l S 0 5 m 200 5 l S Q 0 95 m 200 95 l S');
  const L = r.entities.filter((e) => e.type === 'LINE').sort((a, b) => a.startPoint.y - b.startPoint.y);
  assert.equal(L.length, 2); assert.equal(r.stats.clipped, 1);
  near(Math.min(L[0].startPoint.x, L[0].endPoint.x), 50 * K); near(Math.max(L[0].startPoint.x, L[0].endPoint.x), 150 * K); near(Math.abs(L[1].startPoint.x - L[1].endPoint.x), 200 * K);
  const all = await run('q 50 20 100 60 re W n 0 50 m 200 50 l S 0 5 m 200 5 l S Q', { clip: false }); assert.equal(all.entities.length, 2);
});
test('iç içe kırpma kesişir; sınırdaki çerçeve ve tam içerideki daire korunur', async () => {
  const c = '60 50 m 60 55.5 55.5 60 50 60 c 44.5 60 40 55.5 40 50 c 40 44.5 44.5 40 50 40 c 55.5 40 60 44.5 60 50 c h S';
  const r = await run(`q 10 10 100 80 re W n 10 10 100 80 re S ${c} q 0 0 30 100 re W n 0 50 m 200 50 l S Q Q`);
  assert.equal(r.entities.filter((e) => e.type === 'CIRCLE').length, 1); assert.equal(r.entities.filter((e) => e.type === 'LWPOLYLINE').length, 1);
  const l = r.entities.find((e) => e.type === 'LINE'); near(Math.abs(l.startPoint.x - l.endPoint.x), 20 * K);
});
test('daire kırpılınca yay kalır; dolgu kutuyla kesilir; yazı kırpma dışında alınmaz', async () => {
  const c = '80 50 m 80 66.57 66.57 80 50 80 c 33.43 80 20 66.57 20 50 c 20 33.43 33.43 20 50 20 c 66.57 20 80 33.43 80 50 c h S';
  const r = await run(`q 50 0 100 100 re W n ${c} 1 0 0 rg 0 0 100 100 re f BT /F1 10 Tf 5 50 Td (gizli) Tj ET BT /F1 10 Tf 100 50 Td (acik) Tj ET Q`);
  const a = r.entities.filter((e) => e.type === 'ARC' || e.type === 'LWPOLYLINE'); assert.equal(a.length, 1);
  if (a[0].type === 'ARC') near(a[0].radius, 30 * K);
  const h = r.entities.find((e) => e.type === 'HATCH').boundaryPaths[0].vertices; near(Math.min(...h.map((p) => p.x)), 50 * K); near(Math.max(...h.map((p) => p.x)), 100 * K);
  assert.deepEqual(r.entities.filter((e) => e.type === 'TEXT').map((e) => e.text), ['acik']);
});
test('sayfa dışı içerik alınmaz; clipBox yalnız istenen bölge; döndürülmüş sayfada da doğru', async () => {
  assert.equal((await run('300 50 m 400 50 l S')).entities.length, 0);
  const r = await run('0 50 m 200 50 l S', { clipBox: [20, 0, 60, 100] }); near(Math.abs(r.entities[0].startPoint.x - r.entities[0].endPoint.x), 40 * K);
  const q = await run('q 0 0 50 100 re W n 0 50 m 200 50 l S Q', {}, { rotate: 90 }); near(Math.abs(q.entities[0].startPoint.y - q.entities[0].endPoint.y), 50 * K);
});
test('saf: eğri parçaları kutuda kalır, kapalı yol başlangıçta bölünmez', () => {
  const sq = [{ start: [5, 5], closed: true, segs: [[5, 5], [20, 5], [20, 8], [5, 8]].map((p, i, a) => ({ t: 'L', p0: p, p3: a[(i + 1) % 4] })) }]; sq[0].segs[3].p3 = sq[0].segs[0].p0;
  const o = clipStroke(sq, [0, 0, 10, 10]); assert.equal(o.length, 1); assert.equal(o[0].segs.length, 3);
  const f = clipFill(sq, [0, 0, 10, 10]); assert.deepEqual(boxOf(f), [5, 5, 10, 8]);
});
