import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseLdt, parseIes, computeGrid, gridField, evalField, isolines, niceLevels, parseLevels, photometryEntities, fmtLux, luminairesFromInserts, pointIlluminance } from '../src/photometry.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ldtText, iesText, G19, C24 } from './photometry-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const iso1000 = () => parseLdt(ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => 100)], flux: 10000 }));

test('ızgara: 4×4 m oda, 1 m aralık → 16 hücre merkezi; ortada izotrop 1000 cd, h = 2 m', () => {
  // E = I·h/(h²+d²)^1,5 : d²=0,5 → 209,513 (4 nokta), d²=2,5 → 120,687 (8), d²=4,5 → 80,705 (4)
  // Eort = (4·209,513 + 8·120,687 + 4·80,705)/16 = 132,898 ; U0 = 80,705/132,898 = 0,6073
  const ring = [0, 0, 4000, 0, 4000, 4000, 0, 4000];
  const r = computeGrid({ ring, lums: [{ x: 2000, y: 2000, a0: 0, s: 1 }], ph: iso1000(), h: 2, MF: 1, toM: 0.001, spacing: 1000 });
  assert.equal(r.n, 16);
  near(r.Emax, 209.51312035156963, 1e-9);
  near(r.Emin, 80.70521653765121, 1e-9);
  near(r.Eavg, 132.89801041866951, 1e-9);
  near(r.U0, 0.6072718190694129, 1e-12);
  near(r.areaM2, 16, 1e-12);
  assert.ok(r.points.every((p) => [500, 1500, 2500, 3500].includes(p.x) && [500, 1500, 2500, 3500].includes(p.y)));
});

test('ızgara: aralık boyuta tam bölünmüyorsa n = ⌈L/p⌉ ve gerçek aralık L/n; çokgen dışı noktalar atlanır', () => {
  const f = gridField([0, 0, 10, 0, 10, 3, 0, 3], 4); // nx = ⌈10/4⌉ = 3 → 3,333 ; ny = 1 → 3
  assert.equal(f.nx, 3); assert.equal(f.ny, 1);
  near(f.sx, 10 / 3); near(f.sy, 3);
  // L biçimli alan: 4×4 kare, sağ üst 2×2 çeyrek eksik → 16 hücreden 12'si içeride
  const L = gridField([0, 0, 4, 0, 4, 2, 2, 2, 2, 4, 0, 4], 1);
  assert.equal([...L.mask].filter(Boolean).length, 12);
  assert.throws(() => gridField([0, 0, 1000, 0, 1000, 1000, 0, 1000], 1), /çok sık/);
});

test('eş aydınlık eğrisi: doğrusal alanda düz çizgi, tepe değerli alanda kapalı eğri', () => {
  // değer = 100·i (i: sütun) → 150 lx düzeyi i = 1,5'te düşey çizgi
  const lin = { nx: 3, ny: 3, sx: 1, sy: 1, ox: 0, oy: 0, values: Float64Array.from({ length: 9 }, (_, k) => 100 * (k % 3)) };
  const [c] = isolines(lin, [150]);
  assert.equal(c.lines.length, 1);
  assert.equal(c.lines[0].closed, false);
  assert.equal(c.lines[0].pts.length, 3);
  assert.ok(c.lines[0].pts.every(([x]) => Math.abs(x - 1.5) < 1e-12));
  // 5×5, merkezde 100, çevrede 0 → 50 düzeyi merkez etrafında kapalı
  const vals = new Float64Array(25);
  vals[12] = 100;
  const [k] = isolines({ nx: 5, ny: 5, sx: 1, sy: 1, ox: 0, oy: 0, values: vals }, [50]);
  assert.equal(k.lines.length, 1);
  assert.equal(k.lines[0].closed, true);
  assert.equal(k.lines[0].pts.length, 4); // (1,5;2) (2;1,5) (2,5;2) (2;2,5)
  assert.ok(k.lines[0].pts.every(([x, y]) => Math.abs(Math.hypot(x - 2, y - 2) - 0.5) < 1e-12));
  // maskeli (NaN) köşesi olan hücre atlanır
  const m = { ...lin, values: Float64Array.from(lin.values) }; m.values[1] = NaN;
  assert.equal(isolines(m, [150])[0].lines[0].pts.length, 2);
});

