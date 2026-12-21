// DXF açılışında yığın taşması (samples/example_2000.dxf: "Maximum call stack size exceeded", 0 nesne).
// Kök neden: src/sysvars.js dxfUserInts, $USERI okumak için String.fromCharCode.apply(null, 64K bayt) çağırıyordu;
// apply argümanları yığına konur ve tarayıcı işçisinin (Chromium/Electron) yığını Node ana iş parçacığından küçük
// olduğundan 64 KB'tan büyük her DXF işçide düşüyordu. Testler src/parser.worker.js ile aynı yolu (src/parsecore.js
// parseDrawing → perfworker streamGeometry → CadDocument.load) küçük yığınlı bir worker_threads iş parçacığında çalıştırır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { blockCycles } from '../src/parsecore.js';
import { dxfUserInts } from '../src/sysvars.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';

const SAMPLE = new URL('../samples/example_2000.dxf', import.meta.url);
const STACK_MB = 0.3; // eski kod (64K argüman) bu yığında düşer; tarayıcı işçisi yığınından küçük, WASM için yeterli

function runSmallStack(data, stackSizeMb = STACK_MB, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    // maxOldGenerationSizeMb: döngüsel blok üstel açılırsa ana test sürecini değil yalnız işçiyi düşürsün (ERR_WORKER_OUT_OF_MEMORY)
    const w = new Worker(new URL('./_parse-stack-worker.mjs', import.meta.url), { workerData: data, resourceLimits: { stackSizeMb, maxOldGenerationSizeMb: 512 } });
    const timer = setTimeout(() => { w.terminate(); reject(new Error(`işçi ${timeoutMs} ms içinde bitmedi`)); }, timeoutMs);
    w.once('message', (m) => { clearTimeout(timer); w.terminate(); resolve(m); });
    w.once('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

test('example_2000.dxf küçük yığınlı işçide açılır (parseDrawing + geometri + yükleme)', async () => {
  const r = await runSmallStack({ file: fileURLToPath(SAMPLE), name: 'example_2000.dxf', load: true, geom: true });
  assert.ok(r.ok, r.error + '\n' + r.stack);
  assert.ok(r.entities >= 50, `model uzayı nesne sayısı: ${r.entities}`);
  assert.ok(r.blockEntities >= 100, `blok içi nesne sayısı: ${r.blockEntities}`);
  assert.ok(r.items >= 50, `belgeye yüklenen: ${r.items}`);
  assert.equal(r.geomFailed, false, 'işçi geometrisi');
  assert.ok(r.geomParts >= 1);
  assert.ok(r.extents.every(Number.isFinite), 'sınırlar sonlu');
  assert.deepEqual(r.warnings, []);
});

test('dxfUserInts: 64 KB üstü tampon küçük yığında taşmaz, sonuç aynı', async () => {
  const pad = '999\n' + 'x'.repeat(200) + '\n';
  const head = '0\nSECTION\n2\nHEADER\n9\n$USERI2\n70\n42\n' + pad.repeat(2000) + '9\n$USERI5\n70\n-7\n0\nENDSEC\n';
  const u8 = new Uint8Array(Buffer.from(head, 'latin1'));
  assert.ok(u8.length > 300000);
  assert.deepEqual(dxfUserInts(u8), { USERI2: 42, USERI5: -7 }, 'ana iş parçacığında sonuç');
  assert.deepEqual(dxfUserInts(head), { USERI2: 42, USERI5: -7 }, 'dize girişi aynı');
  // Asıl regresyon: aynı çağrı küçük yığınlı işçide (eski 64K apply burada "Maximum call stack size exceeded" verirdi)
  const r = await runSmallStack({ userInts: head });
  assert.ok(r.ok, r.error + '\n' + r.stack);
  assert.deepEqual(r.userIntsBytes, { USERI2: 42, USERI5: -7 });
  assert.deepEqual(r.userIntsStr, { USERI2: 42, USERI5: -7 });
});

test('blockCycles: A→A, A→B→A ve düz ağaç (yinelemeli, derin zincirde taşmaz)', () => {
  const ins = (n) => ({ type: 'INSERT', name: n });
  assert.deepEqual(blockCycles([{ name: 'A', entities: [ins('A')] }]), [['A']]);
  const c = blockCycles([{ name: 'A', entities: [ins('B')] }, { name: 'B', entities: [ins('C'), ins('A')] }, { name: 'C', entities: [] }]);
  assert.deepEqual(c, [['A', 'B']]);
  assert.deepEqual(blockCycles([{ name: 'A', entities: [ins('B'), ins('B'), ins('YOK')] }, { name: 'B', entities: [{ type: 'LINE' }] }]), []);
  assert.deepEqual(blockCycles(null), []);
  const N = 200000; // özyinelemeli DFS bu derinlikte yığını taşırırdı
  const chain = Array.from({ length: N }, (_, i) => ({ name: 'B' + i, entities: i + 1 < N ? [ins('B' + (i + 1))] : [ins('B0')] }));
  const cc = blockCycles(chain);
  assert.equal(cc.length, 1);
  assert.equal(cc[0].length, N);
});

test('Sentetik DXF: derin blok zinciri + döngüsel INSERT + 100 bin köşeli çoklu çizgi, küçük yığında', async () => {
  const doc = new CadDocument();
  const DEPTH = 60;
  const blocks = [];
  for (let i = 0; i < DEPTH; i++) {
    blocks.push({ name: 'DERIN' + i, basePoint: { x: 0, y: 0, z: 0 }, entities: [
      { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } },
      ...(i + 1 < DEPTH ? [{ type: 'INSERT', layer: '0', name: 'DERIN' + (i + 1), insertionPoint: { x: 1, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }] : []),
    ] });
  }
  const insert = (name, x) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
  blocks.push({ name: 'DONGU_A', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 1 }, insert('DONGU_B', 2)] });
  blocks.push({ name: 'DONGU_B', basePoint: { x: 0, y: 0, z: 0 }, entities: [insert('DONGU_A', 2)] });
  const NV = 100000;
  const vertices = Array.from({ length: NV }, (_, i) => ({ x: i * 0.01, y: Math.sin(i / 100), bulge: 0 }));
  doc.load({ header: { INSUNITS: 4 }, layers: [{ name: '0', colorIndex: 7 }], ltypes: [], blocks,
    entities: [insert('DERIN0', 0), insert('DONGU_A', 100), { type: 'LWPOLYLINE', layer: '0', flag: 0, vertices }] }, 'sentetik.dxf');
  const txt = writeDxf2004(doc);
  assert.ok(txt.length > 65536);
  const r = await runSmallStack({ text: txt, name: 'sentetik.dxf', load: true, geom: true });
  assert.ok(r.ok, r.error + '\n' + r.stack);
  assert.equal(r.entities, 3);
  assert.equal(r.geomFailed, false);
  assert.ok(r.extents.every(Number.isFinite));
  const cyc = r.warnings.filter((w) => w.code === 'blockCycle');
  assert.equal(cyc.length, 1, JSON.stringify(r.warnings));
  assert.deepEqual([...cyc[0].blocks].sort(), ['DONGU_A', 'DONGU_B']);
});

