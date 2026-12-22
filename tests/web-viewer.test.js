// Ü6.6 ücretsiz web görüntüleyici (src/viewer/*, src/ext/reviewprint.js, vite.config.viewer.js;
// docs/features/web-goruntuleyici.md). Kabul: görüntüleyici paketi düzenleme eklentilerini içermez, içerdiği her
// düzenleme komutu kilitli inceleme modunda reddedilir; CSP dar ve barındırma örnekleriyle aynı; analitik yok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  VIEWER_EXCLUDED_EXT, DROPPABLE_HOOKS, VIEWER_OPEN_EXT, EXT_GLOB_SOURCE, viewerGlobPatterns, rewriteExtGlob, extFileOf,
  bundleViolations, viewerWebManifest,
} from '../src/viewer/manifest.js';
import { VIEWER_CSP, cspString, securityHeaders, HSTS_VALUE, injectCsp, CSP_PLACEHOLDER } from '../src/viewer/csp.js';
import { safeHttpsUrl, safeDomain, VIEWER_CONFIG, placeholdersInUse, DOMAIN_PLACEHOLDER } from '../src/viewer/config.js';
import { removeEmbindCodegen, codegenViolations, jsInvokerFactory, emvalInvoker } from '../src/viewer/noeval.js';
import { registry, setHost, getSysvar, setSysvar } from '../src/ext-api.js';
import { classifyCommand } from '../src/review/mode.js';
import { COMMANDS } from '../src/editor.js';
import { CadDocument } from '../src/document.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const EXT_DIR = path.join(ROOT, 'src/ext');
const ALL_EXT = fs.readdirSync(EXT_DIR).filter((f) => f.endsWith('.js')).sort();
const EXCLUDED = new Set(VIEWER_EXCLUDED_EXT);
const KEPT = ALL_EXT.filter((f) => !EXCLUDED.has(f));

// ---- kayıt defteri farkı: önce paketteki eklentiler, sonra dışlananlar ----
const names = () => new Set([...Object.values(registry.commands), ...Object.keys(registry.actions), ...Object.keys(registry.tools)]);
function sizes() {
  const o = {};
  for (const [k, v] of Object.entries(registry)) {
    if (Array.isArray(v)) o[k] = v.length;
    else if (v instanceof Map || v instanceof Set) o[k] = v.size;
    else if (v && typeof v === 'object') o[k] = Object.keys(v).length;
    else o[k] = v;
  }
  return o;
}
for (const f of KEPT) await import(new URL(f, new URL('../src/ext/', import.meta.url)));
await import('../src/viewer/app.js');
const keptNames = new Set([...names(), ...Object.values(COMMANDS)]);
const keptSizes = sizes();
const keptSysvars = new Set(Object.keys(registry.sysvars));
const excludedFrom = {};
for (const f of VIEWER_EXCLUDED_EXT) {
  const before = names(), sv = new Set(Object.keys(registry.sysvars)), s0 = sizes();
  await import(new URL(f, new URL('../src/ext/', import.meta.url)));
  const s1 = sizes();
  excludedFrom[f] = {
    names: [...names()].filter((n) => !before.has(n)),
    hooks: Object.keys(s1).filter((k) => s1[k] !== s0[k]),
    sysvars: [...Object.keys(registry.sysvars)].filter((n) => !sv.has(n)),
  };
}

test('dışlanan her eklenti var, alfabetik ve yinelenmiyor; görüntüleme eklentileri pakette', () => {
  for (const f of VIEWER_EXCLUDED_EXT) assert.ok(ALL_EXT.includes(f), `src/ext/${f} yok`);
  assert.equal(new Set(VIEWER_EXCLUDED_EXT).size, VIEWER_EXCLUDED_EXT.length);
  assert.ok(VIEWER_EXCLUDED_EXT.length >= 40, 'düzenleme / hesap eklentilerinin çoğu dışlanmalı');
  // görüntülemeyi ya da açmayı etkileyen ve görüntüleyici komutlarını taşıyan modüller kalmalı
  for (const f of ['review.js', 'reviewprint.js', 'pdfimport2.js', 'hatch2.js', 'annot.js', 'xref.js', 'acis3d.js',
    'solid3d.js', 'layerstates.js', 'viewcube.js', 'touchgest.js', 'osnap.js', 'language.js', 'pwafiles.js'])
    assert.ok(!EXCLUDED.has(f), `${f} pakette kalmalı`);
});

