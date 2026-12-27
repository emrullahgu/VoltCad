// Plana yerleştirilen tek hat şemasının yazı yüksekliği çizim ölçeği ve biriminden gelir, yakınlaştırmadan değil
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CadDocument } from '../src/document.js';
import { planTextHeight } from '../src/schemsize.js';
import { panelEntities, newPanel } from '../src/panel.js';

const L = (a, b, layer = 'DUVAR') => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } });
const plan = (w, h, units = 4, x = 0) => { const d = new CadDocument(); d.units = units; if (!d.layers.has('DUVAR')) d.addLayer('DUVAR', '#ffffff'); d.addEntities('plan', [L([x, 0], [x + w, 0]), L([x + w, 0], [x + w, h]), L([x + w, h], [x, h]), L([x, h], [x, 0])]); return d; };

test('elle hesap: 12 × 10 m plan A1 (800 × 550) kâğıda 1:18,2 sığar, bina en çok 1:50 basılır → 2,5 × 50 = 125 mm; birim değişse de aynı', () => {
  assert.equal(planTextHeight(plan(12000, 10000)), 125);
  assert.equal(planTextHeight(plan(12, 10, 6)), 0.125, 'metre');
  assert.equal(planTextHeight(plan(1200, 1000, 5)), 12.5, 'santimetre');
  assert.equal(planTextHeight(plan(12000, 10000, 4, 5e6)), 125, 'koordinat ötelemesi etkilemez');
  // 100 × 60 m: 100000/800 = 125 → 1:200 → 500 mm; A3 antet 420 × 297 mm: 1:1 → 2,5 mm
  assert.equal(planTextHeight(plan(100000, 60000)), 500);
  assert.equal(planTextHeight(plan(420, 297)), 2.5);
  assert.equal(planTextHeight(new CadDocument()), null, 'boş çizimde görünüme göre');
});

test('seçilmiş ek açıklama ölçeği önceliklidir; planın kâğıda sığmadığı 1:1 (DXF varsayılanı) kullanılmaz', () => {
  const d = plan(12000, 10000);
  d.annoscale = { cur: '1:100' }; assert.equal(planTextHeight(d), 250);
  d.annoscale = { cur: '1:1' }; assert.equal(planTextHeight(d), 125);
});

test('yerleştirilen şema plan boyutunu büyütmez (ikinci şema aynı boyda) ve plana göre okunur; uzak nesne ve sonsuz çizgi sayılmaz', () => {
  const d = plan(12000, 10000), pn = newPanel(); pn.name = 'P1';
  const h = planTextHeight(d), put = (x) => d.addEntities('şema', panelEntities(d, pn, [x, 0], h).entities);
  put(20000); put(60000); assert.equal(planTextHeight(d), 125);
  const texts = [...d.items.values()].filter((i) => i.e.type === 'TEXT').map((i) => i.e.textHeight);
  assert.ok(Math.min(...texts) >= 125 * 0.5, `${Math.min(...texts)}`);
  d.addEntities('çok', Array.from({ length: 200 }, (_, i) => L([i, 0], [i, 100]))); d.addEntities('uzak', [L([1e8, 1e8], [1e8 + 1, 1e8])]);
  d.addEntities('x', [{ type: 'XLINE', layer: 'DUVAR', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, unitDirectionVector: { x: 1, y: 0, z: 0 } }]);
  assert.equal(planTextHeight(d), 125);
});

test('şema yerleştirme: TEXTSIZE verilmişse o, yoksa plan, o da yoksa görünüm', () => {
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const f = new Function('app', 'planTextHeight', 'doc', 'editor', `${/const auto = app\.textHeight[^\n]*/.exec(src)[0]} return hgt;`);
  const ed = { defaultTextHeight: () => 7 };
  assert.equal(f({ textHeight: 40 }, () => 125, {}, ed), 40); assert.equal(f({}, () => 125, {}, ed), 125); assert.equal(f({}, () => null, {}, ed), 7);
});
