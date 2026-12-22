import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEd25519Verifier, normalizeClaims, canWrite, bearer } from '../src/auth.js';
import { makeSigner } from './helpers.js';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

test('geçerli EdDSA belirteci normalleştirilir', async () => {
  const s = makeSigner('kA');
  const v = createEd25519Verifier({ keys: { kA: s.pub }, issuer: 'acc' });
  const c = await v.verify(s.token({ sub: 'u1', iss: 'acc', plan: 'Standard', team: { id: 'T1', role: 'Admin' }, dev: 'abc' }));
  assert.equal(c.userId, 'u1');
  assert.equal(c.plan, 'standard');
  assert.equal(c.teamId, 'T1');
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

test('eş anlamlı alanlar ve yazma yetkisi', () => {
  const c = normalizeClaims({ sub: 'u', plan: 'free', feat: ['cloud'], tid: 'T', trole: 'member', exp: 1 });
  assert.deepEqual([...c.features], ['cloud']);
  assert.equal(c.teamId, 'T');
  assert.equal(canWrite(c), true);
  assert.equal(canWrite(normalizeClaims({ sub: 'u', plan: 'free', exp: 1 })), false);
  assert.equal(canWrite(normalizeClaims({ sub: 'u', plan: 'trial', exp: 1 })), true);
  assert.equal(bearer({ authorization: 'Bearer a.b.c' }), 'a.b.c');
  assert.equal(bearer({ authorization: 'Basic x' }), null);
});
