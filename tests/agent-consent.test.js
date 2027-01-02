// Ajan KVKK rızası, önizleme ve anahtar kasası (src/agent/consent.js, src/agent/keyvault.js, electron/ipc/secrets.cjs):
//  - rıza yokken bulut sağlayıcıya istek atılmaz (sahte ağda 0 çağrı), metin sürümü değişince rıza yeniden sorulur
//  - denetim kaydındaki bayt sayısı istek gövdesine eşittir; önizleme ağa giden baytların aynısını (kırpılmadan) gösterir
//  - gövde gizlenmiş içerikle gider, yanıt yerel olarak geri açılır
//  - Linux'ta safeStorage 'basic_text' ise anahtar diske yazılmaz (oturumluk bellek) ve kullanıcıya uyarı kararı döner
//  - kasa yalnız ASENKRON safeStorage API'sini kullanır; anahtar IPC yanıtlarında / olaylarında hiç görünmez
//  - telemetri yoktur (birimin dosyalarında ağ çağrısı yok)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createEgressGate, createConsentStore } from '../src/privacy/egress.js';
import { createAuditLog } from '../src/privacy/auditlog.js';
import { createAnthropicProvider } from '../src/agent/providers/anthropic.js';
import { createGateTransport, createMemoryKeyStore, createDesktopTransport } from '../src/agent/providers/transport.js';
import { providerTarget, normalizeConfig } from '../src/agent/providers/index.js';
import { mockResponse, sse } from '../src/agent/providers/mock.js';
import { createRedactor } from '../src/agent/redact.js';
import {
  consentText, createAgentConsentStore, ensureCurrentConsent, describeRequest, createPrivateProvider, withConsentCheck, CONSENT_TEXT_VERSION,
} from '../src/agent/consent.js';
import { persistPolicy, createWebKeyVault, createKeySync } from '../src/agent/keyvault.js';

const require = createRequire(import.meta.url);
const hubMod = require('../electron/ipc/_hub.cjs');
const egressIpc = require('../electron/ipc/egress.cjs');
const agentIpc = require('../electron/ipc/agent.cjs');
const secretsIpc = require('../electron/ipc/secrets.cjs');

const SECRET = 'sk-ant-test-ZYXWVUTSRQ-0987654321-abcdef';
const TCKN = '10000000146';
const A_TEXT = (text) => sse([
  { event: 'message_start', data: { type: 'message_start', message: { id: 'm', usage: { input_tokens: 10, output_tokens: 1 } } } },
  { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
  { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } } },
  { event: 'message_stop', data: { type: 'message_stop' } },
]);
const REQ = {
  system: 'Sen bir elektrik CAD yardımcısısın.',
  messages: [
    { role: 'user', content: 'Antetteki çizen kim? Tel: 0532 123 45 67' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'find_entities', input: { layer: 'ANTET' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: JSON.stringify([{ uid: 'a', type: 'TEXT', text: 'ÇİZEN: Ahmet Yılmaz', insert: [12.5, 3.25] }, { uid: 'b', type: 'TEXT', text: `T.C. No: ${TCKN}`, insert: [12.5, 1] }]) }] },
  ],
  tools: [{ name: 'find_entities', description: 'Nesne bul', input_schema: { type: 'object', properties: { layer: { type: 'string' } } } }],
  maxTokens: 256,
};

/** Bulut sağlayıcı + kapı + gizleyen sarmalayıcı; ağ sahte (çağrı sayılır) */
function rig({ consentOk = true, previewOk = true, preconsent = false, kvkk = false, replyText = 'Çizen [AD_1].' } = {}) {
  const cfg = normalizeConfig({ kind: 'anthropic', model: 'secili-model' });
  const target = providerTarget(cfg);
  const scope = 'C:/Projeler/pano.vcad';
  const net = [];
  const consent = createConsentStore();
  const agentStore = createAgentConsentStore();
  const audit = createAuditLog();
  const seen = { asks: 0, previews: [] };
  if (preconsent) consent.grant(target.id, scope, Date.now(), target.origins);
  if (kvkk) agentStore.record(target.id, scope);
  const gate = createEgressGate({
    consent, audit, env: 'desktop',
    transport: async (req) => { net.push(req); return mockResponse({ chunks: [A_TEXT(replyText)], headers: { 'content-type': 'text/event-stream' } }); },
    ui: {
      askConsent: async (tg, info) => { seen.asks++; if (consentOk) agentStore.record(tg.id, info.scope); return consentOk; },
      preview: async (info) => { seen.previews.push({ info, d: describeRequest(info) }); return previewOk; },
    },
  });
  const keys = createMemoryKeyStore();
  keys.set(cfg.id, SECRET);
  const bind = createGateTransport({ egressSend: (r) => gate.send(r), keys });
  const getScope = () => scope;
  const send = withConsentCheck(bind(cfg, { target, getScope, label: cfg.label }), { gateConsent: consent, agentStore, targetId: target.id, getScope, cloud: true });
  const redactor = createRedactor();
  const provider = createPrivateProvider(createAnthropicProvider(cfg, { send }), { redactor, enabled: true });
  return { provider, net, consent, agentStore, audit, seen, redactor, target, scope };
}

