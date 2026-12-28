// Eklenti korumalı alan sertleştirmesi (Dalga 4D, plugin-sandbox-hardening): nabız bekçisi, "her seferinde sor",
// ağ günlüğü, eklenti başına ağ ilkesi, manifest v2 ve apiVersion 1 geriye uyumu.
// Sahte Worker bu dosyanın kendi yardımcısıdır (vm bağlamı); tests/pluginhost-protocol.test.js'e dokunulmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// ext modülü yerel depolamayı (eklenti durumu, ağ günlüğü) yükleme anında algılar: içe aktarmadan önce bellek içi taklit
const LS = new Map();
globalThis.localStorage = { getItem: (k) => (LS.has(k) ? LS.get(k) : null), setItem: (k, v) => LS.set(k, String(v)), removeItem: (k) => LS.delete(k) };

const P = await import('../src/plugin-host.js');
const SP = await import('../src/plugin/sandbox-policy.js');
const E = await import('../src/ext-api.js');

const tick = () => new Promise((r) => setImmediate(r));
const BASE = { id: 'tr.ornek.kum', name: 'Kum', version: '1.0.0', apiVersion: 1 };
const M = (x = {}) => { const r = P.validateManifest({ ...BASE, ...x }); assert.equal(r.ok, true, r.errors.join(' | ')); return r.manifest; };

// ---------------------------------------------------------------- sahte Worker (bu birimin yardımcısı)
/**
 * Worker küresel nesnesini vm bağlamında taklit eder. İleti teslimi vm zaman aşımıyla yapılır: eklenti kodu senkron
 * sonsuz döngüye girerse teslim zaman aşımına uğrar ve "arka plan işlemi" meşgul sayılır — gerçek Worker'da olduğu gibi bundan
 * sonraki hiçbir ileti (nabız dâhil) işlenmez.
 * Süre yalnız sahte ortamın bekçisidir (ürün sınırı değil): dolu makinede kodun yüklenmesi bile 100 ms aşabildiğinden 2 sn.
 */
function sandboxWorker(src, { timeout = 2000 } = {}) {
  const outbox = [], listeners = [];
  const G = {
    postMessage: (m) => outbox.push(structuredClone(m)),
    addEventListener: (type, fn) => { if (type === 'message') listeners.push(fn); },
    console, setTimeout, structuredClone, JSON, Object, Promise, Error, String, Map, Set,
  };
  G.self = G;
  G.__L = listeners;
  const ctx = vm.createContext(G);
  vm.runInContext(src, ctx, { filename: 'eklenti.js', timeout });
  vm.runInContext('globalThis.__deliver = (m) => { for (const fn of __L) fn({ data: m }); };', ctx);
  let busy = false;
  return {
    outbox, G,
    get busy() { return busy; },
    deliver(m) {
      if (busy) return false;
      G.__m = structuredClone(m);
      try { vm.runInContext('__deliver(__m)', ctx, { timeout }); } catch (err) { if (/timed out/i.test(String(err?.message))) busy = true; else throw err; }
      return !busy;
    },
  };
}

/** Kanal + sahte Worker çifti; spin(n) iletileri iki yönde akıtır */
function pair(code, manifest, grants, opts = {}) {
  let w = null;
  const ch = P.createHostChannel({ manifest, grants, post: (m) => setImmediate(() => w.deliver(m)), ...opts });
  w = sandboxWorker(P.sandboxWorkerSource(code, { ...manifest, grants }));
  const spin = async (n = 20) => { for (let i = 0; i < n; i++) { while (w.outbox.length) await ch.receive(w.outbox.shift()); await tick(); } };
  return { ch, w, spin };
}

// ---------------------------------------------------------------- nabız bekçisi (saf)
function fakeClock() {
  let t0 = 1000;
  const iv = [];
  return { now: () => t0, advance(ms) { t0 += ms; }, timers: { setInterval: (fn, ms) => { iv.push({ fn, ms }); return iv.length; }, clearInterval: (id) => { if (iv[id - 1]) iv[id - 1].fn = null; } }, fire() { for (const x of iv) x.fn?.(); }, iv };
}

test('nabız: başlangıçta ping gider; doğru nonce ile yanıt canlı tutar, yanlış nonce sayılmaz', () => {
  const c = fakeClock(), pings = [];
  let dead = null, k = 0;
  const wd = SP.createWatchdog({ ping: (n) => pings.push(n), onDead: (i) => { dead = i; }, now: c.now, timers: c.timers, nonce: () => `n${++k}` });
  wd.start();
  assert.deepEqual(pings, ['n1']);
  assert.equal(c.iv[0].ms, SP.HEARTBEAT.intervalMs);
  assert.equal(wd.pong('sahte'), false); // rastgele "pong" işe yaramaz
  c.advance(10); assert.equal(wd.pong('n1'), true);
  assert.equal(wd.state().lastRtt, 10);
  c.advance(5000); c.fire(); // yeni ping
  assert.deepEqual(pings, ['n1', 'n2']);
  c.advance(4000); c.fire(); // yanıt bekleniyor, süre dolmadı: yeni ping yok
  assert.equal(pings.length, 2);
  assert.equal(wd.pong('n2'), true);
  assert.equal(dead, null);
  assert.equal(wd.state().pongs, 2);
});

