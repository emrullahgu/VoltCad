// Anthropic Claude sağlayıcısı — Messages API, SDK'sız fetch yolu (saf mantık, DOM yok). Ayrıntı: docs/features/agent-providers.md
//
// Uç noktalar: POST {taban}/v1/messages (akışlı, SSE), GET {taban}/v1/models (sayfalı: limit, after_id, has_more, last_id).
// Model kimliği koda gömülmez: Models API'den listelenir, kullanıcı seçer (K-A2).
// Başlıklar: anthropic-version (yapılandırılabilir; varsayılan '2023-06-01'), content-type; anahtar başlığı (x-api-key)
// taşıma katmanında eklenir (transport.js). Web'de tarayıcıdan doğrudan çağrı için
// 'anthropic-dangerous-direct-browser-access: true' gerekir (CORS); masaüstünde istek ana süreçten gider.
//
// Akış olayları: message_start, content_block_start, content_block_delta (text_delta, input_json_delta, thinking_delta,
// signature_delta, citations_delta), content_block_stop, message_delta (stop_reason, stop_details, usage), message_stop,
// ping, error. Bölünmüş araç girdisi (input_json_delta.partial_json) blok bitince birleşir.
// stop_reason: end_turn, tool_use, max_tokens, stop_sequence, pause_turn, refusal, model_context_window_exceeded
// (→ 'max_tokens'). refusal'da stop_details {category, explanation} sonuçta `refusal` alanında döner.
//
// tool_choice: varsayılan gönderilmez (= auto). Zorlanmış 'any' / 'tool' güncel bazı modellerde 400 döndürür (ör. Claude
// Opus 5.5 / Sonnet 5.5 / Fable 5.1+; düşünme açıkken de desteklenmez) — bu yüzden hiç kullanılmaz. Hangi modellerin
// reddettiği model sürümüne göre değişir: **doğrulanmalı** (güncel belgeye bakın). 'none' isteğe bağlıdır.
// strict: araç tanımında üst düzey `strict: true` (şema additionalProperties:false + required ister). Varsayılan KAPALI;
// agent-core şemaları bu kurala uymayabilir. Yapılandırmada strict:true ile açılır.
//
// Düşünme blokları: güncel modellerde düşünme varsayılan açıktır ve yanıt 'thinking' / 'redacted_thinking' blokları
// içerebilir. agent-core nötr biçimi bunları taşımaz; geçmişin değiştirilmeden geri gönderilmesi için sağlayıcı yanıtın
// ham bloklarını (imza dahil) sınırlı bir önbellekte tutar ve aynı asistan iletisi geri geldiğinde ham hâliyle gönderir.
import { t } from '../../i18n.js';
import { ProviderError, request, readJson, readStream, createSSEParser, mapStreamError, joinUrl, isJsonResponse, blocksOf, toolResultText, isPlainObject } from './common.js';

export const DEFAULT_BASE_URL = 'https://api.anthropic.com';
export const DEFAULT_API_VERSION = '2023-06-01';
const REPLAY_MAX = 64;

const STOP_MAP = Object.freeze({
  end_turn: 'end_turn', tool_use: 'tool_use', max_tokens: 'max_tokens', stop_sequence: 'stop_sequence',
  pause_turn: 'pause_turn', refusal: 'refusal', model_context_window_exceeded: 'max_tokens',
});
/** Anthropic stop_reason → nötr stop (bilinmeyen: araç çağrısı varsa 'tool_use', yoksa 'end_turn') */
export function mapStop(reason, hasToolUse = false) {
  const s = STOP_MAP[String(reason ?? '')];
  if (s) return s;
  return hasToolUse ? 'tool_use' : 'end_turn';
}

/** Nötr blokların imzası (ham blok önbelleği anahtarı): metin + araç kimliği/adı */
function sigOf(blocks) {
  return JSON.stringify(blocks.filter((b) => b.type === 'text' || b.type === 'tool_use').map((b) => (b.type === 'text' ? ['t', String(b.text)] : ['u', String(b.id), String(b.name)])));
}

/**
 * Nötr geçmiş → Anthropic messages. Art arda aynı rol birleşir; boş metin blokları atılır; kullanıcı iletisinde
 * tool_result blokları başa alınır (API kuralı). replay: imza → ham asistan blokları (düşünme blokları dahil).
 */
