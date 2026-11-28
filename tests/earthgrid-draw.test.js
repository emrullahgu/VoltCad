// Topraklama ağı çizimi: dikdörtgen çerçevesi, çubuk yerleşimi, varlık üretimi, DXF 2004 (ezdxf denetimi) ve rapor bölümü
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { rectFrame, entityRectFrame, rodPositions, gridLayout, gridEntities, ieee80, LAYER, NOTE_LAYER, ROD_BLOCK } from '../src/earthgrid.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ensureSymbolBlock, countBlocks } from '../src/symbols.js';
import { registry, setHost } from '../src/ext-api.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const V = (pts) => pts.map(([x, y]) => ({ x, y, bulge: 0 }));

test('rectFrame: eksene hizalı, ters yönlü ve döndürülmüş dikdörtgen', () => {
  const a = rectFrame(V([[10, 20], [80, 20], [80, 70], [10, 70]]));
  assert.deepEqual(a.o, [10, 20]); near(a.Lx, 70); near(a.Ly, 50); near(a.angle, 0);
  const b = rectFrame(V([[10, 20], [10, 70], [80, 70], [80, 20], [10, 20]])); // saat yönü + kapanış noktası
  near(b.o[0], 10); near(b.o[1], 20); near(b.Lx, 70); near(b.Ly, 50); near(b.angle, 0);
  const c30 = Math.cos(Math.PI / 6), s30 = Math.sin(Math.PI / 6);
  const p1 = [70 * c30, 70 * s30], p3 = [-50 * s30, 50 * c30];
  const c = rectFrame(V([[0, 0], p1, [p1[0] + p3[0], p1[1] + p3[1]], p3]));
  near(c.Lx, 70, 1e-9); near(c.Ly, 50, 1e-9); near(c.angle, Math.PI / 6, 1e-12); near(c.o[0], 0, 1e-9); near(c.o[1], 0, 1e-9);
  near(c.ux[0], c30, 1e-12); near(c.uy[0], -s30, 1e-12);
  assert.equal(rectFrame(V([[0, 0], [10, 0], [12, 5], [2, 5]])), null); // paralelkenar
  assert.equal(rectFrame([{ x: 0, y: 0, bulge: 0.3 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 5 }]), null); // yay
  assert.equal(rectFrame(V([[0, 0], [10, 0], [10, 5]])), null);
});

test('rectFrame başvuru yönü (UCS): Lx UCS +X kenarına göre seçilir', () => {
  // 60° döndürülmüş 40 × 20 dikdörtgen: dünya +X'e en yakın kenar −30° (20 m'lik kenar), UCS 60° ile 40 m'lik kenar
  const a = Math.PI / 3, c = Math.cos(a), s = Math.sin(a);
  const P = (x, y) => [x * c - y * s, x * s + y * c];
  const pts = V([P(0, 0), P(40, 0), P(40, 20), P(0, 20)]);
  const w = rectFrame(pts);
  near(w.Lx, 20, 1e-9); near(w.Ly, 40, 1e-9); near(w.angle, -Math.PI / 6, 1e-12);
  const u = rectFrame(pts, [c, s]);
  near(u.Lx, 40, 1e-9); near(u.Ly, 20, 1e-9); near(u.angle, a, 1e-12); near(u.o[0], 0, 1e-9); near(u.o[1], 0, 1e-9);
  // başvuru sıfırsa dünya +X
  near(rectFrame(pts, [0, 0]).angle, -Math.PI / 6, 1e-12);
});

test('entityRectFrame: kapalı LWPOLYLINE / POLYLINE2D, OCS −Z aynalı polyline dünya koordinatına çevrilir', () => {
  const lw = { type: 'LWPOLYLINE', flag: 1, vertices: V([[10, 20], [80, 20], [80, 70], [10, 70]]) };
  const f = entityRectFrame(lw);
  assert.deepEqual(f.o, [10, 20]); near(f.Lx, 70); near(f.Ly, 50);
  assert.equal(entityRectFrame({ ...lw, flag: 0 }), null); // açık, 4 köşe
  assert.equal(entityRectFrame({ type: 'LINE' }), null);
  assert.equal(entityRectFrame(null), null);
  // OCS (0,0,−1): dünya x = −OCS x → dünya [200..240] × [0..20]
  const m = entityRectFrame({ type: 'LWPOLYLINE', flag: 1, extrusionDirection: { x: 0, y: 0, z: -1 }, vertices: V([[-200, 0], [-240, 0], [-240, 20], [-200, 20]]) });
  near(m.o[0], 200); near(m.o[1], 0); near(m.Lx, 40); near(m.Ly, 20); near(m.angle, 0);
  // POLYLINE2D: spline çerçeve köşeleri (flag 16) yok sayılır
  const p2 = entityRectFrame({ type: 'POLYLINE2D', flag: 1, vertices: [...V([[0, 0], [30, 0], [30, 10], [0, 10]]), { x: 5, y: 5, flag: 16 }] });
  near(p2.Lx, 30); near(p2.Ly, 10);
});

