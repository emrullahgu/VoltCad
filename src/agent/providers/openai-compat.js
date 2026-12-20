// OpenAI uyumlu sağlayıcı — Chat Completions API, SDK'sız fetch yolu (saf mantık, DOM yok). Ayrıntı: docs/features/agent-providers.md
//
// Taban adres yapılandırılabilir: OpenAI (https://api.openai.com/v1), Azure OpenAI (ör. https://<kaynak>.openai.azure.com/openai/v1,
// eski dağıtım yolu için apiVersion sorgu parametresi), yerel sunucular (LM Studio, llama.cpp, vLLM … ör. http://127.0.0.1:1234/v1).
// Uç noktalar: POST {taban}/chat/completions (stream:true, SSE 'data:' satırları, '[DONE]' ile biter), GET {taban}/models.
// Kimlik: 'bearer' (Authorization: Bearer …) ya da 'api-key' (Azure 'api-key' başlığı) ya da 'none' (yerel sunucu).
// Anahtar taşıma katmanında eklenir (transport.js); bu modül anahtarı görmez.
//
// Akış: choices[0].delta.{content, refusal, tool_calls[{index, id?, type?, function:{name?, arguments?}}]}, finish_reason;
// son parçada (stream_options.include_usage) usage {prompt_tokens, completion_tokens}. Bölünmüş arguments index'e göre
// birleşir; aynı index'te yeni bir id gelirse yeni çağrı başlar (bazı yerel sunucular index'i hep 0 gönderir).
// finish_reason: stop → end_turn, length → max_tokens, tool_calls / function_call → tool_use, content_filter → refusal.
// delta.refusal (yapılandırılmış çıktıda model reddi) metni varsa ve içerik yoksa stop 'refusal' olur.
//
// Token sınırı alanı: api.openai.com için 'max_completion_tokens' (max_tokens akıl yürütme modellerinde reddedilir),
// diğer sunucularda 'max_tokens' (yerel sunucuların çoğu yalnız bunu tanır). cfg.maxTokensParam ile değiştirilebilir.
import { t } from '../../i18n.js';
import { ProviderError, request, readJson, readStream, createSSEParser, mapStreamError, joinUrl, isJsonResponse, blocksOf, toolResultText, inputJson, isPlainObject, fallbackToolId } from './common.js';

export const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

/** finish_reason → nötr stop */
export function mapFinish(reason, { hasToolCalls = false, refusal = false, hasText = false } = {}) {
  const r = String(reason ?? '');
  if (r === 'content_filter') return 'refusal';
  if (r === 'length') return 'max_tokens';
  if (r === 'tool_calls' || r === 'function_call' || hasToolCalls) return hasToolCalls ? 'tool_use' : 'end_turn';
  if (refusal && !hasText) return 'refusal';
  return 'end_turn';
}

/** Taban adres api.openai.com mu */
const isOpenAiHost = (base) => { try { return new URL(base).hostname.toLowerCase() === 'api.openai.com'; } catch { return false; } };

/**
 * Nötr geçmiş → Chat Completions messages. Kullanıcı iletisindeki tool_result blokları ayrı 'tool' iletileri olur ve
 * önce gelir (asistanın tool_calls iletisinin hemen ardından); metin blokları sonra tek 'user' iletisinde birleşir.
 * OpenAI'da is_error alanı yoktur: hatalı sonuç 'ERROR: ' önekiyle gönderilir.
 */
export function toOpenAIMessages(system, messages, { systemRole = 'system' } = {}) {
  const out = [];
  if (system) out.push({ role: systemRole === 'developer' ? 'developer' : 'system', content: String(system) });
  for (const m of Array.isArray(messages) ? messages : []) {
    const blocks = blocksOf(m?.content);
    if (m?.role === 'assistant') {
      const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
      const calls = blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: String(b.id), type: 'function', function: { name: String(b.name), arguments: inputJson(b) } }));
      if (!text && !calls.length) continue;
      const msg = { role: 'assistant', content: text || null };
      if (calls.length) msg.tool_calls = calls;
      out.push(msg);
      continue;
    }
    for (const b of blocks) if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: String(b.tool_use_id), content: (b.is_error ? 'ERROR: ' : '') + toolResultText(b) });
    const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
    if (text) {
      const last = out[out.length - 1];
      if (last && last.role === 'user' && typeof last.content === 'string') last.content += '\n\n' + text;
      else out.push({ role: 'user', content: text });
    }
  }
  return out;
}