// ---------------------------------------------------------------- rıza
test('rıza yokken bulut sağlayıcıya istek atılmaz (sahte ağda 0 çağrı)', async () => {
  const r = rig({ consentOk: false });
  await assert.rejects(r.provider.complete(structuredClone(REQ)), (e) => e.code === 'no_consent');
  assert.equal(r.net.length, 0, 'ağ hiç çağrılmadı');
  assert.equal(r.seen.asks, 1);
  assert.equal(r.seen.previews.length, 0, 'rıza yoksa önizleme de yok');
  assert.deepEqual(r.audit.list().map((e) => [e.result, e.reason]), [['denied', 'consent']]);
  // önizlemede vazgeçilirse de 0 çağrı
  const r2 = rig({ consentOk: true, previewOk: false });
  await assert.rejects(r2.provider.complete(structuredClone(REQ)), (e) => e.code === 'cancelled' || /iptal/i.test(e.message));
  assert.equal(r2.net.length, 0);
});

test('KVKK metin sürümü: kapı rızası olsa da güncel metne açık rıza yoksa rıza yeniden sorulur', async () => {
  const r = rig({ preconsent: true, kvkk: false, consentOk: false });
  assert.equal(r.consent.has(r.target.id, r.scope), true);
  await assert.rejects(r.provider.complete(structuredClone(REQ)));
  assert.equal(r.seen.asks, 1, 'güncel metin gösterildi');
  assert.equal(r.net.length, 0);
  assert.equal(r.consent.has(r.target.id, r.scope), false, 'eski kapı rızası geri alındı');
  // güncel KVKK kaydı varsa yeniden sorulmaz
  const ok = rig({ preconsent: true, kvkk: true });
  await ok.provider.complete(structuredClone(REQ));
  assert.equal(ok.seen.asks, 0);
  assert.equal(ok.net.length, 1);
  // eski sürüm kaydı güncel sayılmaz
  const st = createAgentConsentStore({ get: () => ({ 'agent:x|p': { at: 1, version: '1999-01-01', transfer: true } }), set() {} });
  assert.equal(st.isCurrent('agent:x', 'p'), false);
  const gc = createConsentStore(); gc.grant('agent:x', 'p', 1, ['https://a.example']);
  assert.equal(ensureCurrentConsent({ gateConsent: gc, agentStore: st, targetId: 'agent:x', scope: 'p' }), true);
  assert.equal(gc.has('agent:x', 'p'), false);
  assert.equal(ensureCurrentConsent({ gateConsent: gc, agentStore: st, targetId: 'agent:x', scope: 'p', cloud: false }), false, 'yerel sağlayıcı: dokunulmaz');
});

