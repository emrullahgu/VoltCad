import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { importPdf, importPoints } from '../src/pdfimport.js';
import { CadDocument } from '../src/document.js';
import { plotPdf } from '../src/pdf.js';

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;

test('PDF içe aktarma: kendi PDF çıktımız (gidiş-dönüş, ölçek)', async () => {
  const doc = new CadDocument(); doc.units = 4;
  doc.addEntities('x', [
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 10000, y: 0 } },
    { type: 'CIRCLE', layer: '0', center: { x: 5000, y: 2500 }, radius: 1000 },
    { type: 'TEXT', layer: '0', text: 'PANO TP-1 Şalter', startPoint: { x: 500, y: 4000 }, textHeight: 250, rotation: 0 },
  ]);
  const { bytes } = await plotPdf(doc, { window: [0, 0, 10000, 5000], paper: 'A3', landscape: true, scaleN: 100, mono: true, lineMm: 0.18, useLw: false, title: { project: 'Deneme' } });
  const res = await importPdf(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { scale: 100, units: 4, text: true, fills: true }, pdfjs);
  const types = {}; for (const e of res.entities) types[e.type] = (types[e.type] || 0) + 1;
  console.log('pdf import:', JSON.stringify(types), res.texts, 'yazı');
  // 10 m çizgi 1:100 -> kâğıtta 100 mm -> scale 100 ile 10000 mm geri gelmeli
  const lens = res.entities.filter((e) => e.type === 'LINE').map((e) => Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y));
  assert.ok(lens.some((L) => Math.abs(L - 10000) < 5), 'uzunluklar: ' + lens.slice(0, 10).map((v) => v.toFixed(1)));
  const txt = res.entities.filter((e) => e.type === 'TEXT').map((e) => e.text).join('|');
  assert.ok(/PANO TP-1 Şalter/.test(txt), txt);
  const t = res.entities.find((e) => e.type === 'TEXT' && /PANO/.test(e.text));
  assert.ok(Math.abs(t.textHeight - 250) < 15, 'yazı yüksekliği ' + t.textHeight);
});

test('koordinat içe aktarma', () => {
  const csv = 'No;X;Y;Z;Açıklama\n1;500100,25;4200300,10;12,5;Direk\n2;500150,00;4200320,00;12,8;Trafo\n10.5 20.25\n';
  const r = importPoints(csv, { h: 1 });
  assert.equal(r.count, 3);
  const pts = r.entities.filter((e) => e.type === 'POINT');
  assert.deepStrictEqual(pts.map((p) => [p.position.x, p.position.y]), [[500100.25, 4200300.1], [500150, 4200320], [10.5, 20.25]]);
  assert.ok(r.entities.some((e) => e.type === 'TEXT' && e.text === '1 Direk'));
});
