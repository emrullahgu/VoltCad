// Ölçü / yazı işinin ikinci bağımsız incelemesinde bulunan kusurların gerileme testleri
import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dimstyle.js';
import '../src/ext/annot.js';
import '../src/ext/dimtools.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { tess, I } from '../src/geometry.js';
import { propsFromStyle, normalizeStyle } from '../src/dimstyle.js';
import { fmtLength, fmtAngle } from '../src/dim/format.js';
import { nativizeDim } from '../src/dim/nativize.js';
import { moveDimText } from '../src/dim/edit.js';
import { dimGrips, dimGripStretch } from '../src/dim/grips.js';
import { ordinateDim, ordinateAxis, dimValue, startChain, chainNext, qdimBuild } from '../src/smartdim.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { dimMeasure } from '../src/lispdim.js';
import { reopen, dims } from './_dimrt.mjs';

const P = (x, y) => ({ x, y, z: 0 });
const dim = (v, o) => ({ type: 'DIMENSION', _native: true, layer: '0', colorIndex: 256, text: '', ...propsFromStyle(normalizeStyle({ DIMTXT: 2.5, DIMASZ: 2.5, DIMDEC: 2, ...v }, 'S'), {}), ...o });
const prims = (e, doc) => { const out = []; tess(e, { m: I, layer: null, color: null, blocks: doc?.blocks || new Map(), styles: doc?.textStyles, depth: 0 }, out); return out; };
const texts = (e, doc) => prims(e, doc).filter((p) => p.t === 'text').map((p) => p.str);
const docOf = (...ents) => { const d = new CadDocument(); d.addEntities('t', ents); return d; };
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const rot = (a) => [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];

test('kayan nokta artığı yarım değeri aşağı yuvarlatmaz', () => {
  assert.equal(fmtLength(112.6 - 100.1, { dec: 0 }), '13');
  assert.equal(fmtLength(2.4999999999999996, { dec: 0 }), '3');
  assert.equal(fmtLength(12.4999, { dec: 0 }), '12');
  assert.equal(fmtLength(100000000.4999, { dec: 0 }), '100000000', 'büyük değerde yarımın altı yukarı yuvarlanmaz');
  assert.equal(fmtLength(4456789.6 - 4456777.1, { dec: 0 }), '13');
  assert.equal(fmtLength(0, { dec: 2, unit: 1, zin: 0 }), '0,00E+00');
  assert.equal(fmtLength(1e-9, { dec: 1, unit: 1, zin: 0 }), '1,0E-09');
  assert.equal(fmtLength(0.12345678, { dec: 8 }), '0,12345678');
  assert.equal(fmtAngle(((22.5 - 1e-13) * Math.PI) / 180, { dec: 0 }), '23°');
});

test('saat yönünde tanımlı açı ölçüsü (aynalanmış ya da dış dosya) çevrilince DIMSE1 / DIMSD1 aynı uçta kalır', async () => {
  const e = dim({ DIMSE1: 1, DIMSD1: 1 }, { _kind: 'ang', text: ' ', centerPoint: P(0, 0), firstPoint: P(0, 20), arcPoint: P(20, 0), textPoint: P(25, 25) });
  const d = await reopen(docOf(e)), [x] = dims(d), n = nativizeDim(d, x);
  near(n.firstPoint.x, 0); near(n.arcPoint.y, 0);
  const ends = (l) => l.flatMap((p) => p.pts || p.rings.flat()).reduce((m, v) => Math.max(m, v), 0);
  const ext = (q) => prims(q).filter((p) => p.t === 'pl').map((p) => p.pts.map((v) => +v.toFixed(4)).join());
  assert.deepEqual(ext(n).sort(), ext(e).sort()); assert.ok(ends(prims(n)) > 30);
});

test('yazısı kılavuzdan ayrılmış yarıçap ölçüsünün ucu yeniden açılışta içeride kalır', async () => {
  const e = dim({ DIMTMOVE: 2 }, { _kind: 'rad', centerPoint: P(0, 0), radius: 20, arcPoint: P(12, 0) });
  moveDimText(e, P(30, 22));
  const d = await reopen(docOf(e)), n = nativizeDim(d, dims(d)[0]);
  near(n.arcPoint.x, 12); near(n._txtPt.x, 30);
});

