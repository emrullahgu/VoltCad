// MLEADER: eğri kılavuz, ok blokları, çerçeve, bağlantı türleri, dosyadan okuma / yazma, stil güncelleme
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CadDocument } from '../src/document.js';
import { openDxf, reopen } from './_dimrt.mjs';
import { writeDxf2004 } from '../src/dxf2004.js';
import { translate } from '../src/geometry.js';
import { stretchGripEntity, mleaderGrips } from '../src/gripedit.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';
import { commitStyles } from '../src/ext/mleaderui.js';
import { defsFor, ctxOf } from '../src/props/registry.js';
import '../src/ext/annot.js';
import { buildMLeader, normalizeStyle, styleTable, isNativeML, nativizeMLeader, canNativize, explodeMLeader, layoutMLeader, restyleMLeader, importStyles } from '../src/mleader.js';
import { splineControls, splinePath, fromRaw, toRaw, rawToVal, attachDrop } from '../src/mleaderdraw.js';
import { decodeCp, fixMLeaderTexts } from '../src/dwg/mleaderread.js';

const props = { layer: '0', colorIndex: 256 };
const make = (style = {}, o = {}) => buildMLeader({ leaders: [[[0, 0], [40, 10]]], landing: [100, 80], text: 'BİR\\PİKİ', style: { h: 10, ...style }, props, ...o });
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const loaded = (db) => { const d = new CadDocument(); d.load(db, 'x'); importStyles(d, db.mlstyles); return d; };
const mls = (doc) => [...doc.items.values()].map((i) => i.e).filter((e) => /^(MULTI|M)LEADER$/.test(e.type));

test('MLEADERSTYLE: yazı stili değişince soldaki notun genişliği ve bağlantı konumu birlikte güncellenir', () => {
  const styles = new Map([['DAR', { name: 'Dar', widthFactor: 0.5 }]]);
  const so = normalizeStyle({ h: 10, tstyle: 'Standard' }, 'A'), sn = { ...so, tstyle: 'Dar' };
  const e = make(so, { leaders: [[[300, 0]]] });
  const x = e.textAnchor.x;
  assert.ok(restyleMLeader(e, so, sn, null, styles));
  assert.equal(e._ml.wf, 0.5);
  assert.ok(e.textAnchor.x > x);
  assert.ok(restyleMLeader(e, sn, so, null, styles));
  near(e.textAnchor.x, x);
});

test('ham renk dönüşümü ve eğri: noktalar eğrinin üstünde, uçlar aynı', () => {
  for (const v of [0, 1, 7, 255, 256, 0x1000000 + 0x336699]) assert.equal(rawToVal(toRaw(v)), v);
  assert.deepEqual(fromRaw(-1073741824), { colorIndex: 256 });
  const P = [[0, 0], [10, 20], [30, 5], [50, 40]], C = splineControls(P);
  assert.equal(C.length, 10);
  for (let i = 0; i < 4; i++) { near(C[i * 3][0], P[i][0]); near(C[i * 3][1], P[i][1]); }
  for (const i of [3, 6]) { near(C[i][0] - C[i - 1][0], C[i + 1][0] - C[i][0]); near(C[i][1] - C[i - 1][1], C[i + 1][1] - C[i][1]); } // teğet sürekliliği
  const q = splinePath(P, 8);
  near(q.at(-2), 50); near(q.at(-1), 40);
});

test('görünüş: eğri, ok bloğu, çerçeve, renk, alt çizgili bağlantı, kılavuzsuz', () => {
  const doc = new CadDocument();
  const [a, b, c, d] = doc.addEntities('m', [make(), make({ ltype: 2, arrow: '_OPEN30', lcol: 1, tcol: 3, frame: true }), make({ la: 5 }), make({ ltype: 0 })]);
  const P = (id) => doc.items.get(id).prims;
  assert.equal(P(a).filter((p) => p.t === 'fill').length, 1, 'varsayılan ok kapalı dolu');
  assert.ok(P(b).some((p) => p.t === 'pl' && p.curve && p.pts.length > 20));
  assert.equal(P(b).filter((p) => p.t === 'fill').length, 0);
  assert.ok(P(b).filter((p) => p.t === 'pl').every((p) => /ff0000/i.test(p.color)), 'kılavuz rengi');
  assert.ok(P(b).filter((p) => p.t === 'text').every((p) => /00ff00/i.test(p.color)), 'yazı rengi');
  assert.ok(P(b).some((p) => p.closed && p.pts.length === 8), 'çerçeve');
  assert.equal(P(c).filter((p) => p.t === 'pl').length, P(a).filter((p) => p.t === 'pl').length + 1, 'alt çizgi');
  assert.ok(P(d).every((p) => p.t === 'text'), 'kılavuz yok: yalnız yazı');
});

