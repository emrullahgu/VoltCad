// Ü6.6 ücretsiz web görüntüleyici (src/viewer/*, src/ext/reviewprint.js, vite.config.viewer.js;
// docs/features/web-goruntuleyici.md). Kabul: görüntüleyici paketi düzenleme eklentilerini içermez, içerdiği her
// düzenleme komutu kilitli inceleme modunda reddedilir; CSP dar ve barındırma örnekleriyle aynı; analitik yok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  VIEWER_EXCLUDED_EXT, DROPPABLE_HOOKS, VIEWER_DROPPED_ALLOWED, EXCLUDED_SAFE_HOOKS, VIEWER_FORBIDDEN_DIRS, VIEWER_OPEN_EXT, EXT_GLOB_SOURCE, viewerGlobPatterns, rewriteExtGlob, extFileOf,
  bundleViolations, viewerWebManifest, isExcludedPublic, viewerImports, orphanWorkers,
} from '../src/viewer/manifest.js';
import { VIEWER_CSP, cspString, securityHeaders, HSTS_VALUE, injectCsp, CSP_PLACEHOLDER } from '../src/viewer/csp.js';
import { safeHttpsUrl, safeDomain, safeSourceUrl, makeViewerConfig, VIEWER_CONFIG, placeholdersInUse, DOMAIN_PLACEHOLDER, SOURCE_URL_PLACEHOLDER } from '../src/viewer/config.js';
import { removeEmbindCodegen, codegenViolations, jsInvokerFactory, emvalInvoker } from '../src/viewer/noeval.js';
import { registry, setHost, getSysvar, setSysvar } from '../src/ext-api.js';
import { classifyCommand } from '../src/review/mode.js';
import { COMMANDS } from '../src/editor.js';
import { CadDocument } from '../src/document.js';
import { listPacks } from '../src/rules.js';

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
// Kayıtlar doğru modüle yazılsın: dışlanan modülün statik içe aktardığı dışlanan modül ÖNCE yüklenir (yoksa kaydı
// içe aktarana sayılır ve kendisi "hiçbir şey kaydetmiyor" görünür)
const order = [];
const visitExcluded = (f) => {
  if (order.includes(f) || !EXCLUDED.has(f)) return;
  for (const m of rd('src/ext/' + f).matchAll(/^\s*(?:import|export)\s(?:[^'";]*from\s*)?'\.\/([^'\/]+\.js)'/gm)) visitExcluded(m[1]);
  order.push(f);
};
VIEWER_EXCLUDED_EXT.forEach(visitExcluded);
for (const f of order) {
  const before = names(), sv = new Set(Object.keys(registry.sysvars)), s0 = sizes(), p0 = listPacks().length;
  await import(new URL(f, new URL('../src/ext/', import.meta.url)));
  const s1 = sizes();
  excludedFrom[f] = {
    names: [...names()].filter((n) => !before.has(n)),
    hooks: Object.keys(s1).filter((k) => s1[k] !== s0[k]),
    sysvars: [...Object.keys(registry.sysvars)].filter((n) => !sv.has(n)),
    packs: listPacks().length - p0,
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
    for (const n of r.names) if (!VIEWER_DROPPED_ALLOWED.includes(n)) assert.equal(classifyCommand(n), 'deny', `${f}: ${n} izinli bir komut — dışlanamaz`);
    assert.ok(r.names.length > 0 || r.hooks.length > 0 || r.packs > 0, `${f} hiçbir şey kaydetmiyor: dışlamak anlamsız`);
  }
  for (const n of ['zoom', 'zoomext', 'pan', 'dist', 'area', 'list', 'idpoint', 'view3d', 'navvcube', 'measuregeom',
    'reviewmode', 'reviewpdf', 'reviewprint', 'reviewpublish', 'osnapdlg', 'compare', 'privacy', 'legal', 'cookies', 'about', 'layer', 'missingfonts'])
    assert.ok(keptNames.has(n), `görüntüleyicide ${n} olmalı`);
  // izinli komutların hiçbiri dışlanan modülde değil
  const allowed = [...names()].filter((n) => classifyCommand(n) === 'allow');
  for (const n of allowed) assert.ok(keptNames.has(n) || VIEWER_DROPPED_ALLOWED.includes(n), `izinli komut ${n} yalnız dışlanan modülde`);
  // istisna listesi güncel: her ad inceleme modunda izinli, dışlanan modülde kayıtlı ve pakette yok
  const dropped = new Set(Object.values(excludedFrom).flatMap((r) => r.names));
  for (const n of VIEWER_DROPPED_ALLOWED) assert.ok(classifyCommand(n) === 'allow' && dropped.has(n) && !keptNames.has(n), `gereksiz istisna: ${n}`);
});

test('dışlanan eklentiler yalnız düşürülebilir kanca kaydeder (açma / görüntüleme kancası yok)', () => {
  const drop = new Set(DROPPABLE_HOOKS);
  for (const [f, r] of Object.entries(excludedFrom)) {
    const safe = EXCLUDED_SAFE_HOOKS[f] || [];
    for (const k of safe) assert.ok(r.hooks.includes(k), `gereksiz kanca istisnası: ${f} ${k}`);
    const bad = r.hooks.filter((k) => !drop.has(k) && !safe.includes(k));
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
  for (const d of VIEWER_FORBIDDEN_DIRS) {
    assert.ok(fs.existsSync(path.join(ROOT, 'src', d)), `src/${d} yok`);
    assert.deepEqual(bundleViolations([`C:\\r\\src\\${d}\\x.js?worker`]), [`${d}/x.js`]);
  }
  assert.deepEqual(bundleViolations(['/r/node_modules/p/src/cloud/x.js', '/r/src/cloudy.js']), []);
  assert.deepEqual(bundleViolations(['/r/src/ext/undo.js', '/r/src/ext/agent.js', '/r/src/ext/agent.js?x']), ['agent.js', 'undo.js']);
});

test('vite.config.viewer.js eklentisi: glob dönüşümü, CSP + alan adı, paket denetimi, index.html', async () => {
  const { viewerPlugin } = await import('../vite.config.viewer.js');
  const p = viewerPlugin({ env: { VITE_VIEWER_DOMAIN: 'goruntuleyici.ornek.com.tr' } });
  const mainId = path.join(ROOT, 'src/main.js');
  assert.ok(p.transform(rd('src/main.js'), mainId).code.includes('"!./ext/agent.js"'));
  assert.equal(p.transform('x', path.join(ROOT, 'src/editor.js')), null);
  const html = p.transformIndexHtml.handler(rd('viewer.html'));
  assert.ok(html.includes(`content="${cspString({ meta: true })}"`));
  assert.ok(html.includes('href="https://goruntuleyici.ornek.com.tr/"'));
  assert.ok(!html.includes('%VIEWER_'));
  // geçersiz alan adı yer tutucuya düşer
  assert.ok(viewerPlugin({ env: { VITE_VIEWER_DOMAIN: 'kötü alan"><script>' } }).transformIndexHtml.handler(rd('viewer.html')).includes(DOMAIN_PLACEHOLDER));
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
  // GPL-3: lisans metni ve üçüncü taraf bildirimleri pakette
  assert.match(ok['LICENSE.txt'].source, /GNU GENERAL PUBLIC LICENSE\s+Version 3/);
  const notices = ok['THIRD-PARTY.txt'].source;
  for (const d of Object.keys(JSON.parse(rd('package.json')).dependencies)) assert.ok(notices.includes(d), `bildirim: ${d}`);
  assert.ok(notices.includes('LibreDWG') && notices.includes('Apache License') && notices.includes(SOURCE_URL_PLACEHOLDER));
  assert.match(c1.warnings.join(), /VITE_VIEWER_SOURCE_URL/);
  // yayın derlemesi yer tutucuyla durur; bütün değerler verilince uyarısız geçer
  const FULL = { VITE_VIEWER_RELEASE: '1', VITE_VIEWER_DOMAIN: 'g.ornek.com.tr', VITE_VIEWER_PRO_URL: 'https://ornek.com.tr/pro', VITE_VIEWER_CONTACT: 'kvkk@ornek.com.tr', VITE_VIEWER_CONTROLLER: 'Örnek Yazılım Ltd. Şti., Ankara', VITE_VIEWER_SOURCE_URL: 'https://ornek.com.tr/kaynak/v{version}', VITE_VIEWER_VERSION: '1.2.3' };
  const gen = (env) => { const b = { 'main.js': { type: 'chunk', moduleIds: [mainId], code: '' } }, c = ctx(b); viewerPlugin({ env }).generateBundle.handler.call(c, {}, b); return { b, c }; };
  const full = gen(FULL);
  assert.deepEqual(full.c.warnings, []);
  assert.ok(full.b['THIRD-PARTY.txt'].source.includes('https://ornek.com.tr/kaynak/v1.2.3'));
  for (const k of ['VITE_VIEWER_SOURCE_URL', 'VITE_VIEWER_CONTROLLER']) assert.throws(() => gen({ ...FULL, [k]: '' }), new RegExp(k));
  const bad = { 'main.js': { type: 'chunk', moduleIds: [mainId, path.join(EXT_DIR, 'agent.js')] } };
  assert.throws(() => p.generateBundle.handler.call(ctx(bad), {}, bad), /agent\.js/);
  // npm betiği
  const pkg = JSON.parse(rd('package.json'));
  assert.equal(pkg.scripts['build:viewer'], 'vite build --config vite.config.viewer.js');
});

test('hesap kuralı paketleri ve başvurulmayan işçi görüntüleyici çıktısına girmez', async () => {
  const { noOrphanWorkers } = await import('../vite.config.viewer.js');
  // kural denetimi bütünüyle dışarıda: hesap paketleri ve onun çektiği pano / ısı hesabı ilk yüklemeye giremez
  for (const f of ['findings.js', 'rules.js']) assert.ok(EXCLUDED.has(f), f);
  const seen = reachable([path.join(ROOT, 'src/viewer/boot.js'), ...KEPT.map((f) => path.join(EXT_DIR, f))]);
  for (const f of ['rules/calc.js', 'cabinet.js', 'thermal.js']) assert.ok(!seen.has(path.join(ROOT, 'src', f).replace(/\\/g, '/')), `${f} şu modülden: ${seen.get(path.join(ROOT, 'src', f).replace(/\\/g, '/'))}`);
  // paketleri çalıştıran her komut görüntüleyicide yasak: eksiklik hiçbir hükümde görünmez
  for (const n of ['rulecheck', 'messages', 'ruleslive', 'rulepacks', 'ruleload', 'messagescsv', 'ruleignorereset']) assert.equal(classifyCommand(n), 'deny', n);
  // düşürülen içe aktarmalar tek yoldan: VIEWER_IMPORTS (derlemenin kullandığı işlev). stub: yerine geçen satırın gerçek davranışı
  const main = rd('src/main.js'), kisa = viewerImports(main, 'src/main.js');
  const stub = (src, name) => import('data:text/javascript,' + encodeURIComponent(new RegExp(`^const (?:[^\n]*, )?${name} = [^\n]+`, 'm').exec(src)[0].replace('const', 'export const')));
  const yok = (file, spec) => { const s = rd(file).split('\n').filter((l) => !l.includes(`from '${spec}'`)).join('\n'); assert.throws(() => viewerImports(s, file), /bulunamadı/, spec); };
  // elektrik hesap raporu: komutu yasak, çağrılırsa hata verir
  assert.ok(!kisa.includes('./elreport.js') && kisa.includes('await electricalReport('));
  await assert.rejects((await stub(kisa, 'electricalReport')).electricalReport(), /elreport/);
  yok('src/main.js', './elreport.js'); assert.equal(classifyCommand('elreport'), 'deny');
  // pano ve metraj pencereleri: komutları yasak, çağrılırsa hata verir
  assert.ok(!kisa.includes('./ui/panel-ui.js') && !kisa.includes('./boq.js')); assert.equal(main.split('projectBoq(').length, 2, 'metraj hesabı src/main.js içinde yalnız yasak yerleştirme komutunda');
  const g = { ...await stub(kisa, 'initPanelUI'), ...await stub(kisa, 'projectBoq') };
  g.initPanelUI({}); for (const k of ['panelDialog', 'boqDialog']) assert.throws(() => g[k](), /panel-ui/);
  for (const k of ['projectBoq', 'boqEntities']) assert.throws(() => g[k](), /boq\.js yok/);
  yok('src/main.js', './ui/panel-ui.js'); yok('src/main.js', './boq.js'); for (const k of ['panel', 'boq', 'panelplace']) assert.equal(classifyCommand(k), 'deny', k);
  // Hesap sekmesi gizli, paleti kapalı; Word yazıcısı yalnız yasak rapor penceresinde
  assert.ok(!kisa.includes('./ui/calc-panel.js') && !kisa.includes("import('./docx.js')"));
  assert.throws(() => viewerImports(main.replace("import('./docx.js')", 'null'), 'src/main.js'), /bulunamadı/);
  assert.equal(main.split('routeLength(').length, 2, 'güzergâh boyu src/main.js içinde yalnız pano penceresinde'); // rapor penceresinin tek komutu 'elreport': yukarıda yasak
  const c = await stub(kisa, 'renderCalc');
  c.renderCalc(); await assert.rejects(c.routeLength(), /calc-panel/); yok('src/main.js', './ui/calc-panel.js');
  assert.match(rd('src/viewer/app.js'), /\.tabs \.tab:not\(\[data-tab="layers"\]\):not\(\[data-tab="props"\]\):not\(\[data-tab="find"\]\)/);
  assert.ok(VIEWER_DROPPED_ALLOWED.includes('palet:calc'));
  // şerit yok: kayıtlı ayarı olduğu gibi taşınır, menü tablosu ilk yüklemeye girmez
  const ws = viewerImports(rd('src/workspace/store.js'), 'src/workspace/store.js'), r = await stub(ws, 'ribbonPrefs'), kayit = { rib: 'min', last: 'min', tab: 'x', hiddenTabs: ['a'], hiddenPanels: ['b'] };
  assert.ok(!ws.includes('ui/menu/model.js')); assert.deepEqual(r.ribbonPrefs(kayit), kayit); assert.ok(r.ribbonPrefs(undefined)); yok('src/workspace/store.js', '../ui/menu/model.js');
  // yerleşik kural paketleri: yalnız ölçü ve kablo rafı eklentilerinin paket kaydıyla geliyordu
  for (const [file, spec, name] of [['src/ext/annot.js', '../rules.js', 'registerPack'], ['src/ext/sweeptray.js', '../rules/tray3d.js', 'registerTray3dPack']]) {
    const o = viewerImports(rd(file), file); assert.ok(!o.includes(`from '${spec}'`), file); (await stub(o, name))[name]({}); yok(file, spec);
  }
  const bundle = {
    'assets/main-A1.js': { type: 'chunk', code: 'new Worker(new URL("bvhworker-B2.js",import.meta.url))' },
    'assets/bvhworker-B2.js': { type: 'asset', source: 'import("./worker-D4.js")' }, 'assets/worker-D4.js': { type: 'asset', source: 'self' },
    'assets/radiosity.worker-C3.js': { type: 'asset', source: 'self // radiosity.worker-C3.js' },
    'index.html': { type: 'asset', source: '<script src="./assets/main-A1.js">' },
  };
  assert.deepEqual(orphanWorkers(bundle), ['assets/radiosity.worker-C3.js']);
  noOrphanWorkers().generateBundle.handler({}, bundle);
  assert.deepEqual(Object.keys(bundle), ['assets/main-A1.js', 'assets/bvhworker-B2.js', 'assets/worker-D4.js', 'index.html']);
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
    assert.match(s, /EN SON index\.html/, `${f}: yükleme sırası`);
  }
  // hash'li varlığın uzun önbelleği 404 yanıtına verilmez
  assert.match(rd('docs/hosting/viewer/nginx.conf'), /"public, max-age=31536000, immutable";/);
  assert.match(rd('docs/hosting/viewer/Caddyfile'), /@hashed \{\s+path \/assets\/\*\s+file\s+\}/);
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
  assert.deepEqual(placeholdersInUse().sort(), ['VITE_VIEWER_CONTACT', 'VITE_VIEWER_CONTROLLER', 'VITE_VIEWER_DOMAIN', 'VITE_VIEWER_PRO_URL', 'VITE_VIEWER_SOURCE_URL']);
  const id = { version: '1.2.3', commit: 'abc123' };
  assert.equal(safeSourceUrl('https://o.tr/tree/v{version}?c={commit}', id, 'F'), 'https://o.tr/tree/v1.2.3?c=abc123');
  for (const bad of ['http://o.tr/{version}', 'javascript:x', '', 'https://o.tr/{surum}']) assert.equal(safeSourceUrl(bad, id, 'F'), 'F');
  assert.equal(safeSourceUrl('https://o.tr/{commit}', { version: '1' }, 'F'), 'F', 'bilinmeyen commit ile bağlantı kurulmaz');
  const c = makeViewerConfig({ VITE_VIEWER_LOG_DAYS: '90', VITE_VIEWER_CONTROLLER: '  Örnek   A.Ş.,\n İzmir ' });
  assert.deepEqual([c.logDays, c.controller], [90, 'Örnek A.Ş., İzmir']);
  for (const bad of ['0', '-1', '1.5', 'x', undefined]) assert.equal(makeViewerConfig({ VITE_VIEWER_LOG_DAYS: bad }).logDays, null);
  assert.ok(makeViewerConfig({ VITE_VIEWER_CONTROLLER: '<b>X Ltd</b>' }).controller.startsWith('['));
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

const LINE = (x1, y1, o = {}) => ({ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 }, ...o });
const tick = () => new Promise((r) => setTimeout(r, 0));

test('kilitli görüntüleyici: belge hiç kirlenmez (otomatik kurtarma, kapatma uyarısı, "kaydedilmemiş" sorusu yok)', async () => {
  const review = await import('../src/ext/review.js');
  const doc = new CadDocument();
  doc.load({ layers: [], blocks: [], entities: [LINE(5, 5)], header: {} }, 'a.dxf');
  setHost({ app: { message() {}, aliases: {} }, editor: { run: (c) => c, cancel() {} }, renderer: { request() {} }, doc, modelDoc: doc, toast() {} });
  await tick();
  assert.equal((await import('../src/ext/journal.js')).journal.enabled, false, 'işlem günlüğü kapalı');
  doc.dirty = true;
  review.lockReview(true);
  try {
    assert.equal(doc.dirty, false, 'kilitlenince temizlenir');
    doc.dirty = true;
    assert.equal(doc.dirty, false);
    // durum çubuğu GÖR / OTO ve özellikler panelinin yazdığı ek açıklama değişkenleri commit'ten geçmez
    for (const v of ['ANNOAUTOSCALE', 'ANNOALLVISIBLE', 'VCANNONEW']) { setSysvar(v, Number(getSysvar(v)) ? 0 : 1); assert.equal(doc.dirty, false, v); }
    doc.reorder([...doc.order], 'back');
    assert.equal(doc.dirty, false, 'reorder');
    doc.commit('uzak', [], null, { remote: true });
    assert.equal(doc.dirty, false, 'uzak değişiklik');
    doc.load({ layers: [], blocks: [], entities: [LINE(1, 1)], header: {} }, 'b.dxf');
    doc.dirty = true;
    assert.equal(doc.dirty, false, 'yeni dosyada da geçerli');
  } finally { review.lockReview(false); review.setActive(false, { quiet: true }); }
  doc.dirty = true;
  assert.equal(doc.dirty, true, 'kilit kalkınca olağan davranış');
  // kabuğun saklama / uyarı yollarının hepsi doc.dirty'ye bağlı: bağlantı koparsa bu test kırılır
  const main = rd('src/main.js');
  assert.deepEqual([...main.matchAll(/IDB\.put\('([^']+)'/g)].map((m) => m[1]).sort(), ['lisp-lib', 'lisp-vfs', 'recovery'], 'çizim yalnız recovery kaydında (LISP kayıtları çizim değildir)');
  assert.match(main, /if \(!doc\.dirty \|\| [^\n]*\) return;\n\s*try \{ await IDB\.put\('recovery'/);
  assert.match(main, /'beforeunload', \(e\) => \{ if \(anyDirty\(\)/); // Ü5.9: sekme yoksa (görüntüleyici) doğrudan doc.dirty
  assert.match(main, /function anyDirty\(\) \{ return EXT\.fileTabs \? EXT\.fileTabs\.anyDirty\(\) : !!doc\.dirty; \}/);
  assert.match(main, /const confirmDiscard = [^\n]*saver\.confirmUnsaved\(/);
  assert.match(rd('src/savedrawing.js'), /async function confirmUnsaved\([^\n]*\{\n\s*if \(!D\(\)\.dirty\) return true;/);
  assert.match(rd('src/viewer/app.js'), /body\.voltcad-viewer #stAnno/);
  // durum çubuğu düğmeleri #toggleGroup dışına taşır (src/ext/statusbar.js): gizleme kapsayıcıya bağlı olmamalı
  for (const k of ['snap', 'polar', 'otrack', 'dyn', 'ortho']) assert.ok(rd('src/viewer/app.js').includes(`body.voltcad-viewer [data-toggle="${k}"]`), k);
});

test('eski kurtarma kaydı görüntüleyici açılırken silinir; hata ya da kilit açılışı durdurmaz', async () => {
  const { clearRecovery } = await import('../src/viewer/recovery.js');
  const boot = rd('src/viewer/boot.js');
  assert.ok(boot.indexOf('await clearRecovery()') > 0 && boot.indexOf('await clearRecovery()') < boot.indexOf("import('../main.js')"));
  const kv = new Map([['recovery', 'çizim'], ['baska', 1]]);
  let created = 0, closed = 0;
  const later = (o, k) => queueMicrotask(() => o[k]?.());
  const fake = (fresh) => ({ open(name, v) {
    assert.deepEqual([name, v], ['voltcad', 1]);
    const r = { result: { createObjectStore: () => { created++; }, close: () => { closed++; }, transaction: () => { const tx = { objectStore: () => ({ delete: (k) => kv.delete(k) }) }; later(tx, 'oncomplete'); return tx; } } };
    queueMicrotask(() => { if (fresh) r.onupgradeneeded(); r.onsuccess(); });
    return r;
  } });
  assert.equal(await clearRecovery(fake(true)), true);
  assert.deepEqual([[...kv.keys()], created, closed], [['baska'], 1, 1]);
  assert.equal(await clearRecovery(fake(false)), true);
  assert.equal(created, 1);
  assert.equal(await clearRecovery(null), false);
  assert.equal(await clearRecovery({ open() { throw new Error('kapalı'); } }), false);
  assert.equal(await clearRecovery({ open: () => ({}) }, { timeoutMs: 5 }), false, 'yanıt gelmezse beklemez');
});

test('görüntüleyicide çift tık düzenleme penceresi açmaz: nesne seçilir, özellikler gösterilir', async () => {
  const { installViewerEdit } = await import('../src/viewer/app.js');
  const sel = new Set([9]), log = [];
  const app = { editEntity: () => assert.fail('düzenleme penceresi açılmamalı'), showTab: (n) => log.push(n) };
  const H = { app, editor: { sel, doc: { items: new Map([[1, {}]]) }, selectionChanged: () => log.push('sel') } };
  installViewerEdit(H);
  assert.equal(app.editEntity(1), true);
  assert.deepEqual([[...sel], log], [[1], ['sel', 'props']]);
  assert.equal(app.editEntity(5), false);
  const f = app.editEntity;
  installViewerEdit(H);
  assert.equal(app.editEntity, f, 'ikinci kurulum sarmaz');
});

test('görüntüleyicide tutamaca tıklama, sürükleme ve çift tık araç başlatmaz; çift tık özellikleri açar', async () => {
  const { installViewerEdit } = await import('../src/viewer/app.js');
  const { Editor } = await import('../src/editor.js');
  const make = (viewer) => {
    const log = [], grip = { id: 1, k: 'start', x: 10, y: 10 };
    const app = { editEntity: () => log.push('düzenle'), showTab: (n) => log.push(n), message() {}, prompt() {}, onTool: (n) => { if (n) log.push(n); } };
    const ed = Object.assign(Object.create(Editor.prototype), {
      app, tool: null, drag: null, pointers: new Map(), r: { selection: new Set([1]), view: { s: 1, cx: 0, cy: 0 }, toWorld: (x, y) => [x, y], toScreen: (x, y) => [x, y], request() {}, requestOverlay() {} },
      cursor: [10, 10], canvas: { setPointerCapture() {}, focus() {} },
      local: (e) => [e.x, e.y], updateCursor() {}, allGrips: () => [grip], tol: (n) => n, point: () => [10, 10],
      hitTest: () => 1, hitCandidates: () => [{ id: 1 }], boxSelect: () => [], selectionChanged() {},
      applyGrip: () => log.push('sürükle'), onGripHover: (g) => { if (g) log.push('menü'); },
    });
    Object.defineProperty(ed, 'doc', { value: { isLocked: () => false, isVisible: () => true, items: new Map([[1, { e: { type: 'LINE', layer: '0', startPoint: { x: 10, y: 10 }, endPoint: { x: 90, y: 10 } } }]]) } });
    if (viewer) installViewerEdit({ app, editor: ed });
    const ev = (x, y) => ({ x, y, pointerId: 1, button: 0, buttons: 1, pointerType: 'mouse', preventDefault() {} });
    return { ed, log, click: () => { ed.onDown(ev(10, 10)); ed.onUp(ev(10, 10)); }, ev };
  };
  const full = make(false); // denetim: tam düzenleyicide aynı hareket araç başlatır ve çift tık işlenmez
  full.click(); full.ed.onDblClick(full.ev(10, 10));
  assert.deepEqual(full.log, ['gripmode']); assert.equal(full.ed.tool?.name, 'gripmode');
  const v = make(true);
  v.ed.onMove(v.ev(10, 10));
  v.click(); v.click(); v.ed.onDblClick(v.ev(10, 10));
  assert.equal(v.ed.tool, null);
  assert.deepEqual(v.log, ['props']);
  v.ed.onDown(v.ev(10, 10)); v.ed.onUp(v.ev(60, 60));
  assert.deepEqual(v.log, ['props'], 'sürükleme pencere seçimidir');
});

test('durum çubuğu özelleştirme menüsü görüntüleyicinin gizlediği düğmeleri listelemez', async () => {
  const { HIDDEN_STATUS_ITEMS } = await import('../src/viewer/app.js');
  const { customizable } = await import('../src/ext/statusbar.js');
  const { STATUS_ITEMS } = await import('../src/cmdline/statusbar.js');
  assert.deepEqual([...HIDDEN_STATUS_ITEMS].sort(), ['dyn', 'ortho', 'otrack', 'pick', 'polar', 'qp', 'snap', 'ws']);
  assert.deepEqual(customizable(STATUS_ITEMS, HIDDEN_STATUS_ITEMS).map((x) => x.id), ['coords', 'grid', 'osnap', 'lwt', 'cycle', 'bg']);
  assert.equal(customizable(STATUS_ITEMS, undefined), STATUS_ITEMS, 'tam düzenleyicide hepsi');
});

test('görüntüleyici palet rayında yalnız görüntüleme panelleri kalır', () => {
  const css = fs.readFileSync(new URL('../src/viewer/app.js', import.meta.url), 'utf8');
  const rule = css.split('\n').find((l) => l.includes('.dock-rail'));
  assert.ok(rule?.includes('display: none'));
  assert.deepEqual([...rule.matchAll(/:not\(\[data-pid="([\w-]+)"\]\)/g)].map((m) => m[1]), ['layers', 'props', 'find', 'cmd']);
});

test('public/ süzgeci: yalnız sözleşme klasörü dışarıda', () => {
  for (const f of ['legal', 'legal/index.html', 'legal/en/kunye.html', './legal/kunye.html', 'legal\\en\\kunye.html']) assert.equal(isExcludedPublic(f), true, f);
  for (const f of ['favicon.svg', 'wasm/legal.wasm', 'legality.txt', 'icons/a.png', '']) assert.equal(isExcludedPublic(f), false, f);
});

function pdfHost() {
  const doc = new CadDocument();
  doc.load({ layers: [{ name: 'ESKI', colorIndex: 1 }], blocks: [], entities: [LINE(5, 5)], header: { INSUNITS: 6 } }, 'eski.dxf');
  const toasts = [], busy = [];
  const H = { modelDoc: doc, app: { fileName: 'eski.dxf' }, toast: (m, err) => toasts.push([m, !!err]), renderer: { zoomExtents() {} }, editor: { cancel() {}, sel: new Set([1]), currentLayer: 'ESKI' } };
  return { doc, H, toasts, busy, ctx: { busy: (on) => busy.push(on), ensureDrawing: () => assert.fail('ensureDrawing çağrılmamalı') } };
}
const fakeEngine = (o = {}) => ({ closed: 0, loadPdfjs: async () => ({}), openPdf: async () => ({}), inspectPdf: async () => ({ pages: o.pages || 1, ocgs: [] }),
  async closePdf() { this.closed++; }, importPdfDoc: async (_pdf, opts) => { o.seen?.push(opts); if (o.fail) throw new Error('bozuk'); return o.result; } });

test('PDF açma: yeni çizim olarak tek adımda yüklenir; commit, geri alma, günlük kaydı yok; seçenek sorulmaz', async () => {
  const { installPdfOpen } = await import('../src/viewer/pdfopen.js');
  const { canOpenInViewer } = await import('../src/viewer/app.js');
  const review = await import('../src/ext/review.js');
  const { doc, H, toasts, ctx, busy } = pdfHost();
  const reg = { fileImporters: { pdf: async () => assert.fail('düzenleyici içe aktarıcısı çalışmamalı') } };
  const orig = reg.fileImporters.pdf;
  const seen = [], commits = [];
  const engine = fakeEngine({ seen, result: { entities: [LINE(1, 0, { layer: 'Duvar', lineType: 'PDF_1' }), LINE(0, 1)], layers: [{ name: 'Duvar', color: '#ff8000' }, { name: 'Gizli', color: '#ffffff', off: true }], linetypes: [{ name: 'PDF_1', pattern: [3, -2], desc: '' }], page: 1, pages: 1, pageList: [1] } });
  const hook = ({ op }) => commits.push(op);
  registry.commitHooks.push(hook);
  review.lockReview(true);
  const undo = installPdfOpen(reg, { hostFn: () => H, engine, ask: () => assert.fail('tek sayfada sorulmamalı') });
  try {
    assert.equal(await reg.fileImporters.pdf('kutu.pdf', new ArrayBuffer(0), ctx), true);
  } finally { review.lockReview(false); review.setActive(false, { quiet: true }); registry.commitHooks.splice(registry.commitHooks.indexOf(hook), 1); }
  assert.equal(doc.items.size, 2, 'yalnız PDF içeriği');
  assert.deepEqual([doc.name, H.app.fileName, doc.units, H.editor.currentLayer], ['kutu.pdf', 'kutu.pdf', 4, '0']);
  assert.ok(!doc.layers.has('ESKI'));
  assert.equal(doc.layers.get('Duvar').color.toLowerCase(), '#ff8000');
  assert.equal(doc.layers.get('Gizli').off, true);
  assert.ok(doc.ltypes.has('PDF_1'));
  assert.deepEqual([doc.dirty, doc.undoStack.length, commits.length], [false, 0, 0], 'commit kancaları (işlem günlüğü) çalışmaz');
  assert.deepEqual([seen[0].units, seen[0].scale, seen[0].rotation, seen[0].pages], [4, 1, 0, '1']);
  assert.deepEqual([engine.closed, busy.at(-1), toasts.length, toasts[0][1]], [1, false, 1, false]);
  assert.equal(installPdfOpen(reg)(), undefined, 'ikinci kurulum sarmaz');
  undo();
  assert.equal(reg.fileImporters.pdf, orig);
  for (const n of ['a.dwg', 'B.DXF', 'c.pdf']) assert.ok(canOpenInViewer(n), n);
  for (const n of ['a.lsp', 'b.scr', 'c.vcad', 'd.csv', 'e.png', 'dwg', '']) assert.ok(!canOpenInViewer(n), n);
});

test('PDF açma: vektörsüz ya da bozuk PDF ve vazgeçme açık çizime dokunmaz; çok sayfada yalnız sayfa sorulur', async () => {
  const { createPdfOpener } = await import('../src/viewer/pdfopen.js');
  const err = console.error; console.error = () => {};
  try {
    for (const [ad, o, ask, hata] of [['taranmış', { result: { entities: [], layers: [{ name: 'X' }] } }, null, true], ['bozuk', { fail: true }, null, true], ['vazgeç', { pages: 3 }, async () => null, false]]) {
      const { doc, H, toasts, ctx, busy } = pdfHost();
      const engine = fakeEngine(o), before = [...doc.order];
      assert.equal(await createPdfOpener({ hostFn: () => H, engine, ask })('yeni.pdf', new ArrayBuffer(0), ctx), false, ad);
      assert.deepEqual([[...doc.order], doc.name, H.app.fileName, doc.units], [before, 'eski.dxf', 'eski.dxf', 6], ad);
      assert.ok(doc.layers.has('ESKI') && !doc.layers.has('X'), ad);
      assert.equal(toasts.some((x) => x[1]), hata, ad);
      assert.deepEqual([engine.closed, busy.at(-1)], [1, false], ad);
    }
  } finally { console.error = err; }
  const { H, ctx } = pdfHost();
  const seen = [];
  const engine = fakeEngine({ pages: 3, seen, result: { entities: [LINE(1, 0)], pageList: [2], page: 2, pages: 3 } });
  assert.equal(await createPdfOpener({ hostFn: () => H, engine, ask: async (_H, _n, info) => (assert.equal(info.pages, 3), '2') })('c.pdf', new ArrayBuffer(0), ctx), true);
  assert.equal(seen[0].pages, '2');
});

test('gizlilik (KVKK m. 10), Hakkında / Lisans (GPL-3) ve yardım metinleri', async () => {
  const { privacyParagraphs, aboutParagraphs, aboutLinks, helpRows } = await import('../src/viewer/dialogs.js');
  const cfg = makeViewerConfig({ VITE_VIEWER_DOMAIN: 'g.ornek.com.tr', VITE_VIEWER_CONTACT: 'kvkk@ornek.com.tr', VITE_VIEWER_CONTROLLER: 'Örnek Yazılım Ltd. Şti., Ankara', VITE_VIEWER_LOG_DAYS: '365', VITE_VIEWER_VERSION: '1.2.3', VITE_VIEWER_COMMIT: 'abc123', VITE_VIEWER_SOURCE_URL: 'https://ornek.com.tr/v{version}' });
  const p = privacyParagraphs(cfg).join('\n');
  for (const [ad, re] of Object.entries({ sorumlu: /Veri sorumlusu.*Örnek Yazılım Ltd\. Şti\., Ankara/, amaç: /İşlenen veri ve amaç:.*IP adresi/, sebep: /Hukuki sebep: KVKK m\. 5\/2\(f\)/, toplama: /Toplama yöntemi:/, aktarım: /Aktarım:.*barındıran hizmet sağlayıcı/, saklama: /Saklama süresi:.*365 gün/, haklar: /m\. 11\):.*öğrenme.*düzelttirme.*silinmesini.*itiraz.*zararın giderilmesini/, başvuru: /kvkk@ornek\.com\.tr/, alan: /g\.ornek\.com\.tr/ })) assert.match(p, re, ad);
  assert.doesNotMatch(privacyParagraphs(makeViewerConfig({})).join('\n'), /null|undefined|NaN/);
  const a = aboutParagraphs(cfg).join('\n');
  for (const x of ['1.2.3', 'abc123', 'Copyright (C)', 'GPL-3.0-or-later', 'GARANTİ', 'LibreDWG']) assert.ok(a.includes(x), x);
  assert.deepEqual(aboutLinks(cfg).map((l) => l[1]), ['https://ornek.com.tr/v1.2.3', './LICENSE.txt', './THIRD-PARTY.txt']);
  // yardımda yalnız izinli komutlar; düzenleme / kaydetme kısayolu yok
  const rows = helpRows();
  for (const [k, , cmd] of rows) if (cmd) { assert.equal(classifyCommand(cmd), 'allow', k); assert.ok(keptNames.has(cmd), k); }
  assert.doesNotMatch(rows.map((r) => r[0]).join(' '), /Ctrl|PL\b|ERASE|PLOT/);
  for (const c of ['dist', 'area', 'list', 'pan', 'zoomext', 'reviewpdf', 'reviewprint', 'reviewpublish']) assert.ok(rows.some((r) => r[2] === c), c);
  const en = JSON.parse(rd('src/locales/en/u-u6-6-web-goruntuleyici.json'));
  for (const s of privacyParagraphs(VIEWER_CONFIG).slice(4, 8)) assert.ok(en[s], `İngilizce çeviri: ${s}`);
});

test('pafta iletisi görüntüleyicide düzenleme ipucu (MV, çift tık) içermez', async () => {
  const { viewerPrompt } = await import('../src/viewer/app.js');
  const doc = { layouts: [{ name: 'A3', viewports: [1, 2] }] }, app = { inLayout: true, layoutIndex: 0 };
  const tpl = rd('src/main.js').match(/t\('(Pafta: \{name\} — \{n\} pencere \(MV[^']*)'/)[1];
  const msg = tpl.replace('{name}', 'A3').replace('{n}', '2');
  assert.equal(viewerPrompt(msg, app, doc), 'Pafta: A3 — 2 pencere');
  assert.equal(viewerPrompt('Komut:', app, doc), 'Komut:');
  assert.equal(viewerPrompt(msg, { inLayout: false }, doc), msg);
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
  assert.equal(big.paper, 'A0'); assert.equal(big.scaleN, null); assert.equal(big.scaleText, null);
  const model = viewPdfJob({ viewRect: [0, 0, 100, 50], extents: [0, 0, 1, 1] });
  assert.deepEqual([model.paper, model.landscape, model.scaleN, model.window], ['A3', true, null, [0, 0, 100, 50]]);
  assert.deepEqual(viewPdfJob({ viewRect: null, extents: [0, 0, 10, 40] }).window, [0, 0, 10, 40]);
  assert.equal(viewPdfJob({ viewRect: [0, 0, 0, 0], extents: null }), null);
  assert.equal(viewPdfJob({}), null);
  // kalınlık ve siyah-beyaz: PUBLISH'in kullandığı plotState varsayılanlarıyla aynı
  const st = rd('src/main.js').match(/const plotState = \{[^}]*mono: (\w+), lineMm: ([\d.]+), useLw: (\w+)/);
  for (const j of [lay, model]) assert.deepEqual([String(j.mono), String(j.lineMm), String(j.useLw)], st.slice(1));
});

/** PDF'in ilk sayfasının kutusu ve açılmış içerik akışları. */
function pdfContent(bytes) {
  const b = Buffer.from(bytes), s = b.toString('latin1');
  const out = [];
  for (const m of s.matchAll(/stream\r?\n/g)) { if (s.slice(m.index - 3, m.index) === 'end') continue; try { out.push(zlib.inflateSync(b.subarray(m.index + m[0].length)).toString('latin1')); } catch { /* sıkıştırılmamış */ } }
  return { box: s.match(/\/MediaBox\s*\[([^\]]+)\]/)[1].trim().split(/\s+/).map(Number), text: out.join('\n') };
}

test('REVIEWPDF çıktısı: pafta kâğıdı çizim biriminden bağımsız (inç, cm, m), 1:1; kalınlıklar PDF içeriğinde', async () => {
  const { viewPdfJob } = await import('../src/ext/reviewprint.js');
  const { plotPdf } = await import('../src/pdf.js');
  const { unitToMeter } = await import('../src/calc.js');
  const MM = 72 / 25.4;
  for (const [units, limits, box, boyu] of [[4, [0, 0, 420, 297], [420, 297], 100], [1, [0, 0, 420, 297], [420, 297], 100], [5, [0, 0, 420, 297], [420, 297], 100], [6, [0, 0, 420, 297], [420, 297], 100], [1, [0, 0, 11, 8.5], [420, 297], 0], [1, [0, 0, 17, 11], [594, 420], 5]]) {
    const doc = new CadDocument();
    doc.load({ layers: [], blocks: [], entities: [], header: { INSUNITS: units } }, 'p.dxf');
    const paperDoc = doc.paperDoc({ name: 'P', entities: [{ type: 'LINE', layer: '0', startPoint: { x: 1, y: 1, z: 0 }, endPoint: { x: 1 + (boyu || 5), y: 1, z: 0 } }], viewports: [] });
    const job = viewPdfJob({ inLayout: true, layout: { limits, viewports: [] }, unitMm: unitToMeter(units) * 1000, modelDoc: doc });
    const ad = `INSUNITS ${units}, ${limits}`;
    const { box: mb, text } = pdfContent((await plotPdf(paperDoc, job)).bytes);
    assert.ok(Math.abs(mb[2] - box[0] * MM) < 1 && Math.abs(mb[3] - box[1] * MM) < 1, `${ad}: kutu ${mb}, iş ${job.paper}`);
    assert.equal(job.scaleText, '1:1', ad);
    const m = text.match(/([\d.]+) ([\d.]+) m\s+([\d.]+) ([\d.]+) l/);
    const beklenen = (boyu || 5) * (Math.max(limits[2], limits[3]) < 100 ? 25.4 : 1);
    assert.ok(Math.abs((m[3] - m[1]) / MM - beklenen) < 0.05, `${ad}: çizgi ${(m[3] - m[1]) / MM} mm, beklenen ${beklenen}`);
  }
  // kalınlıklar: nesne 2,00 mm · katman 1,00 mm · polyline genişliği · varsayılan 0,18 mm
  const doc = new CadDocument();
  doc.load({ layers: [{ name: 'K', colorIndex: 1, lineweight: 100 }], blocks: [], header: { INSUNITS: 4 },
    entities: [LINE(100, 0, { lineweight: 200 }), LINE(0, 100, { layer: 'K' }), LINE(100, 100),
      { type: 'LWPOLYLINE', layer: '0', constantWidth: 5, vertices: [{ x: 0, y: 50 }, { x: 100, y: 50 }] }] }, 'k.dxf');
  const job = viewPdfJob({ viewRect: [-10, -10, 200, 130], unitMm: 1, modelDoc: doc });
  const { text } = pdfContent((await plotPdf(doc, job)).bytes);
  const ws = [...text.matchAll(/(?:^|\s)([\d.]+) w(?=\s|$)/g)].map((m) => +m[1] / MM);
  for (const mm of [2, 1, 0.18]) assert.ok(ws.some((w) => Math.abs(w - mm) < 0.01), `${mm} mm yok: ${ws}`);
  assert.ok(ws.some((w) => w > 5), `polyline genişliği yok: ${ws}`);
});

test('inceleme çubuğu çizim alanının içinde, sarmadan kayar; ek açıklama ölçeği denetimleri engellenir', () => {
  const s = rd('src/ext/review.js');
  const bar = s.slice(s.indexOf('body.review-mode .rv-bar {'), s.indexOf('.rv-bar .rv-badge'));
  assert.match(bar, /position: absolute/); assert.match(bar, /flex-wrap: nowrap/); assert.match(bar, /overflow-x: auto/); assert.match(bar, /max-width: calc\(100% - 16px\)/);
  assert.match(s, /getElementById\('canvasWrap'\) \|\| document\.body\)\.append\(bar\)/);
  assert.match(s, /el\.closest\('#stAnno'\)/);
  assert.match(s, /body\.review-locked \.rv-bar \.rv-badge \{ display: none; \}/);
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
  for (const a of ['.dwg', '.dxf', '.pdf', 'application/pdf', 'application/octet-stream']) assert.ok(m.share_target.params.files[0].accept.includes(a), a);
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
