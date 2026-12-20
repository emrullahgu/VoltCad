// Yerel Ollama sağlayıcısı — yerel /api/chat yolu (saf mantık, DOM yok). Ayrıntı: docs/features/agent-providers.md
//
// Varsayılan adres http://127.0.0.1:11434 (loopback): veri makineden çıkmaz, rıza gerekmez (K-A1). Adres loopback
// değilse (ör. ağdaki başka bir makine) çıkış kapısı rıza ister (index.js providerTarget).
// Uç noktalar: POST {taban}/api/chat (stream:true → NDJSON satırları; son satır done:true, done_reason, prompt_eval_count,
// eval_count), GET {taban}/api/tags (yerel modeller). Model adı koda gömülmez; listeden seçilir.
// Araç çağrıları message.tool_calls [{function:{name, arguments (nesne)}}] olarak gelir (kimlik yoksa üretilir);
// araç sonucu {role:'tool', content, tool_name} olarak geri gönderilir.
// done_reason: 'length' → max_tokens; araç çağrısı varsa tool_use; diğerleri end_turn.
import { t } from '../../i18n.js';
import { ProviderError, request, readJson, readStream, createNDJSONParser, mapStreamError, joinUrl, isJsonResponse, blocksOf, toolResultText, inputObject, isPlainObject, fallbackToolId } from './common.js';

export const DEFAULT_BASE_URL = 'http://127.0.0.1:11434';

/** Nötr geçmiş → Ollama messages */
export function toOllamaMessages(system, messages) {
  const out = [];
  const names = new Map(); // tool_use_id → araç adı
  if (system) out.push({ role: 'system', content: String(system) });
  for (const m of Array.isArray(messages) ? messages : []) {
    const blocks = blocksOf(m?.content);
    if (m?.role === 'assistant') {
      const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
      const calls = blocks.filter((b) => b.type === 'tool_use');
      for (const c of calls) names.set(String(c.id), String(c.name));
      if (!text && !calls.length) continue;
      const msg = { role: 'assistant', content: text };
      if (calls.length) msg.tool_calls = calls.map((c) => ({ function: { name: String(c.name), arguments: inputObject(c) } }));
      out.push(msg);
      continue;
    }
    for (const b of blocks) if (b.type === 'tool_result') {
      const r = { role: 'tool', content: (b.is_error ? 'ERROR: ' : '') + toolResultText(b) };
      const nm = names.get(String(b.tool_use_id));
      if (nm) r.tool_name = nm;
      out.push(r);
    }
    const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
    if (text) out.push({ role: 'user', content: text });
  }
  return out;
}

export function toOllamaTools(tools) {
  return (Array.isArray(tools) ? tools : []).map((x) => ({ type: 'function', function: { name: String(x.name), description: String(x.description ?? ''), parameters: x.input_schema || { type: 'object', properties: {} } } }));
}

/** NDJSON birleştirici */
export function createOllamaAccumulator({ onEvent = null, provider = 'Ollama' } = {}) {
  let text = '', done = false, reason = null, model = '';
  const calls = [];
  const usage = { input_tokens: 0, output_tokens: 0 };
  const emit = (e) => { try { onEvent?.(e); } catch { /* yok */ } };
  function feed(o) {
    if (!isPlainObject(o)) return;
    if (o.error) throw mapStreamError(o, provider);
    if (o.model) model = String(o.model);
    const m = o.message || {};
    if (typeof m.content === 'string' && m.content) { text += m.content; emit({ type: 'text_delta', text: m.content }); }
    for (const tc of Array.isArray(m.tool_calls) ? m.tool_calls : []) {
      const fn = tc?.function || {};
      if (!fn.name) continue;
      const id = String(tc.id || fallbackToolId('ollama_'));
      const args = typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {});
      calls.push({ id, name: String(fn.name), args });
      emit({ type: 'tool_use_start', id, name: String(fn.name) });
    }
    if (o.done) {
      done = true;
      reason = o.done_reason ?? null;
      usage.input_tokens = Number(o.prompt_eval_count) || 0;
      usage.output_tokens = Number(o.eval_count) || 0;
    }
  }
  function result() {
    const content = [];
    if (text) content.push({ type: 'text', text });
    for (const c of calls) content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.args });
    const hasTool = calls.length > 0;
    const stop = reason === 'length' ? 'max_tokens' : hasTool ? 'tool_use' : 'end_turn';
    return { stop, content, usage: { ...usage }, model, complete: done, reason };
  }
  return { feed, result };
}

