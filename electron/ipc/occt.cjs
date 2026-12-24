// OCCT WASM önbelleği — Electron ana süreci (userData/occt/). Dalga 4 §2.0 madde 4 düzeni: {ns, register(ipcMain, ctx)}.
// Yükleyici (electron/main.cjs ipc düzeni + preload.cjs desktop.call köprüsü) egress-gate birimiyle gelir; o birleşene kadar
// bu modül yüklenmez ve oluşturucu OPFS / Cache Storage deposunu kullanır (src/brep/store.js). Belge: docs/features/brep-runtime.md
//
// Yöntemler (oluşturucu: desktop.call('occt', yöntem, yük)):
//   get    {key}                → {bytes: Uint8Array, meta} | null
//   put    {key, bytes, meta}   → true      (meta.sha256 ana süreçte yeniden hesaplanıp denetlenir; atomik yazım)
//   remove {key}                → true
//   keys   {}                   → string[]
// Ağ erişimi YOKTUR: indirme oluşturucuda, onay ve çıkış kapısıyla yapılır; burası yalnız yerel dosya deposudur.
'use strict';
const KEY_RE = /^occt-wasm-[0-9]+\.[0-9]+\.[0-9]+$/;
const MAX_BYTES = 64 * 1024 * 1024;

/** Saf çekirdek (testlerde gerçek fs + geçici klasörle sınanır) */
function createOcctFileStore({ fs, path, crypto, root }) {
  const fileOf = (key, ext) => {
    if (typeof key !== 'string' || !KEY_RE.test(key)) throw new Error('occt: geçersiz anahtar');
    return path.join(root, key + ext);
  };
  const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
  return {
    root,
    get({ key }) {
      const mf = fileOf(key, '.json'), wf = fileOf(key, '.wasm');
      if (!fs.existsSync(mf) || !fs.existsSync(wf)) return null;
      let meta;
      try { meta = JSON.parse(fs.readFileSync(mf, 'utf8')); } catch { return null; }
      const bytes = fs.readFileSync(wf);
      if (!meta || meta.sha256 !== sha256(bytes)) return null; // bozuk kayıt: oluşturucu yeniden indirir
      return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), meta };
    },
    put({ key, bytes, meta }) {
      const wf = fileOf(key, '.wasm'), mf = fileOf(key, '.json');
      if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX_BYTES) throw new Error('occt: geçersiz bayt dizisi');
      const m = meta && typeof meta === 'object' ? { ...meta } : {};
      const sum = sha256(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      if (m.sha256 && m.sha256 !== sum) throw new Error('occt: SHA-256 uyuşmuyor');
      m.sha256 = sum;
      fs.mkdirSync(root, { recursive: true });
      try { fs.rmSync(mf, { force: true }); } catch { /* yok */ }
      const tmp = wf + '.tmp-' + process.pid;
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, wf);
      fs.writeFileSync(mf + '.tmp', JSON.stringify(m));
      fs.renameSync(mf + '.tmp', mf);
      return true;
    },
    remove({ key }) {
      for (const ext of ['.json', '.wasm']) { try { fs.rmSync(fileOf(key, ext), { force: true }); } catch { /* yok */ } }
      return true;
    },
    keys() {
      try { return fs.readdirSync(root).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter((k) => KEY_RE.test(k)); } catch { return []; }
    },
  };
}

/** Girdi şemaları (egress-gate ipc düzeni yöntem başına şema denetimi yapar) */
const methods = {
  get: { input: { key: 'string' } },
  put: { input: { key: 'string', bytes: 'Uint8Array', meta: 'object' } },
  remove: { input: { key: 'string' } },
  keys: { input: {} },
};

module.exports = {
  ns: 'occt',
  methods,
  createOcctFileStore,
  register(ipcMain, ctx = {}) {
    const electron = ctx.electron || require('electron');
    const app = ctx.app || electron.app;
    const store = createOcctFileStore({ fs: require('node:fs'), path: require('node:path'), crypto: require('node:crypto'), root: require('node:path').join(app.getPath('userData'), 'occt') });
    const handlers = { get: (p) => store.get(p || {}), put: (p) => store.put(p || {}), remove: (p) => store.remove(p || {}), keys: () => store.keys() };
    // 4A IPC düzeni (electron/ipc/_hub.cjs): ipc.handle(yöntem, şema, işlev). OCCT modülü ≈ 22 MB olduğundan put
    // için bayt sınırı yükseltilir; anahtar biçimi createOcctFileStore'da ayrıca denetlenir.
    const KEY = { type: 'string', maxLength: 64, pattern: KEY_RE.source };
    const SCHEMAS = {
      get: { type: 'object', props: { key: KEY }, required: ['key'] },
      put: { type: 'object', props: { key: KEY, bytes: { type: 'bytes', maxLength: 64 << 20 }, meta: { type: 'object', additional: { type: 'any' } } }, required: ['key', 'bytes'], maxBytes: 66 << 20 },
      remove: { type: 'object', props: { key: KEY }, required: ['key'] },
      keys: { type: ['object', 'null'], props: {} },
    };
    for (const [m, fn] of Object.entries(handlers)) {
      if (typeof ipcMain.handle === 'function' && ipcMain.handle.length >= 3) ipcMain.handle(m, SCHEMAS[m], async (p) => fn(p));
      else if (typeof ctx.handle === 'function') ctx.handle(m, fn);
      else ipcMain.handle(m, SCHEMAS[m], async (p) => fn(p));
    }
    return handlers;
  },
};
