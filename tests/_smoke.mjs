import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
import { createBrepRuntime } from '../src/brep/runtime.js';
import { memoryStore } from '../src/brep/store.js';
import { OCCT_GLUE_DIR, OCCT_CACHE_KEY, OCCT_VERSION, OCCT_WASM } from '../src/brep/manifest.js';
import * as S from '../src/brep/step.js';
const store = memoryStore();
await store.put(OCCT_CACHE_KEY, new Uint8Array(fs.readFileSync('node_modules/occt-wasm/dist/occt-wasm.wasm')), { version: OCCT_VERSION, sha256: OCCT_WASM.sha256, modified: false });
const rt = createBrepRuntime({ store, worker: false, glueBase: pathToFileURL(path.join(process.cwd(), 'public', OCCT_GLUE_DIR) + path.sep).href });
await rt.ensure();
const protos = await rt.withScope(async (s) => [
  { brep: [await s.call('toBREPBinary', await s.call('makeBox', 100, 50, 20))], name: 'Kutu Gövde', color: [1, 0, 0] },
  { brep: [await s.call('toBREPBinary', await s.call('makeCylinder', 10, 40))], name: 'Silindir Şaft', color: null },
]);
const inst = [
  { proto: 0, name: 'Gövde-1', color: [1, 0, 0], matrix: [...S.IDENT34] },
  { proto: 1, name: 'Şaft-ığüşöç', color: [0, 128/255, 1], matrix: [0, -1, 0, 50, 1, 0, 0, 25, 0, 0, 1, 20] },
  { proto: 1, name: 'Şaft-2', color: [0.2, 0.4, 0.6], matrix: [1, 0, 0, 80, 0, 1, 0, 25, 0, 0, 1, 20] },
];
let txt = await rt.run('stepWrite', { protos, instances: inst, rootName: 'Montaj Ağı', docUnit: 'mm', unit: 'mm', schema: 'AP214' });
txt = S.rewriteHeader(S.encodeNonAscii(txt), { schema: 'AP214', name: 'montaj.stp', now: new Date(0) });
console.log(txt.slice(0, 500));
console.log(S.inspectStep(txt));
const r = await S.importStep(rt, txt, { mmPerUnit: 1000 });
for (const e of r.entities) console.log(e._step, e.color?.toString(16), e.brepInfo.props.volume);
console.log(r.stats);
const out = await S.exportStep(rt, r.entities, { mmPerUnit: 1000, name: 'geri.stp', now: new Date(0) });
console.log(out.stats); 
const r2 = await S.importStep(rt, out.text, { mmPerUnit: 1000 });
for (const e of r2.entities) console.log(e._step, e.color?.toString(16), e.brepInfo.props.volume);
console.log(r2.stats, await rt.shapeCount());
