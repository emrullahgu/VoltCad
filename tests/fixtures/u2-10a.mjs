// Ü2.10a sınama fikstürü (tests/u2-10a-uyum.test.js, u2-10a-dwg.test.js): VoltCAD'in yazdığı DXF'e metinle eklenen AutoCAD yapıları (sentetik).
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../../src/parsecore.js';
import { CadDocument } from '../../src/document.js';
import { writeDxf2004 } from '../../src/dxf2004.js';
import { parseSource } from '../../src/dxf/sourcedoc.js';
import * as PW from '../../src/dxf/patchwriter.js';
import { normHandle } from '../../src/dxfident.js';
import '../../src/ext/dxfcompat.js';
import '../../src/ext/dxfpass.js';
import '../../src/ext/dxfpatch.js';
import '../../src/ext/plot.js';
import '../../src/ext/uyum2a.js';
import '../../src/ext/vcad2.js';

export const lib = await LibreDwg.create(fileURLToPath(new URL('../../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
export function openBuf(buf, name) {
  const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  const doc = new CadDocument();
  doc.load(db, name);
  return doc;
}
export const openDxf = (txt, name = 'k.dxf') => openBuf(Buffer.from(txt, 'latin1'), name);
export const pairsOf = (txt) => { const L = txt.replace(/\r?\n$/, '').split(/\r?\n/), o = []; for (let i = 0; i + 1 < L.length; i += 2) o.push([parseInt(L[i], 10), L[i + 1]]); return o; };
export const textOf = (P) => P.map(([c, v]) => `${String(c).padStart(3)}\r\n${v}`).join('\r\n') + '\r\n';
export const recsOf = (txt) => { const o = []; for (const p of pairsOf(txt)) { if (p[0] === 0) o.push([p]); else o[o.length - 1].push(p); } return o; };
export const typ = (r) => r[0][1].trim(), g = (r, c) => r.find((p) => p[0] === c)?.[1], hOf = (r) => g(r, 5);

/** Tutamaç denetimi: yinelenen yok, işaretçiler tanımlı, $HANDSEED üstte */
export function audit(txt) {
  const S = parseSource(txt), defs = new Set(), dup = [], bad = []; let max = 0;
  for (const r of S.recs) if (r.h) { if (defs.has(r.h)) dup.push(r.h); defs.add(r.h); max = Math.max(max, parseInt(r.h, 16)); }
  for (const r of S.recs) for (let k = r.s + 1; k < r.e; k++) { const c = S.code[k]; if ((c >= 320 && c <= 369) || (c >= 390 && c <= 399)) { const h = normHandle(S.vl[k]); if (h && !defs.has(h)) bad.push(`${r.type}:${c}:${h}`); } }
  assert.deepEqual(dup, [], 'yinelenen tutamaç'); assert.deepEqual(bad, [], 'tanımsız işaretçi'); assert.ok(S.handseed > max, 'HANDSEED');
}

export const LN = (x, layer = '0') => ({ type: 'LINE', layer, startPoint: { x, y: 0, z: 0 }, endPoint: { x, y: 10, z: 0 } });
export const VP = (x) => ({ type: 'VIEWPORT', layer: '0', viewportCenter: { x, y: 100, z: 0 }, width: 100, height: 80, displayCenter: { x: 5, y: 5 }, viewHeight: 40, status: 1 });
/** Kaynak çizim: 2 katman, 3 model çizgisi, 1 pafta (2 pencere), KAPI (dinamik) + *U5 (örneği) */
function fixture() {
  const d = new CadDocument();
  for (const n of ['A', 'B']) d.layers.set(n, { name: n, color: '#ff0000', aci: 1, off: false, frozen: false, locked: false, lt: 'CONTINUOUS' });
  d.blocks.set('KAPI', { name: 'KAPI', basePoint: { x: 0, y: 0, z: 0 }, entities: [LN(0), LN(1)] });
  d.blocks.set('*U5', { name: '*U5', basePoint: { x: 0, y: 0, z: 0 }, entities: [LN(0)] });
  const ins = (name, x) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
  for (const e of [LN(1, 'A'), LN(2, 'B'), LN(3), ins('*U5', 20), ins('KAPI', 40)]) d._insert(e);
  d.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [LN(5), LN(6)], viewports: [VP(100), VP(250)] }];
  d.reindex();
  const R = recsOf(writeDxf2004(d));
  const lay = (n) => R.find((r) => typ(r) === 'LAYER' && g(r, 2) === n), br = (n) => R.find((r) => typ(r) === 'BLOCK_RECORD' && g(r, 2) === n);
  const vps = R.filter((r) => typ(r) === 'VIEWPORT' && r.some((p) => p[0] === 69 && Number(p[1]) > 1));
  const lines = R.filter((r) => typ(r) === 'LINE'), H = {};
  let n = 0xA00; const nh = () => (n++).toString(16).toUpperCase();
  const objs = [];
  const xd = (r) => { const h = nh(); r.splice(2, 0, [102, '{ACAD_XDICTIONARY'], [360, h], [102, '}']); const o = [[0, 'DICTIONARY'], [5, h], [330, hOf(r)], [100, 'AcDbDictionary'], [280, '1'], [281, '1']]; objs.push(o); return o; };
  const add = (dict, key, type, body) => { const h = nh(); dict.push([3, key], [360, h]); objs.push([[0, type], [5, h], [330, hOf(dict)], ...body]); return h; };
  // 1) pencere katmanları: ilk pencerede B donuk; A katmanı ilk pencerede mavi, ikincide %50 saydam
  vps[0].splice(vps[0].findIndex((p) => p[0] === 90), 0, [331, hOf(lay('B'))]);
  const da = xd(lay('A'));
  const ov = (key, app, list) => add(da, key, 'XRECORD', [[100, 'AcDbXrecord'], [280, '1'], ...list.flatMap(([v, c, x]) => [[102, app], [335, v], [c, x], [102, '}']])]);
  ov('ADSK_XREC_LAYER_COLOR_OVR', '{ADSK_LYR_COLOR_OVERRIDE', [[hOf(vps[0]), 420, String(0xc3000005 | 0)]]);
  ov('ADSK_XREC_LAYER_ALPHA_OVR', '{ADSK_LYR_ALPHA_OVERRIDE', [[hOf(vps[1]), 440, String(0x02000080)]]);
  add(da, 'YABANCI_VERI', 'XRECORD', [[100, 'AcDbXrecord'], [280, '1'], [1, 'katman verisi'], [330, hOf(lay('B'))]]);
  lay('B').push([1001, 'YABANCI'], [1000, 'katman XDATA']);
  // 2) çizim sırası: model uzayında ilk çizgi en öne; KAPI içinde ikinci çizgi arkaya
  const ms = R.filter((r) => /^(LINE|INSERT)$/.test(typ(r)) && g(r, 330) === hOf(br('*Model_Space'))).map(hOf);
  const kapi = lines.filter((r) => g(r, 330) === hOf(br('KAPI'))).map(hOf);
  const sort = (name, dict, prs) => add(dict, 'ACAD_SORTENTS', 'SORTENTSTABLE', [[100, 'AcDbSortentsTable'], [330, hOf(br(name))], ...prs.flatMap(([e, s]) => [[331, e], [5, s]])]);
  const order = [...ms.slice(1), ms[0]];
  sort('*Model_Space', xd(br('*Model_Space')), order.map((h, i) => [h, ms[i]]));
  // 4) dinamik blok: KAPI değerlendirme grafiği, *U5 XDATA bağı, INSERT temsil verisi
  const dk = xd(br('KAPI'));
  const gr = add(dk, 'ACAD_ENHANCEDBLOCK', 'ACAD_EVALUATION_GRAPH', [[100, 'AcDbEvalGraph'], [96, '1'], [97, '1'], [91, '0'], [93, '32']]);
  const par = nh(); objs[objs.length - 1].push([360, par]);
  objs.push([[0, 'BLOCKVISIBILITYPARAMETER'], [5, par], [330, gr], [100, 'AcDbEvalExpr'], [90, '1'], [100, 'AcDbBlockVisibilityParameter'], [281, '1'], [301, 'Gorunurluk'], [303, 'Acik'], [94, '1'], [331, kapi[1]]]);
  sort('KAPI', dk, [[kapi[0], kapi[1]], [kapi[1], kapi[0]]]);
  br('*U5').push([1001, 'AcDbBlockRepBTag'], [1070, '1'], [1005, hOf(br('KAPI'))]);
  const ui = R.find((r) => typ(r) === 'INSERT' && g(r, 2) === '*U5');
  const di = xd(ui), rep = add(di, 'AcDbBlockRepresentation', 'DICTIONARY', [[100, 'AcDbDictionary'], [280, '1'], [281, '1']]), rd = objs[objs.length - 1];
  assert.equal(hOf(rd), rep);
  add(rd, 'AcDbRepData', 'ACDB_BLOCKREPRESENTATION_DATA', [[100, 'AcDbBlockRepresentationData'], [70, '1'], [340, hOf(br('KAPI'))]]);
  // 3) pafta sayfa ayarı: VoltCAD'in bilmediği yazıcı ve kâğıt
  const lo = R.find((r) => typ(r) === 'LAYOUT' && r.some((p) => p[0] === 1 && p[1] === 'P1'));
  const set = (c, v) => { const i = lo.findIndex((p) => p[0] === c); if (i >= 0) lo[i] = [c, v]; else lo.splice(lo.findIndex((p) => p[1] === 'AcDbLayout'), 0, [c, v]); };
  for (const [c, v] of [[2, 'OCE TDS600.pc3'], [4, 'Ozel_Rulo_(914.00_x_2000.00_MM)'], [40, '7.25'], [41, '3.5'], [44, '914.0'], [45, '2000.0'], [70, '8880'], [7, 'proje.ctb'], [76, '2'], [77, '5'], [78, '450'], [148, '1.5']]) set(c, v);
  const ps = R.find((r) => typ(r) === 'DICTIONARY' && hOf(r) === '11'), ph = nh();
  ps.push([3, 'RULO'], [350, ph]);
  objs.push([[0, 'PLOTSETTINGS'], [5, ph], [330, '11'], [100, 'AcDbPlotSettings'], [1, 'RULO'], ...lo.slice(lo.findIndex((p) => p[1] === 'AcDbPlotSettings') + 1, lo.findIndex((p) => p[1] === 'AcDbLayout')).filter((p) => p[0] !== 1)]);
  // CLASS, APPID ve nesneler
  const clsEnd = R.findIndex((r) => typ(r) === 'ENDSEC' && R.slice(0, R.indexOf(r)).some((q) => typ(q) === 'SECTION' && q[1][1] === 'CLASSES'));
  R.splice(clsEnd, 0, ...[['SORTENTSTABLE', 'AcDbSortentsTable'], ['ACAD_EVALUATION_GRAPH', 'AcDbEvalGraph'], ['BLOCKVISIBILITYPARAMETER', 'AcDbBlockVisibilityParameter'], ['ACDB_BLOCKREPRESENTATION_DATA', 'AcDbBlockRepresentationData']]
    .map(([a, b]) => [[0, 'CLASS'], [1, a], [2, b], [3, 'ObjectDBX Classes'], [90, '0'], [280, '0'], [281, '0']]));
  const app = R.find((r) => typ(r) === 'APPID');
  R.splice(R.indexOf(app) + 1, 0, ...['YABANCI', 'AcDbBlockRepBTag'].map((a) => [[0, 'APPID'], [5, nh()], [330, g(app, 330)], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbRegAppTableRecord'], [2, a], [70, '0']]));
  const oi = R.findIndex((r) => typ(r) === 'SECTION' && r[1][1] === 'OBJECTS'), oe = R.findIndex((r, i) => i > oi && typ(r) === 'ENDSEC');
  R.splice(oe, 0, ...objs);
  const hs = R[0].findIndex((p) => p[1] === '$HANDSEED'); R[0][hs + 1][1] = '1000';
  Object.assign(H, { ms, order, kapi, vp: vps.map(hOf), A: hOf(lay('A')), B: hOf(lay('B')) });
  return { txt: textOf(R.flat()), H };
}
export const FX = fixture();
export const full = (doc, opts) => { PW.patchOptions.enabled = false; try { return writeDxf2004(doc, opts); } finally { PW.patchOptions.enabled = true; } };
