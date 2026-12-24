// Dosya uyumu: dosyadan okunan MULTILEADER / TOLERANCE / ağ / ışık kendi türüyle taşınır; stil sözlükleri, adlı görünüm ve UCS tam yazımda
// korunur; taşınamayan OBJECTS kayıtları raporda (src/dxf/rawmove.js, src/dxf/styledicts.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { transformEntity } from '../src/document.js';
import { saveReport, saveHasIssues, loudObjs } from '../src/lossreport.js';
import { mleaderBody, mleaderText, moveRaw } from '../src/dxf/rawmove.js';
import { scanStyleDicts } from '../src/dxf/styledicts.js';
import { objectSubtree } from '../src/dxfpass.js';
import { audit } from './fixtures/uyum3.mjs';

const env = await createEnv();
const open = (t) => openDocument(env, 'k.dxf', new TextEncoder().encode(t)).doc;
const SRC = fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url), 'utf8').replace(/\uFFFD/g, 'x');
const of = (d, h) => [...d.items.values()].map((i) => i.e).find((e) => String(e.handle).toUpperCase() === h);
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(a)), `${m}: ${a} ≠ ${b}`);
const move = (d, hs, m) => { const ch = []; for (const [id, it] of d.items) if (hs.includes(String(it.e.handle).toUpperCase())) { const x = structuredClone(it.e); transformEntity(x, m); ch.push({ id, before: it.e, after: x }); } d.commit('taşı', ch); };
const cnt = (t, re) => (t.match(re) || []).length;
const base = audit(SRC);

for (const [ad, opts] of [['yama', {}], ['tam yazım', { patch: false }]]) {
  test(`AutoCAD çoklu kılavuzu, tolerans, ağ ve ışık taşınınca türünü korur (${ad})`, () => {
    const d = open(SRC), a = of(d, '640');
    assert.equal(a.textContent, 'xx\\P\\pxt1;xx', 'yazı bozulmadan okunur');
    const c = Math.cos(0.5), s = Math.sin(0.5), m = [c, s, -s, c, 7, 11];
    move(d, ['640', '4F1', '4E4', '75E'], m);
    const o = writeDxf2004(d, opts), n = open(o);
    assert.deepEqual(audit(o, base), audit(SRC, base));
    const ml = of(n, '640'), v0 = a.leaderSections[0].leaderLines[0].vertices[0], v1 = ml.leaderSections[0].leaderLines[0].vertices[0];
    assert.equal(ml.type, 'MULTILEADER');
    assert.equal(ml.textContent, a.textContent);
    near(v1.x, m[0] * v0.x + m[2] * v0.y + 7, 'ok ucu x'); near(v1.y, m[1] * v0.x + m[3] * v0.y + 11, 'ok ucu y');
    near(Math.atan2(ml.textDirection.y, ml.textDirection.x), 0.5, 'yazı yönü');
    assert.ok(ml.leaderStyleId, 'stil bağlantısı');
    const t = of(n, '4F1');
    assert.equal(t.type, 'TOLERANCE');
    near(t.xAxisDirection.x, c, 'tolerans yönü');
    assert.equal(of(n, '4E4').type, 'POLYLINE');
    assert.equal(of(n, '75E').type, 'LIGHT');
    assert.equal(cnt(o, /\r\n\*U1\d{5}\r\n/g), 0, 'anonim blok kurulmaz');
  });
}

