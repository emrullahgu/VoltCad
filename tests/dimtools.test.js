// Ölçü motoru, DIMSTYLE değişkenleri, düzenleme komutları, tutamaçlar, dosyadan gelen ölçünün çevrilmesi (src/dim/*, src/ext/dimtools.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { tess, I, textWidth } from '../src/geometry.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dimstyle.js';
import '../src/ext/annot.js';
import { dimEditTool, dimTeditTool, dimSpaceTool, dimBreakTool, dimInspectTool, dimJoglineTool, dimCenterTool } from '../src/ext/dimtools.js';
import { linearDimTool as dimLinearTool, radialDimTool as dimRadialTool, angularDimTool as dimAngularTool, arcLengthDimTool as dimArcTool, ordinateDimTool as dimOrdinateTool } from '../src/commands/dims.js';
import { dimParts, dimTextBox, linearGeometry, fitRule } from '../src/dim/draw.js';
import { fmtLength, fmtAngle, dimString } from '../src/dim/format.js';
import { nativizeDim, stripDstyle } from '../src/dim/nativize.js';
import { dimGrips, dimGripStretch, dimGripApply } from '../src/dim/grips.js';
import { spaceDims, justifyDimText, moveDimText, homeDimText, obliqueDim } from '../src/dim/edit.js';
import { createStyle, dsState, propsFromStyle, normalizeStyle, updateDimsChanges, overrideDimsChanges, usageCount } from '../src/dimstyle.js';
import { transformEntity } from '../src/document.js';
import { reopen, dims } from './_dimrt.mjs';
import { getSysvar, setSysvar } from '../src/ext-api.js';
import { smartDimTool } from '../src/ext/smartdim.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { breakDim } from '../src/dim/edit.js';

const P = (x, y) => ({ x, y, z: 0 });
const O = { measure: textWidth };
const st = (v) => propsFromStyle(normalizeStyle({ DIMTXT: 2.5, DIMASZ: 2.5, DIMDEC: 2, ...v }, 'S'), {});
const lin = (L = 40, v = {}, o = {}) => ({ type: 'DIMENSION', _native: true, layer: '0', text: '', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(L, 0), definitionPoint: P(L, 12), ...st(v), ...o });
const parts = (e, k, part) => dimParts(e, O).filter((p) => (!k || p.k === k) && (!part || p.part === part));
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, `${m || ''} ${a} ≠ ${b}`);
const str = (e) => parts(e, 'text').map((p) => p.str).join('|');
const strip = (s) => s.replace(/\uE000/g, '');

test('uzunluk ve açı biçimleri (DIMLUNIT, DIMZIN, DIMRND, DIMAUNIT)', () => {
  assert.equal(fmtLength(12.5, { dec: 3, zin: 0 }), '12,500');
  assert.equal(fmtLength(12.5, { dec: 3, zin: 8 }), '12,5');
  assert.equal(fmtLength(0.5, { dec: 2, zin: 4 }), ',50');
  assert.equal(fmtLength(12.34, { dec: 2, rnd: 0.25 }), '12,25');
  assert.equal(fmtLength(1234.5, { unit: 1, dec: 2, sep: '.' }), '1.23E+03');
  assert.equal(fmtLength(30, { unit: 4, dec: 4, zin: 0 }), `2'-6"`);
  assert.equal(fmtLength(24, { unit: 4, dec: 4, zin: 0 }), `2'`);
  assert.equal(fmtLength(24, { unit: 4, dec: 4, zin: 1 }), `2'-0"`);
  assert.equal(fmtLength(3.5, { unit: 5, dec: 1, frac: 2 }), '3 1/2');
  assert.equal(fmtAngle(Math.PI / 4, { dec: 0 }), '45°');
});

