// Uçtan uca ticari akış: kayıt → doğrulama → deneme → hizmet belirteci → şifreli yükleme → abonelik → iptal → hesap silme →
// veri yok. Üç hizmet (hesap, ödeme, depo) aynı süreçte, loopback üzerinde; ödeme sağlayıcıları sahtedir (server/tests/_world.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startWorld, acceptAll, BUYER, DAY } from './_world.js';
import { req, signupLegal, signupBoxes, lastMail } from './_helpers.js';
import { planOf } from '../src/accounts.js';
import { purchase } from '../../src/license/purchase.js';
import { peekClaims } from '../../src/license/token.js';

const PASS = 'kasa-parolasi-cok-uzun-1';
const bytes = (s) => new TextEncoder().encode(s);
const text = (r) => new TextDecoder().decode(r.bytes);
const bootAs = async (w, token) => { const r = await fetch(w.storage.url + '/v1/bootstrap', { headers: { authorization: `Bearer ${token}` } }); return [r.status, (await r.json()).error]; };
const buyAs = (w, c, choice, lang = 'tr') => purchase({ api: c.api, choice, buyer: BUYER, requireAcceptance: async (ctx, o) => acceptAll(ctx, { ...o, lang, now: w.now }) });
const deleteAs = (w, c) => req(w.s.base, 'POST', '/v1/account/delete', { token: c.api.session.access, body: { confirm: 'DELETE', password: c.password } });

