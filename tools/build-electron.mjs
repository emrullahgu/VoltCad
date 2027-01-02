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
// SINIR — pakete gömülen npm bağımlılıklarının __dirname'i: CJS çıktısında gömülü bir node_modules paketinin
// __dirname / __filename değeri artık kendi klasörü değil dist-electron/ olur. Yanındaki dosyaları
// (veri/JSON dosyaları, .node yerel eklentileri) __dirname ile okuyan bir bağımlılık YALNIZ paketlenmiş uygulamada,
// çalışma anında bozulur. Böyle bir bağımlılık eklenecekse: rolldown'da dış (external) işaretlenmeli ve
// package.json build.files / asarUnpack'e dar bir istisnayla kopyalanmalıdır. Bu betik gömülen node_modules
// modüllerinde __dirname / __filename görürse uyarı basar (buildElectron → warnings).
//
// İSTEĞE BAĞLI yerel eklentiler: ws 8 `try { require('bufferutil') } catch {}` deseniyle isteğe bağlı .node
// eklentilerini dener. Bunlar OPTIONAL_EXTERNALS listesindedir: dışarıda bırakılır (kurulu olsalar bile .node
// pakete gömülemez), paketlenmiş uygulamada require hata verir ve kütüphane saf JS yoluna düşer.
//
// Kaynak gerçeği electron/*.cjs'tir; dist-electron/ derleme çıktısıdır (git'e girmez).
// Her giriş ayrı derlenir: korumalı alandaki (sandbox) preload ortak bir parça (chunk) dosyasını require edemez.
//
// Kullanım:
//   node tools/build-electron.mjs                       → dist-electron/main.cjs + preload.cjs
//   node tools/build-electron.mjs --verify-release release
//                                                       → release/ altında BU derlemeden sonra üretilen app.asar'ları denetler
//                                                         (dist-electron/main.cjs'ten eski olanlar "eski" diye atlanır;
//                                                          hepsini denetlemek için --all ekleyin)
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
/**
 * İsteğe bağlı (try/catch içinde denenen) yerel eklentiler: pakete girmez, yoklukları desteklenir.
 * ws 8 → bufferutil, utf-8-validate. Yeni bir giriş yalnız kütüphane modülü try/catch ile deniyorsa eklenmelidir.
 */
export const OPTIONAL_EXTERNALS = new Set(['bufferutil', 'utf-8-validate']);