export function toAnthropicMessages(messages, replay = null) {
  const out = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    const role = m?.role === 'assistant' ? 'assistant' : 'user';
    let blocks = blocksOf(m?.content).map((b) => {
      if (b.type === 'text') return { type: 'text', text: String(b.text) };
      if (b.type === 'tool_use') {
        let input = b.input;
        if (!isPlainObject(input)) { try { input = JSON.parse(typeof b.raw === 'string' ? b.raw : String(input ?? '')); } catch { input = {}; } }
        return { type: 'tool_use', id: String(b.id), name: String(b.name), input: isPlainObject(input) ? input : {} };
      }
      if (b.type === 'tool_result') {
        const r = { type: 'tool_result', tool_use_id: String(b.tool_use_id), content: toolResultText(b) };
        if (b.is_error) r.is_error = true;
        return r;
      }
      return null;
    }).filter(Boolean);
    if (role === 'assistant' && replay) {
      const raw = replay.get(sigOf(blocks));
      if (raw) blocks = structuredClone(raw);
    }
    if (!blocks.length) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  }
  for (const m of out) {
    if (m.role !== 'user') continue;
    const res = m.content.filter((b) => b.type === 'tool_result');
    if (res.length && m.content[0]?.type !== 'tool_result') m.content = [...res, ...m.content.filter((b) => b.type !== 'tool_result')];
  }
  return out;
}

/** Araç tanımları → Anthropic tools */
export function toAnthropicTools(tools, { strict = false } = {}) {
  return (Array.isArray(tools) ? tools : []).map((x) => {
    const d = { name: String(x.name), description: String(x.description ?? ''), input_schema: x.input_schema || { type: 'object', properties: {} } };
    if (strict) d.strict = true;
    return d;
  });
}

/**
 * Akış birleştirici: SSE olaylarını tek bir yanıta toplar. onEvent: nötr olaylar ({type:'text_delta', text} …).
 * Dönüş: {feed(evt), result()} — result(): {stop, content, raw (ham bloklar), usage, refusal?, id, model}
 */
