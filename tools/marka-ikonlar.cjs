// VoltCad simgelerini SVG kaynaklarından üretir (Chromium çizer; ek bağımlılık yok).
//   npx electron tools/marka-ikonlar.cjs
// Kaynak: build/marka/simge.svg (yazılı), build/marka/simge-dolu.svg (tam taşan), public/favicon.svg (yazısız küçük boy).
// 48 px ve altında yazı okunmaz: .ico içinde bu boylar yazısız simgeden gelir.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const ROOT = path.resolve(__dirname, '..');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'voltcad-marka-'))); // gerçek profile dokunma

const FULL = 'build/marka/simge.svg', BLEED = 'build/marka/simge-dolu.svg', SMALL = 'public/favicon.svg';
const PNGS = [
  ['build/icon.png', FULL, 1024], ['public/icon-512.png', FULL, 512],
  ['public/icons/icon-192.png', FULL, 192], ['public/icons/icon-512.png', FULL, 512],
  ['public/icons/maskable-512.png', BLEED, 512, true], ['public/icons/apple-touch-icon-180.png', BLEED, 180, true],
];
const ICO = [[16, SMALL], [20, SMALL], [24, SMALL], [32, SMALL], [40, SMALL], [48, SMALL], [64, FULL], [128, FULL], [256, FULL]];

// Linux simge teması (hicolor) 512 pikselden büyük klasörü tanımaz: tek 1024'lük simge menüde görünmezdi. electron-builder klasördeki her boyu kurar.
const LINUX = [16, 24, 32, 48, 64, 128, 256];

function ico(list) {
  const head = Buffer.alloc(6 + 16 * list.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(list.length, 4);
  let off = head.length;
  list.forEach(({ size, png }, i) => {
    const o = 6 + 16 * i;
    head[o] = size & 255; head[o + 1] = size & 255; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(png.length, o + 8); head.writeUInt32LE(off, o + 12); off += png.length;
  });
  return Buffer.concat([head, ...list.map((x) => x.png)]);
}

app.whenReady().then(async () => {
  const { encodePng } = await import('./png.mjs');
  const w = new BrowserWindow({ show: false });
  await w.loadURL('data:text/html,<meta charset=utf-8>');
  const draw = async (svg, size, opaque) => {
    const src = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(ROOT, svg)).toString('base64');
    const b64 = await w.webContents.executeJavaScript(`(async () => {
      const i = new Image(); i.src = ${JSON.stringify(src)}; await i.decode();
      const c = document.createElement('canvas'); c.width = c.height = ${size};
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(i, 0, 0, ${size}, ${size});
      const d = x.getImageData(0, 0, ${size}, ${size}).data; let s = '';
      for (let k = 0; k < d.length; k += 8192) s += String.fromCharCode(...d.subarray(k, k + 8192));
      return btoa(s); })()`);
    return encodePng(size, Buffer.from(b64, 'base64'), !!opaque);
  };
  for (const [out, svg, size, opaque] of PNGS) { const p = await draw(svg, size, opaque); fs.writeFileSync(path.join(ROOT, out), p); console.log(out, size, p.length); }
  const list = []; for (const [size, svg] of ICO) list.push({ size, png: await draw(svg, size) });
  fs.writeFileSync(path.join(ROOT, 'build/icon.ico'), ico(list)); console.log('build/icon.ico', list.length);
  fs.mkdirSync(path.join(ROOT, 'build/icons'), { recursive: true });
  for (const { size, png } of list) if (LINUX.includes(size)) fs.writeFileSync(path.join(ROOT, `build/icons/${size}x${size}.png`), png);
  fs.copyFileSync(path.join(ROOT, 'public/icon-512.png'), path.join(ROOT, 'build/icons/512x512.png')); console.log('build/icons', LINUX.length + 1);
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
