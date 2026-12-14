// Electron ana süreç paketleme adımı (Dalga 4 p0-finish, karar K-X2): tools/build-electron.mjs.
// electron/*.cjs kaynaktır; paketlenmiş uygulama dist-electron/main.cjs + preload.cjs'i çalıştırır. Ana süreçteki
// npm bağımlılıkları pakete gömülür, çünkü build.files "!node_modules/**/*" ile node_modules'ü dışarıda bırakır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpDir } from './_env.js';
import {
  ROOT, OUT_DIR, ENTRIES, ASAR_REQUIRED, buildElectron, findRequires, isAllowedExternal, unbundledRequires, findAsars, verifyAsarEntries,
  OPTIONAL_EXTERNALS, usesOwnDirname, splitByFreshness, MTIME_SLACK_MS,
} from '../tools/build-electron.mjs';

const require = createRequire(import.meta.url);
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// ---------- package.json ----------
test('package.json: main paketlenmiş ana süreci gösterir, build adımı paketi üretir', () => {
  assert.equal(OUT_DIR, 'dist-electron');
  assert.equal(pkg.main, `${OUT_DIR}/main.cjs`);
  assert.deepEqual(Object.keys(ENTRIES), ['main', 'preload']);
  for (const src of Object.values(ENTRIES)) assert.ok(fs.existsSync(path.join(ROOT, src)), `kaynak giriş yok: ${src}`);
  assert.match(pkg.scripts.build, /vite build/);
  assert.match(pkg.scripts.build, /tools\/build-electron\.mjs/);
  assert.match(pkg.scripts['build:electron'], /tools\/build-electron\.mjs/);
  // "npm run electron" ve bütün dist:* betikleri paketi üreten build'i çağırır
  for (const k of ['electron', 'dist:win', 'dist:mac', 'dist:linux', 'dist:all']) assert.match(pkg.scripts[k], /^npm run build && /, k);
});

