// Ajan çekirdeği — sağlayıcıdan bağımsız ajan döngüsü (saf mantık, DOM yok). Ayrıntı: docs/features/agent-core.md
//
// Nötr ileti biçimi (Anthropic Messages biçimine yakın; sağlayıcılar src/agent/providers/* kendi biçimine çevirir):
//   {role: 'user' | 'assistant', content: string | Block[]}
//   Block: {type:'text', text} | {type:'tool_use', id, name, input: nesne, raw?: dizgi (çözülemeyen ham girdi)}
//        | {type:'tool_result', tool_use_id, content: dizgi, is_error?: true}
//
// Sağlayıcı sözleşmesi:
//   provider.complete({system, messages, tools: [{name, description, input_schema}], maxTokens?}, {signal, onEvent})
//     → Promise<{stop, content: Block[] (text / tool_use; tool_use.input nesne ya da JSON dizgisi), usage?: {input_tokens, output_tokens}}>
//   stop: 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'stop_sequence' | 'pause_turn'
//   Akış olayları (metin parçası vb.) onEvent ile iletilebilir: {type:'text_delta', text}.
//   Hata: Error fırlatır (err.code: 'auth' | 'rate_limit' | 'network' | … sağlayıcı birimince eşlenir).
//   Geçmiş güvencesi: messages hiçbir zaman boş metin bloğu ({type:'text', text:''}) ya da boş content içermez
//   (Anthropic boş metin bloğunu 400 ile reddeder). Art arda iki 'user' iletisi olabilir (boş model yanıtı geçmişe
//   yazılmaz); bunu desteklemeyen sağlayıcı birleştirir.
//
// Döngü: model → araç çağrıları (sırayla) → tool_result → model … ; şu durumlarda biter:
//   'done' (araç çağrısı yok), 'max_turns' (tur sınırı), 'cancelled' (signal), 'refusal', 'max_tokens',
//   'budget' (token bütçesi aşıldı), 'error' (sağlayıcı hatası).
// Geçersiz JSON / şema dışı girdi / bilinmeyen araç / araç hatası modele is_error:true olarak döner; döngü sürer.
// 'propose' araçlarının çıktısı öneri deposuna (proposals.js) düşer; belge değişmez. Uygulama aracı yoktur.
import { validate, formatErrors, parseToolInput } from './schema.js';
import { makeDocView, limitResult, docHash } from './context.js';
import { proposalFeedback } from './proposals.js';
import { t } from '../i18n.js';
import { registry as EXT } from '../ext-api.js';

export const DEFAULTS = Object.freeze({ maxTurns: 8, maxToolCallsPerTurn: 16, maxTokens: 4096 });
export const STOP_STATUSES = Object.freeze(['done', 'max_turns', 'cancelled', 'refusal', 'max_tokens', 'budget', 'error']);

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const textOf = (blocks) => (Array.isArray(blocks) ? blocks.filter((b) => b?.type === 'text').map((b) => b.text).join('') : String(blocks ?? ''));

/** İptal hatası (AbortSignal.reason yoksa) */
function abortError() { const e = new Error(t('İptal edildi')); e.name = 'AbortError'; e.code = 'cancelled'; return e; }
const aborted = (signal) => !!signal?.aborted;

/** Söz + zaman aşımı + iptal */
function guard(promise, { timeoutMs, signal }) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); fn(v); };
    const onAbort = () => finish(reject, abortError());
    const timer = timeoutMs ? setTimeout(() => { const e = new Error(t('Araç zaman aşımına uğradı ({ms} ms)', { ms: timeoutMs })); e.code = 'timeout'; finish(reject, e); }, timeoutMs) : null;
    if (signal) { if (signal.aborted) { onAbort(); return; } signal.addEventListener?.('abort', onAbort, { once: true }); }
    Promise.resolve(promise).then((v) => finish(resolve, v), (e) => finish(reject, e));
  });
}

