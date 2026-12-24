// Hesabın e-posta adresini değiştirme (KVKK md. 11/1-d: yanlış ya da eksik işlenen verinin düzeltilmesi). Yalnız sunucu sayfasında:
//   /account/email           eski adres + parola (+ MFA) → yeni adrese 24 saatlik bağlantı, eski adrese uyarı
//   /account/email/confirm   bağlantı + parola → adres değişir, bütün oturumlar kapanır
// Bağlantı tek başına yetmez: yanlış yazılmış adresin sahibi hesabı parolasız ele geçiremesin. Yeni adreste başka bir hesap olduğu
// istekte bulunana söylenmez.
import { HttpError, html, escapeHtml as e } from './http.js';
import * as accounts from './accounts.js';
import { normEmail, sha256Hex, HOUR } from './util.js';

const KIND = 'email_change', TTL = 24 * HOUR;
const badLink = () => new HttpError(400, 'invalid_token', 'Bağlantı geçersiz ya da süresi dolmuş');

/** Adres başka bir hesabın mı. Kimsenin doğrulamadığı, aboneliği olmayan kayıt adresi tutmaz. */
const takenBy = (ctx, email, user) => {
  const o = ctx.store.userByEmail(email);
  return o && o.id !== user.id && (o.emailVerified || o.subscription || o.grant) ? o : null;
};

export function requestEmailChange(ctx, user, rawEmail, ip) {
  const email = normEmail(rawEmail);
  if (!email || email === user.email) throw new HttpError(400, 'invalid_email');
  if (!accounts.mailAllowed(ctx, email)) throw new HttpError(429, 'rate_limited');
  for (const [k, v] of ctx.store.t.emailTokens) if (v.user === user.id && v.kind === KIND) ctx.store.del('emailTokens', k); // yalnız son istek geçerli
  if (takenBy(ctx, email, user)) {
    accounts.sendMail(ctx, { to: email, kind: 'already_registered', subject: 'VoltCAD hesabı', text: 'Bir VoltCAD hesabının e-postası bu adresle değiştirilmek istendi, ancak bu adresin zaten bir hesabı var. Bir işlem yapmanız gerekmez.' });
  } else {
    const token = accounts.issueEmailToken(ctx, KIND, user, TTL, { email, from: user.email });
    accounts.sendMail(ctx, { to: email, kind: KIND, token, subject: 'VoltCAD e-posta adresi değişikliği', text: `VoltCAD hesabınızın e-postasını bu adresle değiştirmek için bağlantıyı açıp hesap parolanızı girin (24 saat geçerli): ${ctx.config.issuer}/account/email/confirm?token=${token}\nBu isteği siz yapmadıysanız iletiyi silin.` });
  }
  accounts.notify(ctx, user.email, 'email_change_requested', 'VoltCAD e-posta adresi değişikliği istendi', 'Hesabınızın e-posta adresini değiştirme isteği alındı. Değişiklik, yeni adrese gönderilen bağlantı onaylanınca geçerli olur.');
  ctx.audit.append('account.email_change_requested', { actor: user.id, ip });
  ctx.store.persist(ctx.audit);
}

export async function confirmEmailChange(ctx, { token, password, ip }) {
  const rec = accounts.peekEmailToken(ctx, KIND, token), user = rec && ctx.store.get('users', rec.user);
  if (!user || user.email !== rec.from) throw badLink();
  if (ctx.lockout.locked(user.email)) throw new HttpError(423, 'account_locked', 'Hesap geçici olarak kilitlendi; 15 dakika sonra yeniden deneyin');
  if (!ctx.limiter.hit('mfa', user.id).ok) throw new HttpError(429, 'rate_limited');
  if (!(await accounts.passwordOk(ctx, user, password))) {
    ctx.lockout.fail(user.email);
    ctx.audit.append('reauth.failed', { actor: user.id, ip });
    throw new HttpError(400, 'invalid_credentials', 'Parola hatalı');
  }
  // parola özeti hesaplanırken bağlantı kullanılmış ya da adresi başkası almış olabilir
  if (accounts.peekEmailToken(ctx, KIND, token) !== rec || user.email !== rec.from) throw badLink();
  if (takenBy(ctx, rec.email, user)) { ctx.store.del('emailTokens', sha256Hex(String(token))); throw badLink(); }
  const unverified = ctx.store.userByEmail(rec.email);
  if (unverified) accounts.removeUser(ctx, unverified, 'address_claimed');
  accounts.markTrial(ctx, user); // eski adresle yeni hesap açıp denemeyi yinelemek mümkün olmasın
  const old = user.email;
  user.email = rec.email;
  accounts.revokeAllSessions(ctx, user.id);
  for (const [k, v] of ctx.store.t.emailTokens) if (v.user === user.id) ctx.store.del('emailTokens', k); // eski adrese gitmiş sıfırlama bağlantıları
  ctx.audit.append('account.email_changed', { actor: user.id, ip });
  accounts.sendMail(ctx, { to: old, kind: 'email_changed', subject: 'VoltCAD e-posta adresiniz değiştirildi', text: 'Hesabınızın e-posta adresi değiştirildi ve bütün oturumlar kapatıldı; bu adresle artık giriş yapılamaz. Bu işlemi siz yapmadıysanız hemen bize yazın.' });
  ctx.store.persist(ctx.audit);
}

export function registerEmailPage(r, ctx, { page, cred, errP, authed, wrapErr }) {
  const askForm = (m = '') => page('E-posta adresini değiştir', `${errP(m)}<p>Yeni adresinize bir onay bağlantısı gönderilir. Onaylayınca bütün cihazlardaki oturumlar kapanır ve yeni adresinizle giriş yaparsınız.</p>
<form method="post" action="/account/email">${cred}<label>Yeni e-posta<input name="new_email" type="email" autocomplete="off" required></label><button type="submit">Onay bağlantısı gönder</button></form>`);
  r.get('/account/email', (req, res) => html(res, 200, askForm()));
  r.post('/account/email', wrapErr(async (req, res) => {
    // geçersiz adreste tek kullanımlık kod harcanmasın
    const user = await authed(req, (u) => { const n = normEmail(req.body.new_email); if (!n || n === u.email) throw new HttpError(400, 'invalid_email'); });
    requestEmailChange(ctx, user, req.body.new_email, req.ip);
    html(res, 200, page('Gelen kutunuza bakın', '<p>Yeni adres kullanılabiliyorsa oraya bir onay bağlantısı gönderdik (24 saat geçerli). Onaylayana kadar eski adresiniz geçerlidir.</p>'));
  }, (m) => askForm(m)));

  const confirmForm = (token, m = '') => page('Yeni adresi onayla', `${errP(m)}<form method="post" action="/account/email/confirm"><input type="hidden" name="token" value="${e(token)}">
<label>Hesap parolanız<input name="password" type="password" autocomplete="current-password" required></label><button type="submit">Yeni adresi onayla</button></form>`);
  r.get('/account/email/confirm', (req, res) => html(res, 200, confirmForm(req.query.get('token') || '')));
  r.post('/account/email/confirm', wrapErr(async (req, res) => {
    await confirmEmailChange(ctx, { token: req.body.token, password: req.body.password, ip: req.ip });
    html(res, 200, page('E-posta adresi değişti', '<p>Bütün oturumlar kapatıldı. VoltCAD uygulamasında yeni adresinizle giriş yapın.</p>'));
  }, (m, req) => confirmForm(String(req.body.token || ''), m)));
}
