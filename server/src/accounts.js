// Hesaplar: kayıt, e-posta doğrulama, parola sıfırlama, giriş (parola + TOTP / kurtarma kodu), MFA yönetimi,
// KVKK md. 11 hakları (verilerin dışa aktarılması, silinmesi). Hesap var/yok bilgisi sızdırılmaz (kayıt ve sıfırlama
// her zaman 202 döner; giriş hatası tek tip).
import { HttpError } from './http.js';
import { newId, randomToken, sha256Hex, normEmail, cleanLine, rateIp, DAY, HOUR } from './util.js';
import { passwordProblem } from './passwords.js';
import { newSecret, verifyTotp, otpauthUri, newRecoveryCodes, hashRecovery } from './totp.js';
import { effectivePlan, trialStatus } from '../../src/license/plans.js';
import { LegalError } from './legal.js';

const VERIFY_TTL = 24 * HOUR;
const RESET_TTL = 1 * HOUR;
/** Doğrulanmamış hesap bu süre sonunda silinir (başkasının adresiyle açılmış kayıt birikmesin) */
export const UNVERIFIED_TTL = 7 * DAY;
/** Silinen hesabın "deneme kullanıldı" işareti (e-postanın anahtarlı özeti) bu süre saklanır */
export const TRIAL_MARK_TTL = 365 * DAY;

/** Bearer erişim belirteci → {user, token} (yoksa 401) */
export function requireUser(ctx, req) {
  const tok = req.bearer;
  if (!tok) throw new HttpError(401, 'invalid_token', 'Erişim belirteci gerekli', { www: 'Bearer' });
  const rec = ctx.store.get('accessTokens', sha256Hex(tok));
  if (!rec || rec.exp < ctx.now()) throw new HttpError(401, 'invalid_token', 'Belirteç geçersiz ya da süresi dolmuş', { www: 'Bearer error="invalid_token"' });
  const user = ctx.store.get('users', rec.user);
  if (!user || user.deletedAt) throw new HttpError(401, 'invalid_token');
  rec.used = true; // yanıt istemciye ulaşmış (server/src/oauth.js lostResponse)
  return { user, token: rec };
}

export function issueEmailToken(ctx, kind, user, ttl, extra = {}) {
  const token = randomToken();
  ctx.store.put('emailTokens', sha256Hex(token), { kind, user: user.id, exp: ctx.now() + ttl, ...extra });
  return token;
}
export function peekEmailToken(ctx, kind, token) {
  const rec = ctx.store.get('emailTokens', sha256Hex(String(token || '')));
  return !rec || rec.kind !== kind || rec.exp < ctx.now() ? null : rec;
}
function consumeEmailToken(ctx, kind, token) {
  const rec = peekEmailToken(ctx, kind, token);
  if (rec) ctx.store.del('emailTokens', sha256Hex(String(token)));
  return rec;
}

export function mailAllowed(ctx, email) { return ctx.limiter.hit('email_send', email).ok; }
/** Gönderim beklenmez: yanıt süresi hesabın var olup olmadığını (e-posta gidip gitmediğini) sızdırmasın */
export function sendMail(ctx, m) { Promise.resolve().then(() => ctx.mailer.send(m)).catch((err) => ctx.log('[e-posta]', m.kind, err?.message || err)); }

/** Güvenlik bildirimi: hesap ele geçirilmişse sahibi hemen öğrensin */
export const notify = (ctx, to, kind, subject, text) => sendMail(ctx, { to, kind, subject, text: `${text}\nBu işlemi siz yapmadıysanız parolanızı hemen sıfırlayın: ${ctx.config.issuer}/forgot` });

/** Kullanıcının TOTP sırrı (depoda şifreli durur: server/src/seal.js) */
const totpSecret = (ctx, user, field = 'secret') => ctx.sealer.open(user.mfa[field], user.id);

/**
 * Doğrulama e-postası. Bağlantı, O KAYDIN parolasına (özet), adına ve onayına bağlıdır: başkası aynı adresle kayıt açmışsa
 * adres sahibi o bağlantıyı açsa bile kaydın parolasını bilmediği için hesap saldırganın parolasıyla doğrulanmaz.
 */
