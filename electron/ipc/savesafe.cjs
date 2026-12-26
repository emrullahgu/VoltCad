// Otomatik kayıt dosyaları (.sv$) — AutoCAD SAVETIME eşdeğeri, Electron ana süreç (Ü2.8). Ayrıntı: docs/features/savesafe.md
// Klasör: userData/autosave (AutoCAD SAVEFILEPATH karşılığı; geçici klasör temizliğinde kaybolmasın diye kalıcı yer).
// Dosya adı AutoCAD'e benzer: "<çizim adı>_<oturum anahtarı>.sv$". İçerik VoltCAD projesi (.vcad: JSON ya da zip) — uzantısı
// .vcad yapılarak da açılabilir. Yanında "<…>.sv$.json" üst bilgisi (asıl ad, asıl yol, zaman) durur.
// Normal kapanışta bu oturumun .sv$ dosyaları silinir (AutoCAD gibi); program çökerse kalır ve açılışta "Çizim Kurtarma"
// paneli (src/ext/savesafe.js) onları listeler. Ağ erişimi YOK; yalnız yerel dosya.
//
// Yöntemler (oluşturucu: desktop.call('savesafe', yöntem, yük)):
//   info    null                          → {dir, ext}
//   write   {key, name, path?, bytes}     → {file, time}     (atomik yazım)
//   remove  {key}                         → true             (bu oturumun o belgeye ait .sv$'ı; kayıttan / kapatmadan sonra)
//   list    null                          → [{file, name, path, time, size, own}]   (yeniden eskiye)
//   read    {file}                        → {bytes, name, path, time} | null
//   discard {file}                        → true             (kullanıcı kurtarma panelinde "Sil" dedi)
'use strict';
const nodePath = require('node:path');
const { safeWrite, ioMessage } = require('../savesafe.cjs');

