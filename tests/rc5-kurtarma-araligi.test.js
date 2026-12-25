// rc.5: kurtarma kaydının yazım aralığı. Ayrıntı: docs/features/masaustu.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REC_EVERY, REC_MAX, recGap } from '../src/tabs/manager.js';
import { watchDirty } from '../src/savedrawing.js';
import { recKey } from '../src/tabs/session.js';
import { world, line } from './_sekme-world.js';

const recOf = (w, x = w.tabs.active) => { const r = w.idb.m.get(recKey(w.tabs.sid, x.id)); return r ? JSON.parse(r.vcad).entities.length : 0; };

test('yazım aralığı: ilk değişiklik 5 sn içinde, sonrakiler en çok 20 sn içinde yazılır', async () => {
  let clock = 1e6; const w = world({ over: { now: () => clock } });
  await w.open('A.dwg', 'C:/A.dwg', 1);
  const run = async (sec) => { for (let i = 0; i < sec; i++) { clock += 1000; await w.tabs.recTick(); } };
  await run(3); assert.equal(recOf(w), 0, 'değişmeyen çizim yazılmaz');
  w.doc.addEntities('x', [line(3)]); await run(4); assert.equal(recOf(w), 2);
  w.doc.addEntities('x', [line(4)]); await run(4); assert.equal(recOf(w), 2, 'arka arkaya yazılmaz');
  await run(14); assert.equal(recOf(w), 3);
  await run(30); w.doc.addEntities('x', [line(5)]); await run(4); assert.equal(recOf(w), 4, 'uzun aradan sonraki değişiklik beklemez');
});

test('yazım aralığı: olay yayımlamayan değişiklik de 20 sn içinde; değişmeyen çizim dakikada birden sık yazılmaz', async () => {
  let clock = 1e6; const w = world({ over: { now: () => clock } });
  await w.open('A.dwg', 'C:/A.dwg', 1); watchDirty(w.doc, () => {});
  const run = async (sec) => { for (let i = 0; i < sec; i++) { clock += 1000; await w.tabs.recTick(); } };
  const time = () => w.idb.m.get(recKey(w.tabs.sid, w.tabs.active.id)).time;
  w.doc.addEntities('x', [line(3)]); await run(4); const t0 = time();
  await run(50); assert.equal(time(), t0);
  w.doc.ltscale = 7; w.doc.dirty = true; await run(4); assert.ok(time() > t0);
  assert.equal(JSON.parse(w.idb.m.get(recKey(w.tabs.sid, w.tabs.active.id)).vcad).ltscale, 7);
});

test('yazım aralığı ölçülen yazma süresine uyar', async () => {
  assert.equal(recGap(0), REC_EVERY); assert.equal(recGap(85), REC_EVERY); assert.equal(recGap(1000), 30000); assert.equal(recGap(1e6), REC_MAX);
  let clock = 1e6; const w = world({ over: { now: () => clock } }), put = w.idb.put;
  w.idb.put = async (k, v) => { clock += 1000; await put(k, v); }; // yavaş disk
  await w.open('A.dwg', 'C:/A.dwg', 1); w.doc.addEntities('x', [line(3)]); await w.tabs.tick();
  w.doc.addEntities('x', [line(4)]); clock += 20000; await w.tabs.tick(); assert.equal(recOf(w), 2);
  clock += 10000; await w.tabs.tick(); assert.equal(recOf(w), 3);
});
