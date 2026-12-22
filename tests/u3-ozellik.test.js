// Ü3.6 — Özellikler paleti modeli, QSELECT, SELECTSIMILAR, MATCHPROP grupları, geçerli özellikler (CEL*)
// (src/props/*, src/matchprop.js, src/ext/{propspalette,qselect}.js; docs/features/ozellikler.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { setHost, getSysvar, setSysvar, registry } from '../src/ext-api.js';
import { defsFor, registerEntityProps, ctxOf, editorCtx, setHatchAngle, setHatchScale, setHatchPattern } from '../src/props/registry.js';
import { propsModel, applyField, common } from '../src/props/model.js';
import { qselect, qprops, operatorsFor, similarIds, similarKey } from '../src/props/qselect.js';
import { colorValue, setColor, transValue, setTrans, parseTrans, currentProps, lwIndex } from '../src/props/common.js';
import { patternToDefLines, BUILTIN_PATTERNS } from '../src/hatchpat.js';
import { matchProps, registerMatchHandler, defaultMatchSettings, MATCH_PROPS } from '../src/matchprop.js';
import { writeDxf2004 } from '../src/dxf2004.js';

const EXT_DIR = new URL('../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT_DIR));

const R2D = 180 / Math.PI;
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);
const line = (x1, y1, x2, y2, extra = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 }, ...extra });
const circle = (x, y, r, extra = {}) => ({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x, y, z: 0 }, radius: r, ...extra });
const field = (type, key, e = null, c = ctxOf()) => defsFor(type, e, c).find((f) => f.key === key);
const get = (e, key, c = ctxOf()) => field(e.type, key, e, c).get(e, c);
const set = (e, key, v, c = ctxOf()) => field(e.type, key, e, c).set(e, v, c);
const flat = (m) => Object.fromEntries(m.cats.flatMap((c) => c.fields.map((f) => [f.def.key, f])));

