import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../../src/parsecore.js';
import { CadDocument } from '../../src/document.js';
import { writeDxf2004 } from '../../src/dxf2004.js';
import { parseSource, sourceTables } from '../../src/dxf/sourcedoc.js';
import * as PW from '../../src/dxf/patchwriter.js';
import { captureState, saveState, listStates } from '../../src/layerstates.js';
import '../../src/ext/dxfcompat.js'; import '../../src/ext/dxfpass.js'; import '../../src/ext/dxfpatch.js'; import '../../src/ext/vcad2.js';
import '../../src/ext/layerstates.js';
const lib = await LibreDwg.create(fileURLToPath(new URL('../../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const open = (txt) => { const b = Buffer.from(txt, 'latin1'); const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'k.dxf', b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); const d = new CadDocument(); d.load(db, 'k.dxf'); return d; };
const src = fs.readFileSync(new URL('../../samples/example_2000.dxf', import.meta.url), 'latin1');
const names = (txt, t) => { const S = parseSource(txt); return [...(sourceTables(S).find((x) => x.name === t)?.byName.keys() || [])]; };
// 1
{ const d = open(src); d.layers.get('Tavolo 2').lt = 'DASHED'; d.ltypes.set('DASHED', { name: 'DASHED', pattern: [0.5, -0.25], total: 0.75 });
  const o = writeDxf2004(d); console.log('F1', PW.lastPatchReport.mode, PW.lastPatchReport.layersPatched, names(o, 'LTYPE').includes('DASHED')); }
// 2a
{ const d = open(src); const st = d.textStyles.get('STANDARD'); console.log('std', st); st.widthFactor = 0.73; st.font = 'romans.shx';
  d.textStyles.set('YENISTIL', { ...st, name: 'YENISTIL' });
  const o = writeDxf2004(d); const d2 = open(o); console.log('F2a', PW.lastPatchReport.mode, d2.textStyles.get('STANDARD'), d2.textStyles.has('YENISTIL')); }
// 2b
{ const d = open(src); saveState(d, captureState(d, 'DURUM1')); const o = writeDxf2004(d); const d2 = open(o); console.log('F2b', PW.lastPatchReport.mode, listStates(d2).length); }
