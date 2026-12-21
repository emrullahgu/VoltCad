import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
import { createBrepRuntime } from '../src/brep/runtime.js';
import { memoryStore } from '../src/brep/store.js';
import { OCCT_CACHE_KEY, OCCT_WASM, OCCT_GLUE_DIR, OCCT_VERSION } from '../src/brep/manifest.js';
const ROOT = process.cwd();
const store = memoryStore();
await store.put(OCCT_CACHE_KEY, new Uint8Array(fs.readFileSync(path.join(ROOT,'node_modules/occt-wasm/dist/occt-wasm.wasm'))), { version: OCCT_VERSION, sha256: OCCT_WASM.sha256, modified: false });
const rt = createBrepRuntime({ store, worker: false, glueBase: pathToFileURL(path.join(ROOT, 'public', OCCT_GLUE_DIR) + path.sep).href });
await rt.ensure();
await rt.withScope(async (s) => {
  const cyl = await s.call('makeCylinder', 10, 30);
  const box = await s.call('makeBox', 40, 40, 20);
  const hole = await s.call('translate', await s.call('makeCylinder', 5, 40), 20, 20, -10);
  const part = await s.call('cut', box, hole);
  for (const [name, sh, dir, x] of [['cyl front', cyl, [0,-1,0], [1,0,0]], ['cyl top', cyl, [0,0,1],[1,0,0]], ['part front', part, [0,-1,0],[1,0,0]]]) {
    const pd = await s.call('projectEdges', sh, {x:0,y:0,z:0}, {x:dir[0],y:dir[1],z:dir[2]}, {x:x[0],y:x[1],z:x[2]});
    console.log('==', name);
    for (const k of Object.keys(pd)) {
      if(!pd[k]){console.log(k,0);continue;} const edges = await s.call('getSubShapes', pd[k], 'edge');
      const kinds = [];
      for (const e of edges) { const cd = await s.call('curveData', e); kinds.push(cd.kind + (cd.kind==='circle'? `(r=${cd.radius},c=${JSON.stringify(cd.center)},ax=${JSON.stringify(cd.axis)},${cd.first.toFixed(3)}..${cd.last.toFixed(3)})` : cd.kind==='line' ? `(${JSON.stringify(await s.call('curvePointAtParam',e,cd.first))}->${JSON.stringify(await s.call('curvePointAtParam',e,cd.last))})`:'')); }
      console.log(k, edges.length, kinds.join(' ; '));
    }
  }
  const sec = await s.call('sectionPlane', part, {x:0,y:0,z:10},{x:0,y:0,z:1});
  const se = await s.call('getSubShapes', sec, 'edge');
  for (const e of se) { const cd = await s.call('curveData', e); const p0 = await s.call('curvePointAtParam', e, cd.first); const p1 = await s.call('curvePointAtParam', e, cd.last); console.log('sec', cd.kind, JSON.stringify(p0), JSON.stringify(p1), cd.radius||''); }
});