test('dışlanan eklentilerin kaydettiği her komut inceleme modunda yasak; görüntüleyici komutları pakette', () => {
  for (const [f, r] of Object.entries(excludedFrom)) {
    for (const n of r.names) assert.equal(classifyCommand(n), 'deny', `${f}: ${n} izinli bir komut — dışlanamaz`);
    assert.ok(r.names.length > 0 || r.hooks.length > 0, `${f} hiçbir şey kaydetmiyor: dışlamak anlamsız`);
  }
  for (const n of ['zoom', 'zoomext', 'pan', 'dist', 'area', 'list', 'idpoint', 'view3d', 'navvcube', 'measuregeom',
    'reviewmode', 'reviewpdf', 'reviewprint', 'reviewpublish', 'osnapdlg', 'compare'])
    assert.ok(keptNames.has(n), `görüntüleyicide ${n} olmalı`);
  // izinli komutların hiçbiri dışlanan modülde değil
  const allowed = [...names()].filter((n) => classifyCommand(n) === 'allow');
  for (const n of allowed) assert.ok(keptNames.has(n), `izinli komut ${n} yalnız dışlanan modülde`);
});

test('dışlanan eklentiler yalnız düşürülebilir kanca kaydeder (açma / görüntüleme kancası yok)', () => {
  const drop = new Set(DROPPABLE_HOOKS);
  for (const [f, r] of Object.entries(excludedFrom)) {
    const bad = r.hooks.filter((k) => !drop.has(k));
    assert.deepEqual(bad, [], `${f} görüntülemeyi etkileyebilecek kanca kaydediyor: ${bad.join(', ')}`);
  }
  for (const k of ['loadHooks', 'entityTess', 'exploders', 'fileImporters', 'view3dAddons', 'view3dProviders',
    'primFilters', 'nativeHooks', 'xdataFields', 'layerPanel', 'pointerFilters'])
    assert.ok(!drop.has(k), `${k} düşürülebilir olmamalı`);
  assert.ok(keptSizes.fileImporters >= 1 && registry.fileImporters.pdf, 'PDF açıcı pakette');
});

test('dışlanan eklentinin sistem değişkeni pakette yalnız varsayılanlı getSysvar ile okunuyor', () => {
  const kept = [rd('src/main.js'), ...KEPT.map((f) => rd('src/ext/' + f))].join('\n');
  for (const [f, r] of Object.entries(excludedFrom)) {
    for (const v of r.sysvars) {
      assert.ok(!keptSysvars.has(v));
      // yalnız varsayılanlı okuma (getSysvar('AD', varsayılan)) kabul: değişken yoksa varsayılan kullanılır
      const all = kept.match(new RegExp(`['"]${v}['"]`, 'g'))?.length || 0;
      const withDefault = kept.match(new RegExp(`getSysvar\\(\\s*['"]${v}['"]\\s*,`, 'g'))?.length || 0;
      assert.equal(all, withDefault, `${f}: ${v} paketteki bir modülde varsayılansız kullanılıyor`);
    }
  }
});