test('çubuk yerleşimi: köşeler + çevre, iç bölge, yer yetmezliği', () => {
  const g = gridLayout({ Lx: 70, Ly: 70, D: 7 }); // 11 × 11 düğüm
  const p = rodPositions(g, 20, 'perimeter');
  assert.equal(p.placed, 20);
  const keys = new Set(p.nodes.map(String));
  assert.equal(keys.size, 20);
  for (const c of ['0,0', '10,10', '10,0', '0,10']) assert.ok(keys.has(c), c);
  assert.ok(p.nodes.every(([i, j]) => i === 0 || j === 0 || i === 10 || j === 10));
  near(p.pts[1][0], 70); near(p.pts[1][1], 70);
  const q = rodPositions(g, 7, 'interior');
  assert.equal(q.placed, 7); assert.equal(new Set(q.nodes.map(String)).size, 7);
  assert.ok(q.nodes.every(([i, j]) => i > 0 && j > 0 && i < 10 && j < 10));
  // 3 × 3 düğümlü ağ: çevrede 8, içte 1 düğüm → 10 çubuk sığmaz
  const s = gridLayout({ Lx: 10, Ly: 10, mode: 'N', nX: 3, nY: 3 });
  assert.equal(rodPositions(s, 10, 'perimeter').placed, 9);
  assert.equal(rodPositions(s, 2, 'interior').placed, 1);
  assert.ok(ieee80({ rho: 100, Lx: 10, Ly: 10, mode: 'N', nX: 3, nY: 3, h: 0.5, d: 0.01, nR: 10, Lr: 3, IG: 100, ts: 0.5 }).warnings.some((w) => w.includes('yalnız 9')));
  assert.equal(rodPositions(g, 0).placed, 0);
});

const SQ = { rho: 400, rhoS: 2500, hs: 0.102, Lx: 70, Ly: 70, mode: 'D', D: 7, h: 0.5, d: 0.01, nR: 20, Lr: 7.5, rodPlace: 'perimeter', igMode: 'direct', IG: 1908, tf: 0.5, ts: 0.5, weight: 70 };

test('gridEntities: mm çiziminde iletkenler, çubuklar ve not', () => {
  const toM = 0.001;
  const frame = rectFrame(V([[1000, 2000], [71000, 2000], [71000, 72000], [1000, 72000]]));
  const r = ieee80({ ...SQ, Lx: frame.Lx * toM, Ly: frame.Ly * toM });
  const { ents, lines, rods } = gridEntities(frame, r, { toM });
  assert.equal(lines, 22); assert.equal(rods, 20);
  const L = ents.filter((e) => e.type === 'LINE'), I = ents.filter((e) => e.type === 'INSERT'), M = ents.filter((e) => e.type === 'MTEXT');
  assert.equal(L.length, 22); assert.equal(I.length, 20); assert.equal(M.length, 1);
  assert.ok([...L, ...I].every((e) => e.layer === LAYER)); assert.equal(M[0].layer, NOTE_LAYER);
  assert.deepEqual([L[0].startPoint.x, L[0].startPoint.y, L[0].endPoint.x, L[0].endPoint.y], [1000, 2000, 71000, 2000]);
  near(L[11].startPoint.x, 1000); near(L[11].endPoint.y, 72000); // ilk y'ye paralel iletken
  near(L[12].startPoint.x, 8000, 1e-6); // D = 7 m = 7000 mm
  // toplam iletken boyu = LC
  const len = L.reduce((s, e) => s + Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y), 0);
  near(len * toM, r.g.LC, 1e-6);
  for (const e of I) { assert.equal(e.name, ROD_BLOCK); near(e.xScale, 7000 / 3, 1e-6); } // sembol boyu min(3, max(0,4, 7/3)) m
  assert.ok(I.every((e) => e.insertionPoint.x >= 1000 - 1e-6 && e.insertionPoint.x <= 71000 + 1e-6 && e.insertionPoint.y >= 2000 - 1e-6 && e.insertionPoint.y <= 72000 + 1e-6));
  assert.match(M[0].text, /Rg = 2,75 Ω/);
  assert.equal(gridEntities(frame, r, { toM, note: false }).ents.length, 42);
});

let hasEzdxf = true;
try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { hasEzdxf = false; }

