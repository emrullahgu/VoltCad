// Çatal LibreDWG yazma WASM'ını (public/wasm/libredwg-write.mjs + .wasm) VoltCAD fikstür çizimiyle doğrular.
// Kullanım: node tools/libredwg-web-build/verify.mjs [--js]   (--js: çatal yerine yerleşik JS R2000 yazıcı)
// Çıktı: öz denetim raporu + isteğe bağlı .dwg (ODA File Converter ile EL İLE yerel kontrol için; ODA araçları dağıtılmaz).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LibreDwg } from '@mlightcad/libredwg-web';
import { writeDxf2004 } from '../../src/dxf2004.js';
import { writeDwgFromDxf, adaptFork, DWG_DXF_OPTS } from '../../src/dwg/pipeline.js';
import { checkText } from '../../src/dwg/selfcheck.js';
import { fixtureDoc } from '../../tests/dwgwrite-fixture.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const jsOnly = process.argv.includes('--js');
const lib = await LibreDwg.create(path.join(root, 'node_modules/@mlightcad/libredwg-web/wasm') + '/');
let fork = null;
const forkJs = path.join(root, 'public/wasm/libredwg-write.mjs');
const forkWasm = path.join(root, 'public/wasm/libredwg-write.wasm');
if (!jsOnly) {
  if (!fs.existsSync(forkJs) || !fs.existsSync(forkWasm)) { console.error('public/wasm/libredwg-write.{mjs,wasm} yok — önce tools/libredwg-web-build/build.sh çalıştırın (ya da --js)'); process.exit(2); }
  const mod = await import(pathToFileURL(forkJs).href);
  fork = adaptFork(await (mod.default || mod.createDxf2Dwg)({ locateFile: () => forkWasm, print: () => {}, printErr: () => {} }));
}
const res = writeDwgFromDxf(writeDxf2004(fixtureDoc(), DWG_DXF_OPTS), { lib, fork, backend: jsOnly ? 'js' : 'wasm' });
console.log(checkText(res));
const out = path.join(here, '.work', 'voltcad_fikstur_r2000.dwg');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, res.bytes);
console.log('Yazıldı:', out, '(ODA File Converter / AutoCAD ile el ile açarak kontrol edin)');
process.exitCode = res.check.ok ? 0 : 1;
