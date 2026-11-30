// OG/AG koruma koordinasyonu çıktıları: grafik modeli, SVG, çizim nesneleri → DXF 2004 (ezdxf recover denetimi,
// libredwg geri okuma), PDF rapor grafiği, eklenti kayıtları ve elektrik raporu bölümü.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { registry, setHost } from '../src/ext-api.js';
import { exampleState, coordinate, chartModel, chartAxes, chartSvg, chartEntities, drawChartPdf, LAYER } from '../src/mvprot.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

test('grafik modeli: gerilim tabanına indirgeme ve eksen aralığı', () => {
  const st = exampleState();
  const m = chartModel(st);
  assert.equal(m.Ub, 0.4);
  // OG rölesi I> = 3,5 A sek. × 50/5 = 35 A birincil (34,5 kV) → 0,4 kV tabanında 35·34,5/0,4 = 3018,75 A; GT = 1,1 → 3320,6 A'den başlar
  const og = m.curves.find((c) => c.id === st.devices[0].id && !c.dash);
  near(og.pts[0][0], 35 * 1.1 * 34.5 / 0.4, 1e-6);
  // eğri noktası: taban akımı 20 000 A → OG akımı 20000·0,4/34,5 = 231,88 A, M = 6,625 → 0,2·0,14/(6,625^0,02 − 1)
  const p = og.pts.find(([I]) => I > 20000);
  const M = (p[0] * 0.4 / 34.5) / 35;
  near(p[1], 0.2 * 0.14 / (M ** 0.02 - 1), 1e-12);
  // trafo noktaları: ısıl 446,26 A (OG) → 38 490 A tabanında, 2 s ; ani akım 12·Ir1 → 0,1 s
  const th = m.marks.find((k) => k.shape === 'd');
  near(th.I, 38490.018, 1e-2); assert.equal(th.t, 2);
  assert.ok(m.marks.some((k) => k.shape === 'x' && k.t === 0.1));
  assert.ok(m.marks.some((k) => k.shape === 'o')); // Dyn faz-toprak noktası
  assert.equal(m.vlines.length, 2);
  assert.ok(m.I0 <= 63 && m.I1 >= 38490);
  assert.equal(m.T1, 1e4); // MCB 3600 s bandı
  const A = chartAxes(m, 760, 520);
  near(A.X(m.I0), 56, 1e-9); near(A.X(m.I1), 760 - 14, 1e-9);
  near(A.Y(m.T1), 14, 1e-9); near(A.Y(m.T0), 520 - 40, 1e-9);
  assert.equal(chartModel({ ...st, Ubase: '' }).error, 'Gerilim tabanı (kV) girilmedi');
});

test('SVG: tek parça, başlık ve adlar kaçışlı', () => {
  const st = exampleState();
  st.title = 'A<B & "C"';
  st.devices[0].name = '<script>x</script>';
  const svg = chartSvg(chartModel(st), { dark: true });
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(svg.includes('A&lt;B &amp; &quot;C&quot;'));
  assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('0,4 kV tabanında'));
  assert.ok((svg.match(/<polyline /g) || []).length >= 5);
});

