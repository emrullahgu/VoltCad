// Ajan sağlayıcıları (src/agent/providers/*, electron/ipc/agent.cjs): akış normalleştirme, bölünmüş araç girdisi, refusal /
// max_tokens, hata eşleme, model listesi, çıkış kapısı rızası (sahte ağda 0 çağrı), Electron IPC anahtar sözleşmesi.
// Ağ YOK: bütün yanıtlar kayıtlı SSE / JSON / NDJSON fikstürleridir. Canlı denemeler yalnız elle (docs/features/agent-providers.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createSSEParser, createNDJSONParser, mapHttpError, mapTransportError, joinUrl, retryAfterSec } from '../src/agent/providers/common.js';
import { createAnthropicProvider, toAnthropicMessages, mapStop } from '../src/agent/providers/anthropic.js';
import { createOpenAICompatProvider, toOpenAIMessages, mapFinish } from '../src/agent/providers/openai-compat.js';
import { createOllamaProvider, toOllamaMessages } from '../src/agent/providers/ollama.js';
import { createMockProvider, createMockSend, mockResponse, sse } from '../src/agent/providers/mock.js';
import {
  normalizeConfig, providerTarget, createProvider, createProviderManager, createMemoryKeyStore, createDesktopKeyStore,
  createGateTransport, createDesktopTransport, createDesktopWire, applyAuth, isCloudConfig, createProjectScope, keyBinding, CALL_HEADER,
} from '../src/agent/providers/index.js';
import { createEgressGate, createConsentStore } from '../src/privacy/egress.js';
import { createToolRegistry } from '../src/agent/registry.js';
import { runAgent } from '../src/agent/loop.js';

const require = createRequire(import.meta.url);
const hubMod = require('../electron/ipc/_hub.cjs');
const egressIpc = require('../electron/ipc/egress.cjs');
const agentIpc = require('../electron/ipc/agent.cjs');

const SECRET = 'sk-test-ABCDEFGHIJKLMNOP-1234567890';
const TOOLS = [{ name: 'find_entities', description: 'Nesne bul', input_schema: { type: 'object', properties: { layer: { type: 'string' } }, required: ['layer'], additionalProperties: false } }];

// ---------------------------------------------------------------- kayıtlı akışlar
/** Anthropic: metin + bölünmüş araç girdisi (input_json_delta üç parçada) */
const A_TOOL = sse([
  { event: 'message_start', data: { type: 'message_start', message: { id: 'msg_1', model: 'm-x', usage: { input_tokens: 120, cache_read_input_tokens: 30, output_tokens: 1 } } } },
  { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '' } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG123' } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
  { event: 'content_block_start', data: { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } } },
  { event: 'ping', data: { type: 'ping' } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Kablo katmanına ' } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'bakıyorum.' } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index: 1 } },
  { event: 'content_block_start', data: { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'find_entities', input: {} } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '' } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"lay' } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: 'er": "KAB' } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: 'LO"}' } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index: 2 } },
  { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 42 } } },
  { event: 'message_stop', data: { type: 'message_stop' } },
]);
const A_TEXT = (text, stop = 'end_turn', extra = {}) => sse([
  { event: 'message_start', data: { type: 'message_start', message: { id: 'msg_2', usage: { input_tokens: 10, output_tokens: 1 } } } },
  { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
  { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: stop, ...extra }, usage: { output_tokens: 5 } } },
  { event: 'message_stop', data: { type: 'message_stop' } },
]);
/** Kayıtlı metni rastgele (ama belirlenimci) parçalara böl: satır sınırları parça sınırına denk gelmez */
function split(s, sizes = [7, 1, 13, 2, 31, 5]) {
  const out = []; let i = 0, k = 0;
  while (i < s.length) { const n = sizes[k++ % sizes.length]; out.push(s.slice(i, i + n)); i += n; }
  return out;
}
const sseRes = (body, extra = {}) => mockResponse({ status: 200, headers: { 'content-type': 'text/event-stream' }, chunks: split(body), ...extra });

function anth(send, extra = {}) { return createAnthropicProvider({ id: 'anthropic', label: 'Anthropic', model: 'chosen-model', ...extra }, { send }); }

// ---------------------------------------------------------------- ortak ayrıştırıcılar
test('SSE ayrıştırıcı: parça sınırı, CRLF, yorum, çok satırlı data', () => {
  const evs = [];
  const p = createSSEParser((e) => evs.push(e));
  const raw = ': yorum\r\nevent: a\r\ndata: 1\r\ndata: 2\r\n\r\nevent: b\ndata: {"x":1}\n\ndata: son\r\r';
  for (let i = 0; i < raw.length; i++) p.push(raw[i]); // tek karakterlik parçalar (\r ile \n ayrı parçada)
  p.end();
  assert.deepEqual(evs.map((e) => [e.event, e.data]), [['a', '1\n2'], ['b', '{"x":1}'], ['message', 'son']]);
});

test('NDJSON ayrıştırıcı: bölünmüş satırlar ve bozuk satır', () => {
  const out = [], bad = [];
  const p = createNDJSONParser((o) => out.push(o), (s) => bad.push(s));
  p.push('{"a":1}\n{"b"'); p.push(':2}\nbozuk\n'); p.push('{"c":3}'); p.end();
  assert.deepEqual(out, [{ a: 1 }, { b: 2 }, { c: 3 }]);
  assert.deepEqual(bad, ['bozuk']);
});

test('hata eşleme: 401, 403, 404, 413, 429 (Retry-After), kota, 529, 500', () => {
  const H = (o) => ({ get: (k) => o[k] ?? null });
  const e401 = mapHttpError({ status: 401, text: '{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}', provider: 'Anthropic' });
  assert.equal(e401.code, 'auth'); assert.equal(e401.status, 401); assert.match(e401.message, /invalid x-api-key/);
  const e429 = mapHttpError({ status: 429, text: '{"error":{"type":"rate_limit_error","message":"slow down"}}', headers: H({ 'retry-after': '17' }) });
  assert.equal(e429.code, 'rate_limit'); assert.equal(e429.retryAfter, 17);
  assert.equal(mapHttpError({ status: 429, text: '{"error":{"message":"You exceeded your current quota","type":"insufficient_quota","code":"insufficient_quota"}}' }).code, 'quota');
  assert.equal(mapHttpError({ status: 403, text: '' }).code, 'permission');
  assert.equal(mapHttpError({ status: 404, text: '{"error":"model \\"x\\" not found"}' }).code, 'not_found');
  assert.equal(mapHttpError({ status: 413, text: '' }).code, 'too_large');
  assert.equal(mapHttpError({ status: 529, text: '{"error":{"type":"overloaded_error"}}' }).code, 'overloaded');
  assert.equal(mapHttpError({ status: 500, text: 'oops' }).code, 'server');
  assert.equal(retryAfterSec(H({ 'retry-after': new Date(Date.UTC(2030, 0, 1, 0, 0, 30)).toUTCString() }), Date.UTC(2030, 0, 1)), 30);
  // kapı hataları
  assert.equal(mapTransportError({ code: 'NO_CONSENT', message: 'x' }).code, 'no_consent');
  assert.equal(mapTransportError({ code: 'CANCELLED', message: 'x' }).code, 'cancelled');
  assert.equal(mapTransportError({ code: 'CSP', message: 'x' }).code, 'csp');
  assert.equal(joinUrl('https://a.b/v1/', '/models', { 'api-version': '2024-10-21', x: '' }), 'https://a.b/v1/models?api-version=2024-10-21');
});