// ---- statik içe aktarma grafiği: görüntüleyici girişinden dışlanan modüle yol yok ----
const IMPORT_RE = /(?:import|export)\s*(?:[^'"`;]*?\sfrom\s*)?['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)|new URL\(\s*['"](\.{1,2}\/[^'"]+)['"]/g;
function reachable(entries) {
  const seen = new Map();
  const visit = (abs, from) => {
    const f = abs.replace(/\\/g, '/');
    if (seen.has(f)) return;
    seen.set(f, from);
    if (!/\.m?js$/.test(f) || !fs.existsSync(f)) return;
    for (const m of fs.readFileSync(f, 'utf8').matchAll(IMPORT_RE)) visit(path.resolve(path.dirname(f), m[1] || m[2] || m[3]), f);
  };
  for (const e of entries) visit(e, 'giriş');
  return seen;
}

test('görüntüleyici girişinden (boot + paketteki eklentiler) hiçbir dışlanan modüle içe aktarma yolu yok', () => {
  const seen = reachable([path.join(ROOT, 'src/viewer/boot.js'), ...KEPT.map((f) => path.join(EXT_DIR, f))]);
  assert.ok(seen.has(path.join(ROOT, 'src/main.js').replace(/\\/g, '/')), 'boot → main.js');
  for (const f of VIEWER_EXCLUDED_EXT) {
    const abs = path.join(EXT_DIR, f).replace(/\\/g, '/');
    assert.ok(!seen.has(abs), `${f} şu modülden içe aktarılıyor: ${seen.get(abs)}`);
  }
});

test('src/main.js eklenti glob\'u görüntüleyici için yeniden yazılıyor (dosya değişmeden)', () => {
  const main = rd('src/main.js');
  assert.equal(main.split(EXT_GLOB_SOURCE).length, 2, 'main.js glob satırı değişti: src/viewer/manifest.js EXT_GLOB_SOURCE güncellenmeli');
  const out = rewriteExtGlob(main);
  assert.ok(!out.includes(EXT_GLOB_SOURCE));
  for (const f of VIEWER_EXCLUDED_EXT) assert.ok(out.includes(`"!./ext/${f}"`), f);
  assert.equal(out.length - main.length, `import.meta.glob(${JSON.stringify(viewerGlobPatterns())}, { eager: true })`.length - EXT_GLOB_SOURCE.length);
  assert.deepEqual(viewerGlobPatterns(['a.js']), ['./ext/*.js', '!./ext/a.js']);
  assert.throws(() => rewriteExtGlob('const x = 1;'), /bulunamadı/);
  assert.throws(() => rewriteExtGlob(EXT_GLOB_SOURCE + ';' + EXT_GLOB_SOURCE), /birden çok/);
});

test('paket denetimi: dışlanan modül pakete girerse ihlal bildirilir', () => {
  assert.equal(extFileOf('C:\\x\\VoltCad\\src\\ext\\agent.js'), 'agent.js');
  assert.equal(extFileOf('/home/u/v/src/ext/undo.js?worker'), 'undo.js');
  assert.equal(extFileOf('/home/u/v/src/agent/core.js'), null);
  assert.equal(extFileOf('/home/u/v/src/ext/sub/x.js'), null);
  assert.deepEqual(bundleViolations(['/r/src/ext/review.js', '/r/src/main.js']), []);
  assert.deepEqual(bundleViolations(['/r/src/ext/undo.js', '/r/src/ext/agent.js', '/r/src/ext/agent.js?x']), ['agent.js', 'undo.js']);
});

test('vite.config.viewer.js eklentisi: glob dönüşümü, CSP + alan adı, paket denetimi, index.html', async () => {
  const { viewerPlugin } = await import('../vite.config.viewer.js');
  const p = viewerPlugin({ domain: 'goruntuleyici.ornek.com.tr' });
  const mainId = path.join(ROOT, 'src/main.js');
  assert.ok(p.transform(rd('src/main.js'), mainId).code.includes('"!./ext/agent.js"'));
  assert.equal(p.transform('x', path.join(ROOT, 'src/editor.js')), null);
  const html = p.transformIndexHtml.handler(rd('viewer.html'));
  assert.ok(html.includes(`content="${cspString({ meta: true })}"`));
  assert.ok(html.includes('href="https://goruntuleyici.ornek.com.tr/"'));
  assert.ok(!html.includes('%VIEWER_'));
  // geçersiz alan adı yer tutucuya düşer
  assert.ok(viewerPlugin({ domain: 'kötü alan"><script>' }).transformIndexHtml.handler(rd('viewer.html')).includes(DOMAIN_PLACEHOLDER));
  const ctx = (bundle) => {
    const c = { errors: [], warnings: [], emitted: [] };
    c.error = (m) => { c.errors.push(m); throw new Error(m); };
    c.warn = (m) => c.warnings.push(m);
    c.emitFile = (f) => { c.emitted.push(f); bundle[f.fileName] = f; };
    return c;
  };
  const ok = { 'viewer.html': { type: 'asset', source: '<html>' }, 'main.js': { type: 'chunk', moduleIds: [mainId, path.join(EXT_DIR, 'review.js')] } };
  const c1 = ctx(ok);
  p.generateBundle.handler.call(c1, {}, ok);
  assert.ok(ok['index.html'] && !ok['viewer.html'], 'viewer.html → index.html');
  assert.ok(c1.emitted.some((f) => f.fileName === 'viewer-report.json'));
  const bad = { 'main.js': { type: 'chunk', moduleIds: [mainId, path.join(EXT_DIR, 'agent.js')] } };
  assert.throws(() => p.generateBundle.handler.call(ctx(bad), {}, bad), /agent\.js/);
  // npm betiği
  const pkg = JSON.parse(rd('package.json'));
  assert.equal(pkg.scripts['build:viewer'], 'vite build --config vite.config.viewer.js');
});

test('CSP dar: dış adres, yerel ağ, eval yok; meta sürümü yalnız meta-geçerli yönergeleri taşır', () => {
  const s = cspString();
  for (const bad of ['http:', 'https:', 'ws:', 'wss:', '127.0.0.1', 'localhost', "'unsafe-eval'", 'anthropic', 'openai', 'github', 'jsdelivr', 'unpkg', 'npmjs', '*'])
    assert.ok(!s.includes(bad), `CSP'de ${bad} olmamalı`);
  assert.deepEqual(VIEWER_CSP['connect-src'], ["'self'", 'data:', 'blob:']);
  assert.deepEqual(VIEWER_CSP['script-src'], ["'self'", "'wasm-unsafe-eval'"]);
  assert.ok(s.includes("frame-ancestors 'none'") && s.includes("object-src 'none'") && s.includes("base-uri 'none'"));
  const m = cspString({ meta: true });
  assert.ok(!m.includes('frame-ancestors') && m.includes("default-src 'self'"));
  assert.throws(() => injectCsp('<html>'), /yer tutucusu/);
  assert.equal(injectCsp(`a${CSP_PLACEHOLDER}b`), `a${m}b`);
  const hdr = Object.fromEntries(securityHeaders());
  assert.equal(hdr['Strict-Transport-Security'], HSTS_VALUE);
  assert.match(HSTS_VALUE, /max-age=(\d+)/);
  assert.ok(Number(HSTS_VALUE.match(/max-age=(\d+)/)[1]) >= 31536000, 'HSTS en az 1 yıl');
  assert.equal(hdr['X-Content-Type-Options'], 'nosniff');
  assert.equal(hdr['Referrer-Policy'], 'no-referrer');
  assert.ok(!securityHeaders({ hsts: false }).some(([k]) => k === 'Strict-Transport-Security'));
});

test('barındırma örnekleri (Caddy, nginx) src/viewer/csp.js ile birebir aynı başlıkları taşır', () => {
  for (const f of ['docs/hosting/viewer/Caddyfile', 'docs/hosting/viewer/nginx.conf']) {
    const s = rd(f);
    for (const [k, v] of securityHeaders()) {
      assert.ok(s.includes(k), `${f}: ${k} başlığı yok`);
      assert.ok(s.includes(`"${v}"`), `${f}: ${k} değeri src/viewer/csp.js ile aynı değil`);
    }
    assert.ok(s.includes(DOMAIN_PLACEHOLDER), `${f}: alan adı yer tutucusu`);
  }
});

test('viewer.html: index.html kimlikleri korunur, yer tutucular, yalnız yerel kaynak, analitik yok', () => {
  const idx = rd('index.html'), vw = rd('viewer.html');
  const ids = (s) => [...s.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  const vIds = new Set(ids(vw));
  for (const id of ids(idx)) assert.ok(vIds.has(id), `viewer.html'de #${id} yok (main.js bekler)`);
  assert.ok(vw.includes(`content="${CSP_PLACEHOLDER}"`));
  assert.ok(vw.includes('https://%VIEWER_DOMAIN%/'));
  assert.ok(vw.includes('src="./src/viewer/boot.js"') && !vw.includes('src="./src/boot.js"'));
  const accept = vw.match(/id="fileInput" accept="([^"]+)"/)[1];
  assert.deepEqual(accept.split(',').map((x) => x.replace('.', '')).sort(), [...VIEWER_OPEN_EXT].sort());
  // dış betik / stil / görsel yok (yalnız kanonik bağlantı yer tutucusu)
  for (const m of vw.matchAll(/\s(?:src|href)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) || m[1] === 'https://%VIEWER_DOMAIN%/', `dış kaynak: ${m[1]}`);
  const code = [vw, ...fs.readdirSync(path.join(ROOT, 'src/viewer')).map((f) => rd('src/viewer/' + f)), rd('src/ext/reviewprint.js'), rd('vite.config.viewer.js')].join('\n');
  for (const a of ['gtag(', 'google-analytics', 'googletagmanager', 'plausible', 'matomo', 'umami', 'segment.io', 'hotjar', 'mixpanel', 'sendBeacon', 'fetch(', 'XMLHttpRequest', 'WebSocket('])
    assert.ok(!code.includes(a), `görüntüleyici kodunda ${a} olmamalı`);
});

test('yapılandırma: yalnız https bağlantı ve geçerli alan adı; yer tutucular .invalid', () => {
  assert.equal(safeHttpsUrl('https://ornek.com.tr/pro', 'F'), 'https://ornek.com.tr/pro');
  for (const bad of ['javascript:alert(1)', 'http://ornek.com', 'data:text/html,x', '', null]) assert.equal(safeHttpsUrl(bad, 'F'), 'F');
  assert.equal(safeDomain('Goruntuleyici.Ornek.com.tr', 'F'), 'goruntuleyici.ornek.com.tr');
  for (const bad of ['ornek', 'a b.com', 'x.com/yol', '"><x>.com', '-a.com']) assert.equal(safeDomain(bad, 'F'), 'F');
  assert.ok(VIEWER_CONFIG.domain.endsWith('.invalid') && VIEWER_CONFIG.proUrl.startsWith('https://') && VIEWER_CONFIG.proUrl.includes('.invalid'));
  assert.deepEqual(placeholdersInUse().sort(), ['VITE_VIEWER_CONTACT', 'VITE_VIEWER_DOMAIN', 'VITE_VIEWER_PRO_URL']);
});

test('kilitli inceleme modu: moddan çıkılamaz, VCREVIEW 0 reddedilir, commit / undo uygulanmaz', async () => {
  const review = await import('../src/ext/review.js');
  const doc = new CadDocument();
  setHost({ app: { message() {}, aliases: {} }, editor: { run: (c) => c, cancel() {} }, renderer: { request() {} }, doc, modelDoc: doc, toast() {} });
  await new Promise((r) => setTimeout(r, 0));
  review.lockReview(true);
  assert.equal(review.isReviewActive(), true);
  assert.equal(review.isReviewLocked(), true);
  assert.equal(review.setActive(false), false);
  assert.equal(review.isReviewActive(), true);
  setSysvar('VCREVIEW', 0);
  assert.equal(review.isReviewActive(), true);
  assert.equal(Number(getSysvar('VCREVIEW')), 1);
  doc.addEntities('dene', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 1, z: 0 } }]);
  assert.equal(doc.items.size, 0, 'kilitli modda commit uygulanmamalı');
  assert.equal(doc.undo(), null);
  // açma geçişi yalnız gövde süresince
  review.runAsOpen(() => doc.addEntities('aç', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 2, y: 0, z: 0 } }]));
  assert.equal(doc.items.size, 1);
  doc.addEntities('dene2', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 3, y: 0, z: 0 } }]);
  assert.equal(doc.items.size, 1, 'geçiş kalıcı olmamalı');
  // komut süzgeci: düzenleme komutu çalışmaz, ölçüm çalışır
  const H = { app: { message() {}, aliases: {} }, editor: { run: (c) => `ran:${c}`, cancel() {} }, renderer: { request() {} }, doc, modelDoc: doc, toast() {} };
  setHost(H);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(H.editor.run('L'), undefined);
  assert.equal(H.editor.run('ERASE'), undefined);
  assert.equal(H.editor.run('INCELEPDF'), 'ran:INCELEPDF');
  assert.equal(H.editor.run('DI'), 'ran:DI');
  review.lockReview(false);
  assert.equal(review.setActive(false, { quiet: true }), true);
});