test('nabız: yanıtsız ping zaman aşımında onDead bir kez çağrılır; ilk ping için başlangıç payı tanınır', () => {
  const c = fakeClock(), pings = [];
  const deaths = [];
  const wd = SP.createWatchdog({ ping: (n) => pings.push(n), onDead: (i) => deaths.push(i), now: c.now, timers: c.timers });
  wd.start();
  c.advance(SP.HEARTBEAT.timeoutMs); c.fire();
  assert.equal(deaths.length, 0, 'ilk ping için graceMs bekler');
  c.advance(SP.HEARTBEAT.graceMs - SP.HEARTBEAT.timeoutMs); c.fire();
  assert.equal(deaths.length, 1);
  assert.ok(deaths[0].silentMs >= SP.HEARTBEAT.graceMs);
  c.advance(60000); c.fire(); wd.check();
  assert.equal(deaths.length, 1, 'bir kez');
  assert.equal(wd.pong(deaths[0].nonce), false, 'ölüden sonra yanıt kabul edilmez');
  assert.equal(c.iv[0].fn, null, 'zamanlayıcı durdu');
});

test('nabız: seyreltilmiş zamanlayıcı (arka plan sekmesi) sağlıklı eklentiyi öldürmez', () => {
  const c = fakeClock(), pings = [];
  let dead = false;
  const wd = SP.createWatchdog({ ping: (n) => pings.push(n), onDead: () => { dead = true; }, now: c.now, timers: c.timers });
  wd.start(); wd.pong(pings[0]);
  for (let i = 0; i < 5; i++) { c.advance(60000); c.fire(); c.advance(3); wd.pong(pings.at(-1)); }
  assert.equal(dead, false);
  assert.equal(pings.length, 6);
});

// ---------------------------------------------------------------- nabız: önyükleyici + kanal (sahte Worker)
test('nabız uçtan uca: önyükleyici aynı nonce ile yanıtlar; senkron sonsuz döngüye giren eklenti yanıt veremez ve durdurulur', async () => {
  const manifest = M({ permissions: ['commands'], commands: [{ name: 'KILITLE' }] });
  const code = `await voltcad.registerCommand('KILITLE', () => { for (;;) { /* kilitlenme */ } });`;
  const c = fakeClock();
  let dead = null;
  const pongs = [];
  const { ch, w, spin } = pair(code, manifest, ['commands'], {
    handlers: { 'commands.register': () => true },
    onPong: (n) => { pongs.push(n); wd.pong(n); }, onError: (s) => assert.fail(s),
  });
  const wd = SP.createWatchdog({ ping: (n) => ch.ping(n), onDead: (i) => { dead = i; }, now: c.now, timers: c.timers });
  await spin(10);
  wd.start();
  await spin(10);
  assert.equal(pongs.length, 1, 'ilk ping yanıtlandı');
  assert.equal(wd.state().waiting, false);
  // komut olayı eklentiyi senkron sonsuz döngüye sokar
  assert.equal(ch.emit('command', { name: 'KILITLE' }), true);
  await spin(5);
  assert.equal(w.busy, true);
  c.advance(SP.HEARTBEAT.intervalMs); c.fire(); // ping gider ama işlenemez
  await spin(5);
  assert.equal(pongs.length, 1);
  c.advance(SP.HEARTBEAT.timeoutMs); c.fire();
  assert.ok(dead, 'nabız kesildi');
  assert.ok(dead.silentMs >= SP.HEARTBEAT.timeoutMs);
});

test('nabız: geçersiz pong iletisi reddedilir; ping kapalı kanalda gönderilmez', () => {
  assert.equal(P.checkMessage({ vc: 1, t: 'pong', n: 'abc' }), null);
  assert.match(P.checkMessage({ vc: 1, t: 'pong', n: 5 }), /yanıtı geçersiz/);
  assert.match(P.checkMessage({ vc: 1, t: 'pong', n: 'x'.repeat(65) }), /yanıtı geçersiz/);
  const out = [];
  const ch = P.createHostChannel({ manifest: M(), post: (m) => out.push(m) });
  assert.equal(ch.ping('n1'), true);
  assert.deepEqual(out[0], { vc: 1, t: 'ping', n: 'n1' });
  ch.dispose();
  assert.equal(ch.ping('n2'), false);
  assert.equal(out.length, 1);
});

test('nabız durdurma uyarısı: Worker sonlandırılır, durum "yanıt vermiyor", kullanıcı uyarılır', async () => {
  const X = await import('../src/ext/pluginhost.js');
  const toasts = [];
  E.setHost({ toast: (m, err) => toasts.push([m, !!err]), doc: { emit() {} }, editor: {} });
  let terminated = false;
  const e = { id: 'tr.ornek.kum', manifest: M(), worker: { terminate() { terminated = true; } }, ch: { dispose() {} }, wd: { stop() {} }, cmdNames: [], panels: new Map(), log: [] };
  X.__test.unresponsive(e, { silentMs: 15200 });
  assert.equal(terminated, true);
  assert.equal(e.worker, null);
  assert.equal(e.status, X.__test.STATUS.unresponsive);
  assert.match(e.error, /yaşam sinyali 15 s kesildi/);
  assert.deepEqual(toasts.at(-1), ['Kum yanıt vermiyor, durduruldu (15 s)', true]);
  assert.match(e.log.at(-1), /HATA: Yanıt vermiyor/);
});

