import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createHasher, passwordProblem } from '../src/passwords.js';
import { hotp, verifyTotp, otpauthUri, newRecoveryCodes, hashRecovery, newSecret, totp } from '../src/totp.js';
import { base32Encode, base32Decode, truncateIp, normEmail, safeEqual } from '../src/util.js';
import { createRateLimiter, createLockout } from '../src/ratelimit.js';
import { createAuditLog } from '../src/audit.js';
import { createKeyset, generateKeySpec, loadKey, signJws, verifyJws, createKmsKey } from '../src/keys.js';
import { isLoopbackRedirect, redirectAllowed, defaultClients } from '../src/oauth.js';

test('parola: argon2id ya da scrypt özetle, doğrula, yeniden özetleme kararı', async () => {
  const h = createHasher({ cost: 'test' });
  const phc = await h.hash('çok-gizli-parola-1');
  assert.match(phc, /^\$(argon2id|scrypt)\$/);
  assert.equal(await h.verify('çok-gizli-parola-1', phc), true);
  assert.equal(await h.verify('cok-gizli-parola-1', phc), false);
  assert.equal(h.needsRehash(phc), false);
  const s = createHasher({ algorithm: 'scrypt', cost: 'test' });
  const sp = await s.hash('başka-parola-123');
  assert.match(sp, /^\$scrypt\$ln=10,r=8,p=1\$/);
  assert.equal(await s.verify('başka-parola-123', sp), true);
  assert.equal(await h.verify('başka-parola-123', sp), true, 'eski algoritmayla özetlenmiş parola da doğrulanır');
  if (h.algorithm === 'argon2id') assert.equal(h.needsRehash(sp), true, 'scrypt → argon2id geçişi');
  assert.equal(createHasher({ cost: 'default', algorithm: h.algorithm }).needsRehash(phc), true, 'düşük maliyet yeniden özetlenir');
  assert.equal(await h.verify('x', '$bozuk$'), false);
  assert.equal(await h.verify('x', '$scrypt$ln=30,r=8,p=1$AAAA$AAAA'), false, 'aşırı maliyet parametresi reddedilir');
});

test('parola kuralı: uzunluk, e-posta ile aynı, tekrar', () => {
  assert.equal(passwordProblem('kisa'), 'too_short');
  assert.equal(passwordProblem('a'.repeat(300)), 'too_long');
  assert.equal(passwordProblem('ali@ornek.com', 'ALI@ornek.com'), 'equals_email');
  assert.equal(passwordProblem('aaaaaaaaaaaa'), 'repeated');
  assert.equal(passwordProblem('uzun ve güzel bir parola'), null);
});

test('TOTP: RFC 6238 / RFC 4226 test vektörleri, pencere, tekrar koruması', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepEqual(base32Decode(secret), Buffer.from('12345678901234567890'));
  // RFC 4226 Ek D
  assert.equal(hotp(secret, 0), '755224');
  assert.equal(hotp(secret, 1), '287082');
  // RFC 6238 Ek B, T = 59 s → 94287082 (8 hane) → 6 hane 287082
  assert.equal(hotp(secret, 1, 8), '94287082');
  assert.equal(totp(secret, 59000), '287082');
  const now = 1111111109000; // RFC 6238 vektörü: 07081804
  assert.equal(hotp(secret, Math.floor(now / 30000), 8), '07081804');
  const code = totp(secret, now);
  const step = verifyTotp(secret, code, { now });
  assert.equal(step, Math.floor(now / 30000));
  assert.equal(verifyTotp(secret, code, { now, lastStep: step }), null, 'aynı kod ikinci kez kabul edilmez');
  assert.equal(verifyTotp(secret, totp(secret, now - 30000), { now }), step - 1, '±1 adım saat kayması');
  assert.equal(verifyTotp(secret, totp(secret, now - 90000), { now }), null);
  assert.equal(verifyTotp(secret, '12a456', { now }), null);
  assert.match(otpauthUri({ secret, account: 'a@b.co' }), /^otpauth:\/\/totp\/VoltCAD%3Aa%40b\.co\?secret=GEZD.*&period=30$/);
  const codes = newRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  assert.match(codes[0], /^[a-z2-9]{5}-[a-z2-9]{5}$/);
  assert.equal(hashRecovery(codes[0].toUpperCase()), hashRecovery(codes[0]));
  assert.equal(base32Decode(newSecret()).length, 20);
});