function mk(doc = new CadDocument()) {
  const renderer = { canvas: { addEventListener() {}, focus() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
  const msgs = [];
  const app = { renderer, doc, message: (m) => msgs.push(m), prompt() {}, onTool() {}, aliases: {} };
  const ed = new Editor(app);
  setHost({ app, editor: ed, renderer, get doc() { return ed.doc; }, modelDoc: doc, toast: (m) => msgs.push(m) });
  return { ed, doc, app, msgs, renderer };
}

// ---------------------------------------------------------------- palet modeli
test('LINE: AutoCAD alanları; boy ve açı salt okunur, uçlar düzenlenir', () => {
  const e = line(0, 0, 30, 40);
  const m = propsModel([e], {});
  assert.equal(m.title, 'Çizgi');
  assert.deepEqual(m.cats.map((c) => c.key), ['general', 'v3d', 'geometry']);
  const f = flat(m);
  assert.equal(f.length.value, 50); assert.equal(f.length.ro, true);
  near(f.angle.value, Math.atan2(40, 30) * R2D); assert.equal(f.angle.ro, true);
  assert.equal(f.dX.value, 30); assert.equal(f.dX.ro, true);
  assert.equal(f.startX.ro, false);
  assert.deepEqual(m.cats[0].fields.map((x) => x.def.key), ['color', 'layer', 'ltype', 'ltscale', 'plotstyle', 'lweight', 'transp', 'thickness']);
  set(e, 'endY', 0); assert.equal(e.endPoint.y, 0);
  set(e, 'endZ', 40); assert.equal(get(e, 'length'), 50); // 3B boy
});

test('çoklu seçim: ortak değer ya da *FARKLI*; karışık türlerde yalnız ortak alanlar, tür süzgeci', () => {
  const a = circle(0, 0, 5, { layer: 'A' }), b = circle(10, 0, 5, { layer: 'B' }), l = line(0, 0, 1, 0, { layer: 'A' });
  const two = flat(propsModel([a, b], {}));
  assert.equal(two.layer.varies, true); assert.equal(two.radius.value, 5); assert.equal(two.centerX.varies, true);
  const mix = propsModel([a, b, l], {});
  assert.deepEqual(mix.cats.map((c) => c.key), ['general', 'v3d']);
  assert.deepEqual(mix.types.map((x) => [x.type, x.count]), [['CIRCLE', 2], ['LINE', 1]]);
  const only = propsModel([a, b, l], {}, 'LINE');
  assert.equal(only.count, 1); assert.equal(flat(only).length.value, 1);
  assert.deepEqual(common([{ v: 1 }, { v: 1 + 1e-12 }], (e) => e.v), { value: 1 });
});

test('CIRCLE: çap, çevre ve alan düzenlenir (AutoCAD); ARC: alan ve boy salt okunur, açılar düzenlenir', () => {
  const c = circle(0, 0, 5);
  set(c, 'diameter', 20); assert.equal(c.radius, 10);
  set(c, 'circum', 2 * Math.PI * 3); near(c.radius, 3);
  set(c, 'area', Math.PI * 16); near(c.radius, 4);
  const arc = { type: 'ARC', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 2, startAngle: 0, endAngle: Math.PI / 2 };
  assert.equal(field('ARC', 'area').set, undefined); assert.equal(field('ARC', 'arcLength').set, undefined);
  near(get(arc, 'arcLength'), Math.PI); near(get(arc, 'area'), Math.PI - 2); near(get(arc, 'endY'), 2);
  set(arc, 'endAngle', 180); near(arc.endAngle, Math.PI); near(get(arc, 'totalAngle'), 180);
});

test('aynalı OCS (z = −1) daire ve yay dünya koordinatıyla gösterilir ve düzenlenir', () => {
  const c = circle(-10, 5, 2, { extrusionDirection: { x: 0, y: 0, z: -1 } });
  assert.equal(get(c, 'centerX'), 10);
  set(c, 'centerX', 12);
  assert.equal(c.center.x, 12); assert.equal(c.extrusionDirection.z, 1); assert.equal(get(c, 'centerX'), 12);
  const t = { type: 'TEXT', layer: '0', text: 'x', textHeight: 1, startPoint: { x: -3, y: 0 }, extrusionDirection: { x: 0, y: 0, z: -1 } };
  assert.equal(get(t, 'posX'), 3);
  set(t, 'posX', 8); near(get(t, 'posX'), 8);
});

test('polyline: köşe gezgini, genel genişlik, kapalı, çizgi tipi üretimi; alan ve boy salt okunur', () => {
  const p = { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0, startWidth: 1, endWidth: 2 }, { x: 10, y: 5 }, { x: 0, y: 5 }] };
  const f = flat(propsModel([p], { vi: 1 }));
  assert.equal(f.vertex.value, 2); assert.equal(f.vertexX.value, 10); assert.equal(f.startWidth.value, 1);
  assert.equal(f.area.value, 50); assert.equal(f.area.ro, true); assert.equal(f.length.value, 30);
  assert.equal(f.width.none, true); // parça genişlikleri farklı
  assert.equal(flat(propsModel([p, p], {})).vertex, undefined); // çoklu seçimde köşe alanı yok
  set(p, 'vertexX', 20, ctxOf({ vi: 1 })); assert.equal(p.vertices[1].x, 20);
  set(p, 'closed', false); set(p, 'ltgen', true); assert.equal(p.flag, 128);
  set(p, 'width', 3); assert.equal(p.constantWidth, 3); assert.equal(p.vertices[1].endWidth, 3);
});