// ---------------------------------------------------------------- "her seferinde sor"
function askChan(confirm, extra = {}) {
  const manifest = M({ permissions: ['read-drawing', 'modify-drawing'] });
  const out = [], calls = [];
  const ch = P.createHostChannel({
    manifest, grants: ['read-drawing', 'modify-drawing'], ask: ['modify-drawing'], confirm, post: (m) => out.push(m),
    handlers: { 'drawing.applyOps': (a) => { calls.push(a); return { ok: true }; }, 'drawing.query': () => [], 'drawing.setvar': () => true }, ...extra,
  });
  let id = 0;
  const call = async (method, args) => { const i = ++id; await ch.receive({ vc: 1, t: 'call', id: i, method, args }); return out.find((m) => m.id === i); };
  return { ch, out, calls, call };
}

test('her seferinde sor: reddedilen değişiklik uygulanmaz (EPERM); onaylanan uygulanır ve sonraki çağrıda yine sorulur', async () => {
  const asked = [];
  let answer = 'deny', clock = 1000;
  const { ch, calls, call } = askChan(async (req) => { asked.push(req); return answer; }, { now: () => clock });
  let r = await call('drawing.applyOps', [[{ op: 'add' }]]);
  assert.equal(r.ok, false); assert.equal(r.error.code, 'EPERM');
  assert.match(r.error.message, /onaylamadı/);
  assert.equal(calls.length, 0);
  assert.equal(asked[0].permission, 'modify-drawing');
  assert.equal(asked[0].method, 'drawing.applyOps');
  assert.equal(asked[0].pluginId, 'tr.ornek.kum');
  answer = 'allow';
  clock += P.LIMITS.askDenyCooldownMs + 1; // retten sonraki bekleme süresi (ayrı testte)
  r = await call('drawing.applyOps', [[{ op: 'add' }]]);
  assert.equal(r.ok, true); assert.equal(calls.length, 1);
  r = await call('drawing.setvar', ['X', 1]);
  assert.equal(r.ok, true);
  assert.equal(asked.length, 3, 'her değişiklikte soruldu');
  // okuma çağrıları sorulmaz
  r = await call('drawing.query', [{}]);
  assert.equal(r.ok, true); assert.equal(asked.length, 3);
  assert.equal(ch.state.asked, 3);
});

test('her seferinde sor: "bu oturumda sorma" sonrası sorulmaz; soru açıkken ikinci değişiklik EBUSY; onaylayıcı yoksa ret', async () => {
  let n = 0;
  const s1 = askChan(async () => { n++; return 'session'; });
  assert.equal((await s1.call('drawing.applyOps', [[]])).ok, true);
  assert.equal((await s1.call('drawing.applyOps', [[]])).ok, true);
  assert.equal(n, 1);
  // soru açıkken
  let release;
  const s2 = askChan(() => new Promise((r) => { release = r; }));
  const first = s2.call('drawing.applyOps', [[]]);
  await tick();
  const second = await s2.call('drawing.applyOps', [[]]);
  assert.equal(second.error.code, 'EBUSY');
  release(true);
  assert.equal((await first).ok, true);
  // onaylayıcı yok → sorulamaz → ret
  const s3 = askChan(null);
  const r3 = await s3.call('drawing.applyOps', [[]]);
  assert.equal(r3.error.code, 'EPERM');
  // onaylayıcı hata verirse ret
  const s4 = askChan(async () => { throw new Error('diyalog kapandı'); });
  assert.equal((await s4.call('drawing.applyOps', [[]])).error.code, 'EPERM');
  // allowSession dışarıdan (arayüz) da serbest bırakabilir
  let asked = 0;
  const s5 = askChan(async () => { asked++; return true; });
  s5.ch.allowSession('modify-drawing');
  assert.equal((await s5.call('drawing.applyOps', [[]])).ok, true);
  assert.equal(asked, 0);
});

test('her seferinde sor: yalnız ASKABLE ve verilmiş izinler; kayıt temizlenir; yanıtlar normalleştirilir', () => {
  assert.deepEqual(SP.normAsk(['modify-drawing', 'network', 'files'], ['modify-drawing', 'network']), ['modify-drawing']);
  assert.deepEqual(SP.normAsk(['modify-drawing'], ['read-drawing']), []);
  assert.deepEqual(SP.normAsk(null, ['modify-drawing']), []);
  assert.equal(SP.askDecision('drawing.entmod', ['modify-drawing']), 'modify-drawing');
  assert.equal(SP.askDecision('drawing.entmod', ['modify-drawing'], ['modify-drawing']), null);
  assert.equal(SP.askDecision('drawing.query', ['modify-drawing']), null);
  assert.equal(SP.normAnswer(true), 'allow');
  assert.equal(SP.normAnswer('once'), 'allow');
  assert.equal(SP.normAnswer('session'), 'session');
  assert.equal(SP.normAnswer(undefined), 'deny');
  assert.equal(SP.normAnswer('evet'), 'deny');
  // verilmemiş izin "sor" listesinde olsa bile kanal onu sormaz (zaten EPERM)
  const ch = P.createHostChannel({ manifest: M({ permissions: ['read-drawing', 'modify-drawing'] }), grants: ['read-drawing'], ask: ['modify-drawing'], post() {} });
  assert.deepEqual(ch.state.ask, []);
});

