// Bulut depo (Ü6.9) istemci şifreleme, biçim ve eşitleme mantığı (src/cloud/*.js; docs/features/cloud.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createKeyBundle, unlockKeyBundle, rewrapKeyBundle, wrapForMember, unwrapForMe, wrapKey, unwrapKey, sealJson, openJson,
  encryptEnvelope, decryptEnvelope, deriveShareKeys, newKey, grantSender, fingerprint,
} from '../src/cloud/crypto.js';
import { b64u, fromB64u, encodeFrame, decodeFrame, buildShareLink, parseShareLink, newId, randomBytes, utf8 } from '../src/cloud/format.js';
import { planSave, planSync, conflictCopyName, normalizeLink, projectNameFromFile } from '../src/cloud/sync.js';

test('base64url ve çerçeve gidiş-dönüş', () => {
  const b = randomBytes(100000);
  assert.deepEqual(fromB64u(b64u(b)), b);
  assert.match(newId(), /^[A-Za-z0-9_-]{22}$/);
  const f = decodeFrame(encodeFrame({ a: 1, ş: 'ğ' }, new Uint8Array([7, 8])));
  assert.deepEqual(f.head, { a: 1, ş: 'ğ' });
  assert.deepEqual([...f.blob], [7, 8]);
  assert.throws(() => decodeFrame(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), /çerçeve/);
  assert.throws(() => fromB64u('a+b'), /base64url/);
});