test('ölçü metni: <>, önek/sonek, tolerans, sınır, ikinci birim', () => {
  assert.equal(str(lin(40, {}, { text: 'yakl. <> mm' })), 'yakl. 40 mm');
  assert.equal(str(lin(40, { DIMPOST: 'L=<> mm' })), 'L=40 mm');
  assert.equal(strip(dimString(lin(40, { DIMTOL: 1, DIMTP: 0.1, DIMTM: 0.1 }), 40)), '40±0,1');
  const lim = str(lin(40, { DIMLIM: 1, DIMTP: 0.1, DIMTM: 0.2 }));
  assert.ok(lim.includes('40,1') && lim.includes('39,8'), lim);
  assert.match(str(lin(25.4, { DIMALT: 1, DIMALTD: 2 })), /25,4 \[1,00\]/);
  assert.equal(str(lin(40, {}, { text: ' ' })), '', 'tek boşluk: yazı yok');
  assert.equal(str({ ...lin(), _kind: 'rad', centerPoint: P(0, 0), arcPoint: P(20, 0), radius: 10 }), 'R10');
  assert.equal(str({ ...lin(), _kind: 'rad', centerPoint: P(0, 0), arcPoint: P(20, 0), radius: 10, text: 'özel' }), 'özel', 'kullanıcı yazısına R eklenmez');
});

test('ölçü metninde \\P, %%c, \\U+ ve \\\\ kodları', () => {
  const two = parts(lin(40, {}, { text: '<>\\PTİP.' }), 'text');
  assert.deepEqual(two.map((p) => p.str), ['40', 'TİP.']);
  assert.ok(two[0].y > two[1].y && two[1].y > 12, 'iki satır da çizginin üstünde');
  assert.equal(str(lin(40, {}, { text: '%%c<>' })), 'Ø40');
  assert.equal(str(lin(40, {}, { text: '<>%%d %%p1' })), '40° ±1');
  assert.equal(str(lin(40, {}, { text: '\\U+2205<>' })), '∅40');
  assert.equal(str(lin(40, {}, { text: 'a\\\\b' })), 'a\\b');
  assert.deepEqual(parts(lin(40, { DIMALT: 1, DIMALTD: 1, DIMPOST: '<> mm\\X' }), 'text').map((p) => p.str), ['40 mm', '[1,6]']);
});

test('sığdırma: geniş ölçüde ok ve yazı içeride, dar ölçüde DIMATFIT kuralı', () => {
  assert.deepEqual(fitRule(lin(), 40, 5, 0.6, 5), { textIn: true, arrIn: true });
  assert.deepEqual(fitRule(lin(6, { DIMATFIT: 0 }), 6, 3, 0.6, 5), { textIn: false, arrIn: false });
  assert.deepEqual(fitRule(lin(6, { DIMATFIT: 1 }), 6, 3, 0.6, 5), { textIn: true, arrIn: false }, '1: önce oklar dışarı');
  assert.deepEqual(fitRule(lin(6, { DIMATFIT: 2 }), 6, 3, 0.6, 5), { textIn: false, arrIn: true }, '2: önce yazı dışarı');
  assert.deepEqual(fitRule(lin(), 9, 7, 0.6, 5), { textIn: true, arrIn: false }, '3: yazı sığıyorsa içeride kalır');
  assert.deepEqual(fitRule(lin(), 6, 7, 0.6, 5), { textIn: false, arrIn: true }, '3: yalnız oklar sığıyor');
  assert.ok(parts(lin(3, { DIMSOXD: 1 }), 'fill').length === 2, 'DIMSOXD, DIMTIX kapalıyken etkisiz');
  assert.equal(parts(lin(3, { DIMSOXD: 1, DIMTIX: 1 }), 'fill').length, 0);
  assert.ok(dimTextBox(lin(2, { DIMATFIT: 0 }), O).x > 2, 'sığmayan yazı 2. uzatma çizgisinin ötesinde');
});

test('gizleme, sabit uzatma, düşey yer, çerçeve ve oklar', () => {
  assert.equal(parts(lin(), 'pl', 'E').length, 2);
  assert.equal(parts(lin(40, { DIMSE1: 1 }), 'pl', 'E').length, 1);
  const f = parts(lin(40, { DIMFXLON: 1, DIMFXL: 3 }), 'pl', 'E')[0].pts;
  near(f[3] - f[1], 3 + 1.25, 'sabit uzatma + DIMEXE');
  assert.equal(parts(lin(), 'fill').length, 2);
  assert.equal(parts(lin(40, { DIMSD1: 1 }), 'fill').length, 1, 'gizlenen yarının oku da çizilmez');
  near(dimTextBox(lin(40, { DIMTAD: 0 }), O).y, 12, 'DIMTAD 0: çizgi üstünde');
  assert.ok(dimTextBox(lin(40, { DIMTAD: 4 }), O).y < 12);
  assert.ok(parts(lin(40, { DIMGAP: -0.6 }), 'pl', 'D').some((p) => p.pts.length === 10), 'eksi DIMGAP: çerçeve');
  assert.ok(parts(lin(40, { DIMBLK: '_ARCHTICK', DIMDLE: 2 }), 'pl', 'D').some((p) => Math.min(p.pts[0], p.pts[2]) < -1.9), 'DIMDLE taşması');
  const c = parts(lin(40, { DIMCLRD: 1, DIMCLRT: 3 }));
  assert.ok(c.filter((p) => p.part === 'D').every((p) => p.c === 1) && c.find((p) => p.k === 'text').c === 3);
});