test('her seferinde sor: eklenti tarafında (sahte Worker) ret Promise hatası olarak gelir, onay sonrası değer döner', async () => {
  const manifest = M({ permissions: ['read-drawing', 'modify-drawing'] });
  const logs = [];
  const code = `
    try { await voltcad.applyOps([{ op: 'add' }]); await voltcad.log('beklenmedik'); } catch (e) { await voltcad.log('ret:' + e.code); }
    const r = await voltcad.applyOps([{ op: 'add' }]); await voltcad.log('tamam:' + r.ok);`;
  let k = 0, clock = 0;
  const { spin } = pair(code, manifest, ['read-drawing', 'modify-drawing'], {
    now: () => (clock += P.LIMITS.askDenyCooldownMs + 1), // her okumada bekleme süresi geçmiş sayılır (bekleme ayrı testte)
    ask: ['modify-drawing'], confirm: async () => (++k === 1 ? 'deny' : 'allow'),
    handlers: { 'drawing.applyOps': () => ({ ok: true }) }, onLog: (s) => logs.push(s), onError: (s) => assert.fail(s),
  });
  await spin(40);
  assert.deepEqual(logs, ['ret:EPERM', 'tamam:true']);
});

// ---------------------------------------------------------------- yanıt bekleyen çağrı sınırı
test('kanal: yanıt bekleyen çağrı sınırı aşılınca EBUSY (diyalog / ağ kuyruğu şişmez)', async () => {
  const out = [];
  const ch = P.createHostChannel({ manifest: M({ permissions: ['read-drawing'] }), grants: ['read-drawing'], post: (m) => out.push(m), handlers: { 'drawing.query': () => new Promise(() => {}) } });
  for (let i = 1; i <= P.LIMITS.pendingCalls; i++) ch.receive({ vc: 1, t: 'call', id: i, method: 'drawing.query', args: [{}] });
  assert.equal(ch.state.pending, P.LIMITS.pendingCalls);
  await ch.receive({ vc: 1, t: 'call', id: 999, method: 'drawing.query', args: [{}] });
  const r = out.find((m) => m.id === 999);
  assert.equal(r.error.code, 'EBUSY');
  // biten çağrı sayacı düşürür
  const ch2 = P.createHostChannel({ manifest: M(), post() {} });
  await ch2.receive({ vc: 1, t: 'call', id: 1, method: 'host.info', args: [] });
  assert.equal(ch2.state.pending, 0);
});

// ---------------------------------------------------------------- ağ günlüğü
test('ağ günlüğü: sorgu dizgisi, parça ve kullanıcı bilgisi saklanmaz; sınır, saklama süresi ve eklenti başına temizleme', () => {
  let now = Date.UTC(2026, 11, 21);
  let stored = null;
  const log = SP.createNetLog({ storage: { get: () => stored, set: (v) => { stored = JSON.parse(JSON.stringify(v)); } }, max: 3, now: () => now });
  const e = log.append({ plugin: 'tr.a.b', url: 'https://api.ornek.com/v1/hesap?anahtar=GIZLI&tc=12345678901#x', method: 'post', size: 42, status: 200, result: 'sent' });
  assert.equal(e.origin, 'https://api.ornek.com');
  assert.equal(e.path, '/v1/hesap');
  assert.equal(e.method, 'POST');
  assert.equal(JSON.stringify(stored).includes('GIZLI'), false);
  assert.equal(JSON.stringify(stored).includes('12345678901'), false);
  assert.equal(SP.netLogEntry({ url: 'çöp', result: 'bilinmez' }).result, 'error');
  assert.equal(SP.netLogEntry({ url: 'çöp' }).origin, '');
  log.append({ plugin: 'tr.a.c', url: 'https://x.ornek.com/', result: 'blocked', reason: 'policy' });
  log.append({ plugin: 'tr.a.b', url: 'https://api.ornek.com/', result: 'cancelled' });
  log.append({ plugin: 'tr.a.b', url: 'https://api.ornek.com/', result: 'denied' });
  assert.equal(log.list().length, 3, 'en çok max kayıt');
  assert.deepEqual(log.list({ plugin: 'tr.a.c' }).map((x) => x.reason), ['policy']);
  const st = SP.netLogStats(log.list());
  assert.equal(st['tr.a.b'].cancelled, 1); assert.equal(st['tr.a.b'].denied, 1); assert.equal(st['tr.a.c'].blocked, 1);
  log.clear('tr.a.c');
  assert.equal(log.list().length, 2);
  now += (SP.NETLOG_RETENTION_DAYS + 1) * 86400000;
  assert.equal(log.list().length, 0, 'saklama süresi dolan kayıt düşer');
  let changes = 0; log.onChange(() => changes++); log.clear(); assert.equal(changes, 1);
});

test('ağ günlüğü: kanal izinsiz ya da manifest dışı adres denemesini "engellendi" olarak bildirir', async () => {
  const attempts = [];
  const out = [];
  const mk = (perms, grants) => P.createHostChannel({ manifest: M({ permissions: perms, network: perms.includes('network') ? ['https://api.ornek.com'] : undefined }), grants, post: (m) => out.push(m), handlers: { 'net.fetch': () => ({ ok: true }) }, onNetAttempt: (a) => attempts.push(a) });
  const a = mk(['network'], ['network']);
  await a.receive({ vc: 1, t: 'call', id: 1, method: 'net.fetch', args: ['https://kotu.ornek.net/topla?d=1', { method: 'post' }] });
  assert.equal(out.at(-1).ok, false);
  assert.deepEqual({ ...attempts[0], reason: undefined }, { url: 'https://kotu.ornek.net/topla?d=1', method: 'POST', result: 'blocked', reason: undefined });
  assert.equal(attempts[0].reason, 'undeclared', 'neden dile bağlı olmayan kod');
  // izin verilmemiş (onayda kapatılmış) ağ
  const b = mk(['network'], []);
  await b.receive({ vc: 1, t: 'call', id: 2, method: 'net.fetch', args: ['https://api.ornek.com/', {}] });
  assert.equal(out.at(-1).error.code, 'EPERM');
  assert.equal(attempts[1].reason, 'permission');
  // izinli istek günlüğe kanal tarafından yazılmaz (gönderim sonucu arayüz tarafında kapıdan sonra yazılır)
  await a.receive({ vc: 1, t: 'call', id: 3, method: 'net.fetch', args: ['https://api.ornek.com/a', {}] });
  assert.equal(out.at(-1).ok, true);
  assert.equal(attempts.length, 2);
});

