// Ajan API anahtarı kasası — ana süreç (ad alanı 'secrets'). Ayrıntı: docs/features/agent-keys-privacy.md
//
//  - Anahtar işletim sistemi kasasıyla şifrelenir: Electron safeStorage ASENKRON API'si (isAsyncEncryptionAvailable,
//    encryptStringAsync, decryptStringAsync). Senkron yöntemler (encryptString / decryptString / isEncryptionAvailable)
//    Electron 45'te kullanımdan kalkmış, 46'da kaldırılıyor; burada HİÇ kullanılmaz (tests/agent-consent.test.js denetler).
//    Windows: DPAPI, macOS: Anahtar Zinciri, Linux: libsecret / kwallet.
//  - Linux'ta arka uç 'basic_text' (anahtarlık yok, sabit parola) ya da 'unknown' ise anahtar DİSKE YAZILMAZ:
//    store NO_KEYRING ile reddeder; oluşturucu anahtarı yalnız oturum belleğinde tutar ve kullanıcıyı uyarır.
//  - Linux'ta anahtarlığı açmak kullanıcıya parola penceresi gösterebilir. Bu yüzden kayıt yokken 'status' kasayı AÇMAZ
//    (arka uç adını sormak açmaz); kasa ancak anahtar saklanırken ya da kayıtlı anahtar varken açılır.
//  - Linux'ta anahtarlık açılamazsa (pencerede Vazgeç) Chromium sabit, herkesçe bilinen anahtarla şifreleyebilir ('v10' öneki):
//    böyle bir çıktı korumasızdır, DİSKE YAZILMAZ (NO_KEYRING). Eski sürümün böyle yazdığı kayıt okunur, silinmez; anahtarlık
//    açılınca yeniden şifrelenir (fixWeak). status.weak: hâlâ korumasız kayıt sayısı, status.fixed: bu oturumda düzeltilen.
//  - Dosya: <userData>/agent-keys.json  {v:1, entries: {sağlayıcı: {origin, auth, at, blob (base64 şifreli)}}}.
//    Şifreli içerik JSON {v, provider, key, origin, auth}: bağ (köken + şema) şifrenin İÇİNDE de durur; dıştaki origin
//    alanı yalnız listeleme içindir, dosya elle değiştirilerek anahtar başka kökene bağlanamaz. Yazım atomik (geçici dosya +
//    yeniden adlandırma), izin 0600.
//  - Anahtar oluşturucuya HİÇBİR yanıtla ya da olayla geri gönderilmez (list / status anahtarsızdır). Kullanım yolu:
//    electron/ipc/agent.cjs setKeyResolver → istek anında ana süreçte çözülür, yalnız bağlı kökene eklenir.
//  - Telemetri yoktur; modül ağa çıkmaz.
'use strict';
const path = require('node:path');
const nodeFs = require('node:fs');
// Ana süreç metinleri src/locales kataloğundan (çıkarıcı işareti: from 'i18n')
const { t } = require('../i18n.cjs');
const egress = require('./egress.cjs');

const FILE_NAME = 'agent-keys.json';
const KEY_SCHEMES = ['x-api-key', 'bearer', 'api-key'];
const PROVIDER_RE = /^[a-z0-9][a-z0-9._-]{0,47}$/;
const UNSAFE_BACKENDS = ['basic_text', 'unknown'];

/** Linux'ta Chromium'un sabit anahtarla ürettiği çıktı ('v10'; anahtarlık 'v11' / 'v12' yazar). Windows ve macOS'ta 'v10' olağandır. */
const isWeakBlob = (buf, platform) => platform === 'linux' && Buffer.from(buf).subarray(0, 3).toString('latin1') === 'v10';

const err = (code, message) => Object.assign(new Error(message), { code });

