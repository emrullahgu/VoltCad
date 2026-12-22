import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEd25519Verifier, normalizeClaims, canWrite, bearer } from '../src/auth.js';
import { readConfig } from '../src/config.js';
import { makeSigner, ISSUER } from './helpers.js';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

test('geçerli EdDSA belirteci normalleştirilir', async () => {
  const s = makeSigner('kA');
  const v = createEd25519Verifier({ keys: { kA: s.pub }, issuer: 'acc' });
  const c = await v.verify(s.token({ sub: 'u1', iss: 'acc', plan: 'Standard', seat: { team: 'T1', role: 'Admin' }, dev: 'abc' }));
  assert.equal(c.userId, 'u1');
  assert.equal(c.plan, 'standard');
  assert.equal(c.teamId, 'T1');
  assert.equal(c.memberOf, 'T1');
  assert.equal(c.teamRole, 'admin');
  assert.equal(c.device, 'abc');
  assert.equal(c.kid, 'kA');
});

test('alg none / HS256 / bilinmeyen kid / bozuk imza / süre / aud reddedilir', async () => {
  const s = makeSigner('kA');
  const v = createEd25519Verifier({ keys: { kA: s.pub }, issuer: ISSUER });
  const good = s.token({ sub: 'u1' });
  const [h, p] = good.split('.');
  await assert.rejects(v.verify(`${b64({ alg: 'none', kid: 'kA' })}.${p}.AA`), /alg/);
  await assert.rejects(v.verify(`${b64({ alg: 'HS256', kid: 'kA' })}.${p}.AA`), /alg/);
  await assert.rejects(v.verify(s.token({ sub: 'u1' }, { kid: 'kX' })), /kid/);
  await assert.rejects(v.verify(`${h}.${b64({ sub: 'u2', aud: 'voltcad-storage', exp: 9e9 })}.${good.split('.')[2]}`), /imza/);
  await assert.rejects(v.verify(s.token({ sub: 'u1', exp: Math.floor(Date.now() / 1000) - 3600 })), /süresi/);
  await assert.rejects(v.verify(s.token({ sub: 'u1', aud: 'baska' })), /aud/);
  await assert.rejects(v.verify(s.token({ sub: 'u1', nbf: Math.floor(Date.now() / 1000) + 3600 })), /henüz/);
  await assert.rejects(v.verify(s.token({ sub: '__proto__' })), /sub/);
  await assert.rejects(v.verify(s.token({ sub: 'u1' }, { crit: ['x'] })), /crit/);
  await assert.rejects(v.verify('a.b'), /biçim/);
  await assert.rejects(v.verify('x'.repeat(9000)), /yok/);
});

test('anahtar döndürme: iki kid birlikte geçerli', async () => {
  const a = makeSigner('old'), b = makeSigner('new');
  const v = createEd25519Verifier({ keys: { old: a.pub, new: b.pub }, issuer: ISSUER });
  assert.equal((await v.verify(a.token({ sub: 'x' }))).userId, 'x');
  assert.equal((await v.verify(b.token({ sub: 'y' }))).userId, 'y');
});

// Hesap servisinin (server/src/entitlements.js serviceToken()) ürettiği yük ve başlık biçimi
const serviceClaims = (over = {}) => {
  const iat = Math.floor(Date.now() / 1000);
  return { v: 1, iss: ISSUER, aud: 'voltcad-storage', sub: 'u_abc', jti: 's_1', iat, nbf: iat - 60, exp: iat + 600,
    plan: 'team', features: ['cad.edit', 'cloud.storage', 'team.cloud'], limits: { devicesPerSeat: 3, cloudGb: 100, watermark: null },
    seat: { team: 't_9', role: 'owner' }, member: { team: 't_9', role: 'owner' }, dev: 'x'.repeat(43), ...over };
};