test('açısal ölçü alt yarıda yazı yayla çakışmaz; kullanıcı yazısı geçerli', () => {
  const e = { ...lin(), _kind: 'ang', centerPoint: P(0, 0), firstPoint: P(-20, -20), arcPoint: P(20, -20), textPoint: P(0, -20) };
  const b = dimTextBox(e, O);
  assert.ok(Math.abs(Math.hypot(b.x, b.y) - 20) > 1.25, 'yazı yayın üstünde değil');
  assert.equal(str({ ...e, text: 'α = <>' }), 'α = 90°');
});

test('eğik ölçü ölçülen değeri değiştirmez; uzatma çizgileri verilen açıda', () => {
  const e = lin();
  assert.ok(obliqueDim(e, Math.PI / 3));
  const g = linearGeometry(e);
  near(g.meas, 40); near(g.q1.y, 12); near(Math.atan2(g.q1.y, g.q1.x), Math.PI / 3);
  assert.equal(obliqueDim(lin(), 0), false, 'ölçü çizgisine paralel eğiklik reddedilir');
});

test('ölçekleme: boylar, aynalama: eğiklik', () => {
  const e = lin(40, { DIMFXLON: 1, DIMFXL: 3, DIMGAP: 1, DIMEXO: 1 }, { _brk: [{ x: 10, y: 12, r: 1 }], _obl: 1 });
  transformEntity(e, [2, 0, 0, 2, 0, 0]);
  assert.equal(e._dimTxt, 5); assert.equal(e._dimExo, 2); assert.equal(e._dimGap, 2); assert.equal(e._dv.DIMFXL, 6); assert.deepEqual([e._brk[0].x, e._brk[0].r], [20, 2]);
  transformEntity(e, [-1, 0, 0, 1, 0, 0]);
  assert.equal(e._obl, -1);
});

test('yazı taşıma, hizalama, varsayılana dönüş', () => {
  const e = moveDimText(lin(), { x: 10, y: 30 });
  const b = dimTextBox(e, O); near(b.x, 10); near(b.y, 30);
  assert.ok(e.definitionPoint.y > 27 && e.definitionPoint.y < 30, 'DIMTMOVE 0: ölçü çizgisi yazıyla gider');
  homeDimText(e); near(dimTextBox(e, O).x, 20);
  const l = lin(); justifyDimText(l, 'left'); assert.ok(dimTextBox(l, O).x < 10);
  const v = lin(0, {}, { subDefinitionPoint2: P(0, 40), definitionPoint: P(12, 0), rotationAngle: Math.PI / 2 }); justifyDimText(v, 'left'); assert.ok(dimTextBox(v, O).y < 10);
  const t2 = moveDimText(lin(40, { DIMTMOVE: 1 }), { x: 10, y: 30 }); near(t2.definitionPoint.y, 12, 'DIMTMOVE 1: çizgi yerinde');
});

test('DIMSPACE: eşit aralık, 0 = aynı hiza, paralel olmayan atlanır', () => {
  const L = [lin(40), lin(60), lin(80)]; L[0].definitionPoint = P(0, 33); L[1].definitionPoint = P(0, 50); L[2].definitionPoint = P(0, 41);
  assert.equal(spaceDims(lin(20), L, 8), 3);
  assert.deepEqual(L.map((e) => linearGeometry(e).q1.y), [20, 36, 28]);
  assert.equal(spaceDims(lin(20), L, 0), 3); near(linearGeometry(L[1]).q1.y, 12);
  assert.equal(spaceDims(lin(20), [lin(40, {}, { rotationAngle: 1 })], 8), 0);
});

