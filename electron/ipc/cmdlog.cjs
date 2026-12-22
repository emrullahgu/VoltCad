// Komut satırı günlük dosyası — AutoCAD LOGFILEON / LOGFILEOFF eşdeğeri, Electron ana süreç (Ü1.4).
// Ayrıntı: docs/features/komutsatiri-tamamlama.md · arayüz: src/ext/cmdline.js
// Klasör: userData/logs (AutoCAD LOGFILEPATH karşılığı). Oluşturucu yol VEREMEZ: yalnız çizim adı gelir, ana süreç onu
// güvenli bir dosya adına çevirir ("<çizim adı>.log"). Dosya MAX_FILE'ı aşınca "<…>.old.log" olarak bir kez döndürülür.
// Ağ erişimi YOK; yalnız yerel dosyaya ekleme.
//
// Yöntemler (oluşturucu: desktop.call('cmdlog', yöntem, yük)):
//   info    null              → {dir}
//   append  {name, text}      → {file, size}
'use strict';
const nodePath = require('node:path');

const FILE_RE = /^[^\\/:*?"<>|\u0000-\u001f$]{1,60}\.log$/;
const MAX_APPEND = 256 * 1024; // tek çağrıda en çok (oluşturucu satırları toplu gönderir)
const MAX_FILE = 16 * 1024 * 1024;

/** Dosya adı tabanı: uzantısız, ayırıcı / denetim karakteri yok, en çok 60 karakter (src/cmdline/autocomplete.js logBaseName ile aynı) */
function safeBase(name) {
  let b = nodePath.basename(String(name || '').replace(/\\/g, '/')).replace(/\.(dwg|dxf|vcad)$/i, '');
  b = b.replace(/[\\/:*?"<>|\u0000-\u001f$]/g, '_').replace(/^\.+/, '').trim().slice(0, 60);
  return b || 'Drawing1';
}

/** Saf çekirdek (testlerde gerçek fs + geçici klasörle sınanır) */
function createLogStore({ fs, root, maxFile = MAX_FILE }) {
  return {
    root,
    info() { return { dir: root }; },
    append({ name, text }) {
      const s = typeof text === 'string' ? text : '';
      if (!s || s.length > MAX_APPEND) throw new Error('cmdlog: geçersiz metin');
      const file = safeBase(name) + '.log';
      if (!FILE_RE.test(file)) throw new Error('cmdlog: geçersiz ad');
      fs.mkdirSync(root, { recursive: true });
      const full = nodePath.join(root, file);
      if (nodePath.dirname(full) !== nodePath.resolve(root)) throw new Error('cmdlog: geçersiz ad');
      let size = 0;
      try { const st = fs.lstatSync(full); if (!st.isFile()) throw new Error('cmdlog: dosya değil'); size = st.size; } catch (err) { if (err && err.code !== 'ENOENT') throw err; }
      if (size + Buffer.byteLength(s) > maxFile) {
        const old = full.replace(/\.log$/, '.old.log');
        try { fs.rmSync(old, { force: true }); } catch { /* yok */ }
        fs.renameSync(full, old);
        size = 0;
      }
      fs.appendFileSync(full, s.replace(/\r?\n/g, '\r\n'), 'utf8'); // Not Defteri'nde de satır satır görünsün (AutoCAD .log CRLF)
      return { file, size: size + Buffer.byteLength(s) };
    },
  };
}

const SCHEMAS = {
  info: { type: 'null' },
  append: { type: 'object', required: ['name', 'text'], props: {
    name: { type: 'string', maxLength: 260 }, text: { type: 'string', maxLength: MAX_APPEND },
  } },
};

module.exports = {
  ns: 'cmdlog',
  SCHEMAS, MAX_APPEND, MAX_FILE, safeBase, createLogStore,
  register(ipc, ctx = {}) {
    const root = nodePath.join(typeof ctx.userData === 'function' ? ctx.userData() : ctx.app.getPath('userData'), 'logs');
    const store = createLogStore({ fs: require('node:fs'), root });
    for (const m of Object.keys(SCHEMAS)) ipc.handle(m, SCHEMAS[m], (p) => store[m](p || {}));
    return store;
  },
};
