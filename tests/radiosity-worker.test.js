// Radyozite işçisi ve istemcisi (src/light/radiosity.worker.js, radiosity.js createRadiositySolver / createWorkerHandler):
// Node'da satır içi yedek, süreç içi sahte işçiyle protokol (ilerleme, sonuç, iptal, hata), işçi çökmesinde yedeğe geçiş.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRadiositySolver, createWorkerHandler, solveRoom, patchValues, transferables } from '../src/light/radiosity.js';
import { buildRoom } from '../src/light/room.js';
import { prepareScene } from '../src/light/illum.js';

const isoAbs = (I) => ({ format: 'elle', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
const TYPES = [{ id: 'iso', ph: isoAbs(1000) }];
const room = buildRoom({ ring: [0, 0, 4, 0, 4, 3, 0, 3], def: { H: 2.8, wp: 0.8 } }).room;
const scene = prepareScene([{ x: 1.5, y: 1.5, z: 2.7, typeId: 'iso' }, { x: 2.5, y: 1.5, z: 2.7, typeId: 'iso' }], TYPES);
const bigRoom = buildRoom({ ring: [0, 0, 8, 0, 8, 6, 0, 6], def: { H: 3, wp: 0.8 } }).room;

/** Süreç içi sahte modül işçisi: iletiler yapılandırılmış klonla ve olay döngüsü üzerinden taşınır */
class FakeWorker {
  constructor(url, opts) {
    this.url = url; this.opts = opts; this.sent = [];
    this.handler = createWorkerHandler((msg, tr) => { this.sent.push(msg.type); setTimeout(() => this.onmessage?.({ data: structuredClone(msg) }), 0); void tr; });
  }
  postMessage(m) { setTimeout(() => this.handler({ data: structuredClone(m) }), 0); }
  terminate() { this.dead = true; }
}

test('satır içi yedek (Node, işçi yok): sonuç solveRoom ile aynı, ilerleme bildirilir', async () => {
  const S = createRadiositySolver();
  assert.equal(S.mode, 'inline');
  const prog = [];
  const sol = await S.solve(room, scene, { maxSize: 0.5 }, { onProgress: (p) => prog.push(p.phase) }).promise;
  const ref = solveRoom(room, scene, { maxSize: 0.5 });
  assert.equal(sol.N, ref.N);
  const a = patchValues(sol), b = patchValues(ref);
  for (let i = 0; i < sol.N; i++) assert.ok(Math.abs(a.E[i] - b.E[i]) < 1e-9);
  assert.ok(prog.includes('direct'));
  S.terminate();
  await assert.rejects(S.solve(room, scene).promise, /kapatıldı/);
});

test('sahte işçi: protokol (solve → progress … done), sonuç klonlanmış tipli dizilerle gelir', async () => {
  let made = null;
  class W extends FakeWorker { constructor(...a) { super(...a); made = this; } }
  const S = createRadiositySolver({ WorkerImpl: W });
  assert.equal(S.mode, 'worker');
  assert.equal(made.opts.type, 'module');
  const prog = [];
  const sol = await S.solve(room, [{ id: 'A', name: 'Grup A', scene }], { maxSize: 0.5 }, { onProgress: (p) => prog.push(p) }).promise;
  assert.ok(sol.Eind instanceof Float64Array);
  assert.equal(sol.groups[0].id, 'A');
  assert.equal(sol.groups[0].n, 2);
  assert.ok(made.sent.includes('done'));
  assert.ok(transferables(sol).length >= 8);
  const ref = solveRoom(room, scene, { maxSize: 0.5 });
  const a = patchValues(sol), b = patchValues(ref);
  for (let i = 0; i < sol.N; i += 3) assert.ok(Math.abs(a.E[i] - b.E[i]) < 1e-9);
  S.terminate();
  assert.ok(made.dead);
});

test('iptal: işçide ve satır içi yedekte AbortError', async () => {
  for (const S of [createRadiositySolver({ WorkerImpl: FakeWorker }), createRadiositySolver({ worker: false })]) {
    let job = null;
    let seen = false;
    job = S.solve(bigRoom, scene, { maxSize: 0.25, eps: 1e-7 }, { onProgress: () => { if (!seen) { seen = true; job.cancel(); } } });
    // ilerleme gelmeden bitebilecek kadar hızlı ortamlarda da iptal edilsin
    setTimeout(() => job.cancel(), 1);
    await assert.rejects(job.promise, (e) => e.name === 'AbortError' && /iptal/.test(e.message));
    S.terminate();
  }
});

test('işçi kurulamaz ya da çökerse satır içi yedek; bilinmeyen komut hata iletisi', async () => {
  class Broken { constructor() { throw new Error('işçi yok'); } }
  const S1 = createRadiositySolver({ WorkerImpl: Broken });
  assert.equal(S1.mode, 'inline');
  assert.ok((await S1.solve(room, scene, { maxSize: 0.5 }).promise).N > 0);
  class Crash { constructor() {} postMessage() { setTimeout(() => this.onerror?.({ preventDefault() {} }), 0); } terminate() {} }
  const S2 = createRadiositySolver({ WorkerImpl: Crash });
  assert.equal(S2.mode, 'worker');
  const sol = await S2.solve(room, scene, { maxSize: 0.5 }).promise;
  assert.ok(sol.N > 0);
  assert.equal(S2.mode, 'inline');
  const out = [];
  await createWorkerHandler((m) => out.push(m))({ data: { id: 9, cmd: 'yok' } });
  assert.equal(out[0].type, 'error');
  await createWorkerHandler((m) => out.push(m))({ data: { id: 10, cmd: 'solve', room: { ring: [] }, groups: [] } });
  assert.equal(out[1].type, 'error');
});

test('radiosity.worker.js modülü self.onmessage işleyicisini kurar ve sonucu aktarım listesiyle gönderir', async () => {
  const posted = [];
  const prev = globalThis.self;
  globalThis.self = { postMessage: (m, t) => posted.push({ m, t }) };
  try {
    await import('../src/light/radiosity.worker.js');
    assert.equal(typeof globalThis.self.onmessage, 'function');
    await globalThis.self.onmessage({ data: { id: 1, cmd: 'solve', room, groups: [{ id: 'all', scene: JSON.parse(JSON.stringify(scene.map((L) => ({ x: L.x, y: L.y, z: L.z, R: L.R, s: L.s, ph: L.ph, k: L.k, emitL: 0, emitW: 0, emitMax: 0 })))) }], opts: { maxSize: 0.5 } } });
    const done = posted.find((p) => p.m.type === 'done');
    assert.ok(done, 'done iletisi');
    assert.ok(done.t.length > 0 && done.t.every((b) => b instanceof ArrayBuffer));
  } finally { globalThis.self = prev; }
});
