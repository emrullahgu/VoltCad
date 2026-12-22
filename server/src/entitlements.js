// Yetki servisi: Ed25519 imzalı kısa ömürlü yetki belirteci (JWS, typ "vc-ent+jwt"), cihaz etkinleştirme (koltuk başına
// sınır), çevrimdışı tolerans, iptal listesi, deneme (30 gün + bir kez 14 gün, kart yok).
//
// Belirteç talepleri (claims):
//   v:1, iss, aud ('voltcad-desktop' | 'voltcad-web'), sub, jti, iat, nbf, exp (iat + TOKEN_TTL_HOURS),
//   grace (iat + OFFLINE_GRACE_DAYS: ağ yokken bu ana kadar geçerli), plan, features[], limits{devicesPerSeat, cloudGb,
//   watermark}, seat {team, role} | null (etkin koltuk), member {team, role} | null (üyelik; ekip aboneliği bitse de), trial {ends, extended} | null, dev (cihaz özeti, base64url SHA-256), ev (e-posta doğrulandı)
// Deneme belirteci denemenin bittiği anı AŞMAZ (çevrimdışı kalarak uzatılamaz). Ücretli aboneliklerde tolerans sürer:
// çevrimdışı müşteri aboneliğini yenilemiş olabilir.
// Cihaz kimliği istemcide üretilir; sunucuya yalnız özeti gelir (KVKK md. 4 veri en aza indirme).
import { HttpError } from './http.js';
import { requireUser, planOf, teamOf, trialMark, legalPending } from './accounts.js';
import { signJws } from './keys.js';
import { newId, DAY, HOUR, normEmail } from './util.js';
import { featuresFor, limitsFor, PLANS, isPlan, trialStatus, TRIAL_DAYS, TRIAL_EXTENSION_DAYS, OFFLINE_GRACE_DAYS, TOKEN_TTL_HOURS } from '../../src/license/plans.js';

export const ENT_TYP = 'vc-ent+jwt';
export const REVOC_TYP = 'vc-revoc+jwt';
export const SERVICE_TYP = 'vc-svc+jwt';
export const SERVICE_AUDIENCES = Object.freeze(['voltcad-storage']);
const SERVICE_TTL_S = 600;
const DEVICE_RE = /^[A-Za-z0-9_-]{43}$/;
const AUDIENCES = { desktop: 'voltcad-desktop', web: 'voltcad-web' };

/** Abonelik bitişi: sonlu, pozitif ms zaman damgası (geçmiş = bitmiş). Eksik / 0 / dizgi reddedilir: sessizce süre VERİLMEZ */
export function parseUntil(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new HttpError(400, 'invalid_until', 'until: milisaniye cinsinden zaman damgası gerekli');
  return v;
}

