// Ajan paneli — sohbet oturumu durum makinesi ve maliyet sayacı (saf mantık, DOM yok). Ayrıntı: docs/features/agent.md
// Arayüz: src/ext/agent.js (AJAN / AI / ASISTAN) · Döngü: src/agent/loop.js · Öneriler: src/agent/proposals.js
//
// Durumlar (PANEL_STATES):
//   idle       hazır; kullanıcı ileti yazabilir
//   streaming  model yanıtı bekleniyor / akıyor
//   tool       araç çalışıyor
//   proposal   ajan bitti, kullanıcı kararı bekleyen öneri var (Uygula / Reddet)
//   error      sağlayıcı hatası (yeni ileti ya da "Kapat" ile çıkılır)
// Geçişler nextState() tablosundadır. Akış → araç → öneri → uygula/reddet → geri al yolu testle sınanır.
//
// Güvenlik ilkeleri (agent-core ile aynı):
//   * Öneri yalnız kullanıcı "Uygula"ya basınca applyProposal(…, {approved: true}) ile uygulanır: tek geri alma adımı,
//     işlem günlüğünde cmd='AGENT'. Ajan çalışırken karar verilemez (sonraki araçlar eski belgeyle çalışmasın).
//   * İptal: döngü yarım turu geçmişten atar ve o turun önerilerini 'cancelled' yapar; bekleyen yarım öneri kalmaz.
//   * Karar (uygula / reddet gerekçesi / geri al / bayatlama) bir sonraki kullanıcı iletisinin başında modele döner.
//   * Sağlayıcıyı çağıran taraf getProvider() verir; uygulamada bu agentPrivacy().provider(id)'dir (gizleme + KVKK
//     rızası + gönderim önizlemesi + denetim kaydı). Bu modül ağa doğrudan çıkmaz.
//
// Maliyet: ücret tablosu koda GÖMÜLMEZ (K-A10). Kullanıcı kendi tablosunu girer (normalizePricing); tablo yoksa yalnız
// token sayılır ve maliyet "bilinmiyor" gösterilir.
import { runAgent as coreRunAgent } from '../agent/loop.js';
import { applyProposal, proposalFeedback } from '../agent/proposals.js';
import { t } from '../i18n.js';

export const PANEL_STATES = Object.freeze(['idle', 'streaming', 'tool', 'proposal', 'error']);

const TABLE = Object.freeze({
  idle: { send: 'streaming', undo: 'idle', dismiss: 'idle', decide: 'idle' },
  streaming: { delta: 'streaming', tool: 'tool', done: 'idle', done_pending: 'proposal', error: 'error', cancel: 'idle' },
  tool: { tool_done: 'streaming', tool: 'tool', done: 'idle', done_pending: 'proposal', error: 'error', cancel: 'idle' },
  proposal: { send: 'streaming', decide: 'proposal', undo: 'proposal', dismiss: 'proposal' },
  error: { send: 'streaming', dismiss: 'idle', undo: 'error', decide: 'error' },
});

/**
 * Durum geçişi. event: 'send' | 'delta' | 'tool' | 'tool_done' | 'done' | 'done_pending' | 'error' | 'cancel' |
 * 'decide' (ctx.remaining: bekleyen öneri sayısı) | 'undo' | 'dismiss'. Geçersiz geçişte null.
 */
export function nextState(state, event, ctx = {}) {
  const row = TABLE[state];
  if (!row || !(event in row)) return null;
  if (state === 'proposal' && event === 'decide') return (ctx.remaining ?? 0) > 0 ? 'proposal' : 'idle';
  if (state === 'proposal' && event === 'dismiss') return (ctx.remaining ?? 0) > 0 ? 'proposal' : 'idle';
  return row[event];
}
export const isBusy = (s) => s === 'streaming' || s === 'tool';

