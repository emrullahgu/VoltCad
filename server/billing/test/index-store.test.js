import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBilling, FileStore, MemoryStore, MemoryInvoiceProvider } from '../src/index.js';
import { TEST_ENV, fakeFetch } from './helpers.js';

test('createBilling: anahtarsız ortamda sağlayıcılar kapalı, uçlar 503', async () => {
  const b = createBilling({ env: {} });
  assert.deepEqual(b.ready, { paddle: false, iyzico: false });
  await assert.rejects(b.service.createCheckout({ userId: 'u', plan: 'pro', interval: 'yearly', currency: 'USD' }), (e) => e.code === 'E_CONFIG' || e.code === 'E_PROVIDER_DISABLED');
});

test('createBilling: test ortamıyla iki sağlayıcı ve fatura bağdaştırıcısı', () => {
  const b = createBilling({ env: TEST_ENV, fetch: fakeFetch(), invoiceProvider: new MemoryInvoiceProvider() });
  assert.deepEqual(b.ready, { paddle: true, iyzico: true });
  assert.equal(typeof b.handler, 'function');
  assert.throws(() => createBilling({ env: TEST_ENV, invoiceProvider: { name: 'eksik' } }), (e) => e.code === 'E_INVOICE_PROVIDER');
});

test('FileStore: kayıtlar dosyaya yazılır ve yeniden yüklenir; düz sır yok', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vc-billing-'));
  try {
    const path = join(dir, 'store.json');
    const s1 = new FileStore(path);
    await s1.saveSubscription({ id: 'sub_1', userId: 'u', provider: 'none', status: 'trialing', createdAt: 1, history: [] });
    assert.equal(await s1.claimEvent('k', 1), true);
    assert.equal(await s1.claimEvent('k', 2), false);
    const s2 = new FileStore(path);
    assert.equal((await s2.getSubscription('sub_1')).status, 'trialing');
    assert.equal(await s2.claimEvent('k', 3), false, 'tekrar kaydı yeniden başlatmada korunur');
    assert.ok(!readFileSync(path, 'utf8').includes(TEST_ENV.PADDLE_API_KEY));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('MemoryStore kopya döndürür: çağıranın değişikliği depoya sızmaz', async () => {
  const s = new MemoryStore();
  const sub = { id: 'a', userId: 'u', status: 'active', createdAt: 1, history: [] };
  await s.saveSubscription(sub);
  sub.status = 'canceled';
  const got = await s.getSubscription('a');
  assert.equal(got.status, 'active');
  got.status = 'past_due';
  assert.equal((await s.getSubscription('a')).status, 'active');
});