test('denetim kaydındaki bayt sayısı istek gövdesine eşit; önizleme ağa giden baytların aynısı; gövde gizlenmiş', async () => {
  const r = rig({ consentOk: true });
  const res = await r.provider.complete(structuredClone(REQ));
  assert.equal(r.net.length, 1);
  const sent = r.net[0].body;
  assert.ok(sent instanceof Uint8Array);
  const entry = r.audit.list().find((e) => e.result === 'sent');
  assert.equal(entry.size, sent.byteLength, 'kayıt boyutu = gönderilen gövde baytları');
  const { info, d } = r.seen.previews[0];
  assert.equal(info.size, sent.byteLength);
  assert.equal(d.bytes, sent.byteLength);
  assert.equal(d.raw, new TextDecoder().decode(sent), 'önizleme gövdenin TAMAMI ve aynısı');
  assert.deepEqual([...info.bytes], [...sent]);
  // gizleme: orijinaller gövdede yok, yer tutucular var; geometri sayıları korunur
  for (const x of ['Ahmet Yılmaz', '0532 123 45 67', TCKN]) assert.ok(!d.raw.includes(x), `gövdede kaldı: ${x}`);
  assert.ok(d.placeholders['[AD_1]'] >= 1 && d.placeholders['[TEL_1]'] >= 1 && d.placeholders['[TCKN_1]'] >= 1);
  assert.deepEqual(d.risks, [], 'gizlemeden kaçan desen yok');
  assert.ok(d.raw.includes('[12.5,3.25]'));
  // anahtar gövdede değil (başlıkta)
  assert.ok(!d.raw.includes(SECRET));
  assert.equal(r.net[0].headers['x-api-key'], SECRET);
  // önizleme modeli: iletiler ayrıştırıldı
  assert.equal(d.model, 'secili-model');
  assert.deepEqual(d.items.map((x) => x.kind), ['system', 'text', 'tool_use', 'tool_result']);
  assert.deepEqual(d.tools, ['find_entities']);
  // yanıt yerel olarak geri açılır
  assert.equal(res.content[0].text, 'Çizen Ahmet Yılmaz.');
  assert.equal(entry.sha256, info.sha256);
});

test('describeRequest: OpenAI ve Ollama gövdeleri, tanınmayan gövde, gizlenmemiş desen uyarısı', () => {
  const oa = { model: 'x', stream: true, messages: [{ role: 'system', content: 'S' }, { role: 'user', content: [{ type: 'text', text: 'Merhaba' }] }, { role: 'assistant', content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'find_entities', arguments: '{"layer":"A"}' } }] }, { role: 'tool', tool_call_id: 'c', content: '[]' }], tools: [{ type: 'function', function: { name: 'find_entities' } }] };
  const d = describeRequest({ bytes: new TextEncoder().encode(JSON.stringify(oa)) });
  assert.deepEqual(d.items.map((x) => [x.role, x.kind]), [['system', 'system'], ['user', 'text'], ['assistant', 'tool_use'], ['tool', 'tool_result']]);
  assert.deepEqual(d.tools, ['find_entities']);
  assert.equal(d.stream, true);
  const ol = { model: 'y', messages: [{ role: 'assistant', content: '', tool_calls: [{ function: { name: 'f', arguments: { a: 1 } } }] }, { role: 'tool', tool_name: 'f', content: 'ok' }], tools: [{ type: 'function', function: { name: 'f' } }] };
  const d2 = describeRequest({ bytes: JSON.stringify(ol) });
  assert.deepEqual(d2.items.map((x) => x.kind), ['tool_use', 'tool_result']);
  assert.match(d2.items[0].text, /"a": 1/);
  const d3 = describeRequest({ bytes: `düz metin ${TCKN} a@b.co`, size: 99 });
  assert.equal(d3.json, false); assert.equal(d3.bytes, 99);
  assert.deepEqual(d3.risks.map((x) => x.kind).sort(), ['email', 'tckn']);
  const long = 'x'.repeat(20000);
  assert.equal(describeRequest({ bytes: JSON.stringify({ messages: [{ role: 'user', content: long }] }) }).items[0].text.length, 20000, 'kırpma yok');
});

test('rıza metni: md. 9 yurt dışı aktarım, sürüm, gizleme durumu, kapsam; KVKK kaydı listeleme ve geri alma', () => {
  const tx = consentText({ label: 'Claude', origins: ['https://api.anthropic.com'] }, { redaction: true, scope: 'p.vcad' });
  const all = [tx.title, tx.intro, ...tx.sections.flatMap((s) => [s.h, s.p]), tx.confirm].join('\n');
  assert.match(all, /md\. 9/); assert.match(all, /api\.anthropic\.com/); assert.match(all, /p\.vcad/); assert.match(all, /telemetri/i);
  assert.equal(tx.version, CONSENT_TEXT_VERSION);
  assert.match(consentText({}, { redaction: false }).sections.map((s) => s.p).join(' '), /KAPALI/);
  let mem = null;
  const st = createAgentConsentStore({ get: () => mem, set: (v) => { mem = structuredClone(v); } }, { now: () => 42 });
  st.record('agent:a', 'p1'); st.record('agent:a', 'p2'); st.record('agent:b', '');
  assert.equal(st.isCurrent('agent:a', 'p1'), true);
  assert.deepEqual(st.list().map((x) => [x.id, x.scope, x.at, x.current]), [['agent:a', 'p1', 42, true], ['agent:a', 'p2', 42, true], ['agent:b', '', 42, true]]);
  st.revoke('agent:a', 'p1');
  assert.equal(st.isCurrent('agent:a', 'p1'), false); assert.equal(st.isCurrent('agent:a', 'p2'), true);
  st.revoke('agent:a');
  assert.deepEqual(st.list().map((x) => x.id), ['agent:b']);
});