// Kendini birden çok kez ekleyen blok (A içinde 3× INSERT A): eskiden yalnız uyarı verilip 16 düzeye kadar 3^17
// ilkel üretiliyordu → "JavaScript heap out of memory". Geri kenar artık atlanır (src/geometry.js inBlockChain).
const ins3 = (name, x, y = 0) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
const line3 = (x0, x1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: 0, z: 0 }, endPoint: { x: x1, y: 0, z: 0 } });
function selfCycleDb(K) {
  return {
    header: { INSUNITS: 4 }, layers: [{ name: '0', colorIndex: 7 }], ltypes: [],
    blocks: [
      { name: 'A', basePoint: { x: 0, y: 0, z: 0 }, entities: [line3(0, 1), ...Array.from({ length: K }, (_, i) => ins3('A', i + 2))] },
      // karşılıklı döngü, her blokta birden çok geri kenar: B → C ×4, C → B ×4
      { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [line3(0, 2), ins3('C', 1), ins3('C', 2), ins3('C', 3), ins3('C', 4)] },
      { name: 'C', basePoint: { x: 0, y: 0, z: 0 }, entities: [line3(0, 3), ins3('B', 1), ins3('B', 2), ins3('B', 3), ins3('B', 4)] },
    ],
    entities: [ins3('A', 0), ins3('B', 0, 10)],
  };
}

test('Döngüsel blok: kendini 3 ve 8 kez ekleyen blok doc.load ile hızlıca açılır, her döngü düzeyi bir kez çizilir', { timeout: 30000 }, () => {
  for (const K of [3, 8]) {
    const doc = new CadDocument();
    const t0 = Date.now();
    doc.load(selfCycleDb(K), 'dongu.dxf');
    const ms = Date.now() - t0;
    assert.ok(ms < 5000, `K=${K}: ${ms} ms`);
    const prims = [...doc.items.values()].map((it) => it.prims.length);
    // A: kendi çizgisi (geri kenarlar atlanır); B: B çizgisi + 4× (C çizgisi; C içindeki B geri kenarları atlanır)
    assert.deepEqual(prims, [1, 5], `K=${K}`);
    assert.ok(doc.extents(false).every(Number.isFinite));
  }
});

test('Döngüsel blok: collect3D (3B görünüm) de geri kenarı atlar', { timeout: 30000 }, async () => {
  const { collect3D } = await import('../src/view3d.js');
  const doc = new CadDocument();
  doc.load(selfCycleDb(5), 'dongu.dxf');
  const t0 = Date.now();
  const { stats } = collect3D(doc, () => '#ffffff');
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(stats.segs, 1 + 5, JSON.stringify(stats));
});

test('Döngüsel blok: DXF küçük yığınlı işçide parseDrawing + streamGeometry + doc.load hızlıca biter, uyarı verilir', { timeout: 90000 }, async () => {
  const src = new CadDocument();
  src.load(selfCycleDb(3), 'dongu.dxf'); // yazmak için önce belgeye yüklenir (bu da üstel açılmamalı)
  const txt = writeDxf2004(src);
  const r = await runSmallStack({ text: txt, name: 'dongu.dxf', load: true, geom: true }, STACK_MB, 60000);
  assert.ok(r.ok, r.error + '\n' + r.stack);
  assert.equal(r.entities, 2);
  assert.equal(r.geomFailed, false);
  assert.ok(r.geomMs < 5000, `geometri ${r.geomMs} ms`);
  assert.ok(r.loadMs < 5000, `yükleme ${r.loadMs} ms`);
  assert.equal(r.prims, 6);
  const cyc = r.warnings.filter((w) => w.code === 'blockCycle').map((w) => [...w.blocks].sort().join(','));
  assert.deepEqual(cyc.sort(), ['A', 'B,C']);
});

test('Örnek dosya var ve 64 KB üstü (regresyon koşulu)', () => {
  assert.ok(fs.statSync(SAMPLE).size > 65536);
});
