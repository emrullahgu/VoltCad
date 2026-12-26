// İlişkisel ölçü ve kısıt: kapalı polyline'ı kırpma / koparma, kendi üzerine düşen ayna ve dönme, PEDIT Birleştir, paftadaki ölçü; geri al / yinele.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { brokenCount } from '../src/dimassoc.js';

const olcu = (doc) => doc.order.map((id) => doc.items.get(id)).filter((i) => i.e.type === 'DIMENSION');
const yazi = (doc) => olcu(doc).map((i) => i.prims.filter((p) => p.t === 'text').map((p) => p.str).join('|'));
const kopuk = (doc) => olcu(doc).map((i) => brokenCount(i.e._dassoc));
const r = (n) => Math.round(n * 1e6) / 1e6 + 0;
const uc = (i) => ['subDefinitionPoint1', 'subDefinitionPoint2'].map((k) => [r(i.e[k].x), r(i.e[k].y)]);
const cizgi = (c) => c.all('LINE').map((e) => [e.startPoint, e.endPoint].map((p) => [r(p.x), r(p.y)]));
function kur() { const c = cizim(); c.doc.units = 4; Object.assign(c.ed.r.view, { s: 3, cx: 60, cy: 40 }); return c; }
const PLAKA = ['PL', '0,0', '100,0', '100,40', '0,40', 'C'];

test('kapalı plakanın yarısı kırpılır ya da koparılır (köşe sayısı aynı kalır): sol kenarın ölçüsü yerinde, silinen köşeninki kopuk', () => {
  for (const kes of [['L', '50,-10', '50,50', '', 'TR', [90, 0], ''], ['BR', [50, 0], 'F', '50,0', '50,40']]) {
    const c = kur(), { doc } = c;
    c.go(...PLAKA, 'DLI', '0,0', '0,40', '-20,20', 'DLI', '100,0', '100,40', '120,20', ...kes);
    const pl = c.last('LWPOLYLINE'); assert.deepEqual([pl.flag & 1, pl.vertices.length], [0, 4]);
    const bak = () => { assert.deepEqual(uc(olcu(doc)[0]), [[0, 0], [0, 40]], kes[0]); assert.deepEqual(uc(olcu(doc)[1]), [[100, 0], [100, 40]], kes[0]); assert.deepEqual(kopuk(doc), [0, 2]); };
    bak(); c.go('U'); assert.deepEqual(kopuk(doc), [0, 0]); c.go('REDO'); bak();
    c.go('STRETCH', 'C', '-10,30', '10,50', '', '0,0', '0,10'); assert.deepEqual(yazi(doc), ['50', '40'], kes[0]); // bağ doğru köşede
  }
});

test('kapalı plakanın BAŞLANGIÇ tarafı kırpılır (kalan köşelerin sırası kaymaz): silinen köşenin ölçüsü yeni uca kendiliğinden atlamaz; modelde ve paftada', () => {
  const c = kur(), { doc } = c;
  c.go(...PLAKA, 'DLI', '0,0', '100,0', '50,-20', 'DLI', '0,0', '0,40', '-20,20', 'DLI', '100,0', '100,40', '120,20');
  const id = doc.order[0]; doc.addConstraint({ type: 'FIX', a: { id, k: 'v0' }, x: 0, y: 0 });
  c.go('L', '50,-10', '50,50', '', 'TR', [20, 40], '');
  const pl = c.last('LWPOLYLINE'); assert.deepEqual([pl.flag & 1, pl.vertices.map((v) => [r(v.x), r(v.y)])], [0, [[50, 0], [100, 0], [100, 40], [50, 40]]]);
  const bak = () => { assert.deepEqual(yazi(doc), ['100', '40', '40']); assert.deepEqual(kopuk(doc), [1, 2, 0]); assert.deepEqual(olcu(doc).map(uc)[1], [[0, 0], [0, 40]]); assert.equal(doc.constraints.length, 0); };
  bak(); c.go('U'); assert.deepEqual(kopuk(doc), [0, 0, 0]); assert.equal(doc.constraints.length, 1); c.go('REDO'); bak();
  const m = kur(); m.go(...PLAKA, '-LAYOUT', 'N', 'A3', 'LO', 'S', 'A3', 'MS', 'Z', '2XP', 'PS');
  const v = m.doc.layouts[0].viewports[0], k = (x, y) => [v.viewportCenter.x + (x - v.displayCenter.x) * 2, v.viewportCenter.y + (y - v.displayCenter.y) * 2].map((q) => q.toFixed(8)).join();
  m.go('DLI', k(0, 0), k(100, 0), k(50, -20)); const pd = m.ed.doc; m.go('MODEL'); assert.deepEqual([yazi(pd), kopuk(pd)], [['100'], [0]]);
  m.go('L', '50,-10', '50,50', '', 'TR', [20, 40], ''); assert.deepEqual([yazi(pd), kopuk(pd)], [['100'], [1]]);
  m.go('U'); assert.deepEqual([yazi(pd), kopuk(pd)], [['100'], [0]]); m.go('REDO'); assert.deepEqual([yazi(pd), kopuk(pd)], [['100'], [1]]);
});