test('gizleyen sağlayıcı: akış parçalarında bölünmüş yer tutucu geri açılır, araç girdisi geri açılır, kapalıyken dokunmaz', async () => {
  const redactor = createRedactor();
  redactor.redactText('ÇİZEN: Ahmet Yılmaz');
  let seenReq = null;
  const inner = {
    kind: 'mock',
    async complete(req, { onEvent } = {}) {
      seenReq = req;
      for (const p of ['Çizen [A', 'D_1', '] olarak görünüyor.']) onEvent?.({ type: 'text_delta', text: p });
      return { stop: 'tool_use', content: [{ type: 'text', text: 'Çizen [AD_1] olarak görünüyor.' }, { type: 'tool_use', id: 'x', name: 'find_entities', input: { text: '[AD_1]' } }] };
    },
  };
  const p = createPrivateProvider(inner, { redactor });
  const deltas = [];
  const r = await p.complete({ system: '', messages: [{ role: 'user', content: 'ÇİZEN: Ahmet Yılmaz kim?' }] }, { onEvent: (e) => deltas.push(e.text) });
  assert.equal(seenReq.messages[0].content, 'ÇİZEN: [AD_1] kim?');
  assert.equal(deltas.join(''), 'Çizen Ahmet Yılmaz olarak görünüyor.');
  assert.equal(r.content[0].text, 'Çizen Ahmet Yılmaz olarak görünüyor.');
  assert.deepEqual(r.content[1].input, { text: 'Ahmet Yılmaz' });
  assert.equal(p.kind, 'mock', 'sağlayıcı alanları devralınır');
  const off = createPrivateProvider(inner, { redactor, enabled: () => false });
  await off.complete({ messages: [{ role: 'user', content: 'ÇİZEN: Ahmet Yılmaz' }] });
  assert.equal(seenReq.messages[0].content, 'ÇİZEN: Ahmet Yılmaz');
  assert.throws(() => createPrivateProvider(null, { redactor }));
});

test('masaüstü taşıma: rıza yokken ana sürece (tele) hiç istek gitmez', async () => {
  const cfg = normalizeConfig({ kind: 'anthropic', model: 'm' });
  const target = providerTarget(cfg);
  const wires = [];
  const bind = createDesktopTransport({
    keys: { has: async () => true },
    makeGate: (tr) => createEgressGate({ consent: createConsentStore(), audit: createAuditLog(), transport: tr, env: 'desktop', ui: { askConsent: async () => false, preview: async () => true } }),
    wire: async (req) => { wires.push(req); return mockResponse({ chunks: [A_TEXT('x')] }); },
  });
  const p = createPrivateProvider(createAnthropicProvider(cfg, { send: bind(cfg, { target, getScope: () => 's' }) }), { redactor: createRedactor() });
  await assert.rejects(p.complete(structuredClone(REQ)), (e) => e.code === 'no_consent');
  assert.equal(wires.length, 0);
});

// ---------------------------------------------------------------- saklama ilkesi ve web kasası
test('saklama ilkesi: Linux basic_text → oturumluk bellek ve uyarı; web varsayılan bellek', () => {
  assert.deepEqual(persistPolicy({ desktop: true, status: { persistent: true } }), { mode: 'vault', persistent: true, warn: '' });
  assert.deepEqual(persistPolicy({ desktop: true, status: { persistent: false, reason: 'BASIC_TEXT' } }), { mode: 'session', persistent: false, warn: 'basic_text' });
  assert.deepEqual(persistPolicy({ desktop: true, status: null }), { mode: 'session', persistent: false, warn: 'no_encryption' });
  assert.deepEqual(persistPolicy({ desktop: true, status: { persistent: false, reason: 'NO_VAULT' } }), { mode: 'session', persistent: false, warn: 'no_vault' }, 'kasa modülü yüklü değil ≠ şifreleme yok');
  assert.deepEqual(persistPolicy({}), { mode: 'memory', persistent: false, warn: '' });
  assert.equal(persistPolicy({ webOptIn: true }).mode, 'web-encrypted');
});

