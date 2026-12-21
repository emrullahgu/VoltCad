#!/usr/bin/env node
// VoltCAD eklenti paketleyici: klasörden DETERMİNİSTİK .vcplugin (zip) üretir. Ayrıntı: docs/features/store-publisher-tools.md
//   node tools/eklenti-paketle.mjs <klasör> [--anahtar yayinci.key.pem] [--cikti dosya.vcplugin] [--sikistirma 0-9]
//
// Aynı klasör içeriği (dosya baytları) → bayt bayt aynı paket, işletim sisteminden, saat diliminden ve dosya
// tarihlerinden bağımsız (Reproducible Builds ilkesi, https://reproducible-builds.org/docs/):
//   * metin dosyalarında baştaki UTF-8 BOM atılır, CRLF → LF; manifest.json yeniden yazılır (2 boşluk girinti, imzasız);
//   * zip girdileri sabit sırada (kod birimi sırası), yalnız kök dizinde ve "/" ayırıcılı; klasör girdisi yok;
//   * her girdinin tarihi SOURCE_DATE_EPOCH (yoksa 1980-01-01 00:00:00, DOS tarihinin alt sınırı), işletim sistemi
//     alanı 0 (MS-DOS), dış öznitelik 0, yorum ve ek alan yok (PKWARE APPNOTE 6.3.x §4.3.7, §4.4.2, §4.4.6, §4.4.15);
//   * sıkıştırma DEFLATE (fflate, three ile gelen; sürüm sabit olduğu sürece çıktı aynı) ya da 0 = saklama;
//   * imza Ed25519 (RFC 8032) deterministiktir: aynı anahtar + içerik → aynı signature.json.
// Pakete yalnız eklenti yükleyicisinin (src/plugin-host.js parsePluginPackage) okuduğu dosyalar ve lisans/belge
// dosyaları girer: manifest.json, manifest.main (varsayılan main.js), signature.json, LICENSE*, COPYING*, NOTICE*,
// README*, CHANGELOG* (kök dizindeki .md/.txt ya da uzantısız). Sembolik bağ ve klasör dışı yol izlenmez.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { validateManifest, packageHash, sha256Hex, checkSignature, LIMITS, utf8 } from '../src/plugin-host.js';
import { t } from '../src/i18n.js';
import { signManifest } from './eklenti-imzala.mjs';
import { writeFileAtomic, keyFileWarning, jsonText } from './katalog.mjs';

/** DOS tarih alanının alt sınırı: 1980-01-01T00:00:00Z (epoch saniye) */
export const DOS_EPOCH = 315532800;
/** Pakete girebilen ek (belge / lisans) dosya adları — kök dizinde, büyük/küçük harf duyarsız */
export const EXTRA_FILE_RE = /^(?:LICEN[CS]E|COPYING|NOTICE|README|CHANGELOG)(?:[.-][A-Za-z0-9.-]{1,24})?(?:\.(?:md|txt))?$/i;

/** Metin normalizasyonu: baştaki BOM atılır, CRLF → LF */
export const normalizeText = (s) => String(s).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

/**
 * Zip girdi tarihi. fflate DOS alanını YEREL saat bileşenlerinden yazar (getFullYear, getHours …); saat diliminden
 * bağımsız olsun diye istenen UTC bileşenleriyle yerel bir Date kurulur. 1980 öncesi 1980-01-01'e, 2107 sonrası hata.
 * DOS tarihi 2 saniye çözünürlüklüdür (APPNOTE §4.4.6).
 */
export function zipDate(epochSec = DOS_EPOCH) {
  const s = Math.max(DOS_EPOCH, Math.floor(Number(epochSec)));
  if (!Number.isFinite(s)) throw new TypeError(t('SOURCE_DATE_EPOCH geçersiz'));
  const u = new Date(s * 1000);
  if (u.getUTCFullYear() > 2107) throw new RangeError(t('Zip tarihi 2107 sonrasını gösteremez'));
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours(), u.getUTCMinutes(), u.getUTCSeconds() & ~1);
}
/** Ortamdaki SOURCE_DATE_EPOCH (https://reproducible-builds.org/specs/source-date-epoch/) → epoch saniye | DOS_EPOCH */
export function sourceDateEpoch(env = process.env) {
  const v = env.SOURCE_DATE_EPOCH;
  if (v === undefined || v === '') return DOS_EPOCH;
  if (!/^\d+$/.test(v)) throw new TypeError(t('SOURCE_DATE_EPOCH tam sayı (epoch saniye) olmalı'));
  return Number(v);
}

/** Klasördeki düz dosya: klasörün içinde, sembolik bağ / bağlantı değil */
function regularFile(dir, name) {
  const fp = path.join(dir, name);
  const rel = path.relative(dir, fp);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel.includes(path.sep)) throw new Error(t('Dosya paket klasörünün kökünde değil: {name}', { name }));
  const st = fs.lstatSync(fp);
  if (st.isSymbolicLink() || !st.isFile()) throw new Error(t('Düz dosya değil (sembolik bağ izlenmez): {name}', { name }));
  return fp;
}
const readText = (dir, name) => normalizeText(fs.readFileSync(regularFile(dir, name), 'utf8'));
const codeCompare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Klasörü okur ve normalleştirir. Dönüş: { manifest (imzasız, ham alan sırası korunur), code, signature | null, extras: {ad: metin} }
 * manifest.json zorunlu ve validateManifest'ten geçmeli. signature manifest içinde ya da signature.json'da olabilir.
 */
