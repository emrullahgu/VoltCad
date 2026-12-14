// OCCT WASM yapıştırıcısını ve lisans dosyalarını npm paketinden public/wasm/occt/<sürüm>/ altına kopyalar; WASM'ı KOPYALAMAZ
// (Dalga 4 K-B2: WASM ilk kullanımda onayla indirilir, git'e ve kuruluma girmez). Belge: docs/features/brep-runtime.md
//
// Kullanım:
//   node tools/occt-kopyala.mjs                 node_modules/occt-wasm → public/wasm/occt/<sürüm>/ ; src/brep/manifest.js için özetleri basar
//   node tools/occt-kopyala.mjs --from=<dizin>  başka paket klasörü (ör. `npm pack occt-wasm@x` ile açılmış 'package/')
//   node tools/occt-kopyala.mjs --check         public kopyaları manifest.js özetleriyle karşılaştır; paket varsa WASM özetini de; uyuşmazlıkta çıkış 1
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { OCCT_PACKAGE, OCCT_VERSION, OCCT_WASM, OCCT_GLUE_FILES, OCCT_LICENSE_FILES, OCCT_GLUE_DIR } from '../src/brep/manifest.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (k) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : null; };
const CHECK = args.includes('--check');
const from = path.resolve(opt('from') || path.join(ROOT, 'node_modules', OCCT_PACKAGE));
const outDir = path.join(ROOT, 'public', OCCT_GLUE_DIR);
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const LICENSE_TARGET = (f) => (f === 'SOURCE.txt' ? 'occt-wasm.SOURCE.txt' : f);

let bad = 0;
const fail = (m) => { console.error('HATA: ' + m); bad++; };

const havePkg = fs.existsSync(path.join(from, 'package.json'));
if (havePkg) {
  const pkg = JSON.parse(fs.readFileSync(path.join(from, 'package.json'), 'utf8'));
  if (pkg.version !== OCCT_VERSION) fail(`paket sürümü ${pkg.version}, manifest ${OCCT_VERSION} (src/brep/manifest.js)`);
}

if (CHECK) {
  for (const [f, want] of Object.entries(OCCT_GLUE_FILES)) {
    const p = path.join(outDir, f);
    if (!fs.existsSync(p)) { fail(`eksik: ${path.relative(ROOT, p)}`); continue; }
    if (sha(p) !== want) fail(`özet uyuşmuyor: ${path.relative(ROOT, p)}`);
  }
  for (const f of OCCT_LICENSE_FILES) if (!fs.existsSync(path.join(outDir, LICENSE_TARGET(f)))) fail(`lisans dosyası eksik: ${LICENSE_TARGET(f)}`);
  if (fs.existsSync(path.join(outDir, OCCT_WASM.file))) fail(`${OCCT_WASM.file} public/ altında olmamalı (K-B2: indirilir)`);
  if (havePkg) {
    const w = path.join(from, 'dist', OCCT_WASM.file);
    if (fs.existsSync(w)) {
      if (sha(w) !== OCCT_WASM.sha256) fail('paketteki WASM özeti manifest.js OCCT_WASM.sha256 ile uyuşmuyor');
      if (fs.statSync(w).size !== OCCT_WASM.size) fail('paketteki WASM boyutu manifest.js OCCT_WASM.size ile uyuşmuyor');
    }
  } else console.log(`(paket yok: ${path.relative(ROOT, from) || from} — yalnız public kopyalar denetlendi)`);
  console.log(bad ? `${bad} sorun` : `occt ${OCCT_VERSION}: yapıştırıcı ve lisans dosyaları tamam`);
  process.exit(bad ? 1 : 0);
}

if (!havePkg) { console.error(`Paket bulunamadı: ${from}\n  npm install  (devDependencies: ${OCCT_PACKAGE}@${OCCT_VERSION})  ya da  --from=<dizin>`); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
const sums = {};
for (const f of Object.keys(OCCT_GLUE_FILES)) {
  fs.copyFileSync(path.join(from, 'dist', f), path.join(outDir, f));
  sums[f] = sha(path.join(outDir, f));
}
for (const f of OCCT_LICENSE_FILES) fs.copyFileSync(path.join(from, f), path.join(outDir, LICENSE_TARGET(f)));
const w = path.join(from, 'dist', OCCT_WASM.file);
console.log(`Kopyalandı → ${path.relative(ROOT, outDir)}`);
console.log('OCCT_GLUE_FILES = ' + JSON.stringify(sums, null, 2));
if (fs.existsSync(w)) console.log(`OCCT_WASM = { size: ${fs.statSync(w).size}, sha256: '${sha(w)}' }`);
for (const [f, s] of Object.entries(sums)) if (OCCT_GLUE_FILES[f] !== s) console.log(`UYARI: ${f} özeti manifest.js'ten farklı — manifest.js'i güncelleyin`);