/** Paket dışında kalmasına izin verilen modül: Electron'un kendi modülleri, Node yerleşikleri, isteğe bağlı eklentiler. */
export function isAllowedExternal(id) {
  if (id === 'electron' || id.startsWith('electron/')) return true;
  if (OPTIONAL_EXTERNALS.has(id)) return true;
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

const NODE_MODULES_RE = /[\\/]node_modules[\\/]/;
/** Gömülen bir node_modules modülü __dirname / __filename kullanıyor mu (yorumlar kabaca ayıklanır)? */
export function usesOwnDirname(code) {
  const src = String(code).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
  return /\b__(?:dirname|filename)\b/.test(src);
}

/** Rolldown eklentisi: gömülen node_modules modüllerinden __dirname / __filename kullananları toplar. */
function dirnameWatch(root, sink) {
  return {
    name: 'voltcad-dirname-watch',
    transform(code, id) {
      const file = String(id).split('?')[0];
      if (NODE_MODULES_RE.test(file) && usesOwnDirname(code)) sink.add(path.relative(root, file).replace(/\\/g, '/'));
      return null;
    },
  };
}

/**
 * Girişleri tek tek CommonJS dosyalarına paketler.
 * @param {{root?:string, outDir?:string, entries?:Record<string,string>, logLevel?:string, minify?:boolean, quiet?:boolean}} [o]
 * @returns {Promise<{outDir:string, files:Record<string,string>, warnings:string[]}>}
 */
export async function buildElectron({ root = ROOT, outDir = path.join(root, OUT_DIR), entries = ENTRIES, logLevel = 'warn', minify = false, quiet = false } = {}) {
  // Vite kökün node_modules'ünden çözülür (test fikstürleri kendi kökünü verebilir)
  const { build } = await import('vite');
  outDir = path.resolve(root, outDir);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const files = {};
  const dirnameUsers = new Set();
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
          plugins: [dirnameWatch(root, dirnameUsers)],
          input: { [name]: input },
          external: (id) => isAllowedExternal(id),
          output: { format: 'cjs', entryFileNames: '[name].cjs', codeSplitting: false, exports: 'auto' },
        },
      },
    });
    const out = path.join(outDir, `${name}.cjs`);
    if (!fs.existsSync(out)) throw new Error(`${name}: çıktı yazılmadı (${out})`);
    const left = unbundledRequires(fs.readFileSync(out, 'utf8'));
    if (left.length) {
      throw new Error(`${name}: paketlenmemiş modül kaldı: ${left.join(', ')} `
        + '(kütüphane bunu try/catch ile isteğe bağlı deniyorsa OPTIONAL_EXTERNALS listesine ekleyin)');
    }
    files[name] = out;
  }
  // Vite derleme listesi yazmışsa (.vite/manifest) ya da fazladan parça oluştuysa: yalnız girişler kalmalı
  const extra = fs.readdirSync(outDir).filter((f) => !Object.keys(entries).some((n) => f === `${n}.cjs`));
  if (extra.length) throw new Error(`beklenmeyen çıktı dosyaları: ${extra.join(', ')} (preload sandbox'ta parça dosyası yükleyemez)`);
  const warnings = [...dirnameUsers].sort().map((f) => `pakete gömülen bağımlılık __dirname/__filename kullanıyor: ${f} `
    + `(paketlenmiş uygulamada değeri ${OUT_DIR}/ olur; yanındaki dosyaları okuyorsa external + build.files/asarUnpack istisnası gerekir)`);
  if (!quiet) for (const w of warnings) console.warn('build-electron UYARI: ' + w);
  return { outDir, files, warnings };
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

/** mtime toleransı (FAT/ağ dosya sistemlerinin 2 sn çözünürlüğü). */
export const MTIME_SLACK_MS = 2000;
/**
 * app.asar'ları bu derlemeye ait (taze) ve önceki derlemelerden kalma (eski) diye ayırır.
 * release/ yerelde temizlenmez ve electron-builder yalnız derlediği hedefi yazar; eski klasörler denetlenmemeli.
 * @param {string[]} asars
 * @param {number|null} refMs dist-electron/main.cjs mtime'ı; null → hepsi taze sayılır
 * @param {(p:string)=>number} [mtimeOf]
 */
export function splitByFreshness(asars, refMs, mtimeOf = (p) => fs.statSync(p).mtimeMs) {
  const fresh = [], stale = [];
  for (const a of asars) (refMs == null || mtimeOf(a) >= refMs - MTIME_SLACK_MS ? fresh : stale).push(a);
  return { fresh, stale };
}

