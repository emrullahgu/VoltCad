// Büyük dosya performansı — tarayıcı ölçümü (Playwright + Chromium, performance API).
// Önce: npx vite build && (npx vite preview --port 4520 --strictPort &)
// Kullanım:
//   node tools/perf-browser.cjs <dosya.dxf|dwg> [--port 4520] [--out /tmp/perf] [--trace] [--profile] [--shot ad.png] [--reps 3]
// Ölçülenler: açılış (ayrıştırma işçisi + doc.load), ilk tam çizim, farklı yakınlıklarda tam
// yeniden çizim, kaydırma/yakınlaştırma kare süreleri, JS yığını (CDP Runtime.getHeapUsage).
// --trace: Chrome izleme dosyası (DevTools > Performance ile açılır); --profile: ana iş parçacığı
// CPU profili (.cpuprofile). --shot: yalnız tümünü göster ekran görüntüsü (piksel karşılaştırması için).
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const flag = (k) => args.includes(k);
const file = args.find((a) => !a.startsWith('--') && !/^\d+$/.test(a) && a !== opt('--out') && a !== opt('--shot')) || '/tmp/voltcad-big.dxf';
const port = +opt('--port', 4520);
const out = opt('--out', '/tmp');
const shot = opt('--shot', null);
const reps = +opt('--reps', 3);
const W = +opt('--w', 1600), H = +opt('--h', 900);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN; };
const p95 = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(0.95 * s.length))] : NaN; };
const f1 = (v) => (Number.isFinite(v) ? v.toFixed(1) : '-');

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, serviceWorkers: 'block', deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const data = fs.readFileSync(file);
  const name = path.basename(file);
  await page.route('**/__perf__/**', (route) => route.fulfill({ status: 200, body: data, contentType: 'application/octet-stream' }));
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(() => window.voltcad?.renderer);
  const cdp = await ctx.newCDPSession(page);
  const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); return (await cdp.send('Runtime.getHeapUsage')).usedSize; };
  const heap0 = await heap();

  // çizim süresi kaydı (renderer.draw sarmalanır)
  await page.evaluate(() => {
    const r = window.voltcad.renderer;
    const orig = r.draw.bind(r);
    window.__draws = [];
    r.draw = function () { const t = performance.now(); orig(); window.__draws.push({ t, ms: performance.now() - t, full: this.lastFullMs, fast: this.cacheView && (performance.now() < this._interactUntil) }); };
    const d = window.voltcad.doc, load = d.load.bind(d);
    d.load = function (...a) { const t = performance.now(); load(...a); window.__loadMs = performance.now() - t; window.__loadStart = t; };
  });
  if (flag('--trace')) await browser.startTracing(page, { path: path.join(out, 'perf-trace.json'), screenshots: false });
  if (flag('--profile')) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start'); }

  const open = await page.evaluate(async (nm) => {
    const v = window.voltcad;
    const t0 = performance.now();
    const buf = await (await fetch('__perf__/' + nm)).arrayBuffer();
    const tFetch = performance.now() - t0;
    window.__draws.length = 0;
    const t1 = performance.now();
    await v.openBuffer(nm, buf);
    const tOpen = performance.now() - t1;
    // ilk tam çizim (zoomExtents → requestAnimationFrame)
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const first = window.__draws.find((d) => d.t > window.__loadStart) || window.__draws[0];
    return { tFetch, tOpen, load: window.__loadMs, parse: window.__loadStart - t1, firstDraw: first?.ms, firstFull: v.renderer.lastFullMs,
      total: (first ? first.t + first.ms : performance.now()) - t1, items: v.doc.items.size };
  }, name);
  if (flag('--profile')) {
    const { profile } = await cdp.send('Profiler.stop');
    fs.writeFileSync(path.join(out, 'perf-load.cpuprofile'), JSON.stringify(profile));
  }
  const heap1 = await heap();

  if (shot) {
    // yalnız tuval içeriği (DOM bildirimleri hariç): tümünü göster, x4 ve x16 yakınlık (merkez)
    await page.waitForTimeout(400);
    const urls = await page.evaluate(async () => {
      const r = window.voltcad.renderer;
      const frame = () => new Promise((res) => requestAnimationFrame(() => res()));
      r.hover = null; r.overlay = null;
      r.zoomExtents(); await frame(); await frame();
      const base = { ...r.view }, outs = [];
      for (const k of [1, 4, 16]) {
        r.view = { cx: base.cx, cy: base.cy, s: base.s * k }; r._interactUntil = 0; r.request(); await frame(); await frame();
        outs.push(r.canvas.toDataURL('image/png'));
      }
      return outs;
    });
    const shots = urls.map((u, i) => { const f = shot.replace(/\.png$/, '') + `-x${[1, 4, 16][i]}.png`; fs.writeFileSync(f, Buffer.from(u.split(',')[1], 'base64')); return f; });
    console.log(JSON.stringify({ file: name, items: open.items, shots, errors }));
    await browser.close();
    process.exit(errors.length ? 1 : 0);
  }

  // tam yeniden çizim: farklı yakınlık düzeyleri (tümünü göster, x4, x16, x64)
  if (flag('--profile')) { await cdp.send('Profiler.start'); }
  const zoom = await page.evaluate(async (reps) => {
    const r = window.voltcad.renderer;
    r.zoomExtents();
    const base = { ...r.view };
    const frame = () => new Promise((res) => requestAnimationFrame(() => res()));
    const res = {};
    for (const k of [1, 4, 16, 64]) {
      // ms: draw() + tuval geri okuma (raster dahil duvar saati); js: yalnız drawTo (renderer.lastFullMs)
      const ms = [], js = [];
      for (let i = 0; i < reps; i++) {
        await frame();
        r.view = { cx: base.cx + (i * 3) / base.s, cy: base.cy, s: base.s * k };
        r._interactUntil = 0; r._full = true;
        const t = performance.now();
        r.draw(); r.ctx.getImageData(0, 0, 1, 1);
        ms.push(performance.now() - t); js.push(r.lastFullMs);
      }
      res['x' + k] = { ms, js };
    }
    r.view = base; r.request(); await frame();
    return res;
  }, reps);
  if (flag('--profile')) {
    const { profile } = await cdp.send('Profiler.stop');
    fs.writeFileSync(path.join(out, 'perf-draw.cpuprofile'), JSON.stringify(profile));
  }

  // kaydırma / yakınlaştırma etkileşimi: kare başına süre (hızlı yol + duruşta tam çizim)
  const inter = await page.evaluate(async () => {
    const r = window.voltcad.renderer;
    const frame = () => new Promise((res) => requestAnimationFrame(() => res()));
    const run = async (step, n) => {
      window.__draws.length = 0;
      const gaps = [];
      let last = performance.now();
      for (let i = 0; i < n; i++) { step(i); await frame(); const now = performance.now(); gaps.push(now - last); last = now; }
      const during = window.__draws.map((d) => d.ms);
      await new Promise((res) => setTimeout(res, 400)); await frame(); await frame();
      const idle = window.__draws.length ? window.__draws[window.__draws.length - 1].ms : NaN; // duruştaki tam çizim (draw() duvar saati)
      return { during, gaps, idle };
    };
    r.zoomExtents(); await frame(); await frame();
    const pan = await run(() => r.panBy(8, 3), 60);
    const zin = await run(() => r.zoomAt(r.W / 2 + 40, r.H / 2 - 20, 1.08), 30);
    const zout = await run(() => r.zoomAt(r.W / 2 - 40, r.H / 2 + 20, 1 / 1.08), 30);
    return { pan, zin, zout };
  });
  // seçim değişimi (özellik paneli yenilenir) ve fare altı isabet testi
  const ui = await page.evaluate(() => {
    const { editor, doc, renderer: r } = window.voltcad;
    r.zoomExtents();
    const sel = [];
    for (let i = 0; i < 5; i++) {
      const id = doc.order[(i * 7919) % doc.order.length];
      let t = performance.now(); editor.sel.clear(); editor.sel.add(id); editor.selectionChanged(); sel.push(performance.now() - t);
      t = performance.now(); editor.sel.clear(); editor.selectionChanged(); sel.push(performance.now() - t);
    }
    const ext = doc.extents(), tol = 5 / r.view.s;
    const t = performance.now();
    for (let i = 0; i < 200; i++) editor.hitTest(ext[0] + ((i * 7919) % 1000) / 1000 * (ext[2] - ext[0]), ext[1] + ((i * 104729) % 1000) / 1000 * (ext[3] - ext[1]), tol);
    return { sel, hit: (performance.now() - t) / 200 };
  });
  const heap2 = await heap();
  await page.screenshot({ path: path.join(out, 'perf-big.png') });
  if (flag('--trace')) await browser.stopTracing();

  const mb = (b) => (b / 1048576).toFixed(0);
  console.log(`dosya: ${name} (${(data.length / 1048576).toFixed(1)} MB), ${open.items} öğe`);
  console.log(`açılış: toplam ${f1(open.total)} ms = ayrıştırma (işçi + aktarım) ${f1(open.parse)} ms + doc.load ${f1(open.load)} ms + ilk çizim ${f1(open.firstDraw)} ms (tam çizim ${f1(open.firstFull)} ms)`);
  for (const [k, v] of Object.entries(zoom)) console.log(`tam çizim ${k}: medyan ${f1(med(v.ms))} ms (raster dahil) [${v.ms.map(f1).join(', ')}]; drawTo (JS) medyan ${f1(med(v.js))} ms`);
  for (const [k, v] of Object.entries(inter)) console.log(`${k}: kare (çizim) medyan ${f1(med(v.during))} ms, p95 ${f1(p95(v.during))} ms; kare aralığı medyan ${f1(med(v.gaps))} ms, p95 ${f1(p95(v.gaps))} ms; duruşta tam çizim ${f1(v.idle)} ms`);
  console.log(`özellik paneli: 1 nesne seçme medyan ${f1(med(ui.sel.filter((_, i) => i % 2 === 0)))} ms, seçimi kaldırma (çizim bilgisi + extents) medyan ${f1(med(ui.sel.filter((_, i) => i % 2)))} ms; isabet testi (tümünü göster, 5 px): ${ui.hit.toFixed(2)} ms`);
  console.log(`JS yığını: başlangıç ${mb(heap0)} MB, açılış sonrası ${mb(heap1)} MB (+${mb(heap1 - heap0)}), etkileşim sonrası ${mb(heap2)} MB`);
  console.log(`pageerror: ${errors.length}${errors.length ? ' — ' + errors.join(' | ') : ''}`);
  fs.writeFileSync(path.join(out, 'perf-result.json'), JSON.stringify({ file: name, open, zoom, inter: Object.fromEntries(Object.entries(inter).map(([k, v]) => [k, { med: med(v.during), p95: p95(v.during), gapMed: med(v.gaps), gapP95: p95(v.gaps), idle: v.idle }])), ui, heap: { heap0, heap1, heap2 }, errors }, null, 1));
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