test('koordinat ölçüsü döndürülünce / aynalanınca değeri değişmez; DXF 51 ile gidip gelir', async () => {
  for (const ax of ['X', 'Y']) for (const m of [rot(Math.PI / 2), rot(0.4), [-1, 0, 0, 1, 9, 0], [1, 0, 0, -1, 0, 7]]) {
    const e = dim({}, { _kind: 'ord', _axis: ax, basePoint: P(2, 1), firstPoint: P(32, 6), textPoint: ax === 'X' ? P(32, 40) : P(60, 6) }), want = ax === 'X' ? '30' : '5';
    assert.deepEqual(texts(e), [want]);
    transformEntity(e, m);
    assert.deepEqual(texts(e), [want]); near(dimValue(e), +want);
    const d = await reopen(docOf(e)), n = nativizeDim(d, dims(d)[0]);
    assert.deepEqual(texts(n), [want]);
    const a = prims(e).find((p) => p.t === 'text'), b = prims(n).find((p) => p.t === 'text'); near(a.x, b.x); near(a.y, b.y); near(Math.cos(a.rot - b.rot), 1);
    assert.ok(Math.cos(a.rot) > -1e-9, 'yazı baş aşağı değil');
  }
  const doc = docOf(dim({}, { _kind: 'ord', _axis: 'X', basePoint: P(0, 0), firstPoint: P(30, 5), textPoint: P(30, 40), _ordA: Math.PI / 6 }));
  const L = writeDxf2004(doc).split(/\r?\n/), i = L.findIndex((x, k) => x === 'AcDbDimension' && L[k - 1] === '100');
  const k = L.findIndex((x, j) => j > i && x === ' 51' && (j - i) % 2 === 1);
  assert.ok(k > 0 && k < L.indexOf('AcDbOrdinateDimension'), 'AcDbDimension bölümünde'); near(+L[k + 1], -30, 1e-9);
  const x = dim({ DIMPOST: '<>\\Xmm' }, { _kind: 'ord', _axis: 'X', basePoint: P(0, 0), firstPoint: P(30, 5), textPoint: P(30, 40) });
  assert.deepEqual(texts(x), ['30 mm']);
});

test('döndürülmüş KKS: DIMORDINATE, taban / sürekli ve QDIM koordinat ölçüsü KKS eksenlerinde ölçer', () => {
  const a = Math.PI / 6, W = (x, y) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  assert.equal(ordinateAxis(W(30, 5), W(31, 40), a), 'X');
  const e = ordinateDim(W(30, 5), W(30, 40), [0, 0], 'X', { ang: a });
  near(dimValue(e), 30);
  const n = chainNext(startChain(e, 'continue', null, {}), W(55, 8)).ent;
  near(dimValue(n), 55); near(n.textPoint.x, W(55, 40)[0]); near(n.textPoint.y, W(55, 40)[1]);
  const q = qdimBuild({ points: [W(10, 0), W(20, 3)] }, W(15, 30), { mode: 'ordinate', ua: a });
  assert.deepEqual(q.map((x) => Math.round(dimValue(x) * 1e6) / 1e6).sort(), [10, 20]);
});

test('elle açı verilmiş ölçü yazısı aynalanınca baş aşağı kalmaz', () => {
  const e = dim({}, { dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(50, 0), definitionPoint: P(0, 10), _txtRot: Math.PI / 6 });
  transformEntity(e, [-1, 0, 0, 1, 0, 0]);
  near(Math.cos(e._txtRot + Math.PI / 6), 1);
});

test('dosyadan açılıp taşınan / döndürülen ölçünün tutamaçları kaybolmaz', async () => {
  const d = await reopen(docOf(dim({}, { dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(50, 0), definitionPoint: P(0, 10) }))), id = [...d.items.keys()][0];
  d.transformIds('m', [id], [0, 1, -1, 0, 100, 0], false);
  const e = d.items.get(id).e, g = dimGrips(e, { doc: d });
  assert.ok(!e._native); assert.deepEqual(g.map((x) => x.k), ['p1', 'p2', 'q1', 'q2', 'text']); near(g[1].x, 100); near(g[1].y, 50);
  const c = structuredClone(e);
  assert.equal(dimGripStretch(c, [g[1]], 0, 10), true); assert.deepEqual(texts(c), ['60']);
});

test('MTEXT içindeki ham satır sonu DXF yazımında boşluğa dönüşmez', async () => {
  const d = await reopen(docOf({ type: 'MTEXT', layer: '0', colorIndex: 256, insertionPoint: P(0, 0), textHeight: 2.5, rectWidth: 0, attachmentPoint: 1, text: 'BİR\nİKİ\r\nÜÇ', styleName: 'Standard', lineSpacing: 1 }));
  assert.deepEqual(texts([...d.items.values()][0].e, d), ['BİR', 'İKİ', 'ÜÇ']);
});

test('döndürülmüş KKS koordinat ölçüsü yeniden açılınca zincir, LISP ölçümü ve düzenleme aynı eksende ölçer', async () => {
  const a = Math.PI / 6, W = (x, y) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  const e = dim({}, ordinateDim(W(30, 5), W(30, 40), [0, 0], 'X', { ang: a })); near(dimMeasure(e), 30);
  const d = await reopen(docOf(e)), [x] = dims(d);
  assert.ok(!x._kind, 'dosyadan gelen kayıt çevrilmemiştir'); near(dimValue(x), 30);
  near(dimValue(chainNext(startChain(x, 'continue', null, {}), W(55, 8)).ent), 55);
  d.transformIds('d', [[...d.items.keys()][0]], rot(0.4), false);
  const y = dims(d)[0]; near(dimValue(y), 30); near(dimMeasure(nativizeDim(d, y)), 30); assert.deepEqual(texts(nativizeDim(d, y)), ['30']);
});