test('ELLIPSE: büyük yarıçap değişince küçük korunur; oran 1 aşılmaz; açı gerçek açıdır', () => {
  const e = { type: 'ELLIPSE', layer: '0', center: { x: 0, y: 0 }, majorAxisEndPoint: { x: 10, y: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2 };
  set(e, 'majorR', 20); assert.equal(e.majorAxisEndPoint.x, 20); near(get(e, 'minorR'), 5);
  const d = field('ELLIPSE', 'majorR');
  assert.equal(d.valid(4, e), false); assert.equal(d.valid(6, e), true);
  assert.equal(field('ELLIPSE', 'minorR').valid(21, e), false);
  set(e, 'startAngle', 45); near(get(e, 'startAngle'), 45);
  near(Math.atan2(e.axisRatio * Math.sin(e.startAngle), Math.cos(e.startAngle)) * R2D, 45); // çizilen uç 45° doğrultuda
  near(get(e, 'endAngle'), 360);
});

test('konum ve açılar etkin UCS\'ye göre', () => {
  const { ed } = mk();
  ed.setUcs({ o: [100, 0], a: Math.PI / 2 });
  const c = editorCtx(ed), e = line(100, 10, 100, 30);
  near(get(e, 'startX', c), 10); near(get(e, 'startY', c), 0); near(get(e, 'angle', c), 0); near(get(e, 'dX', c), 20);
  set(e, 'startX', 0, c); near(e.startPoint.x, 100); near(e.startPoint.y, 0);
  const t = { type: 'TEXT', layer: '0', text: 'a', textHeight: 1, startPoint: { x: 100, y: 0 }, rotation: Math.PI / 2 };
  near(get(t, 'rotation', c), 0); set(t, 'rotation', 90, c); near(t.rotation, Math.PI);
});

test('TEXT hizalaması hizalama noktasını korur; konum hizalı yazıyı bütün olarak taşır; INSERT öznitelikleri birlikte gider', () => {
  const t = { type: 'TEXT', layer: '0', text: 'a', textHeight: 1, startPoint: { x: 5, y: 6 }, endPoint: { x: 0, y: 0 }, halign: 0, valign: 0 };
  set(t, 'justify', '4,0'); assert.deepEqual([t.halign, t.endPoint.x, t.endPoint.y], [4, 5, 6]);
  set(t, 'posX', 15); assert.equal(t.endPoint.x, 15); assert.equal(t.startPoint.x, 15);
  set(t, 'justify', '0,0'); assert.equal(t.startPoint.x, 15); assert.equal(t.endPoint.x, 0);
  const i = { type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 0, y: 0, z: 0 }, attribs: [{ type: 'ATTRIB', tag: 'NO', text: { text: '1', startPoint: { x: 1, y: 1 }, textHeight: 1 } }] };
  set(i, 'posX', 10); assert.equal(i.insertionPoint.x, 10); assert.equal(i.attribs[0].text.startPoint.x, 11);
  const m = propsModel([i], {});
  assert.equal(m.cats.find((c) => c.key === 'attr').fields[0].def.label, 'NO');
  set(i, 'att0', '7'); assert.equal(i.attribs[0].text.text, '7');
});

test('HATCH: ölçek ve açı desen çizgilerini yeniden kurar (sıfırdan üretilenle aynı); dolu taramada ölçek yok', () => {
  const p = BUILTIN_PATTERNS.get('ANSI32'), org = { x: 3, y: 4 };
  const h = { type: 'HATCH', layer: '0', patternName: 'ANSI32', solidFill: 0, patternType: 1, patternAngle: 0, patternScale: 1, _hatchOrigin: org, definitionLines: patternToDefLines(p, { origin: org }), boundaryPaths: [] };
  setHatchScale(h, 2); setHatchAngle(h, Math.PI / 6);
  const want = patternToDefLines(p, { scale: 2, angle: Math.PI / 6, origin: org });
  h.definitionLines.forEach((L, i) => { near(L.base.x, want[i].base.x); near(L.base.y, want[i].base.y); near(L.offset.x, want[i].offset.x); near(L.offset.y, want[i].offset.y); near(L.angle, want[i].angle); });
  setHatchPattern(h, 'solid');
  assert.equal(h.solidFill, 1); assert.equal(h.definitionLines.length, 0);
  const f = flat(propsModel([h], {}));
  assert.equal(f.pscale.none, true); assert.equal(f.pscale.ro, true); assert.equal(f.pname.value, 'SOLID');
});