test('bağlantı türleri: iniş çizgisi yazı kutusunun doğru yerinde', () => {
  const H = 10 + 10 * 1.667;
  for (const [type, drop] of [[0, 0], [1, 5], [2, H / 2], [3, H - 5], [4, H], [7, 10]]) {
    const e = make({ la: type });
    near(e.textAnchor.y - 80, drop, 0.01);
    near(attachDrop(type, 10, H), drop);
  }
  const l = make({ ra: 4 }, { leaders: [[[300, 0]]] });
  assert.equal(l.leaderSections[0].doglegVector.x, -1);
  near(l.textAnchor.y - 80, H, 0.01);
});

test('patlatma: eğri SPLINE, çerçeve, seçilen ok', () => {
  const x = explodeMLeader(make({ ltype: 2, frame: true, arrow: '_DOT' })), T = x.map((e) => e.type);
  assert.ok(T.includes('SPLINE') && T.includes('SOLID') && T.includes('MTEXT'));
  const s = x.find((e) => e.type === 'SPLINE');
  assert.equal(s.knots.length, s.controlPoints.length + 4);
  assert.ok(x.some((e) => e.type === 'LWPOLYLINE' && e.flag === 1 && e.vertices.length === 4));
});

test('DXF yerel gidiş-dönüş: bütün görünüm alanları, yazı stili, ok bloğu ve MLEADERSTYLE', async () => {
  const doc = new CadDocument();
  doc.textStyles.set('NOTLAR', { name: 'Notlar', font: 'romans.shx', widthFactor: 0.8 });
  const st = normalizeStyle({ h: 10, ltype: 2, arrow: '_DOT', lcol: 1, tcol: 256, tstyle: 'Notlar', la: 5, ra: 3, frame: true, maxPts: 0, mask: true, lw: 50 }, 'ÖZEL');
  styleTable(doc)['ÖZEL'] = st;
  doc.addEntities('m', [make(st, { style: st, styleName: 'ÖZEL' })]);
  const d2 = await reopen(doc), e = mls(d2)[0];
  assert.ok(isNativeML(e));
  assert.equal(e.textContent, 'BİR\\PİKİ');
  assert.deepEqual([e.leaderLineType, rawToVal(e.leaderLineColor), rawToVal(e.textColor), e.textLeftAttachmentType, e.textRightAttachmentType, e.textFrameEnabled, e.leaderLineWeight], [2, 1, 256, 5, 3, true, 50]);
  assert.equal(e._mlr.tstyle, 'Notlar'); assert.match(e._mlr.arrow, /^_dot$/i);
  assert.equal(e._ml.style, 'ÖZEL');
});