// ---------------------------------------------------------------- ücret tablosu ve sayaç
const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
/** Para birimi: simgeler ISO koduna çevrilir (₺→TRY, $→USD, €→EUR, £→GBP); sınır ve tablo aynı anahtarla karşılaştırılır */
const CURRENCY_SYMBOLS = Object.freeze({ '₺': 'TRY', TL: 'TRY', $: 'USD', '€': 'EUR', '£': 'GBP' });
export function normCurrency(c, def = 'USD') {
  const s = typeof c === 'string' ? c.trim().toUpperCase() : '';
  if (!s) return def;
  if (CURRENCY_SYMBOLS[s]) return CURRENCY_SYMBOLS[s];
  return /^[A-Z]{3}$/.test(s) ? s : null;
}
const num = (v) => { const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v); return Number.isFinite(n) && n >= 0 ? n : null; };

/**
 * Kullanıcının ücret tablosunu doğrular. Girdi: dizi ya da JSON dizgisi;
 * satır: {provider?: 'kimlik' | '*', model: 'tam-ad' | 'önek*', input: 1M girdi token fiyatı, output: 1M çıktı token fiyatı, currency?}
 * Dönüş: {items, errors: [dizgi]} (hatalı satırlar atlanır)
 */
export function normalizePricing(input) {
  let list = input;
  const errors = [];
  if (typeof input === 'string') {
    if (!input.trim()) return { items: [], errors };
    try { list = JSON.parse(input); } catch (e) { return { items: [], errors: [t('Ücret tablosu JSON olarak okunamadı: {msg}', { msg: e.message })] }; }
  }
  if (isObj(list) && Array.isArray(list.items)) list = list.items;
  if (!Array.isArray(list)) return { items: [], errors: list == null ? errors : [t('Ücret tablosu bir dizi olmalı')] };
  const items = [];
  list.forEach((r, i) => {
    if (!isObj(r)) { errors.push(t('Satır {n}: nesne olmalı', { n: i + 1 })); return; }
    const model = typeof r.model === 'string' ? r.model.trim() : '';
    const inp = num(r.input), out = num(r.output);
    if (!model) { errors.push(t('Satır {n}: model adı gerekli', { n: i + 1 })); return; }
    if (inp == null || out == null) { errors.push(t('Satır {n}: girdi ve çıktı fiyatı sıfır ya da pozitif sayı olmalı', { n: i + 1 })); return; }
    const provider = typeof r.provider === 'string' && r.provider.trim() ? r.provider.trim() : '*';
    const currency = normCurrency(r.currency);
    if (!currency) { errors.push(t('Satır {n}: para birimi üç harfli ISO kodu (TRY, USD, EUR…) ya da ₺ $ € £ olmalı', { n: i + 1 })); return; }
    items.push({ provider, model: model.slice(0, 200), input: inp, output: out, currency });
  });
  return { items, errors };
}

/** Sağlayıcı + model için ücret satırı: tam ad önekten, sağlayıcıya özgü satır '*'dan önce gelir. Yoksa null. */
export function priceFor(items, { provider = '', model = '' } = {}) {
  let best = null, bestScore = -1;
  for (const r of items || []) {
    if (r.provider !== '*' && r.provider !== provider) continue;
    let score;
    if (r.model === model) score = 2000;
    else if (r.model.endsWith('*') && String(model).startsWith(r.model.slice(0, -1))) score = 1000 + r.model.length;
    else continue;
    if (r.provider !== '*') score += 5000;
    if (score > bestScore) { best = r; bestScore = score; }
  }
  return best;
}

/** Token kullanımının tutarı (ücret satırı yoksa null). Fiyatlar 1 milyon token başınadır. */
export function costOf(usage, price) {
  if (!price) return null;
  const i = Number(usage?.input_tokens) || 0, o = Number(usage?.output_tokens) || 0;
  return (i * price.input + o * price.output) / 1e6;
}