/** Araç tanımları → Chat Completions tools */
export function toOpenAITools(tools, { strict = false } = {}) {
  return (Array.isArray(tools) ? tools : []).map((x) => {
    const fn = { name: String(x.name), description: String(x.description ?? ''), parameters: x.input_schema || { type: 'object', properties: {} } };
    if (strict) fn.strict = true;
    return { type: 'function', function: fn };
  });
}

/** Akış birleştirici: chunk nesnelerini tek yanıta toplar */
export function createOpenAIAccumulator({ onEvent = null, provider = 'OpenAI' } = {}) {
  let text = '', refusal = '', finish = null, done = false, model = '';
  const calls = []; // {index, id, name, args}
  const usage = { input_tokens: 0, output_tokens: 0 };
  const emit = (e) => { try { onEvent?.(e); } catch { /* yok */ } };
  const slotFor = (tc) => {
    const idx = Number.isInteger(tc.index) ? tc.index : calls.length ? calls[calls.length - 1].index : 0;
    // aynı index'teki en son çağrı; yeni ve farklı bir id gelirse yeni çağrı
    let slot = null;
    for (let i = calls.length - 1; i >= 0; i--) if (calls[i].index === idx) { slot = calls[i]; break; }
    if (!slot || (tc.id && slot.id && tc.id !== slot.id)) {
      slot = { index: idx, id: tc.id ? String(tc.id) : '', name: '', args: '' };
      calls.push(slot);
      if (slot.id || tc.function?.name) emit({ type: 'tool_use_start', id: slot.id, name: String(tc.function?.name ?? '') });
    }
    return slot;
  };
  function feedChunk(o) {
    if (!isPlainObject(o)) return;
    if (o.error) throw mapStreamError(o, provider);
    if (o.model) model = String(o.model);
    if (isPlainObject(o.usage)) {
      usage.input_tokens = Number(o.usage.prompt_tokens ?? o.usage.input_tokens) || usage.input_tokens;
      usage.output_tokens = Number(o.usage.completion_tokens ?? o.usage.output_tokens) || usage.output_tokens;
    }
    const ch = Array.isArray(o.choices) ? o.choices[0] : null;
    if (!ch) return;
    const d = ch.delta || ch.message || {};
    if (typeof d.content === 'string' && d.content) { text += d.content; emit({ type: 'text_delta', text: d.content }); }
    if (typeof d.refusal === 'string' && d.refusal) { refusal += d.refusal; emit({ type: 'text_delta', text: d.refusal }); }
    for (const tc of Array.isArray(d.tool_calls) ? d.tool_calls : []) {
      const s = slotFor(tc);
      if (tc.id && !s.id) s.id = String(tc.id);
      if (tc.function?.name) s.name += String(tc.function.name);
      const a = tc.function?.arguments;
      if (a != null) {
        const piece = typeof a === 'string' ? a : JSON.stringify(a);
        s.args += piece;
        emit({ type: 'tool_input_delta', id: s.id, partial: piece });
      }
    }
    if (ch.finish_reason) finish = ch.finish_reason;
  }
  function feed(ev) {
    const d = String(ev?.data ?? '').trim();
    if (!d) return;
    if (d === '[DONE]') { done = true; return; }
    let o;
    try { o = JSON.parse(d); } catch { throw new ProviderError('protocol', t('{provider}: akışta çözülemeyen veri', { provider })); }
    feedChunk(o);
  }
  function feedMessage(o) { feedChunk(o); done = true; }
  function result() {
    const content = [];
    if (text) content.push({ type: 'text', text });
    else if (refusal) content.push({ type: 'text', text: refusal });
    for (const c of calls) {
      if (!c.name) continue;
      if (!c.id) c.id = fallbackToolId('call_'); // result() birden çok çağrılsa da kimlik aynı kalır
      content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.args || '{}' });
    }
    const hasToolCalls = content.some((b) => b.type === 'tool_use');
    const stop = mapFinish(finish, { hasToolCalls, refusal: !!refusal, hasText: !!text });
    const out = { stop, content, usage: { ...usage }, model, finish, complete: done || finish != null };
    if (stop === 'refusal') out.refusal = { category: finish === 'content_filter' ? 'content_filter' : null, explanation: refusal || null };
    return out;
  }
  return { feed, feedMessage, feedChunk, result };
}

