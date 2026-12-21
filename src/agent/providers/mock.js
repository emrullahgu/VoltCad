// Sahte sağlayıcı ve sahte ağ yardımcıları (testler, agent-eval kayıt/yeniden oynatma, çevrimdışı deneme). Ağ kullanmaz.
// Ayrıntı: docs/features/agent-providers.md
//
//   createMockProvider({replies, models, label, streamChunk}) → agent-core sağlayıcı sözleşmesine uyan nesne.
//     replies: dizi; her öğe yanıt nesnesi {stop?, content, usage?} ya da (istek, çağrıSırası) → yanıt / Promise / Error.
//     Yanıtlar bitince 'Sahte sağlayıcının yanıtı kalmadı' hatası. calls: alınan istekler (derin kopya).
//   mockResponse({status, headers, chunks | body, delayMs}) → fetch Response benzeri (body: ReadableStream).
//   createMockSend(handler) → send(req) işlevi; handler(req, n) → mockResponse | {status, body, …}; calls: istekler.
import { t } from '../../i18n.js';
import { ProviderError } from './common.js';

const enc = new TextEncoder();

/** Response benzeri nesne: ok, status, headers.get, body (ReadableStream), text(), json(), arrayBuffer() */
export function mockResponse({ status = 200, headers = {}, chunks = null, body = '', delayMs = 0 } = {}) {
  const parts = (chunks ?? [body]).map((c) => (typeof c === 'string' ? enc.encode(c) : c));
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  let used = false;
  const makeStream = () => new ReadableStream({
    async pull(ctrl) {
      if (!parts.length) { ctrl.close(); return; }
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      ctrl.enqueue(parts.shift());
    },
  });
  const stream = makeStream();
  const all = async () => { used = true; let s = ''; const r = stream.getReader(); const d = new TextDecoder(); while (true) { const x = await r.read(); if (x.done) break; s += d.decode(x.value, { stream: true }); } return s + d.decode(); };
  return {
    ok: status >= 200 && status < 300, status, url: '',
    headers: { get: (k) => h[String(k).toLowerCase()] ?? null },
    body: stream,
    get bodyUsed() { return used; },
    text: all,
    json: async () => JSON.parse(await all()),
    arrayBuffer: async () => enc.encode(await all()).buffer,
  };
}

/** SSE metni üretir: [{event?, data (nesne ya da dizge)}] → 'event: …\ndata: …\n\n' */
export function sse(events) {
  return events.map((e) => (e.event ? `event: ${e.event}\n` : '') + `data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`).join('');
}

/** Sahte send(): handler(req, n) yanıt üretir; her çağrı calls'a yazılır */
export function createMockSend(handler) {
  const calls = [];
  const send = async (req) => {
    const n = calls.length;
    calls.push({ ...req, signal: undefined });
    const r = await handler(req, n);
    if (r instanceof Error) throw r;
    return r && typeof r.status === 'number' && r.headers?.get ? r : mockResponse(r || {});
  };
  send.calls = calls;
  return send;
}

/** Sahte sağlayıcı (agent-core sözleşmesi: complete(req, {signal, onEvent}) → {stop, content, usage}) */
export function createMockProvider({ replies = [], models = [{ id: 'mock-model', label: 'Mock' }], label = 'Mock', streamChunk = 0 } = {}) {
  const queue = Array.isArray(replies) ? replies.slice() : [];
  const calls = [];
  let model = models[0]?.id || '';
  return {
    id: 'mock', kind: 'mock', label, cloud: false, calls,
    get model() { return model; },
    setModel(m) { model = String(m || ''); },
    async listModels() { return models.map((m) => ({ ...m })); },
    push(...r) { queue.push(...r); },
    async complete(req, { signal = null, onEvent = null } = {}) {
      if (signal?.aborted) throw new ProviderError('cancelled', t('İptal edildi'));
      calls.push(structuredClone(req));
      if (!queue.length) throw new ProviderError('protocol', t('Sahte sağlayıcının yanıtı kalmadı'));
      let r = queue.shift();
      if (typeof r === 'function') r = await r(req, calls.length - 1);
      if (r instanceof Error) throw r;
      const content = Array.isArray(r?.content) ? r.content : [{ type: 'text', text: String(r?.content ?? r ?? '') }];
      for (const b of content) {
        if (b?.type !== 'text' || !b.text) continue;
        const n = streamChunk > 0 ? streamChunk : b.text.length;
        for (let i = 0; i < b.text.length; i += n) { try { onEvent?.({ type: 'text_delta', text: b.text.slice(i, i + n) }); } catch { /* yok */ } }
      }
      const hasTool = content.some((b) => b?.type === 'tool_use');
      return { stop: r?.stop || (hasTool ? 'tool_use' : 'end_turn'), content, usage: r?.usage || { input_tokens: 0, output_tokens: 0 }, model };
    },
  };
}
