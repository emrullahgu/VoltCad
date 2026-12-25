// /account/subscription: aboneliği görme, iptal, vazgeçme ve yıllık yenileme onayı (Abonelik Sözleşmeleri Yön. md. 13, 22-24).
// Parola masaüstü uygulamasına girilmez; oturum çerezi yoktur. Kimlik bir kez doğrulanır, sonraki işlemler 10 dakikalık, tek
// kullanımlık sayfa belirteciyle yapılır (iki adımlı doğrulama kodu ikinci kez geçmediği için parola yeniden sorulmaz).
import { HttpError, html, requireSameOrigin, escapeHtml as e } from './http.js';
import { sha256Hex, randomToken, MINUTE } from './util.js';
import { formatDate, formatDeadline, formatMoney, planName } from './billing-notices.js';

const PAGE_TTL = 10 * MINUTE;
const STATUS = { trialing: 'Deneme', active: 'Etkin', past_due: 'Ödeme alınamadı', canceled: 'Bitti' };
const DONE = {
  cancel: 'Aboneliğiniz dönem sonunda bitecek; yeniden ücret alınmaz.', cancel_now: 'Aboneliğiniz sona erdi. Teyit e-postayla gelir.',
  resume: 'İptalden vazgeçildi; aboneliğiniz sürüyor.', grant: 'Yenileme onayınız kaydedildi.', decline: 'Aboneliğiniz yenilenmeyecek; dönem sonunda biter.',
};
/** Hemen iptalde iadenin gerçek sonucu: başarısız iade "istendi" diye gösterilmez */
const cancelNowText = ({ refund }) => (['failed', 'unknown'].includes(refund?.status) ? 'Aboneliğiniz sona erdi. İadeniz kendiliğinden tamamlanamadı; elle incelenecek.'
  : refund?.amount > 0 ? 'Aboneliğiniz sona erdi. Kullanılmayan tam günlerin iadesi istendi; teyit e-postayla gelir.' : DONE.cancel_now);
const ERR = {
  E_CONSENT_LATE: 'Onay süresi geçti; abonelik dönem sonunda biter. Sonra yeniden abone olabilirsiniz.', E_CONSENT_EARLY: 'Yenileme onayı henüz açılmadı.',
  E_CONSENT_TEXT: 'Onay metni değişti; sayfadaki güncel metni okuyup yeniden onaylayın.', E_CONSENT_REQUIRED: 'Vazgeçmek için yenileme onay kutusunu işaretleyin.',
  E_RESUME_UNSUPPORTED: 'Bu ödeme kuruluşunda iptal geri alınamaz; abonelik bitince yeniden abone olabilirsiniz.', E_RESUME: 'Geri alınacak bir iptal yok.',
  E_IN_PROGRESS: 'Aboneliğinizde başka bir işlem sürüyor; biraz sonra yeniden deneyin.', E_NOT_FOUND: 'Abonelik bulunamadı.',
  E_PROVIDER: 'Ödeme kuruluşu isteği kabul etmedi; biraz sonra yeniden deneyin.', E_PROVIDER_UNREACHABLE: 'Ödeme kuruluşuna ulaşılamadı; biraz sonra yeniden deneyin.',
};