function sendVerification(ctx, user, pending) {
  const token = issueEmailToken(ctx, 'verify', user, VERIFY_TTL, { passwordHash: pending.passwordHash, name: pending.name || '', consents: structuredClone(pending.consents || {}), legal: structuredClone(pending.legal || []) });
  sendMail(ctx, { to: user.email, kind: 'verify', token, subject: 'VoltCAD e-posta doğrulama', text: `E-posta adresinizi doğrulamak için bağlantıyı açıp kayıtta belirlediğiniz parolayı girin (24 saat geçerli): ${ctx.config.issuer}/verify?token=${token}\nBu kaydı siz açmadıysanız bağlantıyı kullanmayın; doğrulanmayan kayıt 7 gün içinde silinir.` });
}

const emptyMfa = () => ({ enabled: false, secret: null, pending: null, lastStep: -1, recovery: [] });

/** Adresin gerçek sahibi ilk kez kanıtlandı: kanıttan ÖNCE kurulan her şey (MFA, oturum, cihaz, eski bağlantılar) düşer */
function claimOwnership(ctx, user) {
  user.emailVerified = true;
  user.mfa = emptyMfa();
  delete user.pendingAt;
  revokeAllSessions(ctx, user.id);
  dropDevices(ctx, user.id, 'ownership_claimed');
  for (const [k, v] of ctx.store.t.emailTokens) if (v.user === user.id) ctx.store.del('emailTokens', k);
}
function dropDevices(ctx, userId, reason) {
  for (const [k, d] of ctx.store.t.devices) if (d.user === userId) { ctx.entitlements.revokeDevice(d, reason); ctx.store.del('devices', k); }
}

/** Kabul kanıtını doğrula; geçersizse 400 + ids (istemci o metinleri yeniden gösterir) */
function verifyLegal(ctx, proof, ids = null) {
  try { return ctx.legal.verify('signup', proof, { ids }); } catch (err) {
    if (err instanceof LegalError) throw new HttpError(400, err.code, err.message, { ids: err.ids });
    throw err;
  }
}
/** Hesapta güncel sürümü onaylanmamış hizmet metinleri */
export const legalPending = (ctx, user) => ctx.legal.pending('signup', user.legal);
/** POST /v1/account/legal {proof}: metin değişince (ya da kayıtta alınamadıysa) uygulama içinden onay. Kayıt eklenir, silinmez. */
export function acceptLegal(ctx, req) {
  const { user } = requireUser(ctx, req);
  const ids = legalPending(ctx, user);
  if (ids.length) {
    (user.legal ||= []).push(verifyLegal(ctx, req.body.proof, ids));
    ctx.audit.append('legal.accepted', { actor: user.id, ip: req.ip, details: { ids } });
    ctx.store.persist(ctx.audit);
  }
  return { body: { legal_pending: legalPending(ctx, user) } };
}

export async function register(ctx, req) {
  if (!ctx.limiter.hit('register_ip', rateIp(req.ip)).ok) throw new HttpError(429, 'rate_limited');
  const email = normEmail(req.body.email);
  if (!email) throw new HttpError(400, 'invalid_email', 'Geçerli bir e-posta adresi gerekli');
  const pw = String(req.body.password ?? '');
  const prob = passwordProblem(pw, email);
  if (prob) throw new HttpError(400, 'weak_password', prob);
  // hizmet koşulları kabulü ve KVKK aydınlatması (md. 10) olmadan hesap açılmaz; denetim hesabın varlığından bağımsızdır
  const legal = [verifyLegal(ctx, req.body.legal)];
  // özet, var/yok denetiminden ÖNCE: yanıt süresi hesabı sızdırmaz ve eşzamanlı iki kayıt aynı adresle iki hesap açamaz
  const passwordHash = await ctx.hasher.hash(pw);
  const existing = ctx.store.userByEmail(email);
  if (existing?.emailVerified) {
    // hesap var: sızdırmamak için aynı yanıt; sahibine bilgilendirme e-postası
    if (mailAllowed(ctx, email)) sendMail(ctx, { to: email, kind: 'already_registered', subject: 'VoltCAD hesabı', text: 'Bu adresle zaten bir VoltCAD hesabı var. Parolanızı unuttuysanız "Parolamı unuttum" bağlantısını kullanın.' });
    ctx.audit.append('account.register_existing', { actor: existing.id, ip: req.ip });
    return { status: 202, body: { ok: true } };
  }
  const pending = {
    passwordHash, name: cleanLine(req.body.name, 120),
    // ticari ileti onayı (6563 sayılı Kanun, İYS) hizmet koşullarından AYRI ve varsayılan kapalı
    consents: { marketing: { granted: req.body.marketing_consent === true, at: ctx.now() } },
    legal,
  };
  let user = existing;
  if (user) {
    // doğrulanmamış kayıt kimseye ait sayılmaz: yeni kayıt parolayı değiştirir ve yeni doğrulama bağlantısı alır
    Object.assign(user, structuredClone(pending), { pendingAt: ctx.now() });
  } else {
    const id = newId('u_');
    user = ctx.store.put('users', id, { id, email, emailVerified: false, createdAt: ctx.now(), pendingAt: ctx.now(), mfa: emptyMfa(), subscription: null, grant: null, trial: null, ...structuredClone(pending) });
  }
  if (mailAllowed(ctx, email)) sendVerification(ctx, user, pending);
  ctx.audit.append(existing ? 'account.register_again' : 'account.register', { actor: user.id, ip: req.ip });
  ctx.store.persist(ctx.audit);
  return { status: 202, body: { ok: true } };
}