test('yabancı MLEADER: DWG yazısı doğru okunur, taşınır, tutamaçla düzenlenir ve yerel MULTILEADER olarak yazılır', async () => {
  const { LibreDwg, Dwg_File_Type, Dwg_Object_Type } = await import('@mlightcad/libredwg-web');
  const { parseDrawing } = await import('../src/parsecore.js');
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  for (const f of ['example_2000.dwg', 'example_2000.dxf', 'example_2018.dwg']) {
    const b = readFileSync(new URL('../samples/' + f, import.meta.url)), db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, f, b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    const doc = loaded(db), e = mls(doc)[0], id = [...doc.items].find(([, i]) => i.e === e)[0];
    assert.equal(e.textContent, 'xx\\P\\pxt1;xx', f);
    assert.equal(e._mlr.style, 'Standard');
    assert.equal(styleTable(doc).Standard.h, 4, 'MLEADERSTYLE okundu');
    assert.ok(!isNativeML(e) && canNativize(e));
    const a0 = { ...e.textAnchor }, n0 = doc.items.get(id).prims.length;
    const y = structuredClone(e); nativizeMLeader(y); layoutMLeader(y, doc.blocks);
    near(y.textAnchor.x, a0.x, 1e-3); near(y.textAnchor.y, a0.y, 1e-3); // yerleşim AutoCAD'inkiyle aynı
    doc.transformIds('taşı', [id], translate(10, 5));
    const m = doc.items.get(id).e;
    assert.ok(isNativeML(m) && !m._xf);
    near(m.textAnchor.x, a0.x + 10, 1e-3);
    assert.equal(doc.items.get(id).prims.length, n0);
    assert.ok(mleaderGrips(1, m).length >= 3);
    doc.undo();
    const g = structuredClone(doc.items.get(id).e);
    assert.ok(stretchGripEntity(g, 'mlv:0:0:0', [0, 0]));
    if (f === 'example_2018.dwg') { // kaynak yaması yok: yazıcı MULTILEADER üretir
      const d3 = new CadDocument(); d3.addEntities('x', [structuredClone(doc.items.get(id).e)]);
      const t3 = writeDxf2004(d3);
      assert.match(t3, /\n\s*0\r?\nMULTILEADER\r?\n/);
      assert.equal(mls(await openDxf(t3))[0].textContent, 'xx\\P\\pxt1;xx');
    }
  }
});

test('MLEADERSTYLE dosyaya yazılır ve XDATA olmadan geri okunur (renk, ok, yazı stili, bağlantı)', async () => {
  const { LibreDwg, Dwg_File_Type, Dwg_Object_Type } = await import('@mlightcad/libredwg-web');
  const { parseDrawing } = await import('../src/parsecore.js');
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const doc = new CadDocument(), st = normalizeStyle({ h: 7, ltype: 2, lcol: 0x1336699, tcol: 3, arrow: '_OPEN30', la: 2, ra: 5, frame: true, maxPts: 4 }, 'S1');
  styleTable(doc).S1 = st;
  doc.addEntities('m', [make(st, { style: st, styleName: 'S1' })]);
  const b = Buffer.from(writeDxf2004(doc)), db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'x.dxf', b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const d2 = new CadDocument(); assert.ok(importStyles(d2, db.mlstyles) >= 1);
  const s = styleTable(d2).S1;
  assert.deepEqual([s.h, s.ltype, s.lcol, s.tcol, s.la, s.ra, s.frame, s.maxPts], [7, 2, 0x1336699, 3, 2, 5, true, 4]);
  assert.match(s.arrow, /open30/i);
});

test('blok içerikli yabancı MLEADER: öznitelikli çizilir, dönüşünce blok ucuna göre yerinde kalır', () => {
  const doc = new CadDocument();
  doc.blocks.set('ETIKET', { name: 'ETIKET', basePoint: { x: 0, y: 0, z: 0 }, entities: [
    { type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 3 },
    { type: 'ATTDEF', layer: '0', tag: 'NO', text: '?', startPoint: { x: -1, y: -1 }, endPoint: { x: 0, y: 0 }, textHeight: 2, rotation: 0, halign: 0, valign: 0, flags: 0 }] });
  const e = { type: 'MULTILEADER', ...props, contentType: 1, hasBlock: true, textHeight: 4, arrowheadSize: 4, doglegEnabled: true, doglegLength: 8, landingGap: 2,
    leaderSections: [{ leaderLines: [{ vertices: [{ x: 0, y: 0, z: 0 }] }], lastLeaderLinePoint: { x: 50, y: 20, z: 0 }, doglegVector: { x: 1, y: 0, z: 0 }, doglegLength: 8 }],
    blockContent: { position: { x: 64, y: 20, z: 0 }, scale: { x: 2, y: 2, z: 2 }, rotation: 0 },
    _mlr: { block: 'ETIKET', attrs: { NO: '12' }, ins: { name: 'ETIKET', insertionPoint: { x: 64, y: 20, z: 0 }, xScale: 2, yScale: 2, zScale: 2, rotation: 0, attribs: [{ type: 'ATTRIB', tag: 'NO', text: '12', startPoint: { x: 62, y: 18, z: 0 }, endPoint: { x: 0, y: 0, z: 0 }, textHeight: 4, rotation: 0, halign: 0, valign: 0 }] } } };
  const [id] = doc.addEntities('m', [e]);
  assert.ok(doc.items.get(id).prims.some((p) => p.t === 'text' && p.str === '12'));
  doc.modifyIds('x', [id], (x) => { nativizeMLeader(x); layoutMLeader(x, doc.blocks); });
  const m = doc.items.get(id).e;
  assert.deepEqual([m._ml.ins.insertionPoint.x, m._ml.ins.insertionPoint.y, m._ml.ins.xScale], [64, 20, 2]);
  assert.equal(m._ml.attrs.NO, '12');
});