test('PDF açma: içerik boş çizime yüklenir, tek seferlik geçiş, kirli sayılmaz; yalnız DWG/DXF/PDF', async () => {
  const { installPdfOpen, canOpenInViewer, privacyParagraphs } = await import('../src/viewer/app.js');
  const review = await import('../src/ext/review.js');
  const doc = new CadDocument();
  doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5, y: 5, z: 0 } }], header: {} }, 'eski.dxf');
  const before = doc.items.size;
  const app = { fileName: 'eski.dxf' };
  const reg = { fileImporters: {} };
  reg.fileImporters.pdf = async (name, buf, ctx) => {
    ctx.ensureDrawing();
    doc.addEntities('PDF', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }, { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 0, y: 1, z: 0 } }]);
    doc.addEntities('ikinci', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9, y: 9, z: 0 } }]); // geçişsiz: reddedilir
    return 'ok';
  };
  review.lockReview(true);
  const undo = installPdfOpen(reg, () => ({ modelDoc: doc, app }));
  assert.equal(reg.fileImporters.pdf.__viewerOpen, true);
  assert.equal(await reg.fileImporters.pdf('kutu.pdf', new ArrayBuffer(0), {}), 'ok');
  assert.ok(before === 1 && doc.items.size === 2, `yalnız PDF içeriği kalmalı (${doc.items.size})`);
  assert.equal(doc.name, 'kutu.pdf');
  assert.equal(app.fileName, 'kutu.pdf');
  assert.equal(doc.dirty, false);
  assert.equal(doc.undoStack.length, 0);
  assert.ok(!Object.prototype.hasOwnProperty.call(doc, 'addEntities'), 'prototip yöntemi geri gelmeli');
  undo();
  assert.equal(reg.fileImporters.pdf.__viewerOpen, undefined);
  review.lockReview(false);
  review.setActive(false, { quiet: true });
  for (const n of ['a.dwg', 'B.DXF', 'c.pdf']) assert.ok(canOpenInViewer(n), n);
  for (const n of ['a.lsp', 'b.scr', 'c.vcad', 'd.csv', 'e.png', 'dwg', '']) assert.ok(!canOpenInViewer(n), n);
  const p = privacyParagraphs({ domain: 'g.ornek.com.tr', contact: 'kvkk@ornek.com.tr' }).join(' ');
  assert.ok(p.includes('g.ornek.com.tr') && p.includes('kvkk@ornek.com.tr') && p.includes('KVKK'));
});

