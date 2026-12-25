// rc.5 geometri ve aydınlatma düzeltmeleri: bağımsız başvuruyla bulunan farklar (elle hesap karşılıklarıyla)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cizim } from './_senaryo.js';
import { massProps } from '../src/region.js';
import { flattenLoop, flatArea, horizontalSurface, inclinedSurface, surfaceGrid, loopsArea } from '../src/light/calcsurf.js';
import { typeRecord, ringAreaFlat } from '../src/light/lightreport.js';
import { ratedFlux } from '../src/light/emergency.js';
import { parseLdt, ringArea } from '../src/photometry.js';
import { polyArea } from '../src/gripedit.js';
import { signedArea, ringCentroid } from '../src/light/room.js';
import { registry, setHost } from '../src/ext-api.js';
import { examplePanel } from '../src/panel.js';
import { CadDocument } from '../src/document.js';
import { ldtText, G19 } from './photometry-fixtures.js';

const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${msg} ${a} ≠ ${b}`);

test('-ARRAY Polar, döndürerek: kopyalar seçilen merkezin çevresinde (Evet ve varsayılan)', () => {
  for (const yanit of ['Y', '']) {
    const c = cizim().go('C', '110,100', '2', '-ARRAY', 'L', '', 'P', '100,100', '4', '', yanit);
    assert.deepEqual(c.all('CIRCLE').map((e) => [Math.round(e.center.x * 1e6) / 1e6, Math.round(e.center.y * 1e6) / 1e6]), [[110, 100], [100, 110], [90, 100], [100, 90]]);
  }
  const w = cizim().go('L', '110,100', '120,100', '', '-ARRAY', 'L', '', 'P', '100,100', '2', '90', 'Y').all('LINE')[1];
  near(w.startPoint.x, 100, 1e-9); near(w.startPoint.y, 110, 1e-9); near(w.endPoint.x, 100, 1e-9); near(w.endPoint.y, 120, 1e-9);
});

test('MASSPROP: düze yakın yaylı kenar (b·h³/12 = 8 333 333,3)', () => {
  const kare = (b, yer = 1) => [[0, 0], [100, 0], [100, 100], [0, 100]].map(([x, y], i) => ({ x, y, b: i === yer ? b : 0 }));
  for (const b of [1e-9, 1e-8, 1e-7, 1e-6, 1e-5, 1e-4, 1e-3]) for (const s of [1, -1]) for (const yer of [0, 1, 2, 3]) {
    const m = massProps([kare(s * b, yer)]);
    // birinci mertebe: kesme alanı ≈ ⅔·c²·b/2, kenardaki şerit
    near(m.Ixc, 1e8 / 12, 40 * b + 1e-12, `Ixc ${s * b}`); near(m.Iyc, 1e8 / 12, 40 * b + 1e-12, `Iyc ${s * b}`);
    near(m.centroid[0], 50, 2 * b + 1e-12); near(m.centroid[1], 50, 2 * b + 1e-12);
  }
  // sınırın iki yanında süreklilik (kapalı bağıntı ↔ sayısal integral)
  for (const b of [0.019999999, -0.019999999]) {
    const p = massProps([kare(b)]), q = massProps([kare(Math.sign(b) * 0.020000001)]);
    for (const k of ['area', 'perimeter', 'Ixc', 'Iyc', 'Ix', 'Iy', 'Ixy']) near(p[k], q[k], 1e-8, k);
  }
  // eğik ve aynı alanı paylaşan iki bölge: yay toplamı sıfır
  const dik = kare(1e-3).map((p) => ({ x: p.x * 0.8 - p.y * 0.6, y: p.x * 0.6 + p.y * 0.8, b: p.b })), m = massProps([kare(1e-3)]), d = massProps([dik]);
  near(d.principal[0].I, m.principal[0].I, 1e-9); near(d.principal[1].I, m.principal[1].I, 1e-9);
});

test('rapor: armatür akısı, etkinlik ve Imax seçili lamba setine göre', () => {
  const planes = [G19.map((g) => Math.max(0, (1000 / Math.PI) * Math.cos((g * Math.PI) / 180)))]; // Lambert, LOR 1
  const ph = parseLdt(ldtText({ Isym: 1, Mc: 1, Dc: 0, cAngles: [0], gAngles: G19, planes, sets: [{ flux: 1000, watt: 10 }, { flux: 2000, watt: 20 }] }));
  const R = (o) => typeRecord({ id: 'A', ph, ...o });
  const r0 = R({ lampSet: 0 }), r1 = R({ lampSet: 1 }), rs = R({ lampSet: 'sum' }), rf = R({ lampSet: 1, fluxScale: 1.5 });
  near(r0.lumFlux, 1000, 0.01); assert.equal(R({}).lumFlux, r0.lumFlux); near(r0.Imax, 1000 / Math.PI, 1e-3);
  near(r1.lumFlux, 2 * r0.lumFlux, 1e-12); near(r1.efficacy, 100, 0.01); near(r1.Imax, 2 * r0.Imax, 1e-12);
  near(rs.lumFlux, 3 * r0.lumFlux, 1e-12); near(rs.efficacy, 100, 0.01);
  near(rf.lumFlux, 3 * r0.lumFlux, 1e-12); assert.equal(rf.lampFlux, 3000);
  for (const [r, o] of [[r0, { lampSet: 0 }], [r1, { lampSet: 1 }], [rs, { lampSet: 'sum' }]]) near(r.lumFlux, ratedFlux({ ph, ...o }), 1e-12, 'acil aydınlatma ile aynı');
});

test('hesap yüzeyi: az eğik uzun yay alanını ve noktalarını yitirmez, daire ve düz halka değişmez', () => {
  const L = [{ x: 0, y: 0, b: 0.04 }, { x: 100, y: 0, b: 0 }, { x: 100, y: 20, b: 0 }, { x: 0, y: 20, b: 0 }];
  const s = horizontalSurface({ loops: [L] });
  near(loopsArea(s.loops), 2133.38, 0.005);
  assert.ok(Math.abs(s.U[1]) < 1e-12, 'ızgara hizası uzun kenarda kalır');
  assert.ok(surfaceGrid(s, { spacing: 1 }).pts.some((p) => p.y < -1), 'yay şeridinde nokta var');
  const e = inclinedSurface({ loops: [L], slope: 30 });
  near(loopsArea(e.loops), 2133.38 / Math.cos(Math.PI / 6), 0.005); assert.ok(Math.abs(e.U[1]) < 1e-12);
  for (const loop of [[{ x: -10, y: 0, b: 1 }, { x: 10, y: 0, b: 1 }], L.map((p) => ({ ...p, b: 0 })), L.map((p, i) => ({ ...p, b: i === 1 ? 1 : 0 }))]) assert.deepEqual(flattenLoop(loop, undefined, { dev: true }), flattenLoop(loop));
});

test('oda: duvar numaraları değişmez; alan kaybı yüzde 1 sınırını aşarsa uyarı verilir', async () => {
  const { _internal: X } = await import('../src/ext/room.js');
  const oda = (b) => { const d = new CadDocument(); d.addEntities('oda', [{ type: 'LWPOLYLINE', layer: 'E-AYD-ODA', colorIndex: 256, flag: 1, constantWidth: 0, vertices: [[0, 0, b], [100, 0, 0], [100, 20, 0], [0, 20, 0]].map(([x, y, bulge]) => ({ x, y, bulge })), _room: { H: 3, wr: { 1: 0.3 } } }]); return X.collectRooms(d, 1, { tol: 0.3 })[0]; };
  const r = oda(0.04);
  assert.equal(r.room.ring.length, 8); assert.deepEqual(r.room.wallRho, [0.5, 0.3, 0.5, 0.5]);
  assert.equal(r.warnings.length, 1); assert.match(r.warnings[0], /2\.?000.*2\.?133,38/);
  assert.deepEqual(oda(0).warnings, []); assert.deepEqual(oda(0.0005).warnings, []); assert.deepEqual(oda(1).warnings, []);
});

test('harita koordinatında alan: 2 m × 2 m, 30° dönük kare (mm)', () => {
  const X = 551264300, Y = 4301077700, c = Math.cos(Math.PI / 6), s = 0.5;
  const v = [[0, 0], [2000, 0], [2000, 2000], [0, 2000]].map(([x, y]) => ({ x: X + x * c - y * s, y: Y + x * s + y * c }));
  const r = v.flatMap((p) => [p.x, p.y]), m = r.map((q) => q / 1000);
  for (const A of [polyArea({ vertices: v }), ringArea(r), ringAreaFlat(r), flatArea(r), signedArea(r)]) near(A, 4e6, 1e-8);
  const [cx, cy] = ringCentroid(m); near(cx, (v[0].x + v[2].x) / 2000, 1e-12); near(cy, (v[0].y + v[2].y) / 2000, 1e-12);
});

test('MALIYETCSV: yazılamayan dosya hata iletisi verir', async () => {
  await import('../src/ext/boqcost.js');
  const toasts = [], a = examplePanel(); a.name = 'ADP';
  setHost({ project: () => ({ list: [a], source: null, ext: {} }), modelDoc: new CadDocument(), app: { fileName: 'plan.dxf' }, toast: (m, e) => toasts.push([m, !!e]), saveProject() {}, saveBlob: async () => { throw new Error('dosya açık'); } });
  await registry.actions.costexport(); await new Promise((r) => setTimeout(r, 20));
  assert.equal(toasts.length, 1); assert.ok(toasts[0][1]); assert.match(toasts[0][0], /dosya açık/);
});

test('simgeler: ICON anahtarları tekil, yan panel düğmesinin kendi simgesi var', () => {
  const s = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), body = s.slice(s.indexOf('const ICON = {'), s.indexOf('\n};', s.indexOf('const ICON = {')));
  const keys = [...body.matchAll(/^ {2}(\w+): /gm)].map((m) => m[1]);
  assert.ok(keys.length > 40); assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), []);
  assert.match(body, /\n {2}panel: I\('<rect x="3" y="4" width="18" height="16" rx="1"\/><path d="M15 4v16"\/>'\)/);
});

test('FOTOMETRİ penceresi: armatür akısı ve Imax rapordakiyle aynı (lamba seti ve kullanıcı Φ ölçeği)', async () => {
  const { typeInfo } = await import('../src/ext/photometry.js');
  const planes = [G19.map((g) => Math.max(0, (1000 / Math.PI) * Math.cos((g * Math.PI) / 180)))];
  const ph = parseLdt(ldtText({ Isym: 1, Mc: 1, Dc: 0, cAngles: [0], gAngles: G19, planes, sets: [{ flux: 1000, watt: 10 }, { flux: 2000, watt: 20 }] }));
  const h = (tag, a, ...c) => c.flat().filter((x) => x != null).map(String).join('');
  setHost({ h, fmt: (v, d) => Number(v).toFixed(d) });
  for (const [lampSet, fluxScale] of [[0, 1], [1, 1], ['sum', 1], [0, 1.5], [1, 1.5]]) {
    const T = { id: 'A', file: 'a.ldt', ph, lampSet, fluxScale }, r = typeRecord(T), s = typeInfo(T);
    assert.ok(s.includes(`Imax ${r.Imax.toFixed(0)} cd`), `${lampSet} ${fluxScale}: ${s}`); assert.ok(s.includes(`≈ ${r.lumFlux.toFixed(0)} lm`), s);
  }
});
