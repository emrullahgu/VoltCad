// IFC içe aktarma (ifcin): işçi protokolü ve istemci (src/ifc/loader.js, src/ifc/worker.js). Büyük dosyada arayüz donmaz:
// (1) satır içi kip zaman dilimlidir (olay döngüsü boşluğu ölçülür), (2) gerçek iş parçacığında (worker_threads ile
// src/ifc/worker.js) ana iş parçacığı serbest kalır; aktarım (transfer), iptal, hata, isteğe bağlı web-ifc bağdaştırıcısı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker as NodeWorker } from 'node:worker_threads';
import { createIfcClient, createIfcHandler } from '../src/ifc/loader.js';
import { parseStepSteps } from '../src/ifc/step.js';
import { webIfcGeometry } from '../src/ifc/webifc.js';
import { loadModelSteps } from '../src/ifc/model.js';
import { sampleIfc, largeIfc } from '../src/ifc/sample.js';
import { budget } from './_env.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

test('IFC: ortada eksik noktalı virgül sonraki kaydı yutmaz, eksiklik bildirilir', async () => {
  const { text } = sampleIfc();
  const damaged = text.replace(/\);\s*#(\d+)=/, ')\n#$1=');
  assert.notEqual(damaged, text);
  const C = createIfcClient({ worker: false });
  const res = await C.load('hasarlı', damaged);
  assert.equal(res.summary.counts.elements, (await C.load('sağlam', text)).summary.counts.elements);
  assert.ok(res.warnings.some((m) => /1 bozuk kayıt/.test(m)));
  const badNumber = await C.load('sayı', text.replace('0.0174532925199433', '1e999'));
  assert.ok(badNumber.warnings.some((m) => /1 bozuk kayıt/.test(m)));
  C.terminate();
});

test('STEP: karmaşık örnek (#n=(A()B())) bozuk kayıt sayılmaz', () => {
  const g = parseStepSteps("ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=(IFCA(1.)IFCB('x'));\n#2=IFCY(#1);\nENDSEC;\nEND-ISO-10303-21;\n");
  let r; do r = g.next(); while (!r.done);
  r.value.get(1); r.value.get(2); assert.equal(r.value.count, 2); assert.equal(r.value.damaged, 0);
});

/** Olay döngüsü gözcüsü: 5 ms aralıklı zamanlayıcının en büyük gecikmesi */
function watchLoop() {
  let last = performance.now(), maxGap = 0, ticks = 0;
  const t = setInterval(() => { const n = performance.now(); maxGap = Math.max(maxGap, n - last); last = n; ticks++; }, 5);
  return { stop() { clearInterval(t); return { maxGap, ticks }; } };
}

/** src/ifc/worker.js'i worker_threads üzerinde tarayıcı Worker arayüzüyle çalıştıran kabuk */
class ThreadWorker {
  constructor() {
    const url = new URL('../src/ifc/worker.js', import.meta.url).href;
    const boot = `const { parentPort, workerData } = require('node:worker_threads');
      globalThis.self = { postMessage: (m, t) => parentPort.postMessage(m, t) };
      import(workerData.url).then(() => parentPort.on('message', (d) => self.onmessage({ data: d })));`;
    this.w = new NodeWorker(boot, { eval: true, workerData: { url } });
    this.w.on('message', (d) => this.onmessage?.({ data: d }));
    this.w.on('error', (e) => this.onerror?.(e));
  }
  postMessage(m, t) { this.w.postMessage(m, t); }
  terminate() { return this.w.terminate(); }
}

test('satır içi kip: büyük IFC (≈ 5 MB, 10 000 duvar) yüklenirken olay döngüsü 150 ms\'den uzun bloklanmaz; ilerleme bildirilir', async () => {
  const text = largeIfc(100);
  assert.ok(text.length > 4e6);
  const C = createIfcClient({ worker: false });
  assert.equal(C.mode, 'inline');
  const prog = [];
  const W = watchLoop();
  const t0 = performance.now();
  const res = await C.load('buyuk', new TextEncoder().encode(text), { onProgress: (p) => prog.push(p) });
  const dt = performance.now() - t0;
  const { maxGap, ticks } = W.stop();
  assert.equal(res.summary.counts.elements, 10000);
  assert.equal(res.summary.counts.triangles, 10000 * 12);
  assert.ok(prog.length >= 3, `ilerleme ${prog.length}`);
  assert.ok(prog.some((p) => p.phase === 'parse') && prog.some((p) => p.phase === 'geom'));
  assert.ok(maxGap < budget(150), `en uzun bloklanma ${maxGap.toFixed(0)} ms (toplam ${dt.toFixed(0)} ms, ${ticks} tik)`);
  assert.ok(ticks > 5);
  // kesit: tüm duvarlar z = 1 m'de
  const cut = await C.cut('buyuk', { z: 1 });
  assert.equal(cut.items.length, 10000);
  assert.equal(cut.open, 0);
  assert.deepEqual(await C.keys(), ['buyuk']);
  assert.equal(await C.drop('buyuk'), true);
  await assert.rejects(() => C.cut('buyuk', { z: 1 }), /bellekte yok/);
  C.terminate();
  await assert.rejects(() => C.keys(), /kapatıldı/);
});