async function verifyRelease(dir, { all = false } = {}) {
  const require = createRequire(path.join(ROOT, 'package.json'));
  const asar = require('@electron/asar'); // electron-builder ile gelir (MIT)
  const asars = findAsars(path.resolve(ROOT, dir));
  if (!asars.length) throw new Error(`${dir} altında app.asar bulunamadı (önce electron-builder --dir)`);
  const ref = path.join(ROOT, OUT_DIR, 'main.cjs');
  const refMs = all || !fs.existsSync(ref) ? null : fs.statSync(ref).mtimeMs;
  const { fresh, stale } = splitByFreshness(asars, refMs);
  for (const a of stale) console.log(`eski  ${path.relative(ROOT, a)}  (${OUT_DIR}/main.cjs'ten önce üretilmiş; atlandı — denetlemek için --all)`);
  if (!fresh.length) throw new Error(`${dir} altında bu derlemeden sonra üretilmiş app.asar yok (npm run build sonrası electron-builder çalıştırın)`);
  let bad = 0;
  for (const a of fresh) {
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

// ---------------------------------------------------------------- Ü7: Electron fuse denetimi (Y-4)
// package.json → build.electronFuses electron-builder tarafından paketleme sırasında @electron/fuses ile yakılır.
// Bu denetim paketlenmiş yürütülebilir dosyadaki fuse telini okur ve REQUIRED_FUSES ile karşılaştırır.
// @electron/fuses electron-builder ile gelir (MIT); ayrı bağımlılık eklenmedi (@electron/asar ile aynı düzen).
/** Fuse indeksi (FuseV1Options) → beklenen durum (true: açık, false: kapalı). */
export const REQUIRED_FUSES = Object.freeze({
  RunAsNode: false,                               // 0: ELECTRON_RUN_AS_NODE ile Node yorumlayıcısı (LOLBin) kapalı
  EnableCookieEncryption: true,                   // 1
  EnableNodeOptionsEnvironmentVariable: false,    // 2: NODE_OPTIONS ile kod enjeksiyonu kapalı
  EnableNodeCliInspectArguments: false,           // 3: --inspect / --inspect-brk ile hata ayıklayıcı kapalı
  EnableEmbeddedAsarIntegrityValidation: true,    // 4: app.asar özeti yürütülebilir dosyaya gömülü ve denetlenir
  OnlyLoadAppFromAsar: true,                      // 5: yalnız app.asar yüklenir (yanına konan app/ klasörü yok sayılır)
  GrantFileProtocolExtraPrivileges: false,        // 7: file:// sayfalarına ek ayrıcalık yok (uygulama app:// kullanır)
});
/**
 * Linux farkı: çerez şifrelemesi açıkken Chromium, kullanıcı hiçbir şey saklamadan açılışta sistem anahtarlığını açtırır
 * ("yeni anahtarlık için parola seçin" penceresi). Program çerez kullanmaz; API anahtarı ve lisans kasası (safeStorage) bu
 * fuse'a bağlı değildir. Paketleme komutu: --linux … -c.electronFuses.enableCookieEncryption=false
 */
export const LINUX_FUSES = Object.freeze({ EnableCookieEncryption: false });
export const FUSE_INDEX = Object.freeze({ RunAsNode: 0, EnableCookieEncryption: 1, EnableNodeOptionsEnvironmentVariable: 2, EnableNodeCliInspectArguments: 3,
  EnableEmbeddedAsarIntegrityValidation: 4, OnlyLoadAppFromAsar: 5, LoadBrowserProcessSpecificV8Snapshot: 6, GrantFileProtocolExtraPrivileges: 7 });
/** package.json build.electronFuses anahtarları (electron-builder adlandırması) → FuseV1Options adı */
export const BUILDER_FUSE_KEYS = Object.freeze({ runAsNode: 'RunAsNode', enableCookieEncryption: 'EnableCookieEncryption',
  enableNodeOptionsEnvironmentVariable: 'EnableNodeOptionsEnvironmentVariable', enableNodeCliInspectArguments: 'EnableNodeCliInspectArguments',
  enableEmbeddedAsarIntegrityValidation: 'EnableEmbeddedAsarIntegrityValidation', onlyLoadAppFromAsar: 'OnlyLoadAppFromAsar',
  loadBrowserProcessSpecificV8Snapshot: 'LoadBrowserProcessSpecificV8Snapshot', grantFileProtocolExtraPrivileges: 'GrantFileProtocolExtraPrivileges' });

/** package.json build.electronFuses yapılandırmasının REQUIRED_FUSES ile uyumu: sorun listesi (boş = tamam). */
export function checkFuseConfig(cfg) {
  const problems = [];
  if (!cfg || typeof cfg !== 'object') return ['build.electronFuses yok'];
  const byName = {};
  for (const [k, name] of Object.entries(BUILDER_FUSE_KEYS)) if (k in cfg) byName[name] = cfg[k];
  for (const [name, want] of Object.entries(REQUIRED_FUSES)) if (byName[name] !== want) problems.push(`${name}: ${want ? 'açık' : 'kapalı'} olmalı (yapılandırma: ${byName[name]})`);
  return problems;
}

/** FuseState (48 '0' kapalı, 49 '1' açık, 114 'r' kaldırılmış, 144 devral) → okunan teldeki sorunlar */
export function checkFuseWire(wire, { linux = false } = {}) {
  const problems = [];
  for (const [name, want] of Object.entries(linux ? { ...REQUIRED_FUSES, ...LINUX_FUSES } : REQUIRED_FUSES)) {
    const v = wire ? wire[FUSE_INDEX[name]] : undefined;
    const on = v === 49, off = v === 48;
    if (want ? !on : !off) problems.push(`${name}: ${want ? 'açık' : 'kapalı'} olmalı (okunan: ${v === undefined ? 'yok' : v === 114 ? 'kaldırılmış' : v === 144 ? 'devral' : v === 49 ? 'açık' : v === 48 ? 'kapalı' : v})`);
  }
  return problems;
}

/** app.asar yolundan Electron yürütülebilir dosyası: win/linux resources/../<exe>, mac X.app */
export function electronBinaryFor(asarPath, { exists = fs.existsSync, readdir = (d) => fs.readdirSync(d) } = {}) {
  const res = path.dirname(asarPath);
  const appIdx = asarPath.lastIndexOf('.app' + path.sep);
  if (appIdx >= 0) return asarPath.slice(0, appIdx + 4);
  const dir = path.dirname(res);
  let names = [];
  try { names = readdir(dir); } catch { return null; }
  const exe = names.find((n) => /\.exe$/i.test(n) && !/^(uninstall|elevate)/i.test(n));
  if (exe) return path.join(dir, exe);
  // Linux: build.linux.executableName
  for (const n of ['voltcad-viewer', 'VoltCad', 'VoltCad 2026']) if (exists(path.join(dir, n))) return path.join(dir, n);
  return null;
}

async function verifyFuses(dir, { all = false } = {}) {
  const require = createRequire(path.join(ROOT, 'package.json'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const cfgProblems = checkFuseConfig(pkg.build && pkg.build.electronFuses);
  if (cfgProblems.length) throw new Error('package.json build.electronFuses: ' + cfgProblems.join('; '));
  const { getCurrentFuseWire } = require('@electron/fuses'); // electron-builder ile gelir (MIT)
  const asars = findAsars(path.resolve(ROOT, dir));
  if (!asars.length) throw new Error(`${dir} altında app.asar bulunamadı (önce electron-builder --dir)`);
  const ref = path.join(ROOT, OUT_DIR, 'main.cjs');
  const refMs = all || !fs.existsSync(ref) ? null : fs.statSync(ref).mtimeMs;
  const { fresh } = splitByFreshness(asars, refMs);
  if (!fresh.length) throw new Error(`${dir} altında bu derlemeden sonra üretilmiş paket yok`);
  let bad = 0;
  for (const a of fresh) {
    const bin = electronBinaryFor(a);
    if (!bin) { console.log(`HATA  ${path.relative(ROOT, a)}: yürütülebilir dosya bulunamadı`); bad++; continue; }
    const wire = await getCurrentFuseWire(bin);
    const problems = checkFuseWire(wire, { linux: !/\.(exe|app)$/i.test(bin) });
    console.log(`${problems.length ? 'HATA' : 'tamam'}  fuse  ${path.relative(ROOT, bin)}`);
    for (const p of problems) console.log('   - ' + p);
    if (problems.length) bad++;
  }
  if (bad) throw new Error(`${bad} fuse denetimi başarısız`);
}

const isCli = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isCli) {
  const args = process.argv.slice(2);
  const vi = args.indexOf('--verify-release');
  const fi = args.indexOf('--verify-fuses');
  const run = fi >= 0 ? verifyFuses(args[fi + 1] && !args[fi + 1].startsWith('--') ? args[fi + 1] : 'release', { all: args.includes('--all') }) : vi >= 0 ? verifyRelease(args[vi + 1] && !args[vi + 1].startsWith('--') ? args[vi + 1] : 'release', { all: args.includes('--all') }) : buildElectron().then(({ outDir, files }) => {
    for (const f of Object.values(files)) console.log(`${path.relative(ROOT, f)}  ${(fs.statSync(f).size / 1024).toFixed(1)} KB`);
    console.log(`Electron ana süreç paketi hazır: ${path.relative(ROOT, outDir)}/`);
  });
  run.catch((e) => { console.error('build-electron: ' + (e && e.message || e)); process.exit(1); });
}