/** Model çıktısındaki blokları normalize eder (tool_use girdisi nesneye çözülür; çözülemeyen ham girdi raw'da kalır) */
export function normalizeAssistant(content) {
  const out = [];
  for (const b of Array.isArray(content) ? content : [{ type: 'text', text: String(content ?? '') }]) {
    if (!isObj(b)) continue;
    if (b.type === 'text') { if (b.text) out.push({ type: 'text', text: String(b.text) }); }
    else if (b.type === 'tool_use') {
      const p = parseToolInput(b.input);
      const blk = { type: 'tool_use', id: String(b.id || ''), name: String(b.name || ''), input: p.ok && isObj(p.value) ? p.value : {} };
      if (!p.ok || !isObj(p.value)) blk.raw = typeof b.input === 'string' ? b.input : JSON.stringify(b.input ?? null);
      out.push(blk);
    }
  }
  return out;
}

// ---- Belge koruması (hata yakalayıcı; kum havuzu DEĞİLDİR — eklenti araçlarının yalıtımı plugin-host Worker'ındadır)
// Araçlara belge verilmez (ctx.view salt okunurdur). Yine de bir araç belgeyi commit ile değiştirirse:
//  * EŞZAMANLI bölüm (tool.run çağrısı ilk söz dönene dek): bu aralıkta kullanıcı / başka kod çalışamaz, değişiklik
//    kesinlikle araca aittir → araç adımları geri alınır, aracın geri aldığı kullanıcı adımları yinelenir, yineleme yığını
//    eski hâline döner. Tam geri dönülemezse (ör. UNDOMEM ile eski adımlar atıldıysa) "geri alınamadı" bildirilir.
//  * EŞZAMANSIZ bölüm (await sırasında): bu aralıktaki commit'ler (kullanıcının çizimi dâhil) araca atfedilemez →
//    hiçbir şey geri alınmaz, yineleme yığınına dokunulmaz; yalnız {concurrentChange:true} bildirilir.
//  * commit dışı yerinde değişiklik (doc.layers.get(x).color = …) geçmiş imzasından görünmez; env.verifyHash (hata
//    ayıklama / test) açıksa docHash karşılaştırmasıyla yakalanır ve geri alınamadığı bildirilir.
const histSnap = (doc) => (EXT.sideState?.settle(doc), { undo: doc.undoStack.slice(), redo: doc.redoStack.slice(), size: doc.items?.size ?? 0 });
const sameStack = (a, b) => a.length === b.length && a[a.length - 1] === b[b.length - 1] && a[0] === b[0];
const histSame = (doc, s) => sameStack(doc.undoStack, s.undo) && sameStack(doc.redoStack, s.redo) && (doc.items?.size ?? 0) === s.size;

/** Eşzamanlı bölümde araca ait geçmiş değişikliğini geri çevirir. Dönüş: {n: geri alınan adım, clean: tam geri döndü mü} */
function revertSync(doc, s) {
  const known = new Set(s.undo);
  let n = 0;
  while (doc.undoStack.length && !known.has(doc.undoStack[doc.undoStack.length - 1])) { if (doc.undo() == null) break; n++; }
  // araç kullanıcı adımlarını geri aldıysa (doc.undo) yinele
  while (doc.undoStack.length < s.undo.length && doc.redoStack.length && doc.redoStack[doc.redoStack.length - 1] === s.undo[doc.undoStack.length]) { if (doc.redo() == null) break; n++; }
  doc.redoStack = s.redo.slice(); // araç commit'i yineleme yığınını boşaltmıştı; kullanıcının yineleme geçmişi geri gelir
  return { n, clean: histSame(doc, s) };
}

/**
 * Tek araç çağrısını yürütür (MCP köprüsü de bunu kullanır).
 * call: {id, name, input (nesne ya da dizgi), raw?}
 * env: {tools (registry), proposals (store), doc, view, signal, turn, allowed?: Set<ad>, vars?, currentLayer?, extra? (araçlara ek bağlam),
 *       verifyHash? (hata ayıklama: commit dışı yerinde değişikliği docHash ile de denetle; O(N))}
 * Dönüş: {result: tool_result bloğu, proposal?: öneri, error?: dizgi, violation?: true, reverted?: bool,
 *         concurrentChange?: true (araç beklerken belge değişti; araca atfedilemez, geri alınmadı)}
 */