test('REVIEWPDF işi: pafta 1:1 sığarsa 1:1, model görünümü A3 sığdır, alan yoksa null', async () => {
  const { paperFor, viewPdfJob } = await import('../src/ext/reviewprint.js');
  assert.deepEqual(paperFor(297, 210), { paper: 'A4', landscape: true });
  assert.deepEqual(paperFor(210, 297), { paper: 'A4', landscape: false });
  assert.deepEqual(paperFor(420, 297), { paper: 'A3', landscape: true });
  assert.deepEqual(paperFor(5000, 3000), { paper: 'A0', landscape: true });
  const lay = viewPdfJob({ inLayout: true, layout: { limits: [0, 0, 420, 297], viewports: [1] }, unitMm: 1, modelDoc: 'M' });
  assert.equal(lay.paper, 'A3'); assert.equal(lay.scaleN, 1); assert.equal(lay.noFrame, true);
  assert.deepEqual(lay.layout, { viewports: [1], modelDoc: 'M' });
  const big = viewPdfJob({ inLayout: true, layout: { limits: [0, 0, 2000, 1000] }, unitMm: 1 });
  assert.equal(big.paper, 'A0'); assert.equal(big.scaleN, null);
  const model = viewPdfJob({ viewRect: [0, 0, 100, 50], extents: [0, 0, 1, 1] });
  assert.deepEqual([model.paper, model.landscape, model.scaleN, model.window], ['A3', true, null, [0, 0, 100, 50]]);
  assert.deepEqual(viewPdfJob({ viewRect: null, extents: [0, 0, 10, 40] }).window, [0, 0, 10, 40]);
  assert.equal(viewPdfJob({ viewRect: [0, 0, 0, 0], extents: null }), null);
  assert.equal(viewPdfJob({}), null);
});

