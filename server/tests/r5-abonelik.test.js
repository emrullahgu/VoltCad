// Aboneliğin kullanıcıya görünen yüzü: bildirim e-postaları, /account/subscription sayfası, yükseltme yolu, iki abonelik.
// Bütün hizmetler loopback üzerinde, sağlayıcılar sahte (server/tests/_world.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startWorld, acceptAll, BUYER, DAY } from './_world.js';
import { req, startServer, lastMail } from './_helpers.js';
import { purchase } from '../../src/license/purchase.js';
import { NOTICE_KINDS, noticeMail } from '../src/billing-notices.js';

const PAGE = '/account/subscription';
const buy = (w, c, choice) => purchase({ api: c.api, choice, buyer: BUYER, requireAcceptance: async (ctx, o) => acceptAll(ctx, { ...o, lang: 'tr', now: w.now }) });
const post = (w, form) => req(w.s.base, 'POST', PAGE, { form, headers: { origin: w.s.base } });
const open = (w, c) => post(w, { email: c.email, password: c.password, action: 'view' });
const field = (html, name) => new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1];
const act = (w, page, action, extra = {}) => post(w, { page_token: field(page.text, 'page_token'), subscription: field(page.text, 'subscription'), action, ...extra });
const mails = (w) => w.s.mailer.outbox.filter((m) => m.kind.startsWith('billing_')).map((m) => m.kind.slice(8));
async function world(fn) { const w = await startWorld(); try { await fn(w); } finally { await w.close(); } }

test('bildirimler: sözleşme metinleri ve makbuz e-postayla gider, bir kez; gönderici kapalıysa kaybolmaz', () => world(async (w) => {
  const c = await w.client('bildirim@ornek.com');
  await buy(w, c, { plan: 'pro', interval: 'yearly', currency: 'USD' });
  await w.paddlePay();
  const { send } = w.s.mailer;
  w.s.mailer.send = async () => { throw new Error('gönderici kapalı'); };
  await w.s.ctx.billing.flushNotices();
  assert.equal((await w.store.listOutbox()).length, 2, 'teslim edilemeyen ileti kutuda kalır');
  w.s.mailer.send = send;
  assert.equal(await w.s.ctx.billing.flushNotices(), 0, 'hemen yinelenmez');
  w.now.advance(61_000);
  await Promise.all([w.s.ctx.billing.flushNotices(), w.s.ctx.billing.flushNotices()]);
  assert.deepEqual(mails(w).sort(), ['contract_documents', 'payment_receipt']);
  assert.equal((await w.store.listOutbox()).length, 0);
  const doc = lastMail(w.s.mailer, 'billing_contract_documents');
  assert.equal(doc.to, 'bildirim@ornek.com');
  assert.match(doc.text, /1\.049,00/);
  assert.ok(doc.text.length > 2000, 'metinler iletinin içindedir');
  assert.match(lastMail(w.s.mailer, 'billing_payment_receipt').text, /1\.049,00 USD/);
  assert.equal(w.s.ctx.audit.list().filter((x) => x.type === 'billing.notice_sent').length, 2);
}));

test('her bildirim türünün metni var; ödeme birimi bilinmeyen tür yazmaz', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../billing/src/service.js', import.meta.url), 'utf8');
  const calls = [...src.matchAll(/#notify\((.*?), sub\b/g)].map((m) => m[1]).filter((x) => x !== 'kind');
  const used = new Set(calls.flatMap((x) => [...x.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])).filter((k) => k !== 'granted'));
  for (const m of src.matchAll(/kind: '([a-z_]+)', userId/g)) used.add(m[1]);
  assert.ok(used.size >= 17, `${used.size}`);
  for (const k of used) assert.ok(NOTICE_KINDS.includes(k), `metni yok: ${k}`);
  for (const k of NOTICE_KINDS) {
    const m = noticeMail(k, { orderNo: 'VC-1', textVersion: 'x/1', otherPlan: 'pro', otherInterval: 'yearly' }, { sub: null, documents: [], url: 'https://hesap.test/account/subscription' });
    assert.ok(m.subject && !/undefined|null|NaN/.test(m.subject + m.text), `${k}: ${m.text}`);
    assert.ok(!/[\r\n]/.test(m.subject));
  }
  assert.equal(noticeMail('constructor', {}, {}), null);
});