test('tam yazım: stil sözlükleri, adlı görünüm ve sahip oldukları nesneler korunur; kalan kayıp raporda', () => {
  const d = open(SRC), o = writeDxf2004(d, { patch: false });
  for (const [t, n] of [['VISUALSTYLE', 24], ['CELLSTYLEMAP', 1], ['TABLESTYLE', 1], ['MATERIAL', 4], ['MLEADERSTYLE', 1]])
    assert.equal(cnt(o.slice(o.indexOf('\r\nOBJECTS\r\n')), new RegExp(`  0\\r\\n${t}\\r\\n`, 'g')), n, t);
  assert.match(o, /AcDbViewTableRecord\r\n  2\r\nTEST\r\n/);
  assert.match(o, /ADSK_XREC_VTR_ANNOSCALE_DATA/);
  const R = saveReport(d, { patch: false });
  assert.equal(R.kept.MULTILEADER, 1);
  assert.deepEqual(R.objs, { TABLEGEOMETRY: 1, ...(R.objs.LAYOUT ? { LAYOUT: R.objs.LAYOUT } : {}) });
  const o2 = writeDxf2004(open(o), { patch: false });
  assert.equal(cnt(o2, /  0\r\nVISUALSTYLE\r\n/g), cnt(o, /  0\r\nVISUALSTYLE\r\n/g), 'ikinci yazım çoğaltmaz');
  assert.equal(cnt(o2, /AcDbViewTableRecord/g), 1);
  assert.deepEqual(audit(o, base), audit(SRC, base));
});

test('taşınamayan OBJECTS türleri adlarıyla sayılır; yeni sürüm gövdesi eski sürüme taşınmaz', () => {
  const O = new Map([
    ['A', [[0, 'DICTIONARY'], [5, 'A'], [3, 'ACAD_VISUALSTYLE'], [350, 'B'], [3, 'ACAD_MLEADERSTYLE'], [350, 'D']]],
    ['B', [[0, 'DICTIONARY'], [5, 'B'], [330, 'A'], [3, '2dWireframe'], [350, 'C']]],
    ['C', [[0, 'VISUALSTYLE'], [5, 'C'], [330, 'B'], [100, 'AcDbVisualStyle']]],
    ['D', [[0, 'DICTIONARY'], [5, 'D'], [330, 'A'], [3, 'Büyük'], [350, 'E']]],
    ['E', [[0, 'MLEADERSTYLE'], [5, 'E'], [330, 'D'], [100, 'AcDbMLeaderStyle']]],
    ['F', [[0, 'SUN'], [5, 'F'], [330, '99']]],
  ]);
  const z = scanStyleDicts(O, { nodH: 'A', ver: 'AC1032', subtree: objectSubtree });
  assert.deepEqual(z.lost, { VISUALSTYLE: 1, SUN: 1 });
  assert.deepEqual(z.sty.d, { ACAD_MLEADERSTYLE: { 'Büyük': 'E' } });
  assert.deepEqual(scanStyleDicts(O, { nodH: 'A', ver: 'AC1015', subtree: objectSubtree }).lost, { SUN: 1 });
});

test('mleaderBody: blok içerik matrisi, ölçek, R2010+ alanları; ayna ve mutlak yazı yüksekliği güvenli yola döner', () => {
  const I4 = [1, 0, 0, 3, 0, 1, 0, 4, 0, 0, 1, 0, 0, 0, 0, 1];
  const raw = [[0, 'MULTILEADER'], [100, 'AcDbEntity'], [100, 'AcDbMLeader'], [270, '2'], [300, 'CONTEXT_DATA{'], [40, '1.0'], [10, '1.0'], [20, '2.0'], [30, '0.0'], [41, '4.0'], [290, '0'],
    [296, '1'], [341, 'AB'], [14, '0.0'], [24, '0.0'], [34, '1.0'], [15, '3.0'], [25, '4.0'], [35, '0.0'], [16, '1.0'], [26, '1.0'], [36, '1.0'], [46, '0.0'], [93, '0'], ...I4.map((v) => [47, String(v)]),
    [110, '0.0'], [120, '0.0'], [130, '0.0'], [297, '0'], [302, 'LEADER{'], [10, '1.0'], [20, '2.0'], [30, '0.0'], [40, '5.0'], [304, 'LEADER_LINE{'], [10, '0.0'], [20, '0.0'], [30, '0.0'], [305, '}'], [271, '0'], [303, '}'],
    [272, '9'], [273, '9'], [301, '}'], [45, '1.0'], [10, '1.0'], [20, '1.0'], [30, '1.0'], [271, '0'], [295, '0']];
  const out = mleaderBody(raw, [0, 2, -2, 0, 10, 0], { ver2004: true }), val = (c) => out.filter((t) => t[0] === c).map((t) => +t[1]);
  assert.deepEqual(val(47), [0, -2, 0, 2, 2, 0, 0, 6, 0, 0, 2, 0, 0, 0, 0, 1]);
  assert.deepEqual([val(15)[0], val(25)[0]], [2, 6]);
  assert.deepEqual(val(16), [2]); near(val(46)[0], Math.PI / 2, 'blok açısı');
  assert.deepEqual(val(40), [2, 10]); assert.deepEqual(val(45), [2]);
  assert.deepEqual(val(10), [6, 6, 10, 1], 'nesne düzeyindeki blok ölçeği noktaymış gibi taşınmaz');
  for (const c of [270, 271, 272, 273, 295]) assert.equal(val(c).length, 0, String(c));
  assert.equal(mleaderBody(raw, null).length, raw.length);
  assert.equal(mleaderBody(raw, [-1, 0, 0, 1, 0, 0]), null);
  const txt = [[0, 'MULTILEADER'], [100, 'AcDbMLeader'], [300, 'CONTEXT_DATA{'], [290, '1'], [304, '{\\H2.5;A}'], [12, '0'], [22, '0'], [32, '0'], [296, '0'], [301, '}']];
  assert.equal(mleaderText(txt), '{\\H2.5;A}');
  assert.equal(mleaderBody(txt, [2, 0, 0, 2, 0, 0]), null);
  assert.equal(mleaderBody(txt, null, { text: 'yeni' })[4][1], 'yeni');
});

