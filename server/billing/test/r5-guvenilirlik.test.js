// Sırasız / yinelenen / yarım kalan bildirimler, sağlayıcı kapalıyken iptal, ters ibraz ve panelden iade. Ağ yok: sahte fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { makeService, fixtureText, TEST_ENV } from './helpers.js';
import { signPaddle } from '../src/webhooks/paddle.js';
import { FileStore, MemoryStore } from '../src/store.js';
import { requestJson } from '../src/providers/http.js';
import { writeFileAtomic } from '../../src/atomicfile.js';

const SUB = 'sub_01jvctest0000000000000001', USER = 'u_paddle_1';
const T_CREATED = Date.parse('2027-01-10T10:00:05Z');
const at = (s) => Date.parse(s);

function deliver(c, name, { id, occurred, mutate, now } = {}) {
  const o = JSON.parse(fixtureText(`paddle/${name}.json`));
  if (id) o.event_id = id;
  if (occurred) o.occurred_at = occurred;
  mutate?.(o);
  if (now != null) c.clock.t = now;
  const raw = JSON.stringify(o);
  return c.service.handleWebhook('paddle', Buffer.from(raw), { 'paddle-signature': signPaddle(raw, TEST_ENV.PADDLE_WEBHOOK_SECRET, Math.floor(c.clock.t / 1000)) });
}
async function active(routes = {}) {
  const c = makeService({ now: T_CREATED, routes });
  await deliver(c, 'subscription.created');
  await deliver(c, 'transaction.completed');
  c.sub = async () => (await c.store.findSubscriptionsByUser(USER))[0];
  c.cancels = () => c.fetch.calls.filter((x) => x.key === `POST /subscriptions/${SUB}/cancel`).length;
  c.kinds = async () => (await c.store.listAudit()).map((a) => a.kind);
  c.notices = async () => (await c.store.listOutbox()).map((m) => m.kind);
  return c;
}
const canceledBody = { json: { data: { id: SUB, status: 'canceled' } } };
const adjustment = (action, total) => (o) => { o.data.action = action; o.data.id = `adj_${action}`; o.data.totals.total = String(total); };

test('hemen iptal sırasında sağlayıcı kapalıysa sağlayıcı iptali ulaşana kadar yinelenir', async () => {
  const c = await active();
  c.fetch.routes[`POST /subscriptions/${SUB}/cancel`] = () => { throw new Error('bağlantı yok'); };
  const s = await c.sub();
  const r = await c.service.cancel({ actor: { userId: USER }, subscriptionId: s.id, when: 'now', refund: 'none' });
  assert.equal(r.subscription.status, 'canceled');
  assert.equal((await c.sub()).providerCancelPending, 'now');
  await c.service.runDueJobs();
  assert.equal((await c.sub()).providerCancelPending, 'now', 'hâlâ kapalı: bekler');
  c.fetch.routes[`POST /subscriptions/${SUB}/cancel`] = canceledBody;
  assert.equal((await c.service.runDueJobs()).providerCancelRetried, 1);
  assert.equal((await c.sub()).providerCancelPending, null);
  const n = c.cancels();
  await c.service.runDueJobs();
  assert.equal(c.cancels(), n, 'iletildikten sonra yinelenmez');
});

test('sağlayıcı aboneliği zaten bitirmişse iptal hatası iş bitmiş sayılır, sonsuza dek yinelenmez', async () => {
  const c = await active();
  c.fetch.routes[`POST /subscriptions/${SUB}/cancel`] = { status: 409, json: { error: { code: 'subscription_locked' } } };
  c.fetch.routes[`GET /subscriptions/${SUB}`] = { json: { data: { ...JSON.parse(fixtureText('paddle/subscription.canceled.json')).data } } };
  await c.service.cancel({ actor: { userId: USER }, subscriptionId: (await c.sub()).id, when: 'now', refund: 'none' });
  assert.equal((await c.sub()).providerCancelPending ?? null, null);
});

