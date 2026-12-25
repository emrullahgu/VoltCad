// Gerçek ayrıştırma çekirdeğiyle (src/parsecore.js, işçinin kullandığı yol) DXF/DWG okur, süreyi yazar ve sonucu
// <dosya>.v8 olarak saklar (tools/perf/olc.mjs bunu okur).  node --max-old-space-size=9000 tools/perf/ayristir.mjs <dosya> [--yazma]
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../../src/parsecore.js';

const file = process.argv[2];
const lib = await LibreDwg.create(fileURLToPath(new URL('../../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const raw = fs.readFileSync(file);
const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
const stage = {};
for (const k of ['dwg_read_data', 'convert']) { const f = lib[k]; if (typeof f === 'function') lib[k] = function (...a) { const t = performance.now(); try { return f.apply(this, a); } finally { stage[k] = Math.round((stage[k] || 0) + performance.now() - t); } }; }
const t0 = performance.now();
const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, path.basename(file), buffer);
const total = performance.now() - t0;
console.log(JSON.stringify({ dosya: path.basename(file), nesne: db.entities.length, toplam_ms: Math.round(total), ...stage }));
if (!process.argv.includes('--yazma')) { const f = path.resolve(file) + '.v8', b = v8.serialize(db); fs.writeFileSync(f, b); }
