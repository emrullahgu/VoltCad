// Eklenti imzası (Ed25519): WebCrypto ve Node crypto doğrulayıcıları, kurcalama, güvenilir anahtar listesi, imzalama aracı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import * as P from '../src/plugin-host.js';
import { generateKeyPair, signManifest } from '../tools/eklenti-imzala.mjs';
import { tmpDir } from './_env.js';

const require = createRequire(import.meta.url);
const plugfs = require('../electron/plugins.cjs');
const manifest = { id: 'tr.ornek.imzali', name: 'İmzalı', version: '2.1.0', apiVersion: 1, permissions: ['read-drawing'] };
const code = 'await voltcad.query({});\n';
// masaüstü yolu: oluşturucu → IPC → Node crypto (electron/plugins.cjs)
const nodeVerifier = async (m, s, k) => plugfs.verifyEd25519(crypto, { message: P.bytesToBase64(m), signature: P.bytesToBase64(s), publicKey: P.bytesToBase64(k) });

function signed(kp = generateKeyPair(), m = manifest, c = code) { return { kp, m: { ...m, signature: signManifest(m, c, kp.privatePem) }, c }; }

test('imza: geçerli imza WebCrypto ile doğrulanır; anahtar listede değilse "valid-untrusted"', async () => {
  const { kp, m } = signed();
  assert.equal(P.validateManifest(m).ok, true);
  const r = await P.checkSignature(m, code, []);
  assert.equal(r.status, 'valid-untrusted');
  assert.equal(r.fingerprint, kp.fingerprint);
  assert.match(r.fingerprint, /^[0-9a-f]{4}(:[0-9a-f]{4}){3}$/);
  const keys = P.addTrustedKey([], { name: 'Ornek Yayinci', publicKey: kp.publicKey });
  const t = await P.checkSignature(m, code, keys);
  assert.equal(t.status, 'valid-trusted');
  assert.equal(t.keyName, 'Ornek Yayinci');
  assert.equal(P.decideLoad({ secureload: 2, sig: t.status, hash: 'x' }).action, 'ask'); // güvenilir imza = güvenilir köken
});

test('imza: kod / manifest / imza kurcalanırsa "invalid" ve her SECURELOAD düzeyinde engellenir', async () => {
  const { kp, m } = signed();
  assert.equal((await P.checkSignature(m, code + ' ', [])).status, 'invalid');
  assert.equal((await P.checkSignature({ ...m, permissions: ['read-drawing', 'modify-drawing'] }, code, [])).status, 'invalid');
  const other = generateKeyPair();
  assert.equal((await P.checkSignature({ ...m, signature: { ...m.signature, publicKey: other.publicKey } }, code, [{ publicKey: other.publicKey }])).status, 'invalid');
  const v = P.base64ToBytes(m.signature.value); v[0] ^= 1;
  assert.equal((await P.checkSignature({ ...m, signature: { ...m.signature, value: P.bytesToBase64(v) } }, code, [])).status, 'invalid');
  assert.equal((await P.checkSignature({ ...m, signature: { alg: 'ed25519', publicKey: 'kısa', value: 'x' } }, code, [])).status, 'invalid');
  assert.equal((await P.checkSignature({ ...m, signature: { alg: 'ed25519', publicKey: kp.publicKey, value: 'AAAA' } }, code, [])).status, 'invalid');
  assert.equal(P.decideLoad({ secureload: 0, sig: 'invalid', hash: 'x' }).action, 'block');
  assert.equal((await P.checkSignature(manifest, code, [])).status, 'none');
});

test('imza: Ed25519 desteklenmezse sonraki doğrulayıcı (masaüstü Node crypto) denenir; hiçbiri yoksa "unverifiable"', async () => {
  const { m } = signed();
  const unsupported = async () => { throw Object.assign(new Error('yok'), { unsupported: true }); };
  assert.equal((await P.checkSignature(m, code, [], [unsupported, nodeVerifier])).status, 'valid-untrusted');
  assert.equal((await P.checkSignature(m, code + 'x', [], [unsupported, nodeVerifier])).status, 'invalid');
  const u = await P.checkSignature(m, code, [], [unsupported]);
  assert.equal(u.status, 'unverifiable');
  assert.equal(P.decideLoad({ secureload: 2, sig: u.status, hash: 'x' }).action, 'block');
});