test('iptalden sonra yine de para çekildiyse ödeme kaydedilir, uyarılır ve sağlayıcı iptali yeniden istenir', async () => {
  const c = await active({ [`POST /subscriptions/${SUB}/cancel`]: canceledBody });
  await c.service.cancel({ actor: { userId: USER }, subscriptionId: (await c.sub()).id, when: 'now', refund: 'none' });
  const n = c.cancels();
  await deliver(c, 'transaction.completed', { id: 'evt_after', occurred: '2028-01-10T10:00:00Z', now: at('2028-01-10T10:00:01Z'), mutate: (o) => { o.data.id = 'txn_after'; } });
  const s = await c.sub();
  assert.equal(s.status, 'canceled', 'son durum geri açılmaz');
  assert.equal((await c.store.listPayments(s.id)).length, 2);
  assert.ok((await c.kinds()).includes('payment_after_cancel'));
  assert.equal(c.cancels(), n + 1);
  assert.equal((await c.service.entitlement(USER)).active, false);
});

test('geç gelen "ödeme başarısız" sonradan alınmış ödemeyi gecikmeye düşürmez', async () => {
  const c = await active();
  const period = { starts_at: '2028-01-10T10:00:00.000Z', ends_at: '2029-01-10T10:00:00.000Z' };
  await deliver(c, 'transaction.completed', { id: 'evt_ok', occurred: '2028-01-10T12:00:00Z', now: at('2028-01-10T12:00:01Z'), mutate: (o) => { o.data.id = 'txn_ok'; o.data.billing_period = period; } });
  await deliver(c, 'transaction.payment_failed', { id: 'evt_late', occurred: '2028-01-10T10:00:05Z', now: at('2028-01-10T12:05:00Z') });
  assert.equal((await c.sub()).status, 'active');
  assert.ok(!(await c.notices()).includes('payment_failed'), 'kullanıcıya yanlış uyarı gitmez');
  assert.ok((await c.kinds()).includes('payment_failed_stale'));
});

test('geç gelen eski dönem ödemesi yeni başarısızlığı silmez', async () => {
  const c = await active();
  await deliver(c, 'transaction.payment_failed', { now: at('2028-01-10T10:00:06Z') });
  assert.equal((await c.sub()).status, 'past_due');
  await deliver(c, 'transaction.completed', { id: 'evt_old', occurred: '2027-06-01T10:00:00Z', now: at('2028-01-10T11:00:00Z'), mutate: (o) => { o.data.id = 'txn_old'; } });
  assert.equal((await c.sub()).status, 'past_due');
});

test('işlenirken süreç ölürse olay kaybolmaz: eşzamanlı tekrar 503, süre dolunca devralınır', async () => {
  const store = new MemoryStore();
  assert.equal(await store.claimEvent('k', 0, 1000), true);
  assert.equal(await store.claimEvent('k', 999, 1000), false);
  assert.equal(await store.claimEvent('k', 1000, 1000), true);

  const c = makeService({ now: T_CREATED });
  await c.store.claimEvent('paddle:evt_01jvctest0000000000000001', T_CREATED); // işlemeye başladı ve öldü
  await assert.rejects(deliver(c, 'subscription.created'), (e) => e.code === 'E_RETRY' && e.status === 503);
  assert.equal((await c.store.findSubscriptionsByUser(USER)).length, 0);
  assert.equal((await deliver(c, 'subscription.created', { now: T_CREATED + 11 * 60_000 })).status, 200);
  assert.equal((await c.store.findSubscriptionsByUser(USER)).length, 1);
  assert.equal((await deliver(c, 'subscription.created')).body.duplicate, true);
});

test('ters ibraz (chargeback) içinde bulunulan dönemin erişimini kapatır; eski dönem ödemesininki kapatmaz', async () => {
  const c = await active({ [`POST /subscriptions/${SUB}/cancel`]: canceledBody });
  await deliver(c, 'adjustment.updated', { id: 'evt_cb', now: at('2027-03-01T09:00:01Z'), mutate: adjustment('chargeback', 104900) });
  assert.equal((await c.sub()).status, 'canceled');
  assert.equal((await c.sub()).cancelReason, 'chargeback');
  assert.equal(c.cancels(), 1);
  assert.equal((await c.service.entitlement(USER)).active, false);

  const d = await active();
  await d.store.saveSubscription({ ...(await d.sub()), periodEnd: at('2029-01-10T10:00:00Z') });
  await deliver(d, 'adjustment.updated', { id: 'evt_cb', now: at('2028-02-01T09:00:00Z'), mutate: adjustment('chargeback', 104900) });
  assert.equal((await d.sub()).status, 'active');
  assert.ok((await d.kinds()).includes('chargeback'));
});

