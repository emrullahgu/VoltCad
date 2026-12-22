// Bulut hizmetlerine gönderilecek kısa ömürlü belirtecin kaynağı — saf mantık (ağ ve yönetici enjekte edilir). Bulut depoya YALNIZ
// bu belirteç gider: hesap sunucusunun depoya özel verdiği, 10 dakikalık 'vc-svc+jwt' (aud 'voltcad-storage'). Genel yetki
// belirteci, erişim ve yenileme belirteçleri başka sunucuya GÖNDERİLMEZ.
//
//   get()                 önbellekteki belirteç (süresi dolmaya yakınsa yenisi) ya da null (giriş yapılmamış)
//   get({refresh: true})  önbelleği atla: depo 401 / TOKEN_STALE döndü (üye çıkarıldı, kademe değişti)
// Belirteç yalnız bellektedir; çıkışta ve yetki belirteci değişince düşer.
import { t } from '../i18n.js';
import { verifyServiceToken } from './token.js';

export const STORAGE_AUDIENCE = 'voltcad-storage';
const MARGIN_MS = 60000; // süre dolmadan bu kadar önce yenilenir (yükleme sırasında bitmesin)

/** getApi: () → createAccountApi(...) | null; manager: createLicenseManager(...) */
export function createServiceTokenSource({ getApi, manager, audience = STORAGE_AUDIENCE, now = () => Date.now(), verifiers = undefined }) {
  let cached = null, inflight = null, owner = '';
  const drop = () => { cached = null; inflight = null; };
  // hesap ya da yetki değişti: eski kademenin / kullanıcının belirteci kullanılmaz (sürmekte olan istek de sayılmaz)
  const key = () => (manager.state().signedIn ? manager.token || '-' : '');
  manager.onChange(() => { const k = key(); if (k !== owner) { owner = k; drop(); } });

  async function fetchToken(api) {
    const mine = owner = key();
    const { device } = manager.state();
    const r = await api.serviceToken({ audience, device });
    const { issuer, keys } = manager.config;
    const v = await verifyServiceToken(r?.token, { keys, issuers: [issuer], audience, device, ...(verifiers ? { verifiers } : {}) });
    if (!v.ok) throw new Error(t('Bulut hizmeti belirteci doğrulanamadı ({reason}). Uygulama sürümünüz güncel mi?', { reason: v.reason }));
    if (key() !== mine) return null; // bu arada çıkış yapıldı ya da hesap değişti
    // ömür sunucunun bildirdiği süreden: bilgisayarın saati yanlış olsa da doğru yenilenir
    cached = { token: r.token, until: now() + Math.max(0, Math.min(Number(r.expires_in) || 0, 3600) * 1000 - MARGIN_MS) };
    return r.token;
  }

  return {
    async get({ refresh = false } = {}) {
      const api = getApi();
      if (!api || !api.signedIn() || !manager.state().device) { drop(); return null; }
      if (!refresh && cached && now() < cached.until && owner === key()) return cached.token;
      if (!inflight) { const p = fetchToken(api).finally(() => { if (inflight === p) inflight = null; }); inflight = p; }
      return inflight; // eşzamanlı istekler tek belirteci (ve tek önizlemeyi) paylaşır
    },
    clear: drop,
  };
}
