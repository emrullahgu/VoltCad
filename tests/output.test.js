import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { plotPdf, hatchSegments } from '../src/pdf.js';
import { writeDxf, earClip } from '../src/dxfwriter.js';
import { voltageDrop, minSection } from '../src/calc.js';

function demoDoc() {
  const doc = new CadDocument();
  doc.units = 4; // mm
  doc.addEntities('x', [
    { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[0, 0], [10000, 0], [10000, 5000], [0, 5000]].map(([x, y]) => ({ x, y, bulge: 0 })) },
    { type: 'TEXT', layer: '0', text: 'ŞALT PANOSU ĞÜİıöç Ø16 ±%3', startPoint: { x: 500, y: 2500 }, textHeight: 250, rotation: 0 },
    { type: 'HATCH', layer: '0', patternName: 'ANSI31', solidFill: 0, boundaryPaths: [{ boundaryPathTypeFlag: 3, isClosed: true, vertices: [[6000, 1000], [9000, 1000], [9000, 4000], [6000, 4000]].map(([x, y]) => ({ x, y, bulge: 0 })) }],
      definitionLines: [{ angle: Math.PI / 4, base: { x: 0, y: 0 }, offset: { x: -Math.SQRT1_2 * 300, y: Math.SQRT1_2 * 300 } }] },
    { type: 'HATCH', layer: '0', patternName: 'SOLID', solidFill: 1, boundaryPaths: [{ boundaryPathTypeFlag: 3, isClosed: true, vertices: [[1000, 3500], [2000, 3500], [2000, 4500], [1500, 4800], [1000, 4500]].map(([x, y]) => ({ x, y, bulge: 0 })) }], definitionLines: [] },
  ]);
  return doc;
}

test('PDF: 1:100 A3 yatay — boyut ve Türkçe metin', async () => {
  const doc = demoDoc();
  const { bytes, scaleText } = await plotPdf(doc, { window: [0, 0, 10000, 5000], paper: 'A3', landscape: true, scaleN: 100, mono: true, lineMm: 0.18, useLw: false, title: { project: 'Deneme Şantiyesi', drawing: 'Aydınlatma', date: '01.01.2026' } });
  assert.equal(scaleText, '1:100');
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 2000));
  assert.ok(head.startsWith('%PDF-1.4'));
  assert.ok(/MediaBox \[0 0 1190\.551 841\.89\]/.test(new TextDecoder('latin1').decode(bytes)));
  fs.writeFileSync('/tmp/voltcad-test.pdf', bytes);
});

test('tarama: desen çizgileri sınır içinde', () => {
  const p = { rings: [[0, 0, 10, 0, 10, 10, 0, 10]], lines: [{ angle: 0, base: { x: 0, y: 0 }, offset: { x: 0, y: 1 } }] };
  const segs = hatchSegments(p);
  assert.ok(segs.length >= 9 && segs.every(([ax, , bx]) => Math.min(ax, bx) >= -1e-9 && Math.max(ax, bx) <= 10 + 1e-9));
});

test('üçgenleme: içbükey beşgen', () => {
  const tris = earClip([0, 0, 4, 0, 4, 4, 2, 1, 0, 4]);
  const area = tris.reduce((s, [a, b, c]) => s + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2, 0);
  assert.ok(Math.abs(area - 10) < 1e-9, 'alan ' + area);
});

test('DXF: tarama çizgi ve SOLID olarak yazılır', () => {
  const txt = writeDxf(demoDoc());
  const lines = (txt.match(/\r\n  0\r\nLINE\r\n/g) || []).length, solids = (txt.match(/\r\n  0\r\nSOLID\r\n/g) || []).length;
  assert.ok(lines > 10, 'LINE ' + lines);
  assert.ok(solids >= 3, 'SOLID ' + solids);
});

test('gerilim düşümü: klasik formül ile karşılaştırma', () => {
  // 3F, 10 kW, 50 m, 4 mm² Cu, x=0 -> %e = 100·P·L/(k·S·U²)
  const r = voltageDrop({ phase: 3, U: 400, P: 10, cosphi: 0.9, L: 50, S: 4, mat: 'Cu', x: 0 });
  assert.ok(Math.abs(r.pct - (100 * 10000 * 50) / (56 * 4 * 400 * 400)) < 1e-9);
  const r1 = voltageDrop({ phase: 1, U: 230, P: 2, cosphi: 1, L: 30, S: 2.5, mat: 'Cu', x: 0 });
  assert.ok(Math.abs(r1.pct - (200 * 2000 * 30) / (56 * 2.5 * 230 * 230)) < 1e-9);
  assert.equal(minSection({ phase: 3, U: 400, P: 10, cosphi: 0.9, L: 50, mat: 'Cu', x: 0 }, 1.5), 4);
});