test('kayıt → doğrulama → deneme → şifreli yükleme → abonelik → iptal → hesap silme → veri yok', async (T) => {
  const w = await startWorld();
  const { s, now } = w;
  try {
    const email = 'ayse@ornek.com', password = 'ayse-icin-uzun-parola';
    const user = () => s.ctx.store.userByEmail(email);
    let c, projectId, share, paid;

    await T.test('kayıt: yasal onay olmadan ya da eski metinle hesap açılmaz; onay kaydı hesapta', async () => {
      assert.equal((await req(s.base, 'POST', '/v1/accounts', { body: { email, password } })).json.error, 'legal_required');
      const old = signupLegal();
      old.docs[0].hash = '0'.repeat(64);
      const r = await req(s.base, 'POST', '/v1/accounts', { body: { email, password, legal: old } });
      assert.deepEqual([r.status, r.json.error, r.json.ids], [400, 'legal_mismatch', [old.docs[0].id]]);
      assert.equal((await req(s.base, 'POST', '/signup', { form: { email, password } })).status, 400);
      assert.equal(user(), null);
      assert.equal((await req(s.base, 'POST', '/signup', { form: { email, password, ...signupBoxes() }, headers: { origin: s.base } })).status, 200);
      const token = lastMail(s.mailer, 'verify', email).token;
      assert.equal((await req(s.base, 'POST', '/v1/accounts/verify', { body: { token, password } })).status, 200);
      assert.deepEqual(user().legal[0].docs.map((d) => [d.id, d.action]), [['abonelik-kosullari', 'accept'], ['kvkk-aydinlatma', 'ack']]);
      c = await w.signedIn(email, password);
      assert.deepEqual((await c.api.me()).legal_pending, []);
    });

    await T.test('deneme ve depoya özel belirteç: genel yetki, erişim, yenileme ve kimlik belirteci depoda geçmez', async () => {
      await assert.rejects(c.tokens.get(), (e) => e.error === 'device_inactive');
      await c.api.trialStart();
      await c.sync();
      assert.equal(c.manager.state().plan, 'trial');
      // ödeme biriminin kendi denemesi kapalı: ikinci deneme alınamaz
      assert.equal((await req(s.base, 'POST', '/billing/trial', { token: c.api.session.access, body: {} })).status, 404);
      const boot = await c.session.refresh();
      assert.deepEqual([boot.user.plan, boot.user.canWrite], ['trial', true]);
      for (const t of [c.manager.token, c.api.session.access, c.api.session.refresh, c.login.id_token]) assert.equal((await bootAs(w, t))[0], 401);
      const toStorage = c.sent.filter((r) => r.url.startsWith(w.storage.url));
      assert.ok(toStorage.length >= 1);
      for (const r of toStorage) {
        const p = peekClaims(r.headers.authorization.slice(7));
        assert.deepEqual([p.aud, p.exp - p.iat], ['voltcad-storage', 600]);
      }
    });

    await T.test('şifreli yükleme: diskte düz metin yok; belirteç süresi dolunca kendiliğinden yenilenir', async () => {
      await c.session.setup(PASS);
      projectId = (await c.session.saveNew({ folderId: c.session.personalFolder.id, name: 'Gizli pano projesi', bytes: bytes('ÇOK GİZLİ ÇİZİM') })).projectId;
      now.advance(20 * 60000); // hizmet (10 dk) ve erişim (15 dk) belirteçleri dolar
      await c.session.push({ projectId, baseRev: 1, bytes: bytes('ÇOK GİZLİ ÇİZİM v2') });
      assert.equal(text(await c.session.download(projectId)), 'ÇOK GİZLİ ÇİZİM v2');
      share = await c.session.createShare({ projectId, base: 'https://app.test' });
      assert.equal(w.storage.blobs().length, 2);
      const disk = [...w.storage.blobs(), w.storage.dir + '/meta.json'].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
      assert.ok(!/GİZLİ|Gizli pano/.test(disk));
    });

    await T.test('satın alma: fiyatı sunucu yazar; onaylanan metin siparişle aynı değilse ödeme sayfası açılmaz', async () => {
      const choice = { plan: 'pro', interval: 'yearly', currency: 'USD' };
      const { order } = await c.api.billingOrder({ ...choice, buyer: BUYER });
      assert.equal(order.tutar, '1.049,00');
      assert.ok(!JSON.stringify(await w.store.getOrder(order.no)).includes(BUYER.identityNumber), 'kimlik no saklanmaz');
      const attempt = (proof, extra = {}) => c.api.billingCheckout({ orderNo: order.no, buyer: BUYER, proof, ...extra }).then(() => null, (e) => e.error);
      const good = () => acceptAll('checkout', { order, now }).proof;
      assert.equal(await attempt(undefined), 'E_LEGAL_REQUIRED');
      assert.equal(await attempt(acceptAll('checkout', { order: { ...order, toplam: '1,00' }, now }).proof), 'E_LEGAL_MISMATCH', 'başka fiyatla onaylanmış metin');
      assert.equal(await attempt(acceptAll('checkout', { order: { ...order, no: 'VC-1' }, now }).proof), 'E_LEGAL_MISMATCH', 'başka siparişin onayı');
      const noWaiver = good();
      delete noWaiver.withdrawalWaiver;
      assert.equal(await attempt(noWaiver), 'E_LEGAL_REQUIRED');
      assert.equal(await attempt(good(), { buyer: { ...BUYER, name: 'Başkası' } }), 'E_ORDER_STALE');
      assert.equal(w.providers.calls.length, 0, 'geçersiz onayla sağlayıcıya gidilmez');
      // geçerli akış: İngilizce arayüz (çeviri gösterildi, bağlayıcı Türkçe asıl da kanıtta)
      const r = await buyAs(w, c, choice, 'en');
      assert.equal(r.ok, true);
      assert.match(r.checkout.checkoutUrl, /^https:\/\/sandbox-odeme\.test\//);
      const o = await w.store.getOrder(r.orderNo);
      assert.equal(o.status, 'accepted');
      assert.equal(o.acceptance.docs.find((d) => d.id === 'mesafeli-satis').lang, 'en');
      await assert.rejects(c.api.billingCheckout({ orderNo: r.orderNo, buyer: BUYER, proof: acceptAll('checkout', { order: o.fields, now }).proof }), (e) => e.error === 'E_ORDER_USED');
      const docs = (await req(s.base, 'GET', `/billing/orders/${r.orderNo}/documents`, { token: c.api.session.access })).json;
      assert.ok(docs.documents.some((d) => d.body.includes(r.orderNo) && d.current));
    });

    await T.test('ödeme bildirimi → Pro yetkisi (pozitif ms until); aynı durum yeniden uygulanmaz', async () => {
      paid = await w.paddlePay();
      assert.deepEqual(paid.statuses, [200, 200]);
      assert.deepEqual(user().subscription, { plan: 'pro', until: paid.end + DAY, source: 'billing' });
      const applied = () => s.ctx.audit.list().filter((x) => x.type === 'subscription.applied').length;
      const n = applied();
      assert.equal(await w.bridge.reconcile(), 0);
      assert.equal(applied(), n);
      await c.sync();
      assert.equal(c.manager.state().plan, 'pro');
      const b = await c.session.refresh();
      assert.deepEqual([b.user.plan, b.user.quota], ['pro', 50 * 1024 ** 3], 'plan değişince eski hizmet belirteci kullanılmaz');
    });

    await T.test('iptal: erişim ödenmiş dönemin sonuna kadar; sonra okuma sürer, kayıt durur', async () => {
      const [sub] = (await c.api.billingMe()).subscriptions;
      assert.equal((await c.api.billingCancel(sub.id)).subscription.cancelAtPeriodEnd, true);
      assert.equal(user().subscription.until, paid.end, 'dönem sonu iptalinde ek gün yok');
      assert.equal(w.providers.subs.get(paid.id).scheduled_change.action, 'cancel');
      now.set(paid.end + 60000);
      await w.billing.service.runDueJobs();
      assert.equal(user().subscription, null);
      c = await w.signedIn(email, password); // uzun aradan sonra yeniden giriş
      await c.sync();
      assert.equal(c.manager.state().plan, 'free');
      await c.session.unlock(PASS);
      assert.equal(text(await c.session.download(projectId)), 'ÇOK GİZLİ ÇİZİM v2');
      await assert.rejects(c.session.push({ projectId, baseRev: 2, bytes: bytes('v3') }), (e) => e.status === 402);
    });

    await T.test('hesap silme: depo kapalıyken de kabul edilir; depo dönünce veri silinir', async () => {
      const held = await c.tokens.get(), { userId } = c;
      await w.storage.stop();
      const ex = await c.api.exportData();
      assert.deepEqual([ex.billing.orders.filter((o) => o.status === 'accepted').length, ex.billing.payments.length], [1, 1]);
      assert.equal((await deleteAs(w, c)).status, 200);
      await s.ctx.outbox.idle();
      assert.equal(user(), null);
      const [job] = s.ctx.outbox.pending();
      assert.deepEqual([job.kind, job.payload, job.attempts], ['storage.eraseUser', { userId }, 1], 'iş kaybolmaz');
      assert.equal(w.storage.blobs().length, 2);
      await w.storage.start();
      await s.ctx.outbox.flush();
      assert.equal(s.ctx.outbox.pending().length, 1, 'bekleme süresi dolmadan yinelenmez');
      now.advance(61000);
      await s.ctx.outbox.flush();
      assert.equal(s.ctx.outbox.pending().length, 0);

      assert.deepEqual(w.storage.blobs(), []);
      const meta = w.storage.meta();
      assert.deepEqual([meta.users, meta.folders, meta.projects, meta.shares], [{}, {}, {}, {}]);
      assert.ok(!JSON.stringify(meta).includes(userId));
      assert.deepEqual(await bootAs(w, held), [401, 'TOKEN_STALE'], 'eldeki belirteç boş hesap açamaz');
      assert.deepEqual(w.storage.meta().users, {});
      assert.equal((await fetch(`${w.storage.url}/v1/s/${share.id}/open`, { method: 'POST', headers: { 'x-share-auth': 'A'.repeat(43) } })).status, 404);
      // fatura ve sipariş kaydı yasal süre için kalır; hesap kaydı ve oturum kalmaz
      assert.equal((await w.store.listOrdersByUser(userId)).filter((o) => o.acceptance).length, 1);
      assert.equal((await req(s.base, 'GET', '/v1/me', { token: c.api.session.access })).status, 401);
      assert.ok(s.ctx.audit.verify().ok);
      assert.ok(!JSON.stringify(s.ctx.audit.list()).includes(userId));
    });
  } finally { await w.close(); }
});

test('iptal etmeden silinen hesap: iyzico yenilemesi durur, sağlayıcı kapalıysa yinelenir; kendiliğinden iade yapılmaz', async () => {
  const w = await startWorld();
  const { s } = w;
  try {
    const c = await w.client('kemal@ornek.com');
    const r = await buyAs(w, c, { plan: 'standard', interval: 'monthly', currency: 'TRY' });
    const { fields: f } = await w.store.getOrder(r.orderNo);
    assert.deepEqual([f.tutar, f.kdv, f.toplam, f.para], ['1.374,17', '274,83', '1.649,00', 'TL']);
    assert.equal((await w.iyzicoPay(r.checkout.token)).status, 200);
    assert.equal(s.ctx.store.userByEmail(c.email).subscription.plan, 'standard');
    const ref = [...w.providers.iyzico.keys()][0];
    w.providers.state.down = true;
    assert.equal((await deleteAs(w, c)).status, 200);
    await s.ctx.outbox.idle();
    assert.equal(s.ctx.outbox.pending().length, 0);
    let [sub] = await w.store.listSubscriptions();
    assert.deepEqual([sub.cancelAtPeriodEnd, sub.cancelReason, sub.providerCancelPending], [true, 'account_deleted', 'period_end']);
    w.providers.state.down = false;
    await w.billing.service.runDueJobs();
    assert.equal(w.providers.iyzico.get(ref).subscriptionStatus, 'CANCELED');
    [sub] = await w.store.listSubscriptions();
    assert.equal(sub.providerCancelPending, null);
    assert.ok(!w.providers.calls.some((x) => /refund/.test(x.path)));
  } finally { await w.close(); }
});

test('hesap silindikten sonra gelen ödeme: sahipsiz abonelik yenilenmez', async () => {
  const w = await startWorld();
  try {
    const c = await w.client('gec@ornek.com');
    await buyAs(w, c, { plan: 'pro', interval: 'yearly', currency: 'USD' });
    await deleteAs(w, c);
    await w.s.ctx.outbox.idle();
    const p = await w.paddlePay();
    await w.s.ctx.outbox.idle();
    assert.equal(w.providers.subs.get(p.id).scheduled_change?.action, 'cancel');
  } finally { await w.close(); }
});

test('ekip: Team aboneliği ekibe işler; süre bitince okuma sürer; çıkarılan üye depodan da düşer', async () => {
  const w = await startWorld();
  const { s, now } = w;
  try {
    const owner = await w.client('sahip@firma.com');
    const buy = (seats) => buyAs(w, owner, { plan: 'team', interval: 'yearly', currency: 'USD', seats });
    await assert.rejects(buy(3), (e) => e.error === 'E_TEAM_REQUIRED', 'ekip yokken Team satılmaz');
    const tm = await owner.api.createTeam('Elektrik Proje');
    await buy(3);
    const paid = await w.paddlePay();
    const team = s.ctx.store.get('teams', tm.id);
    assert.deepEqual([team.seats, team.until], [3, paid.end + DAY]);
    const join = async (email) => {
      await owner.api.invite(tm.id, { email, role: 'member' });
      const m = await w.client(email);
      await m.api.acceptInvite(lastMail(s.mailer, 'invite', email).token);
      await m.sync();
      return m;
    };
    const uye = await join('uye@firma.com'), giden = await join('giden@firma.com');
    await owner.sync();
    for (const x of [owner, uye, giden]) await x.session.setup(PASS);
    await owner.session.refresh();
    const members = [];
    for (const x of [uye, giden]) {
      owner.session.trustKey(x.userId, (await owner.session.memberKey(x.userId)).fp);
      members.push({ userId: x.userId, pub: owner.session.boot.teamMembers.find((m) => m.userId === x.userId).pub, role: 'editor' });
      x.session.trustKey(owner.userId, await owner.session.myFingerprint());
    }
    const fid = await owner.session.createFolder({ kind: 'team', name: 'Ortak', members });
    const { projectId } = await owner.session.saveNew({ folderId: fid, name: 'Ortak proje', bytes: bytes('ekip verisi') });
    for (const x of [uye, giden]) { await x.session.refresh(); assert.equal(text(await x.session.download(projectId)), 'ekip verisi'); }

    // çıkarma: depo kapalıyken yapılır, dönünce uygulanır; eldeki hizmet belirteci düşer ve yenisi alınamaz (cihaz iptal)
    const held = await giden.tokens.get();
    await w.storage.stop();
    await owner.api.removeMember(tm.id, giden.userId);
    await s.ctx.outbox.idle();
    assert.equal(s.ctx.outbox.pending()[0].kind, 'storage.removeTeamMember');
    await w.storage.start();
    now.advance(61000);
    await s.ctx.outbox.flush();
    assert.equal((await bootAs(w, held))[1], 'TOKEN_STALE');
    await assert.rejects(giden.session.refresh(), (e) => e.error === 'device_inactive');
    await giden.sync(); // kişisel planla yeniden etkinleştirir
    assert.deepEqual((await giden.session.refresh()).folders.filter((f) => f.kind === 'team'), []);

    // abonelik biter: üyelik sürer → okuma var, yazma yok
    const [sub] = (await owner.api.billingMe()).subscriptions;
    await owner.api.billingCancel(sub.id);
    now.set(paid.end + 60000);
    await w.billing.service.runDueJobs();
    assert.ok(team.until > 0 && team.until <= now());
    const back = await w.signedIn(uye.email, uye.password);
    await back.sync();
    const claims = peekClaims(await back.tokens.get());
    assert.deepEqual([claims.seat, claims.member, claims.plan], [null, { team: tm.id, role: 'member' }, 'free']);
    back.session.trustKey(owner.userId, await owner.session.myFingerprint());
    await back.session.refresh();
    await back.session.unlock(PASS);
    assert.equal(text(await back.session.download(projectId)), 'ekip verisi');
    await assert.rejects(back.session.push({ projectId, baseRev: 1, bytes: bytes('x') }), (e) => e.status === 402);
  } finally { await w.close(); }
});

test('köprü: yönetici ataması ezilmez; gecikmiş ödemede 7 gün; koltuk azalınca üye atılmaz; uçların yetkisi', async () => {
  const w = await startWorld();
  const { s, now } = w;
  try {
    const c = await w.client('kopru@ornek.com');
    s.ctx.entitlements.applySubscription({ userId: c.userId, plan: 'pro', until: now() + 400 * DAY });
    await buyAs(w, c, { plan: 'standard', interval: 'monthly', currency: 'USD' });
    const p = await w.paddlePay({ months: 1 });
    const u = s.ctx.store.userByEmail(c.email);
    assert.deepEqual([u.grant.plan, u.grant.source, u.subscription.plan, planOf(s.ctx, u).plan], ['pro', 'admin', 'standard', 'pro']);
    u.grant = null;
    u.subscription = null;
    await w.bridge.reconcile();
    assert.equal(u.subscription.plan, 'standard', 'kaçırılan değişiklik yakalanır');
    const at = now(), sub = w.providers.subs.get(p.id);
    sub.status = 'past_due';
    assert.equal((await w.paddleHook('subscription.updated', sub)).status, 200);
    assert.equal(u.subscription.until, at + 7 * DAY);

    const o = await w.client('koltuk@ornek.com');
    const tm = await o.api.createTeam('Koltuk');
    await buyAs(w, o, { plan: 'team', interval: 'yearly', currency: 'USD', seats: 4 });
    const tp = await w.paddlePay();
    const team = s.ctx.store.get('teams', tm.id);
    for (const id of ['a', 'b', 'c']) team.members[id] = 'member';
    const ts = w.providers.subs.get(tp.id);
    ts.items[0].quantity = 3;
    ts.current_billing_period = { ...ts.current_billing_period, ends_at: new Date(tp.end + 30 * DAY).toISOString() };
    await w.paddleHook('subscription.updated', ts);
    assert.deepEqual([team.seats, team.until, Object.keys(team.members).length], [4, tp.end + 31 * DAY, 4]);
    delete team.members.c;
    await w.bridge.reconcile();
    assert.equal(team.seats, 3, 'üye ayrılınca ödenen koltuğa iner');
    assert.ok(s.ctx.audit.list().some((x) => x.type === 'billing.seats_below_members'));

    assert.equal((await req(s.base, 'GET', '/billing/me')).status, 401);
    assert.equal((await req(s.base, 'POST', '/billing/jobs/run', { token: c.api.session.access, body: {} })).status, 403);
    assert.equal((await req(s.base, 'POST', '/billing/jobs/run', { token: 'admin-test-token', body: {} })).status, 200);
  } finally { await w.close(); }
});

test('köprü: yönetici ataması eşit ve düşük kademede de satın alma + iptalden sonra durur', async () => {
  for (const [grant, during] of [['pro', 'pro'], ['edu', 'pro'], ['standard', 'pro']]) {
    const w = await startWorld();
    const { s, now } = w;
    try {
      const c = await w.client(`atama-${grant}@ornek.com`), until = now() + 800 * DAY;
      const give = await req(s.base, 'POST', '/v1/admin/subscriptions', { token: 'admin-test-token', body: { userId: c.userId, plan: grant, until } });
      assert.deepEqual(give.json.subscription, { plan: grant, until, source: 'admin' });
      await buyAs(w, c, { plan: 'pro', interval: 'yearly', currency: 'USD' });
      const p = await w.paddlePay();
      const u = s.ctx.store.userByEmail(c.email), plan = () => { const e = planOf(s.ctx, u); return [e.plan, e.until]; };
      // edu filigranlıdır: ödeyen kullanıcı Pro'yu filigransız kullanır
      assert.deepEqual(plan(), [during, grant === 'pro' ? until : p.end + DAY], grant);
      const [sub] = (await c.api.billingMe()).subscriptions;
      await c.api.billingCancel(sub.id);
      now.set(p.end + 60000);
      await w.billing.service.runDueJobs();
      await w.bridge.reconcile();
      assert.equal(u.subscription, null);
      assert.deepEqual(plan(), [grant, until], grant);
    } finally { await w.close(); }
  }
});

test('köprü: ekipte yönetici ataması biten ya da süren ödemeyle kısalmaz; ödeme düşünce koltuk eski hakta kalmaz', async () => {
  const w = await startWorld();
  const { s, now } = w;
  try {
    const o = await w.client('ekip-atama@ornek.com');
    const { id } = await o.api.createTeam('Atama');
    const team = s.ctx.store.get('teams', id), state = () => [team.seats, team.until];
    const give = (seats, until) => req(s.base, 'POST', `/v1/admin/teams/${id}/subscription`, { token: 'admin-test-token', body: { seats, until } });
    await buyAs(w, o, { plan: 'team', interval: 'yearly', currency: 'USD', seats: 50 });
    const p = await w.paddlePay(), ps = w.providers.subs.get(p.id);
    assert.deepEqual(state(), [50, p.end + DAY]);
    for (const m of ['a', 'b', 'c']) team.members[m] = 'member';
    ps.items[0].quantity = 3;
    await w.paddleHook('subscription.updated', ps);
    assert.deepEqual(state(), [4, p.end + DAY], 'koltuk üye sayısına iner, 50 kalmaz');
    await assert.rejects(o.api.invite(id, { email: 'yeni@ornek.com', role: 'member' }), (e) => e.error === 'no_seats');

    // süren ödeme + kısa ama büyük atama: atama sürerken koltuk, bitince ödenen koltuk
    const short = now() + 30 * DAY;
    assert.equal((await give(10, short)).json.seats, 10);
    await w.bridge.reconcile();
    assert.deepEqual(state(), [10, p.end + DAY]);
    now.set(short + 60000);
    await w.bridge.reconcile();
    assert.deepEqual(state(), [4, p.end + DAY]);

    // ödeme biter → atama → eşitleme atamaya dokunmaz
    ps.status = 'canceled';
    await w.paddleHook('subscription.canceled', ps);
    assert.ok(team.until <= now());
    const until = now() + 365 * DAY;
    assert.equal((await give(10, until)).status, 200);
    const audits = () => s.ctx.audit.list().filter((x) => x.type === 'team.subscription').length, n = audits();
    await w.bridge.reconcile();
    await w.bridge.reconcile();
    assert.deepEqual([...state(), audits()], [10, until, n]);

    // atama sürerken alınan ve biten yeni abonelik atamayı geri bırakır
    await buyAs(w, await w.signedIn(o.email, o.password), { plan: 'team', interval: 'yearly', currency: 'USD', seats: 20 }); // ilk oturumun süresi doldu
    const q = await w.paddlePay(), qs = w.providers.subs.get(q.id);
    assert.deepEqual(state(), [20, Math.max(until, q.end + DAY)]);
    qs.status = 'canceled';
    await w.paddleHook('subscription.canceled', qs);
    assert.deepEqual(state(), [10, until]);
    // yöneticinin bitirdiği atama kapanır
    await give(10, now() - 1);
    assert.ok(team.until <= now());
  } finally { await w.close(); }
});

test('köprü: iyzico PENDING ve siparişsiz abonelik ödeme görülene kadar yetki vermez', async () => {
  const w = await startWorld();
  const { s } = w;
  try {
    const c = await w.client('bekleyen@ornek.com');
    const r = await buyAs(w, c, { plan: 'standard', interval: 'monthly', currency: 'TRY' });
    w.providers.state.pending = true;
    assert.equal((await w.iyzicoPay(r.checkout.token)).status, 200);
    const u = s.ctx.store.userByEmail(c.email);
    assert.equal(u.subscription, null);
    assert.equal((await c.api.billingMe()).subscriptions[0].pendingPayment, true);
    const rec = [...w.providers.iyzico.values()][0];
    Object.assign(rec, { subscriptionStatus: 'ACTIVE', orders: rec.later });
    await w.billing.service.runDueJobs();
    assert.deepEqual([u.subscription.plan, u.subscription.until], ['standard', rec.orders[0].endPeriod + DAY]);
  } finally { await w.close(); }
});
