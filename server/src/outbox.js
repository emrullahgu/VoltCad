// Diğer VoltCAD hizmetlerine giden kalıcı iş kutusu (outbox): hesap silme ve ekipten çıkarma, depo ya da ödeme hizmeti o an
// kapalı olsa da kaybolmaz. İş, onu doğuran değişiklikle AYNI anlık görüntüye yazılır (server/src/store.js 'outbox' tablosu);
// teslim edilene kadar artan aralıkla yinelenir ve kendiliğinden düşürülmez. Alıcı uçlar yinelenebilir (idempotent) olmalıdır.
//
// Kayıt: {id, kind, payload, attempts, createdAt, nextAt, lastError}. payload yalnız kimlik taşır (ad, e-posta yok); teslimden
// sonra silinir (KVKK md. 7: silinen hesabın kimliği yalnız silme tamamlanana kadar durur).
import { newId, MINUTE, HOUR } from './util.js';

const MAX_WAIT = 6 * HOUR;
/** Bu kadar başarısız denemeden sonra (yaklaşık bir gün) denetime bir kez uyarı yazılır; deneme sürer */
const ALERT_AFTER = 10;
export const retryDelay = (attempts) => Math.min(MAX_WAIT, MINUTE * 2 ** Math.min(attempts - 1, 12));

/** handlers: {iş türü: async (payload) → void}; hata fırlatırsa iş kutuda kalır. İşleyicisi olmayan tür kutuya alınmaz. */
export function createOutbox(ctx, handlers = {}) {
  let running = null;
  const due = () => ctx.store.all('outbox').filter((j) => j.nextAt <= ctx.now()).sort((a, b) => a.createdAt - b.createdAt);

  /** İşi kutuya koy (çağıran değişikliğiyle birlikte persist eder) ve arka planda hemen dene. Dönüş: iş ya da null (hizmet bağlı değil) */
  function add(kind, payload) {
    if (!handlers[kind]) return null;
    const id = newId('o_');
    const job = ctx.store.put('outbox', id, { id, kind, payload, attempts: 0, createdAt: ctx.now(), nextAt: ctx.now(), lastError: null });
    queueMicrotask(() => { flush().catch((err) => ctx.log('[iş kutusu]', err?.message || err)); });
    return job;
  }

  async function deliver(job) {
    const h = handlers[job.kind];
    if (!h) return; // hizmet yapılandırmadan çıkarılmış: iş kaybolmaz, yeniden bağlanınca gider
    try {
      await h(job.payload);
      ctx.store.del('outbox', job.id);
      ctx.audit.append('outbox.delivered', { details: { kind: job.kind, attempts: job.attempts + 1 } });
    } catch (err) {
      job.attempts++;
      job.lastError = String(err?.message || err).slice(0, 200);
      job.nextAt = ctx.now() + retryDelay(job.attempts);
      ctx.log('[iş kutusu]', job.kind, `deneme ${job.attempts}:`, job.lastError);
      if (job.attempts === ALERT_AFTER) ctx.audit.append('outbox.stuck', { details: { kind: job.kind, attempts: job.attempts } });
    }
    ctx.store.persist(ctx.audit);
  }

  /** Zamanı gelen işleri sırayla gönder. Aynı anda tek tur; sürerken eklenen iş turun sonunda yeniden bakılarak alınır. */
  function flush() {
    return (running ||= (async () => {
      const tried = new Set();
      for (;;) {
        const job = due().find((j) => handlers[j.kind] && !tried.has(j.id));
        if (!job) return;
        tried.add(job.id);
        await deliver(job);
      }
    })().finally(() => { running = null; }));
  }

  return {
    add, flush,
    register(kind, fn) { handlers[kind] = fn; },
    pending: () => ctx.store.all('outbox').map((j) => ({ ...j })),
    /** Kutu boşalana ya da bekleyen iş kalmayana kadar (testler, düzgün kapanış) */
    async idle() { await Promise.resolve(); while (running) await running; },
  };
}
