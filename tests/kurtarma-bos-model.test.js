// Kurtarma: model alanı boş olsa da kaydedilmemiş iş korunur; dokunulmamış yeni çizim kurtarma sormaz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, line, sleep } from './_sekme-world.js';
import { recKey } from '../src/tabs/session.js';
import { hasWork, rememberStart } from '../src/tabs/emptydoc.js';
import { CadDocument } from '../src/document.js';
import { normalizeModel } from '../src/plc.js';
import '../src/ext/plc.js';

const rec = (w, x = w.tabs.active) => { const r = w.idb.m.get(recKey(w.tabs.sid, x.id)); return r ? JSON.parse(r.vcad) : null; };
const plc = () => { const m = normalizeModel({ stations: [{ uid: 'st1', name: 'S1' }], cards: [{ uid: 'k1', station: 'st1', kind: 'DI', channels: 8 }], settings: { spareMin: 33 } }); assert.ok(m.stations.length); return m; };
const kur = async () => { const c = { t: 1e6 }, w = world({ over: { now: () => c.t } }); await sleep(5); return { w, c }; };

test('bütün nesneler silinince kurtarma kaydı da boşalır: silinen çizim geri gelmez', async () => {
  const { w, c } = await kur();
  w.neu(); await sleep(5);
  w.doc.addEntities('x', [line(1), line(2)]); await w.tabs.tick();
  assert.equal(rec(w).entities.length, 2);
  w.doc.removeEntities ? w.doc.removeEntities('sil', [...w.doc.items.keys()]) : w.doc.commit('sil', [...w.doc.items].map(([id, it]) => ({ id, before: it.e, after: null })));
  assert.equal(w.doc.items.size, 0); c.t += 100000;
  await w.tabs.tick(); assert.equal(rec(w).entities.length, 0);
});

test('kurtarılıp boşaltılan çizimde de yeni durum yazılır (eski kayıt o sırada silinmiş olur)', async () => {
  const { w } = await kur();
  await w.open('K.dwg', null, 2); await sleep(5);
  w.doc.commit('sil', [...w.doc.items].map(([id, it]) => ({ id, before: it.e, after: null })));
  await w.tabs.flush(); assert.equal(rec(w)?.entities.length, 0);
});

test('boş modelde PLC kartı: dönemsel kayıt ve kapanış kaydı yazılır', async () => {
  for (const yol of ['tick', 'flush']) {
    const { w } = await kur();
    w.neu(); await sleep(5);
    const p = plc(); w.doc.vcPlc = p; w.doc.dirty = true;
    await w.tabs[yol]();
    assert.equal(rec(w)?.docExt.plc?.settings.spareMin, 33, yol);
  }
});

test('yeni açılıp dokunulmamış çizim: bir modül yalnız dirty yazsa da kayıt açılmaz', async () => {
  const { w } = await kur();
  w.doc.dirty = true; await w.tabs.tick(); await w.tabs.flush(); assert.equal(w.idb.m.size, 0, 'başlangıç sekmesi');
  w.doc.dirty = false; w.neu(); await sleep(5);
  await w.tabs.tick(); w.doc.dirty = true; await w.tabs.tick(); await w.tabs.flush(); assert.equal(w.idb.m.size, 0, 'yeni çizim');
  w.doc.addLayer('YENİ', '#ff0000'); w.doc.dirty = true; await w.tabs.tick(); assert.ok(rec(w).layers.some((l) => l.name === 'YENİ'));
});

test('.sv$ otomatik kaydı aynı ölçütü kullanır', async () => {
  const { setHost } = await import('../src/ext-api.js'), yaz = [];
  const doc = new CadDocument(); rememberStart(doc);
  globalThis.window = { desktop: { call: async (_n, ad, v) => { if (ad === 'write') yaz.push(v); return { file: 'x.sv$' }; } } };
  const { _test } = await import('../src/ext/savesafe.js');
  setHost({ modelDoc: doc, app: {}, toast() {}, vcadData: () => doc.toNative({}) });
  const calis = async () => { _test.cur.dirtySince = 1; _test.cur.lastWrite = 0; _test.tick(); for (let i = 0; i < 50 && _test.S.writing; i++) await sleep(5); };
  doc.dirty = true; await calis(); assert.equal(yaz.length, 0, 'dokunulmamış');
  const p = plc(); doc.vcPlc = p;
  await calis(); assert.equal(yaz.length, 1);
  assert.equal(hasWork(doc), true);
  delete globalThis.window;
});

test('TIME sayaçları ilerleyince dokunulmamış çizim değişmiş sayılmaz', async () => {
  const { registry } = await import('../src/ext-api.js'); await import('../src/ext/cmdparity.js');
  const doc = new CadDocument(); doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [], header: { INSUNITS: 4 } }, 'Y.dxf');
  const once = JSON.stringify(doc.toNative({}).docExt.time); assert.ok(once && registry.nativeHooks.some((k) => k.key === 'time'));
  rememberStart(doc); await sleep(30); doc.dirty = true;
  assert.notEqual(JSON.stringify(doc.toNative({}).docExt.time), once, 'sayaç ilerler'); assert.equal(hasWork(doc), false);
  doc.addLayer('YENİ', '#ff0000'); assert.equal(hasWork(doc), true);
});
