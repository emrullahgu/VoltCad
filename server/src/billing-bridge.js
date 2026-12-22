// Ödeme birimi (server/billing) ↔ hesap / yetki köprüsü. Ödeme birimi abonelik durumunu bilir, hesap sunucusu yetkiyi verir:
//   onEntitlementChange(userId) → aboneliklerin TAMAMI yeniden okunur → applySubscription / applyTeamSubscription
// until her zaman pozitif milisaniyedir; biten ekip aboneliğinde geçmiş bir an gönderilir. Köprü yinelenebilirdir: aynı durum
// ikinci kez uygulanmaz, kaçırılan değişiklik reconcile() ile (açılışta ve saatte bir) yakalanır.
//
// Deneme TEK yerdedir: hesap sunucusu (/v1/trial/*). Ödeme biriminin kendi deneme uçları kapatılır (attach), yoksa bir kullanıcı
// iki deneme alırdı.
import { HttpError } from './http.js';
import { requireUser, teamOf } from './accounts.js';
import { PLANS } from '../../src/license/plans.js';

/** Ödeme birimindeki plan adı → yetki kademesi */
const PLAN_OF = { standard: 'standard', pro: 'pro', education: 'edu', edu: 'edu' };
const later = (a, b) => (!a || b.until > a.until ? b : a);