test('sağlayıcı panelinden yapılan iade kaydedilir: sonraki iade ödenen tutarı aşamaz', async () => {
  const c = await active();
  await deliver(c, 'adjustment.updated', { id: 'evt_panel', now: at('2027-03-01T09:00:01Z'), mutate: adjustment('refund', 100000) });
  await deliver(c, 'adjustment.updated', { id: 'evt_panel2', now: at('2027-03-01T09:00:02Z'), mutate: adjustment('refund', 100000) });
  const s = await c.sub();
  const refunds = await c.store.listRefunds((await c.store.listPayments(s.id))[0].id);
  assert.deepEqual(refunds.map((r) => [r.rule, r.amount, r.status]), [['provider_panel', 100000, 'completed']]);
  await assert.rejects(c.service.refund({ actor: { userId: 'a', isAdmin: true }, subscriptionId: s.id, mode: 'amount', amount: 5000, idempotencyKey: 'panel-sonrasi-1' }));
  assert.equal(c.fetch.calls.filter((x) => x.key === 'POST /adjustments').length, 0);
});

test('iki ödeme sayfası da ödenirse kullanıcı ve yönetici uyarılır', async () => {
  const c = await active();
  await deliver(c, 'subscription.created', { id: 'evt_dup', occurred: '2027-01-10T10:30:00Z', now: at('2027-01-10T10:30:01Z'), mutate: (o) => { o.data.id = 'sub_ikinci'; } });
  assert.equal((await c.store.findSubscriptionsByUser(USER)).length, 2);
  assert.ok((await c.kinds()).includes('duplicate_subscription'));
  assert.ok((await c.notices()).includes('duplicate_subscription'));
});

test('dosya deposu: yeniden açılınca kayıt ve bildirim kutusu durur; dosya kilitliyse yazım yeniden denenir', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-bill-'));
  try {
    const file = path.join(dir, 'odeme.json');
    const a = new FileStore(file);
    await a.appendOutbox({ id: 'm1', at: 1, kind: 'payment_receipt', userId: 'u', subscriptionId: 's', data: {} });
    await a.appendOutbox({ id: 'm2', at: 1, kind: 'payment_receipt', userId: 'u', subscriptionId: 's', data: {} });
    await a.updateOutbox('m2', { attempts: 3 });
    await a.removeOutbox('m1');
    assert.deepEqual((await new FileStore(file).listOutbox()).map((m) => [m.id, m.attempts]), [['m2', 3]]);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);

    let n = 0;
    const busy = (times) => ({ ...fs, renameSync: (x, y) => { if (n++ < times) throw Object.assign(new Error('kilitli'), { code: 'EPERM' }); fs.renameSync(x, y); } });
    writeFileAtomic(file, '{"a":1}', { io: busy(2) });
    assert.equal(fs.readFileSync(file, 'utf8'), '{"a":1}');
    n = 0;
    assert.throws(() => writeFileAtomic(file, 'bozuk', { io: busy(99), tries: 2 }), /kilitli/);
    assert.equal(fs.readFileSync(file, 'utf8'), '{"a":1}', 'başarısız yazım eskiyi bozmaz');
    assert.deepEqual(fs.readdirSync(dir), ['odeme.json'], 'geçici dosya kalmaz');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('sağlayıcı yanıtının gövdesi yarıda durursa istek süre sınırında biter ve "ulaşılamadı" sayılır', { timeout: 10_000 }, async () => {
  const server = http.createServer((q, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"data":'); });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  try {
    await assert.rejects(requestJson(fetch, { method: 'GET', url: `http://127.0.0.1:${server.address().port}/`, timeoutMs: 200 }), (e) => e.code === 'E_PROVIDER_UNREACHABLE');
  } finally { server.closeAllConnections(); server.close(); }
});
