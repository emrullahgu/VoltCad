// Depo arayüzü ve iki uygulama: bellek (testler) ve JSON dosyası (yerel geliştirme). Üretimde aynı arayüzü uygulayan bir
// veritabanı bağdaştırıcısı (hesap sunucusunun veritabanı) kullanılır. Bütün yöntemler async (ileride DB için).
// Kayıtlar kopyalanarak verilir/alınır: çağıranın nesnesi depodaki kaydı sessizce değiştiremez.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const clone = (v) => (v === undefined ? undefined : structuredClone(v));

export class MemoryStore {
  constructor() {
    this.subs = new Map();
    this.payments = new Map();
    this.refunds = new Map();
    this.events = new Map();
    this.idem = new Map();
    this.outbox = [];
    this.audit = [];
  }
  _changed() {}

  async getSubscription(id) { return clone(this.subs.get(id)); }
  async saveSubscription(sub) { this.subs.set(sub.id, clone(sub)); this._changed(); return clone(sub); }
  async findSubscriptionByProviderId(provider, pid) {
    for (const s of this.subs.values()) if (s.provider === provider && s.providerSubscriptionId === pid) return clone(s);
    return undefined;
  }
  async findSubscriptionsByUser(userId) {
    return [...this.subs.values()].filter((s) => s.userId === userId).sort((a, b) => b.createdAt - a.createdAt).map(clone);
  }
  async listSubscriptions() { return [...this.subs.values()].map(clone); }

  async savePayment(p) { this.payments.set(p.id, clone(p)); this._changed(); return clone(p); }
  async getPayment(id) { return clone(this.payments.get(id)); }
  async findPaymentByProviderId(provider, pid) {
    for (const p of this.payments.values()) if (p.provider === provider && p.providerPaymentId === pid) return clone(p);
    return undefined;
  }
  async listPayments(subscriptionId) {
    return [...this.payments.values()].filter((p) => p.subscriptionId === subscriptionId).sort((a, b) => a.paidAt - b.paidAt).map(clone);
  }

  async saveRefund(r) { this.refunds.set(r.id, clone(r)); this._changed(); return clone(r); }
  async findRefundByProviderId(provider, pid) {
    for (const r of this.refunds.values()) if (r.provider === provider && r.providerRefundId === pid) return clone(r);
    return undefined;
  }
  async listRefunds(paymentId) { return [...this.refunds.values()].filter((r) => r.paymentId === paymentId).map(clone); }

  /** Olay anahtarını atomik olarak alır; daha önce alınmışsa false (tekrar). */
  async claimEvent(key, at) {
    if (this.events.has(key)) return false;
    this.events.set(key, { at, state: 'processing' });
    this._changed();
    return true;
  }
  async completeEvent(key, result) { const e = this.events.get(key); if (e) { e.state = 'done'; e.result = result; this._changed(); } }
  /** İşleme başarısız olduysa anahtar bırakılır: sağlayıcının yeniden denemesi işlenebilsin */
  async releaseEvent(key) { this.events.delete(key); this._changed(); }
  async getEvent(key) { return clone(this.events.get(key)); }
  async pruneEvents(before) {
    for (const [k, v] of this.events) if (v.at < before && v.state === 'done') this.events.delete(k);
    this._changed();
  }

  async getIdempotent(key) { return clone(this.idem.get(key)); }
  async putIdempotent(key, value) { this.idem.set(key, clone(value)); this._changed(); }

  async appendOutbox(msg) { this.outbox.push(clone(msg)); this._changed(); }
  async listOutbox() { return this.outbox.map(clone); }

  async appendAudit(entry) { this.audit.push(clone(entry)); this._changed(); }
  async listAudit() { return this.audit.map(clone); }
}

/** JSON dosyasına yazan depo (geçici dosya + rename ile atomik). Yalnız yerel geliştirme ve sandbox denemesi için. */
export class FileStore extends MemoryStore {
  constructor(path) {
    super();
    this.path = path;
    if (existsSync(path)) {
      const j = JSON.parse(readFileSync(path, 'utf8'));
      for (const [k, name] of [['subs', 'subs'], ['payments', 'payments'], ['refunds', 'refunds'], ['events', 'events'], ['idem', 'idem']]) {
        this[name] = new Map(Object.entries(j[k] || {}));
      }
      this.outbox = j.outbox || [];
      this.audit = j.audit || [];
    }
  }
  _changed() {
    const j = {
      schema: 'voltcad.billing-store/1',
      subs: Object.fromEntries(this.subs), payments: Object.fromEntries(this.payments), refunds: Object.fromEntries(this.refunds),
      events: Object.fromEntries(this.events), idem: Object.fromEntries(this.idem), outbox: this.outbox, audit: this.audit,
    };
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(j));
    renameSync(tmp, this.path);
  }
}
