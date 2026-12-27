// Ü4.3 (u4-plot): vektörel yazdırma — Electron ana süreç. Ayrıntı: docs/features/plot.md
// Oluşturucu (src/plot/devices.js): desktop.call('plot', yöntem, yük)
//   printers null                                         → [{name, displayName, isDefault, description}]
//   print    {svg, widthMm, heightMm, printer?, copies?, title?}  → {ok: true} | {ok: false, canceled: true} | hata
// SVG, src/plot/svg.js'nin ürettiği biçimde olmalıdır (betik / dış bağlantı reddedilir; gömülü resim yalnız src/raster/svgimage.js'nin data: biçiminde). Belge geçici
// klasöre yazılan HTML olarak gizli, betiksiz (javascript:false, sandbox) bir pencerede açılır ve kâğıt ölçüsü
// (pageSize, mikron) ile yazdırılır; yazıcı adı verilmişse sistem diyaloğu açılmaz (kullanıcı VoltCAD PLOT
// diyaloğunda seçti), verilmemişse işletim sistemi yazdırma diyaloğu gösterilir. Ağ erişimi YOK.
'use strict';
const nodePath = require('node:path');
const { t } = require('../i18n.cjs'); // çıkarıcı işareti: from 'i18n'

const MAX_SVG = 128 * 1024 * 1024;
const SVG_HEAD = '<svg xmlns="http://www.w3.org/2000/svg"';
const BAD = /<script|<foreignObject|\bon[a-z]+\s*=|href\s*=|<image|<iframe|url\((?!#c\d+\))/i;

/** src/raster/svgimage.js stripPlotImages ile aynı: bizim biçimimizdeki data: görüntüleri denetimden önce çıkarılır (Ü2.4) */
const IMG_HEAD = '<image width="1" height="1" preserveAspectRatio="none" transform="matrix(1 0 0 -1 0 1)" href="data:image/', IMG_TAIL = '"/>';
function stripImages(s) {
  let out = '', at = 0;
  for (;;) {
    const i = s.indexOf(IMG_HEAD, at);
    if (i < 0) return out + s.slice(at);
    const m = /^(png|jpeg);base64,/.exec(s.slice(i + IMG_HEAD.length, i + IMG_HEAD.length + 16)), b = m ? i + IMG_HEAD.length + m[0].length : -1, e = m ? s.indexOf('"', b) : -1;
    let ok = e > 0 && s.startsWith(IMG_TAIL, e);
    for (let k = b; ok && k < e; k += 65536) ok = /^[A-Za-z0-9+/=]*$/.test(s.slice(k, Math.min(e, k + 65536)));
    if (ok) { out += s.slice(at, i); at = e + IMG_TAIL.length; } else { out += s.slice(at, i + IMG_HEAD.length); at = i + IMG_HEAD.length; }
  }
}

const SCHEMAS = {
  printers: { type: 'null' },
  print: {
    type: 'object', maxBytes: MAX_SVG + 4096, required: ['svg', 'widthMm', 'heightMm'],
    props: {
      svg: { type: 'string', maxLength: MAX_SVG }, widthMm: { type: 'number', min: 10, max: 50000 }, heightMm: { type: 'number', min: 10, max: 50000 },
      printer: { type: ['string', 'null'], maxLength: 300 }, copies: { type: ['integer', 'null'], min: 1, max: 99 }, title: { type: ['string', 'null'], maxLength: 200 },
    },
  },
};

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fx = (v) => String(+(+v).toFixed(3));

/** Yazdırma isteğini doğrular; geçersizse Error fırlatır. Dönüş temizlenmiş istek. */
function validatePrint(p) {
  if (!p || typeof p !== 'object') throw new Error('plot: geçersiz istek');
  const svg = String(p.svg || '');
  if (!svg.startsWith(SVG_HEAD) || BAD.test(stripImages(svg))) throw new Error('plot: SVG kabul edilmedi');
  const w = +p.widthMm, h = +p.heightMm;
  if (!(w >= 10 && h >= 10 && w <= 50000 && h <= 50000)) throw new Error('plot: kâğıt ölçüsü geçersiz');
  const printer = typeof p.printer === 'string' && p.printer.trim() ? p.printer.replace(/[\u0000-\u001f]/g, '').slice(0, 300) : null;
  const copies = Number.isInteger(p.copies) && p.copies >= 1 && p.copies <= 99 ? p.copies : 1;
  const title = typeof p.title === 'string' ? p.title.replace(/[\u0000-\u001f]/g, ' ').slice(0, 200) : 'VoltCAD';
  return { svg, widthMm: w, heightMm: h, printer, copies, title };
}

/** Yazdırma HTML'i (CSP: betik yok, yalnız satır içi stil) */
function printDoc(req) {
  const w = fx(req.widthMm), h = fx(req.heightMm);
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><title>${escHtml(req.title)}</title>` +
    `<style>@page{size:${w}mm ${h}mm;margin:0}html,body{margin:0;padding:0;background:#fff}svg{display:block;width:${w}mm;height:${h}mm}</style></head><body>${req.svg}</body></html>`;
}

/** webContents.print seçenekleri (mikron) */
function printOptions(req) {
  const wm = Math.round(req.widthMm * 1000), hm = Math.round(req.heightMm * 1000);
  const o = { printBackground: true, copies: req.copies, margins: { marginType: 'none' }, landscape: wm > hm, pageSize: { width: Math.min(wm, hm), height: Math.max(wm, hm) } };
  if (req.printer) { o.silent = true; o.deviceName = req.printer; } else o.silent = false;
  return o;
}

/** Chromium'un yazdırma nedeni → ileti */
function printReason(reason) {
  const s = String(reason || '');
  if (/invalid printer|settings/i.test(s)) return t('Yazıcıya ulaşılamıyor ya da ayarları geçersiz. Yazıcının açık ve bağlı olduğunu denetleyin.');
  return t('Yazıcı işi kabul etmedi ({reason}). Yazıcının açık ve kâğıdının takılı olduğunu denetleyin ya da çizimi PDF olarak kaydedin.', { reason: s || '?' });
}
/**
 * HTML belgesini geçici dosyadan gizli, betiksiz pencerede açıp yazdırır; pencere ve geçici dosya her durumda kaldırılır
 * (açık kalan gizli pencere programın kapanmasını engellerdi).
 * → {ok: true} | {ok: false, canceled: true} (kullanıcı vazgeçti) | hata
 */
async function printHtmlFile({ BrowserWindow, fs, os, lock = () => {} }, html, options) {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'voltcad-plot-'));
  let pw = null;
  try {
    const file = nodePath.join(dir, 'plot.html');
    fs.writeFileSync(file, html, 'utf8');
    pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, spellcheck: false } });
    try { lock(pw.webContents); } catch { /* yok */ }
    await pw.loadFile(file);
    return await new Promise((resolve, reject) => {
      pw.once?.('closed', () => resolve({ ok: false, canceled: true })); // pencere yanıtsız kapandıysa iş asılı kalmaz
      pw.webContents.print(options, (ok, reason) => {
        if (ok) resolve({ ok: true });
        else if (/cancel/i.test(String(reason || ''))) resolve({ ok: false, canceled: true });
        else reject(new Error(printReason(reason)));
      });
    });
  } finally {
    try { pw?.close(); } catch { /* yok */ }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* yok */ }
  }
}