test('applyField: tek geri alma adımı, yalnız seçilen tür, kilitli katman atlanır, geçersiz değer hiçbirini değiştirmez', () => {
  const doc = new CadDocument();
  doc.addLayer('KILIT'); doc.addLayer('Y');
  const ids = doc.addEntities('x', [circle(0, 0, 1), circle(5, 0, 2), circle(9, 0, 3, { layer: 'KILIT' }), line(0, 0, 1, 1)]);
  doc.layers.get('KILIT').locked = true;
  const n = doc.undoStack.length;
  assert.deepEqual(applyField(doc, ids, field('CIRCLE', 'radius'), 7, {}, 'CIRCLE'), { n: 2, locked: 1 });
  assert.equal(doc.undoStack.length, n + 1);
  assert.deepEqual(ids.slice(0, 3).map((i) => doc.items.get(i).e.radius), [7, 7, 3]);
  doc.undo(); assert.equal(doc.items.get(ids[1]).e.radius, 2);
  assert.ok(applyField(doc, ids, field('CIRCLE', 'radius'), -1, {}, 'CIRCLE').error);
  assert.ok(applyField(doc, ids, field('LINE', 'length'), 5, {}, 'LINE').error);
  assert.ok(applyField(doc, ids, field('LINE', 'layer'), 'YOK', {}).error);
  assert.equal(applyField(doc, ids, field('LINE', 'layer'), 'Y', {}).n, 3);
});

test('registerEntityProps: başka birim türe alan ekler / yerleşik alanı değiştirir', () => {
  const off = registerEntityProps('ACAD_TABLE', [{ key: 'tablestyle', cat: 'misc', label: 'Tablo stili', kind: 'text', get: (e) => e.ts }]);
  assert.equal(flat(propsModel([{ type: 'ACAD_TABLE', layer: '0', ts: 'S1' }], {})).tablestyle.value, 'S1');
  off(); assert.equal(field('ACAD_TABLE', 'tablestyle'), undefined);
});

// ---------------------------------------------------------------- renk, saydamlık, geçerli özellikler
test('renk ve saydamlık değerleri gidiş-dönüş', () => {
  const e = {};
  setColor(e, '#ff8000'); assert.equal(colorValue(e), '#ff8000'); assert.equal(e.color, 0xff8000);
  setColor(e, 3); assert.equal(colorValue(e), 3); assert.equal(e.color, undefined);
  for (const v of [0, 1, 33, 50, 90, 'BYLAYER', 'BYBLOCK']) { setTrans(e, v); assert.equal(transValue(e), v); }
  assert.equal(transValue({ transparency: 0, transparencyType: 0 }), 'BYLAYER'); // LibreDWG varsayılanı
  assert.equal(parseTrans('ByLayer'), 'BYLAYER'); assert.equal(parseTrans('91'), null); assert.equal(parseTrans(''), null);
  assert.equal(lwIndex({ lineweight: -1 }), 29);
});

test('CELTYPE / CELTSCALE / CELWEIGHT / CETRANSPARENCY yeni nesneye yazılır, .vcad ile saklanır, DXF başlığına girer', () => {
  const { ed, doc } = mk();
  assert.deepEqual(ed.newEntityProps(), { layer: '0', colorIndex: 256, lineType: '', isVisible: true }); // varsayılan: eski davranış
  setSysvar('CELTYPE', 'dashed'); setSysvar('CELTSCALE', 2.5); setSysvar('CELWEIGHT', 50); setSysvar('CETRANSPARENCY', '40');
  assert.throws(() => setSysvar('CELTYPE', 'YOKBOYLE')); assert.throws(() => setSysvar('CELWEIGHT', 51)); assert.throws(() => setSysvar('CETRANSPARENCY', '95'));
  const p = ed.newEntityProps();
  assert.equal(p.lineType, 'DASHED'); assert.equal(p.lineTypeScale, 2.5); assert.equal(p.lineweight, 11); assert.equal(transValue(p), 40);
  const native = JSON.parse(JSON.stringify(doc.toNative()));
  const d2 = mk().doc;
  d2.loadNative(native, 'x');
  assert.equal(currentProps(d2).lineType, 'DASHED'); assert.equal(getSysvar('CELTSCALE'), 2.5);
  mk(doc);
  const dxf = writeDxf2004(doc);
  assert.match(dxf, /\$CELTSCALE\s+40\s+2\.5/); assert.match(dxf, /\$CELWEIGHT\s+370\s+50/);
});