test('yardımcılar: IP kısaltma, e-posta, sabit zamanlı eşitlik', () => {
  assert.equal(truncateIp('203.0.113.77'), '203.0.113.0');
  assert.equal(truncateIp('::ffff:198.51.100.9'), '198.51.100.0');
  assert.equal(truncateIp('2001:db8:abcd:12::1'), '2001:db8:abcd::');
  assert.equal(normEmail('  Ali@Ornek.COM '), 'ali@ornek.com');
  assert.equal(normEmail('yok'), null);
  assert.equal(normEmail('a@b'), null);
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
});

test('hız sınırı: kova boşalır, zamanla dolar; kilit 10 hatada', () => {
  let t = 0;
  const rl = createRateLimiter({ x: { capacity: 3, perMs: 60000 } }, { now: () => t });
  assert.ok(rl.hit('x', 'k').ok); assert.ok(rl.hit('x', 'k').ok); assert.ok(rl.hit('x', 'k').ok);
  const r = rl.hit('x', 'k');
  assert.equal(r.ok, false);
  assert.ok(r.retryAfter >= 1);
  assert.ok(rl.hit('x', 'baska').ok, 'anahtarlar bağımsız');
  t += 20000;
  assert.ok(rl.hit('x', 'k').ok, '20 sn sonra 1 jeton doldu');
  assert.equal(rl.hit('x', 'k').ok, false);
  assert.ok(rl.hit('tanimsiz', 'k').ok);
  const lo = createLockout({ maxFailures: 3, now: () => t });
  lo.fail('u'); lo.fail('u');
  assert.equal(lo.locked('u'), false);
  lo.fail('u');
  assert.equal(lo.locked('u'), true);
  t += 16 * 60000;
  assert.equal(lo.locked('u'), false);
});

test('denetim kaydı: gizli alanlar yazılmaz, karma zinciri, takma adlandırma', () => {
  let t = 1000;
  const a = createAuditLog({ now: () => t++ });
  a.append('login.success', { actor: 'u1', ip: '203.0.113.9', details: { password: 'x', refresh_token: 'y', client: 'c' } });
  a.append('device.activated', { actor: 'u2', details: { device: 'd1' } });
  a.append('login.failed', { actor: 'u1', details: { nested: { otp: '123456' } } });
  const l = a.list();
  assert.equal(l[0].details.password, '[gizli]');
  assert.equal(l[0].details.refresh_token, '[gizli]');
  assert.equal(l[0].details.client, 'c');
  assert.equal(l[2].details.nested.otp, '[gizli]');
  assert.equal(l[0].ip, '203.0.113.0');
  assert.deepEqual(a.verify(), { ok: true, brokenAt: null });
  l[1].details.device = 'kurcalandı';
  assert.deepEqual(a.verify(), { ok: true, brokenAt: null }, 'list() kopya döner; iç kayıt değişmez');
  assert.deepEqual(createAuditLog({ entries: l }).verify(), { ok: false, brokenAt: 2 }, 'kurcalanmış döküm zincirde görülür');
  assert.deepEqual(createAuditLog({ entries: [l[0], l[2]] }).verify().ok, false, 'silinen kayıt görülür');
  assert.equal(a.pseudonymize('u1', 'deleted_x'), 2);
  assert.equal(a.forActor('u1').length, 0);
  assert.equal(a.forActor('deleted_x').length, 3);
  assert.equal(a.verify().ok, true);
});

