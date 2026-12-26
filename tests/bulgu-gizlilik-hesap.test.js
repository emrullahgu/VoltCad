// Bulgu (gizlilik): lisans durumu saat değişikliğinde ve bulut depoda yetki sınırı.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { featuresFor, limitsFor } from '../src/license/plans.js';
import { createLicenseManager, memoryStorage } from '../src/license/manager.js';
import { nodeVerifier } from '../src/store/trust.js';
import { makeApp, newId, fakeOpaque, bundle } from '../server/storage/test/helpers.js';

const DAY = 86400000, NOW = Date.UTC(2027, 1, 1, 12);
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token() {
  const iat = NOW / 1000;
  const s = `${b64({ alg: 'EdDSA', typ: 'vc-ent+jwt', kid: 'k1' })}.${b64({ v: 1, iss: 'https://hesap.test', aud: 'voltcad-desktop', sub: 'u_1', jti: 'e_1', iat, nbf: iat - 60, exp: iat + 86400, grace: iat + 14 * 86400, plan: 'pro', features: featuresFor('pro'), limits: limitsFor('pro'), seat: null, trial: null, dev: null, ev: true })}`;
  return `${s}.${crypto.sign(null, Buffer.from(s), privateKey).toString('base64url')}`;
}
const config = { issuer: 'https://hesap.test', keys: [{ kid: 'k1', x: publicKey.export({ format: 'jwk' }).x }], mode: 'strict' };

test('uygulama açıkken saat geri alınırsa çevrimdışı süre uzamaz (yeniden başlatınca da)', async () => {
  let now = NOW;
  const storage = memoryStorage();
  const mk = () => createLicenseManager({ config, storage, verifiers: [nodeVerifier(crypto)], now: () => now });
  const m = mk();
  await m.init();
  assert.equal((await m.setToken(token())).ok, true);
  now = NOW + 13 * DAY; // uygulama hiç kapanmadı
  assert.equal(m.state().status, 'offline');
  now = NOW + 15 * DAY;
  assert.equal(m.state().status, 'expired');
  now = NOW + 2 * DAY; // saat geri alındı
  assert.equal(m.state().ok, false);
  assert.equal(m.state().status, 'clock');
  assert.equal(m.has('elec.calc'), false);
  await new Promise((r) => setTimeout(r, 0));
  const m2 = mk();
  assert.equal((await m2.init()).status, 'clock');
  now = NOW + 13 * DAY; // saat düzeltildi: kilit kalmaz
  await m2.evaluate();
  assert.equal(m2.state().status, 'offline');
});

test('küçük saat düzeltmesi (yaz saati, eşitleme) lisansı düşürmez; süre sonrası ileri kaymış saat de kilitlemez', async () => {
  let now = NOW;
  const m = createLicenseManager({ config, storage: memoryStorage(), verifiers: [nodeVerifier(crypto)], now: () => now });
  await m.init(); await m.setToken(token());
  now = NOW + 5 * DAY; assert.equal(m.state().ok, true);
  now -= 3600000; assert.equal(m.state().ok, true);
  now = NOW + 4000 * DAY; assert.equal(m.state().status, 'expired');
  now = NOW + 5 * DAY; assert.equal(m.state().ok, true);
});

test('bulut klasörü: yönetici, başka yöneticinin rolünü düşüremez ve sarılı anahtarını değiştiremez', async () => {
  const A = await makeApp();
  const tok = (sub) => A.signer.token({ sub, plan: 'team', seat: { team: 'T1' } });
  for (const u of ['sahip', 'y1', 'y2', 'e1']) await A.call('PUT', '/v1/keys', { token: tok(u), body: bundle() });
  const fid = newId(), key = fakeOpaque();
  const members = { sahip: { wrappedKey: fakeOpaque() }, y1: { role: 'admin', wrappedKey: fakeOpaque() }, y2: { role: 'admin', wrappedKey: key }, e1: { role: 'editor', wrappedKey: fakeOpaque() } };
  assert.equal((await A.call('POST', '/v1/folders', { token: tok('sahip'), body: { id: fid, kind: 'team', encName: fakeOpaque(), members } })).status, 201);
  const set = (by, uid, body) => A.call('PUT', `/v1/folders/${fid}/members/${uid}`, { token: tok(by), body });
  assert.equal((await A.call('DELETE', `/v1/folders/${fid}/members/y2`, { token: tok('y1') })).status, 403, 'çıkarma zaten yasak');
  assert.equal((await set('y1', 'y2', { role: 'viewer' })).status, 403);
  assert.equal((await set('y1', 'y2', { role: 'viewer', wrappedKey: fakeOpaque() })).status, 403);
  const mine = (await A.call('GET', '/v1/bootstrap', { token: tok('y2') })).json.folders[0];
  assert.deepEqual([mine.role, mine.wrappedKey], ['admin', key]);
  assert.equal((await set('y1', 'e1', { role: 'viewer' })).status, 200);
  assert.equal((await set('y1', 'y1', { role: 'editor' })).status, 200, 'kendi yetkisini bırakabilir');
  assert.equal((await set('sahip', 'y2', { role: 'editor' })).status, 200);
});
