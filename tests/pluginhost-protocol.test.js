// Eklenti mesaj protokolü (sahte Worker): izin kapısı, bilinmeyen yöntem, hatalı ileti, komut / panel / ağ denetimi,
// hız sınırı, olay süzme; önyükleyicinin (sandboxWorkerSource) vm içinde ağ API'lerini kapatması ve uçtan uca çağrılar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as P from '../src/plugin-host.js';

const M = (x = {}) => P.validateManifest({ id: 'tr.ornek.proto', name: 'Proto', version: '1.0.0', apiVersion: 1, ...x }).manifest;
const tick = () => new Promise((r) => setImmediate(r));

function chan({ manifest, grants, handlers = {}, now } = {}) {
  const out = [], errors = [];
  const ch = P.createHostChannel({ manifest, grants, post: (m) => out.push(structuredClone(m)), handlers, onError: (s) => errors.push(s), now });
  const call = async (method, args, id = out.length + 1000) => { await ch.receive({ vc: 1, t: 'call', id, method, args }); return out.find((m) => m.id === id); };
  return { ch, out, errors, call };
}

test('protokol: izin verilmeyen yöntem EPERM; istenip onaylanmayan izin de verilmez', async () => {
  const manifest = M({ permissions: ['read-drawing', 'modify-drawing'] });
  const seen = [];
  const { call } = chan({ manifest, grants: ['read-drawing', 'files'], handlers: { 'drawing.query': (a) => { seen.push(a); return [{ uid: 'U1', type: 'LINE' }]; }, 'drawing.applyOps': () => assert.fail('çağrılmamalı'), 'storage.get': () => assert.fail('çağrılmamalı') } });
  const q = await call('drawing.query', [{ type: 'LINE' }]);
  assert.deepEqual(q, { vc: 1, t: 'result', id: q.id, ok: true, value: [{ uid: 'U1', type: 'LINE' }] });
  assert.deepEqual(seen, [[{ type: 'LINE' }]]);
  const m = await call('drawing.applyOps', [[]]);
  assert.equal(m.ok, false);
  assert.equal(m.error.code, 'EPERM'); // modify-drawing istendi ama kullanıcı onaylamadı
  assert.match(m.error.message, /modify-drawing/);
  const s = await call('storage.get', ['x']);
  assert.equal(s.error.code, 'EPERM'); // files onaylandı ama manifestte istenmedi → yok sayılır
  const n = await call('net.fetch', ['https://x.com']);
  assert.equal(n.error.code, 'EPERM');
});

test('protokol: bilinmeyen yöntem ENOSYS, hatalı ileti EINVAL, işleyici hatası EFAIL; host.info izinsiz', async () => {
  const { call, ch, out, errors } = chan({ manifest: M({ permissions: ['read-drawing'] }), grants: ['read-drawing'], handlers: { 'drawing.entget': () => { throw new Error('patladı'); } } });
  assert.equal((await call('eval', ['1'])).error.code, 'ENOSYS');
  assert.equal((await call('__proto__', [])).error.code, 'ENOSYS');
  assert.equal((await call('drawing.entget', ['U'])).error.code, 'EFAIL');
  assert.equal((await call('drawing.getvar', ['X'])).error.code, 'ENOSYS'); // işleyici yok (ortamda desteklenmiyor)
  await ch.receive({ vc: 1, t: 'call', id: 77, method: 'drawing.query', args: 'dizi değil' });
  assert.equal(out.find((m) => m.id === 77).error.code, 'EINVAL');
  await ch.receive({ vc: 2, t: 'call', id: 78, method: 'host.info' });
  assert.equal(out.find((m) => m.id === 78).error.code, 'EINVAL');
  const before = out.length;
  await ch.receive('düz metin');
  await ch.receive({ vc: 1, t: 'call', id: -1, method: 'host.info' });
  assert.equal(out.length, before);
  assert.equal(errors.length, 2);
  const info = await call('host.info', []);
  assert.equal(info.value.plugin.id, 'tr.ornek.proto');
  assert.deepEqual(info.value.grants, ['read-drawing']);
  assert.equal(info.value.apiVersion, 1);
});