test('moveRaw: kayan / ölçekli tolerans güvenli yola döner, çokyüzlü yüz kaydı taşınmaz', () => {
  const tol = [[0, 'TOLERANCE'], [100, 'AcDbEntity'], [100, 'AcDbFcf'], [3, 'S'], [10, '1.0'], [20, '2.0'], [30, '0.0'], [1, 'x']];
  assert.equal(moveRaw('TOLERANCE', tol, null, [2, 0, 0, 2, 0, 0]), null);
  assert.equal(moveRaw('TOLERANCE', tol, null, [1, 0, 0.5, 1, 0, 0]), null);
  assert.deepEqual(moveRaw('TOLERANCE', tol, null, [1, 0, 0, 1, 5, 5]).raw.slice(4, 7), [[10, '6.0'], [20, '7.0'], [30, '0.0']]);
  const vx = (f, x) => [[0, 'VERTEX'], [5, 'A'], [10, String(x)], [20, '0.0'], [30, '1.0'], [70, String(f)]];
  const r = moveRaw('POLYLINE', [[0, 'POLYLINE'], [100, 'AcDbEntity'], [70, '64']], [vx(192, 1), vx(128, 0), [[0, 'SEQEND']]], [2, 0, 0, 2, 1, 0]);
  assert.deepEqual(r.sub.map((q) => q.find((t) => t[0] === 10)?.[1]), ['3.0', '0', undefined]);
  assert.equal(r.sub[0].find((t) => t[0] === 30)[1], '2.0');
});

test('DWG → DXF: geçmeyen OBJECTS kayıtları tür tür raporda; stil kayıtları kayıt iletisini açmaz', () => {
  const b = new Uint8Array(fs.readFileSync(new URL('../samples/example_2018.dwg', import.meta.url))), d = openDocument(env, 'k.dwg', b).doc, r = saveReport(d);
  assert.equal(r.objs.VISUALSTYLE, 24); assert.equal(r.objs.DIMASSOC, 8); assert.ok(r.objs.XRECORD > 0);
  for (const t of ['DICTIONARY', 'LAYER', 'BLOCK_HEADER', 'LAYER_CONTROL', 'SCALE', 'GROUP']) assert.equal(r.objs[t], undefined, t);
  assert.ok(!loudObjs(r.objs).VISUALSTYLE); assert.equal(loudObjs(r.objs).DIMASSOC, 8);
  assert.ok(!saveHasIssues({ lost: {}, converted: {}, xdict: 0, xdata: 0, objs: { VISUALSTYLE: 3, LAYOUT: 1 } }));
});
