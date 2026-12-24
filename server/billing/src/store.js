// Depo arayüzü ve iki uygulama: bellek (testler) ve JSON dosyası (yerel geliştirme). Üretimde aynı arayüzü uygulayan bir
// veritabanı bağdaştırıcısı (hesap sunucusunun veritabanı) kullanılır. Bütün yöntemler async (ileride DB için).
// Kayıtlar kopyalanarak verilir/alınır: çağıranın nesnesi depodaki kaydı sessizce değiştiremez.
import { readFileSync, existsSync } from 'node:fs';
import { randomId } from './util.js';
import { writeFileAtomic } from '../../src/atomicfile.js';

const clone = (v) => (v === undefined ? undefined : structuredClone(v));

export class MemoryStore {
  constructor() {
    this.subs = new Map();
    this.payments = new Map();
    this.refunds = new Map();
    this.events = new Map();
    this.idem = new Map();
    this.orders = new Map();
    this.outbox = [];
    this.audit = [];
    this.locks = new Map(); // kira kilitleri; dosyaya yazılmaz
  }
  _changed() {}

  /**
   * Süreli (kira) kilit: boştaysa ya da süresi dolmuşsa atomik alır ve bir belirteç döner, doluysa null.
   * Birden çok süreç aynı veritabanını kullanıyorsa bağdaştırıcı bunu tek deyimle (insert-if-absent / koşullu update) yapmalıdır.
   */
  async acquireLock(key, ttlMs) {
    const at = Date.now();
    const cur = this.locks.get(key);
    if (cur && cur.until > at) return null;
    const token = randomId('lk_');
    this.locks.set(key, { token, until: at + ttlMs });
    return token;
  }
  async releaseLock(key, token) { if (this.locks.get(key)?.token === token) this.locks.delete(key); }

  async getSubscription(id) { return clone(this.subs.get(id)); }
  async saveSubscription(sub) { this.subs.set(sub.id, clone(sub)); this._changed(); return clone(sub); }
  async findSubscriptionByProviderId(provider, pid) {
    for (const s of this.subs.values()) if (s.provider === provider && (s.providerSubscriptionId === pid || s.supersededProviderIds?.includes(pid))) return clone(s);
    return undefined;
  }
  async findSubscriptionsByUser(userId) {
    return [...this.subs.values()].filter((s) => s.userId === userId).sort((a, b) => b.createdAt - a.createdAt).map(clone);
  }
  async listSubscriptions() { return [...this.subs.values()].map(clone); }

  /** Sipariş: hazırlanan alanlar, onay kanıtı, ödeme sayfası. Onaylanmış sipariş sözleşme kaydıdır, silinmez. */
  async saveOrder(o) { this.orders.set(o.no, clone(o)); this._changed(); return clone(o); }
  async getOrder(no) { return clone(this.orders.get(no)); }
  async listOrdersByUser(userId) { return [...this.orders.values()].filter((o) => o.userId === userId).sort((a, b) => a.createdAt - b.createdAt).map(clone); }
  /** Bu andan sonra bu sağlayıcıda ödeme sayfası açılmış siparişler (dönüşü kaybolan ödemeyi arayan iş) */
  async listCheckouts(provider, since) { return [...this.orders.values()].filter((o) => o.checkout?.provider === provider && o.checkout.ref && o.checkout.at >= since).map(clone); }
  /** Onaylanmamış ve süresi geçmiş siparişler (alıcı adı / adresi gereksiz durmasın) */
  async pruneOrders(before) {
    let n = 0;
    for (const [no, o] of this.orders) if (o.status === 'draft' && o.expiresAt < before) { this.orders.delete(no); n++; }
    if (n) this._changed();
    return n;
  }

  async savePayment(p) { this.payments.set(p.id, clone(p)); this._changed(); return clone(p); }
  async getPayment(id) { return clone(this.payments.get(id)); }
  async findPaymentByProviderId(provider, pid) {
    for (const p of this.payments.values()) if (p.provider === provider && p.providerPaymentId === pid) return clone(p);
    return undefined;
  }
  /** Belgesi bu durumlardan birinde bekleyen ödemeler (yeniden deneme işi) */
  async listPaymentsByInvoiceStatus(statuses) {
    return [...this.payments.values()].filter((p) => p.invoice && statuses.includes(p.invoice.status)).sort((a, b) => a.paidAt - b.paidAt).map(clone);
  }
  async listPayments(subscriptionId) {
    return [...this.payments.values()].filter((p) => p.subscriptionId === subscriptionId).sort((a, b) => a.paidAt - b.paidAt).map(clone);
  }

  async getRefund(id) { return clone(this.refunds.get(id)); }
  async listRefundsByInvoiceStatus(statuses) {
    return [...this.refunds.values()].filter((r) => r.invoice && statuses.includes(r.invoice.status)).map(clone);
  }
  async saveRefund(r) { this.refunds.set(r.id, clone(r)); this._changed(); return clone(r); }
  async findRefundByProviderId(provider, pid) {
    for (const r of this.refunds.values()) if (r.provider === provider && r.providerRefundId === pid) return clone(r);
    return undefined;
  }
  async listRefunds(paymentId) { return [...this.refunds.values()].filter((r) => r.paymentId === paymentId).map(clone); }

  /**
   * Olay anahtarını atomik olarak alır; daha önce alınmışsa false (tekrar). leaseMs verilirse o süreden uzun 'processing' kalmış
   * kayıt (işlerken ölen süreç) yeniden alınır: olay kaybolmaz.
   */
  async claimEvent(key, at, leaseMs = Infinity) {
    const cur = this.events.get(key);
    if (cur && (cur.state !== 'processing' || at - cur.at < leaseMs)) return false;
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
  /** Anahtarı atomik olarak ayırır (insert-if-absent). Daha önce varsa false; dış çağrıdan ÖNCE kullanılır. */
  async claimIdempotent(key, value) {
    if (this.idem.has(key)) return false;
    this.idem.set(key, clone(value));
    this._changed();
    return true;
  }
  async releaseIdempotent(key) { this.idem.delete(key); this._changed(); }
  async putIdempotent(key, value) { this.idem.set(key, clone(value)); this._changed(); }

  async appendOutbox(msg) { this.outbox.push(clone(msg)); this._changed(); }
  async listOutbox() { return this.outbox.map(clone); }
  /** Teslim denemesinin sonucu (attempts, nextAt, lastError) */
  async updateOutbox(id, patch) { const m = this.outbox.find((x) => x.id === id); if (m) { Object.assign(m, clone(patch)); this._changed(); } }
  /** Teslim edilen ileti kutudan çıkar; kanıtı denetim kaydındadır */
  async removeOutbox(id) { this.outbox = this.outbox.filter((x) => x.id !== id); this._changed(); }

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
      for (const [k, name] of [['subs', 'subs'], ['payments', 'payments'], ['refunds', 'refunds'], ['events', 'events'], ['idem', 'idem'], ['orders', 'orders']]) {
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
      events: Object.fromEntries(this.events), idem: Object.fromEntries(this.idem), orders: Object.fromEntries(this.orders), outbox: this.outbox, audit: this.audit,
    };
    writeFileAtomic(this.path, JSON.stringify(j)); // alıcı adı ve adresi içerir: yalnız sahibi okur
  }
}
