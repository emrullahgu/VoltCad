// tests/parse-stack.test.js yardımcısı: küçük yığınlı worker_threads iş parçacığında src/parser.worker.js ile aynı yol
// (parseDrawing → streamGeometry → CadDocument.load). Bu dosya `*.test.js` desenine uymaz; tek başına çalışmaz.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';

const send = (m) => parentPort.postMessage(m);
async function parseAll() {
  const { LibreDwg, Dwg_File_Type, Dwg_Object_Type } = await import('@mlightcad/libredwg-web');
  const { parseDrawing } = await import('../src/parsecore.js');
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const raw = workerData.text != null ? Buffer.from(workerData.text, 'latin1') : fs.readFileSync(workerData.file);
  const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, workerData.name, buffer);
  const res = { ok: true, entities: db.entities.length, blocks: db.blocks.length, warnings: db.warnings || [],
    blockEntities: db.blocks.reduce((n, b) => n + b.entities.length, 0), header: db.header };
  if (workerData.geom) { // GEOMWORKER: işçide tesselasyon (src/perfworker.js streamGeometry; hata olursa post(null))
    const { streamGeometry } = await import('../src/perfworker.js');
    let parts = 0, failed = false;
    const tg = Date.now();
    await streamGeometry(1, db, (g) => { if (g == null) failed = true; else parts++; }, { wait: true });
    res.geomParts = parts; res.geomFailed = failed; res.geomMs = Date.now() - tg;
  }
  if (workerData.load) {
    const { CadDocument } = await import('../src/document.js');
    const doc = new CadDocument();
    const tl = Date.now();
    doc.load(db, workerData.name);
    res.loadMs = Date.now() - tl;
    res.items = doc.items.size;
    res.prims = [...doc.items.values()].reduce((n, it) => n + (it.prims?.length || 0), 0); // döngüsel blok: üstel açılım yok
    res.extents = doc.extents(false);
  }
  return res;
}

try {
  if (workerData.userInts != null) { // yalnız dxfUserInts (src/sysvars.js): 64 KB üstü başlık küçük yığında taşmamalı
    const { dxfUserInts } = await import('../src/sysvars.js');
    const u8 = new Uint8Array(Buffer.from(workerData.userInts, 'latin1'));
    send({ ok: true, userIntsBytes: dxfUserInts(u8), userIntsStr: dxfUserInts(workerData.userInts) });
  } else send(await parseAll());
} catch (err) {
  send({ ok: false, error: String(err?.message || err), stack: String(err?.stack || '') });
}
