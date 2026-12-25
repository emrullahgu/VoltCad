// Masaüstü eklenti klasörü (userData/plugins) ve Ed25519 imza doğrulama — saf yardımcılar (fs / crypto enjekte edilir).
// Oluşturucu süreç yalnız bu klasörü OKUYABİLİR (listeleme); kurulum ve kaldırma ana süreçte kullanıcı onayıyla yapılır
// ve yalnız <kök>/<eklenti-kimliği> klasörüne dokunur. Yol oluşturucudan alınmaz, kimlikten türetilir.
// Bkz. electron/main.cjs ("Eklentiler" IPC), src/plugin-host.js, docs/features/pluginhost.md
'use strict';
const path = require('node:path');
const { t } = require('./i18n.cjs'); // kullanıcıya dönen hata metinleri (çıkarıcı işareti: from 'i18n')

const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?){1,6}$/;
const DIR_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const MAIN_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}\.js$/;
const LIM = { manifest: 64 * 1024, code: 4 * 1024 * 1024, signature: 16 * 1024, plugins: 200 };

const validId = (id) => typeof id === 'string' && id.length <= 64 && ID_RE.test(id);

function readSmall(fs, p, max) {
  const st = fs.statSync(p);
  if (!st.isFile()) throw new Error(t('dosya değil'));
  if (st.size > max) throw new Error(t('dosya çok büyük'));
  return fs.readFileSync(p, 'utf8');
}

/**
 * Kökteki eklenti klasörlerini okur. Dönüş: [{dir, path, manifest (metin), code (metin), signature?, error?}]
 * Sembolik bağlar ve kök dışına çıkan yollar izlenmez.
 */
function listPlugins(fs, root) {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const d of names) {
    if (out.length >= LIM.plugins) break;
    if (!d.isDirectory() || !DIR_RE.test(d.name) || d.name.startsWith('.')) continue;
    const dir = path.join(root, d.name);
    const rec = { dir: d.name, path: dir };
    try {
      if (fs.lstatSync(dir).isSymbolicLink()) throw new Error(t('sembolik bağ izlenmez'));
      rec.manifest = readSmall(fs, path.join(dir, 'manifest.json'), LIM.manifest);
      let main = 'main.js';
      try { const m = JSON.parse(rec.manifest); if (typeof m.main === 'string') main = m.main; } catch { /* oluşturucu doğrular */ }
      if (!MAIN_RE.test(main)) throw new Error(t('"main" geçersiz'));
      rec.code = readSmall(fs, path.join(dir, main), LIM.code);
      const sp = path.join(dir, 'signature.json');
      if (fs.existsSync(sp)) rec.signature = readSmall(fs, sp, LIM.signature);
    } catch (err) { rec.error = String(err?.message || err); }
    out.push(rec);
  }
  return out;
}

/** Kurulum isteğini doğrular → {id, main, manifest, code} ya da Error */
function checkInstall(req) {
  if (!req || typeof req !== 'object') throw new Error(t('Geçersiz istek'));
  const { id, manifest, code } = req;
  if (!validId(id)) throw new Error(t('Geçersiz eklenti kimliği'));
  if (typeof manifest !== 'string' || Buffer.byteLength(manifest) > LIM.manifest) throw new Error(t('Manifest eksik ya da çok büyük'));
  if (typeof code !== 'string' || Buffer.byteLength(code) > LIM.code) throw new Error(t('Kod eksik ya da çok büyük'));
  let m;
  try { m = JSON.parse(manifest); } catch { throw new Error(t('Manifest JSON değil')); }
  if (!m || m.id !== id) throw new Error(t('Manifest kimliği istekle uyuşmuyor'));
  const main = typeof m.main === 'string' ? m.main : 'main.js';
  if (!MAIN_RE.test(main) || main.toLowerCase() === 'manifest.json') throw new Error(t('"main" geçersiz'));
  return { id, main, manifest, code, name: typeof m.name === 'string' ? m.name.slice(0, 64) : id, version: typeof m.version === 'string' ? m.version.slice(0, 48) : '' };
}

/** <kök>/<id> klasörüne geçici klasör + yeniden adlandırma ile yazar (yarım kurulum kalmaz). Dönüş: klasör yolu */
function installPlugin(fs, root, req) {
  const r = checkInstall(req);
  fs.mkdirSync(root, { recursive: true });
  const target = path.resolve(root, r.id);
  if (path.dirname(target) !== path.resolve(root)) throw new Error(t('Geçersiz hedef'));
  const tmp = path.join(root, `.kur-${r.id}-${process.pid}-${Date.now()}`);
  fs.mkdirSync(tmp);
  try {
    fs.writeFileSync(path.join(tmp, 'manifest.json'), r.manifest);
    fs.writeFileSync(path.join(tmp, r.main), r.code);
    const old = fs.existsSync(target) ? path.join(root, `.eski-${r.id}-${Date.now()}`) : null; // '.' ile başlar: silinemeyip kalırsa eklenti olarak listelenmez
    if (old) fs.renameSync(target, old);
    try { fs.renameSync(tmp, target); } catch (err) { if (old) fs.renameSync(old, target); throw err; }
    if (old) { try { fs.rmSync(old, { recursive: true, force: true }); } catch { /* yeni sürüm yerinde: kurulum başarılı */ } }
  } catch (err) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* yok */ } throw err; }
  return target;
}

/** Yalnız <kök>/<klasör> silinir (kimlik ya da listelenen klasör adı; ayırıcı / '..' kabul edilmez) */
function removePlugin(fs, root, dir) {
  if (typeof dir !== 'string' || !DIR_RE.test(dir) || dir.includes('..')) throw new Error(t('Geçersiz klasör adı'));
  const target = path.resolve(root, dir);
  if (path.dirname(target) !== path.resolve(root)) throw new Error(t('Geçersiz hedef'));
  if (!fs.existsSync(target)) return false;
  if (fs.lstatSync(target).isSymbolicLink()) { fs.unlinkSync(target); return true; }
  fs.rmSync(target, { recursive: true, force: true });
  return true;
}

/** Ed25519 doğrulama (Node crypto): message, signature, publicKey base64 (anahtar ham 32 bayt) */
function verifyEd25519(crypto, { message, signature, publicKey } = {}) {
  try {
    const msg = Buffer.from(String(message), 'base64'), sig = Buffer.from(String(signature), 'base64'), raw = Buffer.from(String(publicKey), 'base64');
    if (raw.length !== 32 || sig.length !== 64 || msg.length > 16 * 1024 * 1024) return false;
    const key = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' });
    return crypto.verify(null, msg, key, sig);
  } catch { return false; }
}

module.exports = { listPlugins, installPlugin, removePlugin, checkInstall, verifyEd25519, validId, LIM };