test('protokol: yanıtlar düz veri (işlev / ana nesne başvurusu sızmaz)', async () => {
  const secret = { doc: { items: new Map([[1, 2]]) }, fn() {} };
  const { call } = chan({ manifest: M({ permissions: ['read-drawing'] }), grants: ['read-drawing'], handlers: { 'drawing.entget': () => ({ uid: 'U', host: secret, cb: () => 1 }) } });
  const r = await call('drawing.entget', ['U']);
  assert.deepEqual(r.value, { uid: 'U', host: { doc: { items: {} } } });
});

test('protokol: komutlar yalnız manifestte bildirilen adlarla; kısa ad ana ada çözülür; olay yalnız kayıtlı komuta', async () => {
  const manifest = M({ permissions: ['commands'], commands: [{ name: 'SAYAC', aliases: ['SYC'] }] });
  const reg = [];
  const { call, ch, out } = chan({ manifest, grants: ['commands'], handlers: { 'commands.register': (a) => { reg.push(a[0]); return true; }, 'commands.unregister': () => true } });
  assert.equal((await call('commands.register', ['LINE'])).error.code, 'EPERM');
  assert.equal((await call('commands.register', ['syc'])).ok, true);
  assert.equal((await call('commands.register', ['SAYAC'])).ok, true);
  assert.deepEqual(reg, ['SAYAC']); // bir kez
  assert.equal(ch.emit('command', { name: 'BASKA' }), false);
  assert.equal(ch.emit('command', { name: 'SAYAC' }), true);
  assert.deepEqual(out.at(-1), { vc: 1, t: 'event', event: 'command', data: { name: 'SAYAC' } });
  await call('commands.unregister', ['SYC']);
  assert.equal(ch.emit('command', { name: 'SAYAC' }), false);
});

test('protokol: değişiklik olayı yalnız abone ve read-drawing izinliyse; panel olayı yalnız açık panele', async () => {
  const manifest = M({ permissions: ['read-drawing', 'ui-panels'], panels: [{ id: 'ana', title: 'Ana' }] });
  const panels = [];
  const { call, ch } = chan({ manifest, grants: ['read-drawing', 'ui-panels'], handlers: { 'ui.panel': (a) => { panels.push(a[0]); return true; }, 'ui.closePanel': () => true } });
  assert.equal(ch.emit('change', { added: ['U1'] }), false);
  await call('drawing.subscribe', []);
  assert.equal(ch.emit('change', { added: ['U1'] }), true);
  await call('drawing.unsubscribe', []);
  assert.equal(ch.emit('change', {}), false);
  assert.equal((await call('ui.panel', [{ id: 'baska', items: [] }])).error.code, 'EFAIL');
  assert.equal((await call('ui.panel', [{ id: 'ana', items: [{ type: 'text', text: 'x' }] }])).ok, true);
  assert.deepEqual(panels[0], { id: 'ana', title: 'Ana', items: [{ type: 'text', text: 'x' }] }); // uygulamaya temizlenmiş tanım gider
  assert.equal(ch.emit('ui', { panel: 'ana', id: 'b', type: 'click' }), true);
  assert.equal(ch.emit('ui', { panel: 'yok' }), false);
  // read-drawing onaylanmadıysa abonelik isteği reddedilir
  const c2 = chan({ manifest, grants: ['ui-panels'] });
  assert.equal((await c2.call('drawing.subscribe', [])).error.code, 'EPERM');
  assert.equal(c2.ch.emit('change', {}), false);
});

