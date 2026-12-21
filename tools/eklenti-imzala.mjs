#!/usr/bin/env node
// VoltCAD eklenti imzalama aracı (Ed25519, Node crypto). Ayrıntı: docs/features/pluginhost.md
//   node tools/eklenti-imzala.mjs anahtar <ad>            → <ad>.key.pem (GİZLİ, paylaşmayın) + genel anahtar (base64) ve parmak izi
//   node tools/eklenti-imzala.mjs imzala <paket> <ad>.key.pem
//        <paket>: manifest.json + main.js içeren KLASÖR (signature.json yazılır) ya da "/* voltcad-plugin {…} */" başlıklı .js
//        (başlıktaki manifeste "signature" eklenir). İmzalanan ileti: src/plugin-host.js signingPayload().
//   node tools/eklenti-imzala.mjs dogrula <paket>
//   node tools/eklenti-imzala.mjs yayinla-taslak <paket.vcplugin> --url https://… [--min-app 0.9.0] [--max-app 2.0.0]
//        [--yayin-tarihi 2026-12-21T10:00:00Z] [--degisiklik "…"] [--cikti taslak.json]
//        → katalog sürüm girdisi taslağı (boyut, SHA-256, packageHash, izinler, imzalayan anahtar); tools/katalog.mjs
//          taslak-ekle ile kataloga eklenir. Paket tools/eklenti-paketle.mjs ile üretilmiş ve imzalı olmalı.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { signingPayload, parsePluginPackage, buildJsPackage, keyFingerprint, checkSignature, validateManifest, packageHash, sha256Hex } from '../src/plugin-host.js';
import { CATALOG_SCHEMA, CATALOG_LIMITS, catalogKeyId, validateCatalog, checkManifestAgainstEntry, parseSpdxExpression } from '../src/store/catalog.js';
import * as semver from '../src/store/semver.js';
import { t } from '../src/i18n.js';
import { assertKeyPathSafe, DRAFT_SCHEMA, isoSeconds, jsonText, writeFileAtomic } from './katalog.mjs';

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

// ---------------------------------------------------------------- yayın taslağı (store-publisher-tools)

/** Uygulamanın kendi sürümü (package.json) — minAppVersion verilmezse varsayılan */
export function appVersion() {
  try { return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version; } catch { return null; }
}

/**
 * Paket baytlarından katalog sürüm girdisi taslağı üretir. Ağ erişimi YOK; paket imzalı olmalı (mağaza kuralı).
 *   opts: { name (dosya adı), url (paketin yayımlanacağı HTTPS adresi), minAppVersion?, maxAppVersion?, published?,
 *           changelog?, now? }
 * Dönüş: { draft: { schema: "voltcad.store-draft/1", plugin, signer, version }, warnings: [metin] }
 * version girdisi src/store/catalog.js kurallarıyla (validateCatalog + checkManifestAgainstEntry) denetlenir; uymuyorsa Error.
 */
