// Ü2.10a ikinci AutoCAD uyumluluk turu: pencere katmanları, SORTENTSTABLE, sayfa ayarları, dinamik blok verisi.
// Fikstür: VoltCAD'in kendi yazdığı DXF'e metinle eklenen AutoCAD yapıları (sentetik) + samples/ (depoda; indirme yok).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { parseSource } from '../src/dxf/sourcedoc.js';
import * as PW from '../src/dxf/patchwriter.js';
import { ovrGroups } from '../src/dxf/x2scan.js';
import { effectiveBlockName, dynamicBlockKind, sortByTable } from '../src/dxf/x2model.js';
import { sortPairs, lastX2Stats } from '../src/dxf/x2write.js';
import { vpLayerMap, setVpFrozen, setVpOverride, rawToColor, colorToRaw } from '../src/vplayers.js';
import { normHandle } from '../src/dxfident.js';
import { registry } from '../src/ext-api.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dxfpatch.js';
import '../src/ext/plot.js';
import '../src/ext/uyum2a.js';
import '../src/ext/vcad2.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const SAMPLE = (f) => fileURLToPath(new URL(`../samples/${f}`, import.meta.url));
export function openBuf(buf, name) {
  const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  const doc = new CadDocument();
  doc.load(db, name);
  return doc;
}
const openDxf = (txt, name = 'k.dxf') => openBuf(Buffer.from(txt, 'latin1'), name);
const pairsOf = (txt) => { const L = txt.replace(/\r?\n$/, '').split(/\r?\n/), o = []; for (let i = 0; i + 1 < L.length; i += 2) o.push([parseInt(L[i], 10), L[i + 1]]); return o; };
const textOf = (P) => P.map(([c, v]) => `${String(c).padStart(3)}\r\n${v}`).join('\r\n') + '\r\n';
export const recsOf = (txt) => { const o = []; for (const p of pairsOf(txt)) { if (p[0] === 0) o.push([p]); else o[o.length - 1].push(p); } return o; };
const typ = (r) => r[0][1].trim(), g = (r, c) => r.find((p) => p[0] === c)?.[1], hOf = (r) => g(r, 5);

/** Tutamaç denetimi: yinelenen yok, işaretçiler tanımlı, $HANDSEED üstte */
export function audit(txt) {
  const S = parseSource(txt), defs = new Set(), dup = [], bad = []; let max = 0;
  for (const r of S.recs) if (r.h) { if (defs.has(r.h)) dup.push(r.h); defs.add(r.h); max = Math.max(max, parseInt(r.h, 16)); }
  for (const r of S.recs) for (let k = r.s + 1; k < r.e; k++) { const c = S.code[k]; if ((c >= 320 && c <= 369) || (c >= 390 && c <= 399)) { const h = normHandle(S.vl[k]); if (h && !defs.has(h)) bad.push(`${r.type}:${c}:${h}`); } }
  assert.deepEqual(dup, [], 'yinelenen tutamaç'); assert.deepEqual(bad, [], 'tanımsız işaretçi'); assert.ok(S.handseed > max, 'HANDSEED');
}

const LN = (x, layer = '0') => ({ type: 'LINE', layer, startPoint: { x, y: 0, z: 0 }, endPoint: { x, y: 10, z: 0 } });
const VP = (x) => ({ type: 'VIEWPORT', layer: '0', viewportCenter: { x, y: 100, z: 0 }, width: 100, height: 80, displayCenter: { x: 5, y: 5 }, viewHeight: 40, status: 1 });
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
const patch = (doc) => { const t = writeDxf2004(doc); assert.equal(PW.lastPatchReport.mode, 'patch', JSON.stringify(PW.lastPatchReport)); return t; };
const xs = (doc) => doc.order.map((id) => doc.items.get(id).e).map((e) => (e.type === 'LINE' ? 'L' + e.startPoint.x : e.name));
const VPS = (doc) => doc.layouts[0].viewports;