/** Köken + şema doğrulaması (agent.cjs makeBinding ile aynı kural: tam köken, joker / '*' kapı yok) */
function normBinding(origin, auth) {
  if (!KEY_SCHEMES.includes(auth)) return null;
  const o = egress.normPattern(origin, { lan: true });
  if (!o || o.wildcard || o.port === '*') return null;
  return { origin: o.text, auth };
}

/**
 * Kasa. Bağımlılıklar enjekte edilir (sınanabilir):
 *   safeStorage  Electron safeStorage (ya da sahtesi): isAsyncEncryptionAvailable, encryptStringAsync, decryptStringAsync,
 *                getSelectedStorageBackend (yalnız Linux)
 *   file         kasa dosyasının tam yolu ya da () => yol
 *   fs           node:fs benzeri (readFileSync, writeFileSync, renameSync, unlinkSync, mkdirSync)
 *   platform     process.platform
 */
function createVault({ safeStorage, file, fs = nodeFs, platform = process.platform, now = () => Date.now(), log = () => {} } = {}) {
  const cache = new Map(); // sağlayıcı → {key, origin, auth} (yalnız ana süreç belleği)
  const filePath = () => (typeof file === 'function' ? file() : file);

  let denied = false; // Linux: anahtarlık bu oturumda açılamadı (ör. kullanıcı vazgeçti)
  let fixed = 0, fixing = null; // korumasız eski kayıtlar: bu oturumda düzeltilen sayısı; süren / biten tek deneme

  const isWeak = (e) => typeof e?.blob === 'string' && isWeakBlob(Buffer.from(e.blob, 'base64'), platform);
  const weakIds = () => (platform === 'linux' ? Object.entries(readFile().entries).filter(([id, e]) => PROVIDER_RE.test(id) && isWeak(e)).map(([id]) => id) : []);
  /** Korumasız kayıtları anahtarlıkla yeniden şifrele; olmazsa eski kayıt olduğu gibi kalır (anahtar kaybolmaz) */
  async function fixWeak() {
    for (const id of weakIds()) {
      const e = readFile().entries[id];
      try {
        const r = await safeStorage.decryptStringAsync(Buffer.from(e.blob, 'base64'));
        await reseal(id, e.blob, String(r && typeof r === 'object' ? r.result : r));
      } catch (x) { log('korumasız kayıt yeniden şifrelenemedi', x && x.message); if (denied) return; }
    }
  }
  /** Kaydı yeniden şifrele; bu arada değiştirilen ya da silinen kayda dokunmaz */
  async function reseal(id, old, text) {
    const weak = isWeak({ blob: old }), blob = await seal(text), d = readFile();
    if (d.entries[id]?.blob !== old) return;
    d.entries[id] = { ...d.entries[id], blob };
    writeFile(d);
    if (weak) fixed++;
  }

  /** open: kasayı gerçekten aç (yalnız anahtar saklanırken) */
  async function status({ open = false } = {}) {
    const stored = list().length;
    const lazy = platform === 'linux' && !open && !stored;
    let available = lazy ? null : false; // null: sorulmadı
    if (!lazy) try { available = !!(safeStorage && typeof safeStorage.isAsyncEncryptionAvailable === 'function' && await safeStorage.isAsyncEncryptionAvailable()); } catch { available = false; }
    let backend = '';
    if (platform === 'linux') {
      try { backend = String(safeStorage && typeof safeStorage.getSelectedStorageBackend === 'function' ? safeStorage.getSelectedStorageBackend() : 'unknown'); } catch { backend = 'unknown'; }
    }
    let reason = '';
    if (available === false || (denied && !open)) reason = 'NO_ENCRYPTION';
    else if (platform === 'linux' && UNSAFE_BACKENDS.includes(backend)) reason = 'BASIC_TEXT';
    if (!reason && !open && stored) { await (fixing ??= fixWeak()); if (denied) reason = 'NO_ENCRYPTION'; }
    const weak = weakIds().length;
    return { available, backend, platform, persistent: !reason, reason, stored, ...(weak ? { weak } : {}), ...(fixed ? { fixed } : {}) };
  }

  function readFile() {
    const p = filePath();
    if (!p) return { v: 1, entries: {} };
    try {
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (j && j.v === 1 && j.entries && typeof j.entries === 'object' && !Array.isArray(j.entries)) return j;
    } catch { /* yok ya da bozuk */ }
    return { v: 1, entries: {} };
  }
  function writeFile(data) {
    const p = filePath();
    if (!p) throw err('NO_PATH', t('Anahtar kasası dosya yolu yok'));
    const ids = Object.keys(data.entries || {});
    if (!ids.length) { try { fs.unlinkSync(p); } catch { /* zaten yok */ } return; }
    try { fs.mkdirSync(path.dirname(p), { recursive: true }); } catch { /* var */ }
    const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, p);
  }

  function list() {
    const d = readFile();
    return Object.entries(d.entries).filter(([id]) => PROVIDER_RE.test(id)).map(([provider, e]) => ({ provider, origin: String(e.origin || ''), auth: String(e.auth || ''), at: Number(e.at) || null })).sort((a, b) => a.provider.localeCompare(b.provider));
  }

  async function store({ provider, key, origin, auth }) {
    if (!PROVIDER_RE.test(String(provider))) throw err('SCHEMA', t('Geçersiz sağlayıcı kimliği: {id}', { id: String(provider).slice(0, 50) }));
    const k = String(key || '').trim();
    if (!k) throw err('SCHEMA', t('API anahtarı boş'));
    const b = normBinding(origin, auth);
    if (!b) throw err('SCHEMA', t('Geçersiz sağlayıcı adresi: {url}', { url: String(origin).slice(0, 120) }));
    const st = await status({ open: true });
    if (!st.persistent) {
      denied = st.reason === 'NO_ENCRYPTION' && platform === 'linux';
      throw err('NO_KEYRING', st.reason === 'BASIC_TEXT'
        ? t('Bu Linux oturumunda güvenli anahtarlık (libsecret / KWallet) yok; anahtar diske yazılmadı. Yalnız bu oturum boyunca bellekte tutulur.')
        : t('İşletim sistemi şifrelemesi kullanılamıyor; anahtar diske yazılmadı. Yalnız bu oturum boyunca bellekte tutulur.'));
    }
    const plain = JSON.stringify({ v: 1, provider, key: k, origin: b.origin, auth: b.auth });
    const blob = await seal(plain);
    const d = readFile();
    d.entries = { ...d.entries, [provider]: { origin: b.origin, auth: b.auth, at: now(), blob } };
    writeFile(d);
    cache.set(provider, { key: k, origin: b.origin, auth: b.auth });
    await fixWeak(); // anahtarlık açık: öbür korumasız kayıtlar da düzeltilir
    return { stored: true, provider, origin: b.origin, auth: b.auth };
  }

  /** Şifrele → base64. Linux'ta anahtarlık açılmadıysa NO_KEYRING (sabit anahtarlı çıktı kabul edilmez) */
  async function seal(text) {
    let buf = null;
    try { buf = await safeStorage.encryptStringAsync(text); } catch (x) { if (platform !== 'linux') throw x; }
    denied = platform === 'linux' && (!buf || isWeakBlob(buf, platform));
    if (denied) throw err('NO_KEYRING', t('İşletim sistemi şifrelemesi kullanılamıyor; anahtar diske yazılmadı. Yalnız bu oturum boyunca bellekte tutulur.'));
    return Buffer.from(buf).toString('base64');
  }

  /** Ana süreç içi: sağlayıcının bağı {key, origin, auth} ya da null (agent.cjs setKeyResolver) */
  async function resolve(provider) {
    if (!PROVIDER_RE.test(String(provider))) return null;
    if (cache.has(provider)) return { ...cache.get(provider) };
    const e = readFile().entries[provider];
    if (!e || typeof e.blob !== 'string') return null;
    try {
      if (!safeStorage || typeof safeStorage.decryptStringAsync !== 'function') return null;
      const r = await safeStorage.decryptStringAsync(Buffer.from(e.blob, 'base64'));
      const text = r && typeof r === 'object' ? r.result : r;
      const j = JSON.parse(String(text));
      if (!j || j.provider !== provider || typeof j.key !== 'string' || !j.key) return null;
      const b = normBinding(j.origin, j.auth);
      if (!b) return null;
      const out = { key: j.key, origin: b.origin, auth: b.auth };
      cache.set(provider, out);
      // anahtar döndürüldüyse (ya da güvenlik düzeyi değiştiyse) yeniden şifrele (asenkron API'nin önerdiği yol)
      if ((r && typeof r === 'object' && r.shouldReEncrypt) || (isWeak(e) && !denied)) {
        try { await reseal(provider, e.blob, String(text)); } catch (x) { log('anahtar yeniden şifrelenemedi', x && x.message); }
      }
      return { ...out };
    } catch (x) {
      log('anahtar çözülemedi', provider, x && x.message);
      return null;
    }
  }

  function remove(provider) {
    cache.delete(provider);
    const d = readFile();
    if (!d.entries[provider]) return { removed: false };
    const e = { ...d.entries };
    delete e[provider];
    d.entries = e;
    writeFile(d);
    return { removed: true };
  }
  function removeAll() { cache.clear(); const n = list().length; writeFile({ v: 1, entries: {} }); return { removed: n }; }

  return { status, store, resolve, remove, removeAll, list, _cache: cache };
}

