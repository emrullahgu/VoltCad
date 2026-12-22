// VoltCAD'in kendi yazdığı varsayılan çizim stili tablolarını (src/plotstyle/model.js builtinTables) .ctb/.stb dosyası
// olarak data/plotstyles/ altına yazar. Dosyalar GPL-3.0-or-later; AutoCAD'e ya da başka bir uygulamaya kopyalanabilir.
//   node tools/build-plotstyles.mjs            yaz
//   node tools/build-plotstyles.mjs --check    dosyalar güncel değilse çıkış kodu 1
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { builtinTables } from '../src/plotstyle/model.js';
import { writePlotStyleFileSync } from '../src/plotstyle/format.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'data', 'plotstyles');
const check = process.argv.includes('--check');
// zlib düzeyi sabit: çıktı makineden bağımsız aynı bayt dizisi olsun
const deflate = (b) => new Uint8Array(zlib.deflateSync(b, { level: 9 }));
let stale = 0;
fs.mkdirSync(dir, { recursive: true });
for (const T of builtinTables()) {
  const bytes = writePlotStyleFileSync(T, { deflate });
  const file = path.join(dir, T.name);
  const old = fs.existsSync(file) ? fs.readFileSync(file) : null;
  if (old && Buffer.compare(old, Buffer.from(bytes)) === 0) continue;
  stale++;
  if (check) console.error('güncel değil:', path.relative(root, file));
  else { fs.writeFileSync(file, bytes); console.log('yazıldı:', path.relative(root, file), bytes.length, 'bayt'); }
}
if (check && stale) process.exit(1);