/** Belgenin beklenen (kaynaktaki) hali */
function check(doc, what = '') {
  const [a, b] = VPS(doc);
  assert.deepEqual(a.frozenLayers, ['B'], what); assert.equal(b.frozenLayers, undefined);
  assert.equal(a.layerOvr?.A?.aci, 5, what); assert.equal(a.layerOvr.A.color, '#0000ff'); assert.equal(b.layerOvr?.A?.tr, 50, what);
  assert.deepEqual(xs(doc), ['L2', 'L3', '*U5', 'KAPI', 'L1'], what);
  assert.deepEqual(doc.blocks.get('KAPI').entities.map((e) => e.startPoint.x), [1, 0], what);
  assert.equal(effectiveBlockName(doc, '*U5'), 'KAPI', what); assert.equal(dynamicBlockKind(doc, '*U5'), 'instance');
}
const objBody = (txt, type) => recsOf(txt).filter((r) => typ(r) === type);
function checkText(txt, what) {
  audit(txt);
  const lo = objBody(txt, 'LAYOUT').find((r) => r.some((p) => p[0] === 1 && p[1] === 'P1'));
  assert.equal(g(lo, 2), 'OCE TDS600.pc3', what); assert.equal(g(lo, 4), 'Ozel_Rulo_(914.00_x_2000.00_MM)'); assert.equal(g(lo, 7), 'proje.ctb');
  for (const [c, v] of [[40, 7.25], [41, 3.5], [44, 914], [45, 2000], [70, 8880], [76, 2], [77, 5], [78, 450], [148, 1.5]]) assert.equal(Number(g(lo, c)), v, `${what} LAYOUT ${c}`);
  const ps = objBody(txt, 'PLOTSETTINGS').find((r) => g(r, 1) === 'RULO');
  assert.equal(g(ps, 2), 'OCE TDS600.pc3', what); assert.equal(Number(g(ps, 78)), 450);
  assert.ok(/katman verisi/.test(txt)); assert.ok(/katman XDATA/.test(txt));
}
function checkDyn(txt, what) {
  assert.equal(objBody(txt, 'ACAD_EVALUATION_GRAPH').length, 1, what);
  const p = objBody(txt, 'BLOCKVISIBILITYPARAMETER')[0]; assert.ok(p, what);
  const br = recsOf(txt).find((r) => typ(r) === 'BLOCK_RECORD' && g(r, 2) === 'KAPI');
  const u = recsOf(txt).find((r) => typ(r) === 'BLOCK_RECORD' && g(r, 2) === '*U5');
  assert.equal(g(u, 1005), hOf(br), what);
  assert.ok(recsOf(txt).some((r) => typ(r) === 'LINE' && hOf(r) === g(p, 331)), what + ' görünürlük nesnesi');
  assert.equal(g(objBody(txt, 'ACDB_BLOCKREPRESENTATION_DATA')[0], 340), hOf(br), what);
}

test('okuma: pencere katmanları, çizim sırası, etkin blok adı', () => check(openDxf(FX.txt)));

test('değişmeyen DXF yama ile aynen yazılır', () => {
  const out = patch(openDxf(FX.txt));
  assert.equal(out.replace(/\r/g, ''), FX.txt.replace(/\r/g, ''));
});

test('tam yeniden yazım: bütün veri korunur ve geri okunur', () => {
  const doc = openDxf(FX.txt), out = full(doc);
  checkText(out, 'tam'); checkDyn(out, 'tam'); check(openDxf(out), 'tam');
  assert.equal(lastX2Stats.dynLost, 0); assert.equal(lastX2Stats.sort, 2);
  const again = full(openDxf(out)); checkText(again, '2. tur'); checkDyn(again, '2. tur');
});

test('.vcad gidiş dönüşünden sonra tam yazım aynı veriyi taşır', () => {
  const doc = openDxf(FX.txt), o = JSON.parse(JSON.stringify(doc.toNative()));
  const d2 = new CadDocument(); d2.loadNative(o, 'a.vcad');
  check(d2, 'vcad'); const out = full(d2); checkText(out, 'vcad'); checkDyn(out, 'vcad');
});

// ---------------------------------------------------------------- düzenleme → yama

const only = (a, b) => { const A = new Map(recsOf(a).map((r) => [typ(r) + hOf(r), JSON.stringify(r)])), B = new Map(recsOf(b).map((r) => [typ(r) + hOf(r), JSON.stringify(r)])); return [...B].filter(([k, v]) => A.get(k) !== v && !/^SECTION/.test(k)).map(([k]) => k).sort(); };

test('yama: pencere dondurma ve geçersiz kılma yalnız ilgili kayıtları değiştirir', () => {
  const doc = openDxf(FX.txt), [a, b] = VPS(doc);
  setVpFrozen(a, 'B', false); setVpFrozen(b, 'A', true);
  setVpOverride(a, 'A', { color: '#123456', lw: 50, lt: 'CONTINUOUS' });
  const out = patch(doc); audit(out);
  const d = openDxf(out), [x, y] = VPS(d);
  assert.equal(x.frozenLayers, undefined); assert.deepEqual(y.frozenLayers, ['A']);
  assert.deepEqual(x.layerOvr.A, { color: '#123456', lw: 50, lt: 'CONTINUOUS' }); assert.equal(y.layerOvr.A.tr, 50);
  const ch = only(FX.txt, out);
  assert.ok(ch.every((k) => /^(VIEWPORT|LAYER|XRECORD|DICTIONARY)/.test(k)), ch.join());
  assert.equal(ch.filter((k) => k.startsWith('VIEWPORT')).length, 2);
  checkText(out, 'yama'); checkDyn(out, 'yama');
  setVpOverride(a, 'A', null); setVpOverride(b, 'A', null);
  const o2 = patch(doc); audit(o2);
  assert.ok(!/_OVR/.test(o2)); assert.equal(VPS(openDxf(o2))[0].layerOvr, undefined); assert.ok(/katman verisi/.test(o2));
});