// ---------------------------------------------------------------- QSELECT
function qdoc() {
  const doc = new CadDocument();
  doc.addLayer('E-AYD'); doc.addLayer('GIZLI'); doc.addLayer('KILIT');
  const ids = doc.addEntities('x', [
    circle(0, 0, 5, { colorIndex: 1 }), circle(20, 0, 10, { layer: 'E-AYD' }), line(0, 0, 100, 0, { colorIndex: 1 }), line(0, 5, 3, 5),
    { type: 'TEXT', layer: '0', text: 'Pano A', textHeight: 2, startPoint: { x: 0, y: 0 } }, { type: 'MTEXT', layer: '0', text: '{\\fArial;Pano} B', textHeight: 2, insertionPoint: { x: 0, y: 9 } },
    circle(0, 0, 5, { layer: 'GIZLI' }), circle(0, 0, 5, { layer: 'KILIT' }),
  ]);
  doc.layers.get('GIZLI').off = true; doc.layers.get('KILIT').locked = true;
  return { doc, ids };
}
test('QSELECT: işleçler, tür, dahil/hariç, ekleme, kapsam; gizli ve kilitli nesneler seçilmez', () => {
  const { doc, ids } = qdoc(), S = new Set();
  const q = (o, sel = S) => qselect(doc, sel, { scope: 'all', type: '', include: true, append: false, ...o }).map((i) => ids.indexOf(i));
  assert.deepEqual(q({ type: 'CIRCLE', prop: 'radius', op: '>', value: 5 }), [1]);
  assert.deepEqual(q({ type: 'CIRCLE', prop: 'radius', op: '=', value: 5 }), [0]);
  assert.deepEqual(q({ type: 'CIRCLE', op: 'all' }), [0, 1]);
  assert.deepEqual(q({ prop: 'color', op: '=', value: 1 }), [0, 2]);
  assert.deepEqual(q({ prop: 'layer', op: '*', value: 'e-*' }), [1]);
  assert.deepEqual(q({ type: 'LINE', prop: 'length', op: '<', value: 100 }), [3]);
  assert.deepEqual(q({ type: 'TEXT', prop: 'contents', op: '*', value: '*pano*' }), [4]);
  assert.deepEqual(q({ type: 'MTEXT', prop: 'contents', op: '=', value: 'Pano B' }), [5]); // biçim kodları sayılmaz
  assert.deepEqual(q({ type: 'CIRCLE', prop: 'radius', op: '>', value: 5, include: false }), [0, 2, 3, 4, 5]); // ölçüte uymayan her şey
  assert.deepEqual(q({ scope: 'sel', prop: 'color', op: '=', value: 1 }, new Set([ids[2], ids[3]])), [2]);
  assert.deepEqual(q({ type: 'CIRCLE', op: 'all', append: true }, new Set([ids[3]])), [3, 0, 1]);
  assert.throws(() => q({ type: 'LINE', prop: 'radius', op: '=', value: 1 }));
});
test('QSELECT: çoklu türde yalnız genel özellikler; joker yalnız metin / katman / stilde', () => {
  const { doc, ids } = qdoc();
  const all = qprops(doc, ids, '').map((d) => d.key);
  assert.ok(all.includes('layer') && !all.includes('radius') && !all.includes('thickness')); // MTEXT kalınlık taşımaz
  assert.ok(qprops(doc, ids, 'CIRCLE').some((d) => d.key === 'radius'));
  assert.ok(!qprops(doc, ids, 'CIRCLE').some((d) => d.q === false || d.single));
  assert.deepEqual(operatorsFor(field('CIRCLE', 'radius')).map(([k]) => k), ['=', '<>', '>', '<', 'all']);
  assert.deepEqual(operatorsFor(field('TEXT', 'contents')).map(([k]) => k), ['=', '<>', '*', 'all']);
  assert.deepEqual(operatorsFor(field('LINE', 'color')).map(([k]) => k), ['=', '<>', 'all']);
});

