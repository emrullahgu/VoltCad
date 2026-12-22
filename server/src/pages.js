// Tarayıcı sayfaları: kayıt, e-posta doğrulama, parola unuttum / sıfırlama, ekip daveti. E-postadaki bağlantılar buraya gelir.
// GET hiçbir şeyi değiştirmez (e-posta tarayıcıları bağlantıyı açınca belirteç harcanmasın): işlem POST formuyla yapılır.
// CSRF: POST'ta tarayıcının gönderdiği Origin sunucu kökeni olmalı; çerez kullanılmaz (oturum gerektirmeyen işlemler).
import { HttpError, html, escapeHtml as e } from './http.js';
import * as accounts from './accounts.js';
import { PASSWORD_MIN } from './passwords.js';

function page(title, body) {
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>VoltCAD — ${e(title)}</title><style>body{font:15px system-ui,sans-serif;max-width:400px;margin:8vh auto;padding:0 16px;color:#1d2430}
input[type=email],input[type=password]{display:block;width:100%;box-sizing:border-box;margin:4px 0 12px;padding:8px;font:inherit}
button{padding:8px 16px;font:inherit}.err{color:#b00020}.muted{color:#5b6573;font-size:13px}label.cb{display:flex;gap:8px;align-items:flex-start;margin:8px 0}</style></head>
<body><h1>VoltCAD</h1><h2>${e(title)}</h2>${body}</body></html>`;
}
const msgFor = (err) => ({
  weak_password: `Parola en az ${PASSWORD_MIN} karakter olmalı, e-posta adresiyle aynı ya da tek karakterin tekrarı olmamalı.`,
  invalid_email: 'Geçerli bir e-posta adresi girin.',
  invalid_token: 'Bağlantı geçersiz ya da süresi dolmuş.',
  rate_limited: 'Çok fazla deneme; biraz sonra yeniden deneyin.',
})[err.error] || err.description || 'İşlem tamamlanamadı.';

function checkOrigin(ctx, req) {
  const o = req.headers.origin;
  if (o && o !== 'null' && o !== new URL(ctx.config.issuer).origin) throw new HttpError(403, 'csrf');
}

const signupForm = (err = '', email = '') => page('Hesap oluştur', `${err ? `<p class="err" role="alert">${e(err)}</p>` : ''}
<form method="post" action="/signup"><label>E-posta<input name="email" type="email" autocomplete="email" value="${e(email)}" required></label>
<label>Parola (en az ${PASSWORD_MIN} karakter)<input name="password" type="password" autocomplete="new-password" minlength="${PASSWORD_MIN}" required></label>
<label class="cb"><input type="checkbox" name="marketing_consent" value="1"> <span class="muted">Kampanya ve duyuru e-postaları almak istiyorum (isteğe bağlı; 6563 sayılı Kanun, istediğiniz an geri alınır).</span></label>
<p class="muted">Hesap oluşturarak hizmet koşullarını kabul etmiş olursunuz; kişisel verileriniz KVKK aydınlatma metnine göre işlenir. Deneme 30 gündür, kart istenmez.</p>
<button type="submit">Hesap oluştur</button></form><p class="muted"><a href="/forgot">Parolamı unuttum</a></p>`);

export function registerPages(r, ctx) {
  const wrapErr = (fn, render) => async (req, res) => {
    try { checkOrigin(ctx, req); await fn(req, res); } catch (err) {
      if (err instanceof HttpError && err.status !== 403) return html(res, err.status === 429 ? 429 : 400, render(msgFor(err), req));
      throw err;
    }
  };
  r.get('/signup', (req, res) => html(res, 200, signupForm()));
  r.post('/signup', wrapErr(async (req, res) => {
    await accounts.register(ctx, { ...req, body: { email: req.body.email, password: req.body.password, marketing_consent: req.body.marketing_consent === '1' } });
    html(res, 200, page('E-postanızı doğrulayın', `<p>${e(String(req.body.email || ''))} adresine bir doğrulama bağlantısı gönderdik (24 saat geçerli). Bağlantıyı açtıktan sonra VoltCAD'de giriş yapabilirsiniz.</p>`));
  }, (m, req) => signupForm(m, String(req.body.email || '').slice(0, 254))));

  const tokenForm = (action, title, token, extra = '', err = '') => page(title, `${err ? `<p class="err" role="alert">${e(err)}</p>` : ''}
<form method="post" action="${action}"><input type="hidden" name="token" value="${e(token)}">${extra}<button type="submit">${e(title)}</button></form>`);

  r.get('/verify', (req, res) => html(res, 200, tokenForm('/verify', 'E-postayı doğrula', req.query.get('token') || '')));
  r.post('/verify', wrapErr(async (req, res) => {
    await accounts.verifyEmail(ctx, req);
    html(res, 200, page('E-posta doğrulandı', '<p>Teşekkürler. VoltCAD uygulamasına dönüp giriş yapabilirsiniz.</p>'));
  }, (m, req) => tokenForm('/verify', 'E-postayı doğrula', String(req.body.token || ''), '', m)));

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

  r.get('/invite', (req, res) => html(res, 200, page('Ekip daveti', `<p>VoltCAD'de davet edilen e-posta adresinizle giriş yapın, ardından <b>EKIPKATIL</b> komutunu çalıştırıp bu sayfanın adresini yapıştırın.</p>
<p class="muted">Hesabınız yoksa önce <a href="/signup">hesap oluşturun</a>. Davet 7 gün geçerlidir.</p>`)));
}
