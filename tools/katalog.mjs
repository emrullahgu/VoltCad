#!/usr/bin/env node
// VoltCAD eklenti mağazası katalog ve kök aracı (yayımcı / katalog sahibi için; Node crypto, Ed25519 — RFC 8032).
// Biçimler: src/store/catalog.js ("voltcad.store-catalog/1"), src/store/trust.js (kök "voltcad.store-root/1",
// timestamp "voltcad.store-timestamp/1"). Ayrıntı ve örnek akış: docs/features/store-publisher-tools.md
//
//   node tools/katalog.mjs anahtar <ad>                         → <ad>.key.pem (GİZLİ) + genel anahtar + keyid
//   node tools/katalog.mjs kok-olustur --cikti root.json --kok <pub,…> --kok-esik 2 --katalog <pub,…> --timestamp <pub,…> [--sure 365]
//   node tools/katalog.mjs kok-dondur <eski-root.json> --cikti root-2.json [--kok …] [--katalog …] [--timestamp …] [--sure 365]
//   node tools/katalog.mjs kok-imzala <root.json> <a.key.pem>… [--onceki eski-root.json]
//   node tools/katalog.mjs kok-dogrula <root.json> [--onceki eski-root.json]
//   node tools/katalog.mjs katalog-olustur --cikti catalog.json [--sure 30]
//   node tools/katalog.mjs yayimci-ekle <catalog.json> --id tr.ornek --ad "Ad" --onek tr.ornek --anahtar <pub> [--anasayfa https://…]
//   node tools/katalog.mjs taslak-ekle <catalog.json> <taslak.json> --yayimci tr.ornek --lisans GPL-3.0-or-later --kaynak https://… [--etiket a,b]
//   node tools/katalog.mjs geri-cek <catalog.json> <kimlik@sürüm> --neden "…"
//   node tools/katalog.mjs iptal <catalog.json> (--surum kimlik@sürüm | --anahtar-kimligi <keyid>)
//   node tools/katalog.mjs katalog-yenile <catalog.json> [--sure 30]     (catalogVersion + 1, tarih, imzalar silinir)
//   node tools/katalog.mjs katalog-imzala <catalog.json> <a.key.pem>…
//   node tools/katalog.mjs timestamp <catalog.json> <a.key.pem>… --cikti timestamp.json [--onceki timestamp.json] [--sure 7]
//   node tools/katalog.mjs dogrula --kok root.json [--zincir root-2.json,root-3.json] --timestamp timestamp.json --katalog catalog.json
//
// Kurallar: gizli anahtar git deposunda yalnız .gitignore kapsamındaysa yazılır (`*.key.pem`); katalogu değiştiren her
// komut eski imzaları siler (imza artık tutmaz); kayan noktalı sayı yazılmaz (katalog kuralı). Bu araç ağ erişimi yapmaz.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { t } from '../src/i18n.js';
import {
  CATALOG_SCHEMA, parseCatalogJson, validateCatalog, catalogKeyId, catalogSigningMessage, catalogDigest, versionKey, validCatalogId,
} from '../src/store/catalog.js';
import * as semver from '../src/store/semver.js';
import {
  ROOT_SCHEMA, TIMESTAMP_SCHEMA, ROLES, validateRoot, validateTimestamp, rootSigningMessage, timestampSigningMessage, rootDigest,
  checkThreshold, nodeVerifier, verifyInitialRoot, updateRoot, verifyRepository,
} from '../src/store/trust.js';
import { checkRootPolicy, lifetimeWarning } from '../src/store/root-keys.js';

export const NODE_VERIFIERS = Object.freeze([nodeVerifier(crypto)]);
const DAY_MS = 86400000;
const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);

// ---------------------------------------------------------------- tarih, JSON

/** epoch ms → RFC 3339 "YYYY-MM-DDTHH:MM:SSZ" (milisaniyesiz; katalog ve kök tarihleri bu biçimde yazılır) */
export function isoSeconds(ms) {
  if (!Number.isFinite(ms)) throw new TypeError(t('Geçersiz tarih'));
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/\.000Z$/, 'Z');
}
/** Şimdiden itibaren gün sayısı → RFC 3339 tarih (gün pozitif tam sayı olmalı) */
export function expiresIn(days, now = Date.now()) {
  if (!Number.isSafeInteger(days) || days < 1) throw new TypeError(t('Süre 1 ya da daha büyük tam gün sayısı olmalı'));
  return isoSeconds(now + days * DAY_MS);
}

