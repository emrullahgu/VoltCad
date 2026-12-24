import { rig, ENT } from '../tests/senaryo/surucu.mjs';
import { writeDxf2004 } from '../src/dxf2004.js';
import { fileURLToPath } from 'node:url';
import * as M from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
const lib = await M.LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
for (const T of ['plineDown','hatchDown']) { const { doc } = rig(); doc.addEntities('x', [ENT[T](10,20)]); const t = writeDxf2004(doc); const i = t.lastIndexOf('AcDbEntity'); console.log(t.slice(i-50, i+900).replace(/\r?\n/g,'|'));
const b=new TextEncoder().encode(t); console.log(JSON.stringify(parseDrawing(lib,M,'a.dxf',b.buffer).entities).slice(0,900)); }
process.exit(0)
