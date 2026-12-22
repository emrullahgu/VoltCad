#!/usr/bin/env node
// Ü7: sürüm dosyaları için SHA256SUMS, ayrık Ed25519 imzası ve imzalı güncelleme bildirimi. Ayrıntı: docs/features/guncelleme.md
//
// Kullanım:
//   node tools/release-sign.mjs keygen --out <dosya>          Ed25519 anahtar çifti üretir. Gizli anahtar YALNIZ <dosya>'ya (PKCS#8 PEM,
//                                                             0600) yazılır, ekrana basılmaz; açık anahtar ve kid ekrana basılır
//                                                             (electron/update-keys.cjs'e eklenir). Var olan dosyanın üzerine yazmaz.
//   node tools/release-sign.mjs sums <klasör>                 <klasör>/SHA256SUMS (exe, zip, dmg, AppImage, deb; GNU biçimi)
//   node tools/release-sign.mjs sign <klasör>                 SHA256SUMS yoksa üretir; SHA256SUMS.sig (64 bayt ham Ed25519 imzası)
//                                                             ve SHA256SUMS.sig.json ({kid, alg, sig: base64}) yazar
//   node tools/release-sign.mjs manifest <klasör> --channel stable|beta --base-url https://… [--version X] [--notes dosya]
//                                        [--origins https://a,https://b] [--expires-days 30] [--out <klasör>/<kanal>.json]
//                                                             imzalı güncelleme zarfı (electron/updater.cjs biçimi). --origins: indirme
//                                                             adresinin YÖNLENDİREBİLECEĞİ başka kökenler; github.com/…/releases/
//                                                             adreslerinde GitHub'ın dosya kökenleri kendiliğinden eklenir
//   node tools/release-sign.mjs verify <klasör> --pubkey <ham base64> [--kid K]
//                                                             SHA256SUMS imzası ve dosya özetleri denetlenir
//
// Gizli anahtar ortam değişkeninden okunur (depoya, komut satırına ya da günlüğe yazılmaz):
//   VOLTCAD_RELEASE_SIGNING_KEY       PKCS#8 PEM metni ya da PKCS#8 DER'in base64'ü (CI gizli değişkeni)
//   VOLTCAD_RELEASE_SIGNING_KEY_FILE  ya da PEM dosyasının yolu
//   VOLTCAD_RELEASE_KEY_ID            isteğe bağlı kid (yoksa açık anahtardan türetilir)
// OpenSSL ile bağımsız doğrulama (açık anahtar PEM'i keygen çıktısında):
//   openssl pkeyutl -verify -pubin -inkey voltcad-release.pub.pem -rawin -in SHA256SUMS -sigfile SHA256SUMS.sig
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const require = createRequire(import.meta.url);
const U = require('../electron/updater.cjs');

export const SUMS = 'SHA256SUMS';
export const ARTIFACT_RE = /\.(exe|zip|dmg|AppImage|deb)$/;

/** Sürüm klasöründeki imzalanacak dosyalar (alt klasörler ve *-unpacked dışarıda; blockmap / yml / bizim çıktılarımız hariç) */
export function listArtifacts(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && ARTIFACT_RE.test(e.name) && !e.name.startsWith('.')).map((e) => e.name).sort();
}
export function sha256File(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(1 << 20);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return h.digest('hex');
}
export function writeSums(dir) {
  const names = listArtifacts(dir);
  if (!names.length) throw new Error(`${dir}: imzalanacak sürüm dosyası yok (${ARTIFACT_RE})`);
  const entries = names.map((name) => ({ name, sha256: sha256File(path.join(dir, name)) }));
  const text = U.formatSums(entries);
  fs.writeFileSync(path.join(dir, SUMS), text);
  return entries;
}