/** Oturum maliyet sayacı. opts: {pricing: normalizePricing().items} */
export function createCostMeter({ pricing = [] } = {}) {
  let items = Array.isArray(pricing) ? pricing.slice() : [];
  let tokens = { input_tokens: 0, output_tokens: 0 };
  let amounts = {};        // para birimi → tutar
  let unpriced = { input_tokens: 0, output_tokens: 0 };
  let last = null;
  return {
    setPricing(list) { items = Array.isArray(list) ? list.slice() : []; },
    get pricing() { return items.slice(); },
    /** Bir çalıştırmanın kullanımını ekler; dönüş: {usage, cost, currency} (cost null: ücret satırı yok) */
    add(usage, who = {}) {
      const u = { input_tokens: Number(usage?.input_tokens) || 0, output_tokens: Number(usage?.output_tokens) || 0 };
      tokens = { input_tokens: tokens.input_tokens + u.input_tokens, output_tokens: tokens.output_tokens + u.output_tokens };
      const p = priceFor(items, who);
      const c = costOf(u, p);
      if (c == null) unpriced = { input_tokens: unpriced.input_tokens + u.input_tokens, output_tokens: unpriced.output_tokens + u.output_tokens };
      else amounts[p.currency] = (amounts[p.currency] || 0) + c;
      last = { usage: u, cost: c, currency: p ? p.currency : null, provider: who.provider || '', model: who.model || '' };
      return last;
    },
    total() {
      return {
        input_tokens: tokens.input_tokens, output_tokens: tokens.output_tokens, tokens: tokens.input_tokens + tokens.output_tokens,
        amounts: { ...amounts }, unpricedTokens: unpriced.input_tokens + unpriced.output_tokens,
      };
    },
    get last() { return last; },
    reset() { tokens = { input_tokens: 0, output_tokens: 0 }; amounts = {}; unpriced = { input_tokens: 0, output_tokens: 0 }; last = null; },
  };
}

/**
 * Gönderim öncesi bütçe denetimi. limits: {maxSessionTokens?: n (0/boş: sınırsız), maxCost?: {amount, currency}}
 * Dönüş: '' (gönderilebilir) ya da kullanıcıya gösterilecek gerekçe.
 */
export function budgetBlock(meter, limits = {}) {
  const tot = meter.total();
  const mt = Number(limits.maxSessionTokens) || 0;
  if (mt > 0 && tot.tokens >= mt) return t('Oturum token sınırına ulaşıldı ({used} / {max}). Yeni sohbet başlatın ya da sınırı ayarlardan yükseltin.', { used: tot.tokens, max: mt });
  const mc = limits.maxCost;
  if (mc && Number(mc.amount) > 0) {
    const cur = normCurrency(mc.currency) || String(mc.currency).toUpperCase();
    const spent = tot.amounts[cur] || 0;
    if (spent >= Number(mc.amount)) return t('Oturum harcama sınırına ulaşıldı ({spent} / {max} {cur}).', { spent: spent.toFixed(4), max: Number(mc.amount), cur });
  }
  return '';
}

// ---------------------------------------------------------------- oturum
const textOf = (blocks) => (Array.isArray(blocks) ? blocks.filter((b) => b?.type === 'text').map((b) => b.text).join('') : '');
const CANCEL_CODES = new Set(['cancelled', 'CANCELLED', 'NO_CONSENT']);

/** Kararın modele dönen metni (geri alınan öneri ayrıca bildirilir) */
export function decisionFeedback(p) {
  if (!p) return '';
  if (p.status === 'applied' && p.undone) return t('Kullanıcı {id} önerisini ("{label}") uyguladı, sonra geri aldı; çizim önerinin öncesindeki hâlindedir.', { id: p.id, label: p.label });
  return proposalFeedback(p);
}

/**
 * Sohbet oturumu.
 * opts: {
 *   getProvider: () => sağlayıcı | null (uygulamada agentPrivacy().provider(id)),
 *   providerInfo?: () => ({provider: kimlik, model}) (maliyet satırı seçimi),
 *   tools (araç kaydı), proposals (öneri deposu), getDoc: () => belge,
 *   system?: () => dizgi, context?: (doc) => dizgi (çizim özeti bloğu; değişmedikçe yeniden gönderilmez),
 *   toolFilter?: () => {kinds?, names?}, makeView?: (doc) => görünüm, getVars?: (doc) => değişken bağdaştırıcısı,
 *   getCurrentLayer?: () => ad, maxTurns?: n | () => n, budget?: () => ({maxTokens}) (çalıştırma başına), limits?: () => budgetBlock sınırları,
 *   meter? (createCostMeter), runAgent? (testler), extra?: () => araç bağlamı,
 *   blocked?: () => '' | gerekçe (doluysa gönderim / uygulama / geri alma reddedilir; uygulamada inceleme modu)
 * }
 * Sınırlar (limits) sohbet başınadır: "Yeni sohbet" sayacı sıfırlar. Yeni sohbetten önce başlamış çalıştırmanın
 * kullanımı bittiğinde yine sayılır (sağlayıcı faturalamıştır) ve yeni sohbetin sayacına eklenir.
 */
