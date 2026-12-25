// rc.5: bölge işlemleri harita koordinatlarında (≈ 500000, 4300000 m). Beklenen değerler elle hesaplıdır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combineLoops, unionAll, subtractAll, intersectAll, loopArea, makeRegion, regionLoops, OPS } from '../src/region.js';
import { unionCommand, subtractCommand, intersectCommand } from '../src/ext/region.js';
import { CadDocument } from '../src/document.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} ≠ ${b}`);

const alan = (L) => L.reduce((s, l) => s + loopArea(l), 0);
const kare = (o, derece, x0, y0, x1, y1, yuv = (v) => v) => {
  const a = (derece * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x: yuv(o[0] + x * c - y * s), y: yuv(o[1] + x * s + y * c), b: 0 }))];
};

test('Bölge işlemleri: değen küçük bölgeler harita koordinatında kaybolmaz', () => {
  // 0,1·0,1 = 0,01; köşedeki 0,05·0,05 = 0,0025; fark 0,0075; iki değen karenin birleşimi 0,02
  for (const o of [[0, 0], [500003.1, 4300019], [500011.8, 4300075.1]]) for (let d = 0; d < 90; d += 3) {
    const P = kare(o, d, 0, 0, 0.1, 0.1), C = kare(o, d, 0.05, 0.05, 0.1, 0.1), Q = kare(o, d, 0.1, 0.05, 0.2, 0.15), m = `${o[0]} ${d}°`;
    near(alan(subtractAll([P], [C])), 0.0075, 1e-8, `P − C ${m}`);
    near(alan(intersectAll([P, C])), 0.0025, 1e-8, `P ∩ C ${m}`);
    near(alan(unionAll([P, Q])), 0.02, 1e-8, `P ∪ Q ${m}`);
    assert.equal(combineLoops(P, P, OPS.SUBTRACT).length, 0, `P − P ${m}`);
  }
});

const belge = (...L) => { const doc = new CadDocument(); return [doc, doc.addEntities('t', L.map((l) => makeRegion({ layer: '0' }, l)))]; };

test('FARK / BİRLEŞİM / KESİŞİM komutları: harita koordinatında bölge silinmez', () => {
  const o = [500003.1, 4300019], P = kare(o, 78, 0, 0, 0.1, 0.1), C = kare(o, 78, 0.05, 0.05, 0.1, 0.1), Q = kare(o, 78, 0.1, 0.05, 0.2, 0.15);
  for (const [f, L, A] of [[(d, [a, b]) => subtractCommand(d, [a], [b]), [P, C], 0.0075], [intersectCommand, [P, C], 0.0025], [unionCommand, [P, Q], 0.02]]) {
    const [doc, ids] = belge(...L), r = f(doc, ids);
    assert.equal(r.ok, true, r.msg); near(alan(regionLoops(doc.items.get(r.id).e)), A, 1e-8);
  }
});

test('Alan denetimi: sonuç tutmuyorsa nesneler silinmez, gerçekten boş sonuçta silinir', () => {
  // 1e-9'a yuvarlanmış köşeler 0,1 birimlik bölgenin toleransını (1e-10) aşar: ortak kenarlar eşleşmez
  const yuv = (v) => Math.round(v * 1e9) / 1e9;
  let red = 0;
  for (let d = 1; d < 90; d++) {
    const P = kare([0, 0], d, 0, 0, 0.1, 0.1, yuv), C = kare([0, 0], d, 0.05, 0.05, 0.1, 0.1, yuv), Q = kare([0, 0], d, 0.1, 0.05, 0.2, 0.15, yuv);
    for (const [f, L, A] of [[(x, [a, b]) => subtractCommand(x, [a], [b]), [P, C], 0.0075], [intersectCommand, [P, C], 0.0025], [unionCommand, [P, Q], 0.02]]) {
      const [doc, ids] = belge(...L), once = JSON.stringify(ids.map((i) => doc.items.get(i).e)), r = f(doc, ids);
      if (r.ok) { near(alan(regionLoops(doc.items.get(r.id).e)), A, 1e-7, r.msg); continue; }
      red++;
      assert.match(r.msg, /değiştirilmedi/);
      assert.equal(JSON.stringify(ids.map((i) => doc.items.get(i)?.e)), once);
    }
  }
  assert.ok(red > 0, 'denetimin devreye girdiği örnek yok');
  const [d1, i1] = belge(kare([0, 0], 0, 0, 0, 1, 1), kare([0, 0], 0, 5, 5, 6, 6));
  assert.equal(intersectCommand(d1, i1).ok, true); assert.equal(d1.items.size, 0);
  const [d2, [a, b]] = belge(kare([0, 0], 0, 0, 0, 1, 1), kare([0, 0], 0, -1, -1, 2, 2));
  assert.equal(subtractCommand(d2, [a], [b]).ok, true); assert.equal(d2.items.size, 0);
});
