#!/usr/bin/env node
// VoltCAD eklenti imzalama aracı (Ed25519, Node crypto). Ayrıntı: docs/features/pluginhost.md
//   node tools/eklenti-imzala.mjs anahtar <ad>            → <ad>.key.pem (GİZLİ, paylaşmayın) + genel anahtar (base64) ve parmak izi
//   node tools/eklenti-imzala.mjs imzala <paket> <ad>.key.pem
//        <paket>: manifest.json + main.js içeren KLASÖR (signature.json yazılır) ya da "/* voltcad-plugin {…} */" başlıklı .js
//        (başlıktaki manifeste "signature" eklenir). İmzalanan ileti: src/plugin-host.js signingPayload().
//   node tools/eklenti-imzala.mjs dogrula <paket>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { signingPayload, parsePluginPackage, buildJsPackage, keyFingerprint, checkSignature, validateManifest } from '../src/plugin-host.js';

/** Yeni anahtar çifti → {privatePem, publicKey (ham 32 bayt, base64), fingerprint} */
export function generateKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
  return { privatePem: privateKey.export({ format: 'pem', type: 'pkcs8' }), publicKey: raw, fingerprint: keyFingerprint(raw) };
}

/** Manifest (imzasız kısım) + kod → signature nesnesi {alg, publicKey, value} */
export function signManifest(manifest, code, privatePem) {
  const key = crypto.createPrivateKey(privatePem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Anahtar Ed25519 değil');
  const pub = Buffer.from(crypto.createPublicKey(key).export({ format: 'jwk' }).x, 'base64url').toString('base64');
  const value = crypto.sign(null, Buffer.from(signingPayload(manifest, code), 'utf8'), key).toString('base64');
  return { alg: 'ed25519', publicKey: pub, value };
}

const nodeVerify = async (m, s, k) => crypto.verify(null, Buffer.from(m), crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(k).toString('base64url') }, format: 'jwk' }), Buffer.from(s));

function readPackage(p) {
  if (fs.statSync(p).isDirectory()) {
    const manifest = JSON.parse(fs.readFileSync(path.join(p, 'manifest.json'), 'utf8').replace(/^\uFEFF/, ''));
    const sp = path.join(p, 'signature.json');
    if (manifest.signature == null && fs.existsSync(sp)) manifest.signature = JSON.parse(fs.readFileSync(sp, 'utf8').replace(/^\uFEFF/, ''));
    return { kind: 'dir', manifest, code: fs.readFileSync(path.join(p, manifest.main || 'main.js'), 'utf8') };
  }
  const r = parsePluginPackage(path.basename(p), fs.readFileSync(p));
  return { kind: r.format, ...r };
}

async function cli(argv) {
  const [cmd, a, b] = argv;
  if (cmd === 'anahtar' && a) {
    const k = generateKeyPair();
    fs.writeFileSync(`${a}.key.pem`, k.privatePem, { mode: 0o600 });
    console.log(`Gizli anahtar: ${a}.key.pem (paylaşmayın)\nGenel anahtar (TRUSTEDKEYS'e eklenecek): ${k.publicKey}\nParmak izi: ${k.fingerprint}`);
    return 0;
  }
  if (cmd === 'imzala' && a && b) {
    const pkg = readPackage(a);
    const v = validateManifest({ ...pkg.manifest, signature: undefined });
    if (!v.ok) { console.error('Manifest geçersiz:\n' + v.errors.join('\n')); return 1; }
    const m = { ...pkg.manifest }; delete m.signature;
    const sig = signManifest(m, pkg.code, fs.readFileSync(b, 'utf8'));
    if (pkg.kind === 'dir') fs.writeFileSync(path.join(a, 'signature.json'), JSON.stringify(sig, null, 2) + '\n');
    else if (pkg.kind === 'js') fs.writeFileSync(a, buildJsPackage({ ...m, signature: sig }, pkg.code));
    else { console.error('Zip paketini açıp klasörü imzalayın, sonra yeniden sıkıştırın'); return 1; }
    console.log(`İmzalandı — parmak izi ${keyFingerprint(sig.publicKey)}`);
    return 0;
  }
  if (cmd === 'dogrula' && a) {
    const pkg = readPackage(a);
    const r = await checkSignature(pkg.manifest, pkg.code, [], [nodeVerify]);
    console.log(`${r.status}${r.fingerprint ? ' · ' + r.fingerprint : ''}${r.error ? ' · ' + r.error : ''}`);
    return r.status === 'valid-untrusted' ? 0 : 1;
  }
  console.log('Kullanım: node tools/eklenti-imzala.mjs anahtar <ad> | imzala <paket> <ad>.key.pem | dogrula <paket>');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) cli(process.argv.slice(2)).then((c) => process.exit(c));