test('UCS çerçevesi: nokta ve armatürler θ döndürülüp C0 yönü θ kadar kaydırılınca E değişmez; 90°\'de ızgara istatistikleri aynı', () => {
  // asimetrik dağılım (simetri yok): C açısı sonucu etkiler
  const ph = parseIes(iesText({ v: [0, 30, 60, 90], hz: [0, 90, 180, 270, 360], cd: [[900, 800, 500, 0], [900, 500, 200, 0], [900, 300, 100, 0], [900, 600, 300, 0], [900, 800, 500, 0]] }));
  const lums = luminairesFromInserts([
    { type: 'INSERT', insertionPoint: { x: 1500, y: 2000 }, rotation: 0.3, xScale: 1, yScale: 1 },
    { type: 'INSERT', insertionPoint: { x: 4500, y: 1800 }, rotation: 2.1, xScale: -1, yScale: 1 },
  ]);
  const rot = (th) => (x, y) => [x * Math.cos(th) - y * Math.sin(th), x * Math.sin(th) + y * Math.cos(th)];
  const frame = (th) => lums.map((l) => { const [x, y] = rot(th)(l.x, l.y); return { ...l, x, y, a0: l.a0 + th }; });
  const o = { h: 2, MF: 0.8, toM: 0.001 };
  for (const th of [Math.PI / 6, -Math.PI / 2, 2.5]) {
    for (const [px, py] of [[1000, 1000], [3000, 2500], [5200, 400]]) {
      const [qx, qy] = rot(th)(px, py);
      near(pointIlluminance(qx, qy, frame(th), ph, o), pointIlluminance(px, py, lums, ph, o), 1e-9);
    }
  }
  const ring = [0, 0, 6000, 0, 6000, 4000, 0, 4000];
  const a = computeGrid({ ring, lums, ph, spacing: 500, ...o });
  const th = -Math.PI / 2, R = rot(th), rr = [];
  for (let i = 0; i < ring.length; i += 2) rr.push(...R(ring[i], ring[i + 1]));
  const b = computeGrid({ ring: rr, lums: frame(th), ph, spacing: 500, ...o });
  assert.equal(b.n, a.n);
  near(b.Emin, a.Emin, 1e-9); near(b.Eavg, a.Eavg, 1e-9); near(b.Emax, a.Emax, 1e-9);
});

test('düzey yardımcıları', () => {
  assert.deepEqual(niceLevels(80, 210, 5), [100, 150, 200]);
  assert.deepEqual(niceLevels(0, 1000, 5), [200, 400, 600, 800]);
  assert.deepEqual(parseLevels('100; 200 300, 50'), [50, 100, 200, 300]);
  assert.equal(fmtLux(523.4), '523'); assert.equal(fmtLux(7.25), '7,3'); assert.equal(fmtLux(9.96), '10');
});

let hasEzdxf = true;
try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { hasEzdxf = false; }

test('çizim nesneleri → DXF 2004 → ezdxf recover denetimi 0 hata', { skip: !hasEzdxf && 'ezdxf yok' }, () => {
  const ph = iso1000();
  const ring = [0, 0, 6000, 0, 6000, 4000, 0, 4000];
  const lums = luminairesFromInserts([
    { type: 'INSERT', name: 'X', insertionPoint: { x: 1500, y: 2000 }, rotation: 0, xScale: 1, yScale: 1 },
    { type: 'INSERT', name: 'X', insertionPoint: { x: 4500, y: 2000 }, rotation: 0, xScale: 1, yScale: 1 },
  ]);
  const res = computeGrid({ ring, lums, ph, h: 2, MF: 0.8, toM: 0.001, spacing: 500 });
  const fine = evalField(gridField(ring, 250), lums, ph, { h: 2, MF: 0.8, toM: 0.001 });
  const contours = isolines(fine, niceLevels(res.Emin, res.Emax, 4));
  assert.ok(contours.some((c) => c.lines.length));
  const ents = photometryEntities(res, { textHeight: 80, contours, summary: ['Emin = 1 lx', 'Eort = 2 lx'], summaryAt: [0, 4200] });
  assert.equal(ents.filter((e) => e.type === 'TEXT').length >= res.n, true);
  const doc = new CadDocument();
  doc.addLayer('E-AYD-HESAP', '#00ff7f');
  doc.addEntities('Fotometri', ents);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'phot-')), 'phot.dxf');
  fs.writeFileSync(file, writeDxf2004(doc));
  const py = `import ezdxf,sys,json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
msp = doc.modelspace()
c = {}
for e in msp: c[e.dxftype()] = c.get(e.dxftype(), 0) + 1
print(json.dumps({"errors": [str(x.message) for x in auditor.errors], "types": c, "layers": [l.dxf.name for l in doc.layers]}))`;
  const out = JSON.parse(execFileSync('python3', ['-c', py, file]).toString());
  assert.deepEqual(out.errors, []);
  assert.ok(out.layers.includes('E-AYD-HESAP'));
  assert.equal(out.types.TEXT, ents.filter((e) => e.type === 'TEXT').length);
  assert.equal(out.types.LWPOLYLINE, ents.filter((e) => e.type === 'LWPOLYLINE').length);
  assert.equal(out.types.MTEXT, 1);
});