function createPlotService({ BrowserWindow, fs, os, lock = () => {}, getWin = () => null }) {
  return {
    async printers() {
      const w = getWin();
      if (!w || !w.webContents || typeof w.webContents.getPrintersAsync !== 'function') return [];
      const list = await w.webContents.getPrintersAsync();
      return (list || []).slice(0, 200).map((p) => ({ name: String(p.name || ''), displayName: String(p.displayName || p.name || ''), isDefault: !!p.isDefault, description: String(p.description || '') }));
    },
    async print(p) {
      const req = validatePrint(p);
      return printHtmlFile({ BrowserWindow, fs, os, lock }, printDoc(req), printOptions(req));
    },
  };
}

module.exports = {
  ns: 'plot',
  SCHEMAS, validatePrint, printDoc, printOptions, printHtmlFile, createPlotService,
  register(ipc, ctx = {}) {
    const electron = ctx.BrowserWindow ? null : require('electron');
    let lock = () => {};
    try { lock = require('../security.cjs').lockWebContents; } catch { /* yok */ }
    const svc = createPlotService({ BrowserWindow: ctx.BrowserWindow || electron.BrowserWindow, fs: require('node:fs'), os: require('node:os'), lock, getWin: ctx.getWin || (() => null) });
    ipc.handle('printers', SCHEMAS.printers, () => svc.printers());
    ipc.handle('print', SCHEMAS.print, (p) => svc.print(p));
    return svc;
  },
};
