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

/** Klasör paketindeki bir dosya: yalnız klasörün içinde, sembolik bağ / bağlantı olmayan düz dosya kabul edilir */
function regularFileIn(dir, name, what) {
  const fp = path.join(dir, name);
  const rel = path.relative(dir, fp);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`${what} paket klasörünün dışında: ${name}`);
  const st = fs.lstatSync(fp);
  if (st.isSymbolicLink() || !st.isFile()) throw new Error(`${what} düz dosya değil (sembolik bağ izlenmez): ${name}`);
  return fp;
}

/** Paket okuma. Klasörde manifest ÖNCE doğrulanır, kod ancak sonra ve yalnız düz dosyadan okunur. */
export function readPackage(p) {
  if (fs.statSync(p).isDirectory()) {
    const manifest = JSON.parse(fs.readFileSync(regularFileIn(p, 'manifest.json', 'manifest.json'), 'utf8').replace(/^\uFEFF/, ''));
    const v = validateManifest({ ...manifest, signature: undefined });
    if (!v.ok) throw new Error('Manifest geçersiz:\n' + v.errors.join('\n'));
    const sp = path.join(p, 'signature.json');
    if (manifest.signature == null && fs.existsSync(sp)) manifest.signature = JSON.parse(fs.readFileSync(regularFileIn(p, 'signature.json', 'signature.json'), 'utf8').replace(/^\uFEFF/, ''));
    return { kind: 'dir', manifest, code: fs.readFileSync(regularFileIn(p, v.manifest?.main || manifest.main || 'main.js', 'Kod dosyası'), 'utf8') };
  }
  const r = parsePluginPackage(path.basename(p), fs.readFileSync(p));
  return { kind: r.format, ...r };
}

/** signature.json'u bağ izlemeden yazar: pakette özel (wx) geçici dosya + rename (hedefteki bağın kendisi değişir, gösterdiği dosya değil) */
function writeSignatureFile(dir, text) {
  const dest = path.join(dir, 'signature.json');
  let st = null;
  try { st = fs.lstatSync(dest); } catch { /* henüz yok */ }
  if (st && st.isDirectory()) throw new Error('signature.json bir klasör');
  const tmp = path.join(dir, `.signature.json.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  fs.writeFileSync(tmp, text, { flag: 'wx' });
  try { fs.renameSync(tmp, dest); } catch (err) { try { fs.unlinkSync(tmp); } catch { /* yok */ } throw err; }
}

/** Paketi imzalar (klasör: signature.json, .js: başlıktaki manifest). Dönüş: signature nesnesi */
export function signPackage(p, privatePem) {
  const pkg = readPackage(p);
  const v = validateManifest({ ...pkg.manifest, signature: undefined });
  if (!v.ok) throw new Error('Manifest geçersiz:\n' + v.errors.join('\n'));
  if (pkg.kind !== 'dir' && pkg.kind !== 'js') throw new Error('Zip paketini açıp klasörü imzalayın, sonra yeniden sıkıştırın');
  const m = { ...pkg.manifest }; delete m.signature;
  const sig = signManifest(m, pkg.code, privatePem);
  if (pkg.kind === 'dir') writeSignatureFile(p, JSON.stringify(sig, null, 2) + '\n');
  else fs.writeFileSync(p, buildJsPackage({ ...m, signature: sig }, pkg.code));
  return sig;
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
    let sig;
    try { sig = signPackage(a, fs.readFileSync(b, 'utf8')); } catch (err) { console.error(err.message); return 1; }
    console.log(`İmzalandı — parmak izi ${keyFingerprint(sig.publicKey)}`);
    return 0;
  }
  if (cmd === 'dogrula' && a) {
    let pkg;
    try { pkg = readPackage(a); } catch (err) { console.error(err.message); return 1; }
    const r = await checkSignature(pkg.manifest, pkg.code, [], [nodeVerify]);
    console.log(`${r.status}${r.fingerprint ? ' · ' + r.fingerprint : ''}${r.error ? ' · ' + r.error : ''}`);
    return r.status === 'valid-untrusted' ? 0 : 1;
  }
  console.log('Kullanım: node tools/eklenti-imzala.mjs anahtar <ad> | imzala <paket> <ad>.key.pem | dogrula <paket>');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) cli(process.argv.slice(2)).then((c) => process.exit(c));
