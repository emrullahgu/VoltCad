// Ü3.4 bağımsız denetim: birleştirmede özellikler, yükselti (z), seçim geri alma, KOPYALA geri al, dış başvuru, kilitli katman,
// iç içe eğik blok, spline uzunluğu. Belge: docs/features/duzenleme-secenekleri.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { sv, trimSettings } from '../src/cmdvars.js';
import { SYSVARS } from '../src/sysvars.js';
import { curveOf } from '../src/curves.js';
import { curveLength } from '../src/editgeom.js';
import { lengthenBy } from '../src/editgeom.js';
import '../src/ext/trimmodes.js';
import '../src/ext/editcmds.js';
import '../src/ext/dxfcompat.js';
import { applySplineData, splineData } from '../src/splinedata.js';

const B = { layer: '0', colorIndex: 256 }, D = Math.PI / 180;
const near = (a, b, m = '', e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≈ ${b}`);
const np = (p, x, y, m = '', e = 1e-6) => { near(p.x ?? p[0], x, m + ' x', e); near(p.y ?? p[1], y, m + ' y', e); };
const line = (a, b, c, d, x = {}) => ({ type: 'LINE', ...B, startPoint: { x: a, y: b, z: 0 }, endPoint: { x: c, y: d, z: 0 }, ...x });
const arc = (x, y, r, a, b) => ({ type: 'ARC', ...B, center: { x, y, z: 0 }, radius: r, startAngle: a * D, endAngle: b * D });
const circle = (x, y, r) => ({ type: 'CIRCLE', ...B, center: { x, y, z: 0 }, radius: r });
const poly = (pts, closed = false, x = {}) => ({ type: 'LWPOLYLINE', ...B, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([a, b, bulge = 0]) => ({ x: a, y: b, bulge })), ...x });
const ell = (x, y, mx, my, ratio, a = 0, b = 360) => ({ type: 'ELLIPSE', ...B, center: { x, y, z: 0 }, majorAxisEndPoint: { x: mx, y: my, z: 0 }, axisRatio: ratio, startAngle: a * D, endAngle: b * D });
const spline = (pts) => ({ type: 'SPLINE', ...B, flag: 8, degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], controlPoints: pts.map(([x, y]) => ({ x, y, z: 0 })), weights: [1, 1, 1, 1], fitPoints: [] });

function rig(ents = [], blocks = {}) {
  trimSettings.quick = true; trimSettings.edgeExtend = false;
  for (const [n, v] of [['TRIMMODE', 1], ['PEDITACCEPT', 0]]) SYSVARS.set(n, v);
  const doc = new CadDocument();
  for (const [name, entities] of Object.entries(blocks)) doc.blocks.set(name, { name, basePoint: { x: 0, y: 0, z: 0 }, position: { x: 0, y: 0, z: 0 }, entities });
  const ids = ents.length ? doc.addEntities('x', ents) : [];
  let strokes = 0;
  const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : (...a) => { if (k === 'stroke' || k === 'fill') strokes++; return k === 'measureText' ? { width: 1 } : void a; }), set: (o, k, v) => { o[k] = v; return true; } });
  const renderer = {
    canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600,
    viewRect: () => [-1000, -1000, 1000, 1000], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const msgs = [], prompts = [];
  const app = { renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt: (p) => prompts.push(p), onTool() {}, showText() { return true; } };
  const ed = new Editor(app);
  const R = {
    ed, doc, app, ids, msgs,
    go(...seq) { for (const s of seq) { if (typeof s === 'string') ed.input(s); else if (Array.isArray(s)) ed.tool.onPoint(s); else ed.tool.onPoint(s.p, { shiftKey: !!s.shift }); } return R; },
    sel(...l) { ed.sel.clear(); for (const i of l) ed.sel.add(i); return R; },
    get prompt() { return prompts.at(-1); }, get msg() { return msgs.at(-1)[0]; },
    all: (type) => doc.order.map((id) => doc.items.get(id).e).filter((e) => !type || e.type === type),
    last: (type) => R.all(type).at(-1), e: (id) => doc.items.get(id)?.e,
    idle: () => { assert.equal(ed.tool, null, 'komut bitti: ' + ed.tool?.prompt); return R; },
    /** İmleç p'deyken önizlemede çizilen şekil sayısı; belge değişmez */
    hover(p) { const u = doc.undoStack.length; strokes = 0; ed.tool.preview(ctx, renderer, p); assert.equal(doc.undoStack.length, u); return strokes; },
  };
  return R;
}

const ins = (name, x = {}) => ({ type: 'INSERT', ...B, name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0, ...x });
const lock = (r, n) => r.doc.layers.set(n, { ...(r.doc.layers.get(n) || { name: n, visible: true }), locked: true });

test('JOIN ve PEDIT Birleştir: sonuç kaynağın bütün özelliklerini, yükseltisini ve (PEDIT) tutamacını taşır', () => {
  const P = { colorIndex: 257, color: 0xff0000, lineType: 'DASHED', lineTypeScale: 3, lineweight: 50, transparency: 128, transparencyType: 3 };
  const has = (e) => { for (const k of Object.keys(P)) assert.deepEqual(e[k], P[k], k); };
  let r = rig([line(0, 0, 10, 0, P), line(10, 0, 10, 10)]); r.sel(...r.ids).go('J').idle(); assert.equal(r.last().type, 'LWPOLYLINE'); has(r.last());
  r = rig([{ ...spline([[0, 0], [1, 5], [8, 5], [10, 0]]), ...P }, line(10, 0, 10, 10)]); r.sel(...r.ids).go('J').idle(); assert.equal(r.last().type, 'SPLINE'); has(r.last());
  r = rig([poly([[0, 0], [10, 0]], false, { ...P, flag: 128, elevation: 4 }), line(10, 0, 10, 10)]); const h = r.e(r.ids[0]).handle;
  r.go('PE', [5, 0], 'J', [10, 5], '', '').idle(); has(r.last()); assert.equal(r.last().elevation, 4); assert.equal(r.last().flag & 128, 128, 'çizgi tipi üretimi'); assert.equal(r.last().handle, h);
});

test('Yükselti: kısaltma, köşe, parçalama ve spline birleştirme z değerini yitirmez; ters OCS işareti doğru', () => {
  const l = line(0, 0, 10, 0); l.endPoint.z = 10;
  let r = rig([l]); r.go('LEN', 'P', '50', [9, 0], '').idle(); near(r.last().endPoint.z, 5, 'eğimli çizgi');
  const a = arc(0, 0, 5, 0, 90); a.center.z = 7; r = rig([a, line(-10, 2, 10, 2)]); sv(r.ed, 'FILLETRAD', 0.5); r.go('F', [1, 4.9], [-5, 2]).idle(); near(r.e(r.ids[0]).center.z, 7, 'yay');
  r = rig([poly([[0, 0], [10, 0], [10, 10]], false, { elevation: 3 })]); r.sel(...r.ids).go('X').idle(); assert.ok(r.all('LINE').every((e) => e.startPoint.z === 3 && e.endPoint.z === 3));
  const m = lengthenBy(poly([[0, 0], [10, 0]], false, { elevation: 5, extrusionDirection: { x: 0, y: 0, z: -1 } }), 1, [-10, 0]); assert.equal(m.elevation, -5); near(m.vertices[1].x, -11);
  const S = spline([[0, 0], [1, 5], [8, 5], [10, 0]]); S.controlPoints.forEach((p) => { p.z = 6; }); const L = line(10, 0, 20, 0); L.startPoint.z = L.endPoint.z = 6;
  r = rig([S, L]); r.sel(...r.ids).go('J').idle(); assert.ok(r.last('SPLINE').controlPoints.every((p) => Math.abs(p.z - 6) < 1e-9));
  r = rig([S, line(10, 0, 20, 0)]); r.sel(...r.ids).go('J'); assert.equal(r.all().length, 2, 'z farklı: uçlar değmiyor');
});

test('ESNET seçiminde Geri al yalnız son pencereyi kaldırır', () => {
  const r = rig([poly([[0, 0], [10, 0], [20, 0], [30, 0]])]);
  r.go('S', 'C', '-1,-1', '1,1', 'C', '29,-1', '31,1', 'U', '', 'D', '0,5').idle(); assert.deepEqual(r.last().vertices.map((v) => v.y), [5, 0, 0, 0]);
});

test('KOPYALA: bütün kopyalar geri alınınca Enter bitirir, kaynağın üstüne kopya koymaz', () => {
  const r = rig([line(0, 0, 1, 0)]); sv(r.ed, 'COPYMODE', 0); r.sel(...r.ids).go('CO', '0,0', '5,0', 'U', '').idle(); assert.equal(r.all().length, 1);
});

test('EXPLODE: dış başvuru parçalanmaz; eğik iç içe blokta yazı varken daire kesin elips kalır', () => {
  let r = rig([ins('K')], { K: [line(0, 0, 1, 1)] }); r.doc.blocks.get('K').flags = 4; r.sel(...r.ids).go('X').idle(); assert.equal(r.last().type, 'INSERT'); assert.match(r.msg, /dış referans/);
  r = rig([ins('A', { xScale: 2 })], { A: [ins('B', { rotation: 0.5 })], B: [circle(0, 0, 1), { type: 'TEXT', ...B, text: 'x', startPoint: { x: 0, y: 0, z: 0 }, textHeight: 1 }] });
  r.sel(...r.ids).go('X').idle(); assert.deepEqual(r.all().map((e) => e.type), ['ELLIPSE', 'TEXT']); near(r.last('ELLIPSE').axisRatio, 0.5);
});

test('Seçildikten sonra katmanı kilitlenen nesne ve "Önceki" kümedeki kilitli nesne değiştirilmez', () => {
  let r = rig([line(0, 0, 8, 0), line(8, 0, 8, 8, { layer: 'K' })]); r.sel(...r.ids); lock(r, 'K'); const b = JSON.stringify(r.all());
  r.go('J'); assert.equal(JSON.stringify(r.all()), b); r.ed.cancel(); r.ed.cancel();
  r = rig([line(0, 0, 8, 0, { layer: 'K' })]); r.sel(...r.ids).go('M', '0,0', '1,0').idle(); lock(r, 'K'); const c = JSON.stringify(r.all());
  r.go('M', 'P', '', '0,0', '5,0'); assert.equal(JSON.stringify(r.all()), c);
});

test('Nesne komut sürerken silinirse (ortak çalışma) PEDIT ve ESNET hata vermez', () => {
  const mk = () => { const r = rig([line(0, 0, 8, 0)]); r.id2 = r.doc.addEntities('y', [poly([[10, 2], [10, 10]])])[0]; return r; };
  let r = mk(); r.go('PE', [10, 9], 'E'); r.doc.undo(); r.go('N'); assert.match(r.prompt, /Polyline seçin/);
  r = mk(); r.go('S', 'C', '-1,-1', '20,5', '', '0,0'); r.doc.undo(); r.hover([1, 1]); r.go('1,1').idle(); assert.equal(r.all().length, 1);
});

test('Keskin dönüşlü spline: kısaltılan uzunluk kesin', () => {
  const S = spline([[0, 0], [10, 10], [0, 10], [10, 0.001]]), L = curveLength(S); near(curveLength(lengthenBy(S, -L / 3, [10, 0])), (2 * L) / 3, 'uzunluk', 1e-6);
});

const drawn = (it) => { const v = it.prims.flatMap((p) => Array.from(p.pts || [])).map((x) => Math.round(x * 1e4) / 1e4 + 0); assert.ok(v.length > 20, 'çizim boş'); return v; };
test('DXF 2004 gidiş-dönüş: birleşen rasyonel SPLINE (ağırlıklar, kapalılık) ve 5. derece GEÇİŞ EĞRİSİ aynı eğri olarak açılır', async () => {
  const S0 = spline([[200, 0], [210, 20], [230, 20], [240, 0]]);
  const r = rig([spline([[0, 0], [10, 20], [30, 20], [40, 0]]), arc(45, 0, 5, 180, 270), line(100, 0, 110, 0), line(120, 10, 120, 30), S0, arc(220, 0, 20, 180, 360)]);
  r.sel(r.ids[0], r.ids[1]).go('J').idle(); r.go('BLEND', 'CON', 'S', [109, 0], [120, 12]).idle(); r.sel(r.ids[4], r.ids[5]).go('J').idle();
  r.doc.blocks.set('YAYLI', { name: 'YAYLI', basePoint: { x: 0, y: 0, z: 0 }, entities: [structuredClone(r.all('SPLINE')[0])] }); r.doc.addEntities('b', [ins('YAYLI')]);
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const u8 = new TextEncoder().encode(writeDxf2004(r.doc)), ptr = lib.dwg_read_data(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), Dwg_File_Type.DXF);
  assert.ok(ptr != null); const db = lib.convert(ptr); lib.dwg_free(ptr); normalizeLibredwg(db);
  const doc = new CadDocument();
  doc.load({ header: {}, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, styles: [], blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), layouts: [], entities: db.entities }, 'x.dxf');
  const its = doc.order.map((id) => doc.items.get(id)).filter((it) => it.e.type === 'SPLINE'), S = r.all('SPLINE'); assert.equal(its.length, 3); assert.equal(S.length, 3);
  S.forEach((e, i) => {
    const C = curveOf(e), D = curveOf(its[i].e); assert.equal(D.closed, C.closed, 'kapalılık');
    for (let k = 0; k <= 40; k++) np(D.ev(D.t0 + ((D.t1 - D.t0) * k) / 40), ...C.ev(C.t0 + ((C.t1 - C.t0) * k) / 40), 'nokta', 1e-6);
    const src = r.doc.items.get(r.doc.order.filter((id) => r.e(id).type === 'SPLINE')[i]); assert.deepEqual(drawn(its[i]), drawn(src), 'çizilen noktalar');
  });
  const pick = (dc) => dc.order.map((id) => dc.items.get(id)).find((it) => it.e.type === 'INSERT'); assert.deepEqual(drawn(pick(doc)), drawn(pick(r.doc)), 'blok içindeki spline');
});

test('Spline XDATA: uzun ağırlık listesi parçalanır; nokta sayısı değişmişse uygulanmaz; bozuk veri yok sayılır', async () => {
  const { splineFields } = await import('../src/splinedata.js');
  const n = 60, e = { type: 'SPLINE', flag: 12, controlPoints: Array.from({ length: n }, (_, i) => ({ x: i, y: 0 })), weights: Array.from({ length: n }, (_, i) => 1 + Math.sin(i + 1) / 3) };
  const parts = splineFields.map((f) => f.get(e)); assert.ok(parts.filter(Boolean).length > 1); assert.ok(parts.every((p) => p.length <= 255));
  const b = { ...e, flag: 0, weights: undefined }; parts.forEach((p, i) => { if (p) splineFields[i].set(b, p); }); assert.deepEqual(b.weights, e.weights);
  const c = { ...e, flag: 0, weights: undefined, controlPoints: e.controlPoints.slice(1) }; assert.equal(applySplineData(c, splineData(e)), false); assert.equal(c.weights, undefined);
  for (const s of ['', 'x', '60|1|1*1e9', '60|0|-1*60', '60|0|1*59']) { const d = { ...e, flag: 0, weights: undefined }; assert.equal(applySplineData(d, s), false, s); }
});
