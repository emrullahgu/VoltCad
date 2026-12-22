// e-Arşiv / e-Fatura bağdaştırıcısı — entegratörden bağımsız arayüz (VUK 509). Gerçek entegratör kimliği YOK.
//
// iyzico kayıtlı satıcı olmadığından TL satışlarında belgeyi VoltCAD'in şirketi düzenler. Alıcı GİB e-Fatura kayıtlı
// kullanıcısıysa e-Fatura, değilse e-Arşiv. Paddle satışlarında belgeyi Paddle (MoR) keser; VoltCAD burada belge
// düzenlemez (Paddle'a dönemsel hizmet ihracatı faturası mali müşavirle kurgulanır) [MALİ MÜŞAVİR].
//
// Bir entegratör (ör. iyzico ile uyumlu e-Arşiv sağlayıcısı) şu arayüzü uygular:
//   name                                  : string
//   isEInvoiceTaxpayer(taxId)             : Promise<boolean>   GİB kayıtlı kullanıcı sorgusu
//   issue(draft)                          : Promise<{ documentId, number, kind, issuedAt }>
//       draft.draftId ödeme başına SABİTTİR: aynı draftId ikinci kez gelirse (zaman aşımından sonraki yeniden deneme)
//       yeni belge kesilmez, ilk belge döner. issueRefund için de aynısı geçerlidir (iade başına sabit).
//   cancel(documentId, reason)            : Promise<{ ok:boolean }>
//   issueRefund(original, refundDraft)    : Promise<{ documentId, number, kind, issuedAt }>
// KVKK: alıcı bilgileri (TCKN/VKN, adres) yalnız belge düzenlenirken iletilir; ödeme deposunda yalnız belge kimliği,
// numarası ve türü tutulur. Yasal saklama (VUK, 10 yıl) entegratördedir.
import { BillingError, randomId } from '../util.js';
import { splitVat } from '../prices.js';

export const INVOICE_PROVIDER_METHODS = Object.freeze(['isEInvoiceTaxpayer', 'issue', 'cancel', 'issueRefund']);

export function assertInvoiceProvider(p) {
  if (!p || typeof p !== 'object' || typeof p.name !== 'string') throw new BillingError('E_INVOICE_PROVIDER', 'fatura sağlayıcısı geçersiz', { status: 500 });
  for (const m of INVOICE_PROVIDER_METHODS) if (typeof p[m] !== 'function') throw new BillingError('E_INVOICE_PROVIDER', `fatura sağlayıcısında ${m} yok`, { status: 500 });
  return p;
}

/** GİB'in bilinmeyen tüketici için kabul ettiği yer tutucu TCKN */
export const PLACEHOLDER_TCKN = '11111111111';

export function isValidTckn(s) {
  if (!/^[1-9]\d{10}$/.test(s)) return false;
  const d = [...s].map(Number);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  const d11 = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
  return d[9] === d10 && d[10] === d11;
}

export function isValidVkn(s) {
  if (!/^\d{10}$/.test(s)) return false;
  const d = [...s].map(Number);
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const t = (d[i] + 9 - i) % 10;
    let v = (t * 2 ** (9 - i)) % 9;
    if (t !== 0 && v === 0) v = 9;
    sum += v;
  }
  return (10 - (sum % 10)) % 10 === d[9];
}

/**
 * Alıcıyı denetler. Bireysel: TCKN (ya da yer tutucu); kurumsal: VKN + vergi dairesi.
 * @param {{ type:'individual'|'company', name:string, taxId?:string, taxOffice?:string, address?:string, city?:string, country?:string, email?:string }} buyer
 */
export function validateBuyer(buyer) {
  if (!buyer || typeof buyer !== 'object') throw new BillingError('E_BUYER', 'alıcı bilgisi yok');
  if (!buyer.name || String(buyer.name).trim().length < 2) throw new BillingError('E_BUYER', 'alıcı adı eksik');
  if (buyer.type === 'company') {
    if (!isValidVkn(String(buyer.taxId || ''))) throw new BillingError('E_BUYER', 'VKN geçersiz');
    if (!buyer.taxOffice) throw new BillingError('E_BUYER', 'vergi dairesi eksik');
  } else {
    const id = String(buyer.taxId || PLACEHOLDER_TCKN);
    if (id !== PLACEHOLDER_TCKN && !isValidTckn(id)) throw new BillingError('E_BUYER', 'TCKN geçersiz');
  }
  return true;
}

/**
 * Ödeme kaydından belge taslağı. TL tutarları KDV dahildir; net + KDV ayrılır (kuruş yuvarlaması net'te).
 * @param {{ payment:{ id:string, amount:number, currency:string, periodStart?:number, periodEnd?:number, paidAt?:number },
 *           sub:{ plan:string, interval:string, seats:number }, buyer:object, vatRate:number, kind:'e-fatura'|'e-arsiv' }} a
 */