// ---------------------------------------------------------------- komutlar
function editor(doc) {
  const log = [];
  const ed = { doc, sel: new Set(), log, app: { message: (s) => log.push(s) }, ucs: null, tool: null, cursor: [0, 0], currentLayer: '0', tol: () => 1, selectionChanged() {}, setPrompt() {}, requestOverlay() {},
    toU: (p) => p, rotU: (p) => p, newEntityProps: () => ({ layer: '0', colorIndex: 256 }), dimProps: () => st({}), finishTool(m) { ed.done = true; if (m) log.push(m); }, r: { view: { s: 1 } },
    hitTest(x, y, tol, f) { for (const [id, it] of doc.items) if ((!f || f(it)) && it.prims.some((p) => p.pts && dist(p, x, y) < tol)) return id; return null; } };
  return ed;
}
const dist = (p, x, y) => { let m = Infinity; for (let i = 0; i + 3 < p.pts.length; i += 2) { const [a, b, c, d] = p.pts.slice(i, i + 4), L = (c - a) ** 2 + (d - b) ** 2, u = L ? Math.max(0, Math.min(1, ((x - a) * (c - a) + (y - b) * (d - b)) / L)) : 0; m = Math.min(m, Math.hypot(a + (c - a) * u - x, b + (d - b) * u - y)); } return m; };
const last = (doc) => doc.items.get(doc.order.at(-1)).e;

test('DIMLINEAR: nesne seç, Düşey / Döndürülmüş / Yazı seçenekleri; DIMALIGNED', () => {
  const doc = new CadDocument(); doc.addEntities('ç', [{ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(30, 40) }]);
  const ed = editor(doc);
  let tl = dimLinearTool(ed, false);
  tl.finish(); tl.onPoint([15, 20]); tl.onValue('V'); tl.onPoint([60, 20]);
  near(linearGeometry(last(doc)).meas, 40, 'düşey');
  tl.onPoint([0, 0]); tl.onPoint([30, 40]); tl.onValue('T'); tl.onValue('<> cm'); tl.onPoint([15, 60]);
  assert.equal(last(doc).text, '<> cm'); near(linearGeometry(last(doc)).meas, 30);
  tl = dimLinearTool(ed, true); tl.onPoint([0, 0]); tl.onPoint([30, 40]); tl.onPoint([0, 30]);
  near(linearGeometry(last(doc)).meas, 50, 'hizalı');
});

test('DIMANGULAR: çizgi çifti, yay, üç nokta; DIMRADIUS, DIMARC, DIMORDINATE, DIMJOGGED', () => {
  const doc = new CadDocument();
  doc.addEntities('ç', [{ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(50, 0) }, { type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(0, 50) }, { type: 'ARC', layer: '0', center: P(200, 0), radius: 20, startAngle: 0, endAngle: Math.PI / 2 }]);
  const ed = editor(doc);
  let tl = dimAngularTool(ed); tl.onPoint([30, 0]); tl.onPoint([0, 30]); tl.onPoint([20, 20]); assert.equal(str(last(doc)), '90°');
  tl = dimAngularTool(ed); tl.onPoint([200 + 20 * Math.SQRT1_2, 20 * Math.SQRT1_2]); tl.onPoint([225, 25]); assert.equal(str(last(doc)), '90°');
  tl = dimAngularTool(ed); tl.finish(); tl.onPoint([0, 0]); tl.onPoint([10, 0]); tl.onPoint([10, 10]); tl.onPoint([20, 5]); assert.equal(str(last(doc)), '45°');
  const on = [200 + 20 * Math.SQRT1_2, 20 * Math.SQRT1_2];
  tl = dimRadialTool(ed, 'rad'); tl.onPoint(on); tl.onPoint([230, 30]); assert.equal(str(last(doc)), 'R20');
  tl = dimArcTool(ed); tl.onPoint(on); tl.onPoint([230, 30]); assert.equal(last(doc)._kind, 'arclen');
  tl = dimRadialTool(ed, 'jog'); tl.onPoint(on); tl.onPoint([205, 2]); tl.onPoint([230, 30]); tl.onPoint([210, 8]); assert.equal(last(doc)._kind, 'jog'); assert.equal(str(last(doc)), 'R20');
  tl = dimOrdinateTool(ed); tl.onPoint([50, 7]); tl.onValue('X'); tl.onPoint([90, 9]); assert.equal(str(last(doc)), '50', 'X seçeneği kılavuz yönünden bağımsız');
  dimCenterTool(ed).onPoint(on); assert.equal(last(doc).type, 'LINE');
});