test('package.json build.files: paket girer, electron/ kaynakları ve node_modules girmez', () => {
  const f = pkg.build.files;
  assert.ok(f.includes(`${OUT_DIR}/**/*`));
  assert.ok(f.includes('dist/**/*'));
  assert.ok(f.includes('!node_modules/**/*'), 'node_modules hâlâ dışarıda (bağımlılıklar pakete gömülür)');
  assert.ok(!f.some((x) => /^electron\//.test(x)), 'electron/ kaynakları pakete girmemeli: main bundle kullanılır');
  assert.ok(!('extraMetadata' in pkg.build && 'main' in pkg.build.extraMetadata), 'main tek yerde (package.json main) tanımlı olmalı');
});

test('package.json mac: yerel ağ izni açıklaması (NSLocalNetworkUsageDescription) Türkçe + İngilizce', () => {
  const d = pkg.build.mac.extendInfo.NSLocalNetworkUsageDescription;
  assert.equal(typeof d, 'string');
  assert.match(d, /yerel ağ/);
  assert.match(d, /local network/);
  assert.match(d, /yalnızca siz/, 'izin metni ağın varsayılan kapalı / isteğe bağlı olduğunu söylemeli');
  assert.ok(d.length < 400);
  // mevcut plist anahtarları korunur
  assert.equal(pkg.build.mac.extendInfo.NSHumanReadableCopyright, 'GPL-3.0-or-later');
  assert.ok(Array.isArray(pkg.build.mac.extendInfo.UTExportedTypeDeclarations));
});

test('.gitignore: derleme çıktısı dist-electron/ depoya girmez', () => {
  const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split(/\r?\n/);
  assert.ok(gi.includes(`${OUT_DIR}/`));
});

// ---------- saf yardımcılar ----------
test('findRequires / isAllowedExternal / unbundledRequires', () => {
  const code = `
    const a = require('electron'); const b = require("node:fs"); const c = require('path');
    // require('yorumdaki-paket')
    /* require('blok-yorum') */
    const d = require('ws'); import('bonjour-service'); const e = require('./yerel.cjs');
    const u = 'http://x.invalid/a'; // url içindeki // yorum sayılmaz
  `;
  assert.deepEqual(findRequires(code).sort(), ['./yerel.cjs', 'bonjour-service', 'electron', 'node:fs', 'path', 'ws']);
  for (const id of ['electron', 'electron/main', 'node:fs', 'fs', 'fs/promises', 'path', 'node:crypto']) assert.ok(isAllowedExternal(id), id);
  for (const id of ['ws', 'bonjour-service', './yerel.cjs', '../x', 'electron-store']) assert.ok(!isAllowedExternal(id), id);
  assert.deepEqual(unbundledRequires(code).sort(), ['./yerel.cjs', 'bonjour-service', 'ws']);
});

test('verifyAsarEntries / findAsars: eksik dosya, kaynak sızıntısı ve node_modules yakalanır', () => {
  const ok = [...ASAR_REQUIRED, '/dist/assets/a.js', '/build/icon.png'];
  assert.deepEqual(verifyAsarEntries(ok, `${OUT_DIR}/main.cjs`), []);
  // Windows'ta @electron/asar ters eğik çizgi döndürür
  assert.deepEqual(verifyAsarEntries(ok.map((p) => p.replace(/\//g, '\\')), `${OUT_DIR}/main.cjs`), []);
  const bad = verifyAsarEntries(['/package.json', '/dist/index.html', '/electron/main.cjs', '/node_modules/ws/index.js'], 'yok/main.cjs');
  assert.ok(bad.some((p) => p.includes(`${OUT_DIR}/main.cjs`)));
  assert.ok(bad.some((p) => p.includes('main paket içinde yok')));
  assert.ok(bad.some((p) => p.includes('/electron/main.cjs')));
  assert.ok(bad.some((p) => p.includes('node_modules')));

  const dir = tmpDir('vc-asar-');
  for (const sub of ['win-unpacked/resources', 'mac-arm64/VoltCAD Viewer.app/Contents/Resources', 'linux-unpacked/resources']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
    fs.writeFileSync(path.join(dir, sub, 'app.asar'), '');
  }
  fs.mkdirSync(path.join(dir, 'win-unpacked/resources/app.asar.unpacked'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'win-unpacked/resources/app.asar.unpacked/app.asar'), '');
  assert.equal(findAsars(dir).length, 3);
});

// ---------- gerçek paketleme ----------
test('fikstür: npm bağımlılığı ve yerel modül pakete gömülür, electron + yerleşikler dışarıda, __dirname çıktı klasörüdür', async () => {
  const root = tmpDir('vc-ebundle-');
  const w = (rel, s) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
  // node_modules'te sahte bir CommonJS paketi (ws / bonjour-service yerine) ve onun bağımlılığı
  w('node_modules/sahte-dep/package.json', JSON.stringify({ name: 'sahte-dep', version: '1.0.0', main: 'lib/index.js' }));
  w('node_modules/sahte-dep/lib/index.js', "const alt = require('sahte-alt'); exports.selam = (x) => 'merhaba ' + x + alt.ek;");
  w('node_modules/sahte-alt/package.json', JSON.stringify({ name: 'sahte-alt', version: '1.0.0', main: 'index.js' }));
  w('node_modules/sahte-alt/index.js', "module.exports = { ek: '!' };");
  w('electron/yardimci.cjs', "const path = require('node:path'); module.exports = { kok: () => path.join(__dirname, '..', 'dist') };");
  w('electron/main.cjs', [
    "let el = null; try { el = require('electron'); } catch { el = 'yok'; }",
    "const os = require('os');",
    "const dep = require('sahte-dep');",
    "const y = require('./yardimci.cjs');",
    "process.stdout.write(JSON.stringify({ s: dep.selam('dünya'), dist: y.kok(), dir: __dirname, el: typeof el, eol: typeof os.EOL }));",
  ].join('\n'));
  w('electron/preload.cjs', "const { contextBridge } = (() => { try { return require('electron'); } catch { return {}; } })(); module.exports = !!contextBridge;");

  const { outDir, files, warnings } = await buildElectron({ root, logLevel: 'silent', quiet: true });
  assert.deepEqual(warnings, [], 'sahte bağımlılıklar __dirname kullanmıyor');
  assert.equal(outDir, path.join(root, OUT_DIR));
  assert.deepEqual(fs.readdirSync(outDir).sort(), ['main.cjs', 'preload.cjs']);
  const code = fs.readFileSync(files.main, 'utf8');
  assert.deepEqual(unbundledRequires(code), []);
  assert.ok(findRequires(code).includes('electron'), "require('electron') dışarıda kalmalı");
  assert.doesNotMatch(code, /require\(["']sahte-dep["']\)/);
  assert.match(code, /merhaba/);

  // node_modules'ü sil: paket kendi başına çalışmalı (paketlenmiş uygulamada node_modules yoktur)
  fs.rmSync(path.join(root, 'node_modules'), { recursive: true, force: true });
  const out = JSON.parse(execFileSync(process.execPath, [files.main], { cwd: root, encoding: 'utf8' }));
  assert.equal(out.s, 'merhaba dünya!');
  assert.equal(out.dir, outDir);
  assert.equal(out.dist, path.join(root, 'dist'), '__dirname tabanlı ../dist yolu electron/ ile aynı derinlikte kalır');
  assert.equal(out.eol, 'string');
});

test('isteğe bağlı yerel eklentiler (ws: bufferutil, utf-8-validate) dış bırakılır; usesOwnDirname', () => {
  assert.deepEqual([...OPTIONAL_EXTERNALS].sort(), ['bufferutil', 'utf-8-validate']);
  for (const id of OPTIONAL_EXTERNALS) assert.ok(isAllowedExternal(id), id);
  assert.deepEqual(unbundledRequires("try { require('bufferutil') } catch {} require('ws')"), ['ws']);
  assert.ok(usesOwnDirname("fs.readFileSync(path.join(__dirname, 'veri.json'))"));
  assert.ok(usesOwnDirname('const f = __filename;'));
  assert.ok(!usesOwnDirname("// __dirname yorumda\n/* __filename */ const a = 1;"));
  assert.ok(!usesOwnDirname('const my__dirnameX = 1;'));
});

test('fikstür: ws benzeri try/catch isteğe bağlı require kurulu değilken derleme geçer, paket node_modules olmadan çalışır', async () => {
  const root = tmpDir('vc-ebundle-opt-');
  const w = (rel, s) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
  // ws 8'in deseni: isteğe bağlı .node eklentileri try/catch ile denenir; burada kurulu DEĞİLLER
  w('node_modules/sahte-ws/package.json', JSON.stringify({ name: 'sahte-ws', version: '1.0.0', main: 'index.js' }));
  w('node_modules/sahte-ws/index.js', [
    "let bu; try { bu = require('bufferutil'); } catch { bu = null; }",
    "let uv; try { uv = require('utf-8-validate'); } catch (e) { uv = null; }",
    'exports.has = !!bu || !!uv;',
    'exports.dir = __dirname;',
  ].join('\n'));
  w('electron/main.cjs', "const ws = require('sahte-ws'); process.stdout.write(JSON.stringify({ has: ws.has, dir: ws.dir }));");
  w('electron/preload.cjs', 'module.exports = 1;');

  const { outDir, files, warnings } = await buildElectron({ root, logLevel: 'silent', quiet: true });
  const code = fs.readFileSync(files.main, 'utf8');
  assert.deepEqual(unbundledRequires(code), []);
  assert.ok(findRequires(code).includes('bufferutil'), 'isteğe bağlı eklenti dışarıda bırakılır');
  // gömülü bağımlılığın __dirname'i dist-electron/ olur: uyarı verilir
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /node_modules\/sahte-ws\/index\.js/);

  fs.rmSync(path.join(root, 'node_modules'), { recursive: true, force: true });
  const out = JSON.parse(execFileSync(process.execPath, [files.main], { cwd: root, encoding: 'utf8' }));
  assert.equal(out.has, false, 'eklenti yokken saf JS yoluna düşer');
  assert.equal(out.dir, outDir, 'belgelenen sınır: gömülü bağımlılığın __dirname değeri çıktı klasörüdür');
});

test('splitByFreshness: release/ altındaki eski app.asar\'lar bu derlemenin denetimine girmez', () => {
  const t = { a: 10_000, b: 50_000, c: 100_000 - MTIME_SLACK_MS + 1, d: 100_500 };
  const m = (p) => t[p];
  assert.deepEqual(splitByFreshness(['a', 'b', 'c', 'd'], 100_000, m), { fresh: ['c', 'd'], stale: ['a', 'b'] });
  assert.deepEqual(splitByFreshness(['a', 'b'], null, m), { fresh: ['a', 'b'], stale: [] }, 'referans yoksa (--all) hepsi denetlenir');
  // gerçek dosya mtime'ı ile
  const dir = tmpDir('vc-asar-mtime-');
  const eski = path.join(dir, 'eski.asar'), yeni = path.join(dir, 'yeni.asar');
  fs.writeFileSync(eski, ''); fs.writeFileSync(yeni, '');
  const now = Date.now() / 1000;
  fs.utimesSync(eski, now - 3600, now - 3600);
  assert.deepEqual(splitByFreshness([eski, yeni], (now - 60) * 1000), { fresh: [yeni], stale: [eski] });
});

test('fikstür: paketlenemeyen giriş açık hata verir', async () => {
  const root = tmpDir('vc-ebundle-yok-');
  await assert.rejects(buildElectron({ root, logLevel: 'silent', entries: { main: 'electron/yok.cjs' } }), /giriş bulunamadı/);
});

test('gerçek electron/main.cjs + preload.cjs: tek dosya, yalnız electron + Node yerleşikleri dışarıda', async () => {
  const outDir = tmpDir('vc-ebundle-gercek-');
  const { files, warnings } = await buildElectron({ outDir, logLevel: 'silent', quiet: true });
  assert.deepEqual(warnings, []);
  assert.deepEqual(fs.readdirSync(outDir).sort(), ['main.cjs', 'preload.cjs']);
  for (const [name, f] of Object.entries(files)) {
    const code = fs.readFileSync(f, 'utf8');
    const reqs = findRequires(code);
    assert.deepEqual(unbundledRequires(code), [], name);
    assert.ok(!reqs.some((r) => r.startsWith('.')), `${name}: göreli require kalmamalı`);
    assert.ok(reqs.includes('electron'), name);
    // bundle geçerli JS (yalnız sözdizimi; electron modülü olmadan çalıştırılmaz)
    execFileSync(process.execPath, ['--check', f]);
  }
  const main = fs.readFileSync(files.main, 'utf8');
  // __dirname tabanlı yollar (dist, preload, yerelleştirme katalogları) korunur
  assert.match(main, /path\.join\(__dirname, "\.\.", "dist"\)/);
  assert.match(main, /path\.join\(__dirname, "preload\.cjs"\)/);
  assert.match(main, /"\.\.", "dist", "locales"/);
  // preload korumalı alanda (sandbox) çalışır: başka dosya require edemez
  const pre = fs.readFileSync(files.preload, 'utf8');
  assert.deepEqual(findRequires(pre), ['electron']);
  assert.match(pre, /exposeInMainWorld\("desktop"/);
});

test('iş akışları: paketleme denetimi app.asar içeriğini doğrular', { skip: (() => { try { require.resolve('js-yaml'); return false; } catch { return 'js-yaml yok'; } })() }, () => {
  const yaml = require('js-yaml');
  const wf = (n) => yaml.load(fs.readFileSync(path.join(ROOT, '.github/workflows', n), 'utf8'));
  const ci = wf('ci.yml'), rel = wf('release.yml');
  const runs = (job) => job.steps.map((s) => s.run || '').join('\n');
  assert.match(runs(ci.jobs.pack), /npm run build/);
  assert.match(runs(ci.jobs.pack), /npm run verify:release/);
  assert.match(runs(rel.jobs.build), /npm run build/);
  assert.match(runs(rel.jobs.build), /npm run verify:release/);
  assert.match(pkg.scripts['verify:release'], /--verify-release release/);
  assert.doesNotMatch(pkg.scripts['verify:release'], /--all/, 'varsayılan: yalnız bu derlemenin paketleri denetlenir');
});