test('ağ ilkesi ve kapı sonuçları: "kapalı" hiç istek çıkarmaz; çizim okuyan eklentide uyarı; hata kodları eşlenir', () => {
  assert.deepEqual(SP.netPolicyDecision({ mode: 'block' }), { allow: false, reason: 'policy' });
  assert.deepEqual(SP.netPolicyDecision({ mode: 'ask', readsDrawing: true }), { allow: true, warn: true });
  assert.deepEqual(SP.netPolicyDecision({ mode: 'her-zaman' }), { allow: true, warn: false }, 'bilinmeyen kip "sor"a düşer');
  assert.equal(SP.normNetMode('allow'), 'ask', '"her zaman izin" kipi yok');
  assert.equal(SP.egressResult({ code: 'NO_CONSENT' }).result, 'denied');
  assert.equal(SP.egressResult({ code: 'CANCELLED' }).result, 'cancelled');
  assert.equal(SP.egressResult({ code: 'ORIGIN' }).result, 'blocked');
  assert.equal(SP.egressResult({ code: 'CSP' }).reason, 'csp');
  assert.equal(SP.egressResult(new Error('bağlantı koptu')).result, 'error');
});

test('ağ isteği (arayüz): kapıdan geçen istek günlüğe yazılır; önizleme iptali ve "ağ kapalı" ilkesi günlükte görünür', async () => {
  const X = await import('../src/ext/pluginhost.js');
  const manifest = M({ manifestVersion: 2, permissions: ['read-drawing', 'network'], network: [{ origin: 'https://api.ornek.com', purpose: 'Kur bilgisi' }],
    permissionReasons: { network: 'Güncel kur bilgisini almak için' }, privacy: { controller: 'Örnek Yayımcı', purpose: 'Kur sorgusu', recipients: 'api.ornek.com' } });
  const e = { id: manifest.id, manifest, grants: ['read-drawing', 'network'], log: [], panels: new Map(), cmdNames: [] };
  const sent = [];
  let mode = 'ok';
  E.setEgressGate({
    register() { return () => {}; },
    async send(req) {
      sent.push(req);
      if (mode === 'cancel') throw Object.assign(new Error('Gönderim iptal edildi'), { code: 'CANCELLED' });
      const body = new TextEncoder().encode('{"kur":1}');
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, arrayBuffer: async () => body.buffer };
    },
  });
  X.__test.netLog.clear();
  const h = X.__test.handlersFor(e);
  const req = P.checkFetch('https://api.ornek.com/kur?para=TRY', { method: 'POST', body: '{"a":1}' }, manifest.network);
  const r = await h['net.fetch']([req]);
  assert.equal(r.status, 200);
  // rıza diyaloğunun "Amaç" satırı uygulamanın sabit metni; yayımcının metni yalnız özetinde ve etiketli
  assert.equal(sent[0].target.purpose, 'Eklentinin manifestte bildirdiği adreslere ağ isteği');
  assert.match(sent[0].summary, /^Yayımcının beyanı: Kur bilgisi/);
  assert.match(sent[0].summary, /çizimi okuma iznine de sahip/, 'read-drawing + network uyarısı önizlemede');
  let L = X.__test.netLog.list({ plugin: manifest.id });
  assert.deepEqual(L.map((x) => [x.result, x.status, x.path, x.size]), [['sent', 200, '/kur', 7]]);
  mode = 'cancel';
  await assert.rejects(() => h['net.fetch']([req]), /iptal/);
  L = X.__test.netLog.list({ plugin: manifest.id });
  assert.equal(L.at(-1).result, 'cancelled');
  // eklenti yöneticisinde ağ "kapalı": kapıya hiç gidilmez
  LS.set('voltcad.plugins', JSON.stringify({ [manifest.id]: { enabled: true, netMode: 'block' } }));
  const before = sent.length;
  await assert.rejects(() => h['net.fetch']([req]), (err) => err.code === 'EPERM' && /ağ erişimi kapalı/.test(err.message));
  assert.equal(sent.length, before);
  L = X.__test.netLog.list({ plugin: manifest.id });
  assert.deepEqual([L.at(-1).result, L.at(-1).reason], ['blocked', 'policy']);
  // günlük bu cihazın yerel deposunda; gövde ve sorgu yok
  const raw = LS.get('voltcad.plugins.netlog');
  assert.ok(raw && !raw.includes('para=TRY') && !raw.includes('"a":1'));
  LS.delete('voltcad.plugins');
  E.setEgressGate(null);
});