/** Ortam değişkeninden gizli anahtar (KeyObject). Bulunamazsa null. */
export function loadSigningKey(env = process.env) {
  let pem = env.VOLTCAD_RELEASE_SIGNING_KEY || '';
  if (!pem && env.VOLTCAD_RELEASE_SIGNING_KEY_FILE) pem = fs.readFileSync(env.VOLTCAD_RELEASE_SIGNING_KEY_FILE, 'utf8');
  if (!pem) return null;
  const key = /-----BEGIN/.test(pem) ? crypto.createPrivateKey(pem) : crypto.createPrivateKey({ key: Buffer.from(pem.trim(), 'base64'), format: 'der', type: 'pkcs8' });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('imza anahtarı Ed25519 değil');
  return key;
}
export function keyIdFor(key, env = process.env) {
  return env.VOLTCAD_RELEASE_KEY_ID || U.keyIdOf(crypto, U.rawPublicKey(crypto, key));
}

/** SHA256SUMS'u imzala → {sig: Buffer, kid} ve dosyaları yaz */
export function signSums(dir, key, kid) {
  const file = path.join(dir, SUMS);
  if (!fs.existsSync(file)) writeSums(dir);
  const data = fs.readFileSync(file);
  U.parseSums(data.toString('utf8')); // biçim denetimi
  const sig = crypto.sign(null, data, key);
  fs.writeFileSync(path.join(dir, SUMS + '.sig'), sig);
  fs.writeFileSync(path.join(dir, SUMS + '.sig.json'), JSON.stringify({ alg: 'Ed25519', kid, publicKey: U.rawPublicKey(crypto, key), sig: sig.toString('base64') }, null, 2) + '\n');
  return { sig, kid };
}

/** SHA256SUMS + imza + dosyalar → sorun listesi (boş = tamam) */
export function verifyRelease(dir, pubRawB64) {
  const problems = [];
  const file = path.join(dir, SUMS);
  if (!fs.existsSync(file)) return [`${SUMS} yok`];
  const data = fs.readFileSync(file);
  const sigFile = path.join(dir, SUMS + '.sig');
  if (!fs.existsSync(sigFile)) problems.push(`${SUMS}.sig yok`);
  else {
    let ok = false;
    try { ok = crypto.verify(null, data, U.publicKeyFromRaw(crypto, pubRawB64), fs.readFileSync(sigFile)); } catch { ok = false; }
    if (!ok) problems.push(`${SUMS} imzası geçersiz`);
  }
  let entries = [];
  try { entries = U.parseSums(data.toString('utf8')); } catch (err) { problems.push(err.message); }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (!fs.existsSync(p)) problems.push(`eksik: ${e.name}`);
    else if (sha256File(p) !== e.sha256) problems.push(`özet uyuşmuyor: ${e.name}`);
  }
  return problems;
}