test('hesabı silinen kullanıcıya bildirim gönderilmez, kutuda birikmez', () => world(async (w) => {
  await w.store.appendOutbox({ id: 'm1', at: 0, kind: 'payment_receipt', userId: 'u_yok', subscriptionId: null, data: {} });
  await w.s.ctx.billing.flushNotices();
  assert.equal((await w.store.listOutbox()).length, 0);
  assert.deepEqual(mails(w), []);
}));

test('abonelik sayfası: iptal ve vazgeçme; belirteç tek kullanımlık; başkasının aboneliğine işlem yapılamaz', () => world(async (w) => {
  const a = await w.client('sahip@ornek.com'), b = await w.client('baska@ornek.com');
  for (const c of [a, b]) { await buy(w, c, { plan: 'pro', interval: 'yearly', currency: 'USD' }); await w.paddlePay(); }
  assert.equal((await req(w.s.base, 'GET', PAGE)).status, 200);
  assert.equal((await post(w, { email: a.email, password: 'yanlis-parola-xx', action: 'view' })).status, 400);
  assert.equal((await req(w.s.base, 'POST', PAGE, { form: { email: a.email, password: a.password }, headers: { origin: 'https://kotu.test' } })).status, 403);
  // işlem parolayla doğrudan yapılamaz: önce abonelik gösterilir
  const direct = await post(w, { email: a.email, password: a.password, action: 'cancel', subscription: 'x' });
  assert.equal(direct.status, 200);
  const subOf = async (c) => (await w.billing.service.subscriptionsFor(c.userId))[0];
  assert.equal((await subOf(a)).cancelAtPeriodEnd, false);

  const pageA = await open(w, a), pageB = await open(w, b);
  const idor = await act(w, pageA, 'cancel', { subscription: field(pageB.text, 'subscription') });
  assert.equal(idor.status, 400);
  assert.match(idor.text, /Abonelik bulunamadı/);
  assert.equal((await subOf(b)).cancelAtPeriodEnd, false);
  assert.match((await act(w, pageA, 'cancel')).text, /süresi doldu/, 'kullanılmış belirteç yeniden geçmez');

  const canceled = await act(w, await open(w, a), 'cancel');
  assert.match(canceled.text, /yeniden ücret alınmaz/);
  assert.equal((await subOf(a)).cancelAtPeriodEnd, true);
  const old = await open(w, a);
  w.now.advance(11 * 60_000);
  assert.match((await act(w, old, 'resume')).text, /süresi doldu/);
  w.providers.subs.get((await subOf(a)).providerSubscriptionId);
  assert.equal((await act(w, await open(w, a), 'cancel_now')).status, 400, 'hemen iptal onay kutusu ister');
  assert.notEqual((await subOf(a)).status, 'canceled');
}));

test('yıllık yenileme: e-posta → sayfada açık onay → abonelik sürer; onay kutusu olmadan kabul edilmez', () => world(async (w) => {
  const c = await w.client('yenile@ornek.com');
  await buy(w, c, { plan: 'pro', interval: 'yearly', currency: 'USD' });
  const paid = await w.paddlePay();
  const run = async () => { await w.billing.service.runDueJobs(); await w.s.ctx.billing.flushNotices(); };
  w.now.set(paid.end - 29 * DAY);
  await run();
  const mail = lastMail(w.s.mailer, 'billing_renewal_consent_request');
  assert.match(mail.text, /kendiliğinden YENİLENMEZ/);
  assert.ok(mail.text.includes(w.s.base + PAGE));
  let p = await open(w, c);
  assert.match(p.text, /onaylıyorum/);
  p = await act(w, p, 'grant', { text_version: field(p.text, 'text_version') });
  assert.equal(p.status, 400);
  const sub = async () => (await w.billing.service.subscriptionsFor(c.userId))[0];
  assert.notEqual((await sub()).renewal.decision, 'granted');
  const stale = await act(w, p, 'grant', { consent: '1', text_version: 'eski/0' });
  assert.match(stale.text, /metni değişti/);
  p = await act(w, stale, 'grant', { consent: '1', text_version: field(stale.text, 'text_version') });
  assert.match(p.text, /onayınız kaydedildi/);
  assert.deepEqual([(await sub()).renewal.decision, (await sub()).renewal.channel], ['granted', 'account_page']);
  w.now.set(paid.end - DAY);
  await run();
  assert.equal((await sub()).cancelAtPeriodEnd, false, 'onaylanan abonelik son günde iptal edilmez');
  assert.ok(mails(w).includes('renewal_consent_granted'));
}));