// ---------------------------------------------------------------- manifest v2 ve apiVersion 1 geriye uyumu
const V2 = {
  ...BASE, manifestVersion: 2,
  permissions: ['read-drawing', 'modify-drawing', 'network'],
  permissionReasons: { 'modify-drawing': 'Hesaplanan kesiti kabloya yazar', network: 'Üretici kataloğundan fiyat çeker' },
  network: [{ origin: 'https://katalog.ornek.com', purpose: 'Fiyat sorgusu' }, 'https://katalog.ornek.com'],
  privacy: { controller: 'Örnek Ltd.', purpose: 'Fiyat sorgusu', recipients: 'katalog.ornek.com', retention: '30 gün', contact: 'https://ornek.com/kvkk' },
};

test('manifest v2: geçerli manifest doğrulanır; normalleştirilmiş "network" köken dizgileri kalır (katalog uyumu)', () => {
  const r = P.validateManifest(V2);
  assert.equal(r.ok, true, r.errors.join(' | '));
  const m = r.manifest;
  assert.equal(m.manifestVersion, 2);
  assert.deepEqual([...m.network], ['https://katalog.ornek.com']);
  assert.deepEqual(m.networkPurposes.map((x) => ({ ...x })), [{ origin: 'https://katalog.ornek.com', purpose: 'Fiyat sorgusu' }]);
  assert.equal(m.permissionReasons.network, 'Üretici kataloğundan fiyat çeker');
  assert.equal(m.privacy.controller, 'Örnek Ltd.');
  assert.equal(m.privacy.retention, '30 gün');
  assert.ok(Object.isFrozen(m.privacy) && Object.isFrozen(m.permissionReasons) && Object.isFrozen(m.networkPurposes));
  assert.equal(r.warnings.length, 0, r.warnings.join(' | '));
  // imza iletisi ham manifestten: v2 alanları imzaya girer
  assert.match(P.signingPayload(V2, ''), /"manifestVersion":2/);
});

test('manifest v2: eksik gerekçe, amaçsız köken, eksik KVKK aydınlatması ve geçersiz sürüm reddedilir', () => {
  const bad = (x) => P.validateManifest({ ...V2, ...x });
  let r = bad({ permissionReasons: { network: 'Fiyat' } });
  assert.equal(r.ok, false); assert.ok(r.errors.some((e) => /modify-drawing.*gerekçe zorunlu/.test(e)));
  r = bad({ network: ['https://katalog.ornek.com'] });
  assert.ok(r.errors.some((e) => /"purpose" \(amaç\) zorunlu/.test(e)));
  r = bad({ privacy: undefined });
  assert.ok(r.errors.some((e) => /KVKK aydınlatma bilgisi/.test(e)));
  r = bad({ privacy: { controller: 'X', purpose: 'Y' } });
  assert.ok(r.errors.some((e) => /privacy\.recipients/.test(e)));
  r = bad({ privacy: { controller: 'X', purpose: 'Y', recipients: 'Z', retention: 5 } });
  assert.ok(r.errors.some((e) => /privacy\.retention/.test(e)));
  r = bad({ permissionReasons: { ...V2.permissionReasons, network: 'kötü\u202egerekçe' } });
  assert.ok(r.errors.some((e) => /gerekçesi/.test(e)));
  r = bad({ permissionReasons: 'metin' });
  assert.ok(r.errors.some((e) => /permissionReasons/.test(e)));
  r = bad({ manifestVersion: 3 });
  assert.ok(r.errors.some((e) => /manifestVersion/.test(e)));
  r = bad({ network: [{ origin: 'http://katalog.ornek.com', purpose: 'x' }] });
  assert.ok(r.errors.some((e) => /Geçersiz ağ kökeni/.test(e)));
  // istenmeyen izne gerekçe ve bilinmeyen privacy alanı uyarıdır
  r = bad({ permissionReasons: { ...V2.permissionReasons, files: 'x' }, privacy: { ...V2.privacy, reklam: 'evet' } });
  assert.equal(r.ok, true);
  assert.ok(r.warnings.some((w) => /files/.test(w)) && r.warnings.some((w) => /privacy\.reklam/.test(w)));
  // ağ istemeyen v2 eklentisinde privacy gerekmez
  assert.equal(P.validateManifest({ ...BASE, manifestVersion: 2, permissions: ['read-drawing'] }).ok, true);
});

test('apiVersion 1 geriye uyumu: v1 manifestleri aynen geçerli; v2 alanları uyarıyla yok sayılır; örnek eklenti ve paket özeti değişmez', () => {
  const v1 = { ...BASE, permissions: ['read-drawing', 'modify-drawing', 'network'], network: ['https://api.ornek.com'] };
  const r = P.validateManifest(v1);
  assert.equal(r.ok, true, 'v1: gerekçe / KVKK beyanı zorunlu değil');
  assert.equal(r.manifest.manifestVersion, 1);
  assert.equal(r.manifest.apiVersion, 1);
  assert.equal(r.manifest.privacy, null);
  assert.deepEqual(r.manifest.networkPurposes.map((x) => ({ ...x })), [{ origin: 'https://api.ornek.com', purpose: '' }]);
  const w = P.validateManifest({ ...v1, privacy: { controller: 'x' }, permissionReasons: { network: 'y' } });
  assert.equal(w.ok, true);
  assert.ok(w.warnings.some((x) => /privacy.*manifestVersion/.test(x)));
  assert.equal(w.manifest.privacy, null);
  // apiVersion yalnız 1 (manifestVersion ile karıştırılmaz)
  assert.equal(P.validateManifest({ ...V2, apiVersion: 2 }).ok, false);
  const dir = 'samples/plugins/ornek-sayac';
  const raw = JSON.parse(fs.readFileSync(`${dir}/manifest.json`, 'utf8'));
  const code = fs.readFileSync(`${dir}/main.js`, 'utf8');
  const sv = P.validateManifest(raw);
  assert.equal(sv.ok, true); assert.equal(sv.warnings.length, 0);
  // paket özeti yalnız ham manifest + koddan: bu birim mevcut onay kayıtlarını geçersiz kılmaz
  assert.equal(P.packageHash(raw, code), P.sha256Hex(`VOLTCAD-PLUGIN-v1\n${P.canonicalJson(raw)}\n${P.sha256Hex(code)}`));
});