test('DIMEDIT, DIMTEDIT, DIMSPACE, DIMBREAK, DIMINSPECT, DIMJOGLINE komutları tek adımda geri alınır', () => {
  const doc = new CadDocument();
  const [a, b, c] = doc.addEntities('ö', [lin(100), { ...lin(100), definitionPoint: P(0, 60) }, { type: 'LINE', layer: '0', startPoint: P(25, -10), endPoint: P(25, 100) }]);
  const ed = editor(doc), E = (id) => doc.items.get(id).e;
  ed.sel = new Set([a]);
  let tl = dimEditTool(ed); tl.onValue('N'); tl.onValue('YENİ <>'); assert.equal(E(a).text, 'YENİ <>');
  tl = dimEditTool(ed); tl.onValue('O'); tl.onValue('60'); assert.ok(E(a)._obl); doc.undo(); assert.equal(E(a)._obl, undefined);
  tl = dimTeditTool(ed); tl.onPoint([30, 30]); near(dimTextBox(E(a), O).x, 30); doc.undo();
  tl = dimTeditTool(ed); tl.onValue('L'); assert.equal(E(a)._dv.DIMJUST, 1); doc.undo();
  tl = dimBreakTool(ed); tl.finish(); assert.equal(E(a)._brk.length, 1); near(E(a)._brk[0].x, 25);
  tl = dimBreakTool(ed); tl.onValue('R'); assert.equal(E(a)._brk, undefined);
  tl = dimInspectTool(ed); tl.finish(); tl.onValue('A1'); tl.finish(); assert.deepEqual(E(a)._insp, { shape: 'round', label: 'A1', rate: '100%' });
  tl = dimJoglineTool(ed); tl.onPoint([60, 12]); tl.onPoint([80, 12]); near(E(a)._jog, 0.8);
  ed.sel.clear();
  tl = dimSpaceTool(ed); tl.onPoint([90, 12]); tl.spec.onSelection([b]); tl.onValue('10'); near(linearGeometry(E(b)).q1.y, 22);
  assert.ok(c);
});

test('tutamaçlar: uzatma başı, ölçü çizgisi, yazı; seçenekler', () => {
  const doc = new CadDocument(), [id] = doc.addEntities('ö', [lin()]), e = structuredClone(doc.items.get(id).e);
  const G = dimGrips(e, { doc }), k = (n) => G.filter((x) => x.k === n);
  assert.deepEqual(G.map((x) => x.k), ['p1', 'p2', 'q1', 'q2', 'text']);
  dimGripStretch(e, k('p2'), 10, 0); near(linearGeometry(e).meas, 50); near(linearGeometry(e).q1.y, 12);
  dimGripStretch(e, k('q1'), 5, 8); near(linearGeometry(e).q1.y, 20);
  dimGripStretch(e, k('text'), 7, 0); assert.ok(e._textMoved);
  dimGripApply(e, 'text', 'home', null); assert.equal(e._textMoved, undefined);
});