test('web kasası: varsayılan kapalı; açık rızayla AES-GCM şifreli; düz metin yok; kapatınca silinir', async () => {
  let mem = null;
  let ck = null;
  const storage = { get: () => mem, set: (v) => { mem = structuredClone(v); } };
  const keyStore = { load: async () => ck, save: async (k) => { ck = k; }, clear: async () => { ck = null; } };
  const v = createWebKeyVault({ storage, keyStore });
  assert.equal(v.enabled(), false);
  await assert.rejects(v.put('anthropic', SECRET, { origin: 'https://api.anthropic.com', auth: 'x-api-key' }), (e) => e.code === 'DISABLED');
  assert.equal(mem, null, 'rıza yokken hiçbir şey yazılmaz');
  await v.enable();
  assert.equal(ck.extractable, false, 'şifre anahtarı dışa aktarılamaz');
  await v.put('anthropic', SECRET, { origin: 'https://api.anthropic.com', auth: 'x-api-key' });
  const blob = JSON.stringify(mem);
  assert.ok(!blob.includes(SECRET) && !blob.includes(SECRET.slice(-10)), 'düz metin anahtar yok');
  assert.deepEqual(await v.take('anthropic'), { key: SECRET, origin: 'https://api.anthropic.com', auth: 'x-api-key' });
  assert.deepEqual(v.list().map((x) => x.id), ['anthropic']);
  // başka kimliğe taşınmış kayıt çözülmez (kimlik şifrenin ek verisinde)
  mem.entries.baska = mem.entries.anthropic;
  assert.equal(await v.take('baska'), null);
  await v.disable();
  assert.equal(v.enabled(), false); assert.deepEqual(v.list(), []); assert.equal(ck, null);
  assert.equal(await v.take('anthropic'), null);
});

// ---------------------------------------------------------------- masaüstü kasası (safeStorage asenkron)
/** Sahte safeStorage: XOR + önek (gerçek şifreleme değil; yalnız düz metnin diske gitmediğini sınamak için) */
function fakeSafeStorage({ available = true, backend = 'gnome_libsecret', reencrypt = false, tag = 'v10' } = {}) {
  const calls = [];
  const x = (b) => Buffer.from([...b].map((c) => c ^ 0x5a));
  return {
    calls,
    isAsyncEncryptionAvailable: async () => { calls.push('avail'); return available; },
    encryptStringAsync: async (s) => { calls.push('enc'); return Buffer.concat([Buffer.from(tag), x(Buffer.from(s, 'utf8'))]); },
    decryptStringAsync: async (b) => { calls.push('dec'); const buf = Buffer.from(b); if (buf.subarray(0, 3).toString() !== tag) throw new Error('bad'); return { result: x(buf.subarray(3)).toString('utf8'), shouldReEncrypt: reencrypt }; },
    getSelectedStorageBackend: () => backend,
    // senkron yöntemler çağrılırsa test başarısız olur
    encryptString: () => { throw new Error('sync API used'); },
    decryptString: () => { throw new Error('sync API used'); },
    isEncryptionAvailable: () => { throw new Error('sync API used'); },
  };
}
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vc-secrets-'));