/** GitHub Releases dosya adresleri bu kökenlerden birine yönlendirir (docs.github.com "allow list" ana makineleri) */
export const GITHUB_ASSET_ORIGINS = ['https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com'];
const redirectOrigins = (base, extra) => [...new Set([...extra, ...(base.hostname === 'github.com' && /\/releases\//.test(base.pathname + '/') ? GITHUB_ASSET_ORIGINS : [])])];

/** Sürüm klasöründen manifest nesnesi (imzasız) */
export function buildManifest(dir, { channel, baseUrl, version, notes = '', origins = [], expiresDays = 30, now = Date.now() }) {
  if (!U.CHANNELS.includes(channel)) throw new Error(`kanal: ${U.CHANNELS.join(' | ')}`);
  const base = new URL(String(baseUrl || ''));
  if (base.protocol !== 'https:') throw new Error('--base-url https:// olmalı');
  if (!U.parseVersion(version)) throw new Error(`sürüm geçersiz: ${version}`);
  const days = Math.min(U.MAX_VALID_DAYS, Math.max(1, Number(expiresDays) || 30));
  const files = [];
  for (const name of listArtifacts(dir)) {
    const c = U.classifyArtifact(name);
    if (!c) continue;
    const p = path.join(dir, name);
    files.push({ ...c, name, url: new URL(encodeURIComponent(name), base.href.endsWith('/') ? base.href : base.href + '/').href, size: fs.statSync(p).size, sha256: sha256File(p) });
  }
  if (!files.length) throw new Error(`${dir}: manifest için sürüm dosyası yok`);
  const m = { schema: U.MANIFEST_SCHEMA, product: U.PRODUCT, channel, version, released: new Date(now).toISOString(), expires: new Date(now + days * 86400000).toISOString(), notes, files };
  const redir = redirectOrigins(base, origins);
  if (redir.length) m.origins = redir;
  return U.validateManifest(m, { now });
}

function argOf(args, name, def = undefined) { const i = args.indexOf(name); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def; }

function main(argv) {
  const [cmd, ...args] = argv;
  const dir = args[0] && !args[0].startsWith('--') ? path.resolve(args[0]) : path.join(ROOT, 'release');
  switch (cmd) {
    case 'keygen': {
      const out = argOf(args, '--out');
      if (!out) throw new Error('--out <dosya> gerekli (gizli anahtar ekrana basılmaz)');
      if (fs.existsSync(out)) throw new Error(`${out} zaten var; üzerine yazılmaz`);
      const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
      fs.writeFileSync(out, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
      const pubPem = out.replace(/\.key$/, '') + '.pub.pem';
      if (!fs.existsSync(pubPem)) fs.writeFileSync(pubPem, publicKey.export({ format: 'pem', type: 'spki' }));
      const raw = U.rawPublicKey(crypto, publicKey);
      console.log(`gizli anahtar: ${out} (0600; depoya eklemeyin, CI'da VOLTCAD_RELEASE_SIGNING_KEY gizli değişkeni)`);
      console.log(`açık anahtar PEM: ${pubPem}`);
      console.log('electron/update-keys.cjs KEYS satırı:');
      console.log(JSON.stringify({ kid: U.keyIdOf(crypto, raw), publicKey: raw }));
      return;
    }
    case 'sums': {
      const entries = writeSums(dir);
      for (const e of entries) console.log(`${e.sha256}  ${e.name}`);
      console.log(`${path.join(dir, SUMS)} yazıldı (${entries.length} dosya)`);
      return;
    }
    case 'sign': {
      const key = loadSigningKey();
      if (!key) { writeSums(dir); console.log('UYARI: VOLTCAD_RELEASE_SIGNING_KEY yok; yalnız SHA256SUMS üretildi (imzasız)'); return; }
      writeSums(dir);
      const { kid } = signSums(dir, key, keyIdFor(key));
      console.log(`${SUMS}, ${SUMS}.sig ve ${SUMS}.sig.json yazıldı (kid ${kid})`);
      return;
    }
    case 'manifest': {
      const key = loadSigningKey();
      if (!key) throw new Error('VOLTCAD_RELEASE_SIGNING_KEY ya da VOLTCAD_RELEASE_SIGNING_KEY_FILE gerekli');
      const channel = argOf(args, '--channel', 'stable');
      const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
      const notesFile = argOf(args, '--notes');
      const m = buildManifest(dir, { channel, baseUrl: argOf(args, '--base-url'), version: argOf(args, '--version', pkg.version),
        notes: notesFile ? fs.readFileSync(notesFile, 'utf8') : '', expiresDays: argOf(args, '--expires-days', 30),
        origins: String(argOf(args, '--origins', '')).split(',').map((s) => s.trim()).filter(Boolean) });
      const env = U.signEnvelope(crypto, m, key, keyIdFor(key));
      const out = argOf(args, '--out', path.join(dir, `${channel}.json`));
      fs.writeFileSync(out, JSON.stringify(env, null, 2) + '\n');
      console.log(`${out} yazıldı: ${m.version} (${channel}), ${m.files.length} dosya, geçerlilik ${m.expires}`);
      return;
    }
    case 'verify': {
      const pub = argOf(args, '--pubkey');
      if (!pub) throw new Error('--pubkey <ham base64 açık anahtar> gerekli');
      const problems = verifyRelease(dir, pub);
      if (problems.length) { for (const p of problems) console.log('HATA  ' + p); throw new Error(`${problems.length} sorun`); }
      console.log(`tamam  ${path.join(dir, SUMS)} imzası ve bütün dosya özetleri doğru`);
      return;
    }
    default:
      throw new Error('komut: keygen | sums | sign | manifest | verify (ayrıntı dosyanın başında)');
  }
}

const isCli = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isCli) {
  try { main(process.argv.slice(2)); } catch (e) { console.error('release-sign: ' + (e && e.message || e)); process.exit(1); }
}