test('anahtar kümesi: tek etkin anahtar, döndürme, JWKS, d/x eşleşmesi, KMS imzalayıcısı', async () => {
  const k1 = generateKeySpec('ent-1', 'retiring');
  const k2 = generateKeySpec('ent-2', 'active');
  const k0 = generateKeySpec('ent-0', 'retired');
  const ks = createKeyset([k0, k1, k2]);
  assert.equal(ks.active.kid, 'ent-2');
  assert.deepEqual(ks.jwks().keys.map((k) => k.kid), ['ent-1', 'ent-2'], 'emekli anahtar yayımlanmaz');
  assert.ok(ks.jwks().keys.every((k) => k.alg === 'EdDSA' && k.crv === 'Ed25519' && !('d' in k)));
  assert.throws(() => createKeyset([k1]), /tam bir etkin/);
  assert.throws(() => createKeyset([k2, { ...k2 }]), /tam bir etkin|yinelenen/);
  assert.throws(() => loadKey({ ...k2, x: k1.x }), /eşleşmiyor/);
  assert.throws(() => loadKey({ kid: 'bad kid', x: k1.x }), /kid/);
  const tok = await signJws(ks, { a: 1 }, { typ: 'vc-ent+jwt' });
  assert.equal(verifyJws(ks, tok, { typ: 'vc-ent+jwt' }).payload.a, 1);
  assert.equal(verifyJws(ks, tok, { typ: 'JWT' }), null, 'typ karışıklığı reddedilir');
  // eski anahtarla imzalanmış belirteç 'retiring' iken doğrulanır, 'retired' olunca doğrulanmaz
  const old = await signJws(createKeyset([{ ...k1, status: 'active' }]), { b: 2 }, { typ: 'x' });
  assert.equal(verifyJws(ks, old, { typ: 'x' }).payload.b, 2);
  assert.equal(verifyJws(createKeyset([{ ...k1, status: 'retired' }, k2]), old, { typ: 'x' }), null);
  // alg değiştirilmiş başlık
  const [, p, s] = tok.split('.');
  const noneHdr = Buffer.from(JSON.stringify({ alg: 'none', typ: 'vc-ent+jwt', kid: 'ent-2' })).toString('base64url');
  assert.equal(verifyJws(ks, `${noneHdr}.${p}.${s}`, { typ: 'vc-ent+jwt' }), null);
  // KMS: özel anahtar sürece verilmez, imza işlevi verilir
  const pair = crypto.generateKeyPairSync('ed25519');
  const x = pair.publicKey.export({ format: 'jwk' }).x;
  const kms = createKmsKey({ kid: 'kms-1', status: 'active', x, sign: async (b) => new Uint8Array(crypto.sign(null, Buffer.from(b), pair.privateKey)) });
  const ks2 = createKeyset([{ kid: 'kms-1', status: 'active', x, sign: kms.sign }]);
  const t2 = await signJws(ks2, { c: 3 }, { typ: 'x' });
  assert.equal(verifyJws(ks2, t2, { typ: 'x' }).payload.c, 3);
});

test('RFC 8252 loopback yönlendirme: 127.0.0.1 / [::1], port serbest, localhost ve başka yol yok', () => {
  assert.equal(isLoopbackRedirect('http://127.0.0.1:51234/callback'), true);
  assert.equal(isLoopbackRedirect('http://[::1]:9/callback'), true);
  assert.equal(isLoopbackRedirect('http://127.0.0.1/callback'), true);
  assert.equal(isLoopbackRedirect('http://localhost:5000/callback'), false);
  assert.equal(isLoopbackRedirect('https://127.0.0.1:5000/callback'), false);
  assert.equal(isLoopbackRedirect('http://127.0.0.1:5000/baska'), false);
  assert.equal(isLoopbackRedirect('http://user@127.0.0.1:5000/callback'), false);
  assert.equal(isLoopbackRedirect('http://127.0.0.1.evil.com/callback'), false);
  const c = defaultClients(['https://app.test/auth/callback']);
  assert.equal(redirectAllowed(c['voltcad-web'], 'https://app.test/auth/callback'), true);
  assert.equal(redirectAllowed(c['voltcad-web'], 'https://app.test/auth/callback?x=1'), false);
  assert.equal(redirectAllowed(c['voltcad-web'], 'http://127.0.0.1:5/callback'), false, 'web istemcisi loopback kullanamaz');
  assert.equal(redirectAllowed(c['voltcad-desktop'], 'https://app.test/auth/callback'), false);
});
