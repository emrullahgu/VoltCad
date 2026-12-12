// Dalga 3C sweeptray inceleme düzeltmeleri: yay örnek noktaları dirsek sayılmaz; tek kaynaklı Dijkstra ile routeRun ve
// güzergâhsız liste (listRuns); gidiş-dönüş (A→B→A) yol kapalı sayılmaz → 180° hatası.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { sweepProfile, cleanPath, pathOfEntity } from '../src/model3d.js';
import { buildTrayNetwork, networkSummary, trayEntities, routeBetween, routeRun, distancesFrom, listRuns } from '../src/tray3d.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} ≠ ${b} (±${tol})`);
const tray = (name) => ({ _tray: { w: 300, h: 60, kind: 'tava', name } });

test('tava ağı: yay ve yaylı polyline örnek noktaları dirsek sayılmaz, her yay bir kavisli parça', () => {
  const doc = new CadDocument();
  doc.addEntities('örnek', [
    { type: 'LINE', layer: 'T', startPoint: { x: 0, y: 0, z: 3000 }, endPoint: { x: 5000, y: 0, z: 3000 }, ...tray('L') },
    // (5000,0) → (6000,1000) çeyrek yay (teğet giriş) → (6000,3000) düz
    { type: 'LWPOLYLINE', layer: 'T', elevation: 3000, flag: 0, vertices: [{ x: 5000, y: 0, bulge: Math.tan(Math.PI / 8) }, { x: 6000, y: 1000 }, { x: 6000, y: 3000 }], ...tray('P') },
    // düşey çıkış: (6000,3000,3000) → (6000,3000,6000) → (8000,3000,6000)
    { type: 'POLYLINE3D', layer: 'T', flag: 8, vertices: [{ x: 6000, y: 3000, z: 3000 }, { x: 6000, y: 3000, z: 6000 }, { x: 8000, y: 3000, z: 6000 }], ...tray('D') },
    // LINE başlangıcına (0,0) teğet bağlanan 270° yay: merkez (0,1000), 0° → 270°
    { type: 'ARC', layer: 'T', center: { x: 0, y: 1000, z: 3000 }, radius: 1000, startAngle: 0, endAngle: Math.PI * 1.5, ...tray('A') },
  ]);
  const segs = trayEntities(doc);
  assert.equal(segs.length, 4);
  assert.ok(segs.find((s) => s.tray.name === 'A').smooth.length > 10, 'yay iç noktaları işaretli');
  assert.equal(segs.find((s) => s.tray.name === 'L').smooth, undefined);
  const net = buildTrayNetwork(segs, { tol: 1 });
  const F = networkSummary(net).fittings;
  assert.equal(F['dirsek-yatay'] || 0, 0, 'teğet yay geçişleri dirsek değil');
  assert.equal(F['dirsek-dusey'], 2, 'yalnız gerçek düşey köşeler');
  assert.equal(F.kavis, 2, 'çeyrek yay + 270° yay');
  assert.equal(F.uc, 2);
  assert.ok(net.nodes.some((n) => n.kind === 'egri'));
  // yay ucu düz tavaya teğet değilse dirsek yine sayılır: (0,0)→(1000,0) sonra merkez (2000,0) 180°→270° yay (−y yönünde çıkar)
  const ap = pathOfEntity({ type: 'ARC', center: { x: 2000, y: 0, z: 0 }, radius: 1000, startAngle: Math.PI, endAngle: Math.PI * 1.5 }, { segments: 32 });
  const seg2 = [{ id: 1, pts: [[0, 0, 0], [1000, 0, 0]], tray: { w: 100, h: 50 } }, { id: 2, pts: ap.pts, smooth: ap.smooth, tray: { w: 100, h: 50 } }];
  const f2 = buildTrayNetwork(seg2, { tol: 1 }).fittings;
  assert.equal(f2['dirsek-yatay'], 1); assert.equal(f2.kavis, 1); assert.equal(f2.uc, 2);
  // smooth verilmezse eski davranış (geri uyum): iç noktalar dirsek
  const f3 = buildTrayNetwork([seg2[0], { ...seg2[1], smooth: undefined }], { tol: 1 }).fittings;
  assert.equal(f3['dirsek-yatay'], ap.pts.length - 1); assert.equal(f3.kavis, undefined);
});

test('pathOfEntity: smooth yalnız yay örnek iç noktaları (köşe ve yay uçları hariç)', () => {
  const lw = { type: 'LWPOLYLINE', vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 1000, y: 0, bulge: Math.tan(Math.PI / 8) }, { x: 1500, y: 500 }] };
  const p = pathOfEntity(lw, { segments: 64 });
  assert.equal(p.smooth.length, 15); // 16 bölüm → 15 iç nokta
  assert.equal(p.smooth[0], 2); assert.equal(p.smooth.at(-1), p.pts.length - 2);
  const arc = pathOfEntity({ type: 'ARC', center: { x: 0, y: 0, z: 0 }, radius: 100, startAngle: 0, endAngle: Math.PI }, { segments: 32 });
  assert.deepEqual(arc.smooth, Array.from({ length: 15 }, (_, i) => i + 1));
});

