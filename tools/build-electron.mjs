#!/usr/bin/env node
// Electron ana süreç + preload paketleme adımı (Dalga 4, karar K-X2).
//
// package.json → build.files içindeki "!node_modules/**/*" kuralı paketlenmiş uygulamaya node_modules
// koymaz; bu yüzden ana süreç bir npm paketi (ör. 4E'de ws, bonjour-service) require ederse paket açılışta çöker.
// Bu betik electron/main.cjs ve electron/preload.cjs'i Vite'ın SSR derlemesiyle (Rolldown) TEK DOSYAYA paketler:
// yerel modüller (./platform.cjs …) ve node_modules bağımlılıkları içeri alınır; yalnız 'electron' ve Node
// yerleşik modülleri dışarıda kalır. Çıktı dist-electron/ altına yazılır; electron/ ile aynı derinlikte olduğu
// için kaynaktaki __dirname tabanlı yollar ('../dist', '../src/locales', 'preload.cjs') aynen çalışır.
//
// Kaynak gerçeği electron/*.cjs'tir; dist-electron/ derleme çıktısıdır (git'e girmez).
// Her giriş ayrı derlenir: korumalı alandaki (sandbox) preload ortak bir parça (chunk) dosyasını require edemez.
//
// Kullanım:
//   node tools/build-electron.mjs                       → dist-electron/main.cjs + preload.cjs
//   node tools/build-electron.mjs --verify-release release
//                                                       → release/ altındaki her app.asar'ın paketi içerdiğini denetler
import fs from 'node:fs';
import path from 'node:path';
import { builtinModules, createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
export const OUT_DIR = 'dist-electron';
/** Paketlenen girişler: çıktı adı → kaynak (kök göreli). */
export const ENTRIES = { main: 'electron/main.cjs', preload: 'electron/preload.cjs' };
/** Paketlenmiş uygulamada (app.asar) bulunması gereken dosyalar. */
export const ASAR_REQUIRED = [`/${OUT_DIR}/main.cjs`, `/${OUT_DIR}/preload.cjs`, '/dist/index.html', '/package.json'];

const BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
/** Paket dışında kalmasına izin verilen modül: Electron'un kendi modülleri ve Node yerleşikleri. */
export function isAllowedExternal(id) {
  if (id === 'electron' || id.startsWith('electron/')) return true;
  if (id.startsWith('node:')) return true;
  return BUILTINS.has(id) || BUILTINS.has(id.split('/')[0]);
}

/** Koddaki statik require('…') / import('…') hedefleri (yorumlar kabaca ayıklanır). */
export function findRequires(code) {
  const src = String(code).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
  const out = new Set();
  for (const m of src.matchAll(/\b(?:require|import)\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g)) out.add(m[2]);
  for (const m of src.matchAll(/\bfrom\s+(['"])([^'"]+)\1/g)) out.add(m[2]);
  return [...out];
}

/** Paketlenmiş çıktıda kalan, izin verilmeyen (paketlenmemiş) modüller. */
export function unbundledRequires(code) {
  return findRequires(code).filter((id) => !isAllowedExternal(id));
}

/**
 * Girişleri tek tek CommonJS dosyalarına paketler.
 * @param {{root?:string, outDir?:string, entries?:Record<string,string>, logLevel?:string, minify?:boolean}} [o]
 * @returns {Promise<{outDir:string, files:Record<string,string>}>}
 */
export async function buildElectron({ root = ROOT, outDir = path.join(root, OUT_DIR), entries = ENTRIES, logLevel = 'warn', minify = false } = {}) {
  // Vite kökün node_modules'ünden çözülür (test fikstürleri kendi kökünü verebilir)
  const { build } = await import('vite');
  outDir = path.resolve(root, outDir);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const files = {};
  for (const [name, rel] of Object.entries(entries)) {
    const input = path.resolve(root, rel);
    if (!fs.existsSync(input)) throw new Error(`giriş bulunamadı: ${rel}`);
    await build({
      configFile: false,
      envDir: false,
      root,
      logLevel,
      publicDir: false,
      resolve: { conditions: ['node'], mainFields: ['main', 'module'] },
      // noExternal: true → node_modules bağımlılıkları da pakete girer; ssr.external yalnız Electron'u dışarıda bırakır
      ssr: { target: 'node', noExternal: true, external: ['electron'] },
      build: {
        ssr: true,
        outDir,
        emptyOutDir: false,
        copyPublicDir: false,
        target: 'node22',
        minify,
        sourcemap: false,
        reportCompressedSize: false,
        rolldownOptions: {
          input: { [name]: input },
          external: (id) => isAllowedExternal(id),
          output: { format: 'cjs', entryFileNames: '[name].cjs', codeSplitting: false, exports: 'auto' },
        },
      },
    });
    const out = path.join(outDir, `${name}.cjs`);
    if (!fs.existsSync(out)) throw new Error(`${name}: çıktı yazılmadı (${out})`);
    const left = unbundledRequires(fs.readFileSync(out, 'utf8'));
    if (left.length) throw new Error(`${name}: paketlenmemiş modül kaldı: ${left.join(', ')}`);
    files[name] = out;
  }
  // Vite derleme listesi yazmışsa (.vite/manifest) ya da fazladan parça oluştuysa: yalnız girişler kalmalı
  const extra = fs.readdirSync(outDir).filter((f) => !Object.keys(entries).some((n) => f === `${n}.cjs`));
  if (extra.length) throw new Error(`beklenmeyen çıktı dosyaları: ${extra.join(', ')} (preload sandbox'ta parça dosyası yükleyemez)`);
  return { outDir, files };
}

/** dir altındaki app.asar dosyaları (electron-builder --dir çıktısı: win-unpacked, mac*, linux-unpacked). */
export function findAsars(dir, depth = 6) {
  const out = [];
  const walk = (d, n) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isFile() && e.name === 'app.asar') out.push(p);
      else if (e.isDirectory() && n > 0 && !e.name.endsWith('.asar.unpacked')) walk(p, n - 1);
    }
  };
  walk(dir, depth);
  return out.sort();
}

/** Bir app.asar'ın girdi listesini denetler: paket dosyaları var, electron/ kaynakları ve node_modules yok. */
export function verifyAsarEntries(list, pkgMain) {
  const norm = new Set(list.map((p) => '/' + String(p).replace(/\\/g, '/').replace(/^\/+/, '')));
  const problems = [];
  for (const f of ASAR_REQUIRED) if (!norm.has(f)) problems.push(`eksik: ${f}`);
  if (pkgMain && !norm.has('/' + pkgMain.replace(/^\.?\/+/, ''))) problems.push(`package.json main paket içinde yok: ${pkgMain}`);
  for (const p of norm) {
    if (p.startsWith('/electron/')) problems.push(`kaynak dosya pakete girmiş: ${p}`);
    if (p.startsWith('/node_modules/')) { problems.push('node_modules pakete girmiş'); break; }
  }
  return problems;
}

async function verifyRelease(dir) {
  const require = createRequire(path.join(ROOT, 'package.json'));
  const asar = require('@electron/asar'); // electron-builder ile gelir (MIT)
  const asars = findAsars(path.resolve(ROOT, dir));
  if (!asars.length) throw new Error(`${dir} altında app.asar bulunamadı (önce electron-builder --dir)`);
  let bad = 0;
  for (const a of asars) {
    const list = asar.listPackage(a, { isPack: false });
    let main = null;
    try { main = JSON.parse(asar.extractFile(a, 'package.json').toString('utf8')).main; } catch { /* aşağıda eksik diye raporlanır */ }
    const problems = verifyAsarEntries(list, main);
    console.log(`${problems.length ? 'HATA' : 'tamam'}  ${path.relative(ROOT, a)}  (main: ${main})`);
    for (const p of problems) console.log('   - ' + p);
    if (problems.length) bad++;
  }
  if (bad) throw new Error(`${bad} paket denetimi başarısız`);
}

const isCli = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isCli) {
  const args = process.argv.slice(2);
  const vi = args.indexOf('--verify-release');
  const run = vi >= 0 ? verifyRelease(args[vi + 1] || 'release') : buildElectron().then(({ outDir, files }) => {
    for (const f of Object.values(files)) console.log(`${path.relative(ROOT, f)}  ${(fs.statSync(f).size / 1024).toFixed(1)} KB`);
    console.log(`Electron ana süreç paketi hazır: ${path.relative(ROOT, outDir)}/`);
  });
  run.catch((e) => { console.error('build-electron: ' + (e && e.message || e)); process.exit(1); });
}