export function createAgentSession(opts = {}) {
  const run = opts.runAgent || coreRunAgent;
  const meter = opts.meter || createCostMeter();
  const store = opts.proposals;
  if (!store) throw new Error(t('Öneri deposu yok'));
  const S = { status: 'idle', transcript: [], live: '', error: null, trace: ['idle'], cancelling: false, runs: 0 };
  let history = [];
  let decided = [];           // son iletiden beri karara bağlanan öneriler (sonraki iletiyle modele döner)
  let lastContext = '';
  let abort = null;
  let running = null;
  const mine = new Set();     // bu oturumun açtığı öneriler
  const steps = new Map();    // uygulanan öneri → belgenin geri alma adımı (geri al denetimi)
  const listeners = new Set();
  let seq = 0;
  let gen = 0;                // yeni sohbette artar; süren çalıştırmanın sonucu eski sohbete aittir

  const blockedReason = () => { try { return String(opts.blocked?.() || ''); } catch { return ''; } };
  /**
   * Uygulanan önerilerin geri alınmış / yeniden uygulanmış oluşunu belgeden çıkarır: adım yineleme yığınındaysa geri
   * alınmış, geri alma yığınındaysa uygulanmıştır (Ctrl+Z / Ctrl+Y da sayılır). İkisinde de yoksa (yeni değişiklik
   * yineleme yığınını sildi ya da adım bellek sınırıyla atıldı) son bilinen durum korunur. Değişen öneri modele bildirilir.
   */
  function syncUndo() {
    const doc = opts.getDoc?.() || null;
    if (!doc?.undoStack || !steps.size) return false;
    let changed = false;
    for (const [id, step] of steps) {
      const p = store.get(id);
      if (!p || p.status !== 'applied') continue;
      const undone = doc.redoStack?.includes(step) ? true : doc.undoStack.includes(step) ? false : !!p.undone;
      if (undone !== !!p.undone) { p.undone = undone; queueDecided(p); changed = true; }
    }
    return changed;
  }
  const notify = () => { for (const fn of [...listeners]) { try { fn(api); } catch (err) { console.warn('Ajan paneli dinleyicisi', err); } } };
  const go = (ev, ctx) => {
    const n = nextState(S.status, ev, ctx);
    if (n && n !== S.status) { S.status = n; S.trace.push(n); }
    return !!n;
  };
  const push = (entry) => { const e = { n: ++seq, ...entry }; S.transcript.push(e); return e; };
  const notice = (text, level = 'info') => push({ kind: 'notice', level, text });
  const pendingMine = () => store.pending().filter((p) => mine.has(p.id));
  const queueDecided = (p) => { if (p && !decided.includes(p)) decided.push(p); };

  function buildMessage(text, context) {
    const parts = [];
    if (context) parts.push({ type: 'text', text: context });
    const fb = decided.map(decisionFeedback).filter(Boolean);
    if (fb.length) parts.push({ type: 'text', text: fb.join('\n') });
    if (text) parts.push({ type: 'text', text: String(text) });
    return { role: 'user', content: parts.length ? parts : [{ type: 'text', text: t('(Kullanıcı metin girmedi)') }] };
  }

  async function send(text) {
    const msg = String(text ?? '').trim();
    if (isBusy(S.status) || running) return { ok: false, reason: t('Ajan hâlâ çalışıyor; bitmesini bekleyin ya da durdurun') };
    if (!msg) return { ok: false, reason: t('İleti boş') };
    const blk = blockedReason();
    if (blk) { notice(blk, 'error'); notify(); return { ok: false, reason: 'blocked' }; }
    const provider = opts.getProvider?.() || null;
    if (!provider) { notice(t('Etkin yapay zekâ sağlayıcısı yok. AJANSAGLAYICI komutuyla bir sağlayıcı ekleyin.'), 'error'); notify(); return { ok: false, reason: 'no_provider' }; }
    const block = budgetBlock(meter, opts.limits?.() || {});
    if (block) { notice(block, 'error'); notify(); return { ok: false, reason: 'budget' }; }
    const doc = opts.getDoc?.() || null;
    let context = '';
    try { context = doc && opts.context ? String(opts.context(doc) || '') : ''; } catch (err) { console.warn('Ajan bağlamı', err); }
    const sendContext = context && context !== lastContext ? context : '';
    syncUndo();
    const message = buildMessage(msg, sendContext);
    const base = history.slice();
    const sentDecided = decided.slice();
    // gönderilen geri bildirimler yalnız ileti geçmişe girince düşülür; çalışma sırasında eklenenler (bayatlama) korunur
    const consumed = () => { decided = decided.filter((p) => !sentDecided.includes(p)); };
    const myGen = gen;
    push({ kind: 'user', text: msg });
    S.error = null; S.live = ''; S.cancelling = false; S.runs++;
    go('send');
    notify();
    abort = new AbortController();
    const tools = new Map();
    const onEvent = (ev) => {
      if (!ev || typeof ev !== 'object' || gen !== myGen) return;
      switch (ev.type) {
        case 'text_delta': S.live += String(ev.text || ''); go('delta'); break;
        case 'assistant': {
          const txt = textOf(ev.content);
          S.live = '';
          if (txt.trim()) push({ kind: 'assistant', text: txt, stop: ev.stop });
          break;
        }
        case 'tool_start': tools.set(ev.id, push({ kind: 'tool', id: ev.id, name: ev.name, status: 'running', input: ev.input })); go('tool'); break;
        case 'tool_result': {
          const e = tools.get(ev.id);
          if (e) { e.status = ev.is_error ? 'error' : 'ok'; e.result = String(ev.content ?? '').slice(0, 400); }
          go('tool_done');
          break;
        }
        case 'proposal': if (ev.proposal) { mine.add(ev.proposal.id); push({ kind: 'proposal', id: ev.proposal.id }); } break;
        case 'violation': notice(t('Bir ajan aracı çizimi doğrudan değiştirmeye çalıştı; {what}.', { what: ev.reverted ? t('değişiklik geri alındı') : t('değişiklik geri alınamadı') }), 'error'); break;
        case 'doc_changed': notice(t('Araç çalışırken çizim değişti; sonuçlar eski çizime göre olabilir.'), 'warn'); break;
        default: break;
      }
      notify();
    };
    let r;
    const body = {
      provider, tools: opts.tools, proposals: store, doc, messages: [...base, message],
      system: opts.system ? opts.system() : '', maxTurns: typeof opts.maxTurns === 'function' ? opts.maxTurns() : opts.maxTurns, signal: abort.signal, onEvent,
      budget: opts.budget ? opts.budget() : undefined, toolFilter: opts.toolFilter ? opts.toolFilter() : undefined,
      view: doc && opts.makeView ? opts.makeView(doc) : undefined, vars: doc && opts.getVars ? opts.getVars(doc) : undefined,
      currentLayer: opts.getCurrentLayer ? opts.getCurrentLayer() : undefined, extra: opts.extra ? opts.extra() : undefined,
    };
    running = (async () => { try { return await run(body); } catch (err) { return { status: 'error', messages: body.messages, usage: null, error: { message: err?.message || String(err), code: err?.code || 'unknown' } }; } })();
    try { r = await running; } finally { running = null; abort = null; }
    // kullanım her durumda sayılır: sağlayıcı tamamlanan turları faturalamıştır (yeni sohbet başlatıldıysa yeni sayaca)
    if (r?.usage) {
      const who = opts.providerInfo ? opts.providerInfo() : { provider: provider.id || '', model: provider.model || '' };
      meter.add(r.usage, who);
    }
    if (gen !== myGen) { notify(); return { ok: false, status: 'reset', result: r, kept: false }; } // bu arada yeni sohbet başlatıldı: eski sonuç atılır
    // yarım akış metni geçmişe girmez (iptal / hata); tamamlanmışsa 'assistant' olayıyla zaten yazıldı
    if (S.live.trim()) push({ kind: 'assistant', text: S.live, partial: true });
    S.live = '';
    const progressed = Array.isArray(r?.messages) && r.messages.length > base.length + 1;
    const status = r?.status || 'error';
    const userCancelled = status === 'cancelled' || (status === 'error' && CANCEL_CODES.has(r?.error?.code));
    if (status === 'error' && !userCancelled) {
      // ağ / sağlayıcı hatası: ilerleme varsa geçmiş korunur, yoksa ileti geri çekilir
      if (progressed) { history = r.messages; consumed(); lastContext = context || lastContext; }
      S.error = r?.error || { message: t('Bilinmeyen hata') };
      notice(t('Sağlayıcı hatası: {msg}', { msg: S.error.message }), 'error');
      go('error');
    } else if (userCancelled) {
      if (progressed) { history = r.messages; consumed(); lastContext = context || lastContext; }
      notice(status === 'cancelled' ? t('Durduruldu. Yarım kalan tur ve önerileri atıldı.') : t('Gönderim iptal edildi; sağlayıcıya veri gönderilmedi.'), 'warn');
      go('cancel');
    } else {
      history = Array.isArray(r.messages) ? r.messages : [...base, message];
      consumed(); lastContext = context || lastContext;
      if (status === 'max_turns') notice(t('Tur sınırına ulaşıldı; ajan durdu. Devam etmesi için yeni bir ileti yazın.'), 'warn');
      else if (status === 'budget') notice(t('Bu istek için token bütçesi doldu; ajan durdu.'), 'warn');
      else if (status === 'max_tokens') notice(t('Yanıt uzunluk sınırında kesildi.'), 'warn');
      else if (status === 'refusal') notice(t('Model isteği yanıtlamayı reddetti.'), 'warn');
      go(pendingMine().length ? 'done_pending' : 'done');
    }
    // iptal/hata durumunda bekleyen öneri yoksa 'proposal' durumuna geçilmez; varsa kullanıcı karar verebilsin
    if (S.status === 'idle' && pendingMine().length) { S.status = 'proposal'; S.trace.push('proposal'); }
    S.cancelling = false;
    notify();
    return { ok: status === 'done', status, result: r, kept: history.length > base.length };
  }

  function cancel() {
    if (!abort) return false;
    S.cancelling = true;
    try { abort.abort(); } catch { /* yok */ }
    notify();
    return true;
  }

  function decide(p) {
    queueDecided(p);
    go('decide', { remaining: pendingMine().length });
    notify();
  }

  /** Kullanıcı "Uygula"ya bastı: tek geri alma adımı (günlükte cmd='AGENT') */
  function apply(id) {
    if (isBusy(S.status) || running) return { ok: false, reason: t('Ajan çalışırken öneri uygulanamaz; bitmesini bekleyin ya da durdurun') };
    const blk = blockedReason();
    if (blk) return { ok: false, reason: blk };
    const doc = opts.getDoc?.() || null;
    const topBefore = doc?.undoStack ? doc.undoStack[doc.undoStack.length - 1] : undefined;
    let r = applyProposal(store, id, doc, { approved: true, vars: doc && opts.getVars ? opts.getVars(doc) : undefined, currentLayer: opts.getCurrentLayer ? opts.getCurrentLayer() : undefined });
    const p = store.get(id);
    if (r.ok) {
      const top = doc?.undoStack ? doc.undoStack[doc.undoStack.length - 1] : undefined;
      if (top && top !== topBefore) steps.set(id, top);
      else {
        // belge değişikliği kabul etmedi (ör. salt okunur koruma commit'i engelledi): yeni geri alma adımı yok.
        // Öneri uygulanmış sayılmaz, "uygulandı" geri bildirimi gitmez, başka bir adım bu öneriye bağlanmaz.
        if (p) { p.status = 'pending'; delete p.applied; p.decidedAt = null; store._mark?.(p, 'revert'); }
        r = { ok: false, reason: t('Öneri uygulanamadı: çizim değişikliği kabul edilmedi (salt okunur olabilir)') };
      }
    }
    if (r.ok || p?.status === 'stale') decide(p);
    if (!r.ok) { notice(r.reason || t('Öneri uygulanamadı'), 'error'); notify(); }
    return r;
  }

  /** Kullanıcı "Reddet" dedi; gerekçe bir sonraki iletiyle modele döner */
  function reject(id, reason = '') {
    if (isBusy(S.status) || running) return { ok: false, reason: t('Ajan çalışırken karar verilemez; bitmesini bekleyin ya da durdurun') };
    const p = store.reject(id, reason);
    if (!p) return { ok: false, reason: t('Öneri artık beklemede değil') };
    decide(p);
    return { ok: true, proposal: p };
  }

  /** Uygulanan öneri geri alınabilir mi: adımı geri alma yığınının en üstünde olmalı */
  function canUndo(id) {
    syncUndo();
    const p = store.get(id);
    const doc = opts.getDoc?.() || null;
    if (!p || p.status !== 'applied' || p.undone || !p.applied || !doc?.undoStack) return false;
    const top = doc.undoStack[doc.undoStack.length - 1];
    if (steps.has(id)) return !!top && top === steps.get(id);
    return doc.undoStack.length === p.applied.undoDepth && (top?.label ?? null) === p.applied.label;
  }
  /** Uygulanan öneriyi geri alır (belgenin geri al işlemiyle; yineleme yığınına düşer) */
  function undo(id) {
    if (isBusy(S.status) || running) return { ok: false, reason: t('Ajan çalışırken geri alınamaz') };
    const blk = blockedReason();
    if (blk) return { ok: false, reason: blk };
    if (!canUndo(id)) return { ok: false, reason: t('Bu öneri geri alınamaz: sonrasında başka değişiklik yapıldı. Geri al (Ctrl+Z) ile adım adım dönebilirsiniz.') };
    const doc = opts.getDoc();
    if (doc.undo() == null) return { ok: false, reason: t('Geri alınamadı') };
    const p = store.get(id);
    p.undone = true;
    queueDecided(p);
    go('undo');
    notify();
    return { ok: true, proposal: p };
  }

  /** Belge değişti: dokunduğu hedefler değişen bekleyen öneriler bayatlar (karar olarak modele döner) */
  function refresh() {
    const doc = opts.getDoc?.() || null;
    if (!doc) return [];
    const st = store.refresh(doc, { vars: opts.getVars ? opts.getVars(doc) : undefined }).filter((p) => mine.has(p.id));
    if (st.length) { for (const p of st) queueDecided(p); if (S.status === 'proposal') go('decide', { remaining: pendingMine().length }); notify(); }
    return st;
  }

  /** Yeni sohbet: geçmiş, döküm ve sayaç sıfırlanır; bu oturumun bekleyen önerileri iptal edilir */
  function reset() {
    gen++;
    cancel();
    store.cancelAll((p) => mine.has(p.id), t('Yeni sohbet başlatıldı'));
    history = []; decided = []; lastContext = ''; mine.clear(); steps.clear(); S.cancelling = false;
    S.transcript = []; S.live = ''; S.error = null; S.status = 'idle'; S.trace.push('idle');
    meter.reset();
    notify();
  }

  function dismiss() { go('dismiss', { remaining: pendingMine().length }); S.error = null; notify(); }

  const api = {
    send, cancel, apply, reject, undo, canUndo, refresh, reset, dismiss,
    /** Ctrl+Z / Ctrl+Y sonrası uygulanan önerilerin durumunu belgeyle eşitler; değişiklik varsa dinleyicilere bildirir */
    syncUndo() { const c = syncUndo(); if (c) notify(); return c; },
    get blocked() { return blockedReason(); },
    get status() { return S.status; },
    get busy() { return isBusy(S.status) || !!running; },
    get cancelling() { return S.cancelling; },
    get transcript() { return S.transcript; },
    get live() { return S.live; },
    get error() { return S.error; },
    get trace() { return S.trace.slice(); },
    get history() { return history; },
    get pendingFeedback() { return decided.slice(); },
    get meter() { return meter; },
    pending: () => pendingMine(),
    owns: (id) => mine.has(id),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  return api;
}
