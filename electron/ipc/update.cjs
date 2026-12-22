// Ü7 imzalı güncelleme kanalı: ana süreç yarısı (ad alanı 'update'). Ayrıntı: docs/features/guncelleme.md
//
// Akış (her adım kullanıcının düğmesiyle; kendiliğinden indirme / kurulum YOK):
//   1. Oluşturucu (src/ext/appupdate.js) kanal dosyasını çıkış kapısından (egressSend: rıza + önizleme + denetim kaydı) alır.
//   2. 'verify' {envelope}: imza ana süreçte, gömülü açık anahtarlarla doğrulanır (electron/update-keys.cjs). Oluşturucu
//      imza kararı veremez ve indirme adresi gönderemez; adres yalnız doğrulanmış manifestten gelir.
//   3. 'download': yalnız doğrulanmış manifestteki dosya; adres çıkış kapısının izin listesinde olmalı (rıza verilmiş
//      kaynak); boyut + SHA-256 denetimi; userData/updates/ altına.
//   4. 'install': ana süreç kendi onay penceresini gösterir; onaylanırsa kurulum dosyası işletim sistemiyle açılır.
// Ana süreç metinleri src/locales kataloğundan (çıkarıcı işareti: from 'i18n')
'use strict';
const path = require('node:path');
const U = require('../updater.cjs');
const { t } = require('../i18n.cjs');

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
  let downloaded = null;  // {path, file}
  let downloading = false;

  const readState = () => { try { const s = JSON.parse(fs.readFileSync(stateFile, 'utf8')); return s && typeof s === 'object' ? s : {}; } catch { return {}; } };
  const writeState = (s) => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(stateFile + '.tmp', JSON.stringify(s)); fs.renameSync(stateFile + '.tmp', stateFile); } catch { /* yazılamazsa geri alma koruması bu oturumla sınırlı kalır */ } };
  const channelOf = (s = readState()) => (U.CHANNELS.includes(s.channel) ? s.channel : 'stable');
  const fileInfo = (f) => (f ? { name: f.name, size: f.size, kind: f.kind, sha256: f.sha256, url: f.url } : null);

  return {
    info() {
      return { version: deps.app.getVersion(), platform: deps.platform, arch: deps.arch, channel: channelOf(), feed: deps.feed,
        keys: keys.size, portable: !!(deps.env && deps.env.PORTABLE_EXECUTABLE_DIR), appImage: !!(deps.env && deps.env.APPIMAGE) };
    },
    status() { return { pending: pending ? { version: pending.manifest.version, file: fileInfo(pending.file) } : null, downloaded: downloaded ? fileInfo(downloaded.file) : null, downloading }; },
    setChannel({ channel }) { const s = readState(); s.channel = channel; writeState(s); pending = null; return { channel }; },
    verify({ envelope }) {
      const { manifest, kid } = U.verifyEnvelope(crypto, envelope, keys, { now: now() });
      const s = readState();
      const channel = channelOf(s);
      const d = U.decide(manifest, { current: deps.app.getVersion(), channel, platform: deps.platform, arch: deps.arch, env: deps.env || {}, state: s });
      if (d.reason !== 'rollback' && d.reason !== 'channel') { // geçerli ve en az eskisi kadar yeni manifest: tarihi kaydedilir
        const prev = s[channel] && Date.parse(s[channel].released);
        if (!Number.isFinite(prev) || Date.parse(manifest.released) >= prev) { s[channel] = { released: manifest.released, version: manifest.version }; writeState(s); }
      }
      pending = d.available ? { manifest, file: d.file } : null;
      if (downloaded && (!pending || downloaded.file.sha256 !== pending.file.sha256)) downloaded = null;
      return { available: !!d.available, reason: d.reason || null, current: deps.app.getVersion(), version: manifest.version, channel: manifest.channel,
        released: manifest.released, expires: manifest.expires, notes: manifest.notes, kid, file: fileInfo(d.file) };
    },
    async download() {
      if (!pending) throw new U.UpdateError('NO_PENDING', t('Önce güncelleme denetlenmeli'));
      if (downloading) throw new U.UpdateError('BUSY', t('İndirme sürüyor'));
      const f = pending.file;
      fs.mkdirSync(dir, { recursive: true });
      const dest = path.join(dir, path.basename(f.name));
      if (path.dirname(dest) !== dir) throw new U.UpdateError('BAD_NAME', 'dosya adı');
      downloading = true;
      let last = 0;
      try {
        const r = await U.downloadVerified({ net: deps.net, fs, crypto, url: f.url, dest, size: f.size, sha256: f.sha256, allowedUrl: deps.allowedUrl,
          onProgress: (p) => { const tNow = now(); if (tNow - last > 250 || p.received === p.total) { last = tNow; try { deps.emit('progress', p); } catch { /* pencere yok */ } } } });
        downloaded = { path: r.path, file: f };
        return fileInfo(f);
      } finally { downloading = false; }
    },
    async install() {
      if (!downloaded) throw new U.UpdateError('NOT_DOWNLOADED', t('Önce güncelleme indirilmeli'));
      // dosya indirildikten sonra değişmiş olabilir: açmadan önce özet yeniden denetlenir
      const sum = crypto.createHash('sha256').update(fs.readFileSync(downloaded.path)).digest('hex');
      if (sum !== downloaded.file.sha256) { try { fs.rmSync(downloaded.path, { force: true }); } catch { /* yok */ } downloaded = null; throw new U.UpdateError('HASH', t('Kurulum dosyası değişmiş; yeniden indirin')); }
      const f = downloaded.file;
      const win = deps.getWin && deps.getWin();
      const r = await deps.dialog.showMessageBox(win || undefined, {
        type: 'question', buttons: [t('Kur'), t('Vazgeç')], defaultId: 0, cancelId: 1, noLink: true,
        title: t('Güncellemeyi kur'),
        message: t('VoltCAD {version} kurulsun mu?', { version: pending ? pending.manifest.version : '' }),
        detail: f.kind === 'nsis' ? t('Kurulum programı açılacak ve VoltCAD kapanacak. Kaydedilmemiş çiziminiz varsa önce kaydedin.') : t('İndirilen dosya klasöründe gösterilecek; kurulumu siz başlatırsınız.'),
      });
      if (r.response !== 0) return { started: false };
      if (f.kind === 'nsis') {
        const err = await deps.shell.openPath(downloaded.path);
        if (err) throw new U.UpdateError('OPEN', String(err));
        setTimeout(() => { try { deps.app.quit(); } catch { /* yok */ } }, 1500);
        return { started: true, quitting: true };
      }
      deps.shell.showItemInFolder(downloaded.path);
      return { started: true, quitting: false };
    },
    discard() {
      if (downloaded) { try { fs.rmSync(downloaded.path, { force: true }); } catch { /* yok */ } }
      downloaded = null; pending = null;
      return true;
    },
  };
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