// ---------------------------------------------------------------- Anthropic
test('Anthropic: SSE akışı normalize edilir, bölünmüş tool_use girdisi birleşir, kullanım toplanır', async () => {
  const send = createMockSend(() => sseRes(A_TOOL));
  const deltas = [];
  const r = await anth(send).complete({ system: 'S', messages: [{ role: 'user', content: 'kabloları bul' }], tools: TOOLS, maxTokens: 1000 }, { onEvent: (e) => { if (e.type === 'text_delta') deltas.push(e.text); } });
  assert.equal(r.stop, 'tool_use');
  assert.deepEqual(r.content, [{ type: 'text', text: 'Kablo katmanına bakıyorum.' }, { type: 'tool_use', id: 'toolu_1', name: 'find_entities', input: '{"layer": "KABLO"}' }]);
  assert.deepEqual(r.usage, { input_tokens: 150, output_tokens: 42 });
  assert.equal(deltas.join(''), 'Kablo katmanına bakıyorum.');
  const req = send.calls[0];
  assert.equal(req.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(req.auth.scheme, 'x-api-key');
  assert.equal(req.headers['anthropic-version'], '2023-06-01');
  assert.ok(!('x-api-key' in req.headers), 'sağlayıcı anahtarı görmez');
  const body = JSON.parse(req.body);
  assert.equal(body.model, 'chosen-model'); assert.equal(body.stream, true); assert.equal(body.system, 'S'); assert.equal(body.max_tokens, 1000);
  assert.equal(body.tool_choice, undefined, 'zorlanmış tool_choice gönderilmez (varsayılan auto)');
  assert.equal(body.tools[0].strict, undefined, 'strict varsayılan kapalı');
  assert.equal(anth(send, { strict: true }).buildBody({ tools: TOOLS }).tools[0].strict, true);
  assert.deepEqual(anth(send, { toolChoice: 'none' }).buildBody({ tools: TOOLS }).tool_choice, { type: 'none' });
});

test('Anthropic: düşünme blokları (imzalı) sonraki istekte değiştirilmeden geri gönderilir', async () => {
  let n = 0;
  const send = createMockSend(() => sseRes(n++ === 0 ? A_TOOL : A_TEXT('Bitti.')));
  const p = anth(send);
  const r1 = await p.complete({ messages: [{ role: 'user', content: 'kabloları bul' }], tools: TOOLS });
  // agent-core döngüsünün yazacağı nötr geçmiş (girdi nesneye çözülmüş)
  const hist = [{ role: 'user', content: 'kabloları bul' }, { role: 'assistant', content: [r1.content[0], { ...r1.content[1], input: { layer: 'KABLO' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '[]' }] }];
  await p.complete({ messages: hist, tools: TOOLS });
  const msgs = JSON.parse(send.calls[1].body).messages;
  assert.equal(msgs[1].role, 'assistant');
  assert.deepEqual(msgs[1].content[0], { type: 'thinking', thinking: '', signature: 'SIG123' });
  assert.deepEqual(msgs[1].content[2], { type: 'tool_use', id: 'toolu_1', name: 'find_entities', input: { layer: 'KABLO' } });
});

test('Anthropic: refusal (stop_details), max_tokens, model_context_window_exceeded, pause_turn', async () => {
  const r = await anth(createMockSend(() => sseRes(A_TEXT('Bu isteğe yardımcı olamam.', 'refusal', { stop_details: { type: 'refusal', category: 'cyber', explanation: 'x' } })))).complete({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(r.stop, 'refusal');
  assert.deepEqual(r.refusal, { category: 'cyber', explanation: 'x' });
  // yarım araç girdisiyle max_tokens: stop korunur (agent-core yarım tool_use'u geçmişe yazmaz)
  const cut = A_TOOL.replace('"stop_reason":"tool_use"', '"stop_reason":"max_tokens"');
  assert.equal((await anth(createMockSend(() => sseRes(cut))).complete({ messages: [{ role: 'user', content: 'x' }] })).stop, 'max_tokens');
  assert.equal(mapStop('model_context_window_exceeded'), 'max_tokens');
  assert.equal(mapStop('pause_turn'), 'pause_turn');
  assert.equal(mapStop('yeni_bir_neden', true), 'tool_use');
  assert.equal(mapStop('yeni_bir_neden', false), 'end_turn');
});

test('Anthropic: akış içi hata olayı, yarıda kesilen akış, HTTP 401 / 429, akışsız JSON yanıtı', async () => {
  const errStream = sse([{ event: 'message_start', data: { type: 'message_start', message: { usage: {} } } }, { event: 'error', data: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } }]);
  await assert.rejects(anth(createMockSend(() => sseRes(errStream))).complete({ messages: [{ role: 'user', content: 'x' }] }), (e) => e.code === 'overloaded');
  const half = A_TOOL.slice(0, A_TOOL.indexOf('event: message_delta'));
  await assert.rejects(anth(createMockSend(() => sseRes(half))).complete({ messages: [{ role: 'user', content: 'x' }] }), (e) => e.code === 'stream');
  await assert.rejects(anth(createMockSend(() => mockResponse({ status: 401, body: '{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}' }))).complete({ messages: [{ role: 'user', content: 'x' }] }), (e) => e.code === 'auth' && e.status === 401);
  await assert.rejects(anth(createMockSend(() => mockResponse({ status: 429, headers: { 'retry-after': '3' }, body: '{"type":"error","error":{"type":"rate_limit_error","message":"r"}}' }))).complete({ messages: [{ role: 'user', content: 'x' }] }), (e) => e.code === 'rate_limit' && e.retryAfter === 3);
  const json = { id: 'm', content: [{ type: 'text', text: 'Merhaba' }, { type: 'tool_use', id: 't1', name: 'find_entities', input: { layer: '0' } }], stop_reason: 'tool_use', usage: { input_tokens: 3, output_tokens: 4 } };
  const r = await anth(createMockSend(() => mockResponse({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }))).complete({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(r.stop, 'tool_use'); assert.equal(r.content[1].input, '{"layer":"0"}');
  await assert.rejects(createAnthropicProvider({ label: 'A' }, { send: createMockSend(() => ({})) }).complete({ messages: [] }), (e) => e.code === 'no_model');
});

test('Anthropic: ileti dönüştürme — art arda roller birleşir, tool_result başa alınır, boş metin atılır', () => {
  const m = toAnthropicMessages([
    { role: 'user', content: 'a' },
    { role: 'assistant', content: [{ type: 'text', text: '' }, { type: 'tool_use', id: 't', name: 'n', input: '{"k":1}' }] },
    { role: 'user', content: [{ type: 'text', text: 'not' }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'hata', is_error: true }] },
  ]);
  assert.equal(m.length, 3);
  assert.deepEqual(m[1].content, [{ type: 'tool_use', id: 't', name: 'n', input: { k: 1 } }]);
  assert.deepEqual(m[2].content, [{ type: 'tool_result', tool_use_id: 't', content: 'hata', is_error: true }, { type: 'text', text: 'not' }]);
});

test('Anthropic: model listesi Models API\'den sayfalı çekilir', async () => {
  const send = createMockSend((req) => {
    const u = new URL(req.url);
    return u.searchParams.get('after_id') === 'b'
      ? { body: JSON.stringify({ data: [{ id: 'c', display_name: 'C' }], has_more: false, last_id: 'c' }) }
      : { body: JSON.stringify({ data: [{ id: 'a', display_name: 'A', max_input_tokens: 1000 }, { id: 'b', type: 'model' }], has_more: true, last_id: 'b' }) };
  });
  const list = await anth(send).listModels();
  assert.deepEqual(list.map((m) => [m.id, m.label]), [['a', 'A'], ['b', 'b'], ['c', 'C']]);
  assert.equal(list[0].maxInputTokens, 1000);
  assert.equal(send.calls.length, 2);
  assert.match(send.calls[0].url, /^https:\/\/api\.anthropic\.com\/v1\/models\?limit=1000$/);
});

// ---------------------------------------------------------------- OpenAI uyumlu
const oaChunk = (delta, finish = null, extra = {}) => ({ data: { id: 'c', model: 'srv-model', choices: [{ index: 0, delta, finish_reason: finish }], ...extra } });
const O_TOOLS = sse([
  oaChunk({ role: 'assistant', content: '' }),
  oaChunk({ content: 'İki arama ' }),
  oaChunk({ content: 'yapıyorum.' }),
  oaChunk({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'find_entities', arguments: '' } }] }),
  oaChunk({ tool_calls: [{ index: 0, function: { arguments: '{"la' } }] }),
  oaChunk({ tool_calls: [{ index: 1, id: 'call_b', type: 'function', function: { name: 'find_entities', arguments: '{"layer":' } }] }),
  oaChunk({ tool_calls: [{ index: 0, function: { arguments: 'yer":"0"}' } }] }),
  oaChunk({ tool_calls: [{ index: 1, function: { arguments: '"KABLO"}' } }] }),
  oaChunk({}, 'tool_calls'),
  { data: { id: 'c', choices: [], usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 } } },
  { data: '[DONE]' },
]);
const oa = (send, extra = {}) => createOpenAICompatProvider({ id: 'openai', label: 'OpenAI', model: 'chosen', ...extra }, { send });