/** {token, password}: bağlantı e-posta sahipliğini, parola kaydı açanın aynı kişi olduğunu gösterir */
export async function verifyEmail(ctx, req) {
  const bad = () => new HttpError(400, 'invalid_token', 'Doğrulama bağlantısı geçersiz ya da süresi dolmuş');
  const rec = peekEmailToken(ctx, 'verify', req.body.token);
  const user = rec && ctx.store.get('users', rec.user);
  if (!user) throw bad();
  if (!ctx.limiter.hit('mfa', user.id).ok) throw new HttpError(429, 'rate_limited', 'Çok fazla deneme; biraz sonra yeniden deneyin');
  // yanlış parola bağlantıyı HARCAMAZ
  if (!(await ctx.hasher.verify(String(req.body.password ?? ''), rec.passwordHash))) throw new HttpError(400, 'invalid_credentials', 'Parola bu kayıtta belirlenen parola değil. Kaydı siz açmadıysanız ya da parolayı unuttuysanız "Parolamı unuttum" bağlantısını kullanın.');
  if (!consumeEmailToken(ctx, 'verify', req.body.token)) throw bad();
  Object.assign(user, { passwordHash: rec.passwordHash, name: rec.name, consents: rec.consents, legal: rec.legal || [] });
  claimOwnership(ctx, user);
  ctx.audit.append('account.email_verified', { actor: user.id, ip: req.ip });
  ctx.store.persist(ctx.audit);
  return { body: { ok: true } };
}

export async function resendVerification(ctx, req) {
  const email = normEmail(req.body.email);
  const user = email && ctx.store.userByEmail(email);
  if (user && !user.emailVerified && mailAllowed(ctx, email)) sendVerification(ctx, user, user);
  return { status: 202, body: { ok: true } };
}

/** Süresi geçen doğrulanmamış hesapları sil (server/src/app.js zamanlayıcısı). Abonelik atanmış kayıt silinmez. */
export function purgeUnverified(ctx) {
  let n = 0;
  for (const [id, u] of ctx.store.t.users) {
    if (u.emailVerified || u.subscription || u.grant || (u.pendingAt ?? u.createdAt) > ctx.now() - UNVERIFIED_TTL) continue;
    removeUser(ctx, u, 'unverified_expired');
    n++;
  }
  if (n) ctx.audit.append('account.unverified_purged', { details: { count: n } });
  return n;
}

export async function forgotPassword(ctx, req) {
  const email = normEmail(req.body.email);
  const user = email && ctx.store.userByEmail(email);
  if (user && mailAllowed(ctx, email)) {
    const token = issueEmailToken(ctx, 'reset', user, RESET_TTL);
    sendMail(ctx, { to: email, kind: 'reset', token, subject: 'VoltCAD parola sıfırlama', text: `Parolanızı sıfırlamak için (1 saat geçerli): ${ctx.config.issuer}/reset?token=${token}` });
    ctx.audit.append('account.reset_requested', { actor: user.id, ip: req.ip });
  }
  return { status: 202, body: { ok: true } };
}