// ---------------------------------------------------------------- DXF
test('DXF: ek değişkenler, oklar ve yabancı ölçünün çevrilmesi gidiş-dönüşte aynı çizimi verir', async () => {
  const doc = new CadDocument(), s = dsState(doc);
  createStyle(s.tbl, 'A'); Object.assign(s.tbl.A, { DIMTXT: 3, DIMASZ: 2, DIMDEC: 1, DIMTOL: 1, DIMTP: 0.1, DIMTM: 0.2, DIMCLRD: 1, DIMBLK: '_ARCHTICK', DIMTAD: 0, DIMFXLON: 1, DIMFXL: 5, DIMPOST: 'L=<>' });
  const p = propsFromStyle(s.tbl.A, {}), b = { type: 'DIMENSION', _native: true, layer: '0', text: '', ...p };
  const src = [
    { ...b, dimensionType: 0, rotationAngle: 0.3, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(100, 0), definitionPoint: P(0, 40) },
    { ...b, dimensionType: 1, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(100, 50), definitionPoint: P(0, 40), _obl: 1.2 },
    { ...b, _kind: 'ang', centerPoint: P(0, 0), firstPoint: P(30, 0), arcPoint: P(0, 30), textPoint: P(25, 25) },
    { ...b, _kind: 'ord', _axis: 'X', basePoint: P(1, 1), firstPoint: P(30, 0), textPoint: P(30, 30) },
    { ...b, _kind: 'dia', centerPoint: P(0, 0), arcPoint: P(30, 0), radius: 20 },
  ];
  doc.addEntities('ö', src);
  const d = await reopen(doc), D = dims(d);
  assert.equal(dsState(d).tbl.A.DIMBLK, '_ARCHTICK'); assert.equal(dsState(d).tbl.A.DIMFXL, 5, 'R2007+ değişkeni XDATA ile'); assert.equal(dsState(d).tbl.A.DIMPOST, 'L=<>');
  assert.equal(D.length, 5); assert.equal(usageCount(d, 'A'), 5, 'dosyadan gelen ölçü stili kullanıyor sayılır');
  D.forEach((e, i) => {
    assert.ok(!e._native, 'dokunulmayan ölçü dosyadaki bloğuyla çizilir');
    const n = nativizeDim(d, e);
    assert.equal(str(n), str(src[i]), 'metin ' + i);
    const x = dimTextBox(n, O), y = dimTextBox(src[i], O); near(x.x, y.x, 'x' + i); near(x.y, y.y, 'y' + i);
  });
  const ch = overrideDimsChanges(d, [...d.items.keys()], { DIMTXT: 6 });
  assert.equal(ch.length, 5); assert.ok(ch.every((c) => c.after._native && c.after._dimTxt === 6));
  dsState(d).tbl.A.DIMDEC = 0;
  assert.equal(updateDimsChanges(d, ['A']).length, 5, 'stil değişince dosyadan gelen ölçüler de güncellenir');
});

test('DXF: denetim, kırılma, kırık ve kırıklı yarıçap geri kurulur; geçersiz kılmalar korunur', async () => {
  const doc = new CadDocument(), s = dsState(doc);
  createStyle(s.tbl, 'B'); Object.assign(s.tbl.B, { DIMTXT: 2.5, DIMASZ: 2.5 });
  const p = { type: 'DIMENSION', _native: true, layer: '0', text: '', ...propsFromStyle(s.tbl.B, {}) };
  doc.addEntities('ö', [{ ...lin(), ...p, _insp: { shape: 'angular', label: 'Ğ', rate: '50%' }, _jog: 0.7, _brk: [{ x: 5, y: 12, r: 1 }] }, { ...p, _kind: 'jog', centerPoint: P(0, 0), arcPoint: P(50, 0), radius: 50, _ovr: P(10, 5), _jogPt: P(30, 2) }]);
  overrideDimsChanges(doc, [...doc.items.keys()].slice(0, 1), { DIMCLRT: 1, DIMSE1: 1 }).forEach((c) => doc.commit('o', [c]));
  const [a, j] = dims(await reopen(doc));
  assert.ok(a._native); assert.deepEqual(a._insp, { shape: 'angular', label: 'Ğ', rate: '50%' }); near(a._jog, 0.7); assert.equal(a._brk.length, 1);
  assert.equal(a._dv.DIMCLRT, 1); assert.equal(a._dv.DIMSE1, 1);
  assert.equal(j._kind, 'jog'); near(j._ovr.x, 10); near(j.radius, 50);
});

test('DSTYLE XDATA ayıklama öteki uygulamalara dokunmaz', () => {
  assert.deepEqual(stripDstyle([[1001, 'ACAD'], [1000, 'DSTYLE'], [1002, '{'], [1070, '40'], [1040, '2'], [1002, '}'], [1001, 'X'], [1000, 'a']]), [[1001, 'X'], [1000, 'a']]);
  const pr = []; tess(lin(), { m: I, layer: null, color: null, blocks: new Map(), depth: 0 }, pr); assert.ok(pr.length > 5);
});

