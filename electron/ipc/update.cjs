// Ü7 imzalı güncelleme kanalı: ana süreç yarısı (ad alanı 'update'). Ayrıntı: docs/features/guncelleme.md
//
// Akış (her adım kullanıcının düğmesiyle; kendiliğinden indirme / kurulum YOK):
//   1. Oluşturucu (src/ext/appupdate.js) kanal dosyasını çıkış kapısından (egressSend: rıza + önizleme + denetim kaydı) alır.
//   2. 'verify' {envelope}: imza ana süreçte, gömülü açık anahtarlarla doğrulanır (electron/update-keys.cjs). Oluşturucu
//      imza kararı veremez ve indirme adresi gönderemez; adres yalnız doğrulanmış manifestten gelir.
//   3. 'download': yalnız doğrulanmış manifestteki dosya; adres çıkış kapısının izin listesinde olmalı (rıza verilmiş
//      kaynak) ve manifestin imzalı kökenlerinden biri olmalı; boyut + SHA-256 denetimi; userData/updates/ altına.
//   4. 'install': ana süreç kendi onay penceresini gösterir; onaylanırsa özet YENİDEN denetlenir ve kurulum dosyası açılır.
// Durum her değişiminde 'state' olayıyla (status() biçimi) yayımlanır: yeniden açılan pencere süren indirmeyi izleyebilir.
// Ana süreç metinleri src/locales kataloğundan (çıkarıcı işareti: from 'i18n')
'use strict';
const path = require('node:path');
const U = require('../updater.cjs');
const { t, tc } = require('../i18n.cjs');

const SCHEMAS = {
  info: { type: 'null' },
  status: { type: 'null' },
  setChannel: { type: 'object', required: ['channel'], props: { channel: { type: 'string', enum: U.CHANNELS.slice() } } },
  verify: { type: 'object', required: ['envelope'], maxBytes: U.MAX_ENVELOPE_BYTES + 4096, props: { envelope: { type: 'string', maxLength: U.MAX_ENVELOPE_BYTES } } },
  download: { type: 'null' },
  install: { type: 'null' },
  discard: { type: 'null' },
};

/**
 * Sınanabilir çekirdek. deps: {crypto, fs, net, dialog, shell, app, getWin, keys, feed, userData, platform, arch, env,
 *   allowedUrl(url) → bool, emit(ev, data), now()}
 */