export async function resetPassword(ctx, req) {
  const bad = () => new HttpError(400, 'invalid_token', 'Sıfırlama bağlantısı geçersiz ya da süresi dolmuş');
  const rec = peekEmailToken(ctx, 'reset', req.body.token);
  const user = rec && ctx.store.get('users', rec.user);
  if (!user) throw bad();
  // parola uygun değilse bağlantı HARCANMAZ: kullanıcı aynı sayfada yeniden deneyebilir
  const prob = passwordProblem(req.body.password, user.email);
  if (prob) throw new HttpError(400, 'weak_password', prob);
  consumeEmailToken(ctx, 'reset', req.body.token);
  const passwordHash = await ctx.hasher.hash(String(req.body.password));
  if (ctx.store.get('users', user.id) !== user) throw bad(); // özet hesaplanırken hesap silinmiş
  user.passwordHash = passwordHash;
  // bağlantı e-postaya geldi: adres doğrulanmış sayılır. İlk kanıt buysa önceki kaydı açan başkası olabilir: MFA, cihaz,
  // ad, metin onayları ve ticari ileti onayı ondan devralınmaz (metinler ilk girişte sorulur). Zaten doğrulanmış hesapta MFA korunur (e-posta tek başına MFA'yı aşamaz).
  if (!user.emailVerified) { Object.assign(user, { name: '', legal: [], consents: { marketing: { granted: false, at: ctx.now() } } }); claimOwnership(ctx, user); }
  // önceden istenmiş diğer sıfırlama bağlantıları da düşer
  for (const [k, v] of ctx.store.t.emailTokens) if (v.user === user.id && v.kind === 'reset') ctx.store.del('emailTokens', k);
  revokeAllSessions(ctx, user.id);
  // yanlış parolayla kilitlenen sahibi yeni parolasıyla hemen girebilsin; MFA açıksa kod denemelerinin kilidi korunur
  if (!user.mfa.enabled) ctx.lockout.success(user.email);
  ctx.audit.append('account.password_reset', { actor: user.id, ip: req.ip });
  notify(ctx, user.email, 'password_changed', 'VoltCAD parolanız değiştirildi', 'Hesabınızın parolası değiştirildi ve bütün cihazlardaki oturumlar kapatıldı.');
  ctx.store.persist(ctx.audit);
  return { body: { ok: true } };
}

/** Kullanıcının bütün oturumlarını, bekleyen yetkilendirme kodlarını ve yenileme / erişim belirteçlerini iptal et */
export function revokeAllSessions(ctx, userId) {
  for (const ar of ctx.store.all('authRequests')) { if (ar.pendingUser === userId) ar.pendingUser = null; if (ar.knownUser === userId) ar.knownUser = null; }
  for (const name of ['sessions', 'codes', 'accessTokens', 'refreshTokens']) {
    for (const [k, v] of ctx.store.t[name]) if (v.user === userId) ctx.store.del(name, k);
  }
  for (const [k, v] of ctx.store.t.emailTokens) if (v.user === userId && v.kind === 'subscription_page') ctx.store.del('emailTokens', k);
}

/** Parola doğru mu. Özet hesaplanırken (yüzlerce ms) parola sıfırlanmış ya da hesap silinmişse eski parola GEÇMEZ */
export async function passwordOk(ctx, user, password) {
  const h = user.passwordHash;
  return (await ctx.hasher.verify(String(password ?? ''), h)) && user.passwordHash === h && ctx.store.get('users', user.id) === user;
}

/**
 * Parola + (MFA açıksa) TOTP ya da kurtarma kodu ile kimlik doğrulama. Dönüş: {user} | {mfaRequired: true} (fırlatır: 401/429/423)
 * precheck(user): parola doğrulandıktan sonra, tek kullanımlık kod harcanmadan önce; işlem yapılamayacaksa fırlatır
 */