test('stil değişince nesneler uyar, nesnede ezilen özellik korunur; tek geri alma', () => {
  const doc = new CadDocument(), T = styleTable(doc);
  T.A = normalizeStyle({ h: 5, arrow: '_DOT' }, 'A');
  const [i, j] = doc.addEntities('m', [make(T.A, { style: T.A, styleName: 'A' }), make(T.A, { style: { ...T.A, h: 9 }, styleName: 'A' })]);
  const work = structuredClone(T); work.A = normalizeStyle({ h: 7, arrow: '_OPEN', frame: true }, 'A');
  assert.equal(commitStyles({ doc }, work), 2);
  assert.equal(doc.items.get(i).e.textHeight, 7); assert.equal(doc.items.get(j).e.textHeight, 9);
  assert.equal(doc.items.get(i).e._mlr.arrow, '_OPEN'); assert.ok(doc.items.get(i).e.textFrameEnabled);
  doc.undo();
  assert.equal(doc.items.get(i).e.textHeight, 5); assert.equal(doc._mlStyles.A.h, 5);
  assert.equal(restyleMLeader(structuredClone(doc.items.get(i).e), T.A, T.A), false);
});

test('kod sayfalı yazı çözümü (R2004 ve öncesi); yeni sürümde dokunulmaz', () => {
  assert.equal(decodeCp(Uint8Array.from([0xde, 0x41, 0x4c, 0x54]), 'windows-1254'), 'ŞALT');
  assert.equal(decodeCp(Uint8Array.from([...'\\U+015EALT'].map((c) => c.charCodeAt(0)))), 'ŞALT');
  assert.equal(fixMLeaderTexts({ entities: [{ type: 'MULTILEADER' }] }, null, 0, {}, { version: 'AC1032' }), 0);
});

test('eski LEADER: ok boyu ölçü stilinden, eğri yol', () => {
  const doc = new CadDocument(), v = [[0, 0], [20, 10], [40, 0]].map(([x, y]) => ({ x, y, z: 0 }));
  const [a, b] = doc.addEntities('l', [{ type: 'LEADER', ...props, vertices: v, isArrowheadEnabled: true, _lar: { s: 7 } }, { type: 'LEADER', ...props, vertices: v, isArrowheadEnabled: false, isSpline: true }]);
  const f = doc.items.get(a).prims.find((p) => p.t === 'fill');
  near(Math.max(...f.rings[0].filter((_, i) => i % 2 === 0).map((x, i) => Math.hypot(x, f.rings[0][i * 2 + 1]))), 7 * Math.hypot(1, 1 / 6), 1e-6);
  assert.ok(doc.items.get(b).prims[0].pts.length > 30);
});

