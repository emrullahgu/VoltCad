import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../../src/parsecore.js';
import { CadDocument } from '../../src/document.js';
import '../../src/ext/dxfcompat.js'; import '../../src/ext/dxfpass.js'; import '../../src/ext/dxfpatch.js'; import '../../src/ext/vcad2.js';
const lib = await LibreDwg.create(fileURLToPath(new URL('../../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const open = (txt) => { const b = Buffer.from(txt, 'latin1'); const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); const d = new CadDocument(); d.load(db, 'k.dxf'); return d; };
for (const f of ['example_2000.dxf','layout_test.dxf']) { const d = open(fs.readFileSync(new URL('../../samples/'+f, import.meta.url), 'latin1'));
console.log(f, [...d.ltypes.keys()], [...d.textStyles.keys()], [...d.layers.values()].map(l=>[l.name,l.uid]).slice(0,3), d.layerStates); }