test('anahtar demeti: doğru parola açar, yanlış parola BAD_PASSPHRASE, zayıf parola ret, parola değişimi', async () => {
  await assert.rejects(createKeyBundle('kisa'), (e) => e.code === 'WEAK');
  const { bundle, keys } = await createKeyBundle('çok gizli parola 1');
  assert.equal(bundle.kdf.alg, 'PBKDF2-SHA512');
  assert.ok(bundle.kdf.iter >= 210000);
  assert.match(bundle.encPriv, /^k1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.ok(!JSON.stringify(bundle).includes('çok gizli'));
  await assert.rejects(unlockKeyBundle(bundle, 'yanlış parola 123'), (e) => e.code === 'BAD_PASSPHRASE');
  const k2 = await unlockKeyBundle(bundle, 'çok gizli parola 1');
  assert.equal(k2.pub, keys.pub);
  // gizli anahtar dışa aktarılamaz
  await assert.rejects(globalThis.crypto.subtle.exportKey('pkcs8', k2.priv));
  const b2 = await rewrapKeyBundle(bundle, 'çok gizli parola 1', 'yeni uzun parola 2');
  assert.equal(b2.pub, bundle.pub);
  await assert.rejects(unlockKeyBundle(b2, 'çok gizli parola 1'), (e) => e.code === 'BAD_PASSPHRASE');
  assert.equal((await unlockKeyBundle(b2, 'yeni uzun parola 2')).pub, bundle.pub);
});

test('sunucu açık anahtarı değiştirirse kasa açılmaz (pub, encPriv AAD\'sinde bağlı ve gizli anahtardan hesaplanır)', async () => {
  const { bundle } = await createKeyBundle('kurban parolası 1');
  const attacker = (await createKeyBundle('saldirgan parola 2')).bundle;
  await assert.rejects(unlockKeyBundle({ ...bundle, pub: attacker.pub }, 'kurban parolası 1'), (e) => e.code === 'BAD_PASSPHRASE');
  await assert.rejects(rewrapKeyBundle({ ...bundle, pub: attacker.pub }, 'kurban parolası 1', 'yeni uzun parola'), (e) => e.code === 'BAD_PASSPHRASE');
  await assert.rejects(unlockKeyBundle({ ...bundle, v: 1 }, 'kurban parolası 1'), (e) => e.code === 'FORMAT', 'eski (bağsız) biçime düşürülemez');
  await assert.rejects(unlockKeyBundle({ ...bundle, kdf: { ...bundle.kdf, iter: 1e9 } }, 'kurban parolası 1'), (e) => e.code === 'FORMAT');
  assert.match(await fingerprint(bundle.pub), /^([0-9A-F]{4} ){7}[0-9A-F]{4}$/);
  assert.notEqual(await fingerprint(bundle.pub), await fingerprint(attacker.pub));
});

test('üyeye sarma (ECDH P-384): yalnız alıcı açar, bağlam (AAD) değişirse açılmaz, saran kişi taklit edilemez', async () => {
  const a = (await createKeyBundle('alici parolasi 1')).keys;
  const b = (await createKeyBundle('baska kullanici 2')).keys;
  const evil = (await createKeyBundle('kotu sunucu 3333')).keys;
  const fk = newKey();
  const w = await wrapForMember(fk, a.pub, 'folder:X', b);
  assert.match(w, /^e2\./);
  assert.ok(w.length <= 1024);
  assert.equal(grantSender(w), b.pub);
  assert.deepEqual(await unwrapForMe(w, a, 'folder:X'), fk);
  await assert.rejects(unwrapForMe(w, b, 'folder:X'), (e) => e.code === 'DECRYPT');
  await assert.rejects(unwrapForMe(w, a, 'folder:Y'), (e) => e.code === 'DECRYPT');
  // yalnız açık anahtarları bilen sunucu, b (ya da a'nın kendisi) sarmış gibi gösteremez
  for (const claimed of [b.pub, a.pub]) {
    const forged = await wrapForMember(newKey(), a.pub, 'folder:X', { pub: claimed, priv: evil.priv });
    assert.equal(grantSender(forged), claimed);
    await assert.rejects(unwrapForMe(forged, a, 'folder:X'), (e) => e.code === 'DECRYPT');
  }
});

test('simetrik sarma ve şifreli üst veri', async () => {
  const k = newKey(), d = newKey();
  const w = await wrapKey(k, d, 'dek:P');
  assert.deepEqual(await unwrapKey(k, w, 'dek:P'), d);
  await assert.rejects(unwrapKey(k, w, 'dek:Q'), (e) => e.code === 'DECRYPT');
  await assert.rejects(unwrapKey(newKey(), w, 'dek:P'), (e) => e.code === 'DECRYPT');
  const m = await sealJson(d, { name: 'Pano Şeması' }, 'meta:P');
  assert.ok(!m.includes('Pano'));
  assert.deepEqual(await openJson(d, m, 'meta:P'), { name: 'Pano Şeması' });
  await assert.rejects(openJson(d, m.replace(/^m1/, 's1'), 'meta:P'), (e) => e.code === 'FORMAT');
});

test('içerik zarfı: sıkıştırma, proje bağlamı, kurcalama tespiti, rastgele IV', async () => {
  const k = newKey();
  const plain = utf8(JSON.stringify({ format: 'voltcad', items: Array.from({ length: 2000 }, (_, i) => ({ type: 'LINE', a: [i, i] })) }));
  const env = await encryptEnvelope(k, plain, 'p:A');
  assert.equal(String.fromCharCode(...env.subarray(0, 4)), 'VCE1');
  assert.equal(env[4] & 1, 1, 'büyük JSON sıkıştırılır');
  assert.ok(env.length < plain.length / 3);
  assert.deepEqual(await decryptEnvelope(k, env, 'p:A'), plain);
  await assert.rejects(decryptEnvelope(k, env, 'p:B'), (e) => e.code === 'DECRYPT');
  const bad = env.slice(); bad[bad.length - 1] ^= 1;
  await assert.rejects(decryptEnvelope(k, bad, 'p:A'), (e) => e.code === 'DECRYPT');
  const flag = env.slice(); flag[4] = 0; // başlık bayrağı AAD'de: değiştirilirse açılmaz
  await assert.rejects(decryptEnvelope(k, flag, 'p:A'), (e) => e.code === 'DECRYPT');
  const small = await encryptEnvelope(k, utf8('kısa'), 'p:A');
  assert.equal(small[4], 0);
  const again = await encryptEnvelope(k, utf8('kısa'), 'p:A');
  assert.notDeepEqual(small.subarray(5, 17), again.subarray(5, 17));
});

test('paylaşım anahtarları ve bağlantı biçimi', async () => {
  const secret = randomBytes(32), salt = randomBytes(16);
  const a = await deriveShareKeys(secret);
  const b = await deriveShareKeys(secret, { password: 'p@rola', salt });
  const c = await deriveShareKeys(secret, { password: 'baska', salt });
  assert.notDeepEqual(a.key, b.key);
  assert.notDeepEqual(b.auth, c.auth);
  assert.match(a.authHash, /^[0-9a-f]{64}$/);
  assert.notDeepEqual(a.key, a.auth);
  await assert.rejects(deriveShareKeys(secret, { salt }), (e) => e.code === 'PASSWORD');
  const sid = newId();
  const link = buildShareLink('https://goruntule.example/', sid, secret, salt);
  assert.ok(link.startsWith(`https://goruntule.example/s/${sid}#v1.`));
  const p = parseShareLink(link);
  assert.equal(p.sid, sid);
  assert.deepEqual(p.secret, secret);
  assert.deepEqual(p.salt, salt);
  assert.equal(p.password, true);
  assert.equal(p.origin, 'https://goruntule.example');
  assert.equal(parseShareLink(buildShareLink('https://x', sid, secret)).password, false);
  assert.equal(parseShareLink('https://x/s/kisa#v1.abc'), null);
  assert.equal(parseShareLink(`https://x/s/${sid}`), null, 'parçasız bağlantı anahtar taşımaz');
});

test('eşitleme kararları ve çakışan kopya adı', () => {
  const L = { projectId: 'p', baseRev: 3 };
  assert.equal(planSave(null, null), 'create');
  assert.equal(planSave(L, 3), 'push');
  assert.equal(planSave(L, 5), 'conflict');
  assert.equal(planSave(L, null), 'gone');
  assert.equal(planSync(L, 3, false), 'up-to-date');
  assert.equal(planSync(L, 3, true), 'push');
  assert.equal(planSync(L, 4, false), 'pull');
  assert.equal(planSync(L, 4, true), 'conflict');
  assert.equal(planSync(null, 4, true), 'unlinked');
  const d = new Date(2026, 11, 22, 9, 5);
  assert.equal(conflictCopyName('Pano A', d), 'Pano A (çakışan kopya 2026-12-22 09.05)');
  assert.equal(conflictCopyName('Pano A (çakışan kopya 2026-12-21 10.00)', d), 'Pano A (çakışan kopya 2026-12-22 09.05)');
  assert.equal(projectNameFromFile('C:\\x\\pano_rev.dxf'), 'pano');
  const ok = { server: 'https://depo.example/x', projectId: newId(), folderId: newId(), baseRev: 2, name: 'a' };
  assert.equal(normalizeLink(ok).server, 'https://depo.example');
  assert.equal(normalizeLink({ ...ok, baseRev: 0 }), null);
  assert.equal(normalizeLink({ ...ok, projectId: '__proto__' }), null);
  assert.equal(normalizeLink({ ...ok, server: 'javascript:alert(1)' })?.server ?? null, null);
});