export async function executeToolCall(call, env) {
  const res = (content, isError = false, extra = {}) => {
    const blk = { type: 'tool_result', tool_use_id: call.id, content };
    if (isError) blk.is_error = true;
    return { result: blk, ...(isError ? { error: content } : {}), ...extra };
  };
  const tool = env.tools.get(call.name);
  if (!tool || (env.allowed && !env.allowed.has(call.name))) return res(t('Bilinmeyen araç: {name}', { name: call.name }), true);
  let input;
  if (call.raw != null) {
    const p = parseToolInput(call.raw);
    if (!p.ok) return res(p.error, true);
    input = p.value;
  } else {
    const p = parseToolInput(call.input);
    if (!p.ok) return res(p.error, true);
    input = p.value;
  }
  const v = validate(tool.input_schema, input);
  if (!v.ok) return res(t('Girdi şemaya uymuyor:\n{errors}', { errors: formatErrors(v.errors) }), true);
  const ctx = Object.freeze({
    view: env.view, signal: env.signal, turn: env.turn ?? 0, tool: tool.name, kind: tool.kind,
    ...(isObj(env.extra) ? env.extra : {}),
  });
  const doc = env.doc && Array.isArray(env.doc.undoStack) && Array.isArray(env.doc.redoStack) ? env.doc : null;
  const verify = !!(doc && env.verifyHash);
  const h0 = verify ? docHash(doc) : null;
  const s0 = doc ? histSnap(doc) : null;
  let out, err = null, pending = null;
  // eşzamanlı bölüm: yalnız araç kodu çalışır
  try { pending = tool.run(structuredClone(input), ctx); } catch (e) { err = e; }
  if (doc) {
    const changed = !histSame(doc, s0);
    const r = changed ? revertSync(doc, s0) : { n: 0, clean: true };
    const inPlace = verify && r.clean && docHash(doc) !== h0;
    if (changed || inPlace) {
      Promise.resolve(pending).catch(() => {}); // sonuç kullanılmaz; yakalanmamış ret uyarısı olmasın
      const reverted = changed && r.n > 0 && r.clean && !inPlace;
      return res(reverted
        ? t('Araç belgeyi doğrudan değiştirmeye çalıştı; değişiklik geri alındı. Değişiklikler yalnız öneri olarak sunulabilir.')
        : t('Araç belgeyi doğrudan değiştirmeye çalıştı; değişiklik geri alınamadı. Değişiklikler yalnız öneri olarak sunulabilir.'),
      true, { violation: true, reverted });
    }
  }
  // eşzamansız bölüm: bu aralıkta kullanıcı da çizebilir → değişiklikler araca atfedilemez, geri alınmaz
  const s1 = doc ? histSnap(doc) : null;
  const h1 = verify ? docHash(doc) : null;
  if (!err) {
    try { out = await guard(pending, { timeoutMs: tool.timeoutMs, signal: env.signal }); }
    catch (e) { err = e; }
  }
  let concurrent = false;
  if (doc) {
    if (!histSame(doc, s1)) concurrent = true;
    else if (verify && docHash(doc) !== h1) {
      // geçmişe girmeyen yerinde değişiklik (yalnız hata ayıklama denetimi): geri alınamaz
      return res(t('Araç belgeyi doğrudan değiştirmeye çalıştı; değişiklik geri alınamadı. Değişiklikler yalnız öneri olarak sunulabilir.'), true, { violation: true, reverted: false });
    }
  }
  const more = concurrent ? { concurrentChange: true } : {};
  if (err) {
    if (err.name === 'AbortError' || err.code === 'cancelled') throw err;
    return res(t('Araç hatası: {msg}', { msg: err.message || String(err) }), true, more);
  }
  if (tool.kind === 'propose') {
    if (!env.proposals) return res(t('Öneri deposu yok'), true, more);
    const r = env.proposals.create(out, { doc: env.doc, tool: tool.name, toolUseId: call.id, turn: env.turn, vars: env.vars, currentLayer: env.currentLayer });
    if (!r.ok) {
      const msg = r.errors.map((e) => (e.index >= 0 ? `#${e.index} (${e.op}): ${e.message}` : e.message)).join('\n');
      return res(t('Öneri geçersiz:\n{errors}', { errors: msg }), true, more);
    }
    const p = r.proposal;
    const body = { proposal_id: p.id, status: 'pending_user_approval', label: p.label, summary: p.text, added: p.highlight.added.length, modified: p.highlight.modified.length, deleted: p.highlight.deleted.length };
    return res(limitResult(body, tool.maxResultBytes).text, false, { proposal: p, ...more });
  }
  return res(limitResult(out, tool.maxResultBytes).text, false, more);
}

