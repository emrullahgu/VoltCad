import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert';
import fs from 'node:fs';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { plotPdf, hatchSegments } from '../src/pdf.js';
import { writeDxf, earClip } from '../src/dxfwriter.js';
import { voltageDrop, minSection } from '../src/calc.js';
import { hasPdfinfo, pdfPageInfo, tmpFile } from './_env.js';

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
  fs.writeFileSync(tmpFile('voltcad-test.pdf'), bytes);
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

test('PDF: pafta (layout) 1:1 ve 1:50 model penceresi', async () => {
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = fs.readFileSync('samples/layout_test.dxf');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr));
  const doc = new CadDocument();
  doc.load({ header: db.header, layers: db.tables.LAYER.entries, blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities, handle: b.handle })), entities: db.entities, layouts: db.objects.LAYOUT.map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })) }, 'x');
  assert.equal(doc.items.size, 4);
  assert.equal(doc.layouts.length, 1);
  const L = doc.layouts[0];
  assert.equal(L.viewports.length, 2);
  const { bytes } = await plotPdf(doc.paperDoc(L), { layout: { viewports: L.viewports, modelDoc: doc }, window: [0, 0, 420, 297], paper: 'A3', landscape: true, scaleN: 1, margin: 0, noFrame: true, mono: true, lineMm: 0.2, useLw: false, title: null });
  fs.writeFileSync(tmpFile('pafta-test.pdf'), bytes);
  // 1:50 pencerede 10 m duvar -> 200 mm = 566.93 pt; pencere merkezi (215,165) mm, görünüm merkezi (5000,3000)
  // duvar sol alt köşesi: x = 215 + (0-5000)*0.02 = 115 mm -> 325.984 pt ; y = 165 + (0-3000)*0.02 = 105 mm -> 297.638 pt
  const raw = await import('node:zlib').then((z) => { const s = Buffer.from(bytes).toString('latin1'); const a = s.indexOf('stream\n') + 7, b = s.indexOf('\nendstream'); return z.inflateSync(Buffer.from(s.slice(a, b), 'latin1')).toString('latin1'); });
  assert.ok(raw.includes('325.984 297.638 m'), 'duvar köşesi 1:50 ölçekte beklenen konumda olmalı');
});

test('PDF: çok sayfalı (PUBLISH)', async (t) => {
  const { plotPdfMulti } = await import('../src/pdf.js');
  const doc = demoDoc();
  const base = { window: [0, 0, 10000, 5000], mono: true, lineMm: 0.18, useLw: false };
  const bytes = await plotPdfMulti([{ doc, opts: { ...base, paper: 'A3', landscape: true, scaleN: 100, title: { drawing: 'S1' } } }, { doc, opts: { ...base, paper: 'A4', landscape: false, scaleN: null, title: { drawing: 'S2' } } }], 'Set');
  // poppler'dan bağımsız: sayfa ağacını saf JS ile oku (/Count + her sayfanın /MediaBox'ı)
  const pi = pdfPageInfo(bytes);
  assert.equal(pi.count, 2, JSON.stringify(pi));
  assert.equal(pi.pages.length, 2, JSON.stringify(pi));
  assert.ok(Math.abs(pi.pages[0].w - 1190.55) < 0.01 && Math.abs(pi.pages[0].h - 841.89) < 0.01, JSON.stringify(pi.pages[0])); // A3 yatay
  assert.ok(Math.abs(pi.pages[1].w - 595.28) < 0.01 && Math.abs(pi.pages[1].h - 841.89) < 0.01, JSON.stringify(pi.pages[1])); // A4 dikey
  const file = tmpFile('multi.pdf');
  fs.writeFileSync(file, bytes);
  // bağımsız denetim (poppler pdfinfo): varsa dosyanın gerçek bir PDF okuyucusunca da 2 sayfa okunduğunu doğrula
  if (!hasPdfinfo()) { t.skip('pdfinfo yok (saf JS sayfa denetimi geçti)'); return; }
  const info = execFileSync('pdfinfo', ['-f', '1', '-l', '2', file]).toString();
  assert.ok(/Pages:\s+2/.test(info), info);
  assert.ok(/Page\s+1 size:\s+1190.55 x 841.89/.test(info) && /Page\s+2 size:\s+595.2\d* x 841.89/.test(info), info);
});

test('topraklama ve ısıl dayanım', async () => {
  const { rodResistance, meshResistance, thermalMinSection, K_THERMAL } = await import('../src/calc.js');
  // ρ=100 Ω·m, L=1.5 m, d=0.0254 m  ->  100/(2π·1.5)·ln(4·1.5/0.0254) = 58.0 Ω
  assert.ok(Math.abs(rodResistance(100, 1.5, 0.0254) - (100 / (2 * Math.PI * 1.5)) * Math.log(6 / 0.0254)) < 1e-12);
  assert.ok(Math.abs(rodResistance(100, 1.5, 0.0254) - 57.97) < 0.05);
  assert.ok(Math.abs(meshResistance(100, 400, 200) - (25 * Math.sqrt(Math.PI / 400) + 0.5)) < 1e-12);
  // 10 kA, 0.1 s, Cu-PVC (k=115): S ≥ 10000·√0.1/115 = 27.5 mm²
  assert.ok(Math.abs(thermalMinSection(10, 0.1, K_THERMAL['Cu-PVC']) - 27.497) < 0.01);
});