/**
 * Sağlayıcı. cfg: {id, label, baseUrl, model, auth: 'bearer'|'api-key'|'none', apiVersion? (Azure sorgu parametresi),
 *                  maxTokensParam?: 'max_completion_tokens'|'max_tokens', streamUsage? (varsayılan true), strict?,
 *                  systemRole?: 'system'|'developer', toolChoice?: 'auto'|'none'}
 */
export function createOpenAICompatProvider(cfg = {}, { send } = {}) {
  if (typeof send !== 'function') throw new Error(t('Sağlayıcı taşıma katmanı yok'));
  const label = String(cfg.label || 'OpenAI');
  const base = String(cfg.baseUrl || DEFAULT_BASE_URL);
  const scheme = ['bearer', 'api-key', 'none'].includes(cfg.auth) ? cfg.auth : 'bearer';
  const auth = { scheme };
  const maxParam = cfg.maxTokensParam === 'max_tokens' || cfg.maxTokensParam === 'max_completion_tokens' ? cfg.maxTokensParam : (isOpenAiHost(base) ? 'max_completion_tokens' : 'max_tokens');
  const q = cfg.apiVersion ? { 'api-version': String(cfg.apiVersion) } : null;
  let model = String(cfg.model || '');
  const headers = { 'content-type': 'application/json' };

  function buildBody({ system = '', messages = [], tools = [], maxTokens = 4096 } = {}) {
    const body = { model, messages: toOpenAIMessages(system, messages, { systemRole: cfg.systemRole }), stream: true };
    if (cfg.streamUsage !== false) body.stream_options = { include_usage: true };
    body[maxParam] = Math.max(1, Math.floor(Number(maxTokens) || 4096));
    const tl = toOpenAITools(tools, { strict: !!cfg.strict });
    if (tl.length) { body.tools = tl; body.tool_choice = cfg.toolChoice === 'none' ? 'none' : 'auto'; }
    return body;
  }

  return {
    id: String(cfg.id || 'openai'), kind: 'openai', label, cloud: true,
    get model() { return model; },
    setModel(m) { model = String(m || ''); },
    buildBody,
    async listModels({ signal = null } = {}) {
      const res = await request(send, { url: joinUrl(base, 'models', q), method: 'GET', headers: {}, auth, summary: t('Model listesi isteği (çizim verisi gönderilmez)') }, { provider: label, signal });
      const j = await readJson(res, { provider: label, signal });
      const list = Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : Array.isArray(j) ? j : [];
      return list.filter((m) => m && (m.id || m.name)).map((m) => ({ id: String(m.id || m.name), label: String(m.id || m.name), created: m.created ?? null, owner: m.owned_by ?? null }))
        .sort((a, b) => (Number(b.created) || 0) - (Number(a.created) || 0) || a.id.localeCompare(b.id));
    },
    async complete(req = {}, { signal = null, onEvent = null } = {}) {
      if (!model) throw new ProviderError('no_model', t('{provider}: model seçilmemiş', { provider: label }));
      const body = buildBody(req);
      const res = await request(send, { url: joinUrl(base, 'chat/completions', q), method: 'POST', headers, body: JSON.stringify(body), auth, stream: true, summary: t('Yapay zekâ ajanı isteği ({provider})', { provider: label }) }, { provider: label, signal });
      const acc = createOpenAIAccumulator({ onEvent, provider: label });
      if (isJsonResponse(res)) acc.feedMessage(await readJson(res, { provider: label, signal }));
      else {
        const sse = createSSEParser((ev) => acc.feed(ev));
        await readStream(res, (s) => sse.push(s), signal);
        sse.end();
      }
      const r = acc.result();
      if (!r.complete) throw new ProviderError('stream', t('{provider}: akış yarıda kesildi', { provider: label }));
      if (r.refusal) { try { onEvent?.({ type: 'refusal', ...r.refusal }); } catch { /* yok */ } }
      const out = { stop: r.stop, content: r.content, usage: r.usage, model: r.model || model };
      if (r.refusal) out.refusal = r.refusal;
      return out;
    },
  };
}