export function createEntitlements(ctx) {
  /** Ekip talepleri: seat yalnız etkin koltukta (yazma), member her üyede (abonelik bitse de ekip klasörünü okuma) */
  function teamClaims(user, plan) {
    const tm = teamOf(ctx, user.id);
    const ref = tm ? { team: tm.team.id, role: tm.role } : null;
    return { seat: plan.source === 'team' ? ref : null, member: ref };
  }

  async function issue(user, device) {
    const plan = planOf(ctx, user);
    const now = ctx.now();
    const iat = Math.floor(now / 1000);
    const jti = newId('e_');
    const cap = plan.source === 'trial' ? Math.max(iat + 1, Math.floor(plan.until / 1000)) : Infinity;
    const exp = Math.min(iat + TOKEN_TTL_HOURS * 3600, cap);
    const grace = Math.min(iat + OFFLINE_GRACE_DAYS * 86400, cap);
    const claims = {
      v: 1, iss: ctx.config.issuer, aud: AUDIENCES[device.client] || AUDIENCES.desktop, sub: user.id, jti, iat, nbf: iat - 60, exp, grace,
      plan: plan.plan, features: featuresFor(plan.plan, { role: plan.role }), limits: limitsFor(plan.plan),
      ...teamClaims(user, plan),
      trial: user.trial ? { ends: Math.floor(user.trial.ends / 1000), extended: !!user.trial.extended } : null,
      plan_until: plan.until ? Math.floor(plan.until / 1000) : null,
      dev: device.hash, ev: !!user.emailVerified,
    };
    ctx.store.put('issued', jti, { user: user.id, device: device.id, until: grace * 1000 });
    return signJws(ctx.keyset, claims, { typ: ENT_TYP });
  }

  function revokeTokens(match, reason) {
    for (const [jti, rec] of ctx.store.t.issued) if (match(rec)) ctx.store.put('revoked', jti, { until: rec.until, reason });
  }
  function revokeDevice(device, reason = 'deactivated') {
    device.active = false;
    revokeTokens((rec) => rec.device === device.id, reason);
  }

  /**
   * Kademe değiştiren işlem: kademesi düşen kullanıcıların eldeki belirteçleri iptal edilir (iade / iptal sonrası çevrimdışı
   * tolerans boyunca eski kademe sürmesin; cihazlar etkin kalır).
   */
  function applyPlanChange(userIds, change) {
    const rank = (id) => { const u = ctx.store.get('users', id); return u ? PLANS[planOf(ctx, u).plan].rank : 0; };
    const before = new Map(userIds.map((id) => [id, rank(id)]));
    change();
    for (const [id, r] of before) if (rank(id) < r) revokeTokens((rec) => rec.user === id, 'plan_changed');
  }

  function devicesOf(userId) { return ctx.store.filter('devices', (d) => d.user === userId); }

  /**
   * Cihaz sınırı. Sınır her belirteçte denetlenir: ücretsizken (sınırsız) çok cihaz etkinleştirip sonra abone olan ya da
   * kademesi düşen hesapta yalnız en önce etkinleştirilen devicesPerSeat cihaz belirteç alır; fazlası kaldırılmalıdır.
   */
  function checkDeviceLimit(user, plan, dev, ip) {
    if (plan.plan === 'free') return;
    const max = PLANS[plan.plan].devicesPerSeat;
    const active = devicesOf(user.id).filter((d) => d.active).sort((a, b) => (a.activatedAt ?? a.createdAt) - (b.activatedAt ?? b.createdAt));
    const at = dev && dev.active ? active.indexOf(dev) : active.length;
    if (at < max) return;
    ctx.audit.append('device.limit', { actor: user.id, ip, details: { used: active.length, max } });
    throw new HttpError(409, 'device_limit', `Bu abonelikte en çok ${max} cihaz etkin olabilir`, { devices: listView(user.id), devices_max: max });
  }

  /** POST /v1/entitlements/activate {device, device_name?, client?} */
  async function activate(req) {
    const { user } = requireUser(ctx, req);
    if (!ctx.limiter.hit('entitlement', user.id).ok) throw new HttpError(429, 'rate_limited');
    const hash = String(req.body.device || '');
    if (!DEVICE_RE.test(hash)) throw new HttpError(400, 'invalid_device', 'Cihaz özeti geçersiz');
    const client = req.body.client === 'web' ? 'web' : 'desktop';
    const plan = planOf(ctx, user);
    if (plan.plan !== 'free' && !user.emailVerified) throw new HttpError(403, 'email_unverified', 'Önce e-posta adresinizi doğrulayın');
    let dev = ctx.store.find('devices', (d) => d.user === user.id && d.hash === hash);
    checkDeviceLimit(user, plan, dev, req.ip);
    if (!dev || !dev.active) {
      if (dev) { dev.active = true; dev.activatedAt = ctx.now(); }
      else {
        const id = newId('d_');
        dev = ctx.store.put('devices', id, { id, user: user.id, hash, name: String(req.body.device_name || '').slice(0, 80), client, createdAt: ctx.now(), activatedAt: ctx.now(), lastSeen: ctx.now(), active: true });
      }
      ctx.audit.append('device.activated', { actor: user.id, ip: req.ip, details: { device: dev.id, client } });
    }
    dev.lastSeen = ctx.now();
    dev.client = client;
    const token = await issue(user, dev);
    ctx.store.persist(ctx.audit);
    return { body: { token, device_id: dev.id, devices_used: devicesOf(user.id).filter((d) => d.active).length, devices_max: PLANS[plan.plan].devicesPerSeat } };
  }

  /** POST /v1/entitlements/refresh {device} — yalnız etkin cihaz */
  async function refresh(req) {
    const { user } = requireUser(ctx, req);
    if (!ctx.limiter.hit('entitlement', user.id).ok) throw new HttpError(429, 'rate_limited');
    const hash = String(req.body.device || '');
    const dev = ctx.store.find('devices', (d) => d.user === user.id && d.hash === hash);
    if (!dev || !dev.active) throw new HttpError(403, 'device_inactive', 'Bu cihaz etkin değil; yeniden etkinleştirin');
    checkDeviceLimit(user, planOf(ctx, user), dev, req.ip);
    dev.lastSeen = ctx.now();
    const token = await issue(user, dev);
    ctx.store.persist(ctx.audit);
    return { body: { token, device_id: dev.id } };
  }

  /**
   * POST /v1/entitlements/service-token {audience, device} — diğer VoltCAD sunucuları (bulut depo Ü6.9) için 10 dakikalık
   * belirteç. Uzun ömürlü yetki belirteci başka hizmete gönderilmez; hizmet yalnız kendi aud değerini ve bu typ'i kabul eder.
   * Sözleşme (server/storage/src/auth.js): typ, kid, iss, aud, sub, iat, nbf, exp, plan, features, limits, seat, member, dev.
   */
  async function serviceToken(req) {
    const { user } = requireUser(ctx, req);
    if (!ctx.limiter.hit('entitlement', user.id).ok) throw new HttpError(429, 'rate_limited');
    const audience = String(req.body.audience || '');
    if (!SERVICE_AUDIENCES.includes(audience)) throw new HttpError(400, 'invalid_audience');
    const dev = ctx.store.find('devices', (d) => d.user === user.id && d.hash === String(req.body.device || ''));
    if (!dev || !dev.active) throw new HttpError(403, 'device_inactive', 'Bu cihaz etkin değil; yeniden etkinleştirin');
    const plan = planOf(ctx, user);
    checkDeviceLimit(user, plan, dev, req.ip);
    const iat = Math.floor(ctx.now() / 1000);
    const token = await signJws(ctx.keyset, {
      v: 1, iss: ctx.config.issuer, aud: audience, sub: user.id, jti: newId('s_'), iat, nbf: iat - 60, exp: iat + SERVICE_TTL_S,
      plan: plan.plan, features: featuresFor(plan.plan, { role: plan.role }), limits: limitsFor(plan.plan),
      ...teamClaims(user, plan), dev: dev.hash,
    }, { typ: SERVICE_TYP });
    return { body: { token, expires_in: SERVICE_TTL_S } };
  }

  const listView = (userId) => devicesOf(userId).map((d) => ({ id: d.id, device: d.hash, name: d.name, client: d.client, created_at: d.createdAt, last_seen: d.lastSeen, active: d.active }));

  function listDevices(req) { const { user } = requireUser(ctx, req); return { body: { devices: listView(user.id), devices_max: PLANS[planOf(ctx, user).plan].devicesPerSeat } }; }

  function deactivate(req) {
    const { user } = requireUser(ctx, req);
    const dev = ctx.store.get('devices', req.params.id);
    if (!dev || dev.user !== user.id) throw new HttpError(404, 'not_found');
    revokeDevice(dev);
    ctx.audit.append('device.deactivated', { actor: user.id, ip: req.ip, details: { device: dev.id } });
    ctx.store.persist(ctx.audit);
    return { body: { ok: true } };
  }

  /** GET /v1/revocations — herkese açık, imzalı iptal listesi (yalnız rastgele jti değerleri: kişisel veri yok) */
  async function revocations() {
    ctx.store.sweep();
    const iat = Math.floor(ctx.now() / 1000);
    const jti = [...ctx.store.t.revoked.keys()].sort();
    return { body: { list: await signJws(ctx.keyset, { v: 1, iss: ctx.config.issuer, iat, exp: iat + 24 * 3600, jti }, { typ: REVOC_TYP }) } };
  }

  /** POST /v1/trial/start — hesap başına bir kez, doğrulanmış e-posta, kart yok */
  function trialStart(req) {
    const { user } = requireUser(ctx, req);
    if (!user.emailVerified) throw new HttpError(403, 'email_unverified', 'Deneme için e-posta adresinizi doğrulayın');
    const legal = legalPending(ctx, user);
    if (legal.length) throw new HttpError(403, 'legal_required', 'Önce güncel hizmet koşullarını ve aydınlatma metnini onaylayın', { ids: legal });
    if (user.trial || trialMark(ctx, user.email)) throw new HttpError(409, 'trial_used', 'Bu hesap denemeyi daha önce kullandı');
    const now = ctx.now();
    user.trial = { start: now, ends: now + TRIAL_DAYS * DAY, extended: false };
    ctx.audit.append('trial.started', { actor: user.id, ip: req.ip });
    ctx.store.persist(ctx.audit);
    return { body: { trial: { ...trialStatus(user.trial, now), ends: user.trial.ends } } };
  }
  /** POST /v1/trial/extend — bir kez 14 gün */
  function trialExtend(req) {
    const { user } = requireUser(ctx, req);
    const now = ctx.now();
    const st = trialStatus(user.trial, now);
    if (!st.canExtend) throw new HttpError(409, 'trial_not_extendable', user.trial?.extended ? 'Deneme daha önce uzatıldı' : 'Uzatılabilir bir deneme yok');
    user.trial.ends = Math.max(user.trial.ends, now) + TRIAL_EXTENSION_DAYS * DAY;
    user.trial.extended = true;
    ctx.audit.append('trial.extended', { actor: user.id, ip: req.ip });
    ctx.store.persist(ctx.audit);
    return { body: { trial: { ...trialStatus(user.trial, now), ends: user.trial.ends } } };
  }

  /**
   * Abonelik uygula (ödeme birimi Ü6.3'ün webhook'u ya da yönetici uç noktası çağırır). plan: standard | pro | edu | free.
   * until: ms (free dışında zorunlu; geçmiş zaman = bitmiş). source: 'billing' → user.subscription,
   * 'admin' → user.grant. İkisi ayrı durur: satın alma, iptal ya da iade yönetici atamasını silmez; planOf iyisini seçer.
   * Dönüş: kullanıcı.
   */
  function applySubscription({ email, userId, plan, until, source = 'admin' }) {
    const user = userId ? ctx.store.get('users', userId) : ctx.store.userByEmail(normEmail(email));
    if (!user) throw new HttpError(404, 'not_found', 'Kullanıcı yok');
    if (!isPlan(plan) || plan === 'trial' || plan === 'team') throw new HttpError(400, 'invalid_plan');
    const subscription = plan === 'free' ? null : { plan, until: parseUntil(until), source: source === 'billing' ? 'billing' : 'admin' };
    applyPlanChange([user.id], () => {
      // eski kayıt: yönetici ataması subscription alanında duruyordu
      if (user.subscription && user.subscription.source !== 'billing') { user.grant ??= user.subscription; user.subscription = null; }
      user[source === 'billing' ? 'subscription' : 'grant'] = subscription;
    });
    ctx.audit.append('subscription.applied', { actor: user.id, details: { plan, until: subscription?.until ?? null, source } });
    ctx.store.persist(ctx.audit);
    return user;
  }

  return { issue, activate, refresh, serviceToken, listDevices, deactivate, revocations, trialStart, trialExtend, applySubscription, applyPlanChange, revokeDevice, HOUR };
}