export function createAnthropicAccumulator({ onEvent = null, provider = 'Anthropic' } = {}) {
  const blocks = [];
  const usage = { input_tokens: 0, output_tokens: 0 };
  let stopReason = null, stopDetails = null, id = '', model = '', ended = false;
  const emit = (e) => { try { onEvent?.(e); } catch { /* dinleyici hatası akışı bozmaz */ } };
  const addUsage = (u, start) => {
    if (!isPlainObject(u)) return;
    const inTok = (Number(u.input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0) + (Number(u.cache_read_input_tokens) || 0);
    if (start || inTok) usage.input_tokens = Math.max(usage.input_tokens, inTok);
    if (u.output_tokens != null) usage.output_tokens = Math.max(usage.output_tokens, Number(u.output_tokens) || 0);
  };
  function feed(ev) {
    let d = ev?.data;
    if (typeof d === 'string') {
      if (!d.trim()) return;
      try { d = JSON.parse(d); } catch { throw new ProviderError('protocol', t('{provider}: akışta çözülemeyen veri', { provider })); }
    }
    const type = d?.type || ev?.event;
    switch (type) {
      case 'message_start': id = String(d.message?.id ?? ''); model = String(d.message?.model ?? ''); addUsage(d.message?.usage, true); break;
      case 'content_block_start': {
        const cb = d.content_block || {};
        const b = { type: cb.type };
        if (cb.type === 'text') b.text = String(cb.text ?? '');
        else if (cb.type === 'tool_use') { b.id = String(cb.id ?? ''); b.name = String(cb.name ?? ''); b.json = ''; b.init = isPlainObject(cb.input) && Object.keys(cb.input).length ? cb.input : null; emit({ type: 'tool_use_start', id: b.id, name: b.name }); }
        else if (cb.type === 'thinking') { b.thinking = String(cb.thinking ?? ''); b.signature = String(cb.signature ?? ''); }
        else if (cb.type === 'redacted_thinking') b.data = String(cb.data ?? '');
        blocks[d.index ?? blocks.length] = b;
        if (b.type === 'text' && b.text) emit({ type: 'text_delta', text: b.text });
        break;
      }
      case 'content_block_delta': {
        const b = blocks[d.index];
        const dl = d.delta || {};
        if (!b) break;
        if (dl.type === 'text_delta') { b.text = (b.text || '') + String(dl.text ?? ''); emit({ type: 'text_delta', text: String(dl.text ?? '') }); }
        else if (dl.type === 'input_json_delta') { b.json = (b.json || '') + String(dl.partial_json ?? ''); emit({ type: 'tool_input_delta', id: b.id, partial: String(dl.partial_json ?? '') }); }
        else if (dl.type === 'thinking_delta') { b.thinking = (b.thinking || '') + String(dl.thinking ?? ''); emit({ type: 'thinking_delta', text: String(dl.thinking ?? '') }); }
        else if (dl.type === 'signature_delta') b.signature = (b.signature || '') + String(dl.signature ?? '');
        break;
      }
      case 'content_block_stop': break;
      case 'message_delta':
        if (d.delta?.stop_reason) stopReason = d.delta.stop_reason;
        if (d.delta?.stop_details) stopDetails = d.delta.stop_details;
        addUsage(d.usage, false);
        break;
      case 'message_stop': ended = true; break;
      case 'ping': break;
      case 'error': throw mapStreamError(d, provider);
      default: break; // ileride eklenecek olay türleri yok sayılır
    }
  }
  /** Akışsız (JSON) yanıtı birleştiriciye aktar */
  function feedMessage(msg) {
    id = String(msg?.id ?? ''); model = String(msg?.model ?? '');
    for (const cb of Array.isArray(msg?.content) ? msg.content : []) {
      if (cb.type === 'text') { blocks.push({ type: 'text', text: String(cb.text ?? '') }); if (cb.text) emit({ type: 'text_delta', text: String(cb.text) }); }
      else if (cb.type === 'tool_use') blocks.push({ type: 'tool_use', id: String(cb.id ?? ''), name: String(cb.name ?? ''), json: '', init: isPlainObject(cb.input) ? cb.input : {} });
      else if (cb.type === 'thinking') blocks.push({ type: 'thinking', thinking: String(cb.thinking ?? ''), signature: String(cb.signature ?? '') });
      else if (cb.type === 'redacted_thinking') blocks.push({ type: 'redacted_thinking', data: String(cb.data ?? '') });
    }
    stopReason = msg?.stop_reason ?? null; stopDetails = msg?.stop_details ?? null; ended = true;
    addUsage(msg?.usage, true);
  }
  function result() {
    const content = [], raw = [];
    for (const b of blocks) {
      if (!b) continue;
      if (b.type === 'text') { if (b.text) { content.push({ type: 'text', text: b.text }); raw.push({ type: 'text', text: b.text }); } }
      else if (b.type === 'tool_use') {
        const input = b.json ? b.json : (b.init ? JSON.stringify(b.init) : '{}');
        content.push({ type: 'tool_use', id: b.id, name: b.name, input });
        let obj = {};
        try { const v = JSON.parse(input); if (isPlainObject(v)) obj = v; } catch { /* yarım girdi */ }
        raw.push({ type: 'tool_use', id: b.id, name: b.name, input: obj });
      } else if (b.type === 'thinking') raw.push({ type: 'thinking', thinking: b.thinking || '', signature: b.signature || '' });
      else if (b.type === 'redacted_thinking') raw.push({ type: 'redacted_thinking', data: b.data || '' });
    }
    const hasTool = content.some((b) => b.type === 'tool_use');
    const stop = mapStop(stopReason, hasTool);
    const out = { stop, content, raw, usage: { ...usage }, id, model, stopReason, complete: ended };
    if (stop === 'refusal') out.refusal = { category: stopDetails?.category ?? null, explanation: stopDetails?.explanation ?? null };
    return out;
  }
  return { feed, feedMessage, result };
}

/**
 * Sağlayıcı. cfg: {id, label, baseUrl, model, apiVersion?, browser? (web: CORS başlığı), strict?, toolChoice?: 'auto'|'none',
 *                  effort?: 'low'|'medium'|'high'|'xhigh'|'max' (yalnız destekleyen modellerde; varsayılan gönderilmez)}
 * deps: {send} — taşıma (transport.js); anahtar orada eklenir.
 */
export function createAnthropicProvider(cfg = {}, { send } = {}) {
  if (typeof send !== 'function') throw new Error(t('Sağlayıcı taşıma katmanı yok'));
  const label = String(cfg.label || 'Anthropic');
  const base = String(cfg.baseUrl || DEFAULT_BASE_URL);
  const replay = new Map();
  let model = String(cfg.model || '');
  const headers = () => {
    const h = { 'content-type': 'application/json', 'anthropic-version': String(cfg.apiVersion || DEFAULT_API_VERSION) };
    if (cfg.browser) h['anthropic-dangerous-direct-browser-access'] = 'true';
    return h;
  };
  const auth = { scheme: 'x-api-key' };
  const remember = (content, raw) => {
    if (!raw.some((b) => b.type === 'thinking' || b.type === 'redacted_thinking')) return;
    replay.set(sigOf(content), raw);
    while (replay.size > REPLAY_MAX) replay.delete(replay.keys().next().value);
  };

  /** İstek gövdesi (test ve önizleme için ayrı) */
  function buildBody({ system = '', messages = [], tools = [], maxTokens = 4096 } = {}) {
    const body = { model, max_tokens: Math.max(1, Math.floor(Number(maxTokens) || 4096)), messages: toAnthropicMessages(messages, replay), stream: true };
    if (system) body.system = String(system);
    const tl = toAnthropicTools(tools, { strict: !!cfg.strict });
    if (tl.length) {
      body.tools = tl;
      if (cfg.toolChoice === 'none') body.tool_choice = { type: 'none' };
    }
    if (cfg.effort) body.output_config = { effort: String(cfg.effort) };
    return body;
  }

  return {
    id: String(cfg.id || 'anthropic'), kind: 'anthropic', label, cloud: true,
    get model() { return model; },
    setModel(m) { model = String(m || ''); },
    buildBody,
    async listModels({ signal = null } = {}) {
      const out = [];
      let after = '';
      for (let page = 0; page < 20; page++) {
        const res = await request(send, { url: joinUrl(base, 'v1/models', { limit: 1000, after_id: after }), method: 'GET', headers: headers(), auth, summary: t('Model listesi isteği (çizim verisi gönderilmez)') }, { provider: label, signal });
        const j = await readJson(res, { provider: label, signal });
        for (const m of Array.isArray(j?.data) ? j.data : []) {
          if (!m?.id) continue;
          out.push({ id: String(m.id), label: String(m.display_name || m.id), created: m.created_at || null, maxInputTokens: m.max_input_tokens ?? null, maxOutputTokens: m.max_tokens ?? null });
        }
        if (!j?.has_more || !j?.last_id || j.last_id === after) break;
        after = String(j.last_id);
      }
      return out;
    },
    async complete(req = {}, { signal = null, onEvent = null } = {}) {
      if (!model) throw new ProviderError('no_model', t('{provider}: model seçilmemiş', { provider: label }));
      const body = buildBody(req);
      const res = await request(send, { url: joinUrl(base, 'v1/messages'), method: 'POST', headers: headers(), body: JSON.stringify(body), auth, stream: true, summary: t('Yapay zekâ ajanı isteği ({provider})', { provider: label }) }, { provider: label, signal });
      const acc = createAnthropicAccumulator({ onEvent, provider: label });
      if (isJsonResponse(res)) {
        acc.feedMessage(await readJson(res, { provider: label, signal }));
      } else {
        const sse = createSSEParser((ev) => acc.feed(ev));
        await readStream(res, (s) => sse.push(s), signal);
        sse.end();
      }
      const r = acc.result();
      // message_stop / stop_reason gelmeden biten akış: yarım yanıt (yarım araç girdisi) döngüye verilmez
      if (!r.complete && !r.stopReason) throw new ProviderError('stream', t('{provider}: akış yarıda kesildi', { provider: label }));
      if (r.refusal) { try { onEvent?.({ type: 'refusal', ...r.refusal }); } catch { /* yok */ } }
      remember(r.content, r.raw);
      const out = { stop: r.stop, content: r.content, usage: r.usage, model: r.model || model };
      if (r.refusal) out.refusal = r.refusal;
      if (!r.complete) out.truncated = true;
      return out;
    },
  };
}
