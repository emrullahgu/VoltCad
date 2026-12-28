// Sistem yazı tipleri (yalnız okuma) — Ü4.6 PUBLISH Unicode font gömme. Ayrıntı: docs/features/publish.md
// PDF'e gömülecek TrueType dosyası işletim sisteminin yazı tipi klasörlerinden okunur. Güvenlik:
//   * yalnız bilinen yazı tipi klasörleri taranır (kullanıcı yolu kabul edilmez); oluşturucu dosyayı listedeki
//     KİMLİKLE ister (yol değil), kimlik → yol eşlemesi ana süreçte kalır
//   * yalnız .ttf / .ttc, en çok 64 MB; ağ erişimi YOK
//
// Yöntemler (oluşturucu: desktop.call('fonts', yöntem, yük)):
//   list  null      → [{id, name, file, size, rank}]   (Unicode kapsamı geniş olanlar önde: rank küçük = iyi)
//   read  {id}      → {bytes, name, file} | null
'use strict';
const nodePath = require('node:path');

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_LIST = 400;
const MAX_ENTRIES = 50000;
const FONT_RE = /\.(ttf|ttc)$/i;
// Geniş Unicode kapsamlı (Latin + Türkçe + Kiril + Yunanca; bazıları CJK) bilinen dosyalar → öncelik
const PREFERRED = [
  'arialuni.ttf', 'Arial Unicode.ttf', 'NotoSans-Regular.ttf', 'DejaVuSans.ttf', 'segoeui.ttf', 'arial.ttf', 'Arial.ttf', 'tahoma.ttf',
  'calibri.ttf', 'LiberationSans-Regular.ttf', 'FreeSans.ttf', 'Verdana.ttf', 'verdana.ttf', 'msyh.ttc', 'simsun.ttc', 'NotoSansCJK-Regular.ttc',
  'msjh.ttc', 'YuGothR.ttc', 'meiryo.ttc', 'msgothic.ttc', 'malgun.ttf', 'Nirmala.ttf', 'Nirmala.ttc', 'LeelawUI.ttf',
];

/** Platformun yazı tipi klasörleri (var olmayanlar tarama sırasında atlanır) */
function fontDirs({ platform = process.platform, env = process.env, home = require('node:os').homedir() } = {}) {
  if (platform === 'win32') {
    const win = env.WINDIR || env.SystemRoot || 'C:\\Windows';
    const dirs = [nodePath.join(win, 'Fonts')];
    if (env.LOCALAPPDATA) dirs.push(nodePath.join(env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts'));
    return dirs;
  }
  if (platform === 'darwin') return ['/System/Library/Fonts', '/System/Library/Fonts/Supplemental', '/Library/Fonts', nodePath.join(home, 'Library', 'Fonts')];
  return ['/usr/share/fonts', '/usr/local/share/fonts', nodePath.join(home, '.fonts'), nodePath.join(home, '.local', 'share', 'fonts')];
}

/** Saf çekirdek (testlerde geçici klasörle sınanır) */
// Linux / macOS'ta yazı tipleri alt klasörlere dağılır ve dağıtım yüzlerce dosya kurar: sınır dolunca geniş kapsamlı (PREFERRED) dosyalar
// yine alınır; yoksa Noto / Liberation sınırın dışında kalır ve PDF'e dar kapsamlı bir yazı tipi gömülürdü.
function createFontStore({ fs, dirs, platform = process.platform }) {
  const keepPreferred = platform !== 'win32';
  let index = null; // id → {path, name, file, size, rank}
  const scan = () => {
    const out = new Map();
    let left = MAX_ENTRIES;
    const isFull = () => out.size >= MAX_LIST && !keepPreferred;
    const walk = (dir, depth) => {
      if (depth > 4 || isFull()) return;
      let ents;
      try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const d of ents) {
        if (isFull() || --left < 0) break;
        const full = nodePath.join(dir, d.name);
        if (d.isDirectory()) { walk(full, depth + 1); continue; }
        if (!d.isFile() || !FONT_RE.test(d.name)) continue;
        const pi = PREFERRED.findIndex((p) => p.toLowerCase() === d.name.toLowerCase());
        if (pi < 0 && out.size >= MAX_LIST) continue;
        let st; try { st = fs.statSync(full); } catch { continue; }
        if (!st.isFile() || st.size < 12 || st.size > MAX_BYTES) continue;
        const id = `f${out.size.toString(36)}`;
        out.set(id, { id, path: full, file: d.name, name: d.name.replace(FONT_RE, ''), size: st.size, rank: pi >= 0 ? pi : 100 });
      }
    };
    for (const d of dirs) walk(d, 0);
    return out;
  };
  return {
    list() {
      index = scan();
      return [...index.values()].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name)).map(({ id, name, file, size, rank }) => ({ id, name, file, size, rank }));
    },
    read({ id }) {
      if (!index) index = scan();
      const f = index.get(String(id));
      if (!f) return null;
      try {
        const st = fs.statSync(f.path);
        if (!st.isFile() || st.size > MAX_BYTES) return null;
        const buf = fs.readFileSync(f.path);
        return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), name: f.name, file: f.file };
      } catch { return null; }
    },
  };
}

const SCHEMAS = {
  list: { type: 'null' },
  read: { type: 'object', required: ['id'], props: { id: { type: 'string', pattern: '^f[0-9a-z]{1,6}$' } } },
};

module.exports = {
  ns: 'fonts',
  SCHEMAS, fontDirs, createFontStore, PREFERRED,
  register(ipc) {
    const store = createFontStore({ fs: require('node:fs'), dirs: fontDirs() });
    for (const m of Object.keys(SCHEMAS)) ipc.handle(m, SCHEMAS[m], (p) => store[m](p || {}));
    return store;
  },
};