test('özellik paleti alanları: düzenleme nesneyi yerel yapar ve yeniden yerleştirir', () => {
  const doc = new CadDocument(), c = ctxOf({ doc }), e = make(), F = Object.fromEntries(defsFor('MULTILEADER', e, c).map((f) => [f.key, f]));
  for (const k of ['mlstyle', 'mltype', 'mlarrow', 'mlasz', 'contents', 'tstyle', 'height', 'mlleft', 'mlframe', 'mlmask']) assert.ok(F[k], k);
  F.height.set(e, 20, c); assert.equal(e.textHeight, 20); near(e.textAnchor.y, 90);
  F.contents.set(e, 'A\nB', c); assert.equal(e.textContent, 'A\\PB');
  F.mlarrow.set(e, '_DOT', c); assert.equal(e._mlr.arrow, '_DOT');
});

test('özellik eşleme: görünüm taşınır, tekrarında değişiklik yok; ok ve içerik blokları temizlemede korunur', async () => {
  const { matchProps } = await import('../src/matchprop.js');
  const { purgeInfo } = await import('../src/modify.js');
  const { mlBlockRefs } = await import('../src/mleaderrefs.js');
  const a = make({ arrow: 'OKUM', frame: true, lcol: 1, ltype: 2 }, { styleName: 'A' }), b = make();
  const r = matchProps(a, b);
  assert.ok(r.changed.includes('mleader'));
  assert.deepEqual([r.e._mlr.arrow, r.e.textFrameEnabled, r.e.leaderLineType, r.e._ml.style], ['OKUM', true, 2, 'A']);
  assert.deepEqual(matchProps(a, r.e).e, r.e);
  const doc = new CadDocument();
  doc.blocks.set('OKUM', { name: 'OKUM', basePoint: { x: 0, y: 0, z: 0 }, entities: [] });
  assert.deepEqual(purgeInfo(doc).blocks, ['OKUM']);
  doc.addEntities('m', [a]);
  assert.deepEqual(mlBlockRefs(a), ['OKUM']);
  assert.deepEqual(purgeInfo(doc).blocks, []);
});

test('MLEADER komutu: çok noktalı kılavuz, iniş önce, içerik önce, seçenekler', async () => {
  const { registry, setSysvar } = await import('../src/ext-api.js');
  const doc = new CadDocument(), T = styleTable(doc);
  T.COK = normalizeStyle({ h: 5, maxPts: 0, frame: true }, 'COK');
  const app = { textHeight: 5, askText: async () => ({ text: 'NOT', height: 5 }), message() {} };
  const ed = { doc, app, sel: new Set(), setPrompt() {}, finishTool() { ed.done = true; }, newEntityProps: () => ({ ...props }), tol: () => 1, hitTest: () => null, defaultTextHeight: () => 5 };
  const run = async (steps) => {
    ed.done = false;
    const tv = registry.tools.mleader(ed);
    for (const s of steps) { if (Array.isArray(s)) tv.onPoint(s); else if (s === '') await tv.finish(); else assert.ok(tv.onValue(s), s); await new Promise((r) => setTimeout(r, 0)); }
    assert.ok(ed.done);
    return mls(doc).at(-1);
  };
  setSysvar('CMLEADERSTYLE', 'COK');
  try {
    const V = (e) => [e.leaderSections[0].leaderLines.map((l) => l.vertices.map((v) => [v.x, v.y])), e.leaderSections[0].lastLeaderLinePoint.x];
    let e = await run([[0, 0], [10, 10], [20, 0], [30, 30], '', '']);
    assert.deepEqual(V(e), [[[[0, 0], [10, 10], [20, 0]]], 30]);
    assert.ok(e.textFrameEnabled && e.textContent === 'NOT');
    e = await run(['N', '2', 'T', 'E', [0, 0], [50, 50], [5, 0], '']);
    assert.deepEqual(V(e), [[[[0, 0]], [[5, 0]]], 50]); assert.equal(e.leaderLineType, 2);
    e = await run(['İ', [100, 50], [0, 0], '']);
    assert.deepEqual(V(e), [[[[0, 0]]], 100]);
    e = await run(['Y', [100, 50], [0, 0], '']);
    assert.equal(e.textContent, 'NOT'); assert.deepEqual(V(e), [[[[0, 0]]], 100]);
  } finally { setSysvar('CMLEADERSTYLE', 'Standard'); }
});