test('çizim nesneleri: çerçeve, ızgara, eğriler; DXF 2004 ezdxf denetimi ve libredwg geri okuma', async () => {
  const m = chartModel(exampleState());
  const ents = chartEntities(m, { x: 1000, y: 500, W: 300, H: 200 });
  assert.ok(ents.every((e) => e.layer === LAYER));
  const frame = ents[0];
  assert.equal(frame.type, 'LWPOLYLINE'); assert.equal(frame.flag, 1);
  const xs = frame.vertices.map((v) => v.x), ys = frame.vertices.map((v) => v.y);
  assert.ok(Math.min(...xs) > 1000 && Math.max(...xs) < 1300 && Math.min(...ys) > 500 && Math.max(...ys) < 700);
  for (const e of ents) {
    if (e.type === 'LWPOLYLINE') assert.ok(e.vertices.every((v) => isFinite(v.x) && isFinite(v.y) && v.x >= 1000 - 1e-6 && v.x <= 1300 + 1e-6));
    if (e.type === 'TEXT') assert.ok(e.textHeight > 0 && isFinite(e.startPoint.x));
  }
  const curves = ents.filter((e) => e.type === 'LWPOLYLINE' && e.colorIndex !== 256);
  assert.ok(curves.length >= 5);
  const doc = new CadDocument();
  doc.addLayer(LAYER, '#ffffff');
  doc.addEntities('grafik', ents);
  const dxf = writeDxf2004(doc);
  // libredwg ile geri okuma
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(dxf, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const back = raw.entities.filter((e) => e.layer === LAYER);
  const count = (arr, t) => arr.filter((e) => e.type === t).length;
  for (const t of ['LINE', 'LWPOLYLINE', 'TEXT']) assert.equal(count(back, t), count(ents, t), t);
  assert.ok(back.some((e) => e.type === 'TEXT' && /kV tabanında/.test(e.text)));
  let hasEzdxf = true;
  try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { hasEzdxf = false; }
  if (!hasEzdxf) return;
  const file = path.join(os.tmpdir(), `voltcad-mvprot-${process.pid}.dxf`);
  fs.writeFileSync(file, dxf);
  const py = `import sys,json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
msp = doc.modelspace()
q = msp.query('*[layer=="${LAYER}"]')
c = {}
for e in q: c[e.dxftype()] = c.get(e.dxftype(), 0) + 1
print(json.dumps({"ver": doc.dxfversion, "errors": [str(x.message) for x in auditor.errors], "types": c}))`;
  const res = JSON.parse(execFileSync('python3', ['-c', py, file]).toString());
  fs.rmSync(file, { force: true });
  assert.equal(res.ver, 'AC1018');
  assert.deepEqual(res.errors, []);
  assert.equal(res.types.LWPOLYLINE, count(ents, 'LWPOLYLINE'));
  assert.equal(res.types.TEXT, count(ents, 'TEXT'));
});

test('PDF: rapor grafiği vektörel çizilir', async () => {
  const D = new PdfDoc({ header: 'test' });
  D.heading('Koruma');
  const y0 = D.y;
  drawChartPdf(D, chartModel(exampleState()), { h: 90 });
  assert.ok(D.y < y0 - 90);
  assert.ok(D.ops.some((o) => / RG /.test(o) && / l S Q$/.test(o)));
  const bytes = await D.build();
  assert.equal(String.fromCharCode(...bytes.slice(0, 5)), '%PDF-');
});

test('eklenti: komut, hesap türü, menü ve rapor bölümü kaydı; rapor yalnız işaretliyse yazılır', async () => {
  const before = registry.reportSections.length;
  await import('../src/ext/mvprot.js');
  assert.equal(registry.reportSections.length, before + 1);
  assert.equal(registry.commands.KORUMA, 'mvprot');
  assert.ok(registry.actions.mvprot && registry.tools.mvprotplace);
  assert.ok(registry.calcs.some((c) => c.key === 'mvprot'));
  assert.ok(registry.menu.some((m) => m.kbd === 'KORUMA'));
  const section = registry.reportSections[before];
  const proj = { list: [], ext: {} };
  setHost({ project: () => proj });
  const D = new PdfDoc({});
  const nOps = () => D.pages.reduce((s, p) => s + p.length, 0);
  const n0 = nOps();
  section(D, { issues: [] });
  assert.equal(nOps(), n0); // veri yok → yazılmaz
  proj.ext.mvprot = { ...exampleState(), report: true };
  // OG I>> ani akımın altına alınır → mıknatıslanma kontrolü sağlanmaz ve sonuç listesine eklenir
  proj.ext.mvprot.devices[0].ph.I2.Is = 30; // 30 A sek. × 10 = 300 A < 321 A
  const issues = [];
  section(D, { issues });
  assert.ok(nOps() > n0 + 50);
  assert.ok(issues.some((t) => /TR1 Mıknatıslanma/.test(t)), JSON.stringify(issues));
  // koordinasyon: OG I>> = 300 A, LV 3 faz arızasında OG 446 A → 0,05 s; AG ana 0,2 s → Δt < 0 → uygunsuz
  assert.ok(issues.some((t) => /OG trafo fideri → AG ana kesici rölesi, Ik maks: t_üst − t_alt = /.test(t)), JSON.stringify(issues));
  const bytes = await D.build();
  assert.ok(bytes.length > 2000);
  setHost(null);
  const c = coordinate(proj.ext.mvprot);
  assert.equal(c.pairs[0].sugg.blocked[0].stage, 'I>>');
});