test('görünüş bir çizgisinin ortasından aynalanır: ölçü ve kısıtlar öteki çizgilerle taşınır', () => {
  const c = kur(), { doc } = c;
  c.go('L', '0,0', '100,0', '', 'L', '100,0', '100,40', '', 'DAL', '100,0', '100,40', '120,20'); // ölçü seçime girmez
  const [a, b] = doc.order; doc.addConstraint({ type: 'COIN', a: { id: a, k: 'p1' }, b: { id: b, k: 'p0' } });
  c.go('MI', [50, 0], [100, 20], '', '50,0', '50,10', 'Y');
  const bak = () => { assert.deepEqual(cizgi(c), [[[100, 0], [0, 0]], [[0, 0], [0, 40]]]); assert.deepEqual(yazi(doc), ['40']); assert.deepEqual(kopuk(doc), [0]); };
  bak(); c.go('U'); assert.deepEqual(cizgi(c), [[[0, 0], [100, 0]], [[100, 0], [100, 40]]]); assert.deepEqual(yazi(doc), ['40']); c.go('REDO'); bak();
});

test('dikdörtgen, ucuna bağlı çizgiyle kendi merkezinde 180° döner: çizgi köşesinde kalır, şekil bozulmaz', () => {
  const c = kur(), { doc } = c;
  c.go(...PLAKA, 'L', '100,40', '150,40', '');
  const [a, b] = doc.order; doc.addConstraint({ type: 'COIN', a: { id: a, k: 'v2' }, b: { id: b, k: 'p0' } });
  c.go('RO', 'ALL', '', '50,20', '180'); assert.deepEqual(cizgi(c), [[[0, 0], [-50, 0]]]);
});

test('yay uçlu levha 180° döner (köşeleri aynı yerlere düşer): yarıçap ölçüsü kopmaz, yayı izler', () => {
  for (const sec of [['ALL'], [[50, 0]]]) {
    const c = kur(); c.go('PL', '0,0', '100,0', 'A', '@0,40', 'L', '0,40', 'C', 'DRA', [120, 20], '140,40', 'RO', ...sec, '', '50,20', '180');
    const e = olcu(c.doc)[0].e; assert.deepEqual([kopuk(c.doc), r(e.centerPoint.x), r(e.centerPoint.y), yazi(c.doc)], [[0], 0, 20, ['R20']]);
  }
});

test('PEDIT Birleştir: yutulan çizginin ölçüsü değişen polyline’a geçer', () => {
  const c = kur(), { doc } = c;
  c.go('PL', '0,0', '100,0', '', 'L', '100,0', '100,40', '', 'DLI', '100,0', '100,40', '120,20', 'PE', [50, 0], 'J', [100, 20], '', '');
  assert.equal(c.all('LINE').length, 0); assert.deepEqual(kopuk(doc), [0]);
  c.go('U'); assert.deepEqual(kopuk(doc), [0]); c.go('REDO'); assert.deepEqual(kopuk(doc), [0]);
  c.go('STRETCH', 'C', '90,30', '110,50', '', '0,0', '0,10'); assert.deepEqual(yazi(doc), ['50']);
});

test('paftadaki ölçü: modelde kapalı polyline kırpılır, parçalar birleştirilir; geri al ve yinele', () => {
  const pafta = (c, ...olculer) => {
    c.go('-LAYOUT', 'N', 'A3', 'LO', 'S', 'A3', 'MS', 'Z', '2XP', 'PS');
    const v = c.doc.layouts[0].viewports[0], k = (x, y) => [v.viewportCenter.x + (x - v.displayCenter.x) * 2, v.viewportCenter.y + (y - v.displayCenter.y) * 2];
    for (const o of olculer) c.go('DLI', ...o.map((p) => k(...p).map((q) => q.toFixed(8)).join()));
    const pd = c.ed.doc; c.go('MODEL'); return { pd, k };
  };
  let c = kur(); c.go(...PLAKA);
  let { pd, k } = pafta(c, [[0, 0], [0, 40], [-20, 20]], [[100, 0], [100, 40], [120, 20]]);
  assert.deepEqual(yazi(pd), ['40', '40']);
  const sol = [k(0, 0).map(r), k(0, 40).map(r)], yakin = (a, b) => a.flat().forEach((x, i) => assert.ok(Math.abs(x - b.flat()[i]) < 1e-5, `${a} ≠ ${b}`));
  c.go('L', '50,-10', '50,50', '', 'TR', [90, 0], '');
  yakin(uc(olcu(pd)[0]), sol); assert.deepEqual(kopuk(pd), [0, 2]);
  c.go('U'); assert.deepEqual(kopuk(pd), [0, 0]); yakin(uc(olcu(pd)[0]), sol); c.go('REDO'); yakin(uc(olcu(pd)[0]), sol); assert.deepEqual(kopuk(pd), [0, 2]);
  c = kur(); c.go('L', '0,0', '100,0', '', 'L', '100,0', '100,40', '');
  ({ pd } = pafta(c, [[100, 0], [100, 40], [120, 20]]));
  c.go('J', [50, 0], [100, 20], ''); assert.equal(c.all('LWPOLYLINE').length, 1); assert.deepEqual(kopuk(pd), [0]);
  c.go('STRETCH', 'C', '90,30', '110,50', '', '0,0', '0,10'); assert.deepEqual(yazi(pd), ['50']);
  c.go('U', 'U'); assert.deepEqual([yazi(pd), kopuk(pd)], [['40'], [0]]); c.go('REDO', 'REDO'); assert.deepEqual([yazi(pd), kopuk(pd)], [['50'], [0]]);
  // silinen nesnenin ölçüsü, SONRAKİ bir adımda oraya çizilen başka nesneye kendiliğinden bağlanmaz
  c = kur(); c.go('L', '100,0', '100,40', ''); ({ pd } = pafta(c, [[100, 0], [100, 40], [120, 20]]));
  c.go('E', [100, 20], ''); assert.deepEqual(kopuk(pd), [2]); c.go('L', '100,0', '100,40', ''); assert.deepEqual(kopuk(pd), [2]);
});