export async function authenticate(ctx, { email: rawEmail, password, otp, ip, precheck = null }) {
  if (!ctx.limiter.hit('login_ip', rateIp(ip)).ok) throw new HttpError(429, 'rate_limited', 'Çok fazla deneme; biraz sonra yeniden deneyin');
  const email = normEmail(rawEmail) || '';
  if (!ctx.limiter.hit('login_account', email || '-').ok) throw new HttpError(429, 'rate_limited', 'Çok fazla deneme; biraz sonra yeniden deneyin');
  const user = email ? ctx.store.userByEmail(email) : null;
  // kilit e-posta adresine bağlıdır (hesap olmasa da işler): 423 yanıtı hesabın var olduğunu göstermez
  if (ctx.lockout.locked(email)) { if (user) ctx.audit.append('login.locked', { actor: user.id, ip }); throw new HttpError(423, 'account_locked', 'Hesap geçici olarak kilitlendi; 15 dakika sonra yeniden deneyin'); }
  const okPw = user && !user.deletedAt ? await passwordOk(ctx, user, password) : await ctx.hasher.burn(String(password ?? ''));
  if (!okPw) {
    ctx.lockout.fail(email);
    if (user) ctx.audit.append('login.failed', { actor: user.id, ip, details: { reason: 'password' } });
    throw new HttpError(401, 'invalid_credentials', 'E-posta ya da parola hatalı');
  }
  if (!user.emailVerified) {
    // doğrulanmamış adresle oturum açılmaz (başkasının adresini önceden kapma); yeni bağlantı gönderilir
    if (mailAllowed(ctx, email)) sendVerification(ctx, user, user);
    ctx.audit.append('login.unverified', { actor: user.id, ip });
    throw new HttpError(403, 'email_unverified', 'E-posta adresiniz doğrulanmamış; gelen kutunuzdaki bağlantıyı açın (yeni bir bağlantı gönderildi)');
  }
  precheck?.(user);
  if (user.mfa?.enabled) {
    // parola doğru ama ikinci adım eksik: çağıran oturum AÇMAZ, yalnız bekleyen kullanıcı kimliğini saklar
    if (!otp) return { mfaRequired: true, pendingUserId: user.id, user: null };
    verifySecondFactor(ctx, user, otp, ip);
  }
  ctx.lockout.success(user.email);
  if (ctx.hasher.needsRehash(user.passwordHash)) {
    const old = user.passwordHash, next = await ctx.hasher.hash(String(password));
    if (user.passwordHash !== old || ctx.store.get('users', user.id) !== user) throw new HttpError(401, 'invalid_credentials', 'E-posta ya da parola hatalı'); // arada parola sıfırlandı
    user.passwordHash = next;
  }
  ctx.audit.append('login.success', { actor: user.id, ip });
  ctx.store.persist(ctx.audit);
  return { user, mfaRequired: false };
}

/** İkinci adım: TOTP ya da tek kullanımlık kurtarma kodu (yanlışsa fırlatır) */
export function verifySecondFactor(ctx, user, otp, ip) {
  if (ctx.lockout.locked(user.email)) throw new HttpError(423, 'account_locked', 'Hesap geçici olarak kilitlendi; 15 dakika sonra yeniden deneyin');
  if (!ctx.limiter.hit('mfa', user.id).ok) throw new HttpError(429, 'rate_limited');
  return checkSecondFactor(ctx, user, otp, ip);
}
function checkSecondFactor(ctx, user, otp, ip) {
  const step = verifyTotp(totpSecret(ctx, user), otp, { now: ctx.now(), lastStep: user.mfa.lastStep });
  if (step != null) { user.mfa.lastStep = step; return true; }
  const h = hashRecovery(otp);
  const i = user.mfa.recovery.indexOf(h);
  if (i < 0) { ctx.lockout.fail(user.email); ctx.audit.append('login.failed', { actor: user.id, ip, details: { reason: 'mfa' } }); throw new HttpError(401, 'invalid_otp', 'Doğrulama kodu hatalı'); }
  user.mfa.recovery.splice(i, 1);
  ctx.audit.append('mfa.recovery_used', { actor: user.id, ip, details: { left: user.mfa.recovery.length } });
  return true;
}

