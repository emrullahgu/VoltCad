// u2-9-shx-font: kullanıcının SHX yazı tipi klasörü — ana süreç (ad alanı 'shxfonts'). Ayrıntı: docs/features/shx-fonts.md
//
// VoltCAD Autodesk SHX dosyalarını dağıtmaz; kullanıcı kendi klasörünü (ör. AutoCAD kurulumunun Fonts klasörü) seçer.
// Klasör yolu <userData>/shx-fonts.json içinde saklanır. Oluşturucu yol VERMEZ: klasör yalnız ana süreçteki yerel
// iletişim kutusuyla seçilir; okuma yalnız o klasördeki (alt klasör yok) .shx dosyaları içindir, ad süzülür.
//
// Yöntemler (oluşturucu: desktop.call('shxfonts', yöntem, yük)):
//   folder      null      → {dir} | {dir: null}
//   pickFolder  null      → {dir} | null (vazgeçildi)
//   clearFolder null      → true
//   list        null      → [{name, size}] (en çok 1000 dosya, ≤ 16 MB)
//   read        {name}    → Uint8Array | null
'use strict';
const nodePath = require('node:path');
const nodeFs = require('node:fs');
// Ana süreç metinleri src/locales kataloğundan (çıkarıcı işareti: from 'i18n')
const { t } = require('../i18n.cjs');

const CONFIG = 'shx-fonts.json';
const MAX_FILE = 16 << 20;
const MAX_FILES = 1000;
const NAME_RE = /^[^\\/:*?"<>|\u0000-\u001f]{1,128}\.shx$/i;

/** Saf çekirdek (testlerde geçici klasörle sınanır) */
function createShxFolderStore({ fs = nodeFs, path = nodePath, userData }) {
  const cfgFile = () => path.join(typeof userData === 'function' ? userData() : userData, CONFIG);
  const readDir = () => {
    try { const j = JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); return typeof j?.dir === 'string' && j.dir ? j.dir : null; } catch { return null; }
  };
  const writeDir = (dir) => {
    const f = cfgFile();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, dir }));
    fs.renameSync(tmp, f);
  };
  const list = () => {
    const dir = readDir();
    if (!dir) return [];
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return []; }
    const out = [];
    for (const name of names) {
      if (out.length >= MAX_FILES) break;
      if (!NAME_RE.test(name)) continue;
      try { const st = fs.statSync(path.join(dir, name)); if (st.isFile() && st.size > 0 && st.size <= MAX_FILE) out.push({ name, size: st.size }); } catch { /* okunamadı */ }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  };
  return {
    folder: () => ({ dir: readDir() }),
    setFolder(dir) { if (typeof dir !== 'string' || !dir) throw new Error('shxfonts: geçersiz klasör'); writeDir(dir); return { dir }; },
    clearFolder() { try { fs.rmSync(cfgFile(), { force: true }); } catch { /* yok */ } return true; },
    list,
    read({ name } = {}) {
      const dir = readDir();
      if (!dir || typeof name !== 'string' || !NAME_RE.test(name) || path.basename(name) !== name) return null;
      const file = path.join(dir, name);
      if (path.dirname(file) !== path.resolve(dir) && path.dirname(file) !== dir) return null; // klasör dışı yok
      try {
        const st = fs.statSync(file);
        if (!st.isFile() || st.size > MAX_FILE) return null;
        const b = fs.readFileSync(file);
        return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
      } catch { return null; }
    },
  };
}

const SCHEMAS = {
  folder: { type: ['object', 'null'], props: {} },
  pickFolder: { type: ['object', 'null'], props: {} },
  clearFolder: { type: ['object', 'null'], props: {} },
  list: { type: ['object', 'null'], props: {} },
  read: { type: 'object', required: ['name'], props: { name: { type: 'string', maxLength: 140 } } },
};

module.exports = {
  ns: 'shxfonts',
  SCHEMAS, NAME_RE, createShxFolderStore,
  register(ipc, ctx = {}) {
    const userData = typeof ctx.userData === 'function' ? ctx.userData : () => ctx.app.getPath('userData');
    const store = createShxFolderStore({ userData });
    const handlers = {
      folder: () => store.folder(),
      pickFolder: async () => {
        const dialog = ctx.dialog || require('electron').dialog;
        const win = typeof ctx.getWin === 'function' ? ctx.getWin() : null;
        const r = await dialog.showOpenDialog(win, { title: t('SHX yazı tipi klasörü'), defaultPath: store.folder().dir || undefined, properties: ['openDirectory'] });
        if (r.canceled || !r.filePaths?.[0]) return null;
        return store.setFolder(r.filePaths[0]);
      },
      clearFolder: () => store.clearFolder(),
      list: () => store.list(),
      read: (p) => store.read(p || {}),
    };
    for (const m of Object.keys(SCHEMAS)) ipc.handle(m, SCHEMAS[m], (p) => handlers[m](p));
    return handlers;
  },
};
