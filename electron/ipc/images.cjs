// Çizimin başvurduğu resim dosyaları (yalnız okuma) — Ü2.4. Ayrıntı: docs/features/resimler.md
// Yol çizim dosyasından gelir, yani GÜVENİLMEZ. Kurallar (oluşturucudaki src/raster/paths.js ile aynı; asıl denetim burada):
//   * yalnız mutlak yerel yol ve bilinen resim uzantısı; içerik imzası da resim olmalı (başka dosya oluşturucuya hiç verilmez)
//   * URL, \\?\ , \\.\ , aygıt adı, NTFS ek akışı reddedilir. UNC (\\sunucu\pay) yalnız: güvenilir (kullanıcının açtığı) çizim aynı
//     paylaşımdaysa ya da kullanıcı o klasörden bu pencereyle dosya seçtiyse. Yoldaki sembolik bağ / kavşak UNC'ye çıkıyorsa da red.
//   * en çok 64 MB; ağ erişimi yok
// Yöntemler (desktop.call('images', yöntem, yük)):
//   read       {paths: [..12], host} → {path, bytes} | {path, why: 'blocked'|'big'|'bad'} | null (bulunamadı)
//   pick       {name?, kind?}               → {path, bytes} | {path, why} | null (vazgeçildi)
//   folders    null                  → [klasör]      (destek klasörleri)
//   addFolder  null                  → [klasör] | null
//   dropFolder {dir}                 → [klasör]
'use strict';
const nodePath = require('node:path');
const nodeFs = require('node:fs');
const { t } = require('../i18n.cjs');

const MAX_BYTES = 64 * 1024 * 1024;
const EXTS = ['png', 'jpg', 'jpeg', 'jpe', 'jfif', 'bmp', 'dib', 'gif', 'tif', 'tiff', 'webp'];
const EXT_RE = new RegExp(`\\.(${[...EXTS, 'pdf'].join('|')})$`, 'i'); // pdf: PDF altlığı (docs/features/pdf-altlik.md)
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$/i;
const CONFIG = 'images.json';