test('DXF 2004: döndürülmüş ağ ezdxf recover denetiminden hatasız geçer', { skip: !hasEzdxf && 'ezdxf yok' }, () => {
  const doc = new CadDocument();
  const a = Math.PI / 9, c = Math.cos(a), s = Math.sin(a);
  const P = (x, y) => [5000 + x * c - y * s, 3000 + x * s + y * c];
  const rect = [P(0, 0), P(60000, 0), P(60000, 40000), P(0, 40000)];
  doc.addEntities('dikdörtgen', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, constantWidth: 0, vertices: V(rect) }]);
  const frame = rectFrame(V(rect));
  const r = ieee80({ ...SQ, Lx: frame.Lx / 1000, Ly: frame.Ly / 1000, mode: 'N', nX: 5, nY: 11, nR: 12 });
  ensureSymbolBlock(doc, ROD_BLOCK);
  doc.addLayer(LAYER, '#00ff00'); doc.addLayer(NOTE_LAYER, '#00ff7f');
  const out = gridEntities(frame, r, { toM: 0.001 });
  doc.addEntities('ağ', out.ents);
  assert.equal(countBlocks(doc).find((b) => b.name === ROD_BLOCK)?.count, 12);
  const file = path.join(os.tmpdir(), `voltcad-earthgrid-${process.pid}.dxf`);
  fs.writeFileSync(file, writeDxf2004(doc));
  const py = `import sys,json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
msp = doc.modelspace()
c = {}
for e in msp: c[e.dxftype()] = c.get(e.dxftype(), 0) + 1
print(json.dumps({"ver": doc.dxfversion, "errors": [str(x.message) for x in auditor.errors], "types": c,
  "layers": [l.dxf.name for l in doc.layers], "grid": len(msp.query('LINE[layer=="${LAYER}"]')), "rods": len(msp.query('INSERT[name=="${ROD_BLOCK}"]')),
  "mtext": [e.plain_text() for e in msp.query("MTEXT")]}))`;
  const res = JSON.parse(execFileSync('python3', ['-c', py, file]).toString());
  fs.rmSync(file, { force: true });
  assert.equal(res.ver, 'AC1018');
  assert.deepEqual(res.errors, []);
  assert.equal(res.grid, 16); assert.equal(res.rods, 12);
  assert.ok(res.layers.includes(LAYER) && res.layers.includes(NOTE_LAYER));
  assert.ok(res.mtext.some((t) => t.includes('TOPRAKLAMA AĞI') && t.includes('Ω')), JSON.stringify(res.mtext));
});

test('rapor bölümü: yalnız "rapora ekle" işaretliyse yazar, uygunsuzluğu sonuç listesine ekler', async () => {
  const before = registry.reportSections.length;
  const ext = await import('../src/ext/earthgrid.js');
  assert.equal(registry.reportSections.length, before + 1);
  assert.ok(registry.calcs.some((c) => c.key === 'ieee80'));
  assert.equal(registry.commands.TOPRAKAG, 'earthgrid');
  const section = registry.reportSections[before];
  const proj = { list: [], ext: {} };
  setHost({ project: () => proj });
  const rec = () => { const log = []; return { log, heading: (t) => log.push(['h', t]), para: (t, pt, o) => log.push(['p', t, o?.color]), kv: (p) => log.push(['kv', p]), table: (c, rows) => log.push(['t', rows]), space() {} }; };
  let D = rec(); section(D, { issues: [] });
  assert.equal(D.log.length, 0); // durum yok → bölüm yazılmaz
  proj.ext.earthgrid = { ...ext.DEFAULTS, report: false };
  section(D, { issues: [] }); assert.equal(D.log.length, 0);
  proj.ext.earthgrid.report = true; // varsayılan örnek: 50 kg ölçütüyle Em > Edokunma
  const issues = [];
  D = rec(); section(D, { issues, f: (v, d = 2) => (+v).toLocaleString('tr-TR', { maximumFractionDigits: d }) });
  assert.match(D.log[0][1], /IEEE Std 80-2013/);
  const table = D.log.find((x) => x[0] === 't')[1];
  assert.ok(table.some((row) => Array.isArray(row) && row[0] === 'Rg' && row[3] === '(52)'));
  assert.ok(table.some((row) => Array.isArray(row) && row[0] === 'Em' && row[3] === ''));
  assert.ok(D.log.some((x) => x[0] === 'p' && /^Em = 749,1 V > Edokunma,50 = 621 V/.test(x[1])), JSON.stringify(D.log.filter((x) => x[0] === 'p')));
  assert.equal(issues.length, 1); assert.match(issues[0], /Em = 749,1 V > Edokunma,50/);
  // 70 kg ölçütüyle uygun → sonuç listesine eklenmez
  proj.ext.earthgrid.weight = 70;
  const issues2 = []; section(rec(), { issues: issues2 }); assert.equal(issues2.length, 0);
  // hatalı girdi
  proj.ext.earthgrid.rho = 0;
  const issues3 = []; D = rec(); section(D, { issues: issues3 }); assert.equal(issues3.length, 1); assert.match(D.log[1][1], /Hesap yapılamadı/);
  setHost(null);
});