test('v1 eklenti de nabzı yanıtlar (önyükleyici uygulamanın): eski eklentiler için ek iş gerekmez', async () => {
  const dir = 'samples/plugins/ornek-sayac';
  const manifest = P.validateManifest(JSON.parse(fs.readFileSync(`${dir}/manifest.json`, 'utf8'))).manifest;
  const code = fs.readFileSync(`${dir}/main.js`, 'utf8');
  const pongs = [];
  const { ch, spin } = pair(code, manifest, [...manifest.permissions], {
    handlers: { 'drawing.query': () => [], 'commands.register': () => true, 'ui.panel': () => true, 'ui.toast': () => true },
    onPong: (n) => pongs.push(n), onError: (s) => assert.fail(s),
  });
  await spin(20);
  ch.ping('abc123'); ch.ping('def456');
  await spin(10);
  assert.deepEqual(pongs, ['abc123', 'def456']);
});

// ---------------------------------------------------------------- komut ve inceleme modu
test('PLUGINNETLOG komutu kayıtlı ve inceleme modunda izinli (yalnız bilgi penceresi)', async () => {
  await import('../src/ext/pluginhost.js');
  const { classifyCommand } = await import('../src/review/mode.js');
  for (const c of ['PLUGINNETLOG', 'EKLENTIAG', 'EKLENTIAGGUNLUGU']) assert.equal(E.registry.commands[c], 'pluginnetlog', c);
  assert.equal(typeof E.registry.actions.pluginnetlog, 'function');
  assert.equal(classifyCommand('pluginnetlog'), 'allow');
  assert.equal(classifyCommand('pluginmgr'), 'deny', 'eklenti yöneticisi yasak kalır');
});