// ---------------------------------------------------------------- SELECTSIMILAR
test('SELECTSIMILARMODE: varsayılan katman + ad; bitler renk / stil; komut önceden seçimle hemen çalışır', () => {
  const { ed, doc, msgs } = mk();
  doc.addLayer('A');
  const ins = (name, layer = '0') => ({ type: 'INSERT', layer, name, insertionPoint: { x: 0, y: 0 } });
  const ids = doc.addEntities('x', [ins('P'), ins('P'), ins('Q'), ins('P', 'A'), line(0, 0, 1, 0), line(0, 0, 1, 0, { colorIndex: 2 })]);
  assert.deepEqual(similarIds(doc, [ids[0]]).map((i) => ids.indexOf(i)), [0, 1]);
  assert.deepEqual(similarIds(doc, [ids[0]], 0).map((i) => ids.indexOf(i)), [0, 1, 2, 3]); // 0: yalnız tür
  assert.deepEqual(similarIds(doc, [ids[4]], 1).map((i) => ids.indexOf(i)), [4]);
  assert.notEqual(similarKey({ type: 'TEXT', styleName: 'A' }, 64), similarKey({ type: 'TEXT', styleName: 'B' }, 64));
  ed.sel.add(ids[4]); ed.run('SELECTSIMILAR');
  assert.deepEqual([...ed.sel].map((i) => ids.indexOf(i)).sort(), [4, 5]); assert.match(msgs.at(-1), /2 öğe seçildi/);
  setSysvar('SELECTSIMILARMODE', 3);
  ed.sel.clear(); ed.run('SELECTSIMILAR'); // seçim yok: istem
  assert.match(ed.tool.prompt, /Nesneleri seçin veya \[Ayarlar\]/);
  ed.sel.add(ids[4]); ed.enter();
  assert.equal(ed.tool, null); assert.deepEqual([...ed.sel], [ids[4]]);
  setSysvar('SELECTSIMILARMODE', 130);
});

// ---------------------------------------------------------------- MATCHPROP
test('MATCHPROP: polyline genişliği + çizgi tipi üretimi, saydamlık, gradyan; değişken genişlik aktarılmaz', () => {
  const poly = (x = {}) => ({ type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }], ...x });
  const src = poly({ constantWidth: 4, flag: 129 }); setTrans(src, 60);
  const r = matchProps(src, poly());
  assert.equal(r.e.constantWidth, 4); assert.equal(r.e.flag, 128); // kapalılık (1) aktarılmaz
  assert.equal(transValue(r.e), 60); assert.ok(r.changed.includes('polyline') && r.changed.includes('transparency'));
  assert.equal(matchProps(poly({ vertices: [{ x: 0, y: 0, startWidth: 1, endWidth: 3 }, { x: 1, y: 0 }] }), poly({ constantWidth: 2 })).e.constantWidth, 2);
  const g = { type: 'HATCH', patternName: 'SOLID', solidFill: 1, gradientFlag: 1, gradientName: 'LINEAR', gradientColors: [{ rgb: 1 }, { rgb: 2 }], boundaryPaths: [] };
  const h = matchProps(g, { type: 'HATCH', patternName: 'ANSI31', solidFill: 0, boundaryPaths: [1] });
  assert.equal(h.e.gradientName, 'LINEAR'); assert.deepEqual(h.e.boundaryPaths, [1]);
  assert.equal(matchProps({ type: 'HATCH', patternName: 'ANSI31', solidFill: 0 }, g).e.gradientFlag, undefined);
});
test('MATCHPROP: pencere ölçeği ve kilidi; tablo yalnız kayıtlı uygulayıcıyla; ayar kapalıysa çağrılmaz', () => {
  const v = matchProps({ type: 'VIEWPORT', height: 100, viewHeight: 5000, statusBitFlags: 16384 }, { type: 'VIEWPORT', height: 50, viewHeight: 50, statusBitFlags: 1 });
  assert.equal(v.e.viewHeight, 2500); assert.equal(v.e.statusBitFlags, 16385);
  const S = { type: 'ACAD_TABLE', ts: 'A' }, D = { type: 'ACAD_TABLE', ts: 'B' };
  assert.equal(matchProps(S, D).e.ts, 'B');
  const off = registerMatchHandler('table', (s, d) => { if (s.type !== 'ACAD_TABLE' || d.type !== 'ACAD_TABLE') return false; d.ts = s.ts; return true; });
  assert.equal(matchProps(S, D).e.ts, 'A');
  assert.equal(matchProps(S, D, { ...defaultMatchSettings(), table: false }).e.ts, 'B');
  off(); assert.throws(() => registerMatchHandler('yok', () => true));
  assert.deepEqual([...new Set(MATCH_PROPS.map((p) => p.group))], ['basic', 'special']);
});