test('routeRun: tek kaynaklı Dijkstra yük başına routeBetween ile aynı boy ve en uzak yük', () => {
  // 6×6 ızgara (z = 3000), çeşitli yükler
  const segs = [];
  for (let i = 0; i <= 5; i++) {
    segs.push({ id: `x${i}`, pts: [[0, i * 1000, 3000], [5000, i * 1000, 3000]], tray: { w: 100, h: 50 } });
    segs.push({ id: `y${i}`, pts: [[i * 1000, 0, 3000], [i * 1000, 5000, 3000]], tray: { w: 100, h: 50 } });
  }
  const net = buildTrayNetwork(segs, { tol: 1 });
  const from = [-500, -300, 0];
  const targets = [[1200, 3400, 300], [4800, 4900, 0], [2500, 100, 2900], [4900, 4950, 0], [3000, 3000, 2800]];
  const D = distancesFrom(net, from);
  assert.ok(D.ok);
  let far = -1, farL = -Infinity;
  targets.forEach((t, i) => {
    const r = routeBetween(net, from, t);
    assert.equal(D.costTo(t).length, r.length, `yük ${i} aynı boy (aynı toplama sırası)`);
    if (r.length > farL + 1e-9) { far = i; farL = r.length; }
  });
  const R = routeRun(net, { from, targets });
  assert.ok(R.ok); assert.equal(R.far, far); assert.equal(R.length, farL); assert.equal(R.failed, 0);
  // iniş sınırı: uzak yük bağlanamaz, diğerleri sayılır; başlangıç uzaksa hepsi başarısız
  const R2 = routeRun(net, { from, targets: [...targets, [20000, 0, 0]] }, { maxDrop: 5000 });
  assert.ok(R2.ok); assert.equal(R2.failed, 1); assert.match(R2.reason, /Bitiş/);
  const R3 = routeRun(net, { from: [-90000, 0, 0], targets }, { maxDrop: 5000 });
  assert.equal(R3.ok, false); assert.equal(R3.failed, targets.length); assert.match(R3.reason, /Başlangıç/);
  // bağlantısız grup
  const net2 = buildTrayNetwork([...segs, { id: 'z', pts: [[50000, 0, 3000], [60000, 0, 3000]], tray: { w: 100, h: 50 } }], { tol: 1 });
  const R4 = routeRun(net2, { from, targets: [[55000, 0, 0]] });
  assert.equal(R4.ok, false); assert.match(R4.reason, /bağlantısız/);
  assert.equal(distancesFrom(buildTrayNetwork([]), from).reason, 'Tava ağı boş');
});

test('listRuns: güzergâh hesaplamadan tablo satırları (anahtar, tip, cetvel L)', () => {
  const doc = new CadDocument();
  const project = { list: [{ name: 'TP-1', circuits: [{ no: 1, cable: 'NYM 3x2,5', L: 12.5 }, { no: 2, cable: '' }] }, { name: 'TP-2', parent: 'TP-1', feeder: { cable: 'NYY 5x10', L: 30 }, circuits: [] }], cur: 0 };
  const L = listRuns(doc, project, { unitMm: 1 });
  assert.deepEqual(L.map((r) => [r.key, r.kind, r.cable, r.oldL]), [['TP-1/1', 'circuit', 'NYM 3x2,5', 12.5], ['TP-1/2', 'circuit', '', 0], ['besleme:TP-2', 'feeder', 'NYY 5x10', 30]]);
  assert.ok(L.every((r) => r.run && !('route' in r)));
});

test('SWEEP: gidiş-dönüş yol (A→B→A) kapalı sayılmaz, 180° hatası verir', () => {
  const c = cleanPath([[0, 0, 0], [1, 0, 0], [0, 0, 0]]);
  assert.equal(c.closed, false); assert.equal(c.pts.length, 3);
  assert.throws(() => sweepProfile([[[-1, -1], [1, -1], [1, 1], [-1, 1]]], [[0, 0, 0], [1, 0, 0], [0, 0, 0]], {}), /geri dönüyor/);
  // gerçek kapalı yol (son = ilk, ≥ 3 nokta kalır) hâlâ kapalı
  const k = cleanPath([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 0, 0]]);
  assert.equal(k.closed, true); assert.equal(k.pts.length, 3);
  assert.doesNotThrow(() => sweepProfile([[[-0.1, -0.1], [0.1, -0.1], [0.1, 0.1], [-0.1, 0.1]]], [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 0, 0]], {}), 'kapalı süpürme çalışır');
});