const PROVIDER = { type: 'string', pattern: '^[a-z0-9][a-z0-9._-]{0,47}$', maxLength: 48 };
const SCHEMAS = {
  status: { type: 'null' },
  list: { type: 'null' },
  store: { type: 'object', required: ['provider', 'key', 'origin', 'auth'], props: {
    provider: PROVIDER, key: { type: 'string', minLength: 1, maxLength: 4096 },
    origin: { type: 'string', maxLength: 300 }, auth: { type: 'string', enum: KEY_SCHEMES },
  } },
  remove: { type: 'object', required: ['provider'], props: { provider: PROVIDER } },
  removeAll: { type: 'null' },
};

let vault = null;

module.exports = {
  ns: 'secrets',
  register(ipc, ctx = {}) {
    let safeStorage = ctx.safeStorage || null;
    if (!safeStorage) { try { safeStorage = require('electron').safeStorage; } catch { safeStorage = null; } }
    vault = createVault({
      safeStorage,
      file: () => { const d = typeof ctx.userData === 'function' ? ctx.userData() : ''; return d ? path.join(d, FILE_NAME) : ''; },
      fs: ctx.fs || nodeFs,
      platform: ctx.platform || process.platform,
      log: (...a) => console.warn('[secrets]', ...a),
    });
    // ajan isteği anahtarı bellekte bulamazsa kasaya sorar (electron/ipc/agent.cjs)
    try { require('./agent.cjs').setKeyResolver((provider) => vault.resolve(provider)); } catch (x) { console.warn('[secrets] agent.cjs bağlanamadı', x && x.message); }
    ipc.handle('status', SCHEMAS.status, async () => vault.status());
    ipc.handle('list', SCHEMAS.list, async () => ({ items: vault.list() }));
    ipc.handle('store', SCHEMAS.store, async (p) => vault.store(p));
    ipc.handle('remove', SCHEMAS.remove, async (p) => vault.remove(p.provider));
    ipc.handle('removeAll', SCHEMAS.removeAll, async () => vault.removeAll());
  },
  // testler için
  createVault, isWeakBlob, normBinding, SCHEMAS, FILE_NAME,
  get vault() { return vault; },
  _reset() { vault = null; },
};