test('işçi (worker_threads): yükleme ana iş parçacığını bloklamaz, girdi tamponu devredilir, ağlar Float32Array döner, kesit işçide', async () => {
  const C = createIfcClient({ WorkerImpl: ThreadWorker });
  assert.equal(C.mode, 'worker');
  try {
    const big = new TextEncoder().encode(largeIfc(100));
    const W = watchLoop();
    const res = await C.load('b', big.buffer, { name: 'buyuk.ifc' });
    const { maxGap } = W.stop();
    assert.equal(big.buffer.byteLength, 0, 'ArrayBuffer işçiye devredildi');
    assert.equal(res.summary.counts.elements, 10000);
    assert.ok(maxGap < budget(100), `ana iş parçacığı en uzun ${maxGap.toFixed(0)} ms bekledi`);
    assert.ok(res.meshes.length === 1 && res.meshes[0].positions instanceof Float32Array);
    assert.equal(res.meshes[0].positions.length, 10000 * 12 * 9);
    const { text } = sampleIfc({ schema: 'IFC4', unit: 'mm' });
    const r2 = await C.load('ornek', text);
    assert.equal(r2.summary.spaces.length, 5);
    const cut = await C.cut('ornek', { z: 1 });
    assert.deepEqual(cut.counts, { wall: 5, column: 1, door: 1, window: 1 });
    await assert.rejects(() => C.load('bozuk', 'merhaba'), /ISO-10303-21/);
  } finally { C.terminate(); }
});

test('iptal: süren satır içi yükleme AbortError ile reddedilir; işleyici bilinmeyen komutta hata döner', async () => {
  const C = createIfcClient({ worker: false, slice: 2 });
  const p = C.load('x', largeIfc(80));
  await new Promise((r) => setTimeout(r, 15));
  await C.cancel(p.requestId);
  await assert.rejects(p, (err) => err.name === 'AbortError' && /iptal/.test(err.message));
  assert.deepEqual(await C.keys(), []);
  const out = [];
  const h = createIfcHandler((m) => out.push(m));
  await h({ data: { id: 1, cmd: 'yok' } });
  assert.equal(out[0].type, 'error'); assert.match(out[0].error.message, /Bilinmeyen/);
  C.terminate();
});

test('web-ifc bağdaştırıcısı (sahte API): Y yukarı → Z yukarı, dönüşüm matrisi; dış geometri yerleşik değerlendiricinin yerine geçer; modül yoksa uyarı', async () => {
  // birim kare üçgen çifti (Y yukarı uzayında y = yükseklik) + öteleme
  const V = new Float32Array([0, 0, 0, 0, 1, 0, /**/ 1, 0, 0, 0, 1, 0, /**/ 1, 2, 0, 0, 1, 0]);
  const I = new Uint32Array([0, 1, 2]);
  class FakeApi {
    async Init() { this.ok = true; }
    OpenModel() { return 7; }
    CloseModel(id) { this.closed = id; }
    StreamAllMeshes(id, cb) { cb({ expressID: 42, geometries: { size: () => 1, get: () => ({ geometryExpressID: 5, flatTransformation: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1] }) } }); }
    GetGeometry() { return { GetVertexData: () => 0, GetVertexDataSize: () => V.length, GetIndexData: () => 0, GetIndexDataSize: () => I.length, delete() {} }; }
    GetVertexArray() { return V; }
    GetIndexArray() { return I; }
  }
  const G = await webIfcGeometry(new Uint8Array(4), { IfcAPI: FakeApi });
  assert.deepEqual([...G.keys()], [42]);
  assert.deepEqual([...G.get(42)], [10, 0, 0, 11, 0, 0, 11, 0, 2], 'y (yükseklik) → z');
  await assert.rejects(() => webIfcGeometry(new Uint8Array(4), {}), /web-ifc bileşeni geçersiz/);
  // dış geometri: örnek modelin ilk duvarının ağını değiştir
  const { text } = sampleIfc({ schema: 'IFC4', unit: 'm' });
  const it0 = loadModelSteps(text); let r; while (!(r = it0.next()).done);
  const wall = r.value.elements.find((e) => e.cat === 'wall');
  const ext = new Map([[wall.id, Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 5])]]);
  const it1 = loadModelSteps(text, { geometry: ext }); while (!(r = it1.next()).done);
  const w2 = r.value.elements.find((e) => e.id === wall.id);
  assert.equal(w2.n, 1); near(w2.bbox[5], 5, 1e-12);
  // işleyici: web-ifc istenip bulunamazsa yerleşik motor + uyarı
  const out = [];
  const h = createIfcHandler((m) => out.push(m), { webIfc: async () => null });
  await h({ data: { id: 3, cmd: 'load', key: 'k', data: text, opts: { engine: 'web-ifc' } } });
  const done = out.find((m) => m.type === 'done');
  assert.equal(done.result.engine, 'builtin');
  assert.match(done.result.warnings[0], /web-ifc bu sürümde yok/);
  // web-ifc bulunursa (sahte) motor 'web-ifc'
  const out2 = [];
  const h2 = createIfcHandler((m) => out2.push(m), { webIfc: async () => ({ IfcAPI: FakeApi }) });
  await h2({ data: { id: 4, cmd: 'load', key: 'k', data: text, opts: { engine: 'web-ifc' } } });
  assert.equal(out2.find((m) => m.type === 'done').result.engine, 'web-ifc');
});