// ---------------------------------------------------------------- MFA (TOTP)
export function mfaEnroll(ctx, req) {
  const { user } = requireUser(ctx, req);
  if (!user.emailVerified) throw new HttpError(403, 'email_unverified', 'Önce e-posta adresinizi doğrulayın');
  if (user.mfa.enabled) throw new HttpError(409, 'mfa_already_enabled');
  const secret = newSecret();
  user.mfa.pending = ctx.sealer.seal(secret, user.id);
  ctx.store.persist(ctx.audit);
  return { body: { secret, otpauth_uri: otpauthUri({ secret, account: user.email }) } };
}
export function mfaConfirm(ctx, req) {
  const { user } = requireUser(ctx, req);
  if (!user.mfa.pending) throw new HttpError(409, 'mfa_not_enrolling');
  if (!ctx.limiter.hit('mfa', user.id).ok) throw new HttpError(429, 'rate_limited');
  const step = verifyTotp(totpSecret(ctx, user, 'pending'), req.body.code, { now: ctx.now() });
  if (step == null) throw new HttpError(400, 'invalid_otp', 'Doğrulama kodu hatalı');
  const codes = newRecoveryCodes();
  Object.assign(user.mfa, { enabled: true, secret: user.mfa.pending, pending: null, lastStep: step, recovery: codes.map(hashRecovery) });
  ctx.audit.append('mfa.enabled', { actor: user.id, ip: req.ip });
  notify(ctx, user.email, 'mfa_enabled', 'VoltCAD iki adımlı doğrulama açıldı', 'Hesabınızda iki adımlı doğrulama açıldı. Kurtarma kodlarınızı güvenli bir yerde saklayın.'); // ele geçmiş oturum sahibini sessizce dışarıda bırakamasın
  ctx.store.persist(ctx.audit);
  return { body: { enabled: true, recovery_codes: codes } };
}
/**
 * Hassas işlemden önce parola ve (MFA açıksa) ikinci adım: TOTP ya da kurtarma kodu — kimlik doğrulayıcısını kaybeden kullanıcı
 * da MFA'yı kapatabilsin ve hesabını silebilsin (KVKK md. 7 / 11). Hız sınırlı: ele geçmiş erişim belirteciyle parola / kod
 * denenemesin. 401 yerine 403 / 400: istemci oturumu yenilemesin.
 */
async function reauth(ctx, req, user) {
  if (ctx.lockout.locked(user.email)) throw new HttpError(423, 'account_locked', 'Hesap geçici olarak kilitlendi; 15 dakika sonra yeniden deneyin');
  if (!ctx.limiter.hit('mfa', user.id).ok) throw new HttpError(429, 'rate_limited', 'Çok fazla deneme; biraz sonra yeniden deneyin');
  if (!(await passwordOk(ctx, user, req.body.password))) {
    ctx.lockout.fail(user.email); // ele geçmiş erişim belirteciyle parola yavaş yavaş denenmesin
    ctx.audit.append('reauth.failed', { actor: user.id, ip: req.ip });
    throw new HttpError(403, 'invalid_credentials', 'Parola hatalı');
  }
  if (!user.mfa.enabled) return;
  try { checkSecondFactor(ctx, user, req.body.code, req.ip); } catch (err) {
    if (err instanceof HttpError && err.status === 401) throw new HttpError(400, err.error, err.description);
    throw err;
  }
}
export async function mfaDisable(ctx, req) {
  const { user } = requireUser(ctx, req);
  if (!user.mfa.enabled) return { body: { enabled: false } };
  await reauth(ctx, req, user);
  return { body: disableMfa(ctx, user, req.ip) };
}
export function disableMfa(ctx, user, ip) {
  user.mfa = emptyMfa();
  ctx.audit.append('mfa.disabled', { actor: user.id, ip });
  notify(ctx, user.email, 'mfa_disabled', 'VoltCAD iki adımlı doğrulama kapatıldı', 'Hesabınızın iki adımlı doğrulaması kapatıldı.');
  ctx.store.persist(ctx.audit);
  return { enabled: false };
}
/** POST /v1/mfa/totp/recovery {password, code}: yeni kurtarma kodları (eskiler geçersizleşir) */
export async function mfaRecovery(ctx, req) {
  const { user } = requireUser(ctx, req);
  if (!user.mfa.enabled) throw new HttpError(409, 'mfa_not_enabled', 'İki adımlı doğrulama açık değil');
  await reauth(ctx, req, user);
  return { body: { recovery_codes: renewRecoveryCodes(ctx, user, req.ip) } };
}
export function renewRecoveryCodes(ctx, user, ip) {
  const codes = newRecoveryCodes();
  user.mfa.recovery = codes.map(hashRecovery);
  ctx.audit.append('mfa.recovery_renewed', { actor: user.id, ip });
  ctx.store.persist(ctx.audit);
  return codes;
}