export async function publishDraft(bytes, { name = 'paket.vcplugin', url, minAppVersion, maxAppVersion, published, changelog, now = Date.now() } = {}) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length > CATALOG_LIMITS.packageBytes) throw new Error(t('Paket çok büyük (en çok {n} bayt)', { n: CATALOG_LIMITS.packageBytes }));
  const pkg = parsePluginPackage(name, b);
  const vm = validateManifest(pkg.manifest);
  if (!vm.ok) throw new Error(t('Manifest geçersiz: {errors}', { errors: vm.errors.join('; ') }));
  const m = vm.manifest;
  const sig = await checkSignature(pkg.manifest, pkg.code, [], [nodeVerify]);
  if (sig.status !== 'valid-untrusted') throw new Error(sig.status === 'none' ? t('Paket imzasız; mağaza paketi yayımcı anahtarıyla imzalı olmalı (eklenti-paketle --anahtar)') : t('Paket imzası geçersiz: {error}', { error: sig.error || sig.status }));
  const warnings = [];
  const minApp = minAppVersion ?? appVersion();
  if (!semver.valid(minApp)) throw new Error(t('minAppVersion SemVer olmalı: {value}', { value: String(minApp) }));
  const version = {
    version: m.version, apiVersion: m.apiVersion, minAppVersion: minApp,
    ...(maxAppVersion ? { maxAppVersion } : {}),
    published: published ?? isoSeconds(now), url, size: b.length, sha256: sha256Hex(b), packageHash: packageHash(pkg.manifest, pkg.code),
    permissions: [...m.permissions],
    ...(m.network.length ? { network: [...m.network] } : {}),
    ...(changelog ? { changelog } : {}),
  };
  const signer = { keyid: catalogKeyId(m.signature.publicKey), publicKey: m.signature.publicKey };
  // girdiyi katalog kurallarıyla denetle: yalnız bu sürüm ve yayımcı anahtarı içeren yapay bir katalog
  const publisher = { id: m.id, name: 'taslak', prefixes: [m.id], keys: [signer] };
  const plugin = { id: m.id, publisher: m.id, name: m.name, license: 'GPL-3.0-or-later', source: 'https://taslak.invalid/', versions: [version] };
  const probe = validateCatalog({ schema: CATALOG_SCHEMA, catalogVersion: 1, generatedAt: '2000-01-01T00:00:00Z', expires: '2999-01-01T00:00:00Z', publishers: [publisher], plugins: [plugin] });
  if (!probe.ok) throw new Error(t('Sürüm girdisi katalog kurallarına uymuyor: {errors}', { errors: probe.errors.map((e) => `${e.path.replace('$.plugins[0].versions[0]', 'version')} ${e.message}`).join('; ') }));
  const me = checkManifestAgainstEntry(pkg.manifest, { plugin, version, publisher }, { code: pkg.code });
  if (!me.ok) throw new Error(me.errors.map((e) => e.message).join('; '));
  const pl = { id: m.id, name: m.name };
  if (m.description) pl.summary = m.description.length <= 140 ? m.description : m.description.slice(0, 139) + '…';
  if (m.homepage) pl.homepage = m.homepage;
  if (m.license) {
    const lic = parseSpdxExpression(m.license);
    if (lic.ok && lic.compatible) pl.license = m.license;
    else warnings.push(t('Manifestteki lisans ({license}) katalogda kabul edilmez (GPL-3.0 uyumlu SPDX ifadesi gerekir)', { license: m.license }));
  } else warnings.push(t('Manifestte "license" yok; kataloga eklerken --lisans verin'));
  if (url && !url.endsWith('/' + name.split(/[\\/]/).pop())) warnings.push(t('Adres paket dosya adıyla bitmiyor; doğru dosyayı gösterdiğinden emin olun'));
  return { draft: { schema: DRAFT_SCHEMA, plugin: pl, signer, version }, warnings };
}

function draftOpts(rest) {
  const o = {};
  const map = { '--url': 'url', '--min-app': 'minAppVersion', '--max-app': 'maxAppVersion', '--yayin-tarihi': 'published', '--degisiklik': 'changelog', '--cikti': 'out' };
  for (let i = 0; i < rest.length; i++) {
    const k = map[rest[i]];
    if (!k || rest[i + 1] === undefined) throw new Error(t('Bilinmeyen ya da değersiz seçenek: {opt}', { opt: rest[i] }));
    o[k] = rest[++i];
  }
  return o;
}

async function cli(argv) {
  const [cmd, a, b] = argv;
  if (cmd === 'yayinla-taslak' && a) {
    try {
      const o = draftOpts(argv.slice(2));
      if (!o.url) throw new Error(t('--url gerekli (paketin yayımlanacağı HTTPS adresi)'));
      const { draft, warnings } = await publishDraft(fs.readFileSync(a), { ...o, name: path.basename(a) });
      for (const w of warnings) console.warn(t('UYARI: {message}', { message: w }));
      if (o.out) { writeFileAtomic(o.out, jsonText(draft)); console.log(t('Taslak yazıldı: {file}', { file: o.out })); } else process.stdout.write(jsonText(draft));
      return 0;
    } catch (err) { console.error(err.message); return 1; }
  }
  if (cmd === 'anahtar' && a) {
    try { assertKeyPathSafe(`${a}.key.pem`); } catch (err) { console.error(err.message); return 1; }
    const k = generateKeyPair();
    try { fs.writeFileSync(`${a}.key.pem`, k.privatePem, { mode: 0o600, flag: 'wx' }); } catch (err) { console.error(err.message); return 1; }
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
  console.log('Kullanım: node tools/eklenti-imzala.mjs anahtar <ad> | imzala <paket> <ad>.key.pem | dogrula <paket> | yayinla-taslak <paket> --url <https://…>');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) cli(process.argv.slice(2)).then((c) => process.exit(c));