test('dosya platformu süzgeci: seçici, paylaşım hedefi ve son dosyalar yalnız DWG/DXF/PDF açar', async () => {
  const { filterFilePlatform } = await import('../src/viewer/app.js');
  let pick = null, fns = null;
  const rejected = [], opened = [];
  const fp = filterFilePlatform({ pickOpen: async () => pick, attach: (f) => { fns = f; } }, (n) => rejected.push(...n));
  assert.equal(filterFilePlatform(fp), fp, 'ikinci kurulum sarmaz');
  pick = { file: { name: 'zararli.lsp' } };
  assert.equal(await fp.pickOpen({}), null);
  pick = { file: { name: 'Plan.DWG' } };
  assert.equal(await fp.pickOpen({}), pick);
  pick = null;
  assert.equal(await fp.pickOpen({}), null, 'iptal aynen döner');
  const download = () => {};
  fp.attach({ openAny: (n) => opened.push(n), download });
  fns.openAny('a.vcad'); fns.openAny('b.scr'); fns.openAny('c.dxf');
  assert.equal(fns.download, download);
  assert.deepEqual(opened, ['c.dxf']);
  assert.deepEqual(rejected, ['zararli.lsp', 'a.vcad', 'b.scr']);
  assert.equal(filterFilePlatform(null), null);
});