export function createBillingBridge(app) {
  const { ctx } = app;
  let service = null;
  const queues = new Map(); // kullanıcı → sıradaki eşitleme (eski okuma yenisinin üzerine yazmasın)

  /** node:http isteği → {userId, email, isAdmin} ya da null */
  async function authenticate(req) {
    const m = /^Bearer ([A-Za-z0-9._~+/=-]+)$/.exec(String(req.headers.authorization || ''));
    if (!m) return null;
    if (ctx.isAdmin(m[1])) return { userId: 'admin', isAdmin: true };
    try { const { user } = requireUser(ctx, { bearer: m[1] }); return { userId: user.id, email: user.email, isAdmin: false }; } catch (err) {
      if (err instanceof HttpError) return null;
      throw err;
    }
  }

  /** Satın almadan önce: Team aboneliği yalnız ekip sahibine ve üye sayısını karşılayan koltukla satılır. Dönüş: hata kodu ya da null */
  function purchaseProblem({ userId, plan, seats }) {
    if (plan !== 'team') return null;
    const tm = teamOf(ctx, userId);
    if (!tm || tm.role !== 'owner') return 'E_TEAM_REQUIRED';
    return seats < Object.keys(tm.team.members).length ? 'E_SEATS' : null;
  }

  /** Abonelik hangi ekibe ait: ilk uygulamada bağlanır; sahiplik devredilse de ödeyen aynı ekibi öder */
  function teamFor(userId, subscriptionId) {
    const bound = ctx.store.find('teams', (tm) => tm.billing?.subscriptionId === subscriptionId);
    if (bound) return bound;
    const tm = teamOf(ctx, userId);
    return tm && tm.role === 'owner' ? tm.team : null;
  }

  async function apply(userId) {
    const list = await service.entitlements(userId);
    const user = ctx.store.get('users', userId);
    if (!user) {
      // hesap silinmiş ama ödeme yeni tamamlanmış olabilir: sahipsiz abonelik yenilenmesin
      if (list.some((e) => e.status !== 'canceled' && !e.cancelAtPeriodEnd)) ctx.outbox.add('billing.closeUser', { userId });
      return;
    }
    const now = ctx.now();
    const live = (e) => !e.trial && e.accessUntil > now && e.active;

    // kişisel abonelik: en yüksek kademe, eşitse en geç biten
    const mine = list.filter((e) => PLAN_OF[e.sourcePlan] && !e.trial);
    let best = null;
    for (const e of mine.filter(live)) {
      const c = { plan: PLAN_OF[e.sourcePlan], until: e.accessUntil };
      if (!best || PLANS[c.plan].rank > PLANS[best.plan].rank || (c.plan === best.plan && c.until > best.until)) best = c;
    }
    const cur = user.subscription;
    const curLive = cur && cur.until > now;
    const foreign = cur && cur.source !== 'billing'; // yönetici ataması (ör. Eğitim)
    if (best) {
      const keep = foreign && curLive && PLANS[cur.plan].rank > PLANS[best.plan].rank;
      if (!keep && !(cur && !foreign && cur.plan === best.plan && cur.until === best.until)) ctx.entitlements.applySubscription({ userId, ...best, source: 'billing' });
    } else if (cur && !foreign) ctx.entitlements.applySubscription({ userId, plan: 'free', source: 'billing' });

    // ekip aboneliği: ekip başına en geç biten; hepsi bittiyse bitmiş süre yazılır
    const byTeam = new Map();
    for (const e of list.filter((x) => x.sourcePlan === 'team' && !x.trial)) {
      const tm = teamFor(userId, e.subscriptionId);
      if (!tm) {
        if (live(e)) ctx.audit.append('billing.team_unassigned', { actor: userId, details: { subscription: e.subscriptionId } });
        continue;
      }
      const c = { sub: e.subscriptionId, seats: e.seats, until: live(e) ? e.accessUntil : Math.min(e.accessUntil || now, now) };
      byTeam.set(tm, later(byTeam.get(tm), c));
    }
    for (const [tm, c] of byTeam) {
      const ended = c.until <= now;
      if (ended && !(tm.until > now && tm.billing)) continue; // zaten kapalı ya da yönetici ataması sürüyor
      const members = Object.keys(tm.members).length;
      let seats = Math.max(c.seats, PLANS.team.minSeats);
      if (seats < members) {
        // sağlayıcıda koltuk azaltılmış: üye kendiliğinden çıkarılmaz, süre işlenir, koltuk eski hâlinde kalır; yönetici uyarılır
        if (!ended && tm.billing?.over !== c.seats) ctx.audit.append('billing.seats_below_members', { details: { team: tm.id, seats: c.seats, members } });
        seats = Math.max(tm.seats, members);
      }
      const same = tm.billing?.subscriptionId === c.sub && tm.seats === seats && tm.until === c.until;
      tm.billing = { userId, subscriptionId: c.sub, over: c.seats < members ? c.seats : null };
      if (!same) ctx.teams.applyTeamSubscription({ teamId: tm.id, seats, until: c.until });
    }
  }

  /** Kullanıcının yetkisini aboneliklerine göre yenile (kullanıcı başına sıralı). Hata çağırana döner; ödeme birimi denetime yazar. */
  function sync(userId) {
    const p = (queues.get(userId) || Promise.resolve()).catch(() => {}).then(() => apply(userId));
    queues.set(userId, p);
    return p.finally(() => { if (queues.get(userId) === p) queues.delete(userId); });
  }

  return {
    sync,
    /** createBilling(...) seçenekleri */
    options: { authenticate, purchaseProblem, onEntitlementChange: (userId) => sync(userId), trials: false },
    /** createBilling(...) sonucunu bağla: uçlar hesap sunucusunun kökeninde (/billing/*), hesap silme aboneliği kapatır */
    attach(billing) {
      service = billing.service;
      ctx.billing = { exportUser: (userId) => service.exportUser(userId) };
      ctx.outbox.register('billing.closeUser', (p) => service.closeUser(p.userId));
      app.mount('/billing', billing.handler);
    },
    /** Kaçırılmış değişiklikler (köprü hata verdiyse, süreç arada öldüyse). Dönüş: başarısız kullanıcı sayısı */
    async reconcile() {
      let failed = 0;
      for (const userId of await service.subscriberIds()) {
        try { await sync(userId); } catch (err) { failed++; ctx.log('[ödeme köprüsü]', err?.message || err); }
      }
      return failed;
    },
  };
}