test('Node crypto doğrulayıcısı (electron/plugins.cjs) bozuk girdide false döner, hata fırlatmaz', () => {
  const kp = generateKeyPair();
  const msg = Buffer.from('ileti');
  const sig = crypto.sign(null, msg, crypto.createPrivateKey(kp.privatePem));
  assert.equal(plugfs.verifyEd25519(crypto, { message: msg.toString('base64'), signature: sig.toString('base64'), publicKey: kp.publicKey }), true);
  assert.equal(plugfs.verifyEd25519(crypto, { message: Buffer.from('baska').toString('base64'), signature: sig.toString('base64'), publicKey: kp.publicKey }), false);
  assert.equal(plugfs.verifyEd25519(crypto, { message: 'x', signature: 'y', publicKey: 'z' }), false);
  assert.equal(plugfs.verifyEd25519(crypto, undefined), false);
});

test('güvenilir anahtar listesi: biçim, parmak izi, tekrar ve çıkarma', () => {
  const a = generateKeyPair(), b = generateKeyPair();
  let l = P.addTrustedKey([], { name: 'A', publicKey: a.publicKey });
  l = P.addTrustedKey(l, { name: 'A tekrar', publicKey: a.publicKey });
  assert.equal(l.length, 1);
  l = P.addTrustedKey(l, { name: '', publicKey: b.publicKey });
  assert.equal(l.length, 2);
  assert.equal(l[1].name, b.fingerprint); // ad yoksa parmak izi
  assert.throws(() => P.addTrustedKey(l, { name: 'x', publicKey: 'AAAA' }), /32 bayt/);
  assert.throws(() => P.addTrustedKey(l, { name: 'x', publicKey: '!!' }), /base64/);
  assert.deepEqual(P.removeTrustedKey(l, a.fingerprint).map((k) => k.name), [b.fingerprint]);
});

test('imzalama aracı: klasör ve tek .js paketini imzalar, dogrula komutu doğrular', () => {
  const tmp = tmpDir('vc-sig-');
  try {
    execFileSync(process.execPath, ['tools/eklenti-imzala.mjs', 'anahtar', path.join(tmp, 'yayinci')], { stdio: 'pipe' });
    const pem = path.join(tmp, 'yayinci.key.pem');
    assert.ok(fs.existsSync(pem));
    // klasör
    const dir = path.join(tmp, 'paket');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
    fs.writeFileSync(path.join(dir, 'main.js'), code);
    execFileSync(process.execPath, ['tools/eklenti-imzala.mjs', 'imzala', dir, pem], { stdio: 'pipe' });
    assert.match(execFileSync(process.execPath, ['tools/eklenti-imzala.mjs', 'dogrula', dir]).toString(), /valid-untrusted/);
    // tek .js
    const js = path.join(tmp, 'tek.js');
    fs.writeFileSync(js, P.buildJsPackage(manifest, code));
    execFileSync(process.execPath, ['tools/eklenti-imzala.mjs', 'imzala', js, pem], { stdio: 'pipe' });
    const pkg = P.parsePluginPackage('tek.js', fs.readFileSync(js));
    assert.equal(pkg.manifest.signature.alg, 'ed25519');
    assert.match(execFileSync(process.execPath, ['tools/eklenti-imzala.mjs', 'dogrula', js]).toString(), /valid-untrusted/);
    // imzadan sonra kod değişirse doğrulama başarısız (çıkış kodu 1)
    fs.writeFileSync(js, fs.readFileSync(js, 'utf8') + '\n// ek');
    assert.throws(() => execFileSync(process.execPath, ['tools/eklenti-imzala.mjs', 'dogrula', js], { stdio: 'pipe' }));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