test('yama ve tam yazım: DRAWORDER, silme ve ekleme sıra tablosunu günceller', () => {
  for (const save of [patch, full]) {
    const doc = openDxf(FX.txt);
    doc.order = [doc.order[4], ...doc.order.slice(0, 4)]; // L1 arkaya
    let out = save(doc); audit(out);
    assert.deepEqual(xs(openDxf(out)), ['L1', 'L2', 'L3', '*U5', 'KAPI'], save.name);
    const d2 = openDxf(FX.txt);
    const id = d2.order[0]; // L2 silinir, yeni nesne en alta
    d2.commit('sil', [{ id, before: d2.items.get(id).e, after: null }]);
    d2._insert(LN(9)); d2.order = [d2.order[d2.order.length - 1], ...d2.order.slice(0, -1)];
    out = save(d2); audit(out);
    assert.deepEqual(xs(openDxf(out)), ['L9', 'L3', '*U5', 'KAPI', 'L1'], save.name);
    checkText(out, save.name); checkDyn(out, save.name);
  }
});

test('yama: yalnız silme de sıra tablosunda sarkan başvuru bırakmaz', () => {
  const doc = openDxf(FX.txt), id = doc.order[4];
  doc.commit('sil', [{ id, before: doc.items.get(id).e, after: null }]);
  const out = patch(doc); audit(out); assert.deepEqual(xs(openDxf(out)), ['L2', 'L3', '*U5', 'KAPI']);
});

test('yeni pencere yama ile yazılır; paftada sıra değişikliği korunur', () => {
  for (const save of [patch, full]) {
    const doc = openDxf(FX.txt), L = doc.layouts[0];
    L.viewports.push({ ...VP(380), frozenLayers: ['A'], layerOvr: { B: { tr: 30 } } });
    L.entities.reverse();
    const out = save(doc); audit(out);
    const M = openDxf(out).layouts[0];
    assert.equal(M.viewports.length, 3, save.name); assert.deepEqual(M.viewports[2].frozenLayers, ['A']); assert.equal(M.viewports[2].layerOvr.B.tr, 30);
    assert.equal(M.viewports[2].viewHeight, 40);
    assert.deepEqual(M.entities.map((e) => e.startPoint.x), [6, 5], save.name);
  }
});

test('sayfa ayarı: yalnız değişen alan yazılır, bilinmeyen yazıcı ve kâğıt kalır', () => {
  for (const save of [patch, full]) {
    const doc = openDxf(FX.txt), s = doc._pageSetups.current.P1;
    s.styleTable = 'monochrome.ctb'; s.lwScale = !s.lwScale;
    const lo = objBody(save(doc), 'LAYOUT').find((r) => r.some((p) => p[0] === 1 && p[1] === 'P1'));
    assert.equal(g(lo, 7), 'monochrome.ctb', save.name); assert.equal(g(lo, 2), 'OCE TDS600.pc3'); assert.equal(g(lo, 4), 'Ozel_Rulo_(914.00_x_2000.00_MM)');
    assert.equal(Number(g(lo, 70)), 8880 ^ 64, save.name); assert.equal(Number(g(lo, 44)), 914); assert.equal(Number(g(lo, 78)), 450);
  }
});

test('dinamik blok: taşınan örnek ve yeniden adlandırılan tanım bağı koparmaz', () => {
  for (const save of [patch, full]) {
    const doc = openDxf(FX.txt), it = [...doc.items.values()].find((i) => i.e.name === '*U5');
    const after = structuredClone(it.e); after.insertionPoint.x += 5;
    doc.commit('taşı', [{ id: it.id ?? it.e.id, before: it.e, after }]);
    const out = save(doc); audit(out); checkDyn(out, save.name);
  }
});

test('katman silme ve yeniden adlandırma pencere verisinde sarkma bırakmaz', () => {
  for (const save of [patch, full]) {
    const doc = openDxf(FX.txt), L = doc.layers.get('A');
    doc.layers.delete('A'); L.name = 'YENI'; doc.layers.set('YENI', L);
    for (const it of doc.items.values()) if (it.e.layer === 'A') it.e.layer = 'YENI';
    for (const fn of registry.layerRename) fn(doc, 'A', 'YENI');
    const out = save(doc); audit(out);
    const d = openDxf(out);
    assert.equal(VPS(d)[0].layerOvr.YENI.aci, 5, save.name); assert.equal(VPS(d)[1].layerOvr.YENI.tr, 50); assert.ok(/katman verisi/.test(out));
  }
});