test('protokol: ağ isteği izinli kökene denetlenmiş seçeneklerle iletilir; diğerleri reddedilir', async () => {
  const manifest = M({ permissions: ['network'], network: ['https://api.ornek.com'] });
  const reqs = [];
  const { call } = chan({ manifest, grants: ['network'], handlers: { 'net.fetch': (a) => { reqs.push(a[0]); return { ok: true, status: 200, text: 'tamam' }; } } });
  const r = await call('net.fetch', ['https://api.ornek.com/a', { method: 'GET' }]);
  assert.equal(r.value.text, 'tamam');
  assert.equal(reqs[0].init.credentials, 'omit');
  assert.equal(reqs[0].init.redirect, 'error');
  const bad = await call('net.fetch', ['https://evil.example/', {}]);
  assert.equal(bad.ok, false);
  assert.match(bad.error.message, /izinli değil/);
  assert.equal(reqs.length, 1);
});

test('protokol: çizim değiştirme hız sınırı ve işlem sayısı sınırı (sahte saat)', async () => {
  let t = 0;
  const manifest = M({ permissions: ['read-drawing', 'modify-drawing'] });
  let applied = 0;
  const { call } = chan({ manifest, grants: manifest.permissions, now: () => t, handlers: { 'drawing.applyOps': () => ({ ok: true, n: ++applied }) } });
  for (let i = 0; i < P.LIMITS.modifyPerWindow; i++) assert.equal((await call('drawing.applyOps', [[]], 5000 + i)).ok, true);
  assert.equal((await call('drawing.applyOps', [[]], 6000)).error.code, 'EBUSY');
  t += P.LIMITS.windowMs;
  assert.equal((await call('drawing.applyOps', [[]], 6001)).ok, true);
  assert.equal((await call('drawing.applyOps', ['x'], 6002)).error.code, 'EINVAL');
  assert.equal((await call('drawing.applyOps', [new Array(P.LIMITS.opsPerCall + 1).fill({})], 6003)).error.code, 'EINVAL');
});

test('protokol: kapatılan kanal ileti göndermez', async () => {
  const { ch, out, call } = chan({ manifest: M(), grants: [] });
  ch.dispose();
  await call('host.info', []);
  assert.equal(ch.emit('change', {}), false);
  assert.equal(out.length, 0);
});

// ---------------------------------------------------------------- önyükleyici (sahte Worker küresel nesnesi, vm)
function fakeWorker(src) {
  const outbox = [], listeners = { message: [], error: [], unhandledrejection: [] };
  const proto = {
    fetch() { return 'AĞ'; }, XMLHttpRequest: function () {}, WebSocket: function () {}, importScripts() {}, indexedDB: {}, caches: {}, BroadcastChannel: function () {},
    Worker: function () {}, navigator: { userAgent: 'test', language: 'tr', hardwareConcurrency: 4, storage: { getDirectory() {} } },
  };
  const G = Object.create(proto);
  Object.assign(G, {
    postMessage: (m) => outbox.push(structuredClone(m)),
    addEventListener: (type, fn) => (listeners[type] || (listeners[type] = [])).push(fn),
    console, setTimeout, structuredClone, JSON, Object, Promise, Error, String, Map, Set,
  });
  G.self = G;
  const ctx = vm.createContext(G);
  vm.runInContext(src, ctx, { filename: 'eklenti.js' });
  return { G, outbox, deliver: (m) => { for (const fn of listeners.message) fn({ data: structuredClone(m) }); } };
}

test('korumalı alan: önyükleyici ağ / depolama API\'lerini prototip zinciriyle birlikte kapatır; voltcad üzerine yazılamaz', async () => {
  const code = `
    const r = { fetch: typeof self.fetch, proto: typeof Object.getPrototypeOf(self).fetch, xhr: typeof self.XMLHttpRequest, ws: typeof self.WebSocket,
      imp: typeof self.importScripts, idb: typeof self.indexedDB, bc: typeof self.BroadcastChannel, wk: typeof self.Worker, storage: typeof self.navigator.storage, ua: self.navigator.userAgent };
    let over = 'yazılabilir'; try { self.voltcad = null; } catch (e) { over = 'kilitli'; }
    let refetch = 'kapalı'; try { Object.defineProperty(self, 'fetch', { value: () => 1 }); refetch = 'açıldı'; } catch (e) { /* */ }
    await voltcad.log(JSON.stringify({ ...r, over, refetch, has: voltcad.has('read-drawing'), grants: voltcad.grants }));`;
  const w = fakeWorker(P.sandboxWorkerSource(code, { id: 'tr.ornek.proto', name: 'Proto', version: '1.0.0', apiVersion: 1, grants: ['read-drawing'] }));
  await tick();
  const call = w.outbox.find((m) => m.t === 'call');
  assert.equal(call.method, 'log');
  const r = JSON.parse(call.args[0]);
  assert.deepEqual(r, { fetch: 'undefined', proto: 'undefined', xhr: 'undefined', ws: 'undefined', imp: 'undefined', idb: 'undefined', bc: 'undefined', wk: 'undefined', storage: 'undefined', ua: 'test', over: 'kilitli', refetch: 'kapalı', has: true, grants: ['read-drawing'] });
});

