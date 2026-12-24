import { fileURLToPath } from 'node:url';
import * as M from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { rig, ENT, TYPES } from '../tests/senaryo/surucu.mjs';
import { segments, shapeDiff } from '../tests/senaryo/nesneler.mjs';
import { mul, rotate, translate, scale } from '../src/geometry.js';
const lib = await M.LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const quiet = (f) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; try { return f(); } finally { console.log = l; console.warn = w; } };
const buf = (t) => { const b = typeof t === 'string' ? new TextEncoder().encode(t) : t; return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const open = (data, name) => quiet(() => { const d = new CadDocument(); d.load(parseDrawing(lib, M, name, buf(data)), name); return d; });
const ref = (a) => [Math.cos(2 * a), Math.sin(2 * a), Math.sin(2 * a), -Math.cos(2 * a), 0, 0];
const X = { id: null, rot: rotate(0.7), mx: ref(0), my: ref(Math.PI / 2), ma: ref(0.4), big: mul(translate(1e6, 5e6), scale(2, 2)) };
const draw = (d, at) => segments([...d.items.values()].flatMap((i) => i.prims), [1, 0, 0, 1, -at[0], -at[1]]);
for (const T of TYPES) for (const [xn, m] of Object.entries(X)) for (const mt of m && m[0] * m[3] - m[1] * m[2] < 0 ? [0, 1] : [0]) {
  const { doc } = rig(); doc.header.MIRRTEXT = mt;
  const ids = doc.addEntities('x', [ENT[T](10, 20)]);
  if (m) doc.transformIds('t', ids, m);
  const at = xn === 'big' ? [1e6, 5e6] : [0, 0], A = draw(doc, at), r = [];
  for (const [n, f] of [['vcad', () => { const d = new CadDocument(); d.loadNative(JSON.parse(JSON.stringify(doc.toNative())), 'x'); return d; }], ['dxf04', () => open(writeDxf2004(doc), 'a.dxf')], ['r12', () => open(writeDxf(doc), 'a.dxf')], ['dwg', () => open(quiet(() => writeDwgFromDxf(writeDxf2004(doc, DWG_DXF_OPTS), { lib })).bytes, 'a.dwg')]]) {
    let v; try { v = shapeDiff(A, draw(f(), at)); } catch (e) { v = e.message.slice(0, 80); }
    if (!(v < 0.05)) r.push(n + '=' + (typeof v === 'number' ? v.toPrecision(3) : v));
  }
  if (r.length) console.log(T, xn, mt ? 'MIRRTEXT1' : '', r.join('  '));
}
process.exit(0);