/** ui: {page, cred, errP, authed, msgFor} (server/src/pages.js) */
export function registerSubscriptionPage(r, ctx, { page, cred, errP, authed, msgFor }) {
  const url = '/account/subscription';
  const service = () => ctx.billing.service;
  const loginForm = (m = '') => page('Aboneliğim', `${errP(m)}<p>Aboneliğinizi görmek, iptal etmek ya da yenilemeyi onaylamak için giriş yapın.</p>
<form method="post" action="${url}">${cred}<button type="submit" name="action" value="view">Aboneliğimi göster</button></form>`);

  function newToken(user) {
    const token = randomToken();
    ctx.store.put('emailTokens', sha256Hex(token), { kind: 'subscription_page', user: user.id, exp: ctx.now() + PAGE_TTL });
    return token;
  }
  function takeToken(token) {
    const id = sha256Hex(String(token || ''));
    const rec = ctx.store.get('emailTokens', id);
    if (rec?.kind !== 'subscription_page') return null;
    ctx.store.del('emailTokens', id);
    return rec.exp >= ctx.now() ? ctx.store.get('users', rec.user) : null;
  }

  function card(s, token) {
    const info = service().renewalInfo(s);
    const form = (body) => `<form method="post" action="${url}"><input type="hidden" name="page_token" value="${e(token)}"><input type="hidden" name="subscription" value="${e(s.id)}">${body}</form>`;
    const btn = (action, label) => `<button type="submit" name="action" value="${action}">${label}</button>`;
    const consentBox = `<input type="hidden" name="text_version" value="${e(info?.textVersion || '')}"><label class="cb"><input type="checkbox" name="consent" value="1"> <span>Aboneliğimin ${e(formatDate(s.periodEnd))} tarihinden sonra bir yıl daha, ${e(formatMoney(info?.price, s.currency))} karşılığında yenilenmesini onaylıyorum. <span class="muted">(metin sürümü ${e(info?.textVersion || '')})</span></span></label>`;
    const rows = [`<p><b>${e(planName(s))}</b>${s.seats > 1 ? ` · ${e(s.seats)} koltuk` : ''}<br>Durum: ${e(STATUS[s.status] || s.status)}${s.pendingPayment ? ' (ödeme bekleniyor)' : ''}<br>${s.cancelAtPeriodEnd ? 'Bitiş' : 'Dönem sonu'}: ${e(formatDate(s.periodEnd))}</p>`];
    if (s.status === 'canceled') return rows.join('');
    if (info?.open && !s.cancelAtPeriodEnd) {
      rows.push(info.decision === 'granted' ? '<p>Yenilemeyi onayladınız.</p>'
        : `<p>Yıllık aboneliğiniz kendiliğinden yenilenmez. Son onay zamanı: ${e(formatDeadline(info.deadline))}.</p>${form(`${consentBox}${btn('grant', 'Yenilemeyi onayla')}`)}${form(btn('decline', 'Yenilenmesin'))}`);
    }
    if (s.cancelAtPeriodEnd) {
      rows.push(`<p>Dönem sonunda bitecek; yeniden ücret alınmaz.</p>`);
      if (s.provider === 'paddle' && !(info && info.closed)) rows.push(form(`${info?.open ? consentBox : ''}${btn('resume', 'İptalden vazgeç')}`));
    } else rows.push(form(btn('cancel', 'Aboneliği iptal et (dönem sonunda biter)')));
    if (s.provider !== 'none') rows.push(form(`<label class="cb"><input type="checkbox" name="confirm_now" value="1"> <span>Erişimim hemen bitsin; kullanılmayan tam günler iade edilsin.</span></label>${btn('cancel_now', 'Hemen iptal et')}`));
    return rows.join('\n');
  }
  async function view(user, { ok = '', err = '' } = {}) {
    const subs = (await service().subscriptionsFor(user.id)).filter((s) => s.provider !== 'none').sort((a, b) => (a.status === 'canceled') - (b.status === 'canceled'));
    return page('Aboneliğim', `${errP(err)}${ok ? `<p role="status"><b>${e(ok)}</b></p>` : ''}<p class="muted">${e(user.email)}</p>
${subs.length ? subs.map((s) => card(s, newToken(user))).join('<hr>') : '<p>Süren ya da geçmiş bir aboneliğiniz yok.</p>'}
<p class="muted">Abonelik bitse de çizimleriniz sizindir: VoltCAD onları açmaya, kaydetmeye ve dışa aktarmaya devam eder.</p>`);
  }

  const none = (res) => html(res, 404, page('Aboneliğim', '<p>Bu sunucuda satın alma kapalı; yönetilecek bir abonelik yok.</p>'));
  r.get(url, (req, res) => (ctx.billing?.service ? html(res, 200, loginForm()) : none(res)));
  r.post(url, async (req, res) => {
    if (!ctx.billing?.service) return none(res);
    const svc = service();
    requireSameOrigin(req, ctx.config.issuer);
    const b = req.body, action = String(b.action || 'view');
    let user;
    if (b.page_token) {
      user = takeToken(b.page_token);
      if (!user) return html(res, 400, loginForm('Sayfanın süresi doldu; yeniden giriş yapın.'));
    } else {
      try { user = await authed(req); } catch (err) {
        if (err instanceof HttpError) return html(res, err.status === 429 ? 429 : 400, loginForm(msgFor(err)));
        throw err;
      }
      return html(res, 200, await view(user)); // işlem yalnız sayfa belirteciyle: önce abonelik gösterilir
    }
    if (!Object.hasOwn(DONE, action)) return html(res, 200, await view(user));
    if (action === 'cancel_now' && b.confirm_now !== '1') return html(res, 400, await view(user, { err: 'Hemen iptal için kutuyu işaretleyin.' }));
    if (action === 'grant' && b.consent !== '1') return html(res, 400, await view(user, { err: 'Yenileme onay kutusunu işaretleyin.' }));
    const a = { actor: { userId: user.id, isAdmin: false }, subscriptionId: String(b.subscription || ''), channel: 'account_page' };
    const textVersion = String(b.text_version || '').slice(0, 64) || undefined;
    let ok = DONE[action];
    try {
      if (action === 'cancel') await svc.cancel({ ...a, when: 'period_end' });
      else if (action === 'cancel_now') ok = cancelNowText(await svc.cancel({ ...a, when: 'now' }));
      else if (action === 'resume') await svc.resume({ ...a, textVersion: b.consent === '1' ? textVersion : undefined });
      else await svc.renewalDecision({ ...a, decision: action, textVersion });
    } catch (err) {
      if (!err?.code || !String(err.code).startsWith('E_')) throw err;
      return html(res, 400, await view(user, { err: ERR[err.code] || 'İşlem tamamlanamadı; biraz sonra yeniden deneyin.' }));
    }
    return html(res, 200, await view(user, { ok }));
  });
}