test('onay verilmezse yenilenmez ve kullanıcıya bildirilir', () => world(async (w) => {
  const c = await w.client('sessiz@ornek.com');
  await buy(w, c, { plan: 'pro', interval: 'yearly', currency: 'USD' });
  const paid = await w.paddlePay();
  for (const d of [29, 6, 1]) { w.now.set(paid.end - d * DAY); await w.billing.service.runDueJobs(); await w.s.ctx.billing.flushNotices(); }
  assert.deepEqual(mails(w).filter((k) => k.startsWith('renewal')), ['renewal_consent_request', 'renewal_consent_reminder', 'renewal_not_consented']);
  assert.equal(w.providers.subs.get(paid.id).scheduled_change.action, 'cancel');
  assert.ok(!/value="resume"/.test((await open(w, c)).text), 'son günden sonra vazgeçme düğmesi gösterilmez');
}));

test('yükseltme: süren abonelik varken ikinci satış açılmaz; iptal → bitiş → Pro alınınca yetki yükselir', () => world(async (w) => {
  const c = await w.client('yukselt@ornek.com');
  await buy(w, c, { plan: 'standard', interval: 'monthly', currency: 'USD' });
  const std = await w.paddlePay({ months: 1 });
  await c.sync();
  assert.equal(c.manager.state().plan, 'standard');
  await assert.rejects(c.api.billingOrder({ plan: 'pro', interval: 'yearly', currency: 'USD', buyer: BUYER }), (e) => e.error === 'E_EXISTS');
  const p = await open(w, c);
  await act(w, p, 'cancel');
  w.now.set(std.end + 60_000);
  await w.billing.service.runDueJobs();
  const d = await w.signedIn(c.email, c.password);
  await buy(w, d, { plan: 'pro', interval: 'yearly', currency: 'USD' });
  await w.paddlePay();
  await d.sync();
  assert.equal(d.manager.state().plan, 'pro');
}));

test('satın alma kapalı sunucuda abonelik sayfası açıklama gösterir', async () => {
  const s = await startServer();
  try {
    for (const m of ['GET', 'POST']) { const r = await req(s.base, m, PAGE, m === 'POST' ? { form: { action: 'view' } } : {}); assert.equal(r.status, 404); assert.match(r.text, /satın alma kapalı/); }
  } finally { await s.close(); }
});

test('yenileme onayının son anı saatiyle yazılır (onay o saatte kapanır)', () => {
  const deadline = Date.UTC(2028, 0, 8, 9, 5); // Türkiye UTC+3: 12:05
  for (const k of ['renewal_consent_request', 'renewal_consent_reminder']) {
    const m = noticeMail(k, { deadline, periodEnd: deadline + 2 * DAY, renewalPrice: 104900, currency: 'USD' }, { sub: null, documents: [], url: 'https://hesap.test/x' });
    assert.match(m.subject + m.text, /08\.01\.2028 12:05 \(Türkiye saati\)/, k);
  }
});

test('hemen iptal: sayfa iadenin gerçek sonucunu yazar (sağlayıcı reddettiyse "istendi" demez)', () => world(async (w) => {
  const run = async (email, answer) => {
    const c = await w.client(email);
    await buy(w, c, { plan: 'pro', interval: 'yearly', currency: 'USD' });
    await w.paddlePay();
    w.billing.service.providers.paddle.refund = answer;
    return (await act(w, await open(w, c), 'cancel_now', { confirm_now: '1' })).text;
  };
  const ok = await run('iade1@ornek.com', async () => ({ providerRefundId: 'adj_1', status: 'pending' }));
  assert.match(ok, /iadesi istendi/);
  const bad = await run('iade2@ornek.com', async () => { throw new Error('zaman aşımı'); });
  assert.match(bad, /İadeniz kendiliğinden tamamlanamadı/);
  assert.doesNotMatch(bad, /iadesi istendi/);
}));