export function readPluginDir(dir) {
  if (!fs.statSync(dir).isDirectory()) throw new Error(t('{dir} bir klasör değil', { dir }));
  let raw;
  try { raw = JSON.parse(readText(dir, 'manifest.json')); } catch (err) { throw new Error(t('manifest.json okunamadı: {message}', { message: err.message })); }
  let signature = raw?.signature ?? null;
  const manifest = { ...raw };
  delete manifest.signature;
  const v = validateManifest(manifest);
  if (!v.ok) throw new Error(t('Manifest geçersiz: {errors}', { errors: v.errors.join('; ') }));
  const main = v.manifest.main || 'main.js';
  const code = readText(dir, main);
  if (utf8(code).length > LIMITS.codeBytes) throw new Error(t('Eklenti kodu çok büyük'));
  const names = fs.readdirSync(dir);
  if (signature == null && names.includes('signature.json')) {
    try { signature = JSON.parse(readText(dir, 'signature.json')); } catch { throw new Error(t('signature.json geçerli JSON değil')); }
  }
  const extras = {};
  for (const n of names.filter((x) => EXTRA_FILE_RE.test(x) && x !== main).sort(codeCompare)) {
    const st = fs.lstatSync(path.join(dir, n));
    if (!st.isFile() || st.isSymbolicLink()) continue;
    extras[n] = readText(dir, n);
  }
  return { manifest, code, signature, extras, main };
}

const nodeVerify = async (m, s, k) => crypto.verify(null, Buffer.from(m), crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(k).toString('base64url') }, format: 'jwk' }), Buffer.from(s));

/**
 * Deterministik paket üretir.
 *   privatePem: verilirse paket bu anahtarla (normalleştirilmiş içerik üzerinden) yeniden imzalanır;
 *     verilmezse mevcut imza normalleştirilmiş içerikle doğrulanır — tutmuyorsa hata (CRLF dönüşümü ya da değişiklik).
 *   epoch: girdi tarihi (epoch saniye; varsayılan SOURCE_DATE_EPOCH ya da 1980-01-01)
 *   level: DEFLATE düzeyi 0–9 (0 = saklama; varsayılan 9)
 *   allowUnsigned: imzasız pakete izin (varsayılan true; mağaza için yayinla-taslak imza ister)
 * Dönüş: { bytes, fileName, manifest, signature, size, sha256, packageHash, entries: [ad] }
 */
export async function buildPackage(dir, { privatePem = null, epoch = sourceDateEpoch(), level = 9, allowUnsigned = true } = {}) {
  if (!Number.isInteger(level) || level < 0 || level > 9) throw new RangeError(t('Sıkıştırma düzeyi 0–9 olmalı'));
  const { manifest, code, signature: oldSig, extras, main } = readPluginDir(dir);
  let signature = null;
  if (privatePem) signature = signManifest(manifest, code, privatePem);
  else if (oldSig) {
    const r = await checkSignature({ ...manifest, signature: oldSig }, code, [], [nodeVerify]);
    if (r.status !== 'valid-untrusted') throw new Error(t('Klasördeki imza normalleştirilmiş içerikle tutmuyor ({status}); --anahtar ile yeniden imzalayın', { status: r.status }));
    signature = { alg: 'ed25519', publicKey: oldSig.publicKey, value: oldSig.value };
  } else if (!allowUnsigned) throw new Error(t('Paket imzasız; --anahtar verin'));
  const files = { 'manifest.json': jsonText(manifest), [main]: code, ...extras };
  if (signature) files['signature.json'] = jsonText(signature);
  const mtime = zipDate(epoch);
  const entries = Object.keys(files).sort(codeCompare);
  const input = {};
  for (const n of entries) input[n] = [utf8(files[n]), { level, mtime, os: 0, attrs: 0 }];
  const bytes = zipSync(input, { level, mtime, os: 0, attrs: 0 });
  if (bytes.length > LIMITS.packageBytes) throw new Error(t('Paket çok büyük (en çok {n} MB)', { n: LIMITS.packageBytes / 1048576 }));
  return {
    bytes, fileName: `${manifest.id}-${manifest.version}.vcplugin`, manifest, signature,
    size: bytes.length, sha256: sha256Hex(bytes), packageHash: packageHash(manifest, code), entries,
  };
}

async function cli(argv) {
  const [dir, ...rest] = argv;
  const o = {};
  const map = { '--anahtar': 'key', '--cikti': 'out', '--sikistirma': 'level' };
  for (let i = 0; i < rest.length; i++) {
    const k = map[rest[i]];
    if (!k || rest[i + 1] === undefined) { console.error(t('Bilinmeyen ya da değersiz seçenek: {opt}', { opt: rest[i] })); return 2; }
    o[k] = rest[++i];
  }
  if (!dir) {
    console.log(t('Kullanım: node tools/eklenti-paketle.mjs <klasör> [--anahtar yayinci.key.pem] [--cikti dosya.vcplugin] [--sikistirma 0-9]'));
    return 2;
  }
  try {
    if (o.key) { const w = keyFileWarning(o.key); if (w) console.warn(t('UYARI: {message}', { message: w })); }
    const r = await buildPackage(dir, { privatePem: o.key ? fs.readFileSync(o.key, 'utf8') : null, level: o.level !== undefined ? Number(o.level) : 9 });
    const out = o.out || r.fileName;
    writeFileAtomic(out, r.bytes);
    process.stdout.write(jsonText({ file: out, id: r.manifest.id, version: r.manifest.version, size: r.size, sha256: r.sha256, packageHash: r.packageHash, signed: !!r.signature, entries: r.entries }));
    return 0;
  } catch (err) { console.error(err.message); return 1; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) cli(process.argv.slice(2)).then((c) => process.exit(c));
