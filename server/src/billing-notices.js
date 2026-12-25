// Ödeme bildirimlerinin e-postayla teslimi. Ödeme birimi iletileri kendi kutusuna yazar (billing store 'outbox'); burada metne
// dökülür ve hesap sunucusunun göndericisiyle yollanır. Hepsi işlem iletisidir (6563 sayılı Kanun: ticari ileti değildir, onay istemez).
// Teslim edilen ileti kutudan çıkar ve denetime yazılır; gönderilemeyen, artan aralıkla yinelenir (server/src/outbox.js ile aynı aralık).
// Hesabı silinmiş kullanıcıya ileti gönderilemez (adresi yoktur): kutudan çıkarılıp denetime yazılır.
import { formatMinorTr } from '../billing/src/orders.js';
import { retryDelay } from './outbox.js';

const PLAN = { standard: 'Standard', pro: 'Pro', team: 'Team', education: 'Eğitim' };
export const formatDate = (ms) => (ms ? new Date(ms).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
/** Son an: onay o saatte kapanır, yalnız gün yazılırsa aynı gün geç kalan müşteri aboneliğini kaybeder */
export const formatDeadline = (ms) => (ms ? `${formatDate(ms)} ${new Date(ms).toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' })} (Türkiye saati)` : '—');
export const formatMoney = (minor, currency) => (minor == null ? 'geçerli liste fiyatı' : `${formatMinorTr(minor)} ${currency === 'TRY' ? 'TL (KDV dahil)' : `${currency || ''} (vergi hariç)`}`);
export const planName = (s) => (s ? `VoltCAD ${PLAN[s.plan] || s.plan}${s.interval ? (s.interval === 'yearly' ? ' (yıllık)' : ' (aylık)') : ''}` : 'VoltCAD');
const paid = (minor, currency) => `${formatMinorTr(minor ?? 0)} ${currency === 'TRY' ? 'TL' : currency || ''}`.trim();

/** kind → (data, {sub, url, documents}) → {subject, text, en}. en: Türkçe bilmeyen müşteriye kısa özet */
const TEXTS = {
  contract_documents: (d, { documents }) => ({
    subject: `VoltCAD sözleşme belgeleriniz (${d.orderNo})`,
    text: `${d.orderNo} numaralı siparişinizde onayladığınız metinler aşağıdadır. Bu iletiyi saklayın.\n\n${documents.map((x) => `==== ${x.title} (sürüm ${x.version})${x.current ? '' : ' — DİKKAT: onayınızdan sonra değişen sürüm; onayladığınız sürüm için bize yazın'} ====\n\n${x.body}`).join('\n\n')}`,
    en: 'These are the contract documents you accepted for this order. Please keep this message.',
  }),
  payment_receipt: (d, { sub }) => ({
    subject: 'VoltCAD ödemeniz alındı',
    text: `${planName(sub)} için ${paid(d.amount, d.currency)} ödemeniz alındı.${sub?.periodEnd ? ` Dönem sonu: ${formatDate(sub.periodEnd)}.` : ''}\n${d.invoice?.number ? `Belge no: ${d.invoice.number}` : sub?.provider === 'paddle' ? 'Faturanızı satıcı kuruluş Paddle ayrıca gönderir.' : 'e-Arşiv / e-Fatura belgeniz düzenlenince ayrıca bildirilir.'}`,
    en: 'We received your payment.',
  }),
  payment_failed: (d, { sub }) => ({
    subject: 'VoltCAD ödemeniz alınamadı',
    text: `${planName(sub)} yenileme ödemesi kartınızdan çekilemedi. Kart bilginizi ödeme kuruluşunun gönderdiği iletideki bağlantıdan güncelleyin. Uygulama ${d.graceDays ?? 7} gün daha tam çalışır; çizimleriniz bu süreden sonra da açılır, kaydedilir ve dışa aktarılır.`,
    en: 'Your renewal payment failed. Please update your card using the link in the payment provider\'s message.',
  }),
  invoice_issued: (d) => ({ subject: 'VoltCAD faturanız düzenlendi', text: `Belge no: ${d.number || '—'} (${d.kind === 'e-fatura' ? 'e-Fatura' : 'e-Arşiv'}).`, en: 'Your invoice has been issued.' }),
  billing_profile_required: (d) => ({ subject: 'VoltCAD faturanız için bilgi gerekli', text: `Faturanızı düzenleyebilmek için fatura bilgileriniz (ad/unvan, TCKN/VKN, adres) eksik. Son gün: ${formatDate(d.deadline)}. Bu iletiyi yanıtlamayın; bilgileri destek kanalından iletin.`, en: 'We need your billing details to issue the invoice.' }),
  cancel_confirmation: (d, { sub }) => ({
    subject: 'VoltCAD aboneliğiniz iptal edildi',
    text: `${planName(sub)} aboneliğinizin iptali alındı. ${d.when === 'now' ? 'Abonelik hemen sona erdi.' : `Yeniden ücret alınmaz; aboneliğiniz ${formatDate(d.effectiveAt)} tarihine kadar sürer.`}${d.refund?.amount > 0 && !['failed', 'rejected'].includes(d.refund.status) ? `\nKullanılmayan süre için iade: ${paid(d.refund.amount, sub?.currency)}${d.refund.status === 'completed' ? '' : ' (işleniyor)'}.` : d.refund && ['failed', 'unknown'].includes(d.refund.status) ? '\nİadeniz kendiliğinden tamamlanamadı; elle incelenecek.' : ''}\nÇizimlerinizi açmaya, kaydetmeye ve dışa aktarmaya devam edebilirsiniz.`,
    en: 'Your cancellation is confirmed. You can still open, save and export your drawings.',
  }),
  renewal_consent_request: (d, { sub, url }) => ({
    subject: `VoltCAD yıllık aboneliğiniz ${formatDate(d.periodEnd)} tarihinde bitiyor: yenilemek ister misiniz?`,
    text: `${planName(sub)} aboneliğiniz kendiliğinden YENİLENMEZ. Yeni bir yıl için ${formatMoney(d.renewalPrice, d.currency)} karşılığında sürdürmek istiyorsanız şu ana kadar onaylayın: ${formatDeadline(d.deadline)}\n${url}\nOnaylamazsanız sizden ücret alınmaz ve abonelik ${formatDate(d.periodEnd)} tarihinde biter.`,
    en: 'Your yearly plan does not renew automatically. Approve the renewal on the page above, or do nothing and it ends without a charge.',
  }),
  renewal_consent_reminder: (d, { sub, url }) => ({
    subject: `Hatırlatma: VoltCAD yenileme onayı için son an ${formatDeadline(d.deadline)}`,
    text: `${planName(sub)} aboneliğiniz onayınız olmadan ${formatDate(d.periodEnd)} tarihinde biter. ${formatMoney(d.renewalPrice, d.currency)} karşılığında yenilemek için:\n${url}`,
    en: 'Reminder: approve the renewal on the page above to keep your plan.',
  }),
  renewal_consent_granted: (d, { sub, url }) => ({ subject: 'VoltCAD yenileme onayınız alındı', text: `${planName(sub)} aboneliğiniz ${formatDate(d.periodEnd)} tarihinde ${formatMoney(d.renewalPrice, sub?.currency)} karşılığında yenilenecek (onay metni sürümü ${d.textVersion}). Vazgeçmek için: ${url}`, en: 'Your renewal approval is recorded.' }),
  renewal_consent_declined: (d, { sub }) => ({ subject: 'VoltCAD aboneliğiniz yenilenmeyecek', text: `İsteğiniz üzerine ${planName(sub)} aboneliğiniz ${formatDate(d.periodEnd)} tarihinde biter ve yeni ücret alınmaz.`, en: 'Your plan will end without a new charge, as you asked.' }),
  renewal_not_consented: (d, { sub }) => ({ subject: 'VoltCAD aboneliğiniz dönem sonunda bitecek', text: `Yenileme onayı verilmediği için ${planName(sub)} aboneliğiniz ${formatDate(d.periodEnd)} tarihinde biter; ücret alınmaz. Sonra dilediğiniz zaman yeniden abone olabilirsiniz.`, en: 'The renewal was not approved, so your plan ends without a charge.' }),
  founder_discount_ending: (d, { sub, url }) => ({ subject: 'VoltCAD kurucu indiriminiz bitiyor', text: `${planName(sub)} aboneliğinizin kurucu indirimi bitiyor. ${formatDate(d.effectiveAt)} tarihinden sonraki tahsilat: ${formatMoney(d.nextPrice, d.currency)}. Vazgeçmek için: ${url}`, en: 'Your founder discount is ending; the next charge uses the list price above.' }),
  refund_issued: (d) => ({ subject: 'VoltCAD iadeniz', text: `${paid(d.amount, d.currency)} tutarındaki iadeniz ${d.status === 'completed' ? 'tamamlandı' : 'işleme alındı'}. Kartınıza yansıması bankanıza bağlıdır.`, en: 'Your refund has been issued.' }),
  trial_expired: () => ({ subject: 'VoltCAD denemeniz bitti', text: 'Çizimlerinizi açmaya, kaydetmeye ve dışa aktarmaya devam edebilirsiniz; Pro özellikleri abonelik ister.', en: 'Your trial has ended. You can still open, save and export your drawings.' }),
  subscription_ended_unpaid: (d, { sub }) => ({ subject: 'VoltCAD aboneliğiniz ödeme alınamadığı için bitti', text: `${planName(sub)} aboneliğiniz sona erdi; yeni ücret alınmaz. Çizimlerinizi açmaya, kaydetmeye ve dışa aktarmaya devam edebilirsiniz.`, en: 'Your plan ended because the payment could not be collected.' }),
  subscription_ended_chargeback: (d, { sub }) => ({ subject: 'VoltCAD aboneliğiniz sona erdi', text: `Bankanız ${planName(sub)} ödemesini geri aldığı için abonelik sona erdi. Bir yanlışlık olduğunu düşünüyorsanız bize yazın.`, en: 'Your plan ended because your bank reversed the payment.' }),
  duplicate_subscription: (d, { sub, url }) => ({ subject: 'VoltCAD: iki süren aboneliğiniz var', text: `${planName(sub)} yanında süren başka bir aboneliğiniz daha var (${planName({ plan: d.otherPlan, interval: d.otherInterval })}); ikisi için de ücret alınır. İstemediğinizi iptal edin: ${url}`, en: 'You have two active plans and are charged for both. Cancel the one you do not want on the page above.' }),
};
export const NOTICE_KINDS = Object.freeze(Object.keys(TEXTS));

/** Bildirimin metni (saf). Bilinmeyen türde null */
export function noticeMail(kind, data, c) {
  const f = Object.hasOwn(TEXTS, kind) ? TEXTS[kind] : null;
  if (!f) return null;
  const m = f(data || {}, c);
  return { subject: m.subject, text: `${m.text}\n\n—\n${m.en}\n${c.url}` };
}

export function createBillingNotices(ctx, service) {
  const store = service.store;
  let running = null;
  async function deliver(m) {
    const user = ctx.store.get('users', m.userId);
    const note = (type, details = {}) => ctx.audit.append(type, { actor: user ? m.userId : null, details: { kind: m.kind, notice: m.id, ...details } });
    if (!user) { await store.removeOutbox(m.id); note('billing.notice_dropped', { reason: 'no_user' }); return; }
    try {
      const sub = m.subscriptionId ? await store.getSubscription(m.subscriptionId) : null;
      const documents = m.kind === 'contract_documents' ? (await service.orderDocuments({ actor: { isAdmin: true }, orderNo: m.data.orderNo })).documents : [];
      const mail = noticeMail(m.kind, m.data, { sub, documents, url: `${ctx.config.issuer}/account/subscription` });
      if (!mail) throw new Error(`metni olmayan bildirim: ${m.kind}`);
      await ctx.mailer.send({ to: user.email, kind: `billing_${m.kind}`, ...mail });
      await store.removeOutbox(m.id);
      note('billing.notice_sent');
    } catch (err) {
      const attempts = (m.attempts || 0) + 1;
      await store.updateOutbox(m.id, { attempts, nextAt: ctx.now() + retryDelay(attempts), lastError: String(err?.code || err?.message || err).slice(0, 200) });
      ctx.log('[ödeme bildirimi]', m.kind, `deneme ${attempts}:`, err?.code || err?.message || err);
      if (attempts === 10) note('billing.notice_stuck', { attempts });
    }
  }
  /** Zamanı gelen iletileri gönder (aynı anda tek tur). Dönüş: denenen ileti sayısı */
  function flush() {
    return (running ||= (async () => {
      const due = (await store.listOutbox()).filter((m) => (m.nextAt || 0) <= ctx.now());
      for (const m of due) await deliver(m);
      if (due.length) ctx.store.persist(ctx.audit);
      return due.length;
    })().finally(() => { running = null; }));
  }
  return { flush };
}
