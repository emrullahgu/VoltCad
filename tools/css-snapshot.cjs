// Düzen anlık görüntüsü ve farkı (dokunmatik-kabuk; masaüstü değişmezliği kanıtı). Ayrıntı: docs/features/touch-shell.md
//
// 1) Anlık görüntü (Electron, ekran dışı çizim; gerçek profile DOKUNMAZ — --user-data-dir zorunlu):
//    npx vite build
//    npx electron tools/css-snapshot.cjs --dist dist --out snap-branch.json --user-data-dir=<çalışma ağacı içinde boş klasör> [--sizes 1280x800,768x1024]
//    (karşılaştırma için aynısını main derlemesinin dist klasörüyle çalıştırın → snap-main.json)
// 2) Fark (düz node):
//    node tools/css-snapshot.cjs --diff snap-main.json snap-branch.json
//    Çıkış kodu: 0 fark yok, 1 fark var.
//
// Her boyutta görünür öğelerin konum/boyutu ve seçili hesaplanmış stilleri kaydedilir. Ağ: yalnız 127.0.0.1'deki
// geçici statik sunucu (dist klasörü); dış ağa çıkış yok.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const opt = (k, d) => {
  const eq = args.find((a) => a.startsWith(k + '='));
  if (eq) return eq.slice(k.length + 1);
  const i = args.indexOf(k);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d;
};

const PROPS = ['display', 'position', 'top', 'right', 'bottom', 'left', 'width', 'height', 'transform', 'font-size',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'margin-top', 'margin-bottom',
  'grid-template-columns', 'flex-direction', 'z-index', 'visibility', 'color', 'background-color',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'min-height', 'min-width'];

// ------------------------------------------------------------------ fark kipi (node)
if (args.includes('--diff')) {
  const [a, b] = args.filter((x) => x !== '--diff');
  const A = JSON.parse(fs.readFileSync(a, 'utf8')), B = JSON.parse(fs.readFileSync(b, 'utf8'));
  let n = 0;
  for (const size of new Set([...Object.keys(A), ...Object.keys(B)])) {
    const ea = A[size] || {}, eb = B[size] || {};
    const lines = [];
    for (const key of new Set([...Object.keys(ea), ...Object.keys(eb)])) {
      if (!ea[key]) { lines.push(`  + ${key}`); continue; }
      if (!eb[key]) { lines.push(`  - ${key}`); continue; }
      for (const p of new Set([...Object.keys(ea[key]), ...Object.keys(eb[key])])) {
        if (ea[key][p] !== eb[key][p]) lines.push(`  ~ ${key} ${p}: ${ea[key][p]} → ${eb[key][p]}`);
      }
    }
    console.log(`${size}: ${Object.keys(ea).length} / ${Object.keys(eb).length} öğe, ${lines.length} fark`);
    for (const l of lines.slice(0, 200)) console.log(l);
    n += lines.length;
  }
  process.exit(n ? 1 : 0);
}

// ------------------------------------------------------------------ anlık görüntü kipi (Electron)
const { app, BrowserWindow } = require('electron');
const http = require('node:http');

const userData = opt('--user-data-dir');
if (!userData) { console.error('--user-data-dir=<klasör> zorunlu (gerçek profile dokunulmaz)'); process.exit(2); }
fs.mkdirSync(userData, { recursive: true });
app.setPath('userData', path.resolve(userData));
app.setPath('sessionData', path.resolve(userData));
const dist = path.resolve(opt('--dist', 'dist'));
const out = path.resolve(opt('--out', 'css-snapshot.json'));
const sizes = opt('--sizes', '1280x800,768x1024').split(',').map((s) => s.split('x').map(Number));

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      if (process.env.SNAP_DEBUG) console.log(req.method, req.url);
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const f = path.join(dist, path.normalize(p));
      if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store', Connection: 'close' });
      fs.createReadStream(f).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

const DUMP = (props) => `(() => {
  const P = ${JSON.stringify(props)};
  const key = (el) => { const parts = []; for (let e = el; e && e !== document.body; e = e.parentElement) {
    const i = e.parentElement ? [...e.parentElement.children].filter((c) => c.tagName === e.tagName).indexOf(e) : 0; // aynı etiketli kardeşler arasında sıra
    parts.unshift(e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + ':' + i); } return parts.join('>'); };
  const out = {};
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none') continue;
    const o = { x: r.x.toFixed(1), y: r.y.toFixed(1), w: r.width.toFixed(1), h: r.height.toFixed(1) };
    for (const p of P) o[p] = cs.getPropertyValue(p);
    out[key(el)] = o;
  }
  return out;
})()`;

app.on('window-all-closed', () => {}); // boyutlar arasında pencere kapanınca uygulama çıkmasın
app.whenReady().then(main).catch((e) => { console.error(e); app.exit(1); });

async function main() {
  const srv = await serve();
  const url = `http://127.0.0.1:${srv.address().port}/index.html`;
  const result = {};
  for (const [w, h] of sizes) {
    const win = new BrowserWindow({ show: false, width: w, height: h, useContentSize: true, webPreferences: { offscreen: true, partition: `snap-${w}x${h}` } });
    // her boyut ayrı bellek içi oturum: hizmet çalışanı ve depolama bir öncekinden taşınmaz
    win.setContentSize(w, h);
    await win.loadURL(url);
    await win.webContents.executeJavaScript(`new Promise((ok) => { const t0 = Date.now(); (function f() {
      if (window.voltcad?.renderer || Date.now() - t0 > 15000) ok(); else setTimeout(f, 100); })(); })`);
    await new Promise((r) => setTimeout(r, 800)); // ilk çizim, ResizeObserver, yazı tipleri
    const vp = await win.webContents.executeJavaScript('[innerWidth, innerHeight]');
    result[`${w}x${h}`] = await win.webContents.executeJavaScript(DUMP(PROPS));
    console.log(`${w}x${h} (iç ${vp[0]}x${vp[1]}): ${Object.keys(result[`${w}x${h}`]).length} öğe`);
    win.destroy();
  }
  fs.writeFileSync(out, JSON.stringify(result, null, 1));
  console.log('yazıldı:', out);
  srv.close();
  app.quit();
}
