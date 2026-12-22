// Satın alma akışı — saf mantık (hesap API'si ve yasal onay penceresi enjekte edilir). Sıra:
//   1) sunucu siparişi hazırlar (fiyat, KDV, sipariş no sunucudan gelir)
//   2) kullanıcı siparişle doldurulmuş metinleri onaylar (src/ext/legal.js requireAcceptance)
//   3) onay kanıtı sunucuya gider; sunucu özetleri kendi kaydından yeniden hesaplayıp ödeme sayfasını açar
// Kart bilgisi uygulamaya girilmez: dönen adres ödeme kuruluşunun sayfasıdır.

/** Kanıttan yalnız bu akışın belgeleri: isteğe bağlı rızalar ve başka siparişlerin kaydı gönderilmez (veri en aza indirme) */
export function flowProof(proof, ids = null) {
  return { ...proof, consents: [], docs: proof.docs.filter((d) => !ids || ids.includes(d.id)) };
}

/**
 * api: createAccountApi (billingOrder, billingCheckout); requireAcceptance: src/ext/legal.js; choice: {plan, interval, currency,
 * seats, founder}; buyer: alıcı bilgisi. Dönüş {ok: true, checkout} | {ok: false, reason: 'declined' | 'missing', …}; sunucu hatası fırlar.
 */
export async function purchase({ api, requireAcceptance, choice, buyer, live = false }) {
  const { order } = await api.billingOrder({ ...choice, buyer });
  const r = await requireAcceptance('checkout', { order, live });
  if (!r.ok) return { ok: false, reason: r.missingOrder || r.notReady ? 'missing' : 'declined', ...(r.missingOrder ? { missingOrder: r.missingOrder } : {}), ...(r.notReady ? { notReady: r.notReady } : {}) };
  const checkout = await api.billingCheckout({ orderNo: order.no, proof: flowProof(r.proof), buyer });
  return { ok: true, orderNo: order.no, checkout };
}