const uncRoot = (p) => { const m = /^[\\/]{2}([^\\/?.][^\\/]*)[\\/]+([^\\/]+)/.exec(String(p || '')); return m ? `\\\\${m[1]}\\${m[2]}`.toLowerCase() : null; };
/** 'local' | 'unc' | null (reddedilir) */
function classify(p, platform = process.platform) {
  if (typeof p !== 'string' || !p || p.length > 1024 || /[\0-\x1f]/.test(p)) return null;
  if (/^[\\/]{2}[?.][\\/]/.test(p) || /^[\\/]\?\?[\\/]/.test(p)) return null;
  if (/^[\\/]{2}/.test(p)) return uncRoot(p) && !/[:*?"<>|]/.test(p) ? 'unc' : null;
  if (platform === 'win32') {
    if (!/^[a-z]:[\\/]/i.test(p) || /[:*?"<>|]/.test(p.slice(2))) return null;
    if (p.split(/[\\/]/).some((s) => DEVICE.test(s.trim()))) return null;
    return 'local';
  }
  return p.startsWith('/') ? 'local' : null;
}
function isImageBytes(b) {
  if (!b || b.length < 12) return false;
  const a = b.toString('latin1', 0, 12);
  return a.startsWith('\x89PNG') || a.startsWith('\xff\xd8') || a.startsWith('GIF8') || a.startsWith('BM') || a.startsWith('II*\0') || a.startsWith('MM\0*') || (a.startsWith('RIFF') && a.slice(8) === 'WEBP');
}

const isPdfBytes = (b) => !!b && b.length >= 8 && b.toString('latin1').includes('%PDF-'); // imza ilk 1 KB içinde olabilir (başında yazıcı / posta başlığı olan PDF)
/** Uzantıya göre imza: .pdf → PDF, öbürleri resim */
const isImageOrPdf = (b, p) => (/\.pdf$/i.test(p) ? isPdfBytes(b) : isImageBytes(b));

/** config / extRe / sniff(baytlar, yol) / headBytes / maxBytes: aynı yol kurallarıyla başka tür dosya okuyan modül için (electron/ipc/xrefs.cjs) */
function createImageStore({ fs = nodeFs, path = nodePath, platform = process.platform, userData, isTrusted = () => false, config = CONFIG, extRe = EXT_RE, sniff = isImageOrPdf, headBytes = 1024, maxBytes = MAX_BYTES }) {
  const cfgFile = () => path.join(typeof userData === 'function' ? userData() : userData, config);
  const strs = (a, n) => (Array.isArray(a) ? a.filter((s) => typeof s === 'string' && s && s.length <= 1024).slice(-n) : []);
  const load = () => { try { const j = JSON.parse(fs.readFileSync(cfgFile(), 'utf8')); return { dirs: strs(j.dirs, 20), nets: strs(j.nets, 50) }; } catch { return { dirs: [], nets: [] }; } };
  const save = (c) => { const f = cfgFile(); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify({ v: 1, ...c })); fs.renameSync(f + '.tmp', f); };
  const allowed = (p, host, c) => {
    const k = classify(p, platform);
    if (k !== 'unc') return k === 'local';
    const r = uncRoot(p);
    if (host && uncRoot(host) === r && isTrusted(host)) return true;
    const low = p.toLowerCase().replace(/\//g, '\\');
    return !/(^|\\)\.\.(\\|$)/.test(low) && [...c.nets, ...c.dirs.filter((d) => uncRoot(d))].some((d) => low.startsWith(d.toLowerCase().replace(/[\\/]*$/, '\\')));
  };
  // Windows'ta çizilen projede "Logo.PNG" yazıp dosyanın adı "logo.png" olabilir; Linux'ta ad harf büyüklüğüne duyarlıdır. Tam ad
  // yoksa klasörde yalnız harf büyüklüğü (ya da Unicode biçimi) farklı TEK ad aranır; birden çoksa belirsizdir, bulunamadı sayılır.
  const foldName = (s) => s.normalize('NFC').toLowerCase();
  async function lstatName(dir, name) {
    try { return { name, st: await fs.promises.lstat(path.join(dir, name)) }; } catch (e) {
      if (platform === 'win32' || e?.code !== 'ENOENT') throw e;
      const k = foldName(name), hit = (await fs.promises.readdir(dir)).filter((n) => foldName(n) === k);
      if (hit.length !== 1) throw e;
      return { name: hit[0], st: await fs.promises.lstat(path.join(dir, hit[0])) };
    }
  }
  /** Sembolik bağ / kavşakları ağa dokunmadan izler; izin verilmeyen hedefte null. → {real, renamed: diskteki ad harf büyüklüğünde farklı} */
  async function resolveLinks(p, host, c) {
    let cur = path.resolve(p), hops = 0, renamed = false;
    outer: for (;;) {
      if (!allowed(cur, host, c)) return null;
      const root = path.parse(cur).root, seg = cur.slice(root.length).split(/[\\/]+/).filter(Boolean);
      let at = root;
      for (let i = 0; i < seg.length; i++) {
        const { name, st } = await lstatName(at, seg[i]);
        if (name !== seg[i]) { renamed = true; seg[i] = name; }
        at = path.join(at, name);
        if (!st.isSymbolicLink()) continue;
        if (++hops > 32) return null;
        const to = (await fs.promises.readlink(at)).replace(/^\\\\\?\\(?=[a-z]:)/i, '').replace(/^\\\\\?\\UNC\\/i, '\\\\');
        cur = path.resolve(path.dirname(at), to, ...seg.slice(i + 1));
        continue outer;
      }
      return { real: renamed ? at : cur, renamed };
    }
  }
  async function readOne(p, host, c) {
    let r;
    try { r = await resolveLinks(p, host, c); } catch { return null; }
    if (!r) return { path: p, why: 'blocked' };
    const real = r.real;
    if (r.renamed) p = real;
    let fh = null;
    try {
      fh = await fs.promises.open(real, 'r');
      const st = await fh.stat();
      if (!st.isFile()) return null;
      if (st.size > maxBytes) return { path: p, why: 'big' };
      const head = Buffer.alloc(headBytes);
      const got = (await fh.read(head, 0, headBytes, 0)).bytesRead;
      if (!sniff(head.subarray(0, got), p)) return { path: p, why: 'bad' };
      const buf = Buffer.alloc(st.size);
      let n = 0;
      while (n < buf.length) { const { bytesRead } = await fh.read(buf, n, buf.length - n, n); if (!bytesRead) break; n += bytesRead; }
      return { path: p, bytes: new Uint8Array(buf.buffer, buf.byteOffset, n) };
    } catch (e) { return e && (e.code === 'ENOENT' || e.code === 'ENOTDIR') ? null : { path: p, why: 'bad' }; } finally { try { await fh?.close(); } catch { /* yok */ } }
  }
  return {
    async read({ paths, host = null }) {
      const c = load();
      let why = null;
      for (const p of paths) {
        if (!extRe.test(p)) { why ??= { path: p, why: 'blocked' }; continue; }
        if (platform !== 'win32' && /^[a-z]:[\\/]/i.test(p)) continue; // Windows'ta kaydedilmiş tam yol: burada yok; "ağ yolu, engellendi" denmez
        if (!allowed(p, host, c)) { why ??= { path: p, why: 'blocked' }; continue; }
        const r = await readOne(p, host, c);
        if (r?.bytes) return r;
        if (r) why ??= r;
      }
      return why;
    },
    /** Kullanıcının pencerede seçtiği dosya: ağdaysa klasörü bundan sonra okunabilir */
    async picked(p) {
      const c = load();
      if (classify(p, platform) === 'unc') { const d = path.dirname(p); if (!c.nets.includes(d)) { c.nets.push(d); c.nets = c.nets.slice(-50); save(c); } }
      return (await readOne(p, null, c)) || { path: p, why: 'bad' };
    },
    folders: () => load().dirs,
    addFolder(d) { const c = load(); if (!c.dirs.includes(d)) { c.dirs.push(d); c.dirs = c.dirs.slice(-20); save(c); } return c.dirs; },
    dropFolder({ dir }) { const c = load(); c.dirs = c.dirs.filter((x) => x !== dir); save(c); return c.dirs; },
  };
}

const PATH = { type: 'string', minLength: 1, maxLength: 1024 };
const SCHEMAS = {
  read: { type: 'object', required: ['paths'], props: { paths: { type: 'array', maxItems: 12, items: PATH }, host: { type: ['string', 'null'], maxLength: 1024 } } },
  pick: { type: 'object', props: { name: { type: ['string', 'null'], maxLength: 1024 }, kind: { type: 'string', enum: ['image', 'pdf', 'any'] } } },
  folders: { type: 'null' },
  addFolder: { type: 'null' },
  dropFolder: { type: 'object', required: ['dir'], props: { dir: PATH } },
};

module.exports = {
  ns: 'images', SCHEMAS, EXTS, classify, isImageBytes, createImageStore,
  register(ipc, ctx = {}) {
    const store = createImageStore({ userData: typeof ctx.userData === 'function' ? ctx.userData : () => ctx.app.getPath('userData'), isTrusted: ctx.isTrusted });
    const win = () => (typeof ctx.getWin === 'function' ? ctx.getWin() : null), dlg = () => ctx.dialog || require('electron').dialog;
    const handlers = {
      read: (p) => store.read(p),
      pick: async (p) => {
        const name = String(p?.name || '').split(/[\\/]/).pop();
        const kind = p?.kind || 'image', pdf = kind === 'pdf', filters = pdf ? [{ name: 'PDF', extensions: ['pdf'] }] : kind === 'any' ? [{ name: `${t('Resim')} / PDF`, extensions: [...EXTS, 'pdf'] }] : [{ name: t('Resim'), extensions: EXTS }];
        const title = pdf ? (name ? `PDF — ${name}` : 'PDF') : name ? t('Resim dosyasını seçin — {name}', { name }) : t('Resim dosyasını seçin');
        const r = await dlg().showOpenDialog(win(), { title, properties: ['openFile'], filters });
        return r.canceled || !r.filePaths?.[0] ? null : store.picked(r.filePaths[0]);
      },
      folders: () => store.folders(),
      addFolder: async () => {
        const r = await dlg().showOpenDialog(win(), { title: t('Resim arama klasörü'), properties: ['openDirectory'] });
        return r.canceled || !r.filePaths?.[0] ? null : store.addFolder(r.filePaths[0]);
      },
      dropFolder: (p) => store.dropFolder(p),
    };
    for (const m of Object.keys(SCHEMAS)) ipc.handle(m, SCHEMAS[m], (p) => handlers[m](p || {}));
    return store;
  },
};
