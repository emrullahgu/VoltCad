// r6-pafta: pencerenin dönüşü, kapalılığı, kilidi ve çokgen sınırı DWG R2000 gidiş-dönüşünde korunur (iki yazıcı)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lib, openBuf, full, audit, LN, VP } from './fixtures/u2-10a.mjs';
import { DWG_DXF_OPTS, writeDwgFromDxf, adaptFork } from '../src/dwg/pipeline.js';
import { vportRecords } from '../src/layout/vportdxf.js';
import '../src/ext/tiles.js';
import { CadDocument } from '../src/document.js';
import { clipRing, vpLocked, vpMap } from '../src/layout/vp.js';

const JS = new URL('../public/wasm/libredwg-write.mjs', import.meta.url), WASM = new URL('../public/wasm/libredwg-write.wasm', import.meta.url);
const NO_FORK = !(fs.existsSync(JS) && fs.existsSync(WASM)) && 'public/wasm/libredwg-write.* yok';
async function fork() {
  const make = (await import(pathToFileURL(fileURLToPath(JS)).href)).default, mod = await WebAssembly.compile(fs.readFileSync(WASM));
  return adaptFork(await make({ print: () => {}, printErr: () => {}, instantiateWasm(imp, done) { WebAssembly.instantiate(mod, imp).then((i) => done(i, mod)); return {}; } }));
}

for (const backend of ['js', 'wasm']) {
  test(`pencere özellikleri DWG'de (${backend})`, { skip: backend === 'wasm' && NO_FORK }, async () => {
    const doc = new CadDocument(); doc._insert(LN(1));
    const clip = { type: 'LWPOLYLINE', layer: '0', uid: 'sinir1', flag: 1, vertices: [[70, 60], [130, 60], [100, 140]].map(([x, y]) => ({ x, y, bulge: 0 })) };
    const src = [{ ...VP(100), twistAngle: 30, locked: true }, { ...VP(250), off: true }, { ...VP(100), clipUid: 'sinir1' }];
    doc.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [clip], viewports: src }];
    doc.reindex();
    const dxf = full(doc, DWG_DXF_OPTS); audit(dxf);
    const r = writeDwgFromDxf(dxf, { lib, fork: backend === 'wasm' ? await fork() : null, backend });
    assert.ok(r.check.ok, JSON.stringify(r.check.errors));
    const d = openBuf(Buffer.from(r.bytes), 'k.dwg'), L = d.layouts[0], V = L.viewports, pd = d.paperDoc(L);
    if (process.env.DBG) console.log(V.map((v) => [v.handle, v.viewportCenter.x, v.twistAngle, v.viewTwistAngle, v.off, v.statusBitFlags, v.clipUid, v.clippingBoundaryId]));
    assert.equal(V.length, 3);
    assert.ok(Math.abs((V[0].twistAngle || 0) - 30) < 1e-6, `dönüş ${V[0].twistAngle}`);
    assert.deepEqual(vpMap(V[0]).toPaper(7, 3).map((x) => +x.toFixed(6)), vpMap(src[0]).toPaper(7, 3).map((x) => +x.toFixed(6)));
    assert.deepEqual(V.map((v) => [!!v.off, vpLocked(v)]), [[false, true], [true, false], [false, false]]);
    assert.ok(V[2].clipUid && clipRing(pd, V[2]), 'sınır bağı');
  });
}

for (const backend of ['js', 'wasm']) {
  test(`model alanı bölmeleri DWG'de (${backend})`, { skip: backend === 'wasm' && NO_FORK }, async () => {
    const doc = new CadDocument(); doc._insert(LN(1)); doc.reindex();
    const q = (box, cx) => ({ box, cx, cy: 5, s: 20 });
    doc.vtiles = { list: [q([0, 0, 0.5, 1], 1), q([0.5, 0, 1, 1], 40)], act: 1, W: 1000, H: 500 };
    doc.vtileSaved = { 'KAT 1': { list: [q([0, 0, 1, 0.5], 7), q([0, 0.5, 1, 1], 8)], act: 0, W: 1000, H: 500 } };
    const want = vportRecords(doc), dxf = full(doc, DWG_DXF_OPTS); audit(dxf);
    const r = writeDwgFromDxf(dxf, { lib, fork: backend === 'wasm' ? await fork() : null, backend });
    assert.ok(r.check.ok, JSON.stringify(r.check.errors));
    const d = openBuf(Buffer.from(r.bytes), 'k.dwg');
    for (const [L, w] of [[d.vtiles.list, want.get('*Active')], [d.vtileSaved['KAT 1'].list, want.get('KAT 1')]]) {
      assert.deepEqual(L.map((x) => [x.box, x.cx, x.cy, +x.vh.toFixed(6), +x.vw.toFixed(6)]), w.map((x) => [x.box, x.cx, x.cy, x.h, +(x.h * x.a).toFixed(6)]));
    }
    assert.equal(d.vtiles.list[0].cx, 40, 'etkin bölme ilk kayıttır');
  });
}