test('DIMUPT: yerleştirme önizlemesi, otomatik kabul ve DIMTMOVE 2 ile serbest konum', () => {
  const doc = new CadDocument(), ed = editor(doc), s = dsState(doc);
  s.ovr.DIMUPT = 1;
  ed.dimProps = () => st({ DIMTMOVE: 2 });
  const tl = dimLinearTool(ed, false);
  const place = () => { tl.onPoint([0, 0]); tl.onPoint([40, 0]); tl.onPoint([20, 12]); };
  place();
  assert.equal(doc.items.size, 0);
  near(dimTextBox(tl.make([10, 30]), O).y, 30);
  tl.onPoint([10, 30]);
  near(dimTextBox(last(doc), O).x, 10);
  near(linearGeometry(last(doc)).q1.y, 12);
  place(); tl.finish();
  assert.equal(last(doc)._textMoved, undefined);
  assert.equal(doc.undoStack.length, 2);
  const smart = smartDimTool(ed);
  smart.onPoint([100, 0]); smart.onPoint([140, 0]); smart.onPoint([120, 12]);
  assert.equal(doc.items.size, 2);
  smart.onPoint([120, 45]);
  near(dimTextBox(last(doc), O).y, 45);
});

test('DIMARC: kısmi yay, sıfır açısı üzerinden ters sırada seçim, DXF ve yarıçap değişimi', async () => {
  const doc = new CadDocument(), ed = editor(doc);
  const [id] = doc.addEntities('ç', [{ type: 'ARC', layer: '0', center: P(0, 0), radius: 30, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 }]);
  const tl = dimArcTool(ed);
  tl.onPoint([30, 0]); tl.onValue('P');
  tl.onPoint([Math.sqrt(675), 15]); tl.onPoint([-30, 0]); tl.onPoint([Math.sqrt(675), -15]); tl.onPoint([45, 0]);
  assert.equal(last(doc)._partial, true);
  assert.equal(str(last(doc)), '⌒31,42');
  const restored = dims(await reopen(doc))[0];
  assert.equal(restored._partial, true); assert.equal(str(restored), '⌒31,42');
  doc.modifyIds('y', [id], (e) => { e.radius = 60; });
  assert.equal(str(last(doc)), '⌒62,83');
});

test('DIMTFAC ve DIMTOLJ simetrik sapmada, DIMAPOST alt satırda uygulanır', () => {
  const e = lin(25.4, { DIMTOL: 1, DIMTP: 0.1, DIMTM: 0.1, DIMTFAC: 0.5, DIMTOLJ: 2 });
  const [main, tol] = parts(e, 'text');
  near(tol.h, main.h * 0.5); near(tol.y + tol.h, main.y + main.h);
  const [a, b] = parts(lin(25.4, { DIMALT: 1, DIMALTD: 2, DIMAPOST: '\\X[] in' }), 'text');
  assert.equal(b.str, '[1,00 in]');
  assert.ok(a.y > 12 && b.y < 12);
});

test('DIMASSOC 0: yeni ölçü tek adımda maskesiyle parçalanır, mevcut ölçünün kopyası ölçü kalır', () => {
  const doc = new CadDocument(), ed = editor(doc), old = getSysvar('DIMASSOC');
  ed.dimProps = () => st({ DIMTFILL: 1, DIMCLRD: 2 });
  try {
    setSysvar('DIMASSOC', 0);
    const tl = dimLinearTool(ed, false);
    tl.onPoint([0, 0]); tl.onPoint([40, 0]); tl.onPoint([20, 12]);
    const types = doc.order.map((id) => doc.items.get(id).e.type);
    assert.ok(!types.includes('DIMENSION') && types.includes('SOLID') && types.includes('LINE'));
    assert.ok(types.includes('WIPEOUT') && types.indexOf('WIPEOUT') < types.indexOf('TEXT'));
    doc.undo(); assert.equal(doc.items.size, 0);
    doc.redo(); assert.equal(doc.items.size, types.length);
    doc.addEntities('Kopya', [lin()]);
    assert.equal(dims(doc).length, 1);
  } finally { setSysvar('DIMASSOC', old); }
});

test('Ölçü maskesi: DXF *D bloğunda WIPEOUT, sınıf kaydı ve sözlüğü, HANDSEED sınırı', () => {
  const doc = new CadDocument();
  doc.addEntities('ö', [lin(40, { DIMTFILL: 1 })]);
  const dxf = writeDxf2004(doc).replaceAll('\r', '');
  assert.match(dxf, /\n\s*0\nWIPEOUT\n/);
  assert.match(dxf, /\n\s*1\nWIPEOUT\n/);
  assert.ok(dxf.includes('ACAD_WIPEOUT_VARS'));
  const seed = parseInt(dxf.match(/\$HANDSEED\n\s*5\n([A-F0-9]+)/i)[1], 16);
  for (const m of dxf.matchAll(/\n\s*(?:5|105)\n([A-F0-9]+)\n/gi)) if (m.index !== dxf.indexOf('\n', dxf.indexOf('$HANDSEED'))) assert.ok(parseInt(m[1], 16) < seed);
});

