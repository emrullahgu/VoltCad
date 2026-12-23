// Ü2.4 sentetik fikstür: AutoCAD kayıt düzeninde IMAGE / IMAGEDEF / IMAGEDEF_REACTOR / RASTERVARIABLES içeren R2010 DXF metni.
// Resim kayıtları VoltCAD yazıcısından BAĞIMSIZ elle kurulur (kamuya açık DXF başvurusuna göre); örneklerde gerçek IMAGE yoktur.
import { fileURLToPath } from 'node:url';
import * as M from '@mlightcad/libredwg-web';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseDrawing } from '../src/parsecore.js';
import '../src/ext/geomtools.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dxfpatch.js';

export const lib = await M.LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
export { M };
export const quiet = (f) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; try { return f(); } finally { console.log = l; console.warn = w; } };
const ab = (t) => { const b = typeof t === 'string' ? new TextEncoder().encode(t) : t; return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
export const parse = (data, name = 'a.dxf') => quiet(() => parseDrawing(lib, M, name, ab(data)));
export const open = (data, name = 'a.dxf') => quiet(() => { const d = new CadDocument(); d.load(parse(data, name), name); return d; });
export const pairsOf = (txt) => { const L = txt.split(/\r?\n/), o = []; for (let i = 0; i + 1 < L.length; i += 2) o.push([parseInt(L[i], 10), L[i + 1]]); return o; };
export const textOf = (P) => P.map(([c, v]) => `${String(c).padStart(3, ' ')}\r\n${v}`).join('\r\n') + '\r\n';
/** Kayıtlar: [{type, h, P}] */
export const recsOf = (txt) => { const P = pairsOf(txt), o = []; for (const p of P) { if (p[0] === 0) o.push({ type: p[1], h: null, P: [] }); const r = o[o.length - 1]; if (!r) continue; r.P.push(p); if (p[0] === 5 && !r.h) r.h = p[1]; } return o; };
export const val = (r, c) => r?.P.find((p) => p[0] === c)?.[1];
export const imagesOf = (d) => [...d.items.values()].map((i) => i.e).filter((e) => e.type === 'IMAGE');

export const PATH1 = '.\\resimler\\kat plan\\U+0131.png', PATH1D = '.\\resimler\\kat planı.png', PATH2 = 'C:\\proje\\logo.jpg';

/** ver: $ACADVER; mode290: ters kırpma grubu yazılsın mı */
export function rasterDxf({ ver = 'AC1024', path1 = PATH1, extra = [] } = {}) {
  const doc = new CadDocument();
  doc.addEntities('f', [{ type: 'LINE', layer: '0', handle: 'A0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 100, y: 0, z: 0 } }]);
  doc.blocks.set('LOGO', { name: 'LOGO', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }] });
  doc.addEntities('f', [{ type: 'INSERT', layer: '0', name: 'LOGO', insertionPoint: { x: 200, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const P = pairsOf(writeDxf2004(doc));
  const at = (f, s = 0) => { for (let i = s; i < P.length; i++) if (f(P[i], i)) return i; return -1; };
  P[at((p) => p[0] === 9 && p[1] === '$ACADVER') + 1][1] = ver;
  const br = (name) => { const i = at((p, k) => p[0] === 2 && p[1] === name && P.slice(Math.max(0, k - 8), k).some((q) => q[1] === 'BLOCK_RECORD')); for (let k = i; ; k--) if (P[k][0] === 5) return P[k][1]; };
  const img = (h, own, def, re, o, clip, x = {}) => [[0, 'IMAGE'], [5, h], ...(x.xd ? [[102, '{ACAD_XDICTIONARY'], [360, x.xd], [102, '}']] : []), [330, own], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbRasterImage'], [90, '0'], ...o,
    [340, def], [70, x.flags ?? '7'], [280, x.on ?? '1'], [281, '60'], [282, '45'], [283, '10'], [360, re], ...clip];
  const geo = (x, y, ux, uy, vx, vy, w, h) => [[10, x], [20, y], [30, 0], [11, ux], [21, uy], [31, 0], [12, vx], [22, vy], [32, 0], [13, w], [23, h]].map(([c, v]) => [c, String(v)]);
  const poly = (t, pts, inv) => [[71, t], [91, pts.length], ...pts.flatMap(([x, y]) => [[14, x], [24, y]]), ...(inv != null ? [[290, inv]] : [])].map(([c, v]) => [c, String(v)]);
  const ms = br('*Model_Space'), bl = br('LOGO');
  const e1 = img('C10', ms, 'D10', 'D21', geo(10, 20, 0.5, 0, 0, 0.5, 200, 100), poly(1, [[19.5, 9.5], [119.5, 59.5]], 0));
  const e2 = img('C11', ms, 'D10', 'D22', geo(150, 20, 0, 0.5, -0.5, 0, 200, 100), poly(2, [[49.5, 24.5], [149.5, 24.5], [99.5, 74.5], [49.5, 24.5]], 1));
  const e3 = img('C12', bl, 'D11', 'D23', geo(0, 0, 0.1, 0, 0, 0.1, 64, 32), poly(1, [[-0.5, -0.5], [63.5, 31.5]], 0), { on: '0', flags: '3' });
  const secEnd = (n) => at((p) => p[0] === 0 && p[1] === 'ENDSEC', at((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1][1] === n));
  P.splice(secEnd('ENTITIES'), 0, ...e1, ...e2, ...extra);
  const bi = at((p, i) => p[0] === 0 && p[1] === 'BLOCK' && P.slice(i, i + 10).some((q) => q[0] === 2 && q[1] === 'LOGO'));
  P.splice(at((p) => p[0] === 0 && p[1] === 'ENDBLK', bi), 0, ...e3);
  const nod = at((p) => p[0] === 0 && p[1] === 'DICTIONARY', at((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1][1] === 'OBJECTS')), rootH = P[nod + 1][1];
  let ne = nod + 1; while (P[ne][0] !== 0) ne++;
  P.splice(ne, 0, [3, 'ACAD_IMAGE_DICT'], [350, 'D00'], [3, 'ACAD_IMAGE_VARS'], [350, 'D01']);
  const def = (h, path, w, hh, re) => [[0, 'IMAGEDEF'], [5, h], [102, '{ACAD_REACTORS'], [330, 'D00'], ...re.map((x) => [330, x]), [102, '}'], [330, 'D00'], [100, 'AcDbRasterImageDef'], [90, '0'], [1, path], [10, `${w}.0`], [20, `${hh}.0`], [11, '0.005'], [21, '0.005'], [280, '1'], [281, '5']];
  const re = (h, i) => [[0, 'IMAGEDEF_REACTOR'], [5, h], [330, i], [100, 'AcDbRasterImageDefReactor'], [90, '2'], [330, i]];
  P.splice(secEnd('OBJECTS'), 0,
    [0, 'DICTIONARY'], [5, 'D00'], [102, '{ACAD_REACTORS'], [330, rootH], [102, '}'], [330, rootH], [100, 'AcDbDictionary'], [281, '1'], [3, 'Kat'], [350, 'D10'], [3, 'logo'], [350, 'D11'], [3, 'bosta'], [350, 'D12'],
    ...def('D10', path1, 200, 100, ['D21', 'D22']), ...def('D11', PATH2, 64, 32, ['D23']), ...def('D12', 'eski.tif', 10, 10, []),
    ...re('D21', 'C10'), ...re('D22', 'C11'), ...re('D23', 'C12'),
    [0, 'RASTERVARIABLES'], [5, 'D01'], [102, '{ACAD_REACTORS'], [330, rootH], [102, '}'], [330, rootH], [100, 'AcDbRasterVariables'], [90, '0'], [70, '1'], [71, '1'], [72, '5']);
  const cl = (n, cpp, f, e) => [[0, 'CLASS'], [1, n], [2, cpp], [3, 'ISM'], [90, f], [91, '1'], [280, '0'], [281, e]];
  P.splice(secEnd('CLASSES'), 0, ...cl('IMAGE', 'AcDbRasterImage', '2175', '1'), ...cl('IMAGEDEF', 'AcDbRasterImageDef', '0', '0'), ...cl('IMAGEDEF_REACTOR', 'AcDbRasterImageDefReactor', '1', '0'), ...cl('RASTERVARIABLES', 'AcDbRasterVariables', '0', '0'));
  const hs = at((p) => p[0] === 9 && p[1] === '$HANDSEED') + 1; P[hs][1] = 'E00';
  return textOf(P);
}
