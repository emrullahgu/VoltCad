// Bütün uygulama üzerinde günlük işlemlerin süresi (gerçek main.js + ext modülleri + Skia tuvali; bkz. uygulama.mjs).
//   node tools/make_big_dxf.mjs <x.dxf> 200000 && node --max-old-space-size=9000 tools/perf/ayristir.mjs <x.dxf>
//   node --expose-gc --max-old-space-size=9000 tools/perf/olc.mjs <x.dxf.v8> [yalnız=düzenle,seç] [--json=çıktı]
// Sütunlar: "ilk" = olaydan sonraki ilk karenin bitişine kadar (kullanıcının beklediği süre), "toplam" = ardından gelen
// bütün kare ve zamanlayıcıların meşgul süresi, "en uzun" = ana iş parçacığını kesintisiz tutan en uzun tek iş.
import fs from 'node:fs';
import v8 from 'node:v8';
import { Session } from 'node:inspector/promises';
import { bootApp } from './uygulama.mjs';

const file = process.argv[2], only = (process.argv.find((a) => a.startsWith('yalnız=')) || '').slice(7).split(',').filter(Boolean);
const gc = globalThis.gc || (() => {});
const now = () => performance.now(), mb = () => { gc(); gc(); return Math.round(process.memoryUsage().heapUsed / 1048576); };
const realSetTimeout = globalThis.setTimeout, realImmediate = setImmediate;
const busy = { max: 0, sum: 0, on: false, list: [] };
const timed = (f, what) => function (...a) { if (!busy.on) return f.apply(this, a); const t = now(); try { return f.apply(this, a); } finally { const d = now() - t; busy.sum += d; if (d > busy.max) busy.max = d; if (d > 20) busy.list.push([Math.round(d), what]); } };
globalThis.setTimeout = (f, ms, ...a) => realSetTimeout(timed(f, 'zamanlayıcı ' + (new Error().stack.split('\n')[2] || '').trim().replace(/.*\/src\//, '').replace(/\)$/, '')), ms, ...a);
const A = await bootApp();
const { app, editor, renderer: r } = A;
const flush = () => { r.ctx.getImageData(0, 0, 1, 1); }; // Skia kaydını rasterle
const idle = (ms) => new Promise((k) => realSetTimeout(k, ms));
const rows = [];
// --profil: her adım için en çok süren işlevler (toplam süreye göre; yalnız src/ içindekiler)
const prof = process.argv.includes('--profil') ? new Session() : null;
if (prof) { prof.connect(); await prof.post('Profiler.enable'); await prof.post('Profiler.setSamplingInterval', { interval: 1000 }); }
function top(p, n = +process.env.PROF_N || 22) {
  const by = new Map(p.nodes.map((x) => [x.id, x])), self = new Map(), tot = new Map(), own = new Map();
  for (const x of p.nodes) for (const c of x.children || []) by.get(c).up = x;
  p.samples.forEach((id, i) => self.set(id, (self.get(id) || 0) + (p.timeDeltas[i] || 0)));
  const nm = (x) => `${x.callFrame.functionName || '·'} ${x.callFrame.url.split('/src/').pop().split('/').slice(-3).join('/')}:${x.callFrame.lineNumber + 1}`;
  for (const [id, t] of self) { let x = by.get(id); own.set(nm(x), (own.get(nm(x)) || 0) + t); const seen = new Set(); for (; x; x = x.up) { const k = nm(x); if (seen.has(k)) continue; seen.add(k); tot.set(k, (tot.get(k) || 0) + t); } }
  return [...tot].filter(([k]) => !/^\((root|program|idle)\)|perf\/(olc|uygulama)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `      ${(v / 1000).toFixed(0).padStart(6)} ms (öz ${((own.get(k) || 0) / 1000).toFixed(0)}) ${k}`).join('\n');
}
/** fn: kullanıcı olayı; ilk kare + sonraki işler ayrı ölçülür */
async function step(name, fn, { wait = 900, settle = true } = {}) {
  if (only.length && !only.some((o) => name.includes(o))) { fn(); A.settle(); await idle(5); return null; }
  busy.on = false; A.settle(); await idle(30); A.settle(); gc();
  Object.assign(busy, { on: true, max: 0, sum: 0, list: [] });
  if (prof) await prof.post('Profiler.start');
  const t = now();
  const ret = fn(); const tEv = now() - t;
  A.frame(); flush(); const first = now() - t;
  busy.max = Math.max(busy.max, first); busy.sum += first;
  if (settle) {
    const end = now() + wait;
    while (now() < end || A.raf.size) { if (A.raf.size) { const q = now(); A.frame(); flush(); const d = now() - q; busy.sum += d; busy.max = Math.max(busy.max, d); if (d > 20) busy.list.push([Math.round(d), 'kare']); } await new Promise((k) => realImmediate(k)); await idle(1); }
  }
  busy.on = false;
  const row = { ad: name, olay: +tEv.toFixed(1), ilk: +first.toFixed(1), toplam: +busy.sum.toFixed(1), enuzun: +busy.max.toFixed(1), işler: busy.list.slice(0, 6) };
  rows.push(row);
  console.log(`${name.padEnd(38)} olay ${String(row.olay).padStart(8)}  ilk ${String(row.ilk).padStart(8)}  toplam ${String(row.toplam).padStart(9)}  en uzun ${String(row.enuzun).padStart(8)} ms  ${row.işler.map((x) => x.join(' ')).join(' | ')}`);
  if (prof) console.log(top((await prof.post('Profiler.stop')).profile));
  return ret;
}
let db = v8.deserialize(fs.readFileSync(file));
const m0 = mb();
await step('aç: doc.load + arayüz + ilk çizim', () => {
  A.doc.load(db, 'a.dxf'); db = null;
  app.fileName = 'a.dxf'; app.filePath = 'C:/a.dxf';
  editor.currentLayer = '0'; r.zoomExtents(); app.onLayers(); app.onSelection();
}, { wait: 2500 });
const doc = A.doc;
console.log(`${doc.items.size} nesne; yığın +${mb() - m0} MB`);
rows.push({ ad: 'yığın MB', ilk: mb() - m0 });
const ev = (type, x, y, o = {}) => r.canvas.fire(type, { clientX: x, clientY: y, offsetX: x, offsetY: y, pointerId: 1, pointerType: 'mouse', button: 0, buttons: type === 'pointermove' ? 0 : 1, pageX: x, pageY: y, ...o });
const full = () => { r._full = true; r.request(); };
const home = { ...r.view };
for (const k of [1, 4, 16, 64]) { r.view = { ...home, s: home.s * k }; await step(`tam çizim x${k}`, full, { wait: 5 }); }
r.view = { ...home }; full(); A.settle();
await step('imleç gezdirme x1 (20 hareket)', () => { for (let i = 0; i < 20; i++) { ev('pointermove', 400 + i * 23, 300 + i * 7); A.frame(); } }, { wait: 300 });
await step('kaydırma x1 (10 kare)', () => { for (let i = 0; i < 10; i++) { r.panBy(7, 3); A.frame(); } }, { wait: 600 });
await step('tekerlek yakınlaştırma (5 kare)', () => { for (let i = 0; i < 5; i++) { r.zoomAt(800, 450, 1.2); A.frame(); } }, { wait: 600 });
r.view = { ...home }; full(); A.settle();
const click = (x, y) => { ev('pointermove', x, y); ev('pointerdown', x, y); ev('pointerup', x, y, { buttons: 0 }); };
const box = (x0, y0, x1, y1) => { click(x0, y0); ev('pointermove', x1, y1); click(x1, y1); };
await step('tıkla-seç x1', () => click(700, 420));
await step('Esc (seçimi bırak)', () => { editor.sel.clear(); editor.selectionChanged(); });
await step('pencere seçimi (çizimin ~¼\'i)', () => { const [x0, y1] = r.toWorld(400, 225), [x1, y0] = r.toWorld(1200, 675); for (const id of editor.boxSelect([x0, y0, x1, y1], false)) editor.sel.add(id); editor.selectionChanged(); });
console.log('  seçili', editor.sel.size);
await step('seçimi 100 mm taşı', () => { doc.transformIds('taşı', [...editor.sel], [1, 0, 0, 1, 100, 0]); });
await step('geri al (taşı)', () => editor.run('U'));
await step('Esc (seçimi bırak) 2', () => { editor.sel.clear(); editor.selectionChanged(); });
// komutla taşıma / kopyalama: temel nokta, imleçle sürükleme önizlemesi, ikinci nokta
const pick = () => { const [x0, y1] = r.toWorld(400, 225), [x1, y0] = r.toWorld(1200, 675); for (const id of editor.boxSelect([x0, y0, x1, y1], false)) editor.sel.add(id); editor.selectionChanged(); };
for (const c of ['MOVE', 'COPY', 'ROTATE']) {
  pick(); A.settle();
  await step(`${c}: başlat + temel nokta`, () => { editor.run(c); A.frame(); click(700, 420); });
  await step(`${c}: 10 sürükleme karesi`, () => { for (let i = 0; i < 10; i++) { ev('pointermove', 720 + i * 13, 430 + i * 5); A.frame(); } });
  await step(`${c}: ikinci nokta`, () => { click(900, 500); });
  editor.cancel(true); editor.cancel(true);
  await step(`${c}: geri al`, () => editor.run('U'));
  editor.sel.clear(); editor.selectionChanged(); A.settle();
}
pick(); A.settle();
await step('ERASE (çizimin ~¼\'i)', () => editor.run('ERASE'));
await step('ERASE: geri al', () => editor.run('U'));
await step('ZOOM genişletilmiş', () => r.zoomExtents());
r.view = { ...home }; full(); A.settle();
await step('Ctrl+A tümünü seç', () => editor.selectAll());
await step('Esc 3', () => { editor.sel.clear(); editor.selectionChanged(); });
const [ax, ay] = r.toWorld(700, 420);
let lineId;
await step('çizgi çiz (commit) x1', () => { [lineId] = doc.addEntities('Çizgi', [{ type: 'LINE', layer: '0', startPoint: { x: ax, y: ay, z: 0 }, endPoint: { x: ax + 9000, y: ay + 5000, z: 0 } }]); });
await step('çizgiyi sil', () => doc.deleteIds('Sil', [lineId]));
await step('geri al (sil)', () => editor.run('U'));
await step('yinele', () => editor.run('redo'));
r.view = { cx: ax, cy: ay, s: home.s * 64 }; full(); A.settle();
await step('çizgi çiz (commit) x64', () => { doc.addEntities('Çizgi', [{ type: 'LINE', layer: '0', startPoint: { x: ax, y: ay, z: 0 }, endPoint: { x: ax + 900, y: ay + 500, z: 0 } }]); });
await step('LINE komutu + 20 osnap hareketi x64', () => { editor.run('LINE'); ev('pointermove', 300, 300); click(300, 300); for (let i = 0; i < 20; i++) { ev('pointermove', 400 + i * 31, 300 + i * 11); A.frame(); } editor.cancel(true); });
r.view = { ...home }; full(); A.settle();
await step('LINE komutu + 20 osnap hareketi x1', () => { editor.run('LINE'); ev('pointermove', 300, 300); click(300, 300); for (let i = 0; i < 20; i++) { ev('pointermove', 400 + i * 31, 300 + i * 11); A.frame(); } editor.cancel(true); });
const LP = await import('../../src/ext/layerpalette.js');
await step('katman kapat', () => LP.setProps(['E-03'], { off: true }, 'k'));
await step('katman aç', () => LP.setProps(['E-03'], { off: false }, 'k'));
await step('katman rengi', () => LP.setProps(['E-04'], { color: '#ff0000' }, 'k'));
await step('katman kilitle', () => LP.setProps(['E-04'], { locked: true }, 'k'));
const { writeDxf2004 } = await import('../../src/dxf2004.js');
const { encodeVcad } = await import('../../src/vcadfile.js');
let bytes = 0;
await step('kaydet DXF 2004', () => { bytes = writeDxf2004(doc).length; }, { wait: 50 });
console.log('  ', bytes);
await step('kaydet .vcad', () => { bytes = encodeVcad(doc.toNative({})).data.length; }, { wait: 50 });
const { registry } = await import('../../src/ext-api.js');
const FT = registry.fileTabs;
if (FT) {
  const first = FT.active;
  await step('yeni sekme', () => document.querySelector('#emptyNew').onclick(), { wait: 800 });
  if (FT.active !== first) await step('sekmeye dön (büyük çizim)', () => FT.switchTo(first), { wait: 1500 });
}
console.log(`yığın sonu +${mb() - m0} MB`);
rows.push({ ad: 'yığın sonu MB', ilk: mb() - m0 });
const out = process.argv.find((a) => a.startsWith('--json='));
if (out) fs.writeFileSync(out.slice(7), JSON.stringify(rows, null, 1));
process.exit(0);
