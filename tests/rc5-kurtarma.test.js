// rc.5: çöküşten sonra kurtarma — depo kilitliyken açılış. Ayrıntı: docs/features/masaustu.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { waitForStorage, startStorage, storageState, idbReady, needStorage } from '../src/storageready.js';
import { recKey } from '../src/tabs/session.js';
import { world, line } from './_sekme-world.js';

const src = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
/** İlk `bad` açılış düşer */
const fakeIdb = (bad) => ({ n: 0, open() { const r = {}; setTimeout(() => (++this.n <= bad ? r.onerror({ preventDefault() {} }) : ((r.result = { close() {} }), r.onsuccess())), 1); return r; } });
const recOf = (w, x = w.tabs.active) => { const r = w.idb.m.get(recKey(w.tabs.sid, x.id)); return r ? JSON.parse(r.vcad).entities.length : 0; };

test('depo: aralık artarak yeniden denenir; dosyalar kilitliyken depoya hiç dokunulmaz', async () => {
  const at = [], idb = fakeIdb(0);
  let busy = 5;
  assert.equal(await waitForStorage(idb, { pause: 10, grow: 2, probe: async () => { at.push(performance.now()); assert.equal(idb.n, 0); return !busy || !busy--; } }), true);
  assert.equal(at.length, 6); assert.equal(idb.n, 1);
  assert.ok(at[5] - at[4] > 3 * (at[1] - at[0]), 'bekleme artar');
  const never = fakeIdb(0);
  assert.equal(await waitForStorage(never, { limit: 40, pause: 5, probe: async () => false }), false);
  assert.equal(never.n, 0, 'süre dolunca da dokunulmaz');
  assert.equal(await waitForStorage(fakeIdb(0), { probe: async () => { throw new Error('eski ana süreç'); } }), true);
});

test('depo durumu: beklerken ve kapalıyken kurtarma kaydı yazılmaz, silinmez; açılınca yazılır', async () => {
  assert.equal(storageState(), 'ready', 'tarayıcı: beklenmez'); assert.equal(await idbReady(), true);
  let clock = 1e6; const w = world({ over: { now: () => clock, storageOk: () => storageState() === 'ready' } });
  w.idb.m.set('rec:eski:1', { name: 'a', time: 1, vcad: '{}' });
  await w.open('A.dwg', 'C:/A.dwg', 1); w.doc.addEntities('x', [line(3)]);
  const p = startStorage(fakeIdb(3), { pause: 5 });
  assert.equal(storageState(), 'wait');
  await w.tabs.tick(); await w.tabs.flush(); assert.deepEqual([...w.idb.m.keys()], ['rec:eski:1']);
  await p; await needStorage(); assert.equal(storageState(), 'ready');
  await w.tabs.tick(); assert.equal(recOf(w), 2);
  assert.equal(await startStorage(fakeIdb(1e9), { limit: 30, pause: 5 }), false);
  assert.equal(storageState(), 'off'); await assert.rejects(needStorage());
  w.doc.addEntities('x', [line(4)]); clock += 100000;
  await w.tabs.tick(); assert.equal(recOf(w), 2); assert.ok(w.idb.m.has('rec:eski:1'));
  await startStorage(fakeIdb(0));
});

test('açılış: arayüz depoyu beklemez; depoya giden her yol önce hazır olmasını bekler', () => {
  const boot = src('src/boot.js');
  assert.doesNotMatch(boot, /await\s+(storage|startStorage|waitForStorage|idbReady)/); assert.match(boot, /startStorage\(/);
  for (const f of ['src/main.js', 'src/histstore.js', 'src/catalog.js', 'src/shx/store.js', 'src/ext/pluginhost.js']) {
    const s = src(f), i = s.search(/(indexedDB|idb)\.open\(/);
    assert.ok(i > 0, f); assert.match(s.slice(Math.max(0, i - 500), i), /needStorage\(\)/, f);
  }
  assert.match(src('src/ext/filetabs.js'), /idbReady\(\)\.then\(\(ok\) => \{ if \(ok\) holdSession\(navigator\.locks/); // Web Locks kota veritabanını açar
});

test('ana süreç: başka sürecin tuttuğu depo dosyası anlaşılır', () => {
  const G = createRequire(import.meta.url)('../electron/profile-guard.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-kurtarma-'));
  try {
    assert.equal(G.storageBusy(fs, dir), false, 'yeni profil');
    const mk = (...p) => { const f = path.join(dir, ...p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x'); return f; };
    const quota = mk('WebStorage', 'QuotaManager'), lock = mk('IndexedDB', 'app_local_0.indexeddb.leveldb', 'LOCK'), local = mk('Local Storage', 'leveldb', 'LOCK');
    assert.equal(G.storageBusy(fs, dir), false); assert.equal(fs.readFileSync(quota, 'utf8'), 'x', 'içerik değişmez');
    const held = (f, code = 'EBUSY') => ({ readdirSync: fs.readdirSync, closeSync: fs.closeSync, readSync: fs.readSync, openSync: (p, m) => { if (p === f) throw Object.assign(new Error(code), { code }); return fs.openSync(p, m); } });
    assert.equal(G.storageBusy(held(quota), dir), true); assert.equal(G.storageBusy(held(lock, 'EPERM'), dir), true);
    const sqlite = { ...held(null), readSync: (_h, _b, _o, n, at) => { if (at <= 0x40000001 && at + n > 0x40000001) throw Object.assign(new Error('kilit'), { code: 'EBUSY' }); return 0; } };
    assert.equal(G.storageBusy(sqlite, dir), true, 'dosya açılır ama önceki sürecin SQLite işlemi sürüyor');
    assert.equal(G.storageBusy(held(local), dir), false, 'yerel ayar kilidini bu süreç tutar'); assert.equal(G.storageBusy(held(local), dir, { local: true }), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('katalog: depo gecikirse o arada eklenen kayıt okunmamış kütüphanenin üzerine yazılmaz', async () => {
  const { S, initLibrary, flushLibrary } = await import('../src/ext/catalog.js'), { memoryLibrary } = await import('../src/catalog.js');
  let saved = 0, open; const lib = { ...memoryLibrary(), load: () => new Promise((r) => { open = () => r(null); }), save: async () => { saved++; } };
  const p = initLibrary(lib); await flushLibrary(); assert.equal(saved, 0); assert.equal(S.libUnread, true);
  open(); await p; await flushLibrary(); assert.equal(saved, 1);
});