const EXT = '.sv$';
const KEY_RE = /^[a-z0-9]{6,32}$/;
const FILE_RE = /^[^\\/:*?"<>|\u0000-\u001f]{1,120}\.sv\$$/;
const MAX_BYTES = 256 * 1024 * 1024;
const MAX_LIST = 100;

/** Dosya adı için güvenli taban: uzantısız, ayırıcı ve denetim karakteri yok, en çok 60 karakter */
function safeBase(name) {
  let b = nodePath.basename(String(name || '').replace(/\\/g, '/')).replace(/\.(dwg|dxf|vcad)$/i, '');
  b = b.replace(/[\\/:*?"<>|\u0000-\u001f$]/g, '_').replace(/^\.+/, '').trim().slice(0, 60);
  return b || 'Drawing1';
}

/** Saf çekirdek (testlerde gerçek fs + geçici klasörle sınanır) */
function createAutosaveStore({ fs, root, now = () => Date.now() }) {
  const own = new Map(); // key → dosya adı (bu süreçte yazılanlar)
  const fileOf = (file) => {
    if (typeof file !== 'string' || !FILE_RE.test(file) || file !== nodePath.basename(file)) throw new Error('savesafe: geçersiz dosya adı');
    return nodePath.join(root, file);
  };
  const readMeta = (full) => {
    try { const m = JSON.parse(fs.readFileSync(full + '.json', 'utf8')); return m && typeof m === 'object' ? m : {}; } catch { return {}; }
  };
  const del = (full) => { for (const p of [full, full + '.json']) { try { fs.unlinkSync(p); } catch { /* yok */ } } };
  return {
    root,
    info() { return { dir: root, ext: EXT }; },
    write({ key, name, path, bytes }) {
      if (!KEY_RE.test(String(key))) throw new Error('savesafe: geçersiz anahtar');
      const data = bytes instanceof Uint8Array ? bytes : bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : null;
      if (!data || !data.byteLength || data.byteLength > MAX_BYTES) throw new Error('savesafe: geçersiz veri');
      fs.mkdirSync(root, { recursive: true });
      const file = `${safeBase(name)}_${key}${EXT}`;
      const prev = own.get(key);
      const full = nodePath.join(root, file), time = now();
      safeWrite(fs, full, data, { backup: false });
      const meta = { app: 'VoltCAD', v: 1, name: String(name || '').slice(0, 260), path: typeof path === 'string' ? path.slice(0, 4096) : null, time, size: data.byteLength };
      safeWrite(fs, full + '.json', JSON.stringify(meta), { backup: false });
      own.set(key, file);
      if (prev && prev !== file) del(nodePath.join(root, prev)); // belge yeniden adlandırıldı; eskisi ancak yenisi yazılınca silinir (disk dolu olabilir)
      return { file, time };
    },
    remove({ key }) {
      const f = own.get(key);
      if (f) { del(nodePath.join(root, f)); own.delete(key); }
      return true;
    },
    list() {
      let names = [];
      try { names = fs.readdirSync(root).filter((n) => n.endsWith(EXT) && FILE_RE.test(n)); } catch { return []; }
      const mine = new Set(own.values());
      const out = [];
      for (const n of names) {
        const full = nodePath.join(root, n);
        let st;
        try { st = fs.statSync(full); } catch { continue; }
        if (!st.isFile()) continue;
        const m = readMeta(full);
        out.push({ file: n, name: typeof m.name === 'string' && m.name ? m.name : n, path: typeof m.path === 'string' ? m.path : null,
          time: Number.isFinite(m.time) ? m.time : Math.round(st.mtimeMs), size: st.size, own: mine.has(n) });
      }
      return out.sort((a, b) => b.time - a.time).slice(0, MAX_LIST);
    },
    read({ file }) {
      const full = fileOf(file);
      let buf;
      try { const st = fs.statSync(full); if (!st.isFile() || st.size > MAX_BYTES) return null; buf = fs.readFileSync(full); } catch { return null; }
      const m = readMeta(full);
      return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), name: typeof m.name === 'string' ? m.name : file, path: typeof m.path === 'string' ? m.path : null, time: Number.isFinite(m.time) ? m.time : null };
    },
    discard({ file }) {
      const full = fileOf(file);
      for (const [k, f] of own) if (f === file) own.delete(k);
      del(full);
      return true;
    },
    /** Pencere çöktü: dosyalar bu oturumun sayılmaz, kapanışta silinmez ve kurtarma yöneticisinde görünür */
    releaseOwn() { own.clear(); },
    /** Normal kapanış: bu oturumun .sv$ dosyaları silinir (çökmede kalır) */
    cleanupOwn() { for (const f of own.values()) del(nodePath.join(root, f)); own.clear(); },
  };
}

const SCHEMAS = {
  info: { type: 'null' },
  write: { type: 'object', maxBytes: MAX_BYTES + 65536, required: ['key', 'name', 'bytes'], props: {
    key: { type: 'string', pattern: '^[a-z0-9]{6,32}$' }, name: { type: 'string', maxLength: 260 },
    path: { type: ['string', 'null'], maxLength: 4096 }, bytes: { type: 'bytes', maxLength: MAX_BYTES },
  } },
  remove: { type: 'object', required: ['key'], props: { key: { type: 'string', pattern: '^[a-z0-9]{6,32}$' } } },
  list: { type: 'null' },
  read: { type: 'object', required: ['file'], props: { file: { type: 'string', maxLength: 130 } } },
  discard: { type: 'object', required: ['file'], props: { file: { type: 'string', maxLength: 130 } } },
};

let live = null; // çalışan depo (register)
module.exports = {
  ns: 'savesafe',
  releaseOwn() { live?.releaseOwn(); },
  SCHEMAS, EXT, safeBase, createAutosaveStore,
  register(ipc, ctx = {}) {
    const root = nodePath.join(typeof ctx.userData === 'function' ? ctx.userData() : ctx.app.getPath('userData'), 'autosave');
    const store = live = createAutosaveStore({ fs: require('node:fs'), root });
    const { t } = require('../i18n.cjs');
    for (const m of Object.keys(SCHEMAS)) ipc.handle(m, SCHEMAS[m], (p) => {
      try { return store[m](p || {}); } catch (e) { if (e && e.code) e.message = ioMessage(t, e); throw e; } // r6: disk dolu vb. Türkçe
    });
    ipc.handle('closeWindow', { type: 'null' }, () => (typeof ctx.closeWindow === 'function' ? ctx.closeWindow() : false)); // Ü2.5: "Kaydet" yanıtından sonra pencereyi kapat (değişiklik kaldıysa ana süreç yeniden sorar)
    try { if (ctx.app && typeof ctx.app.on === 'function') ctx.app.on('quit', () => store.cleanupOwn()); } catch { /* yok */ }
    return store;
  },
};
