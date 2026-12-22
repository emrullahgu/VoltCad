// Yetki servisi: Ed25519 imzalı kısa ömürlü yetki belirteci (JWS, typ "vc-ent+jwt"), cihaz etkinleştirme (koltuk başına
// sınır), çevrimdışı tolerans, iptal listesi, deneme (30 gün + bir kez 14 gün, kart yok).
//
// Belirteç talepleri (claims):
//   v:1, iss, aud ('voltcad-desktop' | 'voltcad-web'), sub, jti, iat, nbf, exp (iat + TOKEN_TTL_HOURS),
//   grace (iat + OFFLINE_GRACE_DAYS: ağ yokken bu ana kadar geçerli), plan, features[], limits{devicesPerSeat, cloudGb,
//   watermark}, seat {team, role} | null, trial {ends, extended} | null, dev (cihaz özeti, base64url SHA-256), ev (e-posta doğrulandı)
// Cihaz kimliği istemcide üretilir; sunucuya yalnız özeti gelir (KVKK md. 4 veri en aza indirme).
import { HttpError } from './http.js';
import { requireUser, planOf, teamOf } from './accounts.js';
import { signJws } from './keys.js';
import { newId, DAY, HOUR, normEmail } from './util.js';
import { featuresFor, limitsFor, PLANS, isPlan, trialStatus, TRIAL_DAYS, TRIAL_EXTENSION_DAYS, OFFLINE_GRACE_DAYS, TOKEN_TTL_HOURS } from '../../src/license/plans.js';

export const ENT_TYP = 'vc-ent+jwt';
export const REVOC_TYP = 'vc-revoc+jwt';
const DEVICE_RE = /^[A-Za-z0-9_-]{43}$/;
const AUDIENCES = { desktop: 'voltcad-desktop', web: 'voltcad-web' };

export function createEntitlements(ctx) {
  async function issue(user, device) {
    const plan = planOf(ctx, user);
    const now = ctx.now();
    const iat = Math.floor(now / 1000);
    const tm = teamOf(ctx, user.id);
    const jti = newId('e_');
    const exp = iat + TOKEN_TTL_HOURS * 3600;
    const grace = iat + OFFLINE_GRACE_DAYS * 86400;
    const claims = {
      v: 1, iss: ctx.config.issuer, aud: AUDIENCES[device.client] || AUDIENCES.desktop, sub: user.id, jti, iat, nbf: iat - 60, exp, grace,
      plan: plan.plan, features: featuresFor(plan.plan, { role: plan.role }), limits: limitsFor(plan.plan),
      seat: plan.source === 'team' && tm ? { team: tm.team.id, role: tm.role } : null,
      trial: user.trial ? { ends: Math.floor(user.trial.ends / 1000), extended: !!user.trial.extended } : null,
      plan_until: plan.until ? Math.floor(plan.until / 1000) : null,
      dev: device.hash, ev: !!user.emailVerified,
    };
    ctx.store.put('issued', jti, { user: user.id, device: device.id, until: grace * 1000 });
    return signJws(ctx.keyset, claims, { typ: ENT_TYP });
  }

  function revokeDevice(device, reason = 'deactivated') {
    device.active = false;
    for (const [jti, rec] of ctx.store.t.issued) if (rec.device === device.id) ctx.store.put('revoked', jti, { until: rec.until, reason });
  }

  function devicesOf(userId) { return ctx.store.filter('devices', (d) => d.user === userId); }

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
    if (!dev || !dev.active) {
      const max = PLANS[plan.plan].devicesPerSeat;
      const used = devicesOf(user.id).filter((d) => d.active).length;
      if (plan.plan !== 'free' && used >= max) {
        ctx.audit.append('device.limit', { actor: user.id, ip: req.ip, details: { used, max } });
        throw new HttpError(409, 'device_limit', `Bu abonelikte en çok ${max} cihaz etkin olabilir`, { devices: listView(user.id), devices_max: max });
      }
      if (dev) dev.active = true;
      else {
        const id = newId('d_');
        dev = ctx.store.put('devices', id, { id, user: user.id, hash, name: String(req.body.device_name || '').slice(0, 80), client, createdAt: ctx.now(), lastSeen: ctx.now(), active: true });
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
    dev.lastSeen = ctx.now();
    const token = await issue(user, dev);
    ctx.store.persist(ctx.audit);
    return { body: { token, device_id: dev.id } };
  }

  const listView = (userId) => devicesOf(userId).map((d) => ({ id: d.id, name: d.name, client: d.client, created_at: d.createdAt, last_seen: d.lastSeen, active: d.active }));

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
    if (user.trial) throw new HttpError(409, 'trial_used', 'Bu hesap denemeyi daha önce kullandı');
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
   * until: ms. Dönüş: kullanıcı.
   */
  function applySubscription({ email, userId, plan, until }) {
    const user = userId ? ctx.store.get('users', userId) : ctx.store.userByEmail(normEmail(email));
    if (!user) throw new HttpError(404, 'not_found', 'Kullanıcı yok');
    if (!isPlan(plan) || plan === 'trial' || plan === 'team') throw new HttpError(400, 'invalid_plan');
    user.subscription = plan === 'free' ? null : { plan, until: Number(until) || ctx.now() + 365 * DAY };
    ctx.audit.append('subscription.applied', { actor: user.id, details: { plan, until: user.subscription?.until ?? null } });
    ctx.store.persist(ctx.audit);
    return user;
  }

  return { issue, activate, refresh, listDevices, deactivate, revocations, trialStart, trialExtend, applySubscription, revokeDevice, HOUR };
}