test('OpenAI uyumlu: bölünmüş ve paralel tool_calls argümanları index\'e göre birleşir', async () => {
  const send = createMockSend(() => sseRes(O_TOOLS));
  const r = await oa(send).complete({ system: 'S', messages: [{ role: 'user', content: 'bul' }], tools: TOOLS, maxTokens: 500 });
  assert.equal(r.stop, 'tool_use');
  assert.deepEqual(r.content, [
    { type: 'text', text: 'İki arama yapıyorum.' },
    { type: 'tool_use', id: 'call_a', name: 'find_entities', input: '{"layer":"0"}' },
    { type: 'tool_use', id: 'call_b', name: 'find_entities', input: '{"layer":"KABLO"}' },
  ]);
  assert.deepEqual(r.usage, { input_tokens: 50, output_tokens: 20 });
  const body = JSON.parse(send.calls[0].body);
  assert.equal(send.calls[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(body.max_completion_tokens, 500); assert.equal(body.max_tokens, undefined);
  assert.deepEqual(body.stream_options, { include_usage: true });
  assert.equal(body.tool_choice, 'auto');
  assert.deepEqual(body.messages[0], { role: 'system', content: 'S' });
  assert.equal(send.calls[0].auth.scheme, 'bearer');
});

test('OpenAI uyumlu: aynı index\'te yeni id yeni çağrıdır; yerel sunucuda max_tokens; Azure api-version ve api-key', async () => {
  const s = sse([
    oaChunk({ tool_calls: [{ index: 0, id: 'x1', function: { name: 'find_entities', arguments: '{"layer":"A"}' } }] }),
    oaChunk({ tool_calls: [{ index: 0, id: 'x2', function: { name: 'find_entities', arguments: '{"layer":"B"}' } }] }),
    oaChunk({}, 'stop'), { data: '[DONE]' },
  ]);
  const send = createMockSend(() => sseRes(s));
  const local = oa(send, { baseUrl: 'http://127.0.0.1:1234/v1', auth: 'none' });
  const r = await local.complete({ messages: [{ role: 'user', content: 'x' }], tools: TOOLS, maxTokens: 64 });
  assert.equal(r.stop, 'tool_use', 'finish_reason stop olsa da araç çağrısı varsa tool_use');
  assert.deepEqual(r.content.map((b) => b.id), ['x1', 'x2']);
  assert.equal(JSON.parse(send.calls[0].body).max_tokens, 64);
  const az = createMockSend(() => ({ body: JSON.stringify({ data: [{ id: 'dep-1', created: 1 }, { id: 'dep-2', created: 5 }] }) }));
  const list = await oa(az, { baseUrl: 'https://kaynak.openai.azure.com/openai/v1', auth: 'api-key', apiVersion: '2024-10-21' }).listModels();
  assert.deepEqual(list.map((m) => m.id), ['dep-2', 'dep-1']);
  assert.equal(az.calls[0].url, 'https://kaynak.openai.azure.com/openai/v1/models?api-version=2024-10-21');
  assert.equal(az.calls[0].auth.scheme, 'api-key');
});

test('OpenAI uyumlu: length → max_tokens, content_filter / refusal → refusal, akış içi hata, 401, kota', async () => {
  const run = (s) => oa(createMockSend(() => sseRes(s))).complete({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal((await run(sse([oaChunk({ content: 'yarım' }), oaChunk({}, 'length'), { data: '[DONE]' }]))).stop, 'max_tokens');
  const cf = await run(sse([oaChunk({}, 'content_filter'), { data: '[DONE]' }]));
  assert.equal(cf.stop, 'refusal'); assert.equal(cf.refusal.category, 'content_filter');
  const rf = await run(sse([oaChunk({ refusal: 'Yardımcı olamam.' }), oaChunk({}, 'stop'), { data: '[DONE]' }]));
  assert.equal(rf.stop, 'refusal'); assert.deepEqual(rf.content, [{ type: 'text', text: 'Yardımcı olamam.' }]);
  await assert.rejects(run(sse([{ data: { error: { message: 'Rate limit reached', type: 'requests', code: 'rate_limit_exceeded' } } }])), (e) => e.code === 'rate_limit');
  await assert.rejects(run(sse([oaChunk({ content: 'ya' })])), (e) => e.code === 'stream');
  await assert.rejects(oa(createMockSend(() => mockResponse({ status: 401, body: '{"error":{"message":"Incorrect API key provided","type":"invalid_request_error","code":"invalid_api_key"}}' }))).complete({ messages: [] }), (e) => e.code === 'auth');
  await assert.rejects(oa(createMockSend(() => mockResponse({ status: 429, body: '{"error":{"message":"quota","type":"insufficient_quota","code":"insufficient_quota"}}' }))).complete({ messages: [] }), (e) => e.code === 'quota');
  assert.equal(mapFinish('function_call', { hasToolCalls: true }), 'tool_use');
});

test('OpenAI uyumlu: ileti dönüştürme — tool iletileri asistanın hemen ardından, hata öneki', () => {
  const m = toOpenAIMessages('S', [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'n', input: { k: 1 } }] },
    { role: 'user', content: [{ type: 'text', text: 'ek not' }, { type: 'tool_result', tool_use_id: 't1', content: 'olmadı', is_error: true }] },
  ]);
  assert.deepEqual(m, [
    { role: 'system', content: 'S' }, { role: 'user', content: 'a' },
    { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'n', arguments: '{"k":1}' } }] },
    { role: 'tool', tool_call_id: 't1', content: 'ERROR: olmadı' }, { role: 'user', content: 'ek not' },
  ]);
});