/** Katı JSON dosyası okuma (I-JSON: yinelenen anahtar, kayan nokta reddedilir) */
export function readJsonFile(p) {
  const r = parseCatalogJson(fs.readFileSync(p));
  if (!r.ok) throw new Error(t('{file}: JSON okunamadı — {message}', { file: p, message: r.errors.map((e) => `${e.path} ${e.message}`).join('; ') }));
  return r.value;
}
/** Sabit biçimli JSON metni (2 boşluk girinti, LF, sonda satır sonu) */
export const jsonText = (obj) => JSON.stringify(obj, null, 2) + '\n';
/** Atomik yazım: aynı klasörde özel (wx) geçici dosya + rename; hedef sembolik bağsa bağın kendisi değişir */
export function writeFileAtomic(p, data, { mode = 0o644 } = {}) {
  const dir = path.dirname(path.resolve(p));
  let st = null;
  try { st = fs.lstatSync(p); } catch { /* yok */ }
  if (st && st.isDirectory()) throw new Error(t('{file} bir klasör', { file: p }));
  const tmp = path.join(dir, `.${path.basename(p)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  fs.writeFileSync(tmp, data, { flag: 'wx', mode });
  try { fs.renameSync(tmp, p); } catch (err) { try { fs.unlinkSync(tmp); } catch { /* yok */ } throw err; }
}
export const writeJsonFile = (p, obj) => writeFileAtomic(p, jsonText(obj));

// ---------------------------------------------------------------- anahtarlar

/** Yeni Ed25519 anahtar çifti → { privatePem, publicKey (ham 32 bayt, base64), keyid (SHA-256, onaltılık) } */
export function generateKey() {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  return keyInfo(privateKey);
}
function keyInfo(privateKey) {
  const publicKey = Buffer.from(crypto.createPublicKey(privateKey).export({ format: 'jwk' }).x, 'base64url').toString('base64');
  return { privatePem: privateKey.export({ format: 'pem', type: 'pkcs8' }), publicKey, keyid: catalogKeyId(publicKey), key: privateKey };
}
/** PEM (PKCS#8) → { key, publicKey, keyid }. Ed25519 dışı anahtar reddedilir. */
export function loadPrivateKey(pem) {
  let key;
  try { key = crypto.createPrivateKey(pem); } catch (err) { throw new Error(t('Gizli anahtar okunamadı: {message}', { message: err.message })); }
  if (key.asymmetricKeyType !== 'ed25519') throw new Error(t('Anahtar Ed25519 değil'));
  return keyInfo(key);
}
/** Genel anahtar girdisi (base64 ya da "@dosya") → kanonik base64; keyid hesaplanarak biçim doğrulanır */
export function normPublicKey(s) {
  let v = String(s ?? '').trim();
  if (v.startsWith('@')) v = fs.readFileSync(v.slice(1), 'utf8').trim();
  catalogKeyId(v); // 32 bayt değilse hata fırlatır
  if (!/^[A-Za-z0-9+/]{43}=$/.test(v)) throw new Error(t('Genel anahtar kanonik base64 (dolgulu) ve 32 bayt (Ed25519) olmalı'));
  return v;
}
/** Bir iletiyi Ed25519 ile imzalar → base64 imza (RFC 8032: aynı anahtar + ileti → aynı imza) */
export function signMessage(message, key) {
  return crypto.sign(null, Buffer.from(message, 'utf8'), key).toString('base64');
}

// ---------------------------------------------------------------- .gitignore denetimi

function findRepoRoot(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return null;
  }
}
/** Basit .gitignore eşlemesi (git yoksa yedek): yalnız "/" içermeyen * ve ? desenleri, dosya adına uygulanır; "!" ile geri alma dikkate alınır */
export function gitignoreMatches(text, fileName) {
  let ignored = false;
  for (let line of String(text).split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith('#')) continue;
    const neg = line.startsWith('!');
    const pat = (neg ? line.slice(1) : line).replace(/^\*\*\//, '');
    if (pat.includes('/')) continue;
    const re = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$');
    if (re.test(fileName)) ignored = !neg;
  }
  return ignored;
}
/**
 * Gizli anahtar dosyasının git durumu. Dönüş: { inRepo, ignored, tracked, repoRoot, method: 'git' | 'gitignore' | 'none' }
 * git varsa `git check-ignore` ve `git ls-files --error-unmatch` kullanılır; yoksa depo kökündeki .gitignore basitçe okunur.
 */
export function keyFileGitStatus(file) {
  const abs = path.resolve(file), dir = path.dirname(abs);
  if (!fs.existsSync(dir)) return { inRepo: false, ignored: false, tracked: false, repoRoot: null, method: 'none' };
  const top = spawnSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true });
  if (!top.error) {
    if (top.status !== 0) return { inRepo: false, ignored: false, tracked: false, repoRoot: null, method: 'git' };
    const ci = spawnSync('git', ['-C', dir, 'check-ignore', '-q', abs], { windowsHide: true });
    const tr = spawnSync('git', ['-C', dir, 'ls-files', '--error-unmatch', abs], { windowsHide: true });
    return { inRepo: true, ignored: ci.status === 0, tracked: tr.status === 0, repoRoot: top.stdout.trim(), method: 'git' };
  }
  const root = findRepoRoot(dir);
  if (!root) return { inRepo: false, ignored: false, tracked: false, repoRoot: null, method: 'none' };
  const gi = path.join(root, '.gitignore');
  const ignored = fs.existsSync(gi) && gitignoreMatches(fs.readFileSync(gi, 'utf8'), path.basename(abs));
  return { inRepo: true, ignored, tracked: false, repoRoot: root, method: 'gitignore' };
}
/** Gizli anahtar yolu güvenli mi: depoda değil ya da .gitignore kapsamında ve izlenmiyor. Değilse açıklamalı Error. */
export function assertKeyPathSafe(file) {
  const s = keyFileGitStatus(file);
  if (!s.inRepo) return s;
  if (s.tracked) throw new Error(t('{file} git deposunda İZLENİYOR — gizli anahtar depoya girmiş. Anahtarı iptal edip yenisini üretin.', { file }));
  if (!s.ignored) throw new Error(t('{file} git deposunun ({root}) içinde ve .gitignore kapsamında değil. .gitignore dosyasına "*.key.pem" satırını ekleyin ya da anahtarı depo dışına yazın.', { file, root: s.repoRoot }));
  return s;
}
/** Anahtar dosyası yazar (yalnız yeni dosya, 0600) — önce .gitignore denetimi */
export function writeKeyFile(file, privatePem) {
  if (!file.endsWith('.key.pem')) throw new Error(t('Gizli anahtar dosyasının adı ".key.pem" ile bitmeli'));
  assertKeyPathSafe(file);
  fs.writeFileSync(file, privatePem, { flag: 'wx', mode: 0o600 });
}
/** İmzalarken anahtar dosyası için uyarı (hata değil): depoda ve yok sayılmıyorsa */
export function keyFileWarning(file) {
  try { assertKeyPathSafe(file); return null; } catch (err) { return err.message; }
}

// ---------------------------------------------------------------- imza ekleme

/**
 * Nesneye imza ekler (aynı keyid'in eski imzası değiştirilir, diğerleri korunur, imzalar keyid'e göre sıralanır).
 *   messageFn: imza iletisi üreticisi (rootSigningMessage / timestampSigningMessage / catalogSigningMessage)
 *   pems: PEM dizgileri ya da loadPrivateKey sonuçları
 * Dönüş: yeni nesne (girdi değişmez)
 */
export function addSignatures(obj, messageFn, pems) {
  if (!isObj(obj)) throw new TypeError(t('İmzalanacak üst veri bir JSON nesnesi olmalı'));
  const msg = messageFn(obj);
  const sigs = new Map((Array.isArray(obj.signatures) ? obj.signatures : []).filter((s) => isObj(s) && typeof s.keyid === 'string').map((s) => [s.keyid, s]));
  for (const p of pems) {
    const k = typeof p === 'string' ? loadPrivateKey(p) : p;
    sigs.set(k.keyid, { keyid: k.keyid, sig: signMessage(msg, k.key) });
  }
  return { ...obj, signatures: [...sigs.values()].sort((a, b) => (a.keyid < b.keyid ? -1 : a.keyid > b.keyid ? 1 : 0)) };
}
const unsignedCopy = (o) => { const c = structuredClone(o); delete c.signatures; return c; };

// ---------------------------------------------------------------- kök

/**
 * Rol tanımı girdisi: { keys: [publicKey | {publicKey, name}], threshold }.
 * createRoot({ version=1, expires, roles: {root, catalog, timestamp} }) → imzasız kök (keys: rollerde geçen anahtarların
 * ilk görülme sırasıyla birleşimi). Yapı validateRoot ile denetlenir; hatalıysa Error.
 */
export function createRoot({ version = 1, expires, roles } = {}) {
  if (!isObj(roles)) throw new TypeError(t('Rol tanımları eksik'));
  const keys = [], byId = new Map(), outRoles = {};
  for (const name of ROLES) {
    const r = roles[name];
    if (!isObj(r) || !Array.isArray(r.keys) || !r.keys.length) throw new Error(t('"{role}" rolü için en az bir genel anahtar verin', { role: name }));
    const ids = [];
    for (const k of r.keys) {
      const publicKey = normPublicKey(typeof k === 'string' ? k : k?.publicKey);
      const keyid = catalogKeyId(publicKey);
      if (!byId.has(keyid)) {
        const entry = { keyid, publicKey };
        if (isObj(k) && typeof k.name === 'string' && k.name.trim()) entry.name = k.name.trim();
        byId.set(keyid, entry); keys.push(entry);
      }
      if (!ids.includes(keyid)) ids.push(keyid);
    }
    outRoles[name] = { keyids: ids, threshold: r.threshold ?? 1 };
  }
  const root = { schema: ROOT_SCHEMA, version, expires, keys, roles: outRoles };
  const v = validateRoot({ ...root, signatures: [] });
  if (!v.ok) throw new Error(t('Kök geçersiz: {errors}', { errors: v.errors.map((e) => `${e.path} ${e.message}`).join('; ') }));
  return root;
}
/** Kökten rol tanımı (createRoot girdisi) çıkarır — döndürmede değişmeyen roller kopyalanır */
export function rolesOf(root) {
  const byId = new Map(root.keys.map((k) => [k.keyid, k]));
  return Object.fromEntries(ROLES.map((n) => [n, { keys: root.roles[n].keyids.map((id) => ({ publicKey: byId.get(id).publicKey, name: byId.get(id).name })), threshold: root.roles[n].threshold }]));
}
/**
 * Kök döndürme: önceki kökten sürüm + 1 olan imzasız aday üretir. roles içinde verilmeyen roller önceki kökten kopyalanır.
 * Aday, ÖNCEKİ kökün root eşiğiyle VE kendi root eşiğiyle imzalanmalıdır (TUF §5.3.4–5.3.6; trust.updateRoot).
 */
export function rotateRoot(prevRoot, { expires, roles = {} } = {}) {
  const pv = validateRoot(prevRoot);
  if (!pv.ok) throw new Error(t('Önceki kök geçersiz: {errors}', { errors: pv.errors.map((e) => `${e.path} ${e.message}`).join('; ') }));
  const merged = { ...rolesOf(prevRoot) };
  for (const n of ROLES) if (roles[n]) merged[n] = roles[n];
  return createRoot({ version: prevRoot.version + 1, expires: expires ?? prevRoot.expires, roles: merged });
}
export const signRoot = (root, pems) => addSignatures(root, rootSigningMessage, pems);

/**
 * Kök imza durumu (tören sırasında: kaç imza var, eşik tuttu mu). prevRoot verilirse döndürme için önceki kökün root
 * eşiği de denetlenir. Dönüş: { ok, own: {count, threshold, ok}, prev: {…} | null, policy: [uyarılar], digest }
 */
export async function rootSigningStatus(root, { prevRoot = null, now = Date.now() } = {}) {
  const v = validateRoot({ signatures: [], ...root });
  if (!v.ok) throw new Error(t('Kök geçersiz: {errors}', { errors: v.errors.map((e) => `${e.path} ${e.message}`).join('; ') }));
  const msg = rootSigningMessage(root);
  const own = await checkThreshold(msg, root.signatures || [], root.roles.root, v.keys, NODE_VERIFIERS);
  let prev = null;
  if (prevRoot) {
    const pv = validateRoot(prevRoot);
    if (!pv.ok) throw new Error(t('Önceki kök geçersiz'));
    prev = await checkThreshold(msg, root.signatures || [], prevRoot.roles.root, pv.keys, NODE_VERIFIERS);
    prev.versionOk = root.version === prevRoot.version + 1;
  }
  const policy = checkRootPolicy({ signatures: [], ...root }, { now }).warnings;
  return { ok: own.ok && (!prev || (prev.ok && prev.versionOk)), own, prev, policy, digest: rootDigest(root) };
}

// ---------------------------------------------------------------- katalog

/** Boş, imzasız katalog (catalogVersion 1) */
export function newCatalog({ now = Date.now(), days = 30 } = {}) {
  return { schema: CATALOG_SCHEMA, catalogVersion: 1, generatedAt: isoSeconds(now), expires: expiresIn(days, now), publishers: [], plugins: [], revocations: { versions: [], keys: [] } };
}
/** Katalog yapısını doğrular (imza zorunlu değil); hatalıysa açıklamalı Error. Dönüş: validateCatalog sonucu */
export function assertCatalog(cat) {
  const v = validateCatalog(cat);
  if (!v.ok) throw new Error(t('Katalog geçersiz: {errors}', { errors: v.errors.map((e) => `${e.path} ${e.message}`).join('; ') }));
  return v;
}
/** Katalogu değiştiren işlemler için ortak sarmalayıcı: kopya üzerinde çalışır, imzaları siler, sonucu doğrular */
function mutate(cat, fn) {
  const c = unsignedCopy(cat);
  fn(c);
  assertCatalog(c);
  return c;
}
/** Yayımcı ekler: { id, name, prefixes: [], publicKeys: [], homepage? } */
export function addPublisher(cat, { id, name, prefixes, publicKeys, homepage } = {}) {
  return mutate(cat, (c) => {
    if (c.publishers.some((p) => p.id === id)) throw new Error(t('Yayımcı zaten var: {id}', { id }));
    const pb = { id, name, prefixes: [...(prefixes || [])], keys: (publicKeys || []).map((k) => { const publicKey = normPublicKey(k); return { keyid: catalogKeyId(publicKey), publicKey }; }) };
    if (homepage) pb.homepage = homepage;
    c.publishers.push(pb);
  });
}
/** Yayımcıya anahtar ekler (anahtar döndürme: önce yeni anahtar eklenir, eski anahtar sonra iptal edilir) */
export function addPublisherKey(cat, publisherId, publicKey) {
  return mutate(cat, (c) => {
    const pb = c.publishers.find((p) => p.id === publisherId);
    if (!pb) throw new Error(t('Yayımcı katalogda yok: {id}', { id: publisherId }));
    const pk = normPublicKey(publicKey);
    pb.keys.push({ keyid: catalogKeyId(pk), publicKey: pk });
  });
}

export const DRAFT_SCHEMA = 'voltcad.store-draft/1';
/**
 * Yayın taslağını (tools/eklenti-imzala.mjs yayinla-taslak) kataloga ekler.
 *   meta: { publisher, license, source, name?, summary?, description?, homepage?, tags? } — eklenti katalogda yoksa
 *         publisher ve source zorunlu, license taslakta yoksa o da zorunlu (ad / lisans / özet / ana sayfa taslaktan
 *         varsayılır); eklenti varsa yalnız verilen alanlar güncellenir.
 * Denetimler: taslağı imzalayan anahtar yayımcının katalogdaki anahtarlarından biri olmalı, anahtar iptal edilmemiş olmalı;
 * aynı sürüm ikinci kez eklenemez (yayımlanmış sürüm değiştirilmez, yeni sürüm çıkarılır).
 */
export function addDraft(cat, draft, meta = {}) {
  if (!isObj(draft) || draft.schema !== DRAFT_SCHEMA || !isObj(draft.plugin) || !isObj(draft.version) || !isObj(draft.signer)) throw new Error(t('Yayın taslağı geçersiz (beklenen biçim {schema})', { schema: DRAFT_SCHEMA }));
  return mutate(cat, (c) => {
    const id = draft.plugin.id;
    let pl = c.plugins.find((p) => p.id === id);
    const pubId = meta.publisher ?? pl?.publisher;
    const pb = c.publishers.find((p) => p.id === pubId);
    if (!pb) throw new Error(t('Yayımcı katalogda yok: {id}', { id: String(pubId) }));
    if (pl && pl.publisher !== pb.id) throw new Error(t('{id} eklentisi başka bir yayımcıya ({publisher}) ait', { id, publisher: pl.publisher }));
    if (!pb.keys.some((k) => k.keyid === draft.signer.keyid)) throw new Error(t('Paketi imzalayan anahtar ({keyid}) yayımcının ({publisher}) katalogdaki anahtarlarından biri değil', { keyid: draft.signer.keyid.slice(0, 16), publisher: pb.id }));
    if ((c.revocations?.keys || []).includes(draft.signer.keyid)) throw new Error(t('Paketi imzalayan anahtar iptal edilmiş'));
    if ((c.revocations?.versions || []).includes(versionKey(id, draft.version.version))) throw new Error(t('{key} iptal edilmiş; aynı sürüm yeniden yayımlanamaz', { key: versionKey(id, draft.version.version) }));
    if (!pl) {
      // taslaktaki (manifestten gelen) ad, lisans, özet ve ana sayfa yeni eklentide varsayılandır; meta önceliklidir
      meta = { name: draft.plugin.name, license: draft.plugin.license, summary: draft.plugin.summary, homepage: draft.plugin.homepage, ...Object.fromEntries(Object.entries(meta).filter(([, x]) => x !== undefined && x !== null)) };
      for (const f of ['license', 'source']) if (!meta[f]) throw new Error(t('Yeni eklenti için "{field}" verilmeli', { field: f }));
      pl = { id, publisher: pb.id, name: meta.name, license: meta.license, source: meta.source, versions: [] };
      c.plugins.push(pl);
    }
    for (const f of ['name', 'summary', 'description', 'homepage', 'license', 'source']) if (meta[f] !== undefined && meta[f] !== null) pl[f] = meta[f];
    if (meta.tags) pl.tags = [...meta.tags];
    if (pl.versions.some((v) => semver.eq(v.version, draft.version.version))) throw new Error(t('{key} katalogda zaten var; yayımlanmış sürüm değiştirilmez, sürüm numarasını artırın', { key: versionKey(id, draft.version.version) }));
    pl.versions.push(structuredClone(draft.version));
    pl.versions.sort((a, b) => semver.compare(a.version, b.version));
  });
}
const splitKey = (key) => { const m = /^([^@]+)@(.+)$/.exec(String(key)); if (!m || !validCatalogId(m[1]) || !semver.valid(m[2])) throw new Error(t('"kimlik@sürüm" biçiminde olmalı: {key}', { key })); return [m[1], m[2]]; };
/** Sürümü geri çeker (yanked: kurulu kalır, yeni kurulumda seçilmez) */
export function yankVersion(cat, key, reason) {
  const [id, version] = splitKey(key);
  return mutate(cat, (c) => {
    const ve = c.plugins.find((p) => p.id === id)?.versions.find((v) => v.version === version);
    if (!ve) throw new Error(t('Katalogda yok: {key}', { key }));
    ve.yanked = reason ? { reason } : {};
  });
}
/** Sürümü iptal eder (kurulu kopya da yüklenmez; decideLoad "revoked") */
export function revokeVersion(cat, key) {
  const [id, version] = splitKey(key);
  return mutate(cat, (c) => {
    c.revocations = { versions: [], keys: [], ...(c.revocations || {}) };
    const k = versionKey(id, version);
    if (!c.revocations.versions.includes(k)) c.revocations.versions.push(k);
    c.revocations.versions.sort();
  });
}
/** Yayımcı anahtarını iptal eder (o anahtarla imzalı bütün paketler yüklenmez) */
export function revokeKey(cat, keyid) {
  if (!/^[0-9a-f]{64}$/.test(String(keyid))) throw new Error(t('Anahtar kimliği 64 haneli küçük harf onaltılık olmalı'));
  return mutate(cat, (c) => {
    c.revocations = { versions: [], keys: [], ...(c.revocations || {}) };
    if (!c.revocations.keys.includes(keyid)) c.revocations.keys.push(keyid);
    c.revocations.keys.sort();
  });
}
/** Yayın öncesi yenileme: catalogVersion + 1, generatedAt = şimdi, expires = şimdi + gün; imzalar silinir */
export function bumpCatalog(cat, { now = Date.now(), days = 30 } = {}) {
  return mutate(cat, (c) => { c.catalogVersion += 1; c.generatedAt = isoSeconds(now); c.expires = expiresIn(days, now); });
}
export function signCatalog(cat, pems) {
  assertCatalog(cat);
  return addSignatures(cat, catalogSigningMessage, pems);
}

// ---------------------------------------------------------------- timestamp

/** Katalog için imzasız timestamp: sürüm = önceki + 1 (yoksa 1), katalogun sürümü ve özeti */
export function makeTimestamp(cat, { prev = null, now = Date.now(), days = 7 } = {}) {
  assertCatalog(cat);
  if (!Array.isArray(cat.signatures) || !cat.signatures.length) throw new Error(t('Önce katalogu imzalayın (timestamp imzalı katalogu gösterir)'));
  if (prev && prev.catalog?.catalogVersion > cat.catalogVersion) throw new Error(t('Katalog sürümü önceki timestamp\'takinden küçük; geri sarma yayımlanmaz'));
  const ts = { schema: TIMESTAMP_SCHEMA, version: prev ? prev.version + 1 : 1, expires: expiresIn(days, now), catalog: { catalogVersion: cat.catalogVersion, digest: catalogDigest(cat) } };
  const v = validateTimestamp({ ...ts, signatures: [] });
  if (!v.ok) throw new Error(t('Timestamp geçersiz: {errors}', { errors: v.errors.map((e) => `${e.path} ${e.message}`).join('; ') }));
  return ts;
}
export const signTimestamp = (ts, pems) => addSignatures(ts, timestampSigningMessage, pems);

// ---------------------------------------------------------------- uçtan uca doğrulama

/** Depo doğrulaması (istemcinin yapacağının aynısı; trust.verifyRepository + Node crypto doğrulayıcısı) */
export async function verifyAll({ root, chain = [], timestamp, catalog, state = {}, now = Date.now() } = {}) {
  const init = await verifyInitialRoot(root, { now, verifiers: NODE_VERIFIERS, checkExpiry: false });
  if (!init.ok) return { ok: false, errors: init.errors, warnings: init.warnings, rotated: { catalog: false, timestamp: false } };
  return verifyRepository({ trustedRoot: init.root, rootChain: chain, timestamp, catalog, state, now, verifiers: NODE_VERIFIERS });
}
export { updateRoot };

// ---------------------------------------------------------------- CLI

const csv = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const intOpt = (s, def) => { if (s === undefined) return def; const n = Number(s); if (!Number.isSafeInteger(n)) throw new Error(t('Tam sayı bekleniyor: {value}', { value: s })); return n; };
function rolesFromOpts(v, required) {
  const out = {};
  for (const [name, flag] of [['root', 'kok'], ['catalog', 'katalog'], ['timestamp', 'timestamp']]) {
    if (v[flag] === undefined) { if (required) throw new Error(t('--{flag} (genel anahtar listesi) gerekli', { flag })); continue; }
    out[name] = { keys: csv(v[flag]), threshold: intOpt(v[`${flag}-esik`], 1) };
  }
  return out;
}
function readKeys(files) {
  return files.map((f) => {
    const w = keyFileWarning(f);
    if (w) console.warn(t('UYARI: {message}', { message: w }));
    return loadPrivateKey(fs.readFileSync(f, 'utf8'));
  });
}
const printIssues = (list, prefix) => { for (const e of list || []) console.log(`${prefix} ${e.code || ''} ${e.path || ''} ${e.message}`.replace(/\s+/g, ' ').trim()); };
const OPTS = {
  cikti: { type: 'string' }, sure: { type: 'string' }, onceki: { type: 'string' },
  kok: { type: 'string' }, 'kok-esik': { type: 'string' }, katalog: { type: 'string' }, 'katalog-esik': { type: 'string' },
  timestamp: { type: 'string' }, 'timestamp-esik': { type: 'string' }, zincir: { type: 'string' },
  id: { type: 'string' }, ad: { type: 'string' }, onek: { type: 'string' }, anahtar: { type: 'string' }, anasayfa: { type: 'string' },
  yayimci: { type: 'string' }, lisans: { type: 'string' }, kaynak: { type: 'string' }, ozet: { type: 'string' }, etiket: { type: 'string' },
  neden: { type: 'string' }, surum: { type: 'string' }, 'anahtar-kimligi': { type: 'string' },
};

export async function cli(argv, { now = Date.now() } = {}) {
  let parsed;
  try { parsed = parseArgs({ args: argv, options: OPTS, allowPositionals: true, strict: true }); } catch (err) { console.error(err.message); return 2; }
  const { values: v, positionals: [cmd, ...pos] } = parsed;
  try {
    switch (cmd) {
      case 'anahtar': {
        if (!pos[0]) break;
        const k = generateKey();
        writeKeyFile(`${pos[0]}.key.pem`, k.privatePem);
        console.log(t('Gizli anahtar: {file} (paylaşmayın, depoya koymayın)', { file: `${pos[0]}.key.pem` }));
        console.log(t('Genel anahtar: {key}', { key: k.publicKey }));
        console.log(t('Anahtar kimliği (keyid): {keyid}', { keyid: k.keyid }));
        return 0;
      }
      case 'kok-olustur': {
        if (!v.cikti) break;
        const root = createRoot({ version: 1, expires: expiresIn(intOpt(v.sure, 365), now), roles: rolesFromOpts(v, true) });
        writeJsonFile(v.cikti, root);
        for (const w of checkRootPolicy({ ...root, signatures: [] }, { now }).warnings) console.warn(t('Politika uyarısı: {message}', { message: w.message }));
        console.log(t('İmzasız kök yazıldı: {file} (sürüm {version}). Şimdi kök anahtar sahipleri "kok-imzala" ile imzalasın.', { file: v.cikti, version: root.version }));
        return 0;
      }
      case 'kok-dondur': {
        if (!pos[0] || !v.cikti) break;
        const prev = readJsonFile(pos[0]);
        const next = rotateRoot(prev, { expires: v.sure !== undefined ? expiresIn(intOpt(v.sure, 365), now) : undefined, roles: rolesFromOpts(v, false) });
        writeJsonFile(v.cikti, next);
        console.log(t('Döndürme adayı yazıldı: {file} (sürüm {from} → {to}). Hem eski hem yeni kök anahtarlarının eşiği kadar imza gerekir.', { file: v.cikti, from: prev.version, to: next.version }));
        return 0;
      }
      case 'kok-imzala':
      case 'kok-dogrula': {
        if (!pos[0]) break;
        let root = readJsonFile(pos[0]);
        if (cmd === 'kok-imzala') {
          if (pos.length < 2) break;
          root = signRoot(root, readKeys(pos.slice(1)));
          writeJsonFile(pos[0], root);
        }
        const prevRoot = v.onceki ? readJsonFile(v.onceki) : null;
        const s = await rootSigningStatus(root, { prevRoot, now });
        console.log(t('Kök sürüm {version} · özet {digest}', { version: root.version, digest: s.digest }));
        console.log(t('Kendi kök anahtarlarıyla: {count}/{threshold}', { count: s.own.count, threshold: s.own.threshold }));
        if (s.prev) console.log(t('Önceki kökün anahtarlarıyla: {count}/{threshold}{extra}', { count: s.prev.count, threshold: s.prev.threshold, extra: s.prev.versionOk ? '' : t(' (sürüm ardışık değil)') }));
        for (const w of s.policy) console.warn(t('Politika uyarısı: {message}', { message: w.message }));
        console.log(s.ok ? t('Eşik tuttu.') : t('Eşik henüz tutmuyor.'));
        return cmd === 'kok-dogrula' && !s.ok ? 1 : 0;
      }
      case 'katalog-olustur': {
        if (!v.cikti) break;
        writeJsonFile(v.cikti, newCatalog({ now, days: intOpt(v.sure, 30) }));
        console.log(t('Boş katalog yazıldı: {file}', { file: v.cikti }));
        return 0;
      }
      case 'yayimci-ekle': {
        if (!pos[0] || !v.id || !v.ad || !v.anahtar) break;
        const c = addPublisher(readJsonFile(pos[0]), { id: v.id, name: v.ad, prefixes: csv(v.onek ?? v.id), publicKeys: csv(v.anahtar), homepage: v.anasayfa });
        writeJsonFile(pos[0], c);
        console.log(t('Yayımcı eklendi: {id}', { id: v.id }));
        return 0;
      }
      case 'taslak-ekle': {
        if (!pos[0] || !pos[1]) break;
        const c = addDraft(readJsonFile(pos[0]), readJsonFile(pos[1]), { publisher: v.yayimci, license: v.lisans, source: v.kaynak, summary: v.ozet, name: v.ad, homepage: v.anasayfa, tags: v.etiket !== undefined ? csv(v.etiket) : undefined });
        writeJsonFile(pos[0], c);
        console.log(t('Taslak kataloga eklendi. Yayımlamadan önce: katalog-yenile → katalog-imzala → timestamp.'));
        return 0;
      }
      case 'geri-cek': {
        if (!pos[0] || !pos[1]) break;
        writeJsonFile(pos[0], yankVersion(readJsonFile(pos[0]), pos[1], v.neden));
        console.log(t('Geri çekildi: {key}', { key: pos[1] }));
        return 0;
      }
      case 'iptal': {
        if (!pos[0] || (!v.surum && !v['anahtar-kimligi'])) break;
        let c = readJsonFile(pos[0]);
        if (v.surum) c = revokeVersion(c, v.surum);
        if (v['anahtar-kimligi']) c = revokeKey(c, v['anahtar-kimligi']);
        writeJsonFile(pos[0], c);
        console.log(t('İptal kaydı eklendi.'));
        return 0;
      }
      case 'katalog-yenile': {
        if (!pos[0]) break;
        const c = bumpCatalog(readJsonFile(pos[0]), { now, days: intOpt(v.sure, 30) });
        writeJsonFile(pos[0], c);
        const w = lifetimeWarning('catalog', c.expires, { now });
        if (w) console.warn(t('Politika uyarısı: {message}', { message: w.message }));
        console.log(t('Katalog sürümü {version}; şimdi "katalog-imzala" çalıştırın.', { version: c.catalogVersion }));
        return 0;
      }
      case 'katalog-imzala': {
        if (pos.length < 2) break;
        const c = signCatalog(readJsonFile(pos[0]), readKeys(pos.slice(1)));
        writeJsonFile(pos[0], c);
        console.log(t('Katalog imzalandı (sürüm {version}, özet {digest}).', { version: c.catalogVersion, digest: catalogDigest(c) }));
        return 0;
      }
      case 'timestamp': {
        if (pos.length < 2 || !v.cikti) break;
        const c = readJsonFile(pos[0]);
        const prev = v.onceki && fs.existsSync(v.onceki) ? readJsonFile(v.onceki) : null;
        const ts = signTimestamp(makeTimestamp(c, { prev, now, days: intOpt(v.sure, 7) }), readKeys(pos.slice(1)));
        writeJsonFile(v.cikti, ts);
        const w = lifetimeWarning('timestamp', ts.expires, { now });
        if (w) console.warn(t('Politika uyarısı: {message}', { message: w.message }));
        console.log(t('Timestamp yazıldı: {file} (sürüm {version}, süre {expires}).', { file: v.cikti, version: ts.version, expires: ts.expires }));
        return 0;
      }
      case 'dogrula': {
        if (!v.kok || !v.timestamp || !v.katalog) break;
        const r = await verifyAll({ root: readJsonFile(v.kok), chain: csv(v.zincir).map(readJsonFile), timestamp: readJsonFile(v.timestamp), catalog: readJsonFile(v.katalog), now });
        printIssues(r.errors, t('HATA'));
        printIssues(r.warnings, t('uyarı'));
        if (r.ok) console.log(t('Geçerli: kök sürüm {root}, katalog sürüm {catalog}{rotated}', { root: r.root.version, catalog: r.catalog.catalogVersion, rotated: r.rotated.catalog || r.rotated.timestamp ? t(' (rol anahtarları döndürülmüş)') : '' }));
        return r.ok ? 0 : 1;
      }
      default: break;
    }
  } catch (err) { console.error(err.message); return 1; }
  console.log(t('Kullanım: node tools/katalog.mjs anahtar | kok-olustur | kok-dondur | kok-imzala | kok-dogrula | katalog-olustur | yayimci-ekle | taslak-ekle | geri-cek | iptal | katalog-yenile | katalog-imzala | timestamp | dogrula (ayrıntı: docs/features/store-publisher-tools.md)'));
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) cli(process.argv.slice(2)).then((c) => process.exit(c));
