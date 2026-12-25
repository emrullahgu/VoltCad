// Tarayıcı sayfaları: kayıt, e-posta doğrulama, parola unuttum / sıfırlama, ekip daveti. E-postadaki bağlantılar buraya gelir.
// GET hiçbir şeyi değiştirmez (e-posta tarayıcıları bağlantıyı açınca belirteç harcanmasın): işlem POST formuyla yapılır.
// CSRF: POST'ta tarayıcının gönderdiği Origin sunucu kökeni olmalı; çerez kullanılmaz (oturum gerektirmeyen işlemler).
import { HttpError, html, requireSameOrigin, escapeHtml as e } from './http.js';
import * as accounts from './accounts.js';
import { PASSWORD_MIN } from './passwords.js';
import { registerEmailPage } from './email-change.js';
import { registerSubscriptionPage } from './subscription-page.js';

function page(title, body) {
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>VoltCAD — ${e(title)}</title><style>body{font:15px system-ui,sans-serif;max-width:400px;margin:8vh auto;padding:0 16px;color:#1d2430}
input[type=email],input[type=password],input[name=otp]{display:block;width:100%;box-sizing:border-box;margin:4px 0 12px;padding:8px;font:inherit}
button{padding:8px 16px;font:inherit}.err{color:#b00020}.muted{color:#5b6573;font-size:13px}label.cb{display:flex;gap:8px;align-items:flex-start;margin:8px 0}</style></head>
<body><h1>VoltCAD</h1><h2>${e(title)}</h2>${body}</body></html>`;
}
const msgFor = (err) => ({
  legal_required: 'Hesap açmak için hizmet koşullarını kabul etmeniz ve aydınlatma metnini okuduğunuzu işaretlemeniz gerekir.',
  legal_mismatch: 'Yasal metinler güncellendi; güncel metinleri okuyup yeniden işaretleyin.',
  weak_password: `Parola en az ${PASSWORD_MIN} karakter olmalı, e-posta adresiyle aynı ya da tek karakterin tekrarı olmamalı.`,
  invalid_email: 'Geçerli bir e-posta adresi girin.',
  invalid_token: 'Bağlantı geçersiz ya da süresi dolmuş.',
  rate_limited: 'Çok fazla deneme; biraz sonra yeniden deneyin.',
})[err.error] || err.description || 'İşlem tamamlanamadı.';

const legalLink = (url, text) => (url ? `<a href="${e(url)}" target="_blank" rel="noopener noreferrer">${text}</a>` : `${text} (geliştirme: adres tanımlı değil)`);
/** Kayıtta onaylanan metinler: her biri AYRI kutu, hiçbiri önceden işaretli değil; değer gösterilen metnin sürümü ve özetidir */
const legalBoxes = (docs) => docs.map((d) => `<label class="cb"><input type="checkbox" name="legal_${e(d.id)}" value="${e(d.version)}:${e(d.hash)}" required> <span><a href="/legal/${e(d.id)}.html" target="_blank" rel="noopener noreferrer">${e(d.title)}</a>: ${d.kind === 'notice' ? 'okudum.' : 'okudum ve kabul ediyorum.'}</span></label>`).join('\n');

const signupForm = (cfg, docs, err = '', email = '') => page('Hesap oluştur', `${err ? `<p class="err" role="alert">${e(err)}</p>` : ''}
<form method="post" action="/signup"><label>E-posta<input name="email" type="email" autocomplete="email" value="${e(email)}" required></label>
<label>Parola (en az ${PASSWORD_MIN} karakter)<input name="password" type="password" autocomplete="new-password" minlength="${PASSWORD_MIN}" required></label>
${legalBoxes(docs)}
<label class="cb"><input type="checkbox" name="marketing_consent" value="1"> <span class="muted">Kampanya ve duyuru e-postaları almak istiyorum (isteğe bağlı; 6563 sayılı Kanun, istediğiniz an VoltCAD'de HESAP → Verilerim bölümünden geri alınır).</span></label>
<p class="muted">Metinlerin yayımlanan sürümleri: ${legalLink(cfg.termsUrl, 'hizmet koşulları')}, ${legalLink(cfg.privacyUrl, 'KVKK aydınlatma metni')}. Deneme 30 gündür, kart istenmez.</p>
<button type="submit">Hesap oluştur</button></form><p class="muted"><a href="/forgot">Parolamı unuttum</a></p>`);

export function registerPages(r, ctx) {
  const wrapErr = (fn, render) => async (req, res) => {
    try { requireSameOrigin(req, ctx.config.issuer); await fn(req, res); } catch (err) {
      if (err instanceof HttpError && err.error !== 'csrf') return html(res, err.status === 429 ? 429 : 400, render(msgFor(err), req));
      throw err;
    }
  };
  const docs = () => ctx.legal.flow('signup');
  r.get('/legal/:file', (req, res) => {
    const d = ctx.legal.html(String(req.params.file).replace(/\.html$/, ''));
    if (!d) throw new HttpError(404, 'not_found');
    html(res, 200, page(d.doc.title, `${d.doc.status === 'taslak' ? '<p class="err">TASLAK: avukat onayı gerekli; bu metin yürürlükte değildir.</p>' : ''}<p class="muted">Sürüm ${e(d.doc.version)} · SHA-256 ${e(d.doc.hash)}</p>${d.html}`));
  });
  r.get('/signup', (req, res) => html(res, 200, signupForm(ctx.config, docs())));
  r.post('/signup', wrapErr(async (req, res) => {
    await accounts.register(ctx, { ...req, body: { email: req.body.email, password: req.body.password, marketing_consent: req.body.marketing_consent === '1', legal: ctx.legal.proofFromForm('signup', req.body) } });
    html(res, 200, page('E-postanızı doğrulayın', `<p>${e(String(req.body.email || ''))} adresine bir doğrulama bağlantısı gönderdik (24 saat geçerli). Bağlantıyı açıp parolanızı girdikten sonra VoltCAD'de giriş yapabilirsiniz.</p>`));
  }, (m, req) => signupForm(ctx.config, docs(), m, String(req.body.email || '').slice(0, 254))));

  const tokenForm = (action, title, token, extra = '', err = '') => page(title, `${err ? `<p class="err" role="alert">${e(err)}</p>` : ''}
<form method="post" action="${action}"><input type="hidden" name="token" value="${e(token)}">${extra}<button type="submit">${e(title)}</button></form>`);

  const verifyPw = `<label>Kayıtta belirlediğiniz parola<input name="password" type="password" autocomplete="current-password" required></label>
<p class="muted">Bu kaydı siz açmadıysanız sayfayı kapatın. Parolayı unuttuysanız: <a href="/forgot">Parolamı unuttum</a></p>`;
  r.get('/verify', (req, res) => html(res, 200, tokenForm('/verify', 'E-postayı doğrula', req.query.get('token') || '', verifyPw)));
  r.post('/verify', wrapErr(async (req, res) => {
    await accounts.verifyEmail(ctx, req);
    html(res, 200, page('E-posta doğrulandı', '<p>Teşekkürler. VoltCAD uygulamasına dönüp giriş yapabilirsiniz.</p>'));
  }, (m, req) => tokenForm('/verify', 'E-postayı doğrula', String(req.body.token || ''), verifyPw, m)));

  const forgotForm = (err = '') => page('Parolamı unuttum', `${err ? `<p class="err">${e(err)}</p>` : ''}<form method="post" action="/forgot"><label>E-posta<input name="email" type="email" autocomplete="email" required></label><button type="submit">Sıfırlama bağlantısı gönder</button></form>`);
  r.get('/forgot', (req, res) => html(res, 200, forgotForm()));
  r.post('/forgot', wrapErr(async (req, res) => {
    await accounts.forgotPassword(ctx, req);
    html(res, 200, page('Gelen kutunuza bakın', '<p>Bu adresle bir hesap varsa parola sıfırlama bağlantısı gönderildi (1 saat geçerli).</p>'));
  }, (m) => forgotForm(m)));

  const pwField = `<label>Yeni parola (en az ${PASSWORD_MIN} karakter)<input name="password" type="password" autocomplete="new-password" minlength="${PASSWORD_MIN}" required></label>`;
  r.get('/reset', (req, res) => html(res, 200, tokenForm('/reset', 'Parolayı değiştir', req.query.get('token') || '', pwField)));
  r.post('/reset', wrapErr(async (req, res) => {
    await accounts.resetPassword(ctx, req);
    html(res, 200, page('Parola değiştirildi', '<p>Bütün cihazlardaki oturumlar kapatıldı. VoltCAD uygulamasında yeni parolanızla giriş yapın.</p>'));
  }, (m, req) => tokenForm('/reset', 'Parolayı değiştir', String(req.body.token || ''), pwField, m)));

  // Hassas hesap işlemleri: parola ve doğrulama kodu masaüstü uygulamasına HİÇ girilmesin diye yalnız bu sayfalarda istenir.
  // Oturum çerezi kullanılmaz; her işlem parolayla (ve MFA açıksa TOTP ya da kurtarma koduyla) doğrulanır.
  const cred = `<label>E-posta<input name="email" type="email" autocomplete="username" required></label>
<label>Parola<input name="password" type="password" autocomplete="current-password" required></label>
<label>Doğrulama kodu ya da kurtarma kodu (iki adımlı doğrulama açıksa)<input name="otp" autocomplete="one-time-code"></label>`;
  async function authed(req, precheck = null) {
    const r1 = await accounts.authenticate(ctx, { precheck, email: req.body.email, password: req.body.password, otp: String(req.body.otp || '').trim(), ip: req.ip });
    if (r1.mfaRequired) throw new HttpError(400, 'invalid_otp', 'Bu hesapta iki adımlı doğrulama açık: doğrulama kodunu ya da bir kurtarma kodunu girin.');
    return r1.user;
  }
  const errP = (m) => (m ? `<p class="err" role="alert">${e(m)}</p>` : '');

  const deleteForm = (m = '') => page('Hesabı sil', `${errP(m)}<p>Hesabınız, cihazlarınız, oturumlarınız ve bulut depodaki kişisel projeleriniz (paylaşım bağlantılarıyla) kalıcı olarak silinir; geri alınamaz. Bilgisayarınızdaki çizimler kalır. Ekip klasörlerindeki projeler ekibindir ve silinmez.</p>
<p>Süren aboneliğiniz varsa yenilenmesi durdurulur ve kalan süre kullanılamaz. İade istiyorsanız silmeden önce aboneliğinizi iptal edin.</p>
<p class="muted">Güvenlik kayıtlarında kimliğiniz takma adla değiştirilir. Deneme kullandıysanız, denemenin yeniden açılmasını önlemek için e-posta adresinizin geri döndürülemeyen anahtarlı özeti 1 yıl saklanır (KVKK md. 5/2-f). Fatura ve sipariş onay kayıtları vergi ve tüketici mevzuatı gereği saklanır.</p>
<form method="post" action="/account/delete">${cred}<label class="cb"><input type="checkbox" name="confirm" value="DELETE" required> <span>Hesabımın kalıcı olarak silinmesini istiyorum.</span></label><button type="submit">Hesabımı sil</button></form>`);
  r.get('/account/delete', (req, res) => html(res, 200, deleteForm()));
  r.post('/account/delete', wrapErr(async (req, res) => {
    if (req.body.confirm !== 'DELETE') throw new HttpError(400, 'confirmation_required', 'Silme onay kutusunu işaretleyin.');
    // silinemeyecek hesapta (ekip sahibi) kurtarma kodu boşa harcanmasın
    accounts.eraseAccount(ctx, await authed(req, (u) => accounts.assertDeletable(ctx, u)), req.ip);
    html(res, 200, page('Hesap silindi', '<p>Hesabınız silindi. VoltCAD uygulamasında HESAP penceresinden çıkış yapabilirsiniz.</p>'));
  }, (m) => deleteForm(m)));

  const mfaForm = (m = '') => page('İki adımlı doğrulama', `${errP(m)}<p>Kurtarma kodlarınızı yenileyebilir ya da iki adımlı doğrulamayı kapatabilirsiniz.</p>
<form method="post" action="/account/mfa">${cred}<p><button type="submit" name="action" value="renew">Yeni kurtarma kodları üret</button></p>
<p><button type="submit" name="action" value="disable">İki adımlı doğrulamayı kapat</button></p></form>`);
  r.get('/account/mfa', (req, res) => html(res, 200, mfaForm()));
  r.post('/account/mfa', wrapErr(async (req, res) => {
    if (!['renew', 'disable'].includes(req.body.action)) throw new HttpError(400, 'invalid_request', 'Bir işlem seçin.');
    const user = await authed(req);
    if (!user.mfa.enabled) throw new HttpError(409, 'mfa_not_enabled', 'Bu hesapta iki adımlı doğrulama açık değil.');
    if (req.body.action === 'disable') {
      accounts.disableMfa(ctx, user, req.ip);
      return html(res, 200, page('İki adımlı doğrulama kapatıldı', '<p>Artık yalnız parolanızla giriş yapılır. VoltCAD\'de HESAP penceresinden yeniden açabilirsiniz.</p>'));
    }
    return html(res, 200, page('Yeni kurtarma kodları', `<p>Bu kodları güvenli bir yere yazın; her biri bir kez kullanılır ve yeniden gösterilmez. Eski kodlar geçersizdir.</p><pre>${accounts.renewRecoveryCodes(ctx, user, req.ip).map(e).join('\n')}</pre>`));
  }, (m) => mfaForm(m)));

  registerEmailPage(r, ctx, { page, cred, errP, authed, wrapErr });
  registerSubscriptionPage(r, ctx, { page, cred, errP, authed, msgFor });

  r.get('/invite', (req, res) => html(res, 200, page('Ekip daveti', `<p>VoltCAD'de davet edilen e-posta adresinizle giriş yapın, ardından <b>EKIPKATIL</b> komutunu çalıştırıp bu sayfanın adresini yapıştırın.</p>
<p class="muted">Hesabınız yoksa önce <a href="/signup">hesap oluşturun</a>. Davet 7 gün geçerlidir.</p>`)));
}
