// Lisans durumu yöneticisi — saf mantık (DOM ve ağ yok; depolama ve doğrulayıcılar enjekte edilir).
// Ayrıntı: docs/features/hesap-yetki.md
//
// Önbellek (storage.load / save; masaüstünde electron/ipc/license.cjs ile işletim sistemi kasasında ŞİFRELİ, web'de yalnız
// sayfa belleğinde):
//   {v:1, token, session: {access, refresh, accessExp} | null, account: {email, name, team} | null, lastSeen, revokedJti}
//   revokedJti: imzalı iptal listesinde görülen KENDİ belirtecimiz. Liste saklanmaz: büyüktür ve 24 saatte eskir; iptal ise
//   kalıcıdır (liste eskidi diye iptal edilmiş belirteç yeniden geçerli olmaz).
// Karar her zaman imzası doğrulanmış belirteçten verilir (verifyEntitlement); önbellekteki düz alanlar yalnız gösterim içindir.
import { verifyEntitlement, verifyRevocationList } from './token.js';
import { trialStatus, isFeature, CLOCK_ROLLBACK_TOLERANCE_MS } from './plans.js';

export const CACHE_VERSION = 1;

/** Bellek içi depolama (web varsayılanı, testler) */
export function memoryStorage() {
  let v = null;
  return { persistent: false, async load() { return v ? JSON.parse(v) : null; }, async save(o) { v = JSON.stringify(o); }, async clear() { v = null; } };
}

/**
 * config: {issuer, keys, mode} (src/license/keys.js resolveConfig)
 * storage: {load() → obj|null, save(obj), clear(), persistent?}
 * deviceHash: async () → base64url (masaüstü: license.deviceId; web: localStorage rastgele kimliğin özeti)
 */