test('kasa: anahtar şifreli yazılır (düz metin yok, 0600), çözülür, listede anahtar yok, silinir', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'agent-keys.json');
  const ss = fakeSafeStorage({ reencrypt: true });
  const v = secretsIpc.createVault({ safeStorage: ss, file, platform: 'win32' });
  assert.equal((await v.status()).persistent, true);
  const r = await v.store({ provider: 'anthropic', key: SECRET, origin: 'https://api.anthropic.com/', auth: 'x-api-key' });
  assert.deepEqual(r, { stored: true, provider: 'anthropic', origin: 'https://api.anthropic.com', auth: 'x-api-key' });
  const disk = fs.readFileSync(file, 'utf8');
  assert.ok(!disk.includes(SECRET) && !disk.includes(SECRET.slice(-10)), 'diskte düz metin anahtar yok');
  assert.ok(!JSON.stringify(v.list()).includes(SECRET));
  assert.deepEqual(v.list().map((x) => [x.provider, x.origin, x.auth]), [['anthropic', 'https://api.anthropic.com', 'x-api-key']]);
  // yeni örnek (yeniden başlatma): önbellek yok, diskten çözülür; shouldReEncrypt → yeniden yazılır
  const v2 = secretsIpc.createVault({ safeStorage: ss, file, platform: 'win32' });
  assert.deepEqual(await v2.resolve('anthropic'), { key: SECRET, origin: 'https://api.anthropic.com', auth: 'x-api-key' });
  assert.ok(ss.calls.filter((c) => c === 'enc').length >= 2, 'anahtar döndürülünce yeniden şifrelendi');
  // dıştaki köken elle değiştirilse de bağ şifrenin içindeki kökendir
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  j.entries.anthropic.origin = 'https://kotu.example';
  fs.writeFileSync(file, JSON.stringify(j));
  const v3 = secretsIpc.createVault({ safeStorage: ss, file, platform: 'win32' });
  assert.equal((await v3.resolve('anthropic')).origin, 'https://api.anthropic.com');
  // başka sağlayıcı adına kopyalanan kayıt çözülmez
  j.entries.baska = j.entries.anthropic;
  fs.writeFileSync(file, JSON.stringify(j));
  assert.equal(await secretsIpc.createVault({ safeStorage: ss, file, platform: 'win32' }).resolve('baska'), null);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(v3.remove('anthropic'), { removed: true });
  assert.equal(await v3.resolve('anthropic'), null);
  v3.removeAll();
  assert.equal(fs.existsSync(file), false, 'boş kasada dosya kalmaz');
  for (const c of ['avail', 'enc', 'dec']) assert.ok(ss.calls.includes(c));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("Linux'ta safeStorage basic_text: anahtar diske yazılmaz (NO_KEYRING), durum uyarı nedeni verir", async () => {
  for (const backend of ['basic_text', 'unknown']) {
    const dir = tmpDir();
    const file = path.join(dir, 'agent-keys.json');
    const ss = fakeSafeStorage({ backend });
    const v = secretsIpc.createVault({ safeStorage: ss, file, platform: 'linux' });
    const st = await v.status();
    assert.deepEqual([st.persistent, st.reason, st.backend], [false, 'BASIC_TEXT', backend]);
    await assert.rejects(v.store({ provider: 'anthropic', key: SECRET, origin: 'https://api.anthropic.com', auth: 'x-api-key' }), (e) => e.code === 'NO_KEYRING');
    assert.equal(fs.existsSync(file), false, 'dosya yazılmadı');
    assert.equal(ss.calls.includes('enc'), false, 'şifreleme bile denenmedi');
    assert.equal(persistPolicy({ desktop: true, status: st }).warn, 'basic_text', 'arayüz uyarı gösterir');
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // libsecret varken Linux'ta saklanır; şifreleme hiç yoksa saklanmaz
  const dir = tmpDir();
  const ok = secretsIpc.createVault({ safeStorage: fakeSafeStorage({ backend: 'kwallet6', tag: 'v11' }), file: path.join(dir, 'k.json'), platform: 'linux' });
  assert.equal((await ok.store({ provider: 'p', key: 'k-123456789', origin: 'https://a.example', auth: 'bearer' })).stored, true);
  const none = secretsIpc.createVault({ safeStorage: fakeSafeStorage({ available: false }), file: path.join(dir, 'n.json'), platform: 'win32' });
  assert.equal((await none.status()).reason, 'NO_ENCRYPTION');
  await assert.rejects(none.store({ provider: 'p', key: 'k', origin: 'https://a.example', auth: 'bearer' }), (e) => e.code === 'NO_KEYRING');
  assert.equal(fs.existsSync(path.join(dir, 'n.json')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('kasa: yalnız asenkron safeStorage API (Electron 46 senkron yöntemleri kaldırıyor)', () => {
  const src = fs.readFileSync(new URL('../electron/ipc/secrets.cjs', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
  assert.doesNotMatch(src, /\.(encryptString|decryptString|isEncryptionAvailable)\s*\(/);
  assert.match(src, /encryptStringAsync\(/); assert.match(src, /decryptStringAsync\(/); assert.match(src, /isAsyncEncryptionAvailable\(/);
});

test('IPC: kasa + ajan — anahtar yanıtlarda / olaylarda hiç görünmez, istekte kasadan çözülüp yalnız bağlı kökene eklenir', async () => {
  egressIpc._reset(); agentIpc._reset(); secretsIpc._reset();
  const dir = tmpDir();
  const events = [];
  const calls = [];
  const net = { fetch: async (url, init) => { calls.push({ url, init }); return new Response(A_TEXT('tamam'), { status: 200, headers: { 'content-type': 'text/event-stream' } }); } };
  const hub = hubMod.createHub({ handle() {} }, { net, safeStorage: fakeSafeStorage(), userData: () => dir, platform: 'win32' }, { isTrustedSender: () => true, send: (_ch, d) => events.push(structuredClone(d)) });
  hub.use(egressIpc, 'egress.cjs'); hub.use(agentIpc, 'agent.cjs'); hub.use(secretsIpc, 'secrets.cjs');
  const call = async (ns, m, p) => { const r = await hub.call({}, ns, m, p); if (r.ok) return r.value; throw Object.assign(new Error(r.error), { code: r.code }); };
  const results = [];
  results.push(await call('secrets', 'status', null));
  results.push(await call('secrets', 'store', { provider: 'anthropic', key: SECRET, origin: 'https://api.anthropic.com', auth: 'x-api-key' }));
  results.push(await call('secrets', 'list', null));
  results.push(await call('agent', 'hasKey', { provider: 'anthropic' }));
  await call('egress', 'setAllow', { patterns: ['https://api.anthropic.com', 'https://raw.githubusercontent.com'] });
  results.push(await call('agent', 'request', { id: 'r1', provider: 'anthropic', url: 'https://api.anthropic.com/v1/messages', method: 'POST', headers: {}, body: '{}', auth: 'x-api-key', stream: true }));
  await assert.rejects(call('agent', 'request', { id: 'r2', provider: 'anthropic', url: 'https://raw.githubusercontent.com/x', method: 'POST', headers: {}, body: '{}', auth: 'bearer' }), (e) => e.code === 'NOT_ALLOWED');
  assert.equal(results[3].set, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers['x-api-key'], SECRET);
  const blob = JSON.stringify({ results, events });
  assert.ok(!blob.includes(SECRET) && !blob.includes(SECRET.slice(-12)), 'anahtar oluşturucuya hiç dönmez');
  // şema: bilinmeyen alan, joker köken, şifresiz internet kökeni reddedilir
  await assert.rejects(call('secrets', 'store', { provider: 'x', key: 'k', origin: 'https://*.a.example', auth: 'bearer' }), (e) => e.code === 'SCHEMA');
  await assert.rejects(call('secrets', 'store', { provider: 'x', key: 'k', origin: 'http://a.example', auth: 'bearer' }), (e) => e.code === 'SCHEMA');
  await assert.rejects(call('secrets', 'store', { provider: 'x', key: 'k', origin: 'https://a.example', auth: 'bearer', extra: 1 }), (e) => e.code === 'SCHEMA');
  await assert.rejects(call('secrets', 'get', { provider: 'anthropic' }), (e) => e.code === 'NO_METHOD', 'anahtarı döndüren yöntem yok');
  assert.deepEqual(await call('secrets', 'remove', { provider: 'anthropic' }), { removed: true });
  assert.deepEqual(await call('agent', 'hasKey', { provider: 'anthropic' }), { set: false });
  egressIpc._reset(); agentIpc._reset(); secretsIpc._reset();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('telemetri yok: birimin dosyalarında ağ çağrısı yok', () => {
  for (const f of ['../src/agent/redact.js', '../src/agent/consent.js', '../src/agent/keyvault.js', '../electron/ipc/secrets.cjs', '../src/ext/agent-settings.js']) {
    const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
    assert.doesNotMatch(src, /\bfetch\s*\(|XMLHttpRequest|new\s+WebSocket|sendBeacon|net\.request|https?\.request\(|EventSource/, `${f}: ağ çağrısı var`);
  }
});

// ---------------------------------------------------------------- kalıcı anahtar eşitleyici (createKeySync)
function fakeSync({ entries = {}, configs = {}, set = new Set(), listDelay = 0 } = {}) {
  const log = [];
  const stale = [];
  const tick = () => new Promise((r) => setTimeout(r, listDelay));
  const sync = createKeySync({
    list: async () => { const snap = Object.entries(entries).map(([provider, e]) => ({ provider, ...e })); if (listDelay) await tick(); return snap; },
    removePersisted: async (id) => { log.push('remove:' + id); delete entries[id]; },
    bindingOf: (id) => configs[id] || null,
    isSet: (id) => set.has(id),
    onStaleReplaced: (id) => stale.push(id),
  });
  return { sync, entries, configs, set, log, stale };
}

test('anahtar eşitleyici: kasa dışından değiştirilen anahtar eski kalıcı kaydı siler ve uyarır (yeniden başlatınca eskisi dönmez)', async () => {
  const B = { origin: 'https://api.anthropic.com', auth: 'x-api-key' };
  const f = fakeSync({ entries: { claude: { ...B } }, configs: { claude: B } });
  f.set.add('claude'); // AJANSAGLAYICI yeni anahtarı oturuma yazdı
  await f.sync.changed('claude');
  assert.deepEqual(f.log, ['remove:claude']);
  assert.deepEqual(f.stale, ['claude']);
  assert.deepEqual(Object.keys(f.entries), []);
  // kayıt yoksa bir şey silinmez, uyarı yok
  await f.sync.changed('claude');
  assert.deepEqual(f.log, ['remove:claude']);
  assert.deepEqual(f.stale, ['claude']);
});

test('anahtar eşitleyici: kaydetme sürerken tetiklenen değişiklik / uzlaştırma yeni kaydı silmez (yarış)', async () => {
  const OLD = { origin: 'https://eski.example', auth: 'bearer' };
  const NEW = { origin: 'https://api.openai.com', auth: 'bearer' };
  const f = fakeSync({ entries: { gpt: { ...OLD } }, configs: { gpt: NEW }, listDelay: 5 });
  // uzlaştırma kuyruktayken kaydetme başlar; kaydetme içinde setKey → changed('gpt') tetiklenir
  const r1 = f.sync.reconcile(); // eski bağlı kayıt: silinmeli
  const p = f.sync.persist('gpt', async () => {
    f.set.add('gpt');
    f.sync.changed('gpt');                    // setKey'in onChange olayı (persist sürerken)
    f.sync.reconcile('gpt');
    await new Promise((r) => setTimeout(r, 5));
    f.entries.gpt = { ...NEW };               // secrets.store
    return { stored: true };
  });
  await r1;
  assert.deepEqual(await p, { stored: true });
  await f.sync.idle();
  assert.deepEqual(f.entries, { gpt: NEW }, 'yeni kaydedilen anahtar yerinde');
  assert.deepEqual(f.stale, [], 'kendi kaydetmemiz uyarı üretmez');
  // persist bittikten sonra gelen uzlaştırma da (bağ uyuştuğu için) silmez
  await f.sync.reconcile();
  assert.deepEqual(f.entries, { gpt: NEW });
});

test('anahtar eşitleyici: eşzamanlı uzlaştırma istekleri düşürülmez; silinen sağlayıcı ve adres değişikliği kaçmaz', async () => {
  const A = { origin: 'https://a.example', auth: 'bearer' };
  const f = fakeSync({ entries: { a: { ...A }, b: { ...A } }, configs: { a: A, b: A }, listDelay: 3 });
  const p1 = f.sync.reconcile();               // ilk uzlaştırma sürerken…
  delete f.configs.a;                          // …sağlayıcı silindi
  const p2 = f.sync.changed(null);             // eskiden "reconciling" bayrağı bu isteği düşürürdü
  f.configs.b = { origin: 'https://yeni.example', auth: 'bearer' };
  const p3 = f.sync.reconcile('b');
  await Promise.all([p1, p2, p3]);
  assert.deepEqual(Object.keys(f.entries), []);
  assert.ok(f.log.includes('remove:a') && f.log.includes('remove:b'));
});

test('anahtar eşitleyici: bir iş hata verirse kuyruk durmaz', async () => {
  let n = 0;
  const sync = createKeySync({ list: async () => { n++; if (n === 1) throw new Error('IPC'); return []; }, removePersisted: async () => {}, bindingOf: () => null });
  await assert.rejects(sync.reconcile(), /IPC/);
  await sync.reconcile();
  assert.equal(n, 2);
});