test('korumalı alan ↔ kanal uçtan uca: sorgu, izin hatası, komut ve değişiklik olayı, hazır / hata iletileri', async () => {
  const manifest = M({ permissions: ['read-drawing', 'commands'], commands: [{ name: 'ORNEKSAYAC', aliases: ['OSAY'] }] });
  const grants = ['read-drawing', 'commands'];
  const logs = [];
  let ready = false, w = null;
  const registered = [];
  const ch = P.createHostChannel({
    manifest, grants, post: (m) => setImmediate(() => w.deliver(m)),
    handlers: {
      'drawing.query': ([f]) => (f.type === 'LINE' ? [{ uid: 'A', type: 'LINE' }, { uid: 'B', type: 'LINE' }] : []),
      'commands.register': ([name]) => { registered.push(name); return true; },
    },
    onLog: (s) => logs.push(s), onReady: () => { ready = true; }, onError: (s) => logs.push('HATA ' + s),
  });
  const code = `
    const list = await voltcad.query({ type: 'LINE' });
    await voltcad.log('n=' + list.length);
    try { await voltcad.applyOps([]); } catch (e) { await voltcad.log('değiştir:' + e.code); }
    try { await voltcad.registerCommand('BASKA', () => {}); } catch (e) { await voltcad.log('başka:' + e.code); }
    await voltcad.registerCommand('osay', async (ev) => { await voltcad.log('komut:' + ev.name); });
    voltcad.onChange((ev) => voltcad.log('değişti:' + ev.added.join(',')));`;
  w = fakeWorker(P.sandboxWorkerSource(code, { ...manifest, grants }));
  // Worker → uygulama: her ileti kanala
  const pump = async () => { while (w.outbox.length) await ch.receive(w.outbox.shift()); };
  for (let i = 0; i < 40 && !ready; i++) { await pump(); await tick(); }
  assert.equal(ready, true, logs.join(' | '));
  assert.deepEqual(registered, ['ORNEKSAYAC']);
  for (let i = 0; i < 5; i++) { await pump(); await tick(); } // onChange aboneliği
  assert.equal(ch.state.subscribed, true);
  assert.equal(ch.emit('command', { name: 'ORNEKSAYAC' }), true);
  assert.equal(ch.emit('change', { kind: 'commit', added: ['C'], modified: [], deleted: [] }), true);
  for (let i = 0; i < 10; i++) { await tick(); await pump(); }
  assert.deepEqual(logs, ['n=2', 'değiştir:EPERM', 'başka:EPERM', 'komut:ORNEKSAYAC', 'değişti:C']);

  // eklentide yakalanmayan hata → 'error' iletisi
  const errs = [];
  const ch2 = P.createHostChannel({ manifest: M(), grants: [], post: () => {}, onError: (s) => errs.push(s) });
  const w2 = fakeWorker(P.sandboxWorkerSource('throw new Error("bozuk eklenti");', { id: 'tr.ornek.proto', name: 'P', version: '1.0.0', apiVersion: 1, grants: [] }));
  await tick(); await tick();
  for (const m of w2.outbox) await ch2.receive(m);
  assert.match(errs.join(), /bozuk eklenti/);
});