export function createLicenseManager({ config, storage = memoryStorage(), deviceHash = async () => null, audience = 'voltcad-desktop', verifiers = undefined, now = () => Date.now() }) {
  let cache = { v: CACHE_VERSION, token: null, session: null, account: null, lastSeen: 0, revokedJti: null };
  let device = null;
  let result = null; // son verifyEntitlement sonucu
  let persistedSeen = 0;
  const listeners = new Set();
  const fire = () => { const s = state(); for (const fn of listeners) { try { fn(s); } catch { /* yok say */ } } };
  const vopts = () => ({ keys: config.keys, issuers: config.issuer ? [config.issuer] : [], audience, device, revoked: cache.revokedJti ? new Set([cache.revokedJti]) : null, lastSeen: cache.lastSeen, now: now(), ...(verifiers ? { verifiers } : {}) });

  // Depolama işlemleri sıraya girer: şifreleme eşzamansız olduğundan sırasız bitseler eski oturum yenisinin üzerine yazılırdı
  let queue = Promise.resolve();
  const enqueue = (fn) => (queue = queue.then(fn).catch(() => { /* kalıcı değil: bellekte sürer (NO_KEYRING) */ }));
  const persist = () => enqueue(() => storage.save(cache));

  /** Son değerlendirme + geçen süre: uygulama günlerce açık kalsa da süresi dolan belirteç geçerli sayılmaz */
  function current() {
    if (!result?.ok) return result;
    const t = now();
    if (t >= result.graceUntil) return { ...result, ok: false, status: 'expired', reason: 'expired', offline: false };
    // uygulama açıkken geri alınan saat de görülür; son görülen zaman yalnız belirteç geçerliyken ilerler (evaluate ile aynı kural)
    if (t + CLOCK_ROLLBACK_TOLERANCE_MS < cache.lastSeen) return { ...result, ok: false, status: 'clock', reason: 'rollback', offline: false };
    if (t > cache.lastSeen) {
      cache.lastSeen = t;
      if (t - persistedSeen > 3600000) { persistedSeen = t; persist(); }
    }
    return t >= result.expiresAt ? { ...result, status: 'offline', offline: true } : result;
  }

  async function evaluate() {
    result = cache.token ? await verifyEntitlement(cache.token, vopts()) : null;
    if (result?.ok && now() > cache.lastSeen) {
      cache.lastSeen = now();
      // saat geri alma koruması kalıcı olsun: son görülen zaman en çok saatte bir diske yazılır
      if (cache.lastSeen - persistedSeen > 3600000) { persistedSeen = cache.lastSeen; await persist(); }
    }
    fire();
    return result;
  }

  async function init() {
    try { device = await deviceHash(); } catch { device = null; }
    let c = null;
    try { c = await storage.load(); } catch { c = null; }
    if (c && c.v === CACHE_VERSION) { cache = Object.fromEntries(Object.keys(cache).map((k) => [k, c[k] ?? cache[k]])); persistedSeen = Number(cache.lastSeen) || 0; }
    await evaluate();
    return state();
  }

  function state() {
    const configured = !!config.issuer;
    const result = current();
    const c = result?.claims || null;
    const ok = !!result?.ok;
    const t = now();
    const trial = c?.trial ? trialStatus({ ends: c.trial.ends * 1000, extended: c.trial.extended }, t) : null;
    return {
      mode: config.mode, configured, issuer: config.issuer, device,
      signedIn: !!cache.session?.refresh || !!cache.session?.access,
      persistent: storage.persistent !== false, ...(storage.weak ? { weak: true } : {}),
      status: result ? result.status : 'none', reason: result?.reason || '',
      ok, offline: !!result?.offline,
      plan: ok ? c.plan : 'free', planUntil: ok && c.plan_until ? c.plan_until * 1000 : null,
      features: ok ? c.features.slice() : [],
      limits: ok ? { ...(c.limits || {}) } : {},
      seat: ok ? c.seat : null,
      watermark: ok ? (c.limits?.watermark || null) : null,
      expiresAt: result?.expiresAt ?? null, graceUntil: result?.graceUntil ?? null,
      offlineDaysLeft: result?.offline ? Math.max(0, Math.ceil((result.graceUntil - t) / 86400000)) : null,
      trial, account: cache.account ? { ...cache.account } : null,
    };
  }

  /**
   * Özellik kararı. Dönüş {allowed, mode, reason}
   *   reason: 'off' (kip kapalı) | 'ok' | 'not_signed_in' | 'no_entitlement' | 'expired' | 'revoked' | 'device' | 'clock' | 'invalid' | 'trial_ended'
   *   honor kipinde allowed=false olsa da arayüz "yine de devam et" sunar; strict kipinde açılmaz.
   */
  function decide(feature) {
    if (config.mode === 'off' || !config.issuer) return { allowed: true, mode: 'off', reason: 'off' };
    if (!isFeature(feature)) return { allowed: true, mode: config.mode, reason: 'ok' }; // bilinmeyen özellik kilitlenmez
    const result = current();
    if (!result) return { allowed: false, mode: config.mode, reason: cache.session ? 'no_entitlement' : 'not_signed_in' };
    if (result.status === 'expired' && result.claims.plan === 'trial' && now() >= (result.claims.trial?.ends || 0) * 1000) return { allowed: false, mode: config.mode, reason: 'trial_ended' };
    if (!result.ok) return { allowed: false, mode: config.mode, reason: result.status === 'invalid' ? 'invalid' : result.status };
    return result.claims.features.includes(feature) ? { allowed: true, mode: config.mode, reason: 'ok' } : { allowed: false, mode: config.mode, reason: 'no_entitlement' };
  }

  return {
    init, state, decide, evaluate,
    has: (f) => decide(f).allowed,
    get config() { return config; },
    get session() { return cache.session ? { ...cache.session } : null; },
    get token() { return cache.token; },
    /** Sunucudan gelen yeni belirteç: doğrulanmazsa önbelleğe ALINMAZ. Dönüş: verifyEntitlement sonucu */
    async setToken(token) {
      const r = await verifyEntitlement(token, { ...vopts(), lastSeen: 0 });
      if (!r.ok) return r;
      cache.token = token;
      // sunucunun yeni imzaladığı belirteç saatin doğru olduğunu gösterir: bir kez ileri kaymış saat uygulamayı kilitli bırakmasın
      cache.lastSeen = now();
      await persist();
      await evaluate();
      return r;
    },
    async setSession(session) { cache.session = session ? { ...session } : null; fire(); await persist(); },
    async setAccount(account) { cache.account = account ? { email: String(account.email || ''), name: String(account.name || ''), team: account.team || null } : null; await persist(); fire(); },
    /** İmzalı iptal listesi (doğrulanırsa saklanır ve belirteç yeniden değerlendirilir). Dönüş: bool */
    async setRevocations(listToken) {
      const r = await verifyRevocationList(listToken, { keys: config.keys, issuers: config.issuer ? [config.issuer] : [], now: now(), ...(verifiers ? { verifiers } : {}) });
      if (!r.ok) return false;
      const jti = result?.claims?.jti;
      // iptal kalıcıdır: listede artık görünmese de (sunucu süresi geçen kaydı siler) geri alınmaz
      if (jti && r.jti.has(jti)) cache.revokedJti = jti;
      await persist();
      await evaluate();
      return true;
    },
    /** Sunucu bu cihazı artık tanımıyor (kaldırılmış): eldeki belirteç hemen iptal sayılır */
    async revokeCurrent() {
      const jti = result?.claims?.jti;
      if (!jti) return false;
      cache.revokedJti = jti;
      await persist();
      await evaluate();
      return true;
    },
    /** Çıkış: önbellek ve oturum silinir (cihaz kimliği kalır) */
    async signOut() {
      cache = { v: CACHE_VERSION, token: null, session: null, account: null, lastSeen: cache.lastSeen, revokedJti: null };
      result = null;
      fire();
      await enqueue(() => storage.clear());
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