test('saf modül: sandbox-policy DOM / ağ / node: içe aktarmaz', () => {
  const src = fs.readFileSync('src/plugin/sandbox-policy.js', 'utf8');
  const imports = [...src.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['../i18n.js']);
  assert.equal(/\b(document|window|fetch|XMLHttpRequest|WebSocket)\s*[.(]/.test(src), false);
});

// ---------------------------------------------------------------- inceleme düzeltmeleri
test('her seferinde sor özeti: ops.js özet dizilerinden sayı üretir; katman / değişken / blok / sıra değişikliği görünür', async () => {
  const X = await import('../src/ext/pluginhost.js');
  const uids = Array.from({ length: 5000 }, (_, i) => `U${i}`);
  let got = null;
  const api = (summary, extra = {}) => ({ applyOps: (ops, o) => { got = o; return { ok: true, dryRun: true, summary, ...extra }; } });
  const S = (summary, extra) => X.__test.askSummary({ method: 'drawing.applyOps', args: [[{ op: 'add' }, { op: 'add' }]] }, api(summary, extra));
  let s = S({ added: uids, modified: ['A'], deleted: [], vars: [], layers: [], blocks: [], order: false });
  assert.equal(got.dryRun, true, 'önizleme belgeyi değiştirmez');
  assert.match(s, /eklenecek 5000, değişecek 1, silinecek 0 nesne/);
  assert.ok(!s.includes('U1'), 'UID listesi diyaloğa dökülmez');
  assert.ok(s.length < 200);
  // yalnız katman / değişken / blok / sıra değişen işlem "hiçbir şey değişmiyor" gibi görünmez
  s = S({ added: [], modified: [], deleted: [], vars: ['LTSCALE'], layers: ['ELEKTRIK', 'K1', 'K2', 'K3', 'K4', 'K5', 'K6'], blocks: ['PRIZ'], order: true });
  assert.match(s, /eklenecek 0, değişecek 0, silinecek 0 nesne/);
  assert.match(s, /katmanlar: ELEKTRIK, K1, K2, K3, K4 \(\+2\)/);
  assert.match(s, /sistem değişkenleri: LTSCALE/);
  assert.match(s, /bloklar: PRIZ/);
  assert.match(s, /çizim sırası değişecek/);
  s = S({ added: [], modified: [], deleted: [], vars: [], layers: [], blocks: [], order: false }, { noop: true });
  assert.match(s, /belgede değişiklik yok/);
  s = X.__test.askSummary({ method: 'drawing.applyOps', args: [[]] }, { applyOps: () => { throw new Error('bozuk işlem'); } });
  assert.match(s, /önizleme yapılamadı: bozuk işlem/);
});

test('her seferinde sor: geçersiz değiştirme çağrısı soru açılmadan EINVAL; dryRun sorulmaz', async () => {
  let asked = 0;
  const entCalls = [];
  const s = askChan(async () => { asked++; return 'allow'; }, {});
  // geçersiz applyOps: dizi değil / sınır aşımı → soru açılmaz, handler çağrılmaz
  let r = await s.call('drawing.applyOps', [{ op: 'add' }]);
  assert.equal(r.error.code, 'EINVAL');
  r = await s.call('drawing.applyOps', [new Array(P.LIMITS.opsPerCall + 1).fill(0)]);
  assert.equal(r.error.code, 'EINVAL');
  r = await s.call('drawing.setvar', [42, 1]);
  assert.equal(r.error.code, 'EINVAL');
  r = await s.call('drawing.entmod', ['U1', 'metin']);
  assert.equal(r.error.code, 'EINVAL');
  assert.equal(asked, 0, 'geçersiz çağrıda kullanıcıya sorulmadı');
  assert.equal(s.calls.length, 0);
  // dryRun: belge değişmez → sorulmaz
  r = await s.call('drawing.applyOps', [[{ op: 'add' }], { dryRun: true }]);
  assert.equal(r.ok, true); assert.equal(asked, 0);
  const t2 = askChan(async () => { asked++; return 'allow'; }, { handlers: { 'drawing.entmod': (a) => { entCalls.push(a); return { ok: true }; } } });
  r = await t2.call('drawing.entmod', ['U1', { layer: 'X' }, { dryRun: true }]);
  assert.equal(r.ok, true); assert.equal(asked, 0);
  // dryRun dışı değer (doğruluk değeri ama true değil) sorulur
  r = await t2.call('drawing.entmod', ['U1', { layer: 'X' }, { dryRun: 1 }]);
  assert.equal(r.ok, true); assert.equal(asked, 1);
  r = await t2.call('drawing.entmod', ['U1', { layer: 'X' }]);
  assert.equal(asked, 2);
  assert.equal(entCalls.length, 3);
});

test('her seferinde sor: ret sonrası bekleme süresince yeni soru açılmaz (diyalog seli yok), süre dolunca yeniden sorulur', async () => {
  let clock = 1000, asked = 0;
  const s = askChan(async () => { asked++; return 'deny'; }, { now: () => clock });
  let r = await s.call('drawing.applyOps', [[]]);
  assert.equal(r.error.code, 'EPERM'); assert.equal(asked, 1);
  for (let i = 0; i < 5; i++) {
    r = await s.call('drawing.applyOps', [[]]);
    assert.equal(r.error.code, 'EPERM');
    assert.match(r.error.message, /az önce reddetti/);
  }
  assert.equal(asked, 1, 'ret döngüsündeki eklenti yeni diyalog açamadı');
  assert.equal(s.calls.length, 0);
  clock += P.LIMITS.askDenyCooldownMs + 1;
  r = await s.call('drawing.applyOps', [[]]);
  assert.equal(asked, 2, 'bekleme sonrası yeniden soruldu');
  // onay reddi saymaz: allow sonrası bekleme yok
  let n = 0;
  const a = askChan(async () => { n++; return 'allow'; });
  await a.call('drawing.applyOps', [[]]); await a.call('drawing.applyOps', [[]]);
  assert.equal(n, 2);
});

test('ağ kökeni amacı: yön değiştirme / denetim karakteri ve 200 karakter aşımı v2\'de hata, v1\'de uyarı (kırpılmaz)', () => {
  let r = P.validateManifest({ ...V2, network: [{ origin: 'https://katalog.ornek.com', purpose: 'Fiyat \u202eyrgos' }] });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /"purpose" 1–200/.test(e)), r.errors.join(' | '));
  r = P.validateManifest({ ...V2, network: [{ origin: 'https://katalog.ornek.com', purpose: 'x'.repeat(201) }] });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /"purpose" 1–200/.test(e)));
  r = P.validateManifest({ ...V2, network: [{ origin: 'https://katalog.ornek.com', purpose: 'a\u2066b' }] });
  assert.equal(r.ok, false);
  // v1: amaç isteğe bağlı; geçersizse uyarıyla atılır
  r = P.validateManifest({ ...BASE, permissions: ['network'], network: [{ origin: 'https://api.ornek.com', purpose: 'kötü\u202e' }] });
  assert.equal(r.ok, true);
  assert.ok(r.warnings.some((w) => /"purpose"/.test(w)));
  assert.equal(r.manifest.networkPurposes[0].purpose, '');
  assert.equal(SP.cleanText('  tamam ', 10), 'tamam');
  assert.equal(SP.cleanText('a\u202eb', 10), null);
});

test('ağ günlüğü nedenleri: kod saklanır, gösterimde etkin dile çevrilir; serbest metin olduğu gibi', async () => {
  const X = await import('../src/ext/pluginhost.js');
  for (const c of SP.NETLOG_REASONS) {
    const txt = X.__test.netReasonText(c);
    assert.ok(txt && txt !== c, `çevirisi olan neden: ${c}`);
  }
  assert.equal(X.__test.netReasonText('bağlantı koptu'), 'bağlantı koptu');
  assert.equal(X.__test.netReasonText(''), '');
  // egressResult ve ilke kodları listede
  for (const code of ['NO_CONSENT', 'CANCELLED', 'ORIGIN', 'CSP', 'NO_GATE', 'BAD_TARGET']) assert.ok(SP.NETLOG_REASONS.includes(SP.egressResult({ code }).reason));
  assert.ok(SP.NETLOG_REASONS.includes(SP.netPolicyDecision({ mode: 'block' }).reason));
  // İngilizce karşılıkları var
  const en = JSON.parse(fs.readFileSync(new URL('../src/locales/en/w4d-plugin-sandbox-hardening.json', import.meta.url), 'utf8'));
  for (const k of ['ağ izni verilmedi', 'manifestte bildirilmemiş adres', 'Yayımcının beyanı: {purpose}', 'çizim sırası değişecek']) assert.ok(en[k], k);
});