/** cfg: {id, label, baseUrl, model, auth?: 'none'|'bearer' (ters vekil arkasındaki uzak Ollama için), keepAlive?, numCtx?} */
export function createOllamaProvider(cfg = {}, { send } = {}) {
  if (typeof send !== 'function') throw new Error(t('Sağlayıcı taşıma katmanı yok'));
  const label = String(cfg.label || 'Ollama');
  const base = String(cfg.baseUrl || DEFAULT_BASE_URL);
  const auth = { scheme: cfg.auth === 'bearer' ? 'bearer' : 'none' };
  let model = String(cfg.model || '');
  const headers = { 'content-type': 'application/json' };

  function buildBody({ system = '', messages = [], tools = [], maxTokens = 4096 } = {}) {
    const body = { model, messages: toOllamaMessages(system, messages), stream: true, options: { num_predict: Math.max(1, Math.floor(Number(maxTokens) || 4096)) } };
    if (cfg.numCtx) body.options.num_ctx = Math.floor(Number(cfg.numCtx));
    if (cfg.keepAlive) body.keep_alive = String(cfg.keepAlive);
    const tl = toOllamaTools(tools);
    if (tl.length) body.tools = tl;
    return body;
  }

  return {
    id: String(cfg.id || 'ollama'), kind: 'ollama', label, cloud: false,
    get model() { return model; },
    setModel(m) { model = String(m || ''); },
    buildBody,
    async listModels({ signal = null } = {}) {
      const res = await request(send, { url: joinUrl(base, 'api/tags'), method: 'GET', headers: {}, auth, summary: t('Model listesi isteği (çizim verisi gönderilmez)') }, { provider: label, signal });
      const j = await readJson(res, { provider: label, signal });
      return (Array.isArray(j?.models) ? j.models : []).filter((m) => m && (m.model || m.name)).map((m) => {
        const id = String(m.model || m.name);
        const size = m.details?.parameter_size ? ` (${m.details.parameter_size})` : '';
        return { id, label: id + size, created: m.modified_at ?? null, family: m.details?.family ?? null };
      });
    },
    async complete(req = {}, { signal = null, onEvent = null } = {}) {
      if (!model) throw new ProviderError('no_model', t('{provider}: model seçilmemiş', { provider: label }));
      const body = buildBody(req);
      const res = await request(send, { url: joinUrl(base, 'api/chat'), method: 'POST', headers, body: JSON.stringify(body), auth, stream: true, summary: t('Yapay zekâ ajanı isteği ({provider})', { provider: label }) }, { provider: label, signal });
      const acc = createOllamaAccumulator({ onEvent, provider: label });
      if (isJsonResponse(res)) { const j = await readJson(res, { provider: label, signal }); acc.feed({ ...j, done: j?.done ?? true }); }
      else {
        let bad = 0;
        const nd = createNDJSONParser((o) => acc.feed(o), () => { bad++; });
        await readStream(res, (s) => nd.push(s), signal);
        nd.end();
        if (bad && !acc.result().content.length) throw new ProviderError('protocol', t('{provider}: akışta çözülemeyen veri', { provider: label }));
      }
      const r = acc.result();
      if (!r.complete) throw new ProviderError('stream', t('{provider}: akış yarıda kesildi', { provider: label }));
      return { stop: r.stop, content: r.content, usage: r.usage, model: r.model || model };
    },
  };
}
