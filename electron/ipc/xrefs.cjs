// Çizimin başvurduğu dış referans dosyaları (DWG / DXF; yalnız okuma). Ayrıntı: docs/features/xref.md
// Yol çizim dosyasından gelir, yani GÜVENİLMEZ. Yol kuralları resimlerle aynıdır (electron/ipc/images.cjs): yalnız mutlak yerel
// yol, .dwg / .dxf uzantısı ve DWG / DXF içerik imzası; URL, aygıt adı, \\?\ reddedilir; ağ yolu (UNC) yalnız ana çizim aynı
// paylaşımdaysa ya da kullanıcı o klasörü seçtiyse. Okunan yol yazma için GÜVENİLİR sayılmaz (main.cjs trust listesi değişmez).
// Yöntemler (desktop.call('xrefs', yöntem, yük)):
//   read       {paths: [..12], host} → {path, bytes} | {path, why: 'blocked'|'big'|'bad'} | null (bulunamadı)
//   folders    null                  → [klasör]   (arama klasörleri)
//   addFolder  null                  → [klasör] | null (vazgeçildi)
//   dropFolder {dir}                 → [klasör]
//   find       {names: [..200]}      → {files: {ad (küçük harf): [yol]}, full: tarama sınırına takıldı mı}  (yalnız arama klasörlerinde)
'use strict';
const nodePath = require('node:path');
const nodeFs = require('node:fs');
const { t } = require('../i18n.cjs');
const { createImageStore } = require('./images.cjs');

const EXT_RE = /\.(dwg|dxf)$/i;
const HEAD = 4096;
const FIND = { depth: 8, entries: 60000, ms: 15000, hits: 20 };

/** DWG ("AC10xx"), ikili DXF ya da metin DXF ("0 / SECTION", başta 999 açıklamaları olabilir) */
function isDrawingBytes(b) {
  if (!b || b.length < 6) return false;
  const a = b.toString('latin1');
  if (/^AC[0-9]{4}|^AC1\.|^AC2\.|^AutoCAD Binary DXF/.test(a)) return true;
  return /^(\xef\xbb\xbf)?\s*(999[ \t]*\r?[\r\n]|0[ \t]*\r?[\r\n]\s*SECTION)/i.test(a);
}

function createXrefStore({ fs = nodeFs, path = nodePath, now = Date.now, ...o }) {
  const store = createImageStore({ fs, path, ...o, config: 'xrefs.json', extRe: EXT_RE, sniff: isDrawingBytes, headBytes: HEAD, maxBytes: 512 * 1024 * 1024 });
  return {
    read: store.read, folders: store.folders, addFolder: store.addFolder, dropFolder: store.dropFolder,
    /** Arama klasörlerini alt klasörleriyle tarar (sembolik bağ / kavşak izlenmez) */
    async find({ names }) {
      const files = {}, want = new Set(names.map((n) => String(n).normalize('NFC').toLowerCase())), t0 = now();
      let left = FIND.entries, full = false;
      const seen = new Set();
      const walk = async (dir, depth) => {
        if (full || seen.has(dir)) return;
        seen.add(dir);
        let list;
        try { list = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
        const subs = [];
        for (const e of list) {
          if (--left < 0 || now() - t0 > FIND.ms) { full = true; return; }
          if (e.isDirectory()) subs.push(path.join(dir, e.name));
          else if (e.isFile()) { const k = e.name.normalize('NFC').toLowerCase(); if (want.has(k) && EXT_RE.test(k) && (files[k] ||= []).length < FIND.hits) files[k].push(path.join(dir, e.name)); }
        }
        if (depth < FIND.depth) for (const s of subs) await walk(s, depth + 1);
      };
      for (const d of store.folders()) await walk(d, 0);
      return { files, full };
    },
  };
}

const PATH = { type: 'string', minLength: 1, maxLength: 1024 };
const SCHEMAS = {
  read: { type: 'object', required: ['paths'], props: { paths: { type: 'array', maxItems: 12, items: PATH }, host: { type: ['string', 'null'], maxLength: 1024 } } },
  folders: { type: 'null' },
  addFolder: { type: 'null' },
  dropFolder: { type: 'object', required: ['dir'], props: { dir: PATH } },
  find: { type: 'object', required: ['names'], props: { names: { type: 'array', maxItems: 200, items: { type: 'string', minLength: 1, maxLength: 260 } } } },
};

module.exports = {
  ns: 'xrefs', SCHEMAS, isDrawingBytes, createXrefStore,
  register(ipc, ctx = {}) {
    const store = createXrefStore({ userData: typeof ctx.userData === 'function' ? ctx.userData : () => ctx.app.getPath('userData'), isTrusted: ctx.isTrusted });
    const handlers = {
      read: (p) => store.read(p),
      folders: () => store.folders(),
      addFolder: async () => {
        const r = await (ctx.dialog || require('electron').dialog).showOpenDialog(typeof ctx.getWin === 'function' ? ctx.getWin() : null, { title: t('Dış referans arama klasörü'), properties: ['openDirectory'] });
        return r.canceled || !r.filePaths?.[0] ? null : store.addFolder(r.filePaths[0]);
      },
      dropFolder: (p) => store.dropFolder(p),
      find: (p) => store.find(p),
    };
    for (const m of Object.keys(SCHEMAS)) ipc.handle(m, SCHEMAS[m], (p) => handlers[m](p || {}));
    return store;
  },
};