export function buildInvoiceDraft({ payment, sub, buyer, vatRate, kind }) {
  validateBuyer(buyer);
  if (payment.currency !== 'TRY') throw new BillingError('E_INVOICE', 'yalnız TL satışlarında belge düzenlenir');
  const { net, vat, gross } = splitVat(payment.amount, vatRate);
  const label = `VoltCAD ${sub.plan} abonelik hizmeti (${sub.interval === 'yearly' ? 'yıllık' : 'aylık'})`;
  return {
    draftId: `inv_${payment.id}`,
    kind,
    scenario: kind === 'e-fatura' ? 'TEMELFATURA' : 'EARSIVFATURA',
    type: 'SATIS',
    currency: 'TRY',
    issueAt: payment.paidAt ?? null,
    servicePeriod: { start: payment.periodStart ?? null, end: payment.periodEnd ?? null },
    buyer: { ...buyer, taxId: buyer.type === 'company' ? buyer.taxId : (buyer.taxId || PLACEHOLDER_TCKN) },
    lines: [{ description: label, quantity: sub.seats || 1, unitNet: Math.round(net / (sub.seats || 1)), net, vatRate, vat, gross }],
    totals: { net, vat, gross },
    reference: { paymentId: payment.id },
    // Dijital hizmet, internet satışı: e-Arşivde "internet satışı" bilgisi zorunludur
    internetSale: kind === 'e-arsiv' ? { website: 'voltcad', paymentMethod: 'KREDIKARTI/BANKAKARTI', paymentAgent: 'iyzico', paidAt: payment.paidAt ?? null } : null,
  };
}

/** İade belgesi taslağı (e-Arşivde iptal ya da iade; e-Faturada alıcının iade faturası beklenir) [MALİ MÜŞAVİR] */
export function buildRefundDraft({ original, refund, vatRate }) {
  const { net, vat, gross } = splitVat(refund.amount, vatRate);
  return {
    draftId: `inv_r_${refund.id}`,
    kind: original.kind,
    type: 'IADE',
    currency: 'TRY',
    originalDocumentId: original.documentId,
    totals: { net, vat, gross },
    reference: { refundId: refund.id, paymentId: refund.paymentId },
  };
}

/**
 * Bellek içi sahte entegratör: testler ve yerel geliştirme için. Ağ yok, gerçek belge yok.
 * `eInvoiceTaxpayers` ile hangi VKN'lerin e-Fatura kullanıcısı sayılacağı verilir.
 */
export class MemoryInvoiceProvider {
  constructor({ eInvoiceTaxpayers = [] } = {}) {
    this.name = 'memory';
    this.taxpayers = new Set(eInvoiceTaxpayers);
    this.documents = new Map();
    this.seq = 0;
  }
  async isEInvoiceTaxpayer(taxId) { return this.taxpayers.has(String(taxId)); }
  #number(kind) {
    this.seq += 1;
    return `${kind === 'e-fatura' ? 'VCF' : 'VCA'}2026${String(this.seq).padStart(9, '0')}`;
  }
  #existing(draft) {
    for (const d of this.documents.values()) if (d.draft.draftId === draft.draftId) return { documentId: d.documentId, number: d.number, kind: d.kind, issuedAt: d.issuedAt };
    return null;
  }
  async issue(draft) {
    const prior = this.#existing(draft);
    if (prior) return prior;
    const doc = { documentId: randomId('doc_'), number: this.#number(draft.kind), kind: draft.kind, issuedAt: Date.now(), status: 'issued', draft };
    this.documents.set(doc.documentId, doc);
    return { documentId: doc.documentId, number: doc.number, kind: doc.kind, issuedAt: doc.issuedAt };
  }
  async cancel(documentId, reason) {
    const d = this.documents.get(documentId);
    if (!d) throw new BillingError('E_INVOICE', 'belge yok', { status: 404 });
    d.status = 'canceled';
    d.cancelReason = reason;
    return { ok: true };
  }
  async issueRefund(original, refundDraft) {
    const prior = this.#existing(refundDraft);
    if (prior) return prior;
    if (!this.documents.has(original.documentId)) throw new BillingError('E_INVOICE', 'özgün belge yok', { status: 404 });
    const doc = { documentId: randomId('doc_'), number: this.#number(original.kind), kind: original.kind, issuedAt: Date.now(), status: 'issued', draft: refundDraft };
    this.documents.set(doc.documentId, doc);
    return { documentId: doc.documentId, number: doc.number, kind: doc.kind, issuedAt: doc.issuedAt };
  }
}

/**
 * Belge kesme akışı: tür seçimi + taslak + sağlayıcı. Alıcı profili yoksa `pending_profile` döner; zamanlanmış iş (service.js runDueJobs)
 * yeniden dener.
 * @returns {Promise<{ status:'issued'|'pending_profile'|'skipped', documentId?, number?, kind? }>}
 */
export async function issueInvoiceForPayment({ provider, payment, sub, buyer, vatRate }) {
  if (payment.currency !== 'TRY' || payment.provider !== 'iyzico') return { status: 'skipped', reason: 'sağlayıcı kayıtlı satıcı ya da TL dışı' };
  if (!buyer) return { status: 'pending_profile' };
  const kind = buyer.type === 'company' && (await provider.isEInvoiceTaxpayer(buyer.taxId)) ? 'e-fatura' : 'e-arsiv';
  const draft = buildInvoiceDraft({ payment, sub, buyer, vatRate, kind });
  const r = await provider.issue(draft);
  return { status: 'issued', documentId: r.documentId, number: r.number, kind: r.kind };
}