test('PWA bildirimi görüntüleyiciye uyarlanır: .vcad ve düzenleyici ifadesi yok', () => {
  const out = viewerWebManifest(rd('public/manifest.webmanifest'));
  const m = JSON.parse(out);
  assert.ok(!/vcad"|x-voltcad|Editör|kaydedin/.test(out));
  assert.deepEqual(Object.values(m.file_handlers[0].accept).flat(), ['.dwg', '.dxf', '.pdf']);
  assert.ok(m.share_target.params.files[0].accept.includes('.dxf'));
  assert.equal(m.start_url, './');
});

test('CSP: WASM yapıştırıcılarındaki new Function derlemede kaldırılır; kalırsa derleme durur', async () => {
  for (const f of ['node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.js', 'node_modules/@salusoft89/planegcs/dist/planegcs_dist/planegcs.js']) {
    const src = rd(f), out = removeEmbindCodegen(src);
    assert.ok(codegenViolations(src).length > 0, `${f}: artık kod üretmiyor — dönüşüm gereksizleşti`);
    assert.ok(out, f);
    assert.deepEqual(codegenViolations(out), [], `${f}: kütüphane sürümü değişti, src/viewer/noeval.js desenleri güncellenmeli`);
  }
  assert.equal(removeEmbindCodegen('const a = 1;'), null);
  assert.deepEqual(codegenViolations('class A { async eval(e) {} } b.eval(x); evalInfix(1); function Function2(){}'), []);
  for (const bad of ['new Function("a")', 'x=Function(Object.keys(o),s)', ';eval(a)', '(0,eval)(a)']) assert.ok(codegenViolations(bad).length, bad);
  const { viewerPlugin } = await import('../vite.config.viewer.js');
  const b = { 'assets/w.js': { type: 'asset', source: 'self.x=new Function("return 1")' } };
  assert.throws(() => viewerPlugin().generateBundle.handler.call({ error: (m) => { throw new Error(m); }, warn() {}, emitFile() {} }, {}, b), /unsafe-eval/);
});

test('CSP: dönüştürülmüş libredwg kod üretimi yasakken DWG açar ve özgün kütüphaneyle aynı sonucu verir', () => {
  // kod üretimi (eval / new Function) V8 bayrağıyla kapatılır: tarayıcıdaki 'unsafe-eval'siz CSP'nin karşılığı
  const run = (patch, flags) => {
    const script = `
      import { registerHooks } from 'node:module';
      import fs from 'node:fs';
      import { fileURLToPath } from 'node:url';
      import { removeEmbindCodegen } from './src/viewer/noeval.js';
      if (${patch}) registerHooks({ load(url, ctx, next) {
        if (!/libredwg-web.*\\.js$/.test(url)) return next(url, ctx);
        const src = fs.readFileSync(fileURLToPath(url), 'utf8');
        return { format: 'module', source: removeEmbindCodegen(src) ?? src, shortCircuit: true };
      } });
      const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
      const lib = await LibreDwg.create(${JSON.stringify(path.join(ROOT, 'node_modules/@mlightcad/libredwg-web/wasm').replace(/\\/g, '/') + '/')});
      const u8 = fs.readFileSync('samples/example_2018.dwg');
      const dwg = lib.dwg_read_data(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), Dwg_File_Type.DWG);
      const db = lib.convert(dwg);
      fs.writeSync(1, '@@' + JSON.stringify([db.entities.length, db.entities, db.tables.LAYER], (k, v) => (typeof v === 'bigint' ? String(v) : v)));
    `;
    return spawnSync(process.execPath, [...flags, '--input-type=module', '-e', script], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  };
  const NOEVAL = ['--disallow-code-generation-from-strings'];
  const orig = run(false, []), patched = run(true, NOEVAL), broken = run(false, NOEVAL);
  assert.equal(orig.status, 0, orig.stderr.slice(-800));
  assert.equal(patched.status, 0, patched.stderr.slice(-800));
  assert.notEqual(broken.status, 0, 'özgün kütüphane kod üretimi ister (dönüşümün gerekçesi)');
  const body = (r) => r.stdout.slice(r.stdout.indexOf('@@') + 2);
  assert.ok(JSON.parse(body(orig))[0] > 10);
  assert.ok(body(patched) === body(orig), 'dönüştürülmüş kütüphane farklı sonuç verdi');
});

test('CSP: kapanış çağırıcıları — yöntem, yok ediciler, kurucu, dönüşsüz çağrı', () => {
  const log = [];
  const T = (name, d) => ({ name, destructorFunction: d });
  const mk = (args, isM, ret, extra) => jsInvokerFactory(args, isM, ret)('ad', null, (...a) => { log.push(a); return 7; }, 'FN',
    (d) => log.push(['run', ...d]), (v) => v * 2, (_d, self) => self.ptr, ...extra);
  const m = mk([T('r', null), T('this', null), T('a', () => {})], true, true, [(d, v) => (assert.equal(d, null), v + 1), (w) => log.push(['yok', w])]);
  assert.equal(m.length, 1);
  assert.equal(m.call({ ptr: 99 }, 1), 14);
  assert.deepEqual(log.splice(0), [['FN', 99, 2], ['yok', 2]]);
  const s = mk([T('r', null), null, T('s', undefined)], false, false, [(d, v) => { d.push('serbest', v); return v; }]);
  assert.equal(s(5), undefined);
  assert.deepEqual(log.splice(0), [['FN', 5], ['run', 'serbest', 5]]);
  const obj = { k: 3, topla(x) { return this.k + x; } };
  const cap = { toValue: () => obj, argFromPtr0: (p) => p, getStringOrSymbol: () => 'topla', toReturnWire: 1, emval_returnValue: (_w, _d, v) => ['dön', v] };
  assert.deepEqual(emvalInvoker(cap, '')(1, 2, 3, 40), ['dön', 43]);
  const two = { argFromPtr0: (p) => p, argFromPtr1: (p) => p, toReturnWire: 1, emval_returnValue: (_w, _d, v) => v };
  assert.deepEqual(emvalInvoker({ ...two, toValue: () => Array }, 'new (toValue(handle))(…)')(1, 0, 0, 16), [16, 24]);
  assert.equal(emvalInvoker({ ...two, toValue: () => Math.max }, 'toValue(handle)(…)')(1, 0, 0, 16), 24);
  assert.equal(emvalInvoker({ argFromPtr0: (p) => p, toValue: () => () => 5 }, 'toValue(handle)(…)')(1, 0, 0, 0), undefined);
});