// ---------------------------------------------------------------- profil, KVKK
/** Üyenin rolü (yalnız kendi alanı: "constructor" gibi kimlikler üye sayılmaz) */
export const memberRole = (tm, userId) => (tm && Object.hasOwn(tm.members || {}, userId) ? tm.members[userId] : null);
export function teamOf(ctx, userId) {
  const now = ctx.now();
  for (const tm of ctx.store.all('teams')) {
    const role = memberRole(tm, userId);
    if (role) return { team: tm, role, active: Number(tm.until) > now && tm.seats >= 1 };
  }
  return null;
}

export function planOf(ctx, user) {
  const tm = teamOf(ctx, user.id);
  return effectivePlan({ subscription: user.subscription, grant: user.grant, team: tm && tm.active ? { until: tm.team.until, role: tm.role } : null, trial: user.trial }, ctx.now());
}

export function me(ctx, req) {
  const { user } = requireUser(ctx, req);
  const plan = planOf(ctx, user);
  const tm = teamOf(ctx, user.id);
  return { body: {
    sub: user.id, email: user.email, email_verified: user.emailVerified, name: user.name, mfa: user.mfa.enabled, recovery_codes_left: user.mfa.recovery.length,
    plan: plan.plan, plan_source: plan.source, plan_until: plan.until,
    trial: { ...trialStatus(user.trial, ctx.now()), ends: user.trial?.ends ?? null, extended: !!user.trial?.extended },
    team: tm ? { id: tm.team.id, name: tm.team.name, role: tm.role } : null,
    marketing_consent: !!user.consents?.marketing?.granted,
    legal_pending: legalPending(ctx, user),
  } };
}

/** KVKK md. 11 (b): işlenen kişisel verilerin dökümü (makine okunur JSON) */
export async function exportData(ctx, req) {
  const { user } = requireUser(ctx, req);
  const devices = ctx.store.filter('devices', (d) => d.user === user.id).map((d) => ({ id: d.id, name: d.name, client: d.client, created_at: d.createdAt, last_seen: d.lastSeen, active: d.active }));
  const tm = teamOf(ctx, user.id);
  const billing = (await ctx.billing?.exportUser(user.id)) ?? null;
  ctx.audit.append('account.export', { actor: user.id, ip: req.ip });
  return { body: {
    format: 'voltcad.account-export/1', exported_at: new Date(ctx.now()).toISOString(),
    account: { id: user.id, email: user.email, email_verified: user.emailVerified, name: user.name, created_at: user.createdAt, mfa_enabled: user.mfa.enabled, consents: user.consents, legal: user.legal || [] },
    subscription: user.subscription, grant: user.grant ?? null, trial: user.trial,
    team: tm ? { id: tm.team.id, name: tm.team.name, role: tm.role } : null,
    billing, devices,
    sessions: ctx.store.filter('refreshTokens', (r) => r.user === user.id && !r.used).map((r) => ({ client: r.client, created_at: r.createdAt, expires_at: r.exp })),
    audit: ctx.audit.forActor(user.id).map((r) => ({ at: r.at, type: r.type, ip: r.ip })),
    notes: 'Parola, kurtarma kodları ve belirteçler yalnız tek yönlü özet olarak, iki adımlı doğrulama sırrı şifreli saklanır; bu dökümde yer almaz. Bulut depodaki projeleriniz uçtan uca şifrelidir; sunucu içeriklerini okuyamaz, dökümünü VoltCAD içinden (BULUTDEPO) indirebilirsiniz.',
  } };
}

/**
 * KVKK md. 7 / md. 11 (e): hesabın silinmesi. Parola (+ MFA açıksa kod) ve confirm:"DELETE" ister.
 * Ekip sahibi, ekipte başka üye varken silemez (önce sahipliği devretmeli). Fatura kayıtları ödeme birimine (Ü6.3) aittir
 * ve VUK 253 gereği saklanır; burada tutulmaz. Depodaki veri ve süren aboneliğin yenilenmesi iş kutusuyla (server/src/outbox.js)
 * kapatılır: o hizmet o an kapalıysa hesap yine silinir, silme isteği ulaşana kadar yinelenir.
 */
