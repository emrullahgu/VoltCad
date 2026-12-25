// Diziler: öğeler sessizce üst üste binmez, sıfır aralık eski değerle değiştirilmez. Beklenen yerler elden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';

const ctr = (c) => c.all('CIRCLE').map((e) => [+e.center.x.toFixed(6) + 0, +e.center.y.toFixed(6) + 0]);

test('ARRAYPOLAR: baz noktası merkezdeyken ikinci satır yine 10 birim dışarıda', () => {
  const c = cizim();
  c.go('C', '0,0', '1'); c.ed.sel.add(c.doc.order[0]);
  c.go('ARRAYPOLAR', '0,0', '_Rows', '2', '10', '');
  const P = ctr(c).map(([x, y]) => Math.hypot(x, y));
  assert.equal(P.length, 12); assert.equal(P.filter((r) => Math.abs(r - 10) < 1e-5).length, 6);
  const A = ctr(c).filter(([x, y]) => Math.hypot(x, y) > 5).map(([x, y]) => (Math.round(Math.atan2(y, x) * 180 / Math.PI) + 360) % 360).sort((a, b) => a - b);
  assert.deepEqual(A, [0, 60, 120, 180, 240, 300]);
});

test('ARRAYPOLAR: döndürmesiz dizide baz noktası merkezdeyse üst üste kopya üretilmez', () => {
  const c = cizim();
  c.go('C', '0,0', '1'); c.ed.sel.add(c.doc.order[0]);
  c.go('ARRAYPOLAR', '0,0', '_ROTate', '_No', '');
  assert.match(c.msg, /üst üste/); assert.equal(ctr(c).length, 1);
  c.go('_Base', '5,0', ''); // baz 5 birim uzakta: kopyalar 5 yarıçaplı çember boyunca taşınır
  assert.equal(ctr(c).length, 6); assert.equal(new Set(ctr(c).map(String)).size, 6);
});

test('ARRAYRECT Aralık: birden çok sütunda 0 kabul edilmez, yeniden sorulur', () => {
  const c = cizim();
  c.go('C', '0,0', '1'); c.ed.sel.add(c.doc.order[0]);
  c.go('ARRAYRECT', '_Spacing', '0');
  assert.match(c.msg, /sıfır olamaz/); assert.match(c.prompt, /Sütunlar arasındaki/);
  c.go('5', '0'); assert.match(c.prompt, /Satırlar arasındaki/);
  c.go('10', '_Associative', '_No', '');
  assert.equal(ctr(c).length, 12); assert.deepEqual([...new Set(ctr(c).map((p) => p[0]))].sort((a, b) => a - b), [0, 5, 10, 15]);
});