/**
 * Ajan döngüsü.
 * opts: {provider, tools (registry), proposals (store), doc, messages (geçmiş; kopyalanır), system, maxTurns, maxToolCallsPerTurn,
 *        maxTokens, signal, onEvent, budget: {maxTokens} (girdi + çıktı toplamı), toolFilter: {kinds?, names?},
 *        view? (makeDocView), vars?, currentLayer?, extra? (araç bağlamı), verifyHash? (executeToolCall'a bakın)}
 * Dönüş: {status, messages, turns, usage: {input_tokens, output_tokens}, proposals: [id], text (son yanıt metni), error?}
 * Geçmiş her durumda geçerli kalır: her tool_use bloğunun bir tool_result karşılığı vardır (iptalde yarım tur atılır).
 */
export async function runAgent(opts) {
  const { provider, tools, proposals = null, doc = null, signal } = opts;
  if (!provider || typeof provider.complete !== 'function') throw new Error(t('Ajan sağlayıcısı yok'));
  if (!tools) throw new Error(t('Ajan araç kaydı yok'));
  const maxTurns = opts.maxTurns ?? DEFAULTS.maxTurns;
  const maxCalls = opts.maxToolCallsPerTurn ?? DEFAULTS.maxToolCallsPerTurn;
  const emit = (ev) => { try { opts.onEvent?.(ev); } catch (err) { console.warn('Ajan olay dinleyicisi', err); } };
  const messages = structuredClone(opts.messages || []);
  const specs = tools.specs(opts.toolFilter || {});
  const allowed = new Set(specs.map((s) => s.name));
  const view = opts.view || (doc ? makeDocView(doc, { vars: opts.vars }) : null);
  const usage = { input_tokens: 0, output_tokens: 0 };
  const created = [];
  let turns = 0;
  const finish = (status, extra = {}) => {
    const last = [...messages].reverse().find((m) => m.role === 'assistant');
    const out = { status, messages, turns, usage: { ...usage }, proposals: created.map((p) => p.id), text: last ? textOf(last.content) : '', ...extra };
    emit({ type: 'done', status, result: out });
    return out;
  };
  const cancelTurn = (turnProposals, mark) => {
    for (const p of turnProposals) proposals?.cancel(p.id, t('Ajan turu iptal edildi'));
    messages.length = mark;
    return finish('cancelled');
  };

  while (true) {
    if (aborted(signal)) return finish('cancelled');
    if (turns >= maxTurns) return finish('max_turns');
    const budget = opts.budget?.maxTokens;
    if (budget && usage.input_tokens + usage.output_tokens >= budget) return finish('budget');
    turns++;
    const mark = messages.length;
    emit({ type: 'turn_start', turn: turns });
    let reply;
    try {
      reply = await guard(provider.complete({ system: opts.system || '', messages: structuredClone(messages), tools: specs, maxTokens: opts.maxTokens ?? DEFAULTS.maxTokens }, { signal, onEvent: emit }), { signal });
    } catch (err) {
      if (aborted(signal) || err?.name === 'AbortError' || err?.code === 'cancelled') { messages.length = mark; return finish('cancelled'); }
      return finish('error', { error: { message: err?.message || String(err), code: err?.code || 'unknown', status: err?.status } });
    }
    if (aborted(signal)) { messages.length = mark; return finish('cancelled'); }
    if (reply?.usage) { usage.input_tokens += Number(reply.usage.input_tokens) || 0; usage.output_tokens += Number(reply.usage.output_tokens) || 0; }
    let content = normalizeAssistant(reply?.content);
    const stop = reply?.stop || 'end_turn';
    if (stop === 'max_tokens' || stop === 'refusal') {
      content = content.filter((b) => b.type !== 'tool_use'); // yarım / reddedilmiş araç çağrısı geçmişe girmez
      if (content.length) messages.push({ role: 'assistant', content });
      emit({ type: 'assistant', turn: turns, content, stop });
      return finish(stop);
    }
    const calls = content.filter((b) => b.type === 'tool_use');
    emit({ type: 'assistant', turn: turns, content, stop });
    if (!content.length) return finish('done', { text: '' }); // boş yanıt geçmişe yazılmaz (boş metin bloğu API'de geçersiz)
    messages.push({ role: 'assistant', content });
    if (!calls.length) return finish('done');

    const results = [];
    const turnProposals = [];
    const seen = new Set();
    for (let i = 0; i < calls.length; i++) {
      const c = calls[i];
      if (aborted(signal)) return cancelTurn(turnProposals, mark);
      if (!c.id || seen.has(c.id)) c.id = `${c.id || 'call'}_${turns}_${i}`; // kimliksiz / yinelenen çağrı
      seen.add(c.id);
      if (i >= maxCalls) {
        results.push({ type: 'tool_result', tool_use_id: c.id, content: t('Bu turda çok fazla araç çağrısı (en çok {n}); bu çağrı yürütülmedi', { n: maxCalls }), is_error: true });
        continue;
      }
      emit({ type: 'tool_start', turn: turns, id: c.id, name: c.name, input: c.input });
      let r;
      try {
        r = await executeToolCall(c, { tools, proposals, doc, view, signal, turn: turns, allowed, vars: opts.vars, currentLayer: opts.currentLayer, extra: opts.extra, verifyHash: opts.verifyHash });
      } catch (err) {
        if (aborted(signal) || err?.name === 'AbortError' || err?.code === 'cancelled') return cancelTurn(turnProposals, mark);
        r = { result: { type: 'tool_result', tool_use_id: c.id, content: t('Araç hatası: {msg}', { msg: err?.message || String(err) }), is_error: true } };
      }
      if (r.concurrentChange) emit({ type: 'doc_changed', turn: turns, id: c.id, name: c.name });
      if (r.violation) emit({ type: 'violation', turn: turns, id: c.id, name: c.name, reverted: !!r.reverted });
      if (r.proposal) { turnProposals.push(r.proposal); created.push(r.proposal); emit({ type: 'proposal', turn: turns, proposal: r.proposal }); }
      results.push(r.result);
      emit({ type: 'tool_result', turn: turns, id: c.id, name: c.name, is_error: !!r.result.is_error, content: r.result.content });
    }
    if (aborted(signal)) return cancelTurn(turnProposals, mark);
    messages.push({ role: 'user', content: results });
  }
}

/**
 * Kullanıcı iletisi oluşturur; bekleyen karar geri bildirimleri (onay / ret gerekçesi) metnin başına eklenir.
 * decided: proposals.js öneri kayıtları (ör. son turdan beri karara bağlananlar)
 */
export function userMessage(text, { decided = [], context = '' } = {}) {
  const parts = [];
  if (context) parts.push({ type: 'text', text: context });
  const fb = decided.map(proposalFeedback).filter(Boolean);
  if (fb.length) parts.push({ type: 'text', text: fb.join('\n') });
  if (text) parts.push({ type: 'text', text: String(text) });
  // boş metin bloğu geçmişe girmez (sağlayıcı sözleşmesi)
  return { role: 'user', content: parts.length ? parts : [{ type: 'text', text: t('(Kullanıcı metin girmedi)') }] };
}
