import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEd25519Verifier, normalizeClaims, canWrite, bearer } from '../src/auth.js';
import { makeSigner } from './helpers.js';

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
  const v = createEd25519Verifier({ keys: { kA: s.pub } });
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
  const v = createEd25519Verifier({ keys: { old: a.pub, new: b.pub } });
  assert.equal((await v.verify(a.token({ sub: 'x' }))).userId, 'x');
  assert.equal((await v.verify(b.token({ sub: 'y' }))).userId, 'y');
});

// Hesap servisinin (server/src/entitlements.js issue()) ürettiği yük ve başlık biçimi
const accountClaims = (over = {}) => {
  const iat = Math.floor(Date.now() / 1000);
  return { v: 1, iss: 'https://hesap.example', aud: 'voltcad-desktop', sub: 'u_abc', jti: 'e_1', iat, nbf: iat - 60, exp: iat + 86400, grace: iat + 14 * 86400,
    plan: 'team', features: ['cad.edit', 'cloud.storage', 'team.cloud'], limits: { devicesPerSeat: 3, cloudGb: 100, watermark: null },
    seat: { team: 't_9', role: 'owner' }, trial: null, plan_until: iat + 9e6, dev: 'x'.repeat(43), ev: true, ...over };
};

test('sözleşme: hesap servisinin yetki belirteci kabul; aynı anahtarla imzalı id_token ve iptal listesi RET', async () => {
  const s = makeSigner('ent-2027-01');
  const v = createEd25519Verifier({ keys: { 'ent-2027-01': s.pub }, issuer: 'https://hesap.example' });
  const c = await v.verify(s.token(accountClaims()));
  assert.equal(c.teamId, 't_9');
  assert.equal(c.memberOf, 't_9');
  assert.equal(c.teamRole, 'owner');
  assert.equal(c.cloudGb, 100);
  assert.equal(canWrite(c), true);
  assert.equal((await v.verify(s.token(accountClaims({ aud: 'voltcad-web', seat: null })))).teamId, null);
  assert.equal((await v.verify(s.token(accountClaims({ aud: 'voltcad-storage' })))).userId, 'u_abc');
  // id_token: aud istemci kimliği, typ JWT → depo yetkisi değildir
  for (const typ of ['JWT', undefined, 'at+jwt', 'vc-revoc+jwt']) await assert.rejects(v.verify(s.token({ iss: 'https://hesap.example', aud: 'voltcad-desktop', sub: 'u_abc' }, { typ })), /typ/);
  // abonelik bitti ama hâlâ üye: yalnız memberOf
  const lapsed = await v.verify(s.token(accountClaims({ plan: 'free', features: [], limits: { cloudGb: 0 }, seat: null, member: { team: 't_9', role: 'member' } })));
  assert.equal(lapsed.teamId, null);
  assert.equal(lapsed.memberOf, 't_9');
  // yapılandırmayla daraltılabilir
  const strict = createEd25519Verifier({ keys: { 'ent-2027-01': s.pub }, audience: 'voltcad-storage' });
  await assert.rejects(strict.verify(s.token(accountClaims())), /aud/);
});

test('yazma yetkisi ve sınır alanları', () => {
  assert.equal(canWrite(normalizeClaims({ sub: 'u', plan: 'free', features: ['cloud.storage'], exp: 1 })), true);
  for (const bad of [-1, '50', NaN, 1e9, null]) assert.equal(normalizeClaims({ sub: 'u', limits: { cloudGb: bad }, exp: 1 }).cloudGb, null);
  assert.equal(canWrite(normalizeClaims({ sub: 'u', plan: 'free', exp: 1 })), false);
  assert.equal(canWrite(normalizeClaims({ sub: 'u', plan: 'trial', exp: 1 })), true);
  assert.equal(bearer({ authorization: 'Bearer a.b.c' }), 'a.b.c');
  assert.equal(bearer({ authorization: 'Basic x' }), null);
});
