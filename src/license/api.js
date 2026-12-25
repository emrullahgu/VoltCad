// Hesap sunucusu istemcisi — saf mantık. Ağ çağrısı enjekte edilir: send({url, method, headers, body, summary}) → yanıt
// ({ok, status, json(), text()}). Uygulamada send = çıkış kapısı (egressSend, hedef 'voltcad-account'): rıza ve her gönderimde
// önizleme kapıdan geçer (KVKK). Sunucu: server/src/app.js uç noktaları.
//
// Oturum: {access, refresh, accessExp}. Erişim belirteci süresi dolmuşsa ya da 401 gelirse yenileme belirteciyle BİR kez
// yenilenip yeniden denenir; yenileme belirteci döner (eskisi geçersizleşir) ve onSession ile kalıcı önbelleğe yazılır.
import { CLIENTS, tokenRequestBody } from './pkce.js';
import { t } from '../i18n.js';

export class ApiError extends Error {
  constructor(status, error, description = '', extra = {}) { super(description || error); this.name = 'ApiError'; this.status = status; this.error = error; this.extra = extra; }
}

export function createAccountApi({ issuer, send, client = 'desktop', now = () => Date.now(), onSession = () => {} }) {
  const clientId = CLIENTS[client] || CLIENTS.desktop;
  let session = null;

  async function call(path, { method = 'GET', body = undefined, form = undefined, auth = true, summary = '' } = {}) {
    const headers = { accept: 'application/json' };
    let payload;
    if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; payload = tokenRequestBody(form); }
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    if (auth) {
      if (!session?.access) throw new ApiError(401, 'not_signed_in', t('Giriş yapılmadı'));
      headers.authorization = `Bearer ${session.access}`;
    }
    const res = await send({ url: new URL(path, issuer).toString(), method, headers, body: payload, summary });
    let j = null;
    try { j = await res.json(); } catch { j = null; }
    if (!res.ok) { const { error, error_description: d, ...extra } = j || {}; throw new ApiError(res.status, error || 'http_' + res.status, d || '', extra); }
    return j || {};
  }

  function setSession(tok) {
    session = tok ? { access: tok.access_token || tok.access, refresh: tok.refresh_token || tok.refresh || session?.refresh || null, accessExp: tok.expires_in ? now() + tok.expires_in * 1000 - 30000 : (tok.accessExp ?? 0) } : null;
    try { onSession(session ? { ...session } : null); } catch { /* yok say */ }
    return session;
  }

  // Eşzamanlı çağrılar TEK yenilemeyi paylaşır: aynı yenileme belirteci iki kez gönderilirse sunucu bunu çalınma sayar ve
  // bütün oturumu kapatır (RFC 9700 §4.14.2)
  let refreshing = null;
  const refreshSession = () => (refreshing ||= doRefresh().finally(() => { refreshing = null; }));
  async function doRefresh() {
    if (!session?.refresh) throw new ApiError(401, 'not_signed_in', t('Oturum süresi doldu; yeniden giriş yapın'));
    const mine = session.refresh;
    try {
      const tok = await call('/oauth/token', { method: 'POST', auth: false, form: { grant_type: 'refresh_token', refresh_token: session.refresh, client_id: clientId }, summary: t('Oturum yenileme') });
      if (session?.refresh !== mine) throw new ApiError(401, 'not_signed_in', t('Giriş yapılmadı')); // bu arada çıkış yapıldı: geç gelen yanıt oturumu geri açmaz
      return setSession(tok);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400 && session?.refresh === mine) setSession(null); // döndürülmüş / iptal edilmiş: oturum kapandı
      throw err;
    }
  }

  /** Oturumlu çağrı: süresi dolmuşsa önce yenile; 401'de bir kez yenileyip yeniden dene */
  async function authed(path, opts = {}) {
    if (session?.refresh && (refreshing || (session.accessExp && now() >= session.accessExp))) await refreshSession();
    const used = session?.access;
    try { return await call(path, opts); } catch (err) {
      if (err instanceof ApiError && err.status === 401 && session?.refresh) {
        if (session.access === used) await refreshSession(); // bu arada başka çağrı yenilediyse yalnız yeniden dene
        return call(path, opts);
      }
      throw err;
    }
  }

  return {
    clientId,
    get session() { return session ? { ...session } : null; },
    setSession,
    signedIn: () => !!session?.access,
    async exchangeCode({ code, redirectUri, verifier }) {
      const tok = await call('/oauth/token', { method: 'POST', auth: false, form: { grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier }, summary: t('Giriş: yetkilendirme kodunun belirtece çevrilmesi') });
      return setSession(tok);
    },
    refreshSession,
    async signOut() {
      const r = session?.refresh;
      setSession(null);
      if (r) { try { await call('/oauth/revoke', { method: 'POST', auth: false, form: { token: r, client_id: clientId }, summary: t('Çıkış: oturumun sunucuda kapatılması') }); } catch { /* yerelde çıkış yapıldı */ } }
    },
    me: () => authed('/v1/me', { summary: t('Hesap bilgisi') }),
    activate: ({ device, deviceName, clientKind }) => authed('/v1/entitlements/activate', { method: 'POST', body: { device, device_name: deviceName || '', client: clientKind || client }, summary: t('Cihaz etkinleştirme (yalnız cihaz özeti gönderilir)') }),
    refreshEntitlement: ({ device }) => authed('/v1/entitlements/refresh', { method: 'POST', body: { device }, summary: t('Yetki belirtecinin yenilenmesi') }),
    /** Diğer VoltCAD sunucuları için kısa ömürlü belirteç (ör. audience 'voltcad-storage'); dönüş {token, expires_in} */
    serviceToken: ({ audience, device }) => authed('/v1/entitlements/service-token', { method: 'POST', body: { audience, device }, summary: t('Bulut hizmeti için kısa ömürlü belirteç') }),
    devices: () => authed('/v1/devices', { summary: t('Cihaz listesi') }),
    deactivateDevice: (id) => authed(`/v1/devices/${encodeURIComponent(id)}`, { method: 'DELETE', summary: t('Cihazın kaldırılması') }),
    revocations: () => call('/v1/revocations', { auth: false, summary: t('İptal listesi') }),
    trialStart: () => authed('/v1/trial/start', { method: 'POST', summary: t('Deneme başlatma') }),
    trialExtend: () => authed('/v1/trial/extend', { method: 'POST', summary: t('Deneme uzatma') }),
    /** Hizmet metinlerinin onay kanıtı (src/ext/legal.js requireAcceptance('signup')); dönüş {legal_pending} */
    acceptLegal: (proof) => authed('/v1/account/legal', { method: 'POST', body: { proof }, summary: t('Yasal metin onayı (metin sürümü, özeti ve zaman)') }),
    // ödeme birimi (server/billing) hesap sunucusunun kökenindedir
    billingPrices: () => call('/billing/prices', { auth: false, summary: t('Abonelik fiyatları') }),
    billingMe: () => authed('/billing/me', { summary: t('Abonelik bilgisi') }),
    billingOrder: (o) => authed('/billing/orders', { method: 'POST', body: o, summary: t('Sipariş hazırlama (plan ve fatura bilgileri)') }),
    billingCheckout: (o) => authed('/billing/checkout', { method: 'POST', body: o, summary: t('Ödeme sayfasının açılması (sipariş no, yasal onay kanıtı, fatura bilgileri)') }),
    billingCancel: (id, opts = {}) => authed(`/billing/subscriptions/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: opts, summary: t('Abonelik iptali') }),
    billingResume: (id, { textVersion } = {}) => authed(`/billing/subscriptions/${encodeURIComponent(id)}/resume`, { method: 'POST', body: { textVersion }, summary: t('Abonelik iptalinden vazgeçme') }),
    exportData: () => authed('/v1/account/export', { summary: t('KVKK: kişisel verilerin dökümü') }),
    // Hesap silme, MFA kapatma ve kurtarma kodu yenileme burada YOK: parola isterler ve parola uygulamaya girilmez; sunucunun
    // /account/delete ve /account/mfa sayfalarında (sistem tarayıcısı) yapılır.
    setMarketingConsent: (granted) => authed('/v1/account/consents/marketing', { method: 'POST', body: { granted: granted === true }, summary: t('Ticari ileti onayı') }),
    mfaEnroll: () => authed('/v1/mfa/totp/enroll', { method: 'POST', summary: t('İki adımlı doğrulama kaydı') }),
    mfaConfirm: (code) => authed('/v1/mfa/totp/confirm', { method: 'POST', body: { code }, summary: t('İki adımlı doğrulama onayı') }),
    team: (id) => authed(`/v1/teams/${encodeURIComponent(id)}`, { summary: t('Ekip bilgisi') }),
    createTeam: (name) => authed('/v1/teams', { method: 'POST', body: { name }, summary: t('Ekip kurma') }),
    invite: (id, { email, role }) => authed(`/v1/teams/${encodeURIComponent(id)}/invites`, { method: 'POST', body: { email, role }, summary: t('Ekibe davet (davet edilen e-posta adresi gönderilir)') }),
    cancelInvite: (id, inviteId) => authed(`/v1/teams/${encodeURIComponent(id)}/invites/${encodeURIComponent(inviteId)}`, { method: 'DELETE', summary: t('Davet iptali') }),
    acceptInvite: (token) => authed('/v1/teams/invites/accept', { method: 'POST', body: { token }, summary: t('Ekip davetini kabul') }),
    removeMember: (id, userId) => authed(`/v1/teams/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE', summary: t('Ekipten çıkarma') }),
    setRole: (id, userId, role) => authed(`/v1/teams/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { method: 'PATCH', body: { role }, summary: t('Ekip rolü') }),
  };
}