export async function deleteAccount(ctx, req) {
  const { user } = requireUser(ctx, req);
  if (req.body.confirm !== 'DELETE') throw new HttpError(400, 'confirmation_required', 'confirm: "DELETE" gerekli');
  assertDeletable(ctx, user); // kurtarma kodu boşa harcanmasın diye kimlik denetiminden önce
  await reauth(ctx, req, user);
  return { body: eraseAccount(ctx, user, req.ip) };
}

export function assertDeletable(ctx, user) {
  const tm = teamOf(ctx, user.id);
  if (tm && tm.team.owner === user.id && Object.keys(tm.team.members).length > 1) throw new HttpError(409, 'team_owner', 'Ekipte başka üyeler var; önce sahipliği devredin (VoltCAD: EKIP komutu)');
  return tm;
}

const trialKey = (ctx, email) => ctx.sealer.mac('trial-mark', email);
/** Bu e-posta silinmiş bir hesapta denemeyi kullanmış mı */
export function trialMark(ctx, email) {
  const m = ctx.store.get('trialMarks', trialKey(ctx, email));
  return m && m.until > ctx.now() ? m : null;
}

/** Bu adresin denemesi kullanıldı: adres hesaptan ayrılınca (silme, e-posta değişikliği) yeni bir hesapla yinelenmesin */
export function markTrial(ctx, user) {
  if (user.trial) ctx.store.put('trialMarks', trialKey(ctx, user.email), { extended: !!user.trial.extended, until: ctx.now() + TRIAL_MARK_TTL });
}

/** Kimliği doğrulanmış kullanıcının hesabını sil (API ve /account/delete sayfası) */
export function eraseAccount(ctx, user, ip) {
  const tm = assertDeletable(ctx, user);
  if (tm) {
    if (tm.team.owner === user.id) {
      ctx.store.del('teams', tm.team.id);
      for (const [k, v] of ctx.store.t.invites) if (v.team === tm.team.id) ctx.store.del('invites', k);
    } else delete tm.team.members[user.id];
  }
  // Denemenin silip yeniden açarak tekrarlanmaması için en az veri: e-postanın anahtarlı özeti (HMAC) ve kullanım bilgisi,
  // süreli. Hukuki dayanak KVKK md. 5/2-f (meşru menfaat: kötüye kullanımın önlenmesi); docs/features/hesap-yetki.md
  markTrial(ctx, user);
  const alias = removeUser(ctx, user, 'account_deleted');
  ctx.outbox.add('storage.eraseUser', { userId: user.id });
  ctx.outbox.add('billing.closeUser', { userId: user.id });
  ctx.audit.append('account.deleted', { actor: alias, ip });
  sendMail(ctx, { to: user.email, kind: 'account_deleted', subject: 'VoltCAD hesabınız silindi', text: 'Hesabınız ve bulut depodaki kişisel projeleriniz silindi. Bilgisayarınızdaki çizimler sizdedir. Bu işlemi siz yapmadıysanız bize yazın.' });
  ctx.store.persist(ctx.audit);
  return { deleted: true };
}

/** Kullanıcı kaydı ve ona bağlı her şey; denetim kaydında takma ad. Dönüş: takma ad */
export function removeUser(ctx, user, reason) {
  revokeAllSessions(ctx, user.id);
  dropDevices(ctx, user.id, reason);
  for (const [k, v] of ctx.store.t.emailTokens) if (v.user === user.id) ctx.store.del('emailTokens', k);
  if (reason === 'account_deleted') for (const [k, v] of ctx.store.t.invites) if (v.email === user.email) ctx.store.del('invites', k);
  const alias = 'deleted_' + sha256Hex('vc-del:' + user.id).slice(0, 16);
  ctx.store.del('users', user.id);
  ctx.audit.pseudonymize(user.id, alias);
  return alias;
}

export function setMarketingConsent(ctx, req) {
  const { user } = requireUser(ctx, req);
  user.consents = { ...(user.consents || {}), marketing: { granted: req.body.granted === true, at: ctx.now() } };
  ctx.audit.append('consent.marketing', { actor: user.id, ip: req.ip, details: { granted: req.body.granted === true } });
  ctx.store.persist(ctx.audit);
  return { body: { marketing_consent: user.consents.marketing.granted } };
}

export { VERIFY_TTL, RESET_TTL, DAY };