// ---------------------------------------------------------------- Ollama
test('Ollama: NDJSON akışı, araç çağrısı, done_reason length, model listesi, tool_name eşlemesi', async () => {
  const lines = [
    { model: 'yerel', message: { role: 'assistant', content: 'Bakıyorum' }, done: false },
    { model: 'yerel', message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'find_entities', arguments: { layer: 'KABLO' } } }] }, done: false },
    { model: 'yerel', message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 30, eval_count: 9 },
  ].map((o) => JSON.stringify(o) + '\n').join('');
  const send = createMockSend(() => mockResponse({ headers: { 'content-type': 'application/x-ndjson' }, chunks: split(lines) }));
  const p = createOllamaProvider({ model: 'yerel' }, { send });
  const r = await p.complete({ system: 'S', messages: [{ role: 'user', content: 'x' }], tools: TOOLS, maxTokens: 99 });
  assert.equal(r.stop, 'tool_use');
  assert.match(r.content[1].id, /^ollama_[A-Za-z0-9_-]+$/);
  assert.deepEqual(r.content, [{ type: 'text', text: 'Bakıyorum' }, { type: 'tool_use', id: r.content[1].id, name: 'find_entities', input: '{"layer":"KABLO"}' }]);
  // yedek kimlik tek yanıtla sınırlı değil: ikinci tur aynı kimliği üretmez (sağlayıcı değişince geçmişte yinelenmesin)
  const r2 = await createOllamaProvider({ model: 'yerel' }, { send: createMockSend(() => mockResponse({ headers: { 'content-type': 'application/x-ndjson' }, chunks: split(lines) })) }).complete({ messages: [{ role: 'user', content: 'x' }], tools: TOOLS });
  assert.notEqual(r2.content[1].id, r.content[1].id);
  assert.deepEqual(r.usage, { input_tokens: 30, output_tokens: 9 });
  assert.equal(send.calls[0].url, 'http://127.0.0.1:11434/api/chat');
  assert.equal(send.calls[0].auth.scheme, 'none');
  assert.equal(JSON.parse(send.calls[0].body).options.num_predict, 99);
  const len = JSON.stringify({ message: { content: 'yarım' }, done: true, done_reason: 'length' }) + '\n';
  assert.equal((await createOllamaProvider({ model: 'y' }, { send: createMockSend(() => mockResponse({ body: len })) }).complete({ messages: [] })).stop, 'max_tokens');
  const tags = createMockSend(() => ({ body: JSON.stringify({ models: [{ name: 'a:latest', model: 'a:latest', details: { parameter_size: '8B' } }] }) }));
  assert.deepEqual((await createOllamaProvider({}, { send: tags }).listModels()).map((m) => [m.id, m.label]), [['a:latest', 'a:latest (8B)']]);
  const om = toOllamaMessages('', [{ role: 'assistant', content: [{ type: 'tool_use', id: 'q', name: 'find_entities', input: { layer: 'A' } }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q', content: '[]' }] }]);
  assert.deepEqual(om[1], { role: 'tool', content: '[]', tool_name: 'find_entities' });
  await assert.rejects(createOllamaProvider({ model: 'y' }, { send: createMockSend(() => mockResponse({ status: 404, body: '{"error":"model \\"y\\" not found, try pulling it first"}' })) }).complete({ messages: [] }), (e) => e.code === 'not_found');
});

test('iptal: akış sırasında signal kesilince cancelled', async () => {
  const send = createMockSend(() => mockResponse({ chunks: split(A_TOOL), delayMs: 5 }));
  const ac = new AbortController();
  const p = anth(send).complete({ messages: [{ role: 'user', content: 'x' }] }, { signal: ac.signal, onEvent: (e) => { if (e.type === 'text_delta') ac.abort(); } });
  await assert.rejects(p, (e) => e.code === 'cancelled');
});

// ---------------------------------------------------------------- model kimlikleri koda gömülmez
test('model kimlikleri sağlayıcı kaynaklarına gömülü değil', () => {
  const dir = new URL('../src/agent/providers/', import.meta.url);
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(new URL(f, dir), 'utf8');
    assert.doesNotMatch(src, /['"`](claude-(opus|sonnet|haiku|fable|mythos)[\w.-]*|gpt-[\w.-]+|o\d-[\w.-]+|llama\d[\w.:-]*|qwen[\w.:-]*|mistral[\w.:-]*)['"`]/i, `${f}: model kimliği literal olarak yazılmış`);
  }
  const ui = fs.readFileSync(new URL('../src/ext/agent-providers.js', import.meta.url), 'utf8');
  assert.doesNotMatch(ui, /claude-(opus|sonnet|haiku)|gpt-\d/i);
});

// ---------------------------------------------------------------- yapılandırma ve yönetici
test('yapılandırma: anahtar alanları düşer, düz http yalnız yerel / özel ağda, hedef tanımı', () => {
  const c = normalizeConfig({ kind: 'anthropic', key: SECRET, apiKey: SECRET, model: 'm' });
  assert.ok(!JSON.stringify(c).includes(SECRET));
  assert.throws(() => normalizeConfig({ kind: 'openai', baseUrl: 'http://ornek.com/v1' }), /http/);
  assert.throws(() => normalizeConfig({ kind: 'nope' }));
  const lan = normalizeConfig({ kind: 'openai', id: 'lan', baseUrl: 'http://192.168.1.20:8080/v1' });
  assert.equal(providerTarget(lan).lan, true); assert.equal(providerTarget(lan).consent, 'required');
  const ol = normalizeConfig({ kind: 'ollama' });
  assert.deepEqual([providerTarget(ol).consent, providerTarget(ol).origins[0], isCloudConfig(ol)], ['none', 'http://127.0.0.1:11434', false]);
  const an = providerTarget(c);
  assert.deepEqual([an.id, an.consent, an.scope, an.origins[0]], ['agent:anthropic', 'required', 'project', 'https://api.anthropic.com']);
  assert.equal(normalizeConfig({ kind: 'openai', baseUrl: 'http://localhost:1234/v1' }).auth, 'none');
  assert.equal(createProvider({ kind: 'mock' }, { replies: ['x'] }).kind, 'mock');
});

test('yönetici: hedef kaydı, anahtarsız kalıcılık, kaldırmada kayıt silinir', () => {
  const regs = [], offs = [];
  let stored = null;
  const keys = createMemoryKeyStore();
  const mgr = createProviderManager({ register: (spec) => { regs.push(spec); return () => offs.push(spec.id); }, bind: () => async () => mockResponse({}), keys, storage: { get: () => stored, set: (v) => { stored = structuredClone(v); } }, getScope: () => 'proje-1.dxf' });
  mgr.upsert({ kind: 'anthropic', model: 'secilen' });
  mgr.upsert({ kind: 'ollama' });
  keys.set('anthropic', SECRET);
  assert.deepEqual(regs.map((r) => r.id), ['agent:anthropic', 'agent:ollama']);
  assert.ok(!JSON.stringify(stored).includes(SECRET), 'anahtar yapılandırmayla saklanmaz');
  assert.equal(mgr.scope, 'proje-1.dxf');
  assert.equal(mgr.active, 'anthropic');
  assert.equal(mgr.provider().model, 'secilen');
  const again = createProviderManager({ bind: () => async () => mockResponse({}), storage: { get: () => stored, set() {} } });
  assert.deepEqual(again.list().map((c) => c.id), ['anthropic', 'ollama']);
  mgr.remove('anthropic');
  assert.deepEqual(offs, ['agent:anthropic']);
  assert.equal(keys.has('anthropic'), false, 'sağlayıcı silinince anahtarı da silinir');
});

// ---------------------------------------------------------------- çıkış kapısı: rıza yoksa 0 çağrı
function gateSetup({ allow = false, preview = true } = {}) {
  const net = [];
  const asked = [];
  const gate = createEgressGate({
    consent: createConsentStore(), env: 'desktop',
    transport: async (req) => { net.push(req); return sseRes(A_TEXT('tamam')); },
    ui: { askConsent: async (tg, info) => { asked.push({ tg, info }); return allow; }, preview: async () => preview },
  });
  return { gate, net, asked };
}

test('kapı: bulut sağlayıcıya rıza yokken ağ çağrısı 0, anahtar eksikken 0; rızayla 1 çağrı ve anahtar başlıkta', async () => {
  const keys = createMemoryKeyStore();
  for (const allow of [false, true]) {
    const { gate, net, asked } = gateSetup({ allow });
    const mgr = createProviderManager({ register: (s) => gate.register(s), bind: createGateTransport({ egressSend: (r) => gate.send(r), keys }), keys, getScope: () => 'P1' });
    mgr.upsert({ kind: 'anthropic', model: 'm' });
    // anahtar yok → kapıya bile gidilmez
    keys.clear('anthropic');
    await assert.rejects(mgr.provider().complete({ messages: [{ role: 'user', content: 'x' }] }), (e) => e.code === 'no_key');
    assert.equal(asked.length, 0); assert.equal(net.length, 0);
    keys.set('anthropic', SECRET);
    if (!allow) {
      await assert.rejects(mgr.provider().complete({ messages: [{ role: 'user', content: 'x' }] }), (e) => e.code === 'no_consent');
      assert.equal(net.length, 0, 'rıza yokken sahte ağda 0 çağrı');
      assert.equal(asked[0].info.scope, 'P1', 'rıza proje kapsamıyla sorulur');
    } else {
      const r = await mgr.provider().complete({ messages: [{ role: 'user', content: 'x' }] });
      assert.equal(r.content[0].text, 'tamam');
      assert.equal(net.length, 1);
      assert.equal(net[0].headers['x-api-key'], SECRET);
      assert.equal(gate.hasConsent('agent:anthropic', 'P1'), true);
      assert.equal(gate.hasConsent('agent:anthropic', 'P2'), false, 'rıza başka projeye taşmaz');
    }
  }
});

test('kapı: önizleme iptal edilirse ağ çağrısı yok (cancelled); yerel Ollama rızasız ve önizlemesiz', async () => {
  const { gate, net } = gateSetup({ allow: true, preview: false });
  const keys = createMemoryKeyStore();
  keys.set('anthropic', SECRET);
  const mgr = createProviderManager({ register: (s) => gate.register(s), bind: createGateTransport({ egressSend: (r) => gate.send(r), keys }), keys });
  mgr.upsert({ kind: 'anthropic', model: 'm' });
  await assert.rejects(mgr.provider().complete({ messages: [{ role: 'user', content: 'x' }] }), (e) => e.code === 'cancelled');
  assert.equal(net.length, 0);
  // Ollama: ui hiç çağrılmaz
  const g2 = createEgressGate({ consent: createConsentStore(), env: 'desktop', transport: async (req) => { net.push(req); return mockResponse({ body: JSON.stringify({ message: { content: 'ok' }, done: true }) + '\n' }); }, ui: { askConsent: async () => { throw new Error('sorulmamalı'); }, preview: async () => { throw new Error('gösterilmemeli'); } } });
  const m2 = createProviderManager({ register: (s) => g2.register(s), bind: createGateTransport({ egressSend: (r) => g2.send(r), keys }) });
  m2.upsert({ kind: 'ollama', model: 'yerel' });
  assert.equal((await m2.provider().complete({ messages: [{ role: 'user', content: 'x' }] })).content[0].text, 'ok');
  assert.equal(net.length, 1);
});

test('web: kapı CSP dışı kökeni (özel OpenAI uyumlu adres) ağsız reddeder', async () => {
  const net = [];
  const gate = createEgressGate({ consent: createConsentStore(), env: 'web', transport: async (r) => { net.push(r); return mockResponse({}); }, ui: { askConsent: async () => true, preview: async () => true } });
  const keys = createMemoryKeyStore(); keys.set('ozel', SECRET);
  const mgr = createProviderManager({ register: (s) => gate.register(s), bind: createGateTransport({ egressSend: (r) => gate.send(r), keys }), keys });
  mgr.upsert({ kind: 'openai', id: 'ozel', baseUrl: 'https://llm.ornek-kurum.com/v1', model: 'm' });
  await assert.rejects(mgr.provider('ozel').complete({ messages: [{ role: 'user', content: 'x' }] }), (e) => e.code === 'csp');
  assert.equal(net.length, 0);
});

test('applyAuth: var olan kimlik başlıkları silinir, şemaya göre yazılır', () => {
  assert.deepEqual(applyAuth({ Authorization: 'x', 'X-Api-Key': 'y', a: '1' }, 'bearer', 'K'), { a: '1', authorization: 'Bearer K' });
  assert.deepEqual(applyAuth({}, 'api-key', 'K'), { 'api-key': 'K' });
  assert.deepEqual(applyAuth({ authorization: 'x' }, 'none', 'K'), {});
});

// ---------------------------------------------------------------- Electron IPC sözleşmesi
function fakeNet(handler) {
  const calls = [];
  return { calls, fetch: async (url, init) => { calls.push({ url, init }); return handler(url, init); } };
}
function streamResponse(text, status = 200, headers = { 'content-type': 'text/event-stream' }) {
  const parts = split(text, [40, 3, 77]);
  const enc = new TextEncoder();
  return new Response(new ReadableStream({ pull(c) { if (parts.length) c.enqueue(enc.encode(parts.shift())); else c.close(); } }), { status, headers });
}
function mkHub(net) {
  egressIpc._reset(); agentIpc._reset();
  const events = [];
  const handlers = new Map();
  const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  const hub = hubMod.createHub(ipcMain, { net }, { isTrustedSender: () => true, send: (ch, data) => events.push(structuredClone(data)) });
  hub.use(egressIpc, 'egress.cjs');
  hub.use(agentIpc, 'agent.cjs');
  // oluşturucu köprüsü benzeri: call reddi düz nesne {name, code, message}; on(ns, olay, cb)
  const subs = new Set();
  const origPush = events.push.bind(events);
  events.push = (d) => { origPush(d); for (const s of subs) s(d); return events.length; };
  const call = async (ns, method, payload) => { const r = await hub.call({}, ns, method, payload); if (r.ok) return r.value; throw { name: 'IpcError', code: r.code, message: r.error }; };
  const on = (ns, ev, cb) => { const fn = (m) => { if (m.ns === ns && m.event === ev) cb(m.data); }; subs.add(fn); return () => subs.delete(fn); };
  return { hub, events, call, on };
}

test('IPC: anahtar ana süreçte kalır — olaylarda ve yanıtlarda hiç görünmez, istekte başlıkta yer alır', async () => {
  const echo = sse([{ event: 'error', data: { type: 'error', error: { type: 'authentication_error', message: `bad key ${SECRET}` } } }]);
  const net = fakeNet((url) => (url.endsWith('/bad') ? streamResponse(echo, 401) : streamResponse(A_TOOL)));
  const { events, call } = mkHub(net);
  const results = [];
  results.push(await call('agent', 'setKey', { provider: 'anthropic', key: SECRET, origin: 'https://api.anthropic.com', auth: 'x-api-key' }));
  results.push(await call('agent', 'hasKey', { provider: 'anthropic' }));
  await call('egress', 'setAllow', { patterns: ['https://api.anthropic.com'] });
  // oluşturucu kimlik başlığı yollasa da ezilir; 'auth' alanı şemayı seçemez (saklanan şema x-api-key kullanılır)
  results.push(await call('agent', 'request', { id: 'r1', provider: 'anthropic', url: 'https://api.anthropic.com/v1/messages', method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer sahte' }, body: '{}', auth: 'bearer', stream: true }));
  results.push(await call('agent', 'request', { id: 'r2', provider: 'anthropic', url: 'https://api.anthropic.com/bad', method: 'POST', headers: {}, body: '{}', auth: 'x-api-key', stream: true }));
  results.push(await call('agent', 'status', null));
  assert.equal(net.calls.length, 2);
  assert.equal(net.calls[0].init.headers['x-api-key'], SECRET);
  assert.equal(net.calls[0].init.headers.authorization, undefined);
  assert.equal(net.calls[0].init.redirect, 'error', 'yönlendirme yok: anahtar başka kökene taşınmaz');
  assert.equal(net.calls[0].init.credentials, 'omit');
  const blob = JSON.stringify({ events, results });
  assert.ok(!blob.includes(SECRET), 'anahtar oluşturucuya giden hiçbir olayda / yanıtta yok');
  assert.ok(!blob.includes(SECRET.slice(-12)), 'anahtarın parçası da yok');
  const r2 = events.filter((e) => e.event === 'chunk' && e.data.id === 'r2').map((e) => e.data.text).join('');
  assert.ok(r2.includes('bad key [gizli]'), 'yankılanan anahtar (parça sınırına bölünmüş olsa da) gizlenir');
  assert.ok(!events.filter((e) => e.event === 'chunk').map((e) => e.data.text).join('').includes(SECRET));
  assert.equal(results[2].status, 200); assert.ok(results[2].chunks > 1);
  assert.equal(events.filter((e) => e.event === 'chunk' && e.data.id === 'r1').map((e) => e.data.text).join(''), A_TOOL);
});

test('IPC: izin listesinde olmayan köken ve şema dışı yük reddedilir, ağ çağrılmaz', async () => {
  const net = fakeNet(() => streamResponse(''));
  const { call } = mkHub(net);
  await call('agent', 'setKey', { provider: 'anthropic', key: SECRET, origin: 'https://api.anthropic.com', auth: 'x-api-key' });
  await assert.rejects(call('agent', 'request', { id: 'r1', provider: 'anthropic', url: 'https://api.anthropic.com/v1/messages', method: 'POST', body: '{}', auth: 'x-api-key' }), (e) => e.code === 'NOT_ALLOWED');
  await call('egress', 'setAllow', { patterns: ['https://api.anthropic.com'] });
  await assert.rejects(call('agent', 'request', { id: 'r2', provider: 'yok', url: 'https://api.anthropic.com/v1/messages', method: 'POST', body: '{}', auth: 'x-api-key' }), (e) => e.code === 'NO_KEY');
  await assert.rejects(call('agent', 'request', { id: 'r3', provider: 'anthropic', url: 'https://api.anthropic.com/v1/messages', method: 'DELETE' }), (e) => e.code === 'SCHEMA');
  await assert.rejects(call('agent', 'setKey', { provider: '../x', key: 'k', origin: 'https://a.example', auth: 'bearer' }), (e) => e.code === 'SCHEMA');
  // bağsız, joker ya da şifresiz internet kökenli anahtar kabul edilmez
  await assert.rejects(call('agent', 'setKey', { provider: 'x', key: 'k' }), (e) => e.code === 'SCHEMA');
  await assert.rejects(call('agent', 'setKey', { provider: 'x', key: 'k', origin: 'https://*.example.com', auth: 'bearer' }), (e) => e.code === 'SCHEMA');
  await assert.rejects(call('agent', 'setKey', { provider: 'x', key: 'k', origin: 'http://api.example.com', auth: 'bearer' }), (e) => e.code === 'SCHEMA');
  await assert.rejects(call('agent', 'setKey', { provider: 'x', key: 'k', origin: 'https://api.example.com', auth: 'none' }), (e) => e.code === 'SCHEMA');
  assert.equal(net.calls.length, 0);
});

test('IPC: anahtar yalnız bağlı olduğu kökene gider — izin listesindeki başka kökene istek reddedilir, ağ çağrılmaz', async () => {
  const net = fakeNet(() => streamResponse(A_TEXT('tamam')));
  const { call, events } = mkHub(net);
  await call('agent', 'setKey', { provider: 'anthropic', key: SECRET, origin: 'https://api.anthropic.com', auth: 'x-api-key' });
  await call('egress', 'setAllow', { patterns: ['https://raw.githubusercontent.com', 'https://api.anthropic.com', 'http://127.0.0.1:11434'] });
  for (const [i, url, auth] of [[1, 'https://raw.githubusercontent.com/evil/x', 'bearer'], [2, 'http://127.0.0.1:11434/api/chat', 'none'], [3, 'https://api.anthropic.com:8443/v1/messages', 'x-api-key']]) {
    await assert.rejects(call('agent', 'request', { id: `w${i}`, provider: 'anthropic', url, method: 'POST', headers: {}, body: '{}', auth, stream: true }), (e) => e.code === 'NOT_ALLOWED');
  }
  assert.equal(net.calls.length, 0, 'yanlış kökene net.fetch hiç çağrılmaz');
  // bağlı kökene gider; bağsız sağlayıcı anahtarsız gider (yerel sunucu)
  await call('agent', 'request', { id: 'ok1', provider: 'anthropic', url: 'https://api.anthropic.com/v1/messages', method: 'POST', headers: {}, body: '{}', auth: 'x-api-key', stream: false });
  await call('agent', 'request', { id: 'ok2', provider: 'ollama', url: 'http://127.0.0.1:11434/api/chat', method: 'POST', headers: {}, body: '{}', auth: 'none', stream: false });
  assert.equal(net.calls.length, 2);
  assert.equal(net.calls[0].init.headers['x-api-key'], SECRET);
  for (const k of ['x-api-key', 'authorization', 'api-key']) assert.equal(net.calls[1].init.headers[k], undefined, 'başka sağlayıcıya anahtar eklenmez');
  assert.ok(!JSON.stringify(events).includes(SECRET));
  // 4C kasası: çözücü bağ döndürmeli; düz dize kabul edilmez
  agentIpc.setKeyResolver(async (p) => (p === 'kasa' ? SECRET : p === 'kasa2' ? { key: SECRET, origin: 'https://api.anthropic.com', auth: 'bearer' } : null));
  assert.deepEqual(await call('agent', 'hasKey', { provider: 'kasa' }), { set: false });
  assert.deepEqual(await call('agent', 'hasKey', { provider: 'kasa2' }), { set: true });
  await assert.rejects(call('agent', 'request', { id: 'k1', provider: 'kasa2', url: 'https://raw.githubusercontent.com/x', method: 'GET', auth: 'bearer' }), (e) => e.code === 'NOT_ALLOWED');
  await call('agent', 'request', { id: 'k2', provider: 'kasa2', url: 'https://api.anthropic.com/v1/models', method: 'GET', auth: 'none', stream: false });
  assert.equal(net.calls.length, 3);
  assert.equal(net.calls[2].init.headers.authorization, `Bearer ${SECRET}`);
});

test('masaüstü uçtan uca: tek kapı (rıza + önizleme) → ana süreç teli → akışlı yanıt; oluşturucu anahtar tutmaz', async () => {
  let n = 0;
  const net = fakeNet(() => streamResponse(n++ === 0 ? A_TOOL : A_TEXT('Bitti.')));
  const { call, on } = mkHub(net);
  const consent = createConsentStore();
  const audit = [];
  const asked = [];
  const keys = createDesktopKeyStore({ call });
  await assert.rejects(keys.set('anthropic', SECRET), (e) => e.code === 'no_key', 'bağsız anahtar ana sürece gönderilmez');
  const mainGate = createEgressGate({ consent, transport: async () => { throw new Error('kullanılmaz'); } });
  let gates = 0;
  const bind = createDesktopTransport({
    keys,
    makeGate: (tr) => (gates++, createEgressGate({ consent, audit: { append: (e) => audit.push(e) }, env: 'desktop', transport: tr, ui: { askConsent: async (tg, info) => { asked.push(info.scope); return true; }, preview: async (info) => { assert.ok(!new TextDecoder().decode(info.bytes).includes(SECRET)); return true; } } })),
    wire: createDesktopWire({ call, on }),
    syncAllow: () => call('egress', 'setAllow', { patterns: mainGate.allowPatterns() }),
  });
  const mgr = createProviderManager({ register: (s) => mainGate.register(s), bind, keys, getScope: () => 'pano.dxf' });
  mgr.upsert({ kind: 'anthropic', model: 'secilen' });
  await mgr.setKey('anthropic', SECRET);
  assert.equal(keys.get('anthropic'), null, 'oluşturucu anahtarı okuyamaz');
  // agent-core döngüsüyle iki tur: araç çağrısı → sonuç → metin
  const tools = createToolRegistry();
  tools.register({ name: 'find_entities', description: 'bul', kind: 'read', input_schema: TOOLS[0].input_schema, run: async (inp) => ({ layer: inp.layer, uids: [] }) });
  const deltas = [];
  const res = await runAgent({ provider: mgr.provider(), tools, messages: [{ role: 'user', content: 'kabloları bul' }], onEvent: (e) => { if (e.type === 'text_delta') deltas.push(e.text); } });
  assert.equal(res.status, 'done');
  assert.equal(res.text, 'Bitti.');
  assert.equal(net.calls.length, 2);
  assert.deepEqual(asked, ['pano.dxf'], 'rıza bir kez, proje kapsamıyla sorulur');
  assert.equal(audit.filter((e) => e.result === 'sent').length, 2, 'her gönderim denetim kaydına düşer');
  assert.ok(deltas.join('').startsWith('Kablo katmanına'));
  const second = JSON.parse(net.calls[1].init.body);
  assert.equal(second.messages[2].content[0].type, 'tool_result');
  assert.equal(second.messages[1].content[0].type, 'thinking', 'düşünme bloğu geri gönderildi');
  assert.equal(gates, 1, 'kapı taşıma başına bir kez kurulur');
  assert.equal(bind.pendingCount(), 0, 'biten isteğin kaydı (gövdesiyle) tutulmaz');
  for (const c of net.calls) assert.equal(c.init.headers[CALL_HEADER], undefined, 'iç başlık ağa gitmez');
  await keys.clear('anthropic');
  assert.equal(await keys.has('anthropic'), false);
});

test('masaüstü: istekler rıza deposuna yeni dinleyici eklemez (kapı bir kez kurulur, istek kaydı bırakılır)', async () => {
  const net = fakeNet(() => new Response(JSON.stringify({ models: [{ name: 'a:latest', model: 'a:latest' }] }), { status: 200, headers: { 'content-type': 'application/json' } }));
  const { call, on } = mkHub(net);
  const base = createConsentStore();
  let subs = 0;
  const consent = { ...base, onChange(fn) { subs++; return base.onChange(fn); } };
  const mainGate = createEgressGate({ consent: base, transport: async () => { throw new Error('kullanılmaz'); } });
  const bind = createDesktopTransport({
    makeGate: (tr) => createEgressGate({ consent, env: 'desktop', transport: tr, ui: { askConsent: async () => true, preview: async () => true } }),
    wire: createDesktopWire({ call, on }),
    syncAllow: () => call('egress', 'setAllow', { patterns: mainGate.allowPatterns() }),
  });
  const mgr = createProviderManager({ register: (sp) => mainGate.register(sp), bind });
  mgr.upsert({ kind: 'ollama' });
  for (let i = 0; i < 5; i++) assert.equal((await mgr.listModels()).length, 1);
  // eşzamanlı istekler de doğru tele eşlenir
  const all = await Promise.all([mgr.listModels(), mgr.listModels(), mgr.listModels()]);
  assert.ok(all.every((l) => l[0].id === 'a:latest'));
  assert.equal(net.calls.length, 8);
  assert.equal(subs, 1, '8 istekte tek abonelik');
  assert.equal(bind.pendingCount(), 0);
  // iç başlık yoksa / bilinmiyorsa tel hiçbir şey göndermez
  assert.ok(!net.calls.some((c) => CALL_HEADER in c.init.headers));
});

test('yönetici: anahtar sağlayıcının kökenine bağlanır; adres ya da şema değişince anahtar silinir', async () => {
  const keys = createMemoryKeyStore();
  const seen = [];
  const store = { ...keys, set(id, k, b) { seen.push(b); return keys.set(id, k); } };
  const mgr = createProviderManager({ bind: () => async () => mockResponse({}), keys: store });
  mgr.upsert({ id: 'srv', kind: 'openai', baseUrl: 'https://llm.example.com/v1', auth: 'bearer' });
  await mgr.setKey('srv', SECRET);
  assert.deepEqual(seen[0], { origin: 'https://llm.example.com', auth: 'bearer' });
  assert.deepEqual(keyBinding(mgr.get('srv')), { origin: 'https://llm.example.com', auth: 'bearer' });
  mgr.upsert({ ...mgr.get('srv'), model: 'yeni' });
  assert.equal(keys.has('srv'), true, 'model değişikliği anahtarı silmez');
  mgr.upsert({ ...mgr.get('srv'), baseUrl: 'https://baska.example.net/v1' });
  assert.equal(keys.has('srv'), false, 'adres değişince eski anahtar yeni adrese taşınmaz');
  await mgr.setKey('srv', SECRET);
  mgr.upsert({ ...mgr.get('srv'), auth: 'api-key' });
  assert.equal(keys.has('srv'), false, 'şema değişince de silinir');
  await assert.rejects(mgr.setKey('yok', SECRET));
});

test('rıza kapsamı: kayıtlı çizimde tam yol, kaydedilmemiş her yeni çizim ayrı kapsam', () => {
  const app = { fileName: 'Yeni çizim.dxf', filePath: null };
  let fireLoad = null;
  const scope = createProjectScope({ getApp: () => app, onLoad: (cb) => { fireLoad = cb; return true; }, session: 'S1' });
  const a = scope();
  assert.equal(a, 'Yeni çizim.dxf#S1.0');
  assert.equal(scope(), a, 'aynı çizimde kapsam sabit');
  fireLoad(); // yeni çizim
  assert.notEqual(scope(), a, 'yeni çizim önceki yeni çizimin rızasını paylaşmaz');
  app.filePath = 'C:/projeler/A/pano.dxf'; app.fileName = 'pano.dxf';
  const pa = scope();
  app.filePath = 'C:/projeler/B/pano.dxf';
  assert.notEqual(scope(), pa, 'aynı adlı iki klasördeki projeler ayrı');
  assert.equal(scope(), 'C:/projeler/B/pano.dxf');
  const other = createProjectScope({ getApp: () => ({ fileName: 'Yeni çizim.dxf', filePath: null }) });
  assert.notEqual(other(), a, 'başka oturumun yeni çizimi ayrı kapsam');
  assert.equal(createProjectScope({ getApp: () => null })(), '');
  // onLoad henüz kurulamazsa (çizim yok) sonraki çağrıda yeniden denenir
  let tries = 0;
  const late = createProjectScope({ getApp: () => app, onLoad: () => (++tries < 2 ? false : true) });
  late(); late(); late();
  assert.equal(tries, 2);
});

test('OpenAI uyumlu: kimliksiz araç çağrısına oturum boyunca benzersiz yedek kimlik', async () => {
  const body = sse([
    oaChunk({ tool_calls: [{ index: 0, type: 'function', function: { name: 'find_entities', arguments: '{"layer":"A"}' } }] }),
    oaChunk({}, 'tool_calls'),
    { data: '[DONE]' },
  ]);
  const p = oa(createMockSend(() => sseRes(body)));
  const ids = [];
  for (let i = 0; i < 2; i++) { const r = await p.complete({ messages: [{ role: 'user', content: 'x' }], tools: TOOLS }); ids.push(r.content.find((b) => b.type === 'tool_use').id); }
  assert.notEqual(ids[0], ids[1]);
  for (const id of ids) assert.match(id, /^call_[A-Za-z0-9_-]+$/);
});

test('masaüstü teli: iptal ana süreçteki isteği keser', async () => {
  const enc = new TextEncoder();
  const net = fakeNet((url, init) => new Response(new ReadableStream({
    start(c) { c.enqueue(enc.encode(A_TOOL.slice(0, 400))); init.signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError'))); },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } }));
  const { call, on } = mkHub(net);
  await call('egress', 'setAllow', { patterns: ['http://127.0.0.1:11434'] });
  const wire = createDesktopWire({ call, on });
  const ac = new AbortController();
  const res = await wire({ url: 'http://127.0.0.1:11434/api/chat', method: 'POST', headers: {}, body: '{}' }, { signal: ac.signal, provider: 'ollama', auth: 'none' });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  const first = await reader.read();
  assert.ok(first.value.length > 0);
  ac.abort();
  await assert.rejects(reader.read(), (e) => e.code === 'cancelled');
});

// ---------------------------------------------------------------- sahte sağlayıcı
test('sahte sağlayıcı: betikli yanıtlar, akış olayları, yanıt bitince hata', async () => {
  const p = createMockProvider({ replies: [{ content: [{ type: 'text', text: 'abc' }] }, () => new Error('x')], streamChunk: 1 });
  const ev = [];
  const r = await p.complete({ messages: [] }, { onEvent: (e) => ev.push(e.text) });
  assert.equal(r.stop, 'end_turn'); assert.deepEqual(ev, ['a', 'b', 'c']);
  await assert.rejects(p.complete({ messages: [] }), /x/);
  await assert.rejects(p.complete({ messages: [] }), (e) => e.code === 'protocol');
  assert.equal(p.calls.length, 3);
});