function createUpdateService(deps) {
  const { crypto, fs } = deps;
  const now = deps.now || (() => Date.now());
  const dir = path.join(deps.userData, 'updates');
  const stateFile = path.join(dir, 'state.json');
  const keys = U.loadTrustedKeys(crypto, deps.keys);
  let pending = null;     // {manifest, file}
  let downloaded = null;  // {path, file, version, channel} — pending değişse de hangi sürümün indirildiği bilinir
  let downloading = false;
  let installing = false;
  const busy = () => { if (downloading || installing) throw new U.UpdateError('BUSY', downloading ? t('İndirme sürüyor') : t('Kurulum onayı bekleniyor')); };
  const changed = () => { try { deps.emit('state', status()); } catch { /* pencere yok */ } };
  const dropFile = () => { if (downloaded) { try { fs.rmSync(downloaded.path, { force: true }); } catch { /* yok */ } } downloaded = null; };

  const readState = () => { try { const s = JSON.parse(fs.readFileSync(stateFile, 'utf8')); return s && typeof s === 'object' ? s : {}; } catch { return {}; } };
  const writeState = (s) => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(stateFile + '.tmp', JSON.stringify(s)); fs.renameSync(stateFile + '.tmp', stateFile); } catch { /* yazılamazsa geri alma koruması bu oturumla sınırlı kalır */ } };
  const channelOf = (s = readState()) => (U.CHANNELS.includes(s.channel) ? s.channel : 'stable');
  const fileInfo = (f) => (f ? { name: f.name, size: f.size, kind: f.kind, sha256: f.sha256, url: f.url } : null);
  function status() {
    return {
      pending: pending ? { version: pending.manifest.version, channel: pending.manifest.channel, notes: pending.manifest.notes, origins: U.downloadOrigins(pending.manifest, pending.file), file: fileInfo(pending.file) } : null,
      downloaded: downloaded ? { ...fileInfo(downloaded.file), version: downloaded.version, channel: downloaded.channel } : null,
      downloading,
    };
  }

  return {
    info() {
      return { version: deps.app.getVersion(), platform: deps.platform, arch: deps.arch, channel: channelOf(), feed: deps.feed,
        keys: keys.size, portable: !!(deps.env && deps.env.PORTABLE_EXECUTABLE_DIR), appImage: !!(deps.env && deps.env.APPIMAGE) };
    },
    status,
    setChannel({ channel }) {
      busy(); // süren indirme eski kanalındır: önce bitmeli
      const s = readState();
      if (channelOf(s) !== channel) dropFile(); // eski kanalın kurulum dosyası sunulmaz
      s.channel = channel; writeState(s); pending = null; changed();
      return { channel };
    },
    verify({ envelope }) {
      busy();
      const { manifest, kid } = U.verifyEnvelope(crypto, envelope, keys, { now: now() });
      const s = readState();
      const channel = channelOf(s);
      const d = U.decide(manifest, { current: deps.app.getVersion(), channel, platform: deps.platform, arch: deps.arch, env: deps.env || {}, state: s });
      if (d.reason !== 'rollback' && d.reason !== 'channel') { // geçerli ve en az eskisi kadar yeni manifest: tarihi kaydedilir
        const prev = s[channel] && Date.parse(s[channel].released);
        if (!Number.isFinite(prev) || Date.parse(manifest.released) >= prev) { s[channel] = { released: manifest.released, version: manifest.version }; writeState(s); }
      }
      pending = d.available ? { manifest, file: d.file } : null;
      if (downloaded && (!pending || downloaded.file.sha256 !== pending.file.sha256)) dropFile();
      changed();
      return { available: !!d.available, reason: d.reason || null, current: deps.app.getVersion(), version: manifest.version, channel: manifest.channel,
        released: manifest.released, expires: manifest.expires, notes: manifest.notes, kid, file: fileInfo(d.file), origins: d.file ? U.downloadOrigins(manifest, d.file) : [] };
    },
    async download() {
      if (!pending) throw new U.UpdateError('NO_PENDING', t('Önce güncelleme denetlenmeli'));
      busy();
      const { file: f, manifest } = pending;
      const origins = U.downloadOrigins(manifest, f);
      const allowed = (u) => { let o = null; try { o = new URL(String(u)).origin; } catch { /* geçersiz */ } return origins.includes(o) && deps.allowedUrl(u); };
      fs.mkdirSync(dir, { recursive: true });
      const dest = path.join(dir, path.basename(f.name));
      if (path.dirname(dest) !== dir) throw new U.UpdateError('BAD_NAME', 'dosya adı');
      downloading = true; downloaded = null; changed();
      let last = 0;
      try {
        const r = await U.downloadVerified({ net: deps.net, fs, crypto, url: f.url, dest, size: f.size, sha256: f.sha256, allowedUrl: allowed,
          onProgress: (p) => { const tNow = now(); if (tNow - last > 250 || p.received === p.total) { last = tNow; try { deps.emit('progress', p); } catch { /* pencere yok */ } } } });
        downloaded = { path: r.path, file: f, version: manifest.version, channel: manifest.channel };
        return fileInfo(f);
      } finally { downloading = false; changed(); }
    },
    async install() {
      if (!downloaded) throw new U.UpdateError('NOT_DOWNLOADED', t('Önce güncelleme indirilmeli'));
      busy();
      installing = true;
      try { return await installNow(downloaded); } finally { installing = false; }
    },
    discard() { busy(); dropFile(); pending = null; changed(); return true; },
  };

  /** Dosya indirildikten sonra değişmiş olabilir: özet uyuşmazsa dosya silinir */
  async function recheck(d) {
    let sum = '';
    try { sum = await U.hashFile(fs, crypto, d.path); } catch { /* okunamadı / silinmiş: uyuşmaz sayılır */ }
    if (sum !== d.file.sha256) { dropFile(); changed(); throw new U.UpdateError('HASH', t('Kurulum dosyası değişmiş; yeniden indirin')); }
  }
  async function installNow(d) {
    await recheck(d); // bozuk dosya için onay sorulmaz
    const f = d.file;
    const win = deps.getWin && deps.getWin();
    const r = await deps.dialog.showMessageBox(win || undefined, {
      type: 'question', buttons: [tc('güncelleme', 'Kur'), t('Vazgeç')], defaultId: 0, cancelId: 1, noLink: true,
      title: t('Güncellemeyi kur'),
      message: t('VoltCAD {version} kurulsun mu?', { version: d.version }),
      detail: f.kind === 'nsis' ? t('Kurulum programı açılacak ve VoltCAD kapanacak. Kaydedilmemiş çiziminiz varsa önce kaydedin.') : t('İndirilen dosya, bulunduğu klasörde gösterilecek; kurulumu siz başlatırsınız.'),
    });
    if (r.response !== 0) return { started: false };
    await recheck(d); // pencere açıkken dosya değiştirilmiş olabilir: açmadan hemen önce yeniden
    if (f.kind === 'nsis') {
      const err = await deps.shell.openPath(d.path);
      if (err) throw new U.UpdateError('OPEN', String(err));
      setTimeout(() => { try { deps.app.quit(); } catch { /* yok */ } }, 1500);
      return { started: true, quitting: true };
    }
    deps.shell.showItemInFolder(d.path);
    return { started: true, quitting: false };
  }
}

module.exports = {
  ns: 'update',
  SCHEMAS,
  createUpdateService,
  register(ipc, ctx = {}) {
    const electron = ctx.electron || require('electron');
    const app = ctx.app || electron.app;
    const cfg = require('../update-keys.cjs');
    const egress = require('./egress.cjs');
    const svc = createUpdateService({
      crypto: require('node:crypto'), fs: require('node:fs'), net: ctx.net || electron.net, dialog: ctx.dialog || electron.dialog, shell: ctx.shell || electron.shell,
      app, getWin: ctx.getWin, keys: cfg.KEYS, feed: cfg.FEED, userData: ctx.userData ? ctx.userData() : app.getPath('userData'),
      platform: process.platform, arch: process.arch, env: process.env, allowedUrl: (u) => egress.allowedUrl(u), emit: (ev, data) => ipc.emit(ev, data),
    });
    for (const m of Object.keys(SCHEMAS)) ipc.handle(m, SCHEMAS[m], async (p) => svc[m](p || {}));
    return svc;
  },
};