// ---------------------------------------------------------------- DXF gidiş-dönüş alanı
test('nesne saydamlığı DXF XDATA alanı: değer ve ByBlock geri okunur', () => {
  const f = registry.xdataFields.find((x) => x.key === 'transp'), a = {}, b = {};
  setTrans(a, 40); f.set(b, f.get(a)); assert.equal(transValue(b), 40);
  assert.equal(f.get({ transparencyType: 0, transparency: 0 }), '');
});

// ---------------------------------------------------------------- gerçek dosya: her türde alan okunur, aynı değeri yazmak geometriyi değiştirmez
test('örnek DXF: bütün türlerde alanlar hatasız okunur; okunan değer geri yazılınca çizim değişmez (UCS dahil)', async () => {
  const M = await import('../node_modules/@mlightcad/libredwg-web/dist/libredwg-web.js');
  const { parseDrawing } = await import('../src/parsecore.js');
  const lib = await M.LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm', import.meta.url)));
  const buf = fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url));
  const res = parseDrawing(lib, M, 'example_2000.dxf', buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  const { doc, ed } = mk();
  doc.load(res.db || res, 'x');
  const shape = (e) => { const it = { id: -1, e }; doc._build(it); return it.prims.flatMap((p) => p.pts || p.rings?.flat() || [p.x, p.y, p.h, p.rot]).filter(Number.isFinite); };
  const types = new Set();
  let n = 0;
  for (const ucs of [null, { o: [12, -7], a: 0.4 }]) {
    ed.setUcs(ucs);
    const c = editorCtx(ed);
    for (const it of [...doc.items.values()]) {
      types.add(it.e.type);
      const a = shape(structuredClone(it.e));
      for (const f of propsModel([it.e], c).cats.flatMap((x) => x.fields)) {
        if (f.ro || f.none || f.value === '' || f.value === undefined || f.def.key === 'pname') continue; // pname: yerleşik olmayan desen yeniden kurulamaz
        assert.equal(f.def.valid ? f.def.valid(f.value, it.e, c) : true, true, `${it.e.type}.${f.def.key} = ${f.value} geçerli olmalı`);
        const e = structuredClone(it.e);
        f.def.set(e, f.value, c);
        const b = shape(e);
        assert.equal(a.length, b.length, `${it.e.type}.${f.def.key}`);
        for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) <= 1e-5 * Math.max(1, Math.abs(a[i])), `${it.e.type}.${f.def.key}: ${a[i]} → ${b[i]}`);
        n++;
      }
    }
  }
  assert.ok(types.size >= 15, [...types].join()); assert.ok(n > 1000, String(n));
});