test('sözleşme: depoya özel hizmet belirteci kabul; genel yetki belirteci, id_token ve iptal listesi RET', async () => {
  const s = makeSigner('ent-2027-01');
  const v = createEd25519Verifier({ keys: { 'ent-2027-01': s.pub }, issuer: ISSUER });
  const c = await v.verify(s.token(serviceClaims()));
  assert.equal(c.teamId, 't_9');
  assert.equal(c.memberOf, 't_9');
  assert.equal(c.teamRole, 'owner');
  assert.equal(c.cloudGb, 100);
  assert.equal(canWrite(c), true);
  // aynı anahtarla imzalı öbür belirteçler: typ farklı → depo yetkisi değildir (içerik aynı olsa da)
  for (const typ of ['vc-ent+jwt', 'JWT', undefined, 'at+jwt', 'vc-revoc+jwt', 'application/vc-svc+jwt']) await assert.rejects(v.verify(s.token(serviceClaims(), { typ })), /typ/);
  for (const aud of ['voltcad-desktop', 'voltcad-web', undefined]) await assert.rejects(v.verify(s.token(serviceClaims({ aud }))), /aud/);
  await assert.rejects(v.verify(s.token(serviceClaims({ iss: 'https://baska.example' }))), /iss/);
  for (const k of ['jku', 'jwk', 'x5u', 'x5c', 'b64']) await assert.rejects(v.verify(s.token(serviceClaims(), { [k]: 'x' })), new RegExp(k));
  // uzun ömürlü belirteç (24 saat) hizmet belirteci sayılmaz
  const iat = Math.floor(Date.now() / 1000);
  await assert.rejects(v.verify(s.token(serviceClaims({ exp: iat + 86400 }))), /ömrü/);
  await assert.rejects(v.verify(s.token(serviceClaims({ iat: undefined }))), /ömrü/);
  // abonelik bitti ama hâlâ üye: yalnız memberOf
  const lapsed = await v.verify(s.token(serviceClaims({ plan: 'free', features: [], limits: { cloudGb: 0 }, seat: null, member: { team: 't_9', role: 'member' } })));
  assert.equal(lapsed.teamId, null);
  assert.equal(lapsed.memberOf, 't_9');
  assert.throws(() => createEd25519Verifier({ keys: { k: s.pub } }), /issuer/, 'iss denetimi kapatılamaz');
});

test('yapılandırma: anahtarlar JWKS / [{kid,x}] / {kid:x}; iss zorunlu; özel anahtar reddedilir; varsayılan aud yalnız depo', () => {
  const s = makeSigner('k1');
  const base = { STORAGE_TOKEN_ISSUER: ISSUER };
  for (const v of [{ k1: s.pub }, [{ kid: 'k1', x: s.pub }], { keys: [{ kty: 'OKP', crv: 'Ed25519', kid: 'k1', x: s.pub }] }]) {
    assert.deepEqual(readConfig({ ...base, STORAGE_TOKEN_KEYS: JSON.stringify(v) }).tokenKeys, { k1: s.pub });
  }
  assert.deepEqual(readConfig(base).tokenAudience, ['voltcad-storage']);
  assert.throws(() => readConfig({ STORAGE_TOKEN_KEYS: JSON.stringify({ k1: s.pub }) }), /ISSUER/);
  assert.throws(() => readConfig({ ...base, STORAGE_TOKEN_KEYS: JSON.stringify([{ kid: 'k1', x: s.pub, d: 'gizli' }]) }), /özel anahtar/);
  assert.throws(() => readConfig({ ...base, STORAGE_TOKEN_KEYS: 'x' }), /JSON/);
});

test('yazma yetkisi ve sınır alanları', () => {
  assert.equal(canWrite(normalizeClaims({ sub: 'u', plan: 'free', features: ['cloud.storage'], exp: 1 })), true);
  for (const bad of [-1, '50', NaN, 1e9, null]) assert.equal(normalizeClaims({ sub: 'u', limits: { cloudGb: bad }, exp: 1 }).cloudGb, null);
  assert.equal(canWrite(normalizeClaims({ sub: 'u', plan: 'free', exp: 1 })), false);
  assert.equal(canWrite(normalizeClaims({ sub: 'u', plan: 'trial', exp: 1 })), true);
  assert.equal(bearer({ authorization: 'Bearer a.b.c' }), 'a.b.c');
  assert.equal(bearer({ authorization: 'Basic x' }), null);
});