test('Eş merkezli dairelerde yarıçap ölçüsü seçilen yarıçapa bağlanır', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('ç', [5, 20].map((radius) => ({ type: 'CIRCLE', layer: '0', radius, center: P(0, 0) })));
  const tl = dimRadialTool(editor(doc), 'rad');
  tl.onPoint([20, 0]); tl.onPoint([30, 0]);
  assert.equal(last(doc)._dassoc.r[0].u, doc.items.get(ids[1]).e.uid);
  doc.modifyIds('y', [ids[0]], (e) => { e.radius = 7; });
  assert.equal(str(last(doc)), 'R20');
});

test('DIMTEDIT: yazıyı öbür bölgeye taşımak ölçülen açıyı değiştirmez, Home stil yaslamasını korur', () => {
  const e = { ...lin(), _kind: 'ang', centerPoint: P(0, 0), firstPoint: P(20, 0), arcPoint: P(0, 20), textPoint: P(30, 30) };
  moveDimText(e, P(-20, 30));
  assert.equal(str(e), '90°');
  near(dimTextBox(e, O).x, -20);
  const l = lin(40, { DIMJUST: 2 });
  const home = dimTextBox(l, O);
  moveDimText(l, P(10, 20)); homeDimText(l);
  near(dimTextBox(l, O).x, home.x);
  assert.equal(l._dovr, undefined);
});

test('DIMBREAK: açık ok uçlarını kesmez; gizli yarıda dışarı taşan ölçü çizgisi yoktur', () => {
  const e = lin(40, { DIMBLK: '_OPEN30' });
  const heads = parts(e, 'pl').filter((p) => p.arrow);
  assert.equal(heads.length, 4);
  breakDim(e, [[{ t: 'pl', pts: [1, 0, 1, 25] }]]);
  assert.deepEqual(parts(e, 'pl').filter((p) => p.arrow), heads);
  const small = lin(4, { DIMSD2: 1, DIMATFIT: 0 });
  assert.ok(parts(small, 'pl', 'D').every((p) => p.pts.every((v, i) => i % 2 || v <= 2 + 1e-9)));
});

test('DXF: yay boyu, açı, yarıçap, kırıklı yarıçap ve koordinat ilişkileri yeniden açıldıktan sonra etkin', async () => {
  const doc = new CadDocument(), ed = editor(doc);
  doc.addEntities('ç', [{ type: 'ARC', layer: '0', center: P(10, 20), radius: 20, startAngle: 0, endAngle: Math.PI / 2 }]);
  const pick = [10 + 20 * Math.SQRT1_2, 20 + 20 * Math.SQRT1_2];
  for (const tool of [dimArcTool(ed), dimAngularTool(ed), dimRadialTool(ed, 'rad')]) {
    tool.onPoint(pick); tool.onPoint([40, 50]);
  }
  const jog = dimRadialTool(ed, 'jog');
  jog.onPoint(pick); jog.onPoint([16, 23]); jog.onPoint([40, 50]); jog.onPoint([20, 29]);
  const ord = dimOrdinateTool(ed);
  ord.onPoint([30, 20]); ord.onPoint([30, 60]);
  const src = dims(doc);
  assert.ok(src.every((e) => e._dassoc));
  const d = await reopen(doc), back = dims(d);
  const order = (a, b) => a._kind.localeCompare(b._kind);
  src.sort(order); back.sort(order);
  assert.deepEqual(back.map((e) => e._kind), src.map((e) => e._kind));
  back.forEach((e, i) => {
    assert.deepEqual(e._dassoc, src[i]._dassoc);
    assert.equal(str(e), str(src[i]));
    near(dimTextBox(e, O).x, dimTextBox(src[i], O).x);
  });
  const arc = [...d.items.values()].find((it) => it.e.type === 'ARC');
  d.commit('y', [{ id: arc.id, before: arc.e, after: { ...arc.e, radius: 40 } }]);
  assert.deepEqual(dims(d).sort(order).map(str), ['90°', '⌒62,83', 'R40', '50', 'R40']);
  d.undo();
  assert.deepEqual(dims(d).sort(order).map(str), src.map(str));
});
